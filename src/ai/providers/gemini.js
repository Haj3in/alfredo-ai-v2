import { chatCompletion } from './chat-completions.js';

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';

export function requestGemini({ apiKey, model, messages, timeoutMs, maxTokens }) {
  return chatCompletion({
    url: ENDPOINT, apiKey, model: model || 'gemini-3.5-flash-lite', messages,
    provider: 'Gemini', timeoutMs, maxTokens
  });
}
