import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { radius, shadows } from '../design/tokens';

export type GallerySurfaceTone = 'default' | 'glass';

export const glassSurfaceColors = {
  // Smoked translucent glass base ensures white glyphs & labels stay legible even over #FFFFFF covers
  idleFill: 'rgba(18, 22, 30, 0.36)',
  panelFill: 'rgba(18, 22, 30, 0.30)',
  frostedPanelFill: 'rgba(255, 255, 255, 0.16)',
  openFill: 'rgba(18, 22, 30, 0.50)',
  border: 'rgba(255, 255, 255, 0.30)',
  panelBorder: 'rgba(255, 255, 255, 0.24)',
  divider: 'rgba(255, 255, 255, 0.24)',
  activeFill: '#FFFFFF',
  activeBorder: '#FFFFFF',
  activeText: '#111827',
  idleText: '#FFFFFF',
  idleSubtext: 'rgba(255, 255, 255, 0.74)',
  idleIcon: 'rgba(255, 255, 255, 0.96)',
  iconWellFill: 'rgba(255, 255, 255, 0.14)',
  highlightGradient: [
    'rgba(255, 255, 255, 0.22)',
    'rgba(255, 255, 255, 0.05)',
    'rgba(255, 255, 255, 0.00)',
  ] as const,
  panelHighlightGradient: [
    'rgba(255, 255, 255, 0.18)',
    'rgba(255, 255, 255, 0.03)',
    'rgba(0, 0, 0, 0.04)',
  ] as const,
} as const;

export const glassMenuColors = {
  // Deep smoked glass keeps menu items crisp and legible over bright or dark artwork
  background: 'rgba(20, 25, 35, 0.90)',
  border: 'rgba(255, 255, 255, 0.24)',
  scrim: 'rgba(8, 11, 18, 0.24)',
  divider: 'rgba(255, 255, 255, 0.12)',
  sectionTitle: 'rgba(255, 255, 255, 0.54)',
  itemText: 'rgba(255, 255, 255, 0.92)',
  itemTextActive: '#FFFFFF',
  itemIcon: 'rgba(255, 255, 255, 0.88)',
  itemIconSelected: '#FFFFFF',
  danger: '#FCA5A5',
  activeRowFill: 'rgba(255, 255, 255, 0.16)',
  pressedRowFill: 'rgba(255, 255, 255, 0.10)',
  highlightGradient: [
    'rgba(255, 255, 255, 0.14)',
    'rgba(255, 255, 255, 0.02)',
    'rgba(0, 0, 0, 0.06)',
  ] as const,
} as const;

export const glassSkeletonColors = {
  tileFill: 'rgba(255, 255, 255, 0.12)',
  tileBorder: 'rgba(255, 255, 255, 0.16)',
  cardFill: 'rgba(18, 22, 30, 0.28)',
  cardBorder: 'rgba(255, 255, 255, 0.18)',
  innerBlock: 'rgba(255, 255, 255, 0.16)',
  innerSubtle: 'rgba(255, 255, 255, 0.10)',
} as const;

