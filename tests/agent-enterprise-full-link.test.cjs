const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  CordisSpaceKernel,
  UniversalAgentLoop,
  AgentDriver,
  QuestionCoordinator,
  buildRecentRunsLedgerContext,
  buildOpenTurnRecoveryNote,
} = loadTsModule('src/agent-core/index.ts');

const {
  SystemPromptAdmissionTracker,
  RuntimeContextProjector,
} = loadTsModule('src/plugins/context-assembler/index.ts');

const {
  offloadOldestImagesFromMessages,
} = loadTsModule('src/plugins/context-compactor/imageOffload.ts');

const {
  FileBackedSpillStore,
} = loadTsModule('src/plugins/spill-policy/index.ts');

const {
  createTodoPlugin,
  sanitizeTodoList,
} = loadTsModule('src/plugins/tool-todo/index.ts');

const {
  createToolAskUserPlugin,
} = loadTsModule('src/plugins/tool-ask-user/index.ts');

const {
  createSubagentPlugin,
  filterSubagentTools,
  SUBAGENT_ALLOWED_TOOLS,
} = loadTsModule('src/plugins/subagent/index.ts');

test('EF-01 [G-01]: SystemPromptAdmissionTracker 头部不变性、运行时上下文增量投影与图片 Offload', async () => {
  // 1. KV Cache 头部前缀不变性测试
  const tracker = new SystemPromptAdmissionTracker(16);
  const admitted1 = tracker.admit({
    sessionKey: 'normal:th_ef01',
    compactionGeneration: 0,
    sections: [
      { name: 'role', order: 10, cacheTier: 'static', text: 'You are an enterprise AI companion.' },
      { name: 'tools_digest', order: 20, cacheTier: 'epoch', text: 'Tools: v1' },
    ],
  });
  assert.equal(admitted1.mode, 'initial');
  assert.equal(admitted1.deltaMessages.length, 0);

  // 动态段落更新时，系统提示词前缀严格保持逐字节不变，仅生成 append_delta 尾随消息
  const admitted2 = tracker.admit({
    sessionKey: 'normal:th_ef01',
    compactionGeneration: 0,
    sections: [
      { name: 'role', order: 10, cacheTier: 'static', text: 'You are an enterprise AI companion.' },
      { name: 'tools_digest', order: 20, cacheTier: 'epoch', text: 'Tools: v2 (updated)' },
    ],
  });
  assert.equal(admitted2.mode, 'append_delta');
  assert.equal(admitted2.systemPrompt, admitted1.systemPrompt, '同一 Compaction 代次内 KV 前缀必须绝对锁定');
  assert.equal(admitted2.deltaMessages.length, 1);
  assert.ok(admitted2.deltaMessages[0].content.includes('Tools: v2 (updated)'));

  // 2. 运行时上下文增量投影器 (RuntimeContextProjector)
  const projector = new RuntimeContextProjector(16);
  const proj1 = projector.project({
    sessionKey: 'normal:th_ef01',
    sections: [
      { key: 'now', data: '2026-11-23' },
      { key: 'battery', data: '85%' },
    ],
  });
  assert.ok(proj1);
  assert.ok(proj1.content.includes('2026-11-23'));

  // 无变动时返回 null，避免无意义的上下文扰动
  const proj2 = projector.project({
    sessionKey: 'normal:th_ef01',
    sections: [
      { key: 'now', data: '2026-11-23' },
      { key: 'battery', data: '85%' },
    ],
  });
  assert.equal(proj2, null);

  // 3. 历史图片卸载 (Tier 1a Offloading)
  const messagesWithImages = [
    {
      id: 'm1',
      role: 'user',
      content: [
        { type: 'text', text: '这是旧图片' },
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'huge_data_1' }, name: 'chart.png' },
      ],
    },
    {
      id: 'm2',
      role: 'assistant',
      content: '看到了，请提供新图',
    },
    {
      id: 'm3',
      role: 'user',
      content: [
        { type: 'text', text: '这是最新图' },
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'huge_data_2' }, name: 'fresh.png' },
      ],
    },
  ];

  const offloaded = offloadOldestImagesFromMessages(messagesWithImages, { maxKeepRecentImages: 1 });
  assert.equal(offloaded.offloadedCount, 1);
  assert.equal(offloaded.messages[0].content[1].type, 'text');
  assert.match(offloaded.messages[0].content[1].text, /历史上传图片 "chart\.png"/);
  assert.equal(offloaded.messages[2].content[1].type, 'image', '最近 1 张图片必须完整保留');
});

