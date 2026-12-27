import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { memo, useCallback, useMemo, useRef } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import Svg, { Line } from 'react-native-svg';

import { colors, spacing, typography } from '../../design/tokens';
import {
  computeJogStepTime,
  DEFAULT_PX_PER_FRAME,
  DEFAULT_VIDEO_FPS,
  formatFrameTimecode,
  stepVideoByFrames,
  type AbLoopRange,
} from '../../utils/videoJogWheelMath';

const WHEEL_TICK_SPACING = 10;
const WHEEL_TICK_COUNT = 56;
const HAPTIC_THROTTLE_MS = 24;

export interface VideoJogWheelDeckProps {
  visible: boolean;
  currentTimeSec: number;
  durationSec: number;
  abPointASec: number | null;
  abLoop: AbLoopRange | null;
  opticalEnabled: boolean;
  isCapturingStill: boolean;
  isExtractingStoryboard: boolean;
  onSeekFrame: (timeSec: number) => void;
  onSeekPreview?: (timeSec: number) => void;
  onJogActiveChange?: (active: boolean) => void;
  onSetAbPointA: () => void;
  onSetAbPointB: () => void;
  onClearAbLoop: () => void;
  onCaptureStill: () => void;
  onOpenStoryboard: () => void;
  onToggleOptical: () => void;
  onClose: () => void;
}

/**
 * Restrained Leica/DaVinci-style matte darkroom Cinema Jog-Wheel deck (<= 96dp tall):
 * - Tactile horizontal vernier wheel stepping 1/24s frames with throttled ratchet haptics.
 * - Single-row controls for -1F / +1F, A-B loop, lossless still capture, storyboard, and optical stage.
 */
