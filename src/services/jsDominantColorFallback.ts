import * as FileSystem from 'expo-file-system/legacy';
import * as ImageManipulator from 'expo-image-manipulator';
import pako from 'pako';

import type { ImageColorHueBucket } from '../utils/colorSpectrum';
import {
  extractOklabColorProfileFromRgba,
  rgbToHex,
  rgbToHsvHue,
  type QuantizedPaletteSwatch,
} from '../utils/oklabColor';
import {
  computeSaliencyAnchorFromRgba,
  type SaliencyAnchor,
} from '../utils/zineVisualSaliency';
import {
  extractSpatialDescriptorsFromRgba32,
  poolRgba64To32,
} from '../utils/visualSimilarity';

export interface DominantColorResult {
  hex: string;
  hue: number;
}

export interface PaletteSwatch {
  hex: string;
  hue: number; // -1 for monochrome, 0..359 otherwise
  weight: number; // 0..1 normalized weight
  l?: number;
  s?: number;
  hueBucket?: ImageColorHueBucket;
}

export interface VisualFeaturesExtractionResult {
  dominantHex: string;
  dominantHue: number;
  dominantL: number;
  dominantS: number;
  dominantOkHue: number;
  paletteVec: string;
  palette: QuantizedPaletteSwatch[];
  paletteJson: string;
  pHash: string | null;
  pHashFlip: string | null;
  cldL: string | null;
  cldAb: string | null;
  miniEhd: string | null;
}

export type JsVisualFeaturesOutcome =
  | { status: 'ok'; features: VisualFeaturesExtractionResult }
  | { status: 'corrupt' }
  | { status: 'transient_error' };

interface DecodedPngRgba {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const BASE64_LOOKUP = (() => {
  const table = new Int8Array(128).fill(-1);
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  for (let i = 0; i < chars.length; i += 1) {
    table[chars.charCodeAt(i)] = i;
  }
  return table;
})();

export function decodeBase64ToBytes(rawInput: string): Uint8Array {
  if (!rawInput) {
    return new Uint8Array(0);
  }
  let base64 = rawInput;
  if (rawInput.startsWith('data:')) {
    const commaIdx = rawInput.indexOf(',');
    if (commaIdx < 0) {
      return new Uint8Array(0);
    }
    base64 = rawInput.slice(commaIdx + 1);
  }
  if (!base64) {
    return new Uint8Array(0);
  }

  // Count only valid Base64 data sextets prior to the first '=' padding character.
  let dataCount = 0;
  for (let i = 0; i < base64.length; i += 1) {
    const code = base64.charCodeAt(i);
    if (code === 61) {
      break;
    }
    if (code < 128 && BASE64_LOOKUP[code] >= 0) {
      dataCount += 1;
    }
  }
  const outLength = (dataCount * 3) >> 2;
  if (outLength === 0) {
    return new Uint8Array(0);
  }

  const bytes = new Uint8Array(outLength);
  let outIdx = 0;
  let bitBuf = 0;
  let bitCount = 0;

  for (let i = 0; i < base64.length; i += 1) {
    const code = base64.charCodeAt(i);
    if (code === 61) {
      break;
    }
    const sextet = code < 128 ? BASE64_LOOKUP[code] : -1;
    if (sextet < 0) {
      continue;
    }
    bitBuf = (bitBuf << 6) | sextet;
    bitCount += 6;
    if (bitCount >= 8) {
      bitCount -= 8;
      if (outIdx < outLength) {
        bytes[outIdx++] = (bitBuf >>> bitCount) & 0xff;
      }
    }
  }

  return bytes;
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) >>> 0) +
    ((bytes[offset + 1] << 16) >>> 0) +
    ((bytes[offset + 2] << 8) >>> 0) +
    (bytes[offset + 3] >>> 0)
  );
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

