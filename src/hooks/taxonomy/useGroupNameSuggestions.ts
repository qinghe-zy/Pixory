import { useCallback, useEffect, useState } from 'react';

import { isDatabaseSpaceActive, type PixorySpace } from '../../database';
import {
  loadGroupNameSuggestionCatalog,
  subscribeTaxonomyChanged,
  type GroupNameSuggestionCatalog,
} from '../../taxonomy';

const EMPTY_GROUP_NAME_CATALOG: GroupNameSuggestionCatalog = {
  currentIpGroups: [],
  otherIpNameStats: [],
};

export interface UseGroupNameSuggestionsOptions {
  ipId?: number | null;
  excludeGroupId?: number | null;
  enabled?: boolean;
  refreshToken?: number;
}

export function useGroupNameSuggestions(
  space: PixorySpace,
  options?: UseGroupNameSuggestionsOptions
): {
  catalog: GroupNameSuggestionCatalog;
  isLoading: boolean;
  reload: () => void;
} {
  const ipId = options?.ipId ?? null;
  const excludeGroupId = options?.excludeGroupId ?? null;
  const enabled = options?.enabled ?? true;
  const refreshToken = options?.refreshToken ?? 0;
  const scopeKey = `${space}:${ipId ?? 'all'}:${excludeGroupId ?? 'none'}`;

  const [state, setState] = useState<{ scopeKey: string; catalog: GroupNameSuggestionCatalog }>({
    scopeKey,
    catalog: EMPTY_GROUP_NAME_CATALOG,
  });
  const [isLoading, setIsLoading] = useState(false);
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
      setState({ scopeKey, catalog: EMPTY_GROUP_NAME_CATALOG });
      setIsLoading(false);
      return undefined;
    }
    if (
      space === 'personal' &&
      typeof isDatabaseSpaceActive === 'function' &&
      !isDatabaseSpaceActive('personal')
    ) {
      setState({ scopeKey, catalog: EMPTY_GROUP_NAME_CATALOG });
      setIsLoading(false);
      return undefined;
    }

    let isMounted = true;
    setState((prev) =>
      prev.scopeKey === scopeKey ? prev : { scopeKey, catalog: EMPTY_GROUP_NAME_CATALOG }
    );
    setIsLoading(true);

    void loadGroupNameSuggestionCatalog(space, ipId, excludeGroupId)
      .then((nextCatalog) => {
        if (isMounted) {
          setState({ scopeKey, catalog: nextCatalog });
        }
      })
      .catch(() => {
        if (isMounted) {
          setState({ scopeKey, catalog: EMPTY_GROUP_NAME_CATALOG });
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
  }, [enabled, excludeGroupId, ipId, nonce, refreshToken, scopeKey, space]);

  const isSynced = state.scopeKey === scopeKey;
  return {
    catalog: isSynced ? state.catalog : EMPTY_GROUP_NAME_CATALOG,
    isLoading: enabled && (!isSynced || isLoading),
    reload,
  };
}
