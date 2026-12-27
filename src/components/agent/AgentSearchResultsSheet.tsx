/**
 * 搜索结果底部抽屉（AgentSearchResultsSheet）
 *
 * 与 AgentSourcesSheet 保持完全同源的杂志感资料卡体系：
 * 1. 顶部可选展示当前检索词微胶囊；
 * 2. 逐条采用微边框轻浮白卡展示 20dp 多级真实网站 Favicon（siteIconUrl -> 站点 /favicon.ico -> 品牌徽标零白闪托底）、
 *    中文站点名称、域名/日期副标、序号微标、双行标题与书摘式摘要；
 * 3. 点击条目安全跳转对应外链，搜索失败或无结果时展示清晰空状态。
 */
import React, { memo, useMemo } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import type { AgentCitation, AgentStep } from '../../agent-core/kernel/types';
import {
  colors,
  metrics,
  radius,
  rhythm,
  shadows,
  spacing,
  typography,
} from '../../design/tokens';
import {
  formatCitationPublishedDate,
  resolveSourceSiteIdentity,
  SiteFaviconBadge,
} from '../common/SiteFaviconBadge';
import { UnifiedBottomSheet } from '../unified/UnifiedBottomSheet';
import { AgentIcon } from './AgentIcons';

export interface AgentSearchResultsSheetProps {
  visible: boolean;
  step: AgentStep | null;
  fallbackCitations?: AgentCitation[];
  onClose: () => void;
  onOpenCitation?: (citation: AgentCitation) => void;
}

