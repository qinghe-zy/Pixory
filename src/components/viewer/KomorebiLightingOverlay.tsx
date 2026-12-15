import { LinearGradient } from 'expo-linear-gradient';
import { memo, useEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useDerivedValue,
  useFrameCallback,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Defs, Ellipse, RadialGradient, Stop } from 'react-native-svg';

import type { ExhibitionSceneMode } from '../../services/mediaExperiencePreferences';
import {
  compileKomorebiEffect,
  isKomorebiLightScene,
  type KomorebiLightMode,
} from '../../utils/komorebiShaders';
import { getSkiaModule, isSkiaRuntimeEffectAvailable } from '../../utils/postcardSkiaRuntime';

export interface KomorebiLightingOverlayProps {
  sceneMode: ExhibitionSceneMode;
  width: number;
  height: number;
  active: boolean;
}

const FRAME_THROTTLE_MS = 38; // ~26fps throttle for low sustained desk-frame thermals

/**
 * Track A: Skia 0.5x half-resolution scaled RuntimeEffect shader (75% less pixel fill rate + ~26fps throttle).
 */
const SkiaKomorebiCanvas = memo(function SkiaKomorebiCanvas({
  mode,
  width,
  height,
  active,
}: {
  mode: KomorebiLightMode;
  width: number;
  height: number;
  active: boolean;
}) {
  const reducedMotion = useReducedMotion();
  const effect = useMemo(() => compileKomorebiEffect(mode), [mode]);
  const skiaMod = getSkiaModule();

  const halfW = Math.max(64, Math.round(width * 0.5));
  const halfH = Math.max(64, Math.round(height * 0.5));

  const timeSV = useSharedValue(0);
  const accumMsSV = useSharedValue(0);

  const shouldRun = active && !reducedMotion && Boolean(effect);
  const frameCallback = useFrameCallback((info) => {
    const dt = info.timeSincePreviousFrame ?? 16;
    accumMsSV.value += dt;
    if (accumMsSV.value >= FRAME_THROTTLE_MS) {
      timeSV.value += accumMsSV.value * 0.001;
      accumMsSV.value = 0;
    }
  }, false);

  // Dynamically start/stop Reanimated v4 frameCallback so background/suspend consumes 0 GPU cycles
  useEffect(() => {
    frameCallback.setActive(shouldRun);
    return () => {
      frameCallback.setActive(false);
    };
  }, [frameCallback, shouldRun]);

  const uniforms = useDerivedValue(() => ({
    u_resolution: [halfW, halfH],
    u_time: timeSV.value,
  }));

  if (!effect || !skiaMod?.Canvas || !skiaMod.Fill || !skiaMod.Shader) {
    return null;
  }

  const SkiaCanvas = skiaMod.Canvas;
  const SkiaFill = skiaMod.Fill;
  const SkiaShader = skiaMod.Shader;

  return (
    <View pointerEvents="none" style={styles.halfScaleContainer}>
      <SkiaCanvas
        style={{
          width: halfW,
          height: halfH,
          transform: [{ scale: 2 }],
        }}
      >
        <SkiaFill>
          <SkiaShader source={effect} uniforms={uniforms} />
        </SkiaFill>
      </SkiaCanvas>
    </View>
  );
});

/**
 * Track B: Graceful Reanimated + SVG fallback when running on legacy OTA clients without Skia.
 */
