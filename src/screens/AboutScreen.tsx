import Constants from 'expo-constants';
import * as Haptics from 'expo-haptics';
import { Feather } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  InteractionManager,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { ScrollView as RNGHScrollView } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  Extrapolation,
  FadeIn,
  FadeInDown,
  FadeInUp,
  interpolate,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useToast } from '../components/AppToast';
import { AboutArchivalPaper, getAboutEditorialPalette } from '../components/about/AboutArchivalPaper';
import { AboutVernierRuler } from '../components/about/AboutVernierRuler';
import { ArchivalKeepsakeModal } from '../components/about/ArchivalKeepsakeModal';
import { BookmarkRibbonPull } from '../components/about/BookmarkRibbonPull';
import { JournalAchievementChapter } from '../components/about/JournalAchievementChapter';
import { RollingDayCounter } from '../components/about/RollingDayCounter';
import {
  formatJournalDateZh,
  groupAchievementsByDay,
  type PlaybackAchievement,
} from '../components/about/aboutJournalHelpers';
import { ScreenScaffold } from '../components/ScreenScaffold';
import type { PixorySpace } from '../database';
import { spacing, typography } from '../design/tokens';
import {
  getJournalAchievementProjection,
  markJournalAchievementRead,
  type JournalAchievementProjection,
  type JournalAchievementRecord,
} from '../services/journalAchievementService';
import {
  getAppMilestones,
  getArchivalKeepsakeExtras,
  type AppMilestones,
  type ArchivalKeepsakeExtras,
} from '../services/milestoneService';
import {
  getPreloadedProductDocumentationMarkdown,
  prefetchProductDocumentationAssets,
} from '../services/productDocumentationService';
import { checkAllAppUpdates } from '../services/updateCheckService';
import { isDeveloperModeRevealEnabled, setDeveloperModeEnabled } from '../utils/dev';

const AnimatedRNGHScrollView = Animated.createAnimatedComponent(RNGHScrollView);

interface AboutScreenProps {
  onBack: () => void;
  onPushRoute: (route: any) => void;
  space?: PixorySpace;
  isFocused?: boolean;
}

interface AboutJournalUiState {
  expandedNodes: Record<string, boolean>;
  expandedCategoryIds: Set<string>;
  openAchievementId: string | null;
  scrollOffset: number;
  selectedDay: number | null;
}

const aboutJournalUiStateBySpace = new Map<PixorySpace, AboutJournalUiState>();