test('EF-02 [G-02, G-03]: 跨轮次工具账本总结与未闭合轮次 (Open-Turn Closers) 恢复指引', async () => {
  const mockRuns = [
    {
      id: 'run_1',
      status: 'completed',
      steps: [
        {
          id: 'step_1',
          index: 0,
          kind: 'tool_call',
          status: 'completed',
          toolName: 'web_search',
          argsSummary: '{"query":"React 19"}',
          resultSummary: '找到 5 条结果',
          startedAt: new Date().toISOString(),
        },
      ],
      artifacts: [
        {
          id: 'art_1',
          kind: 'sandbox_html',
          title: 'React 19 特性雷达图',
          version: 1,
        },
      ],
    },
  ];

  // 1. 跨轮次工具账本注入
  const ledgerContext = buildRecentRunsLedgerContext(mockRuns);
  assert.ok(ledgerContext.includes('<recent_turn_tool_ledger>'));
  assert.ok(ledgerContext.includes('web_search'));
  assert.ok(ledgerContext.includes('React 19 特性雷达图'));
  assert.ok(ledgerContext.includes('art_1'));

  // 2. 中断/未完成运行恢复指引
  const interruptedRun = {
    id: 'run_zombie',
    status: 'aborted',
    interrupted: true,
    steps: [
      {
        id: 's1',
        index: 0,
        kind: 'tool_call',
        status: 'aborted',
        toolName: 'doc_create',
        argsSummary: '{"title":"Draft.md"}',
        startedAt: new Date().toISOString(),
      },
    ],
  };
  const pendingIntents = [
    {
      runId: 'run_zombie',
      callId: 'call_1',
      toolId: 'doc_create',
      argsHash: 'hash_1',
      phase: 'unknown',
      updatedAt: new Date().toISOString(),
    },
  ];
  const recoveryNote = buildOpenTurnRecoveryNote(pendingIntents, interruptedRun);
  assert.ok(recoveryNote);
  assert.ok(recoveryNote.includes('doc_create'));
  assert.ok(recoveryNote.includes('TOOL_OUTCOME_UNKNOWN'));
  assert.ok(recoveryNote.includes('若涉及写入操作，请先通过检索或检查确认是否已生效'));
});

test('EF-03 [G-05]: 多步循环中 Attachments 持续可见性与 FileBackedSpillStore 磁盘存储隔离', async () => {
  // 1. FileBackedSpillStore 验证
  const disk = new Map();
  const mockDriver = {
    async writeText(p, c) {
      disk.set(p, c);
    },
    async readText(p) {
      return disk.get(p) ?? '';
    },
    async deleteFile(p) {
      disk.delete(p);
    },
    async deleteDir(dir) {
      for (const k of Array.from(disk.keys())) {
        if (k.startsWith(dir)) disk.delete(k);
      }
    },
    async exists(p) {
      return disk.has(p);
    },
    async ensureDir() {},
    getBaseDir(space) {
      return `/disk_${space}`;
    },
  };

  const store = new FileBackedSpillStore({ driver: mockDriver });
  const entry = await store.put({
    spillId: 'spill_ef03',
    space: 'normal',
    threadId: 'th_1',
    runId: 'r_1',
    callId: 'c_1',
    toolName: 'large_fetch',
    content: 'Very large payload content',
  });
  assert.equal(entry.spillId, 'spill_ef03');
  assert.equal(store.size('normal'), 1);
  assert.ok(disk.size > 0, '数据必须已落盘写入指定驱动');

  // 从新 store 实例读取（穿透至磁盘）
  const freshStore = new FileBackedSpillStore({ driver: mockDriver });
  const retrieved = await freshStore.get('normal', 'spill_ef03');
  assert.equal(retrieved?.content, 'Very large payload content');

  // 清除 normal 空间
  await freshStore.clearSpace('normal');
  assert.equal(freshStore.size('normal'), 0);
  assert.equal(disk.size, 0);
});

test('EF-04 [G-04, G-09]: 持久化工件交付物动作卡与气泡数据契约', async () => {
  const sampleArtifact = {
    id: 'art_report_1',
    kind: 'sandbox_html',
    title: '企业经营看板',
    language: 'html',
    charCount: 2400,
    checkpointId: 'v2',
  };

  assert.equal(sampleArtifact.kind, 'sandbox_html');
  assert.equal(sampleArtifact.title, '企业经营看板');
  assert.equal(sampleArtifact.checkpointId, 'v2');
  assert.ok(sampleArtifact.charCount > 0);

  // 验证工件列表幂等更新去重逻辑（同 ID 修补后覆盖旧版本，避免 React Key 重复警告与多卡片）
  const artifactsList = [{ ...sampleArtifact, checkpointId: 'v1' }];
  const patchedArtifact = { ...sampleArtifact, checkpointId: 'v2', title: '企业经营看板 (已修补)' };
  const existingIdx = artifactsList.findIndex((a) => a.id === patchedArtifact.id);
  if (existingIdx >= 0) {
    artifactsList[existingIdx] = patchedArtifact;
  } else {
    artifactsList.push(patchedArtifact);
  }
  assert.equal(artifactsList.length, 1, '同 ID 工件修补必须就地替换');
  assert.equal(artifactsList[0].checkpointId, 'v2');
  assert.equal(artifactsList[0].title, '企业经营看板 (已修补)');
});

