import { env } from '../config/env.js';
import { pool } from '../database/pool.js';
import { ensureUser, ensureGroup, getUserSettings, getGroupSettings, isBlocked, groupOwnerId, deleteUserData } from '../database/repository.js';
import { isPlatformOwner } from '../auth/roles.js';
import { resolveGroupInvocation } from '../personality/invocation.js';
import { saveMemory, listMemories, forgetMemory, clearConversationHistory } from '../memory/repository.js';
import { extractExplicitPrivateMemory } from '../memory/extractor.js';
import { storeCredential, listCredentials, removeCredential } from '../ai/key-pool.js';
import { getUsage } from '../quotas/manager.js';
import { enqueueJob } from '../queue/repository.js';
import { userPassesChannelGate } from './channel-gate.js';
import { startKeyboard, toneKeyboard, ownerKeyboard, userSettingsKeyboard } from './keyboards.js';
import { ownerDashboard, startBroadcast, setChannelGate, setAdCampaign, setQuotaPolicy, addSystemGeminiKey, listSystemGeminiKeys, deleteSystemGeminiKey } from '../admin/owner-service.js';
import { TONE_PROFILES, normalizeToneProfile } from '../personality/profiles.js';

const html = (value) => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const privateChat = (ctx) => ctx.chat?.type === 'private';
const queueNoticeAt = new Map();
const PRIVACY_TEXT = [
  '<b>🔐 حریم خصوصی و داده‌های Alfredo</b>',
  '',
  '• متن پیام‌های خصوصی و گروهی که برای پاسخ هوش مصنوعی پردازش می‌شوند، به Provider انتخاب‌شده مثل Gemini یا OpenRouter فرستاده می‌شوند.',
  '• تاریخچه محدود گفتگو و خلاصه زمینه برای طبیعی‌تر شدن مکالمه در PostgreSQL نگهداری می‌شود؛ حافظه خصوصی و حافظه هر گروه Scope جدا دارند.',
  '• کلید API شخصی و گروهی با AES-256-GCM رمزنگاری می‌شود؛ متن خام کلید در دیتابیس و لاگ ذخیره نمی‌شود.',
  '• گزارش مصرف، مدل، تعداد توکن و وضعیت خطا ذخیره می‌شود؛ متن کامل درخواست در جدول گزارش مصرف ثبت نمی‌شود.',
  '• برای حذف حافظه بلندمدت از /forget، برای پاک‌کردن تاریخچه از /clearhistory و برای حذف حساب و داده‌های خصوصی از /deleteaccount استفاده کن.',
  '• در گروه، مدیران گروه می‌توانند تاریخچه و حافظه مشترک همان گروه را پاک کنند. اطلاعات خصوصی یک عضو به Prompt گروه اضافه نمی‌شود.',
  '• اطلاعات حساس مانند رمز، شماره کارت، API Key، CVV یا نشانی دقیق را به بات نفرست.',
  '',
  'این نسخه Alpha است؛ سیاست نگهداری و پردازش داده‌ها باید پیش از انتشار گسترده، متناسب با محل میزبانی و Providerهای فعال نهایی شود.'
].join('\n');

async function notifyQueueFull(ctx, key) {
  const now = Date.now();
  if (now - (queueNoticeAt.get(key) || 0) < 60000) return;
  queueNoticeAt.set(key, now);
  if (queueNoticeAt.size > 2000) {
    for (const [entry, at] of queueNoticeAt) if (now - at > 5 * 60000) queueNoticeAt.delete(entry);
  }
  await ctx.reply('صف درخواست‌ها فعلاً پره؛ کمی صبر کن تا جواب‌های قبلی برسن.').catch(() => {});
}

async function getBotUsername(ctx) {
  const me = await ctx.api.getMe();
  return me.username;
}

async function sendStart(ctx, botUsername) {
  const userId = await ensureUser(ctx.from);
  const gate = privateChat(ctx)
    ? await userPassesChannelGate(ctx.api, userId)
    : { required: false, joined: true, gate: null };
  if (privateChat(ctx) && (!gate.required || gate.joined)) {
    await pool.query('UPDATE users SET onboarding_complete=true WHERE telegram_id=$1', [userId]);
  }
  const channelUrl = gate.required ? (gate.gate?.channel_url || null) : null;
  const greeting = gate.required && !gate.joined
    ? 'برای استفاده شخصی اول باید عضو کانال رسمی بشی. بعد از تأیید عضویت، بقیه امکانات برات فعال می‌شن.'
    : 'برای شروع می‌تونی منو به گروهت اضافه کنی، ادبیاتم رو تنظیم کنی یا API شخصی خودت رو وصل کنی. تنظیمات و حافظه هر کاربر از بقیه جداست.';
  await ctx.reply(
    `سلام ${html(ctx.from.first_name || 'رفیق')}! من Alfredo هستم؛ رفیق پررو و دستیار همه‌فن‌حریفت.\n\n${greeting}\n\n<i>برای پاسخ‌گویی، متن پیام‌ها ممکن است به Provider هوش مصنوعی انتخاب‌شده ارسال شود؛ اطلاعات حساس نفرست. جزئیات: /privacy</i>`,
    { parse_mode: 'HTML', reply_markup: startKeyboard(botUsername, { channelUrl, joined: gate.joined }) }
  );
}

async function gatePrivate(ctx) {
  if (!privateChat(ctx) || isPlatformOwner(ctx.from.id, env.ownerId)) return true;
  const gate = await userPassesChannelGate(ctx.api, ctx.from.id);
  if (!gate.required || gate.joined) return true;
  const url = gate.gate?.channel_url;
  const rows = [];
  if (url) rows.push([{ text: '📢 عضویت در کانال', url }]);
  rows.push([{ text: '🔄 بررسی دوباره عضویت', callback_data: 'gate:verify' }]);
  await ctx.reply(
    gate.unavailable
      ? 'فعلاً نتونستم عضویتت رو بررسی کنم. مطمئن شو کانال در دسترسه و بعد دوباره امتحان کن.'
      : 'برای استفاده از Alfredo باید اول عضو کانال رسمی بشی. بعد دکمه بررسی عضویت رو بزن.',
    { reply_markup: { inline_keyboard: rows } }
  );
  return false;
}

