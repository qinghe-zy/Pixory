import {
  PALETTE_AB_MAX,
  PALETTE_ZERO_POINT,
  computePaletteCoverageDistanceFromBuffers,
  computePaletteEmdFromBuffers,
  computePalettePerceptualEmdFromBuffers,
  decodePaletteVecInto,
  dequantizeOklabAb,
  quantizeOklabAb,
  rotatePaletteVecComplementary,
  srgbToOklab,
} from './oklabColor';
import {
  SIMILARITY_MODE_PROFILES,
  getVisualSimilarityModeSpec,
  registerVisualSimilarityModeSpec,
  type FusionWeightProfile,
  type PaletteToneVariant,
  type SimilarMatchReason,
  type VisualSignalId,
  type VisualSimilarityMode,
  type VisualSimilarityModeSpec,
} from './visualSimilarityConfig';

export {
  SIMILARITY_MODE_PROFILES,
  computePaletteEmdFromBuffers,
  getVisualSimilarityModeSpec,
  registerVisualSimilarityModeSpec,
  type FusionWeightProfile,
  type PaletteToneVariant,
  type SimilarMatchReason,
  type VisualSignalId,
  type VisualSimilarityMode,
  type VisualSimilarityModeSpec,
};

export interface SpatialFingerprintPayload {
  pHash: string;
  pHashFlip: string;
  cldL: string;
  cldAb: string;
  miniEhd: string;
}

export interface DecodedSpatialCandidate {
  id: number;
  mediaType: 'image' | 'video';
  width: number;
  height: number;
  visualHash: string | null;
  dominantHue: number | null;
  pHashHi: number;
  pHashLo: number;
  pHashFlipHi: number;
  pHashFlipLo: number;
  hasPHash: boolean;
  cldL: Uint8Array | null;
  cldAb: Uint8Array | null;
  miniEhd: Uint8Array | null;
  paletteVec: string | null;
  /** Optional normalized on-device semantic embedding (Scheme B extension slot). */
  semanticVec?: Float32Array | null;
}

export interface VisualScoreResult {
  score: number;
  reason: SimilarMatchReason;
  flipped: boolean;
  tier?: 'primary' | 'soft';
}

const DCT_N = 32;
const DCT_LOW = 8;
const GRID_SIZE = 4;
const CELL_COUNT = GRID_SIZE * GRID_SIZE; // 16

const DCT_COS = (() => {
  const table = new Float64Array(DCT_LOW * DCT_N);
  for (let k = 0; k < DCT_LOW; k += 1) {
    const scale = k === 0 ? Math.sqrt(1 / DCT_N) : Math.sqrt(2 / DCT_N);
    for (let n = 0; n < DCT_N; n += 1) {
      table[k * DCT_N + n] = scale * Math.cos(((2 * n + 1) * k * Math.PI) / (2 * DCT_N));
    }
  }
  return table;
})();

const BIT_COUNT_TABLE_8 = (() => {
  const t = new Uint8Array(256);
  for (let i = 1; i < 256; i += 1) {
    t[i] = t[i >> 1] + (i & 1);
  }
  return t;
})();

export function popcount32(value: number): number {
  const v = value >>> 0;
  return (
    BIT_COUNT_TABLE_8[v & 0xff] +
    BIT_COUNT_TABLE_8[(v >>> 8) & 0xff] +
    BIT_COUNT_TABLE_8[(v >>> 16) & 0xff] +
    BIT_COUNT_TABLE_8[(v >>> 24) & 0xff]
  );
}

export function isHexStringOfLength(value: string | null | undefined, expectedLength: number): value is string {
  return typeof value === 'string' && value.length === expectedLength && /^[0-9a-f]+$/i.test(value);
}

export function parseHex64ToWords(hex: string | null | undefined): [number, number] | null {
  if (!isHexStringOfLength(hex, 16)) {
    return null;
  }
  return [
    Number.parseInt(hex.slice(0, 8), 16) >>> 0,
    Number.parseInt(hex.slice(8, 16), 16) >>> 0,
  ];
}

function wordsToHex64(hi: number, lo: number): string {
  return (
    (hi >>> 0).toString(16).padStart(8, '0') +
    (lo >>> 0).toString(16).padStart(8, '0')
  );
}

function toHexByte(v: number): string {
  return Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
}

/**
 * Downsamples a 64x64 RGBA buffer via exact 2x2 box mean pooling into a 32x32 RGBA buffer.
 */
export function poolRgba64To32(rgba64: Uint8Array | Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(DCT_N * DCT_N * 4);
  for (let y = 0; y < DCT_N; y += 1) {
    const sy0 = y * 2;
    const sy1 = sy0 + 1;
    for (let x = 0; x < DCT_N; x += 1) {
      const sx0 = x * 2;
      const sx1 = sx0 + 1;
      const i00 = (sy0 * 64 + sx0) * 4;
      const i01 = (sy0 * 64 + sx1) * 4;
      const i10 = (sy1 * 64 + sx0) * 4;
      const i11 = (sy1 * 64 + sx1) * 4;
      const dst = (y * DCT_N + x) * 4;
      out[dst] = (rgba64[i00] + rgba64[i01] + rgba64[i10] + rgba64[i11] + 2) >> 2;
      out[dst + 1] = (rgba64[i00 + 1] + rgba64[i01 + 1] + rgba64[i10 + 1] + rgba64[i11 + 1] + 2) >> 2;
      out[dst + 2] = (rgba64[i00 + 2] + rgba64[i01 + 2] + rgba64[i10 + 2] + rgba64[i11 + 2] + 2) >> 2;
      out[dst + 3] = (rgba64[i00 + 3] + rgba64[i01 + 3] + rgba64[i10 + 3] + rgba64[i11 + 3] + 2) >> 2;
    }
  }
  return out;
}

/**
 * Computes 63-bit AC pHash (bit 63 = 0, strict coeff > sorted[31]) with u = horizontal (x),
 * v = vertical (y), plus exact horizontal-flip pHashFlip via odd-u negation without re-running DCT.
 */
