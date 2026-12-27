const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  CORRIDOR_ASPECT_MAX,
  CORRIDOR_ASPECT_MIN,
  CORRIDOR_BACKING_PLATE_HEX,
  CORRIDOR_CORE_FLAT_TOP_POSITIONS,
  CORRIDOR_CORE_FLAT_TOP_WEIGHTS,
  CORRIDOR_FRAMING_DARK_WALL_HEX,
  CORRIDOR_PLACARD_OFFSET_DP,
  CORRIDOR_SHADOW_BLEED_DP,
  CORRIDOR_WALL_BASE_HEX,
  CORRIDOR_WALL_GRAIN_OPACITY,
  CORRIDOR_WASH_FLAT_TOP_POSITIONS,
  CORRIDOR_WASH_FLAT_TOP_WEIGHTS,
  SPOTLIGHT_ANGLE_ORDER,
  SPOTLIGHT_ANGLE_SPECS,
  SPOTLIGHT_LAMP_PRESETS,
  buildCubicSpotlightStops,
  computeCorridorCastShadows,
  computeCorridorPageMetrics,
  computeCorridorWallWashGeometry,
  computeFramingProjectorRect,
  estimateCompositedWallCoreRgb,
  formatCorridorAspectLabel,
  getNextSpotlightAngle,
  resolveCorridorArtworkBox,
  sampleCorridorWallWashRgb,
  sanitizeCorridorCaptionTitle,
} = loadTsModule('src/utils/spotlightCorridorMath.ts');

const rootDir = path.resolve(__dirname, '..');
const readFile = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

function meanLum(rgb) {
  return (rgb.r + rgb.g + rgb.b) / 3;
}

test('buildCubicSpotlightStops and wide flat-top wash curves preserve 85%–100% plateau through 38%', () => {
  const stops = buildCubicSpotlightStops(0.28, 9);
  assert.equal(stops.length, 9);
  assert.equal(stops[0].offset, 0);
  assert.equal(stops[8].offset, 1);
  assert.equal(stops[8].opacity, 0);
  for (let i = 1; i < stops.length; i += 1) {
    assert.ok(stops[i].opacity <= stops[i - 1].opacity);
  }

  for (const [positions, weights] of [
    [CORRIDOR_WASH_FLAT_TOP_POSITIONS, CORRIDOR_WASH_FLAT_TOP_WEIGHTS],
    [CORRIDOR_CORE_FLAT_TOP_POSITIONS, CORRIDOR_CORE_FLAT_TOP_WEIGHTS],
  ]) {
    assert.equal(positions.length, weights.length);
    const plateauIdx = positions.indexOf(0.38);
    assert.ok(plateauIdx > 0, 'wide flat-top curve must include 38% plateau shoulder');
    for (let i = 0; i <= plateauIdx; i += 1) {
      assert.ok(weights[i] >= 0.85 && weights[i] <= 1, `flat-top weight[${i}] must stay in 85%–100%`);
    }
    assert.equal(weights[weights.length - 1], 0);
  }
});

