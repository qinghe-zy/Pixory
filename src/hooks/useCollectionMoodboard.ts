import { useCallback, useEffect, useMemo, useState } from 'react';

import {
  imageRepository,
  runWithDatabaseSpace,
  settingsRepository,
  type PixorySpace,
} from '../database';
import { useScreenLoad } from './useScreenLoad';
import {
  resolveEffectiveSlotUris,
  type CollectionMoodboardConfig,
} from '../utils/moodboardTemplates';

interface LoadedMoodboardRecord {
  config: CollectionMoodboardConfig | null;
  uriEntries: Array<[number, string]>;
}

const EMPTY_LOADED_MOODBOARD: LoadedMoodboardRecord = {
  config: null,
  uriEntries: [],
};

export function useCollectionMoodboard({
  space,
  targetType,
  targetId,
  refreshToken,
  fallbackUris,
  enabled = true,
}: {
  space: PixorySpace;
  targetType: 'group' | 'tag';
  targetId: number;
  refreshToken: number;
  fallbackUris: readonly string[];
  enabled?: boolean;
}) {
  const scopeKey = `${space}:${targetType}:${targetId}:${refreshToken}`;
  const [optimisticState, setOptimisticState] = useState<{
    scopeKey: string;
    config: CollectionMoodboardConfig | null;
    uriEntries: Array<[number, string]>;
  } | null>(null);

  useEffect(() => {
    setOptimisticState(null);
  }, [scopeKey]);

  const { data, errorMessage, reload, mutateData } = useScreenLoad<LoadedMoodboardRecord>(
    async () =>
      runWithDatabaseSpace(space, async (db) => {
        const config = await settingsRepository.getCollectionMoodboardConfig(db, targetType, targetId);
        if (!config) {
          return EMPTY_LOADED_MOODBOARD;
        }
        const assetIds = config.slotAssetIds.filter((id): id is number => typeof id === 'number' && id > 0);
        const scope = targetType === 'group' ? { groupId: targetId } : { tagId: targetId };
        const uriMap = await imageRepository.findScopedCoverUrisByIds(db, assetIds, scope);
        return {
          config,
          uriEntries: [...uriMap.entries()],
        };
      }),
    ['CollectionMoodboard', space, targetType, targetId, refreshToken],
    {
      enabled: enabled && targetId > 0,
      initialData: EMPTY_LOADED_MOODBOARD,
    },
  );

  const activeRecord =
    optimisticState && optimisticState.scopeKey === scopeKey
      ? optimisticState
      : (data ?? EMPTY_LOADED_MOODBOARD);

  const scopedUriMap = useMemo(
    () => new Map<number, string>(activeRecord.uriEntries),
    [activeRecord.uriEntries],
  );

  const resolved = useMemo(
    () => resolveEffectiveSlotUris(activeRecord.config, scopedUriMap, fallbackUris),
    [activeRecord.config, fallbackUris, scopedUriMap],
  );

  const saveConfig = useCallback(
    async (nextConfig: CollectionMoodboardConfig, extraUriMap?: ReadonlyMap<number, string>) => {
      await runWithDatabaseSpace(space, (db) =>
        settingsRepository.setCollectionMoodboardConfig(db, targetType, targetId, nextConfig),
      );
      const mergedMap = new Map<number, string>(activeRecord.uriEntries);
      if (extraUriMap) {
        for (const [id, uri] of extraUriMap.entries()) {
          mergedMap.set(id, uri);
        }
      }
      const committedRecord: LoadedMoodboardRecord = {
        config: nextConfig,
        uriEntries: [...mergedMap.entries()],
      };
      setOptimisticState({
        scopeKey,
        ...committedRecord,
      });
      mutateData(committedRecord);
    },
    [activeRecord.uriEntries, mutateData, scopeKey, space, targetId, targetType],
  );

  const resetConfig = useCallback(async () => {
    await runWithDatabaseSpace(space, (db) =>
      settingsRepository.setCollectionMoodboardConfig(db, targetType, targetId, null),
    );
    setOptimisticState({
      scopeKey,
      ...EMPTY_LOADED_MOODBOARD,
    });
    mutateData(EMPTY_LOADED_MOODBOARD);
  }, [mutateData, scopeKey, space, targetId, targetType]);

  return {
    savedConfig: activeRecord.config,
    initialScopedUriMap: scopedUriMap,
    resolvedTemplateId: resolved.templateId,
    resolvedSlotUris: resolved.slotUris,
    isCustomized: Boolean(activeRecord.config),
    errorMessage,
    saveConfig,
    resetConfig,
    reloadMoodboard: reload,
  };
}
