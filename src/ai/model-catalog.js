import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { pool } from '../database/pool.js';
import { isPlatformOwner } from '../auth/roles.js';
import { decryptSecret } from './crypto.js';
import { listGeminiModels, requestGemini } from './providers/gemini.js';
import { markCredentialFailure, markCredentialSuccess } from './key-pool.js';
import { getPlatformAiSettings } from './model-settings.js';
import { normalizeGeminiModelId, parseGeminiNativeModelList } from './models.js';

function assertOwner(actorId) {
  if (!isPlatformOwner(actorId, env.ownerId)) {
    const error = new Error('Only the platform owner may manage the model catalog');
    error.code = 'FORBIDDEN';
    throw error;
  }
}

async function mapWithLimit(items, limit, mapper) {
  const output = new Array(items.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      output[index] = await mapper(items[index], index);
    }
  }));
  return output;
}

async function saveCatalogAttempt(attempt, catalog = undefined) {
  const patch = { model_catalog_last_attempt: attempt };
  if (catalog !== undefined) patch.model_catalog = catalog;
  await pool.query(
    `INSERT INTO global_settings(key,value) VALUES('ai',$1::jsonb)
     ON CONFLICT(key) DO UPDATE SET value=global_settings.value || EXCLUDED.value,updated_at=now()`,
    [JSON.stringify(patch)]
  );
}

export async function refreshSystemGeminiModelCatalog({ actorId } = {}) {
  assertOwner(actorId);
  const credentials = await pool.query(
    `SELECT id,project_ref,encrypted_secret,status
     FROM api_credentials
     WHERE owner_type='system' AND owner_id='platform' AND provider='gemini'
       AND (status='active' OR (status='cooldown' AND cooldown_until <= now()))
     ORDER BY id`
  );
  const attemptedAt = new Date().toISOString();
  if (!credentials.rowCount) {
    const attempt = { attempted_at: attemptedAt, success: false, code: 'NO_ACTIVE_SYSTEM_KEYS', keys_checked: 0 };
    await saveCatalogAttempt(attempt);
    return { success: false, code: attempt.code, keysChecked: 0, models: [] };
  }

  const results = await mapWithLimit(credentials.rows, 5, async (credential) => {
    try {
      const apiKey = decryptSecret(credential.encrypted_secret, env.encryptionKey);
      const rawModels = await listGeminiModels(apiKey);
      const models = parseGeminiNativeModelList({ models: rawModels });
      return { credential, ok: true, models };
    } catch (error) {
      await markCredentialFailure({ ...credential, provider: 'gemini' }, error).catch(() => {});
      return {
        credential,
        ok: false,
        code: error?.status ? `HTTP_${error.status}` : String(error?.code || 'MODEL_LIST_FAILED')
      };
    }
  });

  const successful = results.filter((result) => result.ok);
  const failed = results.filter((result) => !result.ok);
  const byCredentialId = {};
  const modelsById = new Map();

  for (const result of successful) {
    const credentialId = String(result.credential.id);
    byCredentialId[credentialId] = result.models.filter((model) => model.selectable).map((model) => model.id);
    for (const model of result.models) {
      const existing = modelsById.get(model.id);
      if (!existing) {
        modelsById.set(model.id, {
          ...model,
          credential_ids: [Number(result.credential.id)],
          project_refs: result.credential.project_ref ? [result.credential.project_ref] : []
        });
        continue;
      }

      if (!existing.credential_ids.includes(Number(result.credential.id))) {
        existing.credential_ids.push(Number(result.credential.id));
      }
      if (result.credential.project_ref && !existing.project_refs.includes(result.credential.project_ref)) {
        existing.project_refs.push(result.credential.project_ref);
      }
      existing.supportedGenerationMethods = [...new Set([
        ...existing.supportedGenerationMethods,
        ...model.supportedGenerationMethods
      ])];
      existing.selectable = existing.supportedGenerationMethods.includes('generateContent');
      existing.variants = [...existing.variants];
      for (const variant of model.variants) {
        if (!existing.variants.some((item) => item.name === variant.name)) existing.variants.push(variant);
      }
      if (model.inputTokenLimit && (!existing.inputTokenLimit || model.inputTokenLimit > existing.inputTokenLimit)) {
        existing.inputTokenLimit = model.inputTokenLimit;
      }
      if (model.outputTokenLimit && (!existing.outputTokenLimit || model.outputTokenLimit > existing.outputTokenLimit)) {
        existing.outputTokenLimit = model.outputTokenLimit;
      }
    }
  }

  const mergedModels = [...modelsById.values()]
    .map((model) => ({
      ...model,
      credential_ids: model.credential_ids.sort((a, b) => a - b),
      project_count: model.project_refs.length || model.credential_ids.length
    }))
    .sort((a, b) => Number(b.selectable) - Number(a.selectable) || a.displayName.localeCompare(b.displayName) || a.id.localeCompare(b.id));

  const catalog = successful.length ? {
    source: 'gemini-native-models-list',
    refreshed_at: attemptedAt,
    keys_checked: credentials.rowCount,
    keys_succeeded: successful.length,
    keys_failed: failed.length,
    by_credential_id: byCredentialId,
    models: mergedModels,
    total_models: mergedModels.length,
    selectable_models: mergedModels.filter((model) => model.selectable).length,
    non_text_models: mergedModels.filter((model) => !model.selectable).length,
    failures: failed.map((result) => ({ credential_id: Number(result.credential.id), code: result.code }))
  } : undefined;

  const attempt = {
    attempted_at: attemptedAt,
    success: successful.length > 0,
    keys_checked: credentials.rowCount,
    keys_succeeded: successful.length,
    keys_failed: failed.length,
    codes: failed.map((result) => result.code)
  };
  await saveCatalogAttempt(attempt, catalog);

  return {
    success: successful.length > 0,
    code: successful.length ? null : 'ALL_MODEL_LIST_REQUESTS_FAILED',
    keysChecked: credentials.rowCount,
    keysSucceeded: successful.length,
    keysFailed: failed.length,
    modelCount: catalog?.total_models ?? null,
    selectableCount: catalog?.selectable_models ?? null,
    models: catalog?.models || []
  };
}

