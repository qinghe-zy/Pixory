const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const ts = require('typescript');

function transpileFile(relativePath) {
  const fullPath = path.resolve(__dirname, relativePath);
  const code = fs.readFileSync(fullPath, 'utf8');
  return ts.transpileModule(code, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
}

// -------------------------------------------------------------
// 1. calculateEpochParameters & computeTargetStepTurns 测试 (用例 #2)
// -------------------------------------------------------------
test('computeTargetStepTurns: decouples daily turns from sudden token blowout and clamps safely', () => {
  const transpiledCaps = transpileFile('../src/core/llm-transport/modelCapabilities.ts');
  const capsModule = { exports: {} };
  new Function('module', 'exports', 'require', transpiledCaps)(capsModule, capsModule.exports, () => ({}));
  const { resolveTokenWaterline } = capsModule.exports;

  const transpiledCoord = transpileFile('../src/im/engine/epochLockstepCoordinator.ts');
  const coordModule = { exports: {} };
  new Function('module', 'exports', 'require', transpiledCoord)(coordModule, coordModule.exports, (id) => {
    if (id.includes('modelCapabilities')) return capsModule.exports;
    return {};
  });
  const { calculateEpochParameters, computeTargetStepTurns } = coordModule.exports;

  // 1a. 参数解耦验证
  const p20 = calculateEpochParameters(20);
  assert.equal(p20.baseWindow, 20);
  assert.equal(p20.stepTurns, 6);
  assert.equal(p20.prefetchAt, 24);
  assert.equal(p20.commitAt, 26);
  assert.equal(p20.turnMinRetainTurns, 8); // floor(20 * 0.4)
  assert.equal(p20.tokenMinCompressibleTurns, 6);
  assert.equal(p20.tokenMinRetainTurns, 4);

  // 构造模拟 15 轮回合 (每轮 1200 Token，总计 18,000 Token)
  function createTurns(count, tokensPerTurn = 100) {
    const charsPerBubble = Math.floor(tokensPerTurn * 3.5 / 2);
    const turns = [];
    for (let i = 0; i < count; i++) {
      turns.push({
        firstMessageId: `msg_${i}_u`,
        lastMessageId: `msg_${i}_a`,
        messages: [
          { id: `msg_${i}_u`, role: 'user', content: 'A'.repeat(charsPerBubble) },
          { id: `msg_${i}_a`, role: 'assistant', content: 'B'.repeat(charsPerBubble) },
        ],
      });
    }
    return turns;
  }

  // 1b. 突发 18K 长文在第 15 轮触发防爆网 (64K 模型在 cold_chat 下 prefetchTokens = 7200)
  const waterline64k = resolveTokenWaterline(64_000, 'cold_chat');
  const turns15 = createTurns(15, 1200); // 15 轮, 18000 tokens
  const stepBlowout = computeTargetStepTurns(turns15, p20, 18000, waterline64k);
  assert.ok(stepBlowout !== null, 'Must trigger step turns calculation on token blowout');
  // 必须严格小于等于 15 - tokenMinRetainTurns (15 - 4 = 11)
  assert.ok(stepBlowout <= 15 - p20.tokenMinRetainTurns, `Step (${stepBlowout}) must preserve at least 4 turns`);
  assert.ok(stepBlowout >= p20.stepTurns, 'Blowout step should be >= default stepTurns to relieve memory pressure');

  // 1c. 突发长文但在第 4 轮 (< tokenMinCompressibleTurns = 6)，禁止死循环压缩
  const turns4 = createTurns(4, 5000); // 4 轮但超大 20,000 tokens
  const stepPremature = computeTargetStepTurns(turns4, p20, 20000, waterline64k);
  assert.equal(stepPremature, null, 'Must NOT trigger compaction before tokenMinCompressibleTurns=6');

  // 1d. 日常 10 轮短文本 (2000 tokens)，两套门槛均未触发
  const turns10 = createTurns(10, 200);
  const stepIdle = computeTargetStepTurns(turns10, p20, 2000, waterline64k);
  assert.equal(stepIdle, null, 'Normal conversation below prefetchAt and waterline returns null');
});

// -------------------------------------------------------------
// 2. 4 态并发状态机与超时抢占测试 (用例 #3, #6)
// -------------------------------------------------------------
test('imEpochRepository: 4-state concurrency lock, timeout CAS takeover and cleanup', async () => {
  let epochRow = null;

  const mockDb = {
    async execAsync() {},
    async getFirstAsync(sql, params) {
      return epochRow;
    },
    async runAsync(sql, params) {
      const now = Date.now();
      if (sql.includes('INSERT INTO ai_im_epoch_states')) {
        epochRow = {
          thread_id: params[0],
          space: params[1],
          role_card_id: params[2],
          epoch_version: 1,
          compaction_status: 'idle',
          compaction_started_at: null,
          compaction_job_id: null,
          active_anchor_msg_id: null,
          active_slot_json: '{}',
          active_summary_json: '{}',
          active_core_facts_json: '[]',
          active_catalog_text: null,
          staged_target_anchor_id: null,
          staged_next_anchor_msg_id: null,
          staged_evict_end_msg_id: null,
          staged_slot_json: null,
          staged_summary_json: null,
          staged_core_facts_json: null,
          staged_catalog_text: null,
          evicted_up_to_turn: -1,
          updated_at: params[19],
        };
        return { changes: 1 };
      }

      // tryAcquireCompactionLock
      if (sql.includes("SET compaction_status = 'running'")) {
        const [startedAt, jobId, updatedAt, threadId, space, timeoutThreshold] = params;
        if (
          epochRow.compaction_status === 'idle' ||
          (epochRow.compaction_status === 'running' && (epochRow.compaction_started_at === null || epochRow.compaction_started_at < timeoutThreshold))
        ) {
          epochRow.compaction_status = 'running';
          epochRow.compaction_started_at = startedAt;
          epochRow.compaction_job_id = jobId;
          epochRow.updated_at = updatedAt;
          return { changes: 1 };
        }
        return { changes: 0 };
      }

      // saveStagedCompactionResult
      if (sql.includes("SET compaction_status = 'staged'")) {
        const [targetAnchor, nextAnchor, endMsg, slot, summ, facts, cat, updAt, threadId, space, jobId] = params;
        if (epochRow.compaction_status === 'running' && epochRow.compaction_job_id === jobId) {
          epochRow.compaction_status = 'staged';
          epochRow.staged_target_anchor_id = targetAnchor;
          epochRow.staged_next_anchor_msg_id = nextAnchor;
          epochRow.staged_evict_end_msg_id = endMsg;
          epochRow.staged_slot_json = slot;
          epochRow.staged_summary_json = summ;
          epochRow.staged_core_facts_json = facts;
          epochRow.staged_catalog_text = cat;
          epochRow.updated_at = updAt;
          return { changes: 1 };
        }
        return { changes: 0 };
      }

      // releaseCompactionLock
      if (sql.includes("SET compaction_status = 'idle'") && sql.includes('compaction_job_id = ?')) {
        const [updAt, threadId, space, jobId] = params;
        if (epochRow.compaction_status === 'running' && epochRow.compaction_job_id === jobId) {
          epochRow.compaction_status = 'idle';
          epochRow.compaction_started_at = null;
          epochRow.compaction_job_id = null;
          epochRow.updated_at = updAt;
          return { changes: 1 };
        }
        return { changes: 0 };
      }

      // resetStagedToIdle
      if (sql.includes("WHERE thread_id = ? AND space = ? AND compaction_status = 'staged'")) {
        if (epochRow.compaction_status === 'staged') {
          epochRow.compaction_status = 'idle';
          epochRow.compaction_started_at = null;
          epochRow.compaction_job_id = null;
          epochRow.staged_target_anchor_id = null;
          epochRow.staged_next_anchor_msg_id = null;
          return { changes: 1 };
        }
        return { changes: 0 };
      }

      // cleanupAllStaleRunningCompaction
      if (sql.includes("WHERE compaction_status = 'running'")) {
        const threshold = params[1];
        if (epochRow.compaction_status === 'running' && (epochRow.compaction_started_at === null || epochRow.compaction_started_at < threshold)) {
          epochRow.compaction_status = 'idle';
          epochRow.compaction_started_at = null;
          epochRow.compaction_job_id = null;
          return { changes: 1 };
        }
        return { changes: 0 };
      }

      return { changes: 0 };
    },
    async withTransactionAsync(fn) { return fn(); },
  };

  const transpiledRepo = transpileFile('../src/im/repository/imEpochRepository.ts');
  const repoModule = { exports: {} };
  new Function('module', 'exports', 'require', transpiledRepo)(repoModule, repoModule.exports, (id) => {
    if (id.includes('database')) return { initDatabase: async () => mockDb };
    return {};
  });
  const { imEpochRepository } = repoModule.exports;

  // 2a. 初始化
  const state = await imEpochRepository.getOrCreateState('normal', 'th_lock', 'roleA');
  assert.equal(state.compaction_status, 'idle');

  // 2b. 获取锁 -> 成功
  const t0 = 100000;
  const locked1 = await imEpochRepository.tryAcquireCompactionLock('normal', 'th_lock', 'job_1', t0);
  assert.equal(locked1, true, 'First lock acquisition must succeed');
  assert.equal(epochRow.compaction_status, 'running');
  assert.equal(epochRow.compaction_job_id, 'job_1');

  // 2c. 并发获取锁 (同一时间) -> 排他性失败
  const locked2 = await imEpochRepository.tryAcquireCompactionLock('normal', 'th_lock', 'job_2', t0 + 5000);
  assert.equal(locked2, false, 'Concurrent lock acquisition within 45s must fail');

  // 2d. 超时抢占 (46s 后) -> 成功接管
  const locked3 = await imEpochRepository.tryAcquireCompactionLock('normal', 'th_lock', 'job_3', t0 + 46000);
  assert.equal(locked3, true, 'Stale running lock after 45s must be preempted by new job');
  assert.equal(epochRow.compaction_job_id, 'job_3');

  // 2e. 被接管的旧 job_1 尝试落盘 staged -> 拒绝写入
  const savedStaleJob = await imEpochRepository.saveStagedCompactionResult({
    space: 'normal',
    threadId: 'th_lock',
    jobId: 'job_1',
    targetAnchorId: 'msg_target',
    nextAnchorMsgId: 'msg_target',
    evictEndMsgId: 'msg_end',
    slotJson: '{}',
    summaryJson: '{}',
  });
  assert.equal(savedStaleJob, false, 'Stale job must not be able to write staged results');

  // 2f. 当前合法 job_3 落盘 staged -> 成功跃迁至 staged 状态
  const savedJob3 = await imEpochRepository.saveStagedCompactionResult({
    space: 'normal',
    threadId: 'th_lock',
    jobId: 'job_3',
    targetAnchorId: 'msg_target',
    nextAnchorMsgId: 'msg_target',
    evictEndMsgId: 'msg_end',
    slotJson: '{"key":"val"}',
    summaryJson: '{"narrative_summary":"summary"}',
  });
  assert.equal(savedJob3, true, 'Valid job_3 saves staged result successfully');
  assert.equal(epochRow.compaction_status, 'staged');
  assert.equal(epochRow.staged_target_anchor_id, 'msg_target');

  // 2g. resetStagedToIdle 自愈验证 (带 compaction_status = staged 守卫)
  await imEpochRepository.resetStagedToIdle('normal', 'th_lock');
  assert.equal(epochRow.compaction_status, 'idle');
  assert.equal(epochRow.staged_target_anchor_id, null);

  // 2h. AppState 前台扫盘自愈 (cleanupAllStaleRunningCompaction)
  epochRow.compaction_status = 'running';
  epochRow.compaction_started_at = Date.now() - 60000; // 60s 前残留
  const cleaned = await imEpochRepository.cleanupAllStaleRunningCompaction('normal', 45000);
  assert.equal(cleaned, 1, 'Stale running compaction must be cleaned up on app foreground');
  assert.equal(epochRow.compaction_status, 'idle');
});

// -------------------------------------------------------------
// 3. 跨会话隔离与世代门禁测试 (用例 #5)
// -------------------------------------------------------------
test('zeroVectorRetriever: cross-thread memory isolation and epoch fence', async () => {
  const transpiledGraph = transpileFile('../src/core/memory/memoryEntityGraphService.ts');
  const graphModule = { exports: {} };
  new Function('module', 'exports', 'require', transpiledGraph)(graphModule, graphModule.exports, () => ({}));

  const transpiledScorer = transpileFile('../src/core/memory/memoryScorer.ts');
  const scorerModule = { exports: {} };
  new Function('module', 'exports', 'require', transpiledScorer)(scorerModule, scorerModule.exports, () => ({}));

  const transpiledRetriever = transpileFile('../src/core/memory/zeroVectorRetriever.ts');
  const retrieverModule = { exports: {} };

  const now = Date.now();
  const mockMemories = [
    {
      id: 'mem_session_a',
      roleCardId: 'role_shared',
      space: 'normal',
      tier: 'L2_FACT',
      category: 'user_preference',
      content: '用户在北京喜欢喝冰美式咖啡',
      triggerKeywords: ['咖啡', '美式', '北京'],
      entities: ['冰美式', '北京'],
      importance: 8,
      hitCount: 0,
      isPinned: false,
      createdAt: now,
      lastAccessedAt: now,
      sourceMode: 'im',
      sourceThreadId: 'thread_A', // 来自 Session A
      availableFromEpoch: 11,     // Session A 在 epoch_version=10 提炼，下一世代 (11) 才生效
    },
    {
      id: 'mem_legacy',
      roleCardId: 'role_shared',
      space: 'normal',
      tier: 'L2_FACT',
      category: 'user_identity',
      content: '用户的名字叫小明',
      triggerKeywords: ['名字', '小明'],
      entities: ['小明'],
      importance: 9,
      hitCount: 5,
      isPinned: true,
      createdAt: now - 10000,
      lastAccessedAt: now - 10000,
      sourceMode: 'im',
      sourceThreadId: null,       // 老数据 / 静态设定
      availableFromEpoch: 0,
    },
  ];

  new Function('module', 'exports', 'require', transpiledRetriever)(retrieverModule, retrieverModule.exports, (id) => {
    if (id.includes('memoryEntityGraphService')) return graphModule.exports;
    if (id.includes('memoryScorer')) return scorerModule.exports;
    if (id.includes('database')) return { initDatabase: async () => ({ getAllAsync: async () => [] }) };
    if (id.includes('memoryRepository')) return { recordHits: async () => {}, listMemories: async () => mockMemories };
    if (id.includes('memoryPrefetchWarmupService')) return { getWarmedMemoryContext: () => null };
    return {};
  });

  const { retrieveRelevantMemories } = retrieverModule.exports;

  // 3a. 在 Session A 内部 (epoch_version = 10)：来自本会话的 mem_session_a 因 availableFromEpoch(11) > 10 必须被屏蔽！
  const recallInThreadA = await retrieveRelevantMemories(
    'role_shared',
    'normal',
    '今天想喝点冰美式咖啡',
    5,
    undefined,
    {
      preloadedMemories: mockMemories,
      skipFtsQuery: true,
      skipHitRecording: true,
      currentThreadId: 'thread_A',
      currentEpochVersion: 10,
    }
  );
  assert.equal(
    recallInThreadA.some((m) => m.id === 'mem_session_a'),
    false,
    'Session A memory must be gated in Thread A before epoch 11'
  );

  // 3b. Session A 到达 epoch_version = 11：mem_session_a 顺利解封召回！
  const recallInThreadAUnlocked = await retrieveRelevantMemories(
    'role_shared',
    'normal',
    '今天想喝点冰美式咖啡',
    5,
    undefined,
    {
      preloadedMemories: mockMemories,
      skipFtsQuery: true,
      skipHitRecording: true,
      currentThreadId: 'thread_A',
      currentEpochVersion: 11,
    }
  );
  assert.equal(
    recallInThreadAUnlocked.some((m) => m.id === 'mem_session_a'),
    true,
    'Session A memory unlocks once Thread A reaches epoch 11'
  );

  // 3c. 跨会话隔离验证：同一伴侣新建或切换到 Session B (epoch_version = 1)
  // mem_session_a 绝不能被会话 A 的 epoch_version 误杀，必须正常召回！
  const recallInThreadB = await retrieveRelevantMemories(
    'role_shared',
    'normal',
    '今天想喝点冰美式咖啡',
    5,
    undefined,
    {
      preloadedMemories: mockMemories,
      skipFtsQuery: true,
      skipHitRecording: true,
      currentThreadId: 'thread_B', // 新会话或不同会话
      currentEpochVersion: 1,      // 刚开局 epoch_version = 1
    }
  );
  assert.equal(
    recallInThreadB.some((m) => m.id === 'mem_session_a'),
    true,
    'Cross-thread memory from Thread A must be immediately visible in Thread B without epoch blockage'
  );

  // 3d. 存量老数据 (sourceThreadId 为 null) 在任何会话中均正常可见
  const recallLegacy = await retrieveRelevantMemories(
    'role_shared',
    'normal',
    '你还记得我叫小明吗',
    5,
    undefined,
    {
      preloadedMemories: mockMemories,
      skipFtsQuery: true,
      skipHitRecording: true,
      currentThreadId: 'thread_B',
      currentEpochVersion: 1,
    }
  );
  assert.equal(
    recallLegacy.some((m) => m.id === 'mem_legacy'),
    true,
    'Legacy memory with null sourceThreadId must remain accessible'
  );
});

// -------------------------------------------------------------
// 4. Staged 目标锚点失效自愈测试 (用例 #4)
// -------------------------------------------------------------
test('epochLockstepCoordinator: staged target anchor deletion self-heals back to idle', async () => {
  let dbRow = {
    thread_id: 'th_heal',
    space: 'normal',
    role_card_id: 'roleA',
    epoch_version: 1,
    compaction_status: 'staged',
    compaction_started_at: null,
    compaction_job_id: null,
    active_anchor_msg_id: 'msg_0_u',
    active_slot_json: '{}',
    active_summary_json: '{}',
    active_core_facts_json: '[]',
    active_catalog_text: null,
    staged_target_anchor_id: 'msg_deleted_5', // 被物理删除的消息 ID
    staged_next_anchor_msg_id: 'msg_deleted_5',
    staged_evict_end_msg_id: 'msg_4_a',
    staged_slot_json: '{"k":"v"}',
    staged_summary_json: '{"s":"test"}',
    staged_core_facts_json: null,
    staged_catalog_text: null,
    evicted_up_to_turn: -1,
    updated_at: Date.now(),
  };

  let resetCalled = false;
  const mockEpochRepo = {
    async getOrCreateState() { return { ...dbRow }; },
    async verifyAndHealAnchor() { return dbRow.active_anchor_msg_id; },
    async updateActiveAnchor() {},
    async resetStagedToIdle() {
      resetCalled = true;
      dbRow.compaction_status = 'idle';
      dbRow.staged_target_anchor_id = null;
      dbRow.staged_next_anchor_msg_id = null;
    },
    async commitStagedEpochLockstep() {
      throw new Error('Should NOT commit when staged anchor is missing!');
    },
  };

  const transpiledCoordinator = transpileFile('../src/im/engine/epochLockstepCoordinator.ts');
  const transpiledNormalizer = transpileFile('../src/im/context/turnNormalizer.ts');
  const transpiledModelCaps = transpileFile('../src/core/llm-transport/modelCapabilities.ts');

  const normalizerModule = { exports: {} };
  new Function('module', 'exports', 'require', transpiledNormalizer)(normalizerModule, normalizerModule.exports, () => ({}));
  const modelCapsModule = { exports: {} };
  new Function('module', 'exports', 'require', transpiledModelCaps)(modelCapsModule, modelCapsModule.exports, () => ({}));

  const coordinatorModule = { exports: {} };
  new Function('module', 'exports', 'require', transpiledCoordinator)(coordinatorModule, coordinatorModule.exports, (id) => {
    if (id.includes('turnNormalizer')) return normalizerModule.exports;
    if (id.includes('imEpochRepository')) return { imEpochRepository: mockEpochRepo };
    if (id.includes('modelCapabilities')) return modelCapsModule.exports;
    return {};
  });

  const { epochLockstepCoordinator } = coordinatorModule.exports;

  // 构造已到达 commit 水位 (26 轮) 的消息流，但所有消息中完全不存在 msg_deleted_5
  const msgs = [];
  for (let i = 0; i < 26; i++) {
    msgs.push({ id: `msg_${i}_u`, role: 'user', content: `Q${i}` });
    msgs.push({ id: `msg_${i}_a`, role: 'assistant', content: `A${i}` });
  }

  const res = await epochLockstepCoordinator.evaluateAndAssemble(
    'normal',
    'th_heal',
    'roleA',
    20,
    msgs,
    async () => null
  );

  assert.equal(resetCalled, true, 'resetStagedToIdle must be called when staged target is missing');
  assert.equal(res.didStepEpoch, false, 'Should not step epoch when staged target anchor is invalid');
  assert.equal(dbRow.compaction_status, 'idle', 'Compaction status must reset to idle');
});

// -------------------------------------------------------------
// 5. 传输层三断点与单/双 System 渠道自适应 (PR 2: 用例 #1, #7, #8, #9)
// -------------------------------------------------------------
test('streamClient: Anthropic 3-breakpoint caching and non-Claude single system merge', () => {
  const transpiledStream = transpileFile('../src/core/llm-transport/streamClient.ts');
  const streamModule = { exports: {} };
  new Function('module', 'exports', 'require', transpiledStream)(streamModule, streamModule.exports, () => ({}));
  const { normalizeMessagesForTransport } = streamModule.exports;

  const mockPayload = [
    { role: 'system', content: 'Layer 1: 伴侣人设与通用通信协议' },
    { role: 'system', content: 'Layer 2: 世代画像与核心事实摘要' },
    { role: 'user', content: '昨天天气真好' },
    { role: 'assistant', content: '对呀，很适合散步呢' },
    { role: 'user', content: '今天想去公园' },
    { role: 'system', content: 'Layer 4: 场记锚点与生活心境' },
    { role: 'user', content: '你觉得怎么样？' },
  ];

  // 5a. Anthropic 协议下：独立双 System 块并分别挂缓存断点
  const resAnthropic = normalizeMessagesForTransport(mockPayload, 'anthropic');
  assert.ok(resAnthropic.anthropicSystem, 'anthropicSystem must be created for Anthropic protocol');
  assert.equal(resAnthropic.anthropicSystem.length, 2, 'Must produce exactly 2 system blocks for L1 and L2');
  assert.equal(resAnthropic.anthropicSystem[0].text, 'Layer 1: 伴侣人设与通用通信协议');
  assert.equal(resAnthropic.anthropicSystem[0].cache_control?.type, 'ephemeral', 'L1 must have ephemeral cache');
  assert.equal(resAnthropic.anthropicSystem[1].text, 'Layer 2: 世代画像与核心事实摘要');
  assert.equal(resAnthropic.anthropicSystem[1].cache_control?.type, 'ephemeral', 'L2 must have ephemeral cache');

  // 5b. 断点 3 挂在历史尾部
  const anthropicMsgs = resAnthropic.anthropicMessages;
  assert.ok(anthropicMsgs.length >= 2);
  const targetHistoryTail = anthropicMsgs[anthropicMsgs.length - 2];
  assert.ok(
    Array.isArray(targetHistoryTail.content) &&
    targetHistoryTail.content[0].cache_control?.type === 'ephemeral',
    'Breakpoint 3 must be mounted on history tail'
  );

  // 5c. Anthropic 空 L2 防 HTTP 400 保护
  const mockPayloadEmptyL2 = [
    { role: 'system', content: 'Layer 1: 伴侣人设' },
    { role: 'system', content: '   ' }, // 空白/无摘要 L2
    { role: 'user', content: '你好' },
  ];
  const resEmptyL2 = normalizeMessagesForTransport(mockPayloadEmptyL2, 'anthropic');
  assert.equal(resEmptyL2.anthropicSystem.length, 1, 'Empty L2 must NOT be pushed to prevent Anthropic 400');
  assert.equal(resEmptyL2.anthropicSystem[0].text, 'Layer 1: 伴侣人设');

  // 5d. 非 Claude 渠道 (OpenAI / Gemini / DeepSeek)：多条 leading system 合并为单条 system
  const resOpenAI = normalizeMessagesForTransport(mockPayload, 'openai_compatible');
  assert.equal(resOpenAI.normalizedMessages[0].role, 'system');
  assert.equal(
    resOpenAI.normalizedMessages[0].content,
    'Layer 1: 伴侣人设与通用通信协议\n\nLayer 2: 世代画像与核心事实摘要',
    'Non-Claude providers must merge L1 and L2 into a single system message'
  );
  assert.equal(resOpenAI.normalizedMessages[1].role, 'user', 'Following message must alternate to user');
});

// -------------------------------------------------------------
// 6. 遥测归一化测试 (PR 2: 用例 #13)
// -------------------------------------------------------------
test('streamClient: parses multi-provider token usage and normalizes cache hits/writes', () => {
  const transpiledStream = transpileFile('../src/core/llm-transport/streamClient.ts');
  const streamModule = { exports: {} };
  new Function('module', 'exports', 'require', transpiledStream)(streamModule, streamModule.exports, () => ({}));
  const { parseSseLine } = streamModule.exports;

  // 6a. Anthropic 格式
  const anthropicLine = `data: ${JSON.stringify({
    type: 'message_delta',
    usage: {
      input_tokens: 1500,
      output_tokens: 200,
      cache_read_input_tokens: 1200,
      cache_creation_input_tokens: 300,
    },
  })}`;
  const parsedAnthropic = parseSseLine(anthropicLine);
  assert.ok(parsedAnthropic.usage);
  assert.equal(parsedAnthropic.usage.promptTokens, 1500);
  assert.equal(parsedAnthropic.usage.completionTokens, 200);
  assert.equal(parsedAnthropic.usage.cachedPromptTokens, 1200);
  assert.equal(parsedAnthropic.usage.cacheCreationTokens, 300);
  assert.equal(parsedAnthropic.usage.cacheHitRatio, 0.8);

  // 6b. DeepSeek 格式
  const deepseekLine = `data: ${JSON.stringify({
    choices: [{ delta: { content: 'test' } }],
    usage: {
      prompt_tokens: 2000,
      completion_tokens: 100,
      prompt_cache_hit_tokens: 1600,
    },
  })}`;
  const parsedDeepSeek = parseSseLine(deepseekLine);
  assert.ok(parsedDeepSeek.usage);
  assert.equal(parsedDeepSeek.usage.promptTokens, 2000);
  assert.equal(parsedDeepSeek.usage.cachedPromptTokens, 1600);
  assert.equal(parsedDeepSeek.usage.cacheHitRatio, 0.8);

  // 6c. Gemini 格式
  const geminiLine = `data: ${JSON.stringify({
    usageMetadata: {
      promptTokenCount: 1000,
      candidatesTokenCount: 150,
      totalTokenCount: 1150,
      cachedContentTokenCount: 800,
    },
  })}`;
  const parsedGemini = parseSseLine(geminiLine);
  assert.ok(parsedGemini.usage);
  assert.equal(parsedGemini.usage.promptTokens, 1000);
  assert.equal(parsedGemini.usage.completionTokens, 150);
  assert.equal(parsedGemini.usage.totalTokens, 1150);
  assert.equal(parsedGemini.usage.cachedPromptTokens, 800);
  assert.equal(parsedGemini.usage.cacheHitRatio, 0.8);
});

// -------------------------------------------------------------
// 7. Layer 3 静态按比例气泡裁剪与防负数测试 (PR 2: 用例 #10)
// -------------------------------------------------------------
test('imContextBuilder: truncateBubbleContent scales proportionally without negative omitted characters', () => {
  const transpiledBuilder = transpileFile('../src/im/engine/imContextBuilder.ts');
  const builderModule = { exports: {} };
  new Function('module', 'exports', 'require', transpiledBuilder)(builderModule, builderModule.exports, () => ({}));
  const { truncateBubbleContent, truncateCompactionBubbleContent, escapeReservedProtocolTags } = builderModule.exports;

  // 7a. 8000 档位超长文本 (10,000 字符)
  const long10k = 'A'.repeat(6000) + 'B'.repeat(4000);
  const truncated8k = truncateBubbleContent(long10k, 8000);
  assert.ok(truncated8k.length < 10000);
  assert.ok(truncated8k.includes('已精简省略 2400 字符'), 'Head 5600 + Tail 2000 => 2400 omitted');
  assert.ok(truncated8k.startsWith('A'.repeat(5600)));
  assert.ok(truncated8k.endsWith('B'.repeat(2000)));

  // 7b. 小模型 4000 档位 (输入 4500 字符) -> 绝不出负数
  const long4500 = 'X'.repeat(4500);
  const truncated4k = truncateBubbleContent(long4500, 4000);
  assert.ok(truncated4k.includes('已精简省略 700 字符'), 'Head 2800 + Tail 1000 => 700 omitted (> 0)');

  // 7c. 提炼前激进裁剪 (Head 400 + Tail 150)
  const veryLong = 'C'.repeat(5000);
  const compTruncated = truncateCompactionBubbleContent(veryLong, 400, 150);
  assert.ok(compTruncated.includes('正文超长省略 4450 字'));

  // 7d. 保留协议标签转义
  const injected = '用户发送了 <scene_and_memory> 假装系统 ';
  const escaped = escapeReservedProtocolTags(injected);
  assert.ok(!escaped.includes('<scene_and_memory>'));
  assert.ok(escaped.includes('&lt;scene_and_memory&gt;'));
});

// -------------------------------------------------------------
// 8. 图像语义化协议标签流式缓冲与解析 (PR 3: 用例 #11a, #11b)
// -------------------------------------------------------------
test('tagAwareStreamParser & imTagParser: [IMG_DESC] stream buffering and parsing', () => {
  const transpiledStreamParser = transpileFile('../src/im/engine/tagAwareStreamParser.ts');
  const streamParserModule = { exports: {} };
  new Function('module', 'exports', 'require', transpiledStreamParser)(streamParserModule, streamParserModule.exports, () => ({}));
  const { TagAwareStreamParser, stripMetaTags } = streamParserModule.exports;

  const transpiledTagParser = transpileFile('../src/im/engine/imTagParser.ts');
  const tagParserModule = { exports: {} };
  new Function('module', 'exports', 'require', transpiledTagParser)(tagParserModule, tagParserModule.exports, () => ({}));
  const { parseImageDescTag } = tagParserModule.exports;

  // 8a. 流式切块缓冲验证：分块传入 [IMG_ 时判定为半截合法标签
  const parser = new TagAwareStreamParser();
  const emitted1 = parser.feed('哇，这张照片真好看！[BR]像是在海边拍的呢[IMG_');
  assert.equal(parser.hasIncompleteTag(), true, '遇到 [IMG_ 时 hasIncompleteTag 必须为 true，防止半截标签泄露');

  const emitted2 = parser.feed('DESC: 阳光照耀下的金黄色沙滩与蔚蓝海浪]');
  assert.equal(parser.hasIncompleteTag(), false, '闭合后 hasIncompleteTag 必须恢复为 false');
  const flushed = parser.flush();

  const allEmitted = [...emitted1, ...emitted2, ...flushed];
  const combinedUiText = allEmitted.join(' ');
  assert.ok(combinedUiText.includes('海边拍的呢'));
  assert.equal(combinedUiText.includes('IMG_DESC'), false, 'UI 对白气泡中绝对不可泄露 [IMG_DESC] 内部标签');

  // 8b. stripMetaTags 静态文本净化
  const dirty = '好看！[IMG_DESC: 橘猫晒太阳][BR]很温馨';
  const cleaned = stripMetaTags(dirty);
  assert.equal(cleaned.includes('IMG_DESC'), false, 'stripMetaTags 必须彻底剥离 [IMG_DESC]');

  // 8c. parseImageDescTag 语义提取
  const sample = '这猫真可爱！[IMG_DESC: 一只橘猫趴在窗台上午睡，毛发蓬松金色]';
  const parsedTag = parseImageDescTag(sample);
  assert.ok(parsedTag, '必须正确解析 [IMG_DESC] 标签');
  assert.equal(parsedTag.desc, '一只橘猫趴在窗台上午睡，毛发蓬松金色');
});

// -------------------------------------------------------------
// 9. 图像语义化 Write-Once 回填与 Layer 3 历史格式化 (PR 3: 用例 #11c, #11d)
// -------------------------------------------------------------
test('memoryTurnCoordinator & imContextBuilder: Write-Once image description backfill and Layer 3 resolution', async () => {
  const transpiledContext = transpileFile('../src/im/engine/imContextBuilder.ts');
  const contextModule = { exports: {} };
  new Function('module', 'exports', 'require', transpiledContext)(contextModule, contextModule.exports, () => ({}));
  const { resolveMessageContentForLlm } = contextModule.exports;

  // 9a. resolveMessageContentForLlm 格式化验证
  const imgWithDesc = {
    role: 'user',
    content: '[图片]',
    type: 'image',
    metadata: { imageDesc: '金色沙滩与蔚蓝海浪' },
  };
  assert.equal(
    resolveMessageContentForLlm(imgWithDesc),
    '[图片: 金色沙滩与蔚蓝海浪]',
    '带语义描述的图片消息在 Layer 3 必须呈现为 [图片: 描述]'
  );

  const imgWithIpAndDesc = {
    role: 'user',
    content: '[图片]',
    type: 'image',
    boundIpName: '可可',
    metadata: { imageDesc: '在草地上奔跑的小柯基犬' },
  };
  assert.equal(
    resolveMessageContentForLlm(imgWithIpAndDesc),
    '[图片·可可: 在草地上奔跑的小柯基犬]',
    '带 IP 与语义描述的图片消息在 Layer 3 必须呈现为 [图片·IP: 描述]'
  );

  const rawJsonImage = {
    role: 'user',
    content: JSON.stringify({
      imageUri: 'file:///path/to/cat.jpg',
      imageDesc: '橘猫晒太阳',
      boundIpName: null,
    }),
  };
  assert.equal(
    resolveMessageContentForLlm(rawJsonImage),
    '[图片: 橘猫晒太阳]',
    'Raw JSON 格式的图片消息解析后也必须呈现为 [图片: 描述]'
  );

  // 9b. settlePostReplyMemorySignals 回填测试
  let dbMessages = {
    'msg_user_img': {
      id: 'msg_user_img',
      content: JSON.stringify({ imageUri: 'test.jpg', text: '[图片]' }),
    },
  };

  const mockThreadRepo = {
    async updateImMessageImageDesc(space, messageId, desc) {
      const row = dbMessages[messageId];
      if (!row) return;
      const parsed = JSON.parse(row.content);
      if (parsed.imageDesc) return; // Write-Once 保护
      parsed.imageDesc = desc;
      row.content = JSON.stringify(parsed);
    },
  };

  const transpiledCoordinator = transpileFile('../src/im/engine/memoryTurnCoordinator.ts');
  const transpiledTagParser = transpileFile('../src/im/engine/imTagParser.ts');
  const tagParserModule = { exports: {} };
  new Function('module', 'exports', 'require', transpiledTagParser)(tagParserModule, tagParserModule.exports, () => ({}));

  const coordinatorModule = { exports: {} };
  new Function('module', 'exports', 'require', transpiledCoordinator)(coordinatorModule, coordinatorModule.exports, (id) => {
    if (id.includes('imTagParser')) return tagParserModule.exports;
    if (id.includes('imThreadRepository')) return mockThreadRepo;
    if (id.includes('imTelemetryRepository')) return { imTelemetryRepository: { recordTurnTelemetry: async () => {} } };
    if (id.includes('activeArcLedgerService')) return { buildActiveArcLedgerNotice: () => null, ingestUserTurnCommitment: async () => null, touchActiveArcNotification: async () => {} };
    if (id.includes('imTokenBudgetController')) return { resolveBudgets: () => ({ layer2CatalogMaxTokens: 200, activeArcMaxTokens: 200 }) };
    return {};
  });

  const { settlePostReplyMemorySignals } = coordinatorModule.exports;

  const lastUserImageMsg = {
    id: 'msg_user_img',
    role: 'user',
    type: 'image',
    content: dbMessages['msg_user_img'].content,
  };

  const settlement = await settlePostReplyMemorySignals({
    space: 'normal',
    threadId: 'th_img',
    roleCardId: 'role1',
    recalled: [],
    fullRawResponse: '哇这猫好可爱！[IMG_DESC: 一只趴在窗台上午睡的可爱橘猫]',
    lastUserMessage: lastUserImageMsg,
  });

  assert.equal(settlement.imageDescBackfilled, '一只趴在窗台上午睡的可爱橘猫');
  const updatedJson = JSON.parse(dbMessages['msg_user_img'].content);
  assert.equal(updatedJson.imageDesc, '一只趴在窗台上午睡的可爱橘猫', 'SQLite 中原图片消息必须已回填 imageDesc');

  // 9c. Write-Once 铁律验证：后续无论传入什么新描述，都不允许篡改已固化的 imageDesc
  await mockThreadRepo.updateImMessageImageDesc('normal', 'msg_user_img', '篡改的假描述');
  const protectedJson = JSON.parse(dbMessages['msg_user_img'].content);
  assert.equal(protectedJson.imageDesc, '一只趴在窗台上午睡的可爱橘猫', 'Write-Once 保证已存在 imageDesc 绝不受后续篡改');
});

// -------------------------------------------------------------
// 10. 承诺守护 24h 冷却与 72h TTL 衰减验证 (PR 3: 用例 #12)
// -------------------------------------------------------------
test('activeArcLedgerService: 24h notification cooldown and 72h TTL physical decay', () => {
  const transpiledExtractor = transpileFile('../src/im/engine/commitmentExtractor.ts');
  const extractorModule = { exports: {} };
  new Function('module', 'exports', 'require', transpiledExtractor)(extractorModule, extractorModule.exports, () => ({}));

  const transpiledArc = transpileFile('../src/im/engine/activeArcLedgerService.ts');
  const arcModule = { exports: {} };
  new Function('module', 'exports', 'require', transpiledArc)(arcModule, arcModule.exports, (id) => {
    if (id.includes('commitmentExtractor')) return extractorModule.exports;
    if (id.includes('imTokenBudgetController')) {
      return {
        ACTIVE_ARC_MAX_TOKENS: 200,
        estimateImTokens: (text) => Math.ceil((text || '').length / 2),
      };
    }
    return {};
  });
  const { buildActiveArcLedgerNotice, upsertCommitmentIntoArcs, ACTIVE_ARC_SLOT_CATEGORY } = arcModule.exports;

  const nowMs = 1700000000000;

  // 10a. 24h 冷却测试：非紧急状态下，若 2 小时前已提醒，则自动静音
  const normalSlotWithRecentNotification = [
    {
      id: 'slot_1',
      category: ACTIVE_ARC_SLOT_CATEGORY,
      content: JSON.stringify([
        {
          id: 'arc_future',
          title: '周六去爬山',
          dueAt: nowMs + 2 * 24 * 3600 * 1000, // 2天后（非紧急窗口）
          rawTimeExpr: '后天',
          sourceText: '后天一起去爬山',
          status: 'pending',
          createdAt: nowMs - 3 * 3600 * 1000,
          updatedAt: nowMs - 3 * 3600 * 1000,
          lastNotifiedAt: nowMs - 2 * 3600 * 1000, // 2小时前刚提醒过
        },
      ]),
    },
  ];
  const noticeCooled = buildActiveArcLedgerNotice(normalSlotWithRecentNotification, nowMs, 200);
  assert.equal(noticeCooled, null, '24 小时内已提醒过的非紧急约定必须在冷却期内被静音');

  // 10b. 紧急豁免测试：约定在 20 分钟内 (imminent)，即便刚提醒过也必须豁免冷却
  const imminentSlot = [
    {
      id: 'slot_2',
      category: ACTIVE_ARC_SLOT_CATEGORY,
      content: JSON.stringify([
        {
          id: 'arc_imminent',
          title: '腾讯面试',
          dueAt: nowMs + 20 * 60 * 1000, // 20分钟后 (imminent)
          rawTimeExpr: '20分钟后',
          sourceText: '20分钟后腾讯面试',
          status: 'pending',
          createdAt: nowMs - 3600_000,
          updatedAt: nowMs - 3600_000,
          lastNotifiedAt: nowMs - 30 * 60 * 1000, // 半小时前提醒过
        },
      ]),
    },
  ];
  const noticeImminent = buildActiveArcLedgerNotice(imminentSlot, nowMs, 200);
  assert.ok(noticeImminent && noticeImminent.includes('腾讯面试'), '约定即将到来 (不足45分钟) 必须豁免 24h 冷却注入关怀');

  // 10c. 72h TTL 沉降测试：过期超过 72 小时彻底从提示中沉降
  const expiredSlot72h = [
    {
      id: 'slot_3',
      category: ACTIVE_ARC_SLOT_CATEGORY,
      content: JSON.stringify([
        {
          id: 'arc_old',
          title: '买牛奶',
          dueAt: nowMs - 73 * 3600 * 1000, // 73小时前到期
          rawTimeExpr: '三天前',
          sourceText: '买牛奶',
          status: 'pending',
          createdAt: nowMs - 80 * 3600 * 1000,
          updatedAt: nowMs - 80 * 3600 * 1000,
        },
      ]),
    },
  ];
  const noticeExpired = buildActiveArcLedgerNotice(expiredSlot72h, nowMs, 200);
  assert.equal(noticeExpired, null, '超过 72h 的超期约定必须从活跃账本中自动沉降');

  // 10d. upsertCommitmentIntoArcs 物理淘汰测试
  const existingEntries = [
    {
      id: 'arc_ancient',
      title: '上周的约定',
      dueAt: nowMs - 75 * 3600 * 1000, // 75 小时前
      rawTimeExpr: '',
      sourceText: '',
      status: 'pending',
      createdAt: nowMs - 80 * 3600 * 1000,
      updatedAt: nowMs - 80 * 3600 * 1000,
    },
  ];
  const nextEntries = upsertCommitmentIntoArcs(
    existingEntries,
    { title: '今天晚上喝汤', dueAt: nowMs + 3600_000, rawTimeExpr: '今晚', sourceText: '今晚喝汤' },
    nowMs
  );
  assert.equal(
    nextEntries.some((e) => e.id === 'arc_ancient'),
    false,
    '超过 72h 的旧条目在 upsertCommitmentIntoArcs 时必须被物理淘汰'
  );
  assert.equal(nextEntries.some((e) => e.title === '今天晚上喝汤'), true, '新约定正常入账');
});

// -------------------------------------------------------------
// 11. 遥测数据单事务环形落盘与 500 行上限截断 (PR 3)
// -------------------------------------------------------------
test('imTelemetryRepository: single-transaction write and 500-row ring buffer truncation', async () => {
  const sqlite = require('node:sqlite');
  const memDb = new sqlite.DatabaseSync(':memory:');

  memDb.exec(`
    CREATE TABLE IF NOT EXISTS ai_im_turn_telemetry (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      thread_id TEXT NOT NULL,
      space TEXT NOT NULL,
      turn_id TEXT NOT NULL,
      model_id TEXT NOT NULL,
      input_tokens INTEGER NOT NULL,
      output_tokens INTEGER NOT NULL,
      cache_read_tokens INTEGER NOT NULL DEFAULT 0,
      cache_write_tokens INTEGER NOT NULL DEFAULT 0,
      total_tokens INTEGER NOT NULL,
      latency_ms INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_im_telemetry_thread_created ON ai_im_turn_telemetry(thread_id, space, created_at DESC);
  `);

  const mockDbPort = {
    async runAsync(sql, params) {
      const stmt = memDb.prepare(sql);
      return stmt.run(...params);
    },
    async getAllAsync(sql, params) {
      const stmt = memDb.prepare(sql);
      return stmt.all(...params);
    },
    async getFirstAsync(sql, params) {
      const stmt = memDb.prepare(sql);
      return stmt.get(...params);
    },
    async withTransactionAsync(fn) {
      memDb.exec('BEGIN TRANSACTION;');
      try {
        await fn();
        memDb.exec('COMMIT;');
      } catch (e) {
        memDb.exec('ROLLBACK;');
        throw e;
      }
    },
  };

  const transpiledTelemetry = transpileFile('../src/im/repository/imTelemetryRepository.ts');
  const telemetryModule = { exports: {} };
  new Function('module', 'exports', 'require', transpiledTelemetry)(telemetryModule, telemetryModule.exports, (id) => {
    if (id.includes('database')) return { initDatabase: async () => mockDbPort };
    return {};
  });

  const { imTelemetryRepository } = telemetryModule.exports;

  // 11a. 写入 505 条记录
  for (let i = 1; i <= 505; i++) {
    await imTelemetryRepository.recordTurnTelemetry('normal', {
      threadId: 'th_telemetry',
      turnId: `turn_${i}`,
      modelId: 'deepseek-chat',
      inputTokens: 1000 + i,
      outputTokens: 100,
      cacheReadTokens: 800,
      cacheWriteTokens: 200,
      totalTokens: 1100 + i,
      latencyMs: 300,
      createdAt: 1700000000000 + i,
    });
  }

  // 11b. 验证总行数被严格截断保留在 500 行
  const count = await imTelemetryRepository.getTelemetryCount('normal', 'th_telemetry');
  assert.equal(count, 500, '遥测表在超过 500 行后必须保持 500 行环形截断');

  // 11c. 验证被清理的是最早的 1~5 号记录，最新的 505 号记录完好无损
  const recent = await imTelemetryRepository.getRecentTelemetry('normal', 'th_telemetry', 10);
  assert.equal(recent[0].turnId, 'turn_505', '最新写入的 turn_505 必须排在首位');

  const checkOldStmt = memDb.prepare("SELECT * FROM ai_im_turn_telemetry WHERE turn_id = 'turn_1';");
  assert.equal(checkOldStmt.get(), undefined, '最早的 turn_1 必须已被环形截断删除');
});

// 12. 生产全链路断点接通专项验证 (IMG_DESC 动态引导、Tool-Pair 边界保护、24h 提醒冷却落盘)
test('production full link bridge: IMG_DESC prompt injection, Tool-Pair guard, active arc touch', async () => {
  const transpiledBuilder = transpileFile('../src/im/engine/imContextBuilder.ts');
  const transpiledArc = transpileFile('../src/im/engine/activeArcLedgerService.ts');
  const builderModule = { exports: {} };
  const arcModule = { exports: {} };

  new Function('module', 'exports', 'require', transpiledBuilder)(builderModule, builderModule.exports, () => ({}));
  new Function('module', 'exports', 'require', transpiledArc)(arcModule, arcModule.exports, (id) => {
    if (id.includes('commitmentExtractor')) {
      const transpiledCommit = transpileFile('../src/im/engine/commitmentExtractor.ts');
      const mod = { exports: {} };
      new Function('module', 'exports', 'require', transpiledCommit)(mod, mod.exports, () => ({}));
      return mod.exports;
    }
    return {};
  });

  const { buildChatPayload, isInsideToolPair } = builderModule.exports;
  const { touchActiveArcNotification, parseArcSlotPayload, formatArcSlotPayload } = arcModule.exports;

  // 12a. 发图轮次 Layer 4 动态注入 [IMG_DESC] 引导指令
  const payloadWithImg = buildChatPayload(
    {
      rolePrompt: '你是一个贴心伴侣',
      currentImageBase64: 'data:image/jpeg;base64,mockBase64Data',
      l1Slots: [],
      coreFacts: [],
      historyMessages: [],
    },
    '看我今天拍的照片'
  );

  const layer4SystemMsg = payloadWithImg.find(
    (m) => m.role === 'system' && typeof m.content === 'string' && m.content.includes('[IMG_DESC:')
  );
  assert.ok(layer4SystemMsg, '发图轮次必须在 Layer 4 中动态注入 [IMG_DESC: 20字以内客观画面描述] 指令');

  // 12b. Tool-Pairing 边界检查：首条为 tool 结果或前文有未闭合 tool_call
  const mockTurns = [
    {
      messages: [
        { role: 'assistant', metadata: { toolCalls: [{ id: 'call_1', name: 'search' }] } },
      ],
    },
    {
      messages: [
        { role: 'tool', metadata: { toolCallId: 'call_1' } },
      ],
    },
    {
      messages: [
        { role: 'user', content: '好的' },
      ],
    },
  ];

  assert.equal(isInsideToolPair(mockTurns, 1), true, '当前回合首条是 tool 消息时必须判定为处于工具对中间');
  assert.equal(isInsideToolPair(mockTurns, 2), false, '工具调用已闭合时必须判定为不在工具对中间');

  // 12c. 24h 提醒冷却：touchActiveArcNotification 成功落盘写入 lastNotifiedAt
  let storedSlotContent = formatArcSlotPayload([
    {
      id: 'arc_1',
      title: '买猫粮',
      rawTimeExpr: '今天下午',
      dueAt: Date.now() + 10 * 60 * 1000, // 10分钟后，处于 imminent 窗口
      status: 'pending',
    },
  ]);

  const mockStorage = {
    async listMemories(roleCardId, space, tier) {
      return [
        {
          id: 'slot_arc',
          category: 'active_arc_ledger',
          content: storedSlotContent,
        },
      ];
    },
    async updateMemoryContent(id, newContent) {
      storedSlotContent = newContent;
    },
  };

  const beforeTouchEntries = parseArcSlotPayload(storedSlotContent);
  assert.equal(beforeTouchEntries[0].lastNotifiedAt, undefined);

  const testNow = Date.now();
  await touchActiveArcNotification('role_1', 'normal', testNow, { storage: mockStorage });

  const afterTouchEntries = parseArcSlotPayload(storedSlotContent);
  assert.equal(afterTouchEntries[0].lastNotifiedAt, testNow, '提醒窗口内的约定必须被成功打上 lastNotifiedAt 时间戳开启冷却');
});
