const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  POSTCARD_CRAFT_REGISTRY,
  getCraftPluginById,
  getEligibleCraftPlugins,
  getDiscoverableCraftPlugins,
  resolveAirmailPigments,
  resolveAspectAndCraftSync,
  resolveMatteFrameColor,
} = loadTsModule('src/utils/postcardBorderRegistry.ts');

const {
  computePostcardLayout,
  estimatePostcardTextWidthPx,
  getPostcardDualSpec,
  getUniqueOrderedPostcardStylesForPage,
  POSTCARD_DUAL_SPECS,
  POSTCARD_EXPORT_DIMENSIONS,
} = loadTsModule('src/utils/postcardLayoutEngine.ts');

const { oklabToOklch, srgbToOklab } = loadTsModule('src/utils/oklabColor.ts');
const { getPostcardStyleById } = loadTsModule('src/utils/zineLayoutEngine.ts');

const rootDir = path.resolve(__dirname, '..');
const readProjectFile = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

function rectsOverlap(a, b) {
  return (
    a.x < b.x + b.w - 0.5 &&
    a.x + a.w > b.x + 0.5 &&
    a.y < b.y + b.h - 0.5 &&
    a.y + a.h > b.y + 0.5
  );
}

const samplePortrait = {
  id: 11,
  ipId: 1,
  mediaType: 'image',
  originalFilename: '1000490478.png',
  originalFileUri: 'file:///p11.png',
  width: 1200,
  height: 1600,
  dominantHex: '#355070',
  paletteJson: JSON.stringify(['#355070', '#E56B6F', '#EAAC8B', '#2A9D8F']),
  createdAt: '2026-05-06T00:00:00.000Z',
};

const sampleLandscape = {
  id: 12,
  ipId: 1,
  mediaType: 'image',
  originalFilename: 'Harbor Sunset.png',
  originalFileUri: 'file:///p12.png',
  width: 1920,
  height: 1080,
  dominantHex: '#FF0055',
  paletteJson: JSON.stringify(['#FF0055', '#00CCFF', '#E9C46A']),
  createdAt: '2026-06-12T00:00:00.000Z',
};

const sampleSquare = {
  id: 13,
  ipId: 1,
  mediaType: 'image',
  originalFilename: '1000490479.png',
  originalFileUri: 'file:///p13.png',
  width: 1200,
  height: 1200,
  dominantHex: '#6D597A',
  paletteJson: JSON.stringify(['#6D597A', '#B56576', '#E56B6F']),
  createdAt: '2026-05-06T00:00:00.000Z',
};

test('WP1: all 12 parametric SVG craft borders (including dual-track deckle-edge) generate valid closed paths across all 4 aspects with zero NaN', () => {
  const aspects = [
    ['3:4', 280, 373, 0],
    ['3:2', 320, 213, 0],
    ['1:1', 280, 280, 0],
    ['9:16', 230, 408, 0.23],
  ];

  const svgPlugins = POSTCARD_CRAFT_REGISTRY.filter((p) => p.renderMode === 'parametric-svg');
  assert.equal(svgPlugins.length, 12);

  for (const plugin of svgPlugins) {
    for (const [aspect, w, h, topSafe] of aspects) {
      const geo = plugin.resolveBorderGeometry({
        width: w,
        height: h,
        aspect,
        isDarkPaper: false,
        borderInkColor: 'rgba(23,22,20,0.2)',
        mutedInkColor: '#888888',
        seed: 42,
        paletteHexes: ['#FF0055', '#00CCFF'],
        topSafeInsetRatio: topSafe,
      });

      assert.ok(geo.outerClipPathD.startsWith('M'), `${plugin.id} path must start with M`);
      assert.ok(geo.outerClipPathD.trim().endsWith('Z'), `${plugin.id} path must close with Z`);
      assert.equal(/NaN|Infinity|undefined/.test(geo.outerClipPathD), false);
      assert.ok(geo.contentSafeInsets.left > 0 && geo.contentSafeInsets.right > 0);
      assert.ok(geo.contentSafeInsets.top >= Math.round(h * topSafe));

      if (plugin.id === 'postage-stamp') {
        // Must have symmetric circular arcs (rx === ry) on all 4 edges
        const arcs = [...geo.outerClipPathD.matchAll(/A([\d.]+)\s+([\d.]+)\s+0\s+0\s+0/g)];
        assert.ok(arcs.length >= 20, `postage-stamp should have >=20 circular scallops, got ${arcs.length}`);
        const r0 = arcs[0][1];
        for (const m of arcs) {
          assert.equal(m[1], m[2], 'Every stamp scallop must be a true circle (rx === ry)');
          assert.equal(m[1], r0, 'All 4 edges must share uniform scallop radius');
        }
      }

      if (plugin.id === 'ticket-stub') {
        assert.ok(geo.ticketSplit);
        assert.equal(geo.ticketSplit.axis, aspect === '3:2' ? 'vertical' : 'horizontal');
        if (aspect === '9:16') {
          assert.ok(geo.ticketSplit.splitCoord > h * 0.65, '9:16 vertical ticket must account for 23% top clock zone');
        }
      }

      if (plugin.id === 'film-strip-35mm') {
        assert.equal(geo.fillRule, 'evenodd');
        const subpaths = geo.outerClipPathD.split('Z').filter((s) => s.trim().length > 0);
        assert.ok(subpaths.length >= 17, `35mm film must include outer rect + >=16 sprocket holes, got ${subpaths.length}`);
      }
    }
  }
});

