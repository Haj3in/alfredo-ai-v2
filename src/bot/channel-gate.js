import { pool } from '../database/pool.js';
import { isPlatformOwner } from '../auth/roles.js';
import { env } from '../config/env.js';

export async function getChannelGate() {
  const result = await pool.query(`SELECT value FROM global_settings WHERE key='channel_gate'`);
  const stored = result.rows[0]?.value || {};
  const hasStoredTarget = Boolean(stored.channel_id || stored.channel_url);
  if (result.rowCount && hasStoredTarget) return { ...stored, enabled: stored.enabled === true };
  const channelId = stored.channel_id || env.requiredChannelId;
  const channelUrl = stored.channel_url || env.requiredChannelUrl;
  return { ...stored, channel_id: channelId, channel_url: channelUrl, enabled: stored.enabled === true || Boolean(env.requiredChannelId && env.requiredChannelUrl) };
}

export async function checkChannelMembership(api, userId) {
  const gate = await getChannelGate();
  if (!gate.enabled || !gate.channel_id) return { required: false, joined: true, gate };
  try {
    const member = await api.getChatMember(gate.channel_id, Number(userId));
    const joined = ['creator', 'administrator', 'member'].includes(member.status) ||
      (member.status === 'restricted' && member.is_member === true);
    return { required: true, joined, gate };
  } catch (error) {
    return { required: true, joined: false, unavailable: true, gate, error };
  }
}

export async function userPassesChannelGate(bot, userId) {
  if (isPlatformOwner(userId, env.ownerId)) return { required: false, joined: true };
  return checkChannelMembership(bot, userId);
}
