import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ActiveFilterStrip, type ActiveFilterChip } from '../components/ActiveFilterStrip';
import { AppDialog } from '../components/AppDialog';
import { AssetDetailRow } from '../components/AssetDetailRow';
import { AssetPeekModal } from '../components/AssetPeekModal';
import { BatchImageOrganizePanel } from '../components/BatchImageOrganizePanel';
import { EmptyState } from '../components/EmptyState';
import { GalleryCompactHeader, galleryHeaderStyles } from '../components/GalleryHeaders';
import { GallerySelectionModeActions } from '../components/GallerySelectionActions';
import { GallerySkeleton } from '../components/GallerySkeleton';
import { GalleryToolbarRow } from '../components/GalleryToolbarRow';
import { PageStateBlock } from '../components/PageStateBlock';
import { PersonalStealthCurtain } from '../components/PersonalStealthCurtain';
import { ScreenScaffold } from '../components/ScreenScaffold';
import type { HeroSourceRect } from '../components/SharedAssetHeroOverlay';
import { SortMenuButton } from '../components/SortMenuButton';
import { ThumbnailTile } from '../components/ThumbnailTile';
import {
  VirtualizedAssetCollection,
  type RenderAssetContext,
  type VirtualizedAssetCollectionHandle,
} from '../components/VirtualizedAssetCollection';
import { commonEmptyStateCopy } from '../constants/copy';
import { imageRepository, runWithDatabaseSpace, type ImageListItem, type PixorySpace } from '../database';
import { colors, componentTokens, metrics, spacing } from '../design/tokens';
import { useToast } from '../components/AppToast';
import { useScreenLoad } from '../hooks/useScreenLoad';
import {
  resolveSingleSeedNotice,
  resolveVisualEmptyGuidance,
  useGalleryVisualFilters,
} from '../hooks/useGalleryVisualFilters';
import { useImageMultiSelect } from '../hooks/useImageMultiSelect';
import { useAssetListPreferences } from '../services/assetListPreferences';
import {
  emitAssetPatched,
  getAssetMutationVersion,
  getRecentViewedMutationVersion,
  subscribeAssetMutations,
} from '../services/assetMutationEvents';
import { useOnRouteResume } from '../components/RootOverlayPortal';
import { scheduleIdleColorBackfill } from '../services/colorExtractionService';
import { useStableBottomInset } from '../hooks/useStableTopInset';
import type { ImageViewerContext } from '../navigation/imageViewerContext';
import { openViewerFromGallery, type OpenImageViewerFn } from '../navigation/openViewerFromGallery';

const SELECTABLE_MEDIA_TYPES = ['image', 'video'] as const;

interface RecentViewedScreenProps {
  space?: PixorySpace;
  refreshToken: number;
  onBack: () => void;
  onRefreshed: () => void;
  onOpenImage: OpenImageViewerFn;
  onOpenImageDetail: (imageId: number, context?: ImageViewerContext) => void;
  onSendToAi?: (images: ImageListItem[]) => void;
}

