const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const policyPath = path.join(root, 'src/ai/aiScrollToLatestPolicy.ts');
const watermarkPath = path.join(root, 'src/hooks/streamingWatermarkStore.ts');

function loadTsModule(filePath) {
  const source = fs.readFileSync(filePath, 'utf8');
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
    fileName: filePath,
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(
    output,
    { exports: mod.exports, module: mod, require },
    { filename: filePath },
  );
  return mod.exports;
}

test('shouldPreserveDetachedOnScrollEnd protects intentional upward detach inside near-bottom zone', () => {
  const { shouldPreserveDetachedOnScrollEnd } = loadTsModule(policyPath);

  // At physical bottom (<= 2dp), always re-lock even if previous gesture was away_from_latest
  assert.equal(
    shouldPreserveDetachedOnScrollEnd({
      offsetY: 0,
      explicitDirection: 'away_from_latest',
    }),
    false,
  );
  assert.equal(
    shouldPreserveDetachedOnScrollEnd({
      offsetY: 2,
      explicitDirection: 'away_from_latest',
    }),
    false,
  );

  // Small upward scroll away from latest stopping inside 2..32dp must stay detached
  assert.equal(
    shouldPreserveDetachedOnScrollEnd({
      offsetY: 16,
      explicitDirection: 'away_from_latest',
    }),
    true,
  );
  assert.equal(
    shouldPreserveDetachedOnScrollEnd({
      offsetY: 32,
      explicitDirection: 'away_from_latest',
    }),
    true,
  );

  // Dragging back toward latest inside <= 32dp allows re-lock
  assert.equal(
    shouldPreserveDetachedOnScrollEnd({
      offsetY: 16,
      explicitDirection: 'toward_latest',
    }),
    false,
  );

  // Beyond 32dp always stays detached regardless of gesture direction
  assert.equal(
    shouldPreserveDetachedOnScrollEnd({
      offsetY: 45,
      explicitDirection: 'toward_latest',
    }),
    true,
  );
});

test('shouldKeepReadBufferFrozenOnSettled decouples read-buffer freeze from isStreaming (Patch #1)', () => {
  const { shouldKeepReadBufferFrozenOnSettled } = loadTsModule(policyPath);

  // User scrolled 3 screens up reading history when stream settles -> MUST stay frozen
  assert.equal(
    shouldKeepReadBufferFrozenOnSettled({
      hasPendingReadBuffer: true,
      bottomLocked: false,
      userScrolledAwayFromBottom: true,
      offsetY: 1800,
    }),
    true,
  );

  // Even without prior buffered patches, if user is unlocked or scrolled away -> MUST stay frozen
  assert.equal(
    shouldKeepReadBufferFrozenOnSettled({
      hasPendingReadBuffer: false,
      bottomLocked: false,
      userScrolledAwayFromBottom: true,
      offsetY: 120,
    }),
    true,
  );

  // Offset > 48dp alone protects against sudden index-0 expansion jump
  assert.equal(
    shouldKeepReadBufferFrozenOnSettled({
      hasPendingReadBuffer: false,
      bottomLocked: true,
      userScrolledAwayFromBottom: false,
      offsetY: 60,
    }),
    true,
  );

  // Explicit user_detached anchorMode stays frozen
  assert.equal(
    shouldKeepReadBufferFrozenOnSettled({
      anchorMode: 'user_detached',
      hasPendingReadBuffer: false,
      bottomLocked: true,
      userScrolledAwayFromBottom: false,
      offsetY: 0,
    }),
    true,
  );

  // Only when cleanly attached at bottom with no pending read buffer may settle apply directly
  assert.equal(
    shouldKeepReadBufferFrozenOnSettled({
      hasPendingReadBuffer: false,
      bottomLocked: true,
      userScrolledAwayFromBottom: false,
      offsetY: 0,
    }),
    false,
  );
});

test('shouldShowScrollToLatest surfaces pill early when buffered updates exist', () => {
  const { shouldShowScrollToLatest } = loadTsModule(policyPath);

  assert.equal(shouldShowScrollToLatest(40, false), false);
  assert.equal(shouldShowScrollToLatest(40, true), true);
  assert.equal(shouldShowScrollToLatest(12, true), false);
  assert.equal(shouldShowScrollToLatest(200, false), true);
});

test('streamingWatermarkStore tracks presence accurately via hasStreamingWatermark', () => {
  const store = loadTsModule(watermarkPath);
  const key = store.buildStreamingWatermarkKey(
    { space: 'normal', threadId: 't1', generationId: 'g1', messageId: 'm1' },
    'content',
  );
  assert.equal(store.hasStreamingWatermark(key), false);
  store.setStreamingWatermark(key, 42);
  assert.equal(store.hasStreamingWatermark(key), true);
  assert.equal(store.getStreamingWatermark(key), 42);
  store.clearStreamingWatermark(key);
  assert.equal(store.hasStreamingWatermark(key), false);
});
