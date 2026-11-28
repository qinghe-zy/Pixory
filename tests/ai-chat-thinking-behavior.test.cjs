const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

function fixture() {
  const slots = [];
  let cursor = 0;
  let dirty = false;
  let effects = [];
  let tree;
  let props;
  let clock = Date.parse('2026-10-14T00:00:06Z');
  const sharedValues = [];

  const react = {
    memo(component) {
      return component;
    },
    useRef(value) {
      const index = cursor++;
      return (slots[index] ??= { current: value });
    },
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [
        slots[index],
        (value) => {
          const next = typeof value === 'function' ? value(slots[index]) : value;
          if (!Object.is(next, slots[index])) {
            slots[index] = next;
            dirty = true;
          }
        },
      ];
    },
    useMemo(fn, deps) {
      const index = cursor++;
      const previous = slots[index];
      if (!previous || deps.some((value, i) => !Object.is(value, previous.deps[i]))) {
        slots[index] = { deps, value: fn() };
      }
      return slots[index].value;
    },
  };

  function effect(fn, deps) {
    const index = cursor++;
    const previous = slots[index];
    if (!previous || deps.some((value, i) => !Object.is(value, previous.deps[i]))) {
      effects.push(() => {
        previous?.cleanup?.();
        slots[index] = { deps, cleanup: fn() };
      });
    }
  }
  react.useEffect = effect;
  react.useLayoutEffect = effect;

  const mocks = {
    react,
    'react/jsx-runtime': {
      Fragment: 'Fragment',
      jsx: (type, p) => ({ type, props: p }),
      jsxs: (type, p) => ({ type, props: p }),
    },
    'react-native': {
      Pressable: 'Pressable',
      Text: 'Text',
      View: 'View',
      StyleSheet: { create: (v) => v },
    },
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    'expo-linear-gradient': { LinearGradient: 'LinearGradient' },
    'react-native-reanimated': {
      default: { View: 'AnimatedView' },
      useSharedValue: (val) => {
        const idx = cursor++;
        if (!sharedValues[idx]) sharedValues[idx] = { value: val };
        return sharedValues[idx];
      },
      useAnimatedStyle: (fn) => fn(),
      cancelAnimation: () => {},
      withTiming: (val) => val,
    },
    '../../services/aiChatPreferences': {
      getCachedAiStreamingPacingMode: () => 'continuous',
    },
    '../../utils/streamingParagraphSplitter': {
      splitStreamingParagraphs: (content) => {
        const blocks = String(content).split(/\n{2,}/).filter(Boolean);
        return blocks.length > 0 ? blocks : [''];
      },
    },
    './AiStreamingHeightAbsorberB': {
      AiStreamingHeightAbsorberB: ({ children }) => children,
    },
    '../agent/AgentIcons': {
      AgentIcon: 'AgentIcon',
      AgentStateIndicator: 'AgentStateIndicator',
    },
    '../agent/agentStepPresentation': {
      formatDeepSeekInlineStepTitle: (step) => {
        if (step.status === 'failed') return `${step.toolName || '工具'}失败`;
        if (step.status === 'running' && step.detail) return step.detail;
        return step.resultSummary || step.toolName || '执行步骤';
      },
      resolveStepIconName: (step) => (step.toolName === 'js_eval' ? 'code' : 'search'),
    },
    './SourceFaviconCluster': {
      SourceFaviconCluster: 'SourceFaviconCluster',
    },
    '../../design/tokens': {
      colors: {
        border: { default: '#e2e2e2', subtle: '#f3f3f4', strong: '#c4c7c7' },
        text: { primary: '#1a1c1c', secondary: '#747878', tertiary: '#c4c7c7', muted: '#8E8E93' },
        background: { surface: '#ffffff', soft: '#f3f3f4', page: '#f9f9f9' },
        semantic: { danger: '#C96F5F', warning: '#B8945A' },
      },
      rhythm: { microGap: 2 },
      spacing: { 1: 4, 1.5: 6, 2: 8, 3: 12 },
      typography: { textStyles: { body: { fontSize: 14 }, caption: { fontSize: 12 } } },
    },
    './aiLightTheme': {
      aiLightColors: {
        canvas: '#FFFFFF',
        surface: '#FFFFFF',
        primary: '#5B9CF6',
        mutedReadable: '#636366',
        muted: '#8E8E93',
        mutedSoft: '#C7C7CC',
      },
    },
  };

  class Clock extends Date {
    constructor(value) {
      super(value ?? clock);
    }
    static now() {
      return clock;
    }
  }

  const module = { exports: {} };
  const source = ts.transpileModule(
    fs.readFileSync(path.resolve(__dirname, '../src/components/ai/AiThinkingBlock.tsx'), 'utf8'),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText;

  vm.runInNewContext(source, {
    module,
    exports: module.exports,
    require: (name) => {
      assert.ok(mocks[name], `unexpected dependency ${name}`);
      return mocks[name];
    },
    Date: Clock,
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
  });

  function render(nextProps = props) {
    props = nextProps;
    let passes = 0;
    do {
      assert.ok(++passes < 12, 'render settles without an effect loop');
      dirty = false;
      cursor = 0;
      effects = [];
      tree = module.exports.AiThinkingBlock(props);
      effects.forEach((run) => run());
    } while (dirty);
    return tree;
  }

  return {
    exports: module.exports,
    render,
    setClock: (value) => {
      clock = Date.parse(value);
    },
    unmount() {
      slots.forEach((slot) => slot?.cleanup?.());
    },
  };
}

