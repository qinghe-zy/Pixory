const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const pako = require('pako');

const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const rootDir = path.resolve(__dirname, '..');

function readProjectFile(relativePath) {
  return fs.readFileSync(path.join(rootDir, relativePath), 'utf8');
}

function buildTestPng({ width, height, colorType, pixels }) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  function makeChunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4); // Decoder skips CRC verification
    return Buffer.concat([len, typeBuf, data, crcBuf]);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = colorType; // 2=RGB, 6=RGBA, 0=Grayscale
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 1;
  const raw = Buffer.alloc(height * (1 + width * bpp));
  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * (1 + width * bpp);
    raw[rowOffset] = 0; // filter type None
    for (let x = 0; x < width; x += 1) {
      const px = pixels[(y * width + x) % pixels.length];
      const base = rowOffset + 1 + x * bpp;
      for (let c = 0; c < bpp; c += 1) {
        raw[base + c] = px[c];
      }
    }
  }
  const compressed = Buffer.from(pako.deflate(raw));
  return new Uint8Array(
    Buffer.concat([
      signature,
      makeChunk('IHDR', ihdr),
      makeChunk('IDAT', compressed),
      makeChunk('IEND', Buffer.alloc(0)),
    ]),
  );
}

test('extractDominantColorFromPngBytes accurately extracts chromatic and monochrome colors in pure JS', () => {
  const { extractDominantColorFromPngBytes } = loadTsModule('src/services/jsDominantColorFallback.ts', {
    'expo-file-system/legacy': {
      deleteAsync: async () => undefined,
    },
    'expo-image-manipulator': {
      SaveFormat: { PNG: 'png' },
      manipulateAsync: async () => ({ base64: null }),
    },
    pako,
  });

  // Solid crimson red RGB PNG
  const redPng = buildTestPng({ width: 4, height: 4, colorType: 2, pixels: [[220, 40, 40]] });
  const redResult = extractDominantColorFromPngBytes(redPng);
  assert.ok(redResult);
  assert.equal(redResult.hex, '#DC2828');
  assert.ok(redResult.hue === 0 || redResult.hue >= 355 || redResult.hue <= 5);

  // Solid cobalt blue RGBA PNG with semi-transparent + opaque pixels
  const bluePng = buildTestPng({
    width: 4,
    height: 4,
    colorType: 6,
    pixels: [[30, 100, 230, 255]],
  });
  const blueResult = extractDominantColorFromPngBytes(bluePng);
  assert.ok(blueResult);
  assert.equal(blueResult.hex, '#1E64E6');
  assert.ok(blueResult.hue >= 210 && blueResult.hue <= 228);

  // Grayscale PNG -> monochrome (-1 hue)
  const grayPng = buildTestPng({ width: 4, height: 4, colorType: 0, pixels: [[128]] });
  const grayResult = extractDominantColorFromPngBytes(grayPng);
  assert.ok(grayResult);
  assert.equal(grayResult.hue, -1);
  assert.equal(grayResult.hex, '#808080');
});

test('masonryLayout protects minimum short-edge and tile area without inverting landscape proportions', () => {
  const {
    resolveMasonryAspectInfo,
    MASONRY_MIN_CARD_HEIGHT,
    MASONRY_MIN_SHORT_EDGE_3COL,
    MASONRY_MIN_SHORT_EDGE_4COL,
    MASONRY_MIN_TILE_AREA,
  } = loadTsModule('src/utils/masonryLayout.ts');

  const fourColWide = resolveMasonryAspectInfo(2560, 1080, {
    columnWidth: 86,
    gap: 1,
    columns: 4,
    maxHeightRatio: 1.4,
    allowPanoramaSpan: false,
  });
  assert.ok(fourColWide.imageHeight >= MASONRY_MIN_SHORT_EDGE_4COL);
  assert.ok(fourColWide.cardWidth * fourColWide.imageHeight >= MASONRY_MIN_TILE_AREA);
  assert.ok(fourColWide.imageHeight < fourColWide.cardWidth, 'landscape tile must remain wider than tall');

  const threeColWide = resolveMasonryAspectInfo(1920, 1080, {
    columnWidth: 120,
    gap: 1,
    columns: 3,
    maxHeightRatio: 1.75,
    allowPanoramaSpan: false,
  });
  assert.ok(threeColWide.imageHeight >= MASONRY_MIN_SHORT_EDGE_3COL);
  assert.ok(threeColWide.cardWidth * threeColWide.imageHeight >= MASONRY_MIN_TILE_AREA);

  const twoColWide = resolveMasonryAspectInfo(1920, 1080, {
    columnWidth: 180,
    gap: 1,
    columns: 2,
    maxHeightRatio: 2.0,
    allowPanoramaSpan: false,
  });
  assert.ok(twoColWide.imageHeight >= MASONRY_MIN_CARD_HEIGHT);
});

