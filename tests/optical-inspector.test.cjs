const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const rootDir = path.resolve(__dirname, '..');
const readProjectFile = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

const {
  supportsValueCheckFilter,
  resolveValueCheckFilter,
  cycleValueCheckMode,
  cycleSpiralOrientation,
  buildOpticalCanvasTransform,
  computeCinema235Mask,
  buildGoldenSpiralGeometry,
} = loadTsModule('src/utils/opticalInspector.ts');

test('value check filter is strictly Android-gated and returns valid ColorMatrix filter arrays', () => {
  assert.equal(supportsValueCheckFilter('android'), true);
  assert.equal(supportsValueCheckFilter('ios'), false);

  assert.equal(resolveValueCheckFilter('off', 'android'), undefined);
  assert.equal(resolveValueCheckFilter('grayscale', 'ios'), undefined);
  assert.equal(resolveValueCheckFilter('high-contrast', 'ios'), undefined);

  assert.deepEqual(resolveValueCheckFilter('grayscale', 'android'), [{ grayscale: 1 }]);
  assert.deepEqual(resolveValueCheckFilter('high-contrast', 'android'), [
    { grayscale: 1 },
    { contrast: 1.45 },
  ]);

  assert.equal(cycleValueCheckMode('off'), 'grayscale');
  assert.equal(cycleValueCheckMode('grayscale'), 'high-contrast');
  assert.equal(cycleValueCheckMode('high-contrast'), 'off');
});

test('buildOpticalCanvasTransform places translate BEFORE scaleX to prevent inverted pan under mirrorX', () => {
  const normal = buildOpticalCanvasTransform(40, -20, 2, false);
  assert.deepEqual(normal, [
    { translateX: 40 },
    { translateY: -20 },
    { scaleX: 2 },
    { scaleY: 2 },
  ]);

  const mirrored = buildOpticalCanvasTransform(40, -20, 2, true);
  assert.deepEqual(mirrored, [
    { translateX: 40 },
    { translateY: -20 },
    { scaleX: -2 },
    { scaleY: 2 },
  ]);
  // Verify translateX precedes scaleX in the transform array
  assert.equal(Object.keys(mirrored[0])[0], 'translateX');
  assert.equal(Object.keys(mirrored[2])[0], 'scaleX');
});

test('computeCinema235Mask and buildGoldenSpiralGeometry handle all aspect ratios and orientations', () => {
  // Portrait 3:4 -> horizontal letterbox bars
  const portraitMask = computeCinema235Mask(300, 400);
  assert.ok(portraitMask.barHeight > 0);
  assert.equal(portraitMask.pillarWidth, 0);
  assert.ok(Math.abs(portraitMask.frameWidth / portraitMask.frameHeight - 2.35) < 0.01);

  // Ultra-wide 3:1 -> vertical pillarbox bars
  const wideMask = computeCinema235Mask(900, 300);
  assert.equal(wideMask.barHeight, 0);
  assert.ok(wideMask.pillarWidth > 0);
  assert.ok(Math.abs(wideMask.frameWidth / wideMask.frameHeight - 2.35) < 0.01);

  // All 4 golden spiral orientations
  for (let o = 0; o < 4; o += 1) {
    const spiral = buildGoldenSpiralGeometry(400, 300, o);
    assert.match(spiral.spiralPath, /^M /);
    assert.equal(spiral.guideLines.length, 6);
    assert.ok(spiral.focalPoint.x >= 0 && spiral.focalPoint.x <= 400);
    assert.ok(spiral.focalPoint.y >= 0 && spiral.focalPoint.y <= 300);
    assert.equal(cycleSpiralOrientation(o), (o + 1) % 4);
  }
});

test('ViewerCompositionOverlay has ZERO text elements and viewer integrates Android-only filter isolation + KeepAwake lock', () => {
  const overlaySrc = readProjectFile('src/components/viewer/ViewerCompositionOverlay.tsx');
  const overlayCodeOnly = overlaySrc.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert.doesNotMatch(overlayCodeOnly, /<Text\b|<TSpan\b|SvgText/);

  const canvasSrc = readProjectFile('src/components/viewer/ZoomableImageCanvas.tsx');
  assert.match(canvasSrc, /buildOpticalCanvasTransform/);
  assert.match(canvasSrc, /mirrorXShared/);
  assert.match(canvasSrc, /resolveValueCheckFilter\(valueCheckMode, Platform\.OS\)/);
  assert.match(canvasSrc, /ViewerCompositionOverlay/);
  assert.match(canvasSrc, /!isReferenceLocked/);

  const toolbarSrc = readProjectFile('src/components/viewer/DarkroomOpticalToolbar.tsx');
  assert.match(toolbarSrc, /supportsValueCheckFilter\(Platform\.OS\)/);
  assert.match(toolbarSrc, /UNLOCK_HOLD_DURATION_MS/);

  const viewerSrc = readProjectFile('src/screens/ImageViewerScreen.tsx');
  assert.match(viewerSrc, /activateKeepAwakeAsync/);
  assert.match(viewerSrc, /deactivateKeepAwake/);
  assert.match(viewerSrc, /lastLockedBackPressAtRef/);
  assert.match(viewerSrc, /referenceLockedRef\.current/);
  assert.match(viewerSrc, /!opticalState\.referenceLocked/);
});
