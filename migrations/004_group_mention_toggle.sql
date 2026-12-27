ALTER TABLE group_settings
  ADD COLUMN IF NOT EXISTS mention_enabled boolean NOT NULL DEFAULT true;

-- Preserve the previous master AI toggle as the new direct-mention/reply toggle.
UPDATE group_settings SET mention_enabled = ai_enabled;
