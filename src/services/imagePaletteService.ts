import type { PixorySpace } from '../database';
import { registerPersonalSessionCleanup } from './personalSessionCleanup';
import type { ImageColorHueBucket } from '../utils/colorSpectrum';
import {
  oklabToOklch,
  parsePaletteJsonSwatches,
  resolveHueBucketFromColor,
  rgbToHsvHue,
  srgbToOklab,
} from '../utils/oklabColor';
import {
  extractImagePaletteDetailedJs,
  extractImagePaletteJs,
  type PaletteSwatch,
} from './jsDominantColorFallback';

export type { PaletteSwatch };

export type ImagePaletteOutcome =
  | { status: 'ok'; swatches: PaletteSwatch[] }
  | { status: 'empty'; swatches: [] }
  | { status: 'error'; swatches: [] };

const MAX_CACHE_ENTRIES = 120;
const MAX_URI_CACHE_ENTRIES = 32;
const paletteCache = new Map<string, PaletteSwatch[]>();
const inFlightPalettes = new Map<string, Promise<PaletteSwatch[]>>();
const normalUriPaletteCache = new Map<string, PaletteSwatch[]>();
const inFlightUriPalettes = new Map<string, Promise<PaletteSwatch[]>>();
const cacheEpochBySpace: Record<PixorySpace, number> = { normal: 0, personal: 0 };

function makeCacheKey(space: PixorySpace, imageId: number, maxColors: number): string {
  return `${space}:${imageId}:${maxColors}`;
}

function setCachedPalette(key: string, swatches: PaletteSwatch[]): void {
  if (paletteCache.has(key)) {
    paletteCache.delete(key);
  } else if (paletteCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = paletteCache.keys().next().value;
    if (oldestKey !== undefined) {
      paletteCache.delete(oldestKey);
    }
  }
  paletteCache.set(key, swatches);
}

export function clearPersonalImagePaletteCache(): void {
  cacheEpochBySpace.personal += 1;
  for (const key of [...paletteCache.keys()]) {
    if (key.startsWith('personal:')) {
      paletteCache.delete(key);
    }
  }
  for (const key of [...inFlightPalettes.keys()]) {
    if (key.startsWith('personal:')) {
      inFlightPalettes.delete(key);
    }
  }
  for (const key of [...inFlightUriPalettes.keys()]) {
    if (key.startsWith('personal:')) {
      inFlightUriPalettes.delete(key);
    }
  }
}

registerPersonalSessionCleanup('imagePaletteCache', clearPersonalImagePaletteCache);

export function clearAllImagePaletteCache(): void {
  cacheEpochBySpace.normal += 1;
  cacheEpochBySpace.personal += 1;
  paletteCache.clear();
  inFlightPalettes.clear();
  normalUriPaletteCache.clear();
  inFlightUriPalettes.clear();
}

export function getCachedImagePalette(
  space: PixorySpace,
  imageId: number,
  maxColors = 5,
): PaletteSwatch[] | null {
  const key = makeCacheKey(space, imageId, maxColors);
  const existing = paletteCache.get(key);
  if (!existing) {
    return null;
  }
  // Touch LRU order
  paletteCache.delete(key);
  paletteCache.set(key, existing);
  return existing;
}

