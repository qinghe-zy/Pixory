/**
 * Agent 紧凑可点来源引用栏（AgentCitationBar）
 *
 * 将网页检索、知识库切片或文档定位来源折叠为极简水平胶囊行，
 * 自带语义矢量图标（地球/文档/检索/记忆/插件）与外链标示，点击查看原文或确认打开外链。
 */
import React, { memo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import type { AgentCitation } from '../../agent-core/kernel/types';
import {
  colors,
  metrics,
  radius,
  rhythm,
  spacing,
  typography,
} from '../../design/tokens';
import { AgentIcon } from './AgentIcons';
import { resolveCitationIconName } from './agentStepPresentation';

export interface AgentCitationBarProps {
  citations: AgentCitation[];
  onOpenCitation?: (citation: AgentCitation) => void;
  onOpenSources?: (citations: AgentCitation[], focusedCitation?: AgentCitation) => void;
}

function formatCitationLabel(citation: AgentCitation): string {
  let hostLabel = '';
  if (citation.domain) {
    hostLabel = citation.domain;
  } else if (citation.url) {
    try {
      const parsed = new URL(
        citation.url.includes('://') ? citation.url : `https://${citation.url}`,
      );
      hostLabel = parsed.hostname.replace(/^www\./, '');
    } catch (err) {
      void err;
      hostLabel = '';
    }
  }
  const baseTitle = (hostLabel || citation.title || '来源').trim();
  return baseTitle.length > 16 ? `${baseTitle.slice(0, 16)}…` : baseTitle;
}

function AgentCitationBarComponent({
  citations,
  onOpenCitation,
  onOpenSources,
}: AgentCitationBarProps) {
  if (!citations || citations.length === 0) {
    return null;
  }

  const previewCitations = citations.slice(0, 2);

  return (
    <ScrollView
      contentContainerStyle={styles.row}
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.scroll}
    >
      <Pressable
        accessibilityLabel={`查看全部 ${citations.length} 个参考来源`}
        accessibilityRole="button"
        hitSlop={spacing[2]}
        onPress={() => {
          if (onOpenSources) {
            onOpenSources(citations);
          } else {
            onOpenCitation?.(citations[0]);
          }
        }}
        style={({ pressed }) => [styles.summaryPill, pressed && styles.pressed]}
      >
        <AgentIcon color={colors.text.secondary} name="layers" size={12} strokeWidth={1.3} />
        <Text numberOfLines={1} style={styles.chipText}>
          来源 ({citations.length})
        </Text>
      </Pressable>

      {previewCitations.map((item, idx) => {
        const iconName = resolveCitationIconName(item.sourceType);
        const label = formatCitationLabel(item);

        return (
          <Pressable
            key={item.id || `cit_${idx}`}
            accessibilityLabel={`查看来源 ${label}`}
            accessibilityRole="button"
            hitSlop={spacing[2]}
            onPress={() => {
              if (onOpenSources) {
                onOpenSources(citations, item);
              } else {
                onOpenCitation?.(item);
              }
            }}
            style={({ pressed }) => [styles.chip, pressed && styles.pressed]}
          >
            <AgentIcon color={colors.text.secondary} name={iconName} size={12} strokeWidth={1.3} />
            <Text numberOfLines={1} style={styles.chipText}>
              {label}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export const AgentCitationBar = memo(AgentCitationBarComponent);

const styles = StyleSheet.create({
  scroll: {
    marginTop: spacing[2],
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rhythm.inlineGap,
  },
  summaryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: metrics.chipHeight,
    paddingHorizontal: metrics.chipPaddingHorizontal,
    borderRadius: radius.pill,
    backgroundColor: colors.background.soft,
    gap: spacing[1.5],
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: metrics.chipHeight,
    paddingHorizontal: metrics.chipPaddingHorizontal,
    borderRadius: radius.pill,
    backgroundColor: colors.background.soft,
    gap: spacing[1.5],
  },
  chipText: {
    ...typography.textStyles.caption,
    color: colors.text.body,
  },
  pressed: {
    opacity: 0.72,
  },
});
