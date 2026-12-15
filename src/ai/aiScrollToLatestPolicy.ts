export const SCROLL_TO_LATEST_GESTURE_DISTANCE = 8;
export const SCROLL_TO_LATEST_REATTACH_OFFSET = 48;
export const SCROLL_TO_LATEST_SHOW_OFFSET = 200;

export type ScrollToLatestGestureDirection =
  | 'undetermined'
  | 'toward_latest'
  | 'away_from_latest';

export type StreamScrollAnchorMode = 'follow_bottom' | 'user_detached';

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

/**
 * Determines whether a scroll-end / momentum-end event must keep the chat detached
 * instead of snapping back to offset 0.
 * If the user explicitly dragged away from latest (`away_from_latest`) and moved off 0,
 * releasing within the near-bottom band (e.g. 10..48dp) MUST stay detached.
 */
export function shouldPreserveDetachedOnScrollEnd(input: {
  explicitDirection: ScrollToLatestGestureDirection;
  offsetY: number;
  safeFlushOffset?: number;
}): boolean {
  const safeFlush = input.safeFlushOffset ?? 32;
  if (input.offsetY > safeFlush) {
    return true;
  }
  return input.explicitDirection === 'away_from_latest' && input.offsetY > 2;
}

/**
 * Decouples read-buffer freeze from `isStreaming`:
 * Even after generation settles (`completed` / `stopped` / `failed`), if the user is still
 * detached reading earlier history, NEVER flush buffered content into index 0 of the inverted list.
 */
export function shouldKeepReadBufferFrozenOnSettled(input: {
  anchorMode?: StreamScrollAnchorMode;
  bottomLocked: boolean;
  hasPendingReadBuffer: boolean;
  offsetY: number;
  userScrolledAwayFromBottom: boolean;
}): boolean {
  if (input.anchorMode === 'user_detached') {
    return true;
  }
  return (
    input.hasPendingReadBuffer ||
    !input.bottomLocked ||
    input.userScrolledAwayFromBottom ||
    input.offsetY > SCROLL_TO_LATEST_REATTACH_OFFSET
  );
}

export function shouldShowScrollToLatest(offsetY: number, hasBufferedUpdates = false): boolean {
  if (hasBufferedUpdates && offsetY > 12) {
    return true;
  }
  return offsetY >= SCROLL_TO_LATEST_SHOW_OFFSET;
}
