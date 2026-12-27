import { LinearGradient } from 'expo-linear-gradient';
import { createElement, memo, useCallback, useEffect, useMemo, useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  runOnUI,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { typography } from '../../design/tokens';
import {
  getSkiaModule,
  isSkiaRuntimeEffectAvailable,
  type SkiaRuntimeEffectHandle,
  type SkiaRuntimeModule,
} from '../../utils/postcardSkiaRuntime';
import { DraggableBadge } from '../common/DraggableBadge';
import type { RootTabKey } from '../BottomTabBar';
import { TabBarGlyph } from './TabBarGlyph';
import { TabBarSeamBackdrop } from './TabBarSeamBackdrop';
import {
  clampFlingSlotVelocity,
  computeLiquidLensKinematics,
  CONVERGENCE_POS_EPS,
  CONVERGENCE_VEL_EPS,
  dampingLevelToCode,
  resolveFlingTier,
  resolveGlideTargetSlot,
  stepShellRecoil,
  stepViscoelasticBounceWall,
  TAB_COUNT,
} from './tabBarPhysics';
import {
  SHARED_TRACK_PADDING_X,
  TAB_ITEMS,
  type TabBarVariantProps,
} from './tabBarShared';
import { usePhysicsFrameLoop } from './usePhysicsFrameLoop';
import { useTabBarController } from './useTabBarController';
import { useTabBarTilt } from './useTabBarTilt';

// Sole compact rounded floating glass capsule in the 6-style family
const LIQUID_BAR_HEIGHT = 56;
const LIQUID_BAR_RADIUS = 26;
const LIQUID_EXTRA_SIDE_MARGIN_DP = 8; // 14 + 8 = 22dp compact side inset
const LENS_BASE_HEIGHT = 46;
const LENS_RADIUS = 22;
// 16dp outer canvas bleed accommodates bold smin meniscus pulls & press 1.06x float with zero clipping
const CANVAS_BLEED_DP = 16;

let loggedLiquidBranchOnce = false;

/**
 * Direct Analytical Liquid Glass SkSL shader:
 * - ZERO saveLayer, ZERO offscreen image sampling, ZERO 0.001-alpha anchor rect, ZERO sampleRadius=0 limit!
 * - Evaluates at full physical pixel sharpness on Android 2.75x/3x DPR (zero blur, zero speckles/grain).
 * - Strict float intermediates + legal premultiplied alpha output `half4(rgb * alpha, alpha)`.
 * - Downward-only directional soft drop shadow eliminates the 360deg dirty grey halo ring.
 * - Crystal-clear interior (alpha 0.14-0.21) + crisp top-left pure-white arc + bottom-right TIR crescent
 *   + ultra-subtle cool edge contour + polynomial smin(dLens, dAnchor, uBridgeK=14..22dp) meniscus bridge.
 */
const LIQUID_GLASS_DIRECT_SKSL = `
uniform float2 uLensCenter;
uniform float2 uLensHalf;
uniform float2 uAnchorCenter;
uniform float2 uAnchorHalf;
uniform float uLensRadius;
uniform float uBridgeK;
uniform float uPress;
uniform float uDark;
uniform float2 uTilt;
uniform float uWallCompress;
uniform float uWallSide;

float sdRoundBox(float2 p, float2 b, float r) {
  float2 q = abs(p) - b + float2(r, r);
  return min(max(q.x, q.y), 0.0) + length(max(q, float2(0.0, 0.0))) - r;
}

float smin(float a, float b, float k) {
  if (k <= 0.001) {
    return min(a, b);
  }
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

float lensField(float2 p) {
  float dLens = sdRoundBox(p - uLensCenter, uLensHalf, uLensRadius);
  if (uBridgeK <= 0.001) {
    return dLens;
  }
  float dAnchor = sdRoundBox(p - uAnchorCenter, uAnchorHalf, uLensRadius * 0.86);
  return smin(dLens, dAnchor, uBridgeK);
}

half4 main(float2 xy) {
  float2 p = xy;
  float sdf = lensField(p);

  // 1) Clean downward-only directional drop shadow subtly shifted opposite gyro light (ZERO 360deg halo!)
  float2 shadowP = p - float2(-uTilt.x * 2.4, 2.6 - uTilt.y * 0.8 + 1.1 * uPress);
  float sdfShadow = lensField(shadowP);
  float lowerMask = smoothstep(uLensCenter.y - uLensHalf.y * 0.4, uLensCenter.y + uLensHalf.y * 0.35, p.y);
  float shadowOut = max(sdfShadow, 0.0);
  float shadowAlpha = exp(-shadowOut * 0.55) * (uDark > 0.5 ? 0.34 : 0.14) * (1.0 + 0.35 * uPress) * lowerMask;
  shadowAlpha *= smoothstep(-0.3, 0.6, sdf);

  if (sdf > 0.75) {
    float a = clamp(shadowAlpha, 0.0, 1.0);
    return half4(half3(0.0, 0.0, 0.0), half(a));
  }

  // 2) Smooth analytic SDF gradient normal (float precision, zero FP16 stepping)
  float2 eps = float2(0.5, 0.0);
  float gx = lensField(p + eps.xy) - lensField(p - eps.xy);
  float gy = lensField(p + eps.yx) - lensField(p - eps.yx);
  float2 normal = normalize(float2(gx, gy) + float2(1e-5, 1e-5));

  float cov = smoothstep(0.65, -0.55, sdf);

  // 3) Crystal-clear convex dome shading (overhead skylight top third + crisp thick-wall internal refraction)
  float domeY = clamp((p.y - uLensCenter.y) / max(8.0, uLensHalf.y), -1.0, 1.0);
  float topDomeWash = smoothstep(0.35, -0.95, domeY) * (uDark > 0.5 ? 0.08 : 0.14);
  float3 baseTint = uDark > 0.5 ? float3(0.90, 0.94, 1.0) : float3(1.0, 1.0, 1.0);
  float innerAlpha = (uDark > 0.5 ? 0.10 : 0.14) + topDomeWash + 0.05 * uPress;

  // 4) Gyro-reactive primary specular bevel arc + opposite TIR crescent + traveling bevel sheen
  float2 lightDir = normalize(float2(-0.68 + uTilt.x * 0.42, -0.73 + uTilt.y * 0.34));
  float tlAlign = clamp(dot(normal, lightDir), 0.0, 1.0);
  float brAlign = clamp(dot(normal, -lightDir), 0.0, 1.0);
  float outerRim = smoothstep(-6.2, -0.2, sdf);
  float tightRim = smoothstep(-2.5, -0.1, sdf);
  float innerThicknessRing = smoothstep(-5.0, -2.6, sdf) * (1.0 - smoothstep(-2.4, -0.8, sdf));

  float tlArc = tightRim * pow(tlAlign, 1.4) * (uDark > 0.5 ? 0.82 : 0.92);
  float brArc = outerRim * pow(brAlign, 1.6) * (uDark > 0.5 ? 0.46 : 0.56);

  // Delicate traveling surface sheen across the top glass edge when tilting phone
  float sheenCenter = uLensCenter.x + uTilt.x * (uLensHalf.x * 0.62);
  float sheenDist = (p.x - sheenCenter) / max(10.0, uLensHalf.x * 0.48);
  float sheenSweep = tightRim * clamp(dot(normal, float2(0.0, -1.0)), 0.0, 1.0)
    * exp(-sheenDist * sheenDist * 2.2) * (0.14 + 0.20 * clamp(length(uTilt), 0.0, 1.2));

  // Subtle meniscus neck shimmer when smin liquid bridge is actively stretched
  float bridgeNeck = step(0.05, uBridgeK) * tightRim * clamp(abs(normal.y), 0.0, 1.0) * 0.18;

  // Viscoelastic wall-impact compression glint concentrated on the compressed rim face
  float wallSideAlign = clamp(dot(normal, float2(uWallSide, 0.0)), 0.0, 1.0);
  float wallCompressGlint = tightRim * pow(wallSideAlign, 1.5) * uWallCompress * (uDark > 0.5 ? 0.58 : 0.65);

  // Restrained optical cyan/pearl rim micro-glint (strictly inside outer 2.4dp curved rim)
  float edgeBand = smoothstep(-2.4, -0.2, sdf);
  float3 glintTint = float3(0.84, 0.93, 1.0);
  float glintAmt = edgeBand * clamp(abs(normal.x) * 0.65 + abs(uTilt.x) * 0.18, 0.0, 1.0) * (uDark > 0.5 ? 0.26 : 0.22);

  // Ultra-fine crisp cool contour rim keeps clear glass legible on #F9F9F9 without grey mud
  float contour = smoothstep(-1.1, -0.25, sdf) * (1.0 - smoothstep(-0.25, 0.35, sdf));
  float3 contourRgb = uDark > 0.5 ? float3(0.92, 0.95, 1.0) : float3(0.54, 0.62, 0.74);
  float contourAlpha = contour * (uDark > 0.5 ? 0.36 : 0.34);

  // Subtle internal lens wall caustic band gives unmistakable convex glass thickness
  float3 wallTint = uDark > 0.5 ? float3(0.82, 0.90, 1.0) : float3(0.86, 0.91, 0.98);
  float wallAlpha = innerThicknessRing * (uDark > 0.5 ? 0.10 : 0.12);

  // Combine strictly in premultiplied RGBA
  float specAlpha = clamp(tlArc + brArc + sheenSweep + bridgeNeck + wallCompressGlint + glintAmt, 0.0, 0.96);
  float3 glassColor = baseTint * innerAlpha
    + wallTint * wallAlpha
    + float3(1.0, 1.0, 1.0) * (tlArc + brArc + sheenSweep + bridgeNeck + wallCompressGlint)
    + glintTint * glintAmt
    + contourRgb * contourAlpha;
  float glassAlpha = clamp(innerAlpha + wallAlpha * 0.5 + specAlpha * (1.0 - innerAlpha) + contourAlpha * 0.65, 0.0, 0.96);

  // Composite glass over directional shadow strictly premultiplied
  float outA = clamp(glassAlpha * cov + shadowAlpha * (1.0 - glassAlpha * cov), 0.0, 1.0);
  float3 outPremulRgb = clamp(glassColor * cov, 0.0, outA);
  return half4(half3(outPremulRgb), half(outA));
}
`;

let cachedDirectGlassEffect: SkiaRuntimeEffectHandle | null | undefined;
function getDirectGlassEffect(skiaMod: SkiaRuntimeModule): SkiaRuntimeEffectHandle | null {
  if (cachedDirectGlassEffect !== undefined) {
    return cachedDirectGlassEffect;
  }
  const make = skiaMod.Skia?.RuntimeEffect?.Make;
  if (typeof make !== 'function') {
    cachedDirectGlassEffect = null;
    return null;
  }
  try {
    cachedDirectGlassEffect = make(LIQUID_GLASS_DIRECT_SKSL) ?? null;
  } catch {
    cachedDirectGlassEffect = null;
  }
  return cachedDirectGlassEffect;
}

/**
 * Direct analytical Skia Liquid Glass layer: zero saveLayer, zero offscreen resampling, zero grain.
 */
const SkiaDirectLiquidGlassLayer = memo(function SkiaDirectLiquidGlassLayer({
  skiaMod,
  effect,
  width,
  slotWidth,
  isDark,
  lensXSV,
  anchorXSV,
  scaleXSV,
  scaleYSV,
  bridgeKSV,
  pressSV,
  tiltXSV,
  tiltYSV,
  wallCompressSV,
  wallSideSV,
}: {
  skiaMod: SkiaRuntimeModule;
  effect: SkiaRuntimeEffectHandle;
  width: number;
  slotWidth: number;
  isDark: boolean;
  lensXSV: SharedValue<number>;
  anchorXSV: SharedValue<number>;
  scaleXSV: SharedValue<number>;
  scaleYSV: SharedValue<number>;
  bridgeKSV: SharedValue<number>;
  pressSV: SharedValue<number>;
  tiltXSV: SharedValue<number>;
  tiltYSV: SharedValue<number>;
  wallCompressSV: SharedValue<number>;
  wallSideSV: SharedValue<number>;
}) {
  const canvasW = width + CANVAS_BLEED_DP * 2;
  const canvasH = LIQUID_BAR_HEIGHT + CANVAS_BLEED_DP * 2;

  const uniformsDV = useDerivedValue(() => {
    const baseHalfW = Math.max(24, (slotWidth - 4) * 0.5);
    const halfW = baseHalfW * scaleXSV.value;
    const halfH = LENS_BASE_HEIGHT * 0.5 * scaleYSV.value;
    // Smooth nonlinear overhang compression strictly inside 16dp bleed (maxSafeEdgePullDp = 10.5dp)
    const minNominalX = SHARED_TRACK_PADDING_X + baseHalfW;
    const maxNominalX = width - SHARED_TRACK_PADDING_X - baseHalfW;
    const maxSafeEdgePullDp = 10.5;
    let visualLensX = lensXSV.value;
    if (visualLensX < minNominalX) {
      const over = minNominalX - visualLensX;
      visualLensX = minNominalX - maxSafeEdgePullDp * (1 - Math.exp(-over / 18));
    } else if (visualLensX > maxNominalX) {
      const over = visualLensX - maxNominalX;
      visualLensX = maxNominalX + maxSafeEdgePullDp * (1 - Math.exp(-over / 18));
    }
    return {
      uLensCenter: [visualLensX + CANVAS_BLEED_DP, LIQUID_BAR_HEIGHT * 0.5 + CANVAS_BLEED_DP],
      uLensHalf: [halfW, halfH],
      uAnchorCenter: [anchorXSV.value + CANVAS_BLEED_DP, LIQUID_BAR_HEIGHT * 0.5 + CANVAS_BLEED_DP],
      uAnchorHalf: [baseHalfW * 0.72, LENS_BASE_HEIGHT * 0.36],
      uLensRadius: Math.min(LENS_RADIUS, halfH),
      uBridgeK: bridgeKSV.value,
      uPress: pressSV.value,
      uDark: isDark ? 1.0 : 0.0,
      uTilt: [
        Number.isFinite(tiltXSV.value) ? tiltXSV.value : 0,
        Number.isFinite(tiltYSV.value) ? tiltYSV.value : 0,
      ],
      uWallCompress: Number.isFinite(wallCompressSV.value) ? wallCompressSV.value : 0,
      uWallSide: Number.isFinite(wallSideSV.value) ? wallSideSV.value : 0,
    };
  });

  if (
    !skiaMod.Canvas ||
    !skiaMod.Fill ||
    !skiaMod.Shader ||
    width <= 0 ||
    slotWidth <= 0
  ) {
    return null;
  }

  const SkiaCanvas = skiaMod.Canvas;
  const SkiaFill = skiaMod.Fill;
  const SkiaShader = skiaMod.Shader;

  return createElement(
    SkiaCanvas,
    {
      pointerEvents: 'none',
      style: [
        styles.bleedCanvas,
        {
          height: canvasH,
          left: -CANVAS_BLEED_DP,
          top: -CANVAS_BLEED_DP,
          width: canvasW,
        },
      ],
    },
    createElement(
      SkiaFill,
      null,
      createElement(SkiaShader, {
        source: effect,
        uniforms: uniformsDV,
      }),
    ),
  );
});

/**
 * 100% physical-pixel-sharp RN icon + label slot floating cleanly above the analytical glass lens.
 * Scales smoothly (1.00x -> 1.07x) as the crystal dome glides beneath it.
 */
const SharpLiquidLensSlot = memo(function SharpLiquidLensSlot({
  index,
  item,
  isActive,
  isDark,
  lensSlotSV,
  onPressTab,
  onPressIn,
  onPressOut,
}: {
  index: number;
  item: (typeof TAB_ITEMS)[number];
  isActive: boolean;
  isDark: boolean;
  lensSlotSV: SharedValue<number>;
  onPressTab: (tab: RootTabKey) => void;
  onPressIn: () => void;
  onPressOut: () => void;
}) {
  const emphasisSV = useDerivedValue(() => {
    const dist = Math.abs(index - lensSlotSV.value);
    return Math.max(0, Math.min(1, 1 - dist / 0.62));
  });

  const opticMagnifyStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + emphasisSV.value * 0.07 }],
  }));

  const labelStyle = useAnimatedStyle(() => ({
    opacity: 0.48 + 0.52 * emphasisSV.value,
  }));

  const handlePress = useCallback(() => {
    onPressTab(item.key);
  }, [item.key, onPressTab]);

  return (
    <Pressable
      accessibilityLabel={item.label}
      accessibilityRole="button"
      accessibilityState={{ selected: isActive }}
      onPress={handlePress}
      onPressIn={onPressIn}
      onPressOut={onPressOut}
      style={styles.slotItem}
    >
      <Animated.View style={[styles.slotInner, opticMagnifyStyle]}>
        <TabBarGlyph
          activeColor={isDark ? '#FFFFFF' : '#111114'}
          emphasisSV={emphasisSV}
          inactiveColor={isDark ? 'rgba(244, 246, 250, 0.50)' : 'rgba(17, 17, 20, 0.48)'}
          showDuotoneFill={false}
          size={20}
          tab={item.key}
        />
        <Animated.Text
          allowFontScaling={false}
          numberOfLines={1}
          style={[
            styles.slotLabel,
            { color: isDark ? '#FFFFFF' : '#111114' },
            labelStyle,
          ]}
        >
          {item.label}
        </Animated.Text>
      </Animated.View>
    </Pressable>
  );
});

