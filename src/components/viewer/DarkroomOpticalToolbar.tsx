import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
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
import Svg, { Circle, Polyline } from 'react-native-svg';

import { colors, radius, spacing, typography } from '../../design/tokens';
import {
  hasActiveOpticalTools,
  supportsValueCheckFilter,
  type CompositionGridMode,
  type DarkroomOpticalState,
  type ValueCheckMode,
} from '../../utils/opticalInspector';
import type {
  OpticalXRayConfig,
  OpticalXRayMode,
  RgbLuminanceHistogram,
} from '../../utils/opticalXRayShaders';
import { isSkiaRuntimeEffectAvailable } from '../../utils/postcardSkiaRuntime';
import type { LiveEyedropperSample } from '../../hooks/useLivePixelEyedropper';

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

const XRAY_OPTIONS: ReadonlyArray<{ mode: OpticalXRayMode; label: string }> = [
  { mode: 'notan-2', label: 'Notan2' },
  { mode: 'notan-3', label: 'Notan3' },
  { mode: 'hue-isolation', label: '色相灯' },
  { mode: 'sobel-edge', label: '线稿' },
  { mode: 'false-color', label: '伪色' },
];

const HUE_RAINBOW_COLORS = [
  '#FF3B30',
  '#FF9500',
  '#FFCC00',
  '#34C759',
  '#00C7BE',
  '#007AFF',
  '#AF52DE',
  '#FF2D55',
  '#FF3B30',
] as const;

export interface DarkroomOpticalToolbarProps {
  visible: boolean;
  state: DarkroomOpticalState;
  isVerticalContinuous: boolean;
  bottomOffset: number;
  xRayConfig?: OpticalXRayConfig;
  eyedropperEnabled?: boolean;
  eyedropperSample?: LiveEyedropperSample | null;
  histogram?: RgbLuminanceHistogram | null;
  histogramVisible?: boolean;
  pinnedSwatches?: readonly LiveEyedropperSample[];
  onChangeXRayConfig?: (patch: Partial<OpticalXRayConfig>) => void;
  onToggleEyedropper?: () => void;
  onToggleHistogram?: () => void;
  onPinEyedropperSwatch?: () => void;
  onCopyPinnedSwatches?: () => void;
  onRemovePinnedSwatch?: (hex: string) => void;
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
  xRayConfig,
  eyedropperEnabled = false,
  eyedropperSample,
  histogram,
  histogramVisible = false,
  pinnedSwatches = [],
  onChangeXRayConfig,
  onToggleEyedropper,
  onToggleHistogram,
  onPinEyedropperSwatch,
  onCopyPinnedSwatches,
  onRemovePinnedSwatch,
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
  const canUseXRay = isSkiaRuntimeEffectAvailable() && Boolean(xRayConfig && onChangeXRayConfig);
  const hasActive =
    hasActiveOpticalTools(state) ||
    Boolean(xRayConfig && xRayConfig.mode !== 'off') ||
    eyedropperEnabled ||
    histogramVisible;
  const [trackWidth, setTrackWidth] = useState(220);

  const notanDragGesture = useMemo(
    () =>
      Gesture.Pan()
        .runOnJS(true)
        .minDistance(0)
        .onBegin((e) => {
          if (!onChangeXRayConfig) return;
          const ratio = Math.max(0.08, Math.min(0.92, e.x / Math.max(80, trackWidth)));
          onChangeXRayConfig({ notanThreshold: ratio });
        })
        .onUpdate((e) => {
          if (!onChangeXRayConfig) return;
          const ratio = Math.max(0.08, Math.min(0.92, e.x / Math.max(80, trackWidth)));
          onChangeXRayConfig({ notanThreshold: ratio });
        }),
    [onChangeXRayConfig, trackWidth],
  );

  const hueDragGesture = useMemo(
    () =>
      Gesture.Pan()
        .runOnJS(true)
        .minDistance(0)
        .onBegin((e) => {
          if (!onChangeXRayConfig) return;
          const deg = Math.max(0, Math.min(360, (e.x / Math.max(80, trackWidth)) * 360));
          onChangeXRayConfig({ targetHueDeg: deg });
        })
        .onUpdate((e) => {
          if (!onChangeXRayConfig) return;
          const deg = Math.max(0, Math.min(360, (e.x / Math.max(80, trackWidth)) * 360));
          onChangeXRayConfig({ targetHueDeg: deg });
        }),
    [onChangeXRayConfig, trackWidth],
  );

  const toPolylinePoints = useCallback((series: readonly number[], w = 260, h = 34) => {
    const n = series.length;
    if (n <= 1) return '';
    return series
      .map((val, i) => {
        const x = ((i / (n - 1)) * w).toFixed(1);
        const y = (h - Math.max(0, Math.min(1, val)) * (h - 2) - 1).toFixed(1);
        return `${x},${y}`;
      })
      .join(' ');
  }, []);

