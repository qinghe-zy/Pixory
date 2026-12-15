/**
 * Pure physics, stratified scatter layout, stack-gather layout, and dual-peak shake detector
 * for TabletopScatterModal ("桌面散落相纸堆").
 *
 * Zero React Native runtime dependencies — 100% unit-testable in Node.
 */

export type TabletopCardVariant = 'polaroid' | 'fine-border' | 'warm-proof';

export interface TabletopCardLayout {
  readonly imageId: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rotationDeg: number;
  readonly variant: TabletopCardVariant;
  readonly initialZIndex: number;
}

export interface ShakeDetectorState {
  firstPeakAtMs: number | null;
  lastTriggerAtMs: number;
}

export const TABLETOP_MAX_CARDS = 18;
export const SHAKE_DELTA_THRESHOLD_MS2 = 11.5;
export const SHAKE_WINDOW_MS = 350;
export const SHAKE_COOLDOWN_MS = 950;
const GRAVITY_MS2 = 9.81;

function createSeededRng(seed: number): () => number {
  let state = (seed >>> 0) || 0x9e3779b9;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

/**
 * Selects up to `maxCount` (default 18) static images with deterministic seed shuffling
 * so memory stays strictly bounded on Android while supporting "换一批" refresh.
 */
export function selectTabletopBatch<T extends { id: number; mediaType?: string; isFavorite?: boolean }>(
  images: readonly T[],
  seed: number,
  maxCount = TABLETOP_MAX_CARDS,
): T[] {
  const safeMax = Math.max(1, Math.min(TABLETOP_MAX_CARDS, Math.floor(maxCount)));
  const staticItems = images.filter((item) => item.mediaType !== 'video');
  if (staticItems.length <= safeMax) {
    return [...staticItems];
  }

  const rng = createSeededRng(seed);
  const shuffled = [...staticItems];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = shuffled[i];
    shuffled[i] = shuffled[j];
    shuffled[j] = tmp;
  }

  // Gently prioritize up to half favorites so beloved pieces frequently appear on the tabletop
  const favorites = shuffled.filter((it) => Boolean(it.isFavorite));
  const others = shuffled.filter((it) => !it.isFavorite);
  const favQuota = Math.min(favorites.length, Math.ceil(safeMax * 0.5));
  const picked = [
    ...favorites.slice(0, favQuota),
    ...others.slice(0, safeMax - favQuota),
  ];
  if (picked.length < safeMax) {
    picked.push(...favorites.slice(favQuota, favQuota + (safeMax - picked.length)));
  }
  return picked.slice(0, safeMax);
}

function computeCardBox(
  imgWidth: number | null | undefined,
  imgHeight: number | null | undefined,
  tableWidth: number,
  variant: TabletopCardVariant,
): { width: number; height: number } {
  const baseShort = clamp(Math.round(tableWidth * 0.34), 106, 148);
  const w = imgWidth && imgWidth > 0 ? imgWidth : 4;
  const h = imgHeight && imgHeight > 0 ? imgHeight : 5;
  const aspect = clamp(w / h, 0.56, 1.78);

  let artW: number;
  let artH: number;
  if (aspect >= 1) {
    artW = Math.round(baseShort * Math.min(1.24, Math.sqrt(aspect)));
    artH = Math.round(artW / aspect);
  } else {
    artH = Math.round(baseShort * Math.min(1.24, Math.sqrt(1 / aspect)));
    artW = Math.round(artH * aspect);
  }

  const sidePad = variant === 'fine-border' ? 6 : 8;
  const topPad = variant === 'fine-border' ? 6 : 8;
  const bottomPad = variant === 'polaroid' ? 24 : variant === 'warm-proof' ? 16 : 6;

  return {
    width: artW + sidePad * 2,
    height: artH + topPad + bottomPad,
  };
}

export function clampTabletopPosition(
  x: number,
  y: number,
  cardWidth: number,
  cardHeight: number,
  tableWidth: number,
  tableHeight: number,
  topInset = 0,
  bottomInset = 0,
): { x: number; y: number } {
  const marginX = 8;
  const minX = marginX;
  const maxX = Math.max(minX, tableWidth - cardWidth - marginX);
  const minY = Math.max(12, topInset + 16);
  const maxY = Math.max(minY, tableHeight - cardHeight - Math.max(76, bottomInset + 64));
  return {
    x: clamp(x, minX, maxX),
    y: clamp(y, minY, maxY),
  };
}

const VARIANTS: ReadonlyArray<TabletopCardVariant> = ['polaroid', 'warm-proof', 'fine-border'];

/**
 * Generates an organic stratified-jitter scatter across the dark linen tabletop
 * with `-9° ~ +9°` natural angles so cards feel tossed by hand without piling in one spot.
 */
export function generateScatteredLayout<
  T extends { id: number; width?: number | null; height?: number | null },
