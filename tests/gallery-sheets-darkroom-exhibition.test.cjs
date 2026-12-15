const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const rootDir = path.resolve(__dirname, '..');
const readProjectFile = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

const {
  GALLERY_SORT_DIMENSIONS,
  resolveSortDimensionState,
  selectOrToggleSortDimension,
  formatSortTriggerParts,
} = loadTsModule('src/utils/gallerySortMenu.ts');

const mockExpoDeps = {
  'expo-file-system/legacy': {
    EncodingType: { Base64: 'base64', UTF8: 'utf8' },
    readAsStringAsync: async () => '',
    deleteAsync: async () => undefined,
  },
  'expo-image-manipulator': {
    SaveFormat: { PNG: 'png' },
    manipulateAsync: async () => ({ uri: '' }),
  },
};

const {
  buildBacklitSlideGlowSpec,
} = loadTsModule('src/services/imagePaletteService.ts', mockExpoDeps);

const {
  EXHIBITION_FINISH_ORDER,
  EXHIBITION_FINISH_SPECS,
  EXHIBITION_INTERVAL_OPTIONS,
  buildExhibitionPlaylist,
  computeExhibitionFrameBox,
  computeBurnInOffset,
  resolveExhibitionCrossfadeMs,
  resolveExhibitionPreloadFailsafeMs,
} = loadTsModule('src/utils/exhibitionPlaylist.ts', mockExpoDeps);

test('gallerySortMenu decouples 7 dimensions from direction, toggles selected direction, and keeps chroma non-directional', () => {
  assert.equal(GALLERY_SORT_DIMENSIONS.length, 7);
  assert.deepEqual(
    GALLERY_SORT_DIMENSIONS.map((d) => d.label),
    ['来源', '查看时间', '导入时间', '更新时间', '名称', '文件大小', '色彩光谱'],
  );

  // Selecting an inactive dimension adopts its natural default direction
  assert.equal(selectOrToggleSortDimension('createdAtDesc', 'source'), 'sourceOrderAsc');
  assert.equal(selectOrToggleSortDimension('sourceOrderAsc', 'fileSize'), 'fileSizeDesc');
  assert.equal(selectOrToggleSortDimension('sourceOrderAsc', 'filename'), 'filenameAsc');

  // Re-tapping an already-selected directional dimension flips asc <-> desc
  assert.equal(selectOrToggleSortDimension('sourceOrderAsc', 'source'), 'sourceOrderDesc');
  assert.equal(selectOrToggleSortDimension('sourceOrderDesc', 'source'), 'sourceOrderAsc');
  assert.equal(selectOrToggleSortDimension('lastViewedAtDesc', 'lastViewed'), 'lastViewedAtAsc');
  assert.equal(selectOrToggleSortDimension('updatedAtDesc', 'updated'), 'updatedAtAsc');
  assert.equal(selectOrToggleSortDimension('fileSizeDesc', 'fileSize'), 'fileSizeAsc');
  assert.equal(selectOrToggleSortDimension('filenameAsc', 'filename'), 'filenameDesc');

  // Chroma spectrum is non-directional and stays chromaAsc on repeat tap
  assert.equal(selectOrToggleSortDimension('createdAtDesc', 'chroma'), 'chromaAsc');
  assert.equal(selectOrToggleSortDimension('chromaAsc', 'chroma'), 'chromaAsc');
  assert.equal(resolveSortDimensionState('chromaAsc').direction, null);

  // Trigger formatting produces crisp short labels + arrows
  assert.deepEqual(formatSortTriggerParts('sourceOrderDesc'), {
    label: '来源',
    arrow: '↓',
    directionLabel: '降序',
  });
  assert.deepEqual(formatSortTriggerParts('filenameAsc'), {
    label: '名称',
    arrow: '↑',
    directionLabel: '升序',
  });
  assert.deepEqual(formatSortTriggerParts('chromaAsc'), {
    label: '色彩光谱',
    arrow: null,
    directionLabel: null,
  });
});

