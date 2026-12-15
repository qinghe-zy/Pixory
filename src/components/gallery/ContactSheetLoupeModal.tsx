import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from 'react';
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ListRenderItemInfo,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewProps,
} from 'react-native';
import {
  Gesture,
  GestureDetector,
  ScrollView as GestureScrollView,
} from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  assetStackRepository,
  runWithDatabaseSpace,
  type AssetStackMergeRollbackSnapshot,
  type ImageListItem,
  type PixorySpace,
} from '../../database';
import { colors, metrics, radius, spacing, typography } from '../../design/tokens';
import {
  buildContactSheetMetrics,
  formatFilmFrameCode,
  resolveContactSheetIndexAtPoint,
  resolveLoupeFramePosition,
  type ContactSheetColumns,
  type ContactSheetLoupeZoom,
} from '../../utils/contactSheetGeometry';
import { useToast } from '../AppToast';
import { InWindowModal } from '../InWindowModal';
import { PersonalStealthCurtain } from '../PersonalStealthCurtain';
import { SecureImage } from '../SecureImage';
import { LightboxCompareModal } from '../viewer/LightboxCompareModal';
import type { ExternalBlockingGestureTarget } from '../viewer/ZoomableImageCanvas';

const LOUPE_HD_DEBOUNCE_MS = 90;
const LOUPE_SIZE = 196;
const LOUPE_READOUT_HEIGHT = 26;
const LOUPE_TOTAL_HEIGHT = LOUPE_SIZE + LOUPE_READOUT_HEIGHT;

interface ContactSheetScrollViewProps extends ScrollViewProps {
  listScrollRef: MutableRefObject<GestureScrollView | null>;
}

const ContactSheetScrollView = forwardRef<GestureScrollView, ContactSheetScrollViewProps>(
  function ContactSheetScrollView({ listScrollRef, ...scrollProps }, forwardedRef) {
    const handleRef = useCallback(
      (node: GestureScrollView | null) => {
        listScrollRef.current = node;
        if (typeof forwardedRef === 'function') {
          forwardedRef(node);
        } else if (forwardedRef) {
          forwardedRef.current = node;
        }
      },
      [forwardedRef, listScrollRef],
    );
    return <GestureScrollView {...scrollProps} ref={handleRef} />;
  },
);

export interface ContactSheetLoupeModalProps {
  visible: boolean;
  title: string;
  images: ImageListItem[];
  space: PixorySpace;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
  onClose: () => void;
  onSelectImage: (imageId: number) => void;
  onChanged?: () => void;
  onToast?: (message: string) => void;
}

interface ContactSheetRow {
  rowIndex: number;
  startIndex: number;
  items: ImageListItem[];
}

/**
 * 35mm Optical Loupe Contact Sheet (#1):
 * - High-density 4/5-column darkroom proof sheet with tabular monospace frame indices (`01A..`).
 * - Pure-native RNGH `Gesture.Pan().activateAfterLongPress(220).blocksExternalGesture(nativeList)`
 *   mutex eliminates Android scroll-vs-loupe race conditions completely.
 * - Anti-decode-storm loupe: renders `thumbnailFileUri` (`transition={0}`) immediately during fast
 *   scrubbing, upgrading seamlessly to 720px `originalFileUri` only after 90ms stationary dwell.
 * - `1.0x` loupe renders `contentFit="contain"` (revealing complete uncropped composition);
 *   `2.0x` preset zooms cleanly around center.
 * - Full `onLoadMore` pagination pass-through + Pick Mode (`选片`) feeding `LightboxCompareModal`
 *   and V83 Asset Stacks directly.
 */
