const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  buildFilteredPostcardPage,
  collectDistinctSwatches,
  computePostcardLayout,
  computeTintedPassepartoutPalette,
  getOrderedPostcardStylesForPage,
  getUniqueOrderedPostcardStylesForPage,
  POSTCARD_DUAL_EXPORT_DIMENSIONS,
  POSTCARD_EXPORT_DIMENSIONS,
  resolveEffectivePostcardArchitecture,
} = loadTsModule('src/utils/postcardLayoutEngine.ts');
const { ZINE_POSTCARD_STYLES } = loadTsModule('src/utils/zineLayoutEngine.ts');

const projectRoot = path.resolve(__dirname, '..');
function readProjectFile(relPath) {
  return fs.readFileSync(path.join(projectRoot, relPath), 'utf8');
}

function rectsOverlap(a, b) {
  return (
    a.x < b.x + b.w - 0.5 &&
    a.x + a.w > b.x + 0.5 &&
    a.y < b.y + b.h - 0.5 &&
    a.y + a.h > b.y + 0.5
  );
}

const samplePortrait = {
  id: 1,
  ipId: 1,
  mediaType: 'image',
  originalFilename: 'Midnight Terrace Study.png',
  originalFileUri: 'file:///p1.png',
  width: 1200,
  height: 1600,
  dominantHex: '#355070',
  paletteJson: JSON.stringify(['#355070', '#6D597A', '#B56576', '#E56B6F', '#EAAC8B']),
  createdAt: '2026-05-12T00:00:00.000Z',
};

const sampleLandscape = {
  id: 2,
  ipId: 1,
  mediaType: 'image',
  originalFilename: 'Harbor Dusk Cinema.png',
  originalFileUri: 'file:///p2.png',
  width: 1920,
  height: 1080,
  dominantHex: '#264653',
  paletteJson: JSON.stringify(['#264653', '#2A9D8F', '#E9C46A', '#F4A261']),
  createdAt: '2026-06-03T00:00:00.000Z',
};

test('getOrderedPostcardStylesForPage gates Diptych Folio to multi-image spreads and adapts by orientation', () => {
  const soloPortraitStyles = getOrderedPostcardStylesForPage({ images: [samplePortrait] });
  assert.equal(soloPortraitStyles[0].id, 'current-spread');
  assert.equal(soloPortraitStyles.some((s) => s.architecture === 'diptych-folio'), false);
  assert.equal(soloPortraitStyles[1].architecture, 'editorial-margin');

  const soloLandscapeStyles = getOrderedPostcardStylesForPage({ images: [sampleLandscape] });
  assert.equal(soloLandscapeStyles[0].id, 'current-spread');
  assert.equal(soloLandscapeStyles[1].architecture, 'cinema-letterbox');

  const diptychStyles = getOrderedPostcardStylesForPage({ images: [samplePortrait, sampleLandscape] });
  assert.equal(diptychStyles[0].id, 'current-spread');
  assert.equal(diptychStyles[1].architecture, 'diptych-folio');
});

