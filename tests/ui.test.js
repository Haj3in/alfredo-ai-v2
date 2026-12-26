import test from 'node:test';
import assert from 'node:assert/strict';
import { startKeyboard, groupSettingsKeyboard, apiKeyboard, ownerKeyboard } from '../src/bot/keyboards.js';
import { PUBLIC_COMMANDS, OWNER_COMMANDS } from '../src/bot/commands.js';
import * as T from '../src/bot/texts.js';
import { assertTelegramHtml } from './helpers/telegram-html.js';

const callbacks = (keyboard) => keyboard.inline_keyboard.flat().map((b) => b.callback_data).filter(Boolean);

test('no privacy, ads or sharing button outside the owner panel', () => {
  const settings = { ai_enabled: true, auto_participation: false, memory_enabled: true, ads_enabled: true };
  for (const keyboard of [startKeyboard('bot'), startKeyboard('bot', { channelUrl: 'https://t.me/x', joined: false }), groupSettingsKeyboard(settings), apiKeyboard([{ id: 1 }])]) {
    assert.ok(!callbacks(keyboard).some((data) => /privacy|ads|share/.test(data)));
  }
});

test('command menus are short and free of removed commands', () => {
  const names = PUBLIC_COMMANDS.map((c) => c.command);
  assert.deepEqual(names, ['start', 'geminikey', 'usage', 'help']);
  assert.ok(OWNER_COMMANDS.some((c) => c.command === 'unlimited'));
});

test('owner panel exposes every required section', () => {
  for (const id of ['keys', 'shared', 'quotas', 'users', 'unlimited', 'ads', 'broadcast', 'subscriptions']) {
    assert.ok(callbacks(ownerKeyboard()).includes(`owner:${id}`), id);
  }
});

test('static and dynamic texts are valid Telegram HTML with hostile input', () => {
  const hostile = '<b>&"</i><script>';
  const samples = [
    T.startText({ name: hostile, needsChannel: false }), T.startText({ name: hostile, needsChannel: true }),
    T.HELP, T.API_HELP, T.QUOTA_EXCEEDED, T.AI_UNAVAILABLE,
    ...Object.values(T.OWNER_GUIDES),
    T.keySaved({ id: 1, verified: false }), T.sharingChanged(true), T.sharingChanged(false),
    T.keysScreen([{ id: 1, status: hostile, is_shared: true }]),
    T.groupSettingsText({ toneLabel: hostile }),
    T.memoryMessage([{ id: 1, content: hostile }]),
    T.memoryMessage(Array.from({ length: 30 }, (_, id) => ({ id, content: '&'.repeat(500) }))),
    T.usageText({ account: 'subscription', subscription: { plan_name: hostile, expires_at: new Date() }, rows: [] })
  ];
  for (const sample of samples) {
    assertTelegramHtml(sample);
    assert.ok(sample.length <= 4096);
  }
});

test('exempt accounts see personal unlimited instead of a number', () => {
  const text = T.usageText({ account: 'exempt', subscription: null, rows: [{ scope: 'user', used: 4, reserved: 0, limit: 0, tokens: 0, tokenLimit: 0, perMinute: 0, exempt: true }] });
  assert.match(text, /نامحدود شخصی/);
});
