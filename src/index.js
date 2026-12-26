import Fastify from 'fastify';
import { Bot } from 'grammy';
import { env, validateEnvironment } from './config/env.js';
import { pool } from './database/pool.js';
import { migrate } from './database/migrate.js';
import { registerHandlers } from './bot/handlers.js';
import { startQueueWorker } from './queue/worker.js';
import { releaseStaleQuotaReservations } from './quotas/manager.js';

validateEnvironment();
await migrate();

const bot = new Bot(env.botToken);
await bot.init();
registerHandlers(bot);
function appLoggerWarn(error) { console.warn('[telegram] owner command scope could not be registered yet:', error.message); }

await bot.api.setMyCommands([
  { command: 'start', description: 'شروع و راه‌اندازی Alfredo' },
  { command: 'help', description: 'راهنمای استفاده' },
  { command: 'bind', description: 'اتصال گروه به Alfredo' },
  { command: 'settings', description: 'تنظیمات شخصی' },
  { command: 'groupsettings', description: 'تنظیمات گروه' },
  { command: 'usage', description: 'مشاهده سهمیه و مصرف' },
  { command: 'memory', description: 'مشاهده حافظه' },
  { command: 'privacy', description: 'حریم خصوصی و داده‌ها' },
  { command: 'clearhistory', description: 'پاک‌کردن تاریخچه گفتگو' },
  { command: 'remember', description: 'ثبت مورد در حافظه' },
  { command: 'forget', description: 'حذف حافظه' },
  { command: 'setapikey', description: 'اتصال Gemini شخصی' },
  { command: 'setopenrouter', description: 'اتصال OpenRouter شخصی' },
  { command: 'mykeys', description: 'نمایش APIهای شخصی' },
  { command: 'delapikey', description: 'حذف API شخصی' },
  { command: 'setgroupapikey', description: 'اتصال API اختصاصی گروه' },
  { command: 'groupkeys', description: 'نمایش کلیدهای گروه' },
  { command: 'delgroupkey', description: 'حذف کلید گروه' },
  { command: 'deleteaccount', description: 'حذف حساب و داده‌های شخصی' },
  { command: 'ads', description: 'تنظیم تبلیغات' }
]);
await bot.api.setMyCommands([
  { command: 'owner', description: 'پنل مالک Alfredo' },
  { command: 'user', description: 'مشاهده حساب کاربر' },
  { command: 'block', description: 'مسدودسازی کاربر' },
  { command: 'unblock', description: 'رفع مسدودی کاربر' },
  { command: 'geminikey', description: 'مدیریت Gemini Key Pool' },
  { command: 'quota', description: 'تنظیم سهمیه‌ها' },
  { command: 'setchannel', description: 'مدیریت قفل کانال' },
  { command: 'broadcast', description: 'پیام همگانی کاربران' },
  { command: 'broadcastgroups', description: 'پیام همگانی گروه‌ها' },
  { command: 'broadcastcancel', description: 'توقف پیام همگانی' },
  { command: 'ad', description: 'مدیریت تبلیغات' }
], { scope: { type: 'chat', chat_id: Number(env.ownerId) } }).catch((error) => appLoggerWarn(error));

const app = Fastify({ logger: { level: env.logLevel }, bodyLimit: 1024 * 1024 });
app.get('/health', async (_request, reply) => {
  try {
    await pool.query('SELECT 1');
    return {
      status: 'ok',
      service: 'Alfredo AI V2',
      version: '2.0.0-alpha.1',
      database: 'connected',
      botMode: env.botMode,
      time: new Date().toISOString()
    };
  } catch (error) {
    app.log.error({ err: error }, 'health check could not reach PostgreSQL');
    reply.code(503);
    return { status: 'degraded', database: 'unavailable', time: new Date().toISOString() };
  }
});


app.get('/r/:campaignId', async (request, reply) => {
  const campaignId = Number(request.params.campaignId);
  if (!Number.isSafeInteger(campaignId) || campaignId < 1) return reply.code(404).send('Not found');
  const result = await pool.query(
    `UPDATE ad_campaigns SET clicks=clicks+1
     WHERE id=$1 AND enabled=true AND target_url IS NOT NULL
       AND (starts_at IS NULL OR starts_at<=now())
       AND (ends_at IS NULL OR ends_at>now())
     RETURNING target_url`, [campaignId]
  );
  if (!result.rowCount) return reply.code(404).send('Advertisement unavailable');
  return reply.redirect(302, result.rows[0].target_url);
});

