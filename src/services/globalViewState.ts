import { useSyncExternalStore } from 'react';

import type { PixorySpace } from '../database';
import { registerPersonalSessionCleanup } from './personalSessionCleanup';

export const globalViewState = {
  lastViewedImageId: -1,
};

const lastViewedBySpace: Record<PixorySpace, number | null> = {
  normal: null,
  personal: null,
};

const listeners = new Set<() => void>();

function emitChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeLastViewedAsset(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getLastViewedAssetId(space: PixorySpace = 'normal'): number | null {
  return lastViewedBySpace[space];
}

export function setLastViewedAssetId(space: PixorySpace, imageId: number | null): void {
  const normalizedId = typeof imageId === 'number' && Number.isFinite(imageId) && imageId > 0 ? imageId : null;
  const changed = lastViewedBySpace[space] !== normalizedId;
  lastViewedBySpace[space] = normalizedId;
  globalViewState.lastViewedImageId = normalizedId ?? -1;
  if (changed) {
    emitChange();
  }
}

export function clearLastViewedAssetId(space?: PixorySpace): void {
  if (!space) {
    const changed = lastViewedBySpace.normal !== null || lastViewedBySpace.personal !== null;
    lastViewedBySpace.normal = null;
    lastViewedBySpace.personal = null;
    globalViewState.lastViewedImageId = -1;
    if (changed) {
      emitChange();
    }
    return;
  }

  const prev = lastViewedBySpace[space];
  if (prev === null) {
    return;
  }
  lastViewedBySpace[space] = null;
  if (globalViewState.lastViewedImageId === prev) {
    globalViewState.lastViewedImageId = -1;
  }
  emitChange();
}

registerPersonalSessionCleanup('lastViewedAssetId', () => clearLastViewedAssetId('personal'));

export function useLastViewedAssetId(space: PixorySpace = 'normal'): number | null {
  return useSyncExternalStore(
    subscribeLastViewedAsset,
    () => lastViewedBySpace[space],
    () => null,
  );
}

/**
 * Fine-grained boolean selector for leaf bookmark indicators so updating the active asset
 * only re-renders the previous and next matching leaf nodes (at most 2 tiles).
 */
export function useIsLastViewedAsset(space: PixorySpace = 'normal', assetId: number): boolean {
  return useSyncExternalStore(
    subscribeLastViewedAsset,
    () => assetId > 0 && lastViewedBySpace[space] === assetId,
    () => false,
  );
}
