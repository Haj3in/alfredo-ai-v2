import { createHash } from 'node:crypto';
import { pool } from '../database/pool.js';
import { env } from '../config/env.js';
import { buildPersonalityPrompt } from '../personality/profiles.js';
import { buildPrivatePersonalityPrompt } from '../private-mode/personality.js';
import { buildConversationMessages } from '../memory/context.js';
import { saveConversationTurn, saveLearnedMemories } from '../memory/repository.js';
import { memoryLearningInstruction, parseLearnedReply } from '../memory/learned-facts.js';
import { reserveQuota, finishQuota } from '../quotas/manager.js';
import { generateCompletion } from '../ai/orchestrator.js';
import { maybeGetAd, recordAdImpression } from '../ads/service.js';
import { HTML, esc } from '../bot/html.js';
import { formatAiResponse } from '../bot/format-ai-response.js';
import { checkTargetedSpam } from '../bot/targeted-spam.js';
import { QUOTA_EXCEEDED, AI_UNAVAILABLE } from '../bot/texts.js';
import { claimJob, completeJob, retryJob, enqueueJob, extendJobLock, PRIVATE_AI_JOB } from './repository.js';
import { getUserSettings, getGroupSettings, isBlocked } from '../database/repository.js';
import { getAiTokenCaps } from '../ai/token-caps.js';
import { getPrivateChatAccess } from '../private-mode/service.js';
import { getPrivateSettings } from '../private-mode/settings.js';

// Errors raised around private content may quote it, so only a short code is ever logged or stored.
const errorCode = (error) => (/^[A-Z0-9_]{1,40}$/i.test(String(error?.code || error?.error_code || ''))
  ? String(error.code || error.error_code) : 'unknown');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Search is opt-in per request; ordinary private chat does not trigger web grounding.
function requestsWebResearch(text) {
  const value = String(text || '').toLowerCase();
  return /(?:جست.?وجو|سرچ|تحقیق|بررس(?:ی|ش) کن|منابع(?: معتبر)?|آخرین (?:خبر|وضعیت|اطلاعات)|جدیدترین|امروز|همین الان|اخیراً|خبرهای|fact.?check|research|search the web|look up|latest (?:news|updates)|sources?)/i.test(value);
}
let broadcastBusy = false;

async function reserveAutoGroupAttempt(chatId) {
  const result = await pool.query(
    `UPDATE group_settings SET
       auto_counter_day=(now() AT TIME ZONE 'Asia/Tehran')::date,
       auto_attempts_today=CASE WHEN auto_counter_day IS DISTINCT FROM (now() AT TIME ZONE 'Asia/Tehran')::date THEN 1 ELSE auto_attempts_today+1 END,
       auto_last_attempt_at=now(),updated_at=now()
     WHERE chat_id=$1 AND auto_participation=true
       AND (auto_counter_day IS DISTINCT FROM (now() AT TIME ZONE 'Asia/Tehran')::date OR auto_attempts_today < auto_daily_limit)
       AND (auto_last_attempt_at IS NULL OR auto_last_attempt_at < now()-(auto_cooldown_seconds * interval '1 second'))
     RETURNING auto_attempts_today,auto_daily_limit`, [chatId]
  );
  return result.rowCount > 0;
}

