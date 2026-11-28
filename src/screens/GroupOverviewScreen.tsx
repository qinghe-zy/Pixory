import { Ionicons, MaterialIcons } from '@expo/vector-icons';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, LayoutAnimation, Pressable, SectionList, StyleSheet, Text, View } from 'react-native';

import { AppActionSheet } from '../components/AppActionSheet';
import { AppDialog } from '../components/AppDialog';
import { ContentCard } from '../components/ContentCard';
import { GroupRenameDialog } from '../components/GroupRenameDialog';
import { GroupCategoryManagerSheet } from '../components/taxonomy';
import { PageStateBlock } from '../components/PageStateBlock';
import { PersonalStealthCurtain } from '../components/PersonalStealthCurtain';
import { ScreenScaffold } from '../components/ScreenScaffold';
import { SectionHeader } from '../components/SectionHeader';
import { MediaCountMeta } from '../components/MediaCountMeta';
import { SecureImage } from '../components/SecureImage';
import { commonButtonCopy, commonEmptyStateCopy } from '../constants/copy';
import { getGroupTypeLabel } from '../constants/groups';
import { resolvePersonalCoverBlurRadius } from '../constants/privacy';
import { groupRepository, ipRepository, runWithDatabaseSpace, type GroupListItem, type IpRecord, type PixorySpace } from '../database';
import { colors, componentTokens, radius, rhythm, shadows, spacing, typography } from '../design/tokens';
import { usePagedScreenLoad } from '../hooks/usePagedScreenLoad';
import { buildGroupCategorySections, emitTaxonomyChanged, subscribeTaxonomyChanged } from '../taxonomy';
import { useToast } from '../components/AppToast';
import { BlurView } from 'expo-blur';
import { LiquidGlassBezel } from '../components/LiquidGlassBezel';
import { formatDate } from '../utils/formatters';
import { getGroupedItemMoveBoundaries, moveGroupedItem } from '../utils/reorderUtils';

interface GroupOverviewScreenProps {
  ipId: number;
  space?: PixorySpace;
  refreshToken: number;
  onBack: () => void;
  onCreateGroup: () => void;
  onEditGroup: (groupId: number) => void;
  onOpenCoverPicker: (groupId: number) => void;
  onOpenGroup: (groupId: number) => void;
}

const GROUP_PAGE_SIZE = 30;

