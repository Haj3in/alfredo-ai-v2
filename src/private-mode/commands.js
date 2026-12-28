import { env } from '../config/env.js';
import { isPlatformOwner } from '../auth/roles.js';
import { HTML, esc } from '../bot/html.js';
import * as service from './service.js';
import { getPrivateChatAccess } from './service.js';
import { getPrivateSettings, setPrivateAiModels } from './settings.js';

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
    const settings = await getPrivateSettings(actorId);
    if (!args.length || (args[0] === 'status' && args.length === 1)) {
      const fallbacks = settings.fallback_ai_models || [];
      return ctx.reply(`مدل خصوصی اصلی: <code>${esc(settings.preferred_ai_model || 'پیش‌فرض')}</code>\nمدل‌های جایگزین: ${fallbacks.length ? fallbacks.map((item) => `<code>${esc(item)}</code>`).join('، ') : 'ندارد'}\nبرای تغییر: <code>/privatemodel set MODEL [FALLBACK1 FALLBACK2]</code>`, HTML);
    }
    if (args[0] !== 'set' || args.length < 2 || args.length > 5) {
      return ctx.reply('فرمت: <code>/privatemodel set MODEL [FALLBACK1] [FALLBACK2] [FALLBACK3]</code>', HTML);
    }
    const selected = await setPrivateAiModels(actorId, { preferredModel: args[1], fallbackModels: args.slice(2) }, grant);
    return ctx.reply(`✅ مدل خصوصی: <code>${esc(selected.preferredModel)}</code>\nجایگزین‌ها: ${selected.fallbackModels.map((item) => `<code>${esc(item)}</code>`).join('، ')}`, HTML);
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
