import { useCallback, useEffect, useRef, useState } from 'react';
import type { VideoPlayer } from 'expo-video';

import type { ImageDetailRecord, PixorySpace } from '../database';
import { registerPersonalSessionCleanup } from '../services/personalSessionCleanup';
import { loadOrExtractVideoColorBarcode } from '../services/videoColorBarcodeService';
import {
  captureVideoStillToIp,
  cleanupStoryboardSamples,
  extractStoryboardFrames,
  type StoryboardFrameSample,
} from '../services/videoFrameCaptureService';
import {
  normalizeAbLoopRange,
  shouldWrapAbLoop,
  type AbLoopRange,
} from '../utils/videoJogWheelMath';

export interface UseVideoLabControllerOptions {
  player: VideoPlayer;
  video: ImageDetailRecord | null;
  space: PixorySpace;
  durationSec: number;
  currentTimeRef: { current: number };
  externalSourceActive: boolean;
  onSeekToTime: (timeSec: number) => void;
  onSeekPreviewFrame?: (timeSec: number) => void;
  onSeekPausedFrame?: (timeSec: number) => void;
  onPlayPlayer?: () => void;
  onPausePlayer: () => void;
  onToast: (message: string) => void;
  onKeepControlsAlive: () => void;
}

/**
 * Encapsulates WP1 Cinema Jog-Wheel & Frame Studio state outside VideoPlayerScreen
 * so the 4,000-line player screen only adds thin wiring.
 */
