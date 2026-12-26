import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GEMINI_CHAT_MODELS,
  getGeminiChatModel,
  isSupportedGeminiChatModel,
  resolveGeminiModel
} from '../src/ai/models.js';

test('Gemini model menu contains only the curated text-chat choices', () => {
  const ids = GEMINI_CHAT_MODELS.map((model) => model.id);
  assert.deepEqual(ids, [
    'gemini-3.5-flash-lite',
    'gemini-helium',
    'gemini-4-neon',
    'gemini-4-carbon'
  ]);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(getGeminiChatModel('gemini-helium')?.shortLabel, 'Helium');
  assert.equal(getGeminiChatModel('gemini-live-1'), null);
  assert.equal(isSupportedGeminiChatModel('gemini-4-carbon'), true);
  assert.equal(isSupportedGeminiChatModel('gemini-4-argon'), false);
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
