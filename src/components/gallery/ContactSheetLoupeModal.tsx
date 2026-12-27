import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from 'react';
import {
  ActivityIndicator,
  AppState,
  FlatList,
  Platform,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ListRenderItemInfo,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewProps,
} from 'react-native';
import {
  Gesture,
  GestureDetector,
  ScrollView as GestureScrollView,
} from 'react-native-gesture-handler';
import Animated, {
  FadeIn,
  FadeOut,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  assetStackRepository,
  imageRepository,
  runWithDatabaseSpace,
  type AssetStackMergeRollbackSnapshot,
  type ImageListItem,
  type PixorySpace,
} from '../../database';
import { colors, metrics, radius, spacing, typography } from '../../design/tokens';
import {
  emitAssetDeleted,
  emitAssetPatched,
  emitAssetRestored,
} from '../../services/assetMutationEvents';
import {
  captureBatchUndoSnapshot,
  restoreBatchUndoSnapshot,
} from '../../services/batchUndoService';
import {
  loadZineExportPreferences,
  saveZineExportPreferences,
} from '../../services/mediaExperiencePreferences';
import { emitTaxonomyChanged } from '../../taxonomy';
import {
  buildContactSheetMetrics,
  formatFilmFrameCode,
  resolveContactSheetIndexAtPoint,
  resolveLoupeFramePosition,
  type ContactSheetColumns,
  type ContactSheetLoupeZoom,
} from '../../utils/contactSheetGeometry';
import {
  CONTACT_SHEET_EDGE_GUARD_DP,
  CONTACT_SHEET_LOUPE_MOVE_DEADZONE_DP,
  CONTACT_SHEET_LOUPE_PICK_HOLD_MS,
  beginSweepStroke,
  classifySweepGestureDelta,
  computeSweepResult,
  isInsideContactSheetEdgeGuard,
  pruneSelectedIdsAgainstPool,
  resolveContactSheetAutoScrollSpeed,
  resolveContactSheetDockCapabilities,
  type ContactSheetSweepStroke,
} from '../../utils/contactSheetSweepSelect';
import { AppDialog } from '../AppDialog';
import { useToast } from '../AppToast';
import { InWindowModal } from '../InWindowModal';
import { PersonalStealthCurtain } from '../PersonalStealthCurtain';
import { SecureImage } from '../SecureImage';
import { LightboxCompareModal } from '../viewer/LightboxCompareModal';
import type { ExternalBlockingGestureTarget } from '../viewer/ZoomableImageCanvas';
import {
  ContactSheetDarkroomSheet,
  type ContactSheetEditSheetMode,
} from './ContactSheetDarkroomSheet';

const LOUPE_HD_DEBOUNCE_MS = 90;
const LOUPE_SIZE = 196;
const LOUPE_READOUT_HEIGHT = 26;
const LOUPE_TOTAL_HEIGHT = LOUPE_SIZE + LOUPE_READOUT_HEIGHT;
const DARKROOM_WAX_RED = '#C84B31';

interface ContactSheetScrollViewProps extends ScrollViewProps {
  listScrollRef: MutableRefObject<GestureScrollView | null>;
}

const ContactSheetScrollView = forwardRef<GestureScrollView, ContactSheetScrollViewProps>(
  function ContactSheetScrollView({ listScrollRef, ...scrollProps }, forwardedRef) {
    const handleRef = useCallback(
      (node: GestureScrollView | null) => {
        listScrollRef.current = node;
        if (typeof forwardedRef === 'function') {
          forwardedRef(node);
        } else if (forwardedRef) {
          forwardedRef.current = node;
        }
      },
      [forwardedRef, listScrollRef],
    );
    return <GestureScrollView {...scrollProps} ref={handleRef} />;
  },
);

export interface ContactSheetLoupeModalProps {
  visible: boolean;
  title: string;
  images: ImageListItem[];
  space: PixorySpace;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
  onClose: () => void;
  onSelectImage: (imageId: number) => void;
  onChanged?: () => void;
  onToast?: (message: string) => void;
  /** Enables full darkroom batch editing dock (WP1). */
  enableBatchManagement?: boolean;
  /** Opens directly in pick/sweep mode (used when launched from QuickOrganize). */
  initialPickMode?: boolean;
  ipId?: number;
  currentGroupId?: number | null;
  hideMoveIpAction?: boolean;
  onSendToAi?: (images: ImageListItem[]) => void;
  onDeleted?: () => void;
}

interface ContactSheetRow {
  rowIndex: number;
  startIndex: number;
  items: ImageListItem[];
}

/**
 * Subtle 35mm film sprocket holes along the 22dp left/right edge-guard rails.
 */
const SprocketRailColumn = memo(function SprocketRailColumn({
  side,
  height,
}: {
  side: 'left' | 'right';
  height: number;
}) {
  const count = Math.max(8, Math.ceil(height / 28));
  return (
    <View
      pointerEvents="none"
      style={[styles.sprocketRail, side === 'left' ? styles.sprocketLeft : styles.sprocketRight]}
    >
      {Array.from({ length: count }).map((_, i) => (
        <View key={`${side}-sp-${i}`} style={styles.sprocketHole} />
      ))}
    </View>
  );
});

/**
 * 35mm Optical Contact Sheet & Darkroom Editing Workbench (WP1):
 * - 22dp left/right 35mm sprocket rails double as Android edge-back gesture safe zones.
 * - Strict cone-angle horizontal sweep selection (`|dx|>=12dp && |dx|>|dy|*1.5`) with
 *   anchor-range reverse-deselect, dashed faded undo preview, 64dp edge auto-scroll,
 *   and insertion-order badges (`01, 02...`).
 * - Stationary 400ms long-press optical loupe (`1.0x / 2.0x`) coexists cleanly in pick mode.
 * - Silent-chrome 4-core-key darkroom dock (`入组 · 标签 · 收藏 · 删除`) + contextual
 *   `对比` (2–4 photos) / `叠栈` (>=2 same-IP) + `更多` (`跨 IP 移动` / normal-space `发给 AI`).
 */
