import { saveMemory } from './repository.js';

// Deterministic capture of stable, first-person facts. We never infer facts
// from the assistant's own reply; only the user's actual message is stored.
const profession = '(?:دانشجو(?:ی)?|دانش.?آموز|حسابدار|برنامه.?نویس|طراح|مهندس|پزشک|دکتر|پرستار|راننده|فروشنده|تاجر|فریلنسر|تریدر|معامله.?گر|مترجم|کارمند|مدیر|معلم|استاد|عکاس|وکیل|آشپز|مکانیک|گرافیست|حسابرس|اقتصاددان)';
const rules = [
  // An explicit request to remember takes priority over all heuristics.
  { category: 'context', re: /(?:یادت\s*(?:باشه|بمونه)|اینو\s*یادت\s*بمونه|این\s*رو\s*یادت\s*باشه|به\s*خاطر\s*بسپار|ذخیره\s*کن|یادداشت\s*کن)\s*[:：،-]?\s*(.{5,400})$/iu },
  // Work, occupation, and study status in common conversational Persian forms.
  { category: 'context', re: new RegExp('(?:^|[،,؛]\\s*)((?:من\\s+)?(?:' + profession + ')[^.!؟\\n]{0,110})', 'iu') },
  { category: 'context', re: /(?:^|[،,؛]\s*)((?:من\s+)?(?:شغلم|شغل من|کارم|کار من)\s*(?:در زمینه\s+|به عنوان\s+|[:：=-]\s*)?[^.!؟\n]{2,120})/iu },
  { category: 'context', re: /(?:^|[،,؛]\s*)((?:من\s+)?(?:به عنوان|در نقش)\s+[^.!؟\n]{2,100}\s+(?:کار\s+می[‌ ]?کنم|فعالیت\s+می[‌ ]?کنم))/iu },
  { category: 'context', re: /(?:^|[،,؛]\s*)((?:من\s+)?(?:در|توی|تو)\s+[^.!؟\n]{2,100}\s+(?:کار\s+می[‌ ]?کنم|مشغول\s+کارم))/iu },
  { category: 'context', re: /(?:^|[،,؛]\s*)((?:من\s+)?[^.!؟\n]{2,90}\s+(?:می[‌ ]?خونم|تحصیل\s+می[‌ ]?کنم|درس\s+می[‌ ]?خونم))/iu },
  { category: 'preference', re: /(?:^|[،,؛]\s*)((?:اسمم|نامم)\s+(?:رو|را)?\s*[\p{L}\s-]{2,60})$/iu },
  { category: 'context', re: /(?:^|[،,؛]\s*)((?:من\s+)?(?:تو|در)\s+[^.!؟\n]{2,80}\s+زندگی\s+می(?:کنم|کنیم))$/iu },
  { category: 'interest', re: /(?:^|[،,؛]\s*)((?:من\s+)?(?:علاقه\s+دارم\s+به|عاشق\s+)[^.!؟\n]{3,180})$/iu },
  { category: 'interest', re: /(?:^|[،,؛]\s*)((?:من\s+)?از\s+.{2,120}?\s+خوشم\s+می(?:اد|آید|اد))$/iu },
  { category: 'project', re: /(?:^|[،,؛]\s*)((?:من\s+)?(?:دارم\s+روی|مشغول\s+(?:ساختن|توسعه)\s+)[^.!؟\n]{3,180})$/iu },
  { category: 'preference', re: /(?:^|[،,؛]\s*)((?:من\s+)?(?:ترجیح\s+می(?:دم|دهم)|بیشتر\s+دوست\s+دارم)\s+[^.!؟\n]{3,180})$/iu }
];

function cleanFact(value) {
  return String(value || '')
    .replace(/^[\s،,:؛-]+|[\s.!؟]+$/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, 500);
}

export function extractMemoryCandidate(text) {
  const normalized = String(text || '').trim();
  if (!normalized || normalized.startsWith('/') || normalized.length > 700) return null;
  for (const rule of rules) {
    const match = normalized.match(rule.re);
    const content = cleanFact(match?.[1] || '');
    if (content.length >= 5) return { category: rule.category, content };
  }
  return null;
}

export async function extractExplicitPrivateMemory({ chat, userId, text, profile, grant }) {
  if (chat?.type !== 'private') return null;
  const candidate = extractMemoryCandidate(text);
  if (!candidate) return null;
  try {
    const id = await saveMemory({ chat, userId, profile, grant, ...candidate });
    return { id, ...candidate };
  } catch (error) {
    // Keep diagnostics free of message contents and database error details.
    const code = /^[A-Z0-9_]{1,32}$/i.test(String(error?.code || '')) ? error.code : 'unknown';
    console.error('[memory] automatic private save failed', code);
    // Do not tell the user that something was remembered if persistence failed.
    return null;
  }
}
