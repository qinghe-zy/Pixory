export const SCROLL_TO_LATEST_GESTURE_DISTANCE = 8;
export const SCROLL_TO_LATEST_REATTACH_OFFSET = 48;
export const SCROLL_TO_LATEST_SHOW_OFFSET = 200;

export type ScrollToLatestGestureDirection =
  | 'undetermined'
  | 'toward_latest'
  | 'away_from_latest';

/**
 * Resolves touch intent in physical screen coordinates for an inverted chat list.
 * - Newest content sits at the bottom (`offsetY = 0`), older history sits above (`offsetY > 0`).
 * - Dragging finger UP (`pageY - startY <= -8`) pulls newer/bottom content into view => `toward_latest`.
 * - Dragging finger DOWN (`pageY - startY >= +8`) pulls older/top content into view => `away_from_latest`.
 */
export function resolveScrollToLatestGestureDirection(
  current: ScrollToLatestGestureDirection,
  verticalTouchDelta: number,
): ScrollToLatestGestureDirection {
  if (current !== 'undetermined') return current;
  if (verticalTouchDelta <= -SCROLL_TO_LATEST_GESTURE_DISTANCE) {
    return 'toward_latest';
  }
  if (verticalTouchDelta >= SCROLL_TO_LATEST_GESTURE_DISTANCE) {
    return 'away_from_latest';
  }
  return current;
}

export function shouldReattachToLatest(input: {
  direction: ScrollToLatestGestureDirection;
  offsetY: number;
  isDragging?: boolean;
  isThinkingReadingPaused?: boolean;
  offsetDelta?: number;
}): boolean {
  if (input.direction !== 'toward_latest') return false;
  if (input.isDragging || input.isThinkingReadingPaused) return false;
  if (typeof input.offsetDelta === 'number' && input.offsetDelta > 0) {
    return false;
  }
  return input.offsetY <= SCROLL_TO_LATEST_REATTACH_OFFSET;
}

export function shouldShowScrollToLatest(offsetY: number): boolean {
  return offsetY >= SCROLL_TO_LATEST_SHOW_OFFSET;
}
