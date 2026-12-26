export class ProviderError extends Error {
  constructor(message, { status = 0, provider = 'unknown', retryAfterSeconds = 0, code = null } = {}) {
    super(message);
    this.name = 'ProviderError';
    this.status = status;
    this.provider = provider;
    this.retryAfterSeconds = retryAfterSeconds;
    this.code = code;
  }
}

export async function chatCompletion({ url, apiKey, model, messages, provider, timeoutMs = 25000, maxTokens = 700 }) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages, max_tokens: maxTokens, temperature: 0.85, stream: false }),
      signal: controller.signal
    });
    if (!response.ok) {
      const body = (await response.text().catch(() => '')).replaceAll(apiKey, '[redacted]');
      // Google answers a bad API key with HTTP 400, not 401/403.
      const badKey = response.status === 400 && /API_KEY_INVALID|API key not valid|API key expired/i.test(body);
      const retryHeader = response.headers.get('retry-after') || '';
      const retryNumeric = Number(retryHeader);
      const retryDate = Date.parse(retryHeader);
      const retryAfterSeconds = Number.isFinite(retryNumeric) && retryNumeric > 0
        ? retryNumeric
        : Number.isFinite(retryDate) && retryDate > Date.now() ? Math.ceil((retryDate - Date.now()) / 1000) : 0;
      throw new ProviderError(`${provider} HTTP ${response.status}: ${body.slice(0, 500)}`, {
        status: badKey ? 401 : response.status, provider, retryAfterSeconds
      });
    }
    const data = await response.json();
    const answer = data?.choices?.[0]?.message?.content;
    const text = typeof answer === 'string' ? answer.trim() : Array.isArray(answer)
      ? answer.map((part) => part?.text || '').join('').trim() : '';
    if (!text) throw new ProviderError(`${provider} returned an empty completion`, { provider, status: 200, code: 'EMPTY_RESPONSE' });
    const reportedInput = Number(data.usage?.prompt_tokens || 0);
    const reportedOutput = Number(data.usage?.completion_tokens || 0);
    const reportedTotal = Number(data.usage?.total_tokens || 0);
    const estimatedInput = Math.max(1, Math.ceil(messages.reduce((total, item) => total + String(item.content || '').length, 0) / 3.5));
    const estimatedOutput = Math.max(1, Math.ceil(text.length / 3.5));
    const inputTokens = reportedInput || estimatedInput;
    const outputTokens = reportedOutput || estimatedOutput;
    return {
      answer: text,
      model: data.model || model,
      inputTokens,
      outputTokens,
      totalTokens: reportedTotal || inputTokens + outputTokens,
      usageEstimated: !reportedTotal && !reportedInput && !reportedOutput
    };
  } catch (error) {
    if (error.name === 'AbortError') throw new ProviderError(`${provider} request timed out`, { provider, code: 'TIMEOUT' });
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
