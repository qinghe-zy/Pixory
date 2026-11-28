import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, { useSharedValue } from 'react-native-reanimated';
import { BlurView } from 'expo-blur';
import Svg, { Path } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ActiveFilterStrip, type ActiveFilterChip } from '../components/ActiveFilterStrip';
import { useToast } from '../components/AppToast';
import { AssetDetailRow } from '../components/AssetDetailRow';
import { AssetFilterDrawer, FilterOptionChip } from '../components/AssetFilterDrawer';
import { CrossIpFilterSections } from '../components/taxonomy';
import { AssetPeekModal } from '../components/AssetPeekModal';
import { BatchImageOrganizePanel } from '../components/BatchImageOrganizePanel';
import { ChromaticRibbon } from '../components/ChromaticRibbon';
import { SimilarModeFilterSection } from '../components/SimilarModeFilterSection';
import { EmptyState } from '../components/EmptyState';
import { FilterIcon, GalleryStatusBarShield, galleryHeaderStyles } from '../components/GalleryHeaders';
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
import { commonButtonCopy, commonEmptyStateCopy } from '../constants/copy';
import { getGroupTypeLabel } from '../constants/groups';
import { imageRepository, ipRepository, runWithDatabaseSpace, type ImageAspectRatioFilter, type ImageListItem, type IpRecord, type PixorySpace, type TagMatchMode } from '../database';
import { colors, componentTokens, layout, metrics, radius, rhythm, spacing, typography } from '../design/tokens';
import { useCrossIpFilterScope } from '../hooks/taxonomy/useCrossIpFilterScope';
import { useScreenLoad } from '../hooks/useScreenLoad';
import { useCompactHeaderAnimation } from '../hooks/useCompactHeaderAnimation';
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
import { emitAssetPatched } from '../services/assetMutationEvents';
import { scheduleIdleColorBackfill } from '../services/colorExtractionService';
import type { PaletteSwatch } from '../services/imagePaletteService';
import { useLastViewedAssetId } from '../services/globalViewState';
import type { ImageViewerContext } from '../navigation/imageViewerContext';
import { resolveHueBandById, type ImageColorHueBucket } from '../utils/colorSpectrum';
import type { PaletteToneVariant, VisualSimilarityMode } from '../utils/visualSimilarity';

type FileSizeFilter = { label: string; minFileSize?: number; maxFileSize?: number };

interface AllImagesFilterState {
  favorite: boolean;
  ungrouped: boolean;
  untagged: boolean;
  recentViewed: boolean;
  similarDuplicate: boolean;
  mimeType: string | null;
  mimeLabel: string | null;
  aspectRatio: ImageAspectRatioFilter | null;
  aspectLabel: string | null;
  hueBucket: ImageColorHueBucket | null;
  size: FileSizeFilter | null;
  groupIds: number[];
  groupTypes: string[];
  tagIds: number[];
  tagMatchMode: TagMatchMode;
}

const EMPTY_FILTERS: AllImagesFilterState = {
  favorite: false,
  ungrouped: false,
  untagged: false,
  recentViewed: false,
  similarDuplicate: false,
  mimeType: null,
  mimeLabel: null,
  aspectRatio: null,
  aspectLabel: null,
  hueBucket: null,
  size: null,
  groupIds: [],
  groupTypes: [],
  tagIds: [],
  tagMatchMode: 'all',
};

const SELECTABLE_MEDIA_TYPES = ['image', 'video'] as const;

interface AllImagesScreenProps {
  ipId: number;
  space?: PixorySpace;
  refreshToken: number;
  initialHueBucket?: ImageColorHueBucket | null;
  initialIncludeSecondaryPalette?: boolean;
  initialSimilarSeedImage?: ImageListItem | null;
  initialSimilarityMode?: VisualSimilarityMode;
  initialPaletteToneVariant?: PaletteToneVariant;
  initialRecipeSwatches?: PaletteSwatch[] | null;
  onBack: () => void;
  onChanged?: () => void;
  onImportImages: () => void;
  onOpenImage: (imageId: number, context: ImageViewerContext, heroOriginRect?: HeroSourceRect | null, heroScopeKey?: string) => void;
  onOpenImageDetail: (imageId: number) => void;
  onStartBatchManagement: (imageId: number) => void;
  onSendToAi?: (images: ImageListItem[]) => void;
}

