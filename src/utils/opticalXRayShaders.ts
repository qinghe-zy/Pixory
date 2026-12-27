/**
 * Pure SkSL shader sources, uniform builders, and O(1) pixel sampling math for the
 * Master Study X-Ray Optical Bench & Live Pixel Eyedropper (WP5).
 *
 * Pure TypeScript core so shader contracts and RGBA sampling math are unit-testable in Node.
 */

import { getSkiaModule, type SkiaRuntimeEffectHandle } from './postcardSkiaRuntime';

export type OpticalXRayMode =
  | 'off'
  | 'notan-2'
  | 'notan-3'
  | 'hue-isolation'
  | 'sobel-edge'
  | 'false-color';

export interface OpticalXRayConfig {
  mode: OpticalXRayMode;
  /** Threshold in `[0.08..0.92]` used by Notan 2/3-value massing. */
  notanThreshold: number;
  /** Band half-width in `[0.06..0.28]` used by Notan 3-value middle-tone separation. */
  notanBand: number;
  /** Target hue in degrees `[0..360]` for Hue Isolation spotlight. */
  targetHueDeg: number;
  /** Half-width hue tolerance in degrees `[8..60]`. */
  hueToleranceDeg: number;
  /** True = white paper / dark ink sketch lines; false = darkroom silver-on-black lines. */
  sobelLightPaper: boolean;
}

export const DEFAULT_OPTICAL_XRAY_CONFIG: OpticalXRayConfig = {
  mode: 'off',
  notanThreshold: 0.48,
  notanBand: 0.16,
  targetHueDeg: 18,
  hueToleranceDeg: 24,
  sobelLightPaper: true,
};

export interface SampledPixelInfo {
  r: number;
  g: number;
  b: number;
  hex: string;
  okL: number;
  okC: number;
  okH: number | null;
}

/**
 * Single-pass SkSL shaders. All accept `uniform shader image;` and `uniform float2 u_resolution;`.
 */
