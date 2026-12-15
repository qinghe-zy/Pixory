import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';
import { StyleSheet } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  runOnJS,
  runOnUI,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import type { HeroSourceRect } from '../SharedAssetHeroOverlay';

export interface ViewerDismissGestureHandle {
  triggerAnimatedDismiss: () => void;
}

export interface ViewerDismissGestureLayerProps {
  children: ReactNode;
  width: number;
  height: number;
  /** Displayed `contain` width/height of the current active artwork for accurate return-flight scaling. */
  activeBaseWidth: number;
  activeBaseHeight: number;
  isVerticalContinuous: boolean;
  effectiveLandscape: boolean;
  isSheetOpen: boolean;
  isSettingsOpen: boolean;
  isReferenceLocked?: boolean;
  canFlyBackToHero: boolean;
  cachedReturnRect: SharedValue<HeroSourceRect | null>;
  heroHiddenAssetIdSV?: SharedValue<number> | null;
  isZoomedShared: SharedValue<boolean>;
  isPinchingShared: SharedValue<boolean>;
  isLoupeActiveShared?: SharedValue<boolean>;
  atTopBoundary: SharedValue<boolean>;
  atBottomBoundary: SharedValue<boolean>;
  dismissProgress: SharedValue<number>;
  stageScale?: SharedValue<number>;
  onDismissDragStart: (shouldHideHeroTile?: boolean) => void;
  onDismissCancelled: () => void;
  onDismissComplete: () => void;
  onOpenSheet: () => void;
  onCloseSheet: () => void;
}

const DISMISS_DISTANCE_THRESHOLD = 95;
const DISMISS_VELOCITY_THRESHOLD = 720;
const SHEET_SWIPE_DISTANCE_THRESHOLD = 62;
const SHEET_SWIPE_VELOCITY_THRESHOLD = 520;
const DISMISS_SAFETY_TIMEOUT_MS = 480;
const HERO_ASPECT_DIVERGENCE_THRESHOLD = 1.5;

/**
 * Bidirectional 2D physics dismiss & swipe-up curation sheet orchestrator:
 * - Automatically disabled in `vertical-continuous` mode so vertical flow never collides.
 * - Uses RNGH v2 `.manualActivation(true)` with `activeMode` latch: once activated, subsequent
 *   2D touch frames never abort or overwrite the active drag mode.
 * - Executes Hero return flight directly on the UI thread with velocity inheritance and accurate
 *   `(activeBaseWidth, activeBaseHeight)` scale mapping + guarded fallback timer (zero deadlock).
 */
