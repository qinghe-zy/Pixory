import * as Haptics from 'expo-haptics';
import { memo, useEffect, useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Defs, Line, LinearGradient as SvgLinearGradient, Path, Stop } from 'react-native-svg';

import type { AboutEditorialPalette } from './AboutArchivalPaper';

const RIBBON_WIDTH = 16;
// Extra silk length tucked cleanly above y = 0 so pulling down NEVER detaches or breaks the top edge
const TUCKED_RESERVE = 76;
const VISIBLE_BELOW_SLOT = 32;
const PULL_THRESHOLD = 38;
const MAX_PULL_DISTANCE = 54;
const SPRING_BACK = { damping: 18, stiffness: 240, mass: 0.85 };

interface BookmarkRibbonPullProps {
  palette: AboutEditorialPalette;
  topInset: number;
  scrollY: SharedValue<number>;
  skipEntrance?: boolean;
  onPullOpen: () => void;
}

/**
 * Physical top-bezel silk bookmark ribbon:
 * - Mounted at screen `top: 0` (outside ScrollView) with 76dp tucked above the top bezel.
 * - Pulling down slides rigid woven silk smoothly out from the top edge — zero distortion, zero detachment.
 * - Scrolling down smoothly retracts the ribbon back into the top edge (`-scrollY`) so it never collides with sticky bar.
 */
