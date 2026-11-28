/**
 * 来源网站微缩图标簇组件（SourceFaviconCluster）
 *
 * 对标 DeepSeek 手机端搜索/精读步骤后方层叠排布的圆形 Favicon 网站徽标簇：
 * 1. 自动从步骤引用的 citations 或 URL 中提取域名；
 * 2. 识别常见中文主流站点品牌色与文字，其它域名基于哈希生成优雅微标；
 * 3. 负边距重叠展示前 3 个站点，末尾显示链接指示符或 +N 徽标；
 * 4. 触控友好，点击直通来源详情抽屉。
 */
import React, { memo, useMemo, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, typography } from '../../design/tokens';
import type { AgentCitation, AgentStep } from '../../agent-core/kernel/types';

export interface SourceFaviconClusterProps {
  step?: AgentStep;
  citations?: AgentCitation[];
  urls?: string[];
  maxBadges?: number;
  onPress?: () => void;
}

interface FaviconBadgeItem {
  id: string;
  label: string;
  bgColor: string;
  textColor: string;
  domain: string;
  iconUrl?: string;
}

const BRAND_PRESETS: Record<string, { label: string; bgColor: string; textColor: string }> = {
  'weather.com.cn': { label: '气', bgColor: '#1D72C8', textColor: '#FFFFFF' },
  'tianqi.com': { label: '天', bgColor: '#16A34A', textColor: '#FFFFFF' },
  'moji.com': { label: '墨', bgColor: '#1F2937', textColor: '#FFFFFF' },
  'eastday.com': { label: '东', bgColor: '#E63946', textColor: '#FFFFFF' },
  'sina.com.cn': { label: '浪', bgColor: '#E6162D', textColor: '#FFFFFF' },
  'thepaper.cn': { label: '澎', bgColor: '#1E293B', textColor: '#FFFFFF' },
  'cctv.com': { label: '央', bgColor: '#C8102E', textColor: '#FFFFFF' },
  'xinhuanet.com': { label: '新', bgColor: '#C8102E', textColor: '#FFFFFF' },
  'people.com.cn': { label: '人', bgColor: '#D92323', textColor: '#FFFFFF' },
  'csdn.net': { label: 'C', bgColor: '#FC5531', textColor: '#FFFFFF' },
  'juejin.cn': { label: '掘', bgColor: '#1E80FF', textColor: '#FFFFFF' },
  'zhihu.com': { label: '知', bgColor: '#0066FF', textColor: '#FFFFFF' },
  'baidu.com': { label: '百', bgColor: '#2932E1', textColor: '#FFFFFF' },
  'github.com': { label: 'GH', bgColor: '#24292E', textColor: '#FFFFFF' },
  'weibo.com': { label: '微', bgColor: '#E6162D', textColor: '#FFFFFF' },
  'bilibili.com': { label: 'B', bgColor: '#00A1D6', textColor: '#FFFFFF' },
  'toutiao.com': { label: '头', bgColor: '#F85959', textColor: '#FFFFFF' },
  'sohu.com': { label: '搜', bgColor: '#FFB800', textColor: '#FFFFFF' },
  'qq.com': { label: '企', bgColor: '#12B7F5', textColor: '#FFFFFF' },
  '163.com': { label: '易', bgColor: '#E60000', textColor: '#FFFFFF' },
  'wikipedia.org': { label: 'W', bgColor: '#636466', textColor: '#FFFFFF' },
  'bing.com': { label: 'B', bgColor: '#008373', textColor: '#FFFFFF' },
};

const PALETTE = [
  { bgColor: '#E0F2FE', textColor: '#0369A1' },
  { bgColor: '#FEF3C7', textColor: '#B45309' },
  { bgColor: '#F3E8FF', textColor: '#7E22CE' },
  { bgColor: '#DCFCE7', textColor: '#15803D' },
  { bgColor: '#FCE7F3', textColor: '#BE185D' },
];

function extractDomain(rawUrl: string): string {
  try {
    const url = rawUrl.includes('://') ? rawUrl : `https://${rawUrl}`;
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return rawUrl.slice(0, 16);
  }
}

