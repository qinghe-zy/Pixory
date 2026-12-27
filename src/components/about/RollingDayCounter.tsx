import * as Haptics from 'expo-haptics';
import { memo, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { spacing, typography } from '../../design/tokens';

const DIGIT_HEIGHT = 64;
const DIGIT_WIDTH = 30;
const ROLL_DURATION_MS = 135;

interface DigitSlotProps {
  digit: string;
  direction: 1 | -1;
  instant: boolean;
  color: string;
  reducedMotion: boolean;
}

const DigitSlot = memo(function DigitSlot({
  digit,
  direction,
  instant,
  color,
  reducedMotion,
}: DigitSlotProps) {
  const [rendered, setRendered] = useState<{ prev: string | null; current: string }>({
    prev: null,
    current: digit,
  });
  const currentRef = useRef(digit);
  const progress = useSharedValue(1);

  useEffect(() => {
    if (digit === currentRef.current) {
      return;
    }
    const previous = currentRef.current;
    currentRef.current = digit;
    // Skip rolling on initial placeholder load OR large jump (e.g., 195 -> 1 playback start / stop)
    if (reducedMotion || instant || previous === '…' || digit === '…') {
      setRendered({ prev: null, current: digit });
      progress.value = 1;
      return;
    }
    setRendered({ prev: previous, current: digit });
    progress.value = 0;
    progress.value = withTiming(1, {
      duration: ROLL_DURATION_MS,
      easing: Easing.out(Easing.cubic),
    });
  }, [digit, instant, progress, reducedMotion]);

  const incomingStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * 20 * direction }],
  }));

  const outgoingStyle = useAnimatedStyle(() => ({
    opacity: Math.max(0, 1 - progress.value * 1.55),
    transform: [{ translateY: -progress.value * 18 * direction }],
  }));

  return (
    <View style={styles.digitSlot}>
      {rendered.prev !== null ? (
        <Animated.Text
          accessible={false}
          importantForAccessibility="no"
          style={[styles.heroNumber, styles.digitAbsolute, { color }, outgoingStyle]}
        >
          {rendered.prev}
        </Animated.Text>
      ) : null}
      <Animated.Text style={[styles.heroNumber, { color }, incomingStyle]}>
        {rendered.current}
      </Animated.Text>
    </View>
  );
});

interface RollingDayCounterProps {
  value: number | null;
  totalDays: number | null;
  textColor: string;
  unitColor: string;
  accentColor: string;
  onPressReturnToday?: () => void;
}

/**
 * Family-style per-digit anchored rolling serif counter:
 * - Only digits that actually change roll vertically on consecutive steps (135ms crisp easeOutCubic).
 * - Large jumps (e.g. 195 -> 1 on playback start or stop) settle cleanly without chaotic multi-digit thrashing.
 * - Uses `tabular-nums` + smooth container width transition so '天' never jitters.
 */
export const RollingDayCounter = memo(function RollingDayCounter({
  value,
  totalDays,
  textColor,
  unitColor,
  accentColor,
  onPressReturnToday,
}: RollingDayCounterProps) {
  const reducedMotion = useReducedMotion();
  const prevValueRef = useRef<number | null>(value);
  const directionRef = useRef<1 | -1>(1);
  const isLargeJumpRef = useRef(false);

  if (value !== null && prevValueRef.current !== null && value !== prevValueRef.current) {
    directionRef.current = value > prevValueRef.current ? 1 : -1;
    isLargeJumpRef.current = Math.abs(value - prevValueRef.current) > 3;
  } else {
    isLargeJumpRef.current = false;
  }

  useEffect(() => {
    prevValueRef.current = value;
  }, [value]);

  const digits = value === null ? ['…'] : String(Math.max(1, Math.round(value))).split('');
  const targetWidth = Math.max(DIGIT_WIDTH, digits.length * DIGIT_WIDTH);
  const widthSV = useSharedValue(targetWidth);

  useEffect(() => {
    if (reducedMotion) {
      widthSV.value = targetWidth;
    } else {
      widthSV.value = withTiming(targetWidth, {
        duration: 160,
        easing: Easing.out(Easing.cubic),
      });
    }
  }, [reducedMotion, targetWidth, widthSV]);

  const widthStyle = useAnimatedStyle(() => ({
    width: widthSV.value,
  }));

  const isHistorical = value !== null && totalDays !== null && value !== totalDays;

  const handlePress = () => {
    if (!isHistorical || !onPressReturnToday) return;
    void Haptics.selectionAsync().catch(() => {});
    onPressReturnToday();
  };

  return (
    <Pressable
      accessibilityLabel={
        value !== null
          ? isHistorical
            ? `第 ${value} 天，轻点回到今天`
            : `已陪伴你 ${value} 天`
          : '加载陪伴天数'
      }
      accessibilityRole={isHistorical ? 'button' : 'text'}
      disabled={!isHistorical || !onPressReturnToday}
      hitSlop={10}
      onPress={handlePress}
      style={styles.row}
    >
      <Animated.View style={[styles.digitsWrap, widthStyle]}>
        {digits.map((digit, index) => {
          const placeFromRight = digits.length - 1 - index;
          return (
            <DigitSlot
              color={textColor}
              digit={digit}
              direction={directionRef.current}
              instant={isLargeJumpRef.current}
              key={`place-${placeFromRight}`}
              reducedMotion={reducedMotion}
            />
          );
        })}
      </Animated.View>
      <Text style={[styles.heroUnit, { color: unitColor }]}>天</Text>
      {isHistorical ? (
        <Text style={[styles.todayLinkText, { color: accentColor }]}>回今天 ↺</Text>
      ) : null}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  row: {
    alignItems: 'baseline',
    flexDirection: 'row',
  },
  digitsWrap: {
    flexDirection: 'row',
    height: DIGIT_HEIGHT,
    justifyContent: 'flex-start',
    overflow: 'hidden',
  },
  digitSlot: {
    alignItems: 'center',
    height: DIGIT_HEIGHT,
    justifyContent: 'center',
    overflow: 'hidden',
    width: DIGIT_WIDTH,
  },
  digitAbsolute: {
    position: 'absolute',
  },
  heroNumber: {
    fontFamily: typography.family.serif,
    fontSize: 56,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    lineHeight: DIGIT_HEIGHT,
    textAlign: 'center',
  },
  heroUnit: {
    ...typography.textStyles.body,
    marginBottom: spacing[2],
    marginLeft: spacing[1.5],
  },
  todayLinkText: {
    ...typography.textStyles.micro,
    fontSize: 11,
    letterSpacing: 0.4,
    marginBottom: spacing[2],
    marginLeft: spacing[3],
  },
});
