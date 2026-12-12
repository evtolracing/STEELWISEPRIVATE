/**
 * Claude (Anthropic) provider: the default provider when ANTHROPIC_API_KEY is set (owner, 2026-12-12).
 *
 * The rest of the server speaks the OpenAI chat format (system/user/assistant/tool messages, tool_calls,
 * function tools), because Qwen does. This provider turns that into the Messages API and back, so the
 * assistant's lookup loop (services/ai/assistantAgent.js) runs on Claude unchanged and can move to Qwen
 * half-way through a conversation if Claude fails.
 *
 * Current models (claude-haiku-5-5, claude-sonnet-5-5, claude-opus-5-5) think adaptively and refuse
 * temperature/top_p/top_k, so those are never sent: depth is set with `effort` (services/ai/aiRouting.js).
 * Claude's own reply blocks (thinking included) are handed back as `raw` and replayed unchanged on the
 * next round, as the API requires within one tool loop.
 */

import Anthropic from '@anthropic-ai/sdk';
import { CLAUDE_EFFORT, claudeModels } from '../aiRouting.js';

/** Models that accept the server-side refusal fallback ("fallbacks": "default"). */
const SERVER_FALLBACK = /^claude-(opus|sonnet)-5-5$/;
export const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

/** Claude thinks before it answers, and that counts against max_tokens: never ask for less than this. */
export const MIN_MAX_TOKENS = 8000;

const parseArgs = (text) => {
  if (text && typeof text === 'object') return text;
  try { const v = JSON.parse(text || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
};

const asText = (content) => (typeof content === 'string' ? content : Array.isArray(content) ? content.map((c) => c?.text || '').join('\n') : String(content ?? ''));

/** OpenAI-format messages → { system, messages } for the Messages API. Pure (exported for tests). */
export function toAnthropicMessages(messages = [], systemOverride = '') {
  const system = [];
  if (systemOverride) system.push(systemOverride);
  const out = [];
  for (const msg of messages) {
    if (!msg) continue;
    if (msg.role === 'system') { system.push(asText(msg.content)); continue; }
    if (msg.role === 'user') { out.push({ role: 'user', content: msg.content }); continue; }
    if (msg.role === 'assistant') {
      // Claude's own blocks from an earlier round (thinking included) go back exactly as they came.
      if (msg.providerContent?.provider === 'anthropic' && Array.isArray(msg.providerContent.content)) {
        out.push({ role: 'assistant', content: msg.providerContent.content });
        continue;
      }
      const blocks = [];
      const text = asText(msg.content).trim();
      if (text) blocks.push({ type: 'text', text });
      for (const call of msg.tool_calls || []) {
        const fn = call.function || call;
        if (!fn?.name) continue;
        blocks.push({ type: 'tool_use', id: call.id, name: fn.name, input: parseArgs(fn.arguments) });
      }
      if (blocks.length) out.push({ role: 'assistant', content: blocks });
      continue;
    }
    if (msg.role === 'tool' || msg.role === 'function') {
      const result = { type: 'tool_result', tool_use_id: msg.tool_call_id, content: asText(msg.content) };
      const prev = out[out.length - 1];
      // All results of one round go back in one user message.
      if (prev?.role === 'user' && Array.isArray(prev.content) && prev.content.every((b) => b.type === 'tool_result')) prev.content.push(result);
      else out.push({ role: 'user', content: [result] });
    }
  }
  return { system: system.filter(Boolean).join('\n\n'), messages: out };
}

/** OpenAI function tools → Claude tools. */
export function toAnthropicTools(tools) {
  if (!tools?.length) return undefined;
  return tools
    .map((t) => (t?.type === 'function' ? t.function : t))
    .filter((f) => f?.name)
    .map((f) => ({ name: f.name, description: f.description || '', input_schema: f.parameters || { type: 'object', properties: {} } }));
}

/** A Messages API reply → the shape the rest of the server reads. Throws on a refusal, so the next provider answers. */
export function fromAnthropicReply(reply) {
  const content = reply?.content || [];
  if (reply?.stop_reason === 'refusal') {
    throw Object.assign(new Error('Claude declined this request'), { name: 'ClaudeRefusal', kind: 'REFUSAL' });
  }
  const text = content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
  const toolCalls = content.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, arguments: JSON.stringify(b.input ?? {}) }));
  if (!text && !toolCalls.length) {
    throw Object.assign(new Error(`Claude returned no answer (${reply?.stop_reason || 'unknown'})`), { name: 'ClaudeEmpty', kind: 'EMPTY' });
  }
  const input = reply?.usage?.input_tokens || 0;
  const output = reply?.usage?.output_tokens || 0;
  return {
    content: text,
    toolCalls,
    raw: content,
    finishReason: reply?.stop_reason,
    usage: { inputTokens: input, outputTokens: output, totalTokens: input + output },
  };
}

