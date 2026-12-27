import { useEffect, useRef } from 'react';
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
  STATIC_45_LIGHT_TILT,
  stepTiltLowPassFilter,
  wrapAngleDeltaRad,
  type DeviceMotionSubscription,
} from '../utils/deviceMotionRuntime';

export interface DeviceTiltLightingResult {
  /** Normalized horizontal light tilt in [-1, 1] (UI-thread SharedValue; static -0.707 on OTA/reducedMotion). */
  tiltXSV: SharedValue<number>;
  /** Normalized vertical light tilt in [-1, 1] (UI-thread SharedValue; static -0.707 on OTA/reducedMotion). */
  tiltYSV: SharedValue<number>;
  /** True only when live hardware tilt tracking is active on this device. */
  isLiveTiltActive: boolean;
}

const SENSOR_INTERVAL_MS = 33; // ~30Hz smooth specular sweep with low battery draw
const BASELINE_DRIFT_ALPHA = 0.012;
const LOW_PASS_ALPHA = 0.18;

/**
 * Foreground-only micro-tilt optical lighting hook driven by `expo-sensors` (`DeviceMotion`):
 * - Subscribes ONLY when `active && enabled && !reducedMotion && isDeviceMotionAvailable()`.
 * - Immediately unsubscribes on background, route blur, modal close, or unmount (zero leak).
 * - Calibrates relative to the user's current grip posture, clamps strictly to ±15°, and applies
 *   exponential low-pass filtering before pushing to Reanimated SharedValues.
 * - On legacy OTA clients (without native `ExponentDeviceMotion`) or `useReducedMotion`, freezes
 *   gracefully at the museum-standard 45° upper-left static light vector `(-0.707, -0.707)`.
 */
export function useDeviceTiltLighting({
  active,
  enabled,
}: {
  /** Must be `visible && isRouteFocused && isAppActive`. */
  active: boolean;
  /** True only when an optical finish craft (blind deboss / matte foil / UV) is selected. */
  enabled: boolean;
}): DeviceTiltLightingResult {
  const reducedMotion = useReducedMotion();
  const hardwareAvailable = isDeviceMotionAvailable();
  const shouldSubscribe = active && enabled && !reducedMotion && hardwareAvailable;

  const tiltXSV = useSharedValue<number>(STATIC_45_LIGHT_TILT.x);
  const tiltYSV = useSharedValue<number>(STATIC_45_LIGHT_TILT.y);

  const baselineRef = useRef<{ beta: number; gamma: number } | null>(null);
  const filteredRef = useRef<{ x: number; y: number }>({
    x: STATIC_45_LIGHT_TILT.x,
    y: STATIC_45_LIGHT_TILT.y,
  });

  useEffect(() => {
    if (!shouldSubscribe) {
      baselineRef.current = null;
      filteredRef.current = { x: STATIC_45_LIGHT_TILT.x, y: STATIC_45_LIGHT_TILT.y };
      tiltXSV.value = withTiming(STATIC_45_LIGHT_TILT.x, {
        duration: 240,
        easing: Easing.out(Easing.quad),
      });
      tiltYSV.value = withTiming(STATIC_45_LIGHT_TILT.y, {
        duration: 240,
        easing: Easing.out(Easing.quad),
      });
      return undefined;
    }

    const dm = getDeviceMotionModule();
    if (!dm) {
      return undefined;
    }

    let cancelled = false;
    let subscription: DeviceMotionSubscription | null = null;

    const startSubscription = async () => {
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

          // Slow baseline drift keeps neutral lighting centered when posture changes naturally
          const dBeta = wrapAngleDeltaRad(beta - baselineRef.current.beta);
          const dGamma = wrapAngleDeltaRad(gamma - baselineRef.current.gamma);
          baselineRef.current.beta += dBeta * BASELINE_DRIFT_ALPHA;
          baselineRef.current.gamma += dGamma * BASELINE_DRIFT_ALPHA;

          // Map ±15° relative tilt around the 45° gallery resting bias into [-1, 1]
          const relX = normalizeClampedTiltRad(dGamma);
          const relY = normalizeClampedTiltRad(dBeta);
          const next = stepTiltLowPassFilter(
            filteredRef.current,
            Math.max(-1, Math.min(1, STATIC_45_LIGHT_TILT.x * 0.45 + relX * 0.85)),
            Math.max(-1, Math.min(1, STATIC_45_LIGHT_TILT.y * 0.45 + relY * 0.85)),
            LOW_PASS_ALPHA,
          );
          filteredRef.current = next;
          tiltXSV.value = next.x;
          tiltYSV.value = next.y;
        });
      } catch {
        // Silently degrade to static 45° gallery lighting
      }
    };

    void startSubscription();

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
