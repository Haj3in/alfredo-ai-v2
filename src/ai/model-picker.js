import { env } from '../config/env.js';
import { pool } from '../database/pool.js';
import { getPlatformAiSettings } from './model-settings.js';
import { refreshSystemGeminiModelCatalog } from './model-catalog.js';
import { requestOpenRouter, requestManageIt } from './providers/openrouter.js';

export const AI_PROVIDERS = Object.freeze({
  openrouter: { label: 'OpenRouter', envKey: 'openRouterApiKey', modelSetting: 'default_openrouter_model' },
  manageit: { label: 'ManageIt', envKey: 'manageItApiKey', modelSetting: 'default_manageit_model' },
  gemini: { label: 'Google Gemini', envKey: null, modelSetting: 'default_gemini_model' }
});

export const MANAGEIT_MODELS = Object.freeze([
  { id: 'manageit/auto:free', name: 'Auto Router', creator: 'ManageIt', description: 'انتخاب خودکار مدل رایگان' },
  { id: 'manageit/lfm-3-1.7b:free', name: 'LFM3 1.7B', creator: 'Liquid AI', description: 'مدل سبک از Liquid AI' },
  { id: 'manageit/nemotron-3-nano-omni-30b-a3b-reasoning:free', name: 'Nemotron 3 Nano Omni', creator: 'NVIDIA', description: 'مدل استدلالی' },
  { id: 'manageit/nemotron-3-ultra-550b-a55b:free', name: 'Nemotron 3 Ultra', creator: 'NVIDIA', description: 'مدل بزرگ؛ ظرفیت رایگان متغیر است' },
  { id: 'manageit/nemotron-3.5-lightning:free', name: 'Nemotron 3.5 Lightning', creator: 'NVIDIA', description: 'گزینه سریع برای مقایسه' },
  { id: 'manageit/nemotron-3.5-super-vl:free', name: 'Nemotron 3.5 Super VL', creator: 'NVIDIA', description: 'مدل چندوجهی؛ در این بات ورودی متنی استفاده می‌شود' },
  { id: 'manageit/flint-v1.1:free', name: 'Flint v1.1', creator: 'Recursive', description: 'مدل جایگزین برای آزمون' }
]);

const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models?output_modalities=text&sort=most-popular';
const OPENROUTER_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const OPENROUTER_CACHE_KEY = 'openrouter_model_catalog';
const OPENROUTER_PAGE_LIMIT = 500;
const OPENROUTER_RUNTIME_CACHE = { value: null, expiresAt: 0 };

const EXCLUDED_MODEL_PATTERN = /(embed(?:ding)?|rerank|toolcall|decider|decision|transcri|text-to-speech|\\btts\\b|moderation|classifier|guard)/i;
const CREATOR_LABELS = {
  nvidia: 'NVIDIA', liquid: 'Liquid AI', 'meta-llama': 'Meta', google: 'Google',
  deepseek: 'DeepSeek', qwen: 'Alibaba Qwen', mistralai: 'Mistral AI',
  nousresearch: 'Nous Research', 'arcee-ai': 'Arcee AI', moonshotai: 'Moonshot AI',
  'z-ai': 'Z.ai', perplexity: 'Perplexity', allenai: 'AI2', openai: 'OpenAI',
  anthropic: 'Anthropic', microsoft: 'Microsoft', amazon: 'Amazon',
  bytedance: 'ByteDance', 'x-ai': 'xAI', cohere: 'Cohere', recursive: 'Recursive',
  scaledown: 'ScaleDown', openrouter: 'OpenRouter'
};

function creatorLabel(modelId) {
  const namespace = String(modelId || '').split('/')[0] || 'Unknown';
  return CREATOR_LABELS[namespace] || namespace.replace(/[-_]+/g, ' ').replace(/\\b\\w/g, (letter) => letter.toUpperCase());
}

function defaultOpenRouterModel() {
  return {
    id: 'openrouter/free',
    name: 'Free Models Router (auto)',
    creator: 'OpenRouter',
    description: 'انتخاب خودکار یک مدل رایگان در دسترس برای هر درخواست',
    isRouter: true,
    selectable: true
  };
}

