import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { Dimensions, type View } from 'react-native';
import { Gesture } from 'react-native-gesture-handler';

import {
  HORIZONTAL_SWIPE_DOMINANCE_RATIO,
  HORIZONTAL_SWIPE_MIN_DX_PX,
} from '../utils/scrollGestureGuard';

export interface MeasuredScreenRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface HorizontalSwipeSelectOptions<T extends { id: number }> {
  enabled: boolean;
  items: readonly T[];
  selectedIds: readonly number[];
  onChangeSelectedIds: (nextIds: number[]) => void;
  getCellRef: (imageId: number) => View | null;
  scrollOffsetRef?: { current: number };
  maxScrollOffsetRef?: { current: number };
  onRequestScrollToOffset?: (offset: number, animated?: boolean) => void;
  canSelectItem?: (item: T) => boolean;
}

const AUTO_SCROLL_EDGE_PX = 72;
const AUTO_SCROLL_STEP_PX = 24;
const AUTO_SCROLL_INTERVAL_MS = 32;

function hitTestVisibleRects(
  pageX: number,
  pageY: number,
  rects: Map<number, MeasuredScreenRect>,
): number | null {
  for (const [id, rect] of rects.entries()) {
    if (
      pageX >= rect.x &&
      pageX <= rect.x + rect.width &&
      pageY >= rect.y &&
      pageY <= rect.y + rect.height
    ) {
      return id;
    }
  }
  return null;
}

/**
 * Dual-axis selection-mode gesture handler (Option B):
 * - Inactive during normal browsing so vertical scroll & long-press peek never misfire.
 * - When selection mode is active, a horizontal-dominant drag batch-selects or deselects
 *   items across the visible viewport while vertical drags continue scrolling normally.
 */
