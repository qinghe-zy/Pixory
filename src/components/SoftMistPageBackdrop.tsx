import { LinearGradient } from 'expo-linear-gradient';
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';

import type { PixorySpace } from '../database';
import type { SoftMistBackdropTheme } from '../services/imagePaletteService';
import { SecureImage } from './SecureImage';

const WASH_DECODE_TARGET_SIZE = { width: 96, height: 96 } as const;

export interface SoftMistPageBackdropProps {
  coverUri: string | null;
  space: PixorySpace;
  theme: SoftMistBackdropTheme;
}

/**
 * Full-bleed low-saturation soft-mist gradient backdrop for Companion Chat, Long Chat, Me, and Settings.
 * - Uses 96x96 micro-decoded avatar wash with blurRadius=56 at 14% opacity (zero BlurView GPU drag).
 * - Preserves an opaque base layer so foreground curtains (e.g. ImHomeScreen mainPage) never bleed through.
 */
export const SoftMistPageBackdrop = memo(function SoftMistPageBackdrop({
  coverUri,
  space,
  theme,
}: SoftMistPageBackdropProps) {
  return (
    <View
      pointerEvents="none"
      style={[styles.host, { backgroundColor: theme.baseSolidColor }]}
    >
      {coverUri ? (
        <View style={styles.avatarWashWrap}>
          <SecureImage
            blurRadius={56}
            contentFit="cover"
            decodeTargetSize={WASH_DECODE_TARGET_SIZE}
            space={space}
            style={styles.avatarWashImage}
            uri={coverUri}
          />
        </View>
      ) : null}
      <LinearGradient
        colors={theme.pageGradientColors}
        locations={[0, 0.28, 0.66, 1]}
        style={StyleSheet.absoluteFill}
      />
      <LinearGradient
        colors={[
          'rgba(255, 255, 255, 0.16)',
          'rgba(255, 255, 255, 0.02)',
          'rgba(255, 255, 255, 0.22)',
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
  avatarWashWrap: {
    height: '54%',
    left: 0,
    opacity: 0.14,
    overflow: 'hidden',
    position: 'absolute',
    right: 0,
    top: 0,
  },
  avatarWashImage: {
    height: '100%',
    transform: [{ scale: 1.18 }],
    width: '100%',
  },
});
