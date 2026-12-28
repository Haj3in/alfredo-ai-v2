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

test('automatic mutes can be disabled while one warning is emitted per targeted window', () => {
  let state;
  const start = Date.parse('2026-12-28T11:00:00Z');
  for (let count = 0; count < 6; count++) {
    const result = advanceTargetedState(state, true, new Date(start + count * 1000), {
      autoMuteEnabled: false,
      warningsEnabled: true
    });
    assert.equal(result.action, 'allow');
    state = result.state;
  }
  const warning = advanceTargetedState(state, true, new Date(start + 6000), {
    autoMuteEnabled: false,
    warningsEnabled: true
  });
  assert.equal(warning.action, 'warn');
  assert.equal(warning.state.warned, true);
  const afterWarning = advanceTargetedState(warning.state, true, new Date(start + 7000), {
    autoMuteEnabled: false,
    warningsEnabled: true
  });
  assert.equal(afterWarning.action, 'allow');
});

test('turning off warnings and automatic mutes prevents both actions', () => {
  let state;
  const start = Date.parse('2026-12-28T12:00:00Z');
  for (let count = 0; count < 7; count++) {
    const result = advanceTargetedState(state, true, new Date(start + count * 1000), {
      autoMuteEnabled: false,
      warningsEnabled: false
    });
    assert.equal(result.action, 'allow');
    state = result.state;
  }
  const result = advanceTargetedState(state, true, new Date(start + 8000), {
    autoMuteEnabled: false,
    warningsEnabled: false
  });
  assert.equal(result.action, 'allow');
  assert.equal(result.state.muted_until, null);
});

test('disabling automatic mutes also bypasses an already stored mute window', () => {
  const start = Date.parse('2026-12-28T13:00:00Z');
  const previous = {
    window_started_at: new Date(start),
    targeted_count: 2,
    warned: false,
    mute_level: 1,
    last_mute_at: new Date(start - 1000),
    muted_until: new Date(start + 120_000)
  };
  const result = advanceTargetedState(previous, true, new Date(start + 1000), {
    autoMuteEnabled: false,
    warningsEnabled: false
  });
  assert.equal(result.action, 'allow');
  assert.equal(result.state.muted_until, null);
});
