import { Ionicons } from '@expo/vector-icons';
import type { ReactNode } from 'react';
import { memo, useEffect, useMemo, useRef, useState, useContext } from 'react';
import { perfRecordRootTabRender } from '../utils/perfMetrics';
import { Alert, InteractionManager, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, ToastAndroid, View } from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import Svg, { Path, Rect } from 'react-native-svg';

import Animated, { useAnimatedReaction, useAnimatedStyle, useSharedValue, useAnimatedScrollHandler, interpolate, Extrapolation, runOnJS, useReducedMotion, withTiming, Easing } from 'react-native-reanimated';
import { ensureFileTransferThread, ensureSystemAssistantThread, listAiHomeThreads, deleteAiThreads, moveAiThreadsBetweenSpaces, renameAiThread, toggleAiThreadPin, type AiHomeThreadItem } from '../ai/aiChatService';
import { FILE_TRANSFER_THREAD_ID, SYSTEM_ASSISTANT_THREAD_ID } from '../ai/systemAssistant/capabilityProfile';
import { AppDialog } from '../components/AppDialog';
import { AnchoredContextMenu } from '../components/AnchoredContextMenu';
import { prefetchThreadMessages } from '../ai/aiThreadMessagePrefetch';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { listRoleCards } from '../ai/aiRoleCardService';
import type { AiRoleCardRecord } from '../ai/types';
import { AiLightScaffold } from '../components/ai/AiLightScaffold';
import { AiRoleCardRail, buildRoleLibraryShortcuts, setCachedRoleCards } from '../components/ai/AiRoleCardRail';
import { SecureImage } from '../components/SecureImage';
import { SoftMistPageBackdrop } from '../components/SoftMistPageBackdrop';
import {
  ARCHITECTURAL_HAIRLINE_WIDTH,
  ArchitecturalDivider,
  EditorialSectionHeader,
} from '../components/EditorialListChrome';
import { EditorialPressableRow } from '../components/EditorialPressableRow';
import { useUserSoftMistBackdrop } from '../hooks/useSoftMistBackdrop';
import { colors, layout, radius, rhythm, spacing, typography } from '../design/tokens';
import type { PixorySpace } from '../database';
import { formatAiFullMinute } from '../utils/aiTimeFormatters';
import { formatMessagePreview } from '../utils/formatMessagePreview';
import { recordDiagnosticEvent } from '../diagnostics/diagnosticLogger';
import { globalScrollState } from '../utils/scrollState';
import { FloatingFooterContext } from '../components/AppScreen';
import { PersonalUnlockModal } from '../components/PersonalUnlockModal';
import { getPersonalCredentialConfig } from '../services/personalSystemService';
import { useRouteFocus } from '../components/RootOverlayPortal';
import {
  getAiThreadsMutationVersion,
  getRoleCardsMutationVersion,
  subscribeAiHomeMutations,
} from '../services/aiHomeMutationEvents';
import { registerPersonalSessionCleanup } from '../services/personalSessionCleanup';

const AI_SYSTEM_AVATAR = require('../../assets/ai_system_avatar.png');
const FILE_TRANSFER_AVATAR = require('../../assets/file_transfer_avatar.png');

const HOME_THREAD_LIMIT = 30;
const RECENT_CHAT_ROW_HEIGHT = 72;
// 16dp horizontal padding + 42dp avatar/icon + 8dp inlineGap = 66dp exact text left edge
const AI_ROW_DIVIDER_INSET_LEFT = 66;
const AI_ROW_DIVIDER_INSET_RIGHT = 16;
const STICKY_TRIGGER_SCROLL_Y = 96;
const homeThreadCache: Partial<Record<PixorySpace, AiHomeThreadItem[]>> = {};
const homeRoleCardCache: Partial<Record<PixorySpace, AiRoleCardRecord[]>> = {};

function getCachedHomeThreads(space: PixorySpace): AiHomeThreadItem[] {
  return homeThreadCache[space] ?? [];
}

function getCachedHomeRoleCards(space: PixorySpace): AiRoleCardRecord[] {
  return homeRoleCardCache[space] ?? [];
}

export function clearAiHomeMemoryCache(space?: PixorySpace): void {
  if (!space) {
    delete homeThreadCache.normal;
    delete homeThreadCache.personal;
    delete homeRoleCardCache.normal;
    delete homeRoleCardCache.personal;
    return;
  }
  delete homeThreadCache[space];
  delete homeRoleCardCache[space];
}

registerPersonalSessionCleanup('aiHomeMemoryCache', () => clearAiHomeMemoryCache('personal'));

function buildAiThreadsSignature(items: AiHomeThreadItem[]): string {
  return items
    .map(
      (item) =>
        `${item.id}|${item.title}|${item.lastMessagePreview ?? ''}|${item.updatedAt}|${item.isPinned ? 1 : 0}|${item.roleCardId ?? ''}`
    )
    .join('\n');
}

function buildRoleCardsSignature(items: AiRoleCardRecord[]): string {
  return items
    .map((item) => `${item.id}|${item.name}|${item.avatarUri ?? ''}|${item.updatedAt}`)
    .join('\n');
}

export async function preloadAiHomeData(space: PixorySpace): Promise<void> {
  try {
    const [threads, roleCards] = await Promise.all([
      listAiHomeThreads({ limit: HOME_THREAD_LIMIT, space }),
      listRoleCards(space),
    ]);
    homeThreadCache[space] = threads;
    homeRoleCardCache[space] = roleCards;
    setCachedRoleCards(space, roleCards);
    void ensureSystemAssistantThread(space).catch(() => undefined);
    void ensureFileTransferThread(space).catch(() => undefined);
  } catch {
    // 忽略静默预热异常
  }
}

