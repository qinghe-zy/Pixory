import type { ImageListItem, PixorySpace } from '../database';
import { registerPersonalSessionCleanup } from './personalSessionCleanup';

export type AssetMutationPatch = Partial<
  Pick<
    ImageListItem,
    | 'isFavorite'
    | 'note'
    | 'lastViewedAt'
    | 'dominantHex'
    | 'dominantHue'
    | 'dominantL'
    | 'dominantS'
    | 'dominantOkHue'
    | 'paletteVec'
    | 'paletteJson'
    | 'visualPHash'
    | 'visualPHashFlip'
    | 'visualCldL'
    | 'visualCldAb'
    | 'visualMiniEhd'
    | 'visualFeaturesVersion'
  >
>;

export type AssetMutationEvent =
  | {
      type: 'patched';
      space: PixorySpace;
      imageId: number;
      patch: AssetMutationPatch;
    }
  | {
      type: 'deleted';
      space: PixorySpace;
      imageId: number;
    }
  | {
      type: 'restored';
      space: PixorySpace;
      imageId: number;
    };

type AssetMutationListener = (event: AssetMutationEvent) => void;

const listeners = new Set<AssetMutationListener>();
const recentViewedListeners = new Set<(space: PixorySpace) => void>();
const spaceMutationVersions: Record<PixorySpace, number> = {
  normal: 0,
  personal: 0,
};
const recentViewedMutationVersions: Record<PixorySpace, number> = {
  normal: 0,
  personal: 0,
};

export function getAssetMutationVersion(space: PixorySpace): number {
  return spaceMutationVersions[space];
}

export function getRecentViewedMutationVersion(space: PixorySpace): number {
  return recentViewedMutationVersions[space];
}

export function subscribeRecentViewedMutations(
  space: PixorySpace,
  listener: () => void,
): () => void {
  const wrapped = (targetSpace: PixorySpace) => {
    if (targetSpace === space) {
      listener();
    }
  };
  recentViewedListeners.add(wrapped);
  return () => {
    recentViewedListeners.delete(wrapped);
  };
}

export function emitRecentViewedMutated(space: PixorySpace): void {
  recentViewedMutationVersions[space] += 1;
  for (const listener of [...recentViewedListeners]) {
    try {
      listener(space);
    } catch (error) {
      console.warn('Pixory recent viewed listener failed.', error);
    }
  }
}

registerPersonalSessionCleanup('assetMutationEvents', () => {
  spaceMutationVersions.personal = 0;
  recentViewedMutationVersions.personal = 0;
});

export function subscribeAssetMutations(
  space: PixorySpace,
  listener: AssetMutationListener,
): () => void {
  const wrapped: AssetMutationListener = (event) => {
    if (event.space === space) {
      listener(event);
    }
  };
  listeners.add(wrapped);
  return () => {
    listeners.delete(wrapped);
  };
}

export function emitAssetPatched(
  space: PixorySpace,
  imageId: number,
  patch: AssetMutationPatch,
): void {
  // Pure lastViewedAt updates must never invalidate gallery/viewer mutation versions.
  const patchKeys = Object.keys(patch);
  const isOnlyLastViewed = patchKeys.length > 0 && patchKeys.every((key) => key === 'lastViewedAt');
  if (isOnlyLastViewed) {
    emitRecentViewedMutated(space);
  } else {
    spaceMutationVersions[space] += 1;
  }
  const event: AssetMutationEvent = { type: 'patched', space, imageId, patch };
  for (const listener of [...listeners]) {
    try {
      listener(event);
    } catch (error) {
      console.warn('Pixory asset patch listener failed.', error);
    }
  }
}

export function emitAssetDeleted(space: PixorySpace, imageId: number): void {
  spaceMutationVersions[space] += 1;
  const event: AssetMutationEvent = { type: 'deleted', space, imageId };
  for (const listener of [...listeners]) {
    try {
      listener(event);
    } catch (error) {
      console.warn('Pixory asset delete listener failed.', error);
    }
  }
}

export function emitAssetRestored(space: PixorySpace, imageId: number): void {
  spaceMutationVersions[space] += 1;
  const event: AssetMutationEvent = { type: 'restored', space, imageId };
  for (const listener of [...listeners]) {
    try {
      listener(event);
    } catch (error) {
      console.warn('Pixory asset restore listener failed.', error);
    }
  }
}
