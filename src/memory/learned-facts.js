// The model proposes facts, but only text evidenced by the current user can be saved.
const sensitive = /password|passcode|secret|api[ _-]?key|token|private key|cvv|رمز|گذرواژه|شماره\s*(?:کارت|حساب|تلفن|موبایل)|کد\s*(?:ملی|امنیتی)|(?:آدرس|نشانی)\s*دقیق|بیماری|دارو|درمان|پزشکی|حقوق|درآمد|بدهی|قرض|اطلاعات مالی|مذهب|سیاسی|جنسی|\b[0-9۰-۹٠-٩]{10,}\b/iu;
const categories = new Set(['context', 'preference', 'interest', 'project']);

export function normalizeEvidence(value) {
  return String(value || '').normalize('NFKC').replace(/[يى]/gu, 'ی').replace(/ك/gu, 'ک')
    .replace(/[\u200c\s]+/gu, ' ').trim().toLowerCase();
}

export function memoryLearningInstruction() {
  return [
    'برای این پاسخ فقط یک JSON معتبر و بدون حصار Markdown برگردان.',
    'ساختار {"reply":"پاسخ طبیعی به کاربر","memory_updates":[{"category":"context|preference|interest|project","evidence":"نقل‌قول دقیق و پیوسته از پیام فعلی کاربر"}]} است.',
    'حداکثر دو مورد پیشنهاد بده. فقط واقعیت پایدار و مفیدی که کاربر صریحاً درباره خودش گفته، مانند شغل، تحصیلات، علایق، ترجیحات یا پروژه را انتخاب کن.',
    'evidence باید عین یک عبارت کامل از پیام فعلی باشد. از تاریخچه، پاسخ خودت، نقل‌قول دیگران، حدس، سؤال، مثال فرضی و وضعیت گذرا چیزی ذخیره نکن.',
    'اطلاعات حساس از جمله رمز، اطلاعات بانکی، پزشکی، مالی، نشانی دقیق، شناسه دولتی و عقاید سیاسی یا مذهبی را ذخیره نکن. اگر مورد مناسبی نیست memory_updates را خالی بگذار.',
    'متن reply فقط پاسخ قابل نمایش باشد و درباره ذخیره شدن ادعایی نکن.'
  ].join('\n');
}

export function parseLearnedReply(raw) {
  const text = String(raw || '').trim();
  const candidate = text.replace(/^```(?:json)?\s*/iu, '').replace(/\s*```$/u, '');
  try {
    const parsed = JSON.parse(candidate);
    if (typeof parsed.reply === 'string' && parsed.reply.trim()) {
      return { answer: parsed.reply.trim(), updates: Array.isArray(parsed.memory_updates) ? parsed.memory_updates.slice(0, 2) : [] };
    }
  } catch { /* Plain responses remain usable without learning. */ }
  const incompleteEnvelope = /^(?:```(?:json)?\s*)?\{\s*"(?:reply|memory_updates)"/iu.test(text);
  return { answer: incompleteEnvelope ? '' : text, updates: [] };
}

export function groundedMemoryUpdates(updates, userText) {
  const source = normalizeEvidence(userText);
  if (!source || sensitive.test(source) || !Array.isArray(updates)) return [];
  const seen = new Set();
  const accepted = [];
  for (const update of updates.slice(0, 2)) {
    if (!update || !categories.has(update.category) || typeof update.evidence !== 'string') continue;
    const evidence = update.evidence.trim().replace(/\s+/gu, ' ');
    const normalized = normalizeEvidence(evidence);
    if (normalized.length < 5 || evidence.length > 180 || sensitive.test(normalized) || !source.includes(normalized) || seen.has(normalized)) continue;
    seen.add(normalized);
    accepted.push({ category: update.category, content: evidence });
  }
  return accepted;
}
