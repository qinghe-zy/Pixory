const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { Jimp } = require('jimp');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  generateDeckleEdgeGeometry,
  clearDeckleEdgeCacheForTest,
} = loadTsModule('src/utils/deckleEdgeGeometry.ts');

const {
  DEFAULT_ZINE_PHYSICAL_CRAFT,
  MAX_AMBIENT_LIGHT_ALPHA,
  normalizeZinePhysicalCraft,
  resolveEffectivePaperTexture,
  resolveEffectiveFrameMount,
  isFrameMountCompatibleWithBorder,
  resolveInkIntoPaperSpec,
  resolveDecklePulpColor,
  resolveMatteDarkroomSpec,
  resolveBookGutterSpec,
  resolveFinishCraftVisualSpec,
  resolveAvailableAmbientLights,
  resolveEffectiveAmbientLight,
  resolveAmbientLightBounds,
  resolveLayoutCraftCapabilities,
  ZINE_CRAFT_PRESETS,
  ZINE_FINISH_CRAFT_OPTIONS,
  ZINE_FRAME_MOUNT_OPTIONS,
  ZINE_PAPER_TEXTURE_OPTIONS,
  matchCraftPresetId,
} = loadTsModule('src/utils/zinePhysicalCraft.ts');

const {
  EXPONENT_DEVICE_MOTION_MODULE_NAME,
  MAX_TILT_ANGLE_DEG,
  MAX_TILT_ANGLE_RAD,
  STATIC_45_LIGHT_TILT,
  isDeviceMotionAvailable,
  getDeviceMotionModule,
  __setDeviceMotionRuntimeOverrideForTest,
  wrapAngleDeltaRad,
  normalizeClampedTiltRad,
  stepTiltLowPassFilter,
} = loadTsModule('src/utils/deviceMotionRuntime.ts');

const rootDir = path.resolve(__dirname, '..');
const readProjectFile = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

test('Phase 1 Deckle Edge: deterministic 3-frequency torn path, gentle amplitude <=2.5dp, <200 vertices, soft corners, and LRU cache', () => {
  clearDeckleEdgeCacheForTest();

  const previewCases = [
    [280, 373, 17],
    [320, 213, 42],
    [280, 280, 108],
    [230, 408, 777],
  ];

  for (const [w, h, seed] of previewCases) {
    const a = generateDeckleEdgeGeometry({ width: w, height: h, seed });
    const b = generateDeckleEdgeGeometry({ width: w, height: h, seed });
    const diffSeed = generateDeckleEdgeGeometry({ width: w, height: h, seed: seed + 1 });

    // Strict determinism + cache hit
    assert.strictEqual(a, b, 'Repeated (w,h,seed) call should hit deterministic cache');
    assert.notEqual(a.mainPathD, diffSeed.mainPathD, 'Distinct seeds must produce distinct organic torn paths');

    // Aesthetic discipline: gentle amplitude <= 2.5dp at preview scale (no deep sawtooth)
    const scale = Math.min(w, h) / 280;
    assert.ok(a.ampPx >= 1.5 && a.ampPx <= 2.5 * Math.max(1, scale) + 0.05, `ampPx=${a.ampPx} exceeded gentle deckle range`);
    // Vertex budget strictly < 200 for 60fps Android rendering
    assert.ok(a.vertexCount > 60 && a.vertexCount < 200, `vertexCount=${a.vertexCount} must stay < 200`);

    // Valid closed SVG paths with zero NaN/Infinity
    for (const d of [a.mainPathD, a.pulpOuterPathD, a.pulpShiftPathD]) {
      assert.ok(d.startsWith('M') && d.endsWith('Z'));
      assert.equal(/NaN|Infinity|undefined/.test(d), false);
    }
    assert.ok(a.topLeftHighlightPathD.startsWith('M') && !a.topLeftHighlightPathD.endsWith('Z'));
    assert.equal(/NaN|Infinity|undefined/.test(a.topLeftHighlightPathD), false);

    // Corner tuck check: no vertex sits at raw sharp (0, 0) or (w, h)
    const coords = [...a.mainPathD.matchAll(/[ML]([\d.]+)\s+([\d.]+)/g)].map((m) => [
      Number(m[1]),
      Number(m[2]),
    ]);
    assert.equal(coords.length, a.vertexCount);
    for (const [px, py] of coords) {
      const distTopLeft = Math.hypot(px, py);
      const distBotRight = Math.hypot(w - px, h - py);
      assert.ok(distTopLeft > 3, `Sharp mechanical top-left corner detected at (${px},${py})`);
      assert.ok(distBotRight > 3, `Sharp mechanical bottom-right corner detected at (${px},${py})`);
    }
  }

  // HD export scaling also maintains < 200 vertices
  const hd = generateDeckleEdgeGeometry({ width: 1440, height: 1920, seed: 99 });
  assert.ok(hd.vertexCount < 200, `HD deckle vertexCount=${hd.vertexCount} must stay < 200`);
});

