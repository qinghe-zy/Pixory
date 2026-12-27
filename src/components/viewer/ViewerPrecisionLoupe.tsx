import { memo } from 'react';
import { StyleSheet, Text, View, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';

import type { PixorySpace } from '../../database';
import { colors, typography } from '../../design/tokens';
import {
  resolveViewerLoupeInnerTransform,
  VIEWER_PIP_LOUPE_SIZE,
} from '../../utils/viewerLoupeMath';
import { SecureImage } from '../SecureImage';

export interface ViewerLoupeEyedropperReadout {
  hex: string;
  pigmentName: string | null;
}

export interface ViewerPrecisionLoupeProps {
  visible: boolean;
  imageUri: string;
  thumbUri?: string | null;
  space: PixorySpace;
  baseW: number;
  baseH: number;
  decodeTargetSize: { width: number; height: number };
  valueFilterStyle?: ViewStyle;
  loupeOpacity: SharedValue<number>;
  loupeLeft: SharedValue<number>;
  loupeTop: SharedValue<number>;
  loupeU: SharedValue<number>;
  loupeV: SharedValue<number>;
  canvasScale: SharedValue<number>;
  mirrorXShared: SharedValue<boolean>;
  magnificationLabel: string;
  eyedropperReadout?: ViewerLoupeEyedropperReadout | null;
}

/**
 * Corner PiP Optical Viewfinder (164dp × 164dp) for ImageViewerScreen:
 * - Full-stage 38% matte dimming layer builds instant foreground/background depth on 9:16 art.
 * - Outer `pipShell` owns positioning & shadow WITHOUT `overflow: 'hidden'` (preserving Android elevation).
 * - Inner `lensClip` owns `overflow: 'hidden'` with ZERO borderWidth/padding so artwork remains
 *   exact 0px centered on `resolveViewerLoupeInnerTransform`.
 * - Dual crisp optical rim (`1.5px` inner dark + `1px` silver-white outer) overlays on top via
 *   `StyleSheet.absoluteFill`, keeping white highlights from swallowing the viewfinder frame.
 */
export const ViewerPrecisionLoupe = memo(function ViewerPrecisionLoupe({
  visible,
  imageUri,
  thumbUri,
  space,
  baseW,
  baseH,
  decodeTargetSize,
  valueFilterStyle,
  loupeOpacity,
  loupeLeft,
  loupeTop,
  loupeU,
  loupeV,
  canvasScale,
  mirrorXShared,
  magnificationLabel,
  eyedropperReadout,
}: ViewerPrecisionLoupeProps) {
  const scrimAnimStyle = useAnimatedStyle(() => ({
    opacity: loupeOpacity.value,
  }));

  const shellAnimStyle = useAnimatedStyle(() => ({
    opacity: loupeOpacity.value,
    transform: [
      { translateX: loupeLeft.value },
      { translateY: loupeTop.value },
      { scale: 0.96 + loupeOpacity.value * 0.04 },
    ],
  }));

  const innerImageAnimStyle = useAnimatedStyle(() => {
    const tf = resolveViewerLoupeInnerTransform(
      loupeU.value,
      loupeV.value,
      baseW,
      baseH,
      canvasScale.value,
      mirrorXShared.value,
    );
    return {
      transform: [
        { translateX: tf.innerTranslateX },
        { translateY: tf.innerTranslateY },
        { scaleX: tf.scaleX },
        { scaleY: tf.scaleY },
      ],
    };
  });

  if (!visible || !imageUri) {
    return null;
  }

  return (
    <View pointerEvents="none" style={styles.stageOverlay}>
      {/* Background matte dimming backdrop */}
      <Animated.View pointerEvents="none" style={[styles.dimScrim, scrimAnimStyle]} />

      {/* Outer PiP shell: positioning + shadow ONLY (zero overflow:hidden so Android elevation renders) */}
      <Animated.View pointerEvents="none" style={[styles.pipShell, shellAnimStyle]}>
        {/* Inner clip: zero borderWidth/padding so artwork center aligns 0px with transform origin */}
        <View style={styles.lensClip}>
          <Animated.View
            style={[styles.innerStage, { width: baseW, height: baseH }, innerImageAnimStyle]}
          >
            <View style={[styles.fullSize, valueFilterStyle]}>
              <SecureImage
                allowDownscaling
                contentFit="contain"
                decodeTargetSize={decodeTargetSize}
                placeholder={thumbUri ? { uri: thumbUri } : undefined}
                space={space}
                style={styles.fullSize}
                transition={0}
                uri={imageUri}
              />
            </View>
          </Animated.View>

          {/* Subtle 10px archival optical center crosshair */}
          <View style={styles.reticleH} />
          <View style={styles.reticleV} />

          {/* Minimal corner monospace magnification readout */}
          <View style={styles.magTag}>
            <Text style={styles.magText}>{magnificationLabel}</Text>
          </View>

          {eyedropperReadout ? (
            <View style={styles.eyedropperTag}>
              <View style={[styles.eyedropperDot, { backgroundColor: eyedropperReadout.hex }]} />
              <Text style={styles.eyedropperHex}>{eyedropperReadout.hex}</Text>
              {eyedropperReadout.pigmentName ? (
                <Text style={styles.eyedropperName}>{eyedropperReadout.pigmentName}</Text>
              ) : null}
            </View>
          ) : null}

          {/* Overlay frames stacked above artwork to guarantee highlight legibility with 0px offset */}
          <View pointerEvents="none" style={styles.innerDarkRim} />
          <View pointerEvents="none" style={styles.outerSilverRim} />
        </View>
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  stageOverlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 20,
  },
  dimScrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.38)',
  },
  pipShell: {
    borderRadius: 2,
    elevation: 10,
    height: VIEWER_PIP_LOUPE_SIZE,
    left: 0,
    position: 'absolute',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.48,
    shadowRadius: 14,
    top: 0,
    width: VIEWER_PIP_LOUPE_SIZE,
  },
  lensClip: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    backgroundColor: '#08090B',
    borderRadius: 2,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  innerStage: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  fullSize: {
    height: '100%',
    width: '100%',
  },
  reticleH: {
    backgroundColor: 'rgba(255, 255, 255, 0.64)',
    height: StyleSheet.hairlineWidth,
    position: 'absolute',
    width: 10,
  },
  reticleV: {
    backgroundColor: 'rgba(255, 255, 255, 0.64)',
    height: 10,
    position: 'absolute',
    width: StyleSheet.hairlineWidth,
  },
  magTag: {
    backgroundColor: 'rgba(8, 9, 11, 0.72)',
    borderRadius: 2,
    bottom: 5,
    paddingHorizontal: 5,
    paddingVertical: 1,
    position: 'absolute',
    right: 6,
  },
  magText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.mono,
    fontSize: 9.5,
    fontVariant: ['tabular-nums'],
    fontWeight: '600',
    letterSpacing: 0.3,
  },
  eyedropperTag: {
    alignItems: 'center',
    backgroundColor: 'rgba(8, 9, 11, 0.86)',
    borderColor: 'rgba(255, 255, 255, 0.2)',
    borderRadius: 3,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 4,
    left: 5,
    paddingHorizontal: 5,
    paddingVertical: 2,
    position: 'absolute',
    top: 5,
  },
  eyedropperDot: {
    borderColor: 'rgba(255, 255, 255, 0.45)',
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    height: 8,
    width: 8,
  },
  eyedropperHex: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.mono,
    fontSize: 9,
    fontVariant: ['tabular-nums'],
    fontWeight: '600',
  },
  eyedropperName: {
    color: 'rgba(244, 244, 242, 0.72)',
    fontFamily: typography.family.base,
    fontSize: 9,
  },
  innerDarkRim: {
    position: 'absolute',
    top: 1,
    left: 1,
    right: 1,
    bottom: 1,
    borderColor: 'rgba(8, 9, 11, 0.82)',
    borderRadius: 1,
    borderWidth: 1.5,
  },
  outerSilverRim: {
    ...StyleSheet.absoluteFillObject,
    borderColor: 'rgba(255, 255, 255, 0.88)',
    borderRadius: 2,
    borderWidth: 1,
  },
});
