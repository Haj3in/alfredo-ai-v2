ALTER TABLE targeted_conversation_mutes
  ADD COLUMN repeat_hash text,
  ADD COLUMN repeat_count integer NOT NULL DEFAULT 0,
  ADD COLUMN repeat_started_at timestamptz;
