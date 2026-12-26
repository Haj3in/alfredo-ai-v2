import { env } from '../config/env.js';
import { pool } from '../database/pool.js';
import { isPlatformOwner } from '../auth/roles.js';
import { normalizeGeminiModelId } from './models.js';

const PROVIDER_MODEL_SETTING = Object.freeze({
  gemini: 'default_gemini_model',
  openrouter: 'default_openrouter_model',
  manageit: 'default_manageit_model'
});

const MANAGEIT_MODEL_IDS = new Set([
  'manageit/auto:free',
  'manageit/lfm-3-1.7b:free',
  'manageit/nemotron-3-nano-omni-30b-a3b-reasoning:free',
  'manageit/nemotron-3-ultra-550b-a55b:free',
  'manageit/nemotron-3.5-lightning:free',
  'manageit/nemotron-3.5-super-vl:free',
  'manageit/flint-v1.1:free'
]);

export async function getPlatformAiSettings(db = pool) {
  const result = await db.query("SELECT value FROM global_settings WHERE key='ai'");
  const value = result.rows[0]?.value;
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

export async function getPlatformGeminiModel(db = pool) {
  const settings = await getPlatformAiSettings(db);
  return normalizeGeminiModelId(settings.default_gemini_model) || env.defaultGeminiModel;
}

export async function getPlatformGeminiModelCatalog(db = pool) {
  const settings = await getPlatformAiSettings(db);
  return settings.model_catalog || null;
}

export async function getPlatformAiSelection(db = pool) {
  const settings = await getPlatformAiSettings(db);
  const provider = Object.hasOwn(PROVIDER_MODEL_SETTING, settings.default_provider)
    ? settings.default_provider
    : 'gemini';
  const modelKey = PROVIDER_MODEL_SETTING[provider];
  const fallback = provider === 'gemini' ? env.defaultGeminiModel
    : provider === 'openrouter' ? 'openrouter/free'
      : 'manageit/auto:free';
  return {
    provider,
    model: String(settings[modelKey] || fallback),
    settings
  };
}

export async function setPlatformAiModel({ actorId, provider, model }, db = pool) {
  if (!isPlatformOwner(actorId, env.ownerId)) {
    const error = new Error('Only the platform owner may change the platform AI model');
    error.code = 'FORBIDDEN';
    throw error;
  }
  if (!Object.hasOwn(PROVIDER_MODEL_SETTING, provider)) throw new Error('ارائه‌دهنده هوش مصنوعی معتبر نیست.');

  const selected = provider === 'gemini'
    ? normalizeGeminiModelId(model)
    : String(model || '').trim();
  if (!selected) throw new Error('شناسه مدل معتبر نیست.');

  const settings = await getPlatformAiSettings(db);
  if (provider === 'gemini') {
    const entry = settings.model_catalog?.models?.find((item) => item.id === selected);
    if (!entry || entry.selectable !== true) throw new Error('این مدل در فهرست مدل‌های متنی Gemini نیست.');
  } else if (provider === 'openrouter') {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._/:+-]{0,179}$/.test(selected) || (selected !== 'openrouter/free' && !settings.openrouter_model_catalog?.models?.some((item) => item.id === selected))) {
      throw new Error('این مدل در فهرست فعلی OpenRouter وجود ندارد؛ فهرست را تازه‌سازی کن.');
    }
  } else if (!MANAGEIT_MODEL_IDS.has(selected)) {
    throw new Error('این مدل در فهرست ManageIt وجود ندارد.');
  }

  await db.query(
    `INSERT INTO global_settings(key,value) VALUES('ai',$1::jsonb)
     ON CONFLICT(key) DO UPDATE SET value=global_settings.value || EXCLUDED.value,updated_at=now()`,
    [JSON.stringify({ default_provider: provider, [PROVIDER_MODEL_SETTING[provider]]: selected })]
  );
  return { provider, model: selected };
}

export async function setPlatformGeminiModel({ actorId, model }, db = pool) {
  const result = await setPlatformAiModel({ actorId, provider: 'gemini', model }, db);
  return result.model;
}
