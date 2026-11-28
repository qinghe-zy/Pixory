/**
 * 系统管家直接修改回执与事务撤销卡（AgentSystemChangeCard）
 *
 * 遵循 §22 极简透明设计：展示语义修改图标、修改标题、原值 → 新值 摘要与满足 44dp 触控区的 [撤销] 按钮，
 * 撤销走乐观并发检验并反馈已撤销或冲突原因。
 */
import React, { memo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  colors,
  metrics,
  radius,
  rhythm,
  spacing,
  typography,
} from '../../design/tokens';
import { UnifiedActionCard, UnifiedStatusBadge } from '../unified';
import { AgentIcon } from './AgentIcons';

export interface AgentSystemChangeCardProps {
  title: string;
  diffSummary: string;
  undoToken: Record<string, unknown>;
  onUndo: (undoToken: Record<string, unknown>) => Promise<{ ok: boolean; message?: string }>;
}

function AgentSystemChangeCardComponent({
  title,
  diffSummary,
  undoToken,
  onUndo,
}: AgentSystemChangeCardProps) {
  const [status, setStatus] = useState<'applied' | 'undoing' | 'undone' | 'error'>('applied');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleUndo = async () => {
    if (status === 'undoing' || status === 'undone') return;
    setStatus('undoing');
    setErrorMsg(null);
    try {
      const res = await onUndo(undoToken);
      if (res.ok) {
        setStatus('undone');
      } else {
        setStatus('error');
        setErrorMsg(res.message || '无法撤销此修改');
      }
    } catch (err) {
      setStatus('error');
      setErrorMsg(err instanceof Error ? err.message : '撤销失败');
    }
  };

  const disabled = status === 'undoing' || status === 'undone';

  return (
    <UnifiedActionCard style={styles.card}>
      <View style={styles.row}>
        <View style={styles.info}>
          <View style={styles.titleRow}>
            <View style={styles.titleLeft}>
              <AgentIcon
                color={status === 'undone' ? colors.text.secondary : colors.semantic.taskSuccess}
                name={status === 'undone' ? 'refresh' : 'edit'}
                size={14}
                strokeWidth={1.3}
              />
              <Text numberOfLines={1} style={styles.title}>
                {title}
              </Text>
            </View>
            <UnifiedStatusBadge
              label={status === 'undone' ? '已撤销' : status === 'error' ? '冲突' : '已生效'}
              tone={status === 'undone' ? 'neutral' : status === 'error' ? 'error' : 'success'}
            />
          </View>
          {diffSummary ? (
            <Text numberOfLines={2} style={styles.diff}>
              {diffSummary}
            </Text>
          ) : null}
          {errorMsg ? (
            <Text numberOfLines={2} style={styles.errorText}>
              {errorMsg}
            </Text>
          ) : null}
        </View>

        <Pressable
          accessibilityLabel={`撤销 ${title}`}
          accessibilityRole="button"
          accessibilityState={{ disabled, busy: status === 'undoing' }}
          disabled={disabled}
          hitSlop={spacing[1]}
          onPress={() => void handleUndo()}
          style={({ pressed }) => [
            styles.undoBtn,
            disabled && styles.undoBtnDisabled,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.undoText}>
            {status === 'undone' ? '已撤销' : status === 'undoing' ? '撤销中' : '撤销'}
          </Text>
        </Pressable>
      </View>
    </UnifiedActionCard>
  );
}

export const AgentSystemChangeCard = memo(AgentSystemChangeCardComponent);

const styles = StyleSheet.create({
  card: {
    marginVertical: spacing[1.5],
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: rhythm.inlineGap,
  },
  info: {
    flex: 1,
    gap: rhythm.microGap,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: rhythm.inlineGap,
  },
  titleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    minWidth: 0,
    gap: spacing[1.5],
  },
  title: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.heading,
    flex: 1,
  },
  diff: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  errorText: {
    ...typography.textStyles.caption,
    color: colors.semantic.danger,
  },
  undoBtn: {
    minHeight: metrics.minTouchSize,
    paddingHorizontal: spacing[3],
    borderRadius: radius.sm,
    backgroundColor: colors.background.soft,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border.strong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  undoBtnDisabled: {
    opacity: 0.45,
  },
  undoText: {
    ...typography.textStyles.caption,
    fontWeight: '600',
    color: colors.text.heading,
  },
  pressed: {
    opacity: 0.72,
  },
});
