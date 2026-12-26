import { pool } from '../database/pool.js';
import { env } from '../config/env.js';
import { isPlatformOwner } from '../auth/roles.js';

export const FLAGS = Object.freeze({
  SUBSCRIPTION_SALES: 'subscription_sales_enabled',
  SHARED_POOL: 'shared_api_pool_enabled'
});

export async function isFeatureEnabled(name, db = pool) {
  const result = await db.query('SELECT enabled FROM feature_flags WHERE name=$1', [name]);
  return result.rows[0]?.enabled === true;
}

export async function setFeatureFlag({ actorId, name, enabled }) {
  if (!isPlatformOwner(actorId, env.ownerId)) throw forbidden();
  if (!Object.values(FLAGS).includes(name)) throw new Error('Unknown feature flag');
  await pool.query(
    `INSERT INTO feature_flags(name,enabled,updated_by) VALUES($1,$2,$3)
     ON CONFLICT(name) DO UPDATE SET enabled=EXCLUDED.enabled,updated_by=EXCLUDED.updated_by,updated_at=now()`,
    [name, Boolean(enabled), String(actorId)]
  );
}

export function forbidden() {
  const error = new Error('Only the platform owner may do this');
  error.code = 'FORBIDDEN';
  return error;
}
