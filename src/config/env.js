import 'dotenv/config';

const integer = (value, fallback, min, max) => {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isInteger(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
};

export const env = Object.freeze({
  nodeEnv: process.env.NODE_ENV || 'development',
  port: integer(process.env.PORT, 8080, 1, 65535),
  host: process.env.HOST || '0.0.0.0',
  // Altare App Hosting assigns ALTARE_URL automatically; explicit URLs take precedence.
  publicBaseUrl: process.env.PUBLIC_BASE_URL || process.env.ALTARE_URL || '',
  botMode: process.env.BOT_MODE || 'webhook',
  databaseUrl: process.env.DATABASE_URL || '',
  // Altare managed Postgres injects PGSSLMODE=require when attached to an app.
  databaseSsl: process.env.DATABASE_SSL === 'true' || process.env.PGSSLMODE === 'require' || process.env.PGSSLMODE === 'verify-full',
  botToken: process.env.BOT_TOKEN || '',
  ownerId: process.env.BOT_OWNER_ID || '',
  webhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET || '',
  encryptionKey: process.env.CREDENTIALS_ENCRYPTION_KEY || '',
  requiredChannelId: process.env.REQUIRED_CHANNEL_ID || '',
  requiredChannelUrl: process.env.REQUIRED_CHANNEL_URL || '',
  defaultGeminiModel: process.env.DEFAULT_GEMINI_MODEL || 'gemini-3.5-flash-lite',
  openRouterApiKey: process.env.OPENROUTER_API_KEY || '',
  manageItApiKey: process.env.MANAGEIT_API_KEY || '',
  defaultUserDailyLimit: integer(process.env.DEFAULT_USER_DAILY_LIMIT, 30, 0, 1000000),
  defaultGroupDailyLimit: integer(process.env.DEFAULT_GROUP_DAILY_LIMIT, 250, 0, 10000000),
  defaultGlobalDailyLimit: integer(process.env.DEFAULT_GLOBAL_DAILY_LIMIT, 10000, 0, 100000000),
  defaultMemberGroupDailyLimit: integer(process.env.DEFAULT_MEMBER_GROUP_DAILY_LIMIT, 50, 0, 1000000),
  aiRequestTimeoutMs: integer(process.env.AI_REQUEST_TIMEOUT_MS, 25000, 3000, 120000),
  aiMaxOutputTokens: integer(process.env.AI_MAX_OUTPUT_TOKENS, 700, 64, 8192),
  aiQueueConcurrency: integer(process.env.AI_QUEUE_CONCURRENCY, 4, 1, 32),
  aiMaxPendingPerScope: integer(process.env.AI_MAX_PENDING_PER_SCOPE, 5, 1, 100),
  defaultGlobalRpm: integer(process.env.DEFAULT_GLOBAL_RPM, 120, 0, 10000),
  defaultUserRpm: integer(process.env.DEFAULT_USER_RPM, 8, 0, 1000),
  defaultGroupRpm: integer(process.env.DEFAULT_GROUP_RPM, 24, 0, 2000),
  defaultMemberGroupRpm: integer(process.env.DEFAULT_MEMBER_GROUP_RPM, 5, 0, 1000),
  geminiRelayUrl: process.env.GEMINI_RELAY_URL || '',
  geminiRelayToken: process.env.GEMINI_RELAY_TOKEN || '',
  logLevel: process.env.LOG_LEVEL || 'info'
});

export function validateEnvironment() {
  const errors = [];
  if (!env.databaseUrl) errors.push('DATABASE_URL is required');
  if (!['webhook', 'polling'].includes(env.botMode)) errors.push('BOT_MODE must be webhook or polling');
  if (env.botMode === 'webhook' && !env.publicBaseUrl) errors.push('PUBLIC_BASE_URL is required when BOT_MODE=webhook');
  if (!env.botToken) errors.push('BOT_TOKEN is required');
  if (!/^\d{5,20}$/.test(env.ownerId)) errors.push('BOT_OWNER_ID must be the numeric Telegram ID of the platform owner');
  if (env.webhookSecret.length < 32 || !/^[A-Za-z0-9_-]+$/.test(env.webhookSecret)) errors.push('TELEGRAM_WEBHOOK_SECRET must be 32+ characters using only letters, numbers, _ or -');
  if (!env.encryptionKey) errors.push('CREDENTIALS_ENCRYPTION_KEY is required');
  else {
    const validHex = /^[0-9a-f]{64}$/i.test(env.encryptionKey);
    const decoded = Buffer.from(env.encryptionKey, 'base64');
    if (!validHex && decoded.length !== 32) errors.push('CREDENTIALS_ENCRYPTION_KEY must be 32-byte base64 or 64-character hex');
  }
  if (Boolean(env.requiredChannelId) !== Boolean(env.requiredChannelUrl)) errors.push('REQUIRED_CHANNEL_ID and REQUIRED_CHANNEL_URL must be configured together');
  if (env.requiredChannelUrl) {
    try { const channelUrl = new URL(env.requiredChannelUrl); if (channelUrl.protocol !== 'https:' || !['t.me', 'telegram.me'].includes(channelUrl.hostname.toLowerCase())) errors.push('REQUIRED_CHANNEL_URL must be an HTTPS t.me link'); }
    catch { errors.push('REQUIRED_CHANNEL_URL must be a valid HTTPS t.me link'); }
  }
  if (env.publicBaseUrl) {
    try { if (new URL(env.publicBaseUrl).protocol !== 'https:') errors.push('PUBLIC_BASE_URL must use HTTPS'); }
    catch { errors.push('PUBLIC_BASE_URL must be a valid HTTPS URL'); }
  }
  if (Boolean(env.geminiRelayUrl) !== Boolean(env.geminiRelayToken)) errors.push('GEMINI_RELAY_URL and GEMINI_RELAY_TOKEN must be configured together');
  if (env.geminiRelayUrl) {
    try { if (new URL(env.geminiRelayUrl).protocol !== 'https:') errors.push('GEMINI_RELAY_URL must use HTTPS'); }
    catch { errors.push('GEMINI_RELAY_URL must be a valid HTTPS URL'); }
    if (env.geminiRelayToken && env.geminiRelayToken.length < 32) errors.push('GEMINI_RELAY_TOKEN must be at least 32 characters');
  }
  if (errors.length) throw new Error(`Invalid environment:\n- ${errors.join('\n- ')}`);
}