export function GroupOverviewScreen({
  ipId,
  space = 'normal',
  refreshToken,
  onBack,
  onCreateGroup,
  onEditGroup,
  onOpenCoverPicker,
  onOpenGroup,
}: GroupOverviewScreenProps) {
  const { showToast } = useToast();
  const [actionGroup, setActionGroup] = useState<GroupListItem | null>(null);
  const [deleteGroup, setDeleteGroup] = useState<GroupListItem | null>(null);
  const [renameGroup, setRenameGroup] = useState<GroupListItem | null>(null);
  const [isCategoryManagerOpen, setIsCategoryManagerOpen] = useState(false);
  const {
    items: groups,
    meta: ip,
    isLoading,
    isLoadingMore,
    errorMessage,
    loadMore,
    reload,
    setData,
  } = usePagedScreenLoad<GroupListItem, IpRecord | null>(
    async (offset) => runWithDatabaseSpace(space, async (db) => {
      const [nextIp, page] = await Promise.all([
        offset === 0 ? ipRepository.findById(db, ipId) : Promise.resolve(undefined),
        groupRepository.findOverviewPage(db, { ipId, limit: GROUP_PAGE_SIZE, offset }),
      ]);
      return { items: page.items, hasMore: page.hasMore, meta: nextIp };
    }),
    {
      requestKey: JSON.stringify(['GroupOverviewScreen:groups', space, ipId, refreshToken]),
      getItemKey: (group) => group.id,
      initialMeta: null,
      formatError: (error) => {
        const message = error instanceof Error ? error.message : '未知错误';
        return `读取分组失败：${message}`;
      },
      onLoadMoreError: (error) => {
        showToast(error instanceof Error ? `加载更多分组失败：${error.message}` : '加载更多分组失败');
      },
    }
  );

  useEffect(() => {
    return subscribeTaxonomyChanged(space, (domain) => {
      if (domain === 'groups' || domain === 'all') {
        reload();
      }
    });
  }, [reload, space]);

  const rightSlot = useMemo(
    () => (
      <View style={styles.headerActionGroup}>
        <View style={styles.headerActionWrapper}>
          <Pressable
            accessibilityLabel="管理分组分类"
            accessibilityRole="button"
            onPress={() => setIsCategoryManagerOpen(true)}
            style={({ pressed }) => [styles.headerAction, pressed && styles.pressed]}
          >
            <BlurView intensity={50} style={styles.headerActionBlur} tint="light">
              <LiquidGlassBezel radius={componentTokens.iconButton.radius} />
              <Ionicons color={colors.text.title} name="options-outline" size={18} />
            </BlurView>
          </Pressable>
        </View>
        <View style={styles.headerActionWrapper}>
          <Pressable
            accessibilityLabel="新建分组"
            accessibilityRole="button"
            onPress={onCreateGroup}
            style={({ pressed }) => [styles.headerAction, pressed && styles.pressed]}
          >
            <BlurView intensity={50} style={styles.headerActionBlur} tint="light">
              <LiquidGlassBezel radius={componentTokens.iconButton.radius} />
              <Ionicons color={colors.primary.default} name="add" size={20} />
            </BlurView>
          </Pressable>
        </View>
      </View>
    ),
    [onCreateGroup]
  );

  const groupCoverBlurRadius = space === 'personal' && (ip?.coverBlurEnabled ?? true) ? resolvePersonalCoverBlurRadius(ip?.coverBlurRadius) : undefined;
  const groupedSections = useMemo(
    () =>
      buildGroupCategorySections(groups).map((section) => ({
        value: section.key,
        label: section.label,
        data: section.items,
      })),
    [groups]
  );

  function confirmDeleteGroup() {
    if (!deleteGroup) {
      return;
    }

    const group = deleteGroup;
    setDeleteGroup(null);
    void (async () => {
      try {
        const deletedCount = await runWithDatabaseSpace(space, (db) => groupRepository.deleteById(db, group.id));
        if (deletedCount === 0) {
          throw new Error('没有找到这个分组。');
        }
        emitTaxonomyChanged(space, 'groups');
        showToast('已删除分组');
      } catch (error) {
        showToast(error instanceof Error ? `删除分组失败：${error.message}` : '删除分组失败');
      }
    })();
  }

  const { canMoveUp: canGroupMoveUp, canMoveDown: canGroupMoveDown } = useMemo(() => {
    return getGroupedItemMoveBoundaries(groups, actionGroup);
  }, [groups, actionGroup]);

  const handleMoveGroupUp = useCallback((targetGroup: GroupListItem) => {
    const result = moveGroupedItem(groups, targetGroup.id, 'up');
    if (!result) return;

    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setData((prev) => ({ ...prev, items: result.nextItems }));

    void runWithDatabaseSpace(space, (db) => groupRepository.updateSortOrders(db, result.updates)).catch((err) => {
      console.warn('Move group up failed.', err);
      showToast('调整排序失败');
      reload();
    });
  }, [groups, space, setData, showToast, reload]);

  const handleMoveGroupDown = useCallback((targetGroup: GroupListItem) => {
    const result = moveGroupedItem(groups, targetGroup.id, 'down');
    if (!result) return;

    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setData((prev) => ({ ...prev, items: result.nextItems }));
    if (result.unpinned) {
      showToast('已取消置顶并下移');
    }

    void runWithDatabaseSpace(space, (db) => groupRepository.updateSortOrders(db, result.updates)).catch((err) => {
      console.warn('Move group down failed.', err);
      showToast('调整排序失败');
      reload();
    });
  }, [groups, space, setData, showToast, reload]);

  return (
    <>
    <ScreenScaffold backgroundColor={colors.background.page} onBack={onBack} rightAction={rightSlot} title="分组">
      {ip ? <Text style={styles.subhead}>{ip.name}</Text> : null}

      <PageStateBlock
        emptyActionLabel={commonButtonCopy.createGroup}
        emptyDescription="创建分组后，可以按季节/时段、场景/构图和用途/渠道整理素材。"
        emptyIconName="folder-open-outline"
        emptyTitle={commonEmptyStateCopy.noGroupsTitle}
        errorMessage={errorMessage}
        isEmpty={!isLoading && groups.length === 0}
        loading={isLoading}
        loadingDescription="本地分组总览读取完成后，这里会展示当前 IP 下的全部分组。"
        loadingTitle="正在读取分组"
        onEmptyAction={onCreateGroup}
        onRetry={reload}
      >
        <SectionList
          contentContainerStyle={styles.list}
          sections={groupedSections}
          keyExtractor={(group) => String(group.id)}
          ListFooterComponent={isLoadingMore ? <ActivityIndicator color={colors.primary.default} style={styles.loadingMore} /> : null}
          onEndReached={loadMore}
          onEndReachedThreshold={0.5}
          renderSectionHeader={({ section }) => <SectionHeader title={section.label} />}
          renderItem={({ item: group }) => (
            <View style={styles.groupCardWrapper}>
              <Pressable onLongPress={() => setActionGroup(group)} onPress={() => onOpenGroup(group.id)} style={({ pressed }) => [styles.groupCardFloating, pressed && styles.pressed]}>
                <View style={styles.groupCardInner}>
                  {group.isPinned && (
                    <View style={styles.pinBadge}>
                      <MaterialIcons name="push-pin" size={12} color="#747878" />
                    </View>
                  )}
                  <View style={styles.coverWrap}>
                    {group.coverThumbnailFileUri ? <SecureImage blurRadius={groupCoverBlurRadius} contentFit="cover" space={space} style={styles.coverImage} uri={group.coverThumbnailFileUri} /> : <View style={styles.coverEmpty}><Ionicons color={colors.primary.default} name="images-outline" size={26} /><Text style={styles.coverLabel}>{getGroupTypeLabel(group.type)}</Text></View>}
                  </View>
                  <View style={styles.groupBody}>
                    <View style={styles.groupHeader}><Text numberOfLines={1} style={styles.groupName}>{group.name}</Text><Text style={styles.groupType}>{getGroupTypeLabel(group.type)}</Text></View>
                    <Text numberOfLines={1} style={styles.groupDescription}>{group.description || '还没有分组说明'}</Text>
                    <View style={styles.metaRow}>
                      <MediaCountMeta
                        color={colors.text.secondary}
                        groupGap={spacing[2]}
                        iconSize={13}
                        imageCount={group.imageCount}
                        itemGap={spacing[1]}
                        textStyle={styles.metaText}
                        videoCount={group.videoCount}
                      />
                      <Text numberOfLines={1} style={styles.metaText}>{formatDate(group.recentUpdatedAt)}</Text>
                    </View>
                  </View>
                </View>
              </Pressable>
            </View>
          )}
          showsVerticalScrollIndicator={false}
          style={styles.listViewport}
        />
      </PageStateBlock>
    </ScreenScaffold>
    <AppActionSheet
      items={actionGroup ? [
        { key: 'view', label: '查看素材', icon: 'images-outline', onPress: () => onOpenGroup(actionGroup.id) },
        {
          key: 'move-up',
          label: '上移',
          icon: 'arrow-up-outline',
          disabled: !canGroupMoveUp,
          onPress: () => handleMoveGroupUp(actionGroup),
        },
        {
          key: 'move-down',
          label: '下移',
          icon: 'arrow-down-outline',
          disabled: !canGroupMoveDown,
          onPress: () => handleMoveGroupDown(actionGroup),
        },
        { key: 'cover', label: actionGroup.coverSource === 'custom' ? '更换封面' : '选择封面', icon: 'image-outline', onPress: () => onOpenCoverPicker(actionGroup.id) },
        { key: 'rename', label: '重命名', icon: 'text-outline', onPress: () => setRenameGroup(actionGroup) },
        { key: 'edit', label: '编辑分组', icon: 'create-outline', onPress: () => onEditGroup(actionGroup.id) },
        {
          key: 'pin',
          label: actionGroup.isPinned ? '取消置顶' : '置顶分组',
          icon: 'pin-outline',
          onPress: () => {
            const target = actionGroup;
            void (async () => {
              try {
                await runWithDatabaseSpace(space, (db) => groupRepository.updatePinned(db, target.id, !target.isPinned));
                emitTaxonomyChanged(space, 'groups');
                showToast(target.isPinned ? '已取消置顶' : '已置顶');
              } catch (error) {
                showToast(error instanceof Error ? `置顶操作失败：${error.message}` : '置顶操作失败');
              }
            })();
          },
        },
        { key: 'delete', label: '删除分组', icon: 'trash-outline', danger: true, onPress: () => setDeleteGroup(actionGroup) },
      ] : []}
      message="删除分组不会删除素材，素材会保留在当前 IP 中。"
      onClose={() => setActionGroup(null)}
      space={space}
      title={actionGroup?.name ?? '分组操作'}
      visible={Boolean(actionGroup)}
    />
    <GroupRenameDialog
      group={renameGroup}
      onClose={() => setRenameGroup(null)}
      onRenamed={() => {}}
      space={space}
      visible={Boolean(renameGroup)}
    />
    <AppDialog
      danger
      message={deleteGroup ? `删除「${deleteGroup.name}」后，分组内素材会保留并移动到未分组。` : ''}
      onClose={() => setDeleteGroup(null)}
      onPrimary={confirmDeleteGroup}
      primaryLabel="确认删除"
      space={space}
      title="删除分组"
      visible={Boolean(deleteGroup)}
    />
    <GroupCategoryManagerSheet
      onChanged={(msg) => {
        showToast(msg);
      }}
      onClose={() => setIsCategoryManagerOpen(false)}
      space={space}
      visible={isCategoryManagerOpen}
    />
    <PersonalStealthCurtain space={space} />
    </>
  );
}

