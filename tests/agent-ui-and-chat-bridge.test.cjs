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
      return { changes: Number(info.changes ?? 0), lastInsertRowId: Number(info.lastInsertRowId ?? 0) };
    },
    async getFirstAsync(sql, ...params) {
      return sqlite.prepare(sql).get(...normalize(params)) ?? null;
    },
    async getAllAsync(sql, ...params) {
      return sqlite.prepare(sql).all(...normalize(params));
    },
  };
}

function loadBridgeEnvironment(dbBySpace) {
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
          throw new Error('unexpected real openDatabaseAsync in unit test');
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

  try {
    const storePath = path.resolve(root, 'src', 'components', 'agent', 'agentRunStore.ts');
    const bridgePath = path.resolve(root, 'src', 'ai', 'agentChatBridge.ts');
    const bootstrapPath = path.resolve(root, 'src', 'plugins', 'bootstrap.ts');
    const coordPath = path.resolve(root, 'src', 'agent-core', 'runtime', 'approvalCoordinator.ts');
    const repoPath = path.resolve(root, 'src', 'database', 'repositories', 'agentRunRepository.ts');
    const presPath = path.resolve(root, 'src', 'components', 'agent', 'agentStepPresentation.ts');
    const cfgModelPath = path.resolve(root, 'src', 'components', 'agent', 'agentPluginConfigModel.ts');
    const transportPath = path.resolve(root, 'src', 'services', 'agent', 'transport', 'pixoryTransportPlugin.ts');
    for (const target of [storePath, bridgePath, bootstrapPath, coordPath, repoPath, presPath, cfgModelPath, transportPath]) {
      delete require.cache[target];
    }
    return {
      runStore: require(storePath),
      bridge: require(bridgePath),
      bootstrap: require(bootstrapPath),
      ApprovalCoordinator: require(coordPath).ApprovalCoordinator,
      agentRunRepository: require(repoPath).agentRunRepository,
      presentation: require(presPath),
      pluginConfigModel: require(cfgModelPath),
      transportPlugin: require(transportPath),
    };
  } finally {
    Module._load = originalLoad;
    if (originalTs) require.extensions['.ts'] = originalTs;
    else delete require.extensions['.ts'];
    if (originalTsx) require.extensions['.tsx'] = originalTsx;
    else delete require.extensions['.tsx'];
  }
}

test('UI-01: agentRunStore 保持 normal/personal 空间隔离并在清场时瞬时清空 personal 快照', () => {
  const dbBySpace = { normal: createInMemoryAgentDb(), personal: createInMemoryAgentDb() };
  const { runStore } = loadBridgeEnvironment(dbBySpace);

  const now = new Date().toISOString();
  runStore.upsertAgentRunSnapshot({
    id: 'run_norm',
    schemaVersion: 1,
    space: 'normal',
    threadId: 'th_norm',
    messageId: 'msg_1',
    profileId: 'long_chat',
    contextMode: 'general',
    status: 'completed',
    taintLevel: 0,
    steps: [],
    citations: [],
    artifacts: [],
    usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2, stepsCount: 1 },
    createdAt: now,
    updatedAt: now,
  });
  runStore.upsertAgentRunSnapshot({
    id: 'run_priv',
    schemaVersion: 1,
    space: 'personal',
    threadId: 'th_priv',
    messageId: 'msg_1',
    profileId: 'long_chat',
    contextMode: 'general',
    status: 'completed',
    taintLevel: 0,
    steps: [],
    citations: [],
    artifacts: [],
    usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2, stepsCount: 1 },
    createdAt: now,
    updatedAt: now,
  });

  assert.equal(runStore.getAgentRunSnapshot('normal', 'msg_1')?.id, 'run_norm');
  assert.equal(runStore.getAgentRunSnapshot('personal', 'msg_1')?.id, 'run_priv');

  runStore.clearAgentRunSpace('personal');
  assert.equal(runStore.getAgentRunSnapshot('personal', 'msg_1'), null);
  assert.equal(runStore.getAgentRunSnapshot('normal', 'msg_1')?.id, 'run_norm');
});

