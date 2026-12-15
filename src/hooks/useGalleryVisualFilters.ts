import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { ActiveFilterChip } from '../components/ActiveFilterStrip';
import type { ImageListItem, ImageSortOrder, PixorySpace } from '../database';
import {
  ensureAssetDominantColorDetailed,
  getVisualFeatureCoverage,
  subscribeVisualFeatureCoverage,
} from '../services/colorExtractionService';
import { parseHexRgb, type PaletteSwatch } from '../services/imagePaletteService';
import {
  CHROMATIC_TONE_OPTIONS,
  type ChromaticToneFilter,
  type ImageColorHueBucket,
} from '../utils/colorSpectrum';
import { srgbToOklab, type OklabWeightedTarget } from '../utils/oklabColor';
import type { PaletteToneVariant, VisualSimilarityMode } from '../utils/visualSimilarity';

export type VisualFilterChipKey =
  | 'similarSeed'
  | 'similarityMode'
  | 'paletteToneVariant'
  | 'recipeSwatches'
  | 'tone'
  | 'secondaryPalette'
  | 'hue'
  | 'restoreRelevance';

export interface UseGalleryVisualFiltersOptions {
  space: PixorySpace;
  sortOrder: ImageSortOrder;
  setSortOrder: (next: ImageSortOrder) => void;
  resetKey: string;
  drawerOpen?: boolean;
  hueBucket?: ImageColorHueBucket | null;
  onClearHueBucket?: () => void;
  initialToneFilter?: ChromaticToneFilter | null;
  initialIncludeSecondaryPalette?: boolean;
  initialSimilarSeedImage?: ImageListItem | null;
  initialSimilarityMode?: VisualSimilarityMode;
  initialPaletteToneVariant?: PaletteToneVariant;
  initialRecipeSwatches?: PaletteSwatch[] | null;
  similarChipPrefix?: string;
  onToast?: (message: string) => void;
}

const SIMILARITY_MODE_LABELS: Record<VisualSimilarityMode, string> = {
  balanced: '综合',
  composition: '同构图',
  lighting: '纯光影',
  palette: '同色调',
};

function needsVisualFeatureEnrichment(asset: ImageListItem): boolean {
  if (asset.dominantHue === -2 || asset.visualFeaturesVersion === -2) {
    return false;
  }
  return (
    asset.dominantHue == null ||
    asset.dominantHue < -1 ||
    (asset.visualFeaturesVersion ?? 0) < 2
  );
}