test('Gate 1 wall palette, #3E3A35–#4C4740 lit core range, framing contrast, and 3-lamp separation', () => {
  assert.equal(CORRIDOR_WALL_BASE_HEX, '#060607');
  assert.equal(CORRIDOR_FRAMING_DARK_WALL_HEX, '#050507');
  assert.equal(CORRIDOR_BACKING_PLATE_HEX, '#141416');
  assert.ok(CORRIDOR_WALL_GRAIN_OPACITY >= 0.015 && CORRIDOR_WALL_GRAIN_OPACITY <= 0.025);
  assert.ok(
    CORRIDOR_SHADOW_BLEED_DP >= 72,
    'shadow canvas bleed must protect 24dp offset + >=2.4*sigma (48dp) blur tail from clipping on lit wall',
  );
  assert.ok(
    CORRIDOR_PLACARD_OFFSET_DP >= 44 && CORRIDOR_PLACARD_OFFSET_DP <= 52,
    'placard must clear overhead +24dp offset + 20dp blur cast shadow',
  );

  // Composited lit wall core must sit cleanly in #3E3A35..#4C4740 band (luminance 60..76)
  const warmRgb = estimateCompositedWallCoreRgb('warm-3200k');
  const neutralRgb = estimateCompositedWallCoreRgb('neutral-4200k');
  const amberRgb = estimateCompositedWallCoreRgb('amber-2700k');
  for (const rgb of [warmRgb, neutralRgb, amberRgb]) {
    const lum = Math.round(meanLum(rgb));
    assert.ok(lum >= 60 && lum <= 76, `lit wall core luminance out of target range (#3E..#4C): ${lum}`);
  }
  assert.ok(neutralRgb.b > neutralRgb.r, 'neutral 4200K must read noticeably cooler than warm/amber');
  assert.ok(
    amberRgb.r - amberRgb.b > warmRgb.r - warmRgb.b + 4,
    'amber 2700K must read visibly warmer than warm 3200K',
  );

  // Framing projector lit wall must fall in #282623..#322F2B luminance band (~38..50)
  for (const preset of Object.values(SPOTLIGHT_LAMP_PRESETS)) {
    const hex = preset.framingWallHex.replace('#', '');
    const lum = (parseInt(hex.slice(0, 2), 16) + parseInt(hex.slice(2, 4), 16) + parseInt(hex.slice(4, 6), 16)) / 3;
    assert.ok(lum >= 38 && lum <= 50, `framing wall luminance out of #28..#32 band: ${preset.framingWallHex}`);
  }

  // Strict elliptical narrowing and left/right mirror symmetry
  const leftSpec = SPOTLIGHT_ANGLE_SPECS['left-45'];
  const topSpec = SPOTLIGHT_ANGLE_SPECS.overhead;
  const rightSpec = SPOTLIGHT_ANGLE_SPECS['right-45'];
  assert.ok(leftSpec.washEllipseScaleX < 0.72 && topSpec.washEllipseScaleX < 0.72, 'horizontal spread must be narrowed');
  assert.equal(leftSpec.washBiasXRatio, -rightSpec.washBiasXRatio);
  assert.equal(leftSpec.coreBiasXRatio, -rightSpec.coreBiasXRatio);
  assert.equal(leftSpec.washTiltDeg, -rightSpec.washTiltDeg);
  assert.equal(leftSpec.coreTiltDeg, -rightSpec.coreTiltDeg);
  assert.equal(topSpec.washBiasXRatio, 0);
  assert.equal(topSpec.washTiltDeg, 0);
});

