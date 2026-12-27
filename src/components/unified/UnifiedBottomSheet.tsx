/**
 * 统一底部弹层基座（UnifiedBottomSheet）
 *
 * 严格遵循 Pixory Design Tokens（无标语、无多余装饰）：
 * - 统一遮罩、圆角、44dp 关闭热区、顶部拖拽指示条与可选底部固定操作栏；
 * - 供插件管理抽屉、引用详情弹窗等全功能共用。
 */
import React, { memo, useEffect } from 'react';
import {
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ViewStyle,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { GestureDetector, ScrollView } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { InWindowModal as Modal } from '../InWindowModal';
import { useTwoStageSheet } from '../../hooks/useTwoStageSheet';
import {
  colors,
  metrics,
  radius,
  rhythm,
  shadows,
  spacing,
  typography,
} from '../../design/tokens';

export interface UnifiedBottomSheetProps {
  visible: boolean;
  title: string;
  titleAlign?: 'left' | 'center';
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  headerRight?: React.ReactNode;
  maxHeightRatio?: number;
  twoStage?: boolean;
  contentContainerStyle?: ViewStyle;
}

function UnifiedBottomSheetComponent({
  visible,
  title,
  titleAlign = 'left',
  onClose,
  children,
  footer,
  headerRight,
  maxHeightRatio = 0.86,
  twoStage = true,
  contentContainerStyle,
}: UnifiedBottomSheetProps) {
  const insets = useSafeAreaInsets();
  const { height: screenHeight } = useWindowDimensions();
  const availableHeight = Math.max(300, screenHeight - insets.top - insets.bottom);
  const resolvedMaxHeight = Math.round(
    availableHeight * Math.min(0.92, Math.max(0.35, maxHeightRatio)),
  );
  const collapsedHeight = Math.min(
    resolvedMaxHeight,
    Math.max(280, Math.round(availableHeight * 0.56)),
  );
  const stage = useTwoStageSheet({
    visible,
    collapsedHeight,
    expandedHeight: resolvedMaxHeight,
    enabled: twoStage && resolvedMaxHeight - collapsedHeight >= 48,
    onClose,
  });
  const { expand: expandSheet } = stage;

  // Auto-expand sheet when soft keyboard opens so embedded TextInputs always have full room
  useEffect(() => {
    if (!visible) return undefined;
    const sub = Keyboard.addListener('keyboardDidShow', () => {
      expandSheet();
    });
    return () => sub.remove();
  }, [expandSheet, visible]);

  // react-native-keyboard-controller 的 height.value 在键盘弹起时为负值 (0 -> -320)
  // 底部留白必须使用绝对值 Math.abs(height.value)，配合 Math.max 杜绝三键导航栏白缝与避让失效
  const { height: keyboardHeight } = useReanimatedKeyboardAnimation();
  const animatedSheetStyle = useAnimatedStyle(() => {
    const currentKeyboardHeight = Math.abs(keyboardHeight.value);
    return {
      paddingBottom: Math.max(currentKeyboardHeight, insets.bottom, spacing[4]),
    };
  });

  return (
    <Modal
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent
      transparent
      visible={visible}
    >
      <View style={styles.backdrop}>
        <Pressable
          accessibilityLabel="关闭面板"
          accessibilityRole="button"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <Animated.View
          style={[
            styles.sheet,
            stage.sheetAnimatedStyle,
            animatedSheetStyle,
          ]}
        >
          <GestureDetector gesture={stage.headerPanGesture}>
            <View>
              {/* 顶部物理抓手条尺寸 token 无对应条目，采用轻量固定 36x4 视觉提示条 */}
              <Pressable
                accessibilityLabel={stage.isExpanded ? '收起至半屏' : '展开面板'}
                accessibilityRole="button"
                hitSlop={8}
                onPress={stage.toggleDetent}
                style={styles.handleWrap}
              >
                <View style={styles.handleBar} />
              </Pressable>

              <View style={styles.header}>
                {titleAlign === 'center' && !headerRight ? (
                  <View style={styles.centerLeadSpacer} />
                ) : null}
                <Text
                  numberOfLines={1}
                  style={[styles.title, titleAlign === 'center' && styles.titleCentered]}
                >
                  {title}
                </Text>
                <View style={styles.headerActions}>
                  {headerRight}
                  <Pressable
                    accessibilityLabel="关闭"
                    accessibilityRole="button"
                    hitSlop={spacing[2]}
                    onPress={onClose}
                    style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
                  >
                    <Ionicons color={colors.text.secondary} name="close" size={metrics.iconSizeMd} />
                  </Pressable>
                </View>
              </View>
            </View>
          </GestureDetector>

          <GestureDetector gesture={stage.bodyPanGesture}>
            <View
              onLayout={(e) => stage.onScrollViewportLayout(e.nativeEvent.layout.height)}
              style={styles.scrollStage}
            >
              <ScrollView
                bounces={false}
                contentContainerStyle={[styles.scrollContent, contentContainerStyle]}
                keyboardShouldPersistTaps="handled"
                onContentSizeChange={stage.onScrollContentSizeChange}
                scrollEnabled={stage.scrollEnabled}
                showsVerticalScrollIndicator={false}
              >
                {children}
              </ScrollView>
              {stage.showPeekFade ? (
                <LinearGradient
                  colors={['rgba(255, 255, 255, 0)', colors.background.surface]}
                  pointerEvents="none"
                  style={styles.peekFade}
                />
              ) : null}
            </View>
          </GestureDetector>

          {footer ? <View style={styles.footer}>{footer}</View> : null}
        </Animated.View>
      </View>
    </Modal>
  );
}

export const UnifiedBottomSheet = memo(UnifiedBottomSheetComponent);

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: colors.overlay.scrim,
  },
  sheet: {
    backgroundColor: colors.background.surface,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border.default,
    flexShrink: 1,
    ...shadows.md,
  },
  handleWrap: {
    alignItems: 'center',
    paddingTop: spacing[2],
    paddingBottom: spacing[1],
  },
  handleBar: {
    width: 36, // 标准底部抽屉拖拽指示条固定宽度
    height: 4, // 标准底部抽屉拖拽指示条固定高度
    borderRadius: radius.pill,
    backgroundColor: colors.border.strong,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: spacing[5],
    paddingRight: spacing[3],
    paddingVertical: spacing[2],
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border.divider,
    gap: rhythm.inlineGap,
  },
  title: {
    ...typography.textStyles.sectionTitle,
    color: colors.text.heading,
    flex: 1,
  },
  titleCentered: {
    textAlign: 'center',
  },
  centerLeadSpacer: {
    width: metrics.minTouchSize - spacing[2],
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rhythm.microGap,
  },
  closeBtn: {
    minWidth: metrics.minTouchSize,
    minHeight: metrics.minTouchSize,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
  },
  scrollStage: {
    flexShrink: 1,
    position: 'relative',
  },
  peekFade: {
    bottom: 0,
    height: 26,
    left: 0,
    position: 'absolute',
    right: 0,
    zIndex: 3,
  },
  scrollContent: {
    paddingHorizontal: spacing[5],
    paddingVertical: spacing[4],
    gap: rhythm.listCardGap,
  },
  footer: {
    paddingHorizontal: spacing[5],
    paddingTop: spacing[3],
    paddingBottom: spacing[2],
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border.divider,
  },
  pressed: {
    opacity: 0.72,
  },
});
