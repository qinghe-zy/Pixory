/**
 * Agent 统一外联网络网关（Single Egress Gateway）
 *
 * 强制安全契约 (§13.1):
 * 1. 每跳强制执行 classifyUrl（禁止 localhost / 私网 / 云元数据 / 内嵌凭据 / 非标准端口）；
 * 2. 强制 redirect: 'manual'（最多 3 跳），跨域重定向剥离敏感请求头；
 * 3. 强制 credentials: 'omit'，禁止携带客户端 Cookie；
 * 4. 强制 MIME Content-Type 白名单校验（若配置）；
 * 5. 流式读取并强制截断字节上限（默认 2MB），超限立即取消底层流读取器；
 * 6. 全链路传播 AbortSignal + TTFB 超时隔离，杜绝泄漏与资源悬挂。
 */
import { classifyUrl } from '../../../agent-core/kernel/securityGuards';
import type {
  AgentNetClient,
  AgentNetFetchOptions,
  AgentNetFetchResponse,
} from '../../../agent-core/kernel/types';

export type AgentNetErrorCode =
  | 'SSRF_BLOCKED'
  | 'REDIRECT_LIMIT_EXCEEDED'
  | 'UNSUPPORTED_CONTENT_TYPE'
  | 'ABORTED'
  | 'TIMEOUT'
  | 'NETWORK_ERROR';

export class AgentNetSecurityError extends Error {
  public readonly code: AgentNetErrorCode;

  constructor(code: AgentNetErrorCode, message: string) {
    super(message);
    this.name = 'AgentNetSecurityError';
    this.code = code;
  }
}

export interface AgentNetClientOptions {
  fetchImpl?: typeof fetch;
  defaultTimeoutMs?: number;
  defaultMaxBytes?: number;
  maxRedirects?: number;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_REDIRECTS = 3;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const SENSITIVE_HEADER_NAMES = new Set([
  'authorization',
  'cookie',
  'x-api-key',
  'x-goog-api-key',
  'proxy-authorization',
]);

function normalizeHeadersRecord(headers?: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  for (const [k, v] of Object.entries(headers)) {
    if (typeof v === 'string') {
      out[k] = v;
    }
  }
  return out;
}

function stripSensitiveHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (!SENSITIVE_HEADER_NAMES.has(k.toLowerCase())) {
      out[k] = v;
    }
  }
  return out;
}

function headersToRecord(headers: Headers | Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  if (typeof (headers as Headers).forEach === 'function') {
    (headers as Headers).forEach((value, key) => {
      out[key.toLowerCase()] = value;
    });
    return out;
  }
  for (const [k, v] of Object.entries(headers as unknown as Record<string, unknown>)) {
    if (typeof v === 'string') {
      out[k.toLowerCase()] = v;
    }
  }
  return out;
}

function isContentTypeAllowed(contentTypeHeader: string | undefined, allowedList: string[]): boolean {
  if (!allowedList || allowedList.length === 0) return true;
  if (!contentTypeHeader) return false;
  const mime = (contentTypeHeader.split(';')[0] ?? '').trim().toLowerCase();
  if (!mime) return false;
  return allowedList.some((rawAllowed) => {
    const allowed = rawAllowed.trim().toLowerCase();
    if (allowed === mime) return true;
    if (allowed.endsWith('/*')) {
      const prefix = allowed.slice(0, -1);
      return mime.startsWith(prefix);
    }
    return false;
  });
}

async function cancelResponseBodySafely(response: Response): Promise<void> {
  try {
    if (response.body && typeof response.body.cancel === 'function') {
      await response.body.cancel();
    }
  } catch (err) {
    void err;
  }
}

