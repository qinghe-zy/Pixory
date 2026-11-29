/**
 * masonryLayout.ts
 *
 * Pure TypeScript geometry & layout helpers for Pixory's responsive masonry waterfall.
 * Handles extreme aspect ratios (0x0, 9:16 beside 16:9, 1:4 ultra-tall strips, 21:9 banners)
 * while guaranteeing strict source-order-preserving shortest-column assignment.
 */

export const MASONRY_DEFAULT_MAX_HEIGHT_RATIO = 2.0; // Allows 9:16 (1.78) without cropping; caps >1:2
export const MASONRY_MAX_WIDTH_RATIO = 2.2;
export const MASONRY_PANORAMA_SPAN_MIN_RATIO = 2.4;
export const MASONRY_MIN_CARD_HEIGHT = 112;
export const MASONRY_MIN_SHORT_EDGE_3COL = 84;
export const MASONRY_MIN_SHORT_EDGE_4COL = 68;
export const MASONRY_MIN_TILE_AREA = 6400; // Minimum visual area (dp^2) so wide tiles stay readable in dense masonry columns.
export const MASONRY_MIN_COLUMN_WIDTH = 64;

export interface MasonryInputItem {
  id: number | string;
  width: number;
  height: number;
}

export interface MasonryAspectInfo {
  /** Original width/height ratio (falls back to 1 on invalid dimensions). */
  rawRatio: number;
  /** Clamped width/height ratio used to size the thumbnail frame. */
  renderRatio: number;
  /** True when height exceeds columnWidth * maxHeightRatio (e.g., 1:3/1:4 chat strip). */
  isTallOverflow: boolean;
  /** True when ratio >= MASONRY_PANORAMA_SPAN_MIN_RATIO (e.g., 21:9/3:1 banner). */
  isUltraWide: boolean;
  /** Column span (2 only when allowPanoramaSpan is enabled on ultra-wide banners). */
  span: number;
  /** Computed pixel width for the thumbnail container (when columnWidth is given). */
  cardWidth: number;
  /** Computed pixel height for the thumbnail image area (when columnWidth is given). */
  imageHeight: number;
}

export interface MasonryEstimatePlacement {
  id: number | string;
  index: number;
  column: number;
  span: number;
  x: number;
  y: number;
  width: number;
  height: number;
  isTallOverflow: boolean;
}

export interface MasonryLayoutOptions {
  containerWidth: number;
  columns: number;
  gap: number;
  rowGap?: number;
  horizontalPadding: number;
  maxHeightRatio?: number;
  allowPanoramaSpan?: boolean;
  extraBottomHeight?: (item: MasonryInputItem, index: number) => number;
}

export function resolveMasonryAspectInfo(
  width: number,
  height: number,
  options: {
    columnWidth?: number;
    gap?: number;
    columns?: number;
    maxHeightRatio?: number;
    allowPanoramaSpan?: boolean;
  } = {},
): MasonryAspectInfo {
  const {
    columnWidth = 176,
    gap = 8,
    columns = 2,
    maxHeightRatio = MASONRY_DEFAULT_MAX_HEIGHT_RATIO,
    allowPanoramaSpan = false,
  } = options;

  const valid = Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0;
  const rawRatio = valid ? width / height : 1;
  const minRatio = 1 / Math.max(1, maxHeightRatio);
  const isTallOverflow = rawRatio < Math.min(minRatio - 0.001, 0.5);
  const isUltraWide = rawRatio >= MASONRY_PANORAMA_SPAN_MIN_RATIO;
  const span = allowPanoramaSpan && columns >= 2 && isUltraWide ? 2 : 1;
  const safeColumnWidth = Math.max(MASONRY_MIN_COLUMN_WIDTH, columnWidth);
  const cardWidth = span === 2 ? Math.round(safeColumnWidth * 2 + gap) : Math.round(safeColumnWidth);
  const tierShortEdgeFloor =
    columns <= 2
      ? Math.max(MASONRY_MIN_CARD_HEIGHT, Math.round(cardWidth * 0.62))
      : columns === 3
        ? Math.max(MASONRY_MIN_SHORT_EDGE_3COL, Math.round(cardWidth * 0.72))
        : Math.max(MASONRY_MIN_SHORT_EDGE_4COL, Math.round(cardWidth * 0.76));
  const areaFloorHeight = Math.ceil(MASONRY_MIN_TILE_AREA / Math.max(1, cardWidth));
  const landscapeHeightCap = rawRatio > 1.08 ? Math.max(MASONRY_MIN_SHORT_EDGE_4COL, Math.floor(cardWidth * 0.92)) : Number.POSITIVE_INFINITY;
  const effectiveMinHeight = Math.min(landscapeHeightCap, Math.max(tierShortEdgeFloor, areaFloorHeight));

  if (span === 2) {
    const spanRatio = Math.min(3.2, Math.max(1.8, rawRatio));
    const imageHeight = Math.max(MASONRY_MIN_CARD_HEIGHT, Math.round(cardWidth / spanRatio));
    return {
      rawRatio,
      renderRatio: cardWidth / imageHeight,
      isTallOverflow: false,
      isUltraWide: true,
      span: 2,
      cardWidth,
      imageHeight,
    };
  }

  const clampedRatio = Math.max(minRatio, Math.min(MASONRY_MAX_WIDTH_RATIO, rawRatio));
  const rawHeight = Math.round(cardWidth / clampedRatio);
  const imageHeight = Math.max(effectiveMinHeight, rawHeight);

  return {
    rawRatio,
    renderRatio: cardWidth / imageHeight,
    isTallOverflow,
    isUltraWide,
    span: 1,
    cardWidth,
    imageHeight,
  };
}

