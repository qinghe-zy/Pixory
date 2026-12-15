import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useEffect, useMemo, useState } from 'react';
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

import type { ImageSortOrder, PixorySpace } from '../database';
import { colors, radius, spacing, typography } from '../design/tokens';
import {
  formatSortTriggerParts,
  GALLERY_SORT_DIMENSIONS,
  resolveSortDimensionState,
  selectOrToggleSortDimension,
  type GallerySortDimensionId,
} from '../utils/gallerySortMenu';
import type { GallerySurfaceTone } from './GlassPillSurface';
import { InWindowModal as Modal } from './InWindowModal';
import { PersonalStealthCurtain } from './PersonalStealthCurtain';

export const IMAGE_SORT_OPTIONS: Array<{ value: ImageSortOrder; label: string }> = [
  { value: 'lastViewedAtDesc', label: '最近查看' },
  { value: 'lastViewedAtAsc', label: '最早查看' },
  { value: 'sourceOrderAsc', label: '来源顺序' },
  { value: 'sourceOrderDesc', label: '来源逆序' },
  { value: 'createdAtDesc', label: '最新导入' },
  { value: 'createdAtAsc', label: '最早导入' },
  { value: 'updatedAtDesc', label: '最近更新' },
  { value: 'updatedAtAsc', label: '最早更新' },
  { value: 'chromaAsc', label: '色彩光谱' },
  { value: 'filenameAsc', label: '名称 A-Z' },
  { value: 'filenameDesc', label: '名称 Z-A' },
  { value: 'fileSizeDesc', label: '文件大到小' },
  { value: 'fileSizeAsc', label: '文件小到大' },
];

export function getImageSortLabel(orderBy: ImageSortOrder) {
  return IMAGE_SORT_OPTIONS.find((option) => option.value === orderBy)?.label ?? '最新导入';
}

/**
 * Decoupled 7-row matte Bottom Sheet for gallery sorting:
 * - Collapses 13 redundant ascending/descending pills into 7 hairline rows.
 * - Selected directional row displays `↑ 升序` / `↓ 降序`; tapping it again flips direction live.
 * - `色彩光谱` (`chromaAsc`) is non-directional.
 * - Pure matte surface (#121214 darkroom / #FAFAF8 paper), sans-serif labels + JetBrainsMono arrows.
 */
