/**
 * Pure TypeScript polar OKLab layout & viewport culling engine for the
 * Chromatic Constellation darkroom observatory.
 *
 * Architectural guarantees:
 * - Zero React Native imports so Node unit tests can import directly.
 * - Nonlinear chroma radius stretch `Math.pow(normalizedC, 0.65)` prevents low/mid-
 *   saturation everyday artworks from clumping tightly around the center.
 * - Dual-regime adaptation:
 *   - Sparse (`<= 28` indexed images): `'macro-gallery'` card mode with deterministic
 *     card repulsion so even 5-15 images feel composed and museum-grade.
 *   - Dense (`29..1200` indexed images): `'starfield'` mode with single-SVG star dots
 *     and pure-math viewport culling capped at `<= 18` thumbnails when zoomed `> 2.2x`.
 */

import {
  buildHueEqualizer,
  computeEqualizedChromaRadii,
  detectAndAttachClusters,
  smoothstepWorklet,
  type ConstellationCluster,
  type HueEqualizerTick,
} from './constellationCluster';
import { srgbToOklab } from './oklabColor';

export const CONSTELLATION_SPARSE_THRESHOLD = 28;
export const CONSTELLATION_MAX_POINTS = 1200;
export const CONSTELLATION_MAX_VISIBLE_CARDS = 36;
export const CONSTELLATION_MAX_SCALE = 24.0;
export const CONSTELLATION_ZOOM_CARD_THRESHOLD = 1.42;
export const CONSTELLATION_CARD_BASE_SIZE = 138;
export const CONSTELLATION_SVG_FADE_START_SCALE = 1.42;
export const CONSTELLATION_SVG_FADE_END_SCALE = 2.15;
export const CONSTELLATION_CHROMA_EXPONENT = 0.65;
export const CONSTELLATION_FAN_START_SCALE = 4.0;
export const CONSTELLATION_FAN_END_SCALE = 8.0;
export const CONSTELLATION_DISK_RATIO = 0.94;
const MAX_OKLAB_CHROMA = 0.24;

export type ConstellationZone = 'all' | 'warm' | 'cool' | 'neutral';
export type ConstellationRegime = 'empty' | 'macro-gallery' | 'starfield';

export interface ConstellationSourcePoint {
  id: number;
  ipId: number;
  ipName: string;
  originalFilename: string;
  dominantHex: string | null;
  dominantHue?: number | null;
  dominantOkHue?: number | null;
  dominantL?: number | null;
  dominantC?: number | null;
  width?: number | null;
  height?: number | null;
  thumbnailFileUri?: string | null;
  coverThumbnailFileUri?: string | null;
  originalFileUri: string;
  isFavorite?: boolean;
  createdAt?: string | null;
}

export interface ConstellationNode {
  id: number;
  ipId: number;
  ipName: string;
  title: string;
  hex: string;
  /** Hue angle in degrees [0, 360), or -1 for neutral/achromatic. */
  hueDeg: number;
  lightness: number;
  chroma: number;
  zone: Exclude<ConstellationZone, 'all'>;
  /** Normalized polar coordinate in [-1, 1] disk space. */
  nx: number;
  ny: number;
  /** Pixel coordinate on the square canvas [0, canvasSize]. */
  x: number;
  y: number;
  /** Dot radius in pixels for starfield mode. */
  dotRadius: number;
  /** Card size in pixels for macro-gallery mode. */
  cardSize: number;
  /** Golden-angle screen-space fan-out offsets applied smoothly across 4x..8x scale. */
  fanDx: number;
  fanDy: number;
  clusterId: string | null;
  isFavorite: boolean;
  previewUri: string;
  source: ConstellationSourcePoint;
}

export interface ConstellationZoneSummary {
  zone: ConstellationZone;
  label: string;
  count: number;
  /** Normalized focal point (nx, ny) for quick-jump camera focus. */
  focusNx: number;
  focusNy: number;
  targetScale: number;
}

