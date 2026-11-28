/**
 * 网页正文抓取与纯净 Markdown 提取插件（web-fetch）
 *
 * 严格遵循 §19.2 与 §24.5 规范：
 * 1. 强制 pre-check classifyUrl({ mode: 'strict' })（禁止私网、localhost、内嵌凭据、非 443）；
 * 2. 若配置 DeepSeek API Key 且开启优先通道，优先调用 DeepSeek /v1/tools/fetch（含 5 QPS 限流），
 *    失败或未配置时无缝回退至 ctx.net.fetch 直连抓取；
 * 3. 使用 htmlparser2 + domutils 剔除 script / style / nav / footer / iframe / svg，输出纯净 Markdown；
 * 4. 所有结果通过 wrapUntrustedContent 包裹，固定返回 provenance='untrusted_external' 与引用。
 */
import { z } from 'zod';
import { isRecord } from '../../agent-core/kernel/typeGuards';
import { parseDocument } from 'htmlparser2';
import { findAll, findOne, getAttributeValue, removeElement, textContent } from 'domutils';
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
  classifyUrl,
  deriveEnvelopeNonce,
  wrapUntrustedContent,
} from '../../agent-core/kernel/securityGuards';

const settingsSchema = z.object({
  preferDeepSeekFetch: z.boolean().default(true),
  deepseekFetchBaseUrl: z.string().default('https://api.deepseek.com'),
  maxExtractChars: z.number().int().min(500).max(50_000).default(8_000),
  timeoutMs: z.number().int().min(1000).max(30_000).default(20_000),
});

const NOISY_TAGS = new Set([
  'script',
  'style',
  'noscript',
  'iframe',
  'svg',
  'nav',
  'footer',
  'aside',
  'template',
]);

type HtmlNode = ReturnType<typeof parseDocument>['children'][number];

function renderNodeToMarkdown(node: HtmlNode | null | undefined): string {
  if (!node) return '';
  if (node.type === 'text' && 'data' in node) {
    return String(node.data || '').replace(/\s+/g, ' ');
  }
  if (node.type !== 'tag' || !('name' in node)) {
    if ('children' in node && Array.isArray(node.children)) {
      return node.children.map(renderNodeToMarkdown).join('');
    }
    return '';
  }

  const tag = String(node.name || '').toLowerCase();
  if (NOISY_TAGS.has(tag)) return '';

  const childrenText = Array.isArray(node.children)
    ? node.children.map(renderNodeToMarkdown).join('')
    : '';
  const trimmed = childrenText.trim();
  if (!trimmed && tag !== 'br' && tag !== 'hr') return '';

  if (tag === 'h1') return `\n\n# ${trimmed}\n\n`;
  if (tag === 'h2') return `\n\n## ${trimmed}\n\n`;
  if (tag === 'h3') return `\n\n### ${trimmed}\n\n`;
  if (tag === 'h4' || tag === 'h5' || tag === 'h6') return `\n\n#### ${trimmed}\n\n`;
  if (tag === 'p' || tag === 'blockquote') return `\n\n${trimmed}\n\n`;
  if (tag === 'li') return `\n- ${trimmed}`;
  if (tag === 'ul' || tag === 'ol') return `\n${childrenText}\n`;
  if (tag === 'pre') return `\n\n\`\`\`\n${textContent(node).trim()}\n\`\`\`\n\n`;
  if (tag === 'code') return `\`${trimmed}\``;
  if (tag === 'br') return '\n';
  if (tag === 'hr') return '\n---\n';
  if (tag === 'a') {
    const href = getAttributeValue(node, 'href') ?? '';
    return href.startsWith('http://') || href.startsWith('https://')
      ? `[${trimmed}](${href})`
      : trimmed;
  }
  if (tag === 'tr') return `\n| ${trimmed} |`;
  if (tag === 'td' || tag === 'th') return `${trimmed} | `;
  return childrenText;
}

