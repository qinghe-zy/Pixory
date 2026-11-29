import { useCallback, useEffect, useId, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  FlatList,
  Platform,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSharedValue } from 'react-native-reanimated';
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
import { PageStateBlock } from '../components/PageStateBlock';
import { PersonalStealthCurtain } from '../components/PersonalStealthCurtain';
import { EmptyState } from '../components/EmptyState';
import { ScreenScaffold } from '../components/ScreenScaffold';
import type { HeroSourceRect } from '../components/SharedAssetHeroOverlay';
import { SortMenuButton } from '../components/SortMenuButton';
import { GallerySkeleton } from '../components/GallerySkeleton';
import { emitAssetPatched } from '../services/assetMutationEvents';
import {
  FilterIcon,
  GalleryCompactHeader,
  GalleryNormalHeader,
  GalleryStatusBarShield,
  galleryHeaderStyles,
  useCompactHeaderAnimation,
} from '../components/GalleryHeaders';
import { GallerySelectionModeActions, GallerySelectTriggerButton } from '../components/GallerySelectionActions';
import { GalleryToolbarRow } from '../components/GalleryToolbarRow';
import { ThumbnailTile } from '../components/ThumbnailTile';
import { SecureImage } from '../components/SecureImage';
import {
  VirtualizedAssetCollection,
  type RenderAssetContext,
  type VirtualizedAssetCollectionHandle,
} from '../components/VirtualizedAssetCollection';
import { listFavoriteAssistantMessagePage, type AiMessageFavoriteListItem } from '../ai/aiChatService';
import { getGroupTypeLabel } from '../constants/groups';
import { imageRepository, runWithDatabaseSpace, type ImageAspectRatioFilter, type ImageListItem, type PixorySpace, type TagMatchMode } from '../database';
import { colors, componentTokens, layout, metrics, radius, spacing, typography } from '../design/tokens';
import { useCrossIpFilterScope } from '../hooks/taxonomy/useCrossIpFilterScope';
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
import { useLastViewedAssetId } from '../services/globalViewState';
import type { ImageViewerContext } from '../navigation/imageViewerContext';
import { resolveHueBandById, type ImageColorHueBucket } from '../utils/colorSpectrum';

interface FavoritesScreenProps {
  space?: PixorySpace;
  refreshToken: number;
  onBack: () => void;
  onChanged?: () => void;
  onOpenImage: (imageId: number, context: ImageViewerContext, heroOriginRect?: HeroSourceRect | null, heroScopeKey?: string) => void;
  onOpenImageDetail: (imageId: number) => void;
  onOpenAiMessageFavorite: (favorite: AiMessageFavoriteListItem) => void;
  onStartBatchManagement: (ipId: number, imageId: number) => void;
  onSendToAi?: (images: ImageListItem[]) => void;
}

type FavoriteFileSizeFilter = { label: string; minFileSize?: number; maxFileSize?: number };

interface FavoriteFilterState {
  ipIds: number[];
  groupIds: number[];
  groupTypes: string[];
  tagIds: number[];
  tagMatchMode: TagMatchMode;
  aspectRatio: ImageAspectRatioFilter | null;
  aspectLabel: string | null;
  hueBucket: ImageColorHueBucket | null;
  size: FavoriteFileSizeFilter | null;
}

const SELECTABLE_MEDIA_TYPES = ['image', 'video'] as const;

const EMPTY_FAVORITE_FILTERS: FavoriteFilterState = {
  ipIds: [],
  groupIds: [],
  groupTypes: [],
  tagIds: [],
  tagMatchMode: 'all',
  aspectRatio: null,
  aspectLabel: null,
  hueBucket: null,
  size: null,
};

