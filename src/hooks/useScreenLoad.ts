import { InteractionManager } from 'react-native';
import { useCallback, useEffect, useRef, useState, type DependencyList, type SetStateAction } from 'react';

import { registerPersonalSessionCleanup } from '../services/personalSessionCleanup';
import { perfRecordBackNavQuery } from '../utils/perfMetrics';
import { createPagedRequestGate } from './pagedRequestGate';

interface UseScreenLoadOptions<T> {
  formatError?: (error: unknown) => string;
  initialData?: T;
  deferUntilInteractions?: boolean;
  keepPreviousData?: boolean;
  /** Space/scope guard: `keepPreviousData` only keeps data within the same `scopeKey` (prevents cross-space bleed). */
  scopeKey?: string;
  /** Optional external mutation version; cache hits skip redundant SQLite reloads when unchanged. */
  cacheVersion?: number;
  enabled?: boolean;
}

interface ScreenCacheEntry {
  value: unknown;
  cacheVersion?: number;
}

const MAX_SCREEN_DATA_CACHE_ENTRIES = 32;
const screenDataCache = new Map<string, ScreenCacheEntry>();

function peekScreenDataCacheEntry<T>(key: string): { value: T; cacheVersion?: number } | undefined {
  return screenDataCache.get(key) as { value: T; cacheVersion?: number } | undefined;
}

function touchScreenDataCacheEntry(key: string): void {
  const entry = screenDataCache.get(key);
  if (entry !== undefined) {
    screenDataCache.delete(key);
    screenDataCache.set(key, entry);
  }
}

function setScreenDataCacheEntry<T>(key: string, value: T, cacheVersion?: number): void {
  if (screenDataCache.has(key)) {
    screenDataCache.delete(key);
  }
  screenDataCache.set(key, { value, cacheVersion });
  while (screenDataCache.size > MAX_SCREEN_DATA_CACHE_ENTRIES) {
    const oldestKey = screenDataCache.keys().next().value;
    if (oldestKey === undefined) {
      break;
    }
    screenDataCache.delete(oldestKey);
  }
}

export function clearScreenLoadCache(predicate?: (key: string) => boolean): void {
  if (!predicate) {
    screenDataCache.clear();
    return;
  }
  for (const key of Array.from(screenDataCache.keys())) {
    if (predicate(key)) {
      screenDataCache.delete(key);
    }
  }
}

/** @internal Exposed for privacy/policy tests. */
export function hasPersonalScreenLoadCacheEntries(): boolean {
  for (const key of screenDataCache.keys()) {
    if (key.startsWith('personal::') || key.includes('"personal"')) {
      return true;
    }
  }
  return false;
}

registerPersonalSessionCleanup('screenLoadCache', () => {
  clearScreenLoadCache((key) => key.startsWith('personal::') || key.includes('"personal"'));
});

