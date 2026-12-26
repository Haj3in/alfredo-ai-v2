import { pool } from '../database/pool.js';

export async function maybeGetAd({ scopeType, scopeId, optedOut = false }) {
  if (optedOut) return null;
  const campaign = await pool.query(
    `SELECT * FROM ad_campaigns WHERE enabled=true
       AND (starts_at IS NULL OR starts_at <= now())
       AND (ends_at IS NULL OR ends_at > now())
     ORDER BY updated_at DESC LIMIT 1`
  );
  const row = campaign.rows[0];
  if (!row) return null;
  // Count responses and reserve the next impression in a single atomic upsert.
  // Resetting inside the same statement prevents concurrent worker jobs from
  // sending duplicate ads when several replies arrive at the threshold.
  const result = await pool.query(
    `INSERT INTO ad_delivery_counters(scope_type,scope_id,campaign_id,reply_count,last_sent_at)
     VALUES($1,$2,$3,CASE WHEN $4=1 THEN 0 ELSE 1 END,CASE WHEN $4=1 THEN now() ELSE NULL END)
     ON CONFLICT(scope_type,scope_id,campaign_id) DO UPDATE
       SET reply_count=CASE WHEN ad_delivery_counters.reply_count+1 >= $4 THEN 0 ELSE ad_delivery_counters.reply_count+1 END,
           last_sent_at=CASE WHEN ad_delivery_counters.reply_count+1 >= $4 THEN now() ELSE ad_delivery_counters.last_sent_at END
     RETURNING (reply_count=0) AS should_deliver`,
    [scopeType, String(scopeId), row.id, row.frequency]
  );
  return result.rows[0]?.should_deliver ? row : null;
}

export async function recordAdImpression({ campaignId }) {
  await pool.query('UPDATE ad_campaigns SET impressions=impressions+1 WHERE id=$1', [campaignId]);
}
