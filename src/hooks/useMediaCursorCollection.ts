import { useEffect, useMemo, useRef, useState } from 'react';
import type { ImageListItem, MediaCursorPageRequest, MediaPageCursor, PixorySpace } from '../database';
import { imageRepository, runWithDatabaseSpace } from '../database';
import {
  getAssetMutationVersion,
  subscribeAssetMutations,
  type AssetMutationPatch,
} from '../services/assetMutationEvents';
import { usePagedScreenLoad } from './usePagedScreenLoad';

interface UseMediaCursorCollectionOptions {
  enabled?: boolean;
  formatError?: (error: unknown) => string;
  onLoadMoreError?: (error: unknown) => void;
  request: Omit<MediaCursorPageRequest, 'cursor' | 'direction' | 'limit'>;
  requestKey: string;
  pageSize?: number;
  space: PixorySpace;
  /** When true, fetches totalCount, imageCount, and videoCount in a single SQL pass on page 0. */
  includeMediaTypeBreakdown?: boolean;
  deferDelayMs?: number;
  minSkeletonDurationMs?: number;
  skeletonShowDelayMs?: number;
}

interface MediaCursorCollectionMeta {
  cursor: MediaPageCursor | null;
  imageCount?: number;
  videoCount?: number;
}

const INITIAL_MEDIA_CURSOR_META: MediaCursorCollectionMeta = {
  cursor: null,
};

