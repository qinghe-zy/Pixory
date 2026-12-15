import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { colors, radius, spacing, typography } from '../design/tokens';

export function PasswordInput({
  editable = true,
  onChangeText,
  onToggleShowPassword,
  placeholder,
  secureTextEntry,
  showPassword,
  value,
}: {
  editable?: boolean;
  onChangeText: (value: string) => void;
  onToggleShowPassword: () => void;
  placeholder: string;
  secureTextEntry: boolean;
  showPassword: boolean;
  value: string;
}) {
  return (
    <View style={styles.passwordInputWrap}>
      <TextInput
        autoCapitalize="none"
        autoCorrect={false}
        editable={editable}
        multiline={false}
        numberOfLines={1}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.text.placeholder}
        secureTextEntry={secureTextEntry}
        style={styles.passwordInput}
        textAlignVertical="center"
        textContentType="password"
        value={value}
      />
      <Pressable accessibilityLabel={showPassword ? '隐藏密码' : '显示密码'} hitSlop={12} onPress={onToggleShowPassword} style={styles.passwordToggle}>
        <Ionicons color={colors.text.secondary} name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={18} />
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
  passwordInput: {
    ...typography.createSingleLineInputStyle(typography.size.body),
    color: colors.text.primary,
    flex: 1,
    height: '100%',
    paddingHorizontal: spacing[3],
  },
  passwordToggle: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing[3],
  },
});
