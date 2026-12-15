const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  ZINE_ALL_PAPER_FINISHES,
  ZINE_OUTER_BAR_PAPER_FINISHES,
  DEFAULT_ZINE_CHROMATIC_POOL,
  EMPTY_POOL_FALLBACK_FINISH,
  normalizeZinePaperSelection,
  normalizeZineChromaticPool,
  applyChromaticPoolToggle,
  resolveChromaticEntryPool,
  assignZineBookPagePapers,
  scorePaperMoodHarmony,
} = loadTsModule('src/utils/zinePaperChromatic.ts');

const rootDir = path.resolve(__dirname, '..');

test('default selection is chromatic with [warm, cool, obsidian] and outer bar shows only 3 solid dots', () => {
  assert.equal(normalizeZinePaperSelection(undefined), 'chromatic');
  assert.equal(normalizeZinePaperSelection('invalid-value'), 'chromatic');
  assert.equal(normalizeZinePaperSelection('warm'), 'warm');

  assert.deepEqual(DEFAULT_ZINE_CHROMATIC_POOL, ['warm', 'cool', 'obsidian']);
  assert.deepEqual(normalizeZineChromaticPool(undefined), ['warm', 'cool', 'obsidian']);
  assert.deepEqual(ZINE_OUTER_BAR_PAPER_FINISHES, ['warm', 'cool', 'obsidian']);
  assert.equal(ZINE_ALL_PAPER_FINISHES.length, 10);
});

test('applyChromaticPoolToggle supports 1..10 selection and silently falls back to cool paper when cleared to 0', () => {
  let pool = [...DEFAULT_ZINE_CHROMATIC_POOL];

  // Add a curated finish -> stays chromatic
  let res = applyChromaticPoolToggle(pool, 'blush');
  assert.equal(res.nextSelection, 'chromatic');
  assert.equal(res.nextPool.includes('blush'), true);
  pool = res.nextPool;

  // Uncheck down to 1 item -> still chromatic (orb icon never turns single-colored!)
  pool = applyChromaticPoolToggle(pool, 'warm').nextPool;
  pool = applyChromaticPoolToggle(pool, 'cool').nextPool;
  res = applyChromaticPoolToggle(pool, 'obsidian');
  assert.deepEqual(res.nextPool, ['blush']);
  assert.equal(res.nextSelection, 'chromatic');

  // Uncheck final item -> silently falls back to EMPTY_POOL_FALLBACK_FINISH ('cool')
  res = applyChromaticPoolToggle(res.nextPool, 'blush');
  assert.deepEqual(res.nextPool, []);
  assert.equal(res.nextSelection, EMPTY_POOL_FALLBACK_FINISH);
  assert.equal(EMPTY_POOL_FALLBACK_FINISH, 'cool');

  // Re-entering chromatic orb from cleared state restores default 3-paper pool
  assert.deepEqual(resolveChromaticEntryPool(res.nextPool), ['warm', 'cool', 'obsidian']);
});

test('assignZineBookPagePapers pre-binds all pages deterministically without consecutive repeats or mid-session jumps', () => {
  const pages = Array.from({ length: 18 }, (_, i) => ({ pageId: `page-${i + 1}` }));
  const mapA = assignZineBookPagePapers(pages, ['warm', 'cool', 'obsidian'], 4242);
  const mapB = assignZineBookPagePapers(pages, ['warm', 'cool', 'obsidian'], 4242);
  assert.deepEqual(mapA, mapB);

  // Adjacent pages never share identical finish when pool has >= 2 finishes
  for (let i = 1; i < pages.length; i += 1) {
    assert.notEqual(
      mapA[pages[i].pageId],
      mapA[pages[i - 1].pageId],
      `Consecutive pages ${i - 1} and ${i} repeated paper color`,
    );
  }

  // Should cover all colors inside the pool across 18 pages
  const usedColors = new Set(Object.values(mapA));
  assert.equal(usedColors.has('warm'), true);
  assert.equal(usedColors.has('cool'), true);
  assert.equal(usedColors.has('obsidian'), true);

  // Same-pool preservation (e.g. cycling page layout template) preserves all pages untouched
  const mapPreserved = assignZineBookPagePapers(
    pages,
    ['warm', 'cool', 'obsidian'],
    4242,
    { prevMap: mapA, redistributeOthers: false },
  );
  for (const page of pages) {
    assert.equal(mapPreserved[page.pageId], mapA[page.pageId]);
  }

  // Live pool expansion (user adds blush + forest while viewing page-4):
  // MUST keep anchor page-4 locked (zero flash) while newly added colors appear across other pages
  // and maintain zero consecutive repeats around the locked anchor!
  const mapLiveAdded = assignZineBookPagePapers(
    pages,
    ['warm', 'cool', 'blush', 'forest', 'obsidian'],
    4242,
    { prevMap: mapA, redistributeOthers: true, anchorPageId: 'page-4' },
  );
  assert.equal(mapLiveAdded['page-4'], mapA['page-4']);
  const expandedColors = new Set(Object.values(mapLiveAdded));
  assert.equal(expandedColors.has('blush'), true, 'Newly added blush must appear across book');
  assert.equal(expandedColors.has('forest'), true, 'Newly added forest must appear across book');
  for (let i = 1; i < pages.length; i += 1) {
    assert.notEqual(
      mapLiveAdded[pages[i].pageId],
      mapLiveAdded[pages[i - 1].pageId],
      `Consecutive pages ${i - 1} and ${i} repeated paper color after live pool edit`,
    );
  }

  // Solo color pool deterministically assigns that finish to every page
  const mapSolo = assignZineBookPagePapers(pages, ['forest'], 4242);
  for (const page of pages) {
    assert.equal(mapSolo[page.pageId], 'forest');
  }
});

