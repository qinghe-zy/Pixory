const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  EXHIBITION_HUB_ENTRIES,
  normalizeExhibitionHubModeId,
  resolveExhibitionHubItems,
  resolveInitialTactileImageId,
} = loadTsModule('src/utils/exhibitionHubRegistry.ts');

const rootDir = path.resolve(__dirname, '..');
const readFile = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

test('Exhibition Hub exposes exactly 6 curated entries and enforces minImages eligibility', () => {
  assert.equal(EXHIBITION_HUB_ENTRIES.length, 6);

  const zeroItems = resolveExhibitionHubItems(0, 'spotlight-corridor');
  assert.equal(zeroItems.every((i) => !i.available && !i.isLastUsed), true);

  const singleItems = resolveExhibitionHubItems(1, 'spotlight-corridor');
  const byId = Object.fromEntries(singleItems.map((i) => [i.id, i]));
  assert.equal(byId['spotlight-corridor'].available, true);
  assert.equal(byId['spotlight-corridor'].isLastUsed, true);
  assert.equal(byId['ambient-frame'].available, true);
  assert.equal(byId['tactile-artifact'].available, true);
  assert.equal(byId['contact-sheet'].available, true);
  assert.equal(byId['tabletop-scatter'].available, false);
  assert.equal(byId['diptych-reader'].available, false);

  const multiItems = resolveExhibitionHubItems(10, 'tabletop-scatter');
  assert.equal(multiItems.every((i) => i.available), true);
  assert.equal(multiItems.find((i) => i.id === 'tabletop-scatter').isLastUsed, true);
});

test('normalizeExhibitionHubModeId rejects unknown modes safely', () => {
  assert.equal(normalizeExhibitionHubModeId('spotlight-corridor'), 'spotlight-corridor');
  assert.equal(normalizeExhibitionHubModeId('unknown-mode'), null);
  assert.equal(normalizeExhibitionHubModeId(123), null);
});

test('resolveInitialTactileImageId prefers static IP cover and skips videos', () => {
  const pool = [
    { id: 1, mediaType: 'video' },
    { id: 2, mediaType: 'image' },
    { id: 3, mediaType: 'image' },
  ];
  assert.equal(resolveInitialTactileImageId(pool, 3), 3);
  assert.equal(resolveInitialTactileImageId(pool, 1), 2);
  assert.equal(resolveInitialTactileImageId(pool, 999), 2);
  assert.equal(resolveInitialTactileImageId([{ id: 1, mediaType: 'video' }], 1), null);
});

test('WP1 guardrails: IpDetailScreen removes cryptic top icons, uses easel-outline, and loads full SQLite static pool', () => {
  const ipScreen = readFile('src/screens/IpDetailScreen.tsx');
  assert.equal(ipScreen.includes('name="tv-outline"'), false, 'top tv-outline icon must be removed');
  assert.equal(ipScreen.includes('name="film-outline"'), false, 'top film-outline icon must be removed');
  assert.equal(ipScreen.includes('name="easel-outline"'), true, '展厅 button must use easel-outline');
  assert.equal(ipScreen.includes('imageRepository.findByIpId'), true, 'must load complete SQLite static image set');
  assert.equal(ipScreen.includes('handleCloseHubStage'), true, 'closing hub stage must return to ExhibitionHubSheet');

  const hubSheet = readFile('src/components/gallery/ExhibitionHubSheet.tsx');
  assert.equal(hubSheet.includes('style={styles.gridRow}'), true, 'must use explicit 2-column flex rows to prevent narrow-screen wrap');
});
