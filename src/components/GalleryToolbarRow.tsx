import { Ionicons } from '@expo/vector-icons';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import type { ImageSortOrder, PixorySpace } from '../database';
import { colors, radius, spacing } from '../design/tokens';
import {
  DEFAULT_GALLERY_DENSITY_STATE,
  type AssetCardPresentationMode,
  type AssetListViewMode,
  type GalleryDensityState,
} from '../utils/galleryDensityPolicy';
import {
  GalleryCompleteSelectionIconButton,
  GallerySelectionModeActions,
  GallerySelectTriggerButton,
} from './GallerySelectionActions';
import type { GallerySurfaceTone } from './GlassPillSurface';
import { LayoutMenuButton } from './LayoutMenuButton';
import { SortMenuButton } from './SortMenuButton';

export interface GalleryToolbarRowProps {
  viewMode: AssetListViewMode;
  onChangeViewMode: (next: AssetListViewMode) => void;
  densityState?: GalleryDensityState;
  onChangeDensityState?: (next: GalleryDensityState) => void;
  cardPresentation?: AssetCardPresentationMode;
  onToggleCardPresentation?: () => void;
  sortOrder?: ImageSortOrder;
  onChangeSortOrder?: (next: ImageSortOrder) => void;
  onFilterPress?: () => void;
  hasActiveFilters?: boolean;
  isSelectionMode?: boolean;
  onToggleSelectionMode?: () => void;
  allSelected?: boolean;
  onToggleSelectAll?: () => void;
  selectionDisabled?: boolean;
  onOpenContactSheet?: () => void;
  showLayoutToggle?: boolean;
  compact?: boolean;
  space?: PixorySpace;
  tone?: GallerySurfaceTone;
  leadingSlot?: ReactNode;
  trailingSlot?: ReactNode;
}

/**
 * High-cohesion editorial gallery toolbar shared across all gallery screens
 * separating sort, layout dropdown, optional 2-col annotation toggle, and icon selection controls.
 */
export function GalleryToolbarRow({
  viewMode,
  onChangeViewMode,
  densityState = DEFAULT_GALLERY_DENSITY_STATE,
  onChangeDensityState,
  cardPresentation = 'pure',
  onToggleCardPresentation,
  sortOrder,
  onChangeSortOrder,
  onFilterPress,
  hasActiveFilters = false,
  isSelectionMode = false,
  onToggleSelectionMode,
  allSelected = false,
  onToggleSelectAll,
  selectionDisabled = false,
  onOpenContactSheet,
  showLayoutToggle = true,
  compact = false,
  space = 'normal',
  tone = 'default',
  leadingSlot,
  trailingSlot,
}: GalleryToolbarRowProps) {
  const isDarkToolbar = tone === 'glass';
  const showAnnotatedToggle =
    Boolean(onToggleCardPresentation) &&
    viewMode === 'masonry' &&
    densityState.masonry === 2;

  return (
    <View style={styles.row}>
      <View style={styles.leftGroup}>
        {leadingSlot}
        {sortOrder && onChangeSortOrder ? (
          <SortMenuButton
            compact={compact}
            hasActiveFilters={hasActiveFilters}
            onChange={onChangeSortOrder}
            onFilterPress={onFilterPress}
            orderBy={sortOrder}
            space={space}
            tone={tone}
          />
        ) : null}
      </View>

      <View style={styles.rightGroup}>
        {showAnnotatedToggle ? (
          <Pressable
            accessibilityLabel={cardPresentation === 'annotated' ? '切换为纯净画廊卡片' : '切换为注记卡片'}
            accessibilityRole="button"
            hitSlop={8}
            onPress={onToggleCardPresentation}
            style={({ pressed }) => [
              styles.iconButton,
              isDarkToolbar ? styles.iconButtonDark : styles.iconButtonLight,
              compact && styles.iconButtonCompact,
              cardPresentation === 'annotated' &&
                (isDarkToolbar ? styles.iconButtonDarkActive : styles.iconButtonLightActive),
              pressed && styles.pressed,
            ]}
          >
            <Ionicons
              color={
                isDarkToolbar
                  ? cardPresentation === 'annotated'
                    ? colors.gallery.sheetDarkBg
                    : 'rgba(244, 244, 242, 0.88)'
                  : cardPresentation === 'annotated'
                    ? colors.text.inverse
                    : colors.gallery.inkPrimary
              }
              name="document-text-outline"
              size={compact ? 13 : 14}
            />
          </Pressable>
        ) : null}

        {onOpenContactSheet && !isSelectionMode ? (
          <Pressable
            accessibilityLabel="打开 35mm 光学接触表"
            accessibilityRole="button"
            hitSlop={8}
            onPress={onOpenContactSheet}
            style={({ pressed }) => [
              styles.iconButton,
              isDarkToolbar ? styles.iconButtonDark : styles.iconButtonLight,
              compact && styles.iconButtonCompact,
              pressed && styles.pressed,
            ]}
          >
            <Ionicons
              color={isDarkToolbar ? 'rgba(244, 244, 242, 0.88)' : colors.gallery.inkPrimary}
              name="film-outline"
              size={compact ? 13 : 14}
            />
          </Pressable>
        ) : null}

        {showLayoutToggle ? (
          <LayoutMenuButton
            compact={compact}
            densityState={densityState}
            onChangeDensityState={onChangeDensityState}
            onChangeViewMode={onChangeViewMode}
            onOpenContactSheet={onOpenContactSheet}
            space={space}
            tone={tone}
            viewMode={viewMode}
          />
        ) : null}

        {onToggleSelectionMode ? (
          isSelectionMode ? (
            onToggleSelectAll ? (
              <GallerySelectionModeActions
                allSelected={allSelected}
                compact={compact}
                onComplete={onToggleSelectionMode}
                onToggleSelectAll={onToggleSelectAll}
                selectAllDisabled={selectionDisabled}
                tone={tone}
              />
            ) : (
              <GalleryCompleteSelectionIconButton
                compact={compact}
                onPress={onToggleSelectionMode}
                tone={tone}
              />
            )
          ) : (
            <GallerySelectTriggerButton
              compact={compact}
              disabled={selectionDisabled}
              onPress={onToggleSelectionMode}
              tone={tone}
            />
          )
        ) : null}

        {trailingSlot}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[1.5],
  },
  leftGroup: {
    alignItems: 'center',
    flexDirection: 'row',
    flexShrink: 1,
    gap: spacing[2],
  },
  rightGroup: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
  },
  iconButton: {
    alignItems: 'center',
    borderRadius: radius.xs, // 6dp flat crisp toolbar icon matching Sort & Layout triggers
    borderWidth: StyleSheet.hairlineWidth,
    height: 32,
    justifyContent: 'center',
    width: 32,
  },
  iconButtonCompact: {
    height: 28,
    width: 28,
  },
  iconButtonDark: {
    backgroundColor: 'rgba(18, 18, 20, 0.56)',
    borderColor: 'rgba(255, 255, 255, 0.16)',
  },
  iconButtonDarkActive: {
    backgroundColor: colors.gallery.sheetDarkActive,
    borderColor: colors.gallery.sheetDarkActive,
  },
  iconButtonLight: {
    backgroundColor: colors.gallery.sheetLightWell,
    borderColor: colors.gallery.sheetLightHairline,
  },
  iconButtonLightActive: {
    backgroundColor: colors.primary.default,
    borderColor: colors.primary.default,
  },
  pressed: {
    opacity: 0.72,
  },
});
