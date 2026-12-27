/**
 * Pure mathematical 3-frequency deterministic Deckle Edge (手撕棉纸) path generator.
 *
 * Architectural & aesthetic invariants:
 * - Zero React Native imports so Node unit tests & WebView/Skia/SVG share 100% identical paths.
 * - Gentle organic hand-torn amplitude (±1.5–2.5dp at 280dp baseline, scaled proportionally for HD)
 *   to eliminate pinking-shears / deep sawtooth artifacts.
 * - Non-uniform mid-frequency breaks + low-frequency tearing drift + subtle micro-fiber tooth.
 * - Softly tucked organic corners (no sharp mechanical 90° corners).
 * - Strictly < 200 total vertices across all 4 edges with bounded LRU cache keyed by (w, h, seed).
 */

export interface DeckleEdgeInput {
  width: number;
  height: number;
  seed: number;
  /** Optional explicit max amplitude in px (defaults to ~1.95dp scaled by shortEdge/280, clamped gently). */
  ampPx?: number;
  /** Optional pulp core outset in px (defaults to ~1.9dp scaled by shortEdge/280). */
  pulpOutsetPx?: number;
}

export interface DeckleEdgeGeometry {
  seed: number;
  width: number;
  height: number;
  ampPx: number;
  pulpOutsetPx: number;
  featherPx: number;
  safeInsetPx: number;
  vertexCount: number;
  /** Core torn cotton paper silhouette. */
  mainPathD: string;
  /** Outset soft translucent torn cotton pulp halo path. */
  pulpOuterPathD: string;
  /** Secondary subtly shifted pulp path (for OTA dual-layer fluffy cotton edge). */
  pulpShiftPathD: string;
  /** Subtle top-left lit inner edge polyline (adds gentle paper thickness without harsh stroke). */
  topLeftHighlightPathD: string;
}

interface Point2D {
  x: number;
  y: number;
}

const MAX_CACHE_ENTRIES = 160;
const deckleCache = new Map<string, DeckleEdgeGeometry>();

function fmt(n: number): string {
  return Number.isFinite(n) ? Number(n.toFixed(2)).toString() : '0';
}

function createMulberry32(seed: number): () => number {
  let state = (Math.abs(Math.floor(seed)) || 1) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates organic 3-frequency normal displacement samples along one edge:
 * 1) Low-frequency gentle tearing drift (2–3 broad bends)
 * 2) Mid-frequency non-uniform width/depth cotton breaks (breaks periodic regularity)
 * 3) High-frequency delicate pulp micro-tooth
 */
