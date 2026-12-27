import { Ionicons } from '@expo/vector-icons';
import * as FileSystem from 'expo-file-system/legacy';
import * as Haptics from 'expo-haptics';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Rect } from 'react-native-svg';

import {
  imageRepository,
  runWithDatabaseSpace,
  type ChromaticHarpSourceItem,
  type PixorySpace,
} from '../../database';
import { typography } from '../../design/tokens';
import { saveImageToSystemAlbum } from '../../services/mediaLibraryService';
import {
  computeHarpColorDistribution,
  computeHarpStringWave,
  downsampleHarpStrings,
  resolveHarpScrubIndex,
  sortChromaticHarpItems,
  type ChromaticHarpSortMode,
  type HarpRenderedString,
} from '../../utils/chromaticHarpMath';
import type { GlobalExhibitionPoolFilter } from '../../utils/exhibitionHubRegistry';
import { formatImageAssetCode } from '../../utils/imageAssetCode';
import { getSafeCaptureRef } from '../../utils/viewShotRuntime';
import { InWindowModal } from '../InWindowModal';
import { SecureImage } from '../SecureImage';

const SORT_OPTIONS: ReadonlyArray<{ id: ChromaticHarpSortMode; label: string }> = [
  { id: 'timeline', label: '时间年轮' },
  { id: 'oklab-hue', label: '光谱色环' },
  { id: 'luminance', label: '暗房明度' },
];

const HARP_STRING_CAP = 128; // Smooth 60/120fps animated wave strings; still scrubs full 1..3000 items.

const HarpStringPluck = memo(function HarpStringPluck({
  stringItem,
  stringWidth,
  harpHeight,
  centerX,
  fingerXSV,
  touchWeightSV,
  reducedMotion,
}: {
  stringItem: HarpRenderedString;
  stringWidth: number;
  harpHeight: number;
  centerX: number;
  fingerXSV: SharedValue<number>;
  touchWeightSV: SharedValue<number>;
  reducedMotion: boolean;
}) {
  const animStyle = useAnimatedStyle(() => {
    const w = touchWeightSV.value;
    if (reducedMotion || w <= 0.002) {
      return {
        opacity: 0.92,
        transform: [],
      };
    }
    const wave = computeHarpStringWave(centerX, fingerXSV.value, true, 28, 22);
    return {
      transform: [
        { translateX: wave.spreadX * w },
        { translateY: wave.liftY * w },
        { scaleY: 1 + wave.glow * 0.08 * w },
      ],
      opacity: 0.92 * (1 - w) + (0.62 + wave.glow * 0.38) * w,
    };
  });

  return (
    <Animated.View
      style={[
        styles.stringBar,
        {
          width: Math.max(1.5, stringWidth),
          height: harpHeight,
          backgroundColor: stringItem.hex,
        },
        animStyle,
      ]}
    />
  );
});

export interface ChromaticHarpModalProps {
  visible: boolean;
  space: PixorySpace;
  ipId?: number | null;
  filter?: GlobalExhibitionPoolFilter;
  title: string;
  onClose: () => void;
  onOpenImage?: (item: { id: number; ipId: number }) => void;
  onToast: (message: string) => void;
}

/**
 * Interactive Chromatic Barcode Harp (WP4):
 * - Compresses up to 3,000 artworks into vertical barcode strings across the stage.
 * - Scrubbing across strings triggers a 60/120fps Gaussian wave lift + throttled haptic ticks
 *   while updating a SINGLE floating `<SecureImage>` preview frame (zero multi-image churn).
 * - Includes one-tap Swiss DNA poster capture via safe native `react-native-view-shot`.
 */