async function handleBind(ctx) {
  if (await isBlocked(ctx.from?.id)) return ctx.reply('دسترسی این حساب غیرفعاله.');
  if (privateChat(ctx)) return ctx.reply('این دستور رو داخل گروه بفرست.');
  const member = await ctx.api.getChatMember(ctx.chat.id, ctx.from.id).catch(() => null);
  if (!member || !['creator', 'administrator'].includes(member.status)) {
    return ctx.reply('فقط ادمین گروه می‌تونه Alfredo رو به گروه متصل کنه.');
  }
  await ensureUser(ctx.from);
  await ensureGroup(ctx.chat);
  const currentOwner = await groupOwnerId(ctx.chat.id);
  if (currentOwner && currentOwner !== String(ctx.from.id) && !isPlatformOwner(ctx.from.id, env.ownerId)) {
    return ctx.reply('این گروه قبلاً توسط مالک دیگری به Alfredo متصل شده. برای تغییر مالک، باید مالک فعلی یا مالک اصلی پلتفرم اقدام کنه.');
  }
  await pool.query('UPDATE telegram_groups SET group_owner_user_id=$2,updated_at=now() WHERE chat_id=$1', [ctx.chat.id, ctx.from.id]);
  await pool.query("INSERT INTO group_members(chat_id,user_id,role) VALUES($1,$2,'group_owner') ON CONFLICT(chat_id,user_id) DO UPDATE SET role='group_owner'", [ctx.chat.id, ctx.from.id]);
  await ctx.reply('✅ گروه متصل شد. تنظیمات ادبیات، حافظه و سهمیه این گروه از بقیه گروه‌ها جداست. برای مدیریت، /groupsettings رو بزن.');
}

async function handlePrivateText(ctx, text) {
  const blocked = await isBlocked(ctx.from.id);
  if (blocked) return ctx.reply('دسترسی این حساب به Alfredo غیرفعال شده.');
  const captured = await extractExplicitPrivateMemory({ chat: ctx.chat, userId: ctx.from.id, text });
  if (captured) await ctx.reply('🧠 این مورد رو به حافظه خصوصی‌ات اضافه کردم. هر وقت خواستی با /memory ببینش یا با /forget پاکش کن.');
  const duplicate = await pool.query('SELECT 1 FROM users WHERE telegram_id=$1 AND onboarding_complete=true', [ctx.from.id]);
  if (!duplicate.rowCount) await pool.query('UPDATE users SET onboarding_complete=true WHERE telegram_id=$1', [ctx.from.id]);
  const updateId = ctx.update?.update_id;
  const jobId = await enqueueJob('ai_reply', {
    message: { ...ctx.message, chat: ctx.chat }, userId: String(ctx.from.id), chatId: String(ctx.chat.id),
    chatType: 'private', messageText: text, updateId
  }, new Date(), updateId === undefined ? null : `telegram:${updateId}`);
  if (!jobId) return notifyQueueFull(ctx, `private:${ctx.from.id}`);
  await ctx.replyWithChatAction('typing').catch(() => {});
}

async function handleGroupText(ctx, text, botInfo) {
  // Anonymous admins / sender-chat updates have no real Telegram user ID.
  if (!ctx.from || ctx.from.is_bot) return;
  const ownerId = await groupOwnerId(ctx.chat.id);
  if (!ownerId) return;
  await pool.query("INSERT INTO group_members(chat_id,user_id,role) VALUES($1,$2,'member') ON CONFLICT(chat_id,user_id) DO NOTHING", [ctx.chat.id, ctx.from.id]);
  const settings = await getGroupSettings(ctx.chat.id);
  if (settings.ai_enabled === false) return;
  const mode = resolveGroupInvocation({
    message: ctx.message,
    botUsername: botInfo?.username,
    botId: botInfo?.id,
    autoEnabled: settings.auto_participation
  });
  if (!mode) return;
  const blocked = await isBlocked(ctx.from.id);
  if (blocked) return;
  const updateId = ctx.update?.update_id;
  const jobId = await enqueueJob('ai_reply', {
    message: { ...ctx.message, chat: ctx.chat }, userId: String(ctx.from.id), chatId: String(ctx.chat.id),
    chatType: 'group', messageText: text, updateId, mode
  }, new Date(), updateId === undefined ? null : `telegram:${updateId}`);
  if (!jobId) {
    if (mode === 'direct') await notifyQueueFull(ctx, `group:${ctx.chat.id}:${ctx.from.id}`);
    return;
  }
  await ctx.replyWithChatAction('typing').catch(() => {});
}

async function handleApiKey(ctx, provider, args) {
  if (!privateChat(ctx)) {
    await ctx.deleteMessage().catch(() => {});
    return ctx.reply('برای امنیت، پیام حاوی کلید را حذف کردم؛ کلید API را فقط در پی‌وی خودم ثبت کن.');
  }
  await ctx.deleteMessage().catch(() => {});
  const [key, projectRef = ''] = args.trim().split(/\s+/);
  if (!key || key.length < 12 || (provider === 'apikey' && !projectRef)) return ctx.reply(provider === 'apikey' ? 'فرمت: /setapikey GEMINI_API_KEY GOOGLE_PROJECT_ID' : 'فرمت: /setopenrouter OPENROUTER_API_KEY');
  const actualProvider = provider === 'apikey' ? 'gemini' : provider === 'openrouter' ? 'openrouter' : 'gemini';
  try {
    await storeCredential({
      ownerType: 'user', ownerId: String(ctx.from.id), provider: actualProvider,
      key, label: 'Personal API', projectRef: projectRef || null, encryptionKey: env.encryptionKey
    });
    await ctx.reply('✅ کلید شخصی با رمزنگاری سمت سرور ذخیره شد. در درخواست‌های خصوصی خودت اولویت دارد و کلیدت در گروه برای دیگران مصرف نمی‌شود.');
  } catch (error) { await ctx.reply(`ثبت کلید انجام نشد: ${html(error.message)}`, { parse_mode: 'HTML' }); }
}

async function showUsage(ctx) {
  const rows = await getUsage({ userId: ctx.from.id, chatId: ctx.chat.id, chatType: ctx.chat.type });
  const lines = rows.map((row) => `${row.scope}: ${row.used + row.reserved} / ${row.limit === null ? 'نامشخص' : row.limit || 'نامحدود'} درخواست · ${row.tokens} توکن${row.tokenLimit ? ` / ${row.tokenLimit}` : ''}${row.perMinute ? ` · ${row.perMinute} درخواست/دقیقه` : ''}`);
  await ctx.reply(`<b>📊 مصرف امروز</b>\n${lines.map(html).join('\n')}\n\nمبنای روزانه: Asia/Tehran.`, { parse_mode: 'HTML' });
}

