const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const rootDir = path.resolve(__dirname, '..');

function readProjectFile(relativePath) {
  return fs.readFileSync(path.join(rootDir, relativePath), 'utf8');
}

test('assetMutationEvents isolates normal and personal spaces and dispatches patch/delete events', () => {
  const bus = loadTsModule('src/services/assetMutationEvents.ts');
  const normalEvents = [];
  const personalEvents = [];

  const unsubNormal = bus.subscribeAssetMutations('normal', (e) => normalEvents.push(e));
  const unsubPersonal = bus.subscribeAssetMutations('personal', (e) => personalEvents.push(e));

  bus.emitAssetPatched('normal', 12, { isFavorite: true });
  bus.emitAssetDeleted('personal', 99);
  bus.emitAssetDeleted('normal', 12);

  assert.equal(normalEvents.length, 2);
  assert.deepEqual(normalEvents[0], {
    type: 'patched',
    space: 'normal',
    imageId: 12,
    patch: { isFavorite: true },
  });
  assert.deepEqual(normalEvents[1], {
    type: 'deleted',
    space: 'normal',
    imageId: 12,
  });

  assert.equal(personalEvents.length, 1);
  assert.deepEqual(personalEvents[0], {
    type: 'deleted',
    space: 'personal',
    imageId: 99,
  });

  unsubNormal();
  unsubPersonal();
  bus.emitAssetPatched('normal', 55, { note: 'ignored after unsubscribe' });
  assert.equal(normalEvents.length, 2);
});

test('imageRepository.findFilteredMediaIds builds full ordered ID query respecting filters and sort', async () => {
  const capturedQueries = [];
  const mockDb = {
    getAllAsync: async (sql, params) => {
      capturedQueries.push({ sql, params });
      return [{ id: 105 }, { id: 102 }, { id: 98 }];
    },
  };

  const repoModule = loadTsModule('src/database/repositories/imageRepository.ts', {
    'expo-sqlite': {},
  });

  const ids = await repoModule.imageRepository.findFilteredMediaIds(mockDb, {
    ipId: 4,
    mediaType: 'image',
    favoritesOnly: true,
    orderBy: 'createdAtDesc',
  });

  assert.deepEqual(ids, [105, 102, 98]);
  assert.equal(capturedQueries.length, 1);
  assert.match(capturedQueries[0].sql, /SELECT image_assets\.id/i);
  assert.match(capturedQueries[0].sql, /image_assets\.deletedAt IS NULL/i);
  assert.match(capturedQueries[0].sql, /image_assets\.isFavorite = 1/i);
  assert.match(capturedQueries[0].sql, /ORDER BY image_assets\.createdAt DESC, image_assets\.id DESC/i);
});