function flatten(node) {
  if (!node || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap(flatten);
  return [node, ...flatten(node.props?.children)];
}

function style(value) {
  return Object.assign({}, ...[value].flat(Infinity).filter(Boolean));
}

function headerButton(tree) {
  return flatten(tree).find(
    (node) => node.type === 'Pressable' && (node.props.accessibilityLabel === '展开思考过程' || node.props.accessibilityLabel === '折叠思考过程'),
  );
}

function animatedContainer(tree) {
  return flatten(tree).find((node) => node.type === 'AnimatedView');
}

function wrapView(tree) {
  return flatten(tree).find((node) => node.type === 'View' && typeof node.props.onLayout === 'function' && node.props.collapsable === false);
}

function findPreviewLayoutNode(tree) {
  const anim = animatedContainer(tree);
  if (!anim) return null;
  return flatten(anim).find((node) => node.type === 'View' && typeof node.props.onLayout === 'function');
}

function measurePreview(tree, height) {
  const node = findPreviewLayoutNode(tree);
  assert.ok(node, 'preview measurement node should exist');
  node.props.onLayout({ nativeEvent: { layout: { height } } });
}

function measureWrap(tree, height) {
  const node = wrapView(tree);
  assert.ok(node, 'wrap view should exist');
  node.props.onLayout({ nativeEvent: { layout: { height } } });
}

function previewOffset(tree) {
  return style(animatedContainer(tree).props.style).transform[0].translateY;
}

function text(node) {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node !== 'object') return String(node);
  if (Array.isArray(node)) return node.map(text).join('');
  return text(node.props?.children);
}

const base = {
  messageId: 'msg_1',
  createdAt: '2026-10-14T00:00:00Z',
  status: 'generating',
  reasoningText: '正在分析用户输入的核心条件…',
  thinkingActive: true,
};

test('thinking header uses clean body styling, frozen elapsed duration, and no internal ScrollView', () => {
  const f = fixture();
  let tree = f.render(base);
  const header = headerButton(tree);
  assert.equal(style(header.props.style({ pressed: false })).backgroundColor, undefined);
  assert.ok(text(header).startsWith('正在思考中…'));
  assert.equal(flatten(header).find((n) => n.type === 'Ionicons').props.name, 'chevron-down');
  assert.equal(flatten(tree).filter((n) => n.type === 'ScrollView').length, 0);

  tree = f.render({ ...base, status: 'completed', completedAt: '2026-10-14T00:00:04Z', thinkingActive: false });
  assert.equal(text(headerButton(tree)), '已思考（用时 4 秒）');
  headerButton(tree).props.onPress();
  tree = f.render();
  assert.equal(headerButton(tree).props.accessibilityState.expanded, true);
  assert.ok(flatten(tree).some((n) => n.type === 'Text' && text(n) === base.reasoningText));

  f.setClock('2026-10-14T00:05:00Z');
  assert.equal(text(headerButton(f.render())), '已思考（用时 4 秒）');
});

