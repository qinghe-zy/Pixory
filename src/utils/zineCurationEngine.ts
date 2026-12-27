/**
 * Zine Curation Engine 2.0 (WP4):
 * - Pure TypeScript (zero React Native imports) so Node tests import directly.
 * - Multi-swatch OKLab Chamfer color harmony + lightness gap compatibility.
 * - Closed-form BSP binary space partitioning with exact `gap` accounting (<= 1% aspect distortion, zero crop).
 * - Visual area balance cap (<= 2.8x) and min short-edge protection.
 * - Session seed + k-center diversity sampling + chapter arc + temperature Softmax walk.
 * - Beam-search curation + 2-opt adjacent spread refinement.
 */

import { deltaEOklab, oklabToOklch, srgbToOklab, type OklabColor, type OklchColor } from './oklabColor';
import { parseHex64ToWords, popcount32 } from './visualSimilarity';
import type { ZineAspectClass, ZineImageAsset, ZinePage, ZinePageTemplate } from './zineLayoutEngine';
import { estimateHorizontalBalanceFromCldL } from './zineVisualSaliency';

export type BspTopologyId =
  | 'solo'
  | 'h-2'
  | 'v-2'
  | 'h-l1-r2'
  | 'h-l2-r1'
  | 'v-t1-b2'
  | 'v-t2-b1';

export type SpreadGravity = 'left' | 'right' | 'center' | 'full';

export interface BspBoxRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BspSolvedSlot extends BspBoxRect {
  imageIndex: number;
}

export interface BspSolution {
  topology: BspTopologyId;
  slots: BspSolvedSlot[];
  bounds: BspBoxRect;
  fillRatio: number;
  areaRatio: number;
  minShortEdgePx: number;
  gravity: SpreadGravity;
}

export interface CurationColorSummary {
  oklabColors: OklabColor[];
  primaryLab: OklabColor;
  primaryLch: OklchColor;
  medianL: number;
  isNeutral: boolean;
  hasColorMetadata: boolean;
  hexes: string[];
}

export interface CurationAssetFeatures {
  asset: ZineImageAsset;
  ratio: number;
  aspectClass: ZineAspectClass;
  isExtremeAspect: boolean;
  color: CurationColorSummary;
  createdMs: number;
}

let sessionEntropyCounter = 0;

/**
 * Generates a fresh non-zero session seed guaranteed not to repeat `lastSeed`.
 * Stateless across IPs (does not retain module-level IP maps for strict privacy isolation).
 */
export function createZineSessionSeed(ipId: number, lastSeed = 0): number {
  sessionEntropyCounter = (sessionEntropyCounter + 1) & 0x7fffffff;
  const nowMix = (Date.now() ^ ((ipId + 17) * 2654435761) ^ (sessionEntropyCounter * 2246822519)) >>> 0;
  let next = (nowMix % 0x7ffffff0) + 1;
  if (next === lastSeed) {
    next = ((next + 104729) % 0x7ffffff0) + 1;
  }
  return next;
}

export function createSeededRng(seed: number): () => number {
  let state = (seed >>> 0) || 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function parseHexColor(hex?: string | null): [number, number, number] | null {
  if (!hex) return null;
  const cleaned = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return null;
  const r = Number.parseInt(cleaned.slice(0, 2), 16);
  const g = Number.parseInt(cleaned.slice(2, 4), 16);
  const b = Number.parseInt(cleaned.slice(4, 6), 16);
  return [r, g, b];
}

export function extractAssetHexPalette(image: ZineImageAsset, maxCount = 4): string[] {
  const out: string[] = [];
  const pushValid = (raw?: string | null) => {
    if (!raw) return;
    const trimmed = raw.trim().toUpperCase();
    if (/^#[0-9A-F]{6}$/.test(trimmed) && !out.includes(trimmed)) {
      out.push(trimmed);
    }
  };

  if (image.paletteJson) {
    try {
      const parsed = JSON.parse(image.paletteJson) as unknown;
      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          if (out.length >= maxCount) break;
          if (typeof entry === 'string') {
            pushValid(entry);
          } else if (entry && typeof entry === 'object' && 'hex' in entry) {
            pushValid(String((entry as { hex?: unknown }).hex ?? ''));
          }
        }
      }
    } catch {
      // Ignore malformed JSON gracefully
    }
  }

  if (out.length < maxCount) {
    pushValid(image.dominantHex);
  }
  return out.slice(0, maxCount);
}

export function summarizeAssetColor(image: ZineImageAsset): CurationColorSummary {
  const hexes = extractAssetHexPalette(image, 4);
  const labs: OklabColor[] = [];
  for (const hex of hexes) {
    const rgb = parseHexColor(hex);
    if (rgb) {
      labs.push(srgbToOklab(rgb[0], rgb[1], rgb[2]));
    }
  }

  const fallbackLab: OklabColor = { l: 0.62, a: 0, b: 0 };
  const primaryLab = labs[0] ?? fallbackLab;
  const primaryLch = oklabToOklch(primaryLab.l, primaryLab.a, primaryLab.b);
  const effectiveLabs = labs.length > 0 ? labs : [fallbackLab];

  const sortedL = effectiveLabs.map((c) => c.l).sort((a, b) => a - b);
  const mid = Math.floor(sortedL.length / 2);
  const medianL =
    sortedL.length % 2 === 1 ? sortedL[mid] : (sortedL[mid - 1] + sortedL[mid]) * 0.5;

  return {
    oklabColors: effectiveLabs,
    primaryLab,
    primaryLch,
    medianL,
    isNeutral: labs.length > 0 && primaryLch.c < 0.035,
    hasColorMetadata: labs.length > 0,
    hexes,
  };
}

export function resolveSafeAspectRatio(width?: number | null, height?: number | null): number {
  const w = typeof width === 'number' && Number.isFinite(width) && width > 0 ? width : 4;
  const h = typeof height === 'number' && Number.isFinite(height) && height > 0 ? height : 5;
  return Math.max(0.18, Math.min(5.5, w / h));
}

export function isExtremeAspectRatio(width?: number | null, height?: number | null): boolean {
  const r = resolveSafeAspectRatio(width, height);
  return r < 0.42 || r > 2.4;
}

export function classifyAspectByRatio(ratio: number): ZineAspectClass {
  if (ratio >= 1.65) return 'panoramic';
  if (ratio >= 1.15) return 'landscape';
  if (ratio <= 0.86) return 'portrait';
  return 'square';
}

export function extractCurationFeatures(asset: ZineImageAsset): CurationAssetFeatures {
  const ratio = resolveSafeAspectRatio(asset.width, asset.height);
  const parsedMs = asset.createdAt ? Date.parse(asset.createdAt) : Number.NaN;
  return {
    asset,
    ratio,
    aspectClass: classifyAspectByRatio(ratio),
    isExtremeAspect: ratio < 0.42 || ratio > 2.4,
    color: summarizeAssetColor(asset),
    createdMs: Number.isFinite(parsedMs) ? parsedMs : 0,
  };
}

/**
 * Bidirectional Palette Chamfer Distance in perceptual OKLab space.
 * Symmetric, stable against uneven swatch array sizes.
 */
