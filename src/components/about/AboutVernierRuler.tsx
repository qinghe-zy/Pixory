import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Easing,
  Extrapolation,
  FadeIn,
  FadeOut,
  interpolate,
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDecay,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { spacing, typography } from '../../design/tokens';
import type { AboutEditorialPalette } from './AboutArchivalPaper';
import {
  formatArchivalDateDot,
  formatJournalDateZh,
  resolveLocalDateForDayIndex,
  type PlaybackAchievement,
} from './aboutJournalHelpers';

const TICK_SPACING = 15;
const VIRTUAL_WINDOW_RADIUS = 26;
const WINDOW_RECENTER_THRESHOLD = 8;
const HAPTIC_THROTTLE_MS = 40;
const PLAYBACK_ACHIEVEMENT_PAUSE_MS = 2100;
const MAGNETIC_SNAP_RADIUS = 0.45;
const SNAP_SPRING = { damping: 24, stiffness: 260, mass: 0.9 };

function resolveAdaptiveStepMs(totalDays: number): number {
  return Math.max(55, Math.min(180, Math.round(9000 / Math.max(1, totalDays))));
}

interface VernierTickProps {
  day: number;
  totalDays: number;
  hasAchievement: boolean;
  positionSV: SharedValue<number>;
  centerX: number;
  inkColor: string;
  mutedColor: string;
  cinnabarColor: string;
}

const VernierTick = memo(function VernierTick({
  day,
  totalDays,
  hasAchievement,
  positionSV,
  centerX,
  inkColor,
  mutedColor,
  cinnabarColor,
}: VernierTickProps) {
  const isMajor = day === 1 || day === totalDays || day % 5 === 0;
  const baseHeight = isMajor ? 16 : 10;

  const tickWrapStyle = useAnimatedStyle(() => {
    const dist = day - positionSV.value;
    const absDist = Math.abs(dist);
    const tx = centerX + dist * TICK_SPACING;
    const opacity = interpolate(
      absDist,
      [0, 2.5, 11, 18.5],
      [1, 0.68, 0.28, 0],
      Extrapolation.CLAMP,
    );
    return {
      opacity,
      transform: [{ translateX: tx }],
    };
  });

  const barStyle = useAnimatedStyle(() => {
    const absDist = Math.abs(day - positionSV.value);
    const scaleY = interpolate(
      absDist,
      [0, 2.2, 8, 16],
      [1.08, 0.84, 0.62, 0.46],
      Extrapolation.CLAMP,
    );
    return {
      transform: [{ scaleY }],
    };
  });

  const labelOpacityStyle = useAnimatedStyle(() => {
    const absDist = Math.abs(day - positionSV.value);
    return {
      opacity: interpolate(absDist, [0, 4.5, 10], [0.78, 0.36, 0], Extrapolation.CLAMP),
    };
  });

  return (
    <Animated.View pointerEvents="none" style={[styles.tickColumn, tickWrapStyle]}>
      <View style={styles.dotSlot}>
        {hasAchievement ? (
          <View style={[styles.achievementDot, { backgroundColor: cinnabarColor }]} />
        ) : null}
      </View>
      <View style={styles.barAnchor}>
        <Animated.View
          style={[
            styles.tickBar,
            {
              height: baseHeight,
              width: hasAchievement ? 1.4 : isMajor ? 1.15 : 0.85,
              backgroundColor: hasAchievement ? cinnabarColor : isMajor ? inkColor : mutedColor,
            },
            barStyle,
          ]}
        />
      </View>
      {isMajor ? (
        <Animated.Text style={[styles.tickLabel, { color: mutedColor }, labelOpacityStyle]}>
          {day}
        </Animated.Text>
      ) : null}
    </Animated.View>
  );
});

