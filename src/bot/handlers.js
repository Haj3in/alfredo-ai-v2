import { env } from '../config/env.js';
import { pool } from '../database/pool.js';
import { ensureUser, ensureGroup, getUserSettings, getGroupSettings, isBlocked, groupOwnerId, deleteUserData } from '../database/repository.js';
import { isPlatformOwner } from '../auth/roles.js';
import { resolveGroupInvocation, isAddressingAlfredo } from '../personality/invocation.js';
import { checkTargetedSpam, isTargetedInsult, isArgumentBait } from './targeted-spam.js';
import { saveMemory, listMemories, forgetMemory, clearConversationHistory } from '../memory/repository.js';
import { extractExplicitPrivateMemory } from '../memory/extractor.js';
import { storeCredential, listCredentials, removeCredential, isPlausibleApiKey } from '../ai/key-pool.js';
import { isBareGeminiApiKeyMessage } from '../ai/key-input.js';
import { verifyGeminiKey, getOutboundNetworkInfo, geminiRoute } from '../ai/providers/gemini.js';
import { setKeySharing, setSharedDailyLimit, sharedPoolOverview } from '../ai/shared-pool.js';
import { FLAGS, isFeatureEnabled, setFeatureFlag, getModerationSettings } from '../features/flags.js';
import { setQuotaExemption, listQuotaExemptions } from '../quotas/exemptions.js';
import { getUsage } from '../quotas/manager.js';
import { enqueueJob, PRIVATE_AI_JOB } from '../queue/repository.js';
import { userPassesChannelGate, addRequiredChannel, removeRequiredChannel, listRequiredChannels, getChannelStats, recordChannelMemberUpdate, setRequiredChannelEnabled } from './channel-gate.js';
import { getTelegramChannelButtonUrl } from './channel-links.js';
import { startKeyboard, toneKeyboard, ownerKeyboard, ownerModerationKeyboard, ownerAiProvidersKeyboard, ownerAiModelsKeyboard, groupSettingsKeyboard, apiKeyboard, memoryKeyboard, backKeyboard, ownerTokenCapKeyboard, ownerTokenCapScopeKeyboard, groupToneIntensityKeyboard } from './keyboards.js';
import { esc, HTML } from './html.js';
import * as T from './texts.js';
import { getPrivateChatAccess } from '../private-mode/service.js';
import { registerPrivateModeCommands } from '../private-mode/commands.js';
import { getPrivateSettings, setPrivateTone } from '../private-mode/settings.js';
import { ownerDashboard, startBroadcast, setChannelGate, setAdCampaign, setQuotaPolicy, addSystemGeminiKey, listSystemGeminiKeys, deleteSystemGeminiKey } from '../admin/owner-service.js';
import { getPlatformAiSelection, setPlatformAiModel } from '../ai/model-settings.js';
import { testSystemGeminiModel } from '../ai/model-catalog.js';
import { AI_PROVIDERS, getProviderModelCatalog, refreshProviderModelCatalog, testHostedProviderModel } from '../ai/model-picker.js';
import { TONE_PROFILES, normalizeToneProfile } from '../personality/profiles.js';
import { getAiTokenCaps, setAiTokenCap } from '../ai/token-caps.js';

const privateChat = (ctx) => ctx.chat?.type === 'private';
const queueNoticeAt = new Map();
async function notifyQueueFull(ctx, key) {
  const now = Date.now();
  if (now - (queueNoticeAt.get(key) || 0) < 60000) return;
  queueNoticeAt.set(key, now);
  if (queueNoticeAt.size > 2000) {
    for (const [entry, at] of queueNoticeAt) if (now - at > 5 * 60000) queueNoticeAt.delete(entry);
  }
  await ctx.reply('<b>⏳ صف پره.</b>\n\nصبر کن جواب‌های قبلی برسن.', HTML).catch(() => {});
}

/** Which data the personal commands act on: whichever profile this chat is routed to now. */
async function activeAccess(ctx) {
  const grant = await getPrivateChatAccess(ctx.chat, ctx.from.id);
  return grant ? { profile: 'private', grant } : { profile: 'public', grant: null };
}

// Access changed between routing and writing: nothing was written, and nothing falls back to public.
const NOT_APPLIED = 'انجام نشد؛ دوباره امتحان کن.';
function ifRevoked(value) {
  return (error) => {
    if (error?.code !== 'PRIVATE_ACCESS_REVOKED') throw error;
    return value;
  };
}

/** The settings the personal menu shows and edits: those of the active profile. */
async function personalSettings(ctx) {
  return (await activeAccess(ctx)).grant ? getPrivateSettings(ctx.from.id) : getUserSettings(ctx.from.id);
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
  const channelUrl = gate.required ? getTelegramChannelButtonUrl(gate.gate?.channel_url) : null;
  const channelUrls = gate.channels
    ? gate.channels.map((channel) => ({ url: getTelegramChannelButtonUrl(channel), title: channel.title })).filter((channel) => channel.url)
    : (channelUrl ? [{ url: channelUrl, title: 'کانال اجباری' }] : []);
  await ctx.reply(
    T.startText({ name: ctx.from.first_name, needsChannel: gate.required && !gate.joined }),
    { ...HTML, reply_markup: startKeyboard(botUsername, { channelUrls, joined: gate.joined, required: gate.required }) }
  );
}