export function SortMenuButton({
  orderBy,
  onChange,
  onFilterPress,
  hasActiveFilters,
  filterIcon,
  compact,
  space = 'normal',
  tone = 'default',
}: {
  orderBy: ImageSortOrder;
  compact?: boolean;
  onChange: (orderBy: ImageSortOrder) => void;
  onFilterPress?: () => void;
  hasActiveFilters?: boolean;
  filterIcon?: keyof typeof Ionicons.glyphMap;
  space?: PixorySpace;
  tone?: GallerySurfaceTone;
}) {
  const isDarkSheet = tone === 'glass';
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const [sortMenuVisible, setSortMenuVisible] = useState(false);

  useEffect(() => {
    setSortMenuVisible(false);
  }, [windowHeight, windowWidth]);

  const resolvedState = useMemo(() => resolveSortDimensionState(orderBy), [orderBy]);
  const triggerParts = useMemo(() => formatSortTriggerParts(orderBy), [orderBy]);

  const palette = isDarkSheet
    ? {
        scrim: 'rgba(0, 0, 0, 0.22)',
        sheetBg: colors.gallery.sheetDarkBg,
        hairline: colors.gallery.sheetDarkHairline,
        titleText: colors.gallery.darkroomInk,
        mutedText: colors.gallery.darkroomMuted,
        rowIdleText: 'rgba(244, 244, 242, 0.78)',
        rowIdleIcon: 'rgba(244, 244, 242, 0.56)',
        rowActiveText: colors.gallery.darkroomInk,
        rowActiveIcon: colors.gallery.darkroomInk,
        badgeBg: colors.gallery.sheetDarkWell,
        badgeBorder: 'rgba(255, 255, 255, 0.14)',
        badgeText: colors.gallery.darkroomInk,
        handle: 'rgba(255, 255, 255, 0.22)',
      }
    : {
        scrim: 'rgba(17, 17, 17, 0.16)',
        sheetBg: colors.gallery.sheetLightBg,
        hairline: colors.gallery.sheetLightHairline,
        titleText: colors.gallery.inkPrimary,
        mutedText: colors.gallery.inkSecondary,
        rowIdleText: colors.gallery.inkSecondary,
        rowIdleIcon: colors.gallery.inkMuted,
        rowActiveText: colors.gallery.inkPrimary,
        rowActiveIcon: colors.gallery.inkPrimary,
        badgeBg: colors.gallery.sheetLightWell,
        badgeBorder: colors.gallery.hairlineStrong,
        badgeText: colors.gallery.inkPrimary,
        handle: 'rgba(17, 17, 17, 0.16)',
      };

  const handleSelectDimension = (dimensionId: GallerySortDimensionId) => {
    void Haptics.selectionAsync().catch(() => undefined);
    const nextOrder = selectOrToggleSortDimension(orderBy, dimensionId);
    if (nextOrder !== orderBy) {
      onChange(nextOrder);
    }
  };

  return (
    <View collapsable={false} style={styles.wrap}>
      <View
        style={[
          styles.triggerContainer,
          isDarkSheet ? styles.triggerDark : styles.triggerLight,
          compact && styles.triggerCompact,
          sortMenuVisible && (isDarkSheet ? styles.triggerDarkOpen : styles.triggerLightOpen),
        ]}
      >
        <Pressable
          accessibilityLabel={`选择素材排序（当前：${getImageSortLabel(orderBy)}）`}
          accessibilityRole="button"
          accessibilityState={{ expanded: sortMenuVisible }}
          hitSlop={8}
          onPress={() => {
            void Haptics.selectionAsync().catch(() => undefined);
            setSortMenuVisible((v) => !v);
          }}
          style={({ pressed }) => [
            styles.sortButton,
            compact && styles.sortButtonCompact,
            pressed && styles.pressed,
          ]}
        >
          <Ionicons
            color={
              isDarkSheet
                ? 'rgba(244, 244, 242, 0.88)'
                : sortMenuVisible
                  ? colors.gallery.inkPrimary
                  : colors.gallery.inkSecondary
            }
            name="swap-vertical-outline"
            size={compact ? 12.5 : 13.5}
          />
          <Text
            numberOfLines={1}
            style={[
              styles.triggerText,
              isDarkSheet ? styles.triggerTextDark : styles.triggerTextLight,
              compact && styles.triggerTextCompact,
            ]}
          >
            {triggerParts.label}
          </Text>
          {triggerParts.arrow ? (
            <Text
              numberOfLines={1}
              style={[
                styles.triggerArrowMono,
                isDarkSheet ? styles.triggerTextDark : styles.triggerTextLight,
                compact && styles.triggerTextCompact,
              ]}
            >
              {triggerParts.arrow}
            </Text>
          ) : null}
        </Pressable>

        {onFilterPress ? (
          <>
            <View
              style={[
                styles.divider,
                { backgroundColor: isDarkSheet ? 'rgba(255, 255, 255, 0.16)' : colors.gallery.hairlineStrong },
              ]}
            />
            <Pressable
              accessibilityLabel="打开筛选"
              accessibilityRole="button"
              hitSlop={8}
              onPress={onFilterPress}
              style={({ pressed }) => [
                styles.filterButton,
                compact && styles.filterButtonCompact,
                hasActiveFilters &&
                  (isDarkSheet ? styles.filterActiveDark : styles.filterActiveLight),
                pressed && styles.pressed,
              ]}
            >
              <Ionicons
                color={
                  hasActiveFilters
                    ? isDarkSheet
                      ? colors.gallery.sheetDarkBg
                      : colors.text.inverse
                    : isDarkSheet
                      ? 'rgba(244, 244, 242, 0.88)'
                      : colors.gallery.inkSecondary
                }
                name={filterIcon ?? 'funnel-outline'}
                size={13.5}
              />
            </Pressable>
          </>
        ) : null}
      </View>

      <Modal
        animationType="none"
        onRequestClose={() => setSortMenuVisible(false)}
        overlayOrder={24}
        statusBarTranslucent
        transparent
        visible={sortMenuVisible}
      >
        <View style={styles.modalHost}>
          <Animated.View
            entering={reducedMotion ? undefined : FadeIn.duration(140)}
            exiting={reducedMotion ? undefined : FadeOut.duration(110)}
            style={[StyleSheet.absoluteFill, { backgroundColor: palette.scrim }]}
          >
            <Pressable
              accessibilityLabel="关闭排序抽屉"
              accessibilityRole="button"
              onPress={() => setSortMenuVisible(false)}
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
                <Text style={[styles.sheetTitle, { color: palette.titleText }]}>排序</Text>
                <Text style={[styles.headerHint, { color: palette.mutedText }]}>
                  再点选中项反转方向
                </Text>
              </View>
              <Pressable
                accessibilityLabel="收起排序抽屉"
                accessibilityRole="button"
                hitSlop={10}
                onPress={() => setSortMenuVisible(false)}
                style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
              >
                <Ionicons color={palette.mutedText} name="close" size={18} />
              </Pressable>
            </View>

            {/* 7-row decoupled single-column hairline list */}
            <ScrollView
              bounces={false}
              showsVerticalScrollIndicator={false}
              style={styles.listContainer}
            >
              {GALLERY_SORT_DIMENSIONS.map((dim, idx) => {
                const selected = resolvedState.dimension.id === dim.id;
                const arrow =
                  selected && dim.directional && resolvedState.direction
                    ? resolvedState.direction === 'asc'
                      ? '↑'
                      : '↓'
                    : null;
                const dirText =
                  selected && dim.directional && resolvedState.direction
                    ? resolvedState.direction === 'asc'
                      ? '升序'
                      : '降序'
                    : null;

                return (
                  <Pressable
                    accessibilityLabel={
                      selected && dirText
                        ? `${dim.label}，当前${dirText}，再次点击反转方向`
                        : `按${dim.label}排序`
                    }
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    key={dim.id}
                    onPress={() => handleSelectDimension(dim.id)}
                    style={({ pressed }) => [
                      styles.sortRow,
                      idx > 0 && {
                        borderTopColor: palette.hairline,
                        borderTopWidth: StyleSheet.hairlineWidth,
                      },
                      pressed && styles.pressed,
                    ]}
                  >
                    <View style={styles.rowLeft}>
                      <Ionicons
                        color={selected ? palette.rowActiveIcon : palette.rowIdleIcon}
                        name={dim.icon}
                        size={16}
                      />
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.rowLabel,
                          { color: selected ? palette.rowActiveText : palette.rowIdleText },
                          selected && styles.rowLabelActive,
                        ]}
                      >
                        {dim.label}
                      </Text>
                    </View>

                    {selected ? (
                      dim.directional && arrow && dirText ? (
                        <View
                          style={[
                            styles.directionTag,
                            {
                              backgroundColor: palette.badgeBg,
                              borderColor: palette.badgeBorder,
                            },
                          ]}
                        >
                          <Text style={[styles.directionArrowMono, { color: palette.badgeText }]}>
                            {arrow}
                          </Text>
                          <Text style={[styles.directionText, { color: palette.badgeText }]}>
                            {dirText}
                          </Text>
                        </View>
                      ) : (
                        <Ionicons color={palette.rowActiveIcon} name="checkmark" size={16} />
                      )
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          </Animated.View>

          <PersonalStealthCurtain space={space} />
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'relative',
    zIndex: 20,
  },
  triggerContainer: {
    alignItems: 'center',
    borderRadius: radius.xs, // 6dp flat crisp toolbar trigger (<= 8dp spec)
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    height: 32,
    overflow: 'hidden',
  },
  triggerCompact: {
    height: 28,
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
  sortButton: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 5, // Optical spacing between sort glyph, label, and monospace arrow
    height: '100%',
    paddingHorizontal: 10, // Compact trigger inset between spacing[2]=8 and spacing[3]=12
  },
  sortButtonCompact: {
    paddingHorizontal: spacing[2],
  },
  filterButton: {
    alignItems: 'center',
    height: '100%',
    justifyContent: 'center',
    paddingHorizontal: 10, // Matches sortButton compact horizontal inset
  },
  filterButtonCompact: {
    paddingHorizontal: spacing[2],
  },
  filterActiveDark: {
    backgroundColor: colors.gallery.sheetDarkActive,
  },
  filterActiveLight: {
    backgroundColor: colors.primary.default,
  },
  divider: {
    height: '44%',
    width: StyleSheet.hairlineWidth,
  },
  triggerText: {
    fontFamily: typography.family.base,
    fontSize: 11.5,
    fontWeight: '600',
    letterSpacing: 0,
  },
  triggerArrowMono: {
    fontFamily: typography.family.monoBold,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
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
    marginBottom: spacing[1.5],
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
  headerHint: {
    fontFamily: typography.family.base,
    fontSize: 11,
    fontWeight: '400',
  },
  closeBtn: {
    alignItems: 'center',
    height: 32,
    justifyContent: 'center',
    marginRight: -spacing[1.5],
    width: 32,
  },
  listContainer: {
    width: '100%',
  },
  sortRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 46, // Single-hand comfortable touch target across 7 compact hairline rows
    paddingVertical: spacing[1.5],
  },
  rowLeft: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: spacing[3],
    minWidth: 0,
  },
  rowLabel: {
    fontFamily: typography.family.base,
    fontSize: 13.5,
    fontWeight: '400',
  },
  rowLabelActive: {
    fontWeight: '600',
  },
  directionTag: {
    alignItems: 'center',
    borderRadius: 6, // Flat compact direction pill (<= 8dp spec)
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 4,
    paddingHorizontal: spacing[2],
    paddingVertical: 4,
  },
  directionArrowMono: {
    fontFamily: typography.family.monoBold,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  directionText: {
    fontFamily: typography.family.mono,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  pressed: {
    opacity: 0.68,
  },
});
