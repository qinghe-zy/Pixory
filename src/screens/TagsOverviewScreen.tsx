import { Ionicons } from '@expo/vector-icons';
import type { ComponentType, ReactNode } from 'react';
import { memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type FlatListProps,
  type LayoutChangeEvent,
} from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppActionSheet } from '../components/AppActionSheet';
import { AppDialog } from '../components/AppDialog';
import { FloatingFooterContext } from '../components/AppScreen';
import {
  GlassPanelSurface,
  GlassPillOverlay,
  glassPillStyles,
  glassSurfaceColors,
  glassTypographyShadow,
  type GallerySurfaceTone,
} from '../components/GlassPillSurface';
import {
  ImmersiveBottomGlassEdge,
  ImmersiveGlassIconButton,
  ImmersivePageBackdrop,
} from '../components/ImmersiveIpGalleryChrome';
import { TagSkeleton } from '../components/TagSkeleton';
import { PageStateBlock } from '../components/PageStateBlock';
import { SearchBar } from '../components/SearchBar';
import { SearchStyleTagCard } from '../components/SearchStyleTagCard';
import { ScreenScaffold } from '../components/ScreenScaffold';
import { SmartCompletionInput, TagMergeDialog, type MergeableTagSummary } from '../components/taxonomy';
import { TAG_NAME_MAX_LENGTH } from '../constants/limits';
import { runWithDatabaseSpace, tagRepository, type PixorySpace, type TagSortOrder, type TagUsageItem } from '../database';
import { colors, metrics, radius, rhythm, shadows, spacing, typography } from '../design/tokens';
import { useGlobalTagCatalog } from '../hooks/taxonomy/useGlobalTagCatalog';
import { useOrganizeBackdrop } from '../hooks/useOrganizeBackdrop';
import { usePagedScreenLoad } from '../hooks/usePagedScreenLoad';
import { useCompactHeaderAnimation } from '../hooks/useCompactHeaderAnimation';
import { useOrganizePageStylePreference } from '../services/aiChatPreferences';
import {
  buildTagCompletionCandidates,
  deleteUnusedTagsAndNotify,
  emitTaxonomyChanged,
  renameTagSafely,
  subscribeTaxonomyChanged,
} from '../taxonomy';
import { useToast } from '../components/AppToast';
import { OrganizeSegmentedControl, protoColors, type OrganizeMode } from '../components/OrganizeShared';
import { globalScrollState, createScrollHandlers } from '../utils/scrollState';

const AnimatedTagFlatList = Animated.createAnimatedComponent(
  FlatList as ComponentType<FlatListProps<TagUsageItem>>,
);

interface TagsOverviewScreenProps {
  space?: PixorySpace;
  isActive?: boolean;
  refreshToken: number;
  footer?: ReactNode;
  mode?: OrganizeMode;
  onSelectMode?: (mode: OrganizeMode) => void;
  onOpenTag: (tagId: number) => void;
  onBack?: () => void;
}

const TAG_PAGE_SIZE = 60;
const PERSONAL_TAG_PAGE_SIZE = 30;

interface TagOverviewMeta {
  popularTags: TagUsageItem[];
  recentTags: TagUsageItem[];
  unusedCount: number;
}

const INITIAL_TAG_OVERVIEW_META: TagOverviewMeta = {
  popularTags: [],
  recentTags: [],
  unusedCount: 0,
};

const TAG_SORT_OPTIONS: Array<{ key: TagSortOrder; label: string }> = [
  { key: 'countDesc', label: '按热度' },
  { key: 'recentDesc', label: '最近使用' },
  { key: 'nameAsc', label: '按名称' },
];

const MemoTagCardItem = memo(function MemoTagCardItem({
  tag,
  variant,
  selected,
  isSelectionMode,
  tone = 'default',
  onPressTag,
  onLongPressTag,
}: {
  tag: TagUsageItem;
  variant: 'pill' | 'card';
  selected: boolean;
  isSelectionMode: boolean;
  tone?: GallerySurfaceTone;
  onPressTag: (tag: TagUsageItem) => void;
  onLongPressTag: (tag: TagUsageItem) => void;
}) {
  const handlePress = useCallback(() => onPressTag(tag), [onPressTag, tag]);
  const handleLongPress = useCallback(() => onLongPressTag(tag), [onLongPressTag, tag]);
  return (
    <SearchStyleTagCard
      count={tag.imageCount}
      isSelectionMode={isSelectionMode}
      name={tag.name}
      onLongPress={handleLongPress}
      onPress={handlePress}
      selected={selected}
      tone={tone}
      variant={variant}
    />
  );
});

