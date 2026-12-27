import React, { useCallback, useState } from 'react';
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { InWindowModal as Modal } from '../../../components/InWindowModal';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import type { ImThreadListItem } from '../../types';
import { SecureImage } from '../../../components/SecureImage';
import { CompanionAvatarPlaceholder } from '../../../components/common/CompanionAvatarPlaceholder';
import { DraggableBadge } from '../../../components/common/DraggableBadge';
import {
  ARCHITECTURAL_HAIRLINE_WIDTH,
  ArchitecturalDivider,
} from '../../../components/EditorialListChrome';
import { EditorialPressableRow } from '../../../components/EditorialPressableRow';
import { colors, radius, spacing, typography } from '../../../design/tokens';
import { formatImPreviewText } from '../../utils/formatImPreviewText';
import { formatWeChatTime } from '../../utils/formatWeChatTime';
import { ImThreadContextMenu } from './ImThreadContextMenu';

// 16dp horizontal padding + 44dp avatar + 12dp marginLeft = 72dp exact text left edge
const FOLDED_ROW_DIVIDER_INSET_LEFT = 72;

export interface ImFoldedThreadsModalProps {
  visible: boolean;
  foldedThreads: ImThreadListItem[];
  onClose: () => void;
  onOpenImChat: (thread: ImThreadListItem) => void;
  onLongPressThread?: (thread: ImThreadListItem, coords: { pageX: number; pageY: number }) => void;
  onTogglePin?: (thread: ImThreadListItem) => void;
  onToggleFold?: (thread: ImThreadListItem) => void;
  onHideFromList?: (thread: ImThreadListItem) => void;
  onClearHistory?: (thread: ImThreadListItem) => void;
  onMarkRead?: (thread: ImThreadListItem) => void;
}

