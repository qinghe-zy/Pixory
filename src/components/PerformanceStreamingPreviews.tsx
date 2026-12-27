import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import React, { memo, useCallback, useEffect, useState } from 'react';
import { type LayoutChangeEvent, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  Extrapolation,
  type SharedValue,
  cancelAnimation,
  interpolate,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { colors, radius, spacing, typography } from '../design/tokens';

const MONO_FONT_FAMILY = typography.textStyles.galleryMono.fontFamily;
const STREAM_CYCLE_MS = 3500;
const FEATHER_EDGE_WIDTH = 18;
const DEFAULT_TRACK_WIDTH = 96;

interface LineSpec {
  widthRatio: number;
  widthPercent: `${number}%`;
}

const STREAM_LINES: readonly LineSpec[] = [
  { widthRatio: 0.84, widthPercent: '84%' },
  { widthRatio: 1.0, widthPercent: '100%' },
  { widthRatio: 0.91, widthPercent: '91%' },
  { widthRatio: 0.58, widthPercent: '58%' },
];

export interface TactileOptionTileProps {
  accessibilityLabel: string;
  active: boolean;
  children: React.ReactNode;
  onPress: () => void;
  reducedMotion: boolean;
  subtitle: string;
  title: string;
}

/**
 * Editorial spring-animated radio option tile.
 * Uses pure UI-thread Reanimated transitions (zero Android elevation dark-edge artifacts).
 */
export const TactileOptionTile = memo(function TactileOptionTile({
  accessibilityLabel,
  active,
  children,
  onPress,
  reducedMotion,
  subtitle,
  title,
}: TactileOptionTileProps) {
  const activeProgress = useSharedValue(active ? 1 : 0);
  const pressScale = useSharedValue(1);

  useEffect(() => {
    cancelAnimation(activeProgress);
    if (reducedMotion) {
      activeProgress.value = active ? 1 : 0;
      return;
    }
    activeProgress.value = withSpring(active ? 1 : 0, {
      damping: 22,
      stiffness: 270,
      mass: 0.78,
    });
  }, [active, activeProgress, reducedMotion]);

  useEffect(() => {
    return () => {
      cancelAnimation(activeProgress);
      cancelAnimation(pressScale);
    };
  }, [activeProgress, pressScale]);

  const handlePressIn = useCallback(() => {
    if (reducedMotion) return;
    pressScale.value = withTiming(0.976, {
      duration: 95,
      easing: Easing.out(Easing.quad),
    });
  }, [pressScale, reducedMotion]);

  const handlePressOut = useCallback(() => {
    if (reducedMotion) {
      pressScale.value = 1;
      return;
    }
    pressScale.value = withSpring(1, {
      damping: 18,
      stiffness: 320,
      mass: 0.72,
    });
  }, [pressScale, reducedMotion]);

  const handlePress = useCallback(() => {
    if (!active) {
      void Haptics.selectionAsync().catch(() => {});
    }
    onPress();
  }, [active, onPress]);

  const tileAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pressScale.value }],
    backgroundColor: interpolateColor(
      activeProgress.value,
      [0, 1],
      ['#F8F6F1', '#FCFBF8'],
    ),
    borderColor: interpolateColor(
      activeProgress.value,
      [0, 1],
      [colors.list.borderSubtle, colors.list.inkPrimary],
    ),
    borderWidth: interpolate(activeProgress.value, [0, 1], [1, 1.5], Extrapolation.CLAMP),
  }));

  const stageFocusStyle = useAnimatedStyle(() => ({
    opacity: interpolate(activeProgress.value, [0, 1], [0.78, 1], Extrapolation.CLAMP),
  }));

  const topAccentStyle = useAnimatedStyle(() => ({
    opacity: activeProgress.value,
    transform: [{ scaleX: interpolate(activeProgress.value, [0, 1], [0.15, 1], Extrapolation.CLAMP) }],
  }));

  const radioRingStyle = useAnimatedStyle(() => ({
    borderColor: interpolateColor(
      activeProgress.value,
      [0, 1],
      [colors.list.borderMedium, colors.list.inkPrimary],
    ),
  }));

  const radioDotStyle = useAnimatedStyle(() => ({
    opacity: activeProgress.value,
    transform: [{ scale: interpolate(activeProgress.value, [0, 1], [0.2, 1], Extrapolation.CLAMP) }],
  }));

  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="radio"
      accessibilityState={{ checked: active }}
      onPress={handlePress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      style={styles.tilePressable}
    >
      <Animated.View style={[styles.selectorTile, tileAnimatedStyle]}>
        <View style={styles.stageContainer}>
          <Animated.View style={stageFocusStyle}>{children}</Animated.View>
          <Animated.View pointerEvents="none" style={[styles.topInkAccent, topAccentStyle]} />
        </View>

        <View style={styles.tileFooter}>
          <View style={styles.tileHeaderRow}>
            <Text numberOfLines={1} style={[styles.tileTitle, !active && styles.tileTitleMuted]}>
              {title}
            </Text>
            <Animated.View style={[styles.radioCircle, radioRingStyle]}>
              <Animated.View style={[styles.radioDot, radioDotStyle]} />
            </Animated.View>
          </View>
          <Text style={styles.tileSubtitle}>{subtitle}</Text>
        </View>
      </Animated.View>
    </Pressable>
  );
});