export function normalizeOpenRouterModels(apiModels) {
  const seen = new Set(['openrouter/free']);
  const result = [defaultOpenRouterModel()];

  for (const model of Array.isArray(apiModels) ? apiModels : []) {
    const id = String(model?.id || '').trim();
    if (!id || id.length > 180 || !id.endsWith(':free') || EXCLUDED_MODEL_PATTERN.test(id)) continue;

    const input = model?.architecture?.input_modalities;
    const output = model?.architecture?.output_modalities;
    if (Array.isArray(input) && input.length && !input.includes('text')) continue;
    if (Array.isArray(output) && output.length && !output.includes('text')) continue;
    if (seen.has(id)) continue;
    seen.add(id);

    result.push({
      id,
      name: String(model.name || id).replace(/\\s+/g, ' ').trim(),
      creator: creatorLabel(id),
      description: String(model.description || '').slice(0, 240),
      contextLength: Number(model.context_length || 0),
      supportedParameters: Array.isArray(model.supported_parameters) ? model.supported_parameters : [],
      reasoning: model.reasoning && typeof model.reasoning === 'object' ? model.reasoning : null,
      selectable: true,
      isRouter: false
    });
    if (result.length >= OPENROUTER_PAGE_LIMIT) break;
  }
  return result;
}

async function saveOpenRouterCatalog(catalog) {
  await pool.query(
    `INSERT INTO global_settings(key,value) VALUES('ai',$1::jsonb)
     ON CONFLICT(key) DO UPDATE SET value=global_settings.value || EXCLUDED.value,updated_at=now()`,
    [JSON.stringify({ openrouter_model_catalog: catalog })]
  );
}

export async function getOpenRouterModelCatalog({ forceRefresh = false, fetchImpl = fetch } = {}) {
  const now = Date.now();
  const runtime = OPENROUTER_RUNTIME_CACHE;
  if (!forceRefresh && runtime.value && runtime.expiresAt > now) {
    return { ...runtime.value, fromCache: true, stale: false };
  }

  const settings = await getPlatformAiSettings();
  const cached = settings.openrouter_model_catalog || null;
  const cachedAt = cached?.refreshed_at ? Date.parse(cached.refreshed_at) : 0;
  const cachedAge = cachedAt ? Math.max(0, now - cachedAt) : Infinity;

  if (!forceRefresh && Array.isArray(cached?.models) && cached.models.length && cachedAge < OPENROUTER_CACHE_TTL_MS) {
    runtime.value = cached;
    runtime.expiresAt = now + Math.max(1000, OPENROUTER_CACHE_TTL_MS - cachedAge);
    return { ...cached, fromCache: true, stale: false };
  }

  if (forceRefresh && Array.isArray(cached?.models) && cached.models.length && cachedAge < 30000) {
    return { ...cached, fromCache: true, stale: false, refreshThrottled: true };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const headers = { Accept: 'application/json' };
    if (env.openRouterApiKey) headers.Authorization = `Bearer ${env.openRouterApiKey}`;
    const response = await fetchImpl(OPENROUTER_MODELS_URL, {
      method: 'GET',
      headers,
      signal: controller.signal
    });
    if (!response.ok) throw new Error(`OpenRouter models API HTTP ${response.status}`);
    const payload = await response.json();
    const models = normalizeOpenRouterModels(payload?.data);
    if (models.length <= 1) throw new Error('OpenRouter returned no free text chat models');

    const catalog = {
      source: 'openrouter-public-models',
      refreshed_at: new Date().toISOString(),
      models,
      total_models: models.length,
      free_chat_models: Math.max(0, models.length - 1)
    };
    await saveOpenRouterCatalog(catalog);
    runtime.value = catalog;
    runtime.expiresAt = Date.now() + OPENROUTER_CACHE_TTL_MS;
    return { ...catalog, fromCache: false, stale: false };
  } catch (error) {
    const message = error?.name === 'AbortError' ? 'درخواست فهرست OpenRouter بیش از حد طول کشید.' : String(error?.message || 'خطای دریافت فهرست OpenRouter');
    if (Array.isArray(cached?.models) && cached.models.length) {
      runtime.value = cached;
      runtime.expiresAt = Date.now() + 60000;
      return { ...cached, fromCache: true, stale: true, refreshError: message };
    }
    const fallback = {
      source: 'openrouter-public-models',
      refreshed_at: null,
      models: [defaultOpenRouterModel()],
      total_models: 1,
      free_chat_models: 0,
      refreshError: message
    };
    runtime.value = fallback;
    runtime.expiresAt = Date.now() + 60000;
    return { ...fallback, fromCache: false, stale: true };
  } finally {
    clearTimeout(timeout);
  }
}

