import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { pool } from '../database/pool.js';
import { getAvailableCredentials, revealCredential, markCredentialSuccess, markCredentialFailure } from './key-pool.js';
import { listSharedCandidates, reserveSharedUse } from './shared-pool.js';
import { requestGemini } from './providers/gemini.js';
import { requestOpenRouter, requestManageIt } from './providers/openrouter.js';
import { getPlatformAiSettings } from './model-settings.js';
import { modelIsListedForCredential, resolveGeminiModelCandidates } from './models.js';

async function logUsage({ requestId, userId, chatId, provider = 'gemini', model, credential = null, source, result, status, errorCode }) {
  const keyOwnerId = credential?.owner_type === 'user' ? credential.owner_id : null;
  await pool.query(
    `INSERT INTO ai_usage(request_id,user_id,chat_id,provider,model,credential_id,key_owner_id,key_source,input_tokens,output_tokens,status,error_code)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [requestId, userId, chatId, provider, model, credential?.id || null, keyOwnerId, source, result?.inputTokens || 0, result?.outputTokens || 0, status, errorCode || null]
  ).catch((error) => console.error('[ai-usage] unable to persist usage', error.message));
}

/**
 * The platform-selected provider is the default route.
 * Explicit user/group Gemini credentials remain scoped overrides and are tried
 * first. If the selected hosted provider fails, the platform Gemini pool and
 * the explicitly shared Gemini pool remain available as fallbacks.
 */
export async function generateCompletion({ userId, chatId, chatType, messages, preferredModel = null, maxOutputTokens = env.aiMaxOutputTokens, geminiMaxOutputTokens = null, allowShared = true, allowHosted = true, beforeAttempt = null, enableGoogleSearch = false, fallbackModels = [] }, { send = requestGemini } = {}) {
  const requestId = randomUUID();
  const errors = [];
  const isPrivate = chatType === 'private';
  const tried = new Set();
  const cooledProjects = new Set();
  const aiSettings = await getPlatformAiSettings();
  const platformGeminiModel = aiSettings.default_gemini_model || env.defaultGeminiModel;
  const modelCatalog = aiSettings.model_catalog || null;
  const defaultProvider = ['gemini', 'openrouter', 'manageit'].includes(aiSettings.default_provider)
    ? aiSettings.default_provider
    : 'gemini';
  const providerModels = {
    gemini: platformGeminiModel,
    openrouter: aiSettings.default_openrouter_model || 'openrouter/free',
    manageit: aiSettings.default_manageit_model || 'manageit/auto:free'
  };
  let skippedSystemCredentials = 0;

  // Lets a caller cancel between attempts; thrown outside the per-provider error handling.
  async function assertStillAllowed() {
    if (beforeAttempt && !(await beforeAttempt())) {
      throw Object.assign(new Error('AI request cancelled'), { code: 'AI_REQUEST_CANCELLED' });
    }
  }

  async function attemptGeminiCredential(credential, source) {
    if (credential.project_ref && cooledProjects.has(credential.project_ref)) return null;
    const models = resolveGeminiModelCandidates({
      credentialModel: credential.model,
      preferredModel,
      fallbackModels,
      defaultModel: platformGeminiModel
    });
    const apiKey = revealCredential(credential, env.encryptionKey);
    if (tried.has(apiKey)) return null;
    tried.add(apiKey);
    if (source === 'shared' && !(await reserveSharedUse(credential.id))) return null;

    for (const model of models) {
      if (source === 'system' && modelCatalog && !modelIsListedForCredential(modelCatalog, credential.id, model)) {
        skippedSystemCredentials += 1;
        continue;
      }
      await assertStillAllowed();
      try {
        const result = await send({
          apiKey,
          model,
          messages,
          timeoutMs: env.aiRequestTimeoutMs,
          maxTokens: geminiMaxOutputTokens ?? maxOutputTokens,
          enableGoogleSearch
        });
        await markCredentialSuccess(credential.id).catch((error) => console.error('[ai] could not mark key success', error.message));
        await logUsage({ requestId, userId, chatId, provider: 'gemini', model: result.model, credential, source, result, status: 'success' });
        return { ...result, provider: 'gemini', credentialId: credential.id, requestId };
      } catch (error) {
        errors.push(`${source} Gemini credential ${credential.id} model ${model}: ${error.message}`);
        await markCredentialFailure(credential, error).catch((failure) => console.error('[ai] could not update key state', failure.message));
        await logUsage({
          requestId, userId, chatId, provider: 'gemini', model, credential, source,
          status: 'failed', errorCode: error.status ? String(error.status) : error.code
        });
        if (error.status === 429 && credential.project_ref) {
          cooledProjects.add(credential.project_ref);
          break;
        }
      }
    }
    return null;
  }

  async function attemptPlatformProvider(provider) {
    const apiKey = provider === 'openrouter' ? env.openRouterApiKey : provider === 'manageit' ? env.manageItApiKey : '';
    const model = providerModels[provider];
    const sender = provider === 'openrouter' ? requestOpenRouter : requestManageIt;
    await assertStillAllowed();
    try {
      if (!apiKey) {
        const variable = provider === 'openrouter' ? 'OPENROUTER_API_KEY' : 'MANAGEIT_API_KEY';
        throw new Error(`${variable} is not configured`);
      }
      const result = await sender({
        apiKey,
        model,
        messages,
        timeoutMs: env.aiRequestTimeoutMs,
        maxTokens: maxOutputTokens
      });
      await logUsage({
        requestId, userId, chatId, provider, model: result.model || model,
        credential: null, source: 'platform_env', result, status: 'success'
      });
      return { ...result, provider, credentialId: null, requestId };
    } catch (error) {
      errors.push(`platform ${provider}: ${error.message}`);
      await logUsage({
        requestId, userId, chatId, provider, model,
        credential: null, source: 'platform_env',
        status: 'failed', errorCode: error.status ? String(error.status) : error.code || 'PROVIDER_UNAVAILABLE'
      });
      return null;
    }
  }

  const scopedType = isPrivate ? 'user' : 'group';
  for (const credential of await getAvailableCredentials({
    ownerType: scopedType,
    ownerId: String(isPrivate ? userId : chatId),
    provider: 'gemini'
  })) {
    const answer = await attemptGeminiCredential(credential, isPrivate ? 'personal' : 'group');
    if (answer) return answer;
  }

  if (allowHosted && defaultProvider !== 'gemini') {
    const hostedAnswer = await attemptPlatformProvider(defaultProvider);
    if (hostedAnswer) return hostedAnswer;
  }

  for (const credential of await getAvailableCredentials({
    ownerType: 'system',
    ownerId: 'platform',
    provider: 'gemini'
  })) {
    const answer = await attemptGeminiCredential(credential, 'system');
    if (answer) return answer;
  }

  for (const credential of allowShared ? await listSharedCandidates({ excludeOwnerId: isPrivate ? userId : null }) : []) {
    const answer = await attemptGeminiCredential(credential, 'shared');
    if (answer) return answer;
  }

  const failure = new Error('تمام مسیرهای هوش مصنوعی ناموفق بودند.');
  failure.code = 'AI_PROVIDERS_EXHAUSTED';
  failure.provider = allowHosted ? defaultProvider : 'gemini';
  failure.model = providerModels[failure.provider];
  failure.details = errors.length ? errors.slice(0, 12) : ['no usable provider key'];
  if (skippedSystemCredentials) failure.details.unshift(`${skippedSystemCredentials} system Gemini credential(s) skipped: selected model is not listed for these keys`);
  throw failure;
}
