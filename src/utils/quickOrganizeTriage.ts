/**
 * Pure triage gesture thresholds, upward-action preview resolver, 30-step undo stack,
 * quick-group shortcut selector, and incremental inbox banner gate for QuickOrganizeScreen (WP2).
 *
 * Zero React Native runtime dependencies — 100% unit-testable in Node.
 */

import type { BatchUndoSnapshot } from '../services/batchUndoService';

export const TRIAGE_SWIPE_X_THRESHOLD = 88;
export const TRIAGE_SWIPE_UP_THRESHOLD = -84;
export const TRIAGE_VELOCITY_THRESHOLD = 520;
export const TRIAGE_UNDO_STACK_LIMIT = 30;
export const TRIAGE_QUICK_GROUP_MAX = 3;
export const TRIAGE_EDGE_BACK_GUARD_DP = 20;

export type TriageSwipeDecision = 'favorite' | 'skip' | 'apply-last-or-group' | 'none';

export type TriageLastAction =
  | { type: 'group'; groupId: number; ipId: number; label: string }
  | { type: 'tags'; tags: string[]; label: string }
  | { type: 'favorite'; label: string };

export type TriageUndoEntry =
  | { kind: 'skip'; imageId: number; previousIndex: number }
  | {
      kind: 'favorite';
      imageId: number;
      previousFavorite: boolean;
      previousIndex: number;
      undoSnapshot?: BatchUndoSnapshot;
    }
  | {
      kind: 'group';
      imageId: number;
      groupId: number;
      groupName: string;
      previousIndex: number;
      undoSnapshot?: BatchUndoSnapshot;
    }
  | {
      kind: 'tags';
      imageId: number;
      label: string;
      previousIndex: number;
      undoSnapshot?: BatchUndoSnapshot;
    }
  | {
      kind: 'trash';
      imageId: number;
      previousIndex: number;
      undoSnapshot?: BatchUndoSnapshot;
    };

/**
 * Classifies card drag release into safe triage decisions:
 * - Right swipe -> favorite + advance (NEVER trash!)
 * - Left swipe -> skip to next (non-destructive)
 * - Up swipe -> apply last action or open quick group picker
 */
export function resolveTriageSwipeDecision(
  translationX: number,
  translationY: number,
  velocityX = 0,
  velocityY = 0,
): TriageSwipeDecision {
  'worklet';
  const absX = Math.abs(translationX);
  const absY = Math.abs(translationY);

  // Upward swipe must be predominantly vertical and upward
  if (
    (translationY <= TRIAGE_SWIPE_UP_THRESHOLD || velocityY <= -TRIAGE_VELOCITY_THRESHOLD) &&
    translationY < -36 &&
    absY >= absX * 1.15
  ) {
    return 'apply-last-or-group';
  }

  // Horizontal swipes must be predominantly horizontal
  if (absX >= absY * 0.9) {
    if (translationX >= TRIAGE_SWIPE_X_THRESHOLD || (velocityX >= TRIAGE_VELOCITY_THRESHOLD && translationX > 28)) {
      return 'favorite';
    }
    if (translationX <= -TRIAGE_SWIPE_X_THRESHOLD || (velocityX <= -TRIAGE_VELOCITY_THRESHOLD && translationX < -28)) {
      return 'skip';
    }
  }

  return 'none';
}

/**
 * Enforces cross-IP safety for upward-swipe "repeat last action":
 * - A `group` action from IP A MUST NEVER apply to a card from IP B (or to a deleted/missing group);
 *   in that case it degrades safely to `null` (open quick group picker).
 * - Cross-IP-legal actions (`tags`, `favorite`) pass through cleanly.
 */
export function resolveEffectiveUpwardAction(
  lastAction: TriageLastAction | null,
  currentAssetIpId: number | null | undefined,
  validGroupIdsForCurrentIp: ReadonlySet<number> | readonly number[],
): TriageLastAction | null {
  if (!lastAction) {
    return null;
  }
  if (lastAction.type === 'group') {
    if (currentAssetIpId == null || lastAction.ipId !== currentAssetIpId) {
      return null;
    }
    const hasGroup = Array.isArray(validGroupIdsForCurrentIp)
      ? validGroupIdsForCurrentIp.includes(lastAction.groupId)
      : (validGroupIdsForCurrentIp as ReadonlySet<number>).has(lastAction.groupId);
    if (!hasGroup) {
      return null;
    }
  }
  return lastAction;
}

