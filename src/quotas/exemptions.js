import { pool } from '../database/pool.js';
import { env } from '../config/env.js';
import { isPlatformOwner } from '../auth/roles.js';
import { forbidden } from '../features/flags.js';

export async function isQuotaExempt(userId, db = pool) {
  if (isPlatformOwner(userId, env.ownerId)) return true;
  const result = await db.query('SELECT 1 FROM user_quota_exemptions WHERE user_id=$1 AND is_active', [String(userId)]);
  return result.rowCount > 0;
}

export async function setQuotaExemption({ actorId, userId, active, note = null }) {
  if (!isPlatformOwner(actorId, env.ownerId)) throw forbidden();
  if (!/^\d{5,20}$/.test(String(userId))) throw new Error('Invalid Telegram ID');
  await pool.query(
    `INSERT INTO user_quota_exemptions(user_id,granted_by,is_active,note) VALUES($1,$2,$3,$4)
     ON CONFLICT(user_id) DO UPDATE SET granted_by=EXCLUDED.granted_by,is_active=EXCLUDED.is_active,
       note=COALESCE(EXCLUDED.note,user_quota_exemptions.note),updated_at=now()`,
    [String(userId), String(actorId), Boolean(active), note ? String(note).slice(0, 200) : null]
  );
}

export async function listQuotaExemptions({ actorId }) {
  if (!isPlatformOwner(actorId, env.ownerId)) throw forbidden();
  const result = await pool.query('SELECT user_id,is_active,note,updated_at FROM user_quota_exemptions ORDER BY is_active DESC, updated_at DESC LIMIT 50');
  return result.rows;
}