async function ownerAiUnavailableNotice({ userId, chatType, error }) {
  if (chatType !== 'private' || String(userId) !== String(env.ownerId)) return AI_UNAVAILABLE;

  const details = Array.isArray(error?.details) ? error.details.map(String) : [String(error?.message || '')];
  const codes = details.map((item) => {
    const match = item.match(/HTTP[_ ](\\d{3})/i);
    const status = match ? Number(match[1]) : null;
    if (status === 400 && /API_KEY_INVALID|API key not valid|API key expired/i.test(item)) return 401;
    return status;
  }).filter(Boolean);
  const counts = await pool.query(
    `SELECT owner_type,status,count(*)::int AS n
     FROM api_credentials
     WHERE provider='gemini' AND (
       (owner_type='system' AND owner_id='platform') OR
       (owner_type='user' AND owner_id=$1)
     )
     GROUP BY owner_type,status`,
    [String(userId)]
  ).catch(() => ({ rows: [] }));
  const status = {};
  for (const row of counts.rows) status[`${row.owner_type}:${row.status}`] = row.n;
  const active = (status['system:active'] || 0) + (status['user:active'] || 0);
  let diagnosis = 'کلیدهای موجود درخواست را نپذیرفتند؛ از روی پیام عمومی نمی‌شود علت قطعی را حدس زد.';
  let action = 'فهرست مدل‌ها را بروزرسانی و «تست مدل فعال» را اجرا کن.';

  if (!codes.length && details.some((item) => /no usable Gemini key/i.test(item))) {
    diagnosis = 'هیچ کلید Gemini قابل استفاده‌ای برای این درخواست پیدا نشد؛ ممکن است کلید ثبت نشده، نامعتبر یا در Cooldown باشد.';
    action = 'وضعیت کلیدهای سیستمی و کلید شخصی را در پنل مالک بررسی کن.';
  } else if (details.some((item) => /skipped: selected model is not listed/i.test(item))) {
    diagnosis = 'مدل انتخاب‌شده در فهرست بعضی پروژه‌ها نیست و کلیدهای آن پروژه‌ها برای جلوگیری از خطای تکراری کنار گذاشته شدند.';
    action = 'فهرست را دوباره بروزرسانی کن یا مدلی را انتخاب کن که در پروژه‌های بیشتری موجود است.';
  } else if (codes.includes(429)) {
    diagnosis = 'گوگل محدودیت سهمیه یا نرخ درخواست برگردانده است.';
    action = 'بخش Usage پروژه را در Google AI Studio بررسی کن؛ چند کلید از یک پروژه سهمیه جدا ایجاد نمی‌کنند.';
  } else if (codes.includes(403)) {
    diagnosis = 'Google دسترسی پروژه را رد کرده است؛ ممکن است پروژه محدود یا فاقد دسترسی به Gemini API باشد.';
    action = 'وضعیت پروژه و API Key را در Google AI Studio بررسی کن.';
  } else if (codes.includes(404)) {
    diagnosis = 'مدل برای یکی از پروژه‌ها در مسیر تولید پاسخ پیدا نشده یا دسترسی تولید آن وجود ندارد.';
    action = 'فهرست زنده را بروزرسانی کن و فقط مدلی را انتخاب کن که در فهرست کلید فعال دیده می‌شود.';
  } else if (codes.includes(400)) {
    diagnosis = 'گوگل درخواست را نپذیرفته است؛ احتمال ناسازگاری مدل یا پارامترها وجود دارد.';
    action = 'مدل را با دکمه تست بررسی کن؛ کد ۴۰۰ به‌تنهایی نشانه تمام‌شدن سهمیه نیست.';
  } else if (codes.includes(401)) {
    diagnosis = 'احراز هویت API Key رد شده است.';
    action = 'کلید Gemini را در Google AI Studio بررسی و در صورت نیاز با کلید معتبر جایگزین کن.';
  } else if (codes.some((code) => code >= 500)) {
    diagnosis = 'سرویس Gemini خطای موقت سرور داده است.';
    action = 'کمی بعد دوباره تست کن؛ اگر ادامه داشت، لاگ Altare را بررسی می‌کنیم.';
  } else if (details.some((item) => /TIMEOUT|NETWORK/i.test(item))) {
    diagnosis = 'اتصال به سرویس Google Timeout یا خطای شبکه داشته است.';
    action = 'خروجی شبکه و Runtime Logs در Altare را بررسی کن.';
  }

  const codeSummary = [...new Set(codes)].sort((a, b) => a - b).map((code) => `HTTP ${code}`).join('، ') || 'کد HTTP ثبت نشده';
  return [
    '<b>😵 درخواست AI ناموفق بود — گزارش مخصوص مالک</b>',
    '',
    `مدل انتخاب‌شده: <code>${esc(error?.model || 'نامشخص')}</code>`,
    `کلیدهای فعال: ${active} · سیستمی نامعتبر: ${status['system:invalid'] || 0} · در انتظار: ${status['system:cooldown'] || 0}`,
    `کدهای ثبت‌شده: ${esc(codeSummary)}`,
    '',
    `<b>تشخیص احتمالی:</b> ${diagnosis}`,
    `<b>اقدام بعدی:</b> ${action}`,
    '',
    '<i>کلید API یا متن پیام در این گزارش نمایش داده نمی‌شود.</i>'
  ].join('\n');
}

const MAX_PRIVATE_IMAGE_BYTES = 10 * 1024 * 1024;
const ALLOWED_PRIVATE_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']);