export function useScreenLoad<T>(
  loader: () => Promise<T>,
  deps: DependencyList,
  options?: UseScreenLoadOptions<T>
) {
  const isMountedRef = useRef(true);
  const requestGateRef = useRef(createPagedRequestGate('screen-load'));
  const enabled = options?.enabled ?? true;
  const loaderRef = useRef(loader);
  const formatErrorRef = useRef(options?.formatError);
  const deferUntilInteractionsRef = useRef(options?.deferUntilInteractions);
  const keepPreviousDataRef = useRef(options?.keepPreviousData);
  const scopeKeyRef = useRef(options?.scopeKey);
  const cacheVersionRef = useRef(options?.cacheVersion);
  const initialDataRef = useRef(options?.initialData);
  const currentCacheKey = JSON.stringify(deps);
  const currentScopeKey = options?.scopeKey;
  const cacheKeyRef = useRef(currentCacheKey);
  const lastAppliedCacheKeyRef = useRef(currentCacheKey);
  const lastAppliedScopeKeyRef = useRef(currentScopeKey);
  const lastReloadKeyRef = useRef(0);

  const [state, setState] = useState<{ cacheKey: string; scopeKey?: string; value: T | undefined }>(() => {
    const cached = peekScreenDataCacheEntry<T>(currentCacheKey);
    if (cached !== undefined) {
      touchScreenDataCacheEntry(currentCacheKey);
      return { cacheKey: currentCacheKey, scopeKey: currentScopeKey, value: cached.value };
    }
    return { cacheKey: currentCacheKey, scopeKey: currentScopeKey, value: options?.initialData };
  });
  const hasStateValueRef = useRef(state.value !== undefined);
  hasStateValueRef.current = state.value !== undefined;
  const [isLoading, setIsLoading] = useState(() => enabled && peekScreenDataCacheEntry(currentCacheKey) === undefined);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  // Keep refs in sync every render (plain ref assignments only).
  loaderRef.current = loader;
  formatErrorRef.current = options?.formatError;
  deferUntilInteractionsRef.current = options?.deferUntilInteractions;
  keepPreviousDataRef.current = options?.keepPreviousData;
  scopeKeyRef.current = options?.scopeKey;
  cacheVersionRef.current = options?.cacheVersion;
  initialDataRef.current = options?.initialData;
  cacheKeyRef.current = currentCacheKey;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      requestGateRef.current.invalidate();
    };
  }, []);

  useEffect(() => {
    const cacheKey = cacheKeyRef.current;
    const scopeKey = scopeKeyRef.current;
    const keepPreviousData = keepPreviousDataRef.current;
    const targetCacheVersion = cacheVersionRef.current;
    const cachedNow = peekScreenDataCacheEntry<T>(cacheKey);
    const keyChanged = lastAppliedCacheKeyRef.current !== cacheKey;
    const isExplicitReload = reloadKey !== lastReloadKeyRef.current;
    lastReloadKeyRef.current = reloadKey;

    if (!enabled) {
      requestGateRef.current.invalidate();
      if (keyChanged) {
        lastAppliedCacheKeyRef.current = cacheKey;
        setState({
          cacheKey,
          scopeKey,
          value: cachedNow !== undefined ? cachedNow.value : initialDataRef.current,
        });
      }
      setIsLoading(false);
      setErrorMessage(null);
      return;
    }

    const prevScopeKey = lastAppliedScopeKeyRef.current;
    lastAppliedCacheKeyRef.current = cacheKey;
    lastAppliedScopeKeyRef.current = scopeKey;
    const request = requestGateRef.current.beginRequest();

    if (cachedNow === undefined) {
      const sameScope = scopeKey === undefined || prevScopeKey === scopeKey;
      const canKeepPrev = Boolean(keepPreviousData && sameScope && hasStateValueRef.current);
      setState((prev) => {
        const prevSameScope = scopeKey === undefined || prev.scopeKey === scopeKey;
        if (keepPreviousData && prevSameScope && prev.value !== undefined) {
          return prev;
        }
        return { cacheKey, scopeKey, value: initialDataRef.current };
      });
      setIsLoading(!canKeepPrev);
    } else {
      touchScreenDataCacheEntry(cacheKey);
      setState({ cacheKey, scopeKey, value: cachedNow.value });
      setIsLoading(false);
      // Skip redundant SQLite reload on fresh cache hit when cacheVersion matches and not explicitly reloaded.
      const isVersionFresh =
        targetCacheVersion !== undefined && cachedNow.cacheVersion === targetCacheVersion;
      if (!isExplicitReload && isVersionFresh) {
        setErrorMessage(null);
        return () => {
          requestGateRef.current.invalidate();
        };
      }
    }
    setErrorMessage(null);

    let interactionHandle: ReturnType<typeof InteractionManager.runAfterInteractions> | null = null;

    const run = async () => {
      try {
        perfRecordBackNavQuery(`screen:${cacheKey.slice(0, 48)}`);
        let nextData: T;
        if (deferUntilInteractionsRef.current) {
          nextData = await new Promise<T>((resolve, reject) => {
            interactionHandle = InteractionManager.runAfterInteractions(() => {
              if (!isMountedRef.current || !requestGateRef.current.isCurrent(request)) {
                reject(new Error('cancelled'));
                return;
              }
              loaderRef.current().then(resolve).catch(reject);
            });
          });
        } else {
          nextData = await loaderRef.current();
        }
        if (isMountedRef.current && requestGateRef.current.isCurrent(request)) {
          setScreenDataCacheEntry(cacheKey, nextData, targetCacheVersion);
          setState({ cacheKey, scopeKey, value: nextData });
        }
      } catch (error) {
        if (error instanceof Error && error.message === 'cancelled') {
          return;
        }
        if (isMountedRef.current && requestGateRef.current.isCurrent(request)) {
          console.error(error);
          const message = formatErrorRef.current
            ? formatErrorRef.current(error)
            : error instanceof Error
              ? error.message
              : '未知错误';
          setErrorMessage(message);
        }
      } finally {
        if (isMountedRef.current && requestGateRef.current.isCurrent(request)) {
          setIsLoading(false);
        }
      }
    };

    void run();

    return () => {
      interactionHandle?.cancel();
      requestGateRef.current.invalidate();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, reloadKey, options?.cacheVersion, ...deps]);

  const reload = useCallback(() => {
    setReloadKey((current) => current + 1);
  }, []);

  const setData = useCallback((updater: SetStateAction<T | undefined>) => {
    setState((prev) => {
      const activeKey = cacheKeyRef.current;
      const activeScope = scopeKeyRef.current;
      const baseValue = prev.cacheKey === activeKey ? prev.value : initialDataRef.current;
      const next =
        typeof updater === 'function'
          ? (updater as (prevState: T | undefined) => T | undefined)(baseValue)
          : updater;
      return { cacheKey: activeKey, scopeKey: activeScope, value: next };
    });
  }, []);

  const mutateData = useCallback((updater: T | ((prev: T | undefined) => T)) => {
    setState((prev) => {
      const activeKey = cacheKeyRef.current;
      const activeScope = scopeKeyRef.current;
      const baseValue = prev.cacheKey === activeKey ? prev.value : initialDataRef.current;
      const next = typeof updater === 'function' ? (updater as (prevVal: T | undefined) => T)(baseValue) : updater;
      setScreenDataCacheEntry(activeKey, next, cacheVersionRef.current);
      return { cacheKey: activeKey, scopeKey: activeScope, value: next };
    });
  }, []);

  const isCurrentKey = state.cacheKey === currentCacheKey;
  const cachedOnRender = !isCurrentKey ? peekScreenDataCacheEntry<T>(currentCacheKey) : undefined;
  const sameScopeForKeepPrevious = currentScopeKey === undefined || state.scopeKey === currentScopeKey;
  const canKeepPrevious = Boolean(options?.keepPreviousData && sameScopeForKeepPrevious && state.value !== undefined);
  const effectiveData = isCurrentKey
    ? state.value
    : cachedOnRender !== undefined
      ? cachedOnRender.value
      : canKeepPrevious
        ? state.value
        : options?.initialData;
  const effectiveLoading = !enabled
    ? false
    : isCurrentKey
      ? isLoading
      : cachedOnRender === undefined && !canKeepPrevious;

  return {
    data: effectiveData,
    isLoading: effectiveLoading,
    errorMessage: !enabled ? null : isCurrentKey ? errorMessage : null,
    reload,
    setData,
    mutateData,
  };
}
