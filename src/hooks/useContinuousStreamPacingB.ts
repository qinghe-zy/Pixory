import { useEffect, useRef, useState } from 'react';
import {
  calculateAdaptiveElasticVelocity,
  calculateBurstAwareElasticVelocity,
  updateThroughputEstimate,
} from '../ai/aiStreamingSmoother';
import {
  advanceStreamingWatermark,
  fastSafeSlice,
  resolveInitialStreamingLength,
  setStreamingWatermark,
  shouldPreserveStreamProgress,
} from './streamingWatermarkStore';

export interface ContinuousStreamPacingResult {
  /** Text that is smoothly advanced and displayed on screen */
  displayedText: string;
  /** Whether kinetic smoothing is actively moving */
  isCruising: boolean;
  /** Total characters currently visible */
  visibleCount: number;
}

/**
 * Dedicated Option B Streaming Smoother:
 * - Completely decoupled from Option A (zero interference).
 * - Adaptive Dual-Phase Elastic Flow: cruise floor absorbs network jitter, lossless full-speed following.
 * - Time Complexity: Strictly O(1) per frame (scalar operations, no loops, zero regex).
 * - Asymmetric EMA velocity damping: gentle acceleration (0.22), extended soft release (0.06).
 * - Extended Jitter Buffer: 30-frame window (~500ms) smoothly bridges SSE network gaps.
 * - 0ms instant settlement on completion/stop/phase change.
 * - Micro-step batching: skips React re-render when integer boundary is unchanged.
 */
