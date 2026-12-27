/**
 * Pure math and state machine for the Cinema Jog-Wheel & Frame Studio (WP1).
 * Zero React Native imports so it can be unit-tested directly in Node.
 */

export const DEFAULT_VIDEO_FPS = 24;
export const DEFAULT_PX_PER_FRAME = 14;
export const MIN_AB_LOOP_SPAN_SEC = 0.25;
export const VIDEO_BARCODE_SLICE_COUNT = 48;

export interface JogStepResult {
  targetTimeSec: number;
  frameIndex: number;
  didCrossFrameDetent: boolean;
}

export interface AbLoopRange {
  startSec: number;
  endSec: number;
}

/**
 * Computes frame-accurate jog-wheel scrubbing time and ratchet haptic trigger state.
 */
export function computeJogStepTime(
  anchorTimeSec: number,
  deltaPx: number,
  fps: number = DEFAULT_VIDEO_FPS,
  pxPerFrame: number = DEFAULT_PX_PER_FRAME,
  durationSec: number = 0,
): JogStepResult {
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : DEFAULT_VIDEO_FPS;
  const safePxPerFrame =
    Number.isFinite(pxPerFrame) && pxPerFrame > 0 ? pxPerFrame : DEFAULT_PX_PER_FRAME;
  const safeDuration = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
  const safeAnchor = Number.isFinite(anchorTimeSec) ? Math.max(0, anchorTimeSec) : 0;
  const safeDelta = Number.isFinite(deltaPx) ? deltaPx : 0;

  const anchorFrame = Math.round(safeAnchor * safeFps);
  // Dragging left advances forward like a physical filmstrip under a loupe.
  const frameDelta = Math.round(-safeDelta / safePxPerFrame);
  const rawFrame = anchorFrame + frameDelta;
  const maxFrame = safeDuration > 0 ? Math.max(0, Math.floor(safeDuration * safeFps)) : Math.max(0, rawFrame);
  const clampedFrame = Math.max(0, Math.min(maxFrame, rawFrame));
  const rawTarget = clampedFrame / safeFps;
  const targetTimeSec = safeDuration > 0 ? Math.max(0, Math.min(safeDuration, rawTarget)) : Math.max(0, rawTarget);

  return {
    targetTimeSec,
    frameIndex: clampedFrame,
    didCrossFrameDetent: clampedFrame !== anchorFrame,
  };
}

/**
 * Steps exactly +/- `deltaFrames` frames from the current timestamp.
 */
export function stepVideoByFrames(
  currentTimeSec: number,
  deltaFrames: number,
  fps: number = DEFAULT_VIDEO_FPS,
  durationSec: number = 0,
): number {
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : DEFAULT_VIDEO_FPS;
  const safeDuration = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
  const currentFrame = Math.round(Math.max(0, Number.isFinite(currentTimeSec) ? currentTimeSec : 0) * safeFps);
  const nextFrame = Math.max(0, currentFrame + Math.trunc(deltaFrames));
  const nextTime = nextFrame / safeFps;
  if (safeDuration <= 0) {
    return nextTime;
  }
  return Math.max(0, Math.min(safeDuration, nextTime));
}

/**
 * Normalizes A-B loop endpoints, auto-swapping if B < A and enforcing minimum span >= 0.25s.
 */
export function normalizeAbLoopRange(
  pointASec: number | null | undefined,
  pointBSec: number | null | undefined,
  durationSec: number,
  minSpanSec: number = MIN_AB_LOOP_SPAN_SEC,
): AbLoopRange | null {
  if (
    pointASec == null ||
    pointBSec == null ||
    !Number.isFinite(pointASec) ||
    !Number.isFinite(pointBSec) ||
    !Number.isFinite(durationSec) ||
    durationSec <= 0
  ) {
    return null;
  }

  const clampedA = Math.max(0, Math.min(durationSec, pointASec));
  const clampedB = Math.max(0, Math.min(durationSec, pointBSec));
  let startSec = Math.min(clampedA, clampedB);
  let endSec = Math.max(clampedA, clampedB);
  const safeMinSpan = Math.min(durationSec, Math.max(0.05, minSpanSec));

  if (endSec - startSec < safeMinSpan) {
    if (startSec + safeMinSpan <= durationSec) {
      endSec = startSec + safeMinSpan;
    } else {
      endSec = durationSec;
      startSec = Math.max(0, endSec - safeMinSpan);
    }
  }

  return { startSec, endSec };
}

/**
 * Returns true when playback should wrap seamlessly back to `loopRange.startSec`.
 */
export function shouldWrapAbLoop(
  currentTimeSec: number,
  loopRange: AbLoopRange | null | undefined,
): boolean {
  if (!loopRange || !Number.isFinite(currentTimeSec)) {
    return false;
  }
  return currentTimeSec >= loopRange.endSec;
}

/**
 * Computes evenly spaced storyboard/barcode sampling timestamps while skipping head/tail 4% black fades.
 */
export function computeStoryboardSampleTimestamps(
  durationSec: number,
  gridCount: number,
): number[] {
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return [];
  }
  const safeCount = Math.max(1, Math.floor(gridCount));
  if (safeCount === 1) {
    return [Number((durationSec * 0.5).toFixed(3))];
  }
  const headMargin = durationSec >= 2 ? durationSec * 0.04 : 0;
  const tailMargin = durationSec >= 2 ? durationSec * 0.04 : 0;
  const usableSpan = Math.max(0.01, durationSec - headMargin - tailMargin);
  const step = usableSpan / (safeCount - 1);

  const out: number[] = [];
  for (let i = 0; i < safeCount; i += 1) {
    const raw = headMargin + i * step;
    const clamped = Math.max(0, Math.min(Math.max(0, durationSec - 0.01), raw));
    out.push(Number(clamped.toFixed(3)));
  }
  return out;
}

/**
 * Formats milliseconds into crisp movie timecode `MM:SS.FF` (24fps frame index).
 */
export function formatFrameTimecode(
  timeMs: number,
  fps: number = DEFAULT_VIDEO_FPS,
): string {
  const safeMs = Number.isFinite(timeMs) ? Math.max(0, timeMs) : 0;
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : DEFAULT_VIDEO_FPS;
  const totalSec = Math.floor(safeMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const fracSec = (safeMs % 1000) / 1000;
  const frame = Math.min(Math.max(0, Math.floor(safeFps) - 1), Math.floor(fracSec * safeFps));
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  const ff = String(frame).padStart(2, '0');
  return `${mm}:${ss}.${ff}`;
}

export function parseVideoBarcodeJson(raw: string | null | undefined): string[] | null {
  if (!raw || typeof raw !== 'string') {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length < 4) {
      return null;
    }
    const valid: string[] = [];
    for (const item of parsed) {
      if (typeof item === 'string' && /^#[0-9a-fA-F]{6}$/.test(item)) {
        valid.push(item.toUpperCase());
      }
    }
    return valid.length >= 4 ? valid : null;
  } catch {
    return null;
  }
}

export function serializeVideoBarcodeHexes(hexes: readonly string[]): string {
  const clean = hexes
    .filter((h) => /^#[0-9a-fA-F]{6}$/.test(h))
    .map((h) => h.toUpperCase());
  return JSON.stringify(clean);
}
