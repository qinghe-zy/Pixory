import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { VideoView, type VideoPlayer } from 'expo-video';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, typography } from '../../design/tokens';
import {
  buildOpticalCanvasTransform,
  cycleSpiralOrientation,
  type CompositionGridMode,
  type SpiralOrientation,
} from '../../utils/opticalInspector';
import { ViewerCompositionOverlay } from '../viewer/ViewerCompositionOverlay';

const GRID_OPTIONS: ReadonlyArray<{ mode: CompositionGridMode; label: string }> = [
  { mode: 'off', label: '无' },
  { mode: 'thirds', label: '3×3' },
  { mode: 'golden-spiral', label: 'Φ 螺旋' },
  { mode: 'diagonals', label: '对角' },
  { mode: 'cinema-235', label: '2.35:1' },
];

export interface VideoOpticalStageProps {
  player: VideoPlayer;
  width: number;
  height: number;
  contentFit: 'contain' | 'cover';
  disabled?: boolean;
  onFirstFrameRender?: () => void;
  onSingleTap?: () => void;
  onClose: () => void;
}

/**
 * Dedicated `surfaceType="textureView"` Video Optical Stage (WP1):
 * Mounted exclusively while Video Optical mode is active so `VideoView.surfaceType` is NEVER
 * mutated in place (per expo-video Android contract). Supports 1x-4x pinch zoom, panning,
 * horizontal mirror flip (`FLIP-H`), and pure-geometry composition grids.
 */
