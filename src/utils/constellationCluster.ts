/**
 * Pure clustering, distribution equalization, smooth fan-out, focal zoom,
 * and drawer snap physics helpers for Chromatic Constellation (WP3).
 *
 * Zero React Native imports so Node unit tests import directly.
 */

export type SheetSnapState = 'S0' | 'S1' | 'S2';

export interface SheetSnapPoints {
  /** Collapsed height (dock Y near screen bottom). */
  yS0: number;
  /** Half-screen interactive drawer Y (~50% screen height). */
  yS1: number;
  /** Expanded sheet top Y (`topInset + 10dp`). */
  yS2: number;
}

export interface ConstellationCluster {
  clusterId: string;
  memberIds: number[];
  cx: number;
  cy: number;
  count: number;
  dominantHex: string;
}

export interface HueEqualizerTick {
  rawDeg: number;
  mappedDeg: number;
  label: string;
}

export interface HueEqualizer {
  mapHue: (rawDeg: number) => number;
  ticks: HueEqualizerTick[];
}

const GOLDEN_ANGLE_RAD = 2.399963229728653;

/**
 * Worklet-safe cubic smoothstep in [0, 1].
 * Used for threshold-free 4x -> 8x cluster petal fan-out.
 */
export function smoothstepWorklet(edge0: number, edge1: number, x: number): number {
  'worklet';
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const raw = (x - edge0) / (edge1 - edge0);
  const t = raw < 0 ? 0 : raw > 1 ? 1 : raw;
  return t * t * (3 - 2 * t);
}

/**
 * Computes screen-space fan-out offsets along a golden-angle spiral so
 * heavily overlapping stars separate cleanly without overlapping each other.
 */
export function resolveClusterFanOffsets(
  count: number,
  baseSpacing = 44,
): Array<{ dx: number; dy: number }> {
  if (count <= 0) return [];
  if (count === 1) return [{ dx: 0, dy: 0 }];

  const offsets: Array<{ dx: number; dy: number }> = [];
  for (let i = 0; i < count; i += 1) {
    if (i === 0) {
      offsets.push({ dx: 0, dy: 0 });
      continue;
    }
    const angle = i * GOLDEN_ANGLE_RAD;
    const radius = baseSpacing * (0.68 + 0.42 * Math.sqrt(i));
    offsets.push({
      dx: Math.round(Math.cos(angle) * radius * 100) / 100,
      dy: Math.round(Math.sin(angle) * radius * 100) / 100,
    });
  }
  return offsets;
}

/**
 * Focal-point pinch transform keeping the canvas point under `(focalX, focalY)`
 * anchored to the user's fingers even when already panned away from center.
 */
export function computeFocalPinchTransform(params: {
  prevScale: number;
  prevTx: number;
  prevTy: number;
  nextScale: number;
  focalX: number;
  focalY: number;
  stageCenterX: number;
  stageCenterY: number;
}): { scale: number; tx: number; ty: number } {
  'worklet';
  const safePrevScale = params.prevScale > 0.05 ? params.prevScale : 1;
  const ratio = params.nextScale / safePrevScale;
  const focalRelX = params.focalX - params.stageCenterX;
  const focalRelY = params.focalY - params.stageCenterY;
  const tx = params.prevTx * ratio + focalRelX * (1 - ratio);
  const ty = params.prevTy * ratio + focalRelY * (1 - ratio);
  return { scale: params.nextScale, tx, ty };
}

/**
 * Applies 0.35 rubber-band resistance above `yS2` while keeping upward drag monotonic.
 */
export function applySheetDragRubberBand(rawY: number, yS2: number, yS0: number): number {
  'worklet';
  if (rawY < yS2) {
    return yS2 - (yS2 - rawY) * 0.35;
  }
  if (rawY > yS0) {
    return yS0 + (rawY - yS0) * 0.25;
  }
  return rawY;
}

/**
 * Velocity-first dual-stop drawer snap resolution (`S0 <-> S1 <-> S2`).
 * Fast flicks (`|vy| > 650`) force step transition even with small displacement;
 * downward drag past 25% of `(yS0 - yS1)` from S1 collapses cleanly to S0.
 */
