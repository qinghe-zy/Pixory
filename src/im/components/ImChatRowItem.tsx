import React, { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { PixorySpace } from '../../database';
import type { ImMessage } from '../types';
import { BubbleRegistry } from '../registry/bubbleRegistry';
import { useImTheme } from '../theme/ImThemeProvider';
import { formatWeChatTime } from '../utils/formatWeChatTime';

export interface ImChatRowItemProps {
  message: ImMessage;
  isLatestMessage: boolean;
  isHighlighted: boolean;
  shouldShowTime: boolean;
  verticalMargin: number;
  space: PixorySpace;
  companionAvatarUri?: string | null;
  companionName: string;
  userAvatarUri?: string | null;
  onPressBackground?: () => void;
  onLongPressMessage?: (message: ImMessage, pageX: number, pageY: number) => void;
  onPressMessage?: (message: ImMessage) => void;
  onRetryMessage?: (message: ImMessage) => void;
  onNudge?: () => void;
  onNudgeSelf?: () => void;
  onOpenDiary?: (diaryId?: string) => void;
  onOpenSandbox?: (target: { code: string; language?: string; title?: string }) => void;
  onOpenDocument?: (target: { uri?: string; title?: string; content?: string | Uint8Array; mode?: 'clean' | 'diff' }) => void;
}

export const ImChatRowItem = memo(function ImChatRowItem({
  message,
  isLatestMessage,
  isHighlighted,
  shouldShowTime,
  verticalMargin,
  space,
  companionAvatarUri,
  companionName,
  userAvatarUri,
  onPressBackground,
  onLongPressMessage,
  onPressMessage,
  onRetryMessage,
  onNudge,
  onNudgeSelf,
  onOpenDiary,
  onOpenSandbox,
  onOpenDocument,
}: ImChatRowItemProps) {
  const theme = useImTheme();
  const Renderer = BubbleRegistry.get(message.type || 'text');

  return (
    <Pressable
      onPress={onPressBackground}
      style={[{ marginTop: verticalMargin }, isHighlighted && styles.highlightWrap]}
    >
      {shouldShowTime ? (
        <View style={styles.timeTagWrap}>
          <View
            style={[
              styles.timeTagPill,
              {
                backgroundColor: theme.colors.systemNoticeBackground,
                borderRadius: theme.radii.systemNoticeRadius,
              },
            ]}
          >
            <Text
              style={[
                styles.timeTagText,
                {
                  color: theme.colors.systemNoticeText,
                  fontSize: theme.typography.timeFontSize,
                },
              ]}
            >
              {formatWeChatTime(message.createdAt, 'chat')}
            </Text>
          </View>
        </View>
      ) : null}
      <Renderer
        companionAvatarUri={companionAvatarUri}
        companionName={companionName}
        isLatestMessage={isLatestMessage}
        message={message}
        onLongPressMessage={onLongPressMessage}
        onNudge={onNudge}
        onNudgeSelf={onNudgeSelf}
        onOpenDiary={onOpenDiary}
        onOpenDocument={onOpenDocument}
        onOpenSandbox={onOpenSandbox}
        onPressMessage={onPressMessage}
        onRetryMessage={onRetryMessage}
        space={space}
        userAvatarUri={userAvatarUri}
      />
    </Pressable>
  );
});

const styles = StyleSheet.create({
  highlightWrap: {
    backgroundColor: 'rgba(254, 240, 138, 0.35)',
    borderRadius: 12,
    paddingVertical: 2,
  },
  timeTagWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
  },
  timeTagPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  timeTagText: {
    fontWeight: '400',
  },
});
