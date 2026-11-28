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
  onToggleSettings: () => void;
  onToggleFavorite: () => void;
  onSendToAi?: (image: ImageListItem) => void;
  onJumpToIndex: (index: number, animated?: boolean) => void;
  onFilmstripVisibleRangeChange: (startIndex: number, endIndex: number) => void;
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
  onToggleSettings,
  onToggleFavorite,
  onSendToAi,
  onJumpToIndex,
  onFilmstripVisibleRangeChange,
}: ViewerHudOverlayProps) {
  const insets = useSafeAreaInsets();
  const [progressWidth, setProgressWidth] = useState(1);
  const [scrubIndex, setScrubIndex] = useState<number | null>(null);
  const scrubGrantXRef = useRef(0);
  const progressBarRef = useRef<View>(null);
  const progressBarPageXRef = useRef<number | null>(null);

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
    !readerSettingsVisible;

  const showOriginalBadge =
    fitMode === 'original' &&
    Boolean(activeImage) &&
    !isVerticalContinuous &&
    !curationSheetVisible &&
    !readerSettingsVisible &&
    !showImmersiveHint;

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
        accessibilityElementsHidden={!controlsVisible}
        importantForAccessibility={controlsVisible ? 'auto' : 'no-hide-descendants'}
        pointerEvents={controlsVisible ? 'box-none' : 'none'}
        style={[
          styles.topBar,
          {
            paddingTop: effectiveLandscape
              ? Math.max(spacing[2], insets.top)
              : Math.max(insets.top + spacing[2], spacing[5]),
            paddingLeft: Math.max(spacing[4], insets.left + spacing[3]),
            paddingRight: Math.max(spacing[4], insets.right + spacing[3]),
            opacity: controlsOpacity,
          },
        ]}
      >
        <LinearGradient
          colors={['rgba(6, 8, 12, 0.72)', 'rgba(6, 8, 12, 0)']}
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
          <Ionicons color={colors.text.inverse} name="chevron-back" size={20} />
        </Pressable>

        {sessionMode === 'similar' ? (
          <View pointerEvents="none" style={styles.centerTitleWrap}>
            <Text numberOfLines={1} style={styles.centerTitleText}>
              {sessionLabel || '同频视觉'}
            </Text>
          </View>
        ) : activeImage?.originalFilename ? (
          <View pointerEvents="none" style={styles.centerTitleWrap}>
            <Text numberOfLines={1} style={styles.centerTitleText}>
              {activeImage.originalFilename}
            </Text>
          </View>
        ) : (
          <View style={styles.centerTitleWrap} />
        )}

        <View style={styles.topActions}>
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
              color={colors.text.inverse}
              name={effectiveLandscape ? 'phone-portrait-outline' : 'phone-landscape-outline'}
              size={18}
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
            <Ionicons color={colors.text.inverse} name="options-outline" size={18} />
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
      {showImmersiveHint && !controlsVisible && !curationSheetVisible ? (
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
          accessibilityElementsHidden={!controlsVisible}
          importantForAccessibility={controlsVisible ? 'auto' : 'no-hide-descendants'}
          pointerEvents={controlsVisible ? 'box-none' : 'none'}
          style={[
            styles.bottomContainer,
            {
              paddingBottom: Math.max(insets.bottom, effectiveLandscape ? spacing[1.5] : spacing[3]),
              opacity: controlsOpacity,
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
              {onSendToAi && activeImage ? (
                <Pressable
                  accessibilityLabel="发送给 AI"
                  accessibilityRole="button"
                  hitSlop={4}
                  onPress={() => onSendToAi(activeImage)}
                  style={({ pressed }) => [styles.toolbarIcon, pressed && styles.pressed]}
                >
                  <Ionicons color={colors.text.inverse} name="chatbubble-ellipses-outline" size={19} />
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
    paddingHorizontal: spacing[3],
  },
  centerTitleText: {
    ...typography.textStyles.caption,
    color: 'rgba(255, 255, 255, 0.88)',
    fontFamily: typography.family.mono,
    fontWeight: '500',
  },
  iconButton: {
    alignItems: 'center',
    backgroundColor: 'rgba(20, 24, 30, 0.42)',
    borderColor: 'rgba(255, 255, 255, 0.18)',
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  iconButtonActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.24)',
    borderColor: 'rgba(255, 255, 255, 0.46)',
  },
  topActions: {
    flexDirection: 'row',
    gap: spacing[2],
  },
  originalBadge: {
    backgroundColor: 'rgba(12, 14, 18, 0.62)',
    borderColor: 'rgba(255, 255, 255, 0.18)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1],
    position: 'absolute',
    zIndex: 5,
  },
  originalBadgeText: {
    ...typography.textStyles.micro,
    color: 'rgba(255, 255, 255, 0.86)',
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
    backgroundColor: 'rgba(14, 16, 22, 0.72)',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[1.5],
  },
  hintText: {
    ...typography.textStyles.micro,
    color: 'rgba(255, 255, 255, 0.82)',
    fontWeight: '500',
  },
  bottomContainer: {
    backgroundColor: 'rgba(8, 10, 14, 0.74)',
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
    ...typography.textStyles.micro,
    color: colors.text.inverse,
    fontVariant: ['tabular-nums'],
    fontWeight: '600',
    minWidth: 46,
  },
  progressHitArea: {
    flex: 1,
    height: metrics.minTouchSize,
    justifyContent: 'center',
  },
  progressTrack: {
    backgroundColor: 'rgba(255, 255, 255, 0.24)',
    borderRadius: radius.pill,
    height: 3,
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
    height: 10,
    marginLeft: -5,
    position: 'absolute',
    width: 10,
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
