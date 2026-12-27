import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, PixelRatio, Platform, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import {
  Gesture,
  GestureDetector,
} from 'react-native-gesture-handler';

export type ExternalBlockingGestureTarget = Parameters<
  ReturnType<typeof Gesture.Pinch>['blocksExternalGesture']
>[0];
import Animated, {
  cancelAnimation,
  Easing,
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
import type { ImageFitMode } from '../../services/mediaExperiencePreferences';
import {
  clampViewerBoxToBudget,
  computeViewerImageRect,
  resolveSafeViewerDecodeSize,
  VIEWER_MAX_VISUAL_EDGE_DP,
} from '../../utils/imageViewerMath';
import {
  buildOpticalCanvasTransform,
  resolveValueCheckFilter,
  type CompositionGridMode,
  type SpiralOrientation,
  type ValueCheckMode,
} from '../../utils/opticalInspector';
import {
  resolvePipLoupeDockSide,
  resolvePipLoupeLeft,
  resolvePipLoupeTop,
  resolveViewerImageNormalizedPoint,
  resolveViewerLoupeMagnification,
  VIEWER_PIP_LOUPE_BUFFER,
  VIEWER_PIP_LOUPE_MARGIN_H,
  VIEWER_PIP_LOUPE_SIZE,
  type PipLoupeDockSide,
} from '../../utils/viewerLoupeMath';
import { SecureImage } from '../SecureImage';
import { BacklitSlideGlow } from './BacklitSlideGlow';
import { ViewerCompositionOverlay } from './ViewerCompositionOverlay';
import { ViewerOpticalXRayCanvas } from './ViewerOpticalXRayCanvas';
import { ViewerPrecisionLoupe, type ViewerLoupeEyedropperReadout } from './ViewerPrecisionLoupe';
import type { OpticalXRayConfig } from '../../utils/opticalXRayShaders';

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
  isLoupeActiveShared?: SharedValue<boolean>;
  onLoupeActiveChange?: (active: boolean) => void;
  safeTopInset?: number;
  safeLeftInset?: number;
  safeRightInset?: number;
  safeBottomInset?: number;
  atTopBoundary: SharedValue<boolean>;
  atBottomBoundary: SharedValue<boolean>;
  atLeftBoundary?: SharedValue<boolean>;
  atRightBoundary?: SharedValue<boolean>;
  onZoomStateChange: (zoomed: boolean) => void;
  onPinchStateChange: (pinching: boolean) => void;
  onSingleTap: (tapX: number) => void;
  onDoubleTapFavorite: (image: ImageListItem) => void;
  onLongPress?: (image: ImageListItem) => void;
  mirrorX?: boolean;
  valueCheckMode?: ValueCheckMode;
  compositionGrid?: CompositionGridMode;
  spiralOrientation?: SpiralOrientation;
  isReferenceLocked?: boolean;
  backlitGlowEnabled?: boolean;
  xRayConfig?: OpticalXRayConfig;
  eyedropperEnabled?: boolean;
  eyedropperReadout?: ViewerLoupeEyedropperReadout | null;
  onLoupeSampleUV?: (u: number, v: number) => void;
  /** Exact thumbnail URI reused from ThumbnailTile for instant memory-cache first-frame paint. */
  heroPlaceholderUri?: string | null;
  /** Fires once the first image frame (cached placeholder or original) is painted. */
  onFirstFramePainted?: (imageId: number) => void;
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
  const safeW = Math.max(1, Math.round(viewportWidth));
  const safeH = Math.max(1, Math.round(viewportHeight));

  if (isVerticalFlow) {
    const hasValidDims =
      image != null &&
      typeof image.width === 'number' &&
      typeof image.height === 'number' &&
      Number.isFinite(image.width) &&
      Number.isFinite(image.height) &&
      image.width > 0 &&
      image.height > 0;
    const aspect = hasValidDims ? image.width / image.height : safeW / safeH;
    const flowW = safeW;
    const flowH = Math.max(220, Math.min(safeH * 3.2, Math.round(flowW / aspect)));
    return { baseW: flowW, baseH: flowH, initialOffsetY: 0 };
  }

  // Share the exact pure geometry function with SharedAssetHeroOverlay so Hero handoff is 0px-aligned
  const rect = computeViewerImageRect(safeW, safeH, image?.width, image?.height, fitMode, 0);
  return { baseW: rect.width, baseH: rect.height, initialOffsetY: rect.initialOffsetY };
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
  isLoupeActiveShared,
  onLoupeActiveChange,
  safeTopInset = 0,
  safeLeftInset = 0,
  safeRightInset = 0,
  atTopBoundary,
  atBottomBoundary,
  atLeftBoundary: externalAtLeftBoundary,
  atRightBoundary: externalAtRightBoundary,
  onZoomStateChange,
  onPinchStateChange,
  onSingleTap,
  onDoubleTapFavorite,
  mirrorX = false,
  valueCheckMode = 'off',
  compositionGrid = 'off',
  spiralOrientation = 0,
  isReferenceLocked = false,
  backlitGlowEnabled = true,
  xRayConfig,
  eyedropperEnabled = false,
  eyedropperReadout = null,
  onLoupeSampleUV,
  heroPlaceholderUri = null,
  onFirstFramePainted,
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
  const mirrorXShared = useSharedValue(mirrorX);
  const eyedropperEnabledShared = useSharedValue(eyedropperEnabled);
  const onLoupeActiveChangeRef = useRef(onLoupeActiveChange);
  onLoupeActiveChangeRef.current = onLoupeActiveChange;
  const onLoupeSampleUVRef = useRef<((u: number, v: number) => void) | undefined>(undefined);
  const loupeReportedActiveRef = useRef(false);
  const lastEyedropSampleAtRef = useRef(0);

  const reportLoupeSampleUVJS = useCallback((u: number, v: number) => {
    const now = Date.now();
    if (now - lastEyedropSampleAtRef.current < 32) {
      return;
    }
    lastEyedropSampleAtRef.current = now;
    onLoupeSampleUVRef.current?.(u, v);
  }, []);

  const reportLoupeActiveJS = useCallback((active: boolean) => {
    if (loupeReportedActiveRef.current === active) {
      return;
    }
    loupeReportedActiveRef.current = active;
    onLoupeActiveChangeRef.current?.(active);
  }, []);
  onLoupeSampleUVRef.current = eyedropperEnabled ? onLoupeSampleUV : undefined;

  useEffect(() => {
    mirrorXShared.value = mirrorX;
  }, [mirrorX, mirrorXShared]);

  useEffect(() => {
    eyedropperEnabledShared.value = eyedropperEnabled;
  }, [eyedropperEnabled, eyedropperEnabledShared]);

  useEffect(() => {
    return () => {
      if (isLoupeActiveShared) {
        isLoupeActiveShared.value = false;
      }
      reportLoupeActiveJS(false);
    };
  }, [isLoupeActiveShared, reportLoupeActiveJS]);
  const localAtLeftBoundary = useSharedValue(true);
  const localAtRightBoundary = useSharedValue(true);
  const atLeftBoundary = externalAtLeftBoundary ?? localAtLeftBoundary;
  const atRightBoundary = externalAtRightBoundary ?? localAtRightBoundary;

  const burstScale = useSharedValue(0.6);
  const burstOpacity = useSharedValue(0);
  const loupeActiveLocal = useSharedValue(false);
  const loupeOpacity = useSharedValue(0);
  const loupeLeft = useSharedValue(16);
  const loupeTop = useSharedValue(16);
  const pipDockSideShared = useSharedValue<PipLoupeDockSide>('left');
  const loupeU = useSharedValue(0.5);
  const loupeV = useSharedValue(0.5);
  const [isLoupeVisible, setIsLoupeVisible] = useState(false);
  const [loupeMagLabel, setLoupeMagLabel] = useState('2.5×');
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
    cancelAnimation(loupeOpacity);
    cancelAnimation(loupeLeft);
    scale.value = 1;
    translateX.value = 0;
    translateY.value = initialOffsetY;
    savedScale.value = 1;
    savedTranslateX.value = 0;
    savedTranslateY.value = initialOffsetY;
    isPanActive.value = false;
    loupeActiveLocal.value = false;
    loupeOpacity.value = 0;
    if (isLoupeActiveShared) {
      isLoupeActiveShared.value = false;
    }
    reportLoupeActiveJS(false);
    setIsLoupeVisible(false);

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
    isLoupeActiveShared,
    isPanActive,
    isPinchingShared,
    isReferenceLocked,
    isVerticalFlow,
    isZoomedShared,
    loupeActiveLocal,
    loupeLeft,
    loupeOpacity,
    onPinchStateChange,
    onZoomStateChange,
    reportLoupeActiveJS,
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

  const activateLoupeJS = useCallback((effectiveMag: number) => {
    setLoupeMagLabel(`${effectiveMag.toFixed(1)}×`);
    setIsLoupeVisible(true);
    reportLoupeActiveJS(true);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  }, [reportLoupeActiveJS]);

  const deactivateLoupeJS = useCallback(() => {
    setIsLoupeVisible(false);
    reportLoupeActiveJS(false);
  }, [reportLoupeActiveJS]);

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

    const pinch = Gesture.Pinch()
      .enabled(!isVerticalFlow && isActive && hasImage && !isReferenceLocked)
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

    // Do NOT call pinch.blocksExternalGesture(pagerNativeGesture): Android PinchGestureHandler
    // stays in STATE_BEGAN during 1-finger moves and only fails on ACTION_UP, which would
    // permanently deadlock ViewerHorizontalPager's 1-finger Pan from activating mid-drag.
    // 2-finger pinches are already excluded by pagerPanGesture.maxPointers(1) + isPinchingShared.

    let pan = Gesture.Pan()
      .enabled(!isVerticalFlow && isActive && hasImage && !isReferenceLocked)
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
        if (e.numberOfTouches !== 1 || isPinchingShared.value || loupeActiveLocal.value) {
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
          const canMoveRight = dx > 0 && !atLeftBoundary.value;
          const canMoveLeft = dx < 0 && !atRightBoundary.value;
          if (absDx > 8 && absDx > absDy * 1.15) {
            if (canMoveRight || canMoveLeft) {
              state.activate();
            } else {
              // At outer zoomed edge dragging outward: yield cleanly to outer 3-slot pager
              state.fail();
            }
            return;
          }
          // Do not prematurely latch pan on 6..8dp horizontal outward drags before edge-handoff check runs
          if (absDy > 6 || (absDx > 6 && (canMoveRight || canMoveLeft))) {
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
      .enabled(hasImage && !isReferenceLocked)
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
      .enabled(!isReferenceLocked)
      .numberOfTaps(1)
      .maxDuration(250)
      .maxDistance(10)
      .onEnd((e, success) => {
        'worklet';
        if (!success || isPinchingShared.value || e.numberOfPointers > 1) return;
        runOnJS(handleSingleTapJS)(e.x);
      });

    const loupePan = Gesture.Pan()
      .enabled(!isVerticalFlow && isActive && hasImage && !isReferenceLocked)
      .activateAfterLongPress(260)
      .maxPointers(1)
      .onStart((e) => {
        'worklet';
        if (isPinchingShared.value || e.numberOfPointers > 1) {
          return;
        }
        const sample = resolveViewerImageNormalizedPoint({
          fingerX: e.x,
          fingerY: e.y,
          viewportW: safeW,
          viewportH: safeH,
          baseW,
          baseH,
          translateX: translateX.value,
          translateY: translateY.value,
          scale: scale.value,
          mirrorX: mirrorXShared.value,
        });
        if (!sample.isInsideImage) {
          return;
        }
        cancelAnimation(loupeOpacity);
        cancelAnimation(loupeLeft);
        loupeActiveLocal.value = true;
        if (isLoupeActiveShared) {
          isLoupeActiveShared.value = true;
        }
        loupeU.value = sample.u;
        loupeV.value = sample.v;
        if (eyedropperEnabledShared.value) {
          runOnJS(reportLoupeSampleUVJS)(sample.u, sample.v);
        }
        const pipHorizontalMargin = Math.max(
          VIEWER_PIP_LOUPE_MARGIN_H,
          safeLeftInset,
          safeRightInset,
        );
        const initialSide = resolvePipLoupeDockSide(
          e.x,
          e.y,
          null,
          safeW,
          safeTopInset,
          VIEWER_PIP_LOUPE_SIZE,
          VIEWER_PIP_LOUPE_BUFFER,
          pipHorizontalMargin,
        );
        pipDockSideShared.value = initialSide;
        loupeLeft.value = resolvePipLoupeLeft(
          initialSide,
          safeW,
          VIEWER_PIP_LOUPE_SIZE,
          pipHorizontalMargin,
        );
        loupeTop.value = resolvePipLoupeTop(safeTopInset);
        loupeOpacity.value = reducedMotion
          ? 1
          : withTiming(1, { duration: 120, easing: Easing.out(Easing.quad) });
        runOnJS(activateLoupeJS)(resolveViewerLoupeMagnification(scale.value));
      })
      .onUpdate((e) => {
        'worklet';
        if (!loupeActiveLocal.value) {
          return;
        }
        const sample = resolveViewerImageNormalizedPoint({
          fingerX: e.x,
          fingerY: e.y,
          viewportW: safeW,
          viewportH: safeH,
          baseW,
          baseH,
          translateX: translateX.value,
          translateY: translateY.value,
          scale: scale.value,
          mirrorX: mirrorXShared.value,
        });
        loupeU.value = sample.u;
        loupeV.value = sample.v;
        if (eyedropperEnabledShared.value) {
          runOnJS(reportLoupeSampleUVJS)(sample.u, sample.v);
        }
        const pipHorizontalMargin = Math.max(
          VIEWER_PIP_LOUPE_MARGIN_H,
          safeLeftInset,
          safeRightInset,
        );
        const nextSide = resolvePipLoupeDockSide(
          e.x,
          e.y,
          pipDockSideShared.value,
          safeW,
          safeTopInset,
          VIEWER_PIP_LOUPE_SIZE,
          VIEWER_PIP_LOUPE_BUFFER,
          pipHorizontalMargin,
        );
        if (nextSide !== pipDockSideShared.value) {
          pipDockSideShared.value = nextSide;
          const targetLeft = resolvePipLoupeLeft(
            nextSide,
            safeW,
            VIEWER_PIP_LOUPE_SIZE,
            pipHorizontalMargin,
          );
          loupeLeft.value = reducedMotion
            ? targetLeft
            : withTiming(targetLeft, { duration: 180, easing: Easing.out(Easing.cubic) });
        }
      })
      .onFinalize(() => {
        'worklet';
        if (!loupeActiveLocal.value) {
          return;
        }
        loupeActiveLocal.value = false;
        if (isLoupeActiveShared) {
          isLoupeActiveShared.value = false;
        }
        runOnJS(reportLoupeActiveJS)(false);
        if (reducedMotion) {
          loupeOpacity.value = 0;
          runOnJS(deactivateLoupeJS)();
          return;
        }
        loupeOpacity.value = withTiming(
          0,
          { duration: 120, easing: Easing.out(Easing.quad) },
          (finished) => {
            'worklet';
            if (finished) {
              runOnJS(deactivateLoupeJS)();
            }
          },
        );
      });

    // Do NOT call loupePan.blocksExternalGesture(pagerNativeGesture): loupe requires 260ms
    // long-press and sets isLoupeActiveShared on start, whereas blocking before activation
    // stalls 1-finger horizontal paging until scaledTouchSlop is exceeded.

    const taps = Gesture.Exclusive(doubleTap, singleTap);
    return Gesture.Race(Gesture.Simultaneous(pinch, pan), loupePan, taps);
  }, [
    activateLoupeJS,
    atBottomBoundary,
    atLeftBoundary,
    atRightBoundary,
    atTopBoundary,
    baseH,
    baseW,
    deactivateLoupeJS,
    handleSingleTapJS,
    hasImage,
    height,
    initialOffsetY,
    isActive,
    isLoupeActiveShared,
    isPanActive,
    isPinchingShared,
    isReferenceLocked,
    isVerticalFlow,
    isZoomedShared,
    loupeActiveLocal,
    loupeLeft,
    loupeOpacity,
    loupeTop,
    loupeU,
    loupeV,
    mirrorXShared,
    onPinchStateChange,
    onZoomStateChange,
    pagerNativeGesture,
    panTouchStartX,
    panTouchStartY,
    pinchFocalX,
    pinchFocalY,
    pipDockSideShared,
    reducedMotion,
    reportLoupeActiveJS,
    safeTopInset,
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
    transform: buildOpticalCanvasTransform(
      translateX.value,
      translateY.value,
      scale.value,
      mirrorXShared.value,
    ),
  }));

  const valueFilterStyle = useMemo<ViewStyle | undefined>(() => {
    const filter = resolveValueCheckFilter(valueCheckMode, Platform.OS);
    if (!filter) {
      return undefined;
    }
    return { filter };
  }, [valueCheckMode]);

  const burstAnimStyle = useAnimatedStyle(() => ({
    opacity: burstOpacity.value,
    transform: [{ scale: burstScale.value }],
  }));

  const effectiveHex = image?.dominantHex ?? fallbackDominantHex;

  // Backlit slide glow stays pixel-locked to the artwork frame in #050505 darkroom mode,
  // gently receding when zooming in (> 1.04x), dismissing, or pushing up for Curation Sheet.
  const backlitGlowStyle = useAnimatedStyle(() => {
    const dismissFade = dismissProgress
      ? interpolate(dismissProgress.value, [0, 0.14], [1, 0], Extrapolation.CLAMP)
      : 1;
    const stageFade = stageScaleShared
      ? interpolate(stageScaleShared.value, [0.94, 0.998], [0, 1], Extrapolation.CLAMP)
      : 1;
    const zoomFade = interpolate(scale.value, [1.04, 1.24], [1, 0], Extrapolation.CLAMP);
    return {
      opacity: Math.min(dismissFade, stageFade, zoomFade),
    };
  });

  const pageStyle = isVerticalFlow
    ? { width, height: baseH, overflow: 'hidden' as const }
    : { width, height, overflow: 'hidden' as const };

  const originalUri = image?.originalFileUri?.trim() || null;
  const thumbUri =
    heroPlaceholderUri?.trim() ||
    (image as { coverThumbnailFileUri?: string | null } | undefined)?.coverThumbnailFileUri?.trim() ||
    image?.thumbnailFileUri?.trim() ||
    null;
  const reportedFirstFrameIdRef = useRef<number | null>(null);
  const reportFirstFramePainted = useCallback(() => {
    if (!imageId || reportedFirstFrameIdRef.current === imageId) return;
    reportedFirstFrameIdRef.current = imageId;
    onFirstFramePainted?.(imageId);
  }, [imageId, onFirstFramePainted]);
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
              {/* 1px Darkroom Lightbox Backlit Slide Glow: skip when 1:1/width-fit overflows all 4 edges */}
              {!isVerticalFlow &&
              backlitGlowEnabled &&
              (baseW <= width + 2 || baseH <= height + 2) ? (
                <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, backlitGlowStyle]}>
                  <BacklitSlideGlow
                    dominantHex={effectiveHex}
                    height={baseH}
                    monochrome={valueCheckMode !== 'off'}
                    width={baseW}
                  />
                </Animated.View>
              ) : null}

              {/* Innermost tight filter wrapper isolates RN 0.81 Fabric implicit overflow:hidden */}
              <View pointerEvents="none" style={[styles.fullImage, valueFilterStyle]}>
                {canShowFallbackThumb && thumbUri ? (
                  <SecureImage
                    allowDownscaling
                    contentFit="contain"
                    onDisplay={reportFirstFramePainted}
                    onError={() => setFailedThumbUri(thumbUri)}
                    onLoad={reportFirstFramePainted}
                    priority={isActive ? 'high' : 'normal'}
                    recyclingKey={`viewer-thumb-fallback-${image.id}-${retryNonce}`}
                    space={space}
                    style={styles.fullImage}
                    transition={0}
                    uri={thumbUri}
                  />
                ) : originalUri ? (
                  <SecureImage
                    allowDownscaling
                    contentFit="contain"
                    decodeTargetSize={safeDecodeSize}
                    onDisplay={reportFirstFramePainted}
                    onError={() => setFailedOriginalUri(originalUri)}
                    onLoad={reportFirstFramePainted}
                    placeholder={thumbUri ? { uri: thumbUri } : undefined}
                    placeholderContentFit="contain"
                    priority={isActive ? 'high' : 'normal'}
                    recyclingKey={`viewer-${image.id}-${retryNonce}`}
                    space={space}
                    style={styles.fullImage}
                    transition={0}
                    uri={originalUri}
                  />
                ) : null}
              </View>
              {isActive && xRayConfig && xRayConfig.mode !== 'off' && (thumbUri || originalUri) ? (
                <ViewerOpticalXRayCanvas
                  config={xRayConfig}
                  height={baseH}
                  imageHeight={image?.height}
                  imageUri={thumbUri || originalUri || ''}
                  imageWidth={image?.width}
                  isFallbackOriginal={!thumbUri}
                  space={space}
                  width={baseW}
                />
              ) : null}
              {compositionGrid !== 'off' ? (
                <ViewerCompositionOverlay
                  height={baseH}
                  mode={compositionGrid}
                  spiralOrientation={spiralOrientation}
                  width={baseW}
                />
              ) : null}
            </Animated.View>
          )}

          {isLoupeVisible && !bothFailed && (originalUri || thumbUri) ? (
            <ViewerPrecisionLoupe
              baseH={baseH}
              baseW={baseW}
              canvasScale={scale}
              decodeTargetSize={safeDecodeSize}
              eyedropperReadout={eyedropperEnabled ? eyedropperReadout : null}
              imageUri={canShowFallbackThumb && thumbUri ? thumbUri : (originalUri ?? thumbUri ?? '')}
              loupeLeft={loupeLeft}
              loupeOpacity={loupeOpacity}
              loupeTop={loupeTop}
              loupeU={loupeU}
              loupeV={loupeV}
              magnificationLabel={loupeMagLabel}
              mirrorXShared={mirrorXShared}
              space={space}
              thumbUri={thumbUri}
              valueFilterStyle={valueFilterStyle}
              visible={isLoupeVisible}
            />
          ) : null}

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
    fontFamily: typography.family.base,
    fontWeight: '600',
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