test('collapsed preview follows tail height, resets on messageId cell reuse, and renders without gray tint fades', () => {
  const f = fixture();
  let tree = f.render(base);

  // Short content (<= 110px): no fades, translateY = 0
  measurePreview(tree, 66);
  tree = f.render();
  assert.equal(Math.abs(previewOffset(tree)), 0);
  assert.equal(flatten(tree).filter((n) => n.type === 'LinearGradient').length, 0);

  // Overflowing content (> 112px): scrolls tail up and reveals top & bottom pure white fades
  measurePreview(tree, 220);
  tree = f.render();
  assert.ok(previewOffset(tree) < 0, 'overflowing preview must scroll to newest tail');
  const fades = flatten(tree).filter((n) => n.type === 'LinearGradient');
  assert.equal(fades.length, 2, 'scrolled-up overflowing preview has both top and bottom fades');
  for (const fade of fades) {
    assert.ok(
      fade.props.colors.every((c) => c.startsWith('rgba(255, 255, 255,')),
      'all fade gradient stops must stay pure #FFFFFF same-hue without gray discoloration',
    );
    assert.equal(fade.props.pointerEvents, 'none');
  }

  // Cell reuse with new messageId resets translateY immediately to 0 and hides fades
  tree = f.render({
    ...base,
    messageId: 'msg_2',
    createdAt: '2026-10-14T00:01:00Z',
    reasoningText: '新消息简短思考',
  });
  assert.equal(Math.abs(previewOffset(tree)), 0);
  assert.equal(flatten(tree).filter((n) => n.type === 'LinearGradient').length, 0);
});

test('inline tool steps render and are inspectable in both collapsed preview and expanded timeline, including failure state', () => {
  const f = fixture();
  const inspected = [];
  const steps = [
    {
      id: 'step_1',
      index: 0,
      kind: 'tool_call',
      status: 'running',
      toolName: 'artifact_create',
      title: '正在生成交互视图',
      detail: '正在生成「对比卡」交互视图（已写 42 行）…',
      startedAt: '2026-10-14T00:00:01Z',
    },
    {
      id: 'step_2',
      index: 1,
      kind: 'tool_call',
      status: 'failed',
      toolName: 'js_eval',
      title: 'js_eval',
      errorMessage: 'syntax error',
      startedAt: '2026-10-14T00:00:02Z',
    },
  ];

  let tree = f.render({
    ...base,
    searchSteps: steps,
    onInspectSearchStep: (s) => inspected.push(s),
  });

  // Collapsed preview exposes clickable tool rows without pointerEvents="none" wrapper blocking them
  const compactToolPressables = flatten(tree).filter(
    (n) => n.type === 'Pressable' && n !== headerButton(tree),
  );
  assert.equal(compactToolPressables.length, 2, 'both compact tool rows should be pressable');
  assert.ok(text(compactToolPressables[0]).includes('已写 42 行'));
  assert.ok(text(compactToolPressables[1]).includes('js_eval失败'));

  compactToolPressables[0].props.onPress();
  compactToolPressables[1].props.onPress();
  assert.deepEqual(inspected.map((s) => s.id), ['step_1', 'step_2']);

  // Expand timeline and verify failed step renders warning icon and can also be inspected
  headerButton(tree).props.onPress();
  tree = f.render();
  const timelineIcons = flatten(tree).filter((n) => n.type === 'AgentIcon');
  assert.ok(timelineIcons.some((ic) => ic.props.name === 'warning'), 'failed step shows warning icon');
  const expandedToolButtons = flatten(tree).filter(
    (n) => n.type === 'Pressable' && n !== headerButton(tree),
  );
  assert.equal(expandedToolButtons.length, 2);
});

