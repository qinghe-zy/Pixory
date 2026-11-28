import { Ionicons } from '@expo/vector-icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { PanResponder, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { AppDialog } from '../components/AppDialog';
import { GallerySkeleton } from '../components/GallerySkeleton';
import { PageStateBlock } from '../components/PageStateBlock';
import { ScreenScaffold } from '../components/ScreenScaffold';
import { SecureImage } from '../components/SecureImage';
import { QuickCreateGroupDialog, UnifiedTagPicker } from '../components/taxonomy';
import { getGroupTypeLabel } from '../constants/groups';
import { groupRepository, imageRepository, runWithDatabaseSpace, tagRepository, type GroupRecord, type ImageListItem, type PixorySpace } from '../database';
import { colors, radius, rhythm, spacing, typography } from '../design/tokens';
import { useScreenLoad } from '../hooks/useScreenLoad';
import { useToast } from '../components/AppToast';
import { emitTaxonomyChanged } from '../taxonomy';
import { mergeDelimitedDraftTagNames, normalizeDraftTagNames } from '../utils/tagDrafts';
import { formatDuration } from '../utils/formatters';
import { formatImageAssetCode } from '../utils/imageAssetCode';
import type { ImageViewerContext } from '../navigation/imageViewerContext';

interface QuickOrganizeScreenProps {
  ipId?: number;
  importBatchId?: number | null;
  space?: PixorySpace;
  onBack: () => void;
  onChanged: () => void;
  onOpenImage: (imageId: number, context: ImageViewerContext) => void;
  onOpenImageDetail?: (imageId: number, context?: ImageViewerContext) => void;
}

type LastOrganizeAction =
  | { type: 'group'; groupId: number; label: string }
  | { type: 'tags'; tags: string[]; label: string }
  | { type: 'favorite'; label: string };