test('Phase 1 Paper Texture Assets: 4 transparent-background 256x256 RGBA PNGs totaling < 150 KB with >50% transparent voids', async () => {
  const dir = path.join(rootDir, 'assets/textures/paper');
  const expectedFiles = [
    'cotton-fiber.png',
    'unryu-washi.png',
    'fine-tooth.png',
    'baryta-silver.png',
  ];

  let totalBytes = 0;
  for (const name of expectedFiles) {
    const filePath = path.join(dir, name);
    assert.ok(fs.existsSync(filePath), `Missing paper texture asset: ${name}`);
    const stat = fs.statSync(filePath);
    totalBytes += stat.size;

    const img = await Jimp.read(filePath);
    assert.equal(img.bitmap.width, 256);
    assert.equal(img.bitmap.height, 256);

    let zeroAlpha = 0;
    const totalPixels = 256 * 256;
    for (let i = 3; i < img.bitmap.data.length; i += 4) {
      if (img.bitmap.data[i] === 0) zeroAlpha += 1;
    }
    const transparentRatio = zeroAlpha / totalPixels;
    assert.ok(
      transparentRatio >= 0.5,
      `${name} must have transparent background (>=50% alpha=0 to prevent dark washout), got ${(transparentRatio * 100).toFixed(1)}%`,
    );
  }
  assert.ok(
    totalBytes < 150 * 1024,
    `4 paper textures total ${(totalBytes / 1024).toFixed(1)} KB exceeded 150 KB budget`,
  );
});

