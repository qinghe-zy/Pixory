import { memo } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { spacing, typography } from '../design/tokens';

// Explicit 0.5dp architectural hairline ensures consistent razor-crisp visibility on 2x/3x Android DPIs
export const ARCHITECTURAL_HAIRLINE_WIDTH = 0.5;
export const DEFAULT_ARCHITECTURAL_HAIRLINE_COLOR = 'rgba(24, 26, 31, 0.10)';
export const DEFAULT_EYEBROW_COLOR = 'rgba(24, 26, 31, 0.48)';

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
  style?: StyleProp<ViewStyle>;
}

/**
 * Full-bleed architectural section opener ("whitespace + eyebrow + 0.5px hairline")
 * replacing heavy opaque gray divider bands.
 */
export const EditorialSectionHeader = memo(function EditorialSectionHeader({
  title,
  eyebrowColor = DEFAULT_EYEBROW_COLOR,
  hairlineColor = DEFAULT_ARCHITECTURAL_HAIRLINE_COLOR,
  first = false,
  showBottomHairline = true,
  style,
}: EditorialSectionHeaderProps) {
  return (
    <View style={[styles.sectionHeader, first && styles.sectionHeaderFirst, style]}>
      <Text numberOfLines={1} style={[styles.eyebrowText, { color: eyebrowColor }]}>
        {title}
      </Text>
      {showBottomHairline ? <ArchitecturalDivider color={hairlineColor} /> : null}
    </View>
  );
});

const styles = StyleSheet.create({
  divider: {
    height: ARCHITECTURAL_HAIRLINE_WIDTH,
  },
  sectionHeader: {
    paddingTop: spacing[5],
  },
  sectionHeaderFirst: {
    paddingTop: spacing[2],
  },
  eyebrowText: {
    fontFamily: typography.family.base,
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 1.0,
    lineHeight: 15,
    paddingBottom: spacing[2],
    paddingHorizontal: spacing[4],
  },
});
