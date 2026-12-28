// All user-facing copy. Telegram HTML only; every dynamic value goes through esc().
import { esc } from './html.js';

const lines = (...items) => items.join('\n');

export const AI_NOTICE = '<i>پیام‌هایی که برای گرفتن جواب می‌فرستی، به سرویس هوش مصنوعی ارسال می‌شن.</i>';

export const startText = ({ name, needsChannel }) => lines(
  `<b>👋 سلام ${esc(name || 'رفیق')}! من Alfredo هستم.</b>`,
  '',
  needsChannel ? '📢 اول عضو کانال شو، بعد «بررسی عضویت» رو بزن.' : 'هر چی خواستی همین‌جا بنویس تا جواب بدم.',
  '',
  AI_NOTICE
);

export const HELP = lines(
  '<b>📖 راهنما</b>',
  '',
  '💬 فقط پیام بده، جواب می‌دم.',
  '🔑 کلید Gemini داری؟ همین‌جا بفرستش.',
  '👥 گروه: اضافه‌ام کن و <code>/bind</code> بزن.',
  '',
  '<code>/start</code> منو'
);

export const API_HELP = lines(
  '<b>🔑 اتصال کلید Gemini</b>',
  '',
  'کلیدت رو از گوگل بگیر و <b>همین‌جا بفرست</b>. تمام.',
  '',
  '<i>یا: <code>/geminikey کلید</code></i>'
);

export const keySaved = ({ id, verified }) => lines(
  `<b>✅ کلید ${esc(id)} وصل شد.</b>`,
  ...(verified ? [] : ['<i>الان نتونستم پیش گوگل چکش کنم.</i>']),
  '',
  '<i>فقط برای خودته. اگه خواستی بقیه هم استفاده کنن: <code>/shareapi on</code></i>'
);

export const sharingChanged = (on) => (on
  ? lines('<b>🤝 ممنون! کلیدت با بقیه هم مشترک شد.</b>', '', '<i>پیام بقیه از سهمیه گوگلِ تو خرج می‌شه. خاموش کردن: <code>/shareapi off</code></i>')
  : '<b>🔒 کلیدت دیگه فقط برای خودته.</b>');

const KEY_STATUS = { active: '🟢 فعال', cooldown: '🟡 استراحت', invalid: '🔴 نامعتبر', disabled: '⚫ غیرفعال' };

export const keysScreen = (rows) => (rows.length
  ? lines('<b>🔑 کلیدهای تو</b>', '', ...rows.map((r) => `<code>${esc(r.id)}</code> ${KEY_STATUS[r.status] || esc(r.status)}${r.is_shared ? ' · 🤝 مشترک' : ''}`), '', '<i>کلید جدید رو همین‌جا بفرست.</i>')
  : API_HELP);

/** Only what a normal person needs: how many messages are used and allowed. */
export function usageText({ account, subscription, rows }) {
  const labels = { user: 'پیام‌های تو', private_user: 'پیام‌های تو', member_group: 'سهم تو در این گروه', group: 'کل گروه' };
  const body = rows.filter((row) => labels[row.scope]).map((row) => {
    const limit = row.exempt ? 'نامحدود شخصی' : row.limit || 'نامحدود';
    return `${labels[row.scope]}: <b>${row.used + row.reserved}</b> از <b>${limit}</b>`;
  });
  const plan = account === 'subscription'
    ? [`<i>اشتراک ${esc(subscription.plan_name)} تا ${esc(new Date(subscription.expires_at).toISOString().slice(0, 10))}</i>`]
    : [];
  return lines('<b>📊 امروز</b>', '', ...body, ...plan);
}

export const memoryText = (rows) => (rows.length
  ? lines('<b>🧠 حافظه بلندمدت Alfredo</b>', '', ...rows.map((r) => `• <code>#${esc(r.id)}</code> [${esc(r.category || 'context')}] ${esc(r.content)}`), '', '<i>برای حذف یک مورد: /forget شناسه</i>')
  : '<b>🧠 هنوز چیزی در حافظه بلندمدت ثبت نشده.</b>\n\nبرای ثبت دستی: <code>/remember متن</code>');

/** Keeps the list under Telegram's limit without cutting through an HTML tag. */
export function memoryMessage(rows) {
  let visible = rows;
  while (visible.length > 1 && memoryText(visible).length > 3900) visible = visible.slice(0, -1);
  return memoryText(visible);
}

export const groupSettingsText = ({ toneLabel }) => lines(
  '<b>⚙️ تنظیمات گروه</b>', '',
  `لحن: <b>${esc(toneLabel)}</b>`,
  'برای روشن/خاموش روی دکمه‌ها بزن.'
);

export const QUOTA_EXCEEDED = '<b>⛽ سهمیه تموم شده.</b>\n\nیه کم بعد یا فردا دوباره امتحان کن.\n<code>/usage</code>';
export const AI_UNAVAILABLE = '<b>😵 الان هیچ مسیر هوش مصنوعی جواب نمی‌ده.</b>\n\nچند دقیقه دیگه دوباره صدام کن.';

export const ownerDashboardText = (d) => lines(
  '<b>👑 پنل مالک</b>', '',
  `👥 کاربران: <b>${esc(d.users)}</b>`,
  `💬 گروه‌ها: <b>${esc(d.groups)}</b>`,
  `🤖 درخواست امروز: <b>${esc(d.todayRequests)}</b>`,
  `🔢 توکن امروز: <b>${esc(d.todayTokens)}</b>`,
  `📢 تبلیغ فعال: <b>${esc(d.activeAds)}</b>`,
  `⏳ صف: <b>${esc(d.pendingJobs)}</b>`
);

export const OWNER_GUIDES = Object.freeze({
  broadcast: lines('<b>📣 پیام همگانی</b>', '', '<code>/broadcast متن</code> کاربران', '<code>/broadcastgroups متن</code> گروه‌ها', '<code>/broadcastcancel ID</code> توقف'),
  channel: lines('<b>🔒 قفل کانال</b>', '', '<code>/setchannel @channel https://t.me/channel on</code>', '<code>/setchannel @channel https://t.me/channel off</code>', '', '<i>بات باید ادمین کانال باشه.</i>'),
  ads: lines('<b>💰 تبلیغات</b>', '', '<code>/ad set متن | https://example.com | 10</code>', '<code>/ad on</code> · <code>/ad off</code> · <code>/ad stats</code>', '', '<i>عدد آخر: هر چند جواب یک تبلیغ.</i>'),
  quotas: lines('<b>🎚 سهمیه‌ها</b>', '', '<code>/quota global platform REQUESTS TOKENS RPM</code>', '<code>/quota user ID REQUESTS TOKENS RPM</code>', '<code>/quota group CHAT_ID REQUESTS TOKENS RPM</code>', '', '<i>صفر یعنی نامحدود همان سطح.</i>'),
  users: lines('<b>👥 کاربران</b>', '', '<code>/user ID</code>', '<code>/block ID</code> · <code>/unblock ID</code>'),
  unlimited: lines('<b>♾ دسترسی Unlimited</b>', '', '<code>/unlimited ID on</code>', '<code>/unlimited ID off</code>', '<code>/unlimited list</code>', '', '<i>فقط سقف شخصی برداشته می‌شه؛ سقف کل، گروه، صف و گوگل سر جاشه.</i>'),
  settings: lines('<b>⚙️ سیستم</b>', '', 'مالک فقط با <code>BOT_OWNER_ID</code> روی سرور تعیین می‌شه.')
});
