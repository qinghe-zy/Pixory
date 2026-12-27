import React from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { radius, spacing, typography } from '../../design/tokens';
import { AppDialog } from '../AppDialog';
import { aiWorkbenchColors } from './aiWorkbenchTheme';

export interface AiWorkbenchPromptDialogProps {
  visible: boolean;
  title: string;
  message?: string;
  value: string;
  placeholder?: string;
  busy?: boolean;
  primaryLabel?: string;
  secondaryLabel?: string;
  multiline?: boolean;
  onChangeText: (value: string) => void;
  onConfirm: () => void;
  onClose: () => void;
}

export function AiWorkbenchPromptDialog({
  visible,
  title,
  message,
  value,
  placeholder = '请输入名称',
  busy = false,
  primaryLabel = '保存',
  secondaryLabel = '取消',
  multiline = false,
  onChangeText,
  onConfirm,
  onClose,
}: AiWorkbenchPromptDialogProps) {
  return (
    <AppDialog
      appearance="opaqueMonochrome"
      message={message}
      onClose={onClose}
      onPrimary={onConfirm}
      primaryDisabled={busy || !value.trim()}
      primaryLabel={primaryLabel}
      secondaryLabel={secondaryLabel}
      title={title}
      visible={visible}
    >
      <View style={styles.inputWrap}>
        <TextInput
          autoFocus
          editable={!busy}
          multiline={multiline}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={aiWorkbenchColors.inkMuted}
          selectionColor={aiWorkbenchColors.inkPrimary}
          style={[styles.input, multiline && styles.inputMultiline]}
          value={value}
        />
      </View>
    </AppDialog>
  );
}

const styles = StyleSheet.create({
  inputWrap: {
    marginTop: spacing[3],
  },
  input: {
    ...typography.createSingleLineInputStyle(15),
    backgroundColor: aiWorkbenchColors.plate,
    borderColor: aiWorkbenchColors.borderMedium,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    color: aiWorkbenchColors.inkPrimary,
    minHeight: 44,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  inputMultiline: {
    lineHeight: 21,
    minHeight: 84,
    paddingVertical: spacing[3],
    textAlignVertical: 'top',
  },
});
