import { InteractionManager } from 'react-native';
import { useCallback, useEffect, useRef, useState, type DependencyList, type SetStateAction } from 'react';

import { createPagedRequestGate } from './pagedRequestGate';

interface UseScreenLoadOptions<T> {
  formatError?: (error: unknown) => string;
  initialData?: T;
  deferUntilInteractions?: boolean;
  keepPreviousData?: boolean;
  enabled?: boolean;
}

const MAX_SCREEN_DATA_CACHE_ENTRIES = 32;
const screenDataCache = new Map<string, unknown>();

function peekScreenDataCacheEntry<T>(key: string): T | undefined {
  return screenDataCache.get(key) as T | undefined;
}

function touchScreenDataCacheEntry(key: string): void {
  const entry = screenDataCache.get(key);
  if (entry !== undefined) {
    screenDataCache.delete(key);
    screenDataCache.set(key, entry);
  }
}

function setScreenDataCacheEntry<T>(key: string, value: T): void {
  if (screenDataCache.has(key)) {
    screenDataCache.delete(key);
  }
  screenDataCache.set(key, value);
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
  const initialDataRef = useRef(options?.initialData);
  const currentCacheKey = JSON.stringify(deps);
  const cacheKeyRef = useRef(currentCacheKey);
  const lastAppliedCacheKeyRef = useRef(currentCacheKey);

  const [state, setState] = useState<{ cacheKey: string; value: T | undefined }>(() => {
    const cached = peekScreenDataCacheEntry<T>(currentCacheKey);
    if (cached !== undefined) {
      touchScreenDataCacheEntry(currentCacheKey);
      return { cacheKey: currentCacheKey, value: cached };
    }
    return { cacheKey: currentCacheKey, value: options?.initialData };
  });
  const [isLoading, setIsLoading] = useState(() => enabled && peekScreenDataCacheEntry(currentCacheKey) === undefined);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  // Keep refs in sync every render (plain ref assignments only).
  loaderRef.current = loader;
  formatErrorRef.current = options?.formatError;
  deferUntilInteractionsRef.current = options?.deferUntilInteractions;
  keepPreviousDataRef.current = options?.keepPreviousData;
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
    const keepPreviousData = keepPreviousDataRef.current;
    const cachedNow = peekScreenDataCacheEntry<T>(cacheKey);
    const keyChanged = lastAppliedCacheKeyRef.current !== cacheKey;

    if (!enabled) {
      requestGateRef.current.invalidate();
      if (keyChanged) {
        lastAppliedCacheKeyRef.current = cacheKey;
        setState({
          cacheKey,
          value: cachedNow !== undefined ? cachedNow : initialDataRef.current,
        });
      }
      setIsLoading(false);
      setErrorMessage(null);
      return;
    }

    lastAppliedCacheKeyRef.current = cacheKey;
    const request = requestGateRef.current.beginRequest();

    if (cachedNow === undefined) {
      if (!keepPreviousData) {
        setState({ cacheKey, value: initialDataRef.current });
      }
      setIsLoading(true);
    } else {
      touchScreenDataCacheEntry(cacheKey);
      setState({ cacheKey, value: cachedNow });
      setIsLoading(false);
    }
    setErrorMessage(null);

    let interactionHandle: ReturnType<typeof InteractionManager.runAfterInteractions> | null = null;

    const run = async () => {
      try {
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
          setScreenDataCacheEntry(cacheKey, nextData);
          setState({ cacheKey, value: nextData });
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
  }, [enabled, reloadKey, ...deps]);

  const reload = useCallback(() => {
    setReloadKey((current) => current + 1);
  }, []);

  const setData = useCallback((updater: SetStateAction<T | undefined>) => {
    setState((prev) => {
      const activeKey = cacheKeyRef.current;
      const baseValue = prev.cacheKey === activeKey ? prev.value : initialDataRef.current;
      const next =
        typeof updater === 'function'
          ? (updater as (prevState: T | undefined) => T | undefined)(baseValue)
          : updater;
      return { cacheKey: activeKey, value: next };
    });
  }, []);

  const mutateData = useCallback((updater: T | ((prev: T | undefined) => T)) => {
    setState((prev) => {
      const activeKey = cacheKeyRef.current;
      const baseValue = prev.cacheKey === activeKey ? prev.value : initialDataRef.current;
      const next = typeof updater === 'function' ? (updater as (prevVal: T | undefined) => T)(baseValue) : updater;
      setScreenDataCacheEntry(activeKey, next);
      return { cacheKey: activeKey, value: next };
    });
  }, []);

  const isCurrentKey = state.cacheKey === currentCacheKey;
  const cachedOnRender = !isCurrentKey ? peekScreenDataCacheEntry<T>(currentCacheKey) : undefined;
  const effectiveData = isCurrentKey
    ? state.value
    : cachedOnRender !== undefined
      ? cachedOnRender
      : options?.keepPreviousData
        ? state.value
        : options?.initialData;
  const effectiveLoading = !enabled
    ? false
    : isCurrentKey
      ? isLoading
      : cachedOnRender === undefined;

  return {
    data: effectiveData,
    isLoading: effectiveLoading,
    errorMessage: !enabled ? null : isCurrentKey ? errorMessage : null,
    reload,
    setData,
    mutateData,
  };
}