function testFailureLabel(error) {
  const status = Number(error?.status || 0);
  if (status === 400 && /API_KEY_INVALID|API key not valid|API key expired/i.test(String(error?.message || ''))) return 'کلید Gemini معتبر نیست.';
  if (status === 400) return 'گوگل درخواست را نپذیرفت؛ مدل یا پارامتر درخواست را بررسی کن.';
  if (status === 401) return 'احراز هویت کلید رد شد؛ کلید API را بررسی کن.';
  if (status === 403) return 'گوگل دسترسی این پروژه را رد کرد؛ محدودیت پروژه یا وضعیت Gemini API را بررسی کن.';
  if (status === 404) return 'این مدل در پروژه فعلی قابل فراخوانی نیست؛ فهرست مدل‌ها همیشه تضمین‌کننده دسترسی تولید نیست.';
  if (status === 429) return 'سهمیه یا محدودیت درخواست پروژه تمام شده است.';
  if (status >= 500 || error?.code === 'TIMEOUT') return 'سرویس گوگل موقتاً پاسخ نداد یا درخواست Timeout شد.';
  return 'درخواست آزمایشی ناموفق شد؛ کد خطا را از گزارش مالک بررسی کن.';
}

export async function testSystemGeminiModel({ actorId, model }) {
  assertOwner(actorId);
  const selected = normalizeGeminiModelId(model);
  if (!selected) throw new Error('شناسه مدل معتبر نیست.');
  const settings = await getPlatformAiSettings();
  const catalog = settings.model_catalog;
  const entry = catalog?.models?.find((item) => item.id === selected);
  if (!entry || entry.selectable !== true) {
    return { success: false, note: 'این مدل برای generateContent مناسب نیست یا در فهرست کلیدهای سیستمی وجود ندارد.' };
  }

  // The cache is indexed credential -> model IDs; derive matching keys from it.
  const credentialIds = Object.entries(catalog?.by_credential_id || {})
    .filter(([, modelIds]) => Array.isArray(modelIds) && modelIds.includes(selected))
    .map(([id]) => Number(id));
  if (!credentialIds.length) return { success: false, note: 'هیچ کلید سیستمی این مدل را فهرست نکرده است.' };

  const result = await pool.query(
    `SELECT id,project_ref,encrypted_secret
     FROM api_credentials WHERE id=ANY($1::bigint[])
       AND owner_type='system' AND owner_id='platform' AND provider='gemini'
       AND (status='active' OR (status='cooldown' AND cooldown_until <= now()))
     ORDER BY last_used_at NULLS FIRST,id LIMIT 1`,
    [credentialIds]
  );
  const credential = result.rows[0];
  if (!credential) return { success: false, note: 'هیچ کلید فعالی برای این مدل وجود ندارد؛ وضعیت کلیدها یا زمان Cooldown را بررسی کن.' };

  const apiKey = decryptSecret(credential.encrypted_secret, env.encryptionKey);
  try {
    const response = await requestGemini({
      apiKey,
      model: selected,
      messages: [{ role: 'user', content: 'Reply with exactly: OK' }],
      timeoutMs: 18000,
      maxTokens: 12
    });
    await markCredentialSuccess(credential.id).catch(() => {});
    await pool.query(
      `INSERT INTO ai_usage(request_id,user_id,chat_id,provider,model,credential_id,key_owner_id,key_source,input_tokens,output_tokens,status,error_code)
       VALUES($1,$2,$2,'gemini',$3,$4,NULL,'system',$5,$6,'success',NULL)`,
      [randomUUID(), actorId, selected, credential.id, response.inputTokens || 0, response.outputTokens || 0]
    ).catch(() => {});
    return { success: true, model: response.model || selected, credentialId: Number(credential.id) };
  } catch (error) {
    await markCredentialFailure({ ...credential, provider: 'gemini' }, error).catch(() => {});
    await pool.query(
      `INSERT INTO ai_usage(request_id,user_id,chat_id,provider,model,credential_id,key_owner_id,key_source,input_tokens,output_tokens,status,error_code)
       VALUES($1,$2,$2,'gemini',$3,$4,NULL,'system',0,0,'failed',$5)`,
      [randomUUID(), actorId, selected, credential.id, error.status ? String(error.status) : String(error.code || 'TEST_FAILED')]
    ).catch(() => {});
    return { success: false, note: testFailureLabel(error), status: error.status || null };
  }
}
