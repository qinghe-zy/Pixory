const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  ProviderCapabilityCache,
  DEFAULT_CAPABILITY_DOWNGRADE_TTL_MS,
  resolveProviderCapabilities,
  CordisSpaceKernel,
} = loadTsModule('src/agent-core/index.ts');

const { isNativeDowngradeError } = loadTsModule('src/ai/providers/base.ts');
const { StreamToolAccumulator } = loadTsModule('src/services/agent/transport/streamToolAccumulator.ts');
const {
  buildOpenAiResponsesPayload,
  parseOpenAiResponsesSseEvent,
} = loadTsModule('src/services/agent/transport/openAiResponsesAdapter.ts');
const {
  buildOpenAiAgentPayload,
  parseOpenAiAgentStreamLine,
  streamOpenAiAgentTurn,
} = loadTsModule('src/services/agent/transport/openAiAgentAdapter.ts');
const {
  buildClaudeAgentPayload,
  createClaudeAgentStreamLineParser,
  streamClaudeAgentTurn,
} = loadTsModule('src/services/agent/transport/claudeAgentAdapter.ts');
const {
  buildGeminiAgentPayload,
  parseGeminiAgentChunk,
  streamGeminiAgentTurn,
} = loadTsModule('src/services/agent/transport/geminiAgentAdapter.ts');
const { pixoryTransportPlugin } = loadTsModule('src/services/agent/transport/pixoryTransportPlugin.ts');

