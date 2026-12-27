import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LayoutChangeEvent } from 'react-native';
import { Gesture } from 'react-native-gesture-handler';
import {
  runOnJS,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { BottomTabBarDampingLevel, PixorySpace } from '../../database';
import {
  DOCK_RIBBON_DEFAULT_DARK_HEX,
  DOCK_RIBBON_DEFAULT_LIGHT_HEX,
  resolveDockRibbonAccentHex,
} from '../../services/imagePaletteService';
import {
  resolveFloatingBottomBarMetrics,
  type BottomTabBarVisualMode,
  type RootTabKey,
} from '../BottomTabBar';
import { dampingLevelToCode } from './tabBarPhysics';
import {
  HORIZONTAL_PAN_MIN_DX_DP,
  HORIZONTAL_PAN_SLOPE_RATIO,
  LONG_PRESS_SWITCHER_DURATION_MS,
  SCRUB_PRESS_SUPPRESS_MS,
  SHARED_TRACK_PADDING_X,
  SYSTEM_GESTURE_BOTTOM_EXCLUSION_DP,
  TAB_ITEMS,
} from './tabBarShared';

export interface UseTabBarControllerOptions {
  activeTab: RootTabKey;
  onSelectTab: (tab: RootTabKey) => void;
  visualMode: BottomTabBarVisualMode;
  dominantHex: string | null;
  space: PixorySpace;
  barHeight?: number;
  trackPaddingX?: number;
  /** Actual distance from bottom of screen to bottom of this bar (pass insets.bottom for docked-edge styles). */
  bottomInsetDp?: number;
  /** Configurable sliding damping level ('low' | 'medium' | 'high' | 'off'). */
  dampingLevel?: BottomTabBarDampingLevel;
  /** Preview mode disables long-press switcher summoning. */
  isPreview?: boolean;
  /** Optional callback invoked on long-press hold to summon the quick style switcher. */
  onLongPressBar?: () => void;
  /** Optional live horizontal delta (dp) streamed during hold-and-slide style scrubbing. */
  onLongPressScrubDelta?: (translationX: number) => void;
  /** Optional callback when hold-and-slide long-press gesture finishes. */
  onLongPressScrubEnd?: () => void;
  /** Optional callback invoked on any direct user interaction with the bar. */
  onUserInteract?: () => void;
  /** Optional callback invoked immediately on optimistic tap/scrub commit before React route commits. */
  onOptimisticSelectIndex?: (nextIndex: number, prevIndex: number, eccentricity?: number) => void;
}

export interface TabBarPanCallbacks {
  onScrubStart?: (x: number, slotIndex: number) => void;
  onScrubUpdate?: (x: number, slotIndex: number, velocityX: number) => void;
  onScrubEnd?: (x: number, slotIndex: number, velocityX: number) => void;
  onScrubCancel?: () => void;
}

let loggedReducedMotionOnce = false;

/**
 * Unified UI-thread controller shared across all new bottom tab bar variants:
 * - Optimistic tab transition + 350ms fallback reconciliation
 * - Cross-space zero-leakage editorial accent color interpolation
 * - Triple gesture arbitration protocol:
 *   1) IM DraggableBadge capture lock (externalActiveSV) + drag-only press suppression
 *   2) Bottom 12dp system gesture exclusion zone
 *   3) Horizontal activation slope lock (|dx| > 10dp && |dx| > |dy| * 1.3)
 */
export function useTabBarController({
  activeTab,
  onSelectTab,
  visualMode,
  dominantHex,
  space,
  barHeight = 58,
  trackPaddingX = SHARED_TRACK_PADDING_X,
  bottomInsetDp,
  dampingLevel = 'high',
  isPreview = false,
  onLongPressBar,
  onLongPressScrubDelta,
  onLongPressScrubEnd,
  onUserInteract,
  onOptimisticSelectIndex,
}: UseTabBarControllerOptions) {
  const reducedMotion = useReducedMotion();
  useEffect(() => {
    if (__DEV__ && !loggedReducedMotionOnce) {
      loggedReducedMotionOnce = true;
      if (reducedMotion) {
        console.info(
          '[TabBar] useReducedMotion() = true (Android Settings.Global.TRANSITION_ANIMATION_SCALE == 0 at cold start); physics frame loops will snap immediately.',
        );
      }
    }
  }, [reducedMotion]);
  const insets = useSafeAreaInsets();
  const isDarkDock = visualMode === 'dark';
  const dockMetrics = resolveFloatingBottomBarMetrics(insets.bottom);
  // Pure local-coordinate system gesture exclusion: only the portion of the bottom 12dp strip
  // that actually overlaps this bar (avoids ROM-inconsistent viewport height drift)
  const effectiveBottomOffsetDp =
    bottomInsetDp !== undefined ? Math.max(0, bottomInsetDp) : dockMetrics.dockBottomPadding;
  const inBarSystemExclusionDp = Math.max(
    0,
    SYSTEM_GESTURE_BOTTOM_EXCLUSION_DP - effectiveBottomOffsetDp,
  );

  const [trackWidth, setTrackWidth] = useState(0);
  const [optimisticTab, setOptimisticTab] = useState<RootTabKey>(activeTab);
  const visualActiveIndex = Math.max(
    0,
    TAB_ITEMS.findIndex((item) => item.key === optimisticTab),
  );

  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const visualActiveTabRef = useRef(optimisticTab);
  visualActiveTabRef.current = optimisticTab;
  const visualActiveIndexRef = useRef(visualActiveIndex);
  visualActiveIndexRef.current = visualActiveIndex;
  const onSelectTabRef = useRef(onSelectTab);
  onSelectTabRef.current = onSelectTab;
  const onOptimisticSelectRef = useRef(onOptimisticSelectIndex);
  onOptimisticSelectRef.current = onOptimisticSelectIndex;
  const onLongPressBarRef = useRef(onLongPressBar);
  onLongPressBarRef.current = onLongPressBar;
  const onLongPressScrubDeltaRef = useRef(onLongPressScrubDelta);
  onLongPressScrubDeltaRef.current = onLongPressScrubDelta;
  const onLongPressScrubEndRef = useRef(onLongPressScrubEnd);
  onLongPressScrubEndRef.current = onLongPressScrubEnd;
  const onUserInteractRef = useRef(onUserInteract);
  onUserInteractRef.current = onUserInteract;

  const pendingCommitTabRef = useRef<RootTabKey | null>(null);
  const pendingCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastScrubEndAtRef = useRef(0);
  const lastTickHapticAtRef = useRef(0);
  const lastWallHapticAtRef = useRef(0);

  const trackWidthSV = useSharedValue(0);
  const slotWidthSV = useSharedValue(0);
  const barHeightSV = useSharedValue(barHeight);
  const inBarSystemExclusionSV = useSharedValue(inBarSystemExclusionDp);
  const activeIndexSV = useSharedValue(visualActiveIndex);
  const darkModeProgress = useSharedValue(isDarkDock ? 1 : 0);
  const reducedMotionSV = useSharedValue(Boolean(reducedMotion));
  const dampingCodeSV = useSharedValue(dampingLevelToCode(dampingLevel));
  const longPressEnabledSV = useSharedValue(!isPreview && Boolean(onLongPressBar));

  // Triple gesture arbitration shared values
  const badgeCaptureLockSV = useSharedValue(false);
  const isScrubbingSV = useSharedValue(false);
  const touchOriginXSV = useSharedValue(0);
  const touchOriginYSV = useSharedValue(0);
  const touchInSystemZoneSV = useSharedValue(false);

  const innerSlotWidth =
    trackWidth > trackPaddingX * 2 ? (trackWidth - trackPaddingX * 2) / TAB_ITEMS.length : 0;

  useEffect(() => {
    barHeightSV.value = barHeight;
    inBarSystemExclusionSV.value = inBarSystemExclusionDp;
  }, [barHeight, barHeightSV, inBarSystemExclusionDp, inBarSystemExclusionSV]);

  useEffect(() => {
    activeIndexSV.value = visualActiveIndex;
  }, [activeIndexSV, visualActiveIndex]);

  useEffect(() => {
    reducedMotionSV.value = Boolean(reducedMotion);
  }, [reducedMotion, reducedMotionSV]);

  useEffect(() => {
    dampingCodeSV.value = dampingLevelToCode(dampingLevel);
  }, [dampingCodeSV, dampingLevel]);

  useEffect(() => {
    longPressEnabledSV.value = !isPreview && Boolean(onLongPressBar);
  }, [isPreview, longPressEnabledSV, onLongPressBar]);

  useEffect(() => {
    darkModeProgress.value = withTiming(isDarkDock ? 1 : 0, {
      duration: reducedMotion ? 140 : 220,
    });
  }, [darkModeProgress, isDarkDock, reducedMotion]);

  const targetAccentHex = useMemo(
    () => resolveDockRibbonAccentHex(dominantHex, isDarkDock ? 'dark' : 'light'),
    [dominantHex, isDarkDock],
  );
  const hasChromaticAccent =
    targetAccentHex !== DOCK_RIBBON_DEFAULT_LIGHT_HEX &&
    targetAccentHex !== DOCK_RIBBON_DEFAULT_DARK_HEX;

  const prevAccentHexSV = useSharedValue(targetAccentHex);
  const nextAccentHexSV = useSharedValue(targetAccentHex);
  const accentColorProgress = useSharedValue(1);
  const lastAccentRef = useRef(targetAccentHex);
  const lastSpaceRef = useRef<PixorySpace>(space);

  useEffect(() => {
    const spaceChanged = lastSpaceRef.current !== space;
    const prevSpace = lastSpaceRef.current;
    lastSpaceRef.current = space;

    if (spaceChanged) {
      const neutralStart =
        prevSpace === 'personal' ? DOCK_RIBBON_DEFAULT_DARK_HEX : DOCK_RIBBON_DEFAULT_LIGHT_HEX;
      prevAccentHexSV.value = neutralStart;
      nextAccentHexSV.value = targetAccentHex;
      accentColorProgress.value = 0;
      accentColorProgress.value = withTiming(1, { duration: reducedMotion ? 140 : 220 });
      lastAccentRef.current = targetAccentHex;
      return;
    }

    if (targetAccentHex !== lastAccentRef.current) {
      prevAccentHexSV.value = lastAccentRef.current;
      nextAccentHexSV.value = targetAccentHex;
      accentColorProgress.value = 0;
      accentColorProgress.value = withTiming(1, { duration: reducedMotion ? 140 : 240 });
      lastAccentRef.current = targetAccentHex;
    }
  }, [accentColorProgress, nextAccentHexSV, prevAccentHexSV, reducedMotion, space, targetAccentHex]);

  const clearPendingCommit = useCallback(() => {
    pendingCommitTabRef.current = null;
    if (pendingCommitTimerRef.current !== null) {
      clearTimeout(pendingCommitTimerRef.current);
      pendingCommitTimerRef.current = null;
    }
  }, []);

  const registerPendingCommit = useCallback(
    (targetTab: RootTabKey) => {
      if (targetTab === activeTabRef.current) {
        clearPendingCommit();
        return;
      }
      if (pendingCommitTimerRef.current !== null) {
        clearTimeout(pendingCommitTimerRef.current);
      }
      pendingCommitTabRef.current = targetTab;
      pendingCommitTimerRef.current = setTimeout(() => {
        pendingCommitTimerRef.current = null;
        if (pendingCommitTabRef.current === targetTab) {
          pendingCommitTabRef.current = null;
          if (activeTabRef.current !== visualActiveTabRef.current) {
            const revertIdx = Math.max(
              0,
              TAB_ITEMS.findIndex((item) => item.key === activeTabRef.current),
            );
            const prevIdx = visualActiveIndexRef.current;
            setOptimisticTab(activeTabRef.current);
            onOptimisticSelectRef.current?.(revertIdx, prevIdx, 0);
          }
        }
      }, 350);
    },
    [clearPendingCommit],
  );

  useEffect(() => clearPendingCommit, [clearPendingCommit]);

  // Reconcile external route changes (StrictPager swipe, hardware back) without clobbering rapid taps
  useEffect(() => {
    if (pendingCommitTabRef.current !== null) {
      if (activeTab === pendingCommitTabRef.current) {
        clearPendingCommit();
      }
      return;
    }
    if (activeTab !== visualActiveTabRef.current) {
      const nextIdx = Math.max(0, TAB_ITEMS.findIndex((item) => item.key === activeTab));
      const prevIdx = visualActiveIndexRef.current;
      setOptimisticTab(activeTab);
      onOptimisticSelectRef.current?.(nextIdx, prevIdx, 0);
    }
  }, [activeTab, clearPendingCommit]);

  const triggerSelectionHaptic = useCallback(() => {
    void Haptics.selectionAsync().catch(() => {});
  }, []);

  const triggerThrottledTickHaptic = useCallback(() => {
    const now = Date.now();
    if (now - lastTickHapticAtRef.current < 35) return;
    lastTickHapticAtRef.current = now;
    void Haptics.selectionAsync().catch(() => {});
  }, []);

  const triggerLightImpactHaptic = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  }, []);

  const triggerWallImpactHaptic = useCallback((impactSpeedSlotsPerSec: number) => {
    const now = Date.now();
    if (now - lastWallHapticAtRef.current < 45) return;
    lastWallHapticAtRef.current = now;
    if (impactSpeedSlotsPerSec >= 12) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    } else if (impactSpeedSlotsPerSec >= 5.5) {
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

  const markDragEndSuppress = useCallback(() => {
    lastScrubEndAtRef.current = Date.now();
  }, []);

  const commitIndex = useCallback(
    (index: number, eccentricity: number = 0, skipOptimisticImpulse: boolean = false) => {
      const clamped = Math.max(0, Math.min(TAB_ITEMS.length - 1, index));
      const target = TAB_ITEMS[clamped];
      if (!target) return;
      const prevIdx = visualActiveIndexRef.current;
      registerPendingCommit(target.key);
      setOptimisticTab(target.key);
      if (!skipOptimisticImpulse) {
        onOptimisticSelectRef.current?.(clamped, prevIdx, eccentricity);
      }
      onSelectTabRef.current(target.key);
    },
    [registerPendingCommit],
  );

  const handlePressTab = useCallback(
    (tab: RootTabKey, eccentricity: number = 0) => {
      if (Date.now() - lastScrubEndAtRef.current < SCRUB_PRESS_SUPPRESS_MS) {
        return;
      }
      onUserInteractRef.current?.();
      triggerSelectionHaptic();
      const nextIdx = TAB_ITEMS.findIndex((item) => item.key === tab);
      if (nextIdx < 0) return;
      const prevIdx = visualActiveIndexRef.current;
      if (tab === visualActiveTabRef.current) {
        onOptimisticSelectRef.current?.(nextIdx, prevIdx, eccentricity);
        onSelectTabRef.current(tab);
        return;
      }
      registerPendingCommit(tab);
      setOptimisticTab(tab);
      onOptimisticSelectRef.current?.(nextIdx, prevIdx, eccentricity);
      onSelectTabRef.current(tab);
    },
    [registerPendingCommit, triggerSelectionHaptic],
  );

  const handleTrackLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const nextWidth = Math.round(event.nativeEvent.layout.width);
      if (nextWidth > 0 && Math.abs(nextWidth - trackWidth) > 1) {
        trackWidthSV.value = nextWidth;
        slotWidthSV.value =
          nextWidth > trackPaddingX * 2 ? (nextWidth - trackPaddingX * 2) / TAB_ITEMS.length : 0;
        setTrackWidth(nextWidth);
      }
    },
    [slotWidthSV, trackPaddingX, trackWidth, trackWidthSV],
  );

  /**
   * Builds a horizontal scrub Gesture.Pan guarded by the Triple Gesture Arbitration Protocol:
   * 1) Immediately yields when IM DraggableBadge holds `badgeCaptureLockSV`
   * 2) Fails touches starting inside the bottom 12dp system gesture exclusion zone
   * 3) Activates strictly when |dx| > 10dp AND |dx| > |dy| * 1.3
   */
  const createArbitratedPanGesture = useCallback(
    (callbacks: TabBarPanCallbacks) => {
      const padX = trackPaddingX;
      const count = TAB_ITEMS.length;
      const onStartWorklet = callbacks.onScrubStart;
      const onUpdateWorklet = callbacks.onScrubUpdate;
      const onEndWorklet = callbacks.onScrubEnd;
      const onCancelWorklet = callbacks.onScrubCancel;

      const panGesture = Gesture.Pan()
        .manualActivation(true)
        .onTouchesDown((event, stateManager) => {
          if (badgeCaptureLockSV.value) {
            stateManager.fail();
            return;
          }
          const touch = event.allTouches[0];
          if (!touch) return;
          touchOriginXSV.value = touch.x;
          touchOriginYSV.value = touch.y;
          // Stable local-coordinate bottom 12dp exclusion (immune to Android status-bar / cutout windowHeight drift)
          const distFromBarBottom = barHeightSV.value - touch.y;
          if (
            inBarSystemExclusionSV.value > 0 &&
            distFromBarBottom >= 0 &&
            distFromBarBottom <= inBarSystemExclusionSV.value
          ) {
            touchInSystemZoneSV.value = true;
            stateManager.fail();
            return;
          }
          touchInSystemZoneSV.value = false;
        })
        .onTouchesMove((event, stateManager) => {
          if (badgeCaptureLockSV.value || touchInSystemZoneSV.value) {
            stateManager.fail();
            return;
          }
          const touch = event.allTouches[0];
          if (!touch) return;
          const dx = Math.abs(touch.x - touchOriginXSV.value);
          const dy = Math.abs(touch.y - touchOriginYSV.value);
          if (dx > HORIZONTAL_PAN_MIN_DX_DP && dx > dy * HORIZONTAL_PAN_SLOPE_RATIO) {
            stateManager.activate();
          } else if (dy > HORIZONTAL_PAN_MIN_DX_DP && dy >= dx) {
            stateManager.fail();
          }
        })
        .onStart((event) => {
          if (badgeCaptureLockSV.value) return;
          const slotW = slotWidthSV.value;
          if (slotW <= 0) return;
          isScrubbingSV.value = true;
          runOnJS(notifyUserInteract)();
          const idx = Math.max(0, Math.min(count - 1, Math.floor((event.x - padX) / slotW)));
          if (onStartWorklet) onStartWorklet(event.x, idx);
        })
        .onUpdate((event) => {
          if (badgeCaptureLockSV.value || !isScrubbingSV.value) return;
          const slotW = slotWidthSV.value;
          if (slotW <= 0) return;
          const idx = Math.max(0, Math.min(count - 1, Math.floor((event.x - padX) / slotW)));
          if (onUpdateWorklet) onUpdateWorklet(event.x, idx, event.velocityX);
        })
        .onEnd((event) => {
          if (!isScrubbingSV.value) return;
          isScrubbingSV.value = false;
          runOnJS(markDragEndSuppress)();
          const slotW = slotWidthSV.value;
          if (slotW <= 0) return;
          const idx = Math.max(0, Math.min(count - 1, Math.floor((event.x - padX) / slotW)));
          if (onEndWorklet) onEndWorklet(event.x, idx, event.velocityX);
        })
        .onFinalize(() => {
          if (isScrubbingSV.value) {
            isScrubbingSV.value = false;
            runOnJS(markDragEndSuppress)();
            if (onCancelWorklet) onCancelWorklet();
          }
        });

      const longPressScrubGesture = Gesture.Pan()
        .activateAfterLongPress(LONG_PRESS_SWITCHER_DURATION_MS)
        .onTouchesDown((event, stateManager) => {
          if (badgeCaptureLockSV.value || !longPressEnabledSV.value) {
            stateManager.fail();
            return;
          }
          const touch = event.allTouches[0];
          if (!touch) return;
          const distFromBarBottom = barHeightSV.value - touch.y;
          if (
            inBarSystemExclusionSV.value > 0 &&
            distFromBarBottom >= 0 &&
            distFromBarBottom <= inBarSystemExclusionSV.value
          ) {
            stateManager.fail();
          }
        })
        .onStart(() => {
          runOnJS(markDragEndSuppress)();
          runOnJS(invokeLongPressBar)();
        })
        .onUpdate((event) => {
          runOnJS(invokeLongPressScrubDelta)(event.translationX);
        })
        .onFinalize((_event, success) => {
          if (success) {
            runOnJS(markDragEndSuppress)();
            runOnJS(invokeLongPressScrubEnd)();
          }
        });

      return Gesture.Race(panGesture, longPressScrubGesture);
    },
    [
      badgeCaptureLockSV,
      barHeightSV,
      inBarSystemExclusionSV,
      invokeLongPressBar,
      invokeLongPressScrubDelta,
      invokeLongPressScrubEnd,
      isScrubbingSV,
      longPressEnabledSV,
      markDragEndSuppress,
      notifyUserInteract,
      slotWidthSV,
      touchInSystemZoneSV,
      touchOriginXSV,
      touchOriginYSV,
      trackPaddingX,
    ],
  );

  return {
    reducedMotion,
    reducedMotionSV,
    dampingCodeSV,
    isDarkDock,
    trackWidth,
    innerSlotWidth,
    optimisticTab,
    visualActiveIndex,
    trackWidthSV,
    slotWidthSV,
    activeIndexSV,
    darkModeProgress,
    badgeCaptureLockSV,
    isScrubbingSV,
    targetAccentHex,
    hasChromaticAccent,
    prevAccentHexSV,
    nextAccentHexSV,
    accentColorProgress,
    handleTrackLayout,
    handlePressTab,
    commitIndex,
    markDragEndSuppress,
    triggerSelectionHaptic,
    triggerThrottledTickHaptic,
    triggerLightImpactHaptic,
    triggerWallImpactHaptic,
    createArbitratedPanGesture,
  };
}

export type TabBarBadgeLockSV = SharedValue<boolean>;
