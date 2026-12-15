import { LinearGradient } from 'expo-linear-gradient';
import { memo, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

export interface ZineChromaticOrbProps {
  /** Matches `paperDotInner` 12dp diameter so all 4 bottom-bar paper dots share identical scale. */
  size?: number;
  borderColor: string;
  /** Runs subtle mother-of-pearl rotation + specular shimmer ONLY while visible & route-focused. */
  active: boolean;
}

/**
 * Refined 12dp shimmering mineral mother-of-pearl chromatic orb for the Zine bottom bar:
 * - Zero rainbow neon; uses restrained archival mineral pigments (`champagne -> blush -> sage -> mist -> dusk -> ochre`).
 * - Appearance NEVER mutates with pool size (1 color vs 10 colors keeps the exact luminous orb look).
 * - Automatically pauses infinite loops when modal closes or route suspends beneath ImageViewerScreen.
 */
export const ZineChromaticOrb = memo(function ZineChromaticOrb({
  size = 12,
  borderColor,
  active,
}: ZineChromaticOrbProps) {
  const reducedMotion = useReducedMotion();
  const spinDegSV = useSharedValue(0);
  const glintPhaseSV = useSharedValue(0);

  useEffect(() => {
    if (!active || reducedMotion) {
      cancelAnimation(spinDegSV);
      cancelAnimation(glintPhaseSV);
      spinDegSV.value = 24;
      glintPhaseSV.value = 0.35;
      return;
    }

    spinDegSV.value = 0;
    spinDegSV.value = withRepeat(
      withTiming(360, { duration: 5200, easing: Easing.linear }),
      -1,
      false,
    );

    glintPhaseSV.value = 0;
    glintPhaseSV.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 1150, easing: Easing.inOut(Easing.cubic) }),
        withTiming(1, { duration: 450 }),
        withTiming(0, { duration: 1200, easing: Easing.inOut(Easing.cubic) }),
      ),
      -1,
      false,
    );

    return () => {
      cancelAnimation(spinDegSV);
      cancelAnimation(glintPhaseSV);
    };
  }, [active, glintPhaseSV, reducedMotion, spinDegSV]);

  const pigmentSpinStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${spinDegSV.value}deg` }, { scale: 1.55 }],
  }));

  const specularSweepStyle = useAnimatedStyle(() => ({
    opacity: interpolate(glintPhaseSV.value, [0, 0.45, 0.55, 1], [0.1, 0.95, 0.95, 0.1]),
    transform: [
      { translateX: interpolate(glintPhaseSV.value, [0, 1], [-size * 1.05, size * 1.05]) },
      { translateY: interpolate(glintPhaseSV.value, [0, 1], [-size * 0.45, size * 0.45]) },
      { rotate: '-34deg' },
    ],
  }));

  const rimGlowStyle = useAnimatedStyle(() => ({
    opacity: interpolate(glintPhaseSV.value, [0, 0.5, 1], [0.45, 0.92, 0.45]),
  }));

  return (
    <View
      pointerEvents="none"
      style={[
        styles.orbShell,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          borderColor,
        },
      ]}
    >
      <Animated.View style={[StyleSheet.absoluteFill, pigmentSpinStyle]}>
        <LinearGradient
          colors={['#F8E6C8', '#E8A89A', '#9BC7B8', '#7FA8D4', '#8B7EB8', '#F5DDA9']}
          end={{ x: 1, y: 1 }}
          locations={[0, 0.2, 0.42, 0.64, 0.84, 1]}
          start={{ x: 0, y: 0 }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>

      {/* Crisp pearlescent specular glint sweep */}
      <Animated.View style={[styles.glintStrip, specularSweepStyle]}>
        <LinearGradient
          colors={['rgba(255,255,255,0)', 'rgba(255,255,255,0.92)', 'rgba(255,255,255,0)']}
          end={{ x: 1, y: 0.5 }}
          start={{ x: 0, y: 0.5 }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>

      {/* Subtle breathing inner pearl rim sheen */}
      <Animated.View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          styles.innerRimSheen,
          { borderRadius: size / 2 },
          rimGlowStyle,
        ]}
      />

      {/* Crisp top-left jewel catchlight */}
      <View pointerEvents="none" style={styles.gemPinpoint} />
    </View>
  );
});

const styles = StyleSheet.create({
  orbShell: {
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    position: 'relative',
  },
  glintStrip: {
    bottom: -4,
    left: 4,
    position: 'absolute',
    top: -4,
    width: 3.5,
  },
  innerRimSheen: {
    borderColor: 'rgba(255, 255, 255, 0.52)',
    borderWidth: 0.75,
  },
  gemPinpoint: {
    backgroundColor: 'rgba(255, 255, 255, 0.88)',
    borderRadius: 99,
    height: 2.2,
    left: 2.4,
    position: 'absolute',
    top: 2,
    width: 2.2,
  },
});
