const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  computeAcrylicGeometry,
  computeSpecimenFoilMetrics,
  computeTactileCardFrame,
  formatTactileAspectLabel,
  sanitizeTactileCaptionTitle,
} = loadTsModule('src/utils/tactileArtifactMath.ts');

const rootDir = path.resolve(__dirname, '..');
const readFile = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

test('computeTactileCardFrame preserves zero-crop aspect ratio across portrait, landscape, and extreme ratios', () => {
  for (const material of ['acrylic', 'specimen']) {
    for (const [imgW, imgH] of [[1000, 1000], [1600, 900], [900, 1800], [2400, 800]]) {
      const frame = computeTactileCardFrame(390, 660, imgW, imgH, material);
      assert.ok(frame.cardWidth <= 360, `cardWidth must fit stage: ${frame.cardWidth}`);
      assert.ok(frame.cardHeight <= 590, `cardHeight must fit stage: ${frame.cardHeight}`);
      const expectedRatio = Math.max(0.35, Math.min(2.8, imgW / imgH));
      const actualRatio = frame.artWidth / frame.artHeight;
      assert.ok(
        Math.abs(actualRatio - expectedRatio) / expectedRatio < 0.04,
        `zero-crop ratio drift too large for ${material} ${imgW}x${imgH}: ${actualRatio} vs ${expectedRatio}`,
      );
    }
  }
});

test('computeAcrylicGeometry clamps angles and generates 4 monotonic micro-stepped bevel slices', () => {
  const g = computeAcrylicGeometry(2.5, -2.5, 12);
  assert.equal(g.rotateYDeg, 14);
  assert.equal(g.rotateXDeg, 14);
  assert.equal(g.slices.length, 4);
  for (let i = 1; i < g.slices.length; i += 1) {
    assert.ok(Math.abs(g.slices[i].dx) > Math.abs(g.slices[i - 1].dx));
    assert.ok(Math.abs(g.slices[i].dy) > Math.abs(g.slices[i - 1].dy));
  }
  assert.ok(g.glintProgress >= -0.4 && g.glintProgress <= 1.4);
});

test('computeSpecimenFoilMetrics keeps foil sheen subtle at rest and responsive on tilt', () => {
  const rest = computeSpecimenFoilMetrics(0, 0);
  const tilted = computeSpecimenFoilMetrics(0.8, 0.5);
  assert.ok(rest.foilSheen <= 0.25);
  assert.ok(tilted.foilSheen > 0.75);
  assert.ok(Math.abs(tilted.artShiftX) > Math.abs(tilted.matShiftX));
});

test('sanitizeTactileCaptionTitle strips meaningless camera numeric filenames', () => {
  assert.equal(sanitizeTactileCaptionTitle('1000490478.jpg'), null);
  assert.equal(sanitizeTactileCaptionTitle('IMG_20260506'), null);
  assert.equal(sanitizeTactileCaptionTitle('下午四点的光影.png'), '下午四点的光影');
  assert.equal(formatTactileAspectLabel(1600, 900), '16:9');
});

test('WP2 Android guardrails: GRAVITY sensor in unmountable bridge + perspective first in 3D flip', () => {
  const hook = readFile('src/hooks/useGyroAttitude.ts');
  assert.equal(hook.includes('SensorType.GRAVITY'), true);
  assert.equal(hook.includes('export const GyroSensorBridge'), true);

  const modal = readFile('src/components/gallery/TactileArtifactModal.tsx');
  assert.equal(modal.includes('{sensorActive ? ('), true, 'GyroSensorBridge must unmount when inactive');
  assert.equal(modal.includes('{ perspective: 1200 },'), true, 'perspective must be first in transform');
  assert.equal(modal.includes('const visibleFront = flip < 0.5;'), true, '90 deg opacity switch required');
});