export const VideoOpticalStage = memo(function VideoOpticalStage({
  player,
  width,
  height,
  contentFit,
  disabled = false,
  onFirstFrameRender,
  onSingleTap,
  onClose,
}: VideoOpticalStageProps) {
  const insets = useSafeAreaInsets();
  const [mirrorX, setMirrorX] = useState(false);
  const [gridMode, setGridMode] = useState<CompositionGridMode>('off');
  const [spiralOrientation, setSpiralOrientation] = useState<SpiralOrientation>(0);

  const scaleSV = useSharedValue(1);
  const savedScaleSV = useSharedValue(1);
  const txSV = useSharedValue(0);
  const tySV = useSharedValue(0);
  const savedTxSV = useSharedValue(0);
  const savedTySV = useSharedValue(0);
  const mirrorXShared = useSharedValue(mirrorX);
  const onSingleTapRef = useRef(onSingleTap);
  onSingleTapRef.current = onSingleTap;

  const fireSingleTapJS = useCallback(() => {
    onSingleTapRef.current?.();
  }, []);

  useEffect(() => {
    mirrorXShared.value = mirrorX;
  }, [mirrorX, mirrorXShared]);

  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);

  const pinchGesture = useMemo(
    () =>
      Gesture.Pinch()
        .enabled(!disabled)
        .onStart(() => {
          'worklet';
          savedScaleSV.value = scaleSV.value;
        })
        .onUpdate((e) => {
          'worklet';
          const nextScale = Math.max(1, Math.min(4, savedScaleSV.value * e.scale));
          scaleSV.value = nextScale;
          const maxX = ((nextScale - 1) * safeW) / 2;
          const maxY = ((nextScale - 1) * safeH) / 2;
          txSV.value = Math.max(-maxX, Math.min(maxX, txSV.value));
          tySV.value = Math.max(-maxY, Math.min(maxY, tySV.value));
        })
        .onEnd(() => {
          'worklet';
          if (scaleSV.value < 1.04) {
            scaleSV.value = withSpring(1);
            txSV.value = withSpring(0);
            tySV.value = withSpring(0);
          }
        }),
    [disabled, safeH, safeW, savedScaleSV, scaleSV, txSV, tySV],
  );

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!disabled)
        .onStart(() => {
          'worklet';
          savedTxSV.value = txSV.value;
          savedTySV.value = tySV.value;
        })
        .onUpdate((e) => {
          'worklet';
          if (scaleSV.value <= 1.01) return;
          const maxX = ((scaleSV.value - 1) * safeW) / 2;
          const maxY = ((scaleSV.value - 1) * safeH) / 2;
          txSV.value = Math.max(-maxX, Math.min(maxX, savedTxSV.value + e.translationX));
          tySV.value = Math.max(-maxY, Math.min(maxY, savedTySV.value + e.translationY));
        }),
    [disabled, safeH, safeW, savedTxSV, savedTySV, scaleSV, txSV, tySV],
  );

  const doubleTapGesture = useMemo(
    () =>
      Gesture.Tap()
        .enabled(!disabled)
        .numberOfTaps(2)
        .onEnd(() => {
          'worklet';
          if (scaleSV.value > 1.08) {
            scaleSV.value = withSpring(1);
            txSV.value = withSpring(0);
            tySV.value = withSpring(0);
          } else {
            scaleSV.value = withSpring(2.2);
          }
        }),
    [disabled, scaleSV, txSV, tySV],
  );

  const singleTapGesture = useMemo(
    () =>
      Gesture.Tap()
        .numberOfTaps(1)
        .maxDistance(10)
        .onEnd((_e, success) => {
          'worklet';
          if (success) {
            runOnJS(fireSingleTapJS)();
          }
        }),
    [fireSingleTapJS],
  );

  const composedGesture = useMemo(
    () =>
      Gesture.Race(
        Gesture.Exclusive(doubleTapGesture, singleTapGesture),
        Gesture.Simultaneous(pinchGesture, panGesture),
      ),
    [doubleTapGesture, panGesture, pinchGesture, singleTapGesture],
  );

  const mediaTransformStyle = useAnimatedStyle(() => ({
    transform: buildOpticalCanvasTransform(
      txSV.value,
      tySV.value,
      scaleSV.value,
      mirrorXShared.value,
    ),
  }));

  return (
    <View style={styles.root}>
      <GestureDetector gesture={composedGesture}>
        <View style={styles.stageViewport}>
          <Animated.View style={[styles.stageInner, { width: safeW, height: safeH }, mediaTransformStyle]}>
            <VideoView
              contentFit={contentFit}
              key="optical-texture"
              nativeControls={false}
              onFirstFrameRender={onFirstFrameRender}
              player={player}
              style={StyleSheet.absoluteFill}
              surfaceType="textureView"
              useExoShutter={false}
            />
            <ViewerCompositionOverlay
              height={safeH}
              mode={gridMode}
              spiralOrientation={spiralOrientation}
              width={safeW}
            />
          </Animated.View>
        </View>
      </GestureDetector>

      {/* Top compact optical strip positioned cleanly below VideoPlayerScreen topBar */}
      {!disabled ? (
      <View
        pointerEvents="box-none"
        style={[styles.opticalBarWrap, { top: Math.max(64, insets.top + 60) }]}
      >
        <View style={styles.opticalBar}>
          <Text style={styles.badgeMono}>OPTICAL</Text>
          <View style={styles.divider} />
          {GRID_OPTIONS.map((opt) => {
            const active = gridMode === opt.mode;
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                key={opt.mode}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setGridMode(opt.mode);
                }}
                style={[styles.barBtn, active && styles.barBtnActive]}
              >
                <Text style={[styles.barBtnText, active && styles.barBtnTextActive]}>
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
          {gridMode === 'golden-spiral' ? (
            <Pressable
              accessibilityLabel="旋转黄金螺旋象限"
              accessibilityRole="button"
              onPress={() => setSpiralOrientation((prev) => cycleSpiralOrientation(prev))}
              style={styles.iconBtn}
            >
              <Ionicons color={colors.gallery.darkroomInk} name="refresh-outline" size={14} />
            </Pressable>
          ) : null}
          <View style={styles.divider} />
          <Pressable
            accessibilityLabel={mirrorX ? '关闭镜像' : '开启镜像'}
            accessibilityRole="button"
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              setMirrorX((v) => !v);
            }}
            style={[styles.barBtn, mirrorX && styles.barBtnActive]}
          >
            <Text style={[styles.barBtnText, mirrorX && styles.barBtnTextActive]}>
              FLIP-H
            </Text>
          </Pressable>
          <Pressable
            accessibilityLabel="退出视频光学模式"
            accessibilityRole="button"
            onPress={onClose}
            style={styles.iconBtn}
          >
            <Ionicons color={colors.gallery.darkroomInk} name="close" size={15} />
          </Pressable>
        </View>
      </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#000000',
    zIndex: 8,
  },
  stageViewport: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  stageInner: {
    overflow: 'hidden',
    position: 'relative',
  },
  opticalBarWrap: {
    alignItems: 'center',
    left: 12,
    position: 'absolute',
    right: 12,
    top: 56,
    zIndex: 12,
  },
  opticalBar: {
    alignItems: 'center',
    backgroundColor: 'rgba(14, 15, 18, 0.92)',
    borderColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  badgeMono: {
    color: '#F5B841',
    fontFamily: typography.family.mono,
    fontSize: 9.5,
    letterSpacing: 0.6,
  },
  divider: {
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    height: 14,
    marginHorizontal: 2,
    width: StyleSheet.hairlineWidth,
  },
  barBtn: {
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 7,
    paddingVertical: 4,
  },
  barBtnActive: {
    backgroundColor: colors.gallery.darkroomInk,
    borderColor: colors.gallery.darkroomInk,
  },
  barBtnText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.mono,
    fontSize: 10,
  },
  barBtnTextActive: {
    color: '#101012',
    fontWeight: '600',
  },
  iconBtn: {
    alignItems: 'center',
    height: 24,
    justifyContent: 'center',
    width: 24,
  },
});
