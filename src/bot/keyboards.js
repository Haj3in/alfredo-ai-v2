import { TONE_PROFILES } from '../personality/profiles.js';

export function startKeyboard(botUsername, { channelUrl = null, joined = null } = {}) {
  const rows = [
    [{ text: '➕ افزودن Alfredo به گروه', url: `https://t.me/${botUsername}?startgroup=true` }],
    [{ text: '🎭 تنظیم ادبیات من', callback_data: 'user:settings' }, { text: '🔑 اتصال API شخصی', callback_data: 'user:apikey_help' }],
    [{ text: '📊 سهمیه و مصرف', callback_data: 'user:usage' }, { text: '🧠 حافظه من', callback_data: 'user:memory' }],
    [{ text: '🔐 حریم خصوصی و داده‌ها', callback_data: 'user:privacy' }]
  ];
  if (channelUrl) rows.unshift([{ text: joined ? '✅ عضویت تأیید شد' : '📢 عضویت در کانال الزامی', url: channelUrl }]);
  if (channelUrl && !joined) rows.splice(1, 0, [{ text: '🔄 بررسی عضویت', callback_data: 'gate:verify' }]);
  rows.push([{ text: 'راهنما', callback_data: 'user:help' }]);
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

export function ownerKeyboard() {
  return { inline_keyboard: [
    [{ text: '📊 وضعیت و آمار', callback_data: 'owner:dashboard' }],
    [{ text: '🔑 مدیریت API Pool', callback_data: 'owner:keys' }, { text: '📈 مصرف AI', callback_data: 'owner:usage' }],
    [{ text: '👥 مدیریت کاربران', callback_data: 'owner:users' }, { text: '📣 پیام همگانی', callback_data: 'owner:broadcast' }],
    [{ text: '🔒 قفل کانال', callback_data: 'owner:channel' }, { text: '💰 تبلیغات', callback_data: 'owner:ads' }],
    [{ text: '🎚 سهمیه‌ها', callback_data: 'owner:quotas' }, { text: '⚙️ تنظیمات سیستم', callback_data: 'owner:settings' }]
  ] };
}

export function userSettingsKeyboard(profile = 'unfiltered') {
  return { inline_keyboard: [
    [{ text: `🎭 ادبیات فعلی: ${TONE_PROFILES[profile]?.label || 'خودمانی'}`, callback_data: 'user:tone_menu' }],
    [{ text: '🔑 راهنمای اتصال API', callback_data: 'user:apikey_help' }],
    [{ text: '🧠 مشاهده و مدیریت حافظه', callback_data: 'user:memory' }],
    [{ text: '📢 تنظیم تبلیغات', callback_data: 'user:ads' }],
    [{ text: '🔐 حریم خصوصی', callback_data: 'user:privacy' }],
    [{ text: '⬅️ بازگشت', callback_data: 'user:start' }]
  ] };
}
