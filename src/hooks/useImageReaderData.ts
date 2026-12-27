import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';

import {
  imageRepository,
  isDatabaseSpaceActive,
  runWithDatabaseSpace,
  type ImageListItem,
} from '../database';
import { buildMediaReaderCursorRequest } from '../media/mediaReaderContextQuery';
import {
  createMediaReaderContextKey,
  getMediaReaderOrderedIdsSession,
  setMediaReaderOrderedIdsSession,
} from '../media/mediaReaderSessionCache';
import type { ImageViewerContext } from '../navigation/imageViewerContext';
import {
  getAssetMutationVersion,
  subscribeAssetMutations,
  type AssetMutationPatch,
} from '../services/assetMutationEvents';
import { getDataEpoch } from '../services/dataEpochService';

const INITIAL_HYDRATE_RADIUS = 6;
const RANGE_HYDRATE_BATCH_SIZE = 60;

export interface UseImageReaderDataOptions {
  context: ImageViewerContext;
  initialImageId: number;
  initialImage?: ImageListItem | null;
  anchorImageIdRef?: MutableRefObject<number | null>;
  refreshToken?: number;
  onEmptyClose: () => void;
}

export interface UseImageReaderDataResult {
  orderedIds: number[];
  itemsById: ReadonlyMap<number, ImageListItem>;
  initialIndex: number;
  isLoading: boolean;
  hasCompletedInitialLoad: boolean;
  errorMessage: string | null;
  ensureRangeLoaded: (startIndex: number, endIndex: number) => void;
  patchLocalItem: (imageId: number, patch: AssetMutationPatch) => void;
  restoreDeletedItem: (item: ImageListItem, preferredIndex?: number) => number;
  reverseOrder: (currentIndex: number) => number;
  reload: () => void;
}

/**
 * Full-ID-indexed reader data layer:
 * - Loads the full ordered `number[]` ID array up front (~few KB even for 10,000 items),
 *   so progress scrubbing and filmstrip navigation never hit cursor window walls or prepend jumps.
 * - Hydrates `ImageListItem` metadata lazily around the active index and visible filmstrip range.
 * - Subscribes to `assetMutationEvents` for zero-reload favorite/note sync and safe delete pruning.
 */
