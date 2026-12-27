/**
 * Pure geometry and OKLab outpaint backdrop math for the Lockscreen & Wallpaper Studio (WP6).
 * Zero React Native imports so it can be unit-tested directly in Node.
 */

export type WallpaperOutpaintMode = 'oklab-gradient' | 'mirror-frost' | 'obsidian-vignette';
export type WallpaperPreviewOverlayMode = 'magazine-lock' | 'minimal-clock' | 'home-grid' | 'clean';

export interface WallpaperTargetDimensions {
  widthPx: number;
  heightPx: number;
  aspectRatio: number;
}

export interface OutpaintGradientSpec {
  colors: readonly [string, string, string];
  locations: readonly [number, number, number];
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function parseHexRgb(hex: string | null | undefined): [number, number, number] {
  if (typeof hex === 'string' && /^#[0-9a-fA-F]{6}$/.test(hex.trim())) {
    const clean = hex.trim();
    return [
      parseInt(clean.slice(1, 3), 16),
      parseInt(clean.slice(3, 5), 16),
      parseInt(clean.slice(5, 7), 16),
    ];
  }
  return [46, 52, 64];
}

function rgbToHex(r: number, g: number, b: number): string {
  const h = (v: number) => clampByte(v).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`.toUpperCase();
}

function srgbByteToLinear(v: number): number {
  const c = Math.max(0, Math.min(255, v)) / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function linearToSrgbByte(v: number): number {
  const c = Math.max(0, Math.min(1, v));
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return clampByte(s * 255);
}

function rgbToOklab(rgb: [number, number, number]): [number, number, number] {
  const r = srgbByteToLinear(rgb[0]);
  const g = srgbByteToLinear(rgb[1]);
  const b = srgbByteToLinear(rgb[2]);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function oklabToHex(lab: [number, number, number]): string {
  const l_ = lab[0] + 0.3963377774 * lab[1] + 0.2158037573 * lab[2];
  const m_ = lab[0] - 0.1055613458 * lab[1] - 0.0638541728 * lab[2];
  const s_ = lab[0] - 0.0894841775 * lab[1] - 1.291485548 * lab[2];
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  const r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const b = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  return rgbToHex(linearToSrgbByte(r), linearToSrgbByte(g), linearToSrgbByte(b));
}

function mixOklabHex(a: [number, number, number], b: [number, number, number], t: number): string {
  const k = Math.max(0, Math.min(1, t));
  const la = rgbToOklab(a);
  const lb = rgbToOklab(b);
  return oklabToHex([
    la[0] + (lb[0] - la[0]) * k,
    la[1] + (lb[1] - la[1]) * k,
    la[2] + (lb[2] - la[2]) * k,
  ]);
}

/**
 * Extracts a distinct secondary pigment hex from persisted `paletteJson` for richer dual-tone backdrops.
 */
export function extractSecondaryPaletteHex(
  paletteJson: string | null | undefined,
  dominantHex: string | null | undefined,
): string | null {
  if (!paletteJson || typeof paletteJson !== 'string') return null;
  try {
    const parsed = JSON.parse(paletteJson) as unknown;
    if (!Array.isArray(parsed)) return null;
    const primaryNorm = dominantHex?.trim().toUpperCase() ?? null;
    for (const item of parsed) {
      const hex =
        typeof item === 'string'
          ? item
          : item && typeof item === 'object' && typeof (item as { hex?: unknown }).hex === 'string'
            ? (item as { hex: string }).hex
            : null;
      if (hex && /^#[0-9a-fA-F]{6}$/.test(hex.trim())) {
        const norm = hex.trim().toUpperCase();
        if (norm !== primaryNorm) {
          return norm;
        }
      }
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Computes safe native physical wallpaper dimensions matching the device screen aspect ratio,
 * clamped to shortEdge <= 1440px and longEdge <= 3200px to avoid Android Bitmap OOM.
 */
export function computeWallpaperTargetDimensions(
  windowW: number,
  windowH: number,
  pixelRatio: number,
): WallpaperTargetDimensions {
  const safeW = Number.isFinite(windowW) && windowW > 0 ? windowW : 390;
  const safeH = Number.isFinite(windowH) && windowH > 0 ? windowH : 844;
  const portraitW = Math.min(safeW, safeH);
  const portraitH = Math.max(safeW, safeH);
  const dpr = Number.isFinite(pixelRatio) && pixelRatio > 0 ? Math.min(pixelRatio, 4) : 2.75;

  let widthPx = Math.round(portraitW * dpr);
  let heightPx = Math.round(portraitH * dpr);

  const shortLimit = 1440;
  const longLimit = 3200;
  const scaleShort = widthPx > shortLimit ? shortLimit / widthPx : 1;
  const scaleLong = heightPx > longLimit ? longLimit / heightPx : 1;
  const scale = Math.min(scaleShort, scaleLong);

  if (scale < 1) {
    widthPx = Math.round(widthPx * scale);
    heightPx = Math.round(heightPx * scale);
  }

  widthPx = Math.max(360, widthPx);
  heightPx = Math.max(640, heightPx);

  return {
    widthPx,
    heightPx,
    aspectRatio: widthPx / heightPx,
  };
}

/**
 * Computes smooth zero-banding vertical outpaint backdrop stops for landscape/square art
 * placed on a tall portrait phone screen.
 */
export function computeOutpaintBackdropStops(
  dominantHex: string | null | undefined,
  secondaryHex: string | null | undefined,
  mode: WallpaperOutpaintMode,
): OutpaintGradientSpec {
  const primary = parseHexRgb(dominantHex);
  const secondary = parseHexRgb(secondaryHex ?? dominantHex);
  const darkAnchor: [number, number, number] = [10, 11, 14];

  if (mode === 'obsidian-vignette') {
    return {
      colors: [
        rgbToHex(...darkAnchor),
        mixOklabHex(primary, darkAnchor, 0.72),
        rgbToHex(...darkAnchor),
      ],
      locations: [0, 0.5, 1],
    };
  }

  if (mode === 'mirror-frost') {
    return {
      colors: [
        mixOklabHex(primary, darkAnchor, 0.48),
        mixOklabHex(primary, secondary, 0.5),
        mixOklabHex(secondary, darkAnchor, 0.56),
      ],
      locations: [0, 0.52, 1],
    };
  }

  // `oklab-gradient`: velvety perceptually uniform OKLab tone wash
  const midBlend = parseHexRgb(mixOklabHex(primary, secondary, 0.45));
  return {
    colors: [
      mixOklabHex(primary, darkAnchor, 0.34),
      mixOklabHex(midBlend, [22, 24, 30], 0.24),
      mixOklabHex(secondary, darkAnchor, 0.48),
    ],
    locations: [0, 0.48, 1],
  };
}

/**
 * Computes default `contain` vs `cover` zoom factor for fitting an image inside the wallpaper frame.
 */
export function resolveWallpaperBaseScale(
  imageW: number,
  imageH: number,
  frameW: number,
  frameH: number,
): { containWidth: number; containHeight: number; coverScale: number } {
  const safeIW = imageW > 0 ? imageW : frameW;
  const safeIH = imageH > 0 ? imageH : frameH;
  const ratio = safeIW / safeIH;
  const frameRatio = frameW / Math.max(1, frameH);

  let containWidth = frameW;
  let containHeight = frameW / ratio;
  if (containHeight > frameH) {
    containHeight = frameH;
    containWidth = frameH * ratio;
  }

  const coverScale =
    ratio > frameRatio
      ? frameH / Math.max(1, containHeight)
      : frameW / Math.max(1, containWidth);

  return {
    containWidth,
    containHeight,
    coverScale: Math.max(1, coverScale),
  };
}

/**
 * Privacy gate helper: Personal-space assets always require explicit public-exposure confirmation.
 */
export function requiresWallpaperPrivacyWarning(space: 'normal' | 'personal'): boolean {
  return space === 'personal';
}
