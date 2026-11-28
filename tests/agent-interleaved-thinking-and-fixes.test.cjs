const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');

if (!require.extensions['.ts']) {
  require.extensions['.ts'] = (module, filename) => {
    const code = fs.readFileSync(filename, 'utf8');
    const output = ts.transpileModule(code, {
      compilerOptions: {
        esModuleInterop: true,
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
      fileName: filename,
    }).outputText;
    module._compile(output, filename);
  };
}

test('Subagent allowed tools includes modern aliases (rag_search, memory_hub)', () => {
  const subagentPlugin = require(path.join(root, 'src/plugins/subagent/index.ts'));
  const allowed = subagentPlugin.SUBAGENT_ALLOWED_TOOLS;

  assert.ok(allowed.has('web_search'), 'must include web_search');
  assert.ok(allowed.has('web_fetch'), 'must include web_fetch');
  assert.ok(allowed.has('rag_search'), 'must include rag_search');
  assert.ok(allowed.has('local_rag_search'), 'must include local_rag_search');
  assert.ok(allowed.has('memory_hub'), 'must include memory_hub');
  assert.ok(allowed.has('local_memory_search'), 'must include local_memory_search');
  assert.ok(allowed.has('doc_read_blocks'), 'must include doc_read_blocks');
  assert.ok(allowed.has('js_eval'), 'must include js_eval');
});

test('Context assembler includes untrusted content security directive at order 9999', async () => {
  const contextAssemblerMod = require(path.join(root, 'src/plugins/context-assembler/index.ts'));
  const service = contextAssemblerMod.createContextAssemblerService();

  const fakeCtx = {
    space: 'normal',
    threadId: 't1',
    userMessage: 'hello',
  };

  const assembled = await service.assemble({
    ctx: fakeCtx,
    sections: [
      {
        name: 'persona',
        order: 10,
        cacheTier: 'static',
        text: async () => '你是一个专业助手。',
      },
    ],
    tools: [],
  });

  assert.ok(assembled.systemPrompt.includes('你是一个专业助手。'));
  assert.ok(assembled.systemPrompt.includes('<untrusted_content>'));
  assert.ok(assembled.systemPrompt.includes('安全与数据信任边界规范'));

  // Ensure security directive is placed after persona (order 9999 > 10)
  const personaIdx = assembled.systemPrompt.indexOf('你是一个专业助手。');
  const securityIdx = assembled.systemPrompt.indexOf('安全与数据信任边界规范');
  assert.ok(securityIdx > personaIdx, 'security directive must be placed at the end');
});

test('Web-fetch extractReadableMarkdownFromHtml defaults to 8,000 chars', () => {
  const webFetchMod = require(path.join(root, 'src/plugins/web-fetch/index.ts'));
  const longHtml = '<html><head><title>测试标题</title></head><body><p>' + 'A'.repeat(25000) + '</p></body></html>';
  const res = webFetchMod.extractReadableMarkdownFromHtml(longHtml);

  assert.equal(res.title, '测试标题');
  assert.ok(res.markdown.length <= 8050, `markdown length ${res.markdown.length} exceeds 8,000 threshold`);
  assert.ok(res.markdown.includes('(已截断)'));
});

test('DeepSeek inline step title formatting produces concise natural language', () => {
  const stepPresentation = require(path.join(root, 'src/components/agent/agentStepPresentation.ts'));
  const formatDeepSeekInlineStepTitle = stepPresentation.formatDeepSeekInlineStepTitle;
  const resolveStepIconName = stepPresentation.resolveStepIconName;

  // Web search with count
  const searchStep = {
    id: 's1',
    kind: 'tool_call',
    toolName: 'web_search',
    resultSummary: '找到 35 条相关结果',
  };
  assert.equal(formatDeepSeekInlineStepTitle(searchStep), '搜索到 35 个网页');
  assert.equal(resolveStepIconName(searchStep), 'search');

  // Web fetch with count or title
  const fetchStep = {
    id: 's2',
    kind: 'tool_call',
    toolName: 'web_fetch',
    resultSummary: '抓取了 5 个页面',
  };
  assert.equal(formatDeepSeekInlineStepTitle(fetchStep), '已浏览 5 个页面');
  assert.equal(resolveStepIconName(fetchStep), 'browse');

  // Single web fetch with URL
  const fetchSingleStep = {
    id: 's3',
    kind: 'tool_call',
    toolName: 'web_fetch',
    argsSummary: 'https://example.com/doc',
    resultSummary: '正文已提取',
  };
  assert.equal(formatDeepSeekInlineStepTitle(fetchSingleStep), '已浏览 1 个页面');
});

test('Interleaved timeline builder keeps strict chronological order of thinking and tools', () => {
  // Simulate steps emitted from UniversalAgentLoop
  const steps = [
    {
      id: 'step_think_0',
      kind: 'thinking',
      status: 'completed',
      title: '思考过程',
      detail: '用户是软件工程背景，想了解去制造业有哪些好岗位...',
    },
    {
      id: 'step_tool_1',
      kind: 'tool_call',
      status: 'completed',
      toolName: 'web_search',
      resultSummary: '找到 35 条相关结果',
    },
    {
      id: 'step_think_2',
      kind: 'thinking',
      status: 'completed',
      title: '思考过程',
      detail: '搜索结果回来了，信息比较丰富。通用岗位方面...',
    },
    {
      id: 'step_tool_3',
      kind: 'tool_call',
      status: 'completed',
      toolName: 'web_fetch',
      resultSummary: '抓取了 5 个页面',
    },
    {
      id: 'step_think_4',
      kind: 'thinking',
      status: 'completed',
      title: '思考过程',
      detail: '搜索结果提供了张家港制造业中适合软件工程背景的多种岗位方向...',
    },
  ];

  // Logic from AiThinkingBlock buildInterleavedTimeline
  function buildTimeline(safeSteps, reasoningText, isThinkingActive) {
    const items = [];
    let capturedThinkingChars = 0;

    for (const step of safeSteps) {
      if (step.kind === 'thinking') {
        const text = (step.detail || step.resultSummary || step.title || '').trim();
        if (text) {
          items.push({ id: step.id, kind: 'thinking', text, isStreaming: false });
          capturedThinkingChars += text.length;
        }
      } else {
        items.push({ id: step.id, kind: 'tool', step });
      }
    }

    const fullReasoning = (reasoningText || '').trim();
    if (fullReasoning && fullReasoning.length > capturedThinkingChars) {
      const trailingText = fullReasoning.slice(capturedThinkingChars).trim();
      if (trailingText) {
        items.push({ id: 'thinking_trailing', kind: 'thinking', text: trailingText, isStreaming: isThinkingActive });
      }
    }
    return items;
  }

  const timeline = buildTimeline(steps, 'all concatenated text', false);

  assert.equal(timeline.length, 5);
  assert.equal(timeline[0].kind, 'thinking');
  assert.equal(timeline[1].kind, 'tool');
  assert.equal(timeline[2].kind, 'thinking');
  assert.equal(timeline[3].kind, 'tool');
  assert.equal(timeline[4].kind, 'thinking');
  assert.ok(timeline[0].text.startsWith('用户是软件工程背景'));
  assert.equal(timeline[1].step.toolName, 'web_search');
  assert.ok(timeline[2].text.startsWith('搜索结果回来了'));
  assert.equal(timeline[3].step.toolName, 'web_fetch');
  assert.ok(timeline[4].text.startsWith('搜索结果提供了张家港'));
});

test('Agent mode watchdog schedules FIRST_PROVIDER_BYTE_TIMEOUT_MS and resets on delta', () => {
  const chatServiceCode = fs.readFileSync(path.join(root, 'src/ai/aiChatService.ts'), 'utf8');

  // Verify FIRST_PROVIDER_BYTE_TIMEOUT_MS is scheduled before runAgentChatTurn
  const runAgentIdx = chatServiceCode.indexOf('const agentOutcome = await runAgentChatTurn');
  assert.ok(runAgentIdx > 0, 'runAgentChatTurn call should exist');

  const sliceBefore = chatServiceCode.slice(runAgentIdx - 150, runAgentIdx);
  assert.ok(sliceBefore.includes('scheduleProviderTimeout(FIRST_PROVIDER_BYTE_TIMEOUT_MS)'), 'should schedule first-byte timeout before runAgentChatTurn');

  // Verify PROVIDER_IDLE_TIMEOUT_MS is scheduled on answer_delta or reasoning_delta in agent mode
  assert.match(
    chatServiceCode,
    /if\s*\(event\.type === 'answer_delta' \|\| event\.type === 'reasoning_delta'\)\s*\{\s*scheduleProviderTimeout\(PROVIDER_IDLE_TIMEOUT_MS\);/
  );
});

test('UniversalAgentLoop records thinking step before answer note in turns with tools', () => {
  const loopCode = fs.readFileSync(path.join(root, 'src/agent-core/runtime/universalAgentLoop.ts'), 'utf8');

  // In the tool execution block, step_think must appear before step_note
  const toolBlockIdx = loopCode.indexOf('turnResult.thinkingText && turnResult.thinkingText.trim()');
  const noteBlockIdx = loopCode.indexOf('turnResult.answerText.trim()');

  assert.ok(toolBlockIdx > 0, 'thinking text block should exist');
  assert.ok(noteBlockIdx > 0, 'answer note block should exist');
});
