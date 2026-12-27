import test from 'node:test';
import assert from 'node:assert/strict';
import { extractMemoryCandidate } from '../src/memory/extractor.js';

test('automatically captures common occupation statements', () => {
  for (const text of ['من تریدرم', 'من تریدر هستم', 'من دانشجوی حسابداری‌ام', 'شغلم طراحی گرافیکه']) {
    const memory = extractMemoryCandidate(text);
    assert.ok(memory, text);
    assert.equal(memory.category, 'context');
  }
});

test('automatically captures education, work, interests, and explicit remember requests', () => {
  assert.equal(extractMemoryCandidate('من حسابداری می‌خونم')?.category, 'context');
  assert.equal(extractMemoryCandidate('من توی فروشگاه کار می‌کنم')?.category, 'context');
  assert.equal(extractMemoryCandidate('من از بازی‌های داستانی خوشم میاد')?.category, 'interest');
  assert.equal(extractMemoryCandidate('یادت بمونه من تریدرم و حسابداری می‌خونم')?.category, 'context');
});

test('does not turn ordinary temporary chat into long-term memory', () => {
  assert.equal(extractMemoryCandidate('امروز خیلی خسته‌ام و حوصله ندارم'), null);
  assert.equal(extractMemoryCandidate('سلام خوبی؟'), null);
  assert.equal(extractMemoryCandidate('/memory'), null);
});