export const ViewerDismissGestureLayer = memo(
  forwardRef<ViewerDismissGestureHandle, ViewerDismissGestureLayerProps>(
    function ViewerDismissGestureLayer(
      {
        children,
        width,
        height,
        activeBaseWidth,
        activeBaseHeight,
        isVerticalContinuous,
        effectiveLandscape,
        isSheetOpen,
        isSettingsOpen,
        isReferenceLocked = false,
        canFlyBackToHero,
        cachedReturnRect,
        heroHiddenAssetIdSV = null,
        isZoomedShared,
        isPinchingShared,
        isLoupeActiveShared,
        atTopBoundary,
        atBottomBoundary,
        dismissProgress,
        stageScale: externalStageScale,
        onDismissDragStart,
        onDismissCancelled,
        onDismissComplete,
        onOpenSheet,
        onCloseSheet,
      },
      ref,
    ) {
      const reducedMotion = useReducedMotion();
      const stageTranslateX = useSharedValue(0);
      const stageTranslateY = useSharedValue(0);
      const internalStageScale = useSharedValue(1);
      const stageScale = externalStageScale ?? internalStageScale;
      const stageOpacity = useSharedValue(1);
      const heightShared = useSharedValue(Math.max(1, height));
      const touchStartX = useSharedValue(0);
      const touchStartY = useSharedValue(0);
      const activeMode = useSharedValue<'none' | 'dismiss' | 'sheet'>('none');
      const isDismissingShared = useSharedValue(false);

      useEffect(() => {
        heightShared.value = Math.max(1, height);
      }, [height, heightShared]);

      const isDismissingRef = useRef(false);
      const isGestureActiveRef = useRef(false);
      const hasMountedSheetEffectRef = useRef(false);
      const dismissSafetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

      const onDismissCompleteRef = useRef(onDismissComplete);
      onDismissCompleteRef.current = onDismissComplete;
      const onDismissDragStartRef = useRef(onDismissDragStart);
      onDismissDragStartRef.current = onDismissDragStart;
      const onDismissCancelledRef = useRef(onDismissCancelled);
      onDismissCancelledRef.current = onDismissCancelled;
      const onOpenSheetRef = useRef(onOpenSheet);
      onOpenSheetRef.current = onOpenSheet;
      const onCloseSheetRef = useRef(onCloseSheet);
      onCloseSheetRef.current = onCloseSheet;

      const clearSafetyTimer = useCallback(() => {
        if (dismissSafetyTimerRef.current) {
          clearTimeout(dismissSafetyTimerRef.current);
          dismissSafetyTimerRef.current = null;
        }
      }, []);

      useEffect(() => {
        return () => {
          clearSafetyTimer();
        };
      }, [clearSafetyTimer]);

      const finishDismissJS = useCallback(() => {
        clearSafetyTimer();
        if (!isDismissingRef.current) {
          return;
        }
        isDismissingRef.current = false;
        onDismissCompleteRef.current();
      }, [clearSafetyTimer]);

      const armDismissJS = useCallback(
        (shouldNotifyDragStart: boolean, shouldHideHeroTile: boolean) => {
          if (isDismissingRef.current) {
            return;
          }
          isDismissingRef.current = true;
          if (shouldNotifyDragStart) {
            onDismissDragStartRef.current(shouldHideHeroTile);
          }
          clearSafetyTimer();
          dismissSafetyTimerRef.current = setTimeout(() => {
            finishDismissJS();
          }, DISMISS_SAFETY_TIMEOUT_MS);
        },
        [clearSafetyTimer, finishDismissJS],
      );

      const notifyDragStartJS = useCallback((shouldHideHeroTile: boolean) => {
        onDismissDragStartRef.current(shouldHideHeroTile);
      }, []);

      const notifyCancelledJS = useCallback(() => {
        onDismissCancelledRef.current();
      }, []);

      const notifyOpenSheetJS = useCallback(() => {
        onOpenSheetRef.current();
      }, []);

      const notifyCloseSheetJS = useCallback(() => {
        onCloseSheetRef.current();
      }, []);

      const setGestureActiveJS = useCallback((active: boolean) => {
        isGestureActiveRef.current = active;
      }, []);

      const runDismissFlightWorklet = useCallback(
        (vx: number, vy: number, fromGesture: boolean) => {
          'worklet';
          if (isDismissingShared.value) {
            return;
          }
          isDismissingShared.value = true;

          const targetRect = cachedReturnRect.value;
          const safeW = Math.max(1, width);
          const safeH = Math.max(1, height);
          const safeBaseW = Math.max(1, activeBaseWidth);
          const safeBaseH = Math.max(1, activeBaseHeight);

          const hasValidTargetRect =
            targetRect !== null &&
            targetRect.width > 0 &&
            targetRect.height > 0;
          const artAspect = safeBaseW / safeBaseH;
          const tileAspect = hasValidTargetRect
            ? targetRect.width / targetRect.height
            : artAspect;
          const aspectDivergence =
            artAspect > 0 && tileAspect > 0
              ? Math.max(artAspect / tileAspect, tileAspect / artAspect)
              : 1;
          const canUseHeroSlotFlight =
            !reducedMotion &&
            canFlyBackToHero &&
            hasValidTargetRect &&
            aspectDivergence <= HERO_ASPECT_DIVERGENCE_THRESHOLD;

          runOnJS(armDismissJS)(!fromGesture, canUseHeroSlotFlight);

          if (canUseHeroSlotFlight && targetRect) {
            const destCenterX = targetRect.x + targetRect.width / 2;
            const destCenterY = targetRect.y + targetRect.height / 2;
            const destTranslateX = destCenterX - safeW / 2;
            const destTranslateY = destCenterY - safeH / 2;
            const destScale = Math.max(
              0.12,
              Math.min(1, Math.max(targetRect.width / safeBaseW, targetRect.height / safeBaseH)),
            );

            dismissProgress.value = withTiming(1, {
              duration: 210,
              easing: Easing.out(Easing.quad),
            });

            const distX = Math.abs(destTranslateX - stageTranslateX.value);
            const distY = Math.abs(destTranslateY - stageTranslateY.value);
            const distScale = Math.abs(destScale - stageScale.value) * Math.min(safeW, safeH) * 0.5;
            const completeOnScale = distScale >= distX && distScale >= distY;
            const completeOnX = !completeOnScale && distX >= distY;
            const completeOnY = !completeOnScale && !completeOnX;

            const onArrival = () => {
              'worklet';
              // Reveal the real gallery tile directly on UI thread (0-frame handoff)
              // before crossfading the dismissed stage out over 40ms.
              if (heroHiddenAssetIdSV) {
                heroHiddenAssetIdSV.value = -1;
              }
              stageOpacity.value = withTiming(
                0,
                { duration: 40, easing: Easing.out(Easing.quad) },
                () => {
                  runOnJS(finishDismissJS)();
                },
              );
            };

            stageTranslateX.value = withSpring(
              destTranslateX,
              { damping: 26, stiffness: 310, mass: 0.72, velocity: vx },
              completeOnX ? onArrival : undefined,
            );
            stageTranslateY.value = withSpring(
              destTranslateY,
              { damping: 26, stiffness: 310, mass: 0.72, velocity: vy },
              completeOnY ? onArrival : undefined,
            );
            stageScale.value = withSpring(
              destScale,
              { damping: 26, stiffness: 310, mass: 0.72 },
              completeOnScale ? onArrival : undefined,
            );
            return;
          }

          // Clean centered shrink-fade fallback (orientation changed, similar sub-session,
          // off-page target, or cropped tile aspect divergence > 1.5x to avoid neighbor bleed).
          if (heroHiddenAssetIdSV) {
            heroHiddenAssetIdSV.value = -1;
          }
          const duration = reducedMotion ? 90 : 145;
          dismissProgress.value = withTiming(1, {
            duration,
            easing: Easing.out(Easing.quad),
          });
          stageScale.value = withTiming(reducedMotion ? 1 : 0.9, {
            duration,
            easing: Easing.out(Easing.cubic),
          });
          stageOpacity.value = withTiming(
            0,
            { duration, easing: Easing.out(Easing.quad) },
            () => {
              runOnJS(finishDismissJS)();
            },
          );
        },
        [
          activeBaseHeight,
          activeBaseWidth,
          armDismissJS,
          cachedReturnRect,
          canFlyBackToHero,
          dismissProgress,
          finishDismissJS,
          height,
          heroHiddenAssetIdSV,
          isDismissingShared,
          reducedMotion,
          stageOpacity,
          stageScale,
          stageTranslateX,
          stageTranslateY,
          width,
        ],
      );

      // Animate stage push-up when Curation Sheet opens/closes in portrait (skip vertical push in landscape side-drawer)
      useEffect(() => {
        if (isDismissingRef.current || isGestureActiveRef.current) {
          return;
        }
        if (!hasMountedSheetEffectRef.current) {
          hasMountedSheetEffectRef.current = true;
          if (!isSheetOpen) {
            return;
          }
        }
        const pushUpY = isSheetOpen && !effectiveLandscape ? -Math.round(heightShared.value * 0.17) : 0;
        const targetScale = isSheetOpen && !effectiveLandscape ? 0.74 : 1;
        if (reducedMotion) {
          stageTranslateX.value = 0;
          stageTranslateY.value = pushUpY;
          stageScale.value = targetScale;
          dismissProgress.value = 0;
        } else {
          stageTranslateX.value = withSpring(0, { damping: 24, stiffness: 280 });
          stageTranslateY.value = withSpring(pushUpY, { damping: 24, stiffness: 280 });
          stageScale.value = withSpring(targetScale, { damping: 24, stiffness: 280 });
          dismissProgress.value = withTiming(0, { duration: 160 });
        }
      }, [
        dismissProgress,
        effectiveLandscape,
        heightShared,
        isSheetOpen,
        reducedMotion,
        stageScale,
        stageTranslateX,
        stageTranslateY,
      ]);

      useImperativeHandle(
        ref,
        () => ({
          triggerAnimatedDismiss: () => {
            if (isSheetOpen) {
              notifyCloseSheetJS();
              return;
            }
            runOnUI(runDismissFlightWorklet)(0, 0, false);
          },
        }),
        [isSheetOpen, notifyCloseSheetJS, runDismissFlightWorklet],
      );

      const panGesture = useMemo(() => {
        const enabled =
          !isVerticalContinuous && !isSettingsOpen && !isSheetOpen && !isReferenceLocked;

        return Gesture.Pan()
          .enabled(enabled)
          .manualActivation(true)
          .onTouchesDown((e, state) => {
            'worklet';
            if (
              !enabled ||
              isDismissingShared.value ||
              e.numberOfTouches !== 1 ||
              isZoomedShared.value ||
              isPinchingShared.value ||
              Boolean(isLoupeActiveShared?.value)
            ) {
              state.fail();
              return;
            }
            const t = e.allTouches[0];
            if (!t) {
              state.fail();
              return;
            }
            touchStartX.value = t.x;
            touchStartY.value = t.y;
            activeMode.value = 'none';
          })
          .onTouchesMove((e, state) => {
            'worklet';
            if (isLoupeActiveShared?.value) {
              activeMode.value = 'none';
              state.fail();
              return;
            }
            if (
              e.numberOfTouches !== 1 ||
              isZoomedShared.value ||
              isPinchingShared.value ||
              isDismissingShared.value
            ) {
              if (activeMode.value !== 'none') {
                state.end();
              } else {
                state.fail();
              }
              return;
            }
            // Latch: once activated as 'dismiss' or 'sheet', never abort on sideways/reverse motion
            if (activeMode.value !== 'none') {
              return;
            }
            const t = e.allTouches[0];
            if (!t) {
              state.fail();
              return;
            }
            const dx = t.x - touchStartX.value;
            const dy = t.y - touchStartY.value;
            const absDx = Math.abs(dx);
            const absDy = Math.abs(dy);

            // Horizontal swipes belong strictly to the horizontal Pager
            if (absDx > 12 && absDx > absDy * 1.15) {
              state.fail();
              return;
            }

            if (dy > 16 && absDy > absDx * 1.2 && atTopBoundary.value) {
              activeMode.value = 'dismiss';
              state.activate();
              return;
            }

            if (dy < -18 && absDy > absDx * 1.2 && atBottomBoundary.value) {
              activeMode.value = 'sheet';
              state.activate();
              return;
            }
          })
          .onStart(() => {
            'worklet';
            if (activeMode.value !== 'none') {
              runOnJS(setGestureActiveJS)(true);
            }
            if (activeMode.value === 'dismiss') {
              const targetRect = cachedReturnRect.value;
              const safeBaseW = Math.max(1, activeBaseWidth);
              const safeBaseH = Math.max(1, activeBaseHeight);
              const hasValidRect =
                targetRect !== null && targetRect.width > 0 && targetRect.height > 0;
              const artAspect = safeBaseW / safeBaseH;
              const tileAspect = hasValidRect ? targetRect.width / targetRect.height : artAspect;
              const divergence =
                artAspect > 0 && tileAspect > 0
                  ? Math.max(artAspect / tileAspect, tileAspect / artAspect)
                  : 1;
              const shouldHideHeroTile =
                !reducedMotion &&
                canFlyBackToHero &&
                hasValidRect &&
                divergence <= HERO_ASPECT_DIVERGENCE_THRESHOLD;
              runOnJS(notifyDragStartJS)(shouldHideHeroTile);
            }
          })
          .onUpdate((e) => {
            'worklet';
            if (isDismissingShared.value) {
              return;
            }
            if (activeMode.value === 'dismiss') {
              const safeH = heightShared.value;
              const dy = Math.max(-40, e.translationY);
              const progress = Math.max(0, Math.min(1, dy / (safeH * 0.42)));
              stageTranslateX.value = e.translationX;
              stageTranslateY.value = dy;
              stageScale.value = Math.max(0.58, 1 - progress * 0.34);
              dismissProgress.value = progress;
            } else if (activeMode.value === 'sheet') {
              const safeH = heightShared.value;
              const pullUp = Math.min(0, Math.max(-safeH * 0.24, e.translationY));
              const ratio = Math.min(1, Math.abs(pullUp) / (safeH * 0.22));
              stageTranslateY.value = pullUp * 0.65;
              stageScale.value = 1 - ratio * 0.16;
            }
          })
          .onEnd((e) => {
            'worklet';
            runOnJS(setGestureActiveJS)(false);
            if (isDismissingShared.value) {
              return;
            }
            if (activeMode.value === 'dismiss') {
              const distance = Math.hypot(e.translationX, Math.max(0, e.translationY));
              const speed = Math.hypot(e.velocityX, Math.max(0, e.velocityY));
              const shouldDismiss =
                e.translationY > DISMISS_DISTANCE_THRESHOLD ||
                (e.translationY > 36 && e.velocityY > DISMISS_VELOCITY_THRESHOLD) ||
                (distance > 120 && speed > 850 && e.translationY > 18);

              if (shouldDismiss) {
                runDismissFlightWorklet(e.velocityX, e.velocityY, true);
              } else {
                stageTranslateX.value = withSpring(0, { damping: 24, stiffness: 280 });
                stageTranslateY.value = withSpring(0, { damping: 24, stiffness: 280 });
                stageScale.value = withSpring(1, { damping: 24, stiffness: 280 });
                dismissProgress.value = withTiming(0, { duration: 180 }, (finished) => {
                  if (finished) {
                    if (heroHiddenAssetIdSV) {
                      heroHiddenAssetIdSV.value = -1;
                    }
                    runOnJS(notifyCancelledJS)();
                  }
                });
              }
            } else if (activeMode.value === 'sheet') {
              const shouldOpenSheet =
                e.translationY < -SHEET_SWIPE_DISTANCE_THRESHOLD ||
                e.velocityY < -SHEET_SWIPE_VELOCITY_THRESHOLD;
              if (shouldOpenSheet) {
                runOnJS(notifyOpenSheetJS)();
              } else {
                stageTranslateY.value = withSpring(0, { damping: 24, stiffness: 280 });
                stageScale.value = withSpring(1, { damping: 24, stiffness: 280 });
              }
            }
            activeMode.value = 'none';
          })
          .onFinalize((_, success) => {
            'worklet';
            runOnJS(setGestureActiveJS)(false);
            if (!success && !isDismissingShared.value) {
              if (activeMode.value === 'dismiss') {
                stageTranslateX.value = withSpring(0, { damping: 24, stiffness: 280 });
                stageTranslateY.value = withSpring(0, { damping: 24, stiffness: 280 });
                stageScale.value = withSpring(1, { damping: 24, stiffness: 280 });
                dismissProgress.value = withTiming(0, { duration: 160 }, (finished) => {
                  if (finished) {
                    if (heroHiddenAssetIdSV) {
                      heroHiddenAssetIdSV.value = -1;
                    }
                    runOnJS(notifyCancelledJS)();
                  }
                });
              } else if (activeMode.value === 'sheet') {
                stageTranslateY.value = withSpring(0, { damping: 24, stiffness: 280 });
                stageScale.value = withSpring(1, { damping: 24, stiffness: 280 });
              }
              activeMode.value = 'none';
            }
          });
      }, [
        activeBaseHeight,
        activeBaseWidth,
        activeMode,
        atBottomBoundary,
        atTopBoundary,
        cachedReturnRect,
        canFlyBackToHero,
        dismissProgress,
        heightShared,
        heroHiddenAssetIdSV,
        isDismissingShared,
        isLoupeActiveShared,
        isPinchingShared,
        isReferenceLocked,
        isSettingsOpen,
        isSheetOpen,
        isVerticalContinuous,
        isZoomedShared,
        notifyCancelledJS,
        notifyDragStartJS,
        notifyOpenSheetJS,
        reducedMotion,
        runDismissFlightWorklet,
        setGestureActiveJS,
        stageScale,
        stageTranslateX,
        stageTranslateY,
        touchStartX,
        touchStartY,
      ]);

      const stageAnimatedStyle = useAnimatedStyle(() => ({
        opacity: stageOpacity.value,
        transform: [
          { translateX: stageTranslateX.value },
          { translateY: stageTranslateY.value },
          { scale: stageScale.value },
        ],
      }));

      return (
        <GestureDetector gesture={panGesture}>
          <Animated.View style={[styles.stage, stageAnimatedStyle]}>
            {children}
          </Animated.View>
        </GestureDetector>
      );
    },
  ),
);

const styles = StyleSheet.create({
  stage: {
    flex: 1,
  },
});