function createSseResponse(chunks, status = 200, statusText = 'OK') {
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(controller) {
      for (const c of chunks) {
        controller.enqueue(encoder.encode(c));
      }
      controller.close();
    },
  });
  return new Response(body, {
    status,
    statusText,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

test('NS-01: Provider 能力画像矩阵、中转站保守兜底与 24h 降级缓存 TTL', () => {
  const dsOpenAi = resolveProviderCapabilities({ baseUrl: 'https://api.deepseek.com/v1', modelId: 'deepseek-chat' });
  assert.equal(dsOpenAi.family, 'deepseek');
  assert.equal(dsOpenAi.transportKind, 'openai');
  assert.equal(dsOpenAi.nativeSearchStrategy, 'deepseek_web_tool_api');
  assert.equal(dsOpenAi.deepseekWebApi.searchPath, '/v1/tools/search');
  assert.equal(dsOpenAi.deepseekWebApi.fetchPath, '/v1/tools/fetch');
  assert.equal(dsOpenAi.deepseekWebApi.maxSearchQps, 5);
  assert.equal(dsOpenAi.supportsReasoningContent, true);

  const dsAnthropic = resolveProviderCapabilities({ baseUrl: 'https://api.deepseek.com/anthropic', modelId: 'deepseek-chat' });
  assert.equal(dsAnthropic.family, 'deepseek');
  assert.equal(dsAnthropic.transportKind, 'claude');
  assert.equal(dsAnthropic.nativeSearchStrategy, 'anthropic_web_search');
  assert.equal(dsAnthropic.supportsMidConversationToolChangesHeader, 'mid-conversation-tool-changes-2026-07-01');

  assert.equal(
    resolveProviderCapabilities({ baseUrl: 'https://api.openai.com/v1', modelId: 'gpt-5.4' }).nativeSearchStrategy,
    'openai_responses',
  );
  assert.equal(
    resolveProviderCapabilities({ baseUrl: 'https://api.anthropic.com', modelId: 'claude-sonnet-4.5' }).nativeSearchStrategy,
    'anthropic_web_search',
  );
  assert.equal(
    resolveProviderCapabilities({ baseUrl: 'https://generativelanguage.googleapis.com', modelId: 'gemini-2.5-flash' }).nativeSearchStrategy,
    'gemini_google_search',
  );
  assert.equal(
    resolveProviderCapabilities({ baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', modelId: 'qwen-max' }).nativeSearchStrategy,
    'qwen_enable_search',
  );
  assert.equal(
    resolveProviderCapabilities({ baseUrl: 'https://api.moonshot.cn/v1', modelId: 'moonshot-v1-8k' }).nativeSearchStrategy,
    'kimi_builtin_search',
  );
  assert.equal(
    resolveProviderCapabilities({ baseUrl: 'https://open.bigmodel.cn/api/paas/v4', modelId: 'glm-4-plus' }).nativeSearchStrategy,
    'glm_web_search',
  );
  assert.equal(
    resolveProviderCapabilities({ baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', modelId: 'doubao-pro' }).family,
    'doubao',
  );
  assert.equal(
    resolveProviderCapabilities({ baseUrl: 'https://api.x.ai/v1', modelId: 'grok-3' }).family,
    'xai',
  );
  assert.equal(
    resolveProviderCapabilities({ baseUrl: 'https://openrouter.ai/api/v1', modelId: 'openai/gpt-5' }).nativeSearchStrategy,
    'openrouter_web_plugin',
  );

  // 任意第三方中转站及 query 伪装 URL 必须安全落入保守兜底
  const spoofedRelay = resolveProviderCapabilities({
    baseUrl: 'https://relay.example.com/v1?fake=api.openai.com',
    modelId: 'gpt-5.4',
  });
  assert.equal(spoofedRelay.family, 'generic_openai');
  assert.equal(spoofedRelay.nativeSearchStrategy, 'none');
  assert.equal(spoofedRelay.supportsPromptCaching, false);

  // 24h TTL 缓存验证
  const cache = new ProviderCapabilityCache({ maxEntries: 16 });
  const t0 = 1_700_000_000_000;
  cache.markDowngraded('k1', 'responses_api', DEFAULT_CAPABILITY_DOWNGRADE_TTL_MS, t0);
  assert.equal(cache.isDowngraded('k1', 'responses_api', t0 + DEFAULT_CAPABILITY_DOWNGRADE_TTL_MS - 1), true);
  assert.equal(cache.isDowngraded('k1', 'responses_api', t0 + DEFAULT_CAPABILITY_DOWNGRADE_TTL_MS), false);
});

test('NS-02: OpenAI Responses API (/v1/responses) 载荷/事件解析与 404 自动降级 Chat Completions', async () => {
  const respPayload = buildOpenAiResponsesPayload({
    apiKey: 'sk-test',
    baseUrl: 'https://api.openai.com/v1',
    modelId: 'gpt-5.4',
    systemPrompt: 'sys instructions',
    messages: [{ id: 'u1', role: 'user', content: '查最新消息' }],
    nativeTools: { webSearch: true, searchContextSize: 'high' },
    attachments: [{ type: 'input_image', name: 'pic.png', mimeType: 'image/png', base64Data: 'QUJD' }],
  });
  assert.equal(respPayload.instructions, 'sys instructions');
  assert.equal(respPayload.tools[0].type, 'web_search_preview');
  assert.equal(respPayload.tools[0].search_context_size, 'high');
  assert.equal(respPayload.input[0].content[1].type, 'input_image');
  assert.equal(respPayload.input[0].content[1].image_url, 'data:image/png;base64,QUJD');

  const events = [
    ...parseOpenAiResponsesSseEvent({
      event: 'response.reasoning_summary_text.delta',
      data: JSON.stringify({ type: 'response.reasoning_summary_text.delta', delta: '思考一下' }),
    }),
    ...parseOpenAiResponsesSseEvent({
      event: 'response.output_item.added',
      data: JSON.stringify({
        type: 'response.output_item.added',
        output_index: 0,
        item: { type: 'web_search_call', id: 'ws_1', action: { query: 'Pixory updates' } },
      }),
    }),
    ...parseOpenAiResponsesSseEvent({
      event: 'response.web_search_call.searching',
      data: JSON.stringify({ type: 'response.web_search_call.searching', item_id: 'ws_1', output_index: 0 }),
    }),
    ...parseOpenAiResponsesSseEvent({
      event: 'response.output_text.delta',
      data: JSON.stringify({ type: 'response.output_text.delta', delta: '已查到最新进展' }),
    }),
    ...parseOpenAiResponsesSseEvent({
      event: 'response.output_text.annotation.added',
      data: JSON.stringify({
        type: 'response.output_text.annotation.added',
        annotation_index: 0,
        annotation: { type: 'url_citation', url: 'https://mist01.com/updates', title: 'Mist01' },
      }),
    }),
    ...parseOpenAiResponsesSseEvent({
      event: 'response.completed',
      data: JSON.stringify({ type: 'response.completed', response: { status: 'completed', usage: { total_tokens: 42 } } }),
    }),
  ];
  assert.deepEqual(
    events.map((e) => e.type),
    ['thinking_delta', 'server_tool_start', 'server_tool_progress', 'answer_delta', 'citation_delta', 'provider_usage', 'completed'],
  );

  // 模拟 /responses 返回 404 -> 自动降级到 /chat/completions 并缓存，二次调用跳过 /responses
  const calledUrls = [];
  const mockFetch = async (url) => {
    calledUrls.push(String(url));
    if (String(url).endsWith('/responses')) {
      return new Response(JSON.stringify({ error: { message: 'Not Found' } }), { status: 404 });
    }
    return createSseResponse([
      'data: {"choices":[{"delta":{"content":"降级成功"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
    ]);
  };
  const cache = new ProviderCapabilityCache();
  const received1 = [];
  await streamOpenAiAgentTurn(
    {
      apiKey: 'sk-test',
      baseUrl: 'https://api.openai.com/v1',
      modelId: 'gpt-5.4',
      messages: [{ id: 'u1', role: 'user', content: 'hi' }],
      nativeTools: { webSearch: true },
    },
    (ev) => {
      received1.push(ev);
    },
    mockFetch,
    { capabilityCache: cache },
  );
  assert.deepEqual(calledUrls, [
    'https://api.openai.com/v1/responses',
    'https://api.openai.com/v1/chat/completions',
  ]);
  assert.ok(received1.some((e) => e.type === 'answer_delta' && e.text === '降级成功'));

  const received2 = [];
  await streamOpenAiAgentTurn(
    {
      apiKey: 'sk-test',
      baseUrl: 'https://api.openai.com/v1',
      modelId: 'gpt-5.4',
      messages: [{ id: 'u2', role: 'user', content: 'hi again' }],
      nativeTools: { webSearch: true },
    },
    (ev) => {
      received2.push(ev);
    },
    mockFetch,
    { capabilityCache: cache },
  );
  assert.deepEqual(calledUrls, [
    'https://api.openai.com/v1/responses',
    'https://api.openai.com/v1/chat/completions',
    'https://api.openai.com/v1/chat/completions',
  ]);
});

test('NS-03: Chat Completions 国产多厂商原生搜索字段条件注入、中转站零注入及 400 自动降级', async () => {
  const baseReq = {
    apiKey: 'k',
    messages: [{ id: 'u1', role: 'user', content: 'hello' }],
    nativeTools: { webSearch: true },
  };
  const qwen = buildOpenAiAgentPayload({ ...baseReq, baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', modelId: 'qwen-max' });
  assert.equal(qwen.enable_search, true);

  const glm = buildOpenAiAgentPayload({ ...baseReq, baseUrl: 'https://open.bigmodel.cn/api/paas/v4', modelId: 'glm-4-plus' });
  assert.equal(glm.tools[0].type, 'web_search');

  const kimi = buildOpenAiAgentPayload({ ...baseReq, baseUrl: 'https://api.moonshot.cn/v1', modelId: 'moonshot-v1-8k' });
  assert.equal(kimi.tools[0].type, 'builtin_function');
  assert.equal(kimi.tools[0].function.name, '$web_search');

  const openrouter = buildOpenAiAgentPayload({ ...baseReq, baseUrl: 'https://openrouter.ai/api/v1', modelId: 'openai/gpt-5' });
  assert.deepEqual(openrouter.plugins, [{ id: 'web' }]);

  const relay = buildOpenAiAgentPayload({ ...baseReq, baseUrl: 'https://relay.example.com/v1', modelId: 'qwen-max' });
  assert.equal(relay.enable_search, undefined);
  assert.equal(relay.plugins, undefined);
  assert.equal(relay.tools, undefined);

  // GLM 顶层 web_search 字段解析
  const parsedGlm = parseOpenAiAgentStreamLine(
    `data: ${JSON.stringify({
      web_search: [{ link: 'https://pixory.dev/docs', title: 'Pixory Docs', content: 'snippet' }],
      choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }],
    })}`,
  );
  assert.ok(parsedGlm.some((e) => e.type === 'server_tool_result' && e.citations.length === 1));
  assert.ok(parsedGlm.some((e) => e.type === 'citation_delta'));

  // Qwen HTTP 400 降级重发去掉 enable_search
  const sentBodies = [];
  const cache = new ProviderCapabilityCache();
  await streamOpenAiAgentTurn(
    { ...baseReq, baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', modelId: 'qwen-max' },
    () => undefined,
    async (_url, init) => {
      const body = JSON.parse(String(init.body));
      sentBodies.push(body);
      if (sentBodies.length === 1) {
        return new Response(JSON.stringify({ error: { message: 'unsupported field enable_search' } }), { status: 400 });
      }
      return createSseResponse(['data: {"choices":[{"delta":{"content":"fallback ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n']);
    },
    { capabilityCache: cache },
  );
  assert.equal(sentBodies.length, 2);
  assert.equal(sentBodies[0].enable_search, true);
  assert.equal(sentBodies[1].enable_search, undefined);
  assert.equal(cache.isDowngraded('openai::https://dashscope.aliyuncs.com/compatible-mode/v1::qwen-max', 'native_search'), true);
});

test('NS-04: Claude web_search_20250305、srvtoolu_* 防误当本地工具隔离、citations_delta 与 DeepSeek Anthropic 端点', async () => {
  const payload = buildClaudeAgentPayload({
    apiKey: 'sk-ant',
    baseUrl: 'https://api.anthropic.com',
    modelId: 'claude-sonnet-4.5',
    messages: [
      { id: 'u1', role: 'user', content: '分析图片并搜索' },
      {
        id: 'a1',
        role: 'assistant',
        content: [
          { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: { query: 'Pixory' } },
          {
            type: 'server_tool_result',
            toolUseId: 'srvtoolu_1',
            name: 'web_search_tool_result',
            content: [{ type: 'web_search_result', url: 'https://mist01.com', title: 'Mist01', cited_text: 'Pixory v2' }],
          },
          { type: 'text', text: 'Done' },
        ],
      },
    ],
    nativeTools: { webSearch: true, maxUses: 3, allowedDomains: ['mist01.com'] },
    attachments: [{ type: 'input_image', name: 'a.png', mimeType: 'image/png', base64Data: 'QUJD' }],
  });
  assert.equal(payload.tools[0].type, 'web_search_20250305');
  assert.equal(payload.tools[0].max_uses, 3);
  assert.deepEqual(payload.tools[0].allowed_domains, ['mist01.com']);
  assert.equal(payload.messages[0].content[1].type, 'image');
  assert.equal(payload.messages[1].content[0].type, 'server_tool_use');
  assert.equal(payload.messages[1].content[1].type, 'web_search_tool_result');

  // 有状态 SSE 解析：srvtoolu_01 的 input_json_delta 绝对不能泄漏为客户端 toolCall
  const parser = createClaudeAgentStreamLineParser();
  const acc = new StreamToolAccumulator();
  const sseLines = [
    `data: ${JSON.stringify({ type: 'content_block_start', index: 0, content_block: { type: 'server_tool_use', id: 'srvtoolu_01', name: 'web_search', input: {} } })}`,
    `data: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"query":"Pixory"}' } })}`,
    `data: ${JSON.stringify({ type: 'content_block_stop', index: 0 })}`,
    `data: ${JSON.stringify({ type: 'content_block_start', index: 1, content_block: { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_01', content: [{ type: 'web_search_result', url: 'https://mist01.com', title: 'Official', cited_text: 'Official info' }] } })}`,
    `data: ${JSON.stringify({ type: 'content_block_delta', index: 2, delta: { type: 'citations_delta', citation: { url: 'https://mist01.com/guide', title: 'Guide', cited_text: 'Quoted guide snippet' } } })}`,
    `data: ${JSON.stringify({ type: 'content_block_start', index: 3, content_block: { type: 'tool_use', id: 'toolu_local_1', name: 'doc_inspect', input: {} } })}`,
    `data: ${JSON.stringify({ type: 'content_block_delta', index: 3, delta: { type: 'input_json_delta', partial_json: '{"uri":"notes.md"}' } })}`,
    `data: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'tool_use' } })}`,
  ];
  for (const line of sseLines) {
    for (const ev of parser(line)) {
      acc.processEvent(ev);
    }
  }
  const output = acc.finalize();
  assert.equal(output.toolCalls.length, 1);
  assert.equal(output.toolCalls[0].id, 'toolu_local_1');
  assert.equal(output.serverToolCalls.length, 1);
  assert.equal(output.serverToolCalls[0].callId, 'srvtoolu_01');
  assert.equal(output.citations.length, 2);
  assert.equal(output.citations[1].snippet, 'Quoted guide snippet');

  // 验证多轮回放时不发生 web_search_tool_result 双重嵌套
  const replayedMsg = acc.toAssistantMessage('asst_replay_1');
  const replayedPayload = buildClaudeAgentPayload({
    apiKey: 'sk-ant',
    baseUrl: 'https://api.anthropic.com',
    modelId: 'claude-sonnet-4.5',
    messages: [
      { id: 'u1', role: 'user', content: 'hi' },
      replayedMsg,
    ],
  });
  const srvResBlock = replayedPayload.messages[1].content.find((b) => b.type === 'web_search_tool_result');
  assert.ok(Array.isArray(srvResBlock.content), 'server_tool_result 回放必须直接携带内层数组而不应双重包裹');

  // DeepSeek Anthropic 端点 header 与 400 降级验证
  const dsHeaders = [];
  await streamClaudeAgentTurn(
    {
      apiKey: 'ds-key',
      baseUrl: 'https://api.deepseek.com/anthropic',
      modelId: 'deepseek-chat',
      messages: [{ id: 'u1', role: 'user', content: 'search' }],
      nativeTools: { webSearch: true },
    },
    () => undefined,
    async (_url, init) => {
      dsHeaders.push(init.headers);
      if (dsHeaders.length === 1) {
        return new Response(JSON.stringify({ error: { message: 'tool error' } }), { status: 400 });
      }
      return createSseResponse([
        `data: ${JSON.stringify({ type: 'message_stop' })}\n\n`,
      ]);
    },
    { capabilityCache: new ProviderCapabilityCache() },
  );
  assert.equal(dsHeaders.length, 2);
  assert.equal(dsHeaders[0].Authorization, 'Bearer ds-key');
  assert.ok(String(dsHeaders[0]['anthropic-beta']).includes('mid-conversation-tool-changes-2026-07-01'));
});

test('NS-05: Gemini x-goog-api-key Header 修复 (P-3)、google_search 与 groundingMetadata 提取', async () => {
  const payload = buildGeminiAgentPayload({
    apiKey: 'gem-secret',
    baseUrl: 'https://generativelanguage.googleapis.com',
    modelId: 'gemini-2.5-flash',
    messages: [{ id: 'u1', role: 'user', content: '查天气' }],
    tools: [{ name: 'local_tool', description: 'Local', parameters: { type: 'object', properties: {} } }],
    nativeTools: { webSearch: true },
    attachments: [{ type: 'input_image', name: 'img.jpg', mimeType: 'image/jpeg', base64Data: 'QUJD' }],
  });
  assert.equal(payload.contents[0].parts[1].inlineData.mimeType, 'image/jpeg');
  assert.equal(payload.tools.length, 2);
  assert.deepEqual(payload.tools[1], { google_search: {} });

  const chunkEvents = parseGeminiAgentChunk({
    candidates: [{
      content: { parts: [{ text: '晴天' }] },
      groundingMetadata: {
        webSearchQueries: ['weather today'],
        groundingChunks: [{ web: { uri: 'https://weather.example.com/beijing', title: 'Weather' } }],
      },
      finishReason: 'STOP',
    }],
  });
  assert.ok(chunkEvents.some((e) => e.type === 'server_tool_start' && e.query === 'weather today'));
  assert.ok(chunkEvents.some((e) => e.type === 'server_tool_result' && e.citations.length === 1));
  assert.ok(chunkEvents.some((e) => e.type === 'citation_delta'));

  const seenRequests = [];
  await streamGeminiAgentTurn(
    {
      apiKey: 'gem-secret',
      baseUrl: 'https://generativelanguage.googleapis.com',
      modelId: 'gemini-2.5-flash',
      messages: [{ id: 'u1', role: 'user', content: 'hi' }],
      nativeTools: { webSearch: true },
    },
    () => undefined,
    async (url, init) => {
      seenRequests.push({ url: String(url), headers: init.headers });
      if (seenRequests.length === 1) {
        return new Response(JSON.stringify({ error: { message: 'google_search disabled' } }), { status: 400 });
      }
      return createSseResponse([
        `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }] })}\n\n`,
      ]);
    },
    { capabilityCache: new ProviderCapabilityCache() },
  );
  assert.equal(seenRequests.length, 2);
  assert.equal(seenRequests[0].url.includes('key='), false, '禁止把 Gemini API Key 暴露在 URL QueryString 中');
  assert.equal(seenRequests[0].headers['x-goog-api-key'], 'gem-secret');
});

test('NS-06: pixoryTransportPlugin 支持 CordisSpaceKernel 热插拔注册、双空间状态隔离与卸载', async () => {
  const normalKernel = new CordisSpaceKernel('normal');
  const personalKernel = new CordisSpaceKernel('personal');
  await normalKernel.registerPlugin(pixoryTransportPlugin, { enabled: true, config: { protocolOverride: 'auto' } });
  await personalKernel.registerPlugin(pixoryTransportPlugin, { enabled: true, config: { protocolOverride: 'auto' } });

  const normalSvc = normalKernel.getService('agent.transport');
  const personalSvc = personalKernel.getService('agent.transport');
  assert.ok(normalSvc);
  assert.ok(personalSvc);
  assert.notEqual(normalSvc, personalSvc, 'Normal 与 Personal 空间插件实例与降级缓存必须物理隔离');
  assert.equal(normalSvc.contractVersion, 1);
  assert.equal(normalSvc.id, 'pixory.transport-native');
  assert.equal(typeof normalSvc.streamAgentTurn, 'function');

  await normalKernel.unregisterPlugin('pixory.transport-native');
  assert.equal(normalKernel.getService('agent.transport'), undefined);
  assert.ok(personalKernel.getService('agent.transport'), '卸载 Normal 插件不能影响 Personal 空间');
});
