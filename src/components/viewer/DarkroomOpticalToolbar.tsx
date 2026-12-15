import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { memo, useCallback, useEffect, useRef } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  FadeInDown,
  FadeOutDown,
  runOnJS,
  useAnimatedProps,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';

import { colors, radius, spacing, typography } from '../../design/tokens';
import {
  hasActiveOpticalTools,
  supportsValueCheckFilter,
  type CompositionGridMode,
  type DarkroomOpticalState,
  type ValueCheckMode,
} from '../../utils/opticalInspector';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const UNLOCK_HOLD_DURATION_MS = 650;
const RING_SIZE = 20;
const RING_STROKE = 1.8;
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const GRID_OPTIONS: ReadonlyArray<{ mode: CompositionGridMode; label: string }> = [
  { mode: 'off', label: '无网格' },
  { mode: 'thirds', label: '3×3' },
  { mode: 'golden-spiral', label: 'Φ 螺旋' },
  { mode: 'diagonals', label: '对角' },
  { mode: 'cinema-235', label: '2.35:1' },
];

const VALUE_CHECK_LABEL: Record<ValueCheckMode, string> = {
  off: '明度',
  grayscale: '灰度',
  'high-contrast': '高反差',
};

export interface DarkroomOpticalToolbarProps {
  visible: boolean;
  state: DarkroomOpticalState;
  isVerticalContinuous: boolean;
  bottomOffset: number;
  onChangeGrid: (mode: CompositionGridMode) => void;
  onCycleSpiralOrientation: () => void;
  onToggleMirrorX: () => void;
  onCycleValueCheck: () => void;
  onEnableReferenceLock: () => void;
  onResetAll: () => void;
}

/**
 * Restrained single-row Leica/Hasselblad-style monochrome optical instrument bar docked above
 * the viewer HUD. Android-only gating hides Value Check cleanly on iOS where RN 0.81 Fabric
 * does not support `grayscale`/`contrast` `style.filter`.
 */
