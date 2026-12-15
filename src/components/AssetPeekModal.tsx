import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { ImageListItem, PixorySpace } from '../database';
import { colors, metrics, radius, shadows, spacing, typography } from '../design/tokens';
import { InWindowModal as Modal } from './InWindowModal';
import { setLastViewedAssetId } from '../services/globalViewState';
import { formatFileSize } from '../utils/formatters';
import { formatImageAssetCode } from '../utils/imageAssetCode';
import { GyroSpecularHighlight, MagneticCardContainer } from './MagneticCardContainer';
import { PersonalStealthCurtain } from './PersonalStealthCurtain';
import { SecureImage } from './SecureImage';
import type { HeroSourceRect } from './SharedAssetHeroOverlay';

export interface AssetPeekModalProps {
  visible: boolean;
  image: ImageListItem | null;
  space: PixorySpace;
  originRect?: HeroSourceRect | null;
  /** Hide redundant IP pill when already browsing inside a single IP gallery. */
  showIpChip?: boolean;
  onClose: () => void;
  onToggleFavorite?: (image: ImageListItem) => void;
  onEnterMultiSelect?: (image: ImageListItem) => void;
  onFindSimilarVisual?: (image: ImageListItem) => void;
  onSendToAi?: (image: ImageListItem) => void;
  onOpenDetail?: (image: ImageListItem) => void;
  onOpenViewer?: (image: ImageListItem) => void;
  onOpenStack?: (stackId: number, assetId: number) => void;
  onDissolveStack?: (stackId: number) => void;
}

/**
 * Option B Curated Long-Press Lightbox:
 * - Zero scroll misfire (invoked only after verified 400ms stationary hold).
 * - Measures its own Android Modal window offset (mx, my) before starting the spring
 *   with a first-frame opacity guard (50ms fallback) to prevent status-bar jump glitches.
 * - Reuses Pixory's 3D Gyroscope MagneticCardContainer + Specular Highlight.
 */