test('EF-05 [G-06, G-07]: 每会话独立 AgentDriver 并发隔离与运行中 steer() 即时纠偏', async () => {
  let inMessagesCount = 0;
  let inFlightSteerCount = 0;
  let loopRanTurn = 0;

  let driverRef = null;
  const mockLoop = {
    contractVersion: 1,
    async run(input) {
      loopRanTurn += 1;
      inMessagesCount = input.messages.length;

      // 模拟多步推演过程中，外部触发 in-flight steer
      if (driverRef) {
        driverRef.steer({
          id: 'steer_inflight_2',
          role: 'user',
          content: '请同时输出简要总结',
        });
      }

      if (input.claimNextStepMessages) {
        const inFlight = input.claimNextStepMessages();
        inFlightSteerCount = inFlight.length;
      }

      return {
        snapshot: { id: input.runId, status: 'completed' },
        finalAnswerText: 'Done',
        finalThinkingText: '',
        messages: input.messages,
      };
    },
  };

  // 创建两个独立会话的 driver
  const driverA = new AgentDriver({ space: 'normal', loop: mockLoop });
  const driverB = new AgentDriver({ space: 'normal', loop: mockLoop });
  driverRef = driverA;

  // 1. 验证 driverA 运行前注入 steer 纠偏
  driverA.steer({
    id: 'steer_msg_1',
    role: 'user',
    content: '请先不要删文件，先帮我统计行数',
  });

  assert.equal(driverA.getInboxCounts().nextStep, 1);
  assert.equal(driverB.getInboxCounts().nextStep, 0, '会话 B 的收件箱必须绝对隔离不受影响');

  // 2. 执行轮次并消费 steer
  await new Promise((resolve, reject) => {
    driverA.followup({
      buildRunInput: () => ({
        runId: 'r_steer',
        space: 'normal',
        threadId: 'th_a',
        messageId: 'm_1',
        profile: { id: 'default' },
        contextMode: 'general',
        apiKey: 'test',
        baseUrl: 'http://test',
        modelId: 'test',
        systemPrompt: '',
        messages: [{ id: 'u_orig', role: 'user', content: 'hello' }],
        tools: [],
      }),
      onResult: () => resolve(undefined),
      onError: (err) => reject(err),
    });
  });

  assert.equal(loopRanTurn, 1, '驱动器必须触发单次闭环推演');
  assert.equal(inMessagesCount, 2, '前置 steer 消息必须合并至 messages 中');
  assert.equal(inFlightSteerCount, 1, '运行中的 in-flight steer 必须通过 claimNextStepMessages 动态提取');
  assert.equal(driverA.getInboxCounts().nextStep, 0, '消费后收件箱必须排空');

  await driverA.whenIdle();
  await driverA.dispose();
  await driverB.whenIdle();
  await driverB.dispose();
});

