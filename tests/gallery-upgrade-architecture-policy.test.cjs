const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const rootDir = path.resolve(__dirname, '..');

function readProjectFile(relativePath) {
  return fs.readFileSync(path.join(rootDir, relativePath), 'utf8');
}

test('VirtualizedAssetCollection enforces FlashList Masonry order preservation, RNGH dual-axis swipe, pinch density, and JS scroll sync', () => {
  const collection = readProjectFile('src/components/VirtualizedAssetCollection.tsx');
  assert.match(collection, /masonry=\{isMasonry\}/);
  assert.match(collection, /optimizeItemArrangement=\{isMasonry\}/);
  assert.match(collection, /overrideItemLayout=\{overrideItemLayout\}/);
  assert.match(collection, /getItemType=\{getItemType\}/);
  assert.match(collection, /renderScrollComponent=\{GestureScrollView/);
  assert.match(collection, /usePinchGalleryDensity/);
  assert.match(collection, /useHorizontalSwipeSelect/);
  assert.match(collection, /GalleryFastScrubber/);
  assert.match(collection, /typeof onScroll === 'function'/);
  assert.match(collection, /scrollY\.value = y/);
  assert.match(collection, /collapsable=\{false\}/);

  for (const screen of [
    'src/screens/AllImagesScreen.tsx',
    'src/screens/GroupImagesScreen.tsx',
    'src/screens/TagResultScreen.tsx',
    'src/screens/FavoritesScreen.tsx',
    'src/screens/BatchManageImagesScreen.tsx',
  ]) {
    const src = readProjectFile(screen);
    assert.doesNotMatch(src, /useAnimatedScrollHandler/, `${screen} must use JS onScroll + scrollY prop with FlashList`);
    assert.match(src, /PersonalStealthCurtain/);
  }
});

test('Gallery long press cooldown and RNGH gesture are shared across ThumbnailTile, AssetDetailRow, and TrashScreen', () => {
  const hook = readProjectFile('src/hooks/useGalleryTileLongPress.ts');
  assert.match(hook, /Gesture\.LongPress\(\)/);
  assert.match(hook, /LONG_PRESS_MIN_DURATION_MS/);
  assert.match(hook, /LONG_PRESS_MAX_DISTANCE_PX/);
  assert.match(hook, /canTriggerGalleryLongPress/);

  const tile = readProjectFile('src/components/ThumbnailTile.tsx');
  assert.match(tile, /useGalleryTileLongPress/);
  assert.match(tile, /image\.isFavorite && !hideFavoriteBadge/);
  assert.match(tile, /contentPosition=\{isTallOverflow \? 'top' : 'center'\}/);
  assert.match(tile, /recyclingKey=\{String\(image\.id\)\}/);
  assert.doesNotMatch(tile, /FadeIn\.delay/);

  const detailRow = readProjectFile('src/components/AssetDetailRow.tsx');
  assert.match(detailRow, /useGalleryTileLongPress/);
  assert.doesNotMatch(detailRow, /delayLongPress=\{700\}/);

  const trash = readProjectFile('src/screens/TrashScreen.tsx');
  assert.match(trash, /useGalleryTileLongPress/);
});

test('Gallery edge drawer gesture, similarity search, chroma sorting, fast scrubber pointer guard, and batch panel reuse stay intact', () => {
  const scrubber = readProjectFile('src/components/GalleryFastScrubber.tsx');
  assert.match(scrubber, /pointerEvents="none"/);
  assert.match(scrubber, /syncScrollOffset/);
  assert.match(scrubber, /isPointInThumbHitArea/);

  const sortMenu = readProjectFile('src/components/SortMenuButton.tsx');
  const imageRepo = readProjectFile('src/database/repositories/imageRepository.ts');
  assert.match(sortMenu, /chromaAsc/);
  assert.match(imageRepo, /findVisuallySimilarIds/);
  assert.match(imageRepo, /chromaAsc/);

  const batchScreen = readProjectFile('src/screens/BatchManageImagesScreen.tsx');
  assert.match(batchScreen, /<BatchImageOrganizePanel/);
  assert.match(batchScreen, /useEdgeFilterDrawerGesture/);

  for (const screen of [
    'src/screens/AllImagesScreen.tsx',
    'src/screens/GroupImagesScreen.tsx',
    'src/screens/TagResultScreen.tsx',
    'src/screens/FavoritesScreen.tsx',
    'src/screens/RecentViewedScreen.tsx',
    'src/screens/BatchManageImagesScreen.tsx',
  ]) {
    const src = readProjectFile(screen);
    assert.match(src, /findVisuallySimilarIds/);
    if (screen !== 'src/screens/RecentViewedScreen.tsx') {
      assert.match(src, /useEdgeFilterDrawerGesture/);
    }
  }
});

test('Gallery screens implement Option B peek modal, parameterless selection entry, Hero rect zoom, and AllImages edge drawer swipe', () => {
  const multiSelect = readProjectFile('src/hooks/useImageMultiSelect.ts');
  assert.match(multiSelect, /enterSelection\s*=\s*useCallback\(\(imageId\?: number\)/);
  assert.match(multiSelect, /preserveSelection/);

  const allImages = readProjectFile('src/screens/AllImagesScreen.tsx');
  assert.match(allImages, /\{\.\.\.swipeFilterDrawerPanResponder\.panHandlers\}/);
  assert.match(allImages, /AssetPeekModal/);
  assert.match(allImages, /ActiveFilterStrip/);
  assert.match(allImages, /ChromaticRibbon/);
  assert.match(allImages, /measureAssetRect/);

  const groupImages = readProjectFile('src/screens/GroupImagesScreen.tsx');
  assert.match(groupImages, /ImmersiveIpHeroHeader/);
  assert.match(groupImages, /groupRepository\.findCoverContextById/);
  assert.match(groupImages, /groupCover\?\.coverThumbnailFileUri/);
  assert.match(groupImages, /useIpImmersiveBackdrop/);
  assert.match(groupImages, /AssetPeekModal/);

  const tagResult = readProjectFile('src/screens/TagResultScreen.tsx');
  assert.match(tagResult, /CollectionMoodboardHeader/);
  assert.match(tagResult, /coverBlurEnabled=\{false\}/);
  assert.match(tagResult, /CollectionStickyHeaderTitle/);

  const recentViewed = readProjectFile('src/screens/RecentViewedScreen.tsx');
  assert.match(recentViewed, /VirtualizedAssetCollection/);
  assert.match(recentViewed, /AssetPeekModal/);
});

test('Color extraction bridge degrades gracefully on older builds and both Android Kotlin modules stay in sync', () => {
  const tsBridge = readProjectFile('src/native/pixoryMediaModule.ts');
  assert.match(tsBridge, /typeof nativeModule\.computeImageDominantColor === 'function'/);
  assert.match(tsBridge, /extractDominantColorJs/);

  const appKotlin = readProjectFile('android/app/src/main/java/com/pixory/app/media/PixoryMediaModule.kt');
  const pluginKotlin = readProjectFile('plugins/pixory-android-intents/templates/app/src/main/java/com/pixory/app/media/PixoryMediaModule.kt');
  assert.match(appKotlin, /fun computeImageDominantColor\(/);
  assert.match(pluginKotlin, /fun computeImageDominantColor\(/);

  const viewer = readProjectFile('src/screens/ImageViewerScreen.tsx');
  const readerData = readProjectFile('src/hooks/useImageReaderData.ts');
  assert.match(viewer, /SharedAssetHeroOverlay/);
  assert.match(viewer, /ViewerDismissGestureLayer/);
  assert.match(viewer, /useImageReaderData/);
  assert.match(readerData, /findFilteredMediaIds/);
  assert.match(readerData, /isDatabaseSpaceActive/);
  assert.doesNotMatch(viewer, /volume\s*<=\s*0\.05[\s\S]{0,80}setVolume\s*\(\s*0\.5\s*\)/);
});

test('Round 2 privacy hardening, modal stealth curtains, and back-button contracts hold', () => {
  const app = readProjectFile('App.tsx');
  assert.match(app, /suspendColorExtraction\('personal'\)/);
  assert.match(app, /clearAssetListPreferencesCache\('personal'\)/);

  const peekModal = readProjectFile('src/components/AssetPeekModal.tsx');
  assert.match(peekModal, /<PersonalStealthCurtain/);

  const filterDrawer = readProjectFile('src/components/AssetFilterDrawer.tsx');
  assert.match(filterDrawer, /<PersonalStealthCurtain/);
  assert.match(filterDrawer, /KeyboardAvoidingView/);

  const allImages = readProjectFile('src/screens/AllImagesScreen.tsx');
  assert.match(allImages, /showBackButton=\{hasVisualPresetEntry\}/);
  assert.match(allImages, /<ImmersivePageBackdrop/);
  assert.match(allImages, /<ImmersiveIpHeroHeader/);
  assert.match(allImages, /<ImmersiveIpStickyHeader/);
  assert.match(allImages, /<ImmersiveBottomGlassEdge/);
  assert.match(allImages, /tone="glass"/);

  const groupImages = readProjectFile('src/screens/GroupImagesScreen.tsx');
  assert.match(groupImages, /<ImmersivePageBackdrop/);
  assert.match(groupImages, /<ImmersiveIpHeroHeader/);
  assert.match(groupImages, /<ImmersiveIpStickyHeader/);
  assert.match(groupImages, /<ImmersiveBottomGlassEdge/);
  assert.match(groupImages, /useCompactHeaderAnimation/);
  assert.match(groupImages, /MoodboardEditorModal/);
  assert.doesNotMatch(groupImages, /<GalleryNormalHeader/);

  const tagResult = readProjectFile('src/screens/TagResultScreen.tsx');
  assert.match(tagResult, /<ImmersivePageBackdrop/);
  assert.match(tagResult, /<ImmersiveIpStickyHeader[\s\S]{0,1400}onBack=\{onBack\}[\s\S]{0,1400}staticFallback/);
  assert.match(tagResult, /<CollectionMoodboardHeader/);
  assert.doesNotMatch(tagResult, /<GalleryNormalHeader/);

  for (const screen of [
    'src/screens/BatchManageImagesScreen.tsx',
    'src/screens/TrashScreen.tsx',
  ]) {
    const src = readProjectFile(screen);
    assert.match(src, /<GalleryNormalHeader[\s\S]{0,500}onBack=\{onBack\}/);
  }
});

test('Android hardware bitmap crash fix, drag-only scrubber, drawer contrast, masonry toggle, and 7-screen UI alignment contracts hold', () => {
  const magneticCard = readProjectFile('src/components/MagneticCardContainer.tsx');
  assert.doesNotMatch(magneticCard, /react-native-svg/);
  assert.doesNotMatch(magneticCard, /<Svg\b/);
  assert.match(magneticCard, /LinearGradient/);
  assert.match(magneticCard, /Number\.isFinite/);
  assert.match(magneticCard, /function GyroSpecularHighlightInner/);

  const peekModal = readProjectFile('src/components/AssetPeekModal.tsx');
  assert.match(peekModal, /GestureHandlerRootView/);

  const scrubber = readProjectFile('src/components/GalleryFastScrubber.tsx');
  assert.match(scrubber, /pointerEvents="none"/);
  assert.match(scrubber, /beginExternalDrag/);
  assert.match(scrubber, /isPointInThumbHitArea/);

  const filterDrawer = readProjectFile('src/components/AssetFilterDrawer.tsx');
  assert.match(filterDrawer, /backgroundColor:\s*colors\.primary\.default/);
  assert.match(filterDrawer, /color:\s*colors\.text\.inverse/);

  const collection = readProjectFile('src/components/VirtualizedAssetCollection.tsx');
  assert.match(collection, /const layoutModeSignature = isJustified[\s\S]{0,240}masonry-\$\{densityTokens\.columns\}-\$\{useAnnotatedCard \? 'annotated' : 'pure'\}/);
  assert.match(collection, /const flashListKey =[\s\S]{0,160}collection-root/);
  assert.match(collection, /CellRendererComponent=\{AnimatedGalleryCell\}/);
  assert.match(collection, /computeMasonryEstimates/);
  assert.match(collection, /savedOffset\s*<=\s*16/);
  assert.match(collection, /manualActivation\(true\)/);
  assert.match(collection, /maintainVisibleContentPosition=\{\{\s*disabled:\s*true\s*\}\}/);
  assert.match(collection, /datasetResetKey/);
  assert.match(collection, /imageHeight:\s*aspect\.imageHeight/);
  assert.match(collection, /overflow:\s*'hidden'/);

  const pagedLoad = readProjectFile('src/hooks/usePagedScreenLoad.ts');
  assert.match(pagedLoad, /enabled\?: boolean/);
  const cursorHook = readProjectFile('src/hooks/useMediaCursorCollection.ts');
  assert.match(cursorHook, /enabled = true/);

  const aiHistory = readProjectFile('src/screens/AiHistoryScreen.tsx');
  assert.match(aiHistory, /emptyAiTrash/);
  assert.match(aiHistory, /onBack=\{onBack\}/);
  assert.match(aiHistory, /PersonalStealthCurtain/);

  const ipDetail = readProjectFile('src/screens/IpDetailScreen.tsx');
  assert.match(ipDetail, /RECENT_GRID_COLUMNS\s*=\s*3/);
  assert.match(ipDetail, /RECENT_GRID_MAX_ITEMS\s*=\s*9/);
  assert.match(ipDetail, /<ImmersivePageBackdrop/);
  assert.match(ipDetail, /<ImmersiveIpStickyHeader/);

  const moodboard = readProjectFile('src/components/CollectionMoodboardHeader.tsx');
  assert.match(moodboard, /numberOfLines=\{1\}/);
  assert.match(moodboard, /<MediaCountMeta/);
  assert.doesNotMatch(moodboard, /metaBlock/);

  const galleryToolbar = readProjectFile('src/components/GalleryToolbarRow.tsx');
  assert.match(galleryToolbar, /<LayoutMenuButton/);
  assert.match(galleryToolbar, /GallerySelectionModeActions/);

  const galleryScreens = [
    'src/screens/AllImagesScreen.tsx',
    'src/screens/GroupImagesScreen.tsx',
    'src/screens/FavoritesScreen.tsx',
    'src/screens/RecentViewedScreen.tsx',
    'src/screens/TagResultScreen.tsx',
    'src/screens/BatchManageImagesScreen.tsx',
  ];
  for (const screen of galleryScreens) {
    const src = readProjectFile(screen);
    assert.doesNotMatch(src, /<MasonryIcon|<GridIcon|<JustifiedIcon/, `${screen} must use LayoutMenuButton dropdown instead of legacy inline icons`);
    assert.doesNotMatch(src, /galleryHeaderStyles\.selectionModeTextButton/, `${screen} must use icon-only GallerySelectionActions instead of text pills`);
    assert.match(src, /<GalleryToolbarRow/, `${screen} must render shared GalleryToolbarRow`);
    assert.match(src, /cardPresentation=\{cardPresentation\}/, `${screen} must forward cardPresentation to VirtualizedAssetCollection`);
    assert.match(src, /imageHeight=\{renderCtx\?\.imageHeight\}/, `${screen} must forward explicit imageHeight to ThumbnailTile`);
  }

  const trashScreen = readProjectFile('src/screens/TrashScreen.tsx');
  assert.doesNotMatch(trashScreen, /<GalleryToolbarRow/, 'TrashScreen enforces fixed 4-column grid with top selection instead of toolbar row');
  assert.match(trashScreen, /grid:\s*4/);
  assert.match(trashScreen, /enablePinchDensity=\{false\}/);
  assert.match(trashScreen, /GallerySelectTriggerButton/);
});