test('intrinsic wrap height delta drives purely downward expansion and exact in-place collapse without rebound', () => {
  const f = fixture();
  const shifts = [];
  const props = {
    ...base,
    status: 'completed',
    completedAt: '2026-10-14T00:00:05Z',
    thinkingActive: false,
    onHeaderAnchorShift: (delta) => shifts.push(delta),
  };

  let tree = f.render(props);
  measureWrap(tree, 32);

  // User taps expand: 32 -> 180 (+148), then secondary layout pass 180 -> 260 (+80)
  headerButton(tree).props.onPress();
  tree = f.render();
  measureWrap(tree, 180);
  measureWrap(tree, 260);
  assert.deepEqual(shifts, [148, 80], 'multi-pass expand accumulates cleanly downward with zero negative rebound');

  // Re-layout at same height triggers no duplicate shift
  measureWrap(tree, 260);
  assert.deepEqual(shifts, [148, 80]);

  // User taps collapse: 260 -> 32 (-228)
  headerButton(tree).props.onPress();
  tree = f.render();
  measureWrap(tree, 32);
  assert.deepEqual(shifts, [148, 80, -228], 'collapse returns exact inverse delta to pin header in place');

  // Auto-collapse when thinkingActive flips false must NOT emit scroll shift
  shifts.length = 0;
  let liveTree = f.render({ ...base, defaultExpanded: true, onHeaderAnchorShift: (d) => shifts.push(d) });
  measureWrap(liveTree, 240);
  liveTree = f.render({ ...base, defaultExpanded: true, thinkingActive: false, onHeaderAnchorShift: (d) => shifts.push(d) });
  assert.equal(headerButton(liveTree).props.accessibilityState.expanded, false);
  measureWrap(liveTree, 32);
  assert.deepEqual(shifts, [], 'automatic fold when answer starts must not jerk scroll offset');
});

