import { pool, withTransaction } from '../database/pool.js';
import { env } from '../config/env.js';
import { isPlatformOwner } from '../auth/roles.js';
import { forbidden } from '../features/flags.js';
import { ACCESS_LOCK_EXCLUSIVE, ACCESS_LOCK_SHARED, revoked } from './lock.js';

const TELEGRAM_USER_ID = /^[1-9]\d{4,19}$/;

function assertOwner(actorId) {
  if (!isPlatformOwner(actorId, env.ownerId)) throw forbidden();
}

function assertTarget(userId) {
  if (!TELEGRAM_USER_ID.test(String(userId || ''))) throw new Error('Invalid Telegram ID');
}

/**
 * The only authorization decision for the private profile. Returns an opaque grant
 * while `userId` may use it right now, otherwise null. A queued job may run only
 * if this still returns the grant it was enqueued with.
 */
export async function getPrivateAccess(userId, db = pool) {
  if (!TELEGRAM_USER_ID.test(String(userId || ''))) return null;
  const result = await db.query(
    `SELECT s.grant_id AS mode_grant, u.grant_id AS user_grant
       FROM private_mode_state s
       LEFT JOIN private_mode_users u ON u.user_id=$1 AND u.enabled
      WHERE s.enabled`, [String(userId)]
  );
  const row = result.rows[0];
  if (!row) return null;
  if (isPlatformOwner(userId, env.ownerId)) return `${row.mode_grant}:owner`;
  return row.user_grant === null ? null : `${row.mode_grant}:${row.user_grant}`;
}

/**
 * Runs `write` only while `grant` is still current, in one transaction with that
 * check. Access changes take the same lock exclusively, so each one either waits
 * for this write to commit or is committed before the check reads it.
 * `write` must use the given client only, never the pool.
 */
export async function withPrivateGrant(userId, grant, write) {
  return withTransaction(async (client) => {
    await client.query(ACCESS_LOCK_SHARED);
    // A deleted account takes no more writes; the owner has no allowlist row to lose.
    const account = await client.query('SELECT 1 FROM users WHERE telegram_id=$1', [String(userId)]);
    if (!grant || !account.rowCount || (await getPrivateAccess(userId, client)) !== grant) throw revoked();
    return write(client);
  });
}

/** Every change to who has access goes through here. */
async function changeAccess(change) {
  return withTransaction(async (client) => {
    await client.query(ACCESS_LOCK_EXCLUSIVE);
    return change(client);
  });
}

/** Private Mode exists only in a user's own one-to-one chat with the bot. */
export async function getPrivateChatAccess(chat, userId) {
  if (chat?.type !== 'private' || String(chat.id) !== String(userId)) return null;
  return getPrivateAccess(userId);
}

export async function getPrivateModeStatus({ actorId }) {
  assertOwner(actorId);
  const result = await pool.query(
    `SELECT s.enabled,
            (SELECT count(*)::int FROM private_mode_users) AS total,
            (SELECT count(*)::int FROM private_mode_users WHERE enabled) AS active
       FROM private_mode_state s`
  );
  return result.rows[0];
}

export async function setPrivateMode({ actorId, enabled }) {
  assertOwner(actorId);
  await changeAccess((db) => db.query(
    `UPDATE private_mode_state SET
       grant_id=CASE WHEN $1 AND NOT enabled THEN nextval('private_mode_grant_seq') ELSE grant_id END,
       enabled=$1, updated_by=$2, updated_at=now()`,
    [Boolean(enabled), String(actorId)]
  ));
}

/** Adds the user, or re-enables an existing entry. */
export async function addPrivateUser({ actorId, userId }) {
  assertOwner(actorId);
  assertTarget(userId);
  await changeAccess((db) => db.query(
    `INSERT INTO private_mode_users(user_id,grant_id,added_by)
     VALUES($1,nextval('private_mode_grant_seq'),$2)
     ON CONFLICT(user_id) DO UPDATE SET
       grant_id=CASE WHEN private_mode_users.enabled THEN private_mode_users.grant_id ELSE EXCLUDED.grant_id END,
       enabled=true, updated_at=now()`,
    [String(userId), String(actorId)]
  ));
}

/** Switches an existing entry on or off; returns false if the ID is not listed. */
export async function setPrivateUserEnabled({ actorId, userId, enabled }) {
  assertOwner(actorId);
  assertTarget(userId);
  const result = await changeAccess((db) => db.query(
    `UPDATE private_mode_users SET
       grant_id=CASE WHEN $2 AND NOT enabled THEN nextval('private_mode_grant_seq') ELSE grant_id END,
       enabled=$2, updated_at=now()
     WHERE user_id=$1`,
    [String(userId), Boolean(enabled)]
  ));
  return result.rowCount > 0;
}

/** Removes access only. The user's private memory and history are kept. */
export async function removePrivateUser({ actorId, userId }) {
  assertOwner(actorId);
  assertTarget(userId);
  const result = await changeAccess((db) => db.query('DELETE FROM private_mode_users WHERE user_id=$1', [String(userId)]));
  return result.rowCount > 0;
}

export async function listPrivateUsers({ actorId }) {
  assertOwner(actorId);
  const result = await pool.query('SELECT user_id,enabled FROM private_mode_users ORDER BY enabled DESC, created_at, user_id LIMIT 100');
  return result.rows;
}