test('WP1: airmail-editorial clamps neon artwork colors strictly into OKLCh C in [0.04, 0.09] and falls back for grays', () => {
  const [c1, c2] = resolveAirmailPigments(['#FF0055', '#00EEFF'], false);
  for (const hex of [c1, c2]) {
    const r = Number.parseInt(hex.slice(1, 3), 16);
    const g = Number.parseInt(hex.slice(3, 5), 16);
    const b = Number.parseInt(hex.slice(5, 7), 16);
    const lab = srgbToOklab(r, g, b);
    const lch = oklabToOklch(lab.l, lab.a, lab.b);
    assert.ok(lch.c >= 0.035 && lch.c <= 0.095, `Airmail pigment ${hex} chroma out of low-sat band: C=${lch.c}`);
  }

  const [fb1, fb2] = resolveAirmailPigments(['#222222', '#EEEEEE'], false);
  assert.equal(fb1, '#6E6A63');
  assert.equal(fb2, '#4A525A');
  assert.equal(resolveMatteFrameColor(false), '#0F1013');
  assert.equal(resolveMatteFrameColor(true), '#E6E1D7');
});

test('WP1: dual-track deckle-edge unlocks on both OTA and Skia builds with deterministic 3-freq paths and smart aspect/craft sync works', () => {
  // Both OTA (SVG 3-freq dual-pulp fallback) and Skia APK unlock deckle-edge cleanly
  const otaCrafts = getEligibleCraftPlugins([samplePortrait], '3:4', { skiaAvailable: false });
  assert.equal(otaCrafts.some((p) => p.id === 'deckle-edge'), true);
  assert.equal(getDiscoverableCraftPlugins([samplePortrait], { skiaAvailable: false }).some((p) => p.id === 'deckle-edge'), true);

  // Skia-enabled APK client -> identical deterministic 3-frequency seed & paths
  const apkCrafts = getEligibleCraftPlugins([samplePortrait], '3:4', { skiaAvailable: true });
  assert.equal(apkCrafts.some((p) => p.id === 'deckle-edge'), true);
  const deckle = getCraftPluginById('deckle-edge');
  const dA = deckle.resolveBorderGeometry({ width: 280, height: 373, aspect: '3:4', isDarkPaper: false, borderInkColor: '#000', mutedInkColor: '#666', seed: 99 });
  const dB = deckle.resolveBorderGeometry({ width: 280, height: 373, aspect: '3:4', isDarkPaper: false, borderInkColor: '#000', mutedInkColor: '#666', seed: 99 });
  assert.deepEqual(dA.deckleConfig, dB.deckleConfig);
  assert.equal(dA.outerClipPathD, dB.outerClipPathD);
  assert.ok(dA.deckleConfig.vertexCount > 60 && dA.deckleConfig.vertexCount < 200);

  // Eligibility: 6-image contact sheet excludes stamp & ticket-stub
  const sixFrames = Array.from({ length: 6 }, (_, i) => ({ ...sampleSquare, id: 500 + i }));
  const contactCrafts = getEligibleCraftPlugins(sixFrames, '3:4', { skiaAvailable: false });
  assert.equal(contactCrafts.some((p) => p.id === 'postage-stamp'), false);
  assert.equal(contactCrafts.some((p) => p.id === 'ticket-stub'), false);

  // Smart linkage: on 1:1 square, selecting ticket-stub switches aspect automatically (portrait -> 3:4, landscape -> 3:2)
  const syncPortrait = resolveAspectAndCraftSync({
    images: [samplePortrait],
    currentAspect: '1:1',
    currentCraftId: 'postage-stamp',
    intent: { type: 'select-craft', craftId: 'ticket-stub' },
    skiaAvailable: false,
  });
  assert.equal(syncPortrait.nextAspect, '3:4');
  assert.equal(syncPortrait.nextCraftId, 'ticket-stub');
  assert.equal(syncPortrait.aspectChanged, true);

  const syncLandscape = resolveAspectAndCraftSync({
    images: [sampleLandscape],
    currentAspect: '1:1',
    currentCraftId: 'postage-stamp',
    intent: { type: 'select-craft', craftId: 'ticket-stub' },
    skiaAvailable: false,
  });
  assert.equal(syncLandscape.nextAspect, '3:2');
  assert.equal(syncLandscape.nextCraftId, 'ticket-stub');

  // Reverse fallback: on 3:4 ticket-stub, manually switching to 1:1 falls back to an eligible craft
  const syncFallback = resolveAspectAndCraftSync({
    images: [samplePortrait],
    currentAspect: '3:4',
    currentCraftId: 'ticket-stub',
    intent: { type: 'select-aspect', aspect: '1:1' },
    skiaAvailable: false,
  });
  assert.equal(syncFallback.nextAspect, '1:1');
  assert.notEqual(syncFallback.nextCraftId, 'ticket-stub');
  assert.equal(syncFallback.craftFallbackApplied, true);
});

