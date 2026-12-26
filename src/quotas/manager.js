import { randomUUID, createHash } from 'node:crypto';
import { env } from '../config/env.js';
import { pool, withTransaction } from '../database/pool.js';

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

export async function reserveQuota({ userId, chatId, chatType, userOverride = null, groupOverride = null, memberGroupOverride = null, estimatedTokens = 1000 }) {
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
  if (chatType !== 'private') {
    scopes.push({ type: 'group', id: String(chatId), override: groupOverride, defaultLimit: Number(defaults.group_daily ?? env.defaultGroupDailyLimit), defaultPerMinute: Number(defaults.group_rpm ?? env.defaultGroupRpm) });
    scopes.push({ type: 'member_group', id: `${chatId}:${userId}`, override: memberGroupOverride, defaultLimit: Number(defaults.member_group_daily ?? env.defaultMemberGroupDailyLimit), defaultPerMinute: Number(defaults.member_group_rpm ?? env.defaultMemberGroupRpm) });
  }
  scopes.sort((a, b) => `${a.type}:${a.id}`.localeCompare(`${b.type}:${b.id}`));
  const id = randomUUID();

  await withTransaction(async (client) => {
    for (const scope of scopes) {
      await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [lockNumber(scope.type, scope.id, today)]);
      const policy = await getPolicy(client, scope.type, scope.id, scope.defaultLimit, scope.defaultPerMinute, timezone);
      const requestLimit = scope.override === null || scope.override === undefined
        ? Number(policy.daily_requests) : Number(scope.override);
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
      if (Number(policy.daily_tokens) > 0 && usedTokens + tokenEstimate > Number(policy.daily_tokens)) {
        const error = new Error(`سهمیه توکن روزانه ${scope.type} تکمیل شده است.`);
        error.code = 'QUOTA_EXCEEDED'; error.scope = scope; throw error;
      }
      if (Number(policy.per_minute) > 0) {
        await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [lockNumber(scope.type, scope.id, minute.toISOString())]);
        await client.query(
          `INSERT INTO quota_minute_buckets(scope_type,scope_id,bucket_minute)
           VALUES($1,$2,$3) ON CONFLICT DO NOTHING`, [scope.type, scope.id, minute]
        );
        const minuteRow = await client.query(
          `SELECT requests_used FROM quota_minute_buckets WHERE scope_type=$1 AND scope_id=$2 AND bucket_minute=$3 FOR UPDATE`,
          [scope.type, scope.id, minute]
        );
        if (Number(minuteRow.rows[0].requests_used) >= Number(policy.per_minute)) {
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

export async function getUsage({ userId, chatId = null, chatType = 'private' }) {
  const defaultsResult = await pool.query(`SELECT value FROM global_settings WHERE key='quota_defaults'`);
  const defaults = defaultsResult.rows[0]?.value || {};
  const timezone = defaults.timezone || 'Asia/Tehran';
  const today = dayKey(timezone);
  const scopes = [
    ['global', 'platform', Number(defaults.global_daily ?? env.defaultGlobalDailyLimit)],
    ['user', String(userId), Number(defaults.user_daily ?? env.defaultUserDailyLimit)],
    ...(chatType === 'private' ? [] : [
      ['group', String(chatId), Number(defaults.group_daily ?? env.defaultGroupDailyLimit)],
      ['member_group', `${chatId}:${userId}`, Number(defaults.member_group_daily ?? env.defaultMemberGroupDailyLimit)]
    ])
  ];
  const rows = [];
  for (const [type, id, fallbackLimit] of scopes) {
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
    rows.push({
      scope: type,
      used: Number(row?.requests_used || 0),
      reserved: Number(row?.requests_reserved || 0),
      limit: row?.daily_requests === null || row?.daily_requests === undefined ? fallbackLimit : Number(row.daily_requests),
      tokens: Number(row?.tokens_used || 0),
      tokenLimit: Number(row?.daily_tokens || 0),
      perMinute: Number(row?.per_minute ?? (type === 'global' ? env.defaultGlobalRpm : type === 'user' ? env.defaultUserRpm : type === 'group' ? env.defaultGroupRpm : env.defaultMemberGroupRpm))
    });
  }
  return rows;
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
