import { env } from '../../config/env.js';
import { ProviderError } from './chat-completions.js';

const GOOGLE_ORIGIN = 'https://generativelanguage.googleapis.com';
const DEFAULT_MODEL = 'gemini-3.5-flash-lite';

/** Direct to Google by default; through our relay only when both settings exist. */
export function geminiRoute({ geminiRelayUrl, geminiRelayToken } = env) {
  const relayed = Boolean(geminiRelayUrl && geminiRelayToken);
  const origin = relayed ? geminiRelayUrl.replace(/\/+$/, '') : GOOGLE_ORIGIN;
  return {
    relayed,
    modelsEndpoint: `${origin}/v1beta/models`,
    // A redirect would carry the key and relay token to another host.
    options: relayed ? { redirect: 'error' } : {},
    headers: relayed ? { 'x-relay-token': geminiRelayToken } : {}
  };
}

function getRetryAfterSeconds(response) {
  const header = response.headers.get('retry-after') || '';
  const numeric = Number(header);
  if (Number.isFinite(numeric) && numeric > 0) return numeric;
  const date = Date.parse(header);
  return Number.isFinite(date) && date > Date.now()
    ? Math.ceil((date - Date.now()) / 1000)
    : 0;
}

async function safeErrorBody(response, apiKey) {
  return (await response.text().catch(() => '')).replaceAll(apiKey, '[redacted]').slice(0, 500);
}

/**
 * Reads the public egress IP and its best-effort geolocation from the running
 * host. This is diagnostic metadata only; it never includes or transmits an
 * API key and must only be surfaced to the platform owner in private chat.
 */
export async function getOutboundNetworkInfo({ fetchImpl = fetch, timeoutMs = 6000 } = {}) {
  try {
    const response = await fetchImpl('https://ipwho.is/', {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!response.ok) return { available: false, reason: `GEO_LOOKUP_HTTP_${response.status}` };

    const data = await response.json();
    if (data?.success === false) return { available: false, reason: 'GEO_LOOKUP_REJECTED' };

    const ip = String(data?.ip || '');
    if (!/^(?:[0-9.]+|[0-9a-f:]+)$/i.test(ip)) {
      return { available: false, reason: 'GEO_LOOKUP_INVALID_IP' };
    }

    const connection = data?.connection || {};
    const clean = (value, max = 120) => String(value || '').replace(/[\r\n<>]/g, ' ').trim().slice(0, max);
    return {
      available: true,
      ip,
      country: clean(data?.country),
      countryCode: clean(data?.country_code, 3),
      region: clean(data?.region),
      city: clean(data?.city),
      isp: clean(connection?.isp || connection?.org),
      organization: clean(connection?.org),
      asn: clean(connection?.asn, 40)
    };
  } catch {
    return { available: false, reason: 'GEO_LOOKUP_UNAVAILABLE' };
  }
}

export function buildGeminiRequestBody(messages, { maxTokens = 700, temperature = 0.85, enableGoogleSearch = false } = {}) {
  const systemText = [];
  const contents = [];

  for (const message of Array.isArray(messages) ? messages : []) {
    const rawParts = typeof message?.content === 'string'
      ? [{ text: message.content }]
      : Array.isArray(message?.content)
        ? message.content.map((part) => {
            if (typeof part === 'string') return { text: part };
            if (typeof part?.text === 'string') return { text: part.text };
            if (part?.type === 'image' && typeof part.data === 'string' && typeof part.mimeType === 'string') {
              return { inlineData: { mimeType: part.mimeType, data: part.data } };
            }
            return null;
          }).filter(Boolean)
        : [];
    if (!rawParts.length) continue;

    if (message.role === 'system' || message.role === 'developer') {
      const text = rawParts.filter((part) => typeof part.text === 'string').map((part) => part.text).join('');
      if (text) systemText.push(text);
      continue;
    }

    const role = message.role === 'assistant' || message.role === 'model' ? 'model' : 'user';
    const previous = contents.at(-1);
    if (previous?.role === role) previous.parts.push(...rawParts);
    else contents.push({ role, parts: rawParts });
  }

  const body = {
    contents,
    generationConfig: {
      temperature,
      maxOutputTokens: maxTokens
    }
  };
  if (systemText.length) {
    body.systemInstruction = { parts: [{ text: systemText.join('\n\n') }] };
  }
  if (enableGoogleSearch) body.tools = [{ google_search: {} }];
  return body;
}

export async function listGeminiModels(apiKey, {
  fetchImpl = fetch,
  timeoutMs = 12000,
  pageSize = 100,
  maxPages = 30,
  route = geminiRoute()
} = {}) {
  const allModels = [];
  let pageToken = null;

  for (let page = 0; page < maxPages; page += 1) {
    const url = new URL(route.modelsEndpoint);
    url.searchParams.set('pageSize', String(pageSize));
    if (pageToken) url.searchParams.set('pageToken', pageToken);

    let response;
    try {
      response = await fetchImpl(url, {
        method: 'GET',
        headers: { 'x-goog-api-key': apiKey, ...route.headers },
        ...route.options,
        signal: AbortSignal.timeout(timeoutMs)
      });
    } catch (error) {
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
        throw new ProviderError('Gemini model list request timed out', { provider: 'Gemini', code: 'TIMEOUT' });
      }
      throw new ProviderError('Gemini model list network request failed', { provider: 'Gemini', code: 'NETWORK_ERROR' });
    }

    if (!response.ok) {
      const body = await safeErrorBody(response, apiKey);
      const invalidKey = response.status === 400 && /API_KEY_INVALID|API key not valid|API key expired/i.test(body);
      throw new ProviderError(`Gemini model list HTTP ${response.status}: ${body}`, {
        status: invalidKey ? 401 : response.status,
        provider: 'Gemini',
        retryAfterSeconds: getRetryAfterSeconds(response),
        code: 'MODEL_LIST_FAILED'
      });
    }

    const payload = await response.json();
    if (!Array.isArray(payload?.models)) {
      throw new ProviderError('Gemini model list returned an unexpected response', {
        provider: 'Gemini',
        code: 'MODEL_LIST_INVALID_RESPONSE'
      });
    }

    allModels.push(...payload.models);
    pageToken = payload.nextPageToken || null;
    if (!pageToken) return allModels;
  }

  if (pageToken) {
    throw new ProviderError('Gemini model list exceeded the configured page limit', {
      provider: 'Gemini',
      code: 'MODEL_LIST_PAGE_LIMIT'
    });
  }
  return allModels;
}