export const VideoJogWheelDeck = memo(function VideoJogWheelDeck({
  visible,
  currentTimeSec,
  durationSec,
  abPointASec,
  abLoop,
  opticalEnabled,
  isCapturingStill,
  isExtractingStoryboard,
  onSeekFrame,
  onSeekPreview,
  onJogActiveChange,
  onSetAbPointA,
  onSetAbPointB,
  onClearAbLoop,
  onCaptureStill,
  onOpenStoryboard,
  onToggleOptical,
  onClose,
}: VideoJogWheelDeckProps) {
  const wheelOffsetSV = useSharedValue(0);
  const anchorTimeRef = useRef(0);
  const lastFrameRef = useRef(-1);
  const lastTargetTimeRef = useRef<number | null>(null);
  const lastHapticAtRef = useRef(0);

  // Ref-backed props so RNGH `panGesture` NEVER reconstructs mid-drag as `currentTimeSec` ticks.
  const currentTimeRef = useRef(currentTimeSec);
  currentTimeRef.current = currentTimeSec;
  const durationRef = useRef(durationSec);
  durationRef.current = durationSec;
  const onSeekFrameRef = useRef(onSeekFrame);
  onSeekFrameRef.current = onSeekFrame;
  const onSeekPreviewRef = useRef(onSeekPreview);
  onSeekPreviewRef.current = onSeekPreview;
  const onJogActiveChangeRef = useRef(onJogActiveChange);
  onJogActiveChangeRef.current = onJogActiveChange;

  const handleJogStartJS = useCallback(() => {
    anchorTimeRef.current = currentTimeRef.current;
    lastFrameRef.current = Math.round(currentTimeRef.current * DEFAULT_VIDEO_FPS);
    lastTargetTimeRef.current = null;
    onJogActiveChangeRef.current?.(true);
  }, []);

  const handleJogUpdateJS = useCallback((translationX: number) => {
    const dur = durationRef.current;
    if (!Number.isFinite(dur) || dur <= 0) {
      return;
    }
    const result = computeJogStepTime(
      anchorTimeRef.current,
      translationX,
      DEFAULT_VIDEO_FPS,
      DEFAULT_PX_PER_FRAME,
      dur,
    );
    if (result.frameIndex !== lastFrameRef.current) {
      lastFrameRef.current = result.frameIndex;
      lastTargetTimeRef.current = result.targetTimeSec;
      const previewCb = onSeekPreviewRef.current ?? onSeekFrameRef.current;
      previewCb(result.targetTimeSec);
      const now = Date.now();
      if (now - lastHapticAtRef.current >= HAPTIC_THROTTLE_MS) {
        lastHapticAtRef.current = now;
        void Haptics.selectionAsync().catch(() => undefined);
      }
    }
  }, []);

  const handleJogEndJS = useCallback(() => {
    const finalTarget = lastTargetTimeRef.current;
    lastTargetTimeRef.current = null;
    if (finalTarget != null && durationRef.current > 0) {
      onSeekFrameRef.current(finalTarget);
    }
    onJogActiveChangeRef.current?.(false);
  }, []);

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetX([-3, 3])
        .failOffsetY([-18, 18])
        .onStart(() => {
          'worklet';
          runOnJS(handleJogStartJS)();
        })
        .onUpdate((evt) => {
          'worklet';
          wheelOffsetSV.value = (evt.translationX % (WHEEL_TICK_SPACING * 5));
          runOnJS(handleJogUpdateJS)(evt.translationX);
        })
        .onFinalize(() => {
          'worklet';
          wheelOffsetSV.value = 0;
          runOnJS(handleJogEndJS)();
        }),
    [handleJogEndJS, handleJogStartJS, handleJogUpdateJS, wheelOffsetSV],
  );

  const tickStripStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: wheelOffsetSV.value }],
  }));

  if (!visible) {
    return null;
  }

  const timecode = formatFrameTimecode(currentTimeSec * 1000, DEFAULT_VIDEO_FPS);
  const abLabel = abLoop
    ? 'A—B 循环中'
    : abPointASec != null
      ? '定 B 点'
      : 'A—B';

  return (
    <View style={styles.deckCard}>
      {/* Row 1: Frame step buttons + vernier jog wheel + crisp timecode + close */}
      <View style={styles.wheelRow}>
        <Pressable
          accessibilityLabel="后退一帧"
          accessibilityRole="button"
          disabled={durationSec <= 0}
          hitSlop={6}
          onPress={() => {
            if (durationSec <= 0) return;
            void Haptics.selectionAsync().catch(() => undefined);
            onSeekFrame(stepVideoByFrames(currentTimeSec, -1, DEFAULT_VIDEO_FPS, durationSec));
          }}
          style={({ pressed }) => [styles.stepBtn, pressed && styles.pressed]}
        >
          <Text style={styles.stepBtnText}>‹ 1F</Text>
        </Pressable>

        <GestureDetector gesture={panGesture}>
          <View style={styles.wheelViewport}>
            <Animated.View style={[styles.wheelTickStrip, tickStripStyle]}>
              <Svg height={28} width={WHEEL_TICK_COUNT * WHEEL_TICK_SPACING}>
                {Array.from({ length: WHEEL_TICK_COUNT }).map((_, i) => {
                  const isMajor = i % 5 === 0;
                  const x = i * WHEEL_TICK_SPACING + WHEEL_TICK_SPACING / 2;
                  return (
                    <Line
                      key={`tick-${i}`}
                      stroke={isMajor ? 'rgba(244,244,242,0.72)' : 'rgba(244,244,242,0.28)'}
                      strokeWidth={isMajor ? 1.4 : 0.9}
                      x1={x}
                      x2={x}
                      y1={isMajor ? 5 : 10}
                      y2={isMajor ? 23 : 18}
                    />
                  );
                })}
              </Svg>
            </Animated.View>
            <View pointerEvents="none" style={styles.centerNeedle} />
          </View>
        </GestureDetector>

        <Pressable
          accessibilityLabel="前进一帧"
          accessibilityRole="button"
          disabled={durationSec <= 0}
          hitSlop={6}
          onPress={() => {
            if (durationSec <= 0) return;
            void Haptics.selectionAsync().catch(() => undefined);
            onSeekFrame(stepVideoByFrames(currentTimeSec, 1, DEFAULT_VIDEO_FPS, durationSec));
          }}
          style={({ pressed }) => [styles.stepBtn, pressed && styles.pressed]}
        >
          <Text style={styles.stepBtnText}>1F ›</Text>
        </Pressable>

        <Text style={styles.timecodeText}>{timecode}</Text>

        <Pressable
          accessibilityLabel="收起飞轮实验室"
          accessibilityRole="button"
          hitSlop={8}
          onPress={onClose}
          style={({ pressed }) => [styles.closeIconBtn, pressed && styles.pressed]}
        >
          <Ionicons color="rgba(244,244,242,0.7)" name="close" size={16} />
        </Pressable>
      </View>

      {/* Row 2: Compact action capsules */}
      <View style={styles.actionRow}>
        <Pressable
          accessibilityLabel={abLabel}
          accessibilityRole="button"
          onPress={() => {
            void Haptics.selectionAsync().catch(() => undefined);
            if (abLoop) {
              onClearAbLoop();
            } else if (abPointASec == null) {
              onSetAbPointA();
            } else {
              onSetAbPointB();
            }
          }}
          style={({ pressed }) => [
            styles.chipBtn,
            (abLoop || abPointASec != null) && styles.chipBtnAmber,
            pressed && styles.pressed,
          ]}
        >
          <Ionicons
            color={abLoop || abPointASec != null ? '#101012' : colors.gallery.darkroomInk}
            name="repeat-outline"
            size={13}
          />
          <Text
            numberOfLines={1}
            style={[
              styles.chipText,
              (abLoop || abPointASec != null) && styles.chipTextDark,
            ]}
          >
            {abLabel}
          </Text>
        </Pressable>

        <Pressable
          accessibilityLabel="定格当前帧存入 IP"
          accessibilityRole="button"
          disabled={isCapturingStill}
          onPress={() => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
            onCaptureStill();
          }}
          style={({ pressed }) => [styles.chipBtn, pressed && styles.pressed]}
        >
          {isCapturingStill ? (
            <ActivityIndicator color={colors.gallery.darkroomInk} size="small" />
          ) : (
            <Ionicons color={colors.gallery.darkroomInk} name="camera-outline" size={13} />
          )}
          <Text numberOfLines={1} style={styles.chipText}>
            {isCapturingStill ? '截取中' : '定格入库'}
          </Text>
        </Pressable>

        <Pressable
          accessibilityLabel="生成电影分镜接触表"
          accessibilityRole="button"
          disabled={isExtractingStoryboard}
          onPress={() => {
            void Haptics.selectionAsync().catch(() => undefined);
            onOpenStoryboard();
          }}
          style={({ pressed }) => [styles.chipBtn, pressed && styles.pressed]}
        >
          {isExtractingStoryboard ? (
            <ActivityIndicator color={colors.gallery.darkroomInk} size="small" />
          ) : (
            <Ionicons color={colors.gallery.darkroomInk} name="grid-outline" size={12.5} />
          )}
          <Text numberOfLines={1} style={styles.chipText}>
            分镜表
          </Text>
        </Pressable>

        <Pressable
          accessibilityLabel="开启视频光学透视镜"
          accessibilityRole="button"
          onPress={() => {
            void Haptics.selectionAsync().catch(() => undefined);
            onToggleOptical();
          }}
          style={({ pressed }) => [
            styles.chipBtn,
            opticalEnabled && styles.chipBtnActive,
            pressed && styles.pressed,
          ]}
        >
          <Ionicons
            color={opticalEnabled ? '#101012' : colors.gallery.darkroomInk}
            name="scan-outline"
            size={13}
          />
          <Text
            numberOfLines={1}
            style={[styles.chipText, opticalEnabled && styles.chipTextDark]}
          >
            光学透视
          </Text>
        </Pressable>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  deckCard: {
    backgroundColor: 'rgba(14, 15, 18, 0.94)',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 8,
    marginBottom: 8,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  wheelRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  stepBtn: {
    alignItems: 'center',
    borderColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    height: 28,
    justifyContent: 'center',
    paddingHorizontal: 7,
  },
  stepBtnText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.mono,
    fontSize: 10.5,
    fontVariant: ['tabular-nums'],
  },
  wheelViewport: {
    alignItems: 'center',
    backgroundColor: '#0A0B0D',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    height: 28,
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
  },
  wheelTickStrip: {
    alignItems: 'center',
    height: 28,
    justifyContent: 'center',
  },
  centerNeedle: {
    backgroundColor: '#F5B841',
    bottom: 2,
    position: 'absolute',
    top: 2,
    width: 1.5,
  },
  timecodeText: {
    color: '#F5B841',
    fontFamily: typography.family.mono,
    fontSize: 10.5,
    fontVariant: ['tabular-nums'],
    minWidth: 56,
    textAlign: 'right',
  },
  closeIconBtn: {
    alignItems: 'center',
    height: 26,
    justifyContent: 'center',
    width: 24,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 6,
  },
  chipBtn: {
    alignItems: 'center',
    borderColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    flexDirection: 'row',
    gap: 4,
    height: 30,
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  chipBtnActive: {
    backgroundColor: colors.gallery.darkroomInk,
    borderColor: colors.gallery.darkroomInk,
  },
  chipBtnAmber: {
    backgroundColor: '#F5B841',
    borderColor: '#F5B841',
  },
  chipText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.base,
    fontSize: 11,
    fontWeight: '500',
  },
  chipTextDark: {
    color: '#101012',
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.65,
  },
});
