const ALIASES = [
  'الفردو جان', 'آلفردو جان', 'الفردو جون', 'آلفردو جون',
  'الفردو', 'آلفردو', 'alfredo ai', 'alfredo', 'alfrdo'
];

function normalizeText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[\u064A]/g, 'ی')
    .replace(/[\u0643]/g, 'ک')
    .replace(/[إأٱ]/g, 'ا')
    .replace(/[ًٌٍَُِّْـ]/g, '')
    .replace(/[\u200c]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isNaturalVocative(text, matchIndex, matchLength) {
  const before = text.slice(0, matchIndex).trim();
  const after = text.slice(matchIndex + matchLength).trim();
  const acceptedPrefixes = /^(?:(?:سلام|هی|خب|ببین|راستی|الو|آقا|اقا|داداش|رفیق|یه سوال دارم|یک سوال دارم|سوال دارم|یه چیزی بپرسم|میشه|می شه|می تونی|به نظرت|نظرت چیه|لطفا|hey|hi|yo|okay|ok|listen|there)\s*){1,5}$/u;
  const directSuffix = /^(?:جان|جون|عزیز|عزیزم|بیا|ببین|گوش کن|به نظرت|نظرت چیه|نظرت|چی میگی|چی فکر می کنی|جواب بده|بگو|بهم بگو|کمک کن|کمکم کن|کمک می کنی|یه نظری|یه نظر|یه نگاه|یه راهنمایی|این کد|اینو ببین|یه چیزی|یه سوال|یک سوال|چطوری|آنلاین هستی|حواست هست|میشه|می تونی|can you|could you|tell me|help me|please|what do you think|why|how|,|،|!|\?|؟|\.)/u;
  if (acceptedPrefixes.test(before)) return true;
  if (!before) return !after || directSuffix.test(after);
  if (/[,،.!؟?؛:—-]\s*$/.test(text.slice(0, matchIndex))) return true;
  return directSuffix.test(after);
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
    // Telegram entity offsets and lengths are UTF-16 code units; JS slice uses the same units.
    const token = raw.slice(entity.offset, entity.offset + entity.length);
    if (token.replace(/^@/, '').toLowerCase() === username) return true;
  }
  // Fallback for clients/updates that omit entities, but only match a complete username token.
  return Boolean(username && /^[a-z0-9_]{5,32}$/i.test(username)
    && new RegExp(`@\\${username}(?=$|[^a-z0-9_])`, 'i').test(raw));
}

export function isAddressingAlfredo(message, botUsername = '', botId = null) {
  const raw = String(message?.text ?? message?.caption ?? '');
  const text = normalizeText(raw);
  if (botId && String(message?.reply_to_message?.from?.id || '') === String(botId)) return true;
  if (hasTelegramMention(message, botUsername, botId)) return true;
  if (!text) return false;
  const aliasPattern = /(^|[^\\p{L}\\p{N}_])(الفردو جان|آلفردو جان|الفردو جون|آلفردو جون|الفردو|آلفردو|alfredo ai|alfredo|alfrdo)(?=$|[^\\p{L}\\p{N}_])/iu;
  const match = aliasPattern.exec(text);
  if (!match) return false;
  const matchIndex = match.index + match[1].length;
  return isNaturalVocative(text, matchIndex, match[2].length);
}

export function shouldQueueGroupAI(message, botUsername = '', botId = null) {
  if (message?.chat?.type === 'private') return Boolean(message?.text || message?.caption);
  return isAddressingAlfredo(message, botUsername, botId);
}

export function resolveGroupInvocation({ message, botUsername = '', botId = null, autoEnabled = false, random = Math.random } = {}) {
  if (isAddressingAlfredo(message, botUsername, botId)) return 'direct';
  if (!autoEnabled) return null;
  const text = String(message?.text ?? message?.caption ?? '').trim();
  if (text.length < 24 || text.split(/\\s+/u).length < 5 || /^\\//u.test(text)) return null;
  if (/(?:فوت(?:\\s+کرد|\\s+شد)?|درگذشت|از\\s+دنیا\\s+رفت|مرگ|تسلیت|خودکشی|خودزنی|بیمارستان|بیماری|سرطان|تصادف|خبر\\s+(?:بد|ناراحت(?:کننده)?)|طلاق|اخراج|آزار|تجاوز|خشونت|سوگ|عزادار|ورشکستگی)/iu.test(text)) return null;
  return random() < 0.07 ? 'auto' : null;
}
