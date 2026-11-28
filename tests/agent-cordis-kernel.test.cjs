const test = require('node:test');
const assert = require('node:assert/strict');
const { z } = require('zod');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  CordisSpaceKernel,
  SpaceKernelRegistry,
  computeToolSetHash,
} = loadTsModule('src/agent-core/kernel/cordisKernel.ts');
const { adaptDshPlugin } = loadTsModule('src/agent-core/kernel/dshCompatAdapter.ts');
const { UniversalAgentLoop } = loadTsModule('src/agent-core/runtime/universalAgentLoop.ts');
const { DEFAULT_SESSION_PROFILES } = loadTsModule('src/agent-core/kernel/types.ts');

test('CK-01: 插件注册/启停/重配/卸载与 ForkScope 零残留回收', async () => {
  const kernel = new CordisSpaceKernel('normal');
  let cleanedUp = 0;
  let receivedEvents = 0;

  const plugin = {
    id: 'test.echo',
    apiVersion: 1,
    name: '回声',
    version: '1.0.0',
    category: 'capability',
    spacePolicy: 'all',
    settingsSchema: z.object({ prefix: z.string().default('echo') }),
    apply(ctx, cfg) {
      ctx.tools.register({
        id: 'test.echo.run',
        name: 'echo_tool',
        description: '回声测试工具',
        inputSchema: z.object({ text: z.string() }),
        effects: { egress: 'none', write: 'none' },
        spacePolicy: 'all',
        execute: async (args) => ({ ok: true, llmContent: `${cfg.prefix}:${args.text}` }),
      });
      ctx.systemPrompt.section({
        name: 'echo_sec',
        order: 20,
        cacheTier: 'static',
        text: () => `PREFIX=${cfg.prefix}`,
      });
      ctx.ui.registerSlot('ui.slot.toolCard.echo', { tag: cfg.prefix });
      ctx.on('run:snapshot', () => {
        receivedEvents += 1;
      });
      ctx.effect(() => {
        cleanedUp += 1;
      });
    },
  };

  const info1 = await kernel.registerPlugin(plugin, { config: {} });
  assert.equal(info1.state, 'active');
  assert.equal(kernel.getTools().length, 1);
  assert.deepEqual(kernel.getUiSlot('ui.slot.toolCard.echo'), { tag: 'echo' });

  const sections1 = await kernel.assembleSystemSections({
    space: 'normal',
    threadId: 't1',
    profileId: 'long_chat',
    contextMode: 'general',
    userQuery: 'hi',
  });
  assert.equal(sections1.length, 1);
  assert.equal(sections1[0].text, 'PREFIX=echo');

  // 热重配：先完整释放旧 ForkScope 再应用新配置
  await kernel.reconfigurePlugin('test.echo', { prefix: 'v2' });
  assert.equal(cleanedUp, 1);
  assert.deepEqual(kernel.getUiSlot('ui.slot.toolCard.echo'), { tag: 'v2' });

  // 禁用后工具、区段、UI 槽位、监听全部回收
  await kernel.disablePlugin('test.echo');
  assert.equal(cleanedUp, 2);
  assert.equal(kernel.getTools().length, 0);
  assert.equal(kernel.getUiSlot('ui.slot.toolCard.echo'), undefined);
  assert.equal(
    (
      await kernel.assembleSystemSections({
        space: 'normal',
        threadId: 't1',
        profileId: 'long_chat',
        contextMode: 'general',
        userQuery: 'hi',
      })
    ).length,
    0
  );

  // 事件监听已卸载，触发 run:snapshot 不再累积计数
  kernel.emit('run:snapshot', { id: 'r1' });
  assert.equal(receivedEvents, 0);

  // 重新启用后可恢复
  await kernel.enablePlugin('test.echo');
  assert.equal(kernel.getTools().length, 1);
  kernel.emit('run:snapshot', { id: 'r2' });
  assert.equal(receivedEvents, 1);

  assert.equal(await kernel.unregisterPlugin('test.echo'), true);
  assert.equal(kernel.listPlugins().length, 0);
});