export function extractReadableMarkdownFromHtml(
  html: string,
  maxChars = 8_000,
): { title: string; markdown: string } {
  const doc = parseDocument(html || '');
  const titleNode = findOne((el) => el.name === 'title', doc.children);
  const title = titleNode ? textContent(titleNode).replace(/\s+/g, ' ').trim() : '';

  for (const noisy of findAll((el) => NOISY_TAGS.has(String(el.name || '').toLowerCase()), doc.children)) {
    removeElement(noisy);
  }

  const mainRoot =
    findOne((el) => el.name === 'main' || el.name === 'article', doc.children) ??
    findOne((el) => el.name === 'body', doc.children);

  const rawMarkdown = mainRoot
    ? renderNodeToMarkdown(mainRoot)
    : doc.children.map(renderNodeToMarkdown).join('');

  const cleaned = rawMarkdown
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return {
    title: title || '网页内容',
    markdown: cleaned.length > maxChars ? `${cleaned.slice(0, maxChars)}\n...(已截断)` : cleaned,
  };
}

async function acquireFetchWindowSlot(timestamps: number[], signal?: AbortSignal): Promise<void> {
  const maxRequests = 5;
  const windowMs = 1000;
  while (true) {
    if (signal?.aborted) throw new Error('限流等待已被中止');
    const now = Date.now();
    while (timestamps.length > 0 && now - timestamps[0] >= windowMs) {
      timestamps.shift();
    }
    if (timestamps.length < maxRequests) {
      timestamps.push(now);
      return;
    }
    const waitMs = Math.max(5, windowMs - (now - timestamps[0]) + 1);
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        clearTimeout(timer);
        reject(new Error('限流等待已被中止'));
      };
      const timer = setTimeout(() => {
        if (signal) signal.removeEventListener('abort', onAbort);
        resolve();
      }, waitMs);
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
    });
  }
}

