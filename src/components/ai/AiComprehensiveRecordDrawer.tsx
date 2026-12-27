import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Dimensions,
  FlatList,
  PanResponder,
  Platform,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';

import { AppDialog } from '../AppDialog';
import type { AiThreadHistoryItem } from '../../database/repositories/aiThreadRepository';
import { metrics, radius, rhythm, shadows, spacing, typography } from '../../design/tokens';
import { formatAiHistoryMinute } from '../../utils/aiTimeFormatters';
import { formatMessagePreview } from '../../utils/formatMessagePreview';
import { aiLightColors } from './aiLightTheme';
import { LEFT_DRAWER_WIDTH } from './AiPushScaleDrawerStage';

const DRAWER_WIDTH_RATIO = 0.86;
const SCREEN_WIDTH = Dimensions.get('window').width;
const DRAWER_WIDTH = SCREEN_WIDTH * DRAWER_WIDTH_RATIO;
const SWIPE_CLOSE_THRESHOLD = DRAWER_WIDTH * 0.35;

interface AiComprehensiveRecordDrawerProps {
  visible: boolean;
  recentThreads: AiThreadHistoryItem[];
  activeThreadId?: string | null;
  onClose: () => void;
  onNewChat: () => void;
  onOpenRoleLibrary: () => void;
  onOpenHistory: () => void;
  onOpenGlobalMaterials: () => void;
  onOpenProviderSettings: () => void;
  onOpenThread: (thread: AiThreadHistoryItem) => void;
  onTogglePinThread?: (thread: AiThreadHistoryItem, isPinned: boolean) => Promise<void> | void;
  onRenameThread?: (thread: AiThreadHistoryItem, title: string) => Promise<void> | void;
  onDeleteThread?: (thread: AiThreadHistoryItem) => Promise<void> | void;
  /**
   * 可选：当设置按钮在屏幕上的位置可测量时回调，用于引导遮罩的精准高亮。
   * 参数为按钮相对屏幕的 { x, y, width, height, borderRadius }。
   */
  onSettingsButtonLayout?: (rect: { x: number; y: number; width: number; height: number; borderRadius: number }) => void;
  /** 侧边栏展开形态：classic 为传统浮层覆盖，push_scale 为底层画布推挤缩放 */
  presentationMode?: 'classic' | 'push_scale';
}