test('globalViewState isolates lastViewedAssetId between normal and personal spaces', () => {
  const {
    getLastViewedAssetId,
    setLastViewedAssetId,
    clearLastViewedAssetId,
    useIsLastViewedAsset,
    globalViewState,
  } = loadTsModule('src/services/globalViewState.ts', {
    react: { useSyncExternalStore: (_sub, getSnap) => getSnap() },
  });

  clearLastViewedAssetId();
  setLastViewedAssetId('normal', 101);
  setLastViewedAssetId('personal', 202);
  assert.equal(getLastViewedAssetId('normal'), 101);
  assert.equal(getLastViewedAssetId('personal'), 202);
  assert.equal(globalViewState.lastViewedImageId, 202);
  assert.equal(useIsLastViewedAsset('normal', 101), true);
  assert.equal(useIsLastViewedAsset('normal', 102), false);
  assert.equal(useIsLastViewedAsset('normal', 202), false);
  assert.equal(useIsLastViewedAsset('personal', 202), true);
  assert.equal(useIsLastViewedAsset('personal', 101), false);

  clearLastViewedAssetId('personal');
  assert.equal(getLastViewedAssetId('personal'), null);
  assert.equal(getLastViewedAssetId('normal'), 101);
  assert.equal(useIsLastViewedAsset('personal', 202), false);
  assert.equal(useIsLastViewedAsset('normal', 101), true);

  for (const screenRelPath of [
    'src/screens/AllImagesScreen.tsx',
    'src/screens/GlobalAssetWorkspaceScreen.tsx',
    'src/screens/GroupImagesScreen.tsx',
    'src/screens/FavoritesScreen.tsx',
    'src/screens/RecentViewedScreen.tsx',
    'src/screens/TagResultScreen.tsx',
  ]) {
    const src = readProjectFile(screenRelPath);
    assert.doesNotMatch(
      src,
      /useLastViewedAssetId/,
      `${screenRelPath} must delegate last-viewed bookmark subscription to leaf components`,
    );
  }
});

