const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const rootDir = path.resolve(__dirname, '..');

function readProjectFile(relativePath) {
  return fs.readFileSync(path.join(rootDir, relativePath), 'utf8');
}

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

test('getDensityVisualTokens enforces exact halved 2/3/4-col waterfall and 3-tier justified specs while keeping grid at 0px', () => {
  const m2 = getDensityVisualTokens('masonry', { masonry: 2, justified: 150, grid: 3 });
  assert.equal(m2.columns, 2);
  assert.equal(m2.horizontalPadding, 5);
  assert.equal(m2.gap, 3);
  assert.equal(m2.rowGap, 4);
  assert.equal(m2.borderRadius, 12);
  assert.equal(m2.borderWidth, 0);
  assert.equal(m2.hasShadow, false);
  assert.equal(m2.showSecondaryBadges, true);
  assert.equal(m2.allowPanoramaSpan, true);
  assert.equal(m2.allowAnnotationFooter, true);

  const m3 = getDensityVisualTokens('masonry', { masonry: 3, justified: 150, grid: 3 });
  assert.equal(m3.columns, 3);
  assert.equal(m3.horizontalPadding, 4);
  assert.equal(m3.gap, 2.5);
  assert.equal(m3.rowGap, 3);
  assert.equal(m3.borderRadius, 10);
  assert.equal(m3.borderWidth, 0);
  assert.equal(m3.hasShadow, false);

  const m4 = getDensityVisualTokens('masonry', { masonry: 4, justified: 150, grid: 3 });
  assert.equal(m4.columns, 4);
  assert.equal(m4.horizontalPadding, 3);
  assert.equal(m4.gap, 2);
  assert.equal(m4.rowGap, 3);
  assert.equal(m4.borderRadius, 8);
  assert.equal(m4.borderWidth, 0);
  assert.equal(m4.hasShadow, false);
  assert.equal(m4.showSecondaryBadges, false);
  assert.equal(m4.allowAnnotationFooter, false);

  const j210 = getDensityVisualTokens('justified', { masonry: 2, justified: 210, grid: 3 });
  assert.equal(j210.targetHeight, 210);
  assert.equal(j210.horizontalPadding, 5);
  assert.equal(j210.gap, 3);
  assert.equal(j210.rowGap, 4);
  assert.equal(j210.borderRadius, 12);
  assert.equal(j210.borderWidth, 0);
  assert.equal(j210.hasShadow, false);
  assert.equal(j210.showSecondaryBadges, true);

  const j150 = getDensityVisualTokens('justified', { masonry: 2, justified: 150, grid: 3 });
  assert.equal(j150.targetHeight, 150);
  assert.equal(j150.horizontalPadding, 4);
  assert.equal(j150.gap, 2.5);
  assert.equal(j150.rowGap, 3);
  assert.equal(j150.borderRadius, 10);
  assert.equal(j150.borderWidth, 0);
  assert.equal(j150.hasShadow, false);
  assert.equal(j150.showSecondaryBadges, true);

  const j105 = getDensityVisualTokens('justified', { masonry: 2, justified: 105, grid: 3 });
  assert.equal(j105.targetHeight, 105);
  assert.equal(j105.horizontalPadding, 3);
  assert.equal(j105.gap, 2);
  assert.equal(j105.rowGap, 3);
  assert.equal(j105.borderRadius, 8);
  assert.equal(j105.borderWidth, 0);
  assert.equal(j105.hasShadow, false);
  assert.equal(j105.showSecondaryBadges, false);

  const g5 = getDensityVisualTokens('grid', { masonry: 2, justified: 150, grid: 5 });
  assert.equal(g5.columns, 5);
  assert.equal(g5.gap, 0);
  assert.equal(g5.rowGap, 0);
  assert.equal(g5.horizontalPadding, 0);
  assert.equal(g5.borderRadius, 0);
  assert.equal(g5.showSecondaryBadges, false);
});

