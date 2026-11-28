import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import type { PixorySpace } from '../database';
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
  targetWidth: number;
  targetHeight: number;
  imageWidth?: number | null;
  imageHeight?: number | null;
  uri: string | null | undefined;
  space: PixorySpace;
  onAnimationComplete?: () => void;
}

/**
 * Lightweight GPU-only hero flight overlay:
 * Expands smoothly from the tapped thumbnail rect to the centered viewer frame,
 * then hands off invisibly to the zoomable reader without blocking taps.
 */
export function SharedAssetHeroOverlay({
  originRect,
  targetWidth,
  targetHeight,
  imageWidth,
  imageHeight,
  uri,
  space,
  onAnimationComplete,
}: SharedAssetHeroOverlayProps) {
  const reducedMotion = useReducedMotion();
  const resolvedUri = uri ?? originRect?.thumbnailUri ?? null;
  const [finished, setFinished] = useState(!originRect || !resolvedUri);
  const progress = useSharedValue(0);
  const overlayOpacity = useSharedValue(1);

  const resolvedImageWidth =
    imageWidth && imageWidth > 0 ? imageWidth : originRect?.assetWidth ?? null;
  const resolvedImageHeight =
    imageHeight && imageHeight > 0 ? imageHeight : originRect?.assetHeight ?? null;

  const aspect =
    resolvedImageWidth && resolvedImageHeight && resolvedImageWidth > 0 && resolvedImageHeight > 0
      ? resolvedImageWidth / resolvedImageHeight
      : originRect && originRect.height > 0
        ? originRect.width / originRect.height
        : 1;

  let destW = targetWidth;
  let destH = destW / aspect;
  if (destH > targetHeight) {
    destH = targetHeight;
    destW = destH * aspect;
  }
  const destX = (targetWidth - destW) / 2;
  const destY = (targetHeight - destH) / 2;

  useEffect(() => {
    let active = true;
    const notifyArrivalOnJs = () => {
      if (!active) return;
      onAnimationComplete?.();
    };
    const finishOverlayOnJs = () => {
      if (!active) return;
      setFinished(true);
      onAnimationComplete?.();
    };

    if (reducedMotion || !originRect || !resolvedUri || originRect.width <= 0 || originRect.height <= 0) {
      finishOverlayOnJs();
      return () => {
        active = false;
      };
    }

    setFinished(false);
    progress.value = 0;
    overlayOpacity.value = 1;

    progress.value = withSpring(
      1,
      { damping: 24, stiffness: 280, mass: 0.85 },
      (done) => {
        if (done) {
          // Reveal the underlying viewer stage BEFORE fading out the Hero overlay
          // so the artwork crossfades smoothly with zero 90ms blank dip.
          runOnJS(notifyArrivalOnJs)();
          overlayOpacity.value = withTiming(
            0,
            { duration: 90, easing: Easing.out(Easing.quad) },
            () => {
              runOnJS(finishOverlayOnJs)();
            },
          );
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

  const imageAnimatedStyle = useAnimatedStyle(() => {
    if (!originRect) {
      return { opacity: 0 };
    }
    const t = progress.value;
    const width = originRect.width + (destW - originRect.width) * t;
    const height = originRect.height + (destH - originRect.height) * t;
    const translateX = originRect.x + (destX - originRect.x) * t;
    const translateY = originRect.y + (destY - originRect.y) * t;
    const radius = (originRect.borderRadius ?? 8) * (1 - t);
    return {
      width,
      height,
      borderRadius: Math.max(0, radius),
      transform: [{ translateX }, { translateY }],
    };
  });

  const containerStyle = useAnimatedStyle(() => ({
    opacity: overlayOpacity.value,
  }));

  if (finished || !originRect || !resolvedUri) {
    return null;
  }

  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.container, containerStyle]}>
      <Animated.View style={[styles.heroCard, imageAnimatedStyle]}>
        <SecureImage contentFit="cover" space={space} style={styles.heroImage} uri={resolvedUri} />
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