export function RecentViewedScreen({
  space = 'normal',
  refreshToken,
  onBack,
  onRefreshed,
  onOpenImage,
  onOpenImageDetail,
  onSendToAi,
}: RecentViewedScreenProps) {
  const { showToast } = useToast();
  const insets = useSafeAreaInsets();
  const {
    viewMode,
    sortOrder,
    densityState,
    cardPresentation,
    setViewMode,
    setSortOrder,
    setDensityState,
    toggleCardPresentation,
  } = useAssetListPreferences(space, 'lastViewedAtDesc');
  const {
    similarSeedImage,
    similarityMode,
    setSimilarityMode,
    paletteToneVariant,
    preserveImageIdsOrder,
    startSimilarVisual,
    handleChangeSortOrder,
    visualFilterChips,
    handleRemoveVisualChip,
    resetAllVisualFilters,
  } = useGalleryVisualFilters({
    space,
    sortOrder,
    setSortOrder,
    resetKey: space,
    onToast: showToast,
  });
  const [clearConfirmVisible, setClearConfirmVisible] = useState(false);
  const [isClearingRecentViewed, setIsClearingRecentViewed] = useState(false);
  const [peekImage, setPeekImage] = useState<ImageListItem | null>(null);
  const [peekOriginRect, setPeekOriginRect] = useState<HeroSourceRect | null>(null);
  const heroScopeKey = `recent-viewed:${space}:${useId()}`;
  const collectionRef = useRef<VirtualizedAssetCollectionHandle | null>(null);
  const scrollOffsetRef = useRef(0);

  useEffect(() => {
    return scheduleIdleColorBackfill(space);
  }, [refreshToken, space]);

  const { data: images = [], setData: setImages, isLoading, errorMessage, reload } = useScreenLoad<ImageListItem[]>(
    () =>
      runWithDatabaseSpace(space, (db) =>
        imageRepository.findRecentViewed(db, 120, { mediaType: 'all', orderBy: sortOrder }),
      ),
    ['RecentViewedScreen', refreshToken, sortOrder, space],
    {
      keepPreviousData: true,
      scopeKey: space,
      cacheVersion: getAssetMutationVersion(space) + getRecentViewedMutationVersion(space),
      formatError: (error) => `读取最近查看失败：${error instanceof Error ? error.message : '未知错误'}`,
      initialData: [],
      deferUntilInteractions: true,
    },
  );

  useOnRouteResume(
    true,
    () => {
      void reload();
    },
    () => getRecentViewedMutationVersion(space),
  );

  const deletedSnapshotsRef = useRef<Map<number, { item: ImageListItem; index: number }>>(new Map());
  useEffect(() => {
    deletedSnapshotsRef.current.clear();
  }, [refreshToken, sortOrder, space]);

  useEffect(() => {
    return subscribeAssetMutations(space, (event) => {
      setImages((current) => {
        if (!current) return current;
        if (event.type === 'deleted') {
          const idx = current.findIndex((item) => item.id === event.imageId);
          if (idx === -1) return current;
          const snapshots = deletedSnapshotsRef.current;
          if (snapshots.size >= 24) {
            const oldestKey = snapshots.keys().next().value;
            if (oldestKey !== undefined) snapshots.delete(oldestKey);
          }
          snapshots.set(event.imageId, { item: current[idx], index: idx });
          return current.filter((item) => item.id !== event.imageId);
        }
        if (event.type === 'restored') {
          const snapshot = deletedSnapshotsRef.current.get(event.imageId);
          if (!snapshot) return current;
          deletedSnapshotsRef.current.delete(event.imageId);
          if (current.some((item) => item.id === event.imageId)) return current;
          const next = [...current];
          next.splice(Math.min(snapshot.index, next.length), 0, snapshot.item);
          return next;
        }
        let changed = false;
        const next = current.map((item) => {
          if (item.id !== event.imageId) return item;
          changed = true;
          return { ...item, ...event.patch };
        });
        return changed ? next : current;
      });
    });
  }, [setImages, space]);

  const { data: similarIds, isLoading: isSimilarityLoading, errorMessage: similarityErrorMessage, reload: reloadSimilarity } = useScreenLoad<number[] | null>(
    async () => {
      if (!similarSeedImage) {
        return null;
      }
      return runWithDatabaseSpace(space, (db) =>
        imageRepository.findVisuallySimilarIds(db, similarSeedImage, {
          mediaType: similarityMode === 'palette' ? 'all' : 'image',
          orderBy: sortOrder,
          similarityMode,
          paletteToneVariant,
        })
      );
    },
    ['RecentViewedScreen:similar', similarSeedImage?.dominantHue, similarSeedImage?.id, similarSeedImage?.visualFeaturesVersion, similarSeedImage?.visualHash, similarityMode, paletteToneVariant, sortOrder, space, refreshToken],
    { enabled: similarSeedImage !== null, initialData: null, deferUntilInteractions: true }
  );
  const combinedLoading = isLoading || (similarSeedImage !== null && isSimilarityLoading);
  const combinedError = errorMessage ?? similarityErrorMessage;
  const reloadAll = () => {
    reload();
    reloadSimilarity();
  };

  const visibleImages = useMemo(() => {
    if (!similarSeedImage) {
      return images;
    }
    if (isSimilarityLoading || similarIds == null) {
      return images.filter((item) => item.id === similarSeedImage.id);
    }
    if (preserveImageIdsOrder) {
      const byId = new Map(images.map((item) => [item.id, item]));
      const ordered: ImageListItem[] = [];
      for (const id of similarIds) {
        const match = byId.get(id);
        if (match) ordered.push(match);
      }
      return ordered;
    }
    const allowedIds = new Set(similarIds);
    return images.filter((item) => allowedIds.has(item.id));
  }, [images, isSimilarityLoading, preserveImageIdsOrder, similarIds, similarSeedImage]);

  useEffect(() => {
    scrollOffsetRef.current = 0;
  }, [preserveImageIdsOrder, similarSeedImage?.id, sortOrder]);

  const activeFilterChips = visualFilterChips;

  const selectableAssets = visibleImages;
  const multiSelect = useImageMultiSelect(
    useMemo(() => selectableAssets.map((image) => image.id), [selectableAssets]),
    { preserveSelection: combinedLoading },
  );
  const selectedIdSet = useMemo(
    () => new Set(multiSelect.selectedImageIds),
    [multiSelect.selectedImageIds],
  );
  const selectedAssets = useMemo(
    () => selectableAssets.filter((image) => selectedIdSet.has(image.id)),
    [selectableAssets, selectedIdSet],
  );

  function handleOpenImage(imageId: number) {
    if (multiSelect.isSelectionMode) {
      multiSelect.toggleSelection(imageId);
      return;
    }
    const asset = visibleImages.find((item) => item.id === imageId);
    if (asset?.mediaType === 'video') {
      onOpenImageDetail(imageId);
      return;
    }
    openViewerDirect(imageId, asset);
  }

  function openViewerDirect(imageId: number, explicitAsset?: ImageListItem | null) {
    const asset = explicitAsset ?? visibleImages.find((item) => item.id === imageId);
    if (asset?.mediaType === 'video') {
      onOpenImageDetail(imageId);
      return;
    }

    openViewerFromGallery({
      imageId,
      asset,
      viewerContext: similarSeedImage
        ? {
            type: 'image-scope',
            imageIds: visibleImages.filter((item) => item.mediaType === 'image').map((item) => item.id),
            label: '最近查看 · 同频筛选',
            space,
            orderBy: sortOrder,
          }
        : { type: 'recent-viewed', space, orderBy: sortOrder },
      collectionRef,
      heroScopeKey,
      onOpenImage,
    });
  }

  function handleImageLongPress(imageId: number) {
    const asset = visibleImages.find((item) => item.id === imageId);
    if (!asset) {
      return;
    }
    void (collectionRef.current?.measureAssetRect(imageId) ?? Promise.resolve(null))
      .catch(() => null)
      .then((rect) => {
        setPeekOriginRect(rect);
        setPeekImage(asset);
      });
  }

  const handleOpenImageRef = useRef(handleOpenImage);
  handleOpenImageRef.current = handleOpenImage;
  const handleImageLongPressRef = useRef(handleImageLongPress);
  handleImageLongPressRef.current = handleImageLongPress;
  const handleTilePress = useCallback((imageId: number) => handleOpenImageRef.current(imageId), []);
  const handleTileLongPress = useCallback((imageId: number) => handleImageLongPressRef.current(imageId), []);

  function handleFindSimilarVisual(seed: ImageListItem) {
    multiSelect.clearSelection();
    startSimilarVisual(seed);
  }

  const handleTogglePeekFavorite = useCallback(
    async (target: ImageListItem) => {
      const nextFavorite = !target.isFavorite;
      try {
        await runWithDatabaseSpace(space, (db) =>
          imageRepository.update(db, target.id, { isFavorite: nextFavorite }),
        );
        setPeekImage((prev) =>
          prev && prev.id === target.id ? { ...prev, isFavorite: nextFavorite } : prev,
        );
        emitAssetPatched(space, target.id, { isFavorite: nextFavorite });
      } catch (error) {
        const message = error instanceof Error ? error.message : '未知错误';
        showToast(`收藏状态更新失败：${message}`);
      }
    },
    [onRefreshed, showToast, space],
  );

  async function handleConfirmClearRecentViewed() {
    setIsClearingRecentViewed(true);
    try {
      const clearedCount = await runWithDatabaseSpace(space, (db) =>
        imageRepository.clearRecentViewed(db),
      );
      multiSelect.clearSelection();
      setClearConfirmVisible(false);
      reload();
      onRefreshed();
      showToast(clearedCount > 0 ? `已清除 ${clearedCount} 条最近查看记录` : '没有需要清除的最近查看记录');
    } catch (error) {
      const message = error instanceof Error ? error.message : '未知错误';
      showToast(`清除记录失败：${message}`);
    } finally {
      setIsClearingRecentViewed(false);
    }
  }

  const stableBottomInset = useStableBottomInset();
  const selectionListContentContainerStyle = useMemo(
    () => ({
      paddingBottom: (multiSelect.isSelectionMode ? metrics.bottomActionHeight + spacing[8] : spacing[4]) + stableBottomInset,
    }),
    [multiSelect.isSelectionMode, stableBottomInset],
  );

  const renderGalleryAsset = useCallback(
    (image: ImageListItem, index: number, fillCell: boolean, renderCtx?: RenderAssetContext) =>
      viewMode === 'detail' ? (
        <AssetDetailRow
          image={image}
          isSelectionMode={multiSelect.isSelectionMode}
          onLongPress={handleTileLongPress}
          onPress={handleTilePress}
          selected={selectedIdSet.has(image.id)}
          space={space}
        />
      ) : (
        <ThumbnailTile
          aspectRatio={fillCell ? 'auto' : renderCtx?.aspectRatio ?? componentTokens.thumbnail.squareAspectRatio}
          cardPresentation={renderCtx?.cardPresentation}
          containerStyle={fillCell ? styles.fillCell : undefined}
          densityTokens={renderCtx?.densityTokens}
          heroHidden={renderCtx?.heroHidden}
          image={image}
          imageHeight={renderCtx?.imageHeight}
          index={index}
          isSelectionMode={multiSelect.isSelectionMode}
          isTallOverflow={renderCtx?.isTallOverflow}
          onLongPress={handleTileLongPress}
          onPress={handleTilePress}
          selected={selectedIdSet.has(image.id)}
          space={space}
        />
      ),
    [handleTileLongPress, handleTilePress, multiSelect.isSelectionMode, selectedIdSet, space, viewMode],
  );

  const handleClearSimilarSeed = useCallback(() => {
    resetAllVisualFilters();
  }, [resetAllVisualFilters]);

  const handleEnterSelection = useCallback(() => {
    multiSelect.enterSelection();
  }, [multiSelect.enterSelection]);

  const singleSeedNotice = useMemo(
    () =>
      resolveSingleSeedNotice({
        similarSeedImage,
        isLoading: combinedLoading,
        items: visibleImages,
        similarityMode,
        onSwitchBalancedMode: () => setSimilarityMode('balanced'),
        onClearSimilarSeed: handleClearSimilarSeed,
      }),
    [combinedLoading, handleClearSimilarSeed, setSimilarityMode, similarSeedImage, similarityMode, visibleImages],
  );

  const listEmptyComponent = useMemo(() => {
    if (similarSeedImage && !combinedLoading && visibleImages.length === 0) {
      const guidance = resolveVisualEmptyGuidance({
        similarSeedImage,
        similarityMode,
        onSwitchBalancedMode: () => setSimilarityMode('balanced'),
        fallbackTitle: commonEmptyStateCopy.noSearchResultTitle,
        fallbackDescription: '这个筛选条件下暂时没有素材。',
        fallbackActionLabel: '清除筛选',
        onFallbackAction: handleClearSimilarSeed,
      });
      return (
        <EmptyState
          actionLabel={guidance.actionLabel}
          description={guidance.description}
          iconName="time-outline"
          onAction={guidance.onAction}
          title={guidance.title}
        />
      );
    }
    return null;
  }, [combinedLoading, handleClearSimilarSeed, setSimilarityMode, similarSeedImage, similarityMode, visibleImages.length]);

  const listHeaderComponent = useMemo(
    () => (
      <View>
        <GalleryToolbarRow
          allSelected={multiSelect.allSelected}
          cardPresentation={cardPresentation}
          densityState={densityState}
          isSelectionMode={multiSelect.isSelectionMode}
          onChangeDensityState={setDensityState}
          onChangeViewMode={setViewMode}
          onToggleCardPresentation={toggleCardPresentation}
          onToggleSelectAll={multiSelect.toggleSelectAll}
          onToggleSelectionMode={multiSelect.isSelectionMode ? undefined : handleEnterSelection}
          selectionDisabled={selectableAssets.length === 0}
          space={space}
          viewMode={viewMode}
        />
        <ActiveFilterStrip
          chips={activeFilterChips}
          notice={singleSeedNotice}
          onClearAll={handleClearSimilarSeed}
          onRemoveChip={(key) => {
            if (!handleRemoveVisualChip(key)) {
              handleClearSimilarSeed();
            }
          }}
          resultCount={visibleImages.length}
        />
      </View>
    ),
    [
      activeFilterChips,
      cardPresentation,
      densityState,
      handleClearSimilarSeed,
      handleEnterSelection,
      handleRemoveVisualChip,
      multiSelect.allSelected,
      multiSelect.isSelectionMode,
      multiSelect.toggleSelectAll,
      selectableAssets.length,
      setDensityState,
      setViewMode,
      singleSeedNotice,
      space,
      toggleCardPresentation,
      viewMode,
      visibleImages.length,
    ],
  );

  const footer = multiSelect.isSelectionMode ? (
    <BatchImageOrganizePanel
      onChanged={() => {
        reload();
        onRefreshed();
      }}
      onClearSelection={multiSelect.clearSelection}
      onDeleted={() => {
        reload();
        onRefreshed();
      }}
      onFindSimilarVisual={handleFindSimilarVisual}
      onSendToAi={onSendToAi}
      selectedImages={selectedAssets}
      space={space}
      totalCount={selectableAssets.length}
    />
  ) : undefined;

  return (
    <View style={styles.host}>
      <ScreenScaffold
        backgroundColor={colors.background.surface}
        contentContainerStyle={{ paddingHorizontal: 0, paddingTop: 0, paddingBottom: 0, gap: 0, flex: 1 }}
        decorativeTitle="Recent"
        footer={footer}
        footerNaked={true}
        fullScreen={true}
        scrollable={false}
        showHeader={false}
      >
        <GalleryCompactHeader
          count={visibleImages.length}
          onBack={onBack}
          rightActions={
            multiSelect.isSelectionMode ? (
              <GallerySelectionModeActions
                allSelected={multiSelect.allSelected}
                compact={true}
                onComplete={multiSelect.clearSelection}
                onToggleSelectAll={multiSelect.toggleSelectAll}
                selectAllDisabled={selectableAssets.length === 0}
              />
            ) : (
              <>
                <SortMenuButton compact={true} onChange={handleChangeSortOrder} orderBy={sortOrder} space={space} />
                <Pressable
                  accessibilityLabel="清除最近查看记录"
                  accessibilityRole="button"
                  disabled={images.length === 0 || isClearingRecentViewed}
                  hitSlop={8}
                  onPress={() => setClearConfirmVisible(true)}
                  style={({ pressed }) => [
                    galleryHeaderStyles.secondaryPillButton,
                    images.length === 0 || isClearingRecentViewed ? styles.disabled : null,
                    pressed && images.length > 0 && !isClearingRecentViewed ? styles.pressed : null,
                  ]}
                >
                  <Text style={galleryHeaderStyles.secondaryPillText}>清除记录</Text>
                </Pressable>
              </>
            )
          }
          space={space}
          staticMode={true}
          title="最近查看"
        />

        <PageStateBlock
          emptyActionLabel="返回上一页"
          emptyDescription="打开过图片详情后，这里会展示最近查看过的图片。"
          emptyIconName="time-outline"
          emptyTitle="还没有最近查看"
          errorMessage={combinedError}
          isEmpty={!similarSeedImage && !combinedLoading && images.length === 0}
          loading={combinedLoading}
          loadingComponent={<GallerySkeleton columns={viewMode === 'grid' ? densityState.grid : densityState.masonry} justifiedTargetHeight={densityState.justified} viewMode={viewMode} />}
          loadingDescription="本地最近查看索引读取完成后，这里会展示最近查看过的图片。"
          loadingTitle="正在读取最近查看"
          onEmptyAction={onBack}
          onRetry={reloadAll}
        >
          <VirtualizedAssetCollection
            cardPresentation={cardPresentation}
            collectionRef={collectionRef}
            contentContainerStyle={selectionListContentContainerStyle}
            datasetResetKey={`${space}-${similarSeedImage?.id ?? 'none'}-${preserveImageIdsOrder ? 'rel' : 'sort'}-${sortOrder}`}
            densityState={densityState}
            emptyComponent={listEmptyComponent}
            headerComponent={listHeaderComponent}
            heroScopeKey={heroScopeKey}
            images={visibleImages}
            isSelectionMode={multiSelect.isSelectionMode}
            onChangeDensityState={setDensityState}
            onChangeSelectedIds={multiSelect.setSelectedImageIds}
            scrollOffsetRef={scrollOffsetRef}
            scrubberBottomInset={(multiSelect.isSelectionMode ? 96 : 24) + stableBottomInset}
            scrubberSortOrder={sortOrder}
            scrubberTopInset={spacing[4]}
            selectableMediaTypes={SELECTABLE_MEDIA_TYPES}
            selectedIds={multiSelect.selectedImageIds}
            space={space}
            renderAsset={renderGalleryAsset}
            viewMode={viewMode}
          />
        </PageStateBlock>

        <AppDialog
          message="只会清除最近查看时间，不会删除图片、视频、原图、缩略图、分组、标签或备注。"
          onClose={() => {
            if (!isClearingRecentViewed) {
              setClearConfirmVisible(false);
            }
          }}
          onPrimary={() => {
            void handleConfirmClearRecentViewed();
          }}
          primaryDisabled={isClearingRecentViewed}
          primaryLabel={isClearingRecentViewed ? '清除中…' : '确认清除'}
          space={space}
          title="清除最近查看记录"
          visible={clearConfirmVisible}
        />
      </ScreenScaffold>
      <AssetPeekModal
        image={peekImage}
        onClose={() => {
          setPeekImage(null);
          setPeekOriginRect(null);
        }}
        onEnterMultiSelect={(item) => multiSelect.enterSelection(item.id)}
        onFindSimilarVisual={handleFindSimilarVisual}
        onOpenDetail={(item) => onOpenImageDetail(item.id)}
        onOpenViewer={(item) => openViewerDirect(item.id, item)}
        onSendToAi={onSendToAi ? (item) => onSendToAi([item]) : undefined}
        onToggleFavorite={(item) => {
          void handleTogglePeekFavorite(item);
        }}
        originRect={peekOriginRect}
        space={space}
        visible={Boolean(peekImage)}
      />
      <PersonalStealthCurtain space={space} />
    </View>
  );
}

const styles = StyleSheet.create({
  host: {
    backgroundColor: '#FFFFFF',
    flex: 1,
  },
  fillCell: {
    width: '100%',
  },
  disabled: {
    opacity: 0.44,
  },
  pressed: {
    opacity: 0.78,
  },
});