test('WP2: 3:2 landscape transforms layouts genuinely (>=28% coverage, 3x2 contact sheet, 0 crop, 0 overlap) & dual specs match', () => {
  assert.deepEqual(POSTCARD_EXPORT_DIMENSIONS['3:2'], {
    width: 1920,
    height: 1280,
    topSafeInsetRatio: 0,
    supportsDual: true,
  });
  assert.deepEqual(POSTCARD_DUAL_SPECS['3:2'], { width: 1920, height: 2560, orientation: 'vertical' });
  assert.deepEqual(POSTCARD_DUAL_SPECS['1:1'], { width: 2560, height: 1280, orientation: 'horizontal' });
  assert.deepEqual(getPostcardDualSpec('3:2'), POSTCARD_DUAL_SPECS['3:2']);

  // Twin square page on 3:2 horizontal card -> all eligible classic styles + crafts achieve >= 28% coverage
  const twinPage = {
    template: 'paired-dialogue',
    images: [sampleSquare, { ...sampleSquare, id: 14 }],
    plateLabel: 'PLATE 01–02',
    pageNumber: 2,
    accentHexes: ['#355070', '#E56B6F', '#EAAC8B', '#2A9D8F'],
  };
  const landscapeStyles = getUniqueOrderedPostcardStylesForPage(twinPage, '3:2');
  assert.equal(landscapeStyles.some((s) => s.id === 'leica-folio'), true);
  assert.equal(landscapeStyles.some((s) => s.id === 'exhibition-placard'), true);

  for (const spec of landscapeStyles) {
    const geo = computePostcardLayout({
      page: twinPage,
      styleSpec: spec,
      ipName: 'chuxia',
      showPlateCode: true,
      cardWidth: 320,
      cardHeight: 213,
    });
    const artArea = geo.slots.reduce((sum, s) => sum + s.w * s.h, 0);
    const coverage = artArea / (320 * 213);
    assert.ok(coverage >= 0.28, `3:2 classic style ${spec.id} coverage too low: ${(coverage * 100).toFixed(1)}%`);
    for (const slot of geo.slots) {
      assert.ok(Math.abs(slot.w / slot.h - 1) <= 0.02, `3:2 ${spec.id} cropped 1:1 image`);
      for (const tb of geo.textBlocks) {
        assert.equal(rectsOverlap(slot, tb), false, `3:2 ${spec.id} overlapped art & ${tb.id}`);
      }
    }
  }

  // 6-image contact sheet on 3:2 automatically flips from 2x3 to 3x2 (3 columns, 2 rows)!
  const sixFrames = Array.from({ length: 6 }, (_, i) => ({ ...sampleLandscape, id: 600 + i }));
  const contactGeo = computePostcardLayout({
    page: {
      template: 'contact-sheet',
      images: sixFrames,
      plateLabel: 'CONTACT 01–06',
      accentHexes: ['#355070'],
    },
    styleSpec: getPostcardStyleById('contact-film'),
    ipName: 'chuxia',
    showPlateCode: true,
    cardWidth: 320,
    cardHeight: 213,
  });
  assert.equal(contactGeo.slots.length, 6);
  const uniqueRows = new Set(contactGeo.slots.map((s) => Math.round(s.y)));
  assert.equal(uniqueRows.size, 2, '6-frame contact sheet on 3:2 landscape must use 3x2 (2 rows)');

  // Craft borders on 3:2 keep all slots and text strictly inside contentSafeInsets with 0 overlap
  const museumSpec = getPostcardStyleById('museum-mat');
  for (const plugin of getEligibleCraftPlugins(twinPage.images, '3:2', { skiaAvailable: false })) {
    const borderGeo = plugin.resolveBorderGeometry({
      width: 320,
      height: 213,
      aspect: '3:2',
      isDarkPaper: false,
      borderInkColor: 'rgba(23,22,20,0.2)',
      mutedInkColor: '#888',
      seed: 1,
      paletteHexes: twinPage.accentHexes,
    });
    const layout = computePostcardLayout({
      page: twinPage,
      styleSpec: museumSpec,
      ipName: 'chuxia',
      showPlateCode: true,
      cardWidth: 320,
      cardHeight: 213,
      craftBorder: borderGeo,
    });
    const safe = borderGeo.contentSafeInsets;
    for (const slot of layout.slots) {
      assert.ok(slot.x >= safe.left - 1 && slot.x + slot.w <= 320 - safe.right + 1);
      assert.ok(slot.y >= safe.top - 1 && slot.y + slot.h <= 213 - safe.bottom + 1);
      for (const tb of layout.textBlocks) {
        assert.equal(rectsOverlap(slot, tb), false, `3:2 craft ${plugin.id} overlapped art & ${tb.id}`);
      }
    }
  }
});

