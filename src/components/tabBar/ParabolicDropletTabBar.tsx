import { createElement, memo, useCallback, useEffect, useMemo, useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  runOnUI,
  useAnimatedProps,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, {
  Circle,
  Defs,
  Ellipse,
  Path,
  RadialGradient as SvgRadialGradient,
  Stop,
} from 'react-native-svg';

import { typography } from '../../design/tokens';
import { getSkiaModule, isSkiaRuntimeAvailable } from '../../utils/postcardSkiaRuntime';
import { DraggableBadge } from '../common/DraggableBadge';
import { TabBarGlyph } from './TabBarGlyph';
import { TabBarSeamBackdrop } from './TabBarSeamBackdrop';
import {
  computeBeadFlightStretch,
  createParabolicHighArcState,
  createParabolicSkippingState,
  launchParabolicBead,
  resolveFlingTier,
  resolveGlideTargetSlot,
  stepParabolicBead,
  stepParabolicSkipFlight,
  TAB_COUNT,
} from './tabBarPhysics';
import {
  SHARED_TRACK_PADDING_X,
  TAB_ITEMS,
  type TabBarVariantProps,
} from './tabBarShared';
import { usePhysicsFrameLoop } from './usePhysicsFrameLoop';
import { useTabBarController } from './useTabBarController';

const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedEllipse = Animated.createAnimatedComponent(Ellipse);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);

// Seamless full-width bottom-docked translucent fluid horizon (matches Ink Ribbon 0.88 light / 0.78 dark opacity)
const PARABOLIC_BAR_HEIGHT = 64;
const AIRSPACE_TOP_DP = 40; // Transparent pointerEvents="none" headroom for 27.5dp arc + 5.6dp orb + 1.28x stretch
const BEAD_RADIUS = 5.6; // 11.2dp sculptural glazed obsidian-ink / pearl-white ceramic orb
const REST_INDENT_DEPTH = 8.2; // Unmistakable sculpted cradle notch even at rest
const INDENT_HALF_WIDTH = 28;
const LIGHT_HORIZON_BG = 'rgba(255, 255, 255, 0.88)';
const DARK_HORIZON_BG = 'rgba(18, 19, 22, 0.78)';

function buildHorizonWithDentPath(
  width: number,
  barTop: number,
  totalHeight: number,
  cx: number,
  indentDepth: number,
): string {
  'worklet';
  const safeW = Number.isFinite(width) && width > INDENT_HALF_WIDTH * 2 + 8 ? width : 360;
  const safeCx = Number.isFinite(cx) ? cx : safeW * 0.5;
  const clampedX = Math.max(
    INDENT_HALF_WIDTH + 4,
    Math.min(safeW - INDENT_HALF_WIDTH - 4, safeCx),
  );
  const d = Number.isFinite(indentDepth) ? Math.max(0, indentDepth) : 0;
  const b = barTop + totalHeight;
  return [
    `M 0 ${barTop}`,
    `L ${clampedX - INDENT_HALF_WIDTH} ${barTop}`,
    `C ${clampedX - INDENT_HALF_WIDTH * 0.48} ${barTop} ${clampedX - INDENT_HALF_WIDTH * 0.40} ${barTop + d} ${clampedX} ${barTop + d}`,
    `C ${clampedX + INDENT_HALF_WIDTH * 0.40} ${barTop + d} ${clampedX + INDENT_HALF_WIDTH * 0.48} ${barTop} ${clampedX + INDENT_HALF_WIDTH} ${barTop}`,
    `L ${safeW} ${barTop}`,
    `L ${safeW} ${b}`,
    `L 0 ${b} Z`,
  ].join(' ');
}

function buildHorizonTopStrokePath(
  width: number,
  barTop: number,
  cx: number,
  indentDepth: number,
): string {
  'worklet';
  const safeW = Number.isFinite(width) && width > INDENT_HALF_WIDTH * 2 + 8 ? width : 360;
  const safeCx = Number.isFinite(cx) ? cx : safeW * 0.5;
  const clampedX = Math.max(
    INDENT_HALF_WIDTH + 4,
    Math.min(safeW - INDENT_HALF_WIDTH - 4, safeCx),
  );
  const d = Number.isFinite(indentDepth) ? Math.max(0, indentDepth) : 0;
  return [
    `M 0 ${barTop}`,
    `L ${clampedX - INDENT_HALF_WIDTH} ${barTop}`,
    `C ${clampedX - INDENT_HALF_WIDTH * 0.48} ${barTop} ${clampedX - INDENT_HALF_WIDTH * 0.40} ${barTop + d} ${clampedX} ${barTop + d}`,
    `C ${clampedX + INDENT_HALF_WIDTH * 0.40} ${barTop + d} ${clampedX + INDENT_HALF_WIDTH * 0.48} ${barTop} ${clampedX + INDENT_HALF_WIDTH} ${barTop}`,
    `L ${safeW} ${barTop}`,
  ].join(' ');
}

interface ParabolicSlotProps {
  index: number;
  item: (typeof TAB_ITEMS)[number];
  isActive: boolean;
  isDark: boolean;
  activeSlotSV: SharedValue<number>;
  dentSV: SharedValue<number>;
  imUnreadCount?: number;
  onClearAllImUnread?: () => void;
  badgeCaptureLockSV: SharedValue<boolean>;
  onBadgeDragSuppress: () => void;
  onPressTab: (tab: (typeof TAB_ITEMS)[number]['key']) => void;
}

