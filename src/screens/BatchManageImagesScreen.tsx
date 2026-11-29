import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  Platform,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ActiveFilterStrip, type ActiveFilterChip } from '../components/ActiveFilterStrip';
import { AssetDetailRow } from '../components/AssetDetailRow';
import { AssetFilterDrawer, FilterOptionChip } from '../components/AssetFilterDrawer';
import { SimilarModeFilterSection } from '../components/SimilarModeFilterSection';
import { AssetPeekModal } from '../components/AssetPeekModal';
import { BatchImageOrganizePanel } from '../components/BatchImageOrganizePanel';
import { PersonalStealthCurtain } from '../components/PersonalStealthCurtain';
import { useAssetListPreferences } from '../services/assetListPreferences';
import { emitAssetDeleted } from '../services/assetMutationEvents';
import { emitTaxonomyChanged } from '../taxonomy';
import { AppDialog } from '../components/AppDialog';
import { AlbumSaveDialog } from '../components/AlbumSaveDialog';
import { EmptyState } from '../components/EmptyState';
import { PageStateBlock } from '../components/PageStateBlock';
import { ScreenScaffold } from '../components/ScreenScaffold';
import type { HeroSourceRect } from '../components/SharedAssetHeroOverlay';
import { SortMenuButton } from '../components/SortMenuButton';
import { GallerySkeleton } from '../components/GallerySkeleton';
import {
  FilterIcon,
  GalleryCompactHeader,
  GalleryStatusBarShield,
  galleryHeaderStyles,
  GalleryNormalHeader,
  useCompactHeaderAnimation,
} from '../components/GalleryHeaders';
import { GallerySelectAllIconButton } from '../components/GallerySelectionActions';
import { GalleryToolbarRow } from '../components/GalleryToolbarRow';
import { ThumbnailTile } from '../components/ThumbnailTile';
import {
  VirtualizedAssetCollection,
  type RenderAssetContext,
  type VirtualizedAssetCollectionHandle,
} from '../components/VirtualizedAssetCollection';
import { commonButtonCopy } from '../constants/copy';
import { DEFAULT_GROUP_TYPE } from '../constants/groups';
import { groupRepository, imageRepository, importTemplateRepository, runWithDatabaseSpace, tagRepository, type ImageListItem, type ImageSortOrder, type ImportTemplateRecord, type PixorySpace } from '../database';
import { colors, componentTokens, layout, metrics, radius, rhythm, spacing, typography } from '../design/tokens';
import { useScreenLoad } from '../hooks/useScreenLoad';
import { useEdgeFilterDrawerGesture } from '../hooks/useEdgeFilterDrawerGesture';
import { useMediaCursorCollection } from '../hooks/useMediaCursorCollection';
import {
  buildOrderedIdsKey,
  resolveSingleSeedNotice,
  resolveVisualEmptyGuidance,
  useGalleryVisualFilters,
} from '../hooks/useGalleryVisualFilters';
import { useSubmitState } from '../hooks/useSubmitState';
import { getFileInfo } from '../services/fileStorageService';
import { captureBatchUndoSnapshot, restoreBatchUndoSnapshot } from '../services/batchUndoService';
import { MAX_FILE_TASK_CONCURRENCY, settleFileTasksWithConcurrency } from '../services/boundedFileConcurrency';
import { devLog } from '../utils/dev';
import {
  applySelectionRules,
  BATCH_SELECTION_RULE_OPTIONS,
  normalizeSelectionRuleKeys,
  type BatchSelectionRuleKey,
  type BatchSelectionRulesResult,
} from '../utils/batchSelectionRules';
import { useToast } from '../components/AppToast';
import type { ImageViewerContext } from '../navigation/imageViewerContext';

type BatchSource = 'ip-detail' | 'all-images' | 'group-images';
type InitialBatchMode = 'idle' | 'replace-group' | 'add-tags' | 'apply-template';

interface BatchManageImagesScreenProps {
  ipId: number;
  space?: PixorySpace;
  source: BatchSource;
  groupId?: number | null;
  importBatchId?: number | null;
  scopeImageIds?: number[];
  initialSelectedImageIds?: number[];
  initialMode?: InitialBatchMode;
  refreshToken: number;
  onBack: () => void;
  onImportImages: () => void;
  onOpenImage: (imageId: number, context: ImageViewerContext, heroOriginRect?: HeroSourceRect | null) => void;
  onOpenImageDetail: (imageId: number) => void;
  onChanged: () => void;
  onDeleted: () => void;
  onSendToAi?: (images: ImageListItem[]) => void;
}

