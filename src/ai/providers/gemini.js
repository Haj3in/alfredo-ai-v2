import { chatCompletion } from './chat-completions.js';

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';

const MODELS_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/openai/models';

/**
 * Cheap key check that spends no generation quota.
 * Returns 'valid', 'invalid' or 'unknown' (network or temporary provider error).
 */
export async function verifyGeminiKey(apiKey, { timeoutMs = 10000, fetchImpl = fetch } = {}) {
  try {
    const response = await fetchImpl(MODELS_ENDPOINT, {
      headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(timeoutMs)
    });
    if (response.ok) return 'valid';
    return [400, 401, 403].includes(response.status) ? 'invalid' : 'unknown';
  } catch {
    return 'unknown';
  }
}

export function requestGemini({ apiKey, model, messages, timeoutMs, maxTokens }) {
  return chatCompletion({
    url: ENDPOINT, apiKey, model: model || 'gemini-3.5-flash-lite', messages,
    provider: 'Gemini', timeoutMs, maxTokens
  });
}
