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
} = loadTsModule('src/utils/zineLayoutEngine.ts');

const {
  buildBookPageUsageByImageId,
  deleteZinePage,
  insertZinePageAfter,
  moveZinePage,
  promoteZinePageImageAsCover,
} = loadTsModule('src/utils/zineBookOps.ts');

const {
  buildLongScrollSegmentPlans,
  buildZineBookA5PdfHtml,
  estimateBookPdfSizeBytes,
  resolveBookPdfImageCompressionBudget,
} = loadTsModule('src/utils/zineEditionExporter.ts');

const { MAX_SAVED_ZINE_EDITIONS_PER_SCOPE } = loadTsModule(
  'src/database/repositories/zineEditionRepository.ts',
);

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

test('zineBookOps preserves colophon-end, minimum content page, pageNumber renumbering, and usage map', () => {
  const assets = [1, 2, 3, 4].map((id) => makeAsset(id, 1000, 1400));
  const book = buildZineBook({ ipName: '编排测试', images: assets, seed: 11 });
  assert.ok(book.pages.length >= 3);
  const lastIdx = book.pages.length - 1;
  assert.equal(book.pages[lastIdx].template, 'colophon-end');

  // Cannot move colophon-end or pinned cover at index 0
  assert.equal(moveZinePage(book, lastIdx, 0), book);
  assert.equal(moveZinePage(book, 0, 1), book);

  // Move page 1 to index 2 (cannot move into pinned cover index 0) and keep colophon-end last
  assert.equal(moveZinePage(book, 1, 0), book);
  const moved = moveZinePage(book, 1, 2);
  assert.equal(moved.pages[0].pageId, book.pages[0].pageId);
  assert.equal(moved.pages[moved.pages.length - 1].template, 'colophon-end');
  assert.equal(moved.pages[2].pageId, book.pages[1].pageId);
  assert.deepEqual(
    moved.pages.map((p) => p.pageNumber),
    moved.pages.map((_, idx) => idx + 1),
  );

  // Insert new page after index 0 (even when targeting colophon-end it inserts before colophon-end)
  const extra = makeAsset(99, 1200, 900);
  const inserted = insertZinePageAfter(moved, moved.pages.length - 1, extra, 12345);
  assert.equal(inserted.book.pages.length, moved.pages.length + 1);
  assert.equal(inserted.book.pages[inserted.book.pages.length - 1].template, 'colophon-end');
  assert.equal(inserted.book.pages[inserted.insertedIndex].images[0].id, 99);

  // Promote image from inserted page as cover
  const coverPromoted = promoteZinePageImageAsCover(inserted.book, inserted.insertedIndex);
  assert.equal(coverPromoted.pages[0].images[0].id, 99);

  // Ordered manifest snapshot preserves reorders, inserts, promoted cover, and colophon-end paper
  const colophonPageId = coverPromoted.pages[coverPromoted.pages.length - 1].pageId;
  const manifestSnaps = buildSavedPageEditSnapshots(coverPromoted, { [colophonPageId]: 'obsidian' });
  const assetLookup = new Map([...assets, extra].map((a) => [a.id, a]));
  const rebuilt = applySavedPageEditsToBook(book, manifestSnaps, assetLookup);
  assert.equal(rebuilt.book.pages.length, coverPromoted.pages.length);
  assert.equal(rebuilt.book.pages[0].images[0].id, 99);
  assert.equal(rebuilt.book.pages[inserted.insertedIndex].images[0].id, 99);
  assert.equal(rebuilt.pagePaperOverrides[colophonPageId], 'obsidian');

  // Editing cover style must NOT demote cover template to optical-mat-solo
  const coverStyled = applyZinePageEdits(coverPromoted.pages[0], {
    editorialArchitecture: 'gallery-magazine',
    promoteToEditorialSpread: true,
  });
  assert.equal(
    coverStyled.template === 'colophon-cover' || coverStyled.template === 'cover-centered',
    true,
    'Cover template must be preserved when keeping style edits',
  );

  // Usage map records duplicate image 99 on both cover (P.01) and inserted page
  const usage = buildBookPageUsageByImageId(coverPromoted.pages);
  const p99 = usage.get(99);
  assert.ok(Array.isArray(p99) && p99.length === 2 && p99[0] === 1);

  // Deleting down to 1 image page refuses deleting the last image page
  let slim = coverPromoted;
  while (slim.pages.filter((p) => p.template !== 'colophon-end' && p.images.length > 0).length > 1) {
    slim = deleteZinePage(slim, 1);
  }
  const beforeLastDelete = slim.pages.length;
  const refused = deleteZinePage(slim, 0);
  assert.equal(refused.pages.length, beforeLastDelete);
});

