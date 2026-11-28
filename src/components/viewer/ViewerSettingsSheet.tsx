import { Ionicons } from '@expo/vector-icons';
import { memo, useEffect, useRef } from 'react';
import { Animated as RNAnimated, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, {
  FadeIn,
  FadeInDown,
  FadeInRight,
  FadeOut,
  FadeOutDown,
  FadeOutRight,
  useReducedMotion,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, metrics, radius, rhythm, spacing, typography } from '../../design/tokens';
import type { ImageFitMode, ImageReaderMode } from '../../services/mediaExperiencePreferences';

export interface ViewerSettingsSheetProps {
  visible: boolean;
  effectiveLandscape: boolean;
  readerMode: ImageReaderMode;
  fitMode: ImageFitMode;
  showFilmstrip: boolean;
  tapEdgeToPage: boolean;
  canReverseOrder: boolean;
  onChangeOrientation: (landscape: boolean) => void;
  onChangeReaderMode: (mode: ImageReaderMode) => void;
  onChangeFitMode: (mode: ImageFitMode) => void;
  onToggleFilmstrip: (next: boolean) => void;
  onToggleTapEdgeToPage: (next: boolean) => void;
  onReverseOrder: () => void;
  onClose: () => void;
}

function DarkSwitch({
  value,
  onValueChange,
  accessibilityLabel,
  reducedMotion,
}: {
  value: boolean;
  onValueChange: (next: boolean) => void;
  accessibilityLabel: string;
  reducedMotion: boolean;
}) {
  const anim = useRef(new RNAnimated.Value(value ? 1 : 0)).current;

  useEffect(() => {
    if (reducedMotion) {
      anim.setValue(value ? 1 : 0);
      return;
    }
    RNAnimated.timing(anim, {
      toValue: value ? 1 : 0,
      duration: 180,
      useNativeDriver: false,
    }).start();
  }, [anim, reducedMotion, value]);

  const trackColor = anim.interpolate({
    inputRange: [0, 1],
    outputRange: ['rgba(255, 255, 255, 0.2)', colors.text.inverse],
  });
  const thumbColor = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [colors.text.inverse, colors.text.heading],
  });
  const thumbX = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [2, 22],
  });

  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      hitSlop={8}
      onPress={() => onValueChange(!value)}
    >
      <RNAnimated.View style={[styles.switchTrack, { backgroundColor: trackColor }]}>
        <RNAnimated.View
          style={[
            styles.switchThumb,
            { backgroundColor: thumbColor, transform: [{ translateX: thumbX }] },
          ]}
        />
      </RNAnimated.View>
    </Pressable>
  );
}

/**
 * Bottom Obsidian Settings Drawer (adapts to right side-drawer in landscape):
 * - High-contrast `#FFFFFF / #111827` active pills with >= 44dp touch ergonomics and A11y states.
 */
