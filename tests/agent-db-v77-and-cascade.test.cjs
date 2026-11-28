const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const test = require('node:test');
const ts = require('typescript');
const { z } = require('zod');

const root = path.resolve(__dirname, '..');

function loadWithExpoMocks(relPath) {
  const filename = path.join(root, relPath);
  const originalTs = require.extensions['.ts'];
  const originalLoad = Module._load;

  require.extensions['.ts'] = function compile(module, sourcePath) {
    const output = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
      compilerOptions: {
        esModuleInterop: true,
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
      fileName: sourcePath,
    }).outputText;
    module._compile(output, sourcePath);
  };
  Module._load = function mockExpo(request, parent, isMain) {
    if (request === 'expo-sqlite') {
      return {
        openDatabaseAsync: async () => {
          throw new Error('unexpected real openDatabaseAsync in test');
        },
      };
    }
    if (request === 'expo-file-system') return { File: class File {} };
    if (request === 'expo-file-system/legacy') return { documentDirectory: 'file:///test/' };
    if (request.endsWith('pixoryMediaModule')) return { copyUriToFileWithProgress: async () => undefined };
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    delete require.cache[require.resolve(filename)];
    return require(filename);
  } finally {
    Module._load = originalLoad;
    if (originalTs) require.extensions['.ts'] = originalTs;
    else delete require.extensions['.ts'];
  }
}

