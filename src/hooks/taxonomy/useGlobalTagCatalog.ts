import { useCallback, useEffect, useState } from 'react';

import { isDatabaseSpaceActive, type PixorySpace } from '../../database';
import {
  loadGlobalTagCatalog,
  subscribeTaxonomyChanged,
  type GlobalTagCatalog,
} from '../../taxonomy';

const EMPTY_TAG_CATALOG: GlobalTagCatalog = {
  allTags: [],
  ipFrequentTags: [],
  recentTags: [],
};

export interface UseGlobalTagCatalogOptions {
  ipId?: number | null;
  enabled?: boolean;
  refreshToken?: number;
}

export function useGlobalTagCatalog(
  space: PixorySpace,
  options?: UseGlobalTagCatalogOptions
): {
  catalog: GlobalTagCatalog;
  isLoading: boolean;
  errorMessage: string | null;
  reload: () => void;
} {
  const ipId = options?.ipId ?? null;
  const enabled = options?.enabled ?? true;
  const refreshToken = options?.refreshToken ?? 0;
  const scopeKey = `${space}:${ipId ?? 'all'}`;

  const [state, setState] = useState<{ scopeKey: string; catalog: GlobalTagCatalog }>({
    scopeKey,
    catalog: EMPTY_TAG_CATALOG,
  });
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  const reload = useCallback(() => {
    setNonce((current) => current + 1);
  }, []);

  useEffect(() => {
    if (!enabled) {
      return undefined;
    }
    return subscribeTaxonomyChanged(space, (domain) => {
      if (domain === 'tags' || domain === 'all') {
        setNonce((current) => current + 1);
      }
    });
  }, [enabled, space]);

  useEffect(() => {
    if (!enabled) {
      setState({ scopeKey, catalog: EMPTY_TAG_CATALOG });
      setIsLoading(false);
      setErrorMessage(null);
      return undefined;
    }
    if (
      space === 'personal' &&
      typeof isDatabaseSpaceActive === 'function' &&
      !isDatabaseSpaceActive('personal')
    ) {
      setState({ scopeKey, catalog: EMPTY_TAG_CATALOG });
      setIsLoading(false);
      setErrorMessage(null);
      return undefined;
    }

    let isMounted = true;
    setState((prev) =>
      prev.scopeKey === scopeKey ? prev : { scopeKey, catalog: EMPTY_TAG_CATALOG }
    );
    setIsLoading(true);
    setErrorMessage(null);

    void loadGlobalTagCatalog(space, { ipId })
      .then((nextCatalog) => {
        if (isMounted) {
          setState({ scopeKey, catalog: nextCatalog });
        }
      })
      .catch((error) => {
        if (isMounted) {
          setState({ scopeKey, catalog: EMPTY_TAG_CATALOG });
          setErrorMessage(error instanceof Error ? error.message : '读取标签库失败');
        }
      })
      .finally(() => {
        if (isMounted) {
          setIsLoading(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, [enabled, ipId, nonce, refreshToken, scopeKey, space]);

  const isSynced = state.scopeKey === scopeKey;
  return {
    catalog: isSynced ? state.catalog : EMPTY_TAG_CATALOG,
    isLoading: enabled && (!isSynced || isLoading),
    errorMessage: enabled && isSynced ? errorMessage : null,
    reload,
  };
}
