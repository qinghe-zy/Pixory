const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  GLOBAL_EXHIBITION_FILTERS,
  normalizeExhibitionHubModeId,
  resolveGlobalExhibitionSections,
  resolveIpConstellationHubItem,
} = loadTsModule('src/utils/exhibitionHubRegistry.ts');

const rootDir = path.resolve(__dirname, '..');
const readFile = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

test('WP3 / Gate 1 Global Exhibition Hub organizes 7 active modes into 2 balanced semantic sections (3 + 4)', () => {
  const sections = resolveGlobalExhibitionSections(24, 'monograph-zine');
  assert.equal(sections.length, 2);
  assert.equal(sections[0].title, '空间与陈列');
  assert.equal(sections[1].title, '编目与观察');
  assert.equal(sections[0].items.length, 3);
  assert.equal(sections[1].items.length, 4);

  assert.deepEqual(
    sections[0].items.map((item) => item.id),
    ['spotlight-corridor', 'ambient-frame', 'tabletop-scatter'],
  );

  const catalogIds = sections[1].items.map((item) => item.id);
  assert.deepEqual(catalogIds, [
    'chromatic-constellation',
    'monograph-zine',
    'diptych-reader',
    'contact-sheet',
  ]);
  assert.equal(
    sections[1].items.find((i) => i.id === 'monograph-zine').isLastUsed,
    true,
  );
  assert.equal(normalizeExhibitionHubModeId('chromatic-constellation'), 'chromatic-constellation');
  assert.equal(normalizeExhibitionHubModeId('monograph-zine'), 'monograph-zine');
});

test('WP3 enforces single-image & zero-image eligibility on Global Hub and IP Constellation', () => {
  const zeroSections = resolveGlobalExhibitionSections(0, 'chromatic-constellation');
  assert.equal(
    zeroSections.flatMap((s) => s.items).every((item) => !item.available && !item.isLastUsed),
    true,
  );

  const singleSections = resolveGlobalExhibitionSections(1, null);
  const byId = Object.fromEntries(singleSections.flatMap((s) => s.items).map((i) => [i.id, i]));
  assert.equal(byId['chromatic-constellation'].available, true);
  assert.equal(byId['monograph-zine'].available, true);
  assert.equal(byId['tabletop-scatter'].available, false);
  assert.equal(byId['diptych-reader'].available, false);

  const ipConstZero = resolveIpConstellationHubItem(0, 'chromatic-constellation');
  assert.equal(ipConstZero.available, false);
  assert.equal(ipConstZero.isLastUsed, false);

  const ipConstLive = resolveIpConstellationHubItem(5, 'chromatic-constellation');
  assert.equal(ipConstLive.available, true);
  assert.equal(ipConstLive.isLastUsed, true);
  assert.equal(GLOBAL_EXHIBITION_FILTERS.length, 4);
});

test('WP3 static architecture guardrails: Home Global Hub, IP compact 60dp spectrum bar, and single-IP Constellation', () => {
  const homeSpread = readFile('src/components/gallery/HomeGallerySpreadView.tsx');
  assert.equal(homeSpread.includes('name="easel-outline"'), true);
  assert.equal(homeSpread.includes('accessibilityLabel="全库展厅"'), true);

  const homeHost = readFile('src/components/gallery/HomeGlobalExhibitionHost.tsx');
  assert.equal(homeHost.includes('scope="global"'), true);
  assert.equal(homeHost.includes('ChromaticConstellationModal'), true);
  assert.equal(homeHost.includes('ZineMonographReaderModal'), true);
  assert.equal(homeHost.includes('listGlobalExhibitionStaticImages'), true);
  assert.equal(homeHost.includes('TactileArtifactModal'), false, 'TactileArtifactModal must be removed from Global Hub');

  const hubSheet = readFile('src/components/gallery/ExhibitionHubSheet.tsx');
  assert.equal(hubSheet.includes('height: 60'), true, 'Single-IP spectrum strip must stay compact at ~60dp');
  assert.equal(hubSheet.includes('spectrumHairlineBar'), true);

  const ipDetail = readFile('src/screens/IpDetailScreen.tsx');
  assert.equal(ipDetail.includes('paletteHexes={ipPaletteHexes}'), true);
  assert.equal(ipDetail.includes('onOpenConstellation='), true);
  assert.equal(ipDetail.includes('<ChromaticConstellationModal'), true);
});
