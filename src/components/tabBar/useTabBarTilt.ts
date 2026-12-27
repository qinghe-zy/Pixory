import { useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import {
  Easing,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import {
  getDeviceMotionModule,
  isDeviceMotionAvailable,
  normalizeClampedTiltRad,
  stepTiltLowPassFilter,
  wrapAngleDeltaRad,
  type DeviceMotionSubscription,
} from '../../utils/deviceMotionRuntime';

export interface TabBarTiltResult {
  /** Normalized relative horizontal tilt in [-1, 1] (0 at neutral grip posture). */
  tiltXSV: SharedValue<number>;
  /** Normalized relative vertical tilt in [-1, 1] (0 at neutral grip posture). */
  tiltYSV: SharedValue<number>;
  /** True strictly while foreground hardware tilt tracking is live. */
  isLiveTiltActive: boolean;
}

const SENSOR_INTERVAL_MS = 40; // ~25Hz low-power smooth specular & pendulum sway
const BASELINE_DRIFT_ALPHA = 0.015; // Slow drift adapts naturally to held posture
const LOW_PASS_ALPHA = 0.16;
const TILT_DEAD_ZONE = 0.008; // Suppresses idle SharedValue writes when resting flat or steady

/**
 * Low-power foreground-only gyroscope tilt hook dedicated to optical tab bar variants (`03` & `06`):
 * - Uses Pixory's 3-stage `deviceMotionRuntime` probe (zero crash on legacy OTA builds lacking `ExponentDeviceMotion`).
 * - Listens to `AppState` and immediately unsubscribes on background/inactive/unmount.
 * - Samples at ~25Hz (`40ms`) with a strict `0.008` dead-zone so stationary phones trigger zero UI-thread wakeups.
 * - Smoothly eases back to `(0, 0)` when disabled or when `useReducedMotion()` is enabled.
 */
export function useTabBarTilt({
  enabled,
}: {
  enabled: boolean;
}): TabBarTiltResult {
  const reducedMotion = useReducedMotion();
  const hardwareAvailable = isDeviceMotionAvailable();
  const [isAppActive, setIsAppActive] = useState<boolean>(
    () => AppState.currentState === 'active' || AppState.currentState === undefined,
  );

  const tiltXSV = useSharedValue(0);
  const tiltYSV = useSharedValue(0);
  const baselineRef = useRef<{ beta: number; gamma: number } | null>(null);
  const filteredRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const lastEmittedRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  useEffect(() => {
    const handleChange = (nextState: AppStateStatus) => {
      setIsAppActive(nextState === 'active');
    };
    const sub = AppState.addEventListener('change', handleChange);
    return () => {
      sub.remove();
    };
  }, []);

  const shouldSubscribe = enabled && isAppActive && !reducedMotion && hardwareAvailable;

  useEffect(() => {
    if (!shouldSubscribe) {
      baselineRef.current = null;
      filteredRef.current = { x: 0, y: 0 };
      lastEmittedRef.current = { x: 0, y: 0 };
      tiltXSV.value = withTiming(0, { duration: 220, easing: Easing.out(Easing.quad) });
      tiltYSV.value = withTiming(0, { duration: 220, easing: Easing.out(Easing.quad) });
      return undefined;
    }

    const dm = getDeviceMotionModule();
    if (!dm) {
      return undefined;
    }

    let cancelled = false;
    let subscription: DeviceMotionSubscription | null = null;

    const start = async () => {
      try {
        if (typeof dm.isAvailableAsync === 'function') {
          const ok = await dm.isAvailableAsync();
          if (!ok || cancelled) return;
        }
        if (typeof dm.setUpdateInterval === 'function') {
          dm.setUpdateInterval(SENSOR_INTERVAL_MS);
        }
        if (cancelled) return;

        baselineRef.current = null;
        subscription = dm.addListener((measurement) => {
          if (cancelled) return;
          const rot = measurement?.rotation;
          if (!rot || !Number.isFinite(rot.beta) || !Number.isFinite(rot.gamma)) {
            return;
          }
          const beta = rot.beta as number;
          const gamma = rot.gamma as number;

          if (!baselineRef.current) {
            baselineRef.current = { beta, gamma };
            return;
          }

          const dBeta = wrapAngleDeltaRad(beta - baselineRef.current.beta);
          const dGamma = wrapAngleDeltaRad(gamma - baselineRef.current.gamma);
          baselineRef.current.beta += dBeta * BASELINE_DRIFT_ALPHA;
          baselineRef.current.gamma += dGamma * BASELINE_DRIFT_ALPHA;

          const relX = normalizeClampedTiltRad(dGamma);
          const relY = normalizeClampedTiltRad(dBeta);
          const next = stepTiltLowPassFilter(filteredRef.current, relX, relY, LOW_PASS_ALPHA);
          filteredRef.current = next;

          // Dead-zone gate: skip SharedValue writes when steady; snap cleanly back to 0 when settled
          const mag = Math.max(Math.abs(next.x), Math.abs(next.y));
          if (mag < TILT_DEAD_ZONE * 0.5) {
            if (lastEmittedRef.current.x !== 0 || lastEmittedRef.current.y !== 0) {
              lastEmittedRef.current = { x: 0, y: 0 };
              tiltXSV.value = 0;
              tiltYSV.value = 0;
            }
          } else if (
            Math.abs(next.x - lastEmittedRef.current.x) >= TILT_DEAD_ZONE ||
            Math.abs(next.y - lastEmittedRef.current.y) >= TILT_DEAD_ZONE
          ) {
            lastEmittedRef.current = next;
            tiltXSV.value = next.x;
            tiltYSV.value = next.y;
          }
        });
      } catch {
        // Silently remain at neutral (0, 0) if sensor init throws on restricted ROMs
      }
    };

    void start();

    return () => {
      cancelled = true;
      if (subscription) {
        try {
          subscription.remove();
        } catch {
          // ignore
        }
        subscription = null;
      }
      baselineRef.current = null;
    };
  }, [shouldSubscribe, tiltXSV, tiltYSV]);

  return {
    tiltXSV,
    tiltYSV,
    isLiveTiltActive: shouldSubscribe,
  };
}