>(
  items: readonly T[],
  tableWidth: number,
  tableHeight: number,
  topInset: number,
  bottomInset: number,
  seed: number,
): TabletopCardLayout[] {
  const count = items.length;
  if (count === 0) return [];

  const safeW = Math.max(240, tableWidth);
  const safeH = Math.max(360, tableHeight);
  const rng = createSeededRng(seed ^ 0x45d9f3b);

  const cols = count <= 4 ? 2 : 3;
  const rows = Math.max(1, Math.ceil(count / cols));
  const usableTop = topInset + 28;
  const usableBottom = safeH - Math.max(88, bottomInset + 72);
  const usableH = Math.max(180, usableBottom - usableTop);
  const usableW = Math.max(180, safeW - 24);
  const cellW = usableW / cols;
  const cellH = usableH / rows;

  // Permute grid cells deterministically so scatter order feels fresh each shuffle
  const cellOrder = Array.from({ length: rows * cols }, (_, idx) => idx);
  for (let i = cellOrder.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = cellOrder[i];
    cellOrder[i] = cellOrder[j];
    cellOrder[j] = tmp;
  }

  return items.map((item, idx) => {
    const variant = VARIANTS[(idx + Math.floor(rng() * VARIANTS.length)) % VARIANTS.length];
    const box = computeCardBox(item.width, item.height, safeW, variant);
    const cellIdx = cellOrder[idx % cellOrder.length];
    const col = cellIdx % cols;
    const row = Math.floor(cellIdx / cols);

    const cx = 12 + (col + 0.5 + (rng() - 0.5) * 0.56) * cellW;
    const cy = usableTop + (row + 0.5 + (rng() - 0.5) * 0.56) * cellH;
    const pos = clampTabletopPosition(
      cx - box.width * 0.5,
      cy - box.height * 0.5,
      box.width,
      box.height,
      safeW,
      safeH,
      topInset,
      bottomInset,
    );

    const rotationDeg = Number(((rng() - 0.5) * 18).toFixed(2)); // -9° ~ +9°
    return {
      imageId: item.id,
      x: Math.round(pos.x),
      y: Math.round(pos.y),
      width: box.width,
      height: box.height,
      rotationDeg,
      variant,
      initialZIndex: idx + 1,
    };
  });
}

/**
 * Generates a neatly gathered central stack of photo prints (pinch-to-gather state).
 */
export function generateGatheredStackLayout(
  scattered: readonly TabletopCardLayout[],
  tableWidth: number,
  tableHeight: number,
  topInset: number,
  bottomInset: number,
  seed: number,
): TabletopCardLayout[] {
  const safeW = Math.max(240, tableWidth);
  const safeH = Math.max(360, tableHeight);
  const rng = createSeededRng(seed ^ 0x1b873593);
  const centerX = safeW * 0.5;
  const centerY = topInset + (safeH - topInset - bottomInset - 56) * 0.48;

  return scattered.map((card, idx) => {
    const jitterX = (rng() - 0.5) * 10;
    const jitterY = (rng() - 0.5) * 10 - idx * 0.45;
    const pos = clampTabletopPosition(
      centerX - card.width * 0.5 + jitterX,
      centerY - card.height * 0.5 + jitterY,
      card.width,
      card.height,
      safeW,
      safeH,
      topInset,
      bottomInset,
    );
    return {
      ...card,
      x: Math.round(pos.x),
      y: Math.round(pos.y),
      rotationDeg: Number(((rng() - 0.5) * 9).toFixed(2)), // -4.5° ~ +4.5° neat stack
    };
  });
}

/**
 * Dual-peak shake detection (WP5 Guardrail #5):
 * Requires `|‖a‖ - 9.81| > threshold` to cross twice within 350ms (plus 950ms cooldown),
 * preventing accidental re-scatters when setting the phone down on a desk.
 */
export function evaluateDualPeakShake(
  magnitudeMs2: number,
  nowMs: number,
  state: ShakeDetectorState,
  thresholdMs2 = SHAKE_DELTA_THRESHOLD_MS2,
): boolean {
  if (!Number.isFinite(magnitudeMs2) || !Number.isFinite(nowMs)) {
    return false;
  }
  if (nowMs - state.lastTriggerAtMs < SHAKE_COOLDOWN_MS) {
    return false;
  }
  const delta = Math.abs(magnitudeMs2 - GRAVITY_MS2);
  if (delta <= thresholdMs2) {
    return false;
  }

  if (state.firstPeakAtMs == null || nowMs - state.firstPeakAtMs > SHAKE_WINDOW_MS) {
    state.firstPeakAtMs = nowMs;
    return false;
  }

  // Require at least 45ms separation so two consecutive samples of the same single bump don't double-count
  if (nowMs - state.firstPeakAtMs < 45) {
    return false;
  }

  state.firstPeakAtMs = null;
  state.lastTriggerAtMs = nowMs;
  return true;
}

/**
 * Computes realistic off-center angular fling velocity (deg/s) when a user flicks a photo print
 * across the tabletop, combining lever-arm cross-product torque and translational flick spin.
 */
export function computeFlingAngularVelocity(
  grabOffsetX: number,
  grabOffsetY: number,
  velocityX: number,
  velocityY: number,
  cardWidth: number,
  cardHeight: number,
): number {
  const safeW = Math.max(40, Number.isFinite(cardWidth) ? cardWidth : 120);
  const safeH = Math.max(40, Number.isFinite(cardHeight) ? cardHeight : 150);
  const gx = clamp(grabOffsetX / (safeW * 0.5), -1, 1);
  const gy = clamp(grabOffsetY / (safeH * 0.5), -1, 1);
  const vx = Number.isFinite(velocityX) ? velocityX : 0;
  const vy = Number.isFinite(velocityY) ? velocityY : 0;

  // 2D cross-product torque (lever arm x linear velocity) + subtle linear drag twist
  const torque = (gx * vy - gy * vx) * 0.085;
  const linearTwist = vx * 0.032;
  return clamp(torque + linearTwist, -240, 240);
}