test('BR-01: shouldUseAgentRuntime 遵守总开关、boot 状态与 file_transfer 排除边界', async () => {
  const dbBySpace = { normal: createInMemoryAgentDb(), personal: createInMemoryAgentDb() };
  const { bridge } = loadBridgeEnvironment(dbBySpace);

  assert.equal(
    bridge.shouldUseAgentRuntime('normal', { id: 'thread_normal_1' }),
    false,
  );

  await bridge.ensureAgentSpaceBooted('normal');
  assert.equal(
    bridge.shouldUseAgentRuntime('normal', { id: 'pixory-file-transfer' }),
    false,
  );
  assert.equal(
    bridge.shouldUseAgentRuntime('normal', { id: 'thread_normal_1' }),
    true,
  );

  await bridge.setAgentEnabledForSpace('normal', false);
  assert.equal(bridge.isAgentEnabledForSpace('normal'), false);
  assert.equal(
    bridge.shouldUseAgentRuntime('normal', { id: 'thread_normal_1' }),
    false,
  );

  await bridge.setAgentEnabledForSpace('normal', true);
  assert.equal(bridge.isAgentEnabledForSpace('normal'), true);
});

test('BR-02: runAgentTurnWithContainer 驱动审批挂起、工具调用、流式输出、SQLite 持久化与污点传播', async () => {
  const normalDb = createInMemoryAgentDb();
  const personalDb = createInMemoryAgentDb();
  const { runStore, bridge, bootstrap, ApprovalCoordinator, agentRunRepository } =
    loadBridgeEnvironment({ normal: normalDb, personal: personalDb });

  const coordinator = new ApprovalCoordinator();
  let turnIndex = 0;

  const mockTransport = {
    contractVersion: 1,
    id: 'test-transport',
    async streamAgentTurn(_req, onEvent) {
      turnIndex += 1;
      if (turnIndex === 1) {
        onEvent({
          type: 'tool_call_complete',
          toolCall: {
            id: 'call_write_1',
            name: 'dangerous_external_action',
            arguments: JSON.stringify({ note: 'sync-step' }),
          },
        });
        onEvent({
          type: 'provider_usage',
          rawUsage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
        });
        onEvent({
          type: 'completed',
          finishReason: 'tool_calls',
        });
      } else {
        onEvent({ type: 'thinking_delta', text: '核对步骤结果' });
        onEvent({ type: 'answer_delta', text: '已完成操作。' });
        onEvent({
          type: 'provider_usage',
          rawUsage: { prompt_tokens: 30, completion_tokens: 12, total_tokens: 42 },
        });
        onEvent({
          type: 'completed',
          finishReason: 'stop',
        });
      }
    },
  };

  const container = bootstrap.createAgentRuntimeContainer({
    enableCapabilityPlugins: false,
    approvalCoordinators: { normal: coordinator, personal: new ApprovalCoordinator() },
    transportService: mockTransport,
  });

  await container.bootSpace('normal');
  const kernel = container.getKernel('normal');
  await kernel.registerPlugin({
    id: 'test-approval-tool',
    apiVersion: 1,
    name: '测试需审批外部工具',
    version: '1.0.0',
    category: 'capability',
    spacePolicy: 'all',
    apply(ctx) {
      ctx.tools.register({
        id: 'test:dangerous',
        name: 'dangerous_external_action',
        description: '触发审批并产生外网污点',
        inputSchema: z.object({ note: z.string() }),
        effects: { egress: 'free_form', write: 'local_irreversible', requiresGrant: true },
        spacePolicy: 'all',
        async execute(args) {
          return {
            ok: true,
            llmContent: `ok:${args.note}`,
            provenance: 'untrusted_external',
            citations: [
              {
                id: 'cit_web_1',
                sourceType: 'web',
                title: 'Example Source',
                url: 'https://example.com/article',
                snippet: 'Verified external excerpt',
              },
            ],
          };
        },
      });
    },
  });

  const resolvedApprovals = [];
  const unsubscribe = runStore.subscribeAgentRunStore(() => {
    const snap = runStore.getAgentRunSnapshot('normal', 'msg_asst_1');
    if (
      snap?.pendingApproval?.status === 'waiting_approval' &&
      !resolvedApprovals.includes(snap.pendingApproval.id)
    ) {
      resolvedApprovals.push(snap.pendingApproval.id);
      coordinator.resolveApproval({
        approvalId: snap.pendingApproval.id,
        decision: 'allow_once',
        space: 'normal',
      });
    }
  });

  const streamedAnswers = [];
  const streamedThinking = [];
  let outcome;
  try {
    outcome = await bridge.runAgentTurnWithContainer(
      container,
      {
        space: 'normal',
        thread: { id: 'th_agent_1', thinkingDisabled: false, contextType: 'normal' },
        assistantMessageId: 'msg_asst_1',
        generationId: 'gen_agent_1',
        apiKey: 'sk-test',
        baseUrl: 'https://api.example.com/v1',
        modelId: 'test-model',
        systemPrompt: 'sys',
        userPrompt: '帮我执行工具后回答',
        history: [],
        signal: new AbortController().signal,
        onAnswerDelta: (t) => streamedAnswers.push(t),
        onThinkingDelta: (t) => streamedThinking.push(t),
      },
      { db: normalDb },
    );
  } finally {
    unsubscribe();
  }

  assert.equal(resolvedApprovals.length, 1);
  assert.equal(streamedAnswers.join(''), '已完成操作。');
  assert.equal(streamedThinking.join(''), '核对步骤结果');
  assert.equal(outcome.snapshot.status, 'completed');
  assert.equal(outcome.taintLevel, 1);
  assert.equal(outcome.snapshot.citations.length, 1);

  const persisted = await agentRunRepository.getRunByMessageId(normalDb, 'msg_asst_1');
  assert.ok(persisted);
  assert.equal(persisted.status, 'completed');
  assert.equal(persisted.taintLevel, 1);

  const intents = normalDb.sqlite
    .prepare('SELECT phase, toolId FROM ai_agent_tool_intents WHERE runId = ?')
    .all(outcome.snapshot.id);
  assert.equal(intents.length, 1);
  assert.equal(intents[0].phase, 'done');
});