export function decodePngPixels(bytes: Uint8Array): DecodedPngRgba | null {
  if (bytes.length < 33) {
    return null;
  }
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    if (bytes[i] !== PNG_SIGNATURE[i]) {
      return null;
    }
  }

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let palette: Uint8Array | null = null;
  const idatChunks: Uint8Array[] = [];
  let totalIdatLen = 0;

  let offset = 8;
  while (offset + 8 <= bytes.length) {
    const chunkLen = readUint32BE(bytes, offset);
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7],
    );
    const dataStart = offset + 8;
    const dataEnd = dataStart + chunkLen;
    if (dataEnd > bytes.length) {
      break;
    }

    if (type === 'IHDR' && chunkLen >= 13) {
      width = readUint32BE(bytes, dataStart);
      height = readUint32BE(bytes, dataStart + 4);
      bitDepth = bytes[dataStart + 8];
      colorType = bytes[dataStart + 9];
      interlace = bytes[dataStart + 12];
    } else if (type === 'PLTE') {
      palette = bytes.subarray(dataStart, dataEnd);
    } else if (type === 'IDAT') {
      const slice = bytes.subarray(dataStart, dataEnd);
      idatChunks.push(slice);
      totalIdatLen += slice.length;
    } else if (type === 'IEND') {
      break;
    }

    offset = dataEnd + 4; // skip CRC
  }

  if (width <= 0 || height <= 0 || width > 256 || height > 256 || bitDepth !== 8 || interlace !== 0 || totalIdatLen === 0) {
    return null;
  }

  const bytesPerPixel =
    colorType === 6 ? 4 :
    colorType === 2 ? 3 :
    colorType === 4 ? 2 :
    colorType === 0 || colorType === 3 ? 1 : 0;
  if (bytesPerPixel === 0) {
    return null;
  }

  const compressed = new Uint8Array(totalIdatLen);
  let pos = 0;
  for (const chunk of idatChunks) {
    compressed.set(chunk, pos);
    pos += chunk.length;
  }

  let raw: Uint8Array;
  try {
    raw = pako.inflate(compressed);
  } catch {
    return null;
  }

  const stride = width * bytesPerPixel;
  if (raw.length < height * (stride + 1)) {
    return null;
  }

  const prevRow = new Uint8Array(stride);
  const currRow = new Uint8Array(stride);
  const rgba = new Uint8ClampedArray(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    const filterType = raw[rowStart];
    if (filterType > 4) {
      return null;
    }
    for (let x = 0; x < stride; x += 1) {
      const src = raw[rowStart + 1 + x];
      const left = x >= bytesPerPixel ? currRow[x - bytesPerPixel] : 0;
      const up = prevRow[x];
      const upLeft = x >= bytesPerPixel ? prevRow[x - bytesPerPixel] : 0;

      let recon = src;
      if (filterType === 1) {
        recon = (src + left) & 0xff;
      } else if (filterType === 2) {
        recon = (src + up) & 0xff;
      } else if (filterType === 3) {
        recon = (src + ((left + up) >> 1)) & 0xff;
      } else if (filterType === 4) {
        recon = (src + paethPredictor(left, up, upLeft)) & 0xff;
      }
      currRow[x] = recon;
    }

    for (let px = 0; px < width; px += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 255;
      const base = px * bytesPerPixel;

      if (colorType === 6) {
        r = currRow[base];
        g = currRow[base + 1];
        b = currRow[base + 2];
        a = currRow[base + 3];
      } else if (colorType === 2) {
        r = currRow[base];
        g = currRow[base + 1];
        b = currRow[base + 2];
      } else if (colorType === 4) {
        r = g = b = currRow[base];
        a = currRow[base + 1];
      } else if (colorType === 0) {
        r = g = b = currRow[base];
      } else if (colorType === 3) {
        const pIdx = currRow[base] * 3;
        if (!palette || pIdx + 2 >= palette.length) {
          a = 0;
        } else {
          r = palette[pIdx];
          g = palette[pIdx + 1];
          b = palette[pIdx + 2];
        }
      }

      const outIdx = (y * width + px) * 4;
      rgba[outIdx] = r;
      rgba[outIdx + 1] = g;
      rgba[outIdx + 2] = b;
      rgba[outIdx + 3] = a;
    }

    prevRow.set(currRow);
  }

  return { width, height, rgba };
}

