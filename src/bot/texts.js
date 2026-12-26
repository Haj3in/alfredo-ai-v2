// All user-facing copy. Telegram HTML only; every dynamic value goes through esc().
import { esc } from './html.js';

const lines = (...items) => items.join('\n');

export const AI_NOTICE = '<i>پیام‌هایی که برای گرفتن جواب می‌فرستی، به سرویس هوش مصنوعی ارسال می‌شن.</i>';

export const startText = ({ name, needsChannel }) => lines(
  `<b>👋 سلام ${esc(name || 'رفیق')}! من Alfredo هستم.</b>`,
  '',
  'دستیار هوشمند و رفیق پرروی تو.',
  '',
  ...(needsChannel
    ? ['📢 اول عضو کانال رسمی شو، بعد «بررسی عضویت» رو بزن.']
    : ['<b>از اینجا شروع کن:</b>', '', '🔑 اتصال API شخصی', '🎭 تنظیم ادبیات', '📊 مشاهده سهمیه', '🧠 حافظه گفتگو', '➕ افزودن به گروه']),
  '',
  AI_NOTICE
);

export const MAIN_MENU = '<b>🏠 منوی اصلی</b>\n\nیکی رو انتخاب کن:';

export const HELP = lines(
  '<b>📖 راهنما</b>',
  '',
  '<b>پی‌وی</b>',
  'فقط پیام بده؛ جواب می‌دم.',
  '<code>/settings</code> ادبیات و تنظیمات',
  '<code>/usage</code> سهمیه امروز',
  '<code>/memory</code> حافظه',
  '<code>/setapi</code> اتصال API خودت',
  '',
  '<b>گروه</b>',
  'اضافه‌ام کن و ادمین <code>/bind</code> بزنه.',
  'بعدش صدام کن یا روی پیامم ریپلای کن.',
  '<code>/groupsettings</code> تنظیمات گروه'
);

export const API_HELP = lines(
  '<b>🔑 اتصال API شخصی</b>',
  '',
  'کلید Gemini رو از Google AI Studio بگیر و همین‌جا بفرست:',
  '<code>/setapi YOUR_GEMINI_API_KEY</code>',
  '',
  '• کلید رمزنگاری می‌شه و پیامت پاک می‌شه',
  '• <code>/mykeys</code> کلیدهای من',
  '• <code>/shareapi on</code> یا <code>off</code> اشتراک‌گذاری',
  '• <code>/delapikey ID</code> حذف'
);

export const keySaved = ({ id, verified, poolEnabled }) => lines(
  `<b>✅ کلید #${esc(id)} ذخیره شد.</b>`,
  ...(verified ? [] : ['<i>الان نتونستم اعتبارش رو پیش گوگل چک کنم؛ موقع استفاده معلوم می‌شه.</i>']),
  '',
  'می‌خوای بقیه هم (با سقف روزانه) ازش استفاده کنن؟',
  '<i>با اجازه دادن، پیام بقیه کاربرها با کلید تو پردازش می‌شه و از سهمیه گوگلِ تو کم می‌شه. قوانین گوگل درباره اشتراک کلید رو خودت در نظر بگیر.</i>',
  ...(poolEnabled ? [] : ['<i>مخزن اشتراکی فعلاً خاموشه؛ انتخابت ذخیره می‌مونه.</i>'])
);

export const sharingChanged = (on) => (on
  ? '<b>🤝 اشتراک‌گذاری روشن شد.</b>\n\nهر وقت خواستی: <code>/shareapi off</code>'
  : '<b>🔒 فقط استفاده شخصی.</b>\n\nکلیدت از مخزن عمومی خارج شد و برای خودت فعاله.');

const KEY_STATUS = { active: '🟢 فعال', cooldown: '🟡 استراحت', invalid: '🔴 نامعتبر', disabled: '⚫ غیرفعال' };

export const myKeys = (rows) => (rows.length
  ? lines('<b>🔑 کلیدهای من</b>', '', ...rows.map((r) => `<code>#${esc(r.id)}</code> ${KEY_STATUS[r.status] || esc(r.status)} · ${r.is_shared ? '🤝 اشتراکی' : '🔒 شخصی'}`))
  : 'هنوز کلیدی ثبت نکردی.\n<code>/setapi YOUR_GEMINI_API_KEY</code>');

const SCOPE_LABELS = { global: 'کل پلتفرم', user: 'شخصی', group: 'گروه', member_group: 'سهم تو در گروه' };
const ACCOUNT_LABELS = { regular: 'حساب عادی', subscription: 'اشتراک فعال', exempt: 'معاف از سهمیه شخصی' };

export function usageText({ account, subscription, rows }) {
  const header = ['<b>📊 سهمیه امروز</b>', `وضعیت: <b>${ACCOUNT_LABELS[account]}</b>`];
  if (subscription) header.push(`پلن: ${esc(subscription.plan_name)} تا <code>${esc(new Date(subscription.expires_at).toISOString().slice(0, 10))}</code>`);
  const body = rows.map((row) => {
    const limit = row.exempt ? 'نامحدود شخصی' : row.limit || 'نامحدود';
    const tokens = row.tokenLimit ? ` از ${row.tokenLimit}` : '';
    return `• <b>${SCOPE_LABELS[row.scope]}:</b> ${row.used + row.reserved} از ${limit}\n   <i>توکن: ${row.tokens}${tokens}${row.perMinute ? ` · ${row.perMinute} در دقیقه` : ''}</i>`;
  });
  return lines(...header, '', ...body, '', '<i>روز بر اساس ساعت تهران حساب می‌شه.</i>');
}

export const memoryText = (rows) => (rows.length
  ? lines('<b>🧠 حافظه این گفتگو</b>', '', ...rows.map((r) => `<code>#${esc(r.id)}</code> ${esc(r.content)}`), '', '<i>حذف: <code>/forget ID</code></i>').slice(0, 3900)
  : '<b>🧠 حافظه خالیه.</b>\n\nبرای ثبت: <code>/remember متن</code>');

/** Keeps the list under Telegram's limit without cutting through an HTML tag. */
export function memoryMessage(rows) {
  let visible = rows;
  while (visible.length > 1 && memoryText(visible).length >= 3900) visible = visible.slice(0, -1);
  return memoryText(visible);
}

export const settingsText = (toneLabel) => `<b>⚙️ تنظیمات شخصی</b>\n\nادبیات فعلی: <b>${esc(toneLabel)}</b>`;

export const groupSettingsText = ({ toneLabel, aiEnabled }) => lines(
  '<b>⚙️ تنظیمات گروه</b>', '',
  `ادبیات: <b>${esc(toneLabel)}</b>`,
  `پاسخ هوش مصنوعی: <b>${aiEnabled ? 'روشن' : 'خاموش'}</b>`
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
