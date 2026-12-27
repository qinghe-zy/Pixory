import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { StatusBar as ExpoStatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppDialog } from '../components/AppDialog';
import { useToast } from '../components/AppToast';
import { ContactSheetLoupeModal } from '../components/gallery/ContactSheetLoupeModal';
import { InWindowModal } from '../components/InWindowModal';
import { PersonalStealthCurtain } from '../components/PersonalStealthCurtain';
import { SecureImage } from '../components/SecureImage';
import { QuickCreateGroupDialog, UnifiedTagPicker } from '../components/taxonomy';
import { getGroupTypeLabel } from '../constants/groups';
import {
  groupRepository,
  imageRepository,
  runWithDatabaseSpace,
  tagRepository,
  type GroupRecord,
  type ImageListItem,
  type NeedsOrganizingMode,
  type PixorySpace,
} from '../database';
import { colors, metrics, radius, spacing, typography } from '../design/tokens';
import { useScreenLoad } from '../hooks/useScreenLoad';
import type { ImageViewerContext } from '../navigation/imageViewerContext';
import {
  emitAssetDeleted,
  emitAssetPatched,
  emitAssetRestored,
} from '../services/assetMutationEvents';
import {
  captureBatchUndoSnapshot,
  restoreBatchUndoSnapshot,
} from '../services/batchUndoService';
import { registerPersonalSessionCleanup } from '../services/personalSessionCleanup';
import { emitTaxonomyChanged } from '../taxonomy';
import { formatDuration } from '../utils/formatters';
import { formatImageAssetCode } from '../utils/imageAssetCode';
import {
  TRIAGE_EDGE_BACK_GUARD_DP,
  TRIAGE_SWIPE_UP_THRESHOLD,
  TRIAGE_SWIPE_X_THRESHOLD,
  pickQuickGroupShortcuts,
  popTriageUndoEntry,
  pushTriageUndoEntry,
  resolveEffectiveUpwardAction,
  resolveTriageSwipeDecision,
  resolveUpwardTargetPreview,
  shouldRemoveAfterGroupAssign,
  shouldRemoveAfterTagSave,
  type TriageLastAction,
  type TriageUndoEntry,
} from '../utils/quickOrganizeTriage';
import { normalizeDraftTagNames } from '../utils/tagDrafts';

interface QuickOrganizeScreenProps {
  ipId?: number;
  importBatchId?: number | null;
  space?: PixorySpace;
  onBack: () => void;
  onChanged: () => void;
  onOpenImage: (imageId: number, context: ImageViewerContext) => void;
  onOpenImageDetail?: (imageId: number, context?: ImageViewerContext) => void;
}

const QUEUE_MODES: ReadonlyArray<{ id: NeedsOrganizingMode; label: string }> = [
  { id: 'ungrouped', label: '未分组' },
  { id: 'untagged', label: '无标签' },
  { id: 'all-incomplete', label: '全部待完善' },
];

const CARD_RETURN_SPRING = {
  damping: 24,
  stiffness: 260,
  mass: 0.85,
} as const;

