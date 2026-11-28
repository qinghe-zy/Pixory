import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { InteractionManager } from 'react-native';

import {
  groupRepository,
  ipRepository,
  isDatabaseSpaceActive,
  runWithDatabaseSpace,
  tagRepository,
  type GroupWithIpNameRecord,
  type IpRecord,
  type PixorySpace,
  type TagUsageItem,
} from '../../database';
import { subscribeTaxonomyChanged } from '../../taxonomy';

export interface CrossIpFilterScopeData {
  ips: IpRecord[];
  groups: GroupWithIpNameRecord[];
  tags: TagUsageItem[];
  categories: Array<{ type: string; groupCount: number }>;
}

export interface UseCrossIpFilterScopeOptions {
  enabled?: boolean;
  /** When false (default true), only loads lightweight IP list and skips cross-table groups/tags/categories queries. */
  includeDetails?: boolean;
  deferDelayMs?: number;
  fixedIpId?: number | null;
  selectedIpIds?: readonly number[];
  selectedGroupIds?: readonly number[];
  excludeTagId?: number | null;
  refreshToken?: number;
}

const EMPTY_IDS: readonly number[] = [];

const EMPTY_SCOPE: CrossIpFilterScopeData = {
  ips: [],
  groups: [],
  tags: [],
  categories: [],
};

/**
 * Shared loader for filter drawers (both cross-IP and single-IP scopes):
 * - Loads IPs, groups with IP names (preventing cross-IP duplicate-name confusion),
 *   global/IP tags, and dynamic group categories.
 * - Cascades visible groups to selectedIpIds while keeping already-selected groups visible.
 * - Synchronously guards against cross-space stale renders and Personal locked DB access.
 */
