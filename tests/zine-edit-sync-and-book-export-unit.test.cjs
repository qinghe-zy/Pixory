const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  applySavedPageEditsToBook,
  applyZinePageEdits,
  buildSavedPageEditSnapshots,
  buildZineBook,
  cycleZinePageTemplate,
  getPostcardStyleById,
} = loadTsModule('src/utils/zineLayoutEngine.ts');

const {
  buildEditedPostcardPage,
  resolveEffectivePostcardArchitecture,
  resolveZineStyleImageLimit,
} = loadTsModule('src/utils/postcardLayoutEngine.ts');

const {
  buildLongScrollBookPlan,
  buildZineBookA5PdfHtml,
  resolveBookPdfImageCompressionBudget,
  resolvePdfImageCompressionBudget,
  ZINE_BOOK_A5_PDF_MAX_PLATES,
  ZINE_LONG_SCROLL_MAX_PAGES,
} = loadTsModule('src/utils/zineEditionExporter.ts');

const rootDir = path.resolve(__dirname, '..');
const readFile = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

function makeAsset(id, width = 1000, height = 1400, extra = {}) {
  return {
    id,
    ipId: extra.ipId ?? 1,
    ipName: extra.ipName ?? '测试画集',
    originalFilename: extra.originalFilename ?? `Art_${id}.jpg`,
    originalFileUri: `file:///assets/art_${id}.jpg`,
    thumbnailFileUri: `file:///thumbs/art_${id}.jpg`,
    width,
    height,
    dominantHex: extra.dominantHex ?? '#A89F91',
    createdAt: '2026-12-20T08:00:00.000Z',
    note: extra.note ?? null,
  };
}

test('resolveZineStyleImageLimit enforces style-specific image caps across classic and craft pools', () => {
  // Dedicated solo Zine templates stay capped at 1 under current-spread
  assert.equal(
    resolveZineStyleImageLimit({
      activeCategory: 'classic',
      styleId: 'current-spread',
      aspectPreset: '3:4',
      pageTemplate: 'colophon-cover',
    }).maxImages,
    1,
  );
  assert.equal(
    resolveZineStyleImageLimit({
      activeCategory: 'classic',
      styleId: 'current-spread',
      aspectPreset: '3:4',
      pageTemplate: 'detail-study',
    }).maxImages,
    1,
  );

  // Classic editorial BSP styles allow up to 3; multi-grid styles allow up to 6
  assert.equal(
    resolveZineStyleImageLimit({
      activeCategory: 'classic',
      styleId: 'bauhaus-grid',
      aspectPreset: '3:4',
      pageTemplate: 'optical-mat-solo',
    }).maxImages,
    3,
  );
  assert.equal(
    resolveZineStyleImageLimit({
      activeCategory: 'classic',
      styleId: 'contact-film',
      aspectPreset: '3:4',
      pageTemplate: 'contact-sheet',
    }).maxImages,
    6,
  );
  assert.equal(
    resolveZineStyleImageLimit({
      activeCategory: 'classic',
      styleId: 'darkroom-film',
      aspectPreset: '3:2',
      pageTemplate: 'paired-dialogue',
    }).maxImages,
    2,
  );

  // Paper-craft borders mirror registry eligibility limits
  assert.equal(
    resolveZineStyleImageLimit({
      activeCategory: 'craft',
      styleId: 'current-spread',
      craftId: 'ticket-stub',
      aspectPreset: '3:4',
    }).maxImages,
    2,
  );
  assert.equal(
    resolveZineStyleImageLimit({
      activeCategory: 'craft',
      styleId: 'current-spread',
      craftId: 'postage-stamp',
      aspectPreset: '3:4',
    }).maxImages,
    3,
  );
  assert.equal(
    resolveZineStyleImageLimit({
      activeCategory: 'craft',
      styleId: 'current-spread',
      craftId: 'film-strip-35mm',
      aspectPreset: '3:2',
    }).maxImages,
    6,
  );
});

