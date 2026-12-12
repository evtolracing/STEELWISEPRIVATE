/**
 * Qwen provider. Alibaba Cloud Model Studio and OpenRouter both speak the OpenAI chat format,
 * including tool calls, so the OpenAI client is used with Qwen's address (services/ai/qwenSettings.js).
 */
import OpenAI from 'openai';
import { qwenModels } from '../aiRouting.js';

/** Messages as Qwen takes them: Claude's own reply blocks (providerContent) are Claude's alone and are left out. */
export const forQwen = (messages = []) => messages.map((m) => {
  if (!m || !('providerContent' in m)) return m;
  const { providerContent, ...rest } = m; // eslint-disable-line no-unused-vars
  return rest;
});

export class QwenProvider {
  constructor({ apiKey, baseURL, model, service, client }) {
    this.client = client || new OpenAI({
      apiKey,
      baseURL,
      // A time limit on every call, and no hidden repeats: repeats are decided in one place (AIProviderService.withRetry).
      timeout: Number(process.env.AI_TIMEOUT_MS) || 25_000,
      maxRetries: 0,
    });
    this.name = 'qwen';
    this.model = model;
    /** A model of each size (services/ai/aiRouting.js); `model` is the configured QWEN_MODEL. */
    this.models = qwenModels(model, service);
  }

  /** One answer. With `tools`, the answer may be a list of tool calls instead of text. */
  async chatCompletion(options) {
    const { model = this.model, messages, temperature = 0.3, maxTokens, topP, stop, responseFormat, tools, toolChoice } = options;
    const completion = await this.client.chat.completions.create({
      model,
      messages: forQwen(messages),
      temperature,
      max_tokens: maxTokens,
      top_p: topP,
      stop,
      response_format: responseFormat,
      ...(tools?.length ? { tools, tool_choice: toolChoice || 'auto', parallel_tool_calls: true } : {}),
      stream: false,
    });
    const choice = completion.choices?.[0] || {};
    const toolCalls = (choice.message?.tool_calls || [])
      .filter((c) => c?.type === 'function' && c.function?.name)
      .map((c) => ({ id: c.id, name: c.function.name, arguments: c.function.arguments || '{}' }));
    return {
      content: choice.message?.content || '',
      toolCalls,
      finishReason: choice.finish_reason,
      usage: {
        inputTokens: completion.usage?.prompt_tokens || 0,
        outputTokens: completion.usage?.completion_tokens || 0,
        totalTokens: completion.usage?.total_tokens || 0,
      },
    };
  }

  async *streamChatCompletion(options) {
    const { model = this.model, messages, temperature = 0.3, maxTokens, topP, stop } = options;
    const stream = await this.client.chat.completions.create({ model, messages: forQwen(messages), temperature, max_tokens: maxTokens, top_p: topP, stop, stream: true });
    let fullContent = '';
    for await (const chunk of stream) {
      const delta = chunk.choices?.[0]?.delta;
      if (delta?.content) {
        fullContent += delta.content;
        yield { type: 'content', content: delta.content, fullContent };
      }
      if (chunk.choices?.[0]?.finish_reason) {
        yield { type: 'complete', content: fullContent, finishReason: chunk.choices[0].finish_reason, usage: chunk.usage };
      }
    }
  }

  async createEmbeddings() {
    throw new Error('Embeddings are not set up for Qwen.');
  }

  getCapabilities() {
    return {
      provider: 'qwen',
      supports: { chat: true, streaming: true, functionCalling: true, tools: true, embeddings: false, vision: false, json: true },
      models: { chat: [...new Set(Object.values(this.models))] },
      tiers: { ...this.models },
    };
  }
}