/**
 * Pure-JS PNG pixel decoder + weighted circular HSV dominant color extractor.
 * Mirrors Android native `PixoryMediaModule.computeImageDominantColor` so color
 * spectrum filtering and "找同频" work identically on OTA clients without native rebuild.
 */
export function extractDominantColorFromPngBytes(bytes: Uint8Array): DominantColorResult | null {
  const decoded = decodePngPixels(bytes);
  if (!decoded) {
    return null;
  }

  const { rgba } = decoded;
  let weightedR = 0;
  let weightedG = 0;
  let weightedB = 0;
  let weightedSin = 0;
  let weightedCos = 0;
  let chromaticWeightSum = 0;

  let fallbackR = 0;
  let fallbackG = 0;
  let fallbackB = 0;
  let validPixelCount = 0;

  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const a = rgba[i + 3];
    if (a < 28) {
      continue;
    }

    fallbackR += r;
    fallbackG += g;
    fallbackB += b;
    validPixelCount += 1;

    const { hue: h, s, v } = rgbToHsvHue(r, g, b);
    if (s >= 0.14 && v >= 0.12 && v <= 0.97) {
      const w = (0.3 + s * s) * (0.4 + 0.6 * v);
      weightedR += r * w;
      weightedG += g * w;
      weightedB += b * w;
      const rad = (h * Math.PI) / 180;
      weightedSin += Math.sin(rad) * w;
      weightedCos += Math.cos(rad) * w;
      chromaticWeightSum += w;
    }
  }

  if (validPixelCount === 0) {
    return null;
  }

  if (chromaticWeightSum > 0.25) {
    const outR = weightedR / chromaticWeightSum;
    const outG = weightedG / chromaticWeightSum;
    const outB = weightedB / chromaticWeightSum;
    let avgHue = Math.round((Math.atan2(weightedSin, weightedCos) * 180) / Math.PI);
    if (avgHue < 0) avgHue += 360;
    return {
      hex: rgbToHex(outR, outG, outB),
      hue: ((avgHue % 360) + 360) % 360,
    };
  }

  const outR = fallbackR / validPixelCount;
  const outG = fallbackG / validPixelCount;
  const outB = fallbackB / validPixelCount;
  return {
    hex: rgbToHex(outR, outG, outB),
    hue: -1,
  };
}

/**
 * Extracts a clean harmonious N-color pigment palette from small PNG bytes
 * using OKLab perceptual clustering with border background suppression.
 */
export function extractPaletteFromPngBytes(bytes: Uint8Array, maxColors = 5): PaletteSwatch[] {
  const decoded = decodePngPixels(bytes);
  if (!decoded || !Number.isFinite(maxColors) || maxColors <= 0) {
    return [];
  }
  const safeMaxColors = Math.min(5, Math.floor(maxColors));
  const profile = extractOklabColorProfileFromRgba(decoded.rgba, decoded.width, decoded.height);
  if (!profile) {
    return [];
  }

  return profile.palette.slice(0, safeMaxColors).map((swatch) => ({
    hex: swatch.hex,
    hue: swatch.hsvHue,
    weight: swatch.weight,
    l: swatch.l,
    s: swatch.s,
    hueBucket: swatch.hueBucket,
  }));
}

