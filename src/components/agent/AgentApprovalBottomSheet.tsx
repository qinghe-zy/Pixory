/**
 * 高危操作人工审批底部弹窗（AgentApprovalBottomSheet）
 *
 * 替换气泡内嵌臃肿卡片，使用标准 UnifiedBottomSheet 进行底部弹窗确认：
 * - 大白话文案，去除技术黑话；
 * - 默认折叠参数，按需展开原生代码格式预览（无 \n 转义乱码）；
 * - 44dp 触控标准动作按钮 [拒绝] / [允许一次] / [本会话允许]；
 * - submitting 防连点锁。
 */
import React, { memo, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type {
  AgentApprovalDecision,
  AgentApprovalRequest,
} from '../../agent-core/kernel/types';
import {
  colors,
  radius,
  rhythm,
  spacing,
  typography,
} from '../../design/tokens';
import { UnifiedBottomSheet } from '../unified/UnifiedBottomSheet';
import { AgentIcon } from './AgentIcons';
import {
  formatStepPayloadPreview,
  resolveStepIconName,
} from './agentStepPresentation';

export interface AgentApprovalBottomSheetProps {
  visible: boolean;
  request: AgentApprovalRequest | null;
  onClose: () => void;
  onResolve: (approvalId: string, decision: AgentApprovalDecision) => void | Promise<void>;
}

function formatHumanApprovalTitle(request: AgentApprovalRequest): string {
  if (request.toolName === 'artifact_create' || request.toolName === 'artifact.create') {
    return '生成交互视图确认';
  }
  if (request.toolName.startsWith('doc_') || request.toolName.startsWith('document_')) {
    return '文档操作确认';
  }
  if (request.effects.write === 'local_irreversible') {
    return '不可逆修改确认';
  }
  return '安全确认';
}

function formatHumanApprovalPrompt(request: AgentApprovalRequest): string {
  if (request.toolName === 'artifact_create' || request.toolName === 'artifact.create') {
    let titleText = '';
    try {
      const parsed = JSON.parse(request.argsSummary);
      if (parsed?.title) titleText = String(parsed.title).trim();
    } catch {
      // ignore
    }
    return titleText
      ? `AI 请求创建交互视图《${titleText}》，是否允许生成？`
      : 'AI 请求在沙箱中创建交互动画或视图，是否允许生成？';
  }
  if (request.title) {
    return `AI 请求执行「${request.title}」，是否确认允许？`;
  }
  return 'AI 请求执行本地操作，请确认是否允许。';
}

function AgentApprovalBottomSheetComponent({
  visible,
  request,
  onClose,
  onResolve,
}: AgentApprovalBottomSheetProps) {
  const [submitting, setSubmitting] = useState(false);
  const [argsExpanded, setArgsExpanded] = useState(false);

  if (!request) {
    return null;
  }

  const title = formatHumanApprovalTitle(request);
  const prompt = formatHumanApprovalPrompt(request);
  const toolIcon = resolveStepIconName({
    kind: 'tool_call',
    toolName: request.toolName,
    toolId: request.toolId,
  });

  const formattedArgs = formatStepPayloadPreview(request.argsSummary, 3000);

  const handleDecision = async (decision: AgentApprovalDecision) => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await onResolve(request.id, decision);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const footer = (
    <View style={styles.actionRow}>
      <Pressable
        accessibilityLabel="拒绝执行该操作"
        accessibilityRole="button"
        accessibilityState={{ disabled: submitting }}
        disabled={submitting}
        onPress={() => void handleDecision('deny')}
        style={({ pressed }) => [
          styles.actionBtn,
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
          styles.actionBtn,
          styles.allowOnceBtn,
          submitting && styles.disabled,
          pressed && styles.pressed,
        ]}
      >
        <Text style={styles.allowOnceText}>允许一次</Text>
      </Pressable>

      {request.allowSessionGrant ? (
        <Pressable
          accessibilityLabel="本会话内始终允许此操作"
          accessibilityRole="button"
          accessibilityState={{ disabled: submitting }}
          disabled={submitting}
          onPress={() => void handleDecision('allow_session')}
          style={({ pressed }) => [
            styles.actionBtn,
            styles.allowSessionBtn,
            submitting && styles.disabled,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.allowSessionText}>本会话允许</Text>
        </Pressable>
      ) : null}
    </View>
  );

  return (
    <UnifiedBottomSheet
      footer={footer}
      maxHeightRatio={0.75}
      onClose={onClose}
      title={title}
      visible={visible}
    >
      <View style={styles.body}>
        <View style={styles.promptCard}>
          <View style={styles.iconWrap}>
            <AgentIcon color={colors.text.secondary} name={toolIcon} size={18} strokeWidth={1.3} />
          </View>
          <Text style={styles.promptText}>{prompt}</Text>
        </View>

        {request.reason ? (
          <Text style={styles.reasonText}>{request.reason}</Text>
        ) : null}

        {formattedArgs ? (
          <View style={styles.argsSection}>
            <Pressable
              accessibilityRole="button"
              hitSlop={6}
              onPress={() => setArgsExpanded((prev) => !prev)}
              style={({ pressed }) => [styles.argsHeader, pressed && styles.pressed]}
            >
              <Text style={styles.argsHeaderTitle}>查看执行参数</Text>
              <Ionicons
                color={colors.text.tertiary}
                name={argsExpanded ? 'chevron-up' : 'chevron-down'}
                size={16}
              />
            </Pressable>

            {argsExpanded ? (
              <View style={styles.argsBox}>
                <Text selectable style={styles.argsText}>
                  {formattedArgs}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
    </UnifiedBottomSheet>
  );
}

export const AgentApprovalBottomSheet = memo(AgentApprovalBottomSheetComponent);

const styles = StyleSheet.create({
  body: {
    gap: rhythm.listCardGap,
    paddingBottom: spacing[4],
  },
  promptCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rhythm.inlineGap,
    backgroundColor: colors.background.soft,
    padding: spacing[3],
    borderRadius: radius.md,
  },
  iconWrap: {
    width: 32,
    height: 32,
    borderRadius: radius.sm,
    backgroundColor: colors.background.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  promptText: {
    ...typography.textStyles.body,
    fontSize: 15,
    lineHeight: 22,
    color: colors.text.primary,
    flex: 1,
    fontWeight: '500',
  },
  reasonText: {
    ...typography.textStyles.caption,
    fontSize: 13,
    lineHeight: 19,
    color: colors.text.secondary,
    paddingHorizontal: spacing[1],
  },
  argsSection: {
    marginTop: spacing[1],
  },
  argsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing[2],
    paddingHorizontal: spacing[1],
  },
  argsHeaderTitle: {
    ...typography.textStyles.caption,
    fontSize: 13,
    color: colors.text.tertiary,
    fontWeight: '500',
  },
  argsBox: {
    marginTop: spacing[1],
    backgroundColor: colors.background.soft,
    borderRadius: radius.md,
    padding: spacing[3],
    maxHeight: 220,
  },
  argsText: {
    ...typography.textStyles.caption,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    fontSize: 12,
    lineHeight: 18,
    color: colors.text.primary,
  },
  actionRow: {
    flexDirection: 'row',
    gap: rhythm.inlineGap,
    alignItems: 'center',
  },
  actionBtn: {
    flex: 1,
    height: 44,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing[2],
  },
  denyBtn: {
    backgroundColor: colors.semantic.dangerBackground,
  },
  denyText: {
    ...typography.textStyles.body,
    fontSize: 14,
    fontWeight: '600',
    color: colors.semantic.danger,
  },
  allowOnceBtn: {
    backgroundColor: colors.text.primary,
  },
  allowOnceText: {
    ...typography.textStyles.body,
    fontSize: 14,
    fontWeight: '600',
    color: colors.background.surface,
  },
  allowSessionBtn: {
    backgroundColor: colors.background.soft,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  allowSessionText: {
    ...typography.textStyles.body,
    fontSize: 14,
    fontWeight: '600',
    color: colors.text.primary,
  },
  disabled: {
    opacity: 0.5,
  },
  pressed: {
    opacity: 0.75,
  },
});