test('viewer curation architecture enforces space isolation, 1-level similar session cap, RNGH v2 gesture arbitration, and rotation realignment', () => {
  const readerData = readProjectFile('src/hooks/useImageReaderData.ts');
  assert.match(readerData, /findFilteredMediaIds/);
  assert.match(readerData, /subscribeAssetMutations/);
  assert.match(readerData, /ensureRangeLoaded/);
  assert.match(readerData, /onEmptyClose/);

  const canvas = readProjectFile('src/components/viewer/ZoomableImageCanvas.tsx');
  assert.match(canvas, /manualActivation\(true\)/);
  assert.match(canvas, /blocksExternalGesture/);
  assert.match(canvas, /isPanActive/);
  assert.match(canvas, /onTouchesCancelled/);
  assert.match(canvas, /state\.activate\(\)/);
  assert.match(canvas, /state\.fail\(\)/);
  assert.match(canvas, /numberOfTouches >= 2/);
  assert.match(canvas, /onPinchStateChange/);
  assert.match(canvas, /overflow:\s*'hidden'/);

  const dismissLayer = readProjectFile('src/components/viewer/ViewerDismissGestureLayer.tsx');
  assert.match(dismissLayer, /!isVerticalContinuous/);
  assert.match(dismissLayer, /isZoomedShared\.value/);
  assert.match(dismissLayer, /isPinchingShared\.value/);
  assert.match(dismissLayer, /atTopBoundary\.value/);
  assert.match(dismissLayer, /atBottomBoundary\.value/);
  assert.match(dismissLayer, /activeMode\.value !== 'none'/);
  assert.match(dismissLayer, /onDismissDragStart/);

  const curationSheet = readProjectFile('src/components/viewer/ViewerCurationSheet.tsx');
  assert.match(curationSheet, /runWithDatabaseSpace\(space/);
  assert.match(curationSheet, /findVisuallySimilarMatches/);
  assert.match(curationSheet, /id !== imageId/);
  assert.match(curationSheet, /getImagePalette/);
  assert.match(curationSheet, /persistedPaletteJson/);
  assert.match(curationSheet, /resolveHueBucketFromHex/);
  assert.match(curationSheet, /isRouteFocused/);
  assert.match(curationSheet, /pointerEvents=\{isRouteFocused \? 'auto' : 'none'\}/);
  assert.match(curationSheet, /subscribeAssetMutations/);
  assert.match(curationSheet, /onExploreRecipeInGallery/);
  assert.match(curationSheet, /paletteToneVariant/);

  // Navigation callbacks inside ViewerCurationSheet must NOT close the sheet so returning keeps it open
  assert.doesNotMatch(curationSheet, /onClose\(\);\s*\n\s*onExploreColorInGallery/);
  assert.doesNotMatch(curationSheet, /onClose\(\);\s*\n\s*onExploreSimilarInGallery/);
  assert.doesNotMatch(curationSheet, /onClose\(\);\s*\n\s*onOpenSimilarSession/);
  assert.doesNotMatch(curationSheet, /onClose\(\);\s*\n\s*onOpenDetail/);
  assert.doesNotMatch(curationSheet, /onClose\(\);\s*\n\s*onSendToAi/);

  const viewer = readProjectFile('src/screens/ImageViewerScreen.tsx');
  assert.match(viewer, /ViewerHorizontalPager/);
  assert.doesNotMatch(viewer, /<GestureDetector[\s\S]{0,80}<ScrollView/);
  assert.match(viewer, /isFocusedRef/);
  assert.match(viewer, /isRouteFocused=\{isFocused\}/);
  assert.match(viewer, /isResizingRef/);
  assert.match(viewer, /clearGalleryHeroHiddenAsset/);
  assert.match(viewer, /refreshGalleryHeroReturnTargetFast/);
  assert.match(viewer, /triggerAnimatedDismiss/);

  const app = readProjectFile('App.tsx');
  assert.match(app, /clearPersonalImagePaletteCache/);
  assert.match(app, /clearGalleryHeroTargetsBySpace\('personal'\)/);
  assert.match(app, /isFocused=\{isTop\}/);
  assert.match(app, /sessionMode === 'similar'/);
  assert.match(app, /replaceCurrentRoute/);
  assert.match(app, /initialRecipeSwatches/);
  assert.match(app, /initialSimilarityMode/);
});

test('image viewer real-device bugfix regressions remain enforced', () => {
  const viewer = readProjectFile('src/screens/ImageViewerScreen.tsx');
  const hud = readProjectFile('src/components/viewer/ViewerHudOverlay.tsx');
  const filmstrip = readProjectFile('src/components/viewer/ViewerFilmstrip.tsx');
  const backdrop = readProjectFile('src/components/viewer/ViewerAmbientBackdrop.tsx');
  const canvas = readProjectFile('src/components/viewer/ZoomableImageCanvas.tsx');
  const prefs = readProjectFile('src/services/mediaExperiencePreferences.ts');

  // 1. Initial mount renders Frame-0 seeded image when orderedIds is populated, waiting only if orderedIds is empty
  assert.match(viewer, /!hasCompletedInitialLoad && orderedIds\.length === 0 \?/);
  assert.match(viewer, /const effectiveScrollIndex = overrideScrollIndex \?\? initialIndex/);
  assert.match(viewer, /!hasInitializedIndexRef\.current \|\|/);

  // 2. Orientation stability: prefetchCoordinator has [] deps, unmount cleanup has [] deps,
  // and effectiveLandscape strictly follows physical viewport (width > height)
  assert.match(viewer, /const effectiveLandscape = width > height;/);
  assert.doesNotMatch(viewer, /effectiveLandscape = isLandscape \|\|/);
  assert.match(
    viewer,
    /latest\.restorePortraitOrientation\(\);[\s\S]{0,60}\}\s*;\s*\}, \[\]\);/,
  );

  // 3. Edge tap-to-page defaults to enabled with migration key (sync-hydrated from cached prefs)
  assert.match(prefs, /tapEdgeToPage:\s*true/);
  assert.match(prefs, /tapEdgeToPageV2:\s*true/);
  assert.match(viewer, /useState\(cachedViewerPrefs\.tapEdgeToPage !== false\)/);

  // 4. Filmstrip stays mounted across HUD visibility toggles and centers via symmetric sidePadding
  assert.doesNotMatch(hud, /showFilmstrip && controlsVisible/);
  assert.match(hud, /<ViewerFilmstrip[\s\S]{0,160}isVisible=\{controlsVisible\}/);
  assert.match(filmstrip, /const sidePadding = Math\.max/);
  assert.match(filmstrip, /offset:\s*targetOffset/);

  // 5. Bottom-right sparkles/palette button is removed from bottom HUD toolbar
  assert.doesNotMatch(hud, /sparkles-outline/);

  // 6. Image actions sheet supports soft delete to recycle bin with confirm dialog + undo snackbar
  assert.match(viewer, /onRequestDelete=/);
  assert.match(viewer, /imageRepository\.softDeleteMany/);
  assert.match(viewer, /emitAssetDeleted\(context\.space, target\.id\)/);
  assert.match(viewer, /showUndoSnackbar/);
  assert.match(viewer, /title="确认删除到回收站"/);

  // 7. Pure #050505 darkroom obsidian backdrop + pixel-locked 1px BacklitSlideGlow (zero full-screen blur or palette flash)
  assert.match(canvas, /<BacklitSlideGlow/);
  assert.match(canvas, /backlitGlowStyle/);
  assert.match(canvas, /stageScaleShared/);
  assert.match(backdrop, /darkroomObsidian/);
  assert.doesNotMatch(backdrop, /AMBIENT_THUMB_DEBOUNCE_MS/);
  assert.doesNotMatch(backdrop, /blurRadius/);
  assert.doesNotMatch(viewer, /setActivePalette/);

  // 8. Audit hardening regressions: tail-delete clamp uses raw activeIndex, in-place undo restore,
  // landscape-scrollable AppActionSheet, danger tone in AppDialog, and RTL filmstrip sync
  assert.match(viewer, /orderedIds\.length > 0 && activeIndex >= orderedIds\.length/);
  assert.match(viewer, /restoreDeletedItem/);
  assert.match(viewer, /expectedLandscapeRef/);
  assert.match(filmstrip, /inverted=\{isRtl\}/);
  const actionSheet = readProjectFile('src/components/AppActionSheet.tsx');
  assert.match(actionSheet, /maxHeight:\s*'88%'/);
  assert.match(actionSheet, /selectedLockRef/);
  const dialog = readProjectFile('src/components/AppDialog.tsx');
  assert.match(dialog, /tone=\{danger \? 'danger'/);
});