export const ViewerSettingsSheet = memo(function ViewerSettingsSheet({
  visible,
  effectiveLandscape,
  readerMode,
  fitMode,
  showFilmstrip,
  tapEdgeToPage,
  canReverseOrder,
  onChangeOrientation,
  onChangeReaderMode,
  onChangeFitMode,
  onToggleFilmstrip,
  onToggleTapEdgeToPage,
  onReverseOrder,
  onClose,
}: ViewerSettingsSheetProps) {
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();

  if (!visible) {
    return null;
  }

  const sheetEntering = reducedMotion
    ? undefined
    : effectiveLandscape
      ? FadeInRight.duration(180)
      : FadeInDown.duration(180);
  const sheetExiting = reducedMotion
    ? undefined
    : effectiveLandscape
      ? FadeOutRight.duration(140)
      : FadeOutDown.duration(140);

  return (
    <View style={[styles.overlayRoot, effectiveLandscape && styles.overlayRootLandscape]}>
      <Animated.View
        entering={reducedMotion ? undefined : FadeIn.duration(140)}
        exiting={reducedMotion ? undefined : FadeOut.duration(120)}
        style={styles.backdrop}
      >
        <Pressable
          accessibilityLabel="关闭阅读设置"
          accessibilityRole="button"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>

      <Animated.View
        entering={sheetEntering}
        exiting={sheetExiting}
        style={[
          styles.sheet,
          effectiveLandscape ? styles.sheetLandscape : styles.sheetPortrait,
          {
            paddingBottom: Math.max(insets.bottom + spacing[4], spacing[5]),
            paddingLeft: effectiveLandscape ? spacing[4] : Math.max(spacing[4], insets.left + spacing[3]),
            paddingRight: Math.max(spacing[4], insets.right + spacing[3]),
            paddingTop: effectiveLandscape ? Math.max(spacing[3], insets.top + spacing[2]) : spacing[2],
          },
        ]}
      >
        {!effectiveLandscape ? <View style={styles.handleBar} /> : null}

        <View style={styles.headerRow}>
          <Text style={styles.title}>阅读设置</Text>
          <Pressable
            accessibilityLabel="关闭阅读设置"
            accessibilityRole="button"
            hitSlop={10}
            onPress={onClose}
            style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
          >
            <Ionicons color="rgba(255,255,255,0.82)" name="close" size={18} />
          </Pressable>
        </View>

        <ScrollView
          bounces={false}
          contentContainerStyle={styles.scrollBody}
          showsVerticalScrollIndicator={false}
        >
          {/* Orientation */}
          <View style={styles.group}>
            <Text style={styles.label}>屏幕方向</Text>
            <View style={styles.pillRow}>
              {[
                { key: false, label: '竖屏' },
                { key: true, label: '横屏' },
              ].map((option) => {
                const active = effectiveLandscape === option.key;
                return (
                  <Pressable
                    key={option.label}
                    accessibilityLabel={`屏幕方向：${option.label}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
                    onPress={() => onChangeOrientation(option.key)}
                    style={({ pressed }) => [
                      styles.pill,
                      active && styles.pillActive,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={[styles.pillText, active && styles.pillTextActive]}>
                      {option.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Reading Mode */}
          <View style={styles.group}>
            <Text style={styles.label}>阅读模式</Text>
            <View style={styles.pillRow}>
              {[
                { key: 'horizontal-ltr' as const, label: '横向' },
                { key: 'horizontal-rtl' as const, label: 'RTL' },
                { key: 'vertical-continuous' as const, label: '纵向连续' },
              ].map((option) => {
                const active = readerMode === option.key;
                return (
                  <Pressable
                    key={option.key}
                    accessibilityLabel={`阅读模式：${option.label}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
                    onPress={() => onChangeReaderMode(option.key)}
                    style={({ pressed }) => [
                      styles.pill,
                      active && styles.pillActive,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={[styles.pillText, active && styles.pillTextActive]}>
                      {option.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Fit Mode */}
          <View style={styles.group}>
            <Text style={styles.label}>适配模式</Text>
            <View style={styles.pillRow}>
              {[
                { key: 'contain' as const, label: '完整' },
                { key: 'width' as const, label: '填宽' },
                { key: 'original' as const, label: '原始 1:1' },
              ].map((option) => {
                const active = fitMode === option.key;
                return (
                  <Pressable
                    key={option.key}
                    accessibilityLabel={`适配模式：${option.label}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
                    onPress={() => onChangeFitMode(option.key)}
                    style={({ pressed }) => [
                      styles.pill,
                      active && styles.pillActive,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={[styles.pillText, active && styles.pillTextActive]}>
                      {option.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={styles.divider} />

          {/* Filmstrip Toggle */}
          <View style={styles.switchRow}>
            <View style={styles.switchCopy}>
              <Text style={styles.switchText}>底部缩略图胶片条</Text>
              <Text style={styles.switchSub}>呼出控制栏时在底部显示矩形接触印相条</Text>
            </View>
            <DarkSwitch
              accessibilityLabel="底部缩略图胶片条"
              onValueChange={onToggleFilmstrip}
              reducedMotion={reducedMotion}
              value={showFilmstrip}
            />
          </View>

          {/* Edge Tap-to-Page Toggle */}
          <View style={styles.switchRow}>
            <View style={styles.switchCopy}>
              <Text style={styles.switchText}>点击左右边缘翻页</Text>
              <Text style={styles.switchSub}>开启后轻触画面左右 34% 区域快速翻页</Text>
            </View>
            <DarkSwitch
              accessibilityLabel="点击左右边缘翻页"
              onValueChange={onToggleTapEdgeToPage}
              reducedMotion={reducedMotion}
              value={tapEdgeToPage}
            />
          </View>

          {/* Reverse Order */}
          {canReverseOrder ? (
            <Pressable
              accessibilityLabel="逆序浏览当前序列"
              accessibilityRole="button"
              onPress={() => {
                onReverseOrder();
                onClose();
              }}
              style={({ pressed }) => [styles.actionRow, pressed && styles.pressed]}
            >
              <View style={styles.actionRowLeft}>
                <Ionicons color="rgba(255,255,255,0.86)" name="swap-horizontal" size={18} />
                <Text style={styles.switchText}>逆序当前浏览序列</Text>
              </View>
              <Ionicons color="rgba(255,255,255,0.56)" name="chevron-forward" size={16} />
            </Pressable>
          ) : null}
        </ScrollView>
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  overlayRoot: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'flex-end',
    zIndex: 18,
  },
  overlayRootLandscape: {
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.48)',
  },
  sheet: {
    backgroundColor: 'rgba(18, 20, 26, 0.96)',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: StyleSheet.hairlineWidth,
  },
  sheetPortrait: {
    borderBottomWidth: 0,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    maxHeight: '76%',
    width: '100%',
  },
  sheetLandscape: {
    borderBottomLeftRadius: radius.xl,
    borderRightWidth: 0,
    borderTopLeftRadius: radius.xl,
    maxHeight: '94%',
    maxWidth: '100%',
    width: 360,
  },
  handleBar: {
    alignSelf: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.28)',
    borderRadius: radius.pill,
    height: 4,
    marginBottom: spacing[2],
    width: 38,
  },
  headerRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: spacing[3],
  },
  title: {
    ...typography.textStyles.body,
    color: colors.text.inverse,
    fontWeight: '700',
  },
  closeBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: radius.pill,
    height: 32,
    justifyContent: 'center',
    width: 32,
  },
  scrollBody: {
    gap: rhythm.listCardGap,
  },
  group: {
    gap: spacing[2],
  },
  label: {
    ...typography.textStyles.micro,
    color: 'rgba(255, 255, 255, 0.68)',
    fontWeight: '600',
  },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[2],
  },
  pill: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
    minHeight: 40,
    minWidth: 74,
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[1.5],
  },
  pillActive: {
    backgroundColor: colors.text.inverse,
    borderColor: colors.text.inverse,
  },
  pillText: {
    ...typography.textStyles.caption,
    color: 'rgba(255, 255, 255, 0.84)',
    fontWeight: '600',
  },
  pillTextActive: {
    color: colors.text.heading,
    fontWeight: '700',
  },
  divider: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    height: StyleSheet.hairlineWidth,
    marginVertical: spacing[1],
  },
  switchRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[3],
    justifyContent: 'space-between',
    minHeight: metrics.minTouchSize,
  },
  switchCopy: {
    flex: 1,
    gap: 2,
  },
  switchText: {
    ...typography.textStyles.caption,
    color: colors.text.inverse,
    fontWeight: '500',
  },
  switchSub: {
    ...typography.textStyles.micro,
    color: 'rgba(255, 255, 255, 0.64)',
  },
  switchTrack: {
    borderRadius: radius.pill,
    height: 26,
    justifyContent: 'center',
    width: 46,
  },
  switchThumb: {
    borderRadius: radius.pill,
    height: 22,
    width: 22,
  },
  actionRow: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: metrics.minTouchSize,
    paddingHorizontal: spacing[3],
  },
  actionRowLeft: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
  },
  pressed: {
    opacity: 0.72,
  },
});