export const ContactSheetLoupeModal = memo(function ContactSheetLoupeModal({
  visible,
  title,
  images,
  space,
  hasMore = false,
  isLoadingMore = false,
  onLoadMore,
  onClose,
  onSelectImage,
  onChanged,
  onToast,
  enableBatchManagement = false,
  initialPickMode = false,
  ipId,
  currentGroupId = null,
  hideMoveIpAction = false,
  onSendToAi,
  onDeleted,
}: ContactSheetLoupeModalProps) {
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const { showUndoSnackbar } = useToast();
  const { width: viewportWidth, height: viewportHeight } = useWindowDimensions();
  const statusBarTop =
    Platform.OS === 'android' ? Math.max(StatusBar.currentHeight ?? 0, insets.top) : insets.top;

  const [columns, setColumns] = useState<ContactSheetColumns>(4);
  const [loupeZoom, setLoupeZoom] = useState<ContactSheetLoupeZoom>(1);
  const [pickMode, setPickMode] = useState(initialPickMode);
  const [pickedIds, setPickedIds] = useState<number[]>([]);
  const [previewDeselectIds, setPreviewDeselectIds] = useState<ReadonlySet<number>>(() => new Set());
  const [expandedStackMembers, setExpandedStackMembers] = useState<ImageListItem[]>([]);
  const [isExpandingStacks, setIsExpandingStacks] = useState(false);
  const [isCreatingStack, setIsCreatingStack] = useState(false);
  const [isMutatingQuick, setIsMutatingQuick] = useState(false);
  const [editSheetMode, setEditSheetMode] = useState<ContactSheetEditSheetMode | null>(null);
  const [isDeleteConfirmVisible, setIsDeleteConfirmVisible] = useState(false);
  const [showSweepHint, setShowSweepHint] = useState(false);
  const [hasCompletedSweep, setHasCompletedSweep] = useState(true);
  const [comparePair, setComparePair] = useState<{
    a: ImageListItem;
    b: ImageListItem;
    candidates: ImageListItem[];
  } | null>(null);

  const stackUndoSnapshotRef = useRef<AssetStackMergeRollbackSnapshot | null>(null);
  const stackUndoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sweepHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [stageHeight, setStageHeight] = useState(Math.max(300, viewportHeight - 120));

  // Loupe active state (JS renders image source; UI thread animates position & scale at 60fps)
  const [loupeActiveIndex, setLoupeActiveIndex] = useState<number | null>(null);
  const [loupeHdIndex, setLoupeHdIndex] = useState<number | null>(null);

  const loupeVisibleShared = useSharedValue(0);
  const loupeLeftShared = useSharedValue(16);
  const loupeTopShared = useSharedValue(16);
  const loupeParallaxX = useSharedValue(0);
  const loupeParallaxY = useSharedValue(0);
  const loupeZoomShared = useSharedValue<ContactSheetLoupeZoom>(1);
  const scrollOffsetShared = useSharedValue(0);
  const lastHitIndexShared = useSharedValue(-1);
  const itemCountShared = useSharedValue(images.length);

  // Sweep gesture shared state (UI thread cone gating + anchor tracking)
  const sweepTouchStartX = useSharedValue(0);
  const sweepTouchStartY = useSharedValue(0);
  const sweepBlockedByEdge = useSharedValue(false);
  const sweepActivated = useSharedValue(false);

  const activeStrokeRef = useRef<ContactSheetSweepStroke | null>(null);
  const lastAppliedSweepIndexRef = useRef<number | null>(null);
  const pickedIdsRef = useRef<number[]>(pickedIds);
  pickedIdsRef.current = pickedIds;
  const orderedIds = useMemo(() => images.map((img) => img.id), [images]);
  const orderedIdsRef = useRef<number[]>(orderedIds);
  orderedIdsRef.current = orderedIds;

  useEffect(() => {
    itemCountShared.value = images.length;
  }, [images.length, itemCountShared]);

  // Edge auto-scroll state while sweep-dragging near top/bottom 64dp zones
  const flatListRef = useRef<FlatList<ContactSheetRow> | null>(null);
  const autoScrollRafRef = useRef<number | null>(null);
  const autoScrollPointerRef = useRef<{ active: boolean; x: number; y: number }>({
    active: false,
    x: 0,
    y: 0,
  });
  const scrollOffsetJsRef = useRef(0);
  const contentHeightJsRef = useRef(0);
  const hasMoreRef = useRef(hasMore);
  hasMoreRef.current = hasMore;
  const isLoadingMoreRef = useRef(isLoadingMore);
  isLoadingMoreRef.current = isLoadingMore;
  const onLoadMoreRef = useRef(onLoadMore);
  onLoadMoreRef.current = onLoadMore;

  useEffect(() => {
    loupeZoomShared.value = loupeZoom;
  }, [loupeZoom, loupeZoomShared]);

  const hdDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listScrollRef = useRef<GestureScrollView | null>(null);
  const nativeListGesture = listScrollRef as unknown as ExternalBlockingGestureTarget;

  const sheetMetrics = useMemo(
    () => buildContactSheetMetrics(viewportWidth, columns),
    [columns, viewportWidth],
  );
  const sheetMetricsRef = useRef(sheetMetrics);
  sheetMetricsRef.current = sheetMetrics;
  const stageHeightRef = useRef(stageHeight);
  stageHeightRef.current = stageHeight;

  const rows = useMemo<ContactSheetRow[]>(() => {
    const out: ContactSheetRow[] = [];
    for (let i = 0; i < images.length; i += columns) {
      out.push({
        rowIndex: Math.floor(i / columns),
        startIndex: i,
        items: images.slice(i, i + columns),
      });
    }
    return out;
  }, [columns, images]);
  const rowCountRef = useRef(rows.length);
  rowCountRef.current = rows.length;
  const listBottomPad = Math.max(insets.bottom + (pickMode ? 128 : 28), 32);
  const listBottomPadRef = useRef(listBottomPad);
  listBottomPadRef.current = listBottomPad;

  // Insertion-order lookup map (`01`, `02`, ...)
  const pickedOrderMap = useMemo(() => {
    const map = new Map<number, number>();
    pickedIds.forEach((id, idx) => {
      map.set(id, idx + 1);
    });
    return map;
  }, [pickedIds]);

  const assetById = useMemo(() => {
    const map = new Map<number, ImageListItem>();
    for (const img of images) {
      map.set(img.id, img);
    }
    return map;
  }, [images]);

  // Prune stale selected IDs whenever the underlying list mutates (deletions, moves, reloads)
  useEffect(() => {
    const validIds = new Set(images.map((img) => img.id));
    setPickedIds((prev) => {
      if (prev.length === 0) return prev;
      const pruned = pruneSelectedIdsAgainstPool(prev, validIds);
      return pruned.length === prev.length ? prev : pruned;
    });
  }, [images]);

  const pickedAssets = useMemo(
    () =>
      pickedIds
        .map((id) => assetById.get(id))
        .filter((img): img is ImageListItem => Boolean(img)),
    [assetById, pickedIds],
  );

  // Whole-stack multi-select semantics (mirrors BatchImageOrganizePanel):
  // selecting a collapsed stack cover (stackCount >= 2) automatically expands all live members.
  const selectedStackIds = useMemo(
    () => [
      ...new Set(
        pickedAssets
          .filter((img) => img.stackId != null && (img.stackCount ?? 0) >= 2)
          .map((img) => img.stackId!),
      ),
    ],
    [pickedAssets],
  );
  const selectedStackIdsKey = selectedStackIds.join(',');

  useEffect(() => {
    if (!visible || selectedStackIds.length === 0) {
      setExpandedStackMembers([]);
      setIsExpandingStacks(false);
      return undefined;
    }
    let cancelled = false;
    setIsExpandingStacks(true);
    void runWithDatabaseSpace(space, (db) =>
      assetStackRepository.findLiveMembersByStackIds(db, selectedStackIds),
    )
      .then((members) => {
        if (!cancelled) {
          setExpandedStackMembers(members);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setExpandedStackMembers([]);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsExpandingStacks(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedStackIdsKey, space, visible]);

  const effectivePickedAssets = useMemo(() => {
    if (expandedStackMembers.length === 0) {
      return pickedAssets;
    }
    const byId = new Map<number, ImageListItem>();
    for (const img of pickedAssets) {
      byId.set(img.id, img);
    }
    for (const member of expandedStackMembers) {
      if (!byId.has(member.id)) {
        byId.set(member.id, member);
      }
    }
    return [...byId.values()];
  }, [expandedStackMembers, pickedAssets]);

  const effectivePickedPhotos = useMemo(
    () => effectivePickedAssets.filter((img) => img.mediaType !== 'video'),
    [effectivePickedAssets],
  );

  const dockCaps = useMemo(
    () =>
      resolveContactSheetDockCapabilities(effectivePickedAssets, {
        space,
        hideMoveIp: hideMoveIpAction,
        hasSendToAiHandler: Boolean(onSendToAi),
        selectedCardCount: pickedAssets.length,
      }),
    [effectivePickedAssets, hideMoveIpAction, onSendToAi, pickedAssets.length, space],
  );

  const stopAutoScrollLoop = useCallback(() => {
    autoScrollPointerRef.current.active = false;
    if (autoScrollRafRef.current != null) {
      cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = null;
    }
  }, []);

  const clearStackUndoSnapshot = useCallback(() => {
    stackUndoSnapshotRef.current = null;
    if (stackUndoTimerRef.current) {
      clearTimeout(stackUndoTimerRef.current);
      stackUndoTimerRef.current = null;
    }
  }, []);

  const clearHdDebounce = useCallback(() => {
    if (hdDebounceTimerRef.current) {
      clearTimeout(hdDebounceTimerRef.current);
      hdDebounceTimerRef.current = null;
    }
  }, []);

  // Load one-time sweep whisper preference
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    void loadZineExportPreferences(space)
      .then((prefs) => {
        if (!cancelled) {
          setHasCompletedSweep(prefs.hasCompletedContactSheetSweep);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [space, visible]);

  // Show one-time 3-second quiet whisper ONLY if user has never completed a sweep
  useEffect(() => {
    if (sweepHintTimerRef.current) {
      clearTimeout(sweepHintTimerRef.current);
      sweepHintTimerRef.current = null;
    }
    if (!visible || !pickMode || hasCompletedSweep) {
      setShowSweepHint(false);
      return;
    }
    setShowSweepHint(true);
    sweepHintTimerRef.current = setTimeout(() => {
      setShowSweepHint(false);
      sweepHintTimerRef.current = null;
    }, 3000);
    return () => {
      if (sweepHintTimerRef.current) {
        clearTimeout(sweepHintTimerRef.current);
        sweepHintTimerRef.current = null;
      }
    };
  }, [hasCompletedSweep, pickMode, visible]);

  useEffect(() => {
    if (!visible) {
      clearHdDebounce();
      stopAutoScrollLoop();
      activeStrokeRef.current = null;
      lastAppliedSweepIndexRef.current = null;
      setLoupeActiveIndex(null);
      setLoupeHdIndex(null);
      setPickMode(initialPickMode);
      setPickedIds([]);
      setPreviewDeselectIds(new Set());
      setExpandedStackMembers([]);
      setComparePair(null);
      setEditSheetMode(null);
      setIsDeleteConfirmVisible(false);
      loupeVisibleShared.value = 0;
      lastHitIndexShared.value = -1;
      scrollOffsetShared.value = 0;
      scrollOffsetJsRef.current = 0;
      contentHeightJsRef.current = 0;
    } else if (initialPickMode) {
      setPickMode(true);
    }
  }, [
    clearHdDebounce,
    initialPickMode,
    lastHitIndexShared,
    loupeVisibleShared,
    scrollOffsetShared,
    stopAutoScrollLoop,
    visible,
  ]);

  // Reset all ephemeral workbench state on privacy space switch to prevent cross-space leakage
  useEffect(() => {
    stopAutoScrollLoop();
    clearStackUndoSnapshot();
    activeStrokeRef.current = null;
    lastAppliedSweepIndexRef.current = null;
    setPickedIds([]);
    setPreviewDeselectIds(new Set());
    setExpandedStackMembers([]);
    setEditSheetMode(null);
    setComparePair(null);
    setIsDeleteConfirmVisible(false);
  }, [clearStackUndoSnapshot, space, stopAutoScrollLoop]);

  useEffect(() => {
    return () => {
      clearHdDebounce();
      clearStackUndoSnapshot();
      stopAutoScrollLoop();
    };
  }, [clearHdDebounce, clearStackUndoSnapshot, space, stopAutoScrollLoop]);

  const activateLoupeAtIndexJS = useCallback(
    (index: number | null, isInitialActivation: boolean) => {
      clearHdDebounce();
      if (index == null || index < 0 || index >= orderedIdsRef.current.length) {
        setLoupeActiveIndex(null);
        setLoupeHdIndex(null);
        return;
      }
      setLoupeActiveIndex(index);
      setLoupeHdIndex(null);
      if (isInitialActivation) {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      } else {
        void Haptics.selectionAsync().catch(() => {});
      }
      hdDebounceTimerRef.current = setTimeout(() => {
        setLoupeHdIndex(index);
      }, LOUPE_HD_DEBOUNCE_MS);
    },
    [clearHdDebounce],
  );

  const dismissLoupeJS = useCallback(() => {
    clearHdDebounce();
    setLoupeActiveIndex(null);
    setLoupeHdIndex(null);
  }, [clearHdDebounce]);

  const applySweepHitJS = useCallback((hitIndex: number, isStart: boolean) => {
    const ids = orderedIdsRef.current;
    if (hitIndex < 0 || hitIndex >= ids.length) return;

    if (isStart || !activeStrokeRef.current) {
      const stroke = beginSweepStroke(ids, pickedIdsRef.current, hitIndex);
      if (!stroke) return;
      activeStrokeRef.current = stroke;
      lastAppliedSweepIndexRef.current = hitIndex;
      if (stroke.strokeAction === 'deselect') {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      } else {
        void Haptics.selectionAsync().catch(() => {});
      }
      const res = computeSweepResult(ids, stroke, hitIndex);
      setPickedIds(res.nextSelectedOrder);
      setPreviewDeselectIds(res.previewDeselectIds);
      return;
    }

    if (hitIndex === lastAppliedSweepIndexRef.current) {
      return;
    }
    lastAppliedSweepIndexRef.current = hitIndex;
    const res = computeSweepResult(ids, activeStrokeRef.current, hitIndex);
    setPickedIds(res.nextSelectedOrder);
    setPreviewDeselectIds(res.previewDeselectIds);
    void Haptics.selectionAsync().catch(() => {});
  }, []);

  const startAutoScrollLoopJS = useCallback(() => {
    if (autoScrollRafRef.current != null) return;
    let lastTs = Date.now();
    const tick = () => {
      if (!autoScrollPointerRef.current.active || !activeStrokeRef.current) {
        autoScrollRafRef.current = null;
        return;
      }
      const now = Date.now();
      const dtSec = Math.min(0.05, Math.max(0.008, (now - lastTs) / 1000));
      lastTs = now;

      const { x, y } = autoScrollPointerRef.current;
      const speed = resolveContactSheetAutoScrollSpeed(y, stageHeightRef.current);
      if (speed !== 0) {
        const estimatedContentH =
          sheetMetricsRef.current.topPadding +
          rowCountRef.current * sheetMetricsRef.current.rowHeight +
          listBottomPadRef.current;
        const effectiveContentH = Math.max(contentHeightJsRef.current, estimatedContentH);
        const maxOffset = Math.max(0, effectiveContentH - stageHeightRef.current);
        const nextOffset = Math.max(0, Math.min(maxOffset, scrollOffsetJsRef.current + speed * dtSec));
        if (Math.abs(nextOffset - scrollOffsetJsRef.current) >= 0.5) {
          scrollOffsetJsRef.current = nextOffset;
          scrollOffsetShared.value = nextOffset;
          flatListRef.current?.scrollToOffset({ offset: nextOffset, animated: false });
          const clampedX = Math.max(
            sheetMetricsRef.current.horizontalPadding + 1,
            Math.min(
              sheetMetricsRef.current.viewportWidth - sheetMetricsRef.current.horizontalPadding - 1,
              x,
            ),
          );
          const hit = resolveContactSheetIndexAtPoint(
            clampedX,
            y,
            nextOffset,
            orderedIdsRef.current.length,
            sheetMetricsRef.current,
          );
          if (hit !== null) {
            applySweepHitJS(hit, false);
          }
          if (
            speed > 0 &&
            maxOffset - nextOffset < 260 &&
            hasMoreRef.current &&
            !isLoadingMoreRef.current
          ) {
            onLoadMoreRef.current?.();
          }
        }
      }
      autoScrollRafRef.current = requestAnimationFrame(tick);
    };
    autoScrollRafRef.current = requestAnimationFrame(tick);
  }, [applySweepHitJS, scrollOffsetShared]);

  const updateSweepPointerJS = useCallback(
    (x: number, y: number, active: boolean) => {
      autoScrollPointerRef.current = { active, x, y };
      if (active) {
        startAutoScrollLoopJS();
      } else {
        stopAutoScrollLoop();
      }
    },
    [startAutoScrollLoopJS, stopAutoScrollLoop],
  );

  const finalizeSweepJS = useCallback(() => {
    const hadStroke = Boolean(activeStrokeRef.current);
    activeStrokeRef.current = null;
    lastAppliedSweepIndexRef.current = null;
    stopAutoScrollLoop();
    setPreviewDeselectIds(new Set());
    if (hadStroke && !hasCompletedSweep) {
      setHasCompletedSweep(true);
      setShowSweepHint(false);
      void saveZineExportPreferences(space, { hasCompletedContactSheetSweep: true }).catch(() => {});
    }
  }, [hasCompletedSweep, space, stopAutoScrollLoop]);

  // Immediately terminate auto-scroll rAF if app enters background mid-sweep
  useEffect(() => {
    if (!visible) return undefined;
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        finalizeSweepJS();
      }
    });
    return () => sub.remove();
  }, [finalizeSweepJS, visible]);

  const stageGesture = useMemo(() => {
    const m = sheetMetrics;
    const stageH = stageHeight;
    const vpW = viewportWidth;
    const isReduced = Boolean(reducedMotion);
    const edgeHitSlop = { left: -CONTACT_SHEET_EDGE_GUARD_DP, right: -CONTACT_SHEET_EDGE_GUARD_DP };

    const updateLoupeWorklet = (x: number, y: number, isStart: boolean) => {
      'worklet';
      const pos = resolveLoupeFramePosition(
        x,
        y,
        vpW,
        stageH,
        8,
        Math.max(insets.bottom, 12),
        LOUPE_SIZE,
        LOUPE_TOTAL_HEIGHT,
        52,
      );
      loupeLeftShared.value = pos.left;
      loupeTopShared.value = pos.top;

      const hit = resolveContactSheetIndexAtPoint(
        x,
        y,
        scrollOffsetShared.value,
        itemCountShared.value,
        m,
      );
      if (hit !== null) {
        const col = hit % m.columns;
        const row = Math.floor(hit / m.columns);
        const cellOriginX = m.horizontalPadding + col * (m.cellWidth + m.gap);
        const cellOriginY = m.topPadding + row * m.rowHeight - scrollOffsetShared.value;
        const relX = Math.max(-1, Math.min(1, ((x - cellOriginX) / Math.max(1, m.cellWidth) - 0.5) * 2));
        const relY = Math.max(-1, Math.min(1, ((y - cellOriginY) / Math.max(1, m.cellWidth) - 0.5) * 2));
        const maxShift = LOUPE_SIZE * 0.12;
        loupeParallaxX.value = -relX * maxShift;
        loupeParallaxY.value = -relY * maxShift;
      } else {
        loupeParallaxX.value = 0;
        loupeParallaxY.value = 0;
      }
      if (hit !== null && (isStart || hit !== lastHitIndexShared.value)) {
        lastHitIndexShared.value = hit;
        runOnJS(activateLoupeAtIndexJS)(hit, isStart);
      } else if (hit === null && isStart) {
        lastHitIndexShared.value = -1;
        runOnJS(activateLoupeAtIndexJS)(null, true);
      }
    };

    const loupeHoldMs = pickMode ? CONTACT_SHEET_LOUPE_PICK_HOLD_MS : 220;
    const baseLoupePan = Gesture.Pan()
      .activateAfterLongPress(loupeHoldMs)
      .hitSlop(edgeHitSlop)
      .blocksExternalGesture(nativeListGesture);
    const loupePan = (
      pickMode
        ? baseLoupePan
            .failOffsetX([-CONTACT_SHEET_LOUPE_MOVE_DEADZONE_DP, CONTACT_SHEET_LOUPE_MOVE_DEADZONE_DP])
            .failOffsetY([-CONTACT_SHEET_LOUPE_MOVE_DEADZONE_DP, CONTACT_SHEET_LOUPE_MOVE_DEADZONE_DP])
        : baseLoupePan
    )
      .onStart((e) => {
        'worklet';
        updateLoupeWorklet(e.x, e.y, true);
        loupeVisibleShared.value = isReduced ? 1 : withSpring(1, { damping: 20, stiffness: 320 });
      })
      .onUpdate((e) => {
        'worklet';
        updateLoupeWorklet(e.x, e.y, false);
      })
      .onFinalize(() => {
        'worklet';
        loupeVisibleShared.value = isReduced ? 0 : withTiming(0, { duration: 120 });
        loupeParallaxX.value = 0;
        loupeParallaxY.value = 0;
        lastHitIndexShared.value = -1;
        runOnJS(dismissLoupeJS)();
      });

    if (!pickMode) {
      return loupePan;
    }

    // Strict cone-angle horizontal sweep selection with dual-layer 22dp edge-back guard
    // and early vertical yield so native 60fps FlatList scroll never stalls.
    const sweepPan = Gesture.Pan()
      .manualActivation(true)
      .maxPointers(1)
      .hitSlop(edgeHitSlop)
      .blocksExternalGesture(nativeListGesture)
      .onTouchesDown((e, manager) => {
        'worklet';
        if (sweepActivated.value) {
          // Ignore accidental secondary touches while a sweep stroke is already active
          return;
        }
        const touch = e.allTouches[0];
        if (!touch || e.numberOfTouches > 1) {
          sweepBlockedByEdge.value = true;
          manager.fail();
          return;
        }
        if (isInsideContactSheetEdgeGuard(touch.x, vpW, CONTACT_SHEET_EDGE_GUARD_DP)) {
          sweepBlockedByEdge.value = true;
          manager.fail();
          return;
        }
        sweepBlockedByEdge.value = false;
        sweepTouchStartX.value = touch.x;
        sweepTouchStartY.value = touch.y;
      })
      .onTouchesMove((e, manager) => {
        'worklet';
        if (sweepActivated.value) {
          return;
        }
        if (sweepBlockedByEdge.value || e.numberOfTouches > 1) {
          manager.fail();
          return;
        }
        const touch = e.allTouches[0];
        if (!touch) return;
        const dx = touch.x - sweepTouchStartX.value;
        const dy = touch.y - sweepTouchStartY.value;
        const decision = classifySweepGestureDelta(dx, dy);
        if (decision === 'activate') {
          sweepActivated.value = true;
          manager.activate();
        } else if (decision === 'fail') {
          manager.fail();
        }
      })
      .onTouchesUp((_e, manager) => {
        'worklet';
        if (!sweepActivated.value) {
          manager.fail();
        }
      })
      .onTouchesCancelled((_e, manager) => {
        'worklet';
        sweepActivated.value = false;
        manager.fail();
        runOnJS(finalizeSweepJS)();
      })
      .onStart((e) => {
        'worklet';
        const count = itemCountShared.value;
        const clampedX = Math.max(
          m.horizontalPadding + 1,
          Math.min(m.viewportWidth - m.horizontalPadding - 1, e.x),
        );
        const anchorHit =
          resolveContactSheetIndexAtPoint(
            sweepTouchStartX.value,
            sweepTouchStartY.value,
            scrollOffsetShared.value,
            count,
            m,
          ) ??
          resolveContactSheetIndexAtPoint(clampedX, e.y, scrollOffsetShared.value, count, m);
        const curHit = resolveContactSheetIndexAtPoint(
          clampedX,
          e.y,
          scrollOffsetShared.value,
          count,
          m,
        );
        if (anchorHit !== null) {
          runOnJS(applySweepHitJS)(anchorHit, true);
          if (curHit !== null && curHit !== anchorHit) {
            runOnJS(applySweepHitJS)(curHit, false);
          }
        }
        runOnJS(updateSweepPointerJS)(e.x, e.y, true);
      })
      .onUpdate((e) => {
        'worklet';
        const clampedX = Math.max(
          m.horizontalPadding + 1,
          Math.min(m.viewportWidth - m.horizontalPadding - 1, e.x),
        );
        const hit = resolveContactSheetIndexAtPoint(
          clampedX,
          e.y,
          scrollOffsetShared.value,
          itemCountShared.value,
          m,
        );
        if (hit !== null) {
          runOnJS(applySweepHitJS)(hit, false);
        }
        runOnJS(updateSweepPointerJS)(e.x, e.y, true);
      })
      .onFinalize(() => {
        'worklet';
        sweepActivated.value = false;
        runOnJS(finalizeSweepJS)();
      });

    return Gesture.Race(sweepPan, loupePan);
  }, [
    activateLoupeAtIndexJS,
    applySweepHitJS,
    dismissLoupeJS,
    finalizeSweepJS,
    insets.bottom,
    itemCountShared,
    lastHitIndexShared,
    loupeLeftShared,
    loupeParallaxX,
    loupeParallaxY,
    loupeTopShared,
    loupeVisibleShared,
    nativeListGesture,
    pickMode,
    reducedMotion,
    scrollOffsetShared,
    sheetMetrics,
    stageHeight,
    sweepActivated,
    sweepBlockedByEdge,
    sweepTouchStartX,
    sweepTouchStartY,
    updateSweepPointerJS,
    viewportWidth,
  ]);

  const loupeAnimStyle = useAnimatedStyle(() => ({
    opacity: loupeVisibleShared.value,
    transform: [
      { translateX: loupeLeftShared.value },
      { translateY: loupeTopShared.value },
      { scale: 0.92 + loupeVisibleShared.value * 0.08 },
    ],
  }));

  const loupeInnerZoomStyle = useAnimatedStyle(() => ({
    transform:
      loupeZoomShared.value === 2
        ? [
            { translateX: loupeParallaxX.value },
            { translateY: loupeParallaxY.value },
            { scale: 2 },
          ]
        : [{ translateX: 0 }, { translateY: 0 }, { scale: 1 }],
  }));

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const y = event.nativeEvent.contentOffset.y;
      scrollOffsetShared.value = y;
      scrollOffsetJsRef.current = y;
      contentHeightJsRef.current = event.nativeEvent.contentSize.height;
    },
    [scrollOffsetShared],
  );

  const renderScrollComponent = useCallback(
    (props: ScrollViewProps) => (
      <ContactSheetScrollView {...props} listScrollRef={listScrollRef} />
    ),
    [],
  );

  const handleFramePress = useCallback(
    (asset: ImageListItem) => {
      if (pickMode) {
        void Haptics.selectionAsync().catch(() => {});
        setPickedIds((prev) =>
          prev.includes(asset.id) ? prev.filter((id) => id !== asset.id) : [...prev, asset.id],
        );
        return;
      }
      onSelectImage(asset.id);
    },
    [onSelectImage, pickMode],
  );

  const handleSelectAllLoaded = useCallback(() => {
    if (images.length === 0) return;
    void Haptics.selectionAsync().catch(() => {});
    setPickedIds(images.map((img) => img.id));
    setPreviewDeselectIds(new Set());
    if (hasMore) {
      onToast?.(`已选中当前已载入的 ${images.length} 项`);
    }
  }, [hasMore, images, onToast]);

  const handleClearSelection = useCallback(() => {
    if (pickedIds.length === 0) return;
    void Haptics.selectionAsync().catch(() => {});
    setPickedIds([]);
    setPreviewDeselectIds(new Set());
  }, [pickedIds.length]);

  const handleInvertSelection = useCallback(() => {
    if (images.length === 0) return;
    void Haptics.selectionAsync().catch(() => {});
    const currentSet = new Set(pickedIds);
    setPickedIds(images.filter((img) => !currentSet.has(img.id)).map((img) => img.id));
    setPreviewDeselectIds(new Set());
  }, [images, pickedIds]);

  const handleBatchToggleFavorite = useCallback(async () => {
    if (effectivePickedAssets.length === 0 || isMutatingQuick || isExpandingStacks) return;
    const targetFav = !dockCaps.allSelectedFavorite;
    const ids = effectivePickedAssets.map((a) => a.id);
    setIsMutatingQuick(true);
    try {
      const snapshot = await runWithDatabaseSpace(space, (db) =>
        captureBatchUndoSnapshot(db, ids),
      );
      await runWithDatabaseSpace(space, (db) => imageRepository.updateManyFavorite(db, ids, targetFav));
      for (const id of ids) {
        emitAssetPatched(space, id, { isFavorite: targetFav });
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      onChanged?.();
      showUndoSnackbar({
        message: targetFav ? `已收藏 ${ids.length} 项` : `已取消收藏 ${ids.length} 项`,
        undoLabel: '撤销',
        durationMs: 4800,
        onUndo: () => {
          void runWithDatabaseSpace(space, (db) => restoreBatchUndoSnapshot(db, snapshot))
            .then(() => {
              for (const item of snapshot.images) {
                emitAssetPatched(space, item.id, { isFavorite: item.isFavorite });
              }
              onChanged?.();
            })
            .catch(() => {});
        },
      });
    } catch (error) {
      onToast?.(error instanceof Error ? error.message : '更新收藏失败');
    } finally {
      setIsMutatingQuick(false);
    }
  }, [
    dockCaps.allSelectedFavorite,
    effectivePickedAssets,
    isExpandingStacks,
    isMutatingQuick,
    onChanged,
    onToast,
    showUndoSnackbar,
    space,
  ]);

  const handleConfirmBatchDelete = useCallback(async () => {
    const ids = effectivePickedAssets.map((a) => a.id);
    setIsDeleteConfirmVisible(false);
    if (ids.length === 0 || isMutatingQuick || isExpandingStacks) return;
    setIsMutatingQuick(true);
    try {
      const snapshot = await runWithDatabaseSpace(space, (db) =>
        captureBatchUndoSnapshot(db, ids),
      );
      await runWithDatabaseSpace(space, (db) => imageRepository.softDeleteMany(db, ids));
      emitTaxonomyChanged(space, 'all');
      for (const id of ids) {
        emitAssetDeleted(space, id);
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setPickedIds([]);
      setPreviewDeselectIds(new Set());
      if (onDeleted) {
        onDeleted();
      } else {
        onChanged?.();
      }
      showUndoSnackbar({
        message: `已将 ${ids.length} 项移入回收站`,
        undoLabel: '撤销',
        durationMs: 5200,
        onUndo: () => {
          void runWithDatabaseSpace(space, (db) => restoreBatchUndoSnapshot(db, snapshot))
            .then(() => {
              emitTaxonomyChanged(space, 'all');
              for (const item of snapshot.images) {
                emitAssetRestored(space, item.id);
              }
              onChanged?.();
              onToast?.('已恢复所选素材');
            })
            .catch(() => {
              onToast?.('恢复失败');
            });
        },
      });
    } catch (error) {
      onToast?.(error instanceof Error ? error.message : '移入回收站失败');
    } finally {
      setIsMutatingQuick(false);
    }
  }, [
    effectivePickedAssets,
    isExpandingStacks,
    isMutatingQuick,
    onChanged,
    onDeleted,
    onToast,
    showUndoSnackbar,
    space,
  ]);

  const handleCreateStackFromPicked = useCallback(async () => {
    if (!dockCaps.showStack || isCreatingStack || isExpandingStacks) return;
    setIsCreatingStack(true);
    try {
      const created = await runWithDatabaseSpace(space, (db) =>
        assetStackRepository.createOrMergeStack(
          db,
          effectivePickedAssets.map((a) => a.id),
        ),
      );
      for (const member of created.members) {
        emitAssetPatched(space, member.id, {});
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setPickedIds([]);
      setPreviewDeselectIds(new Set());
      setPickMode(false);
      onChanged?.();

      clearStackUndoSnapshot();
      stackUndoSnapshotRef.current = created.rollbackSnapshot;
      stackUndoTimerRef.current = setTimeout(() => {
        stackUndoSnapshotRef.current = null;
        stackUndoTimerRef.current = null;
      }, 5400);

      showUndoSnackbar({
        message: `已合为版本叠栈（共 ${created.members.length} 版）`,
        undoLabel: '撤销',
        durationMs: 5200,
        onUndo: () => {
          const snapshot = stackUndoSnapshotRef.current;
          clearStackUndoSnapshot();
          if (!snapshot) return;
          void runWithDatabaseSpace(space, (db) =>
            assetStackRepository.restoreMergeRollbackSnapshot(db, snapshot),
          )
            .then(() => {
              for (const member of created.members) {
                emitAssetPatched(space, member.id, {});
              }
              onChanged?.();
              onToast?.('已还原叠栈合并');
            })
            .catch(() => {
              onToast?.('撤销叠栈失败');
            });
        },
      });
    } catch (error) {
      onToast?.(error instanceof Error ? error.message : '创建叠栈失败');
    } finally {
      setIsCreatingStack(false);
    }
  }, [
    clearStackUndoSnapshot,
    dockCaps.showStack,
    effectivePickedAssets,
    isCreatingStack,
    isExpandingStacks,
    onChanged,
    onToast,
    showUndoSnackbar,
    space,
  ]);

  const renderRow = useCallback(
    ({ item: row }: ListRenderItemInfo<ContactSheetRow>) => (
      <View
        style={[
          styles.sheetRow,
          {
            gap: sheetMetrics.gap,
            height: sheetMetrics.rowHeight,
            paddingBottom: sheetMetrics.rowGap,
            paddingHorizontal: sheetMetrics.horizontalPadding,
          },
        ]}
      >
        {row.items.map((asset, colIdx) => {
          const globalIndex = row.startIndex + colIdx;
          const isLoupeTarget = loupeActiveIndex === globalIndex;
          const orderNum = pickedOrderMap.get(asset.id) ?? null;
          const isPicked = orderNum !== null;
          const isPreviewDeselect = previewDeselectIds.has(asset.id);
          const thumbUri =
            asset.coverThumbnailFileUri?.trim() ||
            asset.thumbnailFileUri?.trim() ||
            asset.originalFileUri;
          return (
            <Pressable
              accessibilityLabel={`底片 ${formatFilmFrameCode(globalIndex)} ${asset.originalFilename}`}
              accessibilityRole="button"
              key={asset.id}
              onPress={() => handleFramePress(asset)}
              style={[
                styles.frameCell,
                { width: sheetMetrics.cellWidth, height: sheetMetrics.cellHeight },
              ]}
            >
              <View
                style={[
                  styles.frameWindow,
                  { width: sheetMetrics.cellWidth, height: sheetMetrics.cellWidth },
                  isLoupeTarget && styles.frameWindowLoupeActive,
                  isPicked && styles.frameWindowPicked,
                  isPreviewDeselect && styles.frameWindowDeselectPreview,
                ]}
              >
                <SecureImage
                  contentFit="cover"
                  decodeTargetSize={{ width: 220, height: 220 }}
                  recyclingKey={`cs-${asset.id}`}
                  space={space}
                  style={[styles.frameImg, isPreviewDeselect && styles.frameImgDeselectFade]}
                  transition={0}
                  uri={thumbUri}
                />
                {isPreviewDeselect ? (
                  <View pointerEvents="none" style={styles.deselectFadeVeil} />
                ) : null}
                {asset.mediaType === 'video' ? (
                  <View pointerEvents="none" style={styles.videoGlyph}>
                    <Ionicons color={colors.gallery.darkroomInk} name="play" size={9} />
                  </View>
                ) : null}
                {asset.stackCount && asset.stackCount >= 2 ? (
                  <View pointerEvents="none" style={styles.miniStackTag}>
                    <Text style={styles.miniStackText}>
                      {String(asset.stackCount).padStart(2, '0')}
                    </Text>
                  </View>
                ) : null}
                {isPicked ? (
                  <View pointerEvents="none" style={styles.pickOrderBadge}>
                    <Text style={styles.pickOrderText}>
                      {String(orderNum).padStart(2, '0')}
                    </Text>
                  </View>
                ) : isPreviewDeselect ? (
                  <View pointerEvents="none" style={styles.deselectPreviewBadge}>
                    <Ionicons color="rgba(244,244,242,0.72)" name="remove" size={10} />
                  </View>
                ) : null}
              </View>
              <View style={styles.frameLabelRow}>
                <Text numberOfLines={1} style={styles.frameCodeText}>
                  {formatFilmFrameCode(globalIndex)}
                </Text>
                {asset.isFavorite ? <View style={styles.frameFavDot} /> : null}
              </View>
            </Pressable>
          );
        })}
      </View>
    ),
    [handleFramePress, loupeActiveIndex, pickedOrderMap, previewDeselectIds, sheetMetrics, space],
  );

  const getRowLayout = useCallback(
    (_: unknown, index: number) => ({
      index,
      length: sheetMetrics.rowHeight,
      offset: sheetMetrics.topPadding + sheetMetrics.rowHeight * index,
    }),
    [sheetMetrics.rowHeight, sheetMetrics.topPadding],
  );

  const activeLoupeAsset =
    loupeActiveIndex != null && loupeActiveIndex >= 0 && loupeActiveIndex < images.length
      ? images[loupeActiveIndex]
      : null;
  const activeLoupeThumbUri =
    activeLoupeAsset?.coverThumbnailFileUri?.trim() ||
    activeLoupeAsset?.thumbnailFileUri?.trim() ||
    activeLoupeAsset?.originalFileUri ||
    '';
  const shouldUseHdLoupe =
    loupeHdIndex != null &&
    loupeHdIndex === loupeActiveIndex &&
    activeLoupeAsset != null &&
    activeLoupeAsset.mediaType !== 'video' &&
    Boolean(activeLoupeAsset.originalFileUri?.trim());
  const activeLoupeUri = shouldUseHdLoupe
    ? activeLoupeAsset!.originalFileUri
    : activeLoupeThumbUri;

  const hasSelection = effectivePickedAssets.length > 0;
  const hasExpandedStacks = effectivePickedAssets.length > pickedAssets.length;
  const resolvedSingleIpId = dockCaps.singleIpId ?? (pickedAssets.length === 0 ? ipId ?? null : null);
  const totalFramesLabel = `${String(images.length).padStart(2, '0')}${hasMore ? '+' : ''}`;
  const isBusyMutation = isMutatingQuick || isExpandingStacks;

  return (
    <InWindowModal
      animationType="fade"
      onRequestClose={onClose}
      overlayOrder={42}
      visible={visible}
    >
      <View style={styles.root}>
        {/* Top Silent Monochrome Darkroom Rail */}
        <View style={[styles.topBar, { paddingTop: Math.max(statusBarTop + spacing[1], spacing[4]) }]}>
          <Pressable
            accessibilityLabel="关闭 35mm 光学接触表"
            accessibilityRole="button"
            hitSlop={10}
            onPress={onClose}
            style={({ pressed }) => [styles.topIconBtn, pressed && styles.pressed]}
          >
            <Ionicons color={colors.gallery.darkroomInk} name="close" size={20} />
          </Pressable>

          <View style={styles.titleBlock}>
            <Text numberOfLines={1} style={styles.titleText}>
              {title || '35MM 接触表'}
            </Text>
            <Text numberOfLines={1} style={styles.subtitleText}>
              {pickMode
                ? hasExpandedStacks
                  ? `已选 ${String(pickedAssets.length).padStart(2, '0')} 格（共 ${effectivePickedAssets.length} 项） / ${totalFramesLabel} FRAMES`
                  : `已选 ${String(pickedAssets.length).padStart(2, '0')} / ${totalFramesLabel} FRAMES`
                : `${totalFramesLabel} FRAMES · 长按唤出光学放大镜`}
            </Text>
          </View>

          <View style={styles.topControls}>
            {pickMode ? (
              <>
                <Pressable
                  accessibilityLabel={hasMore ? '全选当前已载入画幅' : '全选当前列表'}
                  accessibilityRole="button"
                  disabled={images.length === 0}
                  onPress={handleSelectAllLoaded}
                  style={({ pressed }) => [
                    styles.controlChip,
                    images.length === 0 && styles.pickBtnDisabled,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.controlChipText}>全选</Text>
                </Pressable>
                <Pressable
                  accessibilityLabel="反选"
                  accessibilityRole="button"
                  disabled={images.length === 0}
                  onPress={handleInvertSelection}
                  style={({ pressed }) => [
                    styles.controlChip,
                    images.length === 0 && styles.pickBtnDisabled,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.controlChipText}>反选</Text>
                </Pressable>
                {pickedIds.length > 0 ? (
                  <Pressable
                    accessibilityLabel="清空已选并保留选片态"
                    accessibilityRole="button"
                    onPress={handleClearSelection}
                    style={({ pressed }) => [styles.controlChip, pressed && styles.pressed]}
                  >
                    <Text style={styles.controlChipText}>清空</Text>
                  </Pressable>
                ) : null}
              </>
            ) : (
              <>
                <Pressable
                  accessibilityLabel={`切换放大镜倍率，当前 ${loupeZoom}.0x`}
                  accessibilityRole="button"
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => {});
                    setLoupeZoom((z) => (z === 1 ? 2 : 1));
                  }}
                  style={({ pressed }) => [
                    styles.controlChip,
                    loupeZoom === 2 && styles.controlChipActive,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[styles.controlChipText, loupeZoom === 2 && styles.controlChipTextActive]}>
                    {loupeZoom}.0×
                  </Text>
                </Pressable>

                <Pressable
                  accessibilityLabel={`切换列数，当前 ${columns} 列`}
                  accessibilityRole="button"
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => {});
                    setColumns((c) => (c === 4 ? 5 : 4));
                  }}
                  style={({ pressed }) => [styles.controlChip, pressed && styles.pressed]}
                >
                  <Text style={styles.controlChipText}>{columns}列</Text>
                </Pressable>
              </>
            )}

            <Pressable
              accessibilityLabel={pickMode ? '退出选片模式' : '开启选片模式'}
              accessibilityRole="button"
              accessibilityState={{ selected: pickMode }}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => {});
                setPickMode((prev) => {
                  if (prev) {
                    setPickedIds([]);
                    setPreviewDeselectIds(new Set());
                  }
                  return !prev;
                });
              }}
              style={({ pressed }) => [
                styles.controlChip,
                pickMode && styles.controlChipActive,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.controlChipText, pickMode && styles.controlChipTextActive]}>
                {pickMode ? '完成' : '选片'}
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Contact Sheet Grid + 22dp 35mm Sprocket Rails + Cone-Angle Sweep & Loupe Stage */}
        <GestureDetector gesture={stageGesture}>
          <View
            collapsable={false}
            onLayout={(e) => {
              const nextH = e.nativeEvent.layout.height;
              if (nextH > 0) setStageHeight(nextH);
            }}
            style={styles.stage}
          >
            <SprocketRailColumn height={stageHeight} side="left" />
            <SprocketRailColumn height={stageHeight} side="right" />

            {images.length === 0 ? (
              <View style={styles.emptyStage}>
                <Ionicons color="rgba(240, 237, 232, 0.36)" name="film-outline" size={32} />
                <Text style={styles.emptyTitle}>当前暂无底片素材</Text>
                <Text style={styles.emptySub}>返回画廊或调整筛选条件后可继续检视</Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={onClose}
                  style={({ pressed }) => [styles.emptyActionBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.emptyActionText}>返回</Text>
                </Pressable>
              </View>
            ) : (
              <FlatList
                contentContainerStyle={{
                  paddingTop: sheetMetrics.topPadding,
                  paddingBottom: listBottomPad,
                }}
                data={rows}
                extraData={{ loupeActiveIndex, pickedIds, previewDeselectIds }}
                getItemLayout={getRowLayout}
                initialNumToRender={10}
                key={`cs-cols-${columns}`}
                keyExtractor={(row) => `row-${row.rowIndex}`}
                ListFooterComponent={
                  isLoadingMore ? (
                    <View style={styles.loadMoreWrap}>
                      <ActivityIndicator color={colors.gallery.darkroomMuted} size="small" />
                    </View>
                  ) : null
                }
                maxToRenderPerBatch={10}
                onContentSizeChange={(_w, h) => {
                  if (h > 0) {
                    contentHeightJsRef.current = h;
                  }
                }}
                onEndReached={hasMore && !isLoadingMore ? onLoadMore : undefined}
                onEndReachedThreshold={0.45}
                onScroll={handleScroll}
                ref={flatListRef}
                removeClippedSubviews={false}
                renderItem={renderRow}
                renderScrollComponent={renderScrollComponent}
                scrollEventThrottle={16}
                showsVerticalScrollIndicator={false}
                windowSize={7}
              />
            )}

            {/* Slim Floating Contextual Capsule above bottom dock (Compare / Stack) — zero dock jump */}
            {pickMode && (dockCaps.showCompare || dockCaps.showStack) ? (
              <View pointerEvents="box-none" style={styles.floatingContextWrap}>
                <View style={styles.floatingContextCapsule}>
                  {dockCaps.showCompare ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        setComparePair({
                          a: effectivePickedPhotos[0],
                          b: effectivePickedPhotos[1],
                          candidates: effectivePickedPhotos,
                        });
                      }}
                      style={({ pressed }) => [styles.floatingContextBtn, pressed && styles.pressed]}
                    >
                      <Ionicons color={colors.gallery.darkroomInk} name="contrast-outline" size={13} />
                      <Text style={styles.floatingContextText}>灯箱对比</Text>
                    </Pressable>
                  ) : null}

                  {dockCaps.showCompare && dockCaps.showStack ? (
                    <View style={styles.floatingContextDivider} />
                  ) : null}

                  {dockCaps.showStack ? (
                    <Pressable
                      accessibilityRole="button"
                      disabled={isCreatingStack || isExpandingStacks}
                      onPress={() => void handleCreateStackFromPicked()}
                      style={({ pressed }) => [
                        styles.floatingContextBtn,
                        (isCreatingStack || isExpandingStacks) && styles.pickBtnDisabled,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Ionicons color={colors.gallery.darkroomInk} name="layers-outline" size={13} />
                      <Text style={styles.floatingContextText}>
                        {isCreatingStack ? '建栈中' : '叠为版本栈'}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            ) : null}

            {/* One-time quiet sweep whisper hint (permanently silenced after first successful sweep) */}
            {showSweepHint && images.length > 0 ? (
              <Animated.View
                entering={reducedMotion ? undefined : FadeIn.duration(180)}
                exiting={reducedMotion ? undefined : FadeOut.duration(260)}
                pointerEvents="none"
                style={[
                  styles.sweepWhisperPill,
                  (dockCaps.showCompare || dockCaps.showStack) && styles.sweepWhisperRaised,
                ]}
              >
                <Text style={styles.sweepWhisperText}>横向滑动连选 · 回滑撤销 · 静置长按放大镜</Text>
              </Animated.View>
            ) : null}

            {/* Floating Optical Loupe Lens */}
            {activeLoupeAsset ? (
              <Animated.View pointerEvents="none" style={[styles.loupeShell, loupeAnimStyle]}>
                <View style={styles.loupeLens}>
                  <Animated.View style={[styles.loupeImg, loupeInnerZoomStyle]}>
                    <SecureImage
                      contentFit={loupeZoom === 1 ? 'contain' : 'cover'}
                      decodeTargetSize={
                        shouldUseHdLoupe ? { width: 720, height: 720 } : { width: 280, height: 280 }
                      }
                      placeholder={activeLoupeThumbUri ? { uri: activeLoupeThumbUri } : undefined}
                      recyclingKey={`loupe-${activeLoupeAsset.id}-${loupeZoom}`}
                      space={space}
                      style={styles.loupeImg}
                      transition={0}
                      uri={activeLoupeUri}
                    />
                  </Animated.View>
                  <View style={styles.loupeCrossH} />
                  <View style={styles.loupeCrossV} />
                </View>
                <View style={styles.loupeReadout}>
                  <Text numberOfLines={1} style={styles.loupeReadoutText}>
                    {formatFilmFrameCode(loupeActiveIndex ?? 0)} · {activeLoupeAsset.width}×
                    {activeLoupeAsset.height}
                    {activeLoupeAsset.isFavorite ? ' · ★' : ''}
                    {loupeZoom === 2 ? ' · 2×' : ''}
                  </Text>
                </View>
              </Animated.View>
            ) : null}
          </View>
        </GestureDetector>

        {/* Silent-chrome Bottom Darkroom Editing Dock (Fixed 5-slot layout: 入组·标签·收藏·删除·更多) */}
        {pickMode ? (
          <View
            style={[
              styles.pickDock,
              { paddingBottom: Math.max(insets.bottom + spacing[2], spacing[3]) },
            ]}
          >
            {enableBatchManagement ? (
              <View style={styles.coreActionRow}>
                <Pressable
                  accessibilityLabel="批量入组"
                  accessibilityRole="button"
                  disabled={!hasSelection || isBusyMutation}
                  onPress={() => {
                    if (!dockCaps.canGroup) {
                      onToast?.('跨 IP 选片暂不支持统一入组，请先筛选单 IP 或使用标签');
                      return;
                    }
                    setEditSheetMode('group');
                  }}
                  style={({ pressed }) => [
                    styles.coreActionBtn,
                    (!hasSelection || !dockCaps.canGroup || isBusyMutation) && styles.pickBtnDisabled,
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons color={colors.gallery.darkroomInk} name="folder-outline" size={16} />
                  <Text style={styles.coreActionText}>入组</Text>
                </Pressable>

                <Pressable
                  accessibilityLabel="批量标签"
                  accessibilityRole="button"
                  disabled={!hasSelection || isBusyMutation}
                  onPress={() => setEditSheetMode('tags')}
                  style={({ pressed }) => [
                    styles.coreActionBtn,
                    (!hasSelection || isBusyMutation) && styles.pickBtnDisabled,
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons color={colors.gallery.darkroomInk} name="pricetag-outline" size={15} />
                  <Text style={styles.coreActionText}>标签</Text>
                </Pressable>

                <Pressable
                  accessibilityLabel={dockCaps.allSelectedFavorite ? '取消收藏' : '批量收藏'}
                  accessibilityRole="button"
                  disabled={!hasSelection || isBusyMutation}
                  onPress={() => void handleBatchToggleFavorite()}
                  style={({ pressed }) => [
                    styles.coreActionBtn,
                    (!hasSelection || isBusyMutation) && styles.pickBtnDisabled,
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons
                    color={dockCaps.allSelectedFavorite ? colors.semantic.favorite : colors.gallery.darkroomInk}
                    name={dockCaps.allSelectedFavorite ? 'star' : 'star-outline'}
                    size={16}
                  />
                  <Text numberOfLines={1} style={styles.coreActionText}>
                    {dockCaps.allSelectedFavorite ? '取消收藏' : '收藏'}
                  </Text>
                </Pressable>

                <Pressable
                  accessibilityLabel="批量移入回收站"
                  accessibilityRole="button"
                  disabled={!hasSelection || isBusyMutation}
                  onPress={() => setIsDeleteConfirmVisible(true)}
                  style={({ pressed }) => [
                    styles.coreActionBtn,
                    (!hasSelection || isBusyMutation) && styles.pickBtnDisabled,
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons color="#E06C62" name="trash-outline" size={16} />
                  <Text style={[styles.coreActionText, styles.coreActionDangerText]}>删除</Text>
                </Pressable>

                <Pressable
                  accessibilityLabel="更多批量操作"
                  accessibilityRole="button"
                  disabled={!hasSelection || !dockCaps.showMoreMenu || isBusyMutation}
                  onPress={() => setEditSheetMode('more')}
                  style={({ pressed }) => [
                    styles.coreActionBtn,
                    (!hasSelection || !dockCaps.showMoreMenu || isBusyMutation) && styles.pickBtnDisabled,
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons color={colors.gallery.darkroomInk} name="ellipsis-horizontal" size={16} />
                  <Text style={styles.coreActionText}>更多</Text>
                </Pressable>
              </View>
            ) : (
              <View style={styles.legacyPickRow}>
                <Text style={styles.pickCountText}>
                  已选 {String(pickedAssets.length).padStart(2, '0')} 张
                </Text>
                {pickedAssets.length > 0 ? (
                  <Pressable
                    onPress={handleClearSelection}
                    style={({ pressed }) => [styles.pickClearBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.pickClearText}>清空</Text>
                  </Pressable>
                ) : null}
              </View>
            )}
          </View>
        ) : null}

        <ContactSheetDarkroomSheet
          currentGroupId={currentGroupId}
          mode={editSheetMode}
          onClearSelection={handleClearSelection}
          onClose={() => setEditSheetMode(null)}
          onMutated={() => onChanged?.()}
          onOpenMode={setEditSheetMode}
          onSendToAi={onSendToAi}
          onToast={onToast}
          selectedAssets={effectivePickedAssets}
          showMoveIp={dockCaps.showMoveIp}
          showSendToAi={dockCaps.showSendToAi}
          singleIpId={resolvedSingleIpId}
          space={space}
        />

        <AppDialog
          danger
          message={
            hasExpandedStacks
              ? `将所选 ${effectivePickedAssets.length} 项素材（含版本栈全部成员）移入回收站，原图与缩略图仍保留在本地私有存储。`
              : `将所选 ${effectivePickedAssets.length} 项素材移入回收站，原图与缩略图仍保留在本地私有存储。`
          }
          onClose={() => setIsDeleteConfirmVisible(false)}
          onPrimary={() => void handleConfirmBatchDelete()}
          primaryLabel="移入回收站"
          space={space}
          title="移入回收站"
          visible={isDeleteConfirmVisible}
        />

        <LightboxCompareModal
          candidates={comparePair?.candidates}
          imageA={comparePair?.a ?? null}
          imageB={comparePair?.b ?? null}
          onClose={() => setComparePair(null)}
          onMutated={onChanged}
          onOpenViewer={(img) => onSelectImage(img.id)}
          onToast={onToast}
          space={space}
          visible={Boolean(comparePair)}
        />

        <PersonalStealthCurtain space={space} />
      </View>
    </InWindowModal>
  );
});

const styles = StyleSheet.create({
  root: {
    backgroundColor: colors.gallery.darkroomBg,
    flex: 1,
  },
  topBar: {
    alignItems: 'center',
    borderBottomColor: colors.gallery.spineLineDark,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: spacing[2],
    paddingHorizontal: spacing[2],
  },
  topIconBtn: {
    alignItems: 'center',
    height: metrics.minTouchSize,
    justifyContent: 'center',
    width: metrics.minTouchSize,
  },
  titleBlock: {
    flex: 1,
    gap: 2,
    marginRight: spacing[2],
  },
  titleText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.base,
    fontSize: 13.5,
    fontWeight: '600',
  },
  subtitleText: {
    color: colors.gallery.darkroomMuted,
    fontFamily: typography.family.mono,
    fontSize: 9.5,
    fontVariant: ['tabular-nums'],
    letterSpacing: 0.4,
  },
  topControls: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4,
  },
  controlChip: {
    alignItems: 'center',
    borderColor: 'rgba(255, 255, 255, 0.2)',
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
    minHeight: 28,
    paddingHorizontal: 6.5,
  },
  controlChipActive: {
    backgroundColor: colors.gallery.darkroomInk,
    borderColor: colors.gallery.darkroomInk,
  },
  controlChipText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.mono,
    fontSize: 10.5,
    fontVariant: ['tabular-nums'],
  },
  controlChipTextActive: {
    color: colors.gallery.darkroomBg,
    fontWeight: '600',
  },
  stage: {
    flex: 1,
    position: 'relative',
  },
  sprocketRail: {
    alignItems: 'center',
    bottom: 0,
    gap: 16,
    overflow: 'hidden',
    paddingTop: 14,
    position: 'absolute',
    top: 0,
    width: CONTACT_SHEET_EDGE_GUARD_DP,
    zIndex: 2,
  },
  sprocketLeft: {
    left: 0,
  },
  sprocketRight: {
    right: 0,
  },
  sprocketHole: {
    borderColor: 'rgba(255, 255, 255, 0.085)',
    borderRadius: 1.5,
    borderWidth: StyleSheet.hairlineWidth,
    height: 11,
    width: 6,
  },
  sheetRow: {
    flexDirection: 'row',
  },
  frameCell: {
    overflow: 'hidden',
  },
  frameWindow: {
    backgroundColor: colors.gallery.darkroomSurface,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 2,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    position: 'relative',
  },
  frameWindowLoupeActive: {
    borderColor: colors.gallery.darkroomInk,
    borderWidth: 1.5,
  },
  frameWindowPicked: {
    borderColor: DARKROOM_WAX_RED,
    borderWidth: 1.75,
  },
  frameWindowDeselectPreview: {
    borderColor: 'rgba(244, 244, 242, 0.56)',
    borderRadius: 2,
    borderStyle: 'dashed',
    borderWidth: 1.5,
  },
  frameImg: {
    height: '100%',
    width: '100%',
  },
  frameImgDeselectFade: {
    opacity: 0.44,
  },
  deselectFadeVeil: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(10, 11, 14, 0.36)',
  },
  videoGlyph: {
    alignItems: 'center',
    backgroundColor: 'rgba(10, 10, 12, 0.72)',
    borderRadius: 2,
    bottom: 3,
    height: 15,
    justifyContent: 'center',
    left: 3,
    position: 'absolute',
    width: 15,
  },
  miniStackTag: {
    backgroundColor: 'rgba(10, 10, 12, 0.76)',
    borderRadius: 2,
    paddingHorizontal: 3,
    paddingVertical: 1,
    position: 'absolute',
    right: 3,
    top: 3,
  },
  miniStackText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.mono,
    fontSize: 8,
    fontVariant: ['tabular-nums'],
  },
  pickOrderBadge: {
    alignItems: 'center',
    backgroundColor: DARKROOM_WAX_RED,
    borderRadius: 3,
    height: 16,
    justifyContent: 'center',
    left: 3,
    minWidth: 18,
    paddingHorizontal: 3,
    position: 'absolute',
    top: 3,
  },
  pickOrderText: {
    color: '#F8F6F2',
    fontFamily: typography.family.mono,
    fontSize: 8.5,
    fontVariant: ['tabular-nums'],
    fontWeight: '700',
  },
  deselectPreviewBadge: {
    alignItems: 'center',
    backgroundColor: 'rgba(18, 19, 22, 0.76)',
    borderColor: 'rgba(244, 244, 242, 0.45)',
    borderRadius: 3,
    borderWidth: StyleSheet.hairlineWidth,
    height: 16,
    justifyContent: 'center',
    left: 3,
    position: 'absolute',
    top: 3,
    width: 18,
  },
  frameLabelRow: {
    alignItems: 'center',
    flexDirection: 'row',
    height: 16,
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  frameCodeText: {
    color: colors.gallery.darkroomMuted,
    fontFamily: typography.family.mono,
    fontSize: 8.5,
    fontVariant: ['tabular-nums'],
    letterSpacing: 0.4,
  },
  frameFavDot: {
    backgroundColor: colors.semantic.favorite,
    borderRadius: 2,
    height: 4,
    width: 4,
  },
  sweepWhisperPill: {
    alignSelf: 'center',
    backgroundColor: 'rgba(16, 17, 20, 0.90)',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    bottom: 14,
    paddingHorizontal: 14,
    paddingVertical: 7,
    position: 'absolute',
    zIndex: 20,
  },
  sweepWhisperRaised: {
    bottom: 58,
  },
  sweepWhisperText: {
    color: 'rgba(240, 237, 232, 0.80)',
    fontFamily: typography.family.mono,
    fontSize: 10.5,
    letterSpacing: 0.3,
  },
  emptyStage: {
    alignItems: 'center',
    flex: 1,
    gap: 8,
    justifyContent: 'center',
    paddingHorizontal: spacing[6],
  },
  emptyTitle: {
    ...typography.createControlLabelStyle(14.5),
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.sansMedium,
    marginTop: 4,
  },
  emptySub: {
    ...typography.createControlLabelStyle(12),
    color: colors.gallery.darkroomMuted,
    textAlign: 'center',
  },
  emptyActionBtn: {
    borderColor: 'rgba(255, 255, 255, 0.22)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    marginTop: 8,
    paddingHorizontal: 18,
    paddingVertical: 8,
  },
  emptyActionText: {
    ...typography.createControlLabelStyle(12.5),
    color: colors.gallery.darkroomInk,
  },
  floatingContextWrap: {
    alignItems: 'center',
    bottom: 12,
    left: 0,
    position: 'absolute',
    right: 0,
    zIndex: 25,
  },
  floatingContextCapsule: {
    alignItems: 'center',
    backgroundColor: 'rgba(18, 19, 23, 0.94)',
    borderColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    overflow: 'hidden',
    paddingHorizontal: 4,
    paddingVertical: 3,
  },
  floatingContextBtn: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 5,
    height: 30,
    paddingHorizontal: 12,
  },
  floatingContextDivider: {
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    height: 14,
    width: StyleSheet.hairlineWidth,
  },
  floatingContextText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.mono,
    fontSize: 10.5,
  },
  loadMoreWrap: {
    alignItems: 'center',
    paddingVertical: spacing[4],
  },
  loupeShell: {
    backgroundColor: '#0E0E11',
    borderColor: 'rgba(255, 255, 255, 0.88)',
    borderRadius: 6,
    borderWidth: 1,
    elevation: 16,
    left: 0,
    overflow: 'hidden',
    position: 'absolute',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.55,
    shadowRadius: 18,
    top: 0,
    width: LOUPE_SIZE,
    zIndex: 40,
  },
  loupeLens: {
    alignItems: 'center',
    backgroundColor: '#0E0E11',
    height: LOUPE_SIZE,
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
    width: LOUPE_SIZE,
  },
  loupeImg: {
    height: '100%',
    width: '100%',
  },
  loupeCrossH: {
    backgroundColor: 'rgba(255, 255, 255, 0.24)',
    height: StyleSheet.hairlineWidth,
    position: 'absolute',
    width: 14,
  },
  loupeCrossV: {
    backgroundColor: 'rgba(255, 255, 255, 0.24)',
    height: 14,
    position: 'absolute',
    width: StyleSheet.hairlineWidth,
  },
  loupeReadout: {
    alignItems: 'center',
    backgroundColor: '#09090B',
    borderTopColor: 'rgba(255, 255, 255, 0.14)',
    borderTopWidth: StyleSheet.hairlineWidth,
    height: LOUPE_READOUT_HEIGHT,
    justifyContent: 'center',
    paddingHorizontal: spacing[2],
  },
  loupeReadoutText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.mono,
    fontSize: 9.5,
    fontVariant: ['tabular-nums'],
    letterSpacing: 0.4,
  },
  pickDock: {
    backgroundColor: '#111215',
    borderTopColor: colors.gallery.spineLineDark,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing[2],
    paddingTop: spacing[1.5],
  },
  coreActionRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-around',
  },
  coreActionBtn: {
    alignItems: 'center',
    flex: 1,
    gap: 4,
    minHeight: 44,
    justifyContent: 'center',
  },
  coreActionText: {
    ...typography.createControlLabelStyle(11),
    color: 'rgba(240, 237, 232, 0.84)',
  },
  coreActionDangerText: {
    color: '#E06C62',
  },
  legacyPickRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: spacing[1],
    paddingVertical: 4,
  },
  pickCountText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.mono,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  pickBtnDisabled: {
    opacity: 0.34,
  },
  pickClearBtn: {
    paddingHorizontal: spacing[1.5],
    paddingVertical: 6,
  },
  pickClearText: {
    color: colors.gallery.darkroomMuted,
    fontFamily: typography.family.mono,
    fontSize: 10.5,
  },
  pressed: {
    opacity: 0.72,
  },
});
