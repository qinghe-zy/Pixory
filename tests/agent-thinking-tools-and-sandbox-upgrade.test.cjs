const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  evaluateSafeExpression,
  evaluateSafeScript,
  createJsSandboxPlugin,
} = loadTsModule('src/plugins/js-sandbox/index.ts');
const { createArtifactStudioPlugin } = loadTsModule('src/plugins/artifact-studio/index.ts');
const { CordisSpaceKernel, UniversalAgentLoop, DEFAULT_SESSION_PROFILES } = loadTsModule('src/agent-core/index.ts');
const {
  isInlineThinkingStep,
  isLightSearchOnlyRun,
  formatDeepSeekInlineStepTitle,
  formatStepPayloadPreview,
} = loadTsModule('src/components/agent/agentStepPresentation.ts');
const {
  upsertAgentRunSnapshot,
  findAgentStepInStore,
  clearAgentRunSpace,
} = loadTsModule('src/components/agent/agentRunStore.ts');
const {
  detectStandaloneArtifactCandidate,
  sniffCodeBlockInStream,
} = loadTsModule('src/services/sandbox/sandboxDetector.ts');
const { LoopGuardController } = loadTsModule('src/agent-core/kernel/loopGuard.ts');

test('JS-01: 安全 ES6 解释器支持中文标识符/键名、循环、高阶数组闭包、模板字符串与 console.log', async () => {
  // 1. 中文变量名 + 中文未加引号对象键名 + 数字分隔符 + 箭头函数 + 数组高阶方法
  const script1 = `
    const 季度销量 = [
      { 品牌: '比亚迪', 销量: 1_323_100 },
      { 品牌: '特斯拉', 销量: 486_532 },
    ];
    const 总天 = 92;
    const 汇总 = 季度销量.map(item => ({
      品牌: item.品牌,
      日均: Math.round(item.销量 / 总天),
    }));
    const 总销量 = 季度销量.reduce((acc, cur) => acc + cur.销量, 0);
    return {
      汇总,
      比值: Number((季度销量[0].销量 / 季度销量[1].销量).toFixed(2)),
      描述: \`合计\${总销量}辆\`,
    };
  `;
  const res1 = evaluateSafeExpression(script1);
  assert.equal(res1.汇总[0].品牌, '比亚迪');
  assert.equal(res1.汇总[0].日均, 14382);
  assert.equal(res1.汇总[1].日均, 5288);
  assert.equal(res1.比值, 2.72);
  assert.equal(res1.描述, '合计1809632辆');

  // 2. for / for..of / while / function 提升 / 解构 / 复合赋值
  const script2 = `
    const res = 累计求和([10, 20, 30, 40]);
    function 累计求和(arr) {
      let [first, ...rest] = arr;
      let total = first;
      for (const n of rest) {
        total += n;
      }
      let i = 0;
      while (i < 2) {
        total++;
        i++;
      }
      return total;
    }
    return res;
  `;
  assert.equal(evaluateSafeExpression(script2), 102);

  // 3. 仅使用 console.log 时通过 js_eval 自动回传输出而非 "null"
  const kernel = new CordisSpaceKernel('normal');
  await kernel.registerPlugin(createJsSandboxPlugin());
  const jsTool = kernel.getToolByName('js_eval');
  const out = await jsTool.execute(
    {
      code: `
        const arr = [3, 1, 4, 2].sort((a, b) => b - a);
        console.log('降序结果', arr[0], arr[3]);
      `,
    },
    {
      runId: 'r_js_1',
      stepIndex: 0,
      callId: 'c_js_1',
      space: 'normal',
      threadId: 'th_js',
      profileId: 'long_chat',
      signal: new AbortController().signal,
      taintLevel: 0,
    },
  );
  assert.equal(out.ok, true);
  assert.ok(out.llmContent.includes('降序结果 4 1'), `expected console output in llmContent, got: ${out.llmContent}`);

  // 4. evaluateSafeScript 返回 { value, logs }
  const scriptRes = evaluateSafeScript('const x = 6 * 7; console.log(x); return x;');
  assert.equal(scriptRes.value, 42);
  assert.deepEqual(scriptRes.logs, ['42']);
});

