import { LinearGradient } from 'expo-linear-gradient';
import { createElement, memo, useCallback, useEffect, useMemo, useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Extrapolation,
  interpolate,
  runOnJS,
  runOnUI,
  useAnimatedProps,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, {
  ClipPath,
  Defs,
  Ellipse,
  LinearGradient as SvgLinearGradient,
  Path,
  Rect,
  Stop,
} from 'react-native-svg';

import { typography } from '../../design/tokens';
import { getSkiaModule, isSkiaRuntimeAvailable } from '../../utils/postcardSkiaRuntime';
import { DraggableBadge } from '../common/DraggableBadge';
import { TabBarGlyph } from './TabBarGlyph';
import { TabBarSeamBackdrop } from './TabBarSeamBackdrop';
import {
  clampFlingSlotVelocity,
  dampingLevelToCode,
  resolveFlingTier,
  resolveGlideTargetSlot,
  resolveSpotlightVisualAngleDeg,
  SPOTLIGHT_PENDULUM_OMEGA0,
  SPOTLIGHT_PENDULUM_ZETA,
  SPOTLIGHT_RIGID_BOUNCE_CONFIG,
  stepRigidBounceRail,
  stepShellRecoil,
  stepSpotlightPendulum,
  TAB_COUNT,
} from './tabBarPhysics';
import {
  SHARED_BAR_HEIGHT,
  SHARED_TRACK_PADDING_X,
  TAB_ITEMS,
  type TabBarVariantProps,
} from './tabBarShared';
import { usePhysicsFrameLoop } from './usePhysicsFrameLoop';
import { useTabBarController } from './useTabBarController';
import { useTabBarTilt } from './useTabBarTilt';

const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedRect = Animated.createAnimatedComponent(Rect);
const AnimatedEllipse = Animated.createAnimatedComponent(Ellipse);

// Crisp rounded-rectangle obsidian pill (prevents 34dp filament from hitting steep corner curves on outer slots)
const SPOTLIGHT_BAR_RADIUS = 19;
const TOP_GLOW_BLEED_DP = 6;
const LAMP_HALF_WIDTH = 17;
const BEAM_BOTTOM_HALF_WIDTH = 38;
/** Subtle foreground-only hanging spotlight gravity sway amplitude in degrees. */
const SPOTLIGHT_GYRO_MAX_SWAY_DEG = 4.8;

// High-contrast obsidian charcoal surface (echoes Home "+ 新建" pure-black pill; zero double-line top rail)
const LIGHT_CONTEXT_OBSIDIAN_BG = 'rgba(20, 21, 25, 0.94)';
const LIGHT_CONTEXT_BORDER = 'rgba(255, 255, 255, 0.10)';
const DARK_CONTEXT_OBSIDIAN_BG = 'rgba(28, 30, 38, 0.88)';
const DARK_CONTEXT_BORDER = 'rgba(255, 255, 255, 0.14)';

interface SpotlightSlotProps {
  index: number;
  item: (typeof TAB_ITEMS)[number];
  isActive: boolean;
  beamFootSlotSV: Readonly<SharedValue<number>>;
  imUnreadCount?: number;
  onClearAllImUnread?: () => void;
  badgeCaptureLockSV: SharedValue<boolean>;
  onBadgeDragSuppress: () => void;
  onPressTab: (tab: (typeof TAB_ITEMS)[number]['key']) => void;
}

const SpotlightSlot = memo(function SpotlightSlot({
  index,
  item,
  isActive,
  beamFootSlotSV,
  imUnreadCount,
  onClearAllImUnread,
  badgeCaptureLockSV,
  onBadgeDragSuppress,
  onPressTab,
}: SpotlightSlotProps) {
  const hasImUnread = item.key === 'im' && typeof imUnreadCount === 'number' && imUnreadCount > 0;

  // Tight Gaussian cone illumination so unlit slots remain calm dim silver icon-only
  const litSV = useDerivedValue(() => {
    const dist = index - beamFootSlotSV.value;
    return Math.exp(-(dist * dist) * 4.2);
  });

  const iconAnimatedStyle = useAnimatedStyle(() => {
    const lit = litSV.value;
    return {
      transform: [
        { translateY: -5.5 * lit },
        { scale: 1 + 0.06 * lit },
      ],
    };
  });

  const labelAnimatedStyle = useAnimatedStyle(() => {
    const opacity = interpolate(litSV.value, [0.30, 0.85], [0, 1], Extrapolation.CLAMP);
    const ty = interpolate(litSV.value, [0.30, 0.90], [4, 0], Extrapolation.CLAMP);
    return {
      opacity,
      transform: [{ translateY: ty }],
    };
  });

  const handlePress = useCallback(() => {
    onPressTab(item.key);
  }, [item.key, onPressTab]);

  return (
    <Pressable
      accessibilityLabel={item.label}
      accessibilityRole="button"
      accessibilityState={{ selected: isActive }}
      onPress={handlePress}
      style={styles.slotItem}
    >
      <Animated.View style={[styles.iconHost, iconAnimatedStyle]}>
        <TabBarGlyph
          activeColor="#FFFFFF"
          emphasisSV={litSV}
          inactiveColor="rgba(255, 255, 255, 0.40)"
          showDuotoneFill={false}
          size={21}
          tab={item.key}
        />
        {hasImUnread ? (
          <DraggableBadge
            accessibilityLabel={`${imUnreadCount} 条伴聊未读消息，按住拖拽可一键清空全部未读`}
            count={imUnreadCount}
            externalActiveSV={badgeCaptureLockSV}
            isBottomTab
            onDismiss={onClearAllImUnread}
            onDragEndSuppress={onBadgeDragSuppress}
          />
        ) : null}
      </Animated.View>
      <Animated.Text
        allowFontScaling={false}
        numberOfLines={1}
        style={[styles.slotLabel, labelAnimatedStyle]}
      >
        {item.label}
      </Animated.Text>
    </Pressable>
  );
});

/**
 * Skia GPU spotlight cone renderer:
 * - Zero top track bar / double-line rail
 * - 6dp top bleed allows the self-lit pure-white filament to emit a restrained upward soft halo
 * - High-contrast cool-white cone + crisp bright core + floor bounce pool inside rounded obsidian pill
 */
const SkiaSpotlightBeamLayer = memo(function SkiaSpotlightBeamLayer({
  width,
  height,
  lampXSV,
  beamFootXSV,
  wallFlashSV,
}: {
  width: number;
  height: number;
  lampXSV: SharedValue<number>;
  beamFootXSV: Readonly<SharedValue<number>>;
  wallFlashSV: SharedValue<number>;
}) {
  const skiaMod = getSkiaModule();
  const canvasH = height + TOP_GLOW_BLEED_DP;
  const barTop = TOP_GLOW_BLEED_DP;

  const beamPathDV = useDerivedValue(() => {
    const lx = Number.isFinite(lampXSV.value) ? lampXSV.value : width * 0.5;
    const fx = Number.isFinite(beamFootXSV.value) ? beamFootXSV.value : width * 0.5;
    return `M ${lx - LAMP_HALF_WIDTH} ${barTop + 1.5} L ${lx + LAMP_HALF_WIDTH} ${barTop + 1.5} L ${fx + BEAM_BOTTOM_HALF_WIDTH} ${barTop + height} L ${fx - BEAM_BOTTOM_HALF_WIDTH} ${barTop + height} Z`;
  });

  const innerBeamPathDV = useDerivedValue(() => {
    const lx = Number.isFinite(lampXSV.value) ? lampXSV.value : width * 0.5;
    const fx = Number.isFinite(beamFootXSV.value) ? beamFootXSV.value : width * 0.5;
    return `M ${lx - LAMP_HALF_WIDTH * 0.72} ${barTop + 1.5} L ${lx + LAMP_HALF_WIDTH * 0.72} ${barTop + 1.5} L ${fx + BEAM_BOTTOM_HALF_WIDTH * 0.56} ${barTop + height} L ${fx - BEAM_BOTTOM_HALF_WIDTH * 0.56} ${barTop + height} Z`;
  });

  const tubeXDV = useDerivedValue(() => lampXSV.value - LAMP_HALF_WIDTH);
  const tubeHaloXDV = useDerivedValue(() => lampXSV.value - LAMP_HALF_WIDTH - 2);
  const lampBloomXDV = useDerivedValue(() => lampXSV.value - 24);
  const floorGlowXDV = useDerivedValue(() => beamFootXSV.value - 30);
  const floorCoreXDV = useDerivedValue(() => beamFootXSV.value - 17);
  const haloOpacityDV = useDerivedValue(() => Math.min(1, 0.72 + wallFlashSV.value * 0.28));

  const clipRRect = useMemo(() => {
    if (!skiaMod?.Skia?.XYWHRect || !skiaMod?.Skia?.RRectXY) return undefined;
    return skiaMod.Skia.RRectXY(
      skiaMod.Skia.XYWHRect(0, barTop, width, height),
      SPOTLIGHT_BAR_RADIUS,
      SPOTLIGHT_BAR_RADIUS,
    );
  }, [barTop, height, skiaMod, width]);

  if (
    !skiaMod?.Canvas ||
    !skiaMod.Group ||
    !skiaMod.Path ||
    !skiaMod.RoundedRect ||
    !skiaMod.LinearGradient ||
    !skiaMod.vec ||
    width <= 0
  ) {
    return null;
  }

  const SkiaCanvas = skiaMod.Canvas;
  const SkiaGroup = skiaMod.Group;
  const SkiaPath = skiaMod.Path;
  const SkiaRoundedRect = skiaMod.RoundedRect;
  const SkiaLinearGradient = skiaMod.LinearGradient;
  const SkiaBlurMask = skiaMod.BlurMask;
  const SkiaOval = skiaMod.Oval;

  return createElement(
    SkiaCanvas,
    {
      pointerEvents: 'none',
      style: [styles.bleedCanvas, { height: canvasH, top: -TOP_GLOW_BLEED_DP - 0.8, width }],
    },
    // Clipped interior high-contrast spotlight cone + lamp throat bloom + dual-layer floor pool
    createElement(
      SkiaGroup,
      clipRRect ? { clip: clipRRect } : {},
      createElement(
        SkiaPath,
        { path: beamPathDV },
        createElement(SkiaLinearGradient, {
          colors: ['rgba(240, 246, 255, 0.36)', 'rgba(222, 234, 255, 0.14)', 'rgba(220, 232, 255, 0.01)'],
          end: skiaMod.vec(0, barTop + height),
          positions: [0, 0.56, 1],
          start: skiaMod.vec(0, barTop + 1.5),
        }),
        SkiaBlurMask ? createElement(SkiaBlurMask, { blur: 5.5, style: 'normal' }) : null,
      ),
      createElement(
        SkiaPath,
        { path: innerBeamPathDV },
        createElement(SkiaLinearGradient, {
          colors: ['rgba(255, 255, 255, 0.46)', 'rgba(246, 250, 255, 0.17)', 'rgba(255, 255, 255, 0.0)'],
          end: skiaMod.vec(0, barTop + height),
          positions: [0, 0.48, 1],
          start: skiaMod.vec(0, barTop + 1.5),
        }),
        SkiaBlurMask ? createElement(SkiaBlurMask, { blur: 2.2, style: 'normal' }) : null,
      ),
      // Focused lamp-throat optical bloom right underneath the filament
      SkiaOval
        ? createElement(
            SkiaOval,
            {
              color: 'rgba(255, 255, 255, 0.28)',
              height: 11,
              width: 48,
              x: lampBloomXDV,
              y: barTop - 3,
            },
            SkiaBlurMask ? createElement(SkiaBlurMask, { blur: 5, style: 'normal' }) : null,
          )
        : null,
      // Outer soft floor bounce wash + inner bright spot pool
      SkiaOval
        ? createElement(
            SkiaOval,
            {
              color: 'rgba(235, 243, 255, 0.20)',
              height: 9,
              width: 60,
              x: floorGlowXDV,
              y: barTop + height - 5,
            },
            SkiaBlurMask ? createElement(SkiaBlurMask, { blur: 3.5, style: 'normal' }) : null,
          )
        : null,
      SkiaOval
        ? createElement(
            SkiaOval,
            {
              color: 'rgba(255, 255, 255, 0.30)',
              height: 4.5,
              width: 34,
              x: floorCoreXDV,
              y: barTop + height - 2.6,
            },
            SkiaBlurMask ? createElement(SkiaBlurMask, { blur: 1.8, style: 'normal' }) : null,
          )
        : null,
    ),
    // Unclipped top self-lit white filament: soft atmospheric halo + razor-crisp inner LED core (strictly rigid, zero deformation)
    createElement(
      SkiaRoundedRect,
      {
        color: 'rgba(225, 238, 255, 0.62)',
        height: 3.6,
        opacity: haloOpacityDV,
        r: 1.8,
        width: LAMP_HALF_WIDTH * 2 + 4,
        x: tubeHaloXDV,
        y: barTop - 0.1,
      },
      SkiaBlurMask ? createElement(SkiaBlurMask, { blur: 4.2, style: 'normal' }) : null,
    ),
    createElement(
      SkiaRoundedRect,
      {
        color: '#FFFFFF',
        height: 2.3,
        r: 1.15,
        width: LAMP_HALF_WIDTH * 2,
        x: tubeXDV,
        y: barTop + 0.55,
      },
      SkiaBlurMask ? createElement(SkiaBlurMask, { blur: 1.4, style: 'solid' }) : null,
    ),
  );
});

/**
 * Clean non-Skia OTA SVG fallback: sharp high-contrast beam inside obsidian pill.
 */
const SvgSpotlightBeamFallback = memo(function SvgSpotlightBeamFallback({
  width,
  height,
  lampXSV,
  beamFootXSV,
}: {
  width: number;
  height: number;
  lampXSV: SharedValue<number>;
  beamFootXSV: Readonly<SharedValue<number>>;
}) {
  const beamPathProps = useAnimatedProps(() => {
    const lx = Number.isFinite(lampXSV.value) ? lampXSV.value : width * 0.5;
    const fx = Number.isFinite(beamFootXSV.value) ? beamFootXSV.value : width * 0.5;
    return {
      d: `M ${(lx - LAMP_HALF_WIDTH).toFixed(1)} 1.5 L ${(lx + LAMP_HALF_WIDTH).toFixed(1)} 1.5 L ${(fx + BEAM_BOTTOM_HALF_WIDTH).toFixed(1)} ${height} L ${(fx - BEAM_BOTTOM_HALF_WIDTH).toFixed(1)} ${height} Z`,
    };
  });

  const tubeProps = useAnimatedProps(() => ({
    x: lampXSV.value - LAMP_HALF_WIDTH,
  }));

  const floorProps = useAnimatedProps(() => ({
    cx: beamFootXSV.value,
  }));

  if (width <= 0) return null;

  return (
    <Svg height={height} pointerEvents="none" style={StyleSheet.absoluteFill} width={width}>
      <Defs>
        <ClipPath id="spotObsidianClip">
          <Rect height={height} rx={SPOTLIGHT_BAR_RADIUS} width={width} x={0} y={0} />
        </ClipPath>
        <SvgLinearGradient id="spotObsidianBeam" x1="0" x2="0" y1="0" y2="1">
          <Stop offset="0%" stopColor="#FFFFFF" stopOpacity={0.44} />
          <Stop offset="62%" stopColor="#F5F8FF" stopOpacity={0.14} />
          <Stop offset="100%" stopColor="#F5F8FF" stopOpacity={0.0} />
        </SvgLinearGradient>
      </Defs>
      <AnimatedPath
        animatedProps={beamPathProps}
        clipPath="url(#spotObsidianClip)"
        fill="url(#spotObsidianBeam)"
      />
      <AnimatedEllipse
        animatedProps={floorProps}
        clipPath="url(#spotObsidianClip)"
        cy={height - 1}
        fill="#FFFFFF"
        fillOpacity={0.22}
        rx={26}
        ry={3.5}
      />
      <AnimatedRect
        animatedProps={tubeProps}
        fill="#FFFFFF"
        height={2.6}
        rx={1.3}
        width={LAMP_HALF_WIDTH * 2}
        y={0.4}
      />
    </Svg>
  );
});

/**
 * 03 · 柔光追踪 (Obsidian Spotlight Pill)
 * High-contrast dark charcoal/obsidian rounded-rect pill (`r=19dp`, zero double-line top rail)
 * with self-lit pure-white short filament (6dp upward halo bleed) & bold tanh-saturated pendulum beam.
 */
export function SpotlightTrackTabBar({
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
  const skiaReady = useMemo(() => isSkiaRuntimeAvailable(), []);
  const xSV = useSharedValue(initialIndex);
  const vxSV = useSharedValue(0);
  const xTargetSV = useSharedValue(initialIndex);
  const thetaSV = useSharedValue(0);
  const omegaSV = useSharedValue(0);
  const draggingSV = useSharedValue(false);
  const lampXSV = useSharedValue(0);
  const bounceActiveSV = useSharedValue(false);
  const bounceCountSV = useSharedValue(0);
  const bounceElapsedSV = useSharedValue(0);
  const bounceLastSlotSV = useSharedValue(initialIndex);
  const shellRecoilXSV = useSharedValue(0);
  const shellRecoilVxSV = useSharedValue(0);
  const wallFlashSV = useSharedValue(0);
  const dampingCodeRefSV = useSharedValue(dampingLevelToCode(dampingLevel));

  useEffect(() => {
    dampingCodeRefSV.value = dampingLevelToCode(dampingLevel);
  }, [dampingCodeRefSV, dampingLevel]);
  const reducedMotionRef = useRef(false);
  const wallHapticRef = useRef<(speed: number) => void>(() => {});
  const tickHapticRef = useRef<() => void>(() => {});
  const commitIndexRef = useRef<(idx: number, ecc?: number, skip?: boolean) => void>(() => {});
  const slotWidthRefSV = useSharedValue(0);
  const lastLayoutSlotWidthRef = useRef(0);
  // Low-power 25Hz foreground-only gyroscope gravity sway (+/-4.8deg, zero frameCallback wake at rest)
  const { tiltXSV } = useTabBarTilt({ enabled: true });

  const callWallHaptic = useCallback((speed: number) => {
    wallHapticRef.current(speed);
  }, []);
  const callTickHaptic = useCallback(() => {
    tickHapticRef.current();
  }, []);
  const callCommitIndex = useCallback((idx: number) => {
    commitIndexRef.current(idx, 0, true);
  }, []);

  const beamFootXDV = useDerivedValue(() => {
    const slotW = slotWidthRefSV.value;
    const baseLx = lampXSV.value;
    if (slotW <= 0) return baseLx;
    const theta = Number.isFinite(thetaSV.value) ? thetaSV.value : 0;
    const tiltX = Number.isFinite(tiltXSV.value) ? tiltXSV.value : 0;
    const visDeg = resolveSpotlightVisualAngleDeg(theta + tiltX * SPOTLIGHT_GYRO_MAX_SWAY_DEG);
    return baseLx + SHARED_BAR_HEIGHT * Math.tan((visDeg * Math.PI) / 180);
  });

  const beamFootSlotDV = useDerivedValue(() => {
    const slotW = slotWidthRefSV.value;
    if (slotW <= 0) return xSV.value;
    const theta = Number.isFinite(thetaSV.value) ? thetaSV.value : 0;
    const tiltX = Number.isFinite(tiltXSV.value) ? tiltXSV.value : 0;
    const visDeg = resolveSpotlightVisualAngleDeg(theta + tiltX * SPOTLIGHT_GYRO_MAX_SWAY_DEG);
    return xSV.value + (SHARED_BAR_HEIGHT * Math.tan((visDeg * Math.PI) / 180)) / slotW;
  });

  const stepWorklet = useCallback(
    (dt: number) => {
      'worklet';
      if (bounceActiveSV.value) {
        const prevVx = vxSV.value;
        const rb = {
          active: true,
          x: xSV.value,
          vx: vxSV.value,
          lastSlot: bounceLastSlotSV.value,
          bounces: bounceCountSV.value,
          elapsed: bounceElapsedSV.value,
          shellRecoilX: shellRecoilXSV.value,
          shellRecoilVx: shellRecoilVxSV.value,
          wallFlash: wallFlashSV.value,
        };
        const res = stepRigidBounceRail(rb, dt, dampingCodeRefSV.value, SPOTLIGHT_RIGID_BOUNCE_CONFIG);
        xSV.value = rb.x;
        vxSV.value = rb.vx;
        bounceLastSlotSV.value = rb.lastSlot;
        bounceCountSV.value = rb.bounces;
        bounceElapsedSV.value = rb.elapsed;
        shellRecoilXSV.value = rb.shellRecoilX;
        shellRecoilVxSV.value = rb.shellRecoilVx;
        wallFlashSV.value = rb.wallFlash;

        // Rigid lamp head collision injects angular impulse directly into the hanging spotlight beam pendulum
        const safeDt = Math.max(0.004, Math.min(0.032, dt));
        const dragAx = (rb.vx - prevVx - res.impactDeltaVx) / safeDt;
        const w0 = SPOTLIGHT_PENDULUM_OMEGA0;
        const twoZetaW0 = 2 * SPOTLIGHT_PENDULUM_ZETA * w0;
        let th = thetaSV.value;
        let om = omegaSV.value;
        if (res.impactDeltaVx !== 0) {
          om += -11.5 * res.impactDeltaVx;
        }
        const subDt = safeDt * 0.25;
        for (let s = 0; s < 4; s += 1) {
          const alpha = -w0 * w0 * th - twoZetaW0 * om - 14.0 * dragAx;
          om += alpha * subDt;
          th += om * subDt;
          if (th > 48) {
            th = 48;
            if (om > 0) om *= 0.2;
          } else if (th < -48) {
            th = -48;
            if (om < 0) om *= 0.2;
          }
        }
        thetaSV.value = th;
        omegaSV.value = om;

        const slotW = slotWidthRefSV.value;
        if (slotW > 0) {
          lampXSV.value = SHARED_TRACK_PADDING_X + (rb.x + 0.5) * slotW;
        }

        if (res.wallImpactSide !== 0) {
          runOnJS(callWallHaptic)(res.wallImpactSpeed);
        } else if (res.crossedSlot >= 0) {
          runOnJS(callTickHaptic)();
        }

        if (!res.coasting) {
          bounceActiveSV.value = false;
          const settled =
            res.settledSlot >= 0
              ? res.settledSlot
              : Math.max(0, Math.min(TAB_COUNT - 1, Math.round(rb.x)));
          xTargetSV.value = settled;
          runOnJS(callCommitIndex)(settled);
        }
        return true;
      }

      const st = {
        x: xSV.value,
        vx: vxSV.value,
        xTarget: xTargetSV.value,
        theta: thetaSV.value,
        omega: omegaSV.value,
      };
      const active = stepSpotlightPendulum(st, dt, draggingSV.value);
      xSV.value = st.x;
      vxSV.value = st.vx;
      xTargetSV.value = st.xTarget;
      thetaSV.value = st.theta;
      omegaSV.value = st.omega;

      let recoilMoving = false;
      if (shellRecoilXSV.value !== 0 || shellRecoilVxSV.value !== 0) {
        const rs = { shellRecoilX: shellRecoilXSV.value, shellRecoilVx: shellRecoilVxSV.value };
        recoilMoving = stepShellRecoil(rs, dt);
        shellRecoilXSV.value = rs.shellRecoilX;
        shellRecoilVxSV.value = rs.shellRecoilVx;
      }
      if (wallFlashSV.value > 0) {
        wallFlashSV.value = Math.max(0, wallFlashSV.value - dt * 9.5);
      }

      const slotW = slotWidthRefSV.value;
      if (slotW > 0) {
        lampXSV.value = SHARED_TRACK_PADDING_X + (st.x + 0.5) * slotW;
      }
      return active || recoilMoving || wallFlashSV.value > 0.01;
    },
    [
      bounceActiveSV,
      bounceCountSV,
      bounceElapsedSV,
      bounceLastSlotSV,
      callCommitIndex,
      callTickHaptic,
      callWallHaptic,
      dampingCodeRefSV,
      draggingSV,
      lampXSV,
      omegaSV,
      shellRecoilVxSV,
      shellRecoilXSV,
      slotWidthRefSV,
      thetaSV,
      vxSV,
      wallFlashSV,
      xSV,
      xTargetSV,
    ],
  );

  const physicsLoop = usePhysicsFrameLoop(stepWorklet);

  const handleOptimisticSelect = useCallback(
    (nextIndex: number) => {
      bounceActiveSV.value = false;
      if (reducedMotionRef.current) {
        physicsLoop.stopFromJS();
        xSV.value = nextIndex;
        vxSV.value = 0;
        xTargetSV.value = nextIndex;
        thetaSV.value = 0;
        omegaSV.value = 0;
        shellRecoilXSV.value = 0;
        shellRecoilVxSV.value = 0;
        wallFlashSV.value = 0;
        const slotW = lastLayoutSlotWidthRef.current;
        if (slotW > 0) {
          lampXSV.value = SHARED_TRACK_PADDING_X + (nextIndex + 0.5) * slotW;
        }
        return;
      }
      xTargetSV.value = nextIndex;
      physicsLoop.wakeFromJS();
    },
    [
      bounceActiveSV,
      lampXSV,
      omegaSV,
      physicsLoop,
      shellRecoilVxSV,
      shellRecoilXSV,
      thetaSV,
      vxSV,
      wallFlashSV,
      xSV,
      xTargetSV,
    ],
  );

  const controller = useTabBarController({
    activeTab,
    onSelectTab,
    visualMode,
    dominantHex,
    space,
    barHeight: SHARED_BAR_HEIGHT,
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
  wallHapticRef.current = controller.triggerWallImpactHaptic;
  tickHapticRef.current = controller.triggerThrottledTickHaptic;
  commitIndexRef.current = controller.commitIndex;

  useEffect(() => {
    const prevSlotW = lastLayoutSlotWidthRef.current;
    lastLayoutSlotWidthRef.current = controller.innerSlotWidth;
    slotWidthRefSV.value = controller.innerSlotWidth;
    if (controller.innerSlotWidth > 0 && Math.abs(prevSlotW - controller.innerSlotWidth) > 0.5) {
      runOnUI(
        (slotW: number, xs: SharedValue<number>, lxs: SharedValue<number>) => {
          'worklet';
          lxs.value = SHARED_TRACK_PADDING_X + (xs.value + 0.5) * slotW;
        },
      )(controller.innerSlotWidth, xSV, lampXSV);
    }
  }, [controller.innerSlotWidth, lampXSV, slotWidthRefSV, xSV]);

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
          lastScrubIdxSV.value = idx;
          const slotW = slotWidthRefSV.value;
          if (reducedMotionSV.value) {
            xSV.value = idx;
            vxSV.value = 0;
            xTargetSV.value = idx;
            thetaSV.value = 0;
            omegaSV.value = 0;
            if (slotW > 0) {
              lampXSV.value = SHARED_TRACK_PADDING_X + (idx + 0.5) * slotW;
            }
            runOnJS(triggerSelectionHaptic)();
            return;
          }
          draggingSV.value = true;
          if (slotW > 0) {
            xTargetSV.value = Math.max(0, Math.min(4, (x - SHARED_TRACK_PADDING_X) / slotW - 0.5));
            wakeFromUI();
          }
          runOnJS(triggerSelectionHaptic)();
        },
        onScrubUpdate: (x, idx) => {
          'worklet';
          const slotW = slotWidthRefSV.value;
          if (reducedMotionSV.value) {
            if (idx !== lastScrubIdxSV.value) {
              lastScrubIdxSV.value = idx;
              xSV.value = idx;
              vxSV.value = 0;
              xTargetSV.value = idx;
              thetaSV.value = 0;
              omegaSV.value = 0;
              if (slotW > 0) {
                lampXSV.value = SHARED_TRACK_PADDING_X + (idx + 0.5) * slotW;
              }
              runOnJS(triggerSelectionHaptic)();
            }
            return;
          }
          if (slotW > 0) {
            xTargetSV.value = Math.max(0, Math.min(4, (x - SHARED_TRACK_PADDING_X) / slotW - 0.5));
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
            xSV.value = idx;
            vxSV.value = 0;
            xTargetSV.value = idx;
            thetaSV.value = 0;
            omegaSV.value = 0;
            const slotW = slotWidthRefSV.value;
            if (slotW > 0) {
              lampXSV.value = SHARED_TRACK_PADDING_X + (idx + 0.5) * slotW;
            }
            runOnJS(commitIndex)(idx, 0, true);
            return;
          }
          const slotW = slotWidthRefSV.value;
          const dCode = dampingCodeSV.value;
          dampingCodeRefSV.value = dCode;
          const tier = resolveFlingTier(velocityX, dCode);
          if (tier === 'extreme' && slotW > 0) {
            vxSV.value = clampFlingSlotVelocity(velocityX, slotW);
            bounceLastSlotSV.value = idx;
            bounceCountSV.value = 0;
            bounceElapsedSV.value = 0;
            bounceActiveSV.value = true;
            wakeFromUI();
            return;
          }
          const targetIdx =
            tier === 'glide' ? resolveGlideTargetSlot(idx, velocityX, dCode, 1.1) : idx;
          if (tier === 'glide' && slotW > 0) {
            vxSV.value = Math.max(-16, Math.min(16, velocityX / slotW));
          }
          xTargetSV.value = targetIdx;
          wakeFromUI();
          runOnJS(commitIndex)(targetIdx, 0, true);
        },
        onScrubCancel: () => {
          'worklet';
          draggingSV.value = false;
          bounceActiveSV.value = false;
          if (reducedMotionSV.value) {
            const target = activeIndexSV.value;
            xSV.value = target;
            vxSV.value = 0;
            xTargetSV.value = target;
            thetaSV.value = 0;
            omegaSV.value = 0;
            const slotW = slotWidthRefSV.value;
            if (slotW > 0) {
              lampXSV.value = SHARED_TRACK_PADDING_X + (target + 0.5) * slotW;
            }
            return;
          }
          xTargetSV.value = activeIndexSV.value;
          wakeFromUI();
        },
      }),
    [
      activeIndexSV,
      bounceActiveSV,
      bounceCountSV,
      bounceElapsedSV,
      bounceLastSlotSV,
      commitIndex,
      createArbitratedPanGesture,
      dampingCodeRefSV,
      dampingCodeSV,
      draggingSV,
      lampXSV,
      lastScrubIdxSV,
      omegaSV,
      reducedMotionSV,
      slotWidthRefSV,
      thetaSV,
      triggerSelectionHaptic,
      vxSV,
      wakeFromUI,
      xSV,
      xTargetSV,
    ],
  );

  const shellRecoilStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: shellRecoilXSV.value }],
  }));

  const isDark = controller.isDarkDock;

  return (
    <TabBarSeamBackdrop
      fadeMaskColor={fadeMaskColor}
      isPreview={isPreview}
      surfaceTone={surfaceTone}
    >
      <GestureDetector gesture={panGesture}>
        <Animated.View
          collapsable={false}
          onLayout={controller.handleTrackLayout}
          style={[
            styles.shell,
            {
              backgroundColor: isDark ? DARK_CONTEXT_OBSIDIAN_BG : LIGHT_CONTEXT_OBSIDIAN_BG,
              borderColor: isDark ? DARK_CONTEXT_BORDER : LIGHT_CONTEXT_BORDER,
            },
            shellRecoilStyle,
          ]}
        >
          {/* Soft borderless Android-safe downward drop shadow lip (zero elevation black box) */}
          <LinearGradient
            colors={
              isDark
                ? ['rgba(0, 0, 0, 0.34)', 'rgba(0, 0, 0, 0)']
                : ['rgba(17, 17, 20, 0.18)', 'rgba(17, 17, 20, 0)']
            }
            locations={[0, 1]}
            pointerEvents="none"
            style={styles.shellShadowLip}
          />
          {/* Subtle obsidian glass vertical depth sheen + top hairline rim catchlight */}
          <View pointerEvents="none" style={styles.shellInnerDepthClip}>
            <LinearGradient
              colors={
                isDark
                  ? ['rgba(255, 255, 255, 0.075)', 'rgba(255, 255, 255, 0.01)', 'rgba(0, 0, 0, 0.18)']
                  : ['rgba(255, 255, 255, 0.085)', 'rgba(255, 255, 255, 0.0)', 'rgba(0, 0, 0, 0.24)']
              }
              locations={[0, 0.45, 1]}
              style={StyleSheet.absoluteFill}
            />
            <View style={styles.shellTopInnerRim} />
          </View>
          {controller.trackWidth > 0 ? (
            skiaReady ? (
              <SkiaSpotlightBeamLayer
                beamFootXSV={beamFootXDV}
                height={SHARED_BAR_HEIGHT}
                lampXSV={lampXSV}
                wallFlashSV={wallFlashSV}
                width={controller.trackWidth}
              />
            ) : (
              <SvgSpotlightBeamFallback
                beamFootXSV={beamFootXDV}
                height={SHARED_BAR_HEIGHT}
                lampXSV={lampXSV}
                width={controller.trackWidth}
              />
            )
          ) : null}

          {TAB_ITEMS.map((item, idx) => (
            <SpotlightSlot
              badgeCaptureLockSV={controller.badgeCaptureLockSV}
              beamFootSlotSV={beamFootSlotDV}
              imUnreadCount={imUnreadCount}
              index={idx}
              isActive={item.key === controller.optimisticTab}
              item={item}
              key={item.key}
              onBadgeDragSuppress={controller.markDragEndSuppress}
              onClearAllImUnread={onClearAllImUnread}
              onPressTab={controller.handlePressTab}
            />
          ))}
        </Animated.View>
      </GestureDetector>
    </TabBarSeamBackdrop>
  );
}