test('buildBacklitSlideGlowSpec keeps perimeter alpha strictly in 8%–12% and handles dark, neon, null, and monochrome inputs', () => {
  for (const hex of ['#FF2244', '#1E88E5', '#000000', '#FFFFFF', '#080808', null, 'invalid']) {
    const spec = buildBacklitSlideGlowSpec(hex);
    assert.ok(
      spec.innerHaloAlpha >= 0.08 && spec.innerHaloAlpha <= 0.12,
      `Expected innerHaloAlpha within 0.08..0.12 for ${String(hex)}, got ${spec.innerHaloAlpha}`,
    );
    assert.match(spec.glowHex, /^#[0-9A-F]{6}$/);
    assert.match(spec.hairlineRgba, /^rgba\(\d+, \d+, \d+, 0\.\d+\)$/);
    assert.match(spec.outerHaloRgba, /, 0\)$/);
  }

  // Monochrome inspection must produce neutral cool-white lightbox glow regardless of vibrant input
  const monoSpec = buildBacklitSlideGlowSpec('#FF0044', null, { monochrome: true });
  assert.deepEqual(monoSpec.rgb, [214, 224, 236]);
  assert.ok(monoSpec.innerHaloAlpha >= 0.08 && monoSpec.innerHaloAlpha <= 0.12);
});

test('exhibitionPlaylist filters videos, prioritizes favorites with automatic fallback, sorts chromatically, and computes 12% mat geometry', () => {
  const sample = [
    { id: 1, mediaType: 'image', isFavorite: false, originalFileUri: 'file:///1.jpg', dominantHex: '#2255FF', width: 1000, height: 1500 },
    { id: 2, mediaType: 'video', isFavorite: true, originalFileUri: 'file:///2.mp4', dominantHex: '#FF0000', width: 1920, height: 1080 },
    { id: 3, mediaType: 'image', isFavorite: true, originalFileUri: 'file:///3.jpg', dominantHex: '#E64A19', width: 1600, height: 900 },
    { id: 4, mediaType: 'image', isFavorite: false, originalFileUri: 'file:///4.jpg', dominantHex: '#43A047', width: 1200, height: 1200 },
    { id: 5, mediaType: 'image', isFavorite: true, originalFileUri: 'file:///5.jpg', dominantHex: '#F9A825', width: 800, height: 1200 },
  ];

  // Favorites-first filters out videos and uses only favorited images when present
  const favResult = buildExhibitionPlaylist(sample, {
    scopeMode: 'favorites-first',
    orderMode: 'curated',
    initialImageId: 5,
  });
  assert.deepEqual(favResult.items.map((x) => x.id), [3, 5]);
  assert.equal(favResult.initialIndex, 1);
  assert.equal(favResult.hasFavorites, true);
  assert.equal(favResult.usedFavoriteFallback, false);

  // Automatic fallback to all images when no favorites exist
  const noFavSample = sample.map((x) => ({ ...x, isFavorite: false }));
  const fallbackResult = buildExhibitionPlaylist(noFavSample, {
    scopeMode: 'favorites-first',
    orderMode: 'curated',
  });
  assert.deepEqual(fallbackResult.items.map((x) => x.id), [1, 3, 4, 5]);
  assert.equal(fallbackResult.hasFavorites, false);
  assert.equal(fallbackResult.usedFavoriteFallback, true);

  // Chromatic ordering returns all non-video images deterministically
  const chromaResult = buildExhibitionPlaylist(sample, {
    scopeMode: 'all',
    orderMode: 'chromatic',
  });
  assert.equal(chromaResult.items.length, 4);
  assert.ok(!chromaResult.items.some((x) => x.id === 2));

  // Shuffle anchors initialImageId to index 0
  const shuffleResult = buildExhibitionPlaylist(sample, {
    scopeMode: 'all',
    orderMode: 'shuffle',
    initialImageId: 4,
    shuffleSeed: 42,
  });
  assert.equal(shuffleResult.items[0].id, 4);
  assert.equal(shuffleResult.initialIndex, 0);

  // 12% museum mat framing adapts cleanly to both portrait and landscape viewports
  const portraitMat = computeExhibitionFrameBox(400, 840, 1200, 1600, true);
  assert.equal(portraitMat.matMargin, 48); // round(400 * 0.12)
  assert.ok(portraitMat.width <= 400 - 96);
  assert.ok(portraitMat.height <= 840 - 96);

  const landscapeMat = computeExhibitionFrameBox(840, 400, 1200, 1600, true);
  assert.equal(landscapeMat.matMargin, 48); // round(400 * 0.12)
  assert.ok(landscapeMat.height <= 400 - 96);

  // 4 museum finishes, 1s/3s rapid intervals with adaptive crossfade, & bounded OLED burn-in offset
  assert.deepEqual(EXHIBITION_FINISH_ORDER, ['pure-white', 'warm-paper', 'darkroom-backlit', 'obsidian-mat']);
  assert.deepEqual(EXHIBITION_INTERVAL_OPTIONS, [1, 3, 8, 12, 20, 30]);
  assert.ok(resolveExhibitionCrossfadeMs(1, false, false) < 1000);
  assert.ok(resolveExhibitionCrossfadeMs(3, false, false) < 3000);
  assert.equal(resolveExhibitionCrossfadeMs(12, false, false), 2200);
  assert.ok(resolveExhibitionPreloadFailsafeMs(1, false) <= 400);
  assert.equal(EXHIBITION_FINISH_SPECS['darkroom-backlit'].bg, '#050505');
  for (let i = 0; i < 16; i += 1) {
    const shift = computeBurnInOffset(i);
    assert.ok(Math.abs(shift.x) <= 2 && Math.abs(shift.y) <= 2);
  }
});

