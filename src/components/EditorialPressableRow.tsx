import { memo, useCallback, type ReactNode } from 'react';
import {
  Pressable,
  StyleSheet,
  type AccessibilityRole,
  type GestureResponderEvent,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { colors } from '../design/tokens';

const PRESS_IN_DURATION_MS = 110;
const PRESS_OUT_DURATION_MS = 120;
const PRESSED_SCALE = 0.985;
// 55ms press delay prevents accidental press flash/scale when user starts scrolling a FlatList/ScrollView
const SCROLL_SAFE_PRESS_DELAY_MS = 55;

export interface EditorialPressableRowProps {
  children: ReactNode;
  onPress?: (event: GestureResponderEvent) => void;
  onLongPress?: (event: GestureResponderEvent) => void;
  disabled?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityRole?: AccessibilityRole;
  accessibilityState?: PressableProps['accessibilityState'];
  hitSlop?: PressableProps['hitSlop'];
  /** Base idle background color (e.g., pinned row tint). */
  backgroundColor?: string;
  /** Subtle warm-paper highlight on press; defaults to colors.list.rowPressed. */
  pressedBackgroundColor?: string;
  /** Optional border radius for the subtle press highlight overlay (never sets overflow:hidden by default). */
  highlightBorderRadius?: number;
  /** Style applied to the outer animated row container. */
  containerStyle?: StyleProp<ViewStyle>;
  /** Style applied to the inner Pressable layout row. */
  style?: StyleProp<ViewStyle>;
  /** Override press scale (default 0.985; automatically disabled under useReducedMotion). */
  pressedScale?: number;
}

/**
 * Restrained editorial pressable row shared across Pixory's core lists:
 * - Zero harsh Android default gray ripple (`android_ripple={null}`)
 * - 55ms scroll-safe press delay so vertical scrolling never flickers rows
 * - 110-120ms warm-paper highlight + 0.985 scale micro-feedback (respects useReducedMotion)
 * - Deliberately omits `overflow: 'hidden'` so DraggableBadge drags are never clipped
 */
export const EditorialPressableRow = memo(function EditorialPressableRow({
  children,
  onPress,
  onLongPress,
  disabled = false,
  accessibilityLabel,
  accessibilityHint,
  accessibilityRole = 'button',
  accessibilityState,
  hitSlop,
  backgroundColor = 'transparent',
  pressedBackgroundColor = colors.list.rowPressed,
  highlightBorderRadius = 0,
  containerStyle,
  style,
  pressedScale = PRESSED_SCALE,
}: EditorialPressableRowProps) {
  const reducedMotion = useReducedMotion();
  const pressProgress = useSharedValue(0);

  const handlePressIn = useCallback(() => {
    if (disabled) return;
    pressProgress.value = withTiming(1, {
      duration: PRESS_IN_DURATION_MS,
      easing: Easing.out(Easing.cubic),
    });
  }, [disabled, pressProgress]);

  const handlePressOut = useCallback(() => {
    pressProgress.value = withTiming(0, {
      duration: PRESS_OUT_DURATION_MS,
      easing: Easing.out(Easing.quad),
    });
  }, [pressProgress]);

  const scaleStyle = useAnimatedStyle(() => {
    if (reducedMotion || pressProgress.value <= 0.001) {
      return { transform: [{ scale: 1 }] };
    }
    const scale = 1 - (1 - pressedScale) * pressProgress.value;
    return {
      transform: [{ scale }],
    };
  }, [pressedScale, reducedMotion]);

  const highlightStyle = useAnimatedStyle(() => ({
    opacity: pressProgress.value,
  }));

  return (
    <Animated.View style={[containerStyle, scaleStyle]}>
      <Pressable
        accessibilityHint={accessibilityHint}
        accessibilityLabel={accessibilityLabel}
        accessibilityRole={accessibilityRole}
        accessibilityState={accessibilityState}
        android_ripple={null}
        disabled={disabled}
        hitSlop={hitSlop}
        onLongPress={onLongPress}
        onPress={onPress}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        style={[
          styles.pressableBase,
          backgroundColor !== 'transparent' ? { backgroundColor } : null,
          style,
        ]}
        unstable_pressDelay={SCROLL_SAFE_PRESS_DELAY_MS}
      >
        <Animated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFillObject,
            {
              backgroundColor: pressedBackgroundColor,
              borderRadius: highlightBorderRadius,
            },
            highlightStyle,
          ]}
        />
        {children}
      </Pressable>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  pressableBase: {
    position: 'relative',
  },
});
