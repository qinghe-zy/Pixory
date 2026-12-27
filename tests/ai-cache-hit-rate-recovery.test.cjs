const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');

function loadTypeScriptModule(relativePath) {
  const filename = path.join(root, relativePath);
  const originalExtension = require.extensions['.ts'];
  require.extensions['.ts'] = function compileTypeScript(module, sourcePath) {
    const output = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
      compilerOptions: {
        esModuleInterop: true,
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
      },
      fileName: sourcePath,
    }).outputText;
    module._compile(output, sourcePath);
  };
  try {
    delete require.cache[require.resolve(filename)];
    return require(filename);
  } finally {
    if (originalExtension) {
      require.extensions['.ts'] = originalExtension;
    } else {
      delete require.extensions['.ts'];
    }
  }
}

async function withMockFetch(fetchImpl, fn) {
  const originalLoad = Module._load;
  const originalGlobalFetch = globalThis.fetch;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'expo/fetch') {
      return { fetch: fetchImpl };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  globalThis.fetch = fetchImpl;
  try {
    return await fn();
  } finally {
    Module._load = originalLoad;
    globalThis.fetch = originalGlobalFetch;
  }
}

function streamingResponse(chunks) {
  const encoder = new TextEncoder();
  const encodedChunks = chunks.map((chunk) => encoder.encode(chunk));
  let index = 0;
  return {
    body: {
      getReader() {
        return {
          async read() {
            if (index >= encodedChunks.length) {
              return { done: true };
            }
            return { done: false, value: encodedChunks[index++] };
          },
          releaseLock() {},
          async cancel() {},
        };
      },
    },
    ok: true,
    status: 200,
  };
}

test('IM streamClient captures trailing OpenAI/DeepSeek/relay usage chunk emitted AFTER finish_reason', async () => {
  const seenRequests = [];
  const fetchImpl = async (url, init) => {
    seenRequests.push({ url, body: JSON.parse(init.body) });
    return streamingResponse([
      'data: {"choices":[{"delta":{"content":"你好"}}]}\n\n',
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
      'data: {"choices":[],"usage":{"prompt_tokens":2000,"completion_tokens":120,"prompt_cache_hit_tokens":1600}}\n\n',
      'data: [DONE]\n\n',
    ]);
  };

  await withMockFetch(fetchImpl, async () => {
    const { LlmStreamClient } = loadTypeScriptModule('src/core/llm-transport/streamClient.ts');
    const client = new LlmStreamClient();
    const usageEvents = [];
    const finishReasons = [];
    let output = '';

    for await (const chunk of client.streamText(
      [{ role: 'user', content: 'hi' }],
      {
        baseUrl: 'https://relay.example.com/v1',
        apiKey: 'sk-test',
        modelId: 'deepseek-chat',
        protocol: 'openai_compatible',
        onFinishReason: (reason) => finishReasons.push(reason),
        onUsage: (usage) => usageEvents.push(usage),
      }
    )) {
      output += chunk;
    }

    assert.equal(output, '你好');
    assert.deepEqual(seenRequests[0].body.stream_options, { include_usage: true });
    assert.equal(usageEvents.length, 1);
    assert.equal(usageEvents[0].promptTokens, 2000);
    assert.equal(usageEvents[0].completionTokens, 120);
    assert.equal(usageEvents[0].cachedPromptTokens, 1600);
    assert.equal(usageEvents[0].cacheHitRatio, 0.8);
    assert.ok(finishReasons.includes('stop'));
  });
});

test('IM streamClient merges Anthropic message_start + message_delta usage across frames and emits once', async () => {
  const fetchImpl = async () =>
    streamingResponse([
      `data: ${JSON.stringify({
        type: 'message_start',
        message: {
          usage: {
            input_tokens: 100,
            cache_read_input_tokens: 1200,
            cache_creation_input_tokens: 200,
            output_tokens: 1,
          },
        },
      })}\n\n`,
      `data: ${JSON.stringify({
        type: 'content_block_delta',
        delta: { type: 'text_delta', text: '晚安' },
      })}\n\n`,
      `data: ${JSON.stringify({
        type: 'message_delta',
        delta: { stop_reason: 'end_turn' },
        usage: { output_tokens: 180 },
      })}\n\n`,
      `data: ${JSON.stringify({ type: 'message_stop' })}\n\n`,
    ]);

  await withMockFetch(fetchImpl, async () => {
    const { LlmStreamClient } = loadTypeScriptModule('src/core/llm-transport/streamClient.ts');
    const client = new LlmStreamClient();
    const usageEvents = [];
    let output = '';

    for await (const chunk of client.streamText(
      [{ role: 'user', content: 'goodnight' }],
      {
        baseUrl: 'https://api.anthropic.com',
        apiKey: 'sk-ant-test',
        modelId: 'claude-3-7-sonnet',
        protocol: 'anthropic',
        onUsage: (usage) => usageEvents.push(usage),
      }
    )) {
      output += chunk;
    }

    assert.equal(output, '晚安');
    assert.equal(usageEvents.length, 1);
    assert.equal(usageEvents[0].promptTokens, 1500);
    assert.equal(usageEvents[0].cachedPromptTokens, 1200);
    assert.equal(usageEvents[0].cacheCreationTokens, 200);
    assert.equal(usageEvents[0].completionTokens, 180);
    assert.equal(usageEvents[0].cacheHitRatio, 0.8);
  });
});