async function gatePrivate(ctx) {
  if (!privateChat(ctx) || isPlatformOwner(ctx.from.id, env.ownerId)) return true;
  const gate = await userPassesChannelGate(ctx.api, ctx.from.id);
  if (!gate.required || gate.joined) return true;
  const channels = gate.channels
    ? gate.channels.map((channel) => ({ ...channel, url: getTelegramChannelButtonUrl(channel) })).filter((channel) => channel.url)
    : (() => {
        const url = getTelegramChannelButtonUrl(gate.gate?.channel_url);
        return url ? [{ url, title: 'کانال اجباری' }] : [];
      })();
  const rows = channels.map((channel) => [{ text: `📢 عضویت در ${String(channel.title || 'کانال').slice(0, 35)}`, url: channel.url }]);
  rows.push([{ text: '🔄 بررسی دوباره عضویت', callback_data: 'gate:verify' }]);
  const gateMessage = !channels.length
    ? 'قفل عضویت فعال است اما لینک مستقیم کانال معتبر نیست؛ لطفاً با مالک Alfredo تماس بگیر.'
    : gate.unavailable
      ? 'فعلاً نتونستم عضویتت رو بررسی کنم. مطمئن شو کانال در دسترسه و بعد دوباره امتحان کن.'
      : 'برای استفاده از Alfredo باید اول عضو کانال رسمی بشی. بعد دکمه بررسی عضویت رو بزن.';
  await ctx.reply(gateMessage, { reply_markup: { inline_keyboard: rows } });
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

async function handlePrivateText(ctx, text, image = null) {
  const blocked = await isBlocked(ctx.from.id);
  if (blocked) return ctx.reply('دسترسی این حساب به Alfredo غیرفعال شده.');
  // Decided before anything is stored. A failed lookup throws rather than falling back to public.
  const grant = await getPrivateChatAccess(ctx.chat, ctx.from.id);
  // A photo must never degrade into an empty public text request if access is revoked mid-routing.
  if (image && !grant) return;
  const captured = await extractExplicitPrivateMemory({ chat: ctx.chat, userId: ctx.from.id, text, profile: grant ? 'private' : 'public', grant });
  if (captured) await ctx.reply('🧠 این مورد رو به حافظه خصوصی‌ات اضافه کردم. هر وقت خواستی با /memory ببینش یا با /forget پاکش کن.');
  const duplicate = await pool.query('SELECT 1 FROM users WHERE telegram_id=$1 AND onboarding_complete=true', [ctx.from.id]);
  if (!duplicate.rowCount) await pool.query('UPDATE users SET onboarding_complete=true WHERE telegram_id=$1', [ctx.from.id]);
  const updateId = ctx.update?.update_id;
  const enqueue = () => enqueueJob(grant ? PRIVATE_AI_JOB : 'ai_reply', {
    message: { ...ctx.message, chat: ctx.chat }, userId: String(ctx.from.id), chatId: String(ctx.chat.id),
    chatType: 'private', messageText: text, updateId,
    ...(image && grant ? { image } : {}),
    ...(grant ? { profile: 'private', grant } : {})
  }, new Date(), updateId === undefined ? null : `telegram:${updateId}`);
  // A database error can quote the payload, so a private one is reduced to its code.
  const jobId = await enqueue().catch((error) => {
    if (!grant) throw error;
    throw new Error(`private message could not be queued (${/^[A-Z0-9]{1,10}$/.test(error?.code || '') ? error.code : 'unknown'})`);
  });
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
  const mode = resolveGroupInvocation({
    message: ctx.message,
    botUsername: botInfo?.username,
    botId: botInfo?.id,
    autoEnabled: settings.auto_participation
  });
  if (!mode || (mode === 'direct' && settings.mention_enabled === false)) return;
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

// A command carrying a key (not "/geminikey list|remove"), or a bare pasted Google AI Studio key.
const KEY_COMMAND = /^\/(?:setapi|setapikey|setopenrouter|setgroupapikey|geminikey)(?:@\w+)?\s+(?!(?:list|remove)(?:\s|$))\S/i;

function geminiKeyVerificationMessage(verdict) {
  const status = String(verdict?.status || 'unknown');
  const httpStatus = Number(verdict?.httpStatus || 0);
  const code = String(verdict?.code || (httpStatus ? `HTTP_${httpStatus}` : status));
  const detail = verdict?.message ? `\n\n<i>${esc(verdict.message)}</i>` : '';
  const guidance = {
    invalid: 'این مقدار از نظر Google یک API Key معتبر شناخته نشد. کلید را دوباره از صفحه API Keys در Google AI Studio کپی کن.',
    unauthorized: 'Google احراز هویت را نپذیرفت. کلید را بدون فاصله و نقل‌قول دوباره کپی کن؛ کلید تازه‌ساخته‌شده ممکن است تا حدود یک دقیقه برای فعال‌شدن زمان بخواهد.',
    access_denied: 'Google درخواست را به‌دلیل دسترسی پروژه یا محدودیت API رد کرد؛ این پاسخ به‌تنهایی ثابت نمی‌کند رشتهٔ کلید اشتباه است. وضعیت پروژه در AI Studio و محدودیت کلید را بررسی کن.',
    rate_limited: 'Google به محدودیت درخواست یا سهمیه رسیده است. وضعیت Rate limits پروژه را بررسی کن و بعد دوباره امتحان کن.',
    timeout: 'اتصال به Google در زمان مجاز پاسخ نداد. کلید ذخیره نشد؛ دوباره امتحان کن.',
    network_error: 'ارتباط سرور Alfredo با Google برقرار نشد. این خطا از اعتبار رشتهٔ کلید نتیجه نمی‌گیرد؛ بعداً دوباره امتحان کن.',
    service_unavailable: 'سرویس Google موقتاً در دسترس نیست. بعداً دوباره امتحان کن.',
    location_unsupported: 'Google درخواست را به‌دلیل موقعیت جغرافیایی حساب یا IP خروجی سرور رد کرده است. این خطا نشانهٔ اشتباه‌بودن فرمت کلید نیست؛ منطقهٔ سرور و IP خروجی Altare باید بررسی شود.',
    request_rejected: 'Google درخواست بررسی کلید را نپذیرفت؛ جزئیات پاسخ Google را بررسی کن.',
    invalid_response: 'پاسخ Google ساختار مورد انتظار را نداشت. بعداً دوباره امتحان کن.',
    no_text_models: 'این کلید به API دسترسی دارد اما Google برای آن هیچ مدل متنی قابل استفاده‌ای برنگرداند. فهرست مدل‌ها و دسترسی پروژه را در AI Studio بررسی کن.',
    model_unavailable: 'فهرست مدل‌ها دریافت شد اما مدل‌های معرفی‌شده برای این پروژه قابل تولید پاسخ نبودند. دسترسی مدل‌ها و Rate limits را در AI Studio بررسی کن.'
  }[status] || 'اتصال به Gemini تأیید نشد. جزئیات پاسخ Google را بررسی کن.';
  return [
    '<b>❌ اتصال Gemini تأیید نشد؛ کلید ذخیره نشد.</b>',
    '',
    guidance,
    `\n\nکد تشخیص: <code>${esc(code)}</code>`,
    detail
  ].join('');
}

async function personalKeys(userId) {
  return listCredentials({ ownerType: 'user', ownerId: String(userId), provider: 'gemini' });
}

async function showKeys(ctx, { edit = false } = {}) {
  const rows = await personalKeys(ctx.from.id);
  const options = { ...HTML, reply_markup: apiKeyboard(rows) };
  return edit ? ctx.editMessageText(T.keysScreen(rows), options) : ctx.reply(T.keysScreen(rows), options);
}

/** The owner's key feeds everyone (system pool); anyone else's key is their own. */
async function handleApiKey(ctx, args, verifyKey) {
  await ctx.deleteMessage().catch(() => {});
  if (!privateChat(ctx)) return ctx.reply('🔒 پیامت رو پاک کردم. کلید رو فقط تو پی‌وی من بفرست.');
  const parts = args.trim().split(/\s+/).filter(Boolean);
  if (parts[0] === 'add') parts.shift();
  const owner = isPlatformOwner(ctx.from.id, env.ownerId);
  // Old forms: owner "PROJECT_ID KEY [MODEL]", user "KEY PROJECT_ID".
  const oldOwnerForm = owner && parts.length > 1;
  const [projectId, key = '', model] = oldOwnerForm ? parts : [null, parts[0]];
  if (!isPlausibleApiKey(key)) return showKeys(ctx);
  let verdict;
  try {
    const result = await verifyKey(key);
    verdict = typeof result === 'string' ? { status: result } : result;
  } catch (error) {
    verdict = {
      status: error?.code === 'TIMEOUT' ? 'timeout' : 'network_error',
      code: error?.code || 'VERIFY_FAILED',
      message: 'درخواست بررسی کلید کامل نشد.'
    };
  }
  if (verdict?.status !== 'valid') {
    let message = geminiKeyVerificationMessage(verdict);
    if (owner && geminiRoute().relayed) message += '\n\n🔀 این درخواست از مسیر واسطه (relay) رفت.';
    else if (owner && verdict?.status === 'location_unsupported') {
      const network = await getOutboundNetworkInfo();
      const networkLines = network.available
        ? [
            '',
            '',
            '<b>🌐 اطلاعات خروجی سرور Altare</b>',
            `IP: <code>${esc(network.ip)}</code>`,
            `کشور: ${esc(network.country || 'نامشخص')} (${esc(network.countryCode || '--')})`,
            `استان/شهر: ${esc([network.region, network.city].filter(Boolean).join('، ') || 'نامشخص')}`,
            `ISP/سازمان: ${esc(network.isp || network.organization || 'نامشخص')}`,
            `ASN: <code>${esc(network.asn || 'نامشخص')}</code>`,
            '<i>این نتیجه از سرویس مکان‌یابی مستقل است و ممکن است با تشخیص مکانی Google فرق داشته باشد.</i>'
          ].join('\n')
        : [
            '',
            '',
            '<b>🌐 اطلاعات خروجی سرور Altare</b>',
            'سرویس تشخیص IP نتوانست اطلاعات شبکه را دریافت کند.'
          ].join('\n');
      message += networkLines;
    }
    return ctx.reply(message, HTML);
  }
  try {
    if (owner) {
      const row = await addSystemGeminiKey({ projectId, apiKey: key, model: model || null });
      return ctx.reply(`<b>✅ دسترسی Gemini API تأیید و کلید ${esc(row.id)} ثبت شد.</b>\n\n<i>همه از این کلید استفاده می‌کنن.</i>${geminiRoute().relayed ? '\n🔀 مسیر: واسطه (relay)' : ''}`, HTML);
    }
    const row = await storeCredential({ ownerType: 'user', ownerId: String(ctx.from.id), key, label: 'Personal API', encryptionKey: env.encryptionKey });
    await ctx.reply(T.keySaved({ id: row.id, verified: true }), HTML);
  } catch (error) { await ctx.reply(`<b>ثبت کلید انجام نشد.</b>\n${esc(error.message)}`, HTML); }
}

async function usageScreen(ctx) {
  const isPrivate = privateChat(ctx);
  const userSettings = await getUserSettings(ctx.from.id);
  const groupSettings = isPrivate ? null : await getGroupSettings(ctx.chat.id);
  const { profile } = await activeAccess(ctx);
  const usage = await getUsage({
    userId: ctx.from.id, chatId: ctx.chat.id, chatType: isPrivate ? 'private' : 'group', profile,
    userOverride: profile === 'private' ? null : userSettings.daily_limit_override,
    groupOverride: groupSettings?.daily_limit_override,
    memberGroupOverride: groupSettings?.member_daily_limit_override
  });
  return T.usageText(usage);
}

async function ownerCommand(ctx, text) {
  if (!privateChat(ctx)) {
    if (/^\/(?:geminikey|setchannel)\b/i.test(text)) await ctx.deleteMessage().catch(() => {});
    return ctx.reply('برای امنیت، پنل مالک فقط در گفت‌وگوی خصوصی با Alfredo باز می‌شه.');
  }
  if (!isPlatformOwner(ctx.from.id, env.ownerId)) return ctx.reply('⛔ این پنل فقط برای مالک اصلی Alfredo فعاله.');
  const [command, ...parts] = text.trim().split(/\s+/);
  if (command === '/tokencap') {
    const [scope, raw] = parts;
    if (!['private', 'group'].includes(scope) || !/^\d+$/.test(raw || '')) {
      const caps = await getAiTokenCaps();
      return ctx.reply('<b>🧮 سقف خروجی فعلی</b>\nخصوصی: <b>' + caps.private + '</b>\nگروه: <b>' + caps.group + '</b>\n\nفرمت: <code>/tokencap private 512</code> یا <code>/tokencap group 400</code>', HTML);
    }
    try {
      const caps = await setAiTokenCap(scope, Number(raw));
      return ctx.reply('✅ سقف ' + (scope === 'private' ? 'خصوصی' : 'گروه') + ' روی ' + caps[scope] + ' توکن ذخیره شد.');
    } catch (error) {
      return ctx.reply(esc(error.message), HTML);
    }
  }
  if (command === '/owner') {
    const dash = await ownerDashboard();
    return ctx.reply(T.ownerDashboardText(dash), { ...HTML, reply_markup: ownerKeyboard() });
  }
  if (command === '/unlimited') {
    const [target, mode, ...note] = parts;
    if (target === 'list') {
      const rows = await listQuotaExemptions({ actorId: ctx.from.id });
      return ctx.reply(rows.length
        ? ['<b>♾ حساب‌های معاف</b>', '', ...rows.map((r) => `<code>${esc(r.user_id)}</code> ${r.is_active ? '🟢 فعال' : '⚫ خاموش'}${r.note ? ` · ${esc(r.note)}` : ''}`)].join('\n')
        : 'هیچ حساب معافی ثبت نشده.', HTML);
    }
    if (!/^\d{5,20}$/.test(target || '') || !['on', 'off'].includes(mode)) return ctx.reply(T.OWNER_GUIDES.unlimited, HTML);
    await setQuotaExemption({ actorId: ctx.from.id, userId: target, active: mode === 'on', note: note.join(' ') || null });
    return ctx.reply(`✅ <code>${esc(target)}</code> ${mode === 'on' ? 'از سهمیه شخصی معاف شد.' : 'به سهمیه عادی برگشت.'}`, HTML);
  }
  if (command === '/sharedpool') {
    if (['on', 'off'].includes(parts[0])) {
      await setFeatureFlag({ actorId: ctx.from.id, name: FLAGS.SHARED_POOL, enabled: parts[0] === 'on' });
      return ctx.reply(`✅ مخزن اشتراکی ${parts[0] === 'on' ? 'روشن' : 'خاموش'} شد.`);
    }
    return ctx.reply(await sharedPoolText(ctx.from.id), HTML);
  }
  if (command === '/sharedlimit') {
    const numbers = parts.map(Number);
    if (![1, 2].includes(numbers.length) || numbers.some((n) => !Number.isInteger(n) || n < 0) || numbers.at(-1) > 100000) {
      return ctx.reply('<code>/sharedlimit N</code> پیش‌فرض\n<code>/sharedlimit KEY_ID N</code> یک کلید', HTML);
    }
    const [credentialId, limit] = numbers.length === 2 ? numbers : [null, numbers[0]];
    const changed = await setSharedDailyLimit({ actorId: ctx.from.id, limit, credentialId });
    return ctx.reply(changed ? `✅ سقف روزانه روی ${limit} تنظیم شد.` : 'کلیدی با این شناسه پیدا نشد.');
  }
  if (command === '/subscriptions') return ctx.reply(await subscriptionStatusText(), HTML);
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
  if (command === '/channels') {
    const rows = await listRequiredChannels();
    const lines = rows.map((r) => `<code>#${esc(r.id)}</code> <b>${esc(r.title)}</b> · ${r.enabled ? 'فعال' : 'خاموش'}\nکلیک: <b>${r.clicks}</b> · عضو جذب‌شده: <b>${r.members}</b>`);
    return ctx.reply(`<b>🔒 کانال‌های قفل</b>\n\n${lines.join('\n\n') || 'هنوز کانالی ثبت نشده.'}\n\n<code>/channeladd @channel https://t.me/channel</code>\n<code>/channelremove ID</code>\n<code>/channelstats [ID]</code>`, HTML);
  }
  if (command === '/channeladd') {
    const [target, channelUrl] = parts;
    if (!target || !channelUrl) return ctx.reply('فرمت: <code>/channeladd @channel https://t.me/channel</code>', HTML);
    let parsed;
    try { parsed = new URL(channelUrl); } catch { return ctx.reply('لینک کانال معتبر نیست.'); }
    if (parsed.protocol !== 'https:' || !['t.me', 'telegram.me'].includes(parsed.hostname.toLowerCase())) return ctx.reply('لینک باید HTTPS و از دامنه t.me باشد.');
    let chat;
    try { chat = await ctx.api.getChat(target); } catch { return ctx.reply('کانال پیدا نشد؛ شناسه یا دسترسی Alfredo را بررسی کن.'); }
    if (chat.type !== 'channel') return ctx.reply('شناسه واردشده متعلق به کانال تلگرام نیست.');
    const me = await ctx.api.getMe();
    const botMember = await ctx.api.getChatMember(chat.id, me.id).catch(() => null);
    if (!botMember || !['creator', 'administrator'].includes(botMember.status) || botMember.can_invite_users === false) {
      return ctx.reply('Alfredo باید در کانال ادمین باشد و اجازه ساخت لینک دعوت داشته باشد.');
    }
    const row = await addRequiredChannel({ chatId: chat.id, title: chat.title || target, channelUrl });
    return ctx.reply(`✅ <b>${esc(row.title)}</b> به فهرست قفل‌ها اضافه شد.\nشناسه: <code>#${row.id}</code>\nبرای آمار: <code>/channelstats ${row.id}</code>`, HTML);
  }
  if (command === '/channelremove') {
    const id = Number(parts[0]);
    if (!Number.isSafeInteger(id) || id < 1) return ctx.reply('فرمت: <code>/channelremove ID</code>', HTML);
    const removed = await removeRequiredChannel(id);
    return ctx.reply(removed ? 'کانال از فهرست قفل حذف شد.' : 'کانالی با این شناسه پیدا نشد.');
  }
  if (command === '/channelstats') {
    const id = parts[0] ? Number(parts[0]) : null;
    if (id !== null && (!Number.isSafeInteger(id) || id < 1)) return ctx.reply('شناسه کانال معتبر نیست.');
    const rows = await getChannelStats(id);
    if (!rows.length) return ctx.reply('کانالی با این شناسه پیدا نشد.');
    const blocks = rows.map((r) => {
      const members = r.memberList.map((m) => `• ${esc(m.joined_first_name || m.joined_username || 'کاربر')} ${m.joined_username ? '@' + esc(m.joined_username) : ''} — <code>${esc(m.joined_user_id)}</code>`).join('\n');
      const detail = id ? `\n\n<b>اعضای جذب‌شده</b>\n${members || 'هنوز عضوی از لینک‌های Alfredo ثبت نشده.'}` : '';
      return `<b>${esc(r.title)}</b> <code>#${r.id}</code>\nکلیک لینک: <b>${r.clicks}</b>\nعضو جذب‌شده: <b>${r.members}</b>${detail}`;
    });
    return ctx.reply(blocks.join('\n\n──────────\n\n'), HTML);
  }
  if (command === '/setchannel') {
    const [channelId, channelUrl, mode = 'on'] = parts;
    if (!channelId || !channelUrl || !['on', 'off'].includes(mode)) return ctx.reply('فرمت: /setchannel @channel https://t.me/channel on|off');
    if (!(/^@[A-Za-z0-9_]{5,32}$/.test(channelId) || /^-100\d{5,20}$/.test(channelId))) return ctx.reply('شناسه کانال باید @username یا شناسه عددی -100… باشد.');
    let parsedChannelUrl;
    try { parsedChannelUrl = new URL(channelUrl); } catch { return ctx.reply('لینک کانال معتبر نیست.'); }
    if (parsedChannelUrl.protocol !== 'https:' || !['t.me', 'telegram.me'].includes(parsedChannelUrl.hostname.toLowerCase())) return ctx.reply('لینک کانال باید از دامنه t.me باشد.');
    const chat = await ctx.api.getChat(channelId).catch(() => null);
    if (!chat || chat.type !== 'channel') return ctx.reply('کانال پیدا نشد یا شناسه متعلق به کانال نیست.');
    if (mode === 'on') {
      const me = await ctx.api.getMe();
      const botMember = await ctx.api.getChatMember(chat.id, me.id).catch(() => null);
      if (!botMember || !['creator', 'administrator'].includes(botMember.status) || botMember.can_invite_users === false) {
        return ctx.reply('Alfredo باید در کانال ادمین باشد و اجازه ساخت لینک دعوت داشته باشد.');
      }
      const row = await addRequiredChannel({ chatId: chat.id, title: chat.title || channelId, channelUrl });
      await setChannelGate({ enabled: true, channelId: String(chat.id), channelUrl });
      return ctx.reply(`قفل کانال «${esc(row.title)}» فعال شد. شناسه: <code>#${row.id}</code>`, HTML);
    }
    const changed = await setRequiredChannelEnabled(chat.id, false, channelId);
    await setChannelGate({ enabled: false, channelId: String(chat.id), channelUrl });
    return ctx.reply(changed ? 'قفل این کانال غیرفعال شد.' : 'این کانال در فهرست چندکاناله نبود؛ تنظیم قدیمی غیرفعال شد.');
  }
  if (command === '/geminikey') {
    const [action, ...args] = parts;
    if (action === 'list') {
      const rows = await listSystemGeminiKeys();
      return ctx.reply(rows.length ? rows.map((r) => `<code>#${esc(r.id)}</code> ${esc(r.project_ref || '-')} · ${esc(r.status)} · خطا: ${esc(r.failure_count)}`).join('\n') : 'هیچ کلید Gemini ثبت نشده.', HTML);
    }
    if (action === 'remove') {
      const deleted = await deleteSystemGeminiKey(Number(args[0]));
      return ctx.reply(deleted ? 'کلید حذف شد.' : 'شناسه کلید پیدا نشد.');
    }
    return ctx.reply('<code>/geminikey کلید</code>\n<code>/geminikey list</code>\n<code>/geminikey remove ID</code>', HTML);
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
      return ctx.reply(rows.rows.length ? rows.rows.map((r) => `#${r.id} ${esc(r.title)} · ${r.enabled ? 'فعال' : 'خاموش'} · هر ${r.frequency} پاسخ · نمایش ${r.impressions} · کلیک ${r.clicks}`).join('\n') : 'هنوز کمپین تبلیغاتی نساختی.', { parse_mode: 'HTML' });
    }
    return ctx.reply('فرمان‌ها: /ad set متن | HTTPS_URL | فاصله ، /ad on ، /ad off ، /ad stats');
  }
}

const groupText = (settings) => [
  '<b>⚙️ تنظیمات گروه Alfredo</b>',
  '',
  `🎭 پروفایل صحبت: <b>${esc(TONE_PROFILES[settings.tone_profile]?.label || 'نامشخص')}</b>`,
  `🎚 سطح ادب: <b>${Number(settings.tone_intensity ?? 5)}/5</b>`,
  `🧠 حافظه گروه: <b>${settings.memory_enabled ? 'روشن' : 'خاموش'}</b>`,
  `🗣 پاسخ‌گویی خودکار: <b>${settings.auto_participation ? 'روشن' : 'خاموش'}</b>`,
  `📣 پاسخ به منشن و Reply: <b>${settings.mention_enabled !== false ? 'روشن' : 'خاموش'}</b>`
].join('\n');

async function sharedPoolText(actorId) {
  const { enabled, defaultLimit, rows } = await sharedPoolOverview({ actorId });
  return [
    '<b>🤝 APIهای اشتراکی</b>', '',
    `مخزن: <b>${enabled ? 'روشن' : 'خاموش'}</b> · سقف پیش‌فرض: <b>${defaultLimit}</b> در روز`, '',
    ...(rows.length ? rows.map((r) => `<code>#${esc(r.id)}</code> کاربر <code>${esc(r.owner_id)}</code> · ${esc(r.status)} · ${r.used}/${r.daily_limit}`) : ['هیچ کلیدی به اشتراک گذاشته نشده.']),
    '', '<code>/sharedpool on</code> · <code>off</code>', '<code>/sharedlimit [KEY_ID] N</code>'
  ].join('\n');
}

async function subscriptionStatusText() {
  const enabled = await isFeatureEnabled(FLAGS.SUBSCRIPTION_SALES);
  const plans = await pool.query('SELECT count(*)::int AS n FROM subscription_plans');
  return [
    '<b>💳 فروش اشتراک</b>', '',
    `<code>subscription_sales_enabled</code>: <b>${enabled ? 'روشن' : 'خاموش'}</b>`,
    `پلن‌های تعریف‌شده: <b>${plans.rows[0].n}</b>`, '',
    '<i>درگاه پرداختی وصل نیست؛ خرید ممکن نیست.</i>'
  ].join('\n');
}

const OWNER_MODEL_PAGE_SIZE = 8;

async function ownerAiProvidersScreen(notice = '') {
  const selection = await getPlatformAiSelection();
  const lines = [
    '<b>🧠 انتخاب مدل هوش مصنوعی</b>',
    '',
    `سرویس فعلی: <b>${AI_PROVIDERS[selection.provider].label}</b>`,
    `مدل فعلی: <code>${esc(selection.model)}</code>`,
    '',
    'سرویسی را انتخاب کن تا فهرست مدل‌هایش را ببینی.'
  ];
  if (notice) lines.push('', esc(notice));
  return { text: lines.join('\n'), keyboard: ownerAiProvidersKeyboard(selection.provider) };
}

async function ownerAiProviderModelsScreen(provider, page = 0, notice = '') {
  if (!Object.hasOwn(AI_PROVIDERS, provider)) return ownerAiProvidersScreen('سرویس انتخاب‌شده معتبر نیست.');
  const [selection, catalog] = await Promise.all([
    getPlatformAiSelection(),
    getProviderModelCatalog(provider)
  ]);
  const models = catalog.models || [];
  const pageCount = Math.max(1, Math.ceil(models.length / OWNER_MODEL_PAGE_SIZE));
  const safePage = Math.min(Math.max(0, Number(page) || 0), pageCount - 1);
  const selectedModel = selection.settings?.[AI_PROVIDERS[provider].modelSetting]
    || (provider === 'gemini' ? env.defaultGeminiModel : provider === 'openrouter' ? 'openrouter/free' : 'manageit/auto:free');
  const selectedEntry = models.find((item) => item.id === selectedModel);
  const start = safePage * OWNER_MODEL_PAGE_SIZE;
  const lines = [
    `<b>🧠 مدل‌های ${AI_PROVIDERS[provider].label}</b>`,
    '',
    `مدل ذخیره‌شده برای این سرویس: <b>${esc(selectedEntry?.name || selectedModel || 'هنوز انتخاب نشده')}</b>`,
    `تعداد مدل‌ها: <b>${models.length}</b>`
  ];

  if (provider === 'openrouter' && !env.openRouterApiKey) {
    lines.push('', 'برای اجرای مدل‌های OpenRouter باید کلید OPENROUTER_API_KEY را در Secrets اپ Altare تنظیم کنی. فهرست مدل‌ها بدون کلید هم قابل مشاهده است.');
  }
  if (provider === 'manageit' && !env.manageItApiKey) {
    lines.push('', 'برای اجرای مدل‌های ManageIt باید کلید MANAGEIT_API_KEY را در Secrets اپ Altare تنظیم کنی. فهرست مدل‌ها قابل مشاهده است.');
  }
  if (catalog.stale && catalog.refreshError) {
    lines.push('', '⚠️ دریافت فهرست زنده موفق نشد؛ فهرست قبلی یا گزینه پیش‌فرض نمایش داده شده است.');
  }
  if (catalog.refreshThrottled) {
    lines.push('', 'درخواست بروزرسانی خیلی نزدیک به دفعه قبل بود؛ فهرست فعلی حفظ شد.');
  }
  if (notice) lines.push('', notice);

  if (!models.length) {
    lines.push('', provider === 'gemini'
      ? 'مدلی از کلیدهای سیستمی Gemini دریافت نشده. کلید و دسترسی Gemini API را بررسی کن یا یک سرویس دیگر انتخاب کن.'
      : 'مدلی برای نمایش وجود ندارد. فهرست را دوباره بروزرسانی کن.');
  } else {
    lines.push('', `مدل‌های ${start + 1} تا ${Math.min(start + OWNER_MODEL_PAGE_SIZE, models.length)} از ${models.length}:`);
  }

  return {
    text: lines.join('\n'),
    keyboard: ownerAiModelsKeyboard(provider, models, selectedModel, safePage)
  };
}

const MODERATION_TOGGLES = Object.freeze({
  system: { flag: FLAGS.MODERATION_SYSTEM, property: 'systemEnabled', label: 'کل سیستم نظارت' },
  insults: { flag: FLAGS.MODERATION_INSULTS, property: 'targetedInsultsEnabled', label: 'تشخیص توهین و فحاشی هدفمند' },
  repeat: { flag: FLAGS.MODERATION_REPEAT_SPAM, property: 'repeatSpamEnabled', label: 'تشخیص پیام تکراری' },
  warnings: { flag: FLAGS.MODERATION_WARNINGS, property: 'warningsEnabled', label: 'ارسال اخطار' },
  mutes: { flag: FLAGS.MODERATION_AUTO_MUTES, property: 'automaticMutesEnabled', label: 'سکوت خودکار' }
});

async function ownerModerationScreen() {
  const settings = await getModerationSettings();
  const status = (enabled) => enabled ? 'روشن' : 'خاموش';
  return {
    text: [
      '<b>🛡 مدیریت ضداسپم و رفتار کاربران</b>',
      '',
      `کل سیستم: <b>${status(settings.systemEnabled)}</b>`,
      `تشخیص توهین و فحاشی هدفمند: <b>${status(settings.targetedInsultsEnabled)}</b>`,
      `تشخیص پیام تکراری: <b>${status(settings.repeatSpamEnabled)}</b>`,
      `ارسال اخطار: <b>${status(settings.warningsEnabled)}</b>`,
      `سکوت خودکار: <b>${status(settings.automaticMutesEnabled)}</b>`,
      '',
      settings.systemEnabled
        ? 'سیستم نظارت فعاله؛ گزینه‌های جزئی مستقل از هم کار می‌کنن.'
        : '🔕 سیستم اصلی خاموشه؛ هیچ بررسی ضداسپم یا سابقه‌خوانی/تنبیه انجام نمی‌شه.',
      '',
      'این تنظیمات سراسری‌اند و فقط مالک اصلی می‌تونه تغییرشون بده.'
    ].join('\\n'),
    keyboard: ownerModerationKeyboard(settings)
  };
}

export function registerHandlers(bot, { verifyKey = verifyGeminiKey } = {}) {
  bot.use(async (ctx, next) => {
    if (ctx.from?.id) await ensureUser(ctx.from);
    const owner = isPlatformOwner(ctx.from?.id, env.ownerId);
    const privateUpdate = ctx.chat?.type === 'private';
    const commandText = ctx.message?.text || '';
    const isStart = /^\/start(?:\s|$)/i.test(commandText);
    const isGateVerify = ctx.callbackQuery?.data === 'gate:verify';
    // Removing data or withdrawing consent must work even for blocked or non-member accounts.
    const isDataControl = /^\/(?:deleteaccount|forget|memory|clearhistory|delapikey|mykeys|shareapi(?:@\w+)?\s+off)(?:@\w+)?(?:\s|$)/i.test(commandText)
      || /^(?:user:delete_account_confirm|user:forget|key:del:\d+)$/.test(ctx.callbackQuery?.data || '');
    // Never leave a key in the chat, even when the request is rejected below.
    if (KEY_COMMAND.test(commandText) || isBareGeminiApiKeyMessage(commandText)) await ctx.deleteMessage().catch(() => {});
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
  registerPrivateModeCommands(bot);
  bot.command('help', async (ctx) => ctx.reply(T.HELP, HTML));
  bot.command('bind', handleBind);
  bot.command('settings', async (ctx) => {
    if (!privateChat(ctx)) return ctx.reply('تنظیمات شخصی رو توی پی‌وی باز کن. برای گروه /groupsettings رو بزن.');
    await ensureUser(ctx.from);
    const settings = await personalSettings(ctx);
    await ctx.reply('<b>🎭 چطوری باهات حرف بزنم؟</b>', { ...HTML, reply_markup: toneKeyboard('user', settings.tone_profile) });
  });
  bot.command('groupsettings', async (ctx) => {
    if (privateChat(ctx)) return ctx.reply('این دستور رو داخل گروه متصل‌شده اجرا کن.');
    const ownerId = await groupOwnerId(ctx.chat.id);
    if (!ownerId) return ctx.reply('اول ادمین گروه باید /bind رو اجرا کنه.');
    if (String(ctx.from.id) !== String(ownerId) && !isPlatformOwner(ctx.from.id, env.ownerId)) return ctx.reply('فقط کسی که Alfredo رو به این گروه متصل کرده می‌تونه تنظیماتش رو تغییر بده.');
    const settings = await getGroupSettings(ctx.chat.id);
    await ctx.reply(groupText(settings), { ...HTML, reply_markup: groupSettingsKeyboard(settings) });
  });
  bot.command('usage', async (ctx) => ctx.reply(await usageScreen(ctx), HTML));
  bot.command('memory', async (ctx) => {
    if (!privateChat(ctx) && (await getGroupSettings(ctx.chat.id)).memory_enabled === false) return ctx.reply('حافظه این گروه خاموشه.');
    const access = await activeAccess(ctx);
    const memories = await listMemories(ctx.chat, ctx.from.id, access.profile, access.grant).catch(ifRevoked(null));
    if (!memories) return ctx.reply(NOT_APPLIED);
    return ctx.reply(T.memoryMessage(memories), HTML);
  });
  bot.command('clearhistory', async (ctx) => {
    if (!privateChat(ctx)) {
      if (await isBlocked(ctx.from.id)) return ctx.reply('دسترسی این حساب غیرفعال است.');
      const member = await ctx.api.getChatMember(ctx.chat.id, ctx.from.id).catch(() => null);
      if (!member || !['creator', 'administrator'].includes(member.status)) return ctx.reply('پاک‌کردن تاریخچه مشترک گروه فقط با اجازه ادمین ممکنه.');
    }
    const { profile, grant } = await activeAccess(ctx);
    const scope = await clearConversationHistory(ctx.chat, ctx.from.id, profile, grant).catch(ifRevoked(null));
    if (!scope) return ctx.reply(NOT_APPLIED);
    return ctx.reply(scope.type !== 'group' ? 'تاریخچه و خلاصه مکالمه خصوصی‌ات پاک شد.' : 'تاریخچه و خلاصه مکالمه این گروه پاک شد.');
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
    try { await saveMemory({ chat: ctx.chat, userId: ctx.from.id, content, ...(await activeAccess(ctx)) }); await ctx.reply('🧠 ذخیره شد. این حافظه فقط در محدوده همین حساب یا گروه قابل بازیابیه.'); }
    catch (error) { await ctx.reply(error.code === 'PRIVATE_ACCESS_REVOKED' ? NOT_APPLIED : error.message); }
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
    const { profile, grant } = await activeAccess(ctx);
    const count = await forgetMemory(ctx.chat, ctx.from.id, id, profile, grant).catch(ifRevoked(null));
    if (count === null) return ctx.reply(NOT_APPLIED);
    await ctx.reply(id ? (count ? 'اون مورد حذف شد.' : 'چنین موردی در حافظه این محدوده نبود.') : `${count} مورد از حافظه همین محدوده پاک شد.`);
  });
  bot.command(['geminikey', 'setapi', 'setapikey'], async (ctx) => {
    const args = String(ctx.match || '').trim();
    if (/^(?:list|remove)(?:\s|$)/i.test(args)) return ownerCommand(ctx, `/geminikey ${args}`);
    if (args) return handleApiKey(ctx, args, verifyKey);
    if (!privateChat(ctx)) return ctx.reply('کلید رو تو پی‌وی من بفرست.');
    return showKeys(ctx);
  });
  // Unlisted: only tells people with the old habit that OpenRouter is gone (the key is deleted above).
  bot.command('setopenrouter', (ctx) => ctx.reply('OpenRouter فعلاً پشتیبانی نمی‌شه. کلید Gemini بفرست.', HTML));
  bot.command('shareapi', async (ctx) => {
    if (!privateChat(ctx)) return ctx.reply('اشتراک‌گذاری رو تو پی‌وی تنظیم کن.');
    const mode = String(ctx.match || '').trim().toLowerCase();
    if (!['on', 'off'].includes(mode)) return ctx.reply('<code>/shareapi on</code> یا <code>/shareapi off</code>', HTML);
    const changed = await setKeySharing({ userId: ctx.from.id, shared: mode === 'on' });
    if (!changed) return ctx.reply('کلید فعالی نداری. اول کلیدت رو بفرست.', HTML);
    const note = mode === 'on' && !(await isFeatureEnabled(FLAGS.SHARED_POOL)) ? '\n\n<i>مخزن اشتراکی فعلاً خاموشه.</i>' : '';
    return ctx.reply(T.sharingChanged(mode === 'on') + note, HTML);
  });
  bot.callbackQuery(/^key:del:(\d+)$/, async (ctx) => {
    if (!privateChat(ctx)) return ctx.answerCallbackQuery({ text: 'فقط تو پی‌وی.' });
    // removeCredential filters by the caller, so another user's key id does nothing.
    const deleted = await removeCredential({ id: ctx.match[1], ownerType: 'user', ownerId: String(ctx.from.id) });
    await ctx.answerCallbackQuery({ text: deleted ? 'کلید حذف شد ✅' : 'این کلید پیدا نشد.' });
    if (deleted) return showKeys(ctx, { edit: true });
  });
  bot.command('delapikey', async (ctx) => {
    if (!privateChat(ctx)) return ctx.reply('برای امنیت، مدیریت کلید شخصی فقط در پی‌وی انجام می‌شه.');
    const id = Number(ctx.match?.trim());
    if (!id) return ctx.reply('فرمت: /delapikey ID');
    const deleted = await removeCredential({ id, ownerType: 'user', ownerId: String(ctx.from.id) });
    await ctx.reply(deleted ? 'کلید API حذف شد.' : 'کلیدی با این شناسه در حساب تو پیدا نشد.');
  });
  bot.command('mykeys', async (ctx) => {
    if (!privateChat(ctx)) return ctx.reply('کلیدها فقط تو پی‌وی نمایش داده می‌شن.');
    return showKeys(ctx);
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
    } catch (error) { await ctx.reply(`ثبت کلید انجام نشد: ${esc(error.message)}`, HTML); }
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
    return ctx.reply(`<b>👤 ${esc(u.first_name || '-')}</b> ${u.username ? `@${esc(u.username)}` : ''}\n\nID: <code>${esc(u.telegram_id)}</code>\nوضعیت: ${u.is_blocked ? 'مسدود' : 'فعال'}\nشروع: ${esc(new Date(u.started_at).toISOString())}\nآخرین فعالیت: ${esc(new Date(u.last_seen_at).toISOString())}`, HTML);
  });
  bot.command('owner', (ctx) => ownerCommand(ctx, '/owner'));
  bot.command('tokencap', (ctx) => ownerCommand(ctx, `/tokencap ${ctx.match || ''}`));
  bot.command('broadcast', (ctx) => ownerCommand(ctx, `/broadcast ${ctx.match || ''}`));
  bot.command('broadcastgroups', (ctx) => ownerCommand(ctx, `/broadcastgroups ${ctx.match || ''}`));
  bot.command('broadcastcancel', (ctx) => ownerCommand(ctx, `/broadcastcancel ${ctx.match || ''}`));
  bot.command('setchannel', (ctx) => ownerCommand(ctx, `/setchannel ${ctx.match || ''}`));
  for (const name of ['channels', 'channeladd', 'channelremove', 'channelstats']) bot.command(name, (ctx) => ownerCommand(ctx, `/${name} ${ctx.match || ''}`));
  bot.command('quota', (ctx) => ownerCommand(ctx, `/quota ${ctx.match || ''}`));
  for (const name of ['unlimited', 'sharedpool', 'sharedlimit', 'subscriptions']) {
    bot.command(name, (ctx) => ownerCommand(ctx, `/${name} ${ctx.match || ''}`));
  }
  bot.command('ad', (ctx) => ownerCommand(ctx, `/ad ${ctx.match || ''}`));

  bot.callbackQuery(/^user:/, async (ctx) => {
    if (!privateChat(ctx)) return ctx.answerCallbackQuery({ text: 'این تنظیم مخصوص پی‌وی خودته.' });
    await ensureUser(ctx.from);
    const [, action, value] = ctx.callbackQuery.data.split(':');
    await ctx.answerCallbackQuery().catch(() => {});
    const screen = (body, reply_markup) => ctx.editMessageText(body, { ...HTML, reply_markup });
    // "settings" is still answered for menus sent by the previous version.
    if (action === 'start' || action === 'settings') {
      return screen(T.startText({ name: ctx.from.first_name }), startKeyboard(await getBotUsername(ctx)));
    }
    if (action === 'tone_menu') {
      const settings = await personalSettings(ctx);
      return screen('<b>🎭 چطوری باهات حرف بزنم؟</b>', toneKeyboard('user', settings.tone_profile));
    }
    if (action === 'tone') {
      const selected = normalizeToneProfile(value);
      const { grant } = await activeAccess(ctx);
      if (grant) {
        const saved = await setPrivateTone(ctx.from.id, selected, grant).then(() => true, ifRevoked(false));
        if (!saved) return screen(NOT_APPLIED, backKeyboard());
      } else await pool.query('UPDATE user_settings SET tone_profile=$2,updated_at=now() WHERE user_id=$1', [ctx.from.id, selected]);
      return screen(`✅ لحنم شد <b>${esc(TONE_PROFILES[selected].label)}</b>.`, backKeyboard());
    }
    if (action === 'apikey_help') return showKeys(ctx, { edit: true });
    if (action === 'usage') return screen(await usageScreen(ctx), backKeyboard());
    if (action === 'memory') {
      const access = await activeAccess(ctx);
      const rows = await listMemories(ctx.chat, ctx.from.id, access.profile, access.grant).catch(ifRevoked(null));
      if (!rows) return screen(NOT_APPLIED, backKeyboard());
      return screen(T.memoryMessage(rows), memoryKeyboard(rows.length > 0));
    }
    if (action === 'forget') {
      const { profile, grant } = await activeAccess(ctx);
      const count = await forgetMemory(ctx.chat, ctx.from.id, null, profile, grant).catch(ifRevoked(null));
      if (count === null) return screen(NOT_APPLIED, backKeyboard());
      return screen('✅ حافظه پاک شد.', backKeyboard());
    }
    if (action === 'help') return screen(T.HELP, backKeyboard());
    if (action === 'delete_account_confirm') {
      await deleteUserData(ctx.from.id);
      return ctx.editMessageText('✅ حساب و داده‌هات حذف شد. برای شروع دوباره <code>/start</code> رو بفرست.', HTML);
    }
  });

  bot.callbackQuery(/^group:/, async (ctx) => {
    if (privateChat(ctx)) return ctx.answerCallbackQuery({ text: 'این تنظیم مخصوص گروه است.' });
    const boundOwner = await groupOwnerId(ctx.chat.id);
    if (!boundOwner) return ctx.answerCallbackQuery({ text: 'این گروه هنوز به Alfredo متصل نشده؛ /bind را اجرا کن.', show_alert: true });
    if (String(ctx.from.id) !== String(boundOwner) && !isPlatformOwner(ctx.from.id, env.ownerId)) return ctx.answerCallbackQuery({ text: 'فقط مالک اتصال گروه اجازه تغییر تنظیمات را دارد.', show_alert: true });
    const [, action, value] = ctx.callbackQuery.data.split(':');
    const render = async () => {
      const settings = await getGroupSettings(ctx.chat.id);
      return ctx.editMessageText(groupText(settings), { ...HTML, reply_markup: groupSettingsKeyboard(settings) });
    };
    if (action === 'settings') { await ctx.answerCallbackQuery(); return render(); }
    if (action === 'tone_menu') {
      await ctx.answerCallbackQuery();
      const settings = await getGroupSettings(ctx.chat.id);
      return ctx.editMessageText('<b>🎭 پروفایل صحبت گروه رو انتخاب کن:</b>', { ...HTML, reply_markup: toneKeyboard('group', settings.tone_profile) });
    }
    if (action === 'intensity_menu') {
      await ctx.answerCallbackQuery();
      const settings = await getGroupSettings(ctx.chat.id);
      return ctx.editMessageText('<b>🎚 سطح ادب گروه رو انتخاب کن:</b>', { ...HTML, reply_markup: groupToneIntensityKeyboard(settings.tone_intensity) });
    }
    if (action === 'intensity') {
      const intensity = Number(value);
      if (!Number.isInteger(intensity) || intensity < 0 || intensity > 5) return ctx.answerCallbackQuery({ text: 'سطح انتخاب‌شده معتبر نیست.', show_alert: true });
      await pool.query('UPDATE group_settings SET tone_intensity=$2,updated_at=now() WHERE chat_id=$1', [ctx.chat.id, intensity]);
      await ctx.answerCallbackQuery({ text: 'سطح ادب ذخیره شد ✅' });
      return render();
    }
    if (action === 'tone') {
      await pool.query('UPDATE group_settings SET tone_profile=$2,updated_at=now() WHERE chat_id=$1', [ctx.chat.id, normalizeToneProfile(value)]);
      await ctx.answerCallbackQuery({ text: 'پروفایل صحبت گروه ذخیره شد ✅' });
      return render();
    }
    // Column names come from this fixed map, never from callback data.
    const toggles = {
      auto_toggle: ['auto_participation', 'پاسخ‌گویی خودکار'], mention_toggle: ['mention_enabled', 'پاسخ به منشن و Reply'],
      memory_toggle: ['memory_enabled', 'حافظه گروه']
    };
    if (!Object.hasOwn(toggles, action)) return ctx.answerCallbackQuery();
    const [column, label] = toggles[action];
    const updated = await pool.query(`UPDATE group_settings SET ${column}=NOT ${column},updated_at=now() WHERE chat_id=$1 RETURNING ${column} AS value`, [ctx.chat.id]);
    await ctx.answerCallbackQuery({ text: `${label} ${updated.rows[0]?.value ? 'روشن' : 'خاموش'} شد.` });
    return render();
  });

  bot.callbackQuery(/^gate:verify$/, async (ctx) => {
    const gate = await userPassesChannelGate(ctx.api, ctx.from.id);
    if (gate.joined) {
      await ensureUser(ctx.from);
      await pool.query('UPDATE users SET onboarding_complete=true WHERE telegram_id=$1', [ctx.from.id]);
      await ctx.answerCallbackQuery({ text: 'عضویت تأیید شد ✅' });
      return ctx.editMessageText('<b>✅ عضویتت تأیید شد.</b>\n\nبزن بریم:', { ...HTML, reply_markup: startKeyboard(await getBotUsername(ctx)) });
    }
    await ctx.answerCallbackQuery({ text: 'هنوز عضویت تأیید نشده.', show_alert: true });
  });

  bot.callbackQuery(/^owner:/, async (ctx) => {
    if (!privateChat(ctx)) return ctx.answerCallbackQuery({ text: 'پنل مالک فقط در پی‌وی در دسترسه.', show_alert: true });
    if (!isPlatformOwner(ctx.from.id, env.ownerId)) return ctx.answerCallbackQuery({ text: 'فقط مالک اصلی اجازه دارد.', show_alert: true });
    const data = ctx.callbackQuery.data;
    const action = data.split(':')[1];
    const show = async (body, replyMarkup = ownerKeyboard()) => {
      await ctx.answerCallbackQuery().catch(() => {});
      return ctx.editMessageText(body, { ...HTML, reply_markup: replyMarkup });
    };
    if (action === 'menu') return show(T.ownerDashboardText(await ownerDashboard()));
    if (action === 'moderation') {
      if (data === 'owner:moderation') {
        const screen = await ownerModerationScreen();
        return show(screen.text, screen.keyboard);
      }
      const match = data.match(/^owner:moderation:toggle:(system|insults|repeat|warnings|mutes)$/);
      if (!match) return show('گزینه نظارت معتبر نیست.');
      const setting = MODERATION_TOGGLES[match[1]];
      const current = await getModerationSettings();
      await setFeatureFlag({
        actorId: ctx.from.id,
        name: setting.flag,
        enabled: !current[setting.property]
      });
      const screen = await ownerModerationScreen();
      return show(screen.text, screen.keyboard);
    }
    if (action === 'tokencap') {
      const caps = await getAiTokenCaps();
      if (data === 'owner:tokencap:menu') return show('<b>🧮 سقف خروجی AI</b>\n\nمقدار مستقل برای پاسخ‌های خصوصی و گروهی انتخاب کن. این سقف حداکثر توکن خروجی هر درخواست است، نه سهمیه روزانه.', ownerTokenCapScopeKeyboard(caps));
      if (data === 'owner:tokencap:help') return show('برای مقدار دلخواه از این دستور استفاده کن:\n<code>/tokencap private 512</code>\n<code>/tokencap group 400</code>\n\nمحدوده مجاز: ۳۲ تا ۲۰۴۸ توکن.');
      const scopeMatch = data.match(/^owner:tokencap:scope:(private|group)$/);
      if (scopeMatch) {
        const scope = scopeMatch[1];
        const label = scope === 'private' ? 'خصوصی' : 'گروه‌ها';
        return show(`<b>🧮 سقف خروجی ${label}</b>\n\nمقدار فعلی: <b>${caps[scope]}</b>\nمقدار جدید را انتخاب کن:`, ownerTokenCapKeyboard(scope, caps[scope]));
      }
      const setMatch = data.match(/^owner:tokencap:set:(private|group):(\d+)$/);
      if (setMatch) {
        const [, scope, raw] = setMatch;
        const updated = await setAiTokenCap(scope, Number(raw));
        const label = scope === 'private' ? 'خصوصی' : 'گروه‌ها';
        return show(`✅ سقف خروجی ${label} روی <b>${updated[scope]}</b> توکن ذخیره شد.`, ownerTokenCapScopeKeyboard(updated));
      }
    }
    if (action === 'models' && data === 'owner:models') {
      const screen = await ownerAiProvidersScreen();
      return show(screen.text, screen.keyboard);
    }
    if (data.startsWith('owner:models:provider:')) {
      await ctx.answerCallbackQuery({ text: 'در حال دریافت فهرست مدل‌ها...' }).catch(() => {});
      const provider = data.slice('owner:models:provider:'.length);
      const screen = await ownerAiProviderModelsScreen(provider, 0);
      return show(screen.text, screen.keyboard);
    }
    if (data.startsWith('owner:models:page:')) {
      const match = data.match(/^owner:models:page:(openrouter|manageit|gemini):(\d+)$/);
      if (!match) return show('صفحه‌بندی مدل معتبر نیست.');
      const page = Number(match[2]);
      const screen = await ownerAiProviderModelsScreen(match[1], page);
      return show(screen.text, screen.keyboard);
    }
    if (data.startsWith('owner:models:refresh:')) {
      const provider = data.slice('owner:models:refresh:'.length);
      if (!Object.hasOwn(AI_PROVIDERS, provider)) return show('سرویس انتخاب‌شده معتبر نیست.');
      await ctx.answerCallbackQuery({ text: 'در حال بروزرسانی فهرست مدل‌ها...' }).catch(() => {});
      const refreshed = await refreshProviderModelCatalog(provider);
      const notice = refreshed?.refreshError
        ? 'دریافت زنده ناموفق بود؛ فهرست قبلی حفظ شد.'
        : provider === 'manageit'
          ? 'فهرست ManageIt بروزرسانی شد.'
          : `فهرست ${AI_PROVIDERS[provider].label} بروزرسانی شد.`;
      const screen = await ownerAiProviderModelsScreen(provider, 0, notice);
      return ctx.editMessageText(screen.text, { ...HTML, reply_markup: screen.keyboard });
    }
    if (data.startsWith('owner:models:pick:')) {
      await ctx.answerCallbackQuery({ text: 'در حال بررسی مدل انتخابی...' }).catch(() => {});
      const match = data.match(/^owner:models:pick:(openrouter|manageit|gemini):(\d+)$/);
      if (!match) return show('مدل انتخاب‌شده معتبر نیست.');
      const [, provider, indexText] = match;
      const index = Number(indexText);
      const catalog = await getProviderModelCatalog(provider);
      const selected = Number.isSafeInteger(index) && index >= 0 ? catalog.models?.[index] : null;
      if (!selected) {
        const screen = await ownerAiProviderModelsScreen(provider, 0, 'این مدل در فهرست فعلی پیدا نشد؛ فهرست را بروزرسانی کن.');
        return show(screen.text, screen.keyboard);
      }

      await ctx.answerCallbackQuery({ text: 'در حال آزمایش مدل...' }).catch(() => {});
      const test = provider === 'gemini'
        ? await testSystemGeminiModel({ actorId: ctx.from.id, model: selected.id })
        : await testHostedProviderModel({ provider, model: selected.id });
      if (!test.success) {
        const page = Math.floor(index / OWNER_MODEL_PAGE_SIZE);
        const screen = await ownerAiProviderModelsScreen(provider, page, `❌ مدل ذخیره نشد: ${test.note || 'آزمایش مدل ناموفق بود.'}`);
        return ctx.editMessageText(screen.text, { ...HTML, reply_markup: screen.keyboard });
      }

      try {
        await setPlatformAiModel({ actorId: ctx.from.id, provider, model: selected.id });
      } catch (error) {
        const page = Math.floor(index / OWNER_MODEL_PAGE_SIZE);
        const screen = await ownerAiProviderModelsScreen(provider, page, `❌ مدل ذخیره نشد: ${error.message || 'خطای نامشخص'}`);
        return ctx.editMessageText(screen.text, { ...HTML, reply_markup: screen.keyboard });
      }

      const page = Math.floor(index / OWNER_MODEL_PAGE_SIZE);
      const screen = await ownerAiProviderModelsScreen(provider, page, `✅ مدل ${selected.name} با موفقیت انتخاب شد.`);
      return ctx.editMessageText(screen.text, { ...HTML, reply_markup: screen.keyboard });
    }
    if (action === 'dashboard') return show(T.ownerDashboardText(await ownerDashboard()));
    if (action === 'keys') {
      const rows = await listSystemGeminiKeys();
      return show(`<b>🔑 کلیدهای سیستمی</b>\n\n${rows.map((r) => `<code>#${esc(r.id)}</code> ${esc(r.project_ref)} · ${esc(r.status)}`).join('\n').slice(0, 3400) || 'خالی'}\n\n<code>/geminikey کلید</code>\n<code>/geminikey list</code> · <code>remove ID</code>`);
    }
    if (action === 'shared') return show(await sharedPoolText(ctx.from.id));
    if (action === 'subscriptions') return show(await subscriptionStatusText());
    if (action === 'channel') {
      const rows = await listRequiredChannels();
      const lines = rows.map((r) => `<code>#${esc(r.id)}</code> ${esc(r.title)} · کلیک ${esc(r.clicks)} · عضو ${esc(r.members)}`);
      return show(`<b>🔒 مدیریت کانال‌های قفل</b>\n\n${lines.join('\n') || 'فهرست خالی است.'}\n\n<code>/channels</code> · فهرست\n<code>/channeladd @channel https://t.me/channel</code> · افزودن\n<code>/channelremove ID</code> · حذف\n<code>/channelstats [ID]</code> · آمار`);
    }
    if (Object.hasOwn(T.OWNER_GUIDES, action)) return show(T.OWNER_GUIDES[action]);
    if (action === 'usage') {
      const result = await pool.query(
        `SELECT provider,model,count(DISTINCT request_id)::int AS requests,
                coalesce(sum(input_tokens+output_tokens),0)::bigint AS tokens,
                count(*) FILTER (WHERE status='failed')::int AS failures
         FROM ai_usage WHERE created_at >= date_trunc('day',now() AT TIME ZONE 'Asia/Tehran') AT TIME ZONE 'Asia/Tehran'
         GROUP BY provider,model ORDER BY requests DESC LIMIT 20`
      );
      const lines = result.rows.map((row) => `${row.provider || 'Unknown'} / ${row.model || '-'}: ${row.requests} درخواست، ${row.tokens} توکن، ${row.failures} خطا`);
      return show(`<b>📈 مصرف امروز AI</b>\n\n${lines.length ? lines.map(esc).join('\n') : 'امروز مصرفی ثبت نشده.'}`);
    }
    await ctx.answerCallbackQuery();
  });

  bot.on('chat_member', async (ctx) => {
    await recordChannelMemberUpdate(ctx.update).catch((error) => console.error('[channels] join attribution failed', error.message));
  });

  bot.on('my_chat_member', async (ctx) => {
    const update = ctx.update.my_chat_member;
    const chat = update?.chat;
    const actor = update?.from;
    const status = update?.new_chat_member?.status;
    if (!chat || !actor || !['group', 'supergroup'].includes(chat.type) || !['member', 'administrator'].includes(status)) return;
    await ensureUser(actor);
    await ensureGroup(chat);
    if (await groupOwnerId(chat.id)) return;
    // The Telegram my_chat_member update identifies the person who added Alfredo.
    // That installer becomes the group settings owner; existing ownership is never replaced.
    await pool.query('UPDATE telegram_groups SET group_owner_user_id=$2,updated_at=now() WHERE chat_id=$1 AND group_owner_user_id IS NULL', [chat.id, actor.id]);
    await pool.query("INSERT INTO group_members(chat_id,user_id,role) VALUES($1,$2,'group_owner') ON CONFLICT(chat_id,user_id) DO NOTHING", [chat.id, actor.id]);
  });

  bot.on('message', async (ctx) => {
    const photo = Array.isArray(ctx.message.photo) ? ctx.message.photo.at(-1) : null;
    const text = String(ctx.message.text ?? ctx.message.caption ?? '');
    if (photo && ctx.chat.type === 'private' && ctx.from && !ctx.from.is_bot) {
      if (!(await getPrivateChatAccess(ctx.chat, ctx.from.id))) return;
      return handlePrivateText(ctx, text, { fileId: photo.file_id, mimeType: 'image/jpeg', fileSize: photo.file_size || null });
    }
    if (!text.trim()) return;
    if (ctx.message.text && isBareGeminiApiKeyMessage(ctx.message.text)) return handleApiKey(ctx, ctx.message.text, verifyKey);
    if (ctx.message.text?.startsWith('/')) return;
    if (!ctx.from || ctx.from.is_bot) return;
    const moderationSettings = await getModerationSettings();
    if (moderationSettings.systemEnabled) {
      const addressedToBot = isAddressingAlfredo(ctx.message, bot.botInfo?.username, bot.botInfo?.id);
      const directed = privateChat(ctx) || addressedToBot;
      const targeted = moderationSettings.targetedInsultsEnabled
        && (isTargetedInsult(text, { addressedToBot, privateChat: privateChat(ctx) })
          || (directed && isArgumentBait(text)));
      const moderation = await checkTargetedSpam({
        chatId: ctx.chat.id,
        userId: ctx.from.id,
        targeted,
        repeatText: moderationSettings.repeatSpamEnabled && directed ? text : null,
        warningsEnabled: moderationSettings.warningsEnabled,
        autoMuteEnabled: moderationSettings.automaticMutesEnabled
      });
      if (moderation.action === 'silent') return;
      if (moderation.action === 'warn') {
        if (moderationSettings.warningsEnabled) return ctx.reply('بس دیگه، مغز منم ظرفیت داره!').catch(() => {});
      }
      if (moderation.action === 'mute') {
        if (moderationSettings.warningsEnabled) {
          return ctx.reply('بس دیگه رفیق، این بحث داره دور خودش می‌چرخه! یه کم بعد برمی‌گردم.').catch(() => {});
        }
        return;
      }
    }
    await ensureUser(ctx.from);
    if (ctx.chat.type === 'private') return handlePrivateText(ctx, text);
    return handleGroupText(ctx, text, bot.botInfo);
  });
}