  if (!visible || state.referenceLocked) {
    return null;
  }

  const showNotanSlider = Boolean(
    canUseXRay && xRayConfig && (xRayConfig.mode === 'notan-2' || xRayConfig.mode === 'notan-3'),
  );
  const showHueSlider = Boolean(canUseXRay && xRayConfig && xRayConfig.mode === 'hue-isolation');
  const showSobelToggle = Boolean(canUseXRay && xRayConfig && xRayConfig.mode === 'sobel-edge');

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
      <View style={styles.dockColumn}>
        {showNotanSlider && xRayConfig && onChangeXRayConfig ? (
          <View style={styles.subRailCard}>
            <Text style={styles.subRailLabel}>
              {`阈值 ${Math.round(xRayConfig.notanThreshold * 100)}%`}
            </Text>
            <GestureDetector gesture={notanDragGesture}>
              <View
                onLayout={(e) => setTrackWidth(Math.max(80, e.nativeEvent.layout.width))}
                style={styles.subTrackHit}
              >
                <View style={styles.subTrackBg}>
                  <View
                    style={[styles.subTrackFill, { width: `${xRayConfig.notanThreshold * 100}%` }]}
                  />
                </View>
                <View
                  style={[styles.subTrackKnob, { left: `${xRayConfig.notanThreshold * 100}%` }]}
                />
              </View>
            </GestureDetector>
          </View>
        ) : null}

        {showHueSlider && xRayConfig && onChangeXRayConfig ? (
          <View style={styles.subRailCard}>
            <Text style={styles.subRailLabel}>{`${Math.round(xRayConfig.targetHueDeg)}°`}</Text>
            <GestureDetector gesture={hueDragGesture}>
              <View
                onLayout={(e) => setTrackWidth(Math.max(80, e.nativeEvent.layout.width))}
                style={styles.subTrackHit}
              >
                <LinearGradient
                  colors={[...HUE_RAINBOW_COLORS]}
                  end={{ x: 1, y: 0.5 }}
                  start={{ x: 0, y: 0.5 }}
                  style={styles.hueTrackGradient}
                />
                <View
                  style={[
                    styles.subTrackKnob,
                    {
                      left: `${(Math.max(0, Math.min(360, xRayConfig.targetHueDeg)) / 360) * 100}%`,
                    },
                  ]}
                />
              </View>
            </GestureDetector>
          </View>
        ) : null}

        {histogramVisible && histogram ? (
          <View style={styles.histogramCard}>
            <Text style={styles.subRailLabel}>RGB / Y</Text>
            <View style={styles.histogramSvgWrap}>
              <Svg height={34} viewBox="0 0 260 34" width="100%">
                <Polyline
                  fill="none"
                  points={toPolylinePoints(histogram.r)}
                  stroke="rgba(255,95,86,0.75)"
                  strokeWidth={1.1}
                />
                <Polyline
                  fill="none"
                  points={toPolylinePoints(histogram.g)}
                  stroke="rgba(82,216,120,0.72)"
                  strokeWidth={1.1}
                />
                <Polyline
                  fill="none"
                  points={toPolylinePoints(histogram.b)}
                  stroke="rgba(90,165,255,0.75)"
                  strokeWidth={1.1}
                />
                <Polyline
                  fill="none"
                  points={toPolylinePoints(histogram.luma)}
                  stroke="rgba(244,244,242,0.9)"
                  strokeWidth={1.25}
                />
              </Svg>
            </View>
          </View>
        ) : null}

        {showSobelToggle && xRayConfig && onChangeXRayConfig ? (
          <View style={styles.subRailCard}>
            <Text style={styles.subRailLabel}>线稿纸底</Text>
            <Pressable
              onPress={() => onChangeXRayConfig({ sobelLightPaper: !xRayConfig.sobelLightPaper })}
              style={[styles.toolBtn, styles.toolBtnActive]}
            >
              <Text style={[styles.toolBtnText, styles.toolBtnTextActive]}>
                {xRayConfig.sobelLightPaper ? '白纸黑线' : '暗底银线'}
              </Text>
            </Pressable>
          </View>
        ) : null}

