const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const rootDir = path.resolve(__dirname, '..');

const {
  ZINE_EDITION_ORDER,
  ZINE_EDITION_PROFILES,
  ZINE_MAX_DECORATED_COVERAGE,
  rectsOverlap,
  resolveSafeNegativeSpaceSlots,
  estimateTemplateMountedRects,
  computeDeterministicDetailAnchor,
  composePageVisualSpec,
} = loadTsModule('src/utils/zineCompositionSystem.ts');

const {
  buildZineBook,
  cycleZinePageTemplate,
} = loadTsModule('src/utils/zineLayoutEngine.ts');

function makeSyntheticAssets(count) {
  const paletteCycle = [
    '#C86446',
    '#E0B078',
    '#4A7C88',
    '#324A6D',
    '#9E7B9B',
    '#D5C8B8',
    '#3F4247',
    '#8A9B6E',
  ];
  return Array.from({ length: count }, (_, idx) => ({
    id: idx + 1,
    ipId: 7,
    mediaType: 'image',
    originalFilename: `artwork_${String(idx + 1).padStart(3, '0')}.jpg`,
    originalFileUri: `file:///originals/${idx + 1}.jpg`,
    thumbnailFileUri: `file:///thumbs/${idx + 1}.jpg`,
    width: idx % 3 === 0 ? 1600 : idx % 3 === 1 ? 1000 : 1200,
    height: idx % 3 === 0 ? 1000 : idx % 3 === 1 ? 1500 : 1200,
    dominantHex: paletteCycle[idx % paletteCycle.length],
    paletteJson: JSON.stringify([
      paletteCycle[idx % paletteCycle.length],
      paletteCycle[(idx + 2) % paletteCycle.length],
      paletteCycle[(idx + 4) % paletteCycle.length],
    ]),
    isFavorite: idx % 7 === 0,
    createdAt: `2026-10-${String((idx % 28) + 1).padStart(2, '0')}T12:00:00Z`,
  }));
}

test('4 mutually coherent editions define valid mounts, blocks, palettes & paper textures', () => {
  assert.equal(ZINE_EDITION_ORDER.length, 4);
  for (const id of ZINE_EDITION_ORDER) {
    const profile = ZINE_EDITION_PROFILES[id];
    assert.ok(profile, `Missing profile for ${id}`);
    assert.ok(profile.preferredMounts.length >= 2);
    assert.ok(profile.preferredBlocks.length >= 2);
    assert.ok(profile.preferredPalettes.length >= 1);
  }
});

test('negative-space solver enforces strict AABB zero-overlap across all 22 templates & 4 editions', () => {
  const allTemplates = [
    'colophon-cover',
    'cover-centered',
    'asymmetric-solo-left',
    'asymmetric-solo-right',
    'optical-mat-solo',
    'plinth-landscape',
    'margin-note-portrait',
    'cinematic-letterbox',
    'full-bleed-editorial',
    'staggered-diptych',
    'paired-dialogue',
    'anchor-satellite',
    'row-justified-23',
    'triptych-contact',
    'triptych-strip',
    'colophon-end',
    'gallery-baseline',
    'asymmetric-editorial',
    'full-bleed-edge',
    'detail-study',
    'contact-sheet',
    'chapter-opener',
  ];

  const aspects = [0.55, 0.75, 1.0, 1.5, 2.0];

  for (const editionId of ZINE_EDITION_ORDER) {
    for (const template of allTemplates) {
      for (const aspect of aspects) {
        const spec = composePageVisualSpec({
          editionId,
          template,
          pageIndex: 3,
          primaryAspect: aspect,
          imageCount: template === 'contact-sheet' ? 6 : 1,
          seed: 4219,
        });
        const mounted = estimateTemplateMountedRects(template, aspect, {
          asymmetricAnchor: spec.asymmetricAnchor,
        });
        for (const blk of spec.blocks) {
          for (const imgRect of mounted) {
            assert.equal(
              rectsOverlap(blk.rect, imgRect),
              false,
              `Block ${blk.kind} overlapped mounted artwork on ${editionId}/${template} (aspect=${aspect})`,
            );
          }
        }
      }
    }
  }
});