export const ChromaticHarpModal = memo(function ChromaticHarpModal({
  visible,
  space,
  ipId,
  filter,
  title,
  onClose,
  onOpenImage,
  onToast,
}: ChromaticHarpModalProps) {
  const insets = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const reducedMotion = useReducedMotion();

  const posterRef = useRef<View>(null);
  const [sortMode, setSortMode] = useState<ChromaticHarpSortMode>('oklab-hue');
  const [rawItems, setRawItems] = useState<ChromaticHarpSourceItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [isExporting, setIsExporting] = useState(false);

  const fingerXSV = useSharedValue(-999);
  const touchWeightSV = useSharedValue(0);
  const lastIndexRef = useRef(-1);
  const lastHapticAtRef = useRef(0);

  // Reset ephemeral state on privacy space switch.
  useEffect(() => {
    setRawItems([]);
    setActiveIndex(0);
    lastIndexRef.current = -1;
  }, [space]);

  useEffect(() => {
    lastIndexRef.current = -1;
  }, [rawItems, sortMode]);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    setIsLoading(true);
    void runWithDatabaseSpace(space, (db) =>
      imageRepository.listChromaticHarpItems(db, {
        ipId: ipId ?? null,
        filter,
        limit: 2400,
      }),
    )
      .then((rows) => {
        if (!cancelled) {
          setRawItems(rows);
          setActiveIndex(Math.floor(rows.length * 0.5));
          lastIndexRef.current = -1;
        }
      })
      .catch(() => {
        if (!cancelled) setRawItems([]);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filter, ipId, space, visible]);

  const sortedItems = useMemo(
    () => sortChromaticHarpItems(rawItems, sortMode),
    [rawItems, sortMode],
  );

  const renderedStrings = useMemo(
    () => downsampleHarpStrings(sortedItems, HARP_STRING_CAP),
    [sortedItems],
  );

  const colorStats = useMemo(
    () => computeHarpColorDistribution(sortedItems, 3),
    [sortedItems],
  );

  const harpStageWidth = Math.max(200, screenWidth - 32);
  const harpStageHeight = Math.max(160, Math.min(300, Math.round(screenHeight * 0.36)));
  const stringStepWidth = renderedStrings.length > 0 ? harpStageWidth / renderedStrings.length : harpStageWidth;

  const activeItem = sortedItems[Math.max(0, Math.min(sortedItems.length - 1, activeIndex))] ?? null;

  const commitScrubX = useCallback(
    (localX: number) => {
      if (sortedItems.length === 0) return;
      const ratio = Math.max(0, Math.min(1, localX / harpStageWidth));
      const idx = resolveHarpScrubIndex(ratio, sortedItems.length);
      if (idx !== lastIndexRef.current && idx >= 0) {
        lastIndexRef.current = idx;
        setActiveIndex(idx);
        const now = Date.now();
        if (now - lastHapticAtRef.current >= 22) {
          lastHapticAtRef.current = now;
          void Haptics.selectionAsync().catch(() => undefined);
        }
      }
    },
    [harpStageWidth, sortedItems.length],
  );

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .minDistance(0)
        .onBegin((e) => {
          'worklet';
          cancelAnimation(touchWeightSV);
          touchWeightSV.value = 1;
          fingerXSV.value = e.x;
          runOnJS(commitScrubX)(e.x);
        })
        .onUpdate((e) => {
          'worklet';
          fingerXSV.value = e.x;
          runOnJS(commitScrubX)(e.x);
        })
        .onFinalize(() => {
          'worklet';
          touchWeightSV.value = withTiming(0, { duration: 220 });
        }),
    [commitScrubX, fingerXSV, touchWeightSV],
  );

  const handleExportPoster = useCallback(async () => {
    if (sortedItems.length === 0 || isExporting) return;
    const captureRef = getSafeCaptureRef();
    if (!captureRef) {
      onToast('当前安装包不支持原生成图截图');
      return;
    }
    if (space === 'personal') {
      onToast('隐私空间基因海报已阻止直接写入系统相册以防外泄');
      return;
    }
    setIsExporting(true);
    let tmpUri: string | null = null;
    try {
      // Deterministically wait for the lazy-mounted on-screen poster surface to mount and paint.
      const mountDeadline = Date.now() + 450;
      while (!posterRef.current && Date.now() < mountDeadline) {
        await new Promise<void>((r) => setTimeout(r, 24));
      }
      await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
      if (!posterRef.current) {
        onToast('海报画布尚未就绪，请重试');
        return;
      }
      tmpUri = await captureRef(posterRef.current, {
        format: 'png',
        quality: 1,
        width: 1440,
        height: 1920,
        result: 'tmpfile',
      });
      await saveImageToSystemAlbum(tmpUri, null, 'Pixory');
      onToast('已保存《视觉基因年轮》1440×1920 海报至系统相册');
    } catch {
      onToast('海报导出失败，请重试');
    } finally {
      if (tmpUri) {
        await FileSystem.deleteAsync(tmpUri, { idempotent: true }).catch(() => undefined);
      }
      setIsExporting(false);
    }
  }, [isExporting, onToast, sortedItems.length, space]);

  const pinAnimStyle = useAnimatedStyle(() => ({
    opacity: 0.92 - touchWeightSV.value * 0.37,
    transform: [{ translateY: -14 * touchWeightSV.value }],
  }));

  const previewUri = activeItem?.coverThumbnailFileUri || activeItem?.thumbnailFileUri || activeItem?.originalFileUri || '';
  const activeHex = activeItem?.dominantHex?.toUpperCase() ?? '#4B4E57';
  const swatchRatio =
    sortedItems.length <= 1
      ? 0.5
      : Math.max(0, Math.min(1, activeIndex / (sortedItems.length - 1)));
  const activeDateLabel = activeItem?.createdAt ? activeItem.createdAt.slice(0, 10) : '';

  if (!visible) {
    return null;
  }

  return (
    <InWindowModal
      animationType="fade"
      onRequestClose={isExporting ? () => undefined : onClose}
      overlayOrder={38}
      statusBarTranslucent
      transparent
      visible={visible}
    >
      <View
        style={[
          styles.root,
          {
            paddingTop: Math.max(insets.top + 10, 22),
            paddingBottom: Math.max(insets.bottom + 14, 24),
          },
        ]}
      >
        {/* Minimal darkroom top bar */}
        <View style={styles.topBar}>
          <Pressable
            accessibilityLabel="退出色带琴弦"
            accessibilityRole="button"
            disabled={isExporting}
            hitSlop={10}
            onPress={onClose}
            style={[styles.iconBtn, isExporting && styles.pressed]}
          >
            <Ionicons color="#F4F4F2" name="close" size={20} />
          </Pressable>
          <View style={styles.titleBlock}>
            <Text numberOfLines={1} style={styles.titleText}>
              {title}
            </Text>
            <Text style={styles.subtitleMono}>
              {`CHROMATIC HARP · ${String(sortedItems.length).padStart(4, '0')} PLATES`}
            </Text>
          </View>
          <Pressable
            accessibilityLabel="导出基因年轮海报"
            accessibilityRole="button"
            disabled={isExporting || sortedItems.length === 0}
            onPress={() => void handleExportPoster()}
            style={({ pressed }) => [styles.posterBtn, pressed && styles.pressed]}
          >
            {isExporting ? (
              <ActivityIndicator color="#101012" size="small" />
            ) : (
              <Ionicons color="#101012" name="download-outline" size={14} />
            )}
            <Text style={styles.posterBtnText}>海报</Text>
          </Pressable>
        </View>

        {/* Single-instance floating preview frame */}
        <View style={styles.previewZone}>
          {isLoading ? (
            <ActivityIndicator color="#F4F4F2" size="small" />
          ) : activeItem && previewUri ? (
            <Pressable
              accessibilityLabel="打开当前作品原图"
              accessibilityRole="button"
              onPress={() => onOpenImage?.({ id: activeItem.id, ipId: activeItem.ipId })}
              style={styles.previewCard}
            >
              <View style={styles.previewImageFrame}>
                <SecureImage
                  contentFit="contain"
                  space={space}
                  style={styles.previewImage}
                  transition={0}
                  uri={previewUri}
                />
              </View>
              <View style={styles.previewMetaRow}>
                <View style={[styles.hexDot, { backgroundColor: activeHex }]} />
                <Text style={styles.metaMono}>{activeHex}</Text>
                <Text style={styles.metaDivider}>·</Text>
                <Text style={styles.metaMono}>
                  {`${String(activeIndex + 1).padStart(3, '0')} / ${sortedItems.length}`}
                </Text>
                <Text style={styles.metaDivider}>·</Text>
                <Text numberOfLines={1} style={styles.metaCode}>
                  {formatImageAssetCode({
                    id: activeItem.id,
                    ipId: activeItem.ipId,
                    width: activeItem.width,
                    height: activeItem.height,
                  })}
                </Text>
              </View>
              <Text numberOfLines={1} style={styles.previewTitle}>
                {activeDateLabel
                  ? `${activeItem.originalFilename} · ${activeDateLabel}`
                  : activeItem.originalFilename}
              </Text>
            </Pressable>
          ) : (
            <Text style={styles.emptyText}>当前图库尚无带色值索引的静图</Text>
          )}
        </View>

        {/* Interactive barcode harp stage */}
        <View style={styles.harpZone}>
          <GestureDetector gesture={panGesture}>
            <View style={[styles.harpStage, { width: harpStageWidth, height: harpStageHeight }]}>
              {!isLoading && renderedStrings.length > 0 ? (
                <>
                  <View pointerEvents="none" style={styles.stringsRow}>
                    {renderedStrings.map((str, i) => (
                      <HarpStringPluck
                        centerX={(i + 0.5) * stringStepWidth}
                        fingerXSV={fingerXSV}
                        harpHeight={harpStageHeight - 36}
                        key={`hs-${str.index}`}
                        reducedMotion={reducedMotion}
                        stringItem={str}
                        stringWidth={stringStepWidth}
                        touchWeightSV={touchWeightSV}
                      />
                    ))}
                  </View>
                  {/* Active hairline cursor pin */}
                  <Animated.View
                    pointerEvents="none"
                    style={[
                      styles.activePin,
                      { left: swatchRatio * Math.max(0, harpStageWidth - 1.5) },
                      pinAnimStyle,
                    ]}
                  />
                </>
              ) : null}
            </View>
          </GestureDetector>
          <Text style={styles.hintMono}>左右轻滑拨动琴弦 · 轻点上方画框直入原图</Text>
        </View>

        {/* 3-mode narrative switcher */}
        <View style={styles.sortRow}>
          {SORT_OPTIONS.map((opt) => {
            const active = sortMode === opt.id;
            return (
              <Pressable
                accessibilityRole="radio"
                accessibilityState={{ checked: active }}
                key={opt.id}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setSortMode(opt.id);
                }}
                style={[styles.sortPill, active && styles.sortPillActive]}
              >
                <Text style={[styles.sortPillText, active && styles.sortPillTextActive]}>
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Lazy-mounted on-screen 3:4 DNA Poster surface mounted ONLY while exporting (zero scrub re-renders) */}
        {isExporting ? (
          <>
            <View pointerEvents="none" style={styles.offscreenPosterWrap}>
              <View collapsable={false} ref={posterRef} style={styles.posterCanvas}>
                <View style={styles.posterHeaderBlock}>
                  <Text style={styles.posterEyebrow}>PIXORY CHROMATIC GENOME</Text>
                  <Text numberOfLines={2} style={styles.posterTitle}>
                    {title}
                  </Text>
                </View>
                <View style={styles.posterBarcodeWrap}>
                  <Svg height={248} viewBox="0 0 312 248" width={312}>
                    {renderedStrings.map((str, i) => {
                      const w = 312 / Math.max(1, renderedStrings.length);
                      return (
                        <Rect
                          fill={str.hex}
                          height={248}
                          key={`ps-${i}`}
                          width={w + 0.4}
                          x={i * w}
                          y={0}
                        />
                      );
                    })}
                  </Svg>
                </View>
                {colorStats.length > 0 ? (
                  <View style={styles.posterLegendRow}>
                    {colorStats.map((stat) => (
                      <View key={stat.label} style={styles.posterStatItem}>
                        <View style={[styles.posterStatDot, { backgroundColor: stat.hex }]} />
                        <Text style={styles.posterStatText}>{`${stat.label} ${stat.percent}%`}</Text>
                      </View>
                    ))}
                  </View>
                ) : null}
                <View style={styles.posterFooter}>
                  <Text style={styles.posterMetaMono}>
                    {SORT_OPTIONS.find((s) => s.id === sortMode)?.label ?? '光谱'}
                  </Text>
                  <Text style={styles.posterMetaMono}>{`${sortedItems.length} PLATES`}</Text>
                </View>
              </View>
            </View>
            <View pointerEvents="none" style={styles.opaqueVeil} />
          </>
        ) : null}
      </View>
    </InWindowModal>
  );
});

