/**
 * Unified AI Provider Service
 * One way into every LLM provider (Claude, Qwen, DeepSeek, OpenAI): which one answers, with which model,
 * what happens when it fails, time limits and cost tracking.
 *
 * DEFAULT: Claude whenever ANTHROPIC_API_KEY is set (owner, 2026-12-12). When Claude fails for any reason
 * (billing or credit, outage, rate limit, time-out, 5xx, refusal) the same request goes to Qwen, then to
 * any other provider with a key. Order and models: services/ai/aiRouting.js (AI_PROVIDER_ORDER, *_MODEL*).
 * Each task gets a model of its size: Haiku/qwen-flash for quick work, Sonnet/qwen-plus for the
 * assistant and chat, Opus/qwen3-max for planning, scheduling and analysis.
 *
 * Setup: put the keys in the host's environment variables (Vercel: Settings → Environment Variables):
 *   ANTHROPIC_API_KEY, QWEN_API_KEY (and optionally QWEN_REGION, QWEN_BASE_URL, QWEN_MODEL: see qwenSettings.js),
 *   DEEPSEEK_API_KEY, OPENAI_API_KEY.
 */

import { guarded } from '../../lib/outbound.js';
import { OpenAIProvider } from './providers/OpenAIProvider.js';
import { DeepSeekProvider } from './providers/DeepSeekProvider.js';
import { AnthropicProvider } from './providers/AnthropicProvider.js';
import { QwenProvider } from './providers/QwenProvider.js';
import { qwenSettings } from './qwenSettings.js';
import { AIConfig } from './AIConfig.js';
import { providerOrder, tierOf, TOOL_READY, modelRefused } from './aiRouting.js';
import { getSupabaseSecret } from '../../config/supabaseClient.js';

export const AI_TIMEOUT_MS = Number(process.env.AI_TIMEOUT_MS) || 25_000;

export

class AIProviderService {
  /** `providers` (a Map of name → provider) is for tests; normally keys are read from the environment. */
  constructor({ providers, env } = {}) {
    this.providers = new Map();
    this.config = new AIConfig();
    this.usageStats = new Map();
    this.env = env || process.env;
    this.initialized = false;
    if (providers) {
      for (const [name, p] of providers) this.providers.set(name, p);
      this.initialized = true;
      this.initPromise = Promise.resolve();
    } else {
      this.initPromise = this.initializeProviders();
    }
  }

  /** Sets up every provider whose key is set. The order they are tried in comes from aiRouting.providerOrder. */
  async initializeProviders() {
    const anthropicKey = await getSupabaseSecret('ANTHROPIC_API_KEY');
    const deepseekKey = await getSupabaseSecret('DEEPSEEK_API_KEY');
    const openaiKey = await getSupabaseSecret('OPENAI_API_KEY');

    if (anthropicKey) this.providers.set('anthropic', new AnthropicProvider(anthropicKey));
    const qwen = qwenSettings();
    if (qwen) this.providers.set('qwen', new QwenProvider(qwen));
    if (deepseekKey) this.providers.set('deepseek', new DeepSeekProvider(deepseekKey));
    if (openaiKey) this.providers.set('openai', new OpenAIProvider(openaiKey));

    if (this.providers.size === 0) {
      console.warn('⚠️  No AI providers configured. Add ANTHROPIC_API_KEY or QWEN_API_KEY to the environment variables');
    } else {
      console.log(JSON.stringify({ level: 'info', msg: 'ai_providers_ready', order: this.order() }));
    }
    this.initialized = true;
  }

  async ensureInitialized() {
    if (!this.initialized) await this.initPromise;
  }

  /** Configured providers, in the order they are tried. */
  order() {
    return providerOrder([...this.providers.keys()], this.env);
  }

  /** The providers to try for a request: the one asked for alone, or every one in order for 'auto'. */
  chainFor(provider = 'auto') {
    if (provider && provider !== 'auto') return this.providers.has(provider) ? [provider] : [];
    return this.order();
  }

  /** The model a provider uses for a task, by the task's size. */
  modelOf(provider, task = 'chat') {
    const instance = this.providers.get(provider);
    const tier = tierOf(task);
    if (instance?.models?.[tier]) return instance.models[tier];
    if (instance?.model) return instance.model;
    return this.config.getModelForTask(provider, task);
  }

  /** Models to try on one provider: the sized one, then its configured base model if the sized one is refused. */
  modelsFor(provider, task, override) {
    if (override) return [override];
    const instance = this.providers.get(provider);
    return [...new Set([this.modelOf(provider, task), instance?.model].filter(Boolean))];
  }