export function useImageReaderData({
  context,
  initialImageId,
  initialImage = null,
  anchorImageIdRef,
  refreshToken = 0,
  onEmptyClose,
}: UseImageReaderDataOptions): UseImageReaderDataResult {
  const canonicalContextKey = useMemo(() => createMediaReaderContextKey(context), [context]);
  const initialMutationVersion =
    getDataEpoch('media', context.space) * 1_000_000 + getAssetMutationVersion(context.space);
  const initialCachedIds = getMediaReaderOrderedIdsSession(
    context.space,
    canonicalContextKey,
    initialMutationVersion,
  );
  const validInitialImage = initialImage && initialImage.id === initialImageId ? initialImage : null;
  const cachedContainsInitial = Boolean(initialCachedIds && initialCachedIds.includes(initialImageId));

  const [orderedIds, setOrderedIds] = useState<number[]>(() => {
    if (cachedContainsInitial && initialCachedIds) {
      return [...initialCachedIds];
    }
    return validInitialImage ? [validInitialImage.id] : [];
  });
  const [itemsById, setItemsById] = useState<Map<number, ImageListItem>>(() => {
    const map = new Map<number, ImageListItem>();
    if (validInitialImage) {
      map.set(validInitialImage.id, validInitialImage);
    }
    return map;
  });
  const [initialIndex, setInitialIndex] = useState<number>(() => {
    if (cachedContainsInitial && initialCachedIds) {
      return Math.max(0, initialCachedIds.indexOf(initialImageId));
    }
    return 0;
  });
  const [isLoading, setIsLoading] = useState(() => !(validInitialImage || cachedContainsInitial));
  const [hasCompletedInitialLoad, setHasCompletedInitialLoad] = useState(() =>
    Boolean(cachedContainsInitial && validInitialImage),
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const contextRef = useRef(context);
  contextRef.current = context;
  const initialImageRef = useRef<ImageListItem | null>(validInitialImage);
  initialImageRef.current = validInitialImage;
  const orderedIdsRef = useRef<number[]>(orderedIds);
  orderedIdsRef.current = orderedIds;
  const itemsByIdRef = useRef<Map<number, ImageListItem>>(itemsById);
  itemsByIdRef.current = itemsById;
  const inFlightIdsRef = useRef<Set<number>>(new Set());
  const loadGenRef = useRef(0);
  const onEmptyCloseRef = useRef(onEmptyClose);
  onEmptyCloseRef.current = onEmptyClose;
  const shouldCloseOnDeletedEmptyRef = useRef(false);

  const contextKey = canonicalContextKey;
  const mediaEpoch = useMemo(
    () => getDataEpoch('media', context.space),
    [context.space, contextKey, initialImageId, reloadNonce, refreshToken],
  );

  const reload = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  const hydrateIds = useCallback(
    async (idsToFetch: number[], expectedGen: number) => {
      const ctx = contextRef.current;
      const missing = idsToFetch.filter(
        (id) => !itemsByIdRef.current.has(id) && !inFlightIdsRef.current.has(id),
      );
      if (missing.length === 0) {
        return;
      }
      if (
        ctx.space === 'personal' &&
        typeof isDatabaseSpaceActive === 'function' &&
        !isDatabaseSpaceActive('personal')
      ) {
        return;
      }

      const uniqueMissing = [...new Set(missing)];
      for (const id of uniqueMissing) {
        inFlightIdsRef.current.add(id);
      }

      try {
        const fetchedAll: ImageListItem[] = [];
        const includeDeleted =
          ctx.type === 'media-query' && Boolean(ctx.request.deletedOnly);
        for (let offset = 0; offset < uniqueMissing.length; offset += RANGE_HYDRATE_BATCH_SIZE) {
          const slice = uniqueMissing.slice(offset, offset + RANGE_HYDRATE_BATCH_SIZE);
          const batch = await runWithDatabaseSpace(ctx.space, (db) =>
            imageRepository.findByIds(db, slice, {
              includeDeleted,
              mediaType: 'all',
            }),
          );
          fetchedAll.push(...batch);
        }
        if (loadGenRef.current !== expectedGen || fetchedAll.length === 0) {
          return;
        }
        setItemsById((prev) => {
          const next = new Map(prev);
          let changed = false;
          for (const item of fetchedAll) {
            if (!next.has(item.id)) {
              next.set(item.id, item);
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      } catch (error) {
        console.warn('Pixory image reader range hydration failed.', error);
      } finally {
        if (loadGenRef.current === expectedGen) {
          for (const id of uniqueMissing) {
            inFlightIdsRef.current.delete(id);
          }
        }
      }
    },
    [],
  );

  useEffect(() => {
    let isMounted = true;
    const ctx = contextRef.current;
    const generation = ++loadGenRef.current;
    inFlightIdsRef.current.clear();
    shouldCloseOnDeletedEmptyRef.current = false;

    async function loadInitial() {
      const seedImg = initialImageRef.current;
      const mutationVersion =
        getDataEpoch('media', ctx.space) * 1_000_000 + getAssetMutationVersion(ctx.space);
      const cachedIds =
        reloadNonce === 0
          ? getMediaReaderOrderedIdsSession(ctx.space, contextKey, mutationVersion)
          : undefined;
      const canUseCachedIds = Boolean(cachedIds && cachedIds.includes(anchorImageIdRef?.current ?? initialImageId));

      if (!seedImg && !canUseCachedIds) {
        setIsLoading(true);
      }
      if (!canUseCachedIds) {
        setHasCompletedInitialLoad(false);
      }
      setErrorMessage(null);

      try {
        if (
          ctx.space === 'personal' &&
          typeof isDatabaseSpaceActive === 'function' &&
          !isDatabaseSpaceActive('personal')
        ) {
          setOrderedIds([]);
          setItemsById(new Map());
          setInitialIndex(0);
          return;
        }

        let nextIds: number[] = [];
        const seededMap = new Map<number, ImageListItem>();
        if (seedImg) {
          seededMap.set(seedImg.id, seedImg);
        }

        if (canUseCachedIds && cachedIds) {
          nextIds = [...cachedIds];
        } else if (ctx.type === 'ip-recent') {
          const items = await runWithDatabaseSpace(ctx.space, (db) =>
            imageRepository.findRecentByIpId(db, ctx.ipId, ctx.limit),
          );
          nextIds = items.map((item) => item.id);
          for (const item of items) {
            seededMap.set(item.id, item);
          }
        } else if (ctx.type === 'image-scope') {
          // Preserve exact caller-specified ordering (e.g., similarity ranking order).
          const rawUnique = [...new Set(ctx.imageIds.filter((id) => Number.isInteger(id) && id > 0))];
          nextIds = rawUnique;
        } else {
          const cursorRequest = buildMediaReaderCursorRequest(ctx);
          if (cursorRequest) {
            const { limit: _ignoredLimit, ...idRequest } = cursorRequest;
            nextIds = await runWithDatabaseSpace(ctx.space, (db) =>
              imageRepository.findFilteredMediaIds(db, idRequest),
            );
          }
        }

        if (!isMounted || generation !== loadGenRef.current) {
          return;
        }

        const anchorId = anchorImageIdRef?.current ?? initialImageId;
        let targetIdx = Math.max(0, nextIds.indexOf(anchorId));

        const windowStart = Math.max(0, targetIdx - INITIAL_HYDRATE_RADIUS);
        const windowEnd = Math.min(nextIds.length - 1, targetIdx + INITIAL_HYDRATE_RADIUS);
        const initialSlice = nextIds.length > 0 ? nextIds.slice(windowStart, windowEnd + 1) : [];
        const missingFromSeed = initialSlice.filter(
          (id) => !seededMap.has(id) && !itemsByIdRef.current.has(id),
        );

        if (missingFromSeed.length > 0) {
          const includeDeleted =
            ctx.type === 'media-query' && Boolean(ctx.request.deletedOnly);
          const hydrated = await runWithDatabaseSpace(ctx.space, (db) =>
            imageRepository.findByIds(db, missingFromSeed, {
              includeDeleted,
              mediaType: 'all',
            }),
          );
          if (!isMounted || generation !== loadGenRef.current) {
            return;
          }
          for (const item of hydrated) {
            seededMap.set(item.id, item);
          }
          // For explicit image-scope, always prune any IDs from initialSlice that no longer exist in DB
          if (ctx.type === 'image-scope') {
            const existingWindowIds = new Set(hydrated.map((item) => item.id));
            if (seedImg) {
              existingWindowIds.add(seedImg.id);
            }
            const windowSet = new Set(missingFromSeed);
            nextIds = nextIds.filter((id) => !windowSet.has(id) || existingWindowIds.has(id));
            targetIdx = Math.max(0, nextIds.indexOf(anchorId));
          }
        }

        if (nextIds.length > 0 && ctx.type !== 'image-scope') {
          setMediaReaderOrderedIdsSession(ctx.space, contextKey, mutationVersion, nextIds);
        }

        orderedIdsRef.current = nextIds;
        setOrderedIds(nextIds);
        setItemsById((prev) => {
          if (seededMap.size === 0) {
            return prev;
          }
          const merged = new Map(prev);
          for (const [id, item] of seededMap.entries()) {
            merged.set(id, item);
          }
          return merged;
        });
        setInitialIndex(targetIdx);
      } catch (error) {
        if (isMounted && generation === loadGenRef.current) {
          const message = error instanceof Error ? error.message : '未知错误';
          setErrorMessage(`读取大图失败：${message}`);
        }
      } finally {
        if (isMounted && generation === loadGenRef.current) {
          setIsLoading(false);
          setHasCompletedInitialLoad(true);
        }
      }
    }

    void loadInitial();

    return () => {
      isMounted = false;
    };
  }, [contextKey, initialImageId, mediaEpoch, reloadNonce, refreshToken]);

  const ensureRangeLoaded = useCallback(
    (startIndex: number, endIndex: number) => {
      const ids = orderedIdsRef.current;
      if (ids.length === 0) {
        return;
      }
      const clampedStart = Math.max(0, Math.min(ids.length - 1, Math.floor(startIndex)));
      const clampedEnd = Math.max(clampedStart, Math.min(ids.length - 1, Math.ceil(endIndex)));
      const targetIds = ids.slice(clampedStart, clampedEnd + 1);
      void hydrateIds(targetIds, loadGenRef.current);
    },
    [hydrateIds],
  );

  const patchLocalItem = useCallback((imageId: number, patch: AssetMutationPatch) => {
    setItemsById((prev) => {
      const existing = prev.get(imageId);
      if (!existing) {
        return prev;
      }
      const next = new Map(prev);
      next.set(imageId, { ...existing, ...patch });
      return next;
    });
  }, []);

  const restoreDeletedItem = useCallback((item: ImageListItem, preferredIndex?: number): number => {
    setItemsById((prev) => {
      const next = new Map(prev);
      next.set(item.id, item);
      return next;
    });
    const current = orderedIdsRef.current;
    const existingIdx = current.indexOf(item.id);
    if (existingIdx !== -1) {
      return existingIdx;
    }
    const insertIdx =
      typeof preferredIndex === 'number'
        ? Math.max(0, Math.min(current.length, preferredIndex))
        : 0;
    const next = [...current.slice(0, insertIdx), item.id, ...current.slice(insertIdx)];
    orderedIdsRef.current = next;
    shouldCloseOnDeletedEmptyRef.current = false;
    setOrderedIds(next);
    return insertIdx;
  }, []);

  const reverseOrder = useCallback((currentIndex: number): number => {
    const currentIds = orderedIdsRef.current;
    if (currentIds.length <= 1) {
      return 0;
    }
    const clampedCurrent = Math.max(0, Math.min(currentIds.length - 1, currentIndex));
    const nextIndex = currentIds.length - 1 - clampedCurrent;
    const reversed = [...currentIds].reverse();
    orderedIdsRef.current = reversed;
    setOrderedIds(reversed);
    return nextIndex;
  }, []);

  useEffect(() => {
    return subscribeAssetMutations(context.space, (event) => {
      if (event.type === 'patched') {
        patchLocalItem(event.imageId, event.patch);
      } else if (event.type === 'deleted') {
        setItemsById((prev) => {
          if (!prev.has(event.imageId)) {
            return prev;
          }
          const next = new Map(prev);
          next.delete(event.imageId);
          return next;
        });
        const currentIds = orderedIdsRef.current;
        if (currentIds.includes(event.imageId)) {
          const next = currentIds.filter((id) => id !== event.imageId);
          orderedIdsRef.current = next;
          if (next.length === 0) {
            shouldCloseOnDeletedEmptyRef.current = true;
          }
          setOrderedIds(next);
        }
      }
    });
  }, [context.space, patchLocalItem]);

  useEffect(() => {
    if (shouldCloseOnDeletedEmptyRef.current && orderedIds.length === 0) {
      shouldCloseOnDeletedEmptyRef.current = false;
      onEmptyCloseRef.current();
    }
  }, [orderedIds.length]);

  return {
    orderedIds,
    itemsById,
    initialIndex,
    isLoading,
    hasCompletedInitialLoad,
    errorMessage,
    ensureRangeLoaded,
    patchLocalItem,
    restoreDeletedItem,
    reverseOrder,
    reload,
  };
}
