import { memo, type ReactNode } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { colors, spacing, typography } from '../design/tokens';

// Explicit 0.5dp architectural hairline for headers/borders; list row dividers default to StyleSheet.hairlineWidth
export const ARCHITECTURAL_HAIRLINE_WIDTH = 0.5;
export const LIST_HAIRLINE_WIDTH = StyleSheet.hairlineWidth;
export const DEFAULT_ARCHITECTURAL_HAIRLINE_COLOR = colors.list.hairline;
export const DEFAULT_EYEBROW_COLOR = colors.list.inkMuted;

export interface ArchitecturalDividerProps {
  /** Left inset matching the row's text left edge so hairlines never cut across avatars or icons. */
  insetLeft?: number;
  insetRight?: number;
  color?: string;
  style?: StyleProp<ViewStyle>;
}

export const ArchitecturalDivider = memo(function ArchitecturalDivider({
  insetLeft = 0,
  insetRight = 0,
  color = DEFAULT_ARCHITECTURAL_HAIRLINE_COLOR,
  style,
}: ArchitecturalDividerProps) {
  return (
    <View
      pointerEvents="none"
      style={[
        styles.divider,
        {
          backgroundColor: color,
          marginLeft: insetLeft,
          marginRight: insetRight,
        },
        style,
      ]}
    />
  );
});

export interface EditorialSectionHeaderProps {
  title: string;
  eyebrowColor?: string;
  hairlineColor?: string;
  /** Compact top spacing for the very first section in a scroll container. */
  first?: boolean;
  showBottomHairline?: boolean;
  /** Optional right-aligned compact control (e.g. inline search trigger on AiHomeScreen). */
  rightAccessory?: ReactNode;
  style?: StyleProp<ViewStyle>;
}

/**
 * Full-bleed architectural section opener ("whitespace + eyebrow + hairline")
 * replacing heavy opaque gray divider bands.
 */
export const EditorialSectionHeader = memo(function EditorialSectionHeader({
  title,
  eyebrowColor = DEFAULT_EYEBROW_COLOR,
  hairlineColor = DEFAULT_ARCHITECTURAL_HAIRLINE_COLOR,
  first = false,
  showBottomHairline = true,
  rightAccessory,
  style,
}: EditorialSectionHeaderProps) {
  return (
    <View style={[styles.sectionHeader, first && styles.sectionHeaderFirst, style]}>
      <View style={styles.headerRow}>
        <Text numberOfLines={1} style={[styles.eyebrowText, { color: eyebrowColor }]}>
          {title}
        </Text>
        {rightAccessory ? <View style={styles.rightAccessoryWrap}>{rightAccessory}</View> : null}
      </View>
      {showBottomHairline ? (
        <ArchitecturalDivider color={hairlineColor} insetLeft={spacing[4]} insetRight={spacing[4]} />
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  divider: {
    height: LIST_HAIRLINE_WIDTH,
  },
  sectionHeader: {
    paddingTop: spacing[6],
  },
  sectionHeaderFirst: {
    paddingTop: spacing[3],
  },
  headerRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: spacing[2],
    paddingHorizontal: spacing[4],
  },
  eyebrowText: {
    fontFamily: typography.family.sansMedium,
    fontSize: 11,
    fontWeight: '600',
    includeFontPadding: false,
    letterSpacing: 1.0,
    lineHeight: 15,
  },
  rightAccessoryWrap: {
    alignItems: 'center',
    flexDirection: 'row',
  },
});
