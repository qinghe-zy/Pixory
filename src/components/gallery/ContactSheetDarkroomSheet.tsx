import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  groupRepository,
  imageRepository,
  ipRepository,
  runWithDatabaseSpace,
  tagRepository,
  type GroupRecord,
  type ImageListItem,
  type IpRecord,
  type PixorySpace,
  type TagUsageItem,
} from '../../database';
import { colors, radius, spacing, typography } from '../../design/tokens';
import { emitAssetPatched } from '../../services/assetMutationEvents';
import { captureBatchUndoSnapshot, restoreBatchUndoSnapshot } from '../../services/batchUndoService';
import { moveAssetsToIp } from '../../services/videoMoveService';
import { emitTaxonomyChanged, removeTagsFromImagesAndNotify } from '../../taxonomy';
import { mergeDelimitedDraftTagNames } from '../../utils/tagDrafts';
import { useToast } from '../AppToast';
import { InWindowModal } from '../InWindowModal';
import { QuickCreateGroupDialog, UnifiedTagPicker } from '../taxonomy';

export type ContactSheetEditSheetMode = 'group' | 'tags' | 'move-ip' | 'more';

export interface ContactSheetDarkroomSheetProps {
  mode: ContactSheetEditSheetMode | null;
  selectedAssets: ImageListItem[];
  singleIpId: number | null;
  currentGroupId?: number | null;
  space: PixorySpace;
  showMoveIp: boolean;
  showSendToAi: boolean;
  onClose: () => void;
  onOpenMode: (mode: ContactSheetEditSheetMode) => void;
  onSendToAi?: (images: ImageListItem[]) => void;
  onMutated: () => void;
  onClearSelection: () => void;
  onToast?: (message: string) => void;
}

/**
 * Silent-chrome darkroom batch editing sheet mounted inside ContactSheetLoupeModal (WP1).
 * Handles group assignment, tag add/remove, cross-IP move, and privacy-safe "More" actions
 * with full `batchUndoService` rollback and `assetMutationEvents` synchronization.
 */