interface MiniStageChromeProps {
  active: boolean;
  badge: string;
  livePulse?: SharedValue<number>;
}

/** Shared compact mobile-native preview top chrome with subtle archival mono tag. */
export const MiniStageHeader = memo(function MiniStageHeader({
  active,
  badge,
  livePulse,
}: MiniStageChromeProps) {
  const dotStyle = useAnimatedStyle(() => ({
    opacity: livePulse ? livePulse.value : active ? 0.92 : 0.45,
  }));

  return (
    <View style={styles.miniHeader}>
      <View style={styles.miniHeaderLeft}>
        <Animated.View
          style={[
            styles.miniStatusDot,
            active ? styles.miniStatusDotActive : styles.miniStatusDotInactive,
            dotStyle,
          ]}
        />
        <View style={styles.miniHeaderTitleBar} />
      </View>
      <Text
        allowFontScaling={false}
        style={[styles.miniBadgeText, active && styles.miniBadgeTextActive]}
      >
        {badge}
      </Text>
    </View>
  );
});

interface SmoothLineProps {
  active: boolean;
  endAt: number;
  progress: SharedValue<number>;
  reducedMotion: boolean;
  startAt: number;
  trackWidth: number;
  widthPercent: `${number}%`;
}

const SmoothInkLine = memo(function SmoothInkLine({
  active,
  endAt,
  progress,
  reducedMotion,
  startAt,
  trackWidth,
  widthPercent,
}: SmoothLineProps) {
  const rowStyle = useAnimatedStyle(() => {
    if (reducedMotion) {
      return { opacity: 1, transform: [{ translateY: 0 }] };
    }
    const p = progress.value;
    if (p < startAt) {
      return { opacity: 0, transform: [{ translateY: 1.8 }] };
    }
    const enter = interpolate(p, [startAt, startAt + 0.022], [0, 1], Extrapolation.CLAMP);
    const fadeOut = interpolate(p, [0.9, 0.965], [1, 0], Extrapolation.CLAMP);
    const liftY = interpolate(p, [startAt, startAt + 0.045], [1.8, 0], Extrapolation.CLAMP);
    return {
      opacity: enter * fadeOut,
      transform: [{ translateY: liftY }],
    };
  });

  const curtainStyle = useAnimatedStyle(() => {
    if (reducedMotion) {
      return { transform: [{ translateX: trackWidth + 4 }] };
    }
    const reveal = interpolate(progress.value, [startAt, endAt], [0, 1], Extrapolation.CLAMP);
    const tx = interpolate(reveal, [0, 1], [-FEATHER_EDGE_WIDTH, trackWidth], Extrapolation.CLAMP);
    return {
      transform: [{ translateX: tx }],
    };
  });

  return (
    <Animated.View style={[styles.lineSlot, { width: widthPercent }, rowStyle]}>
      <View style={[styles.skeletonBar, active && styles.skeletonBarActive]} />
      <Animated.View
        pointerEvents="none"
        style={[
          styles.featherCurtain,
          { width: trackWidth + FEATHER_EDGE_WIDTH + 4 },
          curtainStyle,
        ]}
      >
        <LinearGradient
          colors={['rgba(255,255,255,0)', 'rgba(255,255,255,0.82)', '#FFFFFF']}
          end={{ x: 1, y: 0.5 }}
          start={{ x: 0, y: 0.5 }}
          style={styles.featherEdge}
        />
        <View style={styles.curtainSolidFill} />
      </Animated.View>
    </Animated.View>
  );
});

