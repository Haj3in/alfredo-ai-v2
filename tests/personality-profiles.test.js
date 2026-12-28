import test from 'node:test';
import assert from 'node:assert/strict';
import { TONE_PROFILES, buildPersonalityPrompt, normalizeToneProfile } from '../src/personality/profiles.js';

const expected = {
  polite: [0, 1, 0, 1, 1],
  casual: [2, 2, 1, 2, 2],
  playful: [3, 4, 2, 4, 4],
  rude: [4, 5, 4, 5, 5],
  unfiltered: [5, 5, 5, 5, 5]
};
const dimensions = ['profanity', 'slang', 'sexual', 'roast', 'sass'];

test('all source profiles retain their five independent levels and descriptions', () => {
  assert.deepEqual(Object.keys(TONE_PROFILES), Object.keys(expected));
  for (const [name, levels] of Object.entries(expected)) {
    const profile = TONE_PROFILES[name];
    assert.deepEqual(dimensions.map(key => profile.levels[key]), levels, name);
    for (const key of ['label', 'short', 'frequency', 'instruction']) {
      assert.ok(profile[key]?.length, name + ': ' + key);
    }
  }
});

test('selected profile instructions and all five levels enter the model prompt', () => {
  for (const [name, levels] of Object.entries(expected)) {
    const profile = TONE_PROFILES[name];
    const prompt = buildPersonalityPrompt({ profile: name });
    for (const value of [profile.label, profile.short, profile.instruction, profile.frequency]) {
      assert.ok(prompt.includes(value), name);
    }
    const [profanity, slang, sexual, roast, sass] = levels;
    assert.ok(prompt.includes(`فحاشی ${profanity}، اصطلاحات عامیانه ${slang}، شوخی جنسی/دوپهلو ${sexual}، کل‌کل و تیکه ${roast}، پررویی ${sass}`), name);
  }
  assert.equal(normalizeToneProfile('unknown'), 'unfiltered');
});

test('every profile includes adaptive guidance for different kinds of requests', () => {
  for (const profile of Object.keys(expected)) {
    const prompt = buildPersonalityPrompt({ profile });
    for (const guidance of ['سلام و احوال‌پرسی', 'شوخی و کل‌کل', 'سؤال ساده', 'برای آموزش', 'برای پژوهش', 'پاسخ فنی', 'تحلیل پیچیده', 'گفت‌وگوی احساسی']) {
      assert.ok(prompt.includes(guidance), profile + ': ' + guidance);
    }
  }
});
