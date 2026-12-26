-- Alfredo V2: Gemini-only runtime, opt-in shared key pool, dormant subscriptions
-- and owner-granted personal quota exemptions. Additive: no row is deleted.

-- OpenRouter credentials are kept (encrypted) for controlled recovery/removal.
ALTER TABLE api_credentials ADD COLUMN IF NOT EXISTS disabled_reason text;
UPDATE api_credentials
   SET disabled_reason='openrouter_retired', status='disabled', updated_at=now()
 WHERE provider='openrouter' AND status <> 'disabled';

-- Sharing is an explicit, per-key opt-in. Existing keys stay private.
ALTER TABLE api_credentials ADD COLUMN IF NOT EXISTS is_shared boolean NOT NULL DEFAULT false;
ALTER TABLE api_credentials ADD COLUMN IF NOT EXISTS shared_consent_at timestamptz;
ALTER TABLE api_credentials ADD COLUMN IF NOT EXISTS shared_daily_limit integer
  CHECK (shared_daily_limit IS NULL OR shared_daily_limit >= 0);
ALTER TABLE api_credentials ADD CONSTRAINT api_credentials_shared_scope_check
  CHECK (NOT is_shared OR (owner_type='user' AND provider='gemini'));
CREATE INDEX IF NOT EXISTS api_credentials_shared_idx
  ON api_credentials(last_used_at NULLS FIRST, id) WHERE is_shared;

CREATE TABLE IF NOT EXISTS shared_key_usage (
  credential_id bigint NOT NULL REFERENCES api_credentials(id) ON DELETE CASCADE,
  usage_day date NOT NULL,
  requests integer NOT NULL DEFAULT 0 CHECK (requests >= 0),
  PRIMARY KEY (credential_id, usage_day)
);

-- ai_usage.user_id stays the requester; these record whose key served it.
ALTER TABLE ai_usage ADD COLUMN IF NOT EXISTS key_owner_id bigint;
ALTER TABLE ai_usage ADD COLUMN IF NOT EXISTS key_source text
  CHECK (key_source IS NULL OR key_source IN ('personal','group','system','shared'));
CREATE INDEX IF NOT EXISTS ai_usage_key_owner_idx ON ai_usage(key_owner_id, created_at DESC);

INSERT INTO global_settings(key, value)
VALUES ('shared_pool', jsonb_build_object('daily_limit', 20))
ON CONFLICT(key) DO NOTHING;

CREATE TABLE IF NOT EXISTS feature_flags (
  name text PRIMARY KEY,
  enabled boolean NOT NULL DEFAULT false,
  updated_by bigint,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO feature_flags(name, enabled) VALUES
  ('subscription_sales_enabled', false),
  ('shared_api_pool_enabled', false)
ON CONFLICT(name) DO NOTHING;

-- No plans, prices or currencies are seeded on purpose.
CREATE TABLE IF NOT EXISTS subscription_plans (
  id bigserial PRIMARY KEY,
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  daily_requests integer NOT NULL CHECK (daily_requests > 0),
  daily_tokens bigint CHECK (daily_tokens IS NULL OR daily_tokens > 0),
  per_minute integer CHECK (per_minute IS NULL OR per_minute > 0),
  duration_days integer NOT NULL CHECK (duration_days > 0),
  price_amount numeric(18,2) NOT NULL CHECK (price_amount >= 0),
  currency text NOT NULL,
  is_active boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS user_subscriptions (
  id bigserial PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
  plan_id bigint NOT NULL REFERENCES subscription_plans(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','active','expired','cancelled')),
  starts_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'active' OR (starts_at IS NOT NULL AND expires_at IS NOT NULL AND expires_at > starts_at))
);
CREATE INDEX IF NOT EXISTS user_subscriptions_lookup_idx ON user_subscriptions(user_id, status, expires_at);

-- Purchase/renewal history. Kept (anonymised) when an account is deleted.
CREATE TABLE IF NOT EXISTS subscription_payments (
  id bigserial PRIMARY KEY,
  user_id bigint REFERENCES users(telegram_id) ON DELETE SET NULL,
  subscription_id bigint REFERENCES user_subscriptions(id) ON DELETE SET NULL,
  plan_id bigint NOT NULL REFERENCES subscription_plans(id) ON DELETE RESTRICT,
  kind text NOT NULL DEFAULT 'purchase' CHECK (kind IN ('purchase','renewal')),
  amount numeric(18,2) NOT NULL CHECK (amount >= 0),
  currency text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','failed','refunded')),
  gateway text,
  gateway_transaction_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS subscription_payments_tx_idx
  ON subscription_payments(gateway, gateway_transaction_id) WHERE gateway_transaction_id IS NOT NULL;

-- No foreign key: the owner may exempt a Telegram ID before its first /start.
CREATE TABLE IF NOT EXISTS user_quota_exemptions (
  user_id bigint PRIMARY KEY,
  granted_by bigint NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
