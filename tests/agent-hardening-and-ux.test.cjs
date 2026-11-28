const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const ts = require('typescript');
const { z } = require('zod');

const root = path.resolve(__dirname, '..');

function createInMemoryAgentDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS ai_agent_runs (
      id TEXT PRIMARY KEY NOT NULL,
      space TEXT NOT NULL CHECK (space IN ('normal', 'personal')),
      messageId TEXT NOT NULL,
      versionIndex INTEGER NOT NULL DEFAULT 1,
      threadId TEXT NOT NULL,
      generationId TEXT,
      profileId TEXT NOT NULL,
      schemaVersion INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL,
      taintLevel INTEGER NOT NULL DEFAULT 0,
      toolSetHash TEXT,
      stepsJson TEXT NOT NULL DEFAULT '[]',
      citationsJson TEXT NOT NULL DEFAULT '[]',
      artifactsJson TEXT NOT NULL DEFAULT '[]',
      pendingApprovalJson TEXT,
      usageJson TEXT NOT NULL DEFAULT '{}',
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      completedAt TEXT
    );
    CREATE TABLE IF NOT EXISTS ai_agent_tool_intents (
      runId TEXT NOT NULL,
      callId TEXT NOT NULL,
      toolId TEXT NOT NULL,
      argsHash TEXT NOT NULL,
      phase TEXT NOT NULL,
      resultDigest TEXT,
      updatedAt TEXT NOT NULL,
      PRIMARY KEY (runId, callId)
    );
    CREATE TABLE IF NOT EXISTS agent_plugin_configs (
      pluginId TEXT PRIMARY KEY NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      schemaVersion INTEGER NOT NULL DEFAULT 1,
      settingsJson TEXT NOT NULL DEFAULT '{}',
      updatedAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS agent_mcp_servers (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      url TEXT NOT NULL,
      lan INTEGER NOT NULL DEFAULT 0,
      toolsDigest TEXT,
      enabledToolsJson TEXT NOT NULL DEFAULT '[]',
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS agent_tool_grants (
      pluginId TEXT NOT NULL,
      toolId TEXT NOT NULL,
      scope TEXT NOT NULL,
      expiresAt TEXT,
      createdAt TEXT NOT NULL,
      PRIMARY KEY (pluginId, toolId, scope)
    );
  `);

  const normalize = (params) =>
    params.length === 1 && Array.isArray(params[0]) ? params[0] : params;

  return {
    sqlite,
    async runAsync(sql, ...params) {
      const info = sqlite.prepare(sql).run(...normalize(params));
      return {
        changes: Number(info.changes ?? 0),
        lastInsertRowId: Number(info.lastInsertRowId ?? 0),
      };
    },
    async getFirstAsync(sql, ...params) {
      return sqlite.prepare(sql).get(...normalize(params)) ?? null;
    },
    async getAllAsync(sql, ...params) {
      return sqlite.prepare(sql).all(...normalize(params));
    },
  };
}

function loadTsEnvironment(dbBySpace, extraMocks) {
  if (typeof globalThis.__DEV__ === 'undefined') {
    globalThis.__DEV__ = false;
  }
  const originalTs = require.extensions['.ts'];
  const originalTsx = require.extensions['.tsx'];
  const originalLoad = Module._load;

  const compileTs = (module, sourcePath) => {
    const output = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
      compilerOptions: {
        esModuleInterop: true,
        jsx: ts.JsxEmit.React,
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
      fileName: sourcePath,
    }).outputText;
    module._compile(output, sourcePath);
  };

  require.extensions['.ts'] = compileTs;
  require.extensions['.tsx'] = compileTs;

  const databaseIndexPath = path.resolve(root, 'src', 'database', 'index.ts');

  Module._load = function mockDeps(request, parent, isMain) {
    if (request === 'react') {
      return {
        useEffect: () => undefined,
        useState: (init) => [typeof init === 'function' ? init() : init, () => undefined],
      };
    }
    if (request === 'react-native') {
      return { Platform: { OS: 'android' } };
    }
    if (request === 'expo/fetch') {
      return { fetch: globalThis.fetch };
    }
    if (request === 'expo-sqlite') {
      return {
        openDatabaseAsync: async () => {
          throw new Error('unexpected real openDatabaseAsync in test');
        },
      };
    }
    if (request === 'expo-secure-store') {
      return {
        getItemAsync: async () => null,
        setItemAsync: async () => undefined,
        deleteItemAsync: async () => undefined,
      };
    }
    if (request === 'expo-file-system') {
      return { File: class File {} };
    }
    if (request === 'expo-file-system/legacy') {
      return { documentDirectory: 'file:///test/' };
    }
    if (request.endsWith('pixoryMediaModule')) {
      return { copyUriToFileWithProgress: async () => undefined };
    }
    if (extraMocks && extraMocks[request]) {
      return extraMocks[request];
    }

    if (parent && parent.filename) {
      const resolved = request.startsWith('.')
        ? path.resolve(path.dirname(parent.filename), request)
        : '';
      if (
        resolved === databaseIndexPath ||
        resolved === path.resolve(root, 'src', 'database')
      ) {
        return {
          runWithDatabaseSpace: async (space, fn) => fn(dbBySpace[space]),
          getSpacePaths: () => ({
            rootUri: 'file:///test/',
            databaseName: 'pixory.sqlite',
          }),
        };
      }
    }

    return originalLoad.call(this, request, parent, isMain);
  };

  const cleanup = () => {
    Module._load = originalLoad;
    if (originalTs) require.extensions['.ts'] = originalTs;
    else delete require.extensions['.ts'];
    if (originalTsx) require.extensions['.tsx'] = originalTsx;
    else delete require.extensions['.tsx'];
  };

  const targets = [
    path.resolve(root, 'src', 'plugins', 'bootstrap.ts'),
    path.resolve(root, 'src', 'ai', 'agentChatBridge.ts'),
    path.resolve(root, 'src', 'components', 'agent', 'agentQueueStore.ts'),
    path.resolve(root, 'src', 'components', 'agent', 'agentRunStore.ts'),
    path.resolve(root, 'src', 'components', 'agent', 'agentStepPresentation.ts'),
    path.resolve(root, 'src', 'database', 'repositories', 'agentRunRepository.ts'),
    path.resolve(root, 'src', 'agent-core', 'runtime', 'universalAgentLoop.ts'),
    path.resolve(root, 'src', 'agent-core', 'runtime', 'turnToolLedger.ts'),
    path.resolve(root, 'src', 'services', 'agent', 'transport', 'agentTransportUtils.ts'),
    path.resolve(root, 'src', 'services', 'agent', 'transport', 'claudeAgentAdapter.ts'),
  ];
  for (const t of targets) {
    delete require.cache[t];
  }

  try {
    return {
      bootstrap: require(targets[0]),
      bridge: require(targets[1]),
      queueStore: require(targets[2]),
      runStore: require(targets[3]),
      presentation: require(targets[4]),
      agentRunRepository: require(targets[5]).agentRunRepository,
      universalAgentLoop: require(targets[6]),
      turnToolLedger: require(targets[7]),
      transportUtils: require(targets[8]),
      claudeAdapter: require(targets[9]),
    };
  } finally {
    cleanup();
  }
}

test('HX-01: 默认装配禁用 subagent_run 并启用收敛工具 memory_hub', async () => {
  const dbBySpace = { normal: createInMemoryAgentDb(), personal: createInMemoryAgentDb() };
  const { bootstrap } = loadTsEnvironment(dbBySpace);

  const container = bootstrap.createAgentRuntimeContainer();
  try {
    const kernel = await container.bootSpace('normal');
    const toolNames = kernel.getTools('*').map((t) => t.name);

    assert.equal(toolNames.includes('subagent_run'), false, '默认不注册 subagent_run');
    assert.equal(toolNames.includes('memory_hub'), true, '应注册收敛后的 memory_hub');
    assert.equal(toolNames.includes('memory_save'), false, '不应重复注册分散的 memory_save');
    assert.equal(toolNames.includes('memory_search'), false, '不应重复注册分散的 memory_search');

    const memoryHub = kernel.getToolByName('memory_hub');
    assert.ok(memoryHub && typeof memoryHub.resolveEffects === 'function');
    assert.deepEqual(
      memoryHub.resolveEffects({ action: 'search' }),
      {
        egress: 'none',
        write: 'none',
      },
    );
    assert.deepEqual(
      memoryHub.resolveEffects({ action: 'save' }),
      {
        egress: 'none',
        write: 'local_reversible',
        requiresGrant: true,
      },
    );
    assert.equal(memoryHub.resolveEffects({ action: 'forget' }).write, 'local_reversible');
  } finally {
    await container.disposeAll();
  }
});

test('HX-02: KV Cache 稳定 systemPrompt + 小时级时间注入 + 工具成本门控 + Claude cache_control', async () => {
  const dbBySpace = { normal: createInMemoryAgentDb(), personal: createInMemoryAgentDb() };
  const env = loadTsEnvironment(dbBySpace);

  const observedSystemPrompts = [];
  const observedMessagesPerStep = [];
  let turnCount = 0;

  const loop = new env.universalAgentLoop.UniversalAgentLoop({
    transport: {
      contractVersion: 1,
      id: 'kv-test-transport',
      async streamAgentTurn(req, onEvent) {
        turnCount += 1;
        observedSystemPrompts.push(req.systemPrompt);
        observedMessagesPerStep.push(req.messages);
        if (turnCount <= 2) {
          await onEvent({
            type: 'tool_call_complete',
            toolCall: {
              id: `tc_${turnCount}`,
              name: 'ping_tool',
              arguments: JSON.stringify({ step: turnCount }),
            },
          });
          await onEvent({ type: 'completed', finishReason: 'tool_calls' });
        } else {
          await onEvent({ type: 'answer_delta', text: '收敛完成' });
          await onEvent({ type: 'completed', finishReason: 'stop' });
        }
      },
    },
  });

  const pingTool = {
    id: 'ping_tool',
    pluginId: 'test',
    name: 'ping_tool',
    description: 'ping',
    schemaVersion: 1,
    inputSchema: z.object({ step: z.number().optional() }),
    parameters: { type: 'object', properties: { step: { type: 'number' } } },
    effects: { egress: 'none', write: 'none' },
    spacePolicy: 'all',
    async execute() {
      return { ok: true, llmContent: 'pong' };
    },
  };

  const ac = new AbortController();
  const loopRes = await loop.run({
    runId: 'run_kv_1',
    space: 'normal',
    threadId: 'th_kv',
    messageId: 'msg_kv',
    generationId: 'gen_kv',
    profile: {
      id: 'long_chat',
      allowedPluginIds: '*',
      maxSteps: 3,
      maxToolCalls: 6,
      maxRunTokens: 100000,
      wallClockTimeoutMs: 10000,
      maxToolOutputChars: 1000,
      maxParallelReadTools: 1,
      maxConsecutiveFailures: 2,
    },
    contextMode: 'general',
    apiKey: 'test',
    baseUrl: 'https://example.invalid',
    modelId: 'test-model',
    systemPrompt: 'STATIC_SYSTEM_PREFIX',
    messages: [{ id: 'u1', role: 'user', content: 'run ping' }],
    tools: [pingTool],
    signal: ac.signal,
  });

  assert.equal(loopRes.finalAnswerText, '收敛完成');
  assert.equal(observedSystemPrompts.length, 3);
  assert.equal(observedSystemPrompts[0], 'STATIC_SYSTEM_PREFIX');
  assert.equal(observedSystemPrompts[1], 'STATIC_SYSTEM_PREFIX');
  assert.equal(observedSystemPrompts[2], 'STATIC_SYSTEM_PREFIX');
  const lastStepMsgs = observedMessagesPerStep[2];
  assert.ok(
    lastStepMsgs.some((m) => typeof m.content === 'string' && m.content.includes('<system-reminder>')),
    '收敛提示应注入尾部 <system-reminder> 而非篡改 systemPrompt',
  );

  // 工具成本门控 & 小时级时间
  const capturedReqs = [];
  const container = env.bootstrap.createAgentRuntimeContainer({
    transportService: {
      contractVersion: 1,
      id: 'capture-transport',
      async streamAgentTurn(req, onEvent) {
        capturedReqs.push(req);
        await onEvent({ type: 'answer_delta', text: 'ok' });
        await onEvent({ type: 'completed', finishReason: 'stop' });
      },
    },
  });
  try {
    await container.bootSpace('normal');
    await env.bridge.runAgentTurnWithContainer(
      container,
      {
        space: 'normal',
        thread: { id: 'th_gate_1', contextType: 'companion', thinkingDisabled: false },
        assistantMessageId: 'msg_gate_1',
        generationId: 'gen_gate_1',
        apiKey: 'k',
        baseUrl: 'https://example.invalid',
        modelId: 'm',
        systemPrompt: 'SYS',
        userPrompt: 'hi',
        history: [],
        signal: new AbortController().signal,
      },
      { db: dbBySpace.normal },
    );

    const req1 = capturedReqs[0];
    const names1 = req1.tools.map((t) => t.name);
    assert.equal(names1.includes('web_search'), false, '未开启联网搜索时不应下发 web_search');
    assert.equal(names1.includes('web_fetch'), false, '未开启联网搜索时不应下发 web_fetch');
    assert.equal(names1.includes('doc_inspect'), false, '无文档绑定/附件时不应下发 doc_*');
    assert.equal(names1.some((n) => n.startsWith('system_')), false, '普通聊天不应下发 system_*');
    const reminderMsg = req1.messages.find((m) => m.isInternalReminder);
    assert.ok(reminderMsg && typeof reminderMsg.content === 'string');
    assert.match(reminderMsg.content, /\d{4}-\d{2}-\d{2}T\d{2}:00:00\.000Z/);

    // Claude cache_control on tools & tool_result
    const claudePayload = env.claudeAdapter.buildClaudeAgentPayload({
      apiKey: 'sk-ant',
      baseUrl: 'https://api.anthropic.com',
      modelId: 'claude-3-7-sonnet',
      systemPrompt: 'sys',
      tools: [pingTool],
      messages: [
        { id: '1', role: 'user', content: 'hi' },
        {
          id: '2',
          role: 'assistant',
          content: '',
          toolCalls: [{ id: 'tc_1', name: 'ping_tool', arguments: '{}' }],
        },
        { id: '3', role: 'tool', name: 'ping_tool', toolCallId: 'tc_1', content: 'pong' },
      ],
      providerCachePolicy: {
        mode: 'anthropic_explicit',
        anthropicSystemBlocks: [{ text: 'sys', cacheControl: { type: 'ephemeral' } }],
      },
    });
    assert.deepEqual(claudePayload.tools[0].cache_control, { type: 'ephemeral' });
    const toolResultMsg = claudePayload.messages[claudePayload.messages.length - 1];
    assert.deepEqual(toolResultMsg.content[0].cache_control, { type: 'ephemeral' });
  } finally {
    await container.disposeAll();
  }
});

test('HX-03: 账本 DESC 重排、phase=intent 恢复、prefacing reset、resumeFromRun 与 todos/cancelCause 持久化', async () => {
  const dbBySpace = { normal: createInMemoryAgentDb(), personal: createInMemoryAgentDb() };
  const env = loadTsEnvironment(dbBySpace);

  const mkRun = (id, createdAt, summary) => ({
    id,
    schemaVersion: 1,
    space: 'normal',
    threadId: 'th_ledger',
    messageId: `msg_${id}`,
    profileId: 'long_chat',
    contextMode: 'general',
    status: 'completed',
    taintLevel: 0,
    steps: [
      {
        id: `s_${id}`,
        index: 0,
        kind: 'tool_call',
        status: 'completed',
        title: summary,
        toolName: 'memory_hub',
        startedAt: createdAt,
        completedAt: createdAt,
      },
    ],
    citations: [],
    artifacts: [],
    usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2, stepsCount: 1 },
    createdAt,
    updatedAt: createdAt,
    completedAt: createdAt,
  });

  // 模拟 DESC 排列输入
  const descRuns = [
    mkRun('r4', '2026-11-23T04:00:00.000Z', 'step_4'),
    mkRun('r3', '2026-11-23T03:00:00.000Z', 'step_3'),
    mkRun('r2', '2026-11-23T02:00:00.000Z', 'step_2'),
    mkRun('r1', '2026-11-23T01:00:00.000Z', 'step_1'),
  ];
  const ledgerText = env.turnToolLedger.buildRecentRunsLedgerContext(descRuns, { maxRuns: 3 });
  assert.equal(ledgerText.includes('Run: r1'), false, '最旧的 r1 应被裁剪');
  const idx2 = ledgerText.indexOf('Run: r2');
  const idx3 = ledgerText.indexOf('Run: r3');
  const idx4 = ledgerText.indexOf('Run: r4');
  assert.ok(idx2 >= 0 && idx2 < idx3 && idx3 < idx4, '应按时间正序输出最新 3 条');

  const recovery = env.turnToolLedger.buildOpenTurnRecoveryNote(
    [
      {
        runId: 'r4',
        callId: 'c1',
        toolId: 'doc_batch_patch',
        argsHash: 'h',
        phase: 'unknown',
        updatedAt: '2026-11-23T04:00:00.000Z',
      },
      {
        runId: 'r4',
        callId: 'c2',
        toolId: 'web_fetch',
        argsHash: 'h2',
        phase: 'intent',
        updatedAt: '2026-11-23T04:00:00.000Z',
      },
    ],
    null,
  );
  assert.ok(recovery && recovery.includes('TOOL_OUTCOME_UNKNOWN') && recovery.includes('TOOL_NOT_STARTED'));

  // todos & cancelCause SQLite 持久化
  const savedSnap = {
    ...mkRun('r_persist', '2026-11-23T05:00:00.000Z', 'persisted'),
    status: 'aborted',
    interrupted: true,
    cancelCause: { kind: 'user' },
    todos: [{ id: 't1', content: '核对账本', status: 'in_progress' }],
  };
  await env.agentRunRepository.createRun(dbBySpace.normal, savedSnap);
  const loadedSnap = await env.agentRunRepository.getRunById(dbBySpace.normal, 'r_persist');
  assert.deepEqual(loadedSnap.cancelCause, { kind: 'user' });
  assert.deepEqual(loadedSnap.todos, [{ id: 't1', content: '核对账本', status: 'in_progress' }]);

  // onAnswerResetForTools 隔离中间废话 & resumeFromRun 继承已完成步骤且 usage 清零
  let stepNo = 0;
  let resetFired = 0;
  let resumePromptSeen = false;
  const loop = new env.universalAgentLoop.UniversalAgentLoop({
    transport: {
      contractVersion: 1,
      id: 'reset-resume-transport',
      async streamAgentTurn(req, onEvent) {
        stepNo += 1;
        if (
          req.messages.some(
            (m) => typeof m.content === 'string' && m.content.includes('从上一次中断处恢复'),
          )
        ) {
          resumePromptSeen = true;
        }
        if (stepNo === 1) {
          await onEvent({ type: 'answer_delta', text: '我先查一下...' });
          await onEvent({
            type: 'tool_call_complete',
            toolCall: { id: 'tc_reset', name: 'noop_tool', arguments: '{}' },
          });
          await onEvent({ type: 'completed', finishReason: 'tool_calls' });
        } else {
          await onEvent({ type: 'answer_delta', text: '这是最终答案' });
          await onEvent({
            type: 'provider_usage',
            rawUsage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
          });
          await onEvent({ type: 'completed', finishReason: 'stop' });
        }
      },
    },
  });

  const noopTool = {
    id: 'noop_tool',
    pluginId: 'test',
    name: 'noop_tool',
    description: 'noop',
    schemaVersion: 1,
    inputSchema: z.object({}),
    effects: { egress: 'none', write: 'none' },
    spacePolicy: 'all',
    async execute() {
      return { ok: true, llmContent: 'done' };
    },
  };

  const res = await loop.run({
    runId: 'run_resumed',
    space: 'normal',
    threadId: 'th_reset',
    messageId: 'msg_reset',
    generationId: 'gen_reset',
    profile: {
      id: 'long_chat',
      allowedPluginIds: '*',
      maxSteps: 4,
      maxToolCalls: 4,
      maxRunTokens: 10000,
      wallClockTimeoutMs: 10000,
      maxToolOutputChars: 1000,
      maxParallelReadTools: 1,
      maxConsecutiveFailures: 2,
    },
    contextMode: 'general',
    apiKey: 'k',
    baseUrl: 'https://example.invalid',
    modelId: 'm',
    systemPrompt: 'SYS',
    messages: [{ id: 'u1', role: 'user', content: '继续' }],
    tools: [noopTool],
    signal: new AbortController().signal,
    resumeFromRun: {
      ...mkRun('r_prev', '2026-11-23T01:00:00.000Z', '已完成前置检索'),
      usage: { promptTokens: 999, completionTokens: 111, totalTokens: 1110, stepsCount: 5 },
      todos: [{ id: 'td1', content: '编写总结', status: 'in_progress' }],
    },
    onAnswerResetForTools: () => {
      resetFired += 1;
    },
  });

  assert.ok(resetFired >= 1, '进入工具阶段应触发 onAnswerResetForTools');
  assert.equal(resumePromptSeen, true, 'resumeFromRun 应向模型注入恢复指引');
  assert.equal(res.finalAnswerText, '这是最终答案');
  assert.equal(res.snapshot.usage.totalTokens, 15, '恢复轮次 usage 不应累加旧 run token');
  assert.equal(res.snapshot.steps[0].title, '已完成前置检索', '应保留已完成历史步骤');
});

test('HX-04: fetchWithTtfbTimeout 首包超时抛出可重试错误 & agentQueueStore 排队/暂停/清空隔离', async () => {
  const dbBySpace = { normal: createInMemoryAgentDb(), personal: createInMemoryAgentDb() };
  const env = loadTsEnvironment(dbBySpace);

  await assert.rejects(
    () =>
      env.transportUtils.fetchWithTtfbTimeout(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () => {
              const err = new Error('aborted');
              err.name = 'AbortError';
              reject(err);
            });
          }),
        'https://example.invalid/chat',
        { method: 'POST' },
        25,
      ),
    (err) => err && err.code === 'ETIMEDOUT',
  );

  const q1 = env.queueStore.enqueueAgentMessage('normal', 'th_q', '第一条排队消息');
  const q2 = env.queueStore.enqueueAgentMessage('normal', 'th_q', '第二条排队消息');
  env.queueStore.enqueueAgentMessage('personal', 'th_p', '隐私队列消息');

  assert.equal(env.queueStore.updateQueuedAgentMessage('normal', 'th_q', q1.id, '第一条修改后'), true);
  assert.equal(env.queueStore.getAgentThreadQueue('normal', 'th_q').items[0].text, '第一条修改后');

  // Stop 保留队列并暂停自动出队
  env.queueStore.setAgentQueuePaused('normal', 'th_q', true);
  assert.equal(env.queueStore.shiftNextQueuedAgentMessage('normal', 'th_q'), null);
  assert.equal(env.queueStore.getAgentThreadQueue('normal', 'th_q').items.length, 2);

  // 解暂停后顺序出队
  env.queueStore.setAgentQueuePaused('normal', 'th_q', false);
  assert.equal(env.queueStore.shiftNextQueuedAgentMessage('normal', 'th_q')?.id, q1.id);
  assert.equal(env.queueStore.shiftNextQueuedAgentMessage('normal', 'th_q')?.id, q2.id);

  // Personal 清空不影响 Normal
  env.queueStore.enqueueAgentMessage('normal', 'th_q', '保留消息');
  env.queueStore.clearAgentQueueSpace('personal');
  assert.equal(env.queueStore.getAgentThreadQueue('personal', 'th_p').items.length, 0);
  assert.equal(env.queueStore.getAgentThreadQueue('normal', 'th_q').items.length, 1);

  // isLightSearchOnlyRun 纯函数判定
  const lightRun = {
    id: 'run_l',
    schemaVersion: 1,
    space: 'normal',
    threadId: 'th',
    messageId: 'm',
    profileId: 'long_chat',
    contextMode: 'general',
    status: 'completed',
    taintLevel: 0,
    steps: [
      { id: 's1', index: 0, kind: 'tool_call', status: 'completed', title: '联网检索', toolName: 'web_search', startedAt: '' },
      { id: 's2', index: 1, kind: 'tool_call', status: 'completed', title: '查记忆', toolName: 'memory_hub', argsSummary: '{"action":"search"}', startedAt: '' },
    ],
    citations: [],
    artifacts: [],
    usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, stepsCount: 2 },
    createdAt: '',
    updatedAt: '',
  };
  assert.equal(env.presentation.isLightSearchOnlyRun(lightRun), true);
  assert.equal(
    env.presentation.isLightSearchOnlyRun({
      ...lightRun,
      steps: [{ id: 's3', index: 0, kind: 'tool_call', status: 'completed', title: '存记忆', toolName: 'memory_hub', argsRaw: '{"action":"save"}', startedAt: '' }],
    }),
    false,
  );
});

test('HX-05: 移动端无边框流式 UI、3 图标队列停靠与服务互斥静态契约', () => {
  const timelineSrc = fs.readFileSync(
    path.join(root, 'src', 'components', 'agent', 'AgentStepTimeline.tsx'),
    'utf8',
  );
  const containerMatch = timelineSrc.match(/container:\s*\{[\s\S]*?\},/);
  assert.ok(containerMatch, '应存在 container 样式');
  assert.doesNotMatch(containerMatch[0], /borderWidth/, '步骤树外层应去边框化');
  assert.match(timelineSrc, /onInspectStep/);

  const dockSrc = fs.readFileSync(
    path.join(root, 'src', 'components', 'agent', 'AgentQueueDock.tsx'),
    'utf8',
  );
  assert.match(dockSrc, /create-outline/);
  assert.match(dockSrc, /arrow-forward/);
  assert.match(dockSrc, /trash-outline/);
  assert.match(dockSrc, /design\/tokens/);

  const screenSrc = fs.readFileSync(
    path.join(root, 'src', 'screens', 'AiChatScreen.tsx'),
    'utf8',
  );
  assert.match(screenSrc, /智能体与插件/);

  const chatServiceSrc = fs.readFileSync(
    path.join(root, 'src', 'ai', 'aiChatService.ts'),
    'utf8',
  );
  assert.match(chatServiceSrc, /await ensureAgentSpaceBooted\(input\.space\)/);
  assert.match(chatServiceSrc, /!useAgentRuntime \? new SystemAssistantProtocol\(\)/);
});
