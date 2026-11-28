const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  DEFAULT_GALLERY_DENSITY_STATE,
  normalizeAssetListViewMode,
  normalizeGalleryDensityState,
  normalizeCardPresentationMode,
  stepDensityTier,
  getDensityVisualTokens,
} = loadTsModule('src/utils/galleryDensityPolicy.ts');

test('viewMode and density normalizers provide safe defaults without 1-column full bleed', () => {
  assert.equal(normalizeAssetListViewMode(undefined), 'masonry');
  assert.equal(normalizeAssetListViewMode('invalid'), 'masonry');
  assert.equal(normalizeAssetListViewMode('justified'), 'justified');
  assert.equal(normalizeCardPresentationMode(undefined), 'pure');
  assert.equal(normalizeCardPresentationMode('annotated'), 'annotated');

  const normalized = normalizeGalleryDensityState({ masonry: 99, justified: 500, grid: 1 });
  assert.deepEqual(normalized, DEFAULT_GALLERY_DENSITY_STATE);
});

test('stepDensityTier steps only within active layout mode and ignores detail mode', () => {
  let state = { ...DEFAULT_GALLERY_DENSITY_STATE };

  // Masonry 2 -> 3 -> 4 -> clamp 4
  let step = stepDensityTier('masonry', state, 'in');
  assert.equal(step.changed, true);
  assert.equal(step.nextState.masonry, 3);
  state = step.nextState;

  step = stepDensityTier('masonry', state, 'in');
  assert.equal(step.nextState.masonry, 4);
  state = step.nextState;

  step = stepDensityTier('masonry', state, 'in');
  assert.equal(step.changed, false);

  // Justified 150 -> 210 on pinch out
  step = stepDensityTier('justified', state, 'out');
  assert.equal(step.changed, true);
  assert.equal(step.nextState.justified, 210);

  // Grid 3 -> 2 -> clamp, and 4 -> 5
  step = stepDensityTier('grid', state, 'out');
  assert.equal(step.nextState.grid, 2);

  // Detail mode never changes columns on pinch
  const detailStep = stepDensityTier('detail', state, 'in');
  assert.equal(detailStep.changed, false);
});

test('getDensityVisualTokens enforces 1px gap exclusively for masonry while keeping justified and grid at 0px', () => {
  const m2 = getDensityVisualTokens('masonry', { masonry: 2, justified: 150, grid: 3 });
  assert.equal(m2.columns, 2);
  assert.equal(m2.gap, 1);
  assert.equal(m2.rowGap, 1);
  assert.equal(m2.horizontalPadding, 0);
  assert.equal(m2.borderRadius, 0);
  assert.equal(m2.showSecondaryBadges, true);
  assert.equal(m2.allowPanoramaSpan, true);
  assert.equal(m2.allowAnnotationFooter, true);

  const m3 = getDensityVisualTokens('masonry', { masonry: 3, justified: 150, grid: 3 });
  assert.equal(m3.columns, 3);
  assert.equal(m3.gap, 1);
  assert.equal(m3.rowGap, 1);

  const m4 = getDensityVisualTokens('masonry', { masonry: 4, justified: 150, grid: 3 });
  assert.equal(m4.columns, 4);
  assert.equal(m4.gap, 1);
  assert.equal(m4.rowGap, 1);
  assert.equal(m4.horizontalPadding, 0);
  assert.equal(m4.borderRadius, 0);
  assert.equal(m4.showSecondaryBadges, false);
  assert.equal(m4.allowAnnotationFooter, false);

  const j150 = getDensityVisualTokens('justified', { masonry: 2, justified: 150, grid: 3 });
  assert.equal(j150.gap, 0);
  assert.equal(j150.rowGap, 0);
  assert.equal(j150.horizontalPadding, 0);
  assert.equal(j150.borderRadius, 0);

  const g5 = getDensityVisualTokens('grid', { masonry: 2, justified: 150, grid: 5 });
  assert.equal(g5.columns, 5);
  assert.equal(g5.gap, 0);
  assert.equal(g5.rowGap, 0);
  assert.equal(g5.horizontalPadding, 0);
  assert.equal(g5.borderRadius, 0);
  assert.equal(g5.showSecondaryBadges, false);
});