test('Gate 1 wall wash extends 60–90dp+ below artwork and lights shadow landing zones while keeping opposite corners dark', () => {
  const stageW = 390;
  const stageH = 844;
  const box = resolveCorridorArtworkBox(stageW, stageH, 900, 1200, 44, 24);
  const artBottom = box.topOffset + box.height;
  const artRight = box.leftOffset + box.width;
  const artLeft = box.leftOffset;
  const artMidX = box.leftOffset + box.width * 0.5;

  for (const angleId of ['left-45', 'overhead', 'right-45']) {
    const geom = computeCorridorWallWashGeometry(stageW, stageH, box, angleId);
    assert.ok(
      geom.belowArtworkReachDp >= 60,
      `${angleId} illuminated wall must extend >= 60dp below artwork bottom, got ${geom.belowArtworkReachDp}dp`,
    );
  }

  // Left-45: lower-right cast shadow landing zone (+24, +20) & +70dp below are brightly lit;
  // upper-right & lower-left opposite corners sink to deep #060607 darkness
  const leftShadowWall = sampleCorridorWallWashRgb(stageW, stageH, box, 'left-45', 'warm-3200k', artRight + 24, artBottom + 20);
  const leftBelowWall = sampleCorridorWallWashRgb(stageW, stageH, box, 'left-45', 'warm-3200k', artMidX + 35, artBottom + 70);
  const leftDarkTopRight = sampleCorridorWallWashRgb(stageW, stageH, box, 'left-45', 'warm-3200k', stageW - 10, 40);
  const leftDarkBottomLeft = sampleCorridorWallWashRgb(stageW, stageH, box, 'left-45', 'warm-3200k', 10, stageH - 80);
  assert.ok(meanLum(leftShadowWall) >= 40, `left-45 shadow zone must be clearly lit, got lum ${meanLum(leftShadowWall).toFixed(1)}`);
  assert.ok(meanLum(leftBelowWall) >= 34, `left-45 +70dp below artwork must stay lit, got lum ${meanLum(leftBelowWall).toFixed(1)}`);
  assert.ok(meanLum(leftDarkTopRight) <= 10, `left-45 upper-right corner must stay dark, got lum ${meanLum(leftDarkTopRight).toFixed(1)}`);
  assert.ok(meanLum(leftDarkBottomLeft) <= 10, `left-45 lower-left corner must stay dark, got lum ${meanLum(leftDarkBottomLeft).toFixed(1)}`);

  // Overhead: directly below artwork (+24dp shadow & +75dp below) are brightly lit; outer corners stay dark
  const topShadowWall = sampleCorridorWallWashRgb(stageW, stageH, box, 'overhead', 'warm-3200k', artMidX, artBottom + 24);
  const topBelowWall = sampleCorridorWallWashRgb(stageW, stageH, box, 'overhead', 'warm-3200k', artMidX, artBottom + 75);
  const topDarkOuterLeft = sampleCorridorWallWashRgb(stageW, stageH, box, 'overhead', 'warm-3200k', 10, 70);
  const topDarkOuterRight = sampleCorridorWallWashRgb(stageW, stageH, box, 'overhead', 'warm-3200k', stageW - 10, stageH - 80);
  assert.ok(meanLum(topShadowWall) >= 52, `overhead shadow zone must be brightly lit, got lum ${meanLum(topShadowWall).toFixed(1)}`);
  assert.ok(meanLum(topBelowWall) >= 40, `overhead +75dp below artwork must stay lit, got lum ${meanLum(topBelowWall).toFixed(1)}`);
  assert.ok(meanLum(topDarkOuterLeft) <= 10 && meanLum(topDarkOuterRight) <= 10, 'overhead outer corners must drop to #060607');

  // Right-45 exact mirror symmetry with Left-45
  const rightShadowWall = sampleCorridorWallWashRgb(stageW, stageH, box, 'right-45', 'warm-3200k', artLeft - 24, artBottom + 20);
  assert.equal(rightShadowWall.r, leftShadowWall.r);
  assert.equal(rightShadowWall.g, leftShadowWall.g);
  assert.equal(rightShadowWall.b, leftShadowWall.b);

  // Landscape 16:9 artwork also illuminates lower/side shadow zones while preserving dark opposite corners
  const wideBox = resolveCorridorArtworkBox(stageW, stageH, 1920, 1080, 44, 24);
  const wideBottom = wideBox.topOffset + wideBox.height;
  const wideRight = wideBox.leftOffset + wideBox.width;
  const wideMidX = wideBox.leftOffset + wideBox.width * 0.5;
  const wideLeftShadow = sampleCorridorWallWashRgb(stageW, stageH, wideBox, 'left-45', 'warm-3200k', wideRight + 24, wideBottom + 20);
  const wideTopShadow = sampleCorridorWallWashRgb(stageW, stageH, wideBox, 'overhead', 'warm-3200k', wideMidX, wideBottom + 24);
  const wideDarkCorner = sampleCorridorWallWashRgb(stageW, stageH, wideBox, 'left-45', 'warm-3200k', stageW - 10, 40);
  assert.ok(meanLum(wideLeftShadow) >= 34, `landscape left-45 shadow zone must be lit, got ${meanLum(wideLeftShadow).toFixed(1)}`);
  assert.ok(meanLum(wideTopShadow) >= 52, `landscape overhead shadow zone must be brightly lit, got ${meanLum(wideTopShadow).toFixed(1)}`);
  assert.ok(meanLum(wideDarkCorner) <= 10, 'landscape left-45 upper-right corner must stay dark');
});

test('computeCorridorPageMetrics keeps centered artwork 100% pure and limits off-center ambient dim to 8%–15%', () => {
  const center = computeCorridorPageMetrics(0, 'overhead');
  const mid = computeCorridorPageMetrics(0.5, 'overhead');
  const far = computeCorridorPageMetrics(1.0, 'overhead');

  assert.equal(center.focusFactor, 1);
  assert.equal(center.ambientDimOpacity, 0);
  assert.equal(center.placardOpacity, 1);
  assert.equal(center.artworkScale, 1);

  assert.ok(mid.focusFactor < center.focusFactor && mid.focusFactor > far.focusFactor);
  assert.equal(mid.placardOpacity, 0);
  assert.ok(far.ambientDimOpacity >= 0.08 && far.ambientDimOpacity <= 0.15, `expected 8%–15% dim, got ${far.ambientDimOpacity}`);
});