export function useMediaCursorCollection({
  enabled = true,
  formatError,
  onLoadMoreError,
  request,
  requestKey,
  pageSize = 48,
  space,
  includeMediaTypeBreakdown = false,
  deferDelayMs = 0,
  minSkeletonDurationMs = 0,
  skeletonShowDelayMs = 0,
}: UseMediaCursorCollectionOptions) {
  const effectiveRequestKey = `${space}::${includeMediaTypeBreakdown ? `${requestKey}::breakdown` : requestKey}`;
  const result = usePagedScreenLoad<ImageListItem, MediaCursorCollectionMeta>(
    async (_offset, currentMeta) => runWithDatabaseSpace(space, async (db) => {
      const cursor = currentMeta?.cursor ?? null;
      const pagePromise = imageRepository.findFilteredCursorPage(db, {
        ...request,
        cursor,
        direction: 'after',
        limit: pageSize,
      });

      if (cursor == null && includeMediaTypeBreakdown) {
        const [page, breakdown] = await Promise.all([
          pagePromise,
          imageRepository.countFilteredMediaTypeBreakdown(db, request),
        ]);
        return {
          items: page.items,
          hasMore: page.hasOlder,
          meta: {
            cursor: page.olderCursor,
            imageCount: breakdown.imageCount,
            videoCount: breakdown.videoCount,
          },
          totalCount: breakdown.totalCount,
        };
      }

      const countPromise = cursor == null
        ? imageRepository.countFilteredCursorPage(db, request)
        : Promise.resolve(undefined);
      const [page, totalCount] = await Promise.all([pagePromise, countPromise]);

      return {
        items: page.items,
        hasMore: page.hasOlder,
        meta: {
          cursor: page.olderCursor,
          imageCount: currentMeta?.imageCount,
          videoCount: currentMeta?.videoCount,
        },
        totalCount,
      };
    }),
    {
      deferUntilInteractions: true,
      deferDelayMs,
      minSkeletonDurationMs,
      skeletonShowDelayMs,
      enabled,
      formatError,
      getItemKey: (item) => item.id,
      initialMeta: INITIAL_MEDIA_CURSOR_META,
      onLoadMoreError,
      requestKey: effectiveRequestKey,
      cacheVersion: getAssetMutationVersion(space),
    }
  );

  const [mutationState, setMutationState] = useState<{
    requestKey: string;
    patches: Record<number, AssetMutationPatch>;
    deletedIds: number[];
  }>({ requestKey: effectiveRequestKey, patches: {}, deletedIds: [] });

  useEffect(() => {
    setMutationState((prev) =>
      prev.requestKey === effectiveRequestKey
        ? prev
        : { requestKey: effectiveRequestKey, patches: {}, deletedIds: [] },
    );
  }, [effectiveRequestKey]);

  useEffect(() => {
    return subscribeAssetMutations(space, (event) => {
      if (event.type === 'patched') {
        // In-place patch preserves item slots in Favorites / filtered views until manual refresh
        // so returning Hero transitions always find their target tile.
        setMutationState((prev) => ({
          requestKey: effectiveRequestKey,
          patches: {
            ...(prev.requestKey === effectiveRequestKey ? prev.patches : {}),
            [event.imageId]: {
              ...(prev.requestKey === effectiveRequestKey ? prev.patches[event.imageId] : undefined),
              ...event.patch,
            },
          },
          deletedIds: prev.requestKey === effectiveRequestKey ? prev.deletedIds : [],
        }));
      } else if (event.type === 'deleted') {
        setMutationState((prev) => {
          const baseDeleted = prev.requestKey === effectiveRequestKey ? prev.deletedIds : [];
          if (baseDeleted.includes(event.imageId)) {
            return prev;
          }
          return {
            requestKey: effectiveRequestKey,
            patches: prev.requestKey === effectiveRequestKey ? prev.patches : {},
            deletedIds: [...baseDeleted, event.imageId],
          };
        });
      } else if (event.type === 'restored') {
        setMutationState((prev) => {
          if (prev.requestKey !== effectiveRequestKey || !prev.deletedIds.includes(event.imageId)) {
            return prev;
          }
          return {
            requestKey: effectiveRequestKey,
            patches: prev.patches,
            deletedIds: prev.deletedIds.filter((id) => id !== event.imageId),
          };
        });
      }
    });
  }, [effectiveRequestKey, space]);

  // Reset mutation overlay only on fresh page-0 DB reload or requestKey change (preserve across loadMore pagination).
  const prevPageZeroVersionRef = useRef(result.pageZeroVersion);
  const prevSyncedKeyRef = useRef(effectiveRequestKey);
  useEffect(() => {
    if (
      prevPageZeroVersionRef.current !== result.pageZeroVersion ||
      prevSyncedKeyRef.current !== effectiveRequestKey
    ) {
      prevPageZeroVersionRef.current = result.pageZeroVersion;
      prevSyncedKeyRef.current = effectiveRequestKey;
      setMutationState((prev) => {
        if (
          prev.requestKey === effectiveRequestKey &&
          Object.keys(prev.patches).length === 0 &&
          prev.deletedIds.length === 0
        ) {
          return prev;
        }
        return { requestKey: effectiveRequestKey, patches: {}, deletedIds: [] };
      });
    }
  }, [effectiveRequestKey, result.pageZeroVersion]);

  const {
    effectiveItems,
    matchedDeletedTotal,
    matchedDeletedImages,
    matchedDeletedVideos,
  } = useMemo(() => {
    if (mutationState.requestKey !== effectiveRequestKey) {
      return {
        effectiveItems: result.items,
        matchedDeletedTotal: 0,
        matchedDeletedImages: 0,
        matchedDeletedVideos: 0,
      };
    }
    const hasPatches = Object.keys(mutationState.patches).length > 0;
    const hasDeletes = mutationState.deletedIds.length > 0;
    if (!hasPatches && !hasDeletes) {
      return {
        effectiveItems: result.items,
        matchedDeletedTotal: 0,
        matchedDeletedImages: 0,
        matchedDeletedVideos: 0,
      };
    }
    const deletedSet = hasDeletes ? new Set(mutationState.deletedIds) : null;
    const next: ImageListItem[] = [];
    let removedTotal = 0;
    let removedImages = 0;
    let removedVideos = 0;
    for (const item of result.items) {
      if (deletedSet?.has(item.id)) {
        removedTotal += 1;
        if (item.mediaType === 'video') {
          removedVideos += 1;
        } else {
          removedImages += 1;
        }
        continue;
      }
      const patch = mutationState.patches[item.id];
      next.push(patch ? { ...item, ...patch } : item);
    }
    return {
      effectiveItems: next,
      matchedDeletedTotal: removedTotal,
      matchedDeletedImages: removedImages,
      matchedDeletedVideos: removedVideos,
    };
  }, [effectiveRequestKey, mutationState, result.items]);

  const effectiveTotalCount =
    typeof result.totalCount === 'number'
      ? Math.max(0, result.totalCount - matchedDeletedTotal)
      : result.totalCount;

  return {
    ...result,
    items: effectiveItems,
    totalCount: effectiveTotalCount,
    imageCount:
      typeof result.meta.imageCount === 'number'
        ? Math.max(0, result.meta.imageCount - matchedDeletedImages)
        : result.meta.imageCount,
    videoCount:
      typeof result.meta.videoCount === 'number'
        ? Math.max(0, result.meta.videoCount - matchedDeletedVideos)
        : result.meta.videoCount,
  };
}
