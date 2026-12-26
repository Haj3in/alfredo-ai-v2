import { pool } from '../database/pool.js';
import { FLAGS, isFeatureEnabled } from '../features/flags.js';

/**
 * The only paid entitlement source. Returns null unless sales are enabled AND
 * the user holds an active, started and unexpired subscription. Expiry is
 * evaluated by the database on every call, so no cleanup job is required.
 */
export async function getActiveSubscription(userId, db = pool) {
  if (!(await isFeatureEnabled(FLAGS.SUBSCRIPTION_SALES, db))) return null;
  const result = await db.query(
    `SELECT s.id, s.expires_at, p.name AS plan_name, p.daily_requests, p.daily_tokens, p.per_minute
       FROM user_subscriptions s JOIN subscription_plans p ON p.id=s.plan_id
      WHERE s.user_id=$1 AND s.status='active' AND s.starts_at <= now() AND s.expires_at > now()
      ORDER BY p.daily_requests DESC, s.expires_at DESC LIMIT 1`,
    [String(userId)]
  );
  return result.rows[0] || null;
}

/**
 * No payment gateway has been chosen or approved by the owner, so there is
 * intentionally no way to create or confirm a payment, flag on or off.
 */
async function refuseSale() {
  const enabled = await isFeatureEnabled(FLAGS.SUBSCRIPTION_SALES);
  const error = new Error(enabled ? 'No payment gateway is configured' : 'Subscription sales are disabled');
  error.code = enabled ? 'PAYMENT_GATEWAY_MISSING' : 'SALES_DISABLED';
  throw error;
}

export const createSubscriptionOrder = () => refuseSale();
export const confirmSubscriptionPayment = () => refuseSale();
