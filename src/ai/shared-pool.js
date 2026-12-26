import { pool, withTransaction } from '../database/pool.js';
import { env } from '../config/env.js';
import { isPlatformOwner } from '../auth/roles.js';
import { FLAGS, isFeatureEnabled, forbidden } from '../features/flags.js';

export const DEFAULT_SHARED_DAILY_LIMIT = 20;
const DAY_SQL = "(now() AT TIME ZONE 'Asia/Tehran')::date";
const USABLE_SQL = "(c.status='active' OR (c.status='cooldown' AND c.cooldown_until <= now()))";

async function defaultLimit(db) {
  const result = await db.query("SELECT value FROM global_settings WHERE key='shared_pool'");
  return Number(result.rows[0]?.value?.daily_limit ?? DEFAULT_SHARED_DAILY_LIMIT);
}

/** Consent switch. Only ever touches keys that belong to `userId`. */
export async function setKeySharing({ userId, shared, credentialId = null }) {
  const params = [String(userId), Boolean(shared)];
  const idClause = credentialId ? ` AND id=$${params.push(credentialId)}` : '';
  const result = await pool.query(
    `UPDATE api_credentials SET is_shared=$2,
       shared_consent_at=CASE WHEN $2 THEN COALESCE(shared_consent_at, now()) ELSE NULL END,
       updated_at=now()
     WHERE owner_type='user' AND owner_id=$1 AND provider='gemini'
       AND (NOT $2 OR status NOT IN ('disabled','invalid'))${idClause}`,
    params
  );
  return result.rowCount;
}

/** Least-recently-used candidates, excluding the requester's own keys when asked. */
export async function listSharedCandidates({ excludeOwnerId = null, limit = 5 } = {}) {
  if (!(await isFeatureEnabled(FLAGS.SHARED_POOL))) return [];
  const fallback = await defaultLimit(pool);
  const result = await pool.query(
    `SELECT c.id, c.owner_type, c.owner_id, c.provider, c.project_ref, c.model, c.encrypted_secret
       FROM api_credentials c
       LEFT JOIN users u ON u.telegram_id::text = c.owner_id
       LEFT JOIN shared_key_usage s ON s.credential_id=c.id AND s.usage_day=${DAY_SQL}
      WHERE c.is_shared AND c.owner_type='user' AND c.provider='gemini' AND ${USABLE_SQL}
        AND COALESCE(u.is_blocked,false)=false
        AND COALESCE(s.requests,0) < COALESCE(c.shared_daily_limit,$1)
        AND ($2::text IS NULL OR c.owner_id <> $2::text)
      ORDER BY c.last_used_at NULLS FIRST, c.id
      LIMIT $3`,
    [fallback, excludeOwnerId === null ? null : String(excludeOwnerId), limit]
  );
  return result.rows;
}

/**
 * Atomically claims one request of a shared key's daily allowance. The row lock
 * serialises concurrent callers and re-reads consent, so /shareapi off applies
 * to every attempt that has not been sent yet.
 */
export async function reserveSharedUse(credentialId) {
  return withTransaction(async (client) => {
    if (!(await isFeatureEnabled(FLAGS.SHARED_POOL, client))) return false;
    const locked = await client.query(
      `SELECT c.shared_daily_limit FROM api_credentials c
        WHERE c.id=$1 AND c.is_shared AND ${USABLE_SQL} FOR UPDATE`, [credentialId]
    );
    if (!locked.rowCount) return false;
    const limit = Number(locked.rows[0].shared_daily_limit ?? (await defaultLimit(client)));
    if (limit <= 0) return false;
    const claimed = await client.query(
      `INSERT INTO shared_key_usage(credential_id,usage_day,requests) VALUES($1,${DAY_SQL},1)
       ON CONFLICT(credential_id,usage_day) DO UPDATE SET requests=shared_key_usage.requests+1
         WHERE shared_key_usage.requests < $2
       RETURNING requests`,
      [credentialId, limit]
    );
    if (!claimed.rowCount) return false;
    await client.query('UPDATE api_credentials SET last_used_at=now() WHERE id=$1', [credentialId]);
    return true;
  });
}

export async function setSharedDailyLimit({ actorId, limit, credentialId = null }) {
  if (!isPlatformOwner(actorId, env.ownerId)) throw forbidden();
  if (!Number.isInteger(limit) || limit < 0 || limit > 100000) throw new Error('Invalid shared limit');
  if (credentialId) {
    const result = await pool.query(
      "UPDATE api_credentials SET shared_daily_limit=$2,updated_at=now() WHERE id=$1 AND owner_type='user'", [credentialId, limit]
    );
    return result.rowCount;
  }
  await pool.query(
    `INSERT INTO global_settings(key,value) VALUES('shared_pool', jsonb_build_object('daily_limit',$1::int))
     ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=now()`, [limit]
  );
  return 1;
}

export async function sharedPoolOverview({ actorId }) {
  if (!isPlatformOwner(actorId, env.ownerId)) throw forbidden();
  const limit = await defaultLimit(pool);
  const rows = await pool.query(
    `SELECT c.id, c.owner_id, c.status, COALESCE(s.requests,0)::int AS used,
            COALESCE(c.shared_daily_limit,$1)::int AS daily_limit
       FROM api_credentials c
       LEFT JOIN shared_key_usage s ON s.credential_id=c.id AND s.usage_day=${DAY_SQL}
      WHERE c.is_shared ORDER BY c.id LIMIT 40`, [limit]
  );
  return { enabled: await isFeatureEnabled(FLAGS.SHARED_POOL), defaultLimit: limit, rows: rows.rows };
}
