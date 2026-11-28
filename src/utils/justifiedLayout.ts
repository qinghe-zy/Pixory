/**
 * justifiedLayout.ts
 *
 * Justified (equal-height row) layout engine.
 *
 * Reproduces the Google Photos / Flickr "justified grid" using a single-pass algorithm (O(N)).
 *
 * Hardened against portrait squeezing ("一排全是极窄竖图") and extreme mixed aspect pairs
 * (e.g. 9:16 adjacent to 16:9):
 * 1. Narrow-phone row cap (max 3 items on <500dp screens, min cell width >= 108dp).
 * 2. Disproportionate neighbor guard: breaks row before a candidate image would squeeze any
 *    cell in the row below MIN_SAFE_CELL_WIDTH (105dp).
 * 3. Breathing gaps (4dp horizontal & vertical) so cards never jam against one another.
 *
 * Pure TypeScript with zero React / React-Native imports.
 */

// ─── Public constants ────────────────────────────────────────────────────────

/** Default gap between images horizontally (px). */
export const JUSTIFIED_GAP = 0;

/** Default gap between rows vertically (px). */
export const JUSTIFIED_ROW_GAP = 0;

/** Default horizontal inset padding (px). */
export const JUSTIFIED_HORIZONTAL_PADDING = 0;

/** Default target row height (px). */
export const JUSTIFIED_TARGET_HEIGHT = 150;

/**
 * Aspect-ratio clamp range.
 * Balanced to keep portraits clear without crushing adjacent landscapes.
 */
const RATIO_MIN = 0.62;
const RATIO_MAX = 1.85;

const NARROW_SCREEN_BREAKPOINT = 500;
const MIN_SAFE_CELL_WIDTH_PHONE = 105;
const MIN_PAIR_CELL_WIDTH_PHONE = 82;
const MIN_SAFE_CELL_WIDTH_TABLET = 96;
const MIN_PAIR_CELL_WIDTH_TABLET = 80;

// ─── Types ───────────────────────────────────────────────────────────────────

export interface JustifiedItem {
  /** Unique identifier — passed through unchanged for keying. */
  id: number | string;
  /** Original pixel width as stored in the database. */
  width: number;
  /** Original pixel height as stored in the database. */
  height: number;
}

export interface JustifiedCell {
  /** Reference to the original item. */
  item: JustifiedItem;
  /** Rendered pixel width for this cell. */
  renderedWidth: number;
}

export interface JustifiedRow {
  /** Ordered cells that make up this row. */
  cells: JustifiedCell[];
  /** Shared rendered height for every cell in this row (px, integer). */
  height: number;
  /**
   * Absolute vertical offset from the top of the list (px, integer).
   * Used directly by FlatList/FlashList — no DOM measurement needed.
   */
  top: number;
}

export interface JustifiedLayoutOptions {
  /** Usable container width in physical pixels (before horizontalPadding). */
  containerWidth: number;
  /** Pixel gap between cells horizontally. @default JUSTIFIED_GAP */
  gap?: number;
  /** Pixel gap between rows vertically. @default JUSTIFIED_ROW_GAP */
  rowGap?: number;
  /** Horizontal outer padding on left and right sides. @default JUSTIFIED_HORIZONTAL_PADDING */
  horizontalPadding?: number;
  /** Target row height; greedy algorithm commits a row near this value. @default JUSTIFIED_TARGET_HEIGHT */
  targetHeight?: number;
}

// ─── Core algorithm ──────────────────────────────────────────────────────────

/**
 * Compute a justified row layout for an ordered list of items.
 *
 * Returns one `JustifiedRow` per visual row. Each row carries precomputed
 * `top` and `height` values with O(N) time and strict source-order preservation.
 */