class AsyncSqliteDb {
  constructor() {
    this.db = new DatabaseSync(':memory:');
  }
  async execAsync(sql) {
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
  async withTransactionAsync(fn) {
    this.db.exec('BEGIN');
    try {
      const res = await fn();
      this.db.exec('COMMIT');
      return res;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }
  async closeAsync() {
    this.db.close();
  }
}

function createV77TestDb() {
  const schema = loadWithExpoMocks('src/database/schema.ts');
  const db = new AsyncSqliteDb();
  db.db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE ai_providers (id TEXT PRIMARY KEY, space TEXT, displayName TEXT);
    CREATE TABLE ai_role_cards (
      id TEXT PRIMARY KEY, space TEXT, name TEXT, description TEXT, prompt TEXT,
      firstMessage TEXT, alternateGreetingsJson TEXT, sourceType TEXT, sourceJson TEXT,
      defaultLanguage TEXT, defaultModelId TEXT, boundaryMode TEXT, avatarEnabled INTEGER,
      avatarUri TEXT, tagsJson TEXT, createdAt TEXT, updatedAt TEXT, archivedAt TEXT
    );
    CREATE TABLE ai_knowledge_bases (id TEXT PRIMARY KEY, space TEXT, name TEXT);
    CREATE TABLE ai_threads (
      id TEXT PRIMARY KEY, space TEXT, contextType TEXT, boundIpId INTEGER,
      boundKnowledgeBaseId TEXT, includeIpDocuments INTEGER DEFAULT 0, title TEXT, titleStatus TEXT,
      modelTitleGeneratedAt TEXT, providerId TEXT, modelId TEXT, sessionBaseUrl TEXT,
      sessionApiKeyRef TEXT, modelSnapshotJson TEXT DEFAULT '{}', roleCardId TEXT,
      roleSnapshotJson TEXT DEFAULT '{}', roleInstructionWeight TEXT DEFAULT 'default',
      replyPreference TEXT DEFAULT 'auto', contextHistoryRoundLimit INTEGER DEFAULT 30,
      thinkingDisabled INTEGER DEFAULT 0, webSearchEnabled INTEGER NOT NULL DEFAULT 1, systemPrompt TEXT DEFAULT '',
      materialRulesSnapshot TEXT, pinnedLoreSnapshot TEXT, boundaryMode TEXT DEFAULT 'free',
      summary TEXT, lastMessagePreview TEXT, currentBranchRootMessageId TEXT,
      currentBranchVersionIndex INTEGER, lineageVersion INTEGER DEFAULT 0,
      createdAt TEXT, updatedAt TEXT, archivedAt TEXT, im_settings_json TEXT DEFAULT '{}'
    );
    CREATE TABLE ai_messages (
      id TEXT PRIMARY KEY, threadId TEXT, branchRootMessageId TEXT, branchVersionIndex INTEGER,
      role TEXT, status TEXT, content TEXT, reasoningText TEXT, errorMessage TEXT,
      providerId TEXT, modelId TEXT, modelSnapshotJson TEXT DEFAULT '{}',
      promptSnapshotJson TEXT DEFAULT '{}', continuityImportSessionId TEXT,
      continuitySyntheticKind TEXT, createdAt TEXT, updatedAt TEXT, completedAt TEXT
    );
    CREATE TABLE ai_message_citations (id TEXT PRIMARY KEY, messageId TEXT, sourceType TEXT, sourceId TEXT, label TEXT, locatorJson TEXT, refId TEXT, claimStart INTEGER, claimEnd INTEGER, sourceExcerptHash TEXT, documentVersion TEXT, validationStatus TEXT DEFAULT 'valid', validationReason TEXT, usedAt TEXT, createdAt TEXT);
    CREATE TABLE ai_message_attachments (id TEXT PRIMARY KEY, messageId TEXT, threadId TEXT, kind TEXT, name TEXT, localUri TEXT, documentId TEXT, mimeType TEXT, fileSize INTEGER, createdAt TEXT);
    CREATE TABLE ai_message_versions (id TEXT PRIMARY KEY, originalMessageId TEXT, threadId TEXT, versionIndex INTEGER, role TEXT, status TEXT, content TEXT, reasoningText TEXT, errorMessage TEXT, providerId TEXT, modelId TEXT, modelSnapshotJson TEXT, promptSnapshotJson TEXT, citationsJson TEXT, messageCreatedAt TEXT, messageUpdatedAt TEXT, messageCompletedAt TEXT, createdAt TEXT);
    CREATE TABLE ai_message_favorites (id TEXT PRIMARY KEY, space TEXT, threadId TEXT, messageId TEXT, favoriteKey TEXT, branchRootMessageId TEXT, branchVersionIndex INTEGER, branchScopesJson TEXT, messageVersionIndex INTEGER, createdAt TEXT, updatedAt TEXT);
    CREATE TABLE ai_thread_memory_settings (threadId TEXT PRIMARY KEY, deepMemoryEnabled INTEGER, updatedAt TEXT);
    CREATE TABLE ai_thread_summaries (threadId TEXT PRIMARY KEY, summary TEXT, decisions TEXT, openQuestions TEXT, lastMessageId TEXT, updatedAt TEXT);
    CREATE TABLE ai_memories (id TEXT PRIMARY KEY, space TEXT, scope TEXT, scopeId TEXT, type TEXT, content TEXT, normalizedContent TEXT, sourceMessageId TEXT, confidence REAL, importance INTEGER, status TEXT, lastUsedAt TEXT, ipId INTEGER, groupId INTEGER, imageAssetId INTEGER, assetSnapshotJson TEXT, sourceKind TEXT, supersededByMemoryId TEXT, mergeReason TEXT, mergedAt TEXT, lastReconciledAt TEXT, reconcileSourceMessageId TEXT, createdAt TEXT, updatedAt TEXT, deletedAt TEXT);
    CREATE TABLE ai_thread_memory_jobs (threadId TEXT PRIMARY KEY, pendingTurnCount INTEGER, lastConsolidatedMessageId TEXT, lastCaptureNoticeJson TEXT, lastCompressedMessageId TEXT, uncompressedRoundCount INTEGER, completedMessageCountAtProfileUpdate INTEGER, lastProfileUpdatedAt TEXT, profileUpdateCooldownUntil TEXT, lastMaintenanceError TEXT, lastMaintenanceModelProviderId TEXT, lastMaintenanceModelId TEXT, lastMaintenanceCompletedAt TEXT, lastMaintenanceUsedFallback INTEGER, updatedAt TEXT);
    CREATE TABLE ai_thread_summary_segments (id TEXT PRIMARY KEY, threadId TEXT, space TEXT, kind TEXT, summaryText TEXT, startMessageId TEXT, endMessageId TEXT, startAt TEXT, endAt TEXT, roundCount INTEGER, sourceSegmentIdsJson TEXT, continuityImportSessionId TEXT, sourceMessageIdsJson TEXT DEFAULT '[]', branchRouteHash TEXT DEFAULT '', lineageVersion INTEGER DEFAULT 0, sourceMessageVersionHash TEXT DEFAULT '', quality TEXT DEFAULT 'legacy', status TEXT DEFAULT 'stale', createdAt TEXT, updatedAt TEXT);
    CREATE TABLE ai_continuity_import_sessions (id TEXT PRIMARY KEY, threadId TEXT, space TEXT, sourceKind TEXT, sourcePlatform TEXT, formatVersion TEXT, status TEXT, rollbackState TEXT, rollbackRoundsRemaining INTEGER, reviewGateState TEXT, preImportBranchRootMessageId TEXT, preImportBranchVersionIndex INTEGER, importedBranchRootMessageId TEXT, importedBranchVersionIndex INTEGER, importAnchorMessageId TEXT, importAnchorMessageRole TEXT, importBranchRootKind TEXT, rawDocumentText TEXT, rawDocumentHash TEXT, parsedMessageCount INTEGER, containsCompressedContinuity INTEGER, memoryReviewStatus TEXT, memoryReviewError TEXT, createdAt TEXT, updatedAt TEXT, rolledBackAt TEXT, stabilizedAt TEXT);
    CREATE TABLE ai_continuity_import_blocks (id TEXT PRIMARY KEY, importSessionId TEXT, kind TEXT, title TEXT, content TEXT, createdAt TEXT);
    CREATE TABLE ai_branch_route_metadata (id TEXT PRIMARY KEY, threadId TEXT, branchRootMessageId TEXT, branchVersionIndex INTEGER, name TEXT, status TEXT, note TEXT, createdAt TEXT, updatedAt TEXT);
    CREATE TABLE ai_user_profiles (id TEXT PRIMARY KEY, space TEXT, boundIpId INTEGER, boundThreadId TEXT, profileJson TEXT, profileText TEXT, version INTEGER, sourceThreadId TEXT, sourceStartMessageId TEXT, sourceEndMessageId TEXT, messageCountAtUpdate INTEGER, lastUpdatedAt TEXT, createdAt TEXT, updatedAt TEXT);
    CREATE TABLE ai_generation_jobs (id TEXT PRIMARY KEY, generationId TEXT, threadId TEXT, space TEXT, userMessageId TEXT, assistantMessageId TEXT, status TEXT, createdAt TEXT, updatedAt TEXT);
    CREATE TABLE ai_generation_events (id TEXT PRIMARY KEY, jobId TEXT, sequence INTEGER, payloadJson TEXT, createdAt TEXT);
    CREATE TABLE companion_events (id TEXT PRIMARY KEY, threadId TEXT, eventSequence INTEGER);
    CREATE TABLE companion_temporal_anchors (id TEXT PRIMARY KEY, threadId TEXT, createdAt TEXT);
    CREATE TABLE companion_open_loops (id TEXT PRIMARY KEY, threadId TEXT, createdAt TEXT);
    CREATE TABLE companion_runtime_jobs (id TEXT PRIMARY KEY, threadId TEXT, createdAt TEXT);
    CREATE TABLE companion_context_traces (id TEXT PRIMARY KEY, threadId TEXT, createdAt TEXT);
    CREATE TABLE companion_projection_snapshots (id TEXT PRIMARY KEY, threadId TEXT, scopeType TEXT, roleCardId TEXT, createdAt TEXT);
    CREATE TABLE companion_affective_observations (id TEXT PRIMARY KEY, threadId TEXT, createdAt TEXT);
    CREATE TABLE companion_repairs (id TEXT PRIMARY KEY, threadId TEXT, createdAt TEXT);
    CREATE TABLE companion_dream_scenes (id TEXT PRIMARY KEY, threadId TEXT, openedAt TEXT);
    CREATE TABLE companion_dream_seeds (id TEXT PRIMARY KEY, threadId TEXT, createdAt TEXT);
    CREATE TABLE companion_dream_jobs (id TEXT PRIMARY KEY, threadId TEXT, createdAt TEXT);
    CREATE TABLE companion_dreams (id TEXT PRIMARY KEY, sourceThreadId TEXT, createdAt TEXT);
    CREATE TABLE companion_role_round_receipts (id TEXT PRIMARY KEY, threadId TEXT, roundNumber INTEGER);
    CREATE TABLE companion_thought_events (id TEXT PRIMARY KEY, threadId TEXT, createdAt TEXT);
    CREATE TABLE companion_thought_jobs (id TEXT PRIMARY KEY, threadId TEXT, createdAt TEXT);
    CREATE TABLE companion_thoughts (id TEXT PRIMARY KEY, sourceThreadId TEXT, createdAt TEXT);
    CREATE VIRTUAL TABLE ai_message_fts USING fts5(id UNINDEXED, threadId UNINDEXED, role UNINDEXED, content, updatedAt UNINDEXED);
    CREATE VIRTUAL TABLE ai_message_version_fts USING fts5(id UNINDEXED, originalMessageId UNINDEXED, threadId UNINDEXED, role UNINDEXED, content, updatedAt UNINDEXED);
    CREATE VIRTUAL TABLE ai_memory_fts USING fts5(id UNINDEXED, space UNINDEXED, scope UNINDEXED, scopeId UNINDEXED, content, normalizedContent, assetSnapshotJson UNINDEXED, updatedAt UNINDEXED);
    CREATE TABLE memory_import_id_map (packageId TEXT, sourceType TEXT, sourceId TEXT, targetType TEXT, targetId TEXT, sourceHash TEXT, importedAt TEXT, PRIMARY KEY (packageId, sourceType, sourceId));
  `);
  db.db.exec(schema.MIGRATION_STATEMENTS_V77);
  return { db, schema };
}

test('DB-01: Schema V77 版本号提升至 >= 77，6 张新表可幂等重复创建', () => {
  const { db, schema } = createV77TestDb();
  assert.ok(schema.DATABASE_VERSION >= 77);
  db.db.exec(schema.MIGRATION_STATEMENTS_V77);

  const tables = db.db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name ASC`)
    .all()
    .map((r) => r.name);
  for (const name of [
    'ai_agent_runs',
    'ai_agent_tool_intents',
    'ai_thread_state_cards',
    'agent_plugin_configs',
    'agent_mcp_servers',
    'agent_tool_grants',
  ]) {
    assert.ok(tables.includes(name), `缺少 V77 表: ${name}`);
  }
  db.db.close();
});

