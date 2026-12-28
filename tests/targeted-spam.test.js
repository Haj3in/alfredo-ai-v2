import test from 'node:test';
import assert from 'node:assert/strict';
import { isTargetedInsult, isArgumentBait, advanceTargetedState, advanceRepeatWindow, repeatFingerprintText } from '../src/bot/targeted-spam-policy.js';

test('ordinary profanity, criticism and friendly banter do not count as targeted insults', () => {
  for (const text of ['لعنتی چه باحال بود', 'این جواب اشتباهه', 'این کد احمقانه است', 'مرسی رفیق', 'گفت «تو احمقی»']) {
    assert.equal(isTargetedInsult(text, { privateChat: true }), false, text);
  }
  assert.equal(isTargetedInsult('تو احمقی'), false);
  assert.equal(isTargetedInsult('تو احمقی', { addressedToBot: true }), true);
  assert.equal(isTargetedInsult('احمق', { replyToBot: true }), true);
});

test('repeated targeted insults produce one quip and increasing cooldowns', () => {
  let state;
  let time = Date.parse('2026-12-28T10:00:00Z');
  const step = (targeted = true) => {
    const result = advanceTargetedState(state, targeted, new Date(time));
    if (result.state) state = result.state;
    time += 1000;
    return result;
  };
  for (const minutes of [2, 5, 10]) {
    for (let count = 0; count < 6; count++) assert.equal(step().action, 'allow');
    const muted = step();
    assert.equal(muted.action, 'mute');
    assert.equal(muted.minutes, minutes);
    assert.equal(step(false).action, 'silent');
    assert.equal(step().action, 'silent');
    time = new Date(state.muted_until).getTime() + 1;
    assert.equal(step(false).action, 'allow');
  }
});

test('argument bait is narrow and repeated messages expire after thirty seconds', () => {
  assert.equal(isArgumentBait('حرف حرف منه!'), true);
  assert.equal(isArgumentBait('همینه که گفتم'), true);
  for (const text of ['با این نتیجه موافق نیستم', 'چرا این جواب اشتباهه؟', 'همینه که گفتم؟']) {
    assert.equal(isArgumentBait(text), false, text);
  }
  assert.equal(repeatFingerprintText('چرا این جواب اشتباهه؟'), null);
  const start = new Date('2026-12-28T10:00:00Z');
  let state = advanceRepeatWindow(null, 'hash', start);
  state = advanceRepeatWindow(state, 'hash', new Date(+start + 1000));
  assert.equal(state.repeat_count, 2);
  assert.equal(advanceRepeatWindow(state, 'other', new Date(+start + 2000)).repeat_count, 1);
  assert.equal(advanceRepeatWindow(state, 'hash', new Date(+start + 30_000)).repeat_count, 1);
});

test('isolated incidents and expired windows do not escalate', () => {
  const start = new Date('2026-12-28T10:00:00Z');
  const first = advanceTargetedState(null, true, start);
  const later = advanceTargetedState(first.state, true, new Date(+start + 61_000));
  assert.equal(later.action, 'allow');
  assert.equal(later.state.targeted_count, 1);
  assert.equal(advanceTargetedState(later.state, false, new Date(+start + 62_000)).action, 'allow');
});