function getAboutJournalUiState(space: PixorySpace): AboutJournalUiState {
  const existing = aboutJournalUiStateBySpace.get(space);
  if (existing) return existing;
  const initial: AboutJournalUiState = {
    expandedNodes: { storyBegins: true, firstFootprints: false },
    expandedCategoryIds: new Set(),
    openAchievementId: null,
    scrollOffset: 0,
    selectedDay: null,
  };
  aboutJournalUiStateBySpace.set(space, initial);
  return initial;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

const FOOTER_CHARGE_DELAY_MS = 150;
const FOOTER_CHARGE_DURATION_MS = 350;

export function AboutScreen({ onBack, onPushRoute, space = 'normal', isFocused = true }: AboutScreenProps) {
  const { showToast } = useToast();
  const { height: viewportHeight } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const version = Constants.expoConfig?.version ?? '2.9.8';
  const palette = useMemo(() => getAboutEditorialPalette(space), [space]);

  const isReturningRef = useRef(aboutJournalUiStateBySpace.has(space));
  const isReturning = isReturningRef.current;
  const initialJournalUiState = getAboutJournalUiState(space);

  const [milestones, setMilestones] = useState<AppMilestones | null>(null);
  const [journal, setJournal] = useState<JournalAchievementProjection | null>(null);
  const [keepsakeExtras, setKeepsakeExtras] = useState<ArchivalKeepsakeExtras | null>(null);
  const [keepsakeVisible, setKeepsakeVisible] = useState(false);

  const [expandedNodes, setExpandedNodes] = useState<Record<string, boolean>>({
    ...initialJournalUiState.expandedNodes,
    storyBegins: isReturning
      ? initialJournalUiState.expandedNodes.storyBegins
      : initialJournalUiState.expandedNodes.storyBegins !== false,
  });

  const [expandedCategoryIds, setExpandedCategoryIds] = useState<Set<string>>(
    initialJournalUiState.expandedCategoryIds,
  );
  const [openAchievementId, setOpenAchievementId] = useState<string | null>(
    initialJournalUiState.openAchievementId,
  );
  const [justStampedId, setJustStampedId] = useState<string | null>(null);
  const [detailMd, setDetailMd] = useState<string | null>(null);
  const [productDocMd, setProductDocMd] = useState<string>(() =>
    getPreloadedProductDocumentationMarkdown(),
  );
  const [activeStatIndex, setActiveStatIndex] = useState<number | null>(null);

  const [selectedDay, setSelectedDay] = useState<number | null>(initialJournalUiState.selectedDay);
  const [activeRulerAchievement, setActiveRulerAchievement] = useState<PlaybackAchievement | null>(
    null,
  );

  const revealTapRef = useRef({ count: 0, startedAt: 0 });
  const footerChargeDelayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const footerChargeCompleteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const footerChargeTriggeredRef = useRef(false);
  const footerChargeProgressSV = useSharedValue(0);
  const insets = useSafeAreaInsets();

  // Viewport-reading-line ink timeline shared metrics + entrance ink draw-down
  const timelineTopSV = useSharedValue(220);
  const timelineHeightSV = useSharedValue(360);
  const entranceInkSV = useSharedValue(isReturning || reducedMotion ? 1 : 0);

  useEffect(() => {
    if (isReturning || reducedMotion) {
      entranceInkSV.value = 1;
      return;
    }
    entranceInkSV.value = 0;
    entranceInkSV.value = withTiming(1, {
      duration: 780,
      easing: Easing.out(Easing.cubic),
    });
  }, [entranceInkSV, isReturning, reducedMotion, space]);

  const achievementsByDay = useMemo(() => {
    if (!milestones || !journal) {
      return new Map<number, PlaybackAchievement[]>();
    }
    return groupAchievementsByDay(journal, milestones.firstUseDate, milestones.daysTogether);
  }, [journal, milestones]);

  const effectiveDay = milestones
    ? Math.max(1, Math.min(milestones.daysTogether, selectedDay ?? milestones.daysTogether))
    : null;

  const handleSelectDay = useCallback(
    (day: number) => {
      setSelectedDay(day);
      const stored = getAboutJournalUiState(space);
      aboutJournalUiStateBySpace.set(space, { ...stored, selectedDay: day });
    },
    [space],
  );

  const handleReturnToday = useCallback(() => {
    if (!milestones) return;
    handleSelectDay(milestones.daysTogether);
  }, [handleSelectDay, milestones]);

  const handleActiveAchievementChange = useCallback((achievement: PlaybackAchievement | null) => {
    setActiveRulerAchievement(achievement);
  }, []);

  // Scroll-driven sticky header & viewport-reading-line ink timeline — 100% UI thread
  const scrollY = useSharedValue(isReturning ? initialJournalUiState.scrollOffset || 0 : 0);
  const scrollHandler = useAnimatedScrollHandler({
    onScroll: (event) => {
      'worklet';
      scrollY.value = event.contentOffset.y;
    },
  });

  const heroLabelFadeStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [0, 22], [1, 0], Extrapolation.CLAMP),
  }));

  const heroNumberFadeStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [36, 108], [1, 0], Extrapolation.CLAMP),
  }));

  const stickyEarlyStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [12, 34], [0, 1], Extrapolation.CLAMP),
  }));

  const stickyLateStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [88, 112], [0, 1], Extrapolation.CLAMP),
    transform: [
      { translateY: interpolate(scrollY.value, [88, 112], [4, 0], Extrapolation.CLAMP) },
    ],
  }));

  // Viewport reading line + entrance pen-ink draw-down choreography
  const inkLineAnimatedStyle = useAnimatedStyle(() => {
    const lineHeight = Math.max(1, timelineHeightSV.value - 36);
    const readingY = scrollY.value + viewportHeight * 0.78;
    const scrollProgress = interpolate(
      readingY,
      [timelineTopSV.value, timelineTopSV.value + lineHeight],
      [0.14, 1],
      Extrapolation.CLAMP,
    );
    return {
      height: lineHeight * scrollProgress * entranceInkSV.value,
    };
  });

  const footerChargeBarStyle = useAnimatedStyle(() => ({
    opacity: footerChargeProgressSV.value > 0.01 ? 0.92 : 0,
    transform: [{ scaleX: footerChargeProgressSV.value }],
  }));

  const clearFooterChargeTimers = useCallback(() => {
    if (footerChargeDelayTimerRef.current !== null) {
      clearTimeout(footerChargeDelayTimerRef.current);
      footerChargeDelayTimerRef.current = null;
    }
    if (footerChargeCompleteTimerRef.current !== null) {
      clearTimeout(footerChargeCompleteTimerRef.current);
      footerChargeCompleteTimerRef.current = null;
    }
  }, []);

  const activeSpaceRef = useRef(space);
  activeSpaceRef.current = space;

  const ensureKeepsakeExtrasLoaded = useCallback(() => {
    if (keepsakeExtras) return;
    const targetSpace = space;
    void getArchivalKeepsakeExtras(targetSpace)
      .then((data) => {
        if (activeSpaceRef.current === targetSpace) {
          setKeepsakeExtras(data);
        }
      })
      .catch(() => {});
  }, [keepsakeExtras, space]);

  const openKeepsakeModal = useCallback(() => {
    ensureKeepsakeExtrasLoaded();
    setKeepsakeVisible(true);
  }, [ensureKeepsakeExtrasLoaded]);

  const handleDeveloperTap = () => {
    if (footerChargeTriggeredRef.current) {
      footerChargeTriggeredRef.current = false;
      return;
    }
    if (!isDeveloperModeRevealEnabled) return;
    const now = Date.now();
    const current = revealTapRef.current;
    const count = now - current.startedAt <= 10000 ? current.count + 1 : 1;
    revealTapRef.current = { count, startedAt: count === 1 ? now : current.startedAt };
    if (count >= 7) {
      revealTapRef.current = { count: 0, startedAt: 0 };
      void setDeveloperModeEnabled(true);
      showToast('开发者模式已开启');
    }
  };

  // Delayed 150ms charge bar so rapid 7-tap developer reveal never flashes cinnabar
  const handleFooterPressIn = () => {
    clearFooterChargeTimers();
    footerChargeTriggeredRef.current = false;
    footerChargeDelayTimerRef.current = setTimeout(() => {
      footerChargeProgressSV.value = reducedMotion
        ? 1
        : withTiming(1, {
            duration: FOOTER_CHARGE_DURATION_MS,
            easing: Easing.out(Easing.quad),
          });
      footerChargeCompleteTimerRef.current = setTimeout(() => {
        footerChargeTriggeredRef.current = true;
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
        footerChargeProgressSV.value = 0;
        openKeepsakeModal();
      }, FOOTER_CHARGE_DURATION_MS);
    }, FOOTER_CHARGE_DELAY_MS);
  };

  const handleFooterPressOut = () => {
    clearFooterChargeTimers();
    footerChargeProgressSV.value = withTiming(0, { duration: 120 });
  };

  useEffect(() => {
    return () => {
      clearFooterChargeTimers();
    };
  }, [clearFooterChargeTimers]);

  useEffect(() => {
    let timeout: NodeJS.Timeout;
    if (activeStatIndex !== null) {
      timeout = setTimeout(() => {
        setActiveStatIndex(null);
      }, 5000);
    }
    return () => clearTimeout(timeout);
  }, [activeStatIndex]);

  const isPushingRef = useRef(false);

  // Reset push flag on route focus return so subsequent Back navigation cleans up cached UI state
  useEffect(() => {
    if (isFocused) {
      isPushingRef.current = false;
    }
  }, [isFocused]);

  useEffect(() => {
    let isMounted = true;
    // Strictly isolate space state on space transitions so normal/personal data never bleeds across
    setKeepsakeExtras(null);
    setJustStampedId(null);
    setKeepsakeVisible(false);
    void getJournalAchievementProjection(space)
      .then((data) => {
        if (isMounted) setJournal(data);
      })
      .catch(console.warn);
    void getAppMilestones(space)
      .then((data) => {
        if (isMounted) {
          setMilestones(data);
          setSelectedDay((prev) =>
            prev === null ? data.daysTogether : Math.max(1, Math.min(data.daysTogether, prev)),
          );
        }
      })
      .catch(console.warn);

    // Background prefetch of detailed markdown & product doc assets
    import('../services/milestoneService').then(({ generateMilestonesDetailMarkdown }) => {
      generateMilestonesDetailMarkdown(space)
        .then((md) => {
          if (isMounted) {
            setDetailMd(md);
          }
        })
        .catch(() => {});
    });

    prefetchProductDocumentationAssets()
      .then(() => {
        if (isMounted) {
          setProductDocMd(getPreloadedProductDocumentationMarkdown());
        }
      })
      .catch(() => {});

    // Defer keepsake aggregate SQL until after first-paint interactions settle
    const interactionTask = InteractionManager.runAfterInteractions(() => {
      void getArchivalKeepsakeExtras(space)
        .then((data) => {
          if (isMounted) {
            setKeepsakeExtras(data);
          }
        })
        .catch(() => {});
    });

    return () => {
      isMounted = false;
      interactionTask.cancel();
      if (!isPushingRef.current) {
        aboutJournalUiStateBySpace.delete(space);
      }
    };
  }, [space]);

  const openUrl = (url: string) => {
    Linking.openURL(url).catch(() => {});
  };

  const handleCheckAllUpdates = async () => {
    await checkAllAppUpdates({ showToast, openUrl });
  };

  const toggleNode = (nodeKey: string) => {
    void Haptics.selectionAsync().catch(() => {});
    setExpandedNodes((prev) => {
      const next = { ...prev, [nodeKey]: !prev[nodeKey] };
      const stored = getAboutJournalUiState(space);
      aboutJournalUiStateBySpace.set(space, { ...stored, expandedNodes: next });
      return next;
    });
  };

  const toggleCategory = (categoryId: string) => {
    setExpandedCategoryIds((previous) => {
      const next = new Set(previous);
      if (next.has(categoryId)) next.delete(categoryId);
      else next.add(categoryId);
      const stored = getAboutJournalUiState(space);
      aboutJournalUiStateBySpace.set(space, { ...stored, expandedCategoryIds: next });
      return next;
    });
  };

  const openAchievement = async (achievement: JournalAchievementRecord) => {
    const wasUnread = achievement.readAt === null;
    setOpenAchievementId((current) => {
      const next = current === achievement.achievementId ? null : achievement.achievementId;
      const stored = getAboutJournalUiState(space);
      aboutJournalUiStateBySpace.set(space, { ...stored, openAchievementId: next });
      return next;
    });

    if (wasUnread) {
      setJustStampedId(achievement.achievementId);
      await markJournalAchievementRead(space, achievement.achievementId).catch(() => {});
      setJournal((current) =>
        current
          ? {
              ...current,
              categories: current.categories.map((category) => ({
                ...category,
                achievements: category.achievements.map((item) =>
                  item.achievementId === achievement.achievementId
                    ? { ...item, readAt: Date.now() }
                    : item,
                ),
                hasUnread: category.achievements.some(
                  (item) =>
                    item.achievementId !== achievement.achievementId && item.readAt === null,
                ),
              })),
              unreadCategoryIds: current.unreadCategoryIds
                .map((id) => {
                  if (id !== achievement.category) return id;
                  const category = current.categories.find((item) => item.id === id);
                  return category &&
                    category.achievements.some(
                      (item) =>
                        item.achievementId !== achievement.achievementId && item.readAt === null,
                    )
                    ? id
                    : null;
                })
                .filter(
                  (id): id is JournalAchievementProjection['unreadCategoryIds'][number] =>
                    id !== null,
                ),
            }
          : current,
      );
    } else {
      void Haptics.selectionAsync().catch(() => {});
    }
  };

  const navigateAchievement = (achievement: JournalAchievementRecord) => {
    void openAchievement(achievement);
    const stored = getAboutJournalUiState(space);
    aboutJournalUiStateBySpace.set(space, {
      ...stored,
      scrollOffset: scrollY.value,
      selectedDay: effectiveDay,
    });
    isPushingRef.current = true;

    const payload = achievement.sourcePayload;
    switch (achievement.routeKind) {
      case 'asset':
        if (achievement.sourceId)
          onPushRoute({ name: 'image-detail', imageId: Number(achievement.sourceId), space });
        break;
      case 'thread':
        if (achievement.sourceId)
          onPushRoute({
            name: 'ai-chat',
            threadId: achievement.sourceId,
            searchTargetMessageId:
              typeof payload.messageId === 'string' ? payload.messageId : undefined,
            space,
          });
        break;
      case 'memory-board':
        if (typeof payload.threadId === 'string') {
          onPushRoute({ name: 'ai-memory-board', threadId: payload.threadId, space });
        }
        break;
      case 'diary':
        if (achievement.sourceId)
          onPushRoute({ name: 'diary-reader', diaryId: achievement.sourceId, space });
        break;
      case 'dream':
        if (achievement.sourceId)
          onPushRoute({ name: 'dream-reader', dreamId: achievement.sourceId, space });
        break;
      case 'ip':
        if (achievement.sourceId)
          onPushRoute({ name: 'ip-detail', ipId: Number(achievement.sourceId), space });
        break;
      case 'group':
        if (achievement.sourceId && typeof payload.ipId === 'number') {
          onPushRoute({
            name: 'group-images',
            ipId: payload.ipId,
            groupId: Number(achievement.sourceId),
            space,
          });
        }
        break;
      case 'tag':
        if (achievement.sourceId)
          onPushRoute({ name: 'tag-result', tagId: Number(achievement.sourceId), space });
        break;
      case 'all-assets':
        onPushRoute({ name: 'all-images', space });
        break;
      case 'knowledge':
        if (achievement.sourceId)
          onPushRoute({ name: 'ai-document-reader', documentId: achievement.sourceId, space });
        break;
      case 'role':
        if (achievement.sourceId)
          onPushRoute({ name: 'ai-role-card-detail', roleCardId: achievement.sourceId, space });
        break;
      case 'branch-tree':
        if (achievement.sourceId)
          onPushRoute({ name: 'ai-branch-tree', threadId: achievement.sourceId, space });
        break;
      default:
        break;
    }
  };

  const handleRulerAchievementPress = useCallback(
    (item: PlaybackAchievement) => {
      navigateAchievement(item.original);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [space, effectiveDay],
  );

  const handleTimelineLayout = (event: LayoutChangeEvent) => {
    const { y, height } = event.nativeEvent.layout;
    timelineTopSV.value = y;
    timelineHeightSV.value = Math.max(120, height);
  };

  const renderStatsGrid = () => {
    if (!milestones) return null;
    const stats = [
      {
        label: '光影瞬间',
        value: milestones.totalImages,
        explanation: `累计保存了 ${milestones.totalImages} 份图片与视频素材`,
      },
      {
        label: '思维交汇',
        value: milestones.totalAiMessages,
        explanation: `累计产生了 ${milestones.totalAiMessages} 条对话消息`,
      },
      {
        label: '专属世界',
        value: milestones.totalIps,
        explanation: `共建立了 ${milestones.totalIps} 个 IP 设定`,
      },
      {
        label: '记忆结晶',
        value: milestones.totalMemories,
        explanation: `已沉淀 ${milestones.totalMemories} 个核心记忆切片`,
      },
      {
        label: '特别珍藏',
        value: milestones.totalFavoriteImages,
        explanation: `共收藏了 ${milestones.totalFavoriteImages} 份重要素材`,
      },
      {
        label: '存储占用',
        value: formatBytes(milestones.totalStorageBytes),
        explanation: `当前本地数据共占用 ${formatBytes(milestones.totalStorageBytes)} 存储空间`,
      },
    ];
    const statRows = [0, 2, 4];

    return (
      <View style={styles.gridContainer}>
        {statRows.map((rowStart) => {
          const activeIndexInRow =
            activeStatIndex !== null && activeStatIndex >= rowStart && activeStatIndex < rowStart + 2
              ? activeStatIndex
              : null;
          return (
            <View key={rowStart} style={styles.statRow}>
              <View style={styles.statCells}>
                {stats.slice(rowStart, rowStart + 2).map((stat, offset) => {
                  const index = rowStart + offset;
                  const isFocusedStat = activeStatIndex === null || activeStatIndex === index;
                  return (
                    <Pressable
                      key={stat.label}
                      onPress={() => {
                        void Haptics.selectionAsync().catch(() => {});
                        setActiveStatIndex(activeStatIndex === index ? null : index);
                      }}
                      style={[styles.gridItem, !isFocusedStat && styles.gridItemDimmed]}
                    >
                      <Text
                        style={[
                          styles.gridValue,
                          {
                            color:
                              activeStatIndex === index ? palette.cinnabar : palette.inkTitle,
                          },
                        ]}
                      >
                        {stat.value}
                      </Text>
                      <Text style={[styles.gridLabel, { color: palette.inkTertiary }]}>
                        {stat.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              {activeIndexInRow !== null ? (
                <Animated.Text
                  entering={isReturning ? FadeInDown.duration(0) : FadeInDown.duration(180)}
                  style={[styles.statExplanation, { color: palette.inkSecondary }]}
                >
                  {stats[activeIndexInRow].explanation}
                </Animated.Text>
              ) : null}
            </View>
          );
        })}
        <Pressable
          hitSlop={12}
          onPress={() =>
            onPushRoute({ name: 'milestones-detail', space, preloadedMarkdown: detailMd })
          }
          style={({ pressed }) => [styles.detailLinkBtn, pressed && styles.pressed]}
        >
          <Text style={[styles.detailLinkText, { color: palette.inkSecondary }]}>
            查看详细信息 ↗
          </Text>
        </Pressable>
      </View>
    );
  };

  return (
    <View style={[styles.root, { backgroundColor: palette.paperBase }]}>
      {/* Viewport-fixed offscreen-baked Skia archival cotton paper sheet */}
      <AboutArchivalPaper
        bottomInset={insets.bottom}
        scrollY={scrollY}
        skipEntrance={isReturning}
        space={space}
        topInset={insets.top}
      />

      <ScreenScaffold
        backgroundColor="transparent"
        contentContainerStyle={{ padding: 0, gap: 0, flex: 1 }}
        fullScreen
        scrollable={false}
        showHeader={false}
      >
        <AnimatedRNGHScrollView
          bounces={false}
          contentContainerStyle={[
            styles.scrollContent,
            {
              paddingTop: insets.top + spacing[2],
              paddingBottom: insets.bottom + spacing[12],
            },
          ]}
          contentOffset={
            isReturning && initialJournalUiState.scrollOffset
              ? { x: 0, y: initialJournalUiState.scrollOffset }
              : undefined
          }
          onScroll={scrollHandler}
          overScrollMode="never"
          scrollEventThrottle={16}
          showsVerticalScrollIndicator={false}
          style={{ flex: 1 }}
        >
          {/* HERO AREA */}
          <View style={styles.heroArea}>
            <Animated.View style={[styles.heroLabelRow, heroLabelFadeStyle]}>
              <Pressable
                accessibilityLabel="返回"
                hitSlop={16}
                onPress={onBack}
                style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
              >
                <Feather color={palette.inkTitle} name="arrow-left" size={20} />
              </Pressable>
              <Animated.Text
                entering={isReturning ? FadeIn.duration(0) : FadeIn.duration(650)}
                style={[styles.heroLabel, { color: palette.inkSecondary }]}
              >
                已陪伴你
              </Animated.Text>
            </Animated.View>

            <Animated.View style={[styles.heroCounterWrap, heroNumberFadeStyle]}>
              <Animated.View
                entering={
                  isReturning
                    ? FadeInUp.duration(0)
                    : FadeInUp.delay(90).duration(580).springify().damping(18).stiffness(190)
                }
              >
                <RollingDayCounter
                  accentColor={palette.cinnabar}
                  onPressReturnToday={handleReturnToday}
                  textColor={palette.inkTitle}
                  totalDays={milestones?.daysTogether ?? null}
                  unitColor={palette.inkTertiary}
                  value={effectiveDay}
                />
              </Animated.View>
            </Animated.View>

            {milestones && effectiveDay !== null ? (
              <Animated.View
                entering={
                  isReturning
                    ? FadeIn.duration(0)
                    : FadeInUp.delay(160).duration(520).easing(Easing.out(Easing.cubic))
                }
                style={styles.vernierHost}
              >
                <AboutVernierRuler
                  achievementsByDay={achievementsByDay}
                  firstUseDate={milestones.firstUseDate}
                  isFocused={isFocused && !keepsakeVisible}
                  onActiveAchievementChange={handleActiveAchievementChange}
                  onPressAchievement={handleRulerAchievementPress}
                  onSelectDay={handleSelectDay}
                  palette={palette}
                  selectedDay={effectiveDay}
                  skipEntrance={isReturning}
                  totalDays={milestones.daysTogether}
                />
              </Animated.View>
            ) : null}
          </View>

          {/* VIEWPORT-READING-LINE INK TIMELINE */}
          <View onLayout={handleTimelineLayout} style={styles.timelineArea}>
            {/* Pencil guide under-line */}
            <View style={[styles.timelineHairline, { backgroundColor: palette.hairline }]} />
            {/* Pen-ink progress over-line */}
            <Animated.View
              pointerEvents="none"
              style={[
                styles.timelineInkLine,
                {
                  backgroundColor: palette.isDark
                    ? 'rgba(244, 241, 234, 0.30)'
                    : 'rgba(24, 24, 27, 0.28)',
                },
                inkLineAnimatedStyle,
              ]}
            />

            {milestones ? (
              <View>
                {/* NODE 1: 故事开始 */}
                <Animated.View
                  entering={
                    isReturning
                      ? FadeInUp.duration(0)
                      : FadeInUp.delay(200).duration(480).easing(Easing.out(Easing.cubic))
                  }
                  style={styles.timelineNode}
                >
                  <Pressable
                    hitSlop={12}
                    onPress={() => toggleNode('storyBegins')}
                    style={styles.nodeHeader}
                  >
                    <View
                      style={[
                        styles.pearl,
                        {
                          backgroundColor: expandedNodes.storyBegins
                            ? palette.inkTitle
                            : palette.inkMuted,
                        },
                        expandedNodes.storyBegins && styles.pearlActive,
                      ]}
                    />
                    <Text style={[styles.nodeTitle, { color: palette.inkTitle }]}>故事开始</Text>
                  </Pressable>
                  {expandedNodes.storyBegins && (
                    <Animated.View
                      entering={isReturning ? FadeIn.duration(0) : FadeIn.duration(220)}
                      style={styles.nodeContent}
                    >
                      <Text style={[styles.poetryText, { color: palette.inkSecondary }]}>
                        {formatJournalDateZh(milestones.firstUseDate)}，你初次翻开这里。{'\n'}
                        彼时的空白，如今已被时光填满。
                      </Text>
                    </Animated.View>
                  )}
                </Animated.View>

                {/* NODE 2: 岁月有声 */}
                <Animated.View
                  entering={
                    isReturning
                      ? FadeInUp.duration(0)
                      : FadeInUp.delay(320).duration(480).easing(Easing.out(Easing.cubic))
                  }
                  style={styles.timelineNode}
                >
                  <Pressable
                    hitSlop={12}
                    onPress={() => toggleNode('firstFootprints')}
                    style={styles.nodeHeader}
                  >
                    <View
                      style={[
                        styles.pearl,
                        {
                          backgroundColor: expandedNodes.firstFootprints
                            ? palette.inkTitle
                            : palette.inkMuted,
                        },
                        expandedNodes.firstFootprints && styles.pearlActive,
                      ]}
                    />
                    <Text style={[styles.nodeTitle, { color: palette.inkTitle }]}>岁月有声</Text>
                  </Pressable>
                  {expandedNodes.firstFootprints && (
                    <Animated.View
                      entering={isReturning ? FadeIn.duration(0) : FadeIn.duration(220)}
                      style={styles.nodeContent}
                    >
                      <View style={styles.achievementList}>
                        {journal?.categories.map((category) => (
                          <JournalAchievementChapter
                            category={category}
                            expanded={expandedCategoryIds.has(category.id)}
                            formatDate={formatJournalDateZh}
                            justStampedId={justStampedId}
                            key={category.id}
                            onNavigate={navigateAchievement}
                            onOpenAchievement={openAchievement}
                            onToggle={() => toggleCategory(category.id)}
                            openAchievementId={openAchievementId}
                            palette={palette}
                          />
                        ))}
                        {!journal?.categories.length ? (
                          <Text style={[styles.poetryText, { color: palette.inkSecondary }]}>
                            时光静候，等待你落笔的第一份记忆...
                          </Text>
                        ) : null}
                      </View>
                    </Animated.View>
                  )}
                </Animated.View>

                {/* NODE 3: 至今 */}
                <Animated.View
                  entering={
                    isReturning
                      ? FadeInUp.duration(0)
                      : FadeInUp.delay(440).duration(480).easing(Easing.out(Easing.cubic))
                  }
                  style={styles.timelineNode}
                >
                  <Pressable
                    hitSlop={12}
                    onPress={() => toggleNode('now')}
                    style={styles.nodeHeader}
                  >
                    <View
                      style={[
                        styles.pearl,
                        {
                          backgroundColor: expandedNodes.now
                            ? palette.inkTitle
                            : palette.inkMuted,
                        },
                        expandedNodes.now && styles.pearlActive,
                      ]}
                    />
                    <Text style={[styles.nodeTitle, { color: palette.inkTitle }]}>至今</Text>
                  </Pressable>
                  {expandedNodes.now && (
                    <Animated.View
                      entering={isReturning ? FadeIn.duration(0) : FadeIn.duration(220)}
                      style={styles.nodeContent}
                    >
                      {renderStatsGrid()}
                    </Animated.View>
                  )}
                </Animated.View>
              </View>
            ) : (
              <View style={{ height: 200 }} />
            )}
          </View>

          <View style={styles.spacer} />

          {/* BOOK-END COLOPHON INDEX (printed directly on cotton paper, zero white box) */}
          <Animated.View
            entering={isReturning ? FadeIn.duration(0) : FadeIn.delay(320).duration(450)}
            style={[
              styles.colophonIndex,
              { borderTopColor: palette.hairline, borderBottomColor: palette.hairline },
            ]}
          >
            <Pressable
              onPress={() => openUrl('https://mist01.com')}
              style={({ pressed }) => [styles.colophonRow, pressed && styles.colophonRowPressed]}
            >
              {({ pressed }) => (
                <>
                  <Text style={[styles.colophonRowLabel, { color: palette.inkPrimary }]}>
                    访问官方网站
                  </Text>
                  <Feather
                    color={palette.inkTertiary}
                    name="arrow-right"
                    size={15}
                    style={pressed ? styles.arrowNudge : undefined}
                  />
                </>
              )}
            </Pressable>

            <View style={[styles.colophonRule, { backgroundColor: palette.hairline }]} />

            <Pressable
              onPress={() =>
                onPushRoute({ name: 'product-doc', space, preloadedMarkdown: productDocMd })
              }
              style={({ pressed }) => [styles.colophonRow, pressed && styles.colophonRowPressed]}
            >
              {({ pressed }) => (
                <>
                  <Text style={[styles.colophonRowLabel, { color: palette.inkPrimary }]}>
                    产品文档
                  </Text>
                  <Feather
                    color={palette.inkTertiary}
                    name="arrow-right"
                    size={15}
                    style={pressed ? styles.arrowNudge : undefined}
                  />
                </>
              )}
            </Pressable>

            <View style={[styles.colophonRule, { backgroundColor: palette.hairline }]} />

            <Pressable
              onPress={handleCheckAllUpdates}
              style={({ pressed }) => [styles.colophonRow, pressed && styles.colophonRowPressed]}
            >
              {({ pressed }) => (
                <>
                  <Text style={[styles.colophonRowLabel, { color: palette.inkPrimary }]}>
                    检查更新
                  </Text>
                  <Feather
                    color={palette.inkTertiary}
                    name="arrow-right"
                    size={15}
                    style={pressed ? styles.arrowNudge : undefined}
                  />
                </>
              )}
            </Pressable>
          </Animated.View>

          {/* COLOPHON STAMP (7-tap dev mode + 150ms-delayed long-press keepsake ticket) */}
          <Animated.View
            entering={isReturning ? FadeInDown.duration(0) : FadeInDown.delay(380).duration(450)}
            style={styles.colophon}
          >
            <Pressable
              accessibilityHint="长按可翻开封底个人活字票根"
              hitSlop={10}
              onPress={handleDeveloperTap}
              onPressIn={handleFooterPressIn}
              onPressOut={handleFooterPressOut}
              style={styles.brandPressTarget}
            >
              <Text style={[styles.brandLogoText, { color: palette.inkTitle }]}>Pixory</Text>
              {/* Subtle cinnabar charge hairline — only appears after 150ms hold (zero flicker on 7-tap) */}
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.footerChargeLine,
                  { backgroundColor: palette.cinnabar },
                  footerChargeBarStyle,
                ]}
              />
            </Pressable>
            <Pressable onPress={handleDeveloperTap}>
              <Text style={[styles.colophonVersion, { color: palette.inkTertiary }]}>
                v{version}
              </Text>
            </Pressable>
            <Text style={[styles.colophonCopyright, { color: palette.inkMuted }]}>
              © {new Date().getFullYear()} Pixory.
            </Text>
          </Animated.View>
        </AnimatedRNGHScrollView>
      </ScreenScaffold>

      {/* Physical top-bezel silk bookmark ribbon (anchored below status bar slit so pulling never detaches) */}
      <BookmarkRibbonPull
        onPullOpen={openKeepsakeModal}
        palette={palette}
        scrollY={scrollY}
        skipEntrance={isReturning}
        topInset={insets.top}
      />

      {/* STICKY FLOATING HEADER */}
      <View
        pointerEvents="box-none"
        style={[styles.stickyBar, { paddingTop: insets.top, height: insets.top + 38 }]}
      >
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, stickyEarlyStyle]}>
          <BlurView
            intensity={72}
            style={StyleSheet.absoluteFill}
            tint={palette.isDark ? 'dark' : 'light'}
          />
          <View
            style={[StyleSheet.absoluteFill, { backgroundColor: palette.stickyBackdrop }]}
          />
          <View
            style={[styles.stickyHairline, { backgroundColor: palette.hairline }]}
          />
        </Animated.View>

        <View pointerEvents="box-none" style={styles.stickyBarContent}>
          <Animated.View pointerEvents="box-none" style={stickyEarlyStyle}>
            <Pressable
              accessibilityLabel="返回"
              hitSlop={16}
              onPress={onBack}
              style={({ pressed }) => [styles.stickyBackBtn, pressed && styles.pressed]}
            >
              <Feather color={palette.inkTitle} name="arrow-left" size={20} />
            </Pressable>
          </Animated.View>

          <View style={styles.stickyTitleRow}>
            <Animated.Text
              numberOfLines={1}
              style={[styles.stickyTitle, { color: palette.inkTitle, flex: 0 }, stickyEarlyStyle]}
            >
              已陪伴你
            </Animated.Text>
            <Animated.Text
              numberOfLines={1}
              style={[styles.stickyTitle, { color: palette.inkTitle, flex: 1 }, stickyLateStyle]}
            >
              {' · '}
              {effectiveDay ?? '...'} 天
              {activeRulerAchievement
                ? `　${formatJournalDateZh(activeRulerAchievement.occurredAt)} ${activeRulerAchievement.title}`
                : ''}
            </Animated.Text>
          </View>
        </View>
      </View>

      {/* HIDDEN ENDPAPER ARCHIVAL KEEPSAKE TICKET MODAL */}
      <ArchivalKeepsakeModal
        extras={keepsakeExtras}
        isFocused={isFocused}
        journal={journal}
        milestones={milestones}
        onClose={() => setKeepsakeVisible(false)}
        onShowToast={showToast}
        palette={palette}
        space={space}
        version={version}
        visible={keepsakeVisible}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    minHeight: 700,
    paddingHorizontal: spacing[6],
    position: 'relative',
  },

  /* --- Sticky Floating Header --- */
  stickyBar: {
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
    zIndex: 10,
  },
  stickyHairline: {
    bottom: 0,
    height: StyleSheet.hairlineWidth,
    left: 0,
    position: 'absolute',
    right: 0,
  },
  stickyBarContent: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    paddingHorizontal: spacing[4],
  },
  stickyBackBtn: {
    alignItems: 'center',
    borderRadius: 18,
    height: 36,
    justifyContent: 'center',
    marginRight: spacing[2],
    width: 36,
  },
  stickyTitleRow: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
  },
  stickyTitle: {
    ...typography.textStyles.bodyStrong,
    flex: 1,
    letterSpacing: 0.4,
  },

  /* --- Hero Area --- */
  heroArea: {
    alignItems: 'flex-start',
    marginBottom: spacing[3],
    marginTop: spacing[2],
  },
  heroLabelRow: {
    alignItems: 'center',
    flexDirection: 'row',
    marginBottom: spacing[2],
    marginLeft: -spacing[2],
  },
  backBtn: {
    alignItems: 'center',
    borderRadius: 18,
    height: 36,
    justifyContent: 'center',
    marginRight: spacing[1],
    width: 36,
  },
  heroLabel: {
    ...typography.textStyles.caption,
    letterSpacing: 2,
    marginBottom: 0,
  },
  heroCounterWrap: {
    marginLeft: spacing[1.5],
  },
  vernierHost: {
    width: '100%',
  },

  /* --- Viewport-Reading-Line Pearl Timeline --- */
  timelineArea: {
    marginBottom: spacing[6],
    paddingHorizontal: spacing[3],
    position: 'relative',
  },
  timelineHairline: {
    bottom: 24,
    left: spacing[3] + 3,
    position: 'absolute',
    top: 22,
    width: 1,
  },
  timelineInkLine: {
    left: spacing[3] + 3,
    position: 'absolute',
    top: 22,
    width: 1.2,
  },
  timelineNode: {
    marginBottom: spacing[8],
  },
  nodeHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    paddingVertical: spacing[2],
  },
  pearl: {
    borderRadius: 3.5,
    height: 7,
    marginRight: spacing[4],
    width: 7,
  },
  pearlActive: {
    transform: [{ scale: 1.2 }],
  },
  nodeTitle: {
    fontFamily: typography.family.serif,
    fontSize: 22,
    letterSpacing: 1,
  },
  nodeContent: {
    marginLeft: spacing[4] + 7,
    overflow: 'hidden',
    paddingBottom: spacing[2],
    paddingTop: spacing[3],
  },
  poetryText: {
    ...typography.textStyles.body,
    fontFamily: typography.family.mono,
    lineHeight: 24,
  },
  achievementList: {
    marginTop: spacing[1],
  },

  /* --- 6-Grid Stats --- */
  gridContainer: {
    marginTop: spacing[2],
  },
  statRow: {
    marginBottom: spacing[6],
    width: '100%',
  },
  statCells: {
    flexDirection: 'row',
  },
  gridItem: {
    flex: 1,
    minWidth: 0,
  },
  gridItemDimmed: {
    opacity: 0.42,
  },
  gridValue: {
    fontFamily: typography.family.mono,
    fontSize: 20,
    fontVariant: ['tabular-nums'],
    fontWeight: '500',
    marginBottom: 4,
  },
  gridLabel: {
    ...typography.textStyles.caption,
  },
  statExplanation: {
    ...typography.textStyles.caption,
    lineHeight: 19,
    marginTop: spacing[2],
  },
  detailLinkBtn: {
    alignSelf: 'flex-start',
    marginTop: spacing[1],
    paddingVertical: spacing[2],
  },
  detailLinkText: {
    ...typography.textStyles.caption,
    letterSpacing: 0.5,
  },

  spacer: {
    flex: 1,
    minHeight: spacing[6],
  },

  /* --- Book-end Colophon Index (zero white card chrome) --- */
  colophonIndex: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderTopWidth: StyleSheet.hairlineWidth,
    marginBottom: spacing[8],
    marginHorizontal: spacing[1],
  },
  colophonRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 48,
    paddingHorizontal: spacing[1],
    paddingVertical: spacing[3],
  },
  colophonRowPressed: {
    opacity: 0.62,
  },
  colophonRowLabel: {
    ...typography.textStyles.body,
    letterSpacing: 0.4,
  },
  colophonRule: {
    height: StyleSheet.hairlineWidth,
    width: '100%',
  },
  arrowNudge: {
    transform: [{ translateX: 3 }],
  },

  /* --- Colophon Footer --- */
  colophon: {
    alignItems: 'center',
    paddingBottom: spacing[4],
  },
  brandPressTarget: {
    alignItems: 'center',
    paddingBottom: 4,
  },
  brandLogoText: {
    fontFamily: typography.family.serif,
    fontSize: 24,
    letterSpacing: 1.2,
  },
  footerChargeLine: {
    borderRadius: 1,
    bottom: 0,
    height: 1.5,
    position: 'absolute',
    width: 48,
  },
  colophonVersion: {
    ...typography.textStyles.galleryMono,
    fontSize: 11,
    letterSpacing: 0.8,
    marginTop: spacing[1.5],
  },
  colophonCopyright: {
    ...typography.textStyles.micro,
    fontSize: 10,
    letterSpacing: 0.6,
    marginTop: spacing[1],
  },
  pressed: {
    opacity: 0.62,
  },
});
