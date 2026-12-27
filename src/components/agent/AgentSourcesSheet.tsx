/**
 * Agent 引用来源详情底部弹层（AgentSourcesSheet）
 *
 * 审美与交互设计（Editorial Provenance Cards）：
 * - 每条来源采用微边框轻浮白卡承载，顶部展示 20dp 真实网站 Favicon（自动多级解析与品牌徽标托底）、站点名称、域名/日期副标与序号微标；
 * - 聚焦来源（用户点击气泡下方指定站点微胶囊进入时）以柔和琥珀金微底与加深描边高亮定位；
 * - 摘要采用左侧竖线书摘排版，信息密度高而呼吸感充沛。
 */
import React, { memo } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import type { AgentCitation } from '../../agent-core/kernel/types';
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

export interface AgentSourcesSheetProps {
  visible: boolean;
  citations: AgentCitation[];
  initialCitationId?: string | null;
  onClose: () => void;
  onOpenCitation?: (citation: AgentCitation) => void;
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
      contentContainerStyle={styles.sheetContent}
      maxHeightRatio={0.8}
      onClose={onClose}
      title={`参考资料 (${citations.length})`}
      titleAlign="center"
      visible={visible}
    >
      {citations.length === 0 ? (
        <View style={styles.emptyBox}>
          <View style={styles.emptyIconCircle}>
            <Ionicons color={colors.text.secondary} name="library-outline" size={20} />
          </View>
          <Text style={styles.emptyTitle}>暂无参考资料记录</Text>
          <Text style={styles.emptyDesc}>当前回复未附带外部网页或本地知识切片引用。</Text>
        </View>
      ) : (
        <View style={styles.list}>
          {citations.map((item, idx) => {
            const focused = Boolean(initialCitationId && item.id === initialCitationId);
            const identity = resolveSourceSiteIdentity(item);
            const dateText = formatCitationPublishedDate(item.publishedAt);
            const showDomainSub =
              Boolean(identity.domain) &&
              identity.domain.toLowerCase() !== identity.siteName.toLowerCase();
            const interactive = Boolean(onOpenCitation);

            return (
              <Pressable
                key={item.id || `cit_${idx}`}
                accessibilityLabel={item.title || identity.siteName}
                accessibilityRole={interactive ? 'button' : undefined}
                disabled={!interactive}
                onPress={() => onOpenCitation?.(item)}
                style={({ pressed }) => [
                  styles.card,
                  focused && styles.cardFocused,
                  pressed && interactive && styles.pressed,
                ]}
              >
                <View style={styles.metaRow}>
                  <SiteFaviconBadge
                    citation={item}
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
                    <View style={[styles.indexBadge, focused && styles.indexBadgeFocused]}>
                      <Text allowFontScaling={false} style={styles.indexBadgeText}>
                        {idx + 1}
                      </Text>
                    </View>
                    {item.url ? (
                      <AgentIcon color={colors.text.tertiary} name="external-link" size={12} />
                    ) : (
                      <Ionicons color={colors.text.tertiary} name="chevron-forward" size={12} />
                    )}
                  </View>
                </View>

                <Text numberOfLines={2} style={styles.titleText}>
                  {item.title || identity.domain || identity.siteName}
                </Text>

                {item.snippet ? (
                  <View style={styles.snippetQuote}>
                    <Text numberOfLines={3} style={styles.snippetText}>
                      {item.snippet}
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

export const AgentSourcesSheet = memo(AgentSourcesSheetComponent);

const styles = StyleSheet.create({
  sheetContent: {
    paddingTop: spacing[3],
    paddingBottom: spacing[6],
  },
  list: {
    gap: rhythm.listCardGap,
  },
  card: {
    minHeight: metrics.minTouchSize,
    padding: spacing[3],
    borderRadius: radius.md,
    backgroundColor: colors.background.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border.default,
    gap: rhythm.cardContentGap,
    // Keep elevation off Android cards so focused/pressed states never cast muddy outer border halos
    ...(Platform.OS === 'ios' ? shadows.xs : null),
  },
  cardFocused: {
    backgroundColor: '#FBF7EF',
    borderColor: colors.text.gold,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  metaTextGroup: {
    flex: 1, // 站点与域名区域自适应弹性收缩
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
    overflow: 'hidden',
  },
  siteNameText: {
    ...typography.textStyles.caption,
    color: colors.text.primary,
    fontWeight: typography.weight.semibold,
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
    minWidth: 18, // 紧凑编号徽标最小宽度
    height: 18,
    paddingHorizontal: spacing[1],
    borderRadius: radius.pill,
    backgroundColor: colors.background.soft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  indexBadgeFocused: {
    backgroundColor: colors.background.surface,
  },
  indexBadgeText: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    fontWeight: typography.weight.semibold,
  },
  titleText: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.heading,
  },
  snippetQuote: {
    borderLeftWidth: 2, // 书摘式引用左竖线宽度
    borderLeftColor: colors.border.strong,
    paddingLeft: spacing[2],
  },
  snippetText: {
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
  pressed: {
    backgroundColor: '#F4F4F5',
  },
});