export function createWebFetchPlugin(): PixoryPluginModule {
  const deepseekFetchTimestamps: number[] = [];

  return {
    id: 'web-fetch',
    apiVersion: PLUGIN_API_VERSION,
    name: '网页正文提取器',
    version: '1.0.0',
    icon: 'file-code',
    category: 'capability',
    spacePolicy: 'confirm_in_personal',
    settingsSchema,

    apply(ctx: PluginContext, rawConfig: Record<string, unknown>): void {
      const cfg = settingsSchema.parse(rawConfig ?? {});

      ctx.tools.register({
        id: 'web-fetch:web_fetch',
        name: 'web_fetch',
        description: '安全抓取指定 HTTPS 网页并将其正文化为纯净 Markdown（强制 SSRF 与污点信封隔离）。',
        inputSchema: z.object({
          url: z.string().min(8).max(2048),
          maxChars: z.number().int().min(500).max(50_000).optional(),
        }),
        effects: { egress: 'free_form', write: 'none' },
        spacePolicy: 'confirm_in_personal',
        timeoutMs: cfg.timeoutMs,
        isConcurrencySafe: () => true,
        summarizeCall: (args) => `读取网页：${args.url.slice(0, 48)}`,
        summarizeResult: (out) => (out.ok ? '网页正文已提取' : '网页读取失败'),
        execute: async (args, execCtx): Promise<AgentToolOutput> => {
          const urlCheck = classifyUrl(args.url, { mode: 'strict' });
          if (!urlCheck.allowed || !urlCheck.normalizedUrl) {
            return {
              ok: false,
              llmContent: `网页抓取被安全策略拦截：${urlCheck.reason ?? '非法 URL'}`,
              error: {
                code: 'SSRF_BLOCKED',
                message: urlCheck.reason ?? '不允许访问的目标地址',
                retryable: false,
              },
            };
          }

          const net: AgentNetClient | undefined = execCtx.net ?? ctx.getService('agent.net');
          const secrets: AgentSecretStoreFacade | undefined = execCtx.secrets ?? ctx.getService('agent.secrets');
          if (!net) {
            return {
              ok: false,
              llmContent: '网页抓取失败：系统网络出口网关未挂载。',
              error: { code: 'NET_UNAVAILABLE', message: 'AgentNetClient 未注入', retryable: false },
            };
          }

          const maxChars = args.maxChars ?? cfg.maxExtractChars;
          let title = urlCheck.normalizedUrl;
          let finalUrl = urlCheck.normalizedUrl;
          let extractedText = '';
          let siteName: string | undefined;
          let publishedAt: string | undefined;
          let channelUsed: 'deepseek_fetch' | 'direct_net' = 'direct_net';

          // 优先尝试 DeepSeek /v1/tools/fetch（同空间下经由宿主键桥接复用配置密钥）
          if (cfg.preferDeepSeekFetch && secrets) {
            const dsKey = await secrets.get(execCtx.space, 'web-fetch', 'deepseek_api_key');
            if (dsKey) {
              try {
                await acquireFetchWindowSlot(deepseekFetchTimestamps, execCtx.signal);
                const dsBase = cfg.deepseekFetchBaseUrl.replace(/\/+$/, '');
                const dsRes = await net.fetch(`${dsBase}/v1/tools/fetch`, {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${dsKey}`,
                  },
                  body: JSON.stringify({ url: urlCheck.normalizedUrl }),
                  signal: execCtx.signal,
                  timeoutMs: cfg.timeoutMs,
                });
                if (dsRes.ok) {
                  const payload = JSON.parse(dsRes.bodyText) as Record<string, unknown>;
                  const content = typeof payload.content === 'string'
                    ? payload.content
                    : typeof payload.markdown === 'string'
                      ? payload.markdown
                      : '';
                  if (content.trim()) {
                    title = typeof payload.title === 'string' && payload.title.trim() ? payload.title.trim() : title;
                    siteName = typeof payload.site_name === 'string' && payload.site_name.trim() ? payload.site_name.trim() : undefined;
                    publishedAt = typeof payload.published_date === 'string' && payload.published_date.trim()
                      ? payload.published_date.trim()
                      : typeof payload.date === 'string' && payload.date.trim()
                        ? payload.date.trim()
                        : undefined;
                    extractedText = content.trim().slice(0, maxChars);
                    channelUsed = 'deepseek_fetch';
                  }
                }
              } catch (err) {
                if (execCtx.signal.aborted) throw err;
                void err;
              }
            }
          }

          if (!extractedText) {
            try {
              const res = await net.fetch(urlCheck.normalizedUrl, {
                method: 'GET',
                headers: { Accept: 'text/html,application/xhtml+xml,text/plain,text/markdown,application/json' },
                maxBytes: 2 * 1024 * 1024,
                allowedContentTypes: [
                  'text/html',
                  'application/xhtml+xml',
                  'text/plain',
                  'text/markdown',
                  'application/json',
                  'application/xml',
                  'text/xml',
                ],
                signal: execCtx.signal,
                timeoutMs: cfg.timeoutMs,
              });
              finalUrl = res.url;
              if (!res.ok) {
                return {
                  ok: false,
                  llmContent: `网页请求返回错误状态 HTTP ${res.status} (${finalUrl})。`,
                  error: {
                    code: 'FETCH_HTTP_ERROR',
                    message: `HTTP ${res.status}`,
                    retryable: res.status >= 500 || res.status === 429,
                  },
                };
              }
              const ct = (res.headers['content-type'] ?? '').toLowerCase();
              if (ct.includes('text/html') || ct.includes('application/xhtml+xml') || res.bodyText.trim().startsWith('<')) {
                const parsed = extractReadableMarkdownFromHtml(res.bodyText, maxChars);
                title = parsed.title || finalUrl;
                extractedText = parsed.markdown;
              } else {
                extractedText = res.bodyText.trim().slice(0, maxChars);
              }
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              const errCode = isRecord(err) && typeof err.code === 'string' ? err.code : 'FETCH_ERROR';
              return {
                ok: false,
                llmContent: `网页读取失败：${msg}`,
                error: {
                  code: errCode,
                  message: msg,
                  retryable: !msg.includes('SSRF'),
                },
              };
            }
          }

          const nonce = deriveEnvelopeNonce(execCtx.runId, execCtx.callId);
          const wrapped = wrapUntrustedContent({
            source: 'web_fetch',
            url: finalUrl,
            runId: execCtx.runId,
            nonce,
            content: `# ${title}\n\n${extractedText || '(页面正文为空)'}`,
          });

          let domain: string | undefined;
          try {
            domain = new URL(finalUrl).hostname.toLowerCase();
          } catch {
            domain = undefined;
          }
          const citation: AgentCitation = {
            id: `web_fetch_${execCtx.callId}`,
            title,
            url: finalUrl,
            snippet: extractedText.slice(0, 220),
            sourceType: 'web',
            ...(domain ? { domain } : {}),
            ...(siteName ? { siteName } : {}),
            ...(publishedAt ? { publishedAt } : {}),
          };

          return {
            ok: true,
            llmContent: wrapped,
            citations: [citation],
            provenance: 'untrusted_external',
            uiPayload: {
              url: finalUrl,
              title,
              channelUsed,
              charCount: extractedText.length,
            },
          };
        },
      });
    },
  };
}

export const webFetchPlugin: PixoryPluginModule = createWebFetchPlugin();
