-- Manual rollback of 007. NOT run by the migration runner.
-- DESTRUCTIVE: permanently deletes all Private Mode data. Take a backup first and
-- stop the bot, because older code would treat a queued private job as public.
BEGIN;
DELETE FROM jobs WHERE job_type='ai_reply_private';
DELETE FROM conversations WHERE scope_type='private_mode';
DELETE FROM conversation_summaries WHERE scope_type='private_mode';
DELETE FROM memories WHERE scope_type='private_mode';
DELETE FROM quota_policies WHERE scope_type IN ('private_user','private_global');
DELETE FROM quota_buckets WHERE scope_type IN ('private_user','private_global');
DELETE FROM quota_minute_buckets WHERE scope_type IN ('private_user','private_global');
-- Open reservations still list the private scopes; releasing them later is a no-op for those.
ALTER TABLE conversations DROP CONSTRAINT conversations_scope_type_check;
ALTER TABLE conversations ADD CONSTRAINT conversations_scope_type_check CHECK (scope_type IN ('private','group'));
ALTER TABLE memories DROP CONSTRAINT memories_scope_type_check;
ALTER TABLE memories ADD CONSTRAINT memories_scope_type_check CHECK (scope_type IN ('private','group'));
ALTER TABLE quota_policies DROP CONSTRAINT quota_policies_scope_type_check;
ALTER TABLE quota_policies ADD CONSTRAINT quota_policies_scope_type_check CHECK (scope_type IN ('global','user','group','member_group'));
DROP TABLE private_mode_settings;
DROP TABLE private_mode_users;
DROP TABLE private_mode_state;
DROP SEQUENCE private_mode_grant_seq;
DELETE FROM schema_migrations WHERE name='007_private_mode.sql';
COMMIT;