test('DB-02: agentRunRepository 原子 CAS 状态推进、AgentToolIntentStore 意图日志与 L2 状态卡', async () => {
  const { db } = createV77TestDb();
  const { agentRunRepository, createSqliteToolIntentStore } = loadWithExpoMocks(
    'src/database/repositories/agentRunRepository.ts',
  );
  const now = '2026-11-22T10:00:00.000Z';

  db.db.prepare(`INSERT INTO ai_threads (id, space, contextType, title, titleStatus, createdAt, updatedAt) VALUES ('th_1', 'normal', 'normal', 'T', 'custom', ?, ?)`).run(now, now);
  db.db.prepare(`INSERT INTO ai_messages (id, threadId, role, status, content, createdAt, updatedAt) VALUES ('msg_1', 'th_1', 'assistant', 'completed', 'done', ?, ?)`).run(now, now);

  const run = await agentRunRepository.createRun(db, {
    id: 'run_1',
    schemaVersion: 1,
    space: 'normal',
    threadId: 'th_1',
    messageId: 'msg_1',
    profileId: 'long_chat',
    contextMode: 'agent_work',
    status: 'running',
    taintLevel: 0,
    steps: [{
      id: 'st_1',
      index: 0,
      kind: 'tool_call',
      status: 'completed',
      title: 'Web search',
      toolName: 'web_search',
      argsRaw: '{"query":"secret query"}',
      resultRaw: 'raw secret body',
      detail: 'secret detail',
      startedAt: now,
      completedAt: now,
    }],
    citations: [{ id: 'c1', sourceType: 'web', title: 'Site', url: 'https://example.com' }],
    artifacts: [{ id: 'art_1', kind: 'document', title: 'doc.md' }],
    pendingApproval: null,
    usage: { promptTokens: 100, completionTokens: 50, totalTokens: 150, stepsCount: 1 },
    createdAt: now,
    updatedAt: now,
  });
  assert.equal(run.status, 'running');

  // CAS 原子更新：期望 running 成功，二次期望 running 被拒绝
  const casOk = await agentRunRepository.updateRunSnapshot(
    db,
    { ...run, status: 'completed', completedAt: now },
    'running',
  );
  assert.equal(casOk, true);
  const casStale = await agentRunRepository.updateRunSnapshot(
    db,
    { ...run, status: 'aborted' },
    'running',
  );
  assert.equal(casStale, false);

  // Write-Ahead Intent Store
  const intentStore = createSqliteToolIntentStore(db);
  await intentStore.writeIntent({
    runId: 'run_1',
    callId: 'call_1',
    toolId: 'doc_apply_patch',
    argsHash: 'hash_abc',
    phase: 'intent',
    updatedAt: now,
  });
  await intentStore.writeIntent({
    runId: 'run_1',
    callId: 'call_2',
    toolId: 'doc_replace',
    argsHash: 'hash_def',
    phase: 'intent',
    updatedAt: now,
  });
  assert.equal((await intentStore.listPendingIntents('run_1')).length, 2);
  await intentStore.markDone('run_1', 'call_1', 'digest_ok');
  await intentStore.markUnknown('run_1', 'call_2');
  const pending = await intentStore.listPendingIntents('run_1');
  assert.equal(pending.length, 1);
  assert.equal(pending[0].callId, 'call_2');
  assert.equal(pending[0].phase, 'unknown');

  // L2 状态卡 upsert 与版本自增
  const c1 = await agentRunRepository.upsertStateCard(db, {
    threadId: 'th_1',
    branchRouteHash: 'root',
    lineageVersion: 1,
    kind: 'work',
    stateJson: '{"step":1}',
    sourceMessageVersionHash: 'mvh_1',
    tokenEstimate: 120,
  });
  const c2 = await agentRunRepository.upsertStateCard(db, {
    threadId: 'th_1',
    branchRouteHash: 'root',
    lineageVersion: 1,
    kind: 'work',
    stateJson: '{"step":2}',
    sourceMessageVersionHash: 'mvh_2',
    tokenEstimate: 140,
  });
  assert.equal(c1.version, 1);
  assert.equal(c2.version, 2);
  db.db.close();
});