export const BookmarkRibbonPull = memo(function BookmarkRibbonPull({
  palette,
  topInset,
  scrollY,
  skipEntrance = false,
  onPullOpen,
}: BookmarkRibbonPullProps) {
  const reducedMotion = useReducedMotion();
  const pullYSV = useSharedValue(skipEntrance || reducedMotion ? 0 : -VISIBLE_BELOW_SLOT);
  const swayXSV = useSharedValue(0);
  const armedSV = useSharedValue(false);
  const didDragStartSV = useSharedValue(false);

  // Silky unfurl out of the top paper slit with a delicate cloth settle on entry
  useEffect(() => {
    if (skipEntrance || reducedMotion) {
      pullYSV.value = 0;
      return;
    }
    pullYSV.value = -VISIBLE_BELOW_SLOT;
    pullYSV.value = withDelay(
      140,
      withSpring(0, { damping: 13, stiffness: 155, mass: 0.9 }),
    );
    swayXSV.value = withDelay(
      260,
      withSequence(
        withTiming(1.8, { duration: 140 }),
        withTiming(-1.2, { duration: 150 }),
        withSpring(0, { damping: 14, stiffness: 180 }),
      ),
    );
  }, [pullYSV, reducedMotion, skipEntrance, swayXSV]);

  const visibleRestHeight = VISIBLE_BELOW_SLOT;
  const totalRibbonHeight = TUCKED_RESERVE + visibleRestHeight;

  const triggerArmedHaptic = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
  };

  const triggerTapHint = () => {
    void Haptics.selectionAsync().catch(() => {});
    if (reducedMotion) {
      onPullOpen();
      return;
    }
    pullYSV.value = withSequence(
      withTiming(11, { duration: 110 }),
      withSpring(0, SPRING_BACK),
    );
  };

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY([6, 999])
        .failOffsetX([-16, 16])
        .onBegin(() => {
          armedSV.value = false;
          didDragStartSV.value = false;
        })
        .onStart(() => {
          didDragStartSV.value = true;
        })
        .onUpdate((event) => {
          const rawDown = Math.max(0, event.translationY);
          const damped =
            rawDown <= PULL_THRESHOLD
              ? rawDown
              : PULL_THRESHOLD + Math.sqrt(rawDown - PULL_THRESHOLD) * 3.0;
          pullYSV.value = Math.min(MAX_PULL_DISTANCE, damped);
          swayXSV.value = Math.max(-3.5, Math.min(3.5, event.translationX * 0.06));

          if (!armedSV.value && damped >= PULL_THRESHOLD) {
            armedSV.value = true;
            runOnJS(triggerArmedHaptic)();
          } else if (armedSV.value && damped < PULL_THRESHOLD - 6) {
            armedSV.value = false;
          }
        })
        .onEnd(() => {
          const shouldOpen = armedSV.value;
          armedSV.value = false;
          didDragStartSV.value = false;
          pullYSV.value = withSpring(0, SPRING_BACK);
          swayXSV.value = withSpring(0, SPRING_BACK);
          if (shouldOpen) {
            runOnJS(onPullOpen)();
          }
        })
        .onFinalize(() => {
          if (didDragStartSV.value) {
            didDragStartSV.value = false;
            armedSV.value = false;
            pullYSV.value = withSpring(0, SPRING_BACK);
            swayXSV.value = withSpring(0, SPRING_BACK);
          }
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onPullOpen],
  );

  // Smoothly retracts upward with page scroll; pulls straight out from top bezel without any scaleY stretching
  const containerAnimatedStyle = useAnimatedStyle(() => {
    const scrollRetract = Math.max(0, scrollY.value);
    const ty = -TUCKED_RESERVE + pullYSV.value - scrollRetract;
    return {
      transform: [
        { translateY: ty },
        { translateX: swayXSV.value },
      ],
    };
  });

  const notchDepth = 7;
  const h = totalRibbonHeight;
  const w = RIBBON_WIDTH;
  const ribbonPath = `M 2 0 L ${w + 2} 0 L ${w + 2} ${h} L ${w / 2 + 2} ${h - notchDepth} L 2 ${h} Z`;
  const shadowPath = `M 3.4 0 L ${w + 3.4} 0 L ${w + 3.4} ${h + 1.5} L ${w / 2 + 3.4} ${h - notchDepth + 1.5} L 3.4 ${h + 1.5} Z`;

  const silkDark = palette.isDark ? '#8B3E30' : '#9B3F2E';
  const silkMid = palette.cinnabar;
  const silkLight = palette.isDark ? '#D5715E' : '#CC6450';
  const stitchColor = palette.isDark ? 'rgba(255, 238, 230, 0.22)' : 'rgba(255, 246, 240, 0.30)';
  const shadowFill = palette.isDark ? 'rgba(0, 0, 0, 0.45)' : 'rgba(56, 36, 26, 0.16)';

  const slotHairlineColor = palette.isDark
    ? 'rgba(244, 241, 234, 0.14)'
    : 'rgba(56, 42, 28, 0.18)';

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.topEdgeHost,
        {
          height: visibleRestHeight + MAX_PULL_DISTANCE + 16,
          top: topInset + 2,
        },
      ]}
    >
      {/* Subtle debossed paper slit so ribbon emerges cleanly below status bar without covering battery icon */}
      <View pointerEvents="none" style={[styles.paperSlit, { backgroundColor: slotHairlineColor }]} />
      <GestureDetector gesture={panGesture}>
        <Animated.View style={[styles.ribbonSlideWrap, containerAnimatedStyle]}>
          <Pressable
            accessibilityHint="向下轻拉可掀开封底个人活字票根"
            accessibilityLabel="书签丝带"
            accessibilityRole="button"
            hitSlop={{ top: 0, bottom: 20, left: 18, right: 18 }}
            onPress={triggerTapHint}
            style={styles.pressTarget}
          >
            <Svg height={h + 3} viewBox={`0 0 ${w + 5} ${h + 3}`} width={w + 5}>
              <Defs>
                <SvgLinearGradient id="silkWeaveGrad" x1="0" x2="1" y1="0" y2="0">
                  <Stop offset="0" stopColor={silkDark} />
                  <Stop offset="0.28" stopColor={silkMid} />
                  <Stop offset="0.58" stopColor={silkLight} />
                  <Stop offset="1" stopColor={silkDark} />
                </SvgLinearGradient>
                <SvgLinearGradient id="topFoldShade" x1="0" x2="0" y1="0" y2="1">
                  <Stop offset="0" stopColor="rgba(0,0,0,0.22)" />
                  <Stop offset="0.45" stopColor="rgba(0,0,0,0)" />
                </SvgLinearGradient>
              </Defs>
              {/* Soft paper-contact shadow */}
              <Path d={shadowPath} fill={shadowFill} />
              {/* Woven silk body */}
              <Path d={ribbonPath} fill="url(#silkWeaveGrad)" />
              {/* Subtle crease darkening near top bezel */}
              <Path d={ribbonPath} fill="url(#topFoldShade)" />
              {/* Fine selvedge woven stitch lines */}
              <Line stroke={stitchColor} strokeDasharray="1.5 1.5" strokeWidth={0.55} x1={4.6} x2={4.6} y1={0} y2={h - 4} />
              <Line stroke={stitchColor} strokeDasharray="1.5 1.5" strokeWidth={0.55} x1={w - 0.6} x2={w - 0.6} y1={0} y2={h - 4} />
            </Svg>
          </Pressable>
        </Animated.View>
      </GestureDetector>
    </View>
  );
});

const styles = StyleSheet.create({
  topEdgeHost: {
    alignItems: 'center',
    overflow: 'hidden',
    position: 'absolute',
    right: 22,
    width: 44,
    zIndex: 9,
  },
  paperSlit: {
    borderRadius: 1,
    height: 1.2,
    position: 'absolute',
    top: 0,
    width: 24,
    zIndex: 10,
  },
  ribbonSlideWrap: {
    alignItems: 'center',
  },
  pressTarget: {
    alignItems: 'center',
    paddingHorizontal: 10,
  },
});