export const ContactSheetLoupeModal = memo(function ContactSheetLoupeModal({
  visible,
  title,
  images,
  space,
  hasMore = false,
  isLoadingMore = false,
  onLoadMore,
  onClose,
  onSelectImage,
  onChanged,
  onToast,
}: ContactSheetLoupeModalProps) {
  const insets = useSafeAreaInsets();
  const { showUndoSnackbar } = useToast();
  const { width: viewportWidth, height: viewportHeight } = useWindowDimensions();
  const statusBarTop =
    Platform.OS === 'android' ? Math.max(StatusBar.currentHeight ?? 0, insets.top) : insets.top;

  const [columns, setColumns] = useState<ContactSheetColumns>(4);
  const [loupeZoom, setLoupeZoom] = useState<ContactSheetLoupeZoom>(1);
  const [pickMode, setPickMode] = useState(false);
  const [pickedIds, setPickedIds] = useState<number[]>([]);
  const [isCreatingStack, setIsCreatingStack] = useState(false);
  const [comparePair, setComparePair] = useState<{
    a: ImageListItem;
    b: ImageListItem;
    candidates: ImageListItem[];
  } | null>(null);
  const stackUndoSnapshotRef = useRef<AssetStackMergeRollbackSnapshot | null>(null);
  const stackUndoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [stageHeight, setStageHeight] = useState(Math.max(300, viewportHeight - 120));

  // Loupe active state (JS renders image source; UI thread animates position & scale at 60fps)
  const [loupeActiveIndex, setLoupeActiveIndex] = useState<number | null>(null);
  const [loupeHdIndex, setLoupeHdIndex] = useState<number | null>(null);

  const loupeVisibleShared = useSharedValue(0);
  const loupeLeftShared = useSharedValue(16);
  const loupeTopShared = useSharedValue(16);
  const loupeParallaxX = useSharedValue(0);
  const loupeParallaxY = useSharedValue(0);
  const loupeZoomShared = useSharedValue<ContactSheetLoupeZoom>(1);
  const scrollOffsetShared = useSharedValue(0);
  const lastHitIndexShared = useSharedValue(-1);

  useEffect(() => {
    loupeZoomShared.value = loupeZoom;
  }, [loupeZoom, loupeZoomShared]);

  const hdDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listScrollRef = useRef<GestureScrollView | null>(null);
  const nativeListGesture = listScrollRef as unknown as ExternalBlockingGestureTarget;

  const sheetMetrics = useMemo(
    () => buildContactSheetMetrics(viewportWidth, columns),
    [columns, viewportWidth],
  );

  const rows = useMemo<ContactSheetRow[]>(() => {
    const out: ContactSheetRow[] = [];
    for (let i = 0; i < images.length; i += columns) {
      out.push({
        rowIndex: Math.floor(i / columns),
        startIndex: i,
        items: images.slice(i, i + columns),
      });
    }
    return out;
  }, [columns, images]);

  const pickedSet = useMemo(() => new Set(pickedIds), [pickedIds]);
  const pickedAssets = useMemo(
    () =>
      pickedIds
        .map((id) => images.find((img) => img.id === id))
        .filter((img): img is ImageListItem => Boolean(img)),
    [images, pickedIds],
  );
  const pickedPhotos = useMemo(
    () => pickedAssets.filter((img) => img.mediaType !== 'video'),
    [pickedAssets],
  );
  const canComparePicked = pickedPhotos.length >= 2;
  const pickedIpIds = useMemo(() => [...new Set(pickedAssets.map((a) => a.ipId))], [pickedAssets]);
  const canStackPicked = pickedAssets.length >= 2 && pickedIpIds.length === 1;

  const clearStackUndoSnapshot = useCallback(() => {
    stackUndoSnapshotRef.current = null;
    if (stackUndoTimerRef.current) {
      clearTimeout(stackUndoTimerRef.current);
      stackUndoTimerRef.current = null;
    }
  }, []);

  const clearHdDebounce = useCallback(() => {
    if (hdDebounceTimerRef.current) {
      clearTimeout(hdDebounceTimerRef.current);
      hdDebounceTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!visible) {
      clearHdDebounce();
      setLoupeActiveIndex(null);
      setLoupeHdIndex(null);
      setPickMode(false);
      setPickedIds([]);
      setComparePair(null);
      loupeVisibleShared.value = 0;
      lastHitIndexShared.value = -1;
      scrollOffsetShared.value = 0;
    }
  }, [clearHdDebounce, lastHitIndexShared, loupeVisibleShared, scrollOffsetShared, visible]);

  useEffect(() => {
    return () => {
      clearHdDebounce();
      clearStackUndoSnapshot();
    };
  }, [clearHdDebounce, clearStackUndoSnapshot, space]);

  const activateLoupeAtIndexJS = useCallback(
    (index: number | null, isInitialActivation: boolean) => {
      clearHdDebounce();
      if (index == null || index < 0 || index >= images.length) {
        setLoupeActiveIndex(null);
        setLoupeHdIndex(null);
        return;
      }
      setLoupeActiveIndex(index);
      setLoupeHdIndex(null);
      if (isInitialActivation) {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      } else {
        void Haptics.selectionAsync().catch(() => {});
      }
      hdDebounceTimerRef.current = setTimeout(() => {
        setLoupeHdIndex(index);
      }, LOUPE_HD_DEBOUNCE_MS);
    },
    [clearHdDebounce, images.length],
  );

  const dismissLoupeJS = useCallback(() => {
    clearHdDebounce();
    setLoupeActiveIndex(null);
    setLoupeHdIndex(null);
  }, [clearHdDebounce]);

  const loupePanGesture = useMemo(() => {
    const itemCount = images.length;
    const m = sheetMetrics;
    const stageH = stageHeight;
    const vpW = viewportWidth;

    const updateLoupeWorklet = (x: number, y: number, isStart: boolean) => {
      'worklet';
      const pos = resolveLoupeFramePosition(
        x,
        y,
        vpW,
        stageH,
        8,
        Math.max(insets.bottom, 12),
        LOUPE_SIZE,
        LOUPE_TOTAL_HEIGHT,
        52,
      );
      loupeLeftShared.value = pos.left;
      loupeTopShared.value = pos.top;

      const hit = resolveContactSheetIndexAtPoint(x, y, scrollOffsetShared.value, itemCount, m);
      if (hit !== null) {
        // Gentle ±12% damped parallax within current cell for 2.0x preset (prevents 68dp cell jitter)
        const col = hit % m.columns;
        const row = Math.floor(hit / m.columns);
        const cellOriginX = m.horizontalPadding + col * (m.cellWidth + m.gap);
        const cellOriginY = m.topPadding + row * m.rowHeight - scrollOffsetShared.value;
        const relX = Math.max(-1, Math.min(1, ((x - cellOriginX) / Math.max(1, m.cellWidth) - 0.5) * 2));
        const relY = Math.max(-1, Math.min(1, ((y - cellOriginY) / Math.max(1, m.cellWidth) - 0.5) * 2));
        const maxShift = LOUPE_SIZE * 0.12;
        loupeParallaxX.value = -relX * maxShift;
        loupeParallaxY.value = -relY * maxShift;
      } else {
        loupeParallaxX.value = 0;
        loupeParallaxY.value = 0;
      }
      if (hit !== null && (isStart || hit !== lastHitIndexShared.value)) {
        lastHitIndexShared.value = hit;
        runOnJS(activateLoupeAtIndexJS)(hit, isStart);
      } else if (hit === null && isStart) {
        lastHitIndexShared.value = -1;
        runOnJS(activateLoupeAtIndexJS)(null, true);
      }
    };

    return Gesture.Pan()
      .activateAfterLongPress(220)
      .blocksExternalGesture(nativeListGesture)
      .onStart((e) => {
        'worklet';
        updateLoupeWorklet(e.x, e.y, true);
        loupeVisibleShared.value = withSpring(1, { damping: 20, stiffness: 320 });
      })
      .onUpdate((e) => {
        'worklet';
        updateLoupeWorklet(e.x, e.y, false);
      })
      .onFinalize(() => {
        'worklet';
        loupeVisibleShared.value = withTiming(0, { duration: 120 });
        loupeParallaxX.value = 0;
        loupeParallaxY.value = 0;
        lastHitIndexShared.value = -1;
        runOnJS(dismissLoupeJS)();
      });
  }, [
    activateLoupeAtIndexJS,
    dismissLoupeJS,
    images.length,
    insets.bottom,
    lastHitIndexShared,
    loupeLeftShared,
    loupeParallaxX,
    loupeParallaxY,
    loupeTopShared,
    loupeVisibleShared,
    nativeListGesture,
    scrollOffsetShared,
    sheetMetrics,
    stageHeight,
    viewportWidth,
  ]);

  const loupeAnimStyle = useAnimatedStyle(() => ({
    opacity: loupeVisibleShared.value,
    transform: [
      { translateX: loupeLeftShared.value },
      { translateY: loupeTopShared.value },
      { scale: 0.92 + loupeVisibleShared.value * 0.08 },
    ],
  }));

  const loupeInnerZoomStyle = useAnimatedStyle(() => ({
    transform:
      loupeZoomShared.value === 2
        ? [
            { translateX: loupeParallaxX.value },
            { translateY: loupeParallaxY.value },
            { scale: 2 },
          ]
        : [{ translateX: 0 }, { translateY: 0 }, { scale: 1 }],
  }));

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      scrollOffsetShared.value = event.nativeEvent.contentOffset.y;
    },
    [scrollOffsetShared],
  );

  const renderScrollComponent = useCallback(
    (props: ScrollViewProps) => (
      <ContactSheetScrollView {...props} listScrollRef={listScrollRef} />
    ),
    [],
  );

  const handleFramePress = useCallback(
    (asset: ImageListItem) => {
      if (pickMode) {
        void Haptics.selectionAsync().catch(() => {});
        setPickedIds((prev) =>
          prev.includes(asset.id) ? prev.filter((id) => id !== asset.id) : [...prev, asset.id],
        );
        return;
      }
      onSelectImage(asset.id);
    },
    [onSelectImage, pickMode],
  );

  const handleCreateStackFromPicked = useCallback(async () => {
    if (!canStackPicked || isCreatingStack) return;
    setIsCreatingStack(true);
    try {
      const created = await runWithDatabaseSpace(space, (db) =>
        assetStackRepository.createOrMergeStack(
          db,
          pickedAssets.map((a) => a.id),
        ),
      );
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setPickedIds([]);
      setPickMode(false);
      onChanged?.();

      clearStackUndoSnapshot();
      stackUndoSnapshotRef.current = created.rollbackSnapshot;
      stackUndoTimerRef.current = setTimeout(() => {
        stackUndoSnapshotRef.current = null;
        stackUndoTimerRef.current = null;
      }, 5400);

      showUndoSnackbar({
        message: `已合为版本叠栈（共 ${created.members.length} 版）`,
        undoLabel: '撤销',
        durationMs: 5200,
        onUndo: () => {
          const snapshot = stackUndoSnapshotRef.current;
          clearStackUndoSnapshot();
          if (!snapshot) return;
          void runWithDatabaseSpace(space, (db) =>
            assetStackRepository.restoreMergeRollbackSnapshot(db, snapshot),
          )
            .then(() => {
              onChanged?.();
              onToast?.('已还原叠栈合并');
            })
            .catch(() => {
              onToast?.('撤销叠栈失败');
            });
        },
      });
    } catch (error) {
      onToast?.(error instanceof Error ? error.message : '创建叠栈失败');
    } finally {
      setIsCreatingStack(false);
    }
  }, [canStackPicked, clearStackUndoSnapshot, isCreatingStack, onChanged, onToast, pickedAssets, showUndoSnackbar, space]);

  const renderRow = useCallback(
    ({ item: row }: ListRenderItemInfo<ContactSheetRow>) => (
      <View
        style={[
          styles.sheetRow,
          {
            gap: sheetMetrics.gap,
            height: sheetMetrics.rowHeight,
            paddingBottom: sheetMetrics.rowGap,
            paddingHorizontal: sheetMetrics.horizontalPadding,
          },
        ]}
      >
        {row.items.map((asset, colIdx) => {
          const globalIndex = row.startIndex + colIdx;
          const isLoupeTarget = loupeActiveIndex === globalIndex;
          const isPicked = pickedSet.has(asset.id);
          const thumbUri =
            asset.coverThumbnailFileUri?.trim() ||
            asset.thumbnailFileUri?.trim() ||
            asset.originalFileUri;
          return (
            <Pressable
              accessibilityLabel={`底片 ${formatFilmFrameCode(globalIndex)} ${asset.originalFilename}`}
              accessibilityRole="button"
              key={asset.id}
              onPress={() => handleFramePress(asset)}
              style={[
                styles.frameCell,
                { width: sheetMetrics.cellWidth, height: sheetMetrics.cellHeight },
              ]}
            >
              <View
                style={[
                  styles.frameWindow,
                  { width: sheetMetrics.cellWidth, height: sheetMetrics.cellWidth },
                  isLoupeTarget && styles.frameWindowLoupeActive,
                  isPicked && styles.frameWindowPicked,
                ]}
              >
                <SecureImage
                  contentFit="cover"
                  decodeTargetSize={{ width: 220, height: 220 }}
                  recyclingKey={`cs-${asset.id}`}
                  space={space}
                  style={styles.frameImg}
                  transition={0}
                  uri={thumbUri}
                />
                {asset.mediaType === 'video' ? (
                  <View pointerEvents="none" style={styles.videoGlyph}>
                    <Ionicons color={colors.gallery.darkroomInk} name="play" size={9} />
                  </View>
                ) : null}
                {asset.stackCount && asset.stackCount >= 2 ? (
                  <View pointerEvents="none" style={styles.miniStackTag}>
                    <Text style={styles.miniStackText}>
                      {String(asset.stackCount).padStart(2, '0')}
                    </Text>
                  </View>
                ) : null}
                {isPicked ? (
                  <View pointerEvents="none" style={styles.pickCheckBadge}>
                    <Ionicons color={colors.gallery.darkroomBg} name="checkmark" size={10} />
                  </View>
                ) : null}
              </View>
              <View style={styles.frameLabelRow}>
                <Text numberOfLines={1} style={styles.frameCodeText}>
                  {formatFilmFrameCode(globalIndex)}
                </Text>
                {asset.isFavorite ? <View style={styles.frameFavDot} /> : null}
              </View>
            </Pressable>
          );
        })}
      </View>
    ),
    [handleFramePress, loupeActiveIndex, pickedSet, sheetMetrics, space],
  );

  const getRowLayout = useCallback(
    (_: unknown, index: number) => ({
      index,
      length: sheetMetrics.rowHeight,
      offset: sheetMetrics.topPadding + sheetMetrics.rowHeight * index,
    }),
    [sheetMetrics.rowHeight, sheetMetrics.topPadding],
  );

  const activeLoupeAsset =
    loupeActiveIndex != null && loupeActiveIndex >= 0 && loupeActiveIndex < images.length
      ? images[loupeActiveIndex]
      : null;
  const activeLoupeThumbUri =
    activeLoupeAsset?.coverThumbnailFileUri?.trim() ||
    activeLoupeAsset?.thumbnailFileUri?.trim() ||
    activeLoupeAsset?.originalFileUri ||
    '';
  const shouldUseHdLoupe =
    loupeHdIndex != null &&
    loupeHdIndex === loupeActiveIndex &&
    activeLoupeAsset != null &&
    activeLoupeAsset.mediaType !== 'video' &&
    Boolean(activeLoupeAsset.originalFileUri?.trim());
  const activeLoupeUri = shouldUseHdLoupe
    ? activeLoupeAsset!.originalFileUri
    : activeLoupeThumbUri;

  return (
    <InWindowModal
      animationType="fade"
      onRequestClose={onClose}
      overlayOrder={42}
      visible={visible}
    >
      <View style={styles.root}>
        {/* Top Darkroom Control Rail */}
        <View style={[styles.topBar, { paddingTop: Math.max(statusBarTop + spacing[1], spacing[4]) }]}>
          <Pressable
            accessibilityLabel="关闭 35mm 光学接触表"
            accessibilityRole="button"
            hitSlop={10}
            onPress={onClose}
            style={({ pressed }) => [styles.topIconBtn, pressed && styles.pressed]}
          >
            <Ionicons color={colors.gallery.darkroomInk} name="close" size={20} />
          </Pressable>

          <View style={styles.titleBlock}>
            <Text numberOfLines={1} style={styles.titleText}>
              {title || '35MM 接触表'}
            </Text>
            <Text style={styles.subtitleText}>
              {String(images.length).padStart(2, '0')} FRAMES · 长按唤出光学放大镜
            </Text>
          </View>

          <View style={styles.topControls}>
            <Pressable
              accessibilityLabel={`切换放大镜倍率，当前 ${loupeZoom}.0x`}
              accessibilityRole="button"
              onPress={() => {
                void Haptics.selectionAsync().catch(() => {});
                setLoupeZoom((z) => (z === 1 ? 2 : 1));
              }}
              style={({ pressed }) => [
                styles.controlChip,
                loupeZoom === 2 && styles.controlChipActive,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.controlChipText, loupeZoom === 2 && styles.controlChipTextActive]}>
                {loupeZoom}.0×
              </Text>
            </Pressable>

            <Pressable
              accessibilityLabel={`切换列数，当前 ${columns} 列`}
              accessibilityRole="button"
              onPress={() => {
                void Haptics.selectionAsync().catch(() => {});
                setColumns((c) => (c === 4 ? 5 : 4));
              }}
              style={({ pressed }) => [styles.controlChip, pressed && styles.pressed]}
            >
              <Text style={styles.controlChipText}>{columns}列</Text>
            </Pressable>

            <Pressable
              accessibilityLabel={pickMode ? '退出选片模式' : '开启选片模式'}
              accessibilityRole="button"
              accessibilityState={{ selected: pickMode }}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => {});
                setPickMode((prev) => {
                  if (prev) setPickedIds([]);
                  return !prev;
                });
              }}
              style={({ pressed }) => [
                styles.controlChip,
                pickMode && styles.controlChipActive,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.controlChipText, pickMode && styles.controlChipTextActive]}>
                选片
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Contact Sheet Grid + Pure Native Loupe Gesture Stage */}
        <GestureDetector gesture={loupePanGesture}>
          <View
            collapsable={false}
            onLayout={(e) => {
              const nextH = e.nativeEvent.layout.height;
              if (nextH > 0) setStageHeight(nextH);
            }}
            style={styles.stage}
          >
            <FlatList
              contentContainerStyle={{
                paddingTop: sheetMetrics.topPadding,
                paddingBottom: Math.max(insets.bottom + (pickMode ? 76 : 28), 32),
              }}
              data={rows}
              extraData={{ loupeActiveIndex, pickedIds }}
              getItemLayout={getRowLayout}
              initialNumToRender={10}
              key={`cs-cols-${columns}`}
              keyExtractor={(row) => `row-${row.rowIndex}`}
              ListFooterComponent={
                isLoadingMore ? (
                  <View style={styles.loadMoreWrap}>
                    <ActivityIndicator color={colors.gallery.darkroomMuted} size="small" />
                  </View>
                ) : null
              }
              maxToRenderPerBatch={10}
              onEndReached={hasMore && !isLoadingMore ? onLoadMore : undefined}
              onEndReachedThreshold={0.45}
              onScroll={handleScroll}
              removeClippedSubviews={false}
              renderItem={renderRow}
              renderScrollComponent={renderScrollComponent}
              scrollEventThrottle={16}
              showsVerticalScrollIndicator={false}
              windowSize={7}
            />

            {/* Floating Optical Loupe Lens */}
            {activeLoupeAsset ? (
              <Animated.View pointerEvents="none" style={[styles.loupeShell, loupeAnimStyle]}>
                <View style={styles.loupeLens}>
                  <Animated.View style={[styles.loupeImg, loupeInnerZoomStyle]}>
                    <SecureImage
                      contentFit={loupeZoom === 1 ? 'contain' : 'cover'}
                      decodeTargetSize={
                        shouldUseHdLoupe ? { width: 720, height: 720 } : { width: 280, height: 280 }
                      }
                      placeholder={activeLoupeThumbUri ? { uri: activeLoupeThumbUri } : undefined}
                      recyclingKey={`loupe-${activeLoupeAsset.id}-${loupeZoom}`}
                      space={space}
                      style={styles.loupeImg}
                      transition={0}
                      uri={activeLoupeUri}
                    />
                  </Animated.View>
                  {/* Subtle optical center reticle tick */}
                  <View style={styles.loupeCrossH} />
                  <View style={styles.loupeCrossV} />
                </View>
                <View style={styles.loupeReadout}>
                  <Text numberOfLines={1} style={styles.loupeReadoutText}>
                    {formatFilmFrameCode(loupeActiveIndex ?? 0)} · {activeLoupeAsset.width}×
                    {activeLoupeAsset.height}
                    {activeLoupeAsset.isFavorite ? ' · ★' : ''}
                    {loupeZoom === 2 ? ' · 2×' : ''}
                  </Text>
                </View>
              </Animated.View>
            ) : null}
          </View>
        </GestureDetector>

        {/* Bottom Pick Action Dock */}
        {pickMode ? (
          <View
            style={[
              styles.pickDock,
              { paddingBottom: Math.max(insets.bottom + spacing[2], spacing[3]) },
            ]}
          >
            <Text style={styles.pickCountText}>
              已选 {String(pickedAssets.length).padStart(2, '0')} 张
            </Text>
            <View style={styles.pickActions}>
              <Pressable
                disabled={!canComparePicked}
                onPress={() => {
                  if (!canComparePicked) return;
                  setComparePair({
                    a: pickedPhotos[0],
                    b: pickedPhotos[1],
                    candidates: pickedPhotos,
                  });
                }}
                style={({ pressed }) => [
                  styles.pickBtn,
                  !canComparePicked && styles.pickBtnDisabled,
                  pressed && styles.pressed,
                ]}
              >
                <Ionicons color={colors.gallery.darkroomInk} name="contrast-outline" size={14} />
                <Text style={styles.pickBtnText}>灯箱对比</Text>
              </Pressable>

              <Pressable
                disabled={!canStackPicked || isCreatingStack}
                onPress={() => void handleCreateStackFromPicked()}
                style={({ pressed }) => [
                  styles.pickBtn,
                  (!canStackPicked || isCreatingStack) && styles.pickBtnDisabled,
                  pressed && styles.pressed,
                ]}
              >
                <Ionicons color={colors.gallery.darkroomInk} name="layers-outline" size={14} />
                <Text style={styles.pickBtnText}>
                  {isCreatingStack ? '建栈中' : '叠为版本栈'}
                </Text>
              </Pressable>

              {pickedAssets.length > 0 ? (
                <Pressable
                  onPress={() => setPickedIds([])}
                  style={({ pressed }) => [styles.pickClearBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.pickClearText}>清空</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        ) : null}

        <LightboxCompareModal
          candidates={comparePair?.candidates}
          imageA={comparePair?.a ?? null}
          imageB={comparePair?.b ?? null}
          onClose={() => setComparePair(null)}
          onMutated={onChanged}
          onOpenViewer={(img) => onSelectImage(img.id)}
          onToast={onToast}
          space={space}
          visible={Boolean(comparePair)}
        />

        <PersonalStealthCurtain space={space} />
      </View>
    </InWindowModal>
  );
});

