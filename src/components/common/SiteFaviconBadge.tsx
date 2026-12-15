/**
 * 通用来源网站图标与品牌识别组件（SiteFaviconBadge）
 *
 * 多级渐进图标策略（零第三方隐私泄漏、零加载白闪）：
 * 1. 优先加载搜索引擎显式返回的 HTTPS/HTTP `siteIconUrl`；
 * 2. 若无显式图标或加载失败，自动尝试目标公开站点自身的 `https://<hostname>/favicon.ico`
 *    （严格排除 localhost、内网 IP 与非公开域名，且绝不经由第三方 Favicon 代理服务泄漏访问域名）；
 * 3. 在真实图标加载完成前或站点无 Favicon 时，底层常驻渲染高辨识度品牌微标 / 语义矢量图标，彻底消除空白闪烁。
 */
import React, { memo, useEffect, useMemo, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import type { AgentCitation, AgentCitationSourceType } from '../../agent-core/kernel/types';
import { colors, radius } from '../../design/tokens';

export interface SiteBrandPreset {
  name: string;
  initial: string;
  bgColor: string;
  textColor: string;
}

export interface ResolvedSourceSiteIdentity {
  domain: string;
  siteName: string;
  initial: string;
  bgColor: string;
  textColor: string;
  iconCandidates: string[];
  sourceType: AgentCitationSourceType;
  isWeb: boolean;
}

// 主流中英文内容、技术、学术与媒体站点品牌视觉预设表（精确品牌识别色）
const SITE_BRAND_PRESETS: Record<string, SiteBrandPreset> = {
  'mp.weixin.qq.com': { name: '微信公众号', initial: '微', bgColor: '#07C160', textColor: '#FFFFFF' },
  'weixin.qq.com': { name: '微信', initial: '微', bgColor: '#07C160', textColor: '#FFFFFF' },
  'zhuanlan.zhihu.com': { name: '知乎专栏', initial: '知', bgColor: '#0066FF', textColor: '#FFFFFF' },
  'zhihu.com': { name: '知乎', initial: '知', bgColor: '#0066FF', textColor: '#FFFFFF' },
  'baike.baidu.com': { name: '百度百科', initial: '科', bgColor: '#2932E1', textColor: '#FFFFFF' },
  'baidu.com': { name: '百度', initial: '百', bgColor: '#2932E1', textColor: '#FFFFFF' },
  'bilibili.com': { name: '哔哩哔哩', initial: 'B', bgColor: '#00A1D6', textColor: '#FFFFFF' },
  'xiaohongshu.com': { name: '小红书', initial: '红', bgColor: '#FF2442', textColor: '#FFFFFF' },
  'douban.com': { name: '豆瓣', initial: '豆', bgColor: '#007722', textColor: '#FFFFFF' },
  'sspai.com': { name: '少数派', initial: '派', bgColor: '#D71A1B', textColor: '#FFFFFF' },
  '36kr.com': { name: '36氪', initial: '氪', bgColor: '#1677FF', textColor: '#FFFFFF' },
  'ithome.com': { name: 'IT之家', initial: 'IT', bgColor: '#D22222', textColor: '#FFFFFF' },
  'huxiu.com': { name: '虎嗅', initial: '虎', bgColor: '#1F2937', textColor: '#FFFFFF' },
  'juejin.cn': { name: '稀土掘金', initial: '掘', bgColor: '#1E80FF', textColor: '#FFFFFF' },
  'csdn.net': { name: 'CSDN', initial: 'C', bgColor: '#FC5531', textColor: '#FFFFFF' },
  'v2ex.com': { name: 'V2EX', initial: 'V2', bgColor: '#1F2328', textColor: '#FFFFFF' },
  'gitee.com': { name: 'Gitee', initial: 'G', bgColor: '#C71D23', textColor: '#FFFFFF' },
  'weibo.com': { name: '微博', initial: '微', bgColor: '#E6162D', textColor: '#FFFFFF' },
  'thepaper.cn': { name: '澎湃新闻', initial: '澎', bgColor: '#1E293B', textColor: '#FFFFFF' },
  'caixin.com': { name: '财新网', initial: '财', bgColor: '#1D4ED8', textColor: '#FFFFFF' },
  'cctv.com': { name: '央视网', initial: '央', bgColor: '#C8102E', textColor: '#FFFFFF' },
  'xinhuanet.com': { name: '新华网', initial: '新', bgColor: '#C8102E', textColor: '#FFFFFF' },
  'people.com.cn': { name: '人民网', initial: '人', bgColor: '#D92323', textColor: '#FFFFFF' },
  'weather.com.cn': { name: '中国天气网', initial: '气', bgColor: '#1D72C8', textColor: '#FFFFFF' },
  'tianqi.com': { name: '天气网', initial: '天', bgColor: '#16A34A', textColor: '#FFFFFF' },
  'moji.com': { name: '墨迹天气', initial: '墨', bgColor: '#1F2937', textColor: '#FFFFFF' },
  'eastday.com': { name: '东方网', initial: '东', bgColor: '#E63946', textColor: '#FFFFFF' },
  'sina.com.cn': { name: '新浪网', initial: '浪', bgColor: '#E6162D', textColor: '#FFFFFF' },
  '163.com': { name: '网易', initial: '易', bgColor: '#E60000', textColor: '#FFFFFF' },
  'qq.com': { name: '腾讯网', initial: '腾', bgColor: '#0052D9', textColor: '#FFFFFF' },
  'sohu.com': { name: '搜狐', initial: '搜', bgColor: '#D97706', textColor: '#FFFFFF' },
  'toutiao.com': { name: '今日头条', initial: '头', bgColor: '#F85959', textColor: '#FFFFFF' },
  'zh.wikipedia.org': { name: '维基百科', initial: 'W', bgColor: '#334155', textColor: '#FFFFFF' },
  'wikipedia.org': { name: 'Wikipedia', initial: 'W', bgColor: '#334155', textColor: '#FFFFFF' },
  'github.com': { name: 'GitHub', initial: 'GH', bgColor: '#24292F', textColor: '#FFFFFF' },
  'stackoverflow.com': { name: 'Stack Overflow', initial: 'SO', bgColor: '#F48024', textColor: '#FFFFFF' },
  'developer.mozilla.org': { name: 'MDN', initial: 'M', bgColor: '#111827', textColor: '#FFFFFF' },
  'arxiv.org': { name: 'arXiv', initial: 'arX', bgColor: '#B31B1B', textColor: '#FFFFFF' },
  'nature.com': { name: 'Nature', initial: 'N', bgColor: '#111827', textColor: '#FFFFFF' },
  'medium.com': { name: 'Medium', initial: 'M', bgColor: '#18181B', textColor: '#FFFFFF' },
  'reddit.com': { name: 'Reddit', initial: 'R', bgColor: '#FF4500', textColor: '#FFFFFF' },
  'npmjs.com': { name: 'npm', initial: 'N', bgColor: '#CB3837', textColor: '#FFFFFF' },
  'react.dev': { name: 'React', initial: 'Re', bgColor: '#087EA4', textColor: '#FFFFFF' },
  'expo.dev': { name: 'Expo', initial: 'Ex', bgColor: '#111827', textColor: '#FFFFFF' },
  'openai.com': { name: 'OpenAI', initial: 'OA', bgColor: '#10A37F', textColor: '#FFFFFF' },
  'anthropic.com': { name: 'Anthropic', initial: 'A', bgColor: '#B45309', textColor: '#FFFFFF' },
  'google.com': { name: 'Google', initial: 'G', bgColor: '#2563EB', textColor: '#FFFFFF' },
  'bing.com': { name: 'Bing', initial: 'B', bgColor: '#0D9488', textColor: '#FFFFFF' },
};

// 柔和低饱和莫兰迪备选色盘（未知域名确定性哈希）
const MONOGRAM_PALETTE: ReadonlyArray<{ bgColor: string; textColor: string }> = [
  { bgColor: '#E8F1FB', textColor: '#1E5A9C' },
  { bgColor: '#F6EFE4', textColor: '#8A5A1E' },
  { bgColor: '#E7F4EE', textColor: '#1D6B4B' },
  { bgColor: '#F1ECF9', textColor: '#5B3E96' },
  { bgColor: '#F9ECEC', textColor: '#9B3838' },
  { bgColor: '#EAEFF5', textColor: '#334E68' },
];

const LOCAL_SOURCE_META: Record<
  Exclude<AgentCitationSourceType, 'web'>,
  { name: string; icon: keyof typeof Ionicons.glyphMap; bgColor: string; iconColor: string }
> = {
  knowledge: { name: '知识库', icon: 'library-outline', bgColor: '#EDF4FC', iconColor: '#2563EB' },
  document: { name: '本地文档', icon: 'document-text-outline', bgColor: '#F4F1EA', iconColor: '#8B6534' },
  memory: { name: '专属记忆', icon: 'sparkles-outline', bgColor: '#F5EFE6', iconColor: '#9A6B2F' },
  chat: { name: '历史对话', icon: 'chatbubble-ellipses-outline', bgColor: '#ECF5F0', iconColor: '#2B6E4F' },
  mcp: { name: '扩展工具', icon: 'extension-puzzle-outline', bgColor: '#F1EFF8', iconColor: '#5B4397' },
};

const IPV4_PATTERN = /^\d{1,3}(?:\.\d{1,3}){3}$/;

export function isPrivateOrInternalHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase();
  if (!host || !host.includes('.')) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.lan') ||
    host.includes(':')
  ) {
    return true;
  }
  if (IPV4_PATTERN.test(host)) {
    return true;
  }
  return false;
}

