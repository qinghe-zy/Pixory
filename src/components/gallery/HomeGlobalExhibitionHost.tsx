import { memo, useCallback, useEffect, useRef, useState } from 'react';

import {
  imageRepository,
  runWithDatabaseSpace,
  type ImageListItem,
  type PixorySpace,
} from '../../database';
import { useMediaCursorCollection } from '../../hooks/useMediaCursorCollection';
import type { ImageViewerContext } from '../../navigation/imageViewerContext';
import {
  loadZineExportPreferences,
  saveZineExportPreferences,
} from '../../services/mediaExperiencePreferences';
import {
  type ExhibitionHubModeId,
  type GlobalExhibitionPoolFilter,
} from '../../utils/exhibitionHubRegistry';
import { LazyMountedOverlay } from '../LazyMountedOverlay';
import { AmbientExhibitionModal } from '../viewer/AmbientExhibitionModal';
import { ChromaticConstellationModal } from './ChromaticConstellationModal';
import { ChromaticHarpModal } from './ChromaticHarpModal';
import { ContactSheetLoupeModal } from './ContactSheetLoupeModal';
import { DarkroomGalleryWalkModal } from './DarkroomGalleryWalkModal';
import { DiptychReaderModal } from './DiptychReaderModal';
import { ExhibitionHubSheet } from './ExhibitionHubSheet';
import { PhotomosaicZoomModal } from './PhotomosaicZoomModal';
import { TabletopScatterModal } from './TabletopScatterModal';
import { ZineMonographReaderModal } from './ZineMonographReaderModal';

export interface HomeGlobalExhibitionHostProps {
  visible: boolean;
  space: PixorySpace;
  refreshKey: number;
  onCloseHub: () => void;
  onReopenHub: () => void;
  onMutated: () => void;
  onOpenImage?: (imageId: number, context: ImageViewerContext) => void;
  onToast: (message: string) => void;
}

/**
 * Self-contained Global Exhibition Hub orchestrator mounted from HomeLibraryScreen (WP3).
 * Lazily queries SQLite global static image pools only when a mode is opened,
 * keeping Home boot cost at zero and preserving strict Personal space isolation.
 */
