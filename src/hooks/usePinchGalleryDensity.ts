import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Gesture } from 'react-native-gesture-handler';
import {
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import {
  stepDensityTier,
  type AssetListViewMode,
  type GalleryDensityState,
} from '../utils/galleryDensityPolicy';

const PINCH_IN_TRIGGER_SCALE = 0.85;
const PINCH_OUT_TRIGGER_SCALE = 1.18;
const PINCH_VISUAL_MIN_SCALE = 0.84;
const PINCH_VISUAL_MAX_SCALE = 1.20;

export interface UsePinchGalleryDensityOptions {
  viewMode: AssetListViewMode;
  densityState: GalleryDensityState;
  onChangeDensityState: (nextState: GalleryDensityState) => void;
  enabled?: boolean;
  onCaptureAnchor?: () => void;
}

/**
 * UI-thread continuous pinch gesture that steps density tiers inside the active layout mode
 * ("版式归按钮，密度归双指捏合") with zero JS frame traffic during drag, smooth spring scaling,
 * 220ms transition crossfade, reduced-motion respect, and single-step-per-stroke protection.
 */
export function usePinchGalleryDensity({
  viewMode,
  densityState,
  onChangeDensityState,
  enabled = true,
  onCaptureAnchor,
}: UsePinchGalleryDensityOptions) {
  const reducedMotion = useReducedMotion();
  const viewModeRef = useRef(viewMode);
  viewModeRef.current = viewMode;

  const densityRef = useRef(densityState);
  densityRef.current = densityState;

  const onChangeRef = useRef(onChangeDensityState);
  onChangeRef.current = onChangeDensityState;

  const onCaptureAnchorRef = useRef(onCaptureAnchor);
  onCaptureAnchorRef.current = onCaptureAnchor;

  const pillHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [activeTierLabel, setActiveTierLabel] = useState<string | null>(null);

  const pinchVisualScale = useSharedValue(1);
  const crossfadeOpacity = useSharedValue(1);
  const steppedInStroke = useSharedValue(false);

  useEffect(() => {
    return () => {
      if (pillHideTimerRef.current) {
        clearTimeout(pillHideTimerRef.current);
      }
    };
  }, []);

  const showTierPillTemporarily = useCallback((label: string) => {
    setActiveTierLabel(label);
    if (pillHideTimerRef.current) {
      clearTimeout(pillHideTimerRef.current);
    }
    pillHideTimerRef.current = setTimeout(() => {
      setActiveTierLabel(null);
      pillHideTimerRef.current = null;
    }, 950);
  }, []);

  const handlePinchThreshold = useCallback(
    (direction: 'in' | 'out') => {
      const { nextState, changed, label } = stepDensityTier(
        viewModeRef.current,
        densityRef.current,
        direction,
      );
      if (!changed || !label) {
        pinchVisualScale.value = reducedMotion
          ? 1
          : withSpring(1, { damping: 20, stiffness: 260 });
        void Haptics.selectionAsync().catch(() => {});
        return;
      }

      onCaptureAnchorRef.current?.();
      if (!reducedMotion) {
        crossfadeOpacity.value = withSequence(
          withTiming(0.92, { duration: 70 }),
          withTiming(1, { duration: 150 }),
        );
        // Gentle counter-scale absorption makes the column switch feel continuous
        // while keeping FlashList Masonry column-width caches cleanly isolated.
        pinchVisualScale.value = direction === 'in' ? 1.06 : 0.94;
        pinchVisualScale.value = withSpring(1, { damping: 22, stiffness: 240 });
      } else {
        crossfadeOpacity.value = 1;
        pinchVisualScale.value = 1;
      }
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      showTierPillTemporarily(label);
      onChangeRef.current(nextState);
    },
    [crossfadeOpacity, pinchVisualScale, reducedMotion, showTierPillTemporarily],
  );

  const isPinchAvailable = enabled && viewMode !== 'detail';

  const pinchGesture = useMemo(
    () =>
      Gesture.Pinch()
        .enabled(isPinchAvailable)
        .onBegin(() => {
          'worklet';
          steppedInStroke.value = false;
        })
        .onUpdate((event) => {
          'worklet';
          if (steppedInStroke.value) {
            return;
          }
          if (!reducedMotion) {
            pinchVisualScale.value = Math.max(
              PINCH_VISUAL_MIN_SCALE,
              Math.min(PINCH_VISUAL_MAX_SCALE, event.scale),
            );
          }
          if (event.scale <= PINCH_IN_TRIGGER_SCALE) {
            steppedInStroke.value = true;
            runOnJS(handlePinchThreshold)('in');
          } else if (event.scale >= PINCH_OUT_TRIGGER_SCALE) {
            steppedInStroke.value = true;
            runOnJS(handlePinchThreshold)('out');
          }
        })
        .onFinalize(() => {
          'worklet';
          if (!steppedInStroke.value) {
            pinchVisualScale.value = reducedMotion
              ? 1
              : withSpring(1, { damping: 20, stiffness: 260 });
          }
        }),
    [handlePinchThreshold, isPinchAvailable, pinchVisualScale, reducedMotion, steppedInStroke],
  );

  const animatedContainerStyle = useAnimatedStyle(() => ({
    opacity: crossfadeOpacity.value,
    transform: [{ scale: pinchVisualScale.value }],
  }));

  return {
    pinchGesture,
    animatedContainerStyle,
    activeTierLabel,
  };
}
