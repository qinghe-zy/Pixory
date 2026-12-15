const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  SWISS_PIGMENT_PALETTE,
  MIN_SLAB_RATIO,
  addColorSlab,
  removeColorSlab,
  applyDividerSplits,
  pickCuratedRandomSlabs,
} = loadTsModule('src/utils/colorSlabRecipe.ts');

const {
  srgbToOklab,
  evaluateWeightedRecipeMatch,
} = loadTsModule('src/utils/oklabColor.ts');

function packPaletteBuf(entries) {
  const buf = new Float32Array(entries.length * 4);
  entries.forEach(({ hex, weight }, idx) => {
    const clean = hex.replace('#', '');
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    const lab = srgbToOklab(r, g, b);
    buf[idx * 4] = lab.l;
    buf[idx * 4 + 1] = lab.a;
    buf[idx * 4 + 2] = lab.b;
    buf[idx * 4 + 3] = weight;
  });
  return buf;
}

function toWeightedTarget(hex, weight) {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return { ...srgbToOklab(r, g, b), weight };
}

test('Swiss pigment palette has 16 curated pigments and slab add/remove/drag conserves 1.00 ratio', () => {
  assert.equal(SWISS_PIGMENT_PALETTE.length, 16);

  let slabs = [];
  slabs = addColorSlab(slabs, SWISS_PIGMENT_PALETTE[0]);
  assert.equal(slabs.length, 1);
  assert.equal(slabs[0].ratio, 1);

  slabs = addColorSlab(slabs, SWISS_PIGMENT_PALETTE[6]);
  assert.equal(slabs.length, 2);
  assert.ok(Math.abs(slabs[0].ratio + slabs[1].ratio - 1) < 1e-6);

  slabs = addColorSlab(slabs, SWISS_PIGMENT_PALETTE[2]);
  assert.equal(slabs.length, 3);
  assert.ok(Math.abs(slabs.reduce((s, x) => s + x.ratio, 0) - 1) < 1e-6);

  // Dragging divider past extremes clamps every slab >= MIN_SLAB_RATIO (0.10)
  const clamped = applyDividerSplits(slabs, 0.01, 0.99);
  assert.ok(clamped.every((x) => x.ratio >= MIN_SLAB_RATIO));
  assert.ok(Math.abs(clamped.reduce((s, x) => s + x.ratio, 0) - 1) < 1e-6);

  const afterRemove = removeColorSlab(clamped, clamped[1].id);
  assert.equal(afterRemove.length, 2);
  assert.ok(Math.abs(afterRemove.reduce((s, x) => s + x.ratio, 0) - 1) < 1e-6);

  const random = pickCuratedRandomSlabs(4);
  assert.ok(random.length >= 2 && random.length <= 3);
  assert.ok(Math.abs(random.reduce((s, x) => s + x.ratio, 0) - 1) < 1e-6);
});

test('evaluateWeightedRecipeMatch responds to area proportions and supports Tier-2 soft fallback', () => {
  // Candidate A: 75% cobalt blue + 25% amber
  const candBlueHeavy = packPaletteBuf([
    { hex: '#3A669C', weight: 0.75 },
    { hex: '#D4933E', weight: 0.25 },
  ]);
  // Candidate B: 25% cobalt blue + 75% amber
  const candAmberHeavy = packPaletteBuf([
    { hex: '#3A669C', weight: 0.25 },
    { hex: '#D4933E', weight: 0.75 },
  ]);

  // Recipe asking for 75% blue + 25% amber should rank candBlueHeavy strictly better (lower score)
  const blueRecipe = [toWeightedTarget('#3A669C', 0.75), toWeightedTarget('#D4933E', 0.25)];
  const evalA1 = evaluateWeightedRecipeMatch(blueRecipe, candBlueHeavy, 2);
  const evalB1 = evaluateWeightedRecipeMatch(blueRecipe, candAmberHeavy, 2);
  assert.ok(evalA1?.isFullMatch && evalB1?.isFullMatch);
  assert.ok(evalA1.score < evalB1.score, 'Blue-heavy recipe should prefer blue-heavy candidate');

  // Reversing the divider to 25% blue + 75% amber flips preference to candAmberHeavy
  const amberRecipe = [toWeightedTarget('#3A669C', 0.25), toWeightedTarget('#D4933E', 0.75)];
  const evalA2 = evaluateWeightedRecipeMatch(amberRecipe, candBlueHeavy, 2);
  const evalB2 = evaluateWeightedRecipeMatch(amberRecipe, candAmberHeavy, 2);
  assert.ok(evalB2.score < evalA2.score, 'Amber-heavy recipe should flip ranking to amber-heavy candidate');

  // 3-color recipe soft fallback: candidate missing 3rd color still returns a Tier-2 high-weight partial match
  const threeColorRecipe = [
    toWeightedTarget('#3A669C', 0.6),
    toWeightedTarget('#D4933E', 0.25),
    toWeightedTarget('#C24234', 0.15),
  ];
  const partialEval = evaluateWeightedRecipeMatch(threeColorRecipe, candBlueHeavy, 2);
  assert.ok(partialEval !== null, '3-color recipe must degrade softly instead of returning null');
  assert.equal(partialEval.isFullMatch, false);
  assert.equal(partialEval.matchedTargets, 2);
  assert.ok(partialEval.matchedWeightSum >= 0.8);
});