export function extractPublicHostname(rawUrlOrDomain?: string | null): string {
  if (!rawUrlOrDomain || !rawUrlOrDomain.trim()) {
    return '';
  }
  const trimmed = rawUrlOrDomain.trim();
  try {
    const normalized = trimmed.includes('://') ? trimmed : `https://${trimmed}`;
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    const clean = parsed.hostname.toLowerCase();
    return clean;
  } catch {
    return '';
  }
}

export function stripWwwPrefix(hostname: string): string {
  return hostname.replace(/^www\./i, '');
}

const MULTI_PART_TLD_SUFFIXES = [
  '.com.cn',
  '.net.cn',
  '.org.cn',
  '.gov.cn',
  '.edu.cn',
  '.co.uk',
  '.co.jp',
  '.com.hk',
  '.com.tw',
];

export function extractApexDomain(hostname: string): string {
  const clean = stripWwwPrefix(hostname.trim().toLowerCase());
  const parts = clean.split('.').filter(Boolean);
  if (parts.length <= 2) {
    return clean;
  }
  const matchedMultiTld = MULTI_PART_TLD_SUFFIXES.find((suffix) => clean.endsWith(suffix));
  if (matchedMultiTld) {
    const tldCount = matchedMultiTld.split('.').filter(Boolean).length;
    return parts.slice(-(tldCount + 1)).join('.');
  }
  return parts.slice(-2).join('.');
}

