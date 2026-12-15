import { Ionicons } from '@expo/vector-icons';
import type { ReactNode } from 'react';
import { useEffect, useMemo, useRef, useState, useContext } from 'react';
import { Image, InteractionManager, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, ToastAndroid, View } from 'react-native';
import { Image as ExpoImage } from 'expo-image';

import Animated, { useAnimatedReaction, useAnimatedStyle, useSharedValue, useAnimatedScrollHandler, interpolate, Extrapolation, runOnJS, withSpring } from 'react-native-reanimated';
import { ensureFileTransferThread, ensureSystemAssistantThread, listAiHomeThreads, deleteAiThreads, moveAiThreadsBetweenSpaces, renameAiThread, toggleAiThreadPin, type AiHomeThreadItem } from '../ai/aiChatService';
import { FILE_TRANSFER_THREAD_ID, SYSTEM_ASSISTANT_THREAD_ID } from '../ai/systemAssistant/capabilityProfile';
import { AppDialog } from '../components/AppDialog';
import { AnchoredContextMenu } from '../components/AnchoredContextMenu';
import { prefetchThreadMessages } from '../ai/aiThreadMessagePrefetch';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { listRoleCards } from '../ai/aiRoleCardService';
import type { AiRoleCardRecord } from '../ai/types';
import { AiLightScaffold } from '../components/ai/AiLightScaffold';
import { AiRoleCardRail, buildRoleLibraryShortcuts, setCachedRoleCards, type RoleShortcut } from '../components/ai/AiRoleCardRail';
import { AiActiveSpectrum } from '../components/ai/AiActiveSpectrum';
import { aiLightColors } from '../components/ai/aiLightTheme';
import { SecureImage } from '../components/SecureImage';
import { SoftMistPageBackdrop } from '../components/SoftMistPageBackdrop';
import {
  ARCHITECTURAL_HAIRLINE_WIDTH,
  ArchitecturalDivider,
  EditorialSectionHeader,
} from '../components/EditorialListChrome';
import { useUserSoftMistBackdrop } from '../hooks/useSoftMistBackdrop';
import { LiquidGlassBezel } from '../components/LiquidGlassBezel';
import { colors, layout, metrics, radius, rhythm, shadows, spacing, typography } from '../design/tokens';
import type { PixorySpace } from '../database';
import { formatAiFullMinute } from '../utils/aiTimeFormatters';
import { formatMessagePreview } from '../utils/formatMessagePreview';
import { recordDiagnosticEvent } from '../diagnostics/diagnosticLogger';
import { globalScrollState } from '../utils/scrollState';
import { FloatingFooterContext } from '../components/AppScreen';
import { PersonalCredentialPrompt } from '../components/PersonalCredentialPrompt';

const primaryCardPatternImage = require('../../assets/backgrounds/japanese-fresh/elements/botanical-branch.png');
const AI_SYSTEM_AVATAR = require('../../assets/ai_system_avatar.png');
const FILE_TRANSFER_AVATAR = require('../../assets/file_transfer_avatar.png');

const HOME_THREAD_LIMIT = 30;
const RECENT_CHAT_ROW_HEIGHT = 72;
// 16dp horizontal padding + 42dp avatar/icon + 8dp inlineGap = 66dp exact text left edge
const AI_ROW_DIVIDER_INSET_LEFT = 66;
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


