import { canActivateLongPress } from './scrollGestureGuard';

const SCROLL_END_FALLBACK_TIMEOUT_MS = 120;
const MAX_MOMENTUM_SCROLL_MS = 1800;
let endScrollFallbackTimer: ReturnType<typeof setTimeout> | null = null;
let momentumWatchdogTimer: ReturnType<typeof setTimeout> | null = null;

function clearEndScrollFallbackTimer() {
  if (endScrollFallbackTimer) {
    clearTimeout(endScrollFallbackTimer);
    endScrollFallbackTimer = null;
  }
}

function clearMomentumWatchdogTimer() {
  if (momentumWatchdogTimer) {
    clearTimeout(momentumWatchdogTimer);
    momentumWatchdogTimer = null;
  }
}

export const globalScrollState = {
  isScrolling: false,
  lastScrollEndedAt: 0,
};

export function markScrollStarted() {
  clearEndScrollFallbackTimer();
  clearMomentumWatchdogTimer();
  globalScrollState.isScrolling = true;
  // Recover automatically if a gallery unmounts or switches listKey mid-momentum before onMomentumScrollEnd fires.
  momentumWatchdogTimer = setTimeout(() => {
    markScrollEnded();
  }, MAX_MOMENTUM_SCROLL_MS);
}

export function markScrollEnded(now = Date.now()) {
  clearEndScrollFallbackTimer();
  clearMomentumWatchdogTimer();
  if (globalScrollState.isScrolling) {
    globalScrollState.isScrolling = false;
    globalScrollState.lastScrollEndedAt = now;
  } else if (globalScrollState.lastScrollEndedAt === 0) {
    globalScrollState.lastScrollEndedAt = now;
  }
}

export function canTriggerGalleryLongPress(movedDistancePx = 0, now = Date.now()): boolean {
  return canActivateLongPress({
    isScrolling: globalScrollState.isScrolling,
    lastScrollEndedAt: globalScrollState.lastScrollEndedAt,
    now,
    movedDistancePx,
  });
}

export const createScrollHandlers = () => {
  return {
    onScrollBeginDrag: () => {
      markScrollStarted();
    },
    onScrollEndDrag: (e: any) => {
      const velocity = e?.nativeEvent?.velocity;
      if (!velocity || (Math.abs(velocity.y) < 0.05 && Math.abs(velocity.x) < 0.05)) {
        markScrollEnded();
        return;
      }
      // Fallback if Android does not emit onMomentumScrollBegin on borderline flicks.
      clearEndScrollFallbackTimer();
      endScrollFallbackTimer = setTimeout(() => {
        markScrollEnded();
      }, SCROLL_END_FALLBACK_TIMEOUT_MS);
    },
    onMomentumScrollBegin: () => {
      markScrollStarted();
    },
    onMomentumScrollEnd: () => {
      markScrollEnded();
    },
  };
};
