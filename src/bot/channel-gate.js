import { randomUUID } from 'node:crypto';
import { pool, withTransaction } from '../database/pool.js';
import { isPlatformOwner } from '../auth/roles.js';
import { env } from '../config/env.js';
import { getTelegramChannelButtonUrl } from './channel-links.js';

const isMemberStatus = (member) =>
  ['creator', 'administrator', 'member'].includes(member?.status) ||
  (member?.status === 'restricted' && member?.is_member === true);

export async function getChannelGate() {
  const result = await pool.query(`SELECT value FROM global_settings WHERE key='channel_gate'`);
  const stored = result.rows[0]?.value || {};
  const hasStoredTarget = Boolean(stored.channel_id || stored.channel_url);
  if (result.rowCount && hasStoredTarget) return { ...stored, enabled: stored.enabled === true };
  const channelId = stored.channel_id || env.requiredChannelId;
  const channelUrl = stored.channel_url || env.requiredChannelUrl;
  return { ...stored, channel_id: channelId, channel_url: channelUrl, enabled: stored.enabled === true || Boolean(env.requiredChannelId && env.requiredChannelUrl) };
}

export async function addRequiredChannel({ chatId, title, channelUrl }) {
  const result = await pool.query(
    `INSERT INTO required_channels(chat_id,title,channel_url,enabled)
     VALUES($1,$2,$3,true)
     ON CONFLICT(chat_id) DO UPDATE SET title=EXCLUDED.title,channel_url=EXCLUDED.channel_url,enabled=true,updated_at=now()
     RETURNING id,chat_id,title,channel_url,enabled`,
    [String(chatId), String(title || 'Telegram channel').slice(0, 180), String(channelUrl)]
  );
  return result.rows[0];
}

export async function setRequiredChannelEnabled(chatId, enabled, alternateId = null) {
  const result = await pool.query(
    'UPDATE required_channels SET enabled=$2,updated_at=now() WHERE chat_id=$1 OR ($3::text IS NOT NULL AND chat_id=$3)',
    [String(chatId), Boolean(enabled), alternateId === null ? null : String(alternateId)]
  );
  return result.rowCount;
}

export async function removeRequiredChannel(id) {
  const channel = await pool.query('SELECT chat_id FROM required_channels WHERE id=$1', [Number(id)]);
  if (!channel.rowCount) return 0;
  const legacyChatId = String(channel.rows[0].chat_id);
  if (legacyChatId === String(env.requiredChannelId || '')) {
    await pool.query(
      `UPDATE global_settings
          SET value=jsonb_build_object('enabled',false,'channel_id',$1,'channel_url',$2),updated_at=now()
        WHERE key='channel_gate'`,
      [legacyChatId, env.requiredChannelUrl]
    );
  } else {
    await pool.query(
      `UPDATE global_settings SET value=jsonb_set(value,'{enabled}','false'::jsonb),updated_at=now()
        WHERE key='channel_gate' AND value->>'channel_id'=$1`,
      [legacyChatId]
    );
  }
  const result = await pool.query('DELETE FROM required_channels WHERE id=$1', [Number(id)]);
  return result.rowCount;
}

export async function listRequiredChannels() {
  const result = await pool.query(
    `SELECT c.id,c.chat_id,c.title,c.channel_url,c.enabled,
            COALESCE(sum(l.clicks),0)::bigint AS clicks,
            count(DISTINCT l.joined_user_id)::int AS members,
            count(DISTINCT l.user_id)::int AS prompted
       FROM required_channels c
       LEFT JOIN channel_join_links l ON l.channel_id=c.id
      GROUP BY c.id ORDER BY c.id`
  );
  return result.rows;
}

export async function getRequiredChannels() {
  // Import the legacy single-channel/environment configuration without overwriting an owner disable action.
  const legacy = await getChannelGate();
  if (legacy.enabled && legacy.channel_id && legacy.channel_url) {
    await pool.query(
      `INSERT INTO required_channels(chat_id,title,channel_url,enabled)
       VALUES($1,'Required Telegram channel',$2,true) ON CONFLICT(chat_id) DO NOTHING`,
      [String(legacy.channel_id), String(legacy.channel_url)]
    );
  }
  const result = await pool.query(
    'SELECT id,chat_id,title,channel_url FROM required_channels WHERE enabled=true ORDER BY id'
  );
  return result.rows;
}

export async function getChannelJoinUrl(channelId, userId) {
  const token = randomUUID();
  const inserted = await pool.query(
    `INSERT INTO channel_join_links(token,channel_id,user_id)
     VALUES($1,$2,$3)
     ON CONFLICT(channel_id,user_id) DO NOTHING
     RETURNING token`,
    [token, Number(channelId), String(userId)]
  );
  const stored = inserted.rows[0] || (await pool.query(
    'SELECT token FROM channel_join_links WHERE channel_id=$1 AND user_id=$2',
    [Number(channelId), String(userId)]
  )).rows[0];
  return `${env.publicBaseUrl.replace(/\/$/, '')}/join/${stored.token}`;
}

