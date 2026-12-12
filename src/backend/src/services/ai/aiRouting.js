/**
 * Which AI answers, and with which model (owner, 2026-12-12). Pure: tested in test/aiRouting.test.js.
 *
 * Claude (Anthropic) answers first whenever ANTHROPIC_API_KEY is set. When Claude fails for any reason
 * (billing or credit, an outage, a rate limit, a time-out, a 5xx, a refusal), the same request goes to
 * Qwen, then to any other provider whose key is set. AI_PROVIDER_ORDER (e.g. "qwen,anthropic") changes
 * the order without a code change.
 *
 * Each task gets a model of the right size, with a Qwen model of the same size behind it:
 *   fast      quick lookups, classification, short extraction   Claude Haiku 5.5   / qwen-flash
 *   balanced  the assistant, chat, code, documents               Claude Sonnet 5.5  / QWEN_MODEL (qwen-plus)
 *   advanced  planning, scheduling, analysis, reasoning          Claude Opus 5.5    / qwen3-max
 * Every model can be changed with an environment variable (names below), without a code change.
 */

export const DEFAULT_ORDER = ['anthropic', 'qwen', 'deepseek', 'openai'];

/** Providers wired for tool calls (the assistant looks records up with them). */
export const TOOL_READY = new Set(['anthropic', 'qwen']);

/** The size of model each kind of task needs. Unknown tasks get `balanced`. */
export const TASK_TIER = {
  quick: 'fast',
  classify: 'fast',
  classification: 'fast',
  extract: 'fast',
  extraction: 'fast',
  embeddings: 'fast',
  chat: 'balanced',
  assistant: 'balanced',
  code: 'balanced',
  documents: 'balanced',
  analysis: 'advanced',
  reasoning: 'advanced',
  planning: 'advanced',
  scheduling: 'advanced',
};

export const tierOf = (task) => TASK_TIER[String(task || '').toLowerCase()] || 'balanced';

/** How hard Claude thinks for each size. Low keeps the spoken assistant quick; planning gets more. */
export const CLAUDE_EFFORT = { fast: 'low', balanced: 'low', advanced: 'medium' };

const pick = (env, name, fallback) => String(env[name] || '').trim() || fallback;

/** { fast, balanced, advanced } Claude model ids. */
export function claudeModels(env = process.env) {
  return {
    fast: pick(env, 'ANTHROPIC_MODEL_FAST', 'claude-haiku-5-5'),
    balanced: pick(env, 'ANTHROPIC_MODEL', 'claude-sonnet-5-5'),
    advanced: pick(env, 'ANTHROPIC_MODEL_ADVANCED', 'claude-opus-5-5'),
  };
}

/**
 * { fast, balanced, advanced } Qwen model ids. `base` is the configured QWEN_MODEL (qwenSettings.js).
 * Through OpenRouter, model names differ, so every size uses the base model unless set.
 */
export function qwenModels(base, service, env = process.env) {
  const openrouter = service === 'openrouter';
  return {
    fast: pick(env, 'QWEN_MODEL_FAST', openrouter ? base : 'qwen-flash'),
    balanced: base,
    advanced: pick(env, 'QWEN_MODEL_ADVANCED', openrouter ? base : 'qwen3-max'),
  };
}

/** The configured providers in the order they are tried. */
export function providerOrder(available, env = process.env) {
  const have = new Set(available);
  const wanted = String(env.AI_PROVIDER_ORDER || '').split(',').map((p) => p.trim().toLowerCase()).filter(Boolean);
  const order = [...wanted, ...DEFAULT_ORDER, ...available];
  return [...new Set(order)].filter((p) => have.has(p));
}

/**
 * Whether the provider refused the model name itself (not found, or a 400 that names the model), so the
 * provider's own base model is worth one try before moving on. A billing or credit error is not this.
 */
export const modelRefused = (error) => error?.status === 404 || (error?.status === 400 && /model/i.test(String(error?.message || '')));
