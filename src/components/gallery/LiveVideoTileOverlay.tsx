import { VideoView, useVideoPlayer } from 'expo-video';
import { memo, useCallback, useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

export interface LiveVideoTileOverlayProps {
  videoUri: string;
  active: boolean;
}

/**
 * Muted looping ambient video overlay mounted strictly inside the top <= 2 visible video tiles (WP2).
 *
 * Key Android stability invariants:
 * - ALWAYS uses `surfaceType="textureView"` so FlatList/FlashList clipping, borderRadius, and
 *   scrolling never tear or punch black holes.
 * - Keeps `opacity: 0` until `onFirstFrameRender` fires, eliminating black flicker over static covers.
 */
export const LiveVideoTileOverlay = memo(function LiveVideoTileOverlay({
  videoUri,
  active,
}: LiveVideoTileOverlayProps) {
  const opacitySV = useSharedValue(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const player = useVideoPlayer(active ? { uri: videoUri } : null, (instance) => {
    instance.muted = true;
    instance.volume = 0;
    instance.loop = true;
    instance.keepScreenOnWhilePlaying = false;
    if (active) {
      try {
        instance.play();
      } catch {
        // Ignore playback races during rapid mount/unmount
      }
    }
  });

  useEffect(() => {
    if (!active) {
      opacitySV.value = 0;
      try {
        player.pause();
      } catch {
        // Ignore
      }
    }
  }, [active, opacitySV, player]);

  const handleFirstFrame = useCallback(() => {
    if (!mountedRef.current) return;
    opacitySV.value = withTiming(1, { duration: 180 });
  }, [opacitySV]);

  const animStyle = useAnimatedStyle(() => ({
    opacity: opacitySV.value,
  }));

  if (!active || !videoUri) {
    return null;
  }

  return (
    <Animated.View pointerEvents="none" style={[styles.container, animStyle]}>
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <VideoView
          allowsPictureInPicture={false}
          contentFit="cover"
          nativeControls={false}
          onFirstFrameRender={handleFirstFrame}
          player={player}
          startsPictureInPictureAutomatically={false}
          style={StyleSheet.absoluteFill}
          surfaceType="textureView"
          useExoShutter={false}
        />
      </View>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  container: {
    ...StyleSheet.absoluteFillObject,
    overflow: 'hidden',
  },
});