export async function resolveTrackedJoin(bot, token) {
  return withTransaction(async (client) => {
    const result = await client.query(
      `SELECT l.*,c.chat_id,c.channel_url
         FROM channel_join_links l JOIN required_channels c ON c.id=l.channel_id
        WHERE l.token=$1 AND c.enabled=true FOR UPDATE OF l`, [String(token)]
    );
    if (!result.rowCount) return null;
    const row = result.rows[0];
    if (row.joined_user_id) {
      await client.query('UPDATE channel_join_links SET clicks=clicks+1,updated_at=now() WHERE token=$1', [String(token)]);
      return row.channel_url;
    }
    let inviteLink = row.invite_link;
    const expiresAt = row.invite_expires_at ? new Date(row.invite_expires_at).getTime() : 0;
    if (!inviteLink || expiresAt <= Date.now()) {
      const invite = await bot.api.createChatInviteLink(row.chat_id, {
        member_limit: 1,
        expire_date: Math.floor(Date.now() / 1000) + 24 * 60 * 60,
        name: `Alfredo-${row.user_id}`
      });
      inviteLink = invite.invite_link;
      await client.query(
        `UPDATE channel_join_links SET invite_link=$2,invite_expires_at=to_timestamp($3),clicks=clicks+1,updated_at=now() WHERE token=$1`,
        [String(token), inviteLink, Math.floor(Date.now() / 1000) + 24 * 60 * 60]
      );
    } else {
      await client.query('UPDATE channel_join_links SET clicks=clicks+1,updated_at=now() WHERE token=$1', [String(token)]);
    }
    return inviteLink;
  });
}

export async function recordChannelMemberUpdate(update) {
  const event = update?.chat_member;
  const oldMember = event?.old_chat_member;
  const newMember = event?.new_chat_member;
  if (!event || !isMemberStatus(newMember) || isMemberStatus(oldMember)) return 0;
  const inviteLink = event.invite_link?.invite_link;
  const member = newMember?.user;
  if (!inviteLink || !member?.id) return 0;
  const result = await pool.query(
    `UPDATE channel_join_links
        SET joined_user_id=$2,joined_username=$3,joined_first_name=$4,joined_at=now(),updated_at=now()
      WHERE invite_link=$1 AND joined_user_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM channel_join_links prior WHERE prior.channel_id=channel_join_links.channel_id AND prior.joined_user_id=$2)
      RETURNING channel_id`,
    [inviteLink, String(member.id), member.username || null, member.first_name || null]
  );
  return result.rowCount;
}

export async function getChannelStats(channelId = null) {
  const channels = await listRequiredChannels();
  const selected = channelId ? channels.filter((channel) => Number(channel.id) === Number(channelId)) : channels;
  const rows = [];
  for (const channel of selected) {
    let members = { rows: [] };
    if (channelId) {
      members = await pool.query(
        `SELECT joined_user_id,joined_username,joined_first_name,joined_at
           FROM channel_join_links
          WHERE channel_id=$1 AND joined_user_id IS NOT NULL
          ORDER BY joined_at DESC LIMIT 20`, [channel.id]
      );
    }
    rows.push({ ...channel, memberList: members.rows });
  }
  return rows;
}

// Join buttons open t.me directly, where Telegram reports no clicks. So we count
// who was shown the lock, and who was later confirmed as a member.
async function recordGateResult(channelId, userId, joined) {
  const query = joined
    ? `UPDATE channel_join_links SET joined_user_id=user_id,joined_at=now(),updated_at=now()
        WHERE channel_id=$1 AND user_id=$2 AND joined_user_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM channel_join_links p WHERE p.channel_id=$1 AND p.joined_user_id=$2)`
    : `INSERT INTO channel_join_links(token,channel_id,user_id) VALUES($3,$1,$2) ON CONFLICT(channel_id,user_id) DO NOTHING`;
  const params = [Number(channelId), String(userId)];
  if (!joined) params.push(randomUUID());
  // Statistics must never block access to the bot.
  await pool.query(query, params).catch((error) => console.error('[channels] stats update failed', error.message));
}

export async function checkChannelMembership(api, userId) {
  const channels = await getRequiredChannels();
  if (channels.length) {
    const pending = [];
    let unavailable = false;
    for (const channel of channels) {
      try {
        const member = await api.getChatMember(channel.chat_id, Number(userId));
        const joined = isMemberStatus(member);
        if (!joined) pending.push({ ...channel, url: getTelegramChannelButtonUrl(channel) });
        await recordGateResult(channel.id, userId, joined);
      } catch {
        unavailable = true;
        pending.push({ ...channel, url: getTelegramChannelButtonUrl(channel) });
      }
    }
    return { required: true, joined: pending.length === 0, unavailable, channels: pending, gate: { channel_url: pending[0]?.url || null } };
  }
  const gate = await getChannelGate();
  if (!gate.enabled || !gate.channel_id) return { required: false, joined: true, gate };
  try {
    const member = await api.getChatMember(gate.channel_id, Number(userId));
    return { required: true, joined: isMemberStatus(member), gate };
  } catch (error) {
    return { required: true, joined: false, unavailable: true, gate, error };
  }
}

export async function userPassesChannelGate(bot, userId) {
  if (isPlatformOwner(userId, env.ownerId)) return { required: false, joined: true };
  return checkChannelMembership(bot, userId);
}
