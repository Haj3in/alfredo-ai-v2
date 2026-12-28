import { TONE_PROFILES } from '../personality/profiles.js';

const back = { text: '⬅️ برگشت', callback_data: 'user:start' };

export function startKeyboard(botUsername, { channelUrl = null, channelUrls = [], joined = null, required = false } = {}) {
  const requiredLinks = channelUrls.length ? channelUrls : (channelUrl ? [{ url: channelUrl, title: 'کانال اجباری' }] : []);
  if ((required || requiredLinks.length > 0) && !joined) return { inline_keyboard: [
    ...requiredLinks.map((channel) => [{ text: `📢 عضویت در ${String(channel.title || 'کانال').slice(0, 35)}`, url: channel.url }]),
    [{ text: '🔄 بررسی عضویت', callback_data: 'gate:verify' }]
  ] };
  return { inline_keyboard: [
    [{ text: '🔑 اتصال کلید', callback_data: 'user:apikey_help' }, { text: '🎭 لحن', callback_data: 'user:tone_menu' }],
    [{ text: '📊 سهمیه', callback_data: 'user:usage' }, { text: '🧠 حافظه', callback_data: 'user:memory' }],
    [{ text: '➕ افزودن به گروه', url: `https://t.me/${botUsername}?startgroup=true` }]
  ] };
}

export const backKeyboard = () => ({ inline_keyboard: [[back]] });

export function apiKeyboard(keys = []) {
  return { inline_keyboard: [
    ...keys.map((key) => [{ text: `🗑 حذف کلید ${key.id}`, callback_data: `key:del:${key.id}` }]),
    [{ text: '🌐 گرفتن کلید از گوگل', url: 'https://aistudio.google.com/apikey' }],
    [back]
  ] };
}

export function memoryKeyboard(hasMemories) {
  return { inline_keyboard: [...(hasMemories ? [[{ text: '🗑 پاک کردن حافظه', callback_data: 'user:forget' }]] : []), [back]] };
}

export function toneKeyboard(scope = 'user', selected = 'unfiltered') {
  const rows = Object.entries(TONE_PROFILES).map(([id, profile]) => [{
    text: `${selected === id ? '✅ ' : ''}${profile.label}`,
    callback_data: `${scope}:tone:${id}`
  }]);
  rows.push([{ text: '⬅️ برگشت', callback_data: scope === 'user' ? 'user:start' : 'group:settings' }]);
  return { inline_keyboard: rows };
}

export function groupSettingsKeyboard(settings) {
  const state = (value) => value ? 'روشن' : 'خاموش';
  return { inline_keyboard: [
    [{ text: '🎭 پروفایل صحبت', callback_data: 'group:tone_menu' }],
    [{ text: `🎚 سطح ادب: ${Number(settings.tone_intensity ?? 5)}/5`, callback_data: 'group:intensity_menu' }],
    [{ text: `🧠 حافظه: ${state(settings.memory_enabled)}`, callback_data: 'group:memory_toggle' }],
    [{ text: `🗣 پاسخ‌گویی خودکار: ${state(settings.auto_participation)}`, callback_data: 'group:auto_toggle' }],
    [{ text: `📣 پاسخ به منشن و Reply: ${state(settings.mention_enabled !== false)}`, callback_data: 'group:mention_toggle' }]
  ] };
}

export function ownerModerationKeyboard(settings) {
  const state = (enabled) => enabled ? 'روشن' : 'خاموش';
  return { inline_keyboard: [
    [{ text: `🛡 کل سیستم: ${state(settings.systemEnabled)}`, callback_data: 'owner:moderation:toggle:system' }],
    [{ text: `🤬 تشخیص توهین: ${state(settings.targetedInsultsEnabled)}`, callback_data: 'owner:moderation:toggle:insults' }],
    [{ text: `🔁 پیام تکراری: ${state(settings.repeatSpamEnabled)}`, callback_data: 'owner:moderation:toggle:repeat' }],
    [{ text: `⚠️ ارسال اخطار: ${state(settings.warningsEnabled)}`, callback_data: 'owner:moderation:toggle:warnings' }],
    [{ text: `🔇 سکوت خودکار: ${state(settings.automaticMutesEnabled)}`, callback_data: 'owner:moderation:toggle:mutes' }],
    [{ text: '⬅️ برگشت به پنل مالک', callback_data: 'owner:menu' }]
  ] };
}

