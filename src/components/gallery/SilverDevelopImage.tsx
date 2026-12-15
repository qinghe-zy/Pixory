import * as Haptics from 'expo-haptics';
import { memo, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import type { PixorySpace } from '../../database';
import { typography } from '../../design/tokens';
import { SecureImage } from '../SecureImage';

export interface SilverDevelopImageProps {
  uri: string;
  space: PixorySpace;
  active: boolean;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
}

const DEVELOP_DURATION_MS = 1200;

/**
 * Restrained silver-gelatin darkroom develop reveal:
 * - On entering viewport, emerges over 1.2s from high-contrast darkroom silver veil into true color.
 * - Single tap fixes immediately (or opens full viewer once developed); long press holds silver proof view.
 * - Zero scratch-off gimmicks; honors system reduced-motion setting.
 */
export const SilverDevelopImage = memo(function SilverDevelopImage({
  uri,
  space,
  active,
  style,
  onPress,
}: SilverDevelopImageProps) {
  const reducedMotion = useReducedMotion();
  const progress = useSharedValue(reducedMotion ? 1 : 0);
  const [developed, setDeveloped] = useState(Boolean(reducedMotion));
  const holdingProofRef = useRef(false);

  useEffect(() => {
    if (!active) {
      if (!reducedMotion) {
        progress.value = 0;
        setDeveloped(false);
      }
      return;
    }

    if (reducedMotion) {
      progress.value = 1;
      setDeveloped(true);
      return;
    }

    progress.value = 0;
    setDeveloped(false);
    progress.value = withTiming(1, {
      duration: DEVELOP_DURATION_MS,
      easing: Easing.bezier(0.22, 1, 0.36, 1),
    });

    const timer = setTimeout(() => {
      setDeveloped(true);
    }, DEVELOP_DURATION_MS);

    return () => clearTimeout(timer);
  }, [active, progress, reducedMotion, uri]);

  const imageAnimatedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 0.35, 1], [0.22, 0.72, 1]),
    transform: [{ scale: interpolate(progress.value, [0, 1], [1.016, 1]) }],
  }));

  const silverBathVeilStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 0.5, 1], [0.78, 0.32, 0]),
  }));

  const handlePress = () => {
    if (!developed) {
      progress.value = withTiming(1, { duration: 220 });
      setDeveloped(true);
      void Haptics.selectionAsync().catch(() => undefined);
      return;
    }
    onPress?.();
  };

  return (
    <Pressable
      onLongPress={() => {
        void Haptics.selectionAsync().catch(() => undefined);
        holdingProofRef.current = true;
        progress.value = withTiming(0.18, { duration: 180 });
      }}
      onPress={handlePress}
      onPressOut={() => {
        if (holdingProofRef.current) {
          holdingProofRef.current = false;
          progress.value = withTiming(1, { duration: 360 });
        }
      }}
      style={[styles.container, style]}
    >
      <Animated.View style={[StyleSheet.absoluteFill, imageAnimatedStyle]}>
        <SecureImage
          contentFit="contain"
          priority="high"
          space={space}
          style={StyleSheet.absoluteFill}
          uri={uri}
        />
      </Animated.View>

      {/* Silver-halide chemical bath veil dissolving over 1.2s */}
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, styles.silverVeil, silverBathVeilStyle]}
      />

      {!developed ? (
        <View pointerEvents="none" style={styles.developingBadge}>
          <Text style={styles.developingText}>DEVELOPING</Text>
        </View>
      ) : null}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  container: {
    backgroundColor: '#0A0A0C',
    overflow: 'hidden',
    position: 'relative',
  },
  silverVeil: {
    backgroundColor: '#1B1C20',
  },
  developingBadge: {
    bottom: 12,
    left: 12,
    position: 'absolute',
  },
  developingText: {
    ...typography.textStyles.galleryMono,
    color: 'rgba(244, 244, 242, 0.48)',
    fontSize: 9.5,
    letterSpacing: 1.4,
  },
});