test('JS-02: 安全边界与死循环步数熔断严格生效', () => {
  assert.throws(
    () => evaluateSafeExpression('const obj = {}; return obj.__proto__;'),
    /安全拦截/,
  );
  assert.throws(
    () => evaluateSafeExpression('const a = []; return a["constructor"];'),
    /安全拦截/,
  );
  assert.throws(
    () => evaluateSafeExpression('while (true) {}'),
    /超过安全上限/,
  );
  const ctrl = new AbortController();
  ctrl.abort();
  assert.throws(
    () => evaluateSafeExpression('return 1 + 1;', ctrl.signal),
    /已中止/,
  );
});

test('LOOP-01: 流式 tool_call_delta 期间立即固化思考段并预创建活跃工具步骤与行数进度', async () => {
  const emittedSnapshots = [];
  let inFlightSawRunningArtifactStep = false;
  let inFlightSawCommittedThinkingStep = false;

  const transport = {
    async streamAgentTurn(_req, onEvent) {
      await onEvent({ type: 'thinking_delta', text: '好，下面开始生成对比卡片。' });
      await onEvent({
        type: 'tool_call_delta',
        index: 0,
        toolCallId: 'call_art_1',
        name: 'artifact_create',
        argumentsDelta: '{"title":"比亚迪对比卡","language":"html","code":"<div>line1\\n',
      });
      await new Promise((r) => setTimeout(r, 140));
      await onEvent({
        type: 'tool_call_delta',
        index: 0,
        argumentsDelta: 'line2\\nline3</div>"}',
      });
      await onEvent({ type: 'completed', finishReason: 'tool_calls' });
    },
  };

  let turnCount = 0;
  const dualTurnTransport = {
    async streamAgentTurn(req, onEvent) {
      turnCount += 1;
      if (turnCount === 1) {
        await transport.streamAgentTurn(req, onEvent);
        return;
      }
      await onEvent({ type: 'answer_delta', text: '对比卡片已创建完成。' });
      await onEvent({ type: 'completed', finishReason: 'stop' });
    },
  };

  const kernel = new CordisSpaceKernel('normal');
  await kernel.registerPlugin(createArtifactStudioPlugin());

  const loop = new UniversalAgentLoop({ transport: dualTurnTransport, hooks: kernel });
  const result = await loop.run({
    runId: 'run_stream_precreate',
    space: 'normal',
    threadId: 'th_1',
    messageId: 'm_1',
    generationId: 'g_1',
    profile: DEFAULT_SESSION_PROFILES.long_chat,
    contextMode: 'general',
    apiKey: 'k',
    baseUrl: 'https://api.deepseek.com',
    modelId: 'deepseek-v4-flash',
    messages: [{ id: 'u1', role: 'user', content: '做个对比卡' }],
    tools: kernel.getTools(),
    grants: [],
    signal: new AbortController().signal,
    onSnapshot: (snap) => {
      emittedSnapshots.push(snap);
      if (snap.status === 'running') {
        const thinkStep = snap.steps.find((s) => s.kind === 'thinking');
        const artStep = snap.steps.find((s) => s.toolName === 'artifact_create' && s.status === 'running');
        if (thinkStep) inFlightSawCommittedThinkingStep = true;
        if (artStep && artStep.detail && artStep.detail.includes('已写')) {
          inFlightSawRunningArtifactStep = true;
        }
      }
    },
  });

  assert.equal(inFlightSawCommittedThinkingStep, true, 'tool_call_delta 触发前必须立即固化思考节点');
  assert.equal(inFlightSawRunningArtifactStep, true, '流式期间必须实时出现 artifact_create 行数指引');
  const artSteps = result.snapshot.steps.filter((s) => s.toolName === 'artifact_create');
  assert.equal(artSteps.length, 1, '流式预创建步骤应在执行阶段原地复用，绝不产生重复步骤');
  assert.equal(artSteps[0].status, 'completed');
  assert.equal(result.snapshot.artifacts.length, 1);
});

