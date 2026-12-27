import {
  aiProviderRepository,
  aiThreadRepository,
  runWithDatabaseSpace,
  settingsRepository,
  type PixorySpace,
} from '../database';
import { prewarmHttpOrigin } from '../core/llm-transport/connectionPrewarmer';

/**
 * Silently pre-warms the HTTP/TLS connection inside expo/fetch's OkHttp ConnectionPool.
 */
export function prewarmAiConnectionByBaseUrl(baseUrl?: string | null): void {
  prewarmHttpOrigin(baseUrl);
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