test('DB-03: agentPluginConfigRepository T-06 密钥防火墙拦截敏感键与前缀并隔离过期授权', async () => {
  const { db } = createV77TestDb();
  const { agentPluginConfigRepository } = loadWithExpoMocks(
    'src/database/repositories/agentPluginConfigRepository.ts',
  );

  const schemaWithSecret = z.object({
    providerName: z.string(),
    customHeaderKey: z.string().meta({ secret: true }).optional(),
  });

  await assert.rejects(
    () =>
      agentPluginConfigRepository.savePluginConfig(db, {
        pluginId: 'p1',
        settings: { providerName: 'tavily', customHeaderKey: 'tvly-secret' },
        settingsSchema: schemaWithSecret,
      }),
    /SecureStore/,
  );

  await assert.rejects(
    () =>
      agentPluginConfigRepository.savePluginConfig(db, {
        pluginId: 'p1',
        settings: { nested: { apiKey: 'sk-123' } },
      }),
    /SecureStore/,
  );

  await assert.rejects(
    () =>
      agentPluginConfigRepository.savePluginConfig(db, {
        pluginId: 'p1',
        settings: { ref: 'pixory.agent.secret.normal.web-search.apiKey' },
      }),
    /受保护密钥前缀/,
  );

  await assert.rejects(
    () =>
      agentPluginConfigRepository.upsertMcpServer(db, {
        id: 'mcp_1',
        name: 'Bad',
        url: 'https://user:pass@mcp.example.com/sse',
      }),
    /嵌入账号密码/,
  );

  const saved = await agentPluginConfigRepository.savePluginConfig(db, {
    pluginId: 'p1',
    settings: { maxTokens: 600, engine: 'deepseek' },
  });
  assert.equal(saved.settings.maxTokens, 600);

  await agentPluginConfigRepository.grantTool(db, {
    pluginId: 'p1',
    toolId: 'web_search',
    scope: 'expiring',
    expiresAt: '2026-01-01T00:00:00.000Z',
  });
  await agentPluginConfigRepository.grantTool(db, {
    pluginId: 'p1',
    toolId: 'web_fetch',
    scope: 'session',
  });
  const active = await agentPluginConfigRepository.listActiveGrants(db, '2026-11-22T00:00:00.000Z');
  assert.deepEqual(active.map((g) => g.toolId), ['web_fetch']);
  db.db.close();
});

