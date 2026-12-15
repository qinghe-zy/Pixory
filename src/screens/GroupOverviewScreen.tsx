import { Ionicons, MaterialIcons } from '@expo/vector-icons';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  LayoutAnimation,
  Platform,
  Pressable,
  SectionList,
  StatusBar,
  StyleSheet,
  Text,
  View,
  type SectionListData,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppActionSheet } from '../components/AppActionSheet';
import { AppDialog } from '../components/AppDialog';
import {
  GlassPanelSurface,
  GlassPillOverlay,
  glassPillStyles,
  glassSurfaceColors,
  glassTypographyShadow,
} from '../components/GlassPillSurface';
import { GroupRenameDialog } from '../components/GroupRenameDialog';
import { ImmersiveGroupCoverCard } from '../components/ImmersiveGroupCoverCard';
import {
  ImmersiveBottomGlassEdge,
  ImmersiveGlassIconButton,
  ImmersiveIpStickyHeader,
  ImmersivePageBackdrop,
} from '../components/ImmersiveIpGalleryChrome';
import { GroupCategoryManagerSheet } from '../components/taxonomy';
import { ListSkeleton } from '../components/ListSkeleton';
import { PageStateBlock } from '../components/PageStateBlock';
import { PersonalStealthCurtain } from '../components/PersonalStealthCurtain';
import { commonButtonCopy, commonEmptyStateCopy } from '../constants/copy';
import { resolvePersonalCoverBlurRadius } from '../constants/privacy';
import {
  groupRepository,
  ipRepository,
  runWithDatabaseSpace,
  type GroupListItem,
  type IpCoverContext,
  type IpRecord,
  type PixorySpace,
} from '../database';
import { layout, radius, spacing, typography } from '../design/tokens';
import { useIpImmersiveBackdrop } from '../hooks/useIpImmersiveBackdrop';
import { usePagedScreenLoad } from '../hooks/usePagedScreenLoad';
import { useOrganizeGroupLayoutPreference } from '../services/aiChatPreferences';
import { buildGroupCategorySections, emitTaxonomyChanged, subscribeTaxonomyChanged } from '../taxonomy';
import { useToast } from '../components/AppToast';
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

interface SingleIpGroupRow {
  key: string;
  items: GroupListItem[];
}

interface SingleIpGroupSection {
  value: string;
  label: string;
  totalCount: number;
  data: SingleIpGroupRow[];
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
  const insets = useSafeAreaInsets();
  const statusBarHeight = Platform.OS === 'android'
    ? Math.max(StatusBar.currentHeight ?? 0, insets.top)
    : insets.top;
  const [groupLayout, setGroupLayout] = useOrganizeGroupLayoutPreference(space);
  const [actionGroup, setActionGroup] = useState<GroupListItem | null>(null);
  const [deleteGroup, setDeleteGroup] = useState<GroupListItem | null>(null);
  const [renameGroup, setRenameGroup] = useState<GroupListItem | null>(null);
  const [isCategoryManagerOpen, setIsCategoryManagerOpen] = useState(false);

  const {
    items: groups,
    meta: headerMeta,
    isLoading,
    isLoadingMore,
    errorMessage,
    loadMore,
    reload,
    setData,
  } = usePagedScreenLoad<GroupListItem, { ip: IpRecord | null; ipCover: IpCoverContext | null }>(
    async (offset) => runWithDatabaseSpace(space, async (db) => {
      const [nextIp, nextCover, page] = await Promise.all([
        offset === 0 ? ipRepository.findById(db, ipId) : Promise.resolve(undefined),
        offset === 0 ? ipRepository.findCoverContextById(db, ipId) : Promise.resolve(undefined),
        groupRepository.findOverviewPage(db, { ipId, limit: GROUP_PAGE_SIZE, offset }),
      ]);
      return {
        items: page.items,
        hasMore: page.hasMore,
        meta: offset === 0 ? { ip: nextIp ?? null, ipCover: nextCover ?? null } : undefined,
      };
    }),
    {
      requestKey: JSON.stringify(['GroupOverviewScreen:groups', space, ipId, refreshToken]),
      getItemKey: (group) => group.id,
      initialMeta: { ip: null, ipCover: null },
      formatError: (error) => {
        const message = error instanceof Error ? error.message : '未知错误';
        return `读取分组失败：${message}`;
      },
      onLoadMoreError: (error) => {
        showToast(error instanceof Error ? `加载更多分组失败：${error.message}` : '加载更多分组失败');
      },
    }
  );

  const ip = headerMeta.ip;
  const { coverUri: backdropCoverUri, theme: backdropTheme } = useIpImmersiveBackdrop(
    headerMeta.ipCover,
    space,
  );

  useEffect(() => {
    return subscribeTaxonomyChanged(space, (domain) => {
      if (domain === 'groups' || domain === 'all') {
        reload();
      }
    });
  }, [reload, space]);

