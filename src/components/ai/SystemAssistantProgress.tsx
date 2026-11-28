/**
 * 系统管家进度树（SystemAssistantProgress）
 *
 * 严格遵循 Claude Code 极简层级与 Pixory Design Tokens：
 * - 取消多余计数胶囊与厚重外框，采用 `●` 主状态点 + `⎿` 子步骤摘要；
 * - 100% 兼容既有 props 与 systemAssistantPresentation 状态派生逻辑。
 */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import type { SystemTaskSnapshot } from '../../ai/systemAssistant/systemAssistantTypes';
import {
  getSystemProgressRows,
  getSystemProgressState,
  getSystemProgressSummary,
  shouldShowSystemProgress,
  type SystemProgressRow,
} from '../../ai/systemAssistant/systemAssistantPresentation';
import { colors, metrics, radius, rhythm, spacing, typography } from '../../design/tokens';

interface SystemAssistantProgressProps {
  task?: SystemTaskSnapshot | null;
  messageStatus: string;
  hasAnswer: boolean;
  defaultExpanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
}

function resolveBulletColor(tone: SystemProgressRow['tone'] | string, busy: boolean): string {
  if (busy) return colors.primary.default;
  if (tone === 'success') return colors.semantic.taskSuccess;
  if (tone === 'danger') return colors.semantic.danger;
  return colors.text.secondary;
}

export function SystemAssistantProgress({
  task,
  messageStatus,
  hasAnswer,
  defaultExpanded = false,
  onExpandedChange,
}: SystemAssistantProgressProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  useEffect(() => {
    setExpanded(defaultExpanded);
  }, [defaultExpanded]);

  if (!shouldShowSystemProgress(task)) return null;

  const state = getSystemProgressState(task, messageStatus, hasAnswer);
  const rows = getSystemProgressRows(task, state);
  const summary = getSystemProgressSummary(task, state, rows);

  function handleToggle() {
    const next = !expanded;
    setExpanded(next);
    onExpandedChange?.(next);
  }

  return (
    <View style={styles.container}>
      <Pressable
        accessibilityLabel={summary.title}
        accessibilityRole="button"
        accessibilityState={{ expanded, busy: state.busy }}
        onPress={handleToggle}
        style={({ pressed }) => [styles.summaryRow, pressed && styles.pressed]}
      >
        <View style={[styles.bulletDot, { backgroundColor: resolveBulletColor(summary.tone, summary.busy) }]} />
        <Text numberOfLines={1} style={styles.summaryTitle}>
          {summary.title}
        </Text>
        <Ionicons
          color={colors.text.secondary}
          name={expanded ? 'chevron-up' : 'chevron-down'}
          size={metrics.iconSizeSm - 4}
        />
      </Pressable>

      {expanded && rows.length > 0 ? (
        <Animated.View
          accessibilityLiveRegion="polite"
          entering={FadeIn.duration(160)}
          exiting={FadeOut.duration(120)}
          style={styles.treeList}
        >
          {rows.map((row, index) => (
            <View key={`${index}:${row.label}`} style={styles.stepRow}>
              <Text
                numberOfLines={2}
                style={[
                  styles.stepLabel,
                  row.busy && styles.stepLabelBusy,
                  row.tone === 'danger' && styles.stepLabelDanger,
                ]}
              >
                {`⎿  ${row.label}`}
              </Text>
              {row.tone === 'success' ? (
                <Ionicons
                  color={colors.semantic.taskSuccess}
                  name="checkmark"
                  size={metrics.iconSizeSm - 4}
                />
              ) : null}
            </View>
          ))}
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignSelf: 'stretch',
    marginVertical: spacing[1],
    gap: rhythm.microGap,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: metrics.chipHeight,
    paddingHorizontal: spacing[2],
    paddingVertical: spacing[1],
    borderRadius: radius.sm,
    backgroundColor: colors.background.soft,
    gap: rhythm.inlineGap,
  },
  bulletDot: {
    width: 6,
    height: 6,
    borderRadius: radius.pill,
  },
  summaryTitle: {
    ...typography.textStyles.caption,
    color: colors.text.body,
    fontWeight: '500',
    flexShrink: 1,
  },
  treeList: {
    paddingLeft: spacing[3],
    gap: rhythm.microGap,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rhythm.inlineGap,
  },
  stepLabel: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    flex: 1,
  },
  stepLabelBusy: {
    color: colors.text.heading,
    fontWeight: '500',
  },
  stepLabelDanger: {
    color: colors.semantic.danger,
  },
  pressed: {
    opacity: 0.72,
  },
});
