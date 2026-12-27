import { LinearGradient } from 'expo-linear-gradient';
import { createElement, memo, useEffect, useMemo, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Line, Path } from 'react-native-svg';

import type { PixorySpace } from '../../database';
import { colors } from '../../design/tokens';
import {
  getSkiaModule,
  isSkiaRuntimeEffectAvailable,
} from '../../utils/postcardSkiaRuntime';

export interface AboutEditorialPalette {
  isDark: boolean;
  paperBase: string;
  paperTopLeft: string;
  paperCenter: string;
  paperBottomRight: string;
  paperTicketBg: string;
  paperMountBg: string;
  inkTitle: string;
  inkPrimary: string;
  inkSecondary: string;
  inkTertiary: string;
  inkMuted: string;
  hairline: string;
  hairlineStrong: string;
  cinnabar: string;
  cinnabarMuted: string;
  cinnabarSoft: string;
  spineShadowStart: string;
  spineShadowMid: string;
  spineCrease: string;
  stickyBackdrop: string;
}

export function getAboutEditorialPalette(space: PixorySpace): AboutEditorialPalette {
  if (space === 'personal') {
    return {
      isDark: true,
      paperBase: '#131316',
      paperTopLeft: '#17171A',
      paperCenter: '#131316',
      paperBottomRight: '#101012',
      paperTicketBg: '#19191D',
      paperMountBg: '#111114',
      inkTitle: colors.list.darkroomInk,
      inkPrimary: '#ECE8DF',
      inkSecondary: 'rgba(244, 241, 234, 0.72)',
      inkTertiary: 'rgba(244, 241, 234, 0.48)',
      inkMuted: 'rgba(244, 241, 234, 0.30)',
      hairline: 'rgba(244, 241, 234, 0.09)',
      hairlineStrong: 'rgba(244, 241, 234, 0.18)',
      cinnabar: '#C8604C',
      cinnabarMuted: 'rgba(200, 96, 76, 0.68)',
      cinnabarSoft: 'rgba(200, 96, 76, 0.16)',
      spineShadowStart: 'rgba(0, 0, 0, 0.36)',
      spineShadowMid: 'rgba(0, 0, 0, 0.10)',
      spineCrease: 'rgba(244, 241, 234, 0.06)',
      stickyBackdrop: 'rgba(19, 19, 22, 0.88)',
    };
  }

  return {
    isDark: false,
    paperBase: '#F5F1E8',
    paperTopLeft: '#F8F5EE',
    paperCenter: '#F5F1E8',
    paperBottomRight: '#EFEAE0',
    paperTicketBg: '#FAF7F0',
    paperMountBg: '#EAE4D8',
    inkTitle: colors.list.inkPrimary,
    inkPrimary: colors.list.inkBody,
    inkSecondary: '#5B5955',
    inkTertiary: '#85817A',
    inkMuted: '#ADA89F',
    hairline: 'rgba(24, 24, 27, 0.08)',
    hairlineStrong: 'rgba(24, 24, 27, 0.18)',
    cinnabar: colors.list.terracotta,
    cinnabarMuted: 'rgba(184, 80, 60, 0.72)',
    cinnabarSoft: colors.list.terracottaSoft,
    spineShadowStart: 'rgba(72, 58, 42, 0.065)',
    spineShadowMid: 'rgba(72, 58, 42, 0.018)',
    spineCrease: 'rgba(72, 58, 42, 0.055)',
    stickyBackdrop: 'rgba(245, 241, 232, 0.88)',
  };
}

const TILE_SIZE = 512;

/**
 * Toroidally seamless 512x512 cotton-rag / Echizen-washi archival paper shader.
 * Baked ONCE offscreen into an SkImage per space so scrolling pays ~0 GPU shader cost:
 * - Layer 1: High-frequency cold-press micro-tooth (±1.1% restrained luminance)
 * - Layer 2: Soft organic deckle/felt undulation (±0.55%)
 * - Layer 3: Sparse anisotropic kozo/cotton silk fibers (< 4% coverage)
 * - Layer 4: Subtle 8-bit OLED dithering grain to eliminate dark-mode gradient banding
 */