        {eyedropperEnabled ? (
          <View style={styles.subRailCard}>
            <View style={styles.sampleLiveRow}>
              <View
                style={[
                  styles.sampleSwatchDot,
                  { backgroundColor: eyedropperSample?.hex ?? '#4B4E57' },
                ]}
              />
              <Text style={styles.subRailLabel}>
                {eyedropperSample
                  ? `${eyedropperSample.hex}${eyedropperSample.pigmentName ? ` ${eyedropperSample.pigmentName}` : ''}`
                  : '长按拖图取色'}
              </Text>
            </View>
            <Pressable
              disabled={!eyedropperSample}
              onPress={onPinEyedropperSwatch}
              style={[styles.toolBtn, eyedropperSample && styles.toolBtnActive]}
            >
              <Text style={[styles.toolBtnText, eyedropperSample && styles.toolBtnTextActive]}>
                + 采色
              </Text>
            </Pressable>
            {pinnedSwatches.length > 0 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.pinnedRow}>
                {pinnedSwatches.map((sw) => (
                  <Pressable
                    key={sw.hex}
                    onLongPress={() => onRemovePinnedSwatch?.(sw.hex)}
                    style={[styles.pinnedChip, { backgroundColor: sw.hex }]}
                  />
                ))}
                <Pressable onPress={onCopyPinnedSwatches} style={styles.toolBtn}>
                  <Text style={styles.toolBtnText}>复制</Text>
                </Pressable>
              </ScrollView>
            ) : null}
          </View>
        ) : null}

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

          {canUseXRay && xRayConfig && onChangeXRayConfig ? (
            <>
              <View style={styles.groupDivider} />
              {XRAY_OPTIONS.map((opt) => {
                const active = xRayConfig.mode === opt.mode;
                return (
                  <Pressable
                    accessibilityLabel={`光学解剖：${opt.label}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    key={opt.mode}
                    onPress={() => {
                      void Haptics.selectionAsync().catch(() => {});
                      onChangeXRayConfig({ mode: active ? 'off' : opt.mode });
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
            </>
          ) : null}

          {onToggleEyedropper && !isVerticalContinuous ? (
            <Pressable
              accessibilityLabel="实况像素吸管"
              accessibilityRole="button"
              accessibilityState={{ selected: eyedropperEnabled }}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => {});
                onToggleEyedropper();
              }}
              style={({ pressed }) => [
                styles.toolBtn,
                eyedropperEnabled && styles.toolBtnActive,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons
                color={eyedropperEnabled ? colors.gallery.darkroomBg : colors.gallery.darkroomInk}
                name="eyedrop-outline"
                size={13}
              />
              <Text style={[styles.toolBtnText, eyedropperEnabled && styles.toolBtnTextActive]}>
                吸管
              </Text>
            </Pressable>
          ) : null}

          {onToggleHistogram ? (
            <Pressable
              accessibilityLabel="RGB 亮度直方图"
              accessibilityRole="button"
              accessibilityState={{ selected: histogramVisible }}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => {});
                onToggleHistogram();
              }}
              style={({ pressed }) => [
                styles.toolBtn,
                histogramVisible && styles.toolBtnActive,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons
                color={histogramVisible ? colors.gallery.darkroomBg : colors.gallery.darkroomInk}
                name="analytics-outline"
                size={13}
              />
              <Text style={[styles.toolBtnText, histogramVisible && styles.toolBtnTextActive]}>
                直方图
              </Text>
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
  dockColumn: {
    alignItems: 'center',
    gap: 6,
    maxWidth: '100%',
    width: '100%',
  },
  subRailCard: {
    alignItems: 'center',
    backgroundColor: colors.gallery.sheetDarkBg,
    borderColor: colors.gallery.sheetDarkHairline,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 8,
    maxWidth: '100%',
    paddingHorizontal: 10,
    paddingVertical: 6,
    width: '100%',
  },
  subRailLabel: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.mono,
    fontSize: 10.5,
    fontVariant: ['tabular-nums'],
  },
  subTrackHit: {
    flex: 1,
    height: 22,
    justifyContent: 'center',
    position: 'relative',
  },
  subTrackBg: {
    backgroundColor: 'rgba(255,255,255,0.2)',
    borderRadius: 2,
    height: 4,
    overflow: 'hidden',
    width: '100%',
  },
  subTrackFill: {
    backgroundColor: '#F4F4F2',
    height: '100%',
  },
  hueTrackGradient: {
    borderRadius: 3,
    height: 8,
    width: '100%',
  },
  subTrackKnob: {
    backgroundColor: '#FFFFFF',
    borderColor: '#101012',
    borderRadius: 7,
    borderWidth: 1.5,
    height: 14,
    marginLeft: -7,
    position: 'absolute',
    width: 14,
  },
  sampleLiveRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 5,
  },
  sampleSwatchDot: {
    borderColor: 'rgba(255,255,255,0.45)',
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    height: 12,
    width: 12,
  },
  pinnedRow: {
    flexGrow: 0,
    marginLeft: 4,
  },
  pinnedChip: {
    borderColor: 'rgba(255,255,255,0.45)',
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    height: 22,
    marginRight: 5,
    width: 22,
  },
  histogramCard: {
    alignItems: 'center',
    backgroundColor: colors.gallery.sheetDarkBg,
    borderColor: colors.gallery.sheetDarkHairline,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
    width: '100%',
  },
  histogramSvgWrap: {
    flex: 1,
    height: 34,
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
