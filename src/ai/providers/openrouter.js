import { chatCompletion, ProviderError } from './chat-completions.js';

const OPENROUTER_CHAT_COMPLETIONS_URL = 'https://openrouter.ai/api/v1/chat/completions';
const MANAGEIT_CHAT_COMPLETIONS_URL = 'https://ai.manageit.dev/api/v1/chat/completions';

function assertApiKey(apiKey, provider) {
  if (!String(apiKey || '').trim()) {
    throw new ProviderError(`${provider} API key is not configured`, {
      provider,
      status: 401,
      code: 'MISSING_API_KEY'
    });
  }
}

export async function requestOpenRouter({ apiKey, model, messages, timeoutMs = 25000, maxTokens = 700 }) {
  assertApiKey(apiKey, 'OpenRouter');
  return chatCompletion({
    url: OPENROUTER_CHAT_COMPLETIONS_URL,
    apiKey,
    model,
    messages,
    provider: 'OpenRouter',
    timeoutMs,
    maxTokens
  });
}

export async function requestManageIt({ apiKey, model, messages, timeoutMs = 25000, maxTokens = 700 }) {
  assertApiKey(apiKey, 'ManageIt');
  return chatCompletion({
    url: MANAGEIT_CHAT_COMPLETIONS_URL,
    apiKey,
    model,
    messages,
    provider: 'ManageIt',
    timeoutMs,
    maxTokens
  });
}
