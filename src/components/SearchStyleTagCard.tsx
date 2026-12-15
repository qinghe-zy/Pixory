import { Ionicons } from '@expo/vector-icons';
import { memo, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { colors, radius, shadows, spacing, typography } from '../design/tokens';
import {
  GlassPillOverlay,
  glassPillStyles,
  glassSurfaceColors,
  glassTypographyShadow,
  type GallerySurfaceTone,
} from './GlassPillSurface';

export interface SearchStyleTagCardProps {
  name: string;
  count: number;
  labelNode?: ReactNode;
  variant?: 'pill' | 'card';
  selected?: boolean;
  isSelectionMode?: boolean;
  tone?: GallerySurfaceTone;
  onPress: () => void;
  onLongPress?: () => void;
  style?: StyleProp<ViewStyle>;
}

/**
 * Shared elevated white tag card/pill following Pixory's Global Search card language,
 * with an optional smoked translucent `tone="glass"` variant for immersive gallery surfaces.
 */
export const SearchStyleTagCard = memo(function SearchStyleTagCard({
  name,
  count,
  labelNode,
  variant = 'card',
  selected = false,
  isSelectionMode = false,
  tone = 'default',
  onPress,
  onLongPress,
  style,
}: SearchStyleTagCardProps) {
  const isCard = variant === 'card';
  const isGlass = tone === 'glass';

  return (
    <Pressable
      accessibilityLabel={`标签 ${name}，共 ${count} 项${selected ? '，已选中' : ''}`}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onLongPress={onLongPress}
      onPress={onPress}
      style={({ pressed }) => [
        isCard ? styles.cardContainer : styles.pillContainer,
        isGlass && (
          selected
            ? [styles.glassSelectedContainer, glassPillStyles.activePill, isCard && styles.glassCardRadius]
            : [isCard ? styles.glassCardContainer : styles.glassPillContainer]
        ),
        !isGlass && selected && styles.selectedContainer,
        pressed && styles.pressed,
        style,
      ]}
    >
      {isGlass ? <GlassPillOverlay active={selected} pillRadius={isCard ? radius.md : radius.pill} /> : null}
      <View style={isCard ? styles.cardLeft : styles.pillLeft}>
        <Text
          style={[
            styles.hashPrefix,
            isGlass
              ? selected
                ? styles.hashPrefixGlassSelected
                : styles.hashPrefixGlass
              : selected && styles.hashPrefixSelected,
          ]}
        >
          #
        </Text>
        {labelNode ? (
          <View style={isCard ? styles.labelWrapCard : styles.labelWrapPill}>{labelNode}</View>
        ) : (
          <Text
            ellipsizeMode="tail"
            numberOfLines={1}
            style={[
              isCard ? styles.cardTitle : styles.pillTitle,
              isGlass
                ? selected
                  ? styles.titleGlassSelected
                  : [styles.titleGlass, glassTypographyShadow]
                : selected && styles.titleSelected,
            ]}
          >
            {name}
          </Text>
        )}
      </View>

      <View style={styles.rightCluster}>
        <View
          style={[
            styles.countBox,
            isGlass
              ? selected
                ? styles.countBoxGlassSelected
                : styles.countBoxGlass
              : selected && styles.countBoxSelected,
          ]}
        >
          <Text
            style={[
              styles.countText,
              isGlass
                ? selected
                  ? styles.countTextGlassSelected
                  : styles.countTextGlass
                : selected && styles.countTextSelected,
            ]}
          >
            {count}
          </Text>
        </View>
        {isSelectionMode ? (
          <Ionicons
            color={
              isGlass
                ? selected
                  ? glassSurfaceColors.activeText
                  : 'rgba(255, 255, 255, 0.62)'
                : selected
                  ? colors.primary.active
                  : colors.text.tertiary
            }
            name={selected ? 'checkmark-circle' : 'ellipse-outline'}
            size={16}
          />
        ) : null}
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  cardContainer: {
    ...shadows.sm,
    alignItems: 'center',
    backgroundColor: colors.background.surface,
    borderColor: 'rgba(15, 17, 21, 0.06)',
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[2],
    justifyContent: 'space-between',
    minHeight: 44,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  pillContainer: {
    ...shadows.sm,
    alignItems: 'center',
    backgroundColor: colors.background.surface,
    borderColor: 'rgba(15, 17, 21, 0.06)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[1.5],
    minHeight: 34,
    paddingHorizontal: spacing[3],
    paddingVertical: 6,
  },
  selectedContainer: {
    backgroundColor: colors.background.soft,
    borderColor: colors.primary.active,
    borderWidth: 1,
  },
  pressed: {
    opacity: 0.84,
    transform: [{ scale: 0.99 }],
  },
  cardLeft: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: 5,
    minWidth: 0,
  },
  pillLeft: {
    alignItems: 'center',
    flexDirection: 'row',
    flexShrink: 1,
    gap: 4,
    minWidth: 0,
  },
  labelWrapCard: {
    flex: 1,
    minWidth: 0,
  },
  labelWrapPill: {
    flexShrink: 1,
    minWidth: 0,
  },
  hashPrefix: {
    color: colors.text.secondary,
    fontFamily: typography.family.mono,
    fontSize: 13,
    fontWeight: '500',
  },
  hashPrefixSelected: {
    color: colors.primary.active,
  },
  cardTitle: {
    color: colors.text.heading,
    flex: 1,
    fontFamily: typography.family.base,
    fontSize: 13.5,
    fontWeight: '500',
    minWidth: 0,
  },
  pillTitle: {
    color: colors.text.heading,
    fontFamily: typography.family.base,
    fontSize: 13,
    fontWeight: '500',
    maxWidth: 156,
  },
  titleSelected: {
    fontWeight: '600',
  },
  rightCluster: {
    alignItems: 'center',
    flexDirection: 'row',
    flexShrink: 0,
    gap: 6,
  },
  countBox: {
    backgroundColor: colors.background.soft,
    borderRadius: radius.xs,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  countBoxSelected: {
    backgroundColor: colors.primary.active,
  },
  countText: {
    color: colors.text.secondary,
    fontFamily: typography.family.mono,
    fontSize: 10.5,
    fontWeight: '500',
  },
  countTextSelected: {
    color: colors.text.inverse,
  },
  glassCardContainer: {
    backgroundColor: glassSurfaceColors.panelFill,
    borderColor: glassSurfaceColors.panelBorder,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth * 1.5,
    elevation: 0,
    overflow: 'hidden',
    shadowOpacity: 0,
  },
  glassPillContainer: {
    backgroundColor: glassSurfaceColors.idleFill,
    borderColor: glassSurfaceColors.border,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth * 1.5,
    elevation: 0,
    overflow: 'hidden',
    shadowOpacity: 0,
  },
  glassSelectedContainer: {
    elevation: 0,
    shadowOpacity: 0,
  },
  glassCardRadius: {
    borderRadius: radius.md,
  },
  hashPrefixGlass: {
    color: 'rgba(255, 255, 255, 0.62)',
  },
  hashPrefixGlassSelected: {
    color: 'rgba(17, 24, 39, 0.56)',
  },
  titleGlass: {
    color: glassSurfaceColors.idleText,
  },
  titleGlassSelected: {
    color: glassSurfaceColors.activeText,
    fontWeight: '600',
  },
  countBoxGlass: {
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: radius.pill,
  },
  countBoxGlassSelected: {
    backgroundColor: 'rgba(17, 24, 39, 0.10)',
    borderRadius: radius.pill,
  },
  countTextGlass: {
    color: glassSurfaceColors.idleText,
  },
  countTextGlassSelected: {
    color: glassSurfaceColors.activeText,
    fontWeight: '600',
  },
});
