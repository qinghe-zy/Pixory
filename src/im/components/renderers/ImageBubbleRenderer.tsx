import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useImTheme } from '../../theme/ImThemeProvider';
import type { BubbleRendererProps } from '../../registry/bubbleRegistry';
import { useProportionalImageDimensions } from '../../../components/ProportionalSecureImage';
import { CompanionAvatarPlaceholder } from '../../../components/common/CompanionAvatarPlaceholder';
import { SecureImage } from '../../../components/SecureImage';

const IM_IMAGE_BOUNDS = {
  fallbackHeight: 135,
  fallbackWidth: 180,
  maxAspectRatio: 2.2,
  maxHeight: 280,
  maxWidth: 220,
  minAspectRatio: 0.45,
  minHeight: 84,
  minWidth: 96,
} as const;

/**
 * 微信级原生图片消息渲染器 (Authentic WeChat Image Bubble)
 */
export function ImageBubbleRenderer({
  message,
  companionAvatarUri,
  companionName = '角色',
  userAvatarUri,
  onLongPressMessage,
  onPressMessage,
  onRetryMessage,
  onNudge,
  onNudgeSelf,
  space = 'normal',
}: BubbleRendererProps) {
  const theme = useImTheme();
  const isUser = message.role === 'user';
  const imageUri = message.imageUri;
  const { dimensions, handleImageLoad } = useProportionalImageDimensions(imageUri, IM_IMAGE_BOUNDS);
  const lastAvatarTapRef = React.useRef(0);

  const handleAvatarPress = () => {
    const now = Date.now();
    if (now - lastAvatarTapRef.current < 320) {
      if (isUser) {
        onNudgeSelf?.();
      } else {
        onNudge?.();
      }
      lastAvatarTapRef.current = 0;
    } else {
      lastAvatarTapRef.current = now;
    }
  };

  const handleLongPress = (event: any) => {
    if (onLongPressMessage) {
      const { pageX, pageY } = event.nativeEvent;
      onLongPressMessage(message, pageX, pageY);
    }
  };

  return (
    <View style={[styles.rowWrap, { flexDirection: isUser ? 'row-reverse' : 'row', marginHorizontal: 12 }]}>
      {/* 头像 */}
      <View style={[styles.avatarContainer, { width: theme.metrics.avatarSize, height: theme.metrics.avatarSize, borderRadius: theme.radii.avatarRadius }]}>
        {isUser ? (
          <Pressable onPress={handleAvatarPress} style={styles.avatarPressable}>
            {userAvatarUri ? (
              <SecureImage space={space} style={[styles.avatarImage, { borderRadius: theme.radii.avatarRadius }]} uri={userAvatarUri} />
            ) : (
              <CompanionAvatarPlaceholder
                iconSize={18}
                kind="user"
                style={{ borderRadius: theme.radii.avatarRadius }}
                tone="slate"
              />
            )}
          </Pressable>
        ) : (
          <Pressable onPress={handleAvatarPress} style={styles.avatarPressable}>
            {companionAvatarUri ? (
              <SecureImage space={space} style={[styles.avatarImage, { borderRadius: theme.radii.avatarRadius }]} uri={companionAvatarUri} />
            ) : (
              <CompanionAvatarPlaceholder
                iconSize={20}
                seed={companionName}
                style={{ borderRadius: theme.radii.avatarRadius }}
                tone="emerald"
              />
            )}
          </Pressable>
        )}
      </View>

      {/* 图片实体包裹区 */}
      <View style={[styles.imageWrap, { marginLeft: isUser ? 0 : theme.metrics.avatarToBubbleGap, marginRight: isUser ? theme.metrics.avatarToBubbleGap : 0 }]}>
        <Pressable
          delayLongPress={260}
          onLongPress={handleLongPress}
          onPress={() => onPressMessage?.(message)}
          style={({ pressed }) => [
            styles.imageCard,
            {
              borderRadius: theme.radii.bubbleRadius,
              height: dimensions.height,
              width: dimensions.width,
            },
            pressed && styles.pressed,
          ]}
        >
          {imageUri ? (
            <SecureImage
              contentFit="cover"
              onLoad={handleImageLoad}
              space={space}
              style={[styles.contentImage, { borderRadius: theme.radii.bubbleRadius }]}
              uri={imageUri}
            />
          ) : (
            <View style={styles.fallbackBox}>
              <Text style={styles.fallbackText}>[图片已失效]</Text>
            </View>
          )}

          {Boolean(message.boundIpName) && (
            <View style={styles.ipBadge}>
              <Text numberOfLines={1} style={styles.ipBadgeText}>
                {message.boundIpName}
              </Text>
            </View>
          )}
        </Pressable>
      </View>

      {/* 失败重发入口 */}
      {message.status === 'failed' && (
        <Pressable
          hitSlop={8}
          onPress={() => onRetryMessage?.(message)}
          style={{ justifyContent: 'center', alignSelf: 'center', marginHorizontal: 6 }}
        >
          <Ionicons color="#EF4444" name="alert-circle" size={20} />
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  rowWrap: { alignItems: 'flex-start' },
  avatarContainer: {
    overflow: 'hidden',
    backgroundColor: '#D1D5DB',
    justifyContent: 'center',
    alignItems: 'center',
    elevation: 1,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
  },
  avatarPressable: { width: '100%', height: '100%' },
  avatarImage: { width: '100%', height: '100%', resizeMode: 'cover' },
  userDefaultAvatar: { width: '100%', height: '100%', backgroundColor: '#4B6B94', justifyContent: 'center', alignItems: 'center' },
  userDefaultAvatarText: { color: '#FFFFFF', fontSize: 13, fontWeight: '600' },
  companionDefaultAvatar: { width: '100%', height: '100%', backgroundColor: '#006948', justifyContent: 'center', alignItems: 'center' },
  companionDefaultAvatarText: { color: '#FFFFFF', fontSize: 13, fontWeight: '600' },
  imageWrap: { position: 'relative', overflow: 'hidden' },
  imageCard: {
    backgroundColor: '#E5E7EB',
    overflow: 'hidden',
    position: 'relative',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(0, 0, 0, 0.08)',
  },
  contentImage: { width: '100%', height: '100%' },
  pressed: { opacity: 0.88 },
  fallbackBox: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#E5E7EB' },
  fallbackText: { color: '#9CA3AF', fontSize: 12 },
  ipBadge: { position: 'absolute', bottom: 6, left: 6, backgroundColor: 'rgba(0,0,0,0.6)', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 },
  ipBadgeText: { color: '#FFFFFF', fontSize: 10, fontWeight: '600' },
});
