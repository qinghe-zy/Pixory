export type AssetListViewMode = 'masonry' | 'justified' | 'grid' | 'detail';
export type AssetCardPresentationMode = 'pure' | 'annotated';

export type MasonryDensityTier = 2 | 3 | 4;
export type JustifiedDensityTier = 210 | 150 | 105;
export type GridDensityTier = 2 | 3 | 4 | 5;

export interface GalleryDensityState {
  masonry: MasonryDensityTier;
  justified: JustifiedDensityTier;
  grid: GridDensityTier;
}

export interface GalleryDensityTokens {
  columns: number;
  targetHeight?: number;
  gap: number;
  rowGap: number;
  horizontalPadding: number;
  borderRadius: number;
  maxHeightRatio: number;
  showSecondaryBadges: boolean;
  showNoteIndicator: boolean;
  allowPanoramaSpan: boolean;
  allowAnnotationFooter: boolean;
}

export const DEFAULT_GALLERY_DENSITY_STATE: GalleryDensityState = {
  masonry: 2,
  justified: 150,
  grid: 3,
};

export const MASONRY_DENSITY_TIERS: readonly MasonryDensityTier[] = [2, 3, 4];
export const JUSTIFIED_DENSITY_TIERS: readonly JustifiedDensityTier[] = [210, 150, 105];
export const GRID_DENSITY_TIERS: readonly GridDensityTier[] = [2, 3, 4, 5];

export function normalizeAssetListViewMode(value: string | null | undefined): AssetListViewMode {
  if (value === 'detail' || value === 'grid' || value === 'justified' || value === 'masonry') {
    return value;
  }
  return 'masonry';
}

export function normalizeGalleryDensityState(
  raw: Partial<Record<keyof GalleryDensityState, unknown>> | null | undefined,
): GalleryDensityState {
  const masonry = MASONRY_DENSITY_TIERS.includes(raw?.masonry as MasonryDensityTier)
    ? (raw?.masonry as MasonryDensityTier)
    : DEFAULT_GALLERY_DENSITY_STATE.masonry;
  const justified = JUSTIFIED_DENSITY_TIERS.includes(raw?.justified as JustifiedDensityTier)
    ? (raw?.justified as JustifiedDensityTier)
    : DEFAULT_GALLERY_DENSITY_STATE.justified;
  const grid = GRID_DENSITY_TIERS.includes(raw?.grid as GridDensityTier)
    ? (raw?.grid as GridDensityTier)
    : DEFAULT_GALLERY_DENSITY_STATE.grid;
  return { masonry, justified, grid };
}

export function normalizeCardPresentationMode(value: string | null | undefined): AssetCardPresentationMode {
  return value === 'annotated' ? 'annotated' : 'pure';
}

export function getDensityTierLabel(viewMode: AssetListViewMode, state: GalleryDensityState): string {
  if (viewMode === 'masonry') {
    return `${state.masonry} 列瀑布流`;
  }
  if (viewMode === 'justified') {
    if (state.justified >= 200) return '宽松行高';
    if (state.justified <= 115) return '紧凑行高';
    return '标准自适应';
  }
  if (viewMode === 'grid') {
    return `${state.grid} 列宫格`;
  }
  return '详细列表';
}

/**
 * Step density tier on pinch:
 * - 'in' (pinching fingers together) moves toward denser / smaller tiles.
 * - 'out' (spreading fingers apart) moves toward sparser / larger tiles.
 */
