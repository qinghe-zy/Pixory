import { Ionicons } from '@expo/vector-icons';
import type { RefObject } from 'react';
import { Pressable, StyleSheet, TextInput, type TextInputProps, View } from 'react-native';

import { colors, radius, spacing, typography } from '../design/tokens';

export interface PasswordInputProps {
  editable?: boolean;
  onChangeText: (value: string) => void;
  onToggleShowPassword: () => void;
  placeholder: string;
  secureTextEntry: boolean;
  showPassword: boolean;
  value: string;
  autoFocus?: boolean;
  clearable?: boolean;
  inputRef?: RefObject<TextInput | null>;
  isError?: boolean;
  onSubmitEditing?: () => void;
  returnKeyType?: TextInputProps['returnKeyType'];
  size?: 'default' | 'lg';
}

export function PasswordInput({
  editable = true,
  onChangeText,
  onToggleShowPassword,
  placeholder,
  secureTextEntry,
  showPassword,
  value,
  autoFocus = false,
  clearable = false,
  inputRef,
  isError = false,
  onSubmitEditing,
  returnKeyType,
  size = 'default',
}: PasswordInputProps) {
  const showClear = clearable && editable && value.length > 0;

  return (
    <View
      style={[
        styles.passwordInputWrap,
        size === 'lg' && styles.passwordInputWrapLg,
        isError && styles.passwordInputWrapError,
        !editable && styles.passwordInputWrapDisabled,
      ]}
    >
      <TextInput
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus={autoFocus}
        editable={editable}
        multiline={false}
        numberOfLines={1}
        onChangeText={onChangeText}
        onSubmitEditing={onSubmitEditing}
        placeholder={placeholder}
        placeholderTextColor={colors.text.placeholder}
        ref={inputRef}
        returnKeyType={returnKeyType}
        secureTextEntry={secureTextEntry}
        selectionColor={colors.primary.default}
        style={[styles.passwordInput, size === 'lg' && styles.passwordInputLg]}
        textAlignVertical="center"
        textContentType="password"
        value={value}
      />
      {showClear ? (
        <Pressable
          accessibilityLabel="清空密码"
          hitSlop={10}
          onPress={() => onChangeText('')}
          style={({ pressed }) => [styles.iconAction, styles.clearAction, pressed && styles.pressed]}
        >
          <Ionicons color={colors.text.tertiary} name="close-circle" size={17} />
        </Pressable>
      ) : null}
      <Pressable
        accessibilityLabel={showPassword ? '隐藏密码' : '显示密码'}
        hitSlop={12}
        onPress={onToggleShowPassword}
        style={({ pressed }) => [styles.iconAction, styles.passwordToggle, pressed && styles.pressed]}
      >
        <Ionicons color={colors.text.secondary} name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={19} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  passwordInputWrap: {
    alignItems: 'center',
    backgroundColor: colors.background.secondary,
    borderColor: colors.border.default,
    borderRadius: radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    height: 44,
    position: 'relative',
  },
  passwordInputWrapLg: {
    backgroundColor: colors.background.surface,
    borderRadius: radius.lg,
    height: 50,
  },
  passwordInputWrapError: {
    backgroundColor: colors.semantic.dangerBackground,
    borderColor: colors.semantic.danger,
  },
  passwordInputWrapDisabled: {
    opacity: 0.65,
  },
  passwordInput: {
    ...typography.createSingleLineInputStyle(typography.size.body),
    color: colors.text.primary,
    flex: 1,
    height: '100%',
    paddingLeft: spacing[3],
    paddingRight: spacing[1],
  },
  passwordInputLg: {
    ...typography.createSingleLineInputStyle(typography.size.body + 1),
    paddingLeft: spacing[4],
  },
  iconAction: {
    alignItems: 'center',
    height: '100%',
    justifyContent: 'center',
  },
  clearAction: {
    paddingHorizontal: spacing[1.5],
  },
  passwordToggle: {
    paddingLeft: spacing[1.5],
    paddingRight: spacing[3],
  },
  pressed: {
    opacity: 0.65,
  },
});
