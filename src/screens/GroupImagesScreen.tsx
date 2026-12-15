import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  Platform,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSharedValue } from 'react-native-reanimated';

import { ActiveFilterStrip, type ActiveFilterChip } from '../components/ActiveFilterStrip';
import { useToast } from '../components/AppToast';
import { AssetDetailRow } from '../components/AssetDetailRow';
import { AssetFilterDrawer, FilterOptionChip } from '../components/AssetFilterDrawer';
import { CrossIpFilterSections } from '../components/taxonomy';
import { AssetPeekModal } from '../components/AssetPeekModal';
import { ContactSheetLoupeModal } from '../components/gallery/ContactSheetLoupeModal';
import { ZineMonographReaderModal } from '../components/gallery/ZineMonographReaderModal';
import { BatchImageOrganizePanel } from '../components/BatchImageOrganizePanel';
import { ChromaticRibbon } from '../components/ChromaticRibbon';
import { SimilarModeFilterSection } from '../components/SimilarModeFilterSection';
import { EmptyState } from '../components/EmptyState';
import { MoodboardEditorModal } from '../components/MoodboardEditorModal';
import { FilterIcon } from '../components/GalleryHeaders';
import { GallerySelectionModeActions } from '../components/GallerySelectionActions';
import { GallerySkeleton } from '../components/GallerySkeleton';
import { GalleryToolbarRow } from '../components/GalleryToolbarRow';
import { glassSurfaceColors } from '../components/GlassPillSurface';
import {
  ImmersiveBottomGlassEdge,
  ImmersiveGlassIconButton,
  ImmersiveImportPillButton,
  ImmersiveIpHeroHeader,
  ImmersiveIpStickyHeader,
  ImmersivePageBackdrop,
} from '../components/ImmersiveIpGalleryChrome';
import { emitAssetPatched } from '../services/assetMutationEvents';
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
import { commonButtonCopy, commonEmptyStateCopy } from '../constants/copy';
import { groupRepository, imageRepository, ipRepository, runWithDatabaseSpace, type GroupCoverContext, type ImageAspectRatioFilter, type ImageListItem, type IpCoverContext, type PixorySpace, type TagMatchMode } from '../database';
import { colors, componentTokens, metrics, radius, rhythm, spacing, typography } from '../design/tokens';
import { useCrossIpFilterScope } from '../hooks/taxonomy/useCrossIpFilterScope';
import { useCollectionMoodboard } from '../hooks/useCollectionMoodboard';
import { useCompactHeaderAnimation } from '../hooks/useCompactHeaderAnimation';
import { useScreenLoad } from '../hooks/useScreenLoad';
import { useEdgeFilterDrawerGesture } from '../hooks/useEdgeFilterDrawerGesture';
import { useImageMultiSelect } from '../hooks/useImageMultiSelect';
import { useIpImmersiveBackdrop } from '../hooks/useIpImmersiveBackdrop';
import { useMediaCursorCollection } from '../hooks/useMediaCursorCollection';
import { useStableBottomInset, useStableTopInset } from '../hooks/useStableTopInset';
import {
  buildOrderedIdsKey,
  resolveSingleSeedNotice,
  resolveVisualEmptyGuidance,
  useGalleryVisualFilters,
} from '../hooks/useGalleryVisualFilters';
import { useAssetListPreferences } from '../services/assetListPreferences';
import { scheduleIdleColorBackfill } from '../services/colorExtractionService';
import type { ImageViewerContext } from '../navigation/imageViewerContext';
import { resolveHueBandById, type ImageColorHueBucket } from '../utils/colorSpectrum';

interface GroupImagesScreenProps {
  ipId: number;
  groupId: number;
  isFocused?: boolean;
  space?: PixorySpace;
  refreshToken: number;
  onBack: () => void;
  onChanged?: () => void;
  onImportImages: () => void;
  onOpenImage: (imageId: number, context: ImageViewerContext, heroOriginRect?: HeroSourceRect | null, heroScopeKey?: string) => void;
  onOpenImageDetail: (imageId: number) => void;
  onStartBatchManagement: (imageId: number) => void;
  onSendToAi?: (images: ImageListItem[]) => void;
}

type GroupResultFileSizeFilter = { label: string; minFileSize?: number; maxFileSize?: number };

interface GroupResultFilterState {
  favorite: boolean;
  recentViewed: boolean;
  similarDuplicate: boolean;
  tagIds: number[];
  tagMatchMode: TagMatchMode;
  untagged: boolean;
  aspectRatio: ImageAspectRatioFilter | null;
  aspectLabel: string | null;
  hueBucket: ImageColorHueBucket | null;
  size: GroupResultFileSizeFilter | null;
}

const SELECTABLE_MEDIA_TYPES = ['image', 'video'] as const;

const EMPTY_GROUP_RESULT_FILTERS: GroupResultFilterState = {
  aspectLabel: null,
  aspectRatio: null,
  favorite: false,
  hueBucket: null,
  recentViewed: false,
  similarDuplicate: false,
  size: null,
  tagIds: [],
  tagMatchMode: 'all',
  untagged: false,
};