test('IP asset module UX, privacy, viewer landscape, organize, and search contracts hold', () => {
  // 1. IpDetailScreen: shield outside ScreenScaffold, fixed 3x3 grid, full IP viewer context
  const ipDetail = readProjectFile('src/screens/IpDetailScreen.tsx');
  assert.doesNotMatch(ipDetail, /type:\s*'import-batch'/);
  assert.match(ipDetail, /type:\s*'ip-all',\s*ipId,\s*filter:\s*\{\s*type:\s*'all'\s*\},\s*orderBy:\s*'createdAtDesc',\s*space/);
  assert.match(ipDetail, /AssetPeekModal/);

  // 2. VirtualizedAssetCollection: right-side scrubber disabled by default & native vertical bar hidden
  const collection = readProjectFile('src/components/VirtualizedAssetCollection.tsx');
  assert.match(collection, /enableFastScrubber = false/);
  assert.match(collection, /showsVerticalScrollIndicator=\{false\}/);
  assert.match(collection, /lastViewedImageId/);

  // 3. ChromaticRibbon: no legacy unsupported client warning text
  const ribbon = readProjectFile('src/components/ChromaticRibbon.tsx');
  assert.doesNotMatch(ribbon, /当前客户端未启用端侧自动取色/);

  // 4. AssetPeekModal: original image display, transparent PNG thumb unmount, no duplicate dimLabel, monospace placard
  const peek = readProjectFile('src/components/AssetPeekModal.tsx');
  assert.match(peek, /image\.originalFileUri/);
  assert.match(peek, /loadedOriginalUri !== primaryDisplayUri/);
  assert.doesNotMatch(peek, /dimLabel/);
  assert.match(peek, /setLastViewedAssetId/);

  // 4b. JS color fallback immediately deletes temp PNG cache (privacy & disk hygiene)
  const jsColor = readProjectFile('src/services/jsDominantColorFallback.ts');
  assert.match(jsColor, /FileSystem\.deleteAsync\(tempUri,\s*\{\s*idempotent:\s*true\s*\}\)/);

  // 5. ImageViewerScreen: landscape mode with guaranteed portrait restoration & rotation index lock
  const viewer = readProjectFile('src/screens/ImageViewerScreen.tsx');
  const hudOverlay = readProjectFile('src/components/viewer/ViewerHudOverlay.tsx');
  assert.match(viewer, /expo-screen-orientation/);
  assert.match(viewer, /OrientationLock\.LANDSCAPE/);
  assert.match(viewer, /OrientationLock\.PORTRAIT_UP/);
  assert.match(viewer, /orientationAnchorIndexRef/);
  assert.match(viewer, /suppressViewableUntilRef/);
  assert.match(hudOverlay, /phone-landscape-outline/);
  assert.match(viewer, /setLastViewedAssetId/);

  // 6. Privacy space masking: background-only (no foreground !hasFocus blur) + API 33+ recents screenshot disable
  for (const mainActivityPath of [
    'android/app/src/main/java/com/pixory/app/MainActivity.kt',
    'plugins/pixory-android-intents/templates/app/src/main/java/com/pixory/app/MainActivity.kt',
  ]) {
    const kt = readProjectFile(mainActivityPath);
    assert.doesNotMatch(kt, /FLAG_SECURE/);
    assert.doesNotMatch(kt, /onWindowFocusChanged/);
    assert.match(kt, /setRecentsScreenshotEnabled\(!enabled\)/);
    assert.match(kt, /sPersonalRecentsBlurEnabled && isActivityPaused/);
  }
  const curtain = readProjectFile('src/components/PersonalStealthCurtain.tsx');
  assert.match(curtain, /nextState === 'background'/);
  assert.match(curtain, /nextState === 'active'/);
  assert.doesNotMatch(curtain, /'inactive'/);

  // 7. Organize Groups/Tags & Global Search video/image routing
  const globalGroups = readProjectFile('src/screens/GlobalGroupsScreen.tsx');
  assert.doesNotMatch(globalGroups, /onCreateIp=\{onCreateFirstIp\}/);
  assert.match(globalGroups, /新建 IP/);
  assert.match(globalGroups, /新建分组/);

  const tagsOverview = readProjectFile('src/screens/TagsOverviewScreen.tsx');
  assert.match(tagsOverview, /SearchStyleTagCard/);
  assert.match(tagsOverview, /columnWrapperStyle=\{styles\.tagRow\}/);

  const search = readProjectFile('src/screens/GlobalSearchScreen.tsx');
  assert.match(search, /SearchStyleTagCard/);
  assert.match(search, /asset\.mediaType === 'video'/);
  assert.match(search, /coverThumbnailFileUri/);
  assert.doesNotMatch(search, /item\.mediaType === 'video' \? 'MP4' : 'PNG'/);

  const app = readProjectFile('App.tsx');
  assert.match(app, /onOpenImage=\{openImageViewer\}/);
  assert.match(app, /clearLastViewedAssetId\('personal'\)/);
  assert.match(app, /<PersonalStealthCurtain/);
});

test('extractDominantColorJs decodes base64 PNG via static lookup table and cleans temp file', async () => {
  const deletedUris = [];
  const greenPng = buildTestPng({ width: 4, height: 4, colorType: 2, pixels: [[40, 200, 70]] });
  const base64Png = Buffer.from(greenPng).toString('base64');

  const { extractDominantColorJs } = loadTsModule('src/services/jsDominantColorFallback.ts', {
    'expo-file-system/legacy': {
      deleteAsync: async (uri) => {
        deletedUris.push(uri);
      },
    },
    'expo-image-manipulator': {
      SaveFormat: { PNG: 'png' },
      manipulateAsync: async () => ({
        uri: 'file:///cache/tmp-color-probe.png',
        base64: base64Png,
      }),
    },
    pako,
  });

  const color = await extractDominantColorJs('file:///mock/thumb.jpg');
  assert.ok(color);
  assert.equal(color.hex, '#28C846');
  assert.ok(color.hue >= 120 && color.hue <= 140);
  assert.deepEqual(deletedUris, ['file:///cache/tmp-color-probe.png']);

  // Also verify unpadded Base64 and data-URI prefix handling
  const unpaddedBase64 = base64Png.replace(/=+$/, '');
  const { extractDominantColorJs: extractUnpadded } = loadTsModule('src/services/jsDominantColorFallback.ts', {
    'expo-file-system/legacy': { deleteAsync: async () => undefined },
    'expo-image-manipulator': {
      SaveFormat: { PNG: 'png' },
      manipulateAsync: async () => ({
        uri: 'file:///cache/tmp-unpadded.png',
        base64: `data:image/png;base64,${unpaddedBase64}`,
      }),
    },
    pako,
  });
  const unpaddedColor = await extractUnpadded('file:///mock/thumb-unpadded.jpg');
  assert.ok(unpaddedColor);
  assert.equal(unpaddedColor.hex, '#28C846');
});

