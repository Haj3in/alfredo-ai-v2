import { pool, withTransaction } from '../database/pool.js';
import { encryptSecret } from '../ai/crypto.js';
import { env } from '../config/env.js';

export async function ownerDashboard() {
  const [users, groups, jobs, today, keys, broadcasts, ads] = await Promise.all([
    pool.query('SELECT count(*)::int AS n FROM users WHERE is_blocked=false'),
    pool.query('SELECT count(*)::int AS n FROM telegram_groups WHERE is_enabled=true AND group_owner_user_id IS NOT NULL'),
    pool.query("SELECT count(*)::int AS n FROM jobs WHERE status IN ('pending','running')"),
    pool.query("SELECT count(DISTINCT request_id)::int AS n,coalesce(sum(input_tokens+output_tokens),0)::bigint AS tokens FROM ai_usage WHERE created_at >= date_trunc('day',now() AT TIME ZONE 'Asia/Tehran') AT TIME ZONE 'Asia/Tehran'"),
    pool.query("SELECT provider,status,count(*)::int AS n FROM api_credentials GROUP BY provider,status ORDER BY provider,status"),
    pool.query("SELECT id,status,sent_count,failed_count,created_at FROM broadcasts ORDER BY id DESC LIMIT 5"),
    pool.query('SELECT count(*)::int AS n FROM ad_campaigns WHERE enabled=true')
  ]);
  return {
    users: users.rows[0].n,
    groups: groups.rows[0].n,
    pendingJobs: jobs.rows[0].n,
    todayRequests: today.rows[0].n,
    todayTokens: today.rows[0].tokens,
    keys: keys.rows,
    broadcasts: broadcasts.rows,
    activeAds: ads.rows[0].n
  };
}

export async function startBroadcast(ownerId, message, target = 'private_users') {
  const text = String(message || '').trim();
  if (!text || text.length > 3900) throw new Error('متن پیام باید بین ۱ تا ۳۹۰۰ نویسه باشد.');
  if (!['private_users', 'all_groups'].includes(target)) throw new Error('مقصد پیام همگانی نامعتبر است.');
  return withTransaction(async (client) => {
    const result = await client.query(
      `INSERT INTO broadcasts(owner_id,message,target) VALUES($1,$2,$3) RETURNING id`,
      [ownerId, text, target]
    );
    const id = result.rows[0].id;
    const query = target === 'all_groups'
      ? `INSERT INTO broadcast_recipients(broadcast_id,chat_id)
         SELECT $1,chat_id FROM telegram_groups WHERE is_enabled=true AND group_owner_user_id IS NOT NULL ON CONFLICT DO NOTHING`
      : `INSERT INTO broadcast_recipients(broadcast_id,chat_id)
         SELECT $1,telegram_id FROM users WHERE is_blocked=false AND onboarding_complete=true ON CONFLICT DO NOTHING`;
    await client.query(query, [id]);
    const count = await client.query('SELECT count(*)::int AS n FROM broadcast_recipients WHERE broadcast_id=$1', [id]);
    await client.query(
      `INSERT INTO jobs(job_type,scope_key,payload,run_at) VALUES('broadcast_batch',NULL,$1::jsonb,now())`,
      [JSON.stringify({ broadcastId: id })]
    );
    return { id, recipients: count.rows[0].n };
  });
}

export async function setChannelGate({ enabled, channelId, channelUrl }) {
  const value = { enabled: Boolean(enabled), channel_id: String(channelId || ''), channel_url: String(channelUrl || '') };
  await pool.query(
    `INSERT INTO global_settings(key,value) VALUES('channel_gate',$1::jsonb)
     ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=now()`, [JSON.stringify(value)]
  );
  return value;
}

