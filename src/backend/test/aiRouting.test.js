// Claude is the default AI; Qwen answers whenever Claude fails; each task gets a model of its size (owner, 2026-12-12).
import test from 'node:test';
import assert from 'node:assert/strict';
import { providerOrder, tierOf, claudeModels, qwenModels, modelRefused } from '../src/services/ai/aiRouting.js';
import { AIProviderService } from '../src/services/ai/AIProviderService.js';
import { AnthropicProvider, buildRequest, toAnthropicMessages, fromAnthropicReply, FALLBACK_BETA, MIN_MAX_TOKENS } from '../src/services/ai/providers/AnthropicProvider.js';
import { QwenProvider, forQwen } from '../src/services/ai/providers/QwenProvider.js';
import { runAgent } from '../src/services/ai/assistantAgent.js';
import { resetOutbound } from '../src/lib/outbound.js';

const fail = (status, message = `failed ${status}`) => Object.assign(new Error(message), { status });

/** A provider stand-in that records each call and answers from `answer(call)` (throw to fail). */
function fake(name, answer, { tools = true, models } = {}) {
  const calls = [];
  return {
    name, calls,
    model: models?.balanced || `${name}-base`,
    models: models || { fast: `${name}-fast`, balanced: `${name}-base`, advanced: `${name}-big` },
    async chatCompletion(opts) { calls.push(opts); return answer(opts); },
    async *streamChatCompletion(opts) { calls.push(opts); const out = await answer(opts); yield { type: 'content', content: out.content, fullContent: out.content }; },
    getCapabilities: () => ({ supports: { tools } }),
  };
}
const ok = (content) => () => ({ content, toolCalls: [], usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } });
const service = (entries, env = {}) => { resetOutbound(); return new AIProviderService({ providers: new Map(entries), env }); };

test('order: Claude first, then Qwen, then the rest; AI_PROVIDER_ORDER can change it', () => {
  assert.deepEqual(providerOrder(['deepseek', 'qwen', 'anthropic']), ['anthropic', 'qwen', 'deepseek']);
  assert.deepEqual(providerOrder(['qwen', 'deepseek']), ['qwen', 'deepseek']);
  assert.deepEqual(providerOrder(['qwen', 'anthropic'], { AI_PROVIDER_ORDER: 'qwen, anthropic' }), ['qwen', 'anthropic']);
  assert.deepEqual(providerOrder(['qwen'], { AI_PROVIDER_ORDER: 'anthropic' }), ['qwen']);
});

test('model size per task: Haiku for quick work, Sonnet for the assistant, Opus for planning, each with a Qwen match', () => {
  assert.equal(tierOf('quick'), 'fast');
  assert.equal(tierOf('classification'), 'fast');
  assert.equal(tierOf('assistant'), 'balanced');
  assert.equal(tierOf('chat'), 'balanced');
  assert.equal(tierOf('analysis'), 'advanced');
  assert.equal(tierOf('scheduling'), 'advanced');
  assert.equal(tierOf('something-new'), 'balanced');
  assert.deepEqual(claudeModels({}), { fast: 'claude-haiku-5-5', balanced: 'claude-sonnet-5-5', advanced: 'claude-opus-5-5' });
  assert.equal(claudeModels({ ANTHROPIC_MODEL_ADVANCED: 'claude-fable-5-2' }).advanced, 'claude-fable-5-2');
  assert.deepEqual(qwenModels('qwen-plus', 'custom', {}), { fast: 'qwen-flash', balanced: 'qwen-plus', advanced: 'qwen3-max' });
  assert.deepEqual(qwenModels('qwen/qwen-plus', 'openrouter', {}), { fast: 'qwen/qwen-plus', balanced: 'qwen/qwen-plus', advanced: 'qwen/qwen-plus' });
  assert.equal(qwenModels('qwen-plus', 'us', { QWEN_MODEL_FAST: 'qwen-turbo' }).fast, 'qwen-turbo');
});

test('Claude answers when it works, with the model for the task; Qwen is never called', async () => {
  const claude = fake('anthropic', ok('from claude'));
  const qwen = fake('qwen', ok('from qwen'));
  const ai = service([['qwen', qwen], ['anthropic', claude]]);
  const r = await ai.getChatCompletion({ task: 'analysis', messages: [{ role: 'user', content: 'plan' }] });
  assert.equal(r.provider, 'anthropic');
  assert.equal(r.content, 'from claude');
  assert.equal(r.model, 'anthropic-big');
  assert.equal(claude.calls[0].tier, 'advanced');
  assert.equal(qwen.calls.length, 0);
});