/**
 * Resolves the always-visible quiet preview label above the triage card so upward swipe is never blind.
 */
export function resolveUpwardTargetPreview(lastAction: TriageLastAction | null): {
  label: string;
  hasAction: boolean;
} {
  if (!lastAction) {
    return { label: '↑ 选择分组', hasAction: false };
  }
  if (lastAction.type === 'group') {
    return { label: `↑ 归入 · ${lastAction.label}`, hasAction: true };
  }
  if (lastAction.type === 'tags') {
    const tagPreview = lastAction.tags.length > 0 ? `#${lastAction.tags[0]}` : lastAction.label;
    return { label: `↑ 贴标 · ${tagPreview}`, hasAction: true };
  }
  return { label: '↑ 沿用 · 收藏', hasAction: true };
}

/**
 * Determines whether assigning a group removes the current asset from the active queue mode.
 * Used to keep quick-group fly-out animation strictly aligned with queue removal semantics.
 */
export function shouldRemoveAfterGroupAssign(
  queueMode: 'ungrouped' | 'untagged' | 'all-incomplete',
  existingTagCount: number,
): boolean {
  if (queueMode === 'ungrouped') {
    return true;
  }
  if (queueMode === 'all-incomplete') {
    return existingTagCount > 0;
  }
  return false;
}

/**
 * Determines whether saving non-empty tags removes the current asset from the active queue mode.
 */
export function shouldRemoveAfterTagSave(
  queueMode: 'ungrouped' | 'untagged' | 'all-incomplete',
  existingGroupCount: number,
): boolean {
  if (queueMode === 'untagged') {
    return true;
  }
  if (queueMode === 'all-incomplete') {
    return existingGroupCount > 0;
  }
  return false;
}

/**
 * Pushes an undo record onto a bounded 30-step immutable undo stack.
 */
export function pushTriageUndoEntry(
  stack: readonly TriageUndoEntry[],
  entry: TriageUndoEntry,
): TriageUndoEntry[] {
  const next = [...stack, entry];
  if (next.length > TRIAGE_UNDO_STACK_LIMIT) {
    return next.slice(next.length - TRIAGE_UNDO_STACK_LIMIT);
  }
  return next;
}

export function popTriageUndoEntry(
  stack: readonly TriageUndoEntry[],
): { entry: TriageUndoEntry | null; nextStack: TriageUndoEntry[] } {
  if (stack.length === 0) {
    return { entry: null, nextStack: [] };
  }
  return {
    entry: stack[stack.length - 1],
    nextStack: stack.slice(0, -1),
  };
}

/**
 * Picks up to 3 quick-access group shortcuts for the one-tap bar below the triage card:
 * prioritizes recently used groups in the current session, then preserves natural order.
 */
export function pickQuickGroupShortcuts<T extends { id: number; name: string }>(
  groups: readonly T[],
  recentGroupIds: readonly number[],
  maxCount = TRIAGE_QUICK_GROUP_MAX,
): T[] {
  const safeMax = Math.max(1, Math.min(5, Math.floor(maxCount)));
  const out: T[] = [];
  const seen = new Set<number>();

  for (const gid of recentGroupIds) {
    if (out.length >= safeMax) break;
    const hit = groups.find((g) => g.id === gid);
    if (hit && !seen.has(hit.id)) {
      seen.add(hit.id);
      out.push(hit);
    }
  }

  for (const g of groups) {
    if (out.length >= safeMax) break;
    if (!seen.has(g.id)) {
      seen.add(g.id);
      out.push(g);
    }
  }

  return out;
}

/**
 * Ratchets down a previously dismissed Home INBOX threshold whenever cleanup lowers
 * `needsOrganizingCount`, so subsequent new imports cleanly trigger an incremental wakeup.
 */
export function reconcileIncrementalInboxThreshold(
  needsOrganizingCount: number,
  dismissedThreshold: number,
): number {
  if (dismissedThreshold < 0) {
    return dismissedThreshold;
  }
  const safeCount = Math.max(0, Math.floor(needsOrganizingCount));
  return Math.min(dismissedThreshold, safeCount);
}

/**
 * Incremental-only Home INBOX wakeup rule (anti-nagging):
 * once dismissed at count N, stays completely quiet until new imports raise count strictly above N.
 */
export function shouldShowIncrementalInboxBanner(
  needsOrganizingCount: number,
  dismissedThreshold: number,
): boolean {
  return dismissedThreshold >= 0 && needsOrganizingCount > 0 && needsOrganizingCount > dismissedThreshold;
}