test('DB-04 & DB-05: 级联清空/删除零孤儿；跨空间移动校验状态、迁移状态卡、脱敏 run 骨架且零残留', async () => {
  const { db: srcDb } = createV77TestDb();
  const { db: dstDb } = createV77TestDb();
  const { agentRunRepository } = loadWithExpoMocks('src/database/repositories/agentRunRepository.ts');
  const { aiThreadRepository } = loadWithExpoMocks('src/database/repositories/aiThreadRepository.ts');
  const { assertAiThreadSpaceMoveAllowed } = loadWithExpoMocks('src/ai/aiThreadSpaceMovePolicy.ts');
  const now = '2026-11-22T10:00:00.000Z';

  // 运行中或待审批任务阻止跨空间移动
  assert.throws(
    () => assertAiThreadSpaceMoveAllowed({
      thread: { id: 'th_1', contextType: 'normal', sessionApiKeyRef: null },
      messages: [],
      agentRuns: [{ status: 'waiting_approval' }],
    }),
    /运行中或等待审批/,
  );

  srcDb.db.prepare(`INSERT INTO ai_threads (id, space, contextType, title, titleStatus, createdAt, updatedAt) VALUES ('th_m', 'normal', 'normal', 'Move', 'custom', ?, ?)`).run(now, now);
  srcDb.db.prepare(`INSERT INTO ai_messages (id, threadId, role, status, content, createdAt, updatedAt) VALUES ('msg_m', 'th_m', 'assistant', 'completed', 'Answer', ?, ?)`).run(now, now);

  await agentRunRepository.createRun(srcDb, {
    id: 'run_m',
    schemaVersion: 1,
    space: 'normal',
    threadId: 'th_m',
    messageId: 'msg_m',
    profileId: 'long_chat',
    contextMode: 'agent_work',
    status: 'completed',
    taintLevel: 1,
    steps: [{
      id: 's1',
      index: 0,
      kind: 'tool_call',
      status: 'completed',
      title: '读取外部网页',
      toolName: 'web_fetch',
      argsRaw: '{"url":"https://secret-internal.example"}',
      resultRaw: 'Sensitive web content',
      detail: 'Sensitive detail',
      startedAt: now,
      completedAt: now,
    }],
    citations: [{ id: 'c1', sourceType: 'web', title: 'Ref', url: 'https://example.com' }],
    artifacts: [{ id: 'a1', kind: 'document', title: 'Draft' }],
    usage: { promptTokens: 20, completionTokens: 10, totalTokens: 30, stepsCount: 1 },
    createdAt: now,
    updatedAt: now,
    completedAt: now,
  });
  await agentRunRepository.upsertStateCard(srcDb, {
    threadId: 'th_m',
    branchRouteHash: 'root',
    lineageVersion: 0,
    kind: 'work',
    stateJson: '{"checklist":["step1"]}',
    sourceMessageVersionHash: 'hash1',
    tokenEstimate: 30,
  });

  const exported = await aiThreadRepository.exportThread(srcDb, 'th_m');
  assert.equal(exported.agentRuns.length, 1);
  assert.equal(exported.agentStateCards.length, 1);

  await aiThreadRepository.importThread(dstDb, exported, 'personal');
  await aiThreadRepository.deleteThreads(srcDb, ['th_m']);

  // 源空间零残留
  assert.equal(srcDb.db.prepare('SELECT COUNT(*) AS c FROM ai_agent_runs').get().c, 0);
  assert.equal(srcDb.db.prepare('SELECT COUNT(*) AS c FROM ai_thread_state_cards').get().c, 0);

  // 目标空间状态卡保留，run 仅保留步骤骨架且抹除工具原始负载与 citations
  const movedRun = await agentRunRepository.getRunById(dstDb, 'run_m');
  assert.equal(movedRun.space, 'personal');
  assert.deepEqual(movedRun.citations, []);
  assert.deepEqual(movedRun.artifacts, []);
  assert.equal(movedRun.steps[0].title, '读取外部网页');
  assert.equal(movedRun.steps[0].argsRaw, undefined);
  assert.equal(movedRun.steps[0].resultRaw, undefined);
  assert.equal(movedRun.steps[0].detail, undefined);
  assert.equal((await agentRunRepository.listStateCardsForThread(dstDb, 'th_m')).length, 1);

  // clearThreadMessages 在保留线程行的同时必须显式清除 state cards 与 runs
  await aiThreadRepository.clearThreadMessages(dstDb, 'th_m');
  assert.equal(dstDb.db.prepare('SELECT COUNT(*) AS c FROM ai_threads WHERE id = ?').get('th_m').c, 1);
  assert.equal(dstDb.db.prepare('SELECT COUNT(*) AS c FROM ai_agent_runs').get().c, 0);
  assert.equal(dstDb.db.prepare('SELECT COUNT(*) AS c FROM ai_thread_state_cards').get().c, 0);

  srcDb.db.close();
  dstDb.db.close();
});

