import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  runOnJS,
  useFrameCallback,
  useSharedValue,
  type FrameInfo,
} from 'react-native-reanimated';

export interface PhysicsFrameLoopHandle {
  /** Safe to invoke from the JS thread (tap handlers, effects). */
  wakeFromJS: () => void;
  /** Safe to invoke from the JS thread (reduced-motion snap, unmount). */
  stopFromJS: () => void;
  /** Safe to invoke from any UI-thread worklet (Gesture.Pan callbacks). */
  wakeFromUI: () => void;
}

/**
 * Reanimated 4 / react-native-worklets safe UI-thread physics frame loop.
 *
 * Prevents three fatal Android crashes seen with raw `useFrameCallback`:
 * 1. NEVER calls `frameCallback.setActive(...)` from inside a worklet (it calls JS-only `scheduleOnUI`).
 * 2. NEVER captures `frameCallback` inside its own callback closure (avoids TDZ `undefined` crash).
 * 3. Passes a 100% stable `useCallback` worklet identity so `useFrameCallback` never unregisters /
 *    re-registers across React re-renders (avoids `FrameCallbackRegistryUI` undefined-entry crash).
 */
export function usePhysicsFrameLoop(
  stepWorklet: (dt: number) => boolean,
): PhysicsFrameLoopHandle {
  const isLoopActiveSV = useSharedValue(false);
  const jsWakeGenSV = useSharedValue(0);
  const jsWakeGenRef = useRef(0);
  const isMountedRef = useRef(true);
  const frameCallbackRef = useRef<{ setActive: (active: boolean) => void }>({
    setActive: () => {},
  });

  const handleStopFromUI = useCallback((gen: number) => {
    if (!isMountedRef.current) return;
    // Ignore stale stop requests if a newer wake already happened on JS
    if (gen !== jsWakeGenRef.current) return;
    frameCallbackRef.current.setActive(false);
  }, []);

  const handleWakeFromUI = useCallback(() => {
    if (!isMountedRef.current) return;
    const nextGen = jsWakeGenRef.current + 1;
    jsWakeGenRef.current = nextGen;
    jsWakeGenSV.value = nextGen;
    frameCallbackRef.current.setActive(true);
  }, [jsWakeGenSV]);

  const tickWorklet = useCallback(
    (info: FrameInfo) => {
      'worklet';
      if (!isLoopActiveSV.value) {
        return;
      }
      const rawDt = (info.timeSincePreviousFrame ?? 16.6) / 1000;
      const dt = Number.isFinite(rawDt) ? Math.max(0.004, Math.min(0.032, rawDt)) : 1 / 60;
      const keepRunning = stepWorklet(dt);
      if (!keepRunning) {
        isLoopActiveSV.value = false;
        runOnJS(handleStopFromUI)(jsWakeGenSV.value);
      }
    },
    [handleStopFromUI, isLoopActiveSV, jsWakeGenSV, stepWorklet],
  );

  const frameCallback = useFrameCallback(tickWorklet, false);
  frameCallbackRef.current = frameCallback;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      isLoopActiveSV.value = false;
      frameCallbackRef.current.setActive(false);
    };
  }, [isLoopActiveSV]);

  const wakeFromJS = useCallback(() => {
    if (!isMountedRef.current) return;
    const nextGen = jsWakeGenRef.current + 1;
    jsWakeGenRef.current = nextGen;
    jsWakeGenSV.value = nextGen;
    isLoopActiveSV.value = true;
    frameCallbackRef.current.setActive(true);
  }, [isLoopActiveSV, jsWakeGenSV]);

  const stopFromJS = useCallback(() => {
    const nextGen = jsWakeGenRef.current + 1;
    jsWakeGenRef.current = nextGen;
    jsWakeGenSV.value = nextGen;
    isLoopActiveSV.value = false;
    frameCallbackRef.current.setActive(false);
  }, [isLoopActiveSV, jsWakeGenSV]);

  const wakeFromUI = useCallback(() => {
    'worklet';
    if (!isLoopActiveSV.value) {
      isLoopActiveSV.value = true;
      runOnJS(handleWakeFromUI)();
    }
  }, [handleWakeFromUI, isLoopActiveSV]);

  return useMemo(
    () => ({ wakeFromJS, stopFromJS, wakeFromUI }),
    [stopFromJS, wakeFromJS, wakeFromUI],
  );
}
