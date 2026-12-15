import { resolveHueBandById, type ImageColorHueBucket } from './colorSpectrum';

export interface OklabColor {
  l: number;
  a: number;
  b: number;
}

export interface OklchColor {
  l: number;
  c: number;
  h: number;
}

export interface OkhslColor {
  h: number;
  s: number;
  l: number;
}

export interface QuantizedPaletteSwatch {
  hex: string;
  l: number;
  a: number;
  b: number;
  c: number;
  s: number;
  okHue: number;
  hsvHue: number;
  hueBucket: ImageColorHueBucket;
  weight: number;
}

export interface ExtractedColorProfile {
  dominantHex: string;
  dominantHue: number;
  dominantL: number;
  dominantS: number;
  dominantOkHue: number;
  palette: QuantizedPaletteSwatch[];
  paletteVec: string;
}

export const PALETTE_AB_MAX = 0.35;
export const PALETTE_ZERO_POINT = 128;
export const PALETTE_SLOT_COUNT = 5;
export const PALETTE_VEC_HEX_LENGTH = PALETTE_SLOT_COUNT * 8; // 20 bytes = 40 hex chars

const MONOCHROME_CHROMA_THRESHOLD = 0.032;
const MONOCHROME_MIN_LIGHTNESS = 0.08;
const MONOCHROME_MAX_LIGHTNESS = 0.96;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function clampByte(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value);
  return rounded < 0 ? 0 : rounded > 255 ? 255 : rounded;
}

function toHex2(byte: number): string {
  return clampByte(byte).toString(16).padStart(2, '0').toUpperCase();
}

export function rgbToHex(r: number, g: number, b: number): string {
  return `#${toHex2(r)}${toHex2(g)}${toHex2(b)}`;
}