interface AiHomeScreenProps {
  footer?: ReactNode;
  isActive?: boolean;
  space: PixorySpace;
  /** Increment to trigger a fresh data reload without unmounting the screen. */
  refreshToken?: number;
  onStartNormalChat: () => void;
  onOpenRoleLibrary: () => void;
  onOpenProviderSettings: () => void;
  onOpenKnowledgeBase: () => void;
  onOpenGlobalMaterials: () => void;
  onOpenHistory: () => void;
  onOpenSearch: () => void;
  onOpenIpChatPicker: () => void;
  onOpenThread: (thread: AiHomeThreadItem) => void;
  onStartChatWithRole: (roleCardId: string) => void;
  onCreateRole?: () => void;
  onImportRole?: () => void;
  onExportRole?: () => void;
}


export const AiHomeScreen = memo(function AiHomeScreen({
  footer,
  isActive = true,
  space,
  refreshToken,
  onStartNormalChat,
  onOpenRoleLibrary,
  onOpenProviderSettings,
  onOpenKnowledgeBase,
  onOpenGlobalMaterials,
  onOpenHistory,
  onOpenSearch,
  onOpenThread,
  onStartChatWithRole,
  onCreateRole,
  onImportRole,
  onExportRole,
}: AiHomeScreenProps) {
  perfRecordRootTabRender('ai');
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const floatingFooterHeight = useContext(FloatingFooterContext);
  const primaryCardScale = useSharedValue(1);
  const primaryCardAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: reducedMotion ? 1 : primaryCardScale.value }],
  }), [reducedMotion]);

  const [loadedThreads, setLoadedThreads] = useState<{ space: PixorySpace; threads: AiHomeThreadItem[] }>(() => ({ space, threads: getCachedHomeThreads(space) }));
  const [loadedRoleCards, setLoadedRoleCards] = useState<{ space: PixorySpace; roleCards: AiRoleCardRecord[] }>(() => ({ space, roleCards: getCachedHomeRoleCards(space) }));
  const isRouteFocused = useRouteFocus();
  const [liveThreadsMutationTick, setLiveThreadsMutationTick] = useState(0);
  const [liveRolesMutationTick, setLiveRolesMutationTick] = useState(0);
  const { coverUri: backdropCoverUri, theme: backdropTheme } = useUserSoftMistBackdrop(space);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showStickyBlur, setShowStickyBlur] = useState(false);
  const lastSyncedThreadsSignatureRef = useRef<string | null>(null);
  const lastAttemptedThreadsSignatureRef = useRef<string | null>(null);
  const lastSyncedRolesSignatureRef = useRef<string | null>(null);
  const lastAttemptedRolesSignatureRef = useRef<string | null>(null);
  const threads = loadedThreads.space === space ? loadedThreads.threads : [];
  const roleCards = loadedRoleCards.space === space ? loadedRoleCards.roleCards : [];

  useEffect(() => {
    if (!isActive || !isRouteFocused) {
      return;
    }
    return subscribeAiHomeMutations((mutatedSpace, domain) => {
      if (mutatedSpace !== space) {
        return;
      }
      if (domain === 'aiThreads') {
        setLiveThreadsMutationTick((prev) => prev + 1);
      } else if (domain === 'roleCards') {
        setLiveRolesMutationTick((prev) => prev + 1);
      }
    });
  }, [isActive, isRouteFocused, space]);
  const spaceLabel = space === 'personal' ? '私密空间 · 本地保存对话、资料与角色' : '普通空间 · 本地保存对话、资料与角色';

  const [actionMenuState, setActionMenuState] = useState<{ thread: AiHomeThreadItem; anchorX: number; anchorY: number } | null>(null);
  const [renameThread, setRenameThread] = useState<AiHomeThreadItem | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deleteThread, setDeleteThread] = useState<AiHomeThreadItem | null>(null);
  const [moveThread, setMoveThread] = useState<AiHomeThreadItem | null>(null);
  const [pendingAction, setPendingAction] = useState<'delete' | 'move' | null>(null);
  const [moveVerifyVisible, setMoveVerifyVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const moveRequestIdRef = useRef(0);
  const targetSpace: PixorySpace = space === 'normal' ? 'personal' : 'normal';

  async function reloadThreads() {
    try {
      const targetVersion = getAiThreadsMutationVersion(space);
      const nextThreads = await listAiHomeThreads({ limit: HOME_THREAD_LIMIT, space });
      homeThreadCache[space] = nextThreads;
      lastSyncedThreadsSignatureRef.current = `${space}:${refreshToken ?? 0}:${targetVersion}`;
      setLoadedThreads((current) =>
        current.space === space && buildAiThreadsSignature(current.threads) === buildAiThreadsSignature(nextThreads)
          ? current
          : { space, threads: nextThreads }
      );
    } catch (e) {
      // ignore
    }
  }

  async function confirmRenameThread() {
    if (!renameThread) return;
    setBusy(true);
    try {
      await renameAiThread(space, renameThread.id, renameValue);
      setRenameThread(null);
      setRenameValue('');
      await reloadThreads();
    } catch (error) {
      // ignore
    } finally {
      setBusy(false);
    }
  }

  async function handleStartMoveVerify() {
    if (!moveThread || busy) return;
    if (targetSpace === 'personal') {
      const requestId = ++moveRequestIdRef.current;
      try {
        const cfg = await getPersonalCredentialConfig();
        if (requestId !== moveRequestIdRef.current) return;
        if (!cfg.hasCredential) {
          const msg = '请先前往「设置 → 密码与安全」创建隐私密码';
          if (Platform.OS === 'android') {
            ToastAndroid.show(msg, ToastAndroid.SHORT);
          } else {
            Alert.alert('提示', msg);
          }
          return;
        }
        setMoveVerifyVisible(true);
      } catch {
        if (requestId === moveRequestIdRef.current && Platform.OS === 'android') {
          ToastAndroid.show('读取隐私密码配置失败，请重试', ToastAndroid.SHORT);
        }
      }
      return;
    }
    await confirmMoveThread('');
  }

  async function confirmMoveThread(secretToUse = '') {
    if (!moveThread) return;
    setBusy(true);
    try {
      await moveAiThreadsBetweenSpaces({
        personalPassword: secretToUse,
        sourceSpace: space,
        targetSpace,
        threadIds: [moveThread.id],
      });
      setMoveVerifyVisible(false);
      setMoveThread(null);
      setPendingAction(null);
      await reloadThreads();
    } catch (error) {
      if (targetSpace === 'personal') {
        throw error;
      }
      const msg = error instanceof Error ? error.message : '操作失败';
      if (Platform.OS === 'android') {
        ToastAndroid.show(msg, ToastAndroid.SHORT);
      }
    } finally {
      setBusy(false);
    }
  }

  async function confirmDeleteThread() {
    if (!deleteThread) return;
    setBusy(true);
    try {
      await deleteAiThreads(space, [deleteThread.id]);
      setDeleteThread(null);
      setPendingAction(null);
      await reloadThreads();
    } catch (error) {
      // ignore
    } finally {
      setBusy(false);
    }
  }

  const currentThreadsMutationVersion = getAiThreadsMutationVersion(space);
  useEffect(() => {
    const syncSignature = `${space}:${refreshToken ?? 0}:${currentThreadsMutationVersion}`;
    if (lastSyncedThreadsSignatureRef.current === syncSignature) {
      return;
    }
    if ((!isActive || !isRouteFocused) && lastAttemptedThreadsSignatureRef.current === syncSignature) {
      return;
    }
    if ((!isActive || !isRouteFocused) && lastSyncedThreadsSignatureRef.current?.startsWith(`${space}:`)) {
      return;
    }
    const startedAt = Date.now();
    const traceId = 'ai-home-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    recordDiagnosticEvent({ eventType: 'home_load_started', space, traceId, payload: { refresh: refreshToken ?? 0, version: currentThreadsMutationVersion } });
    let isMounted = true;
    setErrorMessage(null);
    setLoadedThreads((current) =>
      current.space === space ? current : { space, threads: getCachedHomeThreads(space) }
    );
    const interaction = InteractionManager.runAfterInteractions(() => {
      if (!isMounted) return;
      lastAttemptedThreadsSignatureRef.current = syncSignature;
      void listAiHomeThreads({ limit: HOME_THREAD_LIMIT, space })
        .then((nextThreads) => {
          homeThreadCache[space] = nextThreads;
          lastSyncedThreadsSignatureRef.current = syncSignature;
          if (isMounted) {
            setLoadedThreads((current) =>
              current.space === space && buildAiThreadsSignature(current.threads) === buildAiThreadsSignature(nextThreads)
                ? current
                : { space, threads: nextThreads }
            );
            recordDiagnosticEvent({ eventType: 'home_threads_load_completed', space, traceId, durationMs: Date.now() - startedAt, payload: { count: nextThreads.length } });
          }
        })
        .catch((error) => {
          if (isMounted) {
            recordDiagnosticEvent({ eventType: 'home_threads_load_failed', space, traceId, durationMs: Date.now() - startedAt, payload: { errorType: error instanceof Error ? error.name : 'unknown' } });
            setErrorMessage(error instanceof Error ? error.message : '读取 AI 工作台失败');
          }
        });
      void ensureSystemAssistantThread(space).catch(() => undefined);
      void ensureFileTransferThread(space).catch(() => undefined);
    });
    return () => {
      isMounted = false;
      interaction.cancel();
    };
  }, [space, refreshToken, isActive, isRouteFocused, currentThreadsMutationVersion, liveThreadsMutationTick]);

  const currentRolesMutationVersion = getRoleCardsMutationVersion(space);
  useEffect(() => {
    const syncSignature = `${space}:${refreshToken ?? 0}:${currentRolesMutationVersion}`;
    if (lastSyncedRolesSignatureRef.current === syncSignature) {
      return;
    }
    if ((!isActive || !isRouteFocused) && lastAttemptedRolesSignatureRef.current === syncSignature) {
      return;
    }
    if ((!isActive || !isRouteFocused) && lastSyncedRolesSignatureRef.current?.startsWith(`${space}:`)) {
      return;
    }
    const startedAt = Date.now();
    const traceId = 'ai-home-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    recordDiagnosticEvent({ eventType: 'home_roles_load_started', space, traceId });
    let isMounted = true;
    setLoadedRoleCards((current) =>
      current.space === space ? current : { space, roleCards: getCachedHomeRoleCards(space) }
    );
    const interaction = InteractionManager.runAfterInteractions(() => {
      if (!isMounted) return;
      lastAttemptedRolesSignatureRef.current = syncSignature;
      void listRoleCards(space)
        .then((nextRoleCards) => {
          homeRoleCardCache[space] = nextRoleCards;
          setCachedRoleCards(space, nextRoleCards);
          lastSyncedRolesSignatureRef.current = syncSignature;
          if (isMounted) {
            setLoadedRoleCards((current) =>
              current.space === space && buildRoleCardsSignature(current.roleCards) === buildRoleCardsSignature(nextRoleCards)
                ? current
                : { space, roleCards: nextRoleCards }
            );
            recordDiagnosticEvent({ eventType: 'home_roles_load_completed', space, traceId, durationMs: Date.now() - startedAt, payload: { count: nextRoleCards.length } });
          }
        })
        .catch((error) => {
          if (isMounted) {
            recordDiagnosticEvent({ eventType: 'home_roles_load_failed', space, traceId, durationMs: Date.now() - startedAt, payload: { errorType: error instanceof Error ? error.name : 'unknown' } });
            setErrorMessage(error instanceof Error ? error.message : '读取角色库失败');
          }
        });
    });
    return () => {
      isMounted = false;
      interaction.cancel();
    };
  }, [space, refreshToken, isActive, isRouteFocused, currentRolesMutationVersion, liveRolesMutationTick]);

  const roleShortcuts = useMemo(() => buildRoleLibraryShortcuts(roleCards), [roleCards]);

  const scrollY = useSharedValue(0);
  useAnimatedReaction(
    () => scrollY.value >= STICKY_TRIGGER_SCROLL_Y,
    (nextVisible, prevVisible) => {
      if (nextVisible !== prevVisible) {
        runOnJS(setShowStickyBlur)(nextVisible);
      }
    },
    []
  );
  const scrollHandler = useAnimatedScrollHandler({
    onScroll: (event) => {
      'worklet';
      scrollY.value = event.contentOffset.y;
    },
  });

  const compactHeaderBgStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [STICKY_TRIGGER_SCROLL_Y, STICKY_TRIGGER_SCROLL_Y + 36], [0, 1], Extrapolation.CLAMP),
    display: scrollY.value >= STICKY_TRIGGER_SCROLL_Y ? 'flex' : 'none',
  }));

  const newChatShrunkStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [STICKY_TRIGGER_SCROLL_Y, STICKY_TRIGGER_SCROLL_Y + 36], [0, 1], Extrapolation.CLAMP),
    transform: [{ translateY: interpolate(scrollY.value, [STICKY_TRIGGER_SCROLL_Y, STICKY_TRIGGER_SCROLL_Y + 36], [4, 0], Extrapolation.CLAMP) }],
  }));

  const roleRailShrunkStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [STICKY_TRIGGER_SCROLL_Y, STICKY_TRIGGER_SCROLL_Y + 36], [0, 1], Extrapolation.CLAMP),
    transform: [{ translateY: interpolate(scrollY.value, [STICKY_TRIGGER_SCROLL_Y, STICKY_TRIGGER_SCROLL_Y + 36], [4, 0], Extrapolation.CLAMP) }],
  }));

  const searchShrunkStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [STICKY_TRIGGER_SCROLL_Y, STICKY_TRIGGER_SCROLL_Y + 36], [0, 1], Extrapolation.CLAMP),
    transform: [{ translateY: interpolate(scrollY.value, [STICKY_TRIGGER_SCROLL_Y, STICKY_TRIGGER_SCROLL_Y + 36], [4, 0], Extrapolation.CLAMP) }],
  }));

  return (
    <View style={{ flex: 1 }}>
      <SoftMistPageBackdrop
        coverUri={backdropCoverUri}
        space={space}
        theme={backdropTheme}
      />
      <AiLightScaffold
        backgroundColor="transparent"
        bodyStyle={styles.homeBody}
        contentContainerStyle={[styles.screenContent, { paddingBottom: 0 }]}
        customTopPadding={0}
        errorMessage={errorMessage}
        headerDividerVisible={false}
        hideStatusBarShield={true}
        scrollable={false}
        showHeader={false}
        title=""
      >
        <Animated.ScrollView
          bounces={false}
          onScroll={scrollHandler}
          scrollEventThrottle={16}
          showsVerticalScrollIndicator={false}
          style={{ flex: 1 }}
          contentContainerStyle={[styles.screenContent, { paddingTop: Math.max(insets.top, 16), paddingBottom: layout.pageBottomOffset + floatingFooterHeight }]}
        >
          {/* Compact Start-Chat Strip + Seamless Role Rail */}
          <View style={styles.mainStack}>
            <Animated.View style={[styles.primaryChatCardWrapper, primaryCardAnimatedStyle]}>
              <Pressable
                accessibilityLabel="开始新对话"
                accessibilityRole="button"
                android_ripple={null}
                onPress={onStartNormalChat}
                onPressIn={() => {
                  primaryCardScale.value = withTiming(0.985, { duration: 110, easing: Easing.out(Easing.cubic) });
                }}
                onPressOut={() => {
                  primaryCardScale.value = withTiming(1, { duration: 120, easing: Easing.out(Easing.quad) });
                }}
                style={({ pressed }) => [styles.primaryChatCard, pressed && styles.primaryChatCardPressed]}
                unstable_pressDelay={55}
              >
                <View style={styles.primaryIcon}>
                  <MinimalThreadGlyph kind="compose" />
                </View>
                <View style={styles.primaryCopy}>
                  <Text numberOfLines={1} style={styles.primaryTitle}>开始新对话</Text>
                  <Text numberOfLines={1} style={styles.primaryDescription}>直接起笔，或轻触下方角色续聊</Text>
                </View>
                <View style={styles.primaryArrow}>
                  <Ionicons color={colors.list.paperCanvas} name="add" size={18} />
                </View>
              </Pressable>
            </Animated.View>

            <AiRoleCardRail
              compact
              fadeEndColor={backdropTheme.roleRailFadeColor}
              onCreateRole={onCreateRole}
              onOpenRoleLibrary={onOpenRoleLibrary}
              onSelectRole={onStartChatWithRole}
              shortcuts={roleShortcuts}
              space={space}
            />
          </View>

          {/* Recent chat section — search folded into section header right accessory */}
          <View style={styles.section}>
            <EditorialSectionHeader
              eyebrowColor={backdropTheme.eyebrowColor}
              first
              hairlineColor={backdropTheme.hairlineColor}
              rightAccessory={
                <Pressable
                  accessibilityLabel="搜索聊天记录"
                  accessibilityRole="button"
                  android_ripple={null}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  onPress={onOpenSearch}
                  style={({ pressed }) => [
                    styles.compactSearchPill,
                    pressed && styles.compactSearchPillPressed,
                  ]}
                >
                  <Ionicons color={colors.list.inkSecondary} name="search" size={13} />
                  <Text style={styles.compactSearchPillText}>搜索</Text>
                </Pressable>
              }
              title="最近对话"
            />
            <View style={styles.recentChatList}>
              {threads.length ? (
                threads.map((thread, index) => (
                  <EditorialPressableRow
                    accessibilityLabel={`打开最近聊天 ${thread.title}`}
                    backgroundColor={thread.isPinned ? backdropTheme.rowPinnedBg : 'transparent'}
                    key={thread.id}
                    onLongPress={(e) => {
                      if (globalScrollState.isScrolling) return;
                      setActionMenuState({ thread, anchorX: e.nativeEvent.pageX, anchorY: e.nativeEvent.pageY });
                    }}
                    onPress={() => { prefetchThreadMessages(space, thread.id); onOpenThread(thread); }}
                    pressedBackgroundColor={backdropTheme.rowPressedBg}
                    style={styles.threadRow}
                  >
                    {index > 0 ? (
                      <ArchitecturalDivider
                        color={backdropTheme.hairlineColor}
                        insetLeft={AI_ROW_DIVIDER_INSET_LEFT}
                        insetRight={AI_ROW_DIVIDER_INSET_RIGHT}
                        style={styles.threadTopDivider}
                      />
                    ) : null}
                    <ThreadAvatar thread={thread} space={space} />
                    <View style={styles.threadCopy}>
                      <View style={styles.threadTitleRow}>
                        <View style={styles.threadTitleWrap}>
                          <Text numberOfLines={1} style={styles.threadTitle}>
                            {thread.id === SYSTEM_ASSISTANT_THREAD_ID
                              ? 'Pixory 系统管家'
                              : thread.id === FILE_TRANSFER_THREAD_ID
                              ? '文件传输助手'
                              : thread.title}
                          </Text>
                          {thread.id === SYSTEM_ASSISTANT_THREAD_ID || thread.id === FILE_TRANSFER_THREAD_ID ? (
                            <View style={styles.microTagBadge}>
                              <Text style={styles.microTagBadgeText}>系统</Text>
                            </View>
                          ) : (thread.contextType === 'ip' || thread.boundIpId != null) ? (
                            <View style={styles.microTagBadge}>
                              <Text style={styles.microTagBadgeText}>IP</Text>
                            </View>
                          ) : null}
                        </View>
                        <Text numberOfLines={1} style={styles.threadTime}>
                          {formatAiHomeFullMinute(thread.lastMessageAt ?? thread.updatedAt)}
                        </Text>
                      </View>
                      <View style={styles.threadMetaRow}>
                        <Text numberOfLines={1} style={styles.threadDescription}>
                          {formatMessagePreview(thread.lastMessagePreview, labelForContext(thread))}
                        </Text>
                      </View>
                    </View>
                  </EditorialPressableRow>
                ))
              ) : (
                <EditorialPressableRow
                  accessibilityLabel="开始一次普通聊天"
                  onPress={onStartNormalChat}
                  pressedBackgroundColor={backdropTheme.rowPressedBg}
                  style={styles.emptyRecentRow}
                >
                  <View style={styles.threadIcon}>
                    <MinimalThreadGlyph kind="normal" />
                  </View>
                  <View style={styles.threadCopy}>
                    <Text style={styles.threadTitle}>还没有最近对话</Text>
                    <Text style={styles.threadDescription}>轻触起笔一次新对话后，这里会呈现完整记录。</Text>
                  </View>
                </EditorialPressableRow>
              )}
            </View>
          </View>
        </Animated.ScrollView>

        {/* Dialogs — must be outside ScrollView */}
        <AppDialog appearance="opaqueMonochrome" message="修改后会作为自定义聊天名称显示在最近继续和历史列表。"
          onClose={() => {
            if (!busy) {
              setRenameThread(null);
              setRenameValue('');
            }
          }}
          onPrimary={() => void confirmRenameThread()}
          primaryDisabled={busy || !renameValue.trim()}
          primaryLabel={busy ? '正在保存' : '保存'}
          title="重命名聊天"
          visible={Boolean(renameThread)}
        >
          <TextInput
            editable={!busy}
            onChangeText={setRenameValue}
            placeholder="聊天名称"
            placeholderTextColor="#747878" selectionColor="#000000" style={[{ backgroundColor: '#ffffff', borderColor: '#1a1c1c', borderRadius: 4, borderWidth: 1, color: '#1a1c1c', fontSize: 16, padding: 12, marginTop: 12 }]}
            value={renameValue}
          />
        </AppDialog>

        <AppDialog
          accent="ai"
          danger
          message="将聊天记录移入回收站。之后可在回收站中恢复或永久删除。"
          onClose={() => {
            if (!busy) {
              setPendingAction(null);
              setDeleteThread(null);
            }
          }}
          onPrimary={() => void confirmDeleteThread()}
          primaryLabel={busy ? '正在移入' : '移入回收站'}
          title="移入回收站"
          visible={pendingAction === 'delete'}
        />

        <AppDialog
          accent="ai"
          message={
            targetSpace === 'personal'
              ? `将「${moveThread?.title || '此对话'}」移入隐私空间。下一步需验证隐私密码，迁移完成后从普通空间移除。`
              : `将「${moveThread?.title || '此对话'}」移出隐私空间。移出后普通空间下任何人可见。`
          }
          onClose={() => {
            if (!busy) {
              moveRequestIdRef.current += 1;
              setPendingAction(null);
              setMoveVerifyVisible(false);
            }
          }}
          onPrimary={() => void handleStartMoveVerify()}
          primaryDisabled={busy}
          primaryLabel={
            busy
              ? '正在移动'
              : space === 'normal'
              ? '验证并移入'
              : '移出隐私空间'
          }
          title={space === 'normal' ? '移入隐私空间' : '移出隐私空间'}
          visible={pendingAction === 'move' && !moveVerifyVisible}
        />

        <PersonalUnlockModal
          biometricPromptTitle="验证指纹以移入隐私空间"
          description={
            moveThread
              ? `将「${moveThread.title}」移入隐私空间。`
              : '请验证隐私密码以继续移动。'
          }
          hasCredential={true}
          hideActions={true}
          loading={busy}
          onChangePassword={async () => {}}
          onClose={() => {
            if (!busy) {
              setMoveVerifyVisible(false);
              setPendingAction(null);
            }
          }}
          onResetPersonalData={async () => {}}
          onSetup={async () => {}}
          onUnlock={async (secret) => {
            await confirmMoveThread(secret);
          }}
          title="验证隐私密码"
          visible={moveVerifyVisible}
        />

        <AnchoredContextMenu
          actions={actionMenuState ? (actionMenuState.thread.id === SYSTEM_ASSISTANT_THREAD_ID || actionMenuState.thread.id === FILE_TRANSFER_THREAD_ID ? [{ key: 'pin', label: actionMenuState.thread.isPinned ? '取消置顶' : '置顶', icon: 'pin-outline', onPress: () => { void (async () => { if (busy) return; setBusy(true); try { await toggleAiThreadPin(space, actionMenuState.thread.id, !actionMenuState.thread.isPinned); await reloadThreads(); } catch (e) { console.error('Failed to pin thread:', e); } finally { setBusy(false); } })(); } }] as any : [
            {
              key: 'rename',
              label: '重命名',
              icon: 'create-outline',
              onPress: () => {
                setRenameThread(actionMenuState.thread);
                setRenameValue(actionMenuState.thread.title);
              },
            },
            {
              key: 'pin',
              label: actionMenuState.thread.isPinned ? '取消置顶' : '置顶',
              icon: 'pin-outline',
              onPress: () => {
                void (async () => {
                  if (busy) return;
                  setBusy(true);
                  try {
                    await toggleAiThreadPin(space, actionMenuState.thread.id, !actionMenuState.thread.isPinned);
                    await reloadThreads();
                  } catch (e) {
                    console.error('Failed to pin thread:', e);
                  } finally {
                    setBusy(false);
                  }
                })();
              },
            },
            {
              key: 'space',
              label: space === 'normal' ? '移入隐私空间' : '移出隐私空间',
              icon: space === 'normal' ? 'lock-closed-outline' : 'lock-open-outline',
              onPress: () => {
                setMoveThread(actionMenuState.thread);
                setPendingAction('move');
              },
            },
            {
              key: 'delete',
              label: '移入回收站',
              icon: 'trash-outline',
              danger: true,
              onPress: () => {
                setDeleteThread(actionMenuState.thread);
                setPendingAction('delete');
              },
            },
          ]) : []}
          anchorX={actionMenuState?.anchorX ?? 0}
          anchorY={actionMenuState?.anchorY ?? 0}
          dismissAccessibilityLabel="关闭菜单"
          onClose={() => setActionMenuState(null)}
          visible={Boolean(actionMenuState)}
        />

      </AiLightScaffold>

      {/* --- STICKY FLOATING HEADER --- */}
      {showStickyBlur ? (
        <Animated.View style={[
          { position: 'absolute', top: 0, left: 0, right: 0, height: insets.top + 48, zIndex: 100, paddingTop: insets.top },
          compactHeaderBgStyle
        ]} pointerEvents="box-none">
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, { backgroundColor: backdropTheme.stickyHeaderBg }]}
          />
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing[4], height: 48, borderBottomWidth: ARCHITECTURAL_HAIRLINE_WIDTH, borderBottomColor: backdropTheme.hairlineColor }} pointerEvents="box-none">
            {/* Left: Search */}
            <Animated.View style={[{ width: 36, height: 36, alignItems: 'flex-start', justifyContent: 'center' }, searchShrunkStyle]} pointerEvents="auto">
              <Pressable
                accessibilityLabel="搜索"
                android_ripple={null}
                onPress={onOpenSearch}
                style={({ pressed }) => [{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center' }, pressed && styles.pressed]}
              >
                <Ionicons name="search" size={20} color={colors.list.inkPrimary} />
              </Pressable>
            </Animated.View>

            {/* Center: Role Rail */}
            <Animated.View style={[{ flex: 1, paddingHorizontal: 12, height: 36, justifyContent: 'center' }, roleRailShrunkStyle]} pointerEvents="auto">
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ height: 32 }} contentContainerStyle={{ gap: 8, paddingRight: 4 }}>
                {roleShortcuts.map((role) => (
                  <Pressable
                    accessibilityLabel={`使用角色 ${role.name} 开始聊天`}
                    accessibilityRole="button"
                    android_ripple={null}
                    key={role.roleCardId}
                    onPress={() => onStartChatWithRole(role.roleCardId)}
                    style={({ pressed }) => [{ width: 32, height: 32, borderRadius: radius.xs, overflow: 'hidden' }, pressed && styles.pressed]}
                  >
                    <SecureImage contentFit="cover" space={space} style={{ width: '100%', height: '100%' }} uri={role.avatarUri} />
                  </Pressable>
                ))}
                <Pressable
                  accessibilityLabel="角色库"
                  android_ripple={null}
                  onPress={onOpenRoleLibrary}
                  style={({ pressed }) => [
                    {
                      width: 32,
                      height: 32,
                      borderRadius: radius.xs,
                      backgroundColor: 'rgba(255, 253, 250, 0.72)',
                      borderWidth: ARCHITECTURAL_HAIRLINE_WIDTH,
                      borderColor: colors.list.borderSubtle,
                      alignItems: 'center',
                      justifyContent: 'center',
                    },
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons name="ellipsis-vertical" size={16} color={colors.list.inkPrimary} />
                </Pressable>
              </ScrollView>
            </Animated.View>

            {/* Right: New Chat */}
            <Animated.View style={[{ width: 36, height: 36, alignItems: 'flex-end', justifyContent: 'center' }, newChatShrunkStyle]} pointerEvents="auto">
              <Pressable
                accessibilityLabel="开始聊天"
                android_ripple={null}
                onPress={onStartNormalChat}
                style={({ pressed }) => [{ width: 32, height: 32, backgroundColor: colors.list.inkPrimary, borderRadius: 16, alignItems: 'center', justifyContent: 'center' }, pressed && styles.pressed]}
              >
                <Ionicons color={colors.list.paperCanvas} name="add" size={18} />
              </Pressable>
            </Animated.View>
          </View>
        </Animated.View>
      ) : null}
    </View>
  );
});




