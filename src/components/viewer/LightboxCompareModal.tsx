import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  PixelRatio,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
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
import { colors, radius, spacing, typography } from '../../design/tokens';
import {
  emitAssetDeleted,
  emitAssetPatched,
  emitAssetRestored,
  getAssetMutationVersion,
} from '../../services/assetMutationEvents';
import { saveImageToSystemAlbum } from '../../services/mediaLibraryService';
import { clampViewerBoxToBudget } from '../../utils/imageViewerMath';
import {
  applyLockedRelativeTransform,
  applyUnlockedBTransform,
  canCullLightboxSlot,
  clampLightboxNumber,
  resolveLightboxAfterCull,
  resolveNextChallengerId,
} from '../../utils/lightboxTransformMath';
import { AppActionSheet, type AppActionSheetItem } from '../AppActionSheet';
import { useToast } from '../AppToast';
import { InWindowModal } from '../InWindowModal';
import { PersonalStealthCurtain } from '../PersonalStealthCurtain';
import { useOnRouteResume } from '../RootOverlayPortal';
import { SecureImage } from '../SecureImage';

export type LightboxCompareMode = 'curtain' | 'split' | 'flicker';

const MODE_OPTIONS: ReadonlyArray<{ id: LightboxCompareMode; label: string }> = [
  { id: 'curtain', label: '幕帘' },
  { id: 'split', label: '分屏' },
  { id: 'flicker', label: '瞬切' },
];

interface CulledHistoryEntry {
  image: ImageListItem;
  culledSlot: 'A' | 'B';
  previousIndex: number;
}

export interface LightboxCompareModalProps {
  visible: boolean;
  imageA: ImageListItem | null;
  imageB: ImageListItem | null;
  candidates?: ImageListItem[];
  stackId?: number | null;
  space: PixorySpace;
  onClose: () => void;
  onOpenViewer?: (image: ImageListItem) => void;
  onSetStackCover?: (assetId: number) => Promise<void> | void;
  onToast?: (message: string) => void;
  onMutated?: () => void;
}

function buildInitialPool(
  imageA: ImageListItem | null,
  imageB: ImageListItem | null,
  candidates?: ImageListItem[],
): ImageListItem[] {
  const seen = new Set<number>();
  const out: ImageListItem[] = [];
  const push = (item: ImageListItem | null | undefined) => {
    if (!item || item.mediaType === 'video' || seen.has(item.id)) return;
    seen.add(item.id);
    out.push(item);
  };
  push(imageA);
  push(imageB);
  if (candidates) {
    for (const c of candidates) {
      push(c);
    }
  }
  return out;
}

/**
 * 60fps Pro Lightbox Cull & Align Studio:
 * - King-of-the-Hill Cull Flow: pin champion (📌) with accidental-delete guard, step challengers
 *   (‹ ›) or swap from collapsible candidate filmstrip, top-bar Undo cull (restores soft-delete),
 *   and clean Final Winner bar when reduced to 1 survivor.
 * - Decouple-Align & Re-Lock (🔗 / 🔓): unlock to align B independently (with 50% onion-skin
 *   overlay and disabled curtain handle in curtain mode), re-lock with ONE shared effective scale
 *   multiplier `kEff` for zero boundary drift across 0.5x..10x.
 * - Compact 360dp-safe 6-action bottom verdict bar (`★ A | ✕ A | ⇄ | ✕ B | ★ B | ···`) + darkroom
 *   action sheet (full-screen inspect A/B with lossless return, stack A+B with exact rollback undo,
 *   set stack cover, save to album).
 */