const ARCHIVAL_PAPER_TILE_SKSL = `
uniform float2 u_size;
uniform float u_isDark;

float hash21(float2 p) {
  p = fract(p * float2(127.1, 311.7));
  p += dot(p, p + 34.53);
  return fract(p.x * p.y);
}

float periodicNoise(float2 uv, float period) {
  float2 p = uv * period;
  float2 i = floor(p);
  float2 f = fract(p);
  float2 u = f * f * (3.0 - 2.0 * f);

  float2 i00 = mod(i, period);
  float2 i10 = mod(i + float2(1.0, 0.0), period);
  float2 i01 = mod(i + float2(0.0, 1.0), period);
  float2 i11 = mod(i + float2(1.0, 1.0), period);

  float a = hash21(i00);
  float b = hash21(i10);
  float c = hash21(i01);
  float d = hash21(i11);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float periodicFiber(float2 uv, float freqX, float freqY, float seed) {
  float2 p = float2(uv.x * freqX, uv.y * freqY);
  float2 i = floor(p);
  float2 f = fract(p);
  float2 u = f * f * (3.0 - 2.0 * f);

  float2 per = float2(freqX, freqY);
  float a = hash21(mod(i, per) + seed);
  float b = hash21(mod(i + float2(1.0, 0.0), per) + seed);
  float c = hash21(mod(i + float2(0.0, 1.0), per) + seed);
  float d = hash21(mod(i + float2(1.0, 1.0), per) + seed);
  float n = mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  return smoothstep(0.84, 0.96, n);
}

half4 main(float2 fragCoord) {
  float2 uv = fragCoord / max(u_size, float2(1.0, 1.0));

  float microTooth = periodicNoise(uv, 128.0) - 0.5;
  float fineTooth = periodicNoise(uv, 64.0) - 0.5;
  float feltWave = periodicNoise(uv, 12.0) - 0.5;
  float dither = hash21(floor(fragCoord)) - 0.5;

  // Dual-axis sparse organic cotton/kozo fibers
  float fiberA = periodicFiber(uv, 18.0, 116.0, 11.3);
  float fiberB = periodicFiber(uv, 108.0, 20.0, 47.9);
  float fiberMask = clamp(fiberA * 0.65 + fiberB * 0.55, 0.0, 1.0);

  if (u_isDark > 0.5) {
    // Deep charcoal obsidian cotton card with anti-banding micro-dither
    float lum = 0.011 * microTooth + 0.007 * fineTooth + 0.004 * feltWave + 0.005 * dither;
    float3 base = float3(0.075, 0.075, 0.086) + float3(lum, lum * 0.98, lum * 0.94);
    float3 fiberCol = float3(0.22, 0.21, 0.19);
    float3 rgb = mix(base, fiberCol, fiberMask * 0.045);
    return half4(clamp(rgb, 0.0, 1.0), 1.0);
  }

  // Warm Takeo ivory cotton archival paper
  float lum = 0.014 * microTooth + 0.008 * fineTooth + 0.006 * feltWave + 0.003 * dither;
  float3 base = float3(0.961, 0.945, 0.910) + float3(lum, lum * 0.96, lum * 0.88);
  float3 warmFiber = float3(0.76, 0.71, 0.63);
  float3 rgb = mix(base, warmFiber, fiberMask * 0.048);
  return half4(clamp(rgb, 0.0, 1.0), 1.0);
}
`;

interface SkiaOffscreenSurface {
  getCanvas?: () => {
    drawRect?: (rect: unknown, paint: unknown) => void;
    drawPaint?: (paint: unknown) => void;
  };
  flush?: () => void;
  makeImageSnapshot?: () => unknown;
  dispose?: () => void;
}

interface SkiaExtendedApi {
  Paint?: () => {
    setShader?: (shader: unknown) => void;
    dispose?: () => void;
  };
  XYWHRect?: (x: number, y: number, w: number, h: number) => unknown;
  Surface?: {
    MakeOffscreen?: (width: number, height: number) => SkiaOffscreenSurface | null;
  };
  RuntimeEffect?: {
    Make: (sksl: string) => { makeShader?: (uniforms: number[]) => unknown } | null;
  };
}

// Module-level cache: baked at most once per space, reused cleanly across re-entries
const bakedTileBySpace = new Map<PixorySpace, unknown>();
let cachedPaperEffect: { makeShader?: (uniforms: number[]) => unknown } | null | undefined;

