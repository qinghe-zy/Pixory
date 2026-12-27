import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  FlatList,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  ToastAndroid,
  useWindowDimensions,
  View,
  type ListRenderItemInfo,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { PixorySpace } from '../../database';
import { colors, metrics, radius, spacing, typography } from '../../design/tokens';
import { saveImageToSystemAlbum } from '../../services/mediaLibraryService';
import type { ChatGalleryImageItem } from '../../utils/chatImageGallery';
import { InWindowModal as Modal } from '../InWindowModal';
import { SecureImage } from '../SecureImage';

const MIN_SCALE = 1;
const MAX_SCALE = 4;
const DOUBLE_TAP_SCALE = 2.5;
const ZOOM_EPSILON = 1.02;

export interface ChatImageGalleryModalProps {
  visible: boolean;
  images?: ReadonlyArray<ChatGalleryImageItem>;
  initialIndex?: number;
  imageUri?: string | null;
  space?: PixorySpace;
  onCropImage?: (item: ChatGalleryImageItem) => void;
  onClose: () => void;
}

interface ChatImageSlideProps {
  uri: string;
  space: PixorySpace;
  width: number;
  height: number;
  isActive: boolean;
  dismissProgress: SharedValue<number>;
  onZoomChange: (zoomed: boolean) => void;
  onDismiss: () => void;
}

