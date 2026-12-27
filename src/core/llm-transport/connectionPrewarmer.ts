import { fetch as expoFetch } from 'expo/fetch';

/**
 * 90-second cooldown map for prewarmed host origins (aligns with mobile NAT & OkHttp idle pool).
 */
const lastPrewarmedHostMap = new Map<string, number>();
const skipHeadPrewarmOrigins = new Set<string>();
const PREWARM_COOLDOWN_MS = 90_000;
const MAX_TRACKED_PREWARM_ORIGINS = 64;

export function extractHttpOrigin(baseUrl?: string | null): string | null {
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
 * Shared across Standard AI Chat (`src/ai/`) and IM Companion Chat (`src/im/`) via `src/core/`.
 */
export function prewarmHttpOrigin(baseUrl?: string | null): void {
  const origin = extractHttpOrigin(baseUrl);
  if (!origin || skipHeadPrewarmOrigins.has(origin)) {
    return;
  }

  const now = Date.now();
  const lastPrewarmed = lastPrewarmedHostMap.get(origin) ?? 0;
  if (now - lastPrewarmed < PREWARM_COOLDOWN_MS) {
    return;
  }
  if (lastPrewarmedHostMap.size >= MAX_TRACKED_PREWARM_ORIGINS && !lastPrewarmedHostMap.has(origin)) {
    const oldest = lastPrewarmedHostMap.keys().next().value;
    if (oldest !== undefined) {
      lastPrewarmedHostMap.delete(oldest);
    }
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
        },
        signal: controller.signal,
      });
      const connectionHeader = (response.headers?.get?.('connection') ?? '').toLowerCase();
      if (response.status === 405 && connectionHeader.includes('close')) {
        if (skipHeadPrewarmOrigins.size >= MAX_TRACKED_PREWARM_ORIGINS) {
          const first = skipHeadPrewarmOrigins.values().next().value;
          if (first !== undefined) {
            skipHeadPrewarmOrigins.delete(first);
          }
        }
        skipHeadPrewarmOrigins.add(origin);
      }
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
