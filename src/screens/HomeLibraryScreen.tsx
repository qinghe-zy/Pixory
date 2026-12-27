import { Ionicons } from '@expo/vector-icons';
import * as FileSystem from 'expo-file-system/legacy';
import type { ReactNode } from 'react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, InteractionManager, LayoutAnimation, Platform, Pressable, StyleSheet, Text, TextInput, View, type LayoutChangeEvent, type ListRenderItemInfo } from 'react-native';
import { FlatList } from 'react-native-gesture-handler';
import Reanimated, {
  Extrapolation,
  interpolate,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AnchoredContextMenu } from '../components/AnchoredContextMenu';
import { AppDialog } from '../components/AppDialog';
import { LazyMountedOverlay } from '../components/LazyMountedOverlay';
import { IPCard } from '../components/IPCard';
import { IPCardSkeleton } from '../components/IPCardSkeleton';
import { PageStateBlock } from '../components/PageStateBlock';
import { HomeEmptyState } from '../components/HomeEmptyState';
import { DiptychReaderModal } from '../components/gallery/DiptychReaderModal';
import { HomeGallerySpreadView } from '../components/gallery/HomeGallerySpreadView';
import { HomeGlobalExhibitionHost } from '../components/gallery/HomeGlobalExhibitionHost';
import { ScreenScaffold } from '../components/ScreenScaffold';
import { FloatingFooterContext } from '../components/AppScreen';
import { useContext } from 'react';
import { ParallaxLightSweep } from '../components/ParallaxLightSweep';
import { commonButtonCopy, commonEmptyStateCopy, commonErrorCopy } from '../constants/copy';
import { imageRepository, ipRepository, runWithDatabaseSpace, type ImageListItem, type IpExhibitionMeta, type IpLibraryFilter, type IpListItem, type PixorySpace } from '../database';
import type { ImageViewerContext } from '../navigation/imageViewerContext';
import { IpSortMenuButton } from '../components/IpSortMenuButton';
import { colors, radius, rhythm, spacing, typography } from '../design/tokens';
import { usePagedScreenLoad } from '../hooks/usePagedScreenLoad';
import { useHomePageStylePreference } from '../services/aiChatPreferences';
import { useIpListPreferences } from '../services/ipListPreferences';
import { useToast } from '../components/AppToast';
import { softDeleteIpToTrash } from '../services/ipDeletionService';
import { moveIpBetweenSpaces } from '../services/spaceMigrationService';
import { getFastStorageUsageBytes } from '../services/storageUsageService';
import { PersonalUnlockModal } from '../components/PersonalUnlockModal';
import { getPersonalCredentialConfig } from '../services/personalSystemService';
import { getFlatItemMoveBoundaries, moveFlatItem } from '../utils/reorderUtils';
import {
  reconcileIncrementalInboxThreshold,
  shouldShowIncrementalInboxBanner,
} from '../utils/quickOrganizeTriage';
import { perfRecordRootTabRender } from '../utils/perfMetrics';
import { registerPersonalSessionCleanup } from '../services/personalSessionCleanup';

// Personal space inbox dismissal threshold lives strictly in memory (zero disk writes).
let personalInboxDismissedThreshold = 0;

registerPersonalSessionCleanup('homeInboxDismissThreshold', () => {
  personalInboxDismissedThreshold = 0;
});

const FILTER_OPTIONS: Array<{ key: IpLibraryFilter; label: string }> = [
  { key: 'all', label: '全部 IP' },
  { key: 'favorite', label: '收藏' },
  { key: 'recent', label: '最近更新' },
];

const PERSONAL_IP_LIBRARY_PAGE_SIZE = 6;
const NORMAL_IP_LIBRARY_PAGE_SIZE = 12;

const AnimatedFlatList = Reanimated.createAnimatedComponent(FlatList);

interface HomeLibraryScreenProps {
  refreshKey: number;
  isActive?: boolean;
  initialFilter?: IpLibraryFilter;
  space?: PixorySpace;
  footer?: ReactNode;
  onCreateIp: () => void;
  onOpenGlobalSearch: () => void;
  onOpenGlobalAssets?: () => void;
  onOpenIp: (ipId: number) => void;
  onOpenNeedsOrganizing: () => void;
  onImportIp?: (ipId: number) => void;
  onEditIp?: (ipId: number) => void;
  onStartChatWithIp?: (ipId: number, ipName: string) => void;
  onOpenImage?: (imageId: number, context: ImageViewerContext) => void;
  onOpenDiptych?: () => void;
}

type LayoutItem = 
  | { type: 'hero'; item: IpListItem; id: string }
  | { type: 'standard'; item: IpListItem; id: string }
  | { type: 'grid_row'; items: IpListItem[]; id: string };

