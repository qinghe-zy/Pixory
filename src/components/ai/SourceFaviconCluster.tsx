/**
 * 来源网站微缩图标簇组件（SourceFaviconCluster）
 *
 * 用于思考步骤行右侧的层叠圆形真实网站 Favicon 簇：
 * - 统一复用 SiteFaviconBadge 多级真实 Favicon 解析（siteIconUrl -> 站点 /favicon.ico -> 45+ 品牌微标零白闪托底）；
 * - 前 N 个唯一域名以 1.5dp 纯白切边光环负间距层叠，超出显示 +N 计数微标。
 */
import React, { memo, useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import type { AgentCitation, AgentStep } from '../../agent-core/kernel/types';
import { colors, radius, spacing } from '../../design/tokens';
import {
  extractPublicHostname,
  resolveSourceSiteIdentity,
  SiteFaviconBadge,
  stripWwwPrefix,
} from '../common/SiteFaviconBadge';

export interface SourceFaviconClusterProps {
  step?: AgentStep;
  citations?: AgentCitation[];
  urls?: string[];
  maxBadges?: number;
  onPress?: () => void;
}

interface ClusterSourceEntry {
  key: string;
  url?: string;
  domain?: string;
  siteName?: string;
  siteIconUrl?: string;
}

export const SourceFaviconCluster = memo(function SourceFaviconCluster({
  step,
  citations,
  urls,
  maxBadges = 3,
  onPress,
}: SourceFaviconClusterProps) {
  const entries = useMemo(() => {
    const effectiveCitations = (citations && citations.length > 0 ? citations : step?.citations) ?? [];
    const seenDomains = new Set<string>();
    const list: ClusterSourceEntry[] = [];

    for (const c of effectiveCitations) {
      const identity = resolveSourceSiteIdentity(c);
      const dedupeKey = identity.domain || `${c.sourceType}:${c.id}`;
      if (!dedupeKey || seenDomains.has(dedupeKey)) continue;
      seenDomains.add(dedupeKey);
      list.push({
        key: `${dedupeKey}_${list.length}`,
        url: c.url,
        domain: c.domain,
        siteName: c.siteName,
        siteIconUrl: c.siteIconUrl,
      });
    }

    if (list.length === 0 && urls && urls.length > 0) {
      for (const rawUrl of urls) {
        const host = stripWwwPrefix(extractPublicHostname(rawUrl));
        if (!host || seenDomains.has(host)) continue;
        seenDomains.add(host);
        list.push({
          key: `${host}_${list.length}`,
          url: rawUrl,
          domain: host,
        });
      }
    }

    return list;
  }, [step, citations, urls]);

  if (entries.length === 0) {
    return null;
  }

  const visibleEntries = entries.slice(0, maxBadges);
  const remainingCount = entries.length - maxBadges;

  return (
    <Pressable
      accessibilityLabel={`查看参考网站列表 (共 ${entries.length} 个来源)`}
      accessibilityRole={onPress ? 'button' : undefined}
      disabled={!onPress}
      hitSlop={spacing[2]}
      onPress={onPress}
      style={({ pressed }) => [styles.container, pressed && onPress && styles.pressed]}
    >
      <View style={styles.clusterRow}>
        {visibleEntries.map((entry, idx) => (
          <View
            key={entry.key}
            style={[
              styles.badgeSlot,
              idx > 0 && styles.overlappingBadge,
              { zIndex: visibleEntries.length - idx + 1 }, // 左前右后自然层叠层次
            ]}
          >
            <SiteFaviconBadge
              domain={entry.domain}
              ringColor={colors.background.surface}
              ringWidth={1.5}
              siteIconUrl={entry.siteIconUrl}
              siteName={entry.siteName}
              size={18}
              sourceType="web"
              url={entry.url}
            />
          </View>
        ))}

        {remainingCount > 0 ? (
          <View style={[styles.tailBadge, styles.moreBadge, styles.overlappingBadge]}>
            <Text allowFontScaling={false} style={styles.moreBadgeText}>
              +{remainingCount}
            </Text>
          </View>
        ) : (
          <View style={[styles.tailBadge, styles.chevronBadge, styles.overlappingBadge]}>
            <Ionicons color={colors.text.tertiary} name="chevron-forward" size={10} />
          </View>
        )}
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 2, // 极简行尾内边距
    paddingVertical: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clusterRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  badgeSlot: {
    borderRadius: radius.pill,
  },
  overlappingBadge: {
    marginLeft: -5, // 层叠圆标紧凑负偏移
  },
  tailBadge: {
    width: 18, // 与 18dp 网站图标等径对齐
    height: 18,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: colors.background.surface,
  },
  moreBadge: {
    backgroundColor: colors.background.soft,
  },
  moreBadgeText: {
    fontSize: 8.5, // 微标数字字号适配 18dp 圆环
    fontWeight: '700',
    color: colors.text.secondary,
  },
  chevronBadge: {
    backgroundColor: colors.background.soft,
  },
  pressed: {
    opacity: 0.72,
  },
});