function resolveBadgeForDomain(
  domain: string,
  idx: number,
  siteName?: string,
  iconUrl?: string,
): FaviconBadgeItem {
  const safeIcon = iconUrl && /^https?:\/\//i.test(iconUrl) ? iconUrl : undefined;
  for (const [key, preset] of Object.entries(BRAND_PRESETS)) {
    if (domain === key || domain.endsWith(`.${key}`)) {
      return {
        id: `${domain}_${idx}`,
        label: preset.label,
        bgColor: preset.bgColor,
        textColor: preset.textColor,
        domain,
        ...(safeIcon ? { iconUrl: safeIcon } : {}),
      };
    }
  }

  let hash = 0;
  for (let i = 0; i < domain.length; i += 1) {
    hash = (hash * 31 + domain.charCodeAt(i)) & 0xffffffff;
  }
  const color = PALETTE[Math.abs(hash) % PALETTE.length];
  const siteFirst = siteName?.trim().slice(0, 1);
  const firstLetter = siteFirst || domain.replace(/[^a-zA-Z0-9]/g, '').slice(0, 2).toUpperCase() || 'W';

  return {
    id: `${domain}_${idx}`,
    label: firstLetter,
    bgColor: color.bgColor,
    textColor: color.textColor,
    domain,
    ...(safeIcon ? { iconUrl: safeIcon } : {}),
  };
}

export const SourceFaviconCluster = memo(function SourceFaviconCluster({
  step,
  citations,
  urls,
  maxBadges = 3,
  onPress,
}: SourceFaviconClusterProps) {
  const [failedIconIds, setFailedIconIds] = useState<Record<string, true>>({});
  const badgeList = useMemo(() => {
    const effectiveCitations = (citations && citations.length > 0 ? citations : step?.citations) ?? [];
    const seenDomains = new Set<string>();
    const items: FaviconBadgeItem[] = [];

    for (const c of effectiveCitations) {
      const dom = c.domain ? c.domain.replace(/^www\./, '').toLowerCase() : c.url ? extractDomain(c.url) : '';
      if (!dom || seenDomains.has(dom)) continue;
      seenDomains.add(dom);
      items.push(resolveBadgeForDomain(dom, items.length, c.siteName, c.siteIconUrl));
    }

    if (items.length === 0 && urls && urls.length > 0) {
      for (const u of urls) {
        const dom = extractDomain(u);
        if (!dom || seenDomains.has(dom)) continue;
        seenDomains.add(dom);
        items.push(resolveBadgeForDomain(dom, items.length));
      }
    }

    return items;
  }, [step, citations, urls]);

  if (badgeList.length === 0) {
    return null;
  }

  const visibleBadges = badgeList.slice(0, maxBadges);
  const remainingCount = badgeList.length - maxBadges;

  return (
    <Pressable
      accessibilityLabel={`查看参考网站列表 (共 ${badgeList.length} 个来源)`}
      accessibilityRole={onPress ? 'button' : undefined}
      disabled={!onPress}
      hitSlop={6}
      onPress={onPress}
      style={({ pressed }) => [styles.container, pressed && onPress && styles.pressed]}
    >
      <View style={styles.clusterRow}>
        {visibleBadges.map((badge, idx) => {
          const showRemoteIcon = Boolean(badge.iconUrl) && !failedIconIds[badge.id];
          return (
            <View
              key={badge.id}
              style={[
                styles.badgeCircle,
                { backgroundColor: showRemoteIcon ? colors.background.surface : badge.bgColor },
                idx > 0 && styles.overlappingBadge,
              ]}
            >
              {showRemoteIcon ? (
                <Image
                  onError={() => setFailedIconIds((prev) => ({ ...prev, [badge.id]: true }))}
                  source={{ uri: badge.iconUrl }}
                  style={styles.badgeImage}
                />
              ) : (
                <Text style={[styles.badgeText, { color: badge.textColor }]}>
                  {badge.label}
                </Text>
              )}
            </View>
          );
        })}

        {remainingCount > 0 ? (
          <View style={[styles.badgeCircle, styles.moreBadge, styles.overlappingBadge]}>
            <Text style={styles.moreBadgeText}>+{remainingCount}</Text>
          </View>
        ) : (
          <View style={[styles.badgeCircle, styles.linkIconBadge, styles.overlappingBadge]}>
            <Ionicons color={colors.text.tertiary} name="link-outline" size={10} />
          </View>
        )}
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 2,
    paddingVertical: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clusterRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  badgeCircle: {
    width: 17,
    height: 17,
    borderRadius: radius.pill,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: colors.background.surface,
  },
  badgeImage: {
    width: 15,
    height: 15,
    borderRadius: radius.pill,
  },
  overlappingBadge: {
    marginLeft: -5,
  },
  badgeText: {
    fontSize: 9,
    fontWeight: '700',
    lineHeight: 11,
  },
  moreBadge: {
    backgroundColor: colors.background.soft,
  },
  moreBadgeText: {
    fontSize: 8,
    fontWeight: '600',
    color: colors.text.secondary,
  },
  linkIconBadge: {
    backgroundColor: colors.background.soft,
  },
  pressed: {
    opacity: 0.75,
  },
});
