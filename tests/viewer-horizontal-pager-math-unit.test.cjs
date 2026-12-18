const assert = require('node:assert/strict');
const test = require('node:test');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  canPagerClaimHorizontalDrag,
  computeViewerImageRect,
  computeViewerSlotOffsetX,
  resolveViewerPagerStride,
  resolveViewerVirtualSlotIndices,
  VIEWER_PAGE_GAP,
} = loadTsModule('src/utils/imageViewerMath.ts');

test('resolveViewerPagerStride produces single integer stride with zero float drift at index 30/999', () => {
  // Typical Android 1080px / 2.75 density = 392.727272...dp
  const metrics = resolveViewerPagerStride(1080 / 2.75);
  assert.equal(metrics.pageWidth, 393);
  assert.equal(metrics.pageGap, VIEWER_PAGE_GAP);
  assert.equal(metrics.stride, 393 + 16);
  assert.equal(Number.isInteger(metrics.pageWidth), true);
  assert.equal(Number.isInteger(metrics.stride), true);

  // Active slot at index 29 (30/45) or 999 ALWAYS renders at exact 0px offset!
  assert.equal(computeViewerSlotOffsetX(29, 29, metrics.stride, false), 0);
  assert.equal(computeViewerSlotOffsetX(28, 29, metrics.stride, false), -metrics.stride);
  assert.equal(computeViewerSlotOffsetX(30, 29, metrics.stride, false), metrics.stride);
  assert.equal(computeViewerSlotOffsetX(999, 999, metrics.stride, false), 0);

  // RTL reverses neighbor signs symmetrically
  assert.equal(computeViewerSlotOffsetX(29, 29, metrics.stride, true), 0);
  assert.equal(computeViewerSlotOffsetX(30, 29, metrics.stride, true), -metrics.stride);
  assert.equal(computeViewerSlotOffsetX(28, 29, metrics.stride, true), metrics.stride);
});

test('computeViewerImageRect produces identical centered contain rect for Hero & ZoomableImageCanvas', () => {
  const squareRect = computeViewerImageRect(392.727, 851.2, 1254, 1254, 'contain', 0);
  assert.equal(squareRect.width, 393);
  assert.equal(squareRect.height, 393);
  assert.equal(squareRect.x, 0);
  assert.equal(squareRect.y, (851 - 393) / 2);

  const tallRect = computeViewerImageRect(393, 850, 900, 2400, 'contain', 0);
  assert.equal(tallRect.height, 850);
  assert.ok(Math.abs(tallRect.width - (850 * 900) / 2400) < 0.01);
  assert.ok(Math.abs(tallRect.x - (393 - tallRect.width) / 2) < 0.01);
  assert.equal(tallRect.y, 0);
});

test('resolveViewerVirtualSlotIndices mounts at most 3 slots centered on activeIndex', () => {
  assert.deepEqual(resolveViewerVirtualSlotIndices(0, 45), [0, 1]);
  assert.deepEqual(resolveViewerVirtualSlotIndices(29, 45), [28, 29, 30]);
  assert.deepEqual(resolveViewerVirtualSlotIndices(44, 45), [43, 44]);
  assert.deepEqual(resolveViewerVirtualSlotIndices(0, 1), [0]);
  assert.deepEqual(resolveViewerVirtualSlotIndices(0, 0), []);
});

test('canPagerClaimHorizontalDrag enforces directional boundary guard while zoomed', () => {
  // Unzoomed (both edges at boundary): can swipe either way
  assert.equal(
    canPagerClaimHorizontalDrag({
      dx: -24,
      isRtl: false,
      atLeftBoundary: true,
      atRightBoundary: true,
      totalCount: 45,
    }),
    true,
  );
  // Zoomed at right edge dragging back RIGHT (inward): MUST NOT steal pan gesture
  assert.equal(
    canPagerClaimHorizontalDrag({
      dx: 24,
      isRtl: false,
      atLeftBoundary: false,
      atRightBoundary: true,
      totalCount: 45,
    }),
    false,
  );
  // Zoomed at right edge dragging LEFT (outward past edge): allowed to hand off to pager
  assert.equal(
    canPagerClaimHorizontalDrag({
      dx: -24,
      isRtl: false,
      atLeftBoundary: false,
      atRightBoundary: true,
      totalCount: 45,
    }),
    true,
  );
  // Single image: never claims horizontal drag
  assert.equal(
    canPagerClaimHorizontalDrag({
      dx: -24,
      isRtl: false,
      atLeftBoundary: true,
      atRightBoundary: true,
      totalCount: 1,
    }),
    false,
  );
});

test('ViewerHorizontalPager preserves in-flight springs and coordinates gesture exclusion with ZoomableImageCanvas', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const rootDir = path.resolve(__dirname, '..');
  const pagerSrc = fs.readFileSync(
    path.join(rootDir, 'src/components/viewer/ViewerHorizontalPager.tsx'),
    'utf8',
  );
  const popoverSrc = fs.readFileSync(
    path.join(rootDir, 'src/components/viewer/ViewerActionPopover.tsx'),
    'utf8',
  );
  const canvasSrc = fs.readFileSync(
    path.join(rootDir, 'src/components/viewer/ZoomableImageCanvas.tsx'),
    'utf8',
  );
  // Must return early when clampedActive === prev without cancelling in-flight release spring
  assert.match(pagerSrc, /if \(clampedActive === prev\)/);
  assert.match(pagerSrc, /renderPage\(id, slotIdx, slotIdx === clampedActive, pagerPanGesture\)/);
  // Popover maxHeight must be derived from clampedBottom to prevent short-screen clipping
  assert.match(popoverSrc, /screenHeight - topSafeLimit - clampedBottom/);
  // Pinch & loupePan must NOT call blocksExternalGesture(pagerNativeGesture), otherwise Android
  // PinchGestureHandler stays in STATE_BEGAN until ACTION_UP and permanently deadlocks horizontal paging.
  assert.doesNotMatch(canvasSrc, /pinch\s*=\s*pinch\.blocksExternalGesture/);
  assert.doesNotMatch(canvasSrc, /loupePan\s*=\s*loupePan\.blocksExternalGesture/);
  assert.match(canvasSrc, /pan\s*=\s*pan\.blocksExternalGesture\(pagerNativeGesture\)/);
});
