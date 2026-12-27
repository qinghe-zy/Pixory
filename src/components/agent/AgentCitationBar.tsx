/**
 * Agent 紧凑可点来源引用栏（AgentCitationBar）
 *
 * 审美设计原则（Editorial Provenance · Quiet Luxury Minimal）：
 * - 单篇资料：收敛为单一精致珍珠白胶囊「[ 站点图标  站点名 · 标题摘要  › ]」，避免重复展示「来源(1) + 站点」；
 * - 多篇资料：首枚主胶囊采用层叠圆形真实网站 Favicon 簇 + 「N 篇参考资料 ›」，右侧配轻量单站微胶囊供一键直达定位；
 * - 视觉高度克制收敛为 28dp（配合 hitSlop 保障 >=44dp 舒适触控热区），不喧宾夺主抢夺对话正文视觉焦点。
 */
import React, { memo, useEffect, useMemo } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import type { AgentCitation } from '../../agent-core/kernel/types';
import {
  colors,
  radius,
  shadows,
  spacing,
  typography,
} from '../../design/tokens';
import {
  resolveSourceSiteIdentity,
  SiteFaviconBadge,
} from '../common/SiteFaviconBadge';

export interface AgentCitationBarProps {
  citations: AgentCitation[];
  gestureScopeId?: string;
  onHorizontalGestureActiveChange?: (gestureId: string, active: boolean) => void;
  onOpenCitation?: (citation: AgentCitation) => void;
  onOpenSources?: (citations: AgentCitation[], focusedCitation?: AgentCitation) => void;
}

function truncateCompact(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (Array.from(clean).length <= maxChars) {
    return clean;
  }
  return `${Array.from(clean).slice(0, maxChars).join('')}…`;
}

function formatSingleCitationLabel(citation: AgentCitation): string {
  const identity = resolveSourceSiteIdentity(citation);
  const siteName = identity.siteName;
  const rawTitle = (citation.title || '').replace(/\s+/g, ' ').trim();
  if (!rawTitle || rawTitle === siteName || rawTitle === identity.domain) {
    return truncateCompact(siteName, 20);
  }
  return `${truncateCompact(siteName, 8)} · ${truncateCompact(rawTitle, 14)}`;
}

function formatPreviewChipLabel(citation: AgentCitation): string {
  const identity = resolveSourceSiteIdentity(citation);
  if (identity.isWeb && identity.siteName) {
    return truncateCompact(identity.siteName, 11);
  }
  const fallback = (citation.title || identity.siteName || '参考资料').trim();
  return truncateCompact(fallback, 11);
}