export function QuickOrganizeScreen({
  ipId,
  importBatchId = null,
  space = 'normal',
  onBack,
  onChanged,
  onOpenImage,
  onOpenImageDetail,
}: QuickOrganizeScreenProps) {
  const { showToast, showUndoSnackbar } = useToast();
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const statusBarTop =
    Platform.OS === 'android' ? Math.max(StatusBar.currentHeight ?? 0, insets.top) : insets.top;

  const [queueMode, setQueueMode] = useState<NeedsOrganizingMode>('ungrouped');
  const { data, isLoading, errorMessage, reload, setData } = useScreenLoad<{
    images: ImageListItem[];
    groups: GroupRecord[];
    groupIdsByImageId: Record<number, number[]>;
  }>(
    async () => {
      const [images, groups] = await runWithDatabaseSpace(space, (db) =>
        Promise.all([
          imageRepository.findNeedsOrganizing(db, { ipId, importBatchId, mode: queueMode }),
          ipId != null ? groupRepository.findByIpId(db, ipId) : groupRepository.findAll(db),
        ]),
      );
      const groupIdsByImageId =
        images.length > 0
          ? await runWithDatabaseSpace(space, (db) =>
              imageRepository.findGroupIdsByImageIds(
                db,
                images.map((item) => item.id),
              ),
            )
          : {};
      return { images, groups, groupIdsByImageId };
    },
    [importBatchId, ipId, queueMode, space],
    {
      formatError: (error) =>
        `读取待整理队列失败：${error instanceof Error ? error.message : '未知错误'}`,
      initialData: { images: [], groups: [], groupIdsByImageId: {} },
      deferUntilInteractions: true,
    },
  );

  const images = data?.images ?? [];
  const groups = data?.groups ?? [];
  const groupIdsByImageId = data?.groupIdsByImageId ?? {};

  const [currentIndex, setCurrentIndex] = useState(0);
  const [recentGroupIds, setRecentGroupIds] = useState<number[]>([]);
  const [lastAction, setLastAction] = useState<TriageLastAction | null>(null);
  const [undoStack, setUndoStack] = useState<TriageUndoEntry[]>([]);
  const [isMutating, setIsMutating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ImageListItem | null>(null);
  const [isGroupDrawerOpen, setIsGroupDrawerOpen] = useState(false);
  const [isTagDrawerOpen, setIsTagDrawerOpen] = useState(false);
  const [isCreateGroupVisible, setIsCreateGroupVisible] = useState(false);
  const [isContactSheetOpen, setIsContactSheetOpen] = useState(false);
  const [tagInput, setTagInput] = useState('');
  const [draftTagNames, setDraftTagNames] = useState<string[]>([]);

  const isMutatingRef = useRef(false);
  const sessionRef = useRef(0);
  const pendingRestoreIndexRef = useRef<number | null>(null);

  const current = images[currentIndex] ?? null;
  const nextPreview = images[currentIndex + 1] ?? null;
  const currentGroups = useMemo(
    () => (current ? groups.filter((group) => group.ipId === current.ipId) : []),
    [current, groups],
  );
  const currentIpGroupIdSet = useMemo(
    () => new Set(currentGroups.map((g) => g.id)),
    [currentGroups],
  );
  const quickGroups = useMemo(
    () => pickQuickGroupShortcuts(currentGroups, recentGroupIds, 3),
    [currentGroups, recentGroupIds],
  );
  const currentGroupIds = useMemo(
    () =>
      current
        ? groupIdsByImageId[current.id] ?? (current.groupId != null ? [current.groupId] : [])
        : [],
    [current, groupIdsByImageId],
  );
  // Strict cross-IP guard: never apply IP A's group action onto IP B's card
  const effectiveUpwardAction = useMemo(
    () => resolveEffectiveUpwardAction(lastAction, current?.ipId ?? null, currentIpGroupIdSet),
    [current?.ipId, currentIpGroupIdSet, lastAction],
  );
  const upwardPreview = useMemo(
    () => resolveUpwardTargetPreview(effectiveUpwardAction),
    [effectiveUpwardAction],
  );

  const txSV = useSharedValue(0);
  const tySV = useSharedValue(0);
  const crossedUpThresholdSV = useSharedValue(false);

  // Reset queue-scoped session state on mode/scope change
  useEffect(() => {
    sessionRef.current += 1;
    pendingRestoreIndexRef.current = null;
    isMutatingRef.current = false;
    setIsMutating(false);
    setCurrentIndex(0);
    setUndoStack([]);
    setDeleteTarget(null);
    setIsGroupDrawerOpen(false);
    setIsTagDrawerOpen(false);
    txSV.value = 0;
    tySV.value = 0;
    crossedUpThresholdSV.value = false;
  }, [crossedUpThresholdSV, importBatchId, ipId, queueMode, space, txSV, tySV]);

  // Strict privacy space isolation: never leak group/tag labels across normal <-> personal space
  useEffect(() => {
    setLastAction(null);
    setRecentGroupIds([]);
    setIsContactSheetOpen(false);
    if (space !== 'personal') {
      return undefined;
    }
    return registerPersonalSessionCleanup('quickOrganizeScreen', () => {
      sessionRef.current += 1;
      pendingRestoreIndexRef.current = null;
      setLastAction(null);
      setRecentGroupIds([]);
      setUndoStack([]);
      setDraftTagNames([]);
      setTagInput('');
      setDeleteTarget(null);
      setIsGroupDrawerOpen(false);
      setIsTagDrawerOpen(false);
      setIsContactSheetOpen(false);
    });
  }, [space]);

  useEffect(() => {
    if (images.length === 0) {
      setCurrentIndex(0);
      if (isContactSheetOpen) {
        setIsContactSheetOpen(false);
      }
      return;
    }
    if (pendingRestoreIndexRef.current !== null) {
      const targetIdx = Math.max(0, Math.min(pendingRestoreIndexRef.current, images.length - 1));
      pendingRestoreIndexRef.current = null;
      setCurrentIndex(targetIdx);
      return;
    }
    setCurrentIndex((index) => Math.min(index, images.length - 1));
  }, [images, isContactSheetOpen]);

  useEffect(() => {
    setDraftTagNames(current?.tagNames ?? []);
    setTagInput('');
  }, [current?.id, current?.tagNames]);

  const resetCardPosition = useCallback(() => {
    txSV.value = 0;
    tySV.value = 0;
    crossedUpThresholdSV.value = false;
  }, [crossedUpThresholdSV, txSV, tySV]);

  const advanceOrStay = useCallback(
    (removeId: number | null, advanceIndex = true) => {
      if (removeId != null) {
        setData((prev) =>
          prev ? { ...prev, images: prev.images.filter((item) => item.id !== removeId) } : prev,
        );
      } else if (advanceIndex) {
        setCurrentIndex((prev) => Math.min(prev + 1, Math.max(images.length - 1, 0)));
      }
      resetCardPosition();
    },
    [images.length, resetCardPosition, setData],
  );

  const getViewerContext = useCallback(
    (image: ImageListItem): ImageViewerContext => {
      if (importBatchId != null) {
        return { type: 'import-batch', ipId: image.ipId, importBatchId, space };
      }
      return { type: 'ip-all', ipId: image.ipId, filter: { type: 'all' }, space };
    },
    [importBatchId, space],
  );

  const triggerUpwardThresholdHaptic = useCallback(() => {
    void Haptics.selectionAsync().catch(() => {});
  }, []);

  const commitAssignGroup = useCallback(
    async (
      target: ImageListItem,
      group: GroupRecord,
      prevIdx: number,
      fromQuickSlot: boolean,
      willRemove: boolean,
      reqSession: number,
    ) => {
      try {
        const snapshot = await runWithDatabaseSpace(space, (db) =>
          captureBatchUndoSnapshot(db, [target.id]),
        );
        await runWithDatabaseSpace(space, (db) =>
          imageRepository.addManyToGroup(db, [target.id], group.id),
        );
        if (sessionRef.current !== reqSession) return;
        emitTaxonomyChanged(space, 'groups');
        emitAssetPatched(space, target.id, {});
        setData((prev) => {
          if (!prev) return prev;
          const prevGids = prev.groupIdsByImageId[target.id] ?? (target.groupId != null ? [target.groupId] : []);
          const nextGids = prevGids.includes(group.id) ? prevGids : [...prevGids, group.id];
          return {
            ...prev,
            groupIdsByImageId: {
              ...prev.groupIdsByImageId,
              [target.id]: nextGids,
            },
          };
        });
        setRecentGroupIds((prev) => [group.id, ...prev.filter((id) => id !== group.id)].slice(0, 6));
        setLastAction({ type: 'group', groupId: group.id, ipId: group.ipId, label: group.name });
        setUndoStack((prev) =>
          pushTriageUndoEntry(prev, {
            kind: 'group',
            imageId: target.id,
            groupId: group.id,
            groupName: group.name,
            previousIndex: prevIdx,
            undoSnapshot: snapshot,
          }),
        );
        if (willRemove) {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        } else {
          void Haptics.selectionAsync().catch(() => {});
        }
        showToast(fromQuickSlot ? `已归入「${group.name}」` : `已加入「${group.name}」`);
        onChanged();
        advanceOrStay(willRemove ? target.id : null, false);
      } catch (error) {
        showToast({
          message: error instanceof Error ? `归组失败：${error.message}` : '归组失败',
          tone: 'error',
        });
        resetCardPosition();
      } finally {
        if (sessionRef.current === reqSession) {
          isMutatingRef.current = false;
          setIsMutating(false);
        }
      }
    },
    [advanceOrStay, onChanged, resetCardPosition, setData, showToast, space],
  );

  const handleAssignGroup = useCallback(
    (group: GroupRecord, fromQuickSlot = false) => {
      if (!current || isMutatingRef.current) return;
      if (group.ipId !== current.ipId) {
        showToast({ message: '不能将素材归入其他 IP 的分组', tone: 'error' });
        resetCardPosition();
        return;
      }
      const target = current;
      const prevIdx = currentIndex;
      const reqSession = sessionRef.current;
      const willRemove = shouldRemoveAfterGroupAssign(queueMode, target.tagNames?.length ?? 0);

      isMutatingRef.current = true;
      setIsMutating(true);
      setIsGroupDrawerOpen(false);

      // Play smooth 150ms upward fly-out ONLY when assigning group removes the card from the active queue
      if (fromQuickSlot && willRemove && !reducedMotion) {
        tySV.value = withTiming(-240, { duration: 150 }, () => {
          runOnJS(commitAssignGroup)(target, group, prevIdx, fromQuickSlot, willRemove, reqSession);
        });
        return;
      }
      void commitAssignGroup(target, group, prevIdx, fromQuickSlot, willRemove, reqSession);
    },
    [commitAssignGroup, current, currentIndex, queueMode, reducedMotion, resetCardPosition, showToast, tySV],
  );

  const handleFavoriteAdvance = useCallback(async () => {
    if (!current || isMutatingRef.current) return;
    const target = current;
    const prevIdx = currentIndex;
    const prevFav = Boolean(target.isFavorite);
    const reqSession = sessionRef.current;
    isMutatingRef.current = true;
    setIsMutating(true);
    try {
      const snapshot = await runWithDatabaseSpace(space, (db) =>
        captureBatchUndoSnapshot(db, [target.id]),
      );
      await runWithDatabaseSpace(space, (db) => imageRepository.updateFavorite(db, target.id, true));
      if (sessionRef.current !== reqSession) return;
      emitAssetPatched(space, target.id, { isFavorite: true });
      setData((prev) =>
        prev
          ? {
              ...prev,
              images: prev.images.map((item) =>
                item.id === target.id ? { ...item, isFavorite: true } : item,
              ),
            }
          : prev,
      );
      setLastAction({ type: 'favorite', label: '收藏' });
      setUndoStack((prev) =>
        pushTriageUndoEntry(prev, {
          kind: 'favorite',
          imageId: target.id,
          previousFavorite: prevFav,
          previousIndex: prevIdx,
          undoSnapshot: snapshot,
        }),
      );
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      onChanged();
      if (prevIdx >= images.length - 1) {
        showToast('已收藏（已是队列最后一张）');
        advanceOrStay(null, false);
      } else {
        advanceOrStay(null, true);
      }
    } catch (error) {
      showToast({
        message: error instanceof Error ? `收藏失败：${error.message}` : '收藏失败',
        tone: 'error',
      });
      resetCardPosition();
    } finally {
      if (sessionRef.current === reqSession) {
        isMutatingRef.current = false;
        setIsMutating(false);
      }
    }
  }, [advanceOrStay, current, currentIndex, images.length, onChanged, resetCardPosition, setData, showToast, space]);

  const handleSkipAdvance = useCallback(() => {
    if (!current || isMutatingRef.current) return;
    if (currentIndex >= images.length - 1) {
      void Haptics.selectionAsync().catch(() => {});
      showToast('已是队列最后一张');
      resetCardPosition();
      return;
    }
    void Haptics.selectionAsync().catch(() => {});
    setUndoStack((prev) =>
      pushTriageUndoEntry(prev, {
        kind: 'skip',
        imageId: current.id,
        previousIndex: currentIndex,
      }),
    );
    advanceOrStay(null, true);
  }, [advanceOrStay, current, currentIndex, images.length, resetCardPosition, showToast]);

  const handleSaveTags = useCallback(async () => {
    if (!current || isMutatingRef.current) return;
    const target = current;
    const prevIdx = currentIndex;
    const merged = normalizeDraftTagNames([
      ...draftTagNames,
      ...tagInput
        .split(/[,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    ]);
    if (merged.length === 0) {
      showToast('请先输入或选择至少一个标签');
      return;
    }
    const reqSession = sessionRef.current;
    const willRemove = shouldRemoveAfterTagSave(queueMode, currentGroupIds.length);
    isMutatingRef.current = true;
    setIsMutating(true);
    setIsTagDrawerOpen(false);
    try {
      const snapshot = await runWithDatabaseSpace(space, (db) =>
        captureBatchUndoSnapshot(db, [target.id]),
      );
      await runWithDatabaseSpace(space, (db) => tagRepository.setImageTags(db, target.id, merged));
      if (sessionRef.current !== reqSession) return;
      emitTaxonomyChanged(space, 'tags');
      emitAssetPatched(space, target.id, {});
      setData((prev) =>
        prev
          ? {
              ...prev,
              images: prev.images.map((item) =>
                item.id === target.id ? { ...item, tagNames: merged } : item,
              ),
            }
          : prev,
      );
      const label = merged.slice(0, 2).join('、');
      setLastAction({ type: 'tags', tags: merged, label });
      setUndoStack((prev) =>
        pushTriageUndoEntry(prev, {
          kind: 'tags',
          imageId: target.id,
          label,
          previousIndex: prevIdx,
          undoSnapshot: snapshot,
        }),
      );
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      showToast(`已保存 ${merged.length} 个标签`);
      onChanged();
      advanceOrStay(willRemove ? target.id : null, false);
    } catch (error) {
      showToast({
        message: error instanceof Error ? `更新标签失败：${error.message}` : '更新标签失败',
        tone: 'error',
      });
    } finally {
      if (sessionRef.current === reqSession) {
        isMutatingRef.current = false;
        setIsMutating(false);
      }
    }
  }, [
    advanceOrStay,
    current,
    currentGroupIds.length,
    currentIndex,
    draftTagNames,
    onChanged,
    queueMode,
    setData,
    showToast,
    space,
    tagInput,
  ]);

  const handleUpwardSwipeAction = useCallback(async () => {
    if (!current || isMutatingRef.current) return;
    const action = effectiveUpwardAction;
    if (!action) {
      resetCardPosition();
      setIsGroupDrawerOpen(true);
      return;
    }
    if (action.type === 'group') {
      const targetGroup = currentGroups.find((g) => g.id === action.groupId && g.ipId === current.ipId);
      if (targetGroup) {
        // Card already flew up via gesture; commit directly without double animation
        const target = current;
        const prevIdx = currentIndex;
        const reqSession = sessionRef.current;
        const willRemove = shouldRemoveAfterGroupAssign(queueMode, target.tagNames?.length ?? 0);
        isMutatingRef.current = true;
        setIsMutating(true);
        await commitAssignGroup(target, targetGroup, prevIdx, true, willRemove, reqSession);
        return;
      }
      resetCardPosition();
      setIsGroupDrawerOpen(true);
      return;
    }
    if (action.type === 'favorite') {
      await handleFavoriteAdvance();
      return;
    }
    // Apply last tags (cross-IP legal)
    const target = current;
    const prevIdx = currentIndex;
    const reqSession = sessionRef.current;
    const willRemove = shouldRemoveAfterTagSave(queueMode, currentGroupIds.length);
    isMutatingRef.current = true;
    setIsMutating(true);
    try {
      const snapshot = await runWithDatabaseSpace(space, (db) =>
        captureBatchUndoSnapshot(db, [target.id]),
      );
      await runWithDatabaseSpace(space, (db) =>
        tagRepository.addTagsToImages(db, [target.id], action.tags),
      );
      if (sessionRef.current !== reqSession) return;
      emitTaxonomyChanged(space, 'tags');
      emitAssetPatched(space, target.id, {});
      setData((prev) =>
        prev
          ? {
              ...prev,
              images: prev.images.map((item) =>
                item.id === target.id
                  ? { ...item, tagNames: normalizeDraftTagNames([...(item.tagNames ?? []), ...action.tags]) }
                  : item,
              ),
            }
          : prev,
      );
      setUndoStack((prev) =>
        pushTriageUndoEntry(prev, {
          kind: 'tags',
          imageId: target.id,
          label: action.label,
          previousIndex: prevIdx,
          undoSnapshot: snapshot,
        }),
      );
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      showToast(`已沿用标签：${action.label}`);
      onChanged();
      advanceOrStay(willRemove ? target.id : null, false);
    } catch (error) {
      showToast({
        message: error instanceof Error ? `沿用标签失败：${error.message}` : '沿用标签失败',
        tone: 'error',
      });
      resetCardPosition();
    } finally {
      if (sessionRef.current === reqSession) {
        isMutatingRef.current = false;
        setIsMutating(false);
      }
    }
  }, [
    advanceOrStay,
    commitAssignGroup,
    current,
    currentGroupIds.length,
    currentGroups,
    currentIndex,
    effectiveUpwardAction,
    handleFavoriteAdvance,
    onChanged,
    queueMode,
    resetCardPosition,
    setData,
    showToast,
    space,
  ]);

  const handleUndoStep = useCallback(async () => {
    if (isMutatingRef.current) return;
    const { entry, nextStack } = popTriageUndoEntry(undoStack);
    if (!entry) return;
    setUndoStack(nextStack);

    if (entry.kind === 'skip') {
      setCurrentIndex(Math.max(0, Math.min(Math.max(images.length - 1, 0), entry.previousIndex)));
      void Haptics.selectionAsync().catch(() => {});
      return;
    }

    const reqSession = sessionRef.current;
    isMutatingRef.current = true;
    setIsMutating(true);
    try {
      if (entry.undoSnapshot && entry.undoSnapshot.images.length > 0) {
        await runWithDatabaseSpace(space, (db) => restoreBatchUndoSnapshot(db, entry.undoSnapshot!));
      } else if (entry.kind === 'favorite') {
        await runWithDatabaseSpace(space, (db) =>
          imageRepository.updateFavorite(db, entry.imageId, entry.previousFavorite),
        );
      } else if (entry.kind === 'group') {
        await runWithDatabaseSpace(space, (db) =>
          imageRepository.removeManyFromGroup(db, [entry.imageId], entry.groupId),
        );
      } else if (entry.kind === 'trash') {
        await runWithDatabaseSpace(space, (db) => imageRepository.restoreMany(db, [entry.imageId]));
      }
      if (sessionRef.current !== reqSession) return;

      if (entry.kind === 'favorite') {
        emitAssetPatched(space, entry.imageId, { isFavorite: entry.previousFavorite });
        setData((prev) =>
          prev
            ? {
                ...prev,
                images: prev.images.map((item) =>
                  item.id === entry.imageId ? { ...item, isFavorite: entry.previousFavorite } : item,
                ),
              }
            : prev,
        );
        setCurrentIndex(Math.max(0, Math.min(Math.max(images.length - 1, 0), entry.previousIndex)));
        showToast('已撤回上一项收藏');
      } else if (entry.kind === 'group') {
        emitTaxonomyChanged(space, 'groups');
        emitAssetPatched(space, entry.imageId, {});
        pendingRestoreIndexRef.current = entry.previousIndex;
        reload();
        showToast(`已撤回归入「${entry.groupName}」`);
      } else if (entry.kind === 'tags') {
        emitTaxonomyChanged(space, 'tags');
        emitAssetPatched(space, entry.imageId, {});
        pendingRestoreIndexRef.current = entry.previousIndex;
        reload();
        showToast('已撤回标签修改');
      } else if (entry.kind === 'trash') {
        emitTaxonomyChanged(space, 'all');
        emitAssetRestored(space, entry.imageId);
        pendingRestoreIndexRef.current = entry.previousIndex;
        reload();
        showToast('已从回收站恢复');
      }
      onChanged();
    } catch {
      showToast({ message: '撤销失败', tone: 'error' });
    } finally {
      if (sessionRef.current === reqSession) {
        isMutatingRef.current = false;
        setIsMutating(false);
      }
    }
  }, [images.length, onChanged, reload, setData, showToast, space, undoStack]);

  const confirmDelete = useCallback(async () => {
    if (!deleteTarget || isMutatingRef.current) return;
    const target = deleteTarget;
    const prevIdx = currentIndex;
    const reqSession = sessionRef.current;
    setDeleteTarget(null);
    isMutatingRef.current = true;
    setIsMutating(true);
    try {
      const snapshot = await runWithDatabaseSpace(space, (db) =>
        captureBatchUndoSnapshot(db, [target.id]),
      );
      await runWithDatabaseSpace(space, (db) => imageRepository.softDeleteMany(db, [target.id]));
      if (sessionRef.current !== reqSession) return;
      emitTaxonomyChanged(space, 'all');
      emitAssetDeleted(space, target.id);
      setUndoStack((prev) =>
        pushTriageUndoEntry(prev, {
          kind: 'trash',
          imageId: target.id,
          previousIndex: prevIdx,
          undoSnapshot: snapshot,
        }),
      );
      advanceOrStay(target.id, false);
      onChanged();
      let didRestoreViaSnackbar = false;
      showUndoSnackbar({
        message: '已移入回收站',
        undoLabel: '撤销',
        durationMs: 5200,
        onUndo: () => {
          if (didRestoreViaSnackbar) return;
          didRestoreViaSnackbar = true;
          // Deduplicate against bottom-bar undo stack so the restored card is not undone twice
          setUndoStack((prev) => {
            const idx = [...prev]
              .reverse()
              .findIndex((item) => item.kind === 'trash' && item.imageId === target.id);
            if (idx < 0) return prev;
            const actualIndex = prev.length - 1 - idx;
            return [...prev.slice(0, actualIndex), ...prev.slice(actualIndex + 1)];
          });
          void runWithDatabaseSpace(space, (db) => restoreBatchUndoSnapshot(db, snapshot))
            .then(() => {
              emitTaxonomyChanged(space, 'all');
              emitAssetRestored(space, target.id);
              if (sessionRef.current === reqSession) {
                pendingRestoreIndexRef.current = prevIdx;
              }
              onChanged();
              reload();
              showToast('已恢复');
            })
            .catch(() => {
              didRestoreViaSnackbar = false;
              showToast('恢复失败');
            });
        },
      });
    } catch (error) {
      showToast({
        message: error instanceof Error ? `删除失败：${error.message}` : '删除失败',
        tone: 'error',
      });
    } finally {
      if (sessionRef.current === reqSession) {
        isMutatingRef.current = false;
        setIsMutating(false);
      }
    }
  }, [advanceOrStay, currentIndex, deleteTarget, onChanged, reload, showToast, showUndoSnackbar, space]);

  const commitGestureDecision = useCallback(
    (decision: 'favorite' | 'skip' | 'apply-last-or-group') => {
      if (decision === 'favorite') {
        void handleFavoriteAdvance();
      } else if (decision === 'skip') {
        handleSkipAdvance();
      } else {
        void handleUpwardSwipeAction();
      }
    },
    [handleFavoriteAdvance, handleSkipAdvance, handleUpwardSwipeAction],
  );

  const cardPanGesture = useMemo(() => {
    const flyDistance = Math.max(screenWidth * 1.15, 420);
    const vpW = screenWidth;
    const hasEffectiveUpAction = Boolean(effectiveUpwardAction);
    const hasNextCard = currentIndex < images.length - 1;
    const willUpwardActionLeaveCard =
      effectiveUpwardAction?.type === 'group'
        ? shouldRemoveAfterGroupAssign(queueMode, current?.tagNames?.length ?? 0)
        : effectiveUpwardAction?.type === 'tags'
          ? shouldRemoveAfterTagSave(queueMode, currentGroupIds.length)
          : effectiveUpwardAction?.type === 'favorite'
            ? hasNextCard
            : false;
    const isReduced = Boolean(reducedMotion);

    return Gesture.Pan()
      .enabled(Boolean(current) && !isMutating)
      .maxPointers(1)
      .onTouchesDown((e, manager) => {
        'worklet';
        const touch = e.allTouches[0];
        if (
          !touch ||
          touch.absoluteX < TRIAGE_EDGE_BACK_GUARD_DP ||
          touch.absoluteX > vpW - TRIAGE_EDGE_BACK_GUARD_DP
        ) {
          manager.fail();
          return;
        }
        crossedUpThresholdSV.value = false;
      })
      .onUpdate((e) => {
        'worklet';
        txSV.value = e.translationX;
        tySV.value = Math.min(28, e.translationY);

        const inUpwardZone =
          e.translationY <= TRIAGE_SWIPE_UP_THRESHOLD &&
          Math.abs(e.translationY) >= Math.abs(e.translationX) * 1.15;
        if (inUpwardZone && !crossedUpThresholdSV.value) {
          crossedUpThresholdSV.value = true;
          runOnJS(triggerUpwardThresholdHaptic)();
        } else if (!inUpwardZone && crossedUpThresholdSV.value && e.translationY > TRIAGE_SWIPE_UP_THRESHOLD + 12) {
          crossedUpThresholdSV.value = false;
        }
      })
      .onEnd((e, success) => {
        'worklet';
        crossedUpThresholdSV.value = false;
        if (!success) {
          txSV.value = isReduced ? 0 : withSpring(0, CARD_RETURN_SPRING);
          tySV.value = isReduced ? 0 : withSpring(0, CARD_RETURN_SPRING);
          return;
        }
        const decision = resolveTriageSwipeDecision(
          e.translationX,
          e.translationY,
          e.velocityX,
          e.velocityY,
        );
        if (decision === 'none') {
          if (isReduced) {
            txSV.value = 0;
            tySV.value = 0;
          } else {
            txSV.value = withSpring(0, CARD_RETURN_SPRING);
            tySV.value = withSpring(0, CARD_RETURN_SPRING);
          }
          return;
        }
        if (isReduced) {
          runOnJS(commitGestureDecision)(decision);
          return;
        }
        if (decision === 'favorite') {
          if (!hasNextCard) {
            txSV.value = withSpring(0, CARD_RETURN_SPRING);
            tySV.value = withSpring(0, CARD_RETURN_SPRING);
            runOnJS(commitGestureDecision)('favorite');
            return;
          }
          txSV.value = withTiming(flyDistance, { duration: 180 }, () => {
            runOnJS(commitGestureDecision)('favorite');
          });
        } else if (decision === 'skip') {
          if (!hasNextCard) {
            txSV.value = withSpring(0, CARD_RETURN_SPRING);
            tySV.value = withSpring(0, CARD_RETURN_SPRING);
            runOnJS(commitGestureDecision)('skip');
            return;
          }
          txSV.value = withTiming(-flyDistance, { duration: 180 }, () => {
            runOnJS(commitGestureDecision)('skip');
          });
        } else if (!hasEffectiveUpAction || !willUpwardActionLeaveCard) {
          // Spring card back in place when opening picker or when action leaves card in active queue
          txSV.value = withSpring(0, CARD_RETURN_SPRING);
          tySV.value = withSpring(0, CARD_RETURN_SPRING);
          runOnJS(commitGestureDecision)('apply-last-or-group');
        } else {
          tySV.value = withTiming(-240, { duration: 170 }, () => {
            runOnJS(commitGestureDecision)('apply-last-or-group');
          });
        }
      });
  }, [
    commitGestureDecision,
    crossedUpThresholdSV,
    current,
    currentGroupIds.length,
    currentIndex,
    effectiveUpwardAction,
    images.length,
    isMutating,
    queueMode,
    reducedMotion,
    screenWidth,
    triggerUpwardThresholdHaptic,
    txSV,
    tySV,
  ]);

  const frontCardStyle = useAnimatedStyle(() => {
    const rotDeg = interpolate(txSV.value, [-180, 0, 180], [-7.5, 0, 7.5], Extrapolation.CLAMP);
    return {
      transform: [
        { translateX: txSV.value },
        { translateY: tySV.value },
        { rotate: `${rotDeg}deg` },
      ],
    };
  });

  const rearCardStyle = useAnimatedStyle(() => {
    const mag = Math.min(1, Math.hypot(txSV.value, tySV.value) / 140);
    return {
      opacity: 0.56 + mag * 0.44,
      transform: [{ scale: 0.945 + mag * 0.055 }, { translateY: 10 - mag * 10 }],
    };
  });

  const pickStampStyle = useAnimatedStyle(() => ({
    opacity: interpolate(txSV.value, [28, TRIAGE_SWIPE_X_THRESHOLD], [0, 1], Extrapolation.CLAMP),
  }));

  const skipStampStyle = useAnimatedStyle(() => ({
    opacity: interpolate(txSV.value, [-28, -TRIAGE_SWIPE_X_THRESHOLD], [0, 1], Extrapolation.CLAMP),
  }));

  const upwardBannerStyle = useAnimatedStyle(() => {
    const pull = interpolate(tySV.value, [-16, TRIAGE_SWIPE_UP_THRESHOLD], [0, 1], Extrapolation.CLAMP);
    return {
      opacity: 0.52 + pull * 0.48,
      transform: [{ scale: 1 + pull * 0.05 }],
    };
  });

  const handleContactSheetMutated = useCallback(() => {
    // Discard pre-batch triage undo entries so returning from contact-sheet edits never replays stale steps
    setUndoStack([]);
    reload();
    onChanged();
  }, [onChanged, reload]);

  return (
    <View style={styles.darkroomRoot}>
      <ExpoStatusBar style="light" translucent />

      {/* Silent Monochrome Darkroom Top Bar */}
      <View style={[styles.topBar, { paddingTop: Math.max(statusBarTop + spacing[1], spacing[4]) }]}>
        <Pressable
          accessibilityLabel="退出暗房审片台"
          accessibilityRole="button"
          hitSlop={10}
          onPress={onBack}
          style={({ pressed }) => [styles.topBackBtn, pressed && styles.pressed]}
        >
          <Ionicons color={colors.gallery.darkroomInk} name="chevron-back" size={20} />
        </Pressable>

        <View style={styles.topTitleGroup}>
          <Text numberOfLines={1} style={styles.topTitle}>
            暗房审片台
          </Text>
          {images.length > 0 ? (
            <Text style={styles.topCounterMono}>
              {String(currentIndex + 1).padStart(2, '0')} / {String(images.length).padStart(2, '0')}
            </Text>
          ) : null}
        </View>

        {images.length > 0 ? (
          <Pressable
            accessibilityLabel="在 35mm 光学接触表中批量划选整理"
            accessibilityRole="button"
            onPress={() => setIsContactSheetOpen(true)}
            style={({ pressed }) => [styles.contactSheetBtn, pressed && styles.pressed]}
          >
            <Ionicons color={colors.gallery.darkroomInk} name="film-outline" size={14} />
            <Text style={styles.contactSheetBtnText}>接触表</Text>
          </Pressable>
        ) : (
          <View style={styles.topRightSpacer} />
        )}
      </View>

      {/* Minimalist 3-Mode Queue Switcher */}
      <View style={styles.modeSwitchRow}>
        {QUEUE_MODES.map((tab) => {
          const active = queueMode === tab.id;
          return (
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              key={tab.id}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => {});
                setQueueMode(tab.id);
              }}
              style={[styles.modeChip, active && styles.modeChipActive]}
            >
              <Text style={[styles.modeChipText, active && styles.modeChipTextActive]}>
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* Main Triage Surface */}
      {isLoading ? (
        <View style={styles.stateCenter}>
          <ActivityIndicator color="rgba(240, 237, 232, 0.72)" size="small" />
          <Text style={styles.stateSub}>正在装填暗房底片队列...</Text>
        </View>
      ) : errorMessage ? (
        <View style={styles.stateCenter}>
          <Ionicons color="rgba(240, 237, 232, 0.44)" name="alert-circle-outline" size={30} />
          <Text style={styles.stateTitle}>读取待整理队列失败</Text>
          <Text style={styles.stateSub}>{errorMessage}</Text>
          <Pressable
            accessibilityRole="button"
            onPress={reload}
            style={({ pressed }) => [styles.emptyGhostBtn, pressed && styles.pressed]}
          >
            <Text style={styles.emptyGhostBtnText}>重试</Text>
          </Pressable>
        </View>
      ) : images.length === 0 ? (
        <View style={[styles.stateCenter, { paddingBottom: Math.max(insets.bottom + 24, 36) }]}>
          <Ionicons color="rgba(240, 237, 232, 0.42)" name="checkmark-done-outline" size={34} />
          <Text style={styles.stateTitle}>暗房收工</Text>
          <Text style={styles.stateSub}>
            {queueMode === 'untagged'
              ? '当前范围内全部素材均已完成标签归档。'
              : queueMode === 'all-incomplete'
                ? '所有待完善素材均已整理完毕。'
                : '当前范围内未分组素材已全部归档。'}
          </Text>
          <View style={styles.emptyActionsRow}>
            {undoStack.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                disabled={isMutating}
                onPress={() => void handleUndoStep()}
                style={({ pressed }) => [styles.emptyGhostBtn, pressed && styles.pressed]}
              >
                <Ionicons color={colors.gallery.darkroomInk} name="arrow-undo-outline" size={14} />
                <Text style={styles.emptyGhostBtnText}>撤销上一步</Text>
              </Pressable>
            ) : null}
            {queueMode === 'ungrouped' ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setQueueMode('untagged')}
                style={({ pressed }) => [styles.emptyGhostBtn, pressed && styles.pressed]}
              >
                <Text style={styles.emptyGhostBtnText}>继续看无标签</Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              onPress={onBack}
              style={({ pressed }) => [styles.emptyPrimaryBtn, pressed && styles.pressed]}
            >
              <Text style={styles.emptyPrimaryBtnText}>返回画廊</Text>
            </Pressable>
          </View>
        </View>
      ) : current ? (
        <View style={[styles.triageBody, { paddingBottom: Math.max(insets.bottom + spacing[2], spacing[4]) }]}>
          {/* Always-visible upward swipe target whisper (eliminates blind upward swipe) */}
          <Animated.View style={[styles.upwardPreviewPill, upwardBannerStyle]}>
            <Text numberOfLines={1} style={styles.upwardPreviewText}>
              {upwardPreview.label}
            </Text>
          </Animated.View>

          {/* 2-Layer Physics Triage Card Stack (100% opaque #121316 backing + contain zero-crop) */}
          <View style={styles.deckStage}>
            {nextPreview ? (
              <Animated.View pointerEvents="none" style={[styles.cardShell, styles.rearCard, rearCardStyle]}>
                <SecureImage
                  contentFit="contain"
                  space={space}
                  style={styles.cardImage}
                  transition={0}
                  uri={nextPreview.coverThumbnailFileUri ?? nextPreview.thumbnailFileUri ?? nextPreview.originalFileUri}
                />
              </Animated.View>
            ) : null}

            <GestureDetector gesture={cardPanGesture}>
              <Animated.View style={[styles.cardShell, frontCardStyle]}>
                <Pressable
                  onPress={() => {
                    const context = getViewerContext(current);
                    if (current.mediaType === 'video' && onOpenImageDetail) {
                      onOpenImageDetail(current.id, context);
                      return;
                    }
                    onOpenImage(current.id, context);
                  }}
                  style={StyleSheet.absoluteFill}
                >
                  <SecureImage
                    contentFit="contain"
                    space={space}
                    style={styles.cardImage}
                    transition={0}
                    uri={current.originalFileUri || current.coverThumbnailFileUri || current.thumbnailFileUri || ''}
                  />
                </Pressable>

                {/* Right-swipe PICK stamp */}
                <Animated.View pointerEvents="none" style={[styles.stampBadge, styles.stampPick, pickStampStyle]}>
                  <Text style={styles.stampPickText}>★ PICK</Text>
                </Animated.View>

                {/* Left-swipe SKIP stamp */}
                <Animated.View pointerEvents="none" style={[styles.stampBadge, styles.stampSkip, skipStampStyle]}>
                  <Text style={styles.stampSkipText}>SKIP</Text>
                </Animated.View>

                {/* Quiet metadata strip along bottom inside card */}
                <View pointerEvents="none" style={styles.cardMetaBar}>
                  <Text numberOfLines={1} style={styles.cardMetaText}>
                    {formatImageAssetCode(current)} · {current.originalFilename}
                  </Text>
                  {current.mediaType === 'video' ? (
                    <Text style={styles.cardMetaMono}>{formatDuration(current.durationMs)}</Text>
                  ) : current.isFavorite ? (
                    <Ionicons color={colors.semantic.favorite} name="star" size={12} />
                  ) : null}
                </View>
              </Animated.View>
            </GestureDetector>
          </View>

          {/* Single-row one-tap quick group direct slot (max 3 recent/frequent + '+', or '+ 新建分组' when empty) */}
          <View style={styles.quickGroupRow}>
            {quickGroups.length === 0 ? (
              <Pressable
                accessibilityLabel="新建分组"
                accessibilityRole="button"
                disabled={isMutating}
                onPress={() => {
                  if (current?.ipId != null || ipId != null) {
                    setIsCreateGroupVisible(true);
                  } else {
                    setIsGroupDrawerOpen(true);
                  }
                }}
                style={({ pressed }) => [styles.quickGroupCreatePill, pressed && styles.pressed]}
              >
                <Ionicons color="rgba(240, 237, 232, 0.78)" name="add" size={14} />
                <Text style={styles.quickGroupCreateText}>新建分组</Text>
              </Pressable>
            ) : (
              <>
                {quickGroups.map((group) => {
                  const alreadyIn = currentGroupIds.includes(group.id);
                  return (
                    <Pressable
                      disabled={isMutating}
                      key={group.id}
                      onPress={() => handleAssignGroup(group, true)}
                      style={({ pressed }) => [
                        styles.quickGroupChip,
                        alreadyIn && styles.quickGroupChipSelected,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.quickGroupText,
                          alreadyIn && styles.quickGroupTextSelected,
                        ]}
                      >
                        {group.name}
                      </Text>
                    </Pressable>
                  );
                })}
                <Pressable
                  accessibilityLabel="更多分组或新建分组"
                  accessibilityRole="button"
                  disabled={isMutating}
                  onPress={() => setIsGroupDrawerOpen(true)}
                  style={({ pressed }) => [styles.quickGroupAddChip, pressed && styles.pressed]}
                >
                  <Ionicons color={colors.gallery.darkroomInk} name="add" size={15} />
                </Pressable>
              </>
            )}
          </View>

          {/* Explicit safe monochrome darkroom bottom action bar */}
          <View style={styles.bottomActionBar}>
            <Pressable
              accessibilityLabel="撤销上一步"
              disabled={undoStack.length === 0 || isMutating}
              onPress={() => void handleUndoStep()}
              style={({ pressed }) => [
                styles.actionBtn,
                (undoStack.length === 0 || isMutating) && styles.disabledBtn,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons color={colors.gallery.darkroomInk} name="arrow-undo-outline" size={18} />
              <Text style={styles.actionBtnLabel}>撤销</Text>
            </Pressable>

            <Pressable
              accessibilityLabel="跳过当前素材"
              disabled={isMutating}
              onPress={handleSkipAdvance}
              style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}
            >
              <Ionicons color="rgba(240, 237, 232, 0.72)" name="arrow-forward-outline" size={18} />
              <Text style={styles.actionBtnLabel}>跳过</Text>
            </Pressable>

            <Pressable
              accessibilityLabel="标记收藏并下一张"
              disabled={isMutating}
              onPress={() => void handleFavoriteAdvance()}
              style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}
            >
              <Ionicons
                color={current.isFavorite ? colors.semantic.favorite : colors.gallery.darkroomInk}
                name={current.isFavorite ? 'star' : 'star-outline'}
                size={18}
              />
              <Text style={styles.actionBtnLabel}>收藏</Text>
            </Pressable>

            <Pressable
              accessibilityLabel="添加或编辑标签"
              disabled={isMutating}
              onPress={() => setIsTagDrawerOpen(true)}
              style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}
            >
              <Ionicons color={colors.gallery.darkroomInk} name="pricetag-outline" size={17} />
              <Text style={styles.actionBtnLabel}>标签</Text>
            </Pressable>

            <Pressable
              accessibilityLabel="移入回收站"
              disabled={isMutating}
              onPress={() => setDeleteTarget(current)}
              style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}
            >
              <Ionicons color="#E06C62" name="trash-outline" size={18} />
              <Text style={[styles.actionBtnLabel, styles.dangerLabel]}>回收站</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {/* Quick Group Picker Sheet (Darkroom Surface) */}
      <InWindowModal
        animationType="fade"
        onRequestClose={() => setIsGroupDrawerOpen(false)}
        overlayOrder={44}
        statusBarTranslucent
        transparent
        visible={isGroupDrawerOpen}
      >
        <View style={styles.sheetRoot}>
          <Pressable onPress={() => setIsGroupDrawerOpen(false)} style={styles.sheetBackdrop} />
          <View style={[styles.sheetCard, { paddingBottom: Math.max(insets.bottom + 12, 20) }]}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>选择分组归档</Text>
              <Pressable onPress={() => setIsCreateGroupVisible(true)} style={styles.sheetHeaderBtn}>
                <Text style={styles.sheetHeaderBtnText}>+ 新建</Text>
              </Pressable>
            </View>
            <ScrollView style={styles.sheetScroll}>
              {currentGroups.length === 0 ? (
                <Text style={styles.sheetEmpty}>当前 IP 暂无分组，点右上角新建。</Text>
              ) : (
                currentGroups.map((group) => (
                  <Pressable
                    key={group.id}
                    onPress={() => handleAssignGroup(group, false)}
                    style={({ pressed }) => [styles.sheetRow, pressed && styles.pressed]}
                  >
                    <Text numberOfLines={1} style={styles.sheetRowTitle}>{group.name}</Text>
                    <Text style={styles.sheetRowMeta}>{getGroupTypeLabel(group.type)}</Text>
                  </Pressable>
                ))
              )}
            </ScrollView>
          </View>
        </View>
      </InWindowModal>

      {/* Quick Tag Sheet */}
      <InWindowModal
        animationType="fade"
        onRequestClose={() => setIsTagDrawerOpen(false)}
        overlayOrder={44}
        statusBarTranslucent
        transparent
        visible={isTagDrawerOpen}
      >
        <View style={styles.sheetRoot}>
          <Pressable onPress={() => setIsTagDrawerOpen(false)} style={styles.sheetBackdrop} />
          <View style={[styles.sheetCard, { paddingBottom: Math.max(insets.bottom + 12, 20) }]}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>设置标签</Text>
              <Pressable onPress={() => void handleSaveTags()} style={styles.sheetPrimaryPill}>
                <Text style={styles.sheetPrimaryPillText}>保存</Text>
              </Pressable>
            </View>
            <View style={styles.tagPickerWrap}>
              <UnifiedTagPicker
                editable={!isMutating}
                inputValue={tagInput}
                ipId={current?.ipId}
                onInputChange={setTagInput}
                onSelectedTagNamesChange={setDraftTagNames}
                selectedTagNames={draftTagNames}
                space={space}
              />
            </View>
          </View>
        </View>
      </InWindowModal>

      {/* Seamless 1-tap switch to WP1 35mm Optical Contact Sheet (initialPickMode=true) */}
      <ContactSheetLoupeModal
        enableBatchManagement
        images={images}
        initialPickMode
        ipId={ipId}
        onChanged={handleContactSheetMutated}
        onClose={() => setIsContactSheetOpen(false)}
        onSelectImage={(imageId) => {
          const hit = images.find((it) => it.id === imageId);
          if (hit) onOpenImage(hit.id, getViewerContext(hit));
        }}
        onToast={showToast}
        space={space}
        title="待整理队列 · 35MM 接触表"
        visible={isContactSheetOpen}
      />

      <AppDialog
        danger
        message="这条素材会进入回收站，原文件和缩略图仍保留在本地。"
        onClose={() => setDeleteTarget(null)}
        onPrimary={() => void confirmDelete()}
        primaryLabel="移入回收站"
        space={space}
        title="移入回收站"
        visible={Boolean(deleteTarget)}
      />

      <QuickCreateGroupDialog
        ipId={current?.ipId ?? ipId ?? null}
        onClose={() => setIsCreateGroupVisible(false)}
        onCreated={(created) => {
          setData((prev) => (prev ? { ...prev, groups: [created, ...prev.groups] } : prev));
          handleAssignGroup(created, false);
        }}
        space={space}
        visible={isCreateGroupVisible}
      />

      <PersonalStealthCurtain space={space} />
    </View>
  );
}

const styles = StyleSheet.create({
  darkroomRoot: {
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
  topBackBtn: {
    alignItems: 'center',
    height: metrics.minTouchSize,
    justifyContent: 'center',
    width: metrics.minTouchSize,
  },
  topTitleGroup: {
    alignItems: 'baseline',
    flex: 1,
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: spacing[1],
  },
  topTitle: {
    ...typography.createControlLabelStyle(15),
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.sansMedium,
    letterSpacing: 0.3,
  },
  topCounterMono: {
    color: colors.gallery.darkroomMuted,
    fontFamily: typography.family.mono,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  topRightSpacer: {
    width: 68,
  },
  contactSheetBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 4,
    height: 30,
    paddingHorizontal: 10,
  },
  contactSheetBtnText: {
    ...typography.createControlLabelStyle(11.5),
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.sansMedium,
  },
  modeSwitchRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: spacing[4],
    paddingTop: spacing[3],
  },
  modeChip: {
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  modeChipActive: {
    backgroundColor: 'rgba(242, 240, 236, 0.94)',
    borderColor: 'rgba(242, 240, 236, 0.94)',
  },
  modeChipText: {
    ...typography.createControlLabelStyle(11.5),
    color: 'rgba(240, 237, 232, 0.64)',
  },
  modeChipTextActive: {
    color: '#121316',
    fontFamily: typography.family.sansMedium,
  },
  stateCenter: {
    alignItems: 'center',
    flex: 1,
    gap: 10,
    justifyContent: 'center',
    paddingHorizontal: spacing[6],
  },
  stateTitle: {
    ...typography.createControlLabelStyle(16),
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.sansMedium,
    letterSpacing: 0.4,
    marginTop: 4,
  },
  stateSub: {
    ...typography.createControlLabelStyle(12.5),
    color: colors.gallery.darkroomMuted,
    lineHeight: 19,
    textAlign: 'center',
  },
  emptyActionsRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    justifyContent: 'center',
    marginTop: spacing[2],
  },
  emptyGhostBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderColor: 'rgba(255, 255, 255, 0.18)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 5,
    height: 36,
    paddingHorizontal: 14,
  },
  emptyGhostBtnText: {
    ...typography.createControlLabelStyle(12.5),
    color: colors.gallery.darkroomInk,
  },
  emptyPrimaryBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(242, 240, 236, 0.94)',
    borderRadius: radius.pill,
    height: 36,
    justifyContent: 'center',
    paddingHorizontal: 18,
  },
  emptyPrimaryBtnText: {
    ...typography.createControlLabelStyle(12.5),
    color: '#121316',
    fontFamily: typography.family.sansMedium,
  },
  triageBody: {
    flex: 1,
    gap: spacing[3],
    paddingHorizontal: spacing[4],
    paddingTop: spacing[2],
  },
  upwardPreviewPill: {
    alignSelf: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  upwardPreviewText: {
    ...typography.createControlLabelStyle(11.5),
    color: 'rgba(240, 237, 232, 0.84)',
    fontFamily: typography.family.mono,
  },
  deckStage: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    minHeight: 200,
    position: 'relative',
  },
  cardShell: {
    // 100% opaque darkroom matte backing prevents rear card bleed-through on 1:3 / 21:9 contain letterbox gaps
    backgroundColor: '#121316',
    borderColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: radius.xl,
    borderWidth: 1,
    bottom: 0,
    left: 0,
    overflow: 'hidden',
    position: 'absolute',
    right: 0,
    top: 0,
  },
  rearCard: {
    zIndex: 0,
  },
  cardImage: {
    height: '100%',
    width: '100%',
  },
  stampBadge: {
    borderRadius: 6,
    borderWidth: 1.5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    position: 'absolute',
    top: 18,
  },
  stampPick: {
    backgroundColor: 'rgba(20, 18, 14, 0.78)',
    borderColor: '#E5B567',
    left: 16,
  },
  stampPickText: {
    color: '#F5D59B',
    fontFamily: typography.family.mono,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 1,
  },
  stampSkip: {
    backgroundColor: 'rgba(18, 20, 24, 0.78)',
    borderColor: 'rgba(240, 237, 232, 0.56)',
    right: 16,
  },
  stampSkipText: {
    color: 'rgba(240, 237, 232, 0.85)',
    fontFamily: typography.family.mono,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 1,
  },
  cardMetaBar: {
    alignItems: 'center',
    backgroundColor: 'rgba(11, 11, 13, 0.78)',
    bottom: 0,
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'space-between',
    left: 0,
    paddingHorizontal: 12,
    paddingVertical: 8,
    position: 'absolute',
    right: 0,
  },
  cardMetaText: {
    color: 'rgba(242, 240, 236, 0.86)',
    flex: 1,
    fontFamily: typography.family.mono,
    fontSize: 10.5,
  },
  cardMetaMono: {
    color: 'rgba(242, 240, 236, 0.70)',
    fontFamily: typography.family.mono,
    fontSize: 10,
    fontVariant: ['tabular-nums'],
  },
  quickGroupRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
    justifyContent: 'center',
  },
  quickGroupChip: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    height: 34,
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  quickGroupChipSelected: {
    backgroundColor: 'rgba(242, 240, 236, 0.94)',
    borderColor: 'rgba(242, 240, 236, 0.94)',
  },
  quickGroupText: {
    ...typography.createControlLabelStyle(12),
    color: 'rgba(240, 237, 232, 0.86)',
  },
  quickGroupTextSelected: {
    color: '#121316',
    fontFamily: typography.family.sansMedium,
  },
  quickGroupAddChip: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: 17,
    borderWidth: StyleSheet.hairlineWidth,
    height: 34,
    justifyContent: 'center',
    width: 34,
  },
  quickGroupCreatePill: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 5,
    height: 34,
    paddingHorizontal: 14,
  },
  quickGroupCreateText: {
    ...typography.createControlLabelStyle(12),
    color: 'rgba(240, 237, 232, 0.80)',
  },
  bottomActionBar: {
    backgroundColor: '#111215',
    borderColor: 'rgba(255, 255, 255, 0.09)',
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    paddingVertical: 5,
  },
  actionBtn: {
    alignItems: 'center',
    flex: 1,
    gap: 3,
    minHeight: 44,
    justifyContent: 'center',
  },
  actionBtnLabel: {
    ...typography.createControlLabelStyle(10.5),
    color: 'rgba(240, 237, 232, 0.76)',
  },
  dangerLabel: {
    color: '#E06C62',
  },
  disabledBtn: {
    opacity: 0.34,
  },
  sheetRoot: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheetBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(6, 7, 10, 0.62)',
  },
  sheetCard: {
    backgroundColor: '#141518',
    borderColor: 'rgba(255, 255, 255, 0.10)',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
    maxHeight: '68%',
    paddingHorizontal: spacing[4],
    paddingTop: spacing[4],
  },
  sheetHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: spacing[3],
  },
  sheetTitle: {
    ...typography.createControlLabelStyle(14.5),
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.sansMedium,
  },
  sheetHeaderBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  sheetHeaderBtnText: {
    ...typography.createControlLabelStyle(12.5),
    color: 'rgba(242, 240, 236, 0.86)',
    fontFamily: typography.family.sansMedium,
  },
  sheetPrimaryPill: {
    backgroundColor: 'rgba(242, 240, 236, 0.94)',
    borderRadius: radius.pill,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  sheetPrimaryPillText: {
    ...typography.createControlLabelStyle(12),
    color: '#121316',
    fontFamily: typography.family.sansMedium,
  },
  sheetScroll: {
    maxHeight: 280,
  },
  sheetRow: {
    alignItems: 'center',
    borderBottomColor: 'rgba(255, 255, 255, 0.07)',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 46,
  },
  sheetRowTitle: {
    ...typography.createControlLabelStyle(13.5),
    color: colors.gallery.darkroomInk,
    flex: 1,
  },
  sheetRowMeta: {
    ...typography.createControlLabelStyle(11.5),
    color: colors.gallery.darkroomMuted,
  },
  sheetEmpty: {
    ...typography.createControlLabelStyle(12.5),
    color: colors.gallery.darkroomMuted,
    paddingVertical: spacing[5],
    textAlign: 'center',
  },
  tagPickerWrap: {
    backgroundColor: '#F6F6F4',
    borderRadius: radius.lg,
    maxHeight: 260,
    padding: spacing[3],
  },
  pressed: {
    opacity: 0.68,
  },
});
