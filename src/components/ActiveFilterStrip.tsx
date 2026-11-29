import { Ionicons } from '@expo/vector-icons';
import { memo, useCallback } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { colors, radius, rhythm, spacing, typography } from '../design/tokens';
import { type GallerySurfaceTone, glassSurfaceColors, glassTypographyShadow } from './GlassPillSurface';

export interface ActiveFilterChip<K extends string = string> {
  key: K;
  label: string;
  swatchHex?: string;
  icon?: 'close' | 'restore';
}

export interface ActiveFilterNotice {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

export interface ActiveFilterStripProps<K extends string = string> {
  chips: ActiveFilterChip<K>[];
  onRemoveChip: (key: K) => void;
  onClearAll?: () => void;
  resultCount?: number;
  notice?: ActiveFilterNotice | null;
  tone?: GallerySurfaceTone;
}

const CHIP_HIT_SLOP = { top: 8, bottom: 8, left: 2, right: 2 } as const;

/**
 * Compact horizontal filter chip bar showing currently active gallery filters
 * with one-tap per-filter removal, optional color dot swatches, and a reset action.
 */
function ActiveFilterStripImpl<K extends string = string>({
  chips,
  onRemoveChip,
  onClearAll,
  resultCount,
  notice,
  tone = 'default',
}: ActiveFilterStripProps<K>) {
  const isGlass = tone === 'glass';
  const handlePressChip = useCallback(
    (key: K) => {
      onRemoveChip(key);
    },
    [onRemoveChip],
  );

  if (chips.length === 0 && !notice) {
    return null;
  }

  return (
    <View style={styles.container}>
      {chips.length > 0 ? (
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          horizontal
          showsHorizontalScrollIndicator={false}
        >
          {typeof resultCount === 'number' ? (
            <View style={[styles.countBadge, isGlass && styles.glassPillIdle]}>
              <Text style={[styles.countText, isGlass && styles.glassMutedText]}>{resultCount} 项</Text>
            </View>
          ) : null}

          {chips.map((chip) => {
            const isRestore = chip.icon === 'restore';
            return (
              <Pressable
                key={chip.key}
                accessibilityLabel={isRestore ? chip.label : `移除筛选：${chip.label}`}
                accessibilityRole="button"
                hitSlop={CHIP_HIT_SLOP}
                onPress={() => handlePressChip(chip.key)}
                style={({ pressed }) => [
                  styles.chip,
                  isGlass && !isRestore && styles.glassPillIdle,
                  isRestore && styles.restoreChip,
                  pressed && styles.chipPressed,
                ]}
              >
                {chip.swatchHex ? (
                  <View style={[styles.swatchDot, { backgroundColor: chip.swatchHex }]} />
                ) : null}
                <Text
                  numberOfLines={1}
                  style={[
                    styles.chipText,
                    isGlass && !isRestore && styles.glassText,
                    isRestore && styles.restoreChipText,
                  ]}
                >
                  {chip.label}
                </Text>
                <Ionicons
                  color={
                    isRestore
                      ? colors.text.primary
                      : isGlass
                        ? glassSurfaceColors.idleIcon
                        : colors.text.secondary
                  }
                  name={isRestore ? 'swap-vertical-outline' : 'close'}
                  size={12}
                />
              </Pressable>
            );
          })}

          {chips.length >= 2 && onClearAll ? (
            <Pressable
              accessibilityLabel="重置全部筛选"
              accessibilityRole="button"
              hitSlop={CHIP_HIT_SLOP}
              onPress={onClearAll}
              style={({ pressed }) => [
                styles.clearAllButton,
                isGlass && styles.glassPillIdle,
                pressed && styles.chipPressed,
              ]}
            >
              <Text style={[styles.clearAllText, isGlass && styles.glassMutedText]}>重置全部</Text>
            </Pressable>
          ) : null}
        </ScrollView>
      ) : null}
      {notice ? (
        <View style={[styles.noticeRow, isGlass && styles.glassNoticeRow]}>
          <Ionicons
            color={isGlass ? glassSurfaceColors.idleIcon : colors.text.secondary}
            name="information-circle-outline"
            size={14}
          />
          <Text numberOfLines={2} style={[styles.noticeText, isGlass && styles.glassMutedText]}>
            {notice.message}
          </Text>
          {notice.actionLabel && notice.onAction ? (
            <Pressable
              accessibilityLabel={notice.actionLabel}
              accessibilityRole="button"
              hitSlop={CHIP_HIT_SLOP}
              onPress={notice.onAction}
              style={({ pressed }) => [styles.noticeActionBtn, pressed && styles.chipPressed]}
            >
              <Text style={styles.noticeActionText}>{notice.actionLabel}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

export const ActiveFilterStrip = memo(ActiveFilterStripImpl) as <K extends string = string>(
  props: ActiveFilterStripProps<K>,
) => React.ReactElement | null;

const styles = StyleSheet.create({
  container: {
    paddingVertical: spacing[1.5],
  },
  scrollContent: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[1.5],
    paddingHorizontal: spacing[4],
  },
  countBadge: {
    backgroundColor: colors.background.soft,
    borderRadius: radius.pill,
    paddingHorizontal: spacing[2],
    paddingVertical: spacing[1],
  },
  countText: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    fontVariant: ['tabular-nums'],
    fontWeight: '600',
  },
  chip: {
    alignItems: 'center',
    backgroundColor: colors.background.surface,
    borderColor: colors.border.default,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: rhythm.microGap,
    maxWidth: 168,
    minHeight: 28, // Compact visual pill expanded to >= 44dp via vertical CHIP_HIT_SLOP
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1],
  },
  chipPressed: {
    opacity: 0.72,
  },
  restoreChip: {
    backgroundColor: colors.overlay.selectedGold,
    borderColor: colors.text.gold,
  },
  restoreChipText: {
    color: colors.text.primary,
    fontWeight: '600',
  },
  swatchDot: {
    borderColor: colors.border.strong,
    borderRadius: radius.pill,
    borderWidth: 1,
    height: 10, // Compact swatch indicator sized inside 28dp chip
    width: 10,
  },
  chipText: {
    ...typography.textStyles.micro,
    color: colors.text.primary,
    flexShrink: 1,
    fontWeight: '500',
  },
  clearAllButton: {
    alignItems: 'center',
    backgroundColor: colors.background.soft,
    borderRadius: radius.pill,
    justifyContent: 'center',
    minHeight: 28, // Expanded to >= 44dp vertical touch target via CHIP_HIT_SLOP
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1],
  },
  clearAllText: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  noticeRow: {
    alignItems: 'center',
    backgroundColor: colors.background.soft,
    borderRadius: radius.md,
    flexDirection: 'row',
    gap: spacing[1.5],
    marginHorizontal: spacing[4],
    marginTop: spacing[1.5],
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1.5],
  },
  noticeText: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    flex: 1,
  },
  noticeActionBtn: {
    backgroundColor: colors.overlay.selectedGold,
    borderColor: colors.text.gold,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    minHeight: 26, // Expanded vertically to >= 44dp via CHIP_HIT_SLOP
    justifyContent: 'center',
    paddingHorizontal: spacing[2] + 2, // Balanced 10dp pill inset between 8dp and 12dp tokens
    paddingVertical: spacing[1],
  },
  noticeActionText: {
    ...typography.textStyles.micro,
    color: colors.text.primary,
    fontWeight: '600',
  },
  glassPillIdle: {
    backgroundColor: glassSurfaceColors.idleFill,
    borderColor: glassSurfaceColors.border,
    borderWidth: StyleSheet.hairlineWidth * 1.5,
  },
  glassText: {
    color: glassSurfaceColors.idleText,
    ...glassTypographyShadow,
  },
  glassMutedText: {
    color: glassSurfaceColors.idleIcon,
    ...glassTypographyShadow,
  },
  glassNoticeRow: {
    backgroundColor: glassSurfaceColors.idleFill,
    borderColor: glassSurfaceColors.border,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