  /**
   * Runs `call(instance, model, provider)` on each provider in `chain` until one answers.
   * Any failure moves on to the next provider. Only the last provider gets a repeat, so a failing
   * Claude costs one quick try before Qwen answers. Returns { provider, model, response }.
   */
  async runChain(chain, task, call, { override } = {}) {
    let lastError = null;
    for (let i = 0; i < chain.length; i += 1) {
      const name = chain[i];
      const instance = this.providers.get(name);
      if (!instance) continue;
      const alone = i === chain.length - 1;
      const models = this.modelsFor(name, task, i === 0 ? override : undefined);
      for (let m = 0; m < models.length; m += 1) {
        try {
          const response = await this.withRetry(() => call(instance, models[m], name), name, { tries: alone ? 2 : 1 });
          if (i > 0 || m > 0) console.warn(JSON.stringify({ level: 'warn', msg: 'ai_fallback_used', provider: name, model: models[m], task, after: chain.slice(0, i) }));
          return { provider: name, model: models[m], response };
        } catch (error) {
          lastError = error;
          console.error(JSON.stringify({ level: 'error', msg: 'ai_provider_failed', provider: name, model: models[m], task, kind: error?.kind || error?.name || 'Error', status: error?.status || null }));
          // A sized model the provider does not have: try its base model. Anything else: next provider.
          if (!modelRefused(error)) break;
        }
      }
    }
    throw lastError || new Error('No AI provider available. Configure API keys in .env');
  }

  /**
   * Chat completion from the provider asked for, or 'auto': Claude first, then Qwen, then the rest.
   * @param {Object} options - { provider = 'auto', task = 'chat', messages, model, config }
   */
  async getChatCompletion(options) {
    await this.ensureInitialized();
    const { provider = 'auto', task = 'chat', messages, model, config = {} } = options;
    const chain = this.chainFor(provider);
    if (!chain.length) throw new Error('No AI provider available. Configure API keys in .env');
    const tier = tierOf(task);
    const { provider: used, model: usedModel, response } = await this.runChain(
      chain, task,
      (instance, m) => instance.chatCompletion({ model: m, messages, tier, ...config }),
      { override: model },
    );
    this.trackUsage(used, usedModel, response.usage || {});
    return { provider: used, model: usedModel, content: response.content, usage: response.usage, finishReason: response.finishReason };
  }

  /**
   * Get embeddings from specified provider
   * @param {Object} options - Embedding options
   * @param {string} options.provider - Provider name or 'auto'
   * @param {string|Array} options.input - Text or array of texts to embed
   * @param {string} options.model - Specific embedding model
   * @returns {Promise<Object>} Embeddings response
   */
  async getEmbeddings(options) {
    const {
      provider = 'auto',
      input,
      model,
    } = options;

    // Select provider for embeddings
    const selectedProvider = this.selectEmbeddingProvider(provider);

    if (!selectedProvider) {
      throw new Error('No embedding provider available');
    }

    const providerInstance = this.providers.get(selectedProvider);
    const selectedModel = model || this.config.getEmbeddingModel(selectedProvider);

    try {
      const response = await this.withRetry(
        () => providerInstance.createEmbeddings({
          model: selectedModel,
          input,
        }),
        selectedProvider
      );

      this.trackUsage(selectedProvider, selectedModel, response.usage);

      return {
        provider: selectedProvider,
        model: selectedModel,
        embeddings: response.embeddings,
        usage: response.usage,
      };
    } catch (error) {
      console.error(`Embedding error with ${selectedProvider}:`, error.message);
      throw error;
    }
  }

  /**
   * Stream chat completion. Falls back like getChatCompletion as long as nothing has been sent yet;
   * once text has started, a failure ends the stream.
   */
  async *streamChatCompletion(options) {
    await this.ensureInitialized();
    const { provider = 'auto', task = 'chat', messages, model, config = {} } = options;
    const chain = this.chainFor(provider);
    if (!chain.length) throw new Error('No AI provider available');
    const tier = tierOf(task);
    let lastError = null;
    for (let i = 0; i < chain.length; i += 1) {
      const name = chain[i];
      const selectedModel = (i === 0 && model) || this.modelOf(name, task);
      let started = false;
      let totalTokens = 0;
      try {
        const stream = this.providers.get(name).streamChatCompletion({ model: selectedModel, messages, tier, ...config });
        for await (const chunk of stream) {
          started = true;
          totalTokens += chunk.usage?.totalTokens || 0;
          yield { provider: name, model: selectedModel, ...chunk };
        }
        this.trackUsage(name, selectedModel, { totalTokens });
        return;
      } catch (error) {
        lastError = error;
        console.error(JSON.stringify({ level: 'error', msg: 'ai_stream_failed', provider: name, model: selectedModel, kind: error?.kind || error?.name || 'Error', status: error?.status || null }));
        if (started) throw error;
      }
    }
    throw lastError || new Error('No AI provider available');
  }

