const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const sourcePath = path.join(root, 'src/ai/aiScrollToLatestPolicy.ts');
const buttonPath = path.join(
  root,
  'src/components/ai/AiScrollToLatestButton.tsx',
);

function loadPolicy() {
  const source = fs.readFileSync(sourcePath, 'utf8');
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
    fileName: sourcePath,
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(
    output,
    { exports: module.exports, module, require },
    { filename: sourcePath },
  );
  return module.exports;
}

test('latest-message policy uses the approved thresholds', () => {
  const policy = loadPolicy();
  assert.equal(policy.SCROLL_TO_LATEST_GESTURE_DISTANCE, 8);
  assert.equal(policy.SCROLL_TO_LATEST_REATTACH_OFFSET, 48);
  assert.equal(policy.SCROLL_TO_LATEST_SHOW_OFFSET, 200);
});

test('gesture direction latches in inverted physical coordinates after eight points of movement', () => {
  const { resolveScrollToLatestGestureDirection } = loadPolicy();
  assert.equal(
    resolveScrollToLatestGestureDirection('undetermined', 7.9),
    'undetermined',
  );
  // Dragging finger DOWN (+pageY delta) scrolls UP toward older history => away_from_latest
  assert.equal(
    resolveScrollToLatestGestureDirection('undetermined', 8),
    'away_from_latest',
  );
  // Dragging finger UP (-pageY delta) pulls newer bottom content into view => toward_latest
  assert.equal(
    resolveScrollToLatestGestureDirection('undetermined', -8),
    'toward_latest',
  );
  assert.equal(
    resolveScrollToLatestGestureDirection('away_from_latest', -40),
    'away_from_latest',
  );
  assert.equal(
    resolveScrollToLatestGestureDirection('toward_latest', 40),
    'toward_latest',
  );
});

test('reattach requires toward_latest gesture within 48pt deadzone without active drag or reading lock', () => {
  const { shouldReattachToLatest } = loadPolicy();
  assert.equal(
    shouldReattachToLatest({ direction: 'toward_latest', offsetY: 48 }),
    true,
  );
  assert.equal(
    shouldReattachToLatest({ direction: 'toward_latest', offsetY: 49 }),
    false,
  );
  assert.equal(
    shouldReattachToLatest({ direction: 'toward_latest', offsetY: 20, isDragging: true }),
    false,
  );
  assert.equal(
    shouldReattachToLatest({ direction: 'toward_latest', offsetY: 20, isThinkingReadingPaused: true }),
    false,
  );
  assert.equal(
    shouldReattachToLatest({ direction: 'toward_latest', offsetY: 20, offsetDelta: 12 }),
    false,
  );
  assert.equal(
    shouldReattachToLatest({ direction: 'away_from_latest', offsetY: 0 }),
    false,
  );
  assert.equal(
    shouldReattachToLatest({ direction: 'undetermined', offsetY: 0 }),
    false,
  );
});

test('the affordance appears at 200 points', () => {
  const { shouldShowScrollToLatest } = loadPolicy();
  assert.equal(shouldShowScrollToLatest(199.9), false);
  assert.equal(shouldShowScrollToLatest(200), true);
});

test('the return-to-latest control is anchored at the right edge', () => {
  const button = fs.readFileSync(buttonPath, 'utf8');

  assert.match(button, /fadeWrap:[\s\S]*right: spacing\[4\]/);
  assert.doesNotMatch(button, /fadeWrap:[\s\S]*left: 0,[\s\S]*right: 0/);
});