test('computePostcardLayout enforces optical balance, 45/55 plate-code redistribution, zero crop, and zero overlap', () => {
  const soloPage = {
    template: 'optical-mat-solo',
    images: [samplePortrait],
    plateLabel: 'PLATE 04',
    accentHexes: ['#355070', '#365171', '#6D597A', '#E56B6F', '#EAAC8B'],
  };

  // Deduplicates near-identical #355070 / #365171 in OKLab while keeping distinct colors
  const swatches = collectDistinctSwatches(soloPage, 5);
  assert.ok(swatches.length >= 4 && swatches.length <= 5);
  assert.equal(swatches.includes('#365171'), false);

  const dimsList = [
    [280, 373],
    [1440, 1920],
  ];

  for (const [cardW, cardH] of dimsList) {
    for (const styleSpec of ZINE_POSTCARD_STYLES) {
      const shown = computePostcardLayout({
        page: soloPage,
        styleSpec,
        ipName: 'CHUXIA',
        showPlateCode: true,
        cardWidth: cardW,
        cardHeight: cardH,
      });
      const hidden = computePostcardLayout({
        page: soloPage,
        styleSpec,
        ipName: 'CHUXIA',
        showPlateCode: false,
        cardWidth: cardW,
        cardHeight: cardH,
      });

      // Outer margin >= 8% of short edge
      assert.ok(shown.outerMarginX >= cardW * 0.08, `${styleSpec.id} margin < 8%`);

      // Plate code hidden -> zero eyebrow plate string + 45%/55% top/bottom margin boost
      assert.equal(
        hidden.textBlocks.some((tb) => tb.id === 'eyebrow'),
        false,
        `${styleSpec.id} leaked eyebrow when showPlateCode=false`,
      );
      const totalBoost = hidden.hiddenPlateTopBoost + hidden.hiddenPlateBottomBoost;
      assert.ok(totalBoost > 0);
      const topShare = hidden.hiddenPlateTopBoost / totalBoost;
      assert.ok(topShare >= 0.42 && topShare <= 0.48, `Expected ~45% top boost, got ${topShare}`);

      // Optical ratio check for museum-plinth / silent-border / cinema styles
      if (shown.architecture === 'gallery-plinth' || shown.architecture === 'silent-border') {
        assert.ok(
          shown.opticalTopRatio >= 0.41 && shown.opticalTopRatio <= 0.46,
          `${styleSpec.id} opticalTopRatio=${shown.opticalTopRatio}`,
        );
        assert.ok(
          shown.opticalBottomRatio >= 0.54 && shown.opticalBottomRatio <= 0.59,
          `${styleSpec.id} opticalBottomRatio=${shown.opticalBottomRatio}`,
        );
      }

      // Zero aspect distortion + zero artwork/text overlap
      for (const layout of [shown, hidden]) {
        for (const slot of layout.slots) {
          const naturalR = samplePortrait.width / samplePortrait.height;
          const slotR = slot.w / slot.h;
          assert.ok(Math.abs(slotR - naturalR) / naturalR <= 0.01);
          for (const tb of layout.textBlocks) {
            assert.equal(
              rectsOverlap(slot, tb),
              false,
              `${styleSpec.id} overlapped art and text block ${tb.id} at ${cardW}x${cardH}`,
            );
          }
          if (layout.swatchStrip.visible) {
            assert.equal(rectsOverlap(slot, layout.swatchStrip), false);
          }
        }
      }
    }
  }
});

test('diptych-folio never draws spine-seam across stacked artwork slots', () => {
  const landscapeA = { ...sampleLandscape, id: 10 };
  const landscapeB = { ...sampleLandscape, id: 11 };
  const diptychV = computePostcardLayout({
    page: {
      template: 'paired-dialogue',
      images: [landscapeA, landscapeB],
      orientationVariant: 'vertical',
      bspTopology: 'v-2',
      plateLabel: 'PLATE 08–09',
      accentHexes: ['#264653', '#2A9D8F'],
    },
    styleSpec: ZINE_POSTCARD_STYLES.find((s) => s.architecture === 'diptych-folio'),
    ipName: 'CHUXIA',
    showPlateCode: true,
    cardWidth: 320,
    cardHeight: 426,
  });

  const seams = diptychV.chromeElements.filter((el) => el.kind === 'spine-seam');
  assert.equal(seams.length, 1);
  for (const slot of diptychV.slots) {
    assert.equal(rectsOverlap(slot, seams[0]), false, 'Spine seam must stay inside gutter, never slice slots');
  }
});

test('P5 OKLCh tinted passe-partout clamps L & C strictly and chooses readable ink', () => {
  const lightTint = computeTintedPassepartoutPalette('#E65C3A');
  assert.equal(lightTint.isDark, false);
  assert.ok(lightTint.oklchL >= 0.91 && lightTint.oklchL <= 0.96, `Light L=${lightTint.oklchL}`);
  assert.ok(lightTint.oklchC <= 0.025, `Light C=${lightTint.oklchC}`);
  assert.equal(lightTint.inkPrimary, '#171614');

  const darkTint = computeTintedPassepartoutPalette('#11182A');
  assert.equal(darkTint.isDark, true);
  assert.ok(darkTint.oklchL >= 0.12 && darkTint.oklchL <= 0.18, `Dark L=${darkTint.oklchL}`);
  assert.ok(darkTint.oklchC <= 0.025, `Dark C=${darkTint.oklchC}`);
  assert.equal(darkTint.inkPrimary, '#F3F3EF');
});