export function resolveSheetSnap(
  y: number,
  vy: number,
  snaps: SheetSnapPoints,
  currentState: SheetSnapState,
): SheetSnapState {
  'worklet';
  if (Math.abs(vy) > 650) {
    if (vy < 0) {
      if (currentState === 'S0' || y > (snaps.yS0 + snaps.yS1) * 0.5) return 'S1';
      return 'S2';
    }
    if (currentState === 'S2' || y < (snaps.yS1 + snaps.yS2) * 0.5) return 'S1';
    return 'S0';
  }

  // Pulling down past 25% of the S1->S0 range collapses S1 -> S0 cleanly
  const collapseThreshold = snaps.yS1 + (snaps.yS0 - snaps.yS1) * 0.25;
  if (currentState === 'S1' && y > collapseThreshold && vy >= -120) {
    return 'S0';
  }

  const projected = y + vy * 0.18;
  const d0 = Math.abs(projected - snaps.yS0);
  const d1 = Math.abs(projected - snaps.yS1);
  const d2 = Math.abs(projected - snaps.yS2);

  if (d2 <= d1 && d2 <= d0) return 'S2';
  if (d1 <= d0) return 'S1';
  return 'S0';
}

/**
 * Blends 60% rank-quantile chroma equalization with 40% nonlinear pow(c, 0.65)
 * so mid/low saturation works spread gracefully without losing inner-to-outer semantics.
 */
export function computeEqualizedChromaRadii(
  chromas: ReadonlyArray<number>,
  baseRadii: ReadonlyArray<number>,
  isNeutrals: ReadonlyArray<boolean>,
): number[] {
  const chromaticIndices: number[] = [];
  for (let i = 0; i < chromas.length; i += 1) {
    if (!isNeutrals[i]) chromaticIndices.push(i);
  }
  if (chromaticIndices.length <= 2) {
    return [...baseRadii];
  }

  chromaticIndices.sort((a, b) => chromas[a] - chromas[b] || baseRadii[a] - baseRadii[b]);
  const quantileByIdx = new Map<number, number>();
  const denom = Math.max(1, chromaticIndices.length - 1);
  for (let r = 0; r < chromaticIndices.length; r += 1) {
    const idx = chromaticIndices[r];
    quantileByIdx.set(idx, 0.21 + (r / denom) * 0.72);
  }

  return baseRadii.map((base, idx) => {
    if (isNeutrals[idx]) return base;
    const q = quantileByIdx.get(idx) ?? base;
    return 0.6 * q + 0.4 * base;
  });
}

const DEFAULT_HUE_TICKS = [0, 60, 120, 180, 240, 300];

/**
 * Piecewise monotone hue equalizer (strength = 0.35) + aligned polar tick mapping
 * so crowded hue bands open up cleanly while preserving degree labels with star angles.
 */
export function buildHueEqualizer(chromaticHues: ReadonlyArray<number>): HueEqualizer {
  if (chromaticHues.length < 8) {
    return {
      mapHue: (deg: number) => ((deg % 360) + 360) % 360,
      ticks: DEFAULT_HUE_TICKS.map((deg) => ({ rawDeg: deg, mappedDeg: deg, label: `${deg}°` })),
    };
  }

  const BINS = 24;
  const binWidth = 360 / BINS;
  const counts = new Array<number>(BINS).fill(0);
  for (const h of chromaticHues) {
    const norm = ((h % 360) + 360) % 360;
    const b = Math.min(BINS - 1, Math.floor(norm / binWidth));
    counts[b] += 1;
  }

  // Smooth floor ensures every bin has strictly positive mass (strict monotonicity!)
  const smoothed = counts.map((c) => c + 0.35 * (chromaticHues.length / BINS));
  const totalMass = smoothed.reduce((acc, v) => acc + v, 0);
  const cdf = new Array<number>(BINS + 1).fill(0);
  let acc = 0;
  for (let i = 0; i < BINS; i += 1) {
    acc += smoothed[i];
    cdf[i + 1] = (acc / totalMass) * 360;
  }
  cdf[BINS] = 360;

  const mapHue = (rawDeg: number): number => {
    const norm = ((rawDeg % 360) + 360) % 360;
    const exactBin = norm / binWidth;
    const b = Math.min(BINS - 1, Math.floor(exactBin));
    const frac = exactBin - b;
    const cdfDeg = cdf[b] + frac * (cdf[b + 1] - cdf[b]);
    const blended = 0.65 * norm + 0.35 * cdfDeg;
    return blended >= 360 ? blended - 360 : blended;
  };

  return {
    mapHue,
    ticks: DEFAULT_HUE_TICKS.map((deg) => ({
      rawDeg: deg,
      mappedDeg: mapHue(deg),
      label: `${deg}°`,
    })),
  };
}

