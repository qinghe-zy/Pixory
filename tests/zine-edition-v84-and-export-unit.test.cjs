const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  MAX_SAVED_ZINE_EDITIONS_PER_SCOPE,
  parseEditionAssetIdsJson,
  reconcileEditionAssetIds,
  sanitizeEditionAssetIds,
} = loadTsModule('src/database/repositories/zineEditionRepository.ts');

const {
  buildLongScrollProofPlan,
  buildZineA5PdfHtml,
  clampZinePlateAspect,
  classifyA5PlateTemplate,
  resolvePdfImageCompressionBudget,
  runWithBoundedConcurrency,
  ZINE_LONG_SCROLL_MAX_PAGES,
  ZINE_SAFE_MAX_ASPECT,
  ZINE_SAFE_MIN_ASPECT,
} = loadTsModule('src/utils/zineEditionExporter.ts');

const rootDir = path.resolve(__dirname, '..');
const readFile = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

test('WP7 SQLite V84 migration, self-healing helper, and space migration hooks are registered', () => {
  const schemaSrc = readFile('src/database/schema.ts');
  assert.match(schemaSrc, /export const DATABASE_VERSION = 84;/);
  assert.match(schemaSrc, /export const MIGRATION_STATEMENTS_V84/);
  assert.match(schemaSrc, /CREATE TABLE IF NOT EXISTS zine_editions/);
  assert.match(schemaSrc, /idx_zine_editions_scope/);

  const dbSrc = readFile('src/database/db.ts');
  assert.match(dbSrc, /MIGRATION_STATEMENTS_V84/);
  assert.match(dbSrc, /currentVersion < 84/);
  assert.match(dbSrc, /await ensureZineEditionsSchema\(database\)/);

  const spaceMigSrc = readFile('src/services/spaceMigrationService.ts');
  assert.match(spaceMigSrc, /zineEditionRepository\.listByScope/);
  assert.match(spaceMigSrc, /zineEditionRepository\.cloneEditionsForMigratedIp/);

  const backupSrc = readFile('src/services/backupService.ts');
  assert.match(backupSrc, /zineEditionRepository\.listAll/);
  assert.match(backupSrc, /exportData\?\.zineEditions/);
});

test('WP7 saved editions enforce 100-edition cap constant and reconcile soft-deleted assets safely', () => {
  assert.equal(MAX_SAVED_ZINE_EDITIONS_PER_SCOPE, 100);
  assert.deepEqual(sanitizeEditionAssetIds([3, 1, 3, -2, 0, NaN, 2.9]), [3, 1, 2]);
  assert.deepEqual(parseEditionAssetIdsJson('[10, 20, 10]'), [10, 20]);
  assert.deepEqual(parseEditionAssetIdsJson('corrupt-json'), []);

  const partial = reconcileEditionAssetIds([1, 2, 3], new Set([2, 3, 9]));
  assert.deepEqual(partial, { liveIds: [2, 3], removedCount: 1, isEmpty: false });

  const emptied = reconcileEditionAssetIds([1, 2], new Set([99]));
  assert.deepEqual(emptied, { liveIds: [], removedCount: 2, isEmpty: true });
});

