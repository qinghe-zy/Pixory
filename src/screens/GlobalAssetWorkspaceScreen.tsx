import { Ionicons } from '@expo/vector-icons';
import type { ReactNode } from 'react';
import { useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ActiveFilterStrip, type ActiveFilterChip } from '../components/ActiveFilterStrip';
import { FloatingFooterContext } from '../components/AppScreen';
import { useToast } from '../components/AppToast';
import { AssetDetailRow } from '../components/AssetDetailRow';
import { AssetFilterDrawer, FilterOptionChip } from '../components/AssetFilterDrawer';
import { AssetPeekModal } from '../components/AssetPeekModal';
import { BatchImageOrganizePanel } from '../components/BatchImageOrganizePanel';
import { ChromaticConstellationModal } from '../components/gallery/ChromaticConstellationModal';
import { ContactSheetLoupeModal } from '../components/gallery/ContactSheetLoupeModal';
import { SwissColorSlabMixerSheet } from '../components/gallery/SwissColorSlabMixerSheet';
import { useRouteFocus } from '../components/RootOverlayPortal';
import { ChromaticRibbon } from '../components/ChromaticRibbon';
import { SimilarModeFilterSection } from '../components/SimilarModeFilterSection';
import { EmptyState } from '../components/EmptyState';
import {
  FilterIcon,
  GalleryStatusBarShield,
  galleryHeaderStyles,
} from '../components/GalleryHeaders';
import { GallerySelectionModeActions } from '../components/GallerySelectionActions';
import { GallerySkeleton } from '../components/GallerySkeleton';
import { GalleryToolbarRow } from '../components/GalleryToolbarRow';
import {
  GlassPillOverlay,
  glassPillStyles,
  glassSurfaceColors,
  glassTypographyShadow,
  type GallerySurfaceTone,
} from '../components/GlassPillSurface';
import {
  ImmersiveBottomGlassEdge,
  ImmersiveGlassIconButton,
  ImmersivePageBackdrop,
} from '../components/ImmersiveIpGalleryChrome';
import {
  OrganizeSegmentedControl,
  protoColors,
  type OrganizeMode,
} from '../components/OrganizeShared';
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
import { CrossIpFilterSections } from '../components/taxonomy';
import { commonEmptyStateCopy } from '../constants/copy';
import { getGroupTypeLabel } from '../constants/groups';
import {
  imageRepository,
  runWithDatabaseSpace,
  type ImageAspectRatioFilter,
  type ImageListItem,
  type PixorySpace,
  type TagMatchMode,
} from '../database';
import { colors, componentTokens, metrics, radius, rhythm, spacing, typography } from '../design/tokens';
import { useCrossIpFilterScope } from '../hooks/taxonomy/useCrossIpFilterScope';
import { useCompactHeaderAnimation } from '../hooks/useCompactHeaderAnimation';
import { useEdgeFilterDrawerGesture } from '../hooks/useEdgeFilterDrawerGesture';
import { useImageMultiSelect } from '../hooks/useImageMultiSelect';
import { useMediaCursorCollection } from '../hooks/useMediaCursorCollection';
import { useOrganizeBackdrop } from '../hooks/useOrganizeBackdrop';
import {
  buildOrderedIdsKey,
  resolveSingleSeedNotice,
  resolveVisualEmptyGuidance,
  useGalleryVisualFilters,
} from '../hooks/useGalleryVisualFilters';
import { useScreenLoad } from '../hooks/useScreenLoad';
import { useStableBottomInset, useStableTopInset } from '../hooks/useStableTopInset';
import type { ImageViewerContext } from '../navigation/imageViewerContext';
import { openViewerFromGallery, type OpenImageViewerFn } from '../navigation/openViewerFromGallery';
import { useOrganizePageStylePreference } from '../services/aiChatPreferences';
import { useAssetListPreferences } from '../services/assetListPreferences';
import { emitAssetPatched } from '../services/assetMutationEvents';
import { scheduleIdleColorBackfill } from '../services/colorExtractionService';
import type { PaletteSwatch } from '../services/imagePaletteService';
import { resolveHueBandById, type ImageColorHueBucket } from '../utils/colorSpectrum';
import type { PaletteToneVariant, VisualSimilarityMode } from '../utils/visualSimilarity';

type WorkspaceFileSizeFilter = { label: string; minFileSize?: number; maxFileSize?: number };

interface GlobalAssetFilterState {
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
  size: WorkspaceFileSizeFilter | null;
  ipIds: number[];
  groupIds: number[];
  groupTypes: string[];
  tagIds: number[];
  tagMatchMode: TagMatchMode;
}

const EMPTY_WORKSPACE_FILTERS: GlobalAssetFilterState = {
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
  ipIds: [],
  groupIds: [],
  groupTypes: [],
  tagIds: [],
  tagMatchMode: 'all',
};

const SELECTABLE_MEDIA_TYPES = ['image', 'video'] as const;

export interface GlobalAssetWorkspaceScreenProps {
  space?: PixorySpace;
  isActive?: boolean;
  refreshToken: number;
  footer?: ReactNode;
  mode?: OrganizeMode;
  onSelectMode?: (mode: OrganizeMode) => void;
  initialHueBucket?: ImageColorHueBucket | null;
  initialIncludeSecondaryPalette?: boolean;
  initialSimilarSeedImage?: ImageListItem | null;
  initialSimilarityMode?: VisualSimilarityMode;
  initialPaletteToneVariant?: PaletteToneVariant;
  initialRecipeSwatches?: PaletteSwatch[] | null;
  initialIpIds?: number[];
  initialTagIds?: number[];
  onBack?: () => void;
  onChanged?: () => void;
  onOpenImage: OpenImageViewerFn;
  onOpenImageDetail: (imageId: number) => void;
  onSelectionModeChange?: (active: boolean) => void;
  onSendToAi?: (images: ImageListItem[]) => void;
}

/**
 * Cross-IP Global Asset Comparison & Organization Workspace.
 * Works both as the 3rd segment inside OrganizeScreen ("分组 | 标签 | 素材")
 * and as a standalone pushed route ("global-assets").
 */
