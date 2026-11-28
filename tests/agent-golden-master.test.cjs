const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const base = loadTsModule('src/ai/providers/base.ts');
const neutralTypes = loadTsModule('src/agent-core/protocol/types.ts');
const legacyAgentTypes = loadTsModule('src/services/agent/kernel/agentTypes.ts');
const { buildOpenAiAgentPayload } = loadTsModule('src/services/agent/transport/openAiAgentAdapter.ts');
const { buildClaudeAgentPayload } = loadTsModule('src/services/agent/transport/claudeAgentAdapter.ts');
const { buildGeminiAgentPayload } = loadTsModule('src/services/agent/transport/geminiAgentAdapter.ts');
const { estimatePromptTokens, estimateCalibratedPromptTokens } = loadTsModule('src/ai/aiContextBudget.ts');
const { contextWindowPolicy } = loadTsModule('src/ai/context/contextWindowPolicy.ts');
const { buildNormalChatPrompt } = loadTsModule('src/ai/promptBuilder.ts');

test('GM-01: 中立协议类型模块可独立零宿主加载，base.ts 向后兼容且正确分发全部事件', async () => {
  assert.ok(neutralTypes && typeof neutralTypes === 'object');
  assert.ok(legacyAgentTypes && typeof legacyAgentTypes === 'object');

  assert.equal(base.normalizeBaseUrl('https://api.openai.com/v1/chat/completions/'), 'https://api.openai.com/v1');
  assert.equal(base.providerEndpoint('https://api.deepseek.com/', 'chat/completions'), 'https://api.deepseek.com/chat/completions');

  const received = [];
  const handler = async (ev) => {
    received.push(ev);
  };

  // 高频 delta 非阻塞派发
  const deltaRet = base.dispatchAiStreamEvent(handler, { type: 'answer_delta', text: 'hi' });
  assert.equal(deltaRet, undefined);

  // 关键里程碑事件按 Promise 返回供调用方 await 保序
  await base.dispatchAiStreamEvent(handler, {
    type: 'server_tool_start',
    callId: 'srv_1',
    name: 'web_search',
    query: 'Pixory',
    providerNative: true,
  });
  await base.dispatchAiStreamEvent(handler, {
    type: 'citation_delta',
    citations: [{ id: 'c1', sourceType: 'web', title: 'Example', url: 'https://example.com' }],
  });
  await base.dispatchAiStreamEvent(handler, { type: 'completed', finishReason: 'stop' });

  assert.deepEqual(
    received.map((e) => e.type),
    ['answer_delta', 'server_tool_start', 'citation_delta', 'completed']
  );
});

test('GM-02: 三大厂商 Agent Payload 默认契约（无新特性/无原生搜索时与基线完全一致）', () => {
  const sampleMessages = [
    { id: 'u1', role: 'user', content: '查一下今天日程' },
    {
      id: 'a1',
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: '先查工具', signature: 'sig_abc' },
        { type: 'tool_call', toolCall: { id: 'tc_1', name: 'doc_inspect', arguments: '{"uri":"a.md"}' } },
      ],
      toolCalls: [{ id: 'tc_1', name: 'doc_inspect', arguments: '{"uri":"a.md"}' }],
    },
    { id: 't1', role: 'tool', toolCallId: 'tc_1', content: '{"ok":true}' },
  ];
  const sampleTools = [
    {
      name: 'doc_inspect',
      description: 'Inspect doc',
      parameters: { type: 'object', properties: { uri: { type: 'string' } }, required: ['uri'] },
    },
  ];

  const openAiPayload = buildOpenAiAgentPayload({
    apiKey: 'k',
    baseUrl: 'https://api.openai.com/v1',
    modelId: 'gpt-5.4',
    systemPrompt: 'sys',
    messages: sampleMessages,
    tools: sampleTools,
  });
  assert.deepEqual(openAiPayload, {
    model: 'gpt-5.4',
    messages: [
      { role: 'system', content: 'sys' },
      { role: 'user', content: '查一下今天日程' },
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          { id: 'tc_1', type: 'function', function: { name: 'doc_inspect', arguments: '{"uri":"a.md"}' } },
        ],
      },
      { role: 'tool', tool_call_id: 'tc_1', content: '{"ok":true}' },
    ],
    stream: true,
    stream_options: { include_usage: true },
    tools: [
      {
        type: 'function',
        function: {
          name: 'doc_inspect',
          description: 'Inspect doc',
          parameters: { type: 'object', properties: { uri: { type: 'string' } }, required: ['uri'] },
        },
      },
    ],
    tool_choice: 'auto',
  });

  const claudePayload = buildClaudeAgentPayload({
    apiKey: 'k',
    baseUrl: 'https://api.anthropic.com',
    modelId: 'claude-sonnet-4.5',
    systemPrompt: 'sys',
    messages: sampleMessages,
    tools: sampleTools,
    maxOutputTokens: 2048,
  });
  assert.deepEqual(claudePayload, {
    model: 'claude-sonnet-4.5',
    max_tokens: 2048,
    system: 'sys',
    stream: true,
    messages: [
      { role: 'user', content: '查一下今天日程' },
      {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: '先查工具', signature: 'sig_abc' },
          { type: 'tool_use', id: 'tc_1', name: 'doc_inspect', input: { uri: 'a.md' } },
        ],
      },
      {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 'tc_1', content: '{"ok":true}' }],
      },
    ],
    tools: [
      {
        name: 'doc_inspect',
        description: 'Inspect doc',
        input_schema: { type: 'object', properties: { uri: { type: 'string' } }, required: ['uri'] },
      },
    ],
  });

  const geminiPayload = buildGeminiAgentPayload({
    apiKey: 'k',
    baseUrl: 'https://generativelanguage.googleapis.com',
    modelId: 'gemini-2.5-flash',
    systemPrompt: 'sys',
    messages: sampleMessages,
    tools: sampleTools,
  });
  assert.deepEqual(geminiPayload, {
    systemInstruction: { parts: [{ text: 'sys' }] },
    contents: [
      { role: 'user', parts: [{ text: '查一下今天日程' }] },
      {
        role: 'model',
        parts: [
          { text: '先查工具', thoughtSignature: 'sig_abc' },
          { functionCall: { name: 'doc_inspect', args: { uri: 'a.md' } } },
        ],
      },
      {
        role: 'user',
        parts: [
          {
            functionResponse: {
              name: 'doc_inspect',
              response: { output: { ok: true }, isError: false },
            },
          },
        ],
      },
    ],
    tools: [
      {
        functionDeclarations: [
          {
            name: 'doc_inspect',
            description: 'Inspect doc',
            parameters: { type: 'object', properties: { uri: { type: 'string' } }, required: ['uri'] },
          },
        ],
      },
    ],
  });
});