export async function getImagePaletteDetailed(params: {
  imageId: number;
  uri: string | null | undefined;
  space: PixorySpace;
  maxColors?: number;
  persistedPaletteJson?: string | null;
}): Promise<ImagePaletteOutcome> {
  const { imageId, uri, space, maxColors = 5, persistedPaletteJson } = params;
  const key = makeCacheKey(space, imageId, maxColors);
  const cached = getCachedImagePalette(space, imageId, maxColors);
  if (cached) {
    return cached.length > 0 ? { status: 'ok', swatches: cached } : { status: 'empty', swatches: [] };
  }
  if (persistedPaletteJson) {
    const parsedSwatches = parsePaletteJsonSwatches(persistedPaletteJson);
    if (parsedSwatches.length > 0) {
      const mapped: PaletteSwatch[] = parsedSwatches.slice(0, maxColors).map((swatch) => ({
        hex: swatch.hex,
        hue: swatch.hsvHue,
        weight: swatch.weight,
        l: swatch.l,
        s: swatch.s,
        hueBucket: swatch.hueBucket,
      }));
      setCachedPalette(key, mapped);
      return { status: 'ok', swatches: mapped };
    }
  }
  const trimmedUri = uri?.trim();
  if (!trimmedUri) {
    return { status: 'empty', swatches: [] };
  }
  const existingJob = inFlightPalettes.get(key);
  if (existingJob) {
    const swatches = await existingJob;
    return swatches.length > 0 ? { status: 'ok', swatches } : { status: 'empty', swatches: [] };
  }

  const startEpoch = cacheEpochBySpace[space];
  let outcomeRef: ImagePaletteOutcome = { status: 'empty', swatches: [] };
  const extractJob: Promise<{ status: 'ok' | 'empty' | 'error'; swatches: PaletteSwatch[] }> =
    typeof extractImagePaletteDetailedJs === 'function'
      ? extractImagePaletteDetailedJs(trimmedUri, maxColors)
      : extractImagePaletteJs(trimmedUri, maxColors).then((swatches) =>
          swatches.length > 0 ? { status: 'ok', swatches } : { status: 'empty', swatches: [] },
        );
  const job = extractJob
    .then((outcome) => {
      if (cacheEpochBySpace[space] !== startEpoch) {
        outcomeRef = { status: 'empty', swatches: [] };
        return [];
      }
      outcomeRef =
        outcome.status === 'ok' && outcome.swatches.length > 0
          ? { status: 'ok', swatches: outcome.swatches }
          : outcome.status === 'error'
            ? { status: 'error', swatches: [] }
            : { status: 'empty', swatches: [] };
      if (outcomeRef.status === 'ok') {
        setCachedPalette(key, outcomeRef.swatches);
        return outcomeRef.swatches;
      }
      return [];
    })
    .catch(() => {
      outcomeRef = { status: 'error', swatches: [] };
      return [];
    })
    .finally(() => {
      if (inFlightPalettes.get(key) === job) {
        inFlightPalettes.delete(key);
      }
    });

  inFlightPalettes.set(key, job);
  await job;
  return outcomeRef;
}

export async function getImagePalette(params: {
  imageId: number;
  uri: string | null | undefined;
  space: PixorySpace;
  maxColors?: number;
  persistedPaletteJson?: string | null;
}): Promise<PaletteSwatch[]> {
  const outcome = await getImagePaletteDetailed(params);
  return outcome.swatches;
}

function setNormalCachedUriPalette(key: string, swatches: PaletteSwatch[]): void {
  if (normalUriPaletteCache.has(key)) {
    normalUriPaletteCache.delete(key);
  } else if (normalUriPaletteCache.size >= MAX_URI_CACHE_ENTRIES) {
    const oldestKey = normalUriPaletteCache.keys().next().value;
    if (oldestKey !== undefined) {
      normalUriPaletteCache.delete(oldestKey);
    }
  }
  normalUriPaletteCache.set(key, swatches);
}

export function getCachedUriPalette(
  space: PixorySpace,
  uri: string | null | undefined,
  maxColors = 5,
): PaletteSwatch[] | null {
  if (space !== 'normal') {
    return null;
  }
  const trimmedUri = uri?.trim();
  if (!trimmedUri) {
    return null;
  }
  const key = `normal:uri:${trimmedUri}:${maxColors}`;
  const existing = normalUriPaletteCache.get(key);
  if (!existing) {
    return null;
  }
  normalUriPaletteCache.delete(key);
  normalUriPaletteCache.set(key, existing);
  return existing;
}

