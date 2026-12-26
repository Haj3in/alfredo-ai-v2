-- Multi-channel membership gate with tracked invite redirects and attributed joins.
CREATE TABLE IF NOT EXISTS required_channels (
  id bigserial PRIMARY KEY,
  chat_id text NOT NULL UNIQUE,
  title text NOT NULL,
  channel_url text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS channel_join_links (
  token text PRIMARY KEY,
  channel_id bigint NOT NULL REFERENCES required_channels(id) ON DELETE CASCADE,
  user_id bigint NOT NULL,
  invite_link text UNIQUE,
  invite_expires_at timestamptz,
  clicks integer NOT NULL DEFAULT 0 CHECK (clicks >= 0),
  joined_user_id bigint,
  joined_username text,
  joined_first_name text,
  joined_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(channel_id, user_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS channel_join_links_member_once_idx
  ON channel_join_links(channel_id, joined_user_id) WHERE joined_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS channel_join_links_channel_idx
  ON channel_join_links(channel_id, created_at DESC);

-- Preserve the previously configured single required channel when upgrading.
INSERT INTO required_channels(chat_id,title,channel_url,enabled)
SELECT value->>'channel_id',
       COALESCE(NULLIF(value->>'title',''), 'Required Telegram channel'),
       value->>'channel_url',
       true
  FROM global_settings
 WHERE key='channel_gate'
   AND value->>'enabled'='true'
   AND COALESCE(value->>'channel_id','') <> ''
   AND COALESCE(value->>'channel_url','') <> ''
ON CONFLICT(chat_id) DO NOTHING;
