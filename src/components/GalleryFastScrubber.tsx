import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import { Animated, Platform, StyleSheet, Text, View } from 'react-native';

import { colors, radius, shadows, spacing, typography } from '../design/tokens';
import { LiquidGlassBezel } from './LiquidGlassBezel';

export interface GalleryFastScrubberHandle {
  syncScrollOffset: (offset: number, contentHeight: number, viewportHeight: number) => void;
  isPointInThumbHitArea: (absoluteX: number, absoluteY: number) => boolean;
  beginExternalDrag: (pageY: number) => void;
  moveExternalDrag: (pageY: number) => void;
  endExternalDrag: () => void;
}

export interface GalleryFastScrubberProps {
  visibleCount: number;
  scrollOffsetRef: { current: number };
  contentHeight: number;
  viewportHeight: number;
  isScrolling: boolean;
  onScrubToOffset: (offset: number) => void;
  onScrubbingChange?: (dragging: boolean) => void;
  getLabelForRatio?: (ratio: number) => string;
  bottomInset?: number;
  topInset?: number;
  minItemsToEnable?: number;
}

const THUMB_HEIGHT = 42;
const HAPTIC_DETENT_STEP = 0.05;
const AUTO_HIDE_DELAY_MS = 1400;
const THUMB_HIT_EXPAND_X_PX = 44;
const THUMB_HIT_EXPAND_Y_PX = 28;

/**
 * Floating editorial right-edge fast scrubber.
 * - Activates only when list has >= 30 items and exceeds 1.4x viewport height.
 * - Never activates or teleports on tap; requires intentional vertical drag starting on the thumb handle.
 * - Uses Animated.Value for 60fps thumb tracking with zero React re-renders during scroll.
 */