/**
 * Spatial-grid cluster detection (`>= 2` close stars) assigning deterministic golden-angle
 * screen-space fan-out offsets per cluster member.
 */
export function detectAndAttachClusters<
  T extends { id: number; x: number; y: number; hex: string; isFavorite: boolean },
>(
  nodes: ReadonlyArray<T>,
  canvasSize: number,
): {
  clusters: ConstellationCluster[];
  byNodeId: Map<number, { clusterId: string | null; fanDx: number; fanDy: number }>;
} {
  const byNodeId = new Map<number, { clusterId: string | null; fanDx: number; fanDy: number }>();
  if (nodes.length < 2) {
    for (const n of nodes) byNodeId.set(n.id, { clusterId: null, fanDx: 0, fanDy: 0 });
    return { clusters: [], byNodeId };
  }

  const cellSize = Math.max(14, canvasSize * 0.048);
  const buckets = new Map<string, T[]>();
  for (const n of nodes) {
    const key = `${Math.floor(n.x / cellSize)},${Math.floor(n.y / cellSize)}`;
    const list = buckets.get(key);
    if (list) list.push(n);
    else buckets.set(key, [n]);
  }

  const clusters: ConstellationCluster[] = [];
  let clusterOrdinal = 0;

  for (const bucket of buckets.values()) {
    if (bucket.length < 2) {
      byNodeId.set(bucket[0].id, { clusterId: null, fanDx: 0, fanDy: 0 });
      continue;
    }

    clusterOrdinal += 1;
    const sorted = [...bucket].sort(
      (a, b) => Number(b.isFavorite) - Number(a.isFavorite) || a.id - b.id,
    );
    const clusterId = `cluster-${clusterOrdinal}-${sorted[0].id}`;
    const cx = sorted.reduce((s, n) => s + n.x, 0) / sorted.length;
    const cy = sorted.reduce((s, n) => s + n.y, 0) / sorted.length;
    const offsets = resolveClusterFanOffsets(sorted.length, 46);

    for (let i = 0; i < sorted.length; i += 1) {
      const offset = offsets[i] ?? { dx: 0, dy: 0 };
      byNodeId.set(sorted[i].id, {
        clusterId,
        fanDx: offset.dx,
        fanDy: offset.dy,
      });
    }

    clusters.push({
      clusterId,
      memberIds: sorted.map((m) => m.id),
      cx,
      cy,
      count: sorted.length,
      dominantHex: sorted[0].hex,
    });
  }

  // Merge/suppress nearby cluster badges (< minBadgeSep px apart) so ×N pills never pile on top of each other
  const mergedClusters: ConstellationCluster[] = [];
  const sortedBySize = [...clusters].sort((a, b) => b.count - a.count || a.cx - b.cx);
  const minBadgeSepSq = 28 * 28;
  for (const cl of sortedBySize) {
    let absorbed = false;
    for (const kept of mergedClusters) {
      const dx = cl.cx - kept.cx;
      const dy = cl.cy - kept.cy;
      if (dx * dx + dy * dy < minBadgeSepSq) {
        const total = kept.count + cl.count;
        kept.cx = (kept.cx * kept.count + cl.cx * cl.count) / total;
        kept.cy = (kept.cy * kept.count + cl.cy * cl.count) / total;
        kept.memberIds = [...kept.memberIds, ...cl.memberIds];
        kept.count = kept.memberIds.length;
        absorbed = true;
        break;
      }
    }
    if (!absorbed) {
      mergedClusters.push({ ...cl, memberIds: [...cl.memberIds] });
    }
  }

  return { clusters: mergedClusters, byNodeId };
}