test('applyZinePageEdits & buildEditedPostcardPage support replace, refill, add, textOverrides, and saved-edition roundtrip', () => {
  const a1 = makeAsset(1, 900, 1400, { dominantHex: '#B27C68' });
  const a2 = makeAsset(2, 1400, 900, { dominantHex: '#5E7C88' });
  const a3 = makeAsset(3, 1000, 1000, { dominantHex: '#8E9B74' });
  const a4 = makeAsset(4, 900, 1200, { dominantHex: '#C4A56B' });

  const book = buildZineBook({
    ipName: '冬日手札',
    images: [a1, a2, a3],
    seed: 7,
  });
  const firstSpreadIdx = book.pages.findIndex(
    (p) => p.template !== 'colophon-cover' && p.template !== 'cover-centered' && p.template !== 'colophon-end',
  );
  assert.ok(firstSpreadIdx >= 0);
  const origPage = book.pages[firstSpreadIdx];

  // Replace + add up to 4 images -> upgrades cleanly to contact-sheet
  const edited4 = applyZinePageEdits(origPage, {
    images: [a4, a2, a3, a1],
    textOverrides: { title: '自定义标题', subtitle: '2026.12', plateLabel: 'PL.09' },
  });
  assert.equal(edited4.pageId, origPage.pageId);
  assert.equal(edited4.template, 'contact-sheet');
  assert.deepEqual(edited4.images.map((i) => i.id), [4, 2, 3, 1]);
  assert.equal(edited4.textOverrides.title, '自定义标题');

  // Downgrade from 4 back to 2 images -> valid paired-dialogue + BSP topology
  const edited2 = buildEditedPostcardPage(edited4, [a4, a2]);
  assert.equal(edited2.images.length, 2);
  assert.equal(edited2.template, 'paired-dialogue');
  assert.ok(edited2.bspTopology === 'h-2' || edited2.bspTopology === 'v-2');

  // Saved-edition snapshot roundtrip restores page edits & per-page paper overrides
  const mutatedBook = {
    ...book,
    pages: book.pages.map((p, idx) =>
      idx === firstSpreadIdx
        ? applyZinePageEdits(p, {
            images: [a4, a2],
            editorialArchitecture: 'kyoto-ma',
            promoteToEditorialSpread: true,
            textOverrides: { title: '京都间测试' },
          })
        : p,
    ),
  };
  const paperOverrides = { [origPage.pageId]: 'sage' };
  const snapshots = buildSavedPageEditSnapshots(mutatedBook, paperOverrides);
  const assetMap = new Map([a1, a2, a3, a4].map((a) => [a.id, a]));
  const restored = applySavedPageEditsToBook(book, snapshots, assetMap);
  const restoredPage = restored.book.pages[firstSpreadIdx];
  assert.equal(restoredPage.editorialArchitecture, 'kyoto-ma');
  assert.deepEqual(restoredPage.images.map((i) => i.id), [4, 2]);
  assert.equal(restoredPage.textOverrides.title, '京都间测试');
  assert.equal(restored.pagePaperOverrides[restoredPage.pageId], 'sage');
});

test('resolveEffectivePostcardArchitecture honors refreshed detail-study, full-bleed-edge, and cycled architectures', () => {
  const a1 = makeAsset(11, 900, 1400);
  const currentSpec = getPostcardStyleById('current-spread');

  // Even when a stale editorialArchitecture is set, dedicated reader templates win in current-spread export
  const detailPage = {
    pageId: 'p-detail',
    pageNumber: 2,
    template: 'detail-study',
    images: [a1],
    editorialArchitecture: 'kyoto-ma',
    plateLabel: 'PLATE 02',
    accentHexes: ['#A89F91'],
  };
  assert.equal(resolveEffectivePostcardArchitecture(currentSpec, detailPage), 'gallery-plinth');

  const bleedPage = {
    ...detailPage,
    template: 'full-bleed-edge',
  };
  assert.equal(resolveEffectivePostcardArchitecture(currentSpec, bleedPage), 'silent-border');

  // Cycling standard editorial spreads syncs editorialArchitecture cleanly
  let cycled = {
    pageId: 'p-solo',
    pageNumber: 3,
    template: 'optical-mat-solo',
    images: [a1],
    editorialArchitecture: 'bauhaus-grid',
    plateLabel: 'PLATE 03',
    accentHexes: ['#A89F91'],
  };
  cycled = cycleZinePageTemplate(cycled);
  const resolved = resolveEffectivePostcardArchitecture(currentSpec, cycled);
  if (cycled.template === 'detail-study') {
    assert.equal(resolved, 'gallery-plinth');
  } else if (cycled.template === 'full-bleed-edge') {
    assert.equal(resolved, 'silent-border');
  } else {
    assert.equal(resolved, cycled.editorialArchitecture);
  }
});