// Strictly sequential, zero-overlap line-by-line windows proportional to line widths (84% / 100% / 91% / 58%)
// so the feathered reveal sweeps at constant velocity one line at a time, matching real continuous streaming.
export const SMOOTH_WINDOWS: ReadonlyArray<{ start: number; end: number }> = [
  { start: 0.04, end: 0.227 },
  { start: 0.227, end: 0.449 },
  { start: 0.449, end: 0.651 },
  { start: 0.651, end: 0.78 },
];

/**
 * 连续平滑推流预览（100% UI 线程 Reanimated）：
 * 羽化柔和光幕严格逐行匀速扫过 4 行文字（零多行并发重叠），并伴随气泡高度顺滑承接与底部生成/待机态切换。
 */
export const SmoothStreamingSkeletonPreview = memo(function SmoothStreamingSkeletonPreview({
  active,
  reducedMotion,
}: {
  active: boolean;
  reducedMotion: boolean;
}) {
  const [bubbleWidth, setBubbleWidth] = useState(DEFAULT_TRACK_WIDTH);
  const progress = useSharedValue(reducedMotion ? 0.82 : 0);
  const pulse = useSharedValue(0.85);

  useEffect(() => {
    cancelAnimation(progress);
    cancelAnimation(pulse);
    if (reducedMotion) {
      progress.value = 0.82;
      pulse.value = 0.85;
      return;
    }
    progress.value = 0;
    progress.value = withRepeat(
      withTiming(1, { duration: STREAM_CYCLE_MS, easing: Easing.linear }),
      -1,
      false,
    );
    pulse.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 680, easing: Easing.inOut(Easing.sin) }),
        withTiming(0.36, { duration: 680, easing: Easing.inOut(Easing.sin) }),
      ),
      -1,
      false,
    );
    return () => {
      cancelAnimation(progress);
      cancelAnimation(pulse);
    };
  }, [progress, pulse, reducedMotion]);

  const handleBubbleLayout = useCallback((event: LayoutChangeEvent) => {
    const inner = Math.max(48, Math.round(event.nativeEvent.layout.width - 14));
    setBubbleWidth((prev) => (Math.abs(prev - inner) > 2 ? inner : prev));
  }, []);

  const stopGlyphStyle = useAnimatedStyle(() => {
    if (reducedMotion) {
      return { borderRadius: 6, transform: [{ scale: 1 }] };
    }
    const isStreaming =
      progress.value >= 0.03 && progress.value <= 0.78 ? 1 : 0;
    return {
      borderRadius: isStreaming ? 2.5 : 6,
      transform: [{ scale: isStreaming ? 0.86 : 1 }],
    };
  });

  // Smoothly absorbs bubble height line-by-line like AiStreamingHeightAbsorberB
  const bubbleHeightStyle = useAnimatedStyle(() => {
    if (reducedMotion) {
      return { height: 58, opacity: 1 };
    }
    const p = progress.value;
    const h = interpolate(
      p,
      [0.03, 0.215, 0.265, 0.435, 0.485, 0.64, 0.69, 0.965, 0.99],
      [22, 22, 34.5, 34.5, 47.5, 47.5, 58, 58, 22],
      Extrapolation.CLAMP,
    );
    const bubbleOpacity = interpolate(
      p,
      [0.02, 0.05, 0.9, 0.965],
      [0.25, 1, 1, 0.25],
      Extrapolation.CLAMP,
    );
    return {
      height: h,
      opacity: bubbleOpacity,
    };
  });

  const composerProgressStyle = useAnimatedStyle(() => {
    if (reducedMotion) {
      return { opacity: 0.3, transform: [{ translateX: 0 }] };
    }
    const tx = interpolate(
      progress.value,
      [0.04, 0.78, 0.92, 0.98],
      [-96, 0, 0, -96],
      Extrapolation.CLAMP,
    );
    return {
      opacity: interpolate(
        progress.value,
        [0.02, 0.08, 0.88, 0.96],
        [0, 0.72, 0.72, 0],
        Extrapolation.CLAMP,
      ),
      transform: [{ translateX: tx }],
    };
  });

  return (
    <View style={styles.miniScreen}>
      <MiniStageHeader active={active} badge="SMOOTH" livePulse={pulse} />

      <View style={styles.miniCanvas}>
        <View style={[styles.avatarDot, active && styles.avatarDotActive]} />
        <Animated.View onLayout={handleBubbleLayout} style={[styles.bubble, bubbleHeightStyle]}>
          {STREAM_LINES.map((line, index) => (
            <SmoothInkLine
              active={active}
              endAt={SMOOTH_WINDOWS[index].end}
              key={index}
              progress={progress}
              reducedMotion={reducedMotion}
              startAt={SMOOTH_WINDOWS[index].start}
              trackWidth={Math.ceil(bubbleWidth * line.widthRatio)}
              widthPercent={line.widthPercent}
            />
          ))}
        </Animated.View>
      </View>

      <View style={styles.mockInputBar}>
        <View style={styles.inputPill}>
          <Animated.View style={[styles.inputProgressShimmer, composerProgressStyle]} />
        </View>
        <View style={[styles.sendButton, active && styles.sendButtonActive]}>
          <Animated.View style={[styles.sendButtonInner, stopGlyphStyle]} />
        </View>
      </View>
    </View>
  );
});