  const handleToggleLayout = useCallback(() => {
    setGroupLayout(groupLayout === 'poster' ? 'wide' : 'poster');
  }, [groupLayout, setGroupLayout]);

  const rightSlot = useMemo(
    () => (
      <View style={styles.headerActionGroup}>
        <ImmersiveGlassIconButton
          accessibilityLabel={groupLayout === 'poster' ? '切换为宽幅电影流' : '切换为双列大画报'}
          compact
          onPress={handleToggleLayout}
        >
          <Ionicons
            color={glassSurfaceColors.idleIcon}
            name={groupLayout === 'poster' ? 'albums-outline' : 'grid-outline'}
            size={15}
          />
        </ImmersiveGlassIconButton>
        <ImmersiveGlassIconButton
          accessibilityLabel="管理分组分类"
          compact
          onPress={() => setIsCategoryManagerOpen(true)}
        >
          <Ionicons color={glassSurfaceColors.idleIcon} name="options-outline" size={16} />
        </ImmersiveGlassIconButton>
        <ImmersiveGlassIconButton
          accessibilityLabel="新建分组"
          compact
          onPress={onCreateGroup}
        >
          <Ionicons color={glassSurfaceColors.idleIcon} name="add" size={18} />
        </ImmersiveGlassIconButton>
      </View>
    ),
    [groupLayout, handleToggleLayout, onCreateGroup],
  );

  const groupCoverBlurRadius =
    space === 'personal' && (ip?.coverBlurEnabled ?? true)
      ? resolvePersonalCoverBlurRadius(ip?.coverBlurRadius)
      : undefined;

  const groupedSections = useMemo<SingleIpGroupSection[]>(() => {
    const pairIntoTwoCols = groupLayout === 'poster';
    return buildGroupCategorySections(groups).map((section) => {
      const rows: SingleIpGroupRow[] = [];
      if (pairIntoTwoCols) {
        for (let i = 0; i < section.items.length; i += 2) {
          const slice = section.items.slice(i, i + 2);
          rows.push({
            key: `pair-${slice.map((item) => item.id).join('-')}`,
            items: slice,
          });
        }
      } else {
        for (const item of section.items) {
          rows.push({
            key: `single-${item.id}`,
            items: [item],
          });
        }
      }
      return {
        value: section.key,
        label: section.label,
        totalCount: section.items.length,
        data: rows,
      };
    });
  }, [groupLayout, groups]);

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

  const renderSectionHeader = useCallback(
    ({ section }: { section: SectionListData<SingleIpGroupRow, SingleIpGroupSection> }) => (
      <View style={styles.sectionHeader}>
        <Text style={[styles.sectionLabel, glassTypographyShadow]}>{section.label}</Text>
        <View style={[styles.sectionCountPill, glassPillStyles.idlePill]}>
          <GlassPillOverlay />
          <Text style={styles.sectionCountText}>{section.totalCount}</Text>
        </View>
      </View>
    ),
    [],
  );

  const renderRow = useCallback(
    ({ item: row }: { item: SingleIpGroupRow }) => {
      if (groupLayout === 'wide') {
        const group = row.items[0];
        if (!group) return null;
        return (
          <ImmersiveGroupCoverCard
            accentColor={backdropTheme.accentColor}
            blurRadius={groupCoverBlurRadius}
            group={group}
            layoutVariant="wide"
            onOpenMenu={() => setActionGroup(group)}
            onPress={() => onOpenGroup(group.id)}
            space={space}
          />
        );
      }

      return (
        <View style={styles.posterRow}>
          {row.items.map((group) => (
            <View key={group.id} style={styles.posterCell}>
              <ImmersiveGroupCoverCard
                accentColor={backdropTheme.accentColor}
                blurRadius={groupCoverBlurRadius}
                group={group}
                layoutVariant="poster"
                onOpenMenu={() => setActionGroup(group)}
                onPress={() => onOpenGroup(group.id)}
                space={space}
              />
            </View>
          ))}
          {row.items.length === 1 ? <View style={styles.posterCell} /> : null}
        </View>
      );
    },
    [backdropTheme.accentColor, groupCoverBlurRadius, groupLayout, onOpenGroup, space],
  );