function parseGoogleError(body) {
  try {
    const source = String(body || '');
    // ProviderError messages may prefix Google's JSON body with "Gemini HTTP NNN:".
    // Extract the JSON object so both model-list and generateContent errors keep
    // Google's canonical status (for example FAILED_PRECONDITION).
    const jsonStart = source.indexOf('{');
    const jsonEnd = source.lastIndexOf('}');
    const json = jsonStart >= 0 && jsonEnd > jsonStart
      ? source.slice(jsonStart, jsonEnd + 1)
      : source;
    const payload = JSON.parse(json);
    const error = payload?.error || {};
    const details = Array.isArray(error.details) ? error.details : [];
    const reason = details.map((detail) => detail?.reason || detail?.metadata?.reason).find(Boolean) || '';
    return {
      code: String(error.status || reason || ''),
      message: String(error.message || '').replace(/\s+/g, ' ').trim().slice(0, 360)
    };
  } catch {
    return { code: '', message: '' };
  }
}

function classifyGeminiKeyFailure(httpStatus, body) {
  const parsed = parseGoogleError(body);
  const detail = `${parsed.code} ${parsed.message} ${body}`;
  if (/API_KEY_INVALID|API key not valid|API key expired|API_KEY_EXPIRED/i.test(detail)) return 'invalid';
  if (/User location is not supported|location (?:is )?not supported/i.test(detail)) return 'location_unsupported';
  if (httpStatus === 401) return 'unauthorized';
  if (httpStatus === 403) return 'access_denied';
  if (httpStatus === 429) return 'rate_limited';
  if (httpStatus >= 500) return 'service_unavailable';
  if (httpStatus === 400) return 'request_rejected';
  return 'unknown';
}

/**
 * Validates a Google AI Studio key against the native Gemini Models API.
 * A 403 means the project/API request was denied, not necessarily that the
 * key string itself is invalid. The response is structured so the bot can
 * show the owner the real reason without ever exposing the key.
 */
