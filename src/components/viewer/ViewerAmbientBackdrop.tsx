import { memo } from 'react';
import { StyleSheet } from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  type SharedValue,
} from 'react-native-reanimated';

import type { ImageListItem } from '../../database';
import { colors } from '../../design/tokens';

export interface ViewerAmbientBackdropProps {
  image?: ImageListItem | null | undefined;
  fallbackDominantHex?: string | null;
  /** 0 = normal resting immersion (100% opaque dead-black #050505); 1 = fully dismissed. */
  dismissProgress: SharedValue<number>;
  /** Optional 0 -> 1 hero entry progress so darkroom fades in smoothly with Spatial Lift. */
  entryProgress?: SharedValue<number>;
}

/**
 * Pure dead-black (#050505) museum darkroom canvas:
 * - Replaces full-screen blurred/tinted fog with true obsidian black so OLED screens stay pure
 *   while per-artwork `BacklitSlideGlow` handles the restrained 1px slide-table perimeter halo.
 * - Fades cleanly on entry lift & dismiss drag to reveal the live underlying gallery.
 */
export const ViewerAmbientBackdrop = memo(function ViewerAmbientBackdrop({
  dismissProgress,
  entryProgress,
}: ViewerAmbientBackdropProps) {
  const containerAnimatedStyle = useAnimatedStyle(() => {
    const dismissOpacity = interpolate(
      dismissProgress.value,
      [0, 0.85, 1],
      [1, 0.12, 0],
      Extrapolation.CLAMP,
    );
    const entryOpacity = entryProgress
      ? interpolate(entryProgress.value, [0, 0.65, 1], [0, 0.94, 1], Extrapolation.CLAMP)
      : 1;
    return {
      opacity: dismissOpacity * entryOpacity,
    };
  });

  return (
    <Animated.View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, styles.container, containerAnimatedStyle]}
    />
  );
});

const styles = StyleSheet.create({
  container: {
    backgroundColor: colors.gallery.darkroomObsidian, // Dead-black #050505 darkroom obsidian
    overflow: 'hidden',
  },
});