async function readResponseWithByteCap(
  response: Response,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<{ bodyText: string; truncated: boolean }> {
  const cap = Math.max(1, Math.floor(maxBytes));
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    let truncated = false;

    const onAbort = () => {
      reader.cancel().catch((err) => {
        void err;
      });
    };
    if (signal) {
      if (signal.aborted) {
        await reader.cancel().catch((err) => {
          void err;
        });
        throw new AgentNetSecurityError('ABORTED', '网络读取已中止');
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      while (true) {
        const step = await reader.read();
        if (step.done) break;
        const value = step.value;
        if (!value || value.byteLength === 0) continue;

        const remaining = cap - totalBytes;
        if (value.byteLength >= remaining) {
          if (remaining > 0) {
            chunks.push(value.subarray(0, remaining));
            totalBytes += remaining;
          }
          truncated = value.byteLength > remaining;
          if (!truncated) {
            // 再探读一小步判断是否仍有后续数据块以决定是否标为 truncated
            const peek = await reader.read();
            if (!peek.done && peek.value && peek.value.byteLength > 0) {
              truncated = true;
            }
          }
          await reader.cancel().catch((err) => {
            void err;
          });
          break;
        }
        chunks.push(value);
        totalBytes += value.byteLength;
      }
    } finally {
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
    }

    const merged = new Uint8Array(totalBytes);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    return {
      bodyText: new TextDecoder('utf-8', { fatal: false }).decode(merged),
      truncated,
    };
  }

  if (typeof response.arrayBuffer === 'function') {
    const buf = new Uint8Array(await response.arrayBuffer());
    if (buf.byteLength > cap) {
      const sliced = buf.subarray(0, cap);
      return {
        bodyText: new TextDecoder('utf-8', { fatal: false }).decode(sliced),
        truncated: true,
      };
    }
    return {
      bodyText: new TextDecoder('utf-8', { fatal: false }).decode(buf),
      truncated: false,
    };
  }

  const text = await response.text();
  const encoded = new TextEncoder().encode(text);
  if (encoded.byteLength > cap) {
    return {
      bodyText: new TextDecoder('utf-8', { fatal: false }).decode(encoded.subarray(0, cap)),
      truncated: true,
    };
  }
  return { bodyText: text, truncated: false };
}

export function createAgentNetClient(clientOptions?: AgentNetClientOptions): AgentNetClient {
  const fetchFn: typeof fetch =
    clientOptions?.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const defaultTimeoutMs = clientOptions?.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;
  const defaultMaxBytes = clientOptions?.defaultMaxBytes ?? DEFAULT_MAX_BYTES;
  const maxRedirects = clientOptions?.maxRedirects ?? DEFAULT_MAX_REDIRECTS;

  return {
    async fetch(rawUrl: string, options?: AgentNetFetchOptions): Promise<AgentNetFetchResponse> {
      const classifyOpts = {
        mode: options?.endpointMode ?? 'strict',
        allowLan: options?.allowLan ?? false,
      } as const;

      const initialCheck = classifyUrl(rawUrl, classifyOpts);
      if (!initialCheck.allowed || !initialCheck.normalizedUrl) {
        throw new AgentNetSecurityError(
          'SSRF_BLOCKED',
          initialCheck.reason || `目标 URL 未通过安全策略校验: ${rawUrl}`,
        );
      }

      if (options?.signal?.aborted) {
        throw new AgentNetSecurityError('ABORTED', '网络请求在发起前已被中止');
      }

      let currentUrl = initialCheck.normalizedUrl;
      let currentMethod = options?.method ?? 'GET';
      let currentBody = options?.body;
      let currentHeaders = normalizeHeadersRecord(options?.headers);
      let redirectCount = 0;

      const timeoutMs = options?.timeoutMs ?? defaultTimeoutMs;
      const maxBytes = options?.maxBytes ?? defaultMaxBytes;

      while (true) {
        const hopController = new AbortController();
        let timedOut = false;
        let timerId: ReturnType<typeof setTimeout> | undefined;

        const onExternalAbort = () => {
          hopController.abort(options?.signal?.reason);
        };
        if (options?.signal) {
          if (options.signal.aborted) {
            throw new AgentNetSecurityError('ABORTED', '网络请求已被中止');
          }
          options.signal.addEventListener('abort', onExternalAbort, { once: true });
        }
        if (timeoutMs > 0) {
          timerId = setTimeout(() => {
            timedOut = true;
            hopController.abort(new AgentNetSecurityError('TIMEOUT', `网络请求超时 (${timeoutMs}ms)`));
          }, timeoutMs);
        }

        let response: Response;
        try {
          response = await fetchFn(currentUrl, {
            method: currentMethod,
            headers: currentHeaders,
            body: currentMethod === 'GET' || currentMethod === 'HEAD' ? undefined : currentBody,
            credentials: 'omit',
            redirect: 'manual',
            signal: hopController.signal,
          });
        } catch (err) {
          if (timedOut) {
            throw new AgentNetSecurityError('TIMEOUT', `请求超时 (${timeoutMs}ms): ${currentUrl}`);
          }
          if (options?.signal?.aborted || hopController.signal.aborted) {
            throw new AgentNetSecurityError('ABORTED', '网络请求已被中止');
          }
          const msg = err instanceof Error ? err.message : String(err);
          throw new AgentNetSecurityError('NETWORK_ERROR', `网络请求失败: ${msg}`);
        } finally {
          if (timerId !== undefined) clearTimeout(timerId);
          if (options?.signal) {
            options.signal.removeEventListener('abort', onExternalAbort);
          }
        }

        if (REDIRECT_STATUSES.has(response.status)) {
          const location = response.headers?.get?.('location') ?? null;
          await cancelResponseBodySafely(response);
          if (!location) {
            throw new AgentNetSecurityError('NETWORK_ERROR', `收到 ${response.status} 重定向但缺少 Location 头`);
          }
          redirectCount += 1;
          if (redirectCount > maxRedirects) {
            throw new AgentNetSecurityError(
              'REDIRECT_LIMIT_EXCEEDED',
              `重定向次数超过安全上限 (${maxRedirects})`,
            );
          }

          let resolvedNext: string;
          try {
            resolvedNext = new URL(location, currentUrl).toString();
          } catch (err) {
            void err;
            throw new AgentNetSecurityError('SSRF_BLOCKED', `非法重定向地址: ${location}`);
          }

          const hopCheck = classifyUrl(resolvedNext, classifyOpts);
          if (!hopCheck.allowed || !hopCheck.normalizedUrl) {
            throw new AgentNetSecurityError(
              'SSRF_BLOCKED',
              hopCheck.reason || `重定向目标被 SSRF 策略拦截: ${resolvedNext}`,
            );
          }

          try {
            const prevOrigin = new URL(currentUrl).origin;
            const nextOrigin = new URL(hopCheck.normalizedUrl).origin;
            if (prevOrigin !== nextOrigin) {
              currentHeaders = stripSensitiveHeaders(currentHeaders);
            }
          } catch (err) {
            void err;
            currentHeaders = stripSensitiveHeaders(currentHeaders);
          }

          if (response.status === 303 || ((response.status === 301 || response.status === 302) && currentMethod === 'POST')) {
            currentMethod = 'GET';
            currentBody = undefined;
          }

          currentUrl = hopCheck.normalizedUrl;
          continue;
        }

        const respHeaders = headersToRecord(response.headers);
        if (options?.allowedContentTypes && options.allowedContentTypes.length > 0) {
          if (!isContentTypeAllowed(respHeaders['content-type'], options.allowedContentTypes)) {
            await cancelResponseBodySafely(response);
            throw new AgentNetSecurityError(
              'UNSUPPORTED_CONTENT_TYPE',
              `响应 Content-Type 不在允许列表内: ${respHeaders['content-type'] ?? '(empty)'}`,
            );
          }
        }

        const { bodyText, truncated } = await readResponseWithByteCap(response, maxBytes, options?.signal);
        return {
          ok: response.ok,
          status: response.status,
          url: currentUrl,
          headers: respHeaders,
          bodyText,
          truncated,
        };
      }
    },
  };
}