export function GlobalAssetWorkspaceScreen({
  space = 'normal',
  isActive = true,
  refreshToken,
  footer: externalFooter,
  mode,
  onSelectMode,
  initialHueBucket = null,
  initialIncludeSecondaryPalette = false,
  initialSimilarSeedImage = null,
  initialSimilarityMode = 'balanced',
  initialPaletteToneVariant = 'similar',
  initialRecipeSwatches = null,
  initialIpIds,
  initialTagIds,
  onBack,
  onChanged,
  onOpenImage,
  onOpenImageDetail,
  onSelectionModeChange,
  onSendToAi,
}: GlobalAssetWorkspaceScreenProps) {
  const { showToast } = useToast();
  const insets = useSafeAreaInsets();
  const floatingFooterHeight = useContext(FloatingFooterContext);
  const heroScopeKey = `global-assets:${space}:${useId()}`;
  const isEmbeddedOrganizeTab = Boolean(mode && onSelectMode);
  const [organizeStyleMode] = useOrganizePageStylePreference(space);
  const isImmersive = !isEmbeddedOrganizeTab || organizeStyleMode === 'immersive';
  const surfaceTone: GallerySurfaceTone = isImmersive ? 'glass' : 'default';

  const [activeFilters, setActiveFilters] = useState<GlobalAssetFilterState>(() => ({
    ...EMPTY_WORKSPACE_FILTERS,
    hueBucket: initialHueBucket ?? null,
    ipIds: initialIpIds ?? [],
    tagIds: initialTagIds ?? [],
  }));
  const [isFilterDrawerOpen, setIsFilterDrawerOpen] = useState(false);
  const [isColorSlabMixerOpen, setIsColorSlabMixerOpen] = useState(false);
  const [isConstellationOpen, setIsConstellationOpen] = useState(false);
  const [isContactSheetVisible, setIsContactSheetVisible] = useState(false);
  const [recipeMatchMeta, setRecipeMatchMeta] = useState<{ exactCount: number; fallbackCount: number }>({
    exactCount: 0,
    fallbackCount: 0,
  });
  const recipeRequestSeqRef = useRef(0);
  const [peekImage, setPeekImage] = useState<ImageListItem | null>(null);
  const [peekOriginRect, setPeekOriginRect] = useState<HeroSourceRect | null>(null);
  const [hasActivated, setHasActivated] = useState(isActive);
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;

  useEffect(() => {
    setHasActivated(isActiveRef.current);
  }, [space]);

  useEffect(() => {
    if (isActive && !hasActivated) {
      setHasActivated(true);
    }
  }, [hasActivated, isActive]);

  const initialIpIdsKey = (initialIpIds ?? []).join(',');
  const initialTagIdsKey = (initialTagIds ?? []).join(',');
  const initialRecipeHexKey = (initialRecipeSwatches ?? []).map((s) => s.hex).join(',');
  const initialIpIdsRef = useRef(initialIpIds);
  initialIpIdsRef.current = initialIpIds;
  const initialTagIdsRef = useRef(initialTagIds);
  initialTagIdsRef.current = initialTagIds;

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

  const scrollViewRef = useRef<ComponentRef<typeof View> | null>(null);
  const collectionRef = useRef<VirtualizedAssetCollectionHandle | null>(null);
  const isMountedRef = useRef(true);
  const activeSpaceRef = useRef(space);
  activeSpaceRef.current = space;
  const resetScopeKey = `${space}:${initialHueBucket ?? ''}:${initialIncludeSecondaryPalette ? '1' : '0'}:${initialIpIdsKey}:${initialTagIdsKey}:${initialSimilarSeedImage?.id ?? ''}:${initialSimilarityMode}:${initialPaletteToneVariant}:${initialRecipeHexKey}`;
  const lastResetScopeKeyRef = useRef(resetScopeKey);

  const visualFilters = useGalleryVisualFilters({
    space,
    sortOrder,
    setSortOrder,
    resetKey: resetScopeKey,
    drawerOpen: isFilterDrawerOpen,
    hueBucket: activeFilters.hueBucket,
    initialIncludeSecondaryPalette,
    initialSimilarSeedImage,
    initialSimilarityMode,
    initialPaletteToneVariant,
    initialRecipeSwatches,
    similarChipPrefix: '跨IP同频 · ',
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
    recipeSwatches,
    setRecipeSwatches,
    applyRecipeSwatches,
    clearRecipeSwatches,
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
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Invalidate any in-flight weighted recipe query & reset match meta whenever recipe clears
  useEffect(() => {
    if (!hasRecipeQuery) {
      recipeRequestSeqRef.current += 1;
      setRecipeMatchMeta({ exactCount: 0, fallbackCount: 0 });
    }
  }, [hasRecipeQuery]);
  const scrollY = useSharedValue(0);
  const scrollOffsetRef = useRef(0);
  const statusBarHeight = useStableTopInset();

  // Reset transient state strictly when space or initial filter seed changes (skip initial mount overwrite)
  useEffect(() => {
    if (lastResetScopeKeyRef.current === resetScopeKey) {
      return;
    }
    lastResetScopeKeyRef.current = resetScopeKey;
    setIsFilterDrawerOpen(false);
    setPeekImage(null);
    setPeekOriginRect(null);
    setActiveFilters({
      ...EMPTY_WORKSPACE_FILTERS,
      hueBucket: initialHueBucket ?? null,
      ipIds: initialIpIdsRef.current ?? [],
      tagIds: initialTagIdsRef.current ?? [],
    });
    scrollY.value = 0;
    scrollOffsetRef.current = 0;
  }, [initialHueBucket, resetScopeKey, scrollY]);

  useEffect(() => {
    if (!isActive) return undefined;
    return scheduleIdleColorBackfill(
      space,
      space === 'personal' ? { delayMs: 4500 } : undefined,
    );
  }, [isActive, refreshToken, space]);

  useEffect(() => {
    if (!isFilterDrawerOpen) return undefined;
    return scheduleIdleColorBackfill(space, { priority: true });
  }, [isFilterDrawerOpen, space]);

  const hasDetailTaxonomyFilters =
    activeFilters.groupIds.length > 0 ||
    activeFilters.groupTypes.length > 0 ||
    activeFilters.tagIds.length > 0;
  const drawerScope = useCrossIpFilterScope(space, {
    enabled: isActive || isFilterDrawerOpen,
    includeDetails: isFilterDrawerOpen || hasDetailTaxonomyFilters,
    deferDelayMs: space === 'personal' ? 350 : 0,
    refreshToken,
    selectedGroupIds: activeFilters.groupIds,
    selectedIpIds: activeFilters.ipIds,
  });

  const singleSelectedIpId = activeFilters.ipIds.length === 1 ? activeFilters.ipIds[0] : null;
  const fallbackBackdropIpId = drawerScope.ips[0]?.id ?? null;
  const {
    coverUri: backdropCoverUri,
    coverBlurRadius: backdropCoverBlurRadius,
    theme: backdropTheme,
  } = useOrganizeBackdrop({
    enabled: isImmersive && hasActivated,
    fallbackIpId: fallbackBackdropIpId,
    refreshToken,
    selectedIpId: singleSelectedIpId,
    space,
  });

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
    mimeType: activeFilters.mimeType ?? undefined,
    minFileSize: activeFilters.size?.minFileSize,
    orderBy: activeFilters.recentViewed ? ('lastViewedAtDesc' as const) : sortOrder,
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
  const {
    data: similarIds,
    isLoading: isSimilarityLoading,
    errorMessage: similarityErrorMessage,
    reload: reloadSimilarity,
  } = useScreenLoad<number[] | null>(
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
          const visualIds = await imageRepository.findVisuallySimilarIds(
            db,
            similarSeedImage,
            {
              ...mediaRequest,
              similarityMode,
              paletteToneVariant,
            },
          );
          if (duplicateIds) {
            const dupSet = new Set(duplicateIds);
            return visualIds.filter((id) => dupSet.has(id));
          }
          return visualIds;
        }
        if (hasRecipeQuery) {
          const reqSeq = ++recipeRequestSeqRef.current;
          const detailed = await imageRepository.findRecipeMatchedImageIdsDetailed(
            db,
            recipeTargets,
            mediaRequest,
          );
          if (reqSeq === recipeRequestSeqRef.current && isMountedRef.current) {
            setRecipeMatchMeta({
              exactCount: detailed.exactCount,
              fallbackCount: detailed.fallbackCount,
            });
          }
          if (duplicateIds) {
            const dupSet = new Set(duplicateIds);
            return detailed.ids.filter((id) => dupSet.has(id));
          }
          return detailed.ids;
        }
        return duplicateIds;
      });
    },
    [
      'GlobalAssetWorkspace:similar',
      activeFilters,
      hasRecipeQuery,
      includeSecondaryPalette,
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
    {
      enabled: hasActivated && isSimilarityQueryActive,
      initialData: null,
      deferUntilInteractions: true,
    },
  );

  const similarityKey = isSimilarityQueryActive
    ? isSimilarityLoading || similarIds == null
      ? `pending:${similarSeedImage?.id ?? 0}:${similarityMode}:${paletteToneVariant}:${recipeKey}`
      : `ready:${similarSeedImage?.id ?? 0}:${similarityMode}:${paletteToneVariant}:${recipeKey}:${preserveImageIdsOrder ? 'rel' : 'sort'}:${buildOrderedIdsKey(similarIds)}`
    : 'off';

  const isMediaEnabled = hasActivated && (!isSimilarityQueryActive || (!isSimilarityLoading && similarIds != null));
  const media = useMediaCursorCollection({
    enabled: isMediaEnabled,
    deferDelayMs: space === 'personal' ? 220 : 0,
    minSkeletonDurationMs: space === 'personal' ? 260 : 0,
    pageSize: space === 'personal' ? 24 : 48,
    formatError: (err) => `读取全部素材失败：${err instanceof Error ? err.message : '未知错误'}`,
    request: { ...mediaRequest, imageIds: isSimilarityQueryActive ? similarIds ?? [] : undefined },
    requestKey: JSON.stringify([
      'GlobalAssetWorkspace:media',
      space,
      refreshToken,
      activeFilters,
      toneFilter,
      includeSecondaryPalette,
      preserveImageIdsOrder,
      sortOrder,
      similarityKey,
    ]),
    space,
  });

  const images = media.items;
  const selectableAssets = images;
  const combinedLoading = (isMediaEnabled && media.isLoading) || (isSimilarityQueryActive && isSimilarityLoading);
  const combinedError = similarityErrorMessage ?? media.errorMessage;

  const reloadDrawerScope = drawerScope.reload;
  const reloadMedia = media.reload;
  const reloadAll = useCallback(() => {
    reloadDrawerScope();
    reloadSimilarity();
    reloadMedia();
  }, [reloadDrawerScope, reloadMedia, reloadSimilarity]);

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
    if (activeFilters.ipIds.length > 0) labels.push(`IP ${activeFilters.ipIds.length}`);
    if (activeFilters.groupIds.length > 0) labels.push(`分组 ${activeFilters.groupIds.length}`);
    if (activeFilters.groupTypes.length > 0) labels.push(`分类 ${activeFilters.groupTypes.length}`);
    if (activeFilters.tagIds.length > 0) labels.push(`标签 ${activeFilters.tagIds.length}`);
    labels.push(...visualFilterLabels);
    return labels;
  }, [activeFilters, visualFilterLabels]);

  const activeFilterChips = useMemo<ActiveFilterChip[]>(() => {
    const chips: ActiveFilterChip[] = [...visualFilterChips];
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
    const ipNameById = new Map(drawerScope.ips.map((i) => [i.id, i.name]));
    const tagNameById = new Map(drawerScope.tags.map((t) => [t.id, t.name]));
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
    for (const tid of activeFilters.tagIds) {
      const tagName = tagNameById.get(tid);
      if (tagName) chips.push({ key: `tag:${tid}`, label: `#${tagName}` });
    }
    return chips;
  }, [activeFilters, drawerScope.groupLabelMap, drawerScope.ips, drawerScope.tags, visualFilterChips]);

  useEffect(() => {
    if (!(isActive || isFilterDrawerOpen) || drawerScope.isLoading || drawerScope.errorMessage) {
      return;
    }
    const validIpIds = new Set(drawerScope.ips.map((i) => i.id));
    const canPruneDetails = drawerScope.detailsReady;
    const validGroupIds = canPruneDetails ? new Set(drawerScope.visibleGroups.map((g) => g.id)) : null;
    const validGroupTypes = canPruneDetails ? new Set(drawerScope.categories.map((c) => c.type)) : null;
    const validTagIds = canPruneDetails ? new Set(drawerScope.tags.map((t) => t.id)) : null;
    setActiveFilters((current) => {
      const staleIp = current.ipIds.some((id) => !validIpIds.has(id));
      const staleGroup = validGroupIds !== null && current.groupIds.some((id) => !validGroupIds.has(id));
      const staleType = validGroupTypes !== null && current.groupTypes.some((type) => !validGroupTypes.has(type));
      const staleTag = validTagIds !== null && current.tagIds.some((id) => !validTagIds.has(id));
      if (!staleIp && !staleGroup && !staleType && !staleTag) {
        return current;
      }
      return {
        ...current,
        ipIds: staleIp ? current.ipIds.filter((id) => validIpIds.has(id)) : current.ipIds,
        groupIds: staleGroup && validGroupIds ? current.groupIds.filter((id) => validGroupIds.has(id)) : current.groupIds,
        groupTypes: staleType && validGroupTypes ? current.groupTypes.filter((type) => validGroupTypes.has(type)) : current.groupTypes,
        tagIds: staleTag && validTagIds ? current.tagIds.filter((id) => validTagIds.has(id)) : current.tagIds,
      };
    });
  }, [
    drawerScope.categories,
    drawerScope.detailsReady,
    drawerScope.errorMessage,
    drawerScope.ips,
    drawerScope.isLoading,
    drawerScope.tags,
    drawerScope.visibleGroups,
    isActive,
    isFilterDrawerOpen,
  ]);

  const filterLabel = activeFilterLabels.length > 0 ? activeFilterLabels.join(' · ') : '全库素材';
  const hasActiveFilters = activeFilterLabels.length > 0;

  const multiSelect = useImageMultiSelect(
    useMemo(() => selectableAssets.map((image) => image.id), [selectableAssets]),
    { preserveSelection: combinedLoading },
  );

  const clearMultiSelection = multiSelect.clearSelection;

  useEffect(() => {
    clearMultiSelection();
  }, [clearMultiSelection, space]);

  const isRouteFocused = useRouteFocus();

  // Release transient overlays and BackHandler listeners ONLY when switching to another root tab
  // (never when a child screen like ImageViewerScreen is pushed above this tab via RouteFocusContext)
  useEffect(() => {
    if (!isActive && isRouteFocused) {
      setIsFilterDrawerOpen(false);
      setIsColorSlabMixerOpen(false);
      setIsConstellationOpen(false);
      setPeekImage(null);
      setPeekOriginRect(null);
      clearMultiSelection();
    }
  }, [clearMultiSelection, isActive, isRouteFocused]);

  // Notify parent OrganizeScreen/App when embedded multi-select dock should replace FloatingRootFooter
  useEffect(() => {
    onSelectionModeChange?.(multiSelect.isSelectionMode && isActive);
    return () => {
      onSelectionModeChange?.(false);
    };
  }, [isActive, multiSelect.isSelectionMode, onSelectionModeChange]);

  const filterResetKey = useMemo(
    () => JSON.stringify([space, activeFilters, toneFilter, includeSecondaryPalette, similarityMode, paletteToneVariant, recipeKey, preserveImageIdsOrder, sortOrder, similarSeedImage?.id ?? null]),
    [activeFilters, includeSecondaryPalette, paletteToneVariant, preserveImageIdsOrder, recipeKey, similarSeedImage?.id, similarityMode, sortOrder, space, toneFilter],
  );

  useEffect(() => {
    scrollY.value = 0;
    scrollOffsetRef.current = 0;
  }, [filterResetKey, scrollY]);

  const { compactHeaderStyle, compactAnimatedProps, heroAnimatedProps } = useCompactHeaderAnimation(
    scrollY,
    {
      threshold: isEmbeddedOrganizeTab ? [10, 30] : [64, 96],
      translateYRange: [-10, 0],
    },
  );

  const expandedHeaderStyle = useAnimatedStyle(() => {
    const opacity = interpolate(
      scrollY.value,
      isEmbeddedOrganizeTab ? [0, 20] : [24, 64],
      [1, 0],
      Extrapolation.CLAMP,
    );
    return { opacity };
  });

  const swipeFilterDrawerPanResponder = useEdgeFilterDrawerGesture({
    enabled: isActive && !multiSelect.isSelectionMode && !isFilterDrawerOpen,
    onOpenDrawer: () => setIsFilterDrawerOpen(true),
  });

  const selectedIdSet = useMemo(
    () => new Set(multiSelect.selectedImageIds),
    [multiSelect.selectedImageIds],
  );
  const selectedAssets = useMemo(
    () => selectableAssets.filter((image) => selectedIdSet.has(image.id)),
    [selectableAssets, selectedIdSet],
  );

  const stableBottomInset = useStableBottomInset();
  const selectionListContentContainerStyle = useMemo(
    () => ({
      paddingBottom: multiSelect.isSelectionMode
        ? Math.max(floatingFooterHeight, stableBottomInset) + metrics.bottomActionHeight + spacing[5]
        : Math.max(isEmbeddedOrganizeTab ? floatingFooterHeight : 0, stableBottomInset) + spacing[4],
    }),
    [floatingFooterHeight, isEmbeddedOrganizeTab, multiSelect.isSelectionMode, stableBottomInset],
  );

  const handleClearAllFilters = useCallback(() => {
    setActiveFilters(EMPTY_WORKSPACE_FILTERS);
    resetAllVisualFilters();
  }, [resetAllVisualFilters]);

  function openViewerDirect(imageId: number, explicitAsset?: ImageListItem | null) {
    const asset = explicitAsset ?? images.find((item) => item.id === imageId);
    if (asset?.mediaType === 'video') {
      onOpenImageDetail(imageId);
      return;
    }

    const viewerContext: ImageViewerContext = {
      type: 'media-query',
      request: { ...mediaRequest, imageIds: isSimilarityQueryActive ? similarIds ?? [] : undefined },
      label: filterLabel,
      space,
      orderBy: sortOrder,
    };

    openViewerFromGallery({
      imageId,
      asset,
      viewerContext,
      collectionRef,
      heroScopeKey,
      onOpenImage,
    });
  }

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

  function handleImageLongPress(imageId: number) {
    const asset = images.find((item) => item.id === imageId);
    if (!asset) return;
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
  const handleTilePress = useCallback((id: number) => handleOpenImageRef.current(id), []);
  const handleTileLongPress = useCallback((id: number) => handleImageLongPressRef.current(id), []);

  function handleFindSimilarVisual(seed: ImageListItem) {
    multiSelect.clearSelection();
    startSimilarVisual(seed);
  }

  async function handleTogglePeekFavorite(target: ImageListItem) {
    const nextFavorite = !target.isFavorite;
    try {
      await runWithDatabaseSpace(space, (db) =>
        imageRepository.update(db, target.id, { isFavorite: nextFavorite, mediaType: target.mediaType }),
      );
      setPeekImage((prev) => (prev && prev.id === target.id ? { ...prev, isFavorite: nextFavorite } : prev));
      emitAssetPatched(space, target.id, { isFavorite: nextFavorite });
    } catch (error) {
      showToast(`收藏状态更新失败：${error instanceof Error ? error.message : '未知错误'}`);
    }
  }

  const handleRemoveFilterChip = useCallback(
    (key: string) => {
      if (handleRemoveVisualChip(key)) {
        return;
      }
      if (key === 'hue') {
        setActiveFilters((curr) => ({ ...curr, hueBucket: null }));
        return;
      }
      if (key === 'aspect') {
        setActiveFilters((curr) => ({ ...curr, aspectRatio: null, aspectLabel: null }));
        return;
      }
      if (key === 'mime') {
        setActiveFilters((curr) => ({ ...curr, mimeType: null, mimeLabel: null }));
        return;
      }
      if (key === 'size') {
        setActiveFilters((curr) => ({ ...curr, size: null }));
        return;
      }
      if (key.startsWith('ip:')) {
        const id = Number(key.slice(3));
        setActiveFilters((curr) => ({ ...curr, ipIds: curr.ipIds.filter((v) => v !== id) }));
        return;
      }
      if (key.startsWith('group:')) {
        const id = Number(key.slice(6));
        setActiveFilters((curr) => ({ ...curr, groupIds: curr.groupIds.filter((v) => v !== id) }));
        return;
      }
      if (key.startsWith('groupType:')) {
        const type = key.slice(10);
        setActiveFilters((curr) => ({
          ...curr,
          groupTypes: curr.groupTypes.filter((v) => v !== type),
        }));
        return;
      }
      if (key.startsWith('tag:')) {
        const id = Number(key.slice(4));
        setActiveFilters((curr) => ({ ...curr, tagIds: curr.tagIds.filter((v) => v !== id) }));
        return;
      }
      if (
        key === 'favorite' ||
        key === 'ungrouped' ||
        key === 'untagged' ||
        key === 'recentViewed' ||
        key === 'similarDuplicate'
      ) {
        setActiveFilters((curr) => ({ ...curr, [key]: false }));
      }
    },
    [handleRemoveVisualChip],
  );

  const handleChangeHueBucket = useCallback(
    (hueBucket: ImageColorHueBucket | null) => {
      setActiveFilters((curr) => ({ ...curr, hueBucket }));
      if (!hueBucket) {
        setIncludeSecondaryPalette(false);
        setToneFilter(null);
      }
    },
    [setIncludeSecondaryPalette, setToneFilter],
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

  function toggleIpFilter(ipId: number) {
    setActiveFilters((curr) => ({
      ...curr,
      ipIds: curr.ipIds.includes(ipId)
        ? curr.ipIds.filter((v) => v !== ipId)
        : [...curr.ipIds, ipId],
    }));
  }

  function toggleGroupFilter(groupId: number) {
    setActiveFilters((curr) => ({
      ...curr,
      groupIds: curr.groupIds.includes(groupId)
        ? curr.groupIds.filter((v) => v !== groupId)
        : [...curr.groupIds, groupId],
    }));
  }

  function toggleGroupTypeFilter(groupType: string) {
    setActiveFilters((curr) => ({
      ...curr,
      groupTypes: curr.groupTypes.includes(groupType)
        ? curr.groupTypes.filter((v) => v !== groupType)
        : [...curr.groupTypes, groupType],
    }));
  }

  function toggleTagFilter(tagId: number) {
    setActiveFilters((curr) => ({
      ...curr,
      tagIds: curr.tagIds.includes(tagId)
        ? curr.tagIds.filter((v) => v !== tagId)
        : [...curr.tagIds, tagId],
    }));
  }

  function toggleBooleanFilter(key: 'favorite' | 'ungrouped' | 'untagged' | 'recentViewed') {
    setActiveFilters((curr) => ({ ...curr, [key]: !curr[key] }));
  }

  function toggleAspectFilter(aspectRatio: ImageAspectRatioFilter, label: string) {
    setActiveFilters((curr) => ({
      ...curr,
      aspectRatio: curr.aspectRatio === aspectRatio ? null : aspectRatio,
      aspectLabel: curr.aspectRatio === aspectRatio ? null : label,
    }));
  }

  function toggleMimeFilter(mimeType: string, label: string) {
    setActiveFilters((curr) => ({
      ...curr,
      mimeType: curr.mimeType === mimeType ? null : mimeType,
      mimeLabel: curr.mimeType === mimeType ? null : label,
    }));
  }

  function toggleSizeFilter(size: WorkspaceFileSizeFilter) {
    setActiveFilters((curr) => ({
      ...curr,
      size: curr.size?.label === size.label ? null : size,
    }));
  }

  const handleCloseConstellation = useCallback(() => {
    setIsConstellationOpen(false);
  }, []);

  const handleOpenConstellationImage = useCallback(
    (point: { id: number; ipId: number }) => {
      // Preserve constellation modal via RouteFocusContext (never call onClose here)
      onOpenImage(
        point.id,
        {
          type: 'ip-all',
          ipId: point.ipId,
          filter: { type: 'all' },
          orderBy: 'createdAtDesc',
          space,
        },
        null,
        heroScopeKey,
      );
    },
    [heroScopeKey, onOpenImage, space],
  );

  const handleToggleSelectionMode = useCallback(() => {
    if (multiSelect.isSelectionMode) {
      multiSelect.clearSelection();
    } else {
      multiSelect.enterSelection();
    }
  }, [multiSelect.clearSelection, multiSelect.enterSelection, multiSelect.isSelectionMode]);

  const rightHeaderActions = useMemo(
    () => (
      <View style={styles.headerActions}>
        {!isEmbeddedOrganizeTab ? (
          isImmersive ? (
            <ImmersiveGlassIconButton
              accessibilityLabel="打开瑞士色片比例台"
              active={hasRecipeQuery}
              compact
              onPress={() => setIsColorSlabMixerOpen(true)}
            >
              <Ionicons
                color={hasRecipeQuery ? glassSurfaceColors.activeText : glassSurfaceColors.idleIcon}
                name="color-palette-outline"
                size={16}
              />
            </ImmersiveGlassIconButton>
          ) : (
            <Pressable
              accessibilityLabel="打开瑞士色片比例台"
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => setIsColorSlabMixerOpen(true)}
              style={[
                galleryHeaderStyles.filterButton,
                hasRecipeQuery && styles.filterBtnActive,
              ]}
            >
              <Ionicons
                color={hasRecipeQuery ? colors.text.inverse : colors.text.secondary}
                name="color-palette-outline"
                size={16}
              />
            </Pressable>
          )
        ) : isImmersive ? (
          <ImmersiveGlassIconButton
            accessibilityLabel="打开色彩星盘"
            compact
            onPress={() => setIsConstellationOpen(true)}
          >
            <Ionicons color={glassSurfaceColors.idleIcon} name="planet-outline" size={16} />
          </ImmersiveGlassIconButton>
        ) : (
          <Pressable
            accessibilityLabel="打开色彩星盘"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => setIsConstellationOpen(true)}
            style={galleryHeaderStyles.filterButton}
          >
            <Ionicons color={colors.text.secondary} name="planet-outline" size={16} />
          </Pressable>
        )}

        {isImmersive ? (
          <ImmersiveGlassIconButton
            accessibilityLabel={hasActiveFilters ? '已筛选，打开筛选抽屉' : '打开筛选抽屉'}
            active={hasActiveFilters}
            compact
            onPress={() => setIsFilterDrawerOpen(true)}
          >
            <FilterIcon color={hasActiveFilters ? glassSurfaceColors.activeText : glassSurfaceColors.idleIcon} />
          </ImmersiveGlassIconButton>
        ) : (
          <Pressable
            accessibilityLabel={hasActiveFilters ? '已筛选，打开筛选抽屉' : '打开筛选抽屉'}
            accessibilityRole="button"
            accessibilityState={{ expanded: isFilterDrawerOpen }}
            hitSlop={8}
            onPress={() => setIsFilterDrawerOpen(true)}
            style={[
              galleryHeaderStyles.filterButton,
              hasActiveFilters && styles.filterBtnActive,
            ]}
          >
            <FilterIcon color={hasActiveFilters ? colors.text.inverse : colors.text.secondary} />
          </Pressable>
        )}
      </View>
    ),
    [hasActiveFilters, hasRecipeQuery, isEmbeddedOrganizeTab, isFilterDrawerOpen, isImmersive],
  );

  const headerComponent = useMemo(
    () => (
      <View style={[styles.headerSurface, isImmersive && styles.headerSurfaceGlass]}>
        <Animated.View
          animatedProps={heroAnimatedProps}
          style={[
            styles.topSection,
            { paddingTop: isEmbeddedOrganizeTab ? statusBarHeight + (isImmersive ? spacing[2] : 2) : statusBarHeight + spacing[2] },
            expandedHeaderStyle,
          ]}
        >
          {isEmbeddedOrganizeTab && mode && onSelectMode ? (
            <OrganizeSegmentedControl
              mode={mode}
              onSelect={onSelectMode}
              rightAction={rightHeaderActions}
              tone={surfaceTone}
            />
          ) : (
            <View style={styles.standaloneHeaderRow}>
              <View style={styles.standaloneLeft}>
                {onBack ? (
                  isImmersive ? (
                    <ImmersiveGlassIconButton accessibilityLabel="返回" compact onPress={onBack}>
                      <Ionicons color={glassSurfaceColors.idleIcon} name="chevron-back" size={18} />
                    </ImmersiveGlassIconButton>
                  ) : (
                    <Pressable
                      accessibilityLabel="返回"
                      accessibilityRole="button"
                      hitSlop={10}
                      onPress={onBack}
                      style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
                    >
                      <Ionicons color={protoColors.onSurface} name="chevron-back" size={18} />
                    </Pressable>
                  )
                ) : null}
                <View style={styles.standaloneTitleBlock}>
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.standaloneTitle,
                      isImmersive && [styles.standaloneTitleGlass, glassTypographyShadow],
                    ]}
                  >
                    全部素材
                  </Text>
                  {isImmersive ? (
                    <View style={[styles.standaloneCountGlassPill, glassPillStyles.idlePill]}>
                      <GlassPillOverlay />
                      <Text style={styles.standaloneCountGlassText}>
                        {media.totalCount ?? images.length} 项
                      </Text>
                    </View>
                  ) : (
                    <Text style={styles.standaloneCount}>{media.totalCount ?? images.length} 项</Text>
                  )}
                </View>
              </View>
              {rightHeaderActions}
            </View>
          )}
        </Animated.View>

        <View style={styles.quickFilterRow}>
          <ScrollView
            contentContainerStyle={styles.quickFilterScroll}
            horizontal
            showsHorizontalScrollIndicator={false}
          >
            <Pressable
              accessibilityLabel="查看全部素材"
              accessibilityRole="button"
              onPress={handleClearAllFilters}
              style={[
                styles.quickChip,
                isImmersive
                  ? !hasActiveFilters
                    ? glassPillStyles.activePill
                    : glassPillStyles.idlePill
                  : !hasActiveFilters && styles.quickChipActive,
              ]}
            >
              {isImmersive ? <GlassPillOverlay active={!hasActiveFilters} /> : null}
              <Text
                style={[
                  styles.quickChipText,
                  isImmersive
                    ? !hasActiveFilters
                      ? styles.quickChipTextGlassActive
                      : [styles.quickChipTextGlassIdle, glassTypographyShadow]
                    : !hasActiveFilters && styles.quickChipTextActive,
                ]}
              >
                全部
              </Text>
            </Pressable>
            <Pressable
              accessibilityLabel="筛选收藏"
              accessibilityRole="button"
              onPress={() => toggleBooleanFilter('favorite')}
              style={[
                styles.quickChip,
                isImmersive
                  ? activeFilters.favorite
                    ? glassPillStyles.activePill
                    : glassPillStyles.idlePill
                  : activeFilters.favorite && styles.quickChipActive,
              ]}
            >
              {isImmersive ? <GlassPillOverlay active={activeFilters.favorite} /> : null}
              <Text
                style={[
                  styles.quickChipText,
                  isImmersive
                    ? activeFilters.favorite
                      ? styles.quickChipTextGlassActive
                      : [styles.quickChipTextGlassIdle, glassTypographyShadow]
                    : activeFilters.favorite && styles.quickChipTextActive,
                ]}
              >
                收藏
              </Text>
            </Pressable>
            <Pressable
              accessibilityLabel="筛选未分组"
              accessibilityRole="button"
              onPress={() => toggleBooleanFilter('ungrouped')}
              style={[
                styles.quickChip,
                isImmersive
                  ? activeFilters.ungrouped
                    ? glassPillStyles.activePill
                    : glassPillStyles.idlePill
                  : activeFilters.ungrouped && styles.quickChipActive,
              ]}
            >
              {isImmersive ? <GlassPillOverlay active={activeFilters.ungrouped} /> : null}
              <Text
                style={[
                  styles.quickChipText,
                  isImmersive
                    ? activeFilters.ungrouped
                      ? styles.quickChipTextGlassActive
                      : [styles.quickChipTextGlassIdle, glassTypographyShadow]
                    : activeFilters.ungrouped && styles.quickChipTextActive,
                ]}
              >
                未分组
              </Text>
            </Pressable>
            <Pressable
              accessibilityLabel="筛选无标签"
              accessibilityRole="button"
              onPress={() => toggleBooleanFilter('untagged')}
              style={[
                styles.quickChip,
                isImmersive
                  ? activeFilters.untagged
                    ? glassPillStyles.activePill
                    : glassPillStyles.idlePill
                  : activeFilters.untagged && styles.quickChipActive,
              ]}
            >
              {isImmersive ? <GlassPillOverlay active={activeFilters.untagged} /> : null}
              <Text
                style={[
                  styles.quickChipText,
                  isImmersive
                    ? activeFilters.untagged
                      ? styles.quickChipTextGlassActive
                      : [styles.quickChipTextGlassIdle, glassTypographyShadow]
                    : activeFilters.untagged && styles.quickChipTextActive,
                ]}
              >
                无标签
              </Text>
            </Pressable>
            {drawerScope.ips.map((ip) => {
              const selected = activeFilters.ipIds.includes(ip.id);
              return (
                <Pressable
                  key={ip.id}
                  accessibilityLabel={`按 IP 筛选：${ip.name}`}
                  accessibilityRole="button"
                  onPress={() => toggleIpFilter(ip.id)}
                  style={[
                    styles.quickChip,
                    isImmersive
                      ? selected
                        ? glassPillStyles.activePill
                        : glassPillStyles.idlePill
                      : selected && styles.quickChipActive,
                  ]}
                >
                  {isImmersive ? <GlassPillOverlay active={selected} /> : null}
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.quickChipText,
                      isImmersive
                        ? selected
                          ? styles.quickChipTextGlassActive
                          : [styles.quickChipTextGlassIdle, glassTypographyShadow]
                        : selected && styles.quickChipTextActive,
                    ]}
                  >
                    {ip.name}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        <View style={[styles.toolbarWrap, isImmersive && styles.toolbarWrapGlass]}>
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
            tone={surfaceTone}
            viewMode={viewMode}
          />
          <ActiveFilterStrip
            chips={activeFilterChips}
            notice={singleSeedNotice}
            onClearAll={handleClearAllFilters}
            onRemoveChip={handleRemoveFilterChip}
            resultCount={media.totalCount ?? images.length}
            tone={surfaceTone}
          />
          {!isEmbeddedOrganizeTab && recipeSwatches && recipeSwatches.length > 0 ? (
            <Pressable
              accessibilityLabel="调整瑞士色片比例配方"
              onPress={() => setIsColorSlabMixerOpen(true)}
              style={({ pressed }) => [
                styles.activeSlabBanner,
                isImmersive && styles.activeSlabBannerGlass,
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.activeSlabBar}>
                {recipeSwatches.map((sw, idx) => (
                  <View
                    key={`${sw.hex}-${idx}`}
                    style={[
                      styles.activeSlabSegment,
                      {
                        backgroundColor: sw.hex,
                        flex: Math.max(0.1, sw.weight || 1 / recipeSwatches.length),
                      },
                    ]}
                  />
                ))}
              </View>
              <Text style={[styles.activeSlabMeta, isImmersive && styles.activeSlabMetaGlass]}>
                {recipeMatchMeta.exactCount > 0
                  ? `${recipeMatchMeta.exactCount} 精准`
                  : `${recipeMatchMeta.fallbackCount} 近似`}
              </Text>
              <Pressable
                accessibilityLabel="清除色片配方"
                hitSlop={8}
                onPress={(e) => {
                  e.stopPropagation();
                  clearRecipeSwatches();
                  setRecipeMatchMeta({ exactCount: 0, fallbackCount: 0 });
                }}
              >
                <Ionicons
                  color={isImmersive ? 'rgba(255,255,255,0.72)' : colors.text.secondary}
                  name="close-circle"
                  size={15}
                />
              </Pressable>
            </Pressable>
          ) : null}
        </View>
      </View>
    ),
    [
      activeFilterChips,
      activeFilters.favorite,
      activeFilters.ipIds,
      activeFilters.ungrouped,
      activeFilters.untagged,
      cardPresentation,
      clearRecipeSwatches,
      densityState,
      drawerScope.ips,
      expandedHeaderStyle,
      handleChangeSortOrder,
      handleClearAllFilters,
      handleRemoveFilterChip,
      handleToggleSelectionMode,
      hasActiveFilters,
      heroAnimatedProps,
      images.length,
      isEmbeddedOrganizeTab,
      isImmersive,
      media.totalCount,
      mode,
      multiSelect.allSelected,
      multiSelect.isSelectionMode,
      multiSelect.toggleSelectAll,
      onBack,
      onSelectMode,
      recipeMatchMeta,
      recipeSwatches,
      rightHeaderActions,
      selectableAssets.length,
      setDensityState,
      setViewMode,
      singleSeedNotice,
      sortOrder,
      space,
      statusBarHeight,
      surfaceTone,
      toggleCardPresentation,
      viewMode,
    ],
  );

  const compactHeader = (
    <Animated.View
      animatedProps={compactAnimatedProps}
      style={[
        styles.compactHeaderContainer,
        isImmersive && {
          backgroundColor: backdropTheme.stickyHeaderBg,
          borderBottomColor: backdropTheme.stickyBorderColor,
        },
        { paddingTop: statusBarHeight },
        compactHeaderStyle,
      ]}
    >
      <View pointerEvents="box-none" style={styles.compactHeaderInner}>
        {isEmbeddedOrganizeTab && mode && onSelectMode ? (
          <OrganizeSegmentedControl mode={mode} onSelect={onSelectMode} collapsed={true} scrollY={scrollY} tone={surfaceTone} />
        ) : (
          <View style={styles.standaloneLeft}>
            {onBack ? (
              isImmersive ? (
                <ImmersiveGlassIconButton accessibilityLabel="返回" compact onPress={onBack}>
                  <Ionicons color={glassSurfaceColors.idleIcon} name="chevron-back" size={18} />
                </ImmersiveGlassIconButton>
              ) : (
                <Pressable
                  accessibilityLabel="返回"
                  accessibilityRole="button"
                  hitSlop={10}
                  onPress={onBack}
                  style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
                >
                  <Ionicons color={protoColors.onSurface} name="chevron-back" size={18} />
                </Pressable>
              )
            ) : null}
            <Text
              numberOfLines={1}
              style={[
                styles.compactTitle,
                isImmersive && [styles.standaloneTitleGlass, glassTypographyShadow],
              ]}
            >
              全部素材
            </Text>
          </View>
        )}
        <View style={styles.headerActions}>
          {multiSelect.isSelectionMode ? (
            <GallerySelectionModeActions
              allSelected={multiSelect.allSelected}
              compact={true}
              onComplete={multiSelect.clearSelection}
              onToggleSelectAll={multiSelect.toggleSelectAll}
              selectAllDisabled={selectableAssets.length === 0}
              tone={surfaceTone}
            />
          ) : (
            <>
              {!isEmbeddedOrganizeTab ? (
                <SortMenuButton
                  compact={true}
                  onChange={handleChangeSortOrder}
                  orderBy={sortOrder}
                  space={space}
                  tone={surfaceTone}
                />
              ) : null}
              {isImmersive ? (
                <ImmersiveGlassIconButton
                  accessibilityLabel={hasActiveFilters ? '已筛选，打开筛选抽屉' : '打开筛选抽屉'}
                  active={hasActiveFilters}
                  compact
                  onPress={() => setIsFilterDrawerOpen(true)}
                >
                  <FilterIcon color={hasActiveFilters ? glassSurfaceColors.activeText : glassSurfaceColors.idleIcon} />
                </ImmersiveGlassIconButton>
              ) : (
                <Pressable
                  accessibilityLabel={hasActiveFilters ? '已筛选，打开筛选抽屉' : '打开筛选抽屉'}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: isFilterDrawerOpen }}
                  hitSlop={8}
                  onPress={() => setIsFilterDrawerOpen(true)}
                  style={[
                    galleryHeaderStyles.filterButton,
                    hasActiveFilters && styles.filterBtnActive,
                  ]}
                >
                  <FilterIcon color={hasActiveFilters ? colors.text.inverse : colors.text.secondary} />
                </Pressable>
              )}
            </>
          )}
        </View>
      </View>
    </Animated.View>
  );

  const renderGalleryAsset = useCallback(
    (
      image: ImageListItem,
      index: number,
      fillCell: boolean,
      renderCtx?: RenderAssetContext,
    ) =>
      viewMode === 'detail' ? (
        <AssetDetailRow
          heroHidden={renderCtx?.heroHidden}
          image={image}
          isSelectionMode={multiSelect.isSelectionMode}
          onLongPress={handleTileLongPress}
          onPress={handleTilePress}
          selected={selectedIdSet.has(image.id)}
          space={space}
        />
      ) : (
        <ThumbnailTile
          aspectRatio={
            fillCell ? 'auto' : (renderCtx?.aspectRatio ?? componentTokens.thumbnail.squareAspectRatio)
          }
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
    [
      handleTileLongPress,
      handleTilePress,
      multiSelect.isSelectionMode,
      selectedIdSet,
      space,
      viewMode,
    ],
  );

  const emptyComponent = useMemo(() => {
    if (combinedLoading && images.length === 0) {
      return (
        <GallerySkeleton
          columns={viewMode === 'grid' ? densityState.grid : densityState.masonry}
          justifiedTargetHeight={densityState.justified}
          tone={surfaceTone}
          viewMode={viewMode}
          withTopInset={false}
        />
      );
    }
    if (combinedError && images.length === 0) {
      return (
        <PageStateBlock
          emptyDescription=""
          emptyTitle=""
          errorMessage={combinedError}
          isEmpty={false}
          loading={false}
          onRetry={reloadAll}
        >
          <View />
        </PageStateBlock>
      );
    }
    if (images.length > 0) {
      return null;
    }
    if (hasActiveFilters) {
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
        fallbackDescription: '当前跨 IP 组合筛选条件下没有匹配的素材。',
        fallbackActionLabel: '清除筛选',
        onFallbackAction: handleClearAllFilters,
      });
      return (
        <EmptyState
          actionLabel={guidance.actionLabel}
          description={guidance.description}
          iconName="filter-outline"
          onAction={guidance.onAction}
          title={guidance.title}
          tone={surfaceTone}
        />
      );
    }
    return (
      <EmptyState
        actionLabel={onBack ? '返回上一页' : undefined}
        description="导入素材到任意 IP 后，可以在这里跨 IP 统一筛选、横向对比和批量整理。"
        iconName="images-outline"
        onAction={onBack}
        title="还没有素材"
        tone={surfaceTone}
      />
    );
  }, [
    activeFilters.hueBucket,
    combinedError,
    combinedLoading,
    densityState.grid,
    densityState.justified,
    densityState.masonry,
    handleClearAllFilters,
    hasActiveFilters,
    hasRecipeQuery,
    images.length,
    includeSecondaryPalette,
    onBack,
    reloadAll,
    setIncludeSecondaryPalette,
    setRecipeSwatches,
    setSimilarityMode,
    setToneFilter,
    similarSeedImage,
    similarityMode,
    surfaceTone,
    toneFilter,
    viewMode,
  ]);

  const batchFooter = multiSelect.isSelectionMode ? (
    <BatchImageOrganizePanel
      enableUndoSnackbar={true}
      onChanged={() => {
        reloadAll();
        onChanged?.();
      }}
      onClearSelection={multiSelect.clearSelection}
      onDeleted={() => undefined}
      onFindSimilarVisual={handleFindSimilarVisual}
      onSendToAi={onSendToAi}
      selectedImages={selectedAssets}
      space={space}
      totalAvailableCount={media.totalCount ?? undefined}
      totalCount={selectableAssets.length}
    />
  ) : (
    externalFooter
  );

  return (
    <View style={styles.host} {...swipeFilterDrawerPanResponder.panHandlers}>
      {isImmersive ? (
        <ImmersivePageBackdrop
          coverBlurRadius={backdropCoverBlurRadius}
          coverUri={backdropCoverUri}
          space={space}
          theme={backdropTheme}
        />
      ) : null}
      <ScreenScaffold
        backgroundColor={isImmersive ? 'transparent' : (isEmbeddedOrganizeTab ? protoColors.surface : colors.background.page)}
        contentContainerStyle={styles.scaffoldContent}
        footer={batchFooter}
        footerNaked={multiSelect.isSelectionMode}
        fullScreen={true}
        scrollable={false}
        showHeader={false}
      >
        {!isImmersive ? <GalleryStatusBarShield /> : null}
        {compactHeader}

        <AssetFilterDrawer
          activeFilterCount={activeFilterLabels.length}
          onClose={() => setIsFilterDrawerOpen(false)}
          onResetAll={handleClearAllFilters}
          resultCount={media.totalCount ?? images.length}
          space={space}
          title="跨 IP 筛选对比"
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
              <FilterOptionChip label="无标签" selected={activeFilters.untagged} onPress={() => toggleBooleanFilter('untagged')} />
              <FilterOptionChip label="最近查看" selected={activeFilters.recentViewed} onPress={() => toggleBooleanFilter('recentViewed')} />
              <FilterOptionChip
                label="相似图片"
                selected={activeFilters.similarDuplicate}
                onPress={() => setActiveFilters((curr) => ({ ...curr, similarDuplicate: !curr.similarDuplicate }))}
              />
            </View>
          </View>

          <CrossIpFilterSections
            categories={drawerScope.categories}
            errorMessage={drawerScope.errorMessage}
            groups={drawerScope.visibleGroups}
            ips={drawerScope.ips}
            loading={drawerScope.isLoading}
            onChangeTagMatchMode={(tagMatchMode) =>
              setActiveFilters((curr) => ({ ...curr, tagMatchMode }))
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

          <View style={styles.drawerSections}>
            <Text style={styles.drawerSectionTitle}>画幅 · 单选</Text>
            <View style={styles.filterOptionGrid}>
              <FilterOptionChip label="横图" selected={activeFilters.aspectRatio === 'landscape'} onPress={() => toggleAspectFilter('landscape', '横图')} />
              <FilterOptionChip label="竖图" selected={activeFilters.aspectRatio === 'portrait'} onPress={() => toggleAspectFilter('portrait', '竖图')} />
              <FilterOptionChip label="方图" selected={activeFilters.aspectRatio === 'square'} onPress={() => toggleAspectFilter('square', '方图')} />
              <FilterOptionChip label="长图" selected={activeFilters.aspectRatio === 'panorama'} onPress={() => toggleAspectFilter('panorama', '长图')} />
            </View>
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
        </AssetFilterDrawer>

        <VirtualizedAssetCollection
          cardPresentation={cardPresentation}
          collectionRef={collectionRef}
          contentContainerStyle={selectionListContentContainerStyle}
          datasetResetKey={filterResetKey}
          densityState={densityState}
          emptyComponent={emptyComponent}
          headerComponent={headerComponent}
          heroScopeKey={heroScopeKey}
          images={images}
          isLoadingMore={media.isLoadingMore}
          isSelectionMode={multiSelect.isSelectionMode}
          listRef={scrollViewRef}
          onChangeDensityState={setDensityState}
          onChangeSelectedIds={multiSelect.setSelectedImageIds}
          onEndReached={media.loadMore}
          renderAsset={renderGalleryAsset}
          scrollOffsetRef={scrollOffsetRef}
          scrollY={scrollY}
          scrubberBottomInset={(multiSelect.isSelectionMode ? 84 : 24) + stableBottomInset}
          scrubberSortOrder={sortOrder}
          scrubberTopInset={statusBarHeight + 52}
          selectableMediaTypes={SELECTABLE_MEDIA_TYPES}
          selectedIds={multiSelect.selectedImageIds}
          space={space}
          viewMode={viewMode}
        />
      </ScreenScaffold>
      {isImmersive && !multiSelect.isSelectionMode && !externalFooter ? (
        <ImmersiveBottomGlassEdge theme={backdropTheme} />
      ) : null}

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
        showIpChip={true}
        space={space}
        visible={Boolean(peekImage)}
      />

      {!isEmbeddedOrganizeTab ? (
        <SwissColorSlabMixerSheet
          exactCount={recipeMatchMeta.exactCount}
          fallbackCount={recipeMatchMeta.fallbackCount}
          isSearching={hasRecipeQuery && isSimilarityLoading}
          onClose={() => setIsColorSlabMixerOpen(false)}
          onCommitSwatches={(next) => {
            if (!next || next.length === 0) {
              setRecipeMatchMeta({ exactCount: 0, fallbackCount: 0 });
            }
            applyRecipeSwatches(next);
          }}
          swatches={recipeSwatches}
          tone={isImmersive ? 'dark' : 'light'}
          visible={isColorSlabMixerOpen}
        />
      ) : null}

      <ContactSheetLoupeModal
        enableBatchManagement
        hasMore={media.hasMore}
        images={images}
        isLoadingMore={media.isLoadingMore}
        onChanged={() => {
          reloadAll();
          onChanged?.();
        }}
        onClose={() => setIsContactSheetVisible(false)}
        onDeleted={() => {
          reloadAll();
          onChanged?.();
        }}
        onLoadMore={media.loadMore}
        onSelectImage={(targetId) => handleOpenImageRef.current(targetId)}
        onSendToAi={onSendToAi}
        onToast={showToast}
        space={space}
        title="全部素材 · 35MM 接触表"
        visible={isContactSheetVisible}
      />

      {isEmbeddedOrganizeTab ? (
        <ChromaticConstellationModal
          onClose={handleCloseConstellation}
          onOpenImage={handleOpenConstellationImage}
          onToast={showToast}
          space={space}
          visible={isConstellationOpen}
        />
      ) : null}
      <PersonalStealthCurtain space={space} />
    </View>
  );
}

