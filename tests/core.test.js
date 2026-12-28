import test from 'node:test';
import assert from 'node:assert/strict';
import { encryptSecret, decryptSecret } from '../src/ai/crypto.js';
import { isAddressingAlfredo, shouldQueueGroupAI, resolveGroupInvocation } from '../src/personality/invocation.js';
import { TONE_PROFILES, normalizeToneProfile, buildPersonalityPrompt } from '../src/personality/profiles.js';
import { conversationScope } from '../src/memory/scopes.js';
import { extractMemoryCandidate } from '../src/memory/extractor.js';

import { verifyGeminiKey, requestGemini, listGeminiModels, buildGeminiRequestBody, geminiRoute } from '../src/ai/providers/gemini.js';
import { resolveGeminiModelCandidates } from '../src/ai/models.js';
import { requestsWebResearch } from '../src/private-mode/research.js';

const key = Buffer.alloc(32, 7).toString('base64');

test('AES-256-GCM credential encryption round trips and does not store plaintext', () => {
  const plain = 'AIzaSyExample-secret-key-value';
  const cipher = encryptSecret(plain, key);
  assert.notEqual(cipher, plain);
  assert.equal(decryptSecret(cipher, key), plain);
});

test('AES-256-GCM rejects a wrong encryption key', () => {
  const cipher = encryptSecret('secret-value', key);
  assert.throws(() => decryptSecret(cipher, Buffer.alloc(32, 8).toString('base64')));
});

test('Alfredo is detected when directly addressed in Persian or Latin text', () => {
  assert.equal(isAddressingAlfredo({ text: 'الفردو یه نظری بده' }), true);
  assert.equal(isAddressingAlfredo({ text: 'آلفردو، این کد چرا کار نمی‌کنه؟' }), true);
  assert.equal(isAddressingAlfredo({ text: 'Hey Alfredo, help me' }), true);
  assert.equal(isAddressingAlfredo({ text: 'امروز هوا خوبه' }), false);
  assert.equal(isAddressingAlfredo({ text: 'الفردو خوبی؟' }), true);
  assert.equal(isAddressingAlfredo({ text: 'الفردو امروز یه موضوع طولانی دارم که می‌خوام کامل برات توضیح بدم و نظرت رو بدونم' }), true);
  assert.equal(isAddressingAlfredo({ text: 'سلام الفردو، خوبی؟' }), true);
});

test('group reply invocation only targets Alfredo and mention routes', () => {
  assert.equal(shouldQueueGroupAI({ chat: { type: 'group' }, text: 'سلام', reply_to_message: { from: { is_bot: true, id: 777 } } }, 'my_bot', 777), true);
  assert.equal(shouldQueueGroupAI({ chat: { type: 'group' }, text: 'سلام @my_bot' }, 'my_bot', 777), true);
  assert.equal(shouldQueueGroupAI({ chat: { type: 'group' }, text: 'سلام', reply_to_message: { from: { is_bot: true, id: 778 } } }, 'my_bot', 777), false);
});

test('default Alfredo style is unfiltered and does not use Nazgol character modes', () => {
  assert.equal(normalizeToneProfile('unknown'), 'unfiltered');
  assert.equal(TONE_PROFILES.unfiltered.levels.profanity, 5);
  assert.match(buildPersonalityPrompt(), /Alfredo/);
  assert.equal(Object.keys(TONE_PROFILES).some((keyName) => keyName === 'anime' || keyName === 'flirty'), false);
});

test('private and group history scopes never collide', () => {
  assert.deepEqual(conversationScope({ type: 'private', id: 100 }, 100), { type: 'private', id: '100' });
  assert.deepEqual(conversationScope({ type: 'group', id: -200 }, 100), { type: 'group', id: '-200' });
});

test('Alfredo name mentioned incidentally does not trigger a group response', () => {
  assert.equal(isAddressingAlfredo({ text: 'این پروژه اسمش الفردو است و باید بررسی شود.' }), false);
  assert.equal(isAddressingAlfredo({ text: 'من دیروز الفردو رو دیدم.' }), false);
  assert.equal(isAddressingAlfredo({ text: 'یه سوال دارم الفردو، نظرت چیه؟' }), true);
});


test('direct group invocation remains direct even when spontaneous participation is enabled', () => {
  const message = { chat: { type: 'supergroup' }, text: 'الفردو نظرت درباره این موضوع چیه؟', from: { id: 12 } };
  assert.equal(resolveGroupInvocation({ message, botUsername: 'AlfredoBot', botId: 99, autoEnabled: true, random: () => 0 }), 'direct');
});

