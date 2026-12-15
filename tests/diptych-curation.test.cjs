const assert = require('node:assert/strict');
const test = require('node:test');

const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const diptych = loadTsModule('src/services/diptychCurationService.ts', {
  'expo-sqlite': {},
});

function makeCandidate(overrides) {
  return {
    id: 1,
    ipId: 10,
    groupId: null,
    mediaType: 'image',
    originalFileUri: 'file:///a.jpg',
    thumbnailFileUri: 'file:///a_thumb.jpg',
    originalFilename: 'a.jpg',
    internalFilename: 'a.jpg',
    width: 1200,
    height: 1500,
    mimeType: 'image/jpeg',
    fileSize: 204800,
    durationMs: null,
    isFavorite: false,
    note: null,
    dominantHex: '#3A5F7D',
    dominantHue: 210,
    dominantOkHue: 235,
    dominantS: 0.55,
    dominantL: 0.52,
    paletteJson: null,
    visualHash: null,
    visualPHash: '0f0f0f0f0f0f0f0f',
    visualPHashFlip: 'f0f0f0f0f0f0f0f0',
    visualMiniEhd: '4444444444444444',
    deletedAt: null,
    createdAt: '2026-06-01T10:00:00.000Z',
    updatedAt: '2026-06-01T10:00:00.000Z',
    lastViewedAt: null,
    tagNames: [],
    groupNames: [],
    ipName: 'IP A',
    ...overrides,
  };
}

test('buildCompositionDiptychs prioritizes cross-IP structural matches and detects mirror flips', () => {
  const candidates = [
    makeCandidate({
      id: 1,
      ipId: 10,
      ipName: 'Alpha',
      visualPHash: '0f0f0f0f0f0f0f0f',
      visualPHashFlip: 'f0f0f0f0f0f0f0f0',
      createdAt: '2026-01-01T00:00:00.000Z',
    }),
    makeCandidate({
      id: 2,
      ipId: 20,
      ipName: 'Beta',
      // Direct distance is high, but flip distance matches id 1 closely
      visualPHash: 'f0f0f0f0f0f0f0f1',
      visualPHashFlip: '0f0f0f0f0f0f0f0e',
      createdAt: '2026-05-28T00:00:00.000Z',
    }),
    // Same-IP near-exact duplicate should be skipped
    makeCandidate({
      id: 3,
      ipId: 10,
      ipName: 'Alpha',
      visualPHash: '0f0f0f0f0f0f0f0f',
      visualPHashFlip: 'f0f0f0f0f0f0f0f0',
    }),
  ];

  const spreads = diptych.buildCompositionDiptychs(candidates, 10);
  assert.equal(spreads.length, 1);
  assert.equal(spreads[0].isCrossIp, true);
  assert.equal(spreads[0].isMirror, true);
  assert.equal(spreads[0].daysApart, 147);
  assert.match(spreads[0].archivalCaption, /镜像构图/);
  assert.match(spreads[0].archivalCaption, /跨 IP/);
  assert.match(spreads[0].archivalCaption, /相隔 147 天/);
});

test('buildComplementaryDiptychs pairs ~180 degree OKLCh complementary hues', () => {
  const candidates = [
    makeCandidate({ id: 10, ipId: 1, dominantOkHue: 40, dominantS: 0.65, dominantHex: '#D97B38' }),
    makeCandidate({ id: 11, ipId: 2, dominantOkHue: 218, dominantS: 0.62, dominantHex: '#2B5B84' }),
    // Low chroma neutral should be filtered out
    makeCandidate({ id: 12, ipId: 3, dominantOkHue: 220, dominantS: 0.05, dominantHex: '#9A9A9A' }),
  ];

  const spreads = diptych.buildComplementaryDiptychs(candidates, 10);
  assert.equal(spreads.length, 1);
  assert.equal(spreads[0].hueDeltaDeg, 178);
  assert.equal(spreads[0].isCrossIp, true);
  assert.match(spreads[0].archivalCaption, /互补色差 178°/);
});

test('buildDarkroomArchiveSpreads ranks dormant assets safely and handles empty libraries', () => {
  assert.deepEqual(diptych.buildCompositionDiptychs([]), []);
  assert.deepEqual(diptych.buildComplementaryDiptychs([makeCandidate({ id: 1 })]), []);
  assert.deepEqual(diptych.buildDarkroomArchiveSpreads([]), []);

  const now = Date.parse('2026-12-11T00:00:00.000Z');
  const spreads = diptych.buildDarkroomArchiveSpreads(
    [
      makeCandidate({ id: 1, lastViewedAt: '2026-12-10T00:00:00.000Z', createdAt: '2026-12-01T00:00:00.000Z' }),
      makeCandidate({ id: 2, lastViewedAt: null, createdAt: '2026-07-01T00:00:00.000Z', isFavorite: true }),
    ],
    now,
    10,
  );
  assert.equal(spreads.length, 2);
  assert.equal(spreads[0].image.id, 2);
  assert.ok(spreads[0].daysDormant >= 160);
  assert.match(spreads[0].archivalCaption, /封存/);
});