test('colorExtractionService batches SQLite writes, tracks exhausted state, and resets on import', async () => {
  let findCalls = 0;
  let dataEpoch = 0;
  const batchWrites = [];
  const candidatesQueue = [
    [
      { id: 1, thumbnailFileUri: 'file:///a.jpg', coverThumbnailFileUri: null, originalFileUri: 'file:///a-orig.jpg' },
      { id: 2, thumbnailFileUri: 'file:///b.jpg', coverThumbnailFileUri: null, originalFileUri: 'file:///b-orig.jpg' },
    ],
  ];

  const service = loadTsModule('src/services/colorExtractionService.ts', {
    '../database': {
      imageRepository: {
        findAssetsMissingDominantColor: async () => {
          findCalls += 1;
          return candidatesQueue.shift() ?? [];
        },
        updateDominantColorsBatch: async (_db, entries) => {
          batchWrites.push(entries);
          return entries.length;
        },
        updateDominantColor: async () => {
          throw new Error('backfill should use batch write instead of per-item updateDominantColor');
        },
      },
      isDatabaseSpaceActive: () => true,
      runWithDatabaseSpace: async (_space, fn) => fn({}),
    },
    '../native/pixoryMediaModule': {
      hasDominantColorSupport: () => true,
      hasNativeDominantColorSupport: () => false,
      computeImageDominantColor: async (uri) =>
        uri.includes('a.jpg') ? { hex: '#DC2828', hue: 0 } : null,
    },
    '../utils/scrollState': {
      globalScrollState: { isScrolling: false, lastScrollEndedAt: 0 },
    },
    './dataEpochService': {
      getDataEpoch: () => dataEpoch,
    },
  });

  service.resetColorBackfillExhausted('normal');
  const updated = await service.backfillMissingImageColors('normal', 6, 2, {
    itemYieldMs: 1,
    batchYieldMs: 1,
  });

  assert.equal(updated, 1);
  assert.equal(batchWrites.length, 1, 'should write entire batch in one SQLite batch call');
  assert.deepEqual(batchWrites[0], [
    { id: 1, dominantHex: '#DC2828', dominantHue: 0 },
    { id: 2, dominantHex: null, dominantHue: -2 },
  ]);
  assert.equal(service.isColorBackfillExhausted('normal'), true);

  // Subsequent backfill while exhausted must short-circuit without hitting SQLite
  const prevFindCalls = findCalls;
  const secondRun = await service.backfillMissingImageColors('normal', 6, 2, {
    itemYieldMs: 1,
    batchYieldMs: 1,
  });
  assert.equal(secondRun, 0);
  assert.equal(findCalls, prevFindCalls);

  // Bumping mediaColorInput epoch (e.g. restore/backup/migration) automatically clears exhausted state
  dataEpoch += 1;
  assert.equal(service.isColorBackfillExhausted('normal'), false);

  // Explicit reset also clears exhausted state
  service.resetColorBackfillExhausted('normal');
  assert.equal(service.isColorBackfillExhausted('normal'), false);
});

