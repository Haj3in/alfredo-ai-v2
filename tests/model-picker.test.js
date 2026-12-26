import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeOpenRouterModels, MANAGEIT_MODELS, AI_PROVIDERS } from '../src/ai/model-definitions.js';
import { ownerAiProvidersKeyboard, ownerAiModelsKeyboard } from '../src/bot/keyboards.js';
import { requestOpenRouter, requestManageIt } from '../src/ai/providers/openrouter.js';

test('OpenRouter picker preserves every free text-chat model and excludes non-chat/paid models', () => {
  const models = normalizeOpenRouterModels([
    {
      id: 'deepseek/deepseek-r2:free',
      name: 'DeepSeek R2',
      description: 'Free chat model',
      context_length: 128000,
      architecture: { input_modalities: ['text'], output_modalities: ['text'] }
    },
    {
      id: 'qwen/qwen-vl:free',
      name: 'Qwen Vision Free',
      architecture: { input_modalities: ['image', 'text'], output_modalities: ['text'] }
    },
    {
      id: 'meta-llama/paid-model',
      name: 'Paid model',
      architecture: { input_modalities: ['text'], output_modalities: ['text'] }
    },
    {
      id: 'openai/audio-transcription:free',
      name: 'Audio transcription',
      architecture: { input_modalities: ['audio'], output_modalities: ['text'] }
    },
    {
      id: 'openai/text-embedding:free',
      name: 'Embedding',
      architecture: { input_modalities: ['text'], output_modalities: ['embedding'] }
    },
    {
      id: 'deepseek/deepseek-r2:free',
      name: 'Duplicate',
      architecture: { input_modalities: ['text'], output_modalities: ['text'] }
    }
  ]);

  assert.equal(models[0].id, 'openrouter/free');
  assert.deepEqual(models.map((model) => model.id), [
    'openrouter/free',
    'deepseek/deepseek-r2:free',
    'qwen/qwen-vl:free'
  ]);
  assert.equal(models[1].creator, 'DeepSeek');
  assert.equal(models[1].contextLength, 128000);
});

test('ManageIt picker matches the legacy curated model choices', () => {
  assert.equal(MANAGEIT_MODELS.length, 7);
  assert.deepEqual(AI_PROVIDERS && Object.keys(AI_PROVIDERS), ['openrouter', 'manageit', 'gemini']);
  assert.equal(MANAGEIT_MODELS[0].id, 'manageit/auto:free');
  assert.ok(MANAGEIT_MODELS.some((model) => model.id === 'manageit/nemotron-3.5-super-vl:free'));
});

test('provider picker shows all supported providers and marks the active one', () => {
  const keyboard = ownerAiProvidersKeyboard('openrouter');
  const buttons = keyboard.inline_keyboard.flat();
  assert.equal(buttons.length, 4);
  assert.match(buttons[0].text, /^✅ OpenRouter$/);
  assert.equal(buttons[0].callback_data, 'owner:models:provider:openrouter');
  assert.equal(buttons[1].callback_data, 'owner:models:provider:manageit');
  assert.equal(buttons[2].callback_data, 'owner:models:provider:gemini');
});

test('model picker uses one model per row, eight per page and a selected marker', () => {
  const models = Array.from({ length: 10 }, (_, index) => ({
    id: `provider/model-${index}`,
    name: `Model ${index}`,
    creator: 'Example'
  }));
  const first = ownerAiModelsKeyboard('openrouter', models, 'provider/model-2', 0);
  assert.equal(first.inline_keyboard.filter((row) => row.length === 1 && row[0].callback_data?.startsWith('owner:models:pick:')).length, 8);
  assert.match(first.inline_keyboard[2][0].text, /^✅ Model 2/);
  assert.deepEqual(first.inline_keyboard.at(-3), [{ text: 'بعدی ➡️', callback_data: 'owner:models:page:openrouter:1' }]);

  const second = ownerAiModelsKeyboard('openrouter', models, 'provider/model-2', 1);
  assert.equal(second.inline_keyboard[0][0].callback_data, 'owner:models:pick:openrouter:8');
  assert.deepEqual(second.inline_keyboard.at(-3), [{ text: '⬅️ قبلی', callback_data: 'owner:models:page:openrouter:0' }]);
});

test('OpenRouter and ManageIt adapters send chat-completion requests to their provider endpoints', async (t) => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return new Response(JSON.stringify({
      model: 'test-model',
      choices: [{ message: { content: 'OK' } }],
      usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 }
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  const args = {
    apiKey: 'secret-key',
    model: 'test-model',
    messages: [{ role: 'user', content: 'Reply with exactly: OK' }],
    maxTokens: 12
  };
  const openrouter = await requestOpenRouter(args);
  const manageit = await requestManageIt(args);

  assert.equal(openrouter.answer, 'OK');
  assert.equal(manageit.answer, 'OK');
  assert.equal(calls[0].url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(calls[1].url, 'https://ai.manageit.dev/api/v1/chat/completions');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer secret-key');
  assert.equal(JSON.parse(calls[0].options.body).model, 'test-model');
});