test('DB-06: managedBackupService 合并恢复 V77 表并重映射碰撞 ID，同时拒绝含 pixory.agent.secret. 的行', async () => {
  const { db: src } = createV77TestDb();
  const { db: dst } = createV77TestDb();
  const backupService = loadWithExpoMocks('src/services/managedBackupService.ts');
  const now = '2026-11-22T10:00:00.000Z';

  // 在源库和目标库构造碰撞的 threadId / messageId / runId / generationId
  src.db.prepare(`INSERT INTO ai_threads (id, space, contextType, title, titleStatus, createdAt, updatedAt) VALUES ('th_dup', 'normal', 'normal', 'Backup Thread', 'custom', ?, ?)`).run(now, now);
  src.db.prepare(`INSERT INTO ai_messages (id, threadId, role, status, content, createdAt, updatedAt) VALUES ('msg_dup', 'th_dup', 'assistant', 'completed', 'Backup Msg', ?, ?)`).run(now, now);
  src.db.prepare(`INSERT INTO ai_generation_jobs (id, generationId, threadId, space, userMessageId, assistantMessageId, status, createdAt, updatedAt) VALUES ('job_dup', 'gen_dup', 'th_dup', 'normal', 'u', 'msg_dup', 'completed', ?, ?)`).run(now, now);
  src.db.prepare(`INSERT INTO ai_agent_runs (id, space, messageId, threadId, generationId, profileId, schemaVersion, status, taintLevel, stepsJson, citationsJson, artifactsJson, usageJson, createdAt, updatedAt) VALUES ('run_dup', 'normal', 'msg_dup', 'th_dup', 'gen_dup', 'long_chat', 1, 'completed', 0, '[]', '[]', '[]', '{}', ?, ?)`).run(now, now);
  src.db.prepare(`INSERT INTO ai_agent_tool_intents (runId, callId, toolId, argsHash, phase, resultDigest, updatedAt) VALUES ('run_dup', 'call_1', 'doc_patch', 'h1', 'done', 'd1', ?)`).run(now);
  src.db.prepare(`INSERT INTO ai_thread_state_cards (id, threadId, branchRouteHash, lineageVersion, kind, stateJson, sourceMessageVersionHash, tokenEstimate, version, updatedAt) VALUES ('card_dup', 'th_dup', 'root', 1, 'work', '{"k":1}', 'sv1', 20, 1, ?)`).run(now);

  dst.db.prepare(`INSERT INTO ai_threads (id, space, contextType, title, titleStatus, createdAt, updatedAt) VALUES ('th_dup', 'normal', 'normal', 'Existing Thread', 'custom', ?, ?)`).run(now, now);
  dst.db.prepare(`INSERT INTO ai_messages (id, threadId, role, status, content, createdAt, updatedAt) VALUES ('msg_dup', 'th_dup', 'assistant', 'completed', 'Existing Msg', ?, ?)`).run(now, now);
  dst.db.prepare(`INSERT INTO ai_generation_jobs (id, generationId, threadId, space, userMessageId, assistantMessageId, status, createdAt, updatedAt) VALUES ('job_dup', 'gen_dup', 'th_dup', 'normal', 'u', 'msg_dup', 'completed', ?, ?)`).run(now, now);
  dst.db.prepare(`INSERT INTO ai_agent_runs (id, space, messageId, threadId, generationId, profileId, schemaVersion, status, taintLevel, stepsJson, citationsJson, artifactsJson, usageJson, createdAt, updatedAt) VALUES ('run_dup', 'normal', 'msg_dup', 'th_dup', 'gen_dup', 'long_chat', 1, 'completed', 0, '[]', '[]', '[]', '{}', ?, ?)`).run(now, now);
  dst.db.prepare(`INSERT INTO ai_thread_state_cards (id, threadId, branchRouteHash, lineageVersion, kind, stateJson, sourceMessageVersionHash, tokenEstimate, version, updatedAt) VALUES ('card_dup', 'th_dup', 'root', 1, 'work', '{"k":0}', 'sv0', 10, 1, ?)`).run(now);

  const report = await backupService.mergeManagedDatabaseRecords({
    imageIdMap: new Map(),
    ipIdMap: new Map(),
    sourceDb: src,
    sourceDatabaseSha256: 'sha256_backup_test',
    sourceDatabaseUri: 'file:///backup.sqlite',
    space: 'normal',
    targetDb: dst,
    uriByLogicalId: new Map(),
  });
  assert.ok(report.restoredTables >= 3);

  const runs = dst.db.prepare('SELECT * FROM ai_agent_runs').all();
  assert.equal(runs.length, 2);
  const importedRun = runs.find((r) => r.id !== 'run_dup');
  assert.ok(importedRun);
  assert.notEqual(importedRun.threadId, 'th_dup');
  assert.notEqual(importedRun.messageId, 'msg_dup');
  assert.notEqual(importedRun.generationId, 'gen_dup');

  const intents = dst.db.prepare('SELECT * FROM ai_agent_tool_intents WHERE runId = ?').all(importedRun.id);
  assert.equal(intents.length, 1);

  const cards = dst.db.prepare('SELECT * FROM ai_thread_state_cards WHERE id <> ?').all('card_dup');
  assert.equal(cards.length, 1);
  assert.equal(cards[0].threadId, importedRun.threadId);

  // 含 pixory.agent.secret. 前缀的行必须拒绝恢复
  src.db.prepare(`UPDATE ai_agent_runs SET stepsJson = '[{"detail":"pixory.agent.secret.normal.mcp.token"}]' WHERE id = 'run_dup'`).run();
  await assert.rejects(
    () =>
      backupService.mergeManagedDatabaseRecords({
        imageIdMap: new Map(),
        ipIdMap: new Map(),
        sourceDb: src,
        sourceDatabaseSha256: 'sha256_backup_secret',
        sourceDatabaseUri: 'file:///backup2.sqlite',
        space: 'normal',
        targetDb: dst,
        uriByLogicalId: new Map(),
      }),
    /pixory\.agent\.secret\./,
  );

  src.db.close();
  dst.db.close();
});
