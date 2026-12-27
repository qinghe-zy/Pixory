/**
 * Safe three-stage runtime probe & pure tilt-filtering math for `expo-sensors` (`DeviceMotion`).
 *
 * Verified directly against `node_modules/expo-sensors@15.0.8` (Expo SDK 54):
 * - Android (`DeviceMotionModule.kt`) & iOS (`DeviceMotionModule.swift`) register `Name("ExponentDeviceMotion")`.
 * - `rotation.beta` (X-axis pitch) & `rotation.gamma` (Y-axis roll) are reported in RADIANS.
 *
 * Android OTA Guardrail:
 * - NEVER call `require('expo-sensors')` directly without first probing `ExponentDeviceMotion`
 *   in Expo's native module registry (`requireOptionalNativeModule` / `globalThis.expo.modules`).
 * - Legacy OTA clients without the `expo-sensors` native binary cleanly return `false` / `null`
 *   and freeze optical lighting at the museum-standard 45° upper-left static angle.
 */

export const EXPONENT_DEVICE_MOTION_MODULE_NAME = 'ExponentDeviceMotion' as const;
export const MAX_TILT_ANGLE_DEG = 15;
export const MAX_TILT_ANGLE_RAD = (MAX_TILT_ANGLE_DEG * Math.PI) / 180;

/** Museum-standard 45° upper-left static light vector (used on OTA / Reduced Motion / idle). */
export const STATIC_45_LIGHT_TILT = {
  x: -0.707,
  y: -0.707,
} as const;

export interface DeviceMotionRotationSample {
  alpha?: number;
  beta?: number;
  gamma?: number;
}

export interface DeviceMotionMeasurementLite {
  rotation?: DeviceMotionRotationSample | null;
}

export interface DeviceMotionSubscription {
  remove: () => void;
}

export interface DeviceMotionModuleLite {
  addListener: (listener: (measurement: DeviceMotionMeasurementLite) => void) => DeviceMotionSubscription;
  setUpdateInterval?: (intervalMs: number) => void;
  isAvailableAsync?: () => Promise<boolean>;
}

let cachedProbeDone = false;
let cachedDeviceMotion: DeviceMotionModuleLite | null = null;
let testOverrideAvailable: boolean | null = null;

function hasNativeDeviceMotionBinding(): boolean {
  // Stage 1A: Expo Modules Core (SDK 54 JSI `globalThis.expo.modules` & `requireOptionalNativeModule`)
  try {
    const g = globalThis as { expo?: { modules?: Record<string, unknown> } };
    if (g?.expo?.modules?.[EXPONENT_DEVICE_MOTION_MODULE_NAME]) {
      return true;
    }
  } catch {
    // ignore
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const core = require('expo-modules-core') as {
      requireOptionalNativeModule?: (name: string) => unknown;
    };
    if (
      typeof core?.requireOptionalNativeModule === 'function' &&
      Boolean(core.requireOptionalNativeModule(EXPONENT_DEVICE_MOTION_MODULE_NAME))
    ) {
      return true;
    }
  } catch {
    // ignore
  }

  // Stage 1B: Legacy / TurboModule fallback check
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as {
      NativeModules?: Record<string, unknown>;
      TurboModuleRegistry?: { get?: (name: string) => unknown };
    };
    const turboHit =
      typeof rn?.TurboModuleRegistry?.get === 'function'
        ? Boolean(rn.TurboModuleRegistry.get(EXPONENT_DEVICE_MOTION_MODULE_NAME))
        : false;
    if (turboHit) return true;
    return Boolean(rn?.NativeModules?.[EXPONENT_DEVICE_MOTION_MODULE_NAME]);
  } catch {
    return false;
  }
}

function probeDeviceMotionOnce(): DeviceMotionModuleLite | null {
  if (cachedProbeDone) {
    return cachedDeviceMotion;
  }
  cachedProbeDone = true;

  // Stage 1: Verify native ExponentDeviceMotion binary BEFORE touching expo-sensors JS
  if (!hasNativeDeviceMotionBinding()) {
    cachedDeviceMotion = null;
    return null;
  }

  // Stage 2: Lazy require only when native ExponentDeviceMotion is confirmed present
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-sensors') as { DeviceMotion?: Partial<DeviceMotionModuleLite> } | null;
    const dm = mod?.DeviceMotion;
    // Stage 3: Verify live addListener contract
    if (dm && typeof dm.addListener === 'function') {
      cachedDeviceMotion = dm as DeviceMotionModuleLite;
      return cachedDeviceMotion;
    }
  } catch {
    // Fall through cleanly to null
  }

  cachedDeviceMotion = null;
  return null;
}

export function isDeviceMotionAvailable(): boolean {
  if (testOverrideAvailable !== null) {
    return testOverrideAvailable;
  }
  return probeDeviceMotionOnce() !== null;
}

export function getDeviceMotionModule(): DeviceMotionModuleLite | null {
  if (testOverrideAvailable === false) {
    return null;
  }
  return probeDeviceMotionOnce();
}

/** Unit-test-only override so Node tests can exercise both OTA (false) and APK (true) branches. */
export function __setDeviceMotionRuntimeOverrideForTest(value: boolean | null): void {
  testOverrideAvailable = value;
}

/**
 * Wraps an angular radian delta into `[-π, π]` so tilting across ±π never snaps.
 */
export function wrapAngleDeltaRad(deltaRad: number): number {
  if (!Number.isFinite(deltaRad)) return 0;
  let d = deltaRad;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Clamps a relative tilt angle (radians) strictly inside `±15°` and normalizes to `[-1, 1]`.
 */
export function normalizeClampedTiltRad(deltaRad: number): number {
  const wrapped = wrapAngleDeltaRad(deltaRad);
  const clamped = Math.max(-MAX_TILT_ANGLE_RAD, Math.min(MAX_TILT_ANGLE_RAD, wrapped));
  return clamped / MAX_TILT_ANGLE_RAD;
}

/**
 * First-order exponential low-pass filter on normalized tilt `[-1, 1]` to prevent jitter & shimmer noise.
 */
export function stepTiltLowPassFilter(
  prev: { x: number; y: number },
  rawX: number,
  rawY: number,
  alpha = 0.16,
): { x: number; y: number } {
  const a = Math.max(0.02, Math.min(0.6, Number.isFinite(alpha) ? alpha : 0.16));
  const safeRawX = Math.max(-1, Math.min(1, Number.isFinite(rawX) ? rawX : 0));
  const safeRawY = Math.max(-1, Math.min(1, Number.isFinite(rawY) ? rawY : 0));
  return {
    x: prev.x + (safeRawX - prev.x) * a,
    y: prev.y + (safeRawY - prev.y) * a,
  };
}