export const GalleryFastScrubber = memo(
  forwardRef<GalleryFastScrubberHandle, GalleryFastScrubberProps>(function GalleryFastScrubber(
    {
      visibleCount,
      scrollOffsetRef,
      contentHeight,
      viewportHeight,
      isScrolling,
      onScrubToOffset,
      onScrubbingChange,
      getLabelForRatio,
      bottomInset = 24,
      topInset = 12,
      minItemsToEnable = 30,
    },
    ref,
  ) {
    const [isDragging, setIsDragging] = useState(false);
    const [bubbleLabel, setBubbleLabel] = useState<string>('');
    const opacity = useRef(new Animated.Value(0)).current;
    const thumbRatio = useRef(new Animated.Value(0)).current;
    const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const trackTopRef = useRef(0);
    const trackRightRef = useRef(0);
    const isTrackMeasuredRef = useRef(false);
    const lastHapticBucketRef = useRef(-1);
    const isVisibleRef = useRef(false);
    const isDraggingRef = useRef(false);
    const currentRatioRef = useRef(0);
    const dragStartRatioRef = useRef(0);
    const dragAnchorPageYRef = useRef(0);

    const trackHeight = Math.max(80, viewportHeight - topInset - bottomInset);
    const maxTravel = Math.max(1, trackHeight - THUMB_HEIGHT);
    const maxTravelRef = useRef(maxTravel);
    maxTravelRef.current = maxTravel;

    const canShow =
      visibleCount >= minItemsToEnable &&
      viewportHeight > 180 &&
      contentHeight > viewportHeight * 1.4;

    const canShowRef = useRef(canShow);
    canShowRef.current = canShow;

    const updateRatioAnim = useCallback(
      (offset: number, totalContentHeight: number, totalViewportHeight: number) => {
        const maxScroll = Math.max(1, totalContentHeight - totalViewportHeight);
        const clamped = Math.max(0, Math.min(1, offset / maxScroll));
        currentRatioRef.current = clamped;
        thumbRatio.setValue(clamped);
      },
      [thumbRatio],
    );

    const scheduleHide = useCallback(() => {
      if (hideTimerRef.current) {
        clearTimeout(hideTimerRef.current);
      }
      hideTimerRef.current = setTimeout(() => {
        Animated.timing(opacity, {
          toValue: 0,
          duration: 240,
          useNativeDriver: true,
        }).start(({ finished }) => {
          if (finished && !isDraggingRef.current) {
            isVisibleRef.current = false;
          }
        });
      }, AUTO_HIDE_DELAY_MS);
    }, [opacity]);

    const applyRatio = useCallback(
      (nextRatio: number, withHaptic: boolean) => {
        const clamped = Math.max(0, Math.min(1, nextRatio));
        currentRatioRef.current = clamped;
        thumbRatio.setValue(clamped);
        const maxScroll = Math.max(0, contentHeight - viewportHeight);
        onScrubToOffset(clamped * maxScroll);
        if (getLabelForRatio) {
          setBubbleLabel(getLabelForRatio(clamped));
        } else {
          const approxIndex = Math.min(visibleCount, Math.max(1, Math.round(clamped * visibleCount) || 1));
          setBubbleLabel(`${approxIndex} / ${visibleCount}`);
        }
        if (withHaptic) {
          const bucket = Math.floor(clamped / HAPTIC_DETENT_STEP);
          if (bucket !== lastHapticBucketRef.current) {
            lastHapticBucketRef.current = bucket;
            void Haptics.selectionAsync().catch(() => {});
          }
        }
      },
      [contentHeight, getLabelForRatio, onScrubToOffset, thumbRatio, viewportHeight, visibleCount],
    );

    const trackRef = useRef<View>(null);

    const measureTrack = useCallback(() => {
      trackRef.current?.measureInWindow((x, y, width, height) => {
        if (height > 0 && width > 0) {
          trackTopRef.current = y;
          trackRightRef.current = x + width;
          isTrackMeasuredRef.current = true;
        }
      });
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        syncScrollOffset: (offset, nextContentHeight, nextViewportHeight) => {
          if (isDraggingRef.current) {
            return;
          }
          updateRatioAnim(offset, nextContentHeight, nextViewportHeight);
        },
        isPointInThumbHitArea: (absoluteX, absoluteY) => {
          if (
            (!isVisibleRef.current && !isDraggingRef.current) ||
            !canShowRef.current ||
            !isTrackMeasuredRef.current
          ) {
            return false;
          }
          const thumbTopWindow = trackTopRef.current + currentRatioRef.current * maxTravelRef.current;
          const thumbBottomWindow = thumbTopWindow + THUMB_HEIGHT;
          return (
            absoluteX >= trackRightRef.current - THUMB_HIT_EXPAND_X_PX &&
            absoluteX <= trackRightRef.current + 12 &&
            absoluteY >= thumbTopWindow - THUMB_HIT_EXPAND_Y_PX &&
            absoluteY <= thumbBottomWindow + THUMB_HIT_EXPAND_Y_PX
          );
        },
        beginExternalDrag: (pageY) => {
          if (!canShowRef.current) {
            return;
          }
          if (hideTimerRef.current) {
            clearTimeout(hideTimerRef.current);
            hideTimerRef.current = null;
          }
          dragStartRatioRef.current = currentRatioRef.current;
          dragAnchorPageYRef.current = Number.isFinite(pageY) ? pageY : trackTopRef.current;
          isDraggingRef.current = true;
          isVisibleRef.current = true;
          setIsDragging(true);
          opacity.setValue(1);
          onScrubbingChange?.(true);
          applyRatio(currentRatioRef.current, false);
        },
        moveExternalDrag: (pageY) => {
          if (!isDraggingRef.current || !Number.isFinite(pageY)) {
            return;
          }
          const deltaY = pageY - dragAnchorPageYRef.current;
          const deltaRatio = deltaY / maxTravelRef.current;
          applyRatio(dragStartRatioRef.current + deltaRatio, true);
        },
        endExternalDrag: () => {
          if (!isDraggingRef.current) {
            return;
          }
          isDraggingRef.current = false;
          setIsDragging(false);
          lastHapticBucketRef.current = -1;
          onScrubbingChange?.(false);
          scheduleHide();
        },
      }),
      [applyRatio, onScrubbingChange, opacity, scheduleHide, updateRatioAnim],
    );

    useEffect(() => {
      if (isScrolling || isDragging) {
        if (hideTimerRef.current) {
          clearTimeout(hideTimerRef.current);
          hideTimerRef.current = null;
        }
        if (canShow) {
          isVisibleRef.current = true;
          Animated.timing(opacity, {
            toValue: 1,
            duration: 140,
            useNativeDriver: true,
          }).start();
          if (!isDraggingRef.current) {
            updateRatioAnim(scrollOffsetRef.current, contentHeight, viewportHeight);
          }
        }
      } else if (isVisibleRef.current) {
        scheduleHide();
      }
    }, [
      canShow,
      contentHeight,
      isDragging,
      isScrolling,
      opacity,
      scheduleHide,
      scrollOffsetRef,
      updateRatioAnim,
      viewportHeight,
    ]);

    useEffect(() => {
      if (!canShow) {
        isVisibleRef.current = false;
        isDraggingRef.current = false;
        isTrackMeasuredRef.current = false;
        setIsDragging(false);
        onScrubbingChange?.(false);
        opacity.setValue(0);
        return;
      }
      const raf = requestAnimationFrame(measureTrack);
      return () => cancelAnimationFrame(raf);
    }, [bottomInset, canShow, measureTrack, onScrubbingChange, opacity, topInset, viewportHeight]);

    useEffect(() => {
      return () => {
        if (hideTimerRef.current) {
          clearTimeout(hideTimerRef.current);
        }
        onScrubbingChange?.(false);
      };
    }, [onScrubbingChange]);
    const thumbTranslateY = useMemo(
      () =>
        thumbRatio.interpolate({
          inputRange: [0, 1],
          outputRange: [0, maxTravel],
          extrapolate: 'clamp',
        }),
      [maxTravel, thumbRatio],
    );

    if (!canShow) {
      return null;
    }

    return (
      <Animated.View
        pointerEvents="none"
        style={[
          styles.trackContainer,
          {
            opacity,
            top: topInset,
            bottom: bottomInset,
          },
        ]}
      >
        <View
          ref={trackRef}
          collapsable={false}
          onLayout={measureTrack}
          pointerEvents="none"
          style={styles.touchRail}
        >
          <Animated.View
            pointerEvents="none"
            style={[styles.thumbWrapper, { transform: [{ translateY: thumbTranslateY }] }]}
          >
            {isDragging && bubbleLabel ? (
              <View style={styles.bubbleAnchor}>
                <View style={styles.bubbleBlur}>
                  <BlurView
                    intensity={Platform.OS === 'ios' ? 48 : 30}
                    style={StyleSheet.absoluteFill}
                    tint="light"
                  />
                  <LiquidGlassBezel active contentIntensity="light" radius={radius.md} />
                  <Text numberOfLines={1} style={styles.bubbleText}>
                    {bubbleLabel}
                  </Text>
                </View>
              </View>
            ) : null}

            <View style={[styles.thumbPill, isDragging && styles.thumbPillActive]}>
              <View style={[styles.gripBar, isDragging && styles.gripBarActive]} />
              <View style={[styles.gripBar, isDragging && styles.gripBarActive]} />
            </View>
          </Animated.View>
        </View>
      </Animated.View>
    );
  }),
);

