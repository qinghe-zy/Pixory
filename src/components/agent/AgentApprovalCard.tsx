/**
 * 高危操作人工审批卡（AgentApprovalCard）
 *
 * 复用 UnifiedActionCard：展示安全盾牌与工具语义图标、风险/空间标签、
 * 可展开等宽参数摘要（与 argsHash 绑定）以及满足 44dp 触控标准的 [拒绝] / [允许一次] / [本会话允许] 动作按钮。
 */
import React, { memo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type {
  AgentApprovalDecision,
  AgentApprovalRequest,
} from '../../agent-core/kernel/types';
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
import { resolveStepIconName } from './agentStepPresentation';

export interface AgentApprovalCardProps {
  request: AgentApprovalRequest;
  onResolve: (approvalId: string, decision: AgentApprovalDecision) => void | Promise<void>;
}

function resolveRiskBadgeLabel(request: AgentApprovalRequest): string {
  if (request.space === 'personal') return '隐私空间确认';
  if (request.effects.write === 'external') return '外部写入';
  if (request.effects.write === 'local_irreversible') return '不可逆操作';
  if (request.effects.write === 'local_reversible') return '本地修改';
  if (request.effects.egress === 'free_form') return '自由外联';
  return '安全确认';
}

function AgentApprovalCardComponent({ request, onResolve }: AgentApprovalCardProps) {
  const [submitting, setSubmitting] = useState(false);
  const [argsExpanded, setArgsExpanded] = useState(false);

  if (request.status !== 'waiting_approval') {
    return null;
  }

  const toolIcon = resolveStepIconName({
    kind: 'tool_call',
    toolName: request.toolName,
    toolId: request.toolId,
  });
  const riskLabel = resolveRiskBadgeLabel(request);

  const handleDecision = async (decision: AgentApprovalDecision) => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await onResolve(request.id, decision);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <UnifiedActionCard style={styles.card} tone="warning">
      <View style={styles.header}>
        <View style={styles.titleLeft}>
          <AgentIcon color={colors.semantic.warning} name="shield" size={16} strokeWidth={1.35} />
          <AgentIcon color={colors.text.secondary} name={toolIcon} size={14} strokeWidth={1.25} />
          <Text numberOfLines={1} style={styles.title}>
            {request.title || request.toolName}
          </Text>
        </View>
        <View style={styles.badgeGroup}>
          <View style={styles.riskChip}>
            <Text style={styles.riskChipText}>{riskLabel}</Text>
          </View>
          <UnifiedStatusBadge label="待确认" tone="waiting" />
        </View>
      </View>

      {request.reason ? (
        <Text style={styles.reason}>{request.reason}</Text>
      ) : null}

      <Pressable
        accessibilityLabel="展开或收起请求参数详情"
        accessibilityRole="button"
        accessibilityState={{ expanded: argsExpanded }}
        onPress={() => setArgsExpanded((prev) => !prev)}
        style={({ pressed }) => [styles.argsBox, pressed && styles.pressed]}
      >
        <Text numberOfLines={argsExpanded ? undefined : 4} selectable style={styles.argsText}>
          {request.argsSummary}
        </Text>
      </Pressable>

      <View style={styles.actions}>
        <Pressable
          accessibilityLabel="拒绝执行该操作"
          accessibilityRole="button"
          accessibilityState={{ disabled: submitting }}
          disabled={submitting}
          onPress={() => void handleDecision('deny')}
          style={({ pressed }) => [
            styles.btn,
            styles.denyBtn,
            submitting && styles.disabled,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.denyText}>拒绝</Text>
        </Pressable>

        <Pressable
          accessibilityLabel="仅允许本次执行"
          accessibilityRole="button"
          accessibilityState={{ disabled: submitting }}
          disabled={submitting}
          onPress={() => void handleDecision('allow_once')}
          style={({ pressed }) => [
            styles.btn,
            styles.allowOnceBtn,
            submitting && styles.disabled,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.allowOnceText}>允许一次</Text>
        </Pressable>

        {request.allowSessionGrant ? (
          <Pressable
            accessibilityLabel="本会话内允许此操作"
            accessibilityRole="button"
            accessibilityState={{ disabled: submitting }}
            disabled={submitting}
            onPress={() => void handleDecision('allow_session')}
            style={({ pressed }) => [
              styles.btn,
              styles.allowSessionBtn,
              submitting && styles.disabled,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.allowSessionText}>本会话允许</Text>
          </Pressable>
        ) : null}
      </View>
    </UnifiedActionCard>
  );
}

export const AgentApprovalCard = memo(AgentApprovalCardComponent);

const styles = StyleSheet.create({
  card: {
    marginVertical: spacing[2],
  },
  header: {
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
  badgeGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rhythm.inlineGap,
  },
  riskChip: {
    paddingHorizontal: spacing[2],
    paddingVertical: 2, // 紧凑风险标签
    borderRadius: radius.pill,
    backgroundColor: colors.semantic.warningBackground,
  },
  riskChipText: {
    fontSize: typography.size.micro,
    fontWeight: '600',
    color: colors.semantic.warning,
  },
  reason: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  argsBox: {
    backgroundColor: colors.background.soft,
    borderRadius: radius.xs,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border.default,
    padding: spacing[2],
  },
  argsText: {
    fontFamily: typography.family.mono,
    fontSize: typography.size.micro,
    color: colors.text.body,
    lineHeight: 16,
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: rhythm.inlineGap,
    marginTop: spacing[1],
  },
  btn: {
    minHeight: metrics.minTouchSize,
    paddingHorizontal: spacing[4],
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  denyBtn: {
    backgroundColor: colors.semantic.dangerBackground,
  },
  allowOnceBtn: {
    backgroundColor: colors.primary.default,
  },
  allowSessionBtn: {
    backgroundColor: colors.background.soft,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border.strong,
  },
  denyText: {
    ...typography.textStyles.caption,
    fontWeight: '600',
    color: colors.semantic.danger,
  },
  allowOnceText: {
    ...typography.textStyles.caption,
    fontWeight: '600',
    color: colors.text.inverse,
  },
  allowSessionText: {
    ...typography.textStyles.caption,
    fontWeight: '600',
    color: colors.text.heading,
  },
  pressed: {
    opacity: 0.75,
  },
  disabled: {
    opacity: 0.5,
  },
});
