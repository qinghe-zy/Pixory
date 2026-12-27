import { Image } from 'expo-image';
import type { VideoThumbnail } from 'expo-video';
import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { typography } from '../../design/tokens';
import { formatDuration } from '../../utils/formatters';

export interface VideoTileScrubOverlayProps {
  visible: boolean;
  frame: VideoThumbnail | null;
  progressRatio: number;
  timestampMs: number;
  durationMs: number;
}

/**
 * Lightweight Scrub-on-Tile HUD (WP2):
 * Renders instantaneous zero-transition VideoThumbnail frames over the video tile plus a 2dp
 * fluorescent progress rail and crisp tabular mono timestamp pill.
 */
export const VideoTileScrubOverlay = memo(function VideoTileScrubOverlay({
  visible,
  frame,
  progressRatio,
  timestampMs,
  durationMs,
}: VideoTileScrubOverlayProps) {
  if (!visible) {
    return null;
  }

  const clamped = Math.max(0, Math.min(1, Number.isFinite(progressRatio) ? progressRatio : 0));

  return (
    <View pointerEvents="none" style={styles.root}>
      {frame ? (
        <Image
          contentFit="cover"
          source={frame}
          style={StyleSheet.absoluteFill}
          transition={0}
        />
      ) : null}

      {/* Top 2dp hairline fluorescent scrub track */}
      <View style={styles.railBg}>
        <View style={[styles.railFill, { width: `${clamped * 100}%` }]} />
      </View>

      {/* Crisp bottom-left timestamp pill */}
      <View style={styles.timePill}>
        <Text style={styles.timePillText}>
          {`${formatDuration(timestampMs)} / ${formatDuration(durationMs)}`}
        </Text>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(10, 10, 12, 0.16)',
    zIndex: 6,
  },
  railBg: {
    backgroundColor: 'rgba(255, 255, 255, 0.28)',
    height: 2,
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  railFill: {
    backgroundColor: '#F5B841',
    height: '100%',
  },
  timePill: {
    backgroundColor: 'rgba(10, 10, 12, 0.82)',
    borderColor: 'rgba(255, 255, 255, 0.18)',
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    bottom: 6,
    left: 6,
    paddingHorizontal: 5,
    paddingVertical: 2,
    position: 'absolute',
  },
  timePillText: {
    color: '#F4F4F2',
    fontFamily: typography.family.mono,
    fontSize: 9.5,
    fontVariant: ['tabular-nums'],
  },
});