export function stepDensityTier(
  viewMode: AssetListViewMode,
  currentState: GalleryDensityState,
  direction: 'in' | 'out',
): { nextState: GalleryDensityState; changed: boolean; label: string | null } {
  if (viewMode === 'detail') {
    return { nextState: currentState, changed: false, label: null };
  }

  const stepDelta = direction === 'in' ? 1 : -1;

  if (viewMode === 'masonry') {
    const idx = MASONRY_DENSITY_TIERS.indexOf(currentState.masonry);
    const nextIdx = clampIndex(idx + stepDelta, MASONRY_DENSITY_TIERS.length);
    if (nextIdx === idx) {
      return { nextState: currentState, changed: false, label: null };
    }
    const nextState: GalleryDensityState = { ...currentState, masonry: MASONRY_DENSITY_TIERS[nextIdx] };
    return { nextState, changed: true, label: getDensityTierLabel('masonry', nextState) };
  }

  if (viewMode === 'justified') {
    const idx = JUSTIFIED_DENSITY_TIERS.indexOf(currentState.justified);
    const nextIdx = clampIndex(idx + stepDelta, JUSTIFIED_DENSITY_TIERS.length);
    if (nextIdx === idx) {
      return { nextState: currentState, changed: false, label: null };
    }
    const nextState: GalleryDensityState = { ...currentState, justified: JUSTIFIED_DENSITY_TIERS[nextIdx] };
    return { nextState, changed: true, label: getDensityTierLabel('justified', nextState) };
  }

  const idx = GRID_DENSITY_TIERS.indexOf(currentState.grid);
  const nextIdx = clampIndex(idx + stepDelta, GRID_DENSITY_TIERS.length);
  if (nextIdx === idx) {
    return { nextState: currentState, changed: false, label: null };
  }
  const nextState: GalleryDensityState = { ...currentState, grid: GRID_DENSITY_TIERS[nextIdx] };
  return { nextState, changed: true, label: getDensityTierLabel('grid', nextState) };
}

export function getDensityVisualTokens(
  viewMode: AssetListViewMode,
  densityState: GalleryDensityState,
): GalleryDensityTokens {
  if (viewMode === 'masonry') {
    const cols = densityState.masonry;
    if (cols === 2) {
      return {
        columns: 2,
        gap: 1,
        rowGap: 1,
        horizontalPadding: 0,
        borderRadius: 0,
        maxHeightRatio: 2.0,
        showSecondaryBadges: true,
        showNoteIndicator: true,
        allowPanoramaSpan: true,
        allowAnnotationFooter: true,
      };
    }
    if (cols === 3) {
      return {
        columns: 3,
        gap: 1,
        rowGap: 1,
        horizontalPadding: 0,
        borderRadius: 0,
        maxHeightRatio: 1.75,
        showSecondaryBadges: true,
        showNoteIndicator: true,
        allowPanoramaSpan: false,
        allowAnnotationFooter: false,
      };
    }
    return {
      columns: 4,
      gap: 1,
      rowGap: 1,
      horizontalPadding: 0,
      borderRadius: 0,
      maxHeightRatio: 1.4,
      showSecondaryBadges: false,
      showNoteIndicator: false,
      allowPanoramaSpan: false,
      allowAnnotationFooter: false,
    };
  }

  if (viewMode === 'justified') {
    const targetHeight = densityState.justified;
    const compact = targetHeight <= 115;
    return {
      columns: 1,
      targetHeight,
      gap: 0,
      rowGap: 0,
      horizontalPadding: 0,
      borderRadius: 0,
      maxHeightRatio: 1.6,
      showSecondaryBadges: !compact,
      showNoteIndicator: !compact,
      allowPanoramaSpan: false,
      allowAnnotationFooter: false,
    };
  }

  if (viewMode === 'grid') {
    const cols = densityState.grid;
    if (cols === 2) {
      return {
        columns: 2,
        gap: 0,
        rowGap: 0,
        horizontalPadding: 0,
        borderRadius: 0,
        maxHeightRatio: 1,
        showSecondaryBadges: true,
        showNoteIndicator: true,
        allowPanoramaSpan: false,
        allowAnnotationFooter: false,
      };
    }
    if (cols === 3) {
      return {
        columns: 3,
        gap: 0,
        rowGap: 0,
        horizontalPadding: 0,
        borderRadius: 0,
        maxHeightRatio: 1,
        showSecondaryBadges: true,
        showNoteIndicator: true,
        allowPanoramaSpan: false,
        allowAnnotationFooter: false,
      };
    }
    return {
      columns: cols,
      gap: 0,
      rowGap: 0,
      horizontalPadding: 0,
      borderRadius: 0,
      maxHeightRatio: 1,
      showSecondaryBadges: false,
      showNoteIndicator: false,
      allowPanoramaSpan: false,
      allowAnnotationFooter: false,
    };
  }

  return {
    columns: 1,
    gap: 12,
    rowGap: 12,
    horizontalPadding: 16,
    borderRadius: 12,
    maxHeightRatio: 1,
    showSecondaryBadges: true,
    showNoteIndicator: true,
    allowPanoramaSpan: false,
    allowAnnotationFooter: false,
  };
}

function clampIndex(index: number, length: number): number {
  return Math.max(0, Math.min(length - 1, index));
}
