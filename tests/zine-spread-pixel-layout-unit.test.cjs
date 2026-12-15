const assert = require('node:assert/strict');
const test = require('node:test');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  pixelRectsOverlap,
  resolveEditorialArtworkTitle,
  solveZineSpreadPixelLayout,
  ZINE_PIXEL_MIN_CLEARANCE,
} = loadTsModule('src/utils/zineSpreadPixelLayout.ts');

function makeImg(id, width, height, filename = `10004904${id}.png`) {
  return {
    id,
    originalFilename: filename,
    originalFileUri: `file:///orig/${id}.jpg`,
    thumbnailFileUri: `file:///thumb/${id}.jpg`,
    width,
    height,
    dominantHex: '#C48A6A',
    paletteJson: JSON.stringify(['#C48A6A', '#3B4A5B', '#EAE0D2']),
    isFavorite: false,
    mediaType: 'image',
    createdAt: '2026-05-06T12:00:00Z',
  };
}

test('resolveEditorialArtworkTitle filters numeric, camera, screenshot, UUID and hash filenames', () => {
  const rejected = [
    '1000490478.png',
    '1000490439.jpg',
    '20260506_181712.jpg',
    'IMG_20260506_0012.png',
    'DSC04521.JPG',
    'PXL_20260506_112233.jpg',
    'Screenshot_2026-05-06-18-17.png',
    'mmexport1715001234567.jpg',
    '550e8400-e29b-41d4-a716-446655440000.png',
    'a9f3c2d81e4b609172aa.webp',
    '',
    null,
  ];
  for (const name of rejected) {
    assert.equal(
      resolveEditorialArtworkTitle(name),
      null,
      `Expected system filename "${name}" to be filtered`,
    );
  }

  assert.equal(resolveEditorialArtworkTitle('海边黄昏.png'), '海边黄昏');
  assert.equal(resolveEditorialArtworkTitle('Autumn Studio Study.jpg'), 'Autumn Studio Study');
  assert.equal(resolveEditorialArtworkTitle('初夏咖啡馆_终稿.webp'), '初夏咖啡馆_终稿');
});

test('solveZineSpreadPixelLayout guarantees >= 16dp clearance and single-footer mutual exclusion across spreads', () => {
  const templates = [
    { template: 'optical-mat-solo', imgs: [makeImg(1, 1000, 1250)] },
    { template: 'plinth-landscape', imgs: [makeImg(2, 1600, 1000)] },
    { template: 'cinematic-letterbox', imgs: [makeImg(3, 1920, 1080)] },
    { template: 'asymmetric-editorial', imgs: [makeImg(4, 900, 1200)] },
    { template: 'asymmetric-solo-left', imgs: [makeImg(5, 1000, 1000)] },
    { template: 'full-bleed-editorial', imgs: [makeImg(6, 1000, 1200)] },
    { template: 'paired-dialogue', imgs: [makeImg(7, 1000, 1000), makeImg(8, 1000, 1000)] },
    { template: 'staggered-diptych', imgs: [makeImg(9, 1000, 1000), makeImg(10, 1000, 1000)] },
    { template: 'anchor-satellite', imgs: [makeImg(11, 1000, 1000), makeImg(12, 1000, 1000)] },
    { template: 'gallery-baseline', imgs: [makeImg(13, 1000, 1400), makeImg(14, 1400, 1000)] },
    { template: 'triptych-contact', imgs: [makeImg(15, 1000, 1200), makeImg(16, 1000, 1000), makeImg(17, 1200, 900)] },
    { template: 'triptych-strip', imgs: [makeImg(18, 1200, 800), makeImg(19, 1200, 800), makeImg(20, 1200, 800)] },
  ];

  for (let i = 0; i < templates.length; i += 1) {
    const { template, imgs } = templates[i];
    const layout = solveZineSpreadPixelLayout({
      page: {
        template,
        images: imgs,
        pageNumber: i + 1,
        composition: {
          editionId: 'modern-museum',
          frameMount: 'passe-partout',
          blocks: [],
          paletteWidget: 'dot-matrix',
          printMarks: [],
          paperTexture: 'cotton-fiber',
          degradedMinimal: false,
        },
      },
      innerWidth: 340,
      innerHeight: 620,
    });

    assert.ok(layout.artworkSlots.length >= 1, `${template} should place artworks`);

    for (const blk of layout.blocks) {
      assert.ok(blk.rect.x >= 0 && blk.rect.y >= 0, `${template} block inside bounds`);
      assert.ok(blk.rect.x + blk.rect.w <= 340.5, `${template} block right bound`);
      assert.ok(blk.rect.y + blk.rect.h <= 620.5, `${template} block bottom bound`);
      for (const art of layout.artworkSlots) {
        assert.equal(
          pixelRectsOverlap(blk.rect, art, ZINE_PIXEL_MIN_CLEARANCE),
          false,
          `${template}: block ${blk.kind} violated >= ${ZINE_PIXEL_MIN_CLEARANCE}dp clearance`,
        );
      }
    }

    // Strict mutual exclusion between rich info blocks and minimalFooterRect
    const hasPrimaryBlock = layout.blocks.some((b) => b.kind !== 'watermark-folio');
    if (hasPrimaryBlock) {
      assert.equal(layout.minimalFooterRect, null, `${template} must not emit duplicate footer`);
    }
    if (layout.minimalFooterRect) {
      for (const art of layout.artworkSlots) {
        assert.equal(
          pixelRectsOverlap(layout.minimalFooterRect, art, ZINE_PIXEL_MIN_CLEARANCE),
          false,
          `${template}: minimal footer collided with artwork`,
        );
      }
    }
  }
});