export function srgbChannelToLinear(channel8: number): number {
  const c = Math.max(0, Math.min(255, channel8)) / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function linearChannelToSrgb(linear: number): number {
  const c = clamp01(linear);
  const srgb = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return clampByte(srgb * 255);
}

export function srgbToOklab(r: number, g: number, b: number): OklabColor {
  const lr = srgbChannelToLinear(r);
  const lg = srgbChannelToLinear(g);
  const lb = srgbChannelToLinear(b);

  const l = 0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb;
  const m = 0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb;
  const s = 0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb;

  const l_ = Math.cbrt(l);
  const m_ = Math.cbrt(m);
  const s_ = Math.cbrt(s);

  return {
    l: 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
    a: 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
    b: 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_,
  };
}

export function oklabToLinearSrgb(L: number, a: number, b: number): [number, number, number] {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  return [
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
}

export function oklabToSrgb(L: number, a: number, b: number): [number, number, number] {
  const [lr, lg, lb] = oklabToLinearSrgb(L, a, b);
  return [
    linearChannelToSrgb(lr),
    linearChannelToSrgb(lg),
    linearChannelToSrgb(lb),
  ];
}

export function normalizeHueDeg(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  const wrapped = ((deg % 360) + 360) % 360;
  return wrapped >= 359.999 ? 0 : wrapped;
}

export function oklabToOklch(L: number, a: number, b: number): OklchColor {
  const c = Math.hypot(a, b);
  const h = c < 1e-6 ? 0 : normalizeHueDeg((Math.atan2(b, a) * 180) / Math.PI);
  return { l: clamp01(L), c, h };
}

export function deltaEOklab(c1: OklabColor, c2: OklabColor): number {
  const dl = c1.l - c2.l;
  const da = c1.a - c2.a;
  const db = c1.b - c2.b;
  return Math.sqrt(dl * dl + da * da + db * db);
}

/**
 * Finds maximum saturation S = C / L on the sRGB gamut boundary for normalized hue direction (a_, b_),
 * following Björn Ottosson's OKLab color picker derivation.
 */
function computeMaxSaturation(a_: number, b_: number): number {
  let k0: number;
  let k1: number;
  let k2: number;
  let k3: number;
  let k4: number;
  let wl: number;
  let wm: number;
  let ws: number;

  if (-1.88170328 * a_ - 0.80936493 * b_ > 1) {
    // Red component hits 0 first
    k0 = +1.19086277; k1 = +1.76576728; k2 = +0.59662641; k3 = +0.75515197; k4 = +0.56771245;
    wl = +4.0767416621; wm = -3.3077115913; ws = +0.2309699292;
  } else if (1.81444104 * a_ - 1.19445276 * b_ > 1) {
    // Green component hits 0 first
    k0 = +0.73956515; k1 = -0.45954404; k2 = +0.08285427; k3 = +0.12541070; k4 = +0.14503204;
    wl = -1.2684380046; wm = +2.6097574011; ws = -0.3413193965;
  } else {
    // Blue component hits 0 first
    k0 = +1.35733652; k1 = -0.00915799; k2 = -1.15130210; k3 = -0.50559606; k4 = +0.00692167;
    wl = -0.0041960863; wm = -0.7034186147; ws = +1.7076147010;
  }

  let S = k0 + k1 * a_ + k2 * b_ + k3 * a_ * a_ + k4 * a_ * b_;
  const kL = +0.3963377774 * a_ + 0.2158037573 * b_;
  const kM = -0.1055613458 * a_ - 0.0638541728 * b_;
  const kS = -0.0894841775 * a_ - 1.2914855480 * b_;

  // One Halley step refines S to machine precision
  const l_ = 1 + S * kL;
  const m_ = 1 + S * kM;
  const s_ = 1 + S * kS;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const lDs = 3 * kL * l_ * l_;
  const mDs = 3 * kM * m_ * m_;
  const sDs = 3 * kS * s_ * s_;

  const lDs2 = 6 * kL * kL * l_;
  const mDs2 = 6 * kM * kM * m_;
  const sDs2 = 6 * kS * kS * s_;

  const f = wl * l + wm * m + ws * s;
  const f1 = wl * lDs + wm * mDs + ws * sDs;
  const f2 = wl * lDs2 + wm * mDs2 + ws * sDs2;

  const denom = f1 * f1 - 0.5 * f * f2;
  if (Math.abs(denom) > 1e-12) {
    S -= (f * f1) / denom;
  }
  return Math.max(1e-4, S);
}

function findGamutCusp(a_: number, b_: number): { l: number; c: number } {
  const sCusp = computeMaxSaturation(a_, b_);
  const [lr, lg, lb] = oklabToLinearSrgb(1, sCusp * a_, sCusp * b_);
  const maxRgb = Math.max(lr, lg, lb, 1e-9);
  const lCusp = Math.cbrt(1 / maxRgb);
  return {
    l: lCusp,
    c: lCusp * sCusp,
  };
}

/**
 * Computes maximum displayable sRGB chroma C_max(L, a_, b_) at lightness L along unit hue (a_, b_).
 */
export function computeMaxChromaInSrgb(L: number, a_: number, b_: number): number {
  if (L <= 0 || L >= 1) return 0;
  const cusp = findGamutCusp(a_, b_);
  if (L <= cusp.l) {
    return cusp.l > 1e-6 ? (cusp.c * L) / cusp.l : 0;
  }

  let t = (1 - L) / Math.max(1e-6, 1 - cusp.l);
  const cGuess = cusp.c * t;
  const kL = +0.3963377774 * a_ + 0.2158037573 * b_;
  const kM = -0.1055613458 * a_ - 0.0638541728 * b_;
  const kS = -0.0894841775 * a_ - 1.2914855480 * b_;

  // Refine intersection with upper cube boundary max(r, g, b) = 1 via 1 Halley step
  let c = cGuess;
  for (let step = 0; step < 2; step += 1) {
    const l_ = L + c * kL;
    const m_ = L + c * kM;
    const s_ = L + c * kS;

    const l = l_ * l_ * l_;
    const m = m_ * m_ * m_;
    const s = s_ * s_ * s_;

    const lDc = 3 * kL * l_ * l_;
    const mDc = 3 * kM * m_ * m_;
    const sDc = 3 * kS * s_ * s_;

    const lDc2 = 6 * kL * kL * l_;
    const mDc2 = 6 * kM * kM * m_;
    const sDc2 = 6 * kS * kS * s_;

    const r = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s - 1;
    const r1 = +4.0767416621 * lDc - 3.3077115913 * mDc + 0.2309699292 * sDc;
    const r2 = +4.0767416621 * lDc2 - 3.3077115913 * mDc2 + 0.2309699292 * sDc2;

    const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s - 1;
    const g1 = -1.2684380046 * lDc + 2.6097574011 * mDc - 0.3413193965 * sDc;
    const g2 = -1.2684380046 * lDc2 + 2.6097574011 * mDc2 - 0.3413193965 * sDc2;

    const bVal = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s - 1;
    const b1 = -0.0041960863 * lDc - 0.7034186147 * mDc + 1.7076147010 * sDc;
    const b2 = -0.0041960863 * lDc2 - 0.7034186147 * mDc2 + 1.7076147010 * sDc2;

    // Select the boundary with smallest positive step
    let bestDelta = 0;
    let bestT = Number.POSITIVE_INFINITY;
    const candidates: Array<[number, number, number]> = [
      [r, r1, r2],
      [g, g1, g2],
      [bVal, b1, b2],
    ];
    for (const [f, f1, f2] of candidates) {
      if (f1 <= 1e-9) continue;
      const denom = f1 * f1 - 0.5 * f * f2;
      if (Math.abs(denom) <= 1e-12) continue;
      const delta = -(f * f1) / denom;
      const nextC = c + delta;
      if (nextC > 0 && nextC < bestT) {
        bestT = nextC;
        bestDelta = delta;
      }
    }
    if (!Number.isFinite(bestT)) break;
    c = Math.max(0, c + bestDelta);
  }
  return Math.max(0, c);
}

/**
 * Computes gamut-normalized OKHSL relative saturation S in [0, 1] for an OKLab color.
 */
export function oklabToRelativeSaturation(L: number, a: number, b: number): number {
  const c = Math.hypot(a, b);
  if (c < 1e-6 || L <= 0.001 || L >= 0.999) {
    return 0;
  }
  const cMax = computeMaxChromaInSrgb(L, a / c, b / c);
  if (cMax <= 1e-6) {
    return 0;
  }
  return clamp01(c / cMax);
}

export function rgbToHsvHue(r: number, g: number, b: number): { hue: number; s: number; v: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;

  let h = 0;
  if (delta > 1e-6) {
    if (max === rn) {
      h = 60 * (((gn - bn) / delta) % 6);
    } else if (max === gn) {
      h = 60 * ((bn - rn) / delta + 2);
    } else {
      h = 60 * ((rn - gn) / delta + 4);
    }
    if (h < 0) h += 360;
  }
  const s = max <= 1e-6 ? 0 : delta / max;
  return { hue: normalizeHueDeg(h), s, v: max };
}

export function resolveHueBucketFromColor(
  hsvHue: number,
  oklabL: number,
  oklabC: number,
): ImageColorHueBucket {
  if (
    oklabC < MONOCHROME_CHROMA_THRESHOLD ||
    oklabL < MONOCHROME_MIN_LIGHTNESS ||
    oklabL > MONOCHROME_MAX_LIGHTNESS
  ) {
    return 'monochrome';
  }
  const h = Math.round(normalizeHueDeg(hsvHue)) % 360;
  if (h >= 330 || h < 22) return 'red';
  if (h < 48) return 'orange';
  if (h < 75) return 'yellow';
  if (h < 168) return 'green';
  if (h < 252) return 'blue';
  return 'purple';
}

export function isMonochromeOklab(oklabL: number, oklabC: number): boolean {
  return (
    oklabC < MONOCHROME_CHROMA_THRESHOLD ||
    oklabL < MONOCHROME_MIN_LIGHTNESS ||
    oklabL > MONOCHROME_MAX_LIGHTNESS
  );
}

/**
 * Symmetric zero-point-128 quantization for OKLab a, b in [-0.35, +0.35].
 * Pure neutral gray (a = 0, b = 0) encodes strictly as 128 and decodes back to 0.
 */
export function quantizeOklabAb(value: number): number {
  const scaled = Math.round((value / PALETTE_AB_MAX) * 127) + PALETTE_ZERO_POINT;
  return scaled < 1 ? 1 : scaled > 255 ? 255 : scaled;
}

export function dequantizeOklabAb(byteValue: number): number {
  if (byteValue <= 0) return 0;
  return ((byteValue - PALETTE_ZERO_POINT) / 127) * PALETTE_AB_MAX;
}

/**
 * Encodes up to 5 palette swatches into a fixed 40-char hex vector (20 bytes)
 * with exact zero-point 128 on (a, b) and largest-remainder weight conservation (sum === 255).
 */
export function encodePaletteVec(swatches: ReadonlyArray<Pick<QuantizedPaletteSwatch, 'l' | 'a' | 'b' | 'weight'>>): string {
  const count = Math.min(PALETTE_SLOT_COUNT, swatches.length);
  if (count === 0) {
    return '0'.repeat(PALETTE_VEC_HEX_LENGTH);
  }

  const rawWeights = new Float64Array(count);
  let totalWeight = 0;
  for (let i = 0; i < count; i += 1) {
    const w = Math.max(0, swatches[i].weight);
    rawWeights[i] = w;
    totalWeight += w;
  }
  if (totalWeight <= 1e-9) {
    return '0'.repeat(PALETTE_VEC_HEX_LENGTH);
  }

  // Largest-remainder quantization ensuring sum(qWeights) === 255 across active slots
  const qWeights = new Int32Array(count);
  const remainders = new Array<{ idx: number; rem: number }>(count);
  let assigned = 0;
  for (let i = 0; i < count; i += 1) {
    const exact = (rawWeights[i] / totalWeight) * 255;
    const base = Math.max(1, Math.floor(exact));
    qWeights[i] = base;
    assigned += base;
    remainders[i] = { idx: i, rem: exact - Math.floor(exact) };
  }

  if (assigned < 255) {
    remainders.sort((x, y) => y.rem - x.rem || x.idx - y.idx);
    let idx = 0;
    while (assigned < 255) {
      qWeights[remainders[idx % count].idx] += 1;
      assigned += 1;
      idx += 1;
    }
  } else if (assigned > 255) {
    remainders.sort((x, y) => x.rem - y.rem || x.idx - y.idx);
    let idx = 0;
    while (assigned > 255 && idx < count * 4) {
      const targetIdx = remainders[idx % count].idx;
      if (qWeights[targetIdx] > 1) {
        qWeights[targetIdx] -= 1;
        assigned -= 1;
      }
      idx += 1;
    }
  }

  let out = '';
  for (let i = 0; i < PALETTE_SLOT_COUNT; i += 1) {
    if (i < count) {
      const s = swatches[i];
      const qL = clampByte(s.l * 255);
      const qA = quantizeOklabAb(s.a);
      const qB = quantizeOklabAb(s.b);
      const qW = clampByte(qWeights[i]);
      out += `${toHex2(qL)}${toHex2(qA)}${toHex2(qB)}${toHex2(qW)}`;
    } else {
      out += '00000000';
    }
  }
  return out;
}

/**
 * Decodes a 40-char hex paletteVec into a pre-allocated Float32Array (size >= 20, stride 4: L, a, b, w).
 * Returns active swatch count and normalizes weights to sum === 1.0.
 */
export function decodePaletteVecInto(paletteVec: string | null | undefined, out: Float32Array): number {
  if (!paletteVec || paletteVec.length < PALETTE_VEC_HEX_LENGTH) {
    return 0;
  }

  let count = 0;
  let weightSum = 0;
  for (let i = 0; i < PALETTE_SLOT_COUNT; i += 1) {
    const offset = i * 8;
    const qW = Number.parseInt(paletteVec.slice(offset + 6, offset + 8), 16);
    if (!Number.isFinite(qW) || qW <= 0) {
      continue;
    }
    const qL = Number.parseInt(paletteVec.slice(offset, offset + 2), 16);
    const qA = Number.parseInt(paletteVec.slice(offset + 2, offset + 4), 16);
    const qB = Number.parseInt(paletteVec.slice(offset + 4, offset + 6), 16);
    const base = count * 4;
    out[base] = qL / 255;
    out[base + 1] = dequantizeOklabAb(qA);
    out[base + 2] = dequantizeOklabAb(qB);
    out[base + 3] = qW;
    weightSum += qW;
    count += 1;
  }

  if (count === 0 || weightSum <= 0) {
    return 0;
  }
  for (let i = 0; i < count; i += 1) {
    out[i * 4 + 3] /= weightSum;
  }
  return count;
}

/**
 * Rotates a quantized paletteVec by 180° in OKLab (negating a, b around exact zero-point 128).
 */
export function rotatePaletteVecComplementary(paletteVec: string): string {
  if (!paletteVec || paletteVec.length < PALETTE_VEC_HEX_LENGTH) {
    return paletteVec;
  }
  let out = '';
  for (let i = 0; i < PALETTE_SLOT_COUNT; i += 1) {
    const offset = i * 8;
    const qW = Number.parseInt(paletteVec.slice(offset + 6, offset + 8), 16);
    if (!Number.isFinite(qW) || qW <= 0) {
      out += '00000000';
      continue;
    }
    const qL = Number.parseInt(paletteVec.slice(offset, offset + 2), 16);
    const qA = Number.parseInt(paletteVec.slice(offset + 2, offset + 4), 16);
    const qB = Number.parseInt(paletteVec.slice(offset + 4, offset + 6), 16);
    const rotA = Math.max(1, Math.min(255, 256 - qA));
    const rotB = Math.max(1, Math.min(255, 256 - qB));
    out += `${toHex2(qL)}${toHex2(rotA)}${toHex2(rotB)}${toHex2(qW)}`;
  }
  return out;
}

// Reusable scratch buffers for zero-allocation 5x5 EMD computation in hot loops
const emdEdges = new Array<{ dist: number; key: number }>(25);
for (let i = 0; i < 25; i += 1) {
  emdEdges[i] = { dist: 0, key: i };
}
const emdRemA = new Float64Array(PALETTE_SLOT_COUNT);
const emdRemB = new Float64Array(PALETTE_SLOT_COUNT);
const covWeightsA = new Float64Array(PALETTE_SLOT_COUNT);
const covWeightsB = new Float64Array(PALETTE_SLOT_COUNT);

function computePaletteWeightedEmdFromBuffers(
  bufA: Float32Array,
  countA: number,
  bufB: Float32Array,
  countB: number,
  lScale: number,
): number {
  if (countA <= 0 || countB <= 0) {
    return 1;
  }

  let sumA = 0;
  for (let i = 0; i < countA; i += 1) {
    const w = Math.max(0, bufA[i * 4 + 3]);
    emdRemA[i] = w;
    sumA += w;
  }
  let sumB = 0;
  for (let j = 0; j < countB; j += 1) {
    const w = Math.max(0, bufB[j * 4 + 3]);
    emdRemB[j] = w;
    sumB += w;
  }
  if (sumA <= 1e-9 || sumB <= 1e-9) {
    return 1;
  }
  for (let i = 0; i < countA; i += 1) emdRemA[i] /= sumA;
  for (let j = 0; j < countB; j += 1) emdRemB[j] /= sumB;

  const edgeCount = countA * countB;
  let eIdx = 0;
  for (let i = 0; i < countA; i += 1) {
    const baseA = i * 4;
    const lA = bufA[baseA];
    const aA = bufA[baseA + 1];
    const bA = bufA[baseA + 2];
    for (let j = 0; j < countB; j += 1) {
      const baseB = j * 4;
      const dl = (lA - bufB[baseB]) * lScale;
      const da = aA - bufB[baseB + 1];
      const db = bA - bufB[baseB + 2];
      emdEdges[eIdx].dist = Math.sqrt(dl * dl + da * da + db * db);
      emdEdges[eIdx].key = i * 5 + j;
      eIdx += 1;
    }
  }

  // Insertion sort on <= 25 edges: zero allocation & deterministic tie-breaking on key
  for (let i = 1; i < edgeCount; i += 1) {
    const curDist = emdEdges[i].dist;
    const curKey = emdEdges[i].key;
    let j = i - 1;
    while (
      j >= 0 &&
      (emdEdges[j].dist > curDist || (emdEdges[j].dist === curDist && emdEdges[j].key > curKey))
    ) {
      emdEdges[j + 1].dist = emdEdges[j].dist;
      emdEdges[j + 1].key = emdEdges[j].key;
      j -= 1;
    }
    emdEdges[j + 1].dist = curDist;
    emdEdges[j + 1].key = curKey;
  }

  let totalCost = 0;
  let moved = 0;
  for (let e = 0; e < edgeCount; e += 1) {
    const edge = emdEdges[e];
    const i = Math.floor(edge.key / 5);
    const j = edge.key % 5;
    const ra = emdRemA[i];
    const rb = emdRemB[j];
    if (ra <= 1e-9 || rb <= 1e-9) {
      continue;
    }
    const flow = ra < rb ? ra : rb;
    totalCost += flow * edge.dist;
    emdRemA[i] = ra - flow;
    emdRemB[j] = rb - flow;
    moved += flow;
    if (moved >= 0.999999) {
      break;
    }
  }
  return totalCost;
}

/**
 * Deterministic 5x5 Optimal Transport / Earth Mover's Distance between two decoded palettes.
 * Both `bufA` and `bufB` store `[L, a, b, w]` strides of length 4; weights are re-normalized defensively.
 */
export function computePaletteEmdFromBuffers(
  bufA: Float32Array,
  countA: number,
  bufB: Float32Array,
  countB: number,
): number {
  return computePaletteWeightedEmdFromBuffers(bufA, countA, bufB, countB, 1.0);
}

/**
 * Hue/chroma-biased OKLab 5x5 EMD that scales lightness delta by `lScale` (default 0.58)
 * so same-palette artworks photographed or lit at different exposures remain close in similarity search.
 */
export function computePalettePerceptualEmdFromBuffers(
  bufA: Float32Array,
  countA: number,
  bufB: Float32Array,
  countB: number,
  lScale = 0.58,
): number {
  return computePaletteWeightedEmdFromBuffers(bufA, countA, bufB, countB, lScale);
}

/**
 * Zero-allocation symmetrical weighted-set coverage distance (Chamfer) across significant palette swatches.
 * Tolerates area-ratio swaps between wide shots (70/30) and close-up crops (30/70) that share the same palette.
 */
export function computePaletteCoverageDistanceFromBuffers(
  bufA: Float32Array,
  countA: number,
  bufB: Float32Array,
  countB: number,
  lScale = 0.58,
  minWeight = 0.08,
): number {
  if (countA <= 0 || countB <= 0) {
    return 1;
  }

  let sumA = 0;
  for (let i = 0; i < countA; i += 1) {
    const w = Math.max(0, bufA[i * 4 + 3]);
    covWeightsA[i] = w;
    sumA += w;
  }
  let sumB = 0;
  for (let j = 0; j < countB; j += 1) {
    const w = Math.max(0, bufB[j * 4 + 3]);
    covWeightsB[j] = w;
    sumB += w;
  }
  if (sumA <= 1e-9 || sumB <= 1e-9) {
    return 1;
  }
  for (let i = 0; i < countA; i += 1) covWeightsA[i] /= sumA;
  for (let j = 0; j < countB; j += 1) covWeightsB[j] /= sumB;

  const targetFloor = minWeight * 0.5;
  const directionalMean = (
    srcBuf: Float32Array,
    srcWeights: Float64Array,
    srcCount: number,
    dstBuf: Float32Array,
    dstWeights: Float64Array,
    dstCount: number,
    useWeightGate: boolean,
  ): number => {
    let weightedDist = 0;
    let totalW = 0;
    for (let i = 0; i < srcCount; i += 1) {
      const wSrc = srcWeights[i];
      if (useWeightGate && wSrc < minWeight) continue;
      const baseSrc = i * 4;
      const lS = srcBuf[baseSrc];
      const aS = srcBuf[baseSrc + 1];
      const bS = srcBuf[baseSrc + 2];
      // Boost chromatic swatches over neutral white/gray background so colored subject swatches
      // drive set coverage (still reduces gracefully to uniform weighting on B&W-to-B&W images).
      const chromaS = Math.hypot(aS, bS);
      const effectiveW = wSrc * (0.30 + 7.5 * chromaS);
      let best = Number.POSITIVE_INFINITY;
      for (let j = 0; j < dstCount; j += 1) {
        if (useWeightGate && dstWeights[j] < targetFloor) continue;
        const baseDst = j * 4;
        const dl = (lS - dstBuf[baseDst]) * lScale;
        const da = aS - dstBuf[baseDst + 1];
        const db = bS - dstBuf[baseDst + 2];
        const d = Math.sqrt(dl * dl + da * da + db * db);
        if (d < best) {
          best = d;
        }
      }
      if (Number.isFinite(best)) {
        weightedDist += effectiveW * best;
        totalW += effectiveW;
      }
    }
    return totalW > 1e-9 ? weightedDist / totalW : Number.POSITIVE_INFINITY;
  };

  let distAtoB = directionalMean(bufA, covWeightsA, countA, bufB, covWeightsB, countB, true);
  if (!Number.isFinite(distAtoB)) {
    distAtoB = directionalMean(bufA, covWeightsA, countA, bufB, covWeightsB, countB, false);
  }
  let distBtoA = directionalMean(bufB, covWeightsB, countB, bufA, covWeightsA, countA, true);
  if (!Number.isFinite(distBtoA)) {
    distBtoA = directionalMean(bufB, covWeightsB, countB, bufA, covWeightsA, countA, false);
  }
  if (!Number.isFinite(distAtoB) || !Number.isFinite(distBtoA)) {
    return 1;
  }
  return 0.5 * (distAtoB + distBtoA);
}

const RECIPE_MIN_CANDIDATE_WEIGHT = 0.08;
const WEIGHTED_RECIPE_MIN_CANDIDATE_WEIGHT = 0.06;
const WEIGHTED_RECIPE_MAX_DELTA_E = 0.16;
const WEIGHTED_RECIPE_RATIO_PENALTY = 0.34;

export interface OklabWeightedTarget extends OklabColor {
  /** Target area proportion in (0, 1]; optional for backwards compatibility. */
  weight?: number;
}

export interface WeightedRecipeEvaluation {
  matchedTargets: number;
  totalTargets: number;
  matchedWeightSum: number;
  /** Lower is better (combines OKLab color distance + area proportion gap). */
  score: number;
  isFullMatch: boolean;
}

/**
 * Weighted multi-color recipe scorer with soft-fallback support for 2-3 slab recipes.
 * - Full match (Tier 1): every target matches a candidate swatch within `maxDeltaE`,
 *   scored by weighted OKLab distance + area proportion deviation (`weightPenaltyFactor`).
 * - Partial match (Tier 2): when some targets miss, retains high-weight partial hits
 *   so 3-color recipes gracefully degrade instead of returning a cold 0-result screen.
 */
export function evaluateWeightedRecipeMatch(
  targets: ReadonlyArray<OklabWeightedTarget>,
  candidateBuf: Float32Array,
  candidateCount: number,
  options?: {
    maxDeltaE?: number;
    minCandidateWeight?: number;
    weightPenaltyFactor?: number;
  },
): WeightedRecipeEvaluation | null {
  if (targets.length === 0 || candidateCount <= 0) {
    return null;
  }
  const maxDeltaE = options?.maxDeltaE ?? WEIGHTED_RECIPE_MAX_DELTA_E;
  const minWeight = options?.minCandidateWeight ?? WEIGHTED_RECIPE_MIN_CANDIDATE_WEIGHT;
  const ratioPenalty = options?.weightPenaltyFactor ?? WEIGHTED_RECIPE_RATIO_PENALTY;

  const rawWeights = targets.map((t) =>
    typeof t.weight === 'number' && Number.isFinite(t.weight) && t.weight > 0
      ? t.weight
      : 1 / targets.length,
  );
  const weightSum = rawWeights.reduce((acc, w) => acc + w, 0) || 1;
  const normWeights = rawWeights.map((w) => w / weightSum);

  let matchedTargets = 0;
  let matchedWeightSum = 0;
  let weightedScoreSum = 0;

  for (let t = 0; t < targets.length; t += 1) {
    const target = targets[t];
    const targetW = normWeights[t];
    let bestDist = Number.POSITIVE_INFINITY;
    let bestCombined = Number.POSITIVE_INFINITY;

    for (let j = 0; j < candidateCount; j += 1) {
      const base = j * 4;
      const candW = candidateBuf[base + 3];
      if (candW < minWeight) {
        continue;
      }
      const dl = target.l - candidateBuf[base];
      const da = target.a - candidateBuf[base + 1];
      const db = target.b - candidateBuf[base + 2];
      const d = Math.sqrt(dl * dl + da * da + db * db);
      const combined = d + ratioPenalty * Math.abs(candW - targetW);
      if (d < bestDist || (Math.abs(d - bestDist) < 0.012 && combined < bestCombined)) {
        bestDist = d;
        bestCombined = combined;
      }
    }

    if (bestDist <= maxDeltaE) {
      matchedTargets += 1;
      matchedWeightSum += targetW;
      weightedScoreSum += targetW * bestCombined;
    }
  }

  if (matchedTargets === 0 || matchedWeightSum <= 0) {
    return null;
  }

  return {
    matchedTargets,
    totalTargets: targets.length,
    matchedWeightSum,
    score: weightedScoreSum / matchedWeightSum,
    isFullMatch: matchedTargets === targets.length,
  };
}

/**
 * Multi-color recipe matching: returns worst-case min-distance across all selected target colors
 * while ignoring candidate noise swatches with weight < 0.08.
 */
export function computeRecipePaletteDistance(
  targets: ReadonlyArray<OklabColor>,
  candidateBuf: Float32Array,
  candidateCount: number,
  minWeight = RECIPE_MIN_CANDIDATE_WEIGHT,
): number {
  if (targets.length === 0 || candidateCount <= 0) {
    return Number.POSITIVE_INFINITY;
  }
  let worstMinDist = 0;
  for (let t = 0; t < targets.length; t += 1) {
    const target = targets[t];
    let best = Number.POSITIVE_INFINITY;
    for (let j = 0; j < candidateCount; j += 1) {
      const base = j * 4;
      if (candidateBuf[base + 3] < minWeight) {
        continue;
      }
      const dl = target.l - candidateBuf[base];
      const da = target.a - candidateBuf[base + 1];
      const db = target.b - candidateBuf[base + 2];
      const d = Math.sqrt(dl * dl + da * da + db * db);
      if (d < best) {
        best = d;
      }
    }
    if (!Number.isFinite(best)) {
      return Number.POSITIVE_INFINITY;
    }
    if (best > worstMinDist) {
      worstMinDist = best;
    }
  }
  return worstMinDist;
}

const HIST_BINS = 8;
const HIST_SIZE = HIST_BINS * HIST_BINS * HIST_BINS;

/**
 * Extracts deterministic OKLab/OKHSL dominant color & 5-color palette from 64x64 sRGB RGBA pixels.
 * Uses border background suppression + center Gaussian + chroma saliency weighting + farthest-point init.
 */
export function extractOklabColorProfileFromRgba(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): ExtractedColorProfile | null {
  const pixelCount = width * height;
  if (pixelCount <= 0 || rgba.length < pixelCount * 4) {
    return null;
  }

  const pxL = new Float32Array(pixelCount);
  const pxA = new Float32Array(pixelCount);
  const pxB = new Float32Array(pixelCount);
  const pxC = new Float32Array(pixelCount);
  const pxValid = new Uint8Array(pixelCount);

  const borderBinCount = new Int32Array(HIST_SIZE);
  const borderBinSumL = new Float64Array(HIST_SIZE);
  const borderBinSumA = new Float64Array(HIST_SIZE);
  const borderBinSumB = new Float64Array(HIST_SIZE);
  let validBorderCount = 0;
  let totalValidCount = 0;

  const binIndexOf = (L: number, a: number, b: number): number => {
    const lIdx = Math.max(0, Math.min(7, Math.floor(L * 8)));
    const aIdx = Math.max(0, Math.min(7, Math.floor(((a + PALETTE_AB_MAX) / (2 * PALETTE_AB_MAX)) * 8)));
    const bIdx = Math.max(0, Math.min(7, Math.floor(((b + PALETTE_AB_MAX) / (2 * PALETTE_AB_MAX)) * 8)));
    return (lIdx << 6) | (aIdx << 3) | bIdx;
  };

  for (let y = 0; y < height; y += 1) {
    const isBorderY = y === 0 || y === height - 1;
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x;
      const off = idx * 4;
      if (rgba[off + 3] < 28) {
        continue;
      }
      const lab = srgbToOklab(rgba[off], rgba[off + 1], rgba[off + 2]);
      const c = Math.hypot(lab.a, lab.b);
      pxL[idx] = lab.l;
      pxA[idx] = lab.a;
      pxB[idx] = lab.b;
      pxC[idx] = c;
      pxValid[idx] = 1;
      totalValidCount += 1;

      if (isBorderY || x === 0 || x === width - 1) {
        const bin = binIndexOf(lab.l, lab.a, lab.b);
        borderBinCount[bin] += 1;
        borderBinSumL[bin] += lab.l;
        borderBinSumA[bin] += lab.a;
        borderBinSumB[bin] += lab.b;
        validBorderCount += 1;
      }
    }
  }

  if (totalValidCount === 0) {
    return null;
  }

  let hasUniformBg = false;
  let bgL = 0;
  let bgA = 0;
  let bgB = 0;
  if (validBorderCount >= 16) {
    let bestBin = -1;
    let bestCount = 0;
    for (let b = 0; b < HIST_SIZE; b += 1) {
      if (borderBinCount[b] > bestCount) {
        bestCount = borderBinCount[b];
        bestBin = b;
      }
    }
    if (bestBin >= 0 && bestCount / validBorderCount >= 0.30) {
      hasUniformBg = true;
      bgL = borderBinSumL[bestBin] / bestCount;
      bgA = borderBinSumA[bestBin] / bestCount;
      bgB = borderBinSumB[bestBin] / bestCount;
    }
  }

  const pxWeight = new Float32Array(pixelCount);
  const histW = new Float64Array(HIST_SIZE);
  const histL = new Float64Array(HIST_SIZE);
  const histA = new Float64Array(HIST_SIZE);
  const histB = new Float64Array(HIST_SIZE);
  let chromaticPixels = 0;

  for (let y = 0; y < height; y += 1) {
    const ny = (y + 0.5) / height - 0.5;
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x;
      if (!pxValid[idx]) continue;

      const L = pxL[idx];
      const a = pxA[idx];
      const b = pxB[idx];
      const c = pxC[idx];

      if (!isMonochromeOklab(L, c)) {
        chromaticPixels += 1;
      }

      let wBorder = 1.0;
      if (hasUniformBg) {
        const dl = L - bgL;
        const da = a - bgA;
        const db = b - bgB;
        if (dl * dl + da * da + db * db < 0.04 * 0.04) {
          wBorder = 0.25;
        }
      }

      const nx = (x + 0.5) / width - 0.5;
      const r2 = nx * nx + ny * ny;
      const wCenter = Math.exp(-r2 / 0.18);
      const wChroma = 1.0 + 2.5 * Math.pow(c, 1.2);
      const w = wBorder * wCenter * wChroma;
      pxWeight[idx] = w;

      const bin = binIndexOf(L, a, b);
      histW[bin] += w;
      histL[bin] += L * w;
      histA[bin] += a * w;
      histB[bin] += b * w;
    }
  }

  // Collect populated histogram bins for deterministic farthest-point initialization
  const bins: Array<{ bin: number; w: number; l: number; a: number; b: number }> = [];
  let bestStartIdx = 0;
  for (let bin = 0; bin < HIST_SIZE; bin += 1) {
    const w = histW[bin];
    if (w <= 0) continue;
    const entry = {
      bin,
      w,
      l: histL[bin] / w,
      a: histA[bin] / w,
      b: histB[bin] / w,
    };
    if (bins.length === 0 || w > bins[bestStartIdx].w) {
      bestStartIdx = bins.length;
    }
    bins.push(entry);
  }

  if (bins.length === 0) {
    return null;
  }

  const targetK = Math.min(PALETTE_SLOT_COUNT, bins.length);
  const centL = new Float64Array(targetK);
  const centA = new Float64Array(targetK);
  const centB = new Float64Array(targetK);

  centL[0] = bins[bestStartIdx].l;
  centA[0] = bins[bestStartIdx].a;
  centB[0] = bins[bestStartIdx].b;

  const minBinDistSq = new Float64Array(bins.length);
  for (let i = 0; i < bins.length; i += 1) {
    const dl = bins[i].l - centL[0];
    const da = bins[i].a - centA[0];
    const db = bins[i].b - centB[0];
    minBinDistSq[i] = dl * dl + da * da + db * db;
  }

  for (let cIdx = 1; cIdx < targetK; cIdx += 1) {
    let pickIdx = 0;
    let pickScore = -1;
    for (let i = 0; i < bins.length; i += 1) {
      const score = bins[i].w * minBinDistSq[i];
      if (score > pickScore) {
        pickScore = score;
        pickIdx = i;
      }
    }
    centL[cIdx] = bins[pickIdx].l;
    centA[cIdx] = bins[pickIdx].a;
    centB[cIdx] = bins[pickIdx].b;

    for (let i = 0; i < bins.length; i += 1) {
      const dl = bins[i].l - centL[cIdx];
      const da = bins[i].a - centA[cIdx];
      const db = bins[i].b - centB[cIdx];
      const d2 = dl * dl + da * da + db * db;
      if (d2 < minBinDistSq[i]) {
        minBinDistSq[i] = d2;
      }
    }
  }

  // Deterministic Lloyd refinement (8 rounds) over 64x64 weighted pixels
  const clusterSumW = new Float64Array(targetK);
  const clusterSumL = new Float64Array(targetK);
  const clusterSumA = new Float64Array(targetK);
  const clusterSumB = new Float64Array(targetK);

  for (let iter = 0; iter < 8; iter += 1) {
    clusterSumW.fill(0);
    clusterSumL.fill(0);
    clusterSumA.fill(0);
    clusterSumB.fill(0);

    for (let idx = 0; idx < pixelCount; idx += 1) {
      if (!pxValid[idx]) continue;
      const pL = pxL[idx];
      const pA = pxA[idx];
      const pB = pxB[idx];
      const w = pxWeight[idx];

      let bestC = 0;
      let bestDist = Number.POSITIVE_INFINITY;
      for (let k = 0; k < targetK; k += 1) {
        const dl = pL - centL[k];
        const da = pA - centA[k];
        const db = pB - centB[k];
        const d2 = dl * dl + da * da + db * db;
        if (d2 < bestDist) {
          bestDist = d2;
          bestC = k;
        }
      }
      clusterSumW[bestC] += w;
      clusterSumL[bestC] += pL * w;
      clusterSumA[bestC] += pA * w;
      clusterSumB[bestC] += pB * w;
    }

    let maxShiftSq = 0;
    for (let k = 0; k < targetK; k += 1) {
      const w = clusterSumW[k];
      if (w <= 0) continue;
      const nextL = clusterSumL[k] / w;
      const nextA = clusterSumA[k] / w;
      const nextB = clusterSumB[k] / w;
      const shiftSq =
        (nextL - centL[k]) ** 2 + (nextA - centA[k]) ** 2 + (nextB - centB[k]) ** 2;
      if (shiftSq > maxShiftSq) {
        maxShiftSq = shiftSq;
      }
      centL[k] = nextL;
      centA[k] = nextA;
      centB[k] = nextB;
    }
    if (maxShiftSq < 1e-7) {
      break;
    }
  }

  // Final assignment + merge close clusters (< 0.045 OKLab distance)
  const rawClusters: Array<{ l: number; a: number; b: number; w: number }> = [];
  for (let k = 0; k < targetK; k += 1) {
    if (clusterSumW[k] > 0) {
      rawClusters.push({
        l: centL[k],
        a: centA[k],
        b: centB[k],
        w: clusterSumW[k],
      });
    }
  }
  rawClusters.sort((x, y) => y.w - x.w);

  const merged: Array<{ l: number; a: number; b: number; w: number }> = [];
  const MERGE_THRESHOLD_SQ = 0.045 * 0.045;
  for (const cand of rawClusters) {
    let absorbed = false;
    for (const target of merged) {
      const dl = cand.l - target.l;
      const da = cand.a - target.a;
      const db = cand.b - target.b;
      if (dl * dl + da * da + db * db < MERGE_THRESHOLD_SQ) {
        const sumW = target.w + cand.w;
        target.l = (target.l * target.w + cand.l * cand.w) / sumW;
        target.a = (target.a * target.w + cand.a * cand.w) / sumW;
        target.b = (target.b * target.w + cand.b * cand.w) / sumW;
        target.w = sumW;
        absorbed = true;
        break;
      }
    }
    if (!absorbed) {
      merged.push({ ...cand });
    }
  }
  merged.sort((x, y) => y.w - x.w);

  const totalClusterW = Math.max(1e-9, merged.reduce((sum, item) => sum + item.w, 0));
  const swatches: QuantizedPaletteSwatch[] = merged.slice(0, PALETTE_SLOT_COUNT).map((item) => {
    const [r, g, b] = oklabToSrgb(item.l, item.a, item.b);
    const hex = rgbToHex(r, g, b);
    const { hue: hsvHue } = rgbToHsvHue(r, g, b);
    const lch = oklabToOklch(item.l, item.a, item.b);
    const s = oklabToRelativeSaturation(item.l, item.a, item.b);
    const mono = isMonochromeOklab(lch.l, lch.c);
    const hueBucket = resolveHueBandById(resolveHueBucketFromColor(hsvHue, lch.l, lch.c))?.id ?? 'monochrome';
    return {
      hex,
      l: Number(lch.l.toFixed(4)),
      a: Number(item.a.toFixed(5)),
      b: Number(item.b.toFixed(5)),
      c: Number(lch.c.toFixed(4)),
      s: Number(s.toFixed(4)),
      okHue: mono ? -1 : Number(lch.h.toFixed(2)),
      hsvHue: mono ? -1 : Math.round(hsvHue) % 360,
      hueBucket,
      weight: Number((item.w / totalClusterW).toFixed(4)),
    };
  });

  if (swatches.length === 0) {
    return null;
  }

  const primary = swatches[0];
  const chromaticRatio = chromaticPixels / Math.max(1, totalValidCount);
  const forceMonochrome = isMonochromeOklab(primary.l, primary.c) && chromaticRatio < 0.04;

  return {
    dominantHex: primary.hex,
    dominantHue: forceMonochrome || primary.hsvHue < 0 ? -1 : primary.hsvHue,
    dominantL: primary.l,
    dominantS: primary.s,
    dominantOkHue: forceMonochrome || primary.okHue < 0 ? -1 : primary.okHue,
    palette: swatches,
    paletteVec: encodePaletteVec(swatches),
  };
}