test('spontaneous group participation is separately classified and respects serious-topic suppression', () => {
  const ordinary = { chat: { type: 'supergroup' }, text: 'امروز کلی اتفاق جالب افتاد و همه داشتیم با هم درباره اش حرف می زدیم', from: { id: 12 } };
  assert.equal(resolveGroupInvocation({ message: ordinary, autoEnabled: true, random: () => 0.01 }), 'auto');
  assert.equal(resolveGroupInvocation({ message: ordinary, autoEnabled: false, random: () => 0.01 }), null);
  const serious = { ...ordinary, text: 'امروز خبر بدی شنیدیم و یکی از دوستان فوت کرد و همه ناراحت هستیم' };
  assert.equal(resolveGroupInvocation({ message: serious, autoEnabled: true, random: () => 0.01 }), null);
  const medical = { ...ordinary, text: 'یکی از بچه‌ها به خاطر بیماری سخت توی بیمارستان بستری شده' };
  assert.equal(resolveGroupInvocation({ message: medical, autoEnabled: true, random: () => 0.01 }), null);
});

test('Gemini key verification distinguishes a bad key from a denied project and checks generation', async () => {
  const testApiKey = `AIzaSy${'Z'.repeat(35)}`;
  const check = (status, error) => {
    const calls = [];
    return verifyGeminiKey(testApiKey, { fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      assert.equal(options.headers['x-goog-api-key'], testApiKey);
      assert.equal(options.headers.Authorization, undefined);
      if (options.method === 'POST') {
        return new Response(JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'OK' }] } }]
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      assert.equal(new URL(String(url)).pathname, '/v1beta/models');
      assert.equal(new URL(String(url)).searchParams.get('pageSize'), '100');
      const body = status === 200
        ? { models: [{ name: 'models/gemini-3.5-flash-lite', baseModelId: 'gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] }] }
        : { error };
      return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    } });
  };
  assert.equal((await check(200)).status, 'valid');
  assert.equal((await check(400, { message: 'API key not valid' })).status, 'invalid');
  assert.equal((await check(401, { status: 'UNAUTHENTICATED', message: 'Key authentication failed.' })).status, 'unauthorized');
  assert.equal((await check(403, { status: 'PERMISSION_DENIED', message: 'Project access denied.' })).status, 'access_denied');
  assert.equal((await check(429, { status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded.' })).status, 'rate_limited');
  assert.equal((await check(503, { status: 'UNAVAILABLE', message: 'Try again.' })).status, 'service_unavailable');
});

test('a bad Gemini key answered with HTTP 400 is treated as invalid and never echoed', async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async () => new Response('API key not valid: secret-key-123', { status: 400 });
  await assert.rejects(requestGemini({ apiKey: 'secret-key-123', messages: [] }), (error) => error.status === 401 && !error.message.includes('secret-key-123'));
});

test('Alfredo natural call detection accepts common vocatives without triggering incidental mentions', () => {
  assert.equal(isAddressingAlfredo({ text: 'Hey Alfredo, can you check this?' }), true);
  assert.equal(isAddressingAlfredo({ text: 'راستی آلفردو، یه نگاه به این بنداز' }), true);
  assert.equal(isAddressingAlfredo({ text: 'نظرت چیه الفردو؟' }), true);
  assert.equal(isAddressingAlfredo({ text: 'الفردو جان، این کد رو بررسی کن' }), true);
  assert.equal(isAddressingAlfredo({ text: 'من دیروز الفردو رو دیدم.' }), false);
  assert.equal(isAddressingAlfredo({ text: 'Alfredo sauce is nice.' }), false);
});

test('native Gemini request converts system and assistant roles and uses generateContent', async () => {
  const result = await requestGemini({
    apiKey: 'secret-key',
    model: 'gemini-4-carbon',
    // The host may have GEMINI_RELAY_* set; this test is about the direct route.
    route: geminiRoute({}),
    messages: [
      { role: 'system', content: 'You are Alfredo.' },
      { role: 'user', content: 'First question' },
      { role: 'assistant', content: 'Previous answer' },
      { role: 'user', content: 'Follow-up' }
    ],
    fetchImpl: async (url, options) => {
      assert.equal(String(url), 'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-carbon:generateContent');
      assert.equal(options.headers['x-goog-api-key'], 'secret-key');
      assert.equal(options.headers.Authorization, undefined);
      const body = JSON.parse(options.body);
      assert.deepEqual(body.systemInstruction.parts, [{ text: 'You are Alfredo.' }]);
      assert.deepEqual(body.contents.map((item) => item.role), ['user', 'model', 'user']);
      return new Response(JSON.stringify({
        modelVersion: 'gemini-4-carbon',
        candidates: [{ content: { parts: [{ text: 'Hello from native Gemini' }] } }],
        usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 5, totalTokenCount: 25 }
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
  });
  assert.equal(result.answer, 'Hello from native Gemini');
  assert.equal(result.inputTokens, 20);
  assert.equal(result.outputTokens, 5);
  assert.equal(result.totalTokens, 25);
});

test('Gemini native model listing follows every page and keeps API keys out of URLs', async () => {
  const calls = [];
  const models = await listGeminiModels('secret-key', {
    pageSize: 1,
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      const page = new URL(String(url)).searchParams.get('pageToken');
      const body = page
        ? { models: [{ name: 'models/gemini-4-neon', baseModelId: 'gemini-4-neon', supportedGenerationMethods: ['generateContent'] }] }
        : { models: [{ name: 'models/gemini-4-carbon', baseModelId: 'gemini-4-carbon', supportedGenerationMethods: ['generateContent'] }], nextPageToken: 'next-page' };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].options.headers['x-goog-api-key'], 'secret-key');
  assert.equal(calls[0].url.includes('secret-key'), false);
  assert.equal(new URL(calls[1].url).searchParams.get('pageToken'), 'next-page');
  assert.deepEqual(models.map((model) => model.baseModelId), ['gemini-4-carbon', 'gemini-4-neon']);
});

test('Gemini request body preserves private inline image data alongside caption text', () => {
  const body = buildGeminiRequestBody([
    { role: 'system', content: 'Analyze images carefully.' },
    { role: 'user', content: [{ text: 'What is in this screenshot?' }, { type: 'image', mimeType: 'image/png', data: 'aGVsbG8=' }] }
  ]);
  assert.deepEqual(body.contents, [{
    role: 'user',
    parts: [{ text: 'What is in this screenshot?' }, { inlineData: { mimeType: 'image/png', data: 'aGVsbG8=' } }]
  }]);
});

test('Gemini request body enables Google Search grounding only when explicitly requested', () => {
  const messages = [{ role: 'user', content: 'تحقیق کن و منابع بده' }];
  const ordinary = buildGeminiRequestBody(messages);
  const research = buildGeminiRequestBody(messages, { enableGoogleSearch: true });
  assert.equal(ordinary.tools, undefined);
  assert.deepEqual(research.tools, [{ googleSearch: {} }]);
});

test('Gemini request body combines system instructions and preserves conversational roles', () => {
  const body = buildGeminiRequestBody([
    { role: 'system', content: 'Persona' },
    { role: 'system', content: 'Memory' },
    { role: 'user', content: 'One' },
    { role: 'user', content: 'Two' }
  ]);
  assert.equal(body.systemInstruction.parts[0].text, 'Persona\n\nMemory');
  assert.deepEqual(body.contents, [{ role: 'user', parts: [{ text: 'One' }, { text: 'Two' }] }]);
});


test('explicit durable personal facts are extracted for long-term private memory', () => {
  assert.deepEqual(extractMemoryCandidate('من دانشجوی حسابداری هستم'), {
    category: 'context', content: 'من دانشجوی حسابداری هستم'
  });
  assert.deepEqual(extractMemoryCandidate('شغلم حسابداریه'), {
    category: 'context', content: 'شغلم حسابداریه'
  });
  assert.deepEqual(extractMemoryCandidate('من در یک شرکت حسابداری کار می‌کنم'), {
    category: 'context', content: 'من در یک شرکت حسابداری کار می‌کنم'
  });
  assert.equal(extractMemoryCandidate('امروز خسته‌ام'), null);
  assert.equal(extractMemoryCandidate('/start'), null);
});


test('private Gemini model candidates preserve preference and fallback order without duplicates', () => {
  assert.deepEqual(resolveGeminiModelCandidates({
    preferredModel: 'gemini-4-carbon',
    fallbackModels: ['gemini-4-neon', 'gemini-3.5-flash-lite', 'gemini-4-neon'],
    credentialModel: 'gemini-4-hydrogen',
    defaultModel: 'gemini-3.5-flash-lite'
  }), ['gemini-4-carbon', 'gemini-4-neon', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen']);
});

test('invalid private model candidates are discarded', () => {
  assert.deepEqual(resolveGeminiModelCandidates({
    preferredModel: 'bad model!',
    fallbackModels: ['gemini-4-neon', '../invalid'],
    defaultModel: 'gemini-4-carbon'
  }), ['gemini-4-neon', 'gemini-4-carbon']);
});


test('private research intent can be triggered by an image caption without searching on ordinary image analysis', () => {
  assert.equal(requestsWebResearch('این عکس رو تحلیل کن', { hasImage: true }), false);
  assert.equal(requestsWebResearch('این محصول رو از روی عکس شناسایی کن و قیمتش رو پیدا کن', { hasImage: true }), true);
  assert.equal(requestsWebResearch('این چیه؟', { hasImage: true }), false);
  assert.equal(requestsWebResearch('برای این تصویر منبع معتبر پیدا کن', { hasImage: true }), true);
  assert.equal(requestsWebResearch('تحقیق کن و منابع بده'), true);
  assert.equal(requestsWebResearch('سلام، حالت چطوره؟'), false);
});
