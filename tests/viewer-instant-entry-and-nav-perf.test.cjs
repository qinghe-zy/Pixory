const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const rootDir = path.resolve(__dirname, '..');

function readProjectFile(relativePath) {
  return fs.readFileSync(path.join(rootDir, relativePath), 'utf8');
}

test('P1 root tab switching synchronizes StrictPager spring with dock and isolates all 5 root tabs via React.memo', () => {
  const strictPager = readProjectFile('src/components/StrictPager.tsx');
  const app = readProjectFile('App.tsx');
  const home = readProjectFile('src/screens/HomeLibraryScreen.tsx');
  const organize = readProjectFile('src/screens/OrganizeScreen.tsx');
  const imHome = readProjectFile('src/im/screens/ImHomeScreen.tsx');
  const aiHome = readProjectFile('src/screens/AiHomeScreen.tsx');
  const me = readProjectFile('src/screens/MeScreen.tsx');

  // StrictPager shares ROOT_PAGER_SPRING, bidirectional targetIndexSV, useWindowDimensions width sync, OS-cancel snapback, and React.memo
  assert.match(strictPager, /export const ROOT_PAGER_SPRING = \{/);
  assert.match(strictPager, /targetIndexSV\?: SharedValue<number>/);
  assert.match(strictPager, /targetIndexSV\.value = targetIndex/);
  assert.match(strictPager, /\.onFinalize\(\(_event, success\)/);
  assert.match(strictPager, /useWindowDimensions\(\)/);
  assert.match(strictPager, /export const StrictPager = memo\(/);

  // App.tsx drives UI-thread spring synchronously in switchRootTab and puts setRenderedTabs inside startTransition
  assert.match(app, /rootPagerTargetIndexSV/);
  assert.match(app, /globalScrollOffset\.value = withSpring\(-targetIndex \* swRef\.current, ROOT_PAGER_SPRING\)/);
  assert.match(app, /startTransition\(\(\) => \{\s*setRouteStack\(\[\{ name: 'root', tab \}\]\);[\s\S]{0,220}setRenderedTabs/);
  // No 140ms swipe mount delay
  assert.doesNotMatch(app, /140\s*\)\s*;[\s\S]{0,60}setRenderedTabs/);

  // All 5 root tabs wrapped in memo
  assert.match(home, /export const HomeLibraryScreen = memo\(/);
  assert.match(organize, /export const OrganizeScreen = memo\(/);
  assert.match(imHome, /export const ImHomeScreen = memo\(/);
  assert.match(aiHome, /export const AiHomeScreen = memo\(/);
  assert.match(me, /export const MeScreen = memo\(/);
});

test('P2 image viewer instant entry uses sync calibrated Hero rect, Frame-0 initialImage seed, and lazy modals', () => {
  const virtualized = readProjectFile('src/components/VirtualizedAssetCollection.tsx');
  const openHelper = readProjectFile('src/navigation/openViewerFromGallery.ts');
  const readerHook = readProjectFile('src/hooks/useImageReaderData.ts');
  const viewer = readProjectFile('src/screens/ImageViewerScreen.tsx');
  const pager = readProjectFile('src/components/viewer/ViewerHorizontalPager.tsx');
  const ipDetail = readProjectFile('src/screens/IpDetailScreen.tsx');

  // Sync rect uses exact sample-cell algebraic calibration + header height invalidation + cell reuse guard
  assert.match(virtualized, /getAssetRectSync/);
  assert.match(virtualized, /listViewportRef/);
  assert.match(virtualized, /cellCalibrationRef/);
  assert.match(virtualized, /handleListHeaderLayout/);
  assert.match(virtualized, /sampleView\.measureInWindow\(/);
  assert.match(openHelper, /getAssetRectSync\?\.\(imageId\)/);

  // Reader hook seeds Frame 0 with initialImage, caches orderedIds, and hydrates small radius (6)
  assert.match(readerHook, /INITIAL_HYDRATE_RADIUS = 6/);
  assert.match(readerHook, /initialImage\?: ImageListItem \| null/);
  assert.match(readerHook, /getMediaReaderOrderedIdsSession\(/);

  // Viewer renders pager immediately from cached prefs, uses useLayoutEffect for zero-flash seed merge, defers neighbor slots, and lazy-mounts overlays
  assert.match(viewer, /getCachedImageViewerPreferencesSync\(\)/);
  assert.match(viewer, /deferNeighbors=\{!entryHeroArrived && !entryFirstFramePainted\}/);
  assert.match(viewer, /<LazyMountedOverlay/);
  assert.match(pager, /deferNeighbors\?: boolean/);
  assert.match(pager, /useLayoutEffect\(\(\) => \{/);
  assert.match(ipDetail, /<LazyMountedOverlay/);
});

test('mediaExperiencePreferences caches ImageViewerPreferences in memory after first load/save', async () => {
  let reads = 0;
  let stored = null;
  const prefsMod = loadTsModule('src/services/mediaExperiencePreferences.ts', {
    'expo-file-system/legacy': {
      documentDirectory: 'file:///mock-doc/',
      EncodingType: { UTF8: 'utf8' },
      getInfoAsync: async () => ({ exists: stored !== null }),
      readAsStringAsync: async () => {
        reads += 1;
        return stored;
      },
      makeDirectoryAsync: async () => {},
      writeAsStringAsync: async (_uri, content) => {
        stored = content;
      },
    },
  });

  // Before preload, sync getter returns default fallback
  const initialSync = prefsMod.getCachedImageViewerPreferencesSync();
  assert.equal(initialSync.readerMode, 'horizontal-ltr');
  assert.equal(initialSync.showFilmstrip, false);

  // Save updates memory cache immediately
  await prefsMod.saveImageViewerPreferences({
    ...initialSync,
    showFilmstrip: true,
    fitMode: 'width',
  });
  assert.equal(prefsMod.getCachedImageViewerPreferencesSync().showFilmstrip, true);
  assert.equal(prefsMod.getCachedImageViewerPreferencesSync().fitMode, 'width');

  // Subsequent load returns cached preferences without re-reading disk
  const readsBefore = reads;
  const loaded = await prefsMod.loadImageViewerPreferences();
  assert.equal(loaded.showFilmstrip, true);
  assert.equal(reads, readsBefore);
});

test('LazyMountedOverlay stays unmounted until visible=true and preserves exit animation window before unmounting', () => {
  const lazySrc = readProjectFile('src/components/LazyMountedOverlay.tsx');
  assert.match(lazySrc, /DEFAULT_UNMOUNT_DELAY_MS = 260/);
  assert.match(lazySrc, /onCloseComplete\?: \(\) => void/);
  assert.match(lazySrc, /if \(!visible && !keepMounted\) \{\s*return null;\s*\}/);
  assert.match(lazySrc, /setTimeout\(\(\) => \{\s*setKeepMounted\(false\);/);
  assert.match(lazySrc, /clearTimeout\(timer\)/);
});

test('code-review hardening: IM background/wakeup/settings write paths mark dirty and useScreenLoad resets loading across scope change', () => {
  const bgStream = readProjectFile('src/im/services/imBackgroundStreamService.ts');
  const wakeup = readProjectFile('src/im/services/imWakeupGenerationService.ts');
  const imSettings = readProjectFile('src/im/repository/imSettingsRepository.ts');
  const screenLoad = readProjectFile('src/hooks/useScreenLoad.ts');
  const app = readProjectFile('App.tsx');

  assert.match(bgStream, /markImThreadsMutated\(space\)/);
  assert.match(wakeup, /markImThreadsMutated\(space\)/);
  assert.match(imSettings, /markImThreadsMutated\(space\)/);
  assert.match(screenLoad, /lastAppliedScopeKeyRef/);
  assert.match(screenLoad, /setIsLoading\(!canKeepPrev\)/);
  assert.match(app, /space === 'normal' \|\| space === 'personal'/);
});

test('perfMetrics exposes dev-only quantitative instrumentation hooks', () => {
  const perf = loadTsModule('src/utils/perfMetrics.ts');
  assert.equal(typeof perf.perfMarkTabSwitchStart, 'function');
  assert.equal(typeof perf.perfRecordRootTabRender, 'function');
  assert.equal(typeof perf.perfMarkViewerOpenStart, 'function');
  assert.equal(typeof perf.perfMarkViewerFirstFrame, 'function');
  assert.equal(typeof perf.perfMarkPersonalUnlockStart, 'function');
  assert.equal(typeof perf.perfMarkPersonalMePainted, 'function');
  assert.equal(typeof perf.perfMarkBackNavStart, 'function');
  assert.equal(typeof perf.perfRecordBackNavQuery, 'function');
  assert.equal(typeof perf.perfRecordBackNavSkeleton, 'function');
});
