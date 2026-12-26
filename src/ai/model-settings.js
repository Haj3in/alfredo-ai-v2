import { env } from '../config/env.js';
import { pool } from '../database/pool.js';
import { isPlatformOwner } from '../auth/roles.js';
import { normalizeGeminiModelId } from './models.js';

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

export async function setPlatformGeminiModel({ actorId, model }, db = pool) {
  if (!isPlatformOwner(actorId, env.ownerId)) {
    const error = new Error('Only the platform owner may change the Gemini model');
    error.code = 'FORBIDDEN';
    throw error;
  }
  const selected = normalizeGeminiModelId(model);
  if (!selected) throw new Error('شناسه مدل معتبر نیست.');

  const catalog = await getPlatformGeminiModelCatalog(db);
  const entry = catalog?.models?.find((item) => item.id === selected);
  if (!entry || entry.selectable !== true) {
    throw new Error('این مدل برای پاسخ‌گویی متنی Alfredo قابل انتخاب نیست.');
  }

  await db.query(
    `INSERT INTO global_settings(key,value)
     VALUES('ai',jsonb_build_object('default_gemini_model',$1))
     ON CONFLICT(key) DO UPDATE
       SET value=global_settings.value || EXCLUDED.value, updated_at=now()`,
    [selected]
  );
  return selected;
}
