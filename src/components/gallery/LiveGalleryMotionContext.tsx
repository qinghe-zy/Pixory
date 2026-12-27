import { createContext, useContext, useSyncExternalStore } from 'react';

export interface LiveGalleryMotionStore {
  getActiveIds: () => ReadonlySet<number>;
  subscribe: (listener: () => void) => () => void;
}

const EMPTY_SET: ReadonlySet<number> = new Set();

const DEFAULT_STORE: LiveGalleryMotionStore = {
  getActiveIds: () => EMPTY_SET,
  subscribe: () => () => undefined,
};

export const LiveGalleryMotionContext = createContext<LiveGalleryMotionStore>(DEFAULT_STORE);

/**
 * Fine-grained external store factory so updating active live-video IDs (max 2 tiles)
 * ONLY re-renders the exact affected video tiles — zero FlashList / image tile churn.
 */
export function createLiveGalleryMotionStore(): LiveGalleryMotionStore & {
  setActiveIds: (nextIds: readonly number[]) => void;
} {
  let activeSet: ReadonlySet<number> = new Set();
  const listeners = new Set<() => void>();

  return {
    getActiveIds: () => activeSet,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setActiveIds: (nextIds) => {
      if (nextIds.length === activeSet.size && nextIds.every((id) => activeSet.has(id))) {
        return;
      }
      activeSet = new Set(nextIds);
      for (const listener of [...listeners]) {
        listener();
      }
    },
  };
}

/**
 * Subscribes a single video tile to its own boolean active state via `useSyncExternalStore`.
 * Image tiles pass `enabled = false` and never trigger any re-render.
 */
export function useIsLiveVideoTileActive(assetId: number, enabled: boolean): boolean {
  const store = useContext(LiveGalleryMotionContext);
  return useSyncExternalStore(
    enabled ? store.subscribe : DEFAULT_STORE.subscribe,
    () => (enabled ? store.getActiveIds().has(assetId) : false),
    () => false,
  );
}