export function computePHashPairFromGray32(gray32: Float64Array): { pHash: string; pHashFlip: string } {
  const rowDct = new Float64Array(DCT_N * DCT_LOW);
  for (let y = 0; y < DCT_N; y += 1) {
    const rowOff = y * DCT_N;
    for (let u = 0; u < DCT_LOW; u += 1) {
      const cosOff = u * DCT_N;
      let sum = 0;
      for (let x = 0; x < DCT_N; x += 1) {
        sum += gray32[rowOff + x] * DCT_COS[cosOff + x];
      }
      rowDct[y * DCT_LOW + u] = sum;
    }
  }

  const ac = new Float64Array(63);
  const acFlip = new Float64Array(63);
  let acIdx = 0;

  for (let v = 0; v < DCT_LOW; v += 1) {
    const cosOff = v * DCT_N;
    for (let u = 0; u < DCT_LOW; u += 1) {
      if (v === 0 && u === 0) {
        continue; // Skip DC term
      }
      let coeff = 0;
      for (let y = 0; y < DCT_N; y += 1) {
        coeff += rowDct[y * DCT_LOW + u] * DCT_COS[cosOff + y];
      }
      const cleanCoeff = Math.abs(coeff) < 1e-7 ? 0 : coeff;
      ac[acIdx] = cleanCoeff;
      acFlip[acIdx] = (u & 1) === 1 ? -cleanCoeff : cleanCoeff;
      acIdx += 1;
    }
  }

  const encode63 = (arr: Float64Array): string => {
    const sorted = Float64Array.from(arr).sort();
    const median = sorted[31]; // Exact 32nd item of 63 sorted elements
    let lo = 0;
    let hi = 0;
    for (let k = 0; k < 63; k += 1) {
      if (arr[k] > median) {
        if (k < 32) {
          lo = (lo | (1 << k)) >>> 0;
        } else {
          hi = (hi | (1 << (k - 32))) >>> 0;
        }
      }
    }
    // Bit 63 is always 0 (k only goes up to 62 => bit 30 of hi)
    return wordsToHex64(hi, lo);
  };

  return {
    pHash: encode63(ac),
    pHashFlip: encode63(acFlip),
  };
}

/**
 * Computes decoupled 4x4 OKLab CLD-L (16 bytes) and CLD-ab (32 bytes, zero-point 128)
 * from a 32x32 RGBA buffer.
 */
export function computeCldFromRgba32(rgba32: Uint8Array | Uint8ClampedArray): { cldL: string; cldAb: string } {
  let cldLHex = '';
  let cldAbHex = '';

  for (let cy = 0; cy < GRID_SIZE; cy += 1) {
    for (let cx = 0; cx < GRID_SIZE; cx += 1) {
      let sumL = 0;
      let sumA = 0;
      let sumB = 0;
      let count = 0;
      const yStart = cy * 8;
      const xStart = cx * 8;
      for (let y = yStart; y < yStart + 8; y += 1) {
        for (let x = xStart; x < xStart + 8; x += 1) {
          const off = (y * DCT_N + x) * 4;
          const alpha = rgba32[off + 3];
          if (alpha < 28) continue;
          const lab = srgbToOklab(rgba32[off], rgba32[off + 1], rgba32[off + 2]);
          sumL += lab.l;
          sumA += lab.a;
          sumB += lab.b;
          count += 1;
        }
      }
      if (count === 0) {
        cldLHex += toHexByte(128);
        cldAbHex += `${toHexByte(PALETTE_ZERO_POINT)}${toHexByte(PALETTE_ZERO_POINT)}`;
      } else {
        const qL = Math.max(0, Math.min(255, Math.round((sumL / count) * 255)));
        const qA = quantizeOklabAb(sumA / count);
        const qB = quantizeOklabAb(sumB / count);
        cldLHex += toHexByte(qL);
        cldAbHex += `${toHexByte(qA)}${toHexByte(qB)}`;
      }
    }
  }

  return { cldL: cldLHex, cldAb: cldAbHex };
}

/**
 * Computes 8-byte (16 hex chars) 4x4 Mini-EHD edge orientation codes:
 * 0 = flat, 1 = horizontal, 2 = vertical, 3 = 45° (/), 4 = 135° (\).
 */
export function computeMiniEhdFromGray32(gray32: Float64Array): string {
  let out = '';
  for (let cy = 0; cy < GRID_SIZE; cy += 1) {
    for (let cx = 0; cx < GRID_SIZE; cx += 1) {
      let sumH = 0;
      let sumV = 0;
      let sum45 = 0;
      let sum135 = 0;
      let samples = 0;
      const yStart = cy * 8;
      const xStart = cx * 8;
      const yEnd = Math.min(DCT_N - 1, yStart + 8);
      const xEnd = Math.min(DCT_N - 1, xStart + 8);

      for (let y = yStart; y < yEnd; y += 1) {
        for (let x = xStart; x < xEnd; x += 1) {
          const p00 = gray32[y * DCT_N + x];
          const p01 = gray32[y * DCT_N + (x + 1)];
          const p10 = gray32[(y + 1) * DCT_N + x];
          const p11 = gray32[(y + 1) * DCT_N + (x + 1)];
          sumH += Math.abs((p00 + p01) - (p10 + p11));
          sumV += Math.abs((p00 + p10) - (p01 + p11));
          sum45 += Math.SQRT2 * Math.abs(p01 - p10);
          sum135 += Math.SQRT2 * Math.abs(p00 - p11);
          samples += 1;
        }
      }

      if (samples === 0) {
        out += '0';
        continue;
      }
      const avgH = sumH / (2 * samples);
      const avgV = sumV / (2 * samples);
      const avg45 = sum45 / (2 * samples);
      const avg135 = sum135 / (2 * samples);
      const maxEdge = Math.max(avgH, avgV, avg45, avg135);
      if (maxEdge < 0.055) {
        out += '0';
      } else if (maxEdge === avgH) {
        out += '1';
      } else if (maxEdge === avgV) {
        out += '2';
      } else if (maxEdge === avg45) {
        out += '3';
      } else {
        out += '4';
      }
    }
  }
  return out;
}