function generateEdgeSamples(
  edgeLength: number,
  targetSteps: number,
  ampPx: number,
  rng: () => number,
): Array<{ t: number; mainDisp: number; pulpExtra: number; shiftExtra: number }> {
  const steps = Math.max(18, Math.min(44, targetSteps));

  // Non-uniform parameter spacing `t in [0, 1]` to prevent pinking-shears rhythmic periodicity
  const rawSteps: number[] = [];
  let sumW = 0;
  for (let i = 0; i < steps; i += 1) {
    // Organic cluster variation between 0.58 and 1.55
    const w = 0.58 + rng() * 0.97;
    rawSteps.push(w);
    sumW += w;
  }

  const ts: number[] = [0];
  let acc = 0;
  for (let i = 0; i < steps; i += 1) {
    acc += rawSteps[i] / sumW;
    ts.push(i === steps - 1 ? 1 : acc);
  }

  // Low-frequency tearing drift parameters (gentle bow)
  const lowPhase1 = rng() * Math.PI * 2;
  const lowPhase2 = rng() * Math.PI * 2;
  const lowFreq1 = 1.4 + rng() * 1.1; // ~1.4-2.5 cycles across edge
  const lowFreq2 = 2.8 + rng() * 1.4;

  // Mid-frequency non-uniform break anchors (6-9 random ledges with variable widths)
  const breakCount = 6 + Math.floor(rng() * 4);
  const breaks: Array<{ center: number; width: number; amp: number }> = [];
  for (let b = 0; b < breakCount; b += 1) {
    breaks.push({
      center: 0.08 + rng() * 0.84,
      width: 0.045 + rng() * 0.095,
      amp: (rng() * 2 - 1) * ampPx * 0.42,
    });
  }

  const results: Array<{ t: number; mainDisp: number; pulpExtra: number; shiftExtra: number }> = [];
  const scaleBias = Math.min(1.15, Math.max(0.85, edgeLength / 260));

  for (let i = 0; i < ts.length; i += 1) {
    const t = ts[i];
    // Smooth envelope at corners so all 4 corners tuck softly inward without spikes
    const cornerDist = Math.min(t, 1 - t);
    const cornerEnv = Math.min(1, cornerDist / 0.09);
    const smoothEnv = cornerEnv * cornerEnv * (3 - 2 * cornerEnv);

    // 1. Low-frequency gentle drift (~42% of amplitude)
    const low =
      (Math.sin(t * Math.PI * lowFreq1 + lowPhase1) * 0.65 +
        Math.sin(t * Math.PI * lowFreq2 + lowPhase2) * 0.35) *
      ampPx *
      0.42;

    // 2. Mid-frequency non-uniform wide/narrow cotton breaks (~38% of amplitude)
    let mid = 0;
    for (let b = 0; b < breaks.length; b += 1) {
      const br = breaks[b];
      const d = (t - br.center) / br.width;
      if (Math.abs(d) < 2.2) {
        mid += br.amp * Math.exp(-d * d);
      }
    }

    // 3. High-frequency delicate pulp micro-tooth (~20% of amplitude)
    const high = (rng() * 2 - 1) * ampPx * 0.22 * scaleBias;

    // Hard clamp main displacement inside [-ampPx, +ampPx] so edges stay serene & tactile
    const rawMain = (low + mid + high) * smoothEnv;
    const mainDisp = Math.max(-ampPx, Math.min(ampPx, rawMain));

    // Pulp halo swells organically outside main contour (slightly uneven cotton wisps)
    const pulpExtra = (0.72 + rng() * 0.56) * (0.55 + 0.45 * smoothEnv);
    const shiftExtra = (rng() * 2 - 1) * 0.48;

    results.push({ t, mainDisp, pulpExtra, shiftExtra });
  }

  return results;
}

function pointsToClosedSvgPath(pts: ReadonlyArray<Point2D>): string {
  if (pts.length < 3) return '';
  const parts: string[] = [`M${fmt(pts[0].x)} ${fmt(pts[0].y)}`];
  for (let i = 1; i < pts.length; i += 1) {
    parts.push(`L${fmt(pts[i].x)} ${fmt(pts[i].y)}`);
  }
  parts.push('Z');
  return parts.join(' ');
}

function pointsToOpenSvgPath(pts: ReadonlyArray<Point2D>): string {
  if (pts.length < 2) return '';
  const parts: string[] = [`M${fmt(pts[0].x)} ${fmt(pts[0].y)}`];
  for (let i = 1; i < pts.length; i += 1) {
    parts.push(`L${fmt(pts[i].x)} ${fmt(pts[i].y)}`);
  }
  return parts.join(' ');
}

/**
 * Computes deterministic, cached 3-frequency Deckle Edge geometry for a sheet of `width x height`.
 */
