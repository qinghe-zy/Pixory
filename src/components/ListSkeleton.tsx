import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { colors, radius, rhythm, spacing } from '../design/tokens';
import {
  GlassPillOverlay,
  glassSkeletonColors,
  type GallerySurfaceTone,
} from './GlassPillSurface';

export type ListSkeletonVariant = 'list' | 'poster' | 'wide';

export interface ListSkeletonProps {
  active?: boolean;
  showHeader?: boolean;
  tone?: GallerySurfaceTone;
  variant?: ListSkeletonVariant;
}

export function ListSkeleton({
  active = true,
  showHeader = true,
  tone = 'default',
  variant = 'list',
}: ListSkeletonProps) {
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

  if (variant === 'poster') {
    return (
      <View style={styles.container}>
        {showHeader ? (
          <View style={styles.header}>
            <Animated.View
              style={[styles.titleSkeleton, isGlass && styles.glassBlock, { opacity }]}
            />
            <Animated.View
              style={[styles.actionSkeleton, isGlass && styles.glassBlock, { opacity }]}
            />
          </View>
        ) : null}
        <View style={styles.posterList}>
          {[0, 1, 2].map((rowIndex) => (
            <View key={`poster-row-${rowIndex}`} style={styles.posterRow}>
              {[0, 1].map((colIndex) => (
                <Animated.View
                  key={`poster-card-${rowIndex}-${colIndex}`}
                  style={[
                    styles.posterCard,
                    isGlass ? styles.glassCardSurface : styles.defaultPosterSurface,
                    { opacity },
                  ]}
                >
                  {isGlass ? <GlassPillOverlay pillRadius={radius.lg} /> : null}
                  <View style={styles.posterFooter}>
                    <View
                      style={[
                        styles.posterTitleBar,
                        isGlass ? styles.glassInnerBlock : styles.defaultInnerBlock,
                      ]}
                    />
                    <View
                      style={[
                        styles.posterMetaBar,
                        isGlass ? styles.glassInnerSubtle : styles.defaultInnerBlock,
                      ]}
                    />
                  </View>
                </Animated.View>
              ))}
            </View>
          ))}
        </View>
      </View>
    );
  }

  if (variant === 'wide') {
    return (
      <View style={styles.container}>
        {showHeader ? (
          <View style={styles.header}>
            <Animated.View
              style={[styles.titleSkeleton, isGlass && styles.glassBlock, { opacity }]}
            />
            <Animated.View
              style={[styles.actionSkeleton, isGlass && styles.glassBlock, { opacity }]}
            />
          </View>
        ) : null}
        <View style={styles.wideList}>
          {[0, 1, 2, 3].map((rowIndex) => (
            <Animated.View
              key={`wide-card-${rowIndex}`}
              style={[
                styles.wideCard,
                isGlass ? styles.glassCardSurface : styles.defaultPosterSurface,
                { opacity },
              ]}
            >
              {isGlass ? <GlassPillOverlay pillRadius={radius.lg} /> : null}
              <View style={styles.posterFooter}>
                <View
                  style={[
                    styles.wideTitleBar,
                    isGlass ? styles.glassInnerBlock : styles.defaultInnerBlock,
                  ]}
                />
                <View
                  style={[
                    styles.wideMetaBar,
                    isGlass ? styles.glassInnerSubtle : styles.defaultInnerBlock,
                  ]}
                />
              </View>
            </Animated.View>
          ))}
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {showHeader && (
        <View style={styles.header}>
          <Animated.View style={[styles.titleSkeleton, isGlass && styles.glassBlock, { opacity }]} />
          <Animated.View style={[styles.actionSkeleton, isGlass && styles.glassBlock, { opacity }]} />
        </View>
      )}
      <View style={styles.list}>
        {Array.from({ length: 10 }).map((_, i) => (
          <View key={i} style={[styles.card, isGlass && styles.glassCardSurface]}>
            {isGlass ? <GlassPillOverlay pillRadius={radius.md} /> : null}
            <Animated.View style={[styles.coverSkeleton, isGlass && styles.glassInnerBlock, { opacity }]} />
            <View style={styles.body}>
              <Animated.View style={[styles.textLine1, isGlass && styles.glassInnerBlock, { opacity }]} />
              <Animated.View style={[styles.textLine2, isGlass && styles.glassInnerSubtle, { opacity }]} />
            </View>
          </View>
        ))}
      </View>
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
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: rhythm.compactGridGap,
  },
  titleSkeleton: {
    width: 140,
    height: 24,
    backgroundColor: colors.background.input,
    borderRadius: radius.sm,
  },
  actionSkeleton: {
    width: 60,
    height: 24,
    backgroundColor: colors.background.input,
    borderRadius: radius.sm,
  },
  posterList: {
    gap: spacing[3],
  },
  posterRow: {
    flexDirection: 'row',
    gap: spacing[3],
    width: '100%',
  },
  posterCard: {
    aspectRatio: 4 / 5,
    borderRadius: radius.lg,
    flex: 1,
    justifyContent: 'flex-end',
    overflow: 'hidden',
    padding: spacing[3],
  },
  wideList: {
    gap: spacing[3],
  },
  wideCard: {
    aspectRatio: 16 / 9,
    borderRadius: radius.lg,
    justifyContent: 'flex-end',
    overflow: 'hidden',
    padding: spacing[3],
    width: '100%',
  },
  posterFooter: {
    gap: spacing[1.5],
  },
  posterTitleBar: {
    borderRadius: radius.pill,
    height: 14,
    width: '66%',
  },
  posterMetaBar: {
    borderRadius: radius.pill,
    height: 10,
    width: '40%',
  },
  wideTitleBar: {
    borderRadius: radius.pill,
    height: 16,
    width: '48%',
  },
  wideMetaBar: {
    borderRadius: radius.pill,
    height: 11,
    width: '28%',
  },
  defaultPosterSurface: {
    backgroundColor: colors.background.soft,
    borderColor: colors.border.default,
    borderWidth: StyleSheet.hairlineWidth,
  },
  defaultInnerBlock: {
    backgroundColor: colors.background.input,
  },
  glassCardSurface: {
    backgroundColor: glassSkeletonColors.cardFill,
    borderColor: glassSkeletonColors.cardBorder,
    borderWidth: StyleSheet.hairlineWidth * 1.5,
  },
  glassBlock: {
    backgroundColor: glassSkeletonColors.tileFill,
  },
  glassInnerBlock: {
    backgroundColor: glassSkeletonColors.innerBlock,
  },
  glassInnerSubtle: {
    backgroundColor: glassSkeletonColors.innerSubtle,
  },
  list: {
    gap: rhythm.microGap,
  },
  card: {
    backgroundColor: colors.background.elevated,
    borderColor: colors.border.default,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing[3],
    flexDirection: 'row',
    alignItems: 'center',
    gap: rhythm.listCardGap,
    minHeight: 80,
    marginBottom: rhythm.microGap,
    overflow: 'hidden',
  },
  coverSkeleton: {
    height: 74,
    width: 92,
    backgroundColor: colors.background.input,
    borderRadius: radius.md,
  },
  body: {
    flex: 1,
    gap: spacing[3],
  },
  textLine1: {
    height: 20,
    width: '60%',
    backgroundColor: colors.background.input,
    borderRadius: radius.sm,
  },
  textLine2: {
    height: 16,
    width: '40%',
    backgroundColor: colors.background.input,
    borderRadius: radius.sm,
  },
});