test('WP7 A5 PDF 3-template classifier, extreme aspect clamping, Long-Scroll 12-plate cap, and All-IP dividers', () => {
  assert.equal(classifyA5PlateTemplate(1000, 1600), 'portrait-plate');
  assert.equal(classifyA5PlateTemplate(1920, 1080), 'landscape-plate');
  assert.equal(classifyA5PlateTemplate(1000, 1000), 'square-plate');

  assert.equal(clampZinePlateAspect(100, 600), ZINE_SAFE_MIN_ASPECT);
  assert.equal(clampZinePlateAspect(2100, 400), ZINE_SAFE_MAX_ASPECT);

  const manyPlates = Array.from({ length: 18 }, (_, i) => ({
    id: i + 1,
    ipId: i < 6 ? 1 : 2,
    ipName: i < 6 ? 'IP Alpha' : 'IP Beta',
    uri: `file:///tmp/img_${i}.jpg`,
    width: i % 2 === 0 ? 900 : 1600,
    height: i % 2 === 0 ? 1200 : 900,
  }));
  const scrollPlan = buildLongScrollProofPlan(manyPlates, { canvasWidth: 840, isGlobalScope: true });
  assert.equal(scrollPlan.slots.length, ZINE_LONG_SCROLL_MAX_PAGES);
  assert.equal(scrollPlan.truncatedCount, 6);
  assert.equal(scrollPlan.slots[0].ipDividerTitle, 'IP Alpha');
  assert.equal(scrollPlan.slots[6].ipDividerTitle, 'IP Beta');

  const html = buildZineA5PdfHtml({
    title: '全库典藏 <测试>',
    dedication: '献给记忆与色彩',
    isGlobalScope: true,
    paperHex: '#F4EFE6',
    inkPrimary: '#24201B',
    inkSecondary: '#6F685E',
    hairline: 'rgba(36,32,27,0.12)',
    swatches: ['#A1B2C3', '#D4C5B2'],
    plates: [
      { id: 1, ipId: 10, ipName: '角色甲', uri: 'file:///1.jpg', dataUri: 'data:image/jpeg;base64,AAA', width: 900, height: 1400 },
      { id: 2, ipId: 20, ipName: '角色乙', uri: 'file:///2.jpg', dataUri: 'data:image/jpeg;base64,BBB', width: 1600, height: 900 },
    ],
  });
  assert.equal(html.includes('size: 148mm 210mm;'), true);
  assert.equal(html.includes('display: flex;'), false, 'Android PrintDocumentAdapter HTML must avoid display:flex to prevent blank pages');
  assert.equal(html.includes('stage-table'), true, 'A5 PDF plates must use deterministic table cells + explicit mm sizes');
  assert.match(html, /style="width:\d+(\.\d+)?mm;height:\d+(\.\d+)?mm;"/, 'PDF images must carry explicit mm dimensions for Blink first-pass layout');
  assert.equal(html.includes('全库典藏 &lt;测试&gt;'), true, 'HTML title must be escaped');
  assert.equal(html.includes('CHAPTER · 01'), true);
  assert.equal(html.includes('CHAPTER · 02'), true);
  assert.equal(html.includes('portrait-plate'), true);
  assert.equal(html.includes('landscape-plate'), true);

  const smallBudget = resolvePdfImageCompressionBudget(5);
  const medBudget = resolvePdfImageCompressionBudget(12);
  const largeBudget = resolvePdfImageCompressionBudget(32);
  assert.ok(smallBudget.maxEdgePx > medBudget.maxEdgePx && medBudget.maxEdgePx > largeBudget.maxEdgePx);
  assert.ok(largeBudget.maxEdgePx <= 420, 'large multi-plate PDF must stay compact for Android WebView IPC');

  const utilSrc = readFile('src/utils/zineEditionExporter.ts');
  assert.equal(utilSrc.includes('width: 420'), true, 'expo-print Android PrintAttributes must specify A5 width=420pt');
  assert.equal(utilSrc.includes('height: 595'), true, 'expo-print Android PrintAttributes must specify A5 height=595pt');

  const rendererSrc = readFile('src/components/gallery/ZinePageRenderer.tsx');
  assert.equal(rendererSrc.includes('book.volumeCount > 1 && onNextVolume'), false, 'colophon-end next edition button must stay available on single-volume and saved editions');
  assert.equal(rendererSrc.includes('onOpenDirectory'), true, 'colophon-end must expose direct directory entry');
});

