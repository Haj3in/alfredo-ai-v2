// Narrow Gemini relay for Alfredo. Not an open proxy: fixed host, two routes, shared token.
// Never add logging here: requests carry user API keys and chat text.
const UPSTREAM = 'https://generativelanguage.googleapis.com';
const LIST_PATH = '/v1beta/models';
const GENERATE_PATH = /^\/v1beta\/models\/[a-z0-9][a-z0-9._-]{0,79}:generateContent$/i;
const MAX_BODY = 1024 * 1024;

const fail = (code, status, message) => new Response(JSON.stringify({ error: { code, status: message, message } }), {
  status: code, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
});

const digest = async (text) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));

async function authorized(request, env) {
  const expected = env.RELAY_TOKEN || '';
  if (expected.length < 32) return false;
  const [a, b] = await Promise.all([digest(expected), digest(request.headers.get('x-relay-token') || '')]);
  return a.reduce((diff, byte, i) => diff | (byte ^ b[i]), 0) === 0;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/health') return new Response('ok');
    // 502, not 401: Alfredo must not mistake a wrong relay token for a bad Gemini key.
    if (!(await authorized(request, env))) return fail(502, 'bad relay token', 'RELAY_AUTH_FAILED');

    const isList = request.method === 'GET' && url.pathname === LIST_PATH;
    const isGenerate = request.method === 'POST' && GENERATE_PATH.test(url.pathname);
    if (!isList && !isGenerate) return fail(404, 'not found', 'RELAY_NOT_FOUND');

    const apiKey = request.headers.get('x-goog-api-key');
    if (!apiKey) return fail(400, 'missing key', 'RELAY_MISSING_KEY');

    const target = new URL(url.pathname, UPSTREAM);
    if (isList) {
      for (const name of ['pageSize', 'pageToken']) {
        const value = url.searchParams.get(name);
        if (value) target.searchParams.set(name, value);
      }
    }

    const headers = { 'x-goog-api-key': apiKey };
    let body;
    if (isGenerate) {
      body = await request.arrayBuffer();
      if (body.byteLength > MAX_BODY) return fail(413, 'too large', 'RELAY_BODY_TOO_LARGE');
      headers['content-type'] = 'application/json';
    }

    let upstream;
    try {
      upstream = await fetch(target, { method: request.method, headers, body, redirect: 'manual' });
    } catch {
      return fail(502, 'upstream unreachable', 'RELAY_UPSTREAM_ERROR');
    }
    const out = new Headers({ 'cache-control': 'no-store' });
    for (const name of ['content-type', 'retry-after']) {
      const value = upstream.headers.get(name);
      if (value) out.set(name, value);
    }
    return new Response(upstream.body, { status: upstream.status, headers: out });
  }
};