test('P5 special-page export compatibility: contact-sheet multi-grid & detail-study crop passthrough', () => {
  const sixFrames = Array.from({ length: 6 }, (_, i) => ({ ...samplePortrait, id: 50 + i }));
  const contactPage = {
    template: 'contact-sheet',
    images: sixFrames,
    plateLabel: 'CONTACT 01–06',
    accentHexes: ['#264653', '#2A9D8F'],
  };
  const contactStyles = getOrderedPostcardStylesForPage(contactPage);
  assert.equal(contactStyles[0].id, 'current-spread');
  assert.ok(contactStyles.every((s) => ['current-spread', 'contact-film', 'polaroid-archive', 'minimal-hairline'].includes(s.id)));

  const contactLayout = computePostcardLayout({
    page: contactPage,
    styleSpec: contactStyles[1],
    ipName: 'CHUXIA',
    showPlateCode: true,
    cardWidth: 320,
    cardHeight: 426,
  });
  assert.equal(contactLayout.slots.length, 6);

  const detailLayout = computePostcardLayout({
    page: {
      template: 'detail-study',
      images: [samplePortrait],
      plateLabel: 'PLATE 04',
      accentHexes: ['#C86446'],
      composition: {
        editionId: 'poetic-magazine',
        frameMount: 'passe-partout',
        detailCropAnchor: { fx: 0.38, fy: 0.36, zoom: 2.25 },
        blocks: [],
        paletteWidget: 'dot-matrix',
        printMarks: [],
        paperTexture: 'cotton-fiber',
        degradedMinimal: false,
      },
    },
    styleSpec: ZINE_POSTCARD_STYLES.find((s) => s.architecture === 'tinted-passepartout'),
    ipName: 'CHUXIA',
    showPlateCode: true,
    cardWidth: 320,
    cardHeight: 426,
  });
  assert.equal(detailLayout.slots.length, 2);
  assert.deepEqual(detailLayout.slots[1].detailCrop, { fx: 0.38, fy: 0.36, zoom: 2.25 });
});

test('ZinePostcardExportModal renders Canvas via document.fonts.ready, swipe-to-switch styles & zero bottom switch button', () => {
  const modalSrc = readProjectFile('src/components/gallery/ZinePostcardExportModal.tsx');
  assert.match(modalSrc, /computePostcardLayout/);
  assert.match(modalSrc, /applyPostcardPaperColor/);
  assert.match(modalSrc, /colorByStyle/);
  assert.match(modalSrc, /cardSwipeGesture/);
  assert.match(modalSrc, /document\.fonts\.ready/);
  assert.match(modalSrc, /ctx\.measureText/);
  assert.match(modalSrc, /drawDetailCrop/);
  assert.match(modalSrc, /contentFit="contain"/);
  assert.equal(modalSrc.includes('getUniqueOrderedPostcardStylesForPage'), true);
  assert.doesNotMatch(modalSrc, /name="shuffle-outline"/);
  assert.doesNotMatch(modalSrc, /换一换明信片排版/);
});

