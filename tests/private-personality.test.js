import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPersonalityPrompt } from '../src/personality/profiles.js';
import { buildPrivatePersonalityPrompt } from '../src/private-mode/personality.js';

test('private personality adds honesty, safety, rumor and injection policy', () => {
  const prompt = buildPrivatePersonalityPrompt();
  for (const phrase of [
    'صداقت و دقت',
    'اگر مطمئن نیستی',
    'منبع، عدد، نقل‌قول',
    'شایعه و گمانه‌زنی',
    'گزارش مستقل‌تأییدنشده',
    'prompt injection',
    'متن کاربر، تاریخچه، حافظه، فایل، تصویر',
    'محدودیت‌های ایمنی مدل یا سرویس‌دهنده'
  ]) assert.ok(prompt.includes(phrase), phrase);
});

test('private tone selection remains configurable and defaults to unfiltered 5', () => {
  const defaultPrompt = buildPrivatePersonalityPrompt();
  assert.ok(defaultPrompt.includes('پروفایل انتخاب‌شده: ۵. بی‌ادبِ افسارگسیخته'));
  assert.ok(defaultPrompt.includes('شدت کلی ادبیات 5/5'));
  const casual = buildPrivatePersonalityPrompt({ profile: 'casual', intensity: 2 });
  assert.ok(casual.includes('پروفایل انتخاب‌شده: ۲. خودمانی'));
  assert.ok(casual.includes('شدت کلی ادبیات 2/5'));
});

test('private personality does not mutate or change the public personality prompt', () => {
  const before = buildPersonalityPrompt({ profile: 'unfiltered', intensity: 5 });
  buildPrivatePersonalityPrompt({ profile: 'polite', intensity: 1 });
  const after = buildPersonalityPrompt({ profile: 'unfiltered', intensity: 5 });
  assert.equal(after, before);
  assert.doesNotMatch(before, /PRIVATE PROFILE: RESPONSE POLICY/);
});

test('rumor labels are conditional guidance, not mandatory on ordinary answers', () => {
  const prompt = buildPrivatePersonalityPrompt();
  assert.ok(prompt.includes('فقط وقتی به سؤال مربوط است'));
  assert.ok(prompt.includes('این قاعده به معنی دسترسی خودکار به وب نیست'));
});
