-- Rollback for 008_private_model_manager.sql.
ALTER TABLE private_mode_settings
  DROP COLUMN IF EXISTS fallback_ai_models,
  DROP COLUMN IF EXISTS preferred_ai_model;
