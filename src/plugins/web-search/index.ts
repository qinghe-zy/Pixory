/**
 * 统一联网搜索插件（web-search）
 *
 * 严格遵循 §19.2 与 §24.5 架构规范：
 * 1. Level 2 多引擎路由与密钥隔离：DeepSeek 官方 Web API (/v1/tools/search，可中止 5 QPS
 *    滑动窗口限流) / Kimi / GLM / Tavily / Bocha / Exa / SearXNG，全部密钥仅通过 ctx.secrets 读取；
 * 2. Level 3 零配置兜底：DuckDuckGo HTML / Bing HTML，使用纯 JS htmlparser2 + domutils 提取；
 * 3. 绝不绕过 CAPTCHA；全失败时显式返回 SEARCH_UNAVAILABLE，绝不伪造或脑补搜索结果；
 * 4. 所有外部网络请求统一走 ctx.net.fetch，返回文本用 wrapUntrustedContent 包裹并标定 taint=1 溯源。
 */
import { z } from 'zod';
import { parseDocument } from 'htmlparser2';
import { findAll, findOne, getAttributeValue, textContent } from 'domutils';
import { isRecord } from '../../agent-core/kernel/typeGuards';
import {
  PLUGIN_API_VERSION,
  type AgentCitation,
  type AgentNetClient,
  type AgentSecretStoreFacade,
  type AgentToolOutput,
  type PixoryPluginModule,
  type PluginContext,
} from '../../agent-core/kernel/types';
import {
  deriveEnvelopeNonce,
  wrapUntrustedContent,
} from '../../agent-core/kernel/securityGuards';

const settingsSchema = z.object({
  provider: z
    .enum(['auto', 'deepseek', 'tavily', 'bocha', 'exa', 'searxng', 'kimi', 'glm', 'duckduckgo', 'bing'])
    .default('auto'),
  deepseekSearchBaseUrl: z.string().default('https://api.deepseek.com'),
  searxngBaseUrl: z.string().default(''),
  allowZeroConfigFallback: z.boolean().default(true),
  maxResults: z.number().int().min(1).max(10).default(5),
});

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const TIMEOUT_AI_SEARCH_API_MS = 8_000;
const TIMEOUT_BING_SCRAPE_MS = 4_500;
const TIMEOUT_DDG_SCRAPE_MS = 2_500;
const TIMEOUT_WIKI_API_MS = 3_500;

export interface WebSearchResultItem {
  title: string;
  url: string;
  snippet: string;
  publishedAt?: string;
  siteName?: string;
  siteIconUrl?: string;
  score?: number;
}

/**
 * 可中止滑动窗口限流器（默认 5 QPS for DeepSeek /v1/tools/search）
 */
export class SlidingWindowRateLimiter {
  private readonly timestamps: number[] = [];
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly nowFn: () => number;

  constructor(maxRequests = 5, windowMs = 1000, nowFn: () => number = () => Date.now()) {
    this.maxRequests = Math.max(1, maxRequests);
    this.windowMs = Math.max(10, windowMs);
    this.nowFn = nowFn;
  }

  public async acquire(signal?: AbortSignal): Promise<void> {
    while (true) {
      if (signal?.aborted) {
        throw new Error('限流等待已被中止');
      }
      const now = this.nowFn();
      while (this.timestamps.length > 0 && now - this.timestamps[0] >= this.windowMs) {
        this.timestamps.shift();
      }
      if (this.timestamps.length < this.maxRequests) {
        this.timestamps.push(now);
        return;
      }
      const waitMs = Math.max(5, this.windowMs - (now - this.timestamps[0]) + 1);
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          clearTimeout(timer);
          reject(new Error('限流等待已被中止'));
        };
        const timer = setTimeout(() => {
          if (signal) signal.removeEventListener('abort', onAbort);
          resolve();
        }, waitMs);
        if (signal) {
          signal.addEventListener('abort', onAbort, { once: true });
        }
      });
    }
  }
}