export const ContactSheetDarkroomSheet = memo(function ContactSheetDarkroomSheet({
  mode,
  selectedAssets,
  singleIpId,
  currentGroupId = null,
  space,
  showMoveIp,
  showSendToAi,
  onClose,
  onOpenMode,
  onSendToAi,
  onMutated,
  onClearSelection,
  onToast,
}: ContactSheetDarkroomSheetProps) {
  const insets = useSafeAreaInsets();
  const { showUndoSnackbar } = useToast();

  const [groups, setGroups] = useState<GroupRecord[]>([]);
  const [ips, setIps] = useState<IpRecord[]>([]);
  const [commonTags, setCommonTags] = useState<TagUsageItem[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<number | null>(currentGroupId);
  const [groupAction, setGroupAction] = useState<'add' | 'replace' | 'remove'>('add');
  const [tagSubMode, setTagSubMode] = useState<'add' | 'remove'>('add');
  const [draftTags, setDraftTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [removeTagIds, setRemoveTagIds] = useState<number[]>([]);
  const [targetIpId, setTargetIpId] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCreateGroupVisible, setIsCreateGroupVisible] = useState(false);

  const selectedIds = useMemo(() => selectedAssets.map((a) => a.id), [selectedAssets]);

  // Reset transient form state on space switch to prevent cross-space leakage
  useEffect(() => {
    setGroups([]);
    setIps([]);
    setCommonTags([]);
    setDraftTags([]);
    setTagInput('');
    setRemoveTagIds([]);
    setTargetIpId(null);
    setIsCreateGroupVisible(false);
  }, [space]);

  useEffect(() => {
    if (!mode) {
      setDraftTags([]);
      setTagInput('');
      setRemoveTagIds([]);
      setTargetIpId(null);
      return;
    }
    let cancelled = false;
    setIsLoading(true);
    void (async () => {
      try {
        if (mode === 'group') {
          if (singleIpId == null) {
            if (!cancelled) {
              setGroups([]);
              setSelectedGroupId(null);
            }
          } else {
            const loaded = await runWithDatabaseSpace(space, (db) =>
              groupRepository.findByIpId(db, singleIpId),
            );
            if (!cancelled) {
              setGroups(loaded);
              setSelectedGroupId(currentGroupId ?? loaded[0]?.id ?? null);
            }
          }
        } else if (mode === 'tags') {
          const tags = await runWithDatabaseSpace(space, (db) =>
            tagRepository.findByImageIds(db, selectedIds),
          );
          if (!cancelled) setCommonTags(tags);
        } else if (mode === 'move-ip') {
          const allIps = await runWithDatabaseSpace(space, (db) => ipRepository.findAll(db));
          if (!cancelled) {
            const filtered = singleIpId != null ? allIps.filter((ip) => ip.id !== singleIpId) : allIps;
            setIps(filtered);
            setTargetIpId(filtered[0]?.id ?? null);
          }
        }
      } catch {
        // Keep clean empty fallback
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [currentGroupId, mode, selectedIds, singleIpId, space]);

  const runWithUndo = useCallback(
    async (
      mutate: () => Promise<string>,
      taxonomyKind: 'groups' | 'tags' | 'all',
    ) => {
      if (selectedIds.length === 0 || isSubmitting) return;
      setIsSubmitting(true);
      try {
        const snapshot = await runWithDatabaseSpace(space, (db) =>
          captureBatchUndoSnapshot(db, selectedIds),
        );
        const successMsg = await mutate();
        emitTaxonomyChanged(space, taxonomyKind);
        for (const id of selectedIds) {
          emitAssetPatched(space, id, {});
        }
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        onMutated();
        onClearSelection();
        onClose();
        showUndoSnackbar({
          message: successMsg,
          undoLabel: '撤销',
          durationMs: 5200,
          onUndo: () => {
            void runWithDatabaseSpace(space, (db) => restoreBatchUndoSnapshot(db, snapshot))
              .then(() => {
                emitTaxonomyChanged(space, taxonomyKind);
                for (const item of snapshot.images) {
                  emitAssetPatched(space, item.id, {});
                }
                onMutated();
                onToast?.('已撤销批量修改');
              })
              .catch(() => {
                onToast?.('撤销失败');
              });
          },
        });
      } catch (error) {
        onToast?.(error instanceof Error ? error.message : '批量操作失败');
      } finally {
        setIsSubmitting(false);
      }
    },
    [isSubmitting, onClearSelection, onClose, onMutated, onToast, selectedIds, showUndoSnackbar, space],
  );

  const handleApplyGroup = useCallback(() => {
    if (singleIpId == null) {
      onToast?.('跨 IP 选片暂不支持统一入组，请先筛选单 IP 或使用标签');
      return;
    }
    if (selectedGroupId == null) {
      onToast?.('请先选择一个分组');
      return;
    }
    const targetName = groups.find((g) => g.id === selectedGroupId)?.name ?? '目标分组';
    void runWithUndo(async () => {
      await runWithDatabaseSpace(space, (db) => {
        if (groupAction === 'replace') {
          return imageRepository.updateManyGroup(db, selectedIds, selectedGroupId);
        }
        if (groupAction === 'remove') {
          return imageRepository.removeManyFromGroup(db, selectedIds, selectedGroupId);
        }
        return imageRepository.addManyToGroup(db, selectedIds, selectedGroupId);
      });
      const verb = groupAction === 'remove' ? '移出' : groupAction === 'replace' ? '归入' : '加入';
      return `已将 ${selectedIds.length} 项${verb}「${targetName}」`;
    }, 'groups');
  }, [groupAction, groups, onToast, runWithUndo, selectedGroupId, selectedIds, singleIpId, space]);

  const handleApplyTags = useCallback(() => {
    if (tagSubMode === 'add') {
      const merged = mergeDelimitedDraftTagNames(draftTags, tagInput);
      if (merged.length === 0) {
        onToast?.('请先选择或输入至少一个标签');
        return;
      }
      void runWithUndo(async () => {
        await runWithDatabaseSpace(space, (db) =>
          tagRepository.addTagsToImages(db, selectedIds, merged),
        );
        return `已为 ${selectedIds.length} 项添加 ${merged.length} 个标签`;
      }, 'tags');
      return;
    }

    if (removeTagIds.length === 0) {
      onToast?.('请先勾选要移除的标签');
      return;
    }
    void runWithUndo(async () => {
      await removeTagsFromImagesAndNotify(space, selectedIds, removeTagIds);
      return `已从 ${selectedIds.length} 项移除 ${removeTagIds.length} 个标签`;
    }, 'tags');
  }, [draftTags, onToast, removeTagIds, runWithUndo, selectedIds, space, tagInput, tagSubMode]);

  const handleApplyMoveIp = useCallback(async () => {
    if (targetIpId == null || selectedIds.length === 0 || isSubmitting) return;
    setIsSubmitting(true);
    try {
      const targetName = ips.find((ip) => ip.id === targetIpId)?.name ?? '目标 IP';
      const result = await moveAssetsToIp({ space, assetIds: selectedIds, targetIpId });
      emitTaxonomyChanged(space, 'all');
      for (const id of selectedIds) {
        emitAssetPatched(space, id, {});
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      onMutated();
      onClearSelection();
      onClose();
      onToast?.(`已移动 ${result.movedCount} 项至「${targetName}」`);
    } catch (error) {
      onToast?.(error instanceof Error ? error.message : '移动素材失败');
    } finally {
      setIsSubmitting(false);
    }
  }, [ips, isSubmitting, onClearSelection, onClose, onMutated, onToast, selectedIds, space, targetIpId]);

  if (!mode) return null;

  const title =
    mode === 'group'
      ? `分组管理 · ${selectedIds.length} 项`
      : mode === 'tags'
        ? `标签管理 · ${selectedIds.length} 项`
        : mode === 'move-ip'
          ? `移动至其他 IP · ${selectedIds.length} 项`
          : `更多操作 · ${selectedIds.length} 项`;

  return (
    <>
      <InWindowModal
        animationType="fade"
        onRequestClose={onClose}
        overlayOrder={48}
        statusBarTranslucent
        transparent
        visible={Boolean(mode)}
      >
        <View style={styles.root}>
          <Pressable onPress={onClose} style={styles.backdrop} />
          <View
            style={[
              styles.sheet,
              { paddingBottom: Math.max(insets.bottom + spacing[3], spacing[4]) },
            ]}
          >
            <View style={styles.handleBar} />
            <View style={styles.headerRow}>
              <Text style={styles.headerTitle}>{title}</Text>
              <Pressable hitSlop={10} onPress={onClose} style={styles.closeBtn}>
                <Ionicons color="rgba(240,237,232,0.72)" name="close" size={17} />
              </Pressable>
            </View>

            {isLoading ? (
              <View style={styles.loadingBox}>
                <ActivityIndicator color="rgba(240,237,232,0.68)" size="small" />
              </View>
            ) : mode === 'more' ? (
              <View style={styles.moreList}>
                {showMoveIp ? (
                  <Pressable
                    onPress={() => onOpenMode('move-ip')}
                    style={({ pressed }) => [styles.moreRow, pressed && styles.pressed]}
                  >
                    <Ionicons color="rgba(240,237,232,0.82)" name="swap-horizontal-outline" size={17} />
                    <Text style={styles.moreLabel}>移动到其他 IP</Text>
                    <Ionicons color="rgba(240,237,232,0.38)" name="chevron-forward" size={15} />
                  </Pressable>
                ) : null}
                {showSendToAi && onSendToAi ? (
                  <Pressable
                    onPress={() => {
                      const batch = [...selectedAssets];
                      onClose();
                      onSendToAi(batch);
                    }}
                    style={({ pressed }) => [styles.moreRow, pressed && styles.pressed]}
                  >
                    <Ionicons color="rgba(240,237,232,0.82)" name="chatbubble-ellipses-outline" size={16} />
                    <Text style={styles.moreLabel}>发送所选给 AI</Text>
                    <Ionicons color="rgba(240,237,232,0.38)" name="chevron-forward" size={15} />
                  </Pressable>
                ) : null}
              </View>
            ) : mode === 'group' ? (
              <View style={styles.bodyWrap}>
                <View style={styles.modeTabs}>
                  {([
                    { id: 'add', label: '加入分组' },
                    { id: 'replace', label: '替换分组' },
                    { id: 'remove', label: '移出分组' },
                  ] as const).map((tab) => (
                    <Pressable
                      key={tab.id}
                      onPress={() => setGroupAction(tab.id)}
                      style={[styles.modeTab, groupAction === tab.id && styles.modeTabActive]}
                    >
                      <Text style={[styles.modeTabText, groupAction === tab.id && styles.modeTabTextActive]}>
                        {tab.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>

                <ScrollView showsVerticalScrollIndicator={false} style={styles.optionScroll}>
                  {singleIpId == null ? (
                    <Text style={styles.emptyText}>跨 IP 选片暂不支持统一入组，请先筛选单 IP 或使用标签</Text>
                  ) : groups.length === 0 ? (
                    <Text style={styles.emptyText}>当前 IP 暂无分组，可点击下方新建</Text>
                  ) : (
                    groups.map((group) => {
                      const active = selectedGroupId === group.id;
                      return (
                        <Pressable
                          key={group.id}
                          onPress={() => setSelectedGroupId(group.id)}
                          style={[styles.optionRow, active && styles.optionRowActive]}
                        >
                          <Text numberOfLines={1} style={[styles.optionText, active && styles.optionTextActive]}>
                            {group.name}
                          </Text>
                          {active ? <Ionicons color="#F2F0EC" name="checkmark" size={16} /> : null}
                        </Pressable>
                      );
                    })
                  )}
                  {singleIpId != null ? (
                    <Pressable
                      onPress={() => setIsCreateGroupVisible(true)}
                      style={styles.createGroupRow}
                    >
                      <Ionicons color="rgba(240,237,232,0.72)" name="add" size={15} />
                      <Text style={styles.createGroupText}>新建分组</Text>
                    </Pressable>
                  ) : null}
                </ScrollView>

                <Pressable
                  disabled={isSubmitting || singleIpId == null || selectedGroupId == null}
                  onPress={handleApplyGroup}
                  style={({ pressed }) => [
                    styles.primaryBtn,
                    (isSubmitting || singleIpId == null || selectedGroupId == null) && styles.btnDisabled,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.primaryBtnText}>{isSubmitting ? '处理中...' : '确认应用'}</Text>
                </Pressable>
              </View>
            ) : mode === 'tags' ? (
              <View style={styles.bodyWrap}>
                <View style={styles.modeTabs}>
                  {([
                    { id: 'add', label: '批量加标签' },
                    { id: 'remove', label: '批量移标签' },
                  ] as const).map((tab) => (
                    <Pressable
                      key={tab.id}
                      onPress={() => setTagSubMode(tab.id)}
                      style={[styles.modeTab, tagSubMode === tab.id && styles.modeTabActive]}
                    >
                      <Text style={[styles.modeTabText, tagSubMode === tab.id && styles.modeTabTextActive]}>
                        {tab.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>

                {tagSubMode === 'add' ? (
                  <View style={styles.tagPickerWrap}>
                    <UnifiedTagPicker
                      editable={!isSubmitting}
                      inputValue={tagInput}
                      ipId={singleIpId ?? undefined}
                      onInputChange={setTagInput}
                      onSelectedTagNamesChange={setDraftTags}
                      selectedTagNames={draftTags}
                      space={space}
                    />
                  </View>
                ) : (
                  <ScrollView showsVerticalScrollIndicator={false} style={styles.optionScroll}>
                    {commonTags.length === 0 ? (
                      <Text style={styles.emptyText}>所选素材暂无可移除标签</Text>
                    ) : (
                      commonTags.map((tag) => {
                        const checked = removeTagIds.includes(tag.id);
                        return (
                          <Pressable
                            key={tag.id}
                            onPress={() =>
                              setRemoveTagIds((prev) =>
                                prev.includes(tag.id)
                                  ? prev.filter((id) => id !== tag.id)
                                  : [...prev, tag.id],
                              )
                            }
                            style={[styles.optionRow, checked && styles.optionRowActive]}
                          >
                            <Text style={[styles.optionText, checked && styles.optionTextActive]}>
                              #{tag.name}
                            </Text>
                            <Text style={styles.tagCountText}>{tag.imageCount}</Text>
                          </Pressable>
                        );
                      })
                    )}
                  </ScrollView>
                )}

                <Pressable
                  disabled={isSubmitting}
                  onPress={handleApplyTags}
                  style={({ pressed }) => [
                    styles.primaryBtn,
                    isSubmitting && styles.btnDisabled,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.primaryBtnText}>{isSubmitting ? '处理中...' : '确认应用'}</Text>
                </Pressable>
              </View>
            ) : (
              <View style={styles.bodyWrap}>
                <ScrollView showsVerticalScrollIndicator={false} style={styles.optionScroll}>
                  {ips.length === 0 ? (
                    <Text style={styles.emptyText}>没有可移入的其他 IP</Text>
                  ) : (
                    ips.map((ip) => {
                      const active = targetIpId === ip.id;
                      return (
                        <Pressable
                          key={ip.id}
                          onPress={() => setTargetIpId(ip.id)}
                          style={[styles.optionRow, active && styles.optionRowActive]}
                        >
                          <Text numberOfLines={1} style={[styles.optionText, active && styles.optionTextActive]}>
                            {ip.name}
                          </Text>
                          {active ? <Ionicons color="#F2F0EC" name="checkmark" size={16} /> : null}
                        </Pressable>
                      );
                    })
                  )}
                </ScrollView>
                <Pressable
                  disabled={isSubmitting || targetIpId == null}
                  onPress={() => void handleApplyMoveIp()}
                  style={({ pressed }) => [
                    styles.primaryBtn,
                    (isSubmitting || targetIpId == null) && styles.btnDisabled,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.primaryBtnText}>{isSubmitting ? '移动中...' : '确认移动'}</Text>
                </Pressable>
              </View>
            )}
          </View>
        </View>
      </InWindowModal>

      <QuickCreateGroupDialog
        ipId={singleIpId}
        onClose={() => setIsCreateGroupVisible(false)}
        onCreated={(created) => {
          setGroups((prev) => [created, ...prev]);
          setSelectedGroupId(created.id);
        }}
        space={space}
        visible={isCreateGroupVisible}
      />
    </>
  );
});

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(6, 7, 10, 0.62)',
  },
  sheet: {
    backgroundColor: '#141518',
    borderColor: 'rgba(255, 255, 255, 0.10)',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
    maxHeight: '72%',
    paddingHorizontal: spacing[4],
    paddingTop: 10,
  },
  handleBar: {
    alignSelf: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
    borderRadius: 2,
    height: 3.5,
    marginBottom: 10,
    width: 32,
  },
  headerRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  headerTitle: {
    ...typography.createControlLabelStyle(14),
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.sansMedium,
    fontVariant: ['tabular-nums'],
  },
  closeBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderRadius: 14,
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
  loadingBox: {
    alignItems: 'center',
    paddingVertical: 32,
  },
  moreList: {
    gap: 8,
    paddingBottom: 6,
  },
  moreRow: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.045)',
    borderColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 11,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 10,
    minHeight: 46,
    paddingHorizontal: 14,
  },
  moreLabel: {
    ...typography.createControlLabelStyle(13.5),
    color: colors.gallery.darkroomInk,
    flex: 1,
  },
  bodyWrap: {
    gap: 12,
  },
  modeTabs: {
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderRadius: 10,
    flexDirection: 'row',
    padding: 3,
  },
  modeTab: {
    alignItems: 'center',
    borderRadius: 8,
    flex: 1,
    paddingVertical: 7,
  },
  modeTabActive: {
    backgroundColor: 'rgba(242, 240, 236, 0.94)',
  },
  modeTabText: {
    ...typography.createControlLabelStyle(12),
    color: 'rgba(240, 237, 232, 0.66)',
  },
  modeTabTextActive: {
    color: '#121316',
    fontFamily: typography.family.sansMedium,
  },
  optionScroll: {
    maxHeight: 220,
  },
  optionRow: {
    alignItems: 'center',
    borderBottomColor: 'rgba(255, 255, 255, 0.06)',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 44,
    paddingHorizontal: 10,
  },
  optionRowActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderRadius: 8,
  },
  optionText: {
    ...typography.createControlLabelStyle(13),
    color: 'rgba(240, 237, 232, 0.78)',
    flex: 1,
  },
  optionTextActive: {
    color: '#F5F3EE',
    fontFamily: typography.family.sansMedium,
  },
  tagCountText: {
    color: 'rgba(240, 237, 232, 0.44)',
    fontFamily: typography.family.mono,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  createGroupRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
    minHeight: 42,
    paddingHorizontal: 10,
  },
  createGroupText: {
    ...typography.createControlLabelStyle(12.5),
    color: 'rgba(240, 237, 232, 0.68)',
  },
  tagPickerWrap: {
    backgroundColor: '#F6F6F4',
    borderRadius: radius.lg,
    maxHeight: 240,
    padding: spacing[3],
  },
  emptyText: {
    ...typography.createControlLabelStyle(12.5),
    color: 'rgba(240, 237, 232, 0.48)',
    paddingVertical: 20,
    textAlign: 'center',
  },
  primaryBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(242, 240, 236, 0.94)',
    borderRadius: 11,
    height: 44,
    justifyContent: 'center',
  },
  primaryBtnText: {
    ...typography.createControlLabelStyle(13.5),
    color: '#121316',
    fontFamily: typography.family.sansMedium,
  },
  btnDisabled: {
    opacity: 0.4,
  },
  pressed: {
    opacity: 0.68,
  },
});