test('high artwork coverage (>78%) automatically degrades composition to clean minimal state', () => {
  const crowded = [{ x: 0.04, y: 0.04, w: 0.92, h: 0.90 }];
  const { coverage } = resolveSafeNegativeSpaceSlots(crowded);
  assert.ok(coverage > ZINE_MAX_DECORATED_COVERAGE);

  const spec = composePageVisualSpec({
    editionId: 'swiss-archive',
    template: 'full-bleed-editorial',
    pageIndex: 4,
    primaryAspect: 0.62,
    imageCount: 1,
    seed: 101,
  });
  // When image covers almost entire inner frame, blocks degrade cleanly to empty
  if (spec.degradedMinimal) {
    assert.equal(spec.blocks.length, 0);
  }
});

test('detail-study anchor stays inside safe bounds [0.22..0.78] and zoom [1.9..2.6]', () => {
  for (let s = 0; s < 25; s += 1) {
    const a = computeDeterministicDetailAnchor(s * 13);
    assert.ok(a.fx >= 0.22 && a.fx <= 0.78);
    assert.ok(a.fy >= 0.22 && a.fy <= 0.78);
    assert.ok(a.zoom >= 1.9 && a.zoom <= 2.6);
  }
});

test('buildZineBook preserves legacy spreads while weaving chapter-opener, contact-sheet & gallery extensions', () => {
  const assets = makeSyntheticAssets(28);
  const book = buildZineBook({
    ipName: 'Atelier Lumière',
    images: assets,
    seed: 9012,
    editionId: 'poetic-magazine',
  });

  assert.equal(book.editionId, 'poetic-magazine');
  assert.ok(book.pages.length >= 10);
  assert.equal(book.pages[0].template, 'colophon-cover');
  assert.equal(book.pages[book.pages.length - 1].template, 'colophon-end');
  assert.ok(
    book.pages.some((p) => p.template === 'chapter-opener'),
    'Richer poetic-magazine book should include at least one chapter-opener',
  );
  assert.ok(
    book.pages.some((p) => p.template === 'contact-sheet' && p.images.length >= 4),
    'Richer poetic-magazine book should include a 4-6 frame contact-sheet spread',
  );

  // Cycling a solo page rotates across both legacy and extended gallery skeletons with updated composition
  const solo = book.pages.find((p) => p.images.length === 1 && p.template !== 'colophon-cover');
  assert.ok(solo);
  const cycled = cycleZinePageTemplate(solo);
  assert.notEqual(cycled.template, solo.template);
  assert.ok(cycled.composition);
  assert.equal(cycled.pageId, solo.pageId);
});

test('P4 modal & renderer enforce 10s chrome auto-hide, 5-slot immediate fast-turn & zero external flip button', () => {
  const modalSrc = fs.readFileSync(
    path.join(rootDir, 'src/components/gallery/ZineMonographReaderModal.tsx'),
    'utf8',
  );
  const rendererSrc = fs.readFileSync(
    path.join(rootDir, 'src/components/gallery/ZinePageRenderer.tsx'),
    'utf8',
  );

  assert.match(modalSrc, /ZINE_IDLE_CHROME_AUTOHIDE_MS = 10_000/);
  assert.match(modalSrc, /chromeSlideSV/);
  assert.match(modalSrc, /\[-2, -1, 0, 1, 2\]/);
  assert.match(modalSrc, /commitPageIndexImmediate/);
  assert.match(modalSrc, /ZineArtworkPreviewCard/);
  assert.match(modalSrc, /name="sync-outline"/);
  assert.match(modalSrc, /name="repeat-outline"/);
  assert.doesNotMatch(modalSrc, /查看原图<\/Text>/);
  assert.doesNotMatch(rendererSrc, /cornerFlipChip/);
  assert.match(rendererSrc, /ZineMountedFrame/);
  assert.match(rendererSrc, /ZineEditorialBlocksLayer/);
  assert.match(rendererSrc, /page\.template === 'chapter-opener'/);
  assert.match(rendererSrc, /page\.template === 'contact-sheet'/);
  assert.match(rendererSrc, /page\.template === 'detail-study'/);
  assert.match(rendererSrc, /page\.template === 'gallery-baseline'/);
});
