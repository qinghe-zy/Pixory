import { Ionicons, MaterialIcons } from '@expo/vector-icons';
import type { ReactNode } from 'react';
import { memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  LayoutAnimation,
  Platform,
  Pressable,
  SectionList,
  StatusBar,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
  type SectionListData,
} from 'react-native';
import Animated, { Extrapolation, interpolate, runOnJS, useAnimatedStyle, useSharedValue, useAnimatedScrollHandler } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

interface GroupSectionRow {
  key: string;
  items: GlobalGroupListItem[];
}

interface GroupSection {
  value: string;
  label: string;
  totalCount: number;
  description?: string;
  data: GroupSectionRow[];
}

const AnimatedSectionList = Animated.createAnimatedComponent(SectionList<GroupSectionRow, GroupSection>);

import { AnchoredContextMenu } from '../components/AnchoredContextMenu';
import { AppDialog } from '../components/AppDialog';
import { FloatingFooterContext } from '../components/AppScreen';
import {
  GlassPanelSurface,
  GlassPillOverlay,
  glassPillStyles,
  glassSurfaceColors,
  glassTypographyShadow,
} from '../components/GlassPillSurface';
import { ImmersiveGroupCoverCard } from '../components/ImmersiveGroupCoverCard';
import {
  ImmersiveBottomGlassEdge,
  ImmersiveGlassIconButton,
  ImmersivePageBackdrop,
} from '../components/ImmersiveIpGalleryChrome';
import { ListSkeleton } from '../components/ListSkeleton';
import { PageStateBlock } from '../components/PageStateBlock';
import { ScreenScaffold } from '../components/ScreenScaffold';
import { IpRail } from '../components/IpRail';
import { MediaCountMeta } from '../components/MediaCountMeta';
import { SecureImage } from '../components/SecureImage';
import { GroupCategoryManagerSheet } from '../components/taxonomy';
import { resolvePersonalCoverBlurRadius } from '../constants/privacy';
import { groupRepository, ipRepository, runWithDatabaseSpace, type GlobalGroupListItem, type IpListItem, type PixorySpace } from '../database';
import { colors, radius, shadows, spacing, typography } from '../design/tokens';
import { useOrganizeBackdrop } from '../hooks/useOrganizeBackdrop';
import { usePagedScreenLoad } from '../hooks/usePagedScreenLoad';
import { useCompactHeaderAnimation } from '../hooks/useCompactHeaderAnimation';
import {
  useOrganizeGroupLayoutPreference,
  useOrganizePageStylePreference,
} from '../services/aiChatPreferences';
import { buildGroupCategorySections, emitTaxonomyChanged, subscribeTaxonomyChanged } from '../taxonomy';
import { useToast } from '../components/AppToast';
import { formatDate } from '../utils/formatters';
import { getGroupedItemMoveBoundaries, moveGroupedItem } from '../utils/reorderUtils';
import { OrganizeSegmentedControl, protoColors, type OrganizeMode } from '../components/OrganizeShared';
import { globalScrollState, createScrollHandlers } from '../utils/scrollState';

interface GlobalGroupsScreenProps {
  space?: PixorySpace;
  isActive?: boolean;
  refreshToken: number;
  footer?: ReactNode;
  mode?: OrganizeMode;
  onSelectMode?: (mode: OrganizeMode) => void;
  onCreateFirstIp?: () => void;
  onCreateGroup?: (ipId?: number) => void;
  onOpenCoverPicker: (ipId: number, groupId: number) => void;
  onEditGroup: (ipId: number, groupId: number) => void;
  onOpenGroup: (ipId: number, groupId: number) => void;
  onImportImagesToGroup?: (ipId: number, groupId: number) => void;
  onImportVideosToGroup?: (ipId: number, groupId: number) => void;
  onBack?: () => void;
}

const GROUP_PAGE_SIZE = 30;
const PERSONAL_GROUP_PAGE_SIZE = 10;
const IP_SCOPE_PAGE_SIZE = 30;
const PERSONAL_IP_SCOPE_PAGE_SIZE = 20;
const GROUP_COVER_DECODE_NORMAL = { width: 200, height: 200 };
const GROUP_COVER_DECODE_PERSONAL_BLUR = { width: 160, height: 160 };