test('WP7 bounded concurrency helper & UI reading/management isolation + cleanup guardrails', async () => {
  let active = 0;
  let maxObserved = 0;
  const out = await runWithBoundedConcurrency([1, 2, 3, 4, 5], 2, async (n) => {
    active += 1;
    maxObserved = Math.max(maxObserved, active);
    await new Promise((r) => setTimeout(r, 8));
    active -= 1;
    return n * 2;
  });
  assert.deepEqual(out, [2, 4, 6, 8, 10]);
  assert.ok(maxObserved <= 2);

  const dirSrc = readFile('src/components/gallery/ZineEditionDirectorySheet.tsx');
  assert.equal(dirSrc.includes('isManageMode'), true);
  assert.equal(dirSrc.includes('删除画册版本'), true);
  assert.equal(dirSrc.includes('重编当前图'), true);

  const expSrc = readFile('src/components/gallery/ZineEditionExportModal.tsx');
  assert.equal(expSrc.includes('隐私空间导出确认'), true);
  assert.equal(expSrc.includes('finally'), true);
  assert.equal(expSrc.includes('isCapturingLongScroll ?'), true, 'High-res long-scroll capture host must mount on-demand');
  assert.equal(expSrc.includes("!exportSucceeded || space === 'personal'"), true, 'Normal PDF must stay readable by receiving Android share app');

  const homeSrc = readFile('src/screens/HomeLibraryScreen.tsx');
  assert.equal(homeSrc.includes("if (space === 'personal')"), true, 'Personal space inbox dismiss must stay in memory only');

  const ipDetailSrc = readFile('src/screens/IpDetailScreen.tsx');
  assert.equal(ipDetailSrc.includes('IP_HERO_CONTENT_STAGGER_MS'), true, 'WP5 95ms staggered title entrance must be wired');

  const utilSrc = readFile('src/utils/zineEditionExporter.ts');
  assert.equal(utilSrc.includes('finally'), true);

  // Round-2 forensic regression guards
  assert.equal(expSrc.includes('handleLongScrollImageSettled'), true);
  const moodSrc = readFile('src/components/gallery/TabletopMoodboardExportModal.tsx');
  assert.equal(moodSrc.includes('handleOffscreenImageSettled'), true);
  const organizeSrc = readFile('src/screens/QuickOrganizeScreen.tsx');
  assert.equal(organizeSrc.includes('effectiveUpwardLastAction'), true);
  const contactSrc = readFile('src/components/gallery/ContactSheetLoupeModal.tsx');
  assert.equal(contactSrc.includes('CONTACT_SHEET_LOUPE_MOVE_DEADZONE_DP'), true);
  const hostSrc = readFile('src/components/gallery/HomeGlobalExhibitionHost.tsx');
  assert.equal(hostSrc.includes('countGlobalStaticImages(db, globalFilter)'), true);
});

test('WP7 buildZineBook inserts real archival per-IP chapter-opener dividers in All-IP Global Zine mode', () => {
  const { buildZineBook } = loadTsModule('src/utils/zineLayoutEngine.ts');
  const multiIpAssets = [
    { id: 1, ipId: 101, ipName: '初夏画集', originalFileUri: 'file:///1.jpg', width: 900, height: 1400, createdAt: '2026-12-01T00:00:00.000Z' },
    { id: 2, ipId: 101, ipName: '初夏画集', originalFileUri: 'file:///2.jpg', width: 900, height: 1300, createdAt: '2026-12-02T00:00:00.000Z' },
    { id: 3, ipId: 101, ipName: '初夏画集', originalFileUri: 'file:///3.jpg', width: 1400, height: 900, createdAt: '2026-12-03T00:00:00.000Z' },
    { id: 4, ipId: 202, ipName: '冬夜草稿', originalFileUri: 'file:///4.jpg', width: 1000, height: 1000, createdAt: '2026-12-04T00:00:00.000Z' },
    { id: 5, ipId: 202, ipName: '冬夜草稿', originalFileUri: 'file:///5.jpg', width: 900, height: 1500, createdAt: '2026-12-05T00:00:00.000Z' },
    { id: 6, ipId: 202, ipName: '冬夜草稿', originalFileUri: 'file:///6.jpg', width: 1600, height: 900, createdAt: '2026-12-06T00:00:00.000Z' },
  ];
  const book = buildZineBook({
    ipName: '全库典藏画册',
    images: multiIpAssets,
    seed: 42,
    isGlobalAllIp: true,
  });
  const chapterPages = book.pages.filter((p) => p.template === 'chapter-opener');
  assert.ok(chapterPages.length >= 2, 'Global multi-IP Zine should insert per-IP chapter-opener divider pages');
  const chapterTitles = chapterPages.map((p) => p.composition?.chapterMeta?.title);
  assert.equal(chapterTitles.includes('初夏画集') || chapterTitles.includes('冬夜草稿'), true);
});
