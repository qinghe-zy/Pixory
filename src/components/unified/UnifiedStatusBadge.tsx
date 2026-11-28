/**
 * 统一极简状态点徽标（UnifiedStatusBadge）
 *
 * 单点 + 短文案，零渐变、零冗余背景标签。
 */
import React, { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, radius, rhythm, typography } from '../../design/tokens';
import { resolveStatusTheme, type UnifiedStatusTone } from './statusTheme';

export type { UnifiedStatusTone };

export interface UnifiedStatusBadgeProps {
  tone: UnifiedStatusTone;
  label: string;
}

function UnifiedStatusBadgeComponent({ tone, label }: UnifiedStatusBadgeProps) {
  const theme = resolveStatusTheme(tone);

  return (
    <View style={styles.row}>
      <View style={[styles.dot, { backgroundColor: theme.dot }]} />
      <Text numberOfLines={1} style={styles.label}>
        {label}
      </Text>
    </View>
  );
}

export const UnifiedStatusBadge = memo(UnifiedStatusBadgeComponent);

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rhythm.microGap,
  },
  dot: {
    width: 7, // 极简状态点固定像素尺寸
    height: 7, // 极简状态点固定像素尺寸
    borderRadius: radius.pill,
  },
  label: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
});