test('LOOP-02: finish_reason=length 截断工具参数时触发 TRUNCATED_TOOL_ARGS 重试自愈并成功交付工件', async () => {
  let turn = 0;
  const capturedMessages = [];
  const transport = {
    async streamAgentTurn(req, onEvent) {
      turn += 1;
      capturedMessages.push(req.messages.map((m) => ({ role: m.role, content: m.content })));
      if (turn === 1) {
        await onEvent({
          type: 'tool_call_delta',
          index: 0,
          toolCallId: 'call_trunc_1',
          name: 'artifact_create',
          argumentsDelta: '{"title":"未完成卡","language":"html","code":"<div>被上限截断',
        });
        await onEvent({ type: 'completed', finishReason: 'length' });
        return;
      }
      if (turn === 2) {
        await onEvent({
          type: 'tool_call_delta',
          index: 0,
          toolCallId: 'call_ok_2',
          name: 'artifact_create',
          argumentsDelta: '{"title":"精简对比卡","language":"html","code":"<div>完整卡片</div>"}',
        });
        await onEvent({ type: 'completed', finishReason: 'tool_calls' });
        return;
      }
      await onEvent({ type: 'answer_delta', text: '卡片已生成。' });
      await onEvent({ type: 'completed', finishReason: 'stop' });
    },
  };

  const kernel = new CordisSpaceKernel('normal');
  await kernel.registerPlugin(createArtifactStudioPlugin());

  const loop = new UniversalAgentLoop({ transport, hooks: kernel });
  const result = await loop.run({
    runId: 'run_trunc_recover',
    space: 'normal',
    threadId: 'th_t',
    messageId: 'm_t',
    generationId: 'g_t',
    profile: DEFAULT_SESSION_PROFILES.long_chat,
    contextMode: 'general',
    apiKey: 'k',
    baseUrl: 'https://api.deepseek.com',
    modelId: 'deepseek-v4-flash',
    messages: [{ id: 'u1', role: 'user', content: '制作交互卡片' }],
    tools: kernel.getTools(),
    grants: [],
    signal: new AbortController().signal,
  });

  assert.equal(turn, 3);
  const turn2ToolMsg = capturedMessages[1].find((m) => m.role === 'tool');
  assert.ok(String(turn2ToolMsg?.content).includes('TRUNCATED_TOOL_ARGS'));
  assert.equal(result.snapshot.steps[0].status, 'failed');
  assert.equal(result.snapshot.steps[1].status, 'completed');
  assert.equal(result.snapshot.artifacts.length, 1);
  assert.equal(result.snapshot.artifacts[0].title, '精简对比卡');
});

test('ART-01: artifact_create 兼容 HTML 大小写、html/content 字段别名与超长标题截断', async () => {
  const kernel = new CordisSpaceKernel('normal');
  await kernel.registerPlugin(createArtifactStudioPlugin());
  const createTool = kernel.getToolByName('artifact_create');

  const out = await createTool.execute(
    {
      title: '超长标题_'.repeat(30),
      language: 'HTML5',
      html: '<!DOCTYPE html><html><body><div>ok</div></body></html>',
    },
    {
      runId: 'r_art',
      stepIndex: 0,
      callId: 'c_art',
      space: 'normal',
      threadId: 'th_art',
      profileId: 'long_chat',
      signal: new AbortController().signal,
      taintLevel: 0,
    },
  );
  assert.equal(out.ok, true);
  assert.equal(out.artifacts[0].kind, 'sandbox_html');
  assert.ok(out.artifacts[0].title.length <= 120);
});