export function useVideoLabController({
  player,
  video,
  space,
  durationSec,
  currentTimeRef,
  externalSourceActive,
  onSeekToTime,
  onSeekPreviewFrame,
  onSeekPausedFrame,
  onPlayPlayer,
  onPausePlayer,
  onToast,
  onKeepControlsAlive,
}: UseVideoLabControllerOptions) {
  const [jogDeckVisible, setJogDeckVisible] = useState(false);
  const [opticalEnabled, setOpticalEnabled] = useState(false);
  const [abPointASec, setAbPointASec] = useState<number | null>(null);
  const [abLoop, setAbLoop] = useState<AbLoopRange | null>(null);
  const [barcodeColors, setBarcodeColors] = useState<string[] | null>(null);
  const [isCapturingStill, setIsCapturingStill] = useState(false);
  const [storyboardVisible, setStoryboardVisible] = useState(false);
  const [storyboardCount, setStoryboardCount] = useState<9 | 12>(9);
  const [storyboardSamples, setStoryboardSamples] = useState<StoryboardFrameSample[]>([]);
  const [isExtractingStoryboard, setIsExtractingStoryboard] = useState(false);

  const storyboardSamplesRef = useRef<StoryboardFrameSample[]>([]);
  storyboardSamplesRef.current = storyboardSamples;
  const storyboardReqSeqRef = useRef(0);
  const isMountedRef = useRef(true);
  const abLoopRef = useRef<AbLoopRange | null>(abLoop);
  abLoopRef.current = abLoop;
  const lastAbWrapAtRef = useRef(0);
  const lastActiveVideoKeyRef = useRef<string | null>(null);

  const purgeStoryboardArtifacts = useCallback(() => {
    storyboardReqSeqRef.current += 1;
    setStoryboardVisible(false);
    setIsExtractingStoryboard(false);
    const oldSamples = storyboardSamplesRef.current;
    storyboardSamplesRef.current = [];
    setStoryboardSamples([]);
    if (oldSamples.length > 0) {
      void cleanupStoryboardSamples(oldSamples);
    }
  }, []);

  // Reset ephemeral loop/deck/storyboard state when switching videos or spaces.
  useEffect(() => {
    const nextKey = `${space}:${video?.id ?? 'none'}`;
    if (lastActiveVideoKeyRef.current !== nextKey) {
      lastActiveVideoKeyRef.current = nextKey;
      setAbPointASec(null);
      setAbLoop(null);
      setOpticalEnabled(false);
      setBarcodeColors(null);
      purgeStoryboardArtifacts();
    }
  }, [purgeStoryboardArtifacts, space, video?.id]);

  // Register Personal-space lock/cleanup handler so storyboard JPEGs never survive lock.
  useEffect(() => {
    if (space !== 'personal') {
      return;
    }
    return registerPersonalSessionCleanup('videoLabStoryboardSamples', () => {
      purgeStoryboardArtifacts();
    });
  }, [purgeStoryboardArtifacts, space]);

  // Lazily load or extract the 48-slice movie color barcode in the background.
  useEffect(() => {
    if (externalSourceActive || !video?.id || !video.originalFileUri) {
      setBarcodeColors(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void loadOrExtractVideoColorBarcode({
        assetId: video.id,
        videoUri: video.originalFileUri,
        durationMs: video.durationMs ?? (durationSec > 0 ? Math.round(durationSec * 1000) : null),
        persistedBarcodeJson: video.videoBarcodeJson,
        space,
      })
        .then((hexes) => {
          if (!cancelled) {
            setBarcodeColors(hexes);
          }
        })
        .catch(() => undefined);
    }, 650);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [durationSec, externalSourceActive, space, video?.durationMs, video?.id, video?.originalFileUri, video?.videoBarcodeJson]);

  // Always clean up temp storyboard frames on unmount and cancel inflight extractions.
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      storyboardReqSeqRef.current += 1;
      if (storyboardSamplesRef.current.length > 0) {
        void cleanupStoryboardSamples(storyboardSamplesRef.current);
      }
    };
  }, []);

  const handleTimeUpdateForAbLoop = useCallback(
    (timeSec: number): boolean => {
      const range = abLoopRef.current;
      if (!range || !shouldWrapAbLoop(timeSec, range)) {
        return false;
      }
      const now = Date.now();
      if (now - lastAbWrapAtRef.current < 180) {
        return true;
      }
      lastAbWrapAtRef.current = now;
      onSeekToTime(range.startSec);
      return true;
    },
    [onSeekToTime],
  );

  const handlePlayToEndForAbLoop = useCallback((): boolean => {
    const range = abLoopRef.current;
    if (!range) {
      return false;
    }
    lastAbWrapAtRef.current = Date.now();
    onSeekToTime(range.startSec);
    onPlayPlayer?.();
    return true;
  }, [onPlayPlayer, onSeekToTime]);

  const handleSetAbPointA = useCallback(() => {
    setAbPointASec(Math.max(0, currentTimeRef.current));
    setAbLoop(null);
    onToast('已标记 A 点，播放到目标处再点「定 B 点」');
    onKeepControlsAlive();
  }, [currentTimeRef, onKeepControlsAlive, onToast]);

  const handleSetAbPointB = useCallback(() => {
    const normalized = normalizeAbLoopRange(abPointASec, currentTimeRef.current, durationSec);
    if (!normalized) {
      onToast('无法建立 A—B 循环区间');
      return;
    }
    setAbLoop(normalized);
    setAbPointASec(null);
    onSeekToTime(normalized.startSec);
    onToast('已开启 A—B 片段无缝循环');
    onKeepControlsAlive();
  }, [abPointASec, currentTimeRef, durationSec, onKeepControlsAlive, onSeekToTime, onToast]);

  const handleClearAbLoop = useCallback(() => {
    setAbLoop(null);
    setAbPointASec(null);
    onToast('已关闭 A—B 循环');
    onKeepControlsAlive();
  }, [onKeepControlsAlive, onToast]);

  const handlePreviewSeekFrame = useCallback(
    (targetTimeSec: number) => {
      onPausePlayer();
      (onSeekPreviewFrame ?? onSeekPausedFrame ?? onSeekToTime)(targetTimeSec);
      onKeepControlsAlive();
    },
    [onKeepControlsAlive, onPausePlayer, onSeekPausedFrame, onSeekPreviewFrame, onSeekToTime],
  );

  const handleSeekFrame = useCallback(
    (targetTimeSec: number) => {
      onPausePlayer();
      (onSeekPausedFrame ?? onSeekToTime)(targetTimeSec);
      onKeepControlsAlive();
    },
    [onKeepControlsAlive, onPausePlayer, onSeekPausedFrame, onSeekToTime],
  );

  const handleCaptureStill = useCallback(async () => {
    if (externalSourceActive || !video || isCapturingStill) {
      if (externalSourceActive) {
        onToast('外部视频暂不支持直接定格入库');
      }
      return;
    }
    setIsCapturingStill(true);
    try {
      onPausePlayer();
      await captureVideoStillToIp({
        player,
        videoAsset: video,
        timestampMs: Math.round(currentTimeRef.current * 1000),
        space,
      });
      onToast('已无损定格当前帧并关联回跳时间戳');
    } catch {
      onToast('定格抽帧失败，请重试');
    } finally {
      setIsCapturingStill(false);
    }
  }, [currentTimeRef, externalSourceActive, isCapturingStill, onPausePlayer, onToast, player, space, video]);

  const runStoryboardExtraction = useCallback(
    async (count: 9 | 12) => {
      if (externalSourceActive || !video || durationSec <= 0 || isExtractingStoryboard) {
        if (externalSourceActive) {
          onToast('外部视频暂不支持生成分镜表');
        }
        return;
      }
      const reqSeq = ++storyboardReqSeqRef.current;
      setIsExtractingStoryboard(true);
      onPausePlayer();
      try {
        const nextSamples = await extractStoryboardFrames({
          player,
          durationSec,
          count,
        });
        if (!isMountedRef.current || storyboardReqSeqRef.current !== reqSeq) {
          if (nextSamples.length > 0) {
            void cleanupStoryboardSamples(nextSamples);
          }
          return;
        }
        const previous = storyboardSamplesRef.current;
        if (previous.length > 0) {
          void cleanupStoryboardSamples(previous);
        }
        if (nextSamples.length === 0) {
          onToast('未能提取分镜帧，请重试');
          return;
        }
        setStoryboardCount(count);
        setStoryboardSamples(nextSamples);
        setStoryboardVisible(true);
      } catch {
        if (isMountedRef.current && storyboardReqSeqRef.current === reqSeq) {
          onToast('提取分镜帧失败，请重试');
        }
      } finally {
        if (isMountedRef.current && storyboardReqSeqRef.current === reqSeq) {
          setIsExtractingStoryboard(false);
        }
      }
    },
    [durationSec, externalSourceActive, isExtractingStoryboard, onPausePlayer, onToast, player, video],
  );

  const handleOpenStoryboard = useCallback(() => {
    void runStoryboardExtraction(storyboardCount);
  }, [runStoryboardExtraction, storyboardCount]);

  const handleChangeStoryboardCount = useCallback(
    (nextCount: 9 | 12) => {
      if (isExtractingStoryboard) {
        return;
      }
      if (nextCount === storyboardCount && storyboardSamples.length > 0) {
        return;
      }
      void runStoryboardExtraction(nextCount);
    },
    [isExtractingStoryboard, runStoryboardExtraction, storyboardCount, storyboardSamples.length],
  );

  const handleCloseStoryboard = useCallback(() => {
    purgeStoryboardArtifacts();
  }, [purgeStoryboardArtifacts]);

  return {
    jogDeckVisible,
    setJogDeckVisible,
    opticalEnabled,
    setOpticalEnabled,
    abPointASec,
    abLoop,
    abLoopRef,
    barcodeColors,
    isCapturingStill,
    storyboardVisible,
    storyboardCount,
    storyboardSamples,
    isExtractingStoryboard,
    handleTimeUpdateForAbLoop,
    handlePlayToEndForAbLoop,
    handleSetAbPointA,
    handleSetAbPointB,
    handleClearAbLoop,
    handlePreviewSeekFrame,
    handleSeekFrame,
    handleCaptureStill,
    handleOpenStoryboard,
    handleChangeStoryboardCount,
    handleCloseStoryboard,
    purgeStoryboardArtifacts,
  };
}
