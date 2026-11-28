/**
 * 搜索结果底部抽屉（AgentSearchResultsSheet）
 *
 * 对标 DeepSeek 移动端“搜索结果”弹窗：
 * 1. 居中标题“搜索结果” + 右侧关闭按钮；
 * 2. 逐条展示圆形站点图标、中文站点名/域名、YYYY/MM/DD 日期、两行加粗标题与两行精简摘要；
 * 3. 点击条目安全跳转对应外链，绝不向普通用户暴露底层工具名、JSON 参数或系统提示指令；
 * 4. 搜索失败或无结果时展示简洁清晰的空状态与重搜建议。
 */
import React, { memo, useMemo, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { AgentCitation, AgentStep } from '../../agent-core/kernel/types';
import { colors, radius, rhythm, spacing, typography } from '../../design/tokens';
import { UnifiedBottomSheet } from '../unified/UnifiedBottomSheet';

export interface AgentSearchResultsSheetProps {
  visible: boolean;
  step: AgentStep | null;
  fallbackCitations?: AgentCitation[];
  onClose: () => void;
  onOpenCitation?: (citation: AgentCitation) => void;
}

const KNOWN_SITE_NAMES: Record<string, { name: string; initial: string; bgColor: string; textColor: string }> = {
  'weather.com.cn': { name: '中央气象台', initial: '气', bgColor: '#1D72C8', textColor: '#FFFFFF' },
  'tianqi.com': { name: '天气网', initial: '天', bgColor: '#16A34A', textColor: '#FFFFFF' },
  'moji.com': { name: '墨迹天气', initial: '墨', bgColor: '#1F2937', textColor: '#FFFFFF' },
  'eastday.com': { name: '东方网', initial: '东', bgColor: '#E63946', textColor: '#FFFFFF' },
  'sina.com.cn': { name: '新浪网', initial: '浪', bgColor: '#E6162D', textColor: '#FFFFFF' },
  'thepaper.cn': { name: '澎湃新闻', initial: '澎', bgColor: '#1E293B', textColor: '#FFFFFF' },
  'cctv.com': { name: '央视网', initial: '央', bgColor: '#C8102E', textColor: '#FFFFFF' },
  'xinhuanet.com': { name: '新华网', initial: '新', bgColor: '#C8102E', textColor: '#FFFFFF' },
  'people.com.cn': { name: '人民网', initial: '人', bgColor: '#D92323', textColor: '#FFFFFF' },
  'zhihu.com': { name: '知乎', initial: '知', bgColor: '#0066FF', textColor: '#FFFFFF' },
  'baidu.com': { name: '百度', initial: '百', bgColor: '#2932E1', textColor: '#FFFFFF' },
  'baike.baidu.com': { name: '百度百科', initial: '科', bgColor: '#2932E1', textColor: '#FFFFFF' },
  'bilibili.com': { name: '哔哩哔哩', initial: 'B', bgColor: '#00A1D6', textColor: '#FFFFFF' },
  'wikipedia.org': { name: '维基百科', initial: 'W', bgColor: '#636466', textColor: '#FFFFFF' },
  'zh.wikipedia.org': { name: '维基百科', initial: 'W', bgColor: '#636466', textColor: '#FFFFFF' },
  'github.com': { name: 'GitHub', initial: 'GH', bgColor: '#24292E', textColor: '#FFFFFF' },
  'csdn.net': { name: 'CSDN', initial: 'C', bgColor: '#FC5531', textColor: '#FFFFFF' },
  'juejin.cn': { name: '稀土掘金', initial: '掘', bgColor: '#1E80FF', textColor: '#FFFFFF' },
  'qq.com': { name: '腾讯网', initial: '企', bgColor: '#12B7F5', textColor: '#FFFFFF' },
  '163.com': { name: '网易', initial: '易', bgColor: '#E60000', textColor: '#FFFFFF' },
  'sohu.com': { name: '搜狐', initial: '搜', bgColor: '#FFB800', textColor: '#FFFFFF' },
};

const FALLBACK_PALETTE = [
  { bgColor: '#E0F2FE', textColor: '#0369A1' },
  { bgColor: '#FEF3C7', textColor: '#B45309' },
  { bgColor: '#DCFCE7', textColor: '#15803D' },
  { bgColor: '#F3E8FF', textColor: '#7E22CE' },
];

function extractCleanDomain(citation: AgentCitation): string {
  if (citation.domain && citation.domain.trim()) {
    return citation.domain.replace(/^www\./, '').toLowerCase();
  }
  if (citation.url) {
    try {
      return new URL(citation.url).hostname.replace(/^www\./, '').toLowerCase();
    } catch {
      return '';
    }
  }
  return '';
}

function resolveSiteMeta(citation: AgentCitation): {
  siteLabel: string;
  initial: string;
  bgColor: string;
  textColor: string;
} {
  const domain = extractCleanDomain(citation);
  for (const [key, preset] of Object.entries(KNOWN_SITE_NAMES)) {
    if (domain === key || domain.endsWith(`.${key}`)) {
      return {
        siteLabel: citation.siteName?.trim() || preset.name,
        initial: preset.initial,
        bgColor: preset.bgColor,
        textColor: preset.textColor,
      };
    }
  }
  const siteLabel = citation.siteName?.trim() || domain || '网页来源';
  let hash = 0;
  for (let i = 0; i < siteLabel.length; i += 1) {
    hash = (hash * 31 + siteLabel.charCodeAt(i)) & 0xffffffff;
  }
  const palette = FALLBACK_PALETTE[Math.abs(hash) % FALLBACK_PALETTE.length];
  const initial = citation.siteName?.trim()
    ? citation.siteName.trim().slice(0, 1)
    : domain.replace(/[^a-zA-Z0-9]/g, '').slice(0, 1).toUpperCase() || 'W';
  return {
    siteLabel,
    initial,
    bgColor: palette.bgColor,
    textColor: palette.textColor,
  };
}

function formatResultDate(rawDate?: string): string | null {
  if (!rawDate || !rawDate.trim()) return null;
  const trimmed = rawDate.trim();
  const ymd = trimmed.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (ymd) {
    return `${ymd[1]}/${ymd[2].padStart(2, '0')}/${ymd[3].padStart(2, '0')}`;
  }
  const ts = Date.parse(trimmed);
  if (!Number.isFinite(ts)) return null;
  const d = new Date(ts);
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
}

function AgentSearchResultsSheetComponent({
  visible,
  step,
  fallbackCitations,
  onClose,
  onOpenCitation,
}: AgentSearchResultsSheetProps) {
  const [failedIcons, setFailedIcons] = useState<Record<string, true>>({});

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

  const isFailed = step?.status === 'failed' || step?.status === 'aborted' || step?.status === 'denied';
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

  return (
    <UnifiedBottomSheet
      contentContainerStyle={styles.sheetContent}
      maxHeightRatio={0.78}
      onClose={onClose}
      title="搜索结果"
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
          {results.map((citation, idx) => {
            const meta = resolveSiteMeta(citation);
            const dateText = formatResultDate(citation.publishedAt);
            const canOpen = Boolean(citation.url && onOpenCitation);
            const showIcon = Boolean(citation.siteIconUrl) && !failedIcons[citation.id];

            return (
              <Pressable
                key={citation.id}
                accessibilityRole={canOpen ? 'button' : undefined}
                disabled={!canOpen}
                onPress={() => canOpen && onOpenCitation?.(citation)}
                style={({ pressed }) => [
                  styles.itemRow,
                  idx < results.length - 1 && styles.itemDivider,
                  pressed && canOpen && styles.itemPressed,
                ]}
              >
                <View style={styles.sourceMetaRow}>
                  <View
                    style={[
                      styles.siteIconCircle,
                      { backgroundColor: showIcon ? colors.background.surface : meta.bgColor },
                    ]}
                  >
                    {showIcon ? (
                      <Image
                        onError={() => setFailedIcons((prev) => ({ ...prev, [citation.id]: true }))}
                        source={{ uri: citation.siteIconUrl }}
                        style={styles.siteIconImage}
                      />
                    ) : (
                      <Text style={[styles.siteInitial, { color: meta.textColor }]}>
                        {meta.initial}
                      </Text>
                    )}
                  </View>
                  <Text numberOfLines={1} style={styles.siteNameText}>
                    {meta.siteLabel}
                  </Text>
                  {dateText ? <Text style={styles.dateText}>{dateText}</Text> : null}
                </View>

                <Text numberOfLines={2} style={styles.resultTitle}>
                  {citation.title}
                </Text>

                {citation.snippet ? (
                  <Text numberOfLines={2} style={styles.resultSnippet}>
                    {citation.snippet}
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

export const AgentSearchResultsSheet = memo(AgentSearchResultsSheetComponent);

const styles = StyleSheet.create({
  sheetContent: {
    paddingTop: spacing[2],
    paddingBottom: spacing[6],
  },
  list: {
    gap: 0,
  },
  itemRow: {
    paddingVertical: spacing[3],
    gap: rhythm.microGap,
  },
  itemDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border.divider,
  },
  itemPressed: {
    opacity: 0.72,
  },
  sourceMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  siteIconCircle: {
    width: 20,
    height: 20,
    borderRadius: radius.pill,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border.default,
  },
  siteIconImage: {
    width: 18,
    height: 18,
    borderRadius: radius.pill,
  },
  siteInitial: {
    fontSize: 10,
    fontWeight: '700',
    lineHeight: 12,
  },
  siteNameText: {
    ...typography.textStyles.caption,
    fontWeight: typography.weight.medium,
    color: colors.text.secondary,
    flexShrink: 1,
  },
  dateText: {
    ...typography.textStyles.caption,
    color: colors.text.tertiary,
  },
  resultTitle: {
    ...typography.textStyles.cardTitle,
    fontSize: 15,
    lineHeight: 22,
    fontWeight: typography.weight.semibold,
    color: colors.text.heading,
  },
  resultSnippet: {
    ...typography.textStyles.caption,
    fontSize: 13,
    lineHeight: 19,
    color: colors.text.secondary,
  },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing[8],
    paddingHorizontal: spacing[4],
    gap: rhythm.microGap,
  },
  emptyIconCircle: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    backgroundColor: colors.background.soft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing[1],
  },
  emptyTitle: {
    ...typography.textStyles.cardTitle,
    color: colors.text.heading,
    textAlign: 'center',
  },
  emptyDesc: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    textAlign: 'center',
    lineHeight: 19,
  },
});