export function ownerKeyboard() {
  return { inline_keyboard: [
    [{ text: '📊 وضعیت', callback_data: 'owner:dashboard' }, { text: '📈 مصرف AI', callback_data: 'owner:usage' }],
    [{ text: '🔑 کلیدهای سیستمی', callback_data: 'owner:keys' }, { text: '🤝 APIهای اشتراکی', callback_data: 'owner:shared' }],
    [{ text: '🎚 سهمیه‌ها', callback_data: 'owner:quotas' }, { text: '♾ Unlimited', callback_data: 'owner:unlimited' }],
    [{ text: '👥 کاربران', callback_data: 'owner:users' }, { text: '💳 فروش اشتراک', callback_data: 'owner:subscriptions' }],
    [{ text: '💰 تبلیغات', callback_data: 'owner:ads' }, { text: '📣 همگانی', callback_data: 'owner:broadcast' }],
    [{ text: '🔒 قفل کانال', callback_data: 'owner:channel' }, { text: '⚙️ سیستم', callback_data: 'owner:settings' }],
    [{ text: '🛡 ضداسپم و رفتار', callback_data: 'owner:moderation' }],
    [{ text: '🧠 مدل هوش مصنوعی', callback_data: 'owner:models' }],
    [{ text: '🧮 سقف توکن پاسخ‌ها', callback_data: 'owner:tokencap:menu' }]
  ] };
}

export function ownerAiProvidersKeyboard(selectedProvider = 'gemini') {
  const providers = [
    ['openrouter', 'OpenRouter'],
    ['manageit', 'ManageIt'],
    ['gemini', 'Google Gemini']
  ];
  return {
    inline_keyboard: [
      ...providers.map(([id, label]) => [{
        text: `${selectedProvider === id ? '✅ ' : ''}${label}`,
        callback_data: `owner:models:provider:${id}`
      }]),
      [{ text: '⬅️ برگشت به پنل مالک', callback_data: 'owner:menu' }]
    ]
  };
}

export function ownerAiModelsKeyboard(provider, models = [], selectedModel = '', page = 0) {
  const pageSize = 8;
  const safePage = Math.max(0, Number(page) || 0);
  const start = safePage * pageSize;
  const pageModels = models.slice(start, start + pageSize);
  const rows = pageModels.map((model, offset) => [{
    text: `${selectedModel === model.id ? '✅ ' : ''}${String(model.name || model.id).slice(0, 40)} · ${String(model.creator || '').slice(0, 14)}`.slice(0, 64),
    callback_data: `owner:models:pick:${provider}:${start + offset}`
  }]);

  const nav = [];
  if (safePage > 0) nav.push({ text: '⬅️ قبلی', callback_data: `owner:models:page:${provider}:${safePage - 1}` });
  if (start + pageSize < models.length) nav.push({ text: 'بعدی ➡️', callback_data: `owner:models:page:${provider}:${safePage + 1}` });
  if (nav.length) rows.push(nav);
  rows.push([{ text: '🔄 بروزرسانی فهرست', callback_data: `owner:models:refresh:${provider}` }]);
  rows.push([{ text: '⬅️ انتخاب سرویس دیگر', callback_data: 'owner:models' }]);
  return { inline_keyboard: rows };
}

export function ownerTokenCapKeyboard(scope, selected = 0) {
  const values = [128, 256, 400, 512, 700, 1024, 1536, 2048];
  const rows = [];
  for (let i = 0; i < values.length; i += 2) {
    rows.push(values.slice(i, i + 2).map((value) => ({
      text: `${Number(selected) === value ? '✅ ' : ''}${value.toLocaleString('en-US')}`,
      callback_data: `owner:tokencap:set:${scope}:${value}`
    })));
  }
  rows.push([{ text: '✍️ مقدار دلخواه با دستور /tokencap', callback_data: 'owner:tokencap:help' }]);
  rows.push([{ text: '⬅️ برگشت', callback_data: 'owner:tokencap:menu' }]);
  return { inline_keyboard: rows };
}

export function ownerTokenCapScopeKeyboard(caps) {
  return { inline_keyboard: [
    [{ text: `👤 خصوصی: ${caps.private}`, callback_data: 'owner:tokencap:scope:private' }],
    [{ text: `👥 گروه‌ها: ${caps.group}`, callback_data: 'owner:tokencap:scope:group' }],
    [{ text: '⬅️ پنل مالک', callback_data: 'owner:menu' }]
  ] };
}

export function groupToneIntensityKeyboard(selected = 5) {
  return { inline_keyboard: [
    [0, 1, 2].map((value) => ({ text: `${Number(selected) === value ? '✅ ' : ''}${value}`, callback_data: `group:intensity:${value}` })),
    [3, 4, 5].map((value) => ({ text: `${Number(selected) === value ? '✅ ' : ''}${value}`, callback_data: `group:intensity:${value}` })),
    [{ text: '⬅️ برگشت', callback_data: 'group:settings' }]
  ] };
}
