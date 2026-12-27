import { InteractionManager } from 'react-native';
import { useCallback, useEffect, useRef, useState } from 'react';

import { registerPersonalSessionCleanup } from '../services/personalSessionCleanup';
import { perfRecordBackNavQuery, perfRecordBackNavSkeleton } from '../utils/perfMetrics';
import { createPagedRequestGate } from './pagedRequestGate';

export interface PagedLoadResult<TItem, TMeta> {
  items: TItem[];
  hasMore: boolean;
  meta?: TMeta;
  totalCount?: number;
}

interface UsePagedScreenLoadOptions<TItem, TMeta> {
  requestKey: string;
  initialMeta: TMeta;
  getItemKey: (item: TItem) => string | number;
  formatError?: (error: unknown) => string;
  onLoadMoreError?: (error: unknown) => void;
  deferUntilInteractions?: boolean;
  deferDelayMs?: number;
  minSkeletonDurationMs?: number;
  /** Delays showing skeleton on cold loads so fast queries (<= delay) never flash grey placeholders. */
  skeletonShowDelayMs?: number;
  enabled?: boolean;
  /** Optional external mutation version; cache hits silently revalidate only when this version changes. */
  cacheVersion?: number;
}

export function computeRemainingSkeletonMs(
  startedAtMs: number,
  nowMs: number,
  minSkeletonDurationMs?: number,
): number {
  if (!minSkeletonDurationMs || !Number.isFinite(minSkeletonDurationMs) || minSkeletonDurationMs <= 0) {
    return 0;
  }
  const elapsed = Math.max(0, nowMs - startedAtMs);
  return Math.max(0, Math.ceil(minSkeletonDurationMs - elapsed));
}

interface PagedScreenData<TItem, TMeta> {
  requestKey: string;
  items: TItem[];
  hasMore: boolean;
  meta: TMeta;
  totalCount?: number;
  cacheVersion?: number;
}

const MAX_PAGED_SCREEN_CACHE_ENTRIES = 24;
const pagedScreenCache = new Map<string, PagedScreenData<unknown, unknown>>();

function peekPagedScreenCacheEntry<TItem, TMeta>(key: string): PagedScreenData<TItem, TMeta> | undefined {
  return pagedScreenCache.get(key) as PagedScreenData<TItem, TMeta> | undefined;
}

function touchPagedScreenCacheEntry(key: string): void {
  const entry = pagedScreenCache.get(key);
  if (entry !== undefined) {
    pagedScreenCache.delete(key);
    pagedScreenCache.set(key, entry);
  }
}

function getPagedScreenCacheEntry<TItem, TMeta>(key: string): PagedScreenData<TItem, TMeta> | undefined {
  const entry = peekPagedScreenCacheEntry<TItem, TMeta>(key);
  touchPagedScreenCacheEntry(key);
  return entry;
}

function setPagedScreenCacheEntry<TItem, TMeta>(key: string, value: PagedScreenData<TItem, TMeta>): void {
  if (pagedScreenCache.has(key)) {
    pagedScreenCache.delete(key);
  }
  pagedScreenCache.set(key, value);
  while (pagedScreenCache.size > MAX_PAGED_SCREEN_CACHE_ENTRIES) {
    const oldestKey = pagedScreenCache.keys().next().value;
    if (oldestKey === undefined) {
      break;
    }
    pagedScreenCache.delete(oldestKey);
  }
}

export function clearPagedScreenCache(predicate?: (key: string) => boolean): void {
  if (!predicate) {
    pagedScreenCache.clear();
    return;
  }
  for (const key of Array.from(pagedScreenCache.keys())) {
    if (predicate(key)) {
      pagedScreenCache.delete(key);
    }
  }
}

registerPersonalSessionCleanup('pagedScreenCache', () => {
  clearPagedScreenCache((key) => key.startsWith('personal::') || key.includes('"personal"'));
});