export function buildSafeFaviconCandidates(params: {
  url?: string;
  domain?: string;
  siteIconUrl?: string;
  sourceType?: AgentCitationSourceType;
}): string[] {
  if (params.sourceType && params.sourceType !== 'web') {
    return [];
  }

  const candidates: string[] = [];
  const pushUnique = (uri?: string) => {
    if (!uri) return;
    const trimmed = uri.trim();
    if (!/^https?:\/\//i.test(trimmed)) return;
    const iconHost = extractPublicHostname(trimmed);
    if (!iconHost || isPrivateOrInternalHostname(iconHost)) return;
    if (!candidates.includes(trimmed)) {
      candidates.push(trimmed);
    }
  };

  pushUnique(params.siteIconUrl);

  const pageHost = extractPublicHostname(params.url) || extractPublicHostname(params.domain);
  if (pageHost && !isPrivateOrInternalHostname(pageHost)) {
    pushUnique(`https://${pageHost}/favicon.ico`);
    const apex = extractApexDomain(pageHost);
    if (apex && apex !== pageHost) {
      pushUnique(`https://www.${apex}/favicon.ico`);
      pushUnique(`https://${apex}/favicon.ico`);
    }
  }

  return candidates;
}

function matchBrandPreset(cleanDomain: string): SiteBrandPreset | null {
  if (!cleanDomain) return null;
  if (SITE_BRAND_PRESETS[cleanDomain]) {
    return SITE_BRAND_PRESETS[cleanDomain];
  }
  for (const [key, preset] of Object.entries(SITE_BRAND_PRESETS)) {
    if (cleanDomain === key || cleanDomain.endsWith(`.${key}`)) {
      return preset;
    }
  }
  return null;
}

function deriveMonogramInitial(siteName: string | undefined, cleanDomain: string): string {
  const trimmedSite = siteName?.trim();
  if (trimmedSite) {
    const firstChar = Array.from(trimmedSite)[0] ?? '';
    if (/[\u4e00-\u9fa5]/.test(firstChar)) {
      return firstChar;
    }
    const alnum = trimmedSite.replace(/[^a-zA-Z0-9]/g, '');
    if (alnum) {
      return alnum.slice(0, 2).toUpperCase();
    }
  }
  const coreSegment = cleanDomain.split('.')[0] ?? '';
  const cleanAlnum = coreSegment.replace(/[^a-zA-Z0-9]/g, '');
  if (cleanAlnum) {
    return cleanAlnum.slice(0, 1).toUpperCase();
  }
  return 'W';
}

export function resolveSourceSiteIdentity(
  input: Pick<AgentCitation, 'url' | 'domain' | 'siteName' | 'siteIconUrl' | 'sourceType'> | {
    url?: string;
    domain?: string;
    siteName?: string;
    siteIconUrl?: string;
    sourceType?: AgentCitationSourceType;
  },
): ResolvedSourceSiteIdentity {
  const sourceType: AgentCitationSourceType = input.sourceType ?? 'web';
  const rawHost = extractPublicHostname(input.url) || extractPublicHostname(input.domain);
  const cleanDomain = stripWwwPrefix(rawHost);
  const isWeb = sourceType === 'web' || Boolean(cleanDomain);

  if (!isWeb) {
    const localMeta = LOCAL_SOURCE_META[sourceType];
    return {
      domain: '',
      siteName: input.siteName?.trim() || localMeta.name,
      initial: localMeta.name.slice(0, 1),
      bgColor: localMeta.bgColor,
      textColor: localMeta.iconColor,
      iconCandidates: [],
      sourceType,
      isWeb: false,
    };
  }

  const preset = matchBrandPreset(cleanDomain);
  const iconCandidates = buildSafeFaviconCandidates({
    url: input.url,
    domain: input.domain,
    siteIconUrl: input.siteIconUrl,
    sourceType: 'web',
  });

  if (preset) {
    return {
      domain: cleanDomain,
      siteName: input.siteName?.trim() || preset.name,
      initial: preset.initial,
      bgColor: preset.bgColor,
      textColor: preset.textColor,
      iconCandidates,
      sourceType: 'web',
      isWeb: true,
    };
  }

  const hashSeed = cleanDomain || input.siteName?.trim() || 'web';
  let hash = 0;
  for (let i = 0; i < hashSeed.length; i += 1) {
    hash = (hash * 31 + hashSeed.charCodeAt(i)) & 0xffffffff;
  }
  const palette = MONOGRAM_PALETTE[Math.abs(hash) % MONOGRAM_PALETTE.length];

  return {
    domain: cleanDomain,
    siteName: input.siteName?.trim() || cleanDomain || '网页资料',
    initial: deriveMonogramInitial(input.siteName, cleanDomain),
    bgColor: palette.bgColor,
    textColor: palette.textColor,
    iconCandidates,
    sourceType: 'web',
    isWeb: true,
  };
}

export function formatCitationPublishedDate(rawDate?: string): string | null {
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

export interface SiteFaviconBadgeProps {
  citation?: Pick<AgentCitation, 'url' | 'domain' | 'siteName' | 'siteIconUrl' | 'sourceType'>;
  url?: string;
  domain?: string;
  siteName?: string;
  siteIconUrl?: string;
  sourceType?: AgentCitationSourceType;
  size?: number;
  ringColor?: string;
  ringWidth?: number;
}

export const SiteFaviconBadge = memo(function SiteFaviconBadge({
  citation,
  url,
  domain,
  siteName,
  siteIconUrl,
  sourceType,
  size = 18,
  ringColor = colors.background.surface,
  ringWidth = StyleSheet.hairlineWidth,
}: SiteFaviconBadgeProps) {
  const identity = useMemo(
    () =>
      resolveSourceSiteIdentity({
        url: citation?.url ?? url,
        domain: citation?.domain ?? domain,
        siteName: citation?.siteName ?? siteName,
        siteIconUrl: citation?.siteIconUrl ?? siteIconUrl,
        sourceType: citation?.sourceType ?? sourceType,
      }),
    [
      citation?.domain,
      citation?.siteIconUrl,
      citation?.siteName,
      citation?.sourceType,
      citation?.url,
      domain,
      siteIconUrl,
      siteName,
      sourceType,
      url,
    ],
  );

  const candidateSignature = identity.iconCandidates.join('|');
  const [candidateIndex, setCandidateIndex] = useState(0);
  const [imageLoaded, setImageLoaded] = useState(false);

  useEffect(() => {
    setCandidateIndex(0);
    setImageLoaded(false);
  }, [candidateSignature]);

  const activeIconUri =
    candidateIndex < identity.iconCandidates.length
      ? identity.iconCandidates[candidateIndex]
      : null;

  const innerImageSize = Math.max(10, Math.round(size * 0.78));
  const fontSize = Math.max(8, Math.round(size * (identity.initial.length > 1 ? 0.44 : 0.52)));
  const localMeta =
    !identity.isWeb && identity.sourceType !== 'web'
      ? LOCAL_SOURCE_META[identity.sourceType]
      : null;

  return (
    <View
      style={[
        styles.outerCircle,
        {
          width: size,
          height: size,
          borderRadius: radius.pill,
          borderWidth: ringWidth,
          borderColor: ringColor,
          backgroundColor: imageLoaded ? colors.background.surface : identity.bgColor,
        },
      ]}
    >
      {!imageLoaded ? (
        localMeta ? (
          <Ionicons
            color={localMeta.iconColor}
            name={localMeta.icon}
            size={Math.max(10, Math.round(size * 0.58))}
          />
        ) : (
          <Text
            allowFontScaling={false}
            numberOfLines={1}
            style={[
              styles.monogramText,
              {
                color: identity.textColor,
                fontSize,
                lineHeight: Math.round(fontSize * 1.18),
              },
            ]}
          >
            {identity.initial}
          </Text>
        )
      ) : null}

      {activeIconUri ? (
        <Image
          onError={() => {
            setImageLoaded(false);
            setCandidateIndex((prev) => prev + 1);
          }}
          onLoad={() => setImageLoaded(true)}
          resizeMode="contain"
          source={{ uri: activeIconUri }}
          style={[
            styles.faviconImage,
            {
              width: innerImageSize,
              height: innerImageSize,
              opacity: imageLoaded ? 1 : 0, // 加载完成前保持透明，底层品牌微标无闪烁托底
            },
          ]}
        />
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  outerCircle: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  monogramText: {
    fontWeight: '700',
    letterSpacing: -0.2,
    textAlign: 'center',
  },
  faviconImage: {
    position: 'absolute',
    borderRadius: 3, // 保护方形网站 Favicon 四角不贴圆边裁破
  },
});
