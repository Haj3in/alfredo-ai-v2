import test from 'node:test';
import assert from 'node:assert/strict';
import { conversationScope } from '../src/memory/scopes.js';
import { PUBLIC_COMMANDS, GROUP_COMMANDS, OWNER_COMMANDS } from '../src/bot/commands.js';
import { HELP } from '../src/bot/texts.js';

test('the private profile has its own scope and exists only in private chats', () => {
  const chat = { type: 'private', id: 12345 };
  assert.deepEqual(conversationScope(chat, 12345), { type: 'private', id: '12345' });
  assert.deepEqual(conversationScope(chat, 12345, 'private'), { type: 'private_mode', id: '12345' });
  for (const type of ['group', 'supergroup', 'channel']) {
    assert.throws(() => conversationScope({ type, id: -1001 }, 12345, 'private'));
  }
});

test('private mode commands are listed for the owner only', () => {
  const isPrivateModeCommand = ({ command }) => command.startsWith('private');
  assert.equal(OWNER_COMMANDS.filter(isPrivateModeCommand).length, 5);
  assert.deepEqual([...PUBLIC_COMMANDS, ...GROUP_COMMANDS].filter(isPrivateModeCommand), []);
  assert.doesNotMatch(HELP, /private/i);
});