test('buildZineBookA5PdfHtml & buildLongScrollBookPlan preserve per-page layouts, paper colors, mounts, and edits with zero display:flex', () => {
  const assets = [
    makeAsset(101, 900, 1400, { dominantHex: '#B27C68' }),
    makeAsset(102, 1500, 1000, { dominantHex: '#4A6B78' }),
    makeAsset(103, 1000, 1000, { dominantHex: '#7A8E66' }),
    makeAsset(104, 1200, 900, { dominantHex: '#C1A16D' }),
  ];
  const book = buildZineBook({
    ipName: '典藏原版式',
    images: assets,
    seed: 19,
  });

  // Apply custom title & architecture onto the second page
  const editedPages = book.pages.map((pg, idx) =>
    idx === 1
      ? applyZinePageEdits(pg, {
          editorialArchitecture: 'bauhaus-grid',
          promoteToEditorialSpread: true,
          textOverrides: { title: '保留后的自定义标题' },
        })
      : pg,
  );

  const warmTheme = {
    id: 'warm',
    bg: '#F4F1EA',
    cardBg: '#ECE7DC',
    inkPrimary: '#171614',
    inkSecondary: '#5D5A54',
    inkMuted: '#8D8981',
    hairline: 'rgba(23, 22, 20, 0.11)',
    isDark: false,
  };
  const obsidianTheme = {
    id: 'obsidian',
    bg: '#111214',
    cardBg: '#191A1E',
    inkPrimary: '#F4F4F2',
    inkSecondary: 'rgba(244, 244, 242, 0.68)',
    inkMuted: 'rgba(244, 244, 242, 0.44)',
    hairline: 'rgba(255, 255, 255, 0.12)',
    isDark: true,
  };

  const dataUriByImageId = Object.fromEntries(
    assets.map((a) => [String(a.id), `data:image/jpeg;base64,FAKE_${a.id}`]),
  );

  const html = buildZineBookA5PdfHtml({
    title: '典藏原版式',
    dedication: '献给每一页纸张',
    isGlobalScope: false,
    volumeIndex: 0,
    volumeImageCount: assets.length,
    dateRangeLabel: '2026.12',
    bookPaletteHexes: book.bookPaletteHexes,
    pages: editedPages.map((page, idx) => ({
      page,
      theme: idx % 2 === 1 ? obsidianTheme : warmTheme,
    })),
    dataUriByImageId,
    craftConfig: {
      paperTexture: 'cotton-fiber',
      frameMount: 'passe-partout',
      finishCraft: 'gold-foil',
      ambientLight: 'none',
      vellumInterleaf: false,
      bookGutter: false,
    },
  });

  assert.equal(html.includes('size: 148mm 210mm;'), true);
  assert.equal(html.includes('display: flex'), false, 'A5 book PDF HTML must never use display: flex');
  assert.equal(html.includes('background-color:#F4F1EA;'), true, 'Must preserve warm paper page');
  assert.equal(html.includes('background-color:#111214;'), true, 'Must preserve per-page obsidian paper');
  assert.equal(html.includes('保留后的自定义标题'), true, 'Must render kept user text overrides');
  assert.equal(html.includes('END OF EDITION'), true, 'Must include colophon-end page');
  assert.equal(html.includes('data:image/jpeg;base64,FAKE_101'), true);

  // Verify Long-Scroll book plan OOM guard for 15 pages
  const fakeManyPages = Array.from({ length: 15 }, (_, idx) => ({
    ...editedPages[0],
    pageId: `pg-${idx}`,
    pageNumber: idx + 1,
  }));
  const scrollPlan = buildLongScrollBookPlan(fakeManyPages);
  assert.equal(scrollPlan.pages.length, ZINE_LONG_SCROLL_MAX_PAGES);
  assert.equal(scrollPlan.truncatedPageCount, 3);
  assert.equal(scrollPlan.canvasWidth, 800, '10-12 page long scroll must use 800px width for Android Bitmap safety');
  assert.ok(scrollPlan.totalHeight < 14000, 'Long scroll height must stay under Android 14,000px safety ceiling');
});