app.post('/telegram', async (request, reply) => {
  const secret = request.headers['x-telegram-bot-api-secret-token'];
  if (secret !== env.webhookSecret) return reply.code(401).send({ ok: false });
  const update = request.body;
  if (!update || !Number.isInteger(update.update_id)) return reply.code(400).send({ ok: false });
  const inserted = await pool.query(
    'INSERT INTO processed_updates(update_id) VALUES($1) ON CONFLICT DO NOTHING',
    [update.update_id]
  );
  if (!inserted.rowCount) return reply.code(200).send({ ok: true, duplicate: true });
  try {
    await bot.handleUpdate(update);
    return reply.code(200).send({ ok: true });
  } catch (error) {
    // Handlers can already have emitted Telegram messages or enqueued durable jobs.
    // Keep the update idempotency marker and acknowledge the webhook to avoid duplicate side effects.
    request.log.error({ err: error, updateId: update.update_id }, 'Telegram update failed after deduplication');
    return reply.code(200).send({ ok: true, failed: true });
  }
});

const stopWorker = startQueueWorker(bot);
const cleanupTimer = setInterval(() => {
  pool.query("DELETE FROM processed_updates WHERE processed_at < now()-interval '7 days'").catch((error) => app.log.warn({ err: error }, 'update cleanup failed'));
  pool.query("DELETE FROM quota_minute_buckets WHERE bucket_minute < now()-interval '2 hours'").catch((error) => app.log.warn({ err: error }, 'minute quota cleanup failed'));
  pool.query("DELETE FROM quota_buckets WHERE bucket_day < (now() AT TIME ZONE 'Asia/Tehran')::date - 90").catch((error) => app.log.warn({ err: error }, 'daily quota cleanup failed'));
  releaseStaleQuotaReservations({ ageMinutes: 10, limit: 250 }).catch((error) => app.log.warn({ err: error }, 'stale quota reservation release failed'));
  pool.query("DELETE FROM quota_reservations WHERE status <> 'reserved' AND created_at < now()-interval '90 days'").catch((error) => app.log.warn({ err: error }, 'quota reservation cleanup failed'));
  pool.query("DELETE FROM ai_usage WHERE created_at < now()-interval '180 days'").catch((error) => app.log.warn({ err: error }, 'AI usage cleanup failed'));
  pool.query("DELETE FROM broadcast_recipients WHERE status IN ('sent','failed','skipped') AND updated_at < now()-interval '180 days'").catch((error) => app.log.warn({ err: error }, 'broadcast cleanup failed'));
  pool.query("DELETE FROM jobs WHERE status IN ('done','failed') AND completed_at < now()-interval '30 days'").catch((error) => app.log.warn({ err: error }, 'job cleanup failed'));
}, 60 * 60 * 1000);
cleanupTimer.unref?.();
await app.listen({ host: env.host, port: env.port });
app.log.info(`Alfredo AI V2 listening on ${env.host}:${env.port}`);
const mode = env.botMode;
if (mode === 'polling') {
  void bot.start({ onStart: (info) => app.log.info(`Polling as @${info.username}`) });
} else if (env.publicBaseUrl) {
  const webhookUrl = `${env.publicBaseUrl.replace(/\/$/, '')}/telegram`;
  await bot.api.setWebhook(webhookUrl, {
    secret_token: env.webhookSecret,
    allowed_updates: ['message', 'callback_query'],
    drop_pending_updates: false,
    max_connections: 40
  });
  app.log.info(`Webhook configured: ${webhookUrl}`);
}

async function shutdown(signal) {
  app.log.info(`Received ${signal}; shutting down`);
  stopWorker();
  clearInterval(cleanupTimer);
  await app.close().catch(() => {});
  await bot.stop().catch(() => {});
  await pool.end();
  process.exit(0);
}
process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));