  /** Configured providers that can call tools (look records up), in the order they are tried. */
  async toolProviders() {
    await this.ensureInitialized();
    return this.order().filter((name) => TOOL_READY.has(name) && this.providers.get(name)?.getCapabilities?.().supports?.tools);
  }

  /** The first provider that can call tools, or null. */
  async toolProvider() {
    return (await this.toolProviders())[0] || null;
  }

  /**
   * One step of a conversation in which the model may ask for tools. `provider` answers first; if it
   * fails, each of `fallbacks` in turn. Returns { provider, model, content, toolCalls, raw, usage }:
   * `provider` is the one that actually answered.
   */
  async chatWithTools({ provider, fallbacks = [], messages, tools, task = 'assistant', config = {} }) {
    await this.ensureInitialized();
    const chain = [...new Set([provider, ...fallbacks])].filter((p) => this.providers.has(p));
    if (!chain.length) throw new Error('No AI provider available');
    const tier = tierOf(task);
    const { provider: used, model, response } = await this.runChain(
      chain, task,
      (instance, m) => instance.chatCompletion({ model: m, messages, tools, tier, ...config }),
    );
    this.trackUsage(used, model, response.usage || {});
    return { provider: used, model, content: response.content, toolCalls: response.toolCalls || [], raw: response.raw, usage: response.usage };
  }

  /**
   * Select embedding provider
   * @private
   */
  selectEmbeddingProvider(provider) {
    if (provider !== 'auto' && this.providers.has(provider)) {
      return provider;
    }

    // Prefer DeepSeek as primary, fallback to OpenAI for specialized embeddings
    if (this.providers.has('deepseek')) return 'deepseek';
    if (this.providers.has('openai')) return 'openai';

    return null;
  }

  /**
   * One call under the time limit, breaker and repeat rules (lib/outbound.js). A 4xx from the provider
   * is never repeated. `tries` is 1 while another provider is waiting behind this one.
   * @private
   */
  async withRetry(fn, providerName, { tries = 2 } = {}) {
    return guarded(`ai:${providerName}`, () => fn(), { repeatable: true, tries, timeoutMs: AI_TIMEOUT_MS + 2000, baseDelayMs: 500 });
  }

  /**
   * Track usage statistics
   * @private
   */
  trackUsage(provider, model, usage) {
    const key = `${provider}:${model}`;

    if (!this.usageStats.has(key)) {
      this.usageStats.set(key, {
        requests: 0,
        totalTokens: 0,
        inputTokens: 0,
        outputTokens: 0,
        estimatedCost: 0,
      });
    }

    const stats = this.usageStats.get(key);
    stats.requests++;
    stats.totalTokens += usage.totalTokens || 0;
    stats.inputTokens += usage.inputTokens || 0;
    stats.outputTokens += usage.outputTokens || 0;
    stats.estimatedCost += this.config.calculateCost(provider, model, usage);
  }

  /**
   * Get usage statistics
   * @returns {Object} Usage stats by provider and model
   */
  getUsageStats() {
    const stats = {};

    for (const [key, value] of this.usageStats.entries()) {
      stats[key] = { ...value };
    }

    return stats;
  }

  /**
   * Reset usage statistics
   */
  resetUsageStats() {
    this.usageStats.clear();
  }

  /**
   * Get available providers
   * @returns {Array} List of configured providers
   */
  getAvailableProviders() {
    return Array.from(this.providers.keys());
  }

  /**
   * Check if provider is available
   * @param {string} providerName - Provider to check
   * @returns {boolean}
   */
  isProviderAvailable(providerName) {
    return this.providers.has(providerName);
  }

  /**
   * Get provider capabilities
   * @param {string} providerName - Provider name
   * @returns {Object} Capabilities
   */
  getProviderCapabilities(providerName) {
    const provider = this.providers.get(providerName);
    return provider ? provider.getCapabilities() : null;
  }
}

// Export singleton instance
export const aiProvider = new AIProviderService();