/**
 * 06 · 液态透镜 (Crystal-Clear Liquid Glass Capsule)
 * Sole compact rounded floating capsule (`r=26dp`, extra side inset +8dp) in the 6-style family.
 * Direct analytical Skia SDF shader (`zero saveLayer`, `zero offscreen resampling`, `zero dirty grey halo`)
 * + 100% physical-pixel-sharp RN icons & labels floating cleanly above the dome.
 */
export function LiquidLensTabBar({
  activeTab,
  onSelectTab,
  imUnreadCount,
  onClearAllImUnread,
  surfaceTone = 'default',
  visualMode = 'light',
  fadeMaskColor,
  dominantHex = null,
  space = 'normal',
  dampingLevel = 'high',
  isPreview = false,
  onLongPressBar,
  onLongPressScrubDelta,
  onLongPressScrubEnd,
  onUserInteract,
}: TabBarVariantProps) {
  const initialIndex = Math.max(
    0,
    TAB_ITEMS.findIndex((item) => item.key === activeTab),
  );
  const skiaMod = getSkiaModule();
  const canUseRuntimeEffect = useMemo(() => isSkiaRuntimeEffectAvailable(), []);
  const glassEffect = useMemo(
    () => (canUseRuntimeEffect && skiaMod ? getDirectGlassEffect(skiaMod) : null),
    [canUseRuntimeEffect, skiaMod],
  );
  const useSkiaTrack = Boolean(canUseRuntimeEffect && skiaMod && glassEffect);

  useEffect(() => {
    if (__DEV__ && !loggedLiquidBranchOnce) {
      loggedLiquidBranchOnce = true;
      const branch = useSkiaTrack
        ? 'skia-shader'
        : !canUseRuntimeEffect
          ? 'fallback-no-runtime'
          : 'fallback-compile-fail';
      console.info(`[LiquidLens] branch = ${branch}`);
    }
  }, [canUseRuntimeEffect, useSkiaTrack]);

  const lensSlotSV = useSharedValue(initialIndex);
  const lensVelSV = useSharedValue(0);
  const lensTargetSV = useSharedValue(initialIndex);
  const anchorSlotSV = useSharedValue(initialIndex);
  const draggingSV = useSharedValue(false);
  const pressSV = useSharedValue(0);

  const lensXSV = useSharedValue(0);
  const anchorXSV = useSharedValue(0);
  const scaleXSV = useSharedValue(1);
  const scaleYSV = useSharedValue(1);
  const bridgeKSV = useSharedValue(0);
  const wasBridgeAttachedSV = useSharedValue(false);
  const bounceActiveSV = useSharedValue(false);
  const bounceCountSV = useSharedValue(0);
  const bounceElapsedSV = useSharedValue(0);
  const bounceLastSlotSV = useSharedValue(initialIndex);
  const bounceInContactSV = useSharedValue(false);
  const wallCompressSV = useSharedValue(0);
  const wallSideSV = useSharedValue(0);
  const shellRecoilXSV = useSharedValue(0);
  const shellRecoilVxSV = useSharedValue(0);
  const dampingCodeRefSV = useSharedValue(dampingLevelToCode(dampingLevel));

  useEffect(() => {
    dampingCodeRefSV.value = dampingLevelToCode(dampingLevel);
  }, [dampingCodeRefSV, dampingLevel]);
  const slotWidthRefSV = useSharedValue(0);
  const lastLayoutSlotWidthRef = useRef(0);
  const reducedMotionRef = useRef(false);
  const snapHapticRef = useRef<() => void>(() => {});
  const wallHapticRef = useRef<(speed: number) => void>(() => {});
  const tickHapticRef = useRef<() => void>(() => {});
  const commitIndexRef = useRef<(idx: number, ecc?: number, skip?: boolean) => void>(() => {});
  const callSnapHaptic = useCallback(() => {
    snapHapticRef.current();
  }, []);
  const callWallHaptic = useCallback((speed: number) => {
    wallHapticRef.current(speed);
  }, []);
  const callTickHaptic = useCallback(() => {
    tickHapticRef.current();
  }, []);
  const callCommitIndex = useCallback((idx: number) => {
    commitIndexRef.current(idx, 0, true);
  }, []);

  const stepWorklet = useCallback(
    (dt: number) => {
      'worklet';
      if (bounceActiveSV.value) {
        const vb = {
          active: true,
          x: lensSlotSV.value,
          vx: lensVelSV.value,
          scaleX: scaleXSV.value,
          scaleY: scaleYSV.value,
          compression: wallCompressSV.value,
          wallSide: wallSideSV.value as -1 | 0 | 1,
          shellRecoilX: shellRecoilXSV.value,
          shellRecoilVx: shellRecoilVxSV.value,
          lastSlot: bounceLastSlotSV.value,
          bounces: bounceCountSV.value,
          elapsed: bounceElapsedSV.value,
          inWallContact: bounceInContactSV.value,
        };
        const res = stepViscoelasticBounceWall(vb, dt, dampingCodeRefSV.value);
        lensSlotSV.value = vb.x;
        lensVelSV.value = vb.vx;
        scaleXSV.value = vb.scaleX;
        scaleYSV.value = vb.scaleY;
        wallCompressSV.value = vb.compression;
        wallSideSV.value = vb.wallSide;
        shellRecoilXSV.value = vb.shellRecoilX;
        shellRecoilVxSV.value = vb.shellRecoilVx;
        bounceLastSlotSV.value = vb.lastSlot;
        bounceCountSV.value = vb.bounces;
        bounceElapsedSV.value = vb.elapsed;
        bounceInContactSV.value = vb.inWallContact;
        bridgeKSV.value = 0;
        wasBridgeAttachedSV.value = false;

        const slotW = slotWidthRefSV.value;
        if (slotW > 0) {
          // Pin visual lens center tightly against the wall while compressing inside 16dp bleed
          const visualSlot = Math.max(-0.14, Math.min(TAB_COUNT - 1 + 0.14, vb.x));
          const lx = SHARED_TRACK_PADDING_X + (visualSlot + 0.5) * slotW;
          lensXSV.value = lx;
          anchorXSV.value = lx;
        }

        if (res.wallImpactSide !== 0) {
          runOnJS(callWallHaptic)(res.wallImpactSpeed);
        } else if (res.crossedSlot >= 0) {
          runOnJS(callTickHaptic)();
        }

        if (!res.coasting) {
          bounceActiveSV.value = false;
          bounceInContactSV.value = false;
          wallCompressSV.value = 0;
          wallSideSV.value = 0;
          const settled =
            res.settledSlot >= 0
              ? res.settledSlot
              : Math.max(0, Math.min(TAB_COUNT - 1, Math.round(vb.x)));
          lensSlotSV.value = Math.max(0, Math.min(TAB_COUNT - 1, vb.x));
          anchorSlotSV.value = settled;
          lensTargetSV.value = settled;
          runOnJS(callCommitIndex)(settled);
        }
        return true;
      }

      const k = draggingSV.value ? 340 : 210;
      const c = draggingSV.value ? 26 : 16.5;

      const ax = k * (lensTargetSV.value - lensSlotSV.value) - c * lensVelSV.value;
      lensVelSV.value += ax * dt;
      lensSlotSV.value += lensVelSV.value * dt;

      let recoilMoving = false;
      if (shellRecoilXSV.value !== 0 || shellRecoilVxSV.value !== 0) {
        const rs = { shellRecoilX: shellRecoilXSV.value, shellRecoilVx: shellRecoilVxSV.value };
        recoilMoving = stepShellRecoil(rs, dt);
        shellRecoilXSV.value = rs.shellRecoilX;
        shellRecoilVxSV.value = rs.shellRecoilVx;
      }

      const slotW = slotWidthRefSV.value;
      if (slotW > 0) {
        const lx = SHARED_TRACK_PADDING_X + (lensSlotSV.value + 0.5) * slotW;
        const axPos = SHARED_TRACK_PADDING_X + (anchorSlotSV.value + 0.5) * slotW;
        lensXSV.value = lx;
        anchorXSV.value = axPos;

        const kin = computeLiquidLensKinematics(
          lensVelSV.value,
          lx - axPos,
          slotW,
          pressSV.value,
        );
        scaleXSV.value = kin.scaleX;
        scaleYSV.value = kin.scaleY;
        bridgeKSV.value = kin.bridgeK;

        if (wasBridgeAttachedSV.value && !kin.bridgeAttached) {
          runOnJS(callSnapHaptic)();
        }
        wasBridgeAttachedSV.value = kin.bridgeAttached;
      }

      const stillMoving =
        draggingSV.value ||
        recoilMoving ||
        Math.abs(lensTargetSV.value - lensSlotSV.value) >= CONVERGENCE_POS_EPS ||
        Math.abs(lensVelSV.value) >= CONVERGENCE_VEL_EPS ||
        pressSV.value > 0.01;

      if (!stillMoving) {
        lensSlotSV.value = lensTargetSV.value;
        lensVelSV.value = 0;
        anchorSlotSV.value = lensTargetSV.value;
        scaleXSV.value = 1;
        scaleYSV.value = 1;
        bridgeKSV.value = 0;
        wallCompressSV.value = 0;
        wallSideSV.value = 0;
        wasBridgeAttachedSV.value = false;
      }
      return stillMoving;
    },
    [
      anchorSlotSV,
      anchorXSV,
      bounceActiveSV,
      bounceCountSV,
      bounceElapsedSV,
      bounceInContactSV,
      bounceLastSlotSV,
      bridgeKSV,
      callCommitIndex,
      callSnapHaptic,
      callTickHaptic,
      callWallHaptic,
      dampingCodeRefSV,
      draggingSV,
      lensSlotSV,
      lensTargetSV,
      lensVelSV,
      lensXSV,
      pressSV,
      scaleXSV,
      scaleYSV,
      shellRecoilVxSV,
      shellRecoilXSV,
      slotWidthRefSV,
      wallCompressSV,
      wallSideSV,
      wasBridgeAttachedSV,
    ],
  );

  const physicsLoop = usePhysicsFrameLoop(stepWorklet);

  const handleOptimisticSelect = useCallback(
    (nextIndex: number) => {
      bounceActiveSV.value = false;
      bounceInContactSV.value = false;
      wallCompressSV.value = 0;
      wallSideSV.value = 0;
      if (reducedMotionRef.current) {
        physicsLoop.stopFromJS();
        lensSlotSV.value = nextIndex;
        lensTargetSV.value = nextIndex;
        anchorSlotSV.value = nextIndex;
        lensVelSV.value = 0;
        scaleXSV.value = 1;
        scaleYSV.value = 1;
        bridgeKSV.value = 0;
        shellRecoilXSV.value = 0;
        shellRecoilVxSV.value = 0;
        const slotW = lastLayoutSlotWidthRef.current;
        if (slotW > 0) {
          const lx = SHARED_TRACK_PADDING_X + (nextIndex + 0.5) * slotW;
          lensXSV.value = lx;
          anchorXSV.value = lx;
        }
        return;
      }
      anchorSlotSV.value = Math.max(0, Math.min(TAB_COUNT - 1, Math.round(lensSlotSV.value)));
      lensTargetSV.value = nextIndex;
      physicsLoop.wakeFromJS();
    },
    [
      anchorSlotSV,
      anchorXSV,
      bounceActiveSV,
      bounceInContactSV,
      bridgeKSV,
      lensSlotSV,
      lensTargetSV,
      lensVelSV,
      lensXSV,
      physicsLoop,
      scaleXSV,
      scaleYSV,
      shellRecoilVxSV,
      shellRecoilXSV,
      wallCompressSV,
      wallSideSV,
    ],
  );

  const controller = useTabBarController({
    activeTab,
    onSelectTab,
    visualMode,
    dominantHex,
    space,
    barHeight: LIQUID_BAR_HEIGHT,
    trackPaddingX: SHARED_TRACK_PADDING_X,
    dampingLevel,
    isPreview,
    onLongPressBar,
    onLongPressScrubDelta,
    onLongPressScrubEnd,
    onUserInteract,
    onOptimisticSelectIndex: handleOptimisticSelect,
  });

  reducedMotionRef.current = controller.reducedMotion;
  snapHapticRef.current = controller.triggerLightImpactHaptic;
  wallHapticRef.current = controller.triggerWallImpactHaptic;
  tickHapticRef.current = controller.triggerThrottledTickHaptic;
  commitIndexRef.current = controller.commitIndex;
  // Low-power 25Hz foreground-only gyroscope lighting (zero wakeup when steady/background/reducedMotion)
  const { tiltXSV, tiltYSV } = useTabBarTilt({ enabled: useSkiaTrack });

  useEffect(() => {
    const prevSlotW = lastLayoutSlotWidthRef.current;
    lastLayoutSlotWidthRef.current = controller.innerSlotWidth;
    slotWidthRefSV.value = controller.innerSlotWidth;
    if (controller.innerSlotWidth > 0 && Math.abs(prevSlotW - controller.innerSlotWidth) > 0.5) {
      if (prevSlotW === 0) {
        const lx = SHARED_TRACK_PADDING_X + (initialIndex + 0.5) * controller.innerSlotWidth;
        lensXSV.value = lx;
        anchorXSV.value = lx;
      } else {
        runOnUI(
          (
            slotW: number,
            ls: SharedValue<number>,
            as: SharedValue<number>,
            lxs: SharedValue<number>,
            axs: SharedValue<number>,
          ) => {
            'worklet';
            lxs.value = SHARED_TRACK_PADDING_X + (ls.value + 0.5) * slotW;
            axs.value = SHARED_TRACK_PADDING_X + (as.value + 0.5) * slotW;
          },
        )(controller.innerSlotWidth, lensSlotSV, anchorSlotSV, lensXSV, anchorXSV);
      }
    }
  }, [anchorSlotSV, anchorXSV, controller.innerSlotWidth, initialIndex, lensSlotSV, lensXSV, slotWidthRefSV]);

  const lastScrubIdxSV = useSharedValue(initialIndex);
  const {
    activeIndexSV,
    commitIndex,
    createArbitratedPanGesture,
    dampingCodeSV,
    reducedMotionSV,
    triggerSelectionHaptic,
  } = controller;
  const { wakeFromUI } = physicsLoop;

  const panGesture = useMemo(
    () =>
      createArbitratedPanGesture({
        onScrubStart: (x, idx) => {
          'worklet';
          bounceActiveSV.value = false;
          bounceInContactSV.value = false;
          wallCompressSV.value = 0;
          wallSideSV.value = 0;
          lastScrubIdxSV.value = idx;
          if (reducedMotionSV.value) {
            lensSlotSV.value = idx;
            lensTargetSV.value = idx;
            anchorSlotSV.value = idx;
            lensVelSV.value = 0;
            scaleXSV.value = 1;
            scaleYSV.value = 1;
            bridgeKSV.value = 0;
            pressSV.value = 0;
            const slotW = slotWidthRefSV.value;
            if (slotW > 0) {
              const lx = SHARED_TRACK_PADDING_X + (idx + 0.5) * slotW;
              lensXSV.value = lx;
              anchorXSV.value = lx;
            }
            runOnJS(triggerSelectionHaptic)();
            return;
          }
          draggingSV.value = true;
          anchorSlotSV.value = activeIndexSV.value;
          pressSV.value = withTiming(1, { duration: 110 });
          const slotW = slotWidthRefSV.value;
          if (slotW > 0) {
            lensTargetSV.value = Math.max(
              0,
              Math.min(TAB_COUNT - 1, (x - SHARED_TRACK_PADDING_X) / slotW - 0.5),
            );
            wakeFromUI();
          }
          runOnJS(triggerSelectionHaptic)();
        },
        onScrubUpdate: (x, idx) => {
          'worklet';
          if (reducedMotionSV.value) {
            if (idx !== lastScrubIdxSV.value) {
              lastScrubIdxSV.value = idx;
              lensSlotSV.value = idx;
              lensTargetSV.value = idx;
              anchorSlotSV.value = idx;
              lensVelSV.value = 0;
              scaleXSV.value = 1;
              scaleYSV.value = 1;
              bridgeKSV.value = 0;
              const slotW = slotWidthRefSV.value;
              if (slotW > 0) {
                const lx = SHARED_TRACK_PADDING_X + (idx + 0.5) * slotW;
                lensXSV.value = lx;
                anchorXSV.value = lx;
              }
              runOnJS(triggerSelectionHaptic)();
            }
            return;
          }
          const slotW = slotWidthRefSV.value;
          if (slotW > 0) {
            const rawSlot = (x - SHARED_TRACK_PADDING_X) / slotW - 0.5;
            // Generous rubber-band overhang [-0.52, 4.52] visibly pulls meniscus bridge inside 16dp bleed
            let targetSlot = rawSlot;
            if (rawSlot < 0) {
              targetSlot = -0.52 * (1 - Math.exp(rawSlot * 1.6));
              anchorSlotSV.value = 0;
            } else if (rawSlot > TAB_COUNT - 1) {
              const over = rawSlot - (TAB_COUNT - 1);
              targetSlot = TAB_COUNT - 1 + 0.52 * (1 - Math.exp(-over * 1.6));
              anchorSlotSV.value = TAB_COUNT - 1;
            }
            lensTargetSV.value = targetSlot;
            wakeFromUI();
          }
          if (idx !== lastScrubIdxSV.value) {
            lastScrubIdxSV.value = idx;
            runOnJS(triggerSelectionHaptic)();
          }
        },
        onScrubEnd: (_x, idx, velocityX) => {
          'worklet';
          draggingSV.value = false;
          if (reducedMotionSV.value) {
            lensSlotSV.value = idx;
            lensTargetSV.value = idx;
            anchorSlotSV.value = idx;
            lensVelSV.value = 0;
            scaleXSV.value = 1;
            scaleYSV.value = 1;
            bridgeKSV.value = 0;
            pressSV.value = 0;
            const slotW = slotWidthRefSV.value;
            if (slotW > 0) {
              const lx = SHARED_TRACK_PADDING_X + (idx + 0.5) * slotW;
              lensXSV.value = lx;
              anchorXSV.value = lx;
            }
            runOnJS(commitIndex)(idx, 0, true);
            return;
          }
          pressSV.value = withSpring(0, { damping: 18, stiffness: 260 });
          const slotW = slotWidthRefSV.value;
          const dCode = dampingCodeSV.value;
          dampingCodeRefSV.value = dCode;
          const tier = resolveFlingTier(velocityX, dCode);
          if (tier === 'extreme' && slotW > 0) {
            lensSlotSV.value = Math.max(0, Math.min(TAB_COUNT - 1, lensSlotSV.value));
            lensVelSV.value = clampFlingSlotVelocity(velocityX, slotW);
            bounceLastSlotSV.value = idx;
            bounceCountSV.value = 0;
            bounceElapsedSV.value = 0;
            bounceInContactSV.value = false;
            bounceActiveSV.value = true;
            wakeFromUI();
            return;
          }
          const targetIdx =
            tier === 'glide' ? resolveGlideTargetSlot(idx, velocityX, dCode, 1.15) : idx;
          if (slotW > 0) {
            lensVelSV.value = Math.max(-18, Math.min(18, velocityX / slotW));
          }
          anchorSlotSV.value = targetIdx;
          lensTargetSV.value = targetIdx;
          wakeFromUI();
          runOnJS(commitIndex)(targetIdx, 0, true);
        },
        onScrubCancel: () => {
          'worklet';
          draggingSV.value = false;
          bounceActiveSV.value = false;
          bounceInContactSV.value = false;
          wallCompressSV.value = 0;
          wallSideSV.value = 0;
          if (reducedMotionSV.value) {
            const target = activeIndexSV.value;
            lensSlotSV.value = target;
            lensTargetSV.value = target;
            anchorSlotSV.value = target;
            lensVelSV.value = 0;
            scaleXSV.value = 1;
            scaleYSV.value = 1;
            bridgeKSV.value = 0;
            pressSV.value = 0;
            const slotW = slotWidthRefSV.value;
            if (slotW > 0) {
              const lx = SHARED_TRACK_PADDING_X + (target + 0.5) * slotW;
              lensXSV.value = lx;
              anchorXSV.value = lx;
            }
            return;
          }
          pressSV.value = withSpring(0, { damping: 18, stiffness: 260 });
          lensTargetSV.value = activeIndexSV.value;
          wakeFromUI();
        },
      }),
    [
      activeIndexSV,
      anchorSlotSV,
      anchorXSV,
      bounceActiveSV,
      bounceCountSV,
      bounceElapsedSV,
      bounceInContactSV,
      bounceLastSlotSV,
      bridgeKSV,
      commitIndex,
      createArbitratedPanGesture,
      dampingCodeRefSV,
      dampingCodeSV,
      draggingSV,
      lastScrubIdxSV,
      lensSlotSV,
      lensTargetSV,
      lensVelSV,
      lensXSV,
      pressSV,
      reducedMotionSV,
      scaleXSV,
      scaleYSV,
      slotWidthRefSV,
      triggerSelectionHaptic,
      wakeFromUI,
      wallCompressSV,
      wallSideSV,
    ],
  );

  const shellRecoilStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: shellRecoilXSV.value }],
  }));

  // Honest crisp glass fallback when Skia RuntimeEffect is unavailable (zero fake liquid bridge)
  const fallbackSliderStyle = useAnimatedStyle(() => {
    const slotW = controller.slotWidthSV.value;
    if (slotW <= 0) return { opacity: 0, width: 0 };
    const stretchClamped = Math.min(1.22, Math.max(0.7, scaleXSV.value));
    const scaleYClamped = Math.min(1.2, Math.max(0.86, scaleYSV.value));
    const w = Math.max(36, (slotW - 4) * stretchClamped);
    const left = Math.max(
      SHARED_TRACK_PADDING_X,
      Math.min(controller.trackWidthSV.value - SHARED_TRACK_PADDING_X - w, lensXSV.value - w * 0.5),
    );
    return {
      opacity: 1,
      transform: [{ translateX: left }, { scaleY: scaleYClamped }],
      width: w,
    };
  });

  const handlePressInTab = useCallback(() => {
    if (!controller.reducedMotion) {
      pressSV.value = withTiming(1, { duration: 100 });
      physicsLoop.wakeFromJS();
    }
  }, [controller.reducedMotion, physicsLoop, pressSV]);

  const handlePressOutTab = useCallback(() => {
    // Do not cancel active drag float when Gesture.Pan takes over touch from Pressable
    if (draggingSV.value) return;
    if (!controller.reducedMotion) {
      pressSV.value = withSpring(0, { damping: 18, stiffness: 260 });
      physicsLoop.wakeFromJS();
    }
  }, [controller.reducedMotion, draggingSV, physicsLoop, pressSV]);

  const isDark = controller.isDarkDock;
  const hasImUnread = typeof imUnreadCount === 'number' && imUnreadCount > 0;
  const imSlotCenterX =
    controller.innerSlotWidth > 0
      ? SHARED_TRACK_PADDING_X + 2.5 * controller.innerSlotWidth
      : 0;

  return (
    <TabBarSeamBackdrop
      fadeMaskColor={fadeMaskColor}
      isPreview={isPreview}
      surfaceTone={surfaceTone}
    >
      <View style={isPreview ? styles.compactPreviewWrap : styles.compactFloatWrap}>
        <GestureDetector gesture={panGesture}>
          <Animated.View
            collapsable={false}
            onLayout={controller.handleTrackLayout}
            style={[
              styles.shell,
              {
                backgroundColor: isDark
                  ? 'rgba(22, 24, 30, 0.68)'
                  : 'rgba(235, 238, 244, 0.74)',
                borderColor: isDark
                  ? 'rgba(255, 255, 255, 0.14)'
                  : 'rgba(17, 17, 20, 0.08)',
              },
              shellRecoilStyle,
            ]}
          >
            {/* Soft borderless Android-safe downward drop shadow lip (zero tint bleed inside glass) */}
            <LinearGradient
              colors={
                isDark
                  ? ['rgba(0, 0, 0, 0.28)', 'rgba(0, 0, 0, 0)']
                  : ['rgba(11, 18, 32, 0.11)', 'rgba(11, 18, 32, 0)']
              }
              locations={[0, 1]}
              pointerEvents="none"
              style={styles.shellShadowLip}
            />
            {/* Crisp outer-capsule top glass specular hairline */}
            <View
              pointerEvents="none"
              style={[
                styles.shellTopSpecular,
                {
                  backgroundColor: isDark
                    ? 'rgba(255, 255, 255, 0.20)'
                    : 'rgba(255, 255, 255, 0.88)',
                },
              ]}
            />
            {/* Layer 2: Direct analytical crystal glass shader (zero saveLayer, zero blur, zero grain) */}
            {useSkiaTrack && skiaMod && glassEffect && controller.trackWidth > 0 ? (
              <SkiaDirectLiquidGlassLayer
                anchorXSV={anchorXSV}
                bridgeKSV={bridgeKSV}
                effect={glassEffect}
                isDark={isDark}
                lensXSV={lensXSV}
                pressSV={pressSV}
                scaleXSV={scaleXSV}
                scaleYSV={scaleYSV}
                skiaMod={skiaMod}
                slotWidth={controller.innerSlotWidth}
                tiltXSV={tiltXSV}
                tiltYSV={tiltYSV}
                wallCompressSV={wallCompressSV}
                wallSideSV={wallSideSV}
                width={controller.trackWidth}
              />
            ) : (
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.etchedFallbackSlider,
                  {
                    backgroundColor: isDark
                      ? 'rgba(255, 255, 255, 0.12)'
                      : 'rgba(255, 255, 255, 0.72)',
                    borderColor: isDark
                      ? 'rgba(255, 255, 255, 0.28)'
                      : 'rgba(255, 255, 255, 0.92)',
                  },
                  fallbackSliderStyle,
                ]}
              />
            )}

            {/* Layer 3: 100% physical-pixel-sharp RN icons + hardware-hinted CJK labels */}
            {TAB_ITEMS.map((item, idx) => (
              <SharpLiquidLensSlot
                index={idx}
                isActive={item.key === controller.optimisticTab}
                isDark={isDark}
                item={item}
                key={item.key}
                lensSlotSV={lensSlotSV}
                onPressIn={handlePressInTab}
                onPressOut={handlePressOutTab}
                onPressTab={controller.handlePressTab}
              />
            ))}

            {/* IM DraggableBadge above glass & icons for unrestricted 50dp burst drag */}
            {hasImUnread && imSlotCenterX > 0 ? (
              <View
                pointerEvents="box-none"
                style={[styles.imBadgeOverlayHost, { left: imSlotCenterX - 10 }]}
              >
                <DraggableBadge
                  accessibilityLabel={`${imUnreadCount} 条伴聊未读消息，按住拖拽可一键清空全部未读`}
                  count={imUnreadCount}
                  externalActiveSV={controller.badgeCaptureLockSV}
                  isBottomTab
                  onDismiss={onClearAllImUnread}
                  onDragEndSuppress={controller.markDragEndSuppress}
                />
              </View>
            ) : null}
          </Animated.View>
        </GestureDetector>
      </View>
    </TabBarSeamBackdrop>
  );
}