test('A5 book PDF resolution budget, 54-plate cap, EXIF dimensions, contact-sheet overrides, and mix colophon work cleanly', () => {
  assert.equal(ZINE_BOOK_A5_PDF_MAX_PLATES, 54);

  const legacySmall = resolvePdfImageCompressionBudget(5);
  const highSmall = resolveBookPdfImageCompressionBudget(5, 'high');
  const highMed = resolveBookPdfImageCompressionBudget(16, 'high');
  const highLarge = resolveBookPdfImageCompressionBudget(40, 'high');
  const balLarge = resolveBookPdfImageCompressionBudget(40, 'balanced');

  assert.ok(highSmall.maxEdgePx >= 1600 && highSmall.maxEdgePx > legacySmall.maxEdgePx * 2);
  assert.ok(highSmall.quality >= 0.88 && highSmall.quality > legacySmall.quality);
  assert.ok(highSmall.maxEdgePx > highMed.maxEdgePx && highMed.maxEdgePx > highLarge.maxEdgePx);
  assert.ok(highLarge.maxEdgePx > balLarge.maxEdgePx);

  const imgs = [1, 2, 3, 4].map((id) => makeAsset(id, 4000, 2000));
  const dataUriByImageId = Object.fromEntries(
    imgs.map((a) => [String(a.id), `data:image/jpeg;base64,HD_${a.id}`]),
  );
  const warmTheme = {
    id: 'warm',
    bg: '#F4F1EA',
    cardBg: '#ECE7DC',
    inkPrimary: '#171614',
    inkSecondary: '#5D5A54',
    inkMuted: '#8D8981',
    hairline: 'rgba(23, 22, 20, 0.11)',
    isDark: false,
  };
  const html = buildZineBookA5PdfHtml({
    title: '高清测试',
    isGlobalScope: false,
    editionMode: 'mix',
    volumeIndex: 0,
    volumeImageCount: 4,
    dateRangeLabel: '2026.12',
    bookPaletteHexes: ['#A89F91'],
    pages: [
      {
        theme: warmTheme,
        page: {
          pageId: 'cs-1',
          pageNumber: 1,
          template: 'contact-sheet',
          images: imgs,
          plateLabel: 'PLATE 01',
          accentHexes: ['#A89F91'],
          textOverrides: { title: '精选胶片', plateLabel: 'CS.01', subtitle: '4 张合集' },
        },
      },
      {
        theme: warmTheme,
        page: {
          pageId: 'end-1',
          pageNumber: 2,
          template: 'colophon-end',
          images: [],
          plateLabel: 'COLOPHON',
          accentHexes: ['#A89F91'],
        },
      },
    ],
    dataUriByImageId,
    imageDimensionsById: {
      '1': { width: 900, height: 1800 },
    },
  });

  assert.equal(html.includes('height: 209.2mm;'), true, 'Must stay strictly within 420x596pt A5 frame to avoid blank spillover pages');
  assert.equal(html.includes('CS.01 · 精选胶片'), true, 'Contact sheet must render overridden plateLabel + title');
  assert.equal(html.includes('4 张合集'), true, 'Contact sheet must render overridden subtitle');
  assert.equal(html.includes('混编特辑'), true, 'Colophon-end must render mix mode label');
  assert.equal(html.includes('object-fit:contain'), false, 'Contain image slots should avoid clip/object-fit rasterization wrapper');
  assert.equal(html.includes("'Noto Sans CJK SC'"), true, 'CJK titles must match in-app sans-serif typography instead of Songti serif');

  const exportModalSrc = readFile('src/components/gallery/ZineEditionExportModal.tsx');
  assert.equal(exportModalSrc.includes('saveExportedDocumentToLocalSaf'), true);
  assert.equal(exportModalSrc.includes('保存到本地'), true);
  assert.equal(exportModalSrc.includes('分享 PDF'), true);
  assert.equal(exportModalSrc.includes('ZINE_BOOK_A5_PDF_MAX_PLATES'), true);
  assert.equal(exportModalSrc.includes('grantedDirectoryUri'), true, 'SAF directory permission must be requested before heavy PDF encoding');
  assert.equal(exportModalSrc.includes('<FlatList'), true, 'PDF thumbnail strip must be virtualized for large 54-image books');
  assert.equal(exportModalSrc.includes("destination === 'save' || !exportSucceeded"), true);
  assert.equal(exportModalSrc.includes("else if (space === 'personal')"), true);

  const exporterSrc = readFile('src/utils/zineEditionExporter.ts');
  assert.equal(exporterSrc.includes('isRenderError'), true, 'Missing-image decode errors must fail fast without retrying balanced tier');
  assert.equal(exporterSrc.includes('cleanupTempBatch(tierTempUris)'), true, 'High-tier scratch JPEGs must be deleted before balanced retry');
  assert.equal(exporterSrc.includes('fileSizeBytes'), true, 'Must return exact PDF size for completion toast feedback');
});