  return (
    <View style={styles.screenRoot}>
      <ImmersivePageBackdrop
        coverBlurRadius={groupCoverBlurRadius}
        coverUri={backdropCoverUri}
        space={space}
        theme={backdropTheme}
      />

      <ImmersiveIpStickyHeader
        count={groups.length}
        onBack={onBack}
        rightActions={rightSlot}
        showBackButton
        staticFallback
        theme={backdropTheme}
        title={ip ? `${ip.name} · 分组` : '全部分组'}
      />

      <View style={styles.body}>
        <PageStateBlock
          emptyActionLabel={commonButtonCopy.createGroup}
          emptyDescription="创建分组后，可以按季节/时段、场景/构图和用途/渠道整理素材。"
          emptyIconName="folder-open-outline"
          emptyTitle={commonEmptyStateCopy.noGroupsTitle}
          errorMessage={errorMessage}
          isEmpty={false}
          loading={isLoading}
          loadingComponent={
            <View style={styles.loadingWrap}>
              <ListSkeleton
                active
                showHeader={false}
                tone="glass"
                variant={groupLayout}
              />
            </View>
          }
          loadingDescription="本地分组总览读取完成后，这里会展示当前 IP 下的全部分组。"
          loadingTitle="正在读取分组"
          onEmptyAction={onCreateGroup}
          onRetry={reload}
        >
          {!isLoading && groups.length === 0 ? (
            <View style={[styles.emptyWrap, { paddingTop: Math.max(spacing[8], statusBarHeight) }]}>
              <GlassPanelSurface panelRadius={radius.lg} style={styles.emptyGlassPanel}>
                <MaterialIcons color={glassSurfaceColors.idleIcon} name="folder-open" size={34} />
                <Text style={[styles.emptyTitle, glassTypographyShadow]}>
                  {commonEmptyStateCopy.noGroupsTitle}
                </Text>
                <Text style={styles.emptyDesc}>
                  创建分组后，可以按季节/时段、场景/构图和用途/渠道整理素材。
                </Text>
                <Pressable
                  accessibilityLabel={commonButtonCopy.createGroup}
                  accessibilityRole="button"
                  onPress={onCreateGroup}
                  style={({ pressed }) => [styles.emptyActionBtn, glassPillStyles.activePill, pressed && styles.pressed]}
                >
                  <Text style={styles.emptyActionText}>{commonButtonCopy.createGroup}</Text>
                </Pressable>
              </GlassPanelSurface>
            </View>
          ) : (
            <SectionList
              contentContainerStyle={[
                styles.list,
                { paddingBottom: Math.max(insets.bottom, spacing[6]) + spacing[6] },
              ]}
              keyExtractor={(row) => row.key}
              ListFooterComponent={
                isLoadingMore ? (
                  <ActivityIndicator color={glassSurfaceColors.idleText} style={styles.loadingMore} />
                ) : null
              }
              onEndReached={loadMore}
              onEndReachedThreshold={0.5}
              renderItem={renderRow}
              renderSectionHeader={renderSectionHeader}
              sections={groupedSections}
              showsVerticalScrollIndicator={false}
              style={styles.listViewport}
            />
          )}
        </PageStateBlock>
      </View>

      <ImmersiveBottomGlassEdge theme={backdropTheme} />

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
    </View>
  );
}

const styles = StyleSheet.create({
  screenRoot: {
    flex: 1,
    position: 'relative',
  },
  body: {
    flex: 1,
  },
  headerActionGroup: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[1.5],
  },
  pressed: {
    opacity: 0.8,
  },
  list: {
    gap: spacing[3],
    paddingHorizontal: layout.pagePaddingHorizontal,
    paddingTop: spacing[3],
  },
  listViewport: {
    flex: 1,
  },
  loadingMore: {
    marginVertical: spacing[4],
  },
  sectionHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    paddingBottom: spacing[1],
    paddingTop: spacing[2],
  },
  sectionLabel: {
    color: glassSurfaceColors.idleText,
    fontFamily: typography.family.base,
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  sectionCountPill: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing[2],
    paddingVertical: 2,
  },
  sectionCountText: {
    color: glassSurfaceColors.idleText,
    fontFamily: typography.family.mono,
    fontSize: 10,
    fontWeight: '600',
  },
  posterRow: {
    flexDirection: 'row',
    gap: spacing[3],
    width: '100%',
  },
  posterCell: {
    flex: 1,
    minWidth: 0,
  },
  loadingWrap: {
    flex: 1,
    paddingHorizontal: layout.pagePaddingHorizontal,
  },
  emptyWrap: {
    paddingHorizontal: layout.pagePaddingHorizontal,
  },
  emptyGlassPanel: {
    alignItems: 'center',
    gap: spacing[2],
    paddingHorizontal: spacing[5],
    paddingVertical: spacing[7],
  },
  emptyTitle: {
    color: glassSurfaceColors.idleText,
    fontFamily: typography.family.base,
    fontSize: 16,
    fontWeight: '600',
  },
  emptyDesc: {
    color: glassSurfaceColors.idleSubtext,
    fontFamily: typography.family.base,
    fontSize: 12.5,
    lineHeight: 19,
    textAlign: 'center',
  },
  emptyActionBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing[2],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
  },
  emptyActionText: {
    color: glassSurfaceColors.activeText,
    fontFamily: typography.family.base,
    fontSize: 12.5,
    fontWeight: '600',
  },
});