export function GlobalGroupsScreen({
  space = 'normal',
  isActive = true,
  refreshToken,
  footer,
  mode,
  onSelectMode,
  onCreateFirstIp,
  onCreateGroup,
  onOpenCoverPicker,
  onEditGroup,
  onOpenGroup,
  onImportImagesToGroup,
  onImportVideosToGroup,
  onBack,
}: GlobalGroupsScreenProps) {
  const { showToast } = useToast();
  const insets = useSafeAreaInsets();
  const statusBarHeight = Platform.OS === 'android'
    ? Math.max(StatusBar.currentHeight ?? 0, insets.top)
    : insets.top;
  const { width: windowWidth } = useWindowDimensions();
  const isNarrowHeader = windowWidth < 400;
  const isVeryNarrowHeader = windowWidth < 380;
  const floatingFooterHeight = useContext(FloatingFooterContext);
  const sectionListRef = useRef<SectionList<GroupSectionRow, GroupSection> | null>(null);
  const listViewportHeightRef = useRef(0);
  const [organizeStyleMode] = useOrganizePageStylePreference(space);
  const [groupLayout, setGroupLayout] = useOrganizeGroupLayoutPreference(space);
  const isImmersive = organizeStyleMode === 'immersive';
  const [actionGroupState, setActionGroupState] = useState<{ group: GlobalGroupListItem; anchorX: number; anchorY: number } | null>(null);
  const [deleteGroup, setDeleteGroup] = useState<GlobalGroupListItem | null>(null);
  const [selectedIpId, setSelectedIpId] = useState<number | null>(null);
  const [isCategoryManagerOpen, setIsCategoryManagerOpen] = useState(false);
  const [hasActivated, setHasActivated] = useState(isActive);
  const [hasLoadedInitialGroups, setHasLoadedInitialGroups] = useState(false);
  const [isCompactHeaderRevealed, setIsCompactHeaderRevealed] = useState(false);
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;

  const groupPageSize = space === 'personal' ? PERSONAL_GROUP_PAGE_SIZE : GROUP_PAGE_SIZE;
  const ipScopePageSize = space === 'personal' ? PERSONAL_IP_SCOPE_PAGE_SIZE : IP_SCOPE_PAGE_SIZE;

  const {
    items: groups,
    isLoading,
    showSkeleton,
    isLoadingMore,
    errorMessage,
    loadMore,
    reload,
    setData,
  } = usePagedScreenLoad<GlobalGroupListItem, null>(
    (offset) => runWithDatabaseSpace(space, async (db) => {
      const page = await groupRepository.findOverviewPage(db, {
        ipId: selectedIpId ?? undefined,
        limit: groupPageSize,
        offset,
      });
      return { items: page.items, hasMore: page.hasMore };
    }),
    {
      deferUntilInteractions: true,
      deferDelayMs: space === 'personal' ? 60 : 0,
      minSkeletonDurationMs: 0,
      skeletonShowDelayMs: space === 'personal' ? 120 : 0,
      enabled: hasActivated,
      requestKey: JSON.stringify(['GlobalGroupsScreen:groups', space, selectedIpId, refreshToken]),
      getItemKey: (group) => group.id,
      initialMeta: null,
      formatError: (error) => {
        const message = error instanceof Error ? error.message : '未知错误';
        return `读取分组总览失败：${message}`;
      },
      onLoadMoreError: (error) => {
        showToast(error instanceof Error ? `加载更多分组失败：${error.message}` : '加载更多分组失败');
      },
    }
  );

  const {
    items: ipScopes,
  } = usePagedScreenLoad<IpListItem, null>(
    (offset) => runWithDatabaseSpace(space, async (db) => {
      const page = await ipRepository.findLibraryItemsPage(db, { includeTotalCount: false, limit: ipScopePageSize, offset });
      return { items: page.items, hasMore: page.hasMore };
    }),
    {
      deferUntilInteractions: true,
      deferDelayMs: space === 'personal' ? 250 : 0,
      enabled: hasLoadedInitialGroups,
      requestKey: JSON.stringify(['GlobalGroupsScreen:ipScopes', space, refreshToken]),
      getItemKey: (ip) => ip.id,
      initialMeta: null,
      onLoadMoreError: (error) => {
        showToast(error instanceof Error ? `加载更多 IP 失败：${error.message}` : '加载更多 IP 失败');
      },
    }
  );

  useEffect(() => {
    setSelectedIpId(null);
    setIsCategoryManagerOpen(false);
    setDeleteGroup(null);
    setActionGroupState(null);
    setHasActivated(isActiveRef.current);
    setHasLoadedInitialGroups(false);
    setIsCompactHeaderRevealed(false);
  }, [space]);

  useEffect(() => {
    if (hasActivated && !isLoading && !hasLoadedInitialGroups) {
      setHasLoadedInitialGroups(true);
    }
  }, [hasActivated, hasLoadedInitialGroups, isLoading]);

  useEffect(() => {
    if (isActive && !hasActivated) {
      setHasActivated(true);
    }
    if (isActive) {
      return;
    }
    setIsCategoryManagerOpen(false);
    setDeleteGroup(null);
    setActionGroupState(null);
  }, [hasActivated, isActive]);

  useEffect(() => {
    return subscribeTaxonomyChanged(space, (domain) => {
      if (domain === 'groups' || domain === 'all') {
        reload();
      }
    });
  }, [reload, space]);

  const fallbackBackdropIpId = useMemo(
    () => ipScopes.find((ip) => Boolean(ip.coverThumbnailFileUri))?.id ?? ipScopes[0]?.id ?? null,
    [ipScopes],
  );
  const {
    coverUri: backdropCoverUri,
    coverBlurRadius: backdropCoverBlurRadius,
    theme: backdropTheme,
  } = useOrganizeBackdrop({
    enabled: isImmersive && hasActivated,
    fallbackIpId: fallbackBackdropIpId,
    refreshToken,
    selectedIpId,
    space,
  });

  const groupedSections = useMemo<GroupSection[]>(() => {
    const pairIntoTwoCols = isImmersive && groupLayout === 'poster';
    return buildGroupCategorySections(groups).map((section) => {
      const rows: GroupSectionRow[] = [];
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
  }, [groupLayout, groups, isImmersive]);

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

  const handleMoveGlobalGroupUp = useCallback((targetGroup: GlobalGroupListItem) => {
    const result = moveGroupedItem(groups, targetGroup.id, 'up');
    if (!result) return;

    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setData((prev) => ({ ...prev, items: result.nextItems }));

    void runWithDatabaseSpace(space, (db) => groupRepository.updateSortOrders(db, result.updates)).catch((err) => {
      console.warn('Move global group up failed.', err);
      showToast('调整排序失败');
      reload();
    });
  }, [groups, space, setData, showToast, reload]);

  const handleMoveGlobalGroupDown = useCallback((targetGroup: GlobalGroupListItem) => {
    const result = moveGroupedItem(groups, targetGroup.id, 'down');
    if (!result) return;

    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setData((prev) => ({ ...prev, items: result.nextItems }));
    if (result.unpinned) {
      showToast('已取消置顶并下移');
    }

    void runWithDatabaseSpace(space, (db) => groupRepository.updateSortOrders(db, result.updates)).catch((err) => {
      console.warn('Move global group down failed.', err);
      showToast('调整排序失败');
      reload();
    });
  }, [groups, space, setData, showToast, reload]);

  const scrollY = useSharedValue(0);
  const compactRevealedShared = useSharedValue(false);

  const { compactHeaderStyle, compactAnimatedProps, heroAnimatedProps } = useCompactHeaderAnimation(scrollY, {
    threshold: [10, 30],
    translateYRange: [-10, 0],
  });

  useEffect(() => {
    scrollY.value = 0;
    compactRevealedShared.value = false;
    setIsCompactHeaderRevealed(false);
    sectionListRef.current?.getScrollResponder()?.scrollTo({ y: 0, animated: false });
  }, [compactRevealedShared, scrollY, selectedIpId, space]);

  const handleScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      'worklet';
      const nextY = event.contentOffset.y;
      scrollY.value = nextY;
      if (nextY > 8 && !compactRevealedShared.value) {
        compactRevealedShared.value = true;
        runOnJS(setIsCompactHeaderRevealed)(true);
      }
    },
  });

  const canCreateGroupDirectly = Boolean(onCreateGroup && (selectedIpId !== null || ipScopes.length > 0));

  const handleToggleGroupLayout = useCallback(() => {
    setGroupLayout(groupLayout === 'poster' ? 'wide' : 'poster');
  }, [groupLayout, setGroupLayout]);

  const rightAction = useMemo(
    () => (
      <View style={styles.headerActions}>
        {isImmersive ? (
          <ImmersiveGlassIconButton
            accessibilityLabel={groupLayout === 'poster' ? '切换为宽幅电影流' : '切换为双列大画报'}
            compact
            onPress={handleToggleGroupLayout}
          >
            <Ionicons
              color={glassSurfaceColors.idleIcon}
              name={groupLayout === 'poster' ? 'albums-outline' : 'grid-outline'}
              size={14}
            />
          </ImmersiveGlassIconButton>
        ) : null}
        {isImmersive ? (
          <ImmersiveGlassIconButton
            accessibilityLabel="管理分组分类"
            compact
            onPress={() => setIsCategoryManagerOpen(true)}
          >
            <Ionicons color={glassSurfaceColors.idleIcon} name="options-outline" size={15} />
          </ImmersiveGlassIconButton>
        ) : (
          <Pressable
            accessibilityLabel="管理分组分类"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => setIsCategoryManagerOpen(true)}
            style={({ pressed }) => [styles.categoryBtn, pressed && styles.pressed]}
          >
            <Ionicons color={protoColors.onSurface} name="options-outline" size={15} />
          </Pressable>
        )}
        {canCreateGroupDirectly ? (
          <Pressable
            accessibilityLabel="新建分组"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => onCreateGroup?.(selectedIpId ?? undefined)}
            style={({ pressed }) => [
              isImmersive ? [styles.newBtnGlass, glassPillStyles.idlePill] : styles.newBtn,
              isVeryNarrowHeader && styles.newBtnIconOnly,
              pressed && styles.pressed,
            ]}
          >
            {isImmersive ? <GlassPillOverlay /> : null}
            <MaterialIcons name="add" size={14} color={isImmersive ? glassSurfaceColors.idleIcon : protoColors.onPrimary} />
            {!isVeryNarrowHeader ? (
              <Text style={[styles.newBtnText, isImmersive && [styles.newBtnTextGlass, glassTypographyShadow]]}>
                {isNarrowHeader ? '新建' : '新建分组'}
              </Text>
            ) : null}
          </Pressable>
        ) : onCreateFirstIp ? (
          <Pressable
            accessibilityLabel="新建 IP"
            accessibilityRole="button"
            hitSlop={8}
            onPress={onCreateFirstIp}
            style={({ pressed }) => [
              isImmersive ? [styles.newBtnGlass, glassPillStyles.idlePill] : styles.newBtn,
              pressed && styles.pressed,
            ]}
          >
            {isImmersive ? <GlassPillOverlay /> : null}
            <MaterialIcons name="add" size={14} color={isImmersive ? glassSurfaceColors.idleIcon : protoColors.onPrimary} />
            <Text style={[styles.newBtnText, isImmersive && [styles.newBtnTextGlass, glassTypographyShadow]]}>
              新建 IP
            </Text>
          </Pressable>
        ) : null}
      </View>
    ),
    [canCreateGroupDirectly, groupLayout, handleToggleGroupLayout, isImmersive, isNarrowHeader, isVeryNarrowHeader, onCreateFirstIp, onCreateGroup, selectedIpId],
  );

  const compactRightAction = useMemo(
    () => (
      <View style={styles.headerActions}>
        {isImmersive ? (
          <ImmersiveGlassIconButton
            accessibilityLabel={groupLayout === 'poster' ? '切换为宽幅电影流' : '切换为双列大画报'}
            compact
            onPress={handleToggleGroupLayout}
          >
            <Ionicons
              color={glassSurfaceColors.idleIcon}
              name={groupLayout === 'poster' ? 'albums-outline' : 'grid-outline'}
              size={14}
            />
          </ImmersiveGlassIconButton>
        ) : null}
        {isImmersive ? (
          <ImmersiveGlassIconButton
            accessibilityLabel="管理分组分类"
            compact
            onPress={() => setIsCategoryManagerOpen(true)}
          >
            <Ionicons color={glassSurfaceColors.idleIcon} name="options-outline" size={15} />
          </ImmersiveGlassIconButton>
        ) : (
          <Pressable
            accessibilityLabel="管理分组分类"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => setIsCategoryManagerOpen(true)}
            style={({ pressed }) => [styles.categoryBtn, pressed && styles.pressed]}
          >
            <Ionicons color={protoColors.onSurface} name="options-outline" size={15} />
          </Pressable>
        )}
        {canCreateGroupDirectly ? (
          isImmersive ? (
            <ImmersiveGlassIconButton
              accessibilityLabel="新建分组"
              compact
              onPress={() => onCreateGroup?.(selectedIpId ?? undefined)}
            >
              <MaterialIcons name="add" size={16} color={glassSurfaceColors.idleIcon} />
            </ImmersiveGlassIconButton>
          ) : (
            <Pressable
              accessibilityLabel="新建分组"
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => onCreateGroup?.(selectedIpId ?? undefined)}
              style={({ pressed }) => [styles.newBtn, pressed && styles.pressed]}
            >
              <MaterialIcons name="add" size={14} color={protoColors.onPrimary} />
            </Pressable>
          )
        ) : onCreateFirstIp ? (
          isImmersive ? (
            <ImmersiveGlassIconButton
              accessibilityLabel="新建 IP"
              compact
              onPress={onCreateFirstIp}
            >
              <MaterialIcons name="add" size={16} color={glassSurfaceColors.idleIcon} />
            </ImmersiveGlassIconButton>
          ) : (
            <Pressable
              accessibilityLabel="新建 IP"
              accessibilityRole="button"
              hitSlop={8}
              onPress={onCreateFirstIp}
              style={({ pressed }) => [styles.newBtn, pressed && styles.pressed]}
            >
              <MaterialIcons name="add" size={14} color={protoColors.onPrimary} />
            </Pressable>
          )
        ) : null}
      </View>
    ),
    [canCreateGroupDirectly, groupLayout, handleToggleGroupLayout, isImmersive, onCreateFirstIp, onCreateGroup, selectedIpId],
  );

  const expandedHeaderStyle = useAnimatedStyle(() => {
    const opacity = interpolate(scrollY.value, [0, 20], [1, 0], Extrapolation.CLAMP);
    return { opacity };
  });

  const allOptionBadgeCount = useMemo(() => ipScopes.reduce((acc, ip) => acc + ip.groupCount, 0), [ipScopes]);

  const expandedHeader = useMemo(
    () => (
      <Animated.View
        animatedProps={heroAnimatedProps}
        style={[
          styles.topSection,
          isImmersive && { paddingTop: statusBarHeight + spacing[2] },
          expandedHeaderStyle,
        ]}
      >
        {mode && onSelectMode ? (
          <OrganizeSegmentedControl
            mode={mode}
            onSelect={onSelectMode}
            rightAction={rightAction}
            collapsed={false}
            tone={isImmersive ? 'glass' : 'default'}
          />
        ) : (
          <View style={styles.standaloneHeaderRow}>
            <View style={styles.standaloneHeaderLeft}>
              {onBack ? (
                isImmersive ? (
                  <ImmersiveGlassIconButton accessibilityLabel="返回" compact onPress={onBack}>
                    <Ionicons color={glassSurfaceColors.idleIcon} name="chevron-back" size={18} />
                  </ImmersiveGlassIconButton>
                ) : (
                  <Pressable
                    accessibilityLabel="返回"
                    accessibilityRole="button"
                    hitSlop={10}
                    onPress={onBack}
                    style={({ pressed }) => [styles.standaloneBackBtn, pressed && styles.pressed]}
                  >
                    <Ionicons color={protoColors.onSurface} name="chevron-back" size={18} />
                  </Pressable>
                )
              ) : null}
              <Text style={[styles.standaloneTitle, isImmersive && [styles.standaloneTitleGlass, glassTypographyShadow]]}>
                分组
              </Text>
            </View>
            {rightAction}
          </View>
        )}
        <IpRail
          ips={ipScopes}
          selectedIpId={selectedIpId}
          onSelectIp={setSelectedIpId}
          allOptionBadgeCount={allOptionBadgeCount}
          style={styles.ipRailExpanded}
          railId="globalGroups"
          tone={isImmersive ? 'glass' : 'default'}
        />
      </Animated.View>
    ),
    [allOptionBadgeCount, expandedHeaderStyle, heroAnimatedProps, ipScopes, isImmersive, mode, onBack, onSelectMode, rightAction, selectedIpId, statusBarHeight],
  );

  const compactHeader = (
    <Animated.View
      style={[
        styles.headerContainer,
        isImmersive && {
          backgroundColor: backdropTheme.stickyHeaderBg,
          borderBottomColor: backdropTheme.stickyBorderColor,
          paddingTop: statusBarHeight,
        },
        compactHeaderStyle,
      ]}
      animatedProps={compactAnimatedProps}
    >
      <View pointerEvents="box-none" style={styles.topSectionCollapsed}>
        {mode && onSelectMode ? (
          <OrganizeSegmentedControl
            mode={mode}
            onSelect={onSelectMode}
            collapsed={true}
            scrollY={scrollY}
            tone={isImmersive ? 'glass' : 'default'}
          />
        ) : (
          <View style={styles.standaloneHeaderLeft}>
            {onBack ? (
              isImmersive ? (
                <ImmersiveGlassIconButton accessibilityLabel="返回" compact onPress={onBack}>
                  <Ionicons color={glassSurfaceColors.idleIcon} name="chevron-back" size={18} />
                </ImmersiveGlassIconButton>
              ) : (
                <Pressable
                  accessibilityLabel="返回"
                  accessibilityRole="button"
                  hitSlop={10}
                  onPress={onBack}
                  style={({ pressed }) => [styles.standaloneBackBtn, pressed && styles.pressed]}
                >
                  <Ionicons color={protoColors.onSurface} name="chevron-back" size={18} />
                </Pressable>
              )
            ) : null}
            <Text style={[styles.standaloneTitleCompact, isImmersive && [styles.standaloneTitleGlass, glassTypographyShadow]]}>
              分组
            </Text>
          </View>
        )}
        {isCompactHeaderRevealed ? (
          <IpRail
            ips={ipScopes}
            selectedIpId={selectedIpId}
            onSelectIp={setSelectedIpId}
            allOptionBadgeCount={allOptionBadgeCount}
            sortable={false}
            style={styles.ipScrollCollapsed}
            contentContainerStyle={styles.ipRailCollapsed}
            railId="globalGroups"
            tone={isImmersive ? 'glass' : 'default'}
          />
        ) : (
          <View style={styles.ipScrollCollapsed} />
        )}
        {compactRightAction}
      </View>
    </Animated.View>
  );

  const { canMoveUp: canGlobalGroupMoveUp, canMoveDown: canGlobalGroupMoveDown } = useMemo(() => {
    return getGroupedItemMoveBoundaries(groups, actionGroupState?.group);
  }, [groups, actionGroupState]);

  const scrollHandlers = useMemo(() => createScrollHandlers(), []);
  const keyExtractor = useCallback((row: GroupSectionRow) => row.key, []);
  const onOpenGroupRef = useRef(onOpenGroup);
  onOpenGroupRef.current = onOpenGroup;
  const handleOpenGroupStable = useCallback(
    (ipId: number, groupId: number) => onOpenGroupRef.current(ipId, groupId),
    [],
  );
  const handleOpenGroupMenu = useCallback(
    (group: GlobalGroupListItem, anchorX: number, anchorY: number) => {
      setActionGroupState({ group, anchorX, anchorY });
    },
    [],
  );

  const renderGroupItem = useCallback(
    ({ item: row }: { item: GroupSectionRow }) => {
      if (!isImmersive) {
        const group = row.items[0];
        if (!group) return null;
        const blurRadius =
          space === 'personal' && (group.ipCoverBlurEnabled ?? true)
            ? resolvePersonalCoverBlurRadius(group.ipCoverBlurRadius)
            : undefined;
        return (
          <GlobalGroupCard
            blurRadius={blurRadius}
            group={group}
            onOpenGroup={handleOpenGroupStable}
            onOpenMenu={handleOpenGroupMenu}
            space={space}
          />
        );
      }

      if (groupLayout === 'wide') {
        const group = row.items[0];
        if (!group) return null;
        const blurRadius =
          space === 'personal' && (group.ipCoverBlurEnabled ?? true)
            ? resolvePersonalCoverBlurRadius(group.ipCoverBlurRadius)
            : undefined;
        return (
          <ImmersiveGroupCoverCard
            accentColor={backdropTheme.accentColor}
            blurRadius={blurRadius}
            group={group}
            layoutVariant="wide"
            onOpenMenu={(ax, ay) => handleOpenGroupMenu(group, ax, ay)}
            onPress={() => handleOpenGroupStable(group.ipId, group.id)}
            showIpBadge={selectedIpId === null}
            space={space}
          />
        );
      }

      return (
        <View style={styles.posterRow}>
          {row.items.map((group) => {
            const blurRadius =
              space === 'personal' && (group.ipCoverBlurEnabled ?? true)
                ? resolvePersonalCoverBlurRadius(group.ipCoverBlurRadius)
                : undefined;
            return (
              <View key={group.id} style={styles.posterCell}>
                <ImmersiveGroupCoverCard
                  accentColor={backdropTheme.accentColor}
                  blurRadius={blurRadius}
                  group={group}
                  layoutVariant="poster"
                  onOpenMenu={(ax, ay) => handleOpenGroupMenu(group, ax, ay)}
                  onPress={() => handleOpenGroupStable(group.ipId, group.id)}
                  showIpBadge={selectedIpId === null}
                  space={space}
                />
              </View>
            );
          })}
          {row.items.length === 1 ? <View style={styles.posterCell} /> : null}
        </View>
      );
    },
    [backdropTheme.accentColor, groupLayout, handleOpenGroupMenu, handleOpenGroupStable, isImmersive, selectedIpId, space],
  );

  const renderSectionHeader = useCallback(
    ({ section }: { section: SectionListData<GroupSectionRow, GroupSection> }) =>
      isImmersive ? (
        <View style={styles.immersiveSectionHeader}>
          <Text style={[styles.immersiveSectionLabel, glassTypographyShadow]}>{section.label}</Text>
          <View style={[styles.immersiveSectionCountPill, glassPillStyles.idlePill]}>
            <GlassPillOverlay />
            <Text style={styles.immersiveSectionCountText}>{section.totalCount}</Text>
          </View>
        </View>
      ) : (
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>分组归档 · {section.totalCount}</Text>
          <Text style={styles.sectionType}>{section.label}</Text>
        </View>
      ),
    [isImmersive],
  );

  const listEmptyElement = useMemo(() => {
    if (isLoading) {
      return showSkeleton ? (
        <ListSkeleton
          active={isActive}
          showHeader={false}
          tone={isImmersive ? 'glass' : 'default'}
          variant={isImmersive ? groupLayout : 'list'}
        />
      ) : null;
    }
    if (groups.length > 0) {
      return null;
    }
    const isScopedEmpty = selectedIpId !== null;
    const title = isScopedEmpty ? '当前 IP 还没有分组' : '还没有分组';
    const desc = isScopedEmpty
      ? '为这个 IP 新建分组后，可以按场景或主题整理素材。'
      : '分组需要先归属于一个 IP。先创建或打开 IP，再在详情页新建分组。';
    const actionLabel = isScopedEmpty ? (onCreateGroup ? '新建分组' : null) : onCreateFirstIp ? '前往 IP 库' : null;
    const actionHandler = isScopedEmpty
      ? onCreateGroup
        ? () => onCreateGroup(selectedIpId)
        : undefined
      : onCreateFirstIp;

    if (isImmersive) {
      return (
        <GlassPanelSurface panelRadius={radius.lg} style={styles.emptyGlassPanel}>
          <MaterialIcons name="folder-open" size={32} color={glassSurfaceColors.idleIcon} />
          <Text style={[styles.emptyGlassTitle, glassTypographyShadow]}>{title}</Text>
          <Text style={styles.emptyGlassDesc}>{desc}</Text>
          {actionLabel && actionHandler ? (
            <Pressable
              accessibilityLabel={actionLabel}
              accessibilityRole="button"
              hitSlop={8}
              onPress={actionHandler}
              style={({ pressed }) => [styles.emptyGlassActionBtn, glassPillStyles.activePill, pressed && styles.pressed]}
            >
              <Text style={styles.emptyGlassActionText}>{actionLabel}</Text>
            </Pressable>
          ) : null}
        </GlassPanelSurface>
      );
    }

    return (
      <View style={styles.emptyInline}>
        <MaterialIcons name="folder-open" size={32} color={protoColors.outlineVariant} />
        <Text style={styles.emptyInlineTitle}>{title}</Text>
        <Text style={styles.emptyInlineDesc}>{desc}</Text>
        {actionLabel && actionHandler ? (
          <Pressable
            accessibilityLabel={actionLabel}
            accessibilityRole="button"
            hitSlop={8}
            onPress={actionHandler}
            style={({ pressed }) => [styles.emptyActionBtn, pressed && styles.pressed]}
          >
            <Text style={styles.emptyActionBtnText}>{actionLabel}</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }, [groupLayout, groups.length, isActive, isImmersive, isLoading, onCreateFirstIp, onCreateGroup, selectedIpId]);

  const listContentStyle = useMemo(
    () => [
      styles.list,
      { paddingBottom: Math.max(floatingFooterHeight, insets.bottom) + spacing[4] },
    ],
    [floatingFooterHeight, insets.bottom],
  );

  const handleListLayout = useCallback((event: LayoutChangeEvent) => {
    listViewportHeightRef.current = event.nativeEvent.layout.height;
  }, []);

  const handleListContentSizeChange = useCallback(
    (_width: number, contentHeight: number) => {
      if (listViewportHeightRef.current > 0 && contentHeight <= listViewportHeightRef.current) {
        scrollY.value = 0;
      }
    },
    [scrollY],
  );

  const actionMenuActions = useMemo(
    () =>
      actionGroupState
        ? [
            {
              key: 'move-up',
              label: '上移',
              icon: 'arrow-up-outline' as const,
              disabled: !canGlobalGroupMoveUp,
              onPress: () => handleMoveGlobalGroupUp(actionGroupState.group),
            },
            {
              key: 'move-down',
              label: '下移',
              icon: 'arrow-down-outline' as const,
              disabled: !canGlobalGroupMoveDown,
              onPress: () => handleMoveGlobalGroupDown(actionGroupState.group),
            },
            {
              key: 'cover',
              label: actionGroupState.group.coverSource === 'custom' ? '更换封面' : '选择封面',
              icon: 'image-outline' as const,
              onPress: () => onOpenCoverPicker(actionGroupState.group.ipId, actionGroupState.group.id),
            },
            {
              key: 'edit',
              label: '编辑分组',
              icon: 'create-outline' as const,
              onPress: () => onEditGroup(actionGroupState.group.ipId, actionGroupState.group.id),
            },
            {
              key: 'pin',
              label: actionGroupState.group.isPinned ? '取消置顶' : '置顶分组',
              icon: (actionGroupState.group.isPinned ? 'pin' : 'pin-outline') as 'pin' | 'pin-outline',
              onPress: () => {
                const target = actionGroupState.group;
                const nextPinned = !target.isPinned;
                void (async () => {
                  try {
                    await runWithDatabaseSpace(space, (db) => groupRepository.updatePinned(db, target.id, nextPinned));
                    emitTaxonomyChanged(space, 'groups');
                    showToast(nextPinned ? '已置顶' : '已取消置顶');
                  } catch (error) {
                    showToast(error instanceof Error ? `置顶操作失败：${error.message}` : '置顶操作失败');
                  }
                })();
              },
            },
            {
              key: 'delete',
              label: '删除分组',
              icon: 'trash-outline' as const,
              danger: true,
              onPress: () => setDeleteGroup(actionGroupState.group),
            },
          ]
        : [],
    [
      actionGroupState,
      canGlobalGroupMoveDown,
      canGlobalGroupMoveUp,
      handleMoveGlobalGroupDown,
      handleMoveGlobalGroupUp,
      onEditGroup,
      onOpenCoverPicker,
      reload,
      showToast,
      space,
    ],
  );

  return (
    <View style={styles.screenRoot}>
    {isImmersive ? (
      <ImmersivePageBackdrop
        coverBlurRadius={backdropCoverBlurRadius}
        coverUri={backdropCoverUri}
        space={space}
        theme={backdropTheme}
      />
    ) : null}
    <ScreenScaffold
      backgroundColor={isImmersive ? 'transparent' : protoColors.surface}
      contentContainerStyle={{ paddingHorizontal: spacing[4], gap: 0 }}
      decorativeTitle={undefined}
      footer={footer}
      fullScreen={isImmersive}
      showHeader={false}
      title=""
    >
      <PageStateBlock
        errorMessage={errorMessage}
        isEmpty={false} emptyTitle="" emptyDescription=""
        loading={false}
        onEmptyAction={onCreateFirstIp}
        onRetry={reload}
      >
        {compactHeader}
        <AnimatedSectionList
          {...scrollHandlers}
          contentContainerStyle={listContentStyle}
          initialNumToRender={space === 'personal' ? 6 : 10}
          maxToRenderPerBatch={space === 'personal' ? 4 : 8}
          onContentSizeChange={handleListContentSizeChange}
          onLayout={handleListLayout}
          onScroll={handleScroll}
          ref={sectionListRef}
          removeClippedSubviews={Platform.OS === 'android'}
          scrollEventThrottle={16}
          keyExtractor={keyExtractor}
          ListHeaderComponent={expandedHeader}
          ListEmptyComponent={listEmptyElement}
          ListFooterComponent={isLoadingMore ? <ActivityIndicator color={isImmersive ? glassSurfaceColors.idleText : protoColors.primary} style={styles.loadingMore} /> : null}
          onEndReached={loadMore}
          onEndReachedThreshold={0.5}
          renderItem={renderGroupItem}
          renderSectionHeader={renderSectionHeader}
          sections={groupedSections}
          showsVerticalScrollIndicator={false}
          style={styles.listViewport}
          updateCellsBatchingPeriod={space === 'personal' ? 80 : 50}
          windowSize={space === 'personal' ? 4 : 7}
        />
      </PageStateBlock>
    </ScreenScaffold>
    {isImmersive && !footer ? <ImmersiveBottomGlassEdge theme={backdropTheme} /> : null}
    <AnchoredContextMenu
      actions={actionMenuActions}
      anchorX={actionGroupState?.anchorX ?? 0}
      anchorY={actionGroupState?.anchorY ?? 0}
      dismissAccessibilityLabel="关闭分组菜单"
      onClose={() => setActionGroupState(null)}
      space={space}
      tone={isImmersive ? 'glass' : 'default'}
      visible={Boolean(actionGroupState)}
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
    </View>
  );
}

const GlobalGroupCard = memo(function GlobalGroupCard({
  group,
  space,
  blurRadius,
  onOpenGroup,
  onOpenMenu,
}: {
  group: GlobalGroupListItem;
  space: PixorySpace;
  blurRadius?: number;
  onOpenGroup: (ipId: number, groupId: number) => void;
  onOpenMenu: (group: GlobalGroupListItem, anchorX: number, anchorY: number) => void;
}) {
  return (
    <View style={styles.groupCardWrapper}>
      <Pressable
        accessibilityLabel={`打开分组 ${group.name}，所属 ${group.ipName}`}
        accessibilityRole="button"
        onLongPress={(e) => {
          if (globalScrollState.isScrolling) return;
          onOpenMenu(group, e.nativeEvent.pageX, e.nativeEvent.pageY);
        }}
        onPress={() => onOpenGroup(group.ipId, group.id)}
        style={({ pressed }) => [styles.groupCardFloating, pressed && styles.pressedCard]}
      >
        <View style={styles.groupCardInner}>
          {group.isPinned && (
            <View style={styles.pinBadge}>
              <MaterialIcons name="push-pin" size={12} color="#747878" />
            </View>
          )}
          <View style={styles.coverWrap}>
            <View style={[StyleSheet.absoluteFill, styles.coverLayer2]} />
            <View style={[StyleSheet.absoluteFill, styles.coverLayer1]} />
            <View style={styles.coverImageContainer}>
              {group.coverThumbnailFileUri ? (
                <SecureImage
                  blurRadius={blurRadius}
                  contentFit="cover"
                  decodeFormat="rgb"
                  decodeTargetSize={blurRadius !== undefined ? GROUP_COVER_DECODE_PERSONAL_BLUR : GROUP_COVER_DECODE_NORMAL}
                  recyclingKey={`group-cover-${space}-${group.id}`}
                  space={space}
                  style={styles.coverImage}
                  uri={group.coverThumbnailFileUri}
                />
              ) : (
                <View style={styles.coverEmpty}><MaterialIcons color={protoColors.outlineVariant} name="image" size={22} /></View>
              )}
            </View>
          </View>
          <GroupCardCopy group={group} onOpenMenu={onOpenMenu} />
        </View>
      </Pressable>
    </View>
  );
});

const GroupCardCopy = memo(function GroupCardCopy({ group, onOpenMenu }: { group: GlobalGroupListItem; onOpenMenu: (group: GlobalGroupListItem, anchorX: number, anchorY: number) => void }) {
  const formattedDate = formatDate(group.recentUpdatedAt);
  const isPureNumericDate = /^[0-9\-/.\s:]+$/.test(formattedDate);
  return (
    <View style={styles.groupBody}>
      <View>
        <View style={styles.groupHeader}>
          <Text numberOfLines={1} style={[styles.groupName, group.isPinned && styles.groupNamePinned]}>
            {group.name}
          </Text>
        </View>
        <Text numberOfLines={1} style={styles.groupIpName}>
            {group.ipName}
          </Text>
          {group.description ? (
            <Text numberOfLines={2} style={styles.groupDescription}>
              {group.description}
            </Text>
          ) : null}
      </View>
      <View style={styles.groupFooter}>
        <View style={styles.groupFooterMetaRow}>
          <MediaCountMeta
            color={protoColors.outline}
            groupGap={6}
            iconSize={12}
            imageCount={group.imageCount}
            itemGap={3}
            textStyle={styles.groupFooterMeta}
            videoCount={group.videoCount}
          />
          <Text
            numberOfLines={1}
            style={[
              isPureNumericDate ? styles.groupFooterMeta : styles.groupFooterMetaFallback,
              styles.groupFooterDate,
            ]}
          >
            {formattedDate}
          </Text>
        </View>
        <View style={styles.groupActions}>
          <Pressable
            accessibilityLabel={`更多操作：${group.name}`}
            accessibilityRole="button"
            hitSlop={12}
            onPress={(e) => onOpenMenu(group, e.nativeEvent.pageX, e.nativeEvent.pageY)}
            style={({ pressed }) => [styles.groupActionBtn, pressed && styles.pressed]}
          >
            <MaterialIcons name="more-horiz" size={16} color={protoColors.secondary} />
          </Pressable>
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  screenRoot: {
    flex: 1,
    position: 'relative',
  },
  pressed: {
    opacity: 0.8,
  },
  pressedCard: {
    transform: [{ scale: 0.995 }],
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
  immersiveSectionHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    paddingBottom: spacing[2],
    paddingTop: spacing[2],
  },
  immersiveSectionLabel: {
    color: glassSurfaceColors.idleText,
    fontFamily: typography.family.base,
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  immersiveSectionCountPill: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing[2],
    paddingVertical: 2,
  },
  immersiveSectionCountText: {
    color: glassSurfaceColors.idleText,
    fontFamily: typography.family.mono,
    fontSize: 10,
    fontWeight: '600',
  },
  standaloneTitleGlass: {
    color: glassSurfaceColors.idleText,
  },
  newBtnGlass: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4,
    height: 28,
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  newBtnTextGlass: {
    color: glassSurfaceColors.idleText,
  },
  emptyGlassPanel: {
    alignItems: 'center',
    gap: spacing[2],
    marginTop: spacing[4],
    paddingHorizontal: spacing[5],
    paddingVertical: spacing[7],
  },
  emptyGlassTitle: {
    color: glassSurfaceColors.idleText,
    fontFamily: typography.family.base,
    fontSize: 15,
    fontWeight: '600',
  },
  emptyGlassDesc: {
    color: glassSurfaceColors.idleSubtext,
    fontFamily: typography.family.base,
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
  },
  emptyGlassActionBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing[2],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
  },
  emptyGlassActionText: {
    color: glassSurfaceColors.activeText,
    fontFamily: typography.family.base,
    fontSize: 12,
    fontWeight: '600',
  },
  headerContainer: {
    position: 'absolute',
    top: 0,
    left: -16,
    right: -16,
    zIndex: 10,
    backgroundColor: protoColors.surface,
    borderBottomColor: 'rgba(15, 17, 21, 0.08)',
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
  },
  ipRailExpanded: {
    marginHorizontal: -16,
  },
  topSection: {
    paddingBottom: spacing[1],
    paddingTop: 2, // Intentional tight header offset matching TagsOverviewScreen
    gap: spacing[2],
  },
  standaloneHeaderRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  standaloneHeaderLeft: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
  },
  standaloneBackBtn: {
    alignItems: 'center',
    backgroundColor: protoColors.surfaceContainerLowest,
    borderColor: protoColors.outlineVariant,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
  categoryBtn: {
    alignItems: 'center',
    backgroundColor: protoColors.surfaceContainerLowest,
    borderColor: protoColors.outlineVariant,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    height: 28,
    justifyContent: 'center',
    width: 28,
    ...shadows.sm,
  },
  standaloneTitle: {
    ...typography.textStyles.navTitle,
    color: protoColors.onSurface,
  },
  standaloneTitleCompact: {
    ...typography.textStyles.bodyStrong,
    color: protoColors.onSurface,
  },
  topSectionCollapsed: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: spacing[1],
    paddingTop: 2,
    gap: spacing[2],
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  newBtn: {
    height: 28,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: protoColors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  newBtnIconOnly: {
    paddingHorizontal: 0,
    width: 28,
  },
  newBtnText: {
    fontFamily: typography.family.base,
    fontSize: 11,
    lineHeight: 14,
    letterSpacing: 0.66,
    color: protoColors.onPrimary,
    fontWeight: '600',
  },
  ipRailCollapsed: {
    paddingHorizontal: 0,
  },
  ipScrollCollapsed: {
    flex: 1,
    minWidth: 0,
    marginHorizontal: 0,
    maxWidth: '62%',
    marginLeft: 'auto',
  },
  list: {
    gap: 10,
    paddingBottom: 24,
  },
  listViewport: {
    flex: 1,
  },
  loadingMore: {
    marginVertical: 16,
  },
  emptyInline: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 48,
    gap: 8,
  },
  emptyInlineTitle: {
    fontFamily: typography.family.base,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
    color: protoColors.onSurface,
  },
  emptyInlineDesc: {
    fontFamily: typography.family.base,
    fontSize: 12,
    lineHeight: 16,
    color: protoColors.outline,
    textAlign: 'center',
    paddingHorizontal: 24,
  },
  emptyActionBtn: {
    alignItems: 'center',
    backgroundColor: protoColors.primary,
    borderRadius: radius.pill,
    marginTop: 8,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  emptyActionBtnText: {
    fontFamily: typography.family.base,
    fontSize: 12,
    fontWeight: '600',
    color: protoColors.onPrimary,
  },
  sectionHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: 4,
    paddingBottom: 8,
  },
  sectionTitle: {
    fontFamily: typography.family.mono,
    fontSize: 10,
    lineHeight: 12,
    textTransform: 'uppercase',
    color: protoColors.outline,
    letterSpacing: 0.8, // 0.08em
    fontWeight: '500',
  },
  sectionType: {
    fontFamily: typography.family.mono,
    fontSize: 10,
    lineHeight: 12,
    color: protoColors.secondary,
    letterSpacing: 0.8, // 0.08em
    fontWeight: '500',
  },
  groupCardWrapper: {
    // paddingBottom wrapper removed, gap covers it
  },
  groupCardFloating: {
    ...shadows.sm,
    backgroundColor: protoColors.surfaceContainerLowest,
    borderColor: 'rgba(0,0,0,0.04)', // border-black/[0.04]
    borderRadius: 12,
    borderWidth: 1,
  },
  groupCardInner: {
    alignItems: 'stretch',
    flexDirection: 'row',
    gap: 12,
    padding: 12,
  },
  coverWrap: {
    width: 80,
    height: 80,
    flexShrink: 0,
    position: 'relative',
  },
  coverLayer2: {
    backgroundColor: protoColors.surfaceContainerHigh,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.03)', // border-black/[0.03]
    transform: [{ translateX: 4 }, { translateY: -4 }],
  },
  coverLayer1: {
    backgroundColor: protoColors.surfaceContainer,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.03)',
    transform: [{ translateX: 2 }, { translateY: -2 }],
  },
  coverImageContainer: {
    width: '100%',
    height: '100%',
    backgroundColor: protoColors.surfaceContainer,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.04)',
    overflow: 'hidden',
  },
  coverEmpty: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  coverImage: {
    height: '100%',
    width: '100%',
  },
  groupBody: {
    flex: 1,
    justifyContent: 'space-between',
    paddingVertical: 2,
    minWidth: 0,
  },
  groupHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  groupName: {
    fontFamily: typography.family.base,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
    includeFontPadding: false,
    color: colors.list.inkPrimary,
    letterSpacing: -0.075, // -0.005em
    flex: 1,
    paddingRight: 8,
  },
  groupNamePinned: {
    paddingRight: 28,
  },
  groupIpName: {
    fontFamily: typography.family.base,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600',
    includeFontPadding: false,
    letterSpacing: 0.66,
    color: colors.list.inkSecondary,
  },
  groupDescription: {
    fontFamily: typography.family.base,
    fontSize: 11,
    lineHeight: 14,
    includeFontPadding: false,
    color: colors.list.inkSecondary,
    marginTop: 2,
  },
  groupFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 4,
  },
  groupFooterMetaRow: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: spacing[2],
    rowGap: 2, // 极端超长数字折行时保持紧凑行距
    marginRight: spacing[2],
  },
  groupFooterMeta: {
    fontFamily: typography.family.mono,
    fontSize: 10,
    lineHeight: 14,
    fontWeight: '400',
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    textAlignVertical: 'center',
    letterSpacing: 0.15,
    color: colors.list.inkMuted,
  },
  groupFooterMetaFallback: {
    fontFamily: typography.family.sans,
    fontSize: 10,
    lineHeight: 14,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    textAlignVertical: 'center',
    color: colors.list.inkMuted,
  },
  groupFooterDate: {
    flexShrink: 0,
  },
  groupActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  groupActionBtn: {
    width: 24,
    height: 24,
    borderRadius: 6,
    backgroundColor: protoColors.surfaceContainerLow,
    alignItems: 'center',
    justifyContent: 'center',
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
});
