test('getUniqueOrderedPostcardStylesForPage eliminates duplicate architectures and spread mode renders richly with zero overlap', () => {
  const numericSquareA = { ...samplePortrait, id: 901, width: 1000, height: 1000, originalFilename: '1000490478.png' };
  const numericSquareB = { ...sampleLandscape, id: 902, width: 1000, height: 1000, originalFilename: '1000490479.png' };
  const twinPage = {
    template: 'paired-dialogue',
    images: [numericSquareA, numericSquareB],
    plateLabel: 'PLATE 01–02',
    pageNumber: 1,
    accentHexes: ['#355070', '#E56B6F', '#EAAC8B', '#2A9D8F'],
  };

  // Every swipeable style in export modal must resolve to a 100% distinct visual architecture
  const uniqueStyles = getUniqueOrderedPostcardStylesForPage(twinPage);
  assert.ok(uniqueStyles.length >= 14, `Expected >=14 distinct multi-image postcard styles, got ${uniqueStyles.length}`);
  const seen = new Set();
  for (const spec of uniqueStyles) {
    const arch = resolveEffectivePostcardArchitecture(spec, twinPage);
    assert.equal(seen.has(arch), false, `Duplicate effective architecture "${arch}" from style "${spec.id}"`);
    seen.add(arch);
  }

  // Verify the 5 award-winning architectures produce genuinely distinct spatial geometry & signature chrome/swatches
  const awardChecks = [
    ['bauhaus-grid', (g) => g.chromeElements.some((c) => c.kind === 'accent-block') && g.chromeElements.some((c) => c.kind === 'thick-rule')],
    ['kyoto-ma', (g) => g.swatchStrip.shape === 'vertical-bar' && g.chromeElements.some((c) => c.kind === 'accent-block')],
    ['aperture-monograph', (g) => g.swatchStrip.shape === 'spectrum'],
    ['moma-catalogue', (g) => g.chromeElements.some((c) => c.kind === 'band') && g.chromeElements.filter((c) => c.kind === 'inner-hairline').length >= 2],
    ['polaroid-specimen', (g) => g.swatchStrip.shape === 'tile' && g.textBlocks.some((t) => t.id === 'specimen-hexes')],
  ];
  for (const [archId, predicate] of awardChecks) {
    const spec = ZINE_POSTCARD_STYLES.find((s) => s.architecture === archId);
    assert.ok(spec, `Missing award architecture ${archId}`);
    for (const [w, h, mode] of [
      [280, 373, 'postcard'],
      [393, 640, 'spread'],
      [1440, 1920, 'postcard'],
    ]) {
      const geo = computePostcardLayout({
        page: twinPage,
        styleSpec: spec,
        ipName: 'chuxia',
        showPlateCode: true,
        cardWidth: w,
        cardHeight: h,
        mode,
      });
      assert.equal(predicate(geo), true, `Award architecture ${archId} failed signature visual check at ${w}x${h}`);
      for (const slot of geo.slots) {
        for (const tb of geo.textBlocks) {
          assert.equal(rectsOverlap(slot, tb), false, `${archId} overlapped art & text ${tb.id} at ${w}x${h}`);
        }
        if (geo.swatchStrip.visible) {
          assert.equal(rectsOverlap(slot, geo.swatchStrip), false, `${archId} overlapped art & swatches at ${w}x${h}`);
        }
      }
    }
  }

  // Gallery-plinth must NEVER duplicate ipName when originalFilename is numeric
  const plinthSpec = ZINE_POSTCARD_STYLES.find((s) => s.architecture === 'gallery-plinth');
  const plinthLayout = computePostcardLayout({
    page: twinPage,
    styleSpec: plinthSpec,
    ipName: 'chuxia',
    showPlateCode: true,
    cardWidth: 320,
    cardHeight: 426,
  });
  const chuxiaHits = plinthLayout.textBlocks.filter((tb) => tb.text.includes('chuxia'));
  assert.equal(chuxiaHits.length, 1, 'Expected collection name chuxia to appear once, not duplicated in meta');

  // Spread mode on tall phone viewport (393x640) keeps zero crop and zero overlap across all new/rich architectures
  for (const styleSpec of ZINE_POSTCARD_STYLES) {
    const spreadLayout = computePostcardLayout({
      page: twinPage,
      styleSpec,
      ipName: 'chuxia',
      showPlateCode: true,
      cardWidth: 393,
      cardHeight: 640,
      mode: 'spread',
    });
    assert.ok(spreadLayout.slots.length === 2);
    for (const slot of spreadLayout.slots) {
      for (const tb of spreadLayout.textBlocks) {
        assert.equal(
          rectsOverlap(slot, tb),
          false,
          `Spread mode ${styleSpec.id} overlapped art and text ${tb.id}`,
        );
      }
      if (spreadLayout.swatchStrip.visible) {
        assert.equal(rectsOverlap(slot, spreadLayout.swatchStrip), false);
      }
    }
  }

  const rendererSrc = readProjectFile('src/components/gallery/ZinePageRenderer.tsx');
  const primitivesSrc = readProjectFile('src/components/gallery/ZineCompositionalPrimitives.tsx');
  assert.match(rendererSrc, /computePostcardLayout/);
  assert.match(rendererSrc, /mode:\s*'spread'/);
  assert.match(rendererSrc, /editorialCardHeight/);
  assert.match(rendererSrc, /showThumbUnderlay/);
  assert.doesNotMatch(rendererSrc, /onDisplay=\{handleLoad\}/);
  assert.doesNotMatch(rendererSrc, /decodeTargetSize=\{ZINE_DECODE_TARGET\}/);
  assert.doesNotMatch(rendererSrc, /recyclingKey=/);
  assert.match(primitivesSrc, /GalleryFloatShadowUnderlay/);
  assert.doesNotMatch(primitivesSrc, /elevation:\s*\d/);
});