test('craftBorderId roundtrips through applyZinePageEdits, saved snapshots, and renders inline SVG in PDF', () => {
  const assets = [makeAsset(1), makeAsset(2)];
  const book = buildZineBook({ ipName: '边框下沉', images: assets, seed: 5 });
  const target = book.pages[0];

  const bordered = applyZinePageEdits(target, { craftBorderId: 'postage-stamp' });
  assert.equal(bordered.craftBorderId, 'postage-stamp');

  const mutated = {
    ...book,
    pages: book.pages.map((p, i) => (i === 0 ? bordered : p)),
  };
  const snaps = buildSavedPageEditSnapshots(mutated, {});
  const restored = applySavedPageEditsToBook(
    book,
    snaps,
    new Map(assets.map((a) => [a.id, a])),
  );
  assert.equal(restored.book.pages[0].craftBorderId, 'postage-stamp');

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
    title: '边框下沉',
    isGlobalScope: false,
    volumeIndex: 0,
    volumeImageCount: 2,
    dateRangeLabel: '2026.12',
    bookPaletteHexes: ['#A89F91'],
    pages: restored.book.pages.map((page) => ({ page, theme: warmTheme })),
    dataUriByImageId: {
      '1': 'data:image/jpeg;base64,A',
      '2': 'data:image/jpeg;base64,B',
    },
    pageSpreadMode: 'a4-spread',
    showFooterMeta: false,
    showSwatches: false,
  });

  assert.equal(html.includes('<svg xmlns="http://www.w3.org/2000/svg"'), true, 'Sunk craft border must emit inline SVG in PDF');
  assert.equal(html.includes('size: 296mm 210mm;'), true, 'A4 spread mode must emit 296x210mm sheet size');
  assert.equal(html.includes('data-spread="solo"'), true, 'Cover and colophon-end stay solo-centered in A4 spread');
  assert.equal(html.includes('display: flex'), false);

  // Odd inner pages in A4 spread must keep colophon-end solo, truncated contact-sheet (2 imgs) must render, and src URIs must escape quotes
  const oddPages = [
    { ...restored.book.pages[0], pageId: 'cov', pageNumber: 1, template: 'cover-centered', images: [assets[0]] },
    { pageId: 'p2', pageNumber: 2, template: 'optical-mat-solo', images: [assets[0]], plateLabel: 'PLATE 01', accentHexes: ['#A89F91'] },
    { pageId: 'p3', pageNumber: 3, template: 'optical-mat-solo', images: [assets[1]], plateLabel: 'PLATE 02', accentHexes: ['#A89F91'] },
    { pageId: 'p4', pageNumber: 4, template: 'contact-sheet', images: [assets[0], assets[1]], plateLabel: 'PLATE 03', accentHexes: ['#A89F91'] },
    { pageId: 'end', pageNumber: 5, template: 'colophon-end', images: [], plateLabel: 'END', accentHexes: ['#A89F91'] },
  ];
  const oddHtml = buildZineBookA5PdfHtml({
    title: '奇页验证',
    isGlobalScope: false,
    volumeIndex: 0,
    volumeImageCount: 2,
    dateRangeLabel: '2026.12',
    bookPaletteHexes: ['#A89F91'],
    pages: oddPages.map((page) => ({ page, theme: warmTheme })),
    dataUriByImageId: {
      '1': 'file:///tmp/a"b.jpg',
      '2': 'data:image/jpeg;base64,B',
    },
    pageSpreadMode: 'a4-spread',
  });
  assert.equal(oddHtml.includes('a&quot;b.jpg'), true, 'Image src URIs must be HTML-escaped');
  assert.equal(oddHtml.includes('02 FRAMES'), true, 'Truncated 1-3 image contact-sheet must still render');
  const soloMatches = oddHtml.match(/data-spread="solo"/g) || [];
  assert.equal(soloMatches.length, 3, 'Cover + orphan 3rd inner page + colophon-end must each be solo');
});

test('dual-tier budgets, PDF size estimate, and segmented Long-Scroll plans (>12 pages)', () => {
  const high = resolveBookPdfImageCompressionBudget(20, 'high');
  const share = resolveBookPdfImageCompressionBudget(20, 'share');
  const balanced = resolveBookPdfImageCompressionBudget(20, 'balanced');
  assert.ok(high.maxEdgePx > balanced.maxEdgePx && balanced.maxEdgePx >= share.maxEdgePx);
  assert.ok(estimateBookPdfSizeBytes(20, 'high') > estimateBookPdfSizeBytes(20, 'share'));
  assert.equal(estimateBookPdfSizeBytes(0, 'high'), 0);
  assert.equal(estimateBookPdfSizeBytes(Number.NaN, 'high'), 0);

  const pages = Array.from({ length: 26 }, (_, idx) => ({
    pageId: `p-${idx}`,
    pageNumber: idx + 1,
    template: 'optical-mat-solo',
    images: [makeAsset(idx + 1)],
    plateLabel: `PLATE ${idx + 1}`,
    accentHexes: ['#A89F91'],
  }));
  const segs = buildLongScrollSegmentPlans(pages, 12);
  assert.equal(segs.length, 3);
  assert.equal(segs[0].label, '01–12');
  assert.equal(segs[1].label, '13–24');
  assert.equal(segs[2].label, '25–26');
  const segsNaN = buildLongScrollSegmentPlans(pages, Number.NaN);
  assert.equal(segsNaN.length, 3, 'NaN segmentSize must fall back cleanly to 12');

  for (const seg of segs) {
    assert.ok(seg.plan.totalHeight < 14000, `Segment ${seg.label} must stay below Android Bitmap limit`);
  }
});