test('UI-01: 全量工具步骤进入思考流且各工具具有清晰的四态过程指引（兼容 isLightSearchOnlyRun）', () => {
  const tools = ['js_eval', 'artifact_create', 'artifact_patch', 'doc_create', 'todo_write', 'web_search', 'memory_hub', 'mcp_weather'];
  for (const toolName of tools) {
    assert.equal(
      isInlineThinkingStep({
        id: `s_${toolName}`,
        index: 0,
        kind: 'tool_call',
        status: 'running',
        title: toolName,
        toolName,
        startedAt: '',
      }),
      true,
      `${toolName} 必须统一收拢到思考流内展示`,
    );
  }

  assert.equal(
    formatDeepSeekInlineStepTitle({ id: '1', index: 0, kind: 'tool_call', status: 'running', toolName: 'js_eval', title: 'js_eval', startedAt: '' }),
    '正在执行计算脚本…',
  );
  assert.equal(
    formatDeepSeekInlineStepTitle({ id: '2', index: 0, kind: 'tool_call', status: 'failed', toolName: 'js_eval', title: 'js_eval', startedAt: '' }),
    '计算脚本执行失败',
  );
  assert.equal(
    formatDeepSeekInlineStepTitle({
      id: '3',
      index: 0,
      kind: 'tool_call',
      status: 'running',
      toolName: 'artifact_create',
      title: 'artifact_create',
      detail: '正在生成「销售对比」交互视图（已写 88 行）…',
      startedAt: '',
    }),
    '正在生成「销售对比」交互视图（已写 88 行）…',
  );

  // isLightSearchOnlyRun 维持原有纯检索语义，不因 isInlineThinkingStep 扩充而破坏存量契约
  assert.equal(
    isLightSearchOnlyRun({
      id: 'r1',
      schemaVersion: 1,
      space: 'normal',
      threadId: 'th',
      messageId: 'm',
      profileId: 'long_chat',
      contextMode: 'general',
      status: 'completed',
      taintLevel: 0,
      steps: [{ id: 's', index: 0, kind: 'tool_call', status: 'completed', title: '脚本', toolName: 'js_eval', startedAt: '' }],
      citations: [],
      artifacts: [],
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, stepsCount: 1 },
      createdAt: '',
      updatedAt: '',
    }),
    false,
  );
});

test('LOOP-03: LoopGuard 对可自愈参数错误不累加停滞计数（允许第3轮成功收敛），仍保留单工具3次连续失败熔断', () => {
  const guard = new LoopGuardController();
  const s1 = guard.evaluateStepProgress([
    { toolName: 'artifact_create', resultText: 'TRUNCATED_TOOL_ARGS', isError: true, retryable: true },
  ]);
  const s2 = guard.evaluateStepProgress([
    { toolName: 'js_eval', resultText: 'INVALID_JSON_ARGS', isError: true, retryable: true },
  ]);
  assert.equal(s1.stagnant, false);
  assert.equal(s2.stagnant, false, '两次跨工具可自愈参数错误不应触发全局停滞禁用');

  const r1 = guard.recordToolOutcome({ toolName: 'artifact_create', args: { a: 1 }, resultText: 'err1', isError: true });
  const r2 = guard.recordToolOutcome({ toolName: 'artifact_create', args: { a: 2 }, resultText: 'err2', isError: true });
  const r3 = guard.recordToolOutcome({ toolName: 'artifact_create', args: { a: 3 }, resultText: 'err3', isError: true });
  assert.equal(r1.toolDisabled, false);
  assert.equal(r2.toolDisabled, false);
  assert.equal(r3.toolDisabled, true, '同一工具连续 3 次失败仍必须局部熔断');
});

test('SANDBOX-01: 纯 HTML+CSS 数据对比卡片无需 <!DOCTYPE> 与 <script> 也能被流式嗅探并挂载取景框', () => {
  const cssOnlyCard = [
    '<div class="compare-card">',
    '  <style>',
    '    .compare-card { padding: 16px; border-radius: 14px; background: #fff; }',
    '    .bar { height: 10px; border-radius: 5px; background: #3b82f6; }',
    '  </style>',
    '  <h2>比亚迪 vs 特斯拉 Q3 销量对比</h2>',
    '  <div class="row"><span>比亚迪 14,382 辆/天</span><div class="bar" style="width:100%"></div></div>',
    '  <div class="row"><span>特斯拉 5,288 辆/天</span><div class="bar" style="width:36.8%"></div></div>',
    '  <div class="row"><span>差额 9,093 辆/天</span></div>',
    '  <div class="footer">统计口径说明</div>',
    '  <div class="note">数据来源季度汇总</div>',
    '</div>',
  ].join('\n');

  const streamingSniff = sniffCodeBlockInStream(cssOnlyCard, 'html', false, true);
  assert.equal(streamingSniff.status, 'streaming_artifact');

  const readyCandidate = detectStandaloneArtifactCandidate(cssOnlyCard, 'html');
  assert.ok(readyCandidate, '纯 HTML+CSS 数据信息卡必须识别为可运行沙箱制品');
  assert.equal(readyCandidate.language, 'html');
  assert.equal(readyCandidate.title, '比亚迪 vs 特斯拉 Q3 销量对比');
});