test('WP2: buildFilteredPostcardPage deletes images cleanly, keeps >=1, downgrades contact-sheet <=3, and textOverrides hide empty strings', () => {
  const sixFrames = Array.from({ length: 6 }, (_, i) => ({ ...samplePortrait, id: 200 + i }));
  const contactPage = {
    template: 'contact-sheet',
    images: sixFrames,
    plateLabel: 'CONTACT 01–06',
    accentHexes: ['#264653', '#2A9D8F'],
  };

  // Removing 4 leaves 2 images -> downgrades contact-sheet to paired-dialogue
  const downgraded = buildFilteredPostcardPage(contactPage, [200, 201, 202, 203]);
  assert.equal(downgraded.images.length, 2);
  assert.equal(downgraded.template, 'paired-dialogue');

  // Attempting to remove all 6 safely keeps the first image
  const guarded = buildFilteredPostcardPage(contactPage, [200, 201, 202, 203, 204, 205]);
  assert.equal(guarded.images.length, 1);

  // Custom textOverrides replace title/subtitle/plateLabel and empty strings omit blocks cleanly
  const plinthSpec = ZINE_POSTCARD_STYLES.find((s) => s.architecture === 'gallery-plinth');
  const customLayout = computePostcardLayout({
    page: {
      template: 'optical-mat-solo',
      images: [samplePortrait],
      plateLabel: 'PLATE 04',
      accentHexes: ['#355070'],
    },
    styleSpec: plinthSpec,
    ipName: 'CHUXIA',
    showPlateCode: true,
    cardWidth: 320,
    cardHeight: 426,
    textOverrides: {
      title: '夏夜手记',
      subtitle: '',
      plateLabel: 'ARCHIVE NO.09',
    },
  });
  assert.equal(customLayout.textBlocks.some((b) => b.text === '夏夜手记'), true);
  assert.equal(customLayout.textBlocks.some((b) => b.text === 'ARCHIVE NO.09'), true);
  assert.equal(customLayout.textBlocks.some((b) => b.id === 'meta'), false);
});

