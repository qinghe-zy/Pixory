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
import { GlassPillOverlay, type GallerySurfaceTone, glassPillStyles, glassSurfaceColors } from './GlassPillSurface';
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
  showLayoutToggle = true,
  compact = false,
  space = 'normal',
  tone = 'default',
  leadingSlot,
  trailingSlot,
}: GalleryToolbarRowProps) {
  const isGlass = tone === 'glass';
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
          <>
            <Pressable
              accessibilityLabel={cardPresentation === 'annotated' ? '切换为纯净画廊卡片' : '切换为注记卡片'}
              accessibilityRole="button"
              hitSlop={8}
              onPress={onToggleCardPresentation}
              style={({ pressed }) => [
                styles.iconPill,
                isGlass && (cardPresentation === 'annotated' ? glassPillStyles.activePill : glassPillStyles.idlePill),
                compact && styles.iconPillCompact,
                cardPresentation === 'annotated' && !isGlass && styles.iconPillActive,
                pressed && styles.pressed,
              ]}
            >
              {isGlass ? <GlassPillOverlay active={cardPresentation === 'annotated'} /> : null}
              <Ionicons
                color={
                  isGlass
                    ? cardPresentation === 'annotated'
                      ? glassSurfaceColors.activeText
                      : glassSurfaceColors.idleIcon
                    : cardPresentation === 'annotated'
                      ? colors.text.inverse
                      : colors.text.primary
                }
                name="document-text-outline"
                size={compact ? 13 : 14}
              />
            </Pressable>
            {isGlass && (showLayoutToggle || onToggleSelectionMode) ? (
              <View style={glassPillStyles.verticalDivider} />
            ) : null}
          </>
        ) : null}

        {showLayoutToggle ? (
          <>
            <LayoutMenuButton
              compact={compact}
              densityState={densityState}
              onChangeDensityState={onChangeDensityState}
              onChangeViewMode={onChangeViewMode}
              space={space}
              tone={tone}
              viewMode={viewMode}
            />
            {isGlass && onToggleSelectionMode ? (
              <View style={glassPillStyles.verticalDivider} />
            ) : null}
          </>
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
  iconPill: {
    alignItems: 'center',
    backgroundColor: colors.background.soft,
    borderColor: colors.border.subtle,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    height: 32,
    justifyContent: 'center',
    width: 32,
  },
  iconPillCompact: {
    height: 28,
    width: 28,
  },
  iconPillActive: {
    backgroundColor: colors.primary.default,
    borderColor: colors.primary.default,
  },
  pressed: {
    opacity: 0.72,
  },
});