const styles = StyleSheet.create({
  compactFloatWrap: {
    paddingHorizontal: LIQUID_EXTRA_SIDE_MARGIN_DP,
  },
  compactPreviewWrap: {
    paddingHorizontal: 6,
  },
  shell: {
    alignItems: 'center',
    borderRadius: LIQUID_BAR_RADIUS,
    borderWidth: 0.7,
    flexDirection: 'row',
    height: LIQUID_BAR_HEIGHT,
    overflow: 'visible',
    paddingHorizontal: SHARED_TRACK_PADDING_X,
    position: 'relative',
    shadowColor: '#0B1220',
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.1,
    shadowRadius: 12,
  },
  bleedCanvas: {
    position: 'absolute',
    zIndex: 2,
  },
  shellShadowLip: {
    borderBottomLeftRadius: 10,
    borderBottomRightRadius: 10,
    bottom: -6,
    height: 6,
    left: 16,
    position: 'absolute',
    right: 16,
    zIndex: 0,
  },
  shellTopSpecular: {
    borderRadius: 1,
    height: 1,
    left: 24,
    position: 'absolute',
    right: 24,
    top: 0.4,
    zIndex: 1,
  },
  etchedFallbackSlider: {
    borderRadius: LENS_RADIUS,
    borderWidth: 0.9,
    height: LENS_BASE_HEIGHT,
    left: 0,
    position: 'absolute',
    top: (LIQUID_BAR_HEIGHT - LENS_BASE_HEIGHT) * 0.5,
    zIndex: 2,
  },
  slotItem: {
    alignItems: 'center',
    flex: 1,
    height: '100%',
    justifyContent: 'center',
    zIndex: 6,
  },
  slotInner: {
    alignItems: 'center',
    gap: 2,
    justifyContent: 'center',
  },
  slotLabel: {
    ...typography.createControlLabelStyle(10),
    letterSpacing: 0.1,
  },
  imBadgeOverlayHost: {
    height: 20,
    position: 'absolute',
    top: 9,
    width: 20,
    zIndex: 30,
  },
});