function downsampleRgbaArea64(
  rgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
): Uint8ClampedArray {
  if (srcW === 64 && srcH === 64) {
    return rgba;
  }
  const out = new Uint8ClampedArray(64 * 64 * 4);
  for (let dy = 0; dy < 64; dy += 1) {
    const y0 = Math.floor((dy * srcH) / 64);
    const y1 = Math.min(srcH, Math.max(y0 + 1, Math.floor(((dy + 1) * srcH) / 64)));
    for (let dx = 0; dx < 64; dx += 1) {
      const x0 = Math.floor((dx * srcW) / 64);
      const x1 = Math.min(srcW, Math.max(x0 + 1, Math.floor(((dx + 1) * srcW) / 64)));
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;
      let count = 0;
      for (let y = y0; y < y1; y += 1) {
        const rowOff = y * srcW;
        for (let x = x0; x < x1; x += 1) {
          const off = (rowOff + x) * 4;
          sumR += rgba[off];
          sumG += rgba[off + 1];
          sumB += rgba[off + 2];
          sumA += rgba[off + 3];
          count += 1;
        }
      }
      const dstOff = (dy * 64 + dx) * 4;
      const denom = count > 0 ? count : 1;
      out[dstOff] = Math.round(sumR / denom);
      out[dstOff + 1] = Math.round(sumG / denom);
      out[dstOff + 2] = Math.round(sumB / denom);
      out[dstOff + 3] = Math.round(sumA / denom);
    }
  }
  return out;
}

/**
 * Pure-JS V82 visual feature extraction matching Kotlin `computeImageVisualFeatures`
 * (64x64 Area OKLab palette + 32x32 2x2-pooled pHash/CLD/Mini-EHD).
 */
export function extractVisualFeaturesFromPngBytes(
  bytes: Uint8Array,
  includeStructural = true,
): VisualFeaturesExtractionResult | null {
  const decoded = decodePngPixels(bytes);
  if (!decoded) {
    return null;
  }
  const rgba64 = downsampleRgbaArea64(decoded.rgba, decoded.width, decoded.height);
  const colorProfile = extractOklabColorProfileFromRgba(rgba64, 64, 64);
  if (!colorProfile) {
    return null;
  }

  const rgba32 = poolRgba64To32(rgba64);
  const spatial = extractSpatialDescriptorsFromRgba32(rgba32, includeStructural);

  return {
    dominantHex: colorProfile.dominantHex,
    dominantHue: colorProfile.dominantHue,
    dominantL: colorProfile.dominantL,
    dominantS: colorProfile.dominantS,
    dominantOkHue: colorProfile.dominantOkHue,
    paletteVec: colorProfile.paletteVec,
    palette: colorProfile.palette,
    paletteJson: JSON.stringify(colorProfile.palette),
    pHash: spatial.pHash || null,
    pHashFlip: spatial.pHashFlip || null,
    cldL: spatial.cldL || null,
    cldAb: spatial.cldAb || null,
    miniEhd: spatial.miniEhd || null,
  };
}

type SamplePngOutcome =
  | { status: 'ok'; bytes: Uint8Array }
  | { status: 'corrupt' }
  | { status: 'transient_error' };

function isPermanentDecodeError(error: unknown): boolean {
  const message = String((error as { message?: unknown })?.message ?? error ?? '').toLowerCase();
  return (
    message.includes('enoent') ||
    message.includes('no such file') ||
    message.includes('file not found') ||
    message.includes('unable to decode') ||
    message.includes('corrupt') ||
    message.includes('invalid image') ||
    message.includes('unsupported')
  );
}