test('twin 1:1 pairs alternate varied museum compositions with 0% aspect-ratio distortion', () => {
  const variants = new Set();
  for (let pageNumber = 1; pageNumber <= 6; pageNumber += 1) {
    const imgs = [makeImg(pageNumber * 2, 1000, 1000), makeImg(pageNumber * 2 + 1, 1000, 1100)];
    const layout = solveZineSpreadPixelLayout({
      page: {
        template: 'paired-dialogue',
        images: imgs,
        pageNumber,
      },
      innerWidth: 340,
      innerHeight: 620,
    });
    if (layout.pairVariant) variants.add(layout.pairVariant);
    assert.equal(layout.artworkSlots.length, 2);
    for (const slot of layout.artworkSlots) {
      const img = imgs[slot.imageIndex];
      const expectedRatio = img.width / img.height;
      const actualRatio = slot.w / slot.h;
      const relErr = Math.abs(actualRatio - expectedRatio) / expectedRatio;
      assert.ok(
        relErr <= 0.025,
        `Slot ${slot.imageIndex} on page ${pageNumber} aspect drift ${(relErr * 100).toFixed(2)}% > 2.5%`,
      );
    }
  }
  assert.ok(variants.size >= 2, `Expected multiple twin-pair variants, got ${[...variants].join(', ')}`);
});

test('postcardLayoutEngine suppresses numeric system filenames without leaving blank title blocks', () => {
  const { computePostcardLayout } = loadTsModule('src/utils/postcardLayoutEngine.ts');
  const { getPostcardStyleById } = loadTsModule('src/utils/zineLayoutEngine.ts');
  const page = {
    pageId: 'p-1',
    pageNumber: 3,
    plateLabel: 'PLATE 03',
    template: 'optical-mat-solo',
    images: [makeImg(42, 1000, 1200, '1000490478.png')],
    accentHexes: ['#C48A6A', '#3B4A5B'],
  };
  for (const id of ['gallery-plinth', 'swiss-index', 'cinema-letterbox', 'exhibition-poster', 'silent-border']) {
    const layout = computePostcardLayout({
      page,
      styleSpec: getPostcardStyleById(id),
      ipName: 'chuxia',
      showPlateCode: true,
      cardWidth: 340,
      cardHeight: 453,
    });
    for (const tb of layout.textBlocks) {
      assert.ok(!tb.text.includes('1000490478'), `${id} leaked raw numeric filename: ${tb.text}`);
      assert.ok(tb.text.trim().length > 0, `${id} emitted blank text block ${tb.id}`);
    }
  }
});

test('asymmetric solo spread pairs architectural side-index column with zero center crease & export applies independent colors per layout', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const rootDir = path.resolve(__dirname, '..');
  const primitivesSrc = fs.readFileSync(
    path.join(rootDir, 'src/components/gallery/ZineCompositionalPrimitives.tsx'),
    'utf8',
  );
  const exportModalSrc = fs.readFileSync(
    path.join(rootDir, 'src/components/gallery/ZinePostcardExportModal.tsx'),
    'utf8',
  );

  // Spine mark must sit subtly on the left binding edge, NEVER slicing center of solo artworks
  assert.doesNotMatch(primitivesSrc, /stageWidth \* 0\.5/);
  assert.match(primitivesSrc, /spineEdgeShadow/);

  // Export modal separates layout swipe from independent per-style compact 10-dot paper color row (no ScrollView vertical stretch, no tinted sparkles button)
  assert.match(exportModalSrc, /colorByStyle/);
  assert.match(exportModalSrc, /applyPostcardPaperColor/);
  assert.match(exportModalSrc, /colorRailHost/);
  assert.doesNotMatch(exportModalSrc, /<ScrollView/);
  assert.doesNotMatch(exportModalSrc, /name="sparkles"/);

  // Solo asymmetric spread places structured editorial-side-index with >= 16dp clearance
  const layout = solveZineSpreadPixelLayout({
    page: {
      template: 'asymmetric-editorial',
      images: [makeImg(77, 1200, 900, '1000490477.png')],
      pageNumber: 16,
    },
    innerWidth: 340,
    innerHeight: 620,
  });
  assert.ok(
    layout.blocks.some((b) => b.kind === 'editorial-side-index'),
    'Expected asymmetric solo spread to place structured editorial-side-index column',
  );
  for (const blk of layout.blocks) {
    for (const art of layout.artworkSlots) {
      assert.equal(pixelRectsOverlap(blk.rect, art, ZINE_PIXEL_MIN_CLEARANCE), false);
    }
  }

  // Independent per-style color helper applies dark/light/tinted themes onto any layout
  const { applyPostcardPaperColor } = loadTsModule('src/utils/postcardLayoutEngine.ts');
  const { getPostcardStyleById } = loadTsModule('src/utils/zineLayoutEngine.ts');
  const swiss = getPostcardStyleById('airmail-stamp');
  const themes = {
    obsidian: {
      bg: '#111214',
      inkPrimary: '#F2F2EF',
      inkSecondary: '#B2B2AE',
      inkMuted: '#7A7A76',
      hairline: 'rgba(255,255,255,0.12)',
      isDark: true,
    },
  };
  const darkSwiss = applyPostcardPaperColor(swiss, 'obsidian', null, themes);
  assert.equal(darkSwiss.paperBg, '#111214');
  assert.equal(darkSwiss.isDark, true);
  assert.equal(darkSwiss.architecture, 'swiss-index');
});
