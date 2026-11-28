const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  SCROLL_COOLDOWN_MS,
  LONG_PRESS_MAX_DISTANCE_PX,
  canActivateLongPress,
  isHorizontalSelectGesture,
} = loadTsModule('src/utils/scrollGestureGuard.ts');
const {
  globalScrollState,
  markScrollStarted,
  markScrollEnded,
  canTriggerGalleryLongPress,
} = loadTsModule('src/utils/scrollState.ts');

test('canActivateLongPress blocks during scroll, inside 180ms cooldown, and beyond 8px drift', () => {
  assert.equal(
    canActivateLongPress({ isScrolling: true, lastScrollEndedAt: 1000, now: 5000, movedDistancePx: 0 }),
    false,
  );
  assert.equal(
    canActivateLongPress({
      isScrolling: false,
      lastScrollEndedAt: 1000,
      now: 1000 + SCROLL_COOLDOWN_MS - 1,
      movedDistancePx: 0,
    }),
    false,
  );
  assert.equal(
    canActivateLongPress({
      isScrolling: false,
      lastScrollEndedAt: 1000,
      now: 1000 + SCROLL_COOLDOWN_MS,
      movedDistancePx: LONG_PRESS_MAX_DISTANCE_PX + 1,
    }),
    false,
  );
  assert.equal(
    canActivateLongPress({
      isScrolling: false,
      lastScrollEndedAt: 1000,
      now: 1000 + SCROLL_COOLDOWN_MS,
      movedDistancePx: LONG_PRESS_MAX_DISTANCE_PX,
    }),
    true,
  );
});

test('globalScrollState tracks scroll start/end cooldown safely', () => {
  markScrollStarted();
  assert.equal(globalScrollState.isScrolling, true);
  assert.equal(canTriggerGalleryLongPress(0, 10000), false);

  markScrollEnded(10000);
  assert.equal(globalScrollState.isScrolling, false);
  assert.equal(canTriggerGalleryLongPress(0, 10100), false);
  assert.equal(canTriggerGalleryLongPress(0, 10200), true);
});

test('isHorizontalSelectGesture separates horizontal swipe from vertical scroll', () => {
  assert.equal(isHorizontalSelectGesture(24, 4), true);
  assert.equal(isHorizontalSelectGesture(-20, 10), true);
  assert.equal(isHorizontalSelectGesture(8, 0), false);
  assert.equal(isHorizontalSelectGesture(16, 16), false);
  assert.equal(isHorizontalSelectGesture(4, 30), false);
});
