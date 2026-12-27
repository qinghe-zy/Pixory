/**
 * Pure geometry and O(1) hit-testing helpers for the 35mm Optical Loupe Contact Sheet.
 * Designed to run both in JS tests and UI-thread Reanimated worklets with zero per-cell
 * `measureInWindow` overhead.
 */

export type ContactSheetColumns = 4 | 5;
export type ContactSheetLoupeZoom = 1 | 2;

export interface ContactSheetMetrics {
  columns: ContactSheetColumns;
  viewportWidth: number;
  horizontalPadding: number;
  gap: number;
  rowGap: number;
  labelHeight: number;
  cellWidth: number;
  cellHeight: number;
  rowHeight: number;
  topPadding: number;
}

export interface LoupeFramePosition {
  left: number;
  top: number;
  flippedBelow: boolean;
}

export const CONTACT_SHEET_LABEL_HEIGHT = 16;
export const CONTACT_SHEET_GAP = 4;
export const CONTACT_SHEET_ROW_GAP = 6;
/** 22dp natural 35mm film sprocket margin doubles as Android edge-back gesture guard */
export const CONTACT_SHEET_HORIZONTAL_PADDING = 22;
export const CONTACT_SHEET_TOP_PADDING = 8;

export function buildContactSheetMetrics(
  viewportWidth: number,
  columns: ContactSheetColumns,
): ContactSheetMetrics {
  const safeWidth = Math.max(200, viewportWidth);
  const horizontalPadding = CONTACT_SHEET_HORIZONTAL_PADDING;
  const gap = CONTACT_SHEET_GAP;
  const rowGap = CONTACT_SHEET_ROW_GAP;
  const labelHeight = CONTACT_SHEET_LABEL_HEIGHT;
  const innerWidth = safeWidth - horizontalPadding * 2 - gap * (columns - 1);
  const cellWidth = Math.max(40, Math.floor(innerWidth / columns));
  const cellHeight = cellWidth + labelHeight;
  const rowHeight = cellHeight + rowGap;

  return {
    columns,
    viewportWidth: safeWidth,
    horizontalPadding,
    gap,
    rowGap,
    labelHeight,
    cellWidth,
    cellHeight,
    rowHeight,
    topPadding: CONTACT_SHEET_TOP_PADDING,
  };
}

/**
 * Maps a touch point `(localX, localY)` relative to the contact sheet list container
 * plus current `scrollOffsetY` directly to an item index in O(1).
 */
export function resolveContactSheetIndexAtPoint(
  localX: number,
  localY: number,
  scrollOffsetY: number,
  itemCount: number,
  metrics: ContactSheetMetrics,
): number | null {
  'worklet';
  if (itemCount <= 0) {
    return null;
  }
  const contentY = localY + Math.max(0, scrollOffsetY) - metrics.topPadding;
  if (contentY < 0) {
    return null;
  }
  const row = Math.floor(contentY / metrics.rowHeight);
  const yInRow = contentY - row * metrics.rowHeight;
  if (yInRow > metrics.cellHeight) {
    return null;
  }

  const contentX = localX - metrics.horizontalPadding;
  const totalGridWidth =
    metrics.columns * metrics.cellWidth + (metrics.columns - 1) * metrics.gap;
  if (contentX < 0 || contentX > totalGridWidth) {
    return null;
  }
  const strideX = metrics.cellWidth + metrics.gap;
  const col = Math.min(metrics.columns - 1, Math.max(0, Math.floor(contentX / strideX)));
  const index = row * metrics.columns + col;
  if (index < 0 || index >= itemCount) {
    return null;
  }
  return index;
}

/**
 * Positions the floating optical loupe lens intelligently above the fingertip,
 * flipping smoothly below the fingertip when near the top safe area so the finger
 * never obscures the artwork.
 */
export function resolveLoupeFramePosition(
  fingerX: number,
  fingerY: number,
  viewportWidth: number,
  viewportHeight: number,
  topSafeBound: number,
  bottomSafeBound: number,
  loupeWidth: number,
  loupeHeight: number,
  fingerClearance = 56,
): LoupeFramePosition {
  'worklet';
  const margin = 12;
  const minLeft = margin;
  const maxLeft = Math.max(minLeft, viewportWidth - loupeWidth - margin);
  const rawLeft = fingerX - loupeWidth / 2;
  const left = Math.max(minLeft, Math.min(maxLeft, rawLeft));

  const preferredTop = fingerY - loupeHeight - fingerClearance;
  const minTop = topSafeBound + 8;
  const maxTop = Math.max(minTop, viewportHeight - bottomSafeBound - loupeHeight - 8);

  if (preferredTop >= minTop) {
    return {
      left,
      top: Math.min(maxTop, preferredTop),
      flippedBelow: false,
    };
  }

  const belowTop = fingerY + fingerClearance;
  return {
    left,
    top: Math.max(minTop, Math.min(maxTop, belowTop)),
    flippedBelow: true,
  };
}

/**
 * Formats 0-based index into classic 35mm contact sheet frame numbering (`01A` .. `36A`, `37A`...).
 */
export function formatFilmFrameCode(index: number): string {
  const safe = Math.max(0, Math.floor(index)) + 1;
  return `${String(safe).padStart(2, '0')}A`;
}