test('architectural contracts: matte sheets typography/no-blur, darkroom 1px glow, and Ambient Exhibition privacy/keep-awake guards', () => {
  const layoutSrc = readProjectFile('src/components/LayoutMenuButton.tsx');
  const sortSrc = readProjectFile('src/components/SortMenuButton.tsx');
  const toolbarSrc = readProjectFile('src/components/GalleryToolbarRow.tsx');
  const glowSrc = readProjectFile('src/components/viewer/BacklitSlideGlow.tsx');
  const exhibitionSrc = readProjectFile('src/components/viewer/AmbientExhibitionModal.tsx');
  const viewerSrc = readProjectFile('src/screens/ImageViewerScreen.tsx');
  const ipDetailSrc = readProjectFile('src/screens/IpDetailScreen.tsx');

  // Toolbar & sheets strictly enforce sans-serif + JetBrainsMono, zero serif/calligraphy, zero frosted glass overlay
  for (const src of [layoutSrc, sortSrc, toolbarSrc]) {
    const codeOnly = src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    assert.doesNotMatch(codeOnly, /GlassMenuOverlay|GlassPillOverlay/);
    assert.doesNotMatch(codeOnly, /typography\.family\.serif|Playfair|MaShanZheng|ZCOOL|DiaryKai|DiaryHandwriting/);
  }
  assert.match(layoutSrc, /typography\.family\.mono/);
  assert.match(sortSrc, /typography\.family\.mono/);

  // 1px BacklitSlideGlow uses unique useId() gradients and 1px hairline stroke
  assert.match(glowSrc, /useId\(\)/);
  assert.match(glowSrc, /strokeWidth=\{1\}/);

  // Ambient Exhibition enforces KeepAwake, orientation unlock/restore, Personal space AppState exit & stealth curtain
  assert.match(exhibitionSrc, /activateKeepAwakeAsync/);
  assert.match(exhibitionSrc, /deactivateKeepAwake/);
  assert.match(exhibitionSrc, /ScreenOrientation\.unlockAsync/);
  assert.match(exhibitionSrc, /AppState\.addEventListener/);
  assert.match(exhibitionSrc, /PersonalStealthCurtain/);
  // Code review hardening invariants: Android adaptive brightness restore, 2-image slot reuse, rapid swipe tracking, hydration preservation
  assert.match(exhibitionSrc, /restoreSystemBrightnessAsync/);
  assert.match(exhibitionSrc, /requestedIndexRef/);
  assert.match(exhibitionSrc, /slotImagesRef\.current\[targetSlot\]\?\.id === nextImg\.id/);
  assert.match(exhibitionSrc, /displayedImageIdRef/);
  assert.match(exhibitionSrc, /RNStatusBar\.setHidden\(false/);

  // Both ImageViewerScreen and IpDetailScreen mount AmbientExhibitionModal, and viewer snapshots pre-exhibition orientation
  assert.match(viewerSrc, /<AmbientExhibitionModal/);
  assert.match(viewerSrc, /preExhibitionLandscapeRef/);
  assert.match(ipDetailSrc, /<AmbientExhibitionModal/);

  // Bottom sheets remain scrollable in compact landscape viewports, and Layout excludes legacy detail/list option
  assert.match(layoutSrc, /<ScrollView/);
  assert.match(sortSrc, /<ScrollView/);
  assert.doesNotMatch(layoutSrc, /mode:\s*'detail'/);
});
