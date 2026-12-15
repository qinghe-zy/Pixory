import { Ionicons } from '@expo/vector-icons';
import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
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

import { colors, spacing, typography } from '../../design/tokens';
import type { ImageFitMode, ImageReaderMode } from '../../services/mediaExperiencePreferences';

export interface ViewerSettingsSheetProps {
  visible: boolean;
  effectiveLandscape: boolean;
  readerMode: ImageReaderMode;
  fitMode: ImageFitMode;
  showFilmstrip: boolean;
  backlitSlideGlow: boolean;
  tapEdgeToPage: boolean;
  canReverseOrder: boolean;
  isOrderReversed?: boolean;
  canStartExhibition?: boolean;
  onChangeOrientation: (landscape: boolean) => void;
  onChangeReaderMode: (mode: ImageReaderMode) => void;
  onChangeFitMode: (mode: ImageFitMode) => void;
  onToggleFilmstrip: (next: boolean) => void;
  onToggleBacklitSlideGlow: (next: boolean) => void;
  onToggleTapEdgeToPage: (next: boolean) => void;
  onReverseOrder: () => void;
  onStartExhibition?: () => void;
  onClose: () => void;
}

/**
 * Compact Floating Darkroom Settings Card (<= 38% screen height, zero scrolling):
 * - 3 inline segmented rows (label 44dp + 34dp pill rail).
 * - 2x2 compact state capsule grid (40dp tiles, zero technical subtitles).
 * - Preserves live preview of the artwork above while toggling backlit glow or fit mode.
 */
