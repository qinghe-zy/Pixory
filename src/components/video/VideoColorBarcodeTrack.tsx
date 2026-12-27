import { memo } from 'react';
import { StyleSheet, View } from 'react-native';

import type { AbLoopRange } from '../../utils/videoJogWheelMath';

export interface VideoColorBarcodeTrackProps {
  /** 48-slice hex color barcode extracted from the video, or null while loading. */
  colorsHex: readonly string[] | null;
  /** Progress ratio in [0, 1]. */
  progress: number;
  /** Total video duration in seconds. */
  durationSec: number;
  /** Optional A-B loop segment range. */
  abLoop: AbLoopRange | null;
  /** Optional pending A marker timestamp before B is chosen. */
  abPointASec: number | null;
}

/**
 * Movie Color Barcode Scrubber Strip (WP1):
 * Embeds directly behind the existing scrubber hit area, turning the progress track into a
 * miniature "The Colors of Motion" film spectrum with amber A—B loop range calipers.
 */
export const VideoColorBarcodeTrack = memo(function VideoColorBarcodeTrack({
  colorsHex,
  progress,
  durationSec,
  abLoop,
  abPointASec,
}: VideoColorBarcodeTrackProps) {
  const safeProgress = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  const safeDuration = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;

  const hasBarcode = Boolean(colorsHex && colorsHex.length >= 4);
  const loopStartRatio =
    abLoop && safeDuration > 0 ? Math.max(0, Math.min(1, abLoop.startSec / safeDuration)) : null;
  const loopEndRatio =
    abLoop && safeDuration > 0 ? Math.max(0, Math.min(1, abLoop.endSec / safeDuration)) : null;
  const pointARatio =
    !abLoop && abPointASec != null && safeDuration > 0
      ? Math.max(0, Math.min(1, abPointASec / safeDuration))
      : null;

  return (
    <View pointerEvents="none" style={[styles.trackShell, hasBarcode && styles.trackShellBarcode]}>
      {hasBarcode && colorsHex ? (
        <View style={styles.barcodeRow}>
          {colorsHex.map((hex, index) => {
            const sliceRatio = (index + 0.5) / colorsHex.length;
            const isPlayed = sliceRatio <= safeProgress;
            return (
              <View
                key={`bc-${index}`}
                style={[
                  styles.barcodeSlice,
                  {
                    backgroundColor: hex,
                    opacity: isPlayed ? 0.96 : 0.44,
                  },
                ]}
              />
            );
          })}
        </View>
      ) : (
        <View style={[styles.plainFill, { width: `${safeProgress * 100}%` }]} />
      )}

      {/* Dimmed played-edge sheen so knob contrast stays crisp on white frames */}
      {hasBarcode ? (
        <View style={[styles.playedBorderOverlay, { width: `${safeProgress * 100}%` }]} />
      ) : null}

      {/* Amber A-B loop calipers */}
      {loopStartRatio != null && loopEndRatio != null ? (
        <View
          style={[
            styles.abRangeBand,
            {
              left: `${loopStartRatio * 100}%`,
              width: `${Math.max(1.5, (loopEndRatio - loopStartRatio) * 100)}%`,
            },
          ]}
        >
          <View style={styles.abCaliperLeft} />
          <View style={styles.abCaliperRight} />
        </View>
      ) : null}

      {/* Pending A marker pin */}
      {pointARatio != null ? (
        <View style={[styles.abPendingPin, { left: `${pointARatio * 100}%` }]} />
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  trackShell: {
    backgroundColor: 'rgba(255, 255, 255, 0.24)',
    borderRadius: 3,
    height: 4,
    overflow: 'hidden',
    position: 'relative',
    width: '100%',
  },
  trackShellBarcode: {
    backgroundColor: 'rgba(10, 10, 12, 0.72)',
    borderColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    height: 12,
  },
  barcodeRow: {
    flexDirection: 'row',
    height: '100%',
    width: '100%',
  },
  barcodeSlice: {
    flex: 1,
    height: '100%',
  },
  plainFill: {
    backgroundColor: '#FFFFFF',
    borderRadius: 3,
    height: '100%',
  },
  playedBorderOverlay: {
    borderBottomWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.85)',
    bottom: 0,
    left: 0,
    position: 'absolute',
    top: 0,
  },
  abRangeBand: {
    backgroundColor: 'rgba(245, 184, 65, 0.22)',
    borderColor: '#F5B841',
    borderBottomWidth: 1.5,
    borderTopWidth: 1.5,
    bottom: 0,
    position: 'absolute',
    top: 0,
  },
  abCaliperLeft: {
    backgroundColor: '#F5B841',
    bottom: 0,
    left: 0,
    position: 'absolute',
    top: 0,
    width: 2.5,
  },
  abCaliperRight: {
    backgroundColor: '#F5B841',
    bottom: 0,
    position: 'absolute',
    right: 0,
    top: 0,
    width: 2.5,
  },
  abPendingPin: {
    backgroundColor: '#F5B841',
    bottom: 0,
    position: 'absolute',
    top: 0,
    width: 2.5,
  },
});
