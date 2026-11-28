import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
  type ViewToken,
} from 'react-native';

import type { ImageListItem, PixorySpace } from '../../database';
import { colors, spacing } from '../../design/tokens';
import { softenHexForPlaceholder } from '../../services/imagePaletteService';
import { SecureImage } from '../SecureImage';

const FILMSTRIP_ITEM_WIDTH = 34;
const FILMSTRIP_ITEM_HEIGHT = 44;
const FILMSTRIP_ITEM_GAP = 6;
const FILMSTRIP_STRIDE = FILMSTRIP_ITEM_WIDTH + FILMSTRIP_ITEM_GAP;

const filmstripKeyExtractor = (id: number) => `filmstrip-${id}`;

export interface ViewerFilmstripProps {
  orderedIds: readonly number[];
  itemsById: ReadonlyMap<number, ImageListItem>;
  activeIndex: number;
  space: PixorySpace;
  isVisible?: boolean;
  isRtl?: boolean;
  onSelect: (index: number) => void;
  onVisibleRangeChange?: (startIndex: number, endIndex: number) => void;
}

interface FilmstripTileProps {
  id: number;
  index: number;
  isActive: boolean;
  thumbUri: string | null;
  dominantHex: string | null | undefined;
  space: PixorySpace;
  onSelect: (index: number) => void;
}

const FilmstripTile = memo(function FilmstripTile({
  id,
  index,
  isActive,
  thumbUri,
  dominantHex,
  space,
  onSelect,
}: FilmstripTileProps) {
  const placeholderColor = softenHexForPlaceholder(dominantHex, '#23262E', 0.35);
  const handlePress = useCallback(() => {
    onSelect(index);
  }, [index, onSelect]);

  return (
    <View style={styles.itemSlot}>
      <Pressable
        accessibilityLabel={`跳到第 ${index + 1} 张`}
        accessibilityRole="button"
        accessibilityState={{ selected: isActive }}
        hitSlop={{ top: 6, bottom: 6, left: 3, right: 3 }}
        onPress={handlePress}
        style={[
          styles.item,
          { backgroundColor: placeholderColor },
          isActive && styles.itemActive,
        ]}
      >
        {thumbUri ? (
          <SecureImage
            contentFit="cover"
            recyclingKey={`filmstrip-${id}`}
            space={space}
            style={styles.image}
            uri={thumbUri}
          />
        ) : (
          <View style={styles.skeletonFill} />
        )}
      </Pressable>
    </View>
  );
});

/**
 * Architectural contact-sheet filmstrip:
 * - Rectangular gallery frame (`34x44dp`) inside a fixed `FILMSTRIP_STRIDE` slot (no `gap` drift on Android Fabric).
 * - Dynamic symmetric `sidePadding = (stripWidth - FILMSTRIP_STRIDE) / 2` so `offset = index * FILMSTRIP_STRIDE`
 *   centers every item (including first & last) dead-center in the viewport.
 * - Stays mounted across HUD visibility toggles: snaps silently (`animated: false`) on initial mount / re-show / resize,
 *   and smoothly animates (`animated: true`) only when `activeIndex` changes while visible.
 */
