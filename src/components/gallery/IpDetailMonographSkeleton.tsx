import { memo, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { radius, spacing } from '../../design/tokens';

export interface IpDetailMonographSkeletonProps {
  heroMinHeight: number;
}

/**
 * Smoked-glass monograph skeleton for IpDetailScreen initial loading,
 * eliminating opaque white spinner cards and vertical layout jump on load.
 */
export const IpDetailMonographSkeleton = memo(function IpDetailMonographSkeleton({
  heroMinHeight,
}: IpDetailMonographSkeletonProps) {
  const reducedMotion = useReducedMotion();
  const pulse = useSharedValue(1);

  useEffect(() => {
    if (reducedMotion) {
      pulse.value = 1;
      return;
    }
    pulse.value = withRepeat(
      withTiming(0.55, { duration: 1100, easing: Easing.inOut(Easing.quad) }),
      -1,
      true,
    );
  }, [pulse, reducedMotion]);

  const pulseStyle = useAnimatedStyle(() => ({
    opacity: pulse.value,
  }));

  return (
    <Animated.View
      accessibilityLabel="正在加载 IP 画册"
      accessibilityRole="progressbar"
      style={[styles.root, pulseStyle]}
    >
      {/* Hero stage placeholder */}
      <View style={[styles.heroBlock, { minHeight: heroMinHeight }]}>
        <View style={styles.heroBottom}>
          <View style={[styles.glassBar, { height: 24, width: '48%' }]} />
          <View style={[styles.glassBarMuted, { height: 12, width: '34%' }]} />
        </View>
      </View>

      <View style={styles.bodyStack}>
        {/* Single-row optical action bar */}
        <View style={[styles.actionRow, styles.pageInset]}>
          {[0, 1, 2, 3].map((i) => (
            <View key={`sk-act-${i}`} style={styles.actionPill} />
          ))}
        </View>

        {/* 5-color DNA strip */}
        <View style={[styles.dnaBlock, styles.pageInset]}>
          <View style={[styles.glassBarMuted, { height: 10, width: 64 }]} />
          <View style={styles.dnaRow}>
            {[0, 1, 2, 3, 4].map((i) => (
              <View key={`sk-ip-dna-${i}`} style={styles.dnaSwatch} />
            ))}
          </View>
        </View>

        {/* Full-bleed horizontal 16:10 chapters rail */}
        <View style={styles.chaptersRow}>
          <View style={styles.chapterBox} />
          <View style={styles.chapterBox} />
        </View>

        {/* Lead + balanced 2-col masonry preview */}
        <View style={styles.pageInset}>
          <View style={styles.leadBox} />
        </View>
        <View style={[styles.masonryRow, styles.pageInset]}>
          <View style={styles.masonryCol}>
            <View style={[styles.masonryTile, { aspectRatio: 4 / 5 }]} />
          </View>
          <View style={styles.masonryCol}>
            <View style={[styles.masonryTile, { aspectRatio: 4 / 3 }]} />
          </View>
        </View>
      </View>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  root: {
    width: '100%',
  },
  pageInset: {
    paddingHorizontal: spacing[4],
  },
  heroBlock: {
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    justifyContent: 'flex-end',
    padding: spacing[4],
    width: '100%',
  },
  heroBottom: {
    gap: spacing[2],
  },
  bodyStack: {
    gap: spacing[4],
    paddingTop: spacing[2],
  },
  actionRow: {
    flexDirection: 'row',
    gap: spacing[2],
  },
  actionPill: {
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: radius.pill,
    flex: 1,
    height: 36,
  },
  dnaBlock: {
    gap: spacing[2],
  },
  dnaRow: {
    flexDirection: 'row',
    gap: spacing[2],
  },
  dnaSwatch: {
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: radius.xs,
    flex: 1,
    height: 22,
  },
  chaptersRow: {
    flexDirection: 'row',
    gap: spacing[3],
    overflow: 'hidden',
    paddingLeft: spacing[4],
  },
  chapterBox: {
    aspectRatio: 16 / 10,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: radius.sm,
    width: 176,
  },
  leadBox: {
    aspectRatio: 16 / 10,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 4,
    width: '100%',
  },
  masonryRow: {
    flexDirection: 'row',
    gap: spacing[2],
  },
  masonryCol: {
    flex: 1,
  },
  masonryTile: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 4,
    width: '100%',
  },
  glassBar: {
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: 3,
  },
  glassBarMuted: {
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: 2,
  },
});
