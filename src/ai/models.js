const DISPLAY_NAMES = Object.freeze({
  'gemini-3.5-flash-lite': 'Gemini 3.5 Flash-Lite',
  'gemini-3.8-flash': 'Gemini 3.8 Flash',
  'gemini-3.6-flash': 'Gemini 3.6 Flash',
  'gemini-3.1-flash-lite': 'Gemini 3.1 Flash-Lite',
  'gemini-3-flash-preview': 'Gemini 3 Flash Preview',
  'gemini-helium': 'Gemini Helium',
  'gemini-4-neon': 'Gemini 4 Neon',
  'gemini-4-carbon': 'Gemini 4 Carbon',
  'gemini-4-hydrogen': 'Gemini 4 Hydrogen'
});

export function normalizeGeminiModelId(value) {
  const id = String(value || '').trim().replace(/^models\//i, '');
  return /^gemini-[a-z0-9][a-z0-9._-]{0,80}$/i.test(id) ? id : null;
}

export function parseOpenAICompatibleGeminiModels(payload) {
  const rows = Array.isArray(payload?.data)
    ? payload.data
    : Array.isArray(payload?.models) ? payload.models : [];
  const ids = rows
    .map((row) => normalizeGeminiModelId(typeof row === 'string' ? row : row?.id || row?.name))
    .filter(Boolean)
    .filter((id) => !/(?:embedding|embed|tts|transcrib|audio|speech|live|realtime|nano-banana|image|video|veo|lyria|decision)/i.test(id));
  return [...new Set(ids)].sort((a, b) => a.localeCompare(b));
}

function humanizeModelId(id) {
  return id.replace(/^gemini-/i, 'Gemini ')
    .split(/[-_.]+/u)
    .map((part) => /^\d/.test(part) ? part : part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function getGeminiChatModel(modelId) {
  const id = normalizeGeminiModelId(modelId);
  if (!id) return null;
  const label = DISPLAY_NAMES[id] || humanizeModelId(id);
  return { id, label, shortLabel: DISPLAY_NAMES[id] ? label.replace(/^Gemini\s*/u, '') : label };
}

export function resolveGeminiModel({ credentialModel = null, preferredModel = null, defaultModel }) {
  return String(credentialModel || preferredModel || defaultModel || 'gemini-3.5-flash-lite').trim();
}

export function modelIsListedForCredential(catalog, credentialId, modelId) {
  const perCredential = catalog?.by_credential_id;
  if (!perCredential || !Object.hasOwn(perCredential, String(credentialId))) return true;
  return Array.isArray(perCredential[String(credentialId)]) && perCredential[String(credentialId)].includes(modelId);
}