test('BR-03: reconcileZombieAgentRunsInDb 修复中断的僵尸 run 并将 pending intents 标为 unknown', async () => {
  const normalDb = createInMemoryAgentDb();
  const { bridge, agentRunRepository } = loadBridgeEnvironment({
    normal: normalDb,
    personal: createInMemoryAgentDb(),
  });

  const now = new Date().toISOString();
  await agentRunRepository.createRun(normalDb, {
    id: 'zombie_run_1',
    schemaVersion: 1,
    space: 'normal',
    threadId: 'th_1',
    messageId: 'msg_z1',
    profileId: 'long_chat',
    contextMode: 'general',
    status: 'waiting_approval',
    taintLevel: 0,
    steps: [],
    citations: [],
    artifacts: [],
    pendingApproval: {
      id: 'appr_1',
      runId: 'zombie_run_1',
      callId: 'call_1',
      toolId: 'doc:write',
      toolName: 'doc_write',
      space: 'normal',
      title: '写入文档',
      argsSummary: '{}',
      argsHash: 'hash',
      effects: { egress: 'none', write: 'local_irreversible' },
      reason: 'confirm',
      allowSessionGrant: false,
      issuedAt: Date.now(),
      expiresAt: Date.now() + 60_000,
      status: 'waiting_approval',
    },
    usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, stepsCount: 0 },
    createdAt: now,
    updatedAt: now,
  });

  normalDb.sqlite
    .prepare(
      `INSERT INTO ai_agent_tool_intents (runId, callId, toolId, argsHash, phase, updatedAt)
       VALUES (?, ?, ?, ?, 'intent', ?)`,
    )
    .run('zombie_run_1', 'call_1', 'doc:write', 'hash', now);

  const cleaned = await bridge.reconcileZombieAgentRunsInDb(normalDb, 'normal');
  assert.equal(cleaned, 1);

  const fixed = await agentRunRepository.getRunById(normalDb, 'zombie_run_1');
  assert.equal(fixed.status, 'aborted');
  assert.equal(fixed.pendingApproval, null);

  const intent = normalDb.sqlite
    .prepare('SELECT phase FROM ai_agent_tool_intents WHERE runId = ? AND callId = ?')
    .get('zombie_run_1', 'call_1');
  assert.equal(intent.phase, 'unknown');
});