for (const [why, error] of [
  ['billing / credit', fail(402, 'Your credit balance is too low')],
  ['a credit 400', fail(400, 'Your credit balance is too low to access the Anthropic API')],
  ['rate limit', fail(429)],
  ['overloaded', fail(529)],
  ['outage', fail(503)],
  ['bad key', fail(401)],
  ['no connection', new Error('ECONNRESET')],
  ['a refusal', Object.assign(new Error('Claude declined this request'), { kind: 'REFUSAL' })],
]) {
  test(`Claude fails (${why}): Qwen answers with the model of the same size, after one try at Claude`, async () => {
    const claude = fake('anthropic', () => { throw error; });
    const qwen = fake('qwen', ok('from qwen'));
    const ai = service([['anthropic', claude], ['qwen', qwen]]);
    const r = await ai.getChatCompletion({ task: 'quick', messages: [{ role: 'user', content: 'hi' }] });
    assert.equal(r.provider, 'qwen');
    assert.equal(r.content, 'from qwen');
    assert.equal(r.model, 'qwen-fast');
    assert.equal(claude.calls.length, 1, 'no repeat at Claude while Qwen is waiting');
  });
}

test('Qwen does not have the sized model: its own base model answers', async () => {
  const claude = fake('anthropic', () => { throw fail(503); });
  const qwen = fake('qwen', (o) => { if (o.model === 'qwen-big') throw fail(404, 'model not found'); return ok('base')(); });
  const r = await service([['anthropic', claude], ['qwen', qwen]]).getChatCompletion({ task: 'reasoning', messages: [] });
  assert.equal(r.model, 'qwen-base');
  assert.deepEqual(qwen.calls.map((c) => c.model), ['qwen-big', 'qwen-base']);
  assert.equal(modelRefused(fail(400, 'Your credit balance is too low')), false);
  assert.equal(modelRefused(fail(400, 'The model `x` does not exist')), true);
});

test('both fail: the last failure is reported; a provider asked for by name gets no fallback', async () => {
  const claude = fake('anthropic', () => { throw fail(402); });
  const qwen = fake('qwen', () => { throw fail(500); });
  const ai = service([['anthropic', claude], ['qwen', qwen]]);
  await assert.rejects(ai.getChatCompletion({ messages: [] }), (e) => e.status === 500);
  resetOutbound();
  await assert.rejects(ai.getChatCompletion({ provider: 'anthropic', messages: [] }), (e) => e.status === 402);
  assert.equal(qwen.calls.length, 2, 'Qwen is the last in line, so it gets its one repeat on a 5xx, and nothing when Claude was asked for by name');
});

test('streaming falls back to Qwen when Claude fails before any text', async () => {
  const claude = { ...fake('anthropic', ok('x')), async *streamChatCompletion() { throw fail(529); yield undefined; } }; // eslint-disable-line no-unreachable
  const qwen = fake('qwen', ok('streamed'));
  const out = [];
  for await (const chunk of service([['anthropic', claude], ['qwen', qwen]]).streamChatCompletion({ messages: [] })) out.push(chunk);
  assert.equal(out[0].provider, 'qwen');
  assert.equal(out[0].content, 'streamed');
});

test('the assistant: tool providers in order, and after Claude fails it stays with Qwen for the rest of the question', async () => {
  let claudeUp = false;
  const claude = fake('anthropic', () => { if (!claudeUp) throw fail(503); return ok('claude')(); });
  const rounds = [
    { content: '', toolCalls: [{ id: 'c1', name: 'look_up', arguments: '{"path":"/api/orders"}' }] },
    { content: 'There are 3 open orders.', toolCalls: [] },
  ];
  const qwen = fake('qwen', () => { claudeUp = true; return { ...rounds.shift(), usage: {} }; });
  const deepseek = fake('deepseek', ok('ds'), { tools: false });
  const ai = service([['deepseek', deepseek], ['qwen', qwen], ['anthropic', claude]]);
  assert.deepEqual(await ai.toolProviders(), ['anthropic', 'qwen']);
  const app = { handle: () => {} };
  const answer = await runAgent({ messages: [{ role: 'user', content: 'open orders?' }], user: { role: 'ADMIN' }, app, req: { headers: {} }, ai });
  assert.equal(answer.content, 'There are 3 open orders.');
  assert.equal(answer.provider, 'qwen');
  assert.equal(claude.calls.length, 1, 'Claude is not tried again in the same question');
  assert.equal(qwen.calls[0].tier, 'balanced');
});

