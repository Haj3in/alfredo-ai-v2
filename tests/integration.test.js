// Runs only against a disposable PostgreSQL database named *test*:
//   TEST_DATABASE_URL=postgres://user@localhost:5432/alfredo_test npm test
// Its public schema is DROPPED first. DATABASE_URL is never read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { assertTelegramHtml } from './helpers/telegram-html.js';

const url = process.env.TEST_DATABASE_URL;
const skip = url ? false : 'TEST_DATABASE_URL is not set';
const OWNER = '10000001';
const KEY = (name) => `AIzaTest_${name}_0123456789abcdef`;

test('PostgreSQL integration', { skip }, async (t) => {
  assert.match(new URL(url).pathname, /test/, 'refusing to wipe a database whose name lacks "test"');
  Object.assign(process.env, {
    DATABASE_URL: url, BOT_OWNER_ID: OWNER, OPENROUTER_API_KEY: 'must-not-be-used', PGSSLMODE: '', PUBLIC_BASE_URL: 'https://alfredo-test.example',
    CREDENTIALS_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64')
  });
  const { pool } = await import('../src/database/pool.js');
  const { env } = await import('../src/config/env.js');
  const { migrate } = await import('../src/database/migrate.js');
  const { storeCredential } = await import('../src/ai/key-pool.js');
  const { encryptSecret } = await import('../src/ai/crypto.js');
  const { generateCompletion } = await import('../src/ai/orchestrator.js');
  const { getAiTokenCaps, setAiTokenCap } = await import('../src/ai/token-caps.js');
  const shared = await import('../src/ai/shared-pool.js');
  const flags = await import('../src/features/flags.js');
  const quotas = await import('../src/quotas/manager.js');
  const exemptions = await import('../src/quotas/exemptions.js');
  const subscriptions = await import('../src/subscriptions/service.js');
  const { ensureUser, deleteUserData } = await import('../src/database/repository.js');
  const { registerHandlers } = await import('../src/bot/handlers.js');
  const { Bot } = await import('grammy');
  const channelGate = await import('../src/bot/channel-gate.js');
  t.after(() => pool.end());

  const q = async (sql, params) => (await pool.query(sql, params)).rows;
  const user = async (id) => { await ensureUser({ id, first_name: `u${id}` }); return String(id); };
  const addKey = (ownerType, ownerId, name, projectRef = null) => storeCredential({ ownerType, ownerId, key: KEY(name), projectRef, encryptionKey: env.encryptionKey });
  const reset = () => pool.query(`TRUNCATE api_credentials, ai_usage, quota_buckets, quota_minute_buckets, quota_reservations, quota_policies, user_quota_exemptions, user_subscriptions, subscription_plans CASCADE; UPDATE feature_flags SET enabled=false`);
  const flag = (name, enabled) => flags.setFeatureFlag({ actorId: OWNER, name, enabled });

  await t.test('migration 002 upgrades a 001 database and keeps OpenRouter keys', async () => {
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    await pool.query(await readFile(new URL('../migrations/001_initial_schema.sql', import.meta.url), 'utf8'));
    await pool.query('CREATE TABLE schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    await pool.query("INSERT INTO schema_migrations(name) VALUES('001_initial_schema.sql')");
    const secret = encryptSecret('sk-or-legacy-secret', env.encryptionKey);
    await pool.query("INSERT INTO api_credentials(owner_type,owner_id,provider,encrypted_secret) VALUES('user','555555','openrouter',$1)", [secret]);
    await pool.query(
      "UPDATE global_settings SET value=$1::jsonb WHERE key='channel_gate'",
      [JSON.stringify({ enabled: true, channel_id: '@legacy_channel', channel_url: 'https://t.me/legacy_channel' })]
    );
    await migrate();
    await migrate();
    const [row] = await q("SELECT status,disabled_reason,encrypted_secret,is_shared FROM api_credentials WHERE provider='openrouter'");
    assert.deepEqual(row, { status: 'disabled', disabled_reason: 'openrouter_retired', encrypted_secret: secret, is_shared: false });
    assert.equal((await q('SELECT count(*)::int AS n FROM schema_migrations'))[0].n, 6);
    assert.equal((await q("SELECT count(*)::int AS n FROM required_channels WHERE chat_id='@legacy_channel'"))[0].n, 1);
    await pool.query("DELETE FROM required_channels WHERE chat_id='@legacy_channel'");
    await pool.query("UPDATE global_settings SET value=jsonb_build_object('enabled',false,'channel_id','@legacy_channel','channel_url','https://t.me/legacy_channel') WHERE key='channel_gate'");
    const off = await q('SELECT name FROM feature_flags WHERE enabled=false ORDER BY name');
    assert.deepEqual(off.map((r) => r.name), ['shared_api_pool_enabled', 'subscription_sales_enabled']);
    assert.equal((await q('SELECT count(*)::int AS n FROM subscription_plans'))[0].n, 0);
  });

  await t.test('targeted mutes persist, isolate chats and users, and stop queued replies', async () => {
    const { checkTargetedSpam } = await import('../src/bot/targeted-spam.js');
    const { processAiReply } = await import('../src/queue/worker.js');
    const scope = { chatId: '-100111', userId: '222111' };
    for (const action of [...Array(6).fill('allow'), 'mute']) {
      assert.equal((await checkTargetedSpam({ ...scope, targeted: true })).action, action);
    }
    assert.equal((await checkTargetedSpam({ ...scope, targeted: false })).action, 'silent');
    assert.equal((await checkTargetedSpam({ ...scope, chatId: '-100112', targeted: false })).action, 'allow');
    assert.equal((await checkTargetedSpam({ ...scope, userId: '222112', targeted: false })).action, 'allow');
    // Missing message and bot would fail if processing reached context or delivery.
    await processAiReply(null, { ...scope, chatType: 'group' });
    await pool.query('UPDATE targeted_conversation_mutes SET muted_until=now()-interval \'1 second\' WHERE chat_id=$1 AND user_id=$2', [scope.chatId, scope.userId]);
    assert.equal((await checkTargetedSpam({ ...scope, targeted: false })).action, 'allow');
  });

  await t.test('rapid duplicate messages get one cooldown scoped to the sender and chat', async () => {
    const { checkTargetedSpam } = await import('../src/bot/targeted-spam.js');
    const scope = { chatId: '-1001119', userId: '222119', targeted: false, repeatText: 'همون حرف قبلی رو میگم' };
    for (const action of [...Array(6).fill('allow'), 'mute', 'silent']) {
      assert.equal((await checkTargetedSpam(scope)).action, action);
    }
    assert.equal((await checkTargetedSpam({ ...scope, userId: '222120' })).action, 'allow');
    assert.equal((await checkTargetedSpam({ ...scope, chatId: '-1001120' })).action, 'allow');
  });

  await t.test('migration 003 adds multi-channel gate and tracks clicks plus attributed members', async () => {
    const channel = await channelGate.addRequiredChannel({
      chatId: '-1001234567890', title: 'Alfredo Test Channel', channelUrl: 'https://t.me/alfredo_test'
    });
    const joinUrl = await channelGate.getChannelJoinUrl(channel.id, '200001');
    assert.match(joinUrl, /^https:\/\/alfredo-test\.example\/join\//);
    const token = joinUrl.split('/').at(-1);
    const inviteUrl = 'https://t.me/+tracked-invite';
    const fakeBot = { api: { createChatInviteLink: async (chatId, options) => {
      assert.equal(String(chatId), '-1001234567890');
      assert.equal(options.member_limit, 1);
      return { invite_link: inviteUrl };
    } } };
    assert.equal(await channelGate.resolveTrackedJoin(fakeBot, token), inviteUrl);
    assert.equal(await channelGate.resolveTrackedJoin(fakeBot, token), inviteUrl);
    const update = {
      chat_member: {
        old_chat_member: { status: 'left', user: { id: 300001 } },
        new_chat_member: { status: 'member', user: { id: 300001, first_name: 'Joined', username: 'joined_user' } },
        invite_link: { invite_link: inviteUrl }
      }
    };
    assert.equal(await channelGate.recordChannelMemberUpdate(update), 1);
    assert.equal(await channelGate.recordChannelMemberUpdate(update), 0);
    const stats = await channelGate.getChannelStats(channel.id);
    assert.equal(Number(stats[0].clicks), 2);
    assert.equal(stats[0].members, 1);
    assert.equal(stats[0].memberList[0].joined_user_id, '300001');
    const membership = await channelGate.checkChannelMembership(
      { getChatMember: async () => ({ status: 'member' }) }, 200001
    );
    assert.equal(membership.joined, true);
    assert.equal(await channelGate.removeRequiredChannel(channel.id), 1);
  });

  // ---- API selection ----
  const run = async (input, failing = {}) => {
    const sent = [];
    const limits = [];
    const send = async ({ apiKey, maxTokens }) => {
      const name = apiKey.split('_')[1];
      sent.push(name);
      limits.push(maxTokens);
      if (failing[name]) throw Object.assign(new Error(`HTTP ${failing[name]}`), { status: failing[name] });
      return { answer: name, model: 'm', inputTokens: 1, outputTokens: 1, totalTokens: 2 };
    };
    const result = await generateCompletion({ chatType: 'private', chatId: input.userId, messages: [], ...input }, { send }).catch((error) => error);
    return { sent, limits, result };
  };
  const fixture = async () => {
    await reset();
    const [a, b, c] = [await user(200001), await user(200002), await user(200003)];
    await addKey('user', a, 'own');
    await addKey('system', 'platform', 'system', 'system-project');
    await addKey('user', b, 'shared');
    await addKey('user', c, 'private');
    await shared.setKeySharing({ userId: b, shared: true });
    await shared.setKeySharing({ userId: a, shared: true });
    await flag('shared_api_pool_enabled', true);
    return { a, b, c };
  };

  await t.test('order is own, system, shared; unshared keys are never used', async () => {
    const { a } = await fixture();
    assert.deepEqual((await run({ userId: a })).sent, ['own']);
    assert.deepEqual((await run({ userId: a }, { own: 500 })).sent, ['own', 'system']);
    await pool.query("UPDATE api_credentials SET status='active', cooldown_until=NULL");
    const all = await run({ userId: a }, { own: 429, system: 429, shared: 429 });
    assert.deepEqual(all.sent, ['own', 'system', 'shared']);
    assert.equal(all.result.code, 'AI_PROVIDERS_EXHAUSTED');
    const cooled = await q("SELECT count(*)::int AS n FROM api_credentials WHERE status='cooldown' AND cooldown_until > now()");
    assert.equal(cooled[0].n, 3);
    assert.deepEqual((await run({ userId: a })).sent, []);
  });

  await t.test('Gemini group requests receive Stage 35 direct and auto token caps', async () => {
    const { a } = await fixture();
    const direct = await run({ userId: a, chatId: '-100900', chatType: 'group', maxOutputTokens: 400, geminiMaxOutputTokens: 450 });
    assert.deepEqual(direct.limits, [450]);
    await pool.query("UPDATE api_credentials SET status='active', cooldown_until=NULL");
    const automatic = await run({ userId: a, chatId: '-100900', chatType: 'group', maxOutputTokens: 400, geminiMaxOutputTokens: 128 });
    assert.deepEqual(automatic.limits, [128]);
  });

  await t.test('group requests use group key, system, then shared keys only', async () => {
    const { a } = await fixture();
    await addKey('group', '-100900', 'group', 'group-project');
    const { sent } = await run({ userId: a, chatId: '-100900', chatType: 'group' }, { group: 401, system: 401, shared: 401, own: 401 });
    assert.deepEqual(sent.slice(0, 2), ['group', 'system']);
    assert.deepEqual(sent.slice(2).sort(), ['own', 'shared']);
    assert.equal((await q("SELECT count(*)::int AS n FROM api_credentials WHERE status='invalid'"))[0].n, 4);
  });

  await t.test('pool flag off and /shareapi off remove keys immediately', async () => {
    const { a, b } = await fixture();
    await flag('shared_api_pool_enabled', false);
    assert.deepEqual((await run({ userId: a }, { own: 500, system: 500 })).sent, ['own', 'system']);
    await flag('shared_api_pool_enabled', true);
    const [candidate] = await shared.listSharedCandidates({ excludeOwnerId: a });
    await shared.setKeySharing({ userId: b, shared: false });
    assert.equal(await shared.reserveSharedUse(candidate.id), false);
    assert.deepEqual(await shared.listSharedCandidates({ excludeOwnerId: a }), []);
    await pool.query("UPDATE api_credentials SET status='active', cooldown_until=NULL");
    assert.deepEqual((await run({ userId: b })).sent, ['shared']);
  });

  await t.test('shared cap is atomic under concurrency and usage is attributed', async () => {
    const { a, b, c } = await fixture();
    const [candidate] = await shared.listSharedCandidates({ excludeOwnerId: a });
    await shared.setSharedDailyLimit({ actorId: OWNER, limit: 5, credentialId: candidate.id });
    const claims = await Promise.all(Array.from({ length: 30 }, () => shared.reserveSharedUse(candidate.id)));
    assert.equal(claims.filter(Boolean).length, 5);
    assert.deepEqual(await shared.listSharedCandidates({ excludeOwnerId: a }), []);
    await pool.query('DELETE FROM shared_key_usage');
    await run({ userId: c, chatId: c }, { private: 500, system: 500 });
    const [row] = await q("SELECT user_id,key_owner_id,key_source,provider FROM ai_usage WHERE key_source='shared' AND status='success'");
    assert.equal(row.user_id, c);
    assert.ok([a, b].includes(row.key_owner_id));
    await deleteUserData(row.key_owner_id);
    assert.equal((await q('SELECT count(*)::int AS n FROM ai_usage WHERE key_owner_id=$1', [row.key_owner_id]))[0].n, 0);
  });

  // ---- quotas ----
  const policy = (type, id, requests, tokens = 0, rpm = 0) => pool.query('INSERT INTO quota_policies(scope_type,scope_id,daily_requests,daily_tokens,per_minute) VALUES($1,$2,$3,$4,$5) ON CONFLICT(scope_type,scope_id) DO UPDATE SET daily_requests=$3,daily_tokens=$4,per_minute=$5', [type, id, requests, tokens, rpm]);
  const attempt = async (input) => {
    try { await quotas.finishQuota(await quotas.reserveQuota({ chatType: 'private', chatId: input.userId, ...input }), { commit: true, tokens: 10 }); return 'ok'; }
    catch (error) { if (error.code !== 'QUOTA_EXCEEDED') throw error; return error.scope.type; }
  };

  await t.test('regular limit holds under concurrency', async () => {
    await reset();
    const id = await user(300001);
    await policy('user', id, 3);
    const results = await Promise.all(Array.from({ length: 12 }, () => attempt({ userId: id })));
    assert.equal(results.filter((r) => r === 'ok').length, 3);
  });

  await t.test('exemption lifts personal and member limits but not group or global', async () => {
    await reset();
    const id = await user(300002);
    const group = { userId: id, chatId: '-100800', chatType: 'group' };
    await policy('user', id, 1, 1, 1);
    await policy('member_group', `-100800:${id}`, 1, 1, 1);
    await policy('group', '-100800', 3);
    await exemptions.setQuotaExemption({ actorId: OWNER, userId: id, active: true });
    assert.deepEqual([await attempt(group), await attempt(group), await attempt(group), await attempt(group)], ['ok', 'ok', 'ok', 'group']);
    assert.equal((await quotas.getUsage(group)).account, 'exempt');
    await policy('global', 'platform', 1);
    assert.equal(await attempt({ userId: id }), 'global');
    await exemptions.setQuotaExemption({ actorId: OWNER, userId: id, active: false });
    await pool.query("DELETE FROM quota_policies WHERE scope_type='global'");
    assert.equal(await attempt({ userId: id }), 'user');
  });

  await t.test('subscription raises only personal limits while active, unexpired and enabled', async () => {
    await reset();
    const id = await user(300003);
    await policy('user', id, 1);
    const [plan] = await q("INSERT INTO subscription_plans(code,name,daily_requests,duration_days,price_amount,currency) VALUES('t','test plan',3,30,0,'XXX') RETURNING id");
    await pool.query("INSERT INTO user_subscriptions(user_id,plan_id,status,starts_at,expires_at) VALUES($1,$2,'active',now()-interval '1 day',now()+interval '1 day')", [id, plan.id]);
    assert.deepEqual([await attempt({ userId: id }), await attempt({ userId: id })], ['ok', 'user']); // sales flag off
    await flag('subscription_sales_enabled', true);
    assert.equal((await quotas.getUsage({ userId: id })).rows.find((r) => r.scope === 'user').limit, 3);
    assert.equal(await attempt({ userId: id }), 'ok');
    await pool.query("UPDATE user_subscriptions SET starts_at=now()-interval '2 days', expires_at=now()-interval '1 second'");
    assert.equal(await attempt({ userId: id }), 'user');
    await pool.query("UPDATE user_subscriptions SET expires_at=now()+interval '1 day', status='cancelled'");
    assert.equal(await attempt({ userId: id }), 'user');
    await pool.query("UPDATE user_subscriptions SET status='active'");
    await policy('global', 'platform', 1);
    assert.equal(await attempt({ userId: id }), 'global');
  });

  await t.test('no order or payment can be created, and only the owner changes privileges', async () => {
    await reset();
    await assert.rejects(subscriptions.createSubscriptionOrder(), { code: 'SALES_DISABLED' });
    await assert.rejects(subscriptions.confirmSubscriptionPayment(), { code: 'SALES_DISABLED' });
    await assert.rejects(flags.setFeatureFlag({ actorId: '400001', name: 'subscription_sales_enabled', enabled: true }), { code: 'FORBIDDEN' });
    await assert.rejects(exemptions.setQuotaExemption({ actorId: '400001', userId: '400001', active: true }), { code: 'FORBIDDEN' });
  });

  // ---- bot handlers (Telegram API intercepted) ----
  const calls = [];
  const botInfo = { id: 999, is_bot: true, first_name: 'Alfredo', username: 'alfredo_test_bot' };
  const bot = new Bot('999:test', { botInfo });
  let memberStatus = 'member';
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, ...payload });
    const result = method === 'getMe' ? botInfo : method === 'getChatMember' ? { status: memberStatus } : { message_id: 1, date: 0, chat: { id: 1, type: 'private' } };
    return { ok: true, result };
  });
  let verdict = 'valid';
  registerHandlers(bot, { verifyKey: async () => verdict });
  let updateId = 1;
  const chatOf = (id, chat) => chat || { id, type: 'private', first_name: 'x' };
  const say = async (id, text, chat) => {
    calls.length = 0;
    const length = text.split(/\s/)[0].length;
    await bot.handleUpdate({ update_id: updateId++, message: { message_id: updateId, date: 0, text, chat: chatOf(id, chat), from: { id, is_bot: false, first_name: '<b>&x' }, entities: text.startsWith('/') ? [{ type: 'bot_command', offset: 0, length }] : [] } });
    for (const call of calls) if (call.parse_mode === 'HTML') assertTelegramHtml(call.text);
    return calls.map((c) => c.text || '').join('\n');
  };
  const press = async (id, data, chat) => {
    calls.length = 0;
    await bot.handleUpdate({ update_id: updateId++, callback_query: { id: String(updateId), chat_instance: '1', data, from: { id, is_bot: false, first_name: 'x' }, message: { message_id: 5, date: 0, chat: chatOf(id, chat), text: 'menu' } } });
    for (const call of calls) if (call.parse_mode === 'HTML') assertTelegramHtml(call.text);
    return calls.map((c) => c.text || '').join('\n');
  };

  await t.test('a pasted key or /geminikey KEY is enough; the message is deleted and never echoed', async () => {
    await reset();
    const pasted = 'AIzaSyPastedKey_0123456789abcdefghij';
    for (const text of [pasted, `/geminikey ${KEY('mine')}`]) {
      const reply = await say(500001, text);
      assert.ok(calls.some((c) => c.method === 'deleteMessage'));
      assert.ok(!reply.includes(text.split(' ').at(-1)));
      assert.ok(!calls.some((c) => c.reply_markup), 'no sharing question');
    }
    const rows = await q('SELECT id,owner_type,project_ref,is_shared,encrypted_secret FROM api_credentials ORDER BY id');
    assert.equal(rows.length, 2);
    for (const row of rows) {
      assert.deepEqual([row.owner_type, row.project_ref, row.is_shared], ['user', null, false]);
      assert.ok(row.encrypted_secret.startsWith('v1.') && !row.encrypted_secret.includes('AIza'));
    }
    assert.equal((await q("SELECT count(*)::int AS n FROM jobs WHERE payload::text LIKE '%AIza%'"))[0].n, 0, 'a pasted key never reaches the AI queue');
    await press(500002, `key:del:${rows[0].id}`);
    await say(500001, '/shareapi on');
    assert.equal((await q('SELECT count(*)::int AS n FROM api_credentials WHERE is_shared'))[0].n, 2);
    await press(500001, `key:del:${rows[0].id}`);
    assert.equal((await q('SELECT count(*)::int AS n FROM api_credentials'))[0].n, 1);
  });

  await t.test("the owner's key joins the system pool without a project ID", async () => {
    await reset();
    await say(Number(OWNER), `/geminikey ${KEY('owner')}`);
    assert.ok(calls.some((c) => c.method === 'deleteMessage'));
    assert.match(await say(Number(OWNER), '/geminikey list'), /active/);
    const [row] = await q('SELECT owner_type,project_ref FROM api_credentials');
    assert.deepEqual(row, { owner_type: 'system', project_ref: null });
  });

  await t.test('/setapi rejects malformed and provider-refused keys', async () => {
    await reset();
    await say(500001, '/setapi short');
    verdict = 'invalid';
    await say(500001, `/setapi ${KEY('bad')}`);
    verdict = 'valid';
    assert.equal((await q('SELECT count(*)::int AS n FROM api_credentials'))[0].n, 0);
  });

  await t.test('/unlimited is platform-owner only; removed commands do nothing', async () => {
    await reset();
    const groupChat = { id: -100700, type: 'supergroup', title: 'g' };
    memberStatus = 'administrator';
    await say(600001, '/unlimited 600001 on');
    await say(600001, '/unlimited 600001 on', groupChat);
    await say(Number(OWNER), '/unlimited 600001 on', groupChat);
    await say(600001, '/sharedpool on');
    memberStatus = 'member';
    assert.equal((await q('SELECT count(*)::int AS n FROM user_quota_exemptions'))[0].n, 0);
    assert.equal((await q('SELECT count(*)::int AS n FROM feature_flags WHERE enabled'))[0].n, 0);
    await say(Number(OWNER), '/unlimited 600001 on');
    assert.match(await say(Number(OWNER), '/unlimited list'), /600001/);
    for (const command of ['/ads off', '/privacy']) { await say(600001, command); assert.deepEqual(calls, []); }
    assert.equal((await q('SELECT ads_opt_out FROM users WHERE telegram_id=600001'))[0].ads_opt_out, false);
  });


  await t.test('owner token caps persist independently for private and group requests', async () => {
    await pool.query("DELETE FROM global_settings WHERE key='ai_token_caps'");
    assert.deepEqual(await getAiTokenCaps(), { private: 512, group: 400 });
    await setAiTokenCap('private', 1024);
    await setAiTokenCap('group', 640);
    assert.deepEqual(await getAiTokenCaps(), { private: 1024, group: 640 });
    await assert.rejects(setAiTokenCap('group', 2049), /۳۲ تا ۲۰۴۸/);
  });

  await t.test('private facts survive the Telegram handler, database, memory command and later prompt without group leakage', async () => {
    const { buildConversationMessages } = await import('../src/memory/context.js');
    const { listMemories } = await import('../src/memory/repository.js');
    const userId = 700090;
    const privateChat = chatOf(userId);
    assert.match(await say(userId, 'من تریدرم'), /حافظه خصوصی/);
    assert.ok((await listMemories(privateChat, userId)).some(row => row.content === 'من تریدرم'));
    assert.match(await say(userId, '/memory'), /من تریدرم/);
    const later = await buildConversationMessages({ chat: privateChat, userId, userText: 'شغلم چیه؟', personality: 'Alfredo' });
    assert.ok(later.some(message => message.role === 'system' && message.content.includes('من تریدرم')));
    const group = await buildConversationMessages({ chat: { id: -100700090, type: 'supergroup' }, userId, userText: 'سلام', personality: 'Alfredo' });
    assert.ok(group.every(message => !message.content.includes('من تریدرم')));
    assert.equal((await listMemories(chatOf(700091), 700091)).some(row => row.content === 'من تریدرم'), false);
  });

  await t.test('model-proposed memories persist only for the current private user', async () => {
    const { saveLearnedMemories, listMemories } = await import('../src/memory/repository.js');
    const chat = { type: 'private', id: 700093 };
    const userText = 'من مترجمم و دارم روی یک کتاب کار می‌کنم';
    const updates = [
      { category: 'context', evidence: 'من مترجمم' },
      { category: 'project', evidence: 'دارم روی یک کتاب کار می‌کنم' }
    ];
    assert.equal(await saveLearnedMemories({ chat, userId: 700093, userText, updates }), 2);
    assert.equal(await saveLearnedMemories({ chat, userId: 700093, userText, updates }), 0);
    assert.equal(await saveLearnedMemories({ chat: { type: 'supergroup', id: -100700093 }, userId: 700093, userText, updates }), 0);
    assert.equal((await listMemories(chat, 700093)).length, 2);
    assert.equal((await listMemories({ type: 'supergroup', id: -100700093 }, 700093)).length, 0);
  });

  await t.test('failed automatic memory saves never confirm or expose message contents in diagnostics', async (t) => {
    const { extractExplicitPrivateMemory } = await import('../src/memory/extractor.js');
    const errors = t.mock.method(console, 'error', () => {});
    await pool.query(`CREATE FUNCTION reject_test_memory() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'test failure'; END; $$;
      CREATE TRIGGER reject_test_memory BEFORE INSERT ON memories
      FOR EACH ROW EXECUTE FUNCTION reject_test_memory()`);
    try {
      const result = await extractExplicitPrivateMemory({ chat: chatOf(700092), userId: 700092, text: 'من تریدرم' });
      assert.equal(result, null);
      assert.equal(errors.mock.callCount(), 1);
      assert.deepEqual(errors.mock.calls[0].arguments, ['[memory] automatic private save failed', 'P0001']);
    } finally {
      await pool.query('DROP TRIGGER reject_test_memory ON memories; DROP FUNCTION reject_test_memory()');
    }
  });

  await t.test('menus, owner panel and group admin controls render', async () => {
    await reset();
    for (const command of ['/start', '/help', '/settings', '/usage', '/memory', '/geminikey', '/mykeys']) assert.ok(await say(700001, command), command);
    for (const data of ['user:start', 'user:settings', 'user:tone_menu', 'user:apikey_help', 'user:usage', 'user:memory', 'user:forget', 'user:help']) await press(700001, data);
    for (const id of ['dashboard', 'usage', 'keys', 'shared', 'subscriptions', 'quotas', 'users', 'unlimited', 'ads', 'broadcast', 'channel', 'settings', 'tokencap:menu']) assert.ok(await press(Number(OWNER), `owner:${id}`), id);
    const groupChat = { id: -100600, type: 'supergroup', title: 'g' };
    memberStatus = 'administrator';
    await say(700001, '/bind', groupChat);
    assert.match(await say(700001, '/groupsettings', groupChat), /تنظیمات گروه/);
    await press(700001, 'group:ads_toggle', groupChat);
    assert.equal((await q('SELECT ads_enabled FROM group_settings WHERE chat_id=-100600'))[0].ads_enabled, true, 'group ads are no longer a group setting');
    await press(700001, 'group:mention_toggle', groupChat);
    assert.equal((await q('SELECT mention_enabled FROM group_settings WHERE chat_id=-100600'))[0].mention_enabled, false);
    await press(700002, 'group:mention_toggle', groupChat);
    assert.equal((await q('SELECT mention_enabled FROM group_settings WHERE chat_id=-100600'))[0].mention_enabled, false, 'non-owner cannot change group settings');
    memberStatus = 'member';
    await press(700002, 'group:ai_toggle', groupChat);
    assert.equal((await q('SELECT ai_enabled FROM group_settings WHERE chat_id=-100600'))[0].ai_enabled, true);
  });
});