test('IM streamClient transparently retries without stream_options on HTTP 400 and caches origin', async () => {
  const requestBodies = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    requestBodies.push(body);
    if (body.stream_options) {
      return {
        ok: false,
        status: 400,
        async text() {
          return '{"error":{"message":"Unknown field: stream_options"}}';
        },
      };
    }
    return streamingResponse([
      'data: {"choices":[{"delta":{"content":"ok"}}]}\n\n',
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
      'data: [DONE]\n\n',
    ]);
  };

  await withMockFetch(fetchImpl, async () => {
    const { LlmStreamClient } = loadTypeScriptModule('src/core/llm-transport/streamClient.ts');
    const client = new LlmStreamClient();

    let firstOut = '';
    for await (const chunk of client.streamText(
      [{ role: 'user', content: '1' }],
      {
        baseUrl: 'https://legacy-relay.example.com/v1',
        apiKey: 'sk-test',
        modelId: 'gpt-4o-mini',
        protocol: 'openai_compatible',
      }
    )) {
      firstOut += chunk;
    }
    assert.equal(firstOut, 'ok');
    assert.equal(requestBodies.length, 2);
    assert.deepEqual(requestBodies[0].stream_options, { include_usage: true });
    assert.equal(requestBodies[1].stream_options, undefined);

    let secondOut = '';
    for await (const chunk of client.streamText(
      [{ role: 'user', content: '2' }],
      {
        baseUrl: 'https://legacy-relay.example.com/v1',
        apiKey: 'sk-test',
        modelId: 'gpt-4o-mini',
        protocol: 'openai_compatible',
      }
    )) {
      secondOut += chunk;
    }
    assert.equal(secondOut, 'ok');
    assert.equal(requestBodies.length, 3);
    assert.equal(requestBodies[2].stream_options, undefined);
  });
});

test('Long Chat normalizeProviderUsage recognizes relay cache fields on openai_compatible providers', () => {
  const { normalizeProviderUsage } = loadTypeScriptModule('src/ai/aiProviderUsage.ts');

  const deepseekRelay = normalizeProviderUsage('openai_compatible', {
    prompt_tokens: 1000,
    completion_tokens: 150,
    prompt_cache_hit_tokens: 750,
  });
  assert.equal(deepseekRelay.cacheFieldsObserved, true);
  assert.equal(deepseekRelay.cachedInputTokens, 750);
  assert.equal(deepseekRelay.cachedTokenRatio, 0.75);

  const claudeRelay = normalizeProviderUsage('openai_compatible', {
    prompt_tokens: 2000,
    completion_tokens: 200,
    cache_read_input_tokens: 1500,
    cache_creation_input_tokens: 200,
  });
  assert.equal(claudeRelay.cacheFieldsObserved, true);
  assert.equal(claudeRelay.cachedInputTokens, 1500);
  assert.equal(claudeRelay.cacheCreationInputTokens, 200);
  assert.equal(claudeRelay.cachedTokenRatio, 0.75);

  const responsesRelay = normalizeProviderUsage('openai_compatible', {
    input_tokens: 1000,
    output_tokens: 100,
    input_tokens_details: { cached_tokens: 600 },
  });
  assert.equal(responsesRelay.cacheFieldsObserved, true);
  assert.equal(responsesRelay.cachedInputTokens, 600);
  assert.equal(responsesRelay.cachedTokenRatio, 0.6);

  const flatRelay = normalizeProviderUsage('openai_compatible', {
    prompt_tokens: 800,
    completion_tokens: 80,
    cached_tokens: 400,
  });
  assert.equal(flatRelay.cacheFieldsObserved, true);
  assert.equal(flatRelay.cachedInputTokens, 400);
  assert.equal(flatRelay.cachedTokenRatio, 0.5);
});