test('ThumbnailTile, JustifiedRowView, VirtualizedAssetCollection, and GallerySkeleton enforce zero-border/zero-shadow waterfall & justified layout contracts', () => {
  const tileSrc = readProjectFile('src/components/ThumbnailTile.tsx');
  assert.match(tileSrc, /resolvedHasShadow !== undefined \? resolvedHasShadow : !suppressLegacyFrameChrome/);
  assert.match(tileSrc, /resolvedBorderWidth !== undefined \? resolvedBorderWidth > 0 : !suppressLegacyFrameChrome/);
  assert.match(tileSrc, /resolvedBorderWidth !== undefined \? resolvedBorderWidth > 0 : true/);
  assert.match(tileSrc, /\{showInnerHairline \?/);

  const justifiedRowSrc = readProjectFile('src/components/JustifiedRowView.tsx');
  assert.match(justifiedRowSrc, /cellRadius = 0/);
  assert.match(justifiedRowSrc, /borderRadius: cellRadius/);

  const collectionSrc = readProjectFile('src/components/VirtualizedAssetCollection.tsx');
  assert.match(collectionSrc, /outerBleedCompensation/);
  assert.match(collectionSrc, /cellRadius=\{densityTokens\.borderRadius\}/);
  assert.match(collectionSrc, /\(isMasonry \|\| isJustified\) && images\.length > 0 && densityTokens\.rowGap > 0/);
  assert.doesNotMatch(collectionSrc, /emptyWrap:\s*\{\s*minHeight:\s*320,\s*paddingHorizontal:/);

  const skeletonSrc = readProjectFile('src/components/GallerySkeleton.tsx');
  assert.match(skeletonSrc, /getDensityVisualTokens\('masonry'/);
  assert.match(skeletonSrc, /getDensityVisualTokens\('justified'/);
  assert.match(skeletonSrc, /borderWidth=\{masonryTokens\.borderWidth \?\? 0\}/);
  assert.match(skeletonSrc, /borderRadius:\s*justifiedTokens\.borderRadius/);
  assert.match(skeletonSrc, /borderWidth:\s*justifiedTokens\.borderWidth \?\? 0/);
});

test('ThumbnailTile decode size, usePinchGalleryDensity, and AssetFilterDrawer avoid flicker and Android keyboard truncation', () => {
  const tileSrc = readProjectFile('src/components/ThumbnailTile.tsx');
  assert.match(tileSrc, /const decodeColumns =\s*densityTokens\.columns >= 2 \|\| typeof densityTokens\.targetHeight === 'number' \? 2 : 1/);

  const pinchSrc = readProjectFile('src/hooks/usePinchGalleryDensity.ts');
  assert.doesNotMatch(pinchSrc, /crossfadeOpacity/);
  assert.doesNotMatch(pinchSrc, /1\.06\s*:\s*0\.94/);

  const drawerSrc = readProjectFile('src/components/AssetFilterDrawer.tsx');
  assert.match(drawerSrc, /from 'react-native-keyboard-controller'/);
  assert.match(drawerSrc, /behavior="padding"/);
  assert.doesNotMatch(drawerSrc, /behavior=\{Platform\.OS === 'ios' \? 'padding' : 'height'\}/);
});

test('Immersive IP chrome, glass pills, dominant color backdrop helper, and context menu halo fix contracts hold', () => {
  const paletteSrc = readProjectFile('src/services/imagePaletteService.ts');
  assert.match(paletteSrc, /export function buildImmersiveBackdropTheme\(/);
  assert.match(paletteSrc, /targetLightness:\s*0\.25/);

  const chromeSrc = readProjectFile('src/components/ImmersiveIpGalleryChrome.tsx');
  assert.match(chromeSrc, /export const ImmersivePageBackdrop/);
  assert.match(chromeSrc, /export const ImmersiveBottomGlassEdge/);
  assert.match(chromeSrc, /export const ImmersiveImportPillButton/);
  assert.match(chromeSrc, /export const ImmersiveIpHeroHeader/);
  assert.match(chromeSrc, /export const ImmersiveIpStickyHeader/);
  assert.doesNotMatch(chromeSrc, /stickyBarRow:\s*\{[\s\S]{0,80}backgroundColor:/);

  const glassSrc = readProjectFile('src/components/GlassPillSurface.tsx');
  assert.match(glassSrc, /idleFill:\s*'rgba\(18, 22, 30, 0\.36\)'/);
  assert.match(glassSrc, /activeFill:\s*'#FFFFFF'/);

  const toolbarSrc = readProjectFile('src/components/GalleryToolbarRow.tsx');
  assert.match(toolbarSrc, /tone\s*=\s*'default'/);
  assert.match(toolbarSrc, /iconButtonDark/);
  assert.match(toolbarSrc, /iconButtonLight/);

  const menuSrc = readProjectFile('src/components/AnchoredContextMenu.tsx');
  assert.match(menuSrc, /presentation\s*=\s*'portal'/);
  assert.doesNotMatch(menuSrc, /\.\.\.shadows\.floating/);
  assert.match(menuSrc, /elevation:\s*0/);
  assert.doesNotMatch(menuSrc, /BackHandler\.addEventListener/);
  assert.match(menuSrc, /actionList:\s*\{\s*backgroundColor:\s*colors\.background\.surface/);

  const immersiveHookSrc = readProjectFile('src/hooks/useIpImmersiveBackdrop.ts');
  assert.doesNotMatch(immersiveHookSrc, /resolvePersonalCoverBlurRadius/);
  assert.match(immersiveHookSrc, /coverBlurRadius:\s*undefined/);
});
