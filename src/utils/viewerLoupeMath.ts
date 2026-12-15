/**
 * Pure UI-thread / worklet-safe geometry math for ImageViewerScreen's Corner PiP Optical Viewfinder.
 *
 * Transform contract (matching `buildOpticalCanvasTransform`):
 *   [{ translateX }, { translateY }, { scaleX: mirrorX ? -scale : scale }, { scaleY: scale }]
 * All transforms scale around the element center first, then translate.
 */

export const VIEWER_PIP_LOUPE_SIZE = 164;
export const VIEWER_PIP_LOUPE_MARGIN_H = 16;
export const VIEWER_PIP_LOUPE_TOP_OFFSET = 14;
export const VIEWER_PIP_LOUPE_BUFFER = 24;
export const VIEWER_LOUPE_MIN_SCALE = 2.5;
export const VIEWER_LOUPE_MAX_SCALE = 5.0;

export type PipLoupeDockSide = 'left' | 'right';

export interface ViewerLoupeSampleInput {
  fingerX: number;
  fingerY: number;
  viewportW: number;
  viewportH: number;
  baseW: number;
  baseH: number;
  translateX: number;
  translateY: number;
  scale: number;
  mirrorX: boolean;
}

export interface ViewerLoupeSampleResult {
  rawU: number;
  rawV: number;
  /** Clamped normalized image coordinates in [0, 1]. */
  u: number;
  v: number;
  /** True only when the finger falls inside the rendered artwork rectangle (rejects letterbox bars). */
  isInsideImage: boolean;
}

export interface ViewerLoupeInnerTransform {
  effectiveScale: number;
  innerTranslateX: number;
  innerTranslateY: number;
  scaleX: number;
  scaleY: number;
}

/**
 * Caps loupe magnification in [2.5x, 5.0x] so zooming an already magnified image
 * never triggers oversized texture allocation or Android black-screen glitches.
 */
export function resolveViewerLoupeMagnification(canvasScale: number): number {
  'worklet';
  const safeScale = Number.isFinite(canvasScale) && canvasScale > 0 ? canvasScale : 1;
  const target = Math.max(VIEWER_LOUPE_MIN_SCALE, safeScale * 1.5);
  return Math.max(VIEWER_LOUPE_MIN_SCALE, Math.min(VIEWER_LOUPE_MAX_SCALE, target));
}

/**
 * Inverts the stage canvas transform (`[translateX, translateY, scaleX, scaleY]`) to map a
 * stage touch coordinate `(fingerX, fingerY)` into normalized artwork space `(u, v)`.
 */
export function resolveViewerImageNormalizedPoint(
  input: ViewerLoupeSampleInput,
): ViewerLoupeSampleResult {
  'worklet';
  const safeW = Math.max(1, input.viewportW);
  const safeH = Math.max(1, input.viewportH);
  const safeBaseW = Math.max(1, input.baseW);
  const safeBaseH = Math.max(1, input.baseH);
  const safeScale = Math.max(0.01, input.scale);
  const mirrorSign = input.mirrorX ? -1 : 1;

  const screenRelX = input.fingerX - safeW / 2;
  const screenRelY = input.fingerY - safeH / 2;

  const localX = (screenRelX - input.translateX) / (mirrorSign * safeScale);
  const localY = (screenRelY - input.translateY) / safeScale;

  const rawU = localX / safeBaseW + 0.5;
  const rawV = localY / safeBaseH + 0.5;
  const isInsideImage = rawU >= 0 && rawU <= 1 && rawV >= 0 && rawV <= 1;

  const u = Math.max(0, Math.min(1, rawU));
  const v = Math.max(0, Math.min(1, rawV));

  return { rawU, rawV, u, v, isInsideImage };
}

/**
 * Computes the pure GPU transform for the inner fixed-size (`baseW × baseH`) artwork layer
 * inside the circular loupe so `(u, v)` lands at the exact center crosshair `(0, 0)`.
 */
