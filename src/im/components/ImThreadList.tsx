import React, { useCallback } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { ScrollView } from 'react-native-gesture-handler';
import { Ionicons } from '@expo/vector-icons';
import type { PixorySpace } from '../../database';
import { SecureImage } from '../../components/SecureImage';
import {
  ARCHITECTURAL_HAIRLINE_WIDTH,
  ArchitecturalDivider,
  DEFAULT_ARCHITECTURAL_HAIRLINE_COLOR,
} from '../../components/EditorialListChrome';
import { EditorialPressableRow } from '../../components/EditorialPressableRow';
import { colors, radius, spacing, typography } from '../../design/tokens';
import type { ImThreadListItem } from '../types';
import { useImTheme } from '../theme/ImThemeProvider';
import { formatImPreviewText } from '../utils/formatImPreviewText';
import { formatWeChatTime } from '../utils/formatWeChatTime';
import { useImThreadFeed, type UseImThreadFeedResult } from '../hooks/useImThreadFeed';
import type { ImFeedItem } from '../utils/buildImThreadFeed';
import { CompanionAvatarPlaceholder } from '../../components/common/CompanionAvatarPlaceholder';
import { DraggableBadge } from '../../components/common/DraggableBadge';
export { formatWeChatTime };

import * as Haptics from 'expo-haptics';

export interface ImThreadListProps {
  space: PixorySpace;
  onOpenImChat: (thread: ImThreadListItem) => void;
  onOpenRoleLibrary?: () => void;
  onLongPressThread?: (thread: ImThreadListItem, coords: { pageX: number; pageY: number }) => void;
  onOpenFoldedThreads?: (foldedThreads: ImThreadListItem[]) => void;
  refreshTrigger?: number;
  feed?: UseImThreadFeedResult;
  scrollEnabled?: boolean;
  ListHeaderComponent?: React.ComponentType<any> | React.ReactElement | null;
  contentContainerStyle?: StyleProp<ViewStyle>;
  onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  scrollEventThrottle?: number;
  hairlineColor?: string;
  rowPinnedBg?: string;
  rowPressedBg?: string;
}

const SKELETON_ROWS = [1, 2, 3];
// 16dp horizontal padding + 44dp avatar/icon cabin + 12dp marginRight = 72dp exact text left edge
const IM_ROW_DIVIDER_INSET_LEFT = 72;
const IM_ROW_DIVIDER_INSET_RIGHT = 16;

function hasActiveSemanticStatus(thread: ImThreadListItem): boolean {
  if (thread.livingStatus?.trim()) {
    return true;
  }
  const ls = thread.livingState;
  if (!ls) return false;
  return (
    Boolean(ls.statusText?.trim()) &&
    ls.validUntil > Date.now() &&
    ls.activityLoad !== 'sleeping' &&
    ls.deviceAccess !== 'away'
  );
}

/**
 * 伴聊消息流列表（暖棉纸 + 墨黑出版物策展风格）
 *
 * - 主队列纯粹呈现未折叠角色会话，折叠会话抽离至列表底部极简收纳条（ListFooterComponent）
 * - 单行锁定 72dp 高度，44×44 头像配内描边，无图头像呈现「藏书票方章」石纸印章质感
 * - 移除无区分度亮绿点，仅在未读或真实伴随状态语义时呈现克制指示，完整保留 DraggableBadge 拖拽消除
 */