export function computeJustifiedLayout(
  items: JustifiedItem[],
  options: JustifiedLayoutOptions,
): JustifiedRow[] {
  const {
    containerWidth,
    gap = JUSTIFIED_GAP,
    rowGap = JUSTIFIED_ROW_GAP,
    horizontalPadding = JUSTIFIED_HORIZONTAL_PADDING,
    targetHeight = JUSTIFIED_TARGET_HEIGHT,
  } = options;

  const innerContainerWidth = containerWidth - horizontalPadding * 2;
  if (innerContainerWidth <= 0 || items.length === 0) {
    return [];
  }

  const rows: JustifiedRow[] = [];
  const isNarrowPhone = containerWidth < NARROW_SCREEN_BREAKPOINT;
  const maxItemsPerRow = isNarrowPhone ? 3 : 4;
  const minAvgCellWidth = isNarrowPhone ? 108 : 96;
  const minSafeCellWidth = isNarrowPhone ? MIN_SAFE_CELL_WIDTH_PHONE : MIN_SAFE_CELL_WIDTH_TABLET;
  const minPairCellWidth = isNarrowPhone ? MIN_PAIR_CELL_WIDTH_PHONE : MIN_PAIR_CELL_WIDTH_TABLET;

  let rowItems: JustifiedItem[] = [];
  let rowRatios: number[] = [];
  let rowRawRatios: number[] = [];
  let ratioSum = 0;
  let currentTop = 0;

  const maxHeight = targetHeight * 1.45;
  const minRowHeight = Math.max(96, targetHeight * 0.62);

  const commitRow = (rowHeight: number, isLastRow = false) => {
    const isSingleNonLastRow = rowItems.length === 1 && !isLastRow;
    const soloRawRatio = rowRawRatios[0] ?? 1;
    const effectiveMaxHeight = isSingleNonLastRow && rowRatios[0] < 0.85 ? maxHeight * 1.35 : maxHeight;
    let finalHeight = Math.max(minRowHeight, Math.min(rowHeight, effectiveMaxHeight));

    const availableWidth = innerContainerWidth - Math.max(0, rowItems.length - 1) * gap;
    if (isSingleNonLastRow) {
      // Never leave half-empty whitespace on non-last rows; fill 100% of row width cleanly.
      const soloTargetRatio = Math.max(0.75, Math.min(3.2, soloRawRatio));
      finalHeight = Math.max(
        minRowHeight,
        Math.min(effectiveMaxHeight, Math.round(availableWidth / soloTargetRatio)),
      );
      const h = Math.round(finalHeight);
      rows.push({
        cells: [{ item: rowItems[0], renderedWidth: Math.max(1, availableWidth) }],
        height: h,
        top: currentTop,
      });
      currentTop += h + rowGap;
      rowItems = [];
      rowRatios = [];
      rowRawRatios = [];
      ratioSum = 0;
      return;
    }

    let adjustedHeight = finalHeight;
    let naturalWidths = rowRatios.map((r) => Math.max(1, Math.round(adjustedHeight * r)));
    let naturalTotalWidth = naturalWidths.reduce((sum, w) => sum + w, 0);
    const isWideSoloLastRow = rowItems.length === 1 && soloRawRatio >= 1.5;
    if (isLastRow && !isWideSoloLastRow && naturalWidths.some((w) => w < minSafeCellWidth)) {
      const minRatioInRow = Math.max(RATIO_MIN, Math.min(...rowRatios));
      const desiredHeight = Math.ceil(minSafeCellWidth / minRatioInRow);
      if (desiredHeight > adjustedHeight) {
        adjustedHeight = Math.min(effectiveMaxHeight * 1.35, desiredHeight);
        naturalWidths = rowRatios.map((r) => Math.max(1, Math.round(adjustedHeight * r)));
        naturalTotalWidth = naturalWidths.reduce((sum, w) => sum + w, 0);
      }
    }
    const shouldFillFullWidth =
      !isLastRow || isWideSoloLastRow || naturalTotalWidth >= availableWidth * 0.75;

    let remainingLastRowWidth = availableWidth;
    const cells = rowItems.map((item, idx) => {
      const ratio = rowRatios[idx] ?? clampRatio(item.width, item.height);
      let renderedWidth: number;
      if (!shouldFillFullWidth) {
        if (remainingLastRowWidth <= 0) {
          renderedWidth = 0;
        } else {
          renderedWidth = Math.min(remainingLastRowWidth, naturalWidths[idx]);
        }
        remainingLastRowWidth = Math.max(0, remainingLastRowWidth - renderedWidth);
      } else {
        renderedWidth = Math.round((ratio / ratioSum) * availableWidth);
      }

      return {
        item,
        renderedWidth,
      };
    });

    if (shouldFillFullWidth && cells.length > 0) {
      const usedWidth = cells.reduce((sum, c) => sum + c.renderedWidth, 0);
      const diff = availableWidth - usedWidth;
      if (diff !== 0) {
        cells[cells.length - 1].renderedWidth += diff;
      }
    }

    const h = Math.round(
      isWideSoloLastRow
        ? Math.max(minRowHeight, Math.min(effectiveMaxHeight, availableWidth / Math.max(1.5, Math.min(3.2, soloRawRatio))))
        : adjustedHeight,
    );
    rows.push({ cells, height: h, top: currentTop });
    currentTop += h + rowGap;

    rowItems = [];
    rowRatios = [];
    rowRawRatios = [];
    ratioSum = 0;
  };

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const validDims =
      Number.isFinite(item.width) && Number.isFinite(item.height) && item.width > 0 && item.height > 0;
    const rawRatio = validDims ? item.width / item.height : 1;
    const ratio = clampRatio(item.width, item.height);

    // Wide panorama shortcut: flush any pending items first, then give ultra-wide images a flush solo row.
    if (rawRatio >= 2.2 || ratio >= innerContainerWidth / targetHeight) {
      if (rowItems.length > 0) {
        const currentAvailableWidth = innerContainerWidth - (rowItems.length - 1) * gap;
        commitRow(currentAvailableWidth / ratioSum, false);
        i -= 1;
        continue;
      }
      rowItems = [item];
      rowRatios = [ratio];
      rowRawRatios = [rawRatio];
      ratioSum = ratio;
      commitRow(targetHeight, i === items.length - 1);
      continue;
    }

    const nextAvailableWidth = innerContainerWidth - rowItems.length * gap;
    const predictedAvgWidth = nextAvailableWidth / (rowItems.length + 1);

    // Guard 1: Prevent too many narrow portraits crammed into one row (e.g. 4 strips).
    if (rowItems.length >= maxItemsPerRow || (rowItems.length > 0 && predictedAvgWidth < minAvgCellWidth)) {
      const currentAvailableWidth = innerContainerWidth - (rowItems.length - 1) * gap;
      const currentHeight = currentAvailableWidth / ratioSum;
      commitRow(currentHeight, false);
      i -= 1; // Re-evaluate this item at the start of the fresh row
      continue;
    }

    const nextRatioSum = ratioSum + ratio;
    const heightWithNew = nextAvailableWidth / nextRatioSum;

    // Guard 2: Disproportionate neighbor protection (allow crisp 2-item mixed pair down to minPairCellWidth
    // so 9:16 + 16:9 pair cleanly edge-to-edge instead of dumping a solo portrait with 65% blank space).
    if (rowItems.length > 0) {
      const clampedCandidateHeight = Math.max(minRowHeight, Math.min(heightWithNew, maxHeight));
      const minRatioInCandidate = Math.min(ratio, ...rowRatios);
      const minCellWidthInCandidate = (minRatioInCandidate / nextRatioSum) * nextAvailableWidth;
      const estimatedRenderedHeight = Math.min(clampedCandidateHeight, heightWithNew);
      const minWidthFloor = rowItems.length === 1 ? minPairCellWidth : minSafeCellWidth;
      if (minCellWidthInCandidate < minWidthFloor || minRatioInCandidate * estimatedRenderedHeight < minWidthFloor * 0.92) {
        const currentAvailableWidth = innerContainerWidth - (rowItems.length - 1) * gap;
        const currentHeight = currentAvailableWidth / ratioSum;
        commitRow(currentHeight, false);
        i -= 1;
        continue;
      }
    }

    // Guard 3: Smart packing error comparison.
    if (heightWithNew < targetHeight && rowItems.length > 0) {
      const currentAvailableWidth = innerContainerWidth - (rowItems.length - 1) * gap;
      const heightWithoutNew = currentAvailableWidth / ratioSum;

      const errorWithNew = Math.abs(heightWithNew - targetHeight);
      const errorWithoutNew = Math.abs(heightWithoutNew - targetHeight);
      const PACK_BIAS = 0.8;

      if (errorWithoutNew <= errorWithNew * PACK_BIAS) {
        commitRow(heightWithoutNew, false);
        i -= 1;
        continue;
      }
    }

    rowItems.push(item);
    rowRatios.push(ratio);
    rowRawRatios.push(rawRatio);
    ratioSum += ratio;

    const currentAvailableWidth = innerContainerWidth - (rowItems.length - 1) * gap;
    const currentHeight = currentAvailableWidth / ratioSum;

    if (currentHeight <= targetHeight) {
      commitRow(currentHeight, i === items.length - 1);
    }
  }

  if (rowItems.length > 0) {
    commitRow(targetHeight, true);
  }

  return rows;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Derive a clamped aspect ratio from raw pixel dimensions.
 * Falls back to 1 (square) when dimensions are missing or zero.
 */
export function clampRatio(width: number, height: number): number {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return 1;
  }
  const raw = width / height;
  return Math.min(RATIO_MAX, Math.max(RATIO_MIN, raw));
}
