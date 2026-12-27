import * as FileSystem from 'expo-file-system/legacy';
import * as Haptics from 'expo-haptics';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { PixorySpace } from '../database';
import { decodeBase64ToBytes, decodePngPixels } from '../services/jsDominantColorFallback';
import { registerPersonalSessionCleanup } from '../services/personalSessionCleanup';
import {
  computeRgbLuminanceHistogram,
  sampleRgbaBufferColor,
  type RgbLuminanceHistogram,
  type SampledPixelInfo,
} from '../utils/opticalXRayShaders';
import { matchPigmentFootnote } from '../utils/pigmentFootnote';
import { rgbToOklabFast, oklabDistance } from '../utils/photomosaicEngine';

const SAMPLE_GRID_EDGE = 256;
const HAPTIC_COLOR_STEP_DELTA = 0.08;
const HAPTIC_THROTTLE_MS = 38;

export interface LiveEyedropperSample extends SampledPixelInfo {
  pigmentName: string | null;
}

export interface UseLivePixelEyedropperResult {
  isReady: boolean;
  currentSample: LiveEyedropperSample | null;
  histogram: RgbLuminanceHistogram | null;
  pinnedSwatches: LiveEyedropperSample[];
  sampleAtNormalized: (u: number, v: number) => LiveEyedropperSample | null;
  pinCurrentSwatch: () => void;
  removePinnedSwatch: (hex: string) => void;
  clearPinnedSwatches: () => void;
}

/**
 * Loads a transient `256x256` RGBA buffer in memory while eyedropper or live histogram is active:
 * - Deletes the temp PNG immediately in `finally` (ZERO disk residue in Personal space).
 * - Clears all sampled/pinned colors immediately when `space` switches.
 * - Triggers subtle haptic detent when crossing perceptual color edges (ΔE_OKLab > 0.08).
 */
