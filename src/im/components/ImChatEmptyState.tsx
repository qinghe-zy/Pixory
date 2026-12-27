import React, { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { PixorySpace } from '../../database';
import { useImTheme } from '../theme/ImThemeProvider';
import { CompanionAvatarPlaceholder } from '../../components/common/CompanionAvatarPlaceholder';
import { SecureImage } from '../../components/SecureImage';

const DEFAULT_ICEBREAK_PROMPTS = [
  '今天过得怎么样呀？',
  '你刚才在忙什么呢？',
  '翻到一张好看的照片分享给你~',
];

export interface ImChatEmptyStateProps {
  isInitialLoading: boolean;
  space: PixorySpace;
  companionAvatarUri?: string | null;
  companionName: string;
  onPressBackground?: () => void;
  onQuickIcebreak?: (text: string) => void;
}

export const ImChatEmptyState = memo(function ImChatEmptyState({
  isInitialLoading,
  space,
  companionAvatarUri,
  companionName,
  onPressBackground,
  onQuickIcebreak,
}: ImChatEmptyStateProps) {
  const theme = useImTheme();

  if (isInitialLoading) {
    return (
      <View style={styles.skeletonContainer}>
        <View style={[styles.skeletonBubbleRow, { alignSelf: 'flex-start' }]}>
          <View style={[styles.skeletonAvatar, { borderRadius: theme.radii.avatarRadius }]} />
          <View style={[styles.skeletonBubble, { width: 140, borderRadius: theme.radii.bubbleRadius }]} />
        </View>
        <View style={[styles.skeletonBubbleRow, { alignSelf: 'flex-end', flexDirection: 'row-reverse' }]}>
          <View style={[styles.skeletonAvatar, { borderRadius: theme.radii.avatarRadius }]} />
          <View style={[styles.skeletonBubble, { width: 180, borderRadius: theme.radii.bubbleRadius, backgroundColor: '#D4EAD1' }]} />
        </View>
        <View style={[styles.skeletonBubbleRow, { alignSelf: 'flex-start' }]}>
          <View style={[styles.skeletonAvatar, { borderRadius: theme.radii.avatarRadius }]} />
          <View style={[styles.skeletonBubble, { width: 110, borderRadius: theme.radii.bubbleRadius }]} />
        </View>
      </View>
    );
  }

  return (
    <Pressable onPress={onPressBackground} style={styles.icebreakCardWrap}>
      <View style={styles.icebreakCard}>
        <View style={[styles.icebreakAvatarBox, { borderRadius: 28 }]}>
          {companionAvatarUri ? (
            <SecureImage space={space} style={styles.icebreakAvatarImg} uri={companionAvatarUri} />
          ) : (
            <CompanionAvatarPlaceholder
              iconSize={28}
              seed={companionName}
              tone="emerald"
            />
          )}
        </View>
        <Text style={styles.icebreakTitle}>与 {companionName} 的新旅程</Text>
        <Text style={styles.icebreakSubtitle}>彼此的专属陪伴已就绪，挑一个话题开启今天的对话吧</Text>

        <View style={styles.icebreakPromptsWrap}>
          {DEFAULT_ICEBREAK_PROMPTS.map((prompt) => (
            <Pressable
              accessibilityLabel={`快捷发送：${prompt}`}
              accessibilityRole="button"
              key={prompt}
              onPress={() => onQuickIcebreak?.(prompt)}
              style={({ pressed }) => [styles.promptChip, pressed && styles.promptChipPressed]}
            >
              <Ionicons color="#5B9CF6" name="chatbubble-ellipses-outline" size={13} style={{ marginRight: 6 }} />
              <Text numberOfLines={1} style={styles.promptChipText}>{prompt}</Text>
            </Pressable>
          ))}
        </View>
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  skeletonContainer: {
    paddingHorizontal: 16,
    paddingTop: 40,
    gap: 18,
  },
  skeletonBubbleRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 10,
  },
  skeletonAvatar: {
    width: 32,
    height: 32,
    backgroundColor: '#E0E3E8',
  },
  skeletonBubble: {
    height: 38,
    backgroundColor: '#E8EBF0',
  },
  icebreakCardWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 30,
  },
  icebreakCard: {
    width: '100%',
    maxWidth: 320,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 20,
    alignItems: 'center',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 14,
    elevation: 3,
  },
  icebreakAvatarBox: {
    width: 56,
    height: 56,
    overflow: 'hidden',
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  icebreakAvatarImg: {
    width: 56,
    height: 56,
  },
  icebreakAvatarFallback: {
    width: 56,
    height: 56,
    backgroundColor: '#006948',
    alignItems: 'center',
    justifyContent: 'center',
  },
  icebreakAvatarText: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '700',
  },
  icebreakTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#1C1C1E',
    marginBottom: 4,
  },
  icebreakSubtitle: {
    fontSize: 12,
    color: '#6B7280',
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 16,
    paddingHorizontal: 8,
  },
  icebreakPromptsWrap: {
    width: '100%',
    gap: 8,
  },
  promptChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#E2E8F0',
  },
  promptChipPressed: {
    backgroundColor: '#EBF4FE',
    borderColor: '#5B9CF6',
  },
  promptChipText: {
    fontSize: 13,
    color: '#1C1C1E',
    fontWeight: '500',
    flex: 1,
  },
});