export const HomeLibraryScreen = memo(function HomeLibraryScreen({
  refreshKey,
  isActive = true,
  initialFilter = 'all',
  space = 'normal',
  footer,
  onCreateIp,
  onOpenGlobalSearch,
  onOpenGlobalAssets,
  onOpenIp,
  onOpenNeedsOrganizing,
  onImportIp,
  onEditIp,
  onStartChatWithIp,
  onOpenImage,
  onOpenDiptych,
}: HomeLibraryScreenProps) {
  perfRecordRootTabRender('home');
  const { showToast } = useToast();
  const [homeStyleMode] = useHomePageStylePreference(space);
  const insets = useSafeAreaInsets();
  const floatingFooterHeight = useContext(FloatingFooterContext);
  const scrollY = useSharedValue(0);
  const filterThresholdSV = useSharedValue(60);

  const handleListScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      scrollY.value = event.contentOffset.y;
    },
  });

  const headerBgAnimatedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [0, 20], [0, 1], Extrapolation.CLAMP),
  }));

  const stage1AnimatedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [10, 30], [0, 1], Extrapolation.CLAMP),
    transform: [{ translateY: interpolate(scrollY.value, [10, 30], [10, 0], Extrapolation.CLAMP) }],
  }));

  const stage2AnimatedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [20, 40], [0, 1], Extrapolation.CLAMP),
    transform: [{ translateY: interpolate(scrollY.value, [20, 40], [10, 0], Extrapolation.CLAMP) }],
  }));

  const stage3AnimatedStyle = useAnimatedStyle(() => {
    const threshold = filterThresholdSV.value;
    return {
      opacity: interpolate(scrollY.value, [threshold, threshold + 20], [0, 1], Extrapolation.CLAMP),
      transform: [{ translateY: interpolate(scrollY.value, [threshold, threshold + 20], [10, 0], Extrapolation.CLAMP) }],
    };
  });

  const [activeFilter, setActiveFilter] = useState<IpLibraryFilter>(initialFilter);
  const { sortOrder: activeSortOrder, setSortOrder: setActiveSortOrder } = useIpListPreferences(space, 'default');
  const [actionMenuState, setActionMenuState] = useState<{ ip: IpListItem; anchorX: number; anchorY: number } | null>(null);
  const [trashIp, setTrashIp] = useState<IpListItem | null>(null);
  const [spaceMoveIp, setSpaceMoveIp] = useState<IpListItem | null>(null);
  const [spaceMoveVerifyVisible, setSpaceMoveVerifyVisible] = useState(false);
  const moveRequestIdRef = useRef(0);
  const [isMovingSpace, setIsMovingSpace] = useState(false);
  const [showSweep, setShowSweep] = useState(space === 'normal');
  const [listWidth, setListWidth] = useState(0);
  const [hasActivated, setHasActivated] = useState(isActive);
  const [hasCompletedInitialLoad, setHasCompletedInitialLoad] = useState(false);
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;

  const NEEDS_PANEL_DISMISS_FILE = `${FileSystem.documentDirectory ?? ''}pixory/preferences/needsPanelDismiss.json`;
  const [dismissedThreshold, setDismissedThreshold] = useState<number>(-1);
  const [needsOrganizingCount, setNeedsOrganizingCount] = useState(0);
  const [hasLoadedNeedsCount, setHasLoadedNeedsCount] = useState(false);
  const [totalIpCount, setTotalIpCount] = useState(0);
  const [exhibitionMetaById, setExhibitionMetaById] = useState<Record<number, IpExhibitionMeta>>({});
  const fetchedExhibitionMetaRef = useRef<{ scopeKey: string; ids: Set<number> }>({
    scopeKey: '',
    ids: new Set(),
  });
  useEffect(() => {
    if (space !== 'personal') {
      return undefined;
    }
    return registerPersonalSessionCleanup('homeExhibitionMetaCache', () => {
      fetchedExhibitionMetaRef.current = { scopeKey: '', ids: new Set() };
      setExhibitionMetaById({});
    });
  }, [space]);
  const [isDiptychVisible, setIsDiptychVisible] = useState(false);
  const [isGlobalExhibitionHubVisible, setIsGlobalExhibitionHubVisible] = useState(false);

  useEffect(() => {
    if (space === 'personal') {
      // Personal space inbox dismiss threshold lives strictly in memory (zero disk leakage).
      setDismissedThreshold(personalInboxDismissedThreshold);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const info = await FileSystem.getInfoAsync(NEEDS_PANEL_DISMISS_FILE);
        if (cancelled) return;
        if (info.exists) {
          const raw = await FileSystem.readAsStringAsync(NEEDS_PANEL_DISMISS_FILE);
          const parsed = JSON.parse(raw) as { threshold?: number };
          setDismissedThreshold(parsed.threshold ?? 0);
        } else {
          setDismissedThreshold(0);
        }
      } catch {
        if (!cancelled) {
          setDismissedThreshold(0);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [NEEDS_PANEL_DISMISS_FILE, space]);

  const persistDismissThreshold = useCallback(async (count: number) => {
    if (space === 'personal') {
      personalInboxDismissedThreshold = count;
      return;
    }
    try {
      const dir = `${FileSystem.documentDirectory ?? ''}pixory/preferences/`;
      await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => undefined);
      await FileSystem.writeAsStringAsync(NEEDS_PANEL_DISMISS_FILE, JSON.stringify({ threshold: count }));
    } catch {
    }
  }, [NEEDS_PANEL_DISMISS_FILE, space]);

  useEffect(() => {
    setNeedsOrganizingCount(0);
    setHasLoadedNeedsCount(false);
    setTotalIpCount(0);
    setExhibitionMetaById({});
    setIsDiptychVisible(false);
    setActionMenuState(null);
    setHasActivated(isActiveRef.current);
    setHasCompletedInitialLoad(false);
  }, [space]);

  // Reconcile threshold whenever BOTH dismiss state and live count have settled (prevents async load race)
  useEffect(() => {
    if (!hasLoadedNeedsCount || dismissedThreshold < 0) return;
    const reconciled = reconcileIncrementalInboxThreshold(needsOrganizingCount, dismissedThreshold);
    if (reconciled !== dismissedThreshold) {
      setDismissedThreshold(reconciled);
      void persistDismissThreshold(reconciled);
    }
  }, [dismissedThreshold, hasLoadedNeedsCount, needsOrganizingCount, persistDismissThreshold]);

  useEffect(() => {
    if (isActive && !hasActivated) {
      setHasActivated(true);
    }
    if (!isActive) {
      setActionMenuState(null);
    }
  }, [hasActivated, isActive]);

  const isNeedsPanelVisible = shouldShowIncrementalInboxBanner(needsOrganizingCount, dismissedThreshold);

  const filterThreshold = isNeedsPanelVisible ? 120 : 60;
  useEffect(() => {
    filterThresholdSV.value = filterThreshold;
  }, [filterThreshold, filterThresholdSV]);

  useEffect(() => {
    if (space === 'personal') {
      setShowSweep(false);
      return;
    }
    const timer = setTimeout(() => {
      setShowSweep(false);
    }, 750);
    return () => clearTimeout(timer);
  }, [space]);

  const pageSize = space === 'personal' ? PERSONAL_IP_LIBRARY_PAGE_SIZE : NORMAL_IP_LIBRARY_PAGE_SIZE;

  const {
    items,
    isLoading,
    showSkeleton,
    isLoadingMore,
    errorMessage,
    loadMore,
    reload,
    setData,
  } = usePagedScreenLoad<IpListItem, undefined>(
    async (offset) => runWithDatabaseSpace(space, async (db) => {
      const page = await ipRepository.findLibraryItemsPage(db, {
        filter: activeFilter,
        includeTotalCount: false,
        orderBy: activeSortOrder,
        limit: pageSize,
        offset,
      });
      return { items: page.items, hasMore: page.hasMore };
    }),
    {
      requestKey: JSON.stringify([space, activeFilter, activeSortOrder, refreshKey]),
      getItemKey: (item) => item.id,
      initialMeta: undefined,
      formatError: (error) => `读取 IP 资产失败：${error instanceof Error ? error.message : '未知错误'}`,
      onLoadMoreError: (error) => showToast(error instanceof Error ? `加载更多 IP 失败：${error.message}` : '加载更多 IP 失败'),
      deferUntilInteractions: true,
      deferDelayMs: space === 'personal' ? 60 : 0,
      minSkeletonDurationMs: 0,
      skeletonShowDelayMs: space === 'personal' ? 120 : 0,
      enabled: hasActivated,
    }
  );

  useEffect(() => {
    if (hasActivated && !isLoading && !hasCompletedInitialLoad) {
      setHasCompletedInitialLoad(true);
    }
  }, [hasActivated, hasCompletedInitialLoad, isLoading]);

  useEffect(() => {
    if (!hasCompletedInitialLoad) {
      return;
    }
    let isMounted = true;
    let delayTimer: ReturnType<typeof setTimeout> | null = null;
    const statsDelayMs = space === 'personal' ? 500 : 120;
    const interaction = InteractionManager.runAfterInteractions(() => {
      delayTimer = setTimeout(() => {
        void runWithDatabaseSpace(space, async (db) => {
          try {
            const [count, totalIps] = await Promise.all([
              imageRepository.countNeedsOrganizing(db),
              ipRepository.count(db),
            ]);
            if (isMounted) {
              setNeedsOrganizingCount(count);
              setHasLoadedNeedsCount(true);
              setTotalIpCount(totalIps);
            }
          } catch {
          }
        }).catch(() => undefined);
      }, statsDelayMs);
    });
    return () => {
      isMounted = false;
      interaction.cancel();
      if (delayTimer !== null) clearTimeout(delayTimer);
    };
  }, [hasCompletedInitialLoad, space, refreshKey]);

  const itemIdsKey = useMemo(() => items.map((item) => item.id).join(','), [items]);
  useEffect(() => {
    const scopeKey = `${space}:${refreshKey}`;
    if (fetchedExhibitionMetaRef.current.scopeKey !== scopeKey) {
      const sameSpace = fetchedExhibitionMetaRef.current.scopeKey.startsWith(`${space}:`);
      fetchedExhibitionMetaRef.current = { scopeKey, ids: new Set() };
      // Preserve existing exhibition meta across same-space refreshKey bumps to avoid Home card flicker on return
      if (!sameSpace) {
        setExhibitionMetaById({});
      }
    }
    if (homeStyleMode !== 'gallery' || items.length === 0) {
      return;
    }
    const knownIds = fetchedExhibitionMetaRef.current.ids;
    const missingIds = items.map((item) => item.id).filter((id) => !knownIds.has(id));
    if (missingIds.length === 0) {
      return;
    }
    let isMounted = true;
    const requestSpace = space;
    const interaction = InteractionManager.runAfterInteractions(() => {
      void runWithDatabaseSpace(requestSpace, (db) => ipRepository.findExhibitionMetaByIpIds(db, missingIds))
        .then((meta) => {
          if (isMounted && fetchedExhibitionMetaRef.current.scopeKey === scopeKey) {
            for (const id of missingIds) {
              fetchedExhibitionMetaRef.current.ids.add(id);
            }
            setExhibitionMetaById((prev) => ({ ...prev, ...meta }));
          }
        })
        .catch(() => undefined);
    });
    return () => {
      isMounted = false;
      interaction.cancel();
    };
  }, [homeStyleMode, itemIdsKey, refreshKey, space]);

  useEffect(() => {
    setActiveFilter(initialFilter);
  }, [initialFilter, refreshKey]);

  const rightSlot = useMemo(
    () => (
      <Pressable
        accessibilityLabel="新建或导入"
        onPress={onCreateIp}
        style={({ pressed }) => [styles.newIpButton, pressed && { opacity: 0.95, transform: [{ scale: 0.95 }] }]}
      >
        <Ionicons name="add" size={18} color="#ffffff" />
        <Text style={styles.newIpButtonText}>新建IP</Text>
      </Pressable>
    ),
    [onCreateIp]
  );

  const isLibraryCompletelyEmpty = !isLoading && !errorMessage && items.length === 0 && activeFilter === 'all';
  const isSearchOrFilterEmpty = !isLoading && !errorMessage && items.length === 0 && !isLibraryCompletelyEmpty;

  const handleTogglePin = useCallback(async (ip: IpListItem) => {
    try {
      const nextPinned = !ip.isPinned;
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      setData((prev) => {
        const nextItems = prev.items.map((item) => (item.id === ip.id ? { ...item, isPinned: nextPinned } : item));
        const pinnedItems = nextItems.filter((item) => item.isPinned);
        const unpinnedItems = nextItems.filter((item) => !item.isPinned);
        return { ...prev, items: [...pinnedItems, ...unpinnedItems] };
      });
      await runWithDatabaseSpace(space, (db) => ipRepository.setPinned(db, ip.id, nextPinned));
    } catch (error) {
      showToast(ip.isPinned ? '取消置顶失败' : '置顶失败');
      void reload();
    }
  }, [space, reload, showToast, setData]);

  const handleMoveUp = useCallback((targetIp: IpListItem) => {
    const result = moveFlatItem(items, targetIp.id, 'up');
    if (!result) return;

    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setData((prev) => ({ ...prev, items: result.nextItems }));

    void runWithDatabaseSpace(space, (db) => ipRepository.updateSortOrders(db, result.updates)).catch((error) => {
      console.warn('Pixory move IP up failed.', error);
      showToast('调整排序失败');
      void reload();
    });
  }, [items, space, setData, showToast, reload]);

  const handleMoveDown = useCallback((targetIp: IpListItem) => {
    const result = moveFlatItem(items, targetIp.id, 'down');
    if (!result) return;

    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setData((prev) => ({ ...prev, items: result.nextItems }));
    if (result.unpinned) {
      showToast('已取消置顶并下移');
    }

    void runWithDatabaseSpace(space, (db) => ipRepository.updateSortOrders(db, result.updates)).catch((error) => {
      console.warn('Pixory move IP down failed.', error);
      showToast('调整排序失败');
      void reload();
    });
  }, [items, space, setData, showToast, reload]);

  const layoutItems = useMemo(() => {
    const result: LayoutItem[] = [];
    for (let i = 0; i < items.length; i++) {
      if (i === 0) {
        result.push({ type: 'hero', item: items[i], id: `hero-${items[i].id}` });
      } else if (i === 1 || i === 2) {
        result.push({ type: 'standard', item: items[i], id: `std-${items[i].id}` });
      } else {
        const row = [items[i]];
        if (i + 1 < items.length) {
          row.push(items[i + 1]);
        }
        result.push({ type: 'grid_row', items: row, id: `row-${items[i].id}` });
        i++; // Skip the next item as it's included in this row
      }
    }
    return result;
  }, [items]);

  const handleOptionsPress = useCallback((ip: IpListItem, pageX: number, pageY: number) => {
    setActionMenuState({ ip, anchorX: pageX, anchorY: pageY });
  }, []);

  const renderIpCard = useCallback(
    ({ item, index }: ListRenderItemInfo<LayoutItem>) => {
      if (item.type === 'hero' || item.type === 'standard') {
        return (
          <IPCard
            index={index}
            imagePriority={item.type === 'hero' ? 'high' : 'normal'}
            layoutVariant={item.type}
            ip={item.item}
            onOptionsPress={handleOptionsPress}
            onPress={onOpenIp}
            onImportPress={onImportIp}
            onEditPress={onEditIp}
            space={space}
          />
        );
      } else if (item.type === 'grid_row') {
        return (
          <View style={styles.gridRow}>
            <View style={styles.gridCol}>
              <IPCard
                index={index}
                layoutVariant="grid"
                ip={item.items[0]}
                onOptionsPress={handleOptionsPress}
                onPress={onOpenIp}
                onImportPress={onImportIp}
                onEditPress={onEditIp}
                space={space}
              />
            </View>
            <View style={styles.gridCol}>
              {item.items[1] ? (
                <IPCard
                  index={index}
                  layoutVariant="grid"
                  ip={item.items[1]}
                  onOptionsPress={handleOptionsPress}
                  onPress={onOpenIp}
                  onImportPress={onImportIp}
                  onEditPress={onEditIp}
                  space={space}
                />
              ) : null}
            </View>
          </View>
        );
      }
      return null;
    },
    [handleOptionsPress, onOpenIp, onImportIp, onEditIp, space]
  );

  const handleListLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    setListWidth((current) => (current === nextWidth ? current : nextWidth));
  }, []);

  function confirmMoveIpToTrash() {
    if (!trashIp) return;
    const ip = trashIp;
    setTrashIp(null);
    void (async () => {
      try {
        const result = await softDeleteIpToTrash(ip.id, space);
        if (result.ipDeletedCount === 0) throw new Error('没有找到这个 IP。');
        showToast(`已移入回收站，包含 ${result.imageDeletedCount} 项素材`);
        setData((prev) => ({ ...prev, items: prev.items.filter((item) => item.id !== ip.id) }));
      } catch (error) {
        showToast(error instanceof Error ? `移入回收站失败：${error.message}` : '移入回收站失败');
      }
    })();
  }

  function startMoveSpace(ip: IpListItem) {
    moveRequestIdRef.current += 1;
    setSpaceMoveIp(ip);
    setSpaceMoveVerifyVisible(false);
  }

  async function handleStartMoveVerify() {
    if (!spaceMoveIp || isMovingSpace) return;
    if (space === 'normal') {
      const requestId = moveRequestIdRef.current;
      try {
        const cfg = await getPersonalCredentialConfig();
        if (requestId !== moveRequestIdRef.current) return;
        if (!cfg.hasCredential) {
          showToast('请先前往「设置 → 密码与安全」创建隐私密码');
          return;
        }
        setSpaceMoveVerifyVisible(true);
      } catch {
        if (requestId === moveRequestIdRef.current) {
          showToast('读取隐私密码配置失败，请重试');
        }
      }
      return;
    }
    await confirmMoveSpace(spaceMoveIp, '');
  }

  async function confirmMoveSpace(ip = spaceMoveIp, password = '') {
    if (!ip || isMovingSpace) return;
    setIsMovingSpace(true);
    try {
      const result = await moveIpBetweenSpaces({
        ipId: ip.id,
        sourceSpace: space,
        targetSpace: space === 'normal' ? 'personal' : 'normal',
        personalPassword: password,
      });
      showToast(`已${space === 'normal' ? '移入隐私空间' : '移出隐私空间'}，包含 ${result.assetCount} 个素材`);
      setSpaceMoveVerifyVisible(false);
      setSpaceMoveIp(null);
      setData((prev) => ({ ...prev, items: prev.items.filter((item) => item.id !== ip.id) }));
    } catch (error) {
      if (space === 'normal') {
        throw error;
      }
      showToast(error instanceof Error ? `空间迁移失败：${error.message}` : '空间迁移失败');
    } finally {
      setIsMovingSpace(false);
    }
  }

  const isDefaultOrder = activeSortOrder === 'default' && activeFilter === 'all';
  const { canMoveUp: canIpMoveUp, canMoveDown: canIpMoveDown } = useMemo(() => {
    if (!actionMenuState) return { canMoveUp: false, canMoveDown: false };
    return getFlatItemMoveBoundaries(items, actionMenuState.ip.id);
  }, [actionMenuState, items]);

  const listHeaderElement = useMemo(
    () => (
      <View style={styles.topArea}>
        <View style={[styles.headerTitleRow, { paddingHorizontal: 10 }]}>
          <HomeBrandHeader readyToFetch={hasCompletedInitialLoad} space={space} refreshKey={refreshKey} />
          {rightSlot}
        </View>
        <View style={{ paddingHorizontal: 10 }}>
          <Pressable style={styles.searchContainer} onPress={onOpenGlobalSearch}>
            <Ionicons name="search" size={17} color="#444748" />
            <Text style={styles.searchInputPlaceholder}>搜索 IP企划 / 标签 / 角色 / 备注...</Text>
          </Pressable>
        </View>
        {isNeedsPanelVisible && (
          <View style={{ paddingHorizontal: 10 }}>
            <Pressable onPress={onOpenNeedsOrganizing} style={styles.needsPanel}>
              <View style={styles.needsIcon}>
                <Ionicons color={colors.primary.active} name="albums-outline" size={17} />
              </View>
              <Text numberOfLines={1} style={styles.needsText}>待整理 {needsOrganizingCount} 项</Text>
              <Ionicons color={colors.text.secondary} name="chevron-forward" size={15} />
              <Pressable
                hitSlop={15}
                onPress={(e) => {
                  e.stopPropagation();
                  setDismissedThreshold(needsOrganizingCount);
                  void persistDismissThreshold(needsOrganizingCount);
                }}
                style={styles.needsCloseButton}
              >
                <Ionicons color={colors.text.tertiary} name="close" size={18} />
              </Pressable>
            </Pressable>
          </View>
        )}
        <View style={styles.filterRow}>
          <FlatList
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.filterPillsList}
            contentContainerStyle={styles.filterPillsRow}
            data={FILTER_OPTIONS}
            keyExtractor={item => item.key}
            renderItem={({ item }) => (
              <Pressable
                onPress={() => setActiveFilter(item.key)}
                style={activeFilter === item.key ? styles.filterPillActive : styles.filterPill}
              >
                <Text style={activeFilter === item.key ? styles.filterPillTextActive : styles.filterPillText}>
                  {item.label}
                </Text>
                {item.key === 'all' && (
                  <Text style={[
                    styles.filterPillCount,
                    activeFilter === item.key ? { color: 'rgba(255,255,255,0.8)' } : undefined
                  ]}>
                    {totalIpCount}
                  </Text>
                )}
              </Pressable>
            )}
          />
          {onOpenGlobalAssets ? (
            <Pressable
              accessibilityLabel="查看跨 IP 全部素材"
              accessibilityRole="button"
              hitSlop={6}
              onPress={onOpenGlobalAssets}
              style={({ pressed }) => [
                styles.globalAssetsButton,
                pressed && styles.globalAssetsButtonPressed,
              ]}
            >
              <Ionicons color={colors.text.title} name="images-outline" size={13} />
              <Text numberOfLines={1} style={styles.globalAssetsButtonText}>全部素材</Text>
            </Pressable>
          ) : null}
          <IpSortMenuButton orderBy={activeSortOrder} onChange={setActiveSortOrder} />
        </View>
      </View>
    ),
    [
      activeFilter,
      activeSortOrder,
      hasCompletedInitialLoad,
      isNeedsPanelVisible,
      needsOrganizingCount,
      onOpenGlobalAssets,
      onOpenGlobalSearch,
      onOpenNeedsOrganizing,
      refreshKey,
      rightSlot,
      setActiveSortOrder,
      space,
      totalIpCount,
    ]
  );

  return (
    <>
    {homeStyleMode === 'gallery' ? (
      <HomeGallerySpreadView
        activeFilter={activeFilter}
        activeSortOrder={activeSortOrder}
        errorMessage={errorMessage}
        exhibitionMetaById={exhibitionMetaById}
        floatingFooterHeight={floatingFooterHeight}
        footer={footer}
        isActive={isActive}
        isLoading={isLoading}
        showSkeleton={showSkeleton}
        isLoadingMore={isLoadingMore}
        isNeedsPanelVisible={isNeedsPanelVisible}
        items={items}
        needsOrganizingCount={needsOrganizingCount}
        onChangeFilter={setActiveFilter}
        onChangeSortOrder={setActiveSortOrder}
        onCreateIp={onCreateIp}
        onDismissNeedsPanel={() => {
          setDismissedThreshold(needsOrganizingCount);
          void persistDismissThreshold(needsOrganizingCount);
        }}
        onLoadMore={loadMore}
        onOpenDiptych={() => {
          if (onOpenDiptych) {
            onOpenDiptych();
          } else {
            setIsDiptychVisible(true);
          }
        }}
        onOpenExhibitionHub={() => setIsGlobalExhibitionHubVisible(true)}
        onOpenGlobalAssets={onOpenGlobalAssets}
        onOpenGlobalSearch={onOpenGlobalSearch}
        onOpenIp={onOpenIp}
        onOpenNeedsOrganizing={onOpenNeedsOrganizing}
        onOptionsPress={handleOptionsPress}
        onReload={reload}
        space={space}
        totalIpCount={totalIpCount}
      />
    ) : (
    <ScreenScaffold
      backgroundColor="#f9f9f9"
      footer={footer}
      showHeader={false}
      fullScreen={true}
      contentContainerStyle={{ paddingHorizontal: 0, gap: 0, paddingBottom: 0 }}
    >
      <AnimatedFlatList
        onScroll={handleListScroll}
        scrollEventThrottle={16}
        onLayout={handleListLayout}
        contentContainerStyle={[styles.grid, items.length === 0 && styles.emptyGrid, { paddingTop: insets.top, paddingHorizontal: 6, paddingBottom: floatingFooterHeight + 4 }]}
        data={layoutItems}
        initialNumToRender={3}
        keyExtractor={(item: any) => item.id}
        ListHeaderComponent={listHeaderElement}
        ListEmptyComponent={
          isLoading ? (
            showSkeleton ? <IPCardSkeleton active={isActive} /> : null
          ) : isLibraryCompletelyEmpty ? (
            <HomeEmptyState onCreate={onCreateIp} />
          ) : isSearchOrFilterEmpty && activeFilter === 'favorite' ? (
            <HomeEmptyState 
              title="暂无收藏" 
              description="点击编辑 IP 将其添加到收藏。"
              actionLabel="返回全部"
              onCreate={() => setActiveFilter('all')} 
            />
          ) : isSearchOrFilterEmpty && activeFilter === 'recent' ? (
            <HomeEmptyState 
              title="暂无最近更新" 
              description="你的库中暂时没有 IP 或最近没有任何更新记录。"
              actionLabel="返回全部"
              onCreate={() => setActiveFilter('all')} 
            />
          ) : (
            <PageStateBlock
              emptyActionLabel={commonButtonCopy.createIp}
              emptyDescription={'当前筛选下没有 IP。'}
              emptyContainerStyle={styles.emptyGuideOffset}
              emptyIconName="archive-outline"
              emptyTitle={'空空如也'}
              errorMessage={errorMessage}
              errorTitle={commonErrorCopy.listUnavailableTitle}
              isEmpty={isSearchOrFilterEmpty}
              emptyVariant="card"
              loading={false}
              onEmptyAction={onCreateIp}
              onRetry={reload}
            >
              <View />
            </PageStateBlock>
          )
        }
        ListFooterComponent={isLoadingMore ? <ActivityIndicator color={colors.primary.default} style={styles.loadingMore} /> : null}
        maxToRenderPerBatch={2}
        onEndReached={loadMore}
        onEndReachedThreshold={0.5}
        removeClippedSubviews={Platform.OS === 'android'}
        renderItem={renderIpCard as any}
        showsVerticalScrollIndicator={false}
        style={styles.list}
        updateCellsBatchingPeriod={60}
        windowSize={4}
      />

      <View style={{ position: 'absolute', top: 0, left: 0, right: 0 }} pointerEvents="box-none">
        {/* Status bar is always covered by a solid background to prevent overlap */}
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top, backgroundColor: '#f9f9f9', zIndex: 1 }} />
        
        {/* Sticky header background animates its opacity */}
        <Reanimated.View style={[{ position: 'absolute', top: insets.top, left: 0, right: 0, height: 52, backgroundColor: '#f9f9f9', zIndex: 1 }, headerBgAnimatedStyle]} pointerEvents="none" />
        
        <View style={{ paddingTop: insets.top, height: insets.top + 52, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', zIndex: 2 }} pointerEvents="box-none">
           <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }} pointerEvents="box-none">
             <Reanimated.View style={stage2AnimatedStyle}>
                <Pressable onPress={onOpenGlobalSearch} style={{ height: 28, paddingHorizontal: 10, borderRadius: 14, backgroundColor: '#f3f3f4', flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Ionicons name="search" size={15} color="#5e5e5e" />
                  <Text style={{ fontSize: 11, fontWeight: '600', color: '#646464', display: listWidth < 350 ? 'none' : 'flex' }}>快速检索...</Text>
                </Pressable>
             </Reanimated.View>
           </View>
           <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }} pointerEvents="box-none">
             <Reanimated.View style={stage3AnimatedStyle}>
                <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: '#f3f3f4', borderRadius: 14, padding: 2 }}>
                  {FILTER_OPTIONS.map(item => (
                    <Pressable
                      key={item.key}
                      onPress={() => setActiveFilter(item.key)}
                      style={[
                        { height: 24, paddingHorizontal: 10, borderRadius: 12, justifyContent: 'center', alignItems: 'center' },
                        activeFilter === item.key && { backgroundColor: '#ffffff' }
                      ]}
                    >
                      <Text style={{ fontSize: 11, fontWeight: '600', color: activeFilter === item.key ? '#000000' : '#5e5e5e' }}>{item.label}</Text>
                    </Pressable>
                  ))}
                </View>
             </Reanimated.View>
             <Reanimated.View style={stage1AnimatedStyle}>
                <Pressable onPress={onCreateIp} style={{ height: 28, paddingHorizontal: 10, borderRadius: 14, backgroundColor: '#000000', flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <Ionicons name="add" size={14} color="#ffffff" />
                  <Text style={{ fontSize: 11, fontWeight: '600', color: '#ffffff' }}>新建</Text>
                </Pressable>
             </Reanimated.View>
           </View>
        </View>
      </View>
    </ScreenScaffold>
    )}
    <LazyMountedOverlay visible={Boolean(trashIp)}>
    <AppDialog
      danger
      message={trashIp ? `将「${trashIp.name}」移入回收站，并软删除该 IP 下全部图片。原图和缩略图仍保留在 Pixory 本地私有存储。` : ''}
      onClose={() => setTrashIp(null)}
      onPrimary={confirmMoveIpToTrash}
      presentation={space === 'personal' ? 'portal' : 'modal'}
      primaryLabel="移入回收站"
      space={space}
      title="移入回收站"
      visible={Boolean(trashIp)}
    />
    </LazyMountedOverlay>
    <LazyMountedOverlay visible={Boolean(spaceMoveIp) && !spaceMoveVerifyVisible}>
    <AppDialog
      message={
        spaceMoveIp
          ? space === 'normal'
            ? `将「${spaceMoveIp.name}」移入隐私空间。下一步需验证隐私密码，复制和校验完成后才会清理普通空间数据。`
            : `将「${spaceMoveIp.name}」移出隐私空间。移出后普通空间下任何人可见，无需密码即可查看。`
          : ''
      }
      onClose={() => {
        if (!isMovingSpace) {
          moveRequestIdRef.current += 1;
          setSpaceMoveIp(null);
          setSpaceMoveVerifyVisible(false);
        }
      }}
      onPrimary={() => void handleStartMoveVerify()}
      presentation={space === 'personal' ? 'portal' : 'modal'}
      primaryDisabled={isMovingSpace}
      primaryLabel={
        isMovingSpace
          ? '正在迁移'
          : space === 'normal'
          ? '验证并移入'
          : '移出隐私空间'
      }
      space={space}
      title={space === 'normal' ? '移入隐私空间' : '移出隐私空间'}
      visible={Boolean(spaceMoveIp) && !spaceMoveVerifyVisible}
    />
    </LazyMountedOverlay>
    <LazyMountedOverlay visible={spaceMoveVerifyVisible}>
      <PersonalUnlockModal
        biometricPromptTitle="验证指纹以移入隐私空间"
        description={
          spaceMoveIp
            ? `将「${spaceMoveIp.name}」移入隐私空间，校验完成后清理普通空间数据。`
            : '请验证隐私密码以继续移动。'
        }
        hasCredential={true}
        hideActions={true}
        loading={isMovingSpace}
        onChangePassword={async () => {}}
        onClose={() => {
          if (!isMovingSpace) {
            setSpaceMoveVerifyVisible(false);
            setSpaceMoveIp(null);
          }
        }}
        onResetPersonalData={async () => {}}
        onSetup={async () => {}}
        onUnlock={async (secret) => {
          await confirmMoveSpace(spaceMoveIp, secret);
        }}
        title="验证隐私密码"
        visible={spaceMoveVerifyVisible}
      />
    </LazyMountedOverlay>
    <AnchoredContextMenu
      layout="grid"
      presentation="portal"
      space={space}
      actions={actionMenuState ? [
        ...(homeStyleMode === 'gallery' && onImportIp ? [{
          key: 'import',
          label: '导入素材',
          icon: 'add-circle-outline' as const,
          onPress: () => onImportIp(actionMenuState.ip.id),
        }] : []),
        {
          key: 'edit',
          label: '编辑',
          icon: 'create-outline',
          onPress: () => onEditIp?.(actionMenuState.ip.id),
        },
        {
          key: 'pin',
          label: actionMenuState.ip.isPinned ? '取消置顶' : '置顶',
          icon: actionMenuState.ip.isPinned ? 'pin' : 'pin-outline',
          selected: actionMenuState.ip.isPinned,
          onPress: () => void handleTogglePin(actionMenuState.ip),
        },
        {
          key: 'space',
          label: space === 'normal' ? '隐私空间' : '移出隐私',
          icon: space === 'normal' ? 'lock-closed-outline' : 'lock-open-outline',
          onPress: () => startMoveSpace(actionMenuState.ip),
        },
        {
          key: 'trash',
          label: '回收站',
          icon: 'archive-outline',
          onPress: () => setTrashIp(actionMenuState.ip),
        },
        ...(onStartChatWithIp ? [{
          key: 'chat',
          label: '聊天',
          icon: 'chatbubble-ellipses-outline' as const,
          onPress: () => {
            onStartChatWithIp(actionMenuState.ip.id, actionMenuState.ip.name);
            setActionMenuState(null);
          },
        }] : []),
        ...(isDefaultOrder ? [
          {
            key: 'move-up',
            label: '上移',
            icon: 'arrow-up-outline' as const,
            disabled: !canIpMoveUp,
            onPress: () => handleMoveUp(actionMenuState.ip),
          },
          {
            key: 'move-down',
            label: '下移',
            icon: 'arrow-down-outline' as const,
            disabled: !canIpMoveDown,
            onPress: () => handleMoveDown(actionMenuState.ip),
          },
        ] : []),
      ] : []}
      anchorX={actionMenuState?.anchorX ?? 0}
      anchorY={actionMenuState?.anchorY ?? 0}
      dismissAccessibilityLabel="关闭菜单"
      onClose={() => setActionMenuState(null)}
      visible={Boolean(actionMenuState)}
    />
      <ParallaxLightSweep active={isActive && showSweep} fadeOutDuration={750} opacity={0.35} visible={isActive && showSweep} />
      <LazyMountedOverlay visible={isDiptychVisible}>
        <DiptychReaderModal
          onClose={() => setIsDiptychVisible(false)}
          onMutated={() => void reload()}
          onOpenImage={
            onOpenImage
              ? (img: ImageListItem) =>
                  onOpenImage(img.id, {
                    type: 'ip-all',
                    ipId: img.ipId,
                    filter: { type: 'all' },
                    orderBy: 'createdAtDesc',
                    space,
                  })
              : undefined
          }
          onToast={showToast}
          space={space}
          visible={isDiptychVisible}
        />
      </LazyMountedOverlay>
      <HomeGlobalExhibitionHost
        onCloseHub={() => setIsGlobalExhibitionHubVisible(false)}
        onMutated={() => void reload()}
        onOpenImage={onOpenImage}
        onReopenHub={() => setIsGlobalExhibitionHubVisible(true)}
        onToast={showToast}
        refreshKey={refreshKey}
        space={space}
        visible={isGlobalExhibitionHubVisible}
      />
    </>
  );
});

