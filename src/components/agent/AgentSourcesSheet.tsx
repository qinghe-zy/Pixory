/**
 * Agent 引用来源详情底部弹层（AgentSourcesSheet）
 *
 * 对标手机端 Claude 交互：
 * 气泡仅展示轻量来源胶囊，点击后通过底部弹层查看完整站点域名、摘录与跳转外链。
 */
import React, { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { AgentCitation } from '../../agent-core/kernel/types';
import {
  colors,
  metrics,
  radius,
  rhythm,
  spacing,
  typography,
} from '../../design/tokens';
import { UnifiedBottomSheet } from '../unified/UnifiedBottomSheet';
import { AgentIcon } from './AgentIcons';
import { resolveCitationIconName } from './agentStepPresentation';

export interface AgentSourcesSheetProps {
  visible: boolean;
  citations: AgentCitation[];
  initialCitationId?: string | null;
  onClose: () => void;
  onOpenCitation?: (citation: AgentCitation) => void;
}

function formatSourceDomain(citation: AgentCitation): string {
  if (citation.url) {
    try {
      const parsed = new URL(
        citation.url.includes('://') ? citation.url : `https://${citation.url}`,
      );
      return parsed.hostname.replace(/^www\./, '');
    } catch {
      return citation.url;
    }
  }
  switch (citation.sourceType) {
    case 'knowledge':
      return '知识库';
    case 'memory':
      return '记忆';
    case 'document':
      return '本地文档';
    case 'mcp':
      return '外部工具';
    case 'chat':
      return '历史会话';
    case 'web':
    default:
      return '网页';
  }
}

function AgentSourcesSheetComponent({
  visible,
  citations,
  initialCitationId,
  onClose,
  onOpenCitation,
}: AgentSourcesSheetProps) {
  return (
    <UnifiedBottomSheet
      maxHeightRatio={0.78}
      onClose={onClose}
      title={`参考来源 (${citations.length})`}
      visible={visible}
    >
      {citations.length === 0 ? (
        <Text style={styles.emptyText}>暂无参考来源记录</Text>
      ) : (
        <View style={styles.list}>
          {citations.map((item, idx) => {
            const focused = Boolean(initialCitationId && item.id === initialCitationId);
            const domain = formatSourceDomain(item);
            const interactive = Boolean(onOpenCitation);
            return (
              <Pressable
                key={item.id || `cit_${idx}`}
                accessibilityLabel={item.title || domain}
                accessibilityRole={interactive ? 'button' : undefined}
                disabled={!interactive}
                onPress={() => onOpenCitation?.(item)}
                style={({ pressed }) => [
                  styles.itemRow,
                  focused && styles.itemFocused,
                  pressed && interactive && styles.pressed,
                ]}
              >
                <View style={styles.itemHeader}>
                  <AgentIcon
                    color={colors.primary.default}
                    name={resolveCitationIconName(item.sourceType)}
                    size={14}
                  />
                  <Text numberOfLines={1} style={styles.domainText}>
                    {domain}
                  </Text>
                  {item.url ? (
                    <AgentIcon color={colors.text.tertiary} name="external-link" size={12} />
                  ) : null}
                </View>

                <Text numberOfLines={2} style={styles.titleText}>
                  {item.title || domain}
                </Text>

                {item.snippet ? (
                  <Text numberOfLines={3} style={styles.snippetText}>
                    {item.snippet}
                  </Text>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      )}
    </UnifiedBottomSheet>
  );
}

export const AgentSourcesSheet = memo(AgentSourcesSheetComponent);

const styles = StyleSheet.create({
  emptyText: {
    ...typography.textStyles.caption,
    color: colors.text.tertiary,
  },
  list: {
    gap: rhythm.listCardGap,
  },
  itemRow: {
    minHeight: metrics.minTouchSize,
    justifyContent: 'center',
    paddingVertical: spacing[2],
    paddingHorizontal: spacing[3],
    borderRadius: radius.md,
    backgroundColor: colors.background.soft,
    gap: rhythm.microGap,
  },
  itemFocused: {
    backgroundColor: colors.primary.weak,
  },
  itemHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rhythm.microGap,
  },
  domainText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    flex: 1,
  },
  titleText: {
    ...typography.textStyles.body,
    color: colors.text.primary,
    fontWeight: '500',
  },
  snippetText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  pressed: {
    opacity: 0.72,
  },
});
