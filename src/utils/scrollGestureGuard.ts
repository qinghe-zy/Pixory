/**
 * scrollGestureGuard.ts
 *
 * Pure timing and displacement rules for gallery gesture arbitration:
 * - Prevents accidental long-press peek popups while scrolling or immediately after braking momentum.
 * - Separates horizontal swipe selection from vertical scrolling inside selection mode.
 */

export const SCROLL_COOLDOWN_MS = 180;
export const LONG_PRESS_MIN_DURATION_MS = 400;
export const LONG_PRESS_MAX_DISTANCE_PX = 8;
export const HORIZONTAL_SWIPE_MIN_DX_PX = 10;
export const HORIZONTAL_SWIPE_DOMINANCE_RATIO = 1.3;

export interface LongPressActivationInput {
  isScrolling: boolean;
  lastScrollEndedAt: number;
  now: number;
  movedDistancePx?: number;
  cooldownMs?: number;
  maxDistancePx?: number;
}

export function isScrollCooldownActive(
  lastScrollEndedAt: number,
  now: number,
  cooldownMs = SCROLL_COOLDOWN_MS,
): boolean {
  if (lastScrollEndedAt <= 0) {
    return false;
  }
  return now - lastScrollEndedAt < cooldownMs;
}

export function canActivateLongPress({
  isScrolling,
  lastScrollEndedAt,
  now,
  movedDistancePx = 0,
  cooldownMs = SCROLL_COOLDOWN_MS,
  maxDistancePx = LONG_PRESS_MAX_DISTANCE_PX,
}: LongPressActivationInput): boolean {
  if (isScrolling) {
    return false;
  }
  if (isScrollCooldownActive(lastScrollEndedAt, now, cooldownMs)) {
    return false;
  }
  if (!Number.isFinite(movedDistancePx) || movedDistancePx > maxDistancePx) {
    return false;
  }
  return true;
}

export function isHorizontalSelectGesture(dx: number, dy: number): boolean {
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);
  return absDx >= HORIZONTAL_SWIPE_MIN_DX_PX && absDx > absDy * HORIZONTAL_SWIPE_DOMINANCE_RATIO;
}
