import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeGeminiModelId,
  parseOpenAICompatibleGeminiModels,
  getGeminiChatModel,
  resolveGeminiModel,
  modelIsListedForCredential
} from '../src/ai/models.js';

test('Gemini model catalog normalizes live OpenAI-compatible model IDs', () => {
  assert.deepEqual(parseOpenAICompatibleGeminiModels({
    data: [
      { id: 'models/gemini-helium' },
      { id: 'gemini-4-carbon' },
      { id: 'gemini-3.8-flash' },
      { id: 'text-embedding-004' },
      { id: 'gemini-live-1' },
      { id: 'gemini-native-audio-preview' },
      { id: 'gemini-2.5-flash-preview-tts' },
      { id: 'gemini-helium' }
    ]
  }), ['gemini-3.8-flash', 'gemini-4-carbon', 'gemini-helium']);
  assert.equal(normalizeGeminiModelId('models/gemini-4-neon'), 'gemini-4-neon');
  assert.equal(normalizeGeminiModelId('openai/gpt-something'), null);
  assert.equal(getGeminiChatModel('gemini-4-neon')?.label, 'Gemini 4 Neon');
  assert.equal(getGeminiChatModel('gemini-new-preview')?.id, 'gemini-new-preview');
});

test('Gemini model resolution preserves per-key and request overrides before platform default', () => {
  assert.equal(resolveGeminiModel({
    credentialModel: 'gemini-helium',
    preferredModel: 'gemini-4-neon',
    defaultModel: 'gemini-3.5-flash-lite'
  }), 'gemini-helium');
  assert.equal(resolveGeminiModel({
    preferredModel: 'gemini-4-neon',
    defaultModel: 'gemini-3.5-flash-lite'
  }), 'gemini-4-neon');
  assert.equal(resolveGeminiModel({
    defaultModel: 'gemini-3.5-flash-lite'
  }), 'gemini-3.5-flash-lite');
});

test('cached model discovery prevents sending requests to keys that do not list the model', () => {
  const catalog = { by_credential_id: { '11': ['gemini-helium'], '12': ['gemini-4-carbon'] } };
  assert.equal(modelIsListedForCredential(catalog, 11, 'gemini-helium'), true);
  assert.equal(modelIsListedForCredential(catalog, 11, 'gemini-4-carbon'), false);
  assert.equal(modelIsListedForCredential(catalog, 13, 'gemini-4-carbon'), true);
  assert.equal(modelIsListedForCredential(null, 11, 'gemini-helium'), true);
});
