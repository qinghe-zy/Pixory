import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { ImageListItem, PixorySpace } from '../../database';
import { colors, metrics, radius, rhythm, spacing, typography } from '../../design/tokens';
import type { ImageFitMode } from '../../services/mediaExperiencePreferences';
import { ViewerFilmstrip } from './ViewerFilmstrip';

export interface ViewerHudOverlayProps {
  controlsVisible: boolean;
  controlsOpacity: Animated.Value;
  effectiveLandscape: boolean;
  readerSettingsVisible: boolean;
  curationSheetVisible: boolean;
  loupeActive?: boolean;
  reducedMotion?: boolean;
  showFilmstrip: boolean;
  fitMode: ImageFitMode;
  isVerticalContinuous: boolean;
  isRtl?: boolean;
  tapEdgeToPage?: boolean;
  showImmersiveHint: boolean;
  sessionMode: 'primary' | 'similar';
  sessionLabel?: string;
  activeImage: ImageListItem | undefined;
  activeIndex: number;
  orderedIds: readonly number[];
  itemsById: ReadonlyMap<number, ImageListItem>;
  space: PixorySpace;
  onBack: () => void;
  onToggleOrientation: () => void;
  onToggleOpticalInspector?: () => void;
  opticalInspectorActive?: boolean;
  opticalToolsLatched?: boolean;
  referenceLocked?: boolean;
  onToggleMuseumFrame?: () => void;
  museumFrameVisible?: boolean;
  onStartExhibition?: () => void;
  onToggleSettings: () => void;
  onToggleFavorite: () => void;
  onOpenMoreActions?: (image: ImageListItem) => void;
  onSendToAi?: (image: ImageListItem) => void;
  onJumpToIndex: (index: number, animated?: boolean) => void;
  onFilmstripVisibleRangeChange: (startIndex: number, endIndex: number) => void;
  /** Reports measured bottom HUD bar height so bottom-right anchored popovers sit cleanly above `···`. */
  onBottomBarHeightChange?: (height: number) => void;
}

/**
 * Full-immersion darkroom HUD overlay:
 * - Default hidden (`controlsVisible = false`); fades cleanly on single tap.
 * - Uses `grantX + dx` scrubber tracking with `pointerEvents="none"` on inner track (zero Android jump).
 * - Owns the `"1:1 原始"` badge with safe-area and bottom-chrome collision avoidance.
 * - Keeps `ViewerFilmstrip` mounted while `showFilmstrip` is enabled so toggling HUD never re-scrolls from index 0.
 */