// Module-level constant: device total disk capacity (constant for the session).
let cachedTotalDiskCapacity: number | null = null;
const cachedFastMediaBytes = new Map<PixorySpace, number>();

/** Clears the cached Home media byte count for a space (e.g., when locking Personal space). */
export function clearFastMediaBytesCache(space?: PixorySpace): void {
  if (space) {
    cachedFastMediaBytes.delete(space);
  } else {
    cachedFastMediaBytes.clear();
  }
}

registerPersonalSessionCleanup('homeFastMediaBytes', () => clearFastMediaBytesCache('personal'));

function getCachedFastMediaText(space: PixorySpace): string {
  const cached = cachedFastMediaBytes.get(space);
  return cached !== undefined ? formatGB(cached) : '... GB';
}

function formatGB(bytes: number): string {
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

function HomeBrandHeader({ space, refreshKey, readyToFetch = true }: { space: PixorySpace; refreshKey?: number; readyToFetch?: boolean }) {
  const [appUsedText, setAppUsedText] = useState(() => getCachedFastMediaText(space));
  const [totalDiskText, setTotalDiskText] = useState(() =>
    cachedTotalDiskCapacity !== null ? formatGB(cachedTotalDiskCapacity) : '... GB'
  );

  useEffect(() => {
    setAppUsedText(getCachedFastMediaText(space));
    if (!readyToFetch) {
      return;
    }
    let mounted = true;
    let delayTimer: ReturnType<typeof setTimeout> | null = null;
    async function fetchStorage() {
      try {
        // Home header exclusively reports library media SQL sum + total disk capacity.
        const [totalCapacity, totalBytes] = await Promise.all([
          cachedTotalDiskCapacity !== null
            ? Promise.resolve(cachedTotalDiskCapacity)
            : FileSystem.getTotalDiskCapacityAsync().then((v) => {
                cachedTotalDiskCapacity = v;
                return v;
              }),
          getFastStorageUsageBytes(space),
        ]);
        cachedFastMediaBytes.set(space, totalBytes);
        if (mounted) {
          setTotalDiskText(formatGB(totalCapacity));
          setAppUsedText(formatGB(totalBytes));
        }
      } catch (error) {
        console.warn('Failed to fetch disk storage:', error);
      }
    }
    const fetchDelayMs = space === 'personal' ? 700 : 0;
    const interaction = InteractionManager.runAfterInteractions(() => {
      if (fetchDelayMs > 0) {
        delayTimer = setTimeout(() => {
          if (mounted) {
            void fetchStorage();
          }
        }, fetchDelayMs);
      } else {
        void fetchStorage();
      }
    });
    return () => {
      mounted = false;
      interaction.cancel();
      if (delayTimer !== null) {
        clearTimeout(delayTimer);
      }
    };
  }, [readyToFetch, space, refreshKey]);

  return (
    <View style={styles.brandHeaderContainer}>
      <Text style={styles.brandGreetingText}>Pixory</Text>
      <Text numberOfLines={1} style={styles.brandSubtitleText}>{appUsedText} / {totalDiskText}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  brandHeaderContainer: {
    justifyContent: 'center',
    gap: 3,
  },
  brandGreetingText: {
    ...typography.textStyles.brandWordmark,
    color: '#000000',
  },
  brandSubtitleText: {
    fontFamily: typography.family.mono,
    fontSize: 10,
    color: '#747878',
    letterSpacing: 0.8,
  },
  newIpButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#000000',
    borderRadius: 8,
    height: 36,
    paddingHorizontal: 12,
    gap: 4,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
    elevation: 2,
  },
  newIpButtonText: {
    color: '#ffffff',
    fontFamily: typography.family.sansMedium,
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.5,
  },
  headerTitleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingBottom: 12 },
  topArea: {
    gap: 12,
    paddingHorizontal: 0,
    paddingTop: 8,
    paddingBottom: 4,
  },
  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 36,
    backgroundColor: '#f3f3f4',
    borderRadius: 8,
    paddingHorizontal: 12,
    gap: 4,
    shadowColor: '#000',
    shadowOpacity: 0.05,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  searchInputPlaceholder: {
    flex: 1,
    fontFamily: typography.family.sans,
    fontSize: 13,
    color: '#747878',
  },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: 4,
  },
  filterPillsList: {
    flex: 1,
    marginRight: spacing[1.5],
  },
  filterPillsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  filterPill: {
    height: 28,
    paddingHorizontal: 12,
    borderRadius: 4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    backgroundColor: '#ffffff',
    shadowColor: '#000',
    shadowOpacity: 0.05,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  filterPillActive: {
    height: 28,
    paddingHorizontal: 12,
    borderRadius: 4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    backgroundColor: '#000000',
  },
  filterPillText: {
    fontFamily: typography.family.sans,
    fontSize: 11,
    fontWeight: '500',
    color: '#1a1c1c',
  },
  filterPillTextActive: {
    fontFamily: typography.family.sansMedium,
    fontSize: 11,
    fontWeight: '600',
    color: '#ffffff',
  },
  filterPillCount: {
    fontSize: 10,
    fontFamily: typography.family.mono,
    color: '#747878',
    opacity: 0.8,
  },
  filterSpacer: {
    flex: 1,
  },
  globalAssetsButton: {
    alignItems: 'center',
    backgroundColor: colors.background.surface,
    borderColor: colors.border.subtle,
    borderRadius: radius.xs,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    flexShrink: 0,
    gap: spacing[1],
    height: 28,
    justifyContent: 'center',
    marginRight: spacing[1.5],
    paddingHorizontal: spacing[2],
  },
  globalAssetsButtonPressed: {
    opacity: 0.72,
  },
  globalAssetsButtonText: {
    ...typography.textStyles.micro,
    color: colors.text.title,
    fontFamily: typography.family.sansMedium,
    fontWeight: '600',
  },
  needsPanel: {
    alignItems: 'center',
    backgroundColor: colors.background.surface,
    borderColor: colors.border.subtle,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[2],
    minHeight: 46,
    paddingHorizontal: spacing[3],
  },
  needsIcon: {
    alignItems: 'center',
    backgroundColor: colors.primary.weak,
    borderRadius: radius.sm,
    height: 30,
    justifyContent: 'center',
    width: 30,
  },
  needsCloseButton: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: spacing[2],
  },
  needsText: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.title,
    flex: 1,
  },
  emptyWrap: {
    flex: 1,
    paddingTop: 12,
  },
  emptyGuideOffset: {
    paddingTop: spacing[8],
  },
  grid: {
    /* dynamic paddingBottom applied inline */
  },
  gridRow: {
    flexDirection: 'row',
    
    paddingBottom: 16,
    gap: 12,
  },
  gridCol: {
    flex: 1,
  },
  emptyGrid: {
    flexGrow: 1,
  },
  list: {
    flex: 1,
  },
  loadingMore: {
    marginVertical: spacing[4],
  },
  passwordInput: {
    ...typography.textStyles.body,
    backgroundColor: colors.background.input,
    borderColor: colors.border.default,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    color: colors.text.body,
    height: 48,
    marginTop: spacing[2],
    paddingHorizontal: spacing[3],
  },
});





