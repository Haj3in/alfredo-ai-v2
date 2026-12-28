import { randomUUID, createHash } from 'node:crypto';
import { env } from '../config/env.js';
import { pool, withTransaction } from '../database/pool.js';
import { isQuotaExempt } from './exemptions.js';
import { getActiveSubscription } from '../subscriptions/service.js';

function dayKey(timeZone = 'Asia/Tehran', date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function lockNumber(scopeType, scopeId, bucket) {
  return createHash('sha256').update(`${scopeType}:${scopeId}:${bucket}`).digest().readBigInt64BE(0).toString();
}

async function getPolicy(client, scopeType, scopeId, defaults, defaultPerMinute, timezone) {
  const found = await client.query(
    'SELECT daily_requests, daily_tokens, per_minute, timezone FROM quota_policies WHERE scope_type=$1 AND scope_id=$2',
    [scopeType, scopeId]
  );
  if (found.rowCount) return found.rows[0];
  await client.query(
    `INSERT INTO quota_policies(scope_type, scope_id, daily_requests, daily_tokens, per_minute, timezone)
     VALUES ($1,$2,$3,0,$4,$5) ON CONFLICT DO NOTHING`,
    [scopeType, scopeId, defaults, defaultPerMinute, timezone]
  );
  const created = await client.query(
    'SELECT daily_requests, daily_tokens, per_minute, timezone FROM quota_policies WHERE scope_type=$1 AND scope_id=$2',
    [scopeType, scopeId]
  );
  return created.rows[0];
}

// 0 means "unlimited" in policies, so an upgrade must never turn it into a cap.
const raise = (base, plan) => (base === 0 || plan === null || plan === undefined ? base : Math.max(base, Number(plan)));

/**
 * Effective limits for one scope. Priority for personal scopes:
 * owner/exemption > active subscription > admin policy, override or default.
 * Global and group scopes are never affected by either.
 */
function effectiveLimits(scopeType, policy, override, { exempt, subscription }) {
  let requests = override === null || override === undefined ? Number(policy.daily_requests) : Number(override);
  let tokens = Number(policy.daily_tokens);
  let perMinute = Number(policy.per_minute);
  if (exempt && ['user', 'member_group', 'private_user'].includes(scopeType)) return { requests: 0, tokens: 0, perMinute: 0 };
  if (subscription && scopeType === 'user') {
    requests = raise(requests, subscription.daily_requests);
    tokens = raise(tokens, subscription.daily_tokens);
    perMinute = raise(perMinute, subscription.per_minute);
  }
  return { requests, tokens, perMinute };
}

async function getEntitlement(userId, db) {
  const exempt = await isQuotaExempt(userId, db);
  const subscription = exempt ? null : await getActiveSubscription(userId, db);
  return { exempt, subscription };
}

export async function reserveQuota({ userId, chatId, chatType, userOverride = null, groupOverride = null, memberGroupOverride = null, estimatedTokens = 1000, profile = 'public' }) {
  const globalPolicy = await pool.query(`SELECT value FROM global_settings WHERE key='quota_defaults'`);
  const defaults = globalPolicy.rows[0]?.value || {};
  const timezone = defaults.timezone || 'Asia/Tehran';
  const today = dayKey(timezone);
  const minute = new Date(Math.floor(Date.now() / 60000) * 60000);
  const tokenEstimate = Math.max(1, Math.min(100000, Math.ceil(Number(estimatedTokens) || 1000)));
  const scopes = [
    { type: 'global', id: 'platform', override: null, defaultLimit: Number(defaults.global_daily ?? env.defaultGlobalDailyLimit), defaultPerMinute: Number(defaults.global_rpm ?? env.defaultGlobalRpm) },
    { type: 'user', id: String(userId), override: userOverride, defaultLimit: Number(defaults.user_daily ?? env.defaultUserDailyLimit), defaultPerMinute: Number(defaults.user_rpm ?? env.defaultUserRpm) }
  ];
  // Private Mode counts only in its own buckets, including its own platform-wide ceiling.
  if (profile === 'private') {
    scopes[0] = { ...scopes[0], type: 'private_global' };
    scopes[1] = { ...scopes[1], type: 'private_user', override: null };
  }
  if (chatType !== 'private') {
    scopes.push({ type: 'group', id: String(chatId), override: groupOverride, defaultLimit: Number(defaults.group_daily ?? env.defaultGroupDailyLimit), defaultPerMinute: Number(defaults.group_rpm ?? env.defaultGroupRpm) });
    scopes.push({ type: 'member_group', id: `${chatId}:${userId}`, override: memberGroupOverride, defaultLimit: Number(defaults.member_group_daily ?? env.defaultMemberGroupDailyLimit), defaultPerMinute: Number(defaults.member_group_rpm ?? env.defaultMemberGroupRpm) });
  }
  scopes.sort((a, b) => `${a.type}:${a.id}`.localeCompare(`${b.type}:${b.id}`));
  const id = randomUUID();

  await withTransaction(async (client) => {
    const entitlement = await getEntitlement(userId, client);
    for (const scope of scopes) {
      await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [lockNumber(scope.type, scope.id, today)]);
      const policy = await getPolicy(client, scope.type, scope.id, scope.defaultLimit, scope.defaultPerMinute, timezone);
      const limits = effectiveLimits(scope.type, policy, scope.override, entitlement);
      const requestLimit = limits.requests;
      await client.query(
        `INSERT INTO quota_buckets(scope_type, scope_id, bucket_day)
         VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
        [scope.type, scope.id, today]
      );
      const current = await client.query(
        `SELECT requests_used, requests_reserved, tokens_used, tokens_reserved FROM quota_buckets
         WHERE scope_type=$1 AND scope_id=$2 AND bucket_day=$3 FOR UPDATE`,
        [scope.type, scope.id, today]
      );
      const bucket = current.rows[0];
      const usedRequests = Number(bucket.requests_used) + Number(bucket.requests_reserved);
      const usedTokens = Number(bucket.tokens_used) + Number(bucket.tokens_reserved);
      if (requestLimit > 0 && usedRequests >= requestLimit) {
        const error = new Error(`سهمیه روزانه ${scope.type} تکمیل شده است.`);
        error.code = 'QUOTA_EXCEEDED'; error.scope = { ...scope, limit: requestLimit }; throw error;
      }
      if (limits.tokens > 0 && usedTokens + tokenEstimate > limits.tokens) {
        const error = new Error(`سهمیه توکن روزانه ${scope.type} تکمیل شده است.`);
        error.code = 'QUOTA_EXCEEDED'; error.scope = scope; throw error;
      }
      if (limits.perMinute > 0) {
        await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [lockNumber(scope.type, scope.id, minute.toISOString())]);
        await client.query(
          `INSERT INTO quota_minute_buckets(scope_type,scope_id,bucket_minute)
           VALUES($1,$2,$3) ON CONFLICT DO NOTHING`, [scope.type, scope.id, minute]
        );
        const minuteRow = await client.query(
          `SELECT requests_used FROM quota_minute_buckets WHERE scope_type=$1 AND scope_id=$2 AND bucket_minute=$3 FOR UPDATE`,
          [scope.type, scope.id, minute]
        );
        if (Number(minuteRow.rows[0].requests_used) >= limits.perMinute) {
          const error = new Error(`محدودیت درخواست در دقیقه برای ${scope.type} تکمیل شده است.`);
          error.code = 'QUOTA_EXCEEDED'; error.scope = scope; throw error;
        }
        await client.query(
          `UPDATE quota_minute_buckets SET requests_used=requests_used+1 WHERE scope_type=$1 AND scope_id=$2 AND bucket_minute=$3`,
          [scope.type, scope.id, minute]
        );
      }
      await client.query(
        `UPDATE quota_buckets SET requests_reserved=requests_reserved+1,
          tokens_reserved=tokens_reserved+$4, updated_at=now()
         WHERE scope_type=$1 AND scope_id=$2 AND bucket_day=$3`,
        [scope.type, scope.id, today, tokenEstimate]
      );
    }
    await client.query(
      `INSERT INTO quota_reservations(id,user_id,chat_id,bucket_day,scopes,tokens_reserved)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6)`,
      [id, userId, chatId, today, JSON.stringify(scopes), tokenEstimate]
    );
  });
  return { id, day: today, scopes, estimatedTokens: tokenEstimate };
}

export async function finishQuota(reservation, { commit, tokens = 0 } = {}) {
  if (!reservation?.id) return;
  await withTransaction(async (client) => {
    const result = await client.query('SELECT * FROM quota_reservations WHERE id=$1 FOR UPDATE', [reservation.id]);
    if (!result.rowCount || result.rows[0].status !== 'reserved') return;
    const row = result.rows[0];
    const scopes = Array.isArray(row.scopes) ? row.scopes : JSON.parse(row.scopes);
    for (const scope of scopes) {
      await client.query(
        `UPDATE quota_buckets SET requests_reserved=GREATEST(0,requests_reserved-1),
         requests_used=requests_used+$4, tokens_reserved=GREATEST(0,tokens_reserved-$5),
         tokens_used=tokens_used+$6, updated_at=now()
         WHERE scope_type=$1 AND scope_id=$2 AND bucket_day=$3`,
        [scope.type, scope.id, row.bucket_day, commit ? 1 : 0, Number(row.tokens_reserved), commit ? Math.max(0, Number(tokens) || 0) : 0]
      );
    }
    await client.query(`UPDATE quota_reservations SET status=$2, completed_at=now() WHERE id=$1`, [reservation.id, commit ? 'committed' : 'released']);
  });
}

export async function getUsage({ userId, chatId = null, chatType = 'private', userOverride = null, groupOverride = null, memberGroupOverride = null, profile = 'public' }) {
  const defaultsResult = await pool.query(`SELECT value FROM global_settings WHERE key='quota_defaults'`);
  const defaults = defaultsResult.rows[0]?.value || {};
  const timezone = defaults.timezone || 'Asia/Tehran';
  const today = dayKey(timezone);
  const found = await getEntitlement(userId, pool);
  // Subscriptions raise public limits only.
  const entitlement = profile === 'private' ? { ...found, subscription: null } : found;
  const scopes = [
    ['global', 'platform', null, Number(defaults.global_daily ?? env.defaultGlobalDailyLimit), Number(defaults.global_rpm ?? env.defaultGlobalRpm)],
    ['user', String(userId), userOverride, Number(defaults.user_daily ?? env.defaultUserDailyLimit), Number(defaults.user_rpm ?? env.defaultUserRpm)],
    ...(chatType === 'private' ? [] : [
      ['group', String(chatId), groupOverride, Number(defaults.group_daily ?? env.defaultGroupDailyLimit), Number(defaults.group_rpm ?? env.defaultGroupRpm)],
      ['member_group', `${chatId}:${userId}`, memberGroupOverride, Number(defaults.member_group_daily ?? env.defaultMemberGroupDailyLimit), Number(defaults.member_group_rpm ?? env.defaultMemberGroupRpm)]
    ])
  ];
  if (profile === 'private') {
    scopes[0][0] = 'private_global';
    scopes[1][0] = 'private_user';
    scopes[1][2] = null;
  }
  const rows = [];
  for (const [type, id, override, fallbackLimit, fallbackPerMinute] of scopes) {
    const result = await pool.query(
      `SELECT COALESCE(b.requests_used,0)::int AS requests_used,
              COALESCE(b.requests_reserved,0)::int AS requests_reserved,
              COALESCE(b.tokens_used,0)::bigint AS tokens_used,
              p.daily_requests,p.daily_tokens,p.per_minute
       FROM (SELECT 1) seed
       LEFT JOIN quota_policies p ON p.scope_type=$1 AND p.scope_id=$2
       LEFT JOIN quota_buckets b ON b.scope_type=$1 AND b.scope_id=$2 AND b.bucket_day=$3`,
      [type, id, today]
    );
    const row = result.rows[0];
    const limits = effectiveLimits(type, {
      daily_requests: row?.daily_requests ?? fallbackLimit,
      daily_tokens: row?.daily_tokens ?? 0,
      per_minute: row?.per_minute ?? fallbackPerMinute
    }, override, entitlement);
    rows.push({
      scope: type,
      used: Number(row?.requests_used || 0),
      reserved: Number(row?.requests_reserved || 0),
      limit: limits.requests,
      tokens: Number(row?.tokens_used || 0),
      tokenLimit: limits.tokens,
      perMinute: limits.perMinute,
      exempt: entitlement.exempt && ['user', 'member_group', 'private_user'].includes(type)
    });
  }
  const account = entitlement.exempt ? 'exempt' : entitlement.subscription ? 'subscription' : 'regular';
  return { account, subscription: entitlement.subscription, rows };
}


export async function releaseStaleQuotaReservations({ ageMinutes = 10, limit = 250 } = {}) {
  return withTransaction(async (client) => {
    const result = await client.query(
      `SELECT id,bucket_day,scopes,tokens_reserved FROM quota_reservations
       WHERE status='reserved' AND created_at < now()-($1 * interval '1 minute')
       ORDER BY created_at LIMIT $2 FOR UPDATE SKIP LOCKED`,
      [Math.max(5, Number(ageMinutes) || 10), Math.min(1000, Math.max(1, Number(limit) || 250))]
    );
    for (const row of result.rows) {
      const scopes = Array.isArray(row.scopes) ? row.scopes : JSON.parse(row.scopes);
      for (const scope of scopes) {
        await client.query(
          `UPDATE quota_buckets SET requests_reserved=GREATEST(0,requests_reserved-1),
           tokens_reserved=GREATEST(0,tokens_reserved-$4),updated_at=now()
           WHERE scope_type=$1 AND scope_id=$2 AND bucket_day=$3`,
          [scope.type, scope.id, row.bucket_day, Number(row.tokens_reserved || 0)]
        );
      }
      await client.query("UPDATE quota_reservations SET status='released',completed_at=now() WHERE id=$1", [row.id]);
    }
    return result.rowCount;
  });
}
