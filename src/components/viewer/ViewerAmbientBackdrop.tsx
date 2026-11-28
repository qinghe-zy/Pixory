import { LinearGradient } from 'expo-linear-gradient';
import { memo, useMemo } from 'react';
import { StyleSheet } from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  type SharedValue,
} from 'react-native-reanimated';

import type { ImageListItem } from '../../database';
import { buildAmbientGradientColors } from '../../services/imagePaletteService';

export interface ViewerAmbientBackdropProps {
  image: ImageListItem | null | undefined;
  fallbackDominantHex?: string | null;
  /** 0 = normal resting immersion (100% opaque to block Android overdraw); 1 = fully dismissed. */
  dismissProgress: SharedValue<number>;
}

/**
 * GPU-safe museum darkroom ambient backdrop:
 * - Synchronous zero-blur LinearGradient derived directly from dominantHex (zero post-arrival color flash).
 * - Matches each page's per-page ambient backdrop during dismiss handoff while fading to reveal the waterfall.
 */
export const ViewerAmbientBackdrop = memo(function ViewerAmbientBackdrop({
  image,
  fallbackDominantHex = null,
  dismissProgress,
}: ViewerAmbientBackdropProps) {
  const effectiveHex = image?.dominantHex ?? fallbackDominantHex;

  const gradientColors = useMemo(
    () => buildAmbientGradientColors(effectiveHex),
    [effectiveHex],
  );

  const containerAnimatedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(dismissProgress.value, [0, 0.85, 1], [1, 0.12, 0], Extrapolation.CLAMP),
  }));

  return (
    <Animated.View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, styles.container, containerAnimatedStyle]}
    >
      <LinearGradient
        colors={gradientColors}
        end={{ x: 0.5, y: 1 }}
        locations={[0, 0.48, 1]}
        start={{ x: 0.5, y: 0 }}
        style={StyleSheet.absoluteFill}
      />
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  container: {
    backgroundColor: '#090B10', // Darkroom obsidian base
    overflow: 'hidden',
  },
});