test('Gate 1 dual-layer cast shadows, single-side 0.75->0 rim light, and +6% / 0.16 surface light', () => {
  assert.equal(SPOTLIGHT_ANGLE_ORDER.length, 4);
  assert.equal(getNextSpotlightAngle('left-45'), 'overhead');
  assert.equal(getNextSpotlightAngle('overhead'), 'right-45');
  assert.equal(getNextSpotlightAngle('right-45'), 'grazing-wide');
  assert.equal(getNextSpotlightAngle('grazing-wide'), 'left-45');

  const left = computeCorridorCastShadows('left-45', 0);
  const top = computeCorridorCastShadows('overhead', 0);
  const right = computeCorridorCastShadows('right-45', 0);

  assert.equal(left.contact.opacity, 0.80);
  assert.equal(left.contact.blur, 6);
  assert.equal(left.penumbra.opacity, 0.68);
  assert.equal(left.penumbra.blur, 20);
  assert.equal(left.penumbra.dx, 24);
  assert.equal(left.penumbra.dy, 20);
  assert.equal(right.penumbra.dx, -24);
  assert.equal(right.penumbra.dy, 20);
  assert.equal(top.contact.dx, 0);
  assert.equal(top.penumbra.dx, 0);
  assert.equal(top.penumbra.dy, 24);
  assert.equal(top.penumbra.opacity, 0.68);
  assert.equal(top.penumbra.blur, 20);

  // Dark frameless backing plate: zero uniform border; only lit side(s) carry 0.75 -> 0 catch-light
  for (const spec of Object.values(SPOTLIGHT_ANGLE_SPECS)) {
    assert.equal('uniformBevelAlpha' in spec.rimDecay, false, 'uniform all-around border alpha must be removed');
  }
  assert.equal(SPOTLIGHT_ANGLE_SPECS['left-45'].rimDecay.topPeak, 0.75);
  assert.equal(SPOTLIGHT_ANGLE_SPECS['left-45'].rimDecay.leftPeak, 0.75);
  assert.equal(SPOTLIGHT_ANGLE_SPECS['left-45'].rimDecay.rightPeak, 0);
  assert.equal(SPOTLIGHT_ANGLE_SPECS.overhead.rimDecay.topPeak, 0.75);
  assert.equal(SPOTLIGHT_ANGLE_SPECS.overhead.rimDecay.leftPeak, 0);
  assert.equal(SPOTLIGHT_ANGLE_SPECS.overhead.rimDecay.rightPeak, 0);
  assert.equal(SPOTLIGHT_ANGLE_SPECS['right-45'].rimDecay.topPeak, 0.75);
  assert.equal(SPOTLIGHT_ANGLE_SPECS['right-45'].rimDecay.rightPeak, 0.75);
  assert.equal(SPOTLIGHT_ANGLE_SPECS['right-45'].rimDecay.leftPeak, 0);

  // Restrained directional artwork surface lighting (+6% lit corner lift, 0.16 opposite dark falloff; 0 in framing)
  for (const id of ['left-45', 'overhead', 'right-45']) {
    const sl = SPOTLIGHT_ANGLE_SPECS[id].surfaceLight;
    assert.equal(sl.highlightAlpha, 0.06);
    assert.equal(sl.shadeAlpha, 0.16);
  }
  assert.equal(SPOTLIGHT_ANGLE_SPECS['grazing-wide'].surfaceLight.highlightAlpha, 0);
  assert.equal(SPOTLIGHT_ANGLE_SPECS['grazing-wide'].surfaceLight.shadeAlpha, 0);
});

