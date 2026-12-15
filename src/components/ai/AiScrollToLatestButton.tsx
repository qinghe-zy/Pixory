import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import Reanimated, {
  cancelAnimation,
  Easing as ReanimatedEasing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { metrics, radius, shadows, spacing, typography } from '../../design/tokens';
import { aiLightColors } from './aiLightTheme';

const BUTTON_SIZE = metrics.scrollToLatestVisualSize;
const ICON_SIZE = metrics.scrollToLatestGlyphSize;
const DOT_SIZE = metrics.scrollToLatestDotSize;

interface AiScrollToLatestButtonProps {
  bottomOffset: number;
  generating: boolean;
  hasBufferedUpdates?: boolean;
  visible: boolean;
  onPress: () => void;
}

export function AiScrollToLatestButton({
  bottomOffset,
  generating,
  hasBufferedUpdates = false,
  visible,
  onPress,
}: AiScrollToLatestButtonProps) {
  const opacity = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const [mounted, setMounted] = useState(visible);
  const pulse = useSharedValue(0);
  const arrowBounce = useSharedValue(0);
  const reducedMotion = useReducedMotion();
  const showStreamingPill = generating || hasBufferedUpdates;

  const arrowStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: arrowBounce.value * 2 }],
  }));
  const pulseDotStyle = useAnimatedStyle(() => ({
    opacity: reducedMotion ? 0.85 : 0.45 + pulse.value * 0.55,
    transform: [{ scale: reducedMotion ? 1 : 0.85 + pulse.value * 0.25 }],
  }));

  useEffect(() => {
    if (visible) {
      setMounted(true);
    }
    const animation = Animated.timing(opacity, {
      toValue: visible ? 1 : 0,
      duration: visible ? 180 : 150,
      easing: visible ? Easing.out(Easing.cubic) : Easing.in(Easing.cubic),
      useNativeDriver: true,
    });
    animation.start(({ finished }) => {
      if (finished && !visible) {
        setMounted(false);
      }
    });
    return () => {
      animation.stop();
    };
  }, [opacity, visible]);

  useEffect(() => {
    cancelAnimation(pulse);
    cancelAnimation(arrowBounce);
    pulse.value = 0;

    if (visible && !reducedMotion) {
      if (showStreamingPill) {
        pulse.value = withRepeat(
          withTiming(1, {
            duration: 780,
            easing: ReanimatedEasing.inOut(ReanimatedEasing.sin),
          }),
          -1,
          true,
        );
      }
      arrowBounce.value = withRepeat(
        withTiming(1, {
          duration: 1000,
          easing: ReanimatedEasing.inOut(ReanimatedEasing.sin),
        }),
        -1,
        true,
      );
    } else {
      arrowBounce.value = withTiming(0, { duration: 150 });
    }

    return () => {
      cancelAnimation(pulse);
      cancelAnimation(arrowBounce);
    };
  }, [arrowBounce, pulse, reducedMotion, showStreamingPill, visible]);

  if (!mounted) {
    return null;
  }

  const accessibilityLabel = generating
    ? 'AI 正在生成，点击回到最新'
    : hasBufferedUpdates
      ? '有新回复，点击回到最新'
      : '回到最新';

  return (
    <Animated.View pointerEvents={visible ? 'auto' : 'none'} style={[styles.fadeWrap, { bottom: bottomOffset, opacity }]}>
      <Pressable
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="button"
        onPress={onPress}
        style={({ pressed }) => [
          showStreamingPill ? styles.pillButton : styles.button,
          pressed && styles.pressed,
        ]}
      >
        <View style={showStreamingPill ? styles.pillSurface : styles.surface}>
          {showStreamingPill ? (
            <>
              <Reanimated.View pointerEvents="none" style={[styles.liveDot, pulseDotStyle]} />
              <Text numberOfLines={1} style={styles.pillLabel}>
                {generating ? '生成中' : '新回复'}
              </Text>
              <Reanimated.View pointerEvents="none" style={arrowStyle}>
                <Ionicons color={aiLightColors.ink} name="chevron-down" size={ICON_SIZE - 2} />
              </Reanimated.View>
            </>
          ) : (
            <Reanimated.View pointerEvents="none" style={[styles.iconLayer, arrowStyle]}>
              <Ionicons
                color={aiLightColors.ink}
                name="chevron-down"
                size={ICON_SIZE}
                style={{ marginTop: 1, marginLeft: 0.5 }}
              />
            </Reanimated.View>
          )}
        </View>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  fadeWrap: {
    position: 'absolute',
    right: spacing[4],
    zIndex: 5,
  },
  button: {
    alignItems: 'center',
    borderRadius: radius.pill,
    height: metrics.minTouchSize,
    justifyContent: 'center',
    width: metrics.minTouchSize,
  },
  pillButton: {
    alignItems: 'center',
    borderRadius: radius.pill,
    minHeight: metrics.minTouchSize,
    justifyContent: 'center',
  },
  surface: {
    ...shadows.sm,
    alignItems: 'center',
    backgroundColor: aiLightColors.surface,
    borderColor: 'rgba(0, 0, 0, 0.08)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    height: BUTTON_SIZE,
    justifyContent: 'center',
    width: BUTTON_SIZE,
  },
  pillSurface: {
    ...shadows.sm,
    alignItems: 'center',
    backgroundColor: aiLightColors.surface,
    borderColor: 'rgba(0, 0, 0, 0.08)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[1.5],
    height: BUTTON_SIZE,
    justifyContent: 'center',
    paddingHorizontal: spacing[3],
  },
  iconLayer: {
    alignItems: 'center',
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
  },
  liveDot: {
    backgroundColor: aiLightColors.primaryActive,
    borderRadius: radius.pill,
    height: DOT_SIZE + 2,
    width: DOT_SIZE + 2,
  },
  pillLabel: {
    ...typography.textStyles.caption,
    color: aiLightColors.ink,
    fontWeight: typography.weight.medium,
  },
  pressed: {
    opacity: 0.78,
  },
});





