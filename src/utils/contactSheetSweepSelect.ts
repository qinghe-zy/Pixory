/**
 * Pure cone-angle sweep-selection state machine, reverse-deselect range math,
 * edge auto-scroll velocity curve, and darkroom dock action policy for
 * ContactSheetLoupeModal (WP1).
 *
 * Zero React Native runtime dependencies — 100% unit-testable in Node.
 */

export const CONTACT_SHEET_EDGE_GUARD_DP = 22;
export const CONTACT_SHEET_SWEEP_MIN_DX = 12;
/** |dx| > |dy| * 1.5 enforces <= 33.7° horizontal cone so vertical scrolling never misfires sweep */
export const CONTACT_SHEET_SWEEP_CONE_RATIO = 1.5;
/** Early vertical yield removes scroll deadzone so FlatList gets 60fps vertical scroll immediately */
export const CONTACT_SHEET_VERTICAL_YIELD_DY = 7;
export const CONTACT_SHEET_VERTICAL_YIELD_RATIO = 0.85;
export const CONTACT_SHEET_LOUPE_PICK_HOLD_MS = 400;
export const CONTACT_SHEET_LOUPE_MOVE_DEADZONE_DP = 6;
export const CONTACT_SHEET_AUTO_SCROLL_EDGE_DP = 64;
export const CONTACT_SHEET_AUTO_SCROLL_MAX_PX_PER_SEC = 520;

export type ContactSheetSweepAction = 'select' | 'deselect';
export type ContactSheetSweepGestureDecision = 'activate' | 'fail' | 'pending';

export interface ContactSheetSweepStroke {
  readonly anchorIndex: number;
  readonly strokeAction: ContactSheetSweepAction;
  /** Ordered selection snapshot captured immediately BEFORE this drag stroke began */
  readonly baseSelectedOrder: readonly number[];
  readonly baseSelectedSet: ReadonlySet<number>;
}

export interface ContactSheetSweepResult {
  /** Final ordered selected IDs preserving insertion order */
  readonly nextSelectedOrder: number[];
  /** Currently swept indices in [min(anchor, cur), max(anchor, cur)] */
  readonly activeRangeIds: ReadonlySet<number>;
  /** Items temporarily marked for deselection during a `deselect` stroke (rendered with dashed fade) */
  readonly previewDeselectIds: ReadonlySet<number>;
}

export interface ContactSheetDockCapabilities {
  readonly canGroup: boolean;
  readonly showCompare: boolean;
  readonly showStack: boolean;
  readonly showMoveIp: boolean;
  readonly showSendToAi: boolean;
  readonly showMoreMenu: boolean;
  readonly allSelectedFavorite: boolean;
  readonly singleIpId: number | null;
}

/**
 * Returns true if touch-down lies inside the left/right 22dp 35mm sprocket guard rails,
 * allowing Android system edge-back gestures to pass through uninterrupted.
 */
export function isInsideContactSheetEdgeGuard(
  localX: number,
  viewportWidth: number,
  edgeGuardDp = CONTACT_SHEET_EDGE_GUARD_DP,
): boolean {
  'worklet';
  if (!Number.isFinite(localX) || !Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return true;
  }
  const guard = Math.max(16, Math.min(28, edgeGuardDp));
  return localX < guard || localX > viewportWidth - guard;
}

/**
 * Strict cone-angle classifier (<= 33.7° from horizontal):
 * requires |dx| >= 12dp AND |dx| > |dy| * 1.5 before locking sweep selection.
 */
export function shouldActivateHorizontalSweep(dx: number, dy: number): boolean {
  'worklet';
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  return absX >= CONTACT_SHEET_SWEEP_MIN_DX && absX > absY * CONTACT_SHEET_SWEEP_CONE_RATIO;
}

/**
 * Worklet gesture arbitrator for `manualActivation(true)` sweep Pan:
 * - `'activate'`: strict <= 33.7° horizontal cone with |dx| >= 12dp -> lock sweep & block FlatList
 * - `'fail'`: early vertical/steep-diagonal yield (|dy| >= 7dp && |dy| >= |dx| * 0.85, or |dy| >= 12dp)
 *   -> immediately release FlatList for zero-lag 60fps native vertical scroll
 * - `'pending'`: micro-jitter below activation/yield thresholds
 */
export function classifySweepGestureDelta(
  dx: number,
  dy: number,
): ContactSheetSweepGestureDecision {
  'worklet';
  if (shouldActivateHorizontalSweep(dx, dy)) {
    return 'activate';
  }
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (
    absY >= CONTACT_SHEET_SWEEP_MIN_DX ||
    (absY >= CONTACT_SHEET_VERTICAL_YIELD_DY && absY >= absX * CONTACT_SHEET_VERTICAL_YIELD_RATIO)
  ) {
    return 'fail';
  }
  return 'pending';
}

/**
 * Prunes stale selected IDs after list deletions/reloads while strictly preserving insertion order.
 */
export function pruneSelectedIdsAgainstPool(
  selectedIds: readonly number[],
  validIdSet: ReadonlySet<number>,
): number[] {
  const next: number[] = [];
  for (const id of selectedIds) {
    if (validIdSet.has(id)) {
      next.push(id);
    }
  }
  return next;
}

/**
 * Starts a deterministic anchor-range sweep stroke.
 * Starting on an unselected frame activates `'select'`; starting on an already-selected frame
 * activates `'deselect'`.
 */