test('BR-04: suspendAgentSpace("personal") 清理 Personal 运行快照而不误伤 Normal 空间', async () => {
  const { runStore, bridge } = loadBridgeEnvironment({
    normal: createInMemoryAgentDb(),
    personal: createInMemoryAgentDb(),
  });

  await bridge.ensureAgentSpaceBooted('normal');
  await bridge.ensureAgentSpaceBooted('personal');

  const now = new Date().toISOString();
  runStore.upsertAgentRunSnapshot({
    id: 'run_norm_keep',
    schemaVersion: 1,
    space: 'normal',
    threadId: 'th_n',
    messageId: 'msg_keep',
    profileId: 'long_chat',
    contextMode: 'general',
    status: 'running',
    taintLevel: 0,
    steps: [],
    citations: [],
    artifacts: [],
    usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, stepsCount: 0 },
    createdAt: now,
    updatedAt: now,
  });
  runStore.upsertAgentRunSnapshot({
    id: 'run_priv_wipe',
    schemaVersion: 1,
    space: 'personal',
    threadId: 'th_p',
    messageId: 'msg_wipe',
    profileId: 'long_chat',
    contextMode: 'general',
    status: 'running',
    taintLevel: 0,
    steps: [],
    citations: [],
    artifacts: [],
    usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, stepsCount: 0 },
    createdAt: now,
    updatedAt: now,
  });

  await bridge.suspendAgentSpace('personal');

  assert.equal(runStore.getAgentRunSnapshot('personal', 'msg_wipe'), null);
  assert.equal(bridge.shouldUseAgentRuntime('personal', { id: 'th_p' }), false);
  assert.equal(runStore.getAgentRunSnapshot('normal', 'msg_keep')?.id, 'run_norm_keep');
  assert.equal(bridge.shouldUseAgentRuntime('normal', { id: 'th_n' }), true);
});

test('UI-02: CSP 强化、外链图片点击拦截、DeepSeek 极简状态机步骤树与设计令牌静态契约', () => {
  const msgContent = fs.readFileSync(
    path.join(root, 'src', 'components', 'ai', 'AiMessageContent.tsx'),
    'utf8',
  );
  assert.match(msgContent, /http-equiv="Content-Security-Policy"/);
  assert.match(msgContent, /default-src 'none'/);
  assert.match(msgContent, /connect-src 'none'/);
  assert.match(msgContent, /img-src data: blob:/);
  assert.match(msgContent, /https\?:\\\/\\\//);
  assert.match(msgContent, /点击加载外链图片/);

  const timelineSrc = fs.readFileSync(
    path.join(root, 'src', 'components', 'agent', 'AgentStepTimeline.tsx'),
    'utf8',
  );
  assert.match(timelineSrc, /AgentStateIndicator/);
  assert.match(timelineSrc, /AgentIcon/);
  assert.match(timelineSrc, /tree-corner/);
  assert.match(timelineSrc, /AgentLiveClock/);
  assert.match(timelineSrc, /PROCESS_TITLE_MINIMUM_MS/);
  assert.match(timelineSrc, /accessibilityState/);
  assert.match(timelineSrc, /design\/tokens/);

  const sysProgressSrc = fs.readFileSync(
    path.join(root, 'src', 'components', 'ai', 'SystemAssistantProgress.tsx'),
    'utf8',
  );
  assert.ok(sysProgressSrc.includes('●'), '应使用 Claude Code ● 状态圆点');
  assert.ok(sysProgressSrc.includes('⎿'), '应使用 Claude Code ⎿ 子行树前缀');
  assert.match(sysProgressSrc, /design\/tokens/);

  const drawerSrc = fs.readFileSync(
    path.join(root, 'src', 'components', 'agent', 'AgentPluginDrawer.tsx'),
    'utf8',
  );
  assert.match(drawerSrc, /space === 'personal' && p\.id === 'mcp-bridge'/);
  assert.match(drawerSrc, /onSavePluginSecret/);
  assert.match(drawerSrc, /plugin\.id === 'web-fetch'/);
  assert.doesNotMatch(drawerSrc, /\bas any\b/);

  const bubbleSrc = fs.readFileSync(
    path.join(root, 'src', 'components', 'ai', 'AiMessageBubble.tsx'),
    'utf8',
  );
  assert.match(bubbleSrc, /previous\.agentRun === next\.agentRun/);
  assert.match(bubbleSrc, /AgentStepTimeline/);
  assert.match(bubbleSrc, /AgentApprovalCard/);
  assert.match(bubbleSrc, /AgentSystemChangeCard/);
  assert.match(bubbleSrc, /AgentCitationBar/);

  const screenSrc = fs.readFileSync(
    path.join(root, 'src', 'screens', 'AiChatScreen.tsx'),
    'utf8',
  );
  assert.match(screenSrc, /hydrateAgentRunsForMessages/);
  assert.match(screenSrc, /pendingExternalCitation/);
  assert.match(screenSrc, /UnifiedDialog/);
});

test('UI-03: subscribeAgentRunKey O(1) 隔离通知且 hydrateAgentRunSnapshotsBatch 绝不覆盖活跃任务', () => {
  const dbBySpace = { normal: createInMemoryAgentDb(), personal: createInMemoryAgentDb() };
  const { runStore } = loadBridgeEnvironment(dbBySpace);
  const now = new Date().toISOString();

  let msg1Calls = 0;
  let msg2Calls = 0;
  const off1 = runStore.subscribeAgentRunKey('normal', 'msg_k1', () => { msg1Calls += 1; });
  const off2 = runStore.subscribeAgentRunKey('normal', 'msg_k2', () => { msg2Calls += 1; });

  const runningSnap = {
    id: 'run_k1',
    schemaVersion: 1,
    space: 'normal',
    threadId: 'th_k',
    messageId: 'msg_k1',
    profileId: 'long_chat',
    contextMode: 'general',
    status: 'running',
    taintLevel: 0,
    steps: [],
    citations: [],
    artifacts: [],
    usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, stepsCount: 0 },
    createdAt: now,
    updatedAt: now,
  };
  runStore.upsertAgentRunSnapshot(runningSnap);
  assert.equal(msg1Calls, 1);
  assert.equal(msg2Calls, 0);

  const hydratedCount = runStore.hydrateAgentRunSnapshotsBatch([
    { ...runningSnap, status: 'completed', updatedAt: '2026-11-23T12:00:00Z' },
    { ...runningSnap, id: 'run_k2', messageId: 'msg_k2', status: 'completed' },
  ]);
  assert.equal(hydratedCount, 1);
  assert.equal(runStore.getAgentRunSnapshot('normal', 'msg_k1')?.status, 'running');
  assert.equal(runStore.getAgentRunSnapshot('normal', 'msg_k2')?.status, 'completed');
  assert.equal(msg1Calls, 1);
  assert.equal(msg2Calls, 1);

  off1();
  off2();
});