export function computePaletteChamferDistance(
  paletteA: ReadonlyArray<OklabColor>,
  paletteB: ReadonlyArray<OklabColor>,
): number {
  if (paletteA.length === 0 || paletteB.length === 0) return 0.25;

  let sumAtoB = 0;
  for (const ca of paletteA) {
    let minD = Number.POSITIVE_INFINITY;
    for (const cb of paletteB) {
      const d = deltaEOklab(ca, cb);
      if (d < minD) minD = d;
    }
    sumAtoB += minD;
  }

  let sumBtoA = 0;
  for (const cb of paletteB) {
    let minD = Number.POSITIVE_INFINITY;
    for (const ca of paletteA) {
      const d = deltaEOklab(cb, ca);
      if (d < minD) minD = d;
    }
    sumBtoA += minD;
  }

  return 0.5 * (sumAtoB / paletteA.length + sumBtoA / paletteB.length);
}

function angularHueDiffDeg(h1: number, h2: number): number {
  const raw = Math.abs(h1 - h2) % 360;
  return raw > 180 ? 360 - raw : raw;
}

export interface ColorHarmonyEvaluation {
  veto: boolean;
  score: number;
  chamferDistance: number;
  medianLightnessDiff: number;
}

/**
 * Evaluates perceptual color compatibility between two images for multi-image spreads.
 * Rejects garish high-chroma dissonant hue pairs (55deg..150deg) and stark lightness jumps (>0.42).
 */
export function evaluateColorHarmony(
  a: CurationColorSummary,
  b: CurationColorSummary,
): ColorHarmonyEvaluation {
  const chamfer = computePaletteChamferDistance(a.oklabColors, b.oklabColors);
  const deltaMedL = Math.abs(a.medianL - b.medianL);
  const bothVibrant = a.primaryLch.c > 0.12 && b.primaryLch.c > 0.12;
  const hueDiff = angularHueDiffDeg(a.primaryLch.h, b.primaryLch.h);

  // Hard veto 1: clashing high-chroma muddy/garish angles (55deg..150deg) on primary swatch
  if (bothVibrant && hueDiff > 55 && hueDiff < 150) {
    return { veto: true, score: 0, chamferDistance: chamfer, medianLightnessDiff: deltaMedL };
  }

  // Hard veto 1b: secondary vibrant swatch dissonance when overall palette chamfer is also wide
  if (chamfer > 0.28 && a.oklabColors.length > 1 && b.oklabColors.length > 1) {
    const lchA = a.oklabColors.slice(0, 3).map((c) => oklabToOklch(c.l, c.a, c.b)).filter((c) => c.c > 0.14);
    const lchB = b.oklabColors.slice(0, 3).map((c) => oklabToOklch(c.l, c.a, c.b)).filter((c) => c.c > 0.14);
    if (lchA.length > 0 && lchB.length > 0) {
      let allClashing = true;
      for (const ca of lchA) {
        for (const cb of lchB) {
          const dH = angularHueDiffDeg(ca.h, cb.h);
          if (dH <= 60 || dH >= 145) {
            allClashing = false;
            break;
          }
        }
        if (!allClashing) break;
      }
      if (allClashing) {
        return { veto: true, score: 0, chamferDistance: chamfer, medianLightnessDiff: deltaMedL };
      }
    }
  }

  // Hard veto 2: extreme dark-night vs stark-white collage contrast unless one is neutral paper/ink tone
  if (deltaMedL > 0.42) {
    return { veto: true, score: 0, chamferDistance: chamfer, medianLightnessDiff: deltaMedL };
  }

  let score = Math.max(0, 1 - chamfer * 2.1);

  if ((a.isNeutral && a.hasColorMetadata) || (b.isNeutral && b.hasColorMetadata)) {
    score = Math.min(1, score + 0.18);
  } else if (hueDiff <= 40 && Math.abs(a.primaryLab.l - b.primaryLab.l) <= 0.34) {
    score = Math.min(1, score + 0.16);
  } else if (Math.abs(hueDiff - 180) <= 22 && Math.abs(a.primaryLab.l - b.primaryLab.l) < 0.18) {
    // Deliberate balanced complementary dialogue
    score = Math.min(1, score + 0.12);
  }

  // Slight penalty if both images sit at the exact same extreme lightness with low hierarchy
  if ((a.medianL < 0.2 && b.medianL < 0.2) || (a.medianL > 0.9 && b.medianL > 0.9)) {
    score = Math.max(0.1, score - 0.1);
  }

  // Soft lightness continuity adjustment up to 0.42
  if (deltaMedL > 0.28) {
    score = Math.max(0.05, score - (deltaMedL - 0.28) * 1.4);
  }

  return {
    veto: false,
    score: Math.max(0, Math.min(1, score)),
    chamferDistance: chamfer,
    medianLightnessDiff: deltaMedL,
  };
}

function centerRectInContainer(
  w: number,
  h: number,
  containerW: number,
  containerH: number,
): { ox: number; oy: number } {
  return {
    ox: (containerW - w) * 0.5,
    oy: (containerH - h) * 0.5,
  };
}

/**
 * Exact closed-form BSP solver accounting for `gap` directly in the linear system.
 * Guarantees 0% distortion (aspect error <= 1% of true natural ratio) across all topologies.
 */
