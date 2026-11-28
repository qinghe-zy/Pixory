import { useCallback, useEffect, useState } from 'react';

import { isDatabaseSpaceActive, type PixorySpace } from '../../database';
import {
  composeGroupCategoryCatalog,
  loadGroupCategoryCatalog,
  subscribeTaxonomyChanged,
  type GroupCategoryCatalog,
} from '../../taxonomy';

const INITIAL_CATEGORY_CATALOG: GroupCategoryCatalog = composeGroupCategoryCatalog([]);

export interface UseGroupCategoryCatalogOptions {
  enabled?: boolean;
  refreshToken?: number;
}

export function useGroupCategoryCatalog(
  space: PixorySpace,
  options?: UseGroupCategoryCatalogOptions
): {
  catalog: GroupCategoryCatalog;
  isLoading: boolean;
  errorMessage: string | null;
  reload: () => void;
} {
  const enabled = options?.enabled ?? true;
  const refreshToken = options?.refreshToken ?? 0;

  const [state, setState] = useState<{ space: PixorySpace; catalog: GroupCategoryCatalog }>({
    space,
    catalog: INITIAL_CATEGORY_CATALOG,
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
      if (domain === 'groups' || domain === 'all') {
        setNonce((current) => current + 1);
      }
    });
  }, [enabled, space]);

  useEffect(() => {
    if (!enabled) {
      setState({ space, catalog: INITIAL_CATEGORY_CATALOG });
      setIsLoading(false);
      setErrorMessage(null);
      return undefined;
    }
    if (
      space === 'personal' &&
      typeof isDatabaseSpaceActive === 'function' &&
      !isDatabaseSpaceActive('personal')
    ) {
      setState({ space, catalog: INITIAL_CATEGORY_CATALOG });
      setIsLoading(false);
      setErrorMessage(null);
      return undefined;
    }

    let isMounted = true;
    setState((prev) =>
      prev.space === space ? prev : { space, catalog: INITIAL_CATEGORY_CATALOG }
    );
    setIsLoading(true);
    setErrorMessage(null);

    void loadGroupCategoryCatalog(space)
      .then((nextCatalog) => {
        if (isMounted) {
          setState({ space, catalog: nextCatalog });
        }
      })
      .catch((error) => {
        if (isMounted) {
          setState({ space, catalog: INITIAL_CATEGORY_CATALOG });
          setErrorMessage(error instanceof Error ? error.message : '读取分组分类失败');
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
  }, [enabled, nonce, refreshToken, space]);

  const isSynced = state.space === space;
  return {
    catalog: isSynced ? state.catalog : INITIAL_CATEGORY_CATALOG,
    isLoading: enabled && (!isSynced || isLoading),
    errorMessage: enabled && isSynced ? errorMessage : null,
    reload,
  };
}
