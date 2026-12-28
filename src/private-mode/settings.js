import { pool } from '../database/pool.js';
import { withPrivateGrant } from './service.js';
import { normalizeGeminiModelId } from '../ai/models.js';

const DEFAULTS = Object.freeze({ tone_profile: 'unfiltered', tone_intensity: 5 });

/** Settings of the private profile only. Callers must have checked access. */
export async function getPrivateSettings(userId) {
  const result = await pool.query('SELECT tone_profile,tone_intensity,preferred_ai_model,fallback_ai_models FROM private_mode_settings WHERE user_id=$1', [String(userId)]);
  return result.rows[0] || { ...DEFAULTS };
}

export async function setPrivateTone(userId, toneProfile, grant) {
  await withPrivateGrant(userId, grant, (db) => db.query(
    `INSERT INTO private_mode_settings(user_id,tone_profile) VALUES($1,$2)
     ON CONFLICT(user_id) DO UPDATE SET tone_profile=EXCLUDED.tone_profile,updated_at=now()`,
    [String(userId), toneProfile]
  ));
}


export async function setPrivateAiModels(userId, { preferredModel, fallbackModels = [] }, grant) {
  const preferred = normalizeGeminiModelId(preferredModel);
  if (!preferred) throw new Error('شناسه مدل اصلی معتبر نیست.');
  if (!Array.isArray(fallbackModels) || fallbackModels.length > 3) {
    throw new Error('حداکثر سه مدل جایگزین می‌توانی تعیین کنی.');
  }
  const fallbacks = [...new Set(fallbackModels.map(normalizeGeminiModelId).filter(Boolean))]
    .filter((model) => model !== preferred);
  if (fallbacks.length !== fallbackModels.length) {
    throw new Error('فهرست مدل‌های جایگزین نامعتبر یا تکراری است.');
  }
  await withPrivateGrant(userId, grant, (db) => db.query(
    `INSERT INTO private_mode_settings(user_id,preferred_ai_model,fallback_ai_models)
     VALUES($1,$2,$3::jsonb)
     ON CONFLICT(user_id) DO UPDATE SET preferred_ai_model=EXCLUDED.preferred_ai_model,
       fallback_ai_models=EXCLUDED.fallback_ai_models,updated_at=now()`,
    [String(userId), preferred, JSON.stringify(fallbacks)]
  ));
  return { preferredModel: preferred, fallbackModels: fallbacks };
}