function formatAiHomeFullMinute(value: string | null | undefined): string {
  return formatAiFullMinute(value);
}

function labelForContext(thread: AiHomeThreadItem): string {
  if (thread.id === FILE_TRANSFER_THREAD_ID) {
    return '文件传输';
  }
  if (thread.id === SYSTEM_ASSISTANT_THREAD_ID) {
    return '系统管家';
  }
  if (thread.contextType === 'ip') {
    return 'IP 对话';
  }
  if (thread.contextType === 'knowledge_base') {
    return thread.knowledgeCategory === 'customer_project' ? '项目资料对话' : '资料库对话';
  }
  return thread.roleCardName ? `${thread.roleCardName} 对话` : '普通聊天';
}

/**
 * Restrained 1.55dp ink architectural glyphs for AI long-chat rows and start bar (zero tech-blue).
 */
function MinimalThreadGlyph({ kind }: { kind: 'compose' | 'normal' | 'ip' | 'knowledge' }) {
  const stroke = colors.list.inkPrimary;
  if (kind === 'compose') {
    return (
      <Svg fill="none" height={18} viewBox="0 0 20 20" width={18}>
        <Path
          d="M11.75 3.75H5.5A1.75 1.75 0 0 0 3.75 5.5v9A1.75 1.75 0 0 0 5.5 16.25h9a1.75 1.75 0 0 0 1.75-1.75V8.25"
          stroke={stroke}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={1.55}
        />
        <Path
          d="M14.5 3.25a1.55 1.55 0 0 1 2.2 2.2L10.3 11.85l-2.65.55.55-2.65 6.3-6.5Z"
          stroke={stroke}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={1.55}
        />
      </Svg>
    );
  }
  if (kind === 'ip') {
    return (
      <Svg fill="none" height={19} viewBox="0 0 20 20" width={19}>
        <Rect
          height={12.5}
          rx={2}
          stroke={stroke}
          strokeWidth={1.55}
          width={14.5}
          x={2.75}
          y={3.75}
        />
        <Path
          d="M3.25 13.25c2.2-1.8 4.4-2.2 6.8-.9 2.1 1.15 4.25.95 6.7-.95"
          stroke={stroke}
          strokeLinecap="round"
          strokeWidth={1.5}
        />
      </Svg>
    );
  }
  if (kind === 'knowledge') {
    return (
      <Svg fill="none" height={19} viewBox="0 0 20 20" width={19}>
        <Path
          d="M4.5 4.25h9.25A1.75 1.75 0 0 1 15.5 6v10.25H6.25A1.75 1.75 0 0 0 4.5 18V4.25Z"
          stroke={stroke}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={1.55}
        />
        <Path
          d="M7.5 8h5M7.5 11.25h3.5"
          stroke={stroke}
          strokeLinecap="round"
          strokeWidth={1.5}
        />
      </Svg>
    );
  }
  return (
    <Svg fill="none" height={19} viewBox="0 0 20 20" width={19}>
      <Path
        d="M4 5.5A1.75 1.75 0 0 1 5.75 3.75h8.5A1.75 1.75 0 0 1 16 5.5v7a1.75 1.75 0 0 1-1.75 1.75H8.5L5.25 16.5v-2.25H5.75A1.75 1.75 0 0 1 4 12.5v-7Z"
        stroke={stroke}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={1.55}
      />
      <Path
        d="M7.25 7.75h5.5M7.25 10.5h3.5"
        stroke={stroke}
        strokeLinecap="round"
        strokeWidth={1.5}
      />
    </Svg>
  );
}

