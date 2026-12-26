export const GEMINI_CHAT_MODELS = Object.freeze([
  Object.freeze({
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini Flash-Lite',
    shortLabel: 'Flash-Lite',
    description: 'اقتصادی‌ترین گزینه؛ سریع و مناسب استفاده پرتعداد و کارهای روزمره.',
    access: 'free-and-paid'
  }),
  Object.freeze({
    id: 'gemini-helium',
    label: 'Gemini Helium',
    shortLabel: 'Helium',
    description: 'تعادل بهتر بین کیفیت، سرعت و توانایی؛ انتخاب پیشنهادی برای دستیار عمومی.',
    access: 'free-and-paid'
  }),
  Object.freeze({
    id: 'gemini-4-neon',
    label: 'Gemini 4 Neon',
    shortLabel: 'Neon',
    description: 'استدلال قوی‌تر برای برنامه‌نویسی، تحلیل و مسائل پیچیده؛ نیازمند پلن پولی API.',
    access: 'paid'
  }),
  Object.freeze({
    id: 'gemini-4-carbon',
    label: 'Gemini 4 Carbon',
    shortLabel: 'Carbon',
    description: 'عمیق‌ترین استدلال برای بررسی‌های دشوار؛ نیازمند پلن پولی API و گران‌تر.',
    access: 'paid'
  })
]);

const modelById = new Map(GEMINI_CHAT_MODELS.map((model) => [model.id, model]));

export function getGeminiChatModel(modelId) {
  return modelById.get(String(modelId || '')) || null;
}

export function isSupportedGeminiChatModel(modelId) {
  return modelById.has(String(modelId || ''));
}

export function resolveGeminiModel({ credentialModel = null, preferredModel = null, defaultModel }) {
  return String(credentialModel || preferredModel || defaultModel || 'gemini-3.5-flash-lite').trim();
}
