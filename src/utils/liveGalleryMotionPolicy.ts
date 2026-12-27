/**
 * Pure viewport selection and safety circuit-breakers for the Live Motion Wall (WP2).
 * Zero React Native imports so it can be unit-tested directly in Node.
 */

export const MAX_CONCURRENT_LIVE_VIDEO_TILES = 2;
export const MIN_LIVE_VIDEO_VISIBLE_RATIO = 0.65;
export const MIN_LIVE_VIDEO_DURATION_MS = 800;
export const GOLDEN_VIEWPORT_CENTER_RATIO = 0.44;

export interface LiveVideoCandidateRect {
  id: number;
  top: number;
  bottom: number;
  durationMs: number | null | undefined;
}

export interface LiveGalleryGateState {
  isEnabledByUser: boolean;
  space: 'normal' | 'personal';
  isScrolling: boolean;
  isSelectionMode: boolean;
  isRouteFocused: boolean;
  isAppActive: boolean;
  reducedMotion: boolean;
  memoryPressureActive: boolean;
  viewportHeight: number;
  maxConcurrent?: number;
}

/**
 * Selects up to `maxConcurrent` (default 2) visible video tile IDs nearest the viewport's
 * golden center line (44% height). Immediately returns `[]` whenever any safety circuit trips.
 */
export function selectActiveLiveVideoIds(
  candidates: readonly LiveVideoCandidateRect[],
  gate: LiveGalleryGateState,
): number[] {
  if (!gate.isEnabledByUser) return [];
  if (gate.isScrolling) return [];
  if (gate.isSelectionMode) return [];
  if (!gate.isRouteFocused) return [];
  if (!gate.isAppActive) return [];
  if (gate.reducedMotion) return [];
  if (gate.memoryPressureActive) return [];

  const safeViewportH = Number.isFinite(gate.viewportHeight) ? gate.viewportHeight : 0;
  if (safeViewportH <= 0 || candidates.length === 0) {
    return [];
  }

  const maxSlots = Math.max(
    0,
    Math.min(MAX_CONCURRENT_LIVE_VIDEO_TILES, Math.floor(gate.maxConcurrent ?? MAX_CONCURRENT_LIVE_VIDEO_TILES)),
  );
  if (maxSlots === 0) {
    return [];
  }

  const goldenY = safeViewportH * GOLDEN_VIEWPORT_CENTER_RATIO;
  const scored: Array<{ id: number; distance: number; visibleRatio: number }> = [];
  const seenIds = new Set<number>();

  for (const item of candidates) {
    if (!item || seenIds.has(item.id)) continue;
    const duration = item.durationMs ?? 0;
    if (!Number.isFinite(duration) || duration < MIN_LIVE_VIDEO_DURATION_MS) continue;

    const rawHeight = item.bottom - item.top;
    if (!Number.isFinite(rawHeight) || rawHeight <= 0) continue;

    const clampedTop = Math.max(0, item.top);
    const clampedBottom = Math.min(safeViewportH, item.bottom);
    const visibleHeight = Math.max(0, clampedBottom - clampedTop);
    const visibleRatio = visibleHeight / rawHeight;

    if (visibleRatio < MIN_LIVE_VIDEO_VISIBLE_RATIO) {
      continue;
    }

    const centerY = (item.top + item.bottom) * 0.5;
    seenIds.add(item.id);
    scored.push({
      id: item.id,
      distance: Math.abs(centerY - goldenY),
      visibleRatio,
    });
  }

  scored.sort((a, b) => {
    if (Math.abs(a.distance - b.distance) > 0.5) {
      return a.distance - b.distance;
    }
    return b.visibleRatio - a.visibleRatio;
  });

  return scored.slice(0, maxSlots).map((entry) => entry.id);
}

/**
 * Classifies whether a touch on a video tile should enter horizontal Scrub-on-Tile mode
 * without hijacking vertical FlashList scrolling or stationary 400ms AssetPeek long press.
 */
export function classifyTileScrubGesture(
  dx: number,
  dy: number,
  holdElapsedMs: number,
): 'pending' | 'scrub' | 'cancel' {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  // Early vertical bailout so FlashList vertical scroll stays buttery smooth.
  if (absY >= 9 && absY > absX) {
    return 'cancel';
  }
  if (holdElapsedMs < 130) {
    return 'pending';
  }
  if (absX >= 10 && absX > absY * 1.4) {
    return 'scrub';
  }
  return 'pending';
}

/**
 * Maps a normalized horizontal scrub ratio `[0, 1]` to discrete sprite frame index + timestamp.
 */
export function resolveScrubFrameTarget(
  ratio: number,
  frameCount: number,
  durationMs: number,
): { frameIndex: number; timestampMs: number } {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
  const safeFrames = Math.max(1, Math.floor(frameCount));
  const safeDuration = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 0;
  const frameIndex = Math.min(safeFrames - 1, Math.floor(clamped * safeFrames));
  const timestampMs = Math.round(clamped * safeDuration);
  return { frameIndex, timestampMs };
}
