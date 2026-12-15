import { LinearGradient } from 'expo-linear-gradient';
import { memo, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  StyleSheet,
  View,
  type LayoutChangeEvent,
} from 'react-native';

import { colors, spacing } from '../../design/tokens';

const AnimatedLinearGradient = Animated.createAnimatedComponent(LinearGradient);

export interface HomeGallerySkeletonProps {
  active?: boolean;
}

/**
 * Dedicated achromatic editorial skeleton matching HomeGallerySpreadView 1:1:
 * - 16:10 full-width feature plate + 2.5dp 5-segment pigment bar + caption/micro-contact strip
 * - Two-column 4:5 portrait folio pair with 14px gallery gutter
 * - Zero legacy card boxes or bottom tool buttons.
 */
export const HomeGallerySkeleton = memo(function HomeGallerySkeleton({
  active = true,
}: HomeGallerySkeletonProps) {
  const shimmerProgress = useRef(new Animated.Value(0)).current;
  const [containerWidth, setContainerWidth] = useState(0);
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    let isMounted = true;
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (isMounted) setReduceMotion(enabled);
      })
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => {
      isMounted = false;
      sub.remove();
    };
  }, []);

  useEffect(() => {
    shimmerProgress.stopAnimation();
    shimmerProgress.setValue(0);
    if (!active || reduceMotion || containerWidth <= 0) {
      return;
    }
    const loop = Animated.loop(
      Animated.timing(shimmerProgress, {
        duration: 1450,
        easing: Easing.inOut(Easing.quad),
        toValue: 1,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [active, containerWidth, reduceMotion, shimmerProgress]);

  const shimmerTranslateX = shimmerProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [-containerWidth, containerWidth],
  });

  const handleLayout = (event: LayoutChangeEvent) => {
    const nextW = Math.round(event.nativeEvent.layout.width);
    setContainerWidth((prev) => (prev === nextW ? prev : nextW));
  };

  const renderShimmer = () => {
    if (reduceMotion || containerWidth <= 0) return null;
    return (
      <AnimatedLinearGradient
        colors={['rgba(250, 250, 248, 0)', 'rgba(255, 255, 255, 0.56)', 'rgba(250, 250, 248, 0)']}
        end={{ x: 1, y: 0.5 }}
        pointerEvents="none"
        start={{ x: 0, y: 0.5 }}
        style={[styles.shimmerBand, { transform: [{ translateX: shimmerTranslateX }] }]}
      />
    );
  };

  return (
    <View
      accessibilityLabel="正在加载画廊档案"
      accessibilityRole="progressbar"
      onLayout={handleLayout}
      style={styles.root}
    >
      {/* 1. Feature editorial plate */}
      <View style={styles.featurePlate}>
        <View style={styles.featureImageBox}>{renderShimmer()}</View>

        <View style={styles.dnaRow}>
          {[0, 1, 2, 3, 4].map((idx) => (
            <View key={`sk-dna-f-${idx}`} style={styles.dnaSegment} />
          ))}
        </View>

        <View style={styles.featureCaption}>
          <View style={styles.titleRow}>
            <View style={[styles.barStrong, { height: 18, width: '48%' }]} />
            <View style={[styles.barMuted, { height: 10, width: 18 }]} />
          </View>
          <View style={[styles.barMuted, { height: 11, width: '68%' }]} />
          <View style={styles.archivalRow}>
            <View style={[styles.barMuted, { height: 10, width: '44%' }]} />
            <View style={styles.microStrip}>
              <View style={styles.microSquare} />
              <View style={styles.microSquare} />
              <View style={styles.microSquare} />
            </View>
          </View>
        </View>
      </View>

      {/* 2. Pair of 4:5 portrait folios */}
      <View style={styles.pairRow}>
        {[0, 1].map((col) => (
          <View key={`sk-pair-a-${col}`} style={styles.pairCol}>
            <View style={styles.pairImageBox}>{renderShimmer()}</View>
            <View style={styles.dnaRowCompact}>
              {[0, 1, 2, 3, 4].map((idx) => (
                <View key={`sk-dna-p-${col}-${idx}`} style={styles.dnaSegment} />
              ))}
            </View>
            <View style={styles.pairCaption}>
              <View
                style={[
                  styles.barStrong,
                  { height: 14, width: col === 0 ? '68%' : '58%' },
                ]}
              />
              <View
                style={[
                  styles.barMuted,
                  { height: 10, width: col === 0 ? '46%' : '40%' },
                ]}
              />
            </View>
          </View>
        ))}
      </View>

      {/* 3. Lower peeking pair */}
      <View style={styles.pairRow}>
        {[0, 1].map((col) => (
          <View key={`sk-pair-b-${col}`} style={styles.pairCol}>
            <View style={styles.pairImageBox}>{renderShimmer()}</View>
          </View>
        ))}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  root: {
    width: '100%',
  },
  shimmerBand: {
    ...StyleSheet.absoluteFillObject,
    width: '55%',
  },
  featurePlate: {
    marginBottom: 28,
    marginTop: 2,
  },
  featureImageBox: {
    aspectRatio: 16 / 10,
    backgroundColor: '#ECEBE6',
    borderColor: colors.gallery.hairline,
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    width: '100%',
  },
  dnaRow: {
    flexDirection: 'row',
    gap: 1.5,
    height: 2.5,
    marginTop: 8,
    width: '100%',
  },
  dnaRowCompact: {
    flexDirection: 'row',
    gap: 1,
    height: 2,
    marginTop: 6,
    width: '100%',
  },
  dnaSegment: {
    backgroundColor: '#E2E0D8',
    flex: 1,
  },
  featureCaption: {
    gap: 7,
    marginTop: 10,
  },
  titleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  archivalRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 2,
  },
  microStrip: {
    flexDirection: 'row',
    gap: 4,
  },
  microSquare: {
    backgroundColor: '#E6E4DE',
    borderRadius: 2,
    height: 20,
    width: 20,
  },
  pairRow: {
    flexDirection: 'row',
    gap: 14,
    marginBottom: 26,
  },
  pairCol: {
    flex: 1,
  },
  pairImageBox: {
    aspectRatio: 4 / 5,
    backgroundColor: '#ECEBE6',
    borderColor: colors.gallery.hairline,
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    width: '100%',
  },
  pairCaption: {
    gap: 6,
    marginTop: 8,
  },
  barStrong: {
    backgroundColor: '#E4E2DC',
    borderRadius: 2,
  },
  barMuted: {
    backgroundColor: '#ECEBE6',
    borderRadius: 2,
  },
});
