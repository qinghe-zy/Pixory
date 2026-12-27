import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  interpolateColor,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type {
  BottomTabBarConcreteStyleMode,
  BottomTabBarDampingLevel,
  PixorySpace,
} from '../database';
import { spacing, typography } from '../design/tokens';
import {
  DOCK_RIBBON_DEFAULT_DARK_HEX,
  DOCK_RIBBON_DEFAULT_LIGHT_HEX,
  hexToRgba,
  resolveDockRibbonAccentHex,
} from '../services/imagePaletteService';
import { DraggableBadge } from './common/DraggableBadge';
import { BottomTabNavIcon } from './icons/GalleryArchitecturalIcons';
import { DrawerBookmarksTabBar } from './tabBar/DrawerBookmarksTabBar';
import { LiquidLensTabBar } from './tabBar/LiquidLensTabBar';
import { ParabolicDropletTabBar } from './tabBar/ParabolicDropletTabBar';
import { SpotlightTrackTabBar } from './tabBar/SpotlightTrackTabBar';
import { VernierRailTabBar } from './tabBar/VernierRailTabBar';
import {
  clampFlingSlotVelocity,
  dampingLevelToCode,
  resolveFlingTier,
  resolveGlideTargetSlot,
  stepInkRibbonBounce,
  stepShellRecoil,
  TAB_COUNT,
} from './tabBar/tabBarPhysics';
import {
  LONG_PRESS_SWITCHER_DURATION_MS,
  SYSTEM_GESTURE_BOTTOM_EXCLUSION_DP,
} from './tabBar/tabBarShared';
import { usePhysicsFrameLoop } from './tabBar/usePhysicsFrameLoop';

export type RootTabKey = 'home' | 'organize' | 'im' | 'ai' | 'me';
export type BottomTabBarSurfaceTone = 'default' | 'transparent';
export type BottomTabBarVisualMode = 'light' | 'dark';

const FLOATING_BAR_HEIGHT = 58;
const FLOATING_BAR_RADIUS = 24;
const FLOATING_BAR_MARGIN_X = 14;
const TRACK_PADDING_X = 5;
const ANDROID_THREE_BUTTON_INSET_THRESHOLD = 36;

// Surface-tension ink ribbon geometry & dual-spring physics (tuned to match 0.5s ink-draw rhythm)
const RIBBON_BASE_WIDTH = 18;
const RIBBON_HEIGHT = 2;
const RIBBON_RADIUS = 1;
const RIBBON_BOTTOM = 4.5;
const RIBBON_FAST_SPRING = { stiffness: 320, damping: 24, mass: 0.7 };
const RIBBON_SLOW_SPRING = { stiffness: 95, damping: 16, mass: 1.0 };
const RIBBON_SCRUB_TRAIL_SPRING = { stiffness: 300, damping: 28, mass: 0.65 };
const RIBBON_SETTLE_SPRING = { stiffness: 300, damping: 26, mass: 0.75 };
const RIBBON_OVERSCROLL_RETURN_SPRING = { stiffness: 380, damping: 24, mass: 0.7 };
const SCRUB_PRESS_SUPPRESS_MS = 180;
const EDGE_HAPTIC_TRIGGER_DP = 12;
const EDGE_HAPTIC_RESET_DP = 6;
const EDGE_OVERSCROLL_MAX_DP = 2.8;
const CRYSTAL_SWEEP_WIDTH = 68;
const PIGMENT_GLOW_INNER_WIDTH = 40;
const PIGMENT_GLOW_MID_WIDTH = 68;
const PIGMENT_GLOW_OUTER_WIDTH = 98;

// Constant hairline border prevents Android rounded-container reflow flicker during theme transitions
const SHELL_BORDER_WIDTH = 0.8;
const LIGHT_SHELL_BG = 'rgba(255, 253, 250, 0.88)';
const LIGHT_SHELL_BORDER = 'rgba(15, 23, 42, 0.08)';
const LIGHT_INNER_RIM_BORDER = 'rgba(255, 255, 255, 0.55)';
const DARK_SHELL_BG = 'rgba(26, 25, 29, 0.78)';
const DARK_SHELL_BORDER = 'rgba(244, 241, 234, 0.16)';

const LIGHT_INK_ACTIVE = '#18181B';
const LIGHT_INK_INACTIVE = 'rgba(24, 24, 27, 0.44)';
const DARK_INK_ACTIVE = '#F4F1EA';
const DARK_INK_INACTIVE = 'rgba(244, 241, 234, 0.48)';

export interface FloatingBottomBarMetrics {
  barHeight: number;
  borderRadius: number;
  horizontalMargin: number;
  isThreeButtonNav: boolean;
  floatingGap: number;
  dockBottomPadding: number;
  totalFooterHeight: number;
}

/**
 * Computes consistent floating dock dimensions and scroll clearance across gesture and 3-button Android navigation.
 */
export function resolveFloatingBottomBarMetrics(
  bottomInset: number,
  platformOs: string = Platform.OS,
): FloatingBottomBarMetrics {
  const safeBottom = Math.max(0, bottomInset);
  const isThreeButtonNav = platformOs === 'android' && safeBottom >= ANDROID_THREE_BUTTON_INSET_THRESHOLD;
  const floatingGap = isThreeButtonNav ? 4 : 8;
  const dockBottomPadding = safeBottom > 0 ? safeBottom + floatingGap : 10;

  return {
    barHeight: FLOATING_BAR_HEIGHT,
    borderRadius: FLOATING_BAR_RADIUS,
    horizontalMargin: FLOATING_BAR_MARGIN_X,
    isThreeButtonNav,
    floatingGap,
    dockBottomPadding,
    totalFooterHeight: FLOATING_BAR_HEIGHT + dockBottomPadding,
  };
}

interface BottomTabBarProps {
  activeTab: RootTabKey;
  onSelectTab: (tab: RootTabKey) => void;
  imUnreadCount?: number;
  onClearAllImUnread?: () => void;
  surfaceTone?: BottomTabBarSurfaceTone;
  visualMode?: BottomTabBarVisualMode;
  /** Bottom mist hex tint for bottom-half anti-bleed fade scrim behind the floating glass dock. */
  fadeMaskColor?: string;
  /** Optional cover dominantHex for Home/Organize ink-ribbon editorial color borrowing. */
  dominantHex?: string | null;
  /** Active Pixory space for zero-leakage cross-space color transitions. */
  space?: PixorySpace;
  /** Active bottom tab bar craft style (defaults to 'ink_ribbon'; single-instance mounted). */
  barStyle?: BottomTabBarConcreteStyleMode;
  /** Sliding damping level controlling flick glide & extreme multi-bounce thresholds. */
  dampingLevel?: BottomTabBarDampingLevel;
  /** Inline preview mode omits device bottom inset for AppearanceSettings live preview strip. */
  isPreview?: boolean;
  /** Long-press hold activation on the live bar to summon the quick style switcher. */
  onLongPressBar?: () => void;
  /** Live horizontal delta (dp) streamed when user holds long-press and scrubs horizontally. */
  onLongPressScrubDelta?: (translationX: number) => void;
  /** Invoked when a long-press-and-scrub gesture finishes. */
  onLongPressScrubEnd?: () => void;
  /** Invoked on any direct bar interaction (used to dismiss one-time first-launch press hint). */
  onUserInteract?: () => void;
}

const TAB_ITEMS: Array<{
  key: RootTabKey;
  label: string;
}> = [
  { key: 'home', label: '首页' },
  { key: 'organize', label: '整理' },
  { key: 'im', label: '伴聊' },
  { key: 'ai', label: '长聊' },
  { key: 'me', label: '我的' },
];

