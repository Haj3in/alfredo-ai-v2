import { saveMemory } from './repository.js';

// Conservative, explicit first-person facts. We store the user's own statement,
// not a model-generated guess, and only in that user's private scope.
const rules = [
  { category: 'context', re: /(?:^|[،,]\\s*)(من\\s+(?:دانشجوی?|دانش\\s?آموز|حسابدار|برنامه\\s?نویس|طراح|مهندس|پزشک|دکتر|پرستار|راننده|فروشنده|تاجر|فریلنسر|تریدر|مترجم|کارمند|مدیر|معلم|استاد|عکاس|وکیل|آشپز)[^.!؟\\n]{0,120})/iu },
  { category: 'context', re: /(?:^|[،,]\\s*)((?:من\\s+)?(?:شغلم|شغل من|کارم|کار من)\\s*(?:در زمینه\\s+|\\s*[:：=-]\\s*)?[^.!؟\\n]{2,120})/iu },
  { category: 'context', re: /(?:^|[،,]\\s*)(من\\s+(?:در|توی|تو|برای)\\s+[^.!؟\\n]{2,100}\\s+کار\\s+می[‌ ]?(?:کنم|کنم|کنیم))/iu },
  { category: 'context', re: /(?:یادت\\s*(?:باشه|بمونه)|این\\s*رو\\s*یادت\\s*باشه|اینو\\s*یادت\\s*بمونه)\\s*[:،-]?\\s*(.{5,300})$/iu },
  { category: 'preference', re: /(?:اسمم|نامم)\\s+(?:رو|را)?\\s*([\\p{L}\\s-]{2,60})$/iu },
  { category: 'context', re: /(?:من\\s+)?(?:تو|در)\\s+([\\p{L}\\s-]{2,80})\\s+زندگی\\s+می(?:کنم|کنیم)$/iu },
  { category: 'interest', re: /(?:من\\s+)?(?:علاقه\\s+دارم\\s+به|عاشق\\s+)(.{3,180})$/iu },
  { category: 'interest', re: /(?:من\\s+)?از\\s+(.{2,120}?)\\s+خوشم\\s+می(?:اد|آید|اد)$/iu },
  { category: 'project', re: /(?:دارم\\s+روی|مشغول\\s+(?:ساختن|توسعه)\\s+)\\s*(.{3,180})$/iu },
  { category: 'preference', re: /(?:ترجیح\\s+می(?:دم|دهم)|بیشتر\\s+دوست\\s+دارم)\\s+(.{3,180})$/iu }
];

function cleanFact(value) {
  return String(value || '').replace(/^[\\s،,:؛-]+|[\\s.!؟]+$/gu, '').replace(/\\s+/gu, ' ').trim();
}

export function extractMemoryCandidate(text) {
  const normalized = String(text || '').trim();
  if (!normalized || normalized.startsWith('/') || normalized.length > 500) return null;
  for (const rule of rules) {
    const match = normalized.match(rule.re);
    const content = cleanFact(match?.[1] || '');
    if (content.length >= 5) return { category: rule.category, content };
  }
  return null;
}

export async function extractExplicitPrivateMemory({ chat, userId, text }) {
  if (chat?.type !== 'private') return null;
  const candidate = extractMemoryCandidate(text);
  if (!candidate) return null;
  try {
    const id = await saveMemory({ chat, userId, ...candidate });
    return { id, ...candidate };
  } catch {
    return null;
  }
}