test('IpDetailScreen recent 3x3 layout and gallery performance optimizations hold', () => {
  // 1. IpDetailScreen uses explicit non-wrapping 3-column rows (never flexWrap + windowWidth subtraction)
  const ipDetail = readProjectFile('src/screens/IpDetailScreen.tsx');
  assert.match(ipDetail, /recentGridRows/);
  assert.match(ipDetail, /recentGridRow:\s*\{\s*flexDirection:\s*'row',\s*width:\s*'100%'/);
  assert.match(ipDetail, /recentGridCell:\s*\{\s*aspectRatio:\s*1,\s*flex:\s*1,\s*minWidth:\s*0/);
  assert.doesNotMatch(ipDetail, /recentGridTileSize/);

  // 2. VirtualizedAssetCollection avoids scrubber state churn when disabled & stabilizes cell ref callbacks without leaks
  const collection = readProjectFile('src/components/VirtualizedAssetCollection.tsx');
  assert.match(collection, /getCellRefCallback/);
  assert.match(collection, /cellRefCallbacksMapRef\.current\.delete\(imageId\)/);
  assert.match(collection, /if \(enableFastScrubber\) \{\s*setIsCollectionScrolling\(true\);/);
  assert.match(collection, /if \(enableFastScrubber\) \{\s*setContentHeight\(h\);/);
  assert.match(collection, /if \(enableFastScrubber\) \{\s*setViewportHeight\(nextHeight\);/);

  // 3. SecureImage is memoized and resets failedUri on URI/space change or load
  const secureImage = readProjectFile('src/components/SecureImage.tsx');
  assert.match(secureImage, /export const SecureImage = memo\(/);
  assert.match(secureImage, /setFailedUri\(\(prev\) => \(prev && prev !== trimmedUri \? null : prev\)\)/);

  // 4. AssetDetailRow is memoized & useScreenLoad supports enabled option
  const detailRow = readProjectFile('src/components/AssetDetailRow.tsx');
  assert.match(detailRow, /export const AssetDetailRow = memo\(/);
  const screenLoad = readProjectFile('src/hooks/useScreenLoad.ts');
  assert.match(screenLoad, /enabled\?: boolean/);
  assert.match(screenLoad, /if \(!enabled\)/);

  // 5. Gallery screens use idle color scheduler, namespaced keys, hoisted selectableMediaTypes & merged single-pass breakdown
  for (const screenPath of [
    'src/screens/AllImagesScreen.tsx',
    'src/screens/GroupImagesScreen.tsx',
    'src/screens/TagResultScreen.tsx',
    'src/screens/FavoritesScreen.tsx',
    'src/screens/RecentViewedScreen.tsx',
  ]) {
    const src = readProjectFile(screenPath);
    assert.match(src, /scheduleIdleColorBackfill/, `${screenPath} should use idle color scheduler`);
    assert.doesNotMatch(src, /backfillMissingImageColors\(/, `${screenPath} must not eagerly run backfill on mount`);
    assert.match(src, /selectedIdSet/, `${screenPath} should use O(1) Set lookup for selection`);
    assert.match(src, /SELECTABLE_MEDIA_TYPES/, `${screenPath} should hoist selectableMediaTypes`);
  }

  const groupImages = readProjectFile('src/screens/GroupImagesScreen.tsx');
  assert.match(groupImages, /includeMediaTypeBreakdown:\s*true/);
  assert.doesNotMatch(groupImages, /GroupImagesScreenMediaCounts/);
  assert.match(groupImages, /unfilteredCoverCacheRef/);

  const tagResult = readProjectFile('src/screens/TagResultScreen.tsx');
  assert.match(tagResult, /includeMediaTypeBreakdown:\s*true/);
  assert.doesNotMatch(tagResult, /TagResultScreenMediaCounts/);
  assert.match(tagResult, /findRecentCoverUrisByTagId/);

  // 6. Organize screens memoize scroll handlers, isolate cache keys, protect privacy modals, and keep SearchBar mounted
  const globalGroups = readProjectFile('src/screens/GlobalGroupsScreen.tsx');
  assert.match(globalGroups, /const scrollHandlers = useMemo\(\(\) => createScrollHandlers\(\), \[\]\)/);
  assert.match(globalGroups, /const GlobalGroupCard = memo\(/);
  assert.match(globalGroups, /removeClippedSubviews=\{Platform\.OS === 'android'\}/);
  assert.match(globalGroups, /GlobalGroupsScreen:groups/);
  assert.match(globalGroups, /sortable=\{false\}/);

  const groupOverview = readProjectFile('src/screens/GroupOverviewScreen.tsx');
  assert.match(groupOverview, /GroupOverviewScreen:groups/);

  const tagsOverview = readProjectFile('src/screens/TagsOverviewScreen.tsx');
  assert.match(tagsOverview, /const scrollHandlers = useMemo\(\(\) => createScrollHandlers\(\), \[\]\)/);
  assert.match(tagsOverview, /removeClippedSubviews=\{Platform\.OS === 'android'\}/);
  assert.match(tagsOverview, /TagsOverviewScreen:tags/);
  assert.match(tagsOverview, /loading=\{false\}/);
  assert.match(tagsOverview, /MemoTagCardItem/);
});
