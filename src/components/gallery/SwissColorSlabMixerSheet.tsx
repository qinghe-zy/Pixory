import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { radius, spacing, typography } from '../../design/tokens';
import type { PaletteSwatch } from '../../services/imagePaletteService';
import {
  addColorSlab,
  applyDividerSplits,
  MAX_COLOR_SLABS,
  MIN_SLAB_RATIO,
  pickCuratedRandomSlabs,
  removeColorSlab,
  slabsToPaletteSwatches,
  SWISS_PIGMENT_PALETTE,
  swatchesToColorSlabs,
  type ColorSlabEntry,
  type SwissPigmentOption,
} from '../../utils/colorSlabRecipe';
import { InWindowModal } from '../InWindowModal';

const COMMIT_DEBOUNCE_MS = 280;

function buildSwatchKey(swatches: ReadonlyArray<{ hex: string; weight?: number }> | null | undefined): string {
  if (!swatches || swatches.length === 0) return '';
  return swatches.map((s) => `${s.hex.toUpperCase()}:${Math.round((s.weight ?? 0) * 100)}`).join(',');
}

const SwissPigmentGrid = memo(function SwissPigmentGrid({
  selectedHexKey,
  inkPrimary,
  inkSecondary,
  hairline,
  onTapPigment,
}: {
  selectedHexKey: string;
  inkPrimary: string;
  inkSecondary: string;
  hairline: string;
  onTapPigment: (pigment: SwissPigmentOption) => void;
}) {
  const selectedHexSet = useMemo(
    () => new Set(selectedHexKey ? selectedHexKey.split(',') : []),
    [selectedHexKey],
  );
  return (
    <View style={styles.pigmentGrid}>
      {SWISS_PIGMENT_PALETTE.map((pigment) => {
        const selected = selectedHexSet.has(pigment.hex.toUpperCase());
        return (
          <Pressable
            accessibilityLabel={`色片 ${pigment.nameZh}`}
            key={pigment.id}
            onPress={() => onTapPigment(pigment)}
            style={({ pressed }) => [styles.pigmentCell, pressed && styles.pressed]}
          >
            <View
              style={[
                styles.pigmentTile,
                {
                  backgroundColor: pigment.hex,
                  borderColor: selected ? inkPrimary : hairline,
                  borderWidth: selected ? 1.5 : StyleSheet.hairlineWidth,
                },
              ]}
            >
              {selected ? (
                <Ionicons color={pigment.inkColor} name="checkmark" size={13} />
              ) : null}
            </View>
            <Text numberOfLines={1} style={[styles.pigmentName, { color: inkSecondary }]}>
              {pigment.nameZh}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
});

export interface SwissColorSlabMixerSheetProps {
  visible: boolean;
  onClose: () => void;
  /** Matches current gallery theme: 'dark' -> matte #121214, 'light' -> matte #FAFAF8. */
  tone: 'light' | 'dark';
  swatches: PaletteSwatch[] | null;
  /** Fired strictly on divider Pan.onEnd or debounced (>=280ms) pigment tap. */
  onCommitSwatches: (next: PaletteSwatch[] | null) => void;
  exactCount?: number;
  fallbackCount?: number;
  isSearching?: boolean;
}

/**
 * Portable, zero-coupling Swiss Color Slab Mixer Bottom Sheet.
 *
 * Performance & visual guarantees:
 * - Pure matte solid sheet (#121214 / #FAFAF8), hairline borders, zero muddy glassmorphism.
 * - 1px draggable proportion dividers run 100% on Reanimated UI thread (60/120fps) with
 *   ZERO SQLite queries during drag; weighted OKLab lookup triggers strictly on Pan.onEnd
 *   (or >=280ms trailing debounce on pigment taps).
 * - Non-blocking bottom tray lets the upper gallery re-sort live in place.
 */
export const SwissColorSlabMixerSheet = memo(function SwissColorSlabMixerSheet({
  visible,
  onClose,
  tone,
  swatches,
  onCommitSwatches,
  exactCount = 0,
  fallbackCount = 0,
  isSearching = false,
}: SwissColorSlabMixerSheetProps) {
  const insets = useSafeAreaInsets();
  const isDark = tone === 'dark';

  const [slabs, setSlabs] = useState<ColorSlabEntry[]>(() => swatchesToColorSlabs(swatches));
  const [barWidth, setBarWidth] = useState(300);
  const [livePcts, setLivePcts] = useState<number[]>([]);
  const [randomSeed, setRandomSeed] = useState(1);

  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const slabsRef = useRef(slabs);
  slabsRef.current = slabs;
  const lastHapticPctRef = useRef<number>(-1);
  const lastCommittedKeyRef = useRef<string>(buildSwatchKey(swatches));
  const wasVisibleRef = useRef(false);

  const barWidthSV = useSharedValue(300);
  const split1SV = useSharedValue(0.65);
  const split2SV = useSharedValue(0.85);
  const dragStartSplitSV = useSharedValue(0.65);
  const didDragSV = useSharedValue(false);
  const lastReportedKeySV = useSharedValue(-1);

  const syncSharedSplitsFromSlabs = useCallback(
    (entries: ReadonlyArray<ColorSlabEntry>) => {
      if (entries.length === 2) {
        split1SV.value = entries[0].ratio;
        split2SV.value = 1;
        setLivePcts([Math.round(entries[0].ratio * 100), Math.round(entries[1].ratio * 100)]);
      } else if (entries.length >= 3) {
        const s1 = entries[0].ratio;
        const s2 = Math.min(1 - MIN_SLAB_RATIO, s1 + entries[1].ratio);
        split1SV.value = s1;
        split2SV.value = s2;
        setLivePcts([
          Math.round(entries[0].ratio * 100),
          Math.round(entries[1].ratio * 100),
          Math.round(entries[2].ratio * 100),
        ]);
      } else if (entries.length === 1) {
        split1SV.value = 1;
        split2SV.value = 1;
        setLivePcts([100]);
      } else {
        setLivePcts([]);
      }
    },
    [split1SV, split2SV],
  );

  // Sync incoming swatches ONLY on open or genuine external change (never overwrite pending local debounce)
  const incomingKey = buildSwatchKey(swatches);
  useEffect(() => {
    const justOpened = visible && !wasVisibleRef.current;
    wasVisibleRef.current = visible;
    if (!visible) return;
    if (!justOpened && incomingKey === lastCommittedKeyRef.current) {
      return;
    }
    if (!justOpened && debounceTimerRef.current !== null) {
      return;
    }
    lastCommittedKeyRef.current = incomingKey;
    const mapped = swatchesToColorSlabs(swatches);
    setSlabs(mapped);
    syncSharedSplitsFromSlabs(mapped);
  }, [incomingKey, swatches, syncSharedSplitsFromSlabs, visible]);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, []);

  const commitImmediately = useCallback(
    (nextSlabs: ColorSlabEntry[]) => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      const out = nextSlabs.length > 0 ? slabsToPaletteSwatches(nextSlabs) : null;
      lastCommittedKeyRef.current = buildSwatchKey(out);
      onCommitSwatches(out);
    },
    [onCommitSwatches],
  );

  const commitDebounced = useCallback(
    (nextSlabs: ColorSlabEntry[]) => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null;
        const out = nextSlabs.length > 0 ? slabsToPaletteSwatches(nextSlabs) : null;
        lastCommittedKeyRef.current = buildSwatchKey(out);
        onCommitSwatches(out);
      }, COMMIT_DEBOUNCE_MS);
    },
    [onCommitSwatches],
  );

  const handleBarLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const w = Math.max(120, Math.round(event.nativeEvent.layout.width));
      setBarWidth(w);
      barWidthSV.value = w;
    },
    [barWidthSV],
  );

  const updateDragReadout = useCallback((s1: number, s2: number, count: number) => {
    const pct1 = Math.round(s1 * 100);
    const stepBucket = Math.floor(pct1 / 5);
    if (stepBucket !== lastHapticPctRef.current) {
      lastHapticPctRef.current = stepBucket;
      void Haptics.selectionAsync().catch(() => undefined);
    }
    if (count === 2) {
      setLivePcts([pct1, Math.max(10, 100 - pct1)]);
    } else if (count >= 3) {
      const pct2 = Math.max(10, Math.round((s2 - s1) * 100));
      const pct3 = Math.max(10, 100 - pct1 - pct2);
      setLivePcts([pct1, pct2, pct3]);
    }
  }, []);

  const finalizeDividerDrag = useCallback(
    (s1: number, s2: number) => {
      const next = applyDividerSplits(slabsRef.current, s1, s2);
      setSlabs(next);
      syncSharedSplitsFromSlabs(next);
      commitImmediately(next);
    },
    [commitImmediately, syncSharedSplitsFromSlabs],
  );

  const slabCount = slabs.length;

  // Divider 1 gesture (between slab 0 and slab 1) — runs strictly on UI thread
  const divider1Gesture = useMemo(
    () =>
      Gesture.Pan()
        .minDistance(2)
        .onBegin(() => {
          dragStartSplitSV.value = split1SV.value;
          didDragSV.value = false;
          lastReportedKeySV.value = -1;
        })
        .onUpdate((event) => {
          const w = Math.max(120, barWidthSV.value);
          const maxAllowed = slabCount >= 3 ? split2SV.value - MIN_SLAB_RATIO : 1 - MIN_SLAB_RATIO;
          const next = Math.max(
            MIN_SLAB_RATIO,
            Math.min(maxAllowed, dragStartSplitSV.value + event.translationX / w),
          );
          split1SV.value = next;
          didDragSV.value = true;
          const pctKey = Math.round(next * 100) * 1000 + Math.round(split2SV.value * 100);
          if (pctKey !== lastReportedKeySV.value) {
            lastReportedKeySV.value = pctKey;
            runOnJS(updateDragReadout)(next, split2SV.value, slabCount);
          }
        })
        .onFinalize(() => {
          if (didDragSV.value) {
            didDragSV.value = false;
            runOnJS(finalizeDividerDrag)(split1SV.value, split2SV.value);
          }
        }),
    [barWidthSV, didDragSV, dragStartSplitSV, finalizeDividerDrag, lastReportedKeySV, slabCount, split1SV, split2SV, updateDragReadout],
  );

  // Divider 2 gesture (between slab 1 and slab 2, active when 3 slabs) — UI thread
  const divider2Gesture = useMemo(
    () =>
      Gesture.Pan()
        .minDistance(2)
        .onBegin(() => {
          dragStartSplitSV.value = split2SV.value;
          didDragSV.value = false;
          lastReportedKeySV.value = -1;
        })
        .onUpdate((event) => {
          const w = Math.max(120, barWidthSV.value);
          const minAllowed = split1SV.value + MIN_SLAB_RATIO;
          const next = Math.max(
            minAllowed,
            Math.min(1 - MIN_SLAB_RATIO, dragStartSplitSV.value + event.translationX / w),
          );
          split2SV.value = next;
          didDragSV.value = true;
          const pctKey = Math.round(split1SV.value * 100) * 1000 + Math.round(next * 100);
          if (pctKey !== lastReportedKeySV.value) {
            lastReportedKeySV.value = pctKey;
            runOnJS(updateDragReadout)(split1SV.value, next, slabCount);
          }
        })
        .onFinalize(() => {
          if (didDragSV.value) {
            didDragSV.value = false;
            runOnJS(finalizeDividerDrag)(split1SV.value, split2SV.value);
          }
        }),
    [barWidthSV, didDragSV, dragStartSplitSV, finalizeDividerDrag, lastReportedKeySV, slabCount, split1SV, split2SV, updateDragReadout],
  );

  const slab0Style = useAnimatedStyle(() => {
    const w = barWidthSV.value;
    if (slabCount <= 1) return { width: w };
    return { width: Math.max(24, split1SV.value * w) };
  }, [slabCount]);

  const slab1Style = useAnimatedStyle(() => {
    const w = barWidthSV.value;
    if (slabCount === 2) return { width: Math.max(24, (1 - split1SV.value) * w) };
    if (slabCount >= 3) return { width: Math.max(24, (split2SV.value - split1SV.value) * w) };
    return { width: 0 };
  }, [slabCount]);

  const slab2Style = useAnimatedStyle(() => {
    const w = barWidthSV.value;
    if (slabCount >= 3) return { width: Math.max(24, (1 - split2SV.value) * w) };
    return { width: 0 };
  }, [slabCount]);

  const handle1PosStyle = useAnimatedStyle(() => ({
    left: split1SV.value * barWidthSV.value - 14,
  }));

  const handle2PosStyle = useAnimatedStyle(() => ({
    left: split2SV.value * barWidthSV.value - 14,
  }));

  const handleTapPigment = useCallback(
    (pigment: SwissPigmentOption) => {
      void Haptics.selectionAsync().catch(() => undefined);
      const next = addColorSlab(slabsRef.current, pigment);
      setSlabs(next);
      syncSharedSplitsFromSlabs(next);
      commitDebounced(next);
    },
    [commitDebounced, syncSharedSplitsFromSlabs],
  );

  const handleRemoveSlab = useCallback(
    (id: string) => {
      void Haptics.selectionAsync().catch(() => undefined);
      const next = removeColorSlab(slabsRef.current, id);
      setSlabs(next);
      syncSharedSplitsFromSlabs(next);
      commitDebounced(next);
    },
    [commitDebounced, syncSharedSplitsFromSlabs],
  );

  const handleRandomRecipe = useCallback(() => {
    void Haptics.selectionAsync().catch(() => undefined);
    const nextSeed = randomSeed + 1;
    setRandomSeed(nextSeed);
    const next = pickCuratedRandomSlabs(nextSeed);
    setSlabs(next);
    syncSharedSplitsFromSlabs(next);
    commitDebounced(next);
  }, [commitDebounced, randomSeed, syncSharedSplitsFromSlabs]);

  const handleReset = useCallback(() => {
    void Haptics.selectionAsync().catch(() => undefined);
    setSlabs([]);
    setLivePcts([]);
    commitImmediately([]);
  }, [commitImmediately]);

  const surfaceBg = isDark ? '#121214' : '#FAFAF8';
  const subtleBg = isDark ? '#1B1C20' : '#F0EFEA';
  const inkPrimary = isDark ? '#F3F3F0' : '#161614';
  const inkSecondary = isDark ? 'rgba(243, 243, 240, 0.62)' : 'rgba(22, 22, 20, 0.56)';
  const hairline = isDark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(22, 22, 20, 0.1)';
  const dividerLineColor = isDark ? '#FAFAF8' : '#141412';

  const selectedHexKey = useMemo(
    () => slabs.map((item) => item.hex.toUpperCase()).join(','),
    [slabs],
  );

  const statusText = useMemo(() => {
    if (slabs.length === 0) {
      return `选择 1–${MAX_COLOR_SLABS} 枚色片，拖动 1px 分界线实时调配比例`;
    }
    if (isSearching) {
      return '正在按 OKLab 色差与面积比例排序…';
    }
    if (exactCount > 0 && fallbackCount > 0) {
      return `精准命中 ${exactCount} 张 · 高占比推荐 ${fallbackCount} 张`;
    }
    if (exactCount > 0) {
      return `精准命中 ${exactCount} 张作品`;
    }
    if (fallbackCount > 0) {
      return `已按主色占比近似推荐 ${fallbackCount} 张`;
    }
    return '当前范围暂无已提取色彩的匹配作品';
  }, [exactCount, fallbackCount, isSearching, slabs.length]);

  return (
    <InWindowModal animationType="fade" onRequestClose={onClose} transparent visible={visible}>
      <View style={styles.overlayRoot}>
        {/* Transparent upper tap scrim so live re-sorting gallery stays clearly visible */}
        <Pressable onPress={onClose} style={styles.upperDismissZone} />

        <View
          style={[
            styles.sheetContainer,
            {
              backgroundColor: surfaceBg,
              borderTopColor: hairline,
              paddingBottom: Math.max(16, insets.bottom + 12),
            },
          ]}
        >
          {/* Sheet Header */}
          <View style={styles.sheetHeader}>
            <View style={styles.sheetHeaderLeft}>
              <Text style={[styles.sheetTitle, { color: inkPrimary }]}>瑞士色片比例台</Text>
              <Text style={[styles.sheetMonoTag, { color: inkSecondary }]}>
                {slabs.length}/{MAX_COLOR_SLABS} SLABS
              </Text>
            </View>

            <View style={styles.sheetHeaderActions}>
              <Pressable
                hitSlop={8}
                onPress={handleRandomRecipe}
                style={({ pressed }) => [
                  styles.headerActionChip,
                  { backgroundColor: subtleBg, borderColor: hairline },
                  pressed && styles.pressed,
                ]}
              >
                <Ionicons color={inkPrimary} name="sparkles-outline" size={12} />
                <Text style={[styles.headerActionText, { color: inkPrimary }]}>灵感</Text>
              </Pressable>

              {slabs.length > 0 ? (
                <Pressable
                  hitSlop={8}
                  onPress={handleReset}
                  style={({ pressed }) => [
                    styles.headerActionChip,
                    { backgroundColor: subtleBg, borderColor: hairline },
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[styles.headerActionText, { color: inkSecondary }]}>清空</Text>
                </Pressable>
              ) : null}

              <Pressable
                hitSlop={8}
                onPress={onClose}
                style={({ pressed }) => [
                  styles.doneChip,
                  { backgroundColor: inkPrimary },
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.doneChipText, { color: surfaceBg }]}>完成</Text>
              </Pressable>
            </View>
          </View>

          {/* Swiss Flat Color Slab Bar + Draggable 1px Dividers */}
          <View
            onLayout={handleBarLayout}
            style={[
              styles.slabBarShell,
              { backgroundColor: subtleBg, borderColor: hairline },
            ]}
          >
            {slabs.length === 0 ? (
              <View style={styles.slabEmptyPrompt}>
                <Text style={[styles.slabEmptyText, { color: inkSecondary }]}>
                  轻点下方色票拼装你的色彩比例配方
                </Text>
              </View>
            ) : (
              <View style={[styles.slabRow, { width: barWidth }]}>
                {slabs[0] ? (
                  <Animated.View
                    style={[styles.slabSegment, { backgroundColor: slabs[0].hex }, slab0Style]}
                  >
                    <Pressable
                      onLongPress={() => handleRemoveSlab(slabs[0].id)}
                      style={styles.slabInnerTap}
                    >
                      <Text
                        numberOfLines={1}
                        style={[styles.slabPctMono, { color: slabs[0].inkColor }]}
                      >
                        {livePcts[0] ?? Math.round(slabs[0].ratio * 100)}%
                      </Text>
                      <Text
                        numberOfLines={1}
                        style={[styles.slabNameLabel, { color: slabs[0].inkColor }]}
                      >
                        {slabs[0].nameZh}
                      </Text>
                    </Pressable>
                  </Animated.View>
                ) : null}

                {slabs[1] ? (
                  <Animated.View
                    style={[styles.slabSegment, { backgroundColor: slabs[1].hex }, slab1Style]}
                  >
                    <Pressable
                      onLongPress={() => handleRemoveSlab(slabs[1].id)}
                      style={styles.slabInnerTap}
                    >
                      <Text
                        numberOfLines={1}
                        style={[styles.slabPctMono, { color: slabs[1].inkColor }]}
                      >
                        {livePcts[1] ?? Math.round(slabs[1].ratio * 100)}%
                      </Text>
                      <Text
                        numberOfLines={1}
                        style={[styles.slabNameLabel, { color: slabs[1].inkColor }]}
                      >
                        {slabs[1].nameZh}
                      </Text>
                    </Pressable>
                  </Animated.View>
                ) : null}

                {slabs[2] ? (
                  <Animated.View
                    style={[styles.slabSegment, { backgroundColor: slabs[2].hex }, slab2Style]}
                  >
                    <Pressable
                      onLongPress={() => handleRemoveSlab(slabs[2].id)}
                      style={styles.slabInnerTap}
                    >
                      <Text
                        numberOfLines={1}
                        style={[styles.slabPctMono, { color: slabs[2].inkColor }]}
                      >
                        {livePcts[2] ?? Math.round(slabs[2].ratio * 100)}%
                      </Text>
                      <Text
                        numberOfLines={1}
                        style={[styles.slabNameLabel, { color: slabs[2].inkColor }]}
                      >
                        {slabs[2].nameZh}
                      </Text>
                    </Pressable>
                  </Animated.View>
                ) : null}

                {/* 1px Draggable Divider 1 (28px invisible touch hit area) */}
                {slabs.length >= 2 ? (
                  <GestureDetector gesture={divider1Gesture}>
                    <Animated.View style={[styles.dividerHitArea, handle1PosStyle]}>
                      <View style={[styles.dividerHairline, { backgroundColor: dividerLineColor }]} />
                      <View
                        style={[
                          styles.dividerGripDot,
                          { backgroundColor: surfaceBg, borderColor: dividerLineColor },
                        ]}
                      />
                    </Animated.View>
                  </GestureDetector>
                ) : null}

                {/* 1px Draggable Divider 2 (active for 3 slabs) */}
                {slabs.length >= 3 ? (
                  <GestureDetector gesture={divider2Gesture}>
                    <Animated.View style={[styles.dividerHitArea, handle2PosStyle]}>
                      <View style={[styles.dividerHairline, { backgroundColor: dividerLineColor }]} />
                      <View
                        style={[
                          styles.dividerGripDot,
                          { backgroundColor: surfaceBg, borderColor: dividerLineColor },
                        ]}
                      />
                    </Animated.View>
                  </GestureDetector>
                ) : null}
              </View>
            )}
          </View>

          {/* Status & live match readout */}
          <View style={styles.statusRow}>
            {isSearching ? <ActivityIndicator color={inkSecondary} size="small" /> : null}
            <Text numberOfLines={1} style={[styles.statusText, { color: inkSecondary }]}>
              {statusText}
            </Text>
          </View>

          {/* 16-Pigment Curated Swiss Matte Grid (memoized so divider drag never re-renders tiles) */}
          <SwissPigmentGrid
            hairline={hairline}
            inkPrimary={inkPrimary}
            inkSecondary={inkSecondary}
            onTapPigment={handleTapPigment}
            selectedHexKey={selectedHexKey}
          />
        </View>
      </View>
    </InWindowModal>
  );
});