interface DockTabSlotProps {
  item: { key: RootTabKey; label: string };
  index: number;
  isActive: boolean;
  isDarkDock: boolean;
  reducedMotion: boolean;
  darkModeProgress: SharedValue<number>;
  isScrubbingSV: SharedValue<boolean>;
  scrubIndexSV: SharedValue<number>;
  scrubFingerXSV: SharedValue<number>;
  slotWidthSV: SharedValue<number>;
  tipAccentHex: string | null;
  imUnreadCount?: number;
  onClearAllImUnread?: () => void;
  badgeCaptureLockSV: SharedValue<boolean>;
  onBadgeDragSuppress: () => void;
  onPressTab: (tab: RootTabKey) => void;
}

const DockTabSlot = memo(function DockTabSlot({
  item,
  index,
  isActive,
  isDarkDock,
  reducedMotion,
  darkModeProgress,
  isScrubbingSV,
  scrubIndexSV,
  scrubFingerXSV,
  slotWidthSV,
  tipAccentHex,
  imUnreadCount,
  onClearAllImUnread,
  badgeCaptureLockSV,
  onBadgeDragSuppress,
  onPressTab,
}: DockTabSlotProps) {
  const pressScale = useSharedValue(1);
  const activeProgress = useSharedValue(isActive ? 1 : 0);
  const hasImUnread = item.key === 'im' && typeof imUnreadCount === 'number' && imUnreadCount > 0;

  useEffect(() => {
    activeProgress.value = withTiming(isActive ? 1 : 0, {
      duration: reducedMotion ? 150 : 220,
    });
  }, [activeProgress, isActive, reducedMotion]);

  const handlePressIn = useCallback(() => {
    if (!reducedMotion) {
      pressScale.value = withTiming(0.93, { duration: 75 });
    }
  }, [pressScale, reducedMotion]);

  const handlePressOut = useCallback(() => {
    pressScale.value = withTiming(1, { duration: reducedMotion ? 0 : 110 });
  }, [pressScale, reducedMotion]);

  const handlePress = useCallback(() => {
    onPressTab(item.key);
  }, [item.key, onPressTab]);

  const slotAnimatedStyle = useAnimatedStyle(() => {
    const slotW = slotWidthSV.value;
    const fingerX = scrubFingerXSV.value;
    if (isScrubbingSV.value && fingerX >= 0 && slotW > 0 && !reducedMotion) {
      // Smooth Gaussian ripple wave following finger X across all 5 slots (60/120fps, zero extra views)
      const slotCenterX = TRACK_PADDING_X + (index + 0.5) * slotW;
      const normDist = (slotCenterX - fingerX) / slotW;
      const w = Math.exp(-(normDist * normDist) * 1.4);
      return {
        transform: [{ translateY: -3 * w }, { scale: 1 + 0.07 * w }],
      };
    }
    if (isScrubbingSV.value) {
      return {
        transform: [{ translateY: 0 }, { scale: 1 }],
      };
    }
    return {
      transform: [{ translateY: 0 }, { scale: pressScale.value }],
    };
  });

  const labelAnimatedStyle = useAnimatedStyle(() => {
    const isScrubHovered = scrubIndexSV.value === index;
    const emphasis = isScrubHovered ? 1 : activeProgress.value;
    const lightColor = interpolateColor(emphasis, [0, 1], [LIGHT_INK_INACTIVE, LIGHT_INK_ACTIVE]);
    const darkColor = interpolateColor(emphasis, [0, 1], [DARK_INK_INACTIVE, DARK_INK_ACTIVE]);
    return {
      color: interpolateColor(darkModeProgress.value, [0, 1], [lightColor, darkColor]),
    };
  });

  return (
    <Pressable
      accessibilityLabel={item.label}
      accessibilityRole="button"
      accessibilityState={{ selected: isActive }}
      onPress={handlePress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      style={styles.item}
    >
      <Animated.View style={[styles.itemInner, slotAnimatedStyle]}>
        <View style={styles.iconBox}>
          <BottomTabNavIcon
            active={isActive}
            darkModeProgress={darkModeProgress}
            isDark={isDarkDock}
            scrubIndexSV={scrubIndexSV}
            size={21}
            tab={item.key}
            tabIndex={index}
            tipAccentHex={tipAccentHex}
          />
          {hasImUnread && (
            <DraggableBadge
              accessibilityLabel={`${imUnreadCount} 条伴聊未读消息，按住拖拽可一键清空全部未读`}
              count={imUnreadCount}
              externalActiveSV={badgeCaptureLockSV}
              isBottomTab
              onDismiss={onClearAllImUnread}
              onDragEndSuppress={onBadgeDragSuppress}
            />
          )}
        </View>
        <Animated.Text
          allowFontScaling={false}
          numberOfLines={1}
          style={[styles.label, labelAnimatedStyle]}
        >
          {item.label}
        </Animated.Text>
      </Animated.View>
    </Pressable>
  );
});

export function BottomTabBar(props: BottomTabBarProps) {
  switch (props.barStyle) {
    case 'drawer_bookmarks':
      return <DrawerBookmarksTabBar {...props} />;
    case 'spotlight_track':
      return <SpotlightTrackTabBar {...props} />;
    case 'vernier_rail':
      return <VernierRailTabBar {...props} />;
    case 'parabolic_droplet':
      return <ParabolicDropletTabBar {...props} />;
    case 'liquid_lens':
      return <LiquidLensTabBar {...props} />;
    case 'ink_ribbon':
    default:
      return <InkRibbonBottomTabBar {...props} />;
  }
}

function InkRibbonBottomTabBar({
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
}: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const isTransparent = surfaceTone === 'transparent';
  const isDarkDock = visualMode === 'dark';
  const hasFadeMask = !isPreview && isTransparent && Boolean(fadeMaskColor);
  const metrics = resolveFloatingBottomBarMetrics(isPreview ? 0 : insets.bottom);
  const inBarSystemExclusionDp = Math.max(
    0,
    SYSTEM_GESTURE_BOTTOM_EXCLUSION_DP - (isPreview ? 0 : metrics.dockBottomPadding),
  );
  const [trackWidth, setTrackWidth] = useState(0);

  // Optimistic visual tab lets UI-thread ribbon & 0.5s icon draw launch immediately on tap / scrub release
  const [optimisticTab, setOptimisticTab] = useState<RootTabKey>(activeTab);
  const visualActiveIndex = Math.max(0, TAB_ITEMS.findIndex((item) => item.key === optimisticTab));
  const pendingCommitTabRef = useRef<RootTabKey | null>(null);
  const pendingCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeTabRef = useRef<RootTabKey>(activeTab);
  activeTabRef.current = activeTab;
  const visualActiveTabRef = useRef<RootTabKey>(optimisticTab);
  visualActiveTabRef.current = optimisticTab;

  const innerSlotWidth = trackWidth > TRACK_PADDING_X * 2
    ? (trackWidth - TRACK_PADDING_X * 2) / TAB_ITEMS.length
    : 0;
  const innerSlotWidthRef = useRef(innerSlotWidth);
  innerSlotWidthRef.current = innerSlotWidth;

  // Dual-spring ink ribbon coordinates & layout shared values
  const leadingX = useSharedValue(0);
  const trailingX = useSharedValue(0);
  const ribbonOpacity = useSharedValue(1);
  const ribbonSwellSV = useSharedValue(0);
  const sheenActivitySV = useSharedValue(0);
  const shellOverscrollX = useSharedValue(0);
  const hitEdgeHapticSV = useSharedValue(false);
  const trackWidthSV = useSharedValue(0);
  const slotWidthSV = useSharedValue(0);
  const activeIndexSV = useSharedValue(visualActiveIndex);
  const lastMeasuredSlotWidthRef = useRef(0);
  const dampingCodeSV = useSharedValue(dampingLevelToCode(dampingLevel));
  const longPressEnabledSV = useSharedValue(!isPreview && Boolean(onLongPressBar));
  const inBarSystemExclusionSV = useSharedValue(inBarSystemExclusionDp);
  const badgeCaptureLockSV = useSharedValue(false);

  // Dual-particle ink wall-bounce free-flight state (UI-thread physics loop)
  const inkBounceActiveSV = useSharedValue(false);
  const inkLeadSlotSV = useSharedValue(visualActiveIndex);
  const inkTrailSlotSV = useSharedValue(visualActiveIndex);
  const inkVxLeadSV = useSharedValue(0);
  const inkVxTrailSV = useSharedValue(0);
  const inkBounceCountSV = useSharedValue(0);
  const inkBounceElapsedSV = useSharedValue(0);
  const inkBounceLastSlotSV = useSharedValue(visualActiveIndex);
  const inkInWallContactSV = useSharedValue(false);
  const inkBounceSwellSV = useSharedValue(1);
  const inkBounceWidthScaleSV = useSharedValue(1);
  const shellRecoilVxSV = useSharedValue(0);
  const lastTickHapticAtRef = useRef(0);
  const lastWallHapticAtRef = useRef(0);

  const onLongPressBarRef = useRef(onLongPressBar);
  onLongPressBarRef.current = onLongPressBar;
  const onLongPressScrubDeltaRef = useRef(onLongPressScrubDelta);
  onLongPressScrubDeltaRef.current = onLongPressScrubDelta;
  const onLongPressScrubEndRef = useRef(onLongPressScrubEnd);
  onLongPressScrubEndRef.current = onLongPressScrubEnd;
  const onUserInteractRef = useRef(onUserInteract);
  onUserInteractRef.current = onUserInteract;

  useEffect(() => {
    dampingCodeSV.value = dampingLevelToCode(dampingLevel);
  }, [dampingCodeSV, dampingLevel]);

  useEffect(() => {
    longPressEnabledSV.value = !isPreview && Boolean(onLongPressBar);
  }, [isPreview, longPressEnabledSV, onLongPressBar]);

  useEffect(() => {
    inBarSystemExclusionSV.value = inBarSystemExclusionDp;
  }, [inBarSystemExclusionDp, inBarSystemExclusionSV]);

  // Thumb-scrubbing shared state & Android press suppression
  const isScrubbingSV = useSharedValue(false);
  const scrubIndexSV = useSharedValue(-1);
  const scrubFingerXSV = useSharedValue(-1);
  const pendingVisualTargetSV = useSharedValue(-1);
  const committedScrubSV = useSharedValue(false);
  const lastScrubEndAtRef = useRef(0);

  // Cross-page material polarity & editorial ribbon color borrowing
  const darkModeProgress = useSharedValue(isDarkDock ? 1 : 0);
  const targetRibbonColor = useMemo(
    () => resolveDockRibbonAccentHex(dominantHex, isDarkDock ? 'dark' : 'light'),
    [dominantHex, isDarkDock],
  );
  const hasChromaticAccent =
    targetRibbonColor !== DOCK_RIBBON_DEFAULT_LIGHT_HEX &&
    targetRibbonColor !== DOCK_RIBBON_DEFAULT_DARK_HEX;
  const hasChromaticAccentSV = useSharedValue(hasChromaticAccent ? 1 : 0);
  const prevRibbonColorSV = useSharedValue(targetRibbonColor);
  const nextRibbonColorSV = useSharedValue(targetRibbonColor);
  const ribbonColorProgress = useSharedValue(1);
  const lastRibbonColorRef = useRef(targetRibbonColor);
  const lastSpaceRef = useRef<PixorySpace>(space);

  useEffect(() => {
    hasChromaticAccentSV.value = withTiming(hasChromaticAccent ? 1 : 0, {
      duration: reducedMotion ? 150 : 180,
    });
  }, [hasChromaticAccent, hasChromaticAccentSV, reducedMotion]);

  const onSelectTabRef = useRef(onSelectTab);
  useEffect(() => {
    onSelectTabRef.current = onSelectTab;
  }, [onSelectTab]);

  const clearPendingCommit = useCallback(() => {
    pendingCommitTabRef.current = null;
    if (pendingCommitTimerRef.current !== null) {
      clearTimeout(pendingCommitTimerRef.current);
      pendingCommitTimerRef.current = null;
    }
  }, []);

  const registerPendingCommit = useCallback(
    (targetTab: RootTabKey) => {
      // Rapid A -> B -> A while parent is still on A must clear pending ref immediately instead of leaving it stuck
      if (targetTab === activeTabRef.current) {
        clearPendingCommit();
        return;
      }
      if (pendingCommitTimerRef.current !== null) {
        clearTimeout(pendingCommitTimerRef.current);
      }
      pendingCommitTabRef.current = targetTab;
      // Fallback reconciliation prevents permanent desync if transition is interrupted or rejected upstream
      pendingCommitTimerRef.current = setTimeout(() => {
        pendingCommitTimerRef.current = null;
        if (pendingCommitTabRef.current === targetTab) {
          pendingCommitTabRef.current = null;
          if (activeTabRef.current !== visualActiveTabRef.current) {
            setOptimisticTab(activeTabRef.current);
          }
        }
      }, 350);
    },
    [clearPendingCommit],
  );

  useEffect(() => clearPendingCommit, [clearPendingCommit]);

  // Reconcile optimistic tab with external route changes (e.g. StrictPager swipe, Android back) without clobbering rapid taps
  useEffect(() => {
    if (pendingCommitTabRef.current !== null) {
      if (activeTab === pendingCommitTabRef.current) {
        clearPendingCommit();
      }
      return;
    }
    if (activeTab !== visualActiveTabRef.current) {
      setOptimisticTab(activeTab);
    }
  }, [activeTab, clearPendingCommit]);

  useEffect(() => {
    activeIndexSV.value = visualActiveIndex;
  }, [activeIndexSV, visualActiveIndex]);

  useEffect(() => {
    darkModeProgress.value = withTiming(isDarkDock ? 1 : 0, {
      duration: reducedMotion ? 150 : 220,
    });
  }, [darkModeProgress, isDarkDock, reducedMotion]);

  useEffect(() => {
    const spaceChanged = lastSpaceRef.current !== space;
    const prevSpace = lastSpaceRef.current;
    lastSpaceRef.current = space;

    if (spaceChanged) {
      // Cross-space transition starts strictly from neutral ink, never previous space's artwork hex
      const neutralStart =
        prevSpace === 'personal' ? DOCK_RIBBON_DEFAULT_DARK_HEX : DOCK_RIBBON_DEFAULT_LIGHT_HEX;
      prevRibbonColorSV.value = neutralStart;
      nextRibbonColorSV.value = targetRibbonColor;
      ribbonColorProgress.value = 0;
      ribbonColorProgress.value = withTiming(1, { duration: reducedMotion ? 150 : 220 });
      lastRibbonColorRef.current = targetRibbonColor;
      return;
    }

    if (targetRibbonColor !== lastRibbonColorRef.current) {
      prevRibbonColorSV.value = lastRibbonColorRef.current;
      nextRibbonColorSV.value = targetRibbonColor;
      ribbonColorProgress.value = 0;
      ribbonColorProgress.value = withTiming(1, { duration: reducedMotion ? 150 : 260 });
      lastRibbonColorRef.current = targetRibbonColor;
    }
  }, [nextRibbonColorSV, prevRibbonColorSV, reducedMotion, ribbonColorProgress, space, targetRibbonColor]);

  const animateRibbonToIndex = useCallback(
    (targetIndex: number) => {
      const slotW = innerSlotWidthRef.current;
      if (slotW <= 0) {
        return;
      }
      const targetX = TRACK_PADDING_X + (targetIndex + 0.5) * slotW;
      if (reducedMotion) {
        leadingX.value = targetX;
        trailingX.value = targetX;
        ribbonSwellSV.value = 0;
        sheenActivitySV.value = 0;
        ribbonOpacity.value = 0.25;
        ribbonOpacity.value = withTiming(1, { duration: 150 });
        return;
      }

      // Compare against live midpoint so rapid mid-flight reversals always lead with the front edge
      const currentCenter = (leadingX.value + trailingX.value) * 0.5;
      const estimatedPrevIndex = Math.max(
        0,
        Math.min(TAB_ITEMS.length - 1, Math.round((currentCenter - TRACK_PADDING_X) / slotW - 0.5)),
      );
      const steps = Math.max(1, Math.abs(targetIndex - estimatedPrevIndex));

      if (targetX >= currentCenter) {
        leadingX.value = withSpring(targetX, RIBBON_FAST_SPRING);
        trailingX.value = withSpring(targetX, RIBBON_SLOW_SPRING);
      } else {
        leadingX.value = withSpring(targetX, RIBBON_SLOW_SPRING);
        trailingX.value = withSpring(targetX, RIBBON_FAST_SPRING);
      }

      // Step-adaptive droplet swell lands precisely as the trailing spring catches up
      const swellDelayMs = 90 + steps * 48;
      cancelAnimation(ribbonSwellSV);
      ribbonSwellSV.value = withSequence(
        withDelay(swellDelayMs, withTiming(1, { duration: 85, easing: Easing.out(Easing.quad) })),
        withTiming(0, { duration: 155, easing: Easing.out(Easing.cubic) }),
      );

      // Top crystal sweep & conditional pigment glow appear solely while moving, resting at 0
      cancelAnimation(sheenActivitySV);
      sheenActivitySV.value = withSequence(
        withTiming(1, { duration: 110, easing: Easing.out(Easing.quad) }),
        withDelay(150 + steps * 48, withTiming(0, { duration: 280, easing: Easing.out(Easing.cubic) })),
      );
    },
    [leadingX, reducedMotion, ribbonOpacity, ribbonSwellSV, sheenActivitySV, trailingX],
  );

  useEffect(() => {
    if (innerSlotWidth <= 0) {
      return;
    }
    const targetX = TRACK_PADDING_X + (visualActiveIndex + 0.5) * innerSlotWidth;
    const prevWidth = lastMeasuredSlotWidthRef.current;
    // Ignore <=2px Android layout rounding jitter so active springs are never prematurely skipped
    const isFirstOrResizedLayout = prevWidth === 0 || Math.abs(prevWidth - innerSlotWidth) > 2;
    lastMeasuredSlotWidthRef.current = innerSlotWidth;

    if (isFirstOrResizedLayout) {
      leadingX.value = targetX;
      trailingX.value = targetX;
      ribbonOpacity.value = 1;
      pendingVisualTargetSV.value = -1;
      return;
    }

    // Skip redundant replay if tap or scrub release already launched the ribbon onto this index
    if (pendingVisualTargetSV.value === visualActiveIndex) {
      pendingVisualTargetSV.value = -1;
      return;
    }
    pendingVisualTargetSV.value = -1;

    animateRibbonToIndex(visualActiveIndex);
  }, [animateRibbonToIndex, innerSlotWidth, leadingX, pendingVisualTargetSV, ribbonOpacity, trailingX, visualActiveIndex]);

  const triggerSelectionHaptic = useCallback(() => {
    void Haptics.selectionAsync().catch(() => {});
  }, []);

  const triggerEdgeHaptic = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  }, []);

  const triggerThrottledTickHaptic = useCallback(() => {
    const now = Date.now();
    if (now - lastTickHapticAtRef.current < 35) return;
    lastTickHapticAtRef.current = now;
    void Haptics.selectionAsync().catch(() => {});
  }, []);

  const triggerWallImpactHaptic = useCallback((impactSpeed: number) => {
    const now = Date.now();
    if (now - lastWallHapticAtRef.current < 45) return;
    lastWallHapticAtRef.current = now;
    if (impactSpeed >= 12) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    } else if (impactSpeed >= 5.5) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    } else {
      void Haptics.selectionAsync().catch(() => {});
    }
  }, []);

  const notifyUserInteract = useCallback(() => {
    onUserInteractRef.current?.();
  }, []);

  const invokeLongPressBar = useCallback(() => {
    onUserInteractRef.current?.();
    onLongPressBarRef.current?.();
  }, []);

  const invokeLongPressScrubDelta = useCallback((dx: number) => {
    onLongPressScrubDeltaRef.current?.(dx);
  }, []);

  const invokeLongPressScrubEnd = useCallback(() => {
    onLongPressScrubEndRef.current?.();
  }, []);

  const markScrubEnded = useCallback(() => {
    lastScrubEndAtRef.current = Date.now();
  }, []);

  const commitScrubTab = useCallback(
    (index: number) => {
      const target = TAB_ITEMS[index];
      if (target) {
        registerPendingCommit(target.key);
        setOptimisticTab(target.key);
        onSelectTabRef.current(target.key);
      }
    },
    [registerPendingCommit],
  );

  const stepInkBounceWorklet = useCallback(
    (dt: number) => {
      'worklet';
      const slotW = slotWidthSV.value;
      if (inkBounceActiveSV.value) {
        const st = {
          active: true,
          leadX: inkLeadSlotSV.value,
          vxLead: inkVxLeadSV.value,
          trailX: inkTrailSlotSV.value,
          vxTrail: inkVxTrailSV.value,
          compression: 0,
          swellScaleY: inkBounceSwellSV.value,
          widthCompressScale: inkBounceWidthScaleSV.value,
          shellRecoilX: shellOverscrollX.value,
          shellRecoilVx: shellRecoilVxSV.value,
          lastSlot: inkBounceLastSlotSV.value,
          bounces: inkBounceCountSV.value,
          elapsed: inkBounceElapsedSV.value,
          inWallContact: inkInWallContactSV.value,
        };
        const res = stepInkRibbonBounce(st, dt, dampingCodeSV.value);
        inkLeadSlotSV.value = st.leadX;
        inkVxLeadSV.value = st.vxLead;
        inkTrailSlotSV.value = st.trailX;
        inkVxTrailSV.value = st.vxTrail;
        inkBounceSwellSV.value = st.swellScaleY;
        inkBounceWidthScaleSV.value = st.widthCompressScale;
        shellOverscrollX.value = st.shellRecoilX;
        shellRecoilVxSV.value = st.shellRecoilVx;
        inkBounceLastSlotSV.value = st.lastSlot;
        inkBounceCountSV.value = st.bounces;
        inkBounceElapsedSV.value = st.elapsed;
        inkInWallContactSV.value = st.inWallContact;

        if (slotW > 0) {
          const clampedLead = Math.max(0, Math.min(TAB_COUNT - 1, st.leadX));
          const clampedTrail = Math.max(0, Math.min(TAB_COUNT - 1, st.trailX));
          leadingX.value = TRACK_PADDING_X + (clampedLead + 0.5) * slotW;
          trailingX.value = TRACK_PADDING_X + (clampedTrail + 0.5) * slotW;
        }
        sheenActivitySV.value = Math.min(1, 0.3 + Math.abs(st.vxLead) / 14 + st.compression * 0.85);

        if (res.wallImpactSide !== 0) {
          runOnJS(triggerWallImpactHaptic)(res.wallImpactSpeed);
        } else if (res.crossedSlot >= 0) {
          runOnJS(triggerThrottledTickHaptic)();
        }

        if (!res.coasting) {
          inkBounceActiveSV.value = false;
          inkInWallContactSV.value = false;
          inkBounceSwellSV.value = withTiming(1, { duration: 150, easing: Easing.out(Easing.cubic) });
          inkBounceWidthScaleSV.value = withTiming(1, {
            duration: 150,
            easing: Easing.out(Easing.cubic),
          });
          sheenActivitySV.value = withTiming(0, { duration: 280, easing: Easing.out(Easing.cubic) });

          const settled =
            res.settledSlot >= 0
              ? res.settledSlot
              : Math.max(0, Math.min(TAB_COUNT - 1, Math.round(st.leadX)));
          if (slotW > 0) {
            const centerX = TRACK_PADDING_X + (settled + 0.5) * slotW;
            leadingX.value = withSpring(centerX, RIBBON_SETTLE_SPRING);
            trailingX.value = withSpring(centerX, RIBBON_SETTLE_SPRING);
          }
          cancelAnimation(ribbonSwellSV);
          ribbonSwellSV.value = withSequence(
            withTiming(1, { duration: 75, easing: Easing.out(Easing.quad) }),
            withTiming(0, { duration: 165, easing: Easing.out(Easing.cubic) }),
          );
          if (settled !== activeIndexSV.value) {
            pendingVisualTargetSV.value = settled;
            committedScrubSV.value = true;
            runOnJS(commitScrubTab)(settled);
          }
        }
        return true;
      }

      if (shellOverscrollX.value !== 0 || shellRecoilVxSV.value !== 0) {
        const rs = { shellRecoilX: shellOverscrollX.value, shellRecoilVx: shellRecoilVxSV.value };
        const moving = stepShellRecoil(rs, dt);
        shellOverscrollX.value = rs.shellRecoilX;
        shellRecoilVxSV.value = rs.shellRecoilVx;
        return moving;
      }
      return false;
    },
    [
      activeIndexSV,
      commitScrubTab,
      committedScrubSV,
      dampingCodeSV,
      inkBounceActiveSV,
      inkBounceCountSV,
      inkBounceElapsedSV,
      inkBounceLastSlotSV,
      inkBounceSwellSV,
      inkBounceWidthScaleSV,
      inkInWallContactSV,
      inkLeadSlotSV,
      inkTrailSlotSV,
      inkVxLeadSV,
      inkVxTrailSV,
      leadingX,
      pendingVisualTargetSV,
      ribbonSwellSV,
      sheenActivitySV,
      shellOverscrollX,
      shellRecoilVxSV,
      slotWidthSV,
      trailingX,
      triggerThrottledTickHaptic,
      triggerWallImpactHaptic,
    ],
  );

  const inkBounceLoop = usePhysicsFrameLoop(stepInkBounceWorklet);
  const { wakeFromUI: wakeInkBounceFromUI } = inkBounceLoop;

  const handlePressTab = useCallback(
    (tab: RootTabKey) => {
      if (Date.now() - lastScrubEndAtRef.current < SCRUB_PRESS_SUPPRESS_MS) {
        return;
      }
      onUserInteractRef.current?.();
      const wasBouncing = inkBounceActiveSV.value;
      inkBounceActiveSV.value = false;
      inkInWallContactSV.value = false;
      inkBounceSwellSV.value = 1;
      inkBounceWidthScaleSV.value = 1;
      triggerSelectionHaptic();
      const nextIndex = TAB_ITEMS.findIndex((item) => item.key === tab);
      // Re-tapping the active tab forwards cleanly without replaying the 0.5s ink animation,
      // unless interrupting an active multi-bounce flight (must return ribbon home cleanly).
      if (tab === visualActiveTabRef.current) {
        if (wasBouncing && nextIndex >= 0) {
          animateRibbonToIndex(nextIndex);
        }
        onSelectTabRef.current(tab);
        return;
      }
      if (nextIndex >= 0) {
        registerPendingCommit(tab);
        pendingVisualTargetSV.value = nextIndex;
        animateRibbonToIndex(nextIndex);
        setOptimisticTab(tab);
      }
      onSelectTabRef.current(tab);
    },
    [
      animateRibbonToIndex,
      inkBounceActiveSV,
      inkBounceSwellSV,
      inkBounceWidthScaleSV,
      inkInWallContactSV,
      pendingVisualTargetSV,
      registerPendingCommit,
      triggerSelectionHaptic,
    ],
  );

  const scrubPanGesture = useMemo(() => {
    const tabCount = TAB_ITEMS.length;
    const pan = Gesture.Pan()
      .activeOffsetX([-8, 8])
      .failOffsetY([-12, 12])
      .onTouchesDown((event, stateManager) => {
        if (badgeCaptureLockSV.value) {
          stateManager.fail();
          return;
        }
        const touch = event.allTouches[0];
        if (!touch) return;
        const distFromBarBottom = FLOATING_BAR_HEIGHT - touch.y;
        if (
          inBarSystemExclusionSV.value > 0 &&
          distFromBarBottom >= 0 &&
          distFromBarBottom <= inBarSystemExclusionSV.value
        ) {
          stateManager.fail();
        }
      })
      .onStart((event) => {
        if (badgeCaptureLockSV.value) return;
        const slotW = slotWidthSV.value;
        if (slotW <= 0) return;
        inkBounceActiveSV.value = false;
        inkBounceSwellSV.value = 1;
        inkBounceWidthScaleSV.value = 1;
        isScrubbingSV.value = true;
        committedScrubSV.value = false;
        runOnJS(notifyUserInteract)();

        const minCenter = TRACK_PADDING_X + slotW * 0.5;
        const maxCenter = TRACK_PADDING_X + (tabCount - 0.5) * slotW;
        const clampedX = Math.max(minCenter, Math.min(maxCenter, event.x));
        const rawIndex = Math.floor((event.x - TRACK_PADDING_X) / slotW);
        const clampedIndex = Math.max(0, Math.min(tabCount - 1, rawIndex));

        scrubIndexSV.value = clampedIndex;
        scrubFingerXSV.value = clampedX;
        leadingX.value = clampedX;
        trailingX.value = reducedMotion ? clampedX : withSpring(clampedX, RIBBON_SCRUB_TRAIL_SPRING);
        if (!reducedMotion) {
          sheenActivitySV.value = withTiming(1, { duration: 90, easing: Easing.out(Easing.quad) });
        }

        if (clampedIndex !== activeIndexSV.value) {
          runOnJS(triggerSelectionHaptic)();
        }
      })
      .onUpdate((event) => {
        const slotW = slotWidthSV.value;
        if (!isScrubbingSV.value || slotW <= 0) return;

        const minCenter = TRACK_PADDING_X + slotW * 0.5;
        const maxCenter = TRACK_PADDING_X + (tabCount - 0.5) * slotW;
        const clampedX = Math.max(minCenter, Math.min(maxCenter, event.x));
        const rawIndex = Math.floor((event.x - TRACK_PADDING_X) / slotW);
        const clampedIndex = Math.max(0, Math.min(tabCount - 1, rawIndex));

        scrubFingerXSV.value = clampedX;
        leadingX.value = clampedX;
        trailingX.value = reducedMotion ? clampedX : withSpring(clampedX, RIBBON_SCRUB_TRAIL_SPRING);

        // Magnetic edge rubber-band with 12dp haptic threshold & 6dp hysteresis deadband
        const rawOver =
          event.x < minCenter ? event.x - minCenter : event.x > maxCenter ? event.x - maxCenter : 0;
        const absOver = Math.abs(rawOver);
        if (!reducedMotion) {
          shellOverscrollX.value =
            rawOver === 0
              ? 0
              : Math.sign(rawOver) * ((EDGE_OVERSCROLL_MAX_DP * absOver) / (absOver + 24));
        }
        if (absOver >= EDGE_HAPTIC_TRIGGER_DP && !hitEdgeHapticSV.value) {
          hitEdgeHapticSV.value = true;
          runOnJS(triggerEdgeHaptic)();
        } else if (absOver < EDGE_HAPTIC_RESET_DP && hitEdgeHapticSV.value) {
          hitEdgeHapticSV.value = false;
        }

        if (clampedIndex !== scrubIndexSV.value) {
          scrubIndexSV.value = clampedIndex;
          runOnJS(triggerSelectionHaptic)();
        }
      })
      .onEnd((event) => {
        const slotW = slotWidthSV.value;
        const finalIndex = scrubIndexSV.value;
        isScrubbingSV.value = false;
        scrubIndexSV.value = -1;
        scrubFingerXSV.value = -1;
        hitEdgeHapticSV.value = false;
        runOnJS(markScrubEnded)();

        if (slotW <= 0 || finalIndex < 0 || finalIndex >= tabCount) {
          shellOverscrollX.value = reducedMotion
            ? 0
            : withSpring(0, RIBBON_OVERSCROLL_RETURN_SPRING);
          sheenActivitySV.value = withTiming(0, { duration: 300, easing: Easing.out(Easing.cubic) });
          return;
        }

        const dCode = dampingCodeSV.value;
        const tier = reducedMotion ? 'none' : resolveFlingTier(event.velocityX, dCode);

        // Tier 2: Extreme dual-particle ink wall-compression & multi-bounce free-flight
        if (tier === 'extreme') {
          const startSlot = Math.max(
            0,
            Math.min(tabCount - 1, (leadingX.value - TRACK_PADDING_X) / slotW - 0.5),
          );
          const trailSlot = Math.max(
            0,
            Math.min(tabCount - 1, (trailingX.value - TRACK_PADDING_X) / slotW - 0.5),
          );
          const vSlot = clampFlingSlotVelocity(event.velocityX, slotW);
          cancelAnimation(leadingX);
          cancelAnimation(trailingX);
          cancelAnimation(shellOverscrollX);
          inkLeadSlotSV.value = startSlot;
          inkTrailSlotSV.value = trailSlot;
          inkVxLeadSV.value = vSlot;
          inkVxTrailSV.value = vSlot * 0.62;
          inkBounceCountSV.value = 0;
          inkBounceElapsedSV.value = 0;
          inkBounceLastSlotSV.value = Math.round(startSlot);
          inkInWallContactSV.value = false;
          inkBounceSwellSV.value = 1;
          inkBounceWidthScaleSV.value = 1;
          shellRecoilVxSV.value = 0;
          inkBounceActiveSV.value = true;
          wakeInkBounceFromUI();
          return;
        }

        shellOverscrollX.value = reducedMotion
          ? 0
          : withSpring(0, RIBBON_OVERSCROLL_RETURN_SPRING);

        // Tier 1: Single-direction inertial glide
        const destIndex =
          tier === 'glide'
            ? resolveGlideTargetSlot(finalIndex, event.velocityX, dCode, 1.0)
            : finalIndex;

        const destCenterX = TRACK_PADDING_X + (destIndex + 0.5) * slotW;
        if (!reducedMotion && tier === 'glide' && destIndex !== finalIndex) {
          const goingRight = destCenterX >= leadingX.value;
          leadingX.value = withSpring(destCenterX, goingRight ? RIBBON_FAST_SPRING : RIBBON_SLOW_SPRING);
          trailingX.value = withSpring(destCenterX, goingRight ? RIBBON_SLOW_SPRING : RIBBON_FAST_SPRING);
          cancelAnimation(ribbonSwellSV);
          ribbonSwellSV.value = withSequence(
            withDelay(130, withTiming(1, { duration: 85, easing: Easing.out(Easing.quad) })),
            withTiming(0, { duration: 155, easing: Easing.out(Easing.cubic) }),
          );
          sheenActivitySV.value = withSequence(
            withTiming(1, { duration: 90, easing: Easing.out(Easing.quad) }),
            withDelay(180, withTiming(0, { duration: 280, easing: Easing.out(Easing.cubic) })),
          );
        } else {
          sheenActivitySV.value = withTiming(0, { duration: 300, easing: Easing.out(Easing.cubic) });
          if (!reducedMotion) {
            cancelAnimation(ribbonSwellSV);
            ribbonSwellSV.value = withSequence(
              withTiming(1, { duration: 70, easing: Easing.out(Easing.quad) }),
              withTiming(0, { duration: 150, easing: Easing.out(Easing.cubic) }),
            );
          }
          leadingX.value = reducedMotion ? destCenterX : withSpring(destCenterX, RIBBON_SETTLE_SPRING);
          trailingX.value = reducedMotion ? destCenterX : withSpring(destCenterX, RIBBON_SETTLE_SPRING);
        }

        if (destIndex !== activeIndexSV.value) {
          // Lock directly onto destination slot center (zero bounce-back to old slot while React commits)
          pendingVisualTargetSV.value = destIndex;
          committedScrubSV.value = true;
          runOnJS(commitScrubTab)(destIndex);
        }
      })
      .onFinalize(() => {
        hitEdgeHapticSV.value = false;
        if (!inkBounceActiveSV.value && shellOverscrollX.value !== 0) {
          shellOverscrollX.value = reducedMotion
            ? 0
            : withSpring(0, RIBBON_OVERSCROLL_RETURN_SPRING);
        }
        if (scrubFingerXSV.value !== -1) {
          scrubFingerXSV.value = -1;
        }
        if (!isScrubbingSV.value) {
          return;
        }
        isScrubbingSV.value = false;
        scrubIndexSV.value = -1;
        sheenActivitySV.value = withTiming(0, { duration: 260, easing: Easing.out(Easing.cubic) });
        runOnJS(markScrubEnded)();

        const slotW = slotWidthSV.value;
        if (!committedScrubSV.value && !inkBounceActiveSV.value && slotW > 0) {
          const homeX = TRACK_PADDING_X + (activeIndexSV.value + 0.5) * slotW;
          leadingX.value = reducedMotion ? homeX : withSpring(homeX, RIBBON_SETTLE_SPRING);
          trailingX.value = reducedMotion ? homeX : withSpring(homeX, RIBBON_SETTLE_SPRING);
        }
      });

    const longPressPan = Gesture.Pan()
      .activateAfterLongPress(LONG_PRESS_SWITCHER_DURATION_MS)
      .onTouchesDown((event, stateManager) => {
        if (badgeCaptureLockSV.value || !longPressEnabledSV.value) {
          stateManager.fail();
          return;
        }
        const touch = event.allTouches[0];
        if (!touch) return;
        const distFromBarBottom = FLOATING_BAR_HEIGHT - touch.y;
        if (
          inBarSystemExclusionSV.value > 0 &&
          distFromBarBottom >= 0 &&
          distFromBarBottom <= inBarSystemExclusionSV.value
        ) {
          stateManager.fail();
        }
      })
      .onStart(() => {
        runOnJS(markScrubEnded)();
        runOnJS(invokeLongPressBar)();
      })
      .onUpdate((event) => {
        runOnJS(invokeLongPressScrubDelta)(event.translationX);
      })
      .onFinalize((_event, success) => {
        if (success) {
          runOnJS(markScrubEnded)();
          runOnJS(invokeLongPressScrubEnd)();
        }
      });

    return Gesture.Race(pan, longPressPan);
  }, [
    activeIndexSV,
    badgeCaptureLockSV,
    commitScrubTab,
    committedScrubSV,
    dampingCodeSV,
    hitEdgeHapticSV,
    inBarSystemExclusionSV,
    inkBounceActiveSV,
    inkBounceCountSV,
    inkBounceElapsedSV,
    inkBounceLastSlotSV,
    inkBounceSwellSV,
    inkBounceWidthScaleSV,
    inkInWallContactSV,
    inkLeadSlotSV,
    inkTrailSlotSV,
    inkVxLeadSV,
    inkVxTrailSV,
    invokeLongPressBar,
    invokeLongPressScrubDelta,
    invokeLongPressScrubEnd,
    isScrubbingSV,
    leadingX,
    longPressEnabledSV,
    markScrubEnded,
    notifyUserInteract,
    pendingVisualTargetSV,
    reducedMotion,
    ribbonSwellSV,
    scrubFingerXSV,
    scrubIndexSV,
    sheenActivitySV,
    shellOverscrollX,
    shellRecoilVxSV,
    slotWidthSV,
    trailingX,
    triggerEdgeHaptic,
    triggerSelectionHaptic,
    wakeInkBounceFromUI,
  ]);

  const dockShellAnimatedStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(darkModeProgress.value, [0, 1], [LIGHT_SHELL_BG, DARK_SHELL_BG]),
    borderColor: interpolateColor(darkModeProgress.value, [0, 1], [LIGHT_SHELL_BORDER, DARK_SHELL_BORDER]),
  }));

  const lightShadowHaloStyle = useAnimatedStyle(() => ({
    opacity: 1 - darkModeProgress.value,
  }));

  const lightInnerRimStyle = useAnimatedStyle(() => ({
    opacity: 1 - darkModeProgress.value,
  }));

  const darkSpecularStyle = useAnimatedStyle(() => ({
    opacity: darkModeProgress.value,
  }));

  const dockAnchorAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: shellOverscrollX.value }],
  }));

  const topCrystalSweepStyle = useAnimatedStyle(() => {
    const centerX = (leadingX.value + trailingX.value) * 0.5;
    const modeScale = interpolate(darkModeProgress.value, [0, 1], [1, 0.55]);
    return {
      opacity: sheenActivitySV.value * modeScale,
      transform: [{ translateX: centerX - CRYSTAL_SWEEP_WIDTH * 0.5 }],
    };
  });

  // Conditional 3-tier feathered bottom pigment diffuser: strictly 0 when idle or without chromatic dominantHex
  const pigmentGlowInnerStyle = useAnimatedStyle(() => {
    const centerX = (leadingX.value + trailingX.value) * 0.5;
    const maxAlpha = interpolate(darkModeProgress.value, [0, 1], [0.09, 0.16]);
    return {
      backgroundColor: interpolateColor(
        ribbonColorProgress.value,
        [0, 1],
        [prevRibbonColorSV.value, nextRibbonColorSV.value],
      ),
      opacity: hasChromaticAccentSV.value * sheenActivitySV.value * maxAlpha,
      transform: [{ translateX: centerX - PIGMENT_GLOW_INNER_WIDTH * 0.5 }],
    };
  });

  const pigmentGlowMidStyle = useAnimatedStyle(() => {
    const centerX = (leadingX.value + trailingX.value) * 0.5;
    const maxAlpha = interpolate(darkModeProgress.value, [0, 1], [0.05, 0.09]);
    return {
      backgroundColor: interpolateColor(
        ribbonColorProgress.value,
        [0, 1],
        [prevRibbonColorSV.value, nextRibbonColorSV.value],
      ),
      opacity: hasChromaticAccentSV.value * sheenActivitySV.value * maxAlpha,
      transform: [{ translateX: centerX - PIGMENT_GLOW_MID_WIDTH * 0.5 }],
    };
  });

  const pigmentGlowOuterStyle = useAnimatedStyle(() => {
    const centerX = (leadingX.value + trailingX.value) * 0.5;
    const maxAlpha = interpolate(darkModeProgress.value, [0, 1], [0.025, 0.045]);
    return {
      backgroundColor: interpolateColor(
        ribbonColorProgress.value,
        [0, 1],
        [prevRibbonColorSV.value, nextRibbonColorSV.value],
      ),
      opacity: hasChromaticAccentSV.value * sheenActivitySV.value * maxAlpha,
      transform: [{ translateX: centerX - PIGMENT_GLOW_OUTER_WIDTH * 0.5 }],
    };
  });

  const inkRibbonAnimatedStyle = useAnimatedStyle(() => {
    const slotW = slotWidthSV.value;
    const totalW = trackWidthSV.value;
    if (slotW <= 0 || totalW <= 0) {
      return {
        left: 0,
        opacity: 0,
        width: RIBBON_BASE_WIDTH,
      };
    }

    const effectiveBaseWidth = RIBBON_BASE_WIDTH * inkBounceWidthScaleSV.value;
    const halfBase = effectiveBaseWidth * 0.5;
    const rawMin = Math.min(leadingX.value, trailingX.value) - halfBase;
    const rawMax = Math.max(leadingX.value, trailingX.value) + halfBase;
    // Clamp stretched ribbon strictly inside the inner track clear of the 24dp corner curvature
    const firstSlotLeft = TRACK_PADDING_X + slotW * 0.5 - RIBBON_BASE_WIDTH * 0.5;
    const safeMinEdge = Math.max(TRACK_PADDING_X + 8, Math.min(18, firstSlotLeft));
    const safeMaxEdge = Math.max(safeMinEdge + effectiveBaseWidth, totalW - safeMinEdge);
    const clampedLeft = Math.max(safeMinEdge, Math.min(safeMaxEdge - effectiveBaseWidth, rawMin));
    const clampedRight = Math.max(clampedLeft + effectiveBaseWidth, Math.min(safeMaxEdge, rawMax));
    const ribbonW = clampedRight - clampedLeft;
    // Volume conservation: subtle thinning during cross-tab stretch, plump swell on landing & wall squash
    const stretchRatio = Math.max(1, ribbonW / RIBBON_BASE_WIDTH);
    const thinScaleY = Math.max(0.78, Math.pow(stretchRatio, -0.14));
    const swellScaleY = (1 + 0.34 * ribbonSwellSV.value) * inkBounceSwellSV.value;

    return {
      backgroundColor: interpolateColor(
        ribbonColorProgress.value,
        [0, 1],
        [prevRibbonColorSV.value, nextRibbonColorSV.value],
      ),
      left: clampedLeft,
      opacity: ribbonOpacity.value,
      transform: [{ scaleY: thinScaleY * swellScaleY }],
      width: ribbonW,
    };
  });

  const handleTrackLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const nextWidth = Math.round(event.nativeEvent.layout.width);
      if (nextWidth > 0 && nextWidth !== trackWidth) {
        trackWidthSV.value = nextWidth;
        slotWidthSV.value =
          nextWidth > TRACK_PADDING_X * 2 ? (nextWidth - TRACK_PADDING_X * 2) / TAB_ITEMS.length : 0;
        setTrackWidth(nextWidth);
      }
    },
    [slotWidthSV, trackWidth, trackWidthSV],
  );

  // Bottom-seam fade scrim covers strictly the dock's lower half down to bottom: 0, behind the glass & soft halo
  const bottomSeamMaskHeight = metrics.dockBottomPadding + Math.round(metrics.barHeight * 0.5);

  return (
    <View pointerEvents="box-none" style={styles.rootHost}>
      {hasFadeMask && fadeMaskColor ? (
        <LinearGradient
          colors={[
            hexToRgba(fadeMaskColor, 0),
            hexToRgba(fadeMaskColor, 0.92),
            hexToRgba(fadeMaskColor, 1),
          ]}
          locations={[0, 0.52, 1]}
          pointerEvents="none"
          style={[styles.bottomSeamMask, { height: bottomSeamMaskHeight }]}
        />
      ) : null}

      <View
        pointerEvents="box-none"
        style={[
          styles.wrap,
          isTransparent && styles.wrapTransparent,
          {
            paddingBottom: isPreview ? 4 : metrics.dockBottomPadding,
            paddingHorizontal: isPreview ? 0 : metrics.horizontalMargin,
          },
        ]}
      >
        {isTransparent && !hasFadeMask ? (
          <LinearGradient
            colors={['rgba(12, 16, 24, 0)', 'rgba(12, 16, 24, 0.14)']}
            locations={[0, 1]}
            pointerEvents="none"
            style={[styles.bottomSeamMask, { height: bottomSeamMaskHeight }]}
          />
        ) : null}

        <Animated.View pointerEvents="box-none" style={[styles.dockAnchor, dockAnchorAnimatedStyle]}>
          {/* Independent soft drop-halo strictly beneath bottom rim (zero translucent bleed & zero Android elevation black border) */}
          <Animated.View
            pointerEvents="none"
            style={[styles.floatingShadowHalo, lightShadowHaloStyle]}
          >
            <LinearGradient
              colors={['rgba(15, 23, 42, 0.055)', 'rgba(15, 23, 42, 0.00)']}
              locations={[0, 1]}
              pointerEvents="none"
              style={StyleSheet.absoluteFill}
            />
          </Animated.View>

          <GestureDetector gesture={scrubPanGesture}>
            <Animated.View
              collapsable={false}
              onLayout={handleTrackLayout}
              style={[
                styles.dockShell,
                dockShellAnimatedStyle,
                {
                  borderRadius: metrics.borderRadius,
                  height: metrics.barHeight,
                },
              ]}
            >
              {/* Luminous inner white highlight rim for translucent glass depth across all 5 normal-space tabs */}
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.lightInnerRim,
                  { borderRadius: metrics.borderRadius - SHELL_BORDER_WIDTH },
                  lightInnerRimStyle,
                ]}
              />

              {/* Top inner-edge 3-step feathered crystal specular sweep (zero hard bottom cut, strictly 0 at rest) */}
              <Animated.View pointerEvents="none" style={[styles.topCrystalSweepHost, topCrystalSweepStyle]}>
                <LinearGradient
                  colors={['rgba(255, 255, 255, 0)', 'rgba(255, 255, 255, 0.92)', 'rgba(255, 255, 255, 0)']}
                  end={{ x: 1, y: 0.5 }}
                  locations={[0, 0.5, 1]}
                  pointerEvents="none"
                  start={{ x: 0, y: 0.5 }}
                  style={styles.topCrystalSweepLine}
                />
                <LinearGradient
                  colors={['rgba(255, 255, 255, 0)', 'rgba(255, 255, 255, 0.34)', 'rgba(255, 255, 255, 0)']}
                  end={{ x: 1, y: 0.5 }}
                  locations={[0, 0.5, 1]}
                  pointerEvents="none"
                  start={{ x: 0, y: 0.5 }}
                  style={styles.topCrystalSweepBand}
                />
                <LinearGradient
                  colors={['rgba(255, 255, 255, 0)', 'rgba(255, 255, 255, 0.10)', 'rgba(255, 255, 255, 0)']}
                  end={{ x: 1, y: 0.5 }}
                  locations={[0, 0.5, 1]}
                  pointerEvents="none"
                  start={{ x: 0, y: 0.5 }}
                  style={styles.topCrystalSweepBand}
                />
              </Animated.View>

              {/* Conditional 3-tier bottom pigment diffuser (Animated.View backgroundColor only; zero gray fog & 0 at rest) */}
              <Animated.View pointerEvents="none" style={[styles.pigmentGlowOuter, pigmentGlowOuterStyle]} />
              <Animated.View pointerEvents="none" style={[styles.pigmentGlowMid, pigmentGlowMidStyle]} />
              <Animated.View pointerEvents="none" style={[styles.pigmentGlowInner, pigmentGlowInnerStyle]} />

              <Animated.View
                pointerEvents="none"
                style={[StyleSheet.absoluteFill, { borderRadius: metrics.borderRadius }, darkSpecularStyle]}
              >
                <LinearGradient
                  colors={['rgba(255, 255, 255, 0.10)', 'rgba(255, 255, 255, 0.00)']}
                  locations={[0, 0.55]}
                  pointerEvents="none"
                  style={[StyleSheet.absoluteFill, { borderRadius: metrics.borderRadius }]}
                />
              </Animated.View>

              {/* Surface-tension dual-spring ink ribbon anchored at bottom: 4.5dp */}
              <Animated.View
                pointerEvents="none"
                style={[styles.inkRibbon, inkRibbonAnimatedStyle]}
              />

              {TAB_ITEMS.map((item, index) => (
                <DockTabSlot
                  badgeCaptureLockSV={badgeCaptureLockSV}
                  darkModeProgress={darkModeProgress}
                  imUnreadCount={imUnreadCount}
                  index={index}
                  isActive={item.key === optimisticTab}
                  isDarkDock={isDarkDock}
                  isScrubbingSV={isScrubbingSV}
                  item={item}
                  key={item.key}
                  onBadgeDragSuppress={markScrubEnded}
                  onClearAllImUnread={onClearAllImUnread}
                  onPressTab={handlePressTab}
                  reducedMotion={reducedMotion}
                  scrubFingerXSV={scrubFingerXSV}
                  scrubIndexSV={scrubIndexSV}
                  slotWidthSV={slotWidthSV}
                  tipAccentHex={
                    hasChromaticAccent && (item.key === 'home' || item.key === 'organize')
                      ? targetRibbonColor
                      : null
                  }
                />
              ))}
            </Animated.View>
          </GestureDetector>
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  rootHost: {
    backgroundColor: 'transparent',
    position: 'relative',
  },
  bottomSeamMask: {
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
  },
  wrap: {
    backgroundColor: 'transparent',
    paddingTop: spacing[1],
  },
  wrapTransparent: {
    backgroundColor: 'transparent',
    borderTopWidth: 0,
  },
  dockAnchor: {
    position: 'relative',
  },
  floatingShadowHalo: {
    borderBottomLeftRadius: FLOATING_BAR_RADIUS,
    borderBottomRightRadius: FLOATING_BAR_RADIUS,
    height: 12,
    left: 14,
    overflow: 'hidden',
    position: 'absolute',
    right: 14,
    top: FLOATING_BAR_HEIGHT - 1,
  },
  dockShell: {
    alignItems: 'center',
    borderWidth: SHELL_BORDER_WIDTH,
    elevation: 0,
    flexDirection: 'row',
    overflow: 'hidden',
    paddingHorizontal: TRACK_PADDING_X,
    position: 'relative',
  },
  lightInnerRim: {
    ...StyleSheet.absoluteFillObject,
    borderColor: LIGHT_INNER_RIM_BORDER,
    borderWidth: 1,
  },
  topCrystalSweepHost: {
    height: 4.5,
    left: 0,
    position: 'absolute',
    top: 0,
    width: CRYSTAL_SWEEP_WIDTH,
    zIndex: 1,
  },
  topCrystalSweepLine: {
    height: 1.5,
    width: '100%',
  },
  topCrystalSweepBand: {
    height: 1.5,
    width: '100%',
  },
  pigmentGlowOuter: {
    borderRadius: 8,
    bottom: -3,
    height: 16,
    left: 0,
    position: 'absolute',
    width: PIGMENT_GLOW_OUTER_WIDTH,
    zIndex: 0,
  },
  pigmentGlowMid: {
    borderRadius: 5.5,
    bottom: -1,
    height: 11,
    left: 0,
    position: 'absolute',
    width: PIGMENT_GLOW_MID_WIDTH,
    zIndex: 0,
  },
  pigmentGlowInner: {
    borderRadius: 3,
    bottom: 2,
    height: 6,
    left: 0,
    position: 'absolute',
    width: PIGMENT_GLOW_INNER_WIDTH,
    zIndex: 0,
  },
  inkRibbon: {
    borderRadius: RIBBON_RADIUS,
    bottom: RIBBON_BOTTOM,
    height: RIBBON_HEIGHT,
    position: 'absolute',
    zIndex: 1,
  },
  item: {
    alignItems: 'center',
    flex: 1,
    height: '100%',
    justifyContent: 'center',
    // Lift icon + label 2dp upward for crisp breathing space above bottom 4.5dp ink ribbon
    paddingBottom: spacing[2],
    zIndex: 2,
  },
  itemInner: {
    alignItems: 'center',
    // 2dp optical icon-to-label gap inside 58dp compact dock
    gap: 2,
    justifyContent: 'center',
  },
  iconBox: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  label: {
    ...typography.createControlLabelStyle(10),
    letterSpacing: 0.1,
  },
});