export function GroupImagesScreen({
  ipId,
  groupId,
  isFocused = true,
  space = 'normal',
  refreshToken,
  onBack,
  onChanged,
  onImportImages,
  onOpenImage,
  onOpenImageDetail,
  onSendToAi,
}: GroupImagesScreenProps) {
  const { showToast } = useToast();
  const heroScopeKey = `group-images:${groupId}:${useId()}`;
  const [activeFilters, setActiveFilters] = useState<GroupResultFilterState>(EMPTY_GROUP_RESULT_FILTERS);
  const [isFilterDrawerOpen, setIsFilterDrawerOpen] = useState(false);
  const [isMoodboardEditorOpen, setIsMoodboardEditorOpen] = useState(false);
  const [isContactSheetVisible, setIsContactSheetVisible] = useState(false);
  const [isZineVisible, setIsZineVisible] = useState(false);
  const [peekImage, setPeekImage] = useState<ImageListItem | null>(null);
  const [peekOriginRect, setPeekOriginRect] = useState<HeroSourceRect | null>(null);
  const {
    viewMode,
    sortOrder,
    densityState,
    cardPresentation,
    setViewMode,
    setSortOrder,
    setDensityState,
    toggleCardPresentation,
  } = useAssetListPreferences(space, 'createdAtDesc');
  const visualFilters = useGalleryVisualFilters({
    space,
    sortOrder,
    setSortOrder,
    resetKey: `${space}:${ipId}:${groupId}`,
    drawerOpen: isFilterDrawerOpen,
    hueBucket: activeFilters.hueBucket,
    onToast: showToast,
  });
  const {
    similarSeedImage,
    toneFilter,
    setToneFilter,
    includeSecondaryPalette,
    setIncludeSecondaryPalette,
    toggleIncludeSecondaryPalette,
    similarityMode,
    setSimilarityMode,
    paletteToneVariant,
    setPaletteToneVariant,
    preserveImageIdsOrder,
    coverage,
    startSimilarVisual,
    handleChangeSortOrder,
    resetAllVisualFilters,
    visualFilterLabels,
    visualFilterChips,
    handleRemoveVisualChip,
  } = visualFilters;
  const scrollViewRef = useRef<ComponentRef<typeof View> | null>(null);
  const collectionRef = useRef<VirtualizedAssetCollectionHandle | null>(null);
  const isMountedRef = useRef(true);
  const activeSpaceRef = useRef(space);
  activeSpaceRef.current = space;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const [drawerLoadedScopeKey, setDrawerLoadedScopeKey] = useState<string | null>(null);
  const drawerScopeKey = `${space}:${ipId}:${groupId}:${refreshToken}`;
  const shouldLoadDrawerTags =
    isFilterDrawerOpen || activeFilters.tagIds.length > 0 || drawerLoadedScopeKey === drawerScopeKey;

  useEffect(() => {
    if (isFilterDrawerOpen) {
      setDrawerLoadedScopeKey(drawerScopeKey);
    }
  }, [drawerScopeKey, isFilterDrawerOpen]);

  useEffect(() => {
    return scheduleIdleColorBackfill(space);
  }, [refreshToken, space]);

  useEffect(() => {
    if (!isFilterDrawerOpen) {
      return;
    }
    return scheduleIdleColorBackfill(space, { priority: true });
  }, [isFilterDrawerOpen, space]);

  const { data, isLoading: isMetadataLoading, errorMessage: metadataErrorMessage, reload: reloadMetadata } = useScreenLoad<{
    ipCover: IpCoverContext | null;
    groupCover: GroupCoverContext | null;
  }>(
    async () => {
      return runWithDatabaseSpace(space, async (db) => {
        const [ipCover, groupCover] = await Promise.all([
          ipRepository.findCoverContextById(db, ipId),
          groupRepository.findCoverContextById(db, groupId),
        ]);
        if (!groupCover) {
          throw new Error('没有找到这个分组。');
        }
        return { ipCover, groupCover };
      });
    },
    ['GroupImagesScreen:meta', groupId, ipId, refreshToken, space],
    {
      formatError: (error) => {
        const message = error instanceof Error ? error.message : '未知错误';
        return message === '没有找到这个分组。' ? message : `读取分组图片失败：${message}`;
      },
      initialData: { groupCover: null, ipCover: null },
      deferUntilInteractions: true,
    }
  );
  const ipCover = data?.ipCover ?? null;
  const groupCover = data?.groupCover ?? null;
  const resolvedCoverContext = useMemo<IpCoverContext | null>(() => {
    if (groupCover?.coverThumbnailFileUri && ipCover) {
      return {
        ip: ipCover.ip,
        coverImageAssetId: groupCover.coverImageAssetId,
        coverThumbnailFileUri: groupCover.coverThumbnailFileUri,
        coverDominantHex: groupCover.coverDominantHex,
        coverPaletteJson: groupCover.coverPaletteJson,
      };
    }
    return ipCover;
  }, [groupCover, ipCover]);
  const { coverUri: headerCoverUri, coverBlurRadius: headerCoverBlurRadius, theme: backdropTheme } =
    useIpImmersiveBackdrop(resolvedCoverContext, space);

  const drawerScope = useCrossIpFilterScope(space, {
    enabled: shouldLoadDrawerTags,
    fixedIpId: ipId,
    refreshToken,
  });

  const needsIndependentCoverUris =
    sortOrder !== 'createdAtDesc' ||
    similarSeedImage !== null ||
    toneFilter !== null ||
    includeSecondaryPalette ||
    activeFilters.favorite ||
    activeFilters.untagged ||
    activeFilters.recentViewed ||
    activeFilters.similarDuplicate ||
    Boolean(activeFilters.hueBucket || activeFilters.aspectRatio || activeFilters.size) ||
    activeFilters.tagIds.length > 0;
  const unfilteredCoverCacheRef = useRef<{ scopeKey: string; uris: string[] }>({
    scopeKey: '',
    uris: [],
  });
  const hasCachedUnfilteredCovers =
    unfilteredCoverCacheRef.current.scopeKey === drawerScopeKey &&
    unfilteredCoverCacheRef.current.uris.length > 0;
  const { data: independentCoverUris = [], reload: reloadCoverUris } = useScreenLoad<string[]>(
    async () =>
      runWithDatabaseSpace(space, (db) =>
        imageRepository.findRecentCoverUrisByGroupId(db, groupId, 4),
      ),
    ['GroupImagesScreen:covers', groupId, refreshToken, space],
    {
      enabled: needsIndependentCoverUris && !hasCachedUnfilteredCovers,
      initialData: [],
    }
  );
  const mediaRequest = {
    aspectRatio: activeFilters.aspectRatio ?? undefined,
    favoritesOnly: activeFilters.favorite || undefined,
    groupId,
    hueBucket: activeFilters.hueBucket ?? undefined,
    includeSecondaryPalette: includeSecondaryPalette || undefined,
    maxFileSize: activeFilters.size?.maxFileSize,
    mediaType:
      hasImageOnlyFilter(activeFilters) ||
      (similarSeedImage !== null && similarityMode !== 'palette')
        ? ('image' as const)
        : ('all' as const),
    minFileSize: activeFilters.size?.minFileSize,
    orderBy: activeFilters.recentViewed ? 'lastViewedAtDesc' as const : sortOrder,
    preserveImageIdsOrder: preserveImageIdsOrder || undefined,
    recentlyViewedOnly: activeFilters.recentViewed || undefined,
    tagIds: activeFilters.tagIds,
    tagMatchMode: activeFilters.tagMatchMode,
    toneFilter: toneFilter ?? undefined,
    untaggedOnly: activeFilters.untagged || undefined,
  };
  const isSimilarityQueryActive = activeFilters.similarDuplicate || similarSeedImage !== null;
  const { data: similarIds, isLoading: isSimilarityLoading, errorMessage: similarityErrorMessage, reload: reloadSimilarity } = useScreenLoad<number[] | null>(
    async () => {
      if (!isSimilarityQueryActive) {
        return null;
      }
      return runWithDatabaseSpace(space, async (db) => {
        let duplicateIds: number[] | null = null;
        if (activeFilters.similarDuplicate) {
          duplicateIds = await imageRepository.findSimilarImageIds(db, mediaRequest);
        }
        if (similarSeedImage) {
          const visualIds = await imageRepository.findVisuallySimilarIds(db, similarSeedImage, {
            ...mediaRequest,
            similarityMode,
            paletteToneVariant,
          });
          if (duplicateIds) {
            const duplicateSet = new Set(duplicateIds);
            return visualIds.filter((id) => duplicateSet.has(id));
          }
          return visualIds;
        }
        return duplicateIds;
      });
    },
    [
      'GroupImagesScreen:similar',
      activeFilters,
      groupId,
      includeSecondaryPalette,
      isSimilarityQueryActive,
      paletteToneVariant,
      refreshToken,
      similarSeedImage?.dominantHue,
      similarSeedImage?.id,
      similarSeedImage?.visualFeaturesVersion,
      similarSeedImage?.visualHash,
      similarityMode,
      sortOrder,
      space,
      toneFilter,
    ],
    { enabled: isSimilarityQueryActive, initialData: null, deferUntilInteractions: true }
  );
  const similarityKey = isSimilarityQueryActive
    ? isSimilarityLoading || similarIds == null
      ? `pending:${similarSeedImage?.id ?? 0}:${similarityMode}:${paletteToneVariant}`
      : `ready:${similarSeedImage?.id ?? 0}:${similarityMode}:${paletteToneVariant}:${preserveImageIdsOrder ? 'rel' : 'sort'}:${buildOrderedIdsKey(similarIds)}`
    : 'off';
  const isMediaEnabled = !isSimilarityQueryActive || (!isSimilarityLoading && similarIds != null);
  const media = useMediaCursorCollection({
    enabled: isMediaEnabled,
    formatError: (error) => `读取分组图片失败：${error instanceof Error ? error.message : '未知错误'}`,
    includeMediaTypeBreakdown: true,
    request: { ...mediaRequest, imageIds: isSimilarityQueryActive ? similarIds ?? [] : undefined },
    requestKey: JSON.stringify(['GroupImagesScreen:media', space, groupId, refreshToken, activeFilters, toneFilter, includeSecondaryPalette, preserveImageIdsOrder, sortOrder, similarityKey]),
    space,
  });

  const ip = ipCover?.ip ?? null;
  const group = groupCover?.group ?? null;
  const images = media.items;
  const selectableAssets = images;
  const resolvedImageCount = media.imageCount ?? (media.totalCount ?? images.length);
  const resolvedVideoCount = media.videoCount ?? 0;
  const tags = drawerScope.tags;
  const isLoading = (!group && isMetadataLoading) || (isMediaEnabled && media.isLoading) || (isSimilarityQueryActive && isSimilarityLoading);
  const errorMessage = metadataErrorMessage ?? similarityErrorMessage ?? media.errorMessage;
  const reload = () => {
    reloadMetadata();
    if (shouldLoadDrawerTags) {
      drawerScope.reload();
    }
    if (needsIndependentCoverUris) {
      reloadCoverUris();
    }
    moodboard.reloadMoodboard();
    reloadSimilarity();
    media.reload();
  };
  const activeFilterLabels = useMemo(() => {
    const labels: string[] = [];
    if (activeFilters.favorite) labels.push('收藏');
    if (activeFilters.untagged) labels.push('无标签');
    if (activeFilters.recentViewed) labels.push('最近查看');
    if (activeFilters.similarDuplicate) labels.push('相似图片');
    if (activeFilters.hueBucket) {
      const band = resolveHueBandById(activeFilters.hueBucket);
      if (band) labels.push(band.label);
    }
    if (activeFilters.tagIds.length > 0) labels.push(`标签 ${activeFilters.tagIds.length}`);
    if (activeFilters.aspectLabel) labels.push(activeFilters.aspectLabel);
    if (activeFilters.size) labels.push(activeFilters.size.label);
    labels.push(...visualFilterLabels);
    return labels;
  }, [activeFilters, visualFilterLabels]);

  const activeFilterChips = useMemo<ActiveFilterChip[]>(() => {
    const chips: ActiveFilterChip[] = [];
    if (activeFilters.favorite) chips.push({ key: 'favorite', label: '收藏' });
    if (activeFilters.untagged) chips.push({ key: 'untagged', label: '无标签' });
    if (activeFilters.recentViewed) chips.push({ key: 'recentViewed', label: '最近查看' });
    if (activeFilters.similarDuplicate) chips.push({ key: 'similarDuplicate', label: '相似图片' });
    if (activeFilters.aspectLabel) chips.push({ key: 'aspect', label: activeFilters.aspectLabel });
    if (activeFilters.size) chips.push({ key: 'size', label: activeFilters.size.label });
    if (activeFilters.hueBucket) {
      const band = resolveHueBandById(activeFilters.hueBucket);
      if (band) chips.push({ key: 'hue', label: band.label, swatchHex: band.swatchHex });
    }
    chips.push(...visualFilterChips);
    const tagNameById = new Map(tags.map((t) => [t.id, t.name]));
    for (const tagId of activeFilters.tagIds) {
      const tagName = tagNameById.get(tagId);
      if (tagName) chips.push({ key: `tag:${tagId}`, label: `#${tagName}` });
    }
    return chips;
  }, [activeFilters, tags, visualFilterChips]);

  const filterLabel = activeFilterLabels.length > 0 ? activeFilterLabels.join(' · ') : '全部';
  const hasActiveFilters = activeFilterLabels.length > 0;
  const multiSelect = useImageMultiSelect(
    useMemo(() => selectableAssets.map((image) => image.id), [selectableAssets]),
    { preserveSelection: isLoading },
  );
  const clearMultiSelection = multiSelect.clearSelection;

  useEffect(() => {
    setActiveFilters(EMPTY_GROUP_RESULT_FILTERS);
    setIsFilterDrawerOpen(false);
    setIsMoodboardEditorOpen(false);
    setPeekImage(null);
    setPeekOriginRect(null);
    clearMultiSelection();
  }, [clearMultiSelection, groupId, ipId, space]);

  useEffect(() => {
    if (!shouldLoadDrawerTags || drawerScope.isLoading || drawerScope.errorMessage) {
      return;
    }
    const validTagIds = new Set(drawerScope.tags.map((item) => item.id));
    setActiveFilters((current) => {
      if (current.tagIds.length === 0 || current.tagIds.every((id) => validTagIds.has(id))) {
        return current;
      }
      return {
        ...current,
        tagIds: current.tagIds.filter((id) => validTagIds.has(id)),
      };
    });
  }, [drawerScope.errorMessage, drawerScope.isLoading, drawerScope.tags, shouldLoadDrawerTags]);

  const insets = useSafeAreaInsets();
  const statusBarHeight = useStableTopInset();
  const scrollY = useSharedValue(0);
  const scrollOffsetRef = useRef(0);
  const { compactHeaderStyle, compactAnimatedProps, heroStyle, heroAnimatedProps } = useCompactHeaderAnimation(scrollY, {
    threshold: [72, 104],
    translateYRange: [5, 0],
  });

  const stableBottomInset = useStableBottomInset();
  const selectionListContentContainerStyle = useMemo(
    () => ({
      paddingBottom: multiSelect.isSelectionMode
        ? stableBottomInset + metrics.bottomActionHeight + spacing[5]
        : stableBottomInset + spacing[4],
    }),
    [multiSelect.isSelectionMode, stableBottomInset]
  );

  const filterResetKey = useMemo(
    () => JSON.stringify([space, ipId, groupId, activeFilters, toneFilter, includeSecondaryPalette, similarityMode, paletteToneVariant, preserveImageIdsOrder, sortOrder, similarSeedImage?.id ?? null]),
    [activeFilters, groupId, includeSecondaryPalette, ipId, paletteToneVariant, preserveImageIdsOrder, similarSeedImage?.id, similarityMode, sortOrder, space, toneFilter],
  );

  useEffect(() => {
    scrollY.value = 0;
    scrollOffsetRef.current = 0;
  }, [filterResetKey, scrollY]);

  useEffect(() => {
    if (!hasActiveFilters && !isLoading && images.length === 0) {
      scrollY.value = 0;
      scrollOffsetRef.current = 0;
    }
  }, [hasActiveFilters, images.length, isLoading, scrollY]);

  const swipeFilterDrawerPanResponder = useEdgeFilterDrawerGesture({
    enabled: isFocused && !multiSelect.isSelectionMode && !isFilterDrawerOpen,
    onOpenDrawer: () => setIsFilterDrawerOpen(true),
  });

  const selectedIdSet = useMemo(
    () => new Set(multiSelect.selectedImageIds),
    [multiSelect.selectedImageIds],
  );

  const selectedAssets = useMemo(
    () => selectableAssets.filter((image) => selectedIdSet.has(image.id)),
    [selectableAssets, selectedIdSet]
  );

  function handleOpenImage(imageId: number) {
    if (multiSelect.isSelectionMode) {
      multiSelect.toggleSelection(imageId);
      return;
    }
    const asset = images.find((item) => item.id === imageId);
    if (asset?.mediaType === 'video') {
      onOpenImageDetail(imageId);
      return;
    }
    openViewerDirect(imageId, asset);
  }

  function openViewerDirect(imageId: number, explicitAsset?: ImageListItem | null) {
    const asset = explicitAsset ?? images.find((item) => item.id === imageId);
    if (asset?.mediaType === 'video') {
      onOpenImageDetail(imageId);
      return;
    }

    const viewerContext: ImageViewerContext = hasActiveFilters
      ? {
          type: 'media-query',
          request: { ...mediaRequest, imageIds: isSimilarityQueryActive ? similarIds ?? [] : undefined },
          label: `${group?.name ?? '分组'} · ${filterLabel}`,
          space,
          orderBy: sortOrder,
        }
      : { type: 'group', ipId, groupId, space, orderBy: sortOrder };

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
          heroScopeKey,
        );
      });
  }

  function handleImageLongPress(imageId: number) {
    const asset = images.find((item) => item.id === imageId);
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

  const handleRemoveFilterChip = useCallback(
    (key: string) => {
      if (handleRemoveVisualChip(key)) {
        return;
      }
      if (key === 'hue') {
        setActiveFilters((current) => ({ ...current, hueBucket: null }));
        return;
      }
      if (key === 'aspect') {
        setActiveFilters((current) => ({ ...current, aspectRatio: null, aspectLabel: null }));
        return;
      }
      if (key === 'size') {
        setActiveFilters((current) => ({ ...current, size: null }));
        return;
      }
      if (key.startsWith('tag:')) {
        const tid = Number(key.slice(4));
        setActiveFilters((current) => ({ ...current, tagIds: current.tagIds.filter((id) => id !== tid) }));
        return;
      }
      if (key === 'favorite' || key === 'untagged' || key === 'recentViewed' || key === 'similarDuplicate') {
        setActiveFilters((current) => ({ ...current, [key]: false }));
      }
    },
    [handleRemoveVisualChip],
  );

  const handleChangeHueBucket = useCallback(
    (hueBucket: ImageColorHueBucket | null) => {
      setActiveFilters((current) => ({ ...current, hueBucket }));
      if (!hueBucket) {
        setIncludeSecondaryPalette(false);
        setToneFilter(null);
      }
    },
    [setIncludeSecondaryPalette, setToneFilter],
  );

  async function handleTogglePeekFavorite(target: ImageListItem) {
    const nextFavorite = !target.isFavorite;
    try {
      await runWithDatabaseSpace(space, (db) =>
        imageRepository.update(db, target.id, { isFavorite: nextFavorite, mediaType: target.mediaType }),
      );
      setPeekImage((prev) => (prev && prev.id === target.id ? { ...prev, isFavorite: nextFavorite } : prev));
      emitAssetPatched(space, target.id, { isFavorite: nextFavorite });
      onChanged?.();
    } catch (error) {
      const message = error instanceof Error ? error.message : '未知错误';
      showToast(`收藏状态更新失败：${message}`);
    }
  }

  function handleFindSimilarVisual(seed: ImageListItem) {
    multiSelect.clearSelection();
    startSimilarVisual(seed);
  }


  const footer = multiSelect.isSelectionMode ? (
    <BatchImageOrganizePanel
      currentGroupId={groupId}
      onChanged={() => {
        reload();
        onChanged?.();
      }}
      onClearSelection={multiSelect.clearSelection}
      onDeleted={() => {
        reload();
        onChanged?.();
      }}
      onFindSimilarVisual={handleFindSimilarVisual}
      onSendToAi={onSendToAi}
      selectedImages={selectedAssets}
      space={space}
      totalAvailableCount={media.totalCount ?? undefined}
      totalCount={selectableAssets.length}
    />
  ) : undefined;

  function toggleTagFilter(tagId: number) {
    setActiveFilters((current) => ({
      ...current,
      tagIds: current.tagIds.includes(tagId) ? current.tagIds.filter((item) => item !== tagId) : [...current.tagIds, tagId],
    }));
  }

  function toggleBooleanFilter(key: 'favorite' | 'untagged' | 'recentViewed') {
    setActiveFilters((current) => ({ ...current, [key]: !current[key] }));
  }

  function toggleSimilarFilter() {
    setActiveFilters((current) => ({ ...current, similarDuplicate: !current.similarDuplicate }));
  }

  function toggleAspectFilter(aspectRatio: ImageAspectRatioFilter, label: string) {
    setActiveFilters((current) => ({
      ...current,
      aspectRatio: current.aspectRatio === aspectRatio ? null : aspectRatio,
      aspectLabel: current.aspectRatio === aspectRatio ? null : label,
    }));
  }

  function toggleSizeFilter(size: GroupResultFileSizeFilter) {
    setActiveFilters((current) => ({ ...current, size: current.size?.label === size.label ? null : size }));
  }

  const handleClearAllFilters = useCallback(() => {
    setActiveFilters(EMPTY_GROUP_RESULT_FILTERS);
    resetAllVisualFilters();
  }, [resetAllVisualFilters]);

  const handleToggleSelectionMode = useCallback(() => {
    if (multiSelect.isSelectionMode) {
      multiSelect.clearSelection();
    } else {
      multiSelect.enterSelection();
    }
  }, [multiSelect.clearSelection, multiSelect.enterSelection, multiSelect.isSelectionMode]);

  const rawTopCovers = useMemo(
    () =>
      images
        .slice(0, 8)
        .map((i) => i.coverThumbnailFileUri ?? i.thumbnailFileUri ?? (i.mediaType === 'video' ? null : i.originalFileUri))
        .filter((uri): uri is string => Boolean(uri && uri.trim()))
        .slice(0, 4),
    [images],
  );
  useEffect(() => {
    if (!needsIndependentCoverUris && rawTopCovers.length > 0) {
      unfilteredCoverCacheRef.current = {
        scopeKey: drawerScopeKey,
        uris: rawTopCovers,
      };
    }
  }, [drawerScopeKey, needsIndependentCoverUris, rawTopCovers]);
  const cachedCoversForScope =
    unfilteredCoverCacheRef.current.scopeKey === drawerScopeKey
      ? unfilteredCoverCacheRef.current.uris
      : [];
  const candidateCovers = needsIndependentCoverUris
    ? cachedCoversForScope.length > 0
      ? cachedCoversForScope
      : independentCoverUris.length > 0
        ? independentCoverUris
        : rawTopCovers
    : rawTopCovers;
  const coverUri0 = candidateCovers[0] ?? '';
  const coverUri1 = candidateCovers[1] ?? '';
  const coverUri2 = candidateCovers[2] ?? '';
  const coverUri3 = candidateCovers[3] ?? '';
  const resolvedCoverUris = useMemo(
    () => [coverUri0, coverUri1, coverUri2, coverUri3].filter(Boolean),
    [coverUri0, coverUri1, coverUri2, coverUri3],
  );

  const moodboard = useCollectionMoodboard({
    enabled: Boolean(group),
    fallbackUris: resolvedCoverUris,
    refreshToken,
    space,
    targetId: groupId,
    targetType: 'group',
  });

  const hasCollectionAssets =
    resolvedCoverUris.length > 0 ||
    moodboard.isCustomized ||
    (media.totalCount ?? images.length) > 0;
  const canEditMoodboard = !multiSelect.isSelectionMode && hasCollectionAssets;
  const handleOpenMoodboardEditor = useCallback(() => {
    setIsMoodboardEditorOpen(true);
  }, []);
  const handleCloseMoodboardEditor = useCallback(() => {
    setIsMoodboardEditorOpen(false);
  }, []);
  const handleResetMoodboard = useCallback(async () => {
    await moodboard.resetConfig();
    showToast('已恢复默认拼图');
  }, [moodboard.resetConfig, showToast]);
  const handleSaveMoodboard = useCallback(
    async (nextConfig: import('../utils/moodboardTemplates').CollectionMoodboardConfig, uriMap: ReadonlyMap<number, string>) => {
      await moodboard.saveConfig(nextConfig, uriMap);
      showToast('已更新顶部卡片拼图');
    },
    [moodboard.saveConfig, showToast],
  );

  const drawerTagOptions = useMemo(
    () => tags.map((t) => ({ id: t.id, name: t.name, count: t.imageCount })),
    [tags],
  );

  const singleSeedNotice = useMemo(
    () =>
      resolveSingleSeedNotice({
        similarSeedImage,
        isLoading,
        items: images,
        similarityMode,
        onSwitchBalancedMode: () => setSimilarityMode('balanced'),
        onClearSimilarSeed: resetAllVisualFilters,
      }),
    [images, isLoading, resetAllVisualFilters, setSimilarityMode, similarSeedImage, similarityMode],
  );

  const filterStripSlot = useMemo(
    () => (
      <ActiveFilterStrip
        chips={activeFilterChips}
        notice={singleSeedNotice}
        onClearAll={handleClearAllFilters}
        onRemoveChip={handleRemoveFilterChip}
        resultCount={media.totalCount ?? images.length}
        tone="glass"
      />
    ),
    [activeFilterChips, handleClearAllFilters, handleRemoveFilterChip, images.length, media.totalCount, singleSeedNotice],
  );

  const toolbarSlot = useMemo(
    () => (
      <GalleryToolbarRow
        allSelected={multiSelect.allSelected}
        cardPresentation={cardPresentation}
        densityState={densityState}
        isSelectionMode={multiSelect.isSelectionMode}
        onChangeDensityState={setDensityState}
        onChangeSortOrder={handleChangeSortOrder}
        onChangeViewMode={setViewMode}
        onOpenContactSheet={images.length > 0 ? () => setIsContactSheetVisible(true) : undefined}
        onToggleCardPresentation={toggleCardPresentation}
        onToggleSelectAll={multiSelect.toggleSelectAll}
        onToggleSelectionMode={handleToggleSelectionMode}
        selectionDisabled={selectableAssets.length === 0}
        sortOrder={sortOrder}
        space={space}
        tone="glass"
        viewMode={viewMode}
      />
    ),
    [
      cardPresentation,
      densityState,
      handleChangeSortOrder,
      handleToggleSelectionMode,
      multiSelect.allSelected,
      multiSelect.isSelectionMode,
      multiSelect.toggleSelectAll,
      images.length,
      selectableAssets.length,
      setDensityState,
      setViewMode,
      sortOrder,
      space,
      toggleCardPresentation,
      viewMode,
    ],
  );

  const headerComponent = useMemo(
    () => (
      <ImmersiveIpHeroHeader
        animatedProps={heroAnimatedProps}
        animatedStyle={heroStyle}
        countText={`${media.totalCount ?? images.length} 张素材`}
        coverBlurRadius={headerCoverBlurRadius}
        coverUri={headerCoverUri}
        footerSlot={filterStripSlot}
        onBack={onBack}
        rightActions={
          <>
            {!multiSelect.isSelectionMode && resolvedImageCount > 0 ? (
              <ImmersiveGlassIconButton
                accessibilityLabel={`打开分组画册：${group ? group.name : '分组'}`}
                onPress={() => setIsZineVisible(true)}
              >
                <Ionicons color={glassSurfaceColors.idleIcon} name="book-outline" size={15} />
              </ImmersiveGlassIconButton>
            ) : null}
            <ImmersiveGlassIconButton
              accessibilityLabel={hasActiveFilters ? '已筛选，打开筛选抽屉' : '打开筛选抽屉'}
              accessibilityState={{ expanded: isFilterDrawerOpen }}
              active={hasActiveFilters}
              onPress={() => setIsFilterDrawerOpen(true)}
            >
              <FilterIcon color={hasActiveFilters ? glassSurfaceColors.activeText : glassSurfaceColors.idleIcon} />
            </ImmersiveGlassIconButton>
            <ImmersiveImportPillButton onPress={onImportImages} />
          </>
        }
        showBackButton={true}
        space={space}
        subtitle={ip ? ip.name : undefined}
        theme={backdropTheme}
        title={group ? group.name : '分组图片'}
        toolbarSlot={toolbarSlot}
      />
    ),
    [
      backdropTheme,
      filterStripSlot,
      group,
      hasActiveFilters,
      heroAnimatedProps,
      heroStyle,
      images.length,
      ip,
      headerCoverBlurRadius,
      headerCoverUri,
      media.totalCount,
      multiSelect.isSelectionMode,
      onBack,
      onImportImages,
      resolvedImageCount,
      space,
      toolbarSlot,
    ],
  );

  const filterEmptyComponent = useMemo(() => {
    if (isLoading && images.length === 0) {
      return (
        <GallerySkeleton
          columns={viewMode === 'grid' ? densityState.grid : densityState.masonry}
          justifiedTargetHeight={densityState.justified}
          tone="glass"
          viewMode={viewMode}
          withTopInset={false}
        />
      );
    }
    if (!hasActiveFilters || isLoading || images.length > 0) {
      return null;
    }
    const guidance = resolveVisualEmptyGuidance({
      similarSeedImage,
      similarityMode,
      hueBucket: activeFilters.hueBucket,
      includeSecondaryPalette,
      toneFilter,
      onSwitchBalancedMode: () => setSimilarityMode('balanced'),
      onClearToneFilter: () => setToneFilter(null),
      onEnableSecondaryPalette: () => setIncludeSecondaryPalette(true),
      fallbackTitle: commonEmptyStateCopy.noSearchResultTitle,
      fallbackDescription: '这个筛选条件下暂时没有素材。',
      fallbackActionLabel: '清除筛选',
      onFallbackAction: handleClearAllFilters,
    });
    return (
      <EmptyState
        actionLabel={guidance.actionLabel}
        description={guidance.description}
        iconName="images-outline"
        onAction={guidance.onAction}
        title={guidance.title}
        tone="glass"
      />
    );
  }, [
    activeFilters.hueBucket,
    densityState.grid,
    densityState.masonry,
    handleClearAllFilters,
    hasActiveFilters,
    images.length,
    includeSecondaryPalette,
    isLoading,
    setIncludeSecondaryPalette,
    setSimilarityMode,
    setToneFilter,
    similarSeedImage,
    similarityMode,
    toneFilter,
    viewMode,
  ]);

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

  const isInitialGroupLoading =
    (!group && isMetadataLoading) || (!hasActiveFilters && isLoading && images.length === 0);
  const isGroupEmpty = !hasActiveFilters && !isLoading && images.length === 0;
  const showFallbackStateHeader = isInitialGroupLoading || Boolean(errorMessage) || isGroupEmpty;

  return (
    <View style={styles.host} {...swipeFilterDrawerPanResponder.panHandlers}>
    <ImmersivePageBackdrop
      coverBlurRadius={headerCoverBlurRadius}
      coverUri={headerCoverUri}
      space={space}
      theme={backdropTheme}
    />
    <ScreenScaffold
      backgroundColor="transparent"
      decorativeTitle="Gallery"
      footer={footer}
      footerNaked={true}
      showHeader={false}
      fullScreen={true}
      contentContainerStyle={{ paddingHorizontal: 0, paddingTop: 0, paddingBottom: 0, gap: 0, flex: 1 }}
    >
      {showFallbackStateHeader ? (
        <ImmersiveIpStickyHeader
          onBack={onBack}
          rightActions={<ImmersiveImportPillButton compact onPress={onImportImages} />}
          showBackButton={true}
          staticFallback
          theme={backdropTheme}
          title={group ? group.name : '分组图片'}
        />
      ) : (
        <ImmersiveIpStickyHeader
          animatedProps={compactAnimatedProps}
          animatedStyle={compactHeaderStyle}
          count={media.totalCount ?? images.length}
          onBack={onBack}
          rightActions={
            multiSelect.isSelectionMode ? (
              <GallerySelectionModeActions
                allSelected={multiSelect.allSelected}
                compact={true}
                onComplete={multiSelect.clearSelection}
                onToggleSelectAll={multiSelect.toggleSelectAll}
                selectAllDisabled={selectableAssets.length === 0}
                tone="glass"
              />
            ) : (
              <>
                <SortMenuButton compact onChange={handleChangeSortOrder} orderBy={sortOrder} space={space} tone="glass" />
                <ImmersiveGlassIconButton
                  accessibilityLabel={hasActiveFilters ? '已筛选，打开筛选抽屉' : '打开筛选抽屉'}
                  active={hasActiveFilters}
                  compact
                  onPress={() => setIsFilterDrawerOpen(true)}
                >
                  <FilterIcon color={hasActiveFilters ? glassSurfaceColors.activeText : glassSurfaceColors.idleIcon} />
                </ImmersiveGlassIconButton>
                <ImmersiveImportPillButton compact onPress={onImportImages} />
              </>
            )
          }
          showBackButton={true}
          theme={backdropTheme}
          title={group ? group.name : '分组图片'}
        />
      )}

      <AssetFilterDrawer
        activeFilterCount={activeFilterLabels.length}
        onClose={() => setIsFilterDrawerOpen(false)}
        onResetAll={handleClearAllFilters}
        resultCount={media.totalCount ?? images.length}
        space={space}
        visible={isFilterDrawerOpen}
      >
        <View style={styles.drawerSections}>
          <Text style={styles.drawerSectionTitle}>视图版式</Text>
          <View style={styles.filterOptionGrid}>
            <FilterOptionChip label="瀑布流" selected={viewMode === 'masonry'} onPress={() => setViewMode('masonry')} />
            <FilterOptionChip label="自适应排版" selected={viewMode === 'justified'} onPress={() => setViewMode('justified')} />
            <FilterOptionChip label="宫格展示" selected={viewMode === 'grid'} onPress={() => setViewMode('grid')} />
          </View>
        </View>

        <View style={styles.drawerSections}>
          <Text style={styles.drawerSectionTitle}>色彩光谱</Text>
          <ChromaticRibbon
            compact
            coverage={coverage}
            includeSecondaryPalette={includeSecondaryPalette}
            onChange={handleChangeHueBucket}
            onChangeTone={setToneFilter}
            onToggleSecondaryPalette={toggleIncludeSecondaryPalette}
            tone={toneFilter}
            value={activeFilters.hueBucket}
          />
        </View>

        {similarSeedImage ? (
          <SimilarModeFilterSection
            onChangePaletteToneVariant={setPaletteToneVariant}
            onChangeSimilarityMode={setSimilarityMode}
            paletteToneVariant={paletteToneVariant}
            similarityMode={similarityMode}
          />
        ) : null}

        <View style={styles.drawerSections}>
          <Text style={styles.drawerSectionTitle}>状态 · 多选</Text>
          <View style={styles.filterOptionGrid}>
            <FilterOptionChip label="收藏" selected={activeFilters.favorite} onPress={() => toggleBooleanFilter('favorite')} />
            <FilterOptionChip label="无标签" selected={activeFilters.untagged} onPress={() => toggleBooleanFilter('untagged')} />
            <FilterOptionChip label="最近查看" selected={activeFilters.recentViewed} onPress={() => toggleBooleanFilter('recentViewed')} />
          </View>
          <View style={styles.filterOptionGrid}>
            <FilterOptionChip label="相似图片" selected={activeFilters.similarDuplicate} onPress={toggleSimilarFilter} />
          </View>
        </View>

        <CrossIpFilterSections
          categories={[]}
          errorMessage={drawerScope.errorMessage}
          groups={[]}
          loading={drawerScope.isLoading}
          onChangeTagMatchMode={(tagMatchMode) =>
            setActiveFilters((current) => ({ ...current, tagMatchMode }))
          }
          onRetry={drawerScope.reload}
          onToggleGroup={() => {}}
          onToggleGroupType={() => {}}
          onToggleTag={toggleTagFilter}
          selectedTagIds={activeFilters.tagIds}
          showCategorySection={false}
          showGroupSection={false}
          showIpNameOnGroups={false}
          showIpSection={false}
          tagMatchMode={activeFilters.tagMatchMode}
          tags={drawerScope.visibleTags}
          visible={isFilterDrawerOpen}
        />

        <View style={styles.drawerSections}>
          <Text style={styles.drawerSectionTitle}>画幅 · 单选</Text>
          <View style={styles.filterOptionGrid}>
            <FilterOptionChip label="横图" selected={activeFilters.aspectRatio === 'landscape'} onPress={() => toggleAspectFilter('landscape', '横图')} />
            <FilterOptionChip label="竖图" selected={activeFilters.aspectRatio === 'portrait'} onPress={() => toggleAspectFilter('portrait', '竖图')} />
            <FilterOptionChip label="方图" selected={activeFilters.aspectRatio === 'square'} onPress={() => toggleAspectFilter('square', '方图')} />
            <FilterOptionChip label="长图" selected={activeFilters.aspectRatio === 'panorama'} onPress={() => toggleAspectFilter('panorama', '长图')} />
          </View>
          <Text style={styles.drawerSectionTitle}>大小 · 单选</Text>
          <View style={styles.filterOptionGrid}>
            <FilterOptionChip label="< 500 KB" selected={activeFilters.size?.label === '< 500 KB'} onPress={() => toggleSizeFilter({ label: '< 500 KB', maxFileSize: 500 * 1024 })} />
            <FilterOptionChip label="> 2 MB" selected={activeFilters.size?.label === '> 2 MB'} onPress={() => toggleSizeFilter({ label: '> 2 MB', minFileSize: 2 * 1024 * 1024 })} />
          </View>
        </View>
      </AssetFilterDrawer>

      <PageStateBlock
        loadingComponent={<GallerySkeleton columns={viewMode === 'grid' ? densityState.grid : densityState.masonry} justifiedTargetHeight={densityState.justified} tone="glass" viewMode={viewMode} />}
        emptyActionLabel={commonButtonCopy.importImages}
        emptyDescription="导入图片后，可以在这里查看该分组下的素材"
        emptyIconName="images-outline"
        emptyTitle={commonEmptyStateCopy.noImagesTitle}
        emptyTone="glass"
        errorMessage={errorMessage}
        isEmpty={isGroupEmpty}
        loading={isInitialGroupLoading}
        loadingDescription="本地分组图片索引读取完成后，这里会展示当前分组下的素材。"
        loadingTitle="正在读取分组图片"
        onEmptyAction={onImportImages}
        onRetry={reload}
      >
        <VirtualizedAssetCollection
          cardPresentation={cardPresentation}
          collectionRef={collectionRef}
          contentContainerStyle={selectionListContentContainerStyle}
          datasetResetKey={filterResetKey}
          densityState={densityState}
          emptyComponent={filterEmptyComponent}
          headerComponent={headerComponent}
          heroScopeKey={heroScopeKey}
          images={images}
          isLoadingMore={media.isLoadingMore}
          isSelectionMode={multiSelect.isSelectionMode}
          listRef={scrollViewRef}
          onChangeDensityState={setDensityState}
          onChangeSelectedIds={multiSelect.setSelectedImageIds}
          onEndReached={media.loadMore}
          scrollOffsetRef={scrollOffsetRef}
          scrollY={scrollY}
          scrubberBottomInset={(multiSelect.isSelectionMode ? 84 : 24) + stableBottomInset}
          scrubberSortOrder={sortOrder}
          scrubberTopInset={statusBarHeight + 52}
          selectableMediaTypes={SELECTABLE_MEDIA_TYPES}
          selectedIds={multiSelect.selectedImageIds}
          space={space}
          renderAsset={renderGalleryAsset}
          viewMode={viewMode}
        />
      </PageStateBlock>
      {!multiSelect.isSelectionMode ? <ImmersiveBottomGlassEdge theme={backdropTheme} /> : null}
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
      showIpChip={false}
      space={space}
      visible={Boolean(peekImage)}
    />
    <MoodboardEditorModal
      fallbackUris={resolvedCoverUris}
      imageCount={resolvedImageCount}
      initialConfig={moodboard.savedConfig}
      initialScopedUriMap={moodboard.initialScopedUriMap}
      onClose={handleCloseMoodboardEditor}
      onReset={handleResetMoodboard}
      onSave={handleSaveMoodboard}
      refreshToken={refreshToken}
      space={space}
      targetId={groupId}
      targetType="group"
      title={group ? group.name : '分组图片'}
      videoCount={resolvedVideoCount}
      visible={isMoodboardEditorOpen}
    />
    <ContactSheetLoupeModal
      hasMore={media.hasMore}
      images={images}
      isLoadingMore={media.isLoadingMore}
      onChanged={() => {
        reload();
        onChanged?.();
      }}
      onClose={() => setIsContactSheetVisible(false)}
      onLoadMore={media.loadMore}
      onSelectImage={(targetId) => openViewerDirect(targetId)}
      onToast={showToast}
      space={space}
      title={group ? `${group.name} · 35MM 接触表` : '35MM 接触表'}
      visible={isContactSheetVisible}
    />
    <ZineMonographReaderModal
      groupId={groupId}
      ipId={ipId}
      ipName={group ? group.name : '分组画册'}
      onClose={() => setIsZineVisible(false)}
      onMutated={() => {
        reload();
        onChanged?.();
      }}
      onOpenImage={(img) =>
        onOpenImage(
          img.id,
          { type: 'group', ipId, groupId, space, orderBy: 'createdAtDesc' },
          null,
          heroScopeKey,
        )
      }
      onToast={showToast}
      space={space}
      visible={isZineVisible}
    />
    <PersonalStealthCurtain space={space} />
    </View>
  );
}

function hasImageOnlyFilter(filters: GroupResultFilterState): boolean {
  return Boolean(filters.aspectRatio || filters.similarDuplicate);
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
  fillCell: {
    width: '100%',
  },
});





