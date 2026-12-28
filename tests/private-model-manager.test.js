import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePrivateModelSelection } from '../src/private-mode/model-manager.js';

const catalog = {
  models: [
    { id: 'gemini-flash', selectable: true },
    { id: 'gemini-pro', selectable: true },
    { id: 'gemini-embedding', selectable: false }
  ]
};

test('private model selection accepts only models available for text generation', () => {
  assert.deepEqual(validatePrivateModelSelection({
    preferredModel: 'gemini-flash',
    fallbackModels: ['models/gemini-pro'],
    catalog
  }), { valid: true, unavailable: [] });
});

test('private model selection rejects unknown and non-text models', () => {
  assert.deepEqual(validatePrivateModelSelection({
    preferredModel: 'gemini-embedding',
    fallbackModels: ['not-a-model'],
    catalog
  }), { valid: false, unavailable: ['gemini-embedding', 'not-a-model'] });
});

test('private model selection fails closed when catalogue is empty', () => {
  assert.deepEqual(validatePrivateModelSelection({
    preferredModel: 'gemini-flash',
    catalog: { models: [] }
  }), { valid: false, unavailable: ['gemini-flash'] });
});
