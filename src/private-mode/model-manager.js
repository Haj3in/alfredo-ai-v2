import { normalizeGeminiModelId } from '../ai/models.js';

/**
 * Private model preferences must resolve to text-generation models in the
 * current platform Gemini catalogue. This prevents saving IDs that every
 * eligible system credential would immediately skip.
 */
export function validatePrivateModelSelection({ preferredModel, fallbackModels = [], catalog }) {
  const requested = [preferredModel, ...(Array.isArray(fallbackModels) ? fallbackModels : [])];
  const available = new Set((catalog?.models || [])
    .filter((model) => model?.selectable === true)
    .map((model) => normalizeGeminiModelId(model.id))
    .filter(Boolean));
  const unavailable = requested
    .map((model) => normalizeGeminiModelId(model))
    .filter((model) => !model || !available.has(model));
  return { valid: unavailable.length === 0, unavailable };
}
