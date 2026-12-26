import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { pool } from '../database/pool.js';
import { getAvailableCredentials, revealCredential, markCredentialSuccess, markCredentialFailure } from './key-pool.js';
import { listSharedCandidates, reserveSharedUse } from './shared-pool.js';
import { requestGemini } from './providers/gemini.js';
import { getPlatformAiSettings } from './model-settings.js';
import { modelIsListedForCredential } from './models.js';
import { resolveGeminiModel } from './models.js';

async function logUsage({ requestId, userId, chatId, model, credential, source, result, status, errorCode }) {
  const keyOwnerId = credential?.owner_type === 'user' ? credential.owner_id : null;
  await pool.query(
    `INSERT INTO ai_usage(request_id,user_id,chat_id,provider,model,credential_id,key_owner_id,key_source,input_tokens,output_tokens,status,error_code)
     VALUES ($1,$2,$3,'gemini',$4,$5,$6,$7,$8,$9,$10,$11)`,
    [requestId, userId, chatId, model, credential.id, keyOwnerId, source, result?.inputTokens || 0, result?.outputTokens || 0, status, errorCode || null]
  ).catch((error) => console.error('[ai-usage] unable to persist usage', error.message));
}

/**
 * Gemini only. Order:
 * 1. the requester's own keys (private chat) or the group's keys (group chat)
 * 2. platform system keys
 * 3. keys their owners explicitly shared (never the requester's own in private)
 * A failing key is skipped immediately; no key is tried twice in one request.
 */
export async function generateCompletion({ userId, chatId, chatType, messages, preferredModel = null }, { send = requestGemini } = {}) {
  const requestId = randomUUID();
  const errors = [];
  const isPrivate = chatType === 'private';
  const tried = new Set();
  const cooledProjects = new Set();
  const aiSettings = await getPlatformAiSettings();
  const platformDefaultModel = aiSettings.default_gemini_model || env.defaultGeminiModel;
  const modelCatalog = aiSettings.model_catalog || null;
  let skippedSystemCredentials = 0;

  async function attempt(credential, source) {
    if (credential.project_ref && cooledProjects.has(credential.project_ref)) return null;
    const model = resolveGeminiModel({ credentialModel: credential.model, preferredModel, defaultModel: platformDefaultModel || env.defaultGeminiModel });
    if (source === 'system' && modelCatalog && !modelIsListedForCredential(modelCatalog, credential.id, model)) {
      skippedSystemCredentials += 1;
      return null;
    }
    let result;
    try {
      const apiKey = revealCredential(credential, env.encryptionKey);
      if (tried.has(apiKey)) return null;
      tried.add(apiKey);
      // Claimed only for keys that are about to be used.
      if (source === 'shared' && !(await reserveSharedUse(credential.id))) return null;
      result = await send({ apiKey, model, messages, timeoutMs: env.aiRequestTimeoutMs, maxTokens: env.aiMaxOutputTokens });
    } catch (error) {
      errors.push(`${source} credential ${credential.id}: ${error.message}`);
      await markCredentialFailure(credential, error).catch((failure) => console.error('[ai] could not update key state', failure.message));
      await logUsage({ requestId, userId, chatId, model, credential, source, status: 'failed', errorCode: error.status ? String(error.status) : error.code });
      if (error.status === 429 && credential.project_ref) cooledProjects.add(credential.project_ref);
      return null;
    }
    await markCredentialSuccess(credential.id).catch((error) => console.error('[ai] could not mark key success', error.message));
    await logUsage({ requestId, userId, chatId, model: result.model, credential, source, result, status: 'success' });
    return { ...result, provider: 'gemini', credentialId: credential.id, requestId };
  }

  const tiers = [
    [isPrivate ? 'personal' : 'group', () => getAvailableCredentials({ ownerType: isPrivate ? 'user' : 'group', ownerId: String(isPrivate ? userId : chatId), provider: 'gemini' })],
    ['system', () => getAvailableCredentials({ ownerType: 'system', ownerId: 'platform', provider: 'gemini' })],
    ['shared', () => listSharedCandidates({ excludeOwnerId: isPrivate ? userId : null })]
  ];

  for (const [source, load] of tiers) {
    for (const credential of await load()) {
      const answer = await attempt(credential, source);
      if (answer) return answer;
    }
  }

  const failure = new Error('تمام مسیرهای هوش مصنوعی ناموفق بودند.');
  failure.code = 'AI_PROVIDERS_EXHAUSTED';
  failure.model = platformDefaultModel;
  failure.details = errors.length ? errors.slice(0, 12) : ['no usable Gemini key'];
  if (skippedSystemCredentials) failure.details.unshift(`${skippedSystemCredentials} system credential(s) skipped: selected model is not listed for these keys`);
  throw failure;
}