const ParabolicSlot = memo(function ParabolicSlot({
  index,
  item,
  isActive,
  isDark,
  activeSlotSV,
  dentSV,
  imUnreadCount,
  onClearAllImUnread,
  badgeCaptureLockSV,
  onBadgeDragSuppress,
  onPressTab,
}: ParabolicSlotProps) {
  const hasImUnread = item.key === 'im' && typeof imUnreadCount === 'number' && imUnreadCount > 0;

  const emphasisSV = useDerivedValue(() => {
    const dist = Math.abs(index - activeSlotSV.value);
    return Math.max(0, Math.min(1, 1 - dist / 0.65));
  });

  // Strong elastic dip (~3.5-4.5dp) on landing impact, safely padded below deep 12.5dp crater
  const itemAnimatedStyle = useAnimatedStyle(() => {
    const isTarget = Math.abs(index - activeSlotSV.value) < 0.48;
    const pressDown = isTarget ? Math.min(4.6, dentSV.value * 0.38) : 0;
    const scale = 1 + emphasisSV.value * 0.04 - (pressDown > 0 ? pressDown * 0.016 : 0);
    return {
      transform: [{ translateY: pressDown }, { scale }],
    };
  });

  const labelAnimatedStyle = useAnimatedStyle(() => ({
    opacity: 0.46 + 0.54 * emphasisSV.value,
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
      style={styles.slotItem}
    >
      <Animated.View style={[styles.slotInner, itemAnimatedStyle]}>
        <View style={styles.iconHost}>
          <TabBarGlyph
            activeColor={isDark ? '#F7F8FA' : '#111114'}
            emphasisSV={emphasisSV}
            inactiveColor={isDark ? 'rgba(247, 248, 250, 0.42)' : 'rgba(17, 17, 20, 0.42)'}
            showDuotoneFill
            size={21}
            strokeWidth={1.75}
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
        </View>
        <Animated.Text
          allowFontScaling={false}
          numberOfLines={1}
          style={[
            styles.slotLabel,
            { color: isDark ? '#F7F8FA' : '#111114' },
            labelAnimatedStyle,
          ]}
        >
          {item.label}
        </Animated.Text>
      </Animated.View>
    </Pressable>
  );
});

/**
 * Primary Skia renderer: seamless docked pure-white horizon with sculptural 8.2dp cradle dent,
 * 11.2dp high-gloss obsidian-ink / pearl-white ceramic orb, specular catchlight, bottom bounce crescent,
 * and velocity-coupled teardrop stretch.
 */
const SkiaParabolicCanvas = memo(function SkiaParabolicCanvas({
  width,
  bodyHeight,
  isDark,
  beadXSV,
  beadYSV,
  beadVySV,
  dentSV,
}: {
  width: number;
  bodyHeight: number;
  isDark: boolean;
  beadXSV: SharedValue<number>;
  beadYSV: SharedValue<number>;
  beadVySV: SharedValue<number>;
  dentSV: SharedValue<number>;
}) {
  const skiaMod = getSkiaModule();
  const totalCanvasH = AIRSPACE_TOP_DP + bodyHeight;

  const fillPathDV = useDerivedValue(() => {
    const heightRatio = Math.min(1, beadYSV.value / 14);
    const activeIndent = REST_INDENT_DEPTH * (1 - heightRatio * 0.65) + dentSV.value * 0.42;
    return buildHorizonWithDentPath(width, AIRSPACE_TOP_DP, bodyHeight, beadXSV.value, activeIndent);
  });

  const strokePathDV = useDerivedValue(() => {
    const heightRatio = Math.min(1, beadYSV.value / 14);
    const activeIndent = REST_INDENT_DEPTH * (1 - heightRatio * 0.65) + dentSV.value * 0.42;
    return buildHorizonTopStrokePath(width, AIRSPACE_TOP_DP, beadXSV.value, activeIndent);
  });

  // Bead rests sculpted inside the 8.2dp cradle notch at y = 0
  const beadCenterYDV = useDerivedValue(() => {
    const restingY = AIRSPACE_TOP_DP + REST_INDENT_DEPTH - BEAD_RADIUS - 0.8 + dentSV.value * 0.36;
    return restingY - beadYSV.value;
  });

  const beadTransformDV = useDerivedValue(() => {
    const stretch = computeBeadFlightStretch(beadVySV.value);
    return [{ scaleX: stretch.scaleX }, { scaleY: stretch.scaleY }];
  });

  const beadOriginDV = useDerivedValue(() => ({
    x: beadXSV.value,
    y: beadCenterYDV.value,
  }));

  const highlightCenterDV = useDerivedValue(() => ({
    x: beadXSV.value - BEAD_RADIUS * 0.34,
    y: beadCenterYDV.value - BEAD_RADIUS * 0.36,
  }));

  const rimCatchXDV = useDerivedValue(() => beadXSV.value - BEAD_RADIUS * 0.42);
  const rimCatchYDV = useDerivedValue(() => beadCenterYDV.value + BEAD_RADIUS * 0.42);
  const specXDV = useDerivedValue(() => beadXSV.value - BEAD_RADIUS * 0.32);
  const specYDV = useDerivedValue(() => beadCenterYDV.value - BEAD_RADIUS * 0.34);
  const specHaloXDV = useDerivedValue(() => beadXSV.value - BEAD_RADIUS * 0.28);
  const specHaloYDV = useDerivedValue(() => beadCenterYDV.value - BEAD_RADIUS * 0.28);

  const shadowWidthDV = useDerivedValue(() => 14 + beadYSV.value * 0.45);
  const shadowXDV = useDerivedValue(() => beadXSV.value - shadowWidthDV.value * 0.5);
  const shadowYDV = useDerivedValue(
    () => AIRSPACE_TOP_DP + REST_INDENT_DEPTH * 0.78 + dentSV.value * 0.42,
  );
  const shadowOpacityDV = useDerivedValue(() =>
    Math.max(0.04, (isDark ? 0.48 : 0.3) * Math.exp(-beadYSV.value * 0.1)),
  );

  if (
    !skiaMod?.Canvas ||
    !skiaMod.Path ||
    !skiaMod.Circle ||
    !skiaMod.RadialGradient ||
    !skiaMod.Group ||
    width <= 0
  ) {
    return null;
  }

  const SkiaCanvas = skiaMod.Canvas;
  const SkiaPath = skiaMod.Path;
  const SkiaCircle = skiaMod.Circle;
  const SkiaRadialGradient = skiaMod.RadialGradient;
  const SkiaOval = skiaMod.Oval;
  const SkiaGroup = skiaMod.Group;
  const SkiaBlurMask = skiaMod.BlurMask;

  const shellBg = isDark ? DARK_HORIZON_BG : LIGHT_HORIZON_BG;
  const shellEdge = isDark ? 'rgba(255, 255, 255, 0.13)' : 'rgba(17, 17, 20, 0.10)';
  const horizonLiftShadow = isDark ? 'rgba(0, 0, 0, 0.36)' : 'rgba(17, 17, 20, 0.075)';
  const gradColors = isDark
    ? ['#FFFFFF', '#DCE1E8', '#8E96A3']
    : ['#4B4E56', '#141518', '#040507'];

  return createElement(
    SkiaCanvas,
    {
      pointerEvents: 'none',
      style: [styles.airspaceCanvas, { height: totalCanvasH, width }],
    },
    // Subtle sculpted upward ambient lift shadow so the pure-white horizon separates cleanly from white pages
    SkiaBlurMask
      ? createElement(
          SkiaPath,
          {
            color: horizonLiftShadow,
            path: strokePathDV,
            strokeWidth: 3.5,
            style: 'stroke',
          },
          createElement(SkiaBlurMask, { blur: 4.5, style: 'normal' }),
        )
      : null,
    createElement(SkiaPath, { color: shellBg, path: fillPathDV, style: 'fill' }),
    createElement(SkiaPath, {
      color: shellEdge,
      path: strokePathDV,
      strokeWidth: 0.9,
      style: 'stroke',
    }),
    // Grounded contact shadow seated cleanly in top cradle dent
    SkiaOval
      ? createElement(
          SkiaOval,
          {
            color: isDark ? '#000000' : '#111114',
            height: 4.4,
            opacity: shadowOpacityDV,
            width: shadowWidthDV,
            x: shadowXDV,
            y: shadowYDV,
          },
          SkiaBlurMask ? createElement(SkiaBlurMask, { blur: 2.2, style: 'normal' }) : null,
        )
      : null,
    // Sculptural 11.2dp high-gloss ceramic/ink orb with flight teardrop stretch
    createElement(
      SkiaGroup,
      { origin: beadOriginDV, transform: beadTransformDV },
      createElement(
        SkiaCircle,
        { cx: beadXSV, cy: beadCenterYDV, r: BEAD_RADIUS },
        createElement(SkiaRadialGradient, {
          c: highlightCenterDV,
          colors: gradColors,
          positions: [0, 0.56, 1],
          r: BEAD_RADIUS * 1.95,
        }),
      ),
      // Soft secondary glaze bloom behind the primary specular catchlight
      createElement(
        SkiaCircle,
        {
          color: isDark ? 'rgba(255, 255, 255, 0.34)' : 'rgba(255, 255, 255, 0.24)',
          cx: specHaloXDV,
          cy: specHaloYDV,
          r: 2.6,
        },
        SkiaBlurMask ? createElement(SkiaBlurMask, { blur: 1.3, style: 'normal' }) : null,
      ),
      // Crisp top-left glazed specular dot
      createElement(SkiaCircle, {
        color: isDark ? 'rgba(255, 255, 255, 0.98)' : 'rgba(255, 255, 255, 0.86)',
        cx: specXDV,
        cy: specYDV,
        r: 1.55,
      }),
      // Subtle lower environmental bounce crescent
      SkiaOval
        ? createElement(SkiaOval, {
            color: isDark ? 'rgba(255, 255, 255, 0.54)' : 'rgba(220, 228, 240, 0.40)',
            height: 1.9,
            width: BEAD_RADIUS * 0.9,
            x: rimCatchXDV,
            y: rimCatchYDV,
          })
        : null,
    ),
  );
});

/**
 * Clean non-Skia OTA SVG fallback preserving exact 11.2dp orb, 8.2dp cradle dent & teardrop stretch.
 */
const SvgParabolicFallback = memo(function SvgParabolicFallback({
  width,
  bodyHeight,
  isDark,
  beadXSV,
  beadYSV,
  beadVySV,
  dentSV,
}: {
  width: number;
  bodyHeight: number;
  isDark: boolean;
  beadXSV: SharedValue<number>;
  beadYSV: SharedValue<number>;
  beadVySV: SharedValue<number>;
  dentSV: SharedValue<number>;
}) {
  const totalCanvasH = AIRSPACE_TOP_DP + bodyHeight;

  const fillProps = useAnimatedProps(() => {
    const heightRatio = Math.min(1, beadYSV.value / 14);
    const activeIndent = REST_INDENT_DEPTH * (1 - heightRatio * 0.65) + dentSV.value * 0.42;
    return {
      d: buildHorizonWithDentPath(width, AIRSPACE_TOP_DP, bodyHeight, beadXSV.value, activeIndent),
    };
  });

  const strokeProps = useAnimatedProps(() => {
    const heightRatio = Math.min(1, beadYSV.value / 14);
    const activeIndent = REST_INDENT_DEPTH * (1 - heightRatio * 0.65) + dentSV.value * 0.42;
    return {
      d: buildHorizonTopStrokePath(width, AIRSPACE_TOP_DP, beadXSV.value, activeIndent),
    };
  });

  const beadProps = useAnimatedProps(() => {
    const stretch = computeBeadFlightStretch(beadVySV.value);
    const restingY = AIRSPACE_TOP_DP + REST_INDENT_DEPTH - BEAD_RADIUS - 0.8 + dentSV.value * 0.36;
    return {
      cx: beadXSV.value,
      cy: restingY - beadYSV.value,
      rx: BEAD_RADIUS * stretch.scaleX,
      ry: BEAD_RADIUS * stretch.scaleY,
    };
  });

  const shadowProps = useAnimatedProps(() => ({
    cx: beadXSV.value,
    cy: AIRSPACE_TOP_DP + REST_INDENT_DEPTH * 0.82 + dentSV.value * 0.42,
    fillOpacity: Math.max(0.04, (isDark ? 0.45 : 0.28) * Math.exp(-beadYSV.value * 0.1)),
    rx: 7 + beadYSV.value * 0.22,
  }));

  const specDotProps = useAnimatedProps(() => {
    const stretch = computeBeadFlightStretch(beadVySV.value);
    const restingY = AIRSPACE_TOP_DP + REST_INDENT_DEPTH - BEAD_RADIUS - 0.8 + dentSV.value * 0.36;
    const cy = restingY - beadYSV.value;
    return {
      cx: beadXSV.value - BEAD_RADIUS * 0.32 * stretch.scaleX,
      cy: cy - BEAD_RADIUS * 0.34 * stretch.scaleY,
    };
  });

  const bounceCrescentProps = useAnimatedProps(() => {
    const stretch = computeBeadFlightStretch(beadVySV.value);
    const restingY = AIRSPACE_TOP_DP + REST_INDENT_DEPTH - BEAD_RADIUS - 0.8 + dentSV.value * 0.36;
    const cy = restingY - beadYSV.value;
    return {
      cx: beadXSV.value,
      cy: cy + BEAD_RADIUS * 0.56 * stretch.scaleY,
      rx: BEAD_RADIUS * 0.42 * stretch.scaleX,
      ry: 0.9,
    };
  });

  if (width <= 0) return null;

  return (
    <Svg
      height={totalCanvasH}
      pointerEvents="none"
      style={[styles.airspaceCanvas, { height: totalCanvasH, width }]}
      width={width}
    >
      <Defs>
        <SvgRadialGradient cx="34%" cy="32%" id="sculpturalOrbGrad" r="70%">
          <Stop offset="0%" stopColor={isDark ? '#FFFFFF' : '#4B4E56'} stopOpacity={1} />
          <Stop offset="56%" stopColor={isDark ? '#DCE1E8' : '#141518'} stopOpacity={1} />
          <Stop offset="100%" stopColor={isDark ? '#8E96A3' : '#040507'} stopOpacity={1} />
        </SvgRadialGradient>
      </Defs>
      <AnimatedPath animatedProps={fillProps} fill={isDark ? DARK_HORIZON_BG : LIGHT_HORIZON_BG} />
      <AnimatedPath
        animatedProps={strokeProps}
        fill="none"
        stroke={isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(17, 17, 20, 0.09)'}
        strokeWidth={0.9}
      />
      <AnimatedEllipse
        animatedProps={shadowProps}
        fill={isDark ? '#000000' : '#111114'}
        ry={2}
      />
      <AnimatedEllipse animatedProps={beadProps} fill="url(#sculpturalOrbGrad)" />
      <AnimatedCircle
        animatedProps={specDotProps}
        fill={isDark ? 'rgba(255, 255, 255, 0.96)' : 'rgba(255, 255, 255, 0.78)'}
        r={1.55}
      />
      <AnimatedEllipse
        animatedProps={bounceCrescentProps}
        fill={isDark ? 'rgba(255, 255, 255, 0.48)' : 'rgba(220, 228, 240, 0.34)'}
      />
    </Svg>
  );
});

/**
 * 05 · 轻跃微珠 (Seamless Pure-White Fluid Horizon & 11.2dp Sculptural Orb)
 * Full-width bottom-docked pure `#FFFFFF` (dark `#121316`) horizon edge with 8.2dp sculpted cradle dent,
 * 11.2dp glossy obsidian-ink / pearl-white ceramic orb, high arcs (14.0-27.5dp), and elastic icon dip.
 */
export function ParabolicDropletTabBar({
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
  const insets = useSafeAreaInsets();
  const initialIndex = Math.max(
    0,
    TAB_ITEMS.findIndex((item) => item.key === activeTab),
  );
  const skiaReady = useMemo(() => isSkiaRuntimeAvailable(), []);
  const xSV = useSharedValue(initialIndex);
  const vxSV = useSharedValue(0);
  const xTargetSV = useSharedValue(initialIndex);
  const ySV = useSharedValue(0);
  const vySV = useSharedValue(0);
  const dentStateSV = useSharedValue(0);
  const vDentSV = useSharedValue(0);
  const lastImpactTargetDpSV = useSharedValue(0);
  const skipActiveSV = useSharedValue(false);
  const skipModeCodeSV = useSharedValue(0);
  const skipHopsSV = useSharedValue(0);
  const skipMaxHopsSV = useSharedValue(2);
  const skipElapsedSV = useSharedValue(0);
  const skipLockedTargetSV = useSharedValue(-1);
  const skipVertRestSV = useSharedValue(0.28);
  const skipHorizRetainSV = useSharedValue(0);
  const draggingSV = useSharedValue(false);
  const beadSlotSV = useSharedValue(initialIndex);
  const beadXSV = useSharedValue(0);
  const beadYSV = useSharedValue(0);
  const beadVySV = useSharedValue(0);
  const dentSV = useSharedValue(0);
  const slotWidthRefSV = useSharedValue(0);
  const lastLayoutSlotWidthRef = useRef(0);
  const reducedMotionRef = useRef(false);
  const landingHapticRef = useRef<() => void>(() => {});
  const wallHapticRef = useRef<(impactSpeedSlots: number) => void>(() => {});
  const commitIndexRef = useRef<
    (index: number, velocityX?: number, immediate?: boolean) => void
  >(() => {});
  const callLandingHaptic = useCallback(() => {
    landingHapticRef.current();
  }, []);
  const callSkipImpactHaptic = useCallback((impactSpeedDp: number) => {
    wallHapticRef.current(impactSpeedDp / 25);
  }, []);
  const callCommitIndex = useCallback((index: number) => {
    commitIndexRef.current(index, 0, true);
  }, []);

  const stepWorklet = useCallback(
    (dt: number) => {
      'worklet';
      if (skipActiveSV.value) {
        const skipSt = {
          active: true,
          mode: (skipModeCodeSV.value === 1 ? 'skipping' : 'high_arc') as 'high_arc' | 'skipping',
          x: xSV.value,
          vx: vxSV.value,
          y: ySV.value,
          vy: vySV.value,
          dent: dentStateSV.value,
          vDent: vDentSV.value,
          hops: skipHopsSV.value,
          maxHops: skipMaxHopsSV.value,
          elapsed: skipElapsedSV.value,
          lockedTargetSlot: skipLockedTargetSV.value,
          verticalRestitution: skipVertRestSV.value,
          horizRetain: skipHorizRetainSV.value,
        };
        const skipRes = stepParabolicSkipFlight(skipSt, dt);
        xSV.value = skipSt.x;
        vxSV.value = skipSt.vx;
        ySV.value = skipSt.y;
        vySV.value = skipSt.vy;
        dentStateSV.value = skipSt.dent;
        vDentSV.value = skipSt.vDent;
        skipHopsSV.value = skipSt.hops;
        skipMaxHopsSV.value = skipSt.maxHops;
        skipElapsedSV.value = skipSt.elapsed;
        skipLockedTargetSV.value = skipSt.lockedTargetSlot;
        skipVertRestSV.value = skipSt.verticalRestitution;
        skipHorizRetainSV.value = skipSt.horizRetain;

        beadSlotSV.value = skipSt.x;
        const slotW = slotWidthRefSV.value;
        if (slotW > 0) {
          beadXSV.value = SHARED_TRACK_PADDING_X + (skipSt.x + 0.5) * slotW;
        }
        beadYSV.value = skipSt.y;
        beadVySV.value = skipSt.vy;
        dentSV.value = skipSt.dent;

        if (skipRes.landed) {
          runOnJS(callSkipImpactHaptic)(skipRes.impactSpeedDp);
        }
        if (!skipRes.active) {
          skipActiveSV.value = false;
          xTargetSV.value = skipRes.settledSlot;
          runOnJS(callCommitIndex)(skipRes.settledSlot);
        }
        return skipRes.active;
      }

      const st = {
        x: xSV.value,
        vx: vxSV.value,
        xTarget: xTargetSV.value,
        y: ySV.value,
        vy: vySV.value,
        dent: dentStateSV.value,
        vDent: vDentSV.value,
        lastImpactTargetDp: lastImpactTargetDpSV.value,
      };
      const res = stepParabolicBead(st, dt, draggingSV.value);
      xSV.value = st.x;
      vxSV.value = st.vx;
      xTargetSV.value = st.xTarget;
      ySV.value = st.y;
      vySV.value = st.vy;
      dentStateSV.value = st.dent;
      vDentSV.value = st.vDent;
      lastImpactTargetDpSV.value = st.lastImpactTargetDp;

      beadSlotSV.value = st.x;
      const slotW = slotWidthRefSV.value;
      if (slotW > 0) {
        beadXSV.value = SHARED_TRACK_PADDING_X + (st.x + 0.5) * slotW;
      }
      beadYSV.value = st.y;
      beadVySV.value = st.vy;
      dentSV.value = st.dent;

      if (res.landed) {
        runOnJS(callLandingHaptic)();
      }
      return res.active;
    },
    [
      beadSlotSV,
      beadVySV,
      beadXSV,
      beadYSV,
      callCommitIndex,
      callLandingHaptic,
      callSkipImpactHaptic,
      dentSV,
      dentStateSV,
      draggingSV,
      lastImpactTargetDpSV,
      skipActiveSV,
      skipElapsedSV,
      skipHopsSV,
      skipHorizRetainSV,
      skipLockedTargetSV,
      skipMaxHopsSV,
      skipModeCodeSV,
      skipVertRestSV,
      slotWidthRefSV,
      vDentSV,
      vxSV,
      vySV,
      xSV,
      xTargetSV,
      ySV,
    ],
  );

  const physicsLoop = usePhysicsFrameLoop(stepWorklet);

  const handleOptimisticSelect = useCallback(
    (nextIndex: number) => {
      if (reducedMotionRef.current) {
        physicsLoop.stopFromJS();
        skipActiveSV.value = false;
        xSV.value = nextIndex;
        vxSV.value = 0;
        xTargetSV.value = nextIndex;
        ySV.value = 0;
        vySV.value = 0;
        dentStateSV.value = 0;
        vDentSV.value = 0;
        lastImpactTargetDpSV.value = 0;
        beadSlotSV.value = nextIndex;
        const slotW = lastLayoutSlotWidthRef.current;
        if (slotW > 0) {
          beadXSV.value = SHARED_TRACK_PADDING_X + (nextIndex + 0.5) * slotW;
        }
        beadYSV.value = 0;
        beadVySV.value = 0;
        dentSV.value = 0;
        return;
      }
      runOnUI(
        (
          target: number,
          sas: SharedValue<boolean>,
          xs: SharedValue<number>,
          vxs: SharedValue<number>,
          xts: SharedValue<number>,
          ys: SharedValue<number>,
          vys: SharedValue<number>,
          ds: SharedValue<number>,
          vds: SharedValue<number>,
          lis: SharedValue<number>,
        ) => {
          'worklet';
          sas.value = false;
          const st = {
            x: xs.value,
            vx: vxs.value,
            xTarget: xts.value,
            y: ys.value,
            vy: vys.value,
            dent: ds.value,
            vDent: vds.value,
            lastImpactTargetDp: lis.value,
          };
          launchParabolicBead(st, target);
          xs.value = st.x;
          vxs.value = st.vx;
          xts.value = st.xTarget;
          ys.value = st.y;
          vys.value = st.vy;
          ds.value = st.dent;
          vds.value = st.vDent;
          lis.value = st.lastImpactTargetDp;
        },
      )(
        nextIndex,
        skipActiveSV,
        xSV,
        vxSV,
        xTargetSV,
        ySV,
        vySV,
        dentStateSV,
        vDentSV,
        lastImpactTargetDpSV,
      );
      physicsLoop.wakeFromJS();
    },
    [
      beadSlotSV,
      beadVySV,
      beadXSV,
      beadYSV,
      dentSV,
      dentStateSV,
      lastImpactTargetDpSV,
      physicsLoop,
      skipActiveSV,
      vDentSV,
      vxSV,
      vySV,
      xSV,
      xTargetSV,
      ySV,
    ],
  );

  const controller = useTabBarController({
    activeTab,
    onSelectTab,
    visualMode,
    dominantHex,
    space,
    barHeight: PARABOLIC_BAR_HEIGHT,
    trackPaddingX: SHARED_TRACK_PADDING_X,
    bottomInsetDp: isPreview ? 0 : Math.max(0, insets.bottom),
    dampingLevel,
    isPreview,
    onLongPressBar,
    onLongPressScrubDelta,
    onLongPressScrubEnd,
    onUserInteract,
    onOptimisticSelectIndex: handleOptimisticSelect,
  });

  reducedMotionRef.current = controller.reducedMotion;
  landingHapticRef.current = controller.triggerLightImpactHaptic;
  wallHapticRef.current = controller.triggerWallImpactHaptic;
  commitIndexRef.current = controller.commitIndex;

  useEffect(() => {
    const prevSlotW = lastLayoutSlotWidthRef.current;
    lastLayoutSlotWidthRef.current = controller.innerSlotWidth;
    slotWidthRefSV.value = controller.innerSlotWidth;
    if (controller.innerSlotWidth > 0 && Math.abs(prevSlotW - controller.innerSlotWidth) > 0.5) {
      if (prevSlotW === 0) {
        beadXSV.value = SHARED_TRACK_PADDING_X + (initialIndex + 0.5) * controller.innerSlotWidth;
      } else {
        runOnUI((slotW: number, xs: SharedValue<number>, bxs: SharedValue<number>) => {
          'worklet';
          bxs.value = SHARED_TRACK_PADDING_X + (xs.value + 0.5) * slotW;
        })(controller.innerSlotWidth, xSV, beadXSV);
      }
    }
  }, [beadXSV, controller.innerSlotWidth, initialIndex, slotWidthRefSV, xSV]);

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
          skipActiveSV.value = false;
          lastScrubIdxSV.value = idx;
          const slotW = slotWidthRefSV.value;
          if (reducedMotionSV.value) {
            xSV.value = idx;
            vxSV.value = 0;
            xTargetSV.value = idx;
            ySV.value = 0;
            vySV.value = 0;
            dentStateSV.value = 0;
            vDentSV.value = 0;
            beadSlotSV.value = idx;
            if (slotW > 0) beadXSV.value = SHARED_TRACK_PADDING_X + (idx + 0.5) * slotW;
            beadYSV.value = 0;
            beadVySV.value = 0;
            dentSV.value = 0;
            runOnJS(triggerSelectionHaptic)();
            return;
          }
          draggingSV.value = true;
          if (slotW > 0) {
            xTargetSV.value = Math.max(
              0,
              Math.min(TAB_COUNT - 1, (x - SHARED_TRACK_PADDING_X) / slotW - 0.5),
            );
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
              ySV.value = 0;
              vySV.value = 0;
              dentStateSV.value = 0;
              vDentSV.value = 0;
              beadSlotSV.value = idx;
              if (slotW > 0) beadXSV.value = SHARED_TRACK_PADDING_X + (idx + 0.5) * slotW;
              beadYSV.value = 0;
              beadVySV.value = 0;
              dentSV.value = 0;
              runOnJS(triggerSelectionHaptic)();
            }
            return;
          }
          if (slotW > 0) {
            xTargetSV.value = Math.max(
              0,
              Math.min(TAB_COUNT - 1, (x - SHARED_TRACK_PADDING_X) / slotW - 0.5),
            );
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
            skipActiveSV.value = false;
            xSV.value = idx;
            vxSV.value = 0;
            xTargetSV.value = idx;
            ySV.value = 0;
            vySV.value = 0;
            dentStateSV.value = 0;
            vDentSV.value = 0;
            beadSlotSV.value = idx;
            const slotW = slotWidthRefSV.value;
            if (slotW > 0) beadXSV.value = SHARED_TRACK_PADDING_X + (idx + 0.5) * slotW;
            beadYSV.value = 0;
            beadVySV.value = 0;
            dentSV.value = 0;
            runOnJS(commitIndex)(idx, 0, true);
            return;
          }
          const tier = resolveFlingTier(velocityX, dampingCodeSV.value);
          if (tier === 'extreme') {
            // Tier 2 skipping-stone (打水漂): constant Newtonian vx in air, decaying heights & surface friction per bounce
            const slotW = slotWidthRefSV.value > 1 ? slotWidthRefSV.value : 70;
            const skipSt = createParabolicSkippingState(
              xSV.value,
              velocityX,
              slotW,
              dampingCodeSV.value,
              dentStateSV.value,
              vDentSV.value,
            );
            xSV.value = skipSt.x;
            vxSV.value = skipSt.vx;
            ySV.value = skipSt.y;
            vySV.value = skipSt.vy;
            dentStateSV.value = skipSt.dent;
            vDentSV.value = skipSt.vDent;
            skipModeCodeSV.value = 1;
            skipHopsSV.value = skipSt.hops;
            skipMaxHopsSV.value = skipSt.maxHops;
            skipElapsedSV.value = skipSt.elapsed;
            skipLockedTargetSV.value = skipSt.lockedTargetSlot;
            skipVertRestSV.value = skipSt.verticalRestitution;
            skipHorizRetainSV.value = skipSt.horizRetain;
            skipActiveSV.value = true;
            wakeFromUI();
            return;
          }
          if (tier === 'glide') {
            // Tier 1 high ballistic parabola directly onto target slot + subtle in-place crater settle bounce
            const targetIdx = resolveGlideTargetSlot(idx, velocityX, dampingCodeSV.value, 1.05);
            const arcSt = createParabolicHighArcState(
              xSV.value,
              targetIdx,
              dentStateSV.value,
              vDentSV.value,
            );
            xSV.value = arcSt.x;
            vxSV.value = arcSt.vx;
            ySV.value = arcSt.y;
            vySV.value = arcSt.vy;
            dentStateSV.value = arcSt.dent;
            vDentSV.value = arcSt.vDent;
            skipModeCodeSV.value = 0;
            skipHopsSV.value = arcSt.hops;
            skipMaxHopsSV.value = arcSt.maxHops;
            skipElapsedSV.value = arcSt.elapsed;
            skipLockedTargetSV.value = arcSt.lockedTargetSlot;
            skipVertRestSV.value = arcSt.verticalRestitution;
            skipHorizRetainSV.value = arcSt.horizRetain;
            skipActiveSV.value = true;
            wakeFromUI();
            return;
          }
          if (Math.abs(idx - xSV.value) > 0.14) {
            const arcSt = createParabolicHighArcState(
              xSV.value,
              idx,
              dentStateSV.value,
              vDentSV.value,
            );
            xSV.value = arcSt.x;
            vxSV.value = arcSt.vx;
            ySV.value = arcSt.y;
            vySV.value = arcSt.vy;
            dentStateSV.value = arcSt.dent;
            vDentSV.value = arcSt.vDent;
            skipModeCodeSV.value = 0;
            skipHopsSV.value = arcSt.hops;
            skipMaxHopsSV.value = arcSt.maxHops;
            skipElapsedSV.value = arcSt.elapsed;
            skipLockedTargetSV.value = arcSt.lockedTargetSlot;
            skipVertRestSV.value = arcSt.verticalRestitution;
            skipHorizRetainSV.value = arcSt.horizRetain;
            skipActiveSV.value = true;
            wakeFromUI();
            return;
          }
          const st = {
            x: xSV.value,
            vx: vxSV.value,
            xTarget: xTargetSV.value,
            y: ySV.value,
            vy: vySV.value,
            dent: dentStateSV.value,
            vDent: vDentSV.value,
            lastImpactTargetDp: lastImpactTargetDpSV.value,
          };
          launchParabolicBead(st, idx);
          xTargetSV.value = st.xTarget;
          vySV.value = st.vy;
          wakeFromUI();
          runOnJS(commitIndex)(idx, 0, true);
        },
        onScrubCancel: () => {
          'worklet';
          draggingSV.value = false;
          skipActiveSV.value = false;
          if (reducedMotionSV.value) {
            const target = activeIndexSV.value;
            xSV.value = target;
            vxSV.value = 0;
            xTargetSV.value = target;
            ySV.value = 0;
            vySV.value = 0;
            dentStateSV.value = 0;
            vDentSV.value = 0;
            beadSlotSV.value = target;
            const slotW = slotWidthRefSV.value;
            if (slotW > 0) beadXSV.value = SHARED_TRACK_PADDING_X + (target + 0.5) * slotW;
            beadYSV.value = 0;
            beadVySV.value = 0;
            dentSV.value = 0;
            return;
          }
          xTargetSV.value = activeIndexSV.value;
          wakeFromUI();
        },
      }),
    [
      activeIndexSV,
      beadSlotSV,
      beadVySV,
      beadXSV,
      beadYSV,
      commitIndex,
      createArbitratedPanGesture,
      dampingCodeSV,
      dentSV,
      dentStateSV,
      draggingSV,
      lastImpactTargetDpSV,
      lastScrubIdxSV,
      reducedMotionSV,
      skipActiveSV,
      skipElapsedSV,
      skipHopsSV,
      skipHorizRetainSV,
      skipLockedTargetSV,
      skipMaxHopsSV,
      skipModeCodeSV,
      skipVertRestSV,
      slotWidthRefSV,
      triggerSelectionHaptic,
      vDentSV,
      vxSV,
      vySV,
      wakeFromUI,
      xSV,
      xTargetSV,
      ySV,
    ],
  );

  const isDark = controller.isDarkDock;
  const safeBottom = isPreview ? 0 : Math.max(0, insets.bottom);
  const totalBodyHeight = PARABOLIC_BAR_HEIGHT + safeBottom;

  return (
    <TabBarSeamBackdrop
      extraHeight={6}
      fadeMaskColor={fadeMaskColor}
      isPreview={isPreview}
      layoutMode="docked-edge"
      surfaceTone={surfaceTone}
    >
      <GestureDetector gesture={panGesture}>
        <View
          collapsable={false}
          onLayout={controller.handleTrackLayout}
          style={[styles.barHost, { height: totalBodyHeight, paddingBottom: safeBottom }]}
        >
          {controller.trackWidth > 0 ? (
            skiaReady ? (
              <SkiaParabolicCanvas
                beadVySV={beadVySV}
                beadXSV={beadXSV}
                beadYSV={beadYSV}
                bodyHeight={totalBodyHeight}
                dentSV={dentSV}
                isDark={isDark}
                width={controller.trackWidth}
              />
            ) : (
              <SvgParabolicFallback
                beadVySV={beadVySV}
                beadXSV={beadXSV}
                beadYSV={beadYSV}
                bodyHeight={totalBodyHeight}
                dentSV={dentSV}
                isDark={isDark}
                width={controller.trackWidth}
              />
            )
          ) : null}

          {TAB_ITEMS.map((item, idx) => (
            <ParabolicSlot
              activeSlotSV={beadSlotSV}
              badgeCaptureLockSV={controller.badgeCaptureLockSV}
              dentSV={dentSV}
              imUnreadCount={imUnreadCount}
              index={idx}
              isActive={item.key === controller.optimisticTab}
              isDark={isDark}
              item={item}
              key={item.key}
              onBadgeDragSuppress={controller.markDragEndSuppress}
              onClearAllImUnread={onClearAllImUnread}
              onPressTab={controller.handlePressTab}
            />
          ))}
        </View>
      </GestureDetector>
    </TabBarSeamBackdrop>
  );
}

const styles = StyleSheet.create({
  barHost: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    overflow: 'visible',
    paddingHorizontal: SHARED_TRACK_PADDING_X,
    position: 'relative',
    width: '100%',
  },
  airspaceCanvas: {
    left: 0,
    position: 'absolute',
    top: -AIRSPACE_TOP_DP,
    zIndex: 1,
  },
  slotItem: {
    alignItems: 'center',
    flex: 1,
    height: PARABOLIC_BAR_HEIGHT,
    justifyContent: 'flex-start',
    // Generous 15dp top padding guarantees 8.2dp resting & 12.5dp landing craters never touch icons
    paddingTop: 15,
    position: 'relative',
    zIndex: 4,
  },
  slotInner: {
    alignItems: 'center',
    gap: 2.5,
    justifyContent: 'center',
  },
  iconHost: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  slotLabel: {
    ...typography.createControlLabelStyle(10),
    letterSpacing: 0.1,
  },
});