export const AssetPeekModal = memo(function AssetPeekModal({
  visible,
  image,
  space,
  originRect,
  showIpChip = true,
  onClose,
  onToggleFavorite,
  onEnterMultiSelect,
  onFindSimilarVisual,
  onSendToAi,
  onOpenDetail,
  onOpenViewer,
  onOpenStack,
  onDissolveStack,
}: AssetPeekModalProps) {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const [loadedOriginalUri, setLoadedOriginalUri] = useState<string | null>(null);
  const [failedOriginalUri, setFailedOriginalUri] = useState<string | null>(null);
  const modalRootRef = useRef<View>(null);
  const cardSlotRef = useRef<View>(null);
  const hasStartedEntranceRef = useRef(false);
  const isClosingRef = useRef(false);
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const offsetDeltaRef = useRef<{ dx: number; dy: number; scale: number }>({
    dx: 0,
    dy: 0,
    scale: 0.88,
  });

  const stageOpacity = useSharedValue(0);
  const backdropOpacity = useSharedValue(0);
  const cardTranslateX = useSharedValue(0);
  const cardTranslateY = useSharedValue(0);
  const cardScale = useSharedValue(0.92);
  const chromeProgress = useSharedValue(0);

  const imageId = image?.id ?? null;
  const imageWidth = image?.width ?? 0;
  const imageHeight = image?.height ?? 0;

  const frameSize = useMemo(() => {
    const maxW = Math.max(160, Math.min(380, windowWidth - 44));
    const maxH = Math.max(140, Math.min(480, windowHeight * 0.5));
    const hasValidDimensions =
      Boolean(imageId) &&
      Number.isFinite(imageWidth) &&
      Number.isFinite(imageHeight) &&
      imageWidth > 0 &&
      imageHeight > 0;
    if (!hasValidDimensions) {
      const size = Math.min(maxW, maxH);
      return { width: Math.round(size), height: Math.round(size), isExtremeTall: false };
    }
    const rawRatio = imageWidth / imageHeight;
    const isExtremeTall = rawRatio < 0.48;
    const clampedRatio = Math.max(0.45, Math.min(2.6, rawRatio));
    let w = maxW;
    let h = w / clampedRatio;
    if (h > maxH) {
      h = maxH;
      w = h * clampedRatio;
    }
    return {
      width: Math.max(Math.min(180, maxW), Math.round(w)),
      height: Math.max(Math.min(140, maxH), Math.round(h)),
      isExtremeTall,
    };
  }, [imageHeight, imageId, imageWidth, windowHeight, windowWidth]);

  const startEntrance = useCallback(
    (
      modalOffsetX: number,
      modalOffsetY: number,
      measuredCardCenter?: { cx: number; cy: number } | null,
    ) => {
      if (hasStartedEntranceRef.current || isClosingRef.current) {
        return;
      }
      hasStartedEntranceRef.current = true;

      if (originRect && originRect.width > 0 && originRect.height > 0 && !reducedMotion) {
        const localOriginCenterX = originRect.x - modalOffsetX + originRect.width / 2;
        const localOriginCenterY = originRect.y - modalOffsetY + originRect.height / 2;
        const targetCenterX = measuredCardCenter?.cx ?? windowWidth / 2;
        const targetCenterY =
          measuredCardCenter?.cy ??
          Math.max(insets.top + frameSize.height / 2 + 24, windowHeight / 2 - 74);
        const dx = localOriginCenterX - targetCenterX;
        const dy = localOriginCenterY - targetCenterY;
        const initialScale = Math.max(
          0.32,
          Math.min(0.92, originRect.width / Math.max(1, frameSize.width)),
        );
        offsetDeltaRef.current = { dx, dy, scale: initialScale };
        cardTranslateX.value = dx;
        cardTranslateY.value = dy;
        cardScale.value = initialScale;
      } else {
        offsetDeltaRef.current = { dx: 0, dy: 12, scale: 0.92 };
        cardTranslateX.value = 0;
        cardTranslateY.value = reducedMotion ? 0 : 12;
        cardScale.value = reducedMotion ? 1 : 0.92;
      }

      stageOpacity.value = 1;
      if (reducedMotion) {
        backdropOpacity.value = 1;
        cardTranslateX.value = 0;
        cardTranslateY.value = 0;
        cardScale.value = 1;
        chromeProgress.value = 1;
        return;
      }

      backdropOpacity.value = withTiming(1, { duration: 180, easing: Easing.out(Easing.quad) });
      cardTranslateX.value = withSpring(0, { damping: 22, stiffness: 290, mass: 0.85 });
      cardTranslateY.value = withSpring(0, { damping: 22, stiffness: 290, mass: 0.85 });
      cardScale.value = withSpring(1, { damping: 22, stiffness: 290, mass: 0.85 });
      chromeProgress.value = withTiming(1, { duration: 220, easing: Easing.out(Easing.cubic) });
    },
    [
      backdropOpacity,
      cardScale,
      cardTranslateX,
      cardTranslateY,
      chromeProgress,
      frameSize.height,
      frameSize.width,
      insets.top,
      originRect,
      reducedMotion,
      stageOpacity,
      windowHeight,
      windowWidth,
    ],
  );
  const startEntranceRef = useRef(startEntrance);
  startEntranceRef.current = startEntrance;

  // Strictly keyed on [visible, imageId, space] so metadata mutations (like Favorite toggle) never replay entrance!
  useEffect(() => {
    if (dismissTimerRef.current) {
      clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
    if (!visible || !imageId) {
      hasStartedEntranceRef.current = false;
      isClosingRef.current = false;
      setLoadedOriginalUri(null);
      setFailedOriginalUri(null);
      stageOpacity.value = 0;
      backdropOpacity.value = 0;
      chromeProgress.value = 0;
      return undefined;
    }

    setLastViewedAssetId(space, imageId);
    hasStartedEntranceRef.current = false;
    isClosingRef.current = false;
    setLoadedOriginalUri(null);
    setFailedOriginalUri(null);
    stageOpacity.value = 0;
    backdropOpacity.value = 0;
    chromeProgress.value = 0;

    // 50ms safety fallback guarantees the card always reveals even if measureInWindow stalls.
    const fallbackTimer = setTimeout(() => {
      startEntranceRef.current(0, 0, null);
    }, 50);

    return () => {
      clearTimeout(fallbackTimer);
    };
  }, [backdropOpacity, chromeProgress, imageId, space, stageOpacity, visible]);

  const handleModalRootLayout = useCallback(() => {
    if (!visible || !imageId || hasStartedEntranceRef.current || isClosingRef.current) {
      return;
    }
    try {
      modalRootRef.current?.measureInWindow((mx, my) => {
        const safeMx = Number.isFinite(mx) ? mx : 0;
        const safeMy = Number.isFinite(my) ? my : 0;
        if (cardSlotRef.current) {
          cardSlotRef.current.measureInWindow((cx, cy, cw, ch) => {
            const measuredCenter =
              Number.isFinite(cx) && Number.isFinite(cy) && cw > 0 && ch > 0
                ? { cx: cx - safeMx + cw / 2, cy: cy - safeMy + ch / 2 }
                : null;
            startEntranceRef.current(safeMx, safeMy, measuredCenter);
          });
        } else {
          startEntranceRef.current(safeMx, safeMy, null);
        }
      });
    } catch {
      startEntranceRef.current(0, 0, null);
    }
  }, [imageId, visible]);

  const handleDismissAnimated = useCallback(() => {
    if (isClosingRef.current) {
      return;
    }
    isClosingRef.current = true;
    const finish = () => {
      if (dismissTimerRef.current) {
        clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = null;
      }
      onClose();
    };

    if (reducedMotion || !originRect) {
      finish();
      return;
    }

    dismissTimerRef.current = setTimeout(finish, 260);
    const { dx, dy, scale } = offsetDeltaRef.current;
    chromeProgress.value = withTiming(0, { duration: 110, easing: Easing.in(Easing.quad) });
    backdropOpacity.value = withTiming(0, { duration: 150, easing: Easing.in(Easing.quad) });
    cardTranslateX.value = withTiming(dx, { duration: 165, easing: Easing.out(Easing.cubic) });
    cardTranslateY.value = withTiming(dy, { duration: 165, easing: Easing.out(Easing.cubic) });
    cardScale.value = withTiming(
      scale,
      { duration: 165, easing: Easing.out(Easing.cubic) },
      () => {
        runOnJS(finish)();
      },
    );
  }, [
    backdropOpacity,
    cardScale,
    cardTranslateX,
    cardTranslateY,
    chromeProgress,
    onClose,
    originRect,
    reducedMotion,
  ]);

  const backdropAnimStyle = useAnimatedStyle(() => ({
    opacity: backdropOpacity.value,
  }));

  const cardAnimStyle = useAnimatedStyle(() => ({
    opacity: stageOpacity.value,
    transform: [
      { translateX: cardTranslateX.value },
      { translateY: cardTranslateY.value },
      { scale: cardScale.value },
    ],
  }));

  const chromeAnimStyle = useAnimatedStyle(() => ({
    opacity: chromeProgress.value,
    transform: [{ translateY: (1 - chromeProgress.value) * 14 }],
  }));

  if (!visible || !image) {
    return null;
  }

  const isImageAsset = image.mediaType === 'image';
  const fallbackThumbUri =
    image.coverThumbnailFileUri?.trim() ||
    image.thumbnailFileUri?.trim() ||
    image.originalFileUri?.trim() ||
    null;
  const primaryDisplayUri = isImageAsset
    ? (image.originalFileUri?.trim() || fallbackThumbUri)
    : fallbackThumbUri;
  const assetCode = formatImageAssetCode(image);
  const sizeLabel = image.fileSize && image.fileSize > 0 ? formatFileSize(image.fileSize) : null;
  const noteHeading = image.note?.trim() || null;
  const specSummary = [
    image.width > 0 && image.height > 0 ? `${image.width} × ${image.height}` : null,
    sizeLabel,
  ]
    .filter(Boolean)
    .join(' · ');
  const tagList = Array.isArray(image.tagNames)
    ? image.tagNames.map((t) => t.trim()).filter(Boolean).slice(0, 4)
    : [];

  const handleAction = (fn?: (item: ImageListItem) => void) => {
    if (isClosingRef.current) {
      return;
    }
    isClosingRef.current = true;
    void Haptics.selectionAsync().catch(() => {});
    onClose();
    fn?.(image);
  };

  const isStacked = Boolean(image.stackId != null && (image.stackCount ?? 0) >= 2);
  const hasDockActions = Boolean(
    onToggleFavorite ||
      onEnterMultiSelect ||
      onOpenDetail ||
      (isStacked && (onOpenStack || onDissolveStack)) ||
      (isImageAsset && (onFindSimilarVisual || onSendToAi)),
  );

  return (
    <Modal
      animationType="none"
      onRequestClose={() => handleDismissAnimated()}
      statusBarTranslucent
      transparent
      visible={visible}
    >
      <GestureHandlerRootView style={styles.modalRoot}>
        <View
          collapsable={false}
          onLayout={handleModalRootLayout}
          ref={modalRootRef}
          style={styles.modalRoot}
        >
          <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, backdropAnimStyle]}>
            <BlurView
              intensity={Platform.OS === 'ios' ? 42 : 26}
              style={StyleSheet.absoluteFill}
              tint="dark"
            />
            <View style={styles.backdropDim} />
          </Animated.View>

          <ScrollView
            bounces={false}
            contentContainerStyle={[
              styles.backdropScrollContent,
              {
                paddingTop: insets.top,
                paddingBottom: insets.bottom,
                paddingLeft: insets.left,
                paddingRight: insets.right,
              },
            ]}
            showsVerticalScrollIndicator={false}
            style={StyleSheet.absoluteFill}
          >
            <View style={styles.backdrop}>
              <Pressable
                accessibilityLabel="关闭预览"
                accessibilityRole="button"
                onPress={() => handleDismissAnimated()}
                style={StyleSheet.absoluteFill}
              />
              <View style={styles.stage}>
                <View collapsable={false} ref={cardSlotRef}>
                  <Animated.View style={cardAnimStyle}>
                    <MagneticCardContainer gyroSensitivity={3.6} maxRotation={9}>
                      <Pressable
                        accessibilityLabel={`打开大图预览：${image.originalFilename}`}
                        accessibilityRole="button"
                        onPress={() => handleAction(onOpenViewer)}
                        style={[styles.cardFrame, { width: frameSize.width, height: frameSize.height }]}
                      >
                        {fallbackThumbUri && (
                          (primaryDisplayUri !== fallbackThumbUri && loadedOriginalUri !== primaryDisplayUri) ||
                          failedOriginalUri === primaryDisplayUri
                        ) ? (
                          <SecureImage
                            contentFit="cover"
                            contentPosition={frameSize.isExtremeTall ? 'top' : 'center'}
                            recyclingKey={`peek-thumb-${image.id}`}
                            space={space}
                            style={[StyleSheet.absoluteFill, styles.cardImage]}
                            uri={fallbackThumbUri}
                          />
                        ) : null}
                        {primaryDisplayUri && failedOriginalUri !== primaryDisplayUri ? (
                          <SecureImage
                            contentFit="cover"
                            contentPosition={frameSize.isExtremeTall ? 'top' : 'center'}
                            onError={() => setFailedOriginalUri(primaryDisplayUri)}
                            onLoad={() => setLoadedOriginalUri(primaryDisplayUri)}
                            recyclingKey={`peek-original-${image.id}`}
                            space={space}
                            style={styles.cardImage}
                            transition={120}
                            uri={primaryDisplayUri}
                          />
                        ) : null}
                        <GyroSpecularHighlight intensity={0.34} />
                        {image.mediaType === 'video' ? (
                          <View style={styles.videoPill}>
                            <Ionicons color={colors.text.inverse} name="videocam" size={12} />
                            <Text style={styles.videoPillText}>视频素材</Text>
                          </View>
                        ) : null}
                      </Pressable>
                    </MagneticCardContainer>
                  </Animated.View>
                </View>

                <Animated.View
                  style={[
                    styles.placard,
                    { width: Math.max(frameSize.width, Math.min(340, windowWidth - 44)) },
                    chromeAnimStyle,
                  ]}
                >
                  {noteHeading ? (
                    <Text numberOfLines={2} style={styles.primaryNoteHeading}>
                      {noteHeading}
                    </Text>
                  ) : specSummary ? (
                    <Text numberOfLines={1} style={styles.primarySpecHeading}>
                      {specSummary}
                    </Text>
                  ) : null}

                  <View style={styles.metaLine}>
                    {isStacked ? (
                      <Text style={styles.metaChip}>{`版本叠栈 · ${image.stackCount} 版`}</Text>
                    ) : null}
                    {showIpChip && image.ipName ? <Text style={styles.metaChip}>{image.ipName}</Text> : null}
                    {image.groupName ? <Text style={styles.metaChip}>{image.groupName}</Text> : null}
                    {noteHeading && specSummary ? <Text style={styles.metaMono}>{specSummary}</Text> : null}
                  </View>

                  {tagList.length > 0 ? (
                    <View style={styles.tagRow}>
                      {tagList.map((tag) => (
                        <View key={tag} style={styles.tagChip}>
                          <Text numberOfLines={1} style={styles.tagText}>
                            #{tag}
                          </Text>
                        </View>
                      ))}
                    </View>
                  ) : null}

                  <View style={styles.archiveFooter}>
                    <Text numberOfLines={1} style={styles.filename}>
                      {image.originalFilename}
                    </Text>
                    <Text style={styles.assetCode}>{assetCode}</Text>
                  </View>
                </Animated.View>

                {hasDockActions ? (
                  <Animated.View style={[styles.actionDock, chromeAnimStyle]}>
                    {onToggleFavorite ? (
                      <Pressable
                        accessibilityLabel={image.isFavorite ? '取消收藏' : '收藏'}
                        accessibilityRole="button"
                        accessibilityState={{ selected: image.isFavorite }}
                        onPress={() => {
                          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                          onToggleFavorite(image);
                        }}
                        style={({ pressed }) => [styles.actionButton, pressed && styles.pressed]}
                      >
                        <Ionicons
                          color={image.isFavorite ? colors.semantic.favorite : colors.text.heading}
                          name={image.isFavorite ? 'star' : 'star-outline'}
                          size={19}
                        />
                        <Text style={styles.actionLabel}>{image.isFavorite ? '已收藏' : '收藏'}</Text>
                      </Pressable>
                    ) : null}

                    {onFindSimilarVisual && isImageAsset ? (
                      <Pressable
                        accessibilityLabel="查找同频视觉素材"
                        accessibilityRole="button"
                        onPress={() => handleAction(onFindSimilarVisual)}
                        style={({ pressed }) => [styles.actionButton, pressed && styles.pressed]}
                      >
                        <Ionicons color={colors.text.heading} name="aperture-outline" size={19} />
                        <Text style={styles.actionLabel}>找同频</Text>
                      </Pressable>
                    ) : null}

                    {onSendToAi && isImageAsset ? (
                      <Pressable
                        accessibilityLabel="发送给 AI 对话作参考"
                        accessibilityRole="button"
                        onPress={() => handleAction(onSendToAi)}
                        style={({ pressed }) => [styles.actionButton, pressed && styles.pressed]}
                      >
                        <Ionicons color={colors.text.heading} name="chatbubble-ellipses-outline" size={19} />
                        <Text style={styles.actionLabel}>发给AI</Text>
                      </Pressable>
                    ) : null}

                    {onOpenDetail ? (
                      <Pressable
                        accessibilityLabel="打开素材详情"
                        accessibilityRole="button"
                        onPress={() => handleAction(onOpenDetail)}
                        style={({ pressed }) => [styles.actionButton, pressed && styles.pressed]}
                      >
                        <Ionicons color={colors.text.heading} name="information-circle-outline" size={19} />
                        <Text style={styles.actionLabel}>详情</Text>
                      </Pressable>
                    ) : null}

                    {isStacked && onOpenStack ? (
                      <Pressable
                        accessibilityLabel="打开版本叠栈手翻书"
                        accessibilityRole="button"
                        onPress={() => handleAction((item) => onOpenStack(item.stackId!, item.id))}
                        style={({ pressed }) => [styles.actionButton, pressed && styles.pressed]}
                      >
                        <Ionicons color={colors.text.heading} name="layers-outline" size={19} />
                        <Text style={styles.actionLabel}>手翻书</Text>
                      </Pressable>
                    ) : null}

                    {isStacked && onDissolveStack ? (
                      <Pressable
                        accessibilityLabel="解散版本叠栈"
                        accessibilityRole="button"
                        onPress={() => handleAction((item) => onDissolveStack(item.stackId!))}
                        style={({ pressed }) => [styles.actionButton, pressed && styles.pressed]}
                      >
                        <Ionicons color={colors.text.heading} name="git-branch-outline" size={19} />
                        <Text style={styles.actionLabel}>解散栈</Text>
                      </Pressable>
                    ) : null}

                    {onEnterMultiSelect ? (
                      <Pressable
                        accessibilityLabel="进入多选并选中当前素材"
                        accessibilityRole="button"
                        onPress={() => handleAction(onEnterMultiSelect)}
                        style={({ pressed }) => [styles.actionButton, pressed && styles.pressed]}
                      >
                        <Ionicons color={colors.text.heading} name="checkmark-circle-outline" size={19} />
                        <Text style={styles.actionLabel}>多选</Text>
                      </Pressable>
                    ) : null}
                  </Animated.View>
                ) : null}
              </View>
            </View>
          </ScrollView>
          <PersonalStealthCurtain space={space} />
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
});