const styles = StyleSheet.create({
  overlayRoot: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  upperDismissZone: {
    backgroundColor: 'rgba(0, 0, 0, 0.08)',
    flex: 1,
  },
  sheetContainer: {
    borderTopLeftRadius: radius.md,
    borderTopRightRadius: radius.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: spacing[3],
    paddingHorizontal: spacing[4],
    paddingTop: spacing[3],
  },
  sheetHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  sheetHeaderLeft: {
    alignItems: 'baseline',
    flexDirection: 'row',
    gap: spacing[2],
  },
  sheetTitle: {
    fontFamily: typography.family.sansMedium,
    fontSize: 15,
  },
  sheetMonoTag: {
    fontFamily: typography.family.numeric,
    fontSize: 10.5,
    fontVariant: ['tabular-nums'],
    letterSpacing: 0.6,
  },
  sheetHeaderActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[1.5],
  },
  headerActionChip: {
    alignItems: 'center',
    borderRadius: radius.xs,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 4,
    height: 28,
    paddingHorizontal: 9,
  },
  headerActionText: {
    ...typography.createControlLabelStyle(11.5),
  },
  doneChip: {
    alignItems: 'center',
    borderRadius: radius.xs,
    height: 28,
    justifyContent: 'center',
    paddingHorizontal: 11,
  },
  doneChipText: {
    ...typography.createControlLabelStyle(11.5),
  },
  slabBarShell: {
    borderRadius: radius.xs,
    borderWidth: StyleSheet.hairlineWidth,
    height: 58,
    overflow: 'hidden',
    position: 'relative',
    width: '100%',
  },
  slabEmptyPrompt: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  slabEmptyText: {
    fontFamily: typography.family.sans,
    fontSize: 12,
  },
  slabRow: {
    flexDirection: 'row',
    height: '100%',
    position: 'relative',
  },
  slabSegment: {
    height: '100%',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  slabInnerTap: {
    alignItems: 'center',
    flex: 1,
    gap: 1,
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  slabPctMono: {
    fontFamily: typography.family.numericBold,
    fontSize: 12.5,
    fontVariant: ['tabular-nums'],
  },
  slabNameLabel: {
    fontFamily: typography.family.sans,
    fontSize: 10,
    opacity: 0.88,
  },
  dividerHitArea: {
    alignItems: 'center',
    bottom: 0,
    justifyContent: 'center',
    position: 'absolute',
    top: 0,
    width: 28,
    zIndex: 10,
  },
  dividerHairline: {
    bottom: 0,
    position: 'absolute',
    top: 0,
    width: 1.5,
  },
  dividerGripDot: {
    borderRadius: 99,
    borderWidth: 1.25,
    height: 14,
    width: 6,
  },
  statusRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
    minHeight: 16,
  },
  statusText: {
    flex: 1,
    fontFamily: typography.family.sans,
    fontSize: 11.5,
  },
  pigmentGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: spacing[2],
  },
  pigmentCell: {
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 3,
    width: '12.5%',
  },
  pigmentTile: {
    alignItems: 'center',
    borderRadius: radius.xs,
    height: 30,
    justifyContent: 'center',
    width: '100%',
  },
  pigmentName: {
    fontFamily: typography.family.sans,
    fontSize: 9.5,
  },
  pressed: {
    opacity: 0.72,
  },
});