export function beginSweepStroke(
  orderedIds: readonly number[],
  currentSelectedOrder: readonly number[],
  anchorIndex: number,
): ContactSheetSweepStroke | null {
  if (anchorIndex < 0 || anchorIndex >= orderedIds.length) {
    return null;
  }
  const baseSet = new Set(currentSelectedOrder);
  const anchorId = orderedIds[anchorIndex];
  const strokeAction: ContactSheetSweepAction = baseSet.has(anchorId) ? 'deselect' : 'select';
  return {
    anchorIndex,
    strokeAction,
    baseSelectedOrder: [...currentSelectedOrder],
    baseSelectedSet: baseSet,
  };
}

/**
 * Computes exact selection order for a drag stroke from `stroke.anchorIndex` to `currentIndex`.
 * - Forward sweep adds items along sweep direction (`anchorIndex -> currentIndex`).
 * - Reverse drag back toward anchor restores exited items cleanly to `stroke.baseSelectedOrder`.
 * - Deselect stroke marks swept pre-selected items in `previewDeselectIds` for dashed-fade feedback.
 */
export function computeSweepResult(
  orderedIds: readonly number[],
  stroke: ContactSheetSweepStroke,
  currentIndex: number,
): ContactSheetSweepResult {
  const clampedCur = Math.max(0, Math.min(orderedIds.length - 1, currentIndex));
  const step = clampedCur >= stroke.anchorIndex ? 1 : -1;
  const sweptInDirection: number[] = [];
  const activeRangeIds = new Set<number>();

  for (let idx = stroke.anchorIndex; ; idx += step) {
    const id = orderedIds[idx];
    if (id != null) {
      sweptInDirection.push(id);
      activeRangeIds.add(id);
    }
    if (idx === clampedCur) break;
  }

  if (stroke.strokeAction === 'select') {
    const nextSelectedOrder = [...stroke.baseSelectedOrder];
    for (const id of sweptInDirection) {
      if (!stroke.baseSelectedSet.has(id)) {
        nextSelectedOrder.push(id);
      }
    }
    return {
      nextSelectedOrder,
      activeRangeIds,
      previewDeselectIds: new Set<number>(),
    };
  }

  // Deselect stroke: remove swept range from base selection while recording dashed-fade preview IDs
  const previewDeselectIds = new Set<number>();
  const nextSelectedOrder: number[] = [];
  for (const id of stroke.baseSelectedOrder) {
    if (activeRangeIds.has(id)) {
      previewDeselectIds.add(id);
    } else {
      nextSelectedOrder.push(id);
    }
  }

  return {
    nextSelectedOrder,
    activeRangeIds,
    previewDeselectIds,
  };
}

/**
 * Computes linear ramp auto-scroll speed (px/sec) when dragging near top/bottom `edgeZonePx` bounds.
 */
export function resolveContactSheetAutoScrollSpeed(
  localY: number,
  stageHeight: number,
  edgeZonePx = CONTACT_SHEET_AUTO_SCROLL_EDGE_DP,
  maxSpeedPxPerSec = CONTACT_SHEET_AUTO_SCROLL_MAX_PX_PER_SEC,
): number {
  if (!Number.isFinite(localY) || !Number.isFinite(stageHeight) || stageHeight <= edgeZonePx * 2) {
    return 0;
  }
  if (localY < edgeZonePx) {
    const ratio = Math.max(0, Math.min(1, (edgeZonePx - localY) / edgeZonePx));
    return -Math.round(ratio * maxSpeedPxPerSec);
  }
  const distBottom = stageHeight - localY;
  if (distBottom < edgeZonePx) {
    const ratio = Math.max(0, Math.min(1, (edgeZonePx - distBottom) / edgeZonePx));
    return Math.round(ratio * maxSpeedPxPerSec);
  }
  return 0;
}

/**
 * Resolves contextual action visibility for the silent-chrome 4-core-key darkroom editing dock
 * and enforces the strict privacy redline (`personal` space hides "发给 AI").
 */
export function resolveContactSheetDockCapabilities<
  T extends { id: number; ipId: number; mediaType?: string; isFavorite?: boolean },
>(
  selectedAssets: readonly T[],
  options: {
    space: 'normal' | 'personal';
    hideMoveIp?: boolean;
    hasSendToAiHandler?: boolean;
    /** Number of selected visual cards before collapsed-stack expansion (defaults to selectedAssets.length). */
    selectedCardCount?: number;
  },
): ContactSheetDockCapabilities {
  const photos = selectedAssets.filter((item) => item.mediaType !== 'video');
  const ipIds = [...new Set(selectedAssets.map((item) => item.ipId))];
  const singleIpId = ipIds.length === 1 ? ipIds[0] : null;
  const cardCount = options.selectedCardCount ?? selectedAssets.length;

  // Cross-IP selections cannot be assigned to a single-IP group (mirrors BatchImageOrganizePanel)
  const canGroup = selectedAssets.length > 0 && singleIpId != null;
  // Strictly show Compare only for 2..4 static photos; Stack for >= 2 selected cards within same IP
  const showCompare = photos.length >= 2 && photos.length <= 4;
  const showStack = cardCount >= 2 && singleIpId != null;

  const showMoveIp = !options.hideMoveIp && selectedAssets.length > 0;
  // Privacy hard guardrail: never expose direct "Send to AI" inside personal space contact sheet
  const showSendToAi =
    options.space === 'normal' && Boolean(options.hasSendToAiHandler) && selectedAssets.length > 0;
  const showMoreMenu = showMoveIp || showSendToAi;
  const allSelectedFavorite =
    selectedAssets.length > 0 && selectedAssets.every((item) => Boolean(item.isFavorite));

  return {
    canGroup,
    showCompare,
    showStack,
    showMoveIp,
    showSendToAi,
    showMoreMenu,
    allSelectedFavorite,
    singleIpId,
  };
}
