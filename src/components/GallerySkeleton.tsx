import { useEffect, useRef } from 'react';
import { Animated, Platform, StatusBar, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, layout, radius, rhythm, spacing } from '../design/tokens';
import {
  getDensityVisualTokens,
  type AssetListViewMode,
  type JustifiedDensityTier,
  type MasonryDensityTier,
} from '../utils/galleryDensityPolicy';

export interface GallerySkeletonProps {
  viewMode?: AssetListViewMode;
  columns?: number;
  justifiedTargetHeight?: JustifiedDensityTier;
  withTopInset?: boolean;
}

const MASONRY_RATIOS_BY_COL: Record<number, number[][]> = {
  2: [
    [0.72, 1.18, 0.85, 1.0],
    [1.15, 0.75, 1.05, 0.78],
  ],
  3: [
    [0.78, 1.1, 0.9],
    [1.15, 0.72, 1.0],
    [0.85, 1.0, 0.76],
  ],
  4: [
    [0.8, 1.1],
    [1.1, 0.8],
    [0.85, 1.05],
    [1.0, 0.82],
  ],
};

function ShimmerBlock({
  aspectRatio,
  blockRadius,
  borderWidth = StyleSheet.hairlineWidth,
  opacity,
  height,
}: {
  aspectRatio?: number;
  blockRadius: number;
  borderWidth?: number;
  opacity: Animated.Value;
  height?: number;
}) {
  return (
    <Animated.View
      style={[
        styles.skeletonCard,
        {
          opacity,
          borderRadius: blockRadius,
          borderWidth,
          ...(height ? { height } : { aspectRatio: aspectRatio ?? 1 }),
        },
      ]}
    />
  );
}

/**
 * Layout-aware skeleton placeholder that mirrors the active gallery viewMode
 * (staggered masonry columns, justified filmstrip rows, square grids, or detail list rows)
 * so initial load never flashes mismatched squares before hydrating.
 */
