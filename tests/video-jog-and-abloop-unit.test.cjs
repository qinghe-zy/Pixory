const assert = require('node:assert/strict');
const test = require('node:test');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  computeJogStepTime,
  stepVideoByFrames,
  normalizeAbLoopRange,
  shouldWrapAbLoop,
  computeStoryboardSampleTimestamps,
  formatFrameTimecode,
  parseVideoBarcodeJson,
  serializeVideoBarcodeHexes,
} = loadTsModule('src/utils/videoJogWheelMath.ts');

test('computeJogStepTime steps frame-accurately and clamps boundaries', () => {
  const fwd = computeJogStepTime(1.0, -28, 24, 14, 10.0);
  assert.equal(fwd.frameIndex, 26);
  assert.equal(fwd.didCrossFrameDetent, true);
  assert.ok(Math.abs(fwd.targetTimeSec - 26 / 24) < 1e-6);

  const clampedStart = computeJogStepTime(0.05, 500, 24, 14, 10.0);
  assert.equal(clampedStart.frameIndex, 0);
  assert.equal(clampedStart.targetTimeSec, 0);

  const clampedEnd = computeJogStepTime(9.9, -500, 24, 14, 10.0);
  assert.equal(clampedEnd.frameIndex, 240);
  assert.equal(clampedEnd.targetTimeSec, 10.0);
});

test('stepVideoByFrames moves single frames cleanly', () => {
  const next = stepVideoByFrames(1.0, 1, 24, 5);
  assert.ok(Math.abs(next - 25 / 24) < 1e-6);
  const prev = stepVideoByFrames(1.0, -1, 24, 5);
  assert.ok(Math.abs(prev - 23 / 24) < 1e-6);
});

test('normalizeAbLoopRange auto-swaps B < A and enforces minimum 0.25s span', () => {
  const swapped = normalizeAbLoopRange(4.0, 1.5, 10.0);
  assert.deepEqual(swapped, { startSec: 1.5, endSec: 4.0 });

  const expanded = normalizeAbLoopRange(2.0, 2.02, 10.0, 0.25);
  assert.equal(expanded.startSec, 2.0);
  assert.ok(Math.abs(expanded.endSec - 2.25) < 1e-6);

  assert.equal(shouldWrapAbLoop(4.0, swapped), true);
  assert.equal(shouldWrapAbLoop(3.9, swapped), false);
});

test('computeStoryboardSampleTimestamps avoids head/tail 4% black fades', () => {
  const ts = computeStoryboardSampleTimestamps(100, 9);
  assert.equal(ts.length, 9);
  assert.equal(ts[0], 4);
  assert.equal(ts[8], 96);
  assert.ok(ts[4] === 50);
});

test('formatFrameTimecode and barcode JSON round-trip cleanly', () => {
  assert.equal(formatFrameTimecode(62500, 24), '01:02.12');
  assert.equal(formatFrameTimecode(59999, 24), '00:59.23');
  assert.equal(formatFrameTimecode(-100, 24), '00:00.00');
  assert.equal(formatFrameTimecode(Number.NaN, 24), '00:00.00');
  const raw = serializeVideoBarcodeHexes(['#ff00aa', '#112233', '#445566', '#778899', 'invalid']);
  const parsed = parseVideoBarcodeJson(raw);
  assert.deepEqual(parsed, ['#FF00AA', '#112233', '#445566', '#778899']);
  assert.equal(parseVideoBarcodeJson('bad-json'), null);
});

test('edge cases: durationSec=0 clamping, short-clip storyboard, and near-EOF A-B loop', () => {
  const stepZero = computeJogStepTime(0, -140, 24, 14, 0);
  assert.equal(stepZero.targetTimeSec >= 0, true);
  assert.equal(stepVideoByFrames(0, -1, 24, 0), 0);

  const shortSamples = computeStoryboardSampleTimestamps(1.2, 9);
  assert.equal(shortSamples.length, 9);
  assert.equal(shortSamples[0], 0);
  assert.ok(shortSamples[8] <= 1.2);

  const eofLoop = normalizeAbLoopRange(9.9, 9.95, 10.0, 0.25);
  assert.ok(eofLoop.endSec <= 10.0);
  assert.ok(eofLoop.endSec - eofLoop.startSec >= 0.249);
});
