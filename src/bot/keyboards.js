import { TONE_PROFILES } from '../personality/profiles.js';

export function startKeyboard(botUsername, { channelUrl = null, joined = null } = {}) {
  const rows = [
    [{ text: '🔑 اتصال API شخصی', callback_data: 'user:apikey_help' }],
    [{ text: '🎭 ادبیات', callback_data: 'user:tone_menu' }, { text: '📊 سهمیه', callback_data: 'user:usage' }],
    [{ text: '🧠 حافظه', callback_data: 'user:memory' }, { text: '⚙️ تنظیمات', callback_data: 'user:settings' }],
    [{ text: '➕ افزودن به گروه', url: `https://t.me/${botUsername}?startgroup=true` }],
    [{ text: '📖 راهنما', callback_data: 'user:help' }]
  ];
  if (channelUrl && !joined) rows.unshift(
    [{ text: '📢 عضویت در کانال', url: channelUrl }],
    [{ text: '🔄 بررسی عضویت', callback_data: 'gate:verify' }]
  );
  return { inline_keyboard: rows };
}

export function toneKeyboard(scope = 'user', selected = 'unfiltered') {
  const rows = Object.entries(TONE_PROFILES).map(([id, profile]) => [{
    text: `${selected === id ? '✅ ' : ''}${profile.label}`,
    callback_data: `${scope}:tone:${id}`
  }]);
  rows.push([{ text: '⬅️ بازگشت', callback_data: scope === 'user' ? 'user:settings' : 'group:settings' }]);
  return { inline_keyboard: rows };
}

export function userSettingsKeyboard(profile = 'unfiltered') {
  return { inline_keyboard: [
    [{ text: `🎭 ادبیات: ${TONE_PROFILES[profile]?.label || 'خودمانی'}`, callback_data: 'user:tone_menu' }],
    [{ text: '🔑 API شخصی', callback_data: 'user:apikey_help' }],
    [{ text: '🧠 حافظه', callback_data: 'user:memory' }],
    [{ text: '⬅️ بازگشت', callback_data: 'user:start' }]
  ] };
}

export function groupSettingsKeyboard(settings) {
  const state = (value) => (value ? 'روشن' : 'خاموش');
  return { inline_keyboard: [
    [{ text: '🎭 ادبیات گروه', callback_data: 'group:tone_menu' }],
    [{ text: `🤖 AI: ${state(settings.ai_enabled)}`, callback_data: 'group:ai_toggle' }, { text: `💬 خودجوش: ${state(settings.auto_participation)}`, callback_data: 'group:auto_toggle' }],
    [{ text: `🧠 حافظه: ${state(settings.memory_enabled)}`, callback_data: 'group:memory_toggle' }],
    [{ text: `📢 تبلیغات گروه: ${state(settings.ads_enabled)}`, callback_data: 'group:ads_toggle' }]
  ] };
}

export function sharingKeyboard(credentialId) {
  return { inline_keyboard: [
    [{ text: '🤝 استفاده اشتراکی مجاز است', callback_data: `share:on:${credentialId}` }],
    [{ text: '🔒 فقط استفاده شخصی', callback_data: `share:off:${credentialId}` }]
  ] };
}

export function ownerKeyboard() {
  return { inline_keyboard: [
    [{ text: '📊 وضعیت', callback_data: 'owner:dashboard' }, { text: '📈 مصرف AI', callback_data: 'owner:usage' }],
    [{ text: '🔑 کلیدهای سیستمی', callback_data: 'owner:keys' }, { text: '🤝 APIهای اشتراکی', callback_data: 'owner:shared' }],
    [{ text: '🎚 سهمیه‌ها', callback_data: 'owner:quotas' }, { text: '♾ Unlimited', callback_data: 'owner:unlimited' }],
    [{ text: '👥 کاربران', callback_data: 'owner:users' }, { text: '💳 فروش اشتراک', callback_data: 'owner:subscriptions' }],
    [{ text: '💰 تبلیغات', callback_data: 'owner:ads' }, { text: '📣 همگانی', callback_data: 'owner:broadcast' }],
    [{ text: '🔒 قفل کانال', callback_data: 'owner:channel' }, { text: '⚙️ سیستم', callback_data: 'owner:settings' }]
  ] };
}