async function downloadPrivateTelegramImage(bot, image) {
  const fileId = String(image?.fileId || '');
  if (!fileId || fileId.length > 512) throw Object.assign(new Error('Invalid image reference'), { code: 'INVALID_IMAGE' });
  const file = await bot.api.getFile(fileId);
  if (!file?.file_path || (file.file_size && file.file_size > MAX_PRIVATE_IMAGE_BYTES)) {
    throw Object.assign(new Error('Image exceeds the private vision size limit'), { code: 'IMAGE_TOO_LARGE' });
  }
  const mimeType = ALLOWED_PRIVATE_IMAGE_TYPES.has(String(image.mimeType).toLowerCase()) ? String(image.mimeType).toLowerCase() : 'image/jpeg';
  const url = `https://api.telegram.org/file/bot${env.botToken}/${file.file_path}`;
  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(20000) });
  } catch {
    throw Object.assign(new Error('Telegram image download failed'), { code: 'IMAGE_DOWNLOAD_FAILED' });
  }
  if (!response.ok) throw Object.assign(new Error('Telegram image download failed'), { code: 'IMAGE_DOWNLOAD_FAILED' });
  const buffer = Buffer.from(await response.arrayBuffer());
  if (!buffer.length || buffer.length > MAX_PRIVATE_IMAGE_BYTES) {
    throw Object.assign(new Error('Image exceeds the private vision size limit'), { code: 'IMAGE_TOO_LARGE' });
  }
  return { mimeType, data: buffer.toString('base64') };
}