const styles = StyleSheet.create({
  root: {
    backgroundColor: '#070709',
    flex: 1,
    justifyContent: 'space-between',
    paddingHorizontal: 16,
  },
  topBar: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
  },
  iconBtn: {
    alignItems: 'center',
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  titleBlock: {
    flex: 1,
    gap: 1,
  },
  titleText: {
    color: '#F4F4F2',
    fontFamily: typography.family.base,
    fontSize: 15,
    fontWeight: '600',
  },
  subtitleMono: {
    color: 'rgba(244,244,242,0.48)',
    fontFamily: typography.family.mono,
    fontSize: 9.5,
    letterSpacing: 0.6,
  },
  posterBtn: {
    alignItems: 'center',
    backgroundColor: '#F4F4F2',
    borderRadius: 6,
    flexDirection: 'row',
    gap: 4,
    height: 30,
    paddingHorizontal: 10,
  },
  posterBtnText: {
    color: '#101012',
    fontFamily: typography.family.base,
    fontSize: 12,
    fontWeight: '600',
  },
  previewZone: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    paddingVertical: 12,
  },
  previewCard: {
    alignItems: 'center',
    gap: 8,
    width: '100%',
  },
  previewImageFrame: {
    alignItems: 'center',
    backgroundColor: '#121316',
    borderColor: 'rgba(255,255,255,0.12)',
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    height: 210,
    justifyContent: 'center',
    padding: 8,
    width: '78%',
  },
  previewImage: {
    height: '100%',
    width: '100%',
  },
  previewMetaRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  hexDot: {
    borderColor: 'rgba(255,255,255,0.35)',
    borderRadius: 5,
    borderWidth: StyleSheet.hairlineWidth,
    height: 9,
    width: 9,
  },
  metaMono: {
    color: '#F4F4F2',
    fontFamily: typography.family.mono,
    fontSize: 10.5,
    fontVariant: ['tabular-nums'],
  },
  metaDivider: {
    color: 'rgba(244,244,242,0.35)',
    fontSize: 10,
  },
  metaCode: {
    color: 'rgba(244,244,242,0.52)',
    fontFamily: typography.family.mono,
    fontSize: 10,
    maxWidth: 110,
  },
  previewTitle: {
    color: 'rgba(244,244,242,0.7)',
    fontFamily: typography.family.base,
    fontSize: 12,
    maxWidth: '82%',
  },
  emptyText: {
    color: 'rgba(244,244,242,0.48)',
    fontSize: 13,
  },
  harpZone: {
    alignItems: 'center',
    gap: 8,
    paddingBottom: 10,
  },
  harpStage: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'visible',
    position: 'relative',
  },
  stringsRow: {
    alignItems: 'center',
    flexDirection: 'row',
    height: '100%',
    width: '100%',
  },
  stringBar: {
    borderRadius: 0.5,
  },
  activePin: {
    backgroundColor: '#FFFFFF',
    bottom: 8,
    position: 'absolute',
    top: 8,
    width: 1.5,
  },
  hintMono: {
    color: 'rgba(244,244,242,0.4)',
    fontFamily: typography.family.mono,
    fontSize: 9.5,
  },
  sortRow: {
    flexDirection: 'row',
    gap: 8,
  },
  sortPill: {
    alignItems: 'center',
    borderColor: 'rgba(255,255,255,0.16)',
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    height: 36,
    justifyContent: 'center',
  },
  sortPillActive: {
    backgroundColor: '#F4F4F2',
    borderColor: '#F4F4F2',
  },
  sortPillText: {
    color: 'rgba(244,244,242,0.76)',
    fontFamily: typography.family.base,
    fontSize: 12,
    fontWeight: '500',
  },
  sortPillTextActive: {
    color: '#101012',
    fontWeight: '600',
  },
  offscreenPosterWrap: {
    left: 0,
    position: 'absolute',
    top: 0,
    zIndex: -2,
  },
  opaqueVeil: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#070709',
    zIndex: -1,
  },
  posterCanvas: {
    backgroundColor: '#0A0A0D',
    height: 480,
    justifyContent: 'space-between',
    padding: 24,
    width: 360,
  },
  posterHeaderBlock: {
    gap: 8,
  },
  posterBarcodeWrap: {
    alignItems: 'center',
    borderColor: 'rgba(255,255,255,0.12)',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  posterLegendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 14,
  },
  posterStatItem: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 5,
  },
  posterStatDot: {
    borderRadius: 4,
    height: 8,
    width: 8,
  },
  posterStatText: {
    color: 'rgba(244,244,242,0.78)',
    fontFamily: typography.family.mono,
    fontSize: 10,
    fontVariant: ['tabular-nums'],
  },
  posterEyebrow: {
    color: 'rgba(244,244,242,0.48)',
    fontFamily: typography.family.mono,
    fontSize: 9,
    letterSpacing: 1.4,
  },
  posterTitle: {
    color: '#F4F4F2',
    fontFamily: typography.family.base,
    fontSize: 18,
    fontWeight: '600',
  },
  posterFooter: {
    borderTopColor: 'rgba(255,255,255,0.14)',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: 10,
  },
  posterMetaMono: {
    color: 'rgba(244,244,242,0.62)',
    fontFamily: typography.family.mono,
    fontSize: 10,
    letterSpacing: 0.5,
  },
  pressed: {
    opacity: 0.72,
  },
});
