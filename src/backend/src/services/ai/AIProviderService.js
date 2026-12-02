/**
 * Unified AI Provider Service
 * Abstract interface for multiple LLM providers (Qwen, DeepSeek, OpenAI, Anthropic)
 * Handles provider selection, fallback, rate limiting, and cost tracking
 *
 * PRIMARY PROVIDER: Qwen whenever QWEN_API_KEY is set (owner, 2026-12-01). It is the only one
 * wired for tool calls, which the assistant uses to look records up (services/ai/assistantAgent.js).
 * FALLBACK CHAIN: Qwen → DeepSeek → OpenAI → Anthropic, each only when its key is set.
 *
 * Setup: put the keys in the host's environment variables (Vercel: Settings → Environment Variables):
 *   QWEN_API_KEY (and optionally QWEN_REGION, QWEN_BASE_URL, QWEN_MODEL: see qwenSettings.js),
 *   DEEPSEEK_API_KEY, OPENAI_API_KEY, ANTHROPIC_API_KEY.
 */

import { guarded } from '../../lib/outbound.js';
import { OpenAIProvider } from './providers/OpenAIProvider.js';
import { DeepSeekProvider } from './providers/DeepSeekProvider.js';
import { AnthropicProvider } from './providers/AnthropicProvider.js';
import { QwenProvider } from './providers/QwenProvider.js';
import { qwenSettings } from './qwenSettings.js';
import { AIConfig } from './AIConfig.js';
import { getSupabaseSecret } from '../../config/supabaseClient.js';

export const AI_TIMEOUT_MS = Number(process.env.AI_TIMEOUT_MS) || 25_000;

export

class AIProviderService {
  constructor() {
    this.providers = new Map();
    this.config = new AIConfig();
    this.usageStats = new Map();
    this.initialized = false;
    this.initPromise = this.initializeProviders();
  }

  /**
   * Initialize all configured AI providers
   * Priority order: DeepSeek (primary/default) → OpenAI → Anthropic
   * Fetches API keys from environment or Supabase secrets
   */
  async initializeProviders() {
    // Fetch API keys from Supabase secrets or environment
    const deepseekKey = await getSupabaseSecret('DEEPSEEK_API_KEY');
    const openaiKey = await getSupabaseSecret('OPENAI_API_KEY');
    const anthropicKey = await getSupabaseSecret('ANTHROPIC_API_KEY');

    // Qwen first: it is the primary provider whenever its key is set.
    const qwen = qwenSettings();
    if (qwen) {
      this.providers.set('qwen', new QwenProvider(qwen));
      console.log(JSON.stringify({ level: 'info', msg: 'ai_provider_ready', provider: 'qwen', service: qwen.service, model: qwen.model }));
    }

    if (deepseekKey) {
      this.providers.set('deepseek', new DeepSeekProvider(deepseekKey));
      console.log(`✅ DeepSeek provider initialized (${qwen ? 'fallback' : 'PRIMARY'})`);
    }

    if (openaiKey) {
      this.providers.set('openai', new OpenAIProvider(openaiKey));
      console.log('✅ OpenAI provider initialized (fallback)');
    }

    if (anthropicKey) {
      this.providers.set('anthropic', new AnthropicProvider(anthropicKey));
      console.log('✅ Anthropic provider initialized (fallback)');
    }

    if (this.providers.size === 0) {
      console.warn('⚠️  No AI providers configured. Add QWEN_API_KEY to the environment variables');
    }

    this.initialized = true;
  }

  /**
   * Ensure providers are initialized before use
   */
  async ensureInitialized() {
    if (!this.initialized) {
      await this.initPromise;
    }
  }