export function usePagedScreenLoad<TItem, TMeta>(
  loader: (offset: number, meta: TMeta) => Promise<PagedLoadResult<TItem, TMeta>>,
  options: UsePagedScreenLoadOptions<TItem, TMeta>
) {
  const loaderRef = useRef(loader);
  const optionsRef = useRef(options);
  const gateRef = useRef(createPagedRequestGate(options.requestKey));
  const isMountedRef = useRef(true);
  const loadingMoreRef = useRef(false);
  const enabled = options.enabled ?? true;
  const [reloadKey, setReloadKey] = useState(0);
  const lastReloadKeyRef = useRef(0);
  // peek without LRU-touch on render; touch in effect only
  const [data, setData] = useState<PagedScreenData<TItem, TMeta>>(() => {
    const cached = peekPagedScreenCacheEntry<TItem, TMeta>(options.requestKey);
    if (cached) {
      touchPagedScreenCacheEntry(options.requestKey);
      return cached;
    }
    return {
      requestKey: options.requestKey,
      items: [],
      hasMore: false,
      meta: options.initialMeta,
    };
  });
  const dataRef = useRef(data);
  const [isLoading, setIsLoading] = useState(!peekPagedScreenCacheEntry(options.requestKey));
  const isLoadingRef = useRef(isLoading);
  isLoadingRef.current = isLoading;
  const [skeletonRevealed, setSkeletonRevealed] = useState(
    () => !peekPagedScreenCacheEntry(options.requestKey) && !(options.skeletonShowDelayMs && options.skeletonShowDelayMs > 0),
  );
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [pageZeroVersion, setPageZeroVersion] = useState(0);

  loaderRef.current = loader;
  optionsRef.current = options;
  gateRef.current.syncRequestKey(options.requestKey);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      gateRef.current.invalidate();
    };
  }, []);

  useEffect(() => {
    const gate = gateRef.current;
    gate.syncRequestKey(options.requestKey);
    if (!enabled) {
      gate.invalidate();
      loadingMoreRef.current = false;
      setIsLoadingMore(false);
      setIsLoading(true);
      setErrorMessage(null);
      const pendingData: PagedScreenData<TItem, TMeta> = {
        requestKey: options.requestKey,
        items: [],
        hasMore: false,
        meta: optionsRef.current.initialMeta,
      };
      dataRef.current = pendingData;
      setData(pendingData);
      return;
    }
    const request = gate.beginRequest();
    const isExplicitReload = reloadKey !== lastReloadKeyRef.current;
    lastReloadKeyRef.current = reloadKey;
    loadingMoreRef.current = false;
    setIsLoadingMore(false);
    setErrorMessage(null);
    const currentCached = getPagedScreenCacheEntry<TItem, TMeta>(options.requestKey);
    const skeletonShowDelayMs = Math.max(0, optionsRef.current.skeletonShowDelayMs ?? 0);
    let skeletonRevealTimer: ReturnType<typeof setTimeout> | null = null;
    if (currentCached) {
      if (dataRef.current !== currentCached) {
        dataRef.current = currentCached;
        setData(currentCached);
      }
      setIsLoading(false);
      setSkeletonRevealed(false);
      // Skip redundant page-0 SQLite reload on cache hit when cacheVersion is unchanged and not explicitly reloaded.
      const currentVersion = optionsRef.current.cacheVersion;
      const isVersionFresh =
        currentVersion === undefined || currentCached.cacheVersion === currentVersion;
      if (!isExplicitReload && isVersionFresh) {
        return () => {
          gate.invalidate();
        };
      }
    } else {
      setIsLoading(true);
      if (skeletonShowDelayMs > 0) {
        setSkeletonRevealed(false);
        skeletonRevealTimer = setTimeout(() => {
          skeletonRevealTimer = null;
          if (isMountedRef.current && gate.isCurrent(request)) {
            perfRecordBackNavSkeleton(options.requestKey);
            setSkeletonRevealed(true);
          }
        }, skeletonShowDelayMs);
      } else {
        perfRecordBackNavSkeleton(options.requestKey);
        setSkeletonRevealed(true);
      }
      const resetData: PagedScreenData<TItem, TMeta> = {
        requestKey: options.requestKey,
        items: [],
        hasMore: false,
        meta: optionsRef.current.initialMeta,
      };
      dataRef.current = resetData;
      setData(resetData);
    }

    let interactionHandle: ReturnType<typeof InteractionManager.runAfterInteractions> | null = null;
    let deferTimer: ReturnType<typeof setTimeout> | null = null;
    let skeletonTimer: ReturnType<typeof setTimeout> | null = null;
    let cancelPendingWait: (() => void) | null = null;
    const isColdLoad = !currentCached;
    const coldLoadStartedAt = Date.now();
    const deferDelayMs = Math.max(0, optionsRef.current.deferDelayMs ?? 0);
    const minSkeletonDurationMs = Math.max(0, optionsRef.current.minSkeletonDurationMs ?? 0);

    const run = async () => {
      try {
        perfRecordBackNavQuery(`paged:${options.requestKey.slice(0, 48)}`);
        let next: PagedLoadResult<TItem, TMeta>;
        if (optionsRef.current.deferUntilInteractions) {
          next = await new Promise<PagedLoadResult<TItem, TMeta>>((resolve, reject) => {
            cancelPendingWait = () => reject(new Error('cancelled'));
            interactionHandle = InteractionManager.runAfterInteractions(() => {
              if (!isMountedRef.current || !gate.isCurrent(request)) {
                cancelPendingWait = null;
                reject(new Error('cancelled'));
                return;
              }
              const invokeLoader = () => {
                cancelPendingWait = null;
                if (!isMountedRef.current || !gate.isCurrent(request)) {
                  reject(new Error('cancelled'));
                  return;
                }
                loaderRef.current(0, optionsRef.current.initialMeta).then(resolve).catch(reject);
              };
              if (isColdLoad && deferDelayMs > 0) {
                deferTimer = setTimeout(() => {
                  deferTimer = null;
                  invokeLoader();
                }, deferDelayMs);
              } else {
                invokeLoader();
              }
            });
          });
        } else if (isColdLoad && deferDelayMs > 0) {
          await new Promise<void>((resolve, reject) => {
            cancelPendingWait = () => reject(new Error('cancelled'));
            deferTimer = setTimeout(() => {
              deferTimer = null;
              cancelPendingWait = null;
              resolve();
            }, deferDelayMs);
          });
          if (!isMountedRef.current || !gate.isCurrent(request)) {
            return;
          }
          next = await loaderRef.current(0, optionsRef.current.initialMeta);
        } else {
          next = await loaderRef.current(0, optionsRef.current.initialMeta);
        }
        if (!isMountedRef.current || !gate.isCurrent(request)) {
          return;
        }
        if (isColdLoad && minSkeletonDurationMs > 0) {
          const remainingMs = computeRemainingSkeletonMs(coldLoadStartedAt, Date.now(), minSkeletonDurationMs);
          if (remainingMs > 0) {
            await new Promise<void>((resolve, reject) => {
              cancelPendingWait = () => reject(new Error('cancelled'));
              skeletonTimer = setTimeout(() => {
                skeletonTimer = null;
                cancelPendingWait = null;
                resolve();
              }, remainingMs);
            });
            if (!isMountedRef.current || !gate.isCurrent(request)) {
              return;
            }
          }
        }
        const nextData: PagedScreenData<TItem, TMeta> = {
          requestKey: request.requestKey,
          items: next.items,
          hasMore: next.hasMore,
          meta: next.meta ?? optionsRef.current.initialMeta,
          totalCount: next.totalCount,
          cacheVersion: optionsRef.current.cacheVersion,
        };
        dataRef.current = nextData;
        setPagedScreenCacheEntry(request.requestKey, nextData);
        setData(nextData);
        setPageZeroVersion((v) => v + 1);
      } catch (error) {
        if (error instanceof Error && error.message === 'cancelled') {
          return;
        }
        if (!isMountedRef.current || !gate.isCurrent(request)) {
          return;
        }
        console.error(error);
        const formatError = optionsRef.current.formatError;
        setErrorMessage(
          formatError
            ? formatError(error)
            : error instanceof Error
              ? error.message
              : '未知错误'
        );
      } finally {
        if (skeletonRevealTimer !== null) {
          clearTimeout(skeletonRevealTimer);
          skeletonRevealTimer = null;
        }
        if (isMountedRef.current && gate.isCurrent(request)) {
          setIsLoading(false);
          setSkeletonRevealed(false);
        }
      }
    };

    void run();
    return () => {
      interactionHandle?.cancel();
      if (deferTimer !== null) {
        clearTimeout(deferTimer);
      }
      if (skeletonTimer !== null) {
        clearTimeout(skeletonTimer);
      }
      if (skeletonRevealTimer !== null) {
        clearTimeout(skeletonRevealTimer);
      }
      if (cancelPendingWait) {
        const cancel = cancelPendingWait;
        cancelPendingWait = null;
        cancel();
      }
      gate.invalidate();
    };
  }, [enabled, options.requestKey, reloadKey]);

  const loadMore = useCallback(() => {
    const currentOptions = optionsRef.current;
    const currentData = dataRef.current;
    if (
      !(currentOptions.enabled ?? true) ||
      loadingMoreRef.current ||
      isLoadingRef.current ||
      currentData.requestKey !== currentOptions.requestKey ||
      !currentData.hasMore
    ) {
      return;
    }

    loadingMoreRef.current = true;
    setIsLoadingMore(true);
    const gate = gateRef.current;
    const request = gate.beginRequest();

    void (async () => {
      try {
        const next = await loaderRef.current(currentData.items.length, currentData.meta);
        if (!isMountedRef.current || !gate.isCurrent(request)) {
          return;
        }
        setData((latest) => {
          if (latest.requestKey !== request.requestKey) {
            return latest;
          }
          const existingKeys = new Set(latest.items.map(currentOptions.getItemKey));
          const appended = next.items.filter((item) => !existingKeys.has(currentOptions.getItemKey(item)));
          const merged = {
            ...latest,
            items: [...latest.items, ...appended],
            hasMore: next.hasMore,
            meta: next.meta ?? latest.meta,
            cacheVersion: optionsRef.current.cacheVersion,
          };
          dataRef.current = merged;
          setPagedScreenCacheEntry(request.requestKey, merged);
          return merged;
        });
      } catch (error) {
        if (isMountedRef.current && gate.isCurrent(request)) {
          currentOptions.onLoadMoreError?.(error);
        }
      } finally {
        if (isMountedRef.current && gate.isCurrent(request)) {
          loadingMoreRef.current = false;
          setIsLoadingMore(false);
        }
      }
    })();
  }, []);

  const reload = useCallback(() => {
    gateRef.current.invalidate();
    loadingMoreRef.current = false;
    setReloadKey((current) => current + 1);
  }, []);

  const isCurrentRequest = data.requestKey === options.requestKey;
  const effectiveLoading = !enabled || isCurrentRequest ? isLoading : true;
  const effectiveShowSkeleton =
    effectiveLoading &&
    (options.skeletonShowDelayMs && options.skeletonShowDelayMs > 0 ? skeletonRevealed : true);
  return {
    items: isCurrentRequest ? data.items : [],
    hasMore: isCurrentRequest ? data.hasMore : false,
    meta: isCurrentRequest ? data.meta : options.initialMeta,
    totalCount: isCurrentRequest ? data.totalCount : undefined,
    isLoading: effectiveLoading,
    showSkeleton: effectiveShowSkeleton,
    isLoadingMore: isCurrentRequest ? isLoadingMore : false,
    errorMessage: !enabled ? null : isCurrentRequest ? errorMessage : null,
    pageZeroVersion,
    loadMore,
    reload,
    setData,
  };
}