/** Order-sensitive FNV-1a digest over ranked ID arrays so interior swaps still invalidate request keys. */
export function buildOrderedIdsKey(ids: readonly number[] | null | undefined): string {
  if (!ids || ids.length === 0) {
    return '0';
  }
  let hash = 0x811c9dc5;
  for (let i = 0; i < ids.length; i += 1) {
    hash ^= ids[i] >>> 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${ids.length}:${hash.toString(36)}`;
}

/**
 * Shared visual-search & chromatic-refinement controller across gallery screens.
 * Handles OKHSL tone filter, secondary palette recall, similarity modes, multi-color recipes,
 * seed enrichment, ranked pagination override vs "恢复同频度排序", and idle coverage status.
 */
export function useGalleryVisualFilters({
  space,
  sortOrder: _sortOrder,
  setSortOrder,
  resetKey,
  drawerOpen = false,
  hueBucket = null,
  onClearHueBucket,
  initialToneFilter = null,
  initialIncludeSecondaryPalette = false,
  initialSimilarSeedImage = null,
  initialSimilarityMode = 'balanced',
  initialPaletteToneVariant = 'similar',
  initialRecipeSwatches = null,
  similarChipPrefix = '同频 · ',
  onToast,
}: UseGalleryVisualFiltersOptions) {
  const [toneFilter, setToneFilter] = useState<ChromaticToneFilter | null>(initialToneFilter);
  const [includeSecondaryPalette, setIncludeSecondaryPalette] = useState<boolean>(
    initialIncludeSecondaryPalette,
  );
  const [similarSeedImage, setSimilarSeedImage] = useState<ImageListItem | null>(
    initialSimilarSeedImage,
  );
  const [similarityMode, setSimilarityMode] = useState<VisualSimilarityMode>(
    initialSimilarityMode,
  );
  const [paletteToneVariant, setPaletteToneVariant] = useState<PaletteToneVariant>(
    initialPaletteToneVariant,
  );
  const [recipeSwatches, setRecipeSwatches] = useState<PaletteSwatch[] | null>(
    initialRecipeSwatches && initialRecipeSwatches.length > 0 ? initialRecipeSwatches : null,
  );
  const [similarOrderMode, setSimilarOrderMode] = useState<'relevance' | 'customSort'>('relevance');
  const [coverage, setCoverage] = useState<{ totalCount: number; readyCount: number } | null>(null);

  const isMountedRef = useRef(true);
  const activeSpaceRef = useRef(space);
  activeSpaceRef.current = space;
  const lastResetKeyRef = useRef(resetKey);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Reset transient state strictly when navigation/scope key changes (preserving mount initial values)
  useEffect(() => {
    if (lastResetKeyRef.current === resetKey) {
      return;
    }
    lastResetKeyRef.current = resetKey;
    setToneFilter(initialToneFilter ?? null);
    setIncludeSecondaryPalette(Boolean(initialIncludeSecondaryPalette));
    setSimilarSeedImage(initialSimilarSeedImage ?? null);
    setSimilarityMode(initialSimilarityMode ?? 'balanced');
    setPaletteToneVariant(initialPaletteToneVariant ?? 'similar');
    setRecipeSwatches(
      initialRecipeSwatches && initialRecipeSwatches.length > 0 ? initialRecipeSwatches : null,
    );
    setSimilarOrderMode('relevance');
    setCoverage(null);
  }, [
    initialIncludeSecondaryPalette,
    initialPaletteToneVariant,
    initialRecipeSwatches,
    initialSimilarSeedImage,
    initialSimilarityMode,
    initialToneFilter,
    resetKey,
  ]);

  // Enrich initial seed asset if V82 visual features were not yet computed
  useEffect(() => {
    if (!initialSimilarSeedImage || !needsVisualFeatureEnrichment(initialSimilarSeedImage)) {
      return undefined;
    }
    let active = true;
    void ensureAssetDominantColorDetailed(space, initialSimilarSeedImage)
      .then(({ asset: enriched, failed }) => {
        if (!active || !isMountedRef.current || activeSpaceRef.current !== space) {
          return;
        }
        setSimilarSeedImage((curr) => (curr && curr.id === enriched.id ? enriched : curr));
        if (failed) {
          onToast?.('提取色彩特征失败，已按基础特征匹配');
        }
      })
      .catch(() => {
        if (active && isMountedRef.current && activeSpaceRef.current === space) {
          onToast?.('提取色彩特征失败，已按基础特征匹配');
        }
      });
    return () => {
      active = false;
    };
  }, [initialSimilarSeedImage, onToast, space]);

  const recipeTargets = useMemo<OklabWeightedTarget[]>(() => {
    if (!recipeSwatches || recipeSwatches.length === 0) {
      return [];
    }
    const out: OklabWeightedTarget[] = [];
    for (const swatch of recipeSwatches) {
      const rgb = parseHexRgb(swatch.hex);
      if (rgb) {
        const lab = srgbToOklab(rgb[0], rgb[1], rgb[2]);
        out.push({
          ...lab,
          weight: typeof swatch.weight === 'number' && swatch.weight > 0 ? swatch.weight : undefined,
        });
      }
    }
    return out;
  }, [recipeSwatches]);

  const hasRecipeQuery = recipeTargets.length > 0;
  const isRankedVisualQuery = similarSeedImage !== null || hasRecipeQuery;
  const preserveImageIdsOrder = isRankedVisualQuery && similarOrderMode === 'relevance';

  const shouldTrackCoverage =
    drawerOpen || hueBucket !== null || toneFilter !== null || isRankedVisualQuery;

  // Subscribe to sequenced visual feature coverage while visual filters or drawer are active
  useEffect(() => {
    if (!shouldTrackCoverage) {
      return undefined;
    }
    let active = true;
    let reqSeq = 0;
    const refresh = () => {
      const currentSeq = ++reqSeq;
      void getVisualFeatureCoverage(space)
        .then((next) => {
          if (
            active &&
            currentSeq === reqSeq &&
            isMountedRef.current &&
            activeSpaceRef.current === space
          ) {
            setCoverage(next);
          }
        })
        .catch(() => {});
    };
    refresh();
    const unsub = subscribeVisualFeatureCoverage(space, refresh);
    return () => {
      active = false;
      unsub();
    };
  }, [shouldTrackCoverage, space]);

  const startSimilarVisual = useCallback(
    (seed: ImageListItem) => {
      const requestSpace = space;
      setRecipeSwatches(null);
      setSimilarOrderMode('relevance');
      setSimilarSeedImage(seed);
      if (!needsVisualFeatureEnrichment(seed)) {
        return;
      }
      void ensureAssetDominantColorDetailed(requestSpace, seed)
        .then(({ asset: enrichedSeed, failed }) => {
          if (!isMountedRef.current || activeSpaceRef.current !== requestSpace) {
            return;
          }
          setSimilarSeedImage((curr) => (curr && curr.id === enrichedSeed.id ? enrichedSeed : curr));
          if (failed) {
            onToast?.('提取色彩特征失败，已按基础特征匹配');
          }
        })
        .catch(() => {
          if (isMountedRef.current && activeSpaceRef.current === requestSpace) {
            onToast?.('提取色彩特征失败，已按基础特征匹配');
          }
        });
    },
    [onToast, space],
  );

  const isRankedVisualQueryRef = useRef(isRankedVisualQuery);
  isRankedVisualQueryRef.current = isRankedVisualQuery;

  const handleChangeSortOrder = useCallback(
    (nextSort: ImageSortOrder) => {
      if (isRankedVisualQueryRef.current) {
        setSimilarOrderMode('customSort');
      }
      setSortOrder(nextSort);
    },
    [setSortOrder],
  );

  const handleChangeSimilarityMode = useCallback((mode: VisualSimilarityMode) => {
    setSimilarityMode(mode);
    setSimilarOrderMode('relevance');
  }, []);

  const handleChangePaletteToneVariant = useCallback((variant: PaletteToneVariant) => {
    setPaletteToneVariant(variant);
    setSimilarOrderMode('relevance');
  }, []);

  const toggleIncludeSecondaryPalette = useCallback(() => {
    setIncludeSecondaryPalette((prev) => !prev);
  }, []);

  const resetAllVisualFilters = useCallback(() => {
    setToneFilter(null);
    setIncludeSecondaryPalette(false);
    setSimilarSeedImage(null);
    setSimilarityMode('balanced');
    setPaletteToneVariant('similar');
    setRecipeSwatches(null);
    setSimilarOrderMode('relevance');
  }, []);

  const visualFilterLabels = useMemo(() => {
    const labels: string[] = [];
    if (toneFilter) {
      const toneLabel = CHROMATIC_TONE_OPTIONS.find((item) => item.id === toneFilter)?.label;
      if (toneLabel) labels.push(toneLabel);
    }
    if (hueBucket && includeSecondaryPalette) {
      labels.push('含主要配色');
    }
    if (similarSeedImage) {
      labels.push(
        similarityMode !== 'balanced'
          ? `${SIMILARITY_MODE_LABELS[similarityMode]}：${similarSeedImage.originalFilename}`
          : `同频：${similarSeedImage.originalFilename}`,
      );
    }
    if (recipeSwatches && recipeSwatches.length > 0) {
      labels.push(`配方 ${recipeSwatches.length} 色`);
    }
    return labels;
  }, [hueBucket, includeSecondaryPalette, recipeSwatches, similarSeedImage, similarityMode, toneFilter]);

  const visualFilterChips = useMemo<ActiveFilterChip<VisualFilterChipKey>[]>(() => {
    const chips: ActiveFilterChip<VisualFilterChipKey>[] = [];
    if (similarSeedImage) {
      chips.push({
        key: 'similarSeed',
        label: `${similarChipPrefix}${similarSeedImage.originalFilename}`,
        swatchHex: similarSeedImage.dominantHex ?? undefined,
      });
      if (similarityMode !== 'balanced') {
        chips.push({
          key: 'similarityMode',
          label: SIMILARITY_MODE_LABELS[similarityMode],
        });
      }
      if (similarityMode === 'palette' && paletteToneVariant === 'complementary') {
        chips.push({
          key: 'paletteToneVariant',
          label: '撞色 +180°',
        });
      }
    }
    if (recipeSwatches && recipeSwatches.length > 0) {
      chips.push({
        key: 'recipeSwatches',
        label: `配方 · ${recipeSwatches.map((s) => s.hex).join('+')}`,
        swatchHex: recipeSwatches[0]?.hex,
      });
    }
    if (toneFilter) {
      const toneLabel = CHROMATIC_TONE_OPTIONS.find((item) => item.id === toneFilter)?.label;
      if (toneLabel) {
        chips.push({ key: 'tone', label: toneLabel });
      }
    }
    if (hueBucket && includeSecondaryPalette) {
      chips.push({ key: 'secondaryPalette', label: '含主要配色' });
    }
    if (isRankedVisualQuery && similarOrderMode === 'customSort') {
      chips.push({
        key: 'restoreRelevance',
        label: '恢复同频度排序',
        icon: 'restore',
      });
    }
    return chips;
  }, [
    hueBucket,
    includeSecondaryPalette,
    isRankedVisualQuery,
    paletteToneVariant,
    recipeSwatches,
    similarChipPrefix,
    similarOrderMode,
    similarSeedImage,
    similarityMode,
    toneFilter,
  ]);

  const handleRemoveVisualChip = useCallback(
    (key: string): boolean => {
      if (key === 'similarSeed') {
        setSimilarSeedImage(null);
        setSimilarityMode('balanced');
        setPaletteToneVariant('similar');
        setSimilarOrderMode('relevance');
        return true;
      }
      if (key === 'similarityMode') {
        setSimilarityMode('balanced');
        setPaletteToneVariant('similar');
        setSimilarOrderMode('relevance');
        return true;
      }
      if (key === 'paletteToneVariant') {
        setPaletteToneVariant('similar');
        setSimilarOrderMode('relevance');
        return true;
      }
      if (key === 'recipeSwatches') {
        setRecipeSwatches(null);
        setSimilarOrderMode('relevance');
        return true;
      }
      if (key === 'tone') {
        setToneFilter(null);
        return true;
      }
      if (key === 'secondaryPalette') {
        setIncludeSecondaryPalette(false);
        return true;
      }
      if (key === 'hue') {
        setIncludeSecondaryPalette(false);
        onClearHueBucket?.();
        return Boolean(onClearHueBucket);
      }
      if (key === 'restoreRelevance') {
        setSimilarOrderMode('relevance');
        return true;
      }
      return false;
    },
    [onClearHueBucket],
  );

  const applyRecipeSwatches = useCallback((nextSwatches: PaletteSwatch[] | null) => {
    if (!nextSwatches || nextSwatches.length === 0) {
      setRecipeSwatches(null);
      setSimilarOrderMode('relevance');
      return;
    }
    setSimilarSeedImage(null);
    setSimilarOrderMode('relevance');
    setRecipeSwatches(nextSwatches);
  }, []);

  const clearRecipeSwatches = useCallback(() => {
    setRecipeSwatches(null);
    setSimilarOrderMode('relevance');
  }, []);

  const recipeKey = useMemo(
    () =>
      recipeSwatches
        ? recipeSwatches.map((s) => `${s.hex.toUpperCase()}:${Math.round((s.weight ?? 0) * 100)}`).join(',')
        : '',
    [recipeSwatches],
  );

  return {
    toneFilter,
    setToneFilter,
    includeSecondaryPalette,
    setIncludeSecondaryPalette,
    toggleIncludeSecondaryPalette,
    similarSeedImage,
    setSimilarSeedImage,
    similarityMode,
    setSimilarityMode: handleChangeSimilarityMode,
    paletteToneVariant,
    setPaletteToneVariant: handleChangePaletteToneVariant,
    recipeSwatches,
    setRecipeSwatches,
    applyRecipeSwatches,
    clearRecipeSwatches,
    recipeTargets,
    recipeKey,
    hasRecipeQuery,
    isRankedVisualQuery,
    similarOrderMode,
    setSimilarOrderMode,
    preserveImageIdsOrder,
    coverage,
    startSimilarVisual,
    handleChangeSortOrder,
    resetAllVisualFilters,
    visualFilterLabels,
    visualFilterChips,
    handleRemoveVisualChip,
  };
}

export interface VisualEmptyGuidanceResult {
  title: string;
  description: string;
  actionLabel: string;
  onAction: () => void;
}

/**
 * Shared contextual empty-state relaxation helper across all visual-filter gallery screens.
 * Guides users from strict visual combinations back toward broader matches before a full reset.
 */
export function resolveVisualEmptyGuidance(params: {
  hasRecipeQuery?: boolean;
  similarSeedImage?: ImageListItem | null;
  similarityMode: VisualSimilarityMode;
  hueBucket?: ImageColorHueBucket | null;
  includeSecondaryPalette?: boolean;
  toneFilter?: ChromaticToneFilter | null;
  onClearRecipe?: () => void;
  onSwitchBalancedMode?: () => void;
  onClearToneFilter?: () => void;
  onEnableSecondaryPalette?: () => void;
  fallbackTitle: string;
  fallbackDescription: string;
  fallbackActionLabel: string;
  onFallbackAction: () => void;
}): VisualEmptyGuidanceResult {
  if (params.hasRecipeQuery && params.onClearRecipe) {
    return {
      title: '未匹配到配方配色作品',
      description: '当前多色组合配方在本范围内暂未命中，可先清除配方查看更多素材。',
      actionLabel: '清除配方',
      onAction: params.onClearRecipe,
    };
  }
  if (params.similarSeedImage && params.similarityMode !== 'balanced' && params.onSwitchBalancedMode) {
    return {
      title: '该同频维度下暂无匹配作品',
      description: '当前单维度同频较严格，可切回「综合」同频模式查看更多相似画作。',
      actionLabel: '切回综合模式',
      onAction: params.onSwitchBalancedMode,
    };
  }
  if (params.hueBucket && params.toneFilter && params.onClearToneFilter) {
    return {
      title: '该色系色调下暂无匹配作品',
      description: '色相与色调叠加条件较窄，可先放宽色调限制查看该色系全部素材。',
      actionLabel: '清除色调限制',
      onAction: params.onClearToneFilter,
    };
  }
  if (params.hueBucket && !params.includeSecondaryPalette && params.onEnableSecondaryPalette) {
    return {
      title: '该主色系下暂无匹配作品',
      description: '当前仅匹配画面第一主色，开启「含主要配色」可扩大到次要主题色块。',
      actionLabel: '含主要配色',
      onAction: params.onEnableSecondaryPalette,
    };
  }
  return {
    title: params.fallbackTitle,
    description: params.fallbackDescription,
    actionLabel: params.fallbackActionLabel,
    onAction: params.onFallbackAction,
  };
}

/**
 * Surfaces an inline recovery notice when "找同频" returns only the seed image itself.
 */
export function resolveSingleSeedNotice(params: {
  similarSeedImage: ImageListItem | null;
  isLoading: boolean;
  items: readonly ImageListItem[];
  similarityMode: VisualSimilarityMode;
  onSwitchBalancedMode: () => void;
  onClearSimilarSeed: () => void;
}): { message: string; actionLabel: string; onAction: () => void } | null {
  if (
    !params.similarSeedImage ||
    params.isLoading ||
    params.items.length !== 1 ||
    params.items[0]?.id !== params.similarSeedImage.id
  ) {
    return null;
  }
  if (params.similarityMode !== 'balanced') {
    return {
      message: '除原图外暂无更多匹配，可切回「综合」同频模式查看更多',
      actionLabel: '切回综合',
      onAction: params.onSwitchBalancedMode,
    };
  }
  return {
    message: '当前范围内仅原图匹配，暂无更多同频作品',
    actionLabel: '退出同频',
    onAction: params.onClearSimilarSeed,
  };
}
