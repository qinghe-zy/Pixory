const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  SPOTLIGHT_ANGLE_ORDER,
  SPOTLIGHT_ANGLE_SPECS,
  SPOTLIGHT_LAMP_PRESETS,
  buildCubicSpotlightStops,
  computeCorridorPageMetrics,
  getNextSpotlightAngle,
  resolveCorridorArtworkBox,
} = loadTsModule('src/utils/spotlightCorridorMath.ts');

const rootDir = path.resolve(__dirname, '..');
const readFile = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

test('buildCubicSpotlightStops produces strictly decreasing cubic-eased alpha stops', () => {
  const stops = buildCubicSpotlightStops(0.28, 9);
  assert.equal(stops.length, 9);
  assert.equal(stops[0].offset, 0);
  assert.equal(stops[8].offset, 1);
  assert.equal(stops[8].opacity, 0);
  for (let i = 1; i < stops.length; i += 1) {
    assert.ok(stops[i].opacity <= stops[i - 1].opacity);
  }
});

test('computeCorridorPageMetrics peaks at center and hides placard away from center', () => {
  const center = computeCorridorPageMetrics(0);
  const mid = computeCorridorPageMetrics(0.5);
  const far = computeCorridorPageMetrics(1.0);

  assert.equal(center.beamIntensity, 1);
  assert.equal(center.artworkDarkVeilOpacity, 0);
  assert.equal(center.placardOpacity, 1);
  assert.equal(center.artworkScale, 1);

  assert.ok(mid.beamIntensity < center.beamIntensity && mid.beamIntensity > far.beamIntensity);
  assert.equal(mid.placardOpacity, 0);
  assert.ok(far.artworkDarkVeilOpacity > 0.7);
  assert.ok(far.frameShadowShiftX < 0);
});

test('resolveCorridorArtworkBox preserves zero-crop aspect ratio', () => {
  const box = resolveCorridorArtworkBox(390, 844, 1920, 1080, 44, 24);
  const ratio = box.width / box.height;
  assert.ok(Math.abs(ratio - 16 / 9) < 0.05);
  assert.ok(box.topOffset >= 44 + 76);
});

test('WP3 multi-angle lighting offers >= 3 distinct gallery angles with dramatic shadow shift & beam peak', () => {
  assert.ok(SPOTLIGHT_ANGLE_ORDER.length >= 3);
  assert.equal(getNextSpotlightAngle('left-45'), 'overhead');
  assert.equal(getNextSpotlightAngle('overhead'), 'right-45');
  assert.equal(getNextSpotlightAngle('right-45'), 'grazing-wide');
  assert.equal(getNextSpotlightAngle('grazing-wide'), 'left-45');

  const leftM = computeCorridorPageMetrics(0, 'left-45');
  const rightM = computeCorridorPageMetrics(0, 'right-45');
  assert.ok(leftM.frameShadowShiftX > 20, 'left-45 lamp must cast dramatic shadow to the right');
  assert.ok(rightM.frameShadowShiftX < -20, 'right-45 lamp must cast dramatic shadow to the left');
  assert.ok(SPOTLIGHT_LAMP_PRESETS['warm-3200k'].peakAlpha >= 0.50);
  assert.ok(SPOTLIGHT_ANGLE_SPECS['left-45'].unlitSideShadeOpacity >= 0.50);
  assert.ok(SPOTLIGHT_ANGLE_SPECS['left-45'].litEdges.left > SPOTLIGHT_ANGLE_SPECS['left-45'].litEdges.right);
});

test('WP3 anti-banding guardrail: grain dither Rect is rendered ABOVE spotlight cone Path', () => {
  const modal = readFile('src/components/gallery/DarkroomGalleryWalkModal.tsx');
  const conePos = modal.indexOf('url(#corridorCone)');
  const grainPos = modal.indexOf('url(#corridorDitherGrain)');
  assert.ok(conePos > 0 && grainPos > conePos, 'plaster dither grain must layer above spotlight cone');
});