const styles = StyleSheet.create({
  modalRoot: {
    flex: 1,
  },
  backdropScrollContent: {
    flexGrow: 1,
  },
  backdrop: {
    alignItems: 'center',
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[6],
  },
  backdropDim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: Platform.OS === 'android' ? 'rgba(12, 14, 18, 0.78)' : 'rgba(10, 12, 16, 0.62)',
  },
  stage: {
    alignItems: 'center',
    gap: spacing[3],
  },
  cardFrame: {
    ...shadows.floating,
    backgroundColor: '#12151B',
    borderColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: radius.md,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  cardImage: {
    height: '100%',
    width: '100%',
  },
  videoPill: {
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.68)',
    borderRadius: radius.pill,
    bottom: spacing[2],
    flexDirection: 'row',
    gap: 5,
    left: spacing[2],
    paddingHorizontal: spacing[2],
    paddingVertical: 4,
    position: 'absolute',
  },
  videoPillText: {
    ...typography.textStyles.micro,
    color: '#FFFFFF',
    fontWeight: '600',
  },
  placard: {
    ...shadows.md,
    backgroundColor: 'rgba(255, 255, 255, 0.96)',
    borderRadius: radius.md,
    gap: spacing[1.5],
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[3],
  },
  primaryNoteHeading: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.heading,
    lineHeight: 20,
  },
  primarySpecHeading: {
    color: colors.text.heading,
    fontFamily: typography.family.mono,
    fontSize: 13,
    fontWeight: '600',
  },
  archiveFooter: {
    alignItems: 'center',
    borderTopColor: 'rgba(15, 17, 21, 0.06)',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[2],
    justifyContent: 'space-between',
    marginTop: 2,
    paddingTop: spacing[1.5],
  },
  filename: {
    color: colors.text.tertiary,
    flex: 1,
    fontFamily: typography.family.mono,
    fontSize: 11,
    fontWeight: '500',
  },
  assetCode: {
    color: colors.text.tertiary,
    fontFamily: typography.family.mono,
    fontSize: 10.5,
  },
  metaLine: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[1.5],
  },
  metaChip: {
    backgroundColor: colors.background.soft,
    borderRadius: radius.xs,
    color: colors.text.secondary,
    fontFamily: typography.family.mono,
    fontSize: 11,
    fontWeight: '500',
    overflow: 'hidden',
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  metaMono: {
    color: colors.text.secondary,
    fontFamily: typography.family.mono,
    fontSize: 11,
  },
  tagRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  tagChip: {
    backgroundColor: colors.background.soft,
    borderRadius: radius.pill,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  tagText: {
    color: colors.text.secondary,
    fontFamily: typography.family.mono,
    fontSize: 11,
  },
  actionDock: {
    ...shadows.floating,
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.96)',
    borderRadius: radius.xl,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[1],
    justifyContent: 'center',
    maxWidth: '100%',
    paddingHorizontal: spacing[2],
    paddingVertical: spacing[1.5],
  },
  actionButton: {
    alignItems: 'center',
    borderRadius: radius.md,
    gap: 3,
    justifyContent: 'center',
    minHeight: metrics.minTouchSize,
    minWidth: 56,
    paddingHorizontal: spacing[2],
    paddingVertical: 6,
  },
  actionLabel: {
    ...typography.textStyles.micro,
    color: colors.text.heading,
    fontWeight: '600',
  },
  pressed: {
    backgroundColor: colors.background.soft,
    opacity: 0.8,
  },
});