function ThreadAvatar({ thread, space }: { thread: AiHomeThreadItem; space: PixorySpace }) {
  if (thread.id === SYSTEM_ASSISTANT_THREAD_ID) {
    return (
      <View style={styles.threadAvatarFrame}>
        <ExpoImage
          source={AI_SYSTEM_AVATAR}
          style={styles.threadAvatarImage}
        />
        <View pointerEvents="none" style={styles.threadAvatarInnerBorder} />
      </View>
    );
  }
  if (thread.id === FILE_TRANSFER_THREAD_ID) {
    return (
      <View style={styles.threadAvatarFrame}>
        <ExpoImage
          accessibilityLabel="文件传输助手"
          contentFit="cover"
          source={FILE_TRANSFER_AVATAR}
          style={styles.threadAvatarImage}
        />
        <View pointerEvents="none" style={styles.threadAvatarInnerBorder} />
      </View>
    );
  }
  if (thread.avatar.avatarEnabled && thread.avatar.avatarUri) {
    return (
      <View style={styles.threadAvatarFrame}>
        <SecureImage
          contentFit="cover"
          recyclingKey={`${space}:thread-avatar:${thread.id}:${thread.avatar.avatarUri}`}
          space={space}
          style={styles.threadAvatarImage}
          uri={thread.avatar.avatarUri}
        />
        <View pointerEvents="none" style={styles.threadAvatarInnerBorder} />
      </View>
    );
  }
  const isIp = thread.contextType === 'ip' || thread.boundIpId != null;
  const glyphKind = isIp ? 'ip' : thread.contextType === 'knowledge_base' ? 'knowledge' : 'normal';
  return (
    <View style={styles.threadIcon}>
      <MinimalThreadGlyph kind={glyphKind} />
    </View>
  );
}