async function showMemory(ctx) {
  const rows = await listMemories(ctx.chat, ctx.from.id);
  if (!rows.length) return ctx.reply('فعلاً چیزی توی حافظه این گفتگو ذخیره نشده. برای ثبت موردی از /remember متن استفاده کن.');
  await ctx.reply('<b>🧠 حافظه این گفتگو</b>\n' + rows.map((row) => `#${row.id} [${html(row.category)}] ${html(row.content)}`).join('\n'), { parse_mode: 'HTML' });
}

async function ownerCommand(ctx, text) {
  if (!privateChat(ctx)) {
    if (/^\/(?:geminikey|setchannel)\b/i.test(text)) await ctx.deleteMessage().catch(() => {});
    return ctx.reply('برای امنیت، پنل مالک فقط در گفت‌وگوی خصوصی با Alfredo باز می‌شه.');
  }
  if (!isPlatformOwner(ctx.from.id, env.ownerId)) return ctx.reply('⛔ این پنل فقط برای مالک اصلی Alfredo فعاله.');
  const [command, ...parts] = text.trim().split(/\s+/);
  if (command === '/geminikey' && parts[0] === 'add') await ctx.deleteMessage().catch(() => {});
  if (command === '/owner') {
    const dash = await ownerDashboard();
    return ctx.reply(
      `<b>👑 پنل مالک Alfredo</b>\nکاربران فعال: ${dash.users}\nگروه‌های متصل: ${dash.groups}\nدرخواست‌های امروز: ${dash.todayRequests}\nتوکن‌های امروز: ${dash.todayTokens}\nتبلیغات فعال: ${dash.activeAds}\nکارهای در صف: ${dash.pendingJobs}`,
      { parse_mode: 'HTML', reply_markup: ownerKeyboard() }
    );
  }
  if (command === '/broadcast') {
    const body = text.replace(/^\/broadcast\s*/i, '').trim();
    if (!body) return ctx.reply('فرمت: /broadcast متن پیام. پیام فقط به کاربرانی می‌رود که قبلاً بات را Start کرده‌اند.');
    const result = await startBroadcast(ctx.from.id, body, 'private_users');
    return ctx.reply(`📣 پیام همگانی شماره ${result.id} در صف قرار گرفت. گیرنده‌ها: ${result.recipients}`);
  }
  if (command === '/broadcastcancel') {
    const id = Number(parts[0]);
    if (!Number.isInteger(id) || id < 1) return ctx.reply('فرمت: /broadcastcancel BROADCAST_ID');
    const result = await pool.query("UPDATE broadcasts SET status='cancelled',completed_at=now() WHERE id=$1 AND status IN ('queued','running')", [id]);
    await pool.query("UPDATE broadcast_recipients SET status='skipped',updated_at=now() WHERE broadcast_id=$1 AND status='pending'", [id]);
    return ctx.reply(result.rowCount ? 'ارسال همگانی متوقف شد.' : 'کمپین پیدا نشد یا قبلاً تمام شده است.');
  }
  if (command === '/broadcastgroups') {
    const body = text.replace(/^\/broadcastgroups\s*/i, '').trim();
    if (!body) return ctx.reply('فرمت: /broadcastgroups متن پیام');
    const result = await startBroadcast(ctx.from.id, body, 'all_groups');
    return ctx.reply(`📣 پیام همگانی گروه‌ها در صف قرار گرفت. گروه‌ها: ${result.recipients}`);
  }
  if (command === '/setchannel') {
    const [channelId, channelUrl, mode = 'on'] = parts;
    if (!channelId || !channelUrl || !['on', 'off'].includes(mode)) return ctx.reply('فرمت: /setchannel @channel https://t.me/channel on|off');
    if (!(/^@[A-Za-z0-9_]{5,32}$/.test(channelId) || /^-100\d{5,20}$/.test(channelId))) return ctx.reply('شناسه کانال باید @username یا شناسه عددی -100… باشد.');
    let parsedChannelUrl;
    try { parsedChannelUrl = new URL(channelUrl); } catch { return ctx.reply('لینک کانال معتبر نیست.'); }
    if (parsedChannelUrl.protocol !== 'https:' || !['t.me', 'telegram.me'].includes(parsedChannelUrl.hostname.toLowerCase())) return ctx.reply('لینک کانال باید از دامنه t.me باشد.');
    if (mode === 'on') {
      const me = await ctx.api.getMe();
      const botMember = await ctx.api.getChatMember(channelId, me.id).catch(() => null);
      if (!botMember || !['creator', 'administrator'].includes(botMember.status)) return ctx.reply('قبل از فعال‌سازی قفل، Alfredo را در کانال اجباری ادمین کن تا بتواند عضویت کاربران را بررسی کند.');
    }
    const value = await setChannelGate({ enabled: mode === 'on', channelId, channelUrl });
    return ctx.reply(`قفل کانال ${value.enabled ? 'فعال' : 'غیرفعال'} شد.`);
  }
  if (command === '/geminikey') {
    const [action, ...args] = parts;
    if (action === 'add') {
      const [projectId, apiKey, model = env.defaultGeminiModel] = args;
      if (!projectId || !apiKey) return ctx.reply('فرمت: /geminikey add PROJECT_ID API_KEY [MODEL]');
      const row = await addSystemGeminiKey({ projectId, apiKey, model });
      await ctx.deleteMessage().catch(() => {});
      return ctx.reply(`✅ کلید پروژه ذخیره شد. شناسه داخلی: ${row.id}؛ پروژه: ${html(projectId)}`, { parse_mode: 'HTML' });
    }
    if (action === 'list') {
      const rows = await listSystemGeminiKeys();
      return ctx.reply(rows.length ? rows.map((r) => `#${r.id} ${html(r.project_ref)} · ${r.status} · خطا: ${r.failure_count}`).join('\n') : 'هیچ کلید Gemini ثبت نشده.', { parse_mode: 'HTML' });
    }
    if (action === 'remove') {
      const deleted = await deleteSystemGeminiKey(Number(args[0]));
      return ctx.reply(deleted ? 'کلید حذف شد.' : 'شناسه کلید پیدا نشد.');
    }
    return ctx.reply('فرمان‌ها: /geminikey add PROJECT_ID API_KEY [MODEL] | /geminikey list | /geminikey remove ID');
  }
  if (command === '/quota') {
    const [scopeType, scopeId, limit, tokens = '0', rpm = '0'] = parts;
    if (!scopeType || !scopeId || !Number.isInteger(Number(limit)) || Number(limit) < 0 || !Number.isInteger(Number(tokens)) || Number(tokens) < 0 || !Number.isInteger(Number(rpm)) || Number(rpm) < 0) return ctx.reply('فرمت کامل: /quota user TELEGRAM_ID REQUESTS TOKENS RPM؛ برای global از شناسه platform و برای group از CHAT_ID استفاده کن. همه مقادیر باید عدد صحیح نامنفی باشند.');
    await setQuotaPolicy({ scopeType, scopeId, dailyRequests: Number(limit), dailyTokens: Number(tokens), perMinute: Number(rpm) });
    return ctx.reply(`سهمیه ${scopeType}:${scopeId} روی ${limit} درخواست، ${tokens} توکن در روز و ${rpm} درخواست در دقیقه تنظیم شد.`);
  }
  if (command === '/ad') {
    const [action, ...args] = parts;
    if (action === 'set') {
      const raw = text.replace(/^\/ad\s+set\s*/i, '');
      const [body, url = '', frequency = '10'] = raw.split('|').map((x) => x.trim());
      if (!body || !/^\d+$/.test(frequency) || Number(frequency) < 1 || Number(frequency) > 1000) return ctx.reply('فرمت: /ad set متن تبلیغ | https://example.com | 10 (فاصله باید ۱ تا ۱۰۰۰ باشد)');
      const row = await setAdCampaign({ title: 'Alfredo Sponsored', body, url: url || null, enabled: true, frequency: Number(frequency) });
      return ctx.reply(`تبلیغ شماره ${row.id} فعال شد؛ هر ${row.frequency} پاسخ یک‌بار.`);
    }
    if (action === 'off') {
      await pool.query('UPDATE ad_campaigns SET enabled=false WHERE enabled=true');
      return ctx.reply('تبلیغات غیرفعال شد.');
    }
    if (action === 'on') {
      await pool.query('UPDATE ad_campaigns SET enabled=true WHERE id=(SELECT id FROM ad_campaigns ORDER BY id DESC LIMIT 1)');
      return ctx.reply('آخرین کمپین تبلیغاتی فعال شد.');
    }
    if (action === 'stats') {
      const rows = await pool.query('SELECT id,title,enabled,frequency,impressions,clicks FROM ad_campaigns ORDER BY id DESC LIMIT 10');
      return ctx.reply(rows.rows.length ? rows.rows.map((r) => `#${r.id} ${html(r.title)} · ${r.enabled ? 'فعال' : 'خاموش'} · هر ${r.frequency} پاسخ · نمایش ${r.impressions} · کلیک ${r.clicks}`).join('\n') : 'هنوز کمپین تبلیغاتی نساختی.', { parse_mode: 'HTML' });
    }
    return ctx.reply('فرمان‌ها: /ad set متن | HTTPS_URL | فاصله ، /ad on ، /ad off ، /ad stats');
  }
}

