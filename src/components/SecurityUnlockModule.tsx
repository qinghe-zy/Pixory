import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedProps,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Line } from 'react-native-svg';
import * as Haptics from 'expo-haptics';
import * as LocalAuthentication from 'expo-local-authentication';
import { Ionicons } from '@expo/vector-icons';

import { colors, radius, spacing, typography } from '../design/tokens';
import { authenticatePersonalBiometric } from '../services/personalSystemService';
import {
  appendPatternNode,
  computeResponsivePatternSize,
  getPatternNodeCoords,
  PATTERN_DRAG_HIT_RATIO,
  PATTERN_GRID_SIZE,
  PATTERN_MIN_NODES,
  PATTERN_NODE_COUNT,
  PATTERN_START_HIT_RATIO,
} from './personal-auth/patternLockGeometry';
import { useAuthShellScrollLock } from './personal-auth/PersonalAuthFullscreenShell';

const AnimatedLine = Animated.createAnimatedComponent(Line);

const ERROR_CLEAR_DELAY_MS = 620;
const IDLE_CLEAR_DELAY_MS = 520;
const BIOMETRIC_SUCCESS_DELAY_MS = 220;
const BIOMETRIC_RESET_DELAY_MS = 1600;
const LINE_STROKE_WIDTH = 3.5;

const ACTIVE_HALO_COLOR = 'rgba(26, 28, 28, 0.09)'; // translucent halo derived from colors.primary.default
const IDLE_RING_COLOR = 'rgba(26, 28, 28, 0.045)'; // faint paper-ink guide ring for visual rhythm
const SUCCESS_HALO_COLOR = 'rgba(54, 131, 103, 0.14)'; // translucent halo derived from colors.semantic.taskSuccess

export type BiometricState = 'idle' | 'scanning' | 'success' | 'failed';
export type PatternUnlockStatus = 'idle' | 'verifying' | 'success' | 'error';

export interface SecurityUnlockModuleProps {
  onUnlockAttempt: (patternStr: string) => void;
  onBiometricSuccess?: () => void;
  onBiometricError?: (error: string) => void;
  onUnlockErrorHint?: (msg: string) => void;
  onDrawStart?: () => void;
  size?: number;
  isError?: boolean;
  status?: PatternUnlockStatus;
  disableBiometric?: boolean;
  disabled?: boolean;
  biometricLabel?: string;
}

interface PatternNodeViewProps {
  x: number;
  y: number;
  active: boolean;
  tone: 'idle' | 'active' | 'error' | 'success';
  reducedMotion: boolean;
}

const NODE_HALO_SIZE = 44;
const NODE_IDLE_RING_SIZE = 28;
const NODE_CORE_BASE_SIZE = 11;

const PatternNodeView = React.memo(function PatternNodeView({
  x,
  y,
  active,
  tone,
  reducedMotion,
}: PatternNodeViewProps) {
  const progress = useSharedValue(active ? 1 : 0);

  useEffect(() => {
    if (reducedMotion) {
      progress.value = active ? 1 : 0;
      return;
    }
    progress.value = active
      ? withSpring(1, { damping: 15, stiffness: 340, mass: 0.7 })
      : withTiming(0, { duration: 180 });
  }, [active, progress, reducedMotion]);

  const haloStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ scale: 0.52 + progress.value * 0.48 }],
  }));

  const coreStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + progress.value * 0.36 }],
  }));

  const coreColor =
    tone === 'error'
      ? colors.semantic.danger
      : tone === 'success'
      ? colors.semantic.taskSuccess
      : tone === 'active'
      ? colors.primary.default
      : colors.border.strong;

  const haloColor =
    tone === 'error'
      ? colors.semantic.dangerBackground
      : tone === 'success'
      ? SUCCESS_HALO_COLOR
      : ACTIVE_HALO_COLOR;

  return (
    <View
      pointerEvents="none"
      style={[
        styles.nodeAnchor,
        {
          left: x,
          top: y,
        },
      ]}
    >
      <View
        style={[
          styles.idleRing,
          {
            width: NODE_IDLE_RING_SIZE,
            height: NODE_IDLE_RING_SIZE,
            marginLeft: -NODE_IDLE_RING_SIZE / 2,
            marginTop: -NODE_IDLE_RING_SIZE / 2,
          },
        ]}
      />
      <Animated.View
        style={[
          styles.activeHalo,
          {
            backgroundColor: haloColor,
            width: NODE_HALO_SIZE,
            height: NODE_HALO_SIZE,
            marginLeft: -NODE_HALO_SIZE / 2,
            marginTop: -NODE_HALO_SIZE / 2,
          },
          haloStyle,
        ]}
      />
      <Animated.View
        style={[
          styles.nodeCore,
          {
            backgroundColor: coreColor,
            width: NODE_CORE_BASE_SIZE,
            height: NODE_CORE_BASE_SIZE,
            marginLeft: -NODE_CORE_BASE_SIZE / 2,
            marginTop: -NODE_CORE_BASE_SIZE / 2,
          },
          coreStyle,
        ]}
      />
    </View>
  );
});