const FallbackKomorebiLayer = memo(function FallbackKomorebiLayer({
  mode,
  width,
  height,
  active,
}: {
  mode: KomorebiLightMode;
  width: number;
  height: number;
  active: boolean;
}) {
  const reducedMotion = useReducedMotion();
  const sway = useSharedValue(0);

  useEffect(() => {
    cancelAnimation(sway);
    if (!active || reducedMotion) {
      sway.value = 0;
      return;
    }
    sway.value = withRepeat(
      withTiming(1, {
        duration: mode === 'komorebi-rain' ? 5200 : 7600,
        easing: Easing.inOut(Easing.sin),
      }),
      -1,
      true,
    );
    return () => {
      cancelAnimation(sway);
    };
  }, [active, mode, reducedMotion, sway]);

  const driftStyle = useAnimatedStyle(() => {
    const t = sway.value;
    if (mode === 'komorebi-sun') {
      return {
        transform: [
          { translateX: (t - 0.5) * 18 },
          { translateY: (t - 0.5) * 10 },
          { rotate: '-28deg' },
        ],
      };
    }
    if (mode === 'komorebi-leaves') {
      return {
        transform: [
          { translateX: (t - 0.5) * 16 },
          { translateY: (0.5 - t) * 12 },
          { scale: 1 + t * 0.03 },
        ],
      };
    }
    return {
      transform: [{ translateY: t * 28 }],
    };
  });

  if (mode === 'komorebi-sun') {
    return (
      <Animated.View pointerEvents="none" style={[styles.oversizedWrap, driftStyle]}>
        <LinearGradient
          colors={[
            'rgba(255, 224, 162, 0)',
            'rgba(255, 224, 162, 0.16)',
            'rgba(255, 224, 162, 0.02)',
            'rgba(255, 224, 162, 0.19)',
            'rgba(255, 224, 162, 0.01)',
            'rgba(255, 224, 162, 0.15)',
            'rgba(255, 224, 162, 0)',
          ]}
          end={{ x: 1, y: 0.5 }}
          locations={[0, 0.18, 0.34, 0.5, 0.66, 0.82, 1]}
          start={{ x: 0, y: 0.5 }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
    );
  }

  if (mode === 'komorebi-leaves') {
    return (
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, driftStyle]}>
        <Svg height={height} width={width}>
          <Defs>
            <RadialGradient cx="50%" cy="50%" id="leafDapple" r="50%">
              <Stop offset="0" stopColor="#FFF0C8" stopOpacity="0.22" />
              <Stop offset="0.65" stopColor="#FFE8B0" stopOpacity="0.06" />
              <Stop offset="1" stopColor="#FFE8B0" stopOpacity="0" />
            </RadialGradient>
          </Defs>
          <Ellipse cx={width * 0.28} cy={height * 0.26} fill="url(#leafDapple)" rx={width * 0.26} ry={height * 0.14} />
          <Ellipse cx={width * 0.68} cy={height * 0.42} fill="url(#leafDapple)" rx={width * 0.28} ry={height * 0.16} />
          <Ellipse cx={width * 0.38} cy={height * 0.70} fill="url(#leafDapple)" rx={width * 0.30} ry={height * 0.15} />
        </Svg>
      </Animated.View>
    );
  }

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <LinearGradient
        colors={['rgba(18, 28, 44, 0.16)', 'rgba(18, 28, 44, 0.06)', 'rgba(12, 18, 30, 0.18)']}
        style={StyleSheet.absoluteFill}
      />
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, driftStyle]}>
        <LinearGradient
          colors={[
            'rgba(180, 210, 245, 0)',
            'rgba(180, 210, 245, 0.10)',
            'rgba(180, 210, 245, 0)',
          ]}
          end={{ x: 0.2, y: 1 }}
          start={{ x: 0.15, y: 0 }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
    </View>
  );
});

/**
 * Dual-track natural lighting overlay for AmbientExhibitionModal:
 * - Completely unmounted in `classic` and `minimal-clock` modes (WP4 thermal guardrail).
 * - Uses 0.5x half-resolution ~26fps SkSL shader when Skia is present; falls back cleanly on OTA.
 */
export const KomorebiLightingOverlay = memo(function KomorebiLightingOverlay({
  sceneMode,
  width,
  height,
  active,
}: KomorebiLightingOverlayProps) {
  if (!isKomorebiLightScene(sceneMode) || width <= 0 || height <= 0) {
    return null;
  }

  const canUseSkia = isSkiaRuntimeEffectAvailable() && compileKomorebiEffect(sceneMode) !== null;
  if (canUseSkia) {
    return <SkiaKomorebiCanvas active={active} height={height} mode={sceneMode} width={width} />;
  }

  return <FallbackKomorebiLayer active={active} height={height} mode={sceneMode} width={width} />;
});

const styles = StyleSheet.create({
  halfScaleContainer: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    zIndex: 4,
  },
  oversizedWrap: {
    height: '160%',
    left: '-30%',
    position: 'absolute',
    top: '-30%',
    width: '160%',
    zIndex: 4,
  },
});