export const LightboxCompareModal = memo(function LightboxCompareModal({
  visible,
  imageA: propImageA,
  imageB: propImageB,
  candidates: propCandidates,
  stackId = null,
  space,
  onClose,
  onOpenViewer,
  onSetStackCover,
  onToast,
  onMutated,
}: LightboxCompareModalProps) {
  const insets = useSafeAreaInsets();
  const { showUndoSnackbar } = useToast();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const isLandscape = screenWidth > screenHeight;

  const [mode, setMode] = useState<LightboxCompareMode>('curtain');
  const [pool, setPool] = useState<ImageListItem[]>([]);
  const [slotAId, setSlotAId] = useState<number | null>(null);
  const [slotBId, setSlotBId] = useState<number | null>(null);
  const [pinnedId, setPinnedId] = useState<number | null>(null);
  const [isTransformLocked, setIsTransformLocked] = useState(true);
  const [isQueueExpanded, setIsQueueExpanded] = useState(false);
  const [queueAssignTarget, setQueueAssignTarget] = useState<'A' | 'B'>('B');
  const [flickerHoldingB, setFlickerHoldingB] = useState(false);
  const [favMap, setFavMap] = useState<Record<number, boolean>>({});
  const [culledHistory, setCulledHistory] = useState<CulledHistoryEntry[]>([]);
  const [isMutating, setIsMutating] = useState(false);
  const [isMoreSheetVisible, setIsMoreSheetVisible] = useState(false);
  const [confirmDeleteSlot, setConfirmDeleteSlot] = useState<'A' | 'B' | null>(null);

  const confirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stackUndoSnapshotRef = useRef<AssetStackMergeRollbackSnapshot | null>(null);
  const stackUndoExpiryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wasVisibleRef = useRef(false);
  const propImageARef = useRef(propImageA);
  propImageARef.current = propImageA;
  const propImageBRef = useRef(propImageB);
  propImageBRef.current = propImageB;
  const propCandidatesRef = useRef(propCandidates);
  propCandidatesRef.current = propCandidates;

  const queueStripHeight = isQueueExpanded && pool.length > 2 ? 64 : 0;
  const stageHeight = Math.max(
    220,
    screenHeight - insets.top - insets.bottom - 148 - queueStripHeight,
  );
  const stageWidth = screenWidth;
  const splitHalfWidth = isLandscape ? Math.floor((stageWidth - 1) / 2) : stageWidth;
  const splitHalfHeight = isLandscape ? stageHeight : Math.floor((stageHeight - 1) / 2);

  // Dual independent UI-thread transforms strictly rendered in [translateX, translateY, scale] order
  const scaleA = useSharedValue(1);
  const txA = useSharedValue(0);
  const tyA = useSharedValue(0);
  const scaleB = useSharedValue(1);
  const txB = useSharedValue(0);
  const tyB = useSharedValue(0);

  const startSA = useSharedValue(1);
  const startTxA = useSharedValue(0);
  const startTyA = useSharedValue(0);
  const startSB = useSharedValue(1);
  const startTxB = useSharedValue(0);
  const startTyB = useSharedValue(0);
  const pinchFocalX = useSharedValue(0);
  const pinchFocalY = useSharedValue(0);
  const isPinchingLightbox = useSharedValue(false);
  const isTransformLockedShared = useSharedValue(true);

  // Curtain wipe divider ratio [0.05, 0.95]
  const splitRatio = useSharedValue(0.5);
  const savedSplitRatio = useSharedValue(0.5);
  const crossedMidpointRef = useRef(false);

  useEffect(() => {
    isTransformLockedShared.value = isTransformLocked;
  }, [isTransformLocked, isTransformLockedShared]);

  const clearStackUndoSnapshot = useCallback(() => {
    stackUndoSnapshotRef.current = null;
    if (stackUndoExpiryRef.current) {
      clearTimeout(stackUndoExpiryRef.current);
      stackUndoExpiryRef.current = null;
    }
  }, []);

  const resetTransformsImmediate = useCallback(() => {
    scaleA.value = 1;
    txA.value = 0;
    tyA.value = 0;
    scaleB.value = 1;
    txB.value = 0;
    tyB.value = 0;
    startSA.value = 1;
    startTxA.value = 0;
    startTyA.value = 0;
    startSB.value = 1;
    startTxB.value = 0;
    startTyB.value = 0;
    setIsTransformLocked(true);
  }, [scaleA, scaleB, startSA, startSB, startTxA, startTxB, startTyA, startTyB, txA, txB, tyA, tyB]);

  const resetTransformsAnimated = useCallback(() => {
    scaleA.value = withSpring(1, { damping: 24, stiffness: 260 });
    txA.value = withSpring(0, { damping: 24, stiffness: 260 });
    tyA.value = withSpring(0, { damping: 24, stiffness: 260 });
    scaleB.value = withSpring(1, { damping: 24, stiffness: 260 });
    txB.value = withSpring(0, { damping: 24, stiffness: 260 });
    tyB.value = withSpring(0, { damping: 24, stiffness: 260 });
    startSA.value = 1;
    startTxA.value = 0;
    startTyA.value = 0;
    startSB.value = 1;
    startTxB.value = 0;
    startTyB.value = 0;
    setIsTransformLocked(true);
  }, [scaleA, scaleB, startSA, startSB, startTxA, startTxB, startTyA, startTyB, txA, txB, tyA, tyB]);

  // Clear timers & memory snapshots on unmount or space change (privacy isolation)
  useEffect(() => {
    return () => {
      if (confirmTimerRef.current) {
        clearTimeout(confirmTimerRef.current);
        confirmTimerRef.current = null;
      }
      clearStackUndoSnapshot();
    };
  }, [clearStackUndoSnapshot, space]);

  // Initialize session state STRICTLY on `visible: false -> true` transition so parent re-renders
  // (e.g. after stack merge/rollback triggers `onMutated`) never wipe `culledHistory`, `pinnedId`, or zoom.
  useEffect(() => {
    if (!visible) {
      wasVisibleRef.current = false;
      setIsMoreSheetVisible(false);
      setConfirmDeleteSlot(null);
      setCulledHistory([]);
      setIsQueueExpanded(false);
      clearStackUndoSnapshot();
      return;
    }

    if (wasVisibleRef.current) {
      return;
    }
    wasVisibleRef.current = true;

    const nextPool = buildInitialPool(
      propImageARef.current,
      propImageBRef.current,
      propCandidatesRef.current,
    );
    setPool(nextPool);
    setSlotAId(nextPool[0]?.id ?? null);
    setSlotBId(nextPool[1]?.id ?? null);
    setPinnedId(null);
    setFlickerHoldingB(false);
    setConfirmDeleteSlot(null);
    setCulledHistory([]);
    setIsQueueExpanded(false);
    setQueueAssignTarget('B');

    const initialFavs: Record<number, boolean> = {};
    for (const item of nextPool) {
      initialFavs[item.id] = Boolean(item.isFavorite);
    }
    setFavMap(initialFavs);

    resetTransformsImmediate();
    splitRatio.value = 0.5;
    savedSplitRatio.value = 0.5;
  }, [
    clearStackUndoSnapshot,
    resetTransformsImmediate,
    savedSplitRatio,
    splitRatio,
    visible,
  ]);

  // Silently reconcile surviving items & favorite changes when returning from ImageViewerScreen
  const reconcileOnResume = useCallback(async () => {
    if (pool.length === 0) return;
    try {
      const rows = await runWithDatabaseSpace(space, (db) =>
        imageRepository.findByIds(
          db,
          pool.map((item) => item.id),
        ),
      );
      const liveById = new Map<number, ImageListItem>();
      for (const row of rows) {
        if (!row.deletedAt) {
          liveById.set(row.id, row);
        }
      }

      const nextPool = pool
        .map((item) => liveById.get(item.id))
        .filter((item): item is ImageListItem => Boolean(item));

      if (nextPool.length === 0) {
        onToast?.('对比中的图片已被移入回收站');
        onClose();
        return;
      }

      setPool(nextPool);
      setFavMap((prev) => {
        const updated = { ...prev };
        for (const item of nextPool) {
          updated[item.id] = Boolean(item.isFavorite);
        }
        return updated;
      });

      const liveIds = nextPool.map((item) => item.id);
      if (pinnedId != null && !liveById.has(pinnedId)) {
        setPinnedId(null);
      }

      let nextA = slotAId != null && liveById.has(slotAId) ? slotAId : null;
      let nextB = slotBId != null && liveById.has(slotBId) ? slotBId : null;

      if (nextPool.length === 1) {
        if (slotAId !== nextPool[0].id || slotBId !== null) {
          resetTransformsImmediate();
        }
        setSlotAId(nextPool[0].id);
        setSlotBId(null);
        return;
      }

      if (nextA == null) {
        nextA = liveIds.find((id) => id !== nextB) ?? liveIds[0];
      }
      if (nextB == null || nextB === nextA) {
        nextB = liveIds.find((id) => id !== nextA) ?? null;
      }
      if (nextA !== slotAId || nextB !== slotBId) {
        resetTransformsImmediate();
      }
      setSlotAId(nextA);
      setSlotBId(nextB);
    } catch {
      // Silent non-fatal resume check
    }
  }, [onClose, onToast, pinnedId, pool, resetTransformsImmediate, slotAId, slotBId, space]);

  useOnRouteResume(
    visible,
    () => {
      void reconcileOnResume();
    },
    () => getAssetMutationVersion(space),
  );

  const poolById = useMemo(() => {
    const map = new Map<number, ImageListItem>();
    for (const item of pool) {
      map.set(item.id, item);
    }
    return map;
  }, [pool]);

  const leftImage = slotAId != null ? (poolById.get(slotAId) ?? null) : null;
  const rightImage = slotBId != null ? (poolById.get(slotBId) ?? null) : null;
  const isFinalWinnerState = pool.length === 1 && leftImage != null && rightImage == null;

  const triggerMidpointHaptic = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
  }, []);

  const checkMidpointCrossing = useCallback(
    (prev: number, next: number) => {
      const crossed = (prev < 0.5 && next >= 0.5) || (prev > 0.5 && next <= 0.5);
      if (crossed && !crossedMidpointRef.current) {
        crossedMidpointRef.current = true;
        triggerMidpointHaptic();
      } else if (Math.abs(next - 0.5) > 0.04) {
        crossedMidpointRef.current = false;
      }
    },
    [triggerMidpointHaptic],
  );

  // Canvas gesture using shared `kEff` when locked, or independent B-only alignment when unlocked
  const activeCanvasWidth = mode === 'split' ? splitHalfWidth : stageWidth;
  const activeCanvasHeight = mode === 'split' ? splitHalfHeight : stageHeight;

  const syncCanvasGesture = useMemo(() => {
    const halfW = Math.max(1, activeCanvasWidth) / 2;
    const halfH = Math.max(1, activeCanvasHeight) / 2;

    const pinch = Gesture.Pinch()
      .onStart((e) => {
        'worklet';
        isPinchingLightbox.value = true;
        startSA.value = scaleA.value;
        startTxA.value = txA.value;
        startTyA.value = tyA.value;
        startSB.value = scaleB.value;
        startTxB.value = txB.value;
        startTyB.value = tyB.value;
        pinchFocalX.value = e.focalX - halfW;
        pinchFocalY.value = e.focalY - halfH;
      })
      .onUpdate((e) => {
        'worklet';
        const curFocalX = e.focalX - halfW;
        const curFocalY = e.focalY - halfH;
        const dx = curFocalX - pinchFocalX.value;
        const dy = curFocalY - pinchFocalY.value;

        if (isTransformLockedShared.value) {
          const next = applyLockedRelativeTransform(
            { scale: startSA.value, tx: startTxA.value, ty: startTyA.value },
            { scale: startSB.value, tx: startTxB.value, ty: startTyB.value },
            {
              focalX: pinchFocalX.value,
              focalY: pinchFocalY.value,
              scaleFactor: e.scale,
              dx,
              dy,
            },
          );
          const maxPanX = Math.max(activeCanvasWidth, next.a.scale * activeCanvasWidth);
          const maxPanY = Math.max(activeCanvasHeight, next.a.scale * activeCanvasHeight);
          const clampedTxA = clampLightboxNumber(next.a.tx, -maxPanX, maxPanX);
          const clampedTyA = clampLightboxNumber(next.a.ty, -maxPanY, maxPanY);
          const deltaX = clampedTxA - next.a.tx;
          const deltaY = clampedTyA - next.a.ty;
          scaleA.value = next.a.scale;
          txA.value = clampedTxA;
          tyA.value = clampedTyA;
          scaleB.value = next.b.scale;
          txB.value = next.b.tx + deltaX;
          tyB.value = next.b.ty + deltaY;
        } else {
          const nextB = applyUnlockedBTransform(
            { scale: startSB.value, tx: startTxB.value, ty: startTyB.value },
            {
              focalX: pinchFocalX.value,
              focalY: pinchFocalY.value,
              scaleFactor: e.scale,
              dx,
              dy,
            },
          );
          const maxPanBX = Math.max(activeCanvasWidth * 1.2, nextB.scale * activeCanvasWidth);
          const maxPanBY = Math.max(activeCanvasHeight * 1.2, nextB.scale * activeCanvasHeight);
          scaleB.value = nextB.scale;
          txB.value = clampLightboxNumber(nextB.tx, -maxPanBX, maxPanBX);
          tyB.value = clampLightboxNumber(nextB.ty, -maxPanBY, maxPanBY);
        }
      })
      .onFinalize(() => {
        'worklet';
        isPinchingLightbox.value = false;
      });

    const pan = Gesture.Pan()
      .minPointers(1)
      .maxPointers(1)
      .onStart(() => {
        'worklet';
        if (isPinchingLightbox.value) return;
        startSA.value = scaleA.value;
        startTxA.value = txA.value;
        startTyA.value = tyA.value;
        startSB.value = scaleB.value;
        startTxB.value = txB.value;
        startTyB.value = tyB.value;
      })
      .onUpdate((e) => {
        'worklet';
        if (isPinchingLightbox.value) return;
        if (isTransformLockedShared.value) {
          // Allow panning when zoomed OR when a non-zero alignment offset is active
          const canPan =
            startSA.value > 1.01 ||
            startSB.value > 1.01 ||
            Math.abs(startTxB.value - startTxA.value) > 0.5 ||
            Math.abs(startTyB.value - startTyA.value) > 0.5;
          if (!canPan) return;
          const next = applyLockedRelativeTransform(
            { scale: startSA.value, tx: startTxA.value, ty: startTyA.value },
            { scale: startSB.value, tx: startTxB.value, ty: startTyB.value },
            {
              focalX: 0,
              focalY: 0,
              scaleFactor: 1,
              dx: e.translationX,
              dy: e.translationY,
            },
          );
          const maxPanX = Math.max(activeCanvasWidth, next.a.scale * activeCanvasWidth);
          const maxPanY = Math.max(activeCanvasHeight, next.a.scale * activeCanvasHeight);
          const clampedTxA = clampLightboxNumber(next.a.tx, -maxPanX, maxPanX);
          const clampedTyA = clampLightboxNumber(next.a.ty, -maxPanY, maxPanY);
          const deltaX = clampedTxA - next.a.tx;
          const deltaY = clampedTyA - next.a.ty;
          txA.value = clampedTxA;
          tyA.value = clampedTyA;
          txB.value = next.b.tx + deltaX;
          tyB.value = next.b.ty + deltaY;
        } else {
          const nextB = applyUnlockedBTransform(
            { scale: startSB.value, tx: startTxB.value, ty: startTyB.value },
            {
              focalX: 0,
              focalY: 0,
              scaleFactor: 1,
              dx: e.translationX,
              dy: e.translationY,
            },
          );
          const maxPanBX = Math.max(activeCanvasWidth * 1.2, nextB.scale * activeCanvasWidth);
          const maxPanBY = Math.max(activeCanvasHeight * 1.2, nextB.scale * activeCanvasHeight);
          txB.value = clampLightboxNumber(nextB.tx, -maxPanBX, maxPanBX);
          tyB.value = clampLightboxNumber(nextB.ty, -maxPanBY, maxPanBY);
        }
      });

    const doubleTap = Gesture.Tap()
      .numberOfTaps(2)
      .onEnd(() => {
        'worklet';
        const isModified =
          scaleA.value > 1.05 ||
          Math.abs(scaleB.value - 1) > 0.05 ||
          Math.abs(txA.value) > 1 ||
          Math.abs(tyA.value) > 1 ||
          Math.abs(txB.value) > 1 ||
          Math.abs(tyB.value) > 1 ||
          !isTransformLockedShared.value;
        if (isModified) {
          runOnJS(resetTransformsAnimated)();
        } else {
          const next = applyLockedRelativeTransform(
            { scale: scaleA.value, tx: txA.value, ty: tyA.value },
            { scale: scaleB.value, tx: txB.value, ty: tyB.value },
            { focalX: 0, focalY: 0, scaleFactor: 2.2, dx: 0, dy: 0 },
          );
          scaleA.value = withSpring(next.a.scale, { damping: 24, stiffness: 240 });
          scaleB.value = withSpring(next.b.scale, { damping: 24, stiffness: 240 });
        }
      });

    return Gesture.Simultaneous(pinch, pan, doubleTap);
  }, [
    activeCanvasHeight,
    activeCanvasWidth,
    isPinchingLightbox,
    isTransformLockedShared,
    pinchFocalX,
    pinchFocalY,
    resetTransformsAnimated,
    scaleA,
    scaleB,
    startSA,
    startSB,
    startTxA,
    startTxB,
    startTyA,
    startTyB,
    txA,
    txB,
    tyA,
    tyB,
  ]);

  const dividerPanGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(isTransformLocked)
        .onStart(() => {
          'worklet';
          savedSplitRatio.value = splitRatio.value;
        })
        .onUpdate((e) => {
          'worklet';
          const prev = splitRatio.value;
          const next = clampLightboxNumber(
            savedSplitRatio.value + e.translationX / Math.max(1, stageWidth),
            0.05,
            0.95,
          );
          splitRatio.value = next;
          runOnJS(checkMidpointCrossing)(prev, next);
        }),
    [checkMidpointCrossing, isTransformLocked, savedSplitRatio, splitRatio, stageWidth],
  );

  // Strictly enforce [translateX, translateY, scale] order matching lightboxTransformMath.ts
  const transformStyleA = useAnimatedStyle(() => ({
    transform: [
      { translateX: txA.value },
      { translateY: tyA.value },
      { scale: scaleA.value },
    ],
  }));

  const transformStyleB = useAnimatedStyle(() => ({
    transform: [
      { translateX: txB.value },
      { translateY: tyB.value },
      { scale: scaleB.value },
    ],
  }));

  const curtainClipStyle = useAnimatedStyle(() => ({
    width: splitRatio.value * stageWidth,
  }));

  const dividerLineStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: splitRatio.value * stageWidth - 22 }],
  }));

  const decodeTargetSize = useMemo(() => {
    const dpr = Math.min(Math.max(PixelRatio.get(), 1), 2);
    const box = clampViewerBoxToBudget(
      Math.round(stageWidth * dpr * 0.85),
      Math.round(stageHeight * dpr * 0.85),
      1800,
      2_400_000,
    );
    return { width: box.width, height: box.height };
  }, [stageHeight, stageWidth]);

  if (!visible || !leftImage) {
    return null;
  }

  const leftFav = favMap[leftImage.id] ?? Boolean(leftImage.isFavorite);
  const rightFav = rightImage ? (favMap[rightImage.id] ?? Boolean(rightImage.isFavorite)) : false;
  const isAPinned = pinnedId === leftImage.id;
  const isBPinned = Boolean(rightImage && pinnedId === rightImage.id);
  const canCullA = canCullLightboxSlot(leftImage.id, pinnedId);
  const canCullB = Boolean(rightImage && canCullLightboxSlot(rightImage.id, pinnedId));

  const handleTogglePin = (targetId: number) => {
    void Haptics.selectionAsync().catch(() => undefined);
    setConfirmDeleteSlot(null);
    const next = pinnedId === targetId ? null : targetId;
    setPinnedId(next);
    onToast?.(next != null ? '已钉住擂主（防误删已开启）' : '已取消钉住擂主');
  };

  const handleStepChallenger = (slot: 'A' | 'B', direction: 1 | -1) => {
    const candidateIds = pool.map((p) => p.id);
    const currentId = slot === 'A' ? slotAId : slotBId;
    const otherId = slot === 'A' ? slotBId : slotAId;
    const nextId = resolveNextChallengerId(candidateIds, currentId, otherId, direction);
    if (nextId == null || nextId === currentId) return;
    void Haptics.selectionAsync().catch(() => undefined);
    setConfirmDeleteSlot(null);
    if (slot === 'A') {
      setSlotAId(nextId);
    } else {
      setSlotBId(nextId);
    }
    resetTransformsImmediate();
  };

  const handleAssignFromQueue = (targetImageId: number) => {
    void Haptics.selectionAsync().catch(() => undefined);
    setConfirmDeleteSlot(null);
    if (queueAssignTarget === 'A') {
      if (targetImageId === slotBId) {
        // Swap cleanly
        handleSwapSlots();
        return;
      }
      setSlotAId(targetImageId);
    } else {
      if (targetImageId === slotAId) {
        handleSwapSlots();
        return;
      }
      setSlotBId(targetImageId);
    }
    resetTransformsImmediate();
  };

  const handleSwapSlots = () => {
    if (!rightImage) return;
    void Haptics.selectionAsync().catch(() => undefined);
    setConfirmDeleteSlot(null);
    setSlotAId(rightImage.id);
    setSlotBId(leftImage.id);
    // Preserve aligned transforms across A <-> B swap
    const tmpS = scaleA.value;
    const tmpX = txA.value;
    const tmpY = tyA.value;
    scaleA.value = scaleB.value;
    txA.value = txB.value;
    tyA.value = tyB.value;
    scaleB.value = tmpS;
    txB.value = tmpX;
    tyB.value = tmpY;
  };

  const handleToggleFav = async (target: ImageListItem) => {
    if (isMutating) return;
    const nextFav = !(favMap[target.id] ?? Boolean(target.isFavorite));
    setFavMap((prev) => ({ ...prev, [target.id]: nextFav }));
    void Haptics.selectionAsync().catch(() => undefined);
    try {
      await runWithDatabaseSpace(space, (db) =>
        imageRepository.update(db, target.id, { isFavorite: nextFav, mediaType: target.mediaType }),
      );
      emitAssetPatched(space, target.id, { isFavorite: nextFav });
      onToast?.(nextFav ? `已收藏 ${target.originalFilename}` : '已取消收藏');
    } catch {
      setFavMap((prev) => ({ ...prev, [target.id]: !nextFav }));
      onToast?.('更新收藏失败');
    }
  };

  const handleSoftDelete = async (target: ImageListItem, slotLabel: 'A' | 'B') => {
    if (isMutating) return;
    if (!canCullLightboxSlot(target.id, pinnedId)) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
      onToast?.('该作品已钉住为擂主，取消 📌 后才可淘汰');
      return;
    }
    if (confirmDeleteSlot !== slotLabel) {
      void Haptics.selectionAsync().catch(() => undefined);
      setConfirmDeleteSlot(slotLabel);
      if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = setTimeout(() => {
        confirmTimerRef.current = null;
        setConfirmDeleteSlot(null);
      }, 2800);
      return;
    }
    if (confirmTimerRef.current) {
      clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = null;
    }
    setConfirmDeleteSlot(null);
    setIsMutating(true);

    try {
      const prevIndex = pool.findIndex((item) => item.id === target.id);
      await runWithDatabaseSpace(space, (db) => imageRepository.softDelete(db, target.id));
      emitAssetDeleted(space, target.id);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);

      const transition = resolveLightboxAfterCull(
        pool.map((item) => item.id),
        target.id,
        slotAId,
        slotBId,
        slotLabel,
      );

      setCulledHistory((prev) => [
        ...prev,
        { image: target, culledSlot: slotLabel, previousIndex: Math.max(0, prevIndex) },
      ]);

      const nextPool = pool.filter((item) => item.id !== target.id);
      setPool(nextPool);
      setSlotAId(transition.nextSlotAId);
      setSlotBId(transition.nextSlotBId);
      resetTransformsImmediate();

      if (transition.finalWinnerId != null) {
        onToast?.('已淘汰，决出最终胜出作品');
      } else if (nextPool.length >= 2) {
        onToast?.(`已淘汰图 ${slotLabel}，余 ${nextPool.length} 张继续对比`);
      } else {
        onClose();
      }
    } catch {
      onToast?.('移入回收站失败');
    } finally {
      setIsMutating(false);
    }
  };

  const handleUndoLastCull = async () => {
    if (isMutating || culledHistory.length === 0) return;
    const last = culledHistory[culledHistory.length - 1];
    setIsMutating(true);
    try {
      const restored = await runWithDatabaseSpace(space, (db) =>
        imageRepository.restoreMany(db, [last.image.id]),
      );
      if (restored <= 0) {
        onToast?.('无法撤回，该图片可能已被永久清理');
        setCulledHistory((prev) => prev.slice(0, -1));
        return;
      }
      void Haptics.selectionAsync().catch(() => undefined);
      setCulledHistory((prev) => prev.slice(0, -1));
      setPool((prev) => {
        if (prev.some((item) => item.id === last.image.id)) return prev;
        const copy = [...prev];
        const insertAt = Math.min(last.previousIndex, copy.length);
        copy.splice(insertAt, 0, last.image);
        return copy;
      });
      // Place restored image cleanly back into the challenger slot without displacing a pinned champion
      if (isFinalWinnerState) {
        setSlotBId(last.image.id);
      } else if (last.culledSlot === 'A' && !isAPinned) {
        setSlotAId(last.image.id);
      } else if (!isBPinned) {
        setSlotBId(last.image.id);
      } else {
        setSlotAId(last.image.id);
      }
      resetTransformsImmediate();
      emitAssetRestored(space, last.image.id);
      onToast?.(`已撤回淘汰：${last.image.originalFilename}`);
    } catch {
      onToast?.('撤回淘汰失败');
    } finally {
      setIsMutating(false);
    }
  };

  const handleStackPair = async (coverAssetId: number) => {
    if (!leftImage || !rightImage || leftImage.ipId !== rightImage.ipId) return;
    try {
      const merged = await runWithDatabaseSpace(space, (db) =>
        assetStackRepository.createOrMergeStack(db, [leftImage.id, rightImage.id], {
          coverAssetId,
        }),
      );
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      onMutated?.();

      clearStackUndoSnapshot();
      stackUndoSnapshotRef.current = merged.rollbackSnapshot;
      stackUndoExpiryRef.current = setTimeout(() => {
        stackUndoSnapshotRef.current = null;
        stackUndoExpiryRef.current = null;
      }, 5400);

      showUndoSnackbar({
        message: `已合为版本叠栈（共 ${merged.members.length} 版）`,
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
              onMutated?.();
              onToast?.('已还原叠栈合并');
            })
            .catch(() => {
              onToast?.('撤销叠栈失败');
            });
        },
      });
    } catch (error) {
      onToast?.(error instanceof Error ? error.message : '创建叠栈失败');
    }
  };

  const handleSaveAsset = async (target: ImageListItem, label: 'A' | 'B') => {
    try {
      await saveImageToSystemAlbum(target.originalFileUri);
      onToast?.(`已保存图 ${label} 到系统相册`);
    } catch (error) {
      onToast?.(error instanceof Error ? error.message : '保存到系统相册失败');
    }
  };

  const canStackPair = Boolean(rightImage && leftImage.ipId === rightImage.ipId);
  const moreSheetItems: AppActionSheetItem[] = [];
  if (onOpenViewer && leftImage) {
    moreSheetItems.push({
      key: 'inspect-a',
      label: '全屏检视 A',
      icon: 'expand-outline',
      meta: leftImage.originalFilename,
      onPress: () => onOpenViewer(leftImage),
    });
  }
  if (onOpenViewer && rightImage) {
    moreSheetItems.push({
      key: 'inspect-b',
      label: '全屏检视 B',
      icon: 'expand-outline',
      meta: rightImage.originalFilename,
      onPress: () => onOpenViewer(rightImage),
    });
  }
  if (canStackPair && rightImage) {
    moreSheetItems.push(
      {
        key: 'stack-cover-a',
        label: '合为版本叠栈（以 A 为封面）',
        icon: 'layers-outline',
        meta: '合并为同一版本栈，支持 5 秒撤销',
        onPress: () => void handleStackPair(leftImage.id),
      },
      {
        key: 'stack-cover-b',
        label: '合为版本叠栈（以 B 为封面）',
        icon: 'layers-outline',
        meta: '合并为同一版本栈，支持 5 秒撤销',
        onPress: () => void handleStackPair(rightImage.id),
      },
    );
  }
  if (stackId != null && onSetStackCover) {
    moreSheetItems.push({
      key: 'set-cover-a',
      label: '将 A 设为叠栈封面',
      icon: 'bookmark-outline',
      onPress: () => void onSetStackCover(leftImage.id),
    });
    if (rightImage) {
      moreSheetItems.push({
        key: 'set-cover-b',
        label: '将 B 设为叠栈封面',
        icon: 'bookmark-outline',
        onPress: () => void onSetStackCover(rightImage.id),
      });
    }
  }
  moreSheetItems.push({
    key: 'save-a',
    label: '保存 A 到系统相册',
    icon: 'download-outline',
    onPress: () => void handleSaveAsset(leftImage, 'A'),
  });
  if (rightImage) {
    moreSheetItems.push({
      key: 'save-b',
      label: '保存 B 到系统相册',
      icon: 'download-outline',
      onPress: () => void handleSaveAsset(rightImage, 'B'),
    });
  }

  return (
    <InWindowModal
      animationType="fade"
      onRequestClose={onClose}
      overlayOrder={50}
      visible={visible}
    >
      <View style={styles.root}>
        {/* Top Control Bar: Close | Mode Tabs | Lock/Align Toggle | Undo Cull / Reset */}
        <View
          style={[
            styles.topBar,
            { paddingTop: Math.max(insets.top + spacing[1.5], spacing[4]) },
          ]}
        >
          <Pressable
            accessibilityLabel="关闭灯箱工作台"
            accessibilityRole="button"
            hitSlop={10}
            onPress={onClose}
            style={({ pressed }) => [styles.topIconBtn, pressed && styles.pressed]}
          >
            <Ionicons color={colors.gallery.darkroomInk} name="close" size={20} />
          </Pressable>

          {isFinalWinnerState ? (
            <View style={styles.winnerHeaderBadge}>
              <Ionicons color={colors.semantic.favorite} name="trophy-outline" size={13} />
              <Text style={styles.winnerHeaderText}>决选胜出 · 唯一保留</Text>
            </View>
          ) : (
            <View style={styles.modeTrack}>
              {MODE_OPTIONS.map((opt) => {
                const active = opt.id === mode;
                return (
                  <Pressable
                    key={opt.id}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      void Haptics.selectionAsync().catch(() => undefined);
                      setMode(opt.id);
                      if (opt.id === 'flicker' && !isTransformLocked) {
                        setIsTransformLocked(true);
                      }
                    }}
                    style={[styles.modeTab, active && styles.modeTabActive]}
                  >
                    <Text style={[styles.modeTabText, active && styles.modeTabTextActive]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}

          <View style={styles.topRightGroup}>
            {culledHistory.length > 0 ? (
              <Pressable
                accessibilityLabel="撤回上次淘汰"
                accessibilityRole="button"
                disabled={isMutating}
                onPress={() => void handleUndoLastCull()}
                style={({ pressed }) => [styles.topPillBtn, pressed && styles.pressed]}
              >
                <Ionicons color={colors.gallery.darkroomInk} name="arrow-undo-outline" size={13} />
                <Text style={styles.topPillText}>撤回</Text>
              </Pressable>
            ) : null}

            {!isFinalWinnerState && mode !== 'flicker' ? (
              <Pressable
                accessibilityLabel={isTransformLocked ? '解锁以独立微调 B 对齐' : '锁定 A 与 B 同步缩放'}
                accessibilityRole="button"
                accessibilityState={{ selected: !isTransformLocked }}
                onPress={() => {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
                  const next = !isTransformLocked;
                  setIsTransformLocked(next);
                  onToast?.(
                    next
                      ? '已锁定相对位置 · 双图同步联动'
                      : '独立微调 B · 拖动缩放对齐主体后点「微调B」锁定',
                  );
                }}
                style={({ pressed }) => [
                  styles.topPillBtn,
                  !isTransformLocked && styles.topPillBtnUnlocked,
                  pressed && styles.pressed,
                ]}
              >
                <Ionicons
                  color={isTransformLocked ? colors.gallery.darkroomInk : '#111111'}
                  name={isTransformLocked ? 'link-outline' : 'lock-open-outline'}
                  size={13}
                />
                <Text
                  style={[
                    styles.topPillText,
                    !isTransformLocked && styles.topPillTextUnlocked,
                  ]}
                >
                  {isTransformLocked ? '同步' : '微调B'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        {/* Collapsible Slim Candidate Queue (shown when pool > 2) */}
        {pool.length > 2 && isQueueExpanded ? (
          <View style={styles.queueBar}>
            <Pressable
              accessibilityLabel={`当前替换目标槽位 ${queueAssignTarget}`}
              accessibilityRole="button"
              onPress={() => setQueueAssignTarget((t) => (t === 'A' ? 'B' : 'A'))}
              style={styles.queueTargetToggle}
            >
              <Text style={styles.queueTargetText}>换入 {queueAssignTarget}</Text>
            </Pressable>
            <ScrollView
              contentContainerStyle={styles.queueStripContent}
              horizontal
              showsHorizontalScrollIndicator={false}
            >
              {pool.map((item) => {
                const isA = item.id === slotAId;
                const isB = item.id === slotBId;
                const isPinned = item.id === pinnedId;
                const isFav = favMap[item.id] ?? Boolean(item.isFavorite);
                const thumbUri =
                  item.coverThumbnailFileUri?.trim() ||
                  item.thumbnailFileUri?.trim() ||
                  item.originalFileUri;
                return (
                  <Pressable
                    key={item.id}
                    onPress={() => handleAssignFromQueue(item.id)}
                    style={[
                      styles.queueThumbWrap,
                      (isA || isB) && styles.queueThumbActive,
                    ]}
                  >
                    <SecureImage
                      contentFit="cover"
                      decodeTargetSize={{ width: 96, height: 96 }}
                      recyclingKey={`lb-q-${item.id}`}
                      space={space}
                      style={styles.queueThumbImg}
                      transition={0}
                      uri={thumbUri}
                    />
                    {isA || isB ? (
                      <View style={styles.queueSlotTag}>
                        <Text style={styles.queueSlotTagText}>
                          {isA ? 'A' : 'B'}
                          {isPinned ? '·📌' : ''}
                        </Text>
                      </View>
                    ) : null}
                    {isFav ? <View style={styles.queueFavDot} /> : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        ) : null}

        {/* Main Comparison / Final Winner Stage */}
        <View style={[styles.stage, { height: stageHeight, width: stageWidth }]}>
          {isFinalWinnerState ? (
            <View style={StyleSheet.absoluteFill}>
              <SecureImage
                contentFit="contain"
                decodeFormat="rgb"
                decodeTargetSize={decodeTargetSize}
                priority="high"
                space={space}
                style={StyleSheet.absoluteFill}
                uri={leftImage.originalFileUri || leftImage.thumbnailFileUri || ''}
              />
              <View pointerEvents="none" style={[styles.slotBar, styles.slotBarLeft]}>
                <Text style={styles.slotMarkerText}>
                  {`${leftImage.originalFilename} · ${leftImage.width}×${leftImage.height}`}
                </Text>
              </View>
            </View>
          ) : mode === 'curtain' && rightImage ? (
            <View style={StyleSheet.absoluteFill}>
              <GestureDetector gesture={syncCanvasGesture}>
                <View style={StyleSheet.absoluteFill}>
                  {isTransformLocked ? (
                    <>
                      {/* Underlay Right Image (B) */}
                      <Animated.View style={[StyleSheet.absoluteFill, transformStyleB]}>
                        <SecureImage
                          contentFit="contain"
                          decodeFormat="rgb"
                          decodeTargetSize={decodeTargetSize}
                          priority="high"
                          space={space}
                          style={StyleSheet.absoluteFill}
                          uri={rightImage.originalFileUri || rightImage.thumbnailFileUri || ''}
                        />
                      </Animated.View>

                      {/* Clipped Overlay Left Image (A) */}
                      <Animated.View style={[styles.curtainClip, curtainClipStyle]}>
                        <Animated.View
                          style={[
                            { height: stageHeight, width: stageWidth },
                            transformStyleA,
                          ]}
                        >
                          <SecureImage
                            contentFit="contain"
                            decodeFormat="rgb"
                            decodeTargetSize={decodeTargetSize}
                            priority="high"
                            space={space}
                            style={StyleSheet.absoluteFill}
                            uri={leftImage.originalFileUri || leftImage.thumbnailFileUri || ''}
                          />
                        </Animated.View>
                      </Animated.View>
                    </>
                  ) : (
                    <>
                      {/* Decoupled Onion-Skin Alignment: Static reference A + 50% translucent draggable B */}
                      <Animated.View style={[StyleSheet.absoluteFill, transformStyleA]}>
                        <SecureImage
                          contentFit="contain"
                          decodeFormat="rgb"
                          decodeTargetSize={decodeTargetSize}
                          priority="high"
                          space={space}
                          style={StyleSheet.absoluteFill}
                          uri={leftImage.originalFileUri || leftImage.thumbnailFileUri || ''}
                        />
                      </Animated.View>
                      <Animated.View style={[StyleSheet.absoluteFill, styles.onionSkinLayer, transformStyleB]}>
                        <SecureImage
                          contentFit="contain"
                          decodeFormat="rgb"
                          decodeTargetSize={decodeTargetSize}
                          priority="high"
                          space={space}
                          style={StyleSheet.absoluteFill}
                          uri={rightImage.originalFileUri || rightImage.thumbnailFileUri || ''}
                        />
                      </Animated.View>
                    </>
                  )}
                </View>
              </GestureDetector>

              {/* Curtain divider handle: strictly hidden & disabled while unlocked in onion-skin align mode */}
              {isTransformLocked ? (
                <GestureDetector gesture={dividerPanGesture}>
                  <Animated.View style={[styles.dividerTouchStrip, dividerLineStyle]}>
                    <View style={styles.dividerHairline} />
                    <View style={styles.dividerKnob}>
                      <Ionicons color="#111111" name="code-outline" size={14} />
                    </View>
                  </Animated.View>
                </GestureDetector>
              ) : (
                <View pointerEvents="none" style={styles.alignHintWrap}>
                  <View style={styles.alignHintPill}>
                    <Text style={styles.alignHintText}>
                      50% 叠影对准中 · 拖动/缩放 B 对齐后点「微调B」锁定
                    </Text>
                  </View>
                </View>
              )}

              {/* Interactive Slot A / Slot B Pin & Challenger Controls */}
              <View style={[styles.slotBar, styles.slotBarLeft]}>
                <Pressable
                  accessibilityLabel={isAPinned ? '取消钉住擂主 A' : '钉住 A 为擂主'}
                  accessibilityRole="button"
                  hitSlop={6}
                  onPress={() => handleTogglePin(leftImage.id)}
                  style={[styles.slotPinChip, isAPinned && styles.slotPinChipActive]}
                >
                  <Ionicons
                    color={isAPinned ? '#111111' : colors.gallery.darkroomInk}
                    name={isAPinned ? 'pin' : 'pin-outline'}
                    size={11}
                  />
                  <Text style={[styles.slotMarkerText, isAPinned && styles.slotMarkerTextActive]}>
                    {isAPinned ? 'A 擂主' : 'A'}
                  </Text>
                </Pressable>
                {pool.length > 2 && !isAPinned ? (
                  <View style={styles.stepPair}>
                    <Pressable
                      accessibilityLabel="A 槽上一张候补"
                      hitSlop={6}
                      onPress={() => handleStepChallenger('A', -1)}
                      style={styles.stepMiniBtn}
                    >
                      <Ionicons color={colors.gallery.darkroomInk} name="chevron-back" size={12} />
                    </Pressable>
                    <Pressable
                      accessibilityLabel="A 槽下一张候补"
                      hitSlop={6}
                      onPress={() => handleStepChallenger('A', 1)}
                      style={styles.stepMiniBtn}
                    >
                      <Ionicons color={colors.gallery.darkroomInk} name="chevron-forward" size={12} />
                    </Pressable>
                  </View>
                ) : null}
              </View>

              <View style={[styles.slotBar, styles.slotBarRight]}>
                {pool.length > 2 ? (
                  <Pressable
                    accessibilityLabel={isQueueExpanded ? '收起候补队列' : '展开候补队列'}
                    accessibilityRole="button"
                    hitSlop={6}
                    onPress={() => setIsQueueExpanded((v) => !v)}
                    style={styles.queueTogglePill}
                  >
                    <Text style={styles.slotMarkerText}>队列 {pool.length}</Text>
                    <Ionicons
                      color={colors.gallery.darkroomInk}
                      name={isQueueExpanded ? 'chevron-up' : 'chevron-down'}
                      size={11}
                    />
                  </Pressable>
                ) : null}
                {pool.length > 2 && !isBPinned ? (
                  <View style={styles.stepPair}>
                    <Pressable
                      accessibilityLabel="B 槽上一张挑战者"
                      hitSlop={6}
                      onPress={() => handleStepChallenger('B', -1)}
                      style={styles.stepMiniBtn}
                    >
                      <Ionicons color={colors.gallery.darkroomInk} name="chevron-back" size={12} />
                    </Pressable>
                    <Pressable
                      accessibilityLabel="B 槽下一张挑战者"
                      hitSlop={6}
                      onPress={() => handleStepChallenger('B', 1)}
                      style={styles.stepMiniBtn}
                    >
                      <Ionicons color={colors.gallery.darkroomInk} name="chevron-forward" size={12} />
                    </Pressable>
                  </View>
                ) : null}
                <Pressable
                  accessibilityLabel={isBPinned ? '取消钉住擂主 B' : '钉住 B 为擂主'}
                  accessibilityRole="button"
                  hitSlop={6}
                  onPress={() => handleTogglePin(rightImage.id)}
                  style={[styles.slotPinChip, isBPinned && styles.slotPinChipActive]}
                >
                  <Ionicons
                    color={isBPinned ? '#111111' : colors.gallery.darkroomInk}
                    name={isBPinned ? 'pin' : 'pin-outline'}
                    size={11}
                  />
                  <Text style={[styles.slotMarkerText, isBPinned && styles.slotMarkerTextActive]}>
                    {isBPinned ? 'B 擂主' : 'B'}
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : mode === 'split' && rightImage ? (
            <GestureDetector gesture={syncCanvasGesture}>
              <View
                style={[
                  styles.splitContainer,
                  { flexDirection: isLandscape ? 'row' : 'column' },
                ]}
              >
                <View
                  style={[
                    styles.splitPane,
                    { height: splitHalfHeight, width: splitHalfWidth },
                  ]}
                >
                  <Animated.View style={[StyleSheet.absoluteFill, transformStyleA]}>
                    <SecureImage
                      contentFit="contain"
                      decodeFormat="rgb"
                      decodeTargetSize={decodeTargetSize}
                      priority="high"
                      space={space}
                      style={StyleSheet.absoluteFill}
                      uri={leftImage.originalFileUri || leftImage.thumbnailFileUri || ''}
                    />
                  </Animated.View>
                  <View style={[styles.slotBar, styles.slotBarLeft]}>
                    <Pressable
                      onPress={() => handleTogglePin(leftImage.id)}
                      style={[styles.slotPinChip, isAPinned && styles.slotPinChipActive]}
                    >
                      <Ionicons
                        color={isAPinned ? '#111111' : colors.gallery.darkroomInk}
                        name={isAPinned ? 'pin' : 'pin-outline'}
                        size={11}
                      />
                      <Text style={[styles.slotMarkerText, isAPinned && styles.slotMarkerTextActive]}>
                        {`A · ${leftImage.width}×${leftImage.height}`}
                      </Text>
                    </Pressable>
                  </View>
                </View>

                <View
                  style={isLandscape ? styles.splitDividerVert : styles.splitDividerHoriz}
                />

                <View
                  style={[
                    styles.splitPane,
                    { height: splitHalfHeight, width: splitHalfWidth },
                  ]}
                >
                  <Animated.View style={[StyleSheet.absoluteFill, transformStyleB]}>
                    <SecureImage
                      contentFit="contain"
                      decodeFormat="rgb"
                      decodeTargetSize={decodeTargetSize}
                      priority="high"
                      space={space}
                      style={StyleSheet.absoluteFill}
                      uri={rightImage.originalFileUri || rightImage.thumbnailFileUri || ''}
                    />
                  </Animated.View>
                  <View style={[styles.slotBar, styles.slotBarLeft]}>
                    <Pressable
                      onPress={() => handleTogglePin(rightImage.id)}
                      style={[styles.slotPinChip, isBPinned && styles.slotPinChipActive]}
                    >
                      <Ionicons
                        color={isBPinned ? '#111111' : colors.gallery.darkroomInk}
                        name={isBPinned ? 'pin' : 'pin-outline'}
                        size={11}
                      />
                      <Text style={[styles.slotMarkerText, isBPinned && styles.slotMarkerTextActive]}>
                        {`B · ${rightImage.width}×${rightImage.height}${!isTransformLocked ? ' · 微调中' : ''}`}
                      </Text>
                    </Pressable>
                    {pool.length > 2 && !isBPinned ? (
                      <View style={styles.stepPair}>
                        <Pressable
                          onPress={() => handleStepChallenger('B', -1)}
                          style={styles.stepMiniBtn}
                        >
                          <Ionicons color={colors.gallery.darkroomInk} name="chevron-back" size={12} />
                        </Pressable>
                        <Pressable
                          onPress={() => handleStepChallenger('B', 1)}
                          style={styles.stepMiniBtn}
                        >
                          <Ionicons color={colors.gallery.darkroomInk} name="chevron-forward" size={12} />
                        </Pressable>
                      </View>
                    ) : null}
                  </View>
                </View>
              </View>
            </GestureDetector>
          ) : rightImage ? (
            /* Flicker mode: press and hold anywhere for instant 0ms A/B comparison */
            <Pressable
              onPressIn={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                setFlickerHoldingB(true);
              }}
              onPressOut={() => setFlickerHoldingB(false)}
              style={StyleSheet.absoluteFill}
            >
              <Animated.View style={[StyleSheet.absoluteFill, transformStyleA, { opacity: flickerHoldingB ? 0 : 1 }]}>
                <SecureImage
                  contentFit="contain"
                  decodeFormat="rgb"
                  decodeTargetSize={decodeTargetSize}
                  priority="high"
                  space={space}
                  style={StyleSheet.absoluteFill}
                  uri={leftImage.originalFileUri || leftImage.thumbnailFileUri || ''}
                />
              </Animated.View>
              <Animated.View style={[StyleSheet.absoluteFill, transformStyleB, { opacity: flickerHoldingB ? 1 : 0 }]}>
                <SecureImage
                  contentFit="contain"
                  decodeFormat="rgb"
                  decodeTargetSize={decodeTargetSize}
                  priority="high"
                  space={space}
                  style={StyleSheet.absoluteFill}
                  uri={rightImage.originalFileUri || rightImage.thumbnailFileUri || ''}
                />
              </Animated.View>
              <View pointerEvents="none" style={[styles.slotBar, styles.slotBarLeft]}>
                <View style={styles.slotPinChip}>
                  <Text style={styles.slotMarkerText}>
                    {flickerHoldingB ? '当前显示 B（松手回 A）' : '当前显示 A（按住瞬切 B）'}
                  </Text>
                </View>
              </View>
            </Pressable>
          ) : null}
        </View>

        {/* Bottom Archival Verdict Bar (360dp-safe 6 compact buttons) OR Final Winner Bar */}
        {isFinalWinnerState ? (
          <View
            style={[
              styles.bottomBar,
              { paddingBottom: Math.max(insets.bottom + spacing[2], spacing[4]) },
            ]}
          >
            <Pressable
              onPress={() => void handleToggleFav(leftImage)}
              style={({ pressed }) => [styles.winnerActionBtn, pressed && styles.pressed]}
            >
              <Ionicons
                color={leftFav ? colors.semantic.favorite : colors.gallery.darkroomInk}
                name={leftFav ? 'star' : 'star-outline'}
                size={15}
              />
              <Text style={styles.winnerActionText}>{leftFav ? '已收藏' : '收藏胜者'}</Text>
            </Pressable>

            {stackId != null && onSetStackCover ? (
              <Pressable
                onPress={() => void onSetStackCover(leftImage.id)}
                style={({ pressed }) => [styles.winnerActionBtn, pressed && styles.pressed]}
              >
                <Ionicons color={colors.gallery.darkroomInk} name="bookmark-outline" size={14} />
                <Text style={styles.winnerActionText}>设为封面</Text>
              </Pressable>
            ) : null}

            <Pressable
              onPress={onClose}
              style={({ pressed }) => [styles.winnerPrimaryBtn, pressed && styles.pressed]}
            >
              <Text style={styles.winnerPrimaryText}>完成</Text>
            </Pressable>
          </View>
        ) : rightImage ? (
          <View
            style={[
              styles.bottomBar,
              { paddingBottom: Math.max(insets.bottom + spacing[2], spacing[4]) },
            ]}
          >
            <Pressable
              accessibilityLabel={leftFav ? '取消收藏图 A' : '收藏图 A'}
              accessibilityRole="button"
              onPress={() => void handleToggleFav(leftImage)}
              style={({ pressed }) => [styles.compactBtn, pressed && styles.pressed]}
            >
              <Ionicons
                color={leftFav ? colors.semantic.favorite : colors.gallery.darkroomMuted}
                name={leftFav ? 'star' : 'star-outline'}
                size={14}
              />
              <Text style={styles.compactMonoText}>A</Text>
            </Pressable>

            <Pressable
              accessibilityLabel={
                !canCullA
                  ? '图 A 已钉住为擂主，禁止直接淘汰'
                  : confirmDeleteSlot === 'A'
                    ? '再次点击确认淘汰图 A'
                    : '淘汰图 A'
              }
              accessibilityRole="button"
              disabled={isMutating || !canCullA}
              onPress={() => void handleSoftDelete(leftImage, 'A')}
              style={({ pressed }) => [
                styles.compactBtn,
                confirmDeleteSlot === 'A' && styles.verdictDangerBtnActive,
                !canCullA && styles.compactBtnDisabled,
                pressed && canCullA && styles.pressed,
              ]}
            >
              <Ionicons
                color={!canCullA ? 'rgba(255,255,255,0.28)' : 'rgba(240, 106, 100, 0.92)'}
                name={confirmDeleteSlot === 'A' ? 'checkmark-circle-outline' : 'close'}
                size={14}
              />
              <Text
                style={[
                  styles.compactDangerText,
                  !canCullA && styles.compactDisabledText,
                ]}
              >
                {confirmDeleteSlot === 'A' ? 'A?' : 'A'}
              </Text>
            </Pressable>

            <Pressable
              accessibilityLabel="互换 A 与 B 位置"
              accessibilityRole="button"
              onPress={handleSwapSlots}
              style={({ pressed }) => [styles.swapBtn, pressed && styles.pressed]}
            >
              <Ionicons color={colors.gallery.darkroomInk} name="swap-horizontal" size={15} />
            </Pressable>

            <Pressable
              accessibilityLabel={
                !canCullB
                  ? '图 B 已钉住为擂主，禁止直接淘汰'
                  : confirmDeleteSlot === 'B'
                    ? '再次点击确认淘汰图 B'
                    : '淘汰图 B'
              }
              accessibilityRole="button"
              disabled={isMutating || !canCullB}
              onPress={() => void handleSoftDelete(rightImage, 'B')}
              style={({ pressed }) => [
                styles.compactBtn,
                confirmDeleteSlot === 'B' && styles.verdictDangerBtnActive,
                !canCullB && styles.compactBtnDisabled,
                pressed && canCullB && styles.pressed,
              ]}
            >
              <Ionicons
                color={!canCullB ? 'rgba(255,255,255,0.28)' : 'rgba(240, 106, 100, 0.92)'}
                name={confirmDeleteSlot === 'B' ? 'checkmark-circle-outline' : 'close'}
                size={14}
              />
              <Text
                style={[
                  styles.compactDangerText,
                  !canCullB && styles.compactDisabledText,
                ]}
              >
                {confirmDeleteSlot === 'B' ? 'B?' : 'B'}
              </Text>
            </Pressable>

            <Pressable
              accessibilityLabel={rightFav ? '取消收藏图 B' : '收藏图 B'}
              accessibilityRole="button"
              onPress={() => void handleToggleFav(rightImage)}
              style={({ pressed }) => [styles.compactBtn, pressed && styles.pressed]}
            >
              <Ionicons
                color={rightFav ? colors.semantic.favorite : colors.gallery.darkroomMuted}
                name={rightFav ? 'star' : 'star-outline'}
                size={14}
              />
              <Text style={styles.compactMonoText}>B</Text>
            </Pressable>

            <Pressable
              accessibilityLabel="更多灯箱操作"
              accessibilityRole="button"
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                setIsMoreSheetVisible(true);
              }}
              style={({ pressed }) => [styles.moreBtn, pressed && styles.pressed]}
            >
              <Ionicons color={colors.gallery.darkroomInk} name="ellipsis-horizontal" size={16} />
            </Pressable>
          </View>
        ) : null}

        <AppActionSheet
          items={moreSheetItems}
          message={`A: ${leftImage.originalFilename}${rightImage ? `\nB: ${rightImage.originalFilename}` : ''}`}
          onClose={() => setIsMoreSheetVisible(false)}
          space={space}
          title="灯箱工作台操作"
          tone="dark"
          visible={isMoreSheetVisible}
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
    flexDirection: 'row',
    gap: 4,
    justifyContent: 'space-between',
    paddingBottom: spacing[2],
    paddingHorizontal: spacing[2],
  },
  topIconBtn: {
    alignItems: 'center',
    height: 34,
    justifyContent: 'center',
    width: 32,
  },
  topRightGroup: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 5,
  },
  topPillBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.09)',
    borderColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 3,
    height: 28,
    paddingHorizontal: 7,
  },
  topPillBtnUnlocked: {
    backgroundColor: '#F2F2EE',
    borderColor: '#F2F2EE',
  },
  topPillText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.mono,
    fontSize: 10.5,
    fontWeight: '600',
  },
  topPillTextUnlocked: {
    color: '#111111',
  },
  winnerHeaderBadge: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  winnerHeaderText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.mono,
    fontSize: 11,
    fontWeight: '600',
  },
  modeTrack: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    flexShrink: 1,
    padding: 2,
  },
  modeTab: {
    borderRadius: radius.pill,
    paddingHorizontal: 8,
    paddingVertical: 4.5,
  },
  modeTabActive: {
    backgroundColor: '#FFFFFF',
  },
  modeTabText: {
    color: 'rgba(255, 255, 255, 0.68)',
    fontSize: 11.5,
    fontWeight: '500',
  },
  modeTabTextActive: {
    color: '#111111',
    fontWeight: '600',
  },
  queueBar: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderBottomColor: 'rgba(255, 255, 255, 0.08)',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255, 255, 255, 0.08)',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[2],
    height: 64,
    paddingHorizontal: spacing[3],
  },
  queueTargetToggle: {
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderColor: 'rgba(255, 255, 255, 0.2)',
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  queueTargetText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.mono,
    fontSize: 10.5,
    fontWeight: '600',
  },
  queueStripContent: {
    alignItems: 'center',
    gap: 6,
  },
  queueThumbWrap: {
    borderColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: 4,
    borderWidth: 1,
    height: 46,
    overflow: 'hidden',
    position: 'relative',
    width: 46,
  },
  queueThumbActive: {
    borderColor: '#FFFFFF',
    borderWidth: 1.5,
  },
  queueThumbImg: {
    height: '100%',
    width: '100%',
  },
  queueSlotTag: {
    backgroundColor: 'rgba(10, 10, 12, 0.8)',
    borderTopRightRadius: 3,
    bottom: 0,
    left: 0,
    paddingHorizontal: 3,
    paddingVertical: 1,
    position: 'absolute',
  },
  queueSlotTagText: {
    color: '#FFFFFF',
    fontFamily: typography.family.mono,
    fontSize: 8.5,
    fontWeight: '700',
  },
  queueFavDot: {
    backgroundColor: colors.semantic.favorite,
    borderRadius: 3,
    height: 5,
    position: 'absolute',
    right: 3,
    top: 3,
    width: 5,
  },
  stage: {
    overflow: 'hidden',
    position: 'relative',
  },
  curtainClip: {
    bottom: 0,
    left: 0,
    overflow: 'hidden',
    position: 'absolute',
    top: 0,
  },
  onionSkinLayer: {
    opacity: 0.5,
  },
  alignHintWrap: {
    alignItems: 'center',
    bottom: 14,
    left: 0,
    position: 'absolute',
    right: 0,
    zIndex: 8,
  },
  alignHintPill: {
    backgroundColor: 'rgba(12, 13, 17, 0.84)',
    borderColor: 'rgba(255, 255, 255, 0.18)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  alignHintText: {
    color: '#F2F2EE',
    fontFamily: typography.family.mono,
    fontSize: 10,
  },
  dividerTouchStrip: {
    alignItems: 'center',
    bottom: 0,
    justifyContent: 'center',
    left: 0,
    position: 'absolute',
    top: 0,
    width: 44,
    zIndex: 10,
  },
  dividerHairline: {
    backgroundColor: 'rgba(255, 255, 255, 0.9)',
    bottom: 0,
    position: 'absolute',
    top: 0,
    width: 1,
  },
  dividerKnob: {
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 15,
    height: 30,
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.35,
    shadowRadius: 6,
    width: 30,
  },
  splitContainer: {
    flex: 1,
  },
  splitPane: {
    overflow: 'hidden',
    position: 'relative',
  },
  splitDividerHoriz: {
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
    height: 1,
    width: '100%',
  },
  splitDividerVert: {
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
    height: '100%',
    width: 1,
  },
  slotBar: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 5,
    position: 'absolute',
    top: 10,
    zIndex: 6,
  },
  slotBarLeft: {
    left: 10,
  },
  slotBarRight: {
    right: 10,
  },
  slotPinChip: {
    alignItems: 'center',
    backgroundColor: 'rgba(10, 10, 12, 0.68)',
    borderColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 4,
  },
  slotPinChipActive: {
    backgroundColor: '#F2F2EE',
    borderColor: '#F2F2EE',
  },
  queueTogglePill: {
    alignItems: 'center',
    backgroundColor: 'rgba(10, 10, 12, 0.68)',
    borderColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 4,
  },
  stepPair: {
    alignItems: 'center',
    backgroundColor: 'rgba(10, 10, 12, 0.68)',
    borderColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
  },
  stepMiniBtn: {
    alignItems: 'center',
    height: 22,
    justifyContent: 'center',
    width: 22,
  },
  slotMarkerText: {
    ...typography.textStyles.galleryMono,
    color: 'rgba(255, 255, 255, 0.9)',
    fontSize: 10,
  },
  slotMarkerTextActive: {
    color: '#111111',
    fontWeight: '700',
  },
  bottomBar: {
    alignItems: 'center',
    borderTopColor: 'rgba(255, 255, 255, 0.1)',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 6,
    justifyContent: 'space-between',
    paddingHorizontal: spacing[3],
    paddingTop: spacing[2],
  },
  compactBtn: {
    alignItems: 'center',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    flexDirection: 'row',
    gap: 3,
    height: 34,
    justifyContent: 'center',
    minWidth: 44,
    paddingHorizontal: 6,
  },
  compactBtnDisabled: {
    borderColor: 'rgba(255, 255, 255, 0.06)',
    opacity: 0.45,
  },
  compactMonoText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.mono,
    fontSize: 11,
    fontWeight: '600',
  },
  compactDangerText: {
    color: 'rgba(240, 106, 100, 0.94)',
    fontFamily: typography.family.mono,
    fontSize: 11,
    fontWeight: '600',
  },
  compactDisabledText: {
    color: 'rgba(255, 255, 255, 0.32)',
  },
  verdictDangerBtnActive: {
    backgroundColor: 'rgba(239, 108, 108, 0.24)',
    borderColor: 'rgba(239, 108, 108, 0.65)',
  },
  swapBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: 17,
    height: 34,
    justifyContent: 'center',
    width: 34,
  },
  moreBtn: {
    alignItems: 'center',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: 17,
    borderWidth: StyleSheet.hairlineWidth,
    height: 34,
    justifyContent: 'center',
    width: 34,
  },
  winnerActionBtn: {
    alignItems: 'center',
    borderColor: 'rgba(255, 255, 255, 0.18)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    flexDirection: 'row',
    gap: 5,
    height: 38,
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  winnerActionText: {
    color: colors.gallery.darkroomInk,
    fontSize: 12.5,
    fontWeight: '600',
  },
  winnerPrimaryBtn: {
    alignItems: 'center',
    backgroundColor: '#F2F2EE',
    borderRadius: radius.pill,
    height: 38,
    justifyContent: 'center',
    minWidth: 86,
    paddingHorizontal: 18,
  },
  winnerPrimaryText: {
    color: '#111111',
    fontSize: 13,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.72,
  },
});