/**
 * Extracts spatial descriptors from a 32x32 RGBA buffer.
 * When `includeStructural` is false (video covers), skips pHash/Mini-EHD but always computes
 * cldL and cldAb so videos share the exact same scale with images in `palette` mode.
 */
export function extractSpatialDescriptorsFromRgba32(
  rgba32: Uint8Array | Uint8ClampedArray,
  includeStructural = true,
): SpatialFingerprintPayload {
  const { cldL, cldAb } = computeCldFromRgba32(rgba32);
  if (!includeStructural) {
    return {
      pHash: '',
      pHashFlip: '',
      cldL,
      cldAb,
      miniEhd: '',
    };
  }

  const gray32 = new Float64Array(DCT_N * DCT_N);
  for (let i = 0; i < DCT_N * DCT_N; i += 1) {
    const off = i * 4;
    gray32[i] = (0.299 * rgba32[off] + 0.587 * rgba32[off + 1] + 0.114 * rgba32[off + 2]) / 255;
  }

  const { pHash, pHashFlip } = computePHashPairFromGray32(gray32);
  const miniEhd = computeMiniEhdFromGray32(gray32);
  return { pHash, pHashFlip, cldL, cldAb, miniEhd };
}

export function decodeHexBytes(hex: string | null | undefined, expectedByteLength: number): Uint8Array | null {
  if (!isHexStringOfLength(hex, expectedByteLength * 2)) {
    return null;
  }
  const out = new Uint8Array(expectedByteLength);
  for (let i = 0; i < expectedByteLength; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function decodeMiniEhdNibbles(hex: string | null | undefined): Uint8Array | null {
  if (!isHexStringOfLength(hex, CELL_COUNT)) {
    return null;
  }
  const out = new Uint8Array(CELL_COUNT);
  for (let i = 0; i < CELL_COUNT; i += 1) {
    out[i] = Number.parseInt(hex[i], 16) & 0x0f;
  }
  return out;
}

/**
 * Rotates a quantized 32-byte CLD-ab descriptor by 180° in OKLab (clamp(256 - q, 1, 255)).
 */
export function rotateCldAbBytesComplementary(cldAb: Uint8Array): Uint8Array {
  const rotated = new Uint8Array(cldAb.length);
  for (let i = 0; i < cldAb.length; i += 1) {
    const q = cldAb[i];
    rotated[i] = q <= 0 ? PALETTE_ZERO_POINT : Math.max(1, Math.min(255, 256 - q));
  }
  return rotated;
}

export function rotateCldAbHexComplementary(cldAbHex: string): string {
  const bytes = decodeHexBytes(cldAbHex, CELL_COUNT * 2);
  if (!bytes) return cldAbHex;
  const rot = rotateCldAbBytesComplementary(bytes);
  let out = '';
  for (let i = 0; i < rot.length; i += 1) {
    out += toHexByte(rot[i]);
  }
  return out;
}

function flipDiagonalEdgeCode(code: number): number {
  if (code === 3) return 4;
  if (code === 4) return 3;
  return code;
}

function edgeOrientationSimilarity(a: number, b: number): number {
  if (a === b) return 1.0;
  if (a === 0 || b === 0) return 0.25;
  // Adjacent directions: H(1)/V(2) are adjacent to 45°(3) and 135°(4)
  if ((a === 1 || a === 2) && (b === 3 || b === 4)) return 0.45;
  if ((b === 1 || b === 2) && (a === 3 || a === 4)) return 0.45;
  return 0.0;
}

export function computeCldLDistanceAt(
  a: Uint8Array,
  b: Uint8Array,
  bOffset: number,
  flipA: boolean,
): number {
  let sum = 0;
  for (let cy = 0; cy < GRID_SIZE; cy += 1) {
    const row = cy * GRID_SIZE;
    for (let cx = 0; cx < GRID_SIZE; cx += 1) {
      const idxA = row + (flipA ? GRID_SIZE - 1 - cx : cx);
      sum += Math.abs(a[idxA] - b[bOffset + row + cx]) / 255;
    }
  }
  return sum / CELL_COUNT;
}

const PALETTE_CHROMATIC_SWATCH_CHROMA = 0.032;
const PALETTE_SIGNIFICANT_SWATCH_WEIGHT = 0.08;
const PALETTE_PERCEPTUAL_L_SCALE = 0.58;
const CLD_AB_BASE_SCALE = 0.032;
const CLD_AB_MIN_SCALE = 0.055;
const CLD_AB_MAX_SCALE = 0.16;
const CLD_AB_NEUTRAL_CHECK_CHROMA = 0.025;
const CLD_AB_CHROMA_RATIO_FLOOR = 0.45;

export interface PaletteChromaStats {
  weightedChroma: number;
  chromaticWeight: number;
  maxSignificantChroma: number;
  isAchromatic: boolean;
}

const seedChromaScratch: PaletteChromaStats = {
  weightedChroma: 0,
  chromaticWeight: 0,
  maxSignificantChroma: 0,
  isAchromatic: false,
};
const candChromaScratch: PaletteChromaStats = {
  weightedChroma: 0,
  chromaticWeight: 0,
  maxSignificantChroma: 0,
  isAchromatic: false,
};

function computePaletteChromaStatsInto(
  paletteBuf: Float32Array,
  paletteCount: number,
  dominantHue: number | null | undefined,
  out: PaletteChromaStats,
): PaletteChromaStats {
  if (paletteCount <= 0) {
    out.weightedChroma = 0;
    out.chromaticWeight = dominantHue != null && dominantHue >= 0 ? 1 : 0;
    out.maxSignificantChroma = 0;
    out.isAchromatic = dominantHue === -1;
    return out;
  }

  let weightSum = 0;
  for (let i = 0; i < paletteCount; i += 1) {
    const w = paletteBuf[i * 4 + 3];
    if (w > 0) {
      weightSum += w;
    }
  }
  if (weightSum <= 1e-9) {
    out.weightedChroma = 0;
    out.chromaticWeight = 0;
    out.maxSignificantChroma = 0;
    out.isAchromatic = dominantHue === -1;
    return out;
  }

  let weightedChroma = 0;
  let chromaticWeight = 0;
  let maxSignificantChroma = 0;
  for (let i = 0; i < paletteCount; i += 1) {
    const base = i * 4;
    const rawW = paletteBuf[base + 3];
    if (rawW <= 0) continue;
    const w = rawW / weightSum;
    const chroma = Math.hypot(paletteBuf[base + 1], paletteBuf[base + 2]);
    weightedChroma += w * chroma;
    if (chroma >= PALETTE_CHROMATIC_SWATCH_CHROMA) {
      chromaticWeight += w;
    }
    if (w >= PALETTE_SIGNIFICANT_SWATCH_WEIGHT && chroma > maxSignificantChroma) {
      maxSignificantChroma = chroma;
    }
  }

  out.weightedChroma = weightedChroma;
  out.chromaticWeight = chromaticWeight;
  out.maxSignificantChroma = maxSignificantChroma;
  out.isAchromatic =
    (chromaticWeight < 0.10 && weightedChroma < 0.022 && maxSignificantChroma < 0.034) ||
    (dominantHue === -1 && chromaticWeight < 0.14 && weightedChroma < 0.020);
  return out;
}

/**
 * Classifies whether a decoded 5-color OKLab palette (or legacy dominantHue fallback)
 * represents an achromatic image (e.g., white/gray UI screenshots, B&W manga, sketches)
 * while protecting low-saturation pastel illustrations and white-background character art.
 */
export function isPaletteBufferAchromatic(
  paletteBuf: Float32Array,
  paletteCount: number,
  dominantHue: number | null | undefined,
): boolean {
  return computePaletteChromaStatsInto(paletteBuf, paletteCount, dominantHue, candChromaScratch)
    .isAchromatic;
}

export function computeCldAbDistanceAt(
  a: Uint8Array,
  b: Uint8Array,
  bOffset: number,
  flipA: boolean,
): number {
  let sum = 0;
  for (let cy = 0; cy < GRID_SIZE; cy += 1) {
    const row = cy * GRID_SIZE;
    for (let cx = 0; cx < GRID_SIZE; cx += 1) {
      const idxA = (row + (flipA ? GRID_SIZE - 1 - cx : cx)) * 2;
      const idxB = bOffset + (row + cx) * 2;
      const da = dequantizeOklabAb(a[idxA]) - dequantizeOklabAb(b[idxB]);
      const db = dequantizeOklabAb(a[idxA + 1]) - dequantizeOklabAb(b[idxB + 1]);
      sum += Math.sqrt(da * da + db * db);
    }
  }
  return sum / CELL_COUNT;
}

/**
 * Computes chroma-adaptive spatial chromaticity similarity on 4x4 OKLab CLD-ab descriptors.
 * Adapts the decay scale to the pair's actual chroma energy and damps chromatic-vs-neutral
 * collapses so low-saturation pastel illustrations do not score ~0.8 against pure white/gray UI screenshots.
 */
export function computeCldAbSimilarityAt(
  a: Uint8Array,
  b: Uint8Array,
  bOffset: number,
  flipA: boolean,
): number {
  let distSum = 0;
  let magASum = 0;
  let magBSum = 0;
  for (let cy = 0; cy < GRID_SIZE; cy += 1) {
    const row = cy * GRID_SIZE;
    for (let cx = 0; cx < GRID_SIZE; cx += 1) {
      const idxA = (row + (flipA ? GRID_SIZE - 1 - cx : cx)) * 2;
      const idxB = bOffset + (row + cx) * 2;
      const aA = dequantizeOklabAb(a[idxA]);
      const bA = dequantizeOklabAb(a[idxA + 1]);
      const aB = dequantizeOklabAb(b[idxB]);
      const bB = dequantizeOklabAb(b[idxB + 1]);
      const da = aA - aB;
      const db = bA - bB;
      distSum += Math.sqrt(da * da + db * db);
      magASum += Math.sqrt(aA * aA + bA * bA);
      magBSum += Math.sqrt(aB * aB + bB * bB);
    }
  }

  const avgDist = distSum / CELL_COUNT;
  const avgMagA = magASum / CELL_COUNT;
  const avgMagB = magBSum / CELL_COUNT;
  const maxMag = avgMagA > avgMagB ? avgMagA : avgMagB;
  const minMag = avgMagA < avgMagB ? avgMagA : avgMagB;
  const abScale = Math.max(
    CLD_AB_MIN_SCALE,
    Math.min(CLD_AB_MAX_SCALE, CLD_AB_BASE_SCALE + 0.9 * maxMag),
  );
  let sim = Math.exp(-avgDist / abScale);
  if (maxMag >= CLD_AB_NEUTRAL_CHECK_CHROMA) {
    const chromaRatio = minMag / maxMag;
    if (chromaRatio < CLD_AB_CHROMA_RATIO_FLOOR) {
      sim *= 0.25 + 0.75 * (chromaRatio / CLD_AB_CHROMA_RATIO_FLOOR);
    }
  }
  return sim;
}

export function computeMiniEhdSimilarityAt(
  a: Uint8Array,
  b: Uint8Array,
  bOffset: number,
  flipA: boolean,
): number {
  let sum = 0;
  for (let cy = 0; cy < GRID_SIZE; cy += 1) {
    const row = cy * GRID_SIZE;
    for (let cx = 0; cx < GRID_SIZE; cx += 1) {
      const rawA = a[row + (flipA ? GRID_SIZE - 1 - cx : cx)];
      const codeA = flipA ? flipDiagonalEdgeCode(rawA) : rawA;
      const codeB = b[bOffset + row + cx];
      sum += edgeOrientationSimilarity(codeA, codeB);
    }
  }
  return sum / CELL_COUNT;
}

const globalEhdHistA = new Uint8Array(5);
const globalEhdHistB = new Uint8Array(5);

/**
 * Computes scale/shift/crop-invariant directional edge orientation histogram intersection
 * directly from existing 4x4 Mini-EHD nibbles (codes 1..4 = H/V/45°/135°; ignores flat code 0
 * so unrelated images sharing flat backgrounds never receive inflated edge similarity).
 */
export function computeGlobalEdgeHistogramSimilarityAt(
  a: Uint8Array,
  b: Uint8Array,
  bOffset: number,
  flipA: boolean,
): number {
  globalEhdHistA.fill(0);
  globalEhdHistB.fill(0);
  let edgeTotalA = 0;
  let edgeTotalB = 0;
  for (let i = 0; i < CELL_COUNT; i += 1) {
    const rawA = a[i];
    const codeA = flipA ? flipDiagonalEdgeCode(rawA) : rawA;
    const codeB = b[bOffset + i];
    if (codeA >= 1 && codeA < 5) {
      globalEhdHistA[codeA] += 1;
      edgeTotalA += 1;
    }
    if (codeB >= 1 && codeB < 5) {
      globalEhdHistB[codeB] += 1;
      edgeTotalB += 1;
    }
  }
  const maxEdges = edgeTotalA > edgeTotalB ? edgeTotalA : edgeTotalB;
  if (maxEdges === 0) {
    return 0.5;
  }
  if (edgeTotalA === 0 || edgeTotalB === 0) {
    return 0;
  }
  let inter = 0;
  for (let k = 1; k < 5; k += 1) {
    inter += globalEhdHistA[k] < globalEhdHistB[k] ? globalEhdHistA[k] : globalEhdHistB[k];
  }
  return inter / maxEdges;
}

/**
 * Computes clamped cosine similarity in [0, 1] between two on-device semantic embeddings.
 * Used when Scheme B semantic vectors are attached to seed and candidate.
 */
export function computeSemanticCosineAt(
  seedVec: Float32Array,
  candVec: Float32Array,
  candOffset: number,
  dim: number,
): number {
  if (dim <= 0) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < dim; i += 1) {
    const va = seedVec[i];
    const vb = candVec[candOffset + i];
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA * normB);
  if (denom <= 1e-9) {
    return 0;
  }
  const cosine = dot / denom;
  return cosine <= 0 ? 0 : cosine >= 1 ? 1 : cosine;
}

export interface SeedVisualScoringContext {
  id: number;
  width: number;
  height: number;
  visualHashHi: number;
  visualHashLo: number;
  hasVisualHash: boolean;
  dominantHue: number | null;
  pHashHi: number;
  pHashLo: number;
  pHashFlipHi: number;
  pHashFlipLo: number;
  hasPHash: boolean;
  cldL: Uint8Array | null;
  cldAb: Uint8Array | null;
  miniEhd: Uint8Array | null;
  paletteBuf: Float32Array;
  paletteCount: number;
  chromaticWeight: number;
  isAchromatic: boolean;
  semanticVec: Float32Array | null;
  semanticDim: number;
}

const candPaletteScratch = new Float32Array(20);

export function buildSeedScoringContext(
  seed: DecodedSpatialCandidate,
  mode: VisualSimilarityMode,
  paletteToneVariant: PaletteToneVariant = 'similar',
): SeedVisualScoringContext {
  const effectivePaletteVec =
    mode === 'palette' && paletteToneVariant === 'complementary' && seed.paletteVec
      ? rotatePaletteVecComplementary(seed.paletteVec)
      : seed.paletteVec;

  const paletteBuf = new Float32Array(20);
  const paletteCount = decodePaletteVecInto(effectivePaletteVec, paletteBuf);
  const seedChroma = computePaletteChromaStatsInto(
    paletteBuf,
    paletteCount,
    seed.dominantHue,
    seedChromaScratch,
  );

  const cldAb =
    mode === 'palette' && paletteToneVariant === 'complementary' && seed.cldAb
      ? rotateCldAbBytesComplementary(seed.cldAb)
      : seed.cldAb;

  const dHashWords = parseHex64ToWords(seed.visualHash);
  const semanticVec = seed.semanticVec && seed.semanticVec.length > 0 ? seed.semanticVec : null;

  return {
    id: seed.id,
    width: seed.width,
    height: seed.height,
    visualHashHi: dHashWords ? dHashWords[0] : 0,
    visualHashLo: dHashWords ? dHashWords[1] : 0,
    hasVisualHash: dHashWords !== null,
    dominantHue: seed.dominantHue,
    pHashHi: seed.pHashHi,
    pHashLo: seed.pHashLo,
    pHashFlipHi: seed.pHashFlipHi,
    pHashFlipLo: seed.pHashFlipLo,
    hasPHash: seed.hasPHash,
    cldL: seed.cldL,
    cldAb,
    miniEhd: seed.miniEhd,
    paletteBuf,
    paletteCount,
    chromaticWeight: seedChroma.chromaticWeight,
    isAchromatic: seedChroma.isAchromatic,
    semanticVec,
    semanticDim: semanticVec ? semanticVec.length : 0,
  };
}

export function scoreLegacyDominantHueFallback(
  seedHue: number | null | undefined,
  candHue: number | null | undefined,
  mode: VisualSimilarityMode,
  paletteToneVariant: PaletteToneVariant,
): number | null {
  if (seedHue == null || seedHue < -1 || candHue == null || candHue < -1) {
    return null;
  }
  if (seedHue === -1 || candHue === -1) {
    return seedHue === candHue ? 0.82 : 0;
  }
  const targetHue =
    mode === 'palette' && paletteToneVariant === 'complementary'
      ? (seedHue + 180) % 360
      : seedHue;
  const diff = Math.abs(targetHue - candHue) % 360;
  const circ = diff > 180 ? 360 - diff : diff;
  return circ <= 28 ? Math.exp(-circ / 22) : 0;
}

export interface VisualCandidateView {
  width: number;
  height: number;
  dominantHue: number | null;
  hasDHash: boolean;
  dHashHi: number;
  dHashLo: number;
  hasPHash: boolean;
  pHashHi: number;
  pHashLo: number;
  hasCldL: boolean;
  cldL: Uint8Array | null;
  cldLOffset: number;
  hasCldAb: boolean;
  cldAb: Uint8Array | null;
  cldAbOffset: number;
  hasMiniEhd: boolean;
  miniEhd: Uint8Array | null;
  miniEhdOffset: number;
  hasPalette: boolean;
  paletteBuf: Float32Array;
  paletteCount: number;
  hasSemantic?: boolean;
  semanticVec?: Float32Array | null;
  semanticOffset?: number;
  semanticDim?: number;
}

export interface VisualCoreScoreParts {
  coreWeightedSum: number;
  coreActiveWeight: number;
  sStruct: number | null;
  sGlobalEdge: number | null;
  sCldL: number | null;
  sCldAb: number | null;
  sPalette: number | null;
  sSemantic: number | null;
  reason: SimilarMatchReason;
  flipped: boolean;
}

const directCandidateView: VisualCandidateView = {
  width: 0,
  height: 0,
  dominantHue: null,
  hasDHash: false,
  dHashHi: 0,
  dHashLo: 0,
  hasPHash: false,
  pHashHi: 0,
  pHashLo: 0,
  hasCldL: false,
  cldL: null,
  cldLOffset: 0,
  hasCldAb: false,
  cldAb: null,
  cldAbOffset: 0,
  hasMiniEhd: false,
  miniEhd: null,
  miniEhdOffset: 0,
  hasPalette: false,
  paletteBuf: candPaletteScratch,
  paletteCount: 0,
  hasSemantic: false,
  semanticVec: null,
  semanticOffset: 0,
  semanticDim: 0,
};

/**
 * Shared zero-allocation core scoring kernel used by both direct comparisons and
 * TypedArray space-indexed scans so weights, orientation flipping, and thresholds stay identical.
 */
export function scoreVisualDescriptorsCore(
  seed: SeedVisualScoringContext,
  cand: VisualCandidateView,
  mode: VisualSimilarityMode,
  paletteToneVariant: PaletteToneVariant = 'similar',
  options?: { useSoftFloor?: boolean },
): VisualCoreScoreParts | null {
  const spec = getVisualSimilarityModeSpec(mode);
  const weights = spec.weights;
  const candChroma = computePaletteChromaStatsInto(
    cand.paletteBuf,
    cand.hasPalette ? cand.paletteCount : 0,
    cand.dominantHue,
    candChromaScratch,
  );

  if (spec.enforceChromaticParity) {
    if (paletteToneVariant === 'complementary') {
      if (seed.isAchromatic || candChroma.isAchromatic) {
        return null;
      }
    } else if (seed.isAchromatic !== candChroma.isAchromatic) {
      return null;
    }
  }

  let sStruct: number | null = null;
  let sGlobalEdge: number | null = null;
  let sCldL: number | null = null;
  let sCldAb: number | null = null;
  let flipped = false;

  if (weights.struct > 0 || weights.globalEdge > 0 || weights.cldL > 0 || weights.cldAb > 0) {
    const hasPHashBoth = seed.hasPHash && cand.hasPHash;
    const hasDHashBoth = seed.hasVisualHash && cand.hasDHash;
    const hasEhdBoth = seed.miniEhd !== null && cand.hasMiniEhd && cand.miniEhd !== null;
    const hasCldLBoth = seed.cldL !== null && cand.hasCldL && cand.cldL !== null;
    const hasCldAbBoth = seed.cldAb !== null && cand.hasCldAb && cand.cldAb !== null;

    const evalOrientation = (isFlipped: boolean) => {
      let structVal: number | null = null;
      if (weights.struct > 0) {
        if (hasPHashBoth) {
          const hHi = isFlipped ? seed.pHashFlipHi : seed.pHashHi;
          const hLo = isFlipped ? seed.pHashFlipLo : seed.pHashLo;
          const pDist = popcount32(hHi ^ cand.pHashHi) + popcount32(hLo ^ cand.pHashLo);
          const sPHash = Math.exp(-((pDist / 16) * (pDist / 16)));
          if (hasEhdBoth) {
            const sEhd = computeMiniEhdSimilarityAt(seed.miniEhd!, cand.miniEhd!, cand.miniEhdOffset, isFlipped);
            structVal = 0.72 * sPHash + 0.28 * sEhd;
          } else {
            structVal = sPHash;
          }
        } else if (!isFlipped && hasDHashBoth) {
          const dDist = popcount32(seed.visualHashHi ^ cand.dHashHi) + popcount32(seed.visualHashLo ^ cand.dHashLo);
          structVal = Math.exp(-((dDist / 12) * (dDist / 12)));
        }
      }

      const globalEdgeVal =
        weights.globalEdge > 0 && hasEhdBoth
          ? computeGlobalEdgeHistogramSimilarityAt(seed.miniEhd!, cand.miniEhd!, cand.miniEhdOffset, isFlipped)
          : null;

      const cldLVal =
        weights.cldL > 0 && hasCldLBoth
          ? Math.exp(-computeCldLDistanceAt(seed.cldL!, cand.cldL!, cand.cldLOffset, isFlipped) / 0.22)
          : null;

      const cldAbVal =
        weights.cldAb > 0 && hasCldAbBoth
          ? computeCldAbSimilarityAt(seed.cldAb!, cand.cldAb!, cand.cldAbOffset, isFlipped)
          : null;

      const spatialSum =
        (structVal !== null ? weights.struct * structVal : 0) +
        (globalEdgeVal !== null ? weights.globalEdge * globalEdgeVal : 0) +
        (cldLVal !== null ? weights.cldL * cldLVal : 0) +
        (cldAbVal !== null ? weights.cldAb * cldAbVal : 0);

      return { structVal, globalEdgeVal, cldLVal, cldAbVal, spatialSum };
    };

    const normal = evalOrientation(false);
    if (spec.allowSpatialFlip && (hasPHashBoth || hasEhdBoth || hasCldLBoth || hasCldAbBoth)) {
      const flip = evalOrientation(true);
      if (flip.spatialSum > normal.spatialSum) {
        sStruct = flip.structVal;
        sGlobalEdge = flip.globalEdgeVal;
        sCldL = flip.cldLVal;
        sCldAb = flip.cldAbVal;
        flipped = true;
      } else {
        sStruct = normal.structVal;
        sGlobalEdge = normal.globalEdgeVal;
        sCldL = normal.cldLVal;
        sCldAb = normal.cldAbVal;
      }
    } else {
      sStruct = normal.structVal;
      sGlobalEdge = normal.globalEdgeVal;
      sCldL = normal.cldLVal;
      sCldAb = normal.cldAbVal;
    }
  }

  let sPalette: number | null = null;
  if (weights.palette > 0) {
    if (seed.paletteCount > 0 && cand.hasPalette && cand.paletteCount > 0) {
      const emd = computePalettePerceptualEmdFromBuffers(
        seed.paletteBuf,
        seed.paletteCount,
        cand.paletteBuf,
        cand.paletteCount,
        PALETTE_PERCEPTUAL_L_SCALE,
      );
      const cov = computePaletteCoverageDistanceFromBuffers(
        seed.paletteBuf,
        seed.paletteCount,
        cand.paletteBuf,
        cand.paletteCount,
        PALETTE_PERCEPTUAL_L_SCALE,
        PALETTE_SIGNIFICANT_SWATCH_WEIGHT,
      );
      const sEmd = Math.exp(-emd / 0.16);
      const sCov = Math.exp(-cov / 0.11);
      sPalette = 0.62 * sEmd + 0.38 * sCov;

      // Guard against mostly-white UI screenshots with a single colored header bar sneaking into pastel art
      const maxCW =
        seed.chromaticWeight > candChroma.chromaticWeight
          ? seed.chromaticWeight
          : candChroma.chromaticWeight;
      const minCW =
        seed.chromaticWeight < candChroma.chromaticWeight
          ? seed.chromaticWeight
          : candChroma.chromaticWeight;
      if (maxCW >= 0.40 && minCW < 0.28) {
        const oneIsMonoPrimary = seed.dominantHue === -1 || cand.dominantHue === -1;
        const floor = oneIsMonoPrimary ? 0.20 : 0.35;
        const span = oneIsMonoPrimary ? 0.55 : 0.65;
        sPalette *= floor + span * (minCW / 0.28);
      }
    } else {
      sPalette = scoreLegacyDominantHueFallback(
        seed.dominantHue,
        cand.dominantHue,
        mode,
        paletteToneVariant,
      );
    }
  }

  let sSemantic: number | null = null;
  const semanticWeight = weights.semantic ?? 0;
  if (
    semanticWeight > 0 &&
    seed.semanticVec !== null &&
    seed.semanticDim > 0 &&
    cand.hasSemantic &&
    cand.semanticVec &&
    cand.semanticDim === seed.semanticDim
  ) {
    sSemantic = computeSemanticCosineAt(
      seed.semanticVec,
      cand.semanticVec,
      cand.semanticOffset ?? 0,
      seed.semanticDim,
    );
  }

  let sAspect: number | null = null;
  if (weights.aspect > 0 && seed.width > 0 && seed.height > 0 && cand.width > 0 && cand.height > 0) {
    const rSeed = seed.width / seed.height;
    const rCand = cand.width / cand.height;
    const logRatioDiff = Math.abs(Math.log(rSeed / rCand));
    sAspect = Math.exp(-logRatioDiff / 0.65);
  }

  let coreActiveWeight = 0;
  let coreWeightedSum = 0;
  let coreVisualWeight = 0;

  if (weights.struct > 0 && sStruct !== null) {
    coreActiveWeight += weights.struct;
    coreWeightedSum += weights.struct * sStruct;
    coreVisualWeight += weights.struct;
  }
  if (weights.globalEdge > 0 && sGlobalEdge !== null) {
    coreActiveWeight += weights.globalEdge;
    coreWeightedSum += weights.globalEdge * sGlobalEdge;
    coreVisualWeight += weights.globalEdge;
  }
  if (weights.cldL > 0 && sCldL !== null) {
    coreActiveWeight += weights.cldL;
    coreWeightedSum += weights.cldL * sCldL;
    coreVisualWeight += weights.cldL;
  }
  if (weights.cldAb > 0 && sCldAb !== null) {
    coreActiveWeight += weights.cldAb;
    coreWeightedSum += weights.cldAb * sCldAb;
    coreVisualWeight += weights.cldAb;
  }
  if (weights.palette > 0 && sPalette !== null) {
    coreActiveWeight += weights.palette;
    coreWeightedSum += weights.palette * sPalette;
    coreVisualWeight += weights.palette;
  }
  if (semanticWeight > 0 && sSemantic !== null) {
    coreActiveWeight += semanticWeight;
    coreWeightedSum += semanticWeight * sSemantic;
    coreVisualWeight += semanticWeight;
  }
  if (weights.aspect > 0 && sAspect !== null) {
    coreActiveWeight += weights.aspect;
    coreWeightedSum += weights.aspect * sAspect;
  }

  // Do not score candidates that have zero core visual features (aspect/tag alone is not visual match)
  const hasVisualEvidence =
    (sStruct !== null && sStruct > 0.01) ||
    (sGlobalEdge !== null && sGlobalEdge > 0.01) ||
    (sCldL !== null && sCldL > 0.01) ||
    (sCldAb !== null && sCldAb > 0.01) ||
    (sPalette !== null && sPalette > 0.01) ||
    (sSemantic !== null && sSemantic > 0.01);
  if (coreVisualWeight <= 1e-6 || coreActiveWeight <= 1e-6 || !hasVisualEvidence) {
    return null;
  }

  const tagWeight = weights.tag > 0 ? weights.tag : 0;
  const floorThreshold = options?.useSoftFloor ? weights.softFloor : weights.minThreshold;
  const maxPossibleWithPerfectTags = (coreWeightedSum + tagWeight) / (coreActiveWeight + tagWeight);
  if (maxPossibleWithPerfectTags < floorThreshold) {
    return null;
  }

  let reason: SimilarMatchReason = 'balanced';
  if (mode === 'lighting') {
    reason = 'lighting';
  } else if (mode === 'palette') {
    reason = paletteToneVariant === 'complementary' ? 'complementary' : 'palette';
  } else if (mode === 'composition') {
    reason = 'structure';
  } else {
    const semanticContribution = (sSemantic ?? 0) * semanticWeight;
    const paletteContribution = (sPalette ?? 0) * weights.palette + (sCldAb ?? 0) * weights.cldAb;
    const structContribution =
      (sStruct ?? 0) * weights.struct +
      (sGlobalEdge ?? 0) * weights.globalEdge +
      (sCldL ?? 0) * weights.cldL;
    if (
      semanticContribution > Math.max(paletteContribution, structContribution) * 1.15 &&
      (sSemantic ?? 0) >= 0.55
    ) {
      reason = 'semantic';
    } else if (structContribution > paletteContribution * 1.25 && (sStruct ?? 0) >= 0.52) {
      reason = 'structure';
    } else if (paletteContribution > structContribution * 1.25 && (sPalette ?? 0) >= 0.55) {
      reason = 'palette';
    }
  }

  return {
    coreWeightedSum,
    coreActiveWeight,
    sStruct,
    sGlobalEdge,
    sCldL,
    sCldAb,
    sPalette,
    sSemantic,
    reason,
    flipped,
  };
}

export function finalizeTagRerankedScore(
  parts: VisualCoreScoreParts,
  mode: VisualSimilarityMode,
  tagJaccard = 0,
  options?: { useSoftFloor?: boolean },
): VisualScoreResult | null {
  const weights = getVisualSimilarityModeSpec(mode).weights;
  const tagWeight = weights.tag > 0 ? weights.tag : 0;
  const clampedTag = tagWeight > 0 ? Math.max(0, Math.min(1, tagJaccard)) : 0;
  const finalScore = (parts.coreWeightedSum + tagWeight * clampedTag) / (parts.coreActiveWeight + tagWeight);
  const floorThreshold = options?.useSoftFloor ? weights.softFloor : weights.minThreshold;
  if (finalScore < floorThreshold) {
    return null;
  }
  return {
    score: finalScore,
    reason: parts.reason,
    flipped: parts.flipped,
    tier: finalScore >= weights.minThreshold ? 'primary' : 'soft',
  };
}

/**
 * Computes unified perceptual similarity score between a prepared seed and candidate.
 * Enforces joint orientation maximization `max(normalSpatial, flippedSpatial)` and
 * graceful fallback to legacy dHash/dominantHue when V82 features are not yet backfilled.
 */
export function scoreVisualCandidate(
  seed: SeedVisualScoringContext,
  cand: DecodedSpatialCandidate,
  mode: VisualSimilarityMode,
  tagJaccard = 0,
  paletteToneVariant: PaletteToneVariant = 'similar',
  candDHashWords?: [number, number] | null,
  options?: { useSoftFloor?: boolean },
): VisualScoreResult | null {
  const resolvedDHash = candDHashWords ?? parseHex64ToWords(cand.visualHash);
  const candCount = cand.paletteVec ? decodePaletteVecInto(cand.paletteVec, candPaletteScratch) : 0;
  const candSemantic = cand.semanticVec && cand.semanticVec.length > 0 ? cand.semanticVec : null;

  directCandidateView.width = cand.width;
  directCandidateView.height = cand.height;
  directCandidateView.dominantHue = cand.dominantHue;
  directCandidateView.hasDHash = resolvedDHash !== null;
  directCandidateView.dHashHi = resolvedDHash ? resolvedDHash[0] : 0;
  directCandidateView.dHashLo = resolvedDHash ? resolvedDHash[1] : 0;
  directCandidateView.hasPHash = cand.hasPHash;
  directCandidateView.pHashHi = cand.pHashHi;
  directCandidateView.pHashLo = cand.pHashLo;
  directCandidateView.hasCldL = cand.cldL !== null;
  directCandidateView.cldL = cand.cldL;
  directCandidateView.cldLOffset = 0;
  directCandidateView.hasCldAb = cand.cldAb !== null;
  directCandidateView.cldAb = cand.cldAb;
  directCandidateView.cldAbOffset = 0;
  directCandidateView.hasMiniEhd = cand.miniEhd !== null;
  directCandidateView.miniEhd = cand.miniEhd;
  directCandidateView.miniEhdOffset = 0;
  directCandidateView.hasPalette = candCount > 0;
  directCandidateView.paletteCount = candCount;
  directCandidateView.hasSemantic = candSemantic !== null;
  directCandidateView.semanticVec = candSemantic;
  directCandidateView.semanticOffset = 0;
  directCandidateView.semanticDim = candSemantic ? candSemantic.length : 0;

  const core = scoreVisualDescriptorsCore(seed, directCandidateView, mode, paletteToneVariant, options);
  if (!core) {
    return null;
  }
  return finalizeTagRerankedScore(core, mode, tagJaccard, options);
}
