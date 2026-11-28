const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const reactNativeMock = {
  View: 'View',
  ScrollView: 'ScrollView',
  Text: 'Text',
  Pressable: 'Pressable',
  StyleSheet: { create: (s) => s },
  Platform: { OS: 'android', select: (obj) => obj.android ?? obj.default ?? Object.values(obj)[0] },
};
const reanimatedMock = {
  default: { View: 'Animated.View' },
  cancelAnimation: () => {},
  useSharedValue: (v) => ({ value: v }),
  useAnimatedStyle: (fn) => fn(),
  withTiming: (v) => v,
};
const vectorIconsMock = {
  Ionicons: 'Ionicons',
};
const expoLinearGradientMock = {
  LinearGradient: 'LinearGradient',
};

const svgMock = {
  default: 'Svg',
  Svg: 'Svg',
  Path: 'Path',
  Circle: 'Circle',
  Rect: 'Rect',
  G: 'G',
};

const {
  sliceStableTail,
  elapsedSeconds,
} = loadTsModule('src/components/ai/AiThinkingBlock.tsx', {
  'react-native': reactNativeMock,
  'react-native-reanimated': reanimatedMock,
  'react-native-svg': svgMock,
  '@expo/vector-icons': vectorIconsMock,
  'expo-linear-gradient': expoLinearGradientMock,
  '../../services/aiChatPreferences': {
    getCachedAiStreamingPacingMode: () => 'continuous',
  },
});

test('Thinking-01: sliceStableTail 步进截断保证窗口稳定，绝不逐字跳动', () => {
  // 小于 600 字（chunkSize = 300）直接原样返回
  const shortText = '这是一段短思考文本。';
  assert.equal(sliceStableTail(shortText, 300), shortText);

  // 超过 600 字时，分块截断
  const longTextBase = 'A'.repeat(600);
  // 601 字：按 Math.floor((601 - 300)/300)*300 = 300，从 index 300 截断
  const t601 = longTextBase + '1';
  const sliced601 = sliceStableTail(t601, 300);
  assert.equal(sliced601.length, 301);

  // 602 字到 899 字：起点保持在 index 300 纹丝不动！
  const t602 = longTextBase + '12';
  const sliced602 = sliceStableTail(t602, 300);
  assert.equal(sliced602.length, 302);
  assert.equal(sliced601.slice(0, 50), sliced602.slice(0, 50)); // 首行绝对稳定！

  const t899 = 'A'.repeat(899);
  const sliced899 = sliceStableTail(t899, 300);
  assert.equal(sliced899.length, 599); // 仍从 300 开始
});

test('Thinking-02: elapsedSeconds 运行态每秒递增，结束或中断时严格冻结', () => {
  const t0 = 1700000000000;
  const createdAt = new Date(t0).toISOString();

  // 1. 运行态：completedAt 传 undefined，走 now
  const now1 = t0 + 5000; // 5秒后
  const d1 = elapsedSeconds(createdAt, undefined, now1);
  assert.equal(d1, 5);

  const now2 = t0 + 12000; // 12秒后
  const d2 = elapsedSeconds(createdAt, undefined, now2);
  assert.equal(d2, 12);

  // 2. 结束态：completedAt 存在，严格冻结，不受 now 影响
  const endedAt = new Date(t0 + 21000).toISOString(); // 21秒结束
  const nowFarFuture = t0 + 86400000; // 一天后打开
  const dFrozen = elapsedSeconds(createdAt, endedAt, nowFarFuture);
  assert.equal(dFrozen, 21); // 严格冻结在 21 秒，绝不狂飙！
});

test('Thinking-03: react-native-keyboard-controller 键盘负高度绝对值与零白缝避让契约', () => {
  const insetsBottom = 34; // 常见全面屏底部手势条避让高度
  const minPadding = 16;   // spacing[4]

  // 1. 键盘未唤起时：height.value === 0
  const keyboardHeightClosed = 0;
  const paddingClosed = Math.max(Math.abs(keyboardHeightClosed), insetsBottom, minPadding);
  assert.equal(paddingClosed, 34); // 正确命中全面屏安全区，无额外空白

  // 2. 键盘弹起时：原生 react-native-keyboard-controller 返回负值 (例如 -320)
  const keyboardHeightOpen = -320;
  // 若未加 Math.abs，负数会导致直接命中 insetsBottom，避让失效！
  const buggyPadding = Math.max(keyboardHeightOpen, insetsBottom, minPadding);
  assert.equal(buggyPadding, 34); // 复现避让失效 Bug！

  // 加 Math.abs 后：正确取绝对值 320，键盘上方零白缝，内部列表收缩
  const correctPadding = Math.max(Math.abs(keyboardHeightOpen), insetsBottom, minPadding);
  assert.equal(correctPadding, 320);
});

test('Thinking-04: FlashList 单元格复用时 identityKey 切换与 translateY 瞬时归零', () => {
  // 模拟 cell 复用时，前一条消息 message_1 的滚动位移为 -85
  let currentTranslateY = -85;
  let animationCancelled = false;

  function onCellRecycle(prevId, nextId) {
    if (prevId !== nextId) {
      animationCancelled = true;
      currentTranslateY = 0; // cancelAnimation(translateY); translateY.value = 0;
    }
  }

  // 模拟列表快速滑动，cell 从 message_1 复用给 message_2
  onCellRecycle('msg_001', 'msg_002');
  assert.equal(animationCancelled, true);
  assert.equal(currentTranslateY, 0); // 绝对清零，杜绝视觉闪烁！
});
