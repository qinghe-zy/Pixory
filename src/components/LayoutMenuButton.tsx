import { Ionicons } from '@expo/vector-icons';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { PixorySpace } from '../database';
import { colors, metrics, radius, shadows, spacing, typography } from '../design/tokens';
import {
  GlassPillOverlay,
  type GallerySurfaceTone,
  glassPillStyles,
  glassSurfaceColors,
  glassTypographyShadow,
} from './GlassPillSurface';
import { InWindowModal as Modal } from './InWindowModal';
import {
  DEFAULT_GALLERY_DENSITY_STATE,
  GRID_DENSITY_TIERS,
  JUSTIFIED_DENSITY_TIERS,
  MASONRY_DENSITY_TIERS,
  type AssetListViewMode,
  type GalleryDensityState,
  type GridDensityTier,
  type JustifiedDensityTier,
  type MasonryDensityTier,
} from '../utils/galleryDensityPolicy';
import { PersonalStealthCurtain } from './PersonalStealthCurtain';

export interface LayoutMenuButtonProps {
  viewMode: AssetListViewMode;
  densityState?: GalleryDensityState;
  onChangeViewMode: (next: AssetListViewMode) => void;
  onChangeDensityState?: (next: GalleryDensityState) => void;
  compact?: boolean;
  space?: PixorySpace;
  tone?: GallerySurfaceTone;
}

interface LayoutMenuOption {
  key: string;
  section: string;
  label: string;
  viewMode: AssetListViewMode;
  masonryTier?: MasonryDensityTier;
  justifiedTier?: JustifiedDensityTier;
  gridTier?: GridDensityTier;
}

const VIEW_MODE_ICON: Record<AssetListViewMode, keyof typeof Ionicons.glyphMap> = {
  masonry: 'albums-outline',
  justified: 'reorder-two-outline',
  grid: 'grid-outline',
  detail: 'list-outline',
};

function getJustifiedTierLabel(tier: JustifiedDensityTier): string {
  if (tier >= 200) return '宽松等高';
  if (tier <= 115) return '紧凑等高';
  return '标准等高';
}

function getButtonLabel(viewMode: AssetListViewMode, densityState: GalleryDensityState): string {
  if (viewMode === 'masonry') {
    return `${densityState.masonry}列瀑布`;
  }
  if (viewMode === 'justified') {
    return getJustifiedTierLabel(densityState.justified);
  }
  if (viewMode === 'grid') {
    return `${densityState.grid}列宫格`;
  }
  return '列表';
}

/**
 * Unified editorial layout + density dropdown selector mirroring SortMenuButton's
 * measureInWindow viewport clamping and Personal stealth protection.
 */
