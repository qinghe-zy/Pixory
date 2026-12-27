import {
  forwardRef,
  memo,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector, type PanGesture } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated';

import {
  canPagerClaimHorizontalDrag,
  computeViewerSlotOffsetX,
  resolveViewerPagerStride,
  resolveViewerVirtualSlotIndices,
  VIEWER_PAGE_GAP,
} from '../../utils/imageViewerMath';

const PAGER_SPRING = {
  damping: 26,
  stiffness: 300,
  mass: 0.78,
} as const;

export interface ViewerHorizontalPagerHandle {
  scrollToIndex: (index: number, animated: boolean) => void;
}

export interface ViewerHorizontalPagerProps {
  orderedIds: ReadonlyArray<number>;
  activeIndex: number;
  pageWidth: number;
  pageHeight: number;
  isRtl: boolean;
  enabled: boolean;
  /** When true, mounts only the active slot so Frame 0 decode bandwidth is dedicated to the tapped photo. */
  deferNeighbors?: boolean;
  isPinchingShared: SharedValue<boolean>;
  isLoupeActiveShared: SharedValue<boolean>;
  atLeftBoundary: SharedValue<boolean>;
  atRightBoundary: SharedValue<boolean>;
  onActiveIndexChange: (nextIndex: number, direction: -1 | 1, velocity: number) => void;
  renderPage: (id: number, index: number, isActive: boolean, pagerGesture: PanGesture) => ReactNode;
}

const VirtualPagerSlot = memo(function VirtualPagerSlot({
  slotIndex,
  pageWidth,
  pageHeight,
  stride,
  isRtl,
  scrollProgressSV,
  children,
}: {
  slotIndex: number;
  pageWidth: number;
  pageHeight: number;
  stride: number;
  isRtl: boolean;
  scrollProgressSV: SharedValue<number>;
  children: ReactNode;
}) {
  const slotStyle = useAnimatedStyle(() => {
    const tx = computeViewerSlotOffsetX(slotIndex, scrollProgressSV.value, stride, isRtl);
    return {
      transform: [{ translateX: tx }],
    };
  }, [isRtl, scrollProgressSV, slotIndex, stride]);

  return (
    <Animated.View
      collapsable={false}
      style={[
        styles.slotContainer,
        {
          width: pageWidth,
          height: pageHeight,
        },
        slotStyle,
      ]}
    >
      {children}
    </Animated.View>
  );
});

/**
 * 3-Slot Virtual Horizontal Pager for ImageViewerScreen:
 * - Single integer stride (`Math.round(pageWidth) + 16dp` pure black gutter), zero float drift at index 30/999.
 * - Frame 0 locks directly onto `activeIndex` with zero `FlatList initialScrollIndex` jump or flash.
 * - Strict `overflow: 'hidden'` per slot prevents neighbor bleed during drag or zoom.
 * - Directional boundary handoff (`atLeftBoundary` / `atRightBoundary`) cooperates cleanly with zoomed panning
 *   and yields vertical drags immediately to `ViewerDismissGestureLayer`.
 */
