import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  Pressable,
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
import { BatchImageOrganizePanel } from '../components/BatchImageOrganizePanel';
import { ZineMonographReaderModal } from '../components/gallery/ZineMonographReaderModal';
import { ChromaticRibbon } from '../components/ChromaticRibbon';
import { SimilarModeFilterSection } from '../components/SimilarModeFilterSection';
import { CollectionMoodboardHeader, CollectionStickyHeaderTitle } from '../components/CollectionMoodboardHeader';
import { EmptyState } from '../components/EmptyState';
import { MoodboardEditorModal } from '../components/MoodboardEditorModal';
import {
  FilterIcon,
} from '../components/GalleryHeaders';
import { GallerySelectionModeActions } from '../components/GallerySelectionActions';
import { GallerySkeleton } from '../components/GallerySkeleton';
import { GalleryToolbarRow } from '../components/GalleryToolbarRow';
import { glassSurfaceColors } from '../components/GlassPillSurface';
import {
  ImmersiveBottomGlassEdge,
  ImmersiveGlassIconButton,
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
import { commonEmptyStateCopy } from '../constants/copy';
import { getGroupTypeLabel } from '../constants/groups';
import { imageRepository, runWithDatabaseSpace, tagRepository, type ImageAspectRatioFilter, type ImageListItem, type IpCoverContext, type PixorySpace, type TagMatchMode, type TagRecord } from '../database';
import { colors, componentTokens, metrics, rhythm, spacing, typography } from '../design/tokens';
import { useCrossIpFilterScope } from '../hooks/taxonomy/useCrossIpFilterScope';
import { useCollectionMoodboard } from '../hooks/useCollectionMoodboard';
import { useIpImmersiveBackdrop } from '../hooks/useIpImmersiveBackdrop';
import { useScreenLoad } from '../hooks/useScreenLoad';
import { useEdgeFilterDrawerGesture } from '../hooks/useEdgeFilterDrawerGesture';
import { useImageMultiSelect } from '../hooks/useImageMultiSelect';
import { useMediaCursorCollection } from '../hooks/useMediaCursorCollection';
import {
  buildOrderedIdsKey,
  resolveSingleSeedNotice,
  resolveVisualEmptyGuidance,
  useGalleryVisualFilters,
} from '../hooks/useGalleryVisualFilters';
import { useAssetListPreferences } from '../services/assetListPreferences';
import { scheduleIdleColorBackfill } from '../services/colorExtractionService';
import { useStableBottomInset } from '../hooks/useStableTopInset';
import type { ImageViewerContext } from '../navigation/imageViewerContext';
import { resolveHueBandById, type ImageColorHueBucket } from '../utils/colorSpectrum';

interface TagResultScreenProps {
  tagId: number;
  space?: PixorySpace;
  refreshToken: number;
  onBack: () => void;
  onChanged?: () => void;
  onOpenImage: (imageId: number, context: ImageViewerContext, heroOriginRect?: HeroSourceRect | null, heroScopeKey?: string) => void;
  onOpenImageDetail: (imageId: number) => void;
  onStartBatchManagement: (ipId: number, imageId: number) => void;
  onSendToAi?: (images: ImageListItem[]) => void;
}

type TagResultFileSizeFilter = { label: string; minFileSize?: number; maxFileSize?: number };
type SimilarFilterKey = 'similarSameSize' | 'similarFilenamePrefix' | 'similarDuplicate';

interface TagResultFilterState {
  favorite: boolean;
  recentViewed: boolean;
  similarDuplicate: boolean;
  similarFilenamePrefix: boolean;
  similarSameSize: boolean;
  ungrouped: boolean;
  ipIds: number[];
  groupIds: number[];
  groupTypes: string[];
  extraTagIds: number[];
  tagMatchMode: TagMatchMode;
  aspectRatio: ImageAspectRatioFilter | null;
  aspectLabel: string | null;
  hueBucket: ImageColorHueBucket | null;
  size: TagResultFileSizeFilter | null;
}

const SELECTABLE_MEDIA_TYPES = ['image', 'video'] as const;

const EMPTY_TAG_RESULT_FILTERS: TagResultFilterState = {
  aspectLabel: null,
  aspectRatio: null,
  extraTagIds: [],
  favorite: false,
  groupIds: [],
  groupTypes: [],
  hueBucket: null,
  ipIds: [],
  recentViewed: false,
  similarDuplicate: false,
  similarFilenamePrefix: false,
  similarSameSize: false,
  size: null,
  tagMatchMode: 'all',
  ungrouped: false,
};

export function TagResultScreen({
  tagId,
  space = 'normal',
  refreshToken,
  onBack,
  onChanged,
  onOpenImage,
  onOpenImageDetail,
  onSendToAi,
}: TagResultScreenProps) {
  const { showToast } = useToast();
  const heroScopeKey = `tag-result:${tagId}:${useId()}`;
  const [activeFilters, setActiveFilters] = useState<TagResultFilterState>(EMPTY_TAG_RESULT_FILTERS);
  const [isFilterDrawerOpen, setIsFilterDrawerOpen] = useState(false);
  const [isMoodboardEditorOpen, setIsMoodboardEditorOpen] = useState(false);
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
    resetKey: `${space}:${tagId}`,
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
  const drawerScopeKey = `${space}:${tagId}:${refreshToken}`;
  const shouldLoadDrawerScope =
    isFilterDrawerOpen ||
    activeFilters.ipIds.length > 0 ||
    activeFilters.groupIds.length > 0 ||
    activeFilters.groupTypes.length > 0 ||
    activeFilters.extraTagIds.length > 0 ||
    drawerLoadedScopeKey === drawerScopeKey;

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

  const { data, isLoading, errorMessage, reload } = useScreenLoad<{
    tag: TagRecord | null;
  }>(
    async () => {
      const tag = await runWithDatabaseSpace(space, (db) => tagRepository.findById(db, tagId));
      if (!tag) {
        throw new Error('没有找到这个标签。');
      }
      return { tag };
    },
    ['TagResultScreen:meta', tagId, refreshToken, space],
    {
      formatError: (error) => {
        const message = error instanceof Error ? error.message : '未知错误';
        return message === '没有找到这个标签。' ? message : `读取标签结果失败：${message}`;
      },
      initialData: { tag: null },
      deferUntilInteractions: true,
    }
  );

  const drawerScope = useCrossIpFilterScope(space, {
    enabled: shouldLoadDrawerScope,
    excludeTagId: tagId,
    refreshToken,
    selectedGroupIds: activeFilters.groupIds,
    selectedIpIds: activeFilters.ipIds,
  });

  const needsIndependentCoverUris =
    sortOrder !== 'createdAtDesc' ||
    similarSeedImage !== null ||
    toneFilter !== null ||
    includeSecondaryPalette ||
    activeFilters.favorite ||
    activeFilters.ungrouped ||
    activeFilters.recentViewed ||
    activeFilters.similarDuplicate ||
    activeFilters.similarFilenamePrefix ||
    activeFilters.similarSameSize ||
    Boolean(activeFilters.hueBucket || activeFilters.aspectRatio || activeFilters.size) ||
    activeFilters.ipIds.length > 0 ||
    activeFilters.groupIds.length > 0 ||
    activeFilters.groupTypes.length > 0 ||
    activeFilters.extraTagIds.length > 0;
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
        imageRepository.findRecentCoverUrisByTagId(db, tagId, 4),
      ),
    ['TagResultScreen:covers', tagId, refreshToken, space],
    {
      enabled: needsIndependentCoverUris && !hasCachedUnfilteredCovers,
      initialData: [],
    }
  );

  const mediaRequest = {
    aspectRatio: activeFilters.aspectRatio ?? undefined,
    favoritesOnly: activeFilters.favorite || undefined,
    groupIds: activeFilters.groupIds,
    groupTypes: activeFilters.groupTypes,
    hueBucket: activeFilters.hueBucket ?? undefined,
    includeSecondaryPalette: includeSecondaryPalette || undefined,
    ipIds: activeFilters.ipIds,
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
    tagId,
    tagIds: activeFilters.extraTagIds,
    tagMatchMode: activeFilters.tagMatchMode,
    toneFilter: toneFilter ?? undefined,
    ungroupedOnly: activeFilters.ungrouped || undefined,
  };
  const hasRepeatedFilter = activeFilters.similarSameSize || activeFilters.similarFilenamePrefix || activeFilters.similarDuplicate;
  const isQueryScopedByIds = hasRepeatedFilter || similarSeedImage !== null;
  const repeated = useScreenLoad<number[] | null>(
    async () => {
      if (!isQueryScopedByIds) {
        return null;
      }
      return runWithDatabaseSpace(space, async (db) => {
        let scopedIds: number[] | null = null;
        if (hasRepeatedFilter) {
          scopedIds = await imageRepository.findRepeatedAttributeImageIds(db, mediaRequest, {
            filenamePrefix: activeFilters.similarFilenamePrefix,
            sameFileSignature: activeFilters.similarDuplicate,
            sameSize: activeFilters.similarSameSize,
          });
        }
        if (similarSeedImage) {
          const visualIds = await imageRepository.findVisuallySimilarIds(db, similarSeedImage, {
            ...mediaRequest,
            similarityMode,
            paletteToneVariant,
          });
          if (scopedIds) {
            const repeatedSet = new Set(scopedIds);
            return visualIds.filter((id) => repeatedSet.has(id));
          }
          return visualIds;
        }
        return scopedIds;
      });
    },
    [
      'TagResultScreen:repeated',
      activeFilters,
      hasRepeatedFilter,
      includeSecondaryPalette,
      isQueryScopedByIds,
      paletteToneVariant,
      refreshToken,
      similarSeedImage?.dominantHue,
      similarSeedImage?.id,
      similarSeedImage?.visualFeaturesVersion,
      similarSeedImage?.visualHash,
      similarityMode,
      sortOrder,
      space,
      tagId,
      toneFilter,
    ],
    { enabled: isQueryScopedByIds, initialData: null, deferUntilInteractions: true }
  );
  const repeatedKey = isQueryScopedByIds
    ? repeated.isLoading || repeated.data == null
      ? `pending:${similarSeedImage?.id ?? 0}:${similarityMode}:${paletteToneVariant}`
      : `ready:${similarSeedImage?.id ?? 0}:${similarityMode}:${paletteToneVariant}:${preserveImageIdsOrder ? 'rel' : 'sort'}:${buildOrderedIdsKey(repeated.data)}`
    : 'off';
  const isMediaEnabled = !isQueryScopedByIds || (!repeated.isLoading && repeated.data != null);
  const media = useMediaCursorCollection({
    enabled: isMediaEnabled,
    formatError: (loadError) => `读取标签结果失败：${loadError instanceof Error ? loadError.message : '未知错误'}`,
    includeMediaTypeBreakdown: true,
    request: { ...mediaRequest, imageIds: isQueryScopedByIds ? repeated.data ?? [] : undefined },
    requestKey: JSON.stringify(['TagResultScreen:media', space, tagId, refreshToken, activeFilters, toneFilter, includeSecondaryPalette, preserveImageIdsOrder, sortOrder, repeatedKey]),
    space,
  });

  const tag = data?.tag ?? null;
  const images = media.items;
  const selectableAssets = images;
  const resolvedImageCount = media.imageCount ?? (media.totalCount ?? images.length);
  const resolvedVideoCount = media.videoCount ?? 0;
  const ips = drawerScope.ips;
  const combinedLoading = (!tag && isLoading) || (isMediaEnabled && media.isLoading) || (isQueryScopedByIds && repeated.isLoading);
  const combinedError = errorMessage ?? repeated.errorMessage ?? media.errorMessage;
  const reloadAll = () => {
    reload();
    if (shouldLoadDrawerScope) {
      drawerScope.reload();
    }
    if (needsIndependentCoverUris) {
      reloadCoverUris();
    }
    moodboard.reloadMoodboard();
    repeated.reload();
    media.reload();
  };
  const activeFilterLabels = useMemo(() => {
    const labels: string[] = [];
    if (activeFilters.favorite) labels.push('收藏');
    if (activeFilters.ungrouped) labels.push('未分组');
    if (activeFilters.recentViewed) labels.push('最近查看');
    if (activeFilters.similarSameSize) labels.push('同尺寸');
    if (activeFilters.similarFilenamePrefix) labels.push('文件名前缀');
    if (activeFilters.similarDuplicate) labels.push('疑似重复');
    if (activeFilters.hueBucket) {
      const band = resolveHueBandById(activeFilters.hueBucket);
      if (band) labels.push(band.label);
    }
    if (activeFilters.ipIds.length > 0) labels.push(`IP ${activeFilters.ipIds.length}`);
    if (activeFilters.groupIds.length > 0) labels.push(`分组 ${activeFilters.groupIds.length}`);
    if (activeFilters.groupTypes.length > 0) labels.push(`分类 ${activeFilters.groupTypes.length}`);
    if (activeFilters.extraTagIds.length > 0) labels.push(`叠加标签 ${activeFilters.extraTagIds.length}`);
    if (activeFilters.aspectLabel) labels.push(activeFilters.aspectLabel);
    if (activeFilters.size) labels.push(activeFilters.size.label);
    labels.push(...visualFilterLabels);
    return labels;
  }, [activeFilters, visualFilterLabels]);

  const activeFilterChips = useMemo<ActiveFilterChip[]>(() => {
    const chips: ActiveFilterChip[] = [...visualFilterChips];
    if (activeFilters.favorite) chips.push({ key: 'favorite', label: '收藏' });
    if (activeFilters.ungrouped) chips.push({ key: 'ungrouped', label: '未分组' });
    if (activeFilters.recentViewed) chips.push({ key: 'recentViewed', label: '最近查看' });
    if (activeFilters.similarSameSize) chips.push({ key: 'similarSameSize', label: '同尺寸' });
    if (activeFilters.similarFilenamePrefix) chips.push({ key: 'similarFilenamePrefix', label: '文件名前缀' });
    if (activeFilters.similarDuplicate) chips.push({ key: 'similarDuplicate', label: '疑似重复' });
    if (activeFilters.aspectLabel) chips.push({ key: 'aspect', label: activeFilters.aspectLabel });
    if (activeFilters.size) chips.push({ key: 'size', label: activeFilters.size.label });
    if (activeFilters.hueBucket) {
      const band = resolveHueBandById(activeFilters.hueBucket);
      if (band) chips.push({ key: 'hue', label: band.label, swatchHex: band.swatchHex });
    }
    const ipNameById = new Map(ips.map((item) => [item.id, item.name]));
    const tagNameById = new Map(drawerScope.tags.map((item) => [item.id, item.name]));
    for (const ipItemId of activeFilters.ipIds) {
      const ipName = ipNameById.get(ipItemId);
      if (ipName) chips.push({ key: `ip:${ipItemId}`, label: ipName });
    }
    for (const gid of activeFilters.groupIds) {
      const groupLabel = drawerScope.groupLabelMap.get(gid);
      if (groupLabel) chips.push({ key: `group:${gid}`, label: groupLabel });
    }
    for (const gType of activeFilters.groupTypes) {
      chips.push({ key: `groupType:${gType}`, label: getGroupTypeLabel(gType) });
    }
    for (const tid of activeFilters.extraTagIds) {
      const extraTagName = tagNameById.get(tid);
      if (extraTagName) chips.push({ key: `extraTag:${tid}`, label: `#${extraTagName}` });
    }
    return chips;
  }, [activeFilters, drawerScope.groupLabelMap, drawerScope.tags, ips, visualFilterChips]);

  const filterLabel = activeFilterLabels.length > 0 ? activeFilterLabels.join(' · ') : '全部';
  const hasActiveFilters = activeFilterLabels.length > 0;
  const multiSelect = useImageMultiSelect(
    useMemo(() => selectableAssets.map((image) => image.id), [selectableAssets]),
    { preserveSelection: combinedLoading },
  );
  const clearMultiSelection = multiSelect.clearSelection;

  useEffect(() => {
    setActiveFilters(EMPTY_TAG_RESULT_FILTERS);
    setIsFilterDrawerOpen(false);
    setIsMoodboardEditorOpen(false);
    setPeekImage(null);
    setPeekOriginRect(null);
    clearMultiSelection();
  }, [clearMultiSelection, space, tagId]);

  useEffect(() => {
    if (!shouldLoadDrawerScope || drawerScope.isLoading || drawerScope.errorMessage) {
      return;
    }
    const validIpIds = new Set(drawerScope.ips.map((i) => i.id));
    const validGroupIds = new Set(drawerScope.visibleGroups.map((g) => g.id));
    const validGroupTypes = new Set(drawerScope.categories.map((c) => c.type));
    const validTagIds = new Set(drawerScope.tags.map((t) => t.id));
    setActiveFilters((current) => {
      const staleIp = current.ipIds.some((id) => !validIpIds.has(id));
      const staleGroup = current.groupIds.some((id) => !validGroupIds.has(id));
      const staleType = current.groupTypes.some((type) => !validGroupTypes.has(type));
      const staleExtraTag = current.extraTagIds.some((id) => !validTagIds.has(id));
      if (!staleIp && !staleGroup && !staleType && !staleExtraTag) {
        return current;
      }
      return {
        ...current,
        ipIds: staleIp ? current.ipIds.filter((id) => validIpIds.has(id)) : current.ipIds,
        groupIds: staleGroup ? current.groupIds.filter((id) => validGroupIds.has(id)) : current.groupIds,
        groupTypes: staleType ? current.groupTypes.filter((type) => validGroupTypes.has(type)) : current.groupTypes,
        extraTagIds: staleExtraTag ? current.extraTagIds.filter((id) => validTagIds.has(id)) : current.extraTagIds,
      };
    });
  }, [
    drawerScope.categories,
    drawerScope.errorMessage,
    drawerScope.ips,
    drawerScope.isLoading,
    drawerScope.tags,
    drawerScope.visibleGroups,
    shouldLoadDrawerScope,
  ]);

  const insets = useSafeAreaInsets();
  const scrollY = useSharedValue(0);
  const scrollOffsetRef = useRef(0);

  const filterResetKey = useMemo(
    () => JSON.stringify([space, tagId, activeFilters, toneFilter, includeSecondaryPalette, similarityMode, paletteToneVariant, preserveImageIdsOrder, sortOrder, similarSeedImage?.id ?? null]),
    [activeFilters, includeSecondaryPalette, paletteToneVariant, preserveImageIdsOrder, similarSeedImage?.id, similarityMode, sortOrder, space, tagId, toneFilter],
  );

  useEffect(() => {
    scrollY.value = 0;
    scrollOffsetRef.current = 0;
  }, [filterResetKey, scrollY]);

  useEffect(() => {
    if (!hasActiveFilters && !combinedLoading && images.length === 0) {
      scrollY.value = 0;
      scrollOffsetRef.current = 0;
    }
  }, [combinedLoading, hasActiveFilters, images.length, scrollY]);

  const stableBottomInset = useStableBottomInset();
  const selectionListContentContainerStyle = useMemo(
    () => ({
      paddingBottom: multiSelect.isSelectionMode
        ? stableBottomInset + metrics.bottomActionHeight + spacing[5]
        : stableBottomInset + spacing[4],
    }),
    [multiSelect.isSelectionMode, stableBottomInset]
  );

  const swipeFilterDrawerPanResponder = useEdgeFilterDrawerGesture({
    enabled: !multiSelect.isSelectionMode && !isFilterDrawerOpen,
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
          request: { ...mediaRequest, imageIds: isQueryScopedByIds ? repeated.data ?? [] : undefined },
          label: `#${tag?.name ?? '标签'} · ${filterLabel}`,
          space,
          orderBy: sortOrder,
        }
      : { type: 'tag', tagId, space, orderBy: sortOrder };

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

  function handleFindSimilarVisual(seed: ImageListItem) {
    multiSelect.clearSelection();
    startSimilarVisual(seed);
  }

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
      if (key.startsWith('ip:')) {
        const id = Number(key.slice(3));
        setActiveFilters((current) => ({ ...current, ipIds: current.ipIds.filter((v) => v !== id) }));
        return;
      }
      if (key.startsWith('group:')) {
        const id = Number(key.slice(6));
        setActiveFilters((current) => ({ ...current, groupIds: current.groupIds.filter((v) => v !== id) }));
        return;
      }
      if (key.startsWith('groupType:')) {
        const type = key.slice(10);
        setActiveFilters((current) => ({
          ...current,
          groupTypes: current.groupTypes.filter((v) => v !== type),
        }));
        return;
      }
      if (key.startsWith('extraTag:')) {
        const id = Number(key.slice(9));
        setActiveFilters((current) => ({
          ...current,
          extraTagIds: current.extraTagIds.filter((v) => v !== id),
        }));
        return;
      }
      if (
        key === 'favorite' ||
        key === 'ungrouped' ||
        key === 'recentViewed' ||
        key === 'similarSameSize' ||
        key === 'similarFilenamePrefix' ||
        key === 'similarDuplicate'
      ) {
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


  const footer = multiSelect.isSelectionMode ? (
    <BatchImageOrganizePanel
      onChanged={() => {
        reloadAll();
        onChanged?.();
      }}
      onClearSelection={multiSelect.clearSelection}
      onDeleted={() => {
        reloadAll();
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

  function toggleIpFilter(ipId: number) {
    setActiveFilters((current) => ({
      ...current,
      ipIds: current.ipIds.includes(ipId) ? current.ipIds.filter((item) => item !== ipId) : [...current.ipIds, ipId],
    }));
  }

  function toggleGroupFilter(groupId: number) {
    setActiveFilters((current) => ({
      ...current,
      groupIds: current.groupIds.includes(groupId)
        ? current.groupIds.filter((item) => item !== groupId)
        : [...current.groupIds, groupId],
    }));
  }

  function toggleGroupTypeFilter(groupType: string) {
    setActiveFilters((current) => ({
      ...current,
      groupTypes: current.groupTypes.includes(groupType)
        ? current.groupTypes.filter((item) => item !== groupType)
        : [...current.groupTypes, groupType],
    }));
  }

  function toggleExtraTagFilter(extraTagId: number) {
    setActiveFilters((current) => ({
      ...current,
      extraTagIds: current.extraTagIds.includes(extraTagId)
        ? current.extraTagIds.filter((item) => item !== extraTagId)
        : [...current.extraTagIds, extraTagId],
    }));
  }

  function toggleAspectFilter(aspectRatio: ImageAspectRatioFilter, label: string) {
    setActiveFilters((current) => ({
      ...current,
      aspectRatio: current.aspectRatio === aspectRatio ? null : aspectRatio,
      aspectLabel: current.aspectRatio === aspectRatio ? null : label,
    }));
  }

  function toggleSizeFilter(size: TagResultFileSizeFilter) {
    setActiveFilters((current) => ({ ...current, size: current.size?.label === size.label ? null : size }));
  }

  function toggleBooleanFilter(key: 'favorite' | 'ungrouped' | 'recentViewed') {
    setActiveFilters((current) => ({ ...current, [key]: !current[key] }));
  }

  function toggleSimilarFilter(key: SimilarFilterKey) {
    setActiveFilters((current) => ({ ...current, [key]: !current[key] }));
  }

  const handleClearAllFilters = useCallback(() => {
    setActiveFilters(EMPTY_TAG_RESULT_FILTERS);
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
    enabled: Boolean(tag),
    fallbackUris: resolvedCoverUris,
    refreshToken,
    space,
    targetId: tagId,
    targetType: 'tag',
  });

  const tagCoverContext = useMemo<IpCoverContext | null>(() => {
    const primaryAsset = images.find((item) => Boolean(item.coverThumbnailFileUri || item.thumbnailFileUri)) ?? images[0];
    const primaryUri = resolvedCoverUris[0] ?? primaryAsset?.coverThumbnailFileUri ?? primaryAsset?.thumbnailFileUri ?? null;
    if (!primaryUri && !primaryAsset) {
      return null;
    }
    return {
      ip: {
        id: tagId,
        name: tag?.name ?? '',
        description: null,
        isFavorite: false,
        isPinned: false,
        sortOrder: 0,
        coverImageAssetId: primaryAsset?.id ?? null,
        coverBlurEnabled: false,
        coverBlurRadius: null,
        deletedAt: null,
        createdAt: '',
        updatedAt: '',
      },
      coverImageAssetId: primaryAsset?.id ?? null,
      coverThumbnailFileUri: primaryUri,
      coverDominantHex: primaryAsset?.dominantHex ?? null,
      coverPaletteJson: null,
    };
  }, [images, resolvedCoverUris, tag?.name, tagId]);
  const {
    coverUri: backdropCoverUri,
    coverBlurRadius: backdropCoverBlurRadius,
    theme: backdropTheme,
  } = useIpImmersiveBackdrop(tagCoverContext, space);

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
      <View style={styles.toolbarSpacer}>
        <GalleryToolbarRow
          allSelected={multiSelect.allSelected}
          cardPresentation={cardPresentation}
          densityState={densityState}
          isSelectionMode={multiSelect.isSelectionMode}
          onChangeDensityState={setDensityState}
          onChangeSortOrder={handleChangeSortOrder}
          onChangeViewMode={setViewMode}
          onToggleCardPresentation={toggleCardPresentation}
          onToggleSelectAll={multiSelect.toggleSelectAll}
          onToggleSelectionMode={handleToggleSelectionMode}
          selectionDisabled={selectableAssets.length === 0}
          sortOrder={sortOrder}
          space={space}
          tone="glass"
          viewMode={viewMode}
        />
      </View>
    ),
    [
      cardPresentation,
      densityState,
      handleChangeSortOrder,
      handleToggleSelectionMode,
      multiSelect.allSelected,
      multiSelect.isSelectionMode,
      multiSelect.toggleSelectAll,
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
      <View style={styles.moodboardHeroWrapper}>
        <CollectionMoodboardHeader
          coverBlurEnabled={false}
          coverUris={resolvedCoverUris}
          editable={false}
          filterStripSlot={filterStripSlot}
          imageCount={resolvedImageCount}
          slotUris={moodboard.resolvedSlotUris}
          space={space}
          templateId={moodboard.resolvedTemplateId}
          title={tag ? `#${tag.name}` : '标签结果'}
          tone="glass"
          toolbarSlot={toolbarSlot}
          videoCount={resolvedVideoCount}
        />
      </View>
    ),
    [
      canEditMoodboard,
      filterStripSlot,
      handleOpenMoodboardEditor,
      moodboard.resolvedSlotUris,
      moodboard.resolvedTemplateId,
      resolvedCoverUris,
      resolvedImageCount,
      resolvedVideoCount,
      space,
      tag,
      toolbarSlot,
    ],
  );

  const filterEmptyComponent = useMemo(() => {
    if (combinedLoading && images.length === 0) {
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
    if (!hasActiveFilters || combinedLoading || images.length > 0) {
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
        iconName="search-outline"
        onAction={guidance.onAction}
        title={guidance.title}
        tone="glass"
      />
    );
  }, [
    activeFilters.hueBucket,
    combinedLoading,
    densityState.grid,
    densityState.masonry,
    handleClearAllFilters,
    hasActiveFilters,
    images.length,
    includeSecondaryPalette,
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
          onLongPress={handleTileLongPress}
          onPress={handleTilePress}
          selected={selectedIdSet.has(image.id)}
          isSelectionMode={multiSelect.isSelectionMode}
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
          isTallOverflow={renderCtx?.isTallOverflow}
          onLongPress={handleTileLongPress}
          onPress={handleTilePress}
          selected={selectedIdSet.has(image.id)}
          isSelectionMode={multiSelect.isSelectionMode}
          space={space}
        />
      ),
    [handleTileLongPress, handleTilePress, multiSelect.isSelectionMode, selectedIdSet, space, viewMode],
  );

  const isInitialTagLoading =
    (!tag && isLoading) || (!hasActiveFilters && combinedLoading && images.length === 0);
  const isTagEmpty = !hasActiveFilters && !combinedLoading && images.length === 0;
  const showFallbackStateHeader =
    isInitialTagLoading || Boolean(combinedError) || isTagEmpty;

  return (
    <View style={styles.host} {...swipeFilterDrawerPanResponder.panHandlers}>
    <ImmersivePageBackdrop
      coverBlurRadius={backdropCoverBlurRadius}
      coverUri={backdropCoverUri}
      space={space}
      theme={backdropTheme}
    />
    <ScreenScaffold
      backgroundColor="transparent"
      footer={footer}
      footerNaked={true}
      showHeader={false}
      fullScreen={true}
      contentContainerStyle={{ paddingHorizontal: 0, paddingTop: 0, paddingBottom: 0, gap: 0, flex: 1 }}
    >
      <ImmersiveIpStickyHeader
        count={showFallbackStateHeader ? undefined : (media.totalCount ?? images.length)}
        onBack={onBack}
        rightActions={
          showFallbackStateHeader ? undefined : multiSelect.isSelectionMode ? (
            <GallerySelectionModeActions
              allSelected={multiSelect.allSelected}
              compact={true}
              onComplete={multiSelect.clearSelection}
              onToggleSelectAll={multiSelect.toggleSelectAll}
              selectAllDisabled={selectableAssets.length === 0}
              tone="glass"
            />
          ) : (
            <View style={styles.pinnedRightActions}>
              {resolvedImageCount > 0 ? (
                <ImmersiveGlassIconButton
                  accessibilityLabel={`打开标签画册：${tag ? `#${tag.name}` : '标签'}`}
                  compact
                  onPress={() => setIsZineVisible(true)}
                >
                  <Ionicons color={glassSurfaceColors.idleIcon} name="book-outline" size={15} />
                </ImmersiveGlassIconButton>
              ) : null}
              <SortMenuButton
                compact={true}
                onChange={handleChangeSortOrder}
                orderBy={sortOrder}
                space={space}
                tone="glass"
              />
              <ImmersiveGlassIconButton
                accessibilityLabel={hasActiveFilters ? '已筛选，打开筛选抽屉' : '打开筛选抽屉'}
                accessibilityState={{ expanded: isFilterDrawerOpen }}
                active={hasActiveFilters}
                compact
                onPress={() => setIsFilterDrawerOpen(true)}
              >
                <FilterIcon color={hasActiveFilters ? glassSurfaceColors.activeText : glassSurfaceColors.idleIcon} />
              </ImmersiveGlassIconButton>
            </View>
          )
        }
        showBackButton
        staticFallback
        theme={backdropTheme}
        title={tag ? `#${tag.name}` : '标签结果'}
        titleSlot={
          showFallbackStateHeader ? undefined : (
            <CollectionStickyHeaderTitle
              count={media.totalCount ?? images.length}
              scrollY={scrollY}
              title={tag ? `#${tag.name}` : '标签结果'}
              tone="glass"
            />
          )
        }
      />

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
            <FilterOptionChip label="未分组" selected={activeFilters.ungrouped} onPress={() => toggleBooleanFilter('ungrouped')} />
            <FilterOptionChip label="最近查看" selected={activeFilters.recentViewed} onPress={() => toggleBooleanFilter('recentViewed')} />
          </View>
          <Text style={styles.drawerSectionTitle}>相似 · 多选</Text>
          <View style={styles.filterOptionGrid}>
            <FilterOptionChip label="同尺寸" selected={activeFilters.similarSameSize} onPress={() => toggleSimilarFilter('similarSameSize')} />
            <FilterOptionChip label="文件名前缀" selected={activeFilters.similarFilenamePrefix} onPress={() => toggleSimilarFilter('similarFilenamePrefix')} />
            <FilterOptionChip label="疑似重复" selected={activeFilters.similarDuplicate} onPress={() => toggleSimilarFilter('similarDuplicate')} />
          </View>
        </View>

        <CrossIpFilterSections
          categories={drawerScope.categories}
          errorMessage={drawerScope.errorMessage}
          groups={drawerScope.visibleGroups}
          ips={drawerScope.ips}
          loading={drawerScope.isLoading}
          onChangeTagMatchMode={(tagMatchMode) =>
            setActiveFilters((current) => ({ ...current, tagMatchMode }))
          }
          onRetry={drawerScope.reload}
          onToggleGroup={toggleGroupFilter}
          onToggleGroupType={toggleGroupTypeFilter}
          onToggleIp={toggleIpFilter}
          onToggleTag={toggleExtraTagFilter}
          selectedGroupIds={activeFilters.groupIds}
          selectedGroupTypes={activeFilters.groupTypes}
          selectedIpIds={activeFilters.ipIds}
          selectedTagIds={activeFilters.extraTagIds}
          showCategorySection={true}
          showIpNameOnGroups={drawerScope.ips.length > 1}
          tagMatchMode={activeFilters.tagMatchMode}
          tagSectionTitle="叠加其他标签 · 多选"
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
        emptyActionLabel={undefined}
        emptyDescription="这个标签当前没有关联中的图片，可能都已移入回收站或还没被使用。"
        emptyIconName="search-outline"
        emptyTitle="暂无标签结果"
        emptyTone="glass"
        errorMessage={combinedError}
        isEmpty={isTagEmpty}
        loading={isInitialTagLoading}
        loadingDescription="本地标签结果读取完成后，这里会展示关联图片。"
        loadingTitle="正在读取标签结果"
        onRetry={reloadAll}
      >
        <VirtualizedAssetCollection
          cardPresentation={cardPresentation}
          collectionRef={collectionRef}
          contentContainerStyle={selectionListContentContainerStyle}
          densityState={densityState}
          emptyComponent={filterEmptyComponent}
          scrollOffsetRef={scrollOffsetRef}
          scrollY={scrollY}
          datasetResetKey={filterResetKey}
          isSelectionMode={multiSelect.isSelectionMode}
          selectedIds={multiSelect.selectedImageIds}
          onChangeSelectedIds={multiSelect.setSelectedImageIds}
          onChangeDensityState={setDensityState}
          scrubberBottomInset={(multiSelect.isSelectionMode ? 84 : 24) + stableBottomInset}
          scrubberSortOrder={sortOrder}
          scrubberTopInset={spacing[4]}
          selectableMediaTypes={SELECTABLE_MEDIA_TYPES}
          headerComponent={headerComponent}
          heroScopeKey={heroScopeKey}
          images={images}
          isLoadingMore={media.isLoadingMore}
          listRef={scrollViewRef}
          onEndReached={media.loadMore}
          space={space}
          renderAsset={renderGalleryAsset}
          viewMode={viewMode}
        />
      </PageStateBlock>
    </ScreenScaffold>
    {!multiSelect.isSelectionMode ? <ImmersiveBottomGlassEdge theme={backdropTheme} /> : null}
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
      targetId={tagId}
      targetType="tag"
      title={tag ? `#${tag.name}` : '标签结果'}
      videoCount={resolvedVideoCount}
      visible={isMoodboardEditorOpen}
    />
    <ZineMonographReaderModal
      ipName={tag ? `#${tag.name}` : '标签画册'}
      onClose={() => setIsZineVisible(false)}
      onMutated={() => {
        reload();
        onChanged?.();
      }}
      onOpenImage={(img) =>
        onOpenImage(
          img.id,
          { type: 'tag', tagId, space, orderBy: 'createdAtDesc' },
          null,
          heroScopeKey,
        )
      }
      onToast={showToast}
      space={space}
      tagId={tagId}
      visible={isZineVisible}
    />
    <PersonalStealthCurtain space={space} />
    </View>
  );
}

function hasImageOnlyFilter(filters: TagResultFilterState): boolean {
  return Boolean(filters.aspectRatio || filters.similarDuplicate || filters.similarFilenamePrefix || filters.similarSameSize);
}

const styles = StyleSheet.create({
  host: {
    flex: 1,
  },
  moodboardHeroWrapper: {
    backgroundColor: 'transparent',
    paddingTop: spacing[2],
  },
  toolbarSpacer: {
    marginTop: spacing[1.5],
  },
  pinnedRightActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[1],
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
  filterDrawerList: {
    maxHeight: 250,
  },
  drawerFeedbackRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    paddingVertical: spacing[1],
  },
  drawerFeedbackText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  drawerRetryText: {
    ...typography.textStyles.caption,
    color: colors.primary.active,
    fontWeight: '600',
  },
  fillCell: {
    width: '100%',
  },
});




