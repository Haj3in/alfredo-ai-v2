import { TONE_PROFILES } from '../personality/profiles.js';

const back = { text: '⬅️ برگشت', callback_data: 'user:start' };

export function startKeyboard(botUsername, { channelUrl = null, channelUrls = [], joined = null } = {}) {
  const requiredLinks = channelUrls.length ? channelUrls : (channelUrl ? [{ url: channelUrl, title: 'کانال اجباری' }] : []);
  if (requiredLinks.length && !joined) return { inline_keyboard: [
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
  const mark = (value) => (value ? '✅' : '❌');
  return { inline_keyboard: [
    [{ text: `${mark(settings.ai_enabled)} جواب دادن`, callback_data: 'group:ai_toggle' }, { text: `${mark(settings.auto_participation)} پریدن وسط بحث`, callback_data: 'group:auto_toggle' }],
    [{ text: `${mark(settings.memory_enabled)} حافظه`, callback_data: 'group:memory_toggle' }, { text: '🎭 لحن', callback_data: 'group:tone_menu' }]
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
    [{ text: '🧠 مدل هوش مصنوعی', callback_data: 'owner:models' }]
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

export function ownerGeminiModelsKeyboard(models = [], selectedModel = '', page = 0) {
  const pageSize = 8;
  const start = Math.max(0, Number(page) || 0);
  const pageModels = models.slice(start, start + pageSize);
  const rows = [];
  const selectableButtons = [];

  pageModels.forEach((model, index) => {
    if (model.selectable !== true) return;
    selectableButtons.push({
      text: `${selectedModel === model.id ? '✅ ' : ''}${String(model.displayName || model.label || model.id).slice(0, 34)}`,
      callback_data: `owner:model:pick:${start + index}`
    });
  });

  for (let index = 0; index < selectableButtons.length; index += 2) {
    rows.push(selectableButtons.slice(index, index + 2));
  }
  if (models.length > pageSize) {
    const nav = [];
    if (start > 0) nav.push({ text: '⬅️ قبلی', callback_data: `owner:models:page:${Math.max(0, start - pageSize)}` });
    if (start + pageSize < models.length) nav.push({ text: 'بعدی ➡️', callback_data: `owner:models:page:${start + pageSize}` });
    if (nav.length) rows.push(nav);
  }
  rows.push([
    { text: '🔄 بروزرسانی فهرست کامل', callback_data: 'owner:models:refresh' },
    { text: '🧪 تست مدل فعال', callback_data: 'owner:model:test' }
  ]);
  rows.push([{ text: '⬅️ برگشت به پنل مالک', callback_data: 'owner:menu' }]);
  return { inline_keyboard: rows };
}
