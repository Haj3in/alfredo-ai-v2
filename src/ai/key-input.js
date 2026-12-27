const GEMINI_API_KEY_PATTERN = /^(?:AIza[A-Za-z0-9_-]{20,}|AQ\\.[A-Za-z0-9._~+/-]{20,})$/;

export function isPlausibleApiKey(key) {
  return GEMINI_API_KEY_PATTERN.test(String(key || '').trim());
}

export function isBareGeminiApiKeyMessage(value) {
  return GEMINI_API_KEY_PATTERN.test(String(value || '').trim());
}
