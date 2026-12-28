const WINDOW_MS = 60_000;
const RESET_MS = 24 * 60 * 60_000;
const MUTE_MINUTES = [2, 5, 10];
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

export function advanceTargetedState(previous, targeted, now = new Date()) {
  const time = now.getTime();
  const timestamp = (value) => value ? new Date(value).getTime() : 0;
  if (timestamp(previous?.muted_until) > time) return { action: 'silent', state: previous };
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
  if (!state.warned && state.targeted_count >= 3) {
    state.warned = true;
    state.targeted_count = 0;
    return { action: 'warn', state };
  }
  if (state.warned && state.targeted_count >= 2) {
    const minutes = MUTE_MINUTES[Math.min(state.mute_level, MUTE_MINUTES.length - 1)];
    state.mute_level = Math.min(state.mute_level + 1, MUTE_MINUTES.length);
    state.last_mute_at = now;
    state.muted_until = new Date(time + minutes * 60_000);
    state.targeted_count = 0;
    state.warned = false;
    return { action: 'mute', minutes, state };
  }
  return { action: 'allow', state };
}

