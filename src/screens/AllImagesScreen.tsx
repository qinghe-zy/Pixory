import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ActiveFilterStrip, type ActiveFilterChip } from '../components/ActiveFilterStrip';
import { useToast } from '../components/AppToast';
import { AssetDetailRow } from '../components/AssetDetailRow';
import { AssetFilterDrawer, FilterOptionChip } from '../components/AssetFilterDrawer';
import { CrossIpFilterSections } from '../components/taxonomy';
import { AssetPeekModal } from '../components/AssetPeekModal';
import { AssetStackFlipbookModal } from '../components/gallery/AssetStackFlipbookModal';
import { ContactSheetLoupeModal } from '../components/gallery/ContactSheetLoupeModal';
import { BatchImageOrganizePanel } from '../components/BatchImageOrganizePanel';
import { ChromaticRibbon } from '../components/ChromaticRibbon';
import { SimilarModeFilterSection } from '../components/SimilarModeFilterSection';
import { EmptyState } from '../components/EmptyState';
import { FilterIcon } from '../components/GalleryHeaders';
import { GallerySelectionModeActions } from '../components/GallerySelectionActions';
import { GallerySkeleton } from '../components/GallerySkeleton';
import { GalleryToolbarRow } from '../components/GalleryToolbarRow';
import {
  GlassPillOverlay,
  glassPillStyles,
  glassSurfaceColors,
  glassTypographyShadow,
} from '../components/GlassPillSurface';
import {
  ImmersiveBottomGlassEdge,
  ImmersiveGlassIconButton,
  ImmersiveImportPillButton,
  ImmersiveIpHeroHeader,
  ImmersiveIpStickyHeader,
  ImmersivePageBackdrop,
} from '../components/ImmersiveIpGalleryChrome';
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
import { assetStackRepository, imageRepository, ipRepository, runWithDatabaseSpace, type ImageAspectRatioFilter, type ImageListItem, type IpCoverContext, type PixorySpace, type TagMatchMode } from '../database';
import { colors, componentTokens, metrics, radius, rhythm, spacing, typography } from '../design/tokens';
import { useCrossIpFilterScope } from '../hooks/taxonomy/useCrossIpFilterScope';
import { useScreenLoad } from '../hooks/useScreenLoad';
import { useCompactHeaderAnimation } from '../hooks/useCompactHeaderAnimation';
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
import { emitAssetPatched, getAssetMutationVersion } from '../services/assetMutationEvents';
import { scheduleIdleColorBackfill } from '../services/colorExtractionService';
import type { PaletteSwatch } from '../services/imagePaletteService';
import type { ImageViewerContext } from '../navigation/imageViewerContext';
import { openViewerFromGallery, type OpenImageViewerFn } from '../navigation/openViewerFromGallery';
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
  initialFavoriteOnly?: boolean;
  initialHueBucket?: ImageColorHueBucket | null;
  initialIncludeSecondaryPalette?: boolean;
  initialSimilarSeedImage?: ImageListItem | null;
  initialSimilarityMode?: VisualSimilarityMode;
  initialPaletteToneVariant?: PaletteToneVariant;
  initialRecipeSwatches?: PaletteSwatch[] | null;
  initialSelectionMode?: boolean;
  initialSelectedImageIds?: number[];
  onBack: () => void;
  onChanged?: () => void;
  onImportImages: () => void;
  onOpenImage: OpenImageViewerFn;
  onOpenImageDetail: (imageId: number) => void;
  onSendToAi?: (images: ImageListItem[]) => void;
}

