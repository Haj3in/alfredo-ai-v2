/**
 * Decide whether a private request explicitly asks for web-backed research.
 * Image understanding alone must not silently trigger a web search.
 */
export function requestsWebResearch(text, { hasImage = false } = {}) {
  const value = String(text || '').toLowerCase();
  const generalResearch = /(?:جست.?وجو|سرچ|تحقیق|بررس(?:ی|ش) کن|منابع(?: معتبر)?|آخرین (?:خبر|وضعیت|اطلاعات)|جدیدترین|امروز|همین الان|اخیراً|خبرهای|fact.?check|research|search the web|look up|latest (?:news|updates)|sources?)/i.test(value);
  if (generalResearch) return true;
  if (!hasImage) return false;

  // These are explicit visual identification requests that benefit from external lookup.
  return /(?:از روی (?:این )?(?:عکس|تصویر)|برای (?:این )?(?:عکس|تصویر)).{0,100}(?:پیدا|شناسایی|منبع|قیمت|برند|مدل|سازنده|اصالت)|(?:قیمت|برند|مدل|سازنده|اصالت).{0,60}(?:این )?(?:عکس|تصویر|محصول)|(?:identify|find|source|price|brand|model).{0,80}(?:image|photo|picture)/i.test(value);
}