export async function processAiReply(bot, payload) {
  const { message, userId, chatId, chatType, messageText } = payload;
  const isPrivateProfile = payload.profile === 'private';
  const profile = isPrivateProfile ? 'private' : 'public';
  // A private job runs only under the exact grant it was queued with, and is
  // otherwise dropped. It is never re-run through the public profile.
  const stillAllowed = async () => !isPrivateProfile || (
    chatType === 'private' && String(chatId) === String(userId)
    && Boolean(payload.grant) && (await getPrivateChatAccess(message?.chat, userId)) === payload.grant
  );
  if (!(await stillAllowed())) return;
  if ((await checkTargetedSpam({ chatId, userId, targeted: false })).action === 'silent') return;
  const mode = payload.mode === 'auto' && chatType !== 'private' ? 'auto' : 'direct';
  if (await isBlocked(userId)) return;
  const userSettings = isPrivateProfile ? await getPrivateSettings(userId) : await getUserSettings(userId);
  const groupSettings = chatType === 'private' ? null : await getGroupSettings(chatId);
  if (chatType !== 'private' && mode === 'direct' && groupSettings?.mention_enabled === false) return;
  if (mode === 'auto' && !(await reserveAutoGroupAttempt(chatId))) return;

  const tone = chatType === 'private'
    ? { profile: userSettings.tone_profile, intensity: userSettings.tone_intensity }
    : { profile: groupSettings.tone_profile, intensity: groupSettings.tone_intensity };
  const personality = isPrivateProfile
    ? buildPrivatePersonalityPrompt({ ...tone, displayName: 'Alfredo' })
    : buildPersonalityPrompt({ ...tone, displayName: 'Alfredo' });
  const memoryEnabled = chatType === 'private' || groupSettings?.memory_enabled !== false;
  const messages = await buildConversationMessages({ chat: message.chat, userId, userText: messageText, personality, memoryEnabled, profile, grant: payload.grant });
  if (chatType === 'private') messages.splice(1, 0, { role: 'system', content: memoryLearningInstruction() });
  if (isPrivateProfile && payload.image) {
    let image;
    try {
      image = await downloadPrivateTelegramImage(bot, payload.image);
    } catch (error) {
      if (await stillAllowed()) {
        const notice = error?.code === 'IMAGE_TOO_LARGE'
          ? 'حجم تصویر بیشتر از سقف ۱۰ مگابایت است. لطفاً تصویر کوچک‌تری بفرست.'
          : 'فعلاً نتونستم تصویر رو دریافت کنم. یک‌بار دیگه ارسالش کن.';
        await bot.api.sendMessage(chatId, notice, {
          reply_parameters: { message_id: message.message_id, allow_sending_without_reply: true }
        }).catch(() => {});
      }
      return;
    }
    const userMessage = messages.at(-1);
    userMessage.content = [
      ...(String(userMessage.content || '').trim() ? [{ text: String(userMessage.content).slice(0, 5000) }] : [{ text: 'لطفاً تصویر پیوست‌شده را با دقت تحلیل کن.' }]),
      { type: 'image', mimeType: image.mimeType, data: image.data }
    ];
  }
  const tokenCaps = await getAiTokenCaps();
  const maxOutputTokens = chatType === 'private' ? tokenCaps.private : (mode === 'auto' ? Math.min(tokenCaps.group, 128) : tokenCaps.group);
  // Match Stage 35's Gemini-only group limits; private chats and hosted providers keep their existing caps.
  const geminiMaxOutputTokens = chatType === 'private' ? null : (mode === 'auto' ? 128 : 450);
  if (mode === 'auto') messages.push({ role: 'system', content: 'این پیام بدون منشن یا خطاب مستقیم رسیده است. فقط اگر واقعاً نکته مفید، شوخی طبیعی یا پاسخ اجتماعی مناسبی داری جواب بده؛ اگر سکوت بهتر است، دقیقاً فقط [[NO_REPLY]] برگردان و هیچ متن دیگری ننویس.' });

  if (!(await stillAllowed())) return;
  let reservation;
  try {
    reservation = await reserveQuota({
      userId, chatId, chatType, profile,
      userOverride: userSettings.daily_limit_override,
      groupOverride: groupSettings?.daily_limit_override,
      memberGroupOverride: groupSettings?.member_daily_limit_override,
      estimatedTokens: Math.ceil(messages.reduce((n, item) => n + (typeof item.content === 'string' ? item.content.length : JSON.stringify(item.content).length), 0) / 4) + (payload.image ? 1024 : 0) + Math.max(maxOutputTokens, geminiMaxOutputTokens || 0)
    });
  } catch (error) {
    if (error.code === 'QUOTA_EXCEEDED') {
      await bot.api.sendMessage(chatId, QUOTA_EXCEEDED, { ...HTML, reply_parameters: { message_id: message.message_id, allow_sending_without_reply: true } });
      return;
    }
    throw error;
  }

  let result;
  try {
    // Private content goes only to Gemini, and never through another user's shared key.
    result = await generateCompletion({
      userId, chatId, chatType, messages, maxOutputTokens, geminiMaxOutputTokens,
      ...(isPrivateProfile ? { allowShared: false, allowHosted: false, beforeAttempt: stillAllowed, preferredModel: userSettings.preferred_ai_model || null, fallbackModels: userSettings.fallback_ai_models || [], enableGoogleSearch: requestsWebResearch(messageText) } : {})
    });
  } catch (error) {
    await finishQuota(reservation, { commit: false }).catch(() => {});
    if (!(await stillAllowed())) return;
    console.error('[ai] provider chain exhausted', isPrivateProfile
      ? { profile, code: errorCode(error) }
      : { userId, chatId, details: error.details || error.message });
    const failureNotice = await ownerAiUnavailableNotice({ userId, chatType, error });
    await bot.api.sendMessage(chatId, failureNotice, {
      ...HTML,
      reply_parameters: { message_id: message.message_id, allow_sending_without_reply: true }
    }).catch((sendError) => console.error('[telegram] failed to send provider failure notice', sendError.message));
    return;
  }

  // A user may delete their account or be blocked while a provider call is in
  // flight. Re-check before sending or persisting any result.
  if (await isBlocked(userId) || !(await stillAllowed())) {
    await finishQuota(reservation, { commit: false }).catch(() => {});
    return;
  }

  // One model request is one quota unit, even if the answer cannot be delivered by Telegram.
  await finishQuota(reservation, { commit: true, tokens: result.totalTokens })
    .catch((error) => console.error('[quota] successful model request could not be committed', error.message));
  if (chatType === 'private') {
    const learned = parseLearnedReply(result.answer);
    result.answer = learned.answer || 'ببخشید، نتونستم پاسخ رو درست آماده کنم. دوباره امتحان کن.';
    await saveLearnedMemories({ chat: message.chat, userId, userText: messageText, updates: learned.updates, profile, grant: payload.grant })
      .catch((error) => console.error('[memory] model-proposed save failed', String(error?.code || 'unknown').slice(0, 32)));
  }
  if (mode === 'auto' && String(result.answer || '').trim() === '[[NO_REPLY]]') return;
  const autoReplyHash = mode === 'auto'
    ? createHash('sha256').update(String(result.answer || '').toLowerCase().replace(/\s+/g, ' ').trim()).digest('hex')
    : null;
  if (mode === 'auto' && groupSettings.last_auto_reply_hash === autoReplyHash) return;
  try {
    const chunks = formatAiResponse(result.answer);
    for (const [index, chunk] of chunks.entries()) {
      if (!(await stillAllowed())) return;
      await bot.api.sendMessage(chatId, chunk, {
        ...HTML,
        ...(index === 0 ? { reply_parameters: { message_id: message.message_id, allow_sending_without_reply: true } } : {})
      });
    }
  } catch (error) {
    console.error('[telegram] AI answer delivery failed after successful generation', isPrivateProfile ? errorCode(error) : error);
    return;
  }

  if (mode === 'auto' && autoReplyHash) {
    await pool.query('UPDATE group_settings SET last_auto_reply_hash=$2,updated_at=now() WHERE chat_id=$1', [chatId, autoReplyHash])
      .catch((error) => console.error('[ai] could not save spontaneous reply fingerprint', error.message));
  }
  if (memoryEnabled) {
    await saveConversationTurn(message.chat, userId, messageText, result.answer, profile, payload.grant)
      .catch((error) => console.error('[memory] conversation turn could not be saved', isPrivateProfile ? errorCode(error) : error.message));
  }

  // Ad counters belong to the public profile; the private profile carries no ads.
  if (isPrivateProfile) return;

  try {
    const ad = await maybeGetAd({
      scopeType: chatType === 'private' ? 'private' : 'group',
      scopeId: chatType === 'private' ? userId : chatId,
      optedOut: chatType === 'private' ? userSettings.ads_opt_out === true : groupSettings?.ads_enabled === false
    });
    if (ad) {
      const adUrl = ad.target_url && env.publicBaseUrl
        ? `${env.publicBaseUrl.replace(/\/$/, '')}/r/${ad.id}`
        : ad.target_url;
      const adText = `📢 تبلیغ\n${String(ad.body || '').slice(0, 1000)}${adUrl ? `\n${adUrl}` : ''}`;
      await bot.api.sendMessage(chatId, adText, { disable_web_page_preview: true });
      await recordAdImpression({ scopeType: chatType === 'private' ? 'private' : 'group', scopeId: chatType === 'private' ? userId : chatId, campaignId: ad.id });
    }
  } catch (error) {
    console.error('[ads] sponsored message delivery failed', error.message);
  }
}

