import { fetch as expoFetch } from 'expo/fetch';
import {
  aiProviderRepository,
  aiThreadRepository,
  runWithDatabaseSpace,
  settingsRepository,
  type PixorySpace,
} from '../database';

/**
 * 90-second cooldown map for prewarmed host origins (aligns with mobile NAT & OkHttp idle pool).
 */
const lastPrewarmedHostMap = new Map<string, number>();
const skipHeadPrewarmOrigins = new Set<string>();
const PREWARM_COOLDOWN_MS = 90_000;

/**
 * Normalizes a baseUrl to its protocol + host origin (e.g., "https://api.deepseek.com").
 */
function extractHostOrigin(baseUrl?: string | null): string | null {
  if (!baseUrl || typeof baseUrl !== 'string') {
    return null;
  }
  const trimmed = baseUrl.trim();
  if (!/^https?:\/\//i.test(trimmed)) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

/**
 * Silently pre-warms the HTTP/TLS connection inside expo/fetch's OkHttp ConnectionPool.
 *
 * Critical OkHttp invariant:
 * - Actual LLM streaming uses `expo/fetch`, whose Android native OkHttpClient pool is separate
 *   from React Native's legacy global `fetch`. Prewarming MUST use `expoFetch`.
 * - OkHttp only returns a socket to the Keep-Alive pool after the response body is fully
 *   consumed or explicitly cancelled; otherwise the socket is closed and discarded.
 * - If a gateway responds with `405` + `Connection: close`, skip future futile HEAD probes.
 */
export function prewarmAiConnectionByBaseUrl(baseUrl?: string | null): void {
  const origin = extractHostOrigin(baseUrl);
  if (!origin || skipHeadPrewarmOrigins.has(origin)) {
    return;
  }

  const now = Date.now();
  const lastPrewarmed = lastPrewarmedHostMap.get(origin) ?? 0;
  if (now - lastPrewarmed < PREWARM_COOLDOWN_MS) {
    return;
  }
  lastPrewarmedHostMap.set(origin, now);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);

  void (async () => {
    try {
      const response = await expoFetch(origin, {
        method: 'HEAD',
        headers: {
          Accept: '*/*',
          Connection: 'keep-alive',
        },
        signal: controller.signal,
      });
      const connectionHeader = (response.headers?.get?.('connection') ?? '').toLowerCase();
      if (response.status === 405 && connectionHeader.includes('close')) {
        skipHeadPrewarmOrigins.add(origin);
      }
      // Explicitly cancel or drain response body so OkHttp returns the socket to Keep-Alive pool.
      const body = response.body as unknown as { cancel?: () => Promise<void> } | null;
      if (body && typeof body.cancel === 'function') {
        await body.cancel().catch(() => undefined);
      } else if (typeof response.text === 'function') {
        await response.text().catch(() => '');
      }
    } catch {
      // Intentionally swallowed: DNS/TCP/TLS warmups must never disrupt UI.
    } finally {
      clearTimeout(timer);
    }
  })();
}

/**
 * Resolves the thread's active provider (or default space provider) and silently pre-warms its connection.
 */
export async function prewarmDefaultAiConnection(
  space: PixorySpace = 'normal',
  preferredProviderId?: string | null,
  threadId?: string | null,
): Promise<void> {
  try {
    const baseUrl = await runWithDatabaseSpace(space, async (db) => {
      if (threadId) {
        const thread = await aiThreadRepository.findThreadById(db, threadId);
        if (thread?.sessionBaseUrl?.trim()) {
          return thread.sessionBaseUrl.trim();
        }
        if (thread?.providerId) {
          const threadProvider = await aiProviderRepository.findProviderById(db, thread.providerId);
          if (threadProvider?.baseUrl) {
            return threadProvider.baseUrl;
          }
        }
      }
      if (preferredProviderId) {
        const found = await aiProviderRepository.findProviderById(db, preferredProviderId);
        if (found?.baseUrl) {
          return found.baseUrl;
        }
      }
      const defaultProviderId = await settingsRepository.getDefaultAiProviderId(db);
      const providers = await aiProviderRepository.listProviders(db);
      const target = defaultProviderId
        ? providers.find((item) => item.id === defaultProviderId) ?? providers[0]
        : providers[0];
      return target?.baseUrl ?? null;
    });

    if (baseUrl) {
      prewarmAiConnectionByBaseUrl(baseUrl);
    }
  } catch {
    // Background silent prewarm should never disrupt UI or app flow
  }
}