const styles = StyleSheet.create({
  root: {
    backgroundColor: colors.gallery.darkroomBg,
    flex: 1,
  },
  topBar: {
    alignItems: 'center',
    borderBottomColor: colors.gallery.spineLineDark,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: spacing[2],
    paddingHorizontal: spacing[2],
  },
  topIconBtn: {
    alignItems: 'center',
    height: metrics.minTouchSize,
    justifyContent: 'center',
    width: metrics.minTouchSize,
  },
  titleBlock: {
    flex: 1,
    gap: 2,
    marginRight: spacing[2],
  },
  titleText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.base,
    fontSize: 13.5,
    fontWeight: '600',
  },
  subtitleText: {
    color: colors.gallery.darkroomMuted,
    fontFamily: typography.family.mono,
    fontSize: 9.5,
    fontVariant: ['tabular-nums'],
    letterSpacing: 0.4,
  },
  topControls: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 5,
  },
  controlChip: {
    alignItems: 'center',
    borderColor: 'rgba(255, 255, 255, 0.2)',
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
    minHeight: 28,
    paddingHorizontal: 7,
  },
  controlChipActive: {
    backgroundColor: colors.gallery.darkroomInk,
    borderColor: colors.gallery.darkroomInk,
  },
  controlChipText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.mono,
    fontSize: 10.5,
    fontVariant: ['tabular-nums'],
  },
  controlChipTextActive: {
    color: colors.gallery.darkroomBg,
    fontWeight: '600',
  },
  stage: {
    flex: 1,
    position: 'relative',
  },
  sheetRow: {
    flexDirection: 'row',
  },
  frameCell: {
    overflow: 'hidden',
  },
  frameWindow: {
    backgroundColor: colors.gallery.darkroomSurface,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    position: 'relative',
  },
  frameWindowLoupeActive: {
    borderColor: colors.gallery.darkroomInk,
    borderWidth: 1.5,
  },
  frameWindowPicked: {
    borderColor: colors.gallery.darkroomInk,
    borderWidth: 1.5,
  },
  frameImg: {
    height: '100%',
    width: '100%',
  },
  videoGlyph: {
    alignItems: 'center',
    backgroundColor: 'rgba(10, 10, 12, 0.72)',
    borderRadius: 2,
    bottom: 3,
    height: 15,
    justifyContent: 'center',
    left: 3,
    position: 'absolute',
    width: 15,
  },
  miniStackTag: {
    backgroundColor: 'rgba(10, 10, 12, 0.76)',
    borderRadius: 2,
    paddingHorizontal: 3,
    paddingVertical: 1,
    position: 'absolute',
    right: 3,
    top: 3,
  },
  miniStackText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.mono,
    fontSize: 8,
    fontVariant: ['tabular-nums'],
  },
  pickCheckBadge: {
    alignItems: 'center',
    backgroundColor: colors.gallery.darkroomInk,
    borderRadius: radius.pill,
    height: 16,
    justifyContent: 'center',
    left: 3,
    position: 'absolute',
    top: 3,
    width: 16,
  },
  frameLabelRow: {
    alignItems: 'center',
    flexDirection: 'row',
    height: 16,
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  frameCodeText: {
    color: colors.gallery.darkroomMuted,
    fontFamily: typography.family.mono,
    fontSize: 8.5,
    fontVariant: ['tabular-nums'],
    letterSpacing: 0.4,
  },
  frameFavDot: {
    backgroundColor: colors.semantic.favorite,
    borderRadius: 2,
    height: 4,
    width: 4,
  },
  loadMoreWrap: {
    alignItems: 'center',
    paddingVertical: spacing[4],
  },
  loupeShell: {
    backgroundColor: '#0E0E11',
    borderColor: 'rgba(255, 255, 255, 0.88)',
    borderRadius: 6,
    borderWidth: 1,
    elevation: 16,
    left: 0,
    overflow: 'hidden',
    position: 'absolute',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.55,
    shadowRadius: 18,
    top: 0,
    width: LOUPE_SIZE,
    zIndex: 40,
  },
  loupeLens: {
    alignItems: 'center',
    backgroundColor: '#0E0E11',
    height: LOUPE_SIZE,
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
    width: LOUPE_SIZE,
  },
  loupeImg: {
    height: '100%',
    width: '100%',
  },
  loupeImgZoom2x: {
    transform: [{ scale: 1.75 }],
  },
  loupeCrossH: {
    backgroundColor: 'rgba(255, 255, 255, 0.24)',
    height: StyleSheet.hairlineWidth,
    position: 'absolute',
    width: 14,
  },
  loupeCrossV: {
    backgroundColor: 'rgba(255, 255, 255, 0.24)',
    height: 14,
    position: 'absolute',
    width: StyleSheet.hairlineWidth,
  },
  loupeReadout: {
    alignItems: 'center',
    backgroundColor: '#09090B',
    borderTopColor: 'rgba(255, 255, 255, 0.14)',
    borderTopWidth: StyleSheet.hairlineWidth,
    height: LOUPE_READOUT_HEIGHT,
    justifyContent: 'center',
    paddingHorizontal: spacing[2],
  },
  loupeReadoutText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.mono,
    fontSize: 9.5,
    fontVariant: ['tabular-nums'],
    letterSpacing: 0.4,
  },
  pickDock: {
    alignItems: 'center',
    backgroundColor: colors.gallery.darkroomSurface,
    borderTopColor: colors.gallery.spineLineDark,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: spacing[4],
    paddingTop: spacing[3],
  },
  pickCountText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.mono,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  pickActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
  },
  pickBtn: {
    alignItems: 'center',
    borderColor: 'rgba(255, 255, 255, 0.22)',
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 5,
    minHeight: 32,
    paddingHorizontal: spacing[2],
  },
  pickBtnDisabled: {
    opacity: 0.36,
  },
  pickBtnText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.mono,
    fontSize: 10.5,
  },
  pickClearBtn: {
    paddingHorizontal: spacing[1.5],
    paddingVertical: 6,
  },
  pickClearText: {
    color: colors.gallery.darkroomMuted,
    fontFamily: typography.family.mono,
    fontSize: 10.5,
  },
  pressed: {
    opacity: 0.72,
  },
});
