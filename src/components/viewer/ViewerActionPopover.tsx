import { Ionicons } from '@expo/vector-icons';
import { memo, useEffect } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, spacing, typography } from '../../design/tokens';

const POPOVER_WIDTH = 220;
const POPOVER_SPRING = {
  damping: 22,
  stiffness: 340,
  mass: 0.72,
} as const;

export interface ViewerActionPopoverProps {
  visible: boolean;
  measuredBottomBarHeight: number;
  isSavingToAlbum: boolean;
  isDeletingImage: boolean;
  canSendToAi: boolean;
  canLightboxCompare: boolean;
  canTactileInspect?: boolean;
  canDelete: boolean;
  onSaveToAlbum: () => void;
  onOpenDetail: () => void;
  onSendToAi?: () => void;
  onOpenTactileArtifact?: () => void;
  onOpenLightboxCompare?: () => void;
  onOpenCurationSheet: () => void;
  onRequestDelete?: () => void;
  onClose: () => void;
}

/**
 * Compact darkroom popover menu anchored directly above the bottom-right `···` HUD button.
 * - Width 220dp, zero redundant favorite/cancel/title/subtitle bloat.
 * - Uses measured bottom HUD height with top safe-area clamping for portrait & landscape safety.
 */
export const ViewerActionPopover = memo(function ViewerActionPopover({
  visible,
  measuredBottomBarHeight,
  isSavingToAlbum,
  isDeletingImage,
  canSendToAi,
  canLightboxCompare,
  canTactileInspect,
  canDelete,
  onSaveToAlbum,
  onOpenDetail,
  onSendToAi,
  onOpenTactileArtifact,
  onOpenLightboxCompare,
  onOpenCurationSheet,
  onRequestDelete,
  onClose,
}: ViewerActionPopoverProps) {
  const insets = useSafeAreaInsets();
  const { height: screenHeight } = useWindowDimensions();
  const reducedMotion = useReducedMotion();

  const progress = useSharedValue(0);

  useEffect(() => {
    if (!visible) {
      progress.value = 0;
      return;
    }
    if (reducedMotion) {
      progress.value = 1;
    } else {
      progress.value = 0;
      progress.value = withSpring(1, POPOVER_SPRING);
    }
  }, [progress, reducedMotion, visible]);

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
  }));

  // Anchor scale visually toward bottom-right corner (`scale 0.92 -> 1`)
  const bubbleAnimStyle = useAnimatedStyle(() => {
    const t = progress.value;
    const sc = 0.92 + 0.08 * t;
    const shiftX = (1 - t) * 10;
    const shiftY = (1 - t) * 10;
    return {
      opacity: t,
      transform: [{ translateX: shiftX }, { translateY: shiftY }, { scale: sc }],
    };
  });

  if (!visible) {
    return null;
  }

  const anchorBottom =
    measuredBottomBarHeight > 0
      ? measuredBottomBarHeight + 8
      : Math.max(insets.bottom, 12) + 64;
  const anchorRight = Math.max(12, insets.right + 12);
  const topSafeLimit = insets.top + 12;
  const clampedBottom = Math.min(anchorBottom, Math.max(12, screenHeight - topSafeLimit - 160));
  const maxAvailableHeight = Math.max(150, screenHeight - topSafeLimit - clampedBottom);

  const runAndClose = (fn?: () => void) => {
    onClose();
    fn?.();
  };

  return (
    <View pointerEvents="box-none" style={styles.overlayRoot}>
      <Animated.View style={[styles.backdrop, backdropStyle]}>
        <Pressable
          accessibilityLabel="关闭图片操作菜单"
          accessibilityRole="button"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>

      <Animated.View
        style={[
          styles.popoverCard,
          {
            bottom: clampedBottom,
            right: anchorRight,
            maxHeight: maxAvailableHeight,
          },
          bubbleAnimStyle,
        ]}
      >
        <ScrollView bounces={false} showsVerticalScrollIndicator={false}>
          {/* Top 3-column quick icon strip: 保存 / 详情 / AI */}
          <View style={styles.quickRow}>
            <Pressable
              accessibilityLabel="保存相册"
              accessibilityRole="button"
              disabled={isSavingToAlbum}
              onPress={() => runAndClose(onSaveToAlbum)}
              style={({ pressed }) => [styles.quickCell, pressed && styles.pressed]}
            >
              {isSavingToAlbum ? (
                <ActivityIndicator color={colors.gallery.darkroomInk} size="small" />
              ) : (
                <Ionicons color={colors.gallery.darkroomInk} name="download-outline" size={18} />
              )}
              <Text numberOfLines={1} style={styles.quickLabel}>
                {isSavingToAlbum ? '保存中' : '保存'}
              </Text>
            </Pressable>

            <View style={styles.quickDividerV} />

            <Pressable
              accessibilityLabel="查看详情"
              accessibilityRole="button"
              onPress={() => runAndClose(onOpenDetail)}
              style={({ pressed }) => [styles.quickCell, pressed && styles.pressed]}
            >
              <Ionicons color={colors.gallery.darkroomInk} name="information-circle-outline" size={18} />
              <Text numberOfLines={1} style={styles.quickLabel}>
                详情
              </Text>
            </Pressable>

            {canSendToAi && onSendToAi ? (
              <>
                <View style={styles.quickDividerV} />
                <Pressable
                  accessibilityLabel="发送给 AI"
                  accessibilityRole="button"
                  onPress={() => runAndClose(onSendToAi)}
                  style={({ pressed }) => [styles.quickCell, pressed && styles.pressed]}
                >
                  <Ionicons
                    color={colors.gallery.darkroomInk}
                    name="chatbubble-ellipses-outline"
                    size={17}
                  />
                  <Text numberOfLines={1} style={styles.quickLabel}>
                    AI
                  </Text>
                </Pressable>
              </>
            ) : null}
          </View>

          <View style={styles.dividerH} />

          {/* Concise single-line list rows (44dp each) */}
          {canTactileInspect && onOpenTactileArtifact ? (
            <Pressable
              accessibilityLabel="实体把玩"
              accessibilityRole="button"
              onPress={() => runAndClose(onOpenTactileArtifact)}
              style={({ pressed }) => [styles.menuRow, pressed && styles.pressedRow]}
            >
              <Ionicons color={colors.gallery.darkroomInk} name="cube-outline" size={17} />
              <Text numberOfLines={1} style={styles.menuRowLabel}>
                实体把玩
              </Text>
            </Pressable>
          ) : null}

          {canLightboxCompare && onOpenLightboxCompare ? (
            <Pressable
              accessibilityLabel="灯箱对比"
              accessibilityRole="button"
              onPress={() => runAndClose(onOpenLightboxCompare)}
              style={({ pressed }) => [styles.menuRow, pressed && styles.pressedRow]}
            >
              <Ionicons color={colors.gallery.darkroomInk} name="contrast-outline" size={17} />
              <Text numberOfLines={1} style={styles.menuRowLabel}>
                灯箱对比
              </Text>
            </Pressable>
          ) : null}

          <Pressable
            accessibilityLabel="色板找同频"
            accessibilityRole="button"
            onPress={() => runAndClose(onOpenCurationSheet)}
            style={({ pressed }) => [styles.menuRow, pressed && styles.pressedRow]}
          >
            <Ionicons color={colors.gallery.darkroomInk} name="color-palette-outline" size={17} />
            <Text numberOfLines={1} style={styles.menuRowLabel}>
              色板找同频
            </Text>
          </Pressable>

          {canDelete && onRequestDelete ? (
            <>
              <View style={styles.dividerH} />
              <Pressable
                accessibilityLabel="移入回收站"
                accessibilityRole="button"
                disabled={isDeletingImage}
                onPress={() => runAndClose(onRequestDelete)}
                style={({ pressed }) => [styles.menuRow, pressed && styles.pressedRow]}
              >
                <Ionicons color="#F87171" name="trash-outline" size={17} />
                <Text numberOfLines={1} style={styles.dangerLabel}>
                  移入回收站
                </Text>
              </Pressable>
            </>
          ) : null}
        </ScrollView>
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  overlayRoot: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 24,
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.16)',
  },
  popoverCard: {
    backgroundColor: 'rgba(20, 20, 23, 0.96)',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    elevation: 14,
    overflow: 'hidden',
    position: 'absolute',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.42,
    shadowRadius: 20,
    width: POPOVER_WIDTH,
  },
  quickRow: {
    alignItems: 'center',
    flexDirection: 'row',
    height: 56,
  },
  quickCell: {
    alignItems: 'center',
    flex: 1,
    gap: 4,
    height: '100%',
    justifyContent: 'center',
    paddingHorizontal: spacing[1],
  },
  quickDividerV: {
    backgroundColor: 'rgba(255, 255, 255, 0.09)',
    height: 24,
    width: StyleSheet.hairlineWidth,
  },
  quickLabel: {
    ...typography.createControlLabelStyle(11),
    color: 'rgba(244, 244, 242, 0.86)',
  },
  dividerH: {
    backgroundColor: 'rgba(255, 255, 255, 0.09)',
    height: StyleSheet.hairlineWidth,
    width: '100%',
  },
  menuRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    height: 44,
    paddingHorizontal: 14,
  },
  menuRowLabel: {
    ...typography.createControlLabelStyle(13),
    color: colors.gallery.darkroomInk,
  },
  dangerLabel: {
    ...typography.createControlLabelStyle(13),
    color: '#F87171',
  },
  pressed: {
    opacity: 0.65,
  },
  pressedRow: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
});
