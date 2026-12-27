import { ProviderError } from './chat-completions.js';

const MODELS_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';
const DEFAULT_MODEL = 'gemini-3.5-flash-lite';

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

export function buildGeminiRequestBody(messages, { maxTokens = 700, temperature = 0.85 } = {}) {
  const systemText = [];
  const contents = [];

  for (const message of Array.isArray(messages) ? messages : []) {
    const text = typeof message?.content === 'string'
      ? message.content
      : Array.isArray(message?.content)
        ? message.content.map((part) => typeof part === 'string' ? part : part?.text || '').join('')
        : '';
    if (!text) continue;

    if (message.role === 'system' || message.role === 'developer') {
      systemText.push(text);
      continue;
    }

    const role = message.role === 'assistant' || message.role === 'model' ? 'model' : 'user';
    const previous = contents.at(-1);
    if (previous?.role === role) previous.parts.push({ text });
    else contents.push({ role, parts: [{ text }] });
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
  return body;
}

export async function listGeminiModels(apiKey, {
  fetchImpl = fetch,
  timeoutMs = 12000,
  pageSize = 100,
  maxPages = 30
} = {}) {
  const allModels = [];
  let pageToken = null;

  for (let page = 0; page < maxPages; page += 1) {
    const url = new URL(MODELS_ENDPOINT);
    url.searchParams.set('pageSize', String(pageSize));
    if (pageToken) url.searchParams.set('pageToken', pageToken);

    let response;
    try {
      response = await fetchImpl(url, {
        method: 'GET',
        headers: { 'x-goog-api-key': apiKey },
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
    const payload = JSON.parse(body);
    const error = payload?.error || {};
    const details = Array.isArray(error.details) ? error.details : [];
    const reason = details.map((detail) => detail?.reason || detail?.metadata?.reason).find(Boolean) || '';
    return {
      code: String(error.status || reason || ''),
      message: String(error.message || '').replace(/\\s+/g, ' ').trim().slice(0, 360)
    };
  } catch {
    return { code: '', message: '' };
  }
}

function classifyGeminiKeyFailure(httpStatus, body) {
  const parsed = parseGoogleError(body);
  const detail = `${parsed.code} ${parsed.message} ${body}`;
  if (/API_KEY_INVALID|API key not valid|API key expired|API_KEY_EXPIRED/i.test(detail)) return 'invalid';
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

  const url = new URL(MODELS_ENDPOINT);
  url.searchParams.set('pageSize', '1');

  let response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: { 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (error) {
    const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    return {
      status: timedOut ? 'timeout' : 'network_error',
      httpStatus: 0,
      code: timedOut ? 'TIMEOUT' : 'NETWORK_ERROR',
      message: timedOut
        ? 'درخواست به Google Gemini بیش از حد طول کشید.'
        : 'از سرور Alfredo به Google Gemini اتصال برقرار نشد.'
    };
  }

  const body = await response.text().catch(() => '');
  if (!response.ok) {
    const safeBody = body.replaceAll(apiKey, '[redacted]').slice(0, 500);
    const parsed = parseGoogleError(safeBody);
    return {
      status: classifyGeminiKeyFailure(response.status, safeBody),
      httpStatus: response.status,
      code: parsed.code || `HTTP_${response.status}`,
      message: parsed.message || `Google Gemini پاسخ HTTP ${response.status} برگرداند.`,
      retryAfterSeconds: getRetryAfterSeconds(response)
    };
  }

  let payload;
  try {
    payload = body ? JSON.parse(body) : null;
  } catch {
    return {
      status: 'invalid_response',
      httpStatus: response.status,
      code: 'INVALID_JSON',
      message: 'Google پاسخ موفق داد اما قالب فهرست مدل‌ها قابل خواندن نبود.'
    };
  }

  if (!Array.isArray(payload?.models)) {
    return {
      status: 'invalid_response',
      httpStatus: response.status,
      code: 'MODEL_LIST_MISSING',
      message: 'Google پاسخ داد اما فهرست مدل‌ها در پاسخ وجود نداشت.'
    };
  }

  const selectable = payload.models
    .filter((model) => Array.isArray(model?.supportedGenerationMethods) && model.supportedGenerationMethods.includes('generateContent'))
    .map((model) => ({
      id: String(model.baseModelId || model.name || '').replace(/^models\\//i, ''),
      name: String(model.displayName || model.baseModelId || model.name || '')
    }))
    .filter((model) => /^[a-z0-9][a-z0-9._-]{0,79}$/i.test(model.id));

  if (!selectable.length) {
    return {
      status: 'no_text_models',
      httpStatus: response.status,
      code: 'NO_GENERATE_CONTENT_MODELS',
      modelCount: payload.models.length,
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
        modelCount: payload.models.length,
        selectableCount: selectable.length,
        message: `اتصال واقعی به Gemini و تولید پاسخ با مدل ${candidate.id} موفق بود.`
      };
    } catch (error) {
      lastError = error;
      // Try another listed model only when the failure can be model-specific.
      if (![400, 404].includes(Number(error?.status || 0))) break;
    }
  }

  const failedStatus = Number(lastError?.status || 0);
  const errorMessage = String(lastError?.message || 'Gemini generation test failed').slice(0, 420);
  const mappedStatus = failedStatus === 401 ? 'unauthorized'
    : failedStatus === 403 ? 'access_denied'
      : failedStatus === 429 ? 'rate_limited'
        : lastError?.code === 'TIMEOUT' ? 'timeout'
          : lastError?.code === 'NETWORK_ERROR' ? 'network_error'
            : failedStatus >= 500 ? 'service_unavailable'
              : failedStatus === 404 ? 'model_unavailable'
                : failedStatus === 400 && /API_KEY_INVALID|API key not valid|API key expired/i.test(errorMessage) ? 'invalid'
                  : 'request_rejected';
  return {
    status: mappedStatus,
    httpStatus: failedStatus,
    code: lastError?.code || (failedStatus ? `HTTP_${failedStatus}` : 'GENERATION_TEST_FAILED'),
    modelCount: payload.models.length,
    selectableCount: selectable.length,
    message: errorMessage.replaceAll(apiKey, '[redacted]')
  };
}

export async function requestGemini({
  apiKey,
  model,
  messages,
  timeoutMs = 25000,
  maxTokens = 700,
  fetchImpl = fetch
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
    response = await fetchImpl(`${MODELS_ENDPOINT}/${encodeURIComponent(selectedModel)}:generateContent`, {
      method: 'POST',
      headers: {
        'x-goog-api-key': apiKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(buildGeminiRequestBody(messages, { maxTokens })),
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
  const answer = parts
    .filter((part) => !part?.thought && typeof part?.text === 'string')
    .map((part) => part.text)
    .join('')
    .trim();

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
    (messages || []).reduce((total, item) => total + String(item.content || '').length, 0) / 3.5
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
