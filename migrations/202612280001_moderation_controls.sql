-- Owner-controlled moderation switches. The master switch is deliberately off
-- on first install so the currently noisy moderation path does not run until enabled.
INSERT INTO feature_flags(name, enabled) VALUES
  ('moderation_system_enabled', false),
  ('moderation_targeted_insults_enabled', true),
  ('moderation_repeat_spam_enabled', true),
  ('moderation_warnings_enabled', true),
  ('moderation_auto_mutes_enabled', true)
ON CONFLICT (name) DO NOTHING;
