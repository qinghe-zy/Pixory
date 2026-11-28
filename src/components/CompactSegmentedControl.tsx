import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, radius, spacing, typography } from '../design/tokens';

interface CompactSegmentedControlProps<T extends string> {
  compact?: boolean;
  disabled?: boolean;
  getOptionAccessibilityLabel?: (option: { label: string; value: T }) => string;
  onChange: (value: T) => void;
  options: Array<{ label: string; value: T }>;
  value: T;
}

export function CompactSegmentedControl<T extends string>({
  compact = false,
  disabled = false,
  getOptionAccessibilityLabel,
  onChange,
  options,
  value,
}: CompactSegmentedControlProps<T>) {
  return (
    <View accessibilityRole="tablist" style={[styles.root, compact && styles.rootCompact, disabled && styles.disabled]}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            hitSlop={6}
            accessibilityLabel={getOptionAccessibilityLabel ? getOptionAccessibilityLabel(option) : `选择${option.label}`}
            accessibilityRole="tab"
            accessibilityState={{ selected, disabled }}
            disabled={disabled}
            key={option.value}
            onPress={() => onChange(option.value)}
            style={({ pressed }) => [
              styles.option,
              compact && styles.optionCompact,
              selected && styles.selectedOption,
              pressed && !disabled && styles.pressed,
            ]}
          >
            <Text style={[styles.label, compact && styles.labelCompact, selected && styles.selectedLabel]}>{option.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    alignItems: 'center',
    backgroundColor: colors.background.page,
    borderColor: colors.border.subtle,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    minHeight: 44,
    padding: spacing[1],
  },
  rootCompact: {
    minHeight: 34,
    padding: 3,
  },
  option: {
    alignItems: 'center',
    borderRadius: radius.pill,
    justifyContent: 'center',
    minHeight: 36,
    minWidth: 54,
    paddingHorizontal: spacing[3],
  },
  optionCompact: {
    minHeight: 28,
    minWidth: 42,
    paddingHorizontal: spacing[2],
  },
  selectedOption: {
    backgroundColor: colors.primary.default,
    borderColor: colors.border.default,
    borderWidth: StyleSheet.hairlineWidth,
  },
  label: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  labelCompact: {
    ...typography.textStyles.micro,
  },
  selectedLabel: {
    color: colors.text.inverse,
    fontWeight: '600',
  },
  disabled: {
    opacity: 0.52,
  },
  pressed: {
    opacity: 0.72,
  },
});

