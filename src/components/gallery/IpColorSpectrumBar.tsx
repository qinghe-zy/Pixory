import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';

import { radius, spacing, typography } from '../../design/tokens';
import { resolveHueBucketFromHex } from '../../services/imagePaletteService';
import type { ImageColorHueBucket } from '../../utils/colorSpectrum';
import { matchPigmentFootnote } from '../../utils/pigmentFootnote';

export interface IpColorSpectrumBarProps {
  hexes: readonly string[];
  tone?: 'darkroom' | 'paper';
  onSelectColor?: (hueBucket: ImageColorHueBucket, hex: string) => void;
}

/**
 * Restrained archival color-index strip for an IP.
 * Displays extracted dominant pigment swatches with monospace HEX and subtle optional footnote;
 * tapping any swatch filters the IP gallery directly by that chromatic band.
 */
export const IpColorSpectrumBar = memo(function IpColorSpectrumBar({
  hexes,
  tone = 'darkroom',
  onSelectColor,
}: IpColorSpectrumBarProps) {
  if (hexes.length === 0) {
    return null;
  }

  const isDark = tone === 'darkroom';

  return (
    <View style={styles.root}>
      <View style={styles.headerRow}>
        <Text style={[styles.label, isDark ? styles.labelDark : styles.labelLight]}>
          色彩索引
        </Text>
        <Text style={[styles.monoHint, isDark ? styles.monoDark : styles.monoLight]}>
          {hexes.length} PIGMENTS
        </Text>
      </View>

      <View style={styles.swatchRow}>
        {hexes.slice(0, 5).map((hex) => {
          const footnote = matchPigmentFootnote(hex);
          const bucket = resolveHueBucketFromHex(hex);
          return (
            <Pressable
              key={hex}
              accessibilityLabel={`按色系 ${hex}${footnote ? ` ${footnote.name}` : ''} 筛选`}
              accessibilityRole="button"
              disabled={!onSelectColor || !bucket}
              onPress={() => {
                if (!onSelectColor || !bucket) return;
                void Haptics.selectionAsync().catch(() => undefined);
                onSelectColor(bucket, hex);
              }}
              style={({ pressed }) => [styles.swatchItem, pressed && styles.pressed]}
            >
              <View
                style={[
                  styles.swatchBar,
                  { backgroundColor: hex },
                  isDark ? styles.swatchBorderDark : styles.swatchBorderLight,
                ]}
              />
              <Text
                numberOfLines={1}
                style={[styles.hexText, isDark ? styles.hexDark : styles.hexLight]}
              >
                {hex.slice(1)}
              </Text>
              {footnote ? (
                <Text
                  numberOfLines={1}
                  style={[styles.footnoteText, isDark ? styles.footnoteDark : styles.footnoteLight]}
                >
                  {footnote.name}
                </Text>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  root: {
    gap: spacing[2],
  },
  headerRow: {
    alignItems: 'baseline',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  label: {
    ...typography.textStyles.caption,
    fontFamily: typography.family.sansMedium,
    letterSpacing: 0.4,
  },
  labelDark: {
    color: 'rgba(255, 255, 255, 0.88)',
  },
  labelLight: {
    color: '#111111',
  },
  monoHint: {
    ...typography.textStyles.galleryMono,
    fontSize: 10,
    letterSpacing: 0.8,
  },
  monoDark: {
    color: 'rgba(255, 255, 255, 0.48)',
  },
  monoLight: {
    color: '#92928E',
  },
  swatchRow: {
    flexDirection: 'row',
    gap: spacing[2],
  },
  swatchItem: {
    flex: 1,
    gap: 4,
  },
  swatchBar: {
    borderRadius: radius.xs,
    borderWidth: StyleSheet.hairlineWidth,
    height: 22,
    width: '100%',
  },
  swatchBorderDark: {
    borderColor: 'rgba(255, 255, 255, 0.16)',
  },
  swatchBorderLight: {
    borderColor: 'rgba(17, 17, 17, 0.1)',
  },
  hexText: {
    ...typography.textStyles.galleryMono,
    fontSize: 10,
    lineHeight: 12,
  },
  hexDark: {
    color: 'rgba(255, 255, 255, 0.72)',
  },
  hexLight: {
    color: '#5F5F5C',
  },
  footnoteText: {
    fontFamily: typography.family.sans,
    fontSize: 10,
    lineHeight: 12,
  },
  footnoteDark: {
    color: 'rgba(255, 255, 255, 0.44)',
  },
  footnoteLight: {
    color: '#92928E',
  },
  pressed: {
    opacity: 0.72,
  },
});
