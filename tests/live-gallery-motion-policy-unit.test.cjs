const assert = require('node:assert/strict');
const test = require('node:test');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  selectActiveLiveVideoIds,
  classifyTileScrubGesture,
  resolveScrubFrameTarget,
} = loadTsModule('src/utils/liveGalleryMotionPolicy.ts');

const baseGate = {
  isEnabledByUser: true,
  space: 'normal',
  isScrolling: false,
  isSelectionMode: false,
  isRouteFocused: true,
  isAppActive: true,
  reducedMotion: false,
  memoryPressureActive: false,
  viewportHeight: 800,
};

test('selectActiveLiveVideoIds picks at most 2 videos nearest golden viewport center', () => {
  const candidates = [
    { id: 1, top: 0, bottom: 200, durationMs: 4000 },       // center 100
    { id: 2, top: 250, bottom: 450, durationMs: 5000 },     // center 350 (closest to 352)
    { id: 3, top: 320, bottom: 520, durationMs: 3000 },     // center 420 (2nd closest)
    { id: 4, top: 680, bottom: 900, durationMs: 3000 },     // partially visible (<65% visible)
    { id: 5, top: 260, bottom: 440, durationMs: 500 },      // too short (<800ms)
  ];

  const ids = selectActiveLiveVideoIds(candidates, baseGate);
  assert.deepEqual(ids, [2, 3]);
});

test('selectActiveLiveVideoIds trips immediately on every safety circuit breaker', () => {
  const candidates = [{ id: 10, top: 200, bottom: 450, durationMs: 5000 }];
  for (const patch of [
    { isEnabledByUser: false },
    { isScrolling: true },
    { isSelectionMode: true },
    { isRouteFocused: false },
    { isAppActive: false },
    { reducedMotion: true },
    { memoryPressureActive: true },
    { viewportHeight: 0 },
  ]) {
    assert.deepEqual(selectActiveLiveVideoIds(candidates, { ...baseGate, ...patch }), []);
  }
});

test('classifyTileScrubGesture avoids hijacking vertical scroll and stationary long-press', () => {
  assert.equal(classifyTileScrubGesture(2, 12, 160), 'cancel');
  assert.equal(classifyTileScrubGesture(4, 2, 300), 'pending');
  assert.equal(classifyTileScrubGesture(18, 3, 100), 'pending');
  assert.equal(classifyTileScrubGesture(18, 3, 160), 'scrub');
});

test('resolveScrubFrameTarget maps ratio to bounded discrete sprite index', () => {
  assert.deepEqual(resolveScrubFrameTarget(0, 12, 10000), { frameIndex: 0, timestampMs: 0 });
  assert.deepEqual(resolveScrubFrameTarget(1, 12, 10000), { frameIndex: 11, timestampMs: 10000 });
  assert.deepEqual(resolveScrubFrameTarget(0.5, 12, 10000), { frameIndex: 6, timestampMs: 5000 });
});
