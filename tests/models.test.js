import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeGeminiModelId,
  parseGeminiNativeModelList,
  getGeminiChatModel,
  resolveGeminiModel,
  modelIsListedForCredential
} from '../src/ai/models.js';

test('native Gemini catalog keeps every model and marks generateContent capability', () => {
  const models = parseGeminiNativeModelList({
    models: [
      {
        name: 'models/gemini-4-carbon-preview-01',
        baseModelId: 'gemini-4-carbon',
        displayName: 'Gemini Carbon',
        version: '4-preview',
        description: 'Advanced text and multimodal model',
        inputTokenLimit: 1000000,
        outputTokenLimit: 64000,
        supportedGenerationMethods: ['generateContent', 'countTokens'],
        thinking: true
      },
      {
        name: 'models/text-embedding-005',
        baseModelId: 'text-embedding-005',
        displayName: 'Text Embedding 005',
        supportedGenerationMethods: ['embedContent']
      },
      {
        name: 'models/gemini-live-1',
        baseModelId: 'gemini-live-1',
        displayName: 'Gemini Live',
        supportedGenerationMethods: ['bidiGenerateContent']
      },
      {
        name: 'models/gemini-4-carbon-preview-02',
        baseModelId: 'gemini-4-carbon',
        displayName: 'Gemini Carbon',
        version: '4-preview-02',
        supportedGenerationMethods: ['generateContent']
      }
    ]
  });

  assert.deepEqual(models.map((model) => model.id), ['gemini-4-carbon', 'gemini-live-1', 'text-embedding-005']);
  assert.equal(models[0].selectable, true);
  assert.equal(models[0].displayName, 'Gemini Carbon');
  assert.equal(models[0].inputTokenLimit, 1000000);
  assert.equal(models[0].supportsThinking, true);
  assert.equal(models[0].variants.length, 2);
  assert.equal(models[1].selectable, false);
  assert.equal(models[2].selectable, false);
  assert.equal(normalizeGeminiModelId('models/text-embedding-005'), 'text-embedding-005');
  assert.equal(normalizeGeminiModelId('../unsafe'), null);
  assert.equal(getGeminiChatModel('gemini-4-neon')?.label, 'Gemini 4 Neon');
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
