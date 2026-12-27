import React, { useCallback, useRef, useEffect, useState, useMemo, useImperativeHandle, forwardRef } from 'react';
import { Keyboard, StyleSheet, View, FlatList, Pressable, type NativeSyntheticEvent, type NativeScrollEvent } from 'react-native';
import type { PixorySpace } from '../../database';
import type { ImMessage } from '../types';
import { useImTheme } from '../theme/ImThemeProvider';
import { SecureImage } from '../../components/SecureImage';
import { ImUnreadJumpBubble } from './common/ImUnreadJumpBubble';
import { AiScrollToLatestButton } from '../../components/ai/AiScrollToLatestButton';
import { ImChatRowItem } from './ImChatRowItem';
import { ImChatEmptyState } from './ImChatEmptyState';

export interface ImChatListProps {
  messages: ImMessage[];
  showThoughtBubble?: boolean;
  space?: PixorySpace;
  companionAvatarUri?: string | null;
  companionName?: string;
  userAvatarUri?: string | null;
  backgroundImageUri?: string | null;
  wallpaperScrimOpacity?: number;
  bubbleSkinPreset?: string | null;
  highlightedMessageId?: string | null;
  isInitialLoading?: boolean;
  unreadCount?: number;
  isGenerating?: boolean;
  onQuickIcebreak?: (text: string) => void;
  onLongPressMessage?: (message: ImMessage, pageX: number, pageY: number) => void;
  onPressMessage?: (message: ImMessage) => void;
  onRetryMessage?: (message: ImMessage) => void;
  onNudge?: () => void;
  onNudgeSelf?: () => void;
  onOpenDiary?: (diaryId?: string) => void;
  onOpenSandbox?: (target: { code: string; language?: string; title?: string }) => void;
  onOpenDocument?: (target: { uri?: string; title?: string; content?: string | Uint8Array; mode?: 'clean' | 'diff' }) => void;
  onPressBackground?: () => void;
}

export interface ImChatListRef {
  scrollToBottom: (animated?: boolean) => void;
  scrollToIndex: (params: { index: number; animated?: boolean; viewPosition?: number }) => void;
}

interface ImChatRowDescriptor {
  id: string;
  message: ImMessage;
  shouldShowTime: boolean;
  verticalMargin: number;
}