export interface ConstellationLayoutResult {
  regime: ConstellationRegime;
  canvasSize: number;
  nodes: ConstellationNode[];
  clusters: ConstellationCluster[];
  hueTicks: HueEqualizerTick[];
  zoneSummaries: ConstellationZoneSummary[];
}

export interface ConstellationViewport {
  /** Current transform translation X/Y in screen px relative to centered canvas. */
  translateX: number;
  translateY: number;
  scale: number;
  viewportWidth: number;
  viewportHeight: number;
  canvasSize: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function parseHexToRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function deterministicUnitHash(seed: number): number {
  let x = (seed ^ 0x6d2b79f5) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 1 | x);
  x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
}

function resolveColorCoordinates(point: ConstellationSourcePoint): {
  hex: string;
  hueDeg: number;
  lightness: number;
  chroma: number;
  zone: Exclude<ConstellationZone, 'all'>;
} | null {
  const rawHex = point.dominantHex?.trim();
  if (!rawHex) return null;
  const rgb = parseHexToRgb(rawHex);
  if (!rgb) return null;
  const hex = `#${rawHex.replace(/^#/, '').toUpperCase()}`;

  const oklab = srgbToOklab(rgb[0], rgb[1], rgb[2]);
  const computedChroma = Math.sqrt(oklab.a * oklab.a + oklab.b * oklab.b);
  const computedHue = ((Math.atan2(oklab.b, oklab.a) * 180) / Math.PI + 360) % 360;

  const lightness =
    typeof point.dominantL === 'number' && Number.isFinite(point.dominantL) && point.dominantL >= 0 && point.dominantL <= 1
      ? point.dominantL
      : oklab.l;
  const chroma =
    typeof point.dominantC === 'number' && Number.isFinite(point.dominantC) && point.dominantC >= 0
      ? point.dominantC
      : computedChroma;

  const isNeutral = chroma < 0.028 || point.dominantOkHue === -1;
  const hueDeg = isNeutral
    ? -1
    : typeof point.dominantOkHue === 'number' && Number.isFinite(point.dominantOkHue) && point.dominantOkHue >= 0
      ? point.dominantOkHue % 360
      : computedHue;

  let zone: Exclude<ConstellationZone, 'all'>;
  if (isNeutral) {
    zone = 'neutral';
  } else if (hueDeg >= 135 && hueDeg <= 315) {
    zone = 'cool';
  } else {
    zone = 'warm';
  }

  return { hex, hueDeg, lightness, chroma, zone };
}

/**
 * Nonlinear chroma-to-radius mapping using `Math.pow(normalizedC, 0.65)`.
 * Neutral/achromatic images sit gently in the inner core `[0.04, 0.19]`, while
 * low-to-high chromatic works expand smoothly across `[0.22, 0.92]`.
 */
export function computeNonlinearChromaRadius(chroma: number, isNeutral: boolean, seedHash: number): number {
  if (isNeutral) {
    return 0.045 + seedHash * 0.14;
  }
  const normalizedC = clamp(chroma / MAX_OKLAB_CHROMA, 0, 1);
  const stretched = Math.pow(normalizedC, CONSTELLATION_CHROMA_EXPONENT);
  return 0.21 + stretched * 0.71;
}