test('Claude request: OpenAI-format conversation and tools become Messages API blocks; no temperature; effort per size', () => {
  const messages = [
    { role: 'system', content: 'rules' },
    { role: 'user', content: 'how many orders?' },
    { role: 'assistant', content: '', tool_calls: [{ id: 't1', type: 'function', function: { name: 'look_up', arguments: '{"path":"/api/orders"}' } }, { id: 't2', type: 'function', function: { name: 'look_up', arguments: 'not json' } }] },
    { role: 'tool', tool_call_id: 't1', content: '{"totalRecords":3}' },
    { role: 'tool', tool_call_id: 't2', content: '{}' },
  ];
  const tools = [{ type: 'function', function: { name: 'look_up', description: 'read', parameters: { type: 'object', properties: { path: { type: 'string' } } } } }];
  const body = buildRequest({ model: 'claude-sonnet-5-5', messages, tools, maxTokens: 800, tier: 'balanced', temperature: 0.2 });
  assert.equal(body.system, 'rules');
  assert.equal(body.max_tokens, MIN_MAX_TOKENS);
  assert.equal('temperature' in body, false);
  assert.deepEqual(body.output_config, { effort: 'low' });
  assert.deepEqual(body.tools, [{ name: 'look_up', description: 'read', input_schema: tools[0].function.parameters }]);
  assert.deepEqual(body.tool_choice, { type: 'auto' });
  assert.deepEqual(body.betas, [FALLBACK_BETA]);
  assert.equal(body.fallbacks, 'default');
  assert.deepEqual(body.messages[1].content, [
    { type: 'tool_use', id: 't1', name: 'look_up', input: { path: '/api/orders' } },
    { type: 'tool_use', id: 't2', name: 'look_up', input: {} },
  ]);
  assert.equal(body.messages.length, 3, 'both tool results go back in one user message');
  assert.deepEqual(body.messages[2].content.map((b) => b.tool_use_id), ['t1', 't2']);
  const haiku = buildRequest({ model: 'claude-haiku-5-5', messages: [{ role: 'user', content: 'x' }], tier: 'fast' });
  assert.equal(haiku.betas, undefined, 'Haiku has no server-side refusal fallback');
  assert.deepEqual(buildRequest({ model: 'claude-opus-5-5', messages: [], tier: 'advanced' }).output_config, { effort: 'medium' });
});

test('Claude\'s own blocks (thinking included) are replayed unchanged; Qwen never sees them', () => {
  const raw = [{ type: 'thinking', thinking: '', signature: 'sig' }, { type: 'tool_use', id: 't1', name: 'look_up', input: { path: '/api/x' } }];
  const msg = { role: 'assistant', content: '', tool_calls: [{ id: 't1', type: 'function', function: { name: 'look_up', arguments: '{}' } }], providerContent: { provider: 'anthropic', content: raw } };
  assert.deepEqual(toAnthropicMessages([{ role: 'user', content: 'q' }, msg]).messages[1].content, raw);
  const forQ = forQwen([msg]);
  assert.equal('providerContent' in forQ[0], false);
  assert.deepEqual(forQ[0].tool_calls, msg.tool_calls);
});

