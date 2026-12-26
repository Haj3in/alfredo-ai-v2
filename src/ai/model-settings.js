import { env } from '../config/env.js';
import { pool } from '../database/pool.js';
import { isPlatformOwner } from '../auth/roles.js';
import { isSupportedGeminiChatModel } from './models.js';

export async function getPlatformGeminiModel(db = pool) {
  const result = await db.query(
    "SELECT value->>'default_gemini_model' AS model FROM global_settings WHERE key='ai'"
  );
  const configured = result.rows[0]?.model;
  return isSupportedGeminiChatModel(configured) ? configured : env.defaultGeminiModel;
}

export async function setPlatformGeminiModel({ actorId, model }, db = pool) {
  if (!isPlatformOwner(actorId, env.ownerId)) {
    const error = new Error('Only the platform owner may change the Gemini model');
    error.code = 'FORBIDDEN';
    throw error;
  }
  const selected = String(model || '').trim();
  if (!isSupportedGeminiChatModel(selected)) {
    throw new Error('مدل انتخاب‌شده در فهرست مدل‌های متنی پشتیبانی‌شده Alfredo نیست.');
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