/** The request body for one call. Pure (exported for tests). */
export function buildRequest({ model, messages, system, tools, maxTokens, tier = 'balanced' }) {
  const converted = toAnthropicMessages(messages, system);
  const claudeTools = toAnthropicTools(tools);
  const body = {
    model,
    max_tokens: Math.max(Number(maxTokens) || 0, MIN_MAX_TOKENS),
    messages: converted.messages,
    ...(converted.system ? { system: converted.system } : {}),
    ...(claudeTools ? { tools: claudeTools, tool_choice: { type: 'auto' } } : {}),
    output_config: { effort: CLAUDE_EFFORT[tier] || CLAUDE_EFFORT.balanced },
  };
  if (SERVER_FALLBACK.test(model)) return { ...body, betas: [FALLBACK_BETA], fallbacks: 'default' };
  return body;
}

export class AnthropicProvider {
  constructor(apiKey, { client } = {}) {
    this.client = client || new Anthropic({
      apiKey,
      // A time limit on every call, and no hidden repeats: repeats and the move to Qwen are decided in one place (AIProviderService).
      timeout: Number(process.env.AI_TIMEOUT_MS) || 25_000,
      maxRetries: 0,
    });
    this.name = 'anthropic';
    this.models = claudeModels();
    this.model = this.models.balanced;
  }

  /** One answer. With `tools`, the answer may be tool calls instead of text. */
  async chatCompletion(options) {
    const { model = this.model, messages, maxTokens, system, tools, tier } = options;
    const body = buildRequest({ model, messages, system, tools, maxTokens, tier });
    const reply = body.betas ? await this.client.beta.messages.create(body) : await this.client.messages.create(body);
    return fromAnthropicReply(reply);
  }

  /** Streams text. Same request as chatCompletion. */
  async *streamChatCompletion(options) {
    const { model = this.model, messages, maxTokens, system, tier } = options;
    const body = { ...buildRequest({ model, messages, system, maxTokens, tier }), stream: true };
    const stream = body.betas ? await this.client.beta.messages.create(body) : await this.client.messages.create(body);
    let fullContent = '';
    for await (const event of stream) {
      if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta') {
        fullContent += event.delta.text;
        yield { type: 'content', content: event.delta.text, fullContent };
      }
      if (event.type === 'message_delta' && event.delta?.stop_reason) {
        if (event.delta.stop_reason === 'refusal' && !fullContent) throw Object.assign(new Error('Claude declined this request'), { name: 'ClaudeRefusal', kind: 'REFUSAL' });
        yield { type: 'complete', content: fullContent, finishReason: event.delta.stop_reason, usage: event.usage };
      }
    }
  }

  async createEmbeddings() {
    throw new Error('Anthropic does not offer embedding models. Use the OpenAI provider for embeddings.');
  }

  getCapabilities() {
    return {
      provider: 'anthropic',
      supports: { chat: true, streaming: true, functionCalling: true, tools: true, embeddings: false, vision: true, json: false },
      models: { chat: Object.values(this.models) },
      tiers: { ...this.models },
    };
  }

  async testConnection() {
    try {
      const reply = await this.client.messages.create({ model: this.models.fast, max_tokens: 1024, messages: [{ role: 'user', content: 'Say OK.' }] });
      return Array.isArray(reply.content);
    } catch (error) {
      console.error('Anthropic connection test failed:', error.message);
      return false;
    }
  }
}