test('Claude replies: text and tool calls are read; a refusal or an empty reply fails over', () => {
  const r = fromAnthropicReply({ stop_reason: 'tool_use', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Checking.' }, { type: 'tool_use', id: 't9', name: 'look_up', input: { path: '/api/jobs' } }], usage: { input_tokens: 10, output_tokens: 5 } });
  assert.equal(r.content, 'Checking.');
  assert.deepEqual(r.toolCalls, [{ id: 't9', name: 'look_up', arguments: '{"path":"/api/jobs"}' }]);
  assert.equal(r.raw.length, 3);
  assert.equal(r.usage.totalTokens, 15);
  assert.throws(() => fromAnthropicReply({ stop_reason: 'refusal', content: [] }), /declined/);
  assert.throws(() => fromAnthropicReply({ stop_reason: 'max_tokens', content: [{ type: 'thinking', thinking: '' }] }), /no answer/);
});

test('AnthropicProvider sends Sonnet/Opus through the beta endpoint with fallbacks, Haiku through the plain one', async () => {
  const sent = [];
  const reply = { stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 1, output_tokens: 1 } };
  const client = { messages: { create: async (b) => { sent.push(['plain', b]); return reply; } }, beta: { messages: { create: async (b) => { sent.push(['beta', b]); return reply; } } } };
  const p = new AnthropicProvider('k', { client });
  await p.chatCompletion({ model: 'claude-sonnet-5-5', messages: [{ role: 'user', content: 'hi' }], tier: 'balanced' });
  await p.chatCompletion({ model: 'claude-haiku-5-5', messages: [{ role: 'user', content: 'hi' }], tier: 'fast' });
  assert.deepEqual(sent.map(([kind, b]) => [kind, b.model]), [['beta', 'claude-sonnet-5-5'], ['plain', 'claude-haiku-5-5']]);
  assert.equal(p.getCapabilities().supports.tools, true);
});

test('QwenProvider has a model of each size and keeps Claude blocks out of its requests', async () => {
  const sent = [];
  const client = { chat: { completions: { create: async (b) => { sent.push(b); return { choices: [{ message: { content: 'ok' } }], usage: {} }; } } } };
  const q = new QwenProvider({ apiKey: 'k', baseURL: 'http://x', model: 'qwen-plus', service: 'us', client });
  assert.deepEqual(q.models, { fast: 'qwen-flash', balanced: 'qwen-plus', advanced: 'qwen3-max' });
  await q.chatCompletion({ model: 'qwen-plus', messages: [{ role: 'assistant', content: 'a', providerContent: { provider: 'anthropic', content: [] } }] });
  assert.equal('providerContent' in sent[0].messages[0], false);
});

// The real SDK clients against local stand-ins for both services: what an outage or billing error from the
// real Anthropic API looks like on the wire, and Qwen answering it. No outside service is called.
test('real clients: Anthropic answers 402 (billing), the server moves to Qwen; when Anthropic is back, Claude answers again', async () => {
  const http = await import('node:http');
  let claudeStatus = 402;
  const claudeHits = [];
  const qwenHits = [];
  const serve = (handler) => new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => handler(req, JSON.parse(raw || '{}'), res));
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
  const anthropicStub = await serve((req, body, res) => {
    claudeHits.push({ url: req.url, beta: req.headers['anthropic-beta'], body });
    if (claudeStatus !== 200) {
      res.writeHead(claudeStatus, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ type: 'error', error: { type: 'billing_error', message: 'Your credit balance is too low' } }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: 'claude here' }], stop_reason: 'end_turn', usage: { input_tokens: 3, output_tokens: 2 } }));
  });
  const qwenStub = await serve((req, body, res) => {
    qwenHits.push(body);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'x', object: 'chat.completion', created: 0, model: body.model, choices: [{ index: 0, message: { role: 'assistant', content: 'qwen here' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
  });
  try {
    const Anthropic = (await import('@anthropic-ai/sdk')).default;
    const claude = new AnthropicProvider('k', { client: new Anthropic({ apiKey: 'k', baseURL: `http://127.0.0.1:${anthropicStub.address().port}`, maxRetries: 0 }) });
    const qwen = new QwenProvider({ apiKey: 'k', baseURL: `http://127.0.0.1:${qwenStub.address().port}/v1`, model: 'qwen-plus', service: 'us' });
    const ai = service([['qwen', qwen], ['anthropic', claude]]);

    const down = await ai.getChatCompletion({ task: 'chat', messages: [{ role: 'user', content: 'hello' }], config: { temperature: 0.4 } });
    assert.equal(down.provider, 'qwen');
    assert.equal(down.content, 'qwen here');
    assert.equal(down.model, 'qwen-plus');
    assert.equal(claudeHits.length, 1);
    assert.equal(claudeHits[0].body.model, 'claude-sonnet-5-5');
    assert.equal(claudeHits[0].beta, FALLBACK_BETA);
    assert.equal('temperature' in claudeHits[0].body, false, 'current Claude models refuse temperature');

    const quick = await ai.getChatCompletion({ task: 'quick', messages: [{ role: 'user', content: 'hi' }] });
    assert.equal(quick.model, 'qwen-flash');

    claudeStatus = 200;
    const back = await ai.getChatCompletion({ task: 'analysis', messages: [{ role: 'user', content: 'plan' }] });
    assert.equal(back.provider, 'anthropic');
    assert.equal(back.content, 'claude here');
    assert.equal(claudeHits.at(-1).body.model, 'claude-opus-5-5');
    assert.deepEqual(claudeHits.at(-1).body.output_config, { effort: 'medium' });
    assert.equal(qwenHits.length, 2);
  } finally {
    anthropicStub.close();
    qwenStub.close();
  }
});
