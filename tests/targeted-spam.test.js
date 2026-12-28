import test from 'node:test';
import assert from 'node:assert/strict';
import { isTargetedInsult, advanceTargetedState } from '../src/bot/targeted-spam-policy.js';

test('ordinary profanity, criticism and friendly banter do not count as targeted insults', () => {
  for (const text of ['لعنتی چه باحال بود', 'این جواب اشتباهه', 'این کد احمقانه است', 'مرسی رفیق', 'گفت «تو احمقی»']) {
    assert.equal(isTargetedInsult(text, { privateChat: true }), false, text);
  }
  assert.equal(isTargetedInsult('تو احمقی'), false);
  assert.equal(isTargetedInsult('تو احمقی', { addressedToBot: true }), true);
  assert.equal(isTargetedInsult('احمق', { replyToBot: true }), true);
});

test('repeated targeted insults warn once, then mute for increasing durations', () => {
  let state;
  let time = Date.parse('2026-12-28T10:00:00Z');
  const step = (targeted = true) => {
    const result = advanceTargetedState(state, targeted, new Date(time));
    if (result.state) state = result.state;
    time += 1000;
    return result;
  };
  for (const minutes of [2, 5, 10]) {
    assert.equal(step().action, 'allow');
    assert.equal(step().action, 'allow');
    assert.equal(step().action, 'warn');
    assert.equal(step().action, 'allow');
    const muted = step();
    assert.equal(muted.action, 'mute');
    assert.equal(muted.minutes, minutes);
    assert.equal(step(false).action, 'silent');
    assert.equal(step().action, 'silent');
    time = new Date(state.muted_until).getTime() + 1;
    assert.equal(step(false).action, 'allow');
  }
});

test('isolated incidents and expired windows do not escalate', () => {
  const start = new Date('2026-12-28T10:00:00Z');
  const first = advanceTargetedState(null, true, start);
  const later = advanceTargetedState(first.state, true, new Date(+start + 61_000));
  assert.equal(later.action, 'allow');
  assert.equal(later.state.targeted_count, 1);
  assert.equal(advanceTargetedState(later.state, false, new Date(+start + 62_000)).action, 'allow');
});