export function BatchManageImagesScreen({
  ipId,
  space = 'normal',
  source,
  groupId = null,
  importBatchId = null,
  scopeImageIds,
  initialSelectedImageIds = [],
  initialMode = 'idle',
  refreshToken,
  onBack,
  onImportImages,
  onOpenImage,
  onOpenImageDetail,
  onChanged,
  onDeleted,
  onSendToAi,
}: BatchManageImagesScreenProps) {
  const { showToast, showUndoSnackbar } = useToast();
  const {
    viewMode,
    densityState,
    cardPresentation,
    setViewMode,
    setDensityState,
    toggleCardPresentation,
  } = useAssetListPreferences(space, 'createdAtDesc');
  const scrollViewRef = useRef<ComponentRef<typeof View> | null>(null);
  const collectionRef = useRef<VirtualizedAssetCollectionHandle | null>(null);
  const [peekImage, setPeekImage] = useState<ImageListItem | null>(null);
  const [sortOrder, setSortOrder] = useState<ImageSortOrder>(() => (importBatchId != null ? 'sourceOrderAsc' : 'createdAtDesc'));
  const {
    similarSeedImage,
    similarityMode,
    setSimilarityMode,
    paletteToneVariant,
    setPaletteToneVariant,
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
    resetKey: `${space}:${ipId}:${groupId ?? ''}:${importBatchId ?? ''}`,
    onToast: showToast,
  });
  const { data, isLoading, errorMessage, reload } = useScreenLoad<{
    importTemplates: ImportTemplateRecord[];
  }>(
    async () => {
      return runWithDatabaseSpace(space, async (db) => {
        const importTemplates = await importTemplateRepository.findAll(db);
        return { importTemplates };
      });
    },
    ['BatchManageImagesScreen', groupId, importBatchId, ipId, refreshToken, scopeImageIds?.join(',') ?? '', space],
    {
      formatError: (error) => {
        const message = error instanceof Error ? error.message : '未知错误';
        return `读取批量管理数据失败：${message}`;
      },
      initialData: { importTemplates: [] },
      deferUntilInteractions: true,
    }
  );
  const { submitError, clearSubmitError, runSubmit } = useSubmitState();
  const [isFilterDrawerOpen, setIsFilterDrawerOpen] = useState(false);
  const [selectedImageIds, setSelectedImageIds] = useState<number[]>(() => [...new Set(initialSelectedImageIds)]);
  const [isDeleteDialogVisible, setIsDeleteDialogVisible] = useState(false);
  const [activeRuleKeys, setActiveRuleKeys] = useState<BatchSelectionRuleKey[]>([]);
  const [activeRule, setActiveRule] = useState<BatchSelectionRulesResult | null>(null);
  const [isAlbumDialogVisible, setIsAlbumDialogVisible] = useState(false);
  const [isSavingToAlbum, setIsSavingToAlbum] = useState(false);

  const baseRequest = {
    groupId: groupId ?? undefined,
    importBatchId: importBatchId ?? undefined,
    ipId: scopeImageIds == null && importBatchId == null && groupId == null ? ipId : undefined,
    mediaType:
      similarSeedImage && similarityMode !== 'palette'
        ? ('image' as const)
        : ('all' as const),
    orderBy: sortOrder,
    preserveImageIdsOrder: preserveImageIdsOrder || undefined,
  };
  const { data: similarIds, isLoading: isSimilarityLoading, errorMessage: similarityErrorMessage, reload: reloadSimilarity } = useScreenLoad<number[] | null>(
    async () => {
      if (!similarSeedImage) {
        return null;
      }
      return runWithDatabaseSpace(space, async (db) => {
        const visualIds = await imageRepository.findVisuallySimilarIds(db, similarSeedImage, {
          ...baseRequest,
          similarityMode,
          paletteToneVariant,
        });
        if (scopeImageIds) {
          const scopeSet = new Set(scopeImageIds);
          return visualIds.filter((id) => scopeSet.has(id));
        }
        return visualIds;
      });
    },
    [
      groupId,
      importBatchId,
      ipId,
      paletteToneVariant,
      refreshToken,
      scopeImageIds?.join(',') ?? '',
      similarSeedImage?.dominantHue,
      similarSeedImage?.id,
      similarSeedImage?.visualFeaturesVersion,
      similarSeedImage?.visualHash,
      similarityMode,
      sortOrder,
      space,
    ],
    { enabled: similarSeedImage !== null, initialData: null, deferUntilInteractions: true }
  );
  const similarityKey = similarSeedImage
    ? isSimilarityLoading || similarIds == null
      ? `pending:${similarSeedImage.id}:${similarityMode}:${paletteToneVariant}`
      : `ready:${similarSeedImage.id}:${similarityMode}:${paletteToneVariant}:${preserveImageIdsOrder ? 'rel' : 'sort'}:${buildOrderedIdsKey(similarIds)}`
    : 'off';
  const isMediaEnabled = !similarSeedImage || (!isSimilarityLoading && similarIds != null);
  const media = useMediaCursorCollection({
    enabled: isMediaEnabled,
    formatError: (loadError) => `读取批量管理数据失败：${loadError instanceof Error ? loadError.message : '未知错误'}`,
    request: {
      ...baseRequest,
      imageIds: similarSeedImage ? similarIds ?? [] : scopeImageIds,
    },
    requestKey: JSON.stringify([space, ipId, groupId, importBatchId, scopeImageIds, refreshToken, similarityMode, paletteToneVariant, preserveImageIdsOrder, sortOrder, similarityKey]),
    space,
  });
  const images = media.items;
  const combinedLoading = isLoading || (isMediaEnabled && media.isLoading) || (similarSeedImage !== null && isSimilarityLoading);
  const combinedError = errorMessage ?? similarityErrorMessage ?? media.errorMessage;
  const reloadAll = () => {
    reload();
    reloadSimilarity();
    media.reload();
  };
  const insets = useSafeAreaInsets();
  const statusBarTop = Platform.OS === 'android'
    ? Math.max(StatusBar.currentHeight ?? 0, insets.top)
    : insets.top;
  const scrollY = useSharedValue(0);
  const scrollOffsetRef = useRef(0);
  const { compactHeaderStyle, compactAnimatedProps, heroStyle, heroAnimatedProps } = useCompactHeaderAnimation(scrollY, {
    threshold: [85, 115],
    translateYRange: [5, 0],
  });

  const resetKey = useMemo(
    () => JSON.stringify([space, ipId, groupId, importBatchId, similarityMode, paletteToneVariant, preserveImageIdsOrder, sortOrder, similarSeedImage?.id ?? null]),
    [groupId, importBatchId, ipId, paletteToneVariant, preserveImageIdsOrder, similarSeedImage?.id, similarityMode, sortOrder, space],
  );

  useEffect(() => {
    scrollY.value = 0;
    scrollOffsetRef.current = 0;
  }, [resetKey, scrollY]);

  useEffect(() => {
    if (!combinedLoading && !similarSeedImage && images.length === 0) {
      scrollY.value = 0;
      scrollOffsetRef.current = 0;
    }
  }, [combinedLoading, images.length, scrollY, similarSeedImage]);

  const importTemplates = data?.importTemplates ?? [];
  const visibleImageIds = useMemo(() => images.map((image) => image.id), [images]);
  const selectedImages = useMemo(
    () => images.filter((image) => selectedImageIds.includes(image.id)),
    [images, selectedImageIds]
  );
  const selectedCount = selectedImages.length;
  const allSelected = images.length > 0 && selectedCount === images.length;
  const activeFilterChips = visualFilterChips;

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const y = event.nativeEvent.contentOffset.y;
      scrollY.value = y;
      scrollOffsetRef.current = y;
    },
    [scrollY],
  );

  const swipeFilterDrawerPanResponder = useEdgeFilterDrawerGesture({
    enabled: !isFilterDrawerOpen && selectedCount === 0,
    edgeWidth: 24,
    onOpenDrawer: () => setIsFilterDrawerOpen(true),
  });

  useEffect(() => {
    if ((isMediaEnabled && media.isLoading) || (similarSeedImage !== null && isSimilarityLoading)) {
      return;
    }
    setSelectedImageIds((current) => {
      if (current.length === 0) {
        return current;
      }
      const visibleSet = new Set(visibleImageIds);
      const next = current.filter((imageId) => visibleSet.has(imageId));
      return next.length === current.length ? current : next;
    });
  }, [isMediaEnabled, isSimilarityLoading, media.isLoading, similarSeedImage, visibleImageIds]);

  useEffect(() => {
    if (!submitError) {
      return;
    }
    showToast(submitError);
    if (selectedCount > 0) {
      clearSubmitError();
    }
  }, [clearSubmitError, selectedCount, showToast, submitError]);

  const toggleImageSelection = useCallback((imageId: number) => {
    setActiveRuleKeys([]);
    setActiveRule(null);
    setSelectedImageIds((current) =>
      current.includes(imageId) ? current.filter((item) => item !== imageId) : [...current, imageId]
    );
  }, []);

  function handleOpenImage(imageId: number) {
    if (selectedCount > 0) {
      toggleImageSelection(imageId);
      return;
    }
    openViewerDirect(imageId);
  }

  function openViewerDirect(imageId: number, explicitAsset?: ImageListItem | null) {
    const asset = explicitAsset ?? images.find((i) => i.id === imageId);
    if (asset?.mediaType === 'video') {
      onOpenImageDetail(imageId);
      return;
    }

    const viewerContext = getImageViewerContext();
    void (collectionRef.current?.measureAssetRect(imageId) ?? Promise.resolve(null))
      .catch(() => null)
      .then((heroRect) => {
        const thumbnailUri = asset?.coverThumbnailFileUri ?? asset?.thumbnailFileUri ?? null;
        onOpenImage(
          imageId,
          viewerContext,
          heroRect
            ? {
                ...heroRect,
                thumbnailUri,
                assetWidth: asset?.width,
                assetHeight: asset?.height,
                dominantHex: asset?.dominantHex,
              }
            : null,
        );
      });
  }

  function handlePeekImage(imageId: number) {
    const asset = images.find((i) => i.id === imageId);
    if (asset) {
      setPeekImage(asset);
    }
  }

  const handleOpenImageRef = useRef(handleOpenImage);
  handleOpenImageRef.current = handleOpenImage;
  const handlePeekImageRef = useRef(handlePeekImage);
  handlePeekImageRef.current = handlePeekImage;
  const handleTilePress = useCallback((imageId: number) => handleOpenImageRef.current(imageId), []);
  const handleTileLongPress = useCallback((imageId: number) => handlePeekImageRef.current(imageId), []);

  function handleFindSimilarVisual(seed: ImageListItem) {
    setActiveRuleKeys([]);
    setActiveRule(null);
    startSimilarVisual(seed);
  }

  function getImageViewerContext(): ImageViewerContext {
    if (similarSeedImage) {
      return {
        type: 'image-scope',
        imageIds:
          similarIds && similarIds.length > 0
            ? similarIds
            : images.filter((item) => item.mediaType === 'image').map((item) => item.id),
        label: '批量管理 · 同频筛选',
        orderBy: sortOrder,
        space,
      };
    }

    if (scopeImageIds != null) {
      return { type: 'image-scope', imageIds: scopeImageIds, label: '当前堆', orderBy: sortOrder, space };
    }

    if (importBatchId != null) {
      return { type: 'import-batch', ipId, importBatchId, space };
    }

    if (groupId != null) {
      return { type: 'group', ipId, groupId, orderBy: sortOrder, space };
    }

    return { type: 'ip-all', ipId, filter: { type: 'all' }, orderBy: sortOrder, space };
  }

  function handleSelectAllToggle() {
    setActiveRuleKeys([]);
    setActiveRule(null);
    setSelectedImageIds(allSelected ? [] : visibleImageIds);
  }

  function selectByRule(rule: 'visible' | 'invert' | BatchSelectionRuleKey) {
    if (rule === 'visible') {
      setActiveRuleKeys([]);
      setActiveRule(null);
      setSelectedImageIds(visibleImageIds);
      return;
    }

    if (rule === 'invert') {
      setActiveRuleKeys([]);
      setActiveRule(null);
      const selectedSet = new Set(selectedImageIds);
      setSelectedImageIds(visibleImageIds.filter((imageId) => !selectedSet.has(imageId)));
      return;
    }

    const rawRuleKeys = activeRuleKeys.includes(rule)
      ? activeRuleKeys.filter((item) => item !== rule)
      : [...activeRuleKeys, rule];
    const nextRuleKeys = normalizeSelectionRuleKeys(rawRuleKeys);

    if (nextRuleKeys.length === 0) {
      setActiveRuleKeys([]);
      setActiveRule(null);
      setSelectedImageIds([]);
      return;
    }

    try {
      const result = applySelectionRules({
        images,
        selectedImageIds,
        rule,
        rules: nextRuleKeys,
        importBatchId,
      });
      setActiveRuleKeys(nextRuleKeys);
      setActiveRule(result);
      setSelectedImageIds(result.imageIds);
    } catch (error) {
      const message = error instanceof Error ? error.message : '请选择基准图片。';
      showToast(message);
    }
  }

  function cancelRuleSelection() {
    setActiveRuleKeys([]);
    setActiveRule(null);
    setSelectedImageIds([]);
  }

  function showUndoToast(message: string, undoSnapshot: Awaited<ReturnType<typeof captureBatchUndoSnapshot>>) {
    showUndoSnackbar({
      message,
      onUndo: () => {
        void (async () => {
          try {
            const restoredCount = await runWithDatabaseSpace(space, (db) => restoreBatchUndoSnapshot(db, undoSnapshot));
            if (restoredCount > 0) {
              onChanged();
              reloadAll();
              showToast(`已撤销 ${restoredCount} 张`);
            }
          } catch (error) {
            const errorMsg = error instanceof Error ? error.message : '未知错误';
            showToast(`撤销失败：${errorMsg}`);
          }
        })();
      },
    });
  }

  async function handleApplyTemplate(template: ImportTemplateRecord) {
    if (selectedCount === 0) {
      throw new Error('请先选择至少一张图片。');
    }

    const undoSnapshot = await runWithDatabaseSpace(space, (db) => captureBatchUndoSnapshot(db, selectedImageIds));
    const groupChangedCount = await runWithDatabaseSpace(space, async (db) => {
      const existingGroup = await groupRepository.findByIpIdAndName(db, ipId, template.groupName);
      const group = existingGroup ?? (await groupRepository.create(db, { ipId, name: template.groupName, type: DEFAULT_GROUP_TYPE }));
      const changedCount = await imageRepository.updateManyGroup(db, selectedImageIds, group.id);
      await tagRepository.addTagsToImages(db, selectedImageIds, template.tags);
      await imageRepository.updateManyNote(db, selectedImageIds, template.note);
      await imageRepository.updateManyFavorite(db, selectedImageIds, template.isFavorite);
      return changedCount;
    });

    emitTaxonomyChanged(space, 'all');
    reloadAll();
    onChanged();
    showUndoToast(`已套用模板到 ${Math.max(groupChangedCount, selectedCount)} 张`, undoSnapshot);
  }

  function handleSaveToAlbum() {
    if (selectedCount === 0) {
      showToast('请先选择至少一张图片');
      return;
    }

    setIsAlbumDialogVisible(true);
  }

  function confirmSoftDelete() {
    setIsDeleteDialogVisible(false);
    void runSubmit(
      async () => {
        const undoSnapshot = await runWithDatabaseSpace(space, (db) => captureBatchUndoSnapshot(db, selectedImageIds));
        const imageCopies = [...selectedImages];
        const deletedCount = await runWithDatabaseSpace(space, (db) => imageRepository.softDeleteMany(db, selectedImageIds));
        if (deletedCount === 0) {
          throw new Error('没有可删除的图片。');
        }
        for (const id of selectedImageIds) {
          emitAssetDeleted(space, id);
        }

        const deletedRows = await runWithDatabaseSpace(space, (db) => imageRepository.findByIds(
          db,
          imageCopies.map((image) => image.id),
          { includeDeleted: true, mediaType: 'all' }
        ));
        const deletedAtById = new Map(deletedRows.map((image) => [image.id, image.deletedAt]));
        const settledVerification = await settleFileTasksWithConcurrency(
          imageCopies,
          MAX_FILE_TASK_CONCURRENCY,
          async (image) => {
            const [originalInfo, thumbnailInfo] = await Promise.all([
              getFileInfo(image.originalFileUri),
              image.thumbnailFileUri ? getFileInfo(image.thumbnailFileUri) : Promise.resolve(null),
            ]);

            return {
              imageId: image.id,
              originalFileUri: image.originalFileUri,
              thumbnailFileUri: image.thumbnailFileUri,
              originalExists: originalInfo.exists && !originalInfo.isDirectory,
              thumbnailExists: image.thumbnailFileUri
                ? Boolean(thumbnailInfo?.exists && !thumbnailInfo.isDirectory)
                : true,
              originalSize: originalInfo.size,
              thumbnailSize: thumbnailInfo?.size ?? null,
              deletedAt: deletedAtById.get(image.id) ?? null,
            };
          }
        );
        const verification = settledVerification.map((result, index) => result.status === 'fulfilled'
          ? result.value
          : {
              imageId: imageCopies[index].id,
              originalFileUri: imageCopies[index].originalFileUri,
              thumbnailFileUri: imageCopies[index].thumbnailFileUri,
              originalExists: false,
              thumbnailExists: false,
              originalSize: null,
              thumbnailSize: null,
              deletedAt: deletedAtById.get(imageCopies[index].id) ?? null,
            });

        devLog('Pixory batch delete verification JSON:', JSON.stringify(verification));

        const missingFiles = verification.filter(
          (item) =>
            !item.originalExists ||
            !item.thumbnailExists ||
            (item.originalSize ?? 0) <= 0 ||
            (item.thumbnailSize ?? 0) <= 0
        );
        if (missingFiles.length > 0) {
          throw new Error('软删除后发现文件缺失，请检查本地存储状态。');
        }

        showUndoToast(`已移入回收站 ${deletedCount} 张`, undoSnapshot);
        onDeleted();
      },
      {
        formatError: (error) => {
          const message = error instanceof Error ? error.message : '未知错误';
          return `批量删除失败：${message}`;
        },
      }
    );
  }

  const renderGalleryAsset = useCallback(
    (image: ImageListItem, index: number, fillCell: boolean, renderCtx?: RenderAssetContext) =>
      viewMode === 'detail' ? (
        <AssetDetailRow
          image={image}
          isSelectionMode={true}
          onLongPress={handleTileLongPress}
          onPress={handleTilePress}
          selected={selectedImageIds.includes(image.id)}
          space={space}
        />
      ) : (
        <ThumbnailTile
          aspectRatio={fillCell ? 'auto' : renderCtx?.aspectRatio ?? componentTokens.thumbnail.squareAspectRatio}
          cardPresentation={renderCtx?.cardPresentation}
          containerStyle={fillCell ? styles.fillCell : undefined}
          densityTokens={renderCtx?.densityTokens}
          image={image}
          imageHeight={renderCtx?.imageHeight}
          index={index}
          isSelectionMode={true}
          isTallOverflow={renderCtx?.isTallOverflow}
          onLongPress={handleTileLongPress}
          onPress={handleTilePress}
          selected={selectedImageIds.includes(image.id)}
          space={space}
        />
      ),
    [handleTileLongPress, handleTilePress, selectedImageIds, space, viewMode],
  );

  const singleSeedNotice = useMemo(
    () =>
      resolveSingleSeedNotice({
        similarSeedImage,
        isLoading: combinedLoading,
        items: images,
        similarityMode,
        onSwitchBalancedMode: () => setSimilarityMode('balanced'),
        onClearSimilarSeed: resetAllVisualFilters,
      }),
    [combinedLoading, images, resetAllVisualFilters, setSimilarityMode, similarSeedImage, similarityMode],
  );

  const isLibraryEmpty = !combinedLoading && !similarSeedImage && images.length === 0;
  const isInitialBatchLoading =
    isLoading || (!similarSeedImage && combinedLoading && images.length === 0);
  const showFallbackStateHeader =
    isInitialBatchLoading || Boolean(combinedError) || isLibraryEmpty;
  const shouldHideFooter = isLibraryEmpty || combinedLoading || images.length === 0;

  const footer = shouldHideFooter ? undefined : (
    <BatchImageOrganizePanel
      allowEmptyDock={true}
      currentGroupId={groupId ?? null}
      dockTemplateShortcut={true}
      enableUndoSnackbar={true}
      hideExpandedCloseButton={true}
      hideMoveIpAction={true}
      importTemplates={importTemplates}
      initialMode={initialMode}
      onApplyTemplate={handleApplyTemplate}
      onChanged={() => {
        reloadAll();
        onChanged();
      }}
      onClearSelection={() => setSelectedImageIds([])}
      onDeleted={onDeleted}
      onFindSimilarVisual={handleFindSimilarVisual}
      onRequestDeleteSelected={() => setIsDeleteDialogVisible(true)}
      onRequestSaveToAlbum={handleSaveToAlbum}
      onSendToAi={onSendToAi}
      selectedImages={selectedImages}
      showSplitFavoriteActions={true}
      space={space}
      totalAvailableCount={media.totalCount ?? undefined}
      totalCount={images.length}
    />
  );

  return (
    <>
    <View style={styles.host} {...swipeFilterDrawerPanResponder.panHandlers}>
    <ScreenScaffold backgroundColor={colors.background.surface} decorativeTitle="Batch" footer={footer} footerNaked={true} onBack={onBack} showHeader={false} fullScreen={true} contentContainerStyle={{ paddingHorizontal: 0, paddingTop: 0, paddingBottom: 0, gap: 0, flex: 1 }}>
      {!showFallbackStateHeader ? <GalleryStatusBarShield /> : null}
      
      {showFallbackStateHeader ? (
        <GalleryCompactHeader
          title={`已选择 ${selectedCount} 张`}
          count={undefined}
          space={space}
          onBack={onBack}
          staticMode={true}
        />
      ) : (
        <GalleryCompactHeader
          title={`已选择 ${selectedCount} 张`}
          count={media.totalCount ?? images.length}
          space={space}
          onBack={onBack}
          animatedStyle={compactHeaderStyle}
          animatedProps={compactAnimatedProps}
          rightActions={
            <>
              <GallerySelectAllIconButton
                allSelected={allSelected}
                compact={true}
                disabled={images.length === 0}
                onPress={handleSelectAllToggle}
              />
              {selectedCount === 0 ? <SortMenuButton compact={true} onChange={handleChangeSortOrder} orderBy={sortOrder} space={space} /> : null}
              <Pressable accessibilityLabel="打开批量筛选与规则" accessibilityRole="button" accessibilityState={{ expanded: isFilterDrawerOpen }} hitSlop={8} style={galleryHeaderStyles.filterButton} onPress={() => setIsFilterDrawerOpen(true)}>
                <FilterIcon color={activeRuleKeys.length > 0 || Boolean(similarSeedImage) ? colors.text.primary : colors.text.secondary} />
              </Pressable>
            </>
          }
        />
      )}

      <AssetFilterDrawer
        activeFilterCount={activeRuleKeys.length + (similarSeedImage ? 1 : 0)}
        onClose={() => setIsFilterDrawerOpen(false)}
        onResetAll={() => {
          setActiveRuleKeys([]);
          setActiveRule(null);
          resetAllVisualFilters();
        }}
        resultCount={media.totalCount ?? images.length}
        space={space}
        visible={isFilterDrawerOpen}
      >
        <View style={styles.drawerSections}>
          <Text style={styles.drawerSectionTitle}>快捷选择</Text>
          <View style={styles.filterOptionGrid}>
            <FilterOptionChip label="当前已加载" selected={false} onPress={() => { selectByRule('visible'); setIsFilterDrawerOpen(false); }} />
            <FilterOptionChip label="反选" selected={false} onPress={() => { selectByRule('invert'); setIsFilterDrawerOpen(false); }} />
          </View>
        </View>

        <View style={styles.drawerSections}>
          <Text style={styles.drawerSectionTitle}>状态筛选</Text>
          <View style={styles.filterOptionGrid}>
            {source !== 'group-images' ? <FilterOptionChip label="未分组" selected={activeRuleKeys.includes('ungrouped')} onPress={() => { selectByRule('ungrouped'); setIsFilterDrawerOpen(false); }} /> : null}
            <FilterOptionChip label="无标签" selected={activeRuleKeys.includes('untagged')} onPress={() => { selectByRule('untagged'); setIsFilterDrawerOpen(false); }} />
          </View>
        </View>

        <View style={styles.drawerSections}>
          <Text style={styles.drawerSectionTitle}>视图排版</Text>
          <View style={styles.filterOptionGrid}>
            <FilterOptionChip label="瀑布流" selected={viewMode === 'masonry'} onPress={() => { setViewMode('masonry'); setIsFilterDrawerOpen(false); }} />
            <FilterOptionChip label="宫格展示" selected={viewMode === 'grid'} onPress={() => { setViewMode('grid'); setIsFilterDrawerOpen(false); }} />
            <FilterOptionChip label="自适应排版" selected={viewMode === 'justified'} onPress={() => { setViewMode('justified'); setIsFilterDrawerOpen(false); }} />
            <FilterOptionChip label="详细信息" selected={viewMode === 'detail'} onPress={() => { setViewMode('detail'); setIsFilterDrawerOpen(false); }} />
          </View>
        </View>

        <View style={styles.drawerSections}>
          <Text style={styles.drawerSectionTitle}>规则模式</Text>
          <View style={styles.filterOptionGrid}>
            {BATCH_SELECTION_RULE_OPTIONS.filter((option) =>
              option.key !== 'same-size' &&
              option.key !== 'filename-prefix' &&
              !(source === 'group-images' && option.key === 'ungrouped')
            ).map((option) => (
              <FilterOptionChip
                key={option.key}
                label={option.label}
                onPress={() => { selectByRule(option.key); setIsFilterDrawerOpen(false); }}
                selected={activeRuleKeys.includes(option.key)}
              />
            ))}
          </View>
        </View>

        {similarSeedImage ? (
          <SimilarModeFilterSection
            onChangePaletteToneVariant={setPaletteToneVariant}
            onChangeSimilarityMode={setSimilarityMode}
            paletteToneVariant={paletteToneVariant}
            similarityMode={similarityMode}
          />
        ) : null}
      </AssetFilterDrawer>

      <PageStateBlock
        loadingComponent={<GallerySkeleton columns={viewMode === 'grid' ? densityState.grid : densityState.masonry} justifiedTargetHeight={densityState.justified} viewMode={viewMode} />}
        emptyActionLabel={commonButtonCopy.importImages}
        emptyDescription="导入图片后，这里可以用于批量移动分组、加标签、收藏和软删除。"
        emptyIconName="albums-outline"
        emptyTitle="还没有可管理的图片"
        errorMessage={combinedError}
        isEmpty={isLibraryEmpty}
        loading={isInitialBatchLoading}
        loadingDescription="SQLite 图片列表加载完成后，这里会展示可批量操作的图片。"
        loadingTitle="正在读取批量管理列表"
        onEmptyAction={onImportImages}
        onRetry={reloadAll}
      >
        <VirtualizedAssetCollection
          cardPresentation={cardPresentation}
          collectionRef={collectionRef}
          contentContainerStyle={{ paddingBottom: insets.bottom + metrics.bottomActionHeight + spacing[5] }}
          densityState={densityState}
          emptyComponent={
            combinedLoading && images.length === 0 ? (
              <GallerySkeleton
                columns={viewMode === 'grid' ? densityState.grid : densityState.masonry}
                justifiedTargetHeight={densityState.justified}
                viewMode={viewMode}
                withTopInset={false}
              />
            ) : similarSeedImage && !combinedLoading && images.length === 0 ? (
              (() => {
                const guidance = resolveVisualEmptyGuidance({
                  similarSeedImage,
                  similarityMode,
                  onSwitchBalancedMode: () => setSimilarityMode('balanced'),
                  fallbackTitle: '暂无匹配素材',
                  fallbackDescription: '没有找到同频视觉素材，点击清除筛选以返回列表。',
                  fallbackActionLabel: '清除同频筛选',
                  onFallbackAction: resetAllVisualFilters,
                });
                return (
                  <EmptyState
                    actionLabel={guidance.actionLabel}
                    description={guidance.description}
                    iconName="aperture-outline"
                    onAction={guidance.onAction}
                    title={guidance.title}
                  />
                );
              })()
            ) : null
          }
          scrollOffsetRef={scrollOffsetRef}
          scrollY={scrollY}
          isSelectionMode={true}
          selectedIds={selectedImageIds}
          onChangeSelectedIds={(nextIds) => {
            setActiveRuleKeys([]);
            setActiveRule(null);
            setSelectedImageIds(nextIds);
          }}
          onChangeDensityState={setDensityState}
          datasetResetKey={resetKey}
          scrubberBottomInset={(isLibraryEmpty ? 24 : 88) + insets.bottom}
          scrubberSortOrder={sortOrder}
          scrubberTopInset={Math.max(insets.top + 56, statusBarTop + 52)}
          selectableMediaTypes={['image', 'video']}
          headerComponent={<View>
            <GalleryNormalHeader
              title={`已选择 ${selectedCount} 张`}
              count={media.totalCount ?? images.length}
              onBack={onBack}
              animatedStyle={heroStyle}
              animatedProps={heroAnimatedProps}
              topRightActions={
                <Pressable accessibilityLabel="打开批量筛选与规则" accessibilityRole="button" accessibilityState={{ expanded: isFilterDrawerOpen }} hitSlop={8} style={galleryHeaderStyles.advancedFilterButton} onPress={() => setIsFilterDrawerOpen(true)}>
                  <FilterIcon color={activeRuleKeys.length > 0 || similarSeedImage !== null ? colors.text.primary : colors.text.secondary} />
                  <Text style={[galleryHeaderStyles.advancedFilterText, (activeRuleKeys.length > 0 || similarSeedImage !== null) && { color: colors.text.primary, fontWeight: '600' }]}>
                    {activeRuleKeys.length > 0 || similarSeedImage !== null ? '已筛选' : '筛选'}
                  </Text>
                </Pressable>
              }
              bottomContent={
                <View style={{ flex: 1, marginHorizontal: -layout.pagePaddingHorizontal }}>
                  <GalleryToolbarRow
                    cardPresentation={cardPresentation}
                    densityState={densityState}
                    onChangeDensityState={setDensityState}
                    onChangeSortOrder={handleChangeSortOrder}
                    onChangeViewMode={setViewMode}
                    onToggleCardPresentation={toggleCardPresentation}
                    sortOrder={sortOrder}
                    space={space}
                    trailingSlot={
                      <GallerySelectAllIconButton
                        allSelected={allSelected}
                        disabled={images.length === 0}
                        onPress={handleSelectAllToggle}
                      />
                    }
                    viewMode={viewMode}
                  />
                </View>
              }
            />
        {activeRule ? (
          <View style={styles.activeRulePanel}>
            <Text numberOfLines={2} style={styles.activeRuleText}>{activeRule.label} · {activeRule.description}</Text>
            <Pressable onPress={cancelRuleSelection} style={({ pressed }) => [styles.cancelRuleButton, pressed && styles.pressed]}>
              <Text style={styles.cancelRuleText}>取消该规则</Text>
            </Pressable>
          </View>
        ) : null}
        <ActiveFilterStrip
          chips={activeFilterChips}
          notice={singleSeedNotice}
          onClearAll={resetAllVisualFilters}
          onRemoveChip={(key) => {
            if (!handleRemoveVisualChip(key)) {
              resetAllVisualFilters();
            }
          }}
          resultCount={media.totalCount ?? images.length}
        />

          </View>}
          images={images}
          isLoadingMore={media.isLoadingMore}
          listRef={scrollViewRef}
          onEndReached={media.loadMore}
          onScroll={handleScroll}
          renderAsset={renderGalleryAsset}
          viewMode={viewMode}
        />
      </PageStateBlock>
    </ScreenScaffold>
    <AssetPeekModal
      image={peekImage}
      onClose={() => setPeekImage(null)}
      onFindSimilarVisual={handleFindSimilarVisual}
      onOpenDetail={(item) => onOpenImageDetail(item.id)}
      onOpenViewer={(item) => openViewerDirect(item.id, item)}
      onSendToAi={onSendToAi ? (item) => onSendToAi([item]) : undefined}
      space={space}
      visible={Boolean(peekImage)}
    />
    <PersonalStealthCurtain space={space} />
    </View>
    <AppDialog
      danger
      message={`选中的 ${selectedCount} 个素材会进入回收站，原文件与缩略图仍保留在本地。清空回收站前都可以恢复。`}
      onClose={() => setIsDeleteDialogVisible(false)}
      onPrimary={confirmSoftDelete}
      primaryLabel="删除到回收站"
      space={space}
      title="确认删除"
      visible={isDeleteDialogVisible}
    />
    <AlbumSaveDialog
      imageUris={selectedImages.map((image) => image.originalFileUri)}
      isSavingToAlbum={isSavingToAlbum}
      onClose={() => setIsAlbumDialogVisible(false)}
      onError={(message) => showToast(`保存相册失败：${message}`)}
      onSaved={(message) => {
        onChanged();
        showToast(message);
      }}
      onSavingChange={setIsSavingToAlbum}
      space={space}
      visible={isAlbumDialogVisible}
    />
    </>
  );
}

const styles = StyleSheet.create({
  host: {
    flex: 1,
  },
  drawerSections: {
    gap: rhythm.cardContentGap,
  },
  drawerSectionTitle: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    fontWeight: '700',
  },
  filterOptionGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: rhythm.compactGridGap,
  },
  activeRulePanel: {
    alignItems: 'center',
    backgroundColor: colors.background.input,
    borderColor: colors.border.subtle,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: rhythm.cardContentGap,
    marginBottom: rhythm.listCardGap,
    marginHorizontal: layout.pagePaddingHorizontal,
    padding: spacing[2],
  },
  activeRuleText: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    flex: 1,
  },
  cancelRuleButton: {
    borderRadius: radius.pill,
    paddingHorizontal: spacing[2],
    paddingVertical: spacing[1],
  },
  cancelRuleText: {
    ...typography.textStyles.micro,
    color: colors.primary.default,
    fontWeight: '700',
  },
  fillCell: {
    width: '100%',
  },
  pressed: {
    opacity: 0.82,
  },
});