export const HomeGlobalExhibitionHost = memo(function HomeGlobalExhibitionHost({
  visible,
  space,
  refreshKey,
  onCloseHub,
  onReopenHub,
  onMutated,
  onOpenImage,
  onToast,
}: HomeGlobalExhibitionHostProps) {
  const [staticImageCount, setStaticImageCount] = useState(0);
  const [lastExhibitionMode, setLastExhibitionMode] = useState<ExhibitionHubModeId | null>(null);
  const [globalFilter, setGlobalFilter] = useState<GlobalExhibitionPoolFilter>('curated');
  const [activeMode, setActiveMode] = useState<ExhibitionHubModeId | null>(null);
  const [globalPoolImages, setGlobalPoolImages] = useState<ImageListItem[]>([]);
  const [isLoadingPool, setIsLoadingPool] = useState(false);
  const returnToHubRef = useRef(false);

  const isConstellationVisible = activeMode === 'chromatic-constellation';
  const isMonographVisible = activeMode === 'monograph-zine';
  const isSpotlightVisible = activeMode === 'spotlight-corridor';
  const isAmbientVisible = activeMode === 'ambient-frame';
  const isScatterVisible = activeMode === 'tabletop-scatter';
  const isDiptychVisible = activeMode === 'diptych-reader';
  const isContactSheetVisible = activeMode === 'contact-sheet';
  const isChromaticHarpVisible = activeMode === 'chromatic-harp';
  const isPhotomosaicVisible = activeMode === 'photomosaic-zoom';

  const needsSpatialPool =
    isSpotlightVisible ||
    isAmbientVisible ||
    isScatterVisible;

  // Reset ephemeral state on privacy space switch to prevent cross-space leakage.
  useEffect(() => {
    setActiveMode(null);
    setGlobalPoolImages([]);
    setGlobalFilter('curated');
    returnToHubRef.current = false;
  }, [space]);

  // Load last-used mode per space
  useEffect(() => {
    let cancelled = false;
    void loadZineExportPreferences(space)
      .then((prefs) => {
        if (!cancelled) {
          setLastExhibitionMode(prefs.lastExhibitionMode ?? null);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [space]);

  // Lazily count global static images matching current curation slice when hub opens or filter changes
  useEffect(() => {
    if (!visible && !activeMode) {
      return;
    }
    let cancelled = false;
    void runWithDatabaseSpace(space, (db) => imageRepository.countGlobalStaticImages(db, globalFilter))
      .then((count) => {
        if (!cancelled) {
          setStaticImageCount(count);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setStaticImageCount(0);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeMode, globalFilter, refreshKey, space, visible]);

  // Load curated global static pool only when a spatial exhibition stage is active
  useEffect(() => {
    if (!needsSpatialPool) {
      return;
    }
    let cancelled = false;
    setIsLoadingPool(true);
    void runWithDatabaseSpace(space, (db) =>
      imageRepository.listGlobalExhibitionStaticImages(db, {
        limit: 180,
        filter: globalFilter,
      }),
    )
      .then((rows) => {
        if (!cancelled) {
          setGlobalPoolImages(rows.filter((it) => it.mediaType !== 'video'));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setGlobalPoolImages([]);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingPool(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [globalFilter, needsSpatialPool, refreshKey, space]);

  const contactSheetMedia = useMediaCursorCollection({
    enabled: isContactSheetVisible,
    pageSize: 60,
    request: {
      mediaType: 'all',
      orderBy: 'createdAtDesc',
    },
    requestKey: JSON.stringify(['HomeGlobalExhibitionHost:contactSheet', space, refreshKey]),
    space,
  });

  const handleCloseStage = useCallback(() => {
    setActiveMode(null);
    if (returnToHubRef.current) {
      onReopenHub();
    }
  }, [onReopenHub]);

  const handleOpenViewerByImage = useCallback(
    (img: Pick<ImageListItem, 'id' | 'ipId'>) => {
      if (!onOpenImage) {
        return;
      }
      onOpenImage(img.id, {
        type: 'ip-all',
        ipId: img.ipId,
        filter: { type: 'all' },
        orderBy: 'createdAtDesc',
        space,
      });
    },
    [onOpenImage, space],
  );

  const globalTitlePrefix = space === 'personal' ? '隐私全库' : '全库';

  return (
    <>
      <ExhibitionHubSheet
        globalFilter={globalFilter}
        lastUsedMode={lastExhibitionMode}
        onChangeGlobalFilter={setGlobalFilter}
        onClose={() => {
          returnToHubRef.current = false;
          onCloseHub();
        }}
        onSelectMode={(mode) => {
          setLastExhibitionMode(mode);
          void saveZineExportPreferences(space, { lastExhibitionMode: mode }).catch(() => undefined);
          returnToHubRef.current = true;
          onCloseHub();
          setActiveMode(mode);
        }}
        scope="global"
        staticImageCount={staticImageCount}
        visible={visible}
      />

      <LazyMountedOverlay visible={isConstellationVisible}>
        <ChromaticConstellationModal
          onClose={handleCloseStage}
          onOpenImage={(point) => handleOpenViewerByImage(point)}
          onToast={onToast}
          space={space}
          title={`${globalTitlePrefix}审美星图`}
          visible={isConstellationVisible}
        />
      </LazyMountedOverlay>

      <LazyMountedOverlay visible={isMonographVisible}>
        <ZineMonographReaderModal
          coverImageId={null}
          ipId={null}
          ipName={`${globalTitlePrefix}典藏画册`}
          onClose={handleCloseStage}
          onMutated={onMutated}
          onOpenImage={(img) => handleOpenViewerByImage(img)}
          onToast={onToast}
          space={space}
          visible={isMonographVisible}
        />
      </LazyMountedOverlay>

      <LazyMountedOverlay visible={isSpotlightVisible}>
        <DarkroomGalleryWalkModal
          images={globalPoolImages}
          ipName={`${globalTitlePrefix}暗廊`}
          onClose={handleCloseStage}
          onOpenViewer={handleOpenViewerByImage}
          space={space}
          visible={isSpotlightVisible}
        />
      </LazyMountedOverlay>

      <LazyMountedOverlay visible={isAmbientVisible}>
        <AmbientExhibitionModal
          images={globalPoolImages}
          isLoading={isLoadingPool}
          onClose={handleCloseStage}
          space={space}
          title={`${globalTitlePrefix}桌搭`}
          visible={isAmbientVisible}
        />
      </LazyMountedOverlay>

      <LazyMountedOverlay visible={isScatterVisible}>
        <TabletopScatterModal
          images={globalPoolImages}
          ipName={`${globalTitlePrefix}相纸堆`}
          onClose={handleCloseStage}
          onMutated={onMutated}
          onOpenViewer={handleOpenViewerByImage}
          onToast={onToast}
          space={space}
          visible={isScatterVisible}
        />
      </LazyMountedOverlay>

      <LazyMountedOverlay visible={isDiptychVisible}>
        <DiptychReaderModal
          onClose={handleCloseStage}
          onMutated={onMutated}
          onOpenImage={onOpenImage ? handleOpenViewerByImage : undefined}
          onToast={onToast}
          space={space}
          visible={isDiptychVisible}
        />
      </LazyMountedOverlay>

      <LazyMountedOverlay visible={isContactSheetVisible}>
        <ContactSheetLoupeModal
          enableBatchManagement
          hasMore={contactSheetMedia.hasMore}
          images={contactSheetMedia.items}
          isLoadingMore={contactSheetMedia.isLoadingMore}
          onChanged={onMutated}
          onClose={handleCloseStage}
          onDeleted={onMutated}
          onLoadMore={contactSheetMedia.loadMore}
          onSelectImage={(targetId) => {
            const target = contactSheetMedia.items.find((it) => it.id === targetId);
            if (target) {
              handleOpenViewerByImage(target);
            }
          }}
          onToast={onToast}
          space={space}
          title={`${globalTitlePrefix} · 35MM 接触表`}
          visible={isContactSheetVisible}
        />
      </LazyMountedOverlay>

      <LazyMountedOverlay visible={isChromaticHarpVisible}>
        <ChromaticHarpModal
          filter={globalFilter}
          onClose={handleCloseStage}
          onOpenImage={handleOpenViewerByImage}
          onToast={onToast}
          space={space}
          title={`${globalTitlePrefix} · 色带琴弦`}
          visible={isChromaticHarpVisible}
        />
      </LazyMountedOverlay>

      <LazyMountedOverlay visible={isPhotomosaicVisible}>
        <PhotomosaicZoomModal
          filter={globalFilter}
          onClose={handleCloseStage}
          onOpenImage={handleOpenViewerByImage}
          onToast={onToast}
          space={space}
          title={`${globalTitlePrefix} · 千图马赛克`}
          visible={isPhotomosaicVisible}
        />
      </LazyMountedOverlay>
    </>
  );
});
