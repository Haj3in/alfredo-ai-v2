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
  return /^[a-z0-9][a-z0-9._-]{0,79}$/i.test(id) ? id : null;
}

export function parseGeminiNativeModelList(payload) {
  const rows = Array.isArray(payload?.models) ? payload.models : [];
  const byId = new Map();

  for (const row of rows) {
    const id = normalizeGeminiModelId(row?.baseModelId || row?.name);
    if (!id) continue;

    const methods = Array.isArray(row.supportedGenerationMethods)
      ? [...new Set(row.supportedGenerationMethods.map(String))]
      : [];
    const existing = byId.get(id);
    const variant = {
      name: String(row.name || ''),
      version: String(row.version || '')
    };

    if (existing) {
      if (variant.name && !existing.variants.some((item) => item.name === variant.name)) {
        existing.variants.push(variant);
      }
      existing.supportedGenerationMethods = [...new Set([
        ...existing.supportedGenerationMethods,
        ...methods
      ])];
      existing.selectable = existing.supportedGenerationMethods.includes('generateContent');
      if (!existing.description && row.description) existing.description = String(row.description);
      if (!existing.displayName && row.displayName) existing.displayName = String(row.displayName);
      continue;
    }

    byId.set(id, {
      id,
      name: String(row.name || `models/${id}`),
      baseModelId: id,
      displayName: String(row.displayName || DISPLAY_NAMES[id] || humanizeModelId(id)),
      description: String(row.description || ''),
      version: String(row.version || ''),
      inputTokenLimit: Number.isFinite(Number(row.inputTokenLimit)) ? Number(row.inputTokenLimit) : null,
      outputTokenLimit: Number.isFinite(Number(row.outputTokenLimit)) ? Number(row.outputTokenLimit) : null,
      supportedGenerationMethods: methods,
      supportsThinking: Boolean(row.thinking),
      selectable: methods.includes('generateContent'),
      variants: [variant],
      credential_ids: [],
      project_count: 0
    });
  }

  return [...byId.values()].sort((a, b) =>
    Number(b.selectable) - Number(a.selectable) ||
    a.displayName.localeCompare(b.displayName) || a.id.localeCompare(b.id)
  );
}

function humanizeModelId(id) {
  return String(id || '').replace(/^gemini-/i, 'Gemini ')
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


/** Ordered, de-duplicated model candidates for a private request. */
export function resolveGeminiModelCandidates({ credentialModel = null, preferredModel = null, fallbackModels = [], defaultModel }) {
  const values = [
    preferredModel,
    ...(Array.isArray(fallbackModels) ? fallbackModels : []),
    credentialModel,
    defaultModel,
    'gemini-3.5-flash-lite'
  ];
  return [...new Set(values.map(normalizeGeminiModelId).filter(Boolean))];
}