function getOrBakePaperTileImage(space: PixorySpace): unknown | null {
  if (bakedTileBySpace.has(space)) {
    return bakedTileBySpace.get(space) ?? null;
  }
  if (!isSkiaRuntimeEffectAvailable()) {
    return null;
  }
  const mod = getSkiaModule();
  const skiaApi = mod?.Skia as SkiaExtendedApi | undefined;
  if (!skiaApi?.RuntimeEffect?.Make || !skiaApi?.Surface?.MakeOffscreen || !skiaApi?.Paint) {
    return null;
  }

  try {
    if (cachedPaperEffect === undefined) {
      cachedPaperEffect = skiaApi.RuntimeEffect.Make(ARCHIVAL_PAPER_TILE_SKSL) ?? null;
    }
    if (!cachedPaperEffect?.makeShader) {
      return null;
    }

    const surface = skiaApi.Surface.MakeOffscreen(TILE_SIZE, TILE_SIZE);
    if (!surface) {
      return null;
    }

    const paint = skiaApi.Paint();
    const shader = cachedPaperEffect.makeShader([TILE_SIZE, TILE_SIZE, space === 'personal' ? 1 : 0]) as
      | { dispose?: () => void }
      | null;
    try {
      paint.setShader?.(shader);
      const canvas = surface.getCanvas?.();
      if (canvas?.drawPaint) {
        canvas.drawPaint(paint);
      } else if (canvas?.drawRect && skiaApi.XYWHRect) {
        canvas.drawRect(skiaApi.XYWHRect(0, 0, TILE_SIZE, TILE_SIZE), paint);
      }
      surface.flush?.();
      const snapshot = surface.makeImageSnapshot?.() ?? null;
      if (snapshot) {
        bakedTileBySpace.set(space, snapshot);
      }
      return snapshot;
    } finally {
      shader?.dispose?.();
      paint.dispose?.();
      surface.dispose?.();
    }
  } catch {
    return null;
  }
}

interface AboutArchivalPaperProps {
  space: PixorySpace;
  scrollY: SharedValue<number>;
  topInset?: number;
  bottomInset?: number;
  skipEntrance?: boolean;
}

/**
 * Bespoke viewport-fixed archival cotton paper background:
 * - Viewport-fixed (`StyleSheet.absoluteFill`) so tall expanded timelines never exceed 4096px GPU limits.
 * - Offscreen-baked 512x512 seamless cotton-fiber SkImage scrolled via `ImageShader` offset (~0 GPU cost).
 * - Native 1x north-window daylight wash, left book-spine crease shadow, and razor-sharp 0.5dp folio marks.
 * - Graceful pure RN + SVG fallback on legacy OTA builds without the Skia binary.
 */