export const ViewerSettingsSheet = memo(function ViewerSettingsSheet({
  visible,
  effectiveLandscape,
  readerMode,
  fitMode,
  showFilmstrip,
  backlitSlideGlow,
  tapEdgeToPage,
  canReverseOrder,
  isOrderReversed = false,
  canStartExhibition = false,
  onChangeOrientation,
  onChangeReaderMode,
  onChangeFitMode,
  onToggleFilmstrip,
  onToggleBacklitSlideGlow,
  onToggleTapEdgeToPage,
  onReverseOrder,
  onStartExhibition,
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
      ? FadeInRight.duration(170)
      : FadeInDown.duration(170);
  const sheetExiting = reducedMotion
    ? undefined
    : effectiveLandscape
      ? FadeOutRight.duration(130)
      : FadeOutDown.duration(130);

  return (
    <View style={[styles.overlayRoot, effectiveLandscape && styles.overlayRootLandscape]}>
      <Animated.View
        entering={reducedMotion ? undefined : FadeIn.duration(130)}
        exiting={reducedMotion ? undefined : FadeOut.duration(110)}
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
          styles.card,
          effectiveLandscape
            ? [
                styles.cardLandscape,
                {
                  marginRight: Math.max(12, insets.right + 10),
                  marginVertical: Math.max(10, insets.top + 8),
                },
              ]
            : [
                styles.cardPortrait,
                {
                  marginBottom: insets.bottom + 10,
                },
              ],
        ]}
      >
        {/* Compact Header */}
        <View style={styles.headerRow}>
          <Text style={styles.title}>阅读设置</Text>
          <View style={styles.headerRight}>
            {canStartExhibition && onStartExhibition ? (
              <Pressable
                accessibilityLabel="电子画框展映"
                accessibilityRole="button"
                hitSlop={6}
                onPress={() => {
                  onClose();
                  onStartExhibition();
                }}
                style={({ pressed }) => [styles.exhibitionMiniPill, pressed && styles.pressed]}
              >
                <Ionicons color="rgba(244,244,242,0.86)" name="tv-outline" size={13} />
                <Text style={styles.exhibitionMiniText}>展映</Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityLabel="关闭阅读设置"
              accessibilityRole="button"
              hitSlop={10}
              onPress={onClose}
              style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
            >
              <Ionicons color="rgba(255,255,255,0.72)" name="close" size={17} />
            </Pressable>
          </View>
        </View>

        {/* 3 Inline Segmented Rows (total ~118dp) */}
        <View style={styles.segmentedStack}>
          {/* Row 1: 方向 */}
          <View style={styles.inlineRow}>
            <Text style={styles.rowLabel}>方向</Text>
            <View style={styles.pillRail}>
              {[
                { key: false, label: '竖屏' },
                { key: true, label: '横屏' },
              ].map((option) => {
                const active = effectiveLandscape === option.key;
                return (
                  <Pressable
                    key={option.label}
                    accessibilityLabel={`方向：${option.label}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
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

          {/* Row 2: 翻页 */}
          <View style={styles.inlineRow}>
            <Text style={styles.rowLabel}>翻页</Text>
            <View style={styles.pillRail}>
              {[
                { key: 'horizontal-ltr' as const, label: '横向' },
                { key: 'horizontal-rtl' as const, label: 'RTL' },
                { key: 'vertical-continuous' as const, label: '纵向' },
              ].map((option) => {
                const active = readerMode === option.key;
                return (
                  <Pressable
                    key={option.key}
                    accessibilityLabel={`翻页：${option.label}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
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

          {/* Row 3: 适配 */}
          <View style={styles.inlineRow}>
            <Text style={styles.rowLabel}>适配</Text>
            <View style={styles.pillRail}>
              {[
                { key: 'contain' as const, label: '完整' },
                { key: 'width' as const, label: '填宽' },
                { key: 'original' as const, label: '1:1' },
              ].map((option) => {
                const active = fitMode === option.key;
                return (
                  <Pressable
                    key={option.key}
                    accessibilityLabel={`适配：${option.label}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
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
        </View>

        <View style={styles.divider} />

        {/* 2x2 Compact State-Capsule Grid (88dp total, zero subtitles) */}
        <View style={styles.toggleGrid}>
          <View style={styles.toggleGridRow}>
            <Pressable
              accessibilityLabel="暗房背光"
              accessibilityRole="switch"
              accessibilityState={{ checked: backlitSlideGlow }}
              onPress={() => onToggleBacklitSlideGlow(!backlitSlideGlow)}
              style={({ pressed }) => [
                styles.stateTile,
                backlitSlideGlow && styles.stateTileActive,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons
                color={backlitSlideGlow ? colors.gallery.darkroomInk : colors.gallery.darkroomMuted}
                name={backlitSlideGlow ? 'sunny' : 'sunny-outline'}
                size={15}
              />
              <Text style={[styles.stateTileText, backlitSlideGlow && styles.stateTileTextActive]}>
                暗房背光
              </Text>
            </Pressable>

            <Pressable
              accessibilityLabel="底部胶片条"
              accessibilityRole="switch"
              accessibilityState={{ checked: showFilmstrip }}
              onPress={() => onToggleFilmstrip(!showFilmstrip)}
              style={({ pressed }) => [
                styles.stateTile,
                showFilmstrip && styles.stateTileActive,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons
                color={showFilmstrip ? colors.gallery.darkroomInk : colors.gallery.darkroomMuted}
                name={showFilmstrip ? 'film' : 'film-outline'}
                size={15}
              />
              <Text style={[styles.stateTileText, showFilmstrip && styles.stateTileTextActive]}>
                底部胶片条
              </Text>
            </Pressable>
          </View>

          <View style={styles.toggleGridRow}>
            <Pressable
              accessibilityLabel="边缘翻页"
              accessibilityRole="switch"
              accessibilityState={{ checked: tapEdgeToPage }}
              onPress={() => onToggleTapEdgeToPage(!tapEdgeToPage)}
              style={({ pressed }) => [
                styles.stateTile,
                tapEdgeToPage && styles.stateTileActive,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons
                color={tapEdgeToPage ? colors.gallery.darkroomInk : colors.gallery.darkroomMuted}
                name="hand-left-outline"
                size={15}
              />
              <Text style={[styles.stateTileText, tapEdgeToPage && styles.stateTileTextActive]}>
                边缘翻页
              </Text>
            </Pressable>

            <Pressable
              accessibilityLabel="逆序浏览"
              accessibilityRole="button"
              accessibilityState={{ selected: isOrderReversed, disabled: !canReverseOrder }}
              disabled={!canReverseOrder}
              onPress={onReverseOrder}
              style={({ pressed }) => [
                styles.stateTile,
                isOrderReversed && styles.stateTileActive,
                !canReverseOrder && styles.stateTileDisabled,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons
                color={isOrderReversed ? colors.gallery.darkroomInk : colors.gallery.darkroomMuted}
                name="swap-horizontal"
                size={15}
              />
              <Text style={[styles.stateTileText, isOrderReversed && styles.stateTileTextActive]}>
                {isOrderReversed ? '已逆序' : '逆序浏览'}
              </Text>
            </Pressable>
          </View>
        </View>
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
    backgroundColor: 'rgba(0, 0, 0, 0.24)',
  },
  card: {
    backgroundColor: 'rgba(20, 20, 23, 0.94)',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    elevation: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.42,
    shadowRadius: 20,
  },
  cardPortrait: {
    marginHorizontal: 12,
  },
  cardLandscape: {
    width: 312,
  },
  headerRow: {
    alignItems: 'center',
    flexDirection: 'row',
    height: 28,
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  title: {
    ...typography.createControlLabelStyle(13.5),
    color: colors.gallery.darkroomInk,
  },
  headerRight: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  exhibitionMiniPill: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: 99,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 4,
    height: 24,
    justifyContent: 'center',
    paddingHorizontal: 9,
  },
  exhibitionMiniText: {
    ...typography.createControlLabelStyle(11),
    color: 'rgba(244, 244, 242, 0.88)',
  },
  closeBtn: {
    alignItems: 'center',
    height: 28,
    justifyContent: 'center',
    marginRight: -4,
    width: 28,
  },
  segmentedStack: {
    gap: 8,
  },
  inlineRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  rowLabel: {
    ...typography.createControlLabelStyle(12),
    color: 'rgba(244, 244, 242, 0.62)',
    width: 44,
  },
  pillRail: {
    backgroundColor: colors.gallery.sheetDarkWell,
    borderColor: colors.gallery.sheetDarkHairline,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    flexDirection: 'row',
    gap: 3,
    height: 34,
    padding: 2,
  },
  pill: {
    alignItems: 'center',
    borderRadius: 6,
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: spacing[1],
  },
  pillActive: {
    backgroundColor: colors.gallery.sheetDarkActive,
  },
  pillText: {
    ...typography.createControlLabelStyle(12),
    color: 'rgba(244, 244, 242, 0.72)',
  },
  pillTextActive: {
    color: colors.gallery.sheetDarkBg,
  },
  divider: {
    backgroundColor: colors.gallery.sheetDarkHairline,
    height: StyleSheet.hairlineWidth,
    marginVertical: 10,
  },
  toggleGrid: {
    gap: 8,
  },
  toggleGridRow: {
    flexDirection: 'row',
    gap: 8,
  },
  stateTile: {
    alignItems: 'center',
    backgroundColor: colors.gallery.sheetDarkWell,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    height: 40,
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  stateTileActive: {
    backgroundColor: 'rgba(244, 244, 242, 0.14)',
    borderColor: 'rgba(244, 244, 242, 0.44)',
  },
  stateTileDisabled: {
    opacity: 0.36,
  },
  stateTileText: {
    ...typography.createControlLabelStyle(12),
    color: 'rgba(244, 244, 242, 0.68)',
  },
  stateTileTextActive: {
    color: colors.gallery.darkroomInk,
  },
  pressed: {
    opacity: 0.72,
  },
});
