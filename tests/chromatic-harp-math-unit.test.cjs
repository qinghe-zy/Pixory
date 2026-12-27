const assert = require('node:assert/strict');
const test = require('node:test');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  sortChromaticHarpItems,
  downsampleHarpStrings,
  resolveHarpScrubIndex,
  computeHarpStringWave,
  computeHarpColorDistribution,
} = loadTsModule('src/utils/chromaticHarpMath.ts');

const sampleItems = [
  { id: 1, dominantHex: '#E03020', dominantHue: 5, dominantOkHue: 25, dominantL: 0.55, dominantS: 0.8, createdAt: '2026-01-03' },
  { id: 2, dominantHex: '#808080', dominantHue: -1, dominantOkHue: -1, dominantL: 0.50, dominantS: 0.0, createdAt: '2026-01-01' },
  { id: 3, dominantHex: '#1020F0', dominantHue: 235, dominantOkHue: 260, dominantL: 0.35, dominantS: 0.9, createdAt: '2026-01-02' },
  { id: 4, dominantHex: '#F2F2F2', dominantHue: -1, dominantOkHue: -1, dominantL: 0.95, dominantS: 0.0, createdAt: '2026-01-04' },
];

test('sortChromaticHarpItems supports timeline, oklab-hue (neutrals first), and luminance', () => {
  assert.deepEqual(sortChromaticHarpItems(sampleItems, 'timeline').map((i) => i.id), [2, 3, 1, 4]);
  assert.deepEqual(sortChromaticHarpItems(sampleItems, 'luminance').map((i) => i.id), [3, 2, 1, 4]);
  assert.deepEqual(sortChromaticHarpItems(sampleItems, 'oklab-hue').map((i) => i.id), [2, 4, 1, 3]);
});

test('downsampleHarpStrings caps rendered strings while mapping endpoints accurately', () => {
  const big = Array.from({ length: 1000 }, (_, i) => ({
    id: i + 1,
    dominantHex: '#336699',
    dominantHue: 210,
    dominantOkHue: 230,
    dominantL: i / 1000,
    dominantS: 0.5,
    createdAt: `2026-01-01T00:00:${String(i % 60).padStart(2, '0')}`,
  }));
  const strings = downsampleHarpStrings(big, 128);
  assert.equal(strings.length, 128);
  assert.equal(strings[0].sourceIndex, 0);
  assert.equal(strings[127].sourceIndex, 999);
  assert.equal(resolveHarpScrubIndex(0, 1000), 0);
  assert.equal(resolveHarpScrubIndex(1, 1000), 999);
});

test('computeHarpStringWave peaks at finger position and returns zero when idle', () => {
  assert.deepEqual(computeHarpStringWave(100, 100, false), { liftY: 0, spreadX: 0, glow: 0 });
  const peak = computeHarpStringWave(100, 100, true, 26, 20);
  const far = computeHarpStringWave(300, 100, true, 26, 20);
  assert.equal(peak.liftY, -20);
  assert.equal(peak.glow, 1);
  assert.ok(Math.abs(far.liftY) < 0.001);
});

test('computeHarpColorDistribution summarizes top dominant color families cleanly', () => {
  const stats = computeHarpColorDistribution(sampleItems, 3);
  assert.ok(stats.length === 3);
  assert.equal(stats[0].label, '灰阶');
  assert.equal(stats[0].percent, 50);
});
