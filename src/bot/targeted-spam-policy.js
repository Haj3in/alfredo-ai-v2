const WINDOW_MS = 60_000;
const RESET_MS = 24 * 60 * 60_000;
const MUTE_MINUTES = [2, 5, 10];
export const CONVERSATION_THRESHOLD = 7;
const REPEAT_WINDOW_MS = 30_000;
const insult = '(?:احمق|بی[‌ ]?شعور|کثافت|آشغال|نادان|نفهم|عوضی|کیرم|کصکش|کسکش|جاکش|حرومزاده)';
const directInsult = new RegExp('(?:^|\\s)(?:تو\\s+(?:یک\\s+|یه\\s+)?' + insult +
  '|' + insult + '(?:ی|‌ای| هستی| هستی تو))(?:$|[\\s!؟،,.])', 'u');
const standaloneInsult = new RegExp('^(?:(?:الفردو|alfredo)[\\s،,:!]*|)(?:تو\\s+|)' +
  insult + '(?:ی)?[\\s!؟،,.]*$', 'iu');

export function isTargetedInsult(text, { replyToBot = false, addressedToBot = false, privateChat = false } = {}) {
  const value = String(text || '').replace(/ي/g, 'ی').replace(/ك/g, 'ک').trim();
  if (!value || value.length > 500 || /[«»"'\x60]/u.test(value)) return false;
  const addressed = privateChat || replyToBot || addressedToBot;
  return addressed && (directInsult.test(value) || standaloneInsult.test(value));
}

export function isArgumentBait(text) {
  const value = String(text || '').replace(/[يى]/gu, 'ی').replace(/ك/gu, 'ک').trim();
  if (!value || value.length > 200 || /[؟?«»"'`]/u.test(value)) return false;
  return /(?:^|\s)(?:حرف حرف منه|همینه که گفتم|همینی که گفتم|فقط حرف من درسته|تو هیچی نمی‌?فهمی|تو اصلا هیچی نمی‌?فهمی)(?:$|[\s!،,.])/u.test(value);
}

// Keep only a fingerprint of a repeated message in storage.
export function repeatFingerprintText(text) {
  const value = String(text || '').normalize('NFKC').replace(/[يى]/gu, 'ی').replace(/ك/gu, 'ک')
    .replace(/[\u200c\s]+/gu, ' ').trim().toLowerCase();
  if (value.length < 6 || value.length > 300 || /[؟?/]/u.test(value)) return null;
  return value;
}

export function advanceRepeatWindow(previous, hash, now = new Date()) {
  const start = previous?.repeat_started_at ? new Date(previous.repeat_started_at).getTime() : 0;
  const same = hash && hash === previous?.repeat_hash && now.getTime() - start < REPEAT_WINDOW_MS;
  return {
    repeat_hash: hash || null,
    repeat_count: hash ? (same ? Number(previous.repeat_count) + 1 : 1) : 0,
    repeat_started_at: hash ? (same ? previous.repeat_started_at : now) : null
  };
}

export function startConversationMute(previous, now = new Date()) {
  const last = previous?.last_mute_at ? new Date(previous.last_mute_at).getTime() : 0;
  const level = last && now.getTime() - last < RESET_MS ? Number(previous.mute_level || 0) : 0;
  const minutes = MUTE_MINUTES[Math.min(level, MUTE_MINUTES.length - 1)];
  return {
    action: 'mute', minutes,
    state: {
      ...previous, window_started_at: now, last_targeted_at: now, targeted_count: 0, warned: false,
      mute_level: Math.min(level + 1, MUTE_MINUTES.length), last_mute_at: now,
      muted_until: new Date(now.getTime() + minutes * 60_000),
      repeat_hash: null, repeat_count: 0, repeat_started_at: null
    }
  };
}

export function advanceTargetedState(previous, targeted, now = new Date(), {
  autoMuteEnabled = true,
  warningsEnabled = true
} = {}) {
  const time = now.getTime();
  const timestamp = (value) => value ? new Date(value).getTime() : 0;
  if (autoMuteEnabled && timestamp(previous?.muted_until) > time) return { action: 'silent', state: previous };
  if (!targeted) return { action: 'allow', state: null };
  const reset = !previous || time - timestamp(previous.window_started_at) >= WINDOW_MS;
  const state = {
    window_started_at: reset ? now : previous.window_started_at,
    last_targeted_at: now,
    targeted_count: reset ? 1 : Number(previous.targeted_count) + 1,
    warned: reset ? false : previous.warned,
    mute_level: previous && time - timestamp(previous.last_mute_at) < RESET_MS ? Number(previous.mute_level) : 0,
    last_mute_at: previous?.last_mute_at || null,
    muted_until: null
  };
  if (state.targeted_count >= CONVERSATION_THRESHOLD) {
    if (autoMuteEnabled) return startConversationMute(state, now);
    if (warningsEnabled && !state.warned) return { action: 'warn', state: { ...state, warned: true } };
  }
  return { action: 'allow', state };
}