const styles = StyleSheet.create({
  compactSearchPill: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 253, 250, 0.72)',
    borderColor: colors.list.borderSubtle,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[1],
    height: 26,
    paddingHorizontal: 10,
  },
  compactSearchPillPressed: {
    backgroundColor: colors.list.rowPressed,
  },
  compactSearchPillText: {
    ...typography.createControlLabelStyle(11.5),
    color: colors.list.inkSecondary,
  },
  screenContent: {
    gap: rhythm.cardContentGap,
    paddingHorizontal: 0,
  },
  homeBody: {
    paddingHorizontal: 0,
    flex: 1,
    gap: rhythm.cardContentGap,
  },
  pressed: {
    opacity: 0.78,
  },
  mainStack: {
    gap: spacing[3],
  },
  primaryChatCardWrapper: {
    backgroundColor: colors.list.paperCard,
    borderColor: colors.list.borderSubtle,
    borderRadius: radius.md,
    borderWidth: ARCHITECTURAL_HAIRLINE_WIDTH,
    marginHorizontal: spacing[4],
    overflow: 'hidden',
  },
  primaryChatCard: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[3],
    minHeight: 56,
    paddingHorizontal: 14,
    paddingVertical: 9,
    position: 'relative',
  },
  primaryChatCardPressed: {
    backgroundColor: colors.list.rowPressed,
  },
  primaryIcon: {
    alignItems: 'center',
    backgroundColor: colors.list.paperWarmIcon,
    borderColor: colors.list.borderSubtle,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  primaryCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  primaryTitle: {
    fontFamily: typography.family.sansMedium,
    color: colors.list.inkPrimary,
    fontSize: 15,
    fontWeight: '600',
    includeFontPadding: false,
    lineHeight: 20,
  },
  primaryDescription: {
    fontFamily: typography.family.sans,
    fontSize: 12,
    includeFontPadding: false,
    lineHeight: 16,
    color: colors.list.inkSecondary,
  },
  primaryArrow: {
    alignItems: 'center',
    backgroundColor: colors.list.inkPrimary,
    borderRadius: radius.pill,
    height: 32,
    justifyContent: 'center',
    width: 32,
  },
  section: {
    gap: 0,
  },
  recentChatList: {
    backgroundColor: 'transparent',
  },
  threadRow: {
    alignItems: 'center',
    backgroundColor: 'transparent',
    flexDirection: 'row',
    gap: rhythm.inlineGap,
    minHeight: RECENT_CHAT_ROW_HEIGHT,
    paddingVertical: spacing[3],
    paddingHorizontal: spacing[4],
    position: 'relative',
  },
  threadTopDivider: {
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  emptyRecentRow: {
    alignItems: 'center',
    backgroundColor: 'transparent',
    flexDirection: 'row',
    gap: rhythm.inlineGap,
    minHeight: 72,
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[3],
  },
  threadIcon: {
    alignItems: 'center',
    backgroundColor: colors.list.paperWarmIcon,
    borderColor: colors.list.borderSubtle,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    height: 42,
    justifyContent: 'center',
    width: 42,
  },
  threadAvatarFrame: {
    borderRadius: radius.sm,
    height: 42,
    overflow: 'hidden',
    position: 'relative',
    width: 42,
  },
  threadAvatarImage: {
    height: 42,
    width: 42,
  },
  threadAvatarInnerBorder: {
    ...StyleSheet.absoluteFillObject,
    borderColor: colors.list.hairline,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
  },
  threadCopy: {
    flex: 1,
    gap: rhythm.microGap,
    minWidth: 0,
  },
  threadTitleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: rhythm.inlineGap,
  },
  threadTitleWrap: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    minWidth: 0,
  },
  threadTitle: {
    fontFamily: typography.family.sansMedium,
    color: colors.list.inkPrimary,
    flexShrink: 1,
    fontSize: 15,
    fontWeight: '600',
    includeFontPadding: false,
    lineHeight: 20,
  },
  microTagBadge: {
    alignItems: 'center',
    backgroundColor: 'rgba(24, 24, 27, 0.025)',
    borderColor: colors.list.borderMedium,
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    flexShrink: 0,
    justifyContent: 'center',
    paddingHorizontal: 4.5,
    paddingVertical: 1,
  },
  microTagBadgeText: {
    color: colors.list.inkSecondary,
    fontFamily: typography.family.sansMedium,
    fontSize: 9.5,
    fontWeight: '500',
    includeFontPadding: false,
    letterSpacing: 0.2,
    lineHeight: 12,
  },
  threadDescription: {
    fontFamily: typography.family.sans,
    color: colors.list.inkSecondary,
    flex: 1,
    fontSize: 12.5,
    includeFontPadding: false,
    lineHeight: 18,
    minWidth: 0,
  },
  threadMetaRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: rhythm.inlineGap,
  },
  threadTime: {
    color: colors.list.inkMuted,
    flexShrink: 0,
    fontFamily: typography.family.mono,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    fontWeight: '400',
    includeFontPadding: false,
    lineHeight: 15,
  },
});