/**
 * Extracts a palette from any local image URI (e.g. user profile avatar).
 * Normal space uses a bounded in-memory LRU cache; Personal space strictly skips global caching.
 */
export async function getUriPaletteDetailed(params: {
  uri: string | null | undefined;
  space: PixorySpace;
  maxColors?: number;
}): Promise<ImagePaletteOutcome> {
  const { uri, space, maxColors = 5 } = params;
  const trimmedUri = uri?.trim();
  if (!trimmedUri) {
    return { status: 'empty', swatches: [] };
  }
  const key = `${space}:uri:${trimmedUri}:${maxColors}`;
  if (space === 'normal') {
    const cached = getCachedUriPalette(space, trimmedUri, maxColors);
    if (cached) {
      return cached.length > 0 ? { status: 'ok', swatches: cached } : { status: 'empty', swatches: [] };
    }
  }

  const existingJob = inFlightUriPalettes.get(key);
  if (existingJob) {
    const swatches = await existingJob;
    return swatches.length > 0 ? { status: 'ok', swatches } : { status: 'empty', swatches: [] };
  }

  const startEpoch = cacheEpochBySpace[space];
  let outcomeRef: ImagePaletteOutcome = { status: 'empty', swatches: [] };
  const extractJob: Promise<{ status: 'ok' | 'empty' | 'error'; swatches: PaletteSwatch[] }> =
    typeof extractImagePaletteDetailedJs === 'function'
      ? extractImagePaletteDetailedJs(trimmedUri, maxColors)
      : extractImagePaletteJs(trimmedUri, maxColors).then((swatches) =>
          swatches.length > 0 ? { status: 'ok', swatches } : { status: 'empty', swatches: [] },
        );

  const job = extractJob
    .then((outcome) => {
      if (cacheEpochBySpace[space] !== startEpoch) {
        outcomeRef = { status: 'empty', swatches: [] };
        return [];
      }
      outcomeRef =
        outcome.status === 'ok' && outcome.swatches.length > 0
          ? { status: 'ok', swatches: outcome.swatches }
          : outcome.status === 'error'
            ? { status: 'error', swatches: [] }
            : { status: 'empty', swatches: [] };
      if (outcomeRef.status === 'ok' && space === 'normal') {
        setNormalCachedUriPalette(key, outcomeRef.swatches);
      }
      return outcomeRef.status === 'ok' ? outcomeRef.swatches : [];
    })
    .catch(() => {
      outcomeRef = { status: 'error', swatches: [] };
      return [];
    })
    .finally(() => {
      if (inFlightUriPalettes.get(key) === job) {
        inFlightUriPalettes.delete(key);
      }
    });

  inFlightUriPalettes.set(key, job);
  await job;
  return outcomeRef;
}

export function parseHexRgb(hex: string | null | undefined): [number, number, number] | null {
  if (!hex) return null;
  const normalized = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(normalized)) {
    return null;
  }
  return [
    parseInt(normalized.slice(0, 2), 16),
    parseInt(normalized.slice(2, 4), 16),
    parseInt(normalized.slice(4, 6), 16),
  ];
}

function toHex(r: number, g: number, b: number): string {
  const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0').toUpperCase();
  return `#${clampByte(r)}${clampByte(g)}${clampByte(b)}`;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  if (d <= 1e-6) {
    return [0, 0, l];
  }
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) {
    h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
  } else if (max === gn) {
    h = ((bn - rn) / d + 2) * 60;
  } else {
    h = ((rn - gn) / d + 4) * 60;
  }
  return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s <= 1e-6) {
    const v = l * 255;
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hk = (((h % 360) + 360) % 360) / 360;
  const hue2rgb = (t: number) => {
    let tn = t;
    if (tn < 0) tn += 1;
    if (tn > 1) tn -= 1;
    if (tn < 1 / 6) return p + (q - p) * 6 * tn;
    if (tn < 1 / 2) return q;
    if (tn < 2 / 3) return p + (q - p) * (2 / 3 - tn) * 6;
    return p;
  };
  return [hue2rgb(hk + 1 / 3) * 255, hue2rgb(hk) * 255, hue2rgb(hk - 1 / 3) * 255];
}