export function useHorizontalSwipeSelect<T extends { id: number }>({
  enabled,
  items,
  selectedIds,
  onChangeSelectedIds,
  getCellRef,
  scrollOffsetRef,
  maxScrollOffsetRef,
  onRequestScrollToOffset,
  canSelectItem,
}: HorizontalSwipeSelectOptions<T>) {
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;

  const onChangeRef = useRef(onChangeSelectedIds);
  onChangeRef.current = onChangeSelectedIds;

  const getCellRefStable = useRef(getCellRef);
  getCellRefStable.current = getCellRef;

  const canSelectRef = useRef(canSelectItem);
  canSelectRef.current = canSelectItem;

  const visibleRectsRef = useRef<Map<number, MeasuredScreenRect>>(new Map());
  const rectsReadyRef = useRef(false);
  const measureSessionRef = useRef(0);
  const isMeasuringRef = useRef(false);
  const snapshotSelectedRef = useRef<Set<number>>(new Set());
  const anchorIndexRef = useRef<number | null>(null);
  const lastHoveredIndexRef = useRef<number | null>(null);
  const strokeModeRef = useRef<'select' | 'deselect'>('select');
  const activeStrokeRef = useRef(false);
  const autoScrollVirtualOffsetRef = useRef<number | null>(null);
  const originPointerRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const lastPointerRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const autoScrollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopAutoScroll = useCallback(() => {
    autoScrollVirtualOffsetRef.current = null;
    if (autoScrollTimerRef.current) {
      clearInterval(autoScrollTimerRef.current);
      autoScrollTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      activeStrokeRef.current = false;
      rectsReadyRef.current = false;
      isMeasuringRef.current = false;
      visibleRectsRef.current.clear();
      measureSessionRef.current += 1;
      stopAutoScroll();
    }
    return stopAutoScroll;
  }, [enabled, stopAutoScroll]);

  const measureMountedCells = useCallback((sessionId: number, onReady?: () => void) => {
    const currentItems = itemsRef.current;
    const targets: Array<{ id: number; view: View }> = [];
    for (let i = 0; i < currentItems.length; i++) {
      const id = currentItems[i].id;
      const view = getCellRefStable.current(id);
      if (view) {
        targets.push({ id, view });
      }
    }
    if (targets.length === 0) {
      visibleRectsRef.current.clear();
      isMeasuringRef.current = false;
      if (measureSessionRef.current === sessionId) {
        rectsReadyRef.current = true;
        onReady?.();
      }
      return;
    }

    isMeasuringRef.current = true;
    const nextMap = new Map<number, MeasuredScreenRect>();
    let pending = targets.length;
    const finishOne = () => {
      pending -= 1;
      if (pending === 0) {
        isMeasuringRef.current = false;
        if (measureSessionRef.current === sessionId && activeStrokeRef.current) {
          visibleRectsRef.current = nextMap;
          rectsReadyRef.current = true;
          onReady?.();
        }
      }
    };
    for (const target of targets) {
      try {
        target.view.measureInWindow((x, y, width, height) => {
          if (width > 0 && height > 0) {
            nextMap.set(target.id, { x, y, width, height });
          }
          finishOne();
        });
      } catch {
        finishOne();
      }
    }
  }, []);

  const applyRangeAtPoint = useCallback((pageX: number, pageY: number) => {
    const hitId = hitTestVisibleRects(pageX, pageY, visibleRectsRef.current);
    if (hitId === null) {
      return;
    }
    const list = itemsRef.current;
    const hitIndex = list.findIndex((item) => item.id === hitId);
    if (hitIndex < 0) {
      return;
    }

    if (anchorIndexRef.current === null) {
      anchorIndexRef.current = hitIndex;
      snapshotSelectedRef.current = new Set(selectedIdsRef.current);
      strokeModeRef.current = snapshotSelectedRef.current.has(hitId) ? 'deselect' : 'select';
    }

    if (lastHoveredIndexRef.current === hitIndex) {
      return;
    }
    lastHoveredIndexRef.current = hitIndex;

    const start = Math.min(anchorIndexRef.current, hitIndex);
    const end = Math.max(anchorIndexRef.current, hitIndex);
    const nextSet = new Set(snapshotSelectedRef.current);
    let mutated = false;

    for (let i = start; i <= end; i++) {
      const candidate = list[i];
      if (!candidate) continue;
      if (canSelectRef.current && !canSelectRef.current(candidate)) continue;
      if (strokeModeRef.current === 'select') {
        if (!nextSet.has(candidate.id)) {
          nextSet.add(candidate.id);
          mutated = true;
        }
      } else if (nextSet.has(candidate.id)) {
        nextSet.delete(candidate.id);
        mutated = true;
      }
    }

    if (mutated) {
      const orderedIds = Array.from(nextSet);
      selectedIdsRef.current = orderedIds;
      onChangeRef.current(orderedIds);
      void Haptics.selectionAsync();
    }
  }, []);

  const updateEdgeAutoScroll = useCallback(
    (pageY: number) => {
      if (!onRequestScrollToOffset || !scrollOffsetRef) {
        return;
      }
      const screenHeight = Dimensions.get('window').height;
      const nearTop = pageY < AUTO_SCROLL_EDGE_PX + 72;
      const nearBottom = pageY > screenHeight - AUTO_SCROLL_EDGE_PX - 64;

      if (!nearTop && !nearBottom) {
        stopAutoScroll();
        return;
      }

      if (autoScrollTimerRef.current) {
        return;
      }

      autoScrollTimerRef.current = setInterval(() => {
        if (!activeStrokeRef.current) {
          stopAutoScroll();
          return;
        }
        const pointerY = lastPointerRef.current.y;
        const delta = pointerY < AUTO_SCROLL_EDGE_PX + 72 ? -AUTO_SCROLL_STEP_PX : AUTO_SCROLL_STEP_PX;
        const baseOffset = autoScrollVirtualOffsetRef.current ?? scrollOffsetRef.current;
        const rawMax = maxScrollOffsetRef?.current;
        const maxOffset = rawMax != null && Number.isFinite(rawMax) ? Math.max(0, rawMax) : Number.POSITIVE_INFINITY;
        const nextOffset = Math.max(0, Math.min(maxOffset, baseOffset + delta));
        if (nextOffset !== baseOffset) {
          autoScrollVirtualOffsetRef.current = nextOffset;
          onRequestScrollToOffset(nextOffset, false);
          if (!isMeasuringRef.current) {
            const sessionId = measureSessionRef.current + 1;
            measureSessionRef.current = sessionId;
            measureMountedCells(sessionId, () => {
              applyRangeAtPoint(lastPointerRef.current.x, lastPointerRef.current.y);
            });
          }
        }
      }, AUTO_SCROLL_INTERVAL_MS);
    },
    [applyRangeAtPoint, maxScrollOffsetRef, measureMountedCells, onRequestScrollToOffset, scrollOffsetRef, stopAutoScroll],
  );

  const panGesture = useMemo(() => {
    const verticalFailOffset = Math.max(
      10,
      Math.round((HORIZONTAL_SWIPE_MIN_DX_PX + 4) / HORIZONTAL_SWIPE_DOMINANCE_RATIO),
    );
    return Gesture.Pan()
      .runOnJS(true)
      .enabled(enabled)
      .activeOffsetX([-HORIZONTAL_SWIPE_MIN_DX_PX, HORIZONTAL_SWIPE_MIN_DX_PX])
      .failOffsetY([-verticalFailOffset, verticalFailOffset])
      .onTouchesDown((e, state) => {
        if (!enabled || e.numberOfTouches !== 1) {
          state.fail();
          return;
        }
        const touch = e.allTouches[0];
        const winWidth = Dimensions.get('window').width;
        if (!touch || touch.absoluteX >= winWidth - 26 || touch.absoluteX <= 18) {
          state.fail();
        }
      })
      .onStart((event) => {
        const sessionId = measureSessionRef.current + 1;
        measureSessionRef.current = sessionId;
        isMeasuringRef.current = false;
        activeStrokeRef.current = true;
        rectsReadyRef.current = false;
        visibleRectsRef.current.clear();
        anchorIndexRef.current = null;
        lastHoveredIndexRef.current = null;
        const originX = event.absoluteX - event.translationX;
        const originY = event.absoluteY - event.translationY;
        originPointerRef.current = { x: originX, y: originY };
        lastPointerRef.current = { x: event.absoluteX, y: event.absoluteY };
        measureMountedCells(sessionId, () => {
          applyRangeAtPoint(originPointerRef.current.x, originPointerRef.current.y);
          applyRangeAtPoint(lastPointerRef.current.x, lastPointerRef.current.y);
        });
      })
      .onUpdate((event) => {
        if (!activeStrokeRef.current) return;
        lastPointerRef.current = { x: event.absoluteX, y: event.absoluteY };
        if (!rectsReadyRef.current) {
          return;
        }
        applyRangeAtPoint(event.absoluteX, event.absoluteY);
        updateEdgeAutoScroll(event.absoluteY);
      })
      .onFinalize(() => {
        measureSessionRef.current += 1;
        isMeasuringRef.current = false;
        activeStrokeRef.current = false;
        rectsReadyRef.current = false;
        visibleRectsRef.current.clear();
        anchorIndexRef.current = null;
        lastHoveredIndexRef.current = null;
        stopAutoScroll();
      });
  }, [applyRangeAtPoint, enabled, measureMountedCells, stopAutoScroll, updateEdgeAutoScroll]);

  return { panGesture };
}
