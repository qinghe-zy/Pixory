const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { DatabaseSync } = require('node:sqlite');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const root = path.resolve(__dirname, '..');

class AsyncSqliteWrapper {
  constructor() {
    this.db = new DatabaseSync(':memory:');
  }

  exec(sql) {
    this.db.exec(sql);
  }

  async runAsync(sql, ...params) {
    return this.db.prepare(sql).run(...params);
  }

  async getFirstAsync(sql, ...params) {
    return this.db.prepare(sql).get(...params) ?? null;
  }

  async getAllAsync(sql, ...params) {
    return this.db.prepare(sql).all(...params);
  }

  async withTransactionAsync(task) {
    this.db.exec('BEGIN');
    try {
      await task(this);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  close() {
    this.db.close();
  }
}

test('agentRunStore LRU cache bounds completed snapshots without evicting running/waiting entries', () => {
  const store = loadTsModule('src/components/agent/agentRunStore.ts', {
    react: {
      useEffect: () => {},
      useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    },
  });

  const baseSnap = (idx, status = 'completed', space = 'normal') => ({
    id: `run_${idx}`,
    schemaVersion: 1,
    space,
    threadId: 'thread_lru',
    messageId: `msg_${idx}`,
    versionIndex: 1,
    profileId: 'long_chat',
    contextMode: 'general',
    status,
    taintLevel: 0,
    steps: [],
    citations: [],
    artifacts: [],
    usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, stepsCount: 0 },
    createdAt: '2026-11-25T00:00:00.000Z',
    updatedAt: '2026-11-25T00:00:00.000Z',
  });

  store.upsertAgentRunSnapshot(baseSnap('active_running', 'running', 'normal'));
  store.upsertAgentRunSnapshot(baseSnap('active_wait', 'waiting_approval', 'personal'));

  for (let i = 0; i < 230; i += 1) {
    store.upsertAgentRunSnapshot(baseSnap(i, 'completed', 'normal'));
  }

  // Active running/waiting entries must never be evicted
  assert.equal(store.getAgentRunSnapshot('normal', 'msg_active_running')?.id, 'run_active_running');
  assert.equal(store.getAgentRunSnapshot('personal', 'msg_active_wait')?.id, 'run_active_wait');

  // Oldest completed entries beyond 200 capacity must be evicted while recent entries remain
  assert.equal(store.getAgentRunSnapshot('normal', 'msg_0'), null);
  assert.equal(store.getAgentRunSnapshot('normal', 'msg_229')?.id, 'run_229');

  // Personal space clear remains strictly isolated
  store.clearAgentRunSpace('personal');
  assert.equal(store.getAgentRunSnapshot('personal', 'msg_active_wait'), null);
  assert.equal(store.getAgentRunSnapshot('normal', 'msg_active_running')?.id, 'run_active_running');
});

test('parseStreamingArtifactSegments short-circuits plain text and preserves HTML/fenced detection', () => {
  const splitter = loadTsModule('src/services/sandbox/streamingArtifactSplitter.ts');

  const plain = splitter.parseStreamingArtifactSegments('今天天气不错，我们继续讨论长聊优化方案。', true);
  assert.deepEqual(plain, {
    hasArtifact: false,
    status: 'normal',
    preText: '今天天气不错，我们继续讨论长聊优化方案。',
    postText: '',
  });

  const fencedHtml = splitter.parseStreamingArtifactSegments(
    '先看结果：\n```html\n<!DOCTYPE html>\n<html>\n<head><title>PerfCard</title><style>body{margin:0;background:#fff}</style></head>\n<body><canvas id="c"></canvas><script>console.log(1)</script></body>\n</html>\n```',
    false,
  );
  assert.equal(fencedHtml.hasArtifact, true);
  assert.equal(fencedHtml.artifact?.language, 'html');

  const bareHtml = splitter.parseStreamingArtifactSegments(
    '<!DOCTYPE html>\n<html>\n<head><title>Bare</title></head>\n<body><canvas id="c"></canvas>',
    true,
  );
  assert.equal(bareHtml.hasArtifact, true);
  assert.equal(bareHtml.artifact?.language, 'html');
});

test('listCompletedNonSystemMessagesBefore projects lightweight columns unless includePromptSnapshot=true', async () => {
  const db = new AsyncSqliteWrapper();
  db.exec(`
    CREATE TABLE ai_threads (id TEXT PRIMARY KEY);
    INSERT INTO ai_threads VALUES ('thread-1');
    CREATE TABLE ai_messages (
      id TEXT PRIMARY KEY, threadId TEXT NOT NULL, branchRootMessageId TEXT,
      branchVersionIndex INTEGER, role TEXT, status TEXT, content TEXT,
      reasoningText TEXT, errorMessage TEXT, providerId TEXT, modelId TEXT,
      modelSnapshotJson TEXT, promptSnapshotJson TEXT, continuityImportSessionId TEXT,
      continuitySyntheticKind TEXT, createdAt TEXT, updatedAt TEXT, completedAt TEXT
    );
    CREATE TABLE ai_continuity_import_sessions (
      id TEXT PRIMARY KEY, reviewGateState TEXT
    );
    INSERT INTO ai_messages VALUES (
      'm1', 'thread-1', NULL, NULL, 'assistant', 'completed', '正文内容',
      '很长的推理文本', '无错误', 'p1', 'm1', '{"huge":true}', '{"resetContext":true}',
      NULL, NULL, '2026-11-25T00:00:01.000Z', '2026-11-25T00:00:01.000Z', '2026-11-25T00:00:01.000Z'
    );
    INSERT INTO ai_messages VALUES (
      'anchor', 'thread-1', NULL, NULL, 'user', 'completed', '下一个问题',
      NULL, NULL, NULL, NULL, '{}', '{}',
      NULL, NULL, '2026-11-25T00:00:02.000Z', '2026-11-25T00:00:02.000Z', '2026-11-25T00:00:02.000Z'
    );
  `);

  try {
    const repoMod = loadTsModule('src/database/repositories/aiThreadRepository.ts', {
      'expo-sqlite': {},
      '../sqliteSerialization': {
        runWithTransactionRetry: async (_db, task) => task(),
      },
    });
    const repo = repoMod.aiThreadRepository;

    const lightweight = await repo.listCompletedNonSystemMessagesBefore(db, 'thread-1', 'anchor');
    assert.equal(lightweight.length, 1);
    assert.equal(lightweight[0].content, '正文内容');
    assert.equal(lightweight[0].reasoningText, null);
    assert.equal(lightweight[0].errorMessage, null);
    assert.equal(lightweight[0].modelSnapshotJson, '{}');
    assert.equal(lightweight[0].promptSnapshotJson, '{}');

    const withSnapshot = await repo.listCompletedNonSystemMessagesBefore(
      db,
      'thread-1',
      'anchor',
      undefined,
      { includePromptSnapshot: true },
    );
    assert.equal(withSnapshot[0].promptSnapshotJson, '{"resetContext":true}');
  } finally {
    db.close();
  }
});

test('compileConversationCoverage short-circuits historyRoundLimit=0 without reading history tables', async () => {
  const db = new AsyncSqliteWrapper();
  let queriedHistoryTable = false;
  const origGetAll = db.getAllAsync.bind(db);
  const origGetFirst = db.getFirstAsync.bind(db);
  db.getAllAsync = async (sql, ...params) => {
    if (sql.includes('ai_messages') || sql.includes('ai_thread_summary_segments')) {
      queriedHistoryTable = true;
    }
    return origGetAll(sql, ...params);
  };
  db.getFirstAsync = async (sql, ...params) => {
    if (sql.includes('ai_context_windows')) {
      queriedHistoryTable = true;
    }
    return origGetFirst(sql, ...params);
  };

  try {
    const coverageMod = loadTsModule('src/ai/context/conversationCoverageService.ts', {
      'expo-sqlite': {},
    });
    const result = await coverageMod.compileConversationCoverage(db, {
      thread: { id: 'thread-reset', space: 'normal', lineageVersion: 0 },
      anchorMessageId: 'msg-now',
      historyRoundLimit: 0,
      branchScopes: [],
    });
    assert.equal(queriedHistoryTable, false);
    assert.deepEqual(result.recentMessages, []);
  } finally {
    db.close();
  }
});

test('agentRunRepository.listRunsForTurnLedger preserves steps/artifacts and omits heavy citations', async () => {
  const db = new AsyncSqliteWrapper();
  db.exec(`
    CREATE TABLE ai_threads (id TEXT PRIMARY KEY);
    INSERT INTO ai_threads VALUES ('t1');
    CREATE TABLE ai_messages (id TEXT PRIMARY KEY);
    INSERT INTO ai_messages VALUES ('m1');
    CREATE TABLE ai_agent_runs (
      id TEXT PRIMARY KEY NOT NULL,
      space TEXT NOT NULL,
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
    INSERT INTO ai_agent_runs VALUES (
      'arun_1', 'normal', 'm1', 1, 't1', 'gen_1', 'long_chat', 1,
      'completed', 0, NULL,
      '[{"id":"s1","index":0,"kind":"tool_call","status":"completed","title":"done","toolName":"web_search","startedAt":"2026-11-25T00:00:00Z"}]',
      '[{"id":"c1","sourceType":"web","title":"huge citation"}]',
      '[{"id":"art_1","kind":"sandbox_html","title":"Card","createdAt":"2026-11-25T00:00:00Z","updatedAt":"2026-11-25T00:00:00Z"}]',
      '{"id":"apr_1"}',
      '{"promptTokens":10,"completionTokens":20,"totalTokens":30,"stepsCount":1}',
      '2026-11-25T00:00:00Z', '2026-11-25T00:00:01Z', '2026-11-25T00:00:01Z'
    );
  `);

  try {
    const repoMod = loadTsModule('src/database/repositories/agentRunRepository.ts', {
      'expo-sqlite': {},
    });
    const runs = await repoMod.agentRunRepository.listRunsForTurnLedger(db, 't1', 8);
    assert.equal(runs.length, 1);
    assert.equal(runs[0].steps.length, 1);
    assert.equal(runs[0].steps[0].toolName, 'web_search');
    assert.equal(runs[0].artifacts.length, 1);
    assert.deepEqual(runs[0].citations, []);
    assert.equal(runs[0].pendingApproval, null);
  } finally {
    db.close();
  }
});

test('aiPostReplyTaskQueue isolates space epoch invalidation across queued tasks', async () => {
  const queueMod = loadTsModule('src/ai/aiPostReplyTaskQueue.ts', {
    '../database': {},
  });

  const executed = [];
  let markFirstStarted;
  const firstStarted = new Promise((resolve) => {
    markFirstStarted = resolve;
  });
  let releaseFirst;
  const firstGate = new Promise((resolve) => {
    releaseFirst = resolve;
  });

  const first = queueMod.enqueueAiPostReplyTask('personal', 'thread_1', async () => {
    executed.push('first-start');
    markFirstStarted();
    await firstGate;
    executed.push('first-end');
  });

  const second = queueMod.enqueueAiPostReplyTask('personal', 'thread_1', async () => {
    executed.push('second-should-skip');
  });

  const normalTask = queueMod.enqueueAiPostReplyTask('normal', 'thread_1', async () => {
    executed.push('normal-runs');
  });

  await firstStarted;
  // Invalidate personal space while first task is in flight; second queued personal task must skip, normal keeps running.
  queueMod.invalidateAiPostReplySpace('personal');
  releaseFirst();
  await Promise.all([first, second, normalTask]);

  assert.ok(executed.includes('first-start'));
  assert.ok(executed.includes('first-end'));
  assert.ok(executed.includes('normal-runs'));
  assert.ok(!executed.includes('second-should-skip'));
  assert.ok(executed.indexOf('first-start') < executed.indexOf('first-end'));
});

test('findAgentStepInStore resolves multi-version snapshots when versionIndex is specified', () => {
  const store = loadTsModule('src/components/agent/agentRunStore.ts', {
    react: {
      useEffect: () => {},
      useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    },
  });

  store.upsertAgentRunSnapshot({
    id: 'run_v1',
    schemaVersion: 1,
    space: 'normal',
    threadId: 't_ver',
    messageId: 'm_ver',
    versionIndex: 1,
    profileId: 'long_chat',
    contextMode: 'general',
    status: 'completed',
    taintLevel: 0,
    steps: [{ id: 's1', index: 0, kind: 'tool_call', status: 'completed', title: 'v1 step', callId: 'call_same', startedAt: '2026-11-25T00:00:00Z' }],
    citations: [],
    artifacts: [],
    usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, stepsCount: 0 },
    createdAt: '2026-11-25T00:00:00Z',
    updatedAt: '2026-11-25T00:00:00Z',
  });
  store.upsertAgentRunSnapshot({
    id: 'run_v2',
    schemaVersion: 1,
    space: 'normal',
    threadId: 't_ver',
    messageId: 'm_ver',
    versionIndex: 2,
    profileId: 'long_chat',
    contextMode: 'general',
    status: 'completed',
    taintLevel: 0,
    steps: [{ id: 's2', index: 0, kind: 'tool_call', status: 'completed', title: 'v2 step', callId: 'call_same', startedAt: '2026-11-25T00:01:00Z' }],
    citations: [],
    artifacts: [],
    usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, stepsCount: 0 },
    createdAt: '2026-11-25T00:01:00Z',
    updatedAt: '2026-11-25T00:01:00Z',
  });

