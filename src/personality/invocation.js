function normalizeText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[\u064A\u0649]/g, 'ی')
    .replace(/[\u0643]/g, 'ک')
    .replace(/[إأٱ]/g, 'ا')
    .replace(/[ًٌٍَُِّْـ]/g, '')
    .replace(/[\u200c\u200f\u202a-\u202e]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasTelegramMention(message, botUsername, botId) {
  const raw = String(message?.text ?? message?.caption ?? '');
  const entities = [
    ...(Array.isArray(message?.entities) ? message.entities : []),
    ...(Array.isArray(message?.caption_entities) ? message.caption_entities : [])
  ];
  const username = String(botUsername || '').replace(/^@/, '').toLowerCase();
  for (const entity of entities) {
    if (entity.type === 'text_mention' && botId && String(entity.user?.id || '') === String(botId)) return true;
    if (entity.type !== 'mention' || !username) continue;
    // Telegram offsets are UTF-16 code units; JS slice uses the same units.
    const token = raw.slice(entity.offset, entity.offset + entity.length);
    if (token.replace(/^@/, '').toLowerCase() === username) return true;
  }
  return Boolean(username && /^[a-z0-9_]{5,32}$/i.test(username)
    && new RegExp('@' + username + '(?=$|[^a-z0-9_])', 'i').test(raw));
}

const BOT_ALIASES = /(^|[^\p{L}\p{N}_])(الفردو\s*جان|آلفردو\s*جان|الفردو\s*جون|آلفردو\s*جون|الفردو|آلفردو|الفریدو|آلفریدو|alfredo\s*ai|alfredo|alfrdo)(?=$|[^\p{L}\p{N}_])/iu;

function isNaturalVocative(text, matchIndex) {
  const before = text.slice(0, matchIndex).trim();
  // A name at the beginning is a direct call; everything after it may be a
  // short greeting or a very long message. Do not inspect/limit the suffix.
  if (!before) return true;

  const cleanLead = before.replace(/[،,.!؟?؛:—-]+\s*$/u, '').trim();
  const opening = /^(?:(?:سلام|درود|هی|خب|ببین|راستی|الو|آقا|اقا|داداش|رفیق|رفقا|دوستان|بچه ها|یه لحظه|یک لحظه|یه دقیقه|یک دقیقه|لطفا|لطفاً|hey|hi|yo|okay|ok|listen|there)\s*){1,8}$/u;
  if (opening.test(cleanLead)) return true;

  // Conversational lead-ins can directly introduce a vocative without punctuation.
  // Avoid \b here: JavaScript word boundaries are unreliable for Persian letters.
  const conversationalLead = /^(?:نظرت چیه|به نظرت|یه سوال دارم|یک سوال دارم|سوال دارم|کمک می کنی|میشه|لطفا|لطفاً)$/u;
  if (before.length <= 42 && (conversationalLead.test(cleanLead) || /[,،.!؟?؛:—-]\s*$/u.test(before))) return true;
  return false;
}

export function isAddressingAlfredo(message, botUsername = '', botId = null) {
  const raw = String(message?.text ?? message?.caption ?? '');
  const text = normalizeText(raw);
  if (botId && String(message?.reply_to_message?.from?.id || '') === String(botId)) return true;
  if (hasTelegramMention(message, botUsername, botId)) return true;
  if (!text) return false;

  const match = BOT_ALIASES.exec(text);
  if (!match) return false;
  const aliasStart = match.index + match[1].length;
  const alias = text.slice(aliasStart, aliasStart + match[0].length - match[1].length);
  const suffix = text.slice(aliasStart + alias.length).trimStart();
  // Avoid treating common food/product phrases such as "Alfredo sauce" as a call.
  if (/^alfredo$/iu.test(alias) && /^(?:sauce|pasta|pizza|chicken|recipe|cheese)\b/iu.test(suffix)) return false;
  return isNaturalVocative(text, aliasStart);
}

export function shouldQueueGroupAI(message, botUsername = '', botId = null) {
  if (message?.chat?.type === 'private') return Boolean(message?.text || message?.caption);
  return isAddressingAlfredo(message, botUsername, botId);
}

export function resolveGroupInvocation({ message, botUsername = '', botId = null, autoEnabled = false, random = Math.random } = {}) {
  if (isAddressingAlfredo(message, botUsername, botId)) return 'direct';
  if (!autoEnabled) return null;
  const text = String(message?.text ?? message?.caption ?? '').trim();
  if (text.length < 24 || text.split(/\s+/u).length < 5 || /^\//u.test(text)) return null;
  if (/(?:فوت(?:\s+کرد|\s+شد)?|درگذشت|از\s+دنیا\s+رفت|مرگ|تسلیت|خودکشی|خودزنی|بیمارستان|بیماری|سرطان|تصادف|خبر\s+(?:بد|ناراحت(?:کننده)?)|طلاق|اخراج|آزار|تجاوز|خشونت|سوگ|عزادار|ورشکستگی)/iu.test(text)) return null;
  return random() < 0.07 ? 'auto' : null;
}
