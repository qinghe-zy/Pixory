import { Ionicons } from '@expo/vector-icons';
import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { colors, radius, spacing } from '../design/tokens';
import { GlassPillOverlay, type GallerySurfaceTone, glassPillStyles, glassSurfaceColors } from './GlassPillSurface';

export interface GallerySelectTriggerButtonProps {
  onPress: () => void;
  disabled?: boolean;
  compact?: boolean;
  tone?: GallerySurfaceTone;
}

/**
 * Icon-only entry button for gallery multi-selection (replaces "选择" text pill).
 */
export const GallerySelectTriggerButton = memo(function GallerySelectTriggerButton({
  onPress,
  disabled = false,
  compact = false,
  tone = 'default',
}: GallerySelectTriggerButtonProps) {
  const isGlass = tone === 'glass';
  return (
    <Pressable
      accessibilityLabel="进入多选"
      accessibilityRole="button"
      disabled={disabled}
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [
        styles.iconButton,
        isGlass && glassPillStyles.idlePill,
        compact && styles.iconButtonCompact,
        disabled && styles.disabled,
        pressed && !disabled && styles.pressed,
      ]}
    >
      {isGlass ? <GlassPillOverlay /> : null}
      <Ionicons
        color={isGlass ? glassSurfaceColors.idleIcon : colors.text.primary}
        name="checkbox-outline"
        size={compact ? 16 : 17}
      />
    </Pressable>
  );
});

export interface GallerySelectAllIconButtonProps {
  allSelected: boolean;
  onPress: () => void;
  disabled?: boolean;
  compact?: boolean;
  tone?: GallerySurfaceTone;
}

/**
 * Icon-only toggle button for Select All / Deselect All (replaces "全选" / "取消全选").
 */
export const GallerySelectAllIconButton = memo(function GallerySelectAllIconButton({
  allSelected,
  onPress,
  disabled = false,
  compact = false,
  tone = 'default',
}: GallerySelectAllIconButtonProps) {
  const isGlass = tone === 'glass';
  return (
    <Pressable
      accessibilityLabel={allSelected ? '取消全选' : '全选'}
      accessibilityRole="button"
      accessibilityState={{ selected: allSelected }}
      disabled={disabled}
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [
        styles.iconButton,
        isGlass && (allSelected ? glassPillStyles.activePill : glassPillStyles.idlePill),
        compact && styles.iconButtonCompact,
        allSelected && !isGlass && styles.iconButtonActive,
        disabled && styles.disabled,
        pressed && !disabled && styles.pressed,
      ]}
    >
      {isGlass ? <GlassPillOverlay active={allSelected} /> : null}
      <Ionicons
        color={
          isGlass
            ? allSelected
              ? glassSurfaceColors.activeText
              : glassSurfaceColors.idleIcon
            : allSelected
              ? colors.text.inverse
              : colors.text.primary
        }
        name={allSelected ? 'checkmark-done' : 'checkmark-done-outline'}
        size={compact ? 16 : 17}
      />
    </Pressable>
  );
});

export interface GalleryCompleteSelectionIconButtonProps {
  onPress: () => void;
  compact?: boolean;
  accessibilityLabel?: string;
  tone?: GallerySurfaceTone;
}

/**
 * Icon-only exit button for active multi-selection (replaces "完成" / "取消").
 * Uses a neutral close glyph so it is clearly distinct from Select All ("checkmark-done").
 */
export const GalleryCompleteSelectionIconButton = memo(function GalleryCompleteSelectionIconButton({
  onPress,
  compact = false,
  accessibilityLabel = '退出多选',
  tone = 'default',
}: GalleryCompleteSelectionIconButtonProps) {
  const isGlass = tone === 'glass';
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [
        styles.iconButton,
        isGlass && glassPillStyles.idlePill,
        compact && styles.iconButtonCompact,
        pressed && styles.pressed,
      ]}
    >
      {isGlass ? <GlassPillOverlay /> : null}
      <Ionicons
        color={isGlass ? glassSurfaceColors.idleIcon : colors.text.primary}
        name="close"
        size={compact ? 16 : 18}
      />
    </Pressable>
  );
});

export interface GallerySelectionModeActionsProps {
  allSelected: boolean;
  onToggleSelectAll: () => void;
  onComplete: () => void;
  selectAllDisabled?: boolean;
  compact?: boolean;
  tone?: GallerySurfaceTone;
}

/**
 * Paired icon actions rendered in place of "完成 + 全选/取消全选" text buttons.
 */
export const GallerySelectionModeActions = memo(function GallerySelectionModeActions({
  allSelected,
  onToggleSelectAll,
  onComplete,
  selectAllDisabled = false,
  compact = false,
  tone = 'default',
}: GallerySelectionModeActionsProps) {
  return (
    <View style={styles.pairRow}>
      <GallerySelectAllIconButton
        allSelected={allSelected}
        compact={compact}
        disabled={selectAllDisabled}
        onPress={onToggleSelectAll}
        tone={tone}
      />
      <GalleryCompleteSelectionIconButton compact={compact} onPress={onComplete} tone={tone} />
    </View>
  );
});

const styles = StyleSheet.create({
  pairRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
  },
  iconButton: {
    alignItems: 'center',
    backgroundColor: colors.background.soft,
    borderColor: colors.border.subtle,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    height: 32,
    justifyContent: 'center',
    width: 32,
  },
  iconButtonCompact: {
    height: 28,
    width: 28,
  },
  iconButtonActive: {
    backgroundColor: colors.primary.default,
    borderColor: colors.primary.default,
  },
  disabled: {
    opacity: 0.45,
  },
  pressed: {
    opacity: 0.72,
  },
});
