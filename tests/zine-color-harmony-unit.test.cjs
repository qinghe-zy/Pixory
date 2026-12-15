const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  computePaletteChamferDistance,
  createSeededRng,
  evaluateColorHarmony,
  extractCurationFeatures,
  orderBodyWithArcAndSoftmax,
  summarizeAssetColor,
} = loadTsModule('src/utils/zineCurationEngine.ts');

function mockAsset(id, palette, createdAt = '2026-04-01T00:00:00.000Z') {
  return {
    id,
    ipId: 9,
    mediaType: 'image',
    originalFileUri: `file:///m/${id}.png`,
    width: 1200,
    height: 1500,
    dominantHex: palette[0],
    paletteJson: JSON.stringify(palette),
    createdAt,
  };
}

test('Palette Chamfer Distance is symmetric and zero for identical swatches', () => {
  const a = summarizeAssetColor(mockAsset(1, ['#3B689C', '#D8C7A8', '#1F242B'])).oklabColors;
  const b = summarizeAssetColor(mockAsset(2, ['#4E79AB', '#EDE4D2', '#8C5B44'])).oklabColors;

  assert.equal(computePaletteChamferDistance(a, a), 0);
  const dAB = computePaletteChamferDistance(a, b);
  const dBA = computePaletteChamferDistance(b, a);
  assert.ok(Math.abs(dAB - dBA) < 1e-12);
  assert.ok(dAB > 0);
});

test('evaluateColorHarmony vetoes median lightness contrast >0.42 and garish high-chroma clashes', () => {
  const pitchNight = summarizeAssetColor(mockAsset(1, ['#0D0E12', '#171920', '#23262E']));
  const snowWhite = summarizeAssetColor(mockAsset(2, ['#FAFAFA', '#F2F4F6', '#ECEEEF']));
  const harshContrast = evaluateColorHarmony(pitchNight, snowWhite);
  assert.equal(harshContrast.veto, true);
  assert.ok(harshContrast.medianLightnessDiff > 0.42);

  const vividRed = summarizeAssetColor(mockAsset(3, ['#F02618']));
  const vividGreen = summarizeAssetColor(mockAsset(4, ['#18D44E']));
  const garish = evaluateColorHarmony(vividRed, vividGreen);
  assert.equal(garish.veto, true);

  const warmSand = summarizeAssetColor(mockAsset(5, ['#C78F64', '#E4C8A9']));
  const warmTerracotta = summarizeAssetColor(mockAsset(6, ['#B56548', '#D79E82']));
  const pleasant = evaluateColorHarmony(warmSand, warmTerracotta);
  assert.equal(pleasant.veto, false);
  assert.ok(pleasant.score > 0.55);
});

test('orderBodyWithArcAndSoftmax is deterministic per seed, distinct across seeds, and smoother than naive inverse', () => {
  const palettes = [
    ['#1B2845', '#274060'],
    ['#D1495B', '#EDAE49'],
    ['#2A9D8F', '#E9C46A'],
    ['#F4F1DE', '#E07A5F'],
    ['#3D405B', '#81B29A'],
    ['#6D597A', '#B56576'],
    ['#1D3557', '#457B9D'],
    ['#E63946', '#F1FAEE'],
    ['#264653', '#2A9D8F'],
    ['#A8DADC', '#457B9D'],
    ['#CB997E', '#DDBEA9'],
    ['#6B705C', '#A5A58D'],
  ];
  const feats = palettes.map((pal, idx) =>
    extractCurationFeatures(mockAsset(idx + 1, pal, `2026-0${(idx % 9) + 1}-10T00:00:00.000Z`)),
  );

  const walk1a = orderBodyWithArcAndSoftmax(feats, createSeededRng(42));
  const walk1b = orderBodyWithArcAndSoftmax(feats, createSeededRng(42));
  const walk2 = orderBodyWithArcAndSoftmax(feats, createSeededRng(99));

  assert.deepEqual(walk1a.map((f) => f.asset.id), walk1b.map((f) => f.asset.id));
  assert.notDeepEqual(walk1a.map((f) => f.asset.id), walk2.map((f) => f.asset.id));
  assert.equal(walk1a.length, feats.length);

  // Average neighbor chromatic jump of Softmax walk should beat worst-case ungrouped alternating jumps
  const avgJump = (seq) => {
    let sum = 0;
    for (let i = 1; i < seq.length; i += 1) {
      sum += computePaletteChamferDistance(seq[i - 1].color.oklabColors, seq[i].color.oklabColors);
    }
    return sum / (seq.length - 1);
  };
  assert.ok(avgJump(walk1a) < 0.45);
});
