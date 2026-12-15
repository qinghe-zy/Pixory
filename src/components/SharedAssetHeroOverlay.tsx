import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import type { PixorySpace } from '../database';
import { computeViewerImageRect } from '../utils/imageViewerMath';
import { SecureImage } from './SecureImage';

export interface HeroSourceRect {
  x: number;
  y: number;
  width: number;
  height: number;
  borderRadius?: number;
  thumbnailUri?: string | null;
  assetWidth?: number | null;
  assetHeight?: number | null;
  dominantHex?: string | null;
}

export interface SharedAssetHeroOverlayProps {
  originRect: HeroSourceRect | null | undefined;
  originOffsetX?: number;
  originOffsetY?: number;
  targetWidth: number;
  targetHeight: number;
  imageWidth?: number | null;
  imageHeight?: number | null;
  uri: string | null | undefined;
  space: PixorySpace;
  /** Shared 0 -> 1 entry progress driven on UI thread (synchronized with darkroom backdrop). */
  entryProgressSV?: SharedValue<number>;
  /** True once underlying ZoomableImageCanvas has painted its first frame (or cached thumb). */
  underlyingReady?: boolean;
  /** Called immediately when Hero reaches destination so the underlying viewer stage reveals behind it. */
  onFlightArrived?: () => void;
  onAnimationComplete?: () => void;
}

const HANDOFF_READY_FAILSAFE_MS = 320;

/**
 * Lightweight GPU-only hero flight overlay:
 * Expands smoothly from the tapped thumbnail rect to the centered viewer frame,
 * waits for the underlying viewer first-frame paint (or 320ms failsafe),
 * then cross-dissolves invisibly with zero black flash.
 */