test('STORE-01: findAgentStepInStore 严格隔离 Personal 与 Normal 空间及同名 stream/callId 步骤', () => {
  clearAgentRunSpace('normal');
  clearAgentRunSpace('personal');

  upsertAgentRunSnapshot({
    id: 'run_norm_old',
    schemaVersion: 1,
    space: 'normal',
    threadId: 'th_n',
    messageId: 'msg_n1',
    profileId: 'long_chat',
    contextMode: 'general',
    status: 'completed',
    taintLevel: 0,
    steps: [
      {
        id: 'step_0_stream_0',
        index: 0,
        kind: 'tool_call',
        status: 'completed',
        toolName: 'js_eval',
        callId: 'call_0',
        title: 'normal-step',
        startedAt: '2026-10-14T00:00:00Z',
      },
    ],
    citations: [],
    artifacts: [],
    usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, stepsCount: 1 },
    createdAt: '2026-10-14T00:00:00Z',
    updatedAt: '2026-10-14T00:00:00Z',
  });

  upsertAgentRunSnapshot({
    id: 'run_priv_1',
    schemaVersion: 1,
    space: 'personal',
    threadId: 'th_p',
    messageId: 'msg_p1',
    profileId: 'long_chat',
    contextMode: 'general',
    status: 'running',
    taintLevel: 0,
    steps: [
      {
        id: 'step_0_stream_0',
        index: 0,
        kind: 'tool_call',
        status: 'running',
        toolName: 'memory_hub',
        callId: 'call_0',
        title: 'personal-secret-step',
        startedAt: '2026-10-14T00:00:05Z',
      },
    ],
    citations: [],
    artifacts: [],
    usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, stepsCount: 1 },
    createdAt: '2026-10-14T00:00:05Z',
    updatedAt: '2026-10-14T00:00:05Z',
  });

  upsertAgentRunSnapshot({
    id: 'run_norm_new',
    schemaVersion: 1,
    space: 'normal',
    threadId: 'th_n',
    messageId: 'msg_n2',
    profileId: 'long_chat',
    contextMode: 'general',
    status: 'running',
    taintLevel: 0,
    steps: [
      {
        id: 'step_0_stream_0',
        index: 0,
        kind: 'tool_call',
        status: 'running',
        toolName: 'artifact_create',
        callId: 'call_0',
        title: 'normal-latest-step',
        startedAt: '2026-10-14T00:00:10Z',
      },
    ],
    citations: [],
    artifacts: [],
    usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, stepsCount: 1 },
    createdAt: '2026-10-14T00:00:10Z',
    updatedAt: '2026-10-14T00:00:10Z',
  });

  const normMatch = findAgentStepInStore('normal', (s) => s.callId === 'call_0', {
    messageId: 'msg_n2',
    runId: 'run_norm_new',
  });
  assert.equal(normMatch?.title, 'normal-latest-step');

  const privMissingInNormal = findAgentStepInStore('normal', (s) => s.title === 'personal-secret-step');
  assert.equal(privMissingInNormal, null, 'Normal 空间绝不能查到 Personal 空间步骤');

  const privMatch = findAgentStepInStore('personal', (s) => s.callId === 'call_0', {
    messageId: 'msg_p1',
    runId: 'run_priv_1',
  });
  assert.equal(privMatch?.title, 'personal-secret-step');

  clearAgentRunSpace('normal');
  clearAgentRunSpace('personal');
});