export function useContinuousStreamPacingB(
  rawText: string,
  isStreaming: boolean,
  watermarkKey?: string,
): string {
  const [mountInitialLen] = useState(() =>
    resolveInitialStreamingLength(rawText, isStreaming, watermarkKey),
  );
  const [displayedText, setDisplayedText] = useState(() => {
    if (!isStreaming) return rawText;
    return mountInitialLen > 0 ? fastSafeSlice(rawText, mountInitialLen) : '';
  });
  const visibleLengthRef = useRef(mountInitialLen);
  const floatLengthRef = useRef(mountInitialLen);
  const velocityRef = useRef(0);
  const idleFramesRef = useRef(0);
  const idleElapsedMsRef = useRef(0);
  const lastTickTimeRef = useRef(0);
  const lastCommitTimeRef = useRef(0);
  const rafIdRef = useRef<number | null>(null);

  // Network and throughput tracker (O(1) scalar bookkeeping)
  const lastChunkTimeRef = useRef(0);
  const lastRawLengthRef = useRef(isStreaming ? mountInitialLen : rawText.length);
  const modelThroughputRef = useRef(0);

  const rawTextRef = useRef(rawText);
  const prevRawTextRef = useRef(rawText);
  rawTextRef.current = rawText;
  const isStreamingRef = useRef(isStreaming);
  isStreamingRef.current = isStreaming;
  const wasStreamingRef = useRef(isStreaming);
  const prevWatermarkKeyRef = useRef<string | undefined>(watermarkKey);
  const watermarkKeyRef = useRef<string | undefined>(watermarkKey);
  watermarkKeyRef.current = watermarkKey;

  useEffect(() => {
    const watermarkKeyChanged = prevWatermarkKeyRef.current !== watermarkKey;
    prevWatermarkKeyRef.current = watermarkKey;
    const prevRawText = prevRawTextRef.current;
    prevRawTextRef.current = rawText;

    const shouldPreserve = shouldPreserveStreamProgress({
      nextRawText: rawText,
      previousRawText: prevRawText,
      previousVisibleLength: visibleLengthRef.current,
      watermarkKeyChanged,
    });

    if (watermarkKeyChanged) {
      const seededLen = resolveInitialStreamingLength(rawText, isStreaming, watermarkKey);
      visibleLengthRef.current = seededLen;
      floatLengthRef.current = seededLen;
      velocityRef.current = 0;
      idleFramesRef.current = 0;
      idleElapsedMsRef.current = 0;
      lastTickTimeRef.current = 0;
      lastCommitTimeRef.current = 0;
      lastChunkTimeRef.current = 0;
      lastRawLengthRef.current = seededLen;
      modelThroughputRef.current = 0;
      setDisplayedText(isStreaming ? fastSafeSlice(rawText, seededLen) : rawText);
    } else if (!wasStreamingRef.current && isStreaming && !shouldPreserve) {
      // When a new stream starts afresh, cleanly reset internal cursor
      visibleLengthRef.current = 0;
      floatLengthRef.current = 0;
      velocityRef.current = 0;
      idleFramesRef.current = 0;
      idleElapsedMsRef.current = 0;
      lastTickTimeRef.current = 0;
      lastCommitTimeRef.current = 0;
      lastChunkTimeRef.current = 0;
      lastRawLengthRef.current = 0;
      modelThroughputRef.current = 0;
      setStreamingWatermark(watermarkKey, 0);
      setDisplayedText('');
    }
    wasStreamingRef.current = isStreaming;

    // Instant catch up when completed, stopped, or failed (0ms delay)
    if (!isStreaming) {
      if (rafIdRef.current != null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      visibleLengthRef.current = rawText.length;
      floatLengthRef.current = rawText.length;
      velocityRef.current = 0;
      idleFramesRef.current = 0;
      idleElapsedMsRef.current = 0;
      lastTickTimeRef.current = 0;
      lastCommitTimeRef.current = 0;
      lastChunkTimeRef.current = 0;
      lastRawLengthRef.current = rawText.length;
      modelThroughputRef.current = 0;
      advanceStreamingWatermark(watermarkKey, rawText.length);
      setDisplayedText(rawText);
      return;
    }

    // Measure chunk arrival delta to track model production throughput (O(1))
    const now = Date.now();
    if (lastChunkTimeRef.current > 0) {
      const deltaMs = now - lastChunkTimeRef.current;
      const deltaChars = rawText.length - lastRawLengthRef.current;
      if (deltaChars > 0 && deltaMs > 0) {
        modelThroughputRef.current = updateThroughputEstimate(
          modelThroughputRef.current,
          deltaChars,
          deltaMs
        );
      }
    }
    lastChunkTimeRef.current = now;
    lastRawLengthRef.current = rawText.length;

    // External reset / truncation
    if (rawText.length < visibleLengthRef.current) {
      visibleLengthRef.current = rawText.length;
      floatLengthRef.current = rawText.length;
      velocityRef.current = 0;
      idleFramesRef.current = 0;
      idleElapsedMsRef.current = 0;
      lastTickTimeRef.current = 0;
      lastCommitTimeRef.current = 0;
      setStreamingWatermark(watermarkKey, rawText.length);
      setDisplayedText(rawText);
    }

    // When new text arrives from the initial chunk, paint initial burst synchronously and inject First-Burst impulse
    if (visibleLengthRef.current === 0 && rawText.length > 0) {
      const initialBurst = Math.min(rawText.length, 4);
      visibleLengthRef.current = initialBurst;
      floatLengthRef.current = initialBurst;
      if (velocityRef.current < 4.5) {
        velocityRef.current = 4.5;
      }
      advanceStreamingWatermark(watermarkKey, initialBurst);
      setDisplayedText(fastSafeSlice(rawText, initialBurst));
    }

    // Run kinetic animation loop if there is backlog or cruising velocity
    if ((floatLengthRef.current < rawText.length || velocityRef.current > 0.05) && rafIdRef.current == null) {
      const tick = () => {
        const target = rawTextRef.current;
        const streaming = isStreamingRef.current;
        const activeWatermarkKey = watermarkKeyRef.current;

        if (!streaming) {
          visibleLengthRef.current = target.length;
          floatLengthRef.current = target.length;
          velocityRef.current = 0;
          idleFramesRef.current = 0;
          idleElapsedMsRef.current = 0;
          lastTickTimeRef.current = 0;
          advanceStreamingWatermark(activeWatermarkKey, target.length);
          setDisplayedText(target);
          rafIdRef.current = null;
          return;
        }

        const nowTick = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const lastTick = lastTickTimeRef.current > 0 ? lastTickTimeRef.current : nowTick - 16.667;
        lastTickTimeRef.current = nowTick;
        const deltaMs = Math.max(1, nowTick - lastTick);
        // Normalize to nominal 60 FPS (16.667ms per frame).
        // Clamped to [0.15, 2.5] to safely support 120Hz/240Hz and smooth out transient OS stalls.
        const dt = Math.min(2.5, Math.max(0.15, deltaMs / 16.667));

        const targetLen = target.length;
        const backlog = targetLen - floatLengthRef.current;

        if (backlog > 0) {
          const idealVelocity = calculateBurstAwareElasticVelocity(
            backlog,
            modelThroughputRef.current,
            visibleLengthRef.current
          );
          // Asymmetric damping: responsive acceleration (0.38 in burst, 0.24 steady), soft release (0.06) preserves cruise
          const accelAlpha = visibleLengthRef.current < 180 ? 0.38 : 0.24;
          const baseAlpha = idealVelocity > velocityRef.current ? accelAlpha : 0.06;
          // Exact time-normalized alpha: 1 - (1 - alpha)^dt
          const alpha = 1 - Math.pow(1 - baseAlpha, dt);
          velocityRef.current = velocityRef.current + (idealVelocity - velocityRef.current) * alpha;
          idleFramesRef.current = 0;
          idleElapsedMsRef.current = 0;
        } else {
          // Extended Jitter Buffer: smooth decay during transient chunk gaps (~30 frames / ~500ms)
          idleFramesRef.current += 1;
          idleElapsedMsRef.current += deltaMs;
          const decay = Math.pow(0.95, dt);
          velocityRef.current = Math.max(0, velocityRef.current * decay);
          if (idleFramesRef.current > 30 || idleElapsedMsRef.current > 500 || velocityRef.current < 0.05) {
            velocityRef.current = 0;
            rafIdRef.current = null;
            lastTickTimeRef.current = 0;
            return;
          }
        }

        floatLengthRef.current = Math.min(targetLen, floatLengthRef.current + velocityRef.current * dt);
        const nextLen = Math.min(targetLen, Math.floor(floatLengthRef.current));

        // Micro-step batching + long-reply frame commit cap (<=30Hz beyond 3k chars, <=60Hz beyond 1k chars)
        const commitMinIntervalMs =
          targetLen > 3000 ? 33 : targetLen > 1000 ? 16 : 0;
        const shouldCommitFrame =
          nextLen === targetLen ||
          commitMinIntervalMs === 0 ||
          nowTick - lastCommitTimeRef.current >= commitMinIntervalMs;
        if (nextLen !== visibleLengthRef.current && shouldCommitFrame) {
          visibleLengthRef.current = nextLen;
          lastCommitTimeRef.current = nowTick;
          advanceStreamingWatermark(activeWatermarkKey, nextLen);
          setDisplayedText(fastSafeSlice(target, nextLen));
        }

        if (floatLengthRef.current < targetLen || idleFramesRef.current <= 30) {
          rafIdRef.current = requestAnimationFrame(tick);
        } else {
          rafIdRef.current = null;
          lastTickTimeRef.current = 0;
        }
      };

      rafIdRef.current = requestAnimationFrame(tick);
    }
  }, [rawText, isStreaming, watermarkKey]);

  useEffect(() => {
    return () => {
      if (rafIdRef.current != null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, []);

  return isStreaming ? displayedText : rawText;
}