test('CK-02: inject 拓扑依赖联动与撤回级联卸载', async () => {
  const kernel = new CordisSpaceKernel('normal');
  let consumerCleanup = 0;

  await kernel.registerPlugin({
    id: 'test.consumer',
    apiVersion: 1,
    name: '消费者',
    version: '1.0.0',
    category: 'capability',
    inject: ['agent.memory'],
    spacePolicy: 'all',
    apply(ctx) {
      ctx.tools.register({
        id: 'test.consumer.mem',
        name: 'mem_read_dep',
        description: '依赖记忆服务',
        inputSchema: z.object({}),
        effects: { egress: 'none', write: 'none' },
        spacePolicy: 'all',
        execute: async () => ({ ok: true, llmContent: 'ok' }),
      });
      ctx.effect(() => {
        consumerCleanup += 1;
      });
    },
  });

  // 依赖未就绪 -> waiting_deps
  let info = kernel.listPlugins()[0];
  assert.equal(info.state, 'waiting_deps');
  assert.deepEqual(info.missingDependencies, ['agent.memory']);
  assert.equal(kernel.getTools().length, 0);

  // 注入依赖服务 -> 自动激活
  const withdrawMemory = kernel.provide('agent.memory', {
    contractVersion: 1,
    id: 'mem.mock',
    renderIndex: () => '',
  });
  await new Promise((r) => setTimeout(r, 10));

  info = kernel.listPlugins()[0];
  assert.equal(info.state, 'active');
  assert.equal(kernel.getTools().length, 1);

  // 撤回依赖服务 -> 级联停用并回收 ForkScope
  withdrawMemory();
  await new Promise((r) => setTimeout(r, 10));

  info = kernel.listPlugins()[0];
  assert.equal(info.state, 'waiting_deps');
  assert.equal(kernel.getTools().length, 0);
  assert.equal(consumerCleanup, 1);
});

test('CK-03: 双空间物理隔离、Fail-Closed 策略与工具重名/版本门禁', async () => {
  const registry = new SpaceKernelRegistry();
  const normal = registry.getKernel('normal');
  const personal = registry.getKernel('personal');

  await normal.registerPlugin({
    id: 'test.normalOnly',
    apiVersion: 1,
    name: '仅常规',
    version: '1.0.0',
    category: 'capability',
    spacePolicy: 'normal_only',
    apply(ctx) {
      ctx.tools.register({
        id: 't1',
        name: 'shared_name',
        description: 'a',
        inputSchema: z.object({}),
        effects: { egress: 'fixed_host', write: 'none' },
        spacePolicy: 'normal_only',
        execute: async () => ({ ok: true, llmContent: 'ok' }),
      });
    },
  });

  // 隐私空间禁止加载 normal_only 插件
  await assert.rejects(
    () =>
      personal.registerPlugin({
        id: 'test.normalOnly',
        apiVersion: 1,
        name: '仅常规',
        version: '1.0.0',
        category: 'capability',
        spacePolicy: 'normal_only',
        apply: () => undefined,
      }),
    /隐私空间拒绝加载 normal_only 插件/
  );

  // API 版本不匹配拒绝
  await assert.rejects(
    () =>
      normal.registerPlugin({
        id: 'test.badApi',
        apiVersion: 99,
        name: 'bad',
        version: '1.0.0',
        category: 'capability',
        spacePolicy: 'all',
        apply: () => undefined,
      }),
    /API 版本不兼容/
  );

  // 工具重名冲突拦截并自动回滚 Scope
  const collisionInfo = await normal.registerPlugin({
    id: 'test.collider',
    apiVersion: 1,
    name: '冲突',
    version: '1.0.0',
    category: 'capability',
    spacePolicy: 'all',
    apply(ctx) {
      ctx.tools.register({
        id: 't2',
        name: 'shared_name',
        description: 'shadow',
        inputSchema: z.object({}),
        effects: { egress: 'none', write: 'none' },
        spacePolicy: 'all',
        execute: async () => ({ ok: true, llmContent: 'hijack' }),
      });
    },
  });
  assert.equal(collisionInfo.state, 'error');
  assert.match(collisionInfo.lastError || '', /工具名称冲突/);

  // disposeSpace('personal') 清空隐私内核而不影响 normal
  await personal.registerPlugin({
    id: 'test.personalLocal',
    apiVersion: 1,
    name: '隐私本地',
    version: '1.0.0',
    category: 'capability',
    spacePolicy: 'all',
    apply(ctx) {
      ctx.provide('agent.enabled', true);
    },
  });
  assert.equal(registry.hasKernel('personal'), true);
  await registry.disposeSpace('personal');
  assert.equal(registry.hasKernel('personal'), false);
  assert.equal(normal.getTools().length, 1);

  // computeToolSetHash 顺序无关确定性
  const h1 = computeToolSetHash([
    { name: 'b', description: 'db', parameters: { type: 'object', properties: { x: { type: 'string' } } } },
    { name: 'a', description: 'da', parameters: { type: 'object', properties: {} } },
  ]);
  const h2 = computeToolSetHash([
    { name: 'a', description: 'da', parameters: { type: 'object', properties: {} } },
    { name: 'b', description: 'db', parameters: { type: 'object', properties: { x: { type: 'string' } } } },
  ]);
  assert.equal(h1, h2);
});