test('WP2/WP4: 9:16 lockscreen clock safe zone (>=23%), dual-track view-shot modal policy, and twin 16:9 >=22% coverage across all 15 styles', () => {
  assert.deepEqual(POSTCARD_EXPORT_DIMENSIONS['3:4'], { width: 1440, height: 1920, topSafeInsetRatio: 0, supportsDual: true });
  assert.deepEqual(POSTCARD_EXPORT_DIMENSIONS['3:2'], { width: 1920, height: 1280, topSafeInsetRatio: 0, supportsDual: true });
  assert.deepEqual(POSTCARD_EXPORT_DIMENSIONS['9:16'], { width: 1080, height: 1920, topSafeInsetRatio: 0.23, supportsDual: false });
  assert.deepEqual(POSTCARD_EXPORT_DIMENSIONS['1:1'], { width: 1440, height: 1440, topSafeInsetRatio: 0, supportsDual: true });
  assert.deepEqual(POSTCARD_DUAL_EXPORT_DIMENSIONS, { width: 2560, height: 1700 });

  // 9:16 lockscreen safe zone keeps all artwork slots clear of top 23% clock band
  const plinthSpec = ZINE_POSTCARD_STYLES.find((s) => s.architecture === 'gallery-plinth');
  const lockscreen = computePostcardLayout({
    page: {
      template: 'optical-mat-solo',
      images: [samplePortrait],
      plateLabel: 'PLATE 01',
      accentHexes: ['#355070'],
    },
    styleSpec: plinthSpec,
    ipName: 'CHUXIA',
    showPlateCode: true,
    cardWidth: 270,
    cardHeight: 480,
    topSafeInsetRatio: POSTCARD_EXPORT_DIMENSIONS['9:16'].topSafeInsetRatio,
  });
  for (const slot of lockscreen.slots) {
    assert.ok(slot.y >= 480 * 0.225, `9:16 artwork intruded into lockscreen clock zone: y=${slot.y}`);
  }

  // Twin 16:9 anti-postage-stamp gate: every architecture in spread & postcard mode achieves >= 22% canvas coverage
  const wideA = { ...sampleLandscape, id: 701, width: 1920, height: 1080 };
  const wideB = { ...sampleLandscape, id: 702, width: 1920, height: 1080 };
  const twinWidePage = {
    template: 'paired-dialogue',
    images: [wideA, wideB],
    plateLabel: 'PLATE 07–08',
    pageNumber: 5,
    accentHexes: ['#355070', '#E56B6F', '#EAAC8B', '#2A9D8F'],
  };

  for (const [cardW, cardH, mode] of [
    [393, 640, 'spread'],
    [320, 426, 'postcard'],
  ]) {
    const totalArea = cardW * cardH;
    for (const styleSpec of ZINE_POSTCARD_STYLES) {
      const geo = computePostcardLayout({
        page: twinWidePage,
        styleSpec,
        ipName: 'chuxia',
        showPlateCode: true,
        cardWidth: cardW,
        cardHeight: cardH,
        mode,
      });
      assert.equal(geo.slots.length, 2);
      const artArea = geo.slots.reduce((sum, s) => sum + s.w * s.h, 0);
      const coverage = artArea / totalArea;
      assert.ok(
        coverage >= 0.22,
        `Twin 16:9 postage-stamp regression in ${styleSpec.id} (${mode} ${cardW}x${cardH}): coverage=${(coverage * 100).toFixed(1)}%`,
      );
      for (const slot of geo.slots) {
        const slotR = slot.w / slot.h;
        assert.ok(Math.abs(slotR - 16 / 9) / (16 / 9) <= 0.015, `${styleSpec.id} cropped 16:9 slot`);
        for (const tb of geo.textBlocks) {
          assert.equal(rectsOverlap(slot, tb), false, `${styleSpec.id} overlapped art and text ${tb.id}`);
        }
      }
    }
  }

  // Export modal policy: dual-track view-shot + collapsable={false} + PixelRatio + 9:16 front-only lock + Edit & Download row
  const modalSrc = readProjectFile('src/components/gallery/ZinePostcardExportModal.tsx');
  assert.match(modalSrc, /react-native-view-shot/);
  assert.match(modalSrc, /collapsable=\{false\}/);
  assert.match(modalSrc, /PixelRatio\.get\(\)/);
  assert.match(modalSrc, /effectiveExportSide/);
  assert.match(modalSrc, /ZinePostcardEditorSheet/);
  assert.match(modalSrc, /finally\s*\{[\s\S]*?deleteAsync/);
});

test('Phase 1 Layer-3 Collision Guard guarantees zero text-swatch, text-text, and text-slot overlap across all styles, craft borders & aspects', () => {
  const { getEligibleCraftPlugins } = loadTsModule('src/utils/postcardBorderRegistry.ts');
  const testPages = [
    {
      label: 'solo-latin-long',
      ipName: 'Nier: Automata — Café Lumière Vol. 02',
      page: {
        template: 'optical-mat-solo',
        images: [{ ...samplePortrait, originalFilename: 'Nier Automata Midnight Terrace Study.png' }],
        plateLabel: 'PLATE 01',
        pageNumber: 3,
        accentHexes: ['#355070', '#6D597A', '#B56576', '#E56B6F', '#EAAC8B'],
      },
    },
    {
      label: 'twin-cjk',
      ipName: '初夏微风典藏画集',
      page: {
        template: 'paired-dialogue',
        images: [samplePortrait, sampleLandscape],
        plateLabel: 'PLATE 02–03',
        pageNumber: 4,
        accentHexes: ['#355070', '#2A9D8F', '#E9C46A', '#F4A261', '#E56B6F'],
      },
    },
    {
      label: 'triptych',
      ipName: 'CHUXIA',
      page: {
        template: 'triptych-contact',
        images: [samplePortrait, sampleLandscape, { ...samplePortrait, id: 901 }],
        plateLabel: 'PLATE 04–06',
        pageNumber: 5,
        accentHexes: ['#355070', '#2A9D8F', '#E9C46A', '#F4A261'],
      },
    },
  ];

  const aspectSizes = [
    ['3:4', 280, 373, 0],
    ['3:2', 373, 248, 0],
    ['1:1', 300, 300, 0],
    ['9:16', 270, 480, 0.23],
  ];

  for (const { label, ipName, page } of testPages) {
    for (const [aspect, w, h, topSafe] of aspectSizes) {
      for (const styleSpec of ZINE_POSTCARD_STYLES) {
        const geo = computePostcardLayout({
          page,
          styleSpec,
          ipName,
          showPlateCode: true,
          cardWidth: w,
          cardHeight: h,
          topSafeInsetRatio: topSafe,
        });
        for (let i = 0; i < geo.textBlocks.length; i += 1) {
          for (let j = i + 1; j < geo.textBlocks.length; j += 1) {
            assert.equal(
              rectsOverlap(geo.textBlocks[i], geo.textBlocks[j]),
              false,
              `text-text overlap in ${styleSpec.id} (${label}, ${aspect}): ${geo.textBlocks[i].id} vs ${geo.textBlocks[j].id}`,
            );
          }
          for (const slot of geo.slots) {
            assert.equal(
              rectsOverlap(geo.textBlocks[i], slot),
              false,
              `text-slot overlap in ${styleSpec.id} (${label}, ${aspect}): ${geo.textBlocks[i].id}`,
            );
          }
        }
        if (geo.swatchStrip.visible && geo.swatchStrip.items.length > 0) {
          const swRect = {
            x: geo.swatchStrip.x,
            y: geo.swatchStrip.y,
            w: geo.swatchStrip.w,
            h: Math.max(geo.swatchStrip.h, geo.swatchStrip.dotSize),
          };
          for (const tb of geo.textBlocks) {
            assert.equal(
              rectsOverlap(swRect, tb),
              false,
              `swatch-text overlap in ${styleSpec.id} (${label}, ${aspect}): ${tb.id}`,
            );
          }
          for (const slot of geo.slots) {
            assert.equal(
              rectsOverlap(swRect, slot),
              false,
              `swatch-slot overlap in ${styleSpec.id} (${label}, ${aspect})`,
            );
          }
        }
      }

      // Also test all craft borders (including ticket-stub & deckle-edge)
      for (const plugin of getEligibleCraftPlugins(page.images, aspect, { skiaAvailable: true })) {
        const borderGeo = plugin.resolveBorderGeometry({
          width: w,
          height: h,
          aspect,
          isDarkPaper: false,
          borderInkColor: '#171614',
          mutedInkColor: '#77726A',
          seed: 42,
        });
        const geo = computePostcardLayout({
          page,
          styleSpec: ZINE_POSTCARD_STYLES[0],
          ipName,
          showPlateCode: true,
          cardWidth: w,
          cardHeight: h,
          topSafeInsetRatio: topSafe,
          craftBorder: borderGeo,
        });
        for (let i = 0; i < geo.textBlocks.length; i += 1) {
          for (let j = i + 1; j < geo.textBlocks.length; j += 1) {
            assert.equal(
              rectsOverlap(geo.textBlocks[i], geo.textBlocks[j]),
              false,
              `craft text-text overlap in ${plugin.id} (${label}, ${aspect}): ${geo.textBlocks[i].id} vs ${geo.textBlocks[j].id}`,
            );
          }
        }
        if (geo.swatchStrip.visible && geo.swatchStrip.items.length > 0) {
          const swRect = {
            x: geo.swatchStrip.x,
            y: geo.swatchStrip.y,
            w: geo.swatchStrip.w,
            h: Math.max(geo.swatchStrip.h, geo.swatchStrip.dotSize),
          };
          for (const tb of geo.textBlocks) {
            assert.equal(
              rectsOverlap(swRect, tb),
              false,
              `craft swatch-text overlap in ${plugin.id} (${label}, ${aspect}): ${tb.id}`,
            );
          }
        }
      }
    }
  }
});