export const AboutArchivalPaper = memo(function AboutArchivalPaper({
  space,
  scrollY,
  topInset = 0,
  bottomInset = 0,
  skipEntrance = false,
}: AboutArchivalPaperProps) {
  const { width, height } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const palette = useMemo(() => getAboutEditorialPalette(space), [space]);
  const skiaMod = getSkiaModule();
  const [bakedTile, setBakedTile] = useState<unknown | null>(() => getOrBakePaperTileImage(space));

  // Single-shot warm morning window sunbeam sweep across paper on initial open (zero idle cost after finish)
  const sunbeamSV = useSharedValue(skipEntrance || reducedMotion ? 1 : 0);

  useEffect(() => {
    setBakedTile(getOrBakePaperTileImage(space));
  }, [space]);

  useEffect(() => {
    if (skipEntrance || reducedMotion) {
      sunbeamSV.value = 1;
      return;
    }
    sunbeamSV.value = 0;
    sunbeamSV.value = withTiming(1, {
      duration: 1050,
      easing: Easing.out(Easing.cubic),
    });
  }, [reducedMotion, skipEntrance, space, sunbeamSV]);

  const sunbeamStyle = useAnimatedStyle(() => {
    const t = sunbeamSV.value;
    if (t <= 0.001 || t >= 0.999) {
      return { opacity: 0 };
    }
    const tx = interpolate(t, [0, 1], [-width * 0.9, width * 1.15]);
    const opacity = interpolate(t, [0, 0.22, 0.72, 1], [0, 0.85, 0.55, 0], Extrapolation.CLAMP);
    return {
      opacity,
      transform: [{ translateX: tx }, { rotateZ: '22deg' }],
    };
  });

  const tileOffsetY = useDerivedValue(() => {
    const modOffset = scrollY.value % TILE_SIZE;
    return modOffset >= 0 ? -modOffset : -(modOffset + TILE_SIZE);
  });

  const canRenderSkiaTile = Boolean(
    bakedTile &&
    skiaMod?.Canvas &&
    skiaMod.Rect &&
    skiaMod.ImageShader &&
    width > 0 &&
    height > 0,
  );

  // Fallback static organic fiber strokes when Skia native binary is absent
  const fallbackFibers = useMemo(
    () => [
      { d: `M ${width * 0.18} ${height * 0.14} q 14 -4 26 3`, o: 0.045 },
      { d: `M ${width * 0.72} ${height * 0.22} q -12 5 -22 1`, o: 0.04 },
      { d: `M ${width * 0.31} ${height * 0.41} q 18 3 31 -4`, o: 0.038 },
      { d: `M ${width * 0.84} ${height * 0.55} q -15 -3 -24 6`, o: 0.042 },
      { d: `M ${width * 0.22} ${height * 0.73} q 16 -5 28 2`, o: 0.04 },
      { d: `M ${width * 0.64} ${height * 0.86} q -14 4 -26 -2`, o: 0.036 },
    ],
    [width, height],
  );

  const fiberStrokeColor = palette.isDark ? '#F4F1EA' : '#7A6B57';
  const markColor = palette.isDark ? 'rgba(244, 241, 234, 0.075)' : 'rgba(58, 48, 36, 0.075)';

  return (
    <View pointerEvents="none" style={[styles.root, { backgroundColor: palette.paperBase }]}>
      {/* Layer 1: Seamless 512x512 offscreen-baked cotton-paper tile scrolled smoothly via ImageShader */}
      {bakedTile && skiaMod?.Canvas && skiaMod.Rect && skiaMod.ImageShader && width > 0 && height > 0
        ? createElement(
            skiaMod.Canvas,
            { style: StyleSheet.absoluteFill },
            createElement(
              skiaMod.Rect,
              { x: 0, y: 0, width, height },
              createElement(skiaMod.ImageShader, {
                image: bakedTile,
                fit: 'none',
                tx: 'repeat',
                ty: 'repeat',
                x: 0,
                y: tileOffsetY,
                width: TILE_SIZE,
                height: TILE_SIZE,
              }),
            ),
          )
        : null}

      {/* Layer 2: 1x native north-window diagonal daylight wash (ultra-subtle < 3% tonal shift) */}
      <LinearGradient
        colors={
          palette.isDark
            ? ['rgba(255, 250, 240, 0.025)', 'rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0.14)']
            : ['rgba(255, 253, 248, 0.34)', 'rgba(245, 241, 232, 0.0)', 'rgba(186, 172, 148, 0.11)']
        }
        end={{ x: 0.92, y: 0.96 }}
        locations={[0, 0.52, 1]}
        start={{ x: 0.06, y: 0.04 }}
        style={StyleSheet.absoluteFill}
      />

      {/* Layer 2.5: Single-shot warm morning window sunbeam sweep across the cotton paper on open */}
      <Animated.View pointerEvents="none" style={[styles.sunbeamBand, sunbeamStyle]}>
        <LinearGradient
          colors={
            palette.isDark
              ? ['transparent', 'rgba(232, 214, 184, 0.12)', 'transparent']
              : ['transparent', 'rgba(255, 252, 240, 0.62)', 'transparent']
          }
          end={{ x: 1, y: 0.5 }}
          start={{ x: 0, y: 0.5 }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>

      {/* Layer 3: 1x native left book-spine flat-open fold shadow */}
      <LinearGradient
        colors={[palette.spineShadowStart, palette.spineShadowMid, 'transparent']}
        end={{ x: 1, y: 0.5 }}
        locations={[0, 0.45, 1]}
        start={{ x: 0, y: 0.5 }}
        style={styles.spineShadow}
      />
      <View style={[styles.spineCrease, { backgroundColor: palette.spineCrease }]} />

      {/* Layer 4: 1x razor-sharp blind-debossed folio registration marks (+ OTA fallback fibers) */}
      {width > 0 && height > 0 ? (
        <Svg height={height} style={StyleSheet.absoluteFill} width={width}>
          {/* Top-left & top-right subtle editorial registration corner ticks below status bar */}
          <Line stroke={markColor} strokeWidth={0.5} x1={22} x2={34} y1={topInset + 8} y2={topInset + 8} />
          <Line stroke={markColor} strokeWidth={0.5} x1={width - 34} x2={width - 22} y1={topInset + 8} y2={topInset + 8} />

          {/* Bottom-left & bottom-right subtle editorial registration corner ticks above nav bar */}
          <Line stroke={markColor} strokeWidth={0.5} x1={22} x2={34} y1={height - bottomInset - 12} y2={height - bottomInset - 12} />
          <Line stroke={markColor} strokeWidth={0.5} x1={width - 34} x2={width - 22} y1={height - bottomInset - 12} y2={height - bottomInset - 12} />

          {!canRenderSkiaTile
            ? fallbackFibers.map((fiber, idx) => (
                <Path
                  d={fiber.d}
                  fill="none"
                  key={idx}
                  opacity={fiber.o}
                  stroke={fiberStrokeColor}
                  strokeLinecap="round"
                  strokeWidth={0.75}
                />
              ))
            : null}
        </Svg>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFillObject,
    overflow: 'hidden',
  },
  spineShadow: {
    bottom: 0,
    left: 0,
    position: 'absolute',
    top: 0,
    width: 18,
  },
  spineCrease: {
    bottom: 0,
    left: 11,
    position: 'absolute',
    top: 0,
    width: StyleSheet.hairlineWidth,
  },
  sunbeamBand: {
    bottom: -140,
    left: 0,
    position: 'absolute',
    top: -140,
    width: 190,
  },
});