export function AllImagesScreen({
  ipId,
  space = 'normal',
  refreshToken,
  initialFavoriteOnly = false,
  initialHueBucket = null,
  initialIncludeSecondaryPalette = false,
  initialSimilarSeedImage = null,
  initialSimilarityMode = 'balanced',
  initialPaletteToneVariant = 'similar',
  initialRecipeSwatches = null,
  initialSelectionMode = false,
  initialSelectedImageIds,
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
        Boolean(initialFavoriteOnly),
        initialHueBucket ?? null,
        initialIncludeSecondaryPalette,
        initialSimilarSeedImage?.id ?? null,
        initialSimilarityMode,
        initialPaletteToneVariant,
        initialRecipeSwatches?.map((s) => s.hex).join(',') ?? '',
      ]),
    [
      ipId,
      initialFavoriteOnly,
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
  const [activeFilters, setActiveFilters] = useState<AllImagesFilterState>(() => ({
    ...EMPTY_FILTERS,
    ...(initialFavoriteOnly ? { favorite: true } : {}),
    ...(initialHueBucket ? { hueBucket: initialHueBucket } : {}),
  }));
  const [isFilterDrawerOpen, setIsFilterDrawerOpen] = useState(false);
  const [peekImage, setPeekImage] = useState<ImageListItem | null>(null);
  const [peekOriginRect, setPeekOriginRect] = useState<HeroSourceRect | null>(null);
  const [activeFlipbookStackId, setActiveFlipbookStackId] = useState<number | null>(null);
  const [isContactSheetVisible, setIsContactSheetVisible] = useState(false);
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
    setActiveFilters({
      ...EMPTY_FILTERS,
      ...(initialFavoriteOnly ? { favorite: true } : {}),
      ...(initialHueBucket ? { hueBucket: initialHueBucket } : {}),
    });
  }, [initialFavoriteOnly, initialHueBucket, initialVisualResetKey]);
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
    ipCover: IpCoverContext | null;
  }>(
    async () => {
      return runWithDatabaseSpace(space, async (db) => {
        const ipCover = await ipRepository.findCoverContextById(db, ipId);
        return { ipCover };
      });
    },
    ['AllImagesScreen:meta', ipId, refreshToken, space],
    {
      keepPreviousData: true,
      scopeKey: `${space}:${ipId}`,
      cacheVersion: getAssetMutationVersion(space),
      formatError: (error) => {
        const message = error instanceof Error ? error.message : '未知错误';
        return `读取图片库失败：${message}`;
      },
      initialData: { ipCover: null },
      deferUntilInteractions: true,
    }
  );
  const ipCover = data?.ipCover ?? null;
  const { coverUri: ipCoverUri, coverBlurRadius: ipCoverBlurRadius, theme: backdropTheme } =
    useIpImmersiveBackdrop(ipCover, space);

  const drawerScope = useCrossIpFilterScope(space, {
    enabled: true,
    fixedIpId: ipId,
    refreshToken,
    selectedGroupIds: activeFilters.groupIds,
  });

  const hasBaseFilters = Boolean(
    activeFilters.favorite ||
      activeFilters.ungrouped ||
      activeFilters.untagged ||
      activeFilters.recentViewed ||
      activeFilters.similarDuplicate ||
      activeFilters.mimeType ||
      activeFilters.aspectRatio ||
      activeFilters.hueBucket ||
      activeFilters.size ||
      activeFilters.groupIds.length > 0 ||
      activeFilters.groupTypes.length > 0 ||
      activeFilters.tagIds.length > 0 ||
      toneFilter ||
      similarSeedImage !== null ||
      hasRecipeQuery,
  );
  // Scheme A: collapse version stacks ONLY in unfiltered AllImagesScreen so no non-cover member ever vanishes.
  const shouldCollapseStacks = !hasBaseFilters && !hasVisualPresetEntry;

  const mediaRequest = {
    aspectRatio: activeFilters.aspectRatio ?? undefined,
    collapseStacks: shouldCollapseStacks || undefined,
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
    requestKey: JSON.stringify(['AllImagesScreen:media', space, ipId, refreshToken, activeFilters, toneFilter, includeSecondaryPalette, preserveImageIdsOrder, sortOrder, similarityKey, shouldCollapseStacks]),
    space,
  });

  const ip = ipCover?.ip ?? null;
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
  const [extraInitialAssets, setExtraInitialAssets] = useState<ImageListItem[]>([]);
  const [isResolvingInitialSelection, setIsResolvingInitialSelection] = useState(() =>
    Boolean(initialSelectionMode && initialSelectedImageIds && initialSelectedImageIds.length > 0),
  );

  const multiSelect = useImageMultiSelect(
    useMemo(
      () => [
        ...new Set([
          ...selectableAssets.map((image) => image.id),
          ...extraInitialAssets.map((image) => image.id),
        ]),
      ],
      [extraInitialAssets, selectableAssets],
    ),
    {
      preserveSelection: isLoading || isResolvingInitialSelection,
      initialSelectionMode,
      initialSelectedImageIds,
    },
  );

  useEffect(() => {
    if (!initialSelectionMode || !initialSelectedImageIds || initialSelectedImageIds.length === 0) {
      setExtraInitialAssets([]);
      setIsResolvingInitialSelection(false);
      return undefined;
    }
    let cancelled = false;
    setIsResolvingInitialSelection(true);
    void runWithDatabaseSpace(space, async (db) => {
      const targetIds = [...new Set(initialSelectedImageIds)];
      let resolvedIds = targetIds;
      if (shouldCollapseStacks) {
        const placeholders = targetIds.map(() => '?').join(', ');
        const rows = await db.getAllAsync<{ targetId: number }>(
          `SELECT DISTINCT COALESCE(s.coverAssetId, ia.id) AS targetId
           FROM image_assets ia
           LEFT JOIN asset_stacks s ON s.id = ia.stackId
           WHERE ia.id IN (${placeholders}) AND ia.deletedAt IS NULL`,
          ...targetIds,
        );
        if (rows.length > 0) {
          resolvedIds = [...new Set(rows.map((row) => row.targetId))];
        }
      }
      const items = await imageRepository.findByIds(db, resolvedIds, { mediaType: 'all' });
      return { resolvedIds, items };
    })
      .then(({ resolvedIds, items }) => {
        if (cancelled) return;
        setExtraInitialAssets(items);
        multiSelect.setSelectedImageIds(resolvedIds);
      })
      .catch(() => {
        if (!cancelled) {
          setExtraInitialAssets([]);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsResolvingInitialSelection(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [initialSelectedImageIds, initialSelectionMode, shouldCollapseStacks, space]);

  useEffect(() => {
    if (!multiSelect.isSelectionMode && extraInitialAssets.length > 0) {
      setExtraInitialAssets([]);
    }
  }, [extraInitialAssets.length, multiSelect.isSelectionMode]);

  const swipeFilterDrawerPanResponder = useEdgeFilterDrawerGesture({
    enabled: !multiSelect.isSelectionMode && !isFilterDrawerOpen,
    onOpenDrawer: () => setIsFilterDrawerOpen(true),
  });

  const selectedIdSet = useMemo(
    () => new Set(multiSelect.selectedImageIds),
    [multiSelect.selectedImageIds],
  );

  const selectedAssets = useMemo(() => {
    const visibleSelected = selectableAssets.filter((image) => selectedIdSet.has(image.id));
    if (extraInitialAssets.length === 0) {
      return visibleSelected;
    }
    const seen = new Set(visibleSelected.map((item) => item.id));
    const merged = [...visibleSelected];
    for (const extra of extraInitialAssets) {
      if (selectedIdSet.has(extra.id) && !seen.has(extra.id)) {
        merged.push(extra);
      }
    }
    return merged;
  }, [extraInitialAssets, selectableAssets, selectedIdSet]);

  const stableBottomInset = useStableBottomInset();
  const selectionListContentContainerStyle = useMemo(
    () => ({
      paddingBottom: multiSelect.isSelectionMode
        ? stableBottomInset + metrics.bottomActionHeight + spacing[5]
        : stableBottomInset + spacing[4],
    }),
    [multiSelect.isSelectionMode, stableBottomInset]
  );

  const statusBarHeight = useStableTopInset();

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
    if (shouldCollapseStacks && asset?.stackId != null && (asset.stackCount ?? 0) >= 2) {
      setActiveFlipbookStackId(asset.stackId);
      return;
    }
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

    openViewerFromGallery({
      imageId,
      asset,
      viewerContext,
      collectionRef,
      heroScopeKey,
      onOpenImage,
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
      <ImmersiveIpHeroHeader
        animatedProps={heroAnimatedProps}
        animatedStyle={heroStyle}
        countText={`${media.totalCount ?? images.length} 张素材`}
        coverBlurRadius={ipCoverBlurRadius}
        coverUri={ipCoverUri}
        footerSlot={
          <ActiveFilterStrip
            chips={activeFilterChips}
            notice={singleSeedNotice}
            onClearAll={handleClearAllFilters}
            onRemoveChip={handleRemoveFilterChip}
            resultCount={media.totalCount ?? images.length}
            tone="glass"
          />
        }
        middleSlot={
          <View style={styles.heroFilterRow}>
            <ScrollView
              contentContainerStyle={styles.heroFilterScrollContent}
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.heroFilterScroll}
            >
              <Pressable
                accessibilityLabel="显示全部素材"
                accessibilityRole="button"
                accessibilityState={{ selected: !hasActiveFilters }}
                onPress={handleClearAllFilters}
                style={({ pressed }) => [
                  styles.filterChip,
                  !hasActiveFilters ? glassPillStyles.activePill : glassPillStyles.idlePill,
                  pressed && styles.pressed,
                ]}
              >
                <GlassPillOverlay active={!hasActiveFilters} />
                <Text
                  style={[
                    styles.filterChipText,
                    !hasActiveFilters ? styles.filterChipTextActive : styles.glassFilterChipText,
                  ]}
                >
                  全部
                </Text>
              </Pressable>

              <Pressable
                accessibilityLabel="筛选收藏素材"
                accessibilityRole="button"
                accessibilityState={{ selected: activeFilters.favorite }}
                onPress={() => setActiveFilters((prev) => ({ ...prev, favorite: !prev.favorite }))}
                style={({ pressed }) => [
                  styles.filterChip,
                  activeFilters.favorite ? glassPillStyles.activePill : glassPillStyles.idlePill,
                  pressed && styles.pressed,
                ]}
              >
                <GlassPillOverlay active={activeFilters.favorite} />
                <Svg
                  color={activeFilters.favorite ? glassSurfaceColors.activeText : glassSurfaceColors.idleIcon}
                  fill="none"
                  height="12"
                  stroke="currentColor"
                  strokeWidth="2"
                  style={{ marginRight: 4 }}
                  viewBox="0 0 24 24"
                  width="12"
                >
                  <Path
                    d="M11.48 3.499a.562.562 0 0 1 1.04 0l2.125 5.111a.563.563 0 0 0 .475.345l5.518.442c.499.04.701.663.321.988l-4.204 3.602a.563.563 0 0 0-.182.557l1.285 5.385a.562.562 0 0 1-.84.61l-4.725-2.885a.562.562 0 0 0-.586 0L6.982 20.54a.562.562 0 0 1-.84-.61l1.285-5.386a.562.562 0 0 0-.182-.557l-4.204-3.601a.562.562 0 0 1 .321-.989l5.518-.442a.563.563 0 0 0 .475-.345L11.48 3.5Z"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </Svg>
                <Text
                  style={[
                    styles.filterChipText,
                    activeFilters.favorite ? styles.filterChipTextActive : styles.glassFilterChipText,
                  ]}
                >
                  收藏
                </Text>
              </Pressable>

              {drawerScope.visibleGroups.map((group) => {
                const selected = activeFilters.groupIds.includes(group.id);
                return (
                  <Pressable
                    key={group.id}
                    accessibilityLabel={`筛选分组 ${group.name}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => toggleGroupFilter(group.id)}
                    style={({ pressed }) => [
                      styles.filterChip,
                      selected ? glassPillStyles.activePill : glassPillStyles.idlePill,
                      pressed && styles.pressed,
                    ]}
                  >
                    <GlassPillOverlay active={selected} />
                    <Text
                      style={[
                        styles.filterChipText,
                        selected ? styles.filterChipTextActive : styles.glassFilterChipText,
                      ]}
                    >
                      {group.name}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <Pressable
              accessibilityLabel={hasActiveFilters ? '已筛选，打开筛选抽屉' : '打开筛选抽屉'}
              accessibilityRole="button"
              accessibilityState={{ expanded: isFilterDrawerOpen }}
              hitSlop={8}
              onPress={() => setIsFilterDrawerOpen(true)}
              style={({ pressed }) => [
                styles.advancedFilterButton,
                hasActiveFilters ? glassPillStyles.activePill : glassPillStyles.idlePill,
                pressed && styles.pressed,
              ]}
            >
              <GlassPillOverlay active={hasActiveFilters} />
              <FilterIcon color={hasActiveFilters ? glassSurfaceColors.activeText : glassSurfaceColors.idleIcon} />
              <Text
                style={[
                  styles.advancedFilterText,
                  hasActiveFilters ? styles.filterChipTextActive : styles.glassFilterChipText,
                ]}
              >
                筛选
              </Text>
            </Pressable>
          </View>
        }
        onBack={onBack}
        rightActions={<ImmersiveImportPillButton onPress={onImportImages} />}
        showBackButton={hasVisualPresetEntry}
        space={space}
        theme={backdropTheme}
        title={ip ? (ip.name.length > 5 ? ip.name : `全部素材.${ip.name}`) : '全部素材'}
        toolbarSlot={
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
        }
      />
    ),
    [
      activeFilterChips,
      activeFilters.favorite,
      activeFilters.groupIds,
      backdropTheme,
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
      ipCoverBlurRadius,
      ipCoverUri,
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
      toggleCardPresentation,
      viewMode,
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
        tone="glass"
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

  const isLibraryEmpty = !hasActiveFilters && !isLoading && images.length === 0;
  const isInitialLibraryLoading =
    (!ip && isMetadataLoading) || (!hasActiveFilters && isLoading && images.length === 0);
  const showFallbackStateHeader =
    isInitialLibraryLoading || Boolean(errorMessage) || isLibraryEmpty;

  return (
    <View style={styles.host} {...swipeFilterDrawerPanResponder.panHandlers}>
    <ImmersivePageBackdrop
      coverBlurRadius={ipCoverBlurRadius}
      coverUri={ipCoverUri}
      space={space}
      theme={backdropTheme}
    />
    <ScreenScaffold
      backgroundColor="transparent"
      footer={footer}
      footerNaked={true}
      showHeader={false}
      scrollable={false}
      fullScreen={true}
      contentContainerStyle={{ paddingHorizontal: 0, paddingTop: 0, paddingBottom: 0, gap: 0, flex: 1 }}
    >
      {showFallbackStateHeader ? (
        <ImmersiveIpStickyHeader
          onBack={onBack}
          rightActions={<ImmersiveImportPillButton compact onPress={onImportImages} />}
          showBackButton={hasVisualPresetEntry}
          staticFallback
          theme={backdropTheme}
          title={ip ? (ip.name.length > 5 ? ip.name : `全部素材.${ip.name}`) : '全部素材'}
        />
      ) : (
        /* Compact Sticky Header: image-free solid/translucent dominant color backdrop */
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
                <SortMenuButton
                  onChange={handleChangeSortOrder}
                  orderBy={sortOrder}
                  compact={true}
                  space={space}
                  tone="glass"
                />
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
          showBackButton={hasVisualPresetEntry}
          theme={backdropTheme}
          title={ip ? (ip.name.length > 5 ? ip.name : `全部素材.${ip.name}`) : '全部素材'}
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
        loadingComponent={<GallerySkeleton columns={viewMode === 'grid' ? densityState.grid : densityState.masonry} justifiedTargetHeight={densityState.justified} tone="glass" viewMode={viewMode} withTopInset={false} />}
        emptyActionLabel={commonButtonCopy.importImages}
        emptyDescription="上传第一张图片后，就可以在这里按分组和标签进行管理"
        emptyIconName="images-outline"
        emptyTitle="您的个人素材库"
        emptyTone="glass"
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
      onDissolveStack={(targetStackId) => {
        void runWithDatabaseSpace(space, (db) =>
          assetStackRepository.dissolveStack(db, targetStackId),
        )
          .then(() => {
            showToast('已解散版本叠栈，所有原图完整保留');
            reload();
            onChanged?.();
          })
          .catch(() => {
            showToast('解散叠栈失败');
          });
      }}
      onEnterMultiSelect={(item) => multiSelect.enterSelection(item.id)}
      onFindSimilarVisual={handleFindSimilarVisual}
      onOpenDetail={(item) => onOpenImageDetail(item.id)}
      onOpenStack={(targetStackId) => setActiveFlipbookStackId(targetStackId)}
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
    <AssetStackFlipbookModal
      onChanged={() => {
        reload();
        onChanged?.();
      }}
      onClose={() => setActiveFlipbookStackId(null)}
      onOpenViewer={(targetId, memberIds) =>
        onOpenImage(
          targetId,
          { type: 'image-scope', space, imageIds: memberIds },
          null,
          heroScopeKey,
        )
      }
      onToast={showToast}
      space={space}
      stackId={activeFlipbookStackId}
      visible={activeFlipbookStackId != null}
    />
    <ContactSheetLoupeModal
      enableBatchManagement
      hasMore={media.hasMore}
      images={images}
      ipId={ipId}
      isLoadingMore={media.isLoadingMore}
      onChanged={() => {
        reload();
        onChanged?.();
      }}
      onClose={() => setIsContactSheetVisible(false)}
      onDeleted={() => {
        reload();
        onChanged?.();
      }}
      onLoadMore={media.loadMore}
      onSelectImage={(targetId) => handleOpenImageRef.current(targetId)}
      onSendToAi={onSendToAi}
      onToast={showToast}
      space={space}
      title={ip ? `${ip.name} · 35MM 接触表` : '35MM 接触表'}
      visible={isContactSheetVisible}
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
  pressed: {
    opacity: 0.78,
  },
  heroFilterRow: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: spacing[1.5],
  },
  heroFilterScroll: {
    flex: 1,
  },
  heroFilterScrollContent: {
    alignItems: 'center',
    gap: spacing[1.5],
    paddingRight: spacing[2],
  },
  filterChip: {
    alignItems: 'center',
    flexDirection: 'row',
    paddingHorizontal: spacing[3],
    paddingVertical: 6,
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  glassFilterChipText: {
    color: glassSurfaceColors.idleText,
    ...glassTypographyShadow,
  },
  filterChipTextActive: {
    color: glassSurfaceColors.activeText,
  },
  advancedFilterButton: {
    alignItems: 'center',
    flexDirection: 'row',
    flexShrink: 0,
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  advancedFilterText: {
    fontSize: 12,
    fontWeight: '600',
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
  fillCell: {
    width: '100%',
  },
});