export const ViewerHorizontalPager = memo(
  forwardRef<ViewerHorizontalPagerHandle, ViewerHorizontalPagerProps>(function ViewerHorizontalPager(
    {
      orderedIds,
      activeIndex,
      pageWidth: rawPageWidth,
      pageHeight: rawPageHeight,
      isRtl,
      enabled,
      deferNeighbors = false,
      isPinchingShared,
      isLoupeActiveShared,
      atLeftBoundary,
      atRightBoundary,
      onActiveIndexChange,
      renderPage,
    },
    ref,
  ) {
    const reducedMotion = useReducedMotion();
    const { pageWidth, stride } = useMemo(
      () => resolveViewerPagerStride(rawPageWidth, VIEWER_PAGE_GAP),
      [rawPageWidth],
    );
    const pageHeight = Math.max(1, Math.round(rawPageHeight));
    const totalCount = orderedIds.length;
    const clampedActive =
      totalCount > 0 ? Math.max(0, Math.min(totalCount - 1, activeIndex)) : 0;

    const scrollProgressSV = useSharedValue(clampedActive);
    const dragStartProgressSV = useSharedValue(clampedActive);
    const touchStartXSV = useSharedValue(0);
    const touchStartYSV = useSharedValue(0);
    const isDraggingSV = useSharedValue(false);
    const totalCountSV = useSharedValue(totalCount);
    const isRtlSV = useSharedValue(isRtl);
    const enabledSV = useSharedValue(enabled);

    totalCountSV.value = totalCount;
    isRtlSV.value = isRtl;
    enabledSV.value = enabled;

    const activeIndexRef = useRef(clampedActive);
    activeIndexRef.current = clampedActive;
    const onActiveIndexChangeRef = useRef(onActiveIndexChange);
    onActiveIndexChangeRef.current = onActiveIndexChange;

    // Keep scrollProgressSV locked to external index changes (initial load, seeded merge, delete clamp, reverse).
    // Uses useLayoutEffect so scrollProgressSV updates synchronously BEFORE native frame paint,
    // eliminating any 1-frame blank flash when `orderedIds` expands from [seed] (idx 0) to full list (idx N).
    const lastExternalIndexRef = useRef(clampedActive);
    useLayoutEffect(() => {
      if (isDraggingSV.value) return;
      const prev = lastExternalIndexRef.current;
      if (clampedActive === prev) {
        return;
      }
      lastExternalIndexRef.current = clampedActive;
      cancelAnimation(scrollProgressSV);
      // Multi-page jumps (filmstrip / scrubber / reverse / delete / seed merge) snap synchronously
      scrollProgressSV.value = clampedActive;
    }, [clampedActive, isDraggingSV, scrollProgressSV]);

    useImperativeHandle(
      ref,
      () => ({
        scrollToIndex: (targetIndex: number, animated: boolean) => {
          const count = orderedIds.length;
          if (count === 0) return;
          const clamped = Math.max(0, Math.min(count - 1, Math.round(targetIndex)));
          const dist = Math.abs(clamped - scrollProgressSV.value);
          lastExternalIndexRef.current = clamped;
          cancelAnimation(scrollProgressSV);
          // Only animate adjacent +-1 page turns (edge tap / volume key); multi-page jumps snap directly
          if (animated && !reducedMotion && dist <= 1.05 && dist > 0.01) {
            scrollProgressSV.value = withSpring(clamped, PAGER_SPRING);
          } else {
            scrollProgressSV.value = clamped;
          }
        },
      }),
      [orderedIds.length, reducedMotion, scrollProgressSV],
    );

    const commitIndexJS = useCallback((nextIndex: number, direction: -1 | 1, velocity: number) => {
      lastExternalIndexRef.current = nextIndex;
      onActiveIndexChangeRef.current(nextIndex, direction, velocity);
    }, []);

    const pagerPanGesture = useMemo(
      () =>
        Gesture.Pan()
          .maxPointers(1)
          .manualActivation(true)
          .onTouchesDown((e, state) => {
            'worklet';
            if (
              !enabledSV.value ||
              totalCountSV.value <= 1 ||
              e.numberOfTouches !== 1 ||
              isPinchingShared.value ||
              isLoupeActiveShared.value
            ) {
              state.fail();
              return;
            }
            const t = e.allTouches[0];
            if (!t) {
              state.fail();
              return;
            }
            touchStartXSV.value = t.x;
            touchStartYSV.value = t.y;
          })
          .onTouchesMove((e, state) => {
            'worklet';
            if (isDraggingSV.value) {
              if (e.numberOfTouches !== 1 || isPinchingShared.value || isLoupeActiveShared.value) {
                state.end();
              }
              return;
            }
            if (
              !enabledSV.value ||
              totalCountSV.value <= 1 ||
              e.numberOfTouches !== 1 ||
              isPinchingShared.value ||
              isLoupeActiveShared.value
            ) {
              state.fail();
              return;
            }
            const t = e.allTouches[0];
            if (!t) {
              state.fail();
              return;
            }
            const dx = t.x - touchStartXSV.value;
            const dy = t.y - touchStartYSV.value;
            const absDx = Math.abs(dx);
            const absDy = Math.abs(dy);

            // Yield immediately to ViewerDismissGestureLayer for vertical drags
            if (absDy > 10 && absDy >= absDx) {
              state.fail();
              return;
            }

            if (absDx > 10 && absDx > absDy * 1.15) {
              const allowed = canPagerClaimHorizontalDrag({
                dx,
                isRtl: isRtlSV.value,
                atLeftBoundary: atLeftBoundary.value,
                atRightBoundary: atRightBoundary.value,
                totalCount: totalCountSV.value,
              });
              if (allowed) {
                state.activate();
              } else {
                state.fail();
              }
            }
          })
          .onTouchesUp((_e, state) => {
            'worklet';
            if (!isDraggingSV.value) {
              state.fail();
            }
          })
          .onStart(() => {
            'worklet';
            isDraggingSV.value = true;
            cancelAnimation(scrollProgressSV);
            dragStartProgressSV.value = scrollProgressSV.value;
          })
          .onUpdate((ev) => {
            'worklet';
            const maxIdx = Math.max(0, totalCountSV.value - 1);
            const sign = isRtlSV.value ? -1 : 1;
            const rawNext = dragStartProgressSV.value - (ev.translationX * sign) / Math.max(1, stride);
            const startPage = Math.round(dragStartProgressSV.value);
            const minBound = Math.max(-0.22, startPage - 1);
            const maxBound = Math.min(maxIdx + 0.22, startPage + 1);
            let clamped = Math.max(minBound, Math.min(maxBound, rawNext));
            if (clamped < 0) {
              clamped = clamped * 0.28;
            } else if (clamped > maxIdx) {
              clamped = maxIdx + (clamped - maxIdx) * 0.28;
            }
            scrollProgressSV.value = clamped;
          })
          .onEnd((ev) => {
            'worklet';
            isDraggingSV.value = false;
            const maxIdx = Math.max(0, totalCountSV.value - 1);
            const startPage = Math.max(0, Math.min(maxIdx, Math.round(dragStartProgressSV.value)));
            const delta = scrollProgressSV.value - startPage;
            const sign = isRtlSV.value ? -1 : 1;
            const effectiveVx = ev.velocityX * sign;

            // Prioritize explicit flick velocity over drag distance so changing mind mid-swipe settles naturally
            let target = startPage;
            if (effectiveVx < -420) {
              target = Math.min(maxIdx, startPage + 1);
            } else if (effectiveVx > 420) {
              target = Math.max(0, startPage - 1);
            } else if (delta > 0.22) {
              target = Math.min(maxIdx, startPage + 1);
            } else if (delta < -0.22) {
              target = Math.max(0, startPage - 1);
            }

            if (target !== startPage) {
              const dir: -1 | 1 = target > startPage ? 1 : -1;
              runOnJS(commitIndexJS)(target, dir, Math.abs(ev.velocityX));
            }
            if (reducedMotion) {
              scrollProgressSV.value = target;
            } else {
              scrollProgressSV.value = withSpring(target, PAGER_SPRING);
            }
          })
          .onFinalize(() => {
            'worklet';
            isDraggingSV.value = false;
          }),
      [
        atLeftBoundary,
        atRightBoundary,
        commitIndexJS,
        dragStartProgressSV,
        enabledSV,
        isDraggingSV,
        isLoupeActiveShared,
        isPinchingShared,
        isRtlSV,
        reducedMotion,
        scrollProgressSV,
        stride,
        totalCountSV,
        touchStartXSV,
        touchStartYSV,
      ],
    );

    const visibleSlotIndices = useMemo(() => {
      if (deferNeighbors) {
        return totalCount > 0 ? [clampedActive] : [];
      }
      return resolveViewerVirtualSlotIndices(clampedActive, totalCount);
    }, [clampedActive, deferNeighbors, totalCount]);

    return (
      <GestureDetector gesture={pagerPanGesture}>
        <View
          collapsable={false}
          style={[styles.pagerStage, { width: pageWidth, height: pageHeight }]}
        >
          {visibleSlotIndices.map((slotIdx) => {
            const id = orderedIds[slotIdx];
            if (id === undefined) return null;
            return (
              <VirtualPagerSlot
                isRtl={isRtl}
                key={String(id)}
                pageHeight={pageHeight}
                pageWidth={pageWidth}
                scrollProgressSV={scrollProgressSV}
                slotIndex={slotIdx}
                stride={stride}
              >
                {renderPage(id, slotIdx, slotIdx === clampedActive, pagerPanGesture)}
              </VirtualPagerSlot>
            );
          })}
        </View>
      </GestureDetector>
    );
  }),
);

const styles = StyleSheet.create({
  pagerStage: {
    backgroundColor: 'transparent',
    overflow: 'hidden',
    position: 'relative',
  },
  slotContainer: {
    left: 0,
    overflow: 'hidden',
    position: 'absolute',
    top: 0,
  },
});