test('GM-03: Token 估算、窗口策略与 Prompt 构建确定性兜底快照', () => {
  assert.equal(estimatePromptTokens('Hello 世界'), 4);
  assert.equal(estimateCalibratedPromptTokens('测试文本abc', { providerType: 'deepseek' }), 6);
  assert.deepEqual(contextWindowPolicy(30), { windowTarget: 30, maxBuffer: 8, chunkSize: 8 });
  assert.deepEqual(contextWindowPolicy(4), { windowTarget: 4, maxBuffer: 2, chunkSize: 2 });

  const promptInput = {
    chatMode: 'companion',
    memoryEpoch: 'epoch-fixed-1',
    systemPrompt: '你是一个冷静克制的助手。',
    userMessage: '你好',
  };
  const p1 = buildNormalChatPrompt(promptInput);
  const p2 = buildNormalChatPrompt(promptInput);

  assert.equal(p1.cacheMetadata.stableCoreHash, p2.cacheMetadata.stableCoreHash);
  assert.equal(p1.cacheMetadata.stablePrefixHash, p2.cacheMetadata.stablePrefixHash);
  assert.deepEqual(
    p1.promptLayers.map((l) => l.name),
    [
      'stable_app_policy',
      'stable_role',
      'stable_material_rules',
      'stable_tool_definitions',
      'memory_snapshot',
      'summary_archive',
      'history_window',
      'companion_runtime',
      'temporal_open_loops',
      'summary_bridge',
      'user_observation',
      'dynamic_memory',
      'retrieval_context',
      'current_user_message',
    ]
  );
});

test('GM-04: 新增纯 JS 开源底座（zod / eventsource-parser / jsonrepair / htmlparser2+domutils）冒烟验证', () => {
  const { z } = require('zod');
  const { createParser } = require('eventsource-parser');
  const { jsonrepair } = require('jsonrepair');
  const htmlparser2 = require('htmlparser2');
  const domutils = require('domutils');

  // 1. Zod v4 + toJSONSchema
  const schema = z.object({ query: z.string().min(1), limit: z.number().int().optional() });
  const jsonSchema = z.toJSONSchema(schema);
  assert.equal(jsonSchema.type, 'object');
  assert.ok(jsonSchema.properties.query);
  assert.equal(schema.safeParse({ query: 'pixory' }).success, true);
  assert.equal(schema.safeParse({ query: '' }).success, false);

  // 2. eventsource-parser 多行与 event 类型帧解析
  const parsedEvents = [];
  const sseParser = createParser({
    onEvent(ev) {
      parsedEvents.push({ event: ev.event, data: ev.data });
    },
  });
  sseParser.feed('event: response.web_search_call.searching\n');
  sseParser.feed('data: {"item_id":"ws_1"}\n\n');
  sseParser.feed('data: {"part":\n');
  sseParser.feed('data: 1}\n\n');
  assert.deepEqual(parsedEvents, [
    { event: 'response.web_search_call.searching', data: '{"item_id":"ws_1"}' },
    { event: undefined, data: '{"part":\n1}' },
  ]);

  // 3. jsonrepair 畸形 JSON 修复
  assert.deepEqual(JSON.parse(jsonrepair("{query: 'test', count: 3,}")), { query: 'test', count: 3 });

  // 4. htmlparser2 + domutils 提取正文并剔除 script/style
  const dom = htmlparser2.parseDocument(
    '<html><head><style>.a{}</style></head><body><script>secret()</script><h1>Title</h1><p>Clean Body</p></body></html>'
  );
  for (const noisy of domutils.findAll((el) => el.name === 'script' || el.name === 'style', dom.children)) {
    domutils.removeElement(noisy);
  }
  const body = domutils.findOne((el) => el.name === 'body', dom.children);
  const extracted = domutils.textContent(body);
  assert.ok(extracted.includes('Title') && extracted.includes('Clean Body'));
  assert.equal(extracted.includes('secret()'), false);
});