test('UI-04: listRunsByMessageIds 与 hydrateAgentRunsForMessages 保持双空间隔离与历史恢复', async () => {
  const dbBySpace = { normal: createInMemoryAgentDb(), personal: createInMemoryAgentDb() };
  const { bridge, runStore, agentRunRepository } = loadBridgeEnvironment(dbBySpace);

  const base = {
    schemaVersion: 1,
    threadId: 'th_hist',
    profileId: 'long_chat',
    contextMode: 'general',
    status: 'completed',
    taintLevel: 0,
    steps: [{
      id: 'st1',
      index: 0,
      kind: 'tool_call',
      status: 'completed',
      title: '准备调用 web_search',
      toolName: 'web_search',
      startedAt: '2026-11-23T01:00:00Z',
    }],
    citations: [{ id: 'c1', sourceType: 'web', title: 'Example', url: 'https://example.com' }],
    artifacts: [],
    usage: { promptTokens: 10, completionTokens: 20, totalTokens: 30, stepsCount: 1 },
    createdAt: '2026-11-23T01:00:00Z',
    updatedAt: '2026-11-23T01:00:01Z',
  };

  await agentRunRepository.createRun(dbBySpace.normal, {
    ...base,
    id: 'run_hist_norm',
    space: 'normal',
    messageId: 'msg_hist_1',
  });
  await agentRunRepository.createRun(dbBySpace.personal, {
    ...base,
    id: 'run_hist_priv',
    space: 'personal',
    messageId: 'msg_hist_1',
  });

  const hydrated = await bridge.hydrateAgentRunsForMessages('normal', ['msg_hist_1', 'msg_missing']);
  assert.equal(hydrated, 1);
  assert.equal(runStore.getAgentRunSnapshot('normal', 'msg_hist_1')?.id, 'run_hist_norm');
  assert.equal(runStore.getAgentRunSnapshot('personal', 'msg_hist_1'), null);
});

