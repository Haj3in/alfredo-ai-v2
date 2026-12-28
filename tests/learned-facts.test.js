import test from 'node:test';
import assert from 'node:assert/strict';
import { groundedMemoryUpdates, memoryLearningInstruction, parseLearnedReply } from '../src/memory/learned-facts.js';

test('structured replies keep only the visible response and at most two proposals', () => {
  const parsed = parseLearnedReply(JSON.stringify({ reply: 'چه جالب!', memory_updates: [1, 2, 3] }));
  assert.deepEqual(parsed, { answer: 'چه جالب!', updates: [1, 2] });
  assert.equal(parseLearnedReply('پاسخ معمولی').answer, 'پاسخ معمولی');
  assert.equal(parseLearnedReply('{"reply":').answer, '');
  assert.match(memoryLearningInstruction(), /evidence/);
});

test('only evidenced non-sensitive facts in the current message are accepted', () => {
  const updates = [
    { category: 'context', evidence: 'من مترجمم' },
    { category: 'project', evidence: 'دارم روی یک کتاب کار می‌کنم' }
  ];
  assert.deepEqual(groundedMemoryUpdates(updates, 'من مترجمم و دارم روی یک کتاب کار می‌کنم'), [
    { category: 'context', content: 'من مترجمم' },
    { category: 'project', content: 'دارم روی یک کتاب کار می‌کنم' }
  ]);
  assert.deepEqual(groundedMemoryUpdates(updates, 'سلام خوبی؟'), []);
  assert.deepEqual(groundedMemoryUpdates(updates, 'من مترجمم، رمز عبورم 1234 است'), []);
  assert.deepEqual(groundedMemoryUpdates([{ category: 'group_fact', evidence: 'من مترجمم' }], 'من مترجمم'), []);
});

test('normalization handles Persian spelling and duplicate proposals', () => {
  const update = { category: 'interest', evidence: 'من عاشق موسیقی‌ام' };
  assert.equal(groundedMemoryUpdates([update, update], 'من عاشق موسيقي ام').length, 1);
});
