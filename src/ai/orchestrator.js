import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { pool } from '../database/pool.js';
import { getAvailableCredentials, revealCredential, markCredentialSuccess, markCredentialFailure } from './key-pool.js';
import { requestGemini } from './providers/gemini.js';
import { requestOpenRouter } from './providers/openrouter.js';

const PROVIDERS = ['gemini', 'openrouter'];

async function getCredentials(ownerType, ownerId, provider) {
  return getAvailableCredentials({ ownerType, ownerId: String(ownerId), provider });
}

async function logUsage({ requestId, userId, chatId, provider, model, credentialId, result, status, errorCode }) {
  await pool.query(
    `INSERT INTO ai_usage(request_id,user_id,chat_id,provider,model,credential_id,input_tokens,output_tokens,status,error_code)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [requestId, userId, chatId, provider, model, credentialId, result?.inputTokens || 0, result?.outputTokens || 0, status, errorCode || null]
  ).catch((error) => console.error('[ai-usage] unable to persist usage', error.message));
}

async function requestWithCredential({ provider, credential, apiKey, model, messages, requestId, userId, chatId }) {
  const result = provider === 'gemini'
    ? await requestGemini({ apiKey, model, messages, timeoutMs: env.aiRequestTimeoutMs, maxTokens: env.aiMaxOutputTokens })
    : await requestOpenRouter({ apiKey, model, messages, timeoutMs: env.aiRequestTimeoutMs, maxTokens: env.aiMaxOutputTokens });
  if (credential?.id) {
    await markCredentialSuccess(credential.id).catch((error) => console.error(`[ai] could not mark ${provider} key success`, error.message));
  }
  await logUsage({ requestId, userId, chatId, provider, model: result.model, credentialId: credential?.id || null, result, status: 'success' });
  return { ...result, provider, credentialId: credential?.id || null, requestId };
}

async function recordAttemptFailure({ provider, credential, model, error, requestId, userId, chatId }) {
  if (credential) {
    await markCredentialFailure(credential, error).catch((failureError) => console.error(`[ai] could not update ${provider} key state`, failureError.message));
  }
  await logUsage({
    requestId, userId, chatId, provider, model, credentialId: credential?.id || null,
    status: 'failed', errorCode: error.status ? String(error.status) : error.code
  });
}

/**
 * API ordering is tenant-first, provider-second:
 * 1. Try keys explicitly owned by this user (private) or this group (group).
 * 2. Only after scoped BYOK keys are exhausted, try platform-shared keys.
 * 3. OPENROUTER_API_KEY is the final OpenRouter shared fallback.
 * Gemini 429 state is project-scoped, so all keys belonging to a cooled project
 * are skipped for the rest of this request as well as future requests.
 */
export async function generateCompletion({ userId, chatId, chatType, messages, preferredModel = null }) {
  const requestId = randomUUID();
  const errors = [];
  const preferredProvider = ['gemini', 'openrouter'].includes(env.defaultAiProvider)
    ? env.defaultAiProvider
    : 'gemini';
  const providerOrder = [preferredProvider, ...PROVIDERS.filter((item) => item !== preferredProvider)];
  const scopedOwnerType = chatType === 'private' ? 'user' : 'group';
  const scopedOwnerId = chatType === 'private' ? String(userId) : String(chatId);
  const [scopedGemini, scopedOpenRouter, systemGemini, systemOpenRouter] = await Promise.all([
    getCredentials(scopedOwnerType, scopedOwnerId, 'gemini'),
    getCredentials(scopedOwnerType, scopedOwnerId, 'openrouter'),
    getCredentials('system', 'platform', 'gemini'),
    getCredentials('system', 'platform', 'openrouter')
  ]);
  const scopedByProvider = { gemini: scopedGemini, openrouter: scopedOpenRouter };
  const systemByProvider = { gemini: systemGemini, openrouter: systemOpenRouter };
  const cooledProjects = new Set();

  const tiers = [
    { label: 'tenant', byProvider: scopedByProvider },
    { label: 'platform', byProvider: systemByProvider }
  ];

  for (const tier of tiers) {
    for (const provider of providerOrder) {
      const credentials = tier.byProvider[provider] || [];
      if (!credentials.length) continue;
      for (const credential of credentials) {
        if (provider === 'gemini' && credential.project_ref && cooledProjects.has(credential.project_ref)) continue;
        const defaultModel = provider === 'gemini' ? env.defaultGeminiModel : env.defaultOpenRouterModel;
        const model = credential.model || (preferredProvider === provider ? (preferredModel || defaultModel) : defaultModel);
        try {
          return await requestWithCredential({
            provider, credential,
            apiKey: revealCredential(credential, env.encryptionKey),
            model, messages, requestId, userId, chatId
          });
        } catch (error) {
          errors.push(`${provider} ${tier.label} credential ${credential.id}: ${error.message}`);
          await recordAttemptFailure({ provider, credential, model, error, requestId, userId, chatId });
          if (provider === 'gemini' && error.status === 429 && credential.project_ref) {
            cooledProjects.add(credential.project_ref);
          }
        }
      }
    }
  }

  // Environment OpenRouter key is shared platform capacity and is attempted only
  // after user/group-scoped keys and stored platform credentials.
  if (process.env.OPENROUTER_API_KEY) {
    const model = preferredProvider === 'openrouter' ? (preferredModel || env.defaultOpenRouterModel) : env.defaultOpenRouterModel;
    try {
      return await requestWithCredential({
        provider: 'openrouter', credential: null, apiKey: process.env.OPENROUTER_API_KEY,
        model, messages, requestId, userId, chatId
      });
    } catch (error) {
      errors.push(`OpenRouter environment key: ${error.message}`);
      await recordAttemptFailure({ provider: 'openrouter', credential: null, model, error, requestId, userId, chatId });
    }
  }

  if (!scopedGemini.length && !systemGemini.length) errors.push('Gemini: no active user/group or system project key');
  if (!scopedOpenRouter.length && !systemOpenRouter.length && !process.env.OPENROUTER_API_KEY) errors.push('OpenRouter: no scoped, system or environment key');
  const failure = new Error('تمام مسیرهای هوش مصنوعی ناموفق بودند.');
  failure.code = 'AI_PROVIDERS_EXHAUSTED';
  failure.details = errors.slice(0, 12);
  throw failure;
}
