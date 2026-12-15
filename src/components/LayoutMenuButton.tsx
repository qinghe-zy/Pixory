import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated, {
  FadeIn,
  FadeInDown,
  FadeOut,
  FadeOutDown,
  useReducedMotion,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { PixorySpace } from '../database';
import { colors, radius, spacing, typography } from '../design/tokens';
import type { GallerySurfaceTone } from './GlassPillSurface';
import { InWindowModal as Modal } from './InWindowModal';
import { PersonalStealthCurtain } from './PersonalStealthCurtain';
import {
  DEFAULT_GALLERY_DENSITY_STATE,
  GRID_DENSITY_TIERS,
  JUSTIFIED_DENSITY_TIERS,
  MASONRY_DENSITY_TIERS,
  type AssetListViewMode,
  type GalleryDensityState,
  type JustifiedDensityTier,
} from '../utils/galleryDensityPolicy';

export interface LayoutMenuButtonProps {
  viewMode: AssetListViewMode;
  densityState?: GalleryDensityState;
  onChangeViewMode: (next: AssetListViewMode) => void;
  onChangeDensityState?: (next: GalleryDensityState) => void;
  onOpenContactSheet?: () => void;
  compact?: boolean;
  space?: PixorySpace;
  tone?: GallerySurfaceTone;
}

interface ViewModeSegment {
  mode: AssetListViewMode;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
}

const VIEW_MODE_SEGMENTS: ReadonlyArray<ViewModeSegment> = [
  { mode: 'masonry', label: '瀑布流', icon: 'albums-outline' },
  { mode: 'justified', label: '等高', icon: 'reorder-two-outline' },
  { mode: 'grid', label: '宫格', icon: 'grid-outline' },
];

const VIEW_MODE_ICON: Record<AssetListViewMode, keyof typeof Ionicons.glyphMap> = {
  masonry: 'albums-outline',
  justified: 'reorder-two-outline',
  grid: 'grid-outline',
  detail: 'list-outline',
};

function getJustifiedShortLabel(tier: JustifiedDensityTier): string {
  if (tier >= 200) return '宽松';
  if (tier <= 115) return '紧凑';
  return '标准';
}

function getJustifiedTriggerLabel(tier: JustifiedDensityTier): string {
  if (tier >= 200) return '宽松等高';
  if (tier <= 115) return '紧凑等高';
  return '标准等高';
}

function resolveTriggerParts(
  viewMode: AssetListViewMode,
  densityState: GalleryDensityState,
): { monoPrefix: string | null; text: string; accessibilityText: string } {
  if (viewMode === 'masonry') {
    return {
      monoPrefix: String(densityState.masonry),
      text: '列瀑布',
      accessibilityText: `${densityState.masonry}列瀑布`,
    };
  }
  if (viewMode === 'justified') {
    const label = getJustifiedTriggerLabel(densityState.justified);
    return { monoPrefix: null, text: label, accessibilityText: label };
  }
  if (viewMode === 'grid') {
    return {
      monoPrefix: String(densityState.grid),
      text: '列宫格',
      accessibilityText: `${densityState.grid}列宫格`,
    };
  }
  return { monoPrefix: null, text: '列表', accessibilityText: '列表' };
}

function resolveSummaryBadge(
  viewMode: AssetListViewMode,
  densityState: GalleryDensityState,
): string {
  if (viewMode === 'masonry') {
    return `${densityState.masonry} COL`;
  }
  if (viewMode === 'grid') {
    return `${densityState.grid} COL`;
  }
  if (viewMode === 'justified') {
    return `${densityState.justified}PX`;
  }
  return 'LIST';
}

/**
 * Orthogonal 2-row matte Bottom Sheet for gallery layout + density selection:
 * - Row 1: 3-segment layout mode selector (瀑布流 / 等高 / 宫格).
 * - Row 2: Context-sensitive density/column selector.
 * - Live instant preview: stays open so users can compare column counts without re-opening.
 * - Pure matte surface (#121214 darkroom / #FAFAF8 paper), zero frosted glass blur or nested pills.
 */
export const LayoutMenuButton = memo(function LayoutMenuButton({
  viewMode,
  densityState = DEFAULT_GALLERY_DENSITY_STATE,
  onChangeViewMode,
  onChangeDensityState,
  onOpenContactSheet,
  compact = false,
  space = 'normal',
  tone = 'default',
}: LayoutMenuButtonProps) {
  const isDarkSheet = tone === 'glass';
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const [sheetVisible, setSheetVisible] = useState(false);

  useEffect(() => {
    setSheetVisible(false);
  }, [windowHeight, windowWidth]);

  const hasDensityRow = Boolean(onChangeDensityState) && viewMode !== 'detail';
  const triggerParts = useMemo(
    () => resolveTriggerParts(viewMode, densityState),
    [densityState, viewMode],
  );
  const summaryBadge = useMemo(
    () => resolveSummaryBadge(viewMode, densityState),
    [densityState, viewMode],
  );

  const palette = isDarkSheet
    ? {
        scrim: 'rgba(0, 0, 0, 0.18)',
        sheetBg: colors.gallery.sheetDarkBg,
        hairline: colors.gallery.sheetDarkHairline,
        wellBg: colors.gallery.sheetDarkWell,
        activeBg: colors.gallery.sheetDarkActive,
        activeBorder: 'transparent',
        titleText: colors.gallery.darkroomInk,
        mutedText: colors.gallery.darkroomMuted,
        segIdleText: 'rgba(244, 244, 242, 0.72)',
        segIdleIcon: 'rgba(244, 244, 242, 0.68)',
        segActiveText: colors.gallery.sheetDarkBg,
        segActiveIcon: colors.gallery.sheetDarkBg,
        handle: 'rgba(255, 255, 255, 0.22)',
      }
    : {
        scrim: 'rgba(17, 17, 17, 0.14)',
        sheetBg: colors.gallery.sheetLightBg,
        hairline: colors.gallery.sheetLightHairline,
        wellBg: colors.gallery.sheetLightWell,
        activeBg: colors.gallery.sheetLightActive,
        activeBorder: colors.gallery.hairline,
        titleText: colors.gallery.inkPrimary,
        mutedText: colors.gallery.inkSecondary,
        segIdleText: colors.gallery.inkSecondary,
        segIdleIcon: colors.gallery.inkSecondary,
        segActiveText: colors.gallery.inkPrimary,
        segActiveIcon: colors.gallery.inkPrimary,
        handle: 'rgba(17, 17, 17, 0.16)',
      };

  const handleSelectMode = useCallback(
    (nextMode: AssetListViewMode) => {
      void Haptics.selectionAsync().catch(() => undefined);
      if (nextMode !== viewMode) {
        onChangeViewMode(nextMode);
      }
    },
    [onChangeViewMode, viewMode],
  );

  const handleSelectDensity = useCallback(
    (next: GalleryDensityState) => {
      void Haptics.selectionAsync().catch(() => undefined);
      onChangeDensityState?.(next);
    },
    [onChangeDensityState],
  );

  const densityOptions = useMemo(() => {
    if (!hasDensityRow) return [];
    if (viewMode === 'masonry') {
      return MASONRY_DENSITY_TIERS.map((tier) => ({
        key: `masonry-${tier}`,
        mono: String(tier),
        suffix: ' 列',
        selected: densityState.masonry === tier,
        accessibilityLabel: `瀑布流 ${tier} 列`,
        onPress: () => handleSelectDensity({ ...densityState, masonry: tier }),
      }));
    }
    if (viewMode === 'justified') {
      return JUSTIFIED_DENSITY_TIERS.map((tier) => {
        const label = getJustifiedShortLabel(tier);
        return {
          key: `justified-${tier}`,
          mono: null as string | null,
          suffix: label,
          selected: densityState.justified === tier,
          accessibilityLabel: `等高密度 ${label}`,
          onPress: () => handleSelectDensity({ ...densityState, justified: tier }),
        };
      });
    }
    if (viewMode === 'grid') {
      return GRID_DENSITY_TIERS.map((tier) => ({
        key: `grid-${tier}`,
        mono: String(tier),
        suffix: ' 列',
        selected: densityState.grid === tier,
        accessibilityLabel: `宫格 ${tier} 列`,
        onPress: () => handleSelectDensity({ ...densityState, grid: tier }),
      }));
    }
    return [];
  }, [densityState, handleSelectDensity, hasDensityRow, viewMode]);

  return (
    <View collapsable={false} style={styles.wrap}>
      <Pressable
        accessibilityLabel={`选择排布方式（当前：${triggerParts.accessibilityText}）`}
        accessibilityRole="button"
        accessibilityState={{ expanded: sheetVisible }}
        hitSlop={8}
        onPress={() => {
          void Haptics.selectionAsync().catch(() => undefined);
          setSheetVisible((v) => !v);
        }}
        style={({ pressed }) => [
          styles.triggerButton,
          isDarkSheet ? styles.triggerDark : styles.triggerLight,
          compact && styles.triggerCompact,
          sheetVisible && (isDarkSheet ? styles.triggerDarkOpen : styles.triggerLightOpen),
          pressed && styles.pressed,
        ]}
      >
        <Ionicons
          color={
            isDarkSheet
              ? 'rgba(244, 244, 242, 0.90)'
              : sheetVisible
                ? colors.gallery.inkPrimary
                : colors.gallery.inkSecondary
          }
          name={VIEW_MODE_ICON[viewMode]}
          size={compact ? 12.5 : 13.5}
        />
        <View style={styles.triggerLabelRow}>
          {triggerParts.monoPrefix ? (
            <Text
              numberOfLines={1}
              style={[
                styles.triggerMono,
                isDarkSheet ? styles.triggerTextDark : styles.triggerTextLight,
                compact && styles.triggerTextCompact,
              ]}
            >
              {triggerParts.monoPrefix}
            </Text>
          ) : null}
          <Text
            numberOfLines={1}
            style={[
              styles.triggerText,
              isDarkSheet ? styles.triggerTextDark : styles.triggerTextLight,
              compact && styles.triggerTextCompact,
            ]}
          >
            {triggerParts.text}
          </Text>
        </View>
        <Ionicons
          color={isDarkSheet ? 'rgba(244, 244, 242, 0.62)' : colors.gallery.inkMuted}
          name={sheetVisible ? 'chevron-up' : 'chevron-down'}
          size={compact ? 11 : 12}
        />
      </Pressable>

      <Modal
        animationType="none"
        onRequestClose={() => setSheetVisible(false)}
        overlayOrder={24}
        statusBarTranslucent
        transparent
        visible={sheetVisible}
      >
        <View style={styles.modalHost}>
          <Animated.View
            entering={reducedMotion ? undefined : FadeIn.duration(140)}
            exiting={reducedMotion ? undefined : FadeOut.duration(110)}
            style={[StyleSheet.absoluteFill, { backgroundColor: palette.scrim }]}
          >
            <Pressable
              accessibilityLabel="关闭布局抽屉"
              accessibilityRole="button"
              onPress={() => setSheetVisible(false)}
              style={StyleSheet.absoluteFill}
            />
          </Animated.View>

          <Animated.View
            entering={reducedMotion ? undefined : FadeInDown.duration(180)}
            exiting={reducedMotion ? undefined : FadeOutDown.duration(130)}
            style={[
              styles.sheet,
              {
                backgroundColor: palette.sheetBg,
                borderTopColor: palette.hairline,
                maxHeight: Math.round(windowHeight * 0.78),
                paddingBottom: Math.max(insets.bottom + spacing[3], spacing[4]),
                paddingLeft: Math.max(spacing[4], insets.left + spacing[3]),
                paddingRight: Math.max(spacing[4], insets.right + spacing[3]),
              },
            ]}
          >
            <View style={[styles.handleBar, { backgroundColor: palette.handle }]} />

            {/* Compact Header */}
            <View style={styles.headerRow}>
              <View style={styles.headerLeft}>
                <Text style={[styles.sheetTitle, { color: palette.titleText }]}>布局</Text>
                <Text style={[styles.summaryMono, { color: palette.mutedText }]}>{summaryBadge}</Text>
              </View>
              <Pressable
                accessibilityLabel="收起布局抽屉"
                accessibilityRole="button"
                hitSlop={10}
                onPress={() => setSheetVisible(false)}
                style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
              >
                <Ionicons color={palette.mutedText} name="close" size={18} />
              </Pressable>
            </View>

            <ScrollView bounces={false} showsVerticalScrollIndicator={false}>
              {/* Row 1: Orthogonal 4-segment layout mode selector */}
            <View
              style={[
                styles.segmentedTrack,
                { backgroundColor: palette.wellBg, borderColor: palette.hairline },
              ]}
            >
              {VIEW_MODE_SEGMENTS.map((seg) => {
                const selected = viewMode === seg.mode;
                return (
                  <Pressable
                    accessibilityLabel={`排布方式：${seg.label}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    key={seg.mode}
                    onPress={() => handleSelectMode(seg.mode)}
                    style={({ pressed }) => [
                      styles.segmentCell,
                      selected && {
                        backgroundColor: palette.activeBg,
                        borderColor: palette.activeBorder,
                        borderWidth: isDarkSheet ? 0 : StyleSheet.hairlineWidth,
                      },
                      pressed && !selected && styles.pressed,
                    ]}
                  >
                    <Ionicons
                      color={selected ? palette.segActiveIcon : palette.segIdleIcon}
                      name={seg.icon}
                      size={15}
                    />
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.segmentLabel,
                        { color: selected ? palette.segActiveText : palette.segIdleText },
                        selected && styles.segmentLabelActive,
                      ]}
                    >
                      {seg.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {/* Row 2: Context-sensitive density / column count bar (auto-hidden in detail mode) */}
            {hasDensityRow && densityOptions.length > 0 ? (
              <View style={styles.densitySection}>
                <View
                  style={[
                    styles.segmentedTrack,
                    { backgroundColor: palette.wellBg, borderColor: palette.hairline },
                  ]}
                >
                  {densityOptions.map((opt) => (
                    <Pressable
                      accessibilityLabel={opt.accessibilityLabel}
                      accessibilityRole="button"
                      accessibilityState={{ selected: opt.selected }}
                      key={opt.key}
                      onPress={opt.onPress}
                      style={({ pressed }) => [
                        styles.densityCell,
                        opt.selected && {
                          backgroundColor: palette.activeBg,
                          borderColor: palette.activeBorder,
                          borderWidth: isDarkSheet ? 0 : StyleSheet.hairlineWidth,
                        },
                        pressed && !opt.selected && styles.pressed,
                      ]}
                    >
                      <View style={styles.densityLabelRow}>
                        {opt.mono ? (
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.densityMono,
                              { color: opt.selected ? palette.segActiveText : palette.segIdleText },
                              opt.selected && styles.densityMonoActive,
                            ]}
                          >
                            {opt.mono}
                          </Text>
                        ) : null}
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.densityLabel,
                            { color: opt.selected ? palette.segActiveText : palette.segIdleText },
                            opt.selected && styles.segmentLabelActive,
                          ]}
                        >
                          {opt.suffix}
                        </Text>
                      </View>
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : null}

            {/* Optional subtle hairline action for 35mm Optical Contact Sheet */}
            {onOpenContactSheet ? (
              <View style={[styles.footerActionWrap, { borderTopColor: palette.hairline }]}>
                <Pressable
                  accessibilityLabel="打开 35mm 光学接触表"
                  accessibilityRole="button"
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    setSheetVisible(false);
                    onOpenContactSheet();
                  }}
                  style={({ pressed }) => [styles.footerActionRow, pressed && styles.pressed]}
                >
                  <View style={styles.footerActionLeft}>
                    <Ionicons color={palette.mutedText} name="film-outline" size={15} />
                    <Text style={[styles.footerActionMono, { color: palette.titleText }]}>35mm</Text>
                    <Text style={[styles.footerActionText, { color: palette.titleText }]}>
                      光学接触表
                    </Text>
                  </View>
                  <Ionicons color={palette.mutedText} name="arrow-up-outline" size={14} style={styles.diagArrow} />
                </Pressable>
              </View>
            ) : null}
            </ScrollView>
          </Animated.View>

          <PersonalStealthCurtain space={space} />
        </View>
      </Modal>
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: {
    position: 'relative',
    zIndex: 20,
  },
  triggerButton: {
    alignItems: 'center',
    borderRadius: radius.xs, // 6dp flat crisp toolbar trigger (<= 8dp spec)
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 5, // Optical gap between icon, label, and chevron
    height: 32,
    paddingHorizontal: 10, // Compact horizontal inset between spacing[2]=8 and spacing[3]=12
  },
  triggerCompact: {
    height: 28,
    paddingHorizontal: spacing[2],
  },
  triggerDark: {
    backgroundColor: 'rgba(18, 18, 20, 0.56)',
    borderColor: 'rgba(255, 255, 255, 0.16)',
  },
  triggerDarkOpen: {
    backgroundColor: 'rgba(18, 18, 20, 0.86)',
    borderColor: 'rgba(255, 255, 255, 0.36)',
  },
  triggerLight: {
    backgroundColor: colors.gallery.sheetLightWell,
    borderColor: colors.gallery.sheetLightHairline,
  },
  triggerLightOpen: {
    backgroundColor: colors.gallery.sheetLightActive,
    borderColor: colors.gallery.hairlineStrong,
  },
  triggerLabelRow: {
    alignItems: 'baseline',
    flexDirection: 'row',
  },
  triggerMono: {
    fontFamily: typography.family.monoBold,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
    marginRight: 1, // Optical kerning between tabular digit and CJK glyph
  },
  triggerText: {
    fontFamily: typography.family.base,
    fontSize: 11.5,
    fontWeight: '600',
    letterSpacing: 0,
  },
  triggerTextCompact: {
    fontSize: 11,
  },
  triggerTextDark: {
    color: colors.gallery.darkroomInk,
  },
  triggerTextLight: {
    color: colors.gallery.inkPrimary,
  },
  modalHost: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: radius.sm, // 12dp restrained matte bottom sheet top edge
    borderTopRightRadius: radius.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: spacing[2],
    width: '100%',
  },
  handleBar: {
    alignSelf: 'center',
    borderRadius: 2,
    height: 3,
    marginBottom: spacing[2],
    width: 32,
  },
  headerRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: spacing[3],
  },
  headerLeft: {
    alignItems: 'baseline',
    flexDirection: 'row',
    gap: spacing[2],
  },
  sheetTitle: {
    fontFamily: typography.family.base,
    fontSize: 14,
    fontWeight: '600',
    letterSpacing: 0,
  },
  summaryMono: {
    fontFamily: typography.family.mono,
    fontSize: 10.5,
    fontVariant: ['tabular-nums'],
    letterSpacing: 0.4,
  },
  closeBtn: {
    alignItems: 'center',
    height: 32,
    justifyContent: 'center',
    marginRight: -spacing[1.5],
    width: 32,
  },
  segmentedTrack: {
    borderRadius: 8, // Flat segmented groove (<= 8dp spec)
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 3, // Sub-4dp hairline inset between segments
    padding: 3,
  },
  segmentCell: {
    alignItems: 'center',
    borderRadius: 6, // Active flat segment radius (<= 8dp spec)
    flex: 1,
    flexDirection: 'row',
    gap: 5,
    justifyContent: 'center',
    minHeight: 40,
    paddingHorizontal: spacing[1.5],
  },
  segmentLabel: {
    fontFamily: typography.family.base,
    fontSize: 12.5,
    fontWeight: '500',
  },
  segmentLabelActive: {
    fontWeight: '600',
  },
  densitySection: {
    marginTop: spacing[2],
  },
  densityCell: {
    alignItems: 'center',
    borderRadius: 6,
    flex: 1,
    justifyContent: 'center',
    minHeight: 38,
    paddingHorizontal: spacing[1.5],
  },
  densityLabelRow: {
    alignItems: 'baseline',
    flexDirection: 'row',
    justifyContent: 'center',
  },
  densityMono: {
    fontFamily: typography.family.mono,
    fontSize: 12.5,
    fontVariant: ['tabular-nums'],
  },
  densityMonoActive: {
    fontFamily: typography.family.monoBold,
  },
  densityLabel: {
    fontFamily: typography.family.base,
    fontSize: 12.5,
    fontWeight: '500',
  },
  footerActionWrap: {
    borderTopWidth: StyleSheet.hairlineWidth,
    marginTop: spacing[3],
    paddingTop: spacing[1],
  },
  footerActionRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 40,
  },
  footerActionLeft: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[1.5],
  },
  footerActionMono: {
    fontFamily: typography.family.mono,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  footerActionText: {
    fontFamily: typography.family.base,
    fontSize: 12.5,
    fontWeight: '500',
  },
  diagArrow: {
    transform: [{ rotate: '45deg' }],
  },
  pressed: {
    opacity: 0.68,
  },
});