function AgentSearchResultsSheetComponent({
  visible,
  step,
  fallbackCitations,
  onClose,
  onOpenCitation,
}: AgentSearchResultsSheetProps) {
  const results = useMemo(() => {
    if (!step) return [];
    if (step.citations && step.citations.length > 0) {
      return step.citations;
    }
    if (step.status === 'failed' || step.status === 'aborted' || step.status === 'denied') {
      return [];
    }
    return (fallbackCitations ?? []).filter((c) => c.sourceType === 'web' && Boolean(c.url));
  }, [step, fallbackCitations]);

  const isFailed =
    step?.status === 'failed' || step?.status === 'aborted' || step?.status === 'denied';

  const queryLabel = useMemo(() => {
    if (!step) return '';
    if (step.argsRaw) {
      try {
        const parsed = JSON.parse(step.argsRaw) as Record<string, unknown>;
        if (typeof parsed.query === 'string' && parsed.query.trim()) {
          return parsed.query.trim();
        }
      } catch {
        // ignore partial JSON
      }
    }
    return step.argsSummary?.trim() ?? '';
  }, [step]);

  const sheetTitle = results.length > 0 ? `搜索结果 (${results.length})` : '搜索结果';

  return (
    <UnifiedBottomSheet
      contentContainerStyle={styles.sheetContent}
      maxHeightRatio={0.8}
      onClose={onClose}
      title={sheetTitle}
      titleAlign="center"
      visible={visible}
    >
      {results.length === 0 ? (
        <View style={styles.emptyBox}>
          <View style={styles.emptyIconCircle}>
            <Ionicons
              color={colors.text.secondary}
              name={isFailed ? 'cloud-offline-outline' : 'globe-outline'}
              size={22}
            />
          </View>
          <Text style={styles.emptyTitle}>
            {isFailed ? '本次联网搜索未能拿到网页结果' : '暂未获取到匹配的搜索结果'}
          </Text>
          <Text style={styles.emptyDesc}>
            {queryLabel
              ? `未能检索到「${queryLabel}」的可用公开来源，可稍后重试或换个关键词。`
              : '请检查当前网络连接、模型联网权限或搜索引擎配置后重试。'}
          </Text>
        </View>
      ) : (
        <View style={styles.list}>
          {queryLabel ? (
            <View style={styles.queryBanner}>
              <Ionicons color={colors.text.tertiary} name="search-outline" size={13} />
              <Text numberOfLines={1} style={styles.queryBannerText}>
                {queryLabel}
              </Text>
            </View>
          ) : null}

          {results.map((citation, idx) => {
            const identity = resolveSourceSiteIdentity(citation);
            const dateText = formatCitationPublishedDate(citation.publishedAt);
            const showDomainSub =
              Boolean(identity.domain) &&
              identity.domain.toLowerCase() !== identity.siteName.toLowerCase();
            const canOpen = Boolean(citation.url && onOpenCitation);

            return (
              <Pressable
                key={citation.id || `res_${idx}`}
                accessibilityLabel={citation.title || identity.siteName}
                accessibilityRole={canOpen ? 'button' : undefined}
                disabled={!canOpen}
                onPress={() => canOpen && onOpenCitation?.(citation)}
                style={({ pressed }) => [
                  styles.card,
                  pressed && canOpen && styles.itemPressed,
                ]}
              >
                <View style={styles.sourceMetaRow}>
                  <SiteFaviconBadge
                    citation={citation}
                    ringColor={colors.border.default}
                    ringWidth={StyleSheet.hairlineWidth}
                    size={20}
                  />

                  <View style={styles.metaTextGroup}>
                    <Text numberOfLines={1} style={styles.siteNameText}>
                      {identity.siteName}
                    </Text>
                    {showDomainSub ? (
                      <Text numberOfLines={1} style={styles.metaSubText}>
                        {`· ${identity.domain}`}
                      </Text>
                    ) : null}
                    {dateText ? (
                      <Text numberOfLines={1} style={styles.metaSubText}>
                        {`· ${dateText}`}
                      </Text>
                    ) : null}
                  </View>

                  <View style={styles.trailingMeta}>
                    <View style={styles.indexBadge}>
                      <Text allowFontScaling={false} style={styles.indexBadgeText}>
                        {idx + 1}
                      </Text>
                    </View>
                    {canOpen ? (
                      <AgentIcon color={colors.text.tertiary} name="external-link" size={12} />
                    ) : null}
                  </View>
                </View>

                <Text numberOfLines={2} style={styles.resultTitle}>
                  {citation.title || identity.domain || identity.siteName}
                </Text>

                {citation.snippet ? (
                  <View style={styles.snippetQuote}>
                    <Text numberOfLines={2} style={styles.resultSnippet}>
                      {citation.snippet}
                    </Text>
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      )}
    </UnifiedBottomSheet>
  );
}

export const AgentSearchResultsSheet = memo(AgentSearchResultsSheetComponent);

const styles = StyleSheet.create({
  sheetContent: {
    paddingTop: spacing[3],
    paddingBottom: spacing[6],
  },
  list: {
    gap: rhythm.listCardGap,
  },
  queryBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    maxWidth: '100%',
    paddingHorizontal: spacing[2],
    paddingVertical: spacing[1],
    borderRadius: radius.pill,
    backgroundColor: colors.background.soft,
    gap: spacing[1.5],
  },
  queryBannerText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    flexShrink: 1,
  },
  card: {
    minHeight: metrics.minTouchSize,
    padding: spacing[3],
    borderRadius: radius.md,
    backgroundColor: colors.background.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border.default,
    gap: rhythm.cardContentGap,
    ...(Platform.OS === 'ios' ? shadows.xs : null),
  },
  itemPressed: {
    backgroundColor: '#F4F4F5',
  },
  sourceMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  metaTextGroup: {
    flex: 1, // 站点信息弹性占满中栏
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
    overflow: 'hidden',
  },
  siteNameText: {
    ...typography.textStyles.caption,
    fontWeight: typography.weight.semibold,
    color: colors.text.primary,
    flexShrink: 0,
    maxWidth: '58%',
  },
  metaSubText: {
    ...typography.textStyles.micro,
    color: colors.text.tertiary,
    flexShrink: 1,
  },
  trailingMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1.5],
  },
  indexBadge: {
    minWidth: 18, // 紧凑序号圆标最小宽度
    height: 18,
    paddingHorizontal: spacing[1],
    borderRadius: radius.pill,
    backgroundColor: colors.background.soft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  indexBadgeText: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    fontWeight: typography.weight.semibold,
  },
  resultTitle: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.heading,
  },
  snippetQuote: {
    borderLeftWidth: 2, // 书摘式左引线宽度
    borderLeftColor: colors.border.strong,
    paddingLeft: spacing[2],
  },
  resultSnippet: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing[8],
    paddingHorizontal: spacing[4],
    gap: rhythm.cardContentGap,
  },
  emptyIconCircle: {
    width: metrics.minTouchSize,
    height: metrics.minTouchSize,
    borderRadius: radius.pill,
    backgroundColor: colors.background.soft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: {
    ...typography.textStyles.emptyTitle,
    color: colors.text.heading,
    textAlign: 'center',
  },
  emptyDesc: {
    ...typography.textStyles.emptyDescription,
    color: colors.text.secondary,
    textAlign: 'center',
  },
});
