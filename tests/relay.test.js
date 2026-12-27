import test from 'node:test';
import assert from 'node:assert/strict';
import relay from '../relay/src/index.js';
import { geminiRoute, requestGemini, listGeminiModels } from '../src/ai/providers/gemini.js';

const token = 'r'.repeat(64);
const route = geminiRoute({ geminiRelayUrl: 'https://relay.example.workers.dev/', geminiRelayToken: token });
// Alfredo's fetch is served by the real Worker code; the Worker's own fetch is the fake Google.
const viaRelay = (relayToken = token) => (url, options) => relay.fetch(new Request(url, options), { RELAY_TOKEN: relayToken });

function fakeGoogle(t, handler) {
  const seen = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => { seen.push({ url: String(url), init }); return handler(String(url)); };
  t.after(() => { globalThis.fetch = original; });
  return seen;
}
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('without both settings Alfredo talks to Google directly', () => {
  for (const config of [{}, { geminiRelayUrl: 'https://a.workers.dev' }, { geminiRelayToken: token }]) {
    const direct = geminiRoute(config);
    assert.equal(direct.modelsEndpoint, 'https://generativelanguage.googleapis.com/v1beta/models');
    assert.deepEqual(direct.headers, {});
  }
});

test('model list and generation travel through the relay to Google', async (t) => {
  const seen = fakeGoogle(t, (url) => (url.includes(':generateContent')
    ? reply({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] })
    : reply({ models: [{ name: 'models/gemini-9' }] })));
  assert.equal((await listGeminiModels('k-secret', { route, fetchImpl: viaRelay() })).length, 1);
  const result = await requestGemini({ apiKey: 'k-secret', model: 'gemini-9', messages: [{ role: 'user', content: 'hi' }], route, fetchImpl: viaRelay() });
  assert.equal(result.answer, 'OK');
  assert.ok(seen.every((call) => call.url.startsWith('https://generativelanguage.googleapis.com/') && !call.url.includes('k-secret')));
  assert.ok(seen.every((call) => !('x-relay-token' in call.init.headers) && call.init.redirect === 'manual'));
});

test('a wrong relay token reaches no one and is not reported as a bad key', async (t) => {
  const seen = fakeGoogle(t, () => reply({}));
  await assert.rejects(listGeminiModels('k', { route, fetchImpl: viaRelay('x'.repeat(64)) }), (error) => error.status === 502);
  assert.equal(seen.length, 0);
});

test('the relay serves only the two Gemini routes', async (t) => {
  const seen = fakeGoogle(t, () => reply({}));
  for (const [method, path] of [['GET', '/v1beta/files'], ['POST', '/v1beta/models/x:streamGenerateContent'], ['DELETE', '/v1beta/models']]) {
    const response = await relay.fetch(new Request(`https://r.workers.dev${path}`, { method, headers: { 'x-relay-token': token, 'x-goog-api-key': 'k' } }), { RELAY_TOKEN: token });
    assert.equal(response.status, 404, path);
  }
  assert.equal(seen.length, 0);
});

test('Google errors pass through the relay unchanged', async (t) => {
  fakeGoogle(t, () => reply({ error: { status: 'FAILED_PRECONDITION', message: 'User location is not supported for the API use.' } }, 400));
  await assert.rejects(listGeminiModels('k', { route, fetchImpl: viaRelay() }), /User location is not supported/);
});