const styles = StyleSheet.create({
  shell: {
    alignItems: 'center',
    borderRadius: SPOTLIGHT_BAR_RADIUS,
    borderWidth: 0.8,
    flexDirection: 'row',
    height: SHARED_BAR_HEIGHT,
    overflow: 'visible',
    paddingHorizontal: SHARED_TRACK_PADDING_X,
    position: 'relative',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.18,
    shadowRadius: 12,
  },
  bleedCanvas: {
    left: -0.8,
    position: 'absolute',
    zIndex: 1,
  },
  shellShadowLip: {
    borderBottomLeftRadius: 8,
    borderBottomRightRadius: 8,
    bottom: -6,
    height: 6,
    left: 14,
    position: 'absolute',
    right: 14,
    zIndex: 0,
  },
  shellInnerDepthClip: {
    borderRadius: SPOTLIGHT_BAR_RADIUS - 0.8,
    bottom: 0,
    left: 0,
    overflow: 'hidden',
    position: 'absolute',
    right: 0,
    top: 0,
    zIndex: 0,
  },
  shellTopInnerRim: {
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    height: 0.75,
    left: 14,
    position: 'absolute',
    right: 14,
    top: 0,
  },
  slotItem: {
    alignItems: 'center',
    flex: 1,
    height: '100%',
    justifyContent: 'center',
    position: 'relative',
    zIndex: 4,
  },
  iconHost: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  slotLabel: {
    ...typography.createControlLabelStyle(10),
    bottom: 6,
    color: '#FFFFFF',
    letterSpacing: 0.1,
    position: 'absolute',
  },
});