test('resolveCorridorArtworkBox constrains width to 72%–76% with >= 44dp wall margins and safe aspect clamping', () => {
  for (const [w, h] of [
    [360, 800],
    [390, 844],
    [412, 915],
  ]) {
    const box = resolveCorridorArtworkBox(w, h, 1920, 1080, 44, 24);
    const widthRatio = box.width / w;
    assert.ok(
      widthRatio >= 0.72 && widthRatio <= 0.76,
      `artwork max width ratio on ${w}x${h} must sit in 72%–76%, got ${(widthRatio * 100).toFixed(1)}%`,
    );
    assert.ok(box.leftOffset >= 44, `horizontal wall margin must be >= 44dp on ${w}x${h}, got ${box.leftOffset}`);
  }

  const normal = resolveCorridorArtworkBox(390, 844, 1920, 1080, 44, 24);
  assert.equal(normal.needsSafeCrop, false);
  assert.ok(Math.abs(normal.width / normal.height - 16 / 9) < 0.05);

  const tall = resolveCorridorArtworkBox(390, 844, 600, 1800, 44, 24);
  assert.equal(tall.needsSafeCrop, true);
  assert.ok(tall.width / tall.height >= CORRIDOR_ASPECT_MIN - 0.03);

  // Compact 360x740 Android screen with 9:16 portrait must leave room for 48dp placard above bottom dock (~123dp)
  const compactTall = resolveCorridorArtworkBox(360, 740, 1080, 1920, 32, 16);
  const compactPlacardBottom = compactTall.topOffset + compactTall.height + CORRIDOR_PLACARD_OFFSET_DP + 24;
  assert.ok(
    compactPlacardBottom <= 740 - 123,
    `compact screen placard bottom (${compactPlacardBottom}) must clear bottom dock top (617)`,
  );

  const ultraWide = resolveCorridorArtworkBox(390, 844, 2520, 1000, 44, 24);
  assert.equal(ultraWide.needsSafeCrop, true);
  assert.ok(ultraWide.width / ultraWide.height <= CORRIDOR_ASPECT_MAX + 0.04);

  // Framing projector expands cleanly 16–18dp outside artwork on all 4 sides
  const projector = computeFramingProjectorRect(390, 844, normal);
  assert.equal(projector.width, normal.width + 34);
  assert.equal(projector.height, normal.height + 34);
  assert.ok(projector.x < normal.leftOffset && projector.y < normal.topOffset);

  // Relocated gallery caption/aspect helpers
  assert.equal(formatCorridorAspectLabel(1920, 1080), '16:9');
  assert.equal(sanitizeCorridorCaptionTitle('1000490478.jpg'), null);
  assert.equal(sanitizeCorridorCaptionTitle('IMG_20260506.png'), null);
  assert.equal(sanitizeCorridorCaptionTitle('Nocturne Study.jpg'), 'Nocturne Study');
});

test('Gate 1 structural guardrails: zero tactile jump button, zero uniform frame border, grain strictly above wall wash', () => {
  const modal = readFile('src/components/gallery/DarkroomGalleryWalkModal.tsx');
  assert.equal(modal.includes('corridorCone'), false, 'floating volumetric cone must be removed');
  assert.equal(modal.includes('CorridorPinSpotVignette'), false, 'artwork corner-darkening vignette must be removed');
  assert.equal(modal.includes('unlitSideShadeOpacity'), false, 'artwork surface dark mud gradient must be removed');
  assert.equal(modal.includes('onOpenTactile'), false, 'deprecated tactile jump prop must be removed from Darkroom');
  assert.equal(modal.includes('aperture-outline'), false, 'deprecated tactile button must be removed from Darkroom dock');
  assert.equal(modal.includes('tactileArtifactMath'), false, 'must not depend on deleted tactileArtifactMath');
  assert.equal(modal.includes('uniformBevelAlpha'), false, 'uniform bright all-around frame border must be removed');

  const skiaWallPos = modal.indexOf('<SkiaCorridorWallStage');
  const grainPos = modal.indexOf('<CorridorWallGrainOverlay');
  assert.ok(skiaWallPos > 0 && grainPos > skiaWallPos, '1.8% grain dither must render strictly ABOVE wall wash');
  assert.ok(modal.includes('CORRIDOR_WASH_FLAT_TOP_POSITIONS'), 'must use wide flat-top radial gradient stops');
  assert.ok(modal.includes('CORRIDOR_BACKING_PLATE_HEX'), 'must use #141416 dark matte backing plate');
  assert.ok(modal.includes('CORRIDOR_PLACARD_OFFSET_DP'), 'placard must clear cast shadow via >= 44dp offset');
  assert.ok(modal.includes("blendMode: 'screen'"), 'Skia wall wash must use screen blend mode');
  assert.ok(modal.includes("blendMode: 'softLight'"), 'Skia wall wash must use softLight blend mode');
  assert.ok(modal.includes('isSkiaRuntimeAvailable'), 'must gate Skia behind safe OTA runtime probe');
  assert.ok(modal.includes('WALL_GRAIN_DOTS'), 'must use 32x32 non-periodic micro-grain pattern');
  assert.ok(modal.includes('contactDxSV'), 'dual cast shadows must smoothly animate on lamp angle switch');
});