export async function verifyGeminiKey(apiKey, { timeoutMs = 12000, fetchImpl = fetch } = {}) {
  if (!String(apiKey || '').trim()) {
    return { status: 'invalid', httpStatus: 0, code: 'EMPTY_API_KEY', message: 'کلید خالی است.' };
  }

  let rawModels;
  try {
    rawModels = await listGeminiModels(apiKey, {
      fetchImpl,
      timeoutMs,
      pageSize: 100,
      maxPages: 30
    });
  } catch (error) {
    const errorMessage = String(error?.message || 'Gemini model list request failed')
      .replaceAll(apiKey, '[redacted]')
      .slice(0, 420);
    const httpMatch = errorMessage.match(/HTTP (\d{3})/i);
    const originalHttpStatus = Number(httpMatch?.[1] || error?.status || 0);
    const responseBody = errorMessage.replace(/^Gemini model list HTTP \d{3}:\s*/i, '');
    const parsedError = parseGoogleError(responseBody);
    const status = error?.code === 'TIMEOUT' ? 'timeout'
      : error?.code === 'NETWORK_ERROR' ? 'network_error'
        : classifyGeminiKeyFailure(originalHttpStatus, responseBody);
    const code = parsedError.code
      || (status === 'invalid' ? 'INVALID_API_KEY' : error?.code || (originalHttpStatus ? `HTTP_${originalHttpStatus}` : 'MODEL_LIST_FAILED'));
    return {
      status,
      httpStatus: originalHttpStatus,
      code,
      message: parsedError.message || errorMessage,
      retryAfterSeconds: Number(error?.retryAfterSeconds || 0)
    };
  }

  const selectable = rawModels
    .filter((model) => Array.isArray(model?.supportedGenerationMethods) && model.supportedGenerationMethods.includes('generateContent'))
    .map((model) => ({
      id: String(model.baseModelId || model.name || '').replace(/^models\//i, ''),
      name: String(model.displayName || model.baseModelId || model.name || '')
    }))
    .filter((model) => /^[a-z0-9][a-z0-9._-]{0,79}$/i.test(model.id));

  if (!selectable.length) {
    return {
      status: 'no_text_models',
      httpStatus: 200,
      code: 'NO_GENERATE_CONTENT_MODELS',
      modelCount: rawModels.length,
      selectableCount: 0,
      message: 'کلید به API دسترسی داشت اما هیچ مدل دارای generateContent در فهرست آن نبود.'
    };
  }

  const preference = ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.6-flash'];
  selectable.sort((a, b) => {
    const aRank = preference.indexOf(a.id);
    const bRank = preference.indexOf(b.id);
    return (aRank < 0 ? 99 : aRank) - (bRank < 0 ? 99 : bRank);
  });

  let lastError = null;
  for (const candidate of selectable.slice(0, 3)) {
    try {
      await requestGemini({
        apiKey,
        model: candidate.id,
        messages: [{ role: 'user', content: 'Reply with exactly: OK' }],
        timeoutMs,
        maxTokens: 8,
        fetchImpl
      });
      return {
        status: 'valid',
        httpStatus: 200,
        code: 'OK',
        model: candidate.id,
        modelName: candidate.name,
        modelCount: rawModels.length,
        selectableCount: selectable.length,
        message: `اتصال واقعی به Gemini و تولید پاسخ با مدل ${candidate.id} موفق بود.`
      };
    } catch (error) {
      lastError = error;
      if (![400, 404].includes(Number(error?.status || 0))) break;
    }
  }

  const failedStatus = Number(lastError?.status || 0);
  const errorMessage = String(lastError?.message || 'Gemini generation test failed')
    .replaceAll(apiKey, '[redacted]')
    .slice(0, 420);
  const invalidGenerationKey = /API_KEY_INVALID|API key not valid|API key expired|API_KEY_EXPIRED/i.test(errorMessage);
  const parsedGenerationError = parseGoogleError(errorMessage);
  const locationBlocked = /User location is not supported|location (?:is )?not supported/i.test(errorMessage);
  const mappedStatus = locationBlocked ? 'location_unsupported'
    : invalidGenerationKey ? 'invalid'
    : failedStatus === 401 ? 'unauthorized'
      : failedStatus === 403 ? 'access_denied'
        : failedStatus === 429 ? 'rate_limited'
          : lastError?.code === 'TIMEOUT' ? 'timeout'
            : lastError?.code === 'NETWORK_ERROR' ? 'network_error'
              : failedStatus >= 500 ? 'service_unavailable'
                : failedStatus === 404 ? 'model_unavailable'
                  : 'request_rejected';
  return {
    status: mappedStatus,
    httpStatus: invalidGenerationKey ? 400 : failedStatus,
    code: locationBlocked ? (parsedGenerationError.code || 'LOCATION_UNSUPPORTED') : invalidGenerationKey ? 'INVALID_API_KEY' : parsedGenerationError.code || lastError?.code || (failedStatus ? `HTTP_${failedStatus}` : 'GENERATION_TEST_FAILED'),
    modelCount: rawModels.length,
    selectableCount: selectable.length,
    message: errorMessage
  };
}

export async function requestGemini({
  apiKey,
  model,
  messages,
  timeoutMs = 25000,
  maxTokens = 700,
  fetchImpl = fetch,
  route = geminiRoute(),
  enableGoogleSearch = false
}) {
  const selectedModel = String(model || DEFAULT_MODEL);
  if (!/^[a-z0-9][a-z0-9._-]{0,79}$/i.test(selectedModel)) {
    throw new ProviderError('Gemini model identifier is invalid', {
      provider: 'Gemini',
      code: 'INVALID_MODEL_ID'
    });
  }

  let response;
  try {
    response = await fetchImpl(`${route.modelsEndpoint}/${encodeURIComponent(selectedModel)}:generateContent`, {
      method: 'POST',
      headers: {
        'x-goog-api-key': apiKey,
        'Content-Type': 'application/json',
        ...route.headers
      },
      ...route.options,
      body: JSON.stringify(buildGeminiRequestBody(messages, { maxTokens, enableGoogleSearch })),
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      throw new ProviderError('Gemini request timed out', { provider: 'Gemini', code: 'TIMEOUT' });
    }
    throw new ProviderError('Gemini network request failed', { provider: 'Gemini', code: 'NETWORK_ERROR' });
  }

  if (!response.ok) {
    const body = await safeErrorBody(response, apiKey);
    const invalidKey = response.status === 400 && /API_KEY_INVALID|API key not valid|API key expired/i.test(body);
    throw new ProviderError(`Gemini HTTP ${response.status}: ${body}`, {
      status: invalidKey ? 401 : response.status,
      provider: 'Gemini',
      retryAfterSeconds: getRetryAfterSeconds(response)
    });
  }

  const data = await response.json();
  const candidates = Array.isArray(data?.candidates) ? data.candidates : [];
  const parts = candidates[0]?.content?.parts || [];
  let answer = parts
    .filter((part) => !part?.thought && typeof part?.text === 'string')
    .map((part) => part.text)
    .join('')
    .trim();

  const grounding = candidates[0]?.groundingMetadata || {};
  const sources = (Array.isArray(grounding.groundingChunks) ? grounding.groundingChunks : [])
    .map((chunk) => chunk?.web)
    .filter((web) => typeof web?.uri === 'string' && /^https?:\/\//i.test(web.uri))
    .map((web) => ({ title: String(web.title || web.uri).trim().slice(0, 180), uri: web.uri }))
    .filter((source, index, all) => all.findIndex((item) => item.uri === source.uri) === index)
    .slice(0, 8);
  const searchQueries = Array.isArray(grounding.webSearchQueries)
    ? grounding.webSearchQueries.map((query) => String(query).trim()).filter(Boolean).slice(0, 5)
    : [];
  if (sources.length) {
    answer += '\n\nمنابع وب (Google Search):\n' + sources.map((source, index) => `${index + 1}. ${source.title}\n${source.uri}`).join('\n');
  }
  if (searchQueries.length) answer += '\n\nعبارت‌های جست‌وجو: ' + searchQueries.join('؛ ');

  if (!answer) {
    throw new ProviderError('Gemini returned no text candidate', {
      provider: 'Gemini',
      status: 200,
      code: 'EMPTY_RESPONSE'
    });
  }

  const usage = data.usageMetadata || {};
  const inputTokens = Number(usage.promptTokenCount || 0);
  const outputTokens = Number(usage.candidatesTokenCount || 0);
  const totalTokens = Number(usage.totalTokenCount || inputTokens + outputTokens);

  const estimatedInput = Math.max(1, Math.ceil(
    (messages || []).reduce((total, item) => total + (typeof item.content === 'string' ? item.content.length : JSON.stringify(item.content || '').length), 0) / 3.5
  ));
  const estimatedOutput = Math.max(1, Math.ceil(answer.length / 3.5));

  return {
    answer,
    model: data.modelVersion || selectedModel,
    inputTokens: inputTokens || estimatedInput,
    outputTokens: outputTokens || estimatedOutput,
    totalTokens: totalTokens || (inputTokens || estimatedInput) + (outputTokens || estimatedOutput),
    usageEstimated: !usage.totalTokenCount && !usage.promptTokenCount && !usage.candidatesTokenCount
  };
}