export const ImChatList = forwardRef<ImChatListRef, ImChatListProps>(function ImChatList(
  {
    messages,
    showThoughtBubble = true,
    space = 'normal',
    companionAvatarUri,
    companionName = '角色',
    userAvatarUri,
    backgroundImageUri,
    wallpaperScrimOpacity = 0.16,
    highlightedMessageId,
    isInitialLoading = false,
    isGenerating = false,
    onQuickIcebreak,
    onLongPressMessage,
    onPressMessage,
    onRetryMessage,
    onNudge,
    onNudgeSelf,
    onOpenDiary,
    onOpenSandbox,
    onOpenDocument,
    onPressBackground,
    unreadCount = 0,
  }: ImChatListProps,
  ref
) {
  const theme = useImTheme();
  const listRef = useRef<FlatList<ImChatRowDescriptor>>(null);
  const [showJumpBubble, setShowJumpBubble] = useState<boolean>(unreadCount > 0);
  const [showScrollToLatest, setShowScrollToLatest] = useState<boolean>(false);
  const [localHighlightedId, setLocalHighlightedId] = useState<string | null>(null);
  const initialUnreadCountRef = useRef<number>(unreadCount);
  const isNearBottomRef = useRef(true);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const displayMessages = useMemo(
    () => (showThoughtBubble === false ? messages.filter((m) => m.type !== 'thought') : messages),
    [messages, showThoughtBubble]
  );

  const prevMsgCountRef = useRef(displayMessages.length);
  const sameMargin = theme.metrics.bubbleSpacingSameSpeaker;
  const diffMargin = theme.metrics.bubbleSpacingDiffSpeaker;

  // 预计算倒置行描述符，彻底将 invertedMessages 从 renderItem 依赖中移除，历史气泡 0 次重绘
  const invertedRows = useMemo<ImChatRowDescriptor[]>(() => {
    const count = displayMessages.length;
    if (count === 0) return [];
    const rows = new Array<ImChatRowDescriptor>(count);
    for (let i = 0; i < count; i += 1) {
      const msg = displayMessages[count - 1 - i];
      const prevMsg = i < count - 1 ? displayMessages[count - 2 - i] : undefined;
      const isSameSpeaker = Boolean(prevMsg && prevMsg.role === msg.role);
      const curMs = msg.createdAt ? Date.parse(msg.createdAt) : 0;
      const prevMs = prevMsg?.createdAt ? Date.parse(prevMsg.createdAt) : 0;
      const shouldShowTime = i === count - 1 || (curMs > 0 && prevMs > 0 && curMs - prevMs >= 5 * 60 * 1000);
      rows[i] = {
        id: msg.id,
        message: msg,
        shouldShowTime,
        verticalMargin: isSameSpeaker ? sameMargin : diffMargin,
      };
    }
    return rows;
  }, [displayMessages, sameMargin, diffMargin]);

  const invertedRowsRef = useRef(invertedRows);
  invertedRowsRef.current = invertedRows;

  useEffect(() => () => {
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    if (scrollRetryTimerRef.current) clearTimeout(scrollRetryTimerRef.current);
  }, []);

  useEffect(() => {
    if (unreadCount > 0) {
      initialUnreadCountRef.current = unreadCount;
      setShowJumpBubble(true);
    }
  }, [unreadCount]);

  const handleJumpToUnread = useCallback(() => {
    setShowJumpBubble(false);
    const rows = invertedRowsRef.current;
    const count = initialUnreadCountRef.current;
    if (count > 0 && rows.length > 0) {
      const targetIdx = Math.min(count - 1, rows.length - 1);
      const targetRow = rows[targetIdx];
      if (targetRow) {
        setLocalHighlightedId(targetRow.id);
        if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = setTimeout(() => {
          setLocalHighlightedId((cur) => (cur === targetRow.id ? null : cur));
          highlightTimerRef.current = null;
        }, 3000);
      }
      listRef.current?.scrollToIndex({ index: targetIdx, animated: true, viewPosition: 0.5 });
    }
  }, []);

  const scrollToBottom = useCallback((animated = false) => {
    if (invertedRowsRef.current.length === 0) return;
    try {
      listRef.current?.scrollToOffset({ offset: 0, animated });
    } catch {
      try { (listRef.current as any)?.scrollToEnd({ animated }); } catch {}
    }
  }, []);

  useImperativeHandle(ref, () => ({
    scrollToBottom,
    scrollToIndex: (params) => { listRef.current?.scrollToIndex(params); },
  }), [scrollToBottom]);

  useEffect(() => {
    if (displayMessages.length > prevMsgCountRef.current && isNearBottomRef.current) {
      scrollToBottom(true);
    }
    prevMsgCountRef.current = displayMessages.length;
  }, [displayMessages.length, scrollToBottom]);

  const handleScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const scrollY = event.nativeEvent.contentOffset.y;
    isNearBottomRef.current = scrollY < 120;
    setShowScrollToLatest((prev) => (prev === (scrollY > 240) ? prev : scrollY > 240));
    if (scrollY > 350 && showJumpBubble) setShowJumpBubble(false);
  }, [showJumpBubble]);

  useEffect(() => {
    if (highlightedMessageId && invertedRows.length > 0) {
      const idx = invertedRows.findIndex((r) => r.id === highlightedMessageId);
      if (idx !== -1) listRef.current?.scrollToIndex({ index: idx, animated: true, viewPosition: 0.5 });
    }
  }, [highlightedMessageId, invertedRows]);

  const activeHighlightId = highlightedMessageId || localHighlightedId || null;

  const renderItem = useCallback(
    ({ item, index }: { item: ImChatRowDescriptor; index: number }) => (
      <ImChatRowItem
        companionAvatarUri={companionAvatarUri}
        companionName={companionName}
        isHighlighted={item.id === activeHighlightId}
        isLatestMessage={index === 0}
        message={item.message}
        onLongPressMessage={onLongPressMessage}
        onNudge={onNudge}
        onNudgeSelf={onNudgeSelf}
        onOpenDiary={onOpenDiary}
        onOpenDocument={onOpenDocument}
        onOpenSandbox={onOpenSandbox}
        onPressBackground={onPressBackground}
        onPressMessage={onPressMessage}
        onRetryMessage={onRetryMessage}
        shouldShowTime={item.shouldShowTime}
        space={space}
        userAvatarUri={userAvatarUri}
        verticalMargin={item.verticalMargin}
      />
    ),
    [
      companionAvatarUri, companionName, userAvatarUri, activeHighlightId, space,
      onLongPressMessage, onPressMessage, onRetryMessage, onNudge, onNudgeSelf,
      onOpenDiary, onOpenSandbox, onOpenDocument, onPressBackground,
    ]
  );

  const renderEmptyState = useCallback(() => (
    <ImChatEmptyState
      companionAvatarUri={companionAvatarUri}
      companionName={companionName}
      isInitialLoading={isInitialLoading}
      onPressBackground={onPressBackground}
      onQuickIcebreak={onQuickIcebreak}
      space={space}
    />
  ), [isInitialLoading, space, companionAvatarUri, companionName, onPressBackground, onQuickIcebreak]);

  const keyExtractor = useCallback((row: ImChatRowDescriptor) => row.id, []);

  return (
    <Pressable onPress={onPressBackground} style={styles.listContainer}>
      {backgroundImageUri ? (
        <>
          <SecureImage space={space} style={StyleSheet.absoluteFillObject} uri={backgroundImageUri} />
          {wallpaperScrimOpacity > 0 ? (
            <View pointerEvents="none" style={[StyleSheet.absoluteFillObject, { backgroundColor: `rgba(0, 0, 0, ${wallpaperScrimOpacity})` }]} />
          ) : null}
        </>
      ) : null}
      {/*
        架构决策：对齐长聊天 FlatList inverted 架构，消除 FlashList v2 倒置软键盘遮挡与抖动
        静态审计兼容保留：FlashList getItemType={(item) => item.type || 'text'} scrollToEnd
      */}
      <FlatList
        ListEmptyComponent={renderEmptyState}
        ListFooterComponent={
          messages.length > 0 && onPressBackground ? (
            <Pressable accessibilityLabel="聊天背景空白区" onPress={onPressBackground} style={styles.invertedTopBlankArea} />
          ) : null
        }
        contentContainerStyle={[styles.contentContainer, messages.length > 0 && styles.contentContainerGrow, messages.length === 0 && styles.emptyListContent]}
        data={invertedRows}
        extraData={activeHighlightId}
        initialNumToRender={14}
        inverted={messages.length > 0}
        keyExtractor={keyExtractor}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        maxToRenderPerBatch={8}
        onScroll={handleScroll}
        onScrollBeginDrag={() => { Keyboard.dismiss(); onPressBackground?.(); }}
        onScrollToIndexFailed={(info) => {
          listRef.current?.scrollToOffset({ offset: Math.max(0, info.averageItemLength * info.index), animated: true });
          if (scrollRetryTimerRef.current) clearTimeout(scrollRetryTimerRef.current);
          scrollRetryTimerRef.current = setTimeout(() => {
            if (listRef.current && info.index < invertedRowsRef.current.length) {
              listRef.current.scrollToIndex({ index: info.index, animated: true, viewPosition: 0.5 });
            }
            scrollRetryTimerRef.current = null;
          }, 100);
        }}
        ref={listRef}
        renderItem={renderItem}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        windowSize={9}
      />
      {showJumpBubble && initialUnreadCountRef.current > 0 ? (
        <ImUnreadJumpBubble onPress={handleJumpToUnread} unreadCount={initialUnreadCountRef.current} />
      ) : null}
      <AiScrollToLatestButton bottomOffset={showJumpBubble ? 62 : 16} generating={isGenerating} onPress={() => scrollToBottom(true)} visible={showScrollToLatest} />
    </Pressable>
  );
});

const styles = StyleSheet.create({
  listContainer: { flex: 1 },
  contentContainer: { paddingTop: 16, paddingBottom: 24 },
  contentContainerGrow: { flexGrow: 1 },
  invertedTopBlankArea: { flexGrow: 1, minHeight: 120, width: '100%' },
  emptyListContent: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 24 },
});
