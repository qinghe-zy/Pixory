const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  DEFAULT_EXHIBITION_HUB_MODE_ID,
  EXHIBITION_HUB_ENTRIES,
  normalizeExhibitionHubModeId,
  resolveExhibitionHubItems,
} = loadTsModule('src/utils/exhibitionHubRegistry.ts');

const rootDir = path.resolve(__dirname, '..');
const readFile = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

test('Exhibition Hub exposes 7 curated entries (optical-depth retired) and enforces minImages eligibility', () => {
  assert.equal(EXHIBITION_HUB_ENTRIES.length, 7);
  assert.equal(
    EXHIBITION_HUB_ENTRIES.some((entry) => entry.id === 'tactile-artifact'),
    false,
    'deprecated tactile-artifact mode must be removed from hub registry',
  );
  assert.equal(
    EXHIBITION_HUB_ENTRIES.some((entry) => entry.id === 'chromatic-harp'),
    true,
    'chromatic-harp mode must be registered',
  );
  assert.equal(
    EXHIBITION_HUB_ENTRIES.some((entry) => entry.id === 'photomosaic-zoom'),
    true,
    'photomosaic-zoom mode must be registered',
  );

  const zeroItems = resolveExhibitionHubItems(0, 'spotlight-corridor');
  assert.equal(zeroItems.every((i) => !i.available && !i.isLastUsed), true);

  const singleItems = resolveExhibitionHubItems(1, 'spotlight-corridor');
  const byId = Object.fromEntries(singleItems.map((i) => [i.id, i]));
  assert.equal(byId['spotlight-corridor'].available, true);
  assert.equal(byId['spotlight-corridor'].isLastUsed, true);
  assert.equal(byId['ambient-frame'].available, true);
  assert.equal(byId['contact-sheet'].available, true);
  assert.equal(byId['tabletop-scatter'].available, false);
  assert.equal(byId['diptych-reader'].available, false);
  assert.equal(byId['chromatic-harp'].available, false);
  assert.equal(byId['photomosaic-zoom'].available, false);

  const multiItems = resolveExhibitionHubItems(10, 'tabletop-scatter');
  assert.equal(multiItems.every((i) => i.available), true);
  assert.equal(multiItems.find((i) => i.id === 'tabletop-scatter').isLastUsed, true);

  // Exact minImages boundaries for WP4 chromatic-harp (3) and WP3 photomosaic-zoom (6).
  const twoItems = Object.fromEntries(resolveExhibitionHubItems(2, null).map((i) => [i.id, i]));
  const threeItems = Object.fromEntries(resolveExhibitionHubItems(3, null).map((i) => [i.id, i]));
  const fiveItems = Object.fromEntries(resolveExhibitionHubItems(5, null).map((i) => [i.id, i]));
  const sixItems = Object.fromEntries(resolveExhibitionHubItems(6, null).map((i) => [i.id, i]));
  assert.equal(twoItems['chromatic-harp'].available, false);
  assert.equal(threeItems['chromatic-harp'].available, true);
  assert.equal(fiveItems['photomosaic-zoom'].available, false);
  assert.equal(sixItems['photomosaic-zoom'].available, true);
});

test('normalizeExhibitionHubModeId safely falls back legacy tactile-artifact to default space and rejects unknown values', () => {
  assert.equal(DEFAULT_EXHIBITION_HUB_MODE_ID, 'spotlight-corridor');
  assert.equal(normalizeExhibitionHubModeId('spotlight-corridor'), 'spotlight-corridor');
  assert.equal(
    normalizeExhibitionHubModeId('tactile-artifact'),
    'spotlight-corridor',
    'legacy persisted tactile-artifact must safely fall back to default space',
  );
  assert.equal(normalizeExhibitionHubModeId('unknown-mode'), null);
  assert.equal(normalizeExhibitionHubModeId(123), null);
});

test('WP1 / Gate 1 guardrails: IpDetailScreen removes tactile module, keeps easel-outline, and balances odd hub grids', () => {
  const ipScreen = readFile('src/screens/IpDetailScreen.tsx');
  assert.equal(ipScreen.includes('name="tv-outline"'), false, 'top tv-outline icon must be removed');
  assert.equal(ipScreen.includes('name="film-outline"'), false, 'top film-outline icon must be removed');
  assert.equal(ipScreen.includes('name="easel-outline"'), true, '展厅 button must use easel-outline');
  assert.equal(ipScreen.includes('imageRepository.findByIpId'), true, 'must load complete SQLite static image set');
  assert.equal(ipScreen.includes('handleCloseHubStage'), true, 'closing hub stage must return to ExhibitionHubSheet');
  assert.equal(ipScreen.includes('TactileArtifactModal'), false, 'TactileArtifactModal must be completely removed from IpDetailScreen');

  const hubSheet = readFile('src/components/gallery/ExhibitionHubSheet.tsx');
  assert.equal(hubSheet.includes('style={styles.gridRow}'), true, 'must use explicit 2-column flex rows to prevent narrow-screen wrap');
  assert.equal(hubSheet.includes('BalancedHubGrid'), true, 'odd-count hub grids must balance via featured wide lead card');
  assert.equal(hubSheet.includes('EXHIBITION SPACES'), true, 'single-IP hub must separate 60dp spectrum strip and wide lead card');
  assert.equal(hubSheet.includes('optical-depth'), false, 'optical-depth glyph must be removed from ExhibitionHubSheet');
});
