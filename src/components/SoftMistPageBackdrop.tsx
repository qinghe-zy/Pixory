import { LinearGradient } from 'expo-linear-gradient';
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';

import type { PixorySpace } from '../database';
import type { SoftMistBackdropTheme } from '../services/imagePaletteService';

export interface SoftMistPageBackdropProps {
  coverUri?: string | null;
  space?: PixorySpace;
  theme: SoftMistBackdropTheme;
}

/**
 * Full-bleed porcelain-clean soft-mist gradient backdrop for Companion Chat, Long Chat, Me, and Settings.
 * - Derives purely from calibrated theme stops (zero raw blurred image GPU cost, zero muddy dark hair/shadow bleed).
 * - Preserves an opaque base layer so foreground curtains (e.g. ImHomeScreen mainPage) never bleed through.
 */
export const SoftMistPageBackdrop = memo(function SoftMistPageBackdrop({
  theme,
}: SoftMistPageBackdropProps) {
  return (
    <View
      pointerEvents="none"
      style={[styles.host, { backgroundColor: theme.baseSolidColor }]}
    >
      <LinearGradient
        colors={theme.pageGradientColors}
        locations={[0, 0.28, 0.66, 1]}
        style={StyleSheet.absoluteFill}
      />
      <LinearGradient
        colors={[
          'rgba(255, 255, 255, 0.22)',
          'rgba(255, 255, 255, 0.04)',
          'rgba(255, 255, 255, 0.28)',
        ]}
        end={{ x: 0.85, y: 1 }}
        locations={[0, 0.48, 1]}
        start={{ x: 0.15, y: 0 }}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  host: {
    ...StyleSheet.absoluteFillObject,
    overflow: 'hidden',
  },
});