interface TypewriterLineProps {
  active: boolean;
  caretBlink: SharedValue<number>;
  caretWindow: readonly [number, number];
  inputRange: readonly number[];
  outputRange: readonly number[];
  progress: SharedValue<number>;
  reducedMotion: boolean;
  trackWidth: number;
  widthPercent: `${number}%`;
}

const TypewriterBurstLine = memo(function TypewriterBurstLine({
  active,
  caretBlink,
  caretWindow,
  inputRange,
  outputRange,
  progress,
  reducedMotion,
  trackWidth,
  widthPercent,
}: TypewriterLineProps) {
  const rowStyle = useAnimatedStyle(() => {
    if (reducedMotion) {
      return { opacity: 1 };
    }
    const p = progress.value;
    const visible = p >= caretWindow[0] - 0.005 ? 1 : 0;
    const fadeOut = interpolate(p, [0.9, 0.965], [1, 0], Extrapolation.CLAMP);
    return { opacity: visible * fadeOut };
  });

  const coverStyle = useAnimatedStyle(() => {
    if (reducedMotion) {
      return { transform: [{ translateX: trackWidth + 4 }] };
    }
    const reveal = interpolate(
      progress.value,
      inputRange as number[],
      outputRange as number[],
      Extrapolation.CLAMP,
    );
    const maxCaretX = Math.max(0, trackWidth - 2.5);
    return {
      transform: [{ translateX: reveal * maxCaretX }],
    };
  });

  const caretStyle = useAnimatedStyle(() => {
    if (reducedMotion) {
      return { opacity: 0 };
    }
    const p = progress.value;
    const inWindow = p >= caretWindow[0] && p < caretWindow[1];
    return {
      opacity: inWindow ? caretBlink.value : 0,
    };
  });

  return (
    <Animated.View style={[styles.lineSlot, styles.typewriterLineSlot, { width: widthPercent }, rowStyle]}>
      <View style={[styles.skeletonBar, active && styles.skeletonBarActive]} />
      <Animated.View
        pointerEvents="none"
        style={[
          styles.hardCurtain,
          { width: trackWidth + 8 },
          coverStyle,
        ]}
      >
        <Animated.View
          style={[
            styles.typewriterCaret,
            active ? styles.typewriterCaretActive : styles.typewriterCaretInactive,
            caretStyle,
          ]}
        />
      </Animated.View>
    </Animated.View>
  );
});

const TYPEWRITER_KEYFRAMES: ReadonlyArray<{
  caretWindow: readonly [number, number];
  inputRange: readonly number[];
  outputRange: readonly number[];
}> = [
  {
    caretWindow: [0.03, 0.22],
    inputRange: [0.03, 0.045, 0.11, 0.125, 0.19, 0.205],
    outputRange: [0.04, 0.36, 0.36, 0.72, 0.72, 1],
  },
  {
    caretWindow: [0.22, 0.45],
    inputRange: [0.22, 0.235, 0.295, 0.31, 0.37, 0.385, 0.43, 0.445],
    outputRange: [0.04, 0.28, 0.28, 0.58, 0.58, 0.84, 0.84, 1],
  },
  {
    caretWindow: [0.45, 0.65],
    inputRange: [0.45, 0.465, 0.525, 0.54, 0.60, 0.615, 0.635, 0.65],
    outputRange: [0.04, 0.32, 0.32, 0.66, 0.66, 0.9, 0.9, 1],
  },
  {
    caretWindow: [0.65, 0.9],
    inputRange: [0.65, 0.665, 0.725, 0.74],
    outputRange: [0.06, 0.54, 0.54, 1],
  },
];

