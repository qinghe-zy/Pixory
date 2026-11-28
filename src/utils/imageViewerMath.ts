export type ViewerFitMode = 'contain' | 'width' | 'original';

export interface ViewerFittedSize {
  width: number;
  height: number;
}

export interface ViewerPanBounds {
  maxTx: number;
  maxTy: number;
}

/**
 * Android RecordingCanvas enforces a hard 100 MB (25M ARGB_8888 pixels) drawBitmap limit.
 * Keeping requested decode targets <= 5.5M pixels (~22 MB ARGB_8888, <= 88 MB even under a
 * worst-case 4x power-of-two SampleSizeRounding.QUALITY fallback) and <= 4096px per edge
 * guarantees crash-free rendering across all orientations, fit modes, and GPU texture limits.
 */
export const VIEWER_MAX_DECODE_PIXELS = 5_500_000;
export const VIEWER_MAX_DECODE_EDGE = 4096;
export const VIEWER_MAX_VISUAL_EDGE_DP = 8192;
const CONTAIN_DECODE_ZOOM_HEADROOM = 1.5;

export function clampViewerValue(value: number, min: number, max: number): number {
  'worklet';
  return Math.min(max, Math.max(min, value));
}

export function clampViewerBoxToBudget(
  width: number,
  height: number,
  maxEdge: number,
  maxPixels: number,
): ViewerFittedSize {
  let w = Number.isFinite(width) && width > 0 ? width : 1;
  let h = Number.isFinite(height) && height > 0 ? height : 1;

  if (maxEdge > 0 && (w > maxEdge || h > maxEdge)) {
    const edgeScale = Math.min(maxEdge / w, maxEdge / h);
    w *= edgeScale;
    h *= edgeScale;
  }

  if (maxPixels > 0 && w * h > maxPixels) {
    const pixelScale = Math.sqrt(maxPixels / (w * h));
    w *= pixelScale;
    h *= pixelScale;
  }

  return {
    width: Math.max(1, Math.floor(w)),
    height: Math.max(1, Math.floor(h)),
  };
}

/**
 * Resolves a safe physical-pixel decode target passed to expo-image `source.{width,height}`
 * (which maps to Glide `.override(w, h)` on Android). Combined with `contentFit="contain"`,
 * this caps decoded Bitmap memory regardless of orientation rotation, extreme aspect ratios,
 * or 64MP+ originals.
 */
export function resolveSafeViewerDecodeSize(
  imageWidth: number | null | undefined,
  imageHeight: number | null | undefined,
  viewportWidth: number,
  viewportHeight: number,
  fitMode: ViewerFitMode = 'contain',
  pixelRatio = 1,
): ViewerFittedSize {
  const safeDpr = Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1;
  const viewportPxW = Math.max(1, Math.ceil(Math.max(1, viewportWidth) * safeDpr));
  const viewportPxH = Math.max(1, Math.ceil(Math.max(1, viewportHeight) * safeDpr));

  const hasDimensions =
    typeof imageWidth === 'number' &&
    typeof imageHeight === 'number' &&
    Number.isFinite(imageWidth) &&
    Number.isFinite(imageHeight) &&
    imageWidth > 0 &&
    imageHeight > 0;

  if (!hasDimensions) {
    return clampViewerBoxToBudget(
      viewportPxW,
      viewportPxH,
      VIEWER_MAX_DECODE_EDGE,
      VIEWER_MAX_DECODE_PIXELS,
    );
  }

  let targetW = imageWidth;
  let targetH = imageHeight;

  if (fitMode === 'contain') {
    const fittedPx = resolveViewerFittedSize(imageWidth, imageHeight, viewportPxW, viewportPxH, 'contain', 1);
    targetW = Math.min(imageWidth, Math.ceil(fittedPx.width * CONTAIN_DECODE_ZOOM_HEADROOM));
    targetH = Math.min(imageHeight, Math.ceil(fittedPx.height * CONTAIN_DECODE_ZOOM_HEADROOM));
  } else if (fitMode === 'width') {
    const coverPx = resolveViewerFittedSize(imageWidth, imageHeight, viewportPxW, viewportPxH, 'width', 1);
    targetW = Math.min(imageWidth, Math.ceil(coverPx.width));
    targetH = Math.min(imageHeight, Math.ceil(coverPx.height));
  }

  return clampViewerBoxToBudget(
    targetW,
    targetH,
    VIEWER_MAX_DECODE_EDGE,
    VIEWER_MAX_DECODE_PIXELS,
  );
}

/**
 * Computes the actual painted image rectangle inside the viewport for a given orientation
 * so pan boundaries reflect visible pixels (e.g. a portrait image centered in landscape
 * with black sidebars has maxTx = 0 until scaled wider than the landscape viewport).
 */