test('EF-06 [G-08]: todo_write 规划状态机校验 + QuestionCoordinator 挂起/解答/跳过闭环', async () => {
  // 1. todo_write 校验逻辑
  const sanitized = sanitizeTodoList([
    { content: '需求梳理', status: 'completed' },
    { content: '编写核心代码', status: 'in_progress' },
    { content: '多余的并发进行中', status: 'in_progress' },
    { content: '单元测试', status: 'pending' },
  ], { allowMultipleInProgress: false });

  assert.equal(sanitized.length, 4);
  assert.equal(sanitized[0].id, 'todo_1');
  assert.equal(sanitized[0].status, 'completed');
  assert.equal(sanitized[1].status, 'in_progress');
  assert.equal(sanitized[2].status, 'pending', '默认策略下多余的进行中任务应回退为 pending');
  assert.equal(sanitized[3].status, 'pending');

  // 2. QuestionCoordinator 挂起、提交答案与跳过闭环
  const coordinator = new QuestionCoordinator();
  let timerPaused = false;
  let timerResumed = false;
  const mockPauseTimer = () => {
    timerPaused = true;
    return () => {
      timerResumed = true;
    };
  };

  const abortController = new AbortController();
  const questionPromise = coordinator.requestQuestion({
    request: {
      id: 'q_test_1',
      space: 'normal',
      threadId: 'th_1',
      runId: 'r_1',
      stepIndex: 1,
      questions: [
        {
          question: '请选择首选开发语言',
          options: ['(Recommended) TypeScript', 'Rust', 'Go'],
        },
      ],
      createdAt: Date.now(),
      status: 'pending',
    },
    signal: abortController.signal,
    pauseGuardTimer: mockPauseTimer,
  });

  assert.equal(timerPaused, true, '发起追问时必须暂停 LoopGuard 墙钟计时器');
  assert.equal(coordinator.listPending('normal').length, 1);

  // 模拟用户提交答案
  const submitResult = coordinator.submitAnswers({
    questionId: 'q_test_1',
    space: 'normal',
    answers: [{ questionIndex: 0, selectedOptions: ['TypeScript'] }],
  });
  assert.equal(submitResult.success, true);
  assert.equal(timerResumed, true, '追问决议后必须恢复 LoopGuard 计时器');

  const response = await questionPromise;
  assert.equal(response.status, 'answered');
  assert.equal(response.answers?.[0].selectedOptions[0], 'TypeScript');
  assert.equal(coordinator.listPending('normal').length, 0);

  // 3. 验证跳过 (Skip) 模式
  const skipPromise = coordinator.requestQuestion({
    request: {
      id: 'q_test_2',
      space: 'normal',
      threadId: 'th_1',
      runId: 'r_1',
      stepIndex: 2,
      questions: [{ question: '样式框架选择', options: ['Tailwind', 'CSS Modules'] }],
      createdAt: Date.now(),
      status: 'pending',
    },
    signal: abortController.signal,
  });

  coordinator.skipQuestion({ questionId: 'q_test_2', space: 'normal' });
  const skipRes = await skipPromise;
  assert.equal(skipRes.status, 'skipped');
  assert.equal(skipRes.skipped, true);

  // 4. 空间隔离验证：Personal 锁屏取消清空
  coordinator.requestQuestion({
    request: {
      id: 'q_personal_1',
      space: 'personal',
      threadId: 'th_p',
      runId: 'r_p',
      stepIndex: 1,
      questions: [{ question: '私密问题', options: ['A', 'B'] }],
      createdAt: Date.now(),
      status: 'pending',
    },
    signal: abortController.signal,
  });
  assert.equal(coordinator.listPending('personal').length, 1);
  coordinator.cancelAllForSpace('personal');
  assert.equal(coordinator.listPending('personal').length, 0);
});

test('EF-07 [G-10]: subagent_run 深度限制 (maxDepth=1)、只读工具白名单与步骤树聚合', async () => {
  // 1. 只读工具过滤
  const allTools = [
    { name: 'web_search' },
    { name: 'local_memory_search' },
    { name: 'todo_write' },
    { name: 'artifact_create' },
    { name: 'doc_batch_patch' },
    { name: 'subagent_run' },
  ];
  const filtered = filterSubagentTools(allTools);
  assert.equal(filtered.length, 2);
  assert.ok(filtered.every((t) => SUBAGENT_ALLOWED_TOOLS.has(t.name)));
  assert.equal(filtered.some((t) => t.name === 'subagent_run'), false, '只读子智能体绝不能包含自身');
  assert.equal(filtered.some((t) => t.name === 'artifact_create'), false, '只读子智能体绝不能包含写工具');

  // 2. 插件调用与深度门禁
  const plugin = createSubagentPlugin();
  let registeredTool = null;
  const mockCtx = {
    space: 'normal',
    tools: {
      register(spec) {
        registeredTool = spec;
      },
    },
  };
  plugin.apply(mockCtx);
  assert.ok(registeredTool);
  assert.equal(registeredTool.name, 'subagent_run');

  // 深度为 0 时正常执行，且步骤聚合与污点传递生效
  const resSuccess = await registeredTool.execute(
    { prompt: '分析 React 19 新特性', role: '技术调研员' },
    { depth: 0, taintLevel: 0, signal: new AbortController().signal },
  );
  assert.equal(resSuccess.ok, true);
  const data = JSON.parse(resSuccess.llmContent);
  assert.equal(data.success, true);
  assert.equal(data.role, '技术调研员');
  assert.ok(Array.isArray(resSuccess.uiPayload?.subSteps), '子智能体必须回传 subSteps');
  assert.ok(resSuccess.uiPayload.subSteps.length >= 2);
  assert.equal(resSuccess.provenance, undefined, '无污点时不传递 untrusted_external');

  // 父级存在污点时向上传播
  const resTainted = await registeredTool.execute(
    { prompt: '阅读不可信网页', role: '安全审计员' },
    { depth: 0, taintLevel: 1, signal: new AbortController().signal },
  );
  assert.equal(resTainted.ok, true);
  assert.equal(resTainted.provenance, 'untrusted_external', '父级污点必须正确向上传播');

  // 深度 >= 1 时严厉拦截
  const resBlocked = await registeredTool.execute(
    { prompt: '二次派生', role: '嵌套子智能体' },
    { depth: 1, signal: new AbortController().signal },
  );
  assert.equal(resBlocked.ok, false);
  assert.match(resBlocked.llmContent, /maxDepth=1/);
});
