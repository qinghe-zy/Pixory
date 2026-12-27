import { useEffect, useRef } from 'react';
import { Animated, Platform, Pressable, StyleSheet, ViewStyle } from 'react-native';

import { aiLightColors } from './aiLightTheme';

interface AiSwitchProps {
  value: boolean;
  onValueChange?: (value: boolean) => void;
  disabled?: boolean;
  style?: ViewStyle;
}

export function AiSwitch({ value, onValueChange, disabled = false, style }: AiSwitchProps) {
  const progress = useRef(new Animated.Value(value ? 1 : 0)).current;

  useEffect(() => {
    Animated.timing(progress, {
      toValue: value ? 1 : 0,
      duration: 200,
      useNativeDriver: false,
    }).start();
  }, [value, progress]);

  const backgroundColor = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [
      disabled ? '#E2E8F0' : '#E9E9EA',
      disabled ? '#CBD5E1' : aiLightColors.primary,
    ],
  });

  const translateX = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [2, 22],
  });

  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={() => {
        if (!disabled) {
          onValueChange?.(!value);
        }
      }}
      hitSlop={8}
    >
      <Animated.View style={[styles.track, style, { backgroundColor }]}>
        <Animated.View style={[styles.thumb, disabled && styles.thumbDisabled, { transform: [{ translateX }] }]} />
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  track: {
    width: 51,
    height: 31,
    borderRadius: 15.5,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  thumb: {
    width: 27,
    height: 27,
    borderRadius: 13.5,
    backgroundColor: '#FFFFFF',
    ...(Platform.OS === 'ios'
      ? {
          shadowColor: '#000000',
          shadowOffset: { width: 0, height: 1.5 },
          shadowOpacity: 0.14,
          shadowRadius: 2,
        }
      : {
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: 'rgba(15, 23, 42, 0.10)',
          elevation: 0,
        }),
  },
  thumbDisabled: {
    backgroundColor: '#F8FAFC',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#CBD5E1',
    shadowOpacity: 0,
    elevation: 0,
  },
});