export function SecurityUnlockModule({
  onUnlockAttempt,
  onBiometricSuccess,
  onBiometricError,
  onUnlockErrorHint,
  onDrawStart,
  size: sizeProp,
  isError = false,
  status = 'idle',
  disableBiometric = false,
  disabled = false,
  biometricLabel = '点击使用指纹/面容解锁',
}: SecurityUnlockModuleProps) {
  const { width: windowWidth } = useWindowDimensions();
  const size = sizeProp ?? computeResponsivePatternSize(windowWidth);
  const reducedMotion = useReducedMotion();
  const shellScrollLock = useAuthShellScrollLock();

  const [activeNodes, setActiveNodes] = useState<number[]>([]);
  const [localError, setLocalError] = useState(false);
  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [biometricState, setBiometricState] = useState<BiometricState>('idle');
  const [biometricFeedbackMsg, setBiometricFeedbackMsg] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const activeNodesRef = useRef<number[]>([]);
  const clearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const biometricTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevErrorRef = useRef(false);

  const onUnlockAttemptRef = useRef(onUnlockAttempt);
  const onUnlockErrorHintRef = useRef(onUnlockErrorHint);
  const onDrawStartRef = useRef(onDrawStart);
  const isErrorRef = useRef(isError);
  const statusRef = useRef(status);

  onUnlockAttemptRef.current = onUnlockAttempt;
  onUnlockErrorHintRef.current = onUnlockErrorHint;
  onDrawStartRef.current = onDrawStart;
  isErrorRef.current = isError;
  statusRef.current = status;

  const interactionDisabled = disabled || status === 'verifying' || status === 'success';
  const hasError = isError || status === 'error' || localError;
  const isSuccess = status === 'success';

  // UI-thread shared values for silky 60/120fps trailing line and whole-board shake
  const fingerX = useSharedValue(0);
  const fingerY = useSharedValue(0);
  const lastNodeX = useSharedValue(0);
  const lastNodeY = useSharedValue(0);
  const isDragging = useSharedValue(0);
  const didEndGesture = useSharedValue(0);
  const lastLatchedNode = useSharedValue(-1);
  const boardShakeX = useSharedValue(0);
  const biometricScale = useSharedValue(1);

  const nodeOffset = size / (PATTERN_GRID_SIZE + 1);
  const nodeCoords = useMemo(
    () => Array.from({ length: PATTERN_NODE_COUNT }, (_, i) => getPatternNodeCoords(i, size)),
    [size]
  );

  const cancelPendingClear = useCallback(() => {
    if (clearTimerRef.current) {
      clearTimeout(clearTimerRef.current);
      clearTimerRef.current = null;
    }
  }, []);

  const cancelBiometricTimer = useCallback(() => {
    if (biometricTimerRef.current) {
      clearTimeout(biometricTimerRef.current);
      biometricTimerRef.current = null;
    }
  }, []);

  const resetPattern = useCallback(() => {
    cancelPendingClear();
    activeNodesRef.current = [];
    setActiveNodes([]);
    setLocalError(false);
    isDragging.value = 0;
    lastLatchedNode.value = -1;
  }, [cancelPendingClear, isDragging, lastLatchedNode]);

  const triggerBoardShake = useCallback(() => {
    if (reducedMotion) {
      return;
    }
    boardShakeX.value = withSequence(
      withTiming(-9, { duration: 48 }),
      withTiming(9, { duration: 52 }),
      withTiming(-6, { duration: 48 }),
      withTiming(5, { duration: 48 }),
      withTiming(-2, { duration: 42 }),
      withTiming(0, { duration: 42 })
    );
  }, [boardShakeX, reducedMotion]);

  const triggerBiometricPulse = useCallback(
    (active: boolean) => {
      if (reducedMotion || !active) {
        biometricScale.value = 1;
        return;
      }
      biometricScale.value = withSequence(
        withTiming(1.12, { duration: 360 }),
        withTiming(1, { duration: 360 })
      );
    },
    [biometricScale, reducedMotion]
  );

  useEffect(() => {
    mountedRef.current = true;
    void (async () => {
      try {
        const hasHardware = await LocalAuthentication.hasHardwareAsync();
        const isEnrolled = await LocalAuthentication.isEnrolledAsync();
        if (mountedRef.current) {
          setBiometricAvailable(hasHardware && isEnrolled);
        }
      } catch {
        // ignore biometric capability probe errors
      }
    })();
    return () => {
      mountedRef.current = false;
      shellScrollLock?.setScrollEnabled(true);
      cancelPendingClear();
      cancelBiometricTimer();
    };
  }, [cancelBiometricTimer, cancelPendingClear, shellScrollLock]);

  // Handle external error state transitions (shake whole board + haptic + auto-clear)
  useEffect(() => {
    const externalError = isError || status === 'error';
    if (externalError && !prevErrorRef.current) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
      triggerBoardShake();
      cancelPendingClear();
      clearTimerRef.current = setTimeout(() => {
        resetPattern();
      }, ERROR_CLEAR_DELAY_MS);
    }
    prevErrorRef.current = externalError;
  }, [cancelPendingClear, isError, resetPattern, status, triggerBoardShake]);

  // Handle success visual state (caller fires Success haptic immediately on resolve to prevent unmount drop)
  useEffect(() => {
    if (status === 'success') {
      cancelPendingClear();
      isDragging.value = 0;
    }
  }, [cancelPendingClear, isDragging, status]);

  const triggerBiometric = useCallback(async () => {
    if (interactionDisabled || biometricState === 'scanning') {
      return;
    }
    setBiometricState('scanning');
    setBiometricFeedbackMsg('正在等待验证...');
    triggerBiometricPulse(true);

    try {
      const result = await authenticatePersonalBiometric('验证指纹进入隐私空间');
      if (!mountedRef.current) {
        return;
      }
      triggerBiometricPulse(false);

      if (result.ok) {
        setBiometricState('success');
        setBiometricFeedbackMsg('指纹验证成功');
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
        cancelBiometricTimer();
        biometricTimerRef.current = setTimeout(() => {
          if (mountedRef.current) {
            onBiometricSuccess?.();
          }
        }, BIOMETRIC_SUCCESS_DELAY_MS);
      } else {
        setBiometricState('failed');
        setBiometricFeedbackMsg(result.message || '指纹不匹配，请重试');
        if (result.errorCode && result.errorCode !== 'user_cancel') {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
          onBiometricError?.(result.message || result.errorCode);
        }
        cancelBiometricTimer();
        biometricTimerRef.current = setTimeout(() => {
          if (mountedRef.current) {
            setBiometricState('idle');
            setBiometricFeedbackMsg(null);
          }
        }, BIOMETRIC_RESET_DELAY_MS);
      }
    } catch {
      if (!mountedRef.current) {
        return;
      }
      triggerBiometricPulse(false);
      setBiometricState('failed');
      setBiometricFeedbackMsg('指纹识别异常');
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
      cancelBiometricTimer();
      biometricTimerRef.current = setTimeout(() => {
        if (mountedRef.current) {
          setBiometricState('idle');
          setBiometricFeedbackMsg(null);
        }
      }, BIOMETRIC_RESET_DELAY_MS);
    }
  }, [
    biometricState,
    cancelBiometricTimer,
    interactionDisabled,
    onBiometricError,
    onBiometricSuccess,
    triggerBiometricPulse,
  ]);

  const handleGestureStart = useCallback(
    (initialNode: number) => {
      shellScrollLock?.setScrollEnabled(false);
      // Cancel any lingering error/clear timer immediately so retrying feels instant
      cancelPendingClear();
      setLocalError(false);
      onDrawStartRef.current?.();

      if (initialNode >= 0) {
        const nextNodes = [initialNode];
        activeNodesRef.current = nextNodes;
        setActiveNodes(nextNodes);
        void Haptics.selectionAsync().catch(() => undefined);
      } else {
        activeNodesRef.current = [];
        setActiveNodes([]);
      }
    },
    [cancelPendingClear, shellScrollLock]
  );

  const handleLatchNode = useCallback((nodeIndex: number) => {
    const prevNodes = activeNodesRef.current;
    if (prevNodes.includes(nodeIndex)) {
      return;
    }
    const nextNodes = appendPatternNode(prevNodes, nodeIndex);
    activeNodesRef.current = nextNodes;
    setActiveNodes(nextNodes);
    void Haptics.selectionAsync().catch(() => undefined);
  }, []);

  const handleGestureComplete = useCallback(() => {
    shellScrollLock?.setScrollEnabled(true);
    const nodes = activeNodesRef.current;
    if (nodes.length === 0) {
      return;
    }

    if (nodes.length < PATTERN_MIN_NODES) {
      setLocalError(true);
      onUnlockErrorHintRef.current?.(`至少连接 ${PATTERN_MIN_NODES} 个点`);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
      triggerBoardShake();
      cancelPendingClear();
      clearTimerRef.current = setTimeout(() => {
        resetPattern();
      }, ERROR_CLEAR_DELAY_MS);
      return;
    }

    const patternStr = nodes.join('');
    onUnlockAttemptRef.current(patternStr);

    cancelPendingClear();
    clearTimerRef.current = setTimeout(() => {
      if (!isErrorRef.current && statusRef.current === 'idle') {
        resetPattern();
      }
    }, IDLE_CLEAR_DELAY_MS);
  }, [cancelPendingClear, resetPattern, shellScrollLock, triggerBoardShake]);

  const handleGestureAbort = useCallback(() => {
    shellScrollLock?.setScrollEnabled(true);
    resetPattern();
  }, [resetPattern, shellScrollLock]);

  const panGesture = useMemo(() => {
    const startHitRadiusSq = Math.pow(nodeOffset * PATTERN_START_HIT_RATIO, 2);
    const dragHitRadiusSq = Math.pow(nodeOffset * PATTERN_DRAG_HIT_RATIO, 2);

    const findNodeWorklet = (px: number, py: number, radiusSq: number): number => {
      'worklet';
      let best = -1;
      let bestDist = 1e9;
      for (let r = 0; r < PATTERN_GRID_SIZE; r += 1) {
        for (let c = 0; c < PATTERN_GRID_SIZE; c += 1) {
          const cx = (c + 1) * nodeOffset;
          const cy = (r + 1) * nodeOffset;
          const dx = px - cx;
          const dy = py - cy;
          const d = dx * dx + dy * dy;
          if (d <= radiusSq && d < bestDist) {
            bestDist = d;
            best = r * PATTERN_GRID_SIZE + c;
          }
        }
      }
      return best;
    };

    const getCenterX = (idx: number): number => {
      'worklet';
      const col = idx % PATTERN_GRID_SIZE;
      return (col + 1) * nodeOffset;
    };

    const getCenterY = (idx: number): number => {
      'worklet';
      const row = Math.floor(idx / PATTERN_GRID_SIZE);
      return (row + 1) * nodeOffset;
    };

    return Gesture.Pan()
      .enabled(!interactionDisabled)
      .minDistance(0)
      .shouldCancelWhenOutside(false)
      .onBegin((event) => {
        didEndGesture.value = 0;
        const cx = Math.max(0, Math.min(size, event.x));
        const cy = Math.max(0, Math.min(size, event.y));
        fingerX.value = cx;
        fingerY.value = cy;

        const hit = findNodeWorklet(cx, cy, startHitRadiusSq);
        lastLatchedNode.value = hit;
        if (hit >= 0) {
          lastNodeX.value = getCenterX(hit);
          lastNodeY.value = getCenterY(hit);
          isDragging.value = 1;
        } else {
          isDragging.value = 0;
        }
        runOnJS(handleGestureStart)(hit);
      })
      .onUpdate((event) => {
        const cx = Math.max(0, Math.min(size, event.x));
        const cy = Math.max(0, Math.min(size, event.y));
        fingerX.value = cx;
        fingerY.value = cy;

        const isFirstHit = isDragging.value === 0;
        const hit = findNodeWorklet(cx, cy, isFirstHit ? startHitRadiusSq : dragHitRadiusSq);
        if (hit >= 0 && hit !== lastLatchedNode.value) {
          lastLatchedNode.value = hit;
          lastNodeX.value = getCenterX(hit);
          lastNodeY.value = getCenterY(hit);
          isDragging.value = 1;
          runOnJS(handleLatchNode)(hit);
        }
      })
      .onEnd(() => {
        didEndGesture.value = 1;
        isDragging.value = 0;
        lastLatchedNode.value = -1;
        runOnJS(handleGestureComplete)();
      })
      .onFinalize((_event, success) => {
        const endedCleanly = didEndGesture.value === 1;
        isDragging.value = 0;
        lastLatchedNode.value = -1;
        if (!endedCleanly || !success) {
          if (!endedCleanly) {
            runOnJS(handleGestureAbort)();
          }
        }
      });
  }, [
    didEndGesture,
    fingerX,
    fingerY,
    handleGestureAbort,
    handleGestureComplete,
    handleGestureStart,
    handleLatchNode,
    interactionDisabled,
    isDragging,
    lastLatchedNode,
    lastNodeX,
    lastNodeY,
    nodeOffset,
    size,
  ]);

  const boardAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: boardShakeX.value }],
  }));

  const biometricAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: biometricScale.value }],
  }));

  const trailingLineProps = useAnimatedProps(() => ({
    x1: lastNodeX.value,
    y1: lastNodeY.value,
    x2: fingerX.value,
    y2: fingerY.value,
    opacity: isDragging.value === 1 ? 0.38 : 0,
  }));

  const activeStrokeColor = hasError
    ? colors.semantic.danger
    : isSuccess
    ? colors.semantic.taskSuccess
    : colors.primary.default;

  return (
    <View style={styles.container}>
      <GestureDetector gesture={panGesture}>
        <Animated.View
          accessibilityLabel="手势图案密码输入区域"
          collapsable={false}
          style={[
            styles.patternContainer,
            { width: size, height: size },
            disabled && styles.boardDisabled,
            boardAnimatedStyle,
          ]}
        >
          <Svg height={size} pointerEvents="none" style={StyleSheet.absoluteFill} width={size}>
            {activeNodes.map((node, i) => {
              if (i === 0) return null;
              const p1 = nodeCoords[activeNodes[i - 1]];
              const p2 = nodeCoords[node];
              return (
                <Line
                  key={`line-${activeNodes[i - 1]}-${node}`}
                  stroke={activeStrokeColor}
                  strokeLinecap="round"
                  strokeWidth={LINE_STROKE_WIDTH}
                  x1={p1.x}
                  x2={p2.x}
                  y1={p1.y}
                  y2={p2.y}
                />
              );
            })}
            <AnimatedLine
              animatedProps={trailingLineProps}
              stroke={hasError ? colors.semantic.danger : colors.primary.default}
              strokeLinecap="round"
              strokeWidth={LINE_STROKE_WIDTH}
            />
          </Svg>

          {nodeCoords.map((coord, i) => {
            const isActive = activeNodes.includes(i);
            const tone: PatternNodeViewProps['tone'] = !isActive
              ? 'idle'
              : hasError
              ? 'error'
              : isSuccess
              ? 'success'
              : 'active';
            return (
              <PatternNodeView
                active={isActive}
                key={`node-${i}`}
                reducedMotion={Boolean(reducedMotion)}
                tone={tone}
                x={coord.x}
                y={coord.y}
              />
            );
          })}
        </Animated.View>
      </GestureDetector>

      {!disableBiometric && biometricAvailable ? (
        <Animated.View style={[styles.biometricWrap, biometricAnimatedStyle]}>
          <Pressable
            accessibilityLabel={biometricFeedbackMsg || biometricLabel}
            accessibilityRole="button"
            disabled={interactionDisabled || biometricState === 'scanning'}
            onPress={() => void triggerBiometric()}
            style={({ pressed }) => [
              styles.biometricButton,
              (interactionDisabled || pressed) && styles.pressed,
            ]}
          >
            <View
              style={[
                styles.biometricIconWrapper,
                biometricState === 'scanning' && styles.biometricScanning,
                biometricState === 'success' && styles.biometricSuccess,
                biometricState === 'failed' && styles.biometricFailed,
              ]}
            >
              <Ionicons
                color={
                  biometricState === 'success'
                    ? colors.semantic.taskSuccess
                    : biometricState === 'failed'
                    ? colors.semantic.danger
                    : biometricState === 'scanning'
                    ? colors.primary.active
                    : colors.primary.default
                }
                name={biometricState === 'success' ? 'checkmark-circle' : 'finger-print'}
                size={28}
              />
            </View>
            <Text
              style={[
                styles.biometricText,
                biometricState === 'success' && styles.biometricTextSuccess,
                biometricState === 'failed' && styles.biometricTextFailed,
              ]}
            >
              {biometricFeedbackMsg || biometricLabel}
            </Text>
          </Pressable>
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    gap: spacing[4],
    width: '100%',
  },
  patternContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'visible',
  },
  boardDisabled: {
    opacity: 0.45,
  },
  nodeAnchor: {
    height: 0,
    position: 'absolute',
    width: 0,
  },
  idleRing: {
    backgroundColor: IDLE_RING_COLOR,
    borderRadius: radius.pill,
    position: 'absolute',
  },
  activeHalo: {
    borderRadius: radius.pill,
    position: 'absolute',
  },
  nodeCore: {
    borderRadius: radius.pill,
    position: 'absolute',
  },
  biometricWrap: {
    alignItems: 'center',
  },
  biometricButton: {
    alignItems: 'center',
    gap: spacing[2],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[1.5],
  },
  biometricIconWrapper: {
    alignItems: 'center',
    backgroundColor: colors.background.surface,
    borderColor: colors.border.default,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    height: 52,
    justifyContent: 'center',
    width: 52,
  },
  biometricScanning: {
    backgroundColor: colors.primary.weak,
    borderColor: colors.primary.active,
  },
  biometricSuccess: {
    backgroundColor: SUCCESS_HALO_COLOR,
    borderColor: colors.semantic.taskSuccess,
  },
  biometricFailed: {
    backgroundColor: colors.semantic.dangerBackground,
    borderColor: colors.semantic.danger,
  },
  biometricText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  biometricTextSuccess: {
    color: colors.semantic.taskSuccess,
    fontWeight: '600',
  },
  biometricTextFailed: {
    color: colors.semantic.danger,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.7,
  },
});