  const v1Step = store.findAgentStepInStore('normal', (s) => s.callId === 'call_same', {
    messageId: 'm_ver',
    runId: 'run_v1',
    versionIndex: 1,
  });
  const v2Step = store.findAgentStepInStore('normal', (s) => s.callId === 'call_same', {
    messageId: 'm_ver',
    versionIndex: 2,
  });
  assert.equal(v1Step?.title, 'v1 step');
  assert.equal(v2Step?.title, 'v2 step');
});

test('safeJsInterpreter preserves JS operand coercion and prototype guards without any casts', () => {
  const { evaluateSafeScript } = loadTsModule('src/plugins/js-sandbox/safeJsInterpreter.ts');
  const out = evaluateSafeScript(`
    let acc = 10;
    acc += 5;
    let label = 'v';
    label += 2;
    const obj = { a: 1 };
    const protoBlocked = '__proto__' in obj;
    const hasA = 'a' in obj;
    const arrConcat = [1, 2] + 3;
    const lexCmp = 'b' > 'a';
    const isArr = [1] instanceof Array;
    const isNotArr = 'x' instanceof Array;
    const isObj = ({ a: 1 }) instanceof Object;
    const isDate = new Date(0) instanceof Date;
    ({ acc, label, protoBlocked, hasA, arrConcat, lexCmp, isArr, isNotArr, isObj, isDate });
  `);
  assert.deepEqual(out.value, {
    acc: 15,
    label: 'v2',
    protoBlocked: false,
    hasA: true,
    arrConcat: '1,23',
    lexCmp: true,
    isArr: true,
    isNotArr: false,
    isObj: true,
    isDate: true,
  });
});

test('branch versionIndex alignment & sequential activeDb reads remain intact in source', () => {
  const chatServiceSrc = fs.readFileSync(path.join(root, 'src/ai/aiChatService.ts'), 'utf8');
  const bridgeSrc = fs.readFileSync(path.join(root, 'src/ai/agentChatBridge.ts'), 'utf8');

  // New turns on an existing branch always start at versionIndex 1 (never branchVersionIndex).
  assert.ok(!chatServiceSrc.includes('versionIndex: input.branchVersionIndex ?? 1'));
  assert.ok(!chatServiceSrc.includes('effectiveVersionIndex = msg.branchVersionIndex'));
  assert.ok(chatServiceSrc.includes('listMessageVersionTotalsForMessages(db, [input.assistantMessageId])'));

  // Same activeDb connection must not execute listPendingIntents + listActiveGrants in Promise.all.
  const bridgeSliceStart = bridgeSrc.indexOf('const fetchDbContext = async');
  const bridgeSlice = bridgeSrc.slice(bridgeSliceStart, bridgeSliceStart + 950);
  assert.ok(!bridgeSlice.includes('Promise.all'));
});
