import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, PixelRatio, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  Gesture,
  GestureDetector,
} from 'react-native-gesture-handler';

export type ExternalBlockingGestureTarget = Parameters<
  ReturnType<typeof Gesture.Pinch>['blocksExternalGesture']
>[0];
import Animated, {
  cancelAnimation,
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDecay,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import type { ImageListItem, PixorySpace } from '../../database';
import { colors, metrics, radius, spacing, typography } from '../../design/tokens';
import { buildAmbientGradientColors } from '../../services/imagePaletteService';
import type { ImageFitMode } from '../../services/mediaExperiencePreferences';
import {
  clampViewerBoxToBudget,
  resolveSafeViewerDecodeSize,
  VIEWER_MAX_VISUAL_EDGE_DP,
} from '../../utils/imageViewerMath';
import { SecureImage } from '../SecureImage';

const MIN_ZOOM_SCALE = 1;
const MAX_ZOOM_SCALE = 4;
const ZOOM_ACTIVE_EPSILON = 1.02;
const BOUNDARY_EPSILON = 2;
export const READER_ZONE_EDGE_RATIO = 0.34;

export interface ZoomableImageCanvasProps {
  image: ImageListItem | undefined;
  space: PixorySpace;
  width: number;
  height: number;
  isActive: boolean;
  fitMode: ImageFitMode;
  isVerticalFlow?: boolean;
  tapEdgeToPage: boolean;
  pagerNativeGesture?: ExternalBlockingGestureTarget;
  dismissProgress?: SharedValue<number>;
  stageScaleShared?: SharedValue<number>;
  fallbackDominantHex?: string | null;
  isZoomedShared: SharedValue<boolean>;
  isPinchingShared: SharedValue<boolean>;
  atTopBoundary: SharedValue<boolean>;
  atBottomBoundary: SharedValue<boolean>;
  onZoomStateChange: (zoomed: boolean) => void;
  onPinchStateChange: (pinching: boolean) => void;
  onSingleTap: (tapX: number) => void;
  onDoubleTapFavorite: (image: ImageListItem) => void;
  onLongPress: (image: ImageListItem) => void;
}

interface BurstState {
  x: number;
  y: number;
  favorited: boolean;
  seq: number;
}

export function computeCanvasBaseDimensions(
  image: Pick<ImageListItem, 'width' | 'height'> | null | undefined,
  viewportWidth: number,
  viewportHeight: number,
  fitMode: ImageFitMode,
  isVerticalFlow: boolean,
): { baseW: number; baseH: number; initialOffsetY: number } {
  const safeW = Math.max(1, viewportWidth);
  const safeH = Math.max(1, viewportHeight);
  const hasValidDims =
    image != null &&
    typeof image.width === 'number' &&
    typeof image.height === 'number' &&
    Number.isFinite(image.width) &&
    Number.isFinite(image.height) &&
    image.width > 0 &&
    image.height > 0;
  const imgW = hasValidDims ? image.width : safeW;
  const imgH = hasValidDims ? image.height : safeH;
  const aspect = imgW / imgH;

  if (isVerticalFlow) {
    const flowW = safeW;
    const flowH = Math.max(220, Math.min(safeH * 3.2, Math.round(flowW / aspect)));
    return { baseW: flowW, baseH: flowH, initialOffsetY: 0 };
  }

  if (fitMode === 'original') {
    const rawW = Math.max(safeW * 0.6, Math.min(imgW, safeW * 3));
    const rawH = rawW / aspect;
    const bounded = clampViewerBoxToBudget(rawW, rawH, VIEWER_MAX_VISUAL_EDGE_DP, 0);
    return { baseW: bounded.width, baseH: bounded.height, initialOffsetY: 0 };
  }

  if (fitMode === 'width') {
    const rawW = safeW;
    const rawH = rawW / aspect;
    const bounded = clampViewerBoxToBudget(rawW, rawH, VIEWER_MAX_VISUAL_EDGE_DP, 0);
    // Start tall images aligned to top edge so reading begins naturally from the top
    const initialOffsetY = bounded.height > safeH ? (bounded.height - safeH) / 2 : 0;
    return { baseW: bounded.width, baseH: bounded.height, initialOffsetY };
  }

  // 'contain'
  let baseW = safeW;
  let baseH = baseW / aspect;
  if (baseH > safeH) {
    baseH = safeH;
    baseW = baseH * aspect;
  }
  return { baseW, baseH, initialOffsetY: 0 };
}

/**
 * High-cohesion UI-thread image canvas:
 * - Zero nested ScrollView; `width` and `original` panning live in one Reanimated Pan handler.
 * - RNGH v2 `.manualActivation(true)` with `isPanActive` latch: decides once before activation,
 *   never kills an active vertical pan mid-drag, and cleanly yields at top/bottom boundaries.
 * - `Pinch` + `Pan` lock out the outer horizontal Pager via `blocksExternalGesture` + instant
 *   `isPinching` state (`onTouchesDown`/`onTouchesUp`/`onTouchesCancelled`).
 * - Single-pointer conditional double-tap: zoomed -> reset 1x anywhere; 1x -> toggle favorite.
 * - Darkroom fallback to thumbnail + retry affordance if original fails to load.
 */
export const ZoomableImageCanvas = memo(function ZoomableImageCanvas({
  image,
  space,
  width,
  height,
  isActive,
  fitMode,
  isVerticalFlow = false,
  tapEdgeToPage,
  pagerNativeGesture,
  dismissProgress,
  stageScaleShared,
  fallbackDominantHex = null,
  isZoomedShared,
  isPinchingShared,
  atTopBoundary,
  atBottomBoundary,
  onZoomStateChange,
  onPinchStateChange,
  onSingleTap,
  onDoubleTapFavorite,
  onLongPress,
}: ZoomableImageCanvasProps) {
  const reducedMotion = useReducedMotion();
  const scale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const savedScale = useSharedValue(1);
  const savedTranslateX = useSharedValue(0);
  const savedTranslateY = useSharedValue(0);
  const pinchFocalX = useSharedValue(0);
  const pinchFocalY = useSharedValue(0);
  const panTouchStartX = useSharedValue(0);
  const panTouchStartY = useSharedValue(0);
  const isPanActive = useSharedValue(false);
  const atLeftBoundary = useSharedValue(true);
  const atRightBoundary = useSharedValue(true);

  const burstScale = useSharedValue(0.6);
  const burstOpacity = useSharedValue(0);
  const [burstState, setBurstState] = useState<BurstState | null>(null);
  const [failedOriginalUri, setFailedOriginalUri] = useState<string | null>(null);
  const [failedThumbUri, setFailedThumbUri] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const imageRef = useRef(image);
  imageRef.current = image;
  const onSingleTapRef = useRef(onSingleTap);
  onSingleTapRef.current = onSingleTap;
  const hasImage = Boolean(image);
  const imageId = image?.id ?? null;

  const { baseW, baseH, initialOffsetY } = useMemo(
    () => computeCanvasBaseDimensions(image, width, height, fitMode, isVerticalFlow),
    [fitMode, height, image?.height, image?.width, isVerticalFlow, width],
  );

  // Android RecordingCanvas 100MB safe decode budget (<= 5.5M pixels, <= 4096px edge)
  const safeDecodeSize = useMemo(
    () =>
      resolveSafeViewerDecodeSize(
        image?.width,
        image?.height,
        width,
        height,
        fitMode,
        PixelRatio.get(),
      ),
    [fitMode, height, image?.height, image?.width, width],
  );

  // Reset image load error state when recycled to another asset
  useEffect(() => {
    setFailedOriginalUri(null);
    setFailedThumbUri(null);
    setRetryNonce(0);
    setBurstState(null);
  }, [imageId]);

  // Mandatory P0 reset contract: leaving viewport, recycling cell, changing fitMode, or rotating viewport
  useEffect(() => {
    cancelAnimation(scale);
    cancelAnimation(translateX);
    cancelAnimation(translateY);
    scale.value = 1;
    translateX.value = 0;
    translateY.value = initialOffsetY;
    savedScale.value = 1;
    savedTranslateX.value = 0;
    savedTranslateY.value = initialOffsetY;
    isPanActive.value = false;

    if (!isActive) {
      setBurstState(null);
      return;
    }

    const safeW = Math.max(1, width);
    const safeH = Math.max(1, height);
    const maxX = Math.max(0, (baseW - safeW) / 2);
    const maxY = Math.max(0, (baseH - safeH) / 2);
    const initialAtTop = maxY <= BOUNDARY_EPSILON || initialOffsetY >= maxY - BOUNDARY_EPSILON;
    const initialAtBottom = maxY <= BOUNDARY_EPSILON || initialOffsetY <= -maxY + BOUNDARY_EPSILON;
    const initialAtHorizEdge = maxX <= BOUNDARY_EPSILON;

    // Track true pinch-zoom state only; `fitMode === 'original'` pans smoothly via inner Pan
    // and yields at left/right/top/bottom boundaries without trapping Pager or dismiss gestures.
    atLeftBoundary.value = initialAtHorizEdge;
    atRightBoundary.value = initialAtHorizEdge;
    isZoomedShared.value = false;
    isPinchingShared.value = false;
    atTopBoundary.value = initialAtTop;
    atBottomBoundary.value = initialAtBottom;
    onZoomStateChange(false);
    onPinchStateChange(false);
  }, [
    atBottomBoundary,
    atLeftBoundary,
    atRightBoundary,
    atTopBoundary,
    baseH,
    baseW,
    fitMode,
    height,
    imageId,
    initialOffsetY,
    isActive,
    isPanActive,
    isPinchingShared,
    isVerticalFlow,
    isZoomedShared,
    onPinchStateChange,
    onZoomStateChange,
    savedScale,
    savedTranslateX,
    savedTranslateY,
    scale,
    translateX,
    translateY,
    width,
  ]);

  const clearBurstStateJS = useCallback(() => {
    setBurstState(null);
  }, []);

  const triggerFavoriteBurst = useCallback(
    (tapX: number, tapY: number) => {
      const current = imageRef.current;
      if (!current) return;
      const nextFav = !current.isFavorite;
      void Haptics.impactAsync(
        nextFav ? Haptics.ImpactFeedbackStyle.Light : Haptics.ImpactFeedbackStyle.Soft,
      ).catch(() => {});
      setBurstState((prev) => ({
        x: tapX,
        y: tapY,
        favorited: nextFav,
        seq: (prev?.seq ?? 0) + 1,
      }));
      if (reducedMotion) {
        burstScale.value = 1;
        burstOpacity.value = 1;
        burstOpacity.value = withSequence(
          withTiming(1, { duration: 220 }),
          withTiming(0, { duration: 160 }, (finished) => {
            'worklet';
            if (finished) {
              runOnJS(clearBurstStateJS)();
            }
          }),
        );
      } else {
        burstScale.value = nextFav ? 0.55 : 1.05;
        burstOpacity.value = 1;
        burstScale.value = nextFav
          ? withSequence(
              withSpring(1.18, { damping: 12, stiffness: 320 }),
              withTiming(1, { duration: 120 }),
            )
          : withTiming(0.72, { duration: 220 });
        burstOpacity.value = withSequence(
          withTiming(1, { duration: 180 }),
          withTiming(0, { duration: 260 }, (finished) => {
            'worklet';
            if (finished) {
              runOnJS(clearBurstStateJS)();
            }
          }),
        );
      }
      onDoubleTapFavorite(current);
    },
    [burstOpacity, burstScale, clearBurstStateJS, onDoubleTapFavorite, reducedMotion],
  );

  const handleSingleTapJS = useCallback((tapX: number) => {
    onSingleTapRef.current(tapX);
  }, []);

  const handleLongPressJS = useCallback(() => {
    const current = imageRef.current;
    if (current) {
      onLongPress(current);
    }
  }, [onLongPress]);

  const composedGesture = useMemo(() => {
    const safeW = Math.max(1, width);
    const safeH = Math.max(1, height);
    const leftEdgeBound = safeW * READER_ZONE_EDGE_RATIO;
    const rightEdgeBound = safeW * (1 - READER_ZONE_EDGE_RATIO);

    const clampBounds = (nextScale: number, tx: number, ty: number) => {
      'worklet';
      const scaledW = baseW * nextScale;
      const scaledH = baseH * nextScale;
      const maxX = Math.max(0, (scaledW - safeW) / 2);
      const maxY = Math.max(0, (scaledH - safeH) / 2);
      const clampedX = Math.max(-maxX, Math.min(maxX, tx));
      const clampedY = Math.max(-maxY, Math.min(maxY, ty));
      return { clampedX, clampedY, maxX, maxY };
    };

    const syncBoundaryFlags = (nextScale: number, tx: number, ty: number) => {
      'worklet';
      const scaledW = baseW * nextScale;
      const scaledH = baseH * nextScale;
      const maxX = Math.max(0, (scaledW - safeW) / 2);
      const maxY = Math.max(0, (scaledH - safeH) / 2);
      if (maxX <= BOUNDARY_EPSILON) {
        atLeftBoundary.value = true;
        atRightBoundary.value = true;
      } else {
        atLeftBoundary.value = tx >= maxX - BOUNDARY_EPSILON;
        atRightBoundary.value = tx <= -maxX + BOUNDARY_EPSILON;
      }
      if (maxY <= BOUNDARY_EPSILON) {
        atTopBoundary.value = true;
        atBottomBoundary.value = true;
      } else {
        atTopBoundary.value = ty >= maxY - BOUNDARY_EPSILON;
        atBottomBoundary.value = ty <= -maxY + BOUNDARY_EPSILON;
      }
      const zoomed = nextScale > ZOOM_ACTIVE_EPSILON;
      isZoomedShared.value = zoomed;
      return zoomed;
    };

    let pinch = Gesture.Pinch()
      .enabled(!isVerticalFlow && isActive && hasImage)
      .onTouchesDown((e) => {
        'worklet';
        if (e.numberOfTouches >= 2) {
          isPinchingShared.value = true;
          runOnJS(onPinchStateChange)(true);
        }
      })
      .onTouchesUp((e) => {
        'worklet';
        if (e.numberOfTouches < 2 && isPinchingShared.value) {
          isPinchingShared.value = false;
          runOnJS(onPinchStateChange)(false);
        }
      })
      .onTouchesCancelled(() => {
        'worklet';
        if (isPinchingShared.value) {
          isPinchingShared.value = false;
          runOnJS(onPinchStateChange)(false);
        }
      })
      .onStart((e) => {
        'worklet';
        cancelAnimation(scale);
        cancelAnimation(translateX);
        cancelAnimation(translateY);
        isPinchingShared.value = true;
        savedScale.value = scale.value;
        savedTranslateX.value = translateX.value;
        savedTranslateY.value = translateY.value;
        pinchFocalX.value = e.focalX - safeW / 2;
        pinchFocalY.value = e.focalY - safeH / 2;
        runOnJS(onPinchStateChange)(true);
      })
      .onUpdate((e) => {
        'worklet';
        const nextScale = Math.max(
          MIN_ZOOM_SCALE * 0.85,
          Math.min(MAX_ZOOM_SCALE, savedScale.value * e.scale),
        );
        const scaleRatio = nextScale / Math.max(0.01, savedScale.value);
        const currFocalX = e.focalX - safeW / 2;
        const currFocalY = e.focalY - safeH / 2;
        const rawX = currFocalX - (pinchFocalX.value - savedTranslateX.value) * scaleRatio;
        const rawY = currFocalY - (pinchFocalY.value - savedTranslateY.value) * scaleRatio;
        const { clampedX, clampedY } = clampBounds(Math.max(1, nextScale), rawX, rawY);
        scale.value = nextScale;
        translateX.value = clampedX;
        translateY.value = clampedY;
        syncBoundaryFlags(Math.max(1, nextScale), clampedX, clampedY);
      })
      .onEnd(() => {
        'worklet';
        const finalScale = Math.max(MIN_ZOOM_SCALE, Math.min(MAX_ZOOM_SCALE, scale.value));
        const { clampedX, clampedY } = clampBounds(finalScale, translateX.value, translateY.value);
        if (reducedMotion) {
          scale.value = finalScale;
          translateX.value = clampedX;
          translateY.value = clampedY;
        } else {
          scale.value = withSpring(finalScale, { damping: 24, stiffness: 280 });
          translateX.value = withSpring(clampedX, { damping: 24, stiffness: 280 });
          translateY.value = withSpring(clampedY, { damping: 24, stiffness: 280 });
        }
        savedScale.value = finalScale;
        savedTranslateX.value = clampedX;
        savedTranslateY.value = clampedY;
        const zoomed = syncBoundaryFlags(finalScale, clampedX, clampedY);
        runOnJS(onZoomStateChange)(zoomed);
      })
      .onFinalize(() => {
        'worklet';
        isPinchingShared.value = false;
        runOnJS(onPinchStateChange)(false);
      });

    if (pagerNativeGesture) {
      pinch = pinch.blocksExternalGesture(pagerNativeGesture);
    }

    let pan = Gesture.Pan()
      .enabled(!isVerticalFlow && isActive && hasImage)
      .manualActivation(true)
      .onTouchesDown((e, state) => {
        'worklet';
        cancelAnimation(translateX);
        cancelAnimation(translateY);
        if (e.numberOfTouches !== 1 || isPinchingShared.value) {
          state.fail();
          return;
        }
        const t = e.allTouches[0];
        if (!t) {
          state.fail();
          return;
        }
        panTouchStartX.value = t.x;
        panTouchStartY.value = t.y;
      })
      .onTouchesMove((e, state) => {
        'worklet';
        if (e.numberOfTouches !== 1 || isPinchingShared.value) {
          if (isPanActive.value) {
            state.end();
          } else {
            state.fail();
          }
          return;
        }
        // Once active, never call state.fail() on subsequent touch frames
        if (isPanActive.value) {
          return;
        }
        const t = e.allTouches[0];
        if (!t) {
          state.fail();
          return;
        }
        const dx = t.x - panTouchStartX.value;
        const dy = t.y - panTouchStartY.value;
        const absDx = Math.abs(dx);
        const absDy = Math.abs(dy);

        const scaledW = baseW * scale.value;
        const scaledH = baseH * scale.value;
        const canHorizontalPan = scaledW > safeW + BOUNDARY_EPSILON;
        const zoomed = scale.value > ZOOM_ACTIVE_EPSILON;

        if (zoomed) {
          if (absDx > 6 || absDy > 6) {
            state.activate();
          }
          return;
        }

        // Unzoomed horizontal movement: pan inside wide 1:1 original artwork until reaching its edge,
        // then fail immediately to hand off cleanly to the outer horizontal Pager!
        if (absDx > 10 && absDx > absDy * 1.15) {
          const canMoveRight = dx > 0 && !atLeftBoundary.value;
          const canMoveLeft = dx < 0 && !atRightBoundary.value;
          if (canHorizontalPan && (canMoveRight || canMoveLeft)) {
            state.activate();
          } else {
            state.fail();
          }
          return;
        }

        // Unzoomed vertical movement: activate ONLY if internal tall artwork can still scroll in this direction;
        // otherwise fail immediately so outer ViewerDismissGestureLayer claims top-pull dismiss / bottom-pull sheet!
        if (absDy > 8) {
          const canScrollVertical = scaledH > safeH + BOUNDARY_EPSILON;
          const canMoveDown = dy > 0 && !atTopBoundary.value;
          const canMoveUp = dy < 0 && !atBottomBoundary.value;
          if (canScrollVertical && (canMoveDown || canMoveUp)) {
            state.activate();
          } else {
            state.fail();
          }
        }
      })
      .onStart(() => {
        'worklet';
        isPanActive.value = true;
        savedTranslateX.value = translateX.value;
        savedTranslateY.value = translateY.value;
      })
      .onUpdate((e) => {
        'worklet';
        const rawX = savedTranslateX.value + e.translationX;
        const rawY = savedTranslateY.value + e.translationY;
        const { clampedX, clampedY } = clampBounds(scale.value, rawX, rawY);
        translateX.value = clampedX;
        translateY.value = clampedY;
        syncBoundaryFlags(scale.value, clampedX, clampedY);
      })
      .onEnd((e) => {
        'worklet';
        const { maxX, maxY } = clampBounds(scale.value, translateX.value, translateY.value);
        if (maxX > BOUNDARY_EPSILON && Math.abs(e.velocityX) > 120) {
          translateX.value = withDecay(
            {
              velocity: e.velocityX,
              clamp: [-maxX, maxX],
              deceleration: 0.996,
            },
            () => {
              syncBoundaryFlags(scale.value, translateX.value, translateY.value);
            },
          );
        }
        if (maxY > BOUNDARY_EPSILON && Math.abs(e.velocityY) > 120) {
          translateY.value = withDecay(
            {
              velocity: e.velocityY,
              clamp: [-maxY, maxY],
              deceleration: 0.996,
            },
            () => {
              syncBoundaryFlags(scale.value, translateX.value, translateY.value);
            },
          );
        } else {
          syncBoundaryFlags(scale.value, translateX.value, translateY.value);
        }
      })
      .onFinalize(() => {
        'worklet';
        isPanActive.value = false;
      });

    if (pagerNativeGesture) {
      pan = pan.blocksExternalGesture(pagerNativeGesture);
    }

    const doubleTap = Gesture.Tap()
      .enabled(hasImage)
      .numberOfTaps(2)
      .maxDelay(250)
      .maxDistance(24)
      .onTouchesDown((e, state) => {
        'worklet';
        // When unzoomed with edge tap-to-page enabled, fail doubleTap immediately in outer 34% zones
        // so single edge taps resolve instantaneously without 250ms lag or swallowed rapid page turns.
        if (tapEdgeToPage && !isVerticalFlow && !isZoomedShared.value) {
          const t = e.allTouches[0];
          if (t && (t.x <= leftEdgeBound || t.x >= rightEdgeBound)) {
            state.fail();
          }
        }
      })
      .onEnd((e, success) => {
        'worklet';
        if (!success || isPinchingShared.value || e.numberOfPointers > 1) return;
        if (scale.value > ZOOM_ACTIVE_EPSILON) {
          // Zoomed state: double-tap smoothly resets to 1x anywhere on screen
          if (reducedMotion) {
            scale.value = 1;
            translateX.value = 0;
            translateY.value = initialOffsetY;
          } else {
            scale.value = withSpring(1, { damping: 22, stiffness: 260 });
            translateX.value = withSpring(0, { damping: 22, stiffness: 260 });
            translateY.value = withSpring(initialOffsetY, { damping: 22, stiffness: 260 });
          }
          savedScale.value = 1;
          savedTranslateX.value = 0;
          savedTranslateY.value = initialOffsetY;
          const stillZoomed = syncBoundaryFlags(1, 0, initialOffsetY);
          runOnJS(onZoomStateChange)(stillZoomed);
          return;
        }
        runOnJS(triggerFavoriteBurst)(e.x, e.y);
      });

    const singleTap = Gesture.Tap()
      .numberOfTaps(1)
      .maxDuration(250)
      .maxDistance(16)
      .onEnd((e, success) => {
        'worklet';
        if (!success || isPinchingShared.value || e.numberOfPointers > 1) return;
        runOnJS(handleSingleTapJS)(e.x);
      });

    const longPress = Gesture.LongPress()
      .enabled(hasImage)
      .minDuration(460)
      .maxDistance(10)
      .onStart(() => {
        'worklet';
        if (isPinchingShared.value || scale.value > ZOOM_ACTIVE_EPSILON) {
          return;
        }
        runOnJS(handleLongPressJS)();
      });

    const taps = Gesture.Exclusive(doubleTap, singleTap);
    return Gesture.Race(Gesture.Simultaneous(pinch, pan), longPress, taps);
  }, [
    atBottomBoundary,
    atLeftBoundary,
    atRightBoundary,
    atTopBoundary,
    baseH,
    baseW,
    handleLongPressJS,
    handleSingleTapJS,
    hasImage,
    height,
    initialOffsetY,
    isActive,
    isPanActive,
    isPinchingShared,
    isVerticalFlow,
    isZoomedShared,
    onPinchStateChange,
    onZoomStateChange,
    pagerNativeGesture,
    panTouchStartX,
    panTouchStartY,
    pinchFocalX,
    pinchFocalY,
    reducedMotion,
    savedScale,
    savedTranslateX,
    savedTranslateY,
    scale,
    tapEdgeToPage,
    translateX,
    translateY,
    triggerFavoriteBurst,
    width,
  ]);

  const imageLayerStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { scale: scale.value },
    ],
  }));

  const burstAnimStyle = useAnimatedStyle(() => ({
    opacity: burstOpacity.value,
    transform: [{ scale: burstScale.value }],
  }));

  const effectiveHex = image?.dominantHex ?? fallbackDominantHex;
  const pageGradientColors = useMemo(
    () => buildAmbientGradientColors(effectiveHex),
    [effectiveHex],
  );

  // Per-page ambient backdrop travels pixel-locked with its image during swipes,
  // and yields immediately to Layer 1 whenever dismissing OR pushing up for Curation Sheet
  // so the floating/scaled stage never displays a rectangular colored box seam.
  const pageBackdropStyle = useAnimatedStyle(() => {
    const dismissFade = dismissProgress
      ? interpolate(dismissProgress.value, [0, 0.08], [1, 0], Extrapolation.CLAMP)
      : 1;
    const scaleFade = stageScaleShared
      ? interpolate(stageScaleShared.value, [0.97, 0.998], [0, 1], Extrapolation.CLAMP)
      : 1;
    return {
      opacity: Math.min(dismissFade, scaleFade),
    };
  });

  const pageStyle = isVerticalFlow
    ? { width, height: baseH, overflow: 'hidden' as const }
    : { width, height, overflow: 'hidden' as const };

  const originalUri = image?.originalFileUri?.trim() || null;
  const thumbUri = image?.thumbnailFileUri?.trim() || null;
  const originalFailed = Boolean(originalUri && failedOriginalUri === originalUri);
  const thumbFailed = Boolean(thumbUri && failedThumbUri === thumbUri);
  const canShowFallbackThumb = originalFailed && Boolean(thumbUri) && !thumbFailed;
  const bothFailed = originalFailed && (!thumbUri || thumbFailed);

  const handleRetryImageLoad = useCallback(() => {
    setFailedOriginalUri(null);
    setFailedThumbUri(null);
    setRetryNonce((n) => n + 1);
  }, []);

  return (
    <View style={[styles.page, pageStyle]}>
      <GestureDetector gesture={composedGesture}>
        <View collapsable={false} style={styles.gestureStage}>
          {!isVerticalFlow ? (
            <Animated.View
              pointerEvents="none"
              style={[StyleSheet.absoluteFill, pageBackdropStyle]}
            >
              <LinearGradient
                colors={pageGradientColors}
                end={{ x: 0.5, y: 1 }}
                locations={[0, 0.48, 1]}
                start={{ x: 0.5, y: 0 }}
                style={StyleSheet.absoluteFill}
              />
            </Animated.View>
          ) : null}

          {!image ? (
            <View style={styles.skeletonWrap}>
              <ActivityIndicator color="rgba(255,255,255,0.68)" size="small" />
            </View>
          ) : bothFailed ? null : (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.imageHolder,
                { width: baseW, height: baseH },
                imageLayerStyle,
              ]}
            >
              {canShowFallbackThumb && thumbUri ? (
                <SecureImage
                  allowDownscaling
                  contentFit="contain"
                  onError={() => setFailedThumbUri(thumbUri)}
                  recyclingKey={`viewer-thumb-fallback-${image.id}-${retryNonce}`}
                  space={space}
                  style={styles.fullImage}
                  uri={thumbUri}
                />
              ) : originalUri ? (
                <SecureImage
                  allowDownscaling
                  contentFit="contain"
                  decodeTargetSize={safeDecodeSize}
                  onError={() => setFailedOriginalUri(originalUri)}
                  placeholder={thumbUri ? { uri: thumbUri } : undefined}
                  recyclingKey={`viewer-${image.id}-${retryNonce}`}
                  space={space}
                  style={styles.fullImage}
                  uri={originalUri}
                />
              ) : null}
            </Animated.View>
          )}

          {burstState ? (
            <Animated.View
              key={burstState.seq}
              pointerEvents="none"
              style={[
                styles.favoriteBurst,
                {
                  left: Math.max(24, Math.min(width - 68, burstState.x - 28)),
                  top: Math.max(24, Math.min((isVerticalFlow ? baseH : height) - 68, burstState.y - 28)),
                },
                burstAnimStyle,
              ]}
            >
              <Ionicons
                color={burstState.favorited ? colors.semantic.favorite : colors.text.inverse}
                name={burstState.favorited ? 'star' : 'star-outline'}
                size={44}
              />
            </Animated.View>
          ) : null}
        </View>
      </GestureDetector>

      {bothFailed ? (
        <View style={styles.errorCard}>
          <Ionicons color="rgba(255,255,255,0.72)" name="image-outline" size={28} />
          <Text style={styles.errorTitle}>原图读取失败</Text>
          <Text style={styles.errorDesc}>文件可能已移动或解码异常，可尝试重新读取</Text>
          <Pressable
            accessibilityLabel="重试加载原图"
            accessibilityRole="button"
            onPress={handleRetryImageLoad}
            style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
          >
            <Ionicons color={colors.text.heading} name="refresh" size={15} />
            <Text style={styles.retryBtnText}>重试</Text>
          </Pressable>
        </View>
      ) : null}

      {canShowFallbackThumb ? (
        <Pressable
          accessibilityLabel="原图加载失败，点击重试"
          accessibilityRole="button"
          onPress={handleRetryImageLoad}
          style={({ pressed }) => [styles.fallbackRetryPill, pressed && styles.pressed]}
        >
          <Ionicons color={colors.text.inverse} name="refresh-outline" size={14} />
          <Text style={styles.fallbackRetryText}>原图加载失败 · 点击重试</Text>
        </Pressable>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  page: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  gestureStage: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  skeletonWrap: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  imageHolder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  fullImage: {
    height: '100%',
    width: '100%',
  },
  errorCard: {
    alignItems: 'center',
    backgroundColor: 'rgba(20, 22, 28, 0.88)',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    gap: spacing[2],
    maxWidth: 280,
    paddingHorizontal: spacing[5],
    paddingVertical: spacing[5],
  },
  errorTitle: {
    ...typography.textStyles.body,
    color: colors.text.inverse,
    fontWeight: '700',
  },
  errorDesc: {
    ...typography.textStyles.caption,
    color: 'rgba(255, 255, 255, 0.68)',
    textAlign: 'center',
  },
  retryBtn: {
    alignItems: 'center',
    backgroundColor: colors.text.inverse,
    borderRadius: radius.pill,
    flexDirection: 'row',
    gap: spacing[1.5],
    justifyContent: 'center',
    marginTop: spacing[2],
    minHeight: metrics.minTouchSize,
    paddingHorizontal: spacing[5],
  },
  retryBtnText: {
    ...typography.textStyles.caption,
    color: colors.text.heading,
    fontWeight: '700',
  },
  fallbackRetryPill: {
    alignItems: 'center',
    backgroundColor: 'rgba(16, 18, 24, 0.82)',
    borderColor: 'rgba(255, 255, 255, 0.22)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    bottom: 92,
    flexDirection: 'row',
    gap: spacing[1.5],
    minHeight: metrics.minTouchSize,
    paddingHorizontal: spacing[4],
    position: 'absolute',
  },
  fallbackRetryText: {
    ...typography.textStyles.caption,
    color: colors.text.inverse,
    fontWeight: '600',
  },
  favoriteBurst: {
    alignItems: 'center',
    height: 56,
    justifyContent: 'center',
    position: 'absolute',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.45,
    shadowRadius: 8,
    width: 56,
  },
  pressed: {
    opacity: 0.78,
  },
});