export function AiHomeScreen({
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
  const insets = useSafeAreaInsets();
  const floatingFooterHeight = useContext(FloatingFooterContext);
  const primaryCardScale = useSharedValue(1);
  const primaryCardAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: primaryCardScale.value }],
  }));

  const [loadedThreads, setLoadedThreads] = useState<{ space: PixorySpace; threads: AiHomeThreadItem[] }>(() => ({ space, threads: getCachedHomeThreads(space) }));
  const [loadedRoleCards, setLoadedRoleCards] = useState<{ space: PixorySpace; roleCards: AiRoleCardRecord[] }>(() => ({ space, roleCards: getCachedHomeRoleCards(space) }));
  const { coverUri: backdropCoverUri, theme: backdropTheme } = useUserSoftMistBackdrop(space, {
    refreshToken,
  });
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showStickyBlur, setShowStickyBlur] = useState(false);
  const lastSyncedThreadsSignatureRef = useRef<string | null>(null);
  const lastAttemptedThreadsSignatureRef = useRef<string | null>(null);
  const threads = loadedThreads.space === space ? loadedThreads.threads : [];
  const roleCards = loadedRoleCards.space === space ? loadedRoleCards.roleCards : [];
  const spaceLabel = space === 'personal' ? '私密空间 · 本地保存对话、资料与角色' : '普通空间 · 本地保存对话、资料与角色';

  const [actionMenuState, setActionMenuState] = useState<{ thread: AiHomeThreadItem; anchorX: number; anchorY: number } | null>(null);
  const [renameThread, setRenameThread] = useState<AiHomeThreadItem | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deleteThread, setDeleteThread] = useState<AiHomeThreadItem | null>(null);
  const [moveThread, setMoveThread] = useState<AiHomeThreadItem | null>(null);
  const [pendingAction, setPendingAction] = useState<'delete' | 'move' | null>(null);
  const [personalPassword, setPersonalPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [authMethod, setAuthMethod] = useState<'password' | 'pattern'>('pattern');
  const [patternError, setPatternError] = useState(false);
  const targetSpace: PixorySpace = space === 'normal' ? 'personal' : 'normal';

  async function reloadThreads() {
    try {
      const nextThreads = await listAiHomeThreads({ limit: HOME_THREAD_LIMIT, space });
      homeThreadCache[space] = nextThreads;
      setLoadedThreads({ space, threads: nextThreads });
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

  async function confirmMoveThread(overrideSecret?: string) {
    if (!moveThread) return;
    setBusy(true);
    try {
      const secretToUse = overrideSecret ?? personalPassword;
      await moveAiThreadsBetweenSpaces({
        personalPassword: secretToUse,
        sourceSpace: space,
        targetSpace,
        threadIds: [moveThread.id],
      });
      setMoveThread(null);
      setPendingAction(null);
      setPersonalPassword('');
      await reloadThreads();
    } catch (error) {
      const msg = error instanceof Error ? error.message : '操作失败';
      setPatternError(true);
      setTimeout(() => setPatternError(false), 800);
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

  useEffect(() => {
    const syncSignature = `${space}:${refreshToken ?? 0}`;
    if (lastSyncedThreadsSignatureRef.current === syncSignature) {
      return;
    }
    if (!isActive && lastAttemptedThreadsSignatureRef.current === syncSignature) {
      return;
    }
    const startedAt = Date.now();
    const traceId = 'ai-home-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    recordDiagnosticEvent({ eventType: 'home_load_started', space, traceId, payload: { refresh: refreshToken ?? 0 } });
    let isMounted = true;
    setErrorMessage(null);
    setLoadedThreads({ space, threads: getCachedHomeThreads(space) });
    const interaction = InteractionManager.runAfterInteractions(() => {
      if (!isMounted) return;
      lastAttemptedThreadsSignatureRef.current = syncSignature;
      void listAiHomeThreads({ limit: HOME_THREAD_LIMIT, space })
        .then((nextThreads) => {
          homeThreadCache[space] = nextThreads;
          lastSyncedThreadsSignatureRef.current = syncSignature;
          if (isMounted) {
            setLoadedThreads({ space, threads: nextThreads });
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
  }, [space, refreshToken, isActive]);

  useEffect(() => {
    const startedAt = Date.now();
    const traceId = 'ai-home-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    recordDiagnosticEvent({ eventType: 'home_roles_load_started', space, traceId });
    let isMounted = true;
    setLoadedRoleCards({ space, roleCards: getCachedHomeRoleCards(space) });
    const interaction = InteractionManager.runAfterInteractions(() => {
      if (!isMounted) return;
      void listRoleCards(space)
        .then((nextRoleCards) => {
          homeRoleCardCache[space] = nextRoleCards;
          setCachedRoleCards(space, nextRoleCards);
          if (isMounted) {
            setLoadedRoleCards({ space, roleCards: nextRoleCards });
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
  }, [space, refreshToken]);

  const roleShortcuts = useMemo(() => buildRoleLibraryShortcuts(roleCards), [roleCards]);

  const scrollY = useSharedValue(0);
  useAnimatedReaction(
    () => scrollY.value >= 140,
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
    opacity: interpolate(scrollY.value, [150, 190], [0, 1], Extrapolation.CLAMP),
    display: scrollY.value >= 150 ? 'flex' : 'none',
  }));

  const newChatShrunkStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [150, 190], [0, 1], Extrapolation.CLAMP),
    transform: [{ translateY: interpolate(scrollY.value, [150, 190], [5, 0], Extrapolation.CLAMP) }],
  }));

  const roleRailShrunkStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [150, 190], [0, 1], Extrapolation.CLAMP),
    transform: [{ translateY: interpolate(scrollY.value, [150, 190], [5, 0], Extrapolation.CLAMP) }],
  }));

  const searchShrunkStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [150, 190], [0, 1], Extrapolation.CLAMP),
    transform: [{ translateY: interpolate(scrollY.value, [150, 190], [5, 0], Extrapolation.CLAMP) }],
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
          {/* Start Chat Card + Role Rail */}
          <View style={styles.mainStack}>
            <Animated.View style={[styles.primaryChatCardWrapper, primaryCardAnimatedStyle]}>
              <Pressable
                accessibilityRole="button"
                onPress={onStartNormalChat}
                onPressIn={() => { primaryCardScale.value = withSpring(0.95, { damping: 14, stiffness: 300 }); }}
                onPressOut={() => { primaryCardScale.value = withSpring(1, { damping: 14, stiffness: 300 }); }}
                style={({ pressed }) => [styles.primaryChatCard, pressed && styles.pressed]}
              >
                <Image resizeMode="contain" source={primaryCardPatternImage} style={styles.primaryCardPattern} />
                <View style={styles.primaryIcon}>
                  <Ionicons color={aiLightColors.primary} name="chatbubble-ellipses-outline" size={26} />
                </View>
                <View style={styles.primaryCopy}>
                  <Text style={styles.primaryTitle}>开始聊天</Text>
                  <Text style={styles.primaryDescription}>直接开始一次新的对话</Text>
                </View>
                <AiActiveSpectrum active={isActive} />
                <View style={styles.primaryArrow}>
                  <Ionicons color={aiLightColors.onDark} name="chevron-forward" size={22} />
                </View>
              </Pressable>
            </Animated.View>

            <AiRoleCardRail
              onOpenRoleLibrary={onOpenRoleLibrary}
              onSelectRole={onStartChatWithRole}
              shortcuts={roleShortcuts}
              space={space}
            />
          </View>

          {/* Recent chat section */}
          <View style={styles.section}>
            <View style={styles.sectionInner}>
              <View style={styles.searchHeader}>
                <Pressable style={styles.searchContainer} onPress={onOpenSearch}>
                  <Ionicons name="search" size={17} color="#5e5e5e" />
                  <Text style={styles.searchInputPlaceholder}>搜索聊天记录 / 角色 / 设定...</Text>
                </Pressable>
                
              </View>
            </View>
            <EditorialSectionHeader
              eyebrowColor={backdropTheme.eyebrowColor}
              first
              hairlineColor={backdropTheme.hairlineColor}
              title="最近对话"
            />
            <View style={styles.recentChatList}>
              {threads.length ? (
                threads.map((thread, index) => (
                  <Pressable
                    accessibilityLabel={`打开最近聊天 ${thread.title}`}
                    accessibilityRole="button"
                    key={thread.id}
                    onLongPress={(e) => {
                      if (globalScrollState.isScrolling) return;
                      setActionMenuState({ thread, anchorX: e.nativeEvent.pageX, anchorY: e.nativeEvent.pageY });
                    }}
                    onPress={() => { prefetchThreadMessages(space, thread.id); onOpenThread(thread); }}
                    style={({ pressed }) => [
                      styles.threadRow,
                      thread.isPinned && { backgroundColor: backdropTheme.rowPinnedBg },
                      pressed && { backgroundColor: backdropTheme.rowPressedBg },
                    ]}
                  >
                    {index > 0 ? (
                      <ArchitecturalDivider
                        color={backdropTheme.hairlineColor}
                        insetLeft={AI_ROW_DIVIDER_INSET_LEFT}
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
                            <View style={[styles.ipBadge, { backgroundColor: 'rgba(0, 0, 0, 0.08)' }]}>
                              <Text style={[styles.ipBadgeText, { color: '#4A5568' }]}>系统</Text>
                            </View>
                          ) : (thread.contextType === 'ip' || thread.boundIpId != null) ? (
                            <View style={styles.ipBadge}>
                              <Text style={styles.ipBadgeText}>IP</Text>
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
                  </Pressable>
                ))
              ) : (
                <Pressable accessibilityRole="button" onPress={onStartNormalChat} style={({ pressed }) => [styles.emptyRecentRow, pressed && styles.pressed]}>
                  <View style={styles.threadIcon}>
                    <Ionicons color={aiLightColors.primaryActive} name="chatbubble-ellipses-outline" size={metrics.iconSizeMd} />
                  </View>
                  <View style={styles.threadCopy}>
                    <Text style={styles.threadTitle}>还没有最近聊天</Text>
                    <Text style={styles.threadDescription}>开始一次普通聊天后，这里会显示记录。</Text>
                  </View>
                </Pressable>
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
          message={`${space === 'normal' ? '移入' : '移出'}隐私空间。`}
          onClose={() => {
            if (!busy) {
              setPendingAction(null);
              setPersonalPassword('');
              setPatternError(false);
            }
          }}
          onPrimary={() => void confirmMoveThread()}
          primaryDisabled={
            busy ||
            (targetSpace === 'personal' &&
              (authMethod === 'pattern' ? true : !personalPassword.trim()))
          }
          primaryLabel={
            busy
              ? '正在移动'
              : targetSpace === 'personal' && authMethod === 'pattern'
              ? '请绘制图案'
              : space === 'normal'
              ? '移入隐私空间'
              : '移出隐私空间'
          }
          title={space === 'normal' ? '移入隐私空间' : '移出隐私空间'}
          visible={pendingAction === 'move'}
        >
          {targetSpace === 'personal' ? (
            <PersonalCredentialPrompt
              disabled={busy}
              isError={patternError}
              onAuthMethodChange={setAuthMethod}
              onBiometricSuccess={() => {
                void confirmMoveThread('__BIOMETRIC_PASSTHROUGH__');
              }}
              onPasswordChange={setPersonalPassword}
              onPatternSubmit={(pattern) => {
                void confirmMoveThread(pattern);
              }}
              passwordValue={personalPassword}
              theme="ai"
            />
          ) : null}
        </AppDialog>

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
                onPress={onOpenSearch}
                style={({ pressed }) => [{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center' }, pressed && styles.pressed]}
              >
                <Ionicons name="search" size={20} color="#111827" />
              </Pressable>
            </Animated.View>

            {/* Center: Role Rail */}
            <Animated.View style={[{ flex: 1, paddingHorizontal: 12, height: 36, justifyContent: 'center' }, roleRailShrunkStyle]} pointerEvents="auto">
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ height: 32 }} contentContainerStyle={{ gap: 8, paddingRight: 4 }}>
                {roleShortcuts.map((role) => (
                  <Pressable
                    accessibilityLabel={`使用角色 ${role.name} 开始聊天`}
                    accessibilityRole="button"
                    key={role.roleCardId}
                    onPress={() => onStartChatWithRole(role.roleCardId)}
                    style={({ pressed }) => [{ width: 32, height: 32, borderRadius: radius.xs, overflow: 'hidden' }, pressed && styles.pressed]}
                  >
                    <SecureImage contentFit="cover" space={space} style={{ width: '100%', height: '100%' }} uri={role.avatarUri} />
                  </Pressable>
                ))}
                <Pressable
                  accessibilityLabel="角色库"
                  onPress={onOpenRoleLibrary}
                  style={({ pressed }) => [
                    {
                      width: 32,
                      height: 32,
                      borderRadius: radius.xs,
                      backgroundColor: 'rgba(255, 255, 255, 0.54)',
                      borderWidth: ARCHITECTURAL_HAIRLINE_WIDTH,
                      borderColor: 'rgba(24, 26, 31, 0.10)',
                      alignItems: 'center',
                      justifyContent: 'center',
                    },
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons name="ellipsis-vertical" size={16} color="#111827" />
                </Pressable>
              </ScrollView>
            </Animated.View>

            {/* Right: New Chat */}
            <Animated.View style={[{ width: 36, height: 36, alignItems: 'flex-end', justifyContent: 'center' }, newChatShrunkStyle]} pointerEvents="auto">
              <Pressable
                accessibilityLabel="开始聊天"
                onPress={onStartNormalChat}
                style={({ pressed }) => [{ width: 32, height: 32, backgroundColor: '#111827', borderRadius: 8, alignItems: 'center', justifyContent: 'center' }, pressed && styles.pressed]}
              >
                <Ionicons color="#FFFFFF" name="add" size={20} />
              </Pressable>
            </Animated.View>
          </View>
        </Animated.View>
      ) : null}
    </View>
  );
}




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

function ThreadAvatar({ thread, space }: { thread: AiHomeThreadItem; space: PixorySpace }) {
  if (thread.id === SYSTEM_ASSISTANT_THREAD_ID) {
    return (
      <ExpoImage
        source={AI_SYSTEM_AVATAR}
        style={styles.threadAvatarImage}
      />
    );
  }
  if (thread.id === FILE_TRANSFER_THREAD_ID) {
    return (
      <ExpoImage
        accessibilityLabel="文件传输助手"
        contentFit="cover"
        source={FILE_TRANSFER_AVATAR}
        style={styles.threadAvatarImage}
      />
    );
  }
  if (thread.avatar.avatarEnabled && thread.avatar.avatarUri) {
    return (
      <SecureImage
        contentFit="cover"
        recyclingKey={`${space}:thread-avatar:${thread.id}:${thread.avatar.avatarUri}`}
        space={space}
        style={styles.threadAvatarImage}
        uri={thread.avatar.avatarUri}
      />
    );
  }
  const isIp = thread.contextType === 'ip' || thread.boundIpId != null;
  const iconName = isIp ? 'albums-outline' : thread.contextType === 'knowledge_base' ? 'library-outline' : 'chatbubble-ellipses-outline';
  return (
    <View style={styles.threadIcon}>
      <Ionicons color={aiLightColors.primaryActive} name={iconName} size={metrics.iconSizeMd} />
    </View>
  );
}

interface SectionTitleProps {
  actionLabel?: string;
  isActive?: boolean;
  title: string;
  onPress?: () => void;
  showDecoration?: boolean;
}

function SectionTitle({ actionLabel, isActive = true, title, onPress, showDecoration }: SectionTitleProps) {
  return (
    <View style={styles.sectionHeader}>
      <View style={styles.sectionTitleBlock}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-end' }}>
          <Text style={styles.sectionTitle}>{title}</Text>
          {showDecoration && <AiActiveSpectrum active={isActive} mini />}
        </View>
        {!showDecoration && <View style={styles.sectionUnderline} />}
      </View>
      {actionLabel && onPress ? (
        <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.sectionAction, pressed && styles.pressed]}>
          <Text style={styles.sectionActionText}>{actionLabel}</Text>
          <Ionicons color={aiLightColors.mutedSoft} name="chevron-forward" size={metrics.iconSizeSm} />
        </Pressable>
      ) : null}
    </View>
  );
}



const styles = StyleSheet.create({
  searchHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: rhythm.inlineGap,
  },
  searchContainer: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    height: 36,
    backgroundColor: 'rgba(255, 255, 255, 0.48)',
    borderColor: 'rgba(24, 26, 31, 0.08)',
    borderWidth: ARCHITECTURAL_HAIRLINE_WIDTH,
    borderRadius: 8,
    paddingHorizontal: 12,
    gap: 6,
  },
  searchInputPlaceholder: {
    flex: 1,
    ...typography.textStyles.body,
    fontSize: 14,
    color: 'rgba(24, 26, 31, 0.52)',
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
  topAction: {
    alignItems: 'center',
    backgroundColor: aiLightColors.canvas,
    borderColor: aiLightColors.hairline,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    height: spacing[10],
    justifyContent: 'center',
    width: spacing[10],
  },
  pressed: {
    opacity: 0.78,
  },
  mainStack: {
    gap: rhythm.cardContentGap,
  },
  primaryChatCardWrapper: {
    backgroundColor: 'rgba(255, 255, 255, 0.56)',
    borderColor: 'rgba(255, 255, 255, 0.78)',
    borderRadius: radius.sm,
    borderWidth: ARCHITECTURAL_HAIRLINE_WIDTH,
    marginHorizontal: spacing[2],
    overflow: 'hidden',
  },
  primaryChatCard: {
    alignItems: 'center',
    borderRadius: radius.sm,
    flexDirection: 'row',
    gap: rhythm.inlineGap,
    minHeight: 72,
    overflow: 'hidden',
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[3],
    position: 'relative',
  },
  primaryCardPattern: {
    height: 124,
    opacity: 0.15,
    position: 'absolute',
    right: -spacing[4],
    top: -spacing[2],
    width: 96,
  },
  primaryIcon: {
    alignItems: 'center',
    backgroundColor: aiLightColors.primarySoft,
    borderRadius: radius.pill,
    height: spacing[12],
    justifyContent: 'center',
    width: spacing[12],
  },
  primaryCopy: {
    flex: 1,
    gap: rhythm.microGap,
  },
  primaryTitle: {
    ...typography.textStyles.cardTitle,
    color: aiLightColors.ink,
    fontSize: 21,
    fontWeight: '700',
    lineHeight: 27,
  },
  primaryDescription: {
    ...typography.textStyles.caption,
    color: aiLightColors.muted,
  },
  primaryArrow: {
    alignItems: 'center',
    backgroundColor: aiLightColors.primary,
    borderRadius: radius.pill,
    height: spacing[10],
    justifyContent: 'center',
    width: spacing[10],
  },
  roleRailWrap: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: rhythm.inlineGap,
  },
  roleRailScroll: {
    flex: 1,
  },
  roleRailContent: {
    gap: rhythm.inlineGap,
    paddingRight: spacing[1],
    paddingHorizontal: spacing[2],
  },
  roleShortcut: {
    alignItems: 'center',
    gap: rhythm.microGap,
    width: 54,
  },
  roleAvatarContainer: {
    borderRadius: radius.sm,
    ...shadows.md,
    backgroundColor: colors.background.empty,
    shadowColor: '#2C2318',
    shadowOpacity: 0.15,
    shadowOffset: { width: 0, height: 6 },
    shadowRadius: 16,
    elevation: 6,
    height: 48,
    width: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  roleAvatarImage: {
    borderRadius: radius.sm,
    height: 48,
    width: 48,
  },
  glassOverlay: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: radius.sm,
    overflow: 'hidden',
  },
  roleName: {
    ...typography.textStyles.micro,
    color: aiLightColors.muted,
    maxWidth: 54,
    textAlign: 'center',
  },
  emptyRoleHint: {
    alignItems: 'center',
    backgroundColor: aiLightColors.cardWash,
    borderColor: aiLightColors.hairline,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: rhythm.microGap,
    minHeight: 46,
    paddingHorizontal: spacing[3],
  },
  emptyRoleText: {
    ...typography.textStyles.caption,
    color: aiLightColors.muted,
  },
  roleLibraryButton: {
    alignItems: 'center',
    justifyContent: 'center',
    height: 48,
    width: 32,
  },
  roleLibraryText: {
    ...typography.textStyles.caption,
    color: aiLightColors.primaryActive,
    fontWeight: '600',
  },
  section: {
    gap: rhythm.cardContentGap,
  },
  sectionInner: { paddingHorizontal: spacing[2] },
  sectionHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  sectionTitleBlock: {
    gap: rhythm.microGap,
  },
  sectionTitle: {
    ...typography.textStyles.sectionTitle,
    color: aiLightColors.ink,
    fontSize: 17,
    fontWeight: '700',
    lineHeight: 23,
  },
  sectionUnderline: {
    backgroundColor: aiLightColors.primary,
    borderRadius: radius.pill,
    height: 3,
    width: 24,
  },
  sectionAction: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: rhythm.microGap,
    paddingLeft: spacing[2],
    paddingVertical: spacing[1],
  },
  sectionActionText: {
    ...typography.textStyles.caption,
    color: aiLightColors.muted,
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
  threadDivider: {
    borderTopColor: aiLightColors.hairline,
    borderTopWidth: ARCHITECTURAL_HAIRLINE_WIDTH,
  },
  threadIcon: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.52)',
    borderColor: 'rgba(24, 26, 31, 0.12)',
    borderRadius: radius.sm,
    borderWidth: ARCHITECTURAL_HAIRLINE_WIDTH,
    height: 42,
    justifyContent: 'center',
    width: 42,
  },
  threadAvatarImage: {
    borderColor: aiLightColors.hairline,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    height: 42,
    width: 42,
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
    ...typography.textStyles.bodyStrong,
    color: aiLightColors.ink,
    flexShrink: 1,
    fontSize: 15,
    lineHeight: 20,
  },
  ipBadge: {
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.06)',
    borderRadius: 4,
    flexShrink: 0,
    justifyContent: 'center',
    paddingHorizontal: 5,
    paddingVertical: 1.5,
  },
  ipBadgeText: {
    color: '#5B616E',
    fontSize: 10,
    fontWeight: '600',
    includeFontPadding: false,
    letterSpacing: 0.3,
    lineHeight: 13,
  },
  threadDescription: {
    ...typography.textStyles.caption,
    color: aiLightColors.muted,
    flex: 1,
    minWidth: 0,
  },
  threadMetaRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: rhythm.inlineGap,
  },
  threadTime: {
    ...typography.textStyles.micro,
    color: aiLightColors.mutedSoft,
    flexShrink: 0,
    fontFamily: typography.family.mono,
    fontVariant: ['tabular-nums'],
  },
  segmentContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginVertical: 8,
    backgroundColor: '#F0F0F2',
    borderRadius: 8,
    padding: 3,
  },
  segmentTab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 7,
    borderRadius: 6,
    gap: 6,
  },
  segmentTabActive: {
    backgroundColor: '#FFFFFF',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 2,
    elevation: 2,
  },
  segmentTabText: {
    fontSize: 14,
    fontWeight: '500',
    color: '#71717A',
  },
  segmentTabTextActive: {
    color: '#111111',
    fontWeight: '600',
  },
  contactActionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#EDEDED',
  },
  contactActionBtn: {
    paddingVertical: 4,
    paddingHorizontal: 10,
  },
  contactActionText: {
    fontSize: 14,
    fontWeight: '500',
    color: '#18181B',
    letterSpacing: 0.3,
  },
});







