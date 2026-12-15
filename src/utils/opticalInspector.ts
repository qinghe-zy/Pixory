/**
 * Pure state, math, and SVG geometry definitions for the Darkroom Optical Inspector (#4).
 *
 * Design & cross-platform guarantees:
 * - Zero mutation to original files.
 * - RN 0.81 Fabric `style.filter` grayscale/contrast is Android-only (`ColorMatrixColorFilter`),
 *   so `supportsValueCheckFilter(platformOs)` gates the UI cleanly on Android only.
 * - All SVG composition overlays are pure geometry (ZERO `<Text>` nodes) so horizontal mirror
 *   flip (`scaleX: -scale`) never renders backwards glyphs.
 */

export type CompositionGridMode =
  | 'off'
  | 'thirds'
  | 'golden-spiral'
  | 'diagonals'
  | 'cinema-235';

export type SpiralOrientation = 0 | 1 | 2 | 3;

export type ValueCheckMode = 'off' | 'grayscale' | 'high-contrast';

export interface DarkroomOpticalState {
  compositionGrid: CompositionGridMode;
  spiralOrientation: SpiralOrientation;
  mirrorX: boolean;
  valueCheckMode: ValueCheckMode;
  referenceLocked: boolean;
}

export const DEFAULT_DARKROOM_OPTICAL_STATE: DarkroomOpticalState = {
  compositionGrid: 'off',
  spiralOrientation: 0,
  mirrorX: false,
  valueCheckMode: 'off',
  referenceLocked: false,
};

export type OpticalColorFilterEntry = { grayscale: number } | { contrast: number };

/**
 * RN 0.81 Fabric applies `grayscale` and `contrast` via native Android `ColorMatrixColorFilter`,
 * while iOS only supports `brightness`/`opacity`. Gate explicitly to prevent silent no-op UI on iOS.
 */
export function supportsValueCheckFilter(platformOs: string): boolean {
  return platformOs === 'android';
}

export function resolveValueCheckFilter(
  mode: ValueCheckMode,
  platformOs: string,
): OpticalColorFilterEntry[] | undefined {
  if (!supportsValueCheckFilter(platformOs) || mode === 'off') {
    return undefined;
  }
  if (mode === 'grayscale') {
    return [{ grayscale: 1 }];
  }
  return [{ grayscale: 1 }, { contrast: 1.45 }];
}

export function cycleValueCheckMode(current: ValueCheckMode): ValueCheckMode {
  if (current === 'off') return 'grayscale';
  if (current === 'grayscale') return 'high-contrast';
  return 'off';
}

export function cycleSpiralOrientation(current: SpiralOrientation): SpiralOrientation {
  return ((current + 1) % 4) as SpiralOrientation;
}

export function hasActiveOpticalTools(state: DarkroomOpticalState): boolean {
  return (
    state.compositionGrid !== 'off' ||
    state.mirrorX ||
    state.valueCheckMode !== 'off' ||
    state.referenceLocked
  );
}

/**
 * Returns the UI-thread transform matrix order for `ZoomableImageCanvas`.
 * Keeping `translateX`/`translateY` BEFORE `scaleX` guarantees that panning right
 * still moves the image right even when `mirrorX` is enabled (zero inverted pan).
 */
export function buildOpticalCanvasTransform(
  translateX: number,
  translateY: number,
  scale: number,
  mirrorX: boolean,
): [
  { translateX: number },
  { translateY: number },
  { scaleX: number },
  { scaleY: number },
] {
  'worklet';
  return [
    { translateX },
    { translateY },
    { scaleX: mirrorX ? -scale : scale },
    { scaleY: scale },
  ];
}

export interface CinemaLetterboxMetrics {
  /** Height of top and bottom matte bars in pixels (0 if image is already >= 2.35:1). */
  barHeight: number;
  /** Width of left and right pillar bars in pixels (0 if image is <= 2.35:1). */
  pillarWidth: number;
  frameX: number;
  frameY: number;
  frameWidth: number;
  frameHeight: number;
}

const CINEMA_SCOPE_RATIO = 2.35;

export function computeCinema235Mask(width: number, height: number): CinemaLetterboxMetrics {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const currentRatio = safeW / safeH;

  if (Math.abs(currentRatio - CINEMA_SCOPE_RATIO) < 0.02) {
    return {
      barHeight: 0,
      pillarWidth: 0,
      frameX: 0,
      frameY: 0,
      frameWidth: safeW,
      frameHeight: safeH,
    };
  }

  if (currentRatio < CINEMA_SCOPE_RATIO) {
    const targetH = safeW / CINEMA_SCOPE_RATIO;
    const barHeight = Math.max(0, (safeH - targetH) / 2);
    return {
      barHeight,
      pillarWidth: 0,
      frameX: 0,
      frameY: barHeight,
      frameWidth: safeW,
      frameHeight: targetH,
    };
  }

  const targetW = safeH * CINEMA_SCOPE_RATIO;
  const pillarWidth = Math.max(0, (safeW - targetW) / 2);
  return {
    barHeight: 0,
    pillarWidth,
    frameX: pillarWidth,
    frameY: 0,
    frameWidth: targetW,
    frameHeight: safeH,
  };
}