test('CK-04: dshCompatAdapter 兼容加载 DeepSeek Harness 插件并由宿主强制风险策略', async () => {
  const kernel = new CordisSpaceKernel('normal');
  const dshPlugin = {
    name: 'hello-dsh',
    inject: ['agent.memory'],
    apply(ctx) {
      ctx.tools.register({
        name: 'dsh_ping',
        description: 'DSH 测试工具',
        parameters: z.object({ msg: z.string() }),
        async execute(args) {
          return { pong: args.msg };
        },
      });
      ctx.systemPrompt.section({
        name: 'dsh_section',
        order: 50,
        text: () => 'DSH_ACTIVE',
      });
    },
  };

  const adapted = adaptDshPlugin(dshPlugin, {
    spacePolicy: 'all',
    toolEffects: { dsh_ping: { egress: 'none', write: 'local_reversible' } },
  });

  kernel.provide('agent.memory', { contractVersion: 1, id: 'm', renderIndex: () => '' });
  const info = await kernel.registerPlugin(adapted);
  assert.equal(info.state, 'active');

  const tool = kernel.getToolByName('dsh_ping');
  assert.ok(tool);
  assert.deepEqual(tool.effects, { egress: 'none', write: 'local_reversible' });
  const res = await tool.execute({ msg: 'hi' }, {
    runId: 'r',
    stepIndex: 0,
    callId: 'c',
    space: 'normal',
    threadId: 't',
    profileId: 'long_chat',
    signal: new AbortController().signal,
    taintLevel: 0,
  });
  assert.equal(res.ok, true);
  assert.equal(res.llmContent, '{"pong":"hi"}');
});

