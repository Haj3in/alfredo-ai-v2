CREATE TABLE IF NOT EXISTS users (
  telegram_id bigint PRIMARY KEY,
  username text,
  first_name text,
  last_name text,
  language_code text,
  is_blocked boolean NOT NULL DEFAULT false,
  started_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  ads_opt_out boolean NOT NULL DEFAULT false,
  onboarding_complete boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS telegram_groups (
  chat_id bigint PRIMARY KEY,
  title text,
  username text,
  group_owner_user_id bigint REFERENCES users(telegram_id) ON DELETE SET NULL,
  is_enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS group_members (
  chat_id bigint NOT NULL REFERENCES telegram_groups(chat_id) ON DELETE CASCADE,
  user_id bigint NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('member','admin','bot_manager','group_owner')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chat_id, user_id)
);

CREATE TABLE IF NOT EXISTS user_settings (
  user_id bigint PRIMARY KEY REFERENCES users(telegram_id) ON DELETE CASCADE,
  tone_profile text NOT NULL DEFAULT 'unfiltered',
  tone_intensity smallint NOT NULL DEFAULT 5 CHECK (tone_intensity BETWEEN 0 AND 5),
  smart_replies boolean NOT NULL DEFAULT true,
  auto_participation boolean NOT NULL DEFAULT false,
  daily_limit_override integer CHECK (daily_limit_override IS NULL OR daily_limit_override >= 0),
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS group_settings (
  chat_id bigint PRIMARY KEY REFERENCES telegram_groups(chat_id) ON DELETE CASCADE,
  tone_profile text NOT NULL DEFAULT 'unfiltered',
  tone_intensity smallint NOT NULL DEFAULT 5 CHECK (tone_intensity BETWEEN 0 AND 5),
  ai_enabled boolean NOT NULL DEFAULT true,
  auto_participation boolean NOT NULL DEFAULT false,
  auto_daily_limit integer NOT NULL DEFAULT 10 CHECK (auto_daily_limit BETWEEN 0 AND 100),
  auto_attempts_today integer NOT NULL DEFAULT 0 CHECK (auto_attempts_today >= 0),
  auto_counter_day date,
  auto_last_attempt_at timestamptz,
  last_auto_reply_hash text,
  auto_cooldown_seconds integer NOT NULL DEFAULT 180 CHECK (auto_cooldown_seconds BETWEEN 30 AND 3600),
  daily_limit_override integer CHECK (daily_limit_override IS NULL OR daily_limit_override >= 0),
  member_daily_limit_override integer CHECK (member_daily_limit_override IS NULL OR member_daily_limit_override >= 0),
  memory_enabled boolean NOT NULL DEFAULT true,
  ads_enabled boolean NOT NULL DEFAULT true,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS api_credentials (
  id bigserial PRIMARY KEY,
  owner_type text NOT NULL CHECK (owner_type IN ('system','user','group')),
  owner_id text NOT NULL,
  provider text NOT NULL CHECK (provider IN ('gemini','openrouter')),
  label text NOT NULL DEFAULT 'API key',
  project_ref text,
  model text,
  encrypted_secret text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','cooldown','disabled','invalid')),
  cooldown_until timestamptz,
  last_used_at timestamptz,
  failure_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS api_credentials_lookup_idx ON api_credentials(owner_type, owner_id, provider, status, cooldown_until);
CREATE INDEX IF NOT EXISTS api_credentials_project_idx ON api_credentials(provider, project_ref, status);

CREATE TABLE IF NOT EXISTS quota_policies (
  scope_type text NOT NULL CHECK (scope_type IN ('global','user','group','member_group')),
  scope_id text NOT NULL,
  daily_requests integer NOT NULL CHECK (daily_requests >= 0),
  daily_tokens bigint NOT NULL DEFAULT 0 CHECK (daily_tokens >= 0),
  per_minute integer NOT NULL DEFAULT 0 CHECK (per_minute >= 0),
  timezone text NOT NULL DEFAULT 'Asia/Tehran',
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(scope_type, scope_id)
);

CREATE TABLE IF NOT EXISTS quota_buckets (
  scope_type text NOT NULL,
  scope_id text NOT NULL,
  bucket_day date NOT NULL,
  requests_used integer NOT NULL DEFAULT 0,
  requests_reserved integer NOT NULL DEFAULT 0,
  tokens_used bigint NOT NULL DEFAULT 0,
  tokens_reserved bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(scope_type, scope_id, bucket_day)
);

CREATE TABLE IF NOT EXISTS quota_minute_buckets (
  scope_type text NOT NULL,
  scope_id text NOT NULL,
  bucket_minute timestamptz NOT NULL,
  requests_used integer NOT NULL DEFAULT 0,
  PRIMARY KEY(scope_type,scope_id,bucket_minute)
);
CREATE INDEX IF NOT EXISTS quota_minute_cleanup_idx ON quota_minute_buckets(bucket_minute);

CREATE TABLE IF NOT EXISTS quota_reservations (
  id uuid PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
  chat_id bigint NOT NULL,
  bucket_day date NOT NULL,
  scopes jsonb NOT NULL,
  tokens_reserved bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved','committed','released')),
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS quota_reservations_user_idx ON quota_reservations(user_id, bucket_day);

CREATE TABLE IF NOT EXISTS conversations (
  id bigserial PRIMARY KEY,
  scope_type text NOT NULL CHECK (scope_type IN ('private','group')),
  scope_id text NOT NULL,
  user_id bigint,
  role text NOT NULL CHECK (role IN ('user','assistant','system')),
  content text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS conversations_scope_idx ON conversations(scope_type, scope_id, created_at DESC);
CREATE INDEX IF NOT EXISTS conversations_user_idx ON conversations(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS conversation_summaries (
  scope_type text NOT NULL,
  scope_id text NOT NULL,
  summary text NOT NULL,
  through_id bigint,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(scope_type, scope_id)
);

CREATE TABLE IF NOT EXISTS memories (
  id bigserial PRIMARY KEY,
  scope_type text NOT NULL CHECK (scope_type IN ('private','group')),
  scope_id text NOT NULL,
  owner_user_id bigint,
  category text NOT NULL DEFAULT 'context' CHECK (category IN ('preference','interest','project','context','group_fact','nickname')),
  content text NOT NULL CHECK (length(content) BETWEEN 1 AND 500),
  source text NOT NULL DEFAULT 'user',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS memories_scope_idx ON memories(scope_type, scope_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS memories_owner_idx ON memories(owner_user_id, scope_type);

CREATE TABLE IF NOT EXISTS processed_updates (
  update_id bigint PRIMARY KEY,
  processed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS jobs (
  id bigserial PRIMARY KEY,
  job_type text NOT NULL,
  scope_key text,
  user_scope_key text,
  group_scope_key text,
  dedupe_key text UNIQUE,
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','done','failed')),
  attempts integer NOT NULL DEFAULT 0,
  run_at timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS jobs_ready_idx ON jobs(status, run_at, id) WHERE status IN ('pending','running');
CREATE INDEX IF NOT EXISTS jobs_scope_fifo_idx ON jobs(scope_key,id,status) WHERE scope_key IS NOT NULL AND status IN ('pending','running');
CREATE INDEX IF NOT EXISTS jobs_user_pending_idx ON jobs(user_scope_key,status) WHERE user_scope_key IS NOT NULL AND status IN ('pending','running');
CREATE INDEX IF NOT EXISTS jobs_group_pending_idx ON jobs(group_scope_key,status) WHERE group_scope_key IS NOT NULL AND status IN ('pending','running');

CREATE TABLE IF NOT EXISTS ai_usage (
  id bigserial PRIMARY KEY,
  request_id uuid NOT NULL,
  user_id bigint,
  chat_id bigint,
  provider text,
  model text,
  credential_id bigint REFERENCES api_credentials(id) ON DELETE SET NULL,
  input_tokens integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  status text NOT NULL,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_usage_date_idx ON ai_usage(created_at DESC);

CREATE TABLE IF NOT EXISTS global_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS broadcasts (
  id bigserial PRIMARY KEY,
  owner_id bigint NOT NULL,
  message text NOT NULL,
  target text NOT NULL DEFAULT 'private_users' CHECK (target IN ('private_users','all_groups')),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','cancelled')),
  sent_count integer NOT NULL DEFAULT 0,
  failed_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE TABLE IF NOT EXISTS broadcast_recipients (
  broadcast_id bigint NOT NULL REFERENCES broadcasts(id) ON DELETE CASCADE,
  chat_id bigint NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','failed','skipped')),
  last_error text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(broadcast_id, chat_id)
);
CREATE INDEX IF NOT EXISTS broadcast_recipient_pending_idx ON broadcast_recipients(broadcast_id, status);

CREATE TABLE IF NOT EXISTS ad_campaigns (
  id bigserial PRIMARY KEY,
  title text NOT NULL,
  body text NOT NULL,
  target_url text,
  enabled boolean NOT NULL DEFAULT false,
  frequency integer NOT NULL DEFAULT 10 CHECK (frequency BETWEEN 1 AND 1000),
  impressions bigint NOT NULL DEFAULT 0,
  clicks bigint NOT NULL DEFAULT 0,
  starts_at timestamptz,
  ends_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ad_delivery_counters (
  scope_type text NOT NULL,
  scope_id text NOT NULL,
  campaign_id bigint NOT NULL REFERENCES ad_campaigns(id) ON DELETE CASCADE,
  reply_count integer NOT NULL DEFAULT 0,
  last_sent_at timestamptz,
  PRIMARY KEY(scope_type, scope_id, campaign_id)
);

INSERT INTO global_settings(key, value) VALUES
 ('channel_gate', jsonb_build_object('enabled', false, 'channel_id', '', 'channel_url', '')),
 ('ads', jsonb_build_object('enabled', false)),
 ('ai', jsonb_build_object('default_provider', 'gemini', 'default_gemini_model', 'gemini-3.5-flash-lite', 'default_openrouter_model', 'openrouter/free'))
ON CONFLICT(key) DO NOTHING;
