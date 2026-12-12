# AI Services

Unified AI provider system: Claude (Anthropic), Qwen, DeepSeek and OpenAI.

## Which AI answers (owner, 2026-12-12)

- **Claude is the default** whenever `ANTHROPIC_API_KEY` is set. **Qwen is the backup**: when Claude fails for
  any reason (billing or credit, outage, rate limit, time-out, 5xx, refusal), the same request goes to Qwen,
  then to DeepSeek/OpenAI if their keys are set. A failing Claude gets one quick try, no repeat, before Qwen.
  In the assistant's lookup loop, once Claude fails the rest of that question stays on Qwen.
- **The model fits the task** (`aiRouting.js`, `TASK_TIER`):

  | Size | Tasks | Claude | Qwen backup |
  |---|---|---|---|
  | fast | quick, classification, extraction | `claude-haiku-5-5` | `qwen-flash` |
  | balanced | assistant, chat, code, documents | `claude-sonnet-5-5` | `QWEN_MODEL` (qwen-plus) |
  | advanced | analysis, reasoning, planning, scheduling | `claude-opus-5-5` | `qwen3-max`, else `QWEN_MODEL` |

- Optional environment variables: `AI_PROVIDER_ORDER` (e.g. `qwen,anthropic` to put Qwen first again),
  `ANTHROPIC_MODEL_FAST`, `ANTHROPIC_MODEL`, `ANTHROPIC_MODEL_ADVANCED`, `QWEN_MODEL_FAST`, `QWEN_MODEL_ADVANCED`.
- Current Claude models refuse `temperature`; thinking depth is set with `effort` per size instead
  (`CLAUDE_EFFORT`). Sonnet and Opus requests carry the server-side refusal fallback (`fallbacks: "default"`).
- Tests: `test/aiRouting.test.js`.

## Files

- **AIProviderService.js** - Main service with provider registry, fallback handling, and usage tracking
- **AIConfig.js** - Configuration for models, costs, and task-based provider recommendations
- **providers/**
  - **OpenAIProvider.js** - OpenAI integration (GPT-4, embeddings, function calling)
  - **DeepSeekProvider.js** - DeepSeek integration (cost-effective, reasoning mode)
  - **AnthropicProvider.js** - Claude (Haiku/Sonnet/Opus 5.5), tool calls, converts the OpenAI chat format
  - **QwenProvider.js** - Qwen (OpenAI-compatible), tool calls
- **aiRouting.js** - provider order, task → model size, fallback rules

## Usage

```javascript
import { aiProvider } from './services/ai/AIProviderService.js';

// Auto-select best provider for task
const response = await aiProvider.getChatCompletion({
  provider: 'auto',
  task: 'chat', // or 'code', 'analysis', 'reasoning'
  messages: [
    { role: 'user', content: 'Hello!' }
  ],
  config: {
    temperature: 0.7,
    maxTokens: 1000
  }
});

console.log(response.content);
console.log(`Used ${response.provider} with ${response.model}`);
console.log(`Cost: $${response.usage.totalTokens * 0.00001}`);
```

## Configuration

Add to `.env`:

```env
OPENAI_API_KEY="sk-..."
DEEPSEEK_API_KEY="sk-..."
ANTHROPIC_API_KEY="sk-..."
AI_DEFAULT_PROVIDER="deepseek"
```

## Cost Optimization

DeepSeek is recommended as the default provider:
- **10x cheaper** than GPT-4o for similar quality
- **Reasoning mode** for complex analysis
- **Automatic caching** reduces costs further

Example costs (per 1M tokens):
- DeepSeek Chat: $0.14 input / $0.28 output
- GPT-4o: $2.50 input / $10.00 output
- Claude Sonnet: $3.00 input / $15.00 output

## API Routes

See `/api/ai/` endpoints:
- `GET /api/ai/providers` - List available providers
- `POST /api/ai/chat` - Chat completion
- `POST /api/ai/chat/stream` - Streaming response
- `POST /api/ai/embeddings` - Create embeddings
- `POST /api/ai/test` - Test provider connection
- `GET /api/ai/usage` - Usage statistics

Full documentation: `src/backend/AI_PROVIDER_GUIDE.md`