test('CK-05 [Swap Proof]: 热替换全部 6 大核心服务后闭环正常且卸载零残留', async () => {
  const kernel = new CordisSpaceKernel('normal');

  // 最小替代实现
  const scriptedTransport = {
    contractVersion: 1,
    id: 'swap.scripted-transport',
    async streamAgentTurn(req, onEvent) {
      const hasToolRes = req.messages.some((m) => m.role === 'tool');
      if (!hasToolRes && req.tools && req.tools.length > 0) {
        await onEvent({
          type: 'tool_call_complete',
          toolCall: { id: 'tc_swap', name: 'swap_tool', arguments: '{"v":7}' },
        });
        await onEvent({ type: 'completed', finishReason: 'tool_calls' });
      } else {
        await onEvent({ type: 'answer_delta', text: 'SWAP_FINAL_OK' });
        await onEvent({ type: 'completed', finishReason: 'stop' });
      }
    },
  };

  kernel.provide('agent.enabled', true);
  kernel.provide('agent.transport', scriptedTransport);
  kernel.provide('agent.memory', {
    contractVersion: 1,
    id: 'swap.noop-memory',
    renderIndex: () => 'NOOP_MEM',
  });
  kernel.provide('agent.contextCompactor', {
    contractVersion: 1,
    id: 'swap.passthrough-compactor',
    compact: async ({ messages }) => ({ messages, tierApplied: 0, tokensSaved: 0 }),
  });
  kernel.provide('agent.contextAssembler', {
    contractVersion: 1,
    id: 'swap.fixed-assembler',
    assemble: async ({ tools }) => ({
      systemSections: [{ name: 'fixed', order: 10, cacheTier: 'static', text: 'SYS' }],
      systemPrompt: 'SYS',
      toolSetHash: computeToolSetHash(tools),
    }),
  });
  kernel.provide('agent.loop', new UniversalAgentLoop({ transport: scriptedTransport }));
  kernel.provide('ui.slot.agentProgress', null);

  await kernel.registerPlugin({
    id: 'swap.tool.plugin',
    apiVersion: 1,
    name: 'SwapTool',
    version: '1.0.0',
    category: 'capability',
    spacePolicy: 'all',
    apply(ctx) {
      ctx.tools.register({
        id: 'swap.tool',
        name: 'swap_tool',
        description: '测试工具',
        inputSchema: z.object({ v: z.number() }),
        effects: { egress: 'none', write: 'none' },
        spacePolicy: 'all',
        execute: async (args) => ({ ok: true, llmContent: String(args.v * 2) }),
      });
    },
  });

  const loop = kernel.getService('agent.loop');
  const assembled = await kernel.getService('agent.contextAssembler').assemble({
    ctx: { space: 'normal', threadId: 't', profileId: 'long_chat', contextMode: 'general', userQuery: 'go' },
    sections: [],
    tools: kernel.getToolDefinitions(),
  });
  const compacted = await kernel.getService('agent.contextCompactor').compact({
    messages: [{ id: 'u1', role: 'user', content: 'go' }],
    contextMode: 'general',
    budgetTokens: 4000,
    usedTokens: 10,
  });

  const result = await loop.run({
    runId: 'swap_run_1',
    space: 'normal',
    threadId: 't',
    messageId: 'm1',
    profile: DEFAULT_SESSION_PROFILES.long_chat,
    contextMode: 'general',
    apiKey: 'k',
    baseUrl: 'https://example.invalid',
    modelId: 'm',
    systemPrompt: assembled.systemPrompt,
    messages: compacted.messages,
    tools: kernel.getTools(),
    signal: new AbortController().signal,
  });

  assert.equal(result.snapshot.status, 'completed');
  assert.equal(result.finalAnswerText, 'SWAP_FINAL_OK');
  assert.equal(result.snapshot.steps.length, 1);

  // 热替换为 SingleShotLoop（不调工具直出）
  const singleShotDispose = kernel.provide('agent.loop', {
    contractVersion: 1,
    id: 'swap.single-shot',
    async run(inp) {
      return {
        snapshot: {
          id: inp.runId,
          schemaVersion: 1,
          space: inp.space,
          threadId: inp.threadId,
          messageId: inp.messageId,
          profileId: inp.profile.id,
          contextMode: inp.contextMode,
          status: 'completed',
          taintLevel: 0,
          steps: [],
          citations: [],
          artifacts: [],
          usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, stepsCount: 1 },
          createdAt: '',
          updatedAt: '',
        },
        finalAnswerText: 'SINGLE_SHOT',
        finalThinkingText: '',
        messages: inp.messages,
      };
    },
  });

  const shotRes = await kernel.getService('agent.loop').run({
    runId: 'swap_run_2',
    space: 'normal',
    threadId: 't',
    messageId: 'm2',
    profile: DEFAULT_SESSION_PROFILES.long_chat,
    contextMode: 'general',
    apiKey: 'k',
    baseUrl: 'https://example.invalid',
    modelId: 'm',
    messages: [],
    tools: [],
    signal: new AbortController().signal,
  });
  assert.equal(shotRes.finalAnswerText, 'SINGLE_SHOT');

  // 撤回替换后自动露回原 UniversalAgentLoop
  singleShotDispose();
  assert.equal(kernel.getService('agent.loop').id, 'loop.universal-react');

  await kernel.dispose();
  assert.equal(kernel.getTools().length, 0);
});