test('multi-turn timeline deduplicates trimmed thinking segments and extinguishes cursor during active tool step', () => {
  const f = fixture();
  const steps = [
    {
      id: 'step_think_0',
      index: 0,
      kind: 'thinking',
      status: 'completed',
      title: '思考过程',
      detail: '第一轮分析销量口径',
      startedAt: '2026-10-14T00:00:01Z',
      completedAt: '2026-10-14T00:00:02Z',
    },
    {
      id: 'step_1_js',
      index: 1,
      kind: 'tool_call',
      status: 'completed',
      toolName: 'js_eval',
      title: '已完成脚本计算',
      startedAt: '2026-10-14T00:00:02Z',
      completedAt: '2026-10-14T00:00:03Z',
    },
    {
      id: 'step_think_1',
      index: 2,
      kind: 'thinking',
      status: 'completed',
      title: '思考过程',
      detail: '好，写代码。\n开始。',
      startedAt: '2026-10-14T00:00:03Z',
      completedAt: '2026-10-14T00:00:04Z',
    },
    {
      id: 'step_2_art',
      index: 3,
      kind: 'tool_call',
      status: 'running',
      toolName: 'artifact_create',
      title: '正在生成交互视图',
      detail: '正在生成「对比卡」交互视图（已写 12 行）…',
      startedAt: '2026-10-14T00:00:04Z',
    },
  ];

  // UniversalAgentLoop joins multi-turn thinking with newline; cursor alignment must NOT emit a ghost "开始。" duplicate
  let tree = f.render({
    ...base,
    reasoningText: '第一轮分析销量口径\n好，写代码。\n开始。',
    searchSteps: steps,
  });

  const renderedTexts = flatten(tree)
    .filter((n) => n.type === 'Text')
    .map((n) => text(n));

  assert.equal(
    renderedTexts.filter((t) => t.includes('开始。')).length,
    1,
    'must not emit duplicate phantom trailing thinking node across multi-turn delimiter',
  );
  assert.equal(
    renderedTexts.some((t) => t.includes('▍')),
    false,
    'must extinguish blinking cursor on thinking text while a tool step is running',
  );

  // Tapping preview thinking text expands timeline
  const previewTextNode = flatten(tree).find(
    (n) => n.type === 'Text' && typeof n.props?.onPress === 'function' && text(n).includes('开始。'),
  );
  assert.ok(previewTextNode, 'collapsed preview text should support tap-to-expand');
  previewTextNode.props.onPress();
  tree = f.render();
  assert.equal(headerButton(tree).props.accessibilityState.expanded, true);

  // Expanding during active streaming only commits initial expand delta and releases anchor before new streaming tokens
  const expandShifts = [];
  const fLive = fixture();
  let streamTree = fLive.render({
    ...base,
    searchSteps: [],
    onHeaderAnchorShift: (d) => expandShifts.push(d),
  });
  measureWrap(streamTree, 48);
  headerButton(streamTree).props.onPress();
  streamTree = fLive.render();
  measureWrap(streamTree, 160);
  assert.deepEqual(expandShifts, [112]);

  // New streaming token arrives after expansion: must NOT push scroll offset further
  streamTree = fLive.render({
    ...base,
    reasoningText: base.reasoningText + '\n追加新的流式思考内容…',
    searchSteps: [],
    onHeaderAnchorShift: (d) => expandShifts.push(d),
  });
  measureWrap(streamTree, 210);
  assert.deepEqual(expandShifts, [112], 'streaming growth after manual expand must not hijack scroll offset');

  // Truncated >4000-char thinking step uses rawDetailLength so remainder of turn 0 never leaks into trailing node
  const longTurn0 = '甲'.repeat(4500) + '乙'.repeat(1500);
  const clippedTurn0 = longTurn0.slice(0, 4000) + '…[已截断]';
  const timeline = f.exports.buildInterleavedTimeline(
    [
      {
        id: 'step_think_0',
        index: 0,
        kind: 'thinking',
        status: 'completed',
        title: '思考过程',
        detail: clippedTurn0,
        rawDetailLength: longTurn0.length,
        startedAt: '2026-10-14T00:00:00Z',
      },
      {
        id: 'step_0_tc_1',
        index: 1,
        kind: 'tool_call',
        status: 'completed',
        title: '计算',
        toolName: 'js_eval',
        startedAt: '2026-10-14T00:00:01Z',
      },
    ],
    `${longTurn0}\n工具后补充推演`,
    false,
  );
  const trailingNodes = timeline.filter((item) => item.id === 'thinking_trailing');
  assert.equal(trailingNodes.length, 1);
  assert.equal(trailingNodes[0].text, '工具后补充推演');

  // Expanded streaming multi-paragraph thinking stays flat (0 ScrollViews), freezes prefix paragraphs, and keeps user manual expand open when answer starts
  const fManual = fixture();
  let manualTree = fManual.render({
    ...base,
    reasoningText: '第一段推理分析。\n\n第二段推理推演中',
    searchSteps: [],
  });
  headerButton(manualTree).props.onPress();
  manualTree = fManual.render();
  assert.equal(headerButton(manualTree).props.accessibilityState.expanded, true);
  assert.equal(flatten(manualTree).filter((n) => n.type === 'ScrollView').length, 0);
  const frozenNode = flatten(manualTree).find((n) => typeof n.type === 'function' && n.type.name === 'FrozenThinkingParagraphs');
  assert.ok(frozenNode, 'expanded streaming thinking renders FrozenThinkingParagraphs for immutable prefix');

  manualTree = fManual.render({
    ...base,
    reasoningText: '第一段推理分析。\n\n第二段推理推演完成',
    thinkingActive: false,
    searchSteps: [],
  });
  assert.equal(
    headerButton(manualTree).props.accessibilityState.expanded,
    true,
    'manually expanded thinking block must stay open instead of collapsing abruptly when answer tokens start',
  );
});