/**
 * Mixes an image's dominantHex softly into the light gallery paper canvas so
 * waterfall tiles render an organic color wash before decoding without neon flash.
 */
export function softenHexForPlaceholder(
  hex: string | null | undefined,
  canvasHex = '#F1F2F4',
  weight = 0.24,
): string {
  const rgb = parseHexRgb(hex);
  const canvas = parseHexRgb(canvasHex) ?? [241, 242, 244];
  if (!rgb) {
    return canvasHex;
  }
  const safeWeight = Math.max(0, Math.min(1, weight));
  const r = canvas[0] * (1 - safeWeight) + rgb[0] * safeWeight;
  const g = canvas[1] * (1 - safeWeight) + rgb[1] * safeWeight;
  const b = canvas[2] * (1 - safeWeight) + rgb[2] * safeWeight;
  return toHex(r, g, b);
}

/**
 * Compresses any hex color into a calm museum darkroom tint (luminance 8..14%,
 * saturation <= 34%) so bright/dark artworks never induce harsh eye fatigue.
 */
export function darkenHexForAmbientBackdrop(
  hex: string | null | undefined,
  targetLuminance = 0.11,
  fallback = '#0B0D12',
): string {
  const rgb = parseHexRgb(hex);
  if (!rgb) {
    return fallback;
  }
  const [h, s] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
  const mutedS = s < 0.08 ? 0.04 : Math.min(0.34, s * 0.62);
  const clampedL = Math.max(0.06, Math.min(0.18, targetLuminance));
  const [outR, outG, outB] = hslToRgb(h, mutedS, clampedL);
  return toHex(outR, outG, outB);
}

/**
 * Produces a 3-stop vertical darkroom ambient gradient from dominantHex and optional palette.
 */
export function buildAmbientGradientColors(
  dominantHex: string | null | undefined,
  palette?: readonly PaletteSwatch[] | null,
): [string, string, string] {
  const primaryHex = dominantHex || palette?.[0]?.hex || null;
  const secondaryHex =
    palette?.find((swatch) => swatch.hex.toUpperCase() !== primaryHex?.toUpperCase())?.hex ??
    primaryHex;

  const top = darkenHexForAmbientBackdrop(primaryHex, 0.13, '#0E1117');
  const mid = darkenHexForAmbientBackdrop(primaryHex, 0.09, '#090B10');
  const bottom = darkenHexForAmbientBackdrop(secondaryHex, 0.07, '#06080C');
  return [top, mid, bottom];
}

export interface BacklitSlideGlowSpec {
  /** Calibrated optical transmission base color (HEX). */
  glowHex: string;
  /** RGB tuple [0..255] of calibrated lightbox color. */
  rgb: [number, number, number];
  /** 1px hairline edge bleed hugging the slide frame (10%–14% alpha). */
  hairlineRgba: string;
  /** Peak outer halo alpha strictly bounded within 8%–12% (0.08..0.12). */
  innerHaloAlpha: number;
  /** Peak outer halo RGBA string. */
  innerHaloRgba: string;
  /** Mid-falloff outer halo RGBA string. */
  midHaloRgba: string;
  /** Outer transparent stop RGBA string (same RGB avoids dark-fringe interpolation). */
  outerHaloRgba: string;
}

const NEUTRAL_COOL_LIGHTBOX_RGB: [number, number, number] = [214, 224, 236];

/**
 * Calibrates an artwork's dominant color into a restrained darkroom cold-lightbox slide glow:
 * - Background stays dead-black #050505; only the artwork perimeter leaks 8%–12% alpha light.
 * - Uses OKLab/OKLCh perceptual lightness/chroma guards so pitch-black photos still float off
 *   the lightbox with cool neutral luminescence, while neon artworks never bleed garishly.
 * - Switches cleanly to neutral cool-white under monochrome/value-check inspection.
 */