export function useCrossIpFilterScope(
  space: PixorySpace,
  options: UseCrossIpFilterScopeOptions = {},
) {
  const {
    enabled = true,
    includeDetails = true,
    deferDelayMs = 0,
    fixedIpId = null,
    selectedIpIds = EMPTY_IDS,
    selectedGroupIds = EMPTY_IDS,
    excludeTagId = null,
    refreshToken = 0,
  } = options;

  const scopeKey = `${space}:${fixedIpId ?? 'all'}`;
  const [state, setState] = useState<{ scopeKey: string; loadedDetails: boolean; data: CrossIpFilterScopeData }>({
    scopeKey,
    loadedDetails: false,
    data: EMPTY_SCOPE,
  });
  const loadedDetailsRevisionKeyRef = useRef<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const scopeRevisionKey = `${scopeKey}:${refreshToken}:${revision}`;

  const reload = useCallback(() => {
    setRevision((v) => v + 1);
  }, []);

  useEffect(() => {
    if (!enabled) {
      return undefined;
    }
    return subscribeTaxonomyChanged(space, () => {
      setRevision((v) => v + 1);
    });
  }, [enabled, space]);

  useEffect(() => {
    if (!enabled) {
      loadedDetailsRevisionKeyRef.current = null;
      setState({ scopeKey, loadedDetails: false, data: EMPTY_SCOPE });
      setIsLoading(false);
      setErrorMessage(null);
      return undefined;
    }
    if (
      space === 'personal' &&
      typeof isDatabaseSpaceActive === 'function' &&
      !isDatabaseSpaceActive('personal')
    ) {
      loadedDetailsRevisionKeyRef.current = null;
      setState({ scopeKey, loadedDetails: false, data: EMPTY_SCOPE });
      setIsLoading(false);
      setErrorMessage(null);
      return undefined;
    }
    // Preserve already-loaded full drawer details when the drawer closes (`includeDetails: true -> false`)
    // for the same scope and revision instead of downgrading or running an extra IP-only query.
    if (!includeDetails && loadedDetailsRevisionKeyRef.current === scopeRevisionKey) {
      return undefined;
    }

    let active = true;
    let interactionHandle: ReturnType<typeof InteractionManager.runAfterInteractions> | null = null;
    let delayTimer: ReturnType<typeof setTimeout> | null = null;
    setState((prev) =>
      prev.scopeKey === scopeKey ? prev : { scopeKey, loadedDetails: false, data: EMPTY_SCOPE },
    );
    setIsLoading(true);
    setErrorMessage(null);

    const startQuery = () => {
      if (!active) return;
      void runWithDatabaseSpace(space, async (db) => {
        if (fixedIpId != null) {
          const ipRecord = await ipRepository.findById(db, fixedIpId);
          if (!ipRecord) {
            return { data: EMPTY_SCOPE, loadedDetails: includeDetails };
          }
          if (!includeDetails) {
            return {
              data: { ips: [ipRecord], groups: [], tags: [], categories: [] },
              loadedDetails: false,
            };
          }
          const [ipGroups, ipTags] = await Promise.all([
            groupRepository.findByIpId(db, fixedIpId),
            tagRepository.findUsageOverviewByIpId(db, fixedIpId),
          ]);
          const groupsWithIp: GroupWithIpNameRecord[] = ipGroups.map((g) => ({
            ...g,
            ipName: ipRecord.name,
          }));
          const categoryCounts = new Map<string, number>();
          for (const g of ipGroups) {
            categoryCounts.set(g.type, (categoryCounts.get(g.type) ?? 0) + 1);
          }
          const categories: Array<{ type: string; groupCount: number }> = [
            ...categoryCounts.entries(),
          ].map(([type, groupCount]) => ({ type, groupCount }));
          return {
            data: {
              ips: [ipRecord],
              groups: groupsWithIp,
              tags: ipTags,
              categories,
            },
            loadedDetails: true,
          };
        }

        if (!includeDetails) {
          const ips = await ipRepository.findAll(db);
          return {
            data: { ips, groups: [], tags: [], categories: [] },
            loadedDetails: false,
          };
        }

        const [ips, groups, tags, categories] = await Promise.all([
          ipRepository.findAll(db),
          groupRepository.findAllWithIpName(db),
          tagRepository.findUsageOverview(db),
          groupRepository.findCategorySummaries(db),
        ]);
        return {
          data: { ips, groups, tags, categories },
          loadedDetails: true,
        };
      })
        .then((next) => {
          if (!active) return;
          if (next.loadedDetails) {
            loadedDetailsRevisionKeyRef.current = scopeRevisionKey;
          } else if (loadedDetailsRevisionKeyRef.current !== scopeRevisionKey) {
            loadedDetailsRevisionKeyRef.current = null;
          }
          setState({ scopeKey, loadedDetails: next.loadedDetails, data: next.data });
        })
        .catch(() => {
          if (!active) return;
          loadedDetailsRevisionKeyRef.current = null;
          setState({ scopeKey, loadedDetails: false, data: EMPTY_SCOPE });
          setErrorMessage('读取筛选项失败');
        })
        .finally(() => {
          if (active) setIsLoading(false);
        });
    };

    const effectiveDelay = !includeDetails && deferDelayMs > 0 ? deferDelayMs : 0;
    if (effectiveDelay > 0) {
      interactionHandle = InteractionManager.runAfterInteractions(() => {
        if (!active) return;
        delayTimer = setTimeout(() => {
          delayTimer = null;
          startQuery();
        }, effectiveDelay);
      });
    } else {
      startQuery();
    }

    return () => {
      active = false;
      interactionHandle?.cancel();
      if (delayTimer !== null) {
        clearTimeout(delayTimer);
      }
    };
  }, [deferDelayMs, enabled, fixedIpId, includeDetails, refreshToken, revision, scopeKey, scopeRevisionKey, space]);

  const isSynced = state.scopeKey === scopeKey;
  const activeData = isSynced ? state.data : EMPTY_SCOPE;
  const detailsReady = isSynced && state.loadedDetails;

  const visibleGroups = useMemo(() => {
    if (fixedIpId != null || selectedIpIds.length === 0) {
      return activeData.groups;
    }
    const ipSet = new Set(selectedIpIds);
    const selectedGroupSet = new Set(selectedGroupIds);
    return activeData.groups.filter(
      (group) => ipSet.has(group.ipId) || selectedGroupSet.has(group.id),
    );
  }, [activeData.groups, fixedIpId, selectedGroupIds, selectedIpIds]);

  const visibleTags = useMemo(() => {
    if (excludeTagId == null) {
      return activeData.tags;
    }
    return activeData.tags.filter((tag) => tag.id !== excludeTagId);
  }, [activeData.tags, excludeTagId]);

  const groupLabelMap = useMemo(() => {
    const showIpSuffix = fixedIpId == null && activeData.ips.length > 1;
    const map = new Map<number, string>();
    for (const group of activeData.groups) {
      map.set(
        group.id,
        showIpSuffix && group.ipName ? `${group.name} · ${group.ipName}` : group.name,
      );
    }
    return map;
  }, [activeData.groups, activeData.ips.length, fixedIpId]);

  return {
    ips: activeData.ips,
    groups: activeData.groups,
    visibleGroups,
    tags: activeData.tags,
    visibleTags,
    categories: activeData.categories,
    groupLabelMap,
    detailsReady,
    isLoading: enabled && (!isSynced || isLoading),
    errorMessage: enabled && isSynced ? errorMessage : null,
    reload,
  };
}