export const XRAY_SKSL_SOURCES: Record<Exclude<OpticalXRayMode, 'off'>, string> = {
  'notan-2': `
uniform shader image;
uniform float2 u_resolution;
uniform float u_threshold;

half4 main(float2 coord) {
  half4 c = image.eval(coord);
  float a = max(float(c.a), 0.0001);
  float3 rgb = clamp(float3(c.rgb) / a, 0.0, 1.0);
  float luma = dot(rgb, float3(0.2126, 0.7152, 0.0722));
  float mask = smoothstep(u_threshold - 0.015, u_threshold + 0.015, luma);
  half3 ink = mix(half3(0.05, 0.05, 0.06), half3(0.96, 0.95, 0.93), mask);
  return half4(ink * c.a, c.a);
}
`,
  'notan-3': `
uniform shader image;
uniform float2 u_resolution;
uniform float u_threshold;
uniform float u_band;

half4 main(float2 coord) {
  half4 c = image.eval(coord);
  float a = max(float(c.a), 0.0001);
  float3 rgb = clamp(float3(c.rgb) / a, 0.0, 1.0);
  float luma = dot(rgb, float3(0.2126, 0.7152, 0.0722));
  float lowCut = max(0.02, u_threshold - u_band);
  float highCut = min(0.98, u_threshold + u_band);
  float m1 = smoothstep(lowCut - 0.015, lowCut + 0.015, luma);
  float m2 = smoothstep(highCut - 0.015, highCut + 0.015, luma);
  half3 darkVal = half3(0.05, 0.05, 0.06);
  half3 midVal = half3(0.50, 0.50, 0.52);
  half3 lightVal = half3(0.96, 0.95, 0.93);
  half3 outCol = mix(darkVal, midVal, m1);
  outCol = mix(outCol, lightVal, m2);
  return half4(outCol * c.a, c.a);
}
`,
  'hue-isolation': `
uniform shader image;
uniform float2 u_resolution;
uniform float u_targetHue;
uniform float u_hueWidth;

float rgbToHueDeg(float3 rgb) {
  float cMax = max(rgb.r, max(rgb.g, rgb.b));
  float cMin = min(rgb.r, min(rgb.g, rgb.b));
  float delta = cMax - cMin;
  if (delta < 0.0001) return -1.0;
  float h = 0.0;
  if (cMax == rgb.r) {
    h = mod((rgb.g - rgb.b) / delta, 6.0);
  } else if (cMax == rgb.g) {
    h = (rgb.b - rgb.r) / delta + 2.0;
  } else {
    h = (rgb.r - rgb.g) / delta + 4.0;
  }
  float deg = h * 60.0;
  return deg < 0.0 ? deg + 360.0 : deg;
}

half4 main(float2 coord) {
  half4 c = image.eval(coord);
  float a = max(float(c.a), 0.0001);
  float3 rgb = clamp(float3(c.rgb) / a, 0.0, 1.0);
  float luma = dot(rgb, float3(0.2126, 0.7152, 0.0722));
  float hue = rgbToHueDeg(rgb);
  float cMax = max(rgb.r, max(rgb.g, rgb.b));
  float cMin = min(rgb.r, min(rgb.g, rgb.b));
  float sat = cMax > 0.001 ? (cMax - cMin) / cMax : 0.0;
  float diff = hue < 0.0 ? 180.0 : abs(hue - u_targetHue);
  diff = min(diff, 360.0 - diff);
  float hueMask = 1.0 - smoothstep(u_hueWidth * 0.65, u_hueWidth, diff);
  float satMask = smoothstep(0.08, 0.22, sat);
  float keep = hueMask * satMask;
  float3 gray = float3(luma * 0.96, luma * 0.96, luma * 0.98);
  return half4(half3(mix(gray, rgb, keep)) * c.a, c.a);
}
`,
  'sobel-edge': `
uniform shader image;
uniform float2 u_resolution;
uniform float u_lightPaper;

float sampleLuma(float2 p) {
  float2 safeP = clamp(p, float2(0.5), max(u_resolution - float2(0.5), float2(0.5)));
  half4 c = image.eval(safeP);
  float a = max(float(c.a), 0.0001);
  float3 rgb = clamp(float3(c.rgb) / a, 0.0, 1.0);
  return dot(rgb, float3(0.2126, 0.7152, 0.0722)) * float(c.a);
}

half4 main(float2 coord) {
  half4 center = image.eval(coord);
  float tl = sampleLuma(coord + float2(-1.0, -1.0));
  float tc = sampleLuma(coord + float2( 0.0, -1.0));
  float tr = sampleLuma(coord + float2( 1.0, -1.0));
  float ml = sampleLuma(coord + float2(-1.0,  0.0));
  float mr = sampleLuma(coord + float2( 1.0,  0.0));
  float bl = sampleLuma(coord + float2(-1.0,  1.0));
  float bc = sampleLuma(coord + float2( 0.0,  1.0));
  float br = sampleLuma(coord + float2( 1.0,  1.0));
  float gx = -tl - 2.0 * ml - bl + tr + 2.0 * mr + br;
  float gy = -tl - 2.0 * tc - tr + bl + 2.0 * bc + br;
  float mag = clamp(length(float2(gx, gy)) * 1.4, 0.0, 1.0);
  float edge = smoothstep(0.14, 0.56, mag);
  half3 darkLine = mix(half3(0.96, 0.95, 0.92), half3(0.08, 0.08, 0.10), edge);
  half3 silverLine = mix(half3(0.05, 0.05, 0.06), half3(0.92, 0.93, 0.95), edge);
  return half4(mix(silverLine, darkLine, u_lightPaper) * center.a, center.a);
}
`,
  'false-color': `
uniform shader image;
uniform float2 u_resolution;

half4 main(float2 coord) {
  half4 c = image.eval(coord);
  float a = max(float(c.a), 0.0001);
  float3 rgb = clamp(float3(c.rgb) / a, 0.0, 1.0);
  float y = dot(rgb, float3(0.2126, 0.7152, 0.0722));
  half3 col = half3(0.22, 0.06, 0.36); // <5% crushed shadows (deep violet)
  if (y >= 0.05 && y < 0.20) {
    col = half3(0.12, 0.34, 0.86);     // 5-20% deep shadow (cool blue)
  } else if (y >= 0.20 && y < 0.38) {
    col = half3(0.18, 0.66, 0.78);     // 20-38% low-mid (cyan)
  } else if (y >= 0.38 && y < 0.58) {
    col = half3(0.24, 0.76, 0.38);     // 38-58% mid-gray / skin safe (green)
  } else if (y >= 0.58 && y < 0.78) {
    col = half3(0.76, 0.78, 0.82);     // 58-78% upper-mid (neutral light gray)
  } else if (y >= 0.78 && y < 0.92) {
    col = half3(0.96, 0.78, 0.18);     // 78-92% highlight rolloff (amber yellow)
  } else if (y >= 0.92) {
    col = half3(0.95, 0.18, 0.22);     // >92% clipped highlight alarm (red)
  }
  return half4(col * c.a, c.a);
}
`,
};

const compiledCache = new Map<Exclude<OpticalXRayMode, 'off'>, SkiaRuntimeEffectHandle | null>();

export function compileOpticalXRayEffect(
  mode: Exclude<OpticalXRayMode, 'off'>,
): SkiaRuntimeEffectHandle | null {
  if (compiledCache.has(mode)) {
    return compiledCache.get(mode) ?? null;
  }
  const mod = getSkiaModule();
  if (!mod?.Skia?.RuntimeEffect?.Make) {
    return null;
  }
  try {
    const effect = mod.Skia.RuntimeEffect.Make(XRAY_SKSL_SOURCES[mode]);
    compiledCache.set(mode, effect ?? null);
    return effect ?? null;
  } catch {
    compiledCache.set(mode, null);
    return null;
  }
}