test('Phase 2 Curated Craft Specs: pure defaults, legacy migration, layout-aware mount matching, single-source specs & restrained gutter', () => {
  // Q1=A Pure minimalist defaults & zero manual inkIntoPaper switch
  assert.deepEqual(normalizeZinePhysicalCraft(null), DEFAULT_ZINE_PHYSICAL_CRAFT);
  assert.equal(DEFAULT_ZINE_PHYSICAL_CRAFT.paperTexture, 'none');
  assert.equal(DEFAULT_ZINE_PHYSICAL_CRAFT.frameMount, 'none');
  assert.equal(DEFAULT_ZINE_PHYSICAL_CRAFT.finishCraft, 'none');
  assert.equal(DEFAULT_ZINE_PHYSICAL_CRAFT.ambientLight, 'none');
  assert.equal(DEFAULT_ZINE_PHYSICAL_CRAFT.bookGutter, false);
  assert.equal('inkIntoPaper' in DEFAULT_ZINE_PHYSICAL_CRAFT, false);

  // Curated counts (4 presets, 4 paper textures, 5 frame mounts, 4 finish crafts — zero ugly black box / darkroom-proof / foil-uv-black)
  assert.equal(ZINE_CRAFT_PRESETS.length, 4);
  assert.equal(ZINE_PAPER_TEXTURE_OPTIONS.length, 4);
  assert.equal(ZINE_FRAME_MOUNT_OPTIONS.length, 5);
  assert.equal(ZINE_FINISH_CRAFT_OPTIONS.length, 4);
  assert.equal(matchCraftPresetId(DEFAULT_ZINE_PHYSICAL_CRAFT), 'pure');

  // Legacy preference migration (zero crash on old stored values)
  assert.equal(normalizeZinePhysicalCraft({ paperTexture: 'auto', frameMount: 'auto' }).paperTexture, 'none');
  assert.equal(normalizeZinePhysicalCraft({ paperTexture: 'grain-subtle' }).paperTexture, 'cotton-fiber');
  assert.equal(normalizeZinePhysicalCraft({ paperTexture: 'fine-tooth' }).paperTexture, 'cotton-fiber');
  assert.equal(normalizeZinePhysicalCraft({ frameMount: 'darkroom-proof' }).frameMount, 'none');
  assert.equal(normalizeZinePhysicalCraft({ frameMount: 'raw-bevel' }).frameMount, 'none');
  assert.equal(normalizeZinePhysicalCraft({ frameMount: 'hairline-offset' }).frameMount, 'none');
  assert.equal(normalizeZinePhysicalCraft({ finishCraft: 'foil-uv-black' }).finishCraft, 'none');
  assert.equal(normalizeZinePhysicalCraft({ paperTexture: 'unryu-washi', frameMount: 'plate-mark' }).paperTexture, 'unryu-washi');
  assert.equal(normalizeZinePhysicalCraft({ paperTexture: 'none', frameMount: 'none', bookGutter: true }).bookGutter, true);

  // What-you-pick-is-what-you-get paper textures
  assert.equal(resolveEffectivePaperTexture({ override: 'none', editionTexture: 'cotton-fiber', isDarkPaper: false }), 'none');
  assert.equal(resolveEffectivePaperTexture({ override: 'auto', editionTexture: 'cotton-fiber', isDarkPaper: true }), 'none');
  assert.equal(resolveEffectivePaperTexture({ override: 'unryu-washi', editionTexture: 'cotton-fiber', isDarkPaper: false }), 'unryu-washi');

  // Layout-aware mount capability matrix (single / multi / full-bleed / contact-sheet / die-cut border)
  const fullBleedCaps = resolveLayoutCraftCapabilities('passe-partout', { template: 'full-bleed-edge', imageCount: 1 });
  assert.equal(fullBleedCaps.activeMount, 'none');
  assert.equal(fullBleedCaps.isRequestedMountDegraded, true);
  assert.ok(fullBleedCaps.contextHint && fullBleedCaps.contextHint.includes('全出血'));

  const contactCaps = resolveLayoutCraftCapabilities('plate-mark', { template: 'contact-sheet', imageCount: 6 });
  assert.equal(contactCaps.activeMount, 'none');
  assert.equal(contactCaps.isRequestedMountDegraded, true);

  const multiPlateCaps = resolveLayoutCraftCapabilities('plate-mark', { template: 'paired-dialogue', imageCount: 2 });
  assert.equal(multiPlateCaps.activeMount, 'plate-mark');
  assert.equal(multiPlateCaps.activeMountMode, 'group-plate');

  const multiMatCaps = resolveLayoutCraftCapabilities('passe-partout', { template: 'paired-dialogue', imageCount: 2 });
  assert.equal(multiMatCaps.activeMount, 'passe-partout');
  assert.equal(multiMatCaps.activeMountMode, 'compact');

  // Die-cut postcard border mutual exclusion
  assert.equal(resolveEffectiveFrameMount({ override: 'none', borderId: null }), 'none');
  assert.equal(resolveEffectiveFrameMount({ override: 'passe-partout', borderId: 'deckle-edge' }), 'none');
  assert.equal(resolveEffectiveFrameMount({ override: 'plate-mark', borderId: 'deckle-edge' }), 'none');
  assert.equal(resolveEffectiveFrameMount({ override: 'archival-corners', borderId: 'deckle-edge' }), 'archival-corners');
  assert.equal(resolveEffectiveFrameMount({ override: 'gallery-float', borderId: 'deckle-edge' }), 'gallery-float');
  assert.equal(resolveEffectiveFrameMount({ override: 'passe-partout', borderId: null }), 'passe-partout');
  assert.equal(isFrameMountCompatibleWithBorder('none', 'deckle-edge'), true);
  assert.equal(isFrameMountCompatibleWithBorder('passe-partout', 'deckle-edge'), false);
  assert.equal(isFrameMountCompatibleWithBorder('plate-mark', 'deckle-edge'), false);
  assert.equal(isFrameMountCompatibleWithBorder('archival-corners', 'deckle-edge'), true);

  // Subtle Ink-into-Paper strictly restrained in [0.013, 0.025] with ZERO forced hard rim border; disabled on 'none'
  const pureInk = resolveInkIntoPaperSpec('none', false);
  assert.equal(pureInk.enabled, false);
  assert.equal(pureInk.overlayOpacity, 0);
  assert.equal(pureInk.edgeRimColor, 'transparent');
  for (const tex of ['cotton-fiber', 'unryu-washi', 'baryta-silver']) {
    const lightInk = resolveInkIntoPaperSpec(tex, false);
    const darkInk = resolveInkIntoPaperSpec(tex, true);
    assert.equal(lightInk.enabled, true);
    assert.ok(lightInk.overlayOpacity >= 0.013 && lightInk.overlayOpacity <= 0.024);
    assert.ok(darkInk.overlayOpacity >= 0.013 && darkInk.overlayOpacity <= 0.024);
    assert.equal(lightInk.edgeRimColor, 'transparent');
    assert.equal(darkInk.edgeRimColor, 'transparent');
    assert.equal(lightInk.skiaBlendMode, 'multiply');
    assert.equal(darkInk.skiaBlendMode, 'softLight');
  }

  // Book Gutter shadow peak strictly <= 0.18 (light) / <= 0.28 (dark)
  const lightGutter = resolveBookGutterSpec(false);
  const darkGutter = resolveBookGutterSpec(true);
  assert.ok(lightGutter.centerShadowPeakAlpha <= 0.18);
  assert.ok(darkGutter.centerShadowPeakAlpha <= 0.28);

  // Deep matte darkroom black card & deckle pulp colors
  assert.equal(resolveMatteDarkroomSpec(false).bgColor, '#0F1013');
  assert.equal(resolveMatteDarkroomSpec(true).bgColor, '#E6E1D7');
  assert.equal(resolveDecklePulpColor('warm', false).primaryPulp, '#FAF6EE');
  assert.ok(resolveDecklePulpColor('obsidian', true).primaryPulp.startsWith('rgba('));

  // Dual-track ambient lights: all 3 refined modes available on both OTA & Skia (OTA uses crisp 35° window beam)
  assert.deepEqual(resolveAvailableAmbientLights(false), ['none', 'gallery-spot', 'komorebi']);
  assert.deepEqual(resolveAvailableAmbientLights(true), ['none', 'gallery-spot', 'komorebi']);
});

