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
    assert.equal((await q('SELECT count(*)::int AS n FROM schema_migrations'))[0].n, 9);
    assert.equal((await q("SELECT count(*)::int AS n FROM required_channels WHERE chat_id='@legacy_channel'"))[0].n, 1);
    await pool.query("DELETE FROM required_channels WHERE chat_id='@legacy_channel'");
    await pool.query("UPDATE global_settings SET value=jsonb_build_object('enabled',false,'channel_id','@legacy_channel','channel_url','https://t.me/legacy_channel') WHERE key='channel_gate'");
    const off = await q('SELECT name FROM feature_flags WHERE enabled=false ORDER BY name');
    assert.deepEqual(off.map((r) => r.name), ['moderation_system_enabled', 'shared_api_pool_enabled', 'subscription_sales_enabled']);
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

  // ---- Private Mode ----
  const privateMode = await import('../src/private-mode/service.js');
  const { processAiReply } = await import('../src/queue/worker.js');
  const TRUSTED = 800001;
  const PUBLIC = 800002;
  const actorId = OWNER;
  const workerBot = { api: { sendMessage: async (chatId, text) => { calls.push({ method: 'sendMessage', chat_id: chatId, text }); return {}; } } };
  const groupChat = { id: -100800, type: 'supergroup', title: 'g' };

  const privateFixture = async () => {
    await reset();
    await pool.query('TRUNCATE jobs, conversations, conversation_summaries, memories, private_mode_users, private_mode_settings, targeted_conversation_mutes');
    await pool.query('UPDATE private_mode_state SET enabled=false');
    for (const id of [Number(OWNER), TRUSTED, PUBLIC]) await user(id);
    await addKey('system', 'platform', 'system', 'system-project');
    memberStatus = 'member';
  };
  const allow = async () => {
    await privateMode.setPrivateMode({ actorId, enabled: true });
    await privateMode.addPrivateUser({ actorId, userId: TRUSTED });
  };
  // Sends a message through the real handlers and takes the job it queued.
  const queued = async (id, text, chat) => {
    await pool.query('TRUNCATE jobs, targeted_conversation_mutes');
    await say(id, text, chat);
    const [job] = await q('SELECT payload FROM jobs ORDER BY id DESC LIMIT 1');
    await pool.query('TRUNCATE jobs');
    return job?.payload;
  };
  // Runs one job against a fake Gemini; returns the prompts it received and what was sent.
  const work = async (t, payload, { answer = 'ANSWER', status = 200, during } = {}) => {
    const prompts = [];
    const fake = t.mock.method(globalThis, 'fetch', async (_url, options) => {
      prompts.push(String(options.body));
      await during?.();
      const body = status === 200
        ? { candidates: [{ content: { parts: [{ text: answer }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } }
        : { error: { message: `rejected: ${payload.messageText}` } };
      return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    });
    calls.length = 0;
    try { await processAiReply(workerBot, payload); } finally { fake.mock.restore(); }
    return { prompts, sent: calls.filter((c) => c.method === 'sendMessage').map((c) => c.text) };
  };
  const count = async (sql) => (await q(`SELECT count(*)::int AS n FROM ${sql}`))[0].n;

  await t.test('private mode is off by default and only the owner manages it, in private chat', async () => {
    await privateFixture();
    assert.equal((await privateMode.getPrivateModeStatus({ actorId })).enabled, false);
    for (const attempt of [
      () => privateMode.setPrivateMode({ actorId: TRUSTED, enabled: true }),
      () => privateMode.addPrivateUser({ actorId: TRUSTED, userId: TRUSTED }),
      () => privateMode.setPrivateUserEnabled({ actorId: TRUSTED, userId: TRUSTED, enabled: true }),
      () => privateMode.removePrivateUser({ actorId: TRUSTED, userId: TRUSTED }),
      () => privateMode.listPrivateUsers({ actorId: TRUSTED }),
      () => privateMode.getPrivateModeStatus({ actorId: TRUSTED })
    ]) await assert.rejects(attempt(), { code: 'FORBIDDEN' });

    const commands = ['/privatemode on', `/privateadd ${TRUSTED}`, `/privateuser ${TRUSTED} on`, `/privateremove ${TRUSTED}`, '/privateusers', '/privatemode status'];
    memberStatus = 'administrator';
    for (const command of commands) {
      assert.equal(await say(TRUSTED, command), '', `non-owner: ${command}`);
      assert.equal(await say(TRUSTED, command, groupChat), '', `group: ${command}`);
      assert.equal(await say(Number(OWNER), command, groupChat), '', `owner in group: ${command}`);
    }
    assert.equal(await count('private_mode_users'), 0);
    assert.equal(await count('private_mode_state WHERE enabled'), 0);

    assert.match(await say(Number(OWNER), '/privatemode on'), /روشن/);
    await say(Number(OWNER), `/privateadd ${TRUSTED}`);
    assert.match(await say(Number(OWNER), '/privateusers'), /800001.*فعال/);
    await say(Number(OWNER), `/privateuser ${TRUSTED} off`);
    assert.equal(await privateMode.getPrivateAccess(TRUSTED), null);
    await say(Number(OWNER), `/privateuser ${TRUSTED} on`);
    assert.ok(await privateMode.getPrivateAccess(TRUSTED));
    await say(Number(OWNER), `/privateremove ${TRUSTED}`);
    assert.equal(await count('private_mode_users'), 0);
    assert.match(await say(Number(OWNER), '/privateuser 999999 on'), /فهرست نیست/);
    await say(Number(OWNER), '/privateadd nonsense');
    assert.equal(await count('private_mode_users'), 0);
    assert.match(await say(Number(OWNER), '/privatemode off'), /خاموش/);
  });

  await t.test('only authorized users in their own private chat are routed to the private profile', async () => {
    await privateFixture();
    await privateMode.addPrivateUser({ actorId, userId: TRUSTED });
    for (const id of [TRUSTED, Number(OWNER)]) assert.equal((await queued(id, 'salam')).profile, undefined, 'switch off');
    await allow();
    for (const id of [TRUSTED, Number(OWNER)]) assert.equal((await queued(id, 'salam')).profile, 'private');
    const publicJob = await queued(PUBLIC, 'salam');
    assert.deepEqual([publicJob.profile, publicJob.grant], [undefined, undefined]);
    memberStatus = 'administrator';
    await say(TRUSTED, '/bind', groupChat);
    const groupJob = await queued(TRUSTED, 'Alfredo salam chetori?', groupChat);
    assert.equal(groupJob.chatType, 'group');
    assert.equal(groupJob.profile, undefined);
    assert.equal(await privateMode.getPrivateChatAccess(groupChat, TRUSTED), null);
  });

  await t.test('revoke or switch-off after enqueue stops the job; a re-grant does not revive it', async (t) => {
    const revocations = {
      off: () => privateMode.setPrivateMode({ actorId, enabled: false }),
      disabled: () => privateMode.setPrivateUserEnabled({ actorId, userId: TRUSTED, enabled: false }),
      removed: () => privateMode.removePrivateUser({ actorId, userId: TRUSTED })
    };
    for (const [name, revoke] of Object.entries(revocations)) {
      await privateFixture();
      await allow();
      const payload = await queued(TRUSTED, 'soal');
      await revoke();
      const blocked = await work(t, payload);
      assert.deepEqual([blocked.prompts, blocked.sent], [[], []], name);
      await allow();
      const stale = await work(t, payload);
      assert.deepEqual([stale.prompts, stale.sent], [[], []], `${name} then re-granted`);
      assert.equal(await count('quota_reservations'), 0);
      assert.equal(await count('conversations'), 0, 'no public fallback');
    }
    // Repeating "on" or "add" is not a new grant, so queued work survives it.
    await privateFixture();
    await allow();
    const payload = await queued(TRUSTED, 'soal');
    await allow();
    assert.deepEqual((await work(t, payload)).sent, ['ANSWER']);
    // Another chat's job cannot borrow the grant.
    assert.deepEqual((await work(t, { ...payload, chatType: 'group' })).prompts, []);
    assert.deepEqual((await work(t, { ...payload, chatId: String(PUBLIC) })).prompts, []);
  });

  await t.test('access revoked during a provider call suppresses the answer and further attempts', async (t) => {
    await privateFixture();
    await allow();
    await addKey('system', 'platform', 'second', 'second-project');
    const revoke = () => privateMode.setPrivateMode({ actorId, enabled: false });
    const payload = await queued(TRUSTED, 'soal');
    const late = await work(t, payload, { during: revoke });
    assert.deepEqual([late.prompts.length, late.sent], [1, []]);
    assert.equal(await count('conversations'), 0);
    assert.equal(await count("quota_reservations WHERE status='released'"), 1);
    await allow();
    const failing = await work(t, await queued(TRUSTED, 'soal'), { status: 500, during: revoke });
    assert.deepEqual([failing.prompts.length, failing.sent], [1, []], 'no second key is tried');
  });

  await t.test('private and public memory, history, settings, shared keys and quotas stay separate', async (t) => {
    await privateFixture();
    await user(800003);
    await addKey('user', 800003, 'donor');
    await shared.setKeySharing({ userId: 800003, shared: true });
    await flag('shared_api_pool_enabled', true);
    await pool.query("UPDATE user_settings SET tone_profile='polite', tone_intensity=1 WHERE user_id=$1", [TRUSTED]);

    const before = await queued(TRUSTED, 'PUBLICSECRET');
    await work(t, before, { answer: 'public-answer' });
    await say(TRUSTED, '/remember PUBLICMEMO');

    await allow();
    const privateGrant = await privateMode.getPrivateChatAccess({ type: 'private', id: TRUSTED }, TRUSTED);
    const { getMemoryContext, listMemories } = await import('../src/memory/repository.js');
    await assert.rejects(() => getMemoryContext({ type: 'private', id: TRUSTED }, TRUSTED, 'private', null), { code: 'PRIVATE_ACCESS_REVOKED' });
    await assert.rejects(() => listMemories({ type: 'private', id: TRUSTED }, TRUSTED, 'private', null), { code: 'PRIVATE_ACCESS_REVOKED' });
    assert.equal((await getMemoryContext({ type: 'private', id: TRUSTED }, TRUSTED, 'private', privateGrant)).privateMemoryOnly, true);
    await say(TRUSTED, '/remember PRIVATEMEMO');
    await queued(TRUSTED, 'من تریدرم');
    assert.deepEqual(await q("SELECT scope_type FROM memories WHERE content='من تریدرم'"), [{ scope_type: 'private_mode' }], 'automatic capture');
    assert.doesNotMatch(await say(TRUSTED, '/memory'), /PUBLICMEMO/);
    const inPrivate = await work(t, await queued(TRUSTED, 'PRIVATESECRET'), { answer: 'private-answer' });
    assert.doesNotMatch(inPrivate.prompts[0], /PUBLIC(SECRET|MEMO)|public-answer/);
    assert.match(inPrivate.prompts[0], /PRIVATEMEMO/);
    const { buildPersonalityPrompt } = await import('../src/personality/profiles.js');
    const system = (profile, intensity) => JSON.stringify(buildPersonalityPrompt({ profile, intensity, displayName: 'Alfredo' })).slice(1, -1);
    assert.ok(inPrivate.prompts[0].includes(system('unfiltered', 5)), 'public tone settings are not applied');
    await press(TRUSTED, 'user:tone:casual');
    assert.equal((await q('SELECT tone_profile FROM user_settings WHERE user_id=$1', [TRUSTED]))[0].tone_profile, 'polite');
    assert.ok((await work(t, await queued(TRUSTED, 'tone'))).prompts[0].includes(system('casual', 5)));
    const second = await work(t, await queued(TRUSTED, 'again'));
    assert.match(second.prompts[0], /PRIVATESECRET/, 'private history is kept in its own scope');

    const buckets = await q('SELECT scope_type,requests_used FROM quota_buckets WHERE scope_id=$1 ORDER BY scope_type', [String(TRUSTED)]);
    assert.deepEqual(buckets, [{ scope_type: 'private_user', requests_used: 3 }, { scope_type: 'user', requests_used: 1 }]);
    await pool.query("UPDATE quota_policies SET daily_requests=3 WHERE scope_type='private_user' AND scope_id=$1", [String(TRUSTED)]);
    const limited = await work(t, await queued(TRUSTED, 'third'));
    assert.equal(limited.prompts.length, 0);

    // A failing system key must not spill private content onto another user's shared key.
    await pool.query("UPDATE quota_policies SET daily_requests=50 WHERE scope_type='private_user'");
    const failed = await work(t, await queued(TRUSTED, 'fourth'), { status: 500 });
    assert.equal(failed.prompts.length, 1);
    assert.equal(await count("ai_usage WHERE key_source='shared'"), 0);

    await privateMode.setPrivateMode({ actorId, enabled: false });
    assert.match(await say(TRUSTED, '/memory'), /PUBLICMEMO/);
    assert.doesNotMatch(await say(TRUSTED, '/memory'), /PRIVATEMEMO/);
    await pool.query("UPDATE api_credentials SET status='active', cooldown_until=NULL");
    const after = await work(t, await queued(TRUSTED, 'back'));
    assert.match(after.prompts[0], /PUBLICSECRET/);
    assert.doesNotMatch(after.prompts[0], /PRIVATE(SECRET|MEMO)|private-answer/);
    assert.ok(after.prompts[0].includes(system('polite', 1)));
    assert.equal(await count("memories WHERE scope_type='private_mode'"), 2, 'revoking keeps private data');

    await deleteUserData(TRUSTED);
    assert.equal(await count("conversations WHERE scope_id='800001'"), 0);
    assert.equal(await count("memories WHERE scope_id='800001'"), 0);
    assert.equal(await count("quota_buckets WHERE scope_id='800001'"), 0);
    assert.equal(await count('private_mode_users'), 0);
  });

  await t.test('private and public platform ceilings are independent and /usage follows the active profile', async (t) => {
    await privateFixture();
    await policy('global', 'platform', 1);
    await work(t, await queued(PUBLIC, 'one'));
    await allow();
    assert.deepEqual((await work(t, await queued(TRUSTED, 'two'))).sent, ['ANSWER'], 'a full public ceiling does not block private');
    const used = await q("SELECT scope_type,requests_used FROM quota_buckets WHERE scope_id='platform' ORDER BY scope_type");
    assert.deepEqual(used, [{ scope_type: 'global', requests_used: 1 }, { scope_type: 'private_global', requests_used: 1 }]);
    await say(Number(OWNER), '/quota private_global platform 1');
    assert.equal((await work(t, await queued(TRUSTED, 'three'))).prompts.length, 0);
    await policy('private_user', String(TRUSTED), 7);
    await policy('user', String(TRUSTED), 9);
    assert.match(await say(TRUSTED, '/usage'), /<b>1<\/b> از <b>7<\/b>/);
    await privateMode.setPrivateMode({ actorId, enabled: false });
    assert.match(await say(TRUSTED, '/usage'), /<b>0<\/b> از <b>9<\/b>/);
  });

  await t.test('private messages never reach a hosted provider', async (t) => {
    await privateFixture();
    await allow();
    await pool.query("UPDATE global_settings SET value=value || '{\"default_provider\":\"openrouter\"}'::jsonb WHERE key='ai'");
    t.after(() => pool.query("UPDATE global_settings SET value=value || '{\"default_provider\":\"gemini\"}'::jsonb WHERE key='ai'"));
    const failed = await work(t, await queued(TRUSTED, 'soal'), { status: 500 });
    assert.equal(failed.prompts.length, 1);
    assert.deepEqual(await q('SELECT DISTINCT provider FROM ai_usage'), [{ provider: 'gemini' }]);
  });

  await t.test('private jobs have their own type and run through the real queue', async (t) => {
    const { startQueueWorker } = await import('../src/queue/worker.js');
    await privateFixture();
    await allow();
    await say(TRUSTED, 'soal');
    const [job] = await q('SELECT job_type,user_scope_key FROM jobs');
    assert.deepEqual(job, { job_type: 'ai_reply_private', user_scope_key: `user:${TRUSTED}` });
    t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'QUEUED' }] } }] }), { status: 200 }));
    calls.length = 0;
    const stop = startQueueWorker(workerBot);
    let row;
    try {
      for (let i = 0; i < 100 && row?.status !== 'done'; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        [row] = await q('SELECT status,payload FROM jobs');
      }
    } finally { stop(); }
    assert.deepEqual(row, { status: 'done', payload: {} });
    assert.ok(calls.some((call) => call.text === 'QUEUED'));
    assert.equal(await count("conversations WHERE scope_type='private_mode'"), 2);
  });

  await t.test('a failed private request never logs or stores message content', async (t) => {
    await privateFixture();
    await allow();
    const logged = [];
    for (const method of ['log', 'info', 'warn', 'error']) t.mock.method(console, method, (...args) => logged.push(args));
    await work(t, await queued(TRUSTED, 'TOPSECRETTEXT'), { status: 400 });
    assert.ok(logged.length, 'the failure is still reported');
    const { inspect } = await import('node:util');
    assert.doesNotMatch(inspect(logged, { depth: 8 }), /TOPSECRETTEXT/);
  });

  // ---- revocation racing private writes ----
  const blockers = new Set();
  const block = async (sql) => {
    const client = await pool.connect();
    await client.query(`BEGIN; ${sql}`);
    const release = async () => { if (blockers.delete(release)) { await client.query('COMMIT'); client.release(); } };
    blockers.add(release);
    return release;
  };
  const until = async (sql) => {
    for (let i = 0; i < 200; i += 1) {
      if ((await q(sql))[0].n > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    // Let everything go, so one failure cannot hang the rest of the run.
    for (const release of [...blockers]) await release();
    throw new Error(`never happened: ${sql}`);
  };
  const writerIsWaiting = () => until("SELECT count(*)::int AS n FROM pg_locks WHERE locktype='advisory' AND classid=7007 AND mode='ShareLock' AND NOT granted");
  // Starts a revocation and freezes it before it commits: it owns the access lock,
  // while plain reads (every pre-write check) still see the old, allowed state.
  const freeze = async (revoke) => {
    const unblock = await block('LOCK TABLE private_mode_state, private_mode_users IN EXCLUSIVE MODE');
    const done = revoke();
    await until("SELECT count(*)::int AS n FROM pg_locks WHERE locktype='relation' AND NOT granted");
    return async () => { await unblock(); await done; };
  };
  const revocations = () => ({
    off: () => privateMode.setPrivateMode({ actorId, enabled: false }),
    disabled: () => privateMode.setPrivateUserEnabled({ actorId, userId: TRUSTED, enabled: false }),
    removed: () => privateMode.removePrivateUser({ actorId, userId: TRUSTED }),
    deleted: () => deleteUserData(TRUSTED)
  });
  const privateRows = async () => ({
    memories: await count("memories WHERE scope_type='private_mode'"),
    conversations: await count("conversations WHERE scope_type='private_mode'"),
    settings: await count('private_mode_settings')
  });
  const nothing = { memories: 0, conversations: 0, settings: 0 };
  const FACT = 'کتابی درباره نجوم می‌نویسم';
  const learnedAnswer = JSON.stringify({ reply: 'ok', memory_updates: [{ category: 'project', evidence: FACT }] });

  await t.test('a revocation committing between the access check and a private write wins', async (t) => {
    // Each path passes its access check, then reaches its write while the revocation is in flight.
    const paths = {
      'automatic capture': () => say(TRUSTED, 'من تریدرم'),
      '/remember': () => say(TRUSTED, '/remember PRIVATEMEMO'),
      tone: () => press(TRUSTED, 'user:tone:casual')
    };
    for (const [kind, revoke] of Object.entries(revocations())) {
      for (const [path, start] of Object.entries(paths)) {
        await privateFixture();
        await allow();
        const release = await freeze(revoke);
        const writing = start();
        await writerIsWaiting();
        await release();
        await writing;
        assert.deepEqual(await privateRows(), nothing, `${kind} / ${path}`);
        assert.equal(await count('memories'), 0, `${kind} / ${path}: no public fallback`);
      }

      for (const path of ['learned memory', 'history']) {
        await privateFixture();
        await allow();
        const payload = await queued(TRUSTED, `${FACT}. soal`);
        assert.deepEqual(await privateRows(), nothing);
        let release;
        const start = async () => { release = await freeze(revoke); };
        const bot = { api: { sendMessage: async () => { if (path === 'history') await start(); return {}; } } };
        const fake = t.mock.method(globalThis, 'fetch', async () => {
          if (path === 'learned memory') await start();
          return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: path === 'history' ? 'ok' : learnedAnswer }] } }] }), { status: 200 });
        });
        const running = processAiReply(bot, payload);
        // Deleting an account locks its quota reservation, so there the worker
        // already queues behind the deletion while settling quota.
        if (kind === 'deleted' && path === 'learned memory') {
          await until("SELECT count(*)::int AS n FROM pg_locks WHERE locktype='transactionid' AND NOT granted");
        } else await writerIsWaiting();
        await release();
        await running;
        fake.mock.restore();
        assert.deepEqual(await privateRows(), nothing, `${kind} / ${path}`);
        assert.equal(await count('conversations'), 0, `${kind} / ${path}: no public fallback`);
      }
    }
  });

  await t.test('a revocation waits for a private write already in progress and keeps its data', async () => {
    for (const [kind, revoke] of Object.entries(revocations())) {
      await privateFixture();
      await allow();
      // Holds the writer inside its transaction, after its access check.
      const unblock = await block('LOCK TABLE memories IN EXCLUSIVE MODE');
      const writing = say(TRUSTED, '/remember PRIVATEMEMO');
      await until("SELECT count(*)::int AS n FROM pg_locks WHERE relation='memories'::regclass AND NOT granted");
      let finished = false;
      const revoking = revoke().then(() => { finished = true; });
      await until("SELECT count(*)::int AS n FROM pg_locks WHERE locktype='advisory' AND classid=7007 AND mode='ExclusiveLock' AND NOT granted");
      assert.equal(finished, false, kind);
      await unblock();
      await Promise.all([writing, revoking]);
      // Revoking keeps what was written before it; deleting the account removes it too.
      assert.equal((await privateRows()).memories, kind === 'deleted' ? 0 : 1, kind);
    }
  });

  await t.test('forget and clearhistory revoked mid-command delete nothing', async () => {
    for (const command of ['/forget', '/clearhistory']) {
      await privateFixture();
      await allow();
      await say(TRUSTED, '/remember PRIVATEMEMO');
      await work(t, await queued(TRUSTED, 'soal'));
      const before = await privateRows();
      const release = await freeze(() => privateMode.setPrivateMode({ actorId, enabled: false }));
      const running = say(TRUSTED, command);
      await writerIsWaiting();
      await release();
      assert.match(await running, /انجام نشد/);
      assert.deepEqual(await privateRows(), before, command);
    }
  });

  await t.test('a job that was running across revoke and re-grant writes nothing', async (t) => {
    for (const [kind, revoke] of Object.entries(revocations())) {
      await privateFixture();
      await allow();
      const payload = await queued(TRUSTED, `${FACT}. soal`);
      const regrant = async () => { await revoke(); await user(TRUSTED); await allow(); };
      const late = await work(t, payload, { answer: learnedAnswer, during: regrant });
      assert.deepEqual(late.sent, [], kind);
      assert.deepEqual(await privateRows(), nothing, kind);
      await assert.rejects(privateMode.withPrivateGrant(TRUSTED, payload.grant, () => assert.fail('old grant ran')), { code: 'PRIVATE_ACCESS_REVOKED' });
    }
  });

  await t.test('the documented rollback removes 007 and it can be applied again', async () => {
    await privateFixture();
    await allow();
    await say(TRUSTED, '/remember PRIVATEMEMO');
    await pool.query(await readFile(new URL('../migrations/rollback/007_private_mode.down.sql', import.meta.url), 'utf8'));
    assert.equal(await count("memories WHERE scope_type='private_mode'"), 0);
    assert.equal(await count("schema_migrations WHERE name='007_private_mode.sql'"), 0);
    await migrate();
    assert.equal((await privateMode.getPrivateModeStatus({ actorId })).enabled, false);
  });
});