export function solveBspTopology(
  ratios: ReadonlyArray<number>,
  topology: BspTopologyId,
  containerW: number,
  containerH: number,
  gap: number,
): BspSolution | null {
  if (containerW <= 20 || containerH <= 20) return null;
  const g = Math.max(0, Math.min(gap, containerW * 0.15, containerH * 0.15));

  if (topology === 'solo' && ratios.length >= 1) {
    const r = ratios[0];
    let w = containerW;
    let h = w / r;
    if (h > containerH) {
      h = containerH;
      w = h * r;
    }
    if (w <= 1 || h <= 1) return null;
    const { ox, oy } = centerRectInContainer(w, h, containerW, containerH);
    return {
      topology,
      slots: [{ imageIndex: 0, x: ox, y: oy, w, h }],
      bounds: { x: ox, y: oy, w, h },
      fillRatio: (w * h) / (containerW * containerH),
      areaRatio: 1,
      minShortEdgePx: Math.min(w, h),
      gravity: 'center',
    };
  }

  if ((topology === 'h-2' || topology === 'v-2') && ratios.length >= 2) {
    const [rA, rB] = ratios;
    let sA: BspSolvedSlot;
    let sB: BspSolvedSlot;
    let totalW: number;
    let totalH: number;

    if (topology === 'h-2') {
      const h = Math.min((containerW - g) / (rA + rB), containerH);
      if (h <= 2) return null;
      const wA = rA * h;
      const wB = rB * h;
      totalW = wA + g + wB;
      totalH = h;
      const { ox, oy } = centerRectInContainer(totalW, totalH, containerW, containerH);
      sA = { imageIndex: 0, x: ox, y: oy, w: wA, h };
      sB = { imageIndex: 1, x: ox + wA + g, y: oy, w: wB, h };
    } else {
      const invSum = 1 / rA + 1 / rB;
      const w = Math.min(containerW, (containerH - g) / invSum);
      if (w <= 2) return null;
      const hA = w / rA;
      const hB = w / rB;
      totalW = w;
      totalH = hA + g + hB;
      const { ox, oy } = centerRectInContainer(totalW, totalH, containerW, containerH);
      sA = { imageIndex: 0, x: ox, y: oy, w, h: hA };
      sB = { imageIndex: 1, x: ox, y: oy + hA + g, w, h: hB };
    }

    const aA = sA.w * sA.h;
    const aB = sB.w * sB.h;
    const areaRatio = Math.max(aA, aB) / Math.max(1e-6, Math.min(aA, aB));
    const minShortEdgePx = Math.min(sA.w, sA.h, sB.w, sB.h);
    const ox = Math.min(sA.x, sB.x);
    const oy = Math.min(sA.y, sB.y);
    return {
      topology,
      slots: [sA, sB],
      bounds: { x: ox, y: oy, w: totalW, h: totalH },
      fillRatio: (aA + aB) / (containerW * containerH),
      areaRatio,
      minShortEdgePx,
      gravity: totalW / containerW > 0.85 ? 'full' : 'center',
    };
  }

  if (
    (topology === 'h-l1-r2' ||
      topology === 'h-l2-r1' ||
      topology === 'v-t1-b2' ||
      topology === 'v-t2-b1') &&
    ratios.length >= 3
  ) {
    const [r0, r1, r2] = ratios;
    let s0: BspSolvedSlot;
    let s1: BspSolvedSlot;
    let s2: BspSolvedSlot;
    let totalW: number;
    let totalH: number;
    let gravity: SpreadGravity = 'center';

    if (topology === 'h-l1-r2' || topology === 'h-l2-r1') {
      const inv12 = 1 / r1 + 1 / r2;
      const boundW = (containerW - (r0 + 1) * g) / (1 + r0 * inv12);
      const boundH = (containerH - g) / inv12;
      const wStack = Math.min(boundW, boundH);
      if (wStack <= 2) return null;

      const h1 = wStack / r1;
      const h2 = wStack / r2;
      const h0 = h1 + g + h2;
      const w0 = r0 * h0;
      totalW = w0 + g + wStack;
      totalH = h0;
      const { ox, oy } = centerRectInContainer(totalW, totalH, containerW, containerH);

      if (topology === 'h-l1-r2') {
        s0 = { imageIndex: 0, x: ox, y: oy, w: w0, h: h0 };
        s1 = { imageIndex: 1, x: ox + w0 + g, y: oy, w: wStack, h: h1 };
        s2 = { imageIndex: 2, x: ox + w0 + g, y: oy + h1 + g, w: wStack, h: h2 };
        gravity = w0 > wStack * 1.15 ? 'left' : 'center';
      } else {
        s1 = { imageIndex: 1, x: ox, y: oy, w: wStack, h: h1 };
        s2 = { imageIndex: 2, x: ox, y: oy + h1 + g, w: wStack, h: h2 };
        s0 = { imageIndex: 0, x: ox + wStack + g, y: oy, w: w0, h: h0 };
        gravity = w0 > wStack * 1.15 ? 'right' : 'center';
      }
    } else {
      const sum12 = r1 + r2;
      const boundW = (containerW - g) / sum12;
      const boundH = (containerH - (1 + 1 / r0) * g) / (1 + sum12 / r0);
      const hRow = Math.min(boundW, boundH);
      if (hRow <= 2) return null;

      const w1 = r1 * hRow;
      const w2 = r2 * hRow;
      const w0 = w1 + g + w2;
      const h0 = w0 / r0;
      totalW = w0;
      totalH = h0 + g + hRow;
      const { ox, oy } = centerRectInContainer(totalW, totalH, containerW, containerH);

      if (topology === 'v-t1-b2') {
        s0 = { imageIndex: 0, x: ox, y: oy, w: w0, h: h0 };
        s1 = { imageIndex: 1, x: ox, y: oy + h0 + g, w: w1, h: hRow };
        s2 = { imageIndex: 2, x: ox + w1 + g, y: oy + h0 + g, w: w2, h: hRow };
      } else {
        s1 = { imageIndex: 1, x: ox, y: oy, w: w1, h: hRow };
        s2 = { imageIndex: 2, x: ox + w1 + g, y: oy, w: w2, h: hRow };
        s0 = { imageIndex: 0, x: ox, y: oy + hRow + g, w: w0, h: h0 };
      }
      gravity = totalW / containerW > 0.84 ? 'full' : 'center';
    }

    const slots = [s0, s1, s2].sort((a, b) => a.imageIndex - b.imageIndex);
    const areas = slots.map((s) => s.w * s.h);
    const maxA = Math.max(...areas);
    const minA = Math.min(...areas);
    const ox = Math.min(...slots.map((s) => s.x));
    const oy = Math.min(...slots.map((s) => s.y));
    const totalArea = areas.reduce((acc, v) => acc + v, 0);

    return {
      topology,
      slots,
      bounds: { x: ox, y: oy, w: totalW, h: totalH },
      fillRatio: totalArea / (containerW * containerH),
      areaRatio: maxA / Math.max(1e-6, minA),
      minShortEdgePx: Math.min(...slots.map((s) => Math.min(s.w, s.h))),
      gravity,
    };
  }

  return null;
}

export const BSP_MAX_AREA_RATIO = 2.8;
const REF_STAGE_W = 340;
const REF_STAGE_H = 520;
const REF_STAGE_GAP = 10;
const MIN_SHORT_EDGE_RATIO = 0.24; // ~82dp on a 340dp stage (min 84dp threshold on 350dp+)