export function QuickOrganizeScreen({
  ipId,
  importBatchId = null,
  space = 'normal',
  onBack,
  onChanged,
  onOpenImage,
  onOpenImageDetail,
}: QuickOrganizeScreenProps) {
  const { showToast } = useToast();
  const { data, isLoading, errorMessage, reload, setData } = useScreenLoad<{
    images: ImageListItem[];
    groups: GroupRecord[];
    groupIdsByImageId: Record<number, number[]>;
  }>(
    async () => {
      const [images, groups] = await runWithDatabaseSpace(space, (db) => Promise.all([
        imageRepository.findNeedsOrganizing(db, { ipId, importBatchId }),
        ipId != null ? groupRepository.findByIpId(db, ipId) : groupRepository.findAll(db),
      ]));
      const groupIdsByImageId = images.length > 0
        ? await runWithDatabaseSpace(space, (db) => imageRepository.findGroupIdsByImageIds(db, images.map((item) => item.id)))
        : {};
      return { images, groups, groupIdsByImageId };
    },
    [importBatchId, ipId, space],
    {
      formatError: (error) => {
        const message = error instanceof Error ? error.message : '未知错误';
        return `读取待整理队列失败：${message}`;
      },
      initialData: { images: [], groups: [], groupIdsByImageId: {} },
      deferUntilInteractions: true,
    }
  );
  const images = data?.images ?? [];
  const groups = data?.groups ?? [];
  const groupIdsByImageId = data?.groupIdsByImageId ?? {};
  const [currentIndex, setCurrentIndex] = useState(0);
  const [editedGroupIdsByImageId, setEditedGroupIdsByImageId] = useState<Record<number, number[]>>({});
  const [editedTagNamesByImageId, setEditedTagNamesByImageId] = useState<Record<number, string[]>>({});
  const [isCreateGroupVisible, setIsCreateGroupVisible] = useState(false);
  const [isMutating, setIsMutating] = useState(false);
  const isMutatingRef = useRef(false);
  const sessionRef = useRef(0);
  const current = images[currentIndex] ?? null;
  const currentImageIdRef = useRef<number | null>(null);
  currentImageIdRef.current = current?.id ?? null;
  const currentGroups = current ? groups.filter((group) => group.ipId === current.ipId) : [];
  const currentGroupIds = current
    ? editedGroupIdsByImageId[current.id] ?? groupIdsByImageId[current.id] ?? (current.groupId != null ? [current.groupId] : [])
    : [];
  const currentSelectedTagNames = current ? editedTagNamesByImageId[current.id] ?? current.tagNames : [];
  const bulkTagTargetCount = Math.min(20, Math.max(images.length - currentIndex, 0));
  const [tagInput, setTagInput] = useState('');
  const [lastAction, setLastAction] = useState<LastOrganizeAction | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ImageListItem | null>(null);

  useEffect(() => {
    sessionRef.current += 1;
    isMutatingRef.current = false;
    setIsMutating(false);
    setCurrentIndex(0);
    setEditedGroupIdsByImageId({});
    setEditedTagNamesByImageId({});
    setTagInput('');
    setLastAction(null);
    setDeleteTarget(null);
    setIsCreateGroupVisible(false);
  }, [importBatchId, ipId, space]);

  useEffect(() => {
    if (images.length === 0) {
      setCurrentIndex(0);
      return;
    }
    setCurrentIndex((index) => Math.min(index, images.length - 1));
  }, [images.length]);

  const previewPanResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gesture) => Math.abs(gesture.dx) > 28 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.2,
        onPanResponderRelease: (_, gesture) => {
          if (!current || Math.abs(gesture.dx) < 70) {
            return;
          }

          if (gesture.dx > 0) {
            setDeleteTarget(current);
          } else {
            handleNextImage();
          }
        },
      }),
    [current, currentIndex, images.length]
  );

  function handleNextImage() {
    setCurrentIndex((index) => Math.min(index + 1, Math.max(images.length - 1, 0)));
  }

  function handlePreviousImage() {
    setCurrentIndex((index) => Math.max(index - 1, 0));
  }

  function patchCurrentImage(imageId: number, patch: Partial<ImageListItem>) {
    setData((currentData) =>
      currentData
        ? {
            ...currentData,
            images: currentData.images.map((image) => (image.id === imageId ? { ...image, ...patch } : image)),
          }
        : currentData
    );
  }

  function removeImageFromQueue(imageId: number) {
    setData((currentData) =>
      currentData
        ? {
            ...currentData,
            images: currentData.images.filter((image) => image.id !== imageId),
          }
        : currentData
    );
  }

  function getViewerContext(image: ImageListItem): ImageViewerContext {
    if (importBatchId != null) {
      return { type: 'import-batch', ipId: image.ipId, importBatchId, space };
    }

    return { type: 'ip-all', ipId: image.ipId, filter: { type: 'all' }, space };
  }

  async function applyActionToImage(image: ImageListItem, action: LastOrganizeAction) {
    if (action.type === 'group') {
      await runWithDatabaseSpace(space, (db) => imageRepository.addManyToGroup(db, [image.id], action.groupId));
      emitTaxonomyChanged(space, 'groups');
      return;
    }

    if (action.type === 'tags') {
      await runWithDatabaseSpace(space, (db) => tagRepository.addTagsToImages(db, [image.id], action.tags));
      emitTaxonomyChanged(space, 'tags');
      return;
    }

    await runWithDatabaseSpace(space, (db) => imageRepository.updateFavorite(db, image.id, true));
  }

  async function handleToggleGroup(groupId: number, newlyCreatedGroup?: GroupRecord) {
    if (!current || isMutatingRef.current) {
      return;
    }

    const requestSession = sessionRef.current;
    const targetImage = current;
    const exists = currentGroupIds.includes(groupId);
    const nextGroupIds = exists
      ? currentGroupIds.filter((id) => id !== groupId)
      : [...currentGroupIds, groupId];

    const availableGroups =
      newlyCreatedGroup && !groups.some((g) => g.id === newlyCreatedGroup.id)
        ? [newlyCreatedGroup, ...groups]
        : groups;
    const group = availableGroups.find((item) => item.id === groupId);
    const nextNames = nextGroupIds
      .map((id) => availableGroups.find((g) => g.id === id)?.name)
      .filter(Boolean)
      .join('、');

    isMutatingRef.current = true;
    setIsMutating(true);
    setEditedGroupIdsByImageId((prev) => ({ ...prev, [targetImage.id]: nextGroupIds }));
    patchCurrentImage(targetImage.id, {
      groupCount: nextGroupIds.length,
      groupName: nextNames || null,
      groupId: nextGroupIds[0] ?? null,
    });

    try {
      await runWithDatabaseSpace(space, (db) =>
        exists
          ? imageRepository.removeManyFromGroup(db, [targetImage.id], groupId)
          : imageRepository.addManyToGroup(db, [targetImage.id], groupId)
      );
      if (sessionRef.current !== requestSession) {
        return;
      }
      emitTaxonomyChanged(space, 'groups');
      if (!exists) {
        setLastAction({ type: 'group', groupId, label: group ? `分组：${group.name}` : '分组操作' });
      }
      showToast(exists ? '已移出分组' : '已加入分组');
      onChanged();
    } catch (error) {
      if (sessionRef.current !== requestSession) {
        return;
      }
      showToast({
        message: error instanceof Error ? `更新分组失败：${error.message}` : '更新分组失败',
        tone: 'error',
      });
      reload();
    } finally {
      if (sessionRef.current === requestSession) {
        isMutatingRef.current = false;
        setIsMutating(false);
      }
    }
  }

  async function handleAutoSaveTags(nextTagNames: string[]) {
    if (!current || isMutatingRef.current) {
      return;
    }

    const requestSession = sessionRef.current;
    const targetImage = current;
    const tags = normalizeDraftTagNames(nextTagNames);
    if (areSameTagNames(tags, currentSelectedTagNames)) {
      return;
    }

    isMutatingRef.current = true;
    setIsMutating(true);
    setEditedTagNamesByImageId((currentTagsByImageId) => ({ ...currentTagsByImageId, [targetImage.id]: tags }));
    patchCurrentImage(targetImage.id, { tagCount: tags.length, tagNames: tags });

    try {
      await runWithDatabaseSpace(space, (db) => tagRepository.setImageTags(db, targetImage.id, tags));
      if (sessionRef.current !== requestSession) {
        return;
      }
      emitTaxonomyChanged(space, 'tags');
      if (tags.length > 0) {
        setLastAction({ type: 'tags', tags, label: `标签：${tags.join('、')}` });
      }
      if (currentImageIdRef.current === targetImage.id) {
        setTagInput('');
      }
      onChanged();
    } catch (error) {
      if (sessionRef.current !== requestSession) {
        return;
      }
      showToast({
        message: error instanceof Error ? `更新标签失败：${error.message}` : '更新标签失败',
        tone: 'error',
      });
      reload();
    } finally {
      if (sessionRef.current === requestSession) {
        isMutatingRef.current = false;
        setIsMutating(false);
      }
    }
  }

  async function handleFavorite() {
    if (!current || isMutatingRef.current) {
      return;
    }

    const requestSession = sessionRef.current;
    const targetImage = current;
    isMutatingRef.current = true;
    setIsMutating(true);
    try {
      await runWithDatabaseSpace(space, (db) => imageRepository.updateFavorite(db, targetImage.id, true));
      if (sessionRef.current !== requestSession) {
        return;
      }
      setLastAction({ type: 'favorite', label: '收藏' });
      patchCurrentImage(targetImage.id, { isFavorite: true });
      showToast('已收藏');
      onChanged();
    } catch (error) {
      if (sessionRef.current !== requestSession) {
        return;
      }
      showToast({
        message: error instanceof Error ? `收藏失败：${error.message}` : '收藏失败',
        tone: 'error',
      });
    } finally {
      if (sessionRef.current === requestSession) {
        isMutatingRef.current = false;
        setIsMutating(false);
      }
    }
  }

  async function handleRepeatLastAction() {
    if (!current || !lastAction || isMutatingRef.current) {
      return;
    }

    const requestSession = sessionRef.current;
    const targetImage = current;
    const pendingAction = lastAction;
    isMutatingRef.current = true;
    setIsMutating(true);
    try {
      await applyActionToImage(targetImage, pendingAction);
      if (sessionRef.current !== requestSession) {
        return;
      }
      if (pendingAction.type === 'group') {
        const group = groups.find((item) => item.id === pendingAction.groupId);
        const nextGroupIds = currentGroupIds.includes(pendingAction.groupId)
          ? currentGroupIds
          : [...currentGroupIds, pendingAction.groupId];
        setEditedGroupIdsByImageId((prev) => ({ ...prev, [targetImage.id]: nextGroupIds }));
        patchCurrentImage(targetImage.id, {
          groupCount: nextGroupIds.length,
          groupName: group?.name ?? targetImage.groupName,
          groupId: nextGroupIds[0] ?? pendingAction.groupId,
        });
      } else if (pendingAction.type === 'tags') {
        const nextTagNames = normalizeDraftTagNames([...targetImage.tagNames, ...pendingAction.tags]);
        setEditedTagNamesByImageId((currentTagsByImageId) => ({ ...currentTagsByImageId, [targetImage.id]: nextTagNames }));
        patchCurrentImage(targetImage.id, { tagCount: Math.max(targetImage.tagCount, nextTagNames.length), tagNames: nextTagNames });
      } else {
        patchCurrentImage(targetImage.id, { isFavorite: true });
      }
      showToast(`已沿用上一操作：${pendingAction.label}`);
      onChanged();
    } catch (error) {
      if (sessionRef.current !== requestSession) {
        return;
      }
      showToast({
        message: error instanceof Error ? `沿用操作失败：${error.message}` : '沿用操作失败',
        tone: 'error',
      });
      reload();
    } finally {
      if (sessionRef.current === requestSession) {
        isMutatingRef.current = false;
        setIsMutating(false);
      }
    }
  }

  async function handleApplyTagsToNext20() {
    if (isMutatingRef.current) {
      return;
    }
    const tags = lastAction?.type === 'tags' ? lastAction.tags : mergeDelimitedDraftTagNames(currentSelectedTagNames, tagInput);
    if (tags.length === 0 || images.length === 0) {
      showToast('请先输入或沿用一组标签');
      return;
    }

    const requestSession = sessionRef.current;
    const targets = images.slice(currentIndex, currentIndex + 20);
    isMutatingRef.current = true;
    setIsMutating(true);
    try {
      await runWithDatabaseSpace(space, (db) => tagRepository.addTagsToImages(db, targets.map((image) => image.id), tags));
      if (sessionRef.current !== requestSession) {
        return;
      }
      emitTaxonomyChanged(space, 'tags');
      setLastAction({ type: 'tags', tags, label: `标签：${tags.join('、')}` });
      setEditedTagNamesByImageId((currentTagsByImageId) => {
        const next = { ...currentTagsByImageId };
        for (const image of targets) {
          next[image.id] = normalizeDraftTagNames([...image.tagNames, ...tags]);
        }
        return next;
      });
      setTagInput('');
      setData((currentData) =>
        currentData
          ? {
              ...currentData,
              images: currentData.images.map((image) =>
                targets.some((target) => target.id === image.id)
                  ? {
                      ...image,
                      tagCount: Math.max(image.tagCount, normalizeDraftTagNames([...image.tagNames, ...tags]).length),
                      tagNames: normalizeDraftTagNames([...image.tagNames, ...tags]),
                    }
                  : image
              ),
            }
          : currentData
      );
      showToast(`已把 #${tags.join(' #')} 加到当前起 ${targets.length} 项`);
      onChanged();
    } catch (error) {
      if (sessionRef.current !== requestSession) {
        return;
      }
      showToast({
        message: error instanceof Error ? `批量加标签失败：${error.message}` : '批量加标签失败',
        tone: 'error',
      });
      reload();
    } finally {
      if (sessionRef.current === requestSession) {
        isMutatingRef.current = false;
        setIsMutating(false);
      }
    }
  }

  async function confirmDelete() {
    if (!deleteTarget || isMutatingRef.current) {
      return;
    }

    const requestSession = sessionRef.current;
    const target = deleteTarget;
    setDeleteTarget(null);
    isMutatingRef.current = true;
    setIsMutating(true);
    try {
      await runWithDatabaseSpace(space, (db) => imageRepository.softDeleteMany(db, [target.id]));
      if (sessionRef.current !== requestSession) {
        return;
      }
      emitTaxonomyChanged(space, 'all');
      removeImageFromQueue(target.id);
      showToast({
        message: '已移入回收站',
        actionLabel: '撤销',
        durationMs: 5200,
        onAction: () => {
          void (async () => {
            try {
              await runWithDatabaseSpace(space, (db) => imageRepository.restoreMany(db, [target.id]));
              emitTaxonomyChanged(space, 'all');
              onChanged();
              reload();
              showToast('已恢复');
            } catch (error) {
              showToast({
                message: error instanceof Error ? `恢复失败：${error.message}` : '恢复失败',
                tone: 'error',
              });
            }
          })();
        },
      });
      onChanged();
    } catch (error) {
      if (sessionRef.current !== requestSession) {
        return;
      }
      showToast({
        message: error instanceof Error ? `删除失败：${error.message}` : '删除失败',
        tone: 'error',
      });
      reload();
    } finally {
      if (sessionRef.current === requestSession) {
        isMutatingRef.current = false;
        setIsMutating(false);
      }
    }
  }

  return (
    <>
      <ScreenScaffold backgroundColor={colors.background.page} decorativeTitle="Queue" onBack={onBack} scrollable title="待整理">
        <PageStateBlock
        loadingComponent={<GallerySkeleton />}
          emptyDescription="还没有分组的素材都已处理完。无标签素材会在进度里单独提醒。"
          emptyIconName="checkmark-circle-outline"
          emptyTitle="整理完成"
          errorMessage={errorMessage}
          isEmpty={!isLoading && images.length === 0}
          loading={isLoading}
          loadingDescription="正在读取还没有分组的素材。"
          loadingTitle="读取待整理队列"
          onRetry={reload}
        >
          {current ? (
            <View style={styles.queue}>
              <View style={styles.queueHeader}>
                <View style={styles.counter}>
                  <Text style={styles.counterText}>{currentIndex + 1}/{images.length}</Text>
                </View>
                <Text numberOfLines={1} style={styles.headerFilename}>
                  {formatImageAssetCode(current)} · {current.originalFilename}
                </Text>
              </View>

              <Pressable
                onPress={() => {
                  const context = getViewerContext(current);
                  if (current.mediaType === 'video' && onOpenImageDetail) {
                    onOpenImageDetail(current.id, context);
                    return;
                  }
                  onOpenImage(current.id, context);
                }}
                style={styles.previewWrap}
                {...previewPanResponder.panHandlers}
              >
                {current.coverThumbnailFileUri ?? current.thumbnailFileUri ? (
                  <SecureImage contentFit="cover" space={space} style={styles.previewImage} uri={(current.coverThumbnailFileUri ?? current.thumbnailFileUri)!} />
                ) : (
                  <View style={styles.previewFallback}>
                    <Ionicons color={colors.text.secondary} name={current.mediaType === 'video' ? 'videocam-outline' : 'image-outline'} size={28} />
                  </View>
                )}
                {current.mediaType === 'video' ? (
                  <View style={styles.previewVideoBadge}>
                    <Ionicons color={colors.text.inverse} name="play" size={11} />
                    <Text style={styles.previewVideoBadgeText}>{formatDuration(current.durationMs)}</Text>
                  </View>
                ) : null}
              </Pressable>
              <View style={styles.gestureHintRow}>
                <Text style={styles.gestureHint}>左滑跳过</Text>
                <Text style={styles.gestureHint}>右滑回收站</Text>
              </View>

              {images.length > 1 ? (
                <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} style={styles.queueStrip} contentContainerStyle={styles.queueStripContent}>
                  {images.map((image, index) => {
                    const tileUri = image.coverThumbnailFileUri ?? image.thumbnailFileUri;
                    return (
                      <Pressable key={image.id} onPress={() => setCurrentIndex(index)} style={[styles.queueTile, index === currentIndex ? styles.selectedQueueTile : null]}>
                        {tileUri ? (
                          <SecureImage contentFit="cover" space={space} style={styles.queueImage} uri={tileUri} />
                        ) : (
                          <View style={styles.queueFallback}>
                            <Ionicons color={colors.text.tertiary} name={image.mediaType === 'video' ? 'videocam-outline' : 'image-outline'} size={14} />
                          </View>
                        )}
                        {image.mediaType === 'video' ? (
                          <View style={styles.queueVideoBadge}>
                            <Ionicons color={colors.text.inverse} name="play" size={9} />
                          </View>
                        ) : null}
                      </Pressable>
                    );
                  })}
                </ScrollView>
              ) : null}

              <View style={styles.continuityPanel}>
                <QueueActionButton
                  disabled={!lastAction || isMutating}
                  icon="repeat-outline"
                  label={lastAction ? `沿用 ${lastAction.label}` : '沿用上一项'}
                  onPress={handleRepeatLastAction}
                />
                <QueueActionButton
                  disabled={isMutating}
                  icon="copy-outline"
                  label={bulkTagTargetCount <= 1 ? '同标签给当前这项' : `同标签给当前起${bulkTagTargetCount}项`}
                  onPress={handleApplyTagsToNext20}
                />
              </View>

              <View style={styles.section}>
                <Text style={styles.sectionTitle}>加分组（支持多选）</Text>
                <View style={styles.groupGrid}>
                  {currentGroups.map((group) => {
                    const selected = currentGroupIds.includes(group.id);
                    return (
                      <Pressable
                        key={group.id}
                        accessibilityLabel={`分组 ${group.name}`}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        disabled={isMutating}
                        hitSlop={6}
                        onPress={() => void handleToggleGroup(group.id)}
                        style={({ pressed }) => [
                          styles.groupChip,
                          selected ? styles.groupChipSelected : null,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text numberOfLines={1} style={styles.groupName}>{group.name}</Text>
                        <Text style={styles.groupMeta}>{getGroupTypeLabel(group.type)}</Text>
                      </Pressable>
                    );
                  })}
                  <Pressable
                    accessibilityLabel="新建分组"
                    accessibilityRole="button"
                    disabled={isMutating}
                    hitSlop={6}
                    onPress={() => setIsCreateGroupVisible(true)}
                    style={({ pressed }) => [styles.groupChip, pressed && styles.pressed]}
                  >
                    <Text numberOfLines={1} style={styles.groupName}>+ 新建分组</Text>
                    <Text style={styles.groupMeta}>创建并加入</Text>
                  </Pressable>
                </View>
                {currentGroups.length === 0 ? (
                  <Text style={styles.emptyHint}>这个 IP 还没有分组，可直接点击「+ 新建分组」或先加标签。</Text>
                ) : null}
              </View>

              <View style={styles.section}>
                <Text style={styles.sectionTitle}>加标签（全局智能补全）</Text>
                <UnifiedTagPicker
                  editable={!isMutating}
                  inputValue={tagInput}
                  ipId={current.ipId}
                  onInputChange={setTagInput}
                  onSelectedTagNamesChange={(tagNames) => {
                    if (!current) {
                      return;
                    }
                    void handleAutoSaveTags(tagNames);
                  }}
                  selectedTagNames={currentSelectedTagNames}
                  space={space}
                />
              </View>

              <View style={styles.actions}>
                <QueueActionButton disabled={currentIndex === 0} icon="arrow-back-outline" label="上一项" onPress={handlePreviousImage} />
                <QueueActionButton disabled={currentIndex >= images.length - 1} icon="arrow-forward-outline" label="下一项" onPress={handleNextImage} />
                <QueueActionButton disabled={isMutating} icon="star-outline" label="收藏" onPress={handleFavorite} />
                <QueueActionButton danger disabled={isMutating} icon="trash-outline" label="回收站" onPress={() => setDeleteTarget(current)} />
              </View>
            </View>
          ) : null}
        </PageStateBlock>
      </ScreenScaffold>
      <AppDialog
        danger
        message="这条素材会进入回收站，原文件和缩略图仍保留在本地。"
        onClose={() => setDeleteTarget(null)}
        onPrimary={confirmDelete}
        primaryLabel="删除到回收站"
        space={space}
        title="确认删除"
        visible={Boolean(deleteTarget)}
      />
      <QuickCreateGroupDialog
        ipId={current?.ipId ?? ipId ?? null}
        onClose={() => setIsCreateGroupVisible(false)}
        onCreated={(created) => {
          setData((prev) => (prev ? { ...prev, groups: [created, ...prev.groups] } : prev));
          if (current) {
            void handleToggleGroup(created.id, created);
          }
        }}
        space={space}
        visible={isCreateGroupVisible}
      />
    </>
  );
}