export function buildBacklitSlideGlowSpec(
  dominantHex: string | null | undefined,
  palette?: readonly PaletteSwatch[] | null,
  options?: { monochrome?: boolean },
): BacklitSlideGlowSpec {
  const monochrome = Boolean(options?.monochrome);
  const sourceHex = monochrome ? null : (dominantHex || palette?.[0]?.hex || null);
  const parsedRgb = parseHexRgb(sourceHex);

  let calibratedRgb: [number, number, number] = NEUTRAL_COOL_LIGHTBOX_RGB;
  let innerHaloAlpha = 0.095;
  let hairlineAlpha = 0.115;

  if (parsedRgb) {
    const lab = srgbToOklab(parsedRgb[0], parsedRgb[1], parsedRgb[2]);
    const lch = oklabToOklch(lab.l, lab.a, lab.b);
    const [h, s, l] = rgbToHsl(parsedRgb[0], parsedRgb[1], parsedRgb[2]);

    if (lch.c < 0.025 || l < 0.08) {
      // Near-achromatic or very dark image: blend subtly toward neutral cold lightbox glass
      const blend = l < 0.08 ? 0.85 : 0.65;
      calibratedRgb = [
        Math.round(parsedRgb[0] * (1 - blend) + NEUTRAL_COOL_LIGHTBOX_RGB[0] * blend),
        Math.round(parsedRgb[1] * (1 - blend) + NEUTRAL_COOL_LIGHTBOX_RGB[1] * blend),
        Math.round(parsedRgb[2] * (1 - blend) + NEUTRAL_COOL_LIGHTBOX_RGB[2] * blend),
      ];
      innerHaloAlpha = 0.09;
      hairlineAlpha = 0.11;
    } else {
      // Optical transmission band: calm mid-high luminance (0.50..0.68), restrained saturation (<= 0.56)
      const targetL = Math.max(0.50, Math.min(0.68, l * 0.45 + 0.34));
      const targetS = Math.max(0.14, Math.min(0.56, s * 0.72));
      const [outR, outG, outB] = hslToRgb(h, targetS, targetL);
      calibratedRgb = [Math.round(outR), Math.round(outG), Math.round(outB)];
      // Brighter hues slightly gentler (0.095), deeper hues slightly fuller (0.115) — strictly 8%..12%
      innerHaloAlpha = Number(Math.max(0.085, Math.min(0.118, 0.112 - Math.max(0, l - 0.5) * 0.04)).toFixed(3));
      hairlineAlpha = Number(Math.max(0.105, Math.min(0.135, innerHaloAlpha + 0.02)).toFixed(3));
    }
  }

  const [r, g, b] = calibratedRgb;
  const midAlpha = Number((innerHaloAlpha * 0.34).toFixed(4));
  return {
    glowHex: toHex(r, g, b),
    rgb: calibratedRgb,
    hairlineRgba: `rgba(${r}, ${g}, ${b}, ${hairlineAlpha})`,
    innerHaloAlpha,
    innerHaloRgba: `rgba(${r}, ${g}, ${b}, ${innerHaloAlpha})`,
    midHaloRgba: `rgba(${r}, ${g}, ${b}, ${midAlpha})`,
    outerHaloRgba: `rgba(${r}, ${g}, ${b}, 0)`,
  };
}

export interface ImmersiveBackdropTheme {
  baseSolidColor: string;
  accentColor: string;
  stickyHeaderBg: string;
  stickyBorderColor: string;
  heroFadeColors: [string, string, string];
  pageGradientColors: [string, string, string, string];
  bottomGlassColors: [string, string];
}