test('Long Chat openAiCompatibleProvider falls back cleanly when a relay rejects stream_options with HTTP 400', async () => {
  const requestBodies = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    requestBodies.push(body);
    if (body.stream_options) {
      return {
        ok: false,
        status: 400,
        async text() {
          return 'Invalid request: stream_options is not supported';
        },
      };
    }
    return streamingResponse([
      'data: {"choices":[{"delta":{"content":"reply"}}]}\n\n',
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
      'data: {"choices":[],"usage":{"prompt_tokens":1000,"completion_tokens":50,"prompt_cache_hit_tokens":800}}\n\n',
      'data: [DONE]\n\n',
    ]);
  };

  await withMockFetch(fetchImpl, async () => {
    const { openAiCompatibleProvider } = loadTypeScriptModule(
      'src/ai/providers/openAiCompatibleProvider.ts'
    );

    const events = [];
    await openAiCompatibleProvider.streamChat(
      {
        providerKind: 'openai_compatible',
        baseUrl: 'https://strict-relay.example.com/v1',
        apiKey: 'sk-test',
        modelId: 'gpt-4o-mini',
        systemPrompt: 'sys',
        history: [],
        userPrompt: 'hello',
        providerCachePolicy: {
          requested: false,
          strategy: 'none',
          ttlMs: 300000,
          openAiIncludeUsage: true,
        },
      },
      (event) => events.push(event)
    );

    const text = events.filter((e) => e.type === 'answer_delta').map((e) => e.text).join('');
    const usageEvent = events.find((e) => e.type === 'provider_usage');
    assert.equal(text, 'reply');
    assert.equal(requestBodies.length, 2);
    assert.deepEqual(requestBodies[0].stream_options, { include_usage: true });
    assert.equal(requestBodies[1].stream_options, undefined);
    assert.ok(usageEvent);
    assert.equal(usageEvent.rawUsage.prompt_cache_hit_tokens, 800);
  });
});

test('aiThreadRepository.listImTurnTelemetryUsageObservations reads space-scoped IM telemetry rows and handles missing table', async () => {
  const { aiThreadRepository } = loadTypeScriptModule(
    'src/database/repositories/aiThreadRepository.ts'
  );

  const capturedSql = [];
  const mockDb = {
    async getAllAsync(sql, ...params) {
      capturedSql.push({ sql, params });
      return [
        {
          id: 42,
          threadId: 'thread-im-1',
          turnId: 'turn-1',
          modelId: 'deepseek-chat',
          inputTokens: 2000,
          outputTokens: 150,
          cacheReadTokens: 1600,
          cacheWriteTokens: 0,
          createdAt: 1735200000000,
        },
      ];
    },
  };

  const sinceIso = '2024-12-25T00:00:00.000Z';
  const rows = await aiThreadRepository.listImTurnTelemetryUsageObservations(mockDb, {
    space: 'normal',
    since: sinceIso,
    limit: 50,
  });

  assert.equal(rows.length, 1);
  assert.equal(rows[0].threadId, 'thread-im-1');
  assert.equal(rows[0].modelId, 'deepseek-chat');
  const snapshot = JSON.parse(rows[0].promptSnapshotJson);
  assert.equal(snapshot.cacheObservation.providerCache.totalPromptTokens, 2000);
  assert.equal(snapshot.cacheObservation.providerCache.completionTokens, 150);
  assert.equal(snapshot.cacheObservation.providerCache.cachedInputTokens, 1600);
  assert.equal(snapshot.cacheObservation.providerCache.cacheFieldsObserved, true);
  assert.match(capturedSql[0].sql, /WHERE space = \?/);
  assert.deepEqual(capturedSql[0].params, ['normal', Date.parse(sinceIso), 50]);

  const missingTableDb = {
    async getAllAsync() {
      throw new Error('no such table: ai_im_turn_telemetry');
    },
  };
  const fallback = await aiThreadRepository.listImTurnTelemetryUsageObservations(missingTableDb, {
    space: 'personal',
  });
  assert.deepEqual(fallback, []);
});

test('Policy: relay include_usage observation, global IM merge, and unobserved UI states stay wired', () => {
  const aiChatService = fs.readFileSync(path.join(root, 'src/ai/aiChatService.ts'), 'utf8');
  const providerSettings = fs.readFileSync(
    path.join(root, 'src/screens/AiProviderSettingsScreen.tsx'),
    'utf8'
  );
  const imDrawer = fs.readFileSync(
    path.join(root, 'src/im/components/drawer/ImChatSettingsDrawer.tsx'),
    'utf8'
  );

  assert.match(aiChatService, /function openAiUsageObservationEnabled\(/);
  assert.match(aiChatService, /listImTurnTelemetryUsageObservations\(/);
  assert.match(providerSettings, /缓存命中 未观测/);
  assert.match(providerSettings, /usage\.cacheUnobservedPromptTokens/);
  assert.match(imDrawer, /telemetry\.totalPromptTokens > 0/);
  assert.match(imDrawer, /'未观测'/);
});
