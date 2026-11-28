import type { AgentTurnRequest, AiChatAttachment } from '../../../ai/providers/base';
import type { AgentCitation, AgentContentPart, AgentMessage } from '../kernel/agentTypes';

/**
 * 提取域名（安全 URL 解析，失败返回 undefined）
 */
export function extractDomainFromUrl(rawUrl: unknown): string | undefined {
  if (typeof rawUrl !== 'string') {
    return undefined;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return undefined;
  }
  try {
    return new URL(trimmed).hostname.toLowerCase();
  } catch {
    return undefined;
  }
}

/**
 * 规范化构建 Web 引用对象
 */
export function buildWebCitation(input: {
  idPrefix: string;
  index: number;
  url?: unknown;
  title?: unknown;
  snippet?: unknown;
  siteName?: unknown;
  siteIconUrl?: unknown;
  publishedAt?: unknown;
  score?: unknown;
  metadata?: Record<string, unknown>;
}): AgentCitation | null {
  const url = typeof input.url === 'string' && input.url.trim() ? input.url.trim() : undefined;
  const title =
    typeof input.title === 'string' && input.title.trim()
      ? input.title.trim()
      : url ?? '';
  if (!url && !title) {
    return null;
  }
  const snippet =
    typeof input.snippet === 'string' && input.snippet.trim()
      ? input.snippet.trim()
      : undefined;
  const siteName =
    typeof input.siteName === 'string' && input.siteName.trim()
      ? input.siteName.trim()
      : undefined;
  const siteIconUrl =
    typeof input.siteIconUrl === 'string' && /^https?:\/\//i.test(input.siteIconUrl.trim())
      ? input.siteIconUrl.trim()
      : undefined;
  const publishedAt =
    typeof input.publishedAt === 'string' && input.publishedAt.trim()
      ? input.publishedAt.trim()
      : undefined;
  const score = typeof input.score === 'number' && Number.isFinite(input.score) ? input.score : undefined;
  const domain = extractDomainFromUrl(url);
  return {
    id: `${input.idPrefix}_${input.index}`,
    sourceType: 'web',
    title,
    ...(url ? { url } : {}),
    ...(snippet ? { snippet } : {}),
    ...(domain ? { domain } : {}),
    ...(siteName ? { siteName } : {}),
    ...(siteIconUrl ? { siteIconUrl } : {}),
    ...(publishedAt ? { publishedAt } : {}),
    ...(score !== undefined ? { score } : {}),
    ...(input.metadata ? { metadata: input.metadata } : {}),
  };
}

/**
 * 查找对话中最后一条 user 消息的索引
 */
export function findLastUserMessageIndex(messages: AgentMessage[]): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user' && !messages[i].isInternalReminder) {
      return i;
    }
  }
  return -1;
}

/**
 * 获取应附加到指定消息上的 Turn 级多模态图片附件
 */
export function collectAttachmentsForMessage(
  input: AgentTurnRequest,
  msgIndex: number,
  lastUserIndex: number,
): AiChatAttachment[] {
  if (msgIndex !== lastUserIndex || !input.attachments || input.attachments.length === 0) {
    return [];
  }
  return input.attachments;
}

/**
 * 提取 assistant 消息中的 thinking 文本
 */
export function extractThinkingContent(content: AgentContentPart[] | string): string {
  if (typeof content === 'string') {
    return '';
  }
  let result = '';
  for (let i = 0; i < content.length; i++) {
    const part = content[i];
    if (part.type === 'thinking' && part.thinking) {
      result += part.thinking;
    }
  }
  return result;
}

/**
 * 单循环高效提取纯文本内容 (遵循 react-best-practices js-combine-iterations 规范，避免多重中间数组创建)
 */
export function extractTextContent(content: AgentContentPart[] | string): string {
  if (typeof content === 'string') {
    return content;
  }
  let result = '';
  for (let i = 0; i < content.length; i++) {
    const part = content[i];
    if (part.type === 'text') {
      result += part.text;
    }
  }
  return result;
}

export interface ExtractedToolResult {
  toolCallId: string;
  content: string;
  isError: boolean;
}

/**
 * 统一从消息中提取工具执行结果与 ID，消除各 Provider 适配器中的重复样板代码
 */
export function extractToolResult(msg: AgentMessage): ExtractedToolResult {
  let toolCallId = msg.toolCallId || '';
  let content = '';
  let isError = msg.isError || false;

  if (typeof msg.content === 'string') {
    content = msg.content;
  } else if (Array.isArray(msg.content)) {
    for (let i = 0; i < msg.content.length; i++) {
      const part = msg.content[i];
      if (part.type === 'tool_result') {
        if (!toolCallId) {
          toolCallId = part.toolCallId;
        }
        content += part.content;
        if (part.isError) {
          isError = true;
        }
      } else if (part.type === 'text') {
        content += part.text;
      }
    }
  }

  return {
    toolCallId: toolCallId || 'call_fallback',
    content,
    isError,
  };
}

/**
 * 安全解析 JSON 字符串为对象，解析失败时返回包装对象而非抛错
 */
export function parseJsonSafely(jsonStr: string): Record<string, any> {
  const trimmed = jsonStr ? jsonStr.trim() : '';
  if (!trimmed) {
    return {};
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (typeof parsed === 'object' && parsed !== null) {
      return parsed;
    }
    return { value: parsed };
  } catch {
    return { raw: jsonStr };
  }
}

export const DEFAULT_AGENT_TTFB_TIMEOUT_MS = 25_000;

/**
 * 带独立首包头超时（TTFB Watchdog）的 fetch 包装：
 * - 响应头在 ttfbMs（默认 25s）内未返回即物理中断请求并抛出可重试超时错误；
 * - 响应头到达后立即销毁定时器，后续流式阶段交由 sseStreamReader 的 Idle Watchdog 接管；
 * - 严格联动外部 AbortSignal，停止按钮可毫秒级穿透。
 */
export async function fetchWithTtfbTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  ttfbMs = DEFAULT_AGENT_TTFB_TIMEOUT_MS,
): Promise<Response> {
  const callerSignal = init.signal;
  if (callerSignal?.aborted) {
    return fetchImpl(url, init);
  }
  const timeoutMs = Math.max(100, Math.floor(ttfbMs));
  const controller = new AbortController();
  let timedOut = false;

  const onCallerAbort = () => {
    controller.abort(callerSignal?.reason ?? 'caller_aborted');
  };
  callerSignal?.addEventListener('abort', onCallerAbort, { once: true });

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort('ttfb_timeout');
  }, timeoutMs);

  try {
    return await fetchImpl(url, {
      ...init,
      signal: controller.signal,
    });
  } catch (err) {
    if (timedOut && !callerSignal?.aborted) {
      const timeoutErr = new Error(`Provider TTFB timeout after ${timeoutMs}ms`);
      (timeoutErr as Error & { code?: string }).code = 'ETIMEDOUT';
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener('abort', onCallerAbort);
  }
}