async function processBroadcastBatch(bot, payload) {
  const broadcastId = Number(payload.broadcastId);
  const broadcastResult = await pool.query('SELECT status,message FROM broadcasts WHERE id=$1', [broadcastId]);
  if (!broadcastResult.rowCount || broadcastResult.rows[0].status === 'cancelled') return;
  const message = broadcastResult.rows[0].message;
  await pool.query("UPDATE broadcasts SET status='running' WHERE id=$1 AND status='queued'", [broadcastId]);

  const { withTransaction } = await import('../database/pool.js');
  const recipients = await withTransaction(async (client) => {
    // Recover recipients abandoned by a process that died after claiming its batch.
    await client.query(
      "UPDATE broadcast_recipients SET status='pending',updated_at=now() WHERE broadcast_id=$1 AND status='sending' AND updated_at < now()-interval '2 minutes'",
      [broadcastId]
    );
    const selected = await client.query(
      `SELECT chat_id FROM broadcast_recipients
       WHERE broadcast_id=$1 AND status='pending'
       ORDER BY chat_id LIMIT 20 FOR UPDATE SKIP LOCKED`, [broadcastId]
    );
    if (selected.rowCount) {
      await client.query(
        `UPDATE broadcast_recipients SET status='sending',updated_at=now()
         WHERE broadcast_id=$1 AND chat_id = ANY($2::bigint[])`,
        [broadcastId, selected.rows.map((row) => row.chat_id)]
      );
    }
    return selected;
  });

  if (!recipients.rowCount) {
    const counts = await pool.query(
      `SELECT count(*) FILTER (WHERE status='pending')::int AS pending,
              count(*) FILTER (WHERE status='sending')::int AS sending
       FROM broadcast_recipients WHERE broadcast_id=$1`, [broadcastId]
    );
    const pending = counts.rows[0].pending;
    const sending = counts.rows[0].sending;
    if (pending > 0 || sending > 0) {
      await enqueueJob('broadcast_batch', { broadcastId }, new Date(Date.now() + 30000));
      return;
    }
    await pool.query("UPDATE broadcasts SET status='done',completed_at=now() WHERE id=$1 AND status<>'cancelled'", [broadcastId]);
    return;
  }

  for (const [index, recipient] of recipients.rows.entries()) {
    const liveStatus = await pool.query('SELECT status FROM broadcasts WHERE id=$1', [broadcastId]);
    if (!liveStatus.rowCount || liveStatus.rows[0].status === 'cancelled') {
      const remainingIds = recipients.rows.slice(index).map((item) => item.chat_id);
      if (remainingIds.length) {
        await pool.query("UPDATE broadcast_recipients SET status='skipped',updated_at=now() WHERE broadcast_id=$1 AND chat_id=ANY($2::bigint[]) AND status='sending'", [broadcastId, remainingIds]);
      }
      return;
    }
    try {
      await bot.api.sendMessage(recipient.chat_id, message, { disable_web_page_preview: true });
      await pool.query("UPDATE broadcast_recipients SET status='sent',updated_at=now() WHERE broadcast_id=$1 AND chat_id=$2", [broadcastId, recipient.chat_id]);
      await pool.query('UPDATE broadcasts SET sent_count=sent_count+1 WHERE id=$1', [broadcastId]);
    } catch (error) {
      const retryAfter = Number(error?.parameters?.retry_after || error?.error?.parameters?.retry_after || 0);
      if (retryAfter > 0) {
        const retryIds = recipients.rows.slice(index).map((item) => item.chat_id);
        await pool.query(
          "UPDATE broadcast_recipients SET status='pending',updated_at=now() WHERE broadcast_id=$1 AND chat_id=ANY($2::bigint[]) AND status='sending'",
          [broadcastId, retryIds]
        );
        await enqueueJob('broadcast_batch', { broadcastId }, new Date(Date.now() + (retryAfter + 1) * 1000));
        return;
      }
      await pool.query("UPDATE broadcast_recipients SET status='failed',last_error=$3,updated_at=now() WHERE broadcast_id=$1 AND chat_id=$2", [broadcastId, recipient.chat_id, String(error.message || error).slice(0, 500)]);
      await pool.query('UPDATE broadcasts SET failed_count=failed_count+1 WHERE id=$1', [broadcastId]);
    }
    await sleep(45);
  }

  const remaining = await pool.query(
    "SELECT count(*)::int AS n FROM broadcast_recipients WHERE broadcast_id=$1 AND status IN ('pending','sending')", [broadcastId]
  );
  if (remaining.rows[0].n > 0) {
    await enqueueJob('broadcast_batch', { broadcastId }, new Date(Date.now() + 1000));
  } else {
    await pool.query("UPDATE broadcasts SET status='done',completed_at=now() WHERE id=$1 AND status<>'cancelled'", [broadcastId]);
  }
}

