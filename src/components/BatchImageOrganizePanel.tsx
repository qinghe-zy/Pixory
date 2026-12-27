import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Pressable, ScrollView, StyleSheet, Text, View, Platform, useWindowDimensions } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import Animated, { FadeInDown, useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path as SvgPath } from 'react-native-svg';

import { getGroupTypeLabel } from '../constants/groups';
import { assetStackRepository, groupRepository, imageRepository, ipRepository, runWithDatabaseSpace, tagRepository, type AssetStackMergeRollbackSnapshot, type GroupRecord, type ImageListItem, type ImportTemplateRecord, type IpRecord, type PixorySpace, type TagUsageItem } from '../database';
import { colors, radius, spacing, typography } from '../design/tokens';
import { useStableBottomInset } from '../hooks/useStableTopInset';
import { emitAssetDeleted, emitAssetPatched } from '../services/assetMutationEvents';
import { captureBatchUndoSnapshot, restoreBatchUndoSnapshot } from '../services/batchUndoService';
import { moveAssetsToIp } from '../services/videoMoveService';
import { emitTaxonomyChanged, removeTagsFromImagesAndNotify } from '../taxonomy';
import { mergeDelimitedDraftTagNames } from '../utils/tagDrafts';
import { AppDialog } from './AppDialog';
import { AlbumSaveDialog } from './AlbumSaveDialog';
import { LightboxCompareModal } from './viewer/LightboxCompareModal';
import { LightFormSection } from './LightFormSection';
import { OptionSelectRow } from './OptionSelectRow';
import { PrimaryButton } from './PrimaryButton';
import { QuickCreateGroupDialog, UnifiedTagPicker } from './taxonomy';
import { useToast } from './AppToast';

type OrganizeMode = 'idle' | 'replace-group' | 'add-group' | 'remove-group' | 'add-tags' | 'remove-tags' | 'move-asset-ip' | 'apply-template';

interface BatchImageOrganizePanelProps {
  selectedImages: ImageListItem[];
  space?: PixorySpace;
  totalCount: number;
  totalAvailableCount?: number;
  currentGroupId?: number | null;
  onClearSelection: () => void;
  onChanged: () => void;
  onDeleted: () => void;
  onFindSimilarVisual?: (image: ImageListItem) => void;
  onSendToAi?: (images: ImageListItem[]) => void;
  allowEmptyDock?: boolean;
  enableUndoSnackbar?: boolean;
  hideExpandedCloseButton?: boolean;
  hideMoveIpAction?: boolean;
  dockTemplateShortcut?: boolean;
  showSplitFavoriteActions?: boolean;
  importTemplates?: ImportTemplateRecord[];
  initialMode?: OrganizeMode;
  onApplyTemplate?: (template: ImportTemplateRecord) => Promise<void> | void;
  onRequestSaveToAlbum?: () => void;
  onRequestDeleteSelected?: () => void;
}