function QueueActionButton({
  danger,
  disabled,
  icon,
  label,
  onPress,
}: {
  danger?: boolean;
  disabled?: boolean;
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.actionCard, danger && styles.dangerActionCard, disabled && styles.disabledAction, pressed && !disabled && styles.pressed]}>
      <Ionicons color={danger ? colors.semantic.danger : colors.primary.active} name={icon} size={18} />
      <Text ellipsizeMode="tail" numberOfLines={2} style={[styles.actionText, danger && styles.dangerActionText]}>{label}</Text>
    </Pressable>
  );
}

function areSameTagNames(left: string[], right: string[]): boolean {
  if (left.length !== right.length) {
    return false;
  }

  const rightKeys = new Set(right.map((tagName) => tagName.toLowerCase()));
  return left.every((tagName) => rightKeys.has(tagName.toLowerCase()));
}

const styles = StyleSheet.create({
  queue: {
    gap: rhythm.listCardGap,
  },
  queueHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: rhythm.cardContentGap,
  },
  counter: {
    backgroundColor: colors.background.input,
    borderColor: colors.border.subtle,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1],
  },
  counterText: {
    ...typography.textStyles.caption,
    color: colors.primary.active,
    fontWeight: '600',
  },
  headerFilename: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    flex: 1,
    minWidth: 0,
  },
  previewWrap: {
    aspectRatio: 1.08,
    backgroundColor: colors.background.empty,
    borderRadius: radius.xl,
    maxHeight: 332,
    overflow: 'hidden',
  },
  previewImage: {
    height: '100%',
    width: '100%',
  },
  previewFallback: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  previewVideoBadge: {
    alignItems: 'center',
    backgroundColor: 'rgba(30, 38, 29, 0.72)',
    borderRadius: radius.pill,
    bottom: spacing[3],
    flexDirection: 'row',
    gap: spacing[1],
    minHeight: 24,
    paddingHorizontal: spacing[2],
    position: 'absolute',
    right: spacing[3],
  },
  previewVideoBadgeText: {
    ...typography.textStyles.micro,
    color: colors.text.inverse,
    fontWeight: '700',
  },
  gestureHintRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: rhythm.microGap,
    paddingHorizontal: spacing[1],
  },
  gestureHint: {
    ...typography.textStyles.micro,
    color: colors.text.tertiary,
  },
  queueStrip: {
    marginHorizontal: -spacing[1],
  },
  queueStripContent: {
    gap: rhythm.compactGridGap,
    paddingHorizontal: spacing[1],
  },
  queueTile: {
    aspectRatio: 1,
    backgroundColor: colors.background.empty,
    borderColor: colors.border.subtle,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    width: 58,
    overflow: 'hidden',
  },
  selectedQueueTile: {
    borderColor: colors.primary.default,
    borderWidth: 2,
  },
  queueImage: {
    height: '100%',
    width: '100%',
  },
  queueFallback: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  queueVideoBadge: {
    alignItems: 'center',
    backgroundColor: 'rgba(30, 38, 29, 0.72)',
    borderRadius: radius.pill,
    bottom: spacing[1],
    height: 16,
    justifyContent: 'center',
    position: 'absolute',
    right: spacing[1],
    width: 16,
  },
  continuityPanel: {
    flexDirection: 'row',
    gap: rhythm.cardContentGap,
  },
  section: {
    gap: rhythm.listCardGap,
  },
  sectionTitle: {
    ...typography.textStyles.sectionTitle,
  },
  groupGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: rhythm.compactGridGap,
  },
  groupChip: {
    backgroundColor: colors.background.surface,
    borderColor: colors.border.subtle,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    gap: rhythm.microGap,
    minHeight: 48,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
    width: '48.6%',
  },
  groupChipSelected: {
    backgroundColor: colors.primary.weak,
    borderColor: colors.primary.hover,
  },
  groupName: {
    ...typography.textStyles.caption,
    color: colors.text.title,
    fontWeight: '700',
  },
  groupMeta: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: rhythm.listCardGap,
  },
  actionCard: {
    alignItems: 'center',
    backgroundColor: colors.background.surface,
    borderColor: colors.border.subtle,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: rhythm.cardContentGap,
    justifyContent: 'center',
    minHeight: 46,
    paddingHorizontal: spacing[2],
    width: '48%',
  },
  dangerActionCard: {
    backgroundColor: colors.semantic.dangerBackground,
  },
  actionText: {
    ...typography.textStyles.caption,
    color: colors.primary.active,
    flexShrink: 1,
    fontWeight: '600',
    minWidth: 0,
  },
  dangerActionText: {
    color: colors.semantic.danger,
  },
  disabledAction: {
    opacity: 0.45,
  },
  emptyHint: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  pressed: {
    opacity: 0.78,
  },
});
