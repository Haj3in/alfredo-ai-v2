-- Phase 6: private-only model selection and ordered fallback candidates.
-- Additive; existing public/platform AI settings are untouched.
ALTER TABLE private_mode_settings
  ADD COLUMN preferred_ai_model text,
  ADD COLUMN fallback_ai_models jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(fallback_ai_models) = 'array');