export function BatchImageOrganizePanel({
  selectedImages,
  space = 'normal',
  totalCount,
  totalAvailableCount,
  currentGroupId = null,
  onClearSelection,
  onChanged,
  onDeleted,
  onFindSimilarVisual,
  onSendToAi,
  allowEmptyDock = false,
  enableUndoSnackbar = false,
  hideExpandedCloseButton = false,
  hideMoveIpAction = false,
  dockTemplateShortcut = false,
  showSplitFavoriteActions = false,
  importTemplates = [],
  initialMode = 'idle',
  onApplyTemplate,
  onRequestSaveToAlbum,
  onRequestDeleteSelected,
}: BatchImageOrganizePanelProps) {
  const { showToast, showUndoSnackbar } = useToast();
  const insets = useSafeAreaInsets();
  const stableBottomInset = useStableBottomInset();
  const { height: windowHeight } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const resolvedTotalCount =
    totalAvailableCount != null && totalAvailableCount > totalCount
      ? totalAvailableCount
      : totalCount;
  const displayTotalCount = String(resolvedTotalCount);
  const [groups, setGroups] = useState<GroupRecord[]>([]);
  const [ips, setIps] = useState<IpRecord[]>([]);
  const [selectedImagesTags, setSelectedImagesTags] = useState<TagUsageItem[]>([]);
  const [isLoadingSelectedTags, setIsLoadingSelectedTags] = useState(false);
  const [selectedTagsError, setSelectedTagsError] = useState<string | null>(null);
  const [selectedTagsNonce, setSelectedTagsNonce] = useState(0);
  const [mode, setMode] = useState<OrganizeMode>(initialMode);
  const [isExpanded, setIsExpanded] = useState(initialMode !== 'idle');
  const [selectedGroupId, setSelectedGroupId] = useState<number | null>(currentGroupId);
  const [tagInput, setTagInput] = useState('');
  const [draftTags, setDraftTags] = useState<string[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDeleteDialogVisible, setIsDeleteDialogVisible] = useState(false);
  const [isCreateGroupDialogVisible, setIsCreateGroupDialogVisible] = useState(false);
  const [isAlbumDialogVisible, setIsAlbumDialogVisible] = useState(false);
  const [compareSession, setCompareSession] = useState<{
    a: ImageListItem;
    b: ImageListItem;
    candidates: ImageListItem[];
  } | null>(null);
  const [isSavingToAlbum, setIsSavingToAlbum] = useState(false);
  const [targetIpId, setTargetIpId] = useState<number | null>(null);
  const [expandedStackMembers, setExpandedStackMembers] = useState<ImageListItem[]>([]);
  const [isExpandingStacks, setIsExpandingStacks] = useState(false);
  const stackUndoSnapshotRef = useRef<AssetStackMergeRollbackSnapshot | null>(null);
  const stackUndoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      stackUndoSnapshotRef.current = null;
      if (stackUndoTimerRef.current) {
        clearTimeout(stackUndoTimerRef.current);
        stackUndoTimerRef.current = null;
      }
    };
  }, [space]);

  const selectedStackIds = useMemo(
    () => [
      ...new Set(
        selectedImages
          .filter((img) => img.stackId != null && (img.stackCount ?? 0) >= 2)
          .map((img) => img.stackId!),
      ),
    ],
    [selectedImages],
  );
  const selectedStackIdsKey = selectedStackIds.join(',');

  useEffect(() => {
    if (selectedStackIds.length === 0) {
      setExpandedStackMembers([]);
      setIsExpandingStacks(false);
      return undefined;
    }
    let isMounted = true;
    setIsExpandingStacks(true);
    void runWithDatabaseSpace(space, (db) =>
      assetStackRepository.findLiveMembersByStackIds(db, selectedStackIds),
    )
      .then((members) => {
        if (isMounted) {
          setExpandedStackMembers(members);
        }
      })
      .catch(() => {
        if (isMounted) {
          setExpandedStackMembers([]);
        }
      })
      .finally(() => {
        if (isMounted) {
          setIsExpandingStacks(false);
        }
      });
    return () => {
      isMounted = false;
    };
  }, [selectedStackIdsKey, space]);

  // Whole-stack multi-select semantics: selecting a stacked card acts on ALL live members of that stack.
  const effectiveImages = useMemo(() => {
    if (expandedStackMembers.length === 0) {
      return selectedImages;
    }
    const byId = new Map<number, ImageListItem>();
    for (const img of selectedImages) {
      byId.set(img.id, img);
    }
    for (const member of expandedStackMembers) {
      if (!byId.has(member.id)) {
        byId.set(member.id, member);
      }
    }
    return [...byId.values()];
  }, [expandedStackMembers, selectedImages]);

  const selectedImageIds = useMemo(() => effectiveImages.map((image) => image.id), [effectiveImages]);
  const selectedCardCount = selectedImages.length;
  const selectedCount = effectiveImages.length;
  const selectedStackCount = selectedStackIds.length;
  const comparablePhotos = useMemo(
    () => effectiveImages.filter((image) => image.mediaType !== 'video'),
    [effectiveImages],
  );
  const canCompareSelectedPair = comparablePhotos.length >= 2;
  const selectedIpIds = useMemo(() => [...new Set(effectiveImages.map((image) => image.ipId))], [effectiveImages]);
  const singleIpId = selectedIpIds.length === 1 ? selectedIpIds[0] : null;
  const canCreateStack = singleIpId != null && selectedCardCount >= 2;
  const canDissolveStack = selectedStackCount > 0;
  const canUseGroupActions = singleIpId != null;
  const allFavorite = selectedCount > 0 && effectiveImages.every((image) => image.isFavorite);
  const moveTargetIps = useMemo(() => ips.filter((ip) => !selectedIpIds.includes(ip.id)), [ips, selectedIpIds]);

  useEffect(() => {
    setSelectedGroupId(currentGroupId);
  }, [currentGroupId, singleIpId]);

  useEffect(() => {
    let isMounted = true;

    async function loadGroups() {
      if (singleIpId == null) {
        setGroups([]);
        return;
      }

      try {
        const nextGroups = await runWithDatabaseSpace(space, (db) =>
          groupRepository.findByIpId(db, singleIpId)
        );
        if (isMounted) {
          setGroups(nextGroups);
        }
      } catch (error) {
        if (isMounted) {
          setErrorMessage(error instanceof Error ? error.message : '读取分组失败');
        }
      }
    }

    loadGroups();
    return () => {
      isMounted = false;
    };
  }, [singleIpId, space]);

  useEffect(() => {
    if (mode !== 'remove-tags' || selectedImageIds.length === 0) {
      setSelectedImagesTags([]);
      setIsLoadingSelectedTags(false);
      setSelectedTagsError(null);
      return undefined;
    }
    let isMounted = true;
    setIsLoadingSelectedTags(true);
    setSelectedTagsError(null);
    void runWithDatabaseSpace(space, (db) => tagRepository.findByImageIds(db, selectedImageIds))
      .then((nextTags) => {
        if (isMounted) {
          setSelectedImagesTags(nextTags);
        }
      })
      .catch((error) => {
        if (isMounted) {
          setSelectedImagesTags([]);
          setSelectedTagsError(error instanceof Error ? error.message : '读取已选素材标签失败');
        }
      })
      .finally(() => {
        if (isMounted) {
          setIsLoadingSelectedTags(false);
        }
      });
    return () => {
      isMounted = false;
    };
  }, [mode, selectedImageIds, selectedTagsNonce, space]);

  useEffect(() => {
    let isMounted = true;
    if (selectedCount === 0 || hideMoveIpAction) {
      setIps([]);
      return () => {
        isMounted = false;
      };
    }

    void runWithDatabaseSpace(space, (db) => ipRepository.findAll(db))
      .then((nextIps) => {
        if (isMounted) {
          setIps(nextIps);
        }
      })
      .catch((error) => {
        if (isMounted) {
          setErrorMessage(error instanceof Error ? error.message : '读取 IP 失败');
        }
      });

    return () => {
      isMounted = false;
    };
  }, [selectedCount, space, hideMoveIpAction]);

  useEffect(() => {
    if (selectedCount === 0 && !allowEmptyDock) {
      resetMode('idle');
      setIsExpanded(false);
    }
  }, [allowEmptyDock, selectedCount]);

  useEffect(() => {
    if (Platform.OS !== 'android' || (selectedCount === 0 && !allowEmptyDock) || (!isExpanded && mode === 'idle')) {
      return undefined;
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (mode !== 'idle') {
        resetMode('idle');
        return true;
      }
      if (isExpanded) {
        setIsExpanded(false);
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [allowEmptyDock, isExpanded, mode, selectedCount]);

  function resetMode(nextMode: OrganizeMode = 'idle') {
    setMode(nextMode);
    setErrorMessage(null);
    if (nextMode !== 'add-tags' && nextMode !== 'remove-tags') {
      setTagInput('');
      setDraftTags([]);
    } else if (nextMode !== mode) {
      setTagInput('');
      setDraftTags([]);
    }
    if (!isGroupMode(nextMode)) {
      setSelectedGroupId(currentGroupId);
    }
    if (nextMode !== 'move-asset-ip') {
      setTargetIpId(null);
    }
    if (nextMode === 'idle') {
      // Intentionally kept unchanged so it doesn't auto-collapse unless unmounted
    } else {
      setIsExpanded(true); // Open sheet to show form when interacting
    }
  }

  function handleSaveToAlbum() {
    if (selectedCount === 0) {
      showToast('请先选择至少一个素材');
      return;
    }
    if (onRequestSaveToAlbum) {
      onRequestSaveToAlbum();
      return;
    }
    setIsAlbumDialogVisible(true);
  }

  async function runAction(action: () => Promise<string>, after?: () => void) {
    if (isSubmitting) {
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const message = await action();
      resetMode();
      after?.();
      onChanged();
      if (message) {
        showToast(message);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : '操作失败';
      setErrorMessage(msg);
      if (mode === 'idle') {
        showToast(msg);
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  async function withOptionalUndo(fn: () => Promise<string>): Promise<string> {
    const snapshot = enableUndoSnackbar
      ? await runWithDatabaseSpace(space, (db) => captureBatchUndoSnapshot(db, selectedImageIds))
      : null;
    const message = await fn();
    if (snapshot && message) {
      showUndoSnackbar({
        message,
        onUndo: () => {
          void (async () => {
            try {
              const restoredCount = await runWithDatabaseSpace(space, (db) => restoreBatchUndoSnapshot(db, snapshot));
              if (restoredCount > 0) {
                emitTaxonomyChanged(space, 'all');
                onChanged();
                showToast(`已撤销 ${restoredCount} 项`);
              }
            } catch (error) {
              showToast(error instanceof Error ? `撤销失败：${error.message}` : '撤销失败');
            }
          })();
        },
      });
      return '';
    }
    return message;
  }

  function handleGroupUpdate() {
    void runAction(() => withOptionalUndo(async () => {
      if (selectedCount === 0) {
        throw new Error('请先选择至少一个素材。');
      }

      if (!canUseGroupActions) {
        throw new Error('跨 IP 选择时不能调整分组。');
      }

      const changedCount = await runWithDatabaseSpace(space, async (db) => {
        if (mode === 'replace-group') {
          return imageRepository.updateManyGroup(db, selectedImageIds, selectedGroupId);
        }
        if (selectedGroupId != null && mode === 'add-group') {
          return imageRepository.addManyToGroup(db, selectedImageIds, selectedGroupId);
        }
        if (currentGroupId != null && mode === 'remove-group') {
          return imageRepository.removeManyFromGroup(db, selectedImageIds, currentGroupId);
        }
        if (selectedGroupId != null && mode === 'remove-group') {
          return imageRepository.removeManyFromGroup(db, selectedImageIds, selectedGroupId);
        }
        return 0;
      });

      if (changedCount === 0) {
        throw new Error('没有需要更新的素材。');
      }
      emitTaxonomyChanged(space, 'groups');

      if (mode === 'add-group') {
        return '已加入分组';
      }
      if (mode === 'remove-group') {
        return '已移出分组';
      }
      return '已替换分组';
    }));
  }

  function handleAddTags() {
    void runAction(() => withOptionalUndo(async () => {
      const preparedTags = mergeDelimitedDraftTagNames(draftTags, tagInput);
      if (selectedCount === 0) {
        throw new Error('请先选择至少一个素材。');
      }
      if (preparedTags.length === 0) {
        throw new Error('请至少输入一个标签。');
      }

      const addedTags = await runWithDatabaseSpace(space, (db) => tagRepository.addTagsToImages(db, selectedImageIds, preparedTags));
      if (addedTags.length === 0) {
        throw new Error('没有可添加的标签。');
      }
      emitTaxonomyChanged(space, 'tags');

      return '已添加标签';
    }));
  }

  function handleRemoveTags() {
    void runAction(() => withOptionalUndo(async () => {
      if (selectedCount === 0) {
        throw new Error('请先选择至少一个素材。');
      }
      const selectedKeys = new Set(draftTags.map((name) => name.trim().toLowerCase()));
      const targetTagIds = selectedImagesTags
        .filter((tag) => selectedKeys.has(tag.name.toLowerCase()))
        .map((tag) => tag.id);

      if (targetTagIds.length === 0) {
        throw new Error('请先选择要移出的标签。');
      }

      const removedCount = await removeTagsFromImagesAndNotify(space, selectedImageIds, targetTagIds);
      if (removedCount === 0) {
        throw new Error('所选素材上没有对应的标签关联。');
      }

      return `已移出 ${targetTagIds.length} 个标签`;
    }));
  }

  function handleFavoriteUpdate(isFavorite: boolean) {
    void runAction(() => withOptionalUndo(async () => {
      if (selectedCount === 0) {
        throw new Error('请先选择至少一个素材。');
      }

      const changedCount = await runWithDatabaseSpace(space, (db) => imageRepository.updateManyFavorite(db, selectedImageIds, isFavorite));
      if (changedCount === 0) {
        throw new Error('没有可更新的素材。');
      }
      for (const id of selectedImageIds) {
        emitAssetPatched(space, id, { isFavorite });
      }

      return isFavorite ? '已收藏' : '已取消收藏';
    }));
  }

  function handleApplyTemplateSelect(template: ImportTemplateRecord) {
    if (!onApplyTemplate) {
      return;
    }
    void runAction(async () => {
      if (selectedCount === 0) {
        throw new Error('请先选择至少一个素材。');
      }
      await onApplyTemplate(template);
      return '';
    });
  }

  function handleDeleteTrigger() {
    if (selectedCount === 0 || isSubmitting || isExpandingStacks) {
      return;
    }
    if (onRequestDeleteSelected) {
      onRequestDeleteSelected();
      return;
    }
    setIsDeleteDialogVisible(true);
  }

  function handleMoveAssetsToIp() {
    void runAction(
      async () => {
        if (targetIpId == null) {
          throw new Error('请选择目标 IP。');
        }
        const result = await moveAssetsToIp({ space, assetIds: selectedImageIds, targetIpId });
        if (result.movedCount === 0) {
          throw new Error('没有可移动的素材。');
        }
        emitTaxonomyChanged(space, 'all');
        return '已移动到目标 IP';
      },
      () => {
        onClearSelection();
      }
    );
  }

  function handleCreateStack() {
    let createdCount = 0;
    let rollbackSnapshot: AssetStackMergeRollbackSnapshot | null = null;
    void runAction(
      async () => {
        if (!canCreateStack) {
          throw new Error('请选择同 IP 下至少 2 项素材以创建版本叠栈。');
        }
        const created = await runWithDatabaseSpace(space, (db) =>
          assetStackRepository.createOrMergeStack(db, selectedImageIds),
        );
        createdCount = created.members.length;
        rollbackSnapshot = created.rollbackSnapshot;
        return '';
      },
      () => {
        onClearSelection();
        if (!rollbackSnapshot) return;
        stackUndoSnapshotRef.current = rollbackSnapshot;
        if (stackUndoTimerRef.current) {
          clearTimeout(stackUndoTimerRef.current);
        }
        stackUndoTimerRef.current = setTimeout(() => {
          stackUndoSnapshotRef.current = null;
          stackUndoTimerRef.current = null;
        }, 5400);
        showUndoSnackbar({
          message: `已合为版本叠栈（共 ${createdCount} 版）`,
          undoLabel: '撤销',
          durationMs: 5200,
          onUndo: () => {
            const snapshot = stackUndoSnapshotRef.current;
            stackUndoSnapshotRef.current = null;
            if (stackUndoTimerRef.current) {
              clearTimeout(stackUndoTimerRef.current);
              stackUndoTimerRef.current = null;
            }
            if (!snapshot) return;
            void runWithDatabaseSpace(space, (db) =>
              assetStackRepository.restoreMergeRollbackSnapshot(db, snapshot),
            )
              .then(() => {
                onChanged();
                showToast('已还原叠栈合并');
              })
              .catch(() => {
                showToast('撤销叠栈失败');
              });
          },
        });
      },
    );
  }

  function handleDissolveStacks() {
    void runAction(
      async () => {
        if (!canDissolveStack) {
          throw new Error('当前未选中任何版本叠栈。');
        }
        const count = await runWithDatabaseSpace(space, (db) =>
          assetStackRepository.dissolveStacks(db, selectedStackIds),
        );
        if (count === 0) {
          throw new Error('没有可解散的叠栈。');
        }
        return '已解散版本叠栈，所有原图完整保留';
      },
      () => {
        onClearSelection();
      },
    );
  }

  function confirmSoftDelete() {
    const idsToDelete = [...selectedImageIds];
    setIsDeleteDialogVisible(false);

    void runAction(
      async () => {
        const deletedCount = await runWithDatabaseSpace(space, (db) => imageRepository.softDeleteMany(db, idsToDelete));
        if (deletedCount === 0) {
          throw new Error('没有可删除的素材。');
        }
        emitTaxonomyChanged(space, 'all');
        for (const id of idsToDelete) {
          emitAssetDeleted(space, id);
        }
        return '';
      },
      () => {
        onClearSelection();
        onDeleted();
        showToast({
          message: '已移入回收站',
          actionLabel: '撤销',
          durationMs: 5200,
          onAction: () => {
            void (async () => {
              try {
                const restoredCount = await runWithDatabaseSpace(space, (db) => imageRepository.restoreMany(db, idsToDelete));
                if (restoredCount > 0) {
                  emitTaxonomyChanged(space, 'all');
                  onChanged();
                  showToast('已恢复');
                }
              } catch (error) {
                showToast(error instanceof Error ? `恢复失败：${error.message}` : '恢复失败');
              }
            })();
          },
        });
      }
    );
  }

  if (selectedCount === 0 && !allowEmptyDock) {
    return null;
  }

  const dockDisabled = selectedCount === 0 || isSubmitting || isExpandingStacks;

  const renderDock = () => (
    <View style={styles.dockContainer}>
      {/* Selection counter badge - left side */}
      <View style={styles.dockBadge}>
        <Text style={styles.dockBadgeText} numberOfLines={1}>
          {selectedStackCount > 0 ? (
            <>
              <Text style={styles.dockBadgeTextBold}>{selectedStackCount}栈</Text>·共{selectedCount}张
            </>
          ) : (
            <>
              <Text style={styles.dockBadgeTextBold}>{selectedCardCount}</Text>/{displayTotalCount}
            </>
          )}
        </Text>
      </View>

      {/* Quick action buttons scrollable on narrow screens + pinned more button */}
      <View style={styles.dockScrollWrap}>
        <ScrollView
          contentContainerStyle={styles.dockActions}
          horizontal
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          showsHorizontalScrollIndicator={false}
          style={styles.dockScrollArea}
        >
        {/* 加入分组 - folder icon from stitch design */}
        <Pressable
          accessibilityLabel="加入分组"
          accessibilityRole="button"
          accessibilityState={{ disabled: dockDisabled || !canUseGroupActions }}
          disabled={dockDisabled || !canUseGroupActions}
          onPress={() => resetMode('add-group')}
          style={({ pressed }) => [styles.dockButton, (dockDisabled || !canUseGroupActions) && styles.disabled, pressed && styles.pressed]}
        >
          <Svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="#374151" strokeWidth="1.6">
            <SvgPath strokeLinecap="round" strokeLinejoin="round" d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
          </Svg>
          <Text style={styles.dockButtonText} numberOfLines={1}>加入分组</Text>
        </Pressable>

        {/* 添加标签 - tag icon from stitch design */}
        {canCompareSelectedPair ? (
          <Pressable
            accessibilityLabel="双图灯箱对比"
            accessibilityRole="button"
            disabled={dockDisabled}
            onPress={() => {
              if (!canCompareSelectedPair) return;
              setCompareSession({
                a: comparablePhotos[0],
                b: comparablePhotos[1],
                candidates: [...comparablePhotos],
              });
            }}
            style={({ pressed }) => [styles.dockButton, dockDisabled && styles.disabled, pressed && styles.pressed]}
          >
            <Ionicons name="contrast-outline" size={14} color="#111111" />
            <Text style={styles.dockButtonText} numberOfLines={1}>灯箱对比</Text>
          </Pressable>
        ) : null}

        {canCreateStack ? (
          <Pressable
            accessibilityLabel="叠为版本栈"
            accessibilityRole="button"
            disabled={dockDisabled}
            onPress={handleCreateStack}
            style={({ pressed }) => [styles.dockButton, dockDisabled && styles.disabled, pressed && styles.pressed]}
          >
            <Ionicons name="layers-outline" size={14} color="#111111" />
            <Text style={styles.dockButtonText} numberOfLines={1}>叠为版本栈</Text>
          </Pressable>
        ) : null}

        {canDissolveStack ? (
          <Pressable
            accessibilityLabel="解散叠栈"
            accessibilityRole="button"
            disabled={dockDisabled}
            onPress={handleDissolveStacks}
            style={({ pressed }) => [styles.dockButton, dockDisabled && styles.disabled, pressed && styles.pressed]}
          >
            <Ionicons name="albums-outline" size={14} color="#111111" />
            <Text style={styles.dockButtonText} numberOfLines={1}>解散叠栈</Text>
          </Pressable>
        ) : null}

        <Pressable
          accessibilityLabel="添加标签"
          accessibilityRole="button"
          accessibilityState={{ disabled: dockDisabled }}
          disabled={dockDisabled}
          onPress={() => resetMode('add-tags')}
          style={({ pressed }) => [styles.dockButton, dockDisabled && styles.disabled, pressed && styles.pressed]}
        >
          <Svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="#374151" strokeWidth="1.6">
            <SvgPath strokeLinecap="round" strokeLinejoin="round" d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
          </Svg>
          <Text style={styles.dockButtonText} numberOfLines={1}>添加标签</Text>
        </Pressable>

        {dockTemplateShortcut && onApplyTemplate ? (
          <Pressable
            accessibilityLabel="套用模板"
            accessibilityRole="button"
            accessibilityState={{ disabled: dockDisabled }}
            disabled={dockDisabled}
            onPress={() => resetMode('apply-template')}
            style={({ pressed }) => [styles.dockButton, dockDisabled && styles.disabled, pressed && styles.pressed]}
          >
            <Ionicons name="color-wand-outline" size={14} color="#374151" />
            <Text style={styles.dockButtonText} numberOfLines={1}>套用模板</Text>
          </Pressable>
        ) : (
          <Pressable
            accessibilityLabel={allFavorite ? '取消收藏' : '收藏'}
            accessibilityRole="button"
            accessibilityState={{ disabled: dockDisabled }}
            disabled={dockDisabled}
            onPress={() => handleFavoriteUpdate(!allFavorite)}
            style={({ pressed }) => [styles.dockButton, dockDisabled && styles.disabled, pressed && styles.pressed]}
          >
            <Svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="#374151" strokeWidth="1.6">
              <SvgPath strokeLinecap="round" strokeLinejoin="round" d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z" />
            </Svg>
            <Text style={styles.dockButtonText} numberOfLines={1}>{allFavorite ? '取消收藏' : '收藏'}</Text>
          </Pressable>
        )}
      </ScrollView>
      <LinearGradient
        colors={['rgba(255,255,255,0)', 'rgba(255,255,255,0.97)']}
        end={{ x: 1, y: 0.5 }}
        pointerEvents="none"
        start={{ x: 0, y: 0.5 }}
        style={styles.dockScrollRightFade}
      />
      </View>

      {/* 更多 - black pill pinned right */}
      <Pressable
        accessibilityLabel="展开更多批量操作"
        accessibilityRole="button"
        accessibilityState={{ disabled: isSubmitting }}
        disabled={isSubmitting}
        hitSlop={6}
        onPress={() => setIsExpanded(true)}
        style={({ pressed }) => [styles.dockMoreButton, pressed && styles.pressed]}
      >
        <Text style={styles.dockMoreText}>更多</Text>
        <Svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" strokeWidth="2">
          <SvgPath strokeLinecap="round" strokeLinejoin="round" d="M5 15l7-7 7 7" />
        </Svg>
      </Pressable>
    </View>
  );


  const renderExpandedHeader = () => (
    <View style={styles.sheetHeader}>
      <View style={styles.sheetHeaderLeft}>
        <View style={styles.sheetHeaderDot} />
        <Text numberOfLines={1} style={styles.sheetHeaderTitle}>批量素材管理</Text>
        <View style={styles.sheetHeaderBadge}>
          <Text numberOfLines={1} style={styles.sheetHeaderBadgeText}>
            {selectedStackCount > 0
              ? `已选 ${selectedStackCount} 栈 · 共 ${selectedCount} 张`
              : `已选 ${selectedCardCount} / ${displayTotalCount} 项`}
          </Text>
        </View>
      </View>
      <View style={styles.sheetHeaderRight}>
        <Pressable
          accessibilityLabel="收起批量面板"
          onPress={() => setIsExpanded(false)}
          style={({ pressed }) => [styles.sheetIconBtn, pressed && styles.pressed]}
        >
          <Ionicons name="chevron-down" size={18} color="#6B7280" />
        </Pressable>
        {!hideExpandedCloseButton ? (
          <Pressable
            accessibilityLabel="退出选择模式"
            onPress={onClearSelection}
            style={({ pressed }) => [styles.sheetIconBtn, pressed && styles.pressed]}
          >
            <Ionicons name="close" size={18} color="#6B7280" />
          </Pressable>
        ) : null}
      </View>
    </View>
  );

  const renderExpandedContent = () => (
    <>
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>分类与整理 (ORGANIZE)</Text>
        <View style={styles.grid2}>
          <SheetActionItem icon="folder-open-outline" label="加入分组" onPress={() => resetMode('add-group')} disabled={dockDisabled || !canUseGroupActions} />
          <SheetActionItem icon="remove-circle-outline" label="移出分组" onPress={() => resetMode('remove-group')} disabled={dockDisabled || !canUseGroupActions} />
          <SheetActionItem icon="swap-horizontal-outline" label="替换分组" onPress={() => resetMode('replace-group')} disabled={dockDisabled || !canUseGroupActions} />
          <SheetActionItem icon="pricetags-outline" label="添加标签" onPress={() => resetMode('add-tags')} disabled={dockDisabled} />
          <SheetActionItem icon="pricetag-outline" label="移出标签" onPress={() => resetMode('remove-tags')} disabled={dockDisabled} />
          {canCreateStack ? (
            <SheetActionItem icon="layers-outline" label="叠为版本栈" onPress={handleCreateStack} disabled={dockDisabled} />
          ) : null}
          {canDissolveStack ? (
            <SheetActionItem icon="albums-outline" label="解散叠栈" onPress={handleDissolveStacks} disabled={dockDisabled} />
          ) : null}
          {onApplyTemplate ? (
            <SheetActionItem icon="color-wand-outline" label="套用模板" onPress={() => resetMode('apply-template')} disabled={dockDisabled} />
          ) : null}
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>存储与流转 (EXPORT & STORAGE)</Text>
        <View style={styles.grid3}>
          {showSplitFavoriteActions ? (
            <>
              <SheetVerticalItem icon="star-outline" iconColor="#111111" label="批量收藏" onPress={() => handleFavoriteUpdate(true)} disabled={dockDisabled} />
              <SheetVerticalItem icon="star-half-outline" iconColor="#111111" label="取消收藏" onPress={() => handleFavoriteUpdate(false)} disabled={dockDisabled} />
            </>
          ) : (
            <SheetVerticalItem icon={allFavorite ? 'star-half-outline' : 'star-outline'} iconColor="#111111" label={allFavorite ? '取消收藏' : '加入收藏'} onPress={() => handleFavoriteUpdate(!allFavorite)} disabled={dockDisabled} />
          )}
          <SheetVerticalItem icon="download-outline" iconColor="#111111" label={isSavingToAlbum ? '保存中' : '保存相册'} onPress={handleSaveToAlbum} disabled={dockDisabled || isSavingToAlbum} />
          {!hideMoveIpAction ? (
            <SheetVerticalItem icon="trail-sign-outline" iconColor="#111111" label="移动到 IP" onPress={() => resetMode('move-asset-ip')} disabled={dockDisabled || moveTargetIps.length === 0} />
          ) : null}
          {onSendToAi ? (
            <SheetVerticalItem
              icon="chatbubble-ellipses-outline"
              iconColor="#111111"
              label="发给 AI"
              disabled={dockDisabled || !effectiveImages.some((item) => item.mediaType === 'image')}
              onPress={() => {
                setIsExpanded(false);
                onSendToAi(effectiveImages);
              }}
            />
          ) : null}
          {onFindSimilarVisual && selectedImages.length === 1 && selectedImages[0]?.mediaType === 'image' ? (
            <SheetVerticalItem
              icon="aperture-outline"
              iconColor="#111111"
              label="找同频"
              onPress={() => {
                setIsExpanded(false);
                onFindSimilarVisual(selectedImages[0]);
              }}
            />
          ) : null}
        </View>
      </View>

      <View style={styles.dangerSection}>
        <Pressable
          accessibilityLabel="移动到回收站"
          accessibilityRole="button"
          disabled={dockDisabled}
          style={({ pressed }) => [styles.dangerBtn, dockDisabled && styles.disabled, pressed && !dockDisabled && styles.pressed]}
          onPress={handleDeleteTrigger}
        >
          <Ionicons name="trash-outline" size={16} color="#BE123C" />
          <Text style={styles.dangerBtnText}>移动到回收站</Text>
        </Pressable>
      </View>
    </>
  );

  return (
    <>
      {(!isExpanded && mode === 'idle') ? (
        <Animated.View
          entering={reducedMotion ? undefined : FadeInDown.springify().damping(18).stiffness(220)}
          style={{ paddingBottom: stableBottomInset > 0 ? stableBottomInset : 12 }}
        >
          {renderDock()}
        </Animated.View>
      ) : (
        <KeyboardAvoidingView behavior="padding">
          <View
            style={[
              styles.expandedSheet,
              {
                maxHeight: Math.round(windowHeight * 0.86),
                paddingBottom: Math.max(stableBottomInset, 20),
              },
            ]}
          >
          {/* Handle */}
          <View style={styles.sheetHandleWrap}>
            <View style={styles.sheetHandle} />
          </View>

          {mode === 'idle' ? (
            <>
              {renderExpandedHeader()}
              <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
                {renderExpandedContent()}
              </ScrollView>
            </>
          ) : (
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <View style={styles.subModeContainer}>
              <View style={styles.subModeHeader}>
                <Pressable accessibilityLabel="返回" accessibilityRole="button" hitSlop={8} onPress={() => resetMode('idle')} style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}>
                  <Ionicons name="chevron-back" size={20} color={colors.text.title} />
                </Pressable>
                <Text style={styles.subModeTitle}>
                  {getGroupModeTitle(mode) || (mode === 'add-tags' ? '添加标签' : mode === 'remove-tags' ? '移出标签' : mode === 'apply-template' ? '套用模板' : '移动到 IP')}
                </Text>
                <View style={styles.headerSpacer} />
              </View>
              {errorMessage ? <Text accessibilityRole="alert" style={styles.errorText}>{errorMessage}</Text> : null}

              {isGroupMode(mode) ? (
                <View style={styles.inlinePanel}>
                  <LightFormSection title={getGroupModeTitle(mode)} hint={getGroupModeHint(mode)}>
                    {currentGroupId != null && mode === 'remove-group' ? (
                      <Text style={styles.helperText}>直接从当前分组移出，不需要再次选择分组。</Text>
                    ) : (
                      <ScrollView
                        contentContainerStyle={styles.optionList}
                        keyboardShouldPersistTaps="handled"
                        nestedScrollEnabled
                        style={styles.optionScroll}
                      >
                        {mode === 'replace-group' ? (
                        <OptionSelectRow label="无分组" meta="保留在当前 IP" onPress={() => setSelectedGroupId(null)} selected={selectedGroupId == null} />
                        ) : null}
                        {groups.map((group) => (
                          <OptionSelectRow
                            key={group.id}
                            label={group.name}
                            meta={`${group.isPinned ? '已置顶 · ' : ''}${getGroupTypeLabel(group.type)}`}
                            onPress={() => setSelectedGroupId(group.id)}
                            selected={selectedGroupId === group.id}
                          />
                        ))}
                        {mode !== 'remove-group' ? (
                          <Pressable onPress={() => setIsCreateGroupDialogVisible(true)} style={({ pressed }) => [styles.createGroupRow, pressed && styles.pressed]}>
                            <Ionicons color={colors.primary.default} name="add" size={18} />
                            <View style={styles.createGroupCopy}>
                              <Text style={styles.createGroupTitle}>新建分组</Text>
                              <Text style={styles.createGroupMeta}>创建后自动选为目标分组</Text>
                            </View>
                          </Pressable>
                        ) : null}
                      </ScrollView>
                    )}
                  </LightFormSection>
                  <View style={styles.inlineActions}>
                    <View style={styles.primaryGrow}>
                      <PrimaryButton disabled={isSubmitting} label={getGroupActionLabel(mode)} loading={isSubmitting} onPress={handleGroupUpdate} tone="dark" />
                    </View>
                    <PrimaryButton fullWidth={false} label="取消" onPress={() => resetMode()} variant="ghost" />
                  </View>
                </View>
              ) : mode === 'add-tags' ? (
                <View style={styles.inlinePanel}>
                  <LightFormSection hint="全局标签库智能补全，支持拼音与模糊防重。" title="添加标签">
                    <UnifiedTagPicker
                      inputValue={tagInput}
                      ipId={singleIpId}
                      onInputChange={setTagInput}
                      onSelectedTagNamesChange={setDraftTags}
                      selectedTagNames={draftTags}
                      space={space}
                    />
                  </LightFormSection>
                  <View style={styles.inlineActions}>
                    <View style={styles.primaryGrow}>
                      <PrimaryButton disabled={isSubmitting} label="确认添加标签" loading={isSubmitting} onPress={handleAddTags} tone="dark" />
                    </View>
                    <PrimaryButton fullWidth={false} label="取消" onPress={() => resetMode()} variant="ghost" />
                  </View>
                </View>
              ) : mode === 'remove-tags' ? (
                <View style={styles.inlinePanel}>
                  <LightFormSection hint="仅移除所选素材与标签的关联，不会删除标签本身或其他素材。" title="移出标签">
                    {isLoadingSelectedTags ? (
                      <View style={styles.inlineStateRow}>
                        <ActivityIndicator color={colors.primary.default} size="small" />
                        <Text style={styles.helperText}>正在读取已选素材标签…</Text>
                      </View>
                    ) : selectedTagsError ? (
                      <View style={styles.inlineStateRow}>
                        <Text accessibilityRole="alert" style={styles.errorText}>{selectedTagsError}</Text>
                        <Pressable
                          accessibilityLabel="重试读取标签"
                          accessibilityRole="button"
                          hitSlop={8}
                          onPress={() => setSelectedTagsNonce((n) => n + 1)}
                          style={({ pressed }) => [styles.retryPill, pressed && styles.pressed]}
                        >
                          <Text style={styles.retryPillText}>重试</Text>
                        </Pressable>
                      </View>
                    ) : (
                      <UnifiedTagPicker
                        customTags={selectedImagesTags}
                        inputValue={tagInput}
                        mode="select-existing"
                        onInputChange={setTagInput}
                        onSelectedTagNamesChange={setDraftTags}
                        selectedTagNames={draftTags}
                        space={space}
                      />
                    )}
                  </LightFormSection>
                  <View style={styles.inlineActions}>
                    <View style={styles.primaryGrow}>
                      <PrimaryButton
                        disabled={isSubmitting || draftTags.length === 0}
                        label="确认移出标签"
                        loading={isSubmitting}
                        onPress={handleRemoveTags}
                        tone="dark"
                      />
                    </View>
                    <PrimaryButton fullWidth={false} label="取消" onPress={() => resetMode()} variant="ghost" />
                  </View>
                </View>
              ) : mode === 'move-asset-ip' ? (
                <View style={styles.inlinePanel}>
                  <LightFormSection title="移动到 IP">
                    <ScrollView
                      contentContainerStyle={styles.optionList}
                      keyboardShouldPersistTaps="handled"
                      nestedScrollEnabled
                      style={styles.optionScroll}
                    >
                      {moveTargetIps.map((ip) => (
                        <OptionSelectRow
                          key={ip.id}
                          label={ip.name}
                          meta="已有 IP"
                          onPress={() => setTargetIpId(ip.id)}
                          selected={targetIpId === ip.id}
                        />
                      ))}
                    </ScrollView>
                  </LightFormSection>
                  <View style={styles.inlineActions}>
                    <View style={styles.primaryGrow}>
                      <PrimaryButton disabled={isSubmitting || targetIpId == null} label="确认移动素材" loading={isSubmitting} onPress={handleMoveAssetsToIp} tone="dark" />
                    </View>
                    <PrimaryButton fullWidth={false} label="取消" onPress={() => resetMode()} variant="ghost" />
                  </View>
                </View>
              ) : mode === 'apply-template' ? (
                <View style={styles.inlinePanel}>
                  <LightFormSection title="套用模板" hint="选择模板会覆盖分组、补充标签与备注，并同步收藏状态。">
                    {importTemplates.length === 0 ? (
                      <Text style={styles.helperText}>暂无可套用的导入模板。</Text>
                    ) : (
                      <ScrollView
                        contentContainerStyle={styles.optionList}
                        keyboardShouldPersistTaps="handled"
                        nestedScrollEnabled
                        style={styles.optionScroll}
                      >
                        {importTemplates.map((template) => (
                          <Pressable
                            key={template.key}
                            disabled={dockDisabled}
                            onPress={() => handleApplyTemplateSelect(template)}
                            style={({ pressed }) => [styles.templateChip, dockDisabled && styles.disabled, pressed && !dockDisabled && styles.pressed]}
                          >
                            <Ionicons color={colors.primary.active} name="albums-outline" size={16} />
                            <View style={styles.templateCopy}>
                              <Text style={styles.templateTitle}>{template.name}</Text>
                              {template.tags.length > 0 ? (
                                <Text numberOfLines={1} style={styles.templateMeta}>
                                  {template.tags.map((tagName) => `#${tagName}`).join(' ')}
                                </Text>
                              ) : null}
                            </View>
                            <Ionicons color={colors.text.secondary} name="chevron-forward" size={16} />
                          </Pressable>
                        ))}
                      </ScrollView>
                    )}
                  </LightFormSection>
                  <PrimaryButton fullWidth={false} label="取消" onPress={() => resetMode()} variant="ghost" />
                </View>
              ) : null}
              </View>
            </ScrollView>
          )}
          </View>
        </KeyboardAvoidingView>
      )}

      {/* Dialogs */}
      <AppDialog
        danger
        message={
          selectedStackCount > 0
            ? `选中的内容包含 ${selectedStackCount} 个版本叠栈，共 ${selectedCount} 张素材将全部移入回收站（如需删除单张请点进叠栈手翻书操作）。清空回收站前都可以恢复。`
            : `选中的 ${selectedCount} 个素材会进入回收站，原文件和缩略图仍保留在本地。清空回收站前都可以恢复。`
        }
        onClose={() => setIsDeleteDialogVisible(false)}
        onPrimary={confirmSoftDelete}
        primaryLabel="删除到回收站"
        space={space}
        title="确认删除"
        visible={isDeleteDialogVisible}
      />
      <QuickCreateGroupDialog
        ipId={singleIpId}
        onClose={() => setIsCreateGroupDialogVisible(false)}
        onCreated={(group) => {
          setGroups((current) => [group, ...current.filter((item) => item.id !== group.id)]);
          setSelectedGroupId(group.id);
          onChanged();
        }}
        space={space}
        visible={isCreateGroupDialogVisible}
      />
      <AlbumSaveDialog
        imageUris={effectiveImages.map((image) => image.originalFileUri)}
        isSavingToAlbum={isSavingToAlbum}
        onClose={() => setIsAlbumDialogVisible(false)}
        onError={(message) => {
          setErrorMessage(message);
          showToast(message);
        }}
        onSaved={(message) => {
          onChanged();
          showToast(message);
        }}
        onSavingChange={setIsSavingToAlbum}
        space={space}
        visible={isAlbumDialogVisible}
      />
      <LightboxCompareModal
        candidates={compareSession?.candidates}
        imageA={compareSession?.a ?? null}
        imageB={compareSession?.b ?? null}
        onClose={() => setCompareSession(null)}
        onMutated={() => {
          onChanged();
          onDeleted();
        }}
        onToast={showToast}
        space={space}
        visible={Boolean(compareSession)}
      />
    </>
  );
}

function SheetActionItem({
  disabled,
  icon,
  label,
  onPress,
}: {
  disabled?: boolean;
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.sheetActionItem, disabled && styles.disabled, pressed && !disabled && styles.pressed]}
    >
      <View style={styles.sheetActionIconBox}>
        <Ionicons name={icon} size={20} color="#111111" />
      </View>
      <View style={styles.sheetActionCopy}>
        <Text style={styles.sheetActionLabel}>{label}</Text>
      </View>
    </Pressable>
  );
}

function SheetVerticalItem({
  disabled,
  icon,
  iconColor,
  label,
  onPress,
}: {
  disabled?: boolean;
  icon: keyof typeof Ionicons.glyphMap;
  iconColor: string;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.sheetVerticalItem, disabled && styles.disabled, pressed && !disabled && styles.pressed]}
    >
      <View style={styles.sheetVerticalIconBox}>
        <Ionicons name={icon} size={20} color={iconColor} />
      </View>
      <Text style={styles.sheetVerticalLabel}>{label}</Text>
    </Pressable>
  );
}

function isGroupMode(mode: OrganizeMode): mode is 'replace-group' | 'add-group' | 'remove-group' {
  return mode === 'replace-group' || mode === 'add-group' || mode === 'remove-group';
}

function getGroupActionLabel(mode: OrganizeMode): string {
  if (mode === 'add-group') return '确认加入分组';
  if (mode === 'remove-group') return '确认移出分组';
  if (mode === 'replace-group') return '确认替换分组';
  return '';
}

function getGroupModeTitle(mode: OrganizeMode): string {
  if (mode === 'add-group') return '加入分组';
  if (mode === 'remove-group') return '移出分组';
  if (mode === 'replace-group') return '替换分组';
  return '';
}

function getGroupModeHint(mode: OrganizeMode): string {
  if (mode === 'add-group') return '给已选素材追加一个分组，保留原有分组。';
  if (mode === 'remove-group') return '直接从当前分组移出，或从已选素材中移除指定分组。';
  if (mode === 'replace-group') return '用选中的分组替换已选素材当前分组。';
  return '';
}

const styles = StyleSheet.create({
  // Dock styles
  dockContainer: {
    backgroundColor: 'rgba(255,255,255,0.97)',
    borderRadius: 9999,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 6,
    marginHorizontal: 8,
    borderColor: 'rgba(0,0,0,0.1)',
    borderWidth: StyleSheet.hairlineWidth,
    minHeight: 48,
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 16 },
        shadowOpacity: 0.12,
        shadowRadius: 40,
      },
      android: {
        elevation: 12,
      },
    }),
    gap: 4,
  },
  dockBadge: {
    alignItems: 'center',
    backgroundColor: '#F3F4F6',
    borderRadius: 9999,
    flexShrink: 0,
    height: 34,
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  dockBadgeText: {
    fontFamily: typography.family.numeric,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    textAlignVertical: 'center',
    color: '#374151',
    fontWeight: '600',
  },
  dockBadgeTextBold: {
    color: '#111827',
    fontFamily: typography.family.numericBold,
    fontWeight: '700',
    fontSize: 12.5,
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  dockScrollWrap: {
    flex: 1,
    minWidth: 0,
    position: 'relative',
  },
  dockScrollArea: {
    flex: 1,
  },
  dockScrollRightFade: {
    bottom: 0,
    position: 'absolute',
    right: 0,
    top: 0,
    width: 18,
  },
  dockActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingRight: 18,
  },
  dockButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: '#F4F4F5',
    borderColor: 'rgba(17, 24, 39, 0.08)',
    borderWidth: StyleSheet.hairlineWidth,
    height: 34,
    paddingHorizontal: 11,
    borderRadius: 9999,
    flexShrink: 0,
  },
  dockButtonText: {
    ...typography.createControlLabelStyle(12),
    color: '#18181B',
  },
  dockMoreButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    backgroundColor: '#111111',
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 9999,
    flexShrink: 0,
  },
  dockMoreText: {
    ...typography.createControlLabelStyle(11.5),
    color: '#FFFFFF',
  },

  // Expanded Sheet styles
  expandedSheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderColor: '#E5E7EB',
    borderWidth: 1,
    borderBottomWidth: 0,
    paddingHorizontal: 20,
    paddingTop: 12,
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: -10 },
        shadowOpacity: 0.08,
        shadowRadius: 30,
      },
      android: {
        elevation: 24,
      },
    }),
  },
  sheetHandleWrap: {
    alignItems: 'center',
    paddingBottom: 12,
  },
  sheetHandle: {
    width: 38,
    height: 4,
    backgroundColor: '#E5E7EB',
    borderRadius: 9999,
  },
  sheetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingBottom: 16,
  },
  sheetHeaderLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 0,
    paddingRight: 8,
  },
  sheetHeaderDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#10B981',
    flexShrink: 0,
  },
  sheetHeaderTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#111827',
    flexShrink: 1,
  },
  sheetHeaderBadge: {
    backgroundColor: '#F3F4F6',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 9999,
    flexShrink: 1,
  },
  sheetHeaderBadgeText: {
    fontSize: 12,
    color: colors.text.secondary,
    fontWeight: '500',
  },
  sheetHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sheetIconBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  section: {
    marginBottom: 16,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.text.secondary,
    letterSpacing: 0.5,
    marginBottom: 8,
    paddingHorizontal: 4,
  },
  grid2: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'space-between',
  },
  sheetActionItem: {
    width: '48%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 14,
    backgroundColor: '#F8F9FA',
    borderColor: '#F3F4F6',
    borderWidth: 1,
  },
  sheetActionIconBox: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.05,
        shadowRadius: 2,
      },
      android: {
        borderColor: 'rgba(17, 24, 39, 0.08)',
        borderWidth: StyleSheet.hairlineWidth,
        elevation: 0,
      },
    }),
  },
  sheetActionCopy: {
    flex: 1,
  },
  sheetActionLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: '#1F2937',
  },
  grid3: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  sheetVerticalItem: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: '30%',
    minWidth: '30%',
    alignItems: 'center',
    padding: 12,
    borderRadius: 14,
    backgroundColor: '#F8F9FA',
    borderColor: '#F3F4F6',
    borderWidth: 1,
  },
  templateChip: {
    alignItems: 'center',
    backgroundColor: '#F8F9FA',
    borderColor: '#E5E7EB',
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[2],
    minHeight: 46,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  templateCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  templateTitle: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.title,
  },
  templateMeta: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
  },
  sheetVerticalIconBox: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.05,
        shadowRadius: 2,
      },
      android: {
        borderColor: 'rgba(17, 24, 39, 0.08)',
        borderWidth: StyleSheet.hairlineWidth,
        elevation: 0,
      },
    }),
  },
  sheetVerticalLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#1F2937',
  },
  dangerSection: {
    paddingTop: 4,
  },
  dangerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#FFF5F5',
    borderColor: '#FFE4E6',
    borderWidth: 1,
  },
  dangerBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#BE123C',
    letterSpacing: 0.5,
  },

  // Sub mode styles
  subModeContainer: {
    gap: 16,
  },
  subModeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  backButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  subModeTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#111827',
  },
  headerSpacer: {
    width: 32,
  },
  
  // Shared legacy styles from previous panel that are still needed for LightFormSection inside sub-modes
  disabled: {
    opacity: 0.42,
  },
  pressed: {
    opacity: 0.78,
  },
  errorText: {
    ...typography.textStyles.caption,
    color: colors.semantic.danger,
  },
  helperText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    paddingTop: spacing[2],
  },
  inlinePanel: {
    gap: spacing[3],
  },
  inlineStateRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    paddingVertical: spacing[2],
  },
  retryPill: {
    backgroundColor: colors.background.input,
    borderColor: colors.border.subtle,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    minHeight: 30,
    justifyContent: 'center',
    paddingHorizontal: spacing[3],
  },
  retryPillText: {
    ...typography.textStyles.caption,
    color: colors.primary.default,
    fontWeight: '600',
  },
  inlineActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
  },
  primaryGrow: {
    flex: 1,
  },
  optionList: {
    gap: spacing[1],
    paddingTop: spacing[2],
  },
  optionScroll: {
    maxHeight: 240,
  },
  createGroupRow: {
    alignItems: 'center',
    backgroundColor: colors.background.input,
    borderColor: colors.border.subtle,
    borderRadius: radius.md,
    borderStyle: 'dashed',
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[2],
    minHeight: 46,
    paddingHorizontal: spacing[2],
    paddingVertical: spacing[2],
  },
  createGroupCopy: {
    flex: 1,
    gap: spacing[1],
    minWidth: 0,
  },
  createGroupTitle: {
    ...typography.textStyles.bodyStrong,
    color: colors.primary.active,
  },
  createGroupMeta: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
  },
});
