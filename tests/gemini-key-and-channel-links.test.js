import test from 'node:test';
import assert from 'node:assert/strict';
import { isPlausibleApiKey, isBareGeminiApiKeyMessage } from '../src/ai/key-input.js';
import { verifyGeminiKey } from '../src/ai/providers/gemini.js';
import { getTelegramChannelButtonUrl } from '../src/bot/channel-links.js';
import { startKeyboard } from '../src/bot/keyboards.js';

const oldAiStudioKey = `AIzaSy${'A'.repeat(35)}`;
const newAiStudioKey = `AQ.${'A'.repeat(30)}._-~+/`;

test('Google AI Studio legacy and AQ API keys are accepted in bare-paste and command input', () => {
  assert.equal(isPlausibleApiKey(oldAiStudioKey), true);
  assert.equal(isPlausibleApiKey(newAiStudioKey), true);
  assert.equal(isBareGeminiApiKeyMessage(oldAiStudioKey), true);
  assert.equal(isBareGeminiApiKeyMessage(newAiStudioKey), true);
  assert.equal(isBareGeminiApiKeyMessage(`  ${newAiStudioKey}  `), true);
  assert.equal(isBareGeminiApiKeyMessage(`${newAiStudioKey} extra`), false);
  assert.equal(isBareGeminiApiKeyMessage('not-a-google-key-123456789012345678'), false);
});

test('Gemini key verification sends the native API key header and only accepts a model-list response', async () => {
  const calls = [];
  const result = await verifyGeminiKey(newAiStudioKey, {
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      return new Response(JSON.stringify({
        models: [{ name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] }]
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
  });

  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0].url).pathname, '/v1beta/models');
  assert.equal(new URL(calls[0].url).searchParams.get('pageSize'), '1');
  assert.equal(calls[0].options.headers['x-goog-api-key'], newAiStudioKey);
  assert.equal(calls[0].options.headers.Authorization, undefined);
  assert.deepEqual(result, {
    status: 'valid',
    httpStatus: 200,
    code: 'OK',
    modelCount: 1,
    selectableCount: 1,
    message: 'دسترسی به Gemini API تأیید شد.'
  });
});

test('Gemini verification distinguishes an invalid key from a denied project', async () => {
  const invalid = await verifyGeminiKey('bad-key', {
    fetchImpl: async () => new Response(JSON.stringify({
      error: { code: 400, status: 'INVALID_ARGUMENT', message: 'API key not valid. Please pass a valid API key.' }
    }), { status: 400, headers: { 'content-type': 'application/json' } })
  });
  assert.equal(invalid.status, 'invalid');
  assert.equal(invalid.httpStatus, 400);

  const denied = await verifyGeminiKey('valid-but-denied', {
    fetchImpl: async () => new Response(JSON.stringify({
      error: { code: 403, status: 'PERMISSION_DENIED', message: 'This project is not permitted to use the Gemini API.' }
    }), { status: 403, headers: { 'content-type': 'application/json' } })
  });
  assert.equal(denied.status, 'access_denied');
  assert.equal(denied.code, 'PERMISSION_DENIED');
  assert.match(denied.message, /project/);
  assert.notEqual(denied.status, 'invalid');
});

test('Gemini verification reports authentication, quota, server and network failures separately', async () => {
  const check = (status, error) => verifyGeminiKey('test-key', {
    fetchImpl: async () => new Response(JSON.stringify({ error }), {
      status,
      headers: { 'content-type': 'application/json', 'retry-after': '30' }
    })
  });
  assert.equal((await check(401, { status: 'UNAUTHENTICATED', message: 'Key authentication failed.' })).status, 'unauthorized');
  const limited = await check(429, { status: 'RESOURCE_EXHAUSTED', message: 'Rate limit exceeded.' });
  assert.equal(limited.status, 'rate_limited');
  assert.equal(limited.retryAfterSeconds, 30);
  assert.equal((await check(503, { status: 'UNAVAILABLE', message: 'Temporarily unavailable.' })).status, 'service_unavailable');

  const network = await verifyGeminiKey('test-key', {
    fetchImpl: async () => { throw new TypeError('network down'); }
  });
  assert.equal(network.status, 'network_error');
  assert.equal(network.httpStatus, 0);
});

test('mandatory-channel button URL remains the Telegram channel link, not Alfredo tracking URL', () => {
  const channelUrl = 'https://t.me/example_channel?start=join';
  const direct = getTelegramChannelButtonUrl({ channel_url: channelUrl });
  assert.equal(direct, channelUrl);

  const keyboard = startKeyboard('AlfredoBot', {
    channelUrls: [{ title: 'کانال رسمی', url: direct }],
    joined: false
  });
  assert.equal(keyboard.inline_keyboard[0][0].url, channelUrl);
  assert.equal(keyboard.inline_keyboard[1][0].callback_data, 'gate:verify');
});

test('mandatory-channel URL validation refuses external, insecure and non-channel links', () => {
  assert.equal(getTelegramChannelButtonUrl('https://alfredo-ai.go.altare.global/join/token'), null);
  assert.equal(getTelegramChannelButtonUrl('http://t.me/example_channel'), null);
  assert.equal(getTelegramChannelButtonUrl('https://t.me'), null);
  assert.equal(getTelegramChannelButtonUrl('https://telegram.me/example_channel'), 'https://telegram.me/example_channel');
});
