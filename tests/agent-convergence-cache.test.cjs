/**
 * Agent 收敛步缓存保护与防 400 协议缺失自动化测试
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { z } = require('zod');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const { UniversalAgentLoop } = loadTsModule('src/agent-core/runtime/universalAgentLoop.ts');
const { DEFAULT_SESSION_PROFILES } = loadTsModule('src/agent-core/kernel/types.ts');

function createEchoTool(overrides = {}) {
  return {
    id: overrides.id ?? 'test.search',
    name: overrides.name ?? 'web_search',
    description: '测试工具',
    inputSchema: overrides.inputSchema ?? z.object({ query: z.string().optional() }),
    effects: overrides.effects ?? { egress: 'none', write: 'none' },
    spacePolicy: overrides.spacePolicy ?? 'all',
    idempotent: overrides.idempotent ?? true,
    execute: overrides.execute ?? (async (args) => ({ ok: true, llmContent: `res:${args?.query ?? ''}` })),
  };
}

const mockTool1 = createEchoTool({ name: 'search_database', description: '搜索数据库' });
const mockTool2 = createEchoTool({ name: 'fetch_weather', description: '获取天气' });

test('Conv-01: 收敛步依然保持全量 toolDefs 声明对齐 (KV Cache 前缀保护)', async () => {
  let capturedToolsInSteps = [];

  const transport = {
    contractVersion: 1,
    id: 'mock.conv.tools',
    async streamAgentTurn(req, onEvent) {
      capturedToolsInSteps.push(req.tools ? req.tools.map((t) => t.name) : []);
      // 直接输出自然语言完成回复
      await onEvent({ type: 'answer_delta', text: '收敛阶段自然语言总结。' });
      await onEvent({ type: 'completed', finishReason: 'stop' });
    },
  };

  const customProfile = {
    ...DEFAULT_SESSION_PROFILES.fast_action,
    maxSteps: 1,
  };

  const loop = new UniversalAgentLoop({ transport });
  const result = await loop.run({
    runId: 'conv_run_01',
    space: 'normal',
    threadId: 't1',
    messageId: 'm1',
    profile: customProfile,
    contextMode: 'general',
    apiKey: 'mock-key',
    baseUrl: 'https://api.mock.test',
    modelId: 'mock-model',
    signal: new AbortController().signal,
    messages: [{ id: 'u1', role: 'user', content: '总结下任务' }],
    tools: [mockTool1, mockTool2],
  });

  assert.equal(result.snapshot.status, 'completed');
  assert.equal(capturedToolsInSteps.length, 1);
  // 关键断言：即使该步为单步完成，向模型发送的 tools 声明仍必须包含全量工具，严禁清空为 []
  assert.deepEqual(capturedToolsInSteps[0], ['search_database', 'fetch_weather']);
});

test('Conv-02: 收敛步并发多个 tool_calls 时为每一个 id 合成回执 (杜绝 400 missing tool_call_id)', async () => {
  let stepCallCount = 0;
  let retryReqMessages = null;

  const transport = {
    contractVersion: 1,
    id: 'mock.conv.parallel_tools',
    async streamAgentTurn(req, onEvent) {
      stepCallCount += 1;
      if (stepCallCount === 1) {
        // 第一轮：正常调用工具
        await onEvent({
          type: 'tool_call_complete',
          toolCall: { id: 'call_initial', name: 'search_database', arguments: '{"query":"init"}' },
        });
        await onEvent({ type: 'completed', finishReason: 'tool_calls' });
      } else if (stepCallCount === 2) {
        // 第二轮：此时已达 maxSteps(1)，进入收敛拦截！模型并发输出了 2 个 tool_call 且无正文
        await onEvent({
          type: 'tool_call_complete',
          toolCall: { id: 'call_abc_1', name: 'search_database', arguments: '{"query":"pixory"}' },
        });
        await onEvent({
          type: 'tool_call_complete',
          toolCall: { id: 'call_xyz_2', name: 'fetch_weather', arguments: '{"city":"beijing"}' },
        });
        await onEvent({ type: 'completed', finishReason: 'tool_calls' });
      } else {
        // 第三轮（最后一次尾部收敛生成）：捕获传入的 messages 列表
        retryReqMessages = req.messages;
        await onEvent({ type: 'answer_delta', text: '已综合已知全部信息给出最终结论。' });
        await onEvent({ type: 'completed', finishReason: 'stop' });
      }
    },
  };

  // maxSteps: 1 使得 step 1 (第 2 次 streamTurn) 时 stepIdx >= maxSteps，触发 allowTools = false
  const customProfile = {
    ...DEFAULT_SESSION_PROFILES.fast_action,
    maxSteps: 1,
  };

  const loop = new UniversalAgentLoop({ transport });
  const result = await loop.run({
    runId: 'conv_run_02',
    space: 'normal',
    threadId: 't1',
    messageId: 'm1',
    profile: customProfile,
    contextMode: 'general',
    apiKey: 'mock-key',
    baseUrl: 'https://api.mock.test',
    modelId: 'mock-model',
    signal: new AbortController().signal,
    messages: [{ id: 'u1', role: 'user', content: '执行任务' }],
    tools: [mockTool1, mockTool2],
  });

  assert.equal(result.snapshot.status, 'completed');
  assert.equal(stepCallCount, 3, '正常 1 步 + 收敛拦截 1 步 + 尾部生成 1 步 = 3 次');
  assert.ok(retryReqMessages, '第三步应该收到了消息历史');

  // 关键断言：消息列表中必须对两个并发的 tool_call_id 分别有 tool 角色的拒绝回执
  const toolReceipt1 = retryReqMessages.find((m) => m.role === 'tool' && m.toolCallId === 'call_abc_1');
  const toolReceipt2 = retryReqMessages.find((m) => m.role === 'tool' && m.toolCallId === 'call_xyz_2');

  assert.ok(toolReceipt1, '必须包含 call_abc_1 的拒绝回执');
  assert.ok(toolReceipt2, '必须包含 call_xyz_2 的拒绝回执');
  assert.match(toolReceipt1.content, /系统收敛拦截/);
  assert.match(toolReceipt2.content, /系统收敛拦截/);
});

test('Conv-03: 二次硬熔断生效（重试后依然吐 tool_calls 则触发降级，防死循环）', async () => {
  let stepCallCount = 0;

  const transport = {
    contractVersion: 1,
    id: 'mock.conv.infinite_loop_probe',
    async streamAgentTurn(req, onEvent) {
      stepCallCount += 1;
      if (stepCallCount === 1) {
        // 第一轮：正常调用工具
        await onEvent({
          type: 'tool_call_complete',
          toolCall: { id: 'call_initial', name: 'search_database', arguments: '{"query":"init"}' },
        });
        await onEvent({ type: 'completed', finishReason: 'tool_calls' });
      } else {
        // 模拟极端顽固模型：在收敛步及尾部重试步中，连续仅吐 tool_call 且无正文
        await onEvent({
          type: 'tool_call_complete',
          toolCall: { id: `call_stubborn_${stepCallCount}`, name: 'search_database', arguments: '{}' },
        });
        await onEvent({ type: 'completed', finishReason: 'tool_calls' });
      }
    },
  };

  const customProfile = {
    ...DEFAULT_SESSION_PROFILES.fast_action,
    maxSteps: 1,
  };

  const loop = new UniversalAgentLoop({ transport });
  const result = await loop.run({
    runId: 'conv_run_03',
    space: 'normal',
    threadId: 't1',
    messageId: 'm1',
    profile: customProfile,
    contextMode: 'general',
    apiKey: 'mock-key',
    baseUrl: 'https://api.mock.test',
    modelId: 'mock-model',
    signal: new AbortController().signal,
    messages: [{ id: 'u1', role: 'user', content: '执行任务' }],
    tools: [mockTool1],
  });

  // 关键断言：最多执行 3 次（正常 1 次 + 收敛拦截 1 次 + 尾部 Grace Retry 1 次），随后二次硬熔断终止，严禁第 4 次调用
  assert.equal(stepCallCount, 3);
  assert.equal(result.snapshot.status, 'completed');
  assert.match(result.finalAnswerText, /受步骤上限约束未能生成更进一步文本/);
});

test('Conv-04: 伴聊人设保护：仅有 reasoning/thinking 输出时严禁泄露 CoT 到 finalText', async () => {
  const transport = {
    contractVersion: 1,
    id: 'mock.cot_leak_probe',
    async streamAgentTurn(req, onEvent) {
      // 模拟推理模型仅吐出内部思考，未输出正式 answer
      await onEvent({ type: 'thinking_delta', text: '【内部思考：用户似乎心情不好，我应当以角色设定安慰他...】' });
      await onEvent({ type: 'completed', finishReason: 'stop' });
    },
  };

  const loop = new UniversalAgentLoop({ transport });
  const result = await loop.run({
    runId: 'conv_run_04',
    space: 'normal',
    threadId: 't1',
    messageId: 'm1',
    profile: DEFAULT_SESSION_PROFILES.long_chat,
    contextMode: 'general',
    apiKey: 'mock-key',
    baseUrl: 'https://api.mock.test',
    modelId: 'mock-deepseek-r1',
    signal: new AbortController().signal,
    messages: [{ id: 'u1', role: 'user', content: '在吗' }],
    tools: [],
  });

  assert.equal(result.snapshot.status, 'completed');
  // 关键断言：finalAnswerText 为空或不包含内部思考内容，而内部思考被严格隔离在 finalThinkingText 中
  assert.ok(!result.finalAnswerText || !result.finalAnswerText.includes('内部思考'));
  assert.ok(result.finalThinkingText.includes('内部思考'));
});