function hasImageOnlyFilter(filters: GlobalAssetFilterState): boolean {
  return Boolean(
    filters.aspectRatio ||
      filters.mimeType?.startsWith('image/') ||
      filters.similarDuplicate,
  );
}

const styles = StyleSheet.create({
  host: {
    flex: 1,
  },
  scaffoldContent: {
    flex: 1,
    gap: 0,
    paddingBottom: 0,
    paddingHorizontal: 0,
    paddingTop: 0,
  },
  headerSurface: {
    backgroundColor: protoColors.surface,
    borderBottomColor: colors.border.divider,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerSurfaceGlass: {
    backgroundColor: 'transparent',
    borderBottomColor: 'rgba(255, 255, 255, 0.16)',
  },
  standaloneTitleGlass: {
    color: glassSurfaceColors.idleText,
  },
  standaloneCountGlassPill: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing[2],
    paddingVertical: 2,
  },
  standaloneCountGlassText: {
    color: glassSurfaceColors.idleText,
    fontFamily: typography.family.numericBold,
    fontSize: 10.5,
    fontVariant: ['tabular-nums'],
  },
  quickChipTextGlassIdle: {
    color: glassSurfaceColors.idleText,
  },
  quickChipTextGlassActive: {
    color: glassSurfaceColors.activeText,
  },
  toolbarWrapGlass: {
    borderTopColor: 'rgba(255, 255, 255, 0.16)',
  },
  topSection: {
    paddingBottom: spacing[2],
    paddingHorizontal: spacing[4],
  },
  standaloneHeaderRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 36,
  },
  standaloneLeft: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: spacing[2],
    minWidth: 0,
  },
  standaloneTitleBlock: {
    alignItems: 'baseline',
    flexDirection: 'row',
    gap: spacing[2],
    minWidth: 0,
  },
  standaloneTitle: {
    ...typography.textStyles.navTitle,
    color: protoColors.onSurface,
  },
  standaloneCount: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    fontVariant: ['tabular-nums'],
  },
  compactTitle: {
    ...typography.textStyles.bodyStrong,
    color: protoColors.onSurface,
  },
  backBtn: {
    alignItems: 'center',
    backgroundColor: protoColors.surfaceContainerLowest,
    borderColor: protoColors.outlineVariant,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
  compactHeaderContainer: {
    backgroundColor: protoColors.surface,
    borderBottomColor: colors.border.divider,
    borderBottomWidth: StyleSheet.hairlineWidth,
    left: 0,
    paddingHorizontal: spacing[4],
    position: 'absolute',
    right: 0,
    top: 0,
    zIndex: 10,
  },
  compactHeaderInner: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    justifyContent: 'space-between',
    paddingBottom: spacing[1.5],
    paddingTop: 2,
  },
  headerActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  filterBtnActive: {
    backgroundColor: colors.primary.default,
  },
  quickFilterRow: {
    paddingBottom: spacing[2],
  },
  quickFilterScroll: {
    alignItems: 'center',
    gap: spacing[1.5],
    paddingHorizontal: spacing[4],
  },
  quickChip: {
    alignItems: 'center',
    backgroundColor: colors.background.soft,
    borderRadius: radius.pill,
    justifyContent: 'center',
    maxWidth: 140,
    minHeight: 30,
    paddingHorizontal: spacing[3],
  },
  quickChipActive: {
    backgroundColor: colors.primary.default,
  },
  quickChipText: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    fontFamily: typography.family.sansMedium,
  },
  activeSlabBanner: {
    alignItems: 'center',
    backgroundColor: 'rgba(20, 20, 18, 0.04)',
    borderColor: colors.border.divider,
    borderRadius: radius.xs,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[2],
    marginBottom: spacing[2],
    marginHorizontal: spacing[4],
    paddingHorizontal: spacing[2],
    paddingVertical: 5,
  },
  activeSlabBannerGlass: {
    backgroundColor: 'rgba(18, 18, 20, 0.56)',
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  activeSlabBar: {
    borderRadius: 2,
    flex: 1,
    flexDirection: 'row',
    height: 10,
    overflow: 'hidden',
  },
  activeSlabSegment: {
    height: '100%',
  },
  activeSlabMeta: {
    color: colors.text.secondary,
    fontFamily: typography.family.numeric,
    fontSize: 10.5,
    fontVariant: ['tabular-nums'],
  },
  activeSlabMetaGlass: {
    color: 'rgba(244, 244, 242, 0.82)',
  },
  quickChipTextActive: {
    color: colors.text.inverse,
  },
  toolbarWrap: {
    borderTopColor: colors.border.divider,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: spacing[1],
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
  pressed: {
    opacity: 0.78,
  },
});