export const glassTypographyShadow = {
  textShadowColor: 'rgba(12, 16, 24, 0.36)',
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
    borderColor: 'rgba(255, 255, 255, 0.44)',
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

export const glassMenuStyles = StyleSheet.create({
  menu: {
    backgroundColor: glassMenuColors.background,
    borderColor: glassMenuColors.border,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth * 1.5,
    elevation: 0,
    overflow: 'hidden',
  },
  scrim: {
    backgroundColor: glassMenuColors.scrim,
  },
  activeRow: {
    backgroundColor: glassMenuColors.activeRowFill,
    borderRadius: radius.sm,
  },
  pressedRow: {
    backgroundColor: glassMenuColors.pressedRowFill,
  },
  divider: {
    borderTopColor: glassMenuColors.divider,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});

export const glassPanelStyles = StyleSheet.create({
  smokedPanel: {
    backgroundColor: glassSurfaceColors.panelFill,
    borderColor: glassSurfaceColors.panelBorder,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth * 1.5,
    overflow: 'hidden',
  },
  frostedPanel: {
    backgroundColor: glassSurfaceColors.frostedPanelFill,
    borderColor: glassSurfaceColors.border,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth * 1.5,
    overflow: 'hidden',
  },
  switchTrackOff: {
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
    borderColor: 'rgba(255, 255, 255, 0.28)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth * 1.5,
    height: 28,
    justifyContent: 'center',
    paddingHorizontal: 3, // Optical thumb inset inside 28dp capsule track
    width: 48,
  },
  switchTrackOn: {
    backgroundColor: glassSurfaceColors.activeFill,
    borderColor: glassSurfaceColors.activeBorder,
  },
  switchThumb: {
    ...shadows.xs,
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    borderRadius: radius.pill,
    height: 20,
    width: 20,
  },
  switchThumbOn: {
    backgroundColor: glassSurfaceColors.activeText,
  },
  switchDisabled: {
    opacity: 0.45,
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
      locations={[0, 0.45, 1]}
      pointerEvents="none"
      start={{ x: 0.18, y: 0 }}
      style={[StyleSheet.absoluteFill, { borderRadius: pillRadius }]}
    />
  );
}

export function GlassMenuOverlay({ menuRadius = radius.lg }: { menuRadius?: number }) {
  return (
    <LinearGradient
      colors={glassMenuColors.highlightGradient}
      end={{ x: 0.5, y: 1 }}
      locations={[0, 0.36, 1]}
      pointerEvents="none"
      start={{ x: 0.12, y: 0 }}
      style={[StyleSheet.absoluteFill, { borderRadius: menuRadius }]}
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

export function GlassPanelSurface({
  children,
  panelRadius = radius.md,
  style,
  variant = 'smoked',
}: {
  children: ReactNode;
  panelRadius?: number;
  style?: StyleProp<ViewStyle>;
  variant?: 'smoked' | 'frosted';
}) {
  return (
    <View
      style={[
        variant === 'frosted' ? glassPanelStyles.frostedPanel : glassPanelStyles.smokedPanel,
        { borderRadius: panelRadius },
        style,
      ]}
    >
      <LinearGradient
        colors={glassSurfaceColors.panelHighlightGradient}
        end={{ x: 0.5, y: 1 }}
        locations={[0, 0.42, 1]}
        pointerEvents="none"
        start={{ x: 0.15, y: 0 }}
        style={[StyleSheet.absoluteFill, { borderRadius: panelRadius }]}
      />
      {children}
    </View>
  );
}

export function GlassToggleSwitch({
  accessibilityLabel,
  disabled = false,
  onValueChange,
  value,
}: {
  accessibilityLabel: string;
  disabled?: boolean;
  onValueChange: (next: boolean) => void;
  value: boolean;
}) {
  const thumbProgress = useSharedValue(value ? 1 : 0);

  useEffect(() => {
    thumbProgress.value = withSpring(value ? 1 : 0, {
      damping: 20,
      mass: 0.65,
      stiffness: 320,
    });
  }, [thumbProgress, value]);

  const thumbAnimatedStyle = useAnimatedStyle(() => ({
    // 48dp track - 2 * 3dp inset - 20dp thumb - 2dp border optical allowance = 20dp travel
    transform: [{ translateX: thumbProgress.value * 20 }],
  }));

  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      hitSlop={8}
      onPress={() => onValueChange(!value)}
      style={[
        glassPanelStyles.switchTrackOff,
        value && glassPanelStyles.switchTrackOn,
        disabled && glassPanelStyles.switchDisabled,
      ]}
    >
      <Animated.View
        style={[
          glassPanelStyles.switchThumb,
          value && glassPanelStyles.switchThumbOn,
          thumbAnimatedStyle,
        ]}
      />
    </Pressable>
  );
}
