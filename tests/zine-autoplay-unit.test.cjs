const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  ZINE_AUTOPLAY_INTERVALS,
  ZINE_AUTOPLAY_DEFAULT_S,
  ZINE_IMAGE_READY_FALLBACK_MS,
  ZINE_CHROME_AUTOHIDE_MS,
  normalizeZineAutoPlayInterval,
  resolveNextAutoPlayStep,
  shouldPauseAutoPlay,
} = loadTsModule('src/utils/zineAutoPlay.ts');

const projectRoot = path.resolve(__dirname, '..');
function readProjectFile(relPath) {
  return fs.readFileSync(path.join(projectRoot, relPath), 'utf8');
}

test('zineAutoPlay exports supported intervals and default timing constants', () => {
  assert.deepEqual(ZINE_AUTOPLAY_INTERVALS, [1, 3, 5, 8]);
  assert.equal(ZINE_AUTOPLAY_DEFAULT_S, 3);
  assert.equal(ZINE_IMAGE_READY_FALLBACK_MS, 600);
  assert.equal(ZINE_CHROME_AUTOHIDE_MS, 2500);

  for (const sec of [1, 3, 5, 8]) {
    assert.equal(normalizeZineAutoPlayInterval(sec), sec);
  }
  for (const invalid of [0, 2, 4, 10, -1, NaN, null, undefined, '5']) {
    assert.equal(normalizeZineAutoPlayInterval(invalid), ZINE_AUTOPLAY_DEFAULT_S);
  }
});

test('resolveNextAutoPlayStep stops cleanly at the last page without looping', () => {
  assert.deepEqual(resolveNextAutoPlayStep(0, 1), { action: 'stop' });
  assert.deepEqual(resolveNextAutoPlayStep(-1, 5), { action: 'stop' });
  assert.deepEqual(resolveNextAutoPlayStep(0, 5), { action: 'advance', nextIndex: 1 });
  assert.deepEqual(resolveNextAutoPlayStep(3, 5), { action: 'advance', nextIndex: 4 });
  assert.deepEqual(resolveNextAutoPlayStep(4, 5), { action: 'stop' });
  assert.deepEqual(resolveNextAutoPlayStep(7, 5), { action: 'stop' });
});

test('shouldPauseAutoPlay enforces full exhibition safety matrix', () => {
  const clearState = {
    visible: true,
    isLoading: false,
    isPageFlipped: false,
    isFocusedImageOpen: false,
    isExportModalOpen: false,
    isAppActive: true,
    isRouteFocused: true,
    isGestureActive: false,
    isPopoverOpen: false,
    isPageTurnAnimating: false,
  };
  assert.equal(shouldPauseAutoPlay(clearState), false);

  const blockers = [
    { visible: false },
    { isLoading: true },
    { isPageFlipped: true },
    { isFocusedImageOpen: true },
    { isExportModalOpen: true },
    { isAppActive: false },
    { isRouteFocused: false },
    { isGestureActive: true },
    { isPopoverOpen: true },
    { isPageTurnAnimating: true },
  ];
  for (const patch of blockers) {
    assert.equal(
      shouldPauseAutoPlay({ ...clearState, ...patch }),
      true,
      `Expected pause for blocker ${JSON.stringify(patch)}`,
    );
  }
});

test('WP2 ZineAutoPlayPopover and ZineMonographReaderModal match UI & safety contracts', () => {
  const popoverSrc = readProjectFile('src/components/gallery/ZineAutoPlayPopover.tsx');
  const readerSrc = readProjectFile('src/components/gallery/ZineMonographReaderModal.tsx');
  const rendererSrc = readProjectFile('src/components/gallery/ZinePageRenderer.tsx');

  // Popover follows paper theme tokens (non-black-glass), JetBrainsMono, dynamic anchorCenterX, and spring entrance
  assert.match(popoverSrc, /<InWindowModal[\s\S]*transparent/);
  assert.match(popoverSrc, /anchorCenterX/);
  assert.match(popoverSrc, /theme\.bg/);
  assert.match(popoverSrc, /theme\.hairline/);
  assert.match(popoverSrc, /theme\.inkPrimary/);
  assert.match(popoverSrc, /typography\.family\.numeric/);
  assert.match(popoverSrc, /ZINE_AUTOPLAY_INTERVALS/);
  assert.match(popoverSrc, /withSpring/);

  // Reader wires countdown arc, priority chrome wake, ready gate, and per-space prefs
  assert.match(readerSrc, /name=\{isAutoPlaying \? 'timer' : 'timer-outline'\}/);
  assert.match(readerSrc, /strokeDashoffset/);
  assert.match(readerSrc, /AnimatedCircle/);
  assert.match(readerSrc, /ZINE_IMAGE_READY_FALLBACK_MS/);
  assert.match(readerSrc, /ZINE_CHROME_AUTOHIDE_MS/);
  assert.match(readerSrc, /AppState\.addEventListener\('change'/);
  assert.match(readerSrc, /useRouteFocus\(\)/);
  assert.match(readerSrc, /ZineAutoPlayPopover/);
  assert.match(readerSrc, /if \(!chromeVisibleRef\.current\)\s*\{\s*setChromeVisible\(true\);\s*return;/);

  // PageRenderer notifies load/error settlement so timer waits for artwork readiness
  assert.match(rendererSrc, /onPageReady\?: \(pageId: string\) => void/);
  assert.match(rendererSrc, /onSettled=\{handleArtworkSettled\}/);
});