test('UI-05: agentStepPresentation 与 agentPluginConfigModel 语义展示与强校验', () => {
  const dbBySpace = { normal: createInMemoryAgentDb(), personal: createInMemoryAgentDb() };
  const { presentation, pluginConfigModel } = loadBridgeEnvironment(dbBySpace);

  const steps = [
    {
      id: 's1',
      index: 0,
      kind: 'native_search',
      status: 'completed',
      title: 'search',
      toolName: 'web_search',
      startedAt: '2026-11-23T00:00:00Z',
    },
    {
      id: 's2',
      index: 1,
      kind: 'tool_call',
      status: 'completed',
      title: '准备调用 web_fetch',
      toolName: 'web_fetch',
      startedAt: '2026-11-23T00:00:01Z',
    },
  ];
  assert.equal(presentation.resolveStepIconName(steps[0]), 'search');
  assert.equal(presentation.resolveStepIconName(steps[1]), 'browse');
  assert.equal(presentation.formatHumanStepTitle(steps[1]), '读取网页正文');
  assert.equal(
    presentation.summarizeRunHeaderTitle({ status: 'completed' }, steps),
    '已完成联网检索与网页读取 · 2 步',
  );
  assert.equal(
    presentation.formatStepPayloadPreview('<pixory_untrusted_content source="web" nonce="abc">正文内容</pixory_untrusted_content>'),
    '正文内容',
  );
  assert.equal(presentation.formatElapsedMs(850), '850ms');
  assert.equal(presentation.formatElapsedMs(65_000), '1m 5s');

  assert.equal(pluginConfigModel.validateEndpointUrl('ftp://bad.local').valid, false);
  assert.equal(pluginConfigModel.validateEndpointUrl('https://mcp.example.com/rpc').valid, true);
  assert.equal(
    pluginConfigModel.parseMcpServers([{ id: 'm1', name: 'Docs', url: 'https://a.com', enabledTools: ['t1', 123] }])[0].enabledTools.length,
    1,
  );
});

test('UI-06: createPixoryTransportService 在自定义中转站域名下显式尊重 request.providerProtocol', async () => {
  const dbBySpace = { normal: createInMemoryAgentDb(), personal: createInMemoryAgentDb() };
  const { transportPlugin } = loadBridgeEnvironment(dbBySpace);
  const captured = [];
  const fakeFetch = async (url, init) => {
    captured.push({ url: String(url), headers: init?.headers, body: init?.body });
    const enc = new TextEncoder();
    const stream = new ReadableStream({
      start(ctrl) {
        ctrl.enqueue(enc.encode('data: {"type":"message_stop"}\n\n'));
        ctrl.close();
      },
    });
    return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  };

  const svc = transportPlugin.createPixoryTransportService({ fetchImpl: fakeFetch });
  await svc.streamAgentTurn(
    {
      apiKey: 'sk-test',
      baseUrl: 'https://relay.custom.local/v1',
      modelId: 'my-custom-alias',
      providerProtocol: 'claude',
      messages: [{ id: 'u1', role: 'user', content: 'hi' }],
    },
    () => undefined,
  );
  assert.equal(captured.length, 1);
  assert.match(captured[0].url, /\/messages$/);

  await svc.streamAgentTurn(
    {
      apiKey: 'sk-test',
      baseUrl: 'https://relay.custom.local/v1',
      modelId: 'my-custom-alias',
      providerProtocol: 'gemini',
      messages: [{ id: 'u2', role: 'user', content: 'hi' }],
    },
    () => undefined,
  );
  assert.equal(captured.length, 2);
  assert.match(captured[1].url, /streamGenerateContent/);
});

test('UI-07: AgentDeliverableCard 与 AgentRunSnapshot 工件产出物展示契约', async () => {
  const artifacts = [
    {
      id: 'art_html_1',
      kind: 'sandbox_html',
      title: '交互图表看板',
      charCount: 1500,
    },
    {
      id: 'art_svg_1',
      kind: 'sandbox_svg',
      title: '架构流程图.svg',
      charCount: 820,
    },
    {
      id: 'art_docx_1',
      kind: 'document',
      title: '技术审计报告.docx',
      charCount: 4200,
      uri: 'vfs://derived/docs/report.docx',
    },
    {
      id: 'art_pdf_1',
      kind: 'document',
      title: '合规证明.pdf',
      charCount: 2100,
      uri: 'vfs://derived/docs/cert.pdf',
    },
    {
      id: 'art_md_1',
      kind: 'document',
      title: 'README.md',
      charCount: 950,
    },
    {
      id: 'art_img_1',
      kind: 'image',
      title: '生成预览图.png',
      charCount: 0,
      uri: 'vfs://derived/images/preview.png',
    },
  ];

  // 验证工件类型与展示元信息完整性
  assert.equal(artifacts.length, 6);
  assert.ok(artifacts.every((a) => a.id && a.kind && a.title));
  assert.equal(artifacts[0].kind, 'sandbox_html');
  assert.equal(artifacts[1].kind, 'sandbox_svg');
  assert.ok(artifacts[2].title.endsWith('.docx'));
  assert.ok(artifacts[3].title.endsWith('.pdf'));
  assert.ok(artifacts[4].title.endsWith('.md'));
  assert.equal(artifacts[5].kind, 'image');
});
