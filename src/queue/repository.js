import { pool, withTransaction } from '../database/pool.js';
import { env } from '../config/env.js';

// Private jobs have their own type, so code that predates Private Mode rejects
// them as unknown instead of answering them with the public profile.
export const PRIVATE_AI_JOB = 'ai_reply_private';

export async function enqueueJob(jobType, payload, runAt = new Date(), dedupeKey = null) {
  const isAiReply = jobType === 'ai_reply' || jobType === PRIVATE_AI_JOB;
  const isPrivate = payload.chatType === 'private';
  const scopeKey = isAiReply
    ? `${isPrivate ? 'private' : 'group'}:${isPrivate ? payload.userId : payload.chatId}`
    : null;
  const userScopeKey = isAiReply ? `user:${payload.userId}` : null;
  const groupScopeKey = isAiReply && !isPrivate ? `group:${payload.chatId}` : null;

  if (isAiReply && scopeKey) {
    return withTransaction(async (client) => {
      const locks = [scopeKey, userScopeKey, groupScopeKey].filter(Boolean).sort();
      for (const lock of locks) await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [lock]);
      if (dedupeKey) {
        const duplicate = await client.query('SELECT id FROM jobs WHERE dedupe_key=$1', [dedupeKey]);
        if (duplicate.rowCount) return null;
      }
      for (const key of [userScopeKey, groupScopeKey].filter(Boolean)) {
        const queued = await client.query(
          `SELECT count(*)::int AS n FROM jobs
           WHERE (user_scope_key=$1 OR group_scope_key=$1)
             AND status IN ('pending','running')`, [key]
        );
        if (queued.rows[0].n >= env.aiMaxPendingPerScope) return null;
      }
      const result = await client.query(
        `INSERT INTO jobs(job_type,scope_key,user_scope_key,group_scope_key,dedupe_key,payload,run_at)
         VALUES($1,$2,$3,$4,$5,$6::jsonb,$7) RETURNING id`,
        [jobType, scopeKey, userScopeKey, groupScopeKey, dedupeKey, JSON.stringify(payload), runAt]
      );
      return result.rows[0]?.id || null;
    });
  }

  const result = await pool.query(
    `INSERT INTO jobs(job_type,scope_key,dedupe_key,payload,run_at)
     VALUES($1,$2,$3,$4::jsonb,$5) RETURNING id`,
    [jobType, scopeKey, dedupeKey, JSON.stringify(payload), runAt]
  );
  return result.rows[0]?.id || null;
}

export async function claimJob() {
  const result = await pool.query(`
    WITH candidate AS (
      SELECT j.id FROM jobs j
      WHERE j.run_at <= now()
        AND (j.status='pending' OR (j.status='running' AND j.locked_until < now()))
        AND (j.scope_key IS NULL OR NOT EXISTS (
          SELECT 1 FROM jobs prior
          WHERE prior.scope_key=j.scope_key AND prior.id<j.id
            AND prior.status IN ('pending','running')
        ))
      ORDER BY j.run_at,j.id
      LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE jobs j SET status='running',attempts=attempts+1,
      locked_until=now()+interval '5 minutes'
    FROM candidate c WHERE j.id=c.id
    RETURNING j.*`);
  return result.rows[0] || null;
}

export async function extendJobLock(id) {
  await pool.query("UPDATE jobs SET locked_until=now()+interval '5 minutes' WHERE id=$1 AND status='running'", [id]);
}

export async function completeJob(id) {
  // AI payloads contain user text and Telegram message metadata. Clear them as soon
  // as processing succeeds; queue history needs status, not conversation content.
  await pool.query("UPDATE jobs SET status='done',completed_at=now(),locked_until=NULL, payload=CASE WHEN job_type IN ('ai_reply','ai_reply_private') THEN '{}'::jsonb ELSE payload END WHERE id=$1", [id]);
}

export async function retryJob(id, error, delaySeconds = 5, maxAttempts = 4) {
  await pool.query(
    `UPDATE jobs SET status=CASE WHEN attempts >= $4 THEN 'failed' ELSE 'pending' END,
      run_at=now()+($3 * interval '1 second'),locked_until=NULL,last_error=$2,
      completed_at=CASE WHEN attempts >= $4 THEN now() ELSE NULL END,
      payload=CASE WHEN attempts >= $4 AND job_type IN ('ai_reply','ai_reply_private') THEN '{}'::jsonb ELSE payload END
     WHERE id=$1`,
    [id, String(error?.message || error).slice(0, 1000), delaySeconds, maxAttempts]
  );
}