export function registerHandlers(bot) {
  bot.use(async (ctx, next) => {
    if (ctx.from?.id) await ensureUser(ctx.from);
    const owner = isPlatformOwner(ctx.from?.id, env.ownerId);
    const privateUpdate = ctx.chat?.type === 'private';
    const commandText = ctx.message?.text || '';
    const isStart = /^\/start(?:\s|$)/i.test(commandText);
    const isGateVerify = ctx.callbackQuery?.data === 'gate:verify';
    const isDataControl = /^\/(?:deleteaccount|forget|memory|clearhistory|privacy)(?:\s|$)/i.test(commandText) || ['user:delete_account_confirm','user:privacy'].includes(ctx.callbackQuery?.data);
    if (!owner && !isDataControl && ctx.from?.id && await isBlocked(ctx.from.id)) {
      if (ctx.callbackQuery) await ctx.answerCallbackQuery({ text: 'دسترسی این حساب غیرفعال شده.', show_alert: true }).catch(() => {});
      else if (!isStart) await ctx.reply('دسترسی این حساب به Alfredo غیرفعال شده.').catch(() => {});
      else await ctx.reply('این حساب اجازه استفاده از Alfredo رو نداره.').catch(() => {});
      return;
    }
    if (privateUpdate && !isStart && !isGateVerify && !isDataControl && !owner) {
      if (!(await gatePrivate(ctx))) {
        if (ctx.callbackQuery) await ctx.answerCallbackQuery({ text: 'اول عضویت کانال رو تأیید کن.', show_alert: true }).catch(() => {});
        return;
      }
    }
    await next();
  });
  bot.command('start', async (ctx) => sendStart(ctx, await getBotUsername(ctx)));
  bot.command('help', async (ctx) => ctx.reply('من رو به گروه اضافه کن و /bind بزن. توی پی‌وی هم می‌تونی ادبیات، حافظه و API شخصی رو تنظیم کنی.'));
  bot.command('bind', handleBind);
  bot.command('settings', async (ctx) => {
    if (!privateChat(ctx)) return ctx.reply('تنظیمات شخصی رو توی پی‌وی باز کن. برای گروه /groupsettings رو بزن.');
    await ensureUser(ctx.from);
    const settings = await getUserSettings(ctx.from.id);
    await ctx.reply('تنظیمات حساب Alfredo:', { reply_markup: userSettingsKeyboard(settings.tone_profile) });
  });
  bot.command('groupsettings', async (ctx) => {
    if (privateChat(ctx)) return ctx.reply('این دستور رو داخل گروه متصل‌شده اجرا کن.');
    const ownerId = await groupOwnerId(ctx.chat.id);
    if (!ownerId) return ctx.reply('اول ادمین گروه باید /bind رو اجرا کنه.');
    const settings = await getGroupSettings(ctx.chat.id);
    await ctx.reply(`تنظیمات گروه\nلحن فعلی: ${TONE_PROFILES[settings.tone_profile]?.label || 'نامشخص'}\nAI: ${settings.ai_enabled ? 'روشن' : 'خاموش'}`, {
      reply_markup: { inline_keyboard: [
        [{ text: '🎭 تغییر ادبیات گروه', callback_data: 'group:tone_menu' }],
        [{ text: `AI: ${settings.ai_enabled ? 'روشن' : 'خاموش'}`, callback_data: 'group:ai_toggle' }, { text: `مشارکت خودجوش: ${settings.auto_participation ? 'روشن' : 'خاموش'}`, callback_data: 'group:auto_toggle' }],
        [{ text: `🧠 حافظه گروه: ${settings.memory_enabled ? 'روشن' : 'خاموش'}`, callback_data: 'group:memory_toggle' }],
        [{ text: `📢 تبلیغات گروه: ${settings.ads_enabled ? 'روشن' : 'خاموش'}`, callback_data: 'group:ads_toggle' }]
      ] }
    });
  });
  bot.command('usage', showUsage);
  bot.command('memory', showMemory);
  bot.command('privacy', (ctx) => ctx.reply(PRIVACY_TEXT, { parse_mode: 'HTML' }));
  bot.command('clearhistory', async (ctx) => {
    if (!privateChat(ctx)) {
      if (await isBlocked(ctx.from.id)) return ctx.reply('دسترسی این حساب غیرفعال است.');
      const member = await ctx.api.getChatMember(ctx.chat.id, ctx.from.id).catch(() => null);
      if (!member || !['creator', 'administrator'].includes(member.status)) return ctx.reply('پاک‌کردن تاریخچه مشترک گروه فقط با اجازه ادمین ممکنه.');
    }
    const scope = await clearConversationHistory(ctx.chat, ctx.from.id);
    return ctx.reply(scope.type === 'private' ? 'تاریخچه و خلاصه مکالمه خصوصی‌ات پاک شد.' : 'تاریخچه و خلاصه مکالمه این گروه پاک شد.');
  });
  bot.command('remember', async (ctx) => {
    if (!privateChat(ctx)) {
      const member = await ctx.api.getChatMember(ctx.chat.id, ctx.from.id).catch(() => null);
      if (!member || !['creator', 'administrator'].includes(member.status)) return ctx.reply('ثبت حافظه مشترک گروه فقط برای ادمین‌ها فعاله.');
      const settings = await getGroupSettings(ctx.chat.id);
      if (settings.memory_enabled === false) return ctx.reply('حافظه گروه در تنظیمات خاموشه.');
    }
    const content = ctx.match?.trim();
    if (!content) return ctx.reply('فرمت: /remember متنی که می‌خوای در حافظه همین گفتگو ثبت کنم');
    try { await saveMemory({ chat: ctx.chat, userId: ctx.from.id, content }); await ctx.reply('🧠 ذخیره شد. این حافظه فقط در محدوده همین حساب یا گروه قابل بازیابیه.'); }
    catch (error) { await ctx.reply(error.message); }
  });
  bot.command('forget', async (ctx) => {
    if (!privateChat(ctx)) {
      if (await isBlocked(ctx.from.id)) return ctx.reply('دسترسی این حساب غیرفعال است.');
      const member = await ctx.api.getChatMember(ctx.chat.id, ctx.from.id).catch(() => null);
      if (!member || !['creator', 'administrator'].includes(member.status)) return ctx.reply('پاک‌کردن حافظه مشترک گروه فقط با اجازه ادمین ممکنه.');
    }
    const raw = String(ctx.match || '').trim();
    if (raw && !/^\d+$/.test(raw)) return ctx.reply('فرمت: /forget MEMORY_ID؛ بدون شناسه، حافظه همین محدوده کامل پاک می‌شه.');
    const id = raw ? Number(raw) : null;
    const count = await forgetMemory(ctx.chat, ctx.from.id, id);
    await ctx.reply(id ? (count ? 'اون مورد حذف شد.' : 'چنین موردی در حافظه این محدوده نبود.') : `${count} مورد از حافظه همین محدوده پاک شد.`);
  });
  bot.command('setapikey', (ctx) => handleApiKey(ctx, 'apikey', ctx.match || ''));
  bot.command('setopenrouter', (ctx) => handleApiKey(ctx, 'openrouter', ctx.match || ''));
  bot.command('delapikey', async (ctx) => {
    if (!privateChat(ctx)) return ctx.reply('برای امنیت، مدیریت کلید شخصی فقط در پی‌وی انجام می‌شه.');
    const id = Number(ctx.match?.trim());
    if (!id) return ctx.reply('فرمت: /delapikey ID');
    const deleted = await removeCredential({ id, ownerType: 'user', ownerId: String(ctx.from.id) });
    await ctx.reply(deleted ? 'کلید API حذف شد.' : 'کلیدی با این شناسه در حساب تو پیدا نشد.');
  });
  bot.command('mykeys', async (ctx) => {
    if (!privateChat(ctx)) return ctx.reply('برای امنیت، فهرست کلیدهای شخصی فقط در پی‌وی نمایش داده می‌شه.');
    const rows = await listCredentials({ ownerType: 'user', ownerId: String(ctx.from.id) });
    await ctx.reply(rows.length ? rows.map((r) => `#${r.id} ${r.provider} · ${r.label} · ${r.status}`).join('\n') : 'هنوز کلید شخصی ثبت نکردی.');
  });
  bot.command('setgroupapikey', async (ctx) => {
    if (!privateChat(ctx)) { await ctx.deleteMessage().catch(() => {}); return ctx.reply('برای امنیت پیام حاوی کلید را حذف کردم؛ دستور را در پی‌وی بفرست.'); }
    const [chatId, key, projectRef = ''] = String(ctx.match || '').trim().split(/\s+/);
    await ctx.deleteMessage().catch(() => {});
    if (!chatId || !key || key.length < 12 || !projectRef) return ctx.reply('فرمت: /setgroupapikey CHAT_ID GEMINI_KEY GOOGLE_PROJECT_ID');
    const boundOwner = await groupOwnerId(chatId);
    if (!boundOwner) { await ctx.deleteMessage().catch(() => {}); return ctx.reply('این گروه هنوز به Alfredo متصل نشده است.'); }
    const member = await ctx.api.getChatMember(chatId, ctx.from.id).catch(() => null);
    if (!member || !['creator', 'administrator'].includes(member.status)) return ctx.reply('باید در گروه هدف ادمین باشی.');
    try {
      await storeCredential({ ownerType: 'group', ownerId: String(chatId), provider: 'gemini', key, label: 'Group Gemini API', projectRef: projectRef || null, encryptionKey: env.encryptionKey });
      await ctx.reply('✅ API اختصاصی گروه ذخیره شد؛ فقط درخواست‌های همین گروه ازش استفاده می‌کنن.');
    } catch (error) { await ctx.reply(`ثبت کلید انجام نشد: ${html(error.message)}`, { parse_mode: 'HTML' }); }
  });
  bot.command('groupkeys', async (ctx) => {
    if (!privateChat(ctx)) return ctx.reply('این دستور را در پی‌وی استفاده کن.');
    const chatId = String(ctx.match || '').trim();
    if (!chatId) return ctx.reply('فرمت: /groupkeys CHAT_ID');
    if (!(await groupOwnerId(chatId))) return ctx.reply('این گروه به Alfredo متصل نشده است.');
    const member = await ctx.api.getChatMember(chatId, ctx.from.id).catch(() => null);
    if (!member || !['creator', 'administrator'].includes(member.status)) return ctx.reply('باید در گروه هدف ادمین باشی.');
    const rows = await listCredentials({ ownerType: 'group', ownerId: chatId, provider: 'gemini' });
    return ctx.reply(rows.length ? rows.map((row) => `#${row.id} ${row.provider} · ${row.status} · ${row.project_ref || 'Project نامشخص'}`).join('\n') : 'برای این گروه API اختصاصی ثبت نشده است.');
  });
  bot.command('delgroupkey', async (ctx) => {
    if (!privateChat(ctx)) return ctx.reply('برای امنیت: /delgroupkey CHAT_ID KEY_ID را در پی‌وی بفرست.');
    const [chatId, rawId] = String(ctx.match || '').trim().split(/\s+/);
    const id = Number(rawId);
    if (!chatId || !id) return ctx.reply('فرمت: /delgroupkey CHAT_ID KEY_ID');
    if (!(await groupOwnerId(chatId))) return ctx.reply('این گروه هنوز به Alfredo متصل نشده است.');
    const member = await ctx.api.getChatMember(chatId, ctx.from.id).catch(() => null);
    if (!member || !['creator', 'administrator'].includes(member.status)) return ctx.reply('باید در گروه هدف ادمین باشی.');
    const deleted = await removeCredential({ id, ownerType: 'group', ownerId: String(chatId) });
    return ctx.reply(deleted ? 'کلید گروه حذف شد.' : 'چنین کلیدی برای این گروه پیدا نشد.');
  });
  bot.command('deleteaccount', async (ctx) => {
    if (!privateChat(ctx)) return ctx.reply('حذف حساب فقط در پی‌وی ممکنه.');
    return ctx.reply('با تأیید، حافظه خصوصی، تاریخچه، API Keyهای شخصی، سهمیه و پروفایل حسابت حذف می‌شه. عضویت‌های گروهی هم پاک می‌شن.', {
      reply_markup: { inline_keyboard: [[{ text: '🗑 حذف کامل حساب و داده‌ها', callback_data: 'user:delete_account_confirm' }], [{ text: 'انصراف', callback_data: 'user:settings' }]] }
    });
  });
  bot.command('ads', async (ctx) => {
    if (!privateChat(ctx)) return ctx.reply('تنظیم تبلیغات شخصی رو در پی‌وی انجام بده.');
    const value = String(ctx.match || '').trim().toLowerCase();
    if (value === 'off') {
      await pool.query('UPDATE users SET ads_opt_out=true WHERE telegram_id=$1', [ctx.from.id]);
      return ctx.reply('تبلیغات شخصی برای حساب تو غیرفعال شد.');
    }
    if (value === 'on') {
      await pool.query('UPDATE users SET ads_opt_out=false WHERE telegram_id=$1', [ctx.from.id]);
      return ctx.reply('نمایش تبلیغات دوباره فعال شد.');
    }
    return ctx.reply('برای مدیریت تبلیغات: /ads off یا /ads on');
  });

  bot.command('block', async (ctx) => {
    if (!privateChat(ctx)) return ctx.reply('این دستور فقط در پی‌وی مالک قابل اجراست.');
    if (!isPlatformOwner(ctx.from.id, env.ownerId)) return ctx.reply('فقط مالک اصلی اجازه دارد.');
    const target = String(ctx.match || '').trim();
    if (target === String(env.ownerId)) return ctx.reply('مالک اصلی پلتفرم را نمی‌شود مسدود کرد.');
    if (!/^\d{5,20}$/.test(target)) return ctx.reply('فرمت: /block TELEGRAM_USER_ID');
    await pool.query('UPDATE users SET is_blocked=true WHERE telegram_id=$1', [target]);
    return ctx.reply('کاربر مسدود شد.');
  });
  bot.command('unblock', async (ctx) => {
    if (!privateChat(ctx)) return ctx.reply('این دستور فقط در پی‌وی مالک قابل اجراست.');
    if (!isPlatformOwner(ctx.from.id, env.ownerId)) return ctx.reply('فقط مالک اصلی اجازه دارد.');
    const target = String(ctx.match || '').trim();
    if (!/^\d{5,20}$/.test(target)) return ctx.reply('فرمت: /unblock TELEGRAM_USER_ID');
    await pool.query('UPDATE users SET is_blocked=false WHERE telegram_id=$1', [target]);
    return ctx.reply('دسترسی کاربر فعال شد.');
  });
  bot.command('user', async (ctx) => {
    if (!privateChat(ctx)) return ctx.reply('این دستور فقط در پی‌وی مالک قابل اجراست.');
    if (!isPlatformOwner(ctx.from.id, env.ownerId)) return ctx.reply('فقط مالک اصلی اجازه دارد.');
    const target = String(ctx.match || '').trim();
    if (!/^\d{5,20}$/.test(target)) return ctx.reply('فرمت: /user TELEGRAM_USER_ID');
    const result = await pool.query('SELECT telegram_id,username,first_name,is_blocked,started_at,last_seen_at FROM users WHERE telegram_id=$1', [target]);
    if (!result.rowCount) return ctx.reply('کاربر پیدا نشد.');
    const u = result.rows[0];
    return ctx.reply(`کاربر: ${u.first_name || '-'} (@${u.username || '-'})\nID: ${u.telegram_id}\nوضعیت: ${u.is_blocked ? 'مسدود' : 'فعال'}\nشروع: ${u.started_at}\nآخرین فعالیت: ${u.last_seen_at}`);
  });
  bot.command('owner', (ctx) => ownerCommand(ctx, '/owner'));
  bot.command('broadcast', (ctx) => ownerCommand(ctx, `/broadcast ${ctx.match || ''}`));
  bot.command('broadcastgroups', (ctx) => ownerCommand(ctx, `/broadcastgroups ${ctx.match || ''}`));
  bot.command('broadcastcancel', (ctx) => ownerCommand(ctx, `/broadcastcancel ${ctx.match || ''}`));
  bot.command('setchannel', (ctx) => ownerCommand(ctx, `/setchannel ${ctx.match || ''}`));
  bot.command('geminikey', (ctx) => ownerCommand(ctx, `/geminikey ${ctx.match || ''}`));
  bot.command('quota', (ctx) => ownerCommand(ctx, `/quota ${ctx.match || ''}`));
  bot.command('ad', (ctx) => ownerCommand(ctx, `/ad ${ctx.match || ''}`));

  bot.callbackQuery(/^user:/, async (ctx) => {
    if (!privateChat(ctx)) return ctx.answerCallbackQuery({ text: 'این تنظیم مخصوص پی‌وی خودته.' });
    await ensureUser(ctx.from);
    const action = ctx.callbackQuery.data.split(':').slice(1);
    if (action[0] === 'start') return ctx.editMessageText('منوی اصلی:', { reply_markup: startKeyboard(await getBotUsername(ctx)) });
    if (action[0] === 'settings') {
      const settings = await getUserSettings(ctx.from.id);
      return ctx.editMessageText('تنظیمات حساب:', { reply_markup: userSettingsKeyboard(settings.tone_profile) });
    }
    if (action[0] === 'tone_menu') {
      const settings = await getUserSettings(ctx.from.id);
      return ctx.editMessageText('سبک ادبیاتت رو انتخاب کن:', { reply_markup: toneKeyboard('user', settings.tone_profile) });
    }
    if (action[0] === 'tone') {
      const selected = normalizeToneProfile(action[1]);
      await pool.query('UPDATE user_settings SET tone_profile=$2,updated_at=now() WHERE user_id=$1', [ctx.from.id, selected]);
      return ctx.editMessageText(`✅ ادبیات شخصی روی «${TONE_PROFILES[selected].label}» تنظیم شد.`, { reply_markup: userSettingsKeyboard(selected) });
    }
    if (action[0] === 'apikey_help') return ctx.reply('برای Gemini: /setapikey API_KEY GOOGLE_PROJECT_ID\nبرای OpenRouter: /setopenrouter API_KEY\nکلیدها رمزنگاری می‌شوند؛ برای حذف از /mykeys و /delapikey ID استفاده کن.');
    if (action[0] === 'usage') return showUsage(ctx);
    if (action[0] === 'memory') return showMemory(ctx);
    if (action[0] === 'ads') return ctx.reply('تبلیغات را با /ads off غیرفعال و با /ads on دوباره فعال کن.');
    if (action[0] === 'privacy') return ctx.reply(PRIVACY_TEXT, { parse_mode: 'HTML' });
    if (action[0] === 'delete_account_confirm') {
      await deleteUserData(ctx.from.id);
      return ctx.editMessageText('حساب و داده‌های شخصی‌ات حذف شد. برای استفاده دوباره می‌تونی /start رو بفرستی.');
    }
    if (action[0] === 'help') return ctx.reply('من رو به گروه اضافه کن، داخل گروه /bind بزن؛ برای گفتگو در پی‌وی پیام بده.');
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery(/^group:/, async (ctx) => {
    if (privateChat(ctx)) return ctx.answerCallbackQuery({ text: 'این تنظیم مخصوص گروه است.' });
    const boundOwner = await groupOwnerId(ctx.chat.id);
    if (!boundOwner) return ctx.answerCallbackQuery({ text: 'این گروه هنوز به Alfredo متصل نشده؛ /bind را اجرا کن.', show_alert: true });
    const member = await ctx.api.getChatMember(ctx.chat.id, ctx.from.id).catch(() => null);
    if (!member || !['creator', 'administrator'].includes(member.status)) return ctx.answerCallbackQuery({ text: 'فقط ادمین گروه اجازه تغییر تنظیمات را دارد.', show_alert: true });
    const action = ctx.callbackQuery.data.split(':').slice(1);
    if (action[0] === 'settings') {
      const settings = await getGroupSettings(ctx.chat.id);
      return ctx.editMessageText(`تنظیمات گروه\nلحن فعلی: ${TONE_PROFILES[settings.tone_profile]?.label || 'نامشخص'}\nAI: ${settings.ai_enabled ? 'روشن' : 'خاموش'}`, { reply_markup: { inline_keyboard: [
        [{ text: '🎭 تغییر ادبیات گروه', callback_data: 'group:tone_menu' }],
        [{ text: `AI: ${settings.ai_enabled ? 'روشن' : 'خاموش'}`, callback_data: 'group:ai_toggle' }, { text: `مشارکت خودجوش: ${settings.auto_participation ? 'روشن' : 'خاموش'}`, callback_data: 'group:auto_toggle' }],
        [{ text: `🧠 حافظه گروه: ${settings.memory_enabled ? 'روشن' : 'خاموش'}`, callback_data: 'group:memory_toggle' }],
        [{ text: `📢 تبلیغات گروه: ${settings.ads_enabled ? 'روشن' : 'خاموش'}`, callback_data: 'group:ads_toggle' }]
      ] } });
    }
    if (action[0] === 'tone_menu') {
      const settings = await getGroupSettings(ctx.chat.id);
      return ctx.editMessageText('ادبیات گروه رو انتخاب کن:', { reply_markup: toneKeyboard('group', settings.tone_profile) });
    }
    if (action[0] === 'tone') {
      const selected = normalizeToneProfile(action[1]);
      await pool.query('UPDATE group_settings SET tone_profile=$2,updated_at=now() WHERE chat_id=$1', [ctx.chat.id, selected]);
      const current = await getGroupSettings(ctx.chat.id);
      return ctx.editMessageText(`✅ ادبیات این گروه روی «${TONE_PROFILES[selected].label}» تنظیم شد.`, { reply_markup: { inline_keyboard: [[{ text: '⚙️ بازگشت به تنظیمات گروه', callback_data: 'group:settings' }]] } });
    }
    if (action[0] === 'auto_toggle') {
      const current = await getGroupSettings(ctx.chat.id);
      await pool.query('UPDATE group_settings SET auto_participation=$2,updated_at=now() WHERE chat_id=$1', [ctx.chat.id, !current.auto_participation]);
      return ctx.answerCallbackQuery({ text: `مشارکت خودجوش ${!current.auto_participation ? 'روشن' : 'خاموش'} شد.` });
    }
    if (action[0] === 'ai_toggle') {
      const current = await getGroupSettings(ctx.chat.id);
      await pool.query('UPDATE group_settings SET ai_enabled=$2,updated_at=now() WHERE chat_id=$1', [ctx.chat.id, !current.ai_enabled]);
      return ctx.answerCallbackQuery({ text: `پاسخ‌گویی AI ${!current.ai_enabled ? 'روشن' : 'خاموش'} شد.` });
    }
    if (action[0] === 'memory_toggle') {
      const current = await getGroupSettings(ctx.chat.id);
      await pool.query('UPDATE group_settings SET memory_enabled=$2,updated_at=now() WHERE chat_id=$1', [ctx.chat.id, !current.memory_enabled]);
      return ctx.answerCallbackQuery({ text: `حافظه گروه ${!current.memory_enabled ? 'روشن' : 'خاموش'} شد.` });
    }
    if (action[0] === 'ads_toggle') {
      const current = await getGroupSettings(ctx.chat.id);
      await pool.query('UPDATE group_settings SET ads_enabled=$2,updated_at=now() WHERE chat_id=$1', [ctx.chat.id, !current.ads_enabled]);
      return ctx.answerCallbackQuery({ text: `تبلیغات گروه ${!current.ads_enabled ? 'روشن' : 'خاموش'} شد.` });
    }
  });

  bot.callbackQuery(/^gate:verify$/, async (ctx) => {
    const gate = await userPassesChannelGate(ctx.api, ctx.from.id);
    if (gate.joined) {
      await ensureUser(ctx.from);
      await pool.query('UPDATE users SET onboarding_complete=true WHERE telegram_id=$1', [ctx.from.id]);
      await ctx.answerCallbackQuery({ text: 'عضویت تأیید شد ✅' });
      return ctx.editMessageText('✅ عضویتت تأیید شد. حالا می‌تونی از Alfredo استفاده کنی.', { reply_markup: startKeyboard(await getBotUsername(ctx)) });
    }
    await ctx.answerCallbackQuery({ text: 'هنوز عضویت تأیید نشده.', show_alert: true });
  });

  bot.callbackQuery(/^owner:/, async (ctx) => {
    if (!privateChat(ctx)) return ctx.answerCallbackQuery({ text: 'پنل مالک فقط در پی‌وی در دسترسه.', show_alert: true });
    if (!isPlatformOwner(ctx.from.id, env.ownerId)) return ctx.answerCallbackQuery({ text: 'فقط مالک اصلی اجازه دارد.', show_alert: true });
    const action = ctx.callbackQuery.data.split(':')[1];
    if (action === 'dashboard') {
      const d = await ownerDashboard();
      return ctx.editMessageText(`📊 <b>داشبورد مالک</b>\nکاربران: ${d.users}\nگروه‌ها: ${d.groups}\nدرخواست AI امروز: ${d.todayRequests}\nتوکن‌ها: ${d.todayTokens}\nتبلیغات فعال: ${d.activeAds}\nصف: ${d.pendingJobs}`, { parse_mode: 'HTML', reply_markup: ownerKeyboard() });
    }
    if (action === 'keys') {
      const rows = await listSystemGeminiKeys();
      return ctx.editMessageText(`🔑 <b>Gemini Key Pool</b>\n${rows.map((r) => `#${r.id} ${html(r.project_ref)} — ${r.status}`).join('\n') || 'خالی'}\n\nافزودن: /geminikey add GOOGLE_PROJECT_ID API_KEY MODEL\nشناسه پروژه باید مستقل باشد تا ظرفیت واقعاً جدا حساب شود.`, { parse_mode: 'HTML', reply_markup: ownerKeyboard() });
    }
    if (action === 'broadcast') return ctx.editMessageText('برای پیام همگانی خصوصی: /broadcast متن\nبرای گروه‌های متصل: /broadcastgroups متن\nارسال به‌صورت صف‌بندی‌شده و با سرعت محافظه‌کارانه انجام می‌شود.', { reply_markup: ownerKeyboard() });
    if (action === 'channel') return ctx.editMessageText('قفل کانال: /setchannel @channel https://t.me/channel on\nغیرفعال‌سازی: /setchannel @channel https://t.me/channel off\nربات باید امکان بررسی عضویت در کانال را داشته باشد.', { reply_markup: ownerKeyboard() });
    if (action === 'ads') return ctx.editMessageText('تبلیغ جدید: /ad set متن تبلیغ | https://example.com | 10\nخاموش: /ad off\nروشن: /ad on\nگزارش نمایش و کلیک: /ad stats\nتبلیغ با برچسب مشخص و بر اساس فاصله پاسخ‌ها نمایش داده می‌شود.', { reply_markup: ownerKeyboard() });
    if (action === 'quotas') return ctx.editMessageText('تنظیم سهمیه روزانه:\n/quota global platform REQUESTS TOKENS RPM\n/quota user TELEGRAM_ID REQUESTS TOKENS RPM\n/quota group CHAT_ID REQUESTS TOKENS RPM\nعدد صفر به معنی نامحدود است؛ سقف سایر Scopeها همچنان برقرار می‌ماند.', { reply_markup: ownerKeyboard() });
    if (action === 'users') return ctx.editMessageText('جست‌وجو: /user TELEGRAM_ID\nمسدودسازی: /block TELEGRAM_ID\nرفع مسدودی: /unblock TELEGRAM_ID\nتنظیم سهمیه: /quota user TELEGRAM_ID REQUESTS TOKENS RPM', { reply_markup: ownerKeyboard() });
    if (action === 'usage') {
      const result = await pool.query(
        `SELECT provider,model,count(DISTINCT request_id)::int AS requests,
                coalesce(sum(input_tokens+output_tokens),0)::bigint AS tokens,
                count(*) FILTER (WHERE status='failed')::int AS failures
         FROM ai_usage WHERE created_at >= date_trunc('day',now() AT TIME ZONE 'Asia/Tehran') AT TIME ZONE 'Asia/Tehran'
         GROUP BY provider,model ORDER BY requests DESC LIMIT 20`
      );
      const lines = result.rows.map((row) => `${row.provider || 'Unknown'} / ${row.model || '-'}: ${row.requests} درخواست، ${row.tokens} توکن، ${row.failures} خطا`);
      return ctx.editMessageText(`<b>📈 مصرف امروز AI</b>\n${lines.length ? lines.map(html).join('\n') : 'امروز مصرفی ثبت نشده.'}\n\nآمار بر اساس روز تهران محاسبه می‌شود.`, { parse_mode: 'HTML', reply_markup: ownerKeyboard() });
    }
    if (action === 'settings') return ctx.editMessageText('مالک اصلی از طریق BOT_OWNER_ID در محیط سرور تعیین می‌شود و قابل تغییر از طریق بات نیست. قفل کانال، سهمیه، تبلیغات و پیام همگانی فقط با همین شناسه کنترل می‌شوند.', { reply_markup: ownerKeyboard() });
    await ctx.answerCallbackQuery();
  });

  bot.on('message:text', async (ctx) => {
    if (ctx.message.text.startsWith('/')) return;
    const id = await ensureUser(ctx.from);
    if (ctx.chat.type === 'private') return handlePrivateText(ctx, ctx.message.text);
    return handleGroupText(ctx, ctx.message.text, bot.botInfo);
  });
}