export const ViewerHudOverlay = memo(function ViewerHudOverlay({
  controlsVisible,
  controlsOpacity,
  effectiveLandscape,
  readerSettingsVisible,
  curationSheetVisible,
  loupeActive = false,
  reducedMotion = false,
  showFilmstrip,
  fitMode,
  isVerticalContinuous,
  isRtl = false,
  tapEdgeToPage = true,
  showImmersiveHint,
  sessionMode,
  sessionLabel,
  activeImage,
  activeIndex,
  orderedIds,
  itemsById,
  space,
  onBack,
  onToggleOrientation,
  onToggleOpticalInspector,
  opticalInspectorActive = false,
  opticalToolsLatched = false,
  referenceLocked = false,
  onToggleMuseumFrame,
  museumFrameVisible = false,
  onStartExhibition,
  onToggleSettings,
  onToggleFavorite,
  onOpenMoreActions,
  onSendToAi,
  onJumpToIndex,
  onFilmstripVisibleRangeChange,
  onBottomBarHeightChange,
}: ViewerHudOverlayProps) {
  const insets = useSafeAreaInsets();
  const [progressWidth, setProgressWidth] = useState(1);
  const [scrubIndex, setScrubIndex] = useState<number | null>(null);
  const scrubGrantXRef = useRef(0);
  const progressBarRef = useRef<View>(null);
  const progressBarPageXRef = useRef<number | null>(null);
  const loupeFadeOpacity = useRef(new Animated.Value(loupeActive ? 0 : 1)).current;

  useEffect(() => {
    Animated.timing(loupeFadeOpacity, {
      toValue: loupeActive ? 0 : 1,
      duration: reducedMotion ? 0 : 120,
      useNativeDriver: true,
    }).start();
  }, [loupeActive, loupeFadeOpacity, reducedMotion]);

  const effectiveHudOpacity = useMemo(
    () => Animated.multiply(controlsOpacity, loupeFadeOpacity),
    [controlsOpacity, loupeFadeOpacity],
  );

  const totalCount = orderedIds.length;
  const clampedActiveIndex =
    totalCount > 0 ? Math.max(0, Math.min(totalCount - 1, activeIndex)) : 0;
  const displayIndex =
    scrubIndex !== null && totalCount > 0
      ? Math.max(0, Math.min(totalCount - 1, scrubIndex))
      : clampedActiveIndex;
  const progressRatio =
    totalCount <= 0
      ? 0
      : totalCount === 1
        ? 1
        : Math.max(0, Math.min(1, displayIndex / (totalCount - 1)));
  const counterLabel = totalCount > 0 ? `${displayIndex + 1} / ${totalCount}` : '0 / 0';

  const onJumpRef = useRef(onJumpToIndex);
  onJumpRef.current = onJumpToIndex;
  const totalCountRef = useRef(totalCount);
  totalCountRef.current = totalCount;
  const progressWidthRef = useRef(progressWidth);
  progressWidthRef.current = progressWidth;
  const isRtlRef = useRef(isRtl);
  isRtlRef.current = isRtl;

  useEffect(() => {
    const rafId = requestAnimationFrame(() => {
      progressBarRef.current?.measureInWindow((x) => {
        if (Number.isFinite(x)) {
          progressBarPageXRef.current = x;
        }
      });
    });
    return () => cancelAnimationFrame(rafId);
  }, [effectiveLandscape, insets.left, insets.right, isRtl]);

  const progressPanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => totalCountRef.current > 1,
        onMoveShouldSetPanResponder: () => totalCountRef.current > 1,
        onPanResponderGrant: (event) => {
          const widthVal = Math.max(1, progressWidthRef.current);
          const count = totalCountRef.current;
          const baseX =
            progressBarPageXRef.current != null
              ? event.nativeEvent.pageX - progressBarPageXRef.current
              : event.nativeEvent.locationX;
          const clampedX = Math.max(0, Math.min(widthVal, baseX));
          scrubGrantXRef.current = clampedX;
          const rawRatio = clampedX / widthVal;
          const ratio = isRtlRef.current ? 1 - rawRatio : rawRatio;
          const nextIdx = Math.max(0, Math.min(count - 1, Math.round(ratio * (count - 1))));
          setScrubIndex(nextIdx);
          onJumpRef.current(nextIdx, false);
        },
        onPanResponderMove: (_event, gestureState) => {
          const widthVal = Math.max(1, progressWidthRef.current);
          const count = totalCountRef.current;
          const nextX = Math.max(0, Math.min(widthVal, scrubGrantXRef.current + gestureState.dx));
          const rawRatio = nextX / widthVal;
          const ratio = isRtlRef.current ? 1 - rawRatio : rawRatio;
          const nextIdx = Math.max(0, Math.min(count - 1, Math.round(ratio * (count - 1))));
          setScrubIndex(nextIdx);
          onJumpRef.current(nextIdx, false);
        },
        onPanResponderRelease: () => setScrubIndex(null),
        onPanResponderTerminate: () => setScrubIndex(null),
      }),
    [],
  );

  const showSimilarPill =
    sessionMode === 'similar' &&
    !controlsVisible &&
    !curationSheetVisible &&
    !readerSettingsVisible &&
    !referenceLocked &&
    !loupeActive;

  const showOriginalBadge =
    fitMode === 'original' &&
    Boolean(activeImage) &&
    !isVerticalContinuous &&
    !curationSheetVisible &&
    !readerSettingsVisible &&
    !showImmersiveHint &&
    !referenceLocked &&
    !loupeActive;

  const originalBadgeBottom = controlsVisible
    ? insets.bottom + (showFilmstrip ? 132 : 70)
    : Math.max(insets.bottom + spacing[4], spacing[5]);

  return (
    <>
      {/* Subtle floating return pill in similar sub-session when HUD is hidden */}
      {showSimilarPill ? (
        <View
          pointerEvents="box-none"
          style={[styles.similarFloatingPillWrap, { top: Math.max(insets.top + spacing[2], spacing[4]) }]}
        >
          <Pressable
            accessibilityLabel="返回上一张原图浏览"
            accessibilityRole="button"
            hitSlop={8}
            onPress={onBack}
            style={({ pressed }) => [styles.similarPill, pressed && styles.pressed]}
          >
            <Ionicons color={colors.text.inverse} name="chevron-back" size={14} />
            <Text style={styles.similarPillText}>{sessionLabel || '同频视觉'} · 返回原图</Text>
          </Pressable>
        </View>
      ) : null}

      {/* Top HUD */}
      <Animated.View
        accessibilityElementsHidden={!controlsVisible || loupeActive}
        importantForAccessibility={controlsVisible && !loupeActive ? 'auto' : 'no-hide-descendants'}
        pointerEvents={controlsVisible && !loupeActive ? 'box-none' : 'none'}
        style={[
          styles.topBar,
          {
            paddingTop: effectiveLandscape
              ? Math.max(spacing[2], insets.top)
              : Math.max(insets.top + spacing[2], spacing[5]),
            paddingLeft: Math.max(spacing[4], insets.left + spacing[3]),
            paddingRight: Math.max(spacing[4], insets.right + spacing[3]),
            opacity: effectiveHudOpacity,
          },
        ]}
      >
        <LinearGradient
          colors={['rgba(5, 5, 5, 0.78)', 'rgba(5, 5, 5, 0)']}
          pointerEvents="none"
          style={styles.topBarScrim}
        />

        <Pressable
          accessibilityLabel={sessionMode === 'similar' ? '返回原图' : '返回画廊'}
          accessibilityRole="button"
          hitSlop={10}
          onPress={onBack}
          style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
        >
          <Ionicons color={colors.gallery.darkroomInk} name="chevron-back" size={20} />
        </Pressable>

        {sessionMode === 'similar' ? (
          <View pointerEvents="none" style={styles.centerTitleWrap}>
            <Text numberOfLines={1} style={styles.centerTitleText}>
              {sessionLabel || '同频视觉'}
            </Text>
          </View>
        ) : activeImage?.originalFilename ? (
          <View pointerEvents="none" style={styles.centerTitleWrap}>
            <Text ellipsizeMode="middle" numberOfLines={1} style={styles.centerTitleText}>
              {activeImage.originalFilename}
            </Text>
            {!effectiveLandscape && activeImage.width > 0 && activeImage.height > 0 ? (
              <Text numberOfLines={1} style={styles.centerSpecMono}>
                {`${activeImage.width}×${activeImage.height}${
                  activeImage.mimeType?.split('/')[1]
                    ? ` · ${activeImage.mimeType.split('/')[1].toUpperCase()}`
                    : ''
                }`}
              </Text>
            ) : null}
          </View>
        ) : (
          <View style={styles.centerTitleWrap} />
        )}

        <View style={styles.topActions}>
          {onToggleOpticalInspector ? (
            <Pressable
              accessibilityLabel={opticalInspectorActive ? '收起暗房光学透视镜' : '打开暗房光学透视镜'}
              accessibilityRole="button"
              accessibilityState={{ selected: opticalInspectorActive }}
              hitSlop={{ top: 10, bottom: 10, left: 4, right: 4 }}
              onPress={onToggleOpticalInspector}
              style={({ pressed }) => [
                styles.iconButton,
                opticalInspectorActive && styles.iconButtonActive,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons color={colors.gallery.darkroomInk} name="aperture-outline" size={17} />
              {opticalToolsLatched ? <View style={styles.activeLatchDot} /> : null}
            </Pressable>
          ) : null}
          {onToggleMuseumFrame ? (
            <Pressable
              accessibilityLabel={museumFrameVisible ? '退出装裱展签' : '画廊装裱与展签'}
              accessibilityRole="button"
              accessibilityState={{ selected: museumFrameVisible }}
              hitSlop={{ top: 10, bottom: 10, left: 4, right: 4 }}
              onPress={onToggleMuseumFrame}
              style={({ pressed }) => [
                styles.iconButton,
                museumFrameVisible && styles.iconButtonActive,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons color={colors.gallery.darkroomInk} name="easel-outline" size={17} />
            </Pressable>
          ) : null}
          {onStartExhibition && totalCount > 0 ? (
            <Pressable
              accessibilityLabel="开启桌面电子画框展映"
              accessibilityRole="button"
              hitSlop={{ top: 10, bottom: 10, left: 4, right: 4 }}
              onPress={onStartExhibition}
              style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
            >
              <Ionicons color={colors.gallery.darkroomInk} name="tv-outline" size={16.5} />
            </Pressable>
          ) : null}
          <Pressable
            accessibilityLabel={effectiveLandscape ? '切换竖屏查看' : '切换横屏查看'}
            accessibilityRole="button"
            accessibilityState={{ selected: effectiveLandscape }}
            hitSlop={{ top: 10, bottom: 10, left: 4, right: 4 }}
            onPress={onToggleOrientation}
            style={({ pressed }) => [
              styles.iconButton,
              effectiveLandscape && styles.iconButtonActive,
              pressed && styles.pressed,
            ]}
          >
            <Ionicons
              color={colors.gallery.darkroomInk}
              name={effectiveLandscape ? 'phone-portrait-outline' : 'phone-landscape-outline'}
              size={17}
            />
          </Pressable>
          <Pressable
            accessibilityLabel="阅读设置"
            accessibilityRole="button"
            accessibilityState={{ selected: readerSettingsVisible }}
            hitSlop={{ top: 10, bottom: 10, left: 4, right: 4 }}
            onPress={onToggleSettings}
            style={({ pressed }) => [
              styles.iconButton,
              readerSettingsVisible && styles.iconButtonActive,
              pressed && styles.pressed,
            ]}
          >
            <Ionicons color={colors.gallery.darkroomInk} name="options-outline" size={17} />
          </Pressable>
        </View>
      </Animated.View>

      {/* Safe-area-aware 1:1 Original mode indicator */}
      {showOriginalBadge ? (
        <View
          pointerEvents="none"
          style={[
            styles.originalBadge,
            {
              bottom: originalBadgeBottom,
              right: Math.max(spacing[4], insets.right + spacing[3]),
            },
          ]}
        >
          <Text style={styles.originalBadgeText}>1:1 原始</Text>
        </View>
      ) : null}

      {/* One-time whisper hint (shown only on first 2 visits when HUD is hidden) */}
      {showImmersiveHint && !controlsVisible && !curationSheetVisible && !loupeActive ? (
        <View
          pointerEvents="none"
          style={[styles.hintWrap, { bottom: Math.max(insets.bottom + spacing[5], spacing[7]) }]}
        >
          <View style={styles.hintPill}>
            <Text style={styles.hintText}>
              {tapEdgeToPage && !isVerticalContinuous && totalCount > 1
                ? '轻触中央唤工具 · 左右边缘翻页 · 上滑色板'
                : '轻触唤出工具 · 上滑色板与找同频 · 双击收藏'}
            </Text>
          </View>
        </View>
      ) : null}

      {/* Bottom HUD */}
      {totalCount > 0 ? (
        <Animated.View
          accessibilityElementsHidden={!controlsVisible || loupeActive}
          importantForAccessibility={controlsVisible && !loupeActive ? 'auto' : 'no-hide-descendants'}
          onLayout={(ev) => {
            const nextH = Math.round(ev.nativeEvent.layout.height);
            if (nextH > 0) {
              onBottomBarHeightChange?.(nextH);
            }
          }}
          pointerEvents={controlsVisible && !loupeActive ? 'box-none' : 'none'}
          style={[
            styles.bottomContainer,
            {
              paddingBottom: Math.max(insets.bottom, effectiveLandscape ? spacing[1.5] : spacing[3]),
              opacity: effectiveHudOpacity,
            },
          ]}
        >
          {showFilmstrip ? (
            <View style={styles.filmstripDock}>
              <ViewerFilmstrip
                activeIndex={clampedActiveIndex}
                isRtl={isRtl}
                isVisible={controlsVisible}
                itemsById={itemsById}
                onSelect={onJumpToIndex}
                onVisibleRangeChange={onFilmstripVisibleRangeChange}
                orderedIds={orderedIds}
                space={space}
              />
            </View>
          ) : null}

          <View
            style={[
              styles.bottomBarRow,
              {
                paddingLeft: Math.max(spacing[4], insets.left + spacing[3]),
                paddingRight: Math.max(spacing[4], insets.right + spacing[3]),
              },
            ]}
          >
            <Text style={styles.progressText}>{counterLabel}</Text>
            <View
              {...progressPanResponder.panHandlers}
              accessibilityLabel="浏览进度"
              accessibilityRole="adjustable"
              accessibilityValue={{
                min: 1,
                max: Math.max(1, totalCount),
                now: displayIndex + 1,
              }}
              onLayout={(event) => {
                setProgressWidth(Math.max(1, event.nativeEvent.layout.width));
                progressBarRef.current?.measureInWindow((x) => {
                  if (Number.isFinite(x)) {
                    progressBarPageXRef.current = x;
                  }
                });
              }}
              ref={progressBarRef}
              style={styles.progressHitArea}
            >
              <View pointerEvents="none" style={styles.progressTrack}>
                <View
                  style={[
                    styles.progressFill,
                    isRtl
                      ? { position: 'absolute', right: 0, width: `${progressRatio * 100}%` }
                      : { width: `${progressRatio * 100}%` },
                  ]}
                />
                <View
                  style={[
                    styles.progressThumb,
                    scrubIndex !== null && styles.progressThumbActive,
                    { left: `${(isRtl ? 1 - progressRatio : progressRatio) * 100}%` },
                  ]}
                />
              </View>
            </View>
            <View style={styles.bottomToolbar}>
              <Pressable
                accessibilityLabel={activeImage?.isFavorite ? '取消收藏' : '收藏'}
                accessibilityRole="button"
                accessibilityState={{ selected: Boolean(activeImage?.isFavorite) }}
                disabled={!activeImage}
                hitSlop={4}
                onPress={onToggleFavorite}
                style={({ pressed }) => [styles.toolbarIcon, pressed && styles.pressed]}
              >
                <Ionicons
                  color={activeImage?.isFavorite ? colors.semantic.favorite : colors.text.inverse}
                  name={activeImage?.isFavorite ? 'star' : 'star-outline'}
                  size={20}
                />
              </Pressable>
              {activeImage && (onOpenMoreActions || onSendToAi) ? (
                <Pressable
                  accessibilityLabel={onOpenMoreActions ? '更多图片操作' : '发送给 AI'}
                  accessibilityRole="button"
                  hitSlop={4}
                  onPress={() => {
                    if (onOpenMoreActions) {
                      onOpenMoreActions(activeImage);
                    } else {
                      onSendToAi?.(activeImage);
                    }
                  }}
                  style={({ pressed }) => [styles.toolbarIcon, pressed && styles.pressed]}
                >
                  <Ionicons
                    color={colors.text.inverse}
                    name={onOpenMoreActions ? 'ellipsis-horizontal' : 'chatbubble-ellipses-outline'}
                    size={20}
                  />
                </Pressable>
              ) : null}
            </View>
          </View>
        </Animated.View>
      ) : null}
    </>
  );
});

const styles = StyleSheet.create({
  similarFloatingPillWrap: {
    alignItems: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    zIndex: 4,
  },
  similarPill: {
    alignItems: 'center',
    backgroundColor: 'rgba(18, 20, 26, 0.76)',
    borderColor: 'rgba(255, 255, 255, 0.18)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: rhythm.microGap,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1.5],
  },
  similarPillText: {
    ...typography.textStyles.micro,
    color: colors.text.inverse,
    fontWeight: '600',
  },
  topBar: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    left: 0,
    paddingBottom: spacing[3],
    position: 'absolute',
    right: 0,
    top: 0,
    zIndex: 6,
  },
  topBarScrim: {
    ...StyleSheet.absoluteFillObject,
  },
  centerTitleWrap: {
    alignItems: 'center',
    flex: 1,
    gap: 1,
    minWidth: 0,
    paddingHorizontal: spacing[1.5],
  },
  centerTitleText: {
    color: 'rgba(244, 244, 242, 0.94)',
    fontFamily: typography.family.mono,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
    fontWeight: '500',
    letterSpacing: 0.1,
  },
  centerSpecMono: {
    color: 'rgba(244, 244, 242, 0.46)',
    fontFamily: typography.family.mono,
    fontSize: 9.5,
    fontVariant: ['tabular-nums'],
    letterSpacing: 0.3,
  },
  iconButton: {
    alignItems: 'center',
    backgroundColor: 'rgba(18, 18, 20, 0.72)',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: 6, // Crisp darkroom optical instrument button (<= 8dp spec)
    borderWidth: StyleSheet.hairlineWidth,
    height: 32,
    justifyContent: 'center',
    position: 'relative',
    width: 32,
  },
  iconButtonActive: {
    backgroundColor: 'rgba(244, 244, 242, 0.22)',
    borderColor: 'rgba(244, 244, 242, 0.48)',
  },
  activeLatchDot: {
    backgroundColor: colors.semantic.favorite,
    borderRadius: 3,
    height: 5,
    position: 'absolute',
    right: 4,
    top: 4,
    width: 5,
  },
  topActions: {
    flexDirection: 'row',
    gap: 5,
  },
  originalBadge: {
    backgroundColor: 'rgba(18, 18, 20, 0.84)',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1],
    position: 'absolute',
    zIndex: 5,
  },
  originalBadgeText: {
    ...typography.textStyles.micro,
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.mono,
    fontWeight: '600',
  },
  hintWrap: {
    alignItems: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    zIndex: 5,
  },
  hintPill: {
    backgroundColor: 'rgba(18, 18, 20, 0.84)',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[1.5],
  },
  hintText: {
    color: 'rgba(244, 244, 242, 0.82)',
    fontFamily: typography.family.base,
    fontSize: 11,
    fontWeight: '500',
  },
  bottomContainer: {
    backgroundColor: 'rgba(5, 5, 5, 0.90)',
    borderTopColor: 'rgba(255, 255, 255, 0.10)',
    borderTopWidth: StyleSheet.hairlineWidth,
    bottom: 0,
    left: 0,
    paddingTop: spacing[2],
    position: 'absolute',
    right: 0,
    zIndex: 6,
  },
  filmstripDock: {
    marginBottom: spacing[1],
    width: '100%',
  },
  bottomBarRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[3],
    height: metrics.minTouchSize,
    paddingHorizontal: spacing[4],
    width: '100%',
  },
  progressText: {
    color: '#F4F4F2',
    fontFamily: typography.family.mono,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
    fontWeight: '600',
    minWidth: 54,
  },
  progressHitArea: {
    flex: 1,
    height: metrics.minTouchSize,
    justifyContent: 'center',
  },
  progressTrack: {
    backgroundColor: 'rgba(255, 255, 255, 0.30)',
    borderRadius: radius.pill,
    height: 3.5,
    justifyContent: 'center',
    position: 'relative',
  },
  progressFill: {
    backgroundColor: colors.text.inverse,
    borderRadius: radius.pill,
    height: '100%',
  },
  progressThumb: {
    backgroundColor: colors.text.inverse,
    borderRadius: radius.pill,
    height: 11,
    marginLeft: -5.5,
    position: 'absolute',
    width: 11,
  },
  progressThumbActive: {
    height: 14,
    marginLeft: -7,
    width: 14,
  },
  bottomToolbar: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[1],
  },
  toolbarIcon: {
    alignItems: 'center',
    height: metrics.minTouchSize,
    justifyContent: 'center',
    width: 40,
  },
  pressed: {
    opacity: 0.72,
  },
});