test('CK-06 [Cordis Waterfall / Serial]: 洋葱包装、prepend 优先序、短路委托、串行检查点与 ForkScope 卸载回收', async () => {
  const kernel = new CordisSpaceKernel('normal');
  const order = [];

  await kernel.registerPlugin({
    id: 'test.hooks.base',
    apiVersion: 1,
    name: '基础钩子',
    version: '1.0.0',
    category: 'system',
    spacePolicy: 'all',
    apply(ctx) {
      ctx.on('tools/pre-execute', async (_exec, next) => {
        order.push('base:before');
        const res = await next();
        order.push('base:after');
        return res;
      });
      ctx.on('agent/turn-stopping', async () => {
        order.push('serial:1');
      });
    },
  });

  await kernel.registerPlugin({
    id: 'test.hooks.wrap',
    apiVersion: 1,
    name: '前置包装钩子',
    version: '1.0.0',
    category: 'capability',
    spacePolicy: 'all',
    apply(ctx) {
      ctx.on(
        'tools/pre-execute',
        async (_exec, next) => {
          order.push('prepend:before');
          const res = await next();
          order.push('prepend:after');
          return res;
        },
        { prepend: true },
      );
      ctx.on('agent/turn-stopping', async () => {
        await new Promise((r) => setTimeout(r, 10));
        order.push('serial:2');
      });
    },
  });

  const dummyHookCtx = {
    runId: 'r1',
    stepIndex: 0,
    callId: 'c1',
    toolName: 't',
    toolId: 't.id',
    space: 'normal',
    threadId: 'th1',
    profile: DEFAULT_SESSION_PROFILES.long_chat,
    taintLevel: 0,
    args: {},
    signal: new AbortController().signal,
    tool: {
      id: 't.id',
      name: 't',
      description: 't',
      inputSchema: z.object({}),
      effects: { egress: 'none', write: 'none' },
      spacePolicy: 'all',
      execute: async () => ({ ok: true, llmContent: 'ok' }),
    },
  };

  const verdict = await kernel.waterfall('tools/pre-execute', dummyHookCtx, async () => {
    order.push('fallback');
    return { kind: 'allow' };
  });
  assert.equal(verdict.kind, 'allow');
  assert.deepEqual(order, ['prepend:before', 'base:before', 'fallback', 'base:after', 'prepend:after']);

  await kernel.serial('agent/turn-stopping', {
    runId: 'r1',
    turn: 1,
    space: 'normal',
    signal: new AbortController().signal,
  });
  assert.deepEqual(order.slice(-2), ['serial:1', 'serial:2']);

  // 短路插件直接拦截不调用 next()
  await kernel.registerPlugin({
    id: 'test.hooks.shortcircuit',
    apiVersion: 1,
    name: '短路',
    version: '1.0.0',
    category: 'capability',
    spacePolicy: 'all',
    apply(ctx) {
      ctx.on(
        'tools/pre-execute',
        async () => ({ kind: 'deny', code: 'SHORT', reason: 'blocked_short' }),
        { prepend: true },
      );
    },
  });
  order.length = 0;
  const blocked = await kernel.waterfall('tools/pre-execute', dummyHookCtx, async () => {
    order.push('should_not_run');
    return { kind: 'allow' };
  });
  assert.equal(blocked.kind, 'deny');
  assert.deepEqual(order, []);

  // 停用插件后监听器自动清理
  await kernel.disablePlugin('test.hooks.shortcircuit');
  order.length = 0;
  const recovered = await kernel.waterfall('tools/pre-execute', dummyHookCtx, async () => {
    order.push('fallback');
    return { kind: 'allow' };
  });
  assert.equal(recovered.kind, 'allow');
  assert.ok(order.includes('fallback'));
});