test('UI & storage policy: shimmering orb, 2-col text-free popover, unrestricted export, and 10 dark-aware themes', () => {
  const rendererSrc = fs.readFileSync(
    path.join(rootDir, 'src/components/gallery/ZinePageRenderer.tsx'),
    'utf8',
  );
  const orbSrc = fs.readFileSync(
    path.join(rootDir, 'src/components/gallery/ZineChromaticOrb.tsx'),
    'utf8',
  );
  const popoverSrc = fs.readFileSync(
    path.join(rootDir, 'src/components/gallery/ZinePaperPoolPopover.tsx'),
    'utf8',
  );
  const readerSrc = fs.readFileSync(
    path.join(rootDir, 'src/components/gallery/ZineMonographReaderModal.tsx'),
    'utf8',
  );
  const exportSrc = fs.readFileSync(
    path.join(rootDir, 'src/components/gallery/ZinePostcardExportModal.tsx'),
    'utf8',
  );
  const prefsSrc = fs.readFileSync(
    path.join(rootDir, 'src/services/mediaExperiencePreferences.ts'),
    'utf8',
  );

  // All 10 paper finishes declared with explicit `isDark` metadata
  for (const finish of ZINE_ALL_PAPER_FINISHES) {
    assert.match(rendererSrc, new RegExp(`\\b${finish}:\\s*\\{`), `Missing ZINE_PAPER_THEMES.${finish}`);
  }
  assert.match(rendererSrc, /isDark:\s*true/);
  assert.match(exportSrc, /applyPostcardPaperColor/);

  // 2-column text-free swatch popover (zero Text labels/hints inside popover)
  assert.doesNotMatch(popoverSrc, /<Text\b/);
  assert.match(popoverSrc, /ZINE_ALL_PAPER_FINISHES/);

  // Dynamic animated shimmering chromatic orb pauses when unfocused
  assert.match(orbSrc, /withRepeat/);
  assert.match(orbSrc, /cancelAnimation/);

  // Reader places chromatic orb first + ZINE_OUTER_BAR_PAPER_FINISHES, taps directly open popover, pre-binds per slot
  assert.match(readerSrc, /ZineChromaticOrb[\s\S]{0,400}ZINE_OUTER_BAR_PAPER_FINISHES/);
  assert.match(readerSrc, /onPress=\{handlePressChromaticOrb\}/);
  assert.match(readerSrc, /theme=\{slotTheme\}/);

  // Postcard export modal style list NEVER constrained by chromaticPaperPool
  assert.doesNotMatch(exportSrc, /chromaticPaperPool/);

  // Personal space isolation in mediaExperiencePreferences
  assert.match(prefsSrc, /normalizeZinePaperSelection/);
  assert.match(prefsSrc, /normalizeZineChromaticPool/);
  assert.match(prefsSrc, /space === 'personal'/);
});

test('WP4: scorePaperMoodHarmony & pageMoods soft matching favor resonant papers while preserving bag coverage and zero consecutive repeats', () => {
  const darkNocturneMood = { avgL: 0.22, avgA: -0.01, avgB: -0.04, avgC: 0.04 };
  const brightWarmMood = { avgL: 0.78, avgA: 0.03, avgB: 0.08, avgC: 0.08 };

  assert.ok(
    scorePaperMoodHarmony('obsidian', darkNocturneMood) > scorePaperMoodHarmony('warm', darkNocturneMood),
    'Dark nocturne spread should score higher on obsidian paper',
  );
  assert.ok(
    scorePaperMoodHarmony('warm', brightWarmMood) > scorePaperMoodHarmony('obsidian', brightWarmMood),
    'Bright warm spread should score higher on warm cotton paper',
  );

  const pages = Array.from({ length: 16 }, (_, i) => ({ pageId: `mood-page-${i + 1}` }));
  const pageMoods = {};
  for (let i = 0; i < pages.length; i += 1) {
    pageMoods[pages[i].pageId] = i % 2 === 0 ? darkNocturneMood : brightWarmMood;
  }

  const assigned = assignZineBookPagePapers(pages, ['warm', 'cool', 'obsidian', 'dusk'], 9090, {
    pageMoods,
  });
  for (let i = 1; i < pages.length; i += 1) {
    assert.notEqual(
      assigned[pages[i].pageId],
      assigned[pages[i - 1].pageId],
      `Consecutive pages ${i - 1} and ${i} repeated paper under mood-aware assignment`,
    );
  }
  const used = new Set(Object.values(assigned));
  assert.equal(used.size, 4, 'Mood-aware soft scoring must preserve full bag coverage');
});