export function SharedAssetHeroOverlay({
  originRect,
  originOffsetX = 0,
  originOffsetY = 0,
  targetWidth,
  targetHeight,
  imageWidth,
  imageHeight,
  uri,
  space,
  entryProgressSV,
  underlyingReady = true,
  onFlightArrived,
  onAnimationComplete,
}: SharedAssetHeroOverlayProps) {
  const reducedMotion = useReducedMotion();
  // Lock initial thumbnail URI & geometry for the duration of this flight so async SQLite hydration
  // never snaps destination dimensions or restarts image decoding mid-flight.
  const lockedUriRef = useRef<string | null>(originRect?.thumbnailUri ?? uri ?? null);
  const resolvedUri = lockedUriRef.current ?? uri ?? originRect?.thumbnailUri ?? null;
  const [finished, setFinished] = useState(!originRect || !resolvedUri);
  const [flightArrived, setFlightArrived] = useState(false);
  const fadeStartedRef = useRef(false);
  const localProgress = useSharedValue(0);
  const progress = entryProgressSV ?? localProgress;
  const overlayOpacity = useSharedValue(1);
  const originOffsetXSV = useSharedValue(originOffsetX);
  const originOffsetYSV = useSharedValue(originOffsetY);

  useLayoutEffect(() => {
    originOffsetXSV.value = originOffsetX;
    originOffsetYSV.value = originOffsetY;
  }, [originOffsetX, originOffsetXSV, originOffsetY, originOffsetYSV]);

  const lockedDimsRef = useRef<{
    destW: number;
    destH: number;
    destX: number;
    destY: number;
  } | null>(null);
  if (!lockedDimsRef.current) {
    const resolvedImageWidth =
      originRect?.assetWidth && originRect.assetWidth > 0
        ? originRect.assetWidth
        : imageWidth && imageWidth > 0
          ? imageWidth
          : originRect && originRect.width > 0
            ? originRect.width
            : null;
    const resolvedImageHeight =
      originRect?.assetHeight && originRect.assetHeight > 0
        ? originRect.assetHeight
        : imageHeight && imageHeight > 0
          ? imageHeight
          : originRect && originRect.height > 0
            ? originRect.height
            : null;

    // Share the exact pure geometry function with ZoomableImageCanvas so destRect matches 1:1
    const rect = computeViewerImageRect(
      targetWidth,
      targetHeight,
      resolvedImageWidth,
      resolvedImageHeight,
      'contain',
      0,
    );
    lockedDimsRef.current = {
      destW: rect.width,
      destH: rect.height,
      destX: rect.x,
      destY: rect.y,
    };
  }
  const { destW, destH, destX, destY } = lockedDimsRef.current;

  useEffect(() => {
    let active = true;
    const markArrivedOnJs = () => {
      if (!active) return;
      setFlightArrived(true);
      onFlightArrived?.();
    };
    const finishOverlayOnJs = () => {
      if (!active) return;
      setFinished(true);
      onFlightArrived?.();
      onAnimationComplete?.();
    };

    if (reducedMotion || !originRect || !resolvedUri || originRect.width <= 0 || originRect.height <= 0) {
      progress.value = 1;
      finishOverlayOnJs();
      return () => {
        active = false;
      };
    }

    setFinished(false);
    setFlightArrived(false);
    fadeStartedRef.current = false;
    progress.value = 0;
    overlayOpacity.value = 1;

    // Crisp, zero-overshoot pure-GPU cubic ease-out entry (~190ms)
    progress.value = withTiming(
      1,
      { duration: 190, easing: Easing.out(Easing.cubic) },
      (done) => {
        if (done) {
          runOnJS(markArrivedOnJs)();
        } else {
          runOnJS(finishOverlayOnJs)();
        }
      },
    );

    return () => {
      active = false;
      cancelAnimation(progress);
      cancelAnimation(overlayOpacity);
    };
  }, [originRect, reducedMotion]); // Run once per Hero route origin without restarting on full-res upgrade

  // Reveal handoff: only fade Hero away once flight has arrived AND underlying canvas painted (or 320ms failsafe)
  useEffect(() => {
    if (!flightArrived || finished || fadeStartedRef.current) {
      return undefined;
    }
    let active = true;
    const triggerFadeOut = () => {
      if (!active || fadeStartedRef.current) return;
      fadeStartedRef.current = true;
      overlayOpacity.value = withTiming(
        0,
        { duration: 40, easing: Easing.out(Easing.quad) },
        () => {
          runOnJS(setFinished)(true);
          if (onAnimationComplete) {
            runOnJS(onAnimationComplete)();
          }
        },
      );
    };

    if (underlyingReady) {
      triggerFadeOut();
      return () => {
        active = false;
      };
    }

    const failsafe = setTimeout(triggerFadeOut, HANDOFF_READY_FAILSAFE_MS);
    return () => {
      active = false;
      clearTimeout(failsafe);
    };
  }, [finished, flightArrived, onAnimationComplete, overlayOpacity, underlyingReady]);

  // Pure GPU transform animation: container stays fixed at final (destW, destH) so Android
  // performs ZERO Yoga layout passes and ZERO image resampling per frame.
  const safeDestW = Math.max(1, destW);
  const safeDestH = Math.max(1, destH);
  const startScaleX = originRect ? Math.max(0.05, originRect.width / safeDestW) : 1;
  const startScaleY = originRect ? Math.max(0.05, originRect.height / safeDestH) : 1;
  const destCenterX = destX + safeDestW / 2;
  const destCenterY = destY + safeDestH / 2;
  const startCenterX = originRect ? originRect.x + originRect.width / 2 : destCenterX;
  const startCenterY = originRect ? originRect.y + originRect.height / 2 : destCenterY;
  const deltaX = startCenterX - destCenterX;
  const deltaY = startCenterY - destCenterY;

  const imageAnimatedStyle = useAnimatedStyle(() => {
    if (!originRect) {
      return { opacity: 0 };
    }
    const t = progress.value;
    const invT = 1 - t;
    const translateX = (deltaX - originOffsetXSV.value) * invT;
    const translateY = (deltaY - originOffsetYSV.value) * invT;
    const scaleX = startScaleX + (1 - startScaleX) * t;
    const scaleY = startScaleY + (1 - startScaleY) * t;
    const radius = (originRect.borderRadius ?? 8) * invT;
    return {
      borderRadius: Math.max(0, radius),
      transform: [{ translateX }, { translateY }, { scaleX }, { scaleY }],
    };
  }, [deltaX, deltaY, originOffsetXSV, originOffsetYSV, originRect, startScaleX, startScaleY]);

  // Counter-scale inner image so cover-cropped tiles smoothly uncrop to full contain with ZERO aspect squashing
  const innerCounterAspectStyle = useAnimatedStyle(() => {
    const t = progress.value;
    const scaleX = startScaleX + (1 - startScaleX) * t;
    const scaleY = startScaleY + (1 - startScaleY) * t;
    const uniformScale = Math.max(scaleX, scaleY);
    const invScaleX = scaleX > 0.01 ? uniformScale / scaleX : 1;
    const invScaleY = scaleY > 0.01 ? uniformScale / scaleY : 1;
    return {
      transform: [{ scaleX: invScaleX }, { scaleY: invScaleY }],
    };
  }, [startScaleX, startScaleY]);

  const containerStyle = useAnimatedStyle(() => ({
    opacity: overlayOpacity.value,
  }));

  if (finished || !originRect || !resolvedUri) {
    return null;
  }

  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.container, containerStyle]}>
      <Animated.View
        style={[
          styles.heroCard,
          { left: destX, top: destY, width: safeDestW, height: safeDestH },
          imageAnimatedStyle,
        ]}
      >
        <Animated.View style={[styles.heroImage, innerCounterAspectStyle]}>
          <SecureImage
            contentFit="contain"
            space={space}
            style={styles.heroImage}
            transition={0}
            uri={resolvedUri}
          />
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    zIndex: 20,
  },
  heroCard: {
    left: 0,
    overflow: 'hidden',
    position: 'absolute',
    top: 0,
  },
  heroImage: {
    height: '100%',
    width: '100%',
  },
});
