import type { RefObject } from 'react';

import type { HeroSourceRect } from '../components/SharedAssetHeroOverlay';
import type { VirtualizedAssetCollectionHandle } from '../components/VirtualizedAssetCollection';
import type { ImageListItem } from '../database';
import { perfMarkViewerOpenStart } from '../utils/perfMetrics';
import type { ImageViewerContext } from './imageViewerContext';

export type OpenImageViewerFn = (
  imageId: number,
  context: ImageViewerContext,
  heroOriginRect?: HeroSourceRect | null,
  heroScopeKey?: string,
  initialImage?: ImageListItem | null,
) => void;

/**
 * Launches ImageViewerScreen synchronously whenever calibrated window coordinates are
 * available in the collection's live cell map, falling back cleanly to async measureInWindow
 * only when sync bounds are uncalibrated or unavailable. Always forwards `initialImage`
 * so the viewer mounts and begins decoding on Frame 0.
 */
export function openViewerFromGallery({
  imageId,
  asset,
  viewerContext,
  collectionRef,
  heroScopeKey,
  onOpenImage,
}: {
  imageId: number;
  asset?: ImageListItem | null;
  viewerContext: ImageViewerContext;
  collectionRef: RefObject<VirtualizedAssetCollectionHandle | null>;
  heroScopeKey?: string;
  onOpenImage: OpenImageViewerFn;
}): void {
  const enrichHeroRect = (rect: HeroSourceRect | null): HeroSourceRect | null =>
    rect
      ? {
          ...rect,
          thumbnailUri: asset?.coverThumbnailFileUri ?? asset?.thumbnailFileUri ?? null,
          assetWidth: asset?.width,
          assetHeight: asset?.height,
          dominantHex: asset?.dominantHex,
        }
      : null;

  const syncRect = collectionRef.current?.getAssetRectSync?.(imageId) ?? null;
  if (syncRect) {
    perfMarkViewerOpenStart(imageId, true);
    onOpenImage(imageId, viewerContext, enrichHeroRect(syncRect), heroScopeKey, asset ?? null);
    return;
  }

  perfMarkViewerOpenStart(imageId, false);
  void (collectionRef.current?.measureAssetRect(imageId) ?? Promise.resolve(null))
    .catch(() => null)
    .then((heroRect) => {
      onOpenImage(imageId, viewerContext, enrichHeroRect(heroRect), heroScopeKey, asset ?? null);
    });
}
