import { pool } from '../database/pool.js';
import { env } from '../config/env.js';
import { isPlatformOwner } from '../auth/roles.js';

export const FLAGS = Object.freeze({
  SUBSCRIPTION_SALES: 'subscription_sales_enabled',
  SHARED_POOL: 'shared_api_pool_enabled',
  MODERATION_SYSTEM: 'moderation_system_enabled',
  MODERATION_INSULTS: 'moderation_targeted_insults_enabled',
  MODERATION_REPEAT_SPAM: 'moderation_repeat_spam_enabled',
  MODERATION_WARNINGS: 'moderation_warnings_enabled',
  MODERATION_AUTO_MUTES: 'moderation_auto_mutes_enabled'
});

const MODERATION_FLAG_NAMES = [
  FLAGS.MODERATION_SYSTEM,
  FLAGS.MODERATION_INSULTS,
  FLAGS.MODERATION_REPEAT_SPAM,
  FLAGS.MODERATION_WARNINGS,
  FLAGS.MODERATION_AUTO_MUTES
];

export async function isFeatureEnabled(name, db = pool) {
  const result = await db.query('SELECT enabled FROM feature_flags WHERE name=$1', [name]);
  return result.rows[0]?.enabled === true;
}

export async function getModerationSettings(db = pool) {
  const result = await db.query(
    'SELECT name,enabled FROM feature_flags WHERE name = ANY($1::text[])',
    [MODERATION_FLAG_NAMES]
  );
  const values = new Map(result.rows.map((row) => [row.name, row.enabled === true]));
  return {
    systemEnabled: values.has(FLAGS.MODERATION_SYSTEM) ? values.get(FLAGS.MODERATION_SYSTEM) : false,
    targetedInsultsEnabled: values.has(FLAGS.MODERATION_INSULTS) ? values.get(FLAGS.MODERATION_INSULTS) : true,
    repeatSpamEnabled: values.has(FLAGS.MODERATION_REPEAT_SPAM) ? values.get(FLAGS.MODERATION_REPEAT_SPAM) : true,
    warningsEnabled: values.has(FLAGS.MODERATION_WARNINGS) ? values.get(FLAGS.MODERATION_WARNINGS) : true,
    automaticMutesEnabled: values.has(FLAGS.MODERATION_AUTO_MUTES) ? values.get(FLAGS.MODERATION_AUTO_MUTES) : true
  };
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
