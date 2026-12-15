import { memo, useEffect } from 'react';
import {
  SensorType,
  useAnimatedReaction,
  useAnimatedSensor,
  useSharedValue,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated';

const GRAVITY_MS2 = 9.81;
const SENSOR_SPRING = {
  damping: 22,
  stiffness: 95,
  mass: 0.72,
} as const;

export interface GyroSensorBridgeProps {
  sensorTiltX: SharedValue<number>;
  sensorTiltY: SharedValue<number>;
  sensitivity?: number;
}

/**
 * Mountable/unmountable hardware sensor bridge (WP2 Android Guardrail #2):
 * - Uses `SensorType.GRAVITY` normalized vector relative to the user's initial grip baseline,
 *   completely eliminating `ROTATION` Euler ±π wrap jumps when lying down.
 * - Rendered ONLY when the modal is visible, route-focused, foregrounded, and not reduced-motion,
 *   so unmounting truly invokes Reanimated's native `unregister()` on Android SensorManager.
 */
export const GyroSensorBridge = memo(function GyroSensorBridge({
  sensorTiltX,
  sensorTiltY,
  sensitivity = 1.65,
}: GyroSensorBridgeProps) {
  const gravity = useAnimatedSensor(SensorType.GRAVITY, { interval: 16 });
  const hasBaseline = useSharedValue(false);
  const baseX = useSharedValue(0);
  const baseY = useSharedValue(0);

  useEffect(() => {
    return () => {
      sensorTiltX.value = withSpring(0, SENSOR_SPRING);
      sensorTiltY.value = withSpring(0, SENSOR_SPRING);
    };
  }, [sensorTiltX, sensorTiltY]);

  useAnimatedReaction(
    () => {
      const val = gravity.sensor.value;
      if (!val) {
        return null;
      }
      const gx = Number.isFinite(val.x) ? val.x : 0;
      const gy = Number.isFinite(val.y) ? val.y : 0;
      const gz = Number.isFinite(val.z) ? val.z : 0;
      if (gx === 0 && gy === 0 && gz === 0) {
        return null;
      }
      const nx = Math.max(-1, Math.min(1, gx / GRAVITY_MS2));
      const ny = Math.max(-1, Math.min(1, gy / GRAVITY_MS2));
      return { nx, ny };
    },
    (sample) => {
      if (!sample) {
        return;
      }
      if (!hasBaseline.value) {
        baseX.value = sample.nx;
        baseY.value = sample.ny;
        hasBaseline.value = true;
        return;
      }
      // Subtle slow baseline drift so changing posture stays naturally centered
      baseX.value += (sample.nx - baseX.value) * 0.008;
      baseY.value += (sample.ny - baseY.value) * 0.008;

      const deltaX = Math.max(-1, Math.min(1, -(sample.nx - baseX.value) * sensitivity));
      const deltaY = Math.max(-1, Math.min(1, (sample.ny - baseY.value) * sensitivity));

      sensorTiltX.value = withSpring(deltaX, SENSOR_SPRING);
      sensorTiltY.value = withSpring(deltaY, SENSOR_SPRING);
    },
    [sensitivity],
  );

  return null;
});