const styles = StyleSheet.create({
  headerActionGroup: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
  },
  headerActionWrapper: {
    ...shadows.sm,
    shadowColor: '#3A2E1D',
    shadowOpacity: 0.15,
    borderRadius: componentTokens.iconButton.radius,
  },
  headerAction: {
    borderRadius: componentTokens.iconButton.radius,
    height: componentTokens.iconButton.size,
    width: componentTokens.iconButton.size,
  },
  headerActionBlur: {
    alignItems: 'center',
    borderRadius: componentTokens.iconButton.radius,
    flex: 1,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  pressed: {
    opacity: 0.8,
  },
  subhead: {
    ...typography.textStyles.caption,
    color: colors.text.body,
  },
  list: {
    gap: rhythm.entryCardGap,
    paddingBottom: spacing[6],
    paddingTop: spacing[4],
  },
  listViewport: {
    flex: 1,
  },
  loadingMore: {
    marginVertical: spacing[4],
  },
  sectionBlock: {
    gap: rhythm.listCardGap,
  },
  groupCardWrapper: {
    paddingBottom: rhythm.microGap,
  },
  groupCardFloating: {
    backgroundColor: colors.background.elevated,
    borderColor: colors.border.default,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    ...shadows.sm,
  },
  pinBadge: {
    position: 'absolute',
    top: 8,
    right: 8,
    backgroundColor: 'rgba(255,255,255,0.9)',
    borderRadius: 12,
    width: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
    elevation: 2,
  },
  groupCardInner: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: rhythm.listCardGap,
    minHeight: 98,
    padding: spacing[3],
  },
  coverWrap: {
    backgroundColor: colors.background.empty,
    borderRadius: radius.md,
    flexShrink: 0,
    height: 78,
    overflow: 'hidden',
    width: 112,
  },
  coverImage: {
    height: '100%',
    width: '100%',
  },
  coverEmpty: {
    alignItems: 'center',
    gap: rhythm.cardContentGap,
    height: '100%',
    justifyContent: 'center',
    padding: spacing[3],
  },
  coverLabel: {
    ...typography.textStyles.caption,
    color: colors.text.body,
  },
  groupBody: {
    flex: 1,
    gap: rhythm.cardContentGap,
    minWidth: 0,
  },
  groupHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: rhythm.cardContentGap,
    justifyContent: 'space-between',
  },
  groupName: {
    ...typography.textStyles.bodyStrong,
    flex: 1,
  },
  groupType: {
    ...typography.textStyles.micro,
    backgroundColor: colors.background.tag,
    borderRadius: radius.sm,
    color: colors.primary.default,
    overflow: 'hidden',
    paddingHorizontal: spacing[2],
    paddingVertical: spacing[1],
  },
  groupDescription: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: rhythm.compactGridGap,
    rowGap: 2,
  },
  metaText: {
    ...typography.textStyles.caption,
    lineHeight: 15,
    flexShrink: 0,
  },
});