export const ImFoldedThreadsModal = React.memo(function ImFoldedThreadsModal({
  visible,
  foldedThreads,
  onClose,
  onOpenImChat,
  onLongPressThread,
  onTogglePin,
  onToggleFold,
  onHideFromList,
  onClearHistory,
  onMarkRead,
}: ImFoldedThreadsModalProps) {
  const insets = useSafeAreaInsets();
  const [internalMenuState, setInternalMenuState] = useState<{
    thread: ImThreadListItem;
    anchorX: number;
    anchorY: number;
  } | null>(null);

  const renderItem = useCallback(
    ({ item, index }: { item: ImThreadListItem; index: number }) => {
      const unreadCount = item.unreadCount ?? 0;
      const formattedPreview = formatImPreviewText(item.lastMessagePreview, '暂无消息');
      return (
        <EditorialPressableRow
          accessibilityLabel={item.title}
          onLongPress={(e) => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
            const coords = {
              pageX: e.nativeEvent.pageX,
              pageY: e.nativeEvent.pageY,
            };
            onLongPressThread?.(item, coords);
            setInternalMenuState({ thread: item, anchorX: coords.pageX, anchorY: coords.pageY });
          }}
          onPress={() => {
            onClose();
            onOpenImChat(item);
          }}
          pressedBackgroundColor={colors.list.rowPressed}
          style={styles.row}
        >
          {index > 0 ? (
            <ArchitecturalDivider
              color={colors.list.hairline}
              insetLeft={FOLDED_ROW_DIVIDER_INSET_LEFT}
              insetRight={spacing[4]}
              style={styles.rowTopDivider}
            />
          ) : null}
          <View style={styles.avatarWrap}>
            {item.avatarUri ? (
              <View style={styles.avatarInner}>
                <SecureImage
                  space={item.space}
                  style={styles.avatarImage}
                  uri={item.avatarUri}
                />
                <View pointerEvents="none" style={styles.avatarPhotoInnerBorder} />
              </View>
            ) : (
              <View style={styles.avatarPlaceholder}>
                <CompanionAvatarPlaceholder
                  iconSize={22}
                  seed={item.roleCardId || item.id}
                  tone="paper"
                />
                <View pointerEvents="none" style={styles.avatarInnerStampFrame} />
              </View>
            )}
            {unreadCount > 0 ? (
              <DraggableBadge
                badgeColor={colors.list.terracotta}
                count={unreadCount}
                onDismiss={() => {
                  onMarkRead?.(item);
                }}
                textColor={colors.list.paperCanvas}
              />
            ) : null}
          </View>
          <View style={styles.contentWrap}>
            <View style={styles.topLine}>
              <Text numberOfLines={1} style={styles.titleText}>
                {item.title}
              </Text>
              {item.lastMessageAt ? (
                <Text style={styles.timeText}>
                  {formatWeChatTime(item.lastMessageAt)}
                </Text>
              ) : null}
            </View>
            <Text numberOfLines={1} style={styles.previewText}>
              {formattedPreview}
            </Text>
          </View>
        </EditorialPressableRow>
      );
    },
    [onClose, onLongPressThread, onMarkRead, onOpenImChat]
  );

  return (
    <Modal
      animationType="slide"
      hardwareAccelerated
      onRequestClose={onClose}
      statusBarTranslucent
      visible={visible}
    >
      <View style={[styles.container, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        {/* 顶部标题栏 */}
        <View style={styles.header}>
          <Pressable
            accessibilityLabel="返回"
            accessibilityRole="button"
            android_ripple={null}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            onPress={onClose}
            style={styles.backBtn}
          >
            <Ionicons color={colors.list.inkPrimary} name="chevron-back" size={24} />
          </Pressable>
          <Text style={styles.headerTitle}>折叠的会话</Text>
          <View style={styles.placeholder} />
        </View>

        <FlatList
          contentContainerStyle={styles.listContent}
          data={foldedThreads}
          keyExtractor={(item) => item.id}
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <Ionicons color={colors.list.inkMuted} name="folder-open-outline" size={48} />
              <Text style={styles.emptyText}>暂无折叠的会话</Text>
              <Text style={styles.emptySubtext}>在主列表长按会话可将其收入此处</Text>
            </View>
          }
          renderItem={renderItem}
        />

        {/* Modal 内部专属操作菜单：确保在当前 Window 最顶层无感呼出 */}
        <ImThreadContextMenu
          anchorX={internalMenuState?.anchorX ?? 0}
          anchorY={internalMenuState?.anchorY ?? 0}
          onClearHistory={(t) => {
            onClearHistory?.(t);
            setInternalMenuState(null);
          }}
          onClose={() => setInternalMenuState(null)}
          onHideFromList={(t) => {
            onHideFromList?.(t);
            setInternalMenuState(null);
          }}
          onToggleFold={(t) => {
            onToggleFold?.(t);
            setInternalMenuState(null);
          }}
          onTogglePin={(t) => {
            onTogglePin?.(t);
            setInternalMenuState(null);
          }}
          thread={internalMenuState?.thread ?? null}
          visible={Boolean(internalMenuState)}
        />
      </View>
    </Modal>
  );
});

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.list.paperCanvas,
  },
  header: {
    height: 50,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing[3],
    backgroundColor: colors.list.paperCanvas,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.list.hairline,
  },
  backBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontFamily: typography.family.sansMedium,
    fontSize: 17,
    fontWeight: '600',
    includeFontPadding: false,
    color: colors.list.inkPrimary,
  },
  placeholder: {
    width: 36,
  },
  listContent: {
    paddingVertical: spacing[1],
  },
  row: {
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
  contentWrap: {
    flex: 1,
    marginLeft: spacing[3],
    justifyContent: 'center',
  },
  topLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  titleText: {
    fontFamily: typography.family.sansMedium,
    fontSize: 16,
    fontWeight: '600',
    includeFontPadding: false,
    lineHeight: 22,
    color: colors.list.inkPrimary,
    flex: 1,
  },
  timeText: {
    fontFamily: typography.family.sans,
    fontVariant: ['tabular-nums'],
    fontSize: 11.5,
    includeFontPadding: false,
    lineHeight: 16,
    color: colors.list.inkMuted,
    marginLeft: spacing[2],
  },
  previewText: {
    fontFamily: typography.family.sans,
    fontSize: 14,
    includeFontPadding: false,
    lineHeight: 20,
    color: colors.list.inkSecondary,
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 100,
    gap: spacing[2],
  },
  emptyText: {
    fontFamily: typography.family.sansMedium,
    fontSize: 16,
    fontWeight: '600',
    includeFontPadding: false,
    color: colors.list.inkSecondary,
  },
  emptySubtext: {
    fontFamily: typography.family.sans,
    fontSize: 13,
    includeFontPadding: false,
    color: colors.list.inkMuted,
  },
  avatarWrap: {
    width: 44,
    height: 44,
    position: 'relative',
  },
  avatarInner: {
    width: 44,
    height: 44,
    borderRadius: radius.sm,
    overflow: 'hidden',
    position: 'relative',
  },
  avatarImage: {
    width: 44,
    height: 44,
    borderRadius: radius.sm,
  },
  avatarPhotoInnerBorder: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.list.hairline,
  },
  avatarPlaceholder: {
    width: 44,
    height: 44,
    borderRadius: radius.sm,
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
    borderRadius: Math.max(4, radius.sm - 3),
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
});