export async function setAdCampaign({ title, body, url, enabled, frequency }) {
  const safeFrequency = Math.min(1000, Math.max(1, Number(frequency) || 10));
  let safeUrl = null;
  if (url) {
    const parsed = new URL(String(url));
    if (parsed.protocol !== 'https:') throw new Error('لینک تبلیغ باید HTTPS باشد.');
    safeUrl = parsed.toString();
  }
  if (!String(body || '').trim()) throw new Error('متن تبلیغ خالی است.');
  return withTransaction(async (client) => {
    await client.query('UPDATE ad_campaigns SET enabled=false WHERE enabled=true');
    const result = await client.query(
      `INSERT INTO ad_campaigns(title,body,target_url,enabled,frequency)
       VALUES($1,$2,$3,$4,$5) RETURNING id,title,body,target_url,enabled,frequency`,
      [String(title || 'Sponsored'), String(body || '').trim().slice(0, 1000), safeUrl, Boolean(enabled), safeFrequency]
    );
    return result.rows[0];
  });
}

export async function setQuotaPolicy({ scopeType, scopeId, dailyRequests, dailyTokens = 0, perMinute = 0, timezone = 'Asia/Tehran' }) {
  const valid = ['global', 'user', 'group', 'member_group', 'private_user', 'private_global'];
  if (!valid.includes(scopeType)) throw new Error('Invalid quota scope');
  if (!Number.isInteger(Number(dailyRequests)) || Number(dailyRequests) < 0 || Number(dailyRequests) > 100000000) throw new Error('سهمیه درخواست باید عدد صحیح بین صفر تا ۱۰۰ میلیون باشد.');
  if (!Number.isInteger(Number(dailyTokens)) || Number(dailyTokens) < 0 || Number(dailyTokens) > 9000000000000000 || !Number.isInteger(Number(perMinute)) || Number(perMinute) < 0 || Number(perMinute) > 100000) throw new Error('سقف توکن و RPM باید عدد صحیح نامنفی و در محدوده مجاز باشند.');
  if (['global', 'private_global'].includes(scopeType) && String(scopeId) !== 'platform') throw new Error('شناسه سهمیه سراسری باید platform باشد.');
  const limit = Number(dailyRequests);
  await pool.query(
    `INSERT INTO quota_policies(scope_type,scope_id,daily_requests,daily_tokens,per_minute,timezone)
     VALUES($1,$2,$3,$4,$5,$6)
     ON CONFLICT(scope_type,scope_id) DO UPDATE SET daily_requests=EXCLUDED.daily_requests,daily_tokens=EXCLUDED.daily_tokens,per_minute=EXCLUDED.per_minute,timezone=EXCLUDED.timezone,updated_at=now()`,
    [scopeType, String(scopeId), limit, Math.max(0, Number(dailyTokens) || 0), Math.max(0, Number(perMinute) || 0), timezone]
  );
}

export async function addSystemGeminiKey({ projectId = null, apiKey, model = null, label = 'Gemini project' }) {
  if (projectId && !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(String(projectId))) throw new Error('شناسه پروژه گوگل معتبر نیست.');
  if (!String(apiKey || '').trim() || String(apiKey).length < 12) throw new Error('کلید Gemini معتبر نیست.');
  const encrypted = encryptSecret(apiKey, env.encryptionKey);
  return withTransaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('api-credentials:system:platform:gemini'))");
    const count = await client.query("SELECT count(*)::int AS n FROM api_credentials WHERE owner_type='system' AND owner_id='platform' AND provider='gemini'");
    if (Number(count.rows[0]?.n || 0) >= 100) throw new Error('حداکثر ۱۰۰ کلید Gemini سیستمی قابل ثبت است.');
    const result = await client.query(
      `INSERT INTO api_credentials(owner_type,owner_id,provider,label,project_ref,model,encrypted_secret)
       VALUES('system','platform','gemini',$1,$2,$3,$4) RETURNING id,label,project_ref,model,status`,
      [label.slice(0, 80), projectId, model, encrypted]
    );
    return result.rows[0];
  });
}

export async function listSystemGeminiKeys() {
  const result = await pool.query(
    `SELECT id,label,project_ref,model,status,cooldown_until,last_used_at,failure_count
     FROM api_credentials WHERE owner_type='system' AND owner_id='platform' AND provider='gemini' ORDER BY id`
  );
  return result.rows;
}

export async function deleteSystemGeminiKey(id) {
  const result = await pool.query("DELETE FROM api_credentials WHERE id=$1 AND owner_type='system' AND owner_id='platform'", [id]);
  return result.rowCount;
}
