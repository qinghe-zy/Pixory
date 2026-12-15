const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
require.extensions['.ts'] = function compile(module, filename) {
  module._compile(
    ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: {
        esModuleInterop: true,
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText,
    filename,
  );
};

const {
  buildAgentInlineRenderSegments,
  extractLinearVisibleMarkdownText,
  parseOrderedInlineSegments,
  sliceOrderedInlineSegmentsByVisibleChars,
} = require(path.join(root, 'src/services/sandbox/inlineContentSegments.ts'));

const SAMPLE_HTML_GAME = [
  '<!DOCTYPE html>',
  '<html>',
  '<head><title>星际弹球</title><style>body{margin:0;background:#111;}</style></head>',
  '<body>',
  '<canvas id="game" width="400" height="600"></canvas>',
  '<script>',
  Array.from({ length: 40 }, (_, i) => `const line${i} = ${i};`).join('\n'),
  '</script>',
  '</body>',
  '</html>',
].join('\n');

const SAMPLE_SVG_CHART = [
  '<?xml version="1.0"?>',
  '<svg viewBox="0 0 200 100" xmlns="http://www.w3.org/2000/svg">',
  '<rect x="10" y="10" width="180" height="80" fill="#222" />',
  '<circle cx="100" cy="50" r="30" fill="#6366f1" />',
  '</svg>',
].join('\n');

test('parseOrderedInlineSegments preserves multi-sandbox sandwich order and ignores raw code bytes in visible text (Patch #2C)', () => {
  const fullContent = [
    '这是前置说明文字。',
    '',
    '```html',
    SAMPLE_HTML_GAME,
    '```',
    '',
    '中间过渡说明。',
    '',
    '```svg',
    SAMPLE_SVG_CHART,
    '```',
    '',
    '最后的操作指南总结。',
  ].join('\n');

  const parsed = parseOrderedInlineSegments(fullContent, false, 'msg-1');
  assert.equal(parsed.hasInlineCard, true);
  assert.deepEqual(
    parsed.segments.map((s) => s.kind),
    ['markdown', 'sandbox', 'markdown', 'sandbox', 'markdown'],
  );
  assert.equal(parsed.segments[0].text.trim(), '这是前置说明文字。');
  assert.equal(parsed.segments[1].sandbox.title, '星际弹球');
  assert.equal(parsed.segments[2].text.trim(), '中间过渡说明。');
  assert.equal(parsed.segments[3].sandbox.language, 'svg');
  assert.equal(parsed.segments[4].text.trim(), '最后的操作指南总结。');

  // Patch #2C: visible markdown length must exclude the 1000+ chars of hidden HTML/SVG code
  const visibleOnly = extractLinearVisibleMarkdownText(parsed.segments);
  assert.equal(
    visibleOnly.replace(/\s+/g, ''),
    '这是前置说明文字。中间过渡说明。最后的操作指南总结。',
  );
  assert.ok(visibleOnly.length < 40);
  assert.ok(fullContent.length > 500);
});

test('sliceOrderedInlineSegmentsByVisibleChars enforces single linear cursor and frozenVisibleChars alignment (Patch #2A)', () => {
  const fullContent = [
    '先看这段十个字的说明',
    '',
    '```html',
    SAMPLE_HTML_GAME,
    '```',
    '',
    '这是沙箱之后的十个字',
  ].join('\n');

  const parsed = parseOrderedInlineSegments(fullContent, false, 'msg-2');
  const preLen = parsed.segments[0].text.length;

  // Before preText completes: sandbox and postText must NOT appear yet
  const midPre = sliceOrderedInlineSegmentsByVisibleChars(parsed.segments, 4);
  assert.deepEqual(midPre.map((s) => s.kind), ['markdown']);
  assert.equal(midPre[0].text.length, 4);

  // Exactly when preText finishes: sandbox appears, postText not started yet
  const atBoundary = sliceOrderedInlineSegmentsByVisibleChars(parsed.segments, preLen);
  assert.deepEqual(atBoundary.map((s) => s.kind), ['markdown', 'sandbox']);
  assert.equal(atBoundary[0].text, parsed.segments[0].text);

  // After preText + 5 chars: postText reveals 5 chars below sandbox
  const midPost = sliceOrderedInlineSegmentsByVisibleChars(parsed.segments, preLen + 5);
  assert.deepEqual(midPost.map((s) => s.kind), ['markdown', 'sandbox', 'markdown']);
  assert.equal(midPost[2].text.length, 5);
});

test('parseOrderedInlineSegments preserves [DOCUMENT] inline ordering', () => {
  const content = '前文介绍\n\n[DOCUMENT: 季度报告]\n正文内容第一段\n[/DOCUMENT]\n\n后文总结建议';
  const parsed = parseOrderedInlineSegments(content, false, 'msg-doc');
  assert.equal(parsed.hasInlineCard, true);
  assert.deepEqual(
    parsed.segments.map((s) => s.kind),
    ['markdown', 'document', 'markdown'],
  );
  assert.equal(parsed.segments[0].text.trim(), '前文介绍');
  assert.equal(parsed.segments[1].document.title, '季度报告');
  assert.equal(parsed.segments[1].document.status, 'ready');
  assert.equal(parsed.segments[2].text.trim(), '后文总结建议');
});

test('buildAgentInlineRenderSegments keeps immutable part.id across draft->persisted and places post-text below sandbox (Patch #2B)', () => {
  const streamingRun = {
    id: 'run-1',
    threadId: 't-1',
    assistantMessageId: 'm-1',
    status: 'running',
    steps: [],
    citations: [],
    artifacts: [],
    contentParts: [
      { id: 'part_text_0', kind: 'text', text: '我来为你做一个可视化仪表盘：', order: 0 },
      { id: 'part_art_0_0', kind: 'artifact', callId: 'call_1', order: 1 },
    ],
    streamingArtifactDraft: {
      callId: 'call_1',
      partId: 'part_art_0_0',
      toolName: 'artifact_create',
      kind: 'sandbox_html',
      title: '收益仪表盘',
      code: SAMPLE_HTML_GAME,
      lineCount: 15,
    },
    startedAt: 1,
  };

  const duringStream = buildAgentInlineRenderSegments({
    agentRun: streamingRun,
    liveText: '我来为你做一个可视化仪表盘：',
    messageId: 'm-1',
    isMessageStreaming: true,
  });
  assert.ok(duringStream);
  assert.deepEqual(duringStream.map((s) => s.kind), ['markdown', 'sandbox']);
  assert.equal(duringStream[1].id, 'part_art_0_0');
  assert.equal(duringStream[1].sandbox.streaming, true);

  // Now tool finishes and model writes post-sandbox explanation
  const persistedRun = {
    ...streamingRun,
    status: 'running',
    streamingArtifactDraft: null,
    artifacts: [
      {
        id: 'art_db_999',
        kind: 'sandbox_html',
        title: '收益仪表盘',
        mimeType: 'text/html',
        metadata: { code: SAMPLE_HTML_GAME, lineCount: 15 },
      },
    ],
    contentParts: [
      { id: 'part_text_0', kind: 'text', text: '我来为你做一个可视化仪表盘：', order: 0 },
      { id: 'part_art_0_0', kind: 'artifact', artifactId: 'art_db_999', callId: 'call_1', order: 1 },
    ],
  };

  const afterToolWithLivePost = buildAgentInlineRenderSegments({
    agentRun: persistedRun,
    liveText: '我来为你做一个可视化仪表盘：\n\n你可以点击左上角切换时间周期。',
    messageId: 'm-1',
    isMessageStreaming: true,
  });
  assert.ok(afterToolWithLivePost);
  assert.deepEqual(
    afterToolWithLivePost.map((s) => s.kind),
    ['markdown', 'sandbox', 'markdown'],
  );
  // Immutable part.id preserved -> zero WebView remount flash!
  assert.equal(afterToolWithLivePost[1].id, 'part_art_0_0');
  assert.equal(afterToolWithLivePost[1].sandbox.streaming, false);
  assert.equal(afterToolWithLivePost[2].text, '你可以点击左上角切换时间周期。');
});

test('buildAgentInlineRenderSegments handles consecutive artifacts and returns null for legacy snapshots without contentParts', () => {
  const multiArtRun = {
    id: 'run-2',
    threadId: 't-1',
    assistantMessageId: 'm-2',
    status: 'completed',
    steps: [],
    citations: [],
    artifacts: [
      { id: 'a1', kind: 'sandbox_html', title: '作品一', mimeType: 'text/html', metadata: { code: SAMPLE_HTML_GAME } },
      { id: 'a2', kind: 'sandbox_svg', title: '作品二', mimeType: 'image/svg+xml', metadata: { code: SAMPLE_SVG_CHART } },
    ],
    contentParts: [
      { id: 'part_art_0_0', kind: 'artifact', artifactId: 'a1', order: 0 },
      { id: 'part_art_0_1', kind: 'artifact', artifactId: 'a2', order: 1 },
    ],
    startedAt: 1,
  };
  const segs = buildAgentInlineRenderSegments({
    agentRun: multiArtRun,
    liveText: '',
    messageId: 'm-2',
    isMessageStreaming: false,
  });
  assert.ok(segs);
  assert.deepEqual(segs.map((s) => [s.kind, s.id]), [
    ['sandbox', 'part_art_0_0'],
    ['sandbox', 'part_art_0_1'],
  ]);

  // Legacy snapshots without contentParts return null so AiMessageBubble falls back cleanly
  const legacyRun = { ...multiArtRun, contentParts: undefined };
  const legacySegs = buildAgentInlineRenderSegments({
    agentRun: legacyRun,
    liveText: '旧版回答内容',
    messageId: 'm-legacy',
    isMessageStreaming: false,
  });
  assert.equal(legacySegs, null);
});
