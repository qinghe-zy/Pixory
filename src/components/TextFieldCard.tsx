import { StyleSheet, TextInput } from 'react-native';
import type { TextInputProps } from 'react-native';

import { colors, metrics, radius, spacing, typography } from '../design/tokens';
import { ContentCard } from './ContentCard';
import { FormField } from './FormField';

interface TextFieldCardProps extends Omit<TextInputProps, 'multiline'> {
  label: string;
  hint?: string;
  errorMessage?: string | null;
}

export function TextFieldCard({
  label,
  hint,
  errorMessage,
  style,
  ...inputProps
}: TextFieldCardProps) {
  return (
    <ContentCard>
      <FormField hint={hint} label={label}>
        <TextInput
          multiline={false}
          numberOfLines={1}
          placeholderTextColor={colors.text.placeholder}
          selectionColor={colors.primary.default}
          style={[styles.input, errorMessage ? styles.errorInput : null, style]}
          textAlignVertical="center"
          {...inputProps}
        />
      </FormField>
    </ContentCard>
  );
}

const styles = StyleSheet.create({
  input: {
    ...typography.createSingleLineInputStyle(14),
    backgroundColor: colors.background.input,
    borderColor: colors.border.default,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    color: colors.text.title,
    height: 42,
    paddingHorizontal: spacing[3],
  },
  errorInput: {
    borderColor: colors.semantic.danger,
  },
});
