import { memo, useEffect, useId } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  interpolateColor,
  useAnimatedProps,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, {
  Circle,
  Defs,
  LinearGradient as SvgLinearGradient,
  Path,
  Stop,
} from 'react-native-svg';

const AnimatedSvgPath = Animated.createAnimatedComponent(Path);

import type {
  BottomTabBarConcreteStyleMode,
  BottomTabBarDampingLevel,
  PixorySpace,
} from '../../database';
import { colors, radius, spacing, typography } from '../../design/tokens';
import { BottomTabBar, type RootTabKey } from '../BottomTabBar';
import {
  DRAWER_BOOKMARK_LIGHT_CARD_COLORS,
  DRAWER_BOOKMARK_LIGHT_SIGNET_COLORS,
  getBottomTabBarStyleTitle,
} from '../tabBar/tabBarShared';

export interface BottomTabBarLivePreviewStripProps {
  space: PixorySpace;
  activeTab: RootTabKey;
  onSelectTab: (tab: RootTabKey) => void;
  resolvedStyle: BottomTabBarConcreteStyleMode;
  dampingLevel?: BottomTabBarDampingLevel;
  autoRandomEnabled: boolean;
  onRerollRandom: () => void;
}

/**
 * Restrained native-style live preview strip (ZERO phone mockup bezel, ZERO AI dashboard chrome).
 * Hosts the single real BottomTabBar instance for direct touch/scrub feel testing.
 */
export const BottomTabBarLivePreviewStrip = memo(function BottomTabBarLivePreviewStrip({
  space,
  activeTab,
  onSelectTab,
  resolvedStyle,
  dampingLevel = 'high',
  autoRandomEnabled,
  onRerollRandom,
}: BottomTabBarLivePreviewStripProps) {
  const isPersonal = space === 'personal';
  const styleName = getBottomTabBarStyleTitle(resolvedStyle);

  return (
    <View
      style={[
        styles.liveStripBox,
        isPersonal ? styles.liveStripDark : styles.liveStripLight,
      ]}
    >
      {/* Subtle minimal document skeleton rows + optional understated manual reroll text */}
      <View style={styles.liveTopRow}>
        <View style={styles.liveSkeletonStack}>
          <View
            style={[
              styles.liveSkeletonBarPrimary,
              isPersonal && styles.liveSkeletonBarDark,
            ]}
          />
          <View
            style={[
              styles.liveSkeletonBarSecondary,
              isPersonal && styles.liveSkeletonBarDarkMuted,
            ]}
          />
        </View>
        {autoRandomEnabled ? (
          <View style={styles.rerollRow}>
            <Text
              allowFontScaling={false}
              style={[styles.rerollCaption, isPersonal && styles.rerollCaptionDark]}
            >
              {`当前：${styleName}`}
            </Text>
            <Pressable
              accessibilityLabel="随机换一款底栏风格"
              accessibilityRole="button"
              hitSlop={8}
              onPress={onRerollRandom}
              style={({ pressed }) => [pressed && styles.rerollPressed]}
            >
              <Text
                allowFontScaling={false}
                style={[styles.rerollAction, isPersonal && styles.rerollActionDark]}
              >
                换一款
              </Text>
            </Pressable>
          </View>
        ) : (
          <Text
            allowFontScaling={false}
            style={[styles.liveHintText, isPersonal && styles.rerollCaptionDark]}
          >
            可点按或横滑试手感
          </Text>
        )}
      </View>

      {/* Single live BottomTabBar instance (pure preview, strictly zero unread badge) */}
      <View style={styles.liveBarHost}>
        <BottomTabBar
          activeTab={activeTab}
          barStyle={resolvedStyle}
          dampingLevel={dampingLevel}
          isPreview
          onSelectTab={onSelectTab}
          space={space}
          surfaceTone="transparent"
          visualMode={isPersonal ? 'dark' : 'light'}
        />
      </View>
    </View>
  );
});

export interface BottomTabBarMiniSkeletonPreviewProps {
  styleKey: BottomTabBarConcreteStyleMode;
  /** Strictly ONLY the currently selected card runs a subtle lightweight motion cycle; others stay 0-cost static. */
  animated: boolean;
}

const MINI_SLOT_INDICES = [0, 1, 2, 3, 4] as const;

// Exact geometric constants so dots, indicators, beams, beads, craters & lenses stay pixel-locked
const MINI_STD_SHELL_W = 118;
const MINI_STD_PAD_X = 8;
const MINI_STD_SLOT_W = (MINI_STD_SHELL_W - MINI_STD_PAD_X * 2) / 5; // 20.4dp

const MINI_LIQUID_SHELL_W = 108;
const MINI_LIQUID_PAD_X = 6;
const MINI_LIQUID_SLOT_W = (MINI_LIQUID_SHELL_W - MINI_LIQUID_PAD_X * 2) / 5; // 19.2dp

