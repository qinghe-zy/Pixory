/**
 * 统一结构化操作卡容器（UnifiedActionCard）
 *
 * 遵循 .impeccable.md 第 7 条立体感规范：shadows.sm + hairline 边框 + surface 底色。
 */
import React, { memo } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import { colors, radius, rhythm, shadows, spacing } from '../../design/tokens';
import { resolveStatusTheme } from './statusTheme';

export interface UnifiedActionCardProps {
  children: React.ReactNode;
  tone?: 'default' | 'warning' | 'danger';
  style?: ViewStyle;
}

function UnifiedActionCardComponent({
  children,
  tone = 'default',
  style,
}: UnifiedActionCardProps) {
  const toneBorder =
    tone === 'danger'
      ? resolveStatusTheme('error').border
      : tone === 'warning'
        ? resolveStatusTheme('waiting').border
        : colors.border.default;

  return (
    <View style={[styles.card, { borderColor: toneBorder }, style]}>
      {children}
    </View>
  );
}

export const UnifiedActionCard = memo(UnifiedActionCardComponent);

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.background.surface,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing[4],
    gap: rhythm.cardContentGap,
    ...shadows.sm,
  },
});
