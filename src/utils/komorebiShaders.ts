/**
 * SkSL RuntimeEffect shaders for "木漏日 (Komorebi)" natural lighting overlays
 * and time-of-day mood scoring.
 *
 * WP4 Guardrail #4:
 * - Strict float literals (`0.0`, `1.0`, `2.0`) everywhere in SkSL so Skia's strict compiler
 *   never rejects implicit int->float conversions.
 * - Safe try/catch compilation with cached handles; returns `null` cleanly on legacy OTA
 *   clients or compiler rejection so `KomorebiLightingOverlay` silently falls back to Track B.
 */

import type { ExhibitionSceneMode } from '../services/mediaExperiencePreferences';
import { getSkiaModule, isSkiaRuntimeEffectAvailable, type SkiaRuntimeEffectHandle } from './postcardSkiaRuntime';

export type KomorebiLightMode = 'komorebi-sun' | 'komorebi-leaves' | 'komorebi-rain';
export type TimeOfDayMood = 'morning' | 'afternoon' | 'dusk' | 'night';

export const KOMOREBI_SHADER_SOURCES: Record<KomorebiLightMode, string> = {
  // Venetian blinds / late-afternoon 4pm golden slanted light with subtle warm-cool edge dispersion
  'komorebi-sun': `
uniform float2 u_resolution;
uniform float u_time;

half4 main(float2 fragCoord) {
  float2 uv = fragCoord / max(u_resolution, float2(1.0, 1.0));
  float drift = sin(u_time * 0.22) * 0.035 + u_time * 0.008;
  float diag = uv.x * 0.62 + uv.y * 0.86 + drift;

  // Soft diagonal window slats with gentle dispersion shift between warm gold and cool edge
  float slatR = smoothstep(0.32, 0.76, sin((diag + 0.006) * 14.5) * 0.5 + 0.5);
  float slatG = smoothstep(0.34, 0.78, sin(diag * 14.5) * 0.5 + 0.5);
  float slatB = smoothstep(0.36, 0.80, sin((diag - 0.006) * 14.5) * 0.5 + 0.5);

  // Soft window aperture envelope (stronger upper-left to lower-right)
  float env = smoothstep(1.35, 0.12, length((uv - float2(0.38, 0.36)) * float2(1.0, 0.9)));
  float warmShadow = (1.0 - slatG) * 0.14 * env;

  float3 lightCol = float3(1.0 * slatR, 0.90 * slatG, 0.70 * slatB);
  float alpha = clamp(slatG * 0.21 * env + warmShadow * 0.35, 0.0, 0.28);
  float3 finalRgb = mix(float3(0.08, 0.06, 0.04), lightCol, slatG);
  return half4(finalRgb * alpha, alpha);
}
`,

  // Dappled tree leaves swaying gently in breeze (2-octave smooth value noise)
  'komorebi-leaves': `
uniform float2 u_resolution;
uniform float u_time;

float hash21(float2 p) {
  p = fract(p * float2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(float2 p) {
  float2 i = floor(p);
  float2 f = fract(p);
  float2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + float2(1.0, 0.0));
  float c = hash21(i + float2(0.0, 1.0));
  float d = hash21(i + float2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

half4 main(float2 fragCoord) {
  float2 uv = fragCoord / max(u_resolution, float2(1.0, 1.0));
  float swayX = sin(u_time * 0.34 + uv.y * 2.4) * 0.14;
  float swayY = cos(u_time * 0.26 + uv.x * 2.1) * 0.10;
  float2 p = uv * float2(4.4, 5.2) + float2(swayX, swayY);

  float n1 = vnoise(p);
  float n2 = vnoise(p * 2.05 + float2(1.7, -0.9) + float2(swayX * 0.5, -swayY * 0.5));
  float canopy = n1 * 0.65 + n2 * 0.35;

  // Dappled sunlight spots vs soft leaf shade
  float dapple = smoothstep(0.56, 0.80, canopy);
  float shade = smoothstep(0.46, 0.18, canopy);
  float vig = smoothstep(1.25, 0.20, length(uv - float2(0.46, 0.44)));

  float3 spotCol = float3(1.0, 0.94, 0.78);
  float3 leafCol = float3(0.07, 0.09, 0.07);
  float spotA = dapple * 0.18 * vig;
  float shadeA = shade * 0.13;
  float totalA = clamp(spotA + shadeA, 0.0, 0.26);
  float3 mixed = mix(leafCol, spotCol, clamp(spotA / max(totalA, 0.001), 0.0, 1.0));
  return half4(mixed * totalA, totalA);
}
`,

  // Rainy evening window: muted cool ambient veil with sparse refracted droplets gliding slowly
  'komorebi-rain': `
uniform float2 u_resolution;
uniform float u_time;

float hash11(float n) {
  return fract(sin(n * 91.3458) * 47453.5453);
}

half4 main(float2 fragCoord) {
  float2 uv = fragCoord / max(u_resolution, float2(1.0, 1.0));
  float cols = 10.0;
  float colId = floor(uv.x * cols);
  float colX = fract(uv.x * cols) - 0.5;
  float seed = hash11(colId + 17.0);

  float speed = 0.065 + seed * 0.055;
  float yCycle = fract(uv.y * 1.4 - u_time * speed + seed * 3.7);
  float dropMask = smoothstep(0.06, 0.0, abs(colX - (seed - 0.5) * 0.4))
                 * smoothstep(0.18, 0.0, yCycle)
                 * smoothstep(0.0, 0.025, yCycle);

  float coolTint = 0.07 + 0.05 * (1.0 - uv.y);
  float streak = dropMask * 0.16;
  float alpha = clamp(coolTint + streak, 0.0, 0.24);
  float3 rgb = mix(float3(0.07, 0.10, 0.15), float3(0.76, 0.86, 0.98), clamp(streak / max(alpha, 0.001), 0.0, 1.0));
  return half4(rgb * alpha, alpha);
}
`,
};

const compiledEffectCache = new Map<KomorebiLightMode, SkiaRuntimeEffectHandle | null>();

export function isKomorebiLightScene(mode: ExhibitionSceneMode): mode is KomorebiLightMode {
  return mode === 'komorebi-sun' || mode === 'komorebi-leaves' || mode === 'komorebi-rain';
}

export function compileKomorebiEffect(mode: KomorebiLightMode): SkiaRuntimeEffectHandle | null {
  if (compiledEffectCache.has(mode)) {
    return compiledEffectCache.get(mode) ?? null;
  }
  if (!isSkiaRuntimeEffectAvailable()) {
    return null;
  }
  const mod = getSkiaModule();
  if (!mod?.Skia?.RuntimeEffect?.Make) {
    return null;
  }
  try {
    const effect = mod.Skia.RuntimeEffect.Make(KOMOREBI_SHADER_SOURCES[mode]);
    compiledEffectCache.set(mode, effect ?? null);
    return effect ?? null;
  } catch {
    compiledEffectCache.set(mode, null);
    return null;
  }
}

export function computeTimeOfDayMood(hour: number): TimeOfDayMood {
  const h = ((Math.floor(Number.isFinite(hour) ? hour : 12) % 24) + 24) % 24;
  if (h >= 6 && h < 10) return 'morning';
  if (h >= 10 && h < 16) return 'afternoon';
  if (h >= 16 && h < 20) return 'dusk';
  return 'night';
}