function AgentCitationBarComponent({
  citations,
  gestureScopeId,
  onHorizontalGestureActiveChange,
  onOpenCitation,
  onOpenSources,
}: AgentCitationBarProps) {
  const gestureId = `citations:${gestureScopeId ?? 'msg'}`;

  useEffect(() => {
    return () => {
      onHorizontalGestureActiveChange?.(gestureId, false);
    };
  }, [gestureId, onHorizontalGestureActiveChange]);

  // 提取去重后的代表性站点用于主胶囊层叠图标簇（至多 3 枚）与预览微胶囊（至多 3 枚）
  const { clusterItems, previewItems } = useMemo(() => {
    if (!citations || citations.length === 0) {
      return { clusterItems: [] as AgentCitation[], previewItems: [] as AgentCitation[] };
    }
    const uniqueBySite: AgentCitation[] = [];
    const seenKeys = new Set<string>();
    for (const item of citations) {
      const identity = resolveSourceSiteIdentity(item);
      const dedupeKey = identity.domain || `${item.sourceType}:${item.title || item.id}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      uniqueBySite.push(item);
    }
    const baseList = uniqueBySite.length > 0 ? uniqueBySite : citations;
    return {
      clusterItems: baseList.slice(0, 3),
      previewItems: baseList.slice(0, 3),
    };
  }, [citations]);

  if (!citations || citations.length === 0) {
    return null;
  }

  // 单条资料精简态：单枚精致胶囊直显站点图标 + 站点与标题摘要
  if (citations.length === 1) {
    const onlyItem = citations[0];
    const singleLabel = formatSingleCitationLabel(onlyItem);
    return (
      <View style={styles.singleWrap}>
        <Pressable
          accessibilityLabel={`查看参考资料：${singleLabel}`}
          accessibilityRole="button"
          hitSlop={spacing[2]}
          onPress={() => {
            if (onOpenSources) {
              onOpenSources(citations, onlyItem);
            } else {
              onOpenCitation?.(onlyItem);
            }
          }}
          style={({ pressed }) => [styles.primaryCapsule, pressed && styles.pressed]}
        >
          <SiteFaviconBadge
            citation={onlyItem}
            ringColor={colors.border.default}
            ringWidth={StyleSheet.hairlineWidth}
            size={16}
          />
          <Text numberOfLines={1} style={styles.primaryCapsuleText}>
            {singleLabel}
          </Text>
          <Ionicons color={colors.text.tertiary} name="chevron-forward" size={11} />
        </Pressable>
      </View>
    );
  }

  return (
    <ScrollView
      contentContainerStyle={styles.row}
      horizontal
      nestedScrollEnabled
      onMomentumScrollEnd={() => onHorizontalGestureActiveChange?.(gestureId, false)}
      onScrollEndDrag={() => onHorizontalGestureActiveChange?.(gestureId, false)}
      onTouchCancel={() => onHorizontalGestureActiveChange?.(gestureId, false)}
      onTouchEnd={() => onHorizontalGestureActiveChange?.(gestureId, false)}
      onTouchStart={() => onHorizontalGestureActiveChange?.(gestureId, true)}
      showsHorizontalScrollIndicator={false}
      style={styles.scroll}
    >
      <Pressable
        accessibilityLabel={`查看全部 ${citations.length} 篇参考资料`}
        accessibilityRole="button"
        hitSlop={spacing[2]}
        onPress={() => {
          if (onOpenSources) {
            onOpenSources(citations);
          } else {
            onOpenCitation?.(citations[0]);
          }
        }}
        style={({ pressed }) => [styles.primaryCapsule, pressed && styles.pressed]}
      >
        <View style={styles.faviconStack}>
          {clusterItems.map((item, idx) => (
            <View
              key={item.id || `cluster_${idx}`}
              style={[
                styles.stackItem,
                idx > 0 && styles.stackItemOverlap,
                { zIndex: clusterItems.length - idx }, // 前置主站叠在上方，形成精致切边光环
              ]}
            >
              <SiteFaviconBadge
                citation={item}
                ringColor={colors.background.surface}
                ringWidth={1.5}
                size={16}
              />
            </View>
          ))}
        </View>
        <Text numberOfLines={1} style={styles.primaryCapsuleText}>
          {`${citations.length} 篇资料`}
        </Text>
        <Ionicons color={colors.text.tertiary} name="chevron-forward" size={11} />
      </Pressable>

      {previewItems.map((item, idx) => {
        const label = formatPreviewChipLabel(item);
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
            style={({ pressed }) => [styles.siteChip, pressed && styles.pressed]}
          >
            <SiteFaviconBadge
              citation={item}
              ringColor={colors.border.subtle}
              ringWidth={StyleSheet.hairlineWidth}
              size={15}
            />
            <Text numberOfLines={1} style={styles.siteChipText}>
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
  singleWrap: {
    marginTop: spacing[2],
    alignSelf: 'flex-start',
    maxWidth: '100%',
  },
  scroll: {
    marginTop: spacing[2],
    flexGrow: 0, // 保持紧凑横向胶囊高度，不纵向拉伸
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1.5],
    paddingVertical: 1, // 为微阴影预留 1px 呼吸边防止裁切
  },
  primaryCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 28, // 28dp 黄金轻量胶囊高度（配合 hitSlop 满足 44dp 触控热区）
    paddingLeft: spacing[1.5],
    paddingRight: spacing[2],
    borderRadius: radius.pill,
    backgroundColor: colors.background.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border.default,
    gap: spacing[1.5],
    maxWidth: 268, // 单条长标题防溢出上限
    ...(Platform.OS === 'ios' ? shadows.xs : null),
  },
  faviconStack: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  stackItem: {
    borderRadius: radius.pill,
  },
  stackItemOverlap: {
    marginLeft: -5, // 层叠圆环负间距
  },
  primaryCapsuleText: {
    ...typography.textStyles.caption,
    color: colors.text.primary,
    fontWeight: typography.weight.medium,
    flexShrink: 1,
  },
  siteChip: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 28, // 与主胶囊严格等高对齐
    paddingLeft: spacing[1.5],
    paddingRight: spacing[2],
    borderRadius: radius.pill,
    backgroundColor: colors.background.soft,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border.default,
    gap: spacing[1],
  },
  siteChipText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  pressed: {
    backgroundColor: '#F3F4F6',
  },
});