export interface PaletteSlotDescriptor {
  slot: number;
  hueBucket: ImageColorHueBucket;
  l: number;
  s: number;
  weight: number;
}

/** Builds normalized `image_palettes` rows from extracted or persisted swatches. */
export function buildPaletteSlots(
  palette: ReadonlyArray<Pick<QuantizedPaletteSwatch, 'hueBucket' | 'l' | 's' | 'weight'>>,
): PaletteSlotDescriptor[] {
  const valid = palette
    .filter((item) => item && typeof item.weight === 'number' && Number.isFinite(item.weight) && item.weight > 0)
    .slice(0, PALETTE_SLOT_COUNT);
  const weightSum = valid.reduce((sum, item) => sum + item.weight, 0) || 1;
  return valid.map((item, slot) => ({
    slot,
    hueBucket: item.hueBucket,
    l: clamp01(item.l),
    s: clamp01(item.s),
    weight: Number((item.weight / weightSum).toFixed(4)),
  }));
}

/** Parses serialized `paletteJson` strings back into normalized OKLab swatches without disk I/O. */
export function parsePaletteJsonSwatches(paletteJson: string | null | undefined): QuantizedPaletteSwatch[] {
  if (!paletteJson || typeof paletteJson !== 'string') {
    return [];
  }
  try {
    const parsed = JSON.parse(paletteJson);
    if (!Array.isArray(parsed)) {
      return [];
    }
    const out: QuantizedPaletteSwatch[] = [];
    for (const raw of parsed) {
      if (!raw || typeof raw !== 'object') continue;
      const rawObj = raw as Record<string, unknown>;
      const hex =
        typeof rawObj.hex === 'string' && /^#[0-9A-Fa-f]{6}$/.test(rawObj.hex)
          ? rawObj.hex.toUpperCase()
          : null;
      const weight =
        typeof rawObj.weight === 'number' && Number.isFinite(rawObj.weight) ? rawObj.weight : 0;
      if (!hex || weight <= 0) continue;

      const r = Number.parseInt(hex.slice(1, 3), 16);
      const g = Number.parseInt(hex.slice(3, 5), 16);
      const b = Number.parseInt(hex.slice(5, 7), 16);
      const lab = srgbToOklab(r, g, b);
      const lch = oklabToOklch(lab.l, lab.a, lab.b);
      const { hue: hsvHue } = rgbToHsvHue(r, g, b);
      const s =
        typeof rawObj.s === 'number' && Number.isFinite(rawObj.s)
          ? clamp01(rawObj.s)
          : oklabToRelativeSaturation(lab.l, lab.a, lab.b);
      const mono = isMonochromeOklab(lch.l, lch.c);
      const hueBucket =
        resolveHueBandById(typeof rawObj.hueBucket === 'string' ? rawObj.hueBucket : undefined)?.id ??
        resolveHueBandById(resolveHueBucketFromColor(hsvHue, lch.l, lch.c))?.id ??
        'monochrome';

      out.push({
        hex,
        l:
          typeof rawObj.l === 'number' && Number.isFinite(rawObj.l)
            ? clamp01(rawObj.l)
            : Number(lch.l.toFixed(4)),
        a:
          typeof rawObj.a === 'number' && Number.isFinite(rawObj.a)
            ? rawObj.a
            : Number(lab.a.toFixed(5)),
        b:
          typeof rawObj.b === 'number' && Number.isFinite(rawObj.b)
            ? rawObj.b
            : Number(lab.b.toFixed(5)),
        c:
          typeof rawObj.c === 'number' && Number.isFinite(rawObj.c)
            ? rawObj.c
            : Number(lch.c.toFixed(4)),
        s: Number(s.toFixed(4)),
        okHue:
          typeof rawObj.okHue === 'number' && Number.isFinite(rawObj.okHue)
            ? rawObj.okHue
            : mono
              ? -1
              : Number(lch.h.toFixed(2)),
        hsvHue:
          typeof rawObj.hsvHue === 'number' && Number.isFinite(rawObj.hsvHue)
            ? rawObj.hsvHue
            : typeof rawObj.hue === 'number' && Number.isFinite(rawObj.hue)
              ? rawObj.hue
              : mono
                ? -1
                : Math.round(hsvHue) % 360,
        hueBucket,
        weight: clamp01(weight),
      });
      if (out.length >= PALETTE_SLOT_COUNT) break;
    }
    return out;
  } catch {
    return [];
  }
}