export async function getProviderModelCatalog(provider, { refresh = false } = {}) {
  if (!Object.hasOwn(AI_PROVIDERS, provider)) throw new Error('ارائه‌دهنده نامعتبر است.');
  if (provider === 'openrouter') {
    return getOpenRouterModelCatalog({ forceRefresh: refresh });
  }
  if (provider === 'manageit') {
    return { source: 'manageit-curated-list', refreshed_at: null, models: [...MANAGEIT_MODELS], total_models: MANAGEIT_MODELS.length, stale: false };
  }

  let settings = await getPlatformAiSettings();
  let catalog = settings.model_catalog || null;
  if (refresh || !catalog?.models?.some((model) => model.selectable === true)) {
    await refreshSystemGeminiModelCatalog({ actorId: env.ownerId }).catch(() => null);
    settings = await getPlatformAiSettings();
    catalog = settings.model_catalog || null;
  }
  const models = (catalog?.models || []).filter((model) => model.selectable === true).map((model) => ({
    id: model.id,
    name: model.displayName || model.id,
    creator: 'Google',
    description: model.description || '',
    selectable: true,
    inputTokenLimit: model.inputTokenLimit || 0,
    outputTokenLimit: model.outputTokenLimit || 0
  }));
  return {
    source: 'gemini-native-models-list',
    refreshed_at: catalog?.refreshed_at || null,
    models,
    total_models: models.length,
    stale: !models.length,
    refreshError: settings.model_catalog_last_attempt?.success === false ? settings.model_catalog_last_attempt.code : null
  };
}

export async function refreshProviderModelCatalog(provider) {
  return getProviderModelCatalog(provider, { refresh: true });
}

export async function testHostedProviderModel({ provider, model }) {
  const providerMeta = AI_PROVIDERS[provider];
  if (!providerMeta || provider === 'gemini') return { success: false, note: 'ارائه‌دهنده نامعتبر است.' };
  const apiKey = env[providerMeta.envKey];
  if (!apiKey) {
    const variable = provider === 'openrouter' ? 'OPENROUTER_API_KEY' : 'MANAGEIT_API_KEY';
    return { success: false, note: `برای استفاده از ${providerMeta.label} ابتدا متغیر محرمانه ${variable} را در Altare تنظیم کن.` };
  }
  const send = provider === 'openrouter' ? requestOpenRouter : requestManageIt;
  try {
    await send({
      apiKey,
      model,
      messages: [{ role: 'user', content: 'Reply with exactly: OK' }],
      timeoutMs: 18000,
      maxTokens: 12
    });
    return { success: true, model };
  } catch (error) {
    const status = Number(error?.status || 0);
    const note = status === 401 || status === 403
      ? 'کلید API یا مجوز دسترسی این ارائه‌دهنده معتبر نیست.'
      : status === 404
        ? 'این مدل در حساب یا سرویس فعلی پیدا نشد.'
        : status === 429
          ? 'محدودیت یا سهمیه این سرویس فعلاً اجازه درخواست نمی‌دهد.'
          : status >= 500 || error?.code === 'TIMEOUT'
            ? 'سرویس موقتاً پاسخ نداد؛ بعداً دوباره امتحان کن.'
            : 'آزمایش مدل ناموفق بود؛ کلید و شناسه مدل را بررسی کن.';
    return { success: false, note, status: status || null };
  }
}