test('multi-angle audit regressions: buried viewer empty-close guard, single-decode curation sheet, lifecycle pause, and gallery filter error safety', () => {
  const viewer = readProjectFile('src/screens/ImageViewerScreen.tsx');
  assert.match(viewer, /pendingEmptyCloseRef/);
  assert.match(viewer, /handleEmptyCloseSafe/);
  assert.match(viewer, /if \(orderedIds\.length > 0\)\s*\{\s*pendingEmptyCloseRef\.current = false;/);
  assert.doesNotMatch(viewer, /import\('\.\.\/utils\/visualSimilarity'\)/);

  const colorExtraction = readProjectFile('src/services/colorExtractionService.ts');
  assert.match(colorExtraction, /existing\.release\(\)/);
  assert.match(colorExtraction, /pausedSpaces\.has\(space\)/);

  const dismissLayer = readProjectFile('src/components/viewer/ViewerDismissGestureLayer.tsx');
  assert.match(dismissLayer, /isGestureActiveRef/);
  assert.doesNotMatch(dismissLayer, /if\s*\(isDismissingRef\.current\s*\|\|\s*activeMode\.value/);

  const app = readProjectFile('App.tsx');
  assert.match(app, /pauseColorExtractionForBackground\(\)/);
  assert.match(app, /resumeColorExtractionFromBackground\(\)/);
  assert.doesNotMatch(app, /catch\s*\(e:\s*any\)/);
  assert.doesNotMatch(app, /import\('\.\/src\/utils\/visualSimilarity'\)/);

  const sheet = readProjectFile('src/components/viewer/ViewerCurationSheet.tsx');
  assert.match(sheet, /getImagePaletteDetailed/);
  assert.match(sheet, /ensureAssetDominantColorDetailed/);
  assert.match(sheet, /sharedEnrichPromiseRef/);
  assert.match(sheet, /resolvedPaletteKey/);
  assert.match(sheet, /resolvedSimilarKey/);
  assert.match(sheet, /accessibilityElementsHidden=\{!isRouteFocused\}/);
  assert.match(sheet, /swatch\.hueBucket\s*\?\?\s*resolveHueBucketFromHex/);
  assert.match(sheet, /toneSubRow/);
  assert.match(sheet, /试试全库跨 IP/);
  assert.match(sheet, /SimilarTileCard\s*=\s*memo/);

  const toast = readProjectFile('src/components/AppToast.tsx');
  assert.match(toast, /useReducedMotion/);

  const pageState = readProjectFile('src/components/PageStateBlock.tsx');
  assert.ok(
    pageState.indexOf('if (errorMessage)') < pageState.indexOf('if (loading)'),
    'PageStateBlock must surface errorMessage before loading spinner',
  );

  for (const screenPath of [
    'src/screens/AllImagesScreen.tsx',
    'src/screens/GlobalAssetWorkspaceScreen.tsx',
    'src/screens/FavoritesScreen.tsx',
    'src/screens/GroupImagesScreen.tsx',
    'src/screens/TagResultScreen.tsx',
    'src/screens/BatchManageImagesScreen.tsx',
    'src/screens/RecentViewedScreen.tsx',
  ]) {
    const src = readProjectFile(screenPath);
    if (screenPath !== 'src/screens/RecentViewedScreen.tsx') {
      assert.match(src, /buildOrderedIdsKey/, `${screenPath} must use buildOrderedIdsKey`);
      assert.match(src, /isMediaEnabled\s*&&\s*media\.isLoading/, `${screenPath} must gate media.isLoading on isMediaEnabled`);
      assert.match(src, /accessibilityState=\{\{\s*expanded:\s*isFilterDrawerOpen/, `${screenPath} must expose drawer expanded a11y state`);
    }
    assert.match(src, /resolveSingleSeedNotice/, `${screenPath} must expose single-seed notice recovery`);
    assert.match(src, /resolveVisualEmptyGuidance/, `${screenPath} must use resolveVisualEmptyGuidance`);
    assert.doesNotMatch(src, /renderCtx\?:\s*\{[^}]*densityTokens\?:\s*any/, `${screenPath} must use RenderAssetContext instead of inline any`);
  }
});
