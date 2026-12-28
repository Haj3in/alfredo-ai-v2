CREATE TABLE targeted_conversation_mutes (
  chat_id bigint NOT NULL,
  user_id bigint NOT NULL,
  window_started_at timestamptz NOT NULL,
  last_targeted_at timestamptz NOT NULL,
  targeted_count integer NOT NULL DEFAULT 0,
  warned boolean NOT NULL DEFAULT false,
  mute_level integer NOT NULL DEFAULT 0,
  last_mute_at timestamptz,
  muted_until timestamptz,
  PRIMARY KEY (chat_id, user_id)
);
