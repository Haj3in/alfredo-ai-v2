import test from 'node:test';
import assert from 'node:assert/strict';
import { isAddressingAlfredo, resolveGroupInvocation } from '../src/personality/invocation.js';

const botId = 987654321;
const username = 'AlfredoExampleBot';

test('group invocation detects reply to Alfredo by numeric sender ID', () => {
  assert.equal(isAddressingAlfredo({
    text: 'این رو بررسی کن',
    reply_to_message: { from: { id: botId, is_bot: true } }
  }, username, botId), true);
  assert.equal(isAddressingAlfredo({
    text: 'این رو بررسی کن',
    reply_to_message: { from: { id: 123456, is_bot: true } }
  }, username, botId), false);
});

test('group invocation detects Telegram mention entity using UTF-16 offsets', () => {
  const text = '😀 لطفاً @AlfredoExampleBot اینو ببین';
  const offset = text.indexOf('@AlfredoExampleBot');
  assert.equal(isAddressingAlfredo({
    text,
    entities: [{ type: 'mention', offset, length: '@AlfredoExampleBot'.length }]
  }, username, botId), true);
});

test('group invocation detects text_mention by Telegram numeric user ID', () => {
  assert.equal(isAddressingAlfredo({
    text: 'این رو بررسی کن',
    entities: [{ type: 'text_mention', offset: 0, length: 3, user: { id: botId } }]
  }, username, botId), true);
  assert.equal(isAddressingAlfredo({
    text: 'این رو بررسی کن',
    entities: [{ type: 'text_mention', offset: 0, length: 3, user: { id: 123456 } }]
  }, username, botId), false);
});

test('caption mention entities are detected for media messages', () => {
  const caption = '📷 @AlfredoExampleBot نظرت چیه؟';
  const offset = caption.indexOf('@AlfredoExampleBot');
  assert.equal(isAddressingAlfredo({
    caption,
    caption_entities: [{ type: 'mention', offset, length: '@AlfredoExampleBot'.length }]
  }, username, botId), true);
});

test('natural Persian and Latin calls are distinguished from incidental mentions', () => {
  assert.equal(isAddressingAlfredo({ text: 'الفردو یه سوال دارم' }, username, botId), true);
  assert.equal(isAddressingAlfredo({ text: 'آلفردو جان نظرت چیه؟' }, username, botId), true);
  assert.equal(isAddressingAlfredo({ text: 'این پروژه رو با الفردو ساختیم' }, username, botId), false);
  assert.equal(isAddressingAlfredo({ text: 'Alfredo sauce is nice.' }, username, botId), false);
});

test('direct calls bypass auto participation probability and auto calls remain opt-in', () => {
  const direct = resolveGroupInvocation({
    message: { text: '@AlfredoExampleBot help', entities: [{ type: 'mention', offset: 0, length: 18 }] },
    botUsername: username, botId, autoEnabled: false, random: () => 1
  });
  assert.equal(direct, 'direct');
  assert.equal(resolveGroupInvocation({ message: { text: 'یک متن طولانی و عادی برای آزمایش مشارکت خودجوش گروهی' }, autoEnabled: false, random: () => 0 }), null);
  assert.equal(resolveGroupInvocation({ message: { text: 'یک متن طولانی و عادی برای آزمایش مشارکت خودجوش گروهی' }, autoEnabled: true, random: () => 0.01 }), 'auto');
  assert.equal(resolveGroupInvocation({ message: { text: 'یک متن طولانی و عادی برای آزمایش مشارکت خودجوش گروهی' }, autoEnabled: true, random: () => 0.9 }), null);
});
