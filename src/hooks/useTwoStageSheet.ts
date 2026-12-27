import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Gesture } from 'react-native-gesture-handler';
import {
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

const SNAP_SPRING = {
  damping: 26,
  stiffness: 320,
  mass: 0.72,
  overshootClamping: true,
} as const;

export interface UseTwoStageSheetOptions {
  visible: boolean;
  collapsedHeight: number;
  expandedHeight: number;
  enabled?: boolean;
  onClose: () => void;
}

/**
 * Reusable two-stage (half ↔ expanded) bottom sheet controller with:
 * - Handle/header pan drag to expand, collapse, or swipe-down dismiss
 * - Body scroll-to-expand coupling when collapsed with overflowing content
 *   (natural upward swipe expands the sheet first, then hands off to native scrolling)
 * - Tap-on-handle toggle & imperative `expand()` (e.g. when soft keyboard appears)
 */
export function useTwoStageSheet({
  visible,
  collapsedHeight,
  expandedHeight,
  enabled = true,
  onClose,
}: UseTwoStageSheetOptions) {
  const reducedMotion = useReducedMotion();
  const safeCollapsed = Math.max(240, Math.round(collapsedHeight));
  const safeExpanded = Math.max(safeCollapsed + 48, Math.round(expandedHeight));

  const [isExpanded, setIsExpanded] = useState(false);
  const [hasOverflow, setHasOverflow] = useState(false);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [scrollContentHeight, setScrollContentHeight] = useState(0);

  const detentHeightSV = useSharedValue(safeCollapsed);
  const dismissTranslateYSV = useSharedValue(0);
  const dragStartHeightSV = useSharedValue(safeCollapsed);
  const isExpandedSV = useSharedValue(0);
  const hasOverflowSV = useSharedValue(0);
  const isDraggingSV = useSharedValue(0);
  const collapsedHeightSV = useSharedValue(safeCollapsed);
  const expandedHeightSV = useSharedValue(safeExpanded);
  const enabledSV = useSharedValue(enabled);
  const reducedMotionSV = useSharedValue(Boolean(reducedMotion));

  collapsedHeightSV.value = safeCollapsed;
  expandedHeightSV.value = safeExpanded;
  enabledSV.value = enabled;
  reducedMotionSV.value = Boolean(reducedMotion);

  useEffect(() => {
    const overflow =
      enabled &&
      scrollContentHeight > 0 &&
      viewportHeight > 0 &&
      scrollContentHeight > viewportHeight + 20;
    setHasOverflow(overflow);
    hasOverflowSV.value = overflow ? 1 : 0;
  }, [enabled, hasOverflowSV, scrollContentHeight, viewportHeight]);

  // Reset to half-height detent every time sheet opens
  useEffect(() => {
    cancelAnimation(detentHeightSV);
    cancelAnimation(dismissTranslateYSV);
    dismissTranslateYSV.value = 0;
    if (!visible) {
      setIsExpanded(false);
      setViewportHeight(0);
      setScrollContentHeight(0);
      setHasOverflow(false);
      isExpandedSV.value = 0;
      hasOverflowSV.value = 0;
      detentHeightSV.value = enabled ? safeCollapsed : safeExpanded;
      return;
    }
    setIsExpanded(false);
    isExpandedSV.value = 0;
    detentHeightSV.value = enabled ? safeCollapsed : safeExpanded;
  }, [
    detentHeightSV,
    dismissTranslateYSV,
    enabled,
    hasOverflowSV,
    isExpandedSV,
    safeCollapsed,
    safeExpanded,
    visible,
  ]);

  const animateToHeight = useCallback(
    (target: number) => {
      cancelAnimation(detentHeightSV);
      cancelAnimation(dismissTranslateYSV);
      dismissTranslateYSV.value = reducedMotion
        ? 0
        : withSpring(0, SNAP_SPRING);
      detentHeightSV.value = reducedMotion
        ? target
        : withSpring(target, SNAP_SPRING);
    },
    [detentHeightSV, dismissTranslateYSV, reducedMotion],
  );

  const expand = useCallback(() => {
    if (!enabled) return;
    setIsExpanded(true);
    isExpandedSV.value = 1;
    animateToHeight(safeExpanded);
  }, [animateToHeight, enabled, isExpandedSV, safeExpanded]);

  const collapse = useCallback(() => {
    if (!enabled) return;
    setIsExpanded(false);
    isExpandedSV.value = 0;
    animateToHeight(safeCollapsed);
  }, [animateToHeight, enabled, isExpandedSV, safeCollapsed]);

  const toggleDetent = useCallback(() => {
    if (!enabled || (!hasOverflow && !isExpanded)) return;
    void Haptics.selectionAsync().catch(() => undefined);
    if (isExpanded) {
      collapse();
    } else {
      expand();
    }
  }, [collapse, enabled, expand, hasOverflow, isExpanded]);

  const commitExpandedJS = useCallback((nextExpanded: boolean) => {
    setIsExpanded(nextExpanded);
    void Haptics.selectionAsync().catch(() => undefined);
  }, []);

  const triggerCloseJS = useCallback(() => {
    onClose();
  }, [onClose]);

  const createPanGesture = useCallback(
    (isBodyCoupled: boolean) =>
      Gesture.Pan()
        .enabled(isBodyCoupled ? enabled && !isExpanded && hasOverflow : true)
        .activeOffsetY(isBodyCoupled ? [-10, 10] : [-6, 6])
        .failOffsetX([-20, 20])
        .onStart(() => {
          'worklet';
          cancelAnimation(detentHeightSV);
          cancelAnimation(dismissTranslateYSV);
          isDraggingSV.value = 1;
          dragStartHeightSV.value = detentHeightSV.value;
        })
        .onUpdate((e) => {
          'worklet';
          const colH = collapsedHeightSV.value;
          const expH = expandedHeightSV.value;
          const allowExpand = enabledSV.value && (hasOverflowSV.value === 1 || isExpandedSV.value === 1);
          const rawNext = dragStartHeightSV.value - e.translationY;

          if (!allowExpand) {
            // Single-stage compact sheet: allow downward dismiss drag only
            dismissTranslateYSV.value = Math.max(0, e.translationY);
            return;
          }

          if (rawNext >= colH) {
            dismissTranslateYSV.value = 0;
            if (rawNext <= expH) {
              detentHeightSV.value = rawNext;
            } else {
              // Subtle rubber-band past expanded ceiling
              detentHeightSV.value = expH + (rawNext - expH) * 0.18;
            }
          } else {
            detentHeightSV.value = colH;
            dismissTranslateYSV.value = Math.max(0, colH - rawNext);
          }
        })
        .onEnd((e) => {
          'worklet';
          const colH = collapsedHeightSV.value;
          const expH = expandedHeightSV.value;
          const allowExpand = enabledSV.value && (hasOverflowSV.value === 1 || isExpandedSV.value === 1);
          const rm = reducedMotionSV.value;

          // Dismiss check when dragged down past collapsed threshold
          if (
            dismissTranslateYSV.value > 84 ||
            (dismissTranslateYSV.value > 24 && e.velocityY > 680)
          ) {
            if (rm) {
              dismissTranslateYSV.value = colH;
              runOnJS(triggerCloseJS)();
            } else {
              dismissTranslateYSV.value = withTiming(colH, { duration: 150 }, (finished) => {
                if (finished) {
                  runOnJS(triggerCloseJS)();
                }
              });
            }
            return;
          }

          dismissTranslateYSV.value = rm ? 0 : withSpring(0, SNAP_SPRING);

          if (!allowExpand) {
            return;
          }

          const midH = (colH + expH) * 0.5;
          const shouldExpand =
            e.velocityY < -480 ||
            (e.velocityY <= 480 && detentHeightSV.value >= midH);

          const targetH = shouldExpand ? expH : colH;
          detentHeightSV.value = rm ? targetH : withSpring(targetH, SNAP_SPRING);
          const nextFlag = shouldExpand ? 1 : 0;
          if (isExpandedSV.value !== nextFlag) {
            isExpandedSV.value = nextFlag;
            runOnJS(commitExpandedJS)(shouldExpand);
          }
        })
        .onFinalize(() => {
          'worklet';
          isDraggingSV.value = 0;
        }),
    [
      collapsedHeightSV,
      commitExpandedJS,
      detentHeightSV,
      dismissTranslateYSV,
      dragStartHeightSV,
      enabled,
      enabledSV,
      expandedHeightSV,
      hasOverflow,
      hasOverflowSV,
      isDraggingSV,
      isExpanded,
      isExpandedSV,
      reducedMotionSV,
      triggerCloseJS,
    ],
  );

  const headerPanGesture = useMemo(() => createPanGesture(false), [createPanGesture]);
  const bodyPanGesture = useMemo(() => createPanGesture(true), [createPanGesture]);

  const sheetAnimatedStyle = useAnimatedStyle(() => ({
    maxHeight: detentHeightSV.value,
    transform: [{ translateY: dismissTranslateYSV.value }],
  }));

  const onScrollViewportLayout = useCallback(
    (height: number) => {
      // Only sample collapsed resting viewport height so upward mid-drag resizing never flips `hasOverflow`
      if (
        !isExpanded &&
        height > 0 &&
        isDraggingSV.value === 0 &&
        Math.abs(detentHeightSV.value - collapsedHeightSV.value) < 6
      ) {
        setViewportHeight((prev) => (Math.abs(prev - height) < 2 ? prev : height));
      }
    },
    [collapsedHeightSV, detentHeightSV, isDraggingSV, isExpanded],
  );

  const onScrollContentSizeChange = useCallback((_w: number, h: number) => {
    if (h > 0) {
      setScrollContentHeight((prev) => (Math.abs(prev - h) < 2 ? prev : h));
    }
  }, []);

  return {
    isExpanded,
    hasOverflow,
    showPeekFade: enabled && hasOverflow && !isExpanded,
    scrollEnabled: !enabled || isExpanded || !hasOverflow,
    headerPanGesture,
    bodyPanGesture,
    sheetAnimatedStyle,
    toggleDetent,
    expand,
    collapse,
    onScrollViewportLayout,
    onScrollContentSizeChange,
  };
}