export const DarkroomOpticalToolbar = memo(function DarkroomOpticalToolbar({
  visible,
  state,
  isVerticalContinuous,
  bottomOffset,
  onChangeGrid,
  onCycleSpiralOrientation,
  onToggleMirrorX,
  onCycleValueCheck,
  onEnableReferenceLock,
  onResetAll,
}: DarkroomOpticalToolbarProps) {
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const canUseValueCheck = supportsValueCheckFilter(Platform.OS);
  const hasActive = hasActiveOpticalTools(state);

  if (!visible || state.referenceLocked) {
    return null;
  }

  return (
    <Animated.View
      entering={reducedMotion ? undefined : FadeInDown.duration(150)}
      exiting={reducedMotion ? undefined : FadeOutDown.duration(110)}
      pointerEvents="box-none"
      style={[
        styles.dockWrap,
        {
          bottom: bottomOffset,
          paddingLeft: Math.max(spacing[3], insets.left + spacing[2]),
          paddingRight: Math.max(spacing[3], insets.right + spacing[2]),
        },
      ]}
    >
      <View style={styles.dockBar}>
        <ScrollView
          contentContainerStyle={styles.dockScrollContent}
          horizontal
          showsHorizontalScrollIndicator={false}
        >
          {/* Composition Grid Selector */}
          <View style={styles.segmentGroup}>
            {GRID_OPTIONS.map((opt) => {
              const active = state.compositionGrid === opt.mode;
              return (
                <Pressable
                  accessibilityLabel={`构图网格：${opt.label}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  key={opt.mode}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => {});
                    onChangeGrid(opt.mode);
                  }}
                  style={({ pressed }) => [
                    styles.toolBtn,
                    active && styles.toolBtnActive,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[styles.toolBtnText, active && styles.toolBtnTextActive]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}

            {state.compositionGrid === 'golden-spiral' ? (
              <Pressable
                accessibilityLabel="旋转黄金螺旋象限"
                accessibilityRole="button"
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => {});
                  onCycleSpiralOrientation();
                }}
                style={({ pressed }) => [styles.toolIconBtn, pressed && styles.pressed]}
              >
                <Ionicons color={colors.gallery.darkroomInk} name="refresh-outline" size={14} />
              </Pressable>
            ) : null}
          </View>

          <View style={styles.groupDivider} />

          {/* Horizontal Mirror Flip */}
          <Pressable
            accessibilityLabel={state.mirrorX ? '关闭水平镜像' : '开启水平镜像'}
            accessibilityRole="button"
            accessibilityState={{ selected: state.mirrorX }}
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
              onToggleMirrorX();
            }}
            style={({ pressed }) => [
              styles.toolBtn,
              state.mirrorX && styles.toolBtnActive,
              pressed && styles.pressed,
            ]}
          >
            <Ionicons
              color={state.mirrorX ? colors.gallery.darkroomBg : colors.gallery.darkroomInk}
              name="swap-horizontal-outline"
              size={13}
            />
            <Text style={[styles.toolBtnText, state.mirrorX && styles.toolBtnTextActive]}>
              {state.mirrorX ? 'FLIP-H' : '镜像'}
            </Text>
          </Pressable>

          {/* Value Check (Android Fabric native ColorMatrix only) */}
          {canUseValueCheck ? (
            <Pressable
              accessibilityLabel={`素描明度检查：当前${VALUE_CHECK_LABEL[state.valueCheckMode]}`}
              accessibilityRole="button"
              accessibilityState={{ selected: state.valueCheckMode !== 'off' }}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => {});
                onCycleValueCheck();
              }}
              style={({ pressed }) => [
                styles.toolBtn,
                state.valueCheckMode !== 'off' && styles.toolBtnActive,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons
                color={
                  state.valueCheckMode !== 'off'
                    ? colors.gallery.darkroomBg
                    : colors.gallery.darkroomInk
                }
                name="contrast-outline"
                size={13}
              />
              <Text
                style={[
                  styles.toolBtnText,
                  state.valueCheckMode !== 'off' && styles.toolBtnTextActive,
                ]}
              >
                {VALUE_CHECK_LABEL[state.valueCheckMode]}
              </Text>
            </Pressable>
          ) : null}

          {/* Reference Focus Lock (disabled in vertical continuous mode) */}
          {!isVerticalContinuous ? (
            <Pressable
              accessibilityLabel="开启临摹专注锁"
              accessibilityRole="button"
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
                onEnableReferenceLock();
              }}
              style={({ pressed }) => [styles.toolBtn, pressed && styles.pressed]}
            >
              <Ionicons
                color={colors.gallery.darkroomInk}
                name="lock-closed-outline"
                size={12.5}
              />
              <Text style={styles.toolBtnText}>专注锁</Text>
            </Pressable>
          ) : null}

          {hasActive ? (
            <>
              <View style={styles.groupDivider} />
              <Pressable
                accessibilityLabel="重置光学透视镜"
                accessibilityRole="button"
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => {});
                  onResetAll();
                }}
                style={({ pressed }) => [styles.toolBtn, pressed && styles.pressed]}
              >
                <Text style={styles.resetText}>重置</Text>
              </Pressable>
            </>
          ) : null}
        </ScrollView>
      </View>
    </Animated.View>
  );
});

export interface ReferenceLockPillProps {
  visible: boolean;
  onUnlock: () => void;
}

/**
 * Unobtrusive top-right long-press unlock pill active during Reference Focus Lock.
 * Requires a deliberate 650ms hold (with circular SVG progress feedback) so accidental palm
 * touches while sketching never unlock or flip pages.
 */
export const ReferenceLockPill = memo(function ReferenceLockPill({
  visible,
  onUnlock,
}: ReferenceLockPillProps) {
  const insets = useSafeAreaInsets();
  const holdProgress = useSharedValue(0);
  const unlockedRef = useRef(false);

  useEffect(() => {
    if (!visible) {
      cancelAnimation(holdProgress);
      holdProgress.value = 0;
      unlockedRef.current = false;
    }
  }, [holdProgress, visible]);

  const finishUnlockJS = useCallback(() => {
    if (unlockedRef.current) return;
    unlockedRef.current = true;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    onUnlock();
  }, [onUnlock]);

  const handlePressIn = useCallback(() => {
    unlockedRef.current = false;
    cancelAnimation(holdProgress);
    holdProgress.value = withTiming(
      1,
      { duration: UNLOCK_HOLD_DURATION_MS, easing: Easing.linear },
      (finished) => {
        'worklet';
        if (finished) {
          runOnJS(finishUnlockJS)();
        }
      },
    );
  }, [finishUnlockJS, holdProgress]);

  const handlePressOut = useCallback(() => {
    if (unlockedRef.current) return;
    cancelAnimation(holdProgress);
    holdProgress.value = withTiming(0, { duration: 150 });
  }, [holdProgress]);

  const animatedCircleProps = useAnimatedProps(() => ({
    strokeDashoffset: RING_CIRCUMFERENCE * (1 - holdProgress.value),
  }));

  if (!visible) {
    return null;
  }

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.lockPillWrap,
        {
          top: Math.max(insets.top + spacing[2], spacing[4]),
          right: Math.max(spacing[3], insets.right + spacing[3]),
        },
      ]}
    >
      <Pressable
        accessibilityHint="长按 0.65 秒解除临摹专注锁"
        accessibilityLabel="临摹专注锁已开启，长按解锁"
        accessibilityRole="button"
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        style={styles.lockPill}
      >
        <View style={styles.lockRingWrap}>
          <Svg height={RING_SIZE} width={RING_SIZE}>
            <Circle
              cx={RING_SIZE / 2}
              cy={RING_SIZE / 2}
              fill="none"
              r={RING_RADIUS}
              stroke="rgba(255,255,255,0.22)"
              strokeWidth={RING_STROKE}
            />
            <AnimatedCircle
              animatedProps={animatedCircleProps}
              cx={RING_SIZE / 2}
              cy={RING_SIZE / 2}
              fill="none"
              originX={RING_SIZE / 2}
              originY={RING_SIZE / 2}
              r={RING_RADIUS}
              rotation={-90}
              stroke={colors.gallery.darkroomInk}
              strokeDasharray={`${RING_CIRCUMFERENCE} ${RING_CIRCUMFERENCE}`}
              strokeLinecap="round"
              strokeWidth={RING_STROKE}
            />
          </Svg>
          <Ionicons
            color={colors.gallery.darkroomInk}
            name="lock-closed"
            size={9}
            style={styles.lockCenterIcon}
          />
        </View>
        <Text style={styles.lockPillText}>长按解锁</Text>
      </Pressable>
    </View>
  );
});

const styles = StyleSheet.create({
  dockWrap: {
    alignItems: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    zIndex: 22,
  },
  dockBar: {
    backgroundColor: colors.gallery.sheetDarkBg, // Matte solid #121214 darkroom instrument bar
    borderColor: colors.gallery.sheetDarkHairline,
    borderRadius: 8, // Flat <= 8dp industrial radius
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: '100%',
    paddingVertical: spacing[1.5],
  },
  dockScrollContent: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[1.5],
    paddingHorizontal: spacing[2],
  },
  segmentGroup: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4,
  },
  groupDivider: {
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    height: 16,
    marginHorizontal: 2,
    width: StyleSheet.hairlineWidth,
  },
  toolBtn: {
    alignItems: 'center',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 5,
    minHeight: 32,
    paddingHorizontal: spacing[3],
  },
  toolBtnActive: {
    backgroundColor: colors.gallery.darkroomInk,
    borderColor: colors.gallery.darkroomInk,
  },
  toolIconBtn: {
    alignItems: 'center',
    borderColor: 'rgba(255, 255, 255, 0.18)',
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    height: 32,
    justifyContent: 'center',
    width: 32,
  },
  toolBtnText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.mono,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
    letterSpacing: 0.3,
  },
  toolBtnTextActive: {
    color: colors.gallery.darkroomBg,
    fontWeight: '600',
  },
  resetText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.mono,
    fontSize: 11.5,
  },
  lockPillWrap: {
    position: 'absolute',
    zIndex: 30,
  },
  lockPill: {
    alignItems: 'center',
    backgroundColor: 'rgba(10, 10, 12, 0.62)',
    borderColor: 'rgba(255, 255, 255, 0.2)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[1.5],
    minHeight: 34,
    paddingHorizontal: spacing[3],
  },
  lockRingWrap: {
    alignItems: 'center',
    height: RING_SIZE,
    justifyContent: 'center',
    position: 'relative',
    width: RING_SIZE,
  },
  lockCenterIcon: {
    position: 'absolute',
  },
  lockPillText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.mono,
    fontSize: 10.5,
    letterSpacing: 0.4,
  },
  pressed: {
    opacity: 0.72,
  },
});
