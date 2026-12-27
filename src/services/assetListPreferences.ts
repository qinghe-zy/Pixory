import { useCallback, useEffect, useState } from 'react';

import { runWithDatabaseSpace, settingsRepository, type ImageSortOrder, type PixorySpace } from '../database';
import type {
  AssetCardPresentationMode,
  AssetListViewMode,
  GalleryDensityState,
} from '../database/repositories/settingsRepository';
import { DEFAULT_GALLERY_DENSITY_STATE } from '../utils/galleryDensityPolicy';
import { registerPersonalSessionCleanup } from './personalSessionCleanup';

interface CachedSpaceAssetPreferences {
  viewMode: AssetListViewMode;
  sortOrder?: ImageSortOrder;
  densityState: GalleryDensityState;
  cardPresentation: AssetCardPresentationMode;
}

const spacePreferencesCache = new Map<PixorySpace, CachedSpaceAssetPreferences>();

export function clearAssetListPreferencesCache(space?: PixorySpace): void {
  if (space) {
    spacePreferencesCache.delete(space);
    return;
  }
  spacePreferencesCache.clear();
}

registerPersonalSessionCleanup('assetListPreferencesCache', () =>
  clearAssetListPreferencesCache('personal'),
);

export function useAssetListPreferences(space: PixorySpace = 'normal', fallbackSortOrder: ImageSortOrder = 'createdAtDesc') {
  const cached = spacePreferencesCache.get(space);
  const [viewMode, setViewModeState] = useState<AssetListViewMode>(() => cached?.viewMode ?? 'masonry');
  const [sortOrder, setSortOrderState] = useState<ImageSortOrder>(() => cached?.sortOrder ?? fallbackSortOrder);
  const [densityState, setDensityStateState] = useState<GalleryDensityState>(
    () => cached?.densityState ?? DEFAULT_GALLERY_DENSITY_STATE,
  );
  const [cardPresentation, setCardPresentationState] = useState<AssetCardPresentationMode>(
    () => cached?.cardPresentation ?? 'pure',
  );

  useEffect(() => {
    let isMounted = true;

    void runWithDatabaseSpace(space, async (db) => {
      const [storedViewMode, storedSortOrder, storedDensity, storedPresentation] = await Promise.all([
        settingsRepository.getAssetListViewMode(db),
        settingsRepository.getAssetListSortOrder(db, fallbackSortOrder),
        settingsRepository.getGalleryDensityState(db),
        settingsRepository.getCardPresentationMode(db),
      ]);
      if (!isMounted) {
        return;
      }
      const resolvedViewMode: AssetListViewMode =
        storedViewMode === 'detail' ? 'masonry' : storedViewMode;
      spacePreferencesCache.set(space, {
        viewMode: resolvedViewMode,
        sortOrder: storedSortOrder,
        densityState: storedDensity,
        cardPresentation: storedPresentation,
      });
      setViewModeState(resolvedViewMode);
      setSortOrderState(storedSortOrder);
      setDensityStateState(storedDensity);
      setCardPresentationState(storedPresentation);
    }).catch((error) => {
      console.warn('Pixory asset list preferences load failed.', error);
    });

    return () => {
      isMounted = false;
    };
  }, [fallbackSortOrder, space]);

  const setViewMode = useCallback(
    (nextViewMode: AssetListViewMode) => {
      setViewModeState(nextViewMode);
      const prev = spacePreferencesCache.get(space);
      spacePreferencesCache.set(space, {
        viewMode: nextViewMode,
        sortOrder: prev?.sortOrder,
        densityState: prev?.densityState ?? DEFAULT_GALLERY_DENSITY_STATE,
        cardPresentation: prev?.cardPresentation ?? 'pure',
      });
      void runWithDatabaseSpace(space, (db) => settingsRepository.setAssetListViewMode(db, nextViewMode)).catch((error) => {
        console.warn('Pixory asset list view preference save failed.', error);
      });
    },
    [space],
  );

  const setSortOrder = useCallback(
    (nextSortOrder: ImageSortOrder) => {
      setSortOrderState(nextSortOrder);
      const prev = spacePreferencesCache.get(space);
      spacePreferencesCache.set(space, {
        viewMode: prev?.viewMode ?? 'masonry',
        sortOrder: nextSortOrder,
        densityState: prev?.densityState ?? DEFAULT_GALLERY_DENSITY_STATE,
        cardPresentation: prev?.cardPresentation ?? 'pure',
      });
      void runWithDatabaseSpace(space, (db) => settingsRepository.setAssetListSortOrder(db, nextSortOrder)).catch((error) => {
        console.warn('Pixory asset list sort preference save failed.', error);
      });
    },
    [space],
  );

  const setDensityState = useCallback(
    (nextDensity: GalleryDensityState) => {
      setDensityStateState(nextDensity);
      const prev = spacePreferencesCache.get(space);
      spacePreferencesCache.set(space, {
        viewMode: prev?.viewMode ?? 'masonry',
        sortOrder: prev?.sortOrder,
        densityState: nextDensity,
        cardPresentation: prev?.cardPresentation ?? 'pure',
      });
      void runWithDatabaseSpace(space, (db) => settingsRepository.setGalleryDensityState(db, nextDensity)).catch((error) => {
        console.warn('Pixory gallery density preference save failed.', error);
      });
    },
    [space],
  );

  const setCardPresentation = useCallback(
    (nextPresentation: AssetCardPresentationMode) => {
      setCardPresentationState(nextPresentation);
      const prev = spacePreferencesCache.get(space);
      spacePreferencesCache.set(space, {
        viewMode: prev?.viewMode ?? 'masonry',
        sortOrder: prev?.sortOrder,
        densityState: prev?.densityState ?? DEFAULT_GALLERY_DENSITY_STATE,
        cardPresentation: nextPresentation,
      });
      void runWithDatabaseSpace(space, (db) => settingsRepository.setCardPresentationMode(db, nextPresentation)).catch((error) => {
        console.warn('Pixory card presentation preference save failed.', error);
      });
    },
    [space],
  );

  const toggleCardPresentation = useCallback(() => {
    setCardPresentation(cardPresentation === 'annotated' ? 'pure' : 'annotated');
  }, [cardPresentation, setCardPresentation]);

  return {
    viewMode,
    sortOrder,
    densityState,
    cardPresentation,
    setViewMode,
    setSortOrder,
    setDensityState,
    setCardPresentation,
    toggleCardPresentation,
  };
}
