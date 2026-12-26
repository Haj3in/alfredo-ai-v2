export const AI_PROVIDERS = Object.freeze({
  openrouter: { label: 'OpenRouter', envKey: 'openRouterApiKey', modelSetting: 'default_openrouter_model' },
  manageit: { label: 'ManageIt', envKey: 'manageItApiKey', modelSetting: 'default_manageit_model' },
  gemini: { label: 'Google Gemini', envKey: null, modelSetting: 'default_gemini_model' }
});

export const MANAGEIT_MODELS = Object.freeze([
  { id: 'manageit/auto:free', name: 'Auto Router', creator: 'ManageIt', description: 'انتخاب خودکار مدل رایگان' },
  { id: 'manageit/lfm-3-1.7b:free', name: 'LFM3 1.7B', creator: 'Liquid AI', description: 'مدل سبک از Liquid AI' },
  { id: 'manageit/nemotron-3-nano-omni-30b-a3b-reasoning:free', name: 'Nemotron 3 Nano Omni', creator: 'NVIDIA', description: 'مدل استدلالی' },
  { id: 'manageit/nemotron-3-ultra-550b-a55b:free', name: 'Nemotron 3 Ultra', creator: 'NVIDIA', description: 'مدل بزرگ؛ ظرفیت رایگان متغیر است' },
  { id: 'manageit/nemotron-3.5-lightning:free', name: 'Nemotron 3.5 Lightning', creator: 'NVIDIA', description: 'گزینه سریع برای مقایسه' },
  { id: 'manageit/nemotron-3.5-super-vl:free', name: 'Nemotron 3.5 Super VL', creator: 'NVIDIA', description: 'مدل چندوجهی؛ در این بات ورودی متنی استفاده می‌شود' },
  { id: 'manageit/flint-v1.1:free', name: 'Flint v1.1', creator: 'Recursive', description: 'مدل جایگزین برای آزمون' }
]);

const EXCLUDED_MODEL_PATTERN = /(embed(?:ding)?|rerank|toolcall|decider|decision|transcri|text-to-speech|\btts\b|moderation|classifier|guard)/i;
const CREATOR_LABELS = {
  nvidia: 'NVIDIA', liquid: 'Liquid AI', 'meta-llama': 'Meta', google: 'Google',
  deepseek: 'DeepSeek', qwen: 'Alibaba Qwen', mistralai: 'Mistral AI',
  nousresearch: 'Nous Research', 'arcee-ai': 'Arcee AI', moonshotai: 'Moonshot AI',
  'z-ai': 'Z.ai', perplexity: 'Perplexity', allenai: 'AI2', openai: 'OpenAI',
  anthropic: 'Anthropic', microsoft: 'Microsoft', amazon: 'Amazon',
  bytedance: 'ByteDance', 'x-ai': 'xAI', cohere: 'Cohere', recursive: 'Recursive',
  scaledown: 'ScaleDown', openrouter: 'OpenRouter'
};

function creatorLabel(modelId) {
  const namespace = String(modelId || '').split('/')[0] || 'Unknown';
  return CREATOR_LABELS[namespace] || namespace.replace(/[-_]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function defaultOpenRouterModel() {
  return {
    id: 'openrouter/free',
    name: 'Free Models Router (auto)',
    creator: 'OpenRouter',
    description: 'انتخاب خودکار یک مدل رایگان در دسترس برای هر درخواست',
    isRouter: true,
    selectable: true
  };
}

export function normalizeOpenRouterModels(apiModels) {
  const seen = new Set(['openrouter/free']);
  const result = [defaultOpenRouterModel()];

  for (const model of Array.isArray(apiModels) ? apiModels : []) {
    const id = String(model?.id || '').trim();
    if (!id || id.length > 180 || !id.endsWith(':free') || EXCLUDED_MODEL_PATTERN.test(id)) continue;

    const input = model?.architecture?.input_modalities;
    const output = model?.architecture?.output_modalities;
    if (Array.isArray(input) && input.length && !input.includes('text')) continue;
    if (Array.isArray(output) && output.length && !output.includes('text')) continue;
    if (seen.has(id)) continue;
    seen.add(id);

    result.push({
      id,
      name: String(model.name || id).replace(/\s+/g, ' ').trim(),
      creator: creatorLabel(id),
      description: String(model.description || '').slice(0, 240),
      contextLength: Number(model.context_length || 0),
      supportedParameters: Array.isArray(model.supported_parameters) ? model.supported_parameters : [],
      reasoning: model.reasoning && typeof model.reasoning === 'object' ? model.reasoning : null,
      selectable: true,
      isRouter: false
    });
    if (result.length >= 500) break;
  }
  return result;
}