test('LOOP-04: artifact_patch 流式草稿携带 toolName/artifactId，且 abort 中断时清空 streamingArtifactDraft', async () => {
  let observedPatchDraft = null;
  const abortController = new AbortController();

  const transport = {
    async streamAgentTurn(_req, onEvent) {
      await onEvent({
        type: 'tool_call_delta',
        index: 0,
        toolCallId: 'call_patch_1',
        name: 'artifact_patch',
        argumentsDelta: '{"artifactId":"art_target_1","diffText":"<<<<<<< SEARCH\\nold\\n=======\\nnew',
      });
      await new Promise((r) => setTimeout(r, 40));
      abortController.abort({ kind: 'user' });
    },
  };

  const kernel = new CordisSpaceKernel('normal');
  await kernel.registerPlugin(createArtifactStudioPlugin());

  const loop = new UniversalAgentLoop({ transport, hooks: kernel });
  const result = await loop.run({
    runId: 'run_patch_abort',
    space: 'normal',
    threadId: 'th_1',
    messageId: 'm_patch_1',
    generationId: 'g_patch_1',
    profile: DEFAULT_SESSION_PROFILES.long_chat,
    contextMode: 'general',
    apiKey: 'k',
    baseUrl: 'https://api.deepseek.com',
    modelId: 'deepseek-v4-flash',
    messages: [{ id: 'u1', role: 'user', content: '修补卡片' }],
    tools: kernel.getTools(),
    signal: abortController.signal,
    onSnapshot: (snap) => {
      if (snap.streamingArtifactDraft && !observedPatchDraft) {
        observedPatchDraft = { ...snap.streamingArtifactDraft };
      }
    },
  });

  assert.equal(observedPatchDraft?.toolName, 'artifact_patch');
  assert.equal(observedPatchDraft?.artifactId, 'art_target_1');
  assert.equal(result.snapshot.status, 'aborted');
  assert.equal(result.snapshot.streamingArtifactDraft, null, '运行中止后必须彻底清理流式工件草稿');
});

test('DETAIL-01: formatStepPayloadPreview 剥离 untrusted_content 标签且 extractPartialJsonStringField 安全应对半截 \\uXXXX', () => {
  const wrapped = '<untrusted_content source="web_fetch" run="r1" nonce="n1">\n{"url":"https://a.test","title":"测试标题"}\n</untrusted_content>';
  const preview = formatStepPayloadPreview(wrapped);
  assert.ok(preview && !preview.includes('<untrusted_content'));
  assert.ok(preview.includes('"title": "测试标题"'));

  const module = { exports: {} };
  const sheetSrc = fs.readFileSync(path.resolve(__dirname, '../src/components/agent/AgentStepDetailSheet.tsx'), 'utf8');
  const transpiled = ts.transpileModule(sheetSrc, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const sheetMocks = {
    react: { memo: (c) => c, useEffect: () => {}, useMemo: (fn) => fn(), useRef: (v) => ({ current: v }), useState: (v) => [v, () => {}] },
    'react/jsx-runtime': { jsx: () => null, jsxs: () => null },
    'react-native': { Platform: { OS: 'android' }, Pressable: 'Pressable', StyleSheet: { create: (v) => v }, Text: 'Text', View: 'View' },
    'expo-clipboard': { setStringAsync: async () => {} },
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    './agentRunStore': { findAgentStepInStore: () => null, subscribeAgentRunStore: () => () => {} },
    '../../design/tokens': {
      colors: { text: { secondary: '#666', primary: '#111', tertiary: '#999' }, background: { soft: '#f3f3f4', page: '#f9f9f9' }, semantic: { danger: '#c00', dangerBackground: '#fee', taskSuccess: '#090' }, primary: { default: '#06f' }, border: { subtle: '#eee' } },
      radius: { xs: 4, sm: 8, md: 12 },
      rhythm: { listCardGap: 8, inlineGap: 6, microGap: 4 },
      spacing: { 2: 8, 3: 12 },
      typography: { textStyles: { caption: {}, body: {} } },
    },
    '../unified/UnifiedBottomSheet': { UnifiedBottomSheet: 'UnifiedBottomSheet' },
    './agentStepPresentation': { formatElapsedMs: () => '0s', formatHumanStepTitle: () => '步骤', formatStepPayloadPreview },
  };
  vm.runInNewContext(transpiled, {
    module,
    exports: module.exports,
    require: (name) => sheetMocks[name],
    setTimeout,
    clearTimeout,
  });

  const partial = module.exports.extractPartialJsonStringField('{"code":"\\u4e2d\\u4e', ['code']);
  assert.equal(partial, '中', '半截 \\u4e 转义不得输出乱码字符 u4e');
});