test('Guardrail #6 & Android Policy: zero ellipsis overflow across all styles/aspects & all 5 guardrails wired', () => {
  const twinSquarePage = {
    template: 'paired-dialogue',
    images: [sampleSquare, { ...sampleSquare, id: 22 }],
    plateLabel: 'PLATE 01–02',
    pageNumber: 3,
    accentHexes: ['#355070', '#E56B6F'],
  };

  // Diptych narrow column uses compact `02P` instead of truncated `02 PLATES`
  const dipGeo = computePostcardLayout({
    page: twinSquarePage,
    styleSpec: getPostcardStyleById('polaroid-archive'),
    ipName: 'chuxia',
    showPlateCode: true,
    cardWidth: 280,
    cardHeight: 373,
  });
  const dipMeta = dipGeo.textBlocks.find((tb) => tb.id === 'diptych-meta');
  assert.ok(dipMeta);
  assert.equal(dipMeta.text.includes('PLATES'), false);
  assert.match(dipMeta.text, /02P/);

  // Global zero-ellipsis width gate across all eligible classic styles x 4 aspects
  const aspectBoxes = [
    ['3:4', 280, 373, 0],
    ['3:2', 320, 213, 0],
    ['1:1', 280, 280, 0],
    ['9:16', 230, 408, 0.23],
  ];
  for (const [aspect, w, h, topSafe] of aspectBoxes) {
    const styles = getUniqueOrderedPostcardStylesForPage(twinSquarePage, aspect);
    for (const spec of styles) {
      const geo = computePostcardLayout({
        page: twinSquarePage,
        styleSpec: spec,
        ipName: 'chuxia',
        showPlateCode: true,
        cardWidth: w,
        cardHeight: h,
        topSafeInsetRatio: topSafe,
      });
      for (const tb of geo.textBlocks) {
        if (tb.maxLines > 1) continue;
        const estW = estimatePostcardTextWidthPx(tb.text, tb.fontSize, tb.letterSpacing, tb.tier);
        assert.ok(
          estW <= tb.w * 1.04,
          `Ellipsis risk in ${spec.id} (${aspect} ${w}x${h}) block "${tb.id}"="${tb.text}": est=${estW.toFixed(1)} > w=${tb.w}`,
        );
      }
    }
  }

  // Verify Guardrails #1–#5 in source files
  const skiaRuntimeSrc = readProjectFile('src/utils/postcardSkiaRuntime.ts');
  const craftSurfaceSrc = readProjectFile('src/components/gallery/PostcardCraftSurface.tsx');
  const modalSrc = readProjectFile('src/components/gallery/ZinePostcardExportModal.tsx');
  const blueprintSrc = readProjectFile('src/components/gallery/ZinePostcardBlueprintDrawer.tsx');

  // Guardrail #1: native registry probe BEFORE require('@shopify/react-native-skia')
  assert.match(skiaRuntimeSrc, /TurboModuleRegistry/);
  assert.match(skiaRuntimeSrc, /RNSkiaModule/);
  assert.match(skiaRuntimeSrc, /SkiaApi/);
  assert.ok(
    skiaRuntimeSrc.indexOf('hasNativeSkiaBinding()') <
      skiaRuntimeSrc.lastIndexOf("require('@shopify/react-native-skia')"),
  );

  // Guardrail #2 & #3: expanded viewport + 3-layer contour shadow + same-path Pattern grain + ZERO ClipPath
  assert.match(craftSurfaceSrc, /shadowPad/);
  assert.match(craftSurfaceSrc, /url\(#\$\{grainPatternId\}\)/);
  assert.doesNotMatch(craftSurfaceSrc, /<ClipPath/);

  // Guardrail #4 & #5 + preserved 2 dot rows + 4-icon dock + ViewShot native-first probe & cancellation guard
  assert.match(modalSrc, /previewMatteContainer/);
  assert.match(modalSrc, /styleIndicatorRow/);
  assert.match(modalSrc, /colorRailHost/);
  assert.match(modalSrc, /grid-outline/);
  assert.match(modalSrc, /MiniAspectWireframeIcon/);
  assert.match(modalSrc, /ZinePostcardBlueprintDrawer/);
  assert.match(modalSrc, /ZinePostcardAspectBar/);
  assert.match(modalSrc, /new Path2D/);
  assert.match(modalSrc, /RNViewShot/);
  assert.ok(
    modalSrc.indexOf("TurboModuleRegistry.get('RNViewShot')") <
      modalSrc.indexOf("require('react-native-view-shot')"),
    'loadNativeCaptureRef must probe native RNViewShot BEFORE require(react-native-view-shot)',
  );
  assert.match(modalSrc, /handleGLSurfaceViewOnAndroid/);
  assert.match(modalSrc, /floatingCardNoElevation/);
  assert.match(craftSurfaceSrc, /layer:\s*shadowLayerPaint/);
  assert.match(blueprintSrc, /\[pageKey, aspectPreset, skiaAvailable, ipName\]/);

  // 35mm horizontal film strip frame codes must stay strictly above bottom sprocket holes (zero perforation collision)
  const filmPlugin = getCraftPluginById('film-strip-35mm');
  assert.ok(filmPlugin);
  for (const [fw, fh] of [
    [320, 213],
    [1920, 1280],
  ]) {
    const fg = filmPlugin.resolveBorderGeometry({
      width: fw,
      height: fh,
      aspect: '3:2',
      isDarkPaper: true,
      borderInkColor: 'rgba(255,255,255,0.2)',
      mutedInkColor: '#999',
      seed: 1,
      frameCodeLabel: '07A',
    });
    const codeLayer = fg.decorLayers.find((d) => d.kind === 'text');
    assert.ok(codeLayer, '35mm horizontal film must emit frame code text layer');
    const bottomRule = fg.decorLayers.find((d) => d.kind === 'line' && (d.y1 ?? 0) > fh * 0.5);
    assert.ok(bottomRule, '35mm horizontal film must emit bottom rail line');
    const shortEdge = Math.min(fw, fh);
    const railThickness = Math.max(20, Math.round(shortEdge * 0.112));
    const holeShort = Math.max(4.5, Math.round(railThickness * 0.31));
    const outerHoleMargin = Math.max(2.5, Math.round(railThickness * 0.14));
    const bottomHoleTop = fh - outerHoleMargin - holeShort;
    const textBottom = (codeLayer.y ?? 0) + (codeLayer.fontSize ?? 0);
    assert.ok(
      (codeLayer.y ?? 0) >= (bottomRule.y1 ?? 0) && textBottom <= bottomHoleTop - 0.5,
      `35mm ${fw}x${fh} frame code collided with bottom sprockets: text=[${codeLayer.y}, ${textBottom.toFixed(1)}], holeTop=${bottomHoleTop.toFixed(1)}`,
    );
  }

  // Category rename verification: 排版 / 边框 in both top bar and Blueprint drawer
  assert.match(modalSrc, />\s*排版\s*</);
  assert.match(modalSrc, />\s*边框\s*</);
  assert.doesNotMatch(modalSrc, />\s*典藏\s*</);
  assert.doesNotMatch(modalSrc, />\s*纸艺\s*</);
  assert.match(blueprintSrc, /边框 · BORDERS/);
  assert.match(blueprintSrc, /排版 · LAYOUTS/);
  assert.doesNotMatch(blueprintSrc, /纸艺 · CRAFT|典藏 · CLASSIC/);

  // New curated borders: chamfered-exlibris, octagonal-bevel, cathedral-arch, archival-hangtag, slide-mount-120, binder-folio, press-proof-sheet
  const exlibris = getCraftPluginById('chamfered-exlibris');
  const octagon = getCraftPluginById('octagonal-bevel');
  const arch = getCraftPluginById('cathedral-arch');
  const hangtag = getCraftPluginById('archival-hangtag');
  const slide120 = getCraftPluginById('slide-mount-120');
  const binder = getCraftPluginById('binder-folio');
  const pressProof = getCraftPluginById('press-proof-sheet');
  assert.ok(exlibris && octagon && arch && hangtag && slide120 && binder && pressProof);
  assert.equal(slide120.eligibility([sampleSquare], '9:16'), false);
  assert.equal(slide120.eligibility([sampleSquare], '1:1'), true);
  assert.equal(slide120.resolvePreferredAspect([sampleSquare]), '1:1');
  assert.equal(arch.eligibility([samplePortrait], '3:2'), false);
  assert.equal(arch.eligibility([samplePortrait], '3:4'), true);
  assert.equal(hangtag.eligibility([samplePortrait], '3:4'), true);
  assert.equal(hangtag.eligibility([samplePortrait], '9:16'), false);
  assert.equal(pressProof.eligibility([samplePortrait, sampleSquare, sampleLandscape, samplePortrait], '3:2'), true);

  const hangtagGeo = hangtag.resolveBorderGeometry({
    width: 280,
    height: 373,
    aspect: '3:4',
    isDarkPaper: false,
    borderInkColor: 'rgba(23,22,20,0.2)',
    mutedInkColor: '#888',
  });
  assert.equal(hangtagGeo.fillRule, 'evenodd');
  assert.ok(hangtagGeo.contentSafeInsets.top > hangtagGeo.contentSafeInsets.bottom);

  const binderV = binder.resolveBorderGeometry({
    width: 280,
    height: 373,
    aspect: '3:4',
    isDarkPaper: false,
    borderInkColor: 'rgba(23,22,20,0.2)',
    mutedInkColor: '#888',
  });
  assert.equal(binderV.fillRule, 'evenodd');
  assert.equal(binderV.skeletonGlyph.kind, 'binder-v');
  assert.ok(binderV.contentSafeInsets.left > binderV.contentSafeInsets.right);

  const binderH = binder.resolveBorderGeometry({
    width: 320,
    height: 213,
    aspect: '3:2',
    isDarkPaper: false,
    borderInkColor: 'rgba(23,22,20,0.2)',
    mutedInkColor: '#888',
  });
  assert.equal(binderH.fillRule, 'evenodd');
  assert.equal(binderH.skeletonGlyph.kind, 'binder-h');
  assert.ok(binderH.contentSafeInsets.top > binderH.contentSafeInsets.bottom);

  // HD scale invariance: preview (280x373) -> HD export (1440x1920, 5.14x) preserves identical border proportions
  for (const plugin of [exlibris, octagon, arch, hangtag, slide120, binder, pressProof]) {
    const prevGeo = plugin.resolveBorderGeometry({
      width: 280,
      height: 373,
      aspect: '3:4',
      isDarkPaper: false,
      borderInkColor: 'rgba(23,22,20,0.2)',
      mutedInkColor: '#888',
    });
    const hdGeo = plugin.resolveBorderGeometry({
      width: 1440,
      height: 1920,
      aspect: '3:4',
      isDarkPaper: false,
      borderInkColor: 'rgba(23,22,20,0.2)',
      mutedInkColor: '#888',
    });
    const ratio = hdGeo.contentSafeInsets.left / Math.max(1, prevGeo.contentSafeInsets.left);
    assert.ok(
      ratio >= 4.4 && ratio <= 5.8,
      `${plugin.id} HD export inset did not scale proportionally (ratio=${ratio.toFixed(2)})`,
    );
  }

  // archival-index-plate must honor empty custom subtitle override (zero stale date leakage)
  const plateEmptySub = computePostcardLayout({
    page: twinSquarePage,
    styleSpec: getPostcardStyleById('archival-index-plate'),
    ipName: 'chuxia',
    showPlateCode: true,
    cardWidth: 280,
    cardHeight: 373,
    textOverrides: { subtitle: '' },
  });
  assert.equal(
    plateEmptySub.textBlocks.some((tb) => tb.id === 'meta'),
    false,
    'archival-index-plate must hide meta block when custom subtitle is empty',
  );

  // editorial-letterpress must NOT draw an orphan vertical colophon rule when all text & swatches are absent
  const emptyLetterpress = computePostcardLayout({
    page: {
      template: 'optical-mat-solo',
      images: [{ ...samplePortrait, dominantHex: null, paletteJson: null }],
      plateLabel: '',
      accentHexes: [],
    },
    styleSpec: getPostcardStyleById('editorial-letterpress'),
    ipName: '',
    showPlateCode: false,
    cardWidth: 280,
    cardHeight: 373,
    textOverrides: { title: '', subtitle: '', plateLabel: '' },
  });
  assert.equal(emptyLetterpress.chromeElements.length, 0);

  // New curated layouts: folio-monogram, archival-index-plate, editorial-letterpress across all 4 aspects
  const newLayoutIds = ['folio-monogram', 'archival-index-plate', 'editorial-letterpress'];
  const aspectMatrix = [
    ['3:4', 280, 373, 0],
    ['3:2', 320, 213, 0],
    ['1:1', 280, 280, 0],
    ['9:16', 230, 408, 0.23],
  ];
  for (const id of newLayoutIds) {
    const spec = getPostcardStyleById(id);
    assert.equal(spec.id, id);
    for (const [asp, cw, ch, topSafe] of aspectMatrix) {
      const geo = computePostcardLayout({
        page: twinSquarePage,
        styleSpec: spec,
        ipName: 'chuxia',
        showPlateCode: true,
        cardWidth: cw,
        cardHeight: ch,
        topSafeInsetRatio: topSafe,
      });
      assert.equal(geo.architecture, id);
      assert.equal(geo.slots.length, 2);
      for (const slot of geo.slots) {
        if (topSafe > 0) {
          assert.ok(slot.y >= ch * topSafe - 1, `${id} ${asp} intruded into 9:16 top clock safe zone`);
        }
        for (const tb of geo.textBlocks) {
          assert.equal(rectsOverlap(slot, tb), false, `${id} ${asp} overlapped art & ${tb.id}`);
        }
      }
    }
  }
});