export function AiComprehensiveRecordDrawer({
  visible,
  recentThreads,
  activeThreadId = null,
  onClose,
  onNewChat,
  onOpenRoleLibrary,
  onOpenHistory,
  onOpenGlobalMaterials,
  onOpenProviderSettings,
  onOpenThread,
  onTogglePinThread,
  onRenameThread,
  onDeleteThread,
  onSettingsButtonLayout,
  presentationMode = 'classic',
}: AiComprehensiveRecordDrawerProps) {
  const isPushScale = presentationMode === 'push_scale';
  const isPushScaleRef = useRef(isPushScale);
  isPushScaleRef.current = isPushScale;
  const closedOffset = isPushScale ? -DRAWER_WIDTH * 0.22 : -DRAWER_WIDTH;
  const insets = useSafeAreaInsets();
  const statusBarHeight =
    Platform.OS === 'android'
      ? Math.max(StatusBar.currentHeight ?? 0, insets.top)
      : insets.top;
  const [mounted, setMounted] = useState(false);
  const [actionThread, setActionThread] = useState<AiThreadHistoryItem | null>(null);
  const [renameThread, setRenameThread] = useState<AiThreadHistoryItem | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deleteThread, setDeleteThread] = useState<AiThreadHistoryItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);

  // ref 用于测量设置按钮的屏幕坐标，供引导遮罩精准高亮
  const settingsButtonRef = useRef<View>(null);
  const overlayRef = useRef<View>(null);
  const settingsBtnLayoutRef = useRef<{ x: number; y: number; width: number; height: number } | null>(null);

  const slideAnim = useRef(new Animated.Value(closedOffset)).current;
  const scrimOpacity = useRef(new Animated.Value(0)).current;
  const drawerTranslateX = useRef(new Animated.Value(0)).current;
  const drawerAnimationRef = useRef<Animated.CompositeAnimation | null>(null);

  function startDrawerAnimation(
    animation: Animated.CompositeAnimation,
    onFinished?: () => void,
  ) {
    drawerAnimationRef.current?.stop();
    drawerAnimationRef.current = animation;
    animation.start(({ finished }) => {
      if (!finished) {
        return;
      }
      drawerAnimationRef.current = null;
      onFinished?.();
    });
  }

  // Mount / unmount with animation
  useEffect(() => {
    const reportFallbackLayoutIfNeeded = () => {
      if (!onSettingsButtonLayout || !settingsBtnLayoutRef.current) {
        return;
      }
      const { x, y, width, height } = settingsBtnLayoutRef.current;
      if (width > 0 && height > 0) {
        onSettingsButtonLayout({
          x: spacing[5] + x,
          y: (isPushScale ? statusBarHeight + spacing[3] : spacing[10]) + y,
          width,
          height,
          borderRadius: radius.md,
        });
      }
    };

    const triggerSettingsButtonMeasure = () => {
      if (!onSettingsButtonLayout) {
        return;
      }
      if (!settingsButtonRef.current || !overlayRef.current) {
        reportFallbackLayoutIfNeeded();
        return;
      }
      const attemptMeasurement = (retries: number) => {
        overlayRef.current?.measureInWindow((ox, oy, ow, oh) => {
          settingsButtonRef.current?.measureInWindow((bx, by, width, height) => {
            const invalidMeasure =
              width <= 0 ||
              height <= 0 ||
              ow <= 0 ||
              oh <= 0 ||
              (bx === 0 && by === 0);
            // In push_scale mode, wait until the underlay parallax spring settles near ox = 0
            const springStillMoving = isPushScale && Math.abs(ox) > 1.5 && retries > 2;
            if (invalidMeasure || springStillMoving) {
              if (retries > 0) {
                setTimeout(() => attemptMeasurement(retries - 1), 45);
              } else {
                reportFallbackLayoutIfNeeded();
              }
              return;
            }
            const pageX = bx - ox;
            const pageY = by - oy;
            onSettingsButtonLayout({ x: pageX, y: pageY, width, height, borderRadius: radius.md });
          });
        });
      };
      attemptMeasurement(10);
    };

    if (isPushScale) {
      // push_scale 模式下，视差与透明度由外层 AiPushScaleDrawerStage 的 Reanimated progress 同源驱动，内部保持 0 位移预挂载
      setMounted(true);
      slideAnim.setValue(0);
      drawerTranslateX.setValue(0);
      scrimOpacity.setValue(0);
      if (visible) {
        // 先用已预挂载的静态布局立即提供兜底坐标，再在弹簧落定后精确复测
        reportFallbackLayoutIfNeeded();
        const timer = setTimeout(triggerSettingsButtonMeasure, 340);
        return () => clearTimeout(timer);
      }
      return undefined;
    }

    if (visible) {
      setMounted(true);
      drawerTranslateX.setValue(0);
      startDrawerAnimation(Animated.parallel([
        Animated.spring(slideAnim, {
          toValue: 0,
          damping: 30,
          stiffness: 180,
          mass: 1,
          useNativeDriver: true,
        }),
        Animated.timing(scrimOpacity, {
          toValue: 1,
          duration: 350,
          useNativeDriver: true,
        }),
      ]), triggerSettingsButtonMeasure);
    } else {
      drawerTranslateX.setValue(0);
      if (!mounted) {
        slideAnim.setValue(closedOffset);
        scrimOpacity.setValue(0);
        return;
      }
      startDrawerAnimation(Animated.parallel([
        Animated.timing(slideAnim, {
          toValue: closedOffset,
          duration: 220,
          useNativeDriver: true,
        }),
        Animated.timing(scrimOpacity, {
          toValue: 0,
          duration: 180,
          useNativeDriver: true,
        }),
      ]), () => {
        setMounted(false);
      });
    }
    return undefined;
  }, [visible, isPushScale, closedOffset]);


  // Swipe-left-to-close pan responder on the drawer panel (classic mode only; push_scale is unified in AiPushScaleDrawerStage)
  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_evt, gs) =>
        !isPushScaleRef.current &&
        Math.abs(gs.dx) > 8 &&
        Math.abs(gs.dx) > Math.abs(gs.dy) &&
        gs.dx < 0,
      onPanResponderMove: (_evt, gs) => {
        const clampedDx = Math.min(0, gs.dx);
        drawerTranslateX.setValue(clampedDx);
        const progress = 1 + clampedDx / DRAWER_WIDTH;
        scrimOpacity.setValue(Math.max(0, progress));
      },
      onPanResponderRelease: (_evt, gs) => {
        if (gs.dx < -SWIPE_CLOSE_THRESHOLD || gs.vx < -0.5) {
          // Close from the dragged position without double-counting translate values.
          slideAnim.setValue(Math.max(-DRAWER_WIDTH, Math.min(0, gs.dx)));
          drawerTranslateX.setValue(0);
          startDrawerAnimation(Animated.parallel([
            Animated.timing(slideAnim, {
              toValue: -DRAWER_WIDTH,
              duration: 200,
              useNativeDriver: true,
            }),
            Animated.timing(scrimOpacity, {
              toValue: 0,
              duration: 160,
              useNativeDriver: true,
            }),
          ]), () => {
            setMounted(false);
            onClose();
          });
        } else {
          // Snap back open
          Animated.parallel([
            Animated.spring(drawerTranslateX, {
              toValue: 0,
              damping: 24,
              stiffness: 280,
              useNativeDriver: true,
            }),
            Animated.timing(scrimOpacity, {
              toValue: 1,
              duration: 100,
              useNativeDriver: true,
            }),
          ]).start();
        }
      },
      onPanResponderTerminate: () => {
        Animated.spring(drawerTranslateX, {
          toValue: 0,
          damping: 24,
          stiffness: 280,
          useNativeDriver: true,
        }).start();
        Animated.timing(scrimOpacity, {
          toValue: 1,
          duration: 100,
          useNativeDriver: true,
        }).start();
      },
    }),
  ).current;

  if (!isPushScale && !mounted && !visible) {
    return null;
  }

  const visibleRecents = recentThreads;

  async function handleTogglePin(thread: AiThreadHistoryItem) {
    if (!onTogglePinThread) return;
    setActionThread(null);
    setBusy(true);
    try {
      const nextPinned = !thread.isPinned;
      await onTogglePinThread(thread, nextPinned);
      setStatusText(nextPinned ? '已置顶会话。' : '已取消置顶。');
    } catch (error) {
      setStatusText(error instanceof Error ? error.message : '操作失败');
    } finally {
      setBusy(false);
    }
  }

  function openRecentActionPopover(thread: AiThreadHistoryItem) {
    setStatusText(null);
    setActionThread((current) => current?.id === thread.id ? null : thread);
  }

  function startRenameThread(thread: AiThreadHistoryItem) {
    setActionThread(null);
    setRenameThread(thread);
    setRenameValue(thread.title);
    setStatusText(null);
  }

  function startDeleteThread(thread: AiThreadHistoryItem) {
    setActionThread(null);
    setDeleteThread(thread);
    setStatusText(null);
  }

  async function confirmRenameThread() {
    if (!renameThread || !onRenameThread) {
      return;
    }
    const title = renameValue.trim();
    if (!title) {
      return;
    }
    setBusy(true);
    try {
      await onRenameThread(renameThread, title);
      setRenameThread(null);
      setRenameValue('');
      setStatusText('已重命名会话。');
    } catch (error) {
      setStatusText(error instanceof Error ? error.message : '重命名失败');
    } finally {
      setBusy(false);
    }
  }

  async function confirmDeleteThread() {
    if (!deleteThread || !onDeleteThread) {
      return;
    }
    setBusy(true);
    try {
      await onDeleteThread(deleteThread);
      setDeleteThread(null);
      setStatusText('已移入回收站。');
    } catch (error) {
      setStatusText(error instanceof Error ? error.message : '移入回收站失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <View
        ref={overlayRef}
        pointerEvents="box-none"
        style={[styles.overlay, isPushScale && styles.overlayPushScale]}
        collapsable={false}
      >
        {/* Animated scrim (classic overlay mode only; push_scale uses No Scrim) */}
        {!isPushScale ? (
          <>
            <Animated.View
              pointerEvents="none"
              style={[styles.scrimBase, { opacity: scrimOpacity }]}
            />
            <Pressable
              accessibilityLabel="关闭综合记录"
              accessibilityRole="button"
              onPress={onClose}
              style={styles.scrimTouchable}
            />
          </>
        ) : null}
        {/* Animated sliding drawer */}
        <Animated.View
          renderToHardwareTextureAndroid={!isPushScale}
          shouldRasterizeIOS={!isPushScale}
          style={[
            styles.drawer,
            isPushScale && styles.drawerPushScale,
            {
              paddingTop: isPushScale ? statusBarHeight + spacing[3] : spacing[10],
              // push_scale 模式下外层容器底部内边距归零，使滚动列表视口 100% 延伸至物理屏幕底边，消除底部截断
              paddingBottom: isPushScale ? 0 : Math.max(insets.bottom, spacing[5]),
              transform: [
                {
                  translateX: Animated.add(slideAnim, drawerTranslateX),
                },
              ],
            },
          ]}
          {...panResponder.panHandlers}
        >
          {!isPushScale ? (
            <>
              <LinearGradient
                colors={[aiLightColors.canvas, '#E2E2E2']}
                end={{ x: 1, y: 0 }}
                start={{ x: 0, y: 0 }}
                style={styles.drawerGradient}
              />
              <View pointerEvents="none" style={styles.drawerHighlight} />
            </>
          ) : null}
          <View style={styles.brandRow}>
            <Text style={styles.brand}>Pixory AI</Text>
            <View
              ref={settingsButtonRef}
              collapsable={false}
              onLayout={(e) => {
                settingsBtnLayoutRef.current = e.nativeEvent.layout;
              }}
            >
              <Pressable
                accessibilityLabel="AI 设置"
                accessibilityRole="button"
                onPress={onOpenProviderSettings}
                style={({ pressed }) => [styles.settingsButton, pressed && styles.pressed]}
              >
                <Ionicons color={aiLightColors.ink} name="settings-outline" size={18} />
              </Pressable>
            </View>
          </View>
          <View style={[styles.primaryActions, isPushScale && styles.primaryActionsIsland]}>
            <DrawerAction icon="add-circle-outline" label="新聊天" onPress={onNewChat} tone="accent" />
            <DrawerAction icon="person-circle-outline" label="角色库" onPress={onOpenRoleLibrary} />
            <DrawerAction icon="chatbubbles-outline" label="历史记录" onPress={onOpenHistory} />
            <DrawerAction icon="folder-open-outline" label="总资料库" onPress={onOpenGlobalMaterials} />
          </View>
          {!isPushScale ? <View style={styles.divider} /> : null}
          <Text style={styles.sectionTitle}>最近</Text>
          {statusText ? <Text accessibilityLiveRegion="polite" style={styles.statusText}>{statusText}</Text> : null}
          <FlatList
            ListEmptyComponent={<Text style={styles.emptyText}>暂无最近会话</Text>}
            contentContainerStyle={[
              styles.recentList,
              isPushScale && { paddingBottom: Math.max(insets.bottom + spacing[6], spacing[10]) },
            ]}
            data={visibleRecents}
            initialNumToRender={15}
            keyExtractor={(thread) => thread.id}
            renderItem={({ item: thread }) => {
              const isActiveThread = thread.id === activeThreadId;
              const lastChatTime = formatAiHistoryMinute(thread.lastMessageAt ?? thread.updatedAt);
              return (
                <View style={styles.recentItem}>
                  <Pressable
                    accessibilityHint="长按可置顶、重命名或移入回收站"
                    accessibilityRole="button"
                    onLongPress={() => openRecentActionPopover(thread)}
                    onPress={() => {
                      if (actionThread || deleteThread) {
                        setActionThread(null);
                        setDeleteThread(null);
                        return;
                      }
                      if (isActiveThread) {
                        return;
                      }
                      onOpenThread(thread);
                    }}
                    style={({ pressed }) => [
                      styles.recentRow,
                      (isActiveThread || actionThread?.id === thread.id) && styles.recentRowActive,
                      pressed && !isActiveThread && styles.pressed,
                    ]}
                  >
                    <View style={styles.recentTitleRow}>
                      {thread.isPinned ? (
                        <Ionicons color={aiLightColors.primaryActive} name="pin" size={12} />
                      ) : null}
                      <Text numberOfLines={1} style={styles.recentTitle}>
                        {thread.title}
                      </Text>
                      <Text numberOfLines={1} style={styles.recentTime}>{lastChatTime}</Text>
                    </View>
                    <View style={styles.recentMetaRow}>
                      <Text numberOfLines={1} style={styles.recentMeta}>
                        {formatMessagePreview(thread.lastMessagePreview, '暂无消息')}
                      </Text>
                      {isActiveThread ? <Text style={styles.currentThreadBadge}>当前聊天</Text> : null}
                    </View>
                    {actionThread?.id === thread.id ? (
                      <View style={styles.recentActionPopover}>
                        {onTogglePinThread ? (
                          <>
                            <Pressable
                              accessibilityLabel={thread.isPinned ? '取消置顶最近会话' : '置顶最近会话'}
                              accessibilityRole="button"
                              onPress={() => void handleTogglePin(thread)}
                              style={({ pressed }) => [styles.recentActionButton, pressed && styles.pressed]}
                            >
                              <Ionicons
                                color={aiLightColors.ink}
                                name={thread.isPinned ? 'pin-outline' : 'pin'}
                                size={16}
                              />
                              <Text style={styles.recentActionText}>
                                {thread.isPinned ? '取消置顶' : '置顶'}
                              </Text>
                            </Pressable>
                            <View style={styles.recentActionDivider} />
                          </>
                        ) : null}
                        <Pressable accessibilityLabel="重命名最近会话" accessibilityRole="button" onPress={() => startRenameThread(thread)} style={({ pressed }) => [styles.recentActionButton, pressed && styles.pressed]}>
                          <Ionicons color={aiLightColors.ink} name="create-outline" size={16} />
                          <Text style={styles.recentActionText}>重命名</Text>
                        </Pressable>
                        <View style={styles.recentActionDivider} />
                        <Pressable accessibilityLabel="移入回收站最近会话" accessibilityRole="button" onPress={() => startDeleteThread(thread)} style={({ pressed }) => [styles.recentActionButton, pressed && styles.pressed]}>
                          <Ionicons color={aiLightColors.primaryActive} name="trash-outline" size={16} />
                          <Text style={[styles.recentActionText, styles.recentActionDangerText]}>回收站</Text>
                        </Pressable>
                      </View>
                    ) : null}
                  </Pressable>
                  {deleteThread?.id === thread.id ? (
                    <View style={styles.recentDeleteConfirm}>
                      <Text numberOfLines={2} style={styles.recentDeleteText}>
                        将「{thread.title}」移入回收站？
                      </Text>
                      <View style={styles.recentDeleteActions}>
                        <Pressable accessibilityLabel="确认移入回收站最近会话" accessibilityRole="button" disabled={busy} onPress={confirmDeleteThread} style={({ pressed }) => [styles.recentDeleteButton, busy && styles.disabled, pressed && !busy && styles.pressed]}>
                          <Text style={styles.recentDeleteButtonText}>{busy ? '移入中' : '移入回收站'}</Text>
                        </Pressable>
                        <Pressable accessibilityLabel="取消移入回收站最近会话" accessibilityRole="button" disabled={busy} onPress={() => setDeleteThread(null)} style={({ pressed }) => [styles.recentCancelButton, busy && styles.disabled, pressed && !busy && styles.pressed]}>
                          <Text style={styles.recentCancelButtonText}>取消</Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : null}
                </View>
              );
            }}
            showsVerticalScrollIndicator={false}
            style={styles.recentScroller}
          />
          {!isPushScale ? (
            <Pressable
              accessibilityLabel="收起面板"
              accessibilityRole="button"
              onPress={onClose}
              style={({ pressed }) => [
                styles.closeButtonShell,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.closeButtonText}>收起面板</Text>
              <View style={styles.closeButtonArrows}>
                <Ionicons color={aiLightColors.ink} name="chevron-back-outline" size={16} style={styles.stackedArrow} />
                <Ionicons color={aiLightColors.ink} name="chevron-back-outline" size={16} style={styles.stackedArrow} />
                <Ionicons color={aiLightColors.ink} name="chevron-back-outline" size={16} />
              </View>
            </Pressable>
          ) : null}
        </Animated.View>
      </View>
      <AppDialog
        accent="ai"
        compactActions
        onClose={() => {
          setRenameThread(null);
          setRenameValue('');
        }}
        onPrimary={confirmRenameThread}
        primaryDisabled={busy || !renameValue.trim()}
        primaryLabel={busy ? '保存中' : '保存'}
        title="重命名会话"
        visible={Boolean(renameThread)}
      >
        <TextInput
          autoFocus
          cursorColor={aiLightColors.primaryActive}
          onChangeText={setRenameValue}
          placeholder="输入新的会话标题"
          placeholderTextColor={aiLightColors.muted}
          selectionColor={aiLightColors.primaryActive}
          style={styles.renameInput}
          value={renameValue}
        />
      </AppDialog>
    </>
  );
}

function DrawerAction({
  icon,
  label,
  onPress,
  tone = 'default',
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  tone?: 'default' | 'accent';
}) {
  const color = tone === 'accent' ? aiLightColors.primaryActive : aiLightColors.ink;
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.actionRow, pressed && styles.pressed]}>
      <Ionicons color={color} name={icon} size={metrics.iconSizeMd} />
      <Text style={[styles.actionLabel, tone === 'accent' && styles.actionLabelAccent]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    flexDirection: 'row',
    zIndex: 20,
  },
  overlayPushScale: {
    zIndex: 1,
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: LEFT_DRAWER_WIDTH,
    backgroundColor: 'transparent',
    borderWidth: 0,
    borderColor: 'transparent',
  },
  scrimBase: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(24, 23, 21, 0.28)',
  },
  scrimTouchable: {
    ...StyleSheet.absoluteFillObject,
  },
  drawer: {
    backgroundColor: aiLightColors.canvas,
    borderBottomRightRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    flexShrink: 1,
    height: '100%',
    maxHeight: '100%',
    paddingBottom: spacing[5],
    paddingHorizontal: spacing[5],
    paddingTop: spacing[10],
    width: DRAWER_WIDTH,
    ...shadows.floating,
  },
  drawerPushScale: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: LEFT_DRAWER_WIDTH,
    backgroundColor: 'transparent',
    borderBottomRightRadius: 0,
    borderTopRightRadius: 0,
    borderWidth: 0,
    borderRightWidth: 0,
    borderColor: 'transparent',
    elevation: 0,
    shadowOpacity: 0,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 0 },
  },
  drawerGradient: {
    ...StyleSheet.absoluteFillObject,
    borderBottomRightRadius: radius.xl,
    borderTopRightRadius: radius.xl,
  },
  drawerHighlight: {
    ...StyleSheet.absoluteFillObject,
    borderBottomRightRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.9)',
    borderRightWidth: 1.5,
    borderRightColor: 'rgba(255, 255, 255, 0.9)',
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.9)',
  },
  brandRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: rhythm.screenSectionGap,
  },
  brand: {
    ...typography.textStyles.pageTitle,
    color: aiLightColors.ink,
  },
  settingsButton: {
    alignItems: 'center',
    backgroundColor: aiLightColors.surface,
    borderRadius: radius.md,
    borderWidth: 0,
    elevation: 0,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  primaryActions: {
    gap: rhythm.cardContentGap,
    marginBottom: spacing[3],
  },
  primaryActionsIsland: {
    backgroundColor: aiLightColors.surface,
    borderRadius: radius.lg,
    borderWidth: 0,
    elevation: 0,
    gap: spacing[1],
    marginBottom: spacing[4],
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  actionRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: rhythm.inlineGap,
    minHeight: metrics.minTouchSize,
  },
  actionLabel: {
    ...typography.textStyles.body,
    color: aiLightColors.ink,
  },
  actionLabelAccent: {
    color: aiLightColors.primaryActive,
    fontWeight: '700',
  },
  divider: {
    backgroundColor: 'rgba(0, 0, 0, 0.05)',
    height: StyleSheet.hairlineWidth,
    marginBottom: spacing[3],
  },
  sectionTitle: {
    ...typography.textStyles.bodyStrong,
    color: aiLightColors.muted,
    marginBottom: spacing[3],
  },
  recentScroller: {
    flex: 1,
  },
  recentList: {
    gap: rhythm.inlineGap,
    paddingBottom: spacing[8],
  },
  recentItem: {
    gap: spacing[1],
  },
  recentRow: {
    borderRadius: radius.md,
    borderWidth: 0,
    gap: rhythm.microGap,
    minHeight: metrics.minTouchSize,
    justifyContent: 'center',
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  recentRowActive: {
    backgroundColor: aiLightColors.surface,
    borderWidth: 0,
    elevation: 0,
  },
  recentTitleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: rhythm.inlineGap,
  },
  recentTitle: {
    ...typography.textStyles.body,
    color: aiLightColors.ink,
    flex: 1,
    minWidth: 0,
  },
  recentTime: {
    ...typography.textStyles.micro,
    color: aiLightColors.muted,
    flexShrink: 0,
    opacity: 0.58,
  },
  recentMetaRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: rhythm.inlineGap,
  },
  currentThreadBadge: {
    ...typography.textStyles.caption,
    alignSelf: 'center',
    color: aiLightColors.primaryActive,
    flexShrink: 0,
    fontWeight: '700',
  },
  recentMeta: {
    ...typography.textStyles.caption,
    color: aiLightColors.muted,
    flex: 1,
    minWidth: 0,
  },
  emptyText: {
    ...typography.textStyles.caption,
    color: aiLightColors.muted,
  },
  statusText: {
    ...typography.textStyles.caption,
    color: aiLightColors.primaryActive,
    marginBottom: spacing[2],
  },
  recentActionPopover: {
    alignSelf: 'flex-start',
    backgroundColor: aiLightColors.canvas,
    borderColor: aiLightColors.hairline,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    marginTop: spacing[1],
    overflow: 'hidden',
    ...shadows.floating,
  },
  recentActionButton: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[1],
    minHeight: 36,
    paddingHorizontal: spacing[3],
  },
  recentActionText: {
    ...typography.textStyles.caption,
    color: aiLightColors.ink,
    fontWeight: '700',
  },
  recentActionDangerText: {
    color: aiLightColors.primaryActive,
  },
  recentActionDivider: {
    backgroundColor: aiLightColors.hairline,
    width: StyleSheet.hairlineWidth,
  },
  recentDeleteConfirm: {
    alignSelf: 'stretch',
    backgroundColor: aiLightColors.surface,
    borderColor: aiLightColors.hairline,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    gap: spacing[2],
    marginHorizontal: spacing[2],
    padding: spacing[3],
    ...shadows.floating,
  },
  recentDeleteText: {
    ...typography.textStyles.caption,
    color: aiLightColors.ink,
    lineHeight: 20,
  },
  recentDeleteActions: {
    flexDirection: 'row',
    gap: spacing[2],
  },
  recentDeleteButton: {
    alignItems: 'center',
    backgroundColor: aiLightColors.primaryActive,
    borderRadius: radius.pill,
    flex: 1,
    minHeight: 36,
    justifyContent: 'center',
  },
  recentDeleteButtonText: {
    ...typography.textStyles.caption,
    color: aiLightColors.onDark,
    fontWeight: '700',
  },
  recentCancelButton: {
    alignItems: 'center',
    backgroundColor: aiLightColors.canvas,
    borderColor: aiLightColors.hairline,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    minHeight: 36,
    justifyContent: 'center',
  },
  recentCancelButtonText: {
    ...typography.textStyles.caption,
    color: aiLightColors.muted,
    fontWeight: '700',
  },
  renameInput: {
    ...typography.textStyles.body,
    backgroundColor: aiLightColors.surface,
    borderColor: aiLightColors.hairline,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    color: aiLightColors.ink,
    minHeight: metrics.minTouchSize,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  pressed: {
    opacity: 0.72,
  },
  disabled: {
    opacity: 0.52,
  },
  closeButtonShell: {
    alignItems: 'center',
    alignSelf: 'stretch',
    backgroundColor: aiLightColors.surface,
    borderColor: aiLightColors.hairline,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: spacing[3],
    minHeight: spacing[10],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
    ...shadows.sm,
  },
  closeButtonShellPushScale: {
    backgroundColor: 'transparent',
    borderColor: 'transparent',
    borderWidth: 0,
    marginTop: spacing[2],
    minHeight: 36,
    paddingHorizontal: spacing[2],
    paddingVertical: 0,
    ...shadows.none,
  },
  closeButtonText: {
    ...typography.textStyles.bodyStrong,
    color: aiLightColors.ink,
  },
  closeButtonArrows: {
    alignItems: 'center',
    flexDirection: 'row',
  },
  stackedArrow: {
    marginRight: -10,
  },
});
