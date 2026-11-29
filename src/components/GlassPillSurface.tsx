import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { radius, spacing } from '../design/tokens';

export type GallerySurfaceTone = 'default' | 'glass';

export const glassSurfaceColors = {
  // Smoked translucent glass base ensures white glyphs & labels stay legible even over #FFFFFF covers
  idleFill: 'rgba(18, 22, 30, 0.36)',
  openFill: 'rgba(18, 22, 30, 0.52)',
  border: 'rgba(255, 255, 255, 0.28)',
  divider: 'rgba(255, 255, 255, 0.28)',
  activeFill: '#FFFFFF',
  activeBorder: '#FFFFFF',
  activeText: '#111827',
  idleText: '#FFFFFF',
  idleIcon: 'rgba(255, 255, 255, 0.96)',
  highlightGradient: ['rgba(255, 255, 255, 0.18)', 'rgba(255, 255, 255, 0.02)'] as const,
} as const;

export const glassTypographyShadow = {
  textShadowColor: 'rgba(12, 16, 24, 0.38)',
  textShadowOffset: { width: 0, height: 1 },
  textShadowRadius: 3,
} as const;

export const glassPillStyles = StyleSheet.create({
  idlePill: {
    backgroundColor: glassSurfaceColors.idleFill,
    borderColor: glassSurfaceColors.border,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth * 1.5,
    overflow: 'hidden',
  },
  openPill: {
    backgroundColor: glassSurfaceColors.openFill,
    borderColor: 'rgba(255, 255, 255, 0.42)',
  },
  activePill: {
    backgroundColor: glassSurfaceColors.activeFill,
    borderColor: glassSurfaceColors.activeBorder,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth * 1.5,
  },
  verticalDivider: {
    backgroundColor: glassSurfaceColors.divider,
    height: 16,
    marginHorizontal: 2, // Sub-4dp hairline divider spacing (smallest spacing token is 4)
    width: StyleSheet.hairlineWidth,
  },
});

export function GlassPillOverlay({
  active = false,
  pillRadius = radius.pill,
}: {
  active?: boolean;
  pillRadius?: number;
}) {
  if (active) {
    return null;
  }
  return (
    <LinearGradient
      colors={glassSurfaceColors.highlightGradient}
      end={{ x: 0.5, y: 1 }}
      pointerEvents="none"
      start={{ x: 0.2, y: 0 }}
      style={[StyleSheet.absoluteFill, { borderRadius: pillRadius }]}
    />
  );
}

export function GlassPillSurface({
  active = false,
  children,
  style,
}: {
  active?: boolean;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[active ? glassPillStyles.activePill : glassPillStyles.idlePill, style]}>
      <GlassPillOverlay active={active} />
      {children}
    </View>
  );
}
