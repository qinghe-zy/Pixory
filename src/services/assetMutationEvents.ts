import type { ImageListItem, PixorySpace } from '../database';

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
    };

type AssetMutationListener = (event: AssetMutationEvent) => void;

const listeners = new Set<AssetMutationListener>();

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
  const event: AssetMutationEvent = { type: 'deleted', space, imageId };
  for (const listener of [...listeners]) {
    try {
      listener(event);
    } catch (error) {
      console.warn('Pixory asset delete listener failed.', error);
    }
  }
}