const MINI_PARA_W = 130;
const MINI_PARA_PAD_X = 10;
const MINI_PARA_SLOT_W = (MINI_PARA_W - MINI_PARA_PAD_X * 2) / 5; // 22.0dp
const MINI_PARA_HORIZON_Y = 2;

function easeInOutCubicWorklet(t: number): number {
  'worklet';
  const c = Math.max(0, Math.min(1, t));
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

const MiniTrackedDot = memo(function MiniTrackedDot({
  index,
  focusSlotSV,
  activeColor,
  inactiveColor,
  liftDp = 0,
  dipDp = 0,
  scaleBoost = 0.16,
}: {
  index: number;
  focusSlotSV: Readonly<SharedValue<number>>;
  activeColor: string;
  inactiveColor: string;
  liftDp?: number;
  dipDp?: number;
  scaleBoost?: number;
}) {
  const animatedStyle = useAnimatedStyle(() => {
    const dist = Math.abs(index - focusSlotSV.value);
    const emphasis = Math.max(0, Math.min(1, 1 - dist / 0.68));
    return {
      backgroundColor: interpolateColor(emphasis, [0, 1], [inactiveColor, activeColor]),
      transform: [
        { translateY: (-liftDp + dipDp) * emphasis },
        { scale: 1 + scaleBoost * emphasis },
      ],
    };
  });

  return <Animated.View style={[styles.miniDot, animatedStyle]} />;
});

const MiniParabolicDot = memo(function MiniParabolicDot({
  index,
  dentCenterSlotSV,
  dentDepthSV,
  beadSlotSV,
}: {
  index: number;
  dentCenterSlotSV: Readonly<SharedValue<number>>;
  dentDepthSV: Readonly<SharedValue<number>>;
  beadSlotSV: Readonly<SharedValue<number>>;
}) {
  const animatedStyle = useAnimatedStyle(() => {
    const beadDist = Math.abs(index - beadSlotSV.value);
    const emphasis = Math.max(0, Math.min(1, 1 - beadDist / 0.68));
    const dentDist = Math.abs(index - dentCenterSlotSV.value);
    const underDent = Math.max(0, Math.min(1, 1 - dentDist / 0.6));
    const dipY = underDent * Math.min(3.0, dentDepthSV.value * 0.34);
    return {
      backgroundColor: interpolateColor(emphasis, [0, 1], ['#CBD5E1', '#111114']),
      transform: [{ translateY: dipY }, { scale: 1 + 0.16 * emphasis }],
    };
  });

  return <Animated.View style={[styles.miniDot, animatedStyle]} />;
});

/**
 * Pure View + RN-SVG precision skeleton thumbnails for the 6 styles.
 * Zero Skia <Canvas> stacking in AppearanceSettingsScreen; strictly 1 lightweight Reanimated clock on selected card,
 * with pixel-locked dot tracking, pendulum beam tilt, dynamic parabolic crater indentation, and volume-conserving lens stretch.
 */
export const BottomTabBarMiniSkeletonPreview = memo(function BottomTabBarMiniSkeletonPreview({
  styleKey,
  animated,
}: BottomTabBarMiniSkeletonPreviewProps) {
  const reducedMotion = useReducedMotion();
  const spotBeamGradId = `miniSpotBeamGrad_${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  // Single linear 0..1 clock (2.8s loop):
  // [0.00..0.32] forward move | [0.32..0.50] land & settle | [0.50..0.82] return move | [0.82..1.00] land & settle
  const clock = useSharedValue(0);

  useEffect(() => {
    if (!animated || reducedMotion) {
      cancelAnimation(clock);
      clock.value = 0;
      return;
    }
    clock.value = 0;
    clock.value = withRepeat(
      withTiming(1, { duration: 2800, easing: Easing.linear }),
      -1,
      false,
    );
    return () => {
      cancelAnimation(clock);
    };
  }, [animated, clock, reducedMotion]);

  // Normalized 0..1 travel progress between endpoint A (0) and endpoint B (1)
  const travelDV = useDerivedValue(() => {
    const t = clock.value;
    if (t < 0.32) return easeInOutCubicWorklet(t / 0.32);
    if (t < 0.5) return 1;
    if (t < 0.82) return 1 - easeInOutCubicWorklet((t - 0.5) / 0.32);
    return 0;
  });

  // Active flight envelope [0..1] (peaks mid-flight, 0 at rest)
  const flightPulseDV = useDerivedValue(() => {
    const t = clock.value;
    if (t < 0.32) return Math.sin((t / 0.32) * Math.PI);
    if (t >= 0.5 && t < 0.82) return Math.sin(((t - 0.5) / 0.32) * Math.PI);
    return 0;
  });

  // ── 01 Ink Ribbon (slot 1 <-> slot 3, dots follow ribbon, calligraphic stretch + landing swell) ──
  const inkFocusSlotDV = useDerivedValue(() => 1 + 2 * travelDV.value);

  const ribbonSlideStyle = useAnimatedStyle(() => {
    const t = clock.value;
    const centerX = MINI_STD_PAD_X + (inkFocusSlotDV.value + 0.5) * MINI_STD_SLOT_W;
    const stretch = 1 + flightPulseDV.value * 0.78;
    let landingSwell = 0;
    if (t >= 0.3 && t < 0.42) {
      landingSwell = Math.sin(((t - 0.3) / 0.12) * Math.PI);
    } else if (t >= 0.8 && t < 0.92) {
      landingSwell = Math.sin(((t - 0.8) / 0.12) * Math.PI);
    }
    const scaleY = (1 - flightPulseDV.value * 0.14) * (1 + landingSwell * 0.38);
    return {
      transform: [{ translateX: centerX - 6 }, { scaleX: stretch }, { scaleY }],
    };
  });

  // ── 02 Drawer Bookmarks (card 1 <-> card 3 with sympathetic domino ripple on card 2) ──
  const bookmarkCard1Style = useAnimatedStyle(() => ({
    transform: [
      { translateY: interpolate(travelDV.value, [0, 1], [0, 8]) },
      { rotateZ: `${interpolate(travelDV.value, [0, 1], [0.6, 3.4])}deg` },
    ],
  }));
  const bookmarkCard2Style = useAnimatedStyle(() => {
    const domino = flightPulseDV.value;
    const t = clock.value;
    const dir = t < 0.5 ? 1 : -1;
    return {
      transform: [
        { translateY: 8 - domino * 2.6 },
        { rotateZ: `${-2.0 + dir * domino * 2.2}deg` },
      ],
    };
  });
  const bookmarkCard3Style = useAnimatedStyle(() => ({
    transform: [
      { translateY: interpolate(travelDV.value, [0, 1], [8, 0]) },
      { rotateZ: `${interpolate(travelDV.value, [0, 1], [-3.4, -0.6])}deg` },
    ],
  }));

  // ── 03 Spotlight Track (slot 1 <-> slot 3, true directional pendulum beam & lit dots) ──
  const spotLampSlotDV = useDerivedValue(() => 1 + 2 * travelDV.value);
  const spotSwingPxDV = useDerivedValue(() => {
    const t = clock.value;
    // Slight lag during launch, graceful forward brake swing on arrival, damped counter-swing to 0
    if (t < 0.32) {
      const u = t / 0.32;
      return -Math.sin(u * Math.PI) * 5.2 + Math.pow(u, 3) * 7.2;
    }
    if (t < 0.5) {
      const s = (t - 0.32) / 0.18;
      return 7.2 * Math.exp(-s * 4.2) * Math.cos(s * Math.PI * 1.45);
    }
    if (t < 0.82) {
      const u = (t - 0.5) / 0.32;
      return Math.sin(u * Math.PI) * 5.2 - Math.pow(u, 3) * 7.2;
    }
    const s = (t - 0.82) / 0.18;
    return -7.2 * Math.exp(-s * 4.2) * Math.cos(s * Math.PI * 1.45);
  });

  const spotBeamFootSlotDV = useDerivedValue(
    () => spotLampSlotDV.value + spotSwingPxDV.value / MINI_STD_SLOT_W,
  );

  const spotTubeStyle = useAnimatedStyle(() => {
    const lampX = MINI_STD_PAD_X + (spotLampSlotDV.value + 0.5) * MINI_STD_SLOT_W;
    return {
      transform: [{ translateX: lampX - 8 }],
    };
  });

  const spotFloorWashStyle = useAnimatedStyle(() => {
    const lx = MINI_STD_PAD_X + (spotLampSlotDV.value + 0.5) * MINI_STD_SLOT_W;
    const fx = lx + spotSwingPxDV.value;
    return {
      transform: [{ translateX: fx - 15 }],
    };
  });

  // Use native-animated SVG Path `d` (Android react-native-svg does not natively update Polygon `points`)
  const spotBeamPathProps = useAnimatedProps(() => {
    const lx = MINI_STD_PAD_X + (spotLampSlotDV.value + 0.5) * MINI_STD_SLOT_W;
    const fx = lx + spotSwingPxDV.value;
    return {
      d: `M ${(lx - 8).toFixed(1)} 1 L ${(lx + 8).toFixed(1)} 1 L ${(fx + 20).toFixed(1)} 24 L ${(fx - 20).toFixed(1)} 24 Z`,
    };
  });

  // ── 04 Vernier Rail (slot 0 <-> slot 4 with crisp mechanical overshoot & tracked dots) ──
  const vernierSlotDV = useDerivedValue(() => {
    const t = clock.value;
    const base = 4 * travelDV.value;
    if (t >= 0.31 && t < 0.46) {
      const s = (t - 0.31) / 0.15;
      return 4 + Math.sin(s * Math.PI) * 0.14 * Math.exp(-s * 2.2);
    }
    if (t >= 0.81 && t < 0.96) {
      const s = (t - 0.81) / 0.15;
      return -Math.sin(s * Math.PI) * 0.14 * Math.exp(-s * 2.2);
    }
    return base;
  });

  const vernierCarriageStyle = useAnimatedStyle(() => {
    const centerX = MINI_STD_PAD_X + (vernierSlotDV.value + 0.5) * MINI_STD_SLOT_W;
    const left = Math.max(2, Math.min(MINI_STD_SHELL_W - 24 - 2, centerX - 12));
    return {
      transform: [{ translateX: left }],
    };
  });

  // ── 05 Parabolic Droplet (slot 1 <-> slot 3, dynamic moving crater dent + impact punch + dipped dots) ──
  const paraBeadSlotDV = useDerivedValue(() => 1 + 2 * travelDV.value);

  const paraBeadStyle = useAnimatedStyle(() => {
    const t = clock.value;
    const cx = MINI_PARA_PAD_X + (paraBeadSlotDV.value + 0.5) * MINI_PARA_SLOT_W;
    const arcY = -flightPulseDV.value * 14.5;
    // Slight dip into the punched crater right after landing
    let impactDip = 0;
    if (t >= 0.31 && t < 0.45) {
      const s = (t - 0.31) / 0.14;
      impactDip = Math.sin(s * Math.PI) * 2.2 * Math.exp(-s * 1.4);
    } else if (t >= 0.81 && t < 0.95) {
      const s = (t - 0.81) / 0.14;
      impactDip = Math.sin(s * Math.PI) * 2.2 * Math.exp(-s * 1.4);
    }
    const vyNorm = flightPulseDV.value > 0.05 ? Math.abs(Math.cos(
      ((t < 0.5 ? t : t - 0.5) / 0.32) * Math.PI,
    )) : 0;
    const scaleY = 1 + vyNorm * 0.22;
    const scaleX = 1 / Math.sqrt(scaleY);
    return {
      transform: [
        { translateX: cx - 5.5 },
        { translateY: arcY + impactDip },
        { scaleX },
        { scaleY },
      ],
    };
  });

  // Active crater center & depth: smoothly flattens on takeoff, punches deep on landing at destination slot!
  const paraDentCenterSlotDV = useDerivedValue<number>(() => {
    const t = clock.value;
    if (t < 0.16) return 1;
    if (t < 0.66) return 3;
    return 1;
  });

  const paraDentDepthDV = useDerivedValue(() => {
    const t = clock.value;
    const restDepth = 4.6;
    // Leaving slot 1
    if (t < 0.12) {
      return restDepth * (1 - t / 0.12);
    }
    // Mid-air flight
    if (t < 0.31) {
      return 0;
    }
    // Impact punch & elastic rebound at slot 3
    if (t < 0.46) {
      const s = (t - 0.31) / 0.15;
      return restDepth + Math.sin(s * Math.PI) * 3.4 * Math.exp(-s * 1.3);
    }
    // Resting at slot 3
    if (t < 0.5) {
      return restDepth;
    }
    // Leaving slot 3
    if (t < 0.62) {
      return restDepth * (1 - (t - 0.5) / 0.12);
    }
    // Mid-air return flight
    if (t < 0.81) {
      return 0;
    }
    // Impact punch & elastic rebound at slot 1
    if (t < 0.96) {
      const s = (t - 0.81) / 0.15;
      return restDepth + Math.sin(s * Math.PI) * 3.4 * Math.exp(-s * 1.3);
    }
    return restDepth;
  });

  const paraDentPathProps = useAnimatedProps(() => {
    const cx = MINI_PARA_PAD_X + (paraDentCenterSlotDV.value + 0.5) * MINI_PARA_SLOT_W;
    const d = paraDentDepthDV.value;
    const y0 = MINI_PARA_HORIZON_Y;
    const halfSpan = 16;
    const leftX = Math.max(2, cx - halfSpan);
    const rightX = Math.min(MINI_PARA_W - 2, cx + halfSpan);
    if (d <= 0.08) {
      return {
        d: `M 0 ${y0} L ${MINI_PARA_W} ${y0}`,
      };
    }
    const yPeak = y0 + d;
    return {
      d: `M 0 ${y0} L ${leftX.toFixed(1)} ${y0} C ${(cx - 8).toFixed(1)} ${y0} ${(cx - 7).toFixed(1)} ${yPeak.toFixed(2)} ${cx.toFixed(1)} ${yPeak.toFixed(2)} C ${(cx + 7).toFixed(1)} ${yPeak.toFixed(2)} ${(cx + 8).toFixed(1)} ${y0} ${rightX.toFixed(1)} ${y0} L ${MINI_PARA_W} ${y0}`,
    };
  });

  const paraDentFillPathProps = useAnimatedProps(() => {
    const cx = MINI_PARA_PAD_X + (paraDentCenterSlotDV.value + 0.5) * MINI_PARA_SLOT_W;
    const d = paraDentDepthDV.value;
    const y0 = MINI_PARA_HORIZON_Y;
    const halfSpan = 16;
    const leftX = Math.max(2, cx - halfSpan);
    const rightX = Math.min(MINI_PARA_W - 2, cx + halfSpan);
    if (d <= 0.08) {
      return {
        d: `M 0 ${y0} L ${MINI_PARA_W} ${y0} L ${MINI_PARA_W} 24 L 0 24 Z`,
      };
    }
    const yPeak = y0 + d;
    return {
      d: `M 0 ${y0} L ${leftX.toFixed(1)} ${y0} C ${(cx - 8).toFixed(1)} ${y0} ${(cx - 7).toFixed(1)} ${yPeak.toFixed(2)} ${cx.toFixed(1)} ${yPeak.toFixed(2)} C ${(cx + 7).toFixed(1)} ${yPeak.toFixed(2)} ${(cx + 8).toFixed(1)} ${y0} ${rightX.toFixed(1)} ${y0} L ${MINI_PARA_W} ${y0} L ${MINI_PARA_W} 24 L 0 24 Z`,
    };
  });

  // ── 06 Liquid Lens (slot 1 <-> slot 3, volume-conserving stretch + settle squash + optically magnified dots) ──
  const liquidSlotDV = useDerivedValue(() => 1 + 2 * travelDV.value);

  const liquidLensStyle = useAnimatedStyle(() => {
    const t = clock.value;
    const centerX = MINI_LIQUID_PAD_X + (liquidSlotDV.value + 0.5) * MINI_LIQUID_SLOT_W;
    let settleSquash = 0;
    if (t >= 0.31 && t < 0.43) {
      settleSquash = Math.sin(((t - 0.31) / 0.12) * Math.PI) * 0.07;
    } else if (t >= 0.81 && t < 0.93) {
      settleSquash = Math.sin(((t - 0.81) / 0.12) * Math.PI) * 0.07;
    }
    const sx = Math.max(0.92, 1 + flightPulseDV.value * 0.2 - settleSquash);
    const sy = 1 / Math.sqrt(sx);
    return {
      transform: [{ translateX: centerX - 13 }, { scaleX: sx }, { scaleY: sy }],
    };
  });

  return (
    <View pointerEvents="none" style={styles.miniCanvas}>
      {/* Neutral minimal page wireframe lines */}
      <View style={styles.miniDocLines}>
        <View style={[styles.miniDocBar, { width: '48%' }]} />
        <View style={[styles.miniDocBarMuted, { width: '74%' }]} />
      </View>

      {styleKey === 'ink_ribbon' ? (
        <View style={styles.miniPillShell}>
          <View style={styles.miniDotsRow}>
            {MINI_SLOT_INDICES.map((i) => (
              <MiniTrackedDot
                activeColor="#111114"
                focusSlotSV={inkFocusSlotDV}
                inactiveColor="#CBD5E1"
                index={i}
                key={i}
                scaleBoost={0.18}
              />
            ))}
          </View>
          <Animated.View style={[styles.miniInkRibbon, ribbonSlideStyle]} />
        </View>
      ) : null}

      {styleKey === 'drawer_bookmarks' ? (
        <View style={styles.miniDrawerDockedWrap}>
          <View style={styles.miniDrawerBackWall} />
          <View style={styles.miniDrawerCardsRow}>
            {MINI_SLOT_INDICES.map((i) => {
              const cardBg = DRAWER_BOOKMARK_LIGHT_CARD_COLORS[i];
              const signet = DRAWER_BOOKMARK_LIGHT_SIGNET_COLORS[i];
              const animStyle =
                i === 1
                  ? bookmarkCard1Style
                  : i === 2
                    ? bookmarkCard2Style
                    : i === 3
                      ? bookmarkCard3Style
                      : undefined;
              const staticTilt = i === 0 ? '-3deg' : '2.8deg';
              return (
                <Animated.View
                  key={i}
                  style={[
                    styles.miniBookmarkCard,
                    { backgroundColor: cardBg },
                    animStyle ?? { transform: [{ translateY: 8 }, { rotateZ: staticTilt }] },
                  ]}
                >
                  <View style={[styles.miniBookmarkSignet, { backgroundColor: signet }]} />
                </Animated.View>
              );
            })}
          </View>
          <View style={styles.miniDrawerCheekLeft} />
          <View style={styles.miniDrawerCheekRight} />
          <View style={styles.miniDrawerApron}>
            <Svg height={9} preserveAspectRatio="none" viewBox="0 0 126 9" width="100%">
              <Path
                d="M 0 0 L 49 0 C 55 0 56 3.5 63 3.5 C 70 3.5 71 0 77 0 L 126 0 L 126 5 Q 126 9 122 9 L 4 9 Q 0 9 0 5 Z"
                fill="#F2EEE6"
                stroke="rgba(60,50,36,0.16)"
                strokeWidth={0.65}
              />
              <Circle cx={10} cy={4.8} fill="#C6B18D" r={1.1} />
              <Circle cx={116} cy={4.8} fill="#C6B18D" r={1.1} />
            </Svg>
          </View>
        </View>
      ) : null}

      {styleKey === 'spotlight_track' ? (
        <View style={styles.miniSpotObsidianShell}>
          <Svg height={24} style={StyleSheet.absoluteFill} width={MINI_STD_SHELL_W}>
            <Defs>
              <SvgLinearGradient
                gradientUnits="userSpaceOnUse"
                id={spotBeamGradId}
                x1="0"
                x2="0"
                y1="1"
                y2="24"
              >
                <Stop offset="0%" stopColor="#FFFFFF" stopOpacity={0.52} />
                <Stop offset="60%" stopColor="#F5F8FF" stopOpacity={0.22} />
                <Stop offset="100%" stopColor="#F5F8FF" stopOpacity={0.05} />
              </SvgLinearGradient>
            </Defs>
            <AnimatedSvgPath animatedProps={spotBeamPathProps} fill={`url(#${spotBeamGradId})`} />
          </Svg>
          <Animated.View style={[styles.miniSpotFloorWash, spotFloorWashStyle]} />
          <Animated.View style={[styles.miniSpotTube, spotTubeStyle]} />
          <View style={styles.miniDotsRow}>
            {MINI_SLOT_INDICES.map((i) => (
              <MiniTrackedDot
                activeColor="#FFFFFF"
                focusSlotSV={spotBeamFootSlotDV}
                inactiveColor="rgba(255, 255, 255, 0.32)"
                index={i}
                key={i}
                liftDp={1.6}
                scaleBoost={0.18}
              />
            ))}
          </View>
        </View>
      ) : null}

      {styleKey === 'vernier_rail' ? (
        <View style={styles.miniVernierShell}>
          <Animated.View style={[styles.miniVernierCarriage, vernierCarriageStyle]}>
            <View style={styles.miniVernierMark} />
          </Animated.View>
          <View style={styles.miniDotsRow}>
            {MINI_SLOT_INDICES.map((i) => (
              <MiniTrackedDot
                activeColor="#111114"
                focusSlotSV={vernierSlotDV}
                inactiveColor="#CBD5E1"
                index={i}
                key={i}
                scaleBoost={0.16}
              />
            ))}
          </View>
        </View>
      ) : null}

      {styleKey === 'parabolic_droplet' ? (
        <View style={styles.miniParabolicDockedWrap}>
          {/* Seamless edge-to-edge white horizon base flanking the sculpted 130dp crater stage */}
          <View pointerEvents="none" style={styles.miniParabolicEdgeFlank} />
          <View style={styles.miniParabolicTrackBox}>
            <Animated.View style={[styles.miniBeadHost, paraBeadStyle]}>
              <Svg height={11} width={11}>
                <Circle cx={5.5} cy={5.5} fill="#141518" r={4.4} />
                <Circle cx={4.0} cy={3.9} fill="#FFFFFF" fillOpacity={0.85} r={1.3} />
              </Svg>
            </Animated.View>
            <View style={styles.miniParabolicHorizon}>
              <Svg height={24} style={StyleSheet.absoluteFill} width={MINI_PARA_W}>
                <AnimatedSvgPath animatedProps={paraDentFillPathProps} fill="#FFFFFF" />
                <AnimatedSvgPath
                  animatedProps={paraDentPathProps}
                  fill="none"
                  stroke="rgba(17, 17, 20, 0.16)"
                  strokeWidth={1}
                />
              </Svg>
              <View style={[styles.miniDotsRow, styles.miniParabolicDotsRow]}>
                {MINI_SLOT_INDICES.map((i) => (
                  <MiniParabolicDot
                    beadSlotSV={paraBeadSlotDV}
                    dentCenterSlotSV={paraDentCenterSlotDV}
                    dentDepthSV={paraDentDepthDV}
                    index={i}
                    key={i}
                  />
                ))}
              </View>
            </View>
          </View>
        </View>
      ) : null}

      {styleKey === 'liquid_lens' ? (
        <View style={styles.miniLiquidCompactShell}>
          <Animated.View style={[styles.miniLiquidLensPill, liquidLensStyle]}>
            <View style={styles.miniLiquidRimTop} />
          </Animated.View>
          <View style={[styles.miniDotsRow, styles.miniLiquidDotsRow]}>
            {MINI_SLOT_INDICES.map((i) => (
              <MiniTrackedDot
                activeColor="#111114"
                focusSlotSV={liquidSlotDV}
                inactiveColor="#CBD5E1"
                index={i}
                key={i}
                scaleBoost={0.24}
              />
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  liveStripBox: {
    borderRadius: radius.md,
    borderWidth: 1,
    marginHorizontal: spacing[4],
    paddingHorizontal: spacing[3],
    paddingTop: spacing[2],
    paddingBottom: spacing[2],
    gap: spacing[2],
  },
  liveStripLight: {
    backgroundColor: '#F3F2EE',
    borderColor: colors.border.subtle,
  },
  liveStripDark: {
    backgroundColor: '#151519',
    borderColor: 'rgba(244, 241, 234, 0.14)',
  },
  liveTopRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: spacing[2],
  },
  liveSkeletonStack: {
    gap: 5,
    width: 96,
  },
  liveSkeletonBarPrimary: {
    backgroundColor: 'rgba(24, 24, 27, 0.14)',
    borderRadius: 3,
    height: 6,
    width: '68%',
  },
  liveSkeletonBarSecondary: {
    backgroundColor: 'rgba(24, 24, 27, 0.08)',
    borderRadius: 2.5,
    height: 5,
    width: '100%',
  },
  liveSkeletonBarDark: {
    backgroundColor: 'rgba(244, 241, 234, 0.22)',
  },
  liveSkeletonBarDarkMuted: {
    backgroundColor: 'rgba(244, 241, 234, 0.10)',
  },
  liveHintText: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
  },
  rerollRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
  },
  rerollCaption: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
  },
  rerollCaptionDark: {
    color: 'rgba(244, 241, 234, 0.62)',
  },
  rerollAction: {
    ...typography.textStyles.micro,
    color: colors.text.primary,
    fontWeight: '600',
  },
  rerollActionDark: {
    color: '#F4F1EA',
  },
  rerollPressed: {
    opacity: 0.6,
  },
  liveBarHost: {
    // 40dp transparent vertical airspace accommodates ParabolicDroplet 27.5dp apex + 5.6dp orb + stretch without clipping
    paddingTop: 40,
  },
  miniCanvas: {
    alignItems: 'center',
    backgroundColor: '#F5F6F8',
    borderColor: '#E4E7EC',
    borderRadius: radius.sm,
    borderWidth: 1,
    height: 76,
    justifyContent: 'space-between',
    overflow: 'hidden',
    paddingHorizontal: 0,
    paddingTop: 8,
    paddingBottom: 0,
  },
  miniDocLines: {
    alignSelf: 'stretch',
    gap: 4,
    paddingHorizontal: 10,
  },
  miniDocBar: {
    backgroundColor: '#CBD5E1',
    borderRadius: 2,
    height: 4,
  },
  miniDocBarMuted: {
    backgroundColor: '#E2E8F0',
    borderRadius: 2,
    height: 3.5,
  },
  miniPillShell: {
    backgroundColor: '#FFFFFF',
    borderColor: 'rgba(15, 23, 42, 0.10)',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    height: 24,
    justifyContent: 'center',
    marginBottom: 8,
    overflow: 'hidden',
    position: 'relative',
    width: 118,
  },
  miniDotsRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingHorizontal: MINI_STD_PAD_X,
    width: '100%',
    zIndex: 4,
  },
  miniParabolicDotsRow: {
    paddingHorizontal: MINI_PARA_PAD_X,
  },
  miniLiquidDotsRow: {
    paddingHorizontal: MINI_LIQUID_PAD_X,
  },
  miniDot: {
    backgroundColor: '#CBD5E1',
    borderRadius: 3,
    height: 4.5,
    width: 4.5,
  },
  miniInkRibbon: {
    backgroundColor: '#111114',
    borderRadius: 1,
    bottom: 2.5,
    height: 2,
    left: 0,
    position: 'absolute',
    width: 12,
  },
  miniDrawerDockedWrap: {
    alignSelf: 'stretch',
    height: 36,
    justifyContent: 'flex-end',
    marginBottom: 4,
    position: 'relative',
  },
  miniDrawerBackWall: {
    backgroundColor: '#DFD9CD',
    borderColor: 'rgba(60, 50, 36, 0.14)',
    borderBottomLeftRadius: 5,
    borderBottomRightRadius: 5,
    borderTopLeftRadius: 4,
    borderTopRightRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    bottom: 0,
    height: 19,
    left: 6,
    position: 'absolute',
    right: 6,
    zIndex: 1,
  },
  miniDrawerCardsRow: {
    bottom: 0,
    borderBottomLeftRadius: 5,
    borderBottomRightRadius: 5,
    flexDirection: 'row',
    gap: 2.5,
    height: 34,
    left: 10,
    overflow: 'hidden',
    position: 'absolute',
    right: 10,
    zIndex: 3,
  },
  miniBookmarkCard: {
    borderBottomWidth: 0,
    borderColor: 'rgba(17, 17, 20, 0.10)',
    borderTopLeftRadius: 5,
    borderTopRightRadius: 5,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    height: 34,
    overflow: 'hidden',
  },
  miniBookmarkSignet: {
    height: 2,
    left: 4,
    position: 'absolute',
    right: 4,
    top: 0,
  },
  miniDrawerCheekLeft: {
    backgroundColor: '#F3EFE7',
    borderColor: 'rgba(60, 50, 36, 0.14)',
    borderBottomWidth: 0,
    borderTopLeftRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    bottom: 0,
    height: 19,
    left: 6,
    position: 'absolute',
    width: 3,
    zIndex: 5,
  },
  miniDrawerCheekRight: {
    backgroundColor: '#F3EFE7',
    borderColor: 'rgba(60, 50, 36, 0.14)',
    borderBottomWidth: 0,
    borderTopRightRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    bottom: 0,
    height: 19,
    position: 'absolute',
    right: 6,
    width: 3,
    zIndex: 5,
  },
  miniDrawerApron: {
    bottom: 0,
    height: 9,
    left: 6,
    position: 'absolute',
    right: 6,
    zIndex: 6,
  },
  miniSpotObsidianShell: {
    backgroundColor: '#15161B',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
    height: 24,
    justifyContent: 'center',
    marginBottom: 8,
    overflow: 'hidden',
    position: 'relative',
    width: MINI_STD_SHELL_W,
  },
  miniSpotTube: {
    backgroundColor: '#FFFFFF',
    borderRadius: 1,
    height: 2,
    left: 0,
    position: 'absolute',
    top: 0.5,
    width: 16,
    zIndex: 3,
  },
  miniSpotFloorWash: {
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
    borderRadius: 8,
    bottom: -2,
    height: 6,
    left: 0,
    position: 'absolute',
    width: 30,
    zIndex: 2,
  },
  miniVernierShell: {
    backgroundColor: 'rgba(238, 240, 244, 0.94)',
    borderColor: 'rgba(17, 17, 20, 0.10)',
    borderRadius: 5,
    borderWidth: StyleSheet.hairlineWidth,
    height: 24,
    justifyContent: 'center',
    marginBottom: 8,
    overflow: 'hidden',
    position: 'relative',
    width: MINI_STD_SHELL_W,
  },
  miniVernierCarriage: {
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderColor: 'rgba(17, 17, 20, 0.12)',
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    height: 19,
    left: 0,
    position: 'absolute',
    top: 2,
    width: 24,
    zIndex: 2,
  },
  miniVernierMark: {
    backgroundColor: '#111114',
    borderRadius: 1,
    height: 2.5,
    marginTop: 1.5,
    width: 1.5,
  },
  miniParabolicDockedWrap: {
    alignItems: 'center',
    alignSelf: 'stretch',
    height: 38,
    justifyContent: 'flex-end',
    overflow: 'visible',
    position: 'relative',
  },
  miniParabolicEdgeFlank: {
    backgroundColor: '#FFFFFF',
    borderTopColor: 'rgba(17, 17, 20, 0.16)',
    borderTopWidth: 1,
    bottom: 0,
    height: 22.5,
    left: 0,
    position: 'absolute',
    right: 0,
  },
  miniParabolicTrackBox: {
    height: 38,
    justifyContent: 'flex-end',
    overflow: 'visible',
    position: 'relative',
    width: MINI_PARA_W,
  },
  miniBeadHost: {
    left: 0,
    position: 'absolute',
    top: 10.5,
    zIndex: 6,
  },
  miniParabolicHorizon: {
    backgroundColor: 'transparent',
    height: 24,
    justifyContent: 'center',
    paddingTop: 6,
    position: 'relative',
    width: MINI_PARA_W,
    zIndex: 2,
  },
  miniLiquidCompactShell: {
    backgroundColor: 'rgba(235, 238, 244, 0.85)',
    borderColor: 'rgba(17, 17, 20, 0.10)',
    borderRadius: 13,
    borderWidth: StyleSheet.hairlineWidth,
    height: 24,
    justifyContent: 'center',
    marginBottom: 8,
    overflow: 'hidden',
    position: 'relative',
    width: MINI_LIQUID_SHELL_W,
  },
  miniLiquidLensPill: {
    backgroundColor: 'rgba(255, 255, 255, 0.48)',
    borderColor: 'rgba(255, 255, 255, 0.94)',
    borderRadius: 9,
    borderWidth: 1,
    height: 18,
    left: 0,
    overflow: 'hidden',
    position: 'absolute',
    top: 2.5,
    width: 26,
    zIndex: 2,
  },
  miniLiquidRimTop: {
    backgroundColor: '#FFFFFF',
    height: 1.2,
    left: 4,
    position: 'absolute',
    right: 4,
    top: 0.5,
  },
});