test('capacity 100, non-intrusive picker P.XX badges, SQLite pagination, native readiness, and unsaved exit guard wiring', () => {
  assert.equal(MAX_SAVED_ZINE_EDITIONS_PER_SCOPE, 100);

  const pickerSrc = readFile('src/components/gallery/ZineEditorAssetPickerPanel.tsx');
  assert.equal(pickerSrc.includes('usedElsewhereBadge'), true);
  assert.equal(pickerSrc.includes('hasMoreFromDb'), true);
  assert.equal(pickerSrc.includes('PICKER_SQLITE_PAGE_SIZE = 60'), true);
  assert.equal(pickerSrc.includes('MAX_PICKER_IMAGES'), false, 'Hard 120-image picker cap must be removed');

  const prefsSrc = readFile('src/services/mediaExperiencePreferences.ts');
  assert.equal(prefsSrc.includes('lastPdfSafDirectoryUri'), true);
  assert.equal(prefsSrc.includes('lastPdfSafDirectoryUri: null'), true, 'Personal space must never retain SAF URI');

  const readerSrc = readFile('src/components/gallery/ZineMonographReaderModal.tsx');
  assert.equal(readerSrc.includes('hasUnsavedBookEdits'), true);
  assert.equal(readerSrc.includes('尚未珍藏当前编辑'), true);
  assert.equal(readerSrc.includes('ZineBookOrderSheet'), true);
  assert.equal(readerSrc.includes('totalEligibleImageCount'), true);
  assert.equal(readerSrc.includes('ZINE_FETCH_PAGE_SIZE = 100'), true, 'Fetch page size must match findFilteredPage max limit (100) to avoid early break at 100 images');
  assert.equal(readerSrc.includes('MAX_ZINE_FETCH_PAGES = 50'), true, 'Initial fast pool must cover 50 * 100 = 5,000 images');
  assert.equal(readerSrc.includes('offset: sliceStart'), true, 'Volumes beyond 5,000 must lazy-load by SQLite offset');

  const exportModalSrc = readFile('src/components/gallery/ZinePostcardExportModal.tsx');
  assert.equal(exportModalSrc.includes('pendingBorderChoice'), true, 'Border edits must use unified pendingBorderChoice state');
  assert.equal(exportModalSrc.includes('pendingPersonalSaveConfirm'), true, 'Personal postcard save must confirm before exporting');
  assert.equal(exportModalSrc.includes('!parsed.jobId || parsed.jobId !== activeJobIdRef.current'), true, 'WebView message must require matching jobId');

  const dirSrc = readFile('src/components/gallery/ZineEditionDirectorySheet.tsx');
  assert.equal(dirSrc.includes('<PersonalStealthCurtain'), true, 'Directory sheet must mount PersonalStealthCurtain');
  const craftSrc = readFile('src/components/gallery/ZineCraftStudioSheet.tsx');
  assert.equal(craftSrc.includes('<PersonalStealthCurtain'), true, 'Craft studio sheet must mount PersonalStealthCurtain');

  const exportDocSrc = readFile('src/services/export/exportDocumentService.ts');
  assert.equal(exportDocSrc.includes('copyFileToSafWithProgress'), true, 'Android SAF save must prefer native streaming copy');
  assert.equal(exportDocSrc.includes('MAX_SAF_BASE64_FALLBACK_BYTES'), true, 'Base64 fallback must enforce OOM cap');

  const ktSrc = readFile('android/app/src/main/java/com/pixory/app/media/PixoryMediaModule.kt');
  assert.equal(ktSrc.includes('fun openPdfUri'), true);
  assert.equal(ktSrc.includes('fun renderLocalHtmlFileToPdf'), true);
  assert.equal(ktSrc.includes('settings.javaScriptEnabled = false'), true);
  assert.equal(ktSrc.includes('settings.blockNetworkLoads = true'), true);
  assert.equal(ktSrc.includes('settings.allowUniversalAccessFromFileURLs = false'), true);
  assert.equal(ktSrc.includes('isInsideAppStorage'), true);
  assert.equal(ktSrc.includes('onRenderProcessGone'), true);
  assert.equal(ktSrc.includes('onLayoutCancelled'), true);
  assert.equal(ktSrc.includes('onWriteCancelled'), true);
  assert.equal(ktSrc.includes('PIXORY_PDF_TIMEOUT'), true);

  const manifestSrc = readFile('android/app/src/main/AndroidManifest.xml');
  assert.equal(manifestSrc.includes('application/pdf'), true, 'AndroidManifest queries must declare application/pdf');
});