test('Phase 1 Static Guardrails: zero bare Skia require, no Android resizeMode="repeat", system-only Craft Sheet font, and personal space isolation', () => {
  const newAndUpdatedFiles = [
    'src/components/gallery/ZinePaperMaterialLayers.tsx',
    'src/components/gallery/ZineCraftStudioSheet.tsx',
    'src/components/gallery/PostcardCraftSurface.tsx',
    'src/components/gallery/ZineCompositionalPrimitives.tsx',
    'src/components/gallery/ZinePageRenderer.tsx',
    'src/components/gallery/ZinePostcardExportModal.tsx',
    'src/components/gallery/ZineMonographReaderModal.tsx',
  ];

  for (const rel of newAndUpdatedFiles) {
    const src = readProjectFile(rel);
    assert.doesNotMatch(
      src,
      /require\(['"]@shopify\/react-native-skia['"]\)/,
      `${rel} must never bare-require @shopify/react-native-skia (must go through postcardSkiaRuntime.ts)`,
    );
    assert.doesNotMatch(
      src,
      /from\s+['"]@shopify\/react-native-skia['"]/,
      `${rel} must never static-import @shopify/react-native-skia`,
    );
  }

  // Zero reliance on Android buggy Image resizeMode="repeat"
  const matSrc = readProjectFile('src/components/gallery/ZinePaperMaterialLayers.tsx');
  assert.doesNotMatch(matSrc, /resizeMode\s*=\s*["']repeat["']/);
  assert.match(matSrc, /TiledRgbaPaperOverlay/);
  assert.match(matSrc, /ZineBookGutterOverlay/);
  assert.match(matSrc, /ZineMatteDarkroomBackplate/);

  // ZineCraftStudioSheet obeys Three-Domain typography (system font only, zero ZCOOLXiaoWei / editorialAccent)
  const sheetSrc = readProjectFile('src/components/gallery/ZineCraftStudioSheet.tsx');
  assert.match(sheetSrc, /createControlLabelStyle/);
  assert.doesNotMatch(sheetSrc, /ZCOOLXiaoWei|editorialAccent|PlayfairDisplay/);

  // PostcardCraftSurface: unconditional useImage hook, explicit SkPath.dispose(), BlurMask on Skia, 2 shadow layers on OTA
  const craftSurfaceSrc = readProjectFile('src/components/gallery/PostcardCraftSurface.tsx');
  assert.match(craftSurfaceSrc, /BlurMask/);
  assert.match(craftSurfaceSrc, /pulpOuterPathD/);
  assert.match(craftSurfaceSrc, /pulpShiftPathD/);
  assert.match(craftSurfaceSrc, /mainSkPath\?\.dispose\?\.\(\)/);
  assert.match(craftSurfaceSrc, /pulpSkPath\?\.dispose\?\.\(\)/);
  assert.doesNotMatch(craftSurfaceSrc, /textureAsset\s*\?\s*skiaMod\.useImage/);
  assert.doesNotMatch(craftSurfaceSrc, /<ClipPath/);

  // Personal space isolation for physicalCraft in mediaExperiencePreferences.ts
  const prefsSrc = readProjectFile('src/services/mediaExperiencePreferences.ts');
  assert.match(prefsSrc, /normalizeZinePhysicalCraft/);
  assert.match(prefsSrc, /personalZineExportPreferences[\s\S]*physicalCraft/);

  // WebView Canvas 2D export consumes single-source `craftVisualSpecs` (1:1 parity, zero darkroom black box / floating sticker)
  const exportModalSrc = readProjectFile('src/components/gallery/ZinePostcardExportModal.tsx');
  assert.match(exportModalSrc, /craftVisualSpecs:/);
  assert.match(exportModalSrc, /drawSlotPhysicalMount/);
  assert.match(exportModalSrc, /drawCopperplateGroove/);
  assert.match(exportModalSrc, /drawFloatShadow/);
  assert.match(exportModalSrc, /drawBookGutter/);
  assert.match(exportModalSrc, /topCatch/);
  assert.match(exportModalSrc, /gallery-float/);
  assert.match(exportModalSrc, /unryu-washi/);
  assert.match(exportModalSrc, /baryta-silver/);
  assert.match(exportModalSrc, /pulpOuterPathD/);
  assert.doesNotMatch(exportModalSrc, /drawStatic45FinishCraft/);
  assert.doesNotMatch(exportModalSrc, /fillStyle\s*=\s*['"]rgba\(0,0,0,0\.01\)['"]/);
});

test('Phase 2 DeviceMotion Runtime & Optical Filtering: verified SDK 54 module name, ±15° clamp, ±π wrap, low-pass filter, and OTA static 45° fallback', () => {
  // Verified against node_modules/expo-sensors@15.0.8 native registration
  assert.equal(EXPONENT_DEVICE_MOTION_MODULE_NAME, 'ExponentDeviceMotion');
  assert.equal(MAX_TILT_ANGLE_DEG, 15);
  assert.ok(Math.abs(STATIC_45_LIGHT_TILT.x + 0.707) < 0.002);
  assert.ok(Math.abs(STATIC_45_LIGHT_TILT.y + 0.707) < 0.002);

  // In Node / legacy OTA without native ExponentDeviceMotion, probe cleanly returns false/null without throwing
  __setDeviceMotionRuntimeOverrideForTest(null);
  assert.equal(isDeviceMotionAvailable(), false);
  assert.equal(getDeviceMotionModule(), null);

  __setDeviceMotionRuntimeOverrideForTest(true);
  assert.equal(isDeviceMotionAvailable(), true);
  __setDeviceMotionRuntimeOverrideForTest(false);
  assert.equal(isDeviceMotionAvailable(), false);
  __setDeviceMotionRuntimeOverrideForTest(null);

  // ±π wrapping prevents orientation discontinuity snap
  assert.ok(Math.abs(wrapAngleDeltaRad(Math.PI + 0.1) - (-Math.PI + 0.1)) < 1e-6);
  assert.ok(Math.abs(wrapAngleDeltaRad(-Math.PI - 0.1) - (Math.PI - 0.1)) < 1e-6);
  assert.equal(wrapAngleDeltaRad(Number.NaN), 0);

  // Strictly clamped to ±15° -> [-1, 1]
  assert.equal(normalizeClampedTiltRad(0), 0);
  assert.equal(normalizeClampedTiltRad(MAX_TILT_ANGLE_RAD), 1);
  assert.equal(normalizeClampedTiltRad(-MAX_TILT_ANGLE_RAD), -1);
  assert.equal(normalizeClampedTiltRad(Math.PI * 0.45), 1);
  assert.equal(normalizeClampedTiltRad(-Math.PI * 0.45), -1);

  // Low-pass filter smoothly damps abrupt spikes without overshoot
  const step1 = stepTiltLowPassFilter({ x: 0, y: 0 }, 1, -1, 0.2);
  assert.ok(Math.abs(step1.x - 0.2) < 1e-6 && Math.abs(step1.y + 0.2) < 1e-6);
  const step2 = stepTiltLowPassFilter(step1, 1, -1, 0.2);
  assert.ok(step2.x > step1.x && step2.x < 1);
});

test('Phase 2 Optical Craft Specs & Static Guardrails: <=8% ambient alpha, OTA komorebi gate, zero bare expo-sensors require, sensor cleanup, reducedMotion & vellum gesture handoff', () => {
  // Ambient luminance perturbation strictly capped <= 8%
  assert.equal(MAX_AMBIENT_LIGHT_ALPHA, 0.08);
  for (const dark of [false, true]) {
    const b = resolveAmbientLightBounds(dark);
    assert.ok(b.spotHighlightAlpha > 0 && b.spotHighlightAlpha <= 0.08);
    assert.ok(b.spotFalloffAlpha > 0 && b.spotFalloffAlpha <= 0.08);
    assert.ok(b.komorebiMaxAlpha > 0 && b.komorebiMaxAlpha <= 0.08);
  }
  assert.equal(resolveEffectiveAmbientLight('komorebi', false), 'komorebi');
  assert.equal(resolveEffectiveAmbientLight('komorebi', true), 'komorebi');
  assert.equal(resolveEffectiveAmbientLight('gallery-spot', false), 'gallery-spot');

  // Finish craft specs cover blind-deboss + champagne gold + cool titanium pewter (zero foil-uv-black)
  for (const id of ['blind-deboss', 'foil-champagne', 'foil-pewter']) {
    const lightSpec = resolveFinishCraftVisualSpec(id, false);
    const darkSpec = resolveFinishCraftVisualSpec(id, true);
    assert.equal(lightSpec.id, id);
    assert.equal(darkSpec.id, id);
    assert.ok(lightSpec.debossShadow && darkSpec.sheenHighlight);
  }
  assert.equal(resolveFinishCraftVisualSpec('foil-uv-black', false).id, 'none');

  // Zero bare require('expo-sensors') or static import outside deviceMotionRuntime.ts
  const phase2Files = [
    'src/hooks/useDeviceTiltLighting.ts',
    'src/components/gallery/ZineOpticalCraftLayers.tsx',
    'src/components/gallery/ZineCraftStudioSheet.tsx',
    'src/components/gallery/ZinePageRenderer.tsx',
    'src/components/gallery/ZineMonographReaderModal.tsx',
    'src/components/gallery/ZinePostcardExportModal.tsx',
  ];
  for (const rel of phase2Files) {
    const src = readProjectFile(rel);
    assert.doesNotMatch(src, /require\(['"]expo-sensors['"]\)/, `${rel} must never bare-require expo-sensors`);
    assert.doesNotMatch(src, /from\s+['"]expo-sensors['"]/, `${rel} must never static-import expo-sensors`);
    assert.doesNotMatch(src, /require\(['"]@shopify\/react-native-skia['"]\)/);
    assert.doesNotMatch(src, /from\s+['"]@shopify\/react-native-skia['"]/);
  }

  // Probe order in deviceMotionRuntime.ts: ExponentDeviceMotion check precedes lazy require('expo-sensors') inside probeDeviceMotionOnce
  const runtimeSrc = readProjectFile('src/utils/deviceMotionRuntime.ts');
  const probeFnIdx = runtimeSrc.indexOf('function probeDeviceMotionOnce');
  const nativeCheckIdx = runtimeSrc.indexOf('hasNativeDeviceMotionBinding()', probeFnIdx);
  const lazyRequireIdx = runtimeSrc.indexOf("require('expo-sensors')", probeFnIdx);
  assert.ok(probeFnIdx > 0 && nativeCheckIdx > probeFnIdx && lazyRequireIdx > nativeCheckIdx);

  // Foreground-only sensor lifecycle + unsubscribe cleanup + useReducedMotion fallback
  const hookSrc = readProjectFile('src/hooks/useDeviceTiltLighting.ts');
  assert.match(hookSrc, /useReducedMotion/);
  assert.match(hookSrc, /subscription\.remove\(\)/);
  assert.match(hookSrc, /STATIC_45_LIGHT_TILT/);

  // Vellum Interleaf: zero competing Gesture.Pan(), Three-Domain title font, useReducedMotion, SkSL frameCallback stop
  const opticalSrc = readProjectFile('src/components/gallery/ZineOpticalCraftLayers.tsx');
  assert.doesNotMatch(opticalSrc, /Gesture\.Pan/);
  assert.match(opticalSrc, /resolveGalleryTitleFontStyle/);
  assert.match(opticalSrc, /useReducedMotion/);
  assert.match(opticalSrc, /frameCallback\.setActive\(false\)/);

  // ZineMonographReaderModal: single-gesture first-left-swipe handoff for Cover Vellum
  const readerSrc = readProjectFile('src/components/gallery/ZineMonographReaderModal.tsx');
  assert.match(readerSrc, /coverVellumClosedSV/);
  assert.match(readerSrc, /useDeviceTiltLighting/);
  assert.match(readerSrc, /AppState\.addEventListener/);

  // ZinePostcardExportModal: Phase 2 live tilt + Canvas 2D single-source parity + AppState foreground gate
  const exportSrc = readProjectFile('src/components/gallery/ZinePostcardExportModal.tsx');
  assert.match(exportSrc, /ZineInPlaceFoilText/);
  assert.match(exportSrc, /drawRestrainedAmbientLight/);
  assert.match(exportSrc, /useDeviceTiltLighting/);
  assert.match(exportSrc, /AppState\.addEventListener/);
  assert.match(exportSrc, /showVellumToggle=\{false\}/);
  assert.match(exportSrc, /clipPathD=\{craftBorder\?\.outerClipPathD\}/);
  assert.match(exportSrc, /prevVisibleRef/);
  assert.match(exportSrc, /job\.ambientLight === 'komorebi'/);
  assert.match(exportSrc, /CS\.windowRaking/);
  // Zero floating black perimeter rectangle or corner grey-smudge badge
  assert.doesNotMatch(opticalSrc, /foilRuleFrame|foilBadgeHost/);
  assert.match(opticalSrc, /ZineInPlaceFoilText/);
  assert.match(opticalSrc, /inlineFoilHost/);
  assert.match(opticalSrc, /importantForAccessibility="no"/);
  assert.match(opticalSrc, /clipSkPath\?\.dispose\?\.\(\)/);
  assert.match(opticalSrc, /<ClipPath id=\{clipId\}>/);

  const pageRendererSrc = readProjectFile('src/components/gallery/ZinePageRenderer.tsx');
  assert.match(pageRendererSrc, /<ZinePostcardBackFace[\s\S]*paperTexture=\{effectivePaperTexture\}/);
  assert.match(pageRendererSrc, /computeBucketedDecodeSize/);
  assert.match(pageRendererSrc, /const \[backMounted, setBackMounted\]/);
  assert.match(pageRendererSrc, /slotDistance <= 1 && effectivePaperTexture !== 'none'/);
  assert.match(pageRendererSrc, /resolveLayoutCraftCapabilities/);
  assert.match(pageRendererSrc, /ZineInPlaceFoilText/);
  assert.match(pageRendererSrc, /CopperplateImpressionOverlay/);
  assert.doesNotMatch(pageRendererSrc, /<ZineFinishCraftOverlay/);
  assert.match(pageRendererSrc, /isSameUri/);
  assert.match(pageRendererSrc, /slotWidth=\{44\}/);
  assert.match(pageRendererSrc, /contentFit === 'cover'/);
  assert.match(pageRendererSrc, /artworkSlotRoot:\s*\{[\s\S]{0,160}\.\.\.StyleSheet\.absoluteFillObject/);
  assert.match(pageRendererSrc, /key=\{`primary-\$\{activeUri\}`\}/);
  assert.match(pageRendererSrc, /isLatinTitle/);
  assert.doesNotMatch(pageRendererSrc, /styles\.detailCornerMark/);
  assert.doesNotMatch(pageRendererSrc, /fontFamily:\s*typography\.family\.editorialAccent/);

  const matGuardSrc = readProjectFile('src/components/gallery/ZinePaperMaterialLayers.tsx');
  assert.doesNotMatch(matGuardSrc, /styles\.clipHidden, \{ opacity \}/);
  assert.match(matGuardSrc, /export const ZineInkIntoPaperOverlay[\s\S]{0,300}return null;/);
  assert.match(matGuardSrc, /UnryuWashiSparseSvgLayer/);
  assert.match(matGuardSrc, /GalleryFloatShadowUnderlay/);
  assert.match(matGuardSrc, /CopperplateImpressionOverlay/);

  const primGuardSrc = readProjectFile('src/components/gallery/ZineCompositionalPrimitives.tsx');
  assert.match(primGuardSrc, /if \(texture === 'none'\) \{\s*return null;/);
  assert.match(primGuardSrc, /UnryuWashiSparseSvgLayer/);
  assert.match(primGuardSrc, /GalleryFloatShadowUnderlay/);
  assert.match(primGuardSrc, /CopperplateImpressionOverlay/);
  assert.match(primGuardSrc, /style=\{\(\{ pressed \}\) => \[\{ width, height \}, pressed && styles\.pressed\]\}/);
  assert.doesNotMatch(primGuardSrc, /<ZineInkIntoPaperOverlay/);
  assert.doesNotMatch(primGuardSrc, /darkroomProofOuter|hairlineOffsetOuter/);

  assert.match(readerSrc, /handleFocusImageStable/);
  assert.match(readerSrc, /handleToggleFlipStable/);
  assert.match(readerSrc, /slotDistance=\{Math\.abs\(slotIndex - pageIndex\)\}/);
  assert.match(readerSrc, /Math\.abs\(delta\) < 0\.001/);
  assert.match(readerSrc, /resolveGalleryTitleFontStyle\(ipName,\s*14\.5,\s*\{\s*allowLatinSerif:\s*true/);

  assert.match(exportSrc, /job\.bookGutter/);
  assert.match(exportSrc, /job\.paperTexture !== 'none'/);
  assert.match(exportSrc, /job\.matteSpec && job\.paperTexture !== 'none'/);

  const diptychSrc = readProjectFile('src/components/gallery/DiptychReaderModal.tsx');
  assert.match(diptychSrc, /loadZineExportPreferences\(space\)/);
  assert.match(diptychSrc, /saveZineExportPreferences\(space/);
  assert.match(diptychSrc, /handleToggleBookGutter/);
  assert.match(diptychSrc, /bookGutterEnabled \? \(/);
  assert.match(diptychSrc, /<ZineBookGutterOverlay/);
  assert.match(diptychSrc, /onLayout=/);

  const studioSheetSrc = readProjectFile('src/components/gallery/ZineCraftStudioSheet.tsx');
  assert.match(studioSheetSrc, /transparentDismissArea/);
  assert.match(studioSheetSrc, /ZINE_CRAFT_PRESETS/);
  assert.match(studioSheetSrc, /STUDIO_TABS/);
  assert.match(studioSheetSrc, /PaperMiniGlyph/);
  assert.match(studioSheetSrc, /MountMiniGlyph/);
  assert.match(studioSheetSrc, /FinishSwatchDot/);
  assert.match(studioSheetSrc, /canShowVellum/);
  assert.match(studioSheetSrc, /canShowBookGutter/);
  assert.match(studioSheetSrc, /craftCaps\.contextHint/);
  assert.doesNotMatch(studioSheetSrc, /rgba\(8,\s*9,\s*12,\s*0\.44\)|maxHeight:\s*'80%'/);

  assert.match(readerSrc, /craftLiftSV/);
  assert.match(readerSrc, /layoutContext=/);
  assert.match(readerSrc, /showBookGutterToggle=\{false\}/);
  assert.match(readerSrc, /craftActiveDot/);

  assert.match(exportSrc, /isBlueprintOpen \|\| isCraftSheetOpen/);
  assert.match(exportSrc, /showBookGutterToggle=\{effectiveExportSide === 'dual'\}/);
  assert.match(exportSrc, /layoutContext=/);
  assert.match(exportSrc, /optLatinDelta/);
  assert.match(exportSrc, /pal\.outerBorder/);
  assert.match(exportSrc, /pal\.crease/);
  assert.match(exportSrc, /fSpec\.debossSmallInk/);

  const craftSurfaceSrc = readProjectFile('src/components/gallery/PostcardCraftSurface.tsx');
  assert.match(craftSurfaceSrc, /const SkiaClippedPaperTexture/);
  assert.doesNotMatch(craftSurfaceSrc, /useSkiaImage \? useSkiaImage\(/);
  assert.match(craftSurfaceSrc, /paperTexture !== 'none'/);
  assert.match(craftSurfaceSrc, /UNRYU_WASHI_FIBER_SEGMENTS/);
  assert.match(craftSurfaceSrc, /PAPER_SURFACE_SPEC/);

  // Deckle LRU cache eviction > 160 entries stays bounded and deterministic
  clearDeckleEdgeCacheForTest();
  const firstEntry = generateDeckleEdgeGeometry({ width: 280, height: 373, seed: 1 });
  for (let s = 2; s <= 170; s += 1) {
    generateDeckleEdgeGeometry({ width: 280, height: 373, seed: s });
  }
  const reFirst = generateDeckleEdgeGeometry({ width: 280, height: 373, seed: 1 });
  assert.notStrictEqual(firstEntry, reFirst, 'Oldest deckle entry should have been evicted after >160 seeds');
  assert.equal(firstEntry.mainPathD, reFirst.mainPathD, 'Recomputed deckle entry must remain byte-for-byte deterministic');
});
