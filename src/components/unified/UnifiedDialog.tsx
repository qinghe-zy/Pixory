/**
 * 统一确认弹窗（UnifiedDialog）
 *
 * 严格遵循 Design Tokens：居中轻投影卡片、清晰标题/正文/主次按钮，44dp 最小触控热区。
 */
import React, { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { InWindowModal as Modal } from '../InWindowModal';
import {
  colors,
  metrics,
  radius,
  rhythm,
  shadows,
  spacing,
  typography,
} from '../../design/tokens';

export interface UnifiedDialogProps {
  visible: boolean;
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  hideCancel?: boolean;
  tone?: 'default' | 'danger';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

function UnifiedDialogComponent({
  visible,
  title,
  message,
  confirmLabel = '确认',
  cancelLabel = '取消',
  hideCancel = false,
  tone = 'default',
  busy = false,
  onConfirm,
  onCancel,
}: UnifiedDialogProps) {
  return (
    <Modal
      animationType="fade"
      onRequestClose={onCancel}
      statusBarTranslucent
      transparent
      visible={visible}
    >
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title}>{title}</Text>
          {message ? <Text style={styles.message}>{message}</Text> : null}

          <View style={styles.actions}>
            {!hideCancel ? (
              <Pressable
                accessibilityLabel={cancelLabel}
                accessibilityRole="button"
                disabled={busy}
                onPress={onCancel}
                style={({ pressed }) => [styles.btn, styles.cancelBtn, pressed && styles.pressed]}
              >
                <Text style={styles.cancelText}>{cancelLabel}</Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityLabel={confirmLabel}
              accessibilityRole="button"
              disabled={busy}
              onPress={onConfirm}
              style={({ pressed }) => [
                styles.btn,
                tone === 'danger' ? styles.dangerBtn : styles.primaryBtn,
                busy && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.confirmText}>{confirmLabel}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

export const UnifiedDialog = memo(UnifiedDialogComponent);

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing[6],
    backgroundColor: colors.overlay.scrim,
  },
  card: {
    width: '100%',
    maxWidth: 360, // 标准移动端确认对话框最大宽度
    backgroundColor: colors.background.surface,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border.default,
    padding: spacing[5],
    gap: rhythm.cardContentGap,
    ...shadows.md,
  },
  title: {
    ...typography.textStyles.sectionTitle,
    color: colors.text.heading,
  },
  message: {
    ...typography.textStyles.body,
    color: colors.text.secondary,
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: spacing[3],
    gap: rhythm.inlineGap,
  },
  btn: {
    minHeight: metrics.minTouchSize,
    minWidth: metrics.minTouchSize * 1.8,
    paddingHorizontal: spacing[4],
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtn: {
    backgroundColor: colors.background.soft,
  },
  primaryBtn: {
    backgroundColor: colors.primary.default,
  },
  dangerBtn: {
    backgroundColor: colors.semantic.danger,
  },
  cancelText: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.body,
  },
  confirmText: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.inverse,
  },
  pressed: {
    opacity: 0.78,
  },
  disabled: {
    opacity: 0.5,
  },
});
