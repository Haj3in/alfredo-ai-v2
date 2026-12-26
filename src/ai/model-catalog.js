import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { pool } from '../database/pool.js';
import { isPlatformOwner } from '../auth/roles.js';
import { decryptSecret } from './crypto.js';
import { requestGemini } from './providers/gemini.js';
import { markCredentialFailure, markCredentialSuccess } from './key-pool.js';
import { getPlatformAiSettings } from './model-settings.js';
import { normalizeGeminiModelId, parseOpenAICompatibleGeminiModels } from './models.js';

const OPENAI_MODELS_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/openai/models';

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

export async function refreshSystemGeminiModelCatalog({ actorId, fetchImpl = fetch, timeoutMs = 12000 } = {}) {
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
      const response = await fetchImpl(OPENAI_MODELS_ENDPOINT, {
        method: 'GET',
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (!response.ok) return { credential, ok: false, code: `HTTP_${response.status}` };
      const payload = await response.json();
      const modelIds = parseOpenAICompatibleGeminiModels(payload);
      if (!Array.isArray(payload?.data) && !Array.isArray(payload?.models)) {
        return { credential, ok: false, code: 'UNEXPECTED_RESPONSE' };
      }
      return { credential, ok: true, modelIds };
    } catch (error) {
      return {
        credential,
        ok: false,
        code: error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK_OR_DECRYPTION'
      };
    }
  });

  const successful = results.filter((result) => result.ok);
  const failed = results.filter((result) => !result.ok);
  const byCredentialId = {};
  const modelsById = new Map();
  for (const result of successful) {
    const credentialId = String(result.credential.id);
    byCredentialId[credentialId] = result.modelIds;
    for (const id of result.modelIds) {
      const entry = modelsById.get(id) || { id, credential_ids: [], project_refs: [] };
      entry.credential_ids.push(Number(result.credential.id));
      if (result.credential.project_ref && !entry.project_refs.includes(result.credential.project_ref)) {
        entry.project_refs.push(result.credential.project_ref);
      }
      modelsById.set(id, entry);
    }
  }

  const catalog = successful.length ? {
    source: 'gemini-openai-compatible-models',
    refreshed_at: attemptedAt,
    keys_checked: credentials.rowCount,
    keys_succeeded: successful.length,
    keys_failed: failed.length,
    by_credential_id: byCredentialId,
    models: [...modelsById.values()]
      .map((entry) => ({
        id: entry.id,
        credential_ids: entry.credential_ids,
        project_count: entry.project_refs.length || entry.credential_ids.length
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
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
    modelCount: catalog?.models.length ?? null,
    models: catalog?.models || []
  };
}

function testFailureLabel(error) {
  const status = Number(error?.status || 0);
  if (status === 400 && /API_KEY_INVALID|API key not valid|API key expired/i.test(String(error?.message || ''))) return 'کلید Gemini معتبر نیست.';
  if (status === 400) return 'درخواست مدل رد شد؛ احتمالاً این مدل برای Chat Completions یا پروژه سازگار نیست.';
  if (status === 401) return 'احراز هویت کلید رد شد؛ کلید و نوع احراز هویت را بررسی کن.';
  if (status === 403) return 'گوگل دسترسی این پروژه را رد کرد؛ محدودیت پروژه یا وضعیت Gemini API را بررسی کن.';
  if (status === 404) return 'مدل برای این پروژه در مسیر تولید پاسخ پیدا نشد یا دسترسی تولید ندارد.';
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
  const ids = Object.entries(catalog?.by_credential_id || {})
    .filter(([, models]) => Array.isArray(models) && models.includes(selected))
    .map(([id]) => Number(id));
  if (!ids.length) return { success: false, note: 'این مدل در فهرست کلیدهای سیستمی ثبت نشده؛ ابتدا فهرست را بروزرسانی کن.' };

  const result = await pool.query(
    `SELECT id,project_ref,encrypted_secret
     FROM api_credentials WHERE id=ANY($1::bigint[])
       AND owner_type='system' AND owner_id='platform' AND provider='gemini'
       AND (status='active' OR (status='cooldown' AND cooldown_until <= now()))
     ORDER BY last_used_at NULLS FIRST,id LIMIT 1`,
    [ids]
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