export function useLivePixelEyedropper(
  imageUri: string | null | undefined,
  enabled: boolean,
  space: PixorySpace = 'normal',
): UseLivePixelEyedropperResult {
  const rgbaRef = useRef<{ rgba: Uint8ClampedArray; width: number; height: number } | null>(null);
  const lastHapticColorRef = useRef<{ L: number; a: number; b: number } | null>(null);
  const lastHapticAtRef = useRef(0);
  const [isReady, setIsReady] = useState(false);
  const [currentSample, setCurrentSample] = useState<LiveEyedropperSample | null>(null);
  const [histogram, setHistogram] = useState<RgbLuminanceHistogram | null>(null);
  const [pinnedSwatches, setPinnedSwatches] = useState<LiveEyedropperSample[]>([]);
  const currentSampleRef = useRef<LiveEyedropperSample | null>(null);
  currentSampleRef.current = currentSample;

  // Hard privacy isolation: purge pinned swatches and buffers on space change or Personal lock.
  useEffect(() => {
    rgbaRef.current = null;
    lastHapticColorRef.current = null;
    setIsReady(false);
    setPinnedSwatches([]);
    setCurrentSample(null);
    setHistogram(null);
  }, [space]);

  useEffect(() => {
    if (space !== 'personal') return;
    return registerPersonalSessionCleanup('livePixelEyedropper', () => {
      rgbaRef.current = null;
      lastHapticColorRef.current = null;
      setIsReady(false);
      setPinnedSwatches([]);
      setCurrentSample(null);
      setHistogram(null);
    });
  }, [space]);

  useEffect(() => {
    rgbaRef.current = null;
    lastHapticColorRef.current = null;
    setIsReady(false);
    setCurrentSample(null);
    setHistogram(null);
    if (!enabled || !imageUri) {
      return;
    }

    let cancelled = false;
    let tempUri: string | null = null;

    void (async () => {
      let ctx: ReturnType<typeof ImageManipulator.manipulate> | null = null;
      let rendered: Awaited<ReturnType<ReturnType<typeof ImageManipulator.manipulate>['renderAsync']>> | null = null;
      try {
        ctx = ImageManipulator.manipulate(imageUri);
        ctx.resize({ width: SAMPLE_GRID_EDGE, height: SAMPLE_GRID_EDGE });
        rendered = await ctx.renderAsync();
        const saved = await rendered.saveAsync({
          format: SaveFormat.PNG,
          base64: true,
          compress: 1,
        });
        tempUri = saved.uri;
        if (!saved.base64) return;
        const decoded = decodePngPixels(decodeBase64ToBytes(saved.base64));
        if (!cancelled && decoded) {
          rgbaRef.current = decoded;
          setIsReady(true);
          setHistogram(computeRgbLuminanceHistogram(decoded.rgba, decoded.width, decoded.height, 32));
          const center = sampleRgbaBufferColor(decoded.rgba, decoded.width, decoded.height, 0.5, 0.5);
          if (center) {
            const foot = matchPigmentFootnote(center.hex);
            lastHapticColorRef.current = rgbToOklabFast(center.r, center.g, center.b);
            setCurrentSample({ ...center, pigmentName: foot?.name ?? null });
          }
        }
      } catch {
        // Keep silent fail-safe
      } finally {
        if (rendered && typeof rendered.release === 'function') {
          try {
            rendered.release();
          } catch {
            // Ignore release races
          }
        }
        if (ctx && typeof ctx.release === 'function') {
          try {
            ctx.release();
          } catch {
            // Ignore release races
          }
        }
        if (tempUri) {
          await FileSystem.deleteAsync(tempUri, { idempotent: true }).catch(() => undefined);
        }
      }
    })();

    return () => {
      cancelled = true;
      rgbaRef.current = null;
    };
  }, [enabled, imageUri]);

  const sampleAtNormalized = useCallback((u: number, v: number): LiveEyedropperSample | null => {
    const buf = rgbaRef.current;
    if (!buf) return null;
    const sampled = sampleRgbaBufferColor(buf.rgba, buf.width, buf.height, u, v);
    if (!sampled) return null;
    const okLab = rgbToOklabFast(sampled.r, sampled.g, sampled.b);
    const prevLab = lastHapticColorRef.current;
    const now = Date.now();
    if (
      prevLab &&
      now - lastHapticAtRef.current >= HAPTIC_THROTTLE_MS &&
      oklabDistance(prevLab, okLab) > HAPTIC_COLOR_STEP_DELTA
    ) {
      lastHapticAtRef.current = now;
      lastHapticColorRef.current = okLab;
      void Haptics.selectionAsync().catch(() => undefined);
    } else if (!prevLab) {
      lastHapticColorRef.current = okLab;
    }

    const foot = matchPigmentFootnote(sampled.hex);
    const enriched: LiveEyedropperSample = {
      ...sampled,
      pigmentName: foot?.name ?? null,
    };
    setCurrentSample((prev) => (prev && prev.hex === enriched.hex ? prev : enriched));
    return enriched;
  }, []);

  const pinCurrentSwatch = useCallback(() => {
    const sample = currentSampleRef.current;
    if (!sample) return;
    setPinnedSwatches((prev) => {
      if (prev.some((s) => s.hex === sample.hex)) {
        return prev;
      }
      return [...prev, sample].slice(-5);
    });
  }, []);

  const removePinnedSwatch = useCallback((hex: string) => {
    setPinnedSwatches((prev) => prev.filter((s) => s.hex !== hex));
  }, []);

  const clearPinnedSwatches = useCallback(() => {
    setPinnedSwatches([]);
  }, []);

  return useMemo(
    () => ({
      isReady,
      currentSample,
      histogram,
      pinnedSwatches,
      sampleAtNormalized,
      pinCurrentSwatch,
      removePinnedSwatch,
      clearPinnedSwatches,
    }),
    [
      clearPinnedSwatches,
      currentSample,
      histogram,
      isReady,
      pinCurrentSwatch,
      pinnedSwatches,
      removePinnedSwatch,
      sampleAtNormalized,
    ],
  );
}