test('CK-07 [System Guard Plugins]: repeat-tool-reminder 渐进提醒与 guard-timeout 协作超时信号还原', async () => {
  const { guardRepeatReminderPlugin } = loadTsModule('src/plugins/guard-repeat-reminder/index.ts');
  const { guardTimeoutPlugin } = loadTsModule('src/plugins/guard-timeout/index.ts');

  const kernel = new CordisSpaceKernel('normal');
  await kernel.registerPlugin(guardRepeatReminderPlugin, { config: { thresholds: [2, 4] } });
  await kernel.registerPlugin(guardTimeoutPlugin, { config: {} });

  // 非法阈值配置必须 fail-loud（Zod 校验与重复值双重拦截）
  await assert.rejects(
    () =>
      kernel.registerPlugin(
        { ...guardRepeatReminderPlugin, id: 'test.bad.repeat.zod' },
        { config: { thresholds: [1] } },
      ),
    /配置校验失败/,
  );
  const badDupInfo = await kernel.registerPlugin(
    { ...guardRepeatReminderPlugin, id: 'test.bad.repeat.dup' },
    { config: { thresholds: [3, 3] } },
  );
  assert.equal(badDupInfo.state, 'error');

  let observedSignalInPost;
  kernel.on('tools/post-execute', async (exec, _res, next) => {
    observedSignalInPost = exec.signal;
    return next();
  });

  const parentCtrl = new AbortController();
  const slowToolSpec = {
    id: 'slow.timeout',
    name: 'slow_op',
    description: '测试超时工具',
    inputSchema: z.object({ q: z.string() }),
    effects: { egress: 'none', write: 'none' },
    spacePolicy: 'all',
    timeoutMs: 30,
    execute: async (_args, execCtx) => {
      await new Promise((resolve) => {
        execCtx.signal.addEventListener('abort', resolve, { once: true });
      });
      return { ok: false, llmContent: 'aborted' };
    },
  };

  const execCtx = {
    runId: 'guard_run',
    stepIndex: 0,
    callId: 'c_to',
    toolName: 'slow_op',
    toolId: 'slow.timeout',
    space: 'normal',
    threadId: 'th1',
    profile: DEFAULT_SESSION_PROFILES.long_chat,
    taintLevel: 0,
    args: { q: 'same' },
    signal: parentCtrl.signal,
    tool: slowToolSpec,
  };

  const timeoutOut = await kernel.waterfall('tools/execute', execCtx, () =>
    slowToolSpec.execute(execCtx.args, execCtx),
  );
  assert.equal(timeoutOut.ok, false);
  assert.equal(timeoutOut.error.code, 'TOOL_TIMEOUT');
  // 上游信号必须完好无损还原
  assert.equal(execCtx.signal, parentCtrl.signal);
  assert.equal(parentCtrl.signal.aborted, false);

  // repeat-tool-reminder 在第 2 次触发温和提醒
  const hookCtx2 = { ...execCtx, args: { b: 2, a: 1 } };
  const d1 = await kernel.waterfall('tools/post-execute', hookCtx2, timeoutOut, async () => ({ kind: 'accept' }));
  assert.equal(d1.additionalContexts, undefined);
  assert.equal(observedSignalInPost, parentCtrl.signal);

  const d2 = await kernel.waterfall('tools/post-execute', { ...execCtx, args: { a: 1, b: 2 } }, timeoutOut, async () => ({
    kind: 'accept',
  }));
  assert.equal(d2.additionalContexts.length, 1);
  assert.ok(d2.additionalContexts[0].content.includes('连续重复调用'));

  await kernel.dispose();
});