export const LayoutMenuButton = memo(function LayoutMenuButton({
  viewMode,
  densityState = DEFAULT_GALLERY_DENSITY_STATE,
  onChangeViewMode,
  onChangeDensityState,
  compact = false,
  space = 'normal',
  tone = 'default',
}: LayoutMenuButtonProps) {
  const isGlass = tone === 'glass';
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const statusBarTop = Platform.OS === 'android'
    ? Math.max(StatusBar.currentHeight ?? 0, insets.top)
    : insets.top;
  const safeTop = Math.max(24, statusBarTop + 8);
  const safeBottom = Math.max(24, insets.bottom + 12);
  const [menuVisible, setMenuVisible] = useState(false);
  const [menuPos, setMenuPos] = useState({ top: 0, left: 0, width: 152 });
  const buttonRef = useRef<View>(null);

  const maxMenuHeight = Math.min(380, Math.max(200, windowHeight - safeTop - safeBottom - 24));

  useEffect(() => {
    setMenuVisible(false);
  }, [windowHeight, windowWidth]);

  const hasDensityCallback = Boolean(onChangeDensityState);
  const options: LayoutMenuOption[] = useMemo(
    () =>
      hasDensityCallback
        ? [
            ...MASONRY_DENSITY_TIERS.map((tier) => ({
              key: `masonry-${tier}`,
              section: '瀑布流',
              label: `${tier} 列瀑布流`,
              viewMode: 'masonry' as const,
              masonryTier: tier,
            })),
            ...JUSTIFIED_DENSITY_TIERS.map((tier) => ({
              key: `justified-${tier}`,
              section: '等高自适应',
              label: getJustifiedTierLabel(tier),
              viewMode: 'justified' as const,
              justifiedTier: tier,
            })),
            ...GRID_DENSITY_TIERS.map((tier) => ({
              key: `grid-${tier}`,
              section: '宫格',
              label: `${tier} 列宫格`,
              viewMode: 'grid' as const,
              gridTier: tier,
            })),
            {
              key: 'detail',
              section: '列表',
              label: '详细列表',
              viewMode: 'detail',
            },
          ]
        : [
            { key: 'masonry', section: '排布', label: '瀑布流', viewMode: 'masonry' },
            { key: 'justified', section: '排布', label: '等高自适应', viewMode: 'justified' },
            { key: 'grid', section: '排布', label: '宫格展示', viewMode: 'grid' },
            { key: 'detail', section: '排布', label: '详细列表', viewMode: 'detail' },
          ],
    [hasDensityCallback],
  );

  const isOptionSelected = (opt: LayoutMenuOption): boolean => {
    if (opt.viewMode !== viewMode) return false;
    if (!hasDensityCallback) return true;
    if (opt.masonryTier !== undefined) return densityState.masonry === opt.masonryTier;
    if (opt.justifiedTier !== undefined) return densityState.justified === opt.justifiedTier;
    if (opt.gridTier !== undefined) return densityState.grid === opt.gridTier;
    return true;
  };

  const handleOpen = () => {
    if (menuVisible) {
      setMenuVisible(false);
      return;
    }
    buttonRef.current?.measureInWindow((px, py, w, h) => {
      if (w <= 0 || h <= 0) {
        return;
      }
      const menuWidth = Math.min(Math.max(w, 152), Math.max(152, windowWidth - 24));
      const clampedLeft = Math.max(12, Math.min(px, windowWidth - menuWidth - 12));
      const spaceBelow = windowHeight - safeBottom - (py + h + 4);
      const preferredTop = spaceBelow < Math.min(maxMenuHeight, 220) && py - safeTop > spaceBelow
        ? py - maxMenuHeight - 4
        : py + h + 4;
      const clampedTop = Math.max(safeTop, Math.min(preferredTop, windowHeight - maxMenuHeight - safeBottom));
      setMenuPos({ top: clampedTop, left: clampedLeft, width: menuWidth });
      setMenuVisible(true);
    });
  };

  const handleSelectOption = (opt: LayoutMenuOption) => {
    if (opt.viewMode !== viewMode) {
      onChangeViewMode(opt.viewMode);
    }
    if (onChangeDensityState) {
      if (opt.masonryTier !== undefined && densityState.masonry !== opt.masonryTier) {
        onChangeDensityState({ ...densityState, masonry: opt.masonryTier });
      } else if (opt.justifiedTier !== undefined && densityState.justified !== opt.justifiedTier) {
        onChangeDensityState({ ...densityState, justified: opt.justifiedTier });
      } else if (opt.gridTier !== undefined && densityState.grid !== opt.gridTier) {
        onChangeDensityState({ ...densityState, grid: opt.gridTier });
      }
    }
    setMenuVisible(false);
  };

  const buttonLabel = getButtonLabel(viewMode, densityState);

  return (
    <View collapsable={false} ref={buttonRef} style={styles.wrap}>
      <Pressable
        accessibilityLabel={`选择排布方式（当前：${buttonLabel}）`}
        accessibilityRole="button"
        hitSlop={8}
        onPress={handleOpen}
        style={({ pressed }) => [
          styles.pillButton,
          isGlass && glassPillStyles.idlePill,
          compact && styles.pillButtonCompact,
          menuVisible && (isGlass ? glassPillStyles.openPill : styles.pillButtonOpen),
          pressed && styles.pressed,
        ]}
      >
        {isGlass ? <GlassPillOverlay /> : null}
        <Ionicons
          color={
            isGlass
              ? glassSurfaceColors.idleIcon
              : menuVisible
                ? colors.text.heading
                : colors.text.secondary
          }
          name={VIEW_MODE_ICON[viewMode]}
          size={compact ? 13 : 14}
        />
        <Text
          numberOfLines={1}
          style={[
            styles.pillText,
            isGlass && styles.glassPillText,
            compact && styles.pillTextCompact,
            menuVisible && !isGlass && styles.pillTextActive,
          ]}
        >
          {buttonLabel}
        </Text>
        <Ionicons
          color={
            isGlass
              ? glassSurfaceColors.idleIcon
              : menuVisible
                ? colors.text.heading
                : colors.text.tertiary
          }
          name="chevron-down"
          size={compact ? 11 : 12}
        />
      </Pressable>

      <Modal
        animationType="fade"
        onRequestClose={() => setMenuVisible(false)}
        statusBarTranslucent
        transparent
        visible={menuVisible}
      >
        <View style={styles.modalHost}>
          <Pressable
            accessibilityLabel="关闭排布选择"
            onPress={() => setMenuVisible(false)}
            style={StyleSheet.absoluteFill}
          />
          <View
            style={[
              styles.menu,
              {
                top: menuPos.top,
                left: menuPos.left,
                width: menuPos.width,
                maxHeight: maxMenuHeight,
              },
            ]}
          >
            <ScrollView nestedScrollEnabled showsVerticalScrollIndicator={false}>
              {options.map((opt, idx) => {
                const selected = isOptionSelected(opt);
                const prevSection = idx > 0 ? options[idx - 1].section : null;
                const showSectionHeader = Boolean(onChangeDensityState && opt.section !== prevSection);
                return (
                  <View key={opt.key}>
                    {showSectionHeader ? (
                      <Text style={styles.sectionHeader}>{opt.section}</Text>
                    ) : null}
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => handleSelectOption(opt)}
                      style={({ pressed }) => [
                        styles.menuRow,
                        selected && styles.menuRowActive,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text
                        numberOfLines={1}
                        style={[styles.menuText, selected && styles.menuTextActive]}
                      >
                        {opt.label}
                      </Text>
                      {selected ? (
                        <Ionicons color={colors.text.heading} name="checkmark" size={15} />
                      ) : null}
                    </Pressable>
                  </View>
                );
              })}
            </ScrollView>
          </View>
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
  modalHost: {
    flex: 1,
  },
  pillButton: {
    alignItems: 'center',
    backgroundColor: colors.background.soft,
    borderColor: colors.border.subtle,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 4,
    height: 32,
    paddingHorizontal: spacing[3],
  },
  pillButtonCompact: {
    height: 28,
    paddingHorizontal: spacing[2],
  },
  pillButtonOpen: {
    backgroundColor: colors.border.subtle,
  },
  pillText: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    fontWeight: '700',
  },
  glassPillText: {
    color: glassSurfaceColors.idleText,
    ...glassTypographyShadow,
  },
  pillTextCompact: {
    fontSize: 11,
  },
  pillTextActive: {
    color: colors.text.heading,
  },
  pressed: {
    opacity: 0.72,
  },
  menu: {
    ...shadows.md,
    backgroundColor: colors.background.surface,
    borderColor: colors.border.subtle,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    paddingVertical: spacing[1],
    position: 'absolute',
  },
  sectionHeader: {
    ...typography.textStyles.micro,
    color: colors.text.tertiary,
    fontSize: 10,
    fontWeight: '700',
    paddingHorizontal: spacing[3],
    paddingTop: spacing[1.5],
    paddingBottom: 2,
  },
  menuRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: metrics.minTouchSize,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1.5],
  },
  menuRowActive: {
    backgroundColor: colors.background.soft,
  },
  menuText: {
    ...typography.textStyles.caption,
    color: colors.text.primary,
    flex: 1,
    fontWeight: '500',
  },
  menuTextActive: {
    color: colors.text.heading,
    fontWeight: '700',
  },
});