export function computeConstellationLayout(
  items: ReadonlyArray<ConstellationSourcePoint>,
  canvasSize: number,
): ConstellationLayoutResult {
  const safeCanvas = Math.max(240, Math.round(canvasSize));
  const half = safeCanvas / 2;
  const diskRadius = half * CONSTELLATION_DISK_RATIO;

  const validPoints = items
    .slice(0, CONSTELLATION_MAX_POINTS)
    .map((point) => {
      const coords = resolveColorCoordinates(point);
      if (!coords) return null;
      return { point, coords };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  if (validPoints.length === 0) {
    return {
      regime: 'empty',
      canvasSize: safeCanvas,
      nodes: [],
      clusters: [],
      hueTicks: buildHueEqualizer([]).ticks,
      zoneSummaries: [
        { zone: 'all', label: '全星盘', count: 0, focusNx: 0, focusNy: 0, targetScale: 1 },
      ],
    };
  }

  const regime: ConstellationRegime =
    validPoints.length <= CONSTELLATION_SPARSE_THRESHOLD ? 'macro-gallery' : 'starfield';

  const cardSize =
    validPoints.length <= 8 ? 56 : validPoints.length <= 16 ? 50 : 44;

  // Radial & angular equalization prevents everyday palettes from bunching near center or one narrow arc
  const rawBaseRadii = validPoints.map(({ point, coords }, idx) => {
    const h1 = deterministicUnitHash(point.id * 73856093 + idx * 19349663);
    return computeNonlinearChromaRadius(coords.chroma, coords.zone === 'neutral', h1);
  });
  const equalizedRadii = computeEqualizedChromaRadii(
    validPoints.map((v) => v.coords.chroma),
    rawBaseRadii,
    validPoints.map((v) => v.coords.zone === 'neutral'),
  );
  const hueEq = buildHueEqualizer(
    validPoints.filter((v) => v.coords.zone !== 'neutral').map((v) => v.coords.hueDeg),
  );

  // Arrange achromatic/neutral artworks along a golden-angle phyllotaxis spiral (sorted dark -> light)
  // so 20+ grayscale images open up gracefully in the inner disk instead of clumping on the origin.
  const neutralEntries = validPoints
    .map((entry, idx) => ({ idx, lightness: entry.coords.lightness, id: entry.point.id }))
    .filter((e) => validPoints[e.idx].coords.zone === 'neutral')
    .sort((a, b) => a.lightness - b.lightness || a.id - b.id);
  const neutralSpiralByIdx = new Map<number, { rNorm: number; angleDeg: number }>();
  const neutralTotal = Math.max(1, neutralEntries.length);
  for (let rank = 0; rank < neutralEntries.length; rank += 1) {
    const t = neutralTotal === 1 ? 0 : (rank + 0.5) / neutralTotal;
    const rNorm = 0.045 + Math.sqrt(t) * 0.21;
    const angleDeg = (rank * 137.50776405) % 360;
    neutralSpiralByIdx.set(neutralEntries[rank].idx, { rNorm, angleDeg });
  }

  const nodes: ConstellationNode[] = validPoints.map(({ point, coords }, idx) => {
    const h1 = deterministicUnitHash(point.id * 73856093 + idx * 19349663);
    const h2 = deterministicUnitHash(point.id * 83492791 + 17);
    const isNeutral = coords.zone === 'neutral';
    const spiral = isNeutral ? neutralSpiralByIdx.get(idx) : undefined;
    const rawAngleDeg = spiral ? spiral.angleDeg : isNeutral ? h2 * 360 : coords.hueDeg;
    const angleDeg = isNeutral ? rawAngleDeg : hueEq.mapHue(rawAngleDeg);
    const rad = ((angleDeg - 90) * Math.PI) / 180; // 0deg at 12 o'clock observatory top
    const radiusNorm = spiral ? spiral.rNorm : (equalizedRadii[idx] ?? rawBaseRadii[idx]);

    // Subtle deterministic micro-dispersion in dense starfield so identical colors don't stack on 1px
    const jitterScale = regime === 'starfield' ? 0.012 : 0.005;
    const jx = (h1 - 0.5) * 2 * jitterScale;
    const jy = (h2 - 0.5) * 2 * jitterScale;

    const nx = clamp(Math.cos(rad) * radiusNorm + jx, -0.94, 0.94);
    const ny = clamp(Math.sin(rad) * radiusNorm + jy, -0.94, 0.94);

    const previewUri =
      point.coverThumbnailFileUri?.trim() ||
      point.thumbnailFileUri?.trim() ||
      point.originalFileUri;

    const title = point.originalFilename?.replace(/\.[^.]+$/, '') || `#${point.id}`;
    const dotRadius = point.isFavorite ? 3.8 : 2.6 + clamp(coords.lightness, 0.15, 0.95) * 1.1;

    return {
      id: point.id,
      ipId: point.ipId,
      ipName: point.ipName,
      title,
      hex: coords.hex,
      hueDeg: coords.hueDeg,
      lightness: coords.lightness,
      chroma: coords.chroma,
      zone: coords.zone,
      nx,
      ny,
      x: half + nx * diskRadius,
      y: half + ny * diskRadius,
      dotRadius,
      cardSize,
      fanDx: 0,
      fanDy: 0,
      clusterId: null,
      isFavorite: Boolean(point.isFavorite),
      previewUri,
      source: point,
    };
  });

  // Anti-overlap relaxation pass
  if (regime === 'macro-gallery') {
    const minDist = cardSize + 10;
    const minDistSq = minDist * minDist;
    const maxOffset = half - cardSize * 0.58;
    for (let pass = 0; pass < 10; pass += 1) {
      for (let i = 0; i < nodes.length; i += 1) {
        for (let j = i + 1; j < nodes.length; j += 1) {
          const dx = nodes[j].x - nodes[i].x;
          const dy = nodes[j].y - nodes[i].y;
          const distSq = dx * dx + dy * dy;
          if (distSq < minDistSq) {
            const dist = Math.sqrt(distSq) || 0.001;
            const push = (minDist - dist) * 0.52;
            const ux = dx / dist;
            const uy = dy / dist;
            nodes[i].x -= ux * push;
            nodes[i].y -= uy * push;
            nodes[j].x += ux * push;
            nodes[j].y += uy * push;
          }
        }
      }
      // Keep every card comfortably inside the circular observatory stage
      for (const node of nodes) {
        const rx = node.x - half;
        const ry = node.y - half;
        const r = Math.sqrt(rx * rx + ry * ry);
        if (r > maxOffset) {
          const factor = maxOffset / r;
          node.x = half + rx * factor;
          node.y = half + ry * factor;
        }
        node.nx = (node.x - half) / diskRadius;
        node.ny = (node.y - half) / diskRadius;
      }
    }
  } else {
    // Fast spatial-grid relaxation for dense starfield (O(N), < 5ms for 1200 stars)
    const cellSize = 9;
    const minDist = 6.2;
    const minDistSq = minDist * minDist;
    for (let pass = 0; pass < 2; pass += 1) {
      const grid = new Map<string, number[]>();
      for (let i = 0; i < nodes.length; i += 1) {
        const cx = Math.floor(nodes[i].x / cellSize);
        const cy = Math.floor(nodes[i].y / cellSize);
        const key = `${cx},${cy}`;
        const bucket = grid.get(key);
        if (bucket) {
          bucket.push(i);
        } else {
          grid.set(key, [i]);
        }
      }

      for (let i = 0; i < nodes.length; i += 1) {
        const cx = Math.floor(nodes[i].x / cellSize);
        const cy = Math.floor(nodes[i].y / cellSize);
        for (let ox = -1; ox <= 1; ox += 1) {
          for (let oy = -1; oy <= 1; oy += 1) {
            const neighbors = grid.get(`${cx + ox},${cy + oy}`);
            if (!neighbors) continue;
            for (const j of neighbors) {
              if (j <= i) continue;
              const dx = nodes[j].x - nodes[i].x;
              const dy = nodes[j].y - nodes[i].y;
              const distSq = dx * dx + dy * dy;
              if (distSq > 0 && distSq < minDistSq) {
                const dist = Math.sqrt(distSq);
                const push = (minDist - dist) * 0.32;
                const ux = dx / dist;
                const uy = dy / dist;
                nodes[i].x -= ux * push;
                nodes[i].y -= uy * push;
                nodes[j].x += ux * push;
                nodes[j].y += uy * push;
              }
            }
          }
        }
      }
    }

    for (const node of nodes) {
      const rx = node.x - half;
      const ry = node.y - half;
      const r = Math.sqrt(rx * rx + ry * ry);
      if (r > diskRadius * 0.96) {
        const factor = (diskRadius * 0.96) / r;
        node.x = half + rx * factor;
        node.y = half + ry * factor;
      }
      node.nx = (node.x - half) / diskRadius;
      node.ny = (node.y - half) / diskRadius;
    }
  }

  const computeZoneSummary = (
    zone: Exclude<ConstellationZone, 'all'>,
    label: string,
    defaultFocus: [number, number],
  ): ConstellationZoneSummary => {
    const members = nodes.filter((n) => n.zone === zone);
    if (members.length === 0) {
      return {
        zone,
        label,
        count: 0,
        focusNx: defaultFocus[0],
        focusNy: defaultFocus[1],
        targetScale: 1,
      };
    }
    const avgNx = members.reduce((sum, n) => sum + n.nx, 0) / members.length;
    const avgNy = members.reduce((sum, n) => sum + n.ny, 0) / members.length;
    return {
      zone,
      label,
      count: members.length,
      focusNx: avgNx,
      focusNy: avgNy,
      targetScale: regime === 'starfield' ? 2.45 : 1.35,
    };
  };

  const clusterResult =
    regime === 'starfield'
      ? detectAndAttachClusters(nodes, safeCanvas)
      : { clusters: [], byNodeId: new Map() };

  for (const node of nodes) {
    const assigned = clusterResult.byNodeId.get(node.id);
    if (assigned) {
      node.clusterId = assigned.clusterId;
      node.fanDx = assigned.fanDx;
      node.fanDy = assigned.fanDy;
    }
  }

  const zoneSummaries: ConstellationZoneSummary[] = [
    { zone: 'all', label: '全星盘', count: nodes.length, focusNx: 0, focusNy: 0, targetScale: 1 },
    computeZoneSummary('warm', '暖色域', [0.42, -0.25]),
    computeZoneSummary('cool', '冷色域', [-0.42, 0.25]),
    computeZoneSummary('neutral', '灰阶核', [0, 0]),
  ];

  return {
    regime,
    canvasSize: safeCanvas,
    nodes,
    clusters: clusterResult.clusters,
    hueTicks: hueEq.ticks,
    zoneSummaries,
  };
}

/**
 * Computes screen-space card size in dp across zoom scale [1.42 .. 24.0],
 * growing smoothly from ~52dp thumbnail badges into generous ~138dp inspectable artwork cards by 8x
 * and holding steady at 138dp past 8x.
 */
export function computeConstellationCardSize(scale: number): number {
  'worklet';
  if (scale <= 1.35) return 38;
  if (scale <= 1.5) return Math.round((38 + ((scale - 1.35) / 0.15) * 14) * 100) / 100; // 38 -> 52
  if (scale <= 3.0) return Math.round((52 + ((scale - 1.5) / 1.5) * 34) * 100) / 100; // 52 -> 86
  if (scale <= 5.5) return Math.round((86 + ((scale - 3.0) / 2.5) * 32) * 100) / 100; // 86 -> 118
  const clampedHigh = Math.min(8.0, scale);
  const t = Math.min(1, (clampedHigh - 5.5) / 2.5);
  return Math.round((118 + t * 20) * 100) / 100; // 118 -> 138 by 8x
}

/**
 * Pure math viewport culling for zoomed starfield thumbnail cards.
 * Returns at most `maxCards` (<= 18) nodes currently visible inside the viewport,
 * ranked by proximity to viewport center with screen-space de-crowding so
 * selected artwork thumbnails remain legible instead of stacking on top of each other.
 */
export function selectVisibleConstellationCards(
  nodes: ReadonlyArray<ConstellationNode>,
  viewport: ConstellationViewport,
  maxCards = CONSTELLATION_MAX_VISIBLE_CARDS,
): ConstellationNode[] {
  const safeCap = Math.max(1, Math.min(CONSTELLATION_MAX_VISIBLE_CARDS, Math.floor(maxCards)));
  const scale = Math.max(0.5, viewport.scale);
  const halfCanvas = viewport.canvasSize / 2;
  const halfViewW = viewport.viewportWidth / 2;
  const halfViewH = viewport.viewportHeight / 2;
  const fanT = smoothstepWorklet(
    CONSTELLATION_FAN_START_SCALE,
    CONSTELLATION_FAN_END_SCALE,
    scale,
  );

  // Screen center mapped back into canvas coordinates
  const centerCanvasX = halfCanvas - viewport.translateX / scale;
  const centerCanvasY = halfCanvas - viewport.translateY / scale;
  const visibleHalfW = (halfViewW + 76) / scale;
  const visibleHalfH = (halfViewH + 76) / scale;

  const scored: Array<{ node: ConstellationNode; effX: number; effY: number; score: number }> = [];
  for (const node of nodes) {
    const effX = node.x + (node.fanDx * fanT) / scale;
    const effY = node.y + (node.fanDy * fanT) / scale;
    const dx = effX - centerCanvasX;
    const dy = effY - centerCanvasY;
    if (Math.abs(dx) > visibleHalfW || Math.abs(dy) > visibleHalfH) {
      continue;
    }
    const distSq = dx * dx + dy * dy;
    const favBonus = node.isFavorite ? 0.85 : 1.0;
    scored.push({ node, effX, effY, score: distSq * favBonus });
  }

  scored.sort((a, b) => a.score - b.score || a.node.id - b.node.id);

  // De-crowd cards in screen space so nearby stars leave breathing room for crisp cards
  const cardSize = computeConstellationCardSize(scale);
  const minScreenSep = Math.max(16, Math.min(44, cardSize * 0.42));
  const minCanvasSepSq = (minScreenSep / scale) * (minScreenSep / scale);

  const selected: Array<{ node: ConstellationNode; effX: number; effY: number }> = [];
  const overflow: ConstellationNode[] = [];
  for (const entry of scored) {
    if (selected.length >= safeCap) break;
    let tooClose = false;
    for (const kept of selected) {
      const dx = entry.effX - kept.effX;
      const dy = entry.effY - kept.effY;
      if (dx * dx + dy * dy < minCanvasSepSq) {
        tooClose = true;
        break;
      }
    }
    if (!tooClose) {
      selected.push(entry);
    } else {
      overflow.push(entry.node);
    }
  }

  const out = selected.map((s) => s.node);
  for (const extra of overflow) {
    if (out.length >= safeCap) break;
    out.push(extra);
  }
  return out;
}

/**
 * Nearest-neighbor hit test in canvas space (accounting for smooth 4x..8x fan-out).
 */
export function findNearestConstellationNode(
  nodes: ReadonlyArray<ConstellationNode>,
  canvasX: number,
  canvasY: number,
  maxHitRadius: number,
  currentScale = 1,
): ConstellationNode | null {
  const maxDistSq = maxHitRadius * maxHitRadius;
  const fanT = smoothstepWorklet(
    CONSTELLATION_FAN_START_SCALE,
    CONSTELLATION_FAN_END_SCALE,
    currentScale,
  );
  let best: ConstellationNode | null = null;
  let bestDistSq = maxDistSq;
  for (const node of nodes) {
    const effX = node.x + (fanT > 0 ? (node.fanDx * fanT) / Math.max(1, currentScale) : 0);
    const effY = node.y + (fanT > 0 ? (node.fanDy * fanT) / Math.max(1, currentScale) : 0);
    const dx = effX - canvasX;
    const dy = effY - canvasY;
    const distSq = dx * dx + dy * dy;
    if (distSq <= bestDistSq) {
      bestDistSq = distSq;
      best = node;
    }
  }
  return best;
}
