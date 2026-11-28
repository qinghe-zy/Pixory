/**
 * 需求追问交互卡片（AgentQuestionCard）
 *
 * 对标 DeepSeek Harness (packages/interaction/tool-ask-user)：
 * - 复用 UnifiedActionCard：展示结构化问题、单选/多选胶囊项（高亮推荐项）、自定义补充；
 * - 满足 44dp 移动端触控标准，支持 [由 AI 自行决定] 一键跳过，零阻塞继续推演。
 */
import React, { memo, useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type {
  AgentQuestionAnswer,
  AgentQuestionItem,
  AgentQuestionRequest,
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

export interface AgentQuestionCardProps {
  request: AgentQuestionRequest;
  onSubmit: (answers: AgentQuestionAnswer[]) => void | Promise<void>;
  onSkip: () => void | Promise<void>;
  disabled?: boolean;
}

function parseOptionDisplay(optionText: string): { label: string; isRecommended: boolean } {
  if (optionText.startsWith('(Recommended)')) {
    return {
      label: optionText.replace('(Recommended)', '').trim(),
      isRecommended: true,
    };
  }
  return {
    label: optionText.trim(),
    isRecommended: false,
  };
}

export const AgentQuestionCard = memo(function AgentQuestionCard({
  request,
  onSubmit,
  onSkip,
  disabled = false,
}: AgentQuestionCardProps) {
  // 维护每道题目的选中选项集合：Record<questionIndex, string[]>
  const [selectedMap, setSelectedMap] = useState<Record<number, string[]>>(() => {
    const initial: Record<number, string[]> = {};
    request.questions.forEach((q, idx) => {
      // 默认选中 (Recommended) 选项
      const rec = q.options.find((opt) => opt.startsWith('(Recommended)'));
      if (rec) {
        initial[idx] = [rec];
      } else {
        initial[idx] = [];
      }
    });
    return initial;
  });

  const [submitting, setSubmitting] = useState(false);

  const handleToggleOption = useCallback((qIdx: number, opt: string, isMulti: boolean) => {
    if (disabled || submitting) return;
    setSelectedMap((prev) => {
      const current = prev[qIdx] ?? [];
      if (isMulti) {
        const next = current.includes(opt)
          ? current.filter((item) => item !== opt)
          : [...current, opt];
        return { ...prev, [qIdx]: next };
      }
      return { ...prev, [qIdx]: [opt] };
    });
  }, [disabled, submitting]);

  const hasAnySelection = Object.values(selectedMap).some((arr) => arr.length > 0);

  const handleSubmit = useCallback(async () => {
    if (disabled || submitting || !hasAnySelection) return;
    setSubmitting(true);
    try {
      const answers: AgentQuestionAnswer[] = request.questions.map((q, idx) => ({
        questionIndex: idx,
        selectedOptions: selectedMap[idx] ?? [],
      }));
      await onSubmit(answers);
    } finally {
      setSubmitting(false);
    }
  }, [disabled, submitting, hasAnySelection, request.questions, selectedMap, onSubmit]);

  const handleSkip = useCallback(async () => {
    if (disabled || submitting) return;
    setSubmitting(true);
    try {
      await onSkip();
    } finally {
      setSubmitting(false);
    }
  }, [disabled, submitting, onSkip]);

  if (request.status !== 'pending') {
    return null;
  }

  return (
    <UnifiedActionCard style={styles.card} tone="default">
      <View style={styles.header}>
        <View style={styles.titleLeft}>
          <AgentIcon color={colors.primary.default} name="sparkle" size={16} strokeWidth={1.35} />
          <Text numberOfLines={1} style={styles.title}>
            {request.questions.length > 1 ? '请确认以下方案偏好' : request.questions[0]?.header || '方案澄清与偏好确认'}
          </Text>
        </View>
        <UnifiedStatusBadge label="待确认" tone="waiting" />
      </View>

      <View style={styles.questionsContainer}>
        {request.questions.map((q: AgentQuestionItem, qIdx: number) => {
          const isMulti = Boolean(q.is_multi_select);
          const currentSelected = selectedMap[qIdx] ?? [];

          return (
            <View key={`q_${qIdx}`} style={styles.questionBlock}>
              <View style={styles.questionTitleRow}>
                <Text style={styles.questionText}>
                  {request.questions.length > 1 ? `${qIdx + 1}. ` : ''}
                  {q.question}
                </Text>
                {isMulti ? <Text style={styles.multiTag}>多选</Text> : null}
              </View>

              <View style={styles.optionsWrap}>
                {q.options.map((opt: string, optIdx: number) => {
                  const { label, isRecommended } = parseOptionDisplay(opt);
                  const isSelected = currentSelected.includes(opt);

                  return (
                    <Pressable
                      key={`opt_${qIdx}_${optIdx}`}
                      accessibilityLabel={`选项 ${label}${isRecommended ? '，推荐' : ''}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected: isSelected }}
                      disabled={disabled || submitting}
                      onPress={() => handleToggleOption(qIdx, opt, isMulti)}
                      style={({ pressed }) => [
                        styles.chip,
                        isSelected ? styles.chipSelected : styles.chipUnselected,
                        isRecommended && !isSelected && styles.chipRecommended,
                        pressed && styles.pressed,
                      ]}
                    >
                      {isRecommended ? (
                        <View style={[styles.recBadge, isSelected && styles.recBadgeSelected]}>
                          <Text style={[styles.recBadgeText, isSelected && styles.recBadgeTextSelected]}>
                            推荐
                          </Text>
                        </View>
                      ) : null}
                      <Text
                        numberOfLines={2}
                        style={[styles.chipText, isSelected ? styles.chipTextSelected : styles.chipTextUnselected]}
                      >
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          );
        })}
      </View>

      <View style={styles.actions}>
        <Pressable
          accessibilityLabel="提交所选选项继续执行"
          accessibilityRole="button"
          disabled={disabled || submitting || !hasAnySelection}
          onPress={handleSubmit}
          style={({ pressed }) => [
            styles.actionBtn,
            styles.submitBtn,
            (!hasAnySelection || disabled || submitting) && styles.disabledBtn,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.submitBtnText}>提交选择</Text>
        </Pressable>

        <Pressable
          accessibilityLabel="跳过并由 AI 自行根据专业常识决定"
          accessibilityRole="button"
          disabled={disabled || submitting}
          onPress={handleSkip}
          style={({ pressed }) => [styles.actionBtn, styles.skipBtn, pressed && styles.pressed]}
        >
          <Text style={styles.skipBtnText}>由 AI 自行决定</Text>
        </Pressable>
      </View>
    </UnifiedActionCard>
  );
});

const styles = StyleSheet.create({
  card: {
    marginTop: rhythm.inlineGap,
    marginBottom: rhythm.microGap,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: spacing[2],
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border.divider,
  },
  titleLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1.5],
    minWidth: 0,
    marginRight: spacing[2],
  },
  title: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.heading,
  },
  questionsContainer: {
    paddingVertical: spacing[2],
    gap: spacing[3],
  },
  questionBlock: {
    gap: spacing[1.5],
  },
  questionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  questionText: {
    ...typography.textStyles.body,
    fontWeight: '500',
    color: colors.text.primary,
    flex: 1,
  },
  multiTag: {
    ...typography.textStyles.caption,
    fontSize: typography.size.micro,
    color: colors.text.secondary,
    backgroundColor: colors.background.soft,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: radius.xs,
  },
  optionsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[1.5],
    marginTop: spacing[1],
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: metrics.chipHeight,
    paddingHorizontal: metrics.chipPaddingHorizontal,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    gap: 6,
  },
  chipUnselected: {
    backgroundColor: colors.background.soft,
    borderColor: colors.border.subtle,
  },
  chipRecommended: {
    borderColor: colors.primary.default,
  },
  chipSelected: {
    backgroundColor: colors.primary.default,
    borderColor: colors.primary.default,
  },
  chipText: {
    ...typography.textStyles.caption,
    fontWeight: '500',
  },
  chipTextUnselected: {
    color: colors.text.primary,
  },
  chipTextSelected: {
    color: colors.text.inverse,
  },
  recBadge: {
    backgroundColor: colors.primary.weak,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: radius.xs,
  },
  recBadgeSelected: {
    backgroundColor: 'rgba(255,255,255,0.25)',
  },
  recBadgeText: {
    fontSize: 9,
    fontWeight: '600',
    color: colors.primary.default,
  },
  recBadgeTextSelected: {
    color: colors.text.inverse,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    marginTop: spacing[2],
    paddingTop: spacing[2],
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border.divider,
  },
  actionBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: metrics.minTouchSize, // 严格保持 44dp 触控标准
    borderRadius: radius.sm,
    paddingHorizontal: spacing[3],
  },
  submitBtn: {
    backgroundColor: colors.primary.default,
  },
  submitBtnText: {
    ...typography.textStyles.caption,
    fontWeight: '600',
    color: colors.text.inverse,
  },
  skipBtn: {
    backgroundColor: colors.background.soft,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  skipBtnText: {
    ...typography.textStyles.caption,
    fontWeight: '500',
    color: colors.text.primary,
  },
  disabledBtn: {
    opacity: 0.45,
  },
  pressed: {
    opacity: 0.72,
  },
});