/**
 * 经典机械打字机预览（100% UI 线程 Reanimated，零 setState 抖动）：
 * 分段离散 Token 突发长出 + 像素级精准跟随的呼吸光标。
 */
export const TypewriterSkeletonPreview = memo(function TypewriterSkeletonPreview({
  active,
  reducedMotion,
}: {
  active: boolean;
  reducedMotion: boolean;
}) {
  const [bubbleWidth, setBubbleWidth] = useState(DEFAULT_TRACK_WIDTH);
  const progress = useSharedValue(reducedMotion ? 0.82 : 0);
  const caretBlink = useSharedValue(1);

  useEffect(() => {
    cancelAnimation(progress);
    cancelAnimation(caretBlink);
    if (reducedMotion) {
      progress.value = 0.82;
      caretBlink.value = 0;
      return;
    }
    progress.value = 0;
    progress.value = withRepeat(
      withTiming(1, { duration: STREAM_CYCLE_MS, easing: Easing.linear }),
      -1,
      false,
    );
    caretBlink.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 120 }),
        withTiming(1, { duration: 220 }),
        withTiming(0.18, { duration: 110 }),
        withTiming(0.18, { duration: 140 }),
      ),
      -1,
      false,
    );
    return () => {
      cancelAnimation(progress);
      cancelAnimation(caretBlink);
    };
  }, [caretBlink, progress, reducedMotion]);

  const handleBubbleLayout = useCallback((event: LayoutChangeEvent) => {
    const inner = Math.max(48, Math.round(event.nativeEvent.layout.width - 14));
    setBubbleWidth((prev) => (Math.abs(prev - inner) > 2 ? inner : prev));
  }, []);

  const stopGlyphStyle = useAnimatedStyle(() => {
    if (reducedMotion) {
      return { borderRadius: 6, transform: [{ scale: 1 }] };
    }
    const isTyping = progress.value >= 0.03 && progress.value <= 0.76;
    return {
      borderRadius: isTyping ? 2 : 6,
      transform: [{ scale: isTyping ? 0.86 : 1 }],
    };
  });

  return (
    <View style={styles.miniScreen}>
      <MiniStageHeader active={active} badge="BURST" />

      <View style={styles.miniCanvas}>
        <View style={[styles.avatarDot, active && styles.avatarDotActive]} />
        <View onLayout={handleBubbleLayout} style={styles.bubble}>
          {STREAM_LINES.map((line, index) => (
            <TypewriterBurstLine
              active={active}
              caretBlink={caretBlink}
              caretWindow={TYPEWRITER_KEYFRAMES[index].caretWindow}
              inputRange={TYPEWRITER_KEYFRAMES[index].inputRange}
              key={index}
              outputRange={TYPEWRITER_KEYFRAMES[index].outputRange}
              progress={progress}
              reducedMotion={reducedMotion}
              trackWidth={Math.ceil(bubbleWidth * line.widthRatio)}
              widthPercent={line.widthPercent}
            />
          ))}
        </View>
      </View>

      <View style={styles.mockInputBar}>
        <View style={styles.inputPill} />
        <View style={[styles.sendButton, active && styles.sendButtonActive]}>
          <Animated.View style={[styles.sendButtonInner, stopGlyphStyle]} />
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  tilePressable: {
    flex: 1,
  },
  selectorTile: {
    borderRadius: radius.lg,
    gap: 9,
    padding: 9,
  },
  stageContainer: {
    borderRadius: 8,
    overflow: 'hidden',
    position: 'relative',
  },
  topInkAccent: {
    backgroundColor: colors.list.inkPrimary,
    height: 2,
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  miniScreen: {
    backgroundColor: colors.list.paperPlate,
    borderColor: colors.list.hairline,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    height: 120,
    justifyContent: 'space-between',
    overflow: 'hidden',
  },
  miniHeader: {
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderBottomColor: colors.list.hairline,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    height: 17,
    justifyContent: 'space-between',
    paddingHorizontal: 6,
  },
  miniHeaderLeft: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4,
  },
  miniStatusDot: {
    borderRadius: 2.5,
    height: 4.5,
    width: 4.5,
  },
  miniStatusDotActive: {
    backgroundColor: colors.list.terracotta,
  },
  miniStatusDotInactive: {
    backgroundColor: colors.list.borderMedium,
  },
  miniHeaderTitleBar: {
    backgroundColor: colors.list.borderSubtle,
    borderRadius: 2,
    height: 3.5,
    width: 24,
  },
  miniBadgeText: {
    color: colors.list.inkMuted,
    fontFamily: MONO_FONT_FAMILY,
    fontSize: 7.5,
    fontWeight: '400',
    includeFontPadding: false,
    letterSpacing: 0.45,
  },
  miniBadgeTextActive: {
    color: colors.list.inkPrimary,
  },
  miniCanvas: {
    alignItems: 'flex-start',
    flex: 1,
    flexDirection: 'row',
    paddingBottom: 4,
    paddingHorizontal: 6,
    paddingTop: 6,
  },
  avatarDot: {
    backgroundColor: colors.list.inkMuted,
    borderRadius: 6.5,
    height: 13,
    marginRight: 5,
    marginTop: 2,
    opacity: 0.55,
    width: 13,
  },
  avatarDotActive: {
    backgroundColor: colors.list.inkPrimary,
    opacity: 0.85,
  },
  bubble: {
    backgroundColor: '#FFFFFF',
    borderColor: colors.list.borderSubtle,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    gap: 5.5,
    height: 58,
    justifyContent: 'flex-start',
    overflow: 'hidden',
    paddingHorizontal: 7,
    paddingVertical: 7,
  },
  lineSlot: {
    height: 7.5,
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
  },
  typewriterLineSlot: {
    paddingRight: 3,
  },
  skeletonBar: {
    backgroundColor: colors.list.inkSecondary,
    borderRadius: 3,
    height: 5.5,
    opacity: 0.56,
    width: '100%',
  },
  skeletonBarActive: {
    backgroundColor: colors.list.inkPrimary,
    opacity: 0.72,
  },
  featherCurtain: {
    bottom: 0,
    flexDirection: 'row',
    left: 0,
    position: 'absolute',
    top: 0,
  },
  featherEdge: {
    height: '100%',
    width: FEATHER_EDGE_WIDTH,
  },
  curtainSolidFill: {
    backgroundColor: '#FFFFFF',
    flex: 1,
    height: '100%',
  },
  hardCurtain: {
    alignItems: 'flex-start',
    backgroundColor: '#FFFFFF',
    bottom: 0,
    justifyContent: 'center',
    left: 0,
    position: 'absolute',
    top: 0,
  },
  typewriterCaret: {
    borderRadius: 1,
    height: 7.5,
    width: 1.8,
  },
  typewriterCaretActive: {
    backgroundColor: colors.list.terracotta,
  },
  typewriterCaretInactive: {
    backgroundColor: colors.list.inkSecondary,
  },
  mockInputBar: {
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderTopColor: colors.list.hairline,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 4,
    height: 21,
    paddingHorizontal: 5,
  },
  inputPill: {
    backgroundColor: colors.list.paperCanvas,
    borderColor: colors.list.borderSubtle,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    height: 11,
    overflow: 'hidden',
  },
  inputProgressShimmer: {
    backgroundColor: colors.list.paperStamp,
    height: '100%',
    width: '100%',
  },
  sendButton: {
    alignItems: 'center',
    backgroundColor: colors.list.inkMuted,
    borderRadius: 6,
    height: 12,
    justifyContent: 'center',
    width: 12,
  },
  sendButtonActive: {
    backgroundColor: colors.list.inkPrimary,
  },
  sendButtonInner: {
    backgroundColor: '#FFFFFF',
    height: 5,
    width: 5,
  },
  tileFooter: {
    gap: 3,
    paddingHorizontal: 2,
  },
  tileHeaderRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: spacing[1],
  },
  tileTitle: {
    color: colors.list.inkPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
  tileTitleMuted: {
    color: colors.list.inkSecondary,
  },
  tileSubtitle: {
    color: colors.list.inkSecondary,
    fontSize: 11,
    lineHeight: 15,
  },
  radioCircle: {
    alignItems: 'center',
    borderRadius: 8,
    borderWidth: 1.5,
    height: 16,
    justifyContent: 'center',
    width: 16,
  },
  radioDot: {
    backgroundColor: colors.list.inkPrimary,
    borderRadius: 4,
    height: 8,
    width: 8,
  },
});