function parseHexBytes(hex?: string | null): Uint8Array | null {
  if (!hex || typeof hex !== 'string' || hex.length < 4 || hex.length % 2 !== 0) return null;
  if (!/^[0-9a-fA-F]+$/.test(hex)) return null;
  const len = hex.length >> 1;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function normalizedL1Similarity(a: Uint8Array, b: Uint8Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0.5;
  let diff = 0;
  for (let i = 0; i < len; i += 1) {
    diff += Math.abs(a[i] - b[i]);
  }
  return Math.max(0, 1 - diff / (len * 255));
}

export interface VisualPairCompatibility {
  veto: boolean;
  compositionScore: number;
  hasSpatialSignals: boolean;
}

/**
 * Evaluates spatial composition & similarity compatibility between two assets using
 * SQLite's precomputed `visualPHash`, `visualPHashFlip`, `visualCldL`, `visualCldAb`, `visualMiniEhd`,
 * plus `stackId` / `groupId` / orientation compatibility.
 * - Hard-vetoes near-duplicate burst frames (same stack or pHash Hamming <= 9) on the same spread.
 * - Hard-vetoes jarring strong-portrait + wide-landscape collision on the same spread.
 * - Rewards coherent composition/lighting/texture density & mirrored visual dialogue.
 */
export function evaluateVisualPairCompatibility(
  a: CurationAssetFeatures,
  b: CurationAssetFeatures,
): VisualPairCompatibility {
  // 1. Reject incompatible portrait vs wide-landscape mashups on the same page
  const lowR = Math.min(a.ratio, b.ratio);
  const highR = Math.max(a.ratio, b.ratio);
  if (lowR <= 0.8 && highR >= 1.45) {
    return { veto: true, compositionScore: 0, hasSpatialSignals: false };
  }

  // 2. Never put two frames from the exact same burst stack on one spread
  if (a.asset.stackId != null && b.asset.stackId != null && a.asset.stackId === b.asset.stackId) {
    return { veto: true, compositionScore: 0, hasSpatialSignals: true };
  }

  let signalSum = 0;
  let signalWeight = 0;

  // 3. pHash near-duplicate guard & mirrored-composition dialogue bonus
  const phA = parseHex64ToWords(a.asset.visualPHash);
  const phB = parseHex64ToWords(b.asset.visualPHash);
  if (phA && phB) {
    const hamming = popcount32(phA[0] ^ phB[0]) + popcount32(phA[1] ^ phB[1]);
    if (hamming <= 9) {
      return { veto: true, compositionScore: 0, hasSpatialSignals: true };
    }
    const phFlipB = parseHex64ToWords(b.asset.visualPHashFlip);
    const flipHamming = phFlipB
      ? popcount32(phA[0] ^ phFlipB[0]) + popcount32(phA[1] ^ phFlipB[1])
      : 64;
    const structuralSim =
      hamming <= 24 ? Math.max(0.35, 1 - Math.abs(hamming - 16) / 28) : Math.max(0.15, 1 - hamming / 64);
    const mirrorDialogue = flipHamming >= 10 && flipHamming <= 24 ? 0.14 : 0;
    signalSum += Math.min(1, structuralSim + mirrorDialogue) * 0.34;
    signalWeight += 0.34;
  }

  // 4. Mini-EHD texture/edge complexity coherence (prevents jarring busy-vs-empty clash)
  const ehdA = parseHexBytes(a.asset.visualMiniEhd);
  const ehdB = parseHexBytes(b.asset.visualMiniEhd);
  if (ehdA && ehdB) {
    const ehdSim = normalizedL1Similarity(ehdA, ehdB);
    signalSum += ehdSim * 0.32;
    signalWeight += 0.32;
  }

  // 5. CLD luminance & spatial chroma mood continuity
  const cldLA = parseHexBytes(a.asset.visualCldL ?? a.asset.cldL);
  const cldLB = parseHexBytes(b.asset.visualCldL ?? b.asset.cldL);
  if (cldLA && cldLB) {
    signalSum += normalizedL1Similarity(cldLA, cldLB) * 0.2;
    signalWeight += 0.2;
  }
  const cldAbA = parseHexBytes(a.asset.visualCldAb);
  const cldAbB = parseHexBytes(b.asset.visualCldAb);
  if (cldAbA && cldAbB) {
    signalSum += normalizedL1Similarity(cldAbA, cldAbB) * 0.14;
    signalWeight += 0.14;
  }

  let compositionScore = signalWeight > 0 ? signalSum / signalWeight : 0.56;

  // Curatorial affinity: same group bonus; cross-IP gentle penalty in global pools
  if (a.asset.groupId != null && b.asset.groupId != null && a.asset.groupId === b.asset.groupId) {
    compositionScore = Math.min(1, compositionScore + 0.08);
  }
  if (a.asset.ipId > 0 && b.asset.ipId > 0 && a.asset.ipId !== b.asset.ipId) {
    compositionScore = Math.max(0, compositionScore - 0.06);
  }

  return {
    veto: false,
    compositionScore,
    hasSpatialSignals: signalWeight > 0,
  };
}

export interface BestBspMatch {
  solution: BspSolution;
  score: number;
}

/**
 * Evaluates all BSP split topologies for 2 or 3 images on a standard editorial spread
 * and returns feasible solutions respecting the <= 2.8x visual area balance cap.
 */
export function rankFeasibleBspSolutions(
  ratios: ReadonlyArray<number>,
  containerW = REF_STAGE_W,
  containerH = REF_STAGE_H,
  gap = REF_STAGE_GAP,
  preferredGravity?: SpreadGravity,
): BestBspMatch[] {
  if (ratios.length <= 1) {
    const solo = solveBspTopology(ratios, 'solo', containerW, containerH, gap);
    return solo ? [{ solution: solo, score: solo.fillRatio }] : [];
  }

  const topologies: BspTopologyId[] =
    ratios.length === 2
      ? ['h-2', 'v-2']
      : ['h-l1-r2', 'h-l2-r1', 'v-t1-b2', 'v-t2-b1'];

  const minEdgeThreshold = Math.min(containerW, containerH) * MIN_SHORT_EDGE_RATIO;
  const results: BestBspMatch[] = [];

  for (const topology of topologies) {
    const sol = solveBspTopology(ratios, topology, containerW, containerH, gap);
    if (!sol) continue;
    if (sol.areaRatio > BSP_MAX_AREA_RATIO) continue;
    if (sol.minShortEdgePx < minEdgeThreshold) continue;

    // Reward high fill without overcrowding (sweet spot 0.55..0.82), balanced areas, and mirror gravity
    const fillScore =
      sol.fillRatio >= 0.55 && sol.fillRatio <= 0.82
        ? 1
        : Math.max(0.2, 1 - Math.abs(sol.fillRatio - 0.68) * 1.4);
    const balanceScore = Math.max(0, 1 - (sol.areaRatio - 1) / (BSP_MAX_AREA_RATIO - 1));
    const mirrorBonus =
      preferredGravity && preferredGravity !== 'center' && preferredGravity !== 'full'
        ? sol.gravity !== preferredGravity
          ? 0.14
          : -0.12
        : 0;

    results.push({
      solution: sol,
      score: 0.62 * fillScore + 0.38 * balanceScore + mirrorBonus,
    });
  }

  results.sort((a, b) => b.score - a.score);
  return results;
}

/**
 * Selects a cover image with priority:
 * 1) Explicit `coverImageId` if present in `selected`.
 * 2) Weighted random across favorites (`isFavorite`).
 * 3) First non-extreme (or first overall) asset.
 */
export function selectCuratedCover<T extends CurationAssetFeatures>(
  selected: ReadonlyArray<T>,
  coverImageId: number | null | undefined,
  rng: () => number,
): number {
  if (selected.length === 0) return -1;
  if (coverImageId != null) {
    const explicitIdx = selected.findIndex((f) => f.asset.id === coverImageId);
    if (explicitIdx >= 0) return explicitIdx;
  }

  const favIndices: number[] = [];
  for (let i = 0; i < selected.length; i += 1) {
    if (selected[i].asset.isFavorite) {
      favIndices.push(i);
    }
  }
  if (favIndices.length > 0) {
    const nonExtremeFavs = favIndices.filter((idx) => !selected[idx].isExtremeAspect);
    const pool = nonExtremeFavs.length > 0 ? nonExtremeFavs : favIndices;
    return pool[Math.floor(rng() * pool.length)] ?? favIndices[0];
  }

  const nonExtremeIdx = selected.findIndex((f) => !f.isExtremeAspect);
  return nonExtremeIdx >= 0 ? nonExtremeIdx : 0;
}

/**
 * Time-stratified + OKLab k-center greedy sampling when library size exceeds volume cap (<= 54).
 * Ensures wide chromatic and chronological coverage without monotonous bursts.
 */
export function sampleDiverseEdition<T extends CurationAssetFeatures>(
  features: ReadonlyArray<T>,
  cap: number,
  seed: number,
  rng: () => number,
): T[] {
  if (features.length <= cap) return [...features];

  const sortedByTime = [...features].sort((a, b) => a.createdMs - b.createdMs || a.asset.id - b.asset.id);
  const strataCount = Math.min(4, Math.max(1, Math.floor(cap / 12)));
  const stratumSize = Math.ceil(sortedByTime.length / strataCount);
  const perStratumQuota = Math.max(1, Math.floor(cap / strataCount));

  const chosen: T[] = [];
  const chosenIds = new Set<number>();

  for (let s = 0; s < strataCount && chosen.length < cap; s += 1) {
    const start = s * stratumSize;
    const end = Math.min(sortedByTime.length, start + stratumSize);
    const bucket = sortedByTime.slice(start, end);
    if (bucket.length === 0) continue;

    const targetInStratum =
      s === strataCount - 1 ? cap - chosen.length : Math.min(bucket.length, perStratumQuota);

    // Pick initial center via seeded RNG or favorite anchor
    const seedPick = bucket[Math.floor(rng() * bucket.length)] ?? bucket[0];
    chosen.push(seedPick);
    chosenIds.add(seedPick.asset.id);

    while (chosen.length < cap && chosen.filter((x) => bucket.includes(x)).length < targetInStratum) {
      let bestCandidate: T | null = null;
      let bestMinDist = -1;

      // Subsample bucket if huge to keep O(N*K) fast on main thread
      const step = bucket.length > 80 ? Math.ceil(bucket.length / 80) : 1;
      for (let i = seed % step; i < bucket.length; i += step) {
        const cand = bucket[i];
        if (chosenIds.has(cand.asset.id)) continue;

        let minDist = Number.POSITIVE_INFINITY;
        for (const picked of chosen) {
          const d = deltaEOklab(cand.color.primaryLab, picked.color.primaryLab);
          if (d < minDist) minDist = d;
        }
        if (minDist > bestMinDist) {
          bestMinDist = minDist;
          bestCandidate = cand;
        }
      }

      if (!bestCandidate) break;
      chosen.push(bestCandidate);
      chosenIds.add(bestCandidate.asset.id);
    }
  }

  // Top up if integer division left room
  if (chosen.length < cap) {
    for (const item of sortedByTime) {
      if (chosen.length >= cap) break;
      if (!chosenIds.has(item.asset.id)) {
        chosen.push(item);
        chosenIds.add(item.asset.id);
      }
    }
  }

  return chosen;
}

/**
 * Groups items into 2-3 visual chapters by OKLab lightness/chroma/hue, shuffles chapter arc,
 * then walks within each chapter via temperature Softmax (tau in [0.35, 0.55]).
 */
export function orderBodyWithArcAndSoftmax<T extends CurationAssetFeatures>(
  items: ReadonlyArray<T>,
  rng: () => number,
): T[] {
  if (items.length <= 3) return [...items];

  // Cluster into k=2..3 chromatic chapters using deterministic seeded K-means on OKLab
  const k = items.length >= 16 ? 3 : 2;
  const shuffledSeed = [...items];
  for (let i = shuffledSeed.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [shuffledSeed[i], shuffledSeed[j]] = [shuffledSeed[j], shuffledSeed[i]];
  }
  const centroids: OklabColor[] = shuffledSeed.slice(0, k).map((it) => ({ ...it.color.primaryLab }));
  const assignments = new Array<number>(items.length).fill(0);

  for (let iter = 0; iter < 5; iter += 1) {
    for (let i = 0; i < items.length; i += 1) {
      let bestCluster = 0;
      let bestDist = Number.POSITIVE_INFINITY;
      for (let c = 0; c < k; c += 1) {
        const d = deltaEOklab(items[i].color.primaryLab, centroids[c]);
        if (d < bestDist) {
          bestDist = d;
          bestCluster = c;
        }
      }
      assignments[i] = bestCluster;
    }
    for (let c = 0; c < k; c += 1) {
      let sumL = 0;
      let sumA = 0;
      let sumB = 0;
      let cnt = 0;
      for (let i = 0; i < items.length; i += 1) {
        if (assignments[i] === c) {
          sumL += items[i].color.primaryLab.l;
          sumA += items[i].color.primaryLab.a;
          sumB += items[i].color.primaryLab.b;
          cnt += 1;
        }
      }
      if (cnt > 0) {
        centroids[c] = { l: sumL / cnt, a: sumA / cnt, b: sumB / cnt };
      }
    }
  }

  const chapters: T[][] = Array.from({ length: k }, () => []);
  for (let i = 0; i < items.length; i += 1) {
    chapters[assignments[i]].push(items[i]);
  }
  const nonEmptyChapters = chapters.filter((ch) => ch.length > 0);
  // Color Narrative Arc (WP4): sort chapters consistently along a dawn-to-nocturne (bright -> deep)
  // or nocturne-to-dawn (deep -> bright) luminance curve so the emotional arc never snaps abruptly.
  const dawnToNocturne = rng() < 0.5;
  const chapterMeanL = (ch: T[]) =>
    ch.reduce((acc, item) => acc + item.color.medianL, 0) / Math.max(1, ch.length);
  nonEmptyChapters.sort((chA, chB) => {
    const diff = chapterMeanL(chA) - chapterMeanL(chB);
    return dawnToNocturne ? -diff : diff;
  });

  // Time scale normalization across entire pool
  const times = items.map((x) => x.createdMs).filter((t) => t > 0);
  const minT = times.length > 0 ? Math.min(...times) : 0;
  const spanT = times.length > 0 ? Math.max(1, Math.max(...times) - minT) : 1;

  const tau = 0.35 + rng() * 0.2;
  const ordered: T[] = [];
  const totalCount = Math.max(1, items.length);

  for (let cIdx = 0; cIdx < nonEmptyChapters.length; cIdx += 1) {
    const pool = [...nonEmptyChapters[cIdx]];
    let startIdx = Math.floor(rng() * pool.length);

    // Bridge seamlessly from previous chapter's final artwork by color distance
    if (ordered.length > 0) {
      const prev = ordered[ordered.length - 1];
      let bestBridge = 0;
      let bestD = Number.POSITIVE_INFINITY;
      for (let i = 0; i < pool.length; i += 1) {
        const d = computePaletteChamferDistance(prev.color.oklabColors, pool[i].color.oklabColors);
        if (d < bestD) {
          bestD = d;
          bestBridge = i;
        }
      }
      startIdx = bestBridge;
    }

    let current = pool.splice(startIdx, 1)[0];
    ordered.push(current);

    while (pool.length > 0) {
      const progress = ordered.length / totalCount;
      const targetArcL = dawnToNocturne
        ? 0.78 - progress * 0.44
        : 0.34 + progress * 0.44;
      // Score candidates with temperature Softmax blending color harmony, time, aspect, and luminance arc
      const weights = pool.map((cand) => {
        const dColor = computePaletteChamferDistance(current.color.oklabColors, cand.color.oklabColors);
        const dTime = Math.abs(current.createdMs - cand.createdMs) / spanT;
        const dRatio = Math.min(1, Math.abs(Math.log(current.ratio / cand.ratio)));
        const dArc = Math.abs(cand.color.medianL - targetArcL);
        const cost = 0.42 * (dColor * 2.2) + 0.24 * dTime + 0.16 * dRatio + 0.18 * dArc;
        return Math.exp(-cost / tau);
      });

      const totalW = weights.reduce((acc, v) => acc + v, 0);
      let pickIdx = 0;
      if (totalW > 0 && Number.isFinite(totalW)) {
        let r = rng() * totalW;
        for (let i = 0; i < weights.length; i += 1) {
          r -= weights[i];
          if (r <= 0) {
            pickIdx = i;
            break;
          }
        }
      }
      current = pool.splice(pickIdx, 1)[0];
      ordered.push(current);
    }
  }

  return ordered;
}

interface CuratedSpreadDraft {
  template: ZinePageTemplate;
  orientationVariant?: 'horizontal' | 'vertical';
  bspTopology: BspTopologyId;
  gravity: SpreadGravity;
  density: 1 | 2 | 3;
  items: CurationAssetFeatures[];
  score: number;
  meanColor: ReadonlyArray<OklabColor>;
}

interface RhythmTrackerEntry {
  density: 1 | 2 | 3;
  gravity: SpreadGravity;
  template: ZinePageTemplate;
}

function chooseSoloSpreadTemplate(
  feat: CurationAssetFeatures,
  history: ReadonlyArray<RhythmTrackerEntry>,
  rng: () => number,
): { template: ZinePageTemplate; gravity: SpreadGravity } {
  const recentTemplates = history.slice(-3).map((h) => h.template);
  const lastGravity = history[history.length - 1]?.gravity;
  const sameSideStreak =
    history.length >= 2 &&
    history[history.length - 1].gravity === history[history.length - 2].gravity &&
    history[history.length - 1].gravity !== 'center' &&
    history[history.length - 1].gravity !== 'full';

  if (feat.isExtremeAspect) {
    // Strictly isolated full-contain whitespace layouts for panoramic / ultra-tall extremes
    return feat.ratio > 2.4
      ? { template: 'plinth-landscape', gravity: 'center' }
      : { template: 'optical-mat-solo', gravity: 'center' };
  }

  let pool: Array<{ template: ZinePageTemplate; gravity: SpreadGravity }> = [];
  if (feat.aspectClass === 'panoramic' || feat.aspectClass === 'landscape') {
    pool = [
      { template: 'plinth-landscape', gravity: 'center' },
      { template: 'cinematic-letterbox', gravity: 'center' },
      { template: 'optical-mat-solo', gravity: 'center' },
      { template: 'asymmetric-solo-left', gravity: 'left' },
      { template: 'asymmetric-solo-right', gravity: 'right' },
    ];
  } else if (feat.aspectClass === 'portrait') {
    pool = [
      { template: 'margin-note-portrait', gravity: 'right' },
      { template: 'asymmetric-solo-left', gravity: 'left' },
      { template: 'asymmetric-solo-right', gravity: 'right' },
      { template: 'optical-mat-solo', gravity: 'center' },
      { template: 'full-bleed-editorial', gravity: 'full' },
    ];
  } else {
    pool = [
      { template: 'optical-mat-solo', gravity: 'center' },
      { template: 'asymmetric-solo-left', gravity: 'left' },
      { template: 'asymmetric-solo-right', gravity: 'right' },
      { template: 'full-bleed-editorial', gravity: 'full' },
    ];
  }

  const filtered = pool.filter((cand) => {
    if (recentTemplates.includes(cand.template)) return false;
    if (sameSideStreak && cand.gravity === history[history.length - 1].gravity) return false;
    return true;
  });

  const active =
    filtered.length > 0
      ? filtered
      : pool.filter((cand) => cand.template !== history[history.length - 1]?.template);
  const candidates = active.length > 0 ? active : pool;

  // Prefer mirroring consecutive left/right solo spreads
  if (lastGravity === 'left') {
    const rightOpt = candidates.find((c) => c.gravity === 'right');
    if (rightOpt && rng() < 0.72) return rightOpt;
  } else if (lastGravity === 'right') {
    const leftOpt = candidates.find((c) => c.gravity === 'left');
    if (leftOpt && rng() < 0.72) return leftOpt;
  }

  return candidates[Math.floor(rng() * candidates.length)] ?? candidates[0];
}

function buildDiptychDraft(
  a: CurationAssetFeatures,
  b: CurationAssetFeatures,
  history: ReadonlyArray<RhythmTrackerEntry>,
  rng: () => number,
): CuratedSpreadDraft | null {
  if (a.isExtremeAspect || b.isExtremeAspect) return null;
  const harmony = evaluateColorHarmony(a.color, b.color);
  if (harmony.veto) return null;
  const visualPair = evaluateVisualPairCompatibility(a, b);
  if (visualPair.veto) return null;

  const lastGravity = history[history.length - 1]?.gravity;
  const ranked = rankFeasibleBspSolutions([a.ratio, b.ratio], REF_STAGE_W, REF_STAGE_H, REF_STAGE_GAP, lastGravity);
  if (ranked.length === 0) return null;

  const best = ranked[0];
  const recentTemplates = history.slice(-3).map((h) => h.template);
  const lastTpl = history[history.length - 1]?.template;

  // Pick editorial template tag consistent with BSP orientation
  const bothWide =
    (a.aspectClass === 'landscape' || a.aspectClass === 'panoramic') &&
    (b.aspectClass === 'landscape' || b.aspectClass === 'panoramic');

  const candidates: Array<{ template: ZinePageTemplate; variant?: 'horizontal' | 'vertical' }> =
    best.solution.topology === 'v-2' || bothWide
      ? [
          { template: 'paired-dialogue', variant: 'vertical' },
          { template: 'staggered-diptych', variant: undefined },
          { template: 'row-justified-23', variant: 'vertical' },
        ]
      : [
          { template: 'row-justified-23', variant: 'horizontal' },
          { template: 'paired-dialogue', variant: 'horizontal' },
          { template: 'staggered-diptych', variant: undefined },
          { template: 'anchor-satellite', variant: undefined },
        ];

  const nonRecent = candidates.filter((c) => !recentTemplates.includes(c.template));
  const pool =
    nonRecent.length > 0 ? nonRecent : candidates.filter((c) => c.template !== lastTpl);
  const picked = (pool.length > 0 ? pool : candidates)[Math.floor(rng() * Math.max(1, pool.length))] ?? candidates[0];

  const favBonus = (a.asset.isFavorite ? 0.5 : 0) + (b.asset.isFavorite ? 0.5 : 0);
  const repPenalty = lastTpl === picked.template ? 0.4 : 0;
  const rhythmScore =
    history.length >= 2 && history[history.length - 1].density > 1 && history[history.length - 2].density > 1
      ? 0.2
      : 0.9;

  const aspectFit = Math.max(0, 1 - (best.solution.areaRatio - 1) * 0.35);
  const score =
    0.26 * aspectFit +
    0.26 * harmony.score +
    0.20 * visualPair.compositionScore +
    0.12 * Math.min(1, best.solution.fillRatio / 0.72) +
    0.10 * rhythmScore +
    0.06 * favBonus -
    repPenalty;

  // Dual-image inward visual weight balance (WP4):
  // Read live SQLite `visualCldL` (with legacy `cldL` fallback) so subjects face inward.
  let orderedPair: [CurationAssetFeatures, CurationAssetFeatures] = [a, b];
  if (best.solution.topology === 'h-2' || picked.template === 'staggered-diptych') {
    const balA = estimateHorizontalBalanceFromCldL(a.asset.visualCldL ?? a.asset.cldL);
    const balB = estimateHorizontalBalanceFromCldL(b.asset.visualCldL ?? b.asset.cldL);
    if (balA < balB - 0.15) {
      orderedPair = [b, a];
    }
  }

  return {
    template: picked.template,
    orientationVariant: picked.variant,
    bspTopology: best.solution.topology,
    gravity: best.solution.gravity,
    density: 2,
    items: orderedPair,
    score,
    meanColor: [...a.color.oklabColors.slice(0, 2), ...b.color.oklabColors.slice(0, 2)],
  };
}

function buildTriptychDraft(
  a: CurationAssetFeatures,
  b: CurationAssetFeatures,
  c: CurationAssetFeatures,
  history: ReadonlyArray<RhythmTrackerEntry>,
  rng: () => number,
): CuratedSpreadDraft | null {
  if (a.isExtremeAspect || b.isExtremeAspect || c.isExtremeAspect) return null;
  const hAB = evaluateColorHarmony(a.color, b.color);
  const hBC = evaluateColorHarmony(b.color, c.color);
  const hAC = evaluateColorHarmony(a.color, c.color);
  if (hAB.veto || hBC.veto || hAC.veto) return null;
  const vAB = evaluateVisualPairCompatibility(a, b);
  const vBC = evaluateVisualPairCompatibility(b, c);
  const vAC = evaluateVisualPairCompatibility(a, c);
  if (vAB.veto || vBC.veto || vAC.veto) return null;

  const lastGravity = history[history.length - 1]?.gravity;
  const ranked = rankFeasibleBspSolutions(
    [a.ratio, b.ratio, c.ratio],
    REF_STAGE_W,
    REF_STAGE_H,
    REF_STAGE_GAP,
    lastGravity,
  );
  if (ranked.length === 0) return null;

  const best = ranked[0];
  const recentTemplates = history.slice(-3).map((h) => h.template);
  const lastTpl = history[history.length - 1]?.template;

  const candidates: ZinePageTemplate[] = ['triptych-contact', 'triptych-strip', 'row-justified-23'];
  const nonRecent = candidates.filter((tpl) => !recentTemplates.includes(tpl));
  const pool = nonRecent.length > 0 ? nonRecent : candidates.filter((tpl) => tpl !== lastTpl);
  const picked = (pool.length > 0 ? pool : candidates)[Math.floor(rng() * Math.max(1, pool.length))] ?? 'triptych-contact';

  const avgHarmony = (hAB.score + hBC.score + hAC.score) / 3;
  const avgComposition = (vAB.compositionScore + vBC.compositionScore + vAC.compositionScore) / 3;
  const favBonus =
    ((a.asset.isFavorite ? 1 : 0) + (b.asset.isFavorite ? 1 : 0) + (c.asset.isFavorite ? 1 : 0)) / 3;
  const aspectFit = Math.max(0, 1 - (best.solution.areaRatio - 1) * 0.32);

  const score =
    0.26 * aspectFit +
    0.26 * avgHarmony +
    0.20 * avgComposition +
    0.12 * Math.min(1, best.solution.fillRatio / 0.78) +
    0.10 * 0.92 +
    0.06 * favBonus;

  return {
    template: picked,
    bspTopology: best.solution.topology,
    gravity: best.solution.gravity,
    density: 3,
    items: [a, b, c],
    score,
    meanColor: [a.color.primaryLab, b.color.primaryLab, c.color.primaryLab],
  };
}

/**
 * Curates ordered body assets into rhythm-balanced, color-harmonious, aspect-safe spreads
 * with lookahead window pairing (K=8) + forced breather solo pacing + 2-opt neighbor smoothing.
 */
export function curateBodySpreads(
  orderedFeatures: ReadonlyArray<CurationAssetFeatures>,
  rng: () => number,
): CuratedSpreadDraft[] {
  const remaining = [...orderedFeatures];
  const drafts: CuratedSpreadDraft[] = [];
  const history: RhythmTrackerEntry[] = [];
  const LOOKAHEAD_K = 8;

  while (remaining.length > 0) {
    const anchor = remaining[0];
    const recentTwo = history.slice(-2);
    const mustBreatherSolo =
      anchor.isExtremeAspect ||
      (recentTwo.length === 2 && recentTwo[0].density > 1 && recentTwo[1].density > 1);

    if (mustBreatherSolo || remaining.length === 1 || orderedFeatures.length <= 2) {
      remaining.shift();
      const soloChoice = chooseSoloSpreadTemplate(anchor, history, rng);
      const favBonus = anchor.asset.isFavorite ? 1 : 0;
      const draft: CuratedSpreadDraft = {
        template: soloChoice.template,
        bspTopology: 'solo',
        gravity: soloChoice.gravity,
        density: 1,
        items: [anchor],
        score: 0.34 + 0.3 + 0.16 * 0.72 + 0.12 + 0.08 * favBonus,
        meanColor: anchor.color.oklabColors,
      };
      drafts.push(draft);
      history.push({ density: 1, gravity: soloChoice.gravity, template: soloChoice.template });
      continue;
    }

    // Score solo fallback + candidate pairs/triplets inside lookahead K
    const soloChoice = chooseSoloSpreadTemplate(anchor, history, rng);
    const soloCandidate: { consumedIndices: number[]; draft: CuratedSpreadDraft } = {
      consumedIndices: [0],
      draft: {
        template: soloChoice.template,
        bspTopology: 'solo',
        gravity: soloChoice.gravity,
        density: 1,
        items: [anchor],
        score: 0.62 + (anchor.asset.isFavorite ? 0.06 : 0),
        meanColor: anchor.color.oklabColors,
      },
    };

    let bestChoice = soloCandidate;
    const windowEnd = Math.min(remaining.length, LOOKAHEAD_K);

    // Search compatible pairs (anchor + partner in lookahead window)
    if (orderedFeatures.length >= 4) {
      for (let j = 1; j < windowEnd; j += 1) {
        const dip = buildDiptychDraft(anchor, remaining[j], history, rng);
        if (!dip) continue;
        // Prefer pairing closer items slightly to preserve visual-flow ordering
        const proximityBonus = (1 - j / LOOKAHEAD_K) * 0.04;
        const multiSpreadBoost = rng() < 0.55 ? 0.08 : 0.02;
        const total = dip.score + proximityBonus + multiSpreadBoost;
        if (total > bestChoice.draft.score) {
          bestChoice = { consumedIndices: [0, j], draft: { ...dip, score: total } };
        }
      }
    }

    // Search compatible triplets (anchor + 2 partners) if triptych hasn't appeared in last 3 pages
    const recentTriptych = history
      .slice(-3)
      .some((h) => h.density === 3);
    if (!recentTriptych && orderedFeatures.length >= 6 && remaining.length >= 3) {
      for (let j = 1; j < Math.min(windowEnd, 5); j += 1) {
        for (let k = j + 1; k < Math.min(windowEnd, 6); k += 1) {
          const trip = buildTriptychDraft(anchor, remaining[j], remaining[k], history, rng);
          if (!trip) continue;
          const proximityBonus = (1 - (j + k) / (2 * LOOKAHEAD_K)) * 0.04;
          const total = trip.score + proximityBonus + (rng() < 0.35 ? 0.16 : 0.02);
          if (total > bestChoice.draft.score) {
            bestChoice = { consumedIndices: [0, j, k], draft: { ...trip, score: total } };
          }
        }
      }
    }

    // Consume chosen indices in descending order
    const toRemove = [...bestChoice.consumedIndices].sort((a, b) => b - a);
    for (const idx of toRemove) {
      remaining.splice(idx, 1);
    }

    drafts.push(bestChoice.draft);
    history.push({
      density: bestChoice.draft.density,
      gravity: bestChoice.draft.gravity,
      template: bestChoice.draft.template,
    });
  }

  // 2-opt adjacent spread refinement (<= 40 iterations) to minimize chromatic jumps & template clashes
  if (drafts.length >= 4) {
    const spreadTransitionCost = (left: CuratedSpreadDraft, right: CuratedSpreadDraft): number => {
      const colorJump = computePaletteChamferDistance(left.meanColor, right.meanColor);
      const sameTplPenalty = left.template === right.template ? 1.5 : 0;
      const denseStackPenalty = left.density > 1 && right.density > 1 ? 0.25 : 0;
      const sameGravityPenalty =
        left.gravity !== 'center' && left.gravity === right.gravity ? 0.22 : 0;
      return colorJump * 2.0 + sameTplPenalty + denseStackPenalty + sameGravityPenalty;
    };

    const maxPasses = Math.min(40, drafts.length * 2);
    for (let step = 0; step < maxPasses; step += 1) {
      let improved = false;
      for (let i = 0; i < drafts.length - 1; i += 1) {
        const beforeLeft = i > 0 ? spreadTransitionCost(drafts[i - 1], drafts[i]) : 0;
        const beforeRight = i + 2 < drafts.length ? spreadTransitionCost(drafts[i + 1], drafts[i + 2]) : 0;
        const afterLeft = i > 0 ? spreadTransitionCost(drafts[i - 1], drafts[i + 1]) : 0;
        const afterRight = i + 2 < drafts.length ? spreadTransitionCost(drafts[i], drafts[i + 2]) : 0;

        // Also enforce strict non-identical consecutive templates and rhythm <= 2 consecutive multi-image pages
        const adjLeftClash = i > 0 && drafts[i + 1].template === drafts[i - 1].template;
        const adjRightClash = i + 2 < drafts.length && drafts[i].template === drafts[i + 2].template;
        const prevDense = i > 0 ? drafts[i - 1].density > 1 : false;
        const prevPrevDense = i > 1 ? drafts[i - 2].density > 1 : false;
        const nextDense = i + 2 < drafts.length ? drafts[i + 2].density > 1 : false;
        const nextNextDense = i + 3 < drafts.length ? drafts[i + 3].density > 1 : false;
        const denseRunViolation =
          (drafts[i + 1].density > 1 && prevDense && prevPrevDense) ||
          (drafts[i].density > 1 && nextDense && nextNextDense) ||
          (drafts[i + 1].density > 1 && drafts[i].density > 1 && (prevDense || nextDense));

        if (
          !adjLeftClash &&
          !adjRightClash &&
          !denseRunViolation &&
          afterLeft + afterRight + 0.02 < beforeLeft + beforeRight
        ) {
          const tmp = drafts[i];
          drafts[i] = drafts[i + 1];
          drafts[i + 1] = tmp;
          improved = true;
        }
      }
      if (!improved) break;
    }
  }

  // Final hard guard: adjacent body spreads never repeat identical template back-to-back
  for (let i = 1; i < drafts.length; i += 1) {
    if (drafts[i].template === drafts[i - 1].template) {
      const nextTpl = drafts[i + 1]?.template;
      const options: ZinePageTemplate[] =
        drafts[i].density === 1
          ? ['optical-mat-solo', 'asymmetric-solo-left', 'asymmetric-solo-right', 'plinth-landscape']
          : drafts[i].density === 2
            ? ['paired-dialogue', 'staggered-diptych', 'row-justified-23']
            : ['triptych-contact', 'triptych-strip', 'row-justified-23'];
      const safeAlt = options.find((tpl) => tpl !== drafts[i - 1].template && tpl !== nextTpl);
      if (safeAlt) {
        drafts[i].template = safeAlt;
      }
    }
  }

  return drafts;
}

export interface RankedLayoutOption {
  template: ZinePageTemplate;
  orientationVariant?: 'horizontal' | 'vertical';
  bspTopology: BspTopologyId;
  score: number;
}

/**
 * Generates ordered compatible spread templates for "换一换" on a single page,
 * skipping `visitedTemplates` until all candidates have been explored once.
 */
export function rankPageTemplateAlternatives(
  page: ZinePage,
  visitedSignatures: ReadonlySet<string> = new Set(),
): RankedLayoutOption[] {
  if (page.template === 'colophon-end' || page.images.length === 0) return [];

  if (page.template === 'colophon-cover' || page.template === 'cover-centered') {
    const alt: ZinePageTemplate = page.template === 'colophon-cover' ? 'cover-centered' : 'colophon-cover';
    return [{ template: alt, bspTopology: 'solo', score: 1 }];
  }

  const ratios = page.images.map((img) => resolveSafeAspectRatio(img.width, img.height));
  if (page.images.length === 1) {
    const feat = extractCurationFeatures(page.images[0]);
    const list: RankedLayoutOption[] = feat.isExtremeAspect
      ? [
          { template: 'optical-mat-solo', bspTopology: 'solo', score: 1.0 },
          { template: 'plinth-landscape', bspTopology: 'solo', score: 0.92 },
          { template: 'cinematic-letterbox', bspTopology: 'solo', score: 0.85 },
        ]
      : feat.aspectClass === 'portrait'
        ? [
            { template: 'margin-note-portrait', bspTopology: 'solo', score: 0.96 },
            { template: 'asymmetric-solo-left', bspTopology: 'solo', score: 0.93 },
            { template: 'asymmetric-solo-right', bspTopology: 'solo', score: 0.9 },
            { template: 'optical-mat-solo', bspTopology: 'solo', score: 0.88 },
            { template: 'full-bleed-editorial', bspTopology: 'solo', score: 0.82 },
          ]
        : [
            { template: 'optical-mat-solo', bspTopology: 'solo', score: 0.95 },
            { template: 'plinth-landscape', bspTopology: 'solo', score: 0.92 },
            { template: 'cinematic-letterbox', bspTopology: 'solo', score: 0.9 },
            { template: 'asymmetric-solo-left', bspTopology: 'solo', score: 0.85 },
            { template: 'asymmetric-solo-right', bspTopology: 'solo', score: 0.82 },
            { template: 'full-bleed-editorial', bspTopology: 'solo', score: 0.78 },
          ];

    return filterUnvisitedOptions(list, visitedSignatures, `${page.template}`);
  }

  if (page.images.length === 2) {
    const feasible = rankFeasibleBspSolutions(ratios, REF_STAGE_W, REF_STAGE_H, REF_STAGE_GAP);
    const bestTopo = feasible[0]?.solution.topology ?? 'h-2';
    const altTopo = feasible[1]?.solution.topology ?? bestTopo;
    const list: RankedLayoutOption[] = [
      { template: 'row-justified-23', orientationVariant: bestTopo === 'v-2' ? 'vertical' : 'horizontal', bspTopology: bestTopo, score: 0.96 },
      { template: 'paired-dialogue', orientationVariant: 'horizontal', bspTopology: bestTopo === 'h-2' ? bestTopo : altTopo, score: 0.91 },
      { template: 'paired-dialogue', orientationVariant: 'vertical', bspTopology: 'v-2', score: 0.87 },
      { template: 'staggered-diptych', bspTopology: bestTopo, score: 0.84 },
      { template: 'anchor-satellite', bspTopology: bestTopo, score: 0.8 },
    ];
    return filterUnvisitedOptions(
      list,
      visitedSignatures,
      `${page.template}:${page.orientationVariant ?? ''}`,
    );
  }

  const feasible3 = rankFeasibleBspSolutions(ratios.slice(0, 3), REF_STAGE_W, REF_STAGE_H, REF_STAGE_GAP);
  const top1 = feasible3[0]?.solution.topology ?? 'h-l1-r2';
  const top2 = feasible3[1]?.solution.topology ?? top1;
  const list3: RankedLayoutOption[] = [
    { template: 'triptych-contact', bspTopology: top1, score: 0.95 },
    { template: 'triptych-strip', bspTopology: top2, score: 0.89 },
    { template: 'row-justified-23', bspTopology: top1, score: 0.85 },
  ];
  return filterUnvisitedOptions(list3, visitedSignatures, `${page.template}`);
}

function filterUnvisitedOptions(
  list: RankedLayoutOption[],
  visited: ReadonlySet<string>,
  currentSig: string,
): RankedLayoutOption[] {
  const sig = (o: RankedLayoutOption) =>
    `${o.template}:${o.orientationVariant ?? ''}`;
  const unvisited = list.filter((o) => {
    const s = sig(o);
    return s !== currentSig && !visited.has(s);
  });
  if (unvisited.length > 0) return unvisited;
  return list.filter((o) => sig(o) !== currentSig);
}