export function ImThreadList({
  space,
  onOpenImChat,
  onOpenRoleLibrary,
  onLongPressThread,
  onOpenFoldedThreads,
  refreshTrigger,
  feed: externalFeed,
  scrollEnabled = true,
  ListHeaderComponent,
  contentContainerStyle,
  onScroll,
  scrollEventThrottle = 16,
  hairlineColor = DEFAULT_ARCHITECTURAL_HAIRLINE_COLOR,
  rowPinnedBg = colors.list.rowPinned,
  rowPressedBg = colors.list.rowPressed,
}: ImThreadListProps) {
  const theme = useImTheme();
  const internalFeed = useImThreadFeed(space, refreshTrigger, !externalFeed);
  const feed = externalFeed || internalFeed;
  const { displayItems, foldedList, initialLoading } = feed;

  const renderItem = useCallback(
    ({ item, index }: { item: ImFeedItem; index: number }) => {
      const threadItem: ImThreadListItem = item.thread;
      const formattedPreview = formatImPreviewText(
        threadItem.lastMessagePreview,
        '刚刚建立了联络'
      );
      const unreadCount = threadItem.unreadCount ?? 0;
      const showSemanticDot = unreadCount === 0 && hasActiveSemanticStatus(threadItem);
      const avatarRadius = theme.radii.avatarRadius;
      const innerStampRadius = Math.max(4, avatarRadius - 3);
      const a11yLabel =
        unreadCount > 0
          ? `打开与 ${threadItem.title} 的聊天，${unreadCount} 条未读消息`
          : `打开与 ${threadItem.title} 的聊天`;

      return (
        <EditorialPressableRow
          accessibilityLabel={a11yLabel}
          backgroundColor={threadItem.isPinned ? rowPinnedBg : 'transparent'}
          onLongPress={(e) => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
            onLongPressThread?.(threadItem, {
              pageX: e.nativeEvent.pageX,
              pageY: e.nativeEvent.pageY,
            });
          }}
          onPress={() => onOpenImChat(threadItem)}
          pressedBackgroundColor={rowPressedBg}
          style={styles.threadRow}
        >
          {index > 0 ? (
            <ArchitecturalDivider
              color={hairlineColor}
              insetLeft={IM_ROW_DIVIDER_INSET_LEFT}
              insetRight={IM_ROW_DIVIDER_INSET_RIGHT}
              style={styles.rowTopDivider}
            />
          ) : null}
          {/* 头像（带图内描边 / 无图藏书票方章）与未读粘性红点 */}
          <View
            style={[
              styles.avatarWrap,
              {
                width: 44,
                height: 44,
                borderRadius: avatarRadius,
              },
            ]}
          >
            {threadItem.avatarUri ? (
              <View style={[styles.avatarPhotoFrame, { borderRadius: avatarRadius }]}>
                <SecureImage
                  space={space}
                  style={[
                    styles.avatarImage,
                    { borderRadius: avatarRadius },
                  ]}
                  uri={threadItem.avatarUri}
                />
                <View
                  pointerEvents="none"
                  style={[styles.avatarPhotoInnerBorder, { borderRadius: avatarRadius }]}
                />
              </View>
            ) : (
              <View
                style={[
                  styles.avatarPlaceholder,
                  { borderRadius: avatarRadius },
                ]}
              >
                <CompanionAvatarPlaceholder
                  iconSize={22}
                  seed={threadItem.roleCardId || threadItem.id}
                  tone="paper"
                />
                <View
                  pointerEvents="none"
                  style={[styles.avatarInnerStampFrame, { borderRadius: innerStampRadius }]}
                />
              </View>
            )}
            {/* 未读消息粘性拖拽消除角标（收口至暖陶色） */}
            {unreadCount > 0 ? (
              <DraggableBadge
                badgeColor={colors.list.terracotta}
                count={unreadCount}
                onDismiss={() => {
                  void feed.markRead(threadItem);
                }}
                textColor={colors.list.paperCanvas}
              />
            ) : null}
          </View>

          {/* 中间文字摘要 */}
          <View style={styles.copyContainer}>
            <View style={styles.titleRow}>
              <Text numberOfLines={1} style={styles.titleText}>
                {threadItem.title}
              </Text>
              <View style={styles.timeMetaWrap}>
                {showSemanticDot ? (
                  <View style={styles.semanticStatusDot} />
                ) : null}
                {threadItem.lastMessageAt ? (
                  <Text style={styles.timeText}>
                    {formatWeChatTime(threadItem.lastMessageAt)}
                  </Text>
                ) : null}
              </View>
            </View>
            <Text numberOfLines={1} style={styles.previewText}>
              {formattedPreview}
            </Text>
          </View>
        </EditorialPressableRow>
      );
    },
    [feed, hairlineColor, onLongPressThread, onOpenImChat, rowPinnedBg, rowPressedBg, space, theme]
  );

  const renderFooter = useCallback(() => {
    if (initialLoading || foldedList.length === 0) {
      return null;
    }
    const totalUnread = foldedList.reduce((sum, t) => sum + (t.unreadCount ?? 0), 0);
    const hasMainThreads = displayItems.length > 0;
    return (
      <View style={hasMainThreads ? styles.foldedFooterSection : null}>
        {hasMainThreads ? (
          <ArchitecturalDivider
            color={hairlineColor}
            insetLeft={spacing[4]}
            insetRight={spacing[4]}
          />
        ) : null}
        <EditorialPressableRow
          accessibilityLabel={`折叠的会话，共 ${foldedList.length} 个会话`}
          onPress={() => onOpenFoldedThreads?.(foldedList)}
          pressedBackgroundColor={rowPressedBg}
          style={styles.foldedFooterRow}
        >
          <View style={styles.foldedIconBox}>
            <Ionicons color={colors.list.inkSecondary} name="folder-outline" size={15} />
          </View>
          <View style={styles.foldedFooterCopy}>
            <Text numberOfLines={1} style={styles.foldedFooterTitle}>
              折叠的会话
            </Text>
            <Text numberOfLines={1} style={styles.foldedFooterCount}>
              {`${foldedList.length} 个已收纳`}
            </Text>
          </View>
          <View style={styles.foldedFooterRight}>
            {totalUnread > 0 ? (
              <View style={styles.foldedBadgeSlot}>
                <DraggableBadge
                  badgeColor={colors.list.terracotta}
                  count={totalUnread}
                  onDismiss={() => {
                    void feed.markBatchRead(foldedList);
                  }}
                  style={styles.foldedBadgeResetPos}
                  textColor={colors.list.paperCanvas}
                />
              </View>
            ) : null}
            <Ionicons color={colors.list.inkMuted} name="chevron-forward" size={15} />
          </View>
        </EditorialPressableRow>
      </View>
    );
  }, [displayItems.length, feed, foldedList, hairlineColor, initialLoading, onOpenFoldedThreads, rowPressedBg]);

  const renderEmptyOrLoading = useCallback(() => {
    if (initialLoading) {
      return (
        <View accessibilityLabel="正在加载会话列表" style={styles.skeletonWrap}>
          {SKELETON_ROWS.map((rowKey, idx) => (
            <View
              key={rowKey}
              style={styles.threadRow}
            >
              {idx > 0 ? (
                <ArchitecturalDivider
                  color={hairlineColor}
                  insetLeft={IM_ROW_DIVIDER_INSET_LEFT}
                  insetRight={IM_ROW_DIVIDER_INSET_RIGHT}
                  style={styles.rowTopDivider}
                />
              ) : null}
              <View
                style={[
                  styles.skeletonAvatar,
                  { borderRadius: theme.radii.avatarRadius },
                ]}
              />
              <View style={styles.copyContainer}>
                <View style={styles.skeletonTitleBar} />
                <View style={styles.skeletonPreviewBar} />
              </View>
            </View>
          ))}
        </View>
      );
    }

    // All threads are folded: suppress empty state so the bottom folded bar appears cleanly alone
    if (foldedList.length > 0) {
      return null;
    }

    return (
      <View style={styles.emptyContainer}>
        <Ionicons color={colors.text.secondary} name="chatbubbles-outline" size={40} style={styles.emptyIcon} />
        <Text style={styles.emptyTitle}>暂无聊天消息</Text>
        <Text style={styles.emptySubtitle}>
          挑选角色或从通讯录开启对话，开启专属即时聊天。
        </Text>
        {onOpenRoleLibrary ? (
          <Pressable
            accessibilityLabel="挑选角色开启聊天"
            accessibilityRole="button"
            android_ripple={null}
            onPress={onOpenRoleLibrary}
            style={({ pressed }) => [styles.pickButton, pressed ? styles.pressed : null]}
          >
            <Text style={styles.pickButtonText}>挑选角色</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }, [foldedList.length, hairlineColor, initialLoading, onOpenRoleLibrary, theme]);

  const isTrulyEmpty = displayItems.length === 0 && foldedList.length === 0 && !initialLoading;

  return (
    <FlashList
      ListEmptyComponent={renderEmptyOrLoading}
      ListFooterComponent={renderFooter}
      ListHeaderComponent={ListHeaderComponent}
      bounces={false}
      contentContainerStyle={StyleSheet.flatten([
        styles.listContent,
        contentContainerStyle,
        isTrulyEmpty ? styles.listContentEmpty : null,
      ])}
      data={displayItems}
      keyExtractor={(item) => item.key}
      nestedScrollEnabled={true}
      onScroll={onScroll}
      overScrollMode="never"
      renderItem={renderItem}
      renderScrollComponent={ScrollView}
      scrollEnabled={scrollEnabled}
      scrollEventThrottle={scrollEventThrottle}
      style={styles.list}
    />
  );
}

const styles = StyleSheet.create({
  list: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  listContent: {
    paddingBottom: 80,
  },
  listContentEmpty: {
    flexGrow: 1,
  },
  threadRow: {
    height: 72,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing[4],
    backgroundColor: 'transparent',
    position: 'relative',
  },
  rowTopDivider: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  avatarWrap: {
    position: 'relative',
    marginRight: spacing[3],
  },
  avatarPhotoFrame: {
    width: 44,
    height: 44,
    overflow: 'hidden',
    position: 'relative',
  },
  avatarImage: {
    width: 44,
    height: 44,
  },
  avatarPhotoInnerBorder: {
    ...StyleSheet.absoluteFillObject,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.list.hairline,
  },
  avatarPlaceholder: {
    width: 44,
    height: 44,
    backgroundColor: colors.list.paperStamp,
    borderWidth: ARCHITECTURAL_HAIRLINE_WIDTH,
    borderColor: colors.list.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  avatarInnerStampFrame: {
    position: 'absolute',
    top: 3,
    right: 3,
    bottom: 3,
    left: 3,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.list.borderSubtle,
  },
  avatarLetter: {
    includeFontPadding: false,
    color: colors.list.inkPrimary,
    textAlign: 'center',
  },
  avatarLetterLatin: {
    fontFamily: typography.family.serif,
    fontSize: 19,
    fontWeight: '400',
    lineHeight: 22,
  },
  avatarLetterCjk: {
    fontFamily: typography.family.sansMedium,
    fontSize: 17,
    fontWeight: '500',
    lineHeight: 21,
  },
  copyContainer: {
    flex: 1,
    justifyContent: 'center',
    minWidth: 0,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  titleText: {
    fontFamily: typography.family.sansMedium,
    fontSize: 16,
    fontWeight: '600',
    // Explicit lineHeight + includeFontPadding:false keeps 2-line copy centered inside the fixed 72dp row
    includeFontPadding: false,
    lineHeight: 22,
    color: colors.list.inkPrimary,
    flex: 1,
  },
  timeMetaWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginLeft: spacing[2],
    flexShrink: 0,
  },
  semanticStatusDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: colors.list.inkPrimary,
    opacity: 0.72,
  },
  timeText: {
    // Mixed CJK dates ("11月17日", "昨天") stay on system font + tabular-nums (never JetBrainsMono)
    fontFamily: typography.family.sans,
    fontVariant: ['tabular-nums'],
    fontSize: 11.5,
    includeFontPadding: false,
    lineHeight: 16,
    color: colors.list.inkMuted,
  },
  previewText: {
    fontFamily: typography.family.sans,
    fontSize: 14,
    includeFontPadding: false,
    lineHeight: 20,
    color: colors.list.inkSecondary,
  },
  foldedFooterSection: {
    marginTop: spacing[2],
  },
  foldedFooterRow: {
    height: 54,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing[4],
    gap: spacing[3],
  },
  foldedIconBox: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: colors.list.paperStamp,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.list.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  foldedFooterCopy: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    minWidth: 0,
  },
  foldedFooterTitle: {
    fontFamily: typography.family.sansMedium,
    fontSize: 13.5,
    fontWeight: '500',
    includeFontPadding: false,
    lineHeight: 18,
    color: colors.list.inkSecondary,
  },
  foldedFooterCount: {
    fontFamily: typography.family.sans,
    fontVariant: ['tabular-nums'],
    fontSize: 12,
    includeFontPadding: false,
    lineHeight: 16,
    color: colors.list.inkMuted,
  },
  foldedFooterRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  foldedBadgeSlot: {
    position: 'relative',
    minWidth: 20,
    height: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  foldedBadgeResetPos: {
    position: 'relative',
    top: 0,
    right: 0,
  },
  skeletonWrap: {
    paddingTop: spacing[1],
  },
  skeletonAvatar: {
    width: 44,
    height: 44,
    backgroundColor: 'rgba(24, 24, 27, 0.06)',
    marginRight: spacing[3],
  },
  skeletonTitleBar: {
    width: '45%',
    height: 14,
    borderRadius: radius.xs,
    backgroundColor: 'rgba(24, 24, 27, 0.06)',
    marginBottom: 8,
  },
  skeletonPreviewBar: {
    width: '75%',
    height: 12,
    borderRadius: radius.xs,
    backgroundColor: 'rgba(24, 24, 27, 0.045)',
  },
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing[8],
    paddingTop: spacing[12],
  },
  emptyIcon: {
    marginBottom: spacing[3],
    opacity: 0.6,
  },
  emptyTitle: {
    fontFamily: typography.family.sansMedium,
    fontSize: 17,
    fontWeight: '600',
    includeFontPadding: false,
    color: colors.list.inkPrimary,
    marginBottom: spacing[2],
  },
  emptySubtitle: {
    fontFamily: typography.family.sans,
    fontSize: 13,
    includeFontPadding: false,
    color: colors.list.inkMuted,
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: spacing[6],
  },
  pickButton: {
    paddingHorizontal: spacing[5],
    paddingVertical: spacing[2],
    borderRadius: radius.pill,
    backgroundColor: colors.list.inkPrimary,
  },
  pickButtonText: {
    fontFamily: typography.family.sansMedium,
    fontSize: 13,
    fontWeight: '600',
    includeFontPadding: false,
    color: colors.list.paperCanvas,
  },
  pressed: {
    opacity: 0.82,
  },
});