  /**
   * Get chat completion from specified provider or auto-select best provider
   * @param {Object} options - Chat completion options
   * @param {string} options.provider - Provider name (openai, deepseek, anthropic) or 'auto'
   * @param {string} options.task - Task type (chat, code, analysis, reasoning, etc.)
   * @param {Array} options.messages - Chat messages
   * @param {string} options.model - Specific model override
   * @param {Object} options.config - Additional config (temperature, maxTokens, etc.)
   * @returns {Promise<Object>} Chat completion response
   */
  async getChatCompletion(options) {
    // Ensure providers are initialized
    await this.ensureInitialized();

    const {
      provider = 'auto',
      task = 'chat',
      messages,
      model,
      config = {},
    } = options;

    // Select provider and model
    const { selectedProvider, selectedModel } = this.selectProvider(provider, task, model);

    if (!selectedProvider) {
      throw new Error('No AI provider available. Configure API keys in .env');
    }

    try {
      // Get provider instance
      const providerInstance = this.providers.get(selectedProvider);

      // Call provider with retry logic
      const response = await this.withRetry(
        () => providerInstance.chatCompletion({
          model: selectedModel,
          messages,
          ...config,
        }),
        selectedProvider
      );

      // Track usage
      this.trackUsage(selectedProvider, selectedModel, response.usage);

      return {
        provider: selectedProvider,
        model: selectedModel,
        content: response.content,
        usage: response.usage,
        finishReason: response.finishReason,
      };
    } catch (error) {
      console.error(`Error with ${selectedProvider}:`, error.message);

      // Try fallback provider if available
      if (provider === 'auto') {
        return this.tryFallback(options, selectedProvider, error);
      }

      throw error;
    }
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
   * Stream chat completion
   * @param {Object} options - Chat options
   * @returns {AsyncGenerator} Stream of response chunks
   */
  async *streamChatCompletion(options) {
    const {
      provider = 'auto',
      task = 'chat',
      messages,
      model,
      config = {},
    } = options;

    const { selectedProvider, selectedModel } = this.selectProvider(provider, task, model);

    if (!selectedProvider) {
      throw new Error('No AI provider available');
    }

    const providerInstance = this.providers.get(selectedProvider);

    try {
      const stream = providerInstance.streamChatCompletion({
        model: selectedModel,
        messages,
        ...config,
      });

      let totalTokens = 0;

      for await (const chunk of stream) {
        totalTokens += chunk.usage?.totalTokens || 0;
        yield {
          provider: selectedProvider,
          model: selectedModel,
          ...chunk,
        };
      }

      // Track final usage
      this.trackUsage(selectedProvider, selectedModel, { totalTokens });
    } catch (error) {
      console.error(`Stream error with ${selectedProvider}:`, error.message);
      throw error;
    }
  }

  /**
   * Select best provider and model for task
   * @private
   */
  selectProvider(provider, task, modelOverride) {
    // If specific provider requested
    if (provider !== 'auto' && this.providers.has(provider)) {
      return {
        selectedProvider: provider,
        selectedModel: modelOverride || this.modelOf(provider, task),
      };
    }

    // Qwen answers everything while it is configured.
    if (this.providers.has('qwen')) {
      return { selectedProvider: 'qwen', selectedModel: modelOverride || this.modelOf('qwen', task) };
    }

    // Auto-select based on task and availability
    const recommendation = this.config.recommendProvider(task, Array.from(this.providers.keys()));

    if (!recommendation) {
      return { selectedProvider: null, selectedModel: null };
    }

    return {
      selectedProvider: recommendation.provider,
      selectedModel: modelOverride || recommendation.model,
    };
  }

  /** The model a provider uses for a task. Qwen's model comes from its settings (QWEN_MODEL). */
  modelOf(provider, task) {
    const instance = this.providers.get(provider);
    if (instance?.model) return instance.model;
    return this.config.getModelForTask(provider, task);
  }

  /** The configured provider that can call tools (look records up), or null. */
  async toolProvider() {
    await this.ensureInitialized();
    for (const [name, instance] of this.providers) {
      if (instance.getCapabilities?.().supports?.tools) return name;
    }
    return null;
  }

  /**
   * One step of a conversation in which the model may ask for tools.
   * Returns { provider, model, content, toolCalls, usage }. Same repeat and time-limit rules as every call.
   */
  async chatWithTools({ provider, messages, tools, config = {} }) {
    await this.ensureInitialized();
    const instance = this.providers.get(provider);
    if (!instance) throw new Error('No AI provider available');
    const model = this.modelOf(provider, 'chat');
    const response = await this.withRetry(() => instance.chatCompletion({ model, messages, tools, ...config }), provider);
    this.trackUsage(provider, model, response.usage || {});
    return { provider, model, content: response.content, toolCalls: response.toolCalls || [], usage: response.usage };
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
   * Try fallback provider on failure
   * @private
   */
  async tryFallback(options, failedProvider, cause) {
    const availableProviders = Array.from(this.providers.keys())
      .filter(p => p !== failedProvider);

    if (availableProviders.length === 0) {
      // Nothing else to try: report the failure itself, not the absence of a second provider.
      throw cause || new Error('No fallback provider available');
    }

    // Prefer DeepSeek as fallback if available and not the failed provider
    const fallbackProvider = availableProviders.includes('deepseek') ? 'deepseek' : availableProviders[0];

    console.log(`🔄 Falling back from ${failedProvider} to ${fallbackProvider}...`);

    return this.getChatCompletion({
      ...options,
      provider: fallbackProvider,
    });
  }

  /**
   * Retry logic with exponential backoff
   * @private
   */
  async withRetry(fn, providerName) {
    // One repeat at most, only on a failure that can pass, with a time limit on each try and a
    // breaker per provider (lib/outbound.js). A 4xx from the provider is never repeated.
    return guarded(`ai:${providerName}`, () => fn(), { repeatable: true, tries: 2, timeoutMs: AI_TIMEOUT_MS + 2000, baseDelayMs: 500 });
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