/**
 * Generates a pure-geometry Fibonacci Golden Spiral SVG path + subdivision lines
 * normalized to `width × height` with 4-quadrant orientation support (`0..3`).
 * Contains ZERO text elements so horizontal mirroring stays optically clean.
 */
export function buildGoldenSpiralGeometry(
  width: number,
  height: number,
  orientation: SpiralOrientation,
): {
  spiralPath: string;
  guideLines: Array<{ x1: number; y1: number; x2: number; y2: number }>;
  focalPoint: { x: number; y: number };
} {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const phi = 1.61803398875;

  // Compute canonical golden-rectangle subdivisions in normalized [0..1, 0..1] space
  // converging toward the bottom-right golden eye, then transform by orientation (0..3).
  let left = 0;
  let top = 0;
  let right = 1;
  let bottom = 1;

  const guideNorm: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  const arcSegments: Array<{
    sx: number;
    sy: number;
    ex: number;
    ey: number;
    rx: number;
    ry: number;
  }> = [];

  for (let step = 0; step < 6; step += 1) {
    const w = right - left;
    const h = bottom - top;
    const dir = step % 4;
    if (dir === 0) {
      // Cut left square region (golden proportion along X)
      const splitX = left + w / phi;
      guideNorm.push({ x1: splitX, y1: top, x2: splitX, y2: bottom });
      arcSegments.push({
        sx: left,
        sy: bottom,
        ex: splitX,
        ey: top,
        rx: splitX - left,
        ry: h,
      });
      left = splitX;
    } else if (dir === 1) {
      // Cut top region
      const splitY = top + h / phi;
      guideNorm.push({ x1: left, y1: splitY, x2: right, y2: splitY });
      arcSegments.push({
        sx: left,
        sy: top,
        ex: right,
        ey: splitY,
        rx: w,
        ry: splitY - top,
      });
      top = splitY;
    } else if (dir === 2) {
      // Cut right region
      const splitX = right - w / phi;
      guideNorm.push({ x1: splitX, y1: top, x2: splitX, y2: bottom });
      arcSegments.push({
        sx: right,
        sy: top,
        ex: splitX,
        ey: bottom,
        rx: right - splitX,
        ry: h,
      });
      right = splitX;
    } else {
      // Cut bottom region
      const splitY = bottom - h / phi;
      guideNorm.push({ x1: left, y1: splitY, x2: right, y2: splitY });
      arcSegments.push({
        sx: right,
        sy: bottom,
        ex: left,
        ey: splitY,
        rx: w,
        ry: bottom - splitY,
      });
      bottom = splitY;
    }
  }

  const flipX = orientation === 1 || orientation === 2;
  const flipY = orientation === 2 || orientation === 3;
  const sweepFlag = flipX !== flipY ? 0 : 1;

  const mapX = (nx: number) => (flipX ? (1 - nx) * safeW : nx * safeW);
  const mapY = (ny: number) => (flipY ? (1 - ny) * safeH : ny * safeH);

  const guideLines = guideNorm.map((l) => ({
    x1: mapX(l.x1),
    y1: mapY(l.y1),
    x2: mapX(l.x2),
    y2: mapY(l.y2),
  }));

  const pathParts: string[] = [];
  arcSegments.forEach((seg, idx) => {
    const sx = mapX(seg.sx);
    const sy = mapY(seg.sy);
    const ex = mapX(seg.ex);
    const ey = mapY(seg.ey);
    const rx = Math.max(0.5, seg.rx * safeW);
    const ry = Math.max(0.5, seg.ry * safeH);
    if (idx === 0) {
      pathParts.push(`M ${sx.toFixed(1)} ${sy.toFixed(1)}`);
    }
    pathParts.push(
      `A ${rx.toFixed(1)} ${ry.toFixed(1)} 0 0 ${sweepFlag} ${ex.toFixed(1)} ${ey.toFixed(1)}`,
    );
  });

  const focalPoint = {
    x: mapX((left + right) / 2),
    y: mapY((top + bottom) / 2),
  };

  return {
    spiralPath: pathParts.join(' '),
    guideLines,
    focalPoint,
  };
}