export function GallerySkeleton({
  viewMode = 'masonry',
  columns = 2,
  justifiedTargetHeight = 150,
  withTopInset = false,
}: GallerySkeletonProps) {
  const reducedMotion = useReducedMotion();
  const pulse = useRef(new Animated.Value(reducedMotion ? 0.65 : 0.45)).current;
  const { width: windowWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const statusBarTop = Platform.OS === 'android'
    ? Math.max(StatusBar.currentHeight ?? 0, insets.top)
    : insets.top;
  const topOffset = withTopInset ? statusBarTop + spacing[3] : 0;

  useEffect(() => {
    if (reducedMotion) {
      pulse.setValue(0.65);
      return undefined;
    }
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 0.9, duration: 760, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0.45, duration: 760, useNativeDriver: true }),
      ]),
    );
    animation.start();
    return () => animation.stop();
  }, [pulse, reducedMotion]);

  if (viewMode === 'detail') {
    return (
      <View style={[styles.detailContainer, topOffset > 0 ? { paddingTop: topOffset } : null]}>
        {Array.from({ length: 6 }).map((_, idx) => (
          <Animated.View key={`detail-skel-${idx}`} style={[styles.detailRow, { opacity: pulse }]}>
            <View style={styles.detailThumb} />
            <View style={styles.detailLines}>
              <View style={styles.detailLineWide} />
              <View style={styles.detailLineNarrow} />
            </View>
          </Animated.View>
        ))}
      </View>
    );
  }

  if (viewMode === 'justified') {
    const justifiedTokens = getDensityVisualTokens('justified', {
      masonry: 2,
      justified: justifiedTargetHeight,
      grid: 3,
    });
    const justifiedRowHeight = Math.round((justifiedTokens.targetHeight ?? 150) * 0.96);
    const justifiedRows = [
      [1.3, 0.9],
      [0.75, 1.15, 0.95],
      [1.55, 0.8],
      [0.9, 0.95, 1.1],
    ];
    return (
      <View
        style={[
          styles.justifiedContainer,
          {
            gap: justifiedTokens.rowGap,
            paddingHorizontal: justifiedTokens.horizontalPadding,
            paddingTop: topOffset + justifiedTokens.rowGap,
          },
        ]}
      >
        {justifiedRows.map((weights, rowIdx) => (
          <View
            key={`j-row-${rowIdx}`}
            style={[
              styles.justifiedRow,
              { gap: justifiedTokens.gap, height: justifiedRowHeight },
            ]}
          >
            {weights.map((weight, cellIdx) => (
              <Animated.View
                key={`j-cell-${rowIdx}-${cellIdx}`}
                style={[
                  styles.justifiedCell,
                  {
                    borderRadius: justifiedTokens.borderRadius,
                    borderWidth: justifiedTokens.borderWidth ?? 0,
                    flex: weight,
                    opacity: pulse,
                  },
                ]}
              />
            ))}
          </View>
        ))}
      </View>
    );
  }

  if (viewMode === 'grid') {
    const safeCols = Math.max(2, Math.min(5, columns));
    const total = safeCols * 4;
    const cellWidth = Math.max(40, Math.floor(windowWidth / safeCols));
    return (
      <View style={[styles.gridContainer, topOffset > 0 ? { paddingTop: topOffset } : null]}>
        {Array.from({ length: total }).map((_, idx) => (
          <Animated.View
            key={`grid-skel-${idx}`}
            style={[
              styles.skeletonCard,
              {
                opacity: pulse,
                width: idx % safeCols === safeCols - 1
                  ? Math.max(40, windowWidth - cellWidth * (safeCols - 1))
                  : cellWidth,
                height: cellWidth,
                borderRadius: 0,
              },
            ]}
          />
        ))}
      </View>
    );
  }

  const masonryCols: MasonryDensityTier = columns >= 4 ? 4 : columns === 3 ? 3 : 2;
  const masonryTokens = getDensityVisualTokens('masonry', {
    masonry: masonryCols,
    justified: 150,
    grid: 3,
  });
  const colRatios = MASONRY_RATIOS_BY_COL[masonryCols] ?? MASONRY_RATIOS_BY_COL[2];

  return (
    <View
      style={[
        styles.masonryContainer,
        {
          gap: masonryTokens.gap,
          paddingHorizontal: masonryTokens.horizontalPadding,
          paddingTop: topOffset + masonryTokens.rowGap,
        },
      ]}
    >
      {colRatios.map((ratios, colIdx) => (
        <View
          key={`m-col-${colIdx}`}
          style={[styles.masonryColumn, { gap: masonryTokens.rowGap }]}
        >
          {ratios.map((ratio, itemIdx) => (
            <ShimmerBlock
              key={`m-tile-${colIdx}-${itemIdx}`}
              aspectRatio={ratio}
              blockRadius={masonryTokens.borderRadius}
              borderWidth={masonryTokens.borderWidth ?? 0}
              opacity={pulse}
            />
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  masonryContainer: {
    flexDirection: 'row',
    gap: 0,
    paddingHorizontal: 0,
    paddingTop: 0,
  },
  masonryColumn: {
    flex: 1,
    gap: 0,
  },
  skeletonCard: {
    backgroundColor: colors.background.soft,
    borderColor: 'rgba(255, 255, 255, 0.5)',
    borderWidth: StyleSheet.hairlineWidth,
    width: '100%',
  },
  justifiedContainer: {
    gap: 0,
    paddingHorizontal: 0,
    paddingTop: 0,
  },
  justifiedRow: {
    flexDirection: 'row',
    gap: 0,
    height: 146,
  },
  justifiedCell: {
    backgroundColor: colors.background.soft,
    borderColor: 'rgba(255, 255, 255, 0.5)',
    borderRadius: 0,
    borderWidth: StyleSheet.hairlineWidth,
    height: '100%',
  },
  gridContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 0,
    paddingHorizontal: 0,
    paddingTop: 0,
  },
  detailContainer: {
    gap: rhythm.listCardGap,
    paddingHorizontal: layout.pagePaddingHorizontal,
    paddingTop: 0,
  },
  detailRow: {
    alignItems: 'center',
    backgroundColor: colors.background.surface,
    borderRadius: radius.md,
    flexDirection: 'row',
    gap: spacing[3],
    padding: spacing[3],
  },
  detailThumb: {
    backgroundColor: colors.background.soft,
    borderRadius: radius.xs,
    height: 56,
    width: 56,
  },
  detailLines: {
    flex: 1,
    gap: spacing[2],
  },
  detailLineWide: {
    backgroundColor: colors.background.soft,
    borderRadius: radius.xs,
    height: 12,
    width: '68%',
  },
  detailLineNarrow: {
    backgroundColor: colors.background.soft,
    borderRadius: radius.xs,
    height: 10,
    width: '42%',
  },
});