test('UI wiring & code-review regression guardrails: exit dialog, darkroom picker, privacy curtain, and state-race safety', () => {
  const postcardModalSrc = readFile('src/components/gallery/ZinePostcardExportModal.tsx');
  assert.equal(postcardModalSrc.includes('保留本次编辑？'), true);
  assert.equal(postcardModalSrc.includes('保留编辑'), true);
  assert.equal(postcardModalSrc.includes('放弃更改'), true);
  assert.equal(postcardModalSrc.includes('onApplyPageEdits'), true);
  assert.equal(
    postcardModalSrc.includes('colorByStyle[activeColorKey] !== undefined'),
    true,
    'Switching to a dark-default craft border without tapping a paper swatch must not trigger a false paper-edit prompt',
  );

  const editorSheetSrc = readFile('src/components/gallery/ZinePostcardEditorSheet.tsx');
  assert.equal(editorSheetSrc.includes('ZineEditorAssetPickerPanel'), true);
  assert.equal(editorSheetSrc.includes('补位'), true);
  assert.equal(
    editorSheetSrc.includes('<PersonalStealthCurtain space={space} />'),
    true,
    'Editor sheet modal must mount PersonalStealthCurtain for personal-space background veiling',
  );
  assert.equal(
    editorSheetSrc.includes('pendingResetSyncRef'),
    true,
    'Reset-all must wait for updated default props before re-syncing text fields',
  );

  const pickerSrc = readFile('src/components/gallery/ZineEditorAssetPickerPanel.tsx');
  assert.equal(
    pickerSrc.includes('<FlatList'),
    false,
    'Inline asset picker inside vertical ScrollView must not nest a vertical FlatList',
  );

  const readerSrc = readFile('src/components/gallery/ZineMonographReaderModal.tsx');
  assert.equal(readerSrc.includes('handleApplyPostcardPageEdits'), true);
  assert.equal(readerSrc.includes('pagePaperOverrides'), true);
  assert.equal(readerSrc.includes('resolvedPageThemes'), true);
  assert.equal(
    readerSrc.includes('clearAllPagePaperOverrides'),
    true,
    'Outer paper bar must clear all page overrides so outer paper dots remain responsive even after applyPaperToAllPages',
  );

  const dbSrc = readFile('src/database/db.ts');
  assert.equal(
    dbSrc.includes('v86-zine-edits-20261227'),
    true,
    'SCHEMA_VERIFIED_FINGERPRINT must be bumped so existing V86 devices execute ensureZineEditionsSchema to add pageEditsJson',
  );
  const repoSrc = readFile('src/database/repositories/zineEditionRepository.ts');
  assert.equal(
    repoSrc.includes('ensurePageEditsColumn'),
    true,
    'zineEditionRepository must self-heal missing pageEditsJson column before querying',
  );
});
