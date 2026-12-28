import { pool } from './pool.js';
import { ACCESS_LOCK_EXCLUSIVE } from '../private-mode/lock.js';

export async function ensureUser(from) {
  const id = String(from.id);
  await pool.query(
    `INSERT INTO users(telegram_id,username,first_name,last_name,language_code,last_seen_at)
     VALUES ($1,$2,$3,$4,$5,now())
     ON CONFLICT(telegram_id) DO UPDATE SET username=EXCLUDED.username,
       first_name=EXCLUDED.first_name,last_name=EXCLUDED.last_name,
       language_code=EXCLUDED.language_code,last_seen_at=CASE WHEN users.last_seen_at < now()-interval '10 minutes' THEN now() ELSE users.last_seen_at END
     WHERE users.username IS DISTINCT FROM EXCLUDED.username OR users.first_name IS DISTINCT FROM EXCLUDED.first_name
        OR users.last_name IS DISTINCT FROM EXCLUDED.last_name OR users.language_code IS DISTINCT FROM EXCLUDED.language_code
        OR users.last_seen_at < now()-interval '10 minutes'`,
    [id, from.username || null, from.first_name || null, from.last_name || null, from.language_code || null]
  );
  await pool.query('INSERT INTO user_settings(user_id) VALUES($1) ON CONFLICT DO NOTHING', [id]);
  return id;
}

export async function ensureGroup(chat) {
  await pool.query(
    `INSERT INTO telegram_groups(chat_id,title,username) VALUES($1,$2,$3)
     ON CONFLICT(chat_id) DO UPDATE SET title=EXCLUDED.title,username=EXCLUDED.username,updated_at=now()
     WHERE telegram_groups.title IS DISTINCT FROM EXCLUDED.title OR telegram_groups.username IS DISTINCT FROM EXCLUDED.username`,
    [String(chat.id), chat.title || null, chat.username || null]
  );
  await pool.query('INSERT INTO group_settings(chat_id) VALUES($1) ON CONFLICT DO NOTHING', [String(chat.id)]);
}

export async function getUserSettings(userId) {
  const result = await pool.query('SELECT s.*,u.ads_opt_out FROM user_settings s JOIN users u ON u.telegram_id=s.user_id WHERE s.user_id=$1', [userId]);
  return result.rows[0] || { tone_profile: 'unfiltered', tone_intensity: 5, smart_replies: true, auto_participation: false };
}

export async function getGroupSettings(chatId) {
  const result = await pool.query('SELECT * FROM group_settings WHERE chat_id=$1', [chatId]);
  return result.rows[0] || { tone_profile: 'unfiltered', tone_intensity: 5, mention_enabled: true, auto_participation: false, memory_enabled: true, ads_enabled: true };
}

export async function isBlocked(userId) {
  const result = await pool.query('SELECT is_blocked FROM users WHERE telegram_id=$1', [userId]);
  return !result.rowCount || result.rows[0].is_blocked === true;
}

export async function groupOwnerId(chatId) {
  const result = await pool.query('SELECT group_owner_user_id FROM telegram_groups WHERE chat_id=$1', [chatId]);
  return result.rows[0]?.group_owner_user_id ? String(result.rows[0].group_owner_user_id) : null;
}

export async function deleteUserData(userId) {
  const id = String(userId);
  const { withTransaction } = await import('./pool.js');
  await withTransaction(async (client) => {
    // Lets in-flight private writes commit first, so they are deleted with the rest.
    await client.query(ACCESS_LOCK_EXCLUSIVE);
    const reservations = await client.query(
      `SELECT id,bucket_day,scopes,tokens_reserved FROM quota_reservations
       WHERE user_id=$1 AND status='reserved' FOR UPDATE`, [id]
    );
    for (const reservation of reservations.rows) {
      const scopes = Array.isArray(reservation.scopes) ? reservation.scopes : JSON.parse(reservation.scopes);
      for (const scope of scopes) {
        await client.query(
          `UPDATE quota_buckets SET requests_reserved=GREATEST(0,requests_reserved-1),
           tokens_reserved=GREATEST(0,tokens_reserved-$4),updated_at=now()
           WHERE scope_type=$1 AND scope_id=$2 AND bucket_day=$3`,
          [scope.type, scope.id, reservation.bucket_day, Number(reservation.tokens_reserved || 0)]
        );
      }
    }
    await client.query('DELETE FROM memories WHERE (scope_type IN (\'private\',\'private_mode\') AND scope_id=$1) OR owner_user_id=$2', [id, id]);
    await client.query("DELETE FROM conversations WHERE scope_type IN ('private','private_mode') AND scope_id=$1", [id]);
    const affectedGroups = await client.query("SELECT DISTINCT scope_id FROM conversations WHERE scope_type='group' AND user_id=$1", [id]);
    await client.query("DELETE FROM conversations WHERE scope_type='group' AND user_id=$1", [id]);
    for (const row of affectedGroups.rows) {
      // Group summaries contain speaker names and paraphrases; clear affected summaries
      // rather than leave personally identifiable fragments after account deletion.
      await client.query("DELETE FROM conversation_summaries WHERE scope_type='group' AND scope_id=$1", [row.scope_id]);
    }
    await client.query('UPDATE conversations SET user_id=NULL WHERE user_id=$1', [id]);
    await client.query("DELETE FROM conversation_summaries WHERE scope_type IN ('private','private_mode') AND scope_id=$1", [id]);
    await client.query("DELETE FROM api_credentials WHERE owner_type='user' AND owner_id=$1", [id]);
    await client.query("DELETE FROM quota_policies WHERE (scope_type IN ('user','private_user') AND scope_id=$1) OR (scope_type='member_group' AND scope_id LIKE '%:' || $1)", [id]);
    await client.query("DELETE FROM quota_buckets WHERE (scope_type IN ('user','private_user') AND scope_id=$1) OR (scope_type='member_group' AND scope_id LIKE '%:' || $1)", [id]);
    await client.query("DELETE FROM quota_minute_buckets WHERE (scope_type IN ('user','private_user') AND scope_id=$1) OR (scope_type='member_group' AND scope_id LIKE '%:' || $1)", [id]);
    await client.query('DELETE FROM ai_usage WHERE user_id=$1', [id]);
    // Other people's usage rows stay, but must no longer point at this account.
    await client.query('UPDATE ai_usage SET key_owner_id=NULL WHERE key_owner_id=$1', [id]);
    await client.query('DELETE FROM user_quota_exemptions WHERE user_id=$1', [id]);
    await client.query('DELETE FROM private_mode_users WHERE user_id=$1', [id]);
    await client.query('DELETE FROM private_mode_settings WHERE user_id=$1', [id]);
    await client.query("DELETE FROM ad_delivery_counters WHERE scope_type='private' AND scope_id=$1", [id]);
    await client.query("DELETE FROM jobs WHERE job_type IN ('ai_reply','ai_reply_private') AND payload->>'userId'=$1", [id]);
    await client.query('DELETE FROM broadcast_recipients WHERE chat_id=$1', [id]);
    await client.query('DELETE FROM group_members WHERE user_id=$1', [id]);
    await client.query('DELETE FROM broadcasts WHERE owner_id=$1', [id]);
    await client.query('DELETE FROM users WHERE telegram_id=$1', [id]);
  });
}
