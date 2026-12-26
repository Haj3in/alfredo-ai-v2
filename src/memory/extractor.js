import { saveMemory } from './repository.js';

const rules = [
  { category: 'context', re: /(?:یادت\s*(?:باشه|بمونه)|این\s*رو\s*یادت\s*باشه)\s*[:،-]?\s*(.{5,300})$/iu },
  { category: 'preference', re: /(?:اسمم|نامم)\s+(?:رو|را)?\s*([\p{L}\s-]{2,60})$/iu },
  { category: 'context', re: /(?:من\s+)?(?:تو|در)\s+([\p{L}\s-]{2,80})\s+زندگی\s+می(?:کنم|کنیم)$/iu },
  { category: 'interest', re: /(?:من\s+)?(?:علاقه\s+دارم\s+به|عاشق\s+)(.{3,180})$/iu },
  { category: 'project', re: /(?:دارم\s+روی|مشغول\s+(?:ساختن|توسعه)\s+)\s*(.{3,180})$/iu },
  { category: 'preference', re: /(?:ترجیح\s+می(?:دم|دهم)|بیشتر\s+دوست\s+دارم)\s+(.{3,180})$/iu }
];

export async function extractExplicitPrivateMemory({ chat, userId, text }) {
  if (chat?.type !== 'private') return null;
  const normalized = String(text || '').trim();
  if (!normalized || normalized.startsWith('/')) return null;
  for (const rule of rules) {
    const match = normalized.match(rule.re);
    if (!match?.[1]) continue;
    const content = match[1].trim().replace(/[.!؟]+$/, '');
    if (content.length < 3) continue;
    try {
      const id = await saveMemory({ chat, userId, category: rule.category, content });
      return { id, category: rule.category, content };
    } catch {
      return null;
    }
  }
  return null;
}