export function AllImagesScreen({
  ipId,
  space = 'normal',
  refreshToken,
  initialHueBucket = null,
  initialIncludeSecondaryPalette = false,
  initialSimilarSeedImage = null,
  initialSimilarityMode = 'balanced',
  initialPaletteToneVariant = 'similar',
  initialRecipeSwatches = null,
  onBack,
  onChanged,
  onImportImages,
  onOpenImage,
  onOpenImageDetail,
  onSendToAi,
}: AllImagesScreenProps) {
  const { showToast } = useToast();
  const heroScopeKey = `all-images:${ipId}:${useId()}`;
  const hasVisualPresetEntry = Boolean(
    initialHueBucket ||
      initialSimilarSeedImage ||
      (initialRecipeSwatches && initialRecipeSwatches.length > 0),
  );
  const initialVisualResetKey = useMemo(
    () =>
      JSON.stringify([
        space,
        ipId,
        initialHueBucket ?? null,
        initialIncludeSecondaryPalette,
        initialSimilarSeedImage?.id ?? null,
        initialSimilarityMode,
        initialPaletteToneVariant,
        initialRecipeSwatches?.map((s) => s.hex).join(',') ?? '',
      ]),
    [
      ipId,
      initialHueBucket,
      initialIncludeSecondaryPalette,
      initialPaletteToneVariant,
      initialRecipeSwatches,
      initialSimilarSeedImage?.id,
      initialSimilarityMode,
      space,
    ],
  );
  const lastResetScopeKeyRef = useRef(initialVisualResetKey);
  const [activeFilters, setActiveFilters] = useState<AllImagesFilterState>(() =>
    initialHueBucket ? { ...EMPTY_FILTERS, hueBucket: initialHueBucket } : EMPTY_FILTERS,
  );
  const [isFilterDrawerOpen, setIsFilterDrawerOpen] = useState(false);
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
    resetKey: initialVisualResetKey,
    drawerOpen: isFilterDrawerOpen,
    hueBucket: activeFilters.hueBucket,
    initialIncludeSecondaryPalette,
    initialSimilarSeedImage,
    initialSimilarityMode,
    initialPaletteToneVariant,
    initialRecipeSwatches,
    onToast: showToast,
  });
  const {
    similarSeedImage,
    setToneFilter,
    toneFilter,
    includeSecondaryPalette,
    setIncludeSecondaryPalette,
    toggleIncludeSecondaryPalette,
    similarityMode,
    setSimilarityMode,
    paletteToneVariant,
    setPaletteToneVariant,
    setRecipeSwatches,
    recipeTargets,
    recipeKey,
    hasRecipeQuery,
    preserveImageIdsOrder,
    coverage,
    startSimilarVisual,
    handleChangeSortOrder,
    resetAllVisualFilters,
    visualFilterLabels,
    visualFilterChips,
    handleRemoveVisualChip,
  } = visualFilters;

  useEffect(() => {
    if (lastResetScopeKeyRef.current === initialVisualResetKey) {
      return;
    }
    lastResetScopeKeyRef.current = initialVisualResetKey;
    setIsFilterDrawerOpen(false);
    setPeekImage(null);
    setPeekOriginRect(null);
    setActiveFilters(
      initialHueBucket ? { ...EMPTY_FILTERS, hueBucket: initialHueBucket } : EMPTY_FILTERS,
    );
  }, [initialHueBucket, initialVisualResetKey]);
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
  const insets = useSafeAreaInsets();
  const scrollY = useSharedValue(0);

  const [drawerLoadedScopeKey, setDrawerLoadedScopeKey] = useState<string | null>(null);
  const drawerScopeKey = `${space}:${ipId}:${refreshToken}`;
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
    ip: IpRecord | null;
  }>(
    async () => {
      return runWithDatabaseSpace(space, async (db) => {
        const ip = await ipRepository.findById(db, ipId);
        return { ip };
      });
    },
    ['AllImagesScreen:meta', ipId, refreshToken, space],
    {
      formatError: (error) => {
        const message = error instanceof Error ? error.message : '未知错误';
        return `读取图片库失败：${message}`;
      },
      initialData: { ip: null },
      deferUntilInteractions: true,
    }
  );

  const drawerScope = useCrossIpFilterScope(space, {
    enabled: true,
    fixedIpId: ipId,
    refreshToken,
    selectedGroupIds: activeFilters.groupIds,
  });

  const mediaRequest = {
    aspectRatio: activeFilters.aspectRatio ?? undefined,
    favoritesOnly: activeFilters.favorite || undefined,
    groupIds: activeFilters.groupIds,
    groupTypes: activeFilters.groupTypes,
    hueBucket: activeFilters.hueBucket ?? undefined,
    imageIds: undefined as number[] | undefined,
    includeSecondaryPalette: includeSecondaryPalette || undefined,
    ipId,
    maxFileSize: activeFilters.size?.maxFileSize,
    mediaType:
      hasImageOnlyFilter(activeFilters) ||
      (similarSeedImage !== null && similarityMode !== 'palette')
        ? ('image' as const)
        : ('all' as const),
    mimeType: activeFilters.mimeType ?? undefined,
    minFileSize: activeFilters.size?.minFileSize,
    orderBy: activeFilters.recentViewed ? 'lastViewedAtDesc' as const : sortOrder,
    preserveImageIdsOrder: preserveImageIdsOrder || undefined,
    recentlyViewedOnly: activeFilters.recentViewed || undefined,
    tagIds: activeFilters.tagIds,
    tagMatchMode: activeFilters.tagMatchMode,
    toneFilter: toneFilter ?? undefined,
    ungroupedOnly: activeFilters.ungrouped || undefined,
    untaggedOnly: activeFilters.untagged || undefined,
  };
  const isSimilarityQueryActive =
    activeFilters.similarDuplicate || similarSeedImage !== null || hasRecipeQuery;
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
        if (hasRecipeQuery) {
          const recipeIds = await imageRepository.findRecipeMatchedImageIds(db, recipeTargets, mediaRequest);
          if (duplicateIds) {
            const duplicateSet = new Set(duplicateIds);
            return recipeIds.filter((id) => duplicateSet.has(id));
          }
          return recipeIds;
        }
        return duplicateIds;
      });
    },
    [
      'AllImagesScreen:similar',
      activeFilters,
      hasRecipeQuery,
      includeSecondaryPalette,
      ipId,
      isSimilarityQueryActive,
      paletteToneVariant,
      recipeKey,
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
      ? `pending:${similarSeedImage?.id ?? 0}:${similarityMode}:${paletteToneVariant}:${recipeKey}`
      : `ready:${similarSeedImage?.id ?? 0}:${similarityMode}:${paletteToneVariant}:${recipeKey}:${preserveImageIdsOrder ? 'rel' : 'sort'}:${buildOrderedIdsKey(similarIds)}`
    : 'off';
  const isMediaEnabled = !isSimilarityQueryActive || (!isSimilarityLoading && similarIds != null);
  const media = useMediaCursorCollection({
    enabled: isMediaEnabled,
    formatError: (error) => `读取图片库失败：${error instanceof Error ? error.message : '未知错误'}`,
    request: { ...mediaRequest, imageIds: isSimilarityQueryActive ? similarIds ?? [] : undefined },
    requestKey: JSON.stringify(['AllImagesScreen:media', space, ipId, refreshToken, activeFilters, toneFilter, includeSecondaryPalette, preserveImageIdsOrder, sortOrder, similarityKey]),
    space,
  });

  const ip = data?.ip ?? null;
  const images = media.items;
  const selectableAssets = images;
  const tags = drawerScope.tags;
  const isMediaLoading = isMediaEnabled && media.isLoading;
  const isLoading = (!ip && isMetadataLoading) || isMediaLoading || (isSimilarityQueryActive && isSimilarityLoading);
  const errorMessage = metadataErrorMessage ?? similarityErrorMessage ?? media.errorMessage;
  const reload = () => {
    reloadMetadata();
    if (shouldLoadDrawerTags) {
      drawerScope.reload();
    }
    reloadSimilarity();
    media.reload();
  };
  const activeFilterLabels = useMemo(() => {
    const labels: string[] = [];
    if (activeFilters.favorite) labels.push('收藏');
    if (activeFilters.ungrouped) labels.push('未分组');
    if (activeFilters.untagged) labels.push('无标签');
    if (activeFilters.recentViewed) labels.push('最近查看');
    if (activeFilters.similarDuplicate) labels.push('相似图片');
    if (activeFilters.mimeLabel) labels.push(activeFilters.mimeLabel);
    if (activeFilters.aspectLabel) labels.push(activeFilters.aspectLabel);
    if (activeFilters.hueBucket) {
      const band = resolveHueBandById(activeFilters.hueBucket);
      if (band) labels.push(band.label);
    }
    if (activeFilters.size) labels.push(activeFilters.size.label);
    if (activeFilters.groupIds.length > 0) labels.push(`分组 ${activeFilters.groupIds.length}`);
    if (activeFilters.groupTypes.length > 0) labels.push(`分类 ${activeFilters.groupTypes.length}`);
    if (activeFilters.tagIds.length > 0) labels.push(`标签 ${activeFilters.tagIds.length}`);
    labels.push(...visualFilterLabels);
    return labels;
  }, [activeFilters, visualFilterLabels]);

  const activeFilterChips = useMemo<ActiveFilterChip[]>(() => {
    const chips: ActiveFilterChip[] = [];
    if (activeFilters.favorite) chips.push({ key: 'favorite', label: '收藏' });
    if (activeFilters.ungrouped) chips.push({ key: 'ungrouped', label: '未分组' });
    if (activeFilters.untagged) chips.push({ key: 'untagged', label: '无标签' });
    if (activeFilters.recentViewed) chips.push({ key: 'recentViewed', label: '最近查看' });
    if (activeFilters.similarDuplicate) chips.push({ key: 'similarDuplicate', label: '相似图片' });
    if (activeFilters.aspectLabel) chips.push({ key: 'aspect', label: activeFilters.aspectLabel });
    if (activeFilters.mimeLabel) chips.push({ key: 'mime', label: activeFilters.mimeLabel });
    if (activeFilters.size) chips.push({ key: 'size', label: activeFilters.size.label });
    if (activeFilters.hueBucket) {
      const band = resolveHueBandById(activeFilters.hueBucket);
      if (band) chips.push({ key: 'hue', label: band.label, swatchHex: band.swatchHex });
    }
    chips.push(...visualFilterChips);
    const tagNameById = new Map(tags.map((t) => [t.id, t.name]));
    for (const groupId of activeFilters.groupIds) {
      const groupName = drawerScope.groupLabelMap.get(groupId);
      if (groupName) chips.push({ key: `group:${groupId}`, label: groupName });
    }
    for (const gType of activeFilters.groupTypes) {
      chips.push({ key: `groupType:${gType}`, label: getGroupTypeLabel(gType) });
    }
    for (const tagId of activeFilters.tagIds) {
      const tagName = tagNameById.get(tagId);
      if (tagName) chips.push({ key: `tag:${tagId}`, label: `#${tagName}` });
    }
    return chips;
  }, [activeFilters, drawerScope.groupLabelMap, tags, visualFilterChips]);

  useEffect(() => {
    if (!shouldLoadDrawerTags || drawerScope.isLoading || drawerScope.errorMessage) {
      return;
    }
    const validGroupIds = new Set(drawerScope.visibleGroups.map((g) => g.id));
    const validGroupTypes = new Set(drawerScope.categories.map((c) => c.type));
    const validTagIds = new Set(drawerScope.tags.map((t) => t.id));
    setActiveFilters((current) => {
      const hasStaleGroup = current.groupIds.some((id) => !validGroupIds.has(id));
      const hasStaleCategory = current.groupTypes.some((type) => !validGroupTypes.has(type));
      const hasStaleTag = current.tagIds.some((id) => !validTagIds.has(id));
      if (!hasStaleGroup && !hasStaleCategory && !hasStaleTag) {
        return current;
      }
      return {
        ...current,
        groupIds: hasStaleGroup ? current.groupIds.filter((id) => validGroupIds.has(id)) : current.groupIds,
        groupTypes: hasStaleCategory ? current.groupTypes.filter((type) => validGroupTypes.has(type)) : current.groupTypes,
        tagIds: hasStaleTag ? current.tagIds.filter((id) => validTagIds.has(id)) : current.tagIds,
      };
    });
  }, [
    drawerScope.categories,
    drawerScope.errorMessage,
    drawerScope.isLoading,
    drawerScope.tags,
    drawerScope.visibleGroups,
    shouldLoadDrawerTags,
  ]);

  const activeFilterLabel = activeFilterLabels.length > 0 ? activeFilterLabels.join(' · ') : '全部';
  const hasActiveFilters = activeFilterLabels.length > 0;
  const multiSelect = useImageMultiSelect(
    useMemo(() => selectableAssets.map((image) => image.id), [selectableAssets]),
    { preserveSelection: isLoading },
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

  const selectionListContentContainerStyle = useMemo(
    () => ({
      paddingBottom: multiSelect.isSelectionMode
        ? insets.bottom + metrics.bottomActionHeight + spacing[5]
        : insets.bottom + spacing[4],
    }),
    [multiSelect.isSelectionMode, insets.bottom]
  );

  const statusBarHeight = Platform.OS === 'android' ? Math.max(StatusBar.currentHeight ?? 0, insets.top) : insets.top;

  const { compactHeaderStyle, compactAnimatedProps, heroStyle, heroAnimatedProps } = useCompactHeaderAnimation(scrollY, {
    threshold: [90, 110],
    translateYRange: [5, 0],
  });

  const scrollOffsetRef = useRef(0);
  const filterResetKey = useMemo(
    () => JSON.stringify([space, ipId, activeFilters, toneFilter, includeSecondaryPalette, similarityMode, paletteToneVariant, recipeKey, preserveImageIdsOrder, sortOrder, similarSeedImage?.id ?? null]),
    [activeFilters, includeSecondaryPalette, ipId, paletteToneVariant, preserveImageIdsOrder, recipeKey, similarSeedImage?.id, similarityMode, sortOrder, space, toneFilter],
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
          label: activeFilterLabel,
          space,
          orderBy: sortOrder,
        }
      : { type: 'ip-all', ipId, filter: { type: 'all' }, space, orderBy: sortOrder };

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
      if (key === 'mime') {
        setActiveFilters((current) => ({ ...current, mimeType: null, mimeLabel: null }));
        return;
      }
      if (key === 'size') {
        setActiveFilters((current) => ({ ...current, size: null }));
        return;
      }
      if (key.startsWith('group:')) {
        const id = Number(key.slice(6));
        setActiveFilters((current) => ({
          ...current,
          groupIds: current.groupIds.filter((gid) => gid !== id),
        }));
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
      if (key.startsWith('tag:')) {
        const id = Number(key.slice(4));
        setActiveFilters((current) => ({
          ...current,
          tagIds: current.tagIds.filter((tid) => tid !== id),
        }));
        return;
      }
      if (
        key === 'favorite' ||
        key === 'ungrouped' ||
        key === 'untagged' ||
        key === 'recentViewed' ||
        key === 'similarDuplicate'
      ) {
        setActiveFilters((current) => ({ ...current, [key]: false }));
      }
    },
    [handleRemoveVisualChip],
  );

  const toggleHueFilter = useCallback(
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
        imageRepository.update(db, target.id, { isFavorite: nextFavorite }),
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

  function toggleBooleanFilter(key: 'favorite' | 'ungrouped' | 'untagged' | 'recentViewed') {
    setActiveFilters((current) => ({ ...current, [key]: !current[key] }));
  }

  function toggleSimilarFilter() {
    setActiveFilters((current) => ({ ...current, similarDuplicate: !current.similarDuplicate }));
  }

  function toggleMimeFilter(mimeType: string, label: string) {
    setActiveFilters((current) => ({
      ...current,
      mimeType: current.mimeType === mimeType ? null : mimeType,
      mimeLabel: current.mimeType === mimeType ? null : label,
    }));
  }

  function toggleAspectFilter(aspectRatio: ImageAspectRatioFilter, label: string) {
    setActiveFilters((current) => ({
      ...current,
      aspectRatio: current.aspectRatio === aspectRatio ? null : aspectRatio,
      aspectLabel: current.aspectRatio === aspectRatio ? null : label,
    }));
  }

  function toggleSizeFilter(size: FileSizeFilter) {
    setActiveFilters((current) => ({
      ...current,
      size: current.size?.label === size.label ? null : size,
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

  function toggleTagFilter(tagId: number) {
    setActiveFilters((current) => ({
      ...current,
      tagIds: current.tagIds.includes(tagId)
        ? current.tagIds.filter((item) => item !== tagId)
        : [...current.tagIds, tagId],
    }));
  }

  const footer = multiSelect.isSelectionMode ? (
    <BatchImageOrganizePanel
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

  
  
  
  const handleClearAllFilters = useCallback(() => {
    setActiveFilters(EMPTY_FILTERS);
    resetAllVisualFilters();
  }, [resetAllVisualFilters]);

  const handleToggleSelectionMode = useCallback(() => {
    if (multiSelect.isSelectionMode) {
      multiSelect.clearSelection();
    } else {
      multiSelect.enterSelection();
    }
  }, [multiSelect.clearSelection, multiSelect.enterSelection, multiSelect.isSelectionMode]);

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

  const headingNode = useMemo(
    () => (
    <Animated.View
      animatedProps={heroAnimatedProps}
      style={[{ paddingTop: statusBarHeight + 12, paddingBottom: 10, paddingHorizontal: layout.pagePaddingHorizontal, backgroundColor: colors.background.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border.subtle }, heroStyle]}
    >
      {/* Row 1: Title and Actions */}
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing[2], flex: 1, marginRight: spacing[4] }}>
          {hasVisualPresetEntry ? (
            <Pressable
              accessibilityLabel="返回"
              accessibilityRole="button"
              hitSlop={8}
              onPress={onBack}
              style={styles.presetBackBtn}
            >
              <Ionicons color={colors.text.primary} name="chevron-back" size={20} />
            </Pressable>
          ) : null}
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10, flex: 1 }}>
            <Text numberOfLines={1} style={{ fontFamily: Platform.OS === 'ios' ? 'PingFang SC' : 'sans-serif', fontSize: 24, fontWeight: 'bold', letterSpacing: -0.5, color: colors.text.primary, flexShrink: 1 }}>
              {ip ? (ip.name.length > 5 ? ip.name : `全部素材.${ip.name}`) : '全部素材'}
            </Text>
            <Text style={{ fontFamily: Platform.OS === 'ios' ? 'PingFang SC' : 'sans-serif', fontSize: 12, fontWeight: '500', color: colors.text.secondary, flexShrink: 0 }}>
              {media.totalCount ?? images.length} 张素材
            </Text>
          </View>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <Pressable accessibilityLabel="导入素材" accessibilityRole="button" hitSlop={6} style={styles.importPillButton} onPress={onImportImages}>
            <Svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" color={colors.text.inverse}>
              <Path d="M12 4.5v15m7.5-7.5h-15" strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
            <Text style={styles.importPillText}>导入</Text>
          </Pressable>
        </View>
      </View>

      {/* Row 2: Quick Filter Chips */}
      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 12 }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingRight: 16 }} style={{ flex: 1, marginRight: 4 }}>
          <Pressable
            accessibilityLabel="显示全部素材"
            accessibilityRole="button"
            accessibilityState={{ selected: !hasActiveFilters }}
            onPress={handleClearAllFilters}
            style={[styles.filterChip, !hasActiveFilters && styles.filterChipActive]}
          >
            <Text style={[styles.filterChipText, !hasActiveFilters && styles.filterChipTextActive]}>全部</Text>
          </Pressable>
          
          <Pressable
            accessibilityLabel="筛选收藏素材"
            accessibilityRole="button"
            accessibilityState={{ selected: activeFilters.favorite }}
            onPress={() => setActiveFilters(prev => ({...prev, favorite: !prev.favorite}))}
            style={[styles.filterChip, activeFilters.favorite && styles.filterChipActive]}
          >
            <Svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" color={activeFilters.favorite ? colors.text.inverse : colors.text.tertiary} style={{ marginRight: 4 }}>
              <Path d="M11.48 3.499a.562.562 0 0 1 1.04 0l2.125 5.111a.563.563 0 0 0 .475.345l5.518.442c.499.04.701.663.321.988l-4.204 3.602a.563.563 0 0 0-.182.557l1.285 5.385a.562.562 0 0 1-.84.61l-4.725-2.885a.562.562 0 0 0-.586 0L6.982 20.54a.562.562 0 0 1-.84-.61l1.285-5.386a.562.562 0 0 0-.182-.557l-4.204-3.601a.562.562 0 0 1 .321-.989l5.518-.442a.563.563 0 0 0 .475-.345L11.48 3.5Z" strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
            <Text style={[styles.filterChipText, activeFilters.favorite && styles.filterChipTextActive]}>收藏</Text>
          </Pressable>

          {drawerScope.visibleGroups.map(group => {
            const selected = activeFilters.groupIds.includes(group.id);
            return (
              <Pressable
                key={group.id}
                accessibilityLabel={`筛选分组 ${group.name}`}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => toggleGroupFilter(group.id)}
                style={[styles.filterChip, selected && styles.filterChipActive]}
              >
                <Text style={[styles.filterChipText, selected && styles.filterChipTextActive]}>{group.name}</Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <View style={{ backgroundColor: colors.background.surface, paddingLeft: 6 }}>
          <Pressable
            accessibilityLabel={hasActiveFilters ? '已筛选，打开筛选抽屉' : '打开筛选抽屉'}
            accessibilityRole="button"
            accessibilityState={{ expanded: isFilterDrawerOpen }}
            hitSlop={8}
            style={styles.advancedFilterButton}
            onPress={() => setIsFilterDrawerOpen(true)}
          >
            <FilterIcon color={colors.text.secondary} />
            <Text style={styles.advancedFilterText}>筛选</Text>
          </Pressable>
        </View>
      </View>

      {/* Row 3: Unified Sort, Layout Dropdown & Icon Selection Controls */}
      <View style={styles.toolbarWrapper}>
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
          viewMode={viewMode}
        />
        <ActiveFilterStrip
          chips={activeFilterChips}
          notice={singleSeedNotice}
          onClearAll={handleClearAllFilters}
          onRemoveChip={handleRemoveFilterChip}
          resultCount={media.totalCount ?? images.length}
        />
      </View>
    </Animated.View>
    ),
    [
      activeFilterChips,
      activeFilters.favorite,
      activeFilters.groupIds,
      cardPresentation,
      densityState,
      drawerScope.visibleGroups,
      handleChangeSortOrder,
      handleClearAllFilters,
      handleRemoveFilterChip,
      handleToggleSelectionMode,
      hasActiveFilters,
      hasVisualPresetEntry,
      heroAnimatedProps,
      heroStyle,
      images.length,
      ip,
      isFilterDrawerOpen,
      media.totalCount,
      multiSelect.allSelected,
      multiSelect.isSelectionMode,
      multiSelect.toggleSelectAll,
      onBack,
      onImportImages,
      selectableAssets.length,
      setDensityState,
      setViewMode,
      singleSeedNotice,
      sortOrder,
      space,
      statusBarHeight,
      toggleCardPresentation,
      viewMode,
    ],
  );

  const filterEmptyComponent = useMemo(() => {
    if (isLoading && images.length === 0) {
      return (
        <GallerySkeleton
          columns={viewMode === 'grid' ? densityState.grid : densityState.masonry}
          viewMode={viewMode}
          withTopInset={false}
        />
      );
    }
    if (!hasActiveFilters || isLoading || images.length > 0) {
      return null;
    }
    const guidance = resolveVisualEmptyGuidance({
      hasRecipeQuery,
      similarSeedImage,
      similarityMode,
      hueBucket: activeFilters.hueBucket,
      includeSecondaryPalette,
      toneFilter,
      onClearRecipe: () => setRecipeSwatches(null),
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
      />
    );
  }, [
    activeFilters.hueBucket,
    densityState.grid,
    densityState.masonry,
    handleClearAllFilters,
    hasActiveFilters,
    hasRecipeQuery,
    images.length,
    includeSecondaryPalette,
    isLoading,
    setIncludeSecondaryPalette,
    setRecipeSwatches,
    setSimilarityMode,
    setToneFilter,
    similarSeedImage,
    similarityMode,
    toneFilter,
    viewMode,
  ]);

  const lastViewedImageId = useLastViewedAssetId(space);

  const renderGalleryAsset = useCallback(
    (image: ImageListItem, index: number, fillCell: boolean, renderCtx?: RenderAssetContext) =>
      viewMode === 'detail' ? (
        <AssetDetailRow
          image={image}
          isLastViewed={lastViewedImageId === image.id}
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
          isLastViewed={lastViewedImageId === image.id}
          isTallOverflow={renderCtx?.isTallOverflow}
          onLongPress={handleTileLongPress}
          onPress={handleTilePress}
          selected={selectedIdSet.has(image.id)}
          isSelectionMode={multiSelect.isSelectionMode}
          space={space}
        />
      ),
    [handleTileLongPress, handleTilePress, lastViewedImageId, multiSelect.isSelectionMode, selectedIdSet, space, viewMode],
  );

  const isLibraryEmpty = !hasActiveFilters && !isLoading && images.length === 0;
  const isInitialLibraryLoading =
    (!ip && isMetadataLoading) || (!hasActiveFilters && isLoading && images.length === 0);
  const showFallbackStateHeader =
    isInitialLibraryLoading || Boolean(errorMessage) || isLibraryEmpty;

  return (
    <View style={styles.host} {...swipeFilterDrawerPanResponder.panHandlers}>
    <ScreenScaffold
      backgroundColor={colors.background.page}
      footer={footer}
      footerNaked={true}
      showHeader={false}
      scrollable={false}
      fullScreen={true}
      contentContainerStyle={{ paddingHorizontal: 0, paddingTop: 0, paddingBottom: 0, gap: 0, flex: 1 }}
    >
      {!showFallbackStateHeader ? <GalleryStatusBarShield /> : null}
      {showFallbackStateHeader ? (
        <View style={{ paddingTop: statusBarHeight, backgroundColor: colors.background.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border.subtle }}>
          <View style={{ height: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, marginRight: 10 }}>
              {hasVisualPresetEntry ? (
                <Pressable accessibilityLabel="返回" accessibilityRole="button" hitSlop={8} onPress={onBack} style={styles.presetBackBtn}>
                  <Ionicons color={colors.text.primary} name="chevron-back" size={20} />
                </Pressable>
              ) : null}
              <Text numberOfLines={1} style={{ fontSize: 16, fontWeight: '700', color: colors.text.primary, flexShrink: 1 }}>
                {ip ? (ip.name.length > 5 ? ip.name : `全部素材.${ip.name}`) : '全部素材'}
              </Text>
            </View>
            <Pressable accessibilityLabel="导入素材" accessibilityRole="button" hitSlop={8} onPress={onImportImages} style={{ height: 28, paddingHorizontal: 10, borderRadius: radius.pill, backgroundColor: colors.primary.default, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" color={colors.text.inverse}>
                <Path d="M12 4.5v15m7.5-7.5h-15" strokeLinecap="round" strokeLinejoin="round" />
              </Svg>
              <Text style={{ fontSize: 11, fontWeight: '500', color: colors.text.inverse, letterSpacing: 0.5 }}>导入</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        /* Compact Sticky Header (keeps AllImagesScreen back-button free per UX preference unless opened from visual filter preset) */
        <Animated.View
          style={[
            { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 10, paddingTop: statusBarHeight, height: statusBarHeight + 48, overflow: 'hidden', elevation: Platform.OS === 'android' ? 2 : 0 },
            compactHeaderStyle,
          ]}
          animatedProps={compactAnimatedProps}
        >
          {Platform.OS === 'ios' ? (
            <BlurView intensity={75} style={StyleSheet.absoluteFill} tint="light" />
          ) : null}
          <View style={{ position: 'absolute', top: 0, left: 0, right: 0, height: statusBarHeight, backgroundColor: Platform.OS === 'ios' ? colors.overlay.softSurface : colors.background.surface }} />
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, backgroundColor: Platform.OS === 'ios' ? colors.overlay.softSurface : colors.background.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border.subtle }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, overflow: 'hidden', flex: 1, marginRight: 10 }}>
              {hasVisualPresetEntry ? (
                <Pressable accessibilityLabel="返回" accessibilityRole="button" hitSlop={8} onPress={onBack} style={styles.presetBackBtn}>
                  <Ionicons color={colors.text.primary} name="chevron-back" size={18} />
                </Pressable>
              ) : null}
              <Text numberOfLines={1} style={{ fontSize: 14, fontWeight: '600', color: colors.text.primary, letterSpacing: -0.2, flexShrink: 1 }}>
                {ip ? (ip.name.length > 5 ? ip.name : `全部素材.${ip.name}`) : '全部素材'}
              </Text>
              <View style={{ backgroundColor: colors.background.soft, paddingHorizontal: 6, paddingVertical: 2, borderRadius: radius.pill, flexShrink: 0 }}>
                <Text style={{ fontSize: 10, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', fontWeight: '500', color: colors.text.secondary, lineHeight: 12 }}>
                  {media.totalCount ?? images.length}
                </Text>
              </View>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 }}>
              {multiSelect.isSelectionMode ? (
                <GallerySelectionModeActions
                  allSelected={multiSelect.allSelected}
                  compact={true}
                  onComplete={multiSelect.clearSelection}
                  onToggleSelectAll={multiSelect.toggleSelectAll}
                  selectAllDisabled={selectableAssets.length === 0}
                />
              ) : (
                <>
                  <SortMenuButton
                    onChange={handleChangeSortOrder}
                    orderBy={sortOrder}
                    compact={true}
                    space={space}
                  />
                  <Pressable
                    accessibilityLabel={hasActiveFilters ? '已筛选，打开筛选抽屉' : '打开筛选抽屉'}
                    accessibilityRole="button"
                    accessibilityState={{ expanded: isFilterDrawerOpen }}
                    hitSlop={8}
                    onPress={() => setIsFilterDrawerOpen(true)}
                    style={galleryHeaderStyles.filterButton}
                  >
                    <FilterIcon color={hasActiveFilters ? colors.text.primary : colors.text.secondary} />
                  </Pressable>
                  <Pressable accessibilityLabel="导入素材" accessibilityRole="button" hitSlop={8} onPress={onImportImages} style={{ height: 28, paddingHorizontal: 10, borderRadius: radius.pill, backgroundColor: colors.primary.default, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    <Svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" color={colors.text.inverse}>
                      <Path d="M12 4.5v15m7.5-7.5h-15" strokeLinecap="round" strokeLinejoin="round" />
                    </Svg>
                    <Text style={{ fontSize: 11, fontWeight: '500', color: colors.text.inverse, letterSpacing: 0.5 }}>导入</Text>
                  </Pressable>
                </>
              )}
            </View>
          </View>
        </Animated.View>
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
            <FilterOptionChip label="详细信息" selected={viewMode === 'detail'} onPress={() => setViewMode('detail')} />
          </View>
        </View>

        <View style={styles.drawerSections}>
          <Text style={styles.drawerSectionTitle}>色彩光谱</Text>
          <ChromaticRibbon
            compact
            coverage={coverage}
            includeSecondaryPalette={includeSecondaryPalette}
            onChange={toggleHueFilter}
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
            <FilterOptionChip label="无标签" selected={activeFilters.untagged} onPress={() => toggleBooleanFilter('untagged')} />
            <FilterOptionChip label="最近查看" selected={activeFilters.recentViewed} onPress={() => toggleBooleanFilter('recentViewed')} />
          </View>
          <View style={styles.filterOptionGrid}>
            <FilterOptionChip label="相似图片" selected={activeFilters.similarDuplicate} onPress={toggleSimilarFilter} />
          </View>
        </View>

        <View style={styles.drawerSections}>
          <Text style={styles.drawerSectionTitle}>画幅 · 单选</Text>
          <View style={styles.filterOptionGrid}>
            <FilterOptionChip label="横图" selected={activeFilters.aspectRatio === 'landscape'} onPress={() => toggleAspectFilter('landscape', '横图')} />
            <FilterOptionChip label="竖图" selected={activeFilters.aspectRatio === 'portrait'} onPress={() => toggleAspectFilter('portrait', '竖图')} />
            <FilterOptionChip label="方图" selected={activeFilters.aspectRatio === 'square'} onPress={() => toggleAspectFilter('square', '方图')} />
            <FilterOptionChip label="长图" selected={activeFilters.aspectRatio === 'panorama'} onPress={() => toggleAspectFilter('panorama', '长图')} />
          </View>
        </View>

        <View style={styles.drawerSections}>
          <Text style={styles.drawerSectionTitle}>格式 · 单选</Text>
          <View style={styles.filterOptionGrid}>
            <FilterOptionChip label="JPEG" selected={activeFilters.mimeType === 'image/jpeg'} onPress={() => toggleMimeFilter('image/jpeg', 'JPEG')} />
            <FilterOptionChip label="PNG" selected={activeFilters.mimeType === 'image/png'} onPress={() => toggleMimeFilter('image/png', 'PNG')} />
          </View>
          <Text style={styles.drawerSectionTitle}>大小 · 单选</Text>
          <View style={styles.filterOptionGrid}>
            <FilterOptionChip label="< 500 KB" selected={activeFilters.size?.label === '< 500 KB'} onPress={() => toggleSizeFilter({ label: '< 500 KB', maxFileSize: 500 * 1024 })} />
            <FilterOptionChip label="> 2 MB" selected={activeFilters.size?.label === '> 2 MB'} onPress={() => toggleSizeFilter({ label: '> 2 MB', minFileSize: 2 * 1024 * 1024 })} />
          </View>
        </View>

        <CrossIpFilterSections
          categories={drawerScope.categories}
          errorMessage={drawerScope.errorMessage}
          groups={drawerScope.visibleGroups}
          loading={drawerScope.isLoading}
          onChangeTagMatchMode={(tagMatchMode) =>
            setActiveFilters((current) => ({ ...current, tagMatchMode }))
          }
          onRetry={drawerScope.reload}
          onToggleGroup={toggleGroupFilter}
          onToggleGroupType={toggleGroupTypeFilter}
          onToggleTag={toggleTagFilter}
          selectedGroupIds={activeFilters.groupIds}
          selectedGroupTypes={activeFilters.groupTypes}
          selectedTagIds={activeFilters.tagIds}
          showCategorySection={true}
          showIpNameOnGroups={false}
          showIpSection={false}
          tagMatchMode={activeFilters.tagMatchMode}
          tags={drawerScope.visibleTags}
          visible={isFilterDrawerOpen}
        />
      </AssetFilterDrawer>

      <PageStateBlock
        loadingComponent={<GallerySkeleton columns={viewMode === 'grid' ? densityState.grid : densityState.masonry} viewMode={viewMode} withTopInset={false} />}
        emptyActionLabel={commonButtonCopy.importImages}
        emptyDescription="上传第一张图片后，就可以在这里按分组和标签进行管理"
        emptyIconName="images-outline"
        emptyTitle="您的个人素材库"
        onEmptyAction={onImportImages}
        onRetry={reload}
        errorMessage={errorMessage}
        isEmpty={isLibraryEmpty}
        loading={isInitialLibraryLoading}
        loadingDescription="本地索引加载完成后，这里会展示当前 IP 下的全部素材。"
        loadingTitle="正在读取素材库"
      >
      <VirtualizedAssetCollection
          cardPresentation={cardPresentation}
          collectionRef={collectionRef}
          contentContainerStyle={selectionListContentContainerStyle}
          datasetResetKey={filterResetKey}
          densityState={densityState}
          emptyComponent={filterEmptyComponent}
          headerComponent={headingNode}
          heroScopeKey={heroScopeKey}
          images={images}
          isLoadingMore={media.isLoadingMore}
          isSelectionMode={multiSelect.isSelectionMode}
          lastViewedImageId={lastViewedImageId}
          listRef={scrollViewRef}
          onChangeDensityState={setDensityState}
          onChangeSelectedIds={multiSelect.setSelectedImageIds}
          onEndReached={media.loadMore}
          scrollOffsetRef={scrollOffsetRef}
          scrollY={scrollY}
          scrubberBottomInset={(multiSelect.isSelectionMode ? 84 : 24) + insets.bottom}
          scrubberSortOrder={sortOrder}
          scrubberTopInset={statusBarHeight + 52}
          selectableMediaTypes={SELECTABLE_MEDIA_TYPES}
          selectedIds={multiSelect.selectedImageIds}
          space={space}
          renderAsset={renderGalleryAsset}
          viewMode={viewMode}
        />
      </PageStateBlock>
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
    <PersonalStealthCurtain space={space} />
    </View>
  );
}

function hasImageOnlyFilter(filters: AllImagesFilterState): boolean {
  return Boolean(
    filters.aspectRatio ||
    filters.mimeType?.startsWith('image/') ||
    filters.similarDuplicate
  );
}

const styles = StyleSheet.create({
  host: {
    flex: 1,
  },
  importPillButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primary.default,
    height: 36,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    gap: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 2,
  },
  presetBackBtn: {
    alignItems: 'center',
    height: 32,
    justifyContent: 'center',
    marginLeft: -4,
    width: 28,
  },
  importPillText: {
    color: colors.text.inverse,
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.5,
  },
  filterChip: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.background.soft,
    flexDirection: 'row',
    alignItems: 'center',
  },
  filterChipActive: {
    backgroundColor: colors.primary.default,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 1.5,
    elevation: 2,
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.text.secondary,
  },
  filterChipTextActive: {
    color: colors.text.inverse,
  },
  advancedFilterButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.background.soft,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border.subtle,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
    gap: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 1,
    elevation: 1,
  },
  advancedFilterText: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.text.secondary,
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
  toolbarWrapper: {
    borderTopColor: 'rgba(0,0,0,0.06)',
    borderTopWidth: StyleSheet.hairlineWidth,
    marginHorizontal: -layout.pagePaddingHorizontal,
    marginTop: 10,
    paddingTop: 6,
  },
  fillCell: {
    width: '100%',
  },
});




