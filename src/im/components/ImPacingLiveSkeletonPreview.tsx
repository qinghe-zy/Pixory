import { Ionicons } from '@expo/vector-icons';
import React, { memo, useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { colors } from '../../design/tokens/colors';
import type { ImCharSpeedGear, ImIntervalMode } from '../config/pacingProfile';
import { imPacingSkeletonStyles as styles } from './imPacingLiveSkeletonStyles';

export interface ImPacingLiveSkeletonPreviewProps {
  intervalMode: ImIntervalMode;
  charDelayEnabled: boolean;
  charSpeedGear: ImCharSpeedGear;
  debounceWaitSec: number;
  voiceReplyEnabled: boolean;
}

export function computePreviewTimings({
  intervalMode,
  charDelayEnabled,
  charSpeedGear,
  debounceWaitSec,
}: Omit<ImPacingLiveSkeletonPreviewProps, 'voiceReplyEnabled'>) {
  const scaledDebounceMs = Math.min(900, Math.max(220, Math.round(180 + debounceWaitSec * 36)));
  const baseIntervalMs =
    intervalMode === 'fast'
      ? 220
      : intervalMode === 'slow'
        ? 760
        : intervalMode === 'random'
          ? 420
          : 440;
  const charExtraMs = !charDelayEnabled
    ? 0
    : charSpeedGear === 'fast'
      ? 140
      : charSpeedGear === 'slow'
        ? 480
        : 280;

  return {
    userSecondMsgMs: 240,
    debounceHoldMs: scaledDebounceMs,
    firstReplyMs: 420,
    secondReplyGapMs: baseIntervalMs + charExtraMs,
    endHoldMs: 1850,
  };
}

type StagePhase = 'user_1' | 'user_2_wait' | 'typing_1' | 'reply_1_typing_2' | 'reply_2_done';

export const ImPacingLiveSkeletonPreview = memo(function ImPacingLiveSkeletonPreview({
  intervalMode,
  charDelayEnabled,
  charSpeedGear,
  debounceWaitSec,
  voiceReplyEnabled,
}: ImPacingLiveSkeletonPreviewProps) {
  const reducedMotion = useReducedMotion();
  const [phase, setPhase] = useState<StagePhase>('reply_2_done');
  const dotPulse = useSharedValue(0.35);
  const debounceBar = useSharedValue(0);

  const timings = useMemo(
    () =>
      computePreviewTimings({
        intervalMode,
        charDelayEnabled,
        charSpeedGear,
        debounceWaitSec,
      }),
    [charDelayEnabled, charSpeedGear, debounceWaitSec, intervalMode],
  );

  useEffect(() => {
    cancelAnimation(dotPulse);
    cancelAnimation(debounceBar);

    if (reducedMotion) {
      setPhase('reply_2_done');
      dotPulse.value = 0.8;
      debounceBar.value = 1;
      return;
    }

    dotPulse.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 360, easing: Easing.inOut(Easing.quad) }),
        withTiming(0.3, { duration: 360, easing: Easing.inOut(Easing.quad) }),
      ),
      -1,
      false,
    );

    let cancelled = false;
    const timers: Array<ReturnType<typeof setTimeout>> = [];
    const schedule = (fn: () => void, ms: number) => {
      const id = setTimeout(() => {
        if (!cancelled) fn();
      }, ms);
      timers.push(id);
    };

    const runLoop = () => {
      if (cancelled) return;
      setPhase('user_1');
      debounceBar.value = 0;

      schedule(() => {
        setPhase('user_2_wait');
        debounceBar.value = 0;
        debounceBar.value = withTiming(1, {
          duration: timings.debounceHoldMs,
          easing: Easing.linear,
        });
      }, timings.userSecondMsgMs);

      const tTyping1 = timings.userSecondMsgMs + timings.debounceHoldMs;
      schedule(() => {
        setPhase('typing_1');
      }, tTyping1);

      const tReply1 = tTyping1 + timings.firstReplyMs;
      schedule(() => {
        setPhase('reply_1_typing_2');
      }, tReply1);

      const tReply2 = tReply1 + timings.secondReplyGapMs;
      schedule(() => {
        setPhase('reply_2_done');
      }, tReply2);

      schedule(runLoop, tReply2 + timings.endHoldMs);
    };

    runLoop();

    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
      cancelAnimation(dotPulse);
      cancelAnimation(debounceBar);
    };
  }, [debounceBar, dotPulse, reducedMotion, timings, voiceReplyEnabled]);

  const typingStyle = useAnimatedStyle(() => ({
    opacity: dotPulse.value,
  }));

  const debounceProgressStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: debounceBar.value }],
  }));

  const intervalLabel =
    intervalMode === 'fast'
      ? '200ms'
      : intervalMode === 'slow'
        ? '600ms'
        : intervalMode === 'random'
          ? '200~500ms'
          : '350ms';

  const showUser2 = phase !== 'user_1';
  const showDebounce = phase === 'user_2_wait';
  const showTyping = phase === 'typing_1' || phase === 'reply_1_typing_2';
  const showReply1 = phase === 'reply_1_typing_2' || phase === 'reply_2_done';
  const showReply2 = phase === 'reply_2_done';

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>伴聊节律实时微缩舞台</Text>
        <View style={styles.telemetryPill}>
          <Text style={styles.telemetryText}>
            {`间隔 ${intervalLabel} · 聚合 ${debounceWaitSec}s · ${voiceReplyEnabled ? '含语音' : '纯文本'}`}
          </Text>
        </View>
      </View>

      <View style={styles.stage}>
        {/* 右侧用户连发聚合演示 */}
        <View style={styles.userCluster}>
          <View style={styles.userRow}>
            <View style={[styles.userBubble, { width: 84 }]}>
              <View style={styles.userSkeletonBar} />
            </View>
            <View style={styles.userAvatar} />
          </View>
          {showUser2 ? (
            <View style={styles.userRow}>
              <View style={[styles.userBubble, { width: 112 }]}>
                <View style={styles.userSkeletonBar} />
              </View>
              <View style={styles.userAvatarSpacer} />
            </View>
          ) : null}
          {showDebounce ? (
            <View style={styles.debounceTrack}>
              <Animated.View style={[styles.debounceFill, debounceProgressStyle]} />
            </View>
          ) : null}
        </View>

        {/* 左侧伴侣分句连发与拟真语音条演示 */}
        <View style={styles.companionCluster}>
          {showReply1 ? (
            <View style={styles.companionRow}>
              <View style={styles.companionAvatar} />
              <View style={styles.companionTextBubble}>
                <View style={[styles.companionBar, { width: 96 }]} />
              </View>
            </View>
          ) : null}

          {showReply2 ? (
            <View style={styles.companionRow}>
              <View style={styles.companionAvatarSpacer} />
              {voiceReplyEnabled ? (
                <View style={styles.voiceBubble}>
                  <Ionicons color={colors.list.inkPrimary} name="volume-medium-outline" size={12} />
                  <View style={styles.waveRow}>
                    <View style={[styles.waveStick, { height: 5 }]} />
                    <View style={[styles.waveStick, { height: 9 }]} />
                    <View style={[styles.waveStick, { height: 11 }]} />
                    <View style={[styles.waveStick, { height: 7 }]} />
                    <View style={[styles.waveStick, { height: 5 }]} />
                  </View>
                  <Text style={styles.voiceSecText}>6&quot;</Text>
                </View>
              ) : (
                <View style={styles.companionTextBubble}>
                  <View style={[styles.companionBar, { width: 128 }]} />
                  <View style={[styles.companionBar, { width: 78, marginTop: 4 }]} />
                </View>
              )}
            </View>
          ) : null}

          {showTyping ? (
            <View style={styles.companionRow}>
              {showReply1 ? <View style={styles.companionAvatarSpacer} /> : <View style={styles.companionAvatar} />}
              <Animated.View style={[styles.typingPill, typingStyle]}>
                <View style={styles.typingDot} />
                <View style={styles.typingDot} />
                <View style={styles.typingDot} />
              </Animated.View>
            </View>
          ) : null}
        </View>
      </View>
    </View>
  );
});
