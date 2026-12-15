import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { colors, radius, rhythm, spacing } from '../design/tokens';
import {
  GlassPillOverlay,
  glassSkeletonColors,
  type GallerySurfaceTone,
} from './GlassPillSurface';

export function TagSkeleton({
  active = true,
  tone = 'default',
}: {
  active?: boolean;
  tone?: GallerySurfaceTone;
}) {
  const isGlass = tone === 'glass';
  const reducedMotion = useReducedMotion();
  const minOpacity = isGlass ? 0.48 : 0.3;
  const maxOpacity = isGlass ? 0.88 : 0.7;
  const restOpacity = isGlass ? 0.68 : 0.5;
  const opacity = useRef(new Animated.Value(reducedMotion ? restOpacity : minOpacity)).current;

  useEffect(() => {
    opacity.stopAnimation();
    if (reducedMotion) {
      opacity.setValue(restOpacity);
      return;
    }
    opacity.setValue(minOpacity);
    if (!active) {
      return;
    }
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, {
          toValue: maxOpacity,
          duration: 820,
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: minOpacity,
          duration: 820,
          useNativeDriver: true,
        }),
      ]),
    );
    animation.start();
    return () => animation.stop();
  }, [active, maxOpacity, minOpacity, opacity, reducedMotion, restOpacity]);

  const pillWidths = [76, 112, 86, 62, 134, 96, 72, 108];

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Animated.View style={[styles.titleSkeleton, isGlass && styles.glassPill, { opacity }]} />
      </View>
      <View style={styles.allTags}>
        {pillWidths.map((w, i) => (
          <Animated.View
            key={i}
            style={[
              styles.tagPill,
              isGlass && styles.glassPill,
              { width: w, opacity },
            ]}
          >
            {isGlass ? <GlassPillOverlay /> : null}
          </Animated.View>
        ))}
      </View>
      {isGlass ? (
        <View style={styles.cardGrid}>
          {[0, 1, 2].map((rowIndex) => (
            <View key={`tag-card-row-${rowIndex}`} style={styles.cardRow}>
              {[0, 1].map((colIndex) => (
                <Animated.View
                  key={`tag-card-${rowIndex}-${colIndex}`}
                  style={[styles.glassTagCard, { opacity }]}
                >
                  <GlassPillOverlay pillRadius={radius.md} />
                  <View style={styles.glassTagTitle} />
                  <View style={styles.glassTagMeta} />
                </Animated.View>
              ))}
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingTop: spacing[3],
  },
  header: {
    flexDirection: 'row',
    marginBottom: rhythm.compactGridGap,
  },
  titleSkeleton: {
    width: 112,
    height: 18,
    backgroundColor: colors.background.input,
    borderRadius: radius.pill,
  },
  allTags: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: rhythm.compactGridGap,
    rowGap: rhythm.compactGridGap,
  },
  tagPill: {
    height: 30,
    backgroundColor: colors.background.input,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  glassPill: {
    backgroundColor: glassSkeletonColors.cardFill,
    borderColor: glassSkeletonColors.cardBorder,
    borderWidth: StyleSheet.hairlineWidth * 1.5,
  },
  cardGrid: {
    gap: spacing[2],
    marginTop: spacing[4],
  },
  cardRow: {
    flexDirection: 'row',
    gap: spacing[2],
  },
  glassTagCard: {
    backgroundColor: glassSkeletonColors.cardFill,
    borderColor: glassSkeletonColors.cardBorder,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth * 1.5,
    flex: 1,
    gap: spacing[2],
    minHeight: 74,
    overflow: 'hidden',
    padding: spacing[3],
  },
  glassTagTitle: {
    backgroundColor: glassSkeletonColors.innerBlock,
    borderRadius: radius.pill,
    height: 14,
    width: '62%',
  },
  glassTagMeta: {
    backgroundColor: glassSkeletonColors.innerSubtle,
    borderRadius: radius.pill,
    height: 10,
    width: '36%',
  },
});