function containsCaptchaMarker(html: string): boolean {
  const lower = html.toLowerCase();
  return (
    lower.includes('g-recaptcha') ||
    lower.includes('hcaptcha') ||
    lower.includes('cf-turnstile') ||
    lower.includes('unusual traffic') ||
    html.includes('请完成安全验证') ||
    html.includes('人机验证')
  );
}

type HtmlElementNode = Parameters<typeof getAttributeValue>[0];

function hasClass(el: HtmlElementNode, token: string): boolean {
  const raw = getAttributeValue(el, 'class') ?? '';
  return raw.split(/\s+/).includes(token);
}

export function decodeBase64UrlToUtf8(input: string): string {
  const b64 = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64.padEnd(b64.length + ((4 - (b64.length % 4)) % 4), '=');
  const binary = typeof globalThis.atob === 'function'
    ? globalThis.atob(padded)
    : Buffer.from(padded, 'base64').toString('binary');
  const percentEncoded = Array.from(binary, (ch) =>
    '%' + ch.charCodeAt(0).toString(16).padStart(2, '0')
  ).join('');
  return decodeURIComponent(percentEncoded);
}

export function unwrapBingTargetUrl(rawUrl: string): string {
  if (!rawUrl) return '';
  const cleanUrl = rawUrl.replace(/&amp;/g, '&').trim();
  if (!/(?:^|\/)ck\/a(?:\?|$)/i.test(cleanUrl)) return cleanUrl;
  const match = cleanUrl.match(/[?&]u=([^&#]+)/);
  if (!match?.[1]) return cleanUrl;
  try {
    const rawU = decodeURIComponent(match[1]);
    if (!rawU.startsWith('a1')) return cleanUrl;
    const decoded = decodeBase64UrlToUtf8(rawU.slice(2));
    return /^https?:\/\//i.test(decoded) ? decoded : cleanUrl;
  } catch {
    return cleanUrl;
  }
}

function unwrapDuckDuckGoHref(rawHref: string): string {
  const trimmed = rawHref.trim();
  if (!trimmed) return '';
  try {
    const normalized = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
    const parsed = new URL(normalized, 'https://html.duckduckgo.com');
    const uddg = parsed.searchParams.get('uddg');
    if (uddg && uddg.startsWith('http')) {
      return uddg;
    }
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch (err) {
    void err;
  }
  return '';
}

export function parseDuckDuckGoHtml(
  html: string,
  maxResults = 5,
): { results: WebSearchResultItem[]; blockedByCaptcha: boolean } {
  if (!html) return { results: [], blockedByCaptcha: false };
  if (containsCaptchaMarker(html)) {
    return { results: [], blockedByCaptcha: true };
  }
  const doc = parseDocument(html);
  const items: WebSearchResultItem[] = [];
  const anchors = findAll((el) => el.name === 'a' && hasClass(el, 'result__a'), doc.children);

  for (const anchor of anchors) {
    if (items.length >= maxResults) break;
    const url = unwrapDuckDuckGoHref(getAttributeValue(anchor, 'href') ?? '');
    const title = textContent(anchor).replace(/\s+/g, ' ').trim();
    if (!url || !title) continue;

    let snippet = '';
    const parent = anchor.parent?.parent ?? anchor.parent;
    if (parent && 'children' in parent && Array.isArray(parent.children)) {
      const snipNode = findOne((el) => hasClass(el, 'result__snippet'), parent.children);
      if (snipNode) {
        snippet = textContent(snipNode).replace(/\s+/g, ' ').trim();
      }
    }
    items.push({ title, url, snippet });
  }
  return { results: items, blockedByCaptcha: false };
}

export function parseBingHtml(
  html: string,
  maxResults = 5,
): { results: WebSearchResultItem[]; blockedByCaptcha: boolean } {
  if (!html) return { results: [], blockedByCaptcha: false };
  if (containsCaptchaMarker(html)) {
    return { results: [], blockedByCaptcha: true };
  }
  const doc = parseDocument(html);
  const items: WebSearchResultItem[] = [];
  const blocks = findAll(
    (el) =>
      el.name === 'li' &&
      hasClass(el, 'b_algo') &&
      !hasClass(el, 'b_ad') &&
      !hasClass(el, 'b_adSlug'),
    doc.children,
  );

  for (const blk of blocks) {
    if (items.length >= maxResults) break;
    // 优先从 h2 内部提取干净主标题与链接，避免误取面包屑导航文本
    const h2Node = findOne((el) => el.name === 'h2', blk.children);
    const h2Anchors = h2Node
      ? findAll((el) => el.name === 'a' && Boolean(getAttributeValue(el, 'href')), [h2Node])
      : [];
    const anchor = h2Anchors[0] || findOne((el) => el.name === 'a' && Boolean(getAttributeValue(el, 'href')), blk.children);
    if (!anchor) continue;

    const rawHref = (getAttributeValue(anchor, 'href') ?? '').trim();
    if (!rawHref.startsWith('http://') && !rawHref.startsWith('https://') && !rawHref.startsWith('/ck/a')) {
      continue;
    }
    const cleanUrl = unwrapBingTargetUrl(rawHref);
    if (!cleanUrl.startsWith('http://') && !cleanUrl.startsWith('https://')) continue;

    const rawTitle = textContent(anchor).replace(/\s+/g, ' ').trim();
    const title = rawTitle.replace(/^(?:https?:\/\/[^\s]+|[\w.-]+\.[a-z]{2,}(?:\/[^\s]*)?)\s*[›>]\s*/i, '').trim() || rawTitle;

    const captionNode = findOne(
      (el) => el.name === 'p' || hasClass(el, 'b_caption') || hasClass(el, 'b_algoSlug') || hasClass(el, 'b_snippet'),
      blk.children,
    );
    let snippet = captionNode ? textContent(captionNode).replace(/\s+/g, ' ').trim() : '';
    // 清洗正文开头的「2026年X月X日 · 」前缀噪音
    snippet = snippet.replace(/^\d{4}年\d{1,2}月\d{1,2}日\s*·\s*/, '').trim();

    if (title) {
      items.push({ title, url: cleanUrl, snippet });
    }
  }

  if (items.length === 0) {
    // 白名单排他法：检查是否有 Bing 官方「没有找到相关结果」标记容器（b_no）
    const hasOfficialNoResult = Boolean(
      findOne((el) => hasClass(el, 'b_no'), doc.children),
    );
    if (!hasOfficialNoResult) {
      // 既无 b_algo 搜索结果，又无官方 b_no 空结果，判定为反爬风控/空骨架页
      return { results: [], blockedByCaptcha: true };
    }
  }

  return { results: items, blockedByCaptcha: false };
}

export function parseBingRssXml(
  xml: string,
  maxResults = 8,
): { results: WebSearchResultItem[]; blockedByCaptcha: boolean } {
  if (!xml) return { results: [], blockedByCaptcha: false };
  if (containsCaptchaMarker(xml)) {
    return { results: [], blockedByCaptcha: true };
  }
  const doc = parseDocument(xml, { xmlMode: true });
  const itemNodes = findAll((el) => el.name === 'item', doc.children);
  const items: WebSearchResultItem[] = [];
  for (const node of itemNodes) {
    if (items.length >= maxResults) break;
    const titleNode = findOne((el) => el.name === 'title', node.children);
    const linkNode = findOne((el) => el.name === 'link', node.children);
    const descNode = findOne((el) => el.name === 'description', node.children);
    const pubNode = findOne((el) => el.name === 'pubDate', node.children);
    const rawUrl = linkNode ? unwrapBingTargetUrl(textContent(linkNode).trim()) : '';
    const title = titleNode ? textContent(titleNode).replace(/\s+/g, ' ').trim() : '';
    const snippet = descNode ? textContent(descNode).replace(/\s+/g, ' ').trim() : '';
    const publishedAt = pubNode ? textContent(pubNode).trim() : undefined;
    if (/^https?:\/\//i.test(rawUrl) && title) {
      items.push({
        title,
        url: rawUrl,
        snippet: snippet.slice(0, 600),
        ...(publishedAt ? { publishedAt } : {}),
      });
    }
  }
  return { results: items, blockedByCaptcha: false };
}

function normalizeGenericSearchRows(rawList: unknown[], maxResults: number): WebSearchResultItem[] {
  const deduped: WebSearchResultItem[] = [];
  const seenUrls = new Set<string>();
  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const title = typeof rec.title === 'string'
      ? rec.title
      : typeof rec.name === 'string'
        ? rec.name
        : '';
    const url = typeof rec.url === 'string'
      ? rec.url
      : typeof rec.link === 'string'
        ? rec.link
        : '';
    const cleanUrl = url.trim();
    if (!cleanUrl.startsWith('http') || !title.trim()) continue;
    const normUrlKey = cleanUrl.replace(/#.*$/, '');
    if (seenUrls.has(normUrlKey)) continue;
    seenUrls.add(normUrlKey);

    const snippet = typeof rec.snippet === 'string'
      ? rec.snippet
      : typeof rec.summary === 'string'
        ? rec.summary
        : typeof rec.content === 'string'
          ? rec.content
          : '';
    const publishedAt = typeof rec.date === 'string' && rec.date.trim()
      ? rec.date.trim()
      : typeof rec.published_date === 'string' && rec.published_date.trim()
        ? rec.published_date.trim()
        : typeof rec.publishedDate === 'string' && rec.publishedDate.trim()
          ? rec.publishedDate.trim()
          : undefined;
    const siteName = typeof rec.site_name === 'string' && rec.site_name.trim()
      ? rec.site_name.trim()
      : typeof rec.siteName === 'string' && rec.siteName.trim()
        ? rec.siteName.trim()
        : undefined;
    const rawIcon = typeof rec.site_icon === 'string'
      ? rec.site_icon.trim()
      : typeof rec.siteIconUrl === 'string'
        ? rec.siteIconUrl.trim()
        : '';
    const siteIconUrl = /^https?:\/\//i.test(rawIcon) ? rawIcon : undefined;
    const score = typeof rec.rerank_score === 'number' && Number.isFinite(rec.rerank_score)
      ? rec.rerank_score
      : typeof rec.score === 'number' && Number.isFinite(rec.score)
        ? rec.score
        : undefined;

    deduped.push({
      title: title.trim(),
      url: cleanUrl,
      snippet: snippet.trim().slice(0, 600),
      ...(publishedAt ? { publishedAt } : {}),
      ...(siteName ? { siteName } : {}),
      ...(siteIconUrl ? { siteIconUrl } : {}),
      ...(score !== undefined ? { score } : {}),
    });
  }
  const hasHighConfidence = deduped.some((item) => typeof item.score === 'number' && item.score >= 0.35);
  const filtered = hasHighConfidence
    ? deduped.filter((item) => item.score === undefined || item.score >= 0.15)
    : deduped;
  return (filtered.length > 0 ? filtered : deduped).slice(0, maxResults);
}

export interface WebSearchPluginDependencies {
  rateLimiter?: SlidingWindowRateLimiter;
}

export function createWebSearchPlugin(deps?: WebSearchPluginDependencies): PixoryPluginModule {
  const deepseekLimiter = deps?.rateLimiter ?? new SlidingWindowRateLimiter(5, 1000);

  return {
    id: 'web-search',
    apiVersion: PLUGIN_API_VERSION,
    name: '联网搜索路由器',
    version: '1.0.0',
    icon: 'globe',
    category: 'capability',
    spacePolicy: 'confirm_in_personal',
    settingsSchema,

    apply(ctx: PluginContext, rawConfig: Record<string, unknown>): void {
      const cfg = settingsSchema.parse(rawConfig ?? {});

      ctx.tools.register({
        id: 'web-search:web_search',
        name: 'web_search',
        description: '联网检索实时公开网页信息（支持 DeepSeek 官方搜索接口与多引擎自动容灾降级）。',
        inputSchema: z.object({
          query: z.string().min(1).max(300),
          maxResults: z.number().int().min(1).max(10).optional(),
        }),
        effects: { egress: 'fixed_host', write: 'none' },
        spacePolicy: 'confirm_in_personal',
        timeoutMs: 15_000,
        isConcurrencySafe: () => true,
        summarizeCall: (args) => `联网搜索：「${args.query.slice(0, 28)}」`,
        summarizeResult: (out) =>
          out.ok ? `已获取 ${out.citations?.length ?? 0} 条网页结果` : '联网搜索不可用',
        execute: async (args, execCtx): Promise<AgentToolOutput> => {
          const net: AgentNetClient | undefined = execCtx.net ?? ctx.getService('agent.net');
          const secrets: AgentSecretStoreFacade | undefined = execCtx.secrets ?? ctx.getService('agent.secrets');
          if (!net) {
            return {
              ok: false,
              llmContent: '联网搜索失败：系统网络出口网关未挂载。',
              error: { code: 'NET_UNAVAILABLE', message: 'AgentNetClient 未注入', retryable: false },
            };
          }

          const maxResults = Math.min(20, Math.max(1, args.maxResults ?? cfg.maxResults));
          const attemptLog: string[] = [];

          const tryProvider = async (
            name: string,
          ): Promise<{ provider: string; items: WebSearchResultItem[] } | null> => {
            try {
              if (name === 'deepseek') {
                const key = await secrets?.get(execCtx.space, 'web-search', 'deepseek_api_key');
                if (!key) return null;
                await deepseekLimiter.acquire(execCtx.signal);
                const base = cfg.deepseekSearchBaseUrl.replace(/\/+$/, '');
                const dsBody: Record<string, unknown> = {
                  query: args.query.slice(0, 128),
                  count: maxResults,
                  need_content: false,
                };
                if (execCtx.oriQuestion && execCtx.oriQuestion.trim()) {
                  dsBody.ori_question = execCtx.oriQuestion.trim().slice(0, 256);
                }
                const res = await net.fetch(`${base}/v1/tools/search`, {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${key}`,
                  },
                  body: JSON.stringify(dsBody),
                  signal: execCtx.signal,
                  timeoutMs: 12_000,
                });
                if (!res.ok) {
                  attemptLog.push(`deepseek: HTTP ${res.status}`);
                  return null;
                }
                const data = JSON.parse(res.bodyText) as Record<string, unknown>;
                const nestedData = isRecord(data.data) ? data.data : null;
                const rawArr = Array.isArray(data.results)
                  ? data.results
                  : nestedData && Array.isArray(nestedData.results)
                    ? nestedData.results
                    : [];
                const items = normalizeGenericSearchRows(rawArr, maxResults);
                if (items.length === 0) {
                  attemptLog.push('deepseek: empty results');
                  return null;
                }
                return { provider: 'deepseek', items };
              }

              if (name === 'tavily') {
                const key = await secrets?.get(execCtx.space, 'web-search', 'tavily_api_key');
                if (!key) return null;
                const res = await net.fetch('https://api.tavily.com/search', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    api_key: key,
                    query: args.query,
                    max_results: maxResults,
                    search_depth: 'basic',
                  }),
                  timeoutMs: TIMEOUT_AI_SEARCH_API_MS,
                  signal: execCtx.signal,
                });
                if (!res.ok) {
                  attemptLog.push(`tavily: HTTP ${res.status}`);
                  return null;
                }
                const data = JSON.parse(res.bodyText) as Record<string, unknown>;
                const items = normalizeGenericSearchRows(Array.isArray(data.results) ? data.results : [], maxResults);
                return items.length > 0 ? { provider: 'tavily', items } : null;
              }

              if (name === 'bocha') {
                const key = await secrets?.get(execCtx.space, 'web-search', 'bocha_api_key');
                if (!key) return null;
                const res = await net.fetch('https://api.bochaai.com/v1/web-search', {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${key}`,
                  },
                  body: JSON.stringify({ query: args.query, count: maxResults, summary: true }),
                  timeoutMs: TIMEOUT_AI_SEARCH_API_MS,
                  signal: execCtx.signal,
                });
                if (!res.ok) {
                  attemptLog.push(`bocha: HTTP ${res.status}`);
                  return null;
                }
                const data = JSON.parse(res.bodyText) as Record<string, unknown>;
                const nestedData = isRecord(data.data) ? data.data : null;
                const webPages = nestedData && isRecord(nestedData.webPages) ? nestedData.webPages : null;
                const arr = webPages && Array.isArray(webPages.value) ? webPages.value : [];
                const items = normalizeGenericSearchRows(arr, maxResults);
                return items.length > 0 ? { provider: 'bocha', items } : null;
              }

              if (name === 'exa') {
                const key = await secrets?.get(execCtx.space, 'web-search', 'exa_api_key');
                if (!key) return null;
                const res = await net.fetch('https://api.exa.ai/search', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', 'x-api-key': key },
                  body: JSON.stringify({ query: args.query, numResults: maxResults, contents: { text: { maxCharacters: 400 } } }),
                  timeoutMs: TIMEOUT_AI_SEARCH_API_MS,
                  signal: execCtx.signal,
                });
                if (!res.ok) {
                  attemptLog.push(`exa: HTTP ${res.status}`);
                  return null;
                }
                const data = JSON.parse(res.bodyText) as Record<string, unknown>;
                const arr = Array.isArray(data.results) ? data.results : [];
                const mapped = arr.filter(isRecord).map((r) => ({
                  title: r.title ?? r.url,
                  url: r.url,
                  snippet: r.text ?? '',
                }));
                const items = normalizeGenericSearchRows(mapped, maxResults);
                return items.length > 0 ? { provider: 'exa', items } : null;
              }

              if (name === 'searxng') {
                const baseUrl = cfg.searxngBaseUrl.trim();
                if (!baseUrl) return null;
                const sep = baseUrl.includes('?') ? '&' : '?';
                const target = `${baseUrl.replace(/\/+$/, '')}/search${sep}q=${encodeURIComponent(args.query)}&format=json`;
                const res = await net.fetch(target, {
                  method: 'GET',
                  endpointMode: 'user_endpoint',
                  allowLan: execCtx.space === 'normal',
                  timeoutMs: TIMEOUT_AI_SEARCH_API_MS,
                  signal: execCtx.signal,
                });
                if (!res.ok) {
                  attemptLog.push(`searxng: HTTP ${res.status}`);
                  return null;
                }
                const data = JSON.parse(res.bodyText) as Record<string, unknown>;
                const items = normalizeGenericSearchRows(Array.isArray(data.results) ? data.results : [], maxResults);
                return items.length > 0 ? { provider: 'searxng', items } : null;
              }

              if (name === 'kimi' || name === 'glm') {
                const key = await secrets?.get(execCtx.space, 'web-search', `${name}_api_key`);
                if (!key) return null;
                attemptLog.push(`${name}: chat-builtin search relies on Level 1 native search`);
                return null;
              }

              if (name === 'duckduckgo') {
                const res = await net.fetch(
                  `https://html.duckduckgo.com/html/?q=${encodeURIComponent(args.query)}`,
                  {
                    method: 'GET',
                    headers: { Accept: 'text/html' },
                    allowedContentTypes: ['text/html', 'application/xhtml+xml'],
                    timeoutMs: TIMEOUT_DDG_SCRAPE_MS,
                    signal: execCtx.signal,
                  },
                );
                if (!res.ok) {
                  attemptLog.push(`duckduckgo: HTTP ${res.status}`);
                  return null;
                }
                const parsed = parseDuckDuckGoHtml(res.bodyText, maxResults);
                if (parsed.blockedByCaptcha) {
                  attemptLog.push('duckduckgo: anti-bot verification detected');
                  return null;
                }
                return parsed.results.length > 0 ? { provider: 'duckduckgo', items: parsed.results } : null;
              }

              if (name === 'bing_rss') {
                const res = await net.fetch(
                  `https://cn.bing.com/search?q=${encodeURIComponent(args.query)}&format=rss&mkt=zh-CN`,
                  {
                    method: 'GET',
                    headers: {
                      Accept: 'application/rss+xml,application/xml,text/xml;q=0.9,*/*;q=0.8',
                      'User-Agent': BROWSER_UA,
                      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
                    },
                    allowedContentTypes: ['application/rss+xml', 'application/xml', 'text/xml', 'text/html'],
                    timeoutMs: TIMEOUT_BING_SCRAPE_MS,
                    signal: execCtx.signal,
                  },
                );
                if (!res.ok) {
                  attemptLog.push(`bing_rss: HTTP ${res.status}`);
                  return null;
                }
                const parsed = parseBingRssXml(res.bodyText, maxResults);
                if (parsed.blockedByCaptcha) {
                  attemptLog.push('bing_rss: anti-bot verification detected');
                  return null;
                }
                if (parsed.results.length === 0) {
                  attemptLog.push('bing_rss: empty results');
                  return null;
                }
                return { provider: 'bing_rss', items: parsed.results };
              }

              if (name === 'wikipedia_zh') {
                const res = await net.fetch(
                  `https://zh.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(args.query)}&limit=${maxResults}&namespace=0&format=json`,
                  {
                    method: 'GET',
                    headers: {
                      Accept: 'application/json',
                      'User-Agent': 'PixoryApp/1.0 (https://mist01.com)',
                    },
                    allowedContentTypes: ['application/json', 'text/plain'],
                    timeoutMs: TIMEOUT_WIKI_API_MS,
                    signal: execCtx.signal,
                  },
                );
                if (!res.ok) {
                  attemptLog.push(`wikipedia_zh: HTTP ${res.status}`);
                  return null;
                }
                const raw = JSON.parse(res.bodyText) as unknown;
                if (!Array.isArray(raw) || raw.length < 4) {
                  attemptLog.push('wikipedia_zh: invalid format');
                  return null;
                }
                const titles = Array.isArray(raw[1]) ? raw[1] : [];
                const descs = Array.isArray(raw[2]) ? raw[2] : [];
                const urls = Array.isArray(raw[3]) ? raw[3] : [];
                const items: WebSearchResultItem[] = [];
                for (let i = 0; i < Math.min(titles.length, urls.length, maxResults); i += 1) {
                  const t = typeof titles[i] === 'string' ? titles[i].trim() : '';
                  const u = typeof urls[i] === 'string' ? urls[i].trim() : '';
                  const s = typeof descs[i] === 'string' ? descs[i].trim() : '';
                  if (t && /^https?:\/\//i.test(u)) {
                    items.push({
                      title: t,
                      url: u,
                      snippet: s || `维基百科词条：${t}`,
                      siteName: '维基百科',
                    });
                  }
                }
                if (items.length === 0) {
                  attemptLog.push('wikipedia_zh: empty results');
                  return null;
                }
                return { provider: 'wikipedia_zh', items };
              }

              if (name === 'bing') {
                const res = await net.fetch(
                  `https://cn.bing.com/search?q=${encodeURIComponent(args.query)}&mkt=zh-CN&ensearch=0`,
                  {
                    method: 'GET',
                    headers: {
                      Accept: 'text/html,application/xhtml+xml',
                      'User-Agent': BROWSER_UA,
                      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
                    },
                    allowedContentTypes: ['text/html', 'application/xhtml+xml'],
                    timeoutMs: TIMEOUT_BING_SCRAPE_MS,
                    signal: execCtx.signal,
                  },
                );
                if (!res.ok) {
                  attemptLog.push(`bing: HTTP ${res.status}`);
                  return null;
                }
                const parsed = parseBingHtml(res.bodyText, maxResults);
                if (parsed.blockedByCaptcha) {
                  attemptLog.push('bing: anti-bot verification detected');
                  return null;
                }
                return parsed.results.length > 0 ? { provider: 'bing', items: parsed.results } : null;
              }
            } catch (err) {
              if (execCtx.signal.aborted) {
                throw err;
              }
              const msg = err instanceof Error ? err.message : String(err);
              attemptLog.push(`${name}: ${msg}`);
              return null;
            }
            return null;
          };

          const level2Order = cfg.provider === 'auto'
            ? ['deepseek', 'tavily', 'bocha', 'exa', 'searxng']
            : [cfg.provider];
          const fallbackOrder = cfg.allowZeroConfigFallback ? ['bing', 'bing_rss', 'wikipedia_zh', 'duckduckgo'] : [];
          const candidates = Array.from(new Set([...level2Order, ...fallbackOrder]));

          let matched: { provider: string; items: WebSearchResultItem[] } | null = null;
          for (const candidate of candidates) {
            if (execCtx.signal.aborted) {
              return {
                ok: false,
                llmContent: '联网搜索已按用户请求中止。',
                error: { code: 'ABORTED', message: '搜索已取消', retryable: false },
              };
            }
            matched = await tryProvider(candidate);
            if (matched) break;
          }

          if (!matched) {
            return {
              ok: false,
              llmContent: `联网搜索暂时不可用（尝试路径：${attemptLog.join('；') || '无可用引擎'}）。请勿编造外部事实，如实告知用户当前未能获取联网信息。`,
              error: {
                code: 'SEARCH_UNAVAILABLE',
                message: '全部已配置的联网搜索引擎均失败或受限',
                retryable: true,
                hintForModel: '严禁根据训练记忆臆造最新信息，直接向用户说明联网检索暂不可用即可。',
              },
            };
          }

          const nonce = deriveEnvelopeNonce(execCtx.runId, execCtx.callId);
          const formatted = matched.items
            .map((item, idx) =>
              `[${idx + 1}] ${item.title}\nURL: ${item.url}\n摘要: ${item.snippet || '(无摘要)'}`,
            )
            .join('\n\n');

          const wrapped = wrapUntrustedContent({
            source: `web_search:${matched.provider}`,
            runId: execCtx.runId,
            nonce,
            content: formatted,
          });

          const citations: AgentCitation[] = matched.items.map((item, idx) => {
            let domain: string | undefined;
            try {
              domain = new URL(item.url).hostname.toLowerCase();
            } catch {
              domain = undefined;
            }
            return {
              id: `web_search_${execCtx.callId}_${idx + 1}`,
              title: item.title,
              url: item.url,
              snippet: item.snippet.slice(0, 220),
              sourceType: 'web',
              ...(domain ? { domain } : {}),
              ...(item.siteName ? { siteName: item.siteName } : {}),
              ...(item.siteIconUrl ? { siteIconUrl: item.siteIconUrl } : {}),
              ...(item.publishedAt ? { publishedAt: item.publishedAt } : {}),
              ...(item.score !== undefined ? { score: item.score } : {}),
            };
          });

          return {
            ok: true,
            llmContent: wrapped,
            citations,
            provenance: 'untrusted_external',
            uiPayload: {
              provider: matched.provider,
              resultsCount: matched.items.length,
              query: args.query,
            },
          };
        },
      });
    },
  };
}

export const webSearchPlugin: PixoryPluginModule = createWebSearchPlugin();