export function getMasonryItemType(width: number, height: number, maxHeightRatio = MASONRY_DEFAULT_MAX_HEIGHT_RATIO): string {
  const info = resolveMasonryAspectInfo(width, height, { maxHeightRatio, allowPanoramaSpan: true });
  if (info.isUltraWide) return 'panorama';
  if (info.isTallOverflow) return 'tall-overflow';
  if (info.renderRatio < 0.72) return 'portrait-tall';
  if (info.renderRatio < 0.92) return 'portrait';
  if (info.renderRatio <= 1.12) return 'square';
  return 'landscape';
}

/**
 * Deterministic order-preserving shortest-column layout estimator.
 * Iterates items 0..N-1 in strict input order without ever reordering the underlying data array.
 */
export function computeMasonryEstimates(
  items: readonly MasonryInputItem[],
  options: MasonryLayoutOptions,
): { placements: MasonryEstimatePlacement[]; totalHeight: number; columnWidth: number } {
  const {
    containerWidth,
    columns,
    gap,
    rowGap,
    horizontalPadding,
    maxHeightRatio = MASONRY_DEFAULT_MAX_HEIGHT_RATIO,
    allowPanoramaSpan = false,
    extraBottomHeight,
  } = options;
  const verticalGap = rowGap ?? gap;

  const safeCols = Math.max(1, Math.floor(columns));
  if (containerWidth <= 0 || items.length === 0) {
    return { placements: [], totalHeight: 0, columnWidth: 0 };
  }

  const usableWidth = Math.max(1, containerWidth - horizontalPadding * 2);
  const columnWidth = (usableWidth - gap * Math.max(0, safeCols - 1)) / safeCols;
  const colHeights = new Array<number>(safeCols).fill(0);
  const placements: MasonryEstimatePlacement[] = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const aspect = resolveMasonryAspectInfo(item.width, item.height, {
      columnWidth,
      gap,
      columns: safeCols,
      maxHeightRatio,
      allowPanoramaSpan,
    });
    const footerH = extraBottomHeight ? Math.max(0, extraBottomHeight(item, i)) : 0;
    const totalCardHeight = aspect.imageHeight + footerH;

    if (aspect.span >= 2 && safeCols >= 2) {
      const top = Math.max(...colHeights);
      placements.push({
        id: item.id,
        index: i,
        column: 0,
        span: safeCols,
        x: horizontalPadding,
        y: top,
        width: Math.round(usableWidth),
        height: totalCardHeight,
        isTallOverflow: aspect.isTallOverflow,
      });
      const nextY = top + totalCardHeight + verticalGap;
      for (let c = 0; c < safeCols; c++) {
        colHeights[c] = nextY;
      }
      continue;
    }

    let shortestCol = 0;
    for (let c = 1; c < safeCols; c++) {
      if (colHeights[c] < colHeights[shortestCol]) {
        shortestCol = c;
      }
    }

    const top = colHeights[shortestCol];
    const x = horizontalPadding + shortestCol * (columnWidth + gap);
    placements.push({
      id: item.id,
      index: i,
      column: shortestCol,
      span: 1,
      x: Math.round(x),
      y: top,
      width: Math.round(columnWidth),
      height: totalCardHeight,
      isTallOverflow: aspect.isTallOverflow,
    });
    colHeights[shortestCol] = top + totalCardHeight + verticalGap;
  }

  const maxColHeight = colHeights.length > 0 ? Math.max(...colHeights) : 0;
  return {
    placements,
    totalHeight: Math.max(0, maxColHeight - (items.length > 0 ? verticalGap : 0)),
    columnWidth,
  };
}
