/**
 * Where the Qwen key is sent and which model answers. Pure: tested in test/aiAssistantTools.test.js.
 *
 * Qwen is offered by more than one service, each at its own address and each with its own keys:
 *   - Alibaba Cloud Model Studio, international (Singapore): the default
 *   - Alibaba Cloud Model Studio, mainland China (Beijing):     QWEN_REGION=cn
 *   - Alibaba Cloud Model Studio, United States (Virginia):     QWEN_REGION=us, with QWEN_WORKSPACE_ID
 *     (Virginia serves each workspace at its own address, {workspace}.us-east-1.maas.aliyuncs.com;
 *     without one, the Qwen Cloud Virginia address is used, as its console shows it)
 *   - OpenRouter: chosen by itself when the key starts with sk-or-
 * QWEN_BASE_URL overrides all of these (for example a company gateway). QWEN_MODEL picks the model.
 * The key itself is QWEN_API_KEY, kept as a sensitive environment variable on the host, never in the code.
 */
export const QWEN_ADDRESSES = {
  intl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
  cn: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  us: 'https://us-east-1.maas.qwencloudapi.com/compatible-mode/v1', // Qwen Cloud console, US (N. Virginia)
  openrouter: 'https://openrouter.ai/api/v1',
};

const DEFAULT_MODEL = { alibaba: 'qwen-plus', openrouter: 'qwen/qwen-plus' };

/** { apiKey, baseURL, model, service } from the environment, or null when no key is set. */
export function qwenSettings(env = process.env) {
  const apiKey = String(env.QWEN_API_KEY || env.DASHSCOPE_API_KEY || '').trim();
  if (!apiKey) return null;
  const custom = String(env.QWEN_BASE_URL || '').trim().replace(/\/+$/, '');
  const region = String(env.QWEN_REGION || '').trim().toLowerCase();
  const openrouter = region === 'openrouter' || (!region && !custom && apiKey.startsWith('sk-or-')) || /openrouter\.ai/.test(custom);
  const service = custom ? (openrouter ? 'openrouter' : 'custom') : openrouter ? 'openrouter' : (QWEN_ADDRESSES[region] ? region : 'intl');
  const workspace = String(env.QWEN_WORKSPACE_ID || '').trim().toLowerCase();
  const workspaceURL = service === 'us' && /^[a-z0-9-]{3,64}$/.test(workspace) ? `https://${workspace}.us-east-1.maas.aliyuncs.com/compatible-mode/v1` : null;
  const baseURL = custom || workspaceURL || QWEN_ADDRESSES[service];
  const model = String(env.QWEN_MODEL || '').trim() || (openrouter ? DEFAULT_MODEL.openrouter : DEFAULT_MODEL.alibaba);
  return { apiKey, baseURL, model, service };
}