const ChatImageSlide = memo(function ChatImageSlide({
  uri,
  space,
  width,
  height,
  isActive,
  dismissProgress,
  onZoomChange,
  onDismiss,
}: ChatImageSlideProps) {
  const scale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const savedScale = useSharedValue(1);
  const savedTranslateX = useSharedValue(0);
  const savedTranslateY = useSharedValue(0);
  const pinchFocalX = useSharedValue(0);
  const pinchFocalY = useSharedValue(0);
  const touchStartX = useSharedValue(0);
  const touchStartY = useSharedValue(0);
  const panMode = useSharedValue<'none' | 'pan' | 'dismiss'>('none');
  const isPinching = useSharedValue(false);
  const dismissY = useSharedValue(0);

  useEffect(() => {
    if (!isActive) {
      cancelAnimation(scale);
      cancelAnimation(translateX);
      cancelAnimation(translateY);
      cancelAnimation(dismissY);
      scale.value = 1;
      translateX.value = 0;
      translateY.value = 0;
      savedScale.value = 1;
      savedTranslateX.value = 0;
      savedTranslateY.value = 0;
      dismissY.value = 0;
      panMode.value = 'none';
      isPinching.value = false;
    }
  }, [
    dismissY,
    isActive,
    isPinching,
    panMode,
    savedScale,
    savedTranslateX,
    savedTranslateY,
    scale,
    translateX,
    translateY,
  ]);

  const gesture = useMemo(() => {
    const safeW = Math.max(1, width);
    const safeH = Math.max(1, height);

    const clampPan = (nextScale: number, tx: number, ty: number) => {
      'worklet';
      const contentH = Math.round(safeH * 0.82);
      const maxX = Math.max(0, (safeW * nextScale - safeW) / 2);
      const maxY = Math.max(0, (contentH * nextScale - safeH) / 2);
      return {
        clampedX: Math.max(-maxX, Math.min(maxX, tx)),
        clampedY: Math.max(-maxY, Math.min(maxY, ty)),
      };
    };

    const pinch = Gesture.Pinch()
      .enabled(isActive)
      .onTouchesDown((e) => {
        'worklet';
        if (e.numberOfTouches >= 2) {
          isPinching.value = true;
          runOnJS(onZoomChange)(true);
        }
      })
      .onStart((e) => {
        'worklet';
        cancelAnimation(scale);
        cancelAnimation(translateX);
        cancelAnimation(translateY);
        isPinching.value = true;
        savedScale.value = scale.value;
        savedTranslateX.value = translateX.value;
        savedTranslateY.value = translateY.value;
        pinchFocalX.value = e.focalX - safeW / 2;
        pinchFocalY.value = e.focalY - safeH / 2;
        runOnJS(onZoomChange)(true);
      })
      .onUpdate((e) => {
        'worklet';
        const nextScale = Math.max(0.85, Math.min(MAX_SCALE, savedScale.value * e.scale));
        const ratio = nextScale / Math.max(0.01, savedScale.value);
        const currFocalX = e.focalX - safeW / 2;
        const currFocalY = e.focalY - safeH / 2;
        const rawX = currFocalX - (pinchFocalX.value - savedTranslateX.value) * ratio;
        const rawY = currFocalY - (pinchFocalY.value - savedTranslateY.value) * ratio;
        const { clampedX, clampedY } = clampPan(Math.max(1, nextScale), rawX, rawY);
        scale.value = nextScale;
        translateX.value = clampedX;
        translateY.value = clampedY;
      })
      .onEnd(() => {
        'worklet';
        const finalScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale.value));
        const { clampedX, clampedY } = clampPan(finalScale, translateX.value, translateY.value);
        scale.value = withSpring(finalScale, { damping: 24, stiffness: 280 });
        translateX.value = withSpring(clampedX, { damping: 24, stiffness: 280 });
        translateY.value = withSpring(clampedY, { damping: 24, stiffness: 280 });
        savedScale.value = finalScale;
        savedTranslateX.value = clampedX;
        savedTranslateY.value = clampedY;
        runOnJS(onZoomChange)(finalScale > ZOOM_EPSILON);
      })
      .onFinalize(() => {
        'worklet';
        isPinching.value = false;
        runOnJS(onZoomChange)(scale.value > ZOOM_EPSILON);
      });

    const pan = Gesture.Pan()
      .enabled(isActive)
      .manualActivation(true)
      .onTouchesDown((e, state) => {
        'worklet';
        if (e.numberOfTouches !== 1 || isPinching.value) {
          state.fail();
          return;
        }
        const t = e.allTouches[0];
        if (!t) {
          state.fail();
          return;
        }
        touchStartX.value = t.x;
        touchStartY.value = t.y;
        panMode.value = 'none';
      })
      .onTouchesMove((e, state) => {
        'worklet';
        if (e.numberOfTouches !== 1 || isPinching.value) {
          if (panMode.value !== 'none') {
            state.end();
          } else {
            state.fail();
          }
          return;
        }
        if (panMode.value !== 'none') {
          return;
        }
        const t = e.allTouches[0];
        if (!t) {
          state.fail();
          return;
        }
        const dx = t.x - touchStartX.value;
        const dy = t.y - touchStartY.value;
        const absDx = Math.abs(dx);
        const absDy = Math.abs(dy);

        if (scale.value > ZOOM_EPSILON) {
          if (absDx > 6 || absDy > 6) {
            panMode.value = 'pan';
            state.activate();
          }
          return;
        }

        // Unzoomed horizontal drags belong strictly to FlatList horizontal paging
        if (absDx > 10 && absDx > absDy * 1.15) {
          state.fail();
          return;
        }
        if (dy < -12 && absDy > absDx * 1.15) {
          state.fail();
          return;
        }
        if (dy > 14 && absDy > absDx * 1.25) {
          panMode.value = 'dismiss';
          state.activate();
        }
      })
      .onStart(() => {
        'worklet';
        savedTranslateX.value = translateX.value;
        savedTranslateY.value = translateY.value;
      })
      .onUpdate((e) => {
        'worklet';
        if (panMode.value === 'pan') {
          const { clampedX, clampedY } = clampPan(
            scale.value,
            savedTranslateX.value + e.translationX,
            savedTranslateY.value + e.translationY,
          );
          translateX.value = clampedX;
          translateY.value = clampedY;
        } else if (panMode.value === 'dismiss') {
          const dy = Math.max(0, e.translationY);
          dismissY.value = dy;
          dismissProgress.value = Math.min(1, dy / Math.max(120, safeH * 0.38));
        }
      })
      .onEnd((e) => {
        'worklet';
        if (panMode.value === 'dismiss') {
          panMode.value = 'none';
          if (e.translationY > 110 || (e.translationY > 36 && e.velocityY > 680)) {
            runOnJS(onDismiss)();
          } else {
            dismissY.value = withSpring(0, { damping: 22, stiffness: 260 });
            dismissProgress.value = withSpring(0, { damping: 22, stiffness: 260 });
          }
          return;
        }
        panMode.value = 'none';
      })
      .onFinalize(() => {
        'worklet';
        if (panMode.value === 'dismiss') {
          dismissY.value = withSpring(0, { damping: 22, stiffness: 260 });
          dismissProgress.value = withSpring(0, { damping: 22, stiffness: 260 });
        }
        panMode.value = 'none';
      });

    const doubleTap = Gesture.Tap()
      .enabled(isActive)
      .numberOfTaps(2)
      .maxDelay(260)
      .maxDistance(24)
      .onEnd((e, success) => {
        'worklet';
        if (!success || isPinching.value || e.numberOfPointers > 1) return;
        const nextScale = scale.value > 1.2 ? 1 : DOUBLE_TAP_SCALE;
        let nextX = 0;
        let nextY = 0;
        if (nextScale > 1) {
          const offsetX = e.x - safeW / 2;
          const offsetY = e.y - safeH / 2;
          const ratio = nextScale / Math.max(0.01, scale.value);
          const clamped = clampPan(
            nextScale,
            offsetX - (offsetX - translateX.value) * ratio,
            offsetY - (offsetY - translateY.value) * ratio,
          );
          nextX = clamped.clampedX;
          nextY = clamped.clampedY;
        }
        scale.value = withSpring(nextScale, { damping: 22, stiffness: 260 });
        translateX.value = withSpring(nextX, { damping: 22, stiffness: 260 });
        translateY.value = withSpring(nextY, { damping: 22, stiffness: 260 });
        savedScale.value = nextScale;
        savedTranslateX.value = nextX;
        savedTranslateY.value = nextY;
        runOnJS(onZoomChange)(nextScale > ZOOM_EPSILON);
      });

    return Gesture.Race(Gesture.Simultaneous(pinch, pan), doubleTap);
  }, [
    dismissProgress,
    dismissY,
    height,
    isActive,
    isPinching,
    onDismiss,
    onZoomChange,
    panMode,
    pinchFocalX,
    pinchFocalY,
    savedScale,
    savedTranslateX,
    savedTranslateY,
    scale,
    touchStartX,
    touchStartY,
    translateX,
    translateY,
    width,
  ]);

  const animatedStyle = useAnimatedStyle(() => {
    const dismissScale = interpolate(dismissProgress.value, [0, 1], [1, 0.88], Extrapolation.CLAMP);
    return {
      transform: [
        { translateY: dismissY.value },
        { scale: dismissScale },
        { translateX: translateX.value },
        { translateY: translateY.value },
        { scale: scale.value },
      ],
    };
  });

  return (
    <View style={[styles.slidePage, { width, height }]}>
      <GestureDetector gesture={gesture}>
        <Animated.View collapsable={false} style={[styles.slideStage, animatedStyle]}>
          <SecureImage
            contentFit="contain"
            priority={isActive ? 'high' : 'normal'}
            recyclingKey={`chat-gallery:${uri}`}
            space={space}
            style={{ width, height: Math.round(height * 0.82) }}
            transition={0}
            uri={uri}
          />
        </Animated.View>
      </GestureDetector>
    </View>
  );
});