export function TagsOverviewScreen({ space = 'normal', isActive = true, refreshToken, footer, mode, onSelectMode, onOpenTag, onBack }: TagsOverviewScreenProps) {
  const { showToast } = useToast();
  const insets = useSafeAreaInsets();
  const statusBarHeight = Platform.OS === 'android'
    ? Math.max(StatusBar.currentHeight ?? 0, insets.top)
    : insets.top;
  const floatingFooterHeight = useContext(FloatingFooterContext);
  const { width: windowWidth } = useWindowDimensions();
  const [organizeStyleMode] = useOrganizePageStylePreference(space);
  const isImmersive = organizeStyleMode === 'immersive';
  const surfaceTone: GallerySurfaceTone = isImmersive ? 'glass' : 'default';
  const flatListRef = useRef<FlatList<TagUsageItem> | null>(null);
  const listViewportHeightRef = useRef(0);
  const [searchText, setSearchText] = useState('');
  const [debouncedSearchText, setDebouncedSearchText] = useState('');
  const [sortBy, setSortBy] = useState<TagSortOrder>('countDesc');
  const [onlyUnused, setOnlyUnused] = useState(false);
  const [actionTag, setActionTag] = useState<TagUsageItem | null>(null);
  const [deleteTag, setDeleteTag] = useState<TagUsageItem | null>(null);
  const [renameTag, setRenameTag] = useState<TagUsageItem | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameErrorMessage, setRenameErrorMessage] = useState<string | null>(null);
  const [isSubmittingRename, setIsSubmittingRename] = useState(false);
  const [createTagValue, setCreateTagValue] = useState('');
  const [createErrorMessage, setCreateErrorMessage] = useState<string | null>(null);
  const [isSubmittingCreate, setIsSubmittingCreate] = useState(false);
  const [isCreateDialogVisible, setIsCreateDialogVisible] = useState(false);
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedTagIds, setSelectedTagIds] = useState<number[]>([]);
  const [isBatchDeleteDialogVisible, setIsBatchDeleteDialogVisible] = useState(false);
  const [isCleanUnusedDialogVisible, setIsCleanUnusedDialogVisible] = useState(false);
  const [isCleaningUnused, setIsCleaningUnused] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const isDeletingRef = useRef(false);
  const [mergeState, setMergeState] = useState<{
    sourceTags: MergeableTagSummary[];
    initialTargetName?: string;
  } | null>(null);
  const [hasActivated, setHasActivated] = useState(isActive);
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;
  const tagPageSize = space === 'personal' ? PERSONAL_TAG_PAGE_SIZE : TAG_PAGE_SIZE;
  const {
    coverUri: backdropCoverUri,
    coverBlurRadius: backdropCoverBlurRadius,
    theme: backdropTheme,
  } = useOrganizeBackdrop({
    enabled: isImmersive && hasActivated,
    refreshToken,
    space,
  });

  const { catalog: completionCatalog } = useGlobalTagCatalog(space, {
    enabled: isCreateDialogVisible || Boolean(renameTag),
  });
  const completionCatalogTags = completionCatalog.allTags;
  const hasExactCreateConflict = useMemo(() => {
    const normalized = createTagValue.trim().toLowerCase();
    if (!normalized) {
      return false;
    }
    return completionCatalogTags.some((tag) => tag.name.trim().toLowerCase() === normalized);
  }, [completionCatalogTags, createTagValue]);

  const createCompletionCandidates = useMemo(
    () =>
      buildTagCompletionCandidates(completionCatalogTags, {
        markAllAsConflict: true,
        conflictLabel: '已存在',
      }),
    [completionCatalogTags],
  );

  const renameCompletionCandidates = useMemo(
    () =>
      buildTagCompletionCandidates(completionCatalogTags, {
        excludeNames: renameTag ? [renameTag.name] : [],
        markAllAsConflict: true,
        conflictLabel: '已存在 · 将引导合并',
      }),
    [completionCatalogTags, renameTag],
  );

  const {
    items: tags,
    hasMore,
    meta: { popularTags, recentTags, unusedCount },
    isLoading,
    isLoadingMore,
    errorMessage,
    loadMore,
    reload,
  } = usePagedScreenLoad<TagUsageItem, TagOverviewMeta>(
    (offset) => runWithDatabaseSpace(space, async (db) => {
      const page = await tagRepository.findUsageOverviewPage(db, {
        limit: tagPageSize,
        offset,
        onlyUnused,
        searchText: debouncedSearchText,
        sortBy,
      });
      if (offset > 0) {
        return { items: page.items, hasMore: page.hasMore };
      }
      if (debouncedSearchText.trim() || onlyUnused) {
        const nextUnusedCount = await tagRepository.findUnusedCount(db);
        return {
          items: page.items,
          hasMore: page.hasMore,
          meta: { popularTags: [], recentTags: [], unusedCount: nextUnusedCount },
        };
      }
      const [nextPopularTags, nextRecentTags, nextUnusedCount] = await Promise.all([
        tagRepository.findPopular(db, 6),
        tagRepository.findRecentlyUsed(db, 6),
        tagRepository.findUnusedCount(db),
      ]);
      return {
        items: page.items,
        hasMore: page.hasMore,
        meta: {
          popularTags: nextPopularTags,
          recentTags: nextRecentTags,
          unusedCount: nextUnusedCount,
        },
      };
    }),
    {
      deferUntilInteractions: true,
      deferDelayMs: space === 'personal' ? 60 : 0,
      minSkeletonDurationMs: 0,
      skeletonShowDelayMs: space === 'personal' ? 120 : 0,
      enabled: hasActivated,
      requestKey: JSON.stringify(['TagsOverviewScreen:tags', space, debouncedSearchText.trim(), sortBy, onlyUnused, refreshToken]),
      getItemKey: (tag) => tag.id,
      initialMeta: INITIAL_TAG_OVERVIEW_META,
      formatError: (error) => {
        const message = error instanceof Error ? error.message : '未知错误';
        return `读取标签总览失败：${message}`;
      },
      onLoadMoreError: (error) => {
        showToast(error instanceof Error ? `加载更多标签失败：${error.message}` : '加载更多标签失败');
      },
    }
  );

  useEffect(() => {
    return subscribeTaxonomyChanged(space, (domain) => {
      if (domain === 'tags' || domain === 'all') {
        reload();
      }
    });
  }, [reload, space]);

  const visibleTags = tags;
  const shouldShowPopular = !debouncedSearchText.trim() && !onlyUnused && popularTags.length > 0;
  const shouldShowRecent = !debouncedSearchText.trim() && !onlyUnused && recentTags.length > 0;
  const selectedTagIdSet = useMemo(() => new Set(selectedTagIds), [selectedTagIds]);
  const allSelected = visibleTags.length > 0 && visibleTags.every((tag) => selectedTagIdSet.has(tag.id));
  const selectedCount = selectedTagIds.length;
  const scrollHandlers = useMemo(() => createScrollHandlers(), []);
  const scrollY = useSharedValue(0);

  const { compactHeaderStyle, compactAnimatedProps, heroAnimatedProps } = useCompactHeaderAnimation(scrollY, {
    threshold: [10, 30],
    translateYRange: [-10, 0],
  });

  const handleScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      'worklet';
      scrollY.value = event.contentOffset.y;
    },
  });

  const expandedHeaderStyle = useAnimatedStyle(() => {
    const opacity = interpolate(scrollY.value, [0, 20], [1, 0], Extrapolation.CLAMP);
    return { opacity };
  });

  useEffect(() => {
    scrollY.value = 0;
    flatListRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [debouncedSearchText, scrollY, space]);

  useEffect(() => {
    if (!isLoading && visibleTags.length === 0) {
      scrollY.value = 0;
    }
  }, [isLoading, scrollY, visibleTags.length]);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearchText(searchText), 250);
    return () => clearTimeout(timer);
  }, [searchText]);

  useEffect(() => {
    clearSelectionMode();
    setRenameTag(null);
    setRenameValue('');
    setActionTag(null);
    setDeleteTag(null);
    setMergeState(null);
    setIsCleanUnusedDialogVisible(false);
    setIsBatchDeleteDialogVisible(false);
  }, [debouncedSearchText, refreshToken, space]);

  useEffect(() => {
    setSearchText('');
    setDebouncedSearchText('');
    setOnlyUnused(false);
    setIsCreateDialogVisible(false);
    setCreateTagValue('');
    setCreateErrorMessage(null);
    setRenameErrorMessage(null);
    setHasActivated(isActiveRef.current);
  }, [space]);

  useEffect(() => {
    if (isActive && !hasActivated) {
      setHasActivated(true);
    }
    if (isActive) {
      return;
    }
    clearSelectionMode();
    setActionTag(null);
    setDeleteTag(null);
    setRenameTag(null);
    setRenameValue('');
    setRenameErrorMessage(null);
    setCreateErrorMessage(null);
    setIsCreateDialogVisible(false);
    setIsBatchDeleteDialogVisible(false);
    setIsCleanUnusedDialogVisible(false);
    setMergeState(null);
  }, [hasActivated, isActive]);

  function toggleTagSelection(tagId: number) {
    setSelectedTagIds((current) => (current.includes(tagId) ? current.filter((id) => id !== tagId) : [...current, tagId]));
  }

  function toggleSelectAll() {
    if (allSelected) {
      const visibleIds = new Set(visibleTags.map((tag) => tag.id));
      setSelectedTagIds((current) => current.filter((id) => !visibleIds.has(id)));
      return;
    }

    setSelectedTagIds((current) => [...new Set([...current, ...visibleTags.map((tag) => tag.id)])]);
  }

  function enterSelectionMode(tagId?: number) {
    setActionTag(null);
    setRenameTag(null);
    setRenameValue('');
    setIsSelectionMode(true);
    if (tagId != null) {
      setSelectedTagIds((current) => (current.includes(tagId) ? current : [...current, tagId]));
    }
  }

  function clearSelectionMode() {
    setIsSelectionMode(false);
    setSelectedTagIds([]);
  }

  function handleTagPress(tag: TagUsageItem) {
    if (globalScrollState.isScrolling) return;
    if (isSelectionMode) {
      toggleTagSelection(tag.id);
      return;
    }

    onOpenTag(tag.id);
  }

  function handleTagLongPress(tag: TagUsageItem) {
    if (globalScrollState.isScrolling) return;
    if (isSelectionMode) {
      toggleTagSelection(tag.id);
      return;
    }

    setActionTag(tag);
  }

  function confirmDeleteTag() {
    if (!deleteTag || isDeletingRef.current) {
      return;
    }

    const tag = deleteTag;
    setDeleteTag(null);
    isDeletingRef.current = true;
    setIsDeleting(true);
    void (async () => {
      try {
        const deletedCount = await runWithDatabaseSpace(space, (db) => tagRepository.deleteById(db, tag.id));
        if (deletedCount === 0) {
          throw new Error('没有找到这个标签。');
        }
        emitTaxonomyChanged(space, 'tags');
        showToast('已删除标签');
      } catch (error) {
        showToast(error instanceof Error ? `删除标签失败：${error.message}` : '删除标签失败');
      } finally {
        isDeletingRef.current = false;
        setIsDeleting(false);
      }
    })();
  }

  function confirmBatchDeleteTags() {
    if (isDeletingRef.current) {
      return;
    }
    if (selectedTagIds.length === 0) {
      showToast('请先选择标签');
      return;
    }

    const tagIds = selectedTagIds;
    setIsBatchDeleteDialogVisible(false);
    isDeletingRef.current = true;
    setIsDeleting(true);
    void (async () => {
      try {
        const deletedCount = await runWithDatabaseSpace(space, (db) => tagRepository.deleteMany(db, tagIds));
        emitTaxonomyChanged(space, 'tags');
        showToast(`已批量删除 ${deletedCount} 个标签`);
        clearSelectionMode();
      } catch (error) {
        showToast(error instanceof Error ? `批量删除失败：${error.message}` : '批量删除失败');
      } finally {
        isDeletingRef.current = false;
        setIsDeleting(false);
      }
    })();
  }

  function confirmCleanUnusedTags() {
    if (isCleaningUnused) {
      return;
    }
    setIsCleaningUnused(true);
    void (async () => {
      try {
        const deletedCount = await deleteUnusedTagsAndNotify(space);
        setIsCleanUnusedDialogVisible(false);
        if (deletedCount === 0) {
          showToast('当前没有可清理的未使用标签');
        } else {
          showToast(`已清理 ${deletedCount} 个未使用标签`);
        }
        setOnlyUnused(false);
      } catch (error) {
        showToast(error instanceof Error ? `清理未使用标签失败：${error.message}` : '清理未使用标签失败');
      } finally {
        setIsCleaningUnused(false);
      }
    })();
  }

  function startRename(tag: TagUsageItem) {
    setRenameTag(tag);
    setRenameValue(tag.name);
    setRenameErrorMessage(null);
  }

  function submitRename() {
    if (!renameTag || isSubmittingRename) {
      return;
    }

    const targetTag = renameTag;
    const nextName = renameValue.trim();
    if (!nextName) {
      setRenameErrorMessage('请输入标签名称');
      return;
    }
    if (nextName === targetTag.name) {
      setRenameTag(null);
      setRenameValue('');
      setRenameErrorMessage(null);
      return;
    }

    setIsSubmittingRename(true);
    setRenameErrorMessage(null);
    void (async () => {
      try {
        const result = await renameTagSafely(space, targetTag.id, nextName);
        if (result.status === 'conflict') {
          setRenameTag(null);
          setRenameValue('');
          setRenameErrorMessage(null);
          setMergeState({
            sourceTags: [{ id: targetTag.id, name: targetTag.name, imageCount: targetTag.imageCount }],
            initialTargetName: result.existingTag.name,
          });
          showToast(`标签「#${result.existingTag.name}」已存在，可一键合并`);
          return;
        }
        showToast('已重命名标签');
        setRenameTag(null);
        setRenameValue('');
        setRenameErrorMessage(null);
      } catch (error) {
        const rawMessage = error instanceof Error ? error.message : '未知错误';
        const friendly = rawMessage.includes('UNIQUE') ? '标签名称已存在' : rawMessage;
        setRenameErrorMessage(`重命名失败：${friendly}`);
      } finally {
        setIsSubmittingRename(false);
      }
    })();
  }

  function submitCreateTag() {
    if (isSubmittingCreate) {
      return;
    }
    const name = createTagValue.trim();
    if (!name) {
      setCreateErrorMessage('请输入标签名称');
      return;
    }
    if (hasExactCreateConflict) {
      setCreateErrorMessage(`标签「#${name}」已存在，无需重复创建`);
      return;
    }

    setIsSubmittingCreate(true);
    setCreateErrorMessage(null);
    void (async () => {
      try {
        await runWithDatabaseSpace(space, (db) => tagRepository.create(db, { name }));
        emitTaxonomyChanged(space, 'tags');
        setCreateTagValue('');
        setCreateErrorMessage(null);
        setIsCreateDialogVisible(false);
        showToast('已新增标签');
      } catch (error) {
        const rawMessage = error instanceof Error ? error.message : '未知错误';
        const friendly = rawMessage.includes('UNIQUE') ? '标签名称已存在' : rawMessage;
        setCreateErrorMessage(`新增标签失败：${friendly}`);
      } finally {
        setIsSubmittingCreate(false);
      }
    })();
  }

  function openBatchMergeDialog() {
    const tagById = new Map<number, TagUsageItem>();
    for (const tag of [...recentTags, ...popularTags, ...visibleTags]) {
      if (!tagById.has(tag.id)) {
        tagById.set(tag.id, tag);
      }
    }
    const selectedTags = selectedTagIds
      .map((id) => tagById.get(id))
      .filter((tag): tag is TagUsageItem => Boolean(tag));
    if (selectedTags.length === 0) {
      showToast('请先选择需要合并的标签');
      return;
    }
    setMergeState({
      sourceTags: selectedTags.map((tag) => ({
        id: tag.id,
        name: tag.name,
        imageCount: tag.imageCount,
      })),
    });
  }

  const handleTagPressRef = useRef(handleTagPress);
  handleTagPressRef.current = handleTagPress;
  const handleTagLongPressRef = useRef(handleTagLongPress);
  handleTagLongPressRef.current = handleTagLongPress;
  const handleTagPressStable = useCallback((tag: TagUsageItem) => handleTagPressRef.current(tag), []);
  const handleTagLongPressStable = useCallback((tag: TagUsageItem) => handleTagLongPressRef.current(tag), []);

  const rightAction = useMemo(
    () => (
      <View style={styles.headerActions}>
        {isImmersive ? (
          <ImmersiveGlassIconButton
            accessibilityLabel={isSelectionMode ? '退出选择' : '选择标签'}
            active={isSelectionMode}
            compact
            onPress={isSelectionMode ? clearSelectionMode : () => enterSelectionMode()}
          >
            <Ionicons
              color={isSelectionMode ? glassSurfaceColors.activeText : glassSurfaceColors.idleIcon}
              name={isSelectionMode ? 'close' : 'checkmark-circle-outline'}
              size={17}
            />
          </ImmersiveGlassIconButton>
        ) : (
          <Pressable
            accessibilityLabel={isSelectionMode ? '退出选择' : '选择标签'}
            accessibilityRole="button"
            accessibilityState={{ selected: isSelectionMode }}
            hitSlop={8}
            onPress={isSelectionMode ? clearSelectionMode : () => enterSelectionMode()}
            style={({ pressed }) => [styles.headerAction, isSelectionMode ? styles.headerActionActive : null, pressed && styles.pressed]}
          >
            <Ionicons color={isSelectionMode ? protoColors.primary : protoColors.onSurface} name={isSelectionMode ? 'close' : 'checkmark-circle-outline'} size={18} />
          </Pressable>
        )}
        <Pressable
          accessibilityLabel="新增标签"
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => setIsCreateDialogVisible(true)}
          style={({ pressed }) => [
            isImmersive ? [styles.newBtnGlass, glassPillStyles.idlePill] : styles.newBtn,
            pressed && styles.pressed,
          ]}
        >
          {isImmersive ? <GlassPillOverlay /> : null}
          <Ionicons color={isImmersive ? glassSurfaceColors.idleIcon : protoColors.onPrimary} name="add" size={14} />
          <Text style={[styles.newBtnText, isImmersive && [styles.newBtnTextGlass, glassTypographyShadow]]}>新建</Text>
        </Pressable>
      </View>
    ),
    [isImmersive, isSelectionMode],
  );

  const compactRightAction = useMemo(
    () => (
      <View style={styles.headerActions}>
        {isImmersive ? (
          <ImmersiveGlassIconButton
            accessibilityLabel={isSelectionMode ? '退出选择' : '选择标签'}
            active={isSelectionMode}
            compact
            onPress={isSelectionMode ? clearSelectionMode : () => enterSelectionMode()}
          >
            <Ionicons
              color={isSelectionMode ? glassSurfaceColors.activeText : glassSurfaceColors.idleIcon}
              name={isSelectionMode ? 'close' : 'checkmark-circle-outline'}
              size={17}
            />
          </ImmersiveGlassIconButton>
        ) : (
          <Pressable
            accessibilityLabel={isSelectionMode ? '退出选择' : '选择标签'}
            accessibilityRole="button"
            accessibilityState={{ selected: isSelectionMode }}
            hitSlop={8}
            onPress={isSelectionMode ? clearSelectionMode : () => enterSelectionMode()}
            style={({ pressed }) => [styles.headerAction, isSelectionMode ? styles.headerActionActive : null, pressed && styles.pressed]}
          >
            <Ionicons color={isSelectionMode ? protoColors.primary : protoColors.onSurface} name={isSelectionMode ? 'close' : 'checkmark-circle-outline'} size={18} />
          </Pressable>
        )}
        {isImmersive ? (
          <ImmersiveGlassIconButton
            accessibilityLabel="新增标签"
            compact
            onPress={() => setIsCreateDialogVisible(true)}
          >
            <Ionicons color={glassSurfaceColors.idleIcon} name="add" size={16} />
          </ImmersiveGlassIconButton>
        ) : (
          <Pressable
            accessibilityLabel="新增标签"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => setIsCreateDialogVisible(true)}
            style={({ pressed }) => [styles.newBtnCompact, pressed && styles.pressed]}
          >
            <Ionicons color={protoColors.onPrimary} name="add" size={14} />
          </Pressable>
        )}
      </View>
    ),
    [isImmersive, isSelectionMode],
  );

  const tagColumnWidth = useMemo(
    () => Math.max(120, Math.floor((windowWidth - spacing[4] * 2 - spacing[2]) / 2)),
    [windowWidth],
  );

  const listHeader = useMemo(
    () => (
      <View style={styles.listHeader}>
        {mode && onSelectMode ? (
          <Animated.View
            animatedProps={heroAnimatedProps}
            style={[
              styles.topSection,
              isImmersive && !isSelectionMode && { paddingTop: statusBarHeight + spacing[2] },
              expandedHeaderStyle,
            ]}
          >
            <OrganizeSegmentedControl
              mode={mode}
              onSelect={onSelectMode}
              rightAction={rightAction}
              tone={surfaceTone}
            />
          </Animated.View>
        ) : (
          <Animated.View
            animatedProps={heroAnimatedProps}
            style={[
              styles.topSection,
              isImmersive && !isSelectionMode && { paddingTop: statusBarHeight + spacing[2] },
              styles.standaloneHeaderRow,
              expandedHeaderStyle,
            ]}
          >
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
                    style={({ pressed }) => [styles.headerAction, pressed && styles.pressed]}
                  >
                    <Ionicons color={protoColors.onSurface} name="chevron-back" size={18} />
                  </Pressable>
                )
              ) : null}
              <Text style={[styles.standaloneTitle, isImmersive && [styles.standaloneTitleGlass, glassTypographyShadow]]}>
                标签
              </Text>
            </View>
            {rightAction}
          </Animated.View>
        )}
        <View style={styles.searchBlock}>
          <SearchBar onChangeText={setSearchText} placeholder="搜索标签" tone={surfaceTone} value={searchText} />
          <ScrollView
            contentContainerStyle={styles.filterToolbar}
            horizontal
            keyboardShouldPersistTaps="handled"
            showsHorizontalScrollIndicator={false}
          >
            {TAG_SORT_OPTIONS.map((option) => {
              const active = !onlyUnused && sortBy === option.key;
              return (
                <Pressable
                  key={option.key}
                  accessibilityLabel={`排序：${option.label}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  hitSlop={8}
                  onPress={() => {
                    setOnlyUnused(false);
                    setSortBy(option.key);
                  }}
                  style={({ pressed }) => [
                    styles.filterPill,
                    isImmersive
                      ? active
                        ? glassPillStyles.activePill
                        : glassPillStyles.idlePill
                      : active && styles.filterPillActive,
                    pressed && styles.pressed,
                  ]}
                >
                  {isImmersive ? <GlassPillOverlay active={active} /> : null}
                  <Text
                    style={[
                      styles.filterPillText,
                      isImmersive
                        ? active
                          ? styles.filterPillTextGlassActive
                          : [styles.filterPillTextGlassIdle, glassTypographyShadow]
                        : active && styles.filterPillTextActive,
                    ]}
                  >
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
            <Pressable
              accessibilityLabel={`筛选未使用标签，共 ${unusedCount} 个`}
              accessibilityRole="button"
              accessibilityState={{ selected: onlyUnused }}
              hitSlop={8}
              onPress={() => setOnlyUnused((prev) => !prev)}
              style={({ pressed }) => [
                styles.filterPill,
                isImmersive
                  ? onlyUnused
                    ? glassPillStyles.activePill
                    : glassPillStyles.idlePill
                  : onlyUnused && styles.filterPillActive,
                pressed && styles.pressed,
              ]}
            >
              {isImmersive ? <GlassPillOverlay active={onlyUnused} /> : null}
              <Text
                style={[
                  styles.filterPillText,
                  isImmersive
                    ? onlyUnused
                      ? styles.filterPillTextGlassActive
                      : [styles.filterPillTextGlassIdle, glassTypographyShadow]
                    : onlyUnused && styles.filterPillTextActive,
                ]}
              >
                未使用 ({unusedCount})
              </Text>
            </Pressable>
            {unusedCount > 0 ? (
              <Pressable
                accessibilityLabel="一键清理未使用标签"
                accessibilityRole="button"
                disabled={isCleaningUnused}
                hitSlop={8}
                onPress={() => setIsCleanUnusedDialogVisible(true)}
                style={({ pressed }) => [
                  isImmersive ? styles.cleanUnusedGlassPill : styles.cleanUnusedPill,
                  isCleaningUnused && styles.disabled,
                  pressed && styles.pressed,
                ]}
              >
                <Ionicons color={isImmersive ? '#FCA5A5' : colors.semantic.danger} name="trash-outline" size={12} />
                <Text style={[styles.cleanUnusedPillText, isImmersive && styles.cleanUnusedGlassPillText]}>
                  清理空标签
                </Text>
              </Pressable>
            ) : null}
          </ScrollView>
        </View>
        {shouldShowRecent ? (
          <View style={styles.section}>
            <Text style={[styles.sectionTitle, isImmersive && [styles.sectionTitleGlass, glassTypographyShadow]]}>
              最近使用
            </Text>
            <View style={styles.allTags}>
              {recentTags.map((tag) => (
                <MemoTagCardItem
                  key={tag.id}
                  isSelectionMode={isSelectionMode}
                  onLongPressTag={handleTagLongPressStable}
                  onPressTag={handleTagPressStable}
                  selected={selectedTagIdSet.has(tag.id)}
                  tag={tag}
                  tone={surfaceTone}
                  variant="pill"
                />
              ))}
            </View>
          </View>
        ) : null}
        {shouldShowPopular ? (
          <View style={styles.section}>
            <Text style={[styles.sectionTitle, isImmersive && [styles.sectionTitleGlass, glassTypographyShadow]]}>
              热门标签
            </Text>
            {isImmersive ? (
              <View style={styles.allTags}>
                {popularTags.map((tag) => (
                  <MemoTagCardItem
                    key={tag.id}
                    isSelectionMode={isSelectionMode}
                    onLongPressTag={handleTagLongPressStable}
                    onPressTag={handleTagPressStable}
                    selected={selectedTagIdSet.has(tag.id)}
                    tag={tag}
                    tone="glass"
                    variant="pill"
                  />
                ))}
              </View>
            ) : (
              <View style={styles.popularGrid}>
                {popularTags.map((tag) => (
                  <View key={tag.id} style={styles.popularGridCell}>
                    <MemoTagCardItem
                      isSelectionMode={isSelectionMode}
                      onLongPressTag={handleTagLongPressStable}
                      onPressTag={handleTagPressStable}
                      selected={selectedTagIdSet.has(tag.id)}
                      tag={tag}
                      variant="card"
                    />
                  </View>
                ))}
              </View>
            )}
          </View>
        ) : null}
        <Text style={[styles.sectionTitle, isImmersive && [styles.sectionTitleGlass, glassTypographyShadow]]}>
          {debouncedSearchText.trim()
            ? '搜索结果'
            : onlyUnused
              ? '未使用的标签'
              : '全部标签'}
        </Text>
      </View>
    ),
    [
      debouncedSearchText,
      expandedHeaderStyle,
      handleTagLongPressStable,
      handleTagPressStable,
      heroAnimatedProps,
      isCleaningUnused,
      isImmersive,
      isSelectionMode,
      mode,
      onBack,
      onSelectMode,
      onlyUnused,
      popularTags,
      recentTags,
      rightAction,
      searchText,
      selectedTagIdSet,
      shouldShowPopular,
      shouldShowRecent,
      sortBy,
      statusBarHeight,
      surfaceTone,
      unusedCount,
    ],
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
          <OrganizeSegmentedControl mode={mode} onSelect={onSelectMode} collapsed={true} scrollY={scrollY} tone={surfaceTone} />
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
                  style={({ pressed }) => [styles.headerAction, pressed && styles.pressed]}
                >
                  <Ionicons color={protoColors.onSurface} name="chevron-back" size={18} />
                </Pressable>
              )
            ) : null}
            <Text style={[styles.standaloneTitleCompact, isImmersive && [styles.standaloneTitleGlass, glassTypographyShadow]]}>
              标签
            </Text>
          </View>
        )}
        {compactRightAction}
      </View>
    </Animated.View>
  );

  const keyExtractor = useCallback((tag: TagUsageItem) => String(tag.id), []);
  const renderTagItem = useCallback(
    ({ item: tag }: { item: TagUsageItem }) => (
      <View style={[styles.tagCell, { width: tagColumnWidth }]}>
        <MemoTagCardItem
          isSelectionMode={isSelectionMode}
          onLongPressTag={handleTagLongPressStable}
          onPressTag={handleTagPressStable}
          selected={selectedTagIdSet.has(tag.id)}
          tag={tag}
          tone={surfaceTone}
          variant="card"
        />
      </View>
    ),
    [handleTagLongPressStable, handleTagPressStable, isSelectionMode, selectedTagIdSet, surfaceTone, tagColumnWidth],
  );

  const trimmedQuery = debouncedSearchText.trim();
  const listEmptyComponent = useMemo(() => {
    if (isLoading) {
      return <TagSkeleton active={isActive} tone={surfaceTone} />;
    }
    if (visibleTags.length > 0) {
      return null;
    }
    const emptyConfig = trimmedQuery
      ? {
          icon: 'search-outline' as const,
          title: '没有匹配的标签',
          desc: `没有找到包含「${trimmedQuery}」的标签，可以尝试其他关键词。`,
          actionLabel: '清空搜索',
          onAction: () => {
            setSearchText('');
            setDebouncedSearchText('');
          },
        }
      : onlyUnused
        ? {
            icon: 'checkmark-circle-outline' as const,
            title: '没有未使用的标签',
            desc: '当前所有标签都已关联到素材（含回收站内素材），无需清理。',
            actionLabel: '查看全部标签',
            onAction: () => setOnlyUnused(false),
          }
        : {
            icon: 'pricetags-outline' as const,
            title: '还没有标签',
            desc: '给图片添加标签后，这里会展示标签名称、使用次数和结果入口。',
            actionLabel: '新增标签',
            onAction: () => setIsCreateDialogVisible(true),
          };

    if (isImmersive) {
      return (
        <GlassPanelSurface panelRadius={radius.lg} style={styles.emptyGlassPanel}>
          <Ionicons color={glassSurfaceColors.idleIcon} name={emptyConfig.icon} size={32} />
          <Text style={[styles.emptyGlassTitle, glassTypographyShadow]}>{emptyConfig.title}</Text>
          <Text style={styles.emptyGlassDesc}>{emptyConfig.desc}</Text>
          <Pressable
            accessibilityLabel={emptyConfig.actionLabel}
            accessibilityRole="button"
            hitSlop={8}
            onPress={emptyConfig.onAction}
            style={({ pressed }) => [styles.emptyGlassActionBtn, glassPillStyles.activePill, pressed && styles.pressed]}
          >
            <Text style={styles.emptyGlassActionText}>{emptyConfig.actionLabel}</Text>
          </Pressable>
        </GlassPanelSurface>
      );
    }

    return (
      <View style={styles.emptyInline}>
        <Ionicons name={emptyConfig.icon} size={32} color={protoColors.outlineVariant} />
        <Text style={styles.emptyInlineTitle}>{emptyConfig.title}</Text>
        <Text style={styles.emptyInlineDesc}>{emptyConfig.desc}</Text>
        <Pressable
          accessibilityLabel={emptyConfig.actionLabel}
          accessibilityRole="button"
          hitSlop={8}
          onPress={emptyConfig.onAction}
          style={({ pressed }) => [styles.emptyActionBtn, pressed && styles.pressed]}
        >
          <Text style={styles.emptyActionBtnText}>{emptyConfig.actionLabel}</Text>
        </Pressable>
      </View>
    );
  }, [isActive, isImmersive, isLoading, onlyUnused, surfaceTone, trimmedQuery, visibleTags.length]);

  const listFooterComponent = useMemo(
    () => (isLoadingMore ? <ActivityIndicator color={isImmersive ? glassSurfaceColors.idleText : protoColors.primary} style={styles.loadingMore} /> : null),
    [isImmersive, isLoadingMore],
  );

  const tagListContentStyle = useMemo(
    () => [
      styles.tagList,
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

  const actionSheetItems = useMemo(
    () =>
      actionTag
        ? [
            { key: 'view', label: '查看图片', icon: 'images-outline' as const, onPress: () => onOpenTag(actionTag.id) },
            { key: 'rename', label: '重命名', icon: 'create-outline' as const, onPress: () => startRename(actionTag) },
            {
              key: 'merge',
              label: '合并到其他标签',
              icon: 'git-merge-outline' as const,
              onPress: () =>
                setMergeState({
                  sourceTags: [
                    { id: actionTag.id, name: actionTag.name, imageCount: actionTag.imageCount },
                  ],
                }),
            },
            { key: 'delete', label: '删除标签', icon: 'trash-outline' as const, danger: true, onPress: () => setDeleteTag(actionTag) },
          ]
        : [],
    [actionTag, onOpenTag],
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
      {isSelectionMode ? (
        isImmersive ? (
          <GlassPanelSurface
            panelRadius={radius.md}
            style={[styles.selectionGlassPanel, { marginTop: statusBarHeight + spacing[2] }]}
          >
            <View style={styles.selectionCopy}>
              <Text style={[styles.selectionTitleGlass, glassTypographyShadow]}>已选择 {selectedCount} 个标签</Text>
              <Text style={styles.selectionMetaGlass}>支持合并同名/近义标签或批量删除（不会删除素材）。</Text>
            </View>
            <View style={styles.selectionActions}>
              <Pressable
                accessibilityLabel={allSelected ? '取消全选' : hasMore ? '全选已加载' : '全选'}
                accessibilityRole="button"
                disabled={visibleTags.length === 0}
                hitSlop={8}
                onPress={toggleSelectAll}
                style={({ pressed }) => [styles.selectionGlassButton, glassPillStyles.idlePill, visibleTags.length === 0 ? styles.disabled : null, pressed && visibleTags.length > 0 ? styles.pressed : null]}
              >
                <GlassPillOverlay />
                <Text style={styles.selectionGlassButtonText}>{allSelected ? '取消全选' : hasMore ? '全选已加载' : '全选'}</Text>
              </Pressable>
              <Pressable
                accessibilityLabel="合并选中标签"
                accessibilityRole="button"
                disabled={selectedCount === 0}
                hitSlop={8}
                onPress={openBatchMergeDialog}
                style={({ pressed }) => [styles.selectionGlassButton, glassPillStyles.activePill, selectedCount === 0 ? styles.disabled : null, pressed && selectedCount > 0 ? styles.pressed : null]}
              >
                <Text style={styles.selectionGlassButtonActiveText}>合并标签</Text>
              </Pressable>
              <Pressable
                accessibilityLabel="批量删除选中标签"
                accessibilityRole="button"
                disabled={selectedCount === 0}
                hitSlop={8}
                onPress={() => setIsBatchDeleteDialogVisible(true)}
                style={({ pressed }) => [styles.selectionGlassButtonDanger, selectedCount === 0 ? styles.disabled : null, pressed && selectedCount > 0 ? styles.pressed : null]}
              >
                <Text style={styles.selectionGlassButtonDangerText}>批量删除</Text>
              </Pressable>
            </View>
          </GlassPanelSurface>
        ) : (
        <View style={styles.selectionPanel}>
          <View style={styles.selectionCopy}>
            <Text style={styles.selectionTitle}>已选择 {selectedCount} 个标签</Text>
            <Text style={styles.selectionMeta}>支持合并同名/近义标签或批量删除（不会删除素材）。</Text>
          </View>
          <View style={styles.selectionActions}>
            <Pressable
              accessibilityLabel={allSelected ? '取消全选' : hasMore ? '全选已加载' : '全选'}
              accessibilityRole="button"
              disabled={visibleTags.length === 0}
              hitSlop={8}
              onPress={toggleSelectAll}
              style={({ pressed }) => [styles.selectionButton, visibleTags.length === 0 ? styles.disabled : null, pressed && visibleTags.length > 0 ? styles.pressed : null]}
            >
              <Text style={styles.selectionButtonText}>{allSelected ? '取消全选' : hasMore ? '全选已加载' : '全选'}</Text>
            </Pressable>
            <Pressable
              accessibilityLabel="合并选中标签"
              accessibilityRole="button"
              disabled={selectedCount === 0}
              hitSlop={8}
              onPress={openBatchMergeDialog}
              style={({ pressed }) => [styles.selectionButton, selectedCount === 0 ? styles.disabled : null, pressed && selectedCount > 0 ? styles.pressed : null]}
            >
              <Text style={styles.selectionButtonText}>合并标签</Text>
            </Pressable>
            <Pressable
              accessibilityLabel="批量删除选中标签"
              accessibilityRole="button"
              disabled={selectedCount === 0}
              hitSlop={8}
              onPress={() => setIsBatchDeleteDialogVisible(true)}
              style={({ pressed }) => [styles.selectionButtonDanger, selectedCount === 0 ? styles.disabled : null, pressed && selectedCount > 0 ? styles.pressed : null]}
            >
              <Text style={styles.selectionButtonDangerText}>批量删除</Text>
            </Pressable>
          </View>
        </View>
        )
      ) : null}
      <PageStateBlock
        emptyActionLabel={undefined}
        emptyDescription="给图片添加标签后，这里会展示标签名称、使用次数和结果入口。"
        emptyIconName="pricetags-outline"
        emptyTitle=""
        errorMessage={errorMessage}
        isEmpty={false}
        loading={false}
        loadingDescription="读取标签列表..."
        loadingTitle="正在读取标签"
        onEmptyAction={undefined}
        onRetry={reload}
      >
        {compactHeader}
        <AnimatedTagFlatList
          {...scrollHandlers}
          contentContainerStyle={tagListContentStyle}
          data={isLoading ? [] : visibleTags}
          initialNumToRender={space === 'personal' ? 10 : 16}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          keyExtractor={keyExtractor}
          ListHeaderComponent={listHeader}
          ListEmptyComponent={listEmptyComponent}
          ListFooterComponent={listFooterComponent}
          columnWrapperStyle={styles.tagRow}
          maxToRenderPerBatch={space === 'personal' ? 8 : 12}
          numColumns={2}
          onContentSizeChange={handleListContentSizeChange}
          onEndReached={loadMore}
          onEndReachedThreshold={0.5}
          onLayout={handleListLayout}
          onScroll={handleScroll}
          ref={flatListRef}
          removeClippedSubviews={Platform.OS === 'android'}
          renderItem={renderTagItem}
          scrollEventThrottle={16}
          showsVerticalScrollIndicator={false}
          style={styles.tagListViewport}
          windowSize={space === 'personal' ? 5 : 7}
        />
      </PageStateBlock>
    </ScreenScaffold>
    {isImmersive && !footer ? <ImmersiveBottomGlassEdge theme={backdropTheme} /> : null}
    <AppActionSheet
      items={actionSheetItems}
      onClose={() => setActionTag(null)}
      space={space}
      title={actionTag ? `#${actionTag.name}` : '标签操作'}
      visible={Boolean(actionTag)}
    />
    <AppDialog
      dismissible={!isSubmittingCreate}
      onClose={() => {
        if (isSubmittingCreate) return;
        setIsCreateDialogVisible(false);
        setCreateTagValue('');
        setCreateErrorMessage(null);
      }}
      onPrimary={submitCreateTag}
      primaryDisabled={!createTagValue.trim() || isSubmittingCreate || hasExactCreateConflict}
      primaryLabel={isSubmittingCreate ? '保存中' : '新增标签'}
      scrollable
      space={space}
      title="新增标签"
      visible={isCreateDialogVisible}
    >
      <SmartCompletionInput
        allowCreate
        autoFocus
        candidates={createCompletionCandidates}
        conflictMessage={(item) => `标签「#${item.candidate.label}」已存在，无需重复创建`}
        createActionLabel={(normalized) => `创建新标签「#${normalized}」`}
        editable={!isSubmittingCreate}
        labelPrefix="#"
        maxLength={TAG_NAME_MAX_LENGTH}
        onChangeText={(next) => {
          setCreateTagValue(next);
          if (createErrorMessage) {
            setCreateErrorMessage(null);
          }
        }}
        onSelectCandidate={(item) => {
          setCreateTagValue(item.candidate.label);
          setCreateErrorMessage(`标签「#${item.candidate.label}」已存在，无需重复创建`);
        }}
        onSubmitNew={() => submitCreateTag()}
        placeholder="输入新标签名称（自动提示已有/相似标签）"
        value={createTagValue}
      />
      {createErrorMessage ? <Text accessibilityRole="alert" style={styles.dialogErrorText}>{createErrorMessage}</Text> : null}
    </AppDialog>
    <AppDialog
      dismissible={!isSubmittingRename}
      onClose={() => {
        if (isSubmittingRename) return;
        setRenameTag(null);
        setRenameValue('');
        setRenameErrorMessage(null);
      }}
      onPrimary={submitRename}
      primaryDisabled={!renameValue.trim() || isSubmittingRename}
      primaryLabel={isSubmittingRename ? '保存中…' : '保存重命名'}
      scrollable
      space={space}
      title={renameTag ? `重命名 #${renameTag.name}` : '重命名标签'}
      visible={Boolean(renameTag)}
    >
      <SmartCompletionInput
        allowCreate
        autoFocus
        candidates={renameCompletionCandidates}
        conflictMessage={(item) => `标签「#${item.candidate.label}」已存在，保存将自动引导合并`}
        createActionLabel={(normalized) => `重命名为「#${normalized}」`}
        editable={!isSubmittingRename}
        labelPrefix="#"
        maxLength={TAG_NAME_MAX_LENGTH}
        onChangeText={(next) => {
          setRenameValue(next);
          if (renameErrorMessage) {
            setRenameErrorMessage(null);
          }
        }}
        onSelectCandidate={(item) => {
          setRenameValue(item.candidate.label);
          if (renameErrorMessage) {
            setRenameErrorMessage(null);
          }
        }}
        onSubmitNew={() => submitRename()}
        placeholder="输入新的标签名称（同名将自动引导合并）"
        value={renameValue}
      />
      {renameErrorMessage ? <Text accessibilityRole="alert" style={styles.dialogErrorText}>{renameErrorMessage}</Text> : null}
    </AppDialog>
    <TagMergeDialog
      initialTargetName={mergeState?.initialTargetName}
      onClose={() => setMergeState(null)}
      onError={(msg) => showToast(`合并失败：${msg}`)}
      onMerged={({ targetTagName, mergedSourceCount }) => {
        showToast(`已将 ${mergedSourceCount} 个标签合并到 #${targetTagName}`);
        clearSelectionMode();
      }}
      sourceTags={mergeState?.sourceTags ?? []}
      space={space}
      visible={Boolean(mergeState)}
    />
    <AppDialog
      danger
      dismissible={!isCleaningUnused}
      message={`将永久清理当前空间全部 ${unusedCount} 个未关联任何素材的空标签，不会影响任何素材。`}
      onClose={() => {
        if (!isCleaningUnused) {
          setIsCleanUnusedDialogVisible(false);
        }
      }}
      onPrimary={confirmCleanUnusedTags}
      primaryDisabled={isCleaningUnused || unusedCount === 0}
      primaryLabel={isCleaningUnused ? '清理中…' : '确认清理'}
      space={space}
      title="清理未使用标签"
      visible={isCleanUnusedDialogVisible}
    />
    <AppDialog
      danger
      dismissible={!isDeleting}
      message={deleteTag ? `删除 #${deleteTag.name} 只会移除标签和图片关联，不会删除图片。` : ''}
      onClose={() => {
        if (!isDeleting) {
          setDeleteTag(null);
        }
      }}
      onPrimary={confirmDeleteTag}
      primaryDisabled={isDeleting}
      primaryLabel={isDeleting ? '删除中…' : '确认删除'}
      space={space}
      title="删除标签"
      visible={Boolean(deleteTag)}
    />
    <AppDialog
      danger
      dismissible={!isDeleting}
      message={`将删除已选 ${selectedCount} 个标签，并移除它们与图片的关联。图片原文件、缩略图和图片记录都会保留。`}
      onClose={() => {
        if (!isDeleting) {
          setIsBatchDeleteDialogVisible(false);
        }
      }}
      onPrimary={confirmBatchDeleteTags}
      primaryDisabled={selectedCount === 0 || isDeleting}
      primaryLabel={isDeleting ? '删除中…' : '确认批量删除'}
      space={space}
      title="批量删除标签"
      visible={isBatchDeleteDialogVisible}
    />
    </View>
  );
}

const styles = StyleSheet.create({
  screenRoot: {
    flex: 1,
    position: 'relative',
  },
  standaloneTitleGlass: {
    color: glassSurfaceColors.idleText,
  },
  newBtnGlass: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[1],
    height: 28,
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  newBtnTextGlass: {
    color: glassSurfaceColors.idleText,
  },
  filterPillTextGlassIdle: {
    color: glassSurfaceColors.idleText,
  },
  filterPillTextGlassActive: {
    color: glassSurfaceColors.activeText,
  },
  cleanUnusedGlassPill: {
    alignItems: 'center',
    backgroundColor: 'rgba(201, 111, 95, 0.28)',
    borderColor: 'rgba(252, 165, 165, 0.45)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth * 1.5,
    flexDirection: 'row',
    gap: 4,
    justifyContent: 'center',
    minHeight: 28,
    paddingHorizontal: spacing[3],
  },
  cleanUnusedGlassPillText: {
    color: '#FEE2E2',
  },
  sectionTitleGlass: {
    color: glassSurfaceColors.idleText,
  },
  selectionGlassPanel: {
    gap: spacing[3],
    marginBottom: spacing[2],
    padding: spacing[3],
  },
  selectionTitleGlass: {
    ...typography.textStyles.bodyStrong,
    color: glassSurfaceColors.idleText,
  },
  selectionMetaGlass: {
    ...typography.textStyles.caption,
    color: glassSurfaceColors.idleSubtext,
  },
  selectionGlassButton: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 34,
    paddingHorizontal: spacing[3],
  },
  selectionGlassButtonText: {
    ...typography.textStyles.caption,
    color: glassSurfaceColors.idleText,
    fontWeight: '600',
  },
  selectionGlassButtonActiveText: {
    ...typography.textStyles.caption,
    color: glassSurfaceColors.activeText,
    fontWeight: '700',
  },
  selectionGlassButtonDanger: {
    alignItems: 'center',
    backgroundColor: 'rgba(201, 111, 95, 0.34)',
    borderColor: 'rgba(252, 165, 165, 0.48)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth * 1.5,
    justifyContent: 'center',
    minHeight: 34,
    paddingHorizontal: spacing[3],
  },
  selectionGlassButtonDangerText: {
    ...typography.textStyles.caption,
    color: '#FEE2E2',
    fontWeight: '700',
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
    left: -spacing[4],
    right: -spacing[4],
    zIndex: 10,
    backgroundColor: protoColors.surface,
    borderBottomColor: colors.border.divider,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing[4],
  },
  topSection: {
    paddingTop: 2, // Intentional tight header offset matching GlobalGroupsScreen
    paddingBottom: spacing[1],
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
    paddingTop: 2,
    paddingBottom: spacing[1],
    gap: spacing[2],
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6, // Compact header pill gutter
  },
  newBtn: {
    ...shadows.sm,
    height: 28,
    paddingHorizontal: 10,
    borderRadius: radius.sm,
    backgroundColor: protoColors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[1],
  },
  newBtnCompact: {
    height: 28,
    paddingHorizontal: 10,
    borderRadius: radius.sm,
    backgroundColor: protoColors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  newBtnText: {
    fontFamily: typography.family.base,
    fontSize: 11,
    lineHeight: 14,
    letterSpacing: 0.66,
    color: protoColors.onPrimary,
    fontWeight: '600',
  },
  headerAction: {
    alignItems: 'center',
    backgroundColor: colors.background.elevated,
    borderColor: colors.border.subtle,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    height: 28,
    justifyContent: 'center',
    width: 28,
    ...shadows.sm,
  },
  headerActionActive: {
    backgroundColor: protoColors.surfaceContainerHigh,
    borderColor: protoColors.outlineVariant,
  },
  searchBlock: {
    gap: spacing[2],
    marginBottom: spacing[3],
  },
  filterToolbar: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[1.5],
    paddingVertical: 2,
  },
  filterPill: {
    alignItems: 'center',
    backgroundColor: protoColors.surfaceContainerLow,
    borderColor: 'rgba(196,199,199,0.28)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    height: 30,
    justifyContent: 'center',
    paddingHorizontal: spacing[3],
  },
  filterPillActive: {
    backgroundColor: protoColors.primary,
    borderColor: protoColors.primary,
  },
  filterPillText: {
    ...typography.createControlLabelStyle(11.5),
    color: protoColors.secondary,
  },
  filterPillTextActive: {
    color: protoColors.onPrimary,
  },
  cleanUnusedPill: {
    alignItems: 'center',
    backgroundColor: colors.semantic.dangerBackground,
    borderRadius: radius.pill,
    flexDirection: 'row',
    gap: 4,
    height: 30,
    justifyContent: 'center',
    paddingHorizontal: spacing[3],
  },
  cleanUnusedPillText: {
    ...typography.createControlLabelStyle(11.5),
    color: colors.semantic.danger,
  },
  selectionPanel: {
    backgroundColor: colors.background.surface,
    borderColor: colors.border.subtle,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    gap: spacing[3],
    marginBottom: spacing[2],
    marginTop: spacing[2],
    padding: spacing[3],
  },
  selectionCopy: {
    gap: spacing[1],
  },
  selectionTitle: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.title,
  },
  selectionMeta: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  selectionActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[2],
  },
  selectionButton: {
    alignItems: 'center',
    backgroundColor: protoColors.surfaceContainerHigh,
    borderRadius: radius.pill,
    justifyContent: 'center',
    minHeight: 34,
    paddingHorizontal: spacing[3],
  },
  selectionButtonText: {
    ...typography.textStyles.caption,
    color: colors.primary.active,
    fontWeight: '700',
  },
  selectionButtonDanger: {
    alignItems: 'center',
    backgroundColor: colors.semantic.dangerBackground,
    borderRadius: radius.pill,
    justifyContent: 'center',
    minHeight: 34,
    paddingHorizontal: spacing[3],
  },
  selectionButtonDangerText: {
    ...typography.textStyles.caption,
    color: colors.semantic.danger,
    fontWeight: '700',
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
  section: {
    gap: rhythm.listCardGap,
  },
  listHeader: {
    gap: rhythm.screenSectionGap,
    paddingBottom: rhythm.listCardGap,
  },
  sectionTitle: {
    ...typography.textStyles.sectionTitle,
  },
  dialogErrorText: {
    ...typography.textStyles.caption,
    color: colors.semantic.danger,
    marginTop: spacing[2],
  },
  popularGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginHorizontal: -spacing[1],
  },
  popularGridCell: {
    paddingHorizontal: spacing[1],
    paddingBottom: spacing[2],
    width: '50%',
  },
  allTags: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: rhythm.compactGridGap,
    rowGap: rhythm.compactGridGap,
  },
  tagList: {
    paddingBottom: spacing[6],
    rowGap: rhythm.compactGridGap,
  },
  tagListViewport: {
    flex: 1,
  },
  tagRow: {
    columnGap: spacing[2],
  },
  tagCell: {
    minWidth: 0,
  },
  loadingMore: {
    marginVertical: spacing[4],
  },
  pressed: {
    opacity: 0.8,
  },
  disabled: {
    opacity: 0.45,
  },
});