const styles = StyleSheet.create({
  trackContainer: {
    position: 'absolute',
    right: 0,
    width: 34,
    zIndex: 30,
  },
  touchRail: {
    alignItems: 'flex-end',
    flex: 1,
    paddingRight: 4,
  },
  thumbWrapper: {
    alignItems: 'center',
    flexDirection: 'row',
    position: 'relative',
  },
  thumbPill: {
    ...shadows.sm,
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    borderColor: 'rgba(15, 17, 21, 0.12)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 3,
    height: THUMB_HEIGHT,
    justifyContent: 'center',
    width: 24,
  },
  thumbPillActive: {
    backgroundColor: colors.primary.default,
    borderColor: colors.primary.default,
    width: 28,
  },
  gripBar: {
    backgroundColor: colors.text.secondary,
    borderRadius: radius.pill,
    height: 1.5,
    width: 10,
  },
  gripBarActive: {
    backgroundColor: '#FFFFFF',
  },
  bubbleAnchor: {
    position: 'absolute',
    right: 36,
  },
  bubbleBlur: {
    ...shadows.md,
    backgroundColor: 'rgba(255, 255, 255, 0.88)',
    borderColor: colors.border.subtle,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: 160,
    overflow: 'hidden',
    paddingHorizontal: spacing[3],
    paddingVertical: 7,
  },
  bubbleText: {
    ...typography.textStyles.caption,
    color: colors.text.heading,
    fontVariant: ['tabular-nums'],
    fontWeight: '600',
  },
});
