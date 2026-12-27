import React, { memo, useCallback, useEffect, useMemo, useRef } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated';

export const ROOT_PAGER_SPRING = {
  damping: 28,
  stiffness: 320,
  mass: 0.72,
  restDisplacementThreshold: 0.2,
  restSpeedThreshold: 1,
} as const;

export interface StrictPagerProps {
  children: React.ReactNode[];
  activeIndex: number;
  onChange: (index: number) => void;
  scrollOffset?: SharedValue<number>;
  targetIndexSV?: SharedValue<number>;
  pageWidth?: number;
  enabled?: boolean;
}

export const StrictPager = memo(function StrictPager({
  children,
  activeIndex,
  onChange,
  scrollOffset: externalScrollOffset,
  targetIndexSV: externalTargetIndexSV,
  pageWidth: externalPageWidth,
  enabled = true,
}: StrictPagerProps) {
  const { width: windowWidth } = useWindowDimensions();
  const pageWidth = Math.max(1, Math.round(externalPageWidth ?? windowWidth));

  const localScrollOffset = useSharedValue(-activeIndex * pageWidth);
  const translateX = externalScrollOffset ?? localScrollOffset;
  const localTargetIndexSV = useSharedValue(activeIndex);
  const targetIndexSV = externalTargetIndexSV ?? localTargetIndexSV;
  const contextStartX = useSharedValue(0);
  const isDraggingSV = useSharedValue(false);
  const pageWidthSV = useSharedValue(pageWidth);
  const maxIndex = Math.max(0, children.length - 1);
  const maxIndexSV = useSharedValue(maxIndex);

  pageWidthSV.value = pageWidth;
  maxIndexSV.value = maxIndex;

  const activeIndexRef = useRef(activeIndex);
  activeIndexRef.current = activeIndex;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const prevPageWidthRef = useRef(pageWidth);

  // Synchronize offset immediately when screen width changes (foldable / split-screen)
  useEffect(() => {
    if (prevPageWidthRef.current !== pageWidth) {
      prevPageWidthRef.current = pageWidth;
      targetIndexSV.value = activeIndex;
      translateX.value = -activeIndex * pageWidth;
    }
  }, [activeIndex, pageWidth, targetIndexSV, translateX]);

  // React to external activeIndex changes only when not already animated toward the same target
  useEffect(() => {
    if (isDraggingSV.value) {
      return;
    }
    if (targetIndexSV.value === activeIndex) {
      return;
    }
    targetIndexSV.value = activeIndex;
    translateX.value = withSpring(-activeIndex * pageWidth, ROOT_PAGER_SPRING);
  }, [activeIndex, isDraggingSV, pageWidth, targetIndexSV, translateX]);

  const commitSwipedIndex = useCallback((index: number) => {
    if (index !== activeIndexRef.current) {
      onChangeRef.current(index);
    }
  }, []);

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(enabled)
        // STRICT DIRECTIONAL LOCK:
        // Must move 25px horizontally to activate.
        // If it moves 10px vertically before reaching 25px horizontally, the gesture fails, handing control back to scroll view.
        .activeOffsetX([-25, 25])
        .failOffsetY([-10, 10])
        .onStart(() => {
          'worklet';
          isDraggingSV.value = true;
          contextStartX.value = translateX.value;
        })
        .onUpdate((event) => {
          'worklet';
          const width = pageWidthSV.value;
          const maxIdx = maxIndexSV.value;
          let newX = contextStartX.value + event.translationX;
          // Soft limits on edges (rubber band effect)
          if (newX > 0) {
            newX = newX * 0.3;
          } else if (newX < -maxIdx * width) {
            const overscroll = newX + maxIdx * width;
            newX = -maxIdx * width + overscroll * 0.3;
          }
          translateX.value = newX;
        })
        .onEnd((event) => {
          'worklet';
          isDraggingSV.value = false;
          const width = pageWidthSV.value;
          const maxIdx = maxIndexSV.value;
          const velocityX = event.velocityX;
          const currentX = translateX.value;

          // Determine target snap point based on current position and velocity
          let targetIndex = Math.round(-currentX / width);

          // If swiping fast enough, snap to next/prev
          if (Math.abs(velocityX) > 500) {
            if (velocityX < 0 && targetIndex < maxIdx) {
              targetIndex = Math.floor(-currentX / width) + 1;
            } else if (velocityX > 0 && targetIndex > 0) {
              targetIndex = Math.ceil(-currentX / width) - 1;
            }
          }

          targetIndex = Math.max(0, Math.min(targetIndex, maxIdx));
          targetIndexSV.value = targetIndex;

          const targetX = -targetIndex * width;
          translateX.value = withSpring(targetX, ROOT_PAGER_SPRING);

          runOnJS(commitSwipedIndex)(targetIndex);
        })
        .onFinalize((_event, success) => {
          'worklet';
          isDraggingSV.value = false;
          if (!success) {
            const snapX = -targetIndexSV.value * pageWidthSV.value;
            if (Math.abs(translateX.value - snapX) > 1) {
              translateX.value = withSpring(snapX, ROOT_PAGER_SPRING);
            }
          }
        }),
    [
      commitSwipedIndex,
      contextStartX,
      enabled,
      isDraggingSV,
      maxIndexSV,
      pageWidthSV,
      targetIndexSV,
      translateX,
    ],
  );

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  return (
    <GestureDetector gesture={panGesture}>
      <View style={[styles.wrapper, { width: pageWidth }]}>
        <Animated.View style={[styles.container, animatedStyle, { width: pageWidth * children.length }]}>
          {children.map((child, index) => (
            <View key={index} style={[styles.page, { width: pageWidth }]}>
              {child}
            </View>
          ))}
        </Animated.View>
      </View>
    </GestureDetector>
  );
});

const styles = StyleSheet.create({
  wrapper: {
    flex: 1,
    overflow: 'hidden',
  },
  container: {
    flex: 1,
    flexDirection: 'row',
  },
  page: {
    height: '100%',
  },
});
