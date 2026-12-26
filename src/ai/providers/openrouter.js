import { chatCompletion } from './chat-completions.js';

const ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';

export function requestOpenRouter({ apiKey, model, messages, timeoutMs, maxTokens }) {
  return chatCompletion({
    url: ENDPOINT, apiKey, model: model || 'openrouter/free', messages,
    provider: 'OpenRouter', timeoutMs, maxTokens
  });
}