export function resolveViewerLoupeInnerTransform(
  u: number,
  v: number,
  baseW: number,
  baseH: number,
  canvasScale: number,
  mirrorX: boolean,
): ViewerLoupeInnerTransform {
  'worklet';
  const clampedU = Math.max(0, Math.min(1, u));
  const clampedV = Math.max(0, Math.min(1, v));
  const effectiveScale = resolveViewerLoupeMagnification(canvasScale);
  const mirrorSign = mirrorX ? -1 : 1;

  const localX = (clampedU - 0.5) * Math.max(1, baseW);
  const localY = (clampedV - 0.5) * Math.max(1, baseH);

  const innerTranslateX = -(mirrorSign * effectiveScale) * localX;
  const innerTranslateY = -effectiveScale * localY;

  return {
    effectiveScale,
    innerTranslateX,
    innerTranslateY,
    scaleX: mirrorSign * effectiveScale,
    scaleY: effectiveScale,
  };
}

/**
 * Computes the horizontal dock X coordinate for the top-corner PiP viewfinder.
 */
export function resolvePipLoupeLeft(
  side: PipLoupeDockSide,
  viewportWidth: number,
  loupeSize = VIEWER_PIP_LOUPE_SIZE,
  sideMargin = VIEWER_PIP_LOUPE_MARGIN_H,
): number {
  'worklet';
  if (side === 'left') {
    return sideMargin;
  }
  return Math.max(sideMargin, viewportWidth - sideMargin - loupeSize);
}

/**
 * Computes the vertical dock Y coordinate anchored strictly to the top safe area.
 */
export function resolvePipLoupeTop(
  topInset: number,
  topOffset = VIEWER_PIP_LOUPE_TOP_OFFSET,
): number {
  'worklet';
  return topInset + topOffset;
}

/**
 * Resolves Corner PiP top docking side (`'left' | 'right'`) with 24dp collision hysteresis:
 * - Initial spawn (`currentSide === null`): prefers `'left'`, switching to `'right'` immediately
 *   if the initial touch already falls inside the left avoidance zone.
 * - While docked on `'left'`: switches to `'right'` only when the fingertip enters the left
 *   box + 24dp buffer (`fingerX <= leftEdge + loupeSize + 24 && fingerY <= top + loupeSize + 24`).
 * - While docked on `'right'`: switches back to `'left'` only when entering the right box + 24dp
 *   buffer, preventing midline jitter.
 */
export function resolvePipLoupeDockSide(
  fingerX: number,
  fingerY: number,
  currentSide: PipLoupeDockSide | null,
  viewportWidth: number,
  topInset: number,
  loupeSize = VIEWER_PIP_LOUPE_SIZE,
  buffer = VIEWER_PIP_LOUPE_BUFFER,
  sideMargin = VIEWER_PIP_LOUPE_MARGIN_H,
): PipLoupeDockSide {
  'worklet';
  const leftEdge = sideMargin;
  const rightEdge = Math.max(sideMargin, viewportWidth - sideMargin - loupeSize);
  const top = topInset + VIEWER_PIP_LOUPE_TOP_OFFSET;
  const bottomZoneLimit = top + loupeSize + buffer;

  const inLeftZone =
    fingerX <= leftEdge + loupeSize + buffer && fingerY <= bottomZoneLimit;
  const inRightZone =
    fingerX >= rightEdge - buffer && fingerY <= bottomZoneLimit;

  if (currentSide === null) {
    if (inLeftZone && !inRightZone) {
      return 'right';
    }
    if (inLeftZone && inRightZone) {
      return fingerX < viewportWidth / 2 ? 'right' : 'left';
    }
    return 'left';
  }

  if (currentSide === 'left') {
    if (inLeftZone && (!inRightZone || fingerX < viewportWidth / 2)) {
      return 'right';
    }
    return 'left';
  }

  if (inRightZone && (!inLeftZone || fingerX >= viewportWidth / 2)) {
    return 'left';
  }
  return 'right';
}
