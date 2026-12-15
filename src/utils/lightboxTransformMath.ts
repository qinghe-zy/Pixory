/**
 * Pure worklet-safe transform math & King-of-the-Hill cull queue helpers for LightboxCompareModal.
 *
 * Coordinate & transform contract:
 * - `(focalX, focalY)` are relative to the canvas center `(0, 0)`.
 * - Animated view transform order is strictly `[{ translateX }, { translateY }, { scale }]`,
 *   so any local point `q` maps to screen point `p = scale * q + translate`.
 * - Locked zoom computes ONE shared feasible scale factor `kEff` for both A and B so hitting
 *   either image's min/max zoom boundary NEVER drifts aligned points apart.
 */

export const LIGHTBOX_MIN_SCALE_A = 1;
export const LIGHTBOX_MAX_SCALE_A = 8;
export const LIGHTBOX_MIN_SCALE_B = 0.5;
export const LIGHTBOX_MAX_SCALE_B = 10;

export interface LightboxLayerTransform {
  scale: number;
  tx: number;
  ty: number;
}

export interface LightboxRelativeGestureDelta {
  focalX: number;
  focalY: number;
  scaleFactor: number;
  dx: number;
  dy: number;
}

export interface LightboxLockedTransformResult {
  a: LightboxLayerTransform;
  b: LightboxLayerTransform;
  kEff: number;
}

export function clampLightboxNumber(val: number, min: number, max: number): number {
  'worklet';
  return val < min ? min : val > max ? max : val;
}

/**
 * Applies a linked pan + zoom gesture to both A and B around screen-center-relative focal point
 * `(focalX, focalY)` using ONE shared effective scale multiplier `kEff`.
 * Guarantees sub-pixel invariance of any previously aligned point `P` across the entire zoom range.
 */
export function applyLockedRelativeTransform(
  a0: LightboxLayerTransform,
  b0: LightboxLayerTransform,
  gesture: LightboxRelativeGestureDelta,
): LightboxLockedTransformResult {
  'worklet';
  const safeSA0 = Math.max(0.01, a0.scale);
  const safeSB0 = Math.max(0.01, b0.scale);
  const kMin = Math.max(LIGHTBOX_MIN_SCALE_A / safeSA0, LIGHTBOX_MIN_SCALE_B / safeSB0);
  const kMax = Math.min(LIGHTBOX_MAX_SCALE_A / safeSA0, LIGHTBOX_MAX_SCALE_B / safeSB0);
  const kEff =
    kMin <= kMax ? clampLightboxNumber(gesture.scaleFactor, kMin, kMax) : 1;

  const fx = gesture.focalX;
  const fy = gesture.focalY;

  const a: LightboxLayerTransform = {
    scale: safeSA0 * kEff,
    tx: fx + (a0.tx - fx) * kEff + gesture.dx,
    ty: fy + (a0.ty - fy) * kEff + gesture.dy,
  };

  const b: LightboxLayerTransform = {
    scale: safeSB0 * kEff,
    tx: fx + (b0.tx - fx) * kEff + gesture.dx,
    ty: fy + (b0.ty - fy) * kEff + gesture.dy,
  };

  return { a, b, kEff };
}

/**
 * Applies an independent pan + zoom gesture exclusively to B while decoupled (`🔓 微调 B`).
 */
export function applyUnlockedBTransform(
  b0: LightboxLayerTransform,
  gesture: LightboxRelativeGestureDelta,
): LightboxLayerTransform {
  'worklet';
  const safeSB0 = Math.max(0.01, b0.scale);
  const nextScale = clampLightboxNumber(
    safeSB0 * gesture.scaleFactor,
    LIGHTBOX_MIN_SCALE_B,
    LIGHTBOX_MAX_SCALE_B,
  );
  const kB = nextScale / safeSB0;
  const fx = gesture.focalX;
  const fy = gesture.focalY;

  return {
    scale: nextScale,
    tx: fx + (b0.tx - fx) * kB + gesture.dx,
    ty: fy + (b0.ty - fy) * kB + gesture.dy,
  };
}

/**
 * Prevents accidental soft-delete of a pinned King-of-the-Hill champion.
 */
export function canCullLightboxSlot(
  slotImageId: number | null | undefined,
  pinnedImageId: number | null | undefined,
): boolean {
  if (slotImageId == null) return false;
  if (pinnedImageId == null) return true;
  return slotImageId !== pinnedImageId;
}

/**
 * Steps the challenger slot forward (`+1`) or backward (`-1`) through the live candidate pool,
 * always skipping the image currently occupying the opposite slot.
 */
export function resolveNextChallengerId(
  candidateIds: readonly number[],
  currentSlotId: number | null,
  otherSlotId: number | null,
  direction: 1 | -1,
): number | null {
  const pool = candidateIds.filter((id) => id !== otherSlotId);
  if (pool.length === 0) return null;
  if (pool.length === 1) return pool[0];
  const curIdx = currentSlotId != null ? pool.indexOf(currentSlotId) : -1;
  if (curIdx < 0) return pool[0];
  const nextIdx = (curIdx + direction + pool.length) % pool.length;
  return pool[nextIdx];
}

export interface LightboxCullTransition {
  remainingIds: number[];
  nextSlotAId: number | null;
  nextSlotBId: number | null;
  finalWinnerId: number | null;
}

/**
 * Computes the next A/B slot assignment immediately after culling `culledId` in slot `'A' | 'B'`.
 */
export function resolveLightboxAfterCull(
  candidateIds: readonly number[],
  culledId: number,
  slotAId: number | null,
  slotBId: number | null,
  culledSlot: 'A' | 'B',
): LightboxCullTransition {
  const oldIdx = candidateIds.indexOf(culledId);
  const remainingIds = candidateIds.filter((id) => id !== culledId);

  if (remainingIds.length === 0) {
    return {
      remainingIds,
      nextSlotAId: null,
      nextSlotBId: null,
      finalWinnerId: null,
    };
  }

  if (remainingIds.length === 1) {
    return {
      remainingIds,
      nextSlotAId: remainingIds[0],
      nextSlotBId: null,
      finalWinnerId: remainingIds[0],
    };
  }

  const survivorId = culledSlot === 'A' ? slotBId : slotAId;
  const fallbackSurvivor =
    survivorId != null && remainingIds.includes(survivorId) ? survivorId : remainingIds[0];

  // Prefer the candidate immediately following the culled image's former position
  const searchPool = remainingIds.filter((id) => id !== fallbackSurvivor);
  let replacementId = searchPool[0] ?? null;
  if (oldIdx >= 0 && searchPool.length > 0) {
    const startIdx = Math.min(oldIdx, remainingIds.length - 1);
    for (let offset = 0; offset < remainingIds.length; offset += 1) {
      const candidate = remainingIds[(startIdx + offset) % remainingIds.length];
      if (candidate !== fallbackSurvivor) {
        replacementId = candidate;
        break;
      }
    }
  }

  if (culledSlot === 'A') {
    return {
      remainingIds,
      nextSlotAId: replacementId,
      nextSlotBId: fallbackSurvivor,
      finalWinnerId: null,
    };
  }

  return {
    remainingIds,
    nextSlotAId: fallbackSurvivor,
    nextSlotBId: replacementId,
    finalWinnerId: null,
  };
}