export interface SoftMistBackdropTheme {
  baseSolidColor: string;
  bottomMistColor: string;
  /** Exact calibrated backdrop color at the upper role-rail band (~16% down) for seamless right-edge fades. */
  roleRailFadeColor: string;
  stickyHeaderBg: string;
  pageGradientColors: [string, string, string, string];
  hairlineColor: string;
  rowPressedBg: string;
  rowPinnedBg: string;
  eyebrowColor: string;
}

export function hexToRgba(hex: string, alpha: number): string {
  const rgb = parseHexRgb(hex);
  if (!rgb) {
    return `rgba(46, 56, 82, ${alpha})`;
  }
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

function tuneHexTone(
  hex: string | null | undefined,
  options: {
    targetLightness: number;
    maxSaturation: number;
    minSaturation?: number;
    fallback: string;
  },
): string {
  const rgb = parseHexRgb(hex);
  if (!rgb) {
    return options.fallback;
  }
  const [h, s] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
  const minS = options.minSaturation ?? 0.08;
  const mutedS = s < 0.06 ? 0.05 : Math.max(minS, Math.min(options.maxSaturation, s * 0.72));
  const clampedL = Math.max(0.16, Math.min(0.985, options.targetLightness));
  const [outR, outG, outB] = hslToRgb(h, mutedS, clampedL);
  return toHex(outR, outG, outB);
}

/**
 * Generates an atmospheric, medium-muted dominant-color gradient theme from an IP cover image
 * for Group / All-Assets immersive headers, full-page frosted glass backdrops, and sticky headers.
 */
export function buildImmersiveBackdropTheme(
  dominantHex: string | null | undefined,
  palette?: readonly PaletteSwatch[] | null,
): ImmersiveBackdropTheme {
  const primaryHex = dominantHex || palette?.[0]?.hex || null;
  const secondaryHex =
    palette?.find((swatch) => swatch.hex.toUpperCase() !== primaryHex?.toUpperCase())?.hex ??
    primaryHex;

  // Keep the sticky / top-anchor color in a calm medium-dark atmospheric band (L ~0.25)
  // so white typography and frosted smoked glass pills maintain crisp readability over any cover,
  // while gently blooming into an airy luminous gradient down the viewport.
  const baseSolid = tuneHexTone(primaryHex, {
    targetLightness: 0.25,
    maxSaturation: 0.40,
    minSaturation: 0.14,
    fallback: '#3A4660',
  });
  const accentColor = tuneHexTone(primaryHex, {
    targetLightness: 0.44,
    maxSaturation: 0.50,
    minSaturation: 0.18,
    fallback: '#526282',
  });
  const midDominant = tuneHexTone(primaryHex, {
    targetLightness: 0.42,
    maxSaturation: 0.34,
    minSaturation: 0.11,
    fallback: '#5A6783',
  });
  const lowerWash = tuneHexTone(secondaryHex, {
    targetLightness: 0.78,
    maxSaturation: 0.22,
    minSaturation: 0.07,
    fallback: '#CED5E4',
  });
  const bottomTint = tuneHexTone(secondaryHex, {
    targetLightness: 0.91,
    maxSaturation: 0.15,
    minSaturation: 0.04,
    fallback: '#EEF1F7',
  });

  return {
    baseSolidColor: baseSolid,
    accentColor,
    stickyHeaderBg: hexToRgba(baseSolid, 0.90),
    stickyBorderColor: 'rgba(255, 255, 255, 0.20)',
    heroFadeColors: [
      hexToRgba(baseSolid, 0.02),
      hexToRgba(baseSolid, 0.44),
      hexToRgba(baseSolid, 0.86),
    ],
    pageGradientColors: [
      hexToRgba(baseSolid, 0.86),
      hexToRgba(midDominant, 0.70),
      hexToRgba(lowerWash, 0.64),
      hexToRgba(bottomTint, 0.82),
    ],
    bottomGlassColors: [
      hexToRgba(bottomTint, 0.0),
      hexToRgba(midDominant, 0.40),
    ],
  };
}

function tuneSoftMistHexTone(
  hex: string | null | undefined,
  options: {
    targetLightness: number;
    maxSaturation: number;
    minSaturation?: number;
    fallback: string;
  },
): string {
  const rgb = parseHexRgb(hex);
  if (!rgb) {
    return options.fallback;
  }
  let [h, s] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
  if (s < 0.08) {
    return options.fallback;
  }

  // Muddy-hue guard: warm yellow/amber/khaki/skin/brown hues (32deg..78deg) never mix with cool blue;
  // gently pull saturation down, steer away from olive-green mud, and mix toward warm rice-paper #FAF9F6.
  const isWarmMuddyBand = h >= 32 && h <= 78;
  const clampedL = Math.max(0.88, Math.min(0.992, options.targetLightness));

  if (isWarmMuddyBand) {
    const cleanHue = h < 58 ? Math.min(h, 28) : 24;
    const mutedS = Math.min(0.08, s * 0.35);
    const [outR, outG, outB] = hslToRgb(cleanHue, mutedS, clampedL);
    return softenHexForPlaceholder(toHex(outR, outG, outB), '#FAF9F6', 0.68);
  }

  const minS = options.minSaturation ?? 0.02;
  const mutedS = Math.max(minS, Math.min(options.maxSaturation, s * 0.52));
  const [outR, outG, outB] = hslToRgb(h, mutedS, clampedL);
  return softenHexForPlaceholder(toHex(outR, outG, outB), '#FAFBFD', 0.72);
}

/**
 * Generates an airy, porcelain-clean soft mist gradient sharing a single analogous hue family,
 * calibrated for zero muddy beige/gray smears and crisp dark-ink legibility across Companion, Long Chat, Me, and Settings.
 */
export function buildSoftMistBackdropTheme(
  dominantHex: string | null | undefined,
  palette?: readonly PaletteSwatch[] | null,
): SoftMistBackdropTheme {
  const primaryHex = dominantHex || palette?.[0]?.hex || null;

  const topMist = tuneSoftMistHexTone(primaryHex, {
    targetLightness: 0.945,
    maxSaturation: 0.16,
    minSaturation: 0.04,
    fallback: '#EBF0F7',
  });
  const midMist = tuneSoftMistHexTone(primaryHex, {
    targetLightness: 0.965,
    maxSaturation: 0.11,
    minSaturation: 0.03,
    fallback: '#F2F5FA',
  });
  const lowerMist = tuneSoftMistHexTone(primaryHex, {
    targetLightness: 0.982,
    maxSaturation: 0.07,
    minSaturation: 0.02,
    fallback: '#F8FAFC',
  });
  const bottomMist = tuneSoftMistHexTone(primaryHex, {
    targetLightness: 0.992,
    maxSaturation: 0.04,
    minSaturation: 0.01,
    fallback: '#FCFDFF',
  });

  const roleRailBase = softenHexForPlaceholder(topMist, midMist, 0.54);
  const roleRailFadeColor = softenHexForPlaceholder(roleRailBase, '#FFFFFF', 0.14);

  return {
    baseSolidColor: topMist,
    bottomMistColor: bottomMist,
    roleRailFadeColor,
    stickyHeaderBg: hexToRgba(topMist, 0.92),
    pageGradientColors: [topMist, midMist, lowerMist, bottomMist],
    hairlineColor: 'rgba(24, 24, 27, 0.06)',
    rowPressedBg: 'rgba(24, 24, 27, 0.035)',
    rowPinnedBg: 'rgba(24, 24, 27, 0.024)',
    eyebrowColor: '#9898A2',
  };
}

/**
 * Calibrates raw asset swatch hexes in OKLab/HSL into a restrained, low-saturation archival
 * pigment strip suitable for the MeScreen collector identity card's 2dp bottom spectrum bar.
 */
export function tuneCollectorSpectrumHex(hex: string | null | undefined): string | null {
  const rgb = parseHexRgb(hex);
  if (!rgb) {
    return null;
  }
  const [h, s, l] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
  const lab = srgbToOklab(rgb[0], rgb[1], rgb[2]);
  const lch = oklabToOklch(lab.l, lab.a, lab.b);
  if (lch.c < 0.024) {
    // Keep neutral/achromatic images as refined warm graphite/stone rather than muddy gray
    const neutralL = Math.max(0.46, Math.min(0.68, l * 0.4 + 0.36));
    const [nr, ng, nb] = hslToRgb(30, 0.04, neutralL);
    return toHex(nr, ng, nb);
  }
  const clampedS = Math.max(0.14, Math.min(0.34, s * 0.54));
  const clampedL = Math.max(0.46, Math.min(0.64, l * 0.34 + 0.38));
  const [outR, outG, outB] = hslToRgb(h, clampedS, clampedL);
  return toHex(outR, outG, outB);
}

/**
 * Maps any HEX swatch to Pixory's OKLab/OKLCh chromatic hue bucket matching SQLite `image_palettes`.
 */
export function resolveHueBucketFromHex(hex: string | null | undefined): ImageColorHueBucket {
  const rgb = parseHexRgb(hex);
  if (!rgb) {
    return 'monochrome';
  }
  const lab = srgbToOklab(rgb[0], rgb[1], rgb[2]);
  const lch = oklabToOklch(lab.l, lab.a, lab.b);
  const { hue } = rgbToHsvHue(rgb[0], rgb[1], rgb[2]);
  return resolveHueBucketFromColor(hue, lch.l, lch.c);
}

export const DOCK_RIBBON_DEFAULT_LIGHT_HEX = '#18181B';
export const DOCK_RIBBON_DEFAULT_DARK_HEX = '#F4F1EA';

/**
 * Calibrates a cover's dominantHex in OKLCh/HSL into a restrained, gallery-grade,
 * low-saturation legible ink tone for the floating bottom dock's surface-tension ribbon.
 * Returns pure ink `#18181B` (light) or warm cotton `#F4F1EA` (dark/personal) when absent or achromatic.
 */
export function resolveDockRibbonAccentHex(
  dominantHex: string | null | undefined,
  visualMode: 'light' | 'dark',
): string {
  const fallback =
    visualMode === 'dark' ? DOCK_RIBBON_DEFAULT_DARK_HEX : DOCK_RIBBON_DEFAULT_LIGHT_HEX;
  const rgb = parseHexRgb(dominantHex);
  if (!rgb) {
    return fallback;
  }

  const lab = srgbToOklab(rgb[0], rgb[1], rgb[2]);
  const lch = oklabToOklch(lab.l, lab.a, lab.b);
  if (lch.c < 0.028) {
    return fallback;
  }

  const [h, s, l] = rgbToHsl(rgb[0], rgb[1], rgb[2]);

  if (visualMode === 'dark') {
    // Soft luminous mineral pigment over rgba(26, 25, 29, 0.78) darkroom glass
    const clampedS = Math.max(0.16, Math.min(0.38, s * 0.58));
    const clampedL = Math.max(0.68, Math.min(0.78, l * 0.25 + 0.62));
    const [outR, outG, outB] = hslToRgb(h, clampedS, clampedL);
    return toHex(outR, outG, outB);
  }

  // Deep restrained gallery ink over rgba(255, 255, 255, 0.92) frosted glass
  const isYellowGreenBand = h >= 45 && h <= 105;
  const maxL = isYellowGreenBand ? 0.34 : 0.40;
  const clampedS = Math.max(0.18, Math.min(0.42, s * 0.62));
  const clampedL = Math.max(0.28, Math.min(maxL, l * 0.28 + 0.22));
  const [outR, outG, outB] = hslToRgb(h, clampedS, clampedL);
  return toHex(outR, outG, outB);
}
