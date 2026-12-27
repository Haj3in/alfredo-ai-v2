import { pool } from '../database/pool.js';

export const DEFAULT_AI_TOKEN_CAPS = Object.freeze({ private: 512, group: 400 });

export async function getAiTokenCaps() {
  const result = await pool.query("SELECT value FROM global_settings WHERE key='ai_token_caps'");
  const value = result.rows[0]?.value || {};
  const safe = (raw, fallback) => Number.isInteger(Number(raw)) && Number(raw) >= 32 && Number(raw) <= 2048
    ? Number(raw) : fallback;
  return {
    private: safe(value.private, DEFAULT_AI_TOKEN_CAPS.private),
    group: safe(value.group, DEFAULT_AI_TOKEN_CAPS.group)
  };
}

export async function setAiTokenCap(scope, value) {
  if (!['private', 'group'].includes(scope)) throw new Error('محدوده سقف توکن نامعتبر است.');
  const cap = Number(value);
  if (!Number.isInteger(cap) || cap < 32 || cap > 2048) {
    throw new Error('سقف خروجی باید عدد صحیح بین ۳۲ تا ۲۰۴۸ باشد.');
  }
  const caps = await getAiTokenCaps();
  caps[scope] = cap;
  await pool.query(
    `INSERT INTO global_settings(key,value) VALUES('ai_token_caps',$1::jsonb)
     ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=now()`,
    [JSON.stringify(caps)]
  );
  return caps;
}