interface AboutVernierRulerProps {
  totalDays: number;
  firstUseDate: number;
  achievementsByDay: Map<number, PlaybackAchievement[]>;
  selectedDay: number;
  onSelectDay: (day: number) => void;
  onActiveAchievementChange: (achievement: PlaybackAchievement | null) => void;
  onPressAchievement: (achievement: PlaybackAchievement) => void;
  isFocused: boolean;
  skipEntrance?: boolean;
  palette: AboutEditorialPalette;
}

/**
 * Halide / Leica optical depth vernier timeline ruler:
 * - Renders a fixed ±22-day virtual window (<= 45 ticks even for 3650+ companion days).
 * - Horizontal-locked Pan gesture + `withDecay` inertia + rubber-band edge resistance + magnetic achievement snap.
 * - Throttles cross-day selection haptics to >= 40ms to prevent Android Vibrator HAL queueing.
 * - Day 1 quiet state hides meaningless playback button and shows a calm starting archival mark.
 * - Pausing on intentional achievement navigation keeps the ruler parked on return; only background/unintended blur auto-resumes.
 */
export const AboutVernierRuler = memo(function AboutVernierRuler({
  totalDays,
  firstUseDate,
  achievementsByDay,
  selectedDay,
  onSelectDay,
  onActiveAchievementChange,
  onPressAchievement,
  isFocused,
  skipEntrance = false,
  palette,
}: AboutVernierRulerProps) {
  const { width: screenWidth } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const rulerWidth = Math.max(220, screenWidth - spacing[6] * 2);
  const centerX = rulerWidth / 2;

  const safeTotalDays = Math.max(1, totalDays);
  const clampedSelectedDay = Math.max(1, Math.min(safeTotalDays, selectedDay));

  const shouldClockworkArrive = !skipEntrance && !reducedMotion && safeTotalDays > 5 && clampedSelectedDay === safeTotalDays;
  const positionSV = useSharedValue(shouldClockworkArrive ? Math.max(1, clampedSelectedDay - 7) : clampedSelectedDay);
  const dragStartDaySV = useSharedValue(clampedSelectedDay);
  const isUserInteractingSV = useSharedValue(false);
  const reticlePulseSV = useSharedValue(1);
  const arrivalDoneRef = useRef(false);

  // Clockwork arrival glide: vernier ticks glide smoothly 7 days into Today & lock with a subtle reticle pulse
  useEffect(() => {
    if (arrivalDoneRef.current) return;
    arrivalDoneRef.current = true;
    if (!shouldClockworkArrive) return;
    positionSV.value = withDelay(
      120,
      withTiming(clampedSelectedDay, {
        duration: 740,
        easing: Easing.out(Easing.exp),
      }),
    );
    reticlePulseSV.value = withDelay(
      760,
      withSequence(
        withTiming(1.22, { duration: 130, easing: Easing.out(Easing.cubic) }),
        withSpring(1, { damping: 16, stiffness: 240 }),
      ),
    );
  }, [clampedSelectedDay, positionSV, reticlePulseSV, shouldClockworkArrive]);

  const reticleAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ scaleY: reticlePulseSV.value }],
  }));

  const [windowCenterDay, setWindowCenterDay] = useState(clampedSelectedDay);
  const windowCenterDayRef = useRef(clampedSelectedDay);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isPausedByBlur, setIsPausedByBlur] = useState(false);
  const [daySubIndex, setDaySubIndex] = useState(0);

  const syncWindowCenter = useCallback((targetDay: number, force = false) => {
    if (force || Math.abs(targetDay - windowCenterDayRef.current) >= WINDOW_RECENTER_THRESHOLD) {
      windowCenterDayRef.current = targetDay;
      setWindowCenterDay(targetDay);
    }
  }, []);

  const animateRulerToDay = useCallback(
    (targetDay: number) => {
      syncWindowCenter(targetDay, true);
      if (reducedMotion) {
        cancelAnimation(positionSV);
        positionSV.value = targetDay;
        return;
      }
      // If jumping across > 25 days, stage 6 ticks away so user sees crisp ticks glide home instead of blank space
      if (Math.abs(positionSV.value - targetDay) > 25) {
        const approachOffset = targetDay > positionSV.value ? -6 : 6;
        positionSV.value = Math.max(1, Math.min(safeTotalDays, targetDay + approachOffset));
      }
      positionSV.value = withSpring(targetDay, SNAP_SPRING);
    },
    [positionSV, reducedMotion, safeTotalDays, syncWindowCenter],
  );

  const playingRef = useRef(false);
  const playbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playbackDayRef = useRef(1);
  const playbackSubIndexRef = useRef(0);
  const lastHapticAtRef = useRef(0);
  const lastEmittedDayRef = useRef(clampedSelectedDay);
  const intentionalJumpRef = useRef(false);

  // Fast lookup array of achievement days for UI-thread magnetic snap
  const achievementDaysArray = useMemo(
    () => Array.from(achievementsByDay.keys()).sort((a, b) => a - b),
    [achievementsByDay],
  );
  const achievementDaysSV = useSharedValue<number[]>(achievementDaysArray);
  useEffect(() => {
    achievementDaysSV.value = achievementDaysArray;
  }, [achievementDaysArray, achievementDaysSV]);

  // Sync external selectedDay changes (e.g., tapping "回今天" on RollingDayCounter)
  useEffect(() => {
    if (clampedSelectedDay !== lastEmittedDayRef.current && !isUserInteractingSV.value && !playingRef.current) {
      lastEmittedDayRef.current = clampedSelectedDay;
      setDaySubIndex(0);
      animateRulerToDay(clampedSelectedDay);
    }
  }, [animateRulerToDay, clampedSelectedDay, isUserInteractingSV]);

  const clearPlaybackTimer = useCallback(() => {
    if (playbackTimerRef.current !== null) {
      clearTimeout(playbackTimerRef.current);
      playbackTimerRef.current = null;
    }
  }, []);

  const stopPlayback = useCallback(
    (returnToToday: boolean) => {
      clearPlaybackTimer();
      playingRef.current = false;
      setIsPlaying(false);
      setIsPausedByBlur(false);
      if (returnToToday) {
        lastEmittedDayRef.current = safeTotalDays;
        setDaySubIndex(0);
        onSelectDay(safeTotalDays);
        animateRulerToDay(safeTotalDays);
      }
    },
    [animateRulerToDay, clearPlaybackTimer, onSelectDay, safeTotalDays],
  );

  // Active achievements on the currently selected day
  const dayAchievements = achievementsByDay.get(clampedSelectedDay) ?? [];
  const safeSubIndex = dayAchievements.length > 0 ? daySubIndex % dayAchievements.length : 0;
  const activeAchievement = dayAchievements[safeSubIndex] ?? null;

  useEffect(() => {
    onActiveAchievementChange(activeAchievement);
  }, [activeAchievement, onActiveAchievementChange]);

  const handleCrossedDayJS = useCallback(
    (day: number, fromUserGesture: boolean) => {
      const clamped = Math.max(1, Math.min(safeTotalDays, day));
      if (clamped === lastEmittedDayRef.current) return;
      lastEmittedDayRef.current = clamped;
      syncWindowCenter(clamped);
      setDaySubIndex(0);
      onSelectDay(clamped);

      if (fromUserGesture) {
        const now = Date.now();
        if (now - lastHapticAtRef.current >= HAPTIC_THROTTLE_MS) {
          lastHapticAtRef.current = now;
          if (achievementsByDay.has(clamped)) {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
          } else {
            void Haptics.selectionAsync().catch(() => {});
          }
        }
      }
    },
    [achievementsByDay, onSelectDay, safeTotalDays, syncWindowCenter],
  );

  // React to continuous UI-thread position crossing integer day boundaries ONLY during user gestures
  // (programmatic playback start/stop/return-today drives day state directly so intermediate frames never jitter numbers)
  useAnimatedReaction(
    () => Math.max(1, Math.min(safeTotalDays, Math.round(positionSV.value))),
    (nextDay, prevDay) => {
      if (isUserInteractingSV.value && nextDay !== prevDay) {
        runOnJS(handleCrossedDayJS)(nextDay, true);
      }
    },
    [safeTotalDays, handleCrossedDayJS],
  );

  const stepMs = useMemo(() => resolveAdaptiveStepMs(safeTotalDays), [safeTotalDays]);

  // Auto-playback choreography: adaptive pacing glides smoothly through blank stretches and pauses on achievements
  const stepPlayback = useCallback(
    (day: number, subIdx: number, immediateJump = false) => {
      if (!playingRef.current) return;
      playbackDayRef.current = day;
      playbackSubIndexRef.current = subIdx;

      lastEmittedDayRef.current = day;
      syncWindowCenter(day, immediateJump);
      setDaySubIndex(subIdx);
      onSelectDay(day);

      if (reducedMotion || immediateJump) {
        cancelAnimation(positionSV);
        positionSV.value = day;
      } else {
        positionSV.value = withTiming(day, { duration: Math.max(45, stepMs - 10) });
      }

      const list = achievementsByDay.get(day);
      if (list && list.length > 0) {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        playbackTimerRef.current = setTimeout(() => {
          if (!playingRef.current) return;
          if (subIdx + 1 < list.length) {
            stepPlayback(day, subIdx + 1);
          } else if (day < safeTotalDays) {
            stepPlayback(day + 1, 0);
          } else {
            stopPlayback(false);
          }
        }, PLAYBACK_ACHIEVEMENT_PAUSE_MS);
      } else if (day < safeTotalDays) {
        playbackTimerRef.current = setTimeout(() => {
          if (!playingRef.current) return;
          stepPlayback(day + 1, 0);
        }, stepMs);
      } else {
        // Allow the final day slide animation to settle cleanly before exiting playback state
        playbackTimerRef.current = setTimeout(() => {
          stopPlayback(false);
        }, stepMs);
      }
    },
    [achievementsByDay, onSelectDay, positionSV, reducedMotion, safeTotalDays, stepMs, stopPlayback, syncWindowCenter],
  );

  const togglePlayback = useCallback(() => {
    void Haptics.selectionAsync().catch(() => {});
    if (isPlaying) {
      stopPlayback(true);
      return;
    }
    intentionalJumpRef.current = false;
    clearPlaybackTimer();
    playingRef.current = true;
    setIsPlaying(true);
    setIsPausedByBlur(false);
    // Snap cleanly to Day 1 on start so ruler does not sweep backward through 195 -> 1
    stepPlayback(1, 0, true);
  }, [clearPlaybackTimer, isPlaying, stepPlayback, stopPlayback]);

  // Focus discipline: intentional jump pauses permanently; unintended blur pauses & auto-resumes
  useEffect(() => {
    if (!isFocused && isPlaying && playingRef.current) {
      clearPlaybackTimer();
      playingRef.current = false;
      if (intentionalJumpRef.current) {
        setIsPlaying(false);
        setIsPausedByBlur(false);
      } else {
        setIsPausedByBlur(true);
      }
    } else if (isFocused) {
      if (intentionalJumpRef.current) {
        intentionalJumpRef.current = false;
      } else if (isPausedByBlur) {
        setIsPausedByBlur(false);
        playingRef.current = true;
        stepPlayback(playbackDayRef.current, playbackSubIndexRef.current);
      }
    }
  }, [clearPlaybackTimer, isFocused, isPausedByBlur, isPlaying, stepPlayback]);

  useEffect(
    () => () => {
      clearPlaybackTimer();
      playingRef.current = false;
    },
    [clearPlaybackTimer],
  );

  const stopPlaybackFromGestureJS = useCallback(() => {
    if (playingRef.current) {
      clearPlaybackTimer();
      playingRef.current = false;
      setIsPlaying(false);
      setIsPausedByBlur(false);
    }
  }, [clearPlaybackTimer]);

  const snapToNearestWithMagnet = (targetValue: number) => {
    'worklet';
    const clamped = Math.max(1, Math.min(safeTotalDays, targetValue));
    let snapped = Math.round(clamped);
    const achDays = achievementDaysSV.value;
    for (let i = 0; i < achDays.length; i += 1) {
      const candidate = achDays[i];
      if (Math.abs(candidate - clamped) <= MAGNETIC_SNAP_RADIUS) {
        snapped = candidate;
        break;
      }
    }
    positionSV.value = withSpring(snapped, SNAP_SPRING, () => {
      isUserInteractingSV.value = false;
    });
  };

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(safeTotalDays > 1)
        .activeOffsetX([-8, 8])
        .failOffsetY([-10, 10])
        .onStart(() => {
          cancelAnimation(positionSV);
          isUserInteractingSV.value = true;
          dragStartDaySV.value = positionSV.value;
          runOnJS(stopPlaybackFromGestureJS)();
        })
        .onUpdate((event) => {
          const raw = dragStartDaySV.value - event.translationX / TICK_SPACING;
          if (raw < 1) {
            positionSV.value = 1 - Math.sqrt(Math.max(0, 1 - raw)) * 0.55;
          } else if (raw > safeTotalDays) {
            positionSV.value = safeTotalDays + Math.sqrt(Math.max(0, raw - safeTotalDays)) * 0.55;
          } else {
            positionSV.value = raw;
          }
        })
        .onEnd((event) => {
          const current = positionSV.value;
          if (current < 1) {
            positionSV.value = withSpring(1, SNAP_SPRING, () => {
              isUserInteractingSV.value = false;
            });
            return;
          }
          if (current > safeTotalDays) {
            positionSV.value = withSpring(safeTotalDays, SNAP_SPRING, () => {
              isUserInteractingSV.value = false;
            });
            return;
          }
          if (Math.abs(event.velocityX) > 130) {
            positionSV.value = withDecay(
              {
                velocity: -event.velocityX / TICK_SPACING,
                deceleration: 0.9935,
                clamp: [1, safeTotalDays],
              },
              (finished) => {
                if (finished) {
                  snapToNearestWithMagnet(positionSV.value);
                }
              },
            );
          } else {
            snapToNearestWithMagnet(current);
          }
        })
        .onFinalize((_event, success) => {
          if (!success) {
            isUserInteractingSV.value = false;
          }
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [safeTotalDays, stopPlaybackFromGestureJS],
  );

  // Build visible virtual window of days [windowCenterDay - 22 .. windowCenterDay + 22]
  const visibleDays = useMemo(() => {
    const start = Math.max(1, windowCenterDay - VIRTUAL_WINDOW_RADIUS);
    const end = Math.min(safeTotalDays, windowCenterDay + VIRTUAL_WINDOW_RADIUS);
    const arr: number[] = [];
    for (let d = start; d <= end; d += 1) {
      arr.push(d);
    }
    return arr;
  }, [safeTotalDays, windowCenterDay]);

  const handleAchievementCardPress = () => {
    if (!activeAchievement) return;
    if (activeAchievement.isNavigable) {
      intentionalJumpRef.current = true;
      if (playingRef.current) {
        clearPlaybackTimer();
        playingRef.current = false;
        setIsPlaying(false);
        setIsPausedByBlur(false);
      }
      onPressAchievement(activeAchievement);
    }
  };

  const handleCycleSubAchievement = () => {
    if (dayAchievements.length <= 1) return;
    void Haptics.selectionAsync().catch(() => {});
    setDaySubIndex((prev) => (prev + 1) % dayAchievements.length);
  };

  const selectedDateMs = resolveLocalDateForDayIndex(firstUseDate, clampedSelectedDay);

  return (
    <View style={styles.root}>
      {/* Day 1 quiet archival state */}
      {safeTotalDays <= 1 ? (
        <View style={styles.dayOneRow}>
          <View style={[styles.dayOneHairline, { backgroundColor: palette.hairlineStrong }]} />
          <View style={styles.dayOneCenter}>
            {achievementsByDay.has(1) ? (
              <View style={[styles.achievementDot, { backgroundColor: palette.cinnabar, marginBottom: 4 }]} />
            ) : null}
            <Text style={[styles.dayOneCaption, { color: palette.inkTertiary }]}>
              第 1 天 · {formatArchivalDateDot(firstUseDate)}
            </Text>
          </View>
          <View style={[styles.dayOneHairline, { backgroundColor: palette.hairlineStrong }]} />
        </View>
      ) : (
        <View style={styles.rulerSection}>
          <View style={styles.rulerTopMeta}>
            <Text style={[styles.dateReadout, { color: palette.inkTertiary }]}>
              {formatArchivalDateDot(selectedDateMs)}
            </Text>
            <Pressable
              accessibilityLabel={isPlaying ? '停止播放陪伴历程' : '播放陪伴历程'}
              accessibilityRole="button"
              hitSlop={12}
              onPress={togglePlayback}
              style={({ pressed }) => [styles.playButton, pressed && styles.pressed]}
            >
              <Feather
                color={isPlaying ? palette.cinnabar : palette.inkSecondary}
                name={isPlaying ? 'square' : 'play'}
                size={10}
              />
              <Text
                style={[
                  styles.playLabel,
                  { color: isPlaying ? palette.cinnabar : palette.inkSecondary },
                ]}
              >
                {isPlaying ? '停止' : '回放'}
              </Text>
            </Pressable>
          </View>

          <GestureDetector gesture={panGesture}>
            <View style={[styles.rulerTrack, { width: rulerWidth }]}>
              {/* Razor-thin baseline */}
              <View style={[styles.baseline, { backgroundColor: palette.hairline }]} />

              {/* Fixed center reticle needle */}
              <View pointerEvents="none" style={[styles.reticleWrap, { left: centerX - 1 }]}>
                <Animated.View
                  style={[styles.reticleNeedle, { backgroundColor: palette.cinnabar }, reticleAnimatedStyle]}
                />
              </View>

              {/* Fixed ±22 virtual window ticks */}
              {visibleDays.map((day) => (
                <VernierTick
                  centerX={centerX}
                  cinnabarColor={palette.cinnabar}
                  day={day}
                  hasAchievement={achievementsByDay.has(day)}
                  inkColor={palette.inkTitle}
                  key={day}
                  mutedColor={palette.inkMuted}
                  positionSV={positionSV}
                  totalDays={safeTotalDays}
                />
              ))}
            </View>
          </GestureDetector>
        </View>
      )}

      {/* Constant-height achievement stage prevents ANY vertical layout shift of "故事开始" during playback */}
      <View style={styles.achievementStage}>
        {activeAchievement ? (
          <Animated.View
            entering={FadeIn.duration(200)}
            exiting={FadeOut.duration(160)}
            key={`${activeAchievement.original.achievementId}-${safeSubIndex}`}
            style={[styles.achievementReveal, { borderLeftColor: palette.cinnabar }]}
          >
            <Pressable
              disabled={!activeAchievement.isNavigable}
              onPress={handleAchievementCardPress}
              style={({ pressed }) => [styles.achievementMainPress, pressed && activeAchievement.isNavigable && styles.pressed]}
            >
              <View style={styles.achievementHeaderRow}>
                <Text numberOfLines={1} style={[styles.achievementDate, { color: palette.inkTertiary }]}>
                  {formatJournalDateZh(activeAchievement.occurredAt)}
                </Text>
                {dayAchievements.length > 1 ? (
                  <Pressable
                    accessibilityLabel="切换同日成就"
                    hitSlop={10}
                    onPress={handleCycleSubAchievement}
                    style={[styles.multiBadge, { borderColor: palette.hairlineStrong }]}
                  >
                    <Text style={[styles.multiBadgeText, { color: palette.inkSecondary }]}>
                      {safeSubIndex + 1}/{dayAchievements.length}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
              <View style={styles.achievementTitleRow}>
                <Text numberOfLines={1} style={[styles.achievementTitle, { color: palette.inkTitle }]}>
                  {activeAchievement.title}
                </Text>
                {activeAchievement.isNavigable ? (
                  <Feather
                    color={palette.cinnabar}
                    name="arrow-up-right"
                    size={14}
                    style={styles.navIcon}
                  />
                ) : null}
              </View>
              <Text numberOfLines={1} style={[styles.achievementReq, { color: palette.inkSecondary }]}>
                {activeAchievement.requirement}
              </Text>
            </Pressable>
          </Animated.View>
        ) : null}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  root: {
    marginTop: spacing[3],
    width: '100%',
  },
  dayOneRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[3],
    paddingVertical: spacing[2],
  },
  dayOneHairline: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
  },
  dayOneCenter: {
    alignItems: 'center',
  },
  dayOneCaption: {
    ...typography.textStyles.galleryMono,
    fontSize: 11,
    letterSpacing: 0.6,
  },
  rulerSection: {
    width: '100%',
  },
  rulerTopMeta: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: spacing[1.5],
  },
  dateReadout: {
    ...typography.textStyles.galleryMono,
    fontSize: 11,
    letterSpacing: 0.8,
  },
  playButton: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 5,
    paddingHorizontal: spacing[1],
    paddingVertical: 3,
  },
  playLabel: {
    ...typography.textStyles.micro,
    fontSize: 11,
    letterSpacing: 0.6,
  },
  rulerTrack: {
    height: 46,
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
  },
  baseline: {
    height: StyleSheet.hairlineWidth,
    left: 0,
    position: 'absolute',
    right: 0,
    top: 26,
  },
  reticleWrap: {
    alignItems: 'center',
    height: 30,
    justifyContent: 'flex-start',
    position: 'absolute',
    top: 4,
    width: 2,
    zIndex: 4,
  },
  reticleNeedle: {
    borderRadius: 1,
    height: 24,
    width: 1.5,
  },
  tickColumn: {
    alignItems: 'center',
    height: 46,
    left: -12,
    position: 'absolute',
    top: 0,
    width: 24,
  },
  dotSlot: {
    alignItems: 'center',
    height: 8,
    justifyContent: 'center',
  },
  achievementDot: {
    borderRadius: 2.25,
    height: 4.5,
    width: 4.5,
  },
  barAnchor: {
    alignItems: 'center',
    height: 18,
    justifyContent: 'flex-end',
  },
  tickBar: {
    borderRadius: 0.5,
  },
  tickLabel: {
    ...typography.textStyles.galleryMono,
    fontSize: 9,
    lineHeight: 13,
    marginTop: 3,
  },
  achievementStage: {
    height: 68,
    justifyContent: 'center',
    marginTop: spacing[2],
    overflow: 'hidden',
    width: '100%',
  },
  achievementReveal: {
    borderLeftWidth: 1.5,
    paddingLeft: spacing[3],
    paddingVertical: 1,
  },
  achievementMainPress: {
    gap: 2,
  },
  achievementHeaderRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  achievementDate: {
    ...typography.textStyles.micro,
    letterSpacing: 0.4,
  },
  multiBadge: {
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  multiBadgeText: {
    ...typography.textStyles.galleryMono,
    fontSize: 10,
  },
  achievementTitleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    marginTop: 1,
  },
  achievementTitle: {
    ...typography.textStyles.bodyStrong,
    letterSpacing: 0.3,
  },
  navIcon: {
    marginLeft: 4,
  },
  achievementReq: {
    ...typography.textStyles.caption,
    lineHeight: 18,
  },
  pressed: {
    opacity: 0.65,
  },
});