export function buildOpticalXRayUniforms(
  config: OpticalXRayConfig,
  width: number,
  height: number,
): Record<string, number | number[]> {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  switch (config.mode) {
    case 'notan-2':
      return {
        u_resolution: [safeW, safeH],
        u_threshold: Math.max(0.08, Math.min(0.92, config.notanThreshold)),
      };
    case 'notan-3':
      return {
        u_resolution: [safeW, safeH],
        u_threshold: Math.max(0.12, Math.min(0.88, config.notanThreshold)),
        u_band: Math.max(0.06, Math.min(0.28, config.notanBand)),
      };
    case 'hue-isolation':
      return {
        u_resolution: [safeW, safeH],
        u_targetHue: ((config.targetHueDeg % 360) + 360) % 360,
        u_hueWidth: Math.max(8, Math.min(60, config.hueToleranceDeg)),
      };
    case 'sobel-edge':
      return {
        u_resolution: [safeW, safeH],
        u_lightPaper: config.sobelLightPaper ? 1 : 0,
      };
    case 'false-color':
    default:
      return {
        u_resolution: [safeW, safeH],
      };
  }
}

function srgbToLinearByte(byte: number): number {
  const c = byte / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/**
 * O(1) pixel sampling from a decoded `Uint8ClampedArray` RGBA buffer using normalized `(u, v)`.
 */
export function sampleRgbaBufferColor(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  u: number,
  v: number,
): SampledPixelInfo | null {
  if (!rgba || width <= 0 || height <= 0 || rgba.length < width * height * 4) {
    return null;
  }
  const cu = Math.max(0, Math.min(1, Number.isFinite(u) ? u : 0.5));
  const cv = Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0.5));
  const px = Math.min(width - 1, Math.floor(cu * width));
  const py = Math.min(height - 1, Math.floor(cv * height));
  const off = (py * width + px) * 4;
  const r = rgba[off] ?? 0;
  const g = rgba[off + 1] ?? 0;
  const b = rgba[off + 2] ?? 0;
  const toHex = (n: number) => n.toString(16).padStart(2, '0').toUpperCase();
  const hex = `#${toHex(r)}${toHex(g)}${toHex(b)}`;

  const lr = srgbToLinearByte(r);
  const lg = srgbToLinearByte(g);
  const lb = srgbToLinearByte(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const okL = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const okA = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const okB = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const okC = Math.sqrt(okA * okA + okB * okB);
  const rawHue = okC > 0.015 ? (Math.atan2(okB, okA) * 180) / Math.PI : null;
  const okH = rawHue == null ? null : ((rawHue % 360) + 360) % 360;

  return { r, g, b, hex, okL, okC, okH };
}

export interface RgbLuminanceHistogram {
  bins: number;
  r: number[];
  g: number[];
  b: number[];
  luma: number[];
  maxVal: number;
}

/**
 * Computes normalized RGB + perceptual luminance histograms directly from the 256x256 RGBA buffer.
 */
export function computeRgbLuminanceHistogram(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  bins = 32,
): RgbLuminanceHistogram {
  const safeBins = Math.max(8, Math.min(64, Math.floor(bins)));
  const r = new Array<number>(safeBins).fill(0);
  const g = new Array<number>(safeBins).fill(0);
  const b = new Array<number>(safeBins).fill(0);
  const luma = new Array<number>(safeBins).fill(0);

  const totalPixels = Math.min(width * height, Math.floor(rgba.length / 4));
  if (totalPixels <= 0) {
    return { bins: safeBins, r, g, b, luma, maxVal: 1 };
  }

  for (let i = 0; i < totalPixels; i += 1) {
    const off = i * 4;
    const pr = rgba[off] ?? 0;
    const pg = rgba[off + 1] ?? 0;
    const pb = rgba[off + 2] ?? 0;
    const py = Math.round(0.2126 * pr + 0.7152 * pg + 0.0722 * pb);
    r[Math.min(safeBins - 1, Math.floor((pr / 256) * safeBins))] += 1;
    g[Math.min(safeBins - 1, Math.floor((pg / 256) * safeBins))] += 1;
    b[Math.min(safeBins - 1, Math.floor((pb / 256) * safeBins))] += 1;
    luma[Math.min(safeBins - 1, Math.floor((py / 256) * safeBins))] += 1;
  }

  let maxVal = 1;
  for (let i = 0; i < safeBins; i += 1) {
    if (r[i] > maxVal) maxVal = r[i];
    if (g[i] > maxVal) maxVal = g[i];
    if (b[i] > maxVal) maxVal = b[i];
    if (luma[i] > maxVal) maxVal = luma[i];
  }

  return {
    bins: safeBins,
    r: r.map((v) => v / maxVal),
    g: g.map((v) => v / maxVal),
    b: b.map((v) => v / maxVal),
    luma: luma.map((v) => v / maxVal),
    maxVal,
  };
}