export const ViewerFilmstrip = memo(function ViewerFilmstrip({
  orderedIds,
  itemsById,
  activeIndex,
  space,
  isVisible = true,
  isRtl = false,
  onSelect,
  onVisibleRangeChange,
}: ViewerFilmstripProps) {
  const { width: windowWidth } = useWindowDimensions();
  const [stripWidth, setStripWidth] = useState(windowWidth);
  const filmstripRef = useRef<FlatList<number>>(null);
  const onVisibleRangeRef = useRef(onVisibleRangeChange);
  onVisibleRangeRef.current = onVisibleRangeChange;
  const isVisibleRef = useRef(isVisible);
  isVisibleRef.current = isVisible;
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 10 }).current;
  const hasAlignedOnceRef = useRef(false);
  const wasVisibleRef = useRef(isVisible);
  const prevStripWidthRef = useRef(stripWidth);
  const prevIsRtlRef = useRef(isRtl);

  const sidePadding = Math.max(
    spacing[4],
    Math.floor((Math.max(FILMSTRIP_STRIDE, stripWidth) - FILMSTRIP_STRIDE) / 2),
  );

  const safeActiveIndex =
    orderedIds.length > 0 ? Math.max(0, Math.min(orderedIds.length - 1, activeIndex)) : 0;

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  const handleContainerLayout = useCallback((event: LayoutChangeEvent) => {
    const nextW = Math.round(event.nativeEvent.layout.width);
    if (nextW > 0) {
      setStripWidth((prev) => (Math.abs(prev - nextW) > 1 ? nextW : prev));
    }
  }, []);

  useEffect(() => {
    if (orderedIds.length === 0) {
      return undefined;
    }
    const targetOffset = Math.max(0, safeActiveIndex * FILMSTRIP_STRIDE);
    const widthChanged = Math.abs(prevStripWidthRef.current - stripWidth) > 1;
    const rtlChanged = prevIsRtlRef.current !== isRtl;
    prevStripWidthRef.current = stripWidth;
    prevIsRtlRef.current = isRtl;

    if (!isVisible) {
      wasVisibleRef.current = false;
      return undefined;
    }

    const shouldSnapSilently =
      !hasAlignedOnceRef.current || !wasVisibleRef.current || widthChanged || rtlChanged;
    hasAlignedOnceRef.current = true;
    wasVisibleRef.current = true;

    if (shouldSnapSilently) {
      filmstripRef.current?.scrollToOffset({
        animated: false,
        offset: targetOffset,
      });
      const rafId = requestAnimationFrame(() => {
        filmstripRef.current?.scrollToOffset({
          animated: false,
          offset: targetOffset,
        });
      });
      return () => cancelAnimationFrame(rafId);
    }

    filmstripRef.current?.scrollToOffset({
      animated: true,
      offset: targetOffset,
    });
    return undefined;
  }, [isRtl, isVisible, orderedIds.length, safeActiveIndex, stripWidth]);

  const handleViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: ViewToken[] }) => {
      if (!isVisibleRef.current) {
        return;
      }
      let minIdx = Number.POSITIVE_INFINITY;
      let maxIdx = -1;
      for (const token of viewableItems) {
        if (typeof token.index === 'number') {
          if (token.index < minIdx) minIdx = token.index;
          if (token.index > maxIdx) maxIdx = token.index;
        }
      }
      if (maxIdx < minIdx) {
        return;
      }
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null;
        onVisibleRangeRef.current?.(Math.max(0, minIdx - 10), maxIdx + 10);
      }, 80);
    },
  ).current;

  const extraData = useMemo(
    () => ({ itemsById, activeIndex: safeActiveIndex }),
    [itemsById, safeActiveIndex],
  );

  const contentContainerStyle = useMemo(
    () => [styles.content, { paddingHorizontal: sidePadding }],
    [sidePadding],
  );

  // Align getItemLayout.offset directly to `FILMSTRIP_STRIDE * index` (matching scrollToOffset centering
  // with symmetric sidePadding) so initialScrollIndex lands dead-center without a 1-frame left shift.
  const getItemLayout = useCallback(
    (_: unknown, index: number) => ({
      index,
      length: FILMSTRIP_STRIDE,
      offset: FILMSTRIP_STRIDE * index,
    }),
    [],
  );

  const renderItem = useCallback(
    ({ item: id, index }: { item: number; index: number }) => {
      const record = itemsById.get(id);
      const thumbUri =
        record?.thumbnailFileUri?.trim() || record?.originalFileUri?.trim() || null;

      return (
        <FilmstripTile
          dominantHex={record?.dominantHex}
          id={id}
          index={index}
          isActive={index === safeActiveIndex}
          onSelect={onSelect}
          space={space}
          thumbUri={thumbUri}
        />
      );
    },
    [itemsById, onSelect, safeActiveIndex, space],
  );

  const handleScrollToIndexFailed = useCallback(
    ({ index }: { index: number }) => {
      if (orderedIds.length === 0) {
        return;
      }
      const clamped = Math.max(0, Math.min(index, orderedIds.length - 1));
      filmstripRef.current?.scrollToOffset({
        animated: false,
        offset: Math.max(0, FILMSTRIP_STRIDE * clamped),
      });
    },
    [orderedIds.length],
  );

  return (
    <View onLayout={handleContainerLayout} style={styles.stripContainer}>
      <FlatList
        contentContainerStyle={contentContainerStyle}
        data={orderedIds}
        extraData={extraData}
        getItemLayout={getItemLayout}
        horizontal
        initialNumToRender={14}
        initialScrollIndex={safeActiveIndex}
        inverted={isRtl}
        keyExtractor={filmstripKeyExtractor}
        maxToRenderPerBatch={14}
        onScrollToIndexFailed={handleScrollToIndexFailed}
        onViewableItemsChanged={handleViewableItemsChanged}
        ref={filmstripRef}
        renderItem={renderItem}
        showsHorizontalScrollIndicator={false}
        viewabilityConfig={viewabilityConfig}
        windowSize={5}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  stripContainer: {
    width: '100%',
  },
  content: {
    alignItems: 'center',
    paddingVertical: spacing[2],
  },
  itemSlot: {
    alignItems: 'center',
    justifyContent: 'center',
    width: FILMSTRIP_STRIDE,
  },
  item: {
    borderColor: 'rgba(255,255,255,0.16)',
    borderRadius: 4, // Architectural rectangular contact-sheet frame
    borderWidth: StyleSheet.hairlineWidth,
    height: FILMSTRIP_ITEM_HEIGHT,
    opacity: 0.48,
    overflow: 'hidden',
    width: FILMSTRIP_ITEM_WIDTH,
  },
  itemActive: {
    borderColor: colors.text.inverse,
    borderWidth: 1.5,
    opacity: 1,
    transform: [{ scale: 1.08 }],
    zIndex: 2,
  },
  image: {
    height: '100%',
    width: '100%',
  },
  skeletonFill: {
    backgroundColor: 'rgba(255,255,255,0.08)',
    flex: 1,
  },
});