async function sampleSmallPngBytesWithOutcome(sourceUri: string, size = 16): Promise<SamplePngOutcome> {
  let tempUri: string | null = null;
  try {
    if (typeof FileSystem.getInfoAsync === 'function') {
      const info = await FileSystem.getInfoAsync(sourceUri).catch(() => null);
      if (info && (!info.exists || info.isDirectory || (info.size ?? 0) <= 0)) {
        return { status: 'corrupt' };
      }
    }
    const result = await ImageManipulator.manipulateAsync(
      sourceUri,
      [{ resize: { width: size, height: size } }],
      {
        format: ImageManipulator.SaveFormat.PNG,
        base64: true,
      },
    );
    tempUri = result.uri ?? null;
    if (!result.base64) {
      return { status: 'transient_error' };
    }
    const bytes = decodeBase64ToBytes(result.base64);
    return bytes.length > 0 ? { status: 'ok', bytes } : { status: 'corrupt' };
  } catch (error) {
    return isPermanentDecodeError(error)
      ? { status: 'corrupt' }
      : { status: 'transient_error' };
  } finally {
    if (tempUri) {
      await FileSystem.deleteAsync(tempUri, { idempotent: true }).catch(() => undefined);
    }
  }
}

async function sampleSmallPngBytes(sourceUri: string, size = 16): Promise<Uint8Array | null> {
  const outcome = await sampleSmallPngBytesWithOutcome(sourceUri, size);
  return outcome.status === 'ok' ? outcome.bytes : null;
}

export async function extractDominantColorJs(sourceUri: string): Promise<DominantColorResult | null> {
  const bytes = await sampleSmallPngBytes(sourceUri, 16);
  if (!bytes) {
    return null;
  }
  return extractDominantColorFromPngBytes(bytes);
}

export async function extractImagePaletteDetailedJs(
  sourceUri: string,
  maxColors = 5,
): Promise<{ status: 'ok' | 'empty' | 'error'; swatches: PaletteSwatch[] }> {
  const sampled = await sampleSmallPngBytesWithOutcome(sourceUri, 64);
  if (sampled.status !== 'ok') {
    return { status: 'error', swatches: [] };
  }
  const swatches = extractPaletteFromPngBytes(sampled.bytes, maxColors);
  return swatches.length > 0
    ? { status: 'ok', swatches }
    : { status: 'empty', swatches: [] };
}

export async function extractImagePaletteJs(sourceUri: string, maxColors = 5): Promise<PaletteSwatch[]> {
  const outcome = await extractImagePaletteDetailedJs(sourceUri, maxColors);
  return outcome.swatches;
}

export async function extractVisualFeaturesJs(
  sourceUri: string,
  includeStructural = true,
): Promise<JsVisualFeaturesOutcome> {
  const sampled = await sampleSmallPngBytesWithOutcome(sourceUri, 64);
  if (sampled.status !== 'ok') {
    return sampled;
  }
  const features = extractVisualFeaturesFromPngBytes(sampled.bytes, includeStructural);
  return features ? { status: 'ok', features } : { status: 'corrupt' };
}

let saliencyQueueTail: Promise<void> = Promise.resolve();

/**
 * Extracts a 32x32 visual saliency focal point ("visual eye") for Detail Study spreads.
 * Serialized through a single-in-flight queue so rapid Zine swiping never piles up
 * concurrent native ImageManipulator decodes, and temp PNG files are always cleaned up.
 * Callers MUST skip this function in `personal` space (fall back to deterministic anchor).
 */
export async function extractSaliencyAnchorJs(
  sourceUri: string,
  isCancelled?: () => boolean,
): Promise<SaliencyAnchor | null> {
  if (!sourceUri || isCancelled?.()) {
    return null;
  }

  let releaseTurn!: () => void;
  const prevTurn = saliencyQueueTail;
  saliencyQueueTail = new Promise<void>((resolve) => {
    releaseTurn = resolve;
  });

  try {
    await prevTurn;
    if (isCancelled?.()) {
      return null;
    }
    const sampled = await sampleSmallPngBytesWithOutcome(sourceUri, 32);
    if (sampled.status !== 'ok' || isCancelled?.()) {
      return null;
    }
    const decoded = decodePngPixels(sampled.bytes);
    if (!decoded || isCancelled?.()) {
      return null;
    }
    return computeSaliencyAnchorFromRgba(decoded.rgba, decoded.width, decoded.height);
  } catch {
    return null;
  } finally {
    releaseTurn();
  }
}
