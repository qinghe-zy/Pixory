import { useEffect, useRef, useState } from 'react';
import { computeSmoothedVisibleLength } from '../ai/aiStreamingSmoother';
import {
  advanceStreamingWatermark,
  fastSafeSlice,
  resolveInitialStreamingLength,
  setStreamingWatermark,
  shouldPreserveStreamProgress,
} from './streamingWatermarkStore';

/**
 * React hook to smoothly interpolate streaming text across animation frames.
 * - When streaming is inactive, instantly returns the complete raw text.
 * - When streaming is active, smoothly advances displayed text using requestAnimationFrame.
 * - If streaming settles (completed/stopped), instantly catches up in the same frame.
 */
export function useSmoothStreamingText(
  rawText: string,
  isStreaming: boolean,
  watermarkKey?: string,
): string {
  // If streaming is not active, skip all animation overhead completely.
  const [mountInitialLen] = useState(() =>
    resolveInitialStreamingLength(rawText, isStreaming, watermarkKey),
  );
  const [displayedText, setDisplayedText] = useState(() => {
    if (!isStreaming) return rawText;
    return mountInitialLen > 0 ? fastSafeSlice(rawText, mountInitialLen) : '';
  });
  const visibleLengthRef = useRef(mountInitialLen);
  const rafIdRef = useRef<number | null>(null);

  // Keep latest props in refs for the RAF loop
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
      setDisplayedText(isStreaming ? fastSafeSlice(rawText, seededLen) : rawText);
    } else if (!wasStreamingRef.current && isStreaming && !shouldPreserve) {
      visibleLengthRef.current = 0;
      setStreamingWatermark(watermarkKey, 0);
      setDisplayedText('');
    }
    wasStreamingRef.current = isStreaming;

    // If generation stopped, failed, or completed: instantly catch up
    if (!isStreaming) {
      if (rafIdRef.current != null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      visibleLengthRef.current = rawText.length;
      advanceStreamingWatermark(watermarkKey, rawText.length);
      setDisplayedText(rawText);
      return;
    }

    // If rawText was truncated/reset externally
    if (rawText.length < visibleLengthRef.current) {
      visibleLengthRef.current = rawText.length;
      setStreamingWatermark(watermarkKey, rawText.length);
      setDisplayedText(rawText);
    }

    // First-token direct paint: render initial burst immediately on arrival instead of waiting an extra rAF frame
    if (visibleLengthRef.current === 0 && rawText.length > 0) {
      const initialBurst = Math.min(rawText.length, 4);
      visibleLengthRef.current = initialBurst;
      advanceStreamingWatermark(watermarkKey, initialBurst);
      setDisplayedText(fastSafeSlice(rawText, initialBurst));
    }

    // If there is incoming backlog to animate
    if (visibleLengthRef.current < rawText.length && rafIdRef.current == null) {
      const tick = () => {
        const target = rawTextRef.current;
        const streaming = isStreamingRef.current;
        const activeWatermarkKey = watermarkKeyRef.current;

        if (!streaming) {
          visibleLengthRef.current = target.length;
          advanceStreamingWatermark(activeWatermarkKey, target.length);
          setDisplayedText(target);
          rafIdRef.current = null;
          return;
        }

        const currentLen = visibleLengthRef.current;
        const targetLen = target.length;

        if (currentLen >= targetLen) {
          rafIdRef.current = null;
          return;
        }

        const nextLen = computeSmoothedVisibleLength(currentLen, targetLen, true);
        visibleLengthRef.current = nextLen;
        advanceStreamingWatermark(activeWatermarkKey, nextLen);
        setDisplayedText(fastSafeSlice(target, nextLen));

        if (nextLen < targetLen) {
          rafIdRef.current = requestAnimationFrame(tick);
        } else {
          rafIdRef.current = null;
        }
      };

      rafIdRef.current = requestAnimationFrame(tick);
    }
  }, [rawText, isStreaming, watermarkKey]);

  // Clean up animation frame on unmount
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