export function FavoritesScreen({
  space = 'normal',
  refreshToken,
  onBack,
  onChanged,
  onOpenAiMessageFavorite,
  onOpenImage,
  onOpenImageDetail,
  onSendToAi,
}: FavoritesScreenProps) {
  const { showToast } = useToast();
  const heroScopeKey = `favorites:${space}:${useId()}`;
  const [activeFilters, setActiveFilters] = useState<FavoriteFilterState>(EMPTY_FAVORITE_FILTERS);
  const [isFilterDrawerOpen, setIsFilterDrawerOpen] = useState(false);
  const [favoriteMode, setFavoriteMode] = useState<'images' | 'ai'>('images');
  const [peekImage, setPeekImage] = useState<ImageListItem | null>(null);
  const [peekOriginRect, setPeekOriginRect] = useState<HeroSourceRect | null>(null);
  const [aiMessages, setAiMessages] = useState<AiMessageFavoriteListItem[]>([]);
  const [aiFavoriteErrorMessage, setAiFavoriteErrorMessage] = useState<string | null>(null);
  const [aiFavoritesLoading, setAiFavoritesLoading] = useState(false);
  const [aiFavoritesLoadingMore, setAiFavoritesLoadingMore] = useState(false);
  const [aiFavoritesHasMore, setAiFavoritesHasMore] = useState(false);
  const [aiFavoritesCursor, setAiFavoritesCursor] = useState<{ createdAt: string; id: string } | null>(null);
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
    resetKey: space,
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
  const drawerScopeKey = `${space}:${refreshToken}`;
  const shouldLoadDrawerMeta =
    isFilterDrawerOpen ||
    activeFilters.ipIds.length > 0 ||
    activeFilters.groupIds.length > 0 ||
    activeFilters.groupTypes.length > 0 ||
    activeFilters.tagIds.length > 0 ||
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

  const drawerScope = useCrossIpFilterScope(space, {
    enabled: shouldLoadDrawerMeta,
    refreshToken,
    selectedGroupIds: activeFilters.groupIds,
    selectedIpIds: activeFilters.ipIds,
  });
  const favoriteMediaRequest = {
    aspectRatio: activeFilters.aspectRatio ?? undefined,
    favoritesOnly: true,
    groupIds: activeFilters.groupIds,
    groupTypes: activeFilters.groupTypes,
    hueBucket: activeFilters.hueBucket ?? undefined,
    includeSecondaryPalette: includeSecondaryPalette || undefined,
    ipIds: activeFilters.ipIds,
    maxFileSize: activeFilters.size?.maxFileSize,
    mediaType:
      activeFilters.aspectRatio ||
      activeFilters.size ||
      (similarSeedImage !== null && similarityMode !== 'palette')
        ? ('image' as const)
        : ('all' as const),
    minFileSize: activeFilters.size?.minFileSize,
    orderBy: sortOrder,
    preserveImageIdsOrder: preserveImageIdsOrder || undefined,
    tagIds: activeFilters.tagIds,
    tagMatchMode: activeFilters.tagMatchMode,
    toneFilter: toneFilter ?? undefined,
  };
  const { data: similarIds, isLoading: isSimilarityLoading, errorMessage: similarityErrorMessage, reload: reloadSimilarity } = useScreenLoad<number[] | null>(
    async () => {
      if (!similarSeedImage) {
        return null;
      }
      return runWithDatabaseSpace(space, (db) =>
        imageRepository.findVisuallySimilarIds(db, similarSeedImage, {
          ...favoriteMediaRequest,
          similarityMode,
          paletteToneVariant,
        })
      );
    },
    [
      'FavoritesScreen:similar',
      activeFilters,
      includeSecondaryPalette,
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
    formatError: (loadError) => `读取收藏图片失败：${loadError instanceof Error ? loadError.message : '未知错误'}`,
    request: { ...favoriteMediaRequest, imageIds: similarSeedImage ? similarIds ?? [] : undefined },
    requestKey: JSON.stringify(['FavoritesScreen:media', space, refreshToken, activeFilters, toneFilter, includeSecondaryPalette, preserveImageIdsOrder, sortOrder, similarityKey]),
    space,
  });
  const images = media.items;
  const combinedLoading = (isMediaEnabled && media.isLoading) || (similarSeedImage !== null && isSimilarityLoading);
  const combinedError = similarityErrorMessage ?? media.errorMessage;
  const reloadAll = () => {
    if (shouldLoadDrawerMeta) {
      drawerScope.reload();
    }
    reloadSimilarity();
    media.reload();
  };
  const selectableAssets = images;
  const ips = drawerScope.ips;
  const tags = drawerScope.tags;
  const multiSelect = useImageMultiSelect(
    useMemo(() => selectableAssets.map((image) => image.id), [selectableAssets]),
    { preserveSelection: combinedLoading },
  );
  const swipeFilterDrawerPanResponder = useEdgeFilterDrawerGesture({
    enabled: favoriteMode === 'images' && !multiSelect.isSelectionMode && !isFilterDrawerOpen,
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
  const insets = useSafeAreaInsets();
  const statusBarHeight = Platform.OS === 'android' ? Math.max(StatusBar.currentHeight ?? 0, insets.top) : insets.top;
  const scrollY = useSharedValue(0);
  const scrollOffsetRef = useRef(0);
  const aiFavoritesRequestIdRef = useRef(0);
  const { compactHeaderStyle, compactAnimatedProps, heroStyle, heroAnimatedProps } = useCompactHeaderAnimation(scrollY, {
    threshold: [85, 115],
    translateYRange: [5, 0],
  });

  const switchFavoriteMode = useCallback(
    (nextMode: 'images' | 'ai') => {
      scrollY.value = 0;
      scrollOffsetRef.current = 0;
      if (nextMode === 'ai' && multiSelect.isSelectionMode) {
        multiSelect.clearSelection();
      }
      setFavoriteMode(nextMode);
    },
    [multiSelect.clearSelection, multiSelect.isSelectionMode, scrollY],
  );

  const selectionListContentContainerStyle = useMemo(
    () => ({
      paddingBottom: multiSelect.isSelectionMode
        ? insets.bottom + metrics.bottomActionHeight + spacing[5]
        : insets.bottom + spacing[4],
    }),
    [multiSelect.isSelectionMode, insets.bottom]
  );

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const y = event.nativeEvent.contentOffset.y;
      scrollY.value = y;
      scrollOffsetRef.current = y;
    },
    [scrollY],
  );

  const activeFilterLabels = useMemo(() => {
    const labels: string[] = [];
    if (activeFilters.hueBucket) {
      const band = resolveHueBandById(activeFilters.hueBucket);
      if (band) labels.push(band.label);
    }
    if (activeFilters.ipIds.length > 0) labels.push(`IP ${activeFilters.ipIds.length}`);
    if (activeFilters.groupIds.length > 0) labels.push(`分组 ${activeFilters.groupIds.length}`);
    if (activeFilters.groupTypes.length > 0) labels.push(`分类 ${activeFilters.groupTypes.length}`);
    if (activeFilters.tagIds.length > 0) labels.push(`标签 ${activeFilters.tagIds.length}`);
    if (activeFilters.aspectLabel) labels.push(activeFilters.aspectLabel);
    if (activeFilters.size) labels.push(activeFilters.size.label);
    labels.push(...visualFilterLabels);
    return labels;
  }, [activeFilters, visualFilterLabels]);

  const activeFilterChips = useMemo<ActiveFilterChip[]>(() => {
    const chips: ActiveFilterChip[] = [...visualFilterChips];
    if (activeFilters.aspectLabel) chips.push({ key: 'aspect', label: activeFilters.aspectLabel });
    if (activeFilters.size) chips.push({ key: 'size', label: activeFilters.size.label });
    if (activeFilters.hueBucket) {
      const band = resolveHueBandById(activeFilters.hueBucket);
      if (band) chips.push({ key: 'hue', label: band.label, swatchHex: band.swatchHex });
    }
    const ipNameById = new Map(ips.map((item) => [item.id, item.name]));
    const tagNameById = new Map(tags.map((item) => [item.id, item.name]));
    for (const ipItemId of activeFilters.ipIds) {
      const name = ipNameById.get(ipItemId);
      if (name) chips.push({ key: `ip:${ipItemId}`, label: name });
    }
    for (const gid of activeFilters.groupIds) {
      const name = drawerScope.groupLabelMap.get(gid);
      if (name) chips.push({ key: `group:${gid}`, label: name });
    }
    for (const gType of activeFilters.groupTypes) {
      chips.push({ key: `groupType:${gType}`, label: getGroupTypeLabel(gType) });
    }
    for (const tid of activeFilters.tagIds) {
      const name = tagNameById.get(tid);
      if (name) chips.push({ key: `tag:${tid}`, label: `#${name}` });
    }
    return chips;
  }, [activeFilters, drawerScope.groupLabelMap, ips, tags, visualFilterChips]);
  const filterLabel = activeFilterLabels.length > 0 ? activeFilterLabels.join(' · ') : '全部收藏';
  const hasActiveFilters = activeFilterLabels.length > 0;
  const clearMultiSelection = multiSelect.clearSelection;

  useEffect(() => {
    setActiveFilters(EMPTY_FAVORITE_FILTERS);
    setIsFilterDrawerOpen(false);
    setPeekImage(null);
    setPeekOriginRect(null);
    clearMultiSelection();
  }, [clearMultiSelection, space]);

  useEffect(() => {
    if (!shouldLoadDrawerMeta || drawerScope.isLoading || drawerScope.errorMessage) {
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
      const staleTag = current.tagIds.some((id) => !validTagIds.has(id));
      if (!staleIp && !staleGroup && !staleType && !staleTag) {
        return current;
      }
      return {
        ...current,
        ipIds: staleIp ? current.ipIds.filter((id) => validIpIds.has(id)) : current.ipIds,
        groupIds: staleGroup ? current.groupIds.filter((id) => validGroupIds.has(id)) : current.groupIds,
        groupTypes: staleType ? current.groupTypes.filter((type) => validGroupTypes.has(type)) : current.groupTypes,
        tagIds: staleTag ? current.tagIds.filter((id) => validTagIds.has(id)) : current.tagIds,
      };
    });
  }, [
    drawerScope.categories,
    drawerScope.errorMessage,
    drawerScope.ips,
    drawerScope.isLoading,
    drawerScope.tags,
    drawerScope.visibleGroups,
    shouldLoadDrawerMeta,
  ]);
  const filterResetKey = useMemo(
    () => JSON.stringify([space, activeFilters, toneFilter, includeSecondaryPalette, similarityMode, paletteToneVariant, preserveImageIdsOrder, sortOrder, similarSeedImage?.id ?? null]),
    [activeFilters, includeSecondaryPalette, paletteToneVariant, preserveImageIdsOrder, similarSeedImage?.id, similarityMode, sortOrder, space, toneFilter],
  );

  useEffect(() => {
    scrollY.value = 0;
    scrollOffsetRef.current = 0;
  }, [filterResetKey, scrollY]);

  useEffect(() => {
    if (favoriteMode === 'images' && !hasActiveFilters && !combinedLoading && images.length === 0) {
      scrollY.value = 0;
      scrollOffsetRef.current = 0;
    }
  }, [combinedLoading, favoriteMode, hasActiveFilters, images.length, scrollY]);

  const reloadAiFavorites = useCallback(async () => {
    const requestId = aiFavoritesRequestIdRef.current + 1;
    aiFavoritesRequestIdRef.current = requestId;
    setAiFavoritesLoading(true);
    setAiFavoriteErrorMessage(null);
    try {
      const page = await listFavoriteAssistantMessagePage({ space });
      if (aiFavoritesRequestIdRef.current !== requestId) {
        return;
      }
      setAiMessages(page.items);
      setAiFavoritesCursor(page.cursor);
      setAiFavoritesHasMore(page.hasMore);
    } catch (error) {
      if (aiFavoritesRequestIdRef.current !== requestId) {
        return;
      }
      const message = error instanceof Error ? error.message : '未知错误';
      setAiFavoriteErrorMessage(`读取 AI 消息收藏失败：${message}`);
    } finally {
      if (aiFavoritesRequestIdRef.current === requestId) {
        setAiFavoritesLoading(false);
      }
    }
  }, [space]);

  useEffect(() => {
    if (favoriteMode !== 'ai') return;
    void reloadAiFavorites();
  }, [favoriteMode, refreshToken, reloadAiFavorites]);

  const loadMoreAiFavorites = useCallback(() => {
    if (!aiFavoritesHasMore || aiFavoritesLoading || aiFavoritesLoadingMore || !aiFavoritesCursor) return;
    const requestId = aiFavoritesRequestIdRef.current;
    setAiFavoritesLoadingMore(true);
    void listFavoriteAssistantMessagePage({ space, cursor: aiFavoritesCursor })
      .then((page) => {
        if (aiFavoritesRequestIdRef.current !== requestId) {
          return;
        }
        setAiMessages((current) => {
          const existing = new Set(current.map((item) => item.id));
          return [...current, ...page.items.filter((item) => !existing.has(item.id))];
        });
        setAiFavoritesCursor(page.cursor);
        setAiFavoritesHasMore(page.hasMore);
      })
      .catch((loadError) => {
        if (aiFavoritesRequestIdRef.current === requestId) {
          setAiFavoriteErrorMessage(loadError instanceof Error ? loadError.message : '加载更多收藏失败');
        }
      })
      .finally(() => {
        if (aiFavoritesRequestIdRef.current === requestId) {
          setAiFavoritesLoadingMore(false);
        }
      });
  }, [aiFavoritesCursor, aiFavoritesHasMore, aiFavoritesLoading, aiFavoritesLoadingMore, space]);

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
          request: { ...favoriteMediaRequest, imageIds: similarSeedImage ? similarIds ?? [] : undefined },
          label: filterLabel,
          space,
          orderBy: sortOrder,
        }
      : { type: 'favorites', space, orderBy: sortOrder };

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
      if (key.startsWith('tag:')) {
        const id = Number(key.slice(4));
        setActiveFilters((current) => ({ ...current, tagIds: current.tagIds.filter((v) => v !== id) }));
        return;
      }
      if (key === 'ungrouped' || key === 'untagged' || key === 'similarDuplicate') {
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

  function toggleTagFilter(tagId: number) {
    setActiveFilters((current) => ({
      ...current,
      tagIds: current.tagIds.includes(tagId) ? current.tagIds.filter((item) => item !== tagId) : [...current.tagIds, tagId],
    }));
  }

  function toggleAspectFilter(aspectRatio: ImageAspectRatioFilter, label: string) {
    setActiveFilters((current) => ({
      ...current,
      aspectRatio: current.aspectRatio === aspectRatio ? null : aspectRatio,
      aspectLabel: current.aspectRatio === aspectRatio ? null : label,
    }));
  }

  function toggleSizeFilter(size: FavoriteFileSizeFilter) {
    setActiveFilters((current) => ({ ...current, size: current.size?.label === size.label ? null : size }));
  }



  const footer = favoriteMode === 'images' && multiSelect.isSelectionMode ? (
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
  const lastViewedImageId = useLastViewedAssetId(space);
  useEffect(() => {
    if (favoriteMode === 'ai' && !aiFavoritesLoading && aiMessages.length === 0) {
      scrollY.value = 0;
      scrollOffsetRef.current = 0;
    }
  }, [aiFavoritesLoading, aiMessages.length, favoriteMode, scrollY]);

  const handleClearAllFilters = useCallback(() => {
    setActiveFilters(EMPTY_FAVORITE_FILTERS);
    resetAllVisualFilters();
  }, [resetAllVisualFilters]);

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
          hideFavoriteBadge={true}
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
          hideFavoriteBadge={true}
        />
      ),
    [handleTileLongPress, handleTilePress, lastViewedImageId, multiSelect.isSelectionMode, selectedIdSet, space, viewMode],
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

  const imageEmptyComponent = useMemo(() => {
    if (combinedLoading && images.length === 0) {
      return (
        <GallerySkeleton
          columns={viewMode === 'grid' ? densityState.grid : densityState.masonry}
          justifiedTargetHeight={densityState.justified}
          viewMode={viewMode}
          withTopInset={false}
        />
      );
    }
    if (images.length > 0) {
      return null;
    }
    if (hasActiveFilters) {
      const guidance = resolveVisualEmptyGuidance({
        similarSeedImage,
        similarityMode,
        hueBucket: activeFilters.hueBucket,
        includeSecondaryPalette,
        toneFilter,
        onSwitchBalancedMode: () => setSimilarityMode('balanced'),
        onClearToneFilter: () => setToneFilter(null),
        onEnableSecondaryPalette: () => setIncludeSecondaryPalette(true),
        fallbackTitle: '没有匹配的收藏内容',
        fallbackDescription: '尝试调整或清除筛选条件查看更多内容。',
        fallbackActionLabel: '清除筛选',
        onFallbackAction: handleClearAllFilters,
      });
      return (
        <View style={styles.emptyWrap}>
          <EmptyState
            actionLabel={guidance.actionLabel}
            description={guidance.description}
            iconName="filter-outline"
            onAction={guidance.onAction}
            title={guidance.title}
            variant="inline"
          />
        </View>
      );
    }
    return (
      <View style={styles.emptyWrap}>
        <EmptyState
          description="给图片加星标后，这里会展示当前所有收藏图片。"
          iconName="star-outline"
          title="还没有收藏图片"
          variant="inline"
        />
      </View>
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

  const imageHeaderComponent = useMemo(
    () => (
      <GalleryNormalHeader
        title=""
        count={undefined}
        animatedStyle={heroStyle}
        animatedProps={heroAnimatedProps}
        middleContent={undefined}
        topLeftActions={
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Pressable accessibilityLabel="返回" accessibilityRole="button" hitSlop={8} onPress={onBack} style={({ pressed }) => [{ width: 28, height: 32, alignItems: 'center', justifyContent: 'center', marginLeft: -6 }, pressed && { opacity: 0.6 }]}>
              <Ionicons color={colors.text.primary} name="chevron-back" size={22} />
            </Pressable>
            <FavoriteModeSwitch mode={favoriteMode} onSelect={switchFavoriteMode} />
          </View>
        }
        topRightActions={
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {multiSelect.isSelectionMode ? (
              <GallerySelectionModeActions
                allSelected={multiSelect.allSelected}
                onComplete={multiSelect.clearSelection}
                onToggleSelectAll={multiSelect.toggleSelectAll}
                selectAllDisabled={selectableAssets.length === 0}
              />
            ) : (
              <>
                <GallerySelectTriggerButton
                  disabled={selectableAssets.length === 0}
                  onPress={() => multiSelect.enterSelection()}
                />
                <Pressable
                  accessibilityLabel={hasActiveFilters ? '已筛选，打开筛选抽屉' : '打开筛选抽屉'}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: isFilterDrawerOpen }}
                  hitSlop={8}
                  style={galleryHeaderStyles.advancedFilterButton}
                  onPress={() => setIsFilterDrawerOpen(true)}
                >
                  <FilterIcon color={hasActiveFilters ? colors.text.primary : colors.text.secondary} />
                  <Text style={[galleryHeaderStyles.advancedFilterText, hasActiveFilters && { color: colors.text.primary, fontWeight: '600' }]}>
                    {hasActiveFilters ? '已筛选' : '筛选'}
                  </Text>
                </Pressable>
              </>
            )}
          </View>
        }
        bottomContent={
          <View style={{ flex: 1, marginHorizontal: -layout.pagePaddingHorizontal }}>
            <GalleryToolbarRow
              cardPresentation={cardPresentation}
              densityState={densityState}
              isSelectionMode={multiSelect.isSelectionMode}
              onChangeDensityState={setDensityState}
              onChangeSortOrder={handleChangeSortOrder}
              onChangeViewMode={setViewMode}
              onToggleCardPresentation={toggleCardPresentation}
              showLayoutToggle={favoriteMode === 'images'}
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
        }
      />
    ),
    [
      activeFilterChips,
      cardPresentation,
      densityState,
      favoriteMode,
      handleChangeSortOrder,
      handleClearAllFilters,
      handleRemoveFilterChip,
      hasActiveFilters,
      heroAnimatedProps,
      heroStyle,
      images.length,
      isFilterDrawerOpen,
      media.totalCount,
      multiSelect.allSelected,
      multiSelect.clearSelection,
      multiSelect.enterSelection,
      multiSelect.isSelectionMode,
      multiSelect.toggleSelectAll,
      onBack,
      selectableAssets.length,
      setDensityState,
      setViewMode,
      singleSeedNotice,
      sortOrder,
      space,
      switchFavoriteMode,
      toggleCardPresentation,
      viewMode,
    ],
  );

  const isInitialImagesLoading = !hasActiveFilters && combinedLoading && images.length === 0;
  const imageFavoritesContent = (
    <PageStateBlock
        loadingComponent={<GallerySkeleton columns={viewMode === 'grid' ? densityState.grid : densityState.masonry} justifiedTargetHeight={densityState.justified} viewMode={viewMode} />}
        emptyActionLabel={undefined}
        emptyDescription="给图片加星标后，这里会展示当前所有收藏图片。"
        emptyIconName="star-outline"
        emptyTitle="还没有收藏图片"
        errorMessage={combinedError}
        isEmpty={false}
        loading={isInitialImagesLoading}
        loadingDescription="本地收藏索引读取完成后，这里会展示收藏图片。"
        loadingTitle="正在读取收藏图片"
        onRetry={reloadAll}
      >

        <VirtualizedAssetCollection
          contentContainerStyle={selectionListContentContainerStyle}
          emptyComponent={imageEmptyComponent}
          scrollOffsetRef={scrollOffsetRef}
          headerComponent={imageHeaderComponent}
          heroScopeKey={heroScopeKey}
          cardPresentation={cardPresentation}
          collectionRef={collectionRef}
          datasetResetKey={filterResetKey}
          densityState={densityState}
          images={images}
          isLoadingMore={media.isLoadingMore}
          isSelectionMode={multiSelect.isSelectionMode}
          lastViewedImageId={lastViewedImageId}
          listRef={scrollViewRef}
          onChangeDensityState={setDensityState}
          onChangeSelectedIds={multiSelect.setSelectedImageIds}
          onEndReached={media.loadMore}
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
  );
  const aiFavoritesContent = (
    <PageStateBlock
        loadingComponent={<GallerySkeleton viewMode="detail" />}
      emptyDescription="在 AI 回复下点亮星标后，这里会展示收藏消息。"
      emptyIconName="star-outline"
      emptyTitle="还没有收藏 AI 消息"
      errorMessage={aiFavoriteErrorMessage}
      isEmpty={false}
      loading={aiFavoritesLoading}
      loadingDescription="正在读取本地 AI 消息收藏。"
      loadingTitle="正在读取收藏"
      onRetry={reloadAiFavorites}
    >
      <FlatList
        contentContainerStyle={[styles.aiFavoriteList, { paddingBottom: 64 + insets.bottom }]}
        data={aiMessages}
        keyExtractor={(favorite) => favorite.id}
        onEndReached={loadMoreAiFavorites}
        onEndReachedThreshold={0.5}
        onScroll={handleScroll}
        scrollEventThrottle={16}
        ListHeaderComponent={
          <GalleryNormalHeader
            title=""
            count={undefined}
            animatedStyle={heroStyle}
            animatedProps={heroAnimatedProps}
            topLeftActions={
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Pressable accessibilityLabel="返回" accessibilityRole="button" hitSlop={8} onPress={onBack} style={({ pressed }) => [{ width: 28, height: 32, alignItems: 'center', justifyContent: 'center', marginLeft: -6 }, pressed && { opacity: 0.6 }]}>
                  <Ionicons color="#111827" name="chevron-back" size={22} />
                </Pressable>
                <FavoriteModeSwitch mode={favoriteMode} onSelect={switchFavoriteMode} />
              </View>
            }
            topRightActions={
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              </View>
            }
          />
        }
        ListEmptyComponent={
          !aiFavoritesLoading && aiMessages.length === 0 ? (
            <View style={{ marginTop: 100 }}>
              <EmptyState title="还没有收藏 AI 消息" description="在 AI 回复下点亮星标后，这里会展示收藏消息。" iconName="star-outline" variant="inline" />
            </View>
          ) : null
        }
        ListFooterComponent={aiFavoritesLoadingMore ? <Text style={styles.aiFavoriteMeta}>正在加载更多…</Text> : null}
        renderItem={({ item: favorite }) => (
          <Pressable
            accessibilityLabel={`打开收藏消息，来自${favorite.threadTitle}`}
            accessibilityRole="button"
            key={favorite.id}
            onPress={() => onOpenAiMessageFavorite(favorite)}
            style={({ pressed }) => [styles.aiFavoriteRow, pressed && styles.pressed]}
          >
            <View style={styles.aiFavoriteHeader}>
              {favorite.roleAvatarUri ? (
                <SecureImage
                  contentFit="cover"
                  space={space}
                  style={styles.aiFavoriteAvatar}
                  uri={favorite.roleAvatarUri}
                />
              ) : (
                <Ionicons name="chatbubble-ellipses-outline" size={14} color={colors.text.secondary} />
              )}
              <Text numberOfLines={1} style={styles.aiFavoriteThread}>
                {favorite.roleName ? `${favorite.roleName} - ` : ''}{favorite.threadTitle || 'AI 对话'}
              </Text>
              <View style={styles.aiFavoriteRoleBadge}>
                <Text style={styles.aiFavoriteRole}>AI</Text>
              </View>
            </View>
            <Text numberOfLines={3} style={styles.aiFavoriteSnippet}>{favorite.snippet || favorite.content}</Text>
            <Text numberOfLines={1} style={styles.aiFavoriteMeta}>
              {favorite.messageVersionIndex && favorite.versionTotal > 1 ? `版本 ${favorite.messageVersionIndex}/${favorite.versionTotal} · ` : ''}
              {new Date(favorite.createdAt).toLocaleDateString()}
            </Text>
          </Pressable>
        )}
        windowSize={7}
      />
    </PageStateBlock>
  );
  const showFallbackStateHeader = favoriteMode === 'images'
    ? (isInitialImagesLoading || Boolean(combinedError))
    : (aiFavoritesLoading || Boolean(aiFavoriteErrorMessage));

  return (
    <View style={styles.host} {...swipeFilterDrawerPanResponder.panHandlers}>
    <ScreenScaffold
      backgroundColor={colors.background.surface}
      footer={footer}
      footerNaked={true}
      showHeader={false}
      fullScreen={true}
      contentContainerStyle={{ paddingHorizontal: 0, paddingTop: 0, paddingBottom: 0, gap: 0, flex: 1 }}
    >
      {!showFallbackStateHeader ? <GalleryStatusBarShield /> : null}
      {showFallbackStateHeader ? (
        <GalleryCompactHeader
          title=""
          count={undefined}
          space={space}
          onBack={onBack}
          staticMode={true}
          leftActions={<FavoriteModeSwitch mode={favoriteMode} onSelect={switchFavoriteMode} />}
        />
      ) : (
        <GalleryCompactHeader
          title=""
          count={undefined}
          space={space}
          onBack={onBack}
          animatedStyle={compactHeaderStyle}
          animatedProps={compactAnimatedProps}
          leftActions={<FavoriteModeSwitch mode={favoriteMode} onSelect={switchFavoriteMode} />}
          rightActions={
            favoriteMode === 'images' ? (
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
                    accessibilityLabel={hasActiveFilters ? '已筛选，打开筛选抽屉' : '打开筛选抽屉'}
                    accessibilityRole="button"
                    accessibilityState={{ expanded: isFilterDrawerOpen }}
                    hitSlop={8}
                    style={galleryHeaderStyles.filterButton}
                    onPress={() => setIsFilterDrawerOpen(true)}
                  >
                    <FilterIcon color={hasActiveFilters ? colors.text.primary : colors.text.secondary} />
                  </Pressable>
                </>
              )
            ) : null
          }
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
          <Text style={styles.drawerSectionTitle}>视图</Text>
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
          onToggleTag={toggleTagFilter}
          selectedGroupIds={activeFilters.groupIds}
          selectedGroupTypes={activeFilters.groupTypes}
          selectedIpIds={activeFilters.ipIds}
          selectedTagIds={activeFilters.tagIds}
          showCategorySection={true}
          showIpNameOnGroups={drawerScope.ips.length > 1}
          tagMatchMode={activeFilters.tagMatchMode}
          tags={drawerScope.visibleTags}
          visible={isFilterDrawerOpen}
        />
      </AssetFilterDrawer>

      {favoriteMode === 'ai' ? aiFavoritesContent : imageFavoritesContent}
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
    </ScreenScaffold>
    <PersonalStealthCurtain space={space} />
    </View>
  );
}

function FavoriteModeSwitch({
  mode,
  onSelect,
}: {
  mode: 'images' | 'ai';
  onSelect: (nextMode: 'images' | 'ai') => void;
}) {
  return (
    <View style={styles.favoriteModeTabs}>
      <Pressable
        accessibilityLabel="查看收藏图片"
        accessibilityRole="tab"
        accessibilityState={{ selected: mode === 'images' }}
        onPress={() => onSelect('images')}
        style={({ pressed }) => [styles.favoriteModeTab, mode === 'images' && styles.favoriteModeTabActive, pressed && styles.pressed]}
      >
        <Text style={[styles.favoriteModeText, mode === 'images' && styles.favoriteModeTextActive]}>图片</Text>
      </Pressable>
      <Pressable
        accessibilityLabel="查看收藏 AI 消息"
        accessibilityRole="tab"
        accessibilityState={{ selected: mode === 'ai' }}
        onPress={() => onSelect('ai')}
        style={({ pressed }) => [styles.favoriteModeTab, mode === 'ai' && styles.favoriteModeTabActive, pressed && styles.pressed]}
      >
        <Text style={[styles.favoriteModeText, mode === 'ai' && styles.favoriteModeTextActive]}>AI</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  host: {
    flex: 1,
  },
  fillCell: {
    width: '100%',
  },
  emptyWrap: {
    paddingTop: spacing[8],
  },
  aiFavoriteAvatar: {
    backgroundColor: '#F3F4F6',
    borderRadius: 8,
    height: 16,
    width: 16,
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
  favoriteModeTabs: {
    backgroundColor: colors.background.input,
    borderColor: colors.border.subtle,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[1],
    minHeight: 34,
    padding: 3,
  },
  favoriteModeTab: {
    alignItems: 'center',
    borderRadius: radius.pill,
    justifyContent: 'center',
    minHeight: 28,
    paddingHorizontal: spacing[3],
  },
  favoriteModeTabActive: {
    backgroundColor: '#111827',
  },
  favoriteModeText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    fontSize: 13,
    fontWeight: '700',
  },
  favoriteModeTextActive: {
    color: '#FFFFFF',
  },
  aiFavoriteList: {
    gap: 16,
    paddingHorizontal: 16,
    paddingBottom: 64,
  },
  aiFavoriteRow: {
    backgroundColor: '#FFFFFF',
    borderColor: 'rgba(0,0,0,0.05)',
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 12,
    elevation: 2,
  },
  aiFavoriteHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
    marginBottom: 8,
  },
  aiFavoriteThread: {
    fontSize: 13,
    color: '#6B7280',
    flex: 1,
    fontWeight: '500',
  },
  aiFavoriteRoleBadge: {
    backgroundColor: '#F3F4F6',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  aiFavoriteRole: {
    fontSize: 10,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    color: '#4B5563',
    fontWeight: '600',
  },
  aiFavoriteSnippet: {
    fontSize: 15,
    color: '#1F2937',
    lineHeight: 22,
    fontWeight: '400',
    marginBottom: 6,
  },
  aiFavoriteMeta: {
    fontSize: 11,
    color: colors.text.secondary,
  },
  drawerSections: {
    gap: spacing[2],
  },
  drawerSectionTitle: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    fontWeight: '700',
  },
  filterOptionGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[2],
  },
  filterDrawerList: {
    maxHeight: 250,
  },
  pressed: {
    opacity: 0.78,
  },
});