async function processOne(bot) {
  const job = await claimJob();
  if (!job) return false;
  const isBroadcast = job.job_type === 'broadcast_batch';
  if (isBroadcast && broadcastBusy) {
    await pool.query("UPDATE jobs SET status='pending',run_at=now()+interval '5 seconds',locked_until=NULL,attempts=GREATEST(0,attempts-1) WHERE id=$1", [job.id]);
    return true;
  }
  const lockTimer = setInterval(() => {
    extendJobLock(job.id).catch((error) => console.error(`[queue] could not extend job lock ${job.id}`, error.message));
  }, 30000);
  lockTimer.unref?.();
  if (isBroadcast) broadcastBusy = true;
  try {
    if (job.job_type === 'ai_reply') await processAiReply(bot, job.payload);
    else if (job.job_type === PRIVATE_AI_JOB) await processAiReply(bot, { ...job.payload, profile: 'private' });
    else if (isBroadcast) await processBroadcastBatch(bot, job.payload);
    else throw new Error(`Unknown job type: ${job.job_type}`);
    await completeJob(job.id);
  } catch (error) {
    const privateJob = job.job_type === PRIVATE_AI_JOB;
    const safeError = privateJob ? new Error(errorCode(error)) : error;
    console.error(`[queue] job ${job.id} (${job.job_type}) failed`, privateJob ? safeError.message : error);
    await retryJob(job.id, safeError, Math.min(60, 2 ** Math.min(job.attempts, 5)));
  } finally {
    clearInterval(lockTimer);
    if (isBroadcast) broadcastBusy = false;
  }
  return true;
}

export function startQueueWorker(bot) {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      const results = await Promise.allSettled(Array.from({ length: env.aiQueueConcurrency }, () => processOne(bot)));
      for (const result of results) if (result.status === 'rejected') console.error('[queue] worker task rejected', result.reason);
    } catch (error) {
      console.error('[queue] worker loop failed', error);
    } finally { busy = false; }
  }, 350);
  timer.unref?.();
  return () => clearInterval(timer);
}