export function generateDeckleEdgeGeometry(input: DeckleEdgeInput): DeckleEdgeGeometry {
  const W = Math.max(40, Math.round(input.width));
  const H = Math.max(40, Math.round(input.height));
  const safeSeed = (Math.abs(Math.floor(input.seed)) || 1) >>> 0;
  const shortEdge = Math.min(W, H);
  const scale = shortEdge / 280;

  // Aesthetic discipline: gentle ±1.5–2.4dp amplitude at 280dp preview (scales linearly for HD export)
  const ampPx =
    typeof input.ampPx === 'number' && input.ampPx > 0
      ? input.ampPx
      : Number(Math.max(1.2, Math.min(2.45 * Math.max(1, scale), 2.05 * scale)).toFixed(2));
  const pulpOutsetPx =
    typeof input.pulpOutsetPx === 'number' && input.pulpOutsetPx > 0
      ? input.pulpOutsetPx
      : Number(Math.max(1.2, 2.05 * scale).toFixed(2));
  const featherPx = Number(Math.max(1.2, 1.85 * scale).toFixed(2));

  const cacheKey = `${W}x${H}:${safeSeed}:${ampPx}:${pulpOutsetPx}`;
  const cached = deckleCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const rng = createMulberry32(safeSeed * 2654435761 + W * 31 + H * 17);

  // Reserve a calm outer margin for torn amplitude + cotton pulp halo inside [0..W, 0..H]
  const baseInset = ampPx + pulpOutsetPx + Math.max(0.8, 0.8 * scale);
  const x0 = baseInset;
  const y0 = baseInset;
  const x1 = W - baseInset;
  const y1 = H - baseInset;
  const innerW = Math.max(20, x1 - x0);
  const innerH = Math.max(20, y1 - y0);

  // Soft corner tuck radius (eliminates mechanical sharp 90° corners)
  const cornerTuck = Math.max(2.6, Math.min(innerW * 0.06, innerH * 0.06, 4.4 * scale));

  // Distribute vertex budget cleanly so total vertices ALWAYS stay well under 200 (target ~140-168)
  const perimeter = (innerW + innerH) * 2;
  const totalBudget = 160;
  const topSteps = Math.max(22, Math.min(44, Math.round((innerW / perimeter) * totalBudget)));
  const sideSteps = Math.max(22, Math.min(44, Math.round((innerH / perimeter) * totalBudget)));

  const topSamples = generateEdgeSamples(innerW, topSteps, ampPx, rng);
  const rightSamples = generateEdgeSamples(innerH, sideSteps, ampPx, rng);
  const bottomSamples = generateEdgeSamples(innerW, topSteps, ampPx, rng);
  const leftSamples = generateEdgeSamples(innerH, sideSteps, ampPx, rng);

  const mainPts: Point2D[] = [];
  const pulpPts: Point2D[] = [];
  const shiftPts: Point2D[] = [];
  const topLeftHighlightPts: Point2D[] = [];

  const pushPt = (
    mx: number,
    my: number,
    nx: number,
    ny: number,
    pulpExtra: number,
    shiftExtra: number,
    includeHighlight = false,
  ) => {
    const clampedMx = Math.max(0.5, Math.min(W - 0.5, mx));
    const clampedMy = Math.max(0.5, Math.min(H - 0.5, my));
    mainPts.push({ x: clampedMx, y: clampedMy });

    const outDist = pulpOutsetPx * pulpExtra;
    pulpPts.push({
      x: Math.max(0, Math.min(W, clampedMx + nx * outDist)),
      y: Math.max(0, Math.min(H, clampedMy + ny * outDist)),
    });

    const shiftDist = pulpOutsetPx * (pulpExtra * 0.72 + 0.35);
    shiftPts.push({
      x: Math.max(0, Math.min(W, clampedMx + nx * shiftDist + shiftExtra * scale * 0.9)),
      y: Math.max(0, Math.min(H, clampedMy + ny * shiftDist + shiftExtra * scale * 0.6 + 0.45 * scale)),
    });

    if (includeHighlight) {
      // Shift 0.75px inward from main edge for gentle top-left lit cotton rim
      const inStep = Math.max(0.6, 0.75 * scale);
      topLeftHighlightPts.push({
        x: clampedMx - nx * inStep,
        y: clampedMy - ny * inStep,
      });
    }
  };

  // Helper to emit a gentle organic rounded corner bridge (2 intermediate softened points)
  const pushSoftCorner = (
    cx: number,
    cy: number,
    startAng: number,
    endAng: number,
    r: number,
    includeHighlight = false,
  ) => {
    for (const frac of [0.35, 0.7]) {
      const ang = startAng + (endAng - startAng) * frac;
      const nx = Math.cos(ang);
      const ny = Math.sin(ang);
      const jitter = (rng() * 2 - 1) * ampPx * 0.14;
      const px = cx + nx * (r + jitter);
      const py = cy + ny * (r + jitter);
      pushPt(px, py, nx, ny, 0.82 + rng() * 0.25, (rng() * 2 - 1) * 0.3, includeHighlight);
    }
  };

  // 1) Top edge: left -> right (outward normal = (0, -1))
  for (let i = 0; i < topSamples.length; i += 1) {
    const s = topSamples[i];
    const x = x0 + cornerTuck + s.t * (innerW - cornerTuck * 2);
    const y = y0 + s.mainDisp;
    pushPt(x, y, 0, -1, s.pulpExtra, s.shiftExtra, true);
  }
  pushSoftCorner(x1 - cornerTuck, y0 + cornerTuck, -Math.PI / 2, 0, cornerTuck, false);

  // 2) Right edge: top -> bottom (outward normal = (+1, 0))
  for (let i = 0; i < rightSamples.length; i += 1) {
    const s = rightSamples[i];
    const x = x1 + s.mainDisp;
    const y = y0 + cornerTuck + s.t * (innerH - cornerTuck * 2);
    pushPt(x, y, 1, 0, s.pulpExtra, s.shiftExtra, false);
  }
  pushSoftCorner(x1 - cornerTuck, y1 - cornerTuck, 0, Math.PI / 2, cornerTuck, false);

  // 3) Bottom edge: right -> left (outward normal = (0, +1))
  for (let i = 0; i < bottomSamples.length; i += 1) {
    const s = bottomSamples[i];
    const x = x1 - cornerTuck - s.t * (innerW - cornerTuck * 2);
    const y = y1 + s.mainDisp;
    pushPt(x, y, 0, 1, s.pulpExtra, s.shiftExtra, false);
  }
  pushSoftCorner(x0 + cornerTuck, y1 - cornerTuck, Math.PI / 2, Math.PI, cornerTuck, false);

  // 4) Left edge: bottom -> top (outward normal = (-1, 0))
  const leftHighlightPts: Point2D[] = [];
  const inStep = Math.max(0.6, 0.75 * scale);
  for (let i = 0; i < leftSamples.length; i += 1) {
    const s = leftSamples[i];
    const x = x0 + s.mainDisp;
    const y = y1 - cornerTuck - s.t * (innerH - cornerTuck * 2);
    pushPt(x, y, -1, 0, s.pulpExtra, s.shiftExtra, false);
    leftHighlightPts.push({ x: Math.max(0.5, x) + inStep, y: Math.max(0.5, y) });
  }
  const topLeftCornerHighlightPts: Point2D[] = [];
  for (const frac of [0.35, 0.7]) {
    const ang = Math.PI + Math.PI * 0.5 * frac;
    const nx = Math.cos(ang);
    const ny = Math.sin(ang);
    const jitter = (rng() * 2 - 1) * ampPx * 0.14;
    const px = x0 + cornerTuck + nx * (cornerTuck + jitter);
    const py = y0 + cornerTuck + ny * (cornerTuck + jitter);
    pushPt(px, py, nx, ny, 0.82 + rng() * 0.25, (rng() * 2 - 1) * 0.3, false);
    topLeftCornerHighlightPts.push({
      x: Math.max(0.5, px) - nx * inStep,
      y: Math.max(0.5, py) - ny * inStep,
    });
  }

  // Combine left edge (bottom->top) + top-left soft corner bridge + top edge (left->right)
  const combinedHighlight = [
    ...leftHighlightPts,
    ...topLeftCornerHighlightPts,
    ...topLeftHighlightPts,
  ];

  const safeInsetPx = Math.round(baseInset + Math.max(12, shortEdge * 0.05));
  const result: DeckleEdgeGeometry = {
    seed: safeSeed,
    width: W,
    height: H,
    ampPx,
    pulpOutsetPx,
    featherPx,
    safeInsetPx,
    vertexCount: mainPts.length,
    mainPathD: pointsToClosedSvgPath(mainPts),
    pulpOuterPathD: pointsToClosedSvgPath(pulpPts),
    pulpShiftPathD: pointsToClosedSvgPath(shiftPts),
    topLeftHighlightPathD: pointsToOpenSvgPath(combinedHighlight),
  };

  if (deckleCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = deckleCache.keys().next().value;
    if (oldestKey !== undefined) {
      deckleCache.delete(oldestKey);
    }
  }
  deckleCache.set(cacheKey, result);
  return result;
}

export function clearDeckleEdgeCacheForTest(): void {
  deckleCache.clear();
}
