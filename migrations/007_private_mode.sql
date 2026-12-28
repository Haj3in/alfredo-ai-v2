-- Private Mode, phase 1: global kill switch, owner-managed allowlist and two new
-- isolation scopes. Additive: no row is changed or deleted. Default is OFF.
-- Manual rollback: migrations/rollback/007_private_mode.down.sql

-- Every new grant (switch turned on, user enabled) takes a fresh number. Queued
-- jobs carry it, so a revoke followed by a re-grant never revives an old job.
CREATE SEQUENCE private_mode_grant_seq;

CREATE TABLE private_mode_state (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled boolean NOT NULL DEFAULT false,
  grant_id bigint NOT NULL DEFAULT 0,
  updated_by bigint,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO private_mode_state(id) VALUES (true);

-- No foreign key: the owner may allow a Telegram ID before its first /start.
CREATE TABLE private_mode_users (
  user_id bigint PRIMARY KEY,
  enabled boolean NOT NULL DEFAULT true,
  grant_id bigint NOT NULL,
  added_by bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- The private profile's own settings; public user_settings are never read for it.
-- Kept when access is revoked. No foreign key, like the allowlist.
CREATE TABLE private_mode_settings (
  user_id bigint PRIMARY KEY,
  tone_profile text NOT NULL DEFAULT 'unfiltered',
  tone_intensity smallint NOT NULL DEFAULT 5 CHECK (tone_intensity BETWEEN 0 AND 5),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 'private' keeps meaning "public profile, private chat". Private Mode gets its own scopes.
ALTER TABLE conversations DROP CONSTRAINT conversations_scope_type_check;
ALTER TABLE conversations ADD CONSTRAINT conversations_scope_type_check
  CHECK (scope_type IN ('private','group','private_mode'));
ALTER TABLE memories DROP CONSTRAINT memories_scope_type_check;
ALTER TABLE memories ADD CONSTRAINT memories_scope_type_check
  CHECK (scope_type IN ('private','group','private_mode'));
ALTER TABLE quota_policies DROP CONSTRAINT quota_policies_scope_type_check;
ALTER TABLE quota_policies ADD CONSTRAINT quota_policies_scope_type_check
  CHECK (scope_type IN ('global','user','group','member_group','private_user','private_global'));
