import { env } from '../config/env.js';
import { isPlatformOwner } from '../auth/roles.js';
import { HTML, esc } from '../bot/html.js';
import * as service from './service.js';
import { getPrivateChatAccess } from './service.js';
import { getPrivateSettings, setPrivateAiModels } from './settings.js';
import { getProviderModelCatalog } from '../ai/model-picker.js';
import { testSystemGeminiModel } from '../ai/model-catalog.js';
import { validatePrivateModelSelection } from './model-manager.js';

const USAGE = [
  '<code>/privatemode status</code> · <code>on</code> · <code>off</code>',
  '<code>/privateadd TELEGRAM_ID</code>',
  '<code>/privateremove TELEGRAM_ID</code>',
  '<code>/privateuser TELEGRAM_ID on|off</code>',
  '<code>/privateusers</code>'
].join('\n');

async function reply(ctx, command, args) {
  const actorId = ctx.from.id;
  const usage = () => ctx.reply(USAGE, HTML);
  if (command === 'privatemodel') {
    const grant = await getPrivateChatAccess(ctx.chat, actorId);
    if (!grant) return ctx.reply('اول Private Mode رو روشن کن.');

    if (args[0] === 'list') {
      if (args.length > 2 || (args[1] && args[1] !== 'refresh')) {
        return ctx.reply('فرمت: <code>/privatemodel list [refresh]</code>', HTML);
      }
      let catalog;
      try {
        catalog = await getProviderModelCatalog('gemini', { refresh: args[1] === 'refresh' });
      } catch {
        return ctx.reply('دریافت فهرست مدل‌ها با خطا روبه‌رو شد؛ وضعیت کلیدهای سیستمی و اتصال سرور را بررسی کن.');
      }
      if (!(await getPrivateChatAccess(ctx.chat, actorId))) return ctx.reply('دسترسی Private Mode دیگر فعال نیست.');
      const models = (catalog.models || []).filter((model) => model.selectable === true);
      if (!models.length) {
        return ctx.reply('فهرست مدل‌های Gemini در دسترس نیست. وجود کلید سیستمی فعال را بررسی کن و دوباره <code>/privatemodel list refresh</code> را بزن.', HTML);
      }
      const lines = models.slice(0, 20).map((model, index) =>
        `${index + 1}. <code>${esc(model.id)}</code> — ${esc(model.name || model.id)}`);
      const refreshed = catalog.refreshed_at ? new Date(catalog.refreshed_at).toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' }) : 'نامشخص';
      const tail = models.length > 20 ? `\n... و ${models.length - 20} مدل دیگر` : '';
      return ctx.reply(`مدل‌های متنی قابل انتخاب Gemini (${models.length}):\n${lines.join('\n')}${tail}\n\nآخرین بروزرسانی: ${esc(refreshed)}\nبرای تازه‌سازی: <code>/privatemodel list refresh</code>`, HTML);
    }

    if (args[0] === 'test') {
      if (args.length !== 2) return ctx.reply('فرمت: <code>/privatemodel test MODEL</code>', HTML);
      if (!(await getPrivateChatAccess(ctx.chat, actorId))) return ctx.reply('دسترسی Private Mode دیگر فعال نیست.');
      let result;
      try {
        result = await testSystemGeminiModel({ actorId, model: args[1] });
      } catch {
        return ctx.reply('اجرای تست مدل با خطای داخلی روبه‌رو شد؛ گزارش سرور را بررسی کن.');
      }
      if (!(await getPrivateChatAccess(ctx.chat, actorId))) return ctx.reply('دسترسی Private Mode دیگر فعال نیست.');
      return ctx.reply(result.success
        ? `✅ تست واقعی مدل موفق بود: <code>${esc(result.model)}</code>`
        : `❌ تست مدل ناموفق بود. ${esc(result.note || 'خطای نامشخص')}`, HTML);
    }

    const settings = await getPrivateSettings(actorId);
    if (!args.length || (args[0] === 'status' && args.length === 1)) {
      const fallbacks = settings.fallback_ai_models || [];
      return ctx.reply(`مدل خصوصی اصلی: <code>${esc(settings.preferred_ai_model || 'پیش‌فرض')}</code>\nمدل‌های جایگزین: ${fallbacks.length ? fallbacks.map((item) => `<code>${esc(item)}</code>`).join('، ') : 'ندارد'}\nفرمان‌ها: <code>/privatemodel list</code> · <code>/privatemodel test MODEL</code> · <code>/privatemodel set MODEL [FALLBACK1 FALLBACK2]</code>`, HTML);
    }
    if (args[0] !== 'set' || args.length < 2 || args.length > 5) {
      return ctx.reply('فرمت: <code>/privatemodel set MODEL [FALLBACK1] [FALLBACK2] [FALLBACK3]</code>', HTML);
    }
    try {
      const catalog = await getProviderModelCatalog('gemini');
      const validation = validatePrivateModelSelection({
        preferredModel: args[1],
        fallbackModels: args.slice(2),
        catalog
      });
      if (!validation.valid) {
        return ctx.reply(`این مدل‌ها در کاتالوگ فعلی Gemini قابل انتخاب نیستند: ${validation.unavailable.map((item) => `<code>${esc(item)}</code>`).join('، ')}\nابتدا <code>/privatemodel list refresh</code> را اجرا کن.`, HTML);
      }
      const selected = await setPrivateAiModels(actorId, { preferredModel: args[1], fallbackModels: args.slice(2) }, grant);
      return ctx.reply(`✅ مدل خصوصی: <code>${esc(selected.preferredModel)}</code>\nجایگزین‌ها: ${selected.fallbackModels.map((item) => `<code>${esc(item)}</code>`).join('، ') || 'ندارد'}`, HTML);
    } catch (error) {
      return ctx.reply(`تنظیم مدل انجام نشد: ${esc(error.message || 'خطای نامشخص')}`, HTML);
    }
  }
  if (command === 'privatemode') {
    const [action = 'status', ...rest] = args;
    if (rest.length || !['status', 'on', 'off'].includes(action)) return usage();
    if (action !== 'status') await service.setPrivateMode({ actorId, enabled: action === 'on' });
    const status = await service.getPrivateModeStatus({ actorId });
    return ctx.reply(`<b>🔐 Private Mode: ${status.enabled ? 'روشن' : 'خاموش'}</b>\nکاربران مجاز: ${status.active} فعال از ${status.total}`, HTML);
  }
  if (command === 'privateusers') {
    const rows = await service.listPrivateUsers({ actorId });
    return ctx.reply(rows.length
      ? rows.map((row) => `<code>${esc(row.user_id)}</code> ${row.enabled ? '🟢 فعال' : '⚫ خاموش'}`).join('\n')
      : 'فهرست خالیه.', HTML);
  }
  const [userId, mode] = args;
  if (!/^[1-9]\d{4,19}$/.test(userId || '')) return usage();
  if (args.length !== (command === 'privateuser' ? 2 : 1)) return usage();
  if (command === 'privateuser' && !['on', 'off'].includes(mode)) return usage();
  if (isPlatformOwner(userId, env.ownerId)) return ctx.reply('مالک همیشه جزو مجازهاست؛ برای قطع کلی از /privatemode off استفاده کن.');
  if (command === 'privateadd') {
    await service.addPrivateUser({ actorId, userId });
    return ctx.reply(`✅ <code>${esc(userId)}</code> مجاز شد.`, HTML);
  }
  const found = command === 'privateremove'
    ? await service.removePrivateUser({ actorId, userId })
    : await service.setPrivateUserEnabled({ actorId, userId, enabled: mode === 'on' });
  if (!found) return ctx.reply('این شناسه در فهرست نیست.');
  return ctx.reply(command === 'privateremove' || mode === 'off'
    ? `⛔ دسترسی <code>${esc(userId)}</code> قطع شد.`
    : `✅ دسترسی <code>${esc(userId)}</code> فعال شد.`, HTML);
}

/**
 * Anyone but the owner in private chat falls through to next(), so these commands
 * behave exactly like unknown ones and nothing reveals that they exist.
 */
export function registerPrivateModeCommands(bot) {
  for (const command of ['privatemode', 'privateadd', 'privateremove', 'privateusers', 'privateuser', 'privatemodel']) {
    bot.command(command, (ctx, next) => {
      if (ctx.chat?.type !== 'private' || !isPlatformOwner(ctx.from?.id, env.ownerId)) return next();
      return reply(ctx, command, String(ctx.match || '').trim().split(/\s+/).filter(Boolean));
    });
  }
}