/**
 * Multi-image horizontal paging modal for IM & AI chat image previews.
 */
export function ChatImageGalleryModal({
  visible,
  images,
  initialIndex = 0,
  imageUri,
  space = 'normal',
  onCropImage,
  onClose,
}: ChatImageGalleryModalProps) {
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const viewportWidth = Math.max(1, Math.round(windowWidth));
  const viewportHeight = Math.max(1, Math.round(windowHeight));

  const resolvedImages = useMemo<ChatGalleryImageItem[]>(() => {
    if (images && images.length > 0) {
      return [...images];
    }
    const fallback = imageUri?.trim();
    if (fallback) {
      return [{ id: `single:${fallback}`, uri: fallback }];
    }
    return [];
  }, [imageUri, images]);

  const clampedInitialIndex = useMemo(() => {
    if (resolvedImages.length === 0) return 0;
    return Math.max(0, Math.min(resolvedImages.length - 1, Math.round(initialIndex)));
  }, [initialIndex, resolvedImages.length]);

  const [currentIndex, setCurrentIndex] = useState(clampedInitialIndex);
  const currentIndexRef = useRef(currentIndex);
  currentIndexRef.current = currentIndex;
  const [isZoomed, setIsZoomed] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const listRef = useRef<FlatList<ChatGalleryImageItem>>(null);
  const dismissProgress = useSharedValue(0);
  const wasVisibleRef = useRef(false);

  useEffect(() => {
    const justOpened = visible && !wasVisibleRef.current;
    wasVisibleRef.current = visible;
    if (justOpened) {
      setCurrentIndex(clampedInitialIndex);
      currentIndexRef.current = clampedInitialIndex;
      setIsZoomed(false);
      dismissProgress.value = 0;
    }
  }, [clampedInitialIndex, dismissProgress, visible]);

  useEffect(() => {
    if (!visible || resolvedImages.length <= 1) return;
    const target = Math.max(0, Math.min(resolvedImages.length - 1, currentIndexRef.current));
    const raf = requestAnimationFrame(() => {
      listRef.current?.scrollToOffset({
        offset: target * viewportWidth,
        animated: false,
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [resolvedImages.length, viewportWidth, visible]);

  const activeItem = resolvedImages[currentIndex] ?? resolvedImages[0] ?? null;
  const activeUri = activeItem?.uri ?? null;

  const syncPageIndexFromOffset = useCallback(
    (offsetX: number) => {
      if (resolvedImages.length <= 1) return;
      const next = Math.round(offsetX / Math.max(1, viewportWidth));
      const clamped = Math.max(0, Math.min(resolvedImages.length - 1, next));
      setCurrentIndex((prev) => (prev === clamped ? prev : clamped));
      setIsZoomed(false);
    },
    [resolvedImages.length, viewportWidth],
  );

  const handleMomentumScrollEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      syncPageIndexFromOffset(e.nativeEvent.contentOffset.x);
    },
    [syncPageIndexFromOffset],
  );

  const handleScrollEndDrag = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const vx = e.nativeEvent.velocity?.x ?? 0;
      if (Math.abs(vx) < 0.05) {
        syncPageIndexFromOffset(e.nativeEvent.contentOffset.x);
      }
    },
    [syncPageIndexFromOffset],
  );

  const executeSave = useCallback(async () => {
    if (!activeUri || isSaving) return;
    setIsSaving(true);
    try {
      await saveImageToSystemAlbum(activeUri);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      if (Platform.OS === 'android') {
        ToastAndroid.show('已保存到系统相册', ToastAndroid.SHORT);
      }
    } catch (err: any) {
      if (Platform.OS === 'android') {
        ToastAndroid.show(err?.message || '保存失败', ToastAndroid.SHORT);
      }
    } finally {
      setIsSaving(false);
    }
  }, [activeUri, isSaving]);

  const handleSaveToAlbum = useCallback(() => {
    if (!activeUri || isSaving) return;
    if (space === 'personal') {
      Alert.alert(
        '私密空间导出提醒',
        '当前处于私密空间，将此图片保存至系统公开相册将允许系统相册和其他应用查看，确定保存吗？',
        [
          { text: '取消', style: 'cancel' },
          { text: '确认保存', onPress: () => void executeSave() },
        ],
      );
    } else {
      void executeSave();
    }
  }, [activeUri, executeSave, isSaving, space]);

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: interpolate(dismissProgress.value, [0, 1], [1, 0.25], Extrapolation.CLAMP),
  }));

  const getItemLayout = useCallback(
    (_: ArrayLike<ChatGalleryImageItem> | null | undefined, index: number) => ({
      length: viewportWidth,
      offset: viewportWidth * index,
      index,
    }),
    [viewportWidth],
  );

  const renderSlide = useCallback(
    ({ item, index }: ListRenderItemInfo<ChatGalleryImageItem>) => (
      <ChatImageSlide
        dismissProgress={dismissProgress}
        height={viewportHeight}
        isActive={index === currentIndex}
        onDismiss={onClose}
        onZoomChange={setIsZoomed}
        space={space}
        uri={item.uri}
        width={viewportWidth}
      />
    ),
    [currentIndex, dismissProgress, onClose, space, viewportHeight, viewportWidth],
  );

  if (!visible || resolvedImages.length === 0) return null;

  const hasMultiple = resolvedImages.length > 1;
  const topOffset = Math.max(insets.top, Platform.OS === 'android' ? 24 : 44) + spacing[2];

  return (
    <Modal
      animationType="fade"
      hardwareAccelerated
      onRequestClose={onClose}
      statusBarTranslucent
      transparent
      visible={visible}
    >
      <View style={styles.container}>
        <Animated.View pointerEvents="none" style={[styles.backdrop, backdropStyle]} />

        <FlatList
          bounces={false}
          data={resolvedImages}
          getItemLayout={getItemLayout}
          horizontal
          initialNumToRender={3}
          initialScrollIndex={clampedInitialIndex}
          key={`chat-gallery-${viewportWidth}`}
          keyExtractor={(item) => item.id}
          maxToRenderPerBatch={2}
          onMomentumScrollEnd={handleMomentumScrollEnd}
          onScrollEndDrag={handleScrollEndDrag}
          onScrollToIndexFailed={({ index }) => {
            listRef.current?.scrollToOffset({
              offset: Math.max(0, index * viewportWidth),
              animated: false,
            });
          }}
          pagingEnabled
          ref={listRef}
          removeClippedSubviews={false}
          renderItem={renderSlide}
          scrollEnabled={!isZoomed && hasMultiple}
          showsHorizontalScrollIndicator={false}
          windowSize={3}
        />

        <View pointerEvents="box-none" style={[styles.topBar, { top: topOffset }]}>
          <Pressable
            accessibilityLabel="关闭图片预览"
            accessibilityRole="button"
            hitSlop={12}
            onPress={onClose}
            style={styles.actionBtn}
          >
            <Ionicons color={colors.text.inverse} name="close" size={22} />
          </Pressable>

          {hasMultiple ? (
            <View pointerEvents="none" style={styles.counterPill}>
              <Text style={styles.counterText}>
                {currentIndex + 1} / {resolvedImages.length}
              </Text>
            </View>
          ) : (
            <View />
          )}

          <View style={styles.topRightActions}>
            {onCropImage && activeItem ? (
              <Pressable
                accessibilityLabel="裁剪当前图片"
                accessibilityRole="button"
                hitSlop={12}
                onPress={() => onCropImage(activeItem)}
                style={styles.actionBtn}
              >
                <Ionicons color={colors.text.inverse} name="crop-outline" size={19} />
                <Text style={styles.saveText}>裁剪</Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityLabel="保存图片到系统相册"
              accessibilityRole="button"
              disabled={isSaving}
              hitSlop={12}
              onPress={handleSaveToAlbum}
              style={[styles.actionBtn, isSaving && styles.btnDisabled]}
            >
              <Ionicons color={colors.text.inverse} name="download-outline" size={20} />
              <Text style={styles.saveText}>{isSaving ? '保存中...' : '保存'}</Text>
            </Pressable>
          </View>
        </View>

        <View
          pointerEvents="none"
          style={[styles.bottomHint, { bottom: Math.max(insets.bottom + spacing[4], spacing[6]) }]}
        >
          <Text style={styles.hintText}>
            {hasMultiple ? '左右滑动切换 · 双击或双指缩放 · 下滑返回' : '双击或双指缩放 · 下滑返回'}
          </Text>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#000000',
  },
  slidePage: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  slideStage: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    width: '100%',
  },
  topBar: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    left: spacing[4],
    position: 'absolute',
    right: spacing[4],
    zIndex: 20,
  },
  topRightActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
  },
  actionBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
    borderRadius: radius.pill,
    flexDirection: 'row',
    justifyContent: 'center',
    minHeight: metrics.minTouchSize - 8,
    minWidth: metrics.minTouchSize - 8,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1.5],
  },
  counterPill: {
    backgroundColor: 'rgba(20, 22, 28, 0.65)',
    borderRadius: radius.pill,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1.5],
  },
  counterText: {
    ...typography.textStyles.caption,
    color: colors.text.inverse,
    fontVariant: ['tabular-nums'],
    fontWeight: '600',
  },
  saveText: {
    ...typography.textStyles.caption,
    color: colors.text.inverse,
    fontWeight: '500',
    marginLeft: spacing[1],
  },
  btnDisabled: {
    opacity: 0.5,
  },
  bottomHint: {
    alignSelf: 'center',
    position: 'absolute',
  },
  hintText: {
    ...typography.textStyles.caption,
    color: 'rgba(255, 255, 255, 0.52)',
  },
});