export function resolveViewerFittedSize(
  imageWidth: number | null | undefined,
  imageHeight: number | null | undefined,
  viewportWidth: number,
  viewportHeight: number,
  fitMode: ViewerFitMode = 'contain',
  pixelRatio = 1,
): ViewerFittedSize {
  const safeVw = Math.max(1, viewportWidth);
  const safeVh = Math.max(1, viewportHeight);
  const hasDimensions =
    typeof imageWidth === 'number' &&
    typeof imageHeight === 'number' &&
    Number.isFinite(imageWidth) &&
    Number.isFinite(imageHeight) &&
    imageWidth > 0 &&
    imageHeight > 0;

  if (!hasDimensions) {
    return { width: safeVw, height: safeVh };
  }

  const imageAspect = imageWidth / imageHeight;

  if (fitMode === 'original') {
    const safeDpr = Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1;
    return {
      width: Math.max(1, imageWidth / safeDpr),
      height: Math.max(1, imageHeight / safeDpr),
    };
  }

  if (fitMode === 'width') {
    // Matches `contentFit="cover"` painted bounds so panning reaches clipped edges accurately
    return {
      width: Math.max(safeVw, safeVh * imageAspect),
      height: Math.max(safeVh, safeVw / imageAspect),
    };
  }

  const viewportAspect = safeVw / safeVh;
  if (imageAspect >= viewportAspect) {
    return {
      width: safeVw,
      height: safeVw / imageAspect,
    };
  }

  return {
    width: safeVh * imageAspect,
    height: safeVh,
  };
}

export function resolveZoomPanBounds(
  fittedWidth: number,
  fittedHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  scale: number,
): ViewerPanBounds {
  'worklet';
  const safeScale = Math.max(1, scale);
  return {
    maxTx: Math.max(0, (fittedWidth * safeScale - viewportWidth) / 2),
    maxTy: Math.max(0, (fittedHeight * safeScale - viewportHeight) / 2),
  };
}

export function clampPanTranslation(
  tx: number,
  ty: number,
  bounds: ViewerPanBounds,
): { x: number; y: number } {
  'worklet';
  return {
    x: clampViewerValue(tx, -bounds.maxTx, bounds.maxTx),
    y: clampViewerValue(ty, -bounds.maxTy, bounds.maxTy),
  };
}

/**
 * Solves for post-zoom translation keeping the touch/double-tap focal point stationary
 * under the transform [translateX, translateY, scale] around viewport center, clamped to bounds.
 */
export function resolveFocalPointZoomTranslation(
  focalX: number,
  focalY: number,
  viewportWidth: number,
  viewportHeight: number,
  fromScale: number,
  toScale: number,
  fromTx: number,
  fromTy: number,
  fittedWidth: number,
  fittedHeight: number,
): { x: number; y: number } {
  'worklet';
  const safeFrom = Math.max(0.01, fromScale);
  const ratio = toScale / safeFrom;
  const offsetX = focalX - viewportWidth / 2;
  const offsetY = focalY - viewportHeight / 2;
  const rawTx = offsetX - (offsetX - fromTx) * ratio;
  const rawTy = offsetY - (offsetY - fromTy) * ratio;
  const bounds = resolveZoomPanBounds(fittedWidth, fittedHeight, viewportWidth, viewportHeight, toScale);
  return clampPanTranslation(rawTx, rawTy, bounds);
}

/**
 * Decides whether a single-finger drag on a zoomed image should hand control back to the
 * enclosing FlatList pager (true) or stay captured to pan within the zoomed image (false).
 */
export function shouldPanGestureHandoffToPager(
  dx: number,
  dy: number,
  tx: number,
  ty: number,
  bounds: ViewerPanBounds,
  axis: 'horizontal' | 'vertical' = 'horizontal',
): boolean {
  'worklet';
  const primaryDelta = axis === 'horizontal' ? dx : dy;
  const secondaryDelta = axis === 'horizontal' ? dy : dx;
  const primaryPos = axis === 'horizontal' ? tx : ty;
  const primaryMax = axis === 'horizontal' ? bounds.maxTx : bounds.maxTy;
  const secondaryMax = axis === 'horizontal' ? bounds.maxTy : bounds.maxTx;

  const isPrimaryDrag = Math.abs(primaryDelta) >= Math.abs(secondaryDelta) * 1.1;
  if (!isPrimaryDrag) {
    return secondaryMax <= 1;
  }
  if (primaryMax <= 1) {
    return true;
  }
  const atStartEdge = primaryPos >= primaryMax - 2;
  const atEndEdge = primaryPos <= -primaryMax + 2;
  return (primaryDelta > 0 && atStartEdge) || (primaryDelta < 0 && atEndEdge);
}
