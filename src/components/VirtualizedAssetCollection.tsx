import { FlashList, type FlashListRef, type ListRenderItemInfo, type ViewToken } from '@shopify/flash-list';
import { BlurView } from 'expo-blur';
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  ActivityIndicator,
  Platform,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type GestureResponderHandlers,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Gesture, GestureDetector, ScrollView as GestureScrollView } from 'react-native-gesture-handler';
import Animated, { type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { ImageListItem, ImageSortOrder, PixorySpace } from '../database';
import { colors, layout, radius, shadows, spacing, typography } from '../design/tokens';
import { useHorizontalSwipeSelect } from '../hooks/useHorizontalSwipeSelect';
import { usePinchGalleryDensity } from '../hooks/usePinchGalleryDensity';
import { registerGalleryHeroTarget } from '../navigation/galleryHeroCoordinator';
import {
  DEFAULT_GALLERY_DENSITY_STATE,
  getDensityVisualTokens,
  type AssetCardPresentationMode,
  type AssetListViewMode,
  type GalleryDensityState,
  type GalleryDensityTokens,
} from '../utils/galleryDensityPolicy';
import { computeJustifiedLayout, type JustifiedRow } from '../utils/justifiedLayout';
import { getMasonryItemType, resolveMasonryAspectInfo } from '../utils/masonryLayout';
import { createScrollHandlers, markScrollEnded } from '../utils/scrollState';
import {
  GalleryFastScrubber,
  type GalleryFastScrubberHandle,
} from './GalleryFastScrubber';
import { JustifiedRowView } from './JustifiedRowView';
import { LiquidGlassBezel } from './LiquidGlassBezel';
import type { HeroSourceRect } from './SharedAssetHeroOverlay';

export interface MeasuredLayout {
  width: number;
  height: number;
  x: number;
  y: number;
  pageX?: number;
  pageY?: number;
}

export interface RenderAssetContext {
  aspectRatio: number | 'auto';
  imageHeight?: number;
  isTallOverflow: boolean;
  isUltraWide: boolean;
  span: number;
  densityTokens: GalleryDensityTokens;
  cardPresentation: AssetCardPresentationMode;
  heroHidden?: boolean;
}

export interface VirtualizedAssetCollectionHandle {
  scrollToOffset: (offset: number, animated?: boolean) => void;
  scrollToIndex: (index: number, animated?: boolean) => void;
  measureAssetRect: (imageId: number) => Promise<HeroSourceRect | null>;
}

interface VirtualizedAssetCollectionProps {
  emptyComponent?: ReactNode;
  headerComponent?: ReactNode;
  images: ImageListItem[];
  isLoadingMore?: boolean;
  listRef?: RefObject<any>;
  collectionRef?: RefObject<VirtualizedAssetCollectionHandle | null>;
  onEndReached?: () => void;
  onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  scrollY?: SharedValue<number>;
  panHandlers?: GestureResponderHandlers;
  scrollOffsetRef?: { current: number };
  renderAsset: (
    image: ImageListItem,
    index: number,
    fillCell: boolean,
    context?: RenderAssetContext,
  ) => ReactNode;
  viewMode: AssetListViewMode;
  densityState?: GalleryDensityState;
  onChangeDensityState?: (nextState: GalleryDensityState) => void;
  cardPresentation?: AssetCardPresentationMode;
  enablePinchDensity?: boolean;
  isSelectionMode?: boolean;
  selectedIds?: readonly number[];
  lastViewedImageId?: number | null;
  onChangeSelectedIds?: (nextIds: number[]) => void;
  selectableMediaTypes?: readonly string[];
  enableFastScrubber?: boolean;
  scrubberSortOrder?: ImageSortOrder;
  scrubberTopInset?: number;
  scrubberBottomInset?: number;
  datasetResetKey?: string | number;
  contentContainerStyle?: StyleProp<ViewStyle>;
  scrollEnabled?: boolean;
  heroScopeKey?: string;
  space?: PixorySpace;
}

function formatScrubDateLabel(timestamp: string | number): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return `${date.getFullYear()}年${date.getMonth() + 1}月`;
}

export const VirtualizedAssetCollection = memo(function VirtualizedAssetCollection({
  emptyComponent,
  headerComponent,
  images,
  isLoadingMore = false,
  listRef,
  collectionRef,
  onEndReached,
  onScroll,
  scrollY,
  panHandlers,
  scrollOffsetRef,
  renderAsset,
  viewMode,
  densityState = DEFAULT_GALLERY_DENSITY_STATE,
  onChangeDensityState,
  cardPresentation = 'pure',
  enablePinchDensity = Boolean(onChangeDensityState),
  isSelectionMode = false,
  selectedIds,
  lastViewedImageId = null,
  onChangeSelectedIds,
  selectableMediaTypes,
  enableFastScrubber = false,
  scrubberSortOrder,
  scrubberTopInset,
  scrubberBottomInset = 24,
  datasetResetKey,
  contentContainerStyle,
  scrollEnabled = true,
  heroScopeKey,
  space = 'normal',
}: VirtualizedAssetCollectionProps) {
  const autoScopeId = useId();
  const resolvedHeroScopeKey = heroScopeKey ?? `gallery-collection:${autoScopeId}`;
  const [heroHiddenAssetId, setHeroHiddenAssetId] = useState<number | null>(null);
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isMasonry = viewMode === 'masonry';
  const isJustified = viewMode === 'justified';
  const isGrid = viewMode === 'grid';
  const isDetail = viewMode === 'detail';

  const densityTokens = useMemo(
    () => getDensityVisualTokens(viewMode, densityState),
    [densityState, viewMode],
  );

  const fallbackListRef = useRef<FlashListRef<any> | null>(null);
  const scrubberRef = useRef<GalleryFastScrubberHandle | null>(null);
  const scrubberTouchOriginRef = useRef<{ x: number; y: number } | null>(null);
  const isScrubbingRef = useRef(false);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const internalScrollOffsetRef = useRef(0);
  const effectiveScrollOffsetRef = scrollOffsetRef ?? internalScrollOffsetRef;
  const [contentHeight, setContentHeight] = useState(0);
  const contentHeightRef = useRef(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const viewportHeightRef = useRef(0);
  const maxScrollOffsetRef = useRef(0);
  const [isCollectionScrolling, setIsCollectionScrolling] = useState(false);

  const cellViewsMapRef = useRef<Map<number, View>>(new Map());
  const cellRefCallbacksMapRef = useRef<Map<number, (node: View | null) => void>>(new Map());
  const anchorImageIdRef = useRef<number | null>(null);
  const pendingAnchorIdRef = useRef<number | null>(null);
  const capturedScrollOffsetRef = useRef(0);

  const scrollHandlers = useMemo(() => createScrollHandlers(), []);

  const handleScrubbingChange = useCallback((dragging: boolean) => {
    isScrubbingRef.current = dragging;
    setIsScrubbing(dragging);
  }, []);

  const useAnnotatedCard =
    cardPresentation === 'annotated' && densityTokens.allowAnnotationFooter;
  const listKey = isJustified
    ? `justified-${densityTokens.targetHeight ?? 150}`
    : isDetail
      ? 'detail'
      : isGrid
        ? `grid-${densityTokens.columns}`
        : `masonry-${densityTokens.columns}-${useAnnotatedCard ? 'annotated' : 'pure'}`;
  const flashListKey =
    datasetResetKey !== undefined && datasetResetKey !== null
      ? `${listKey}-ds-${String(datasetResetKey)}`
      : listKey;

  const prevDatasetResetKeyRef = useRef(datasetResetKey);
  const layoutModeSignature = listKey;
  const prevLayoutSignatureRef = useRef(layoutModeSignature);

  useLayoutEffect(() => {
    if (prevDatasetResetKeyRef.current !== datasetResetKey) {
      prevDatasetResetKeyRef.current = datasetResetKey;
      pendingAnchorIdRef.current = null;
      capturedScrollOffsetRef.current = 0;
      effectiveScrollOffsetRef.current = 0;
      if (scrollY) {
        scrollY.value = 0;
      }
    }
  }, [datasetResetKey, effectiveScrollOffsetRef, scrollY]);

  useLayoutEffect(() => {
    if (prevLayoutSignatureRef.current !== layoutModeSignature) {
      prevLayoutSignatureRef.current = layoutModeSignature;
      const preservedOffset = Math.max(
        effectiveScrollOffsetRef.current,
        capturedScrollOffsetRef.current,
      );
      if (preservedOffset > 16) {
        capturedScrollOffsetRef.current = preservedOffset;
        if (pendingAnchorIdRef.current === null) {
          pendingAnchorIdRef.current = anchorImageIdRef.current ?? images[0]?.id ?? null;
        }
      } else {
        pendingAnchorIdRef.current = null;
        effectiveScrollOffsetRef.current = 0;
        capturedScrollOffsetRef.current = 0;
        if (scrollY) {
          scrollY.value = 0;
        }
      }
    }
  }, [effectiveScrollOffsetRef, images, layoutModeSignature, scrollY]);

  useEffect(() => {
    if (!enableFastScrubber) {
      setIsCollectionScrolling(false);
    }
  }, [enableFastScrubber]);

  useEffect(() => {
    const callbacksMap = cellRefCallbacksMapRef.current;
    const viewsMap = cellViewsMapRef.current;
    return () => {
      callbacksMap.clear();
      viewsMap.clear();
      markScrollEnded();
    };
  }, [flashListKey]);

  const assignListRef = useCallback(
    (node: FlashListRef<any> | null) => {
      fallbackListRef.current = node;
      if (listRef) {
        (listRef as { current: any }).current = node;
      }
    },
    [listRef],
  );

  const registerCellView = useCallback((imageId: number, view: View | null) => {
    if (view) {
      cellViewsMapRef.current.set(imageId, view);
    } else {
      cellViewsMapRef.current.delete(imageId);
      cellRefCallbacksMapRef.current.delete(imageId);
    }
  }, []);

  const getCellRefCallback = useCallback(
    (imageId: number) => {
      let cb = cellRefCallbacksMapRef.current.get(imageId);
      if (!cb) {
        cb = (node: View | null) => registerCellView(imageId, node);
        cellRefCallbacksMapRef.current.set(imageId, cb);
      }
      return cb;
    },
    [registerCellView],
  );

  const getCellView = useCallback((imageId: number) => {
    return cellViewsMapRef.current.get(imageId) ?? null;
  }, []);

  const scrollToOffset = useCallback((offset: number, animated = false) => {
    fallbackListRef.current?.scrollToOffset({ offset, animated });
  }, []);

  const scrollToIndex = useCallback((index: number, animated = false) => {
    if (index < 0) return;
    fallbackListRef.current?.scrollToIndex({ index, animated, viewPosition: 0.15 });
  }, []);

  const measureAssetRect = useCallback(
    (imageId: number): Promise<HeroSourceRect | null> => {
      const view = cellViewsMapRef.current.get(imageId);
      if (!view) {
        return Promise.resolve(null);
      }
      return new Promise((resolve) => {
        let settled = false;
        const finish = (rect: HeroSourceRect | null) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(rect);
        };
        const timer = setTimeout(() => finish(null), 120);
        try {
          view.measureInWindow((x, y, width, height) => {
            const isVisibleInViewport =
              Number.isFinite(x) &&
              Number.isFinite(y) &&
              width > 0 &&
              height > 0 &&
              y + height > 0 &&
              y < windowHeight &&
              x + width > 0 &&
              x < windowWidth;
            if (isVisibleInViewport) {
              finish({
                x,
                y,
                width,
                height,
                borderRadius: densityTokens.borderRadius,
              });
            } else {
              finish(null);
            }
          });
        } catch {
          finish(null);
        }
      });
    },
    [densityTokens.borderRadius, windowHeight, windowWidth],
  );

  useImperativeHandle(
    collectionRef,
    () => ({
      scrollToOffset,
      scrollToIndex,
      measureAssetRect,
    }),
    [measureAssetRect, scrollToIndex, scrollToOffset],
  );

  const { justifiedRows, itemById, indexById, justifiedRowIndexById } = useMemo(() => {
    const idxMap = new Map<number | string, number>();
    const rowIdxMap = new Map<number | string, number>();
    if (!isJustified) {
      for (let i = 0; i < images.length; i++) {
        idxMap.set(images[i].id, i);
      }
      return {
        justifiedRows: [] as JustifiedRow[],
        itemById: new Map<number | string, ImageListItem>(),
        indexById: idxMap,
        justifiedRowIndexById: rowIdxMap,
      };
    }

    const idMap = new Map<number | string, ImageListItem>();
    for (let i = 0; i < images.length; i++) {
      idMap.set(images[i].id, images[i]);
      idxMap.set(images[i].id, i);
    }

    const rows = computeJustifiedLayout(images, {
      containerWidth: windowWidth,
      gap: densityTokens.gap,
      rowGap: densityTokens.rowGap,
      horizontalPadding: densityTokens.horizontalPadding,
      targetHeight: densityTokens.targetHeight,
    });

    for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
      for (const cell of rows[rowIndex].cells) {
        rowIdxMap.set(Number(cell.item.id), rowIndex);
      }
    }

    return {
      justifiedRows: rows,
      itemById: idMap,
      indexById: idxMap,
      justifiedRowIndexById: rowIdxMap,
    };
  }, [
    densityTokens.gap,
    densityTokens.horizontalPadding,
    densityTokens.rowGap,
    densityTokens.targetHeight,
    images,
    isJustified,
    windowWidth,
  ]);

  const itemByIdRef = useRef(itemById);
  itemByIdRef.current = itemById;
  const indexByIdRef = useRef(indexById);
  indexByIdRef.current = indexById;
  const justifiedRowIndexByIdRef = useRef(justifiedRowIndexById);
  justifiedRowIndexByIdRef.current = justifiedRowIndexById;
  const isJustifiedRef = useRef(isJustified);
  isJustifiedRef.current = isJustified;

  const scrollToAssetAndMeasure = useCallback(
    async (imageId: number): Promise<HeroSourceRect | null> => {
      // Fast-fail synchronously when the underlying gallery has not paginated up to imageId.
      const targetListIndex = isJustifiedRef.current
        ? (justifiedRowIndexByIdRef.current.get(imageId) ?? -1)
        : (indexByIdRef.current.get(imageId) ?? -1);
      if (targetListIndex < 0) {
        return null;
      }

      const direct = await measureAssetRect(imageId);
      if (direct) {
        return direct;
      }

      try {
        fallbackListRef.current?.scrollToIndex({
          index: targetListIndex,
          animated: false,
          viewPosition: 0.45,
        });
      } catch {
        return null;
      }

      // Poll up to 4 animation frames (<= ~140ms) for recycled FlashList cells to mount and measure.
      const startedAt = Date.now();
      for (let attempt = 0; attempt < 4; attempt += 1) {
        if (Date.now() - startedAt > 140) {
          break;
        }
        await new Promise<void>((resolve) => {
          requestAnimationFrame(() => resolve());
        });
        const measured = await measureAssetRect(imageId);
        if (measured) {
          return measured;
        }
      }
      return null;
    },
    [measureAssetRect],
  );

  useEffect(() => {
    return registerGalleryHeroTarget({
      scopeKey: resolvedHeroScopeKey,
      space,
      measureAssetRect,
      scrollToAssetAndMeasure,
      setHeroHiddenAssetId,
    });
  }, [measureAssetRect, resolvedHeroScopeKey, scrollToAssetAndMeasure, space]);

  const { pinchGesture, animatedContainerStyle, activeTierLabel } = usePinchGalleryDensity({
    viewMode,
    densityState,
    onChangeDensityState: onChangeDensityState ?? (() => undefined),
    enabled: enablePinchDensity && Boolean(onChangeDensityState),
    onCaptureAnchor: () => {
      capturedScrollOffsetRef.current = effectiveScrollOffsetRef.current;
      if (effectiveScrollOffsetRef.current > 16) {
        pendingAnchorIdRef.current = anchorImageIdRef.current ?? images[0]?.id ?? null;
      }
    },
  });

  const selectableFilter = useCallback(
    (item: ImageListItem) =>
      !selectableMediaTypes || selectableMediaTypes.includes(item.mediaType),
    [selectableMediaTypes],
  );

  const { panGesture: horizontalSwipeGesture } = useHorizontalSwipeSelect({
    enabled: isSelectionMode && !isDetail && Boolean(selectedIds) && Boolean(onChangeSelectedIds),
    items: images,
    selectedIds: selectedIds ?? [],
    onChangeSelectedIds: onChangeSelectedIds ?? (() => undefined),
    getCellRef: getCellView,
    scrollOffsetRef: effectiveScrollOffsetRef,
    maxScrollOffsetRef,
    onRequestScrollToOffset: scrollToOffset,
    canSelectItem: selectableFilter,
  });

  const scrubberPanGesture = useMemo(
    () =>
      Gesture.Pan()
        .runOnJS(true)
        .enabled(enableFastScrubber)
        .manualActivation(true)
        .onTouchesDown((e, state) => {
          if (!enableFastScrubber || e.numberOfTouches !== 1 || !scrubberRef.current) {
            scrubberTouchOriginRef.current = null;
            state.fail();
            return;
          }
          const touch = e.allTouches[0];
          if (
            !touch ||
            !scrubberRef.current.isPointInThumbHitArea(touch.absoluteX, touch.absoluteY)
          ) {
            scrubberTouchOriginRef.current = null;
            state.fail();
            return;
          }
          scrubberTouchOriginRef.current = { x: touch.absoluteX, y: touch.absoluteY };
        })
        .onTouchesMove((e, state) => {
          const origin = scrubberTouchOriginRef.current;
          const touch = e.allTouches[0];
          if (!origin || !touch || e.numberOfTouches !== 1) {
            scrubberTouchOriginRef.current = null;
            state.fail();
            return;
          }
          const dx = Math.abs(touch.absoluteX - origin.x);
          const dy = Math.abs(touch.absoluteY - origin.y);
          if (dy >= 8 && dy > dx * 1.15) {
            state.activate();
          } else if (dx >= 12 && dx > dy) {
            scrubberTouchOriginRef.current = null;
            state.fail();
          }
        })
        .onTouchesUp((_e, state) => {
          if (!isScrubbingRef.current) {
            scrubberTouchOriginRef.current = null;
            state.fail();
          }
        })
        .onStart((e) => {
          const anchorY = scrubberTouchOriginRef.current?.y ?? e.absoluteY;
          scrubberRef.current?.beginExternalDrag(anchorY);
        })
        .onUpdate((e) => {
          scrubberRef.current?.moveExternalDrag(e.absoluteY);
        })
        .onFinalize(() => {
          scrubberTouchOriginRef.current = null;
          scrubberRef.current?.endExternalDrag();
        }),
    [enableFastScrubber],
  );

  const composedGesture = useMemo(
    () =>
      enableFastScrubber
        ? Gesture.Simultaneous(scrubberPanGesture, pinchGesture, horizontalSwipeGesture)
        : Gesture.Simultaneous(pinchGesture, horizontalSwipeGesture),
    [enableFastScrubber, horizontalSwipeGesture, pinchGesture, scrubberPanGesture],
  );

  const restorePendingAnchor = useCallback(() => {
    const targetId = pendingAnchorIdRef.current;
    const savedOffset = capturedScrollOffsetRef.current;
    if (targetId === null) {
      return;
    }
    pendingAnchorIdRef.current = null;
    if (savedOffset <= 16) {
      return;
    }
    if (savedOffset <= 180) {
      fallbackListRef.current?.scrollToOffset({
        offset: savedOffset,
        animated: false,
      });
      effectiveScrollOffsetRef.current = savedOffset;
      if (scrollY) {
        scrollY.value = savedOffset;
      }
      return;
    }

    let targetIndex = -1;
    if (isJustified) {
      targetIndex = justifiedRows.findIndex((row) =>
        row.cells.some((c) => Number(c.item.id) === targetId),
      );
    } else {
      targetIndex = indexById.get(targetId) ?? -1;
    }

    if (targetIndex >= 0) {
      fallbackListRef.current?.scrollToIndex({
        index: targetIndex,
        animated: false,
        viewPosition: 0.15,
      });
    }
  }, [effectiveScrollOffsetRef, indexById, isJustified, justifiedRows, scrollY]);

  // Keep layout-change fallback in sync with FlashList commit timing.
  useLayoutEffect(() => {
    if (pendingAnchorIdRef.current === null) {
      return;
    }
    const raf = requestAnimationFrame(restorePendingAnchor);
    return () => cancelAnimationFrame(raf);
  }, [densityTokens.columns, densityTokens.targetHeight, restorePendingAnchor, useAnnotatedCard, viewMode]);

  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 25 }).current;

  const handleViewableItemsChanged = useCallback(
    (info: { viewableItems: ViewToken<any>[] }) => {
      const firstVisible = info.viewableItems.find((token) => token.isViewable && token.item);
      if (!firstVisible?.item) {
        return;
      }
      if ('cells' in firstVisible.item && Array.isArray(firstVisible.item.cells)) {
        const firstId = firstVisible.item.cells[0]?.item.id;
        if (typeof firstId === 'number') {
          anchorImageIdRef.current = firstId;
        }
      } else if (typeof firstVisible.item.id === 'number') {
        anchorImageIdRef.current = firstVisible.item.id;
      }
    },
    [],
  );

  const masonryColumnWidth = useMemo(() => {
    const safeCols = Math.max(1, densityTokens.columns);
    const usable = windowWidth - densityTokens.horizontalPadding * 2;
    return Math.max(72, (usable - densityTokens.gap * Math.max(0, safeCols - 1)) / safeCols);
  }, [densityTokens.columns, densityTokens.gap, densityTokens.horizontalPadding, windowWidth]);

  const gridCellSize = useMemo(() => {
    const safeCols = Math.max(1, densityTokens.columns);
    const usable = windowWidth - densityTokens.horizontalPadding * 2;
    return Math.max(56, Math.round((usable - densityTokens.gap * Math.max(0, safeCols - 1)) / safeCols));
  }, [densityTokens.columns, densityTokens.gap, densityTokens.horizontalPadding, windowWidth]);

  const getItemType = useCallback(
    (rawItem: any) => {
      if (isJustified) return 'justified-row';
      if (isDetail) return 'detail-row';
      if (isGrid) return 'grid-tile';
      const image = rawItem as ImageListItem;
      return getMasonryItemType(image.width, image.height, densityTokens.maxHeightRatio);
    },
    [densityTokens.maxHeightRatio, isDetail, isGrid, isJustified],
  );

  const overrideItemLayout = useCallback(
    (layout: { span?: number }, rawItem: any, _index: number, maxColumns: number) => {
      if (!isMasonry || !densityTokens.allowPanoramaSpan || maxColumns < 2) {
        return;
      }
      const image = rawItem as ImageListItem;
      const info = resolveMasonryAspectInfo(image.width, image.height, {
        maxHeightRatio: densityTokens.maxHeightRatio,
        allowPanoramaSpan: true,
      });
      if (info.span >= 2) {
        layout.span = maxColumns;
      }
    },
    [densityTokens.allowPanoramaSpan, densityTokens.maxHeightRatio, isMasonry],
  );

  const renderJustifiedCell = useCallback(
    (itemId: number | string, cellWidth: number, cellHeight: number) => {
      const item = itemByIdRef.current.get(itemId);
      const itemIndex = indexByIdRef.current.get(itemId) ?? 0;
      if (!item) {
        return null;
      }
      const aspect = resolveMasonryAspectInfo(item.width, item.height, {
        columnWidth: cellWidth,
        maxHeightRatio: densityTokens.maxHeightRatio,
      });
      return (
        <View
          ref={getCellRefCallback(item.id)}
          collapsable={false}
          style={{ width: cellWidth, height: cellHeight }}
        >
          {renderAsset(item, itemIndex, true, {
            aspectRatio: 'auto',
            imageHeight: cellHeight,
            isTallOverflow: aspect.isTallOverflow,
            isUltraWide: aspect.isUltraWide,
            span: 1,
            densityTokens,
            cardPresentation: 'pure',
            heroHidden: heroHiddenAssetId === item.id,
          })}
        </View>
      );
    },
    [densityTokens, getCellRefCallback, heroHiddenAssetId, renderAsset],
  );

  const renderItem = useCallback(
    ({ item, index }: ListRenderItemInfo<any>): ReactElement | null => {
      if (isJustified) {
        const row = item as JustifiedRow;
        return (
          <View
            style={{
              paddingHorizontal: densityTokens.horizontalPadding,
              paddingBottom: densityTokens.rowGap,
            }}
          >
            <JustifiedRowView
              gap={densityTokens.gap}
              renderCell={renderJustifiedCell}
              row={row}
            />
          </View>
        );
      }

      const image = item as ImageListItem;

      if (isDetail) {
        return (
          <View
            ref={getCellRefCallback(image.id)}
            collapsable={false}
            style={{
              paddingHorizontal: layout.pagePaddingHorizontal,
              paddingBottom: spacing[2],
            }}
          >
            {renderAsset(image, index, false, {
              aspectRatio: 1,
              isTallOverflow: false,
              isUltraWide: false,
              span: 1,
              densityTokens,
              cardPresentation,
              heroHidden: heroHiddenAssetId === image.id,
            })}
          </View>
        );
      }

      if (isGrid) {
        const halfGap = densityTokens.gap / 2;
        return (
          <View
            style={{
              width: '100%',
              height: gridCellSize + densityTokens.rowGap,
              paddingHorizontal: halfGap,
              paddingBottom: densityTokens.rowGap,
            }}
          >
            <View
              ref={getCellRefCallback(image.id)}
              collapsable={false}
              style={{ width: '100%', height: gridCellSize }}
            >
              {renderAsset(image, index, false, {
                aspectRatio: 1,
                imageHeight: gridCellSize,
                isTallOverflow: false,
                isUltraWide: false,
                span: 1,
                densityTokens,
                cardPresentation: 'pure',
                heroHidden: heroHiddenAssetId === image.id,
              })}
            </View>
          </View>
        );
      }

      // Masonry waterfall cell
      const halfGap = densityTokens.gap / 2;
      const aspect = resolveMasonryAspectInfo(image.width, image.height, {
        columnWidth: masonryColumnWidth,
        gap: densityTokens.gap,
        columns: densityTokens.columns,
        maxHeightRatio: densityTokens.maxHeightRatio,
        allowPanoramaSpan: densityTokens.allowPanoramaSpan,
      });

      return (
        <View
          style={[
            {
              width: '100%',
              paddingHorizontal: halfGap,
              paddingBottom: densityTokens.rowGap,
            },
            !useAnnotatedCard && { height: aspect.imageHeight + densityTokens.rowGap },
          ]}
        >
          <View
            ref={getCellRefCallback(image.id)}
            collapsable={false}
            style={
              useAnnotatedCard
                ? { width: '100%' }
                : { width: '100%', height: aspect.imageHeight }
            }
          >
            {renderAsset(image, index, false, {
              aspectRatio: aspect.renderRatio,
              imageHeight: aspect.imageHeight,
              isTallOverflow: aspect.isTallOverflow,
              isUltraWide: aspect.isUltraWide,
              span: aspect.span,
              densityTokens,
              cardPresentation: useAnnotatedCard ? 'annotated' : 'pure',
              heroHidden: heroHiddenAssetId === image.id,
            })}
          </View>
        </View>
      );
    },
    [
      cardPresentation,
      densityTokens,
      getCellRefCallback,
      gridCellSize,
      heroHiddenAssetId,
      isDetail,
      isGrid,
      isJustified,
      masonryColumnWidth,
      renderAsset,
      renderJustifiedCell,
    ],
  );

  const keyExtractor = useCallback(
    (rawItem: any, index: number) => {
      if (isJustified) {
        const row = rawItem as JustifiedRow;
        const firstId = row.cells[0]?.item.id;
        return firstId !== undefined ? `jr-${firstId}` : `jr-${index}`;
      }
      return String((rawItem as ImageListItem).id);
    },
    [isJustified],
  );

  const listData = isJustified ? justifiedRows : images;

  const extraData = useMemo(
    () => ({
      viewMode,
      densityState,
      cardPresentation,
      selectedIds,
      isSelectionMode,
      lastViewedImageId,
      heroHiddenAssetId,
    }),
    [
      cardPresentation,
      densityState,
      heroHiddenAssetId,
      isSelectionMode,
      lastViewedImageId,
      selectedIds,
      viewMode,
    ],
  );

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const y = event.nativeEvent.contentOffset.y;
      effectiveScrollOffsetRef.current = y;
      if (enableFastScrubber) {
        scrubberRef.current?.syncScrollOffset(y, contentHeightRef.current, viewportHeightRef.current);
      }
      if (scrollY) {
        scrollY.value = y;
      }
      if (typeof onScroll === 'function') {
        onScroll(event);
      }
    },
    [effectiveScrollOffsetRef, enableFastScrubber, onScroll, scrollY],
  );

  const getScrubLabel = useCallback(
    (ratio: number) => {
      if (images.length === 0) return '';
      const approxIdx = Math.min(
        images.length - 1,
        Math.max(0, Math.round(ratio * (images.length - 1))),
      );
      const target = images[approxIdx];
      if (!target) return `${approxIdx + 1} / ${images.length}`;
      if (scrubberSortOrder === 'createdAtDesc' || scrubberSortOrder === 'createdAtAsc' || !scrubberSortOrder) {
        const dateStr = formatScrubDateLabel(target.createdAt);
        if (dateStr) return dateStr;
      }
      if (scrubberSortOrder === 'updatedAtDesc' || scrubberSortOrder === 'updatedAtAsc') {
        const dateStr = formatScrubDateLabel(target.updatedAt);
        if (dateStr) return dateStr;
      }
      if (scrubberSortOrder === 'filenameAsc' || scrubberSortOrder === 'filenameDesc') {
        const head = target.originalFilename.trim().slice(0, 6);
        if (head) return head;
      }
      if (
        scrubberSortOrder === 'lastViewedAtDesc' ||
        scrubberSortOrder === 'lastViewedAtAsc'
      ) {
        if (target.lastViewedAt) {
          const dateStr = formatScrubDateLabel(target.lastViewedAt);
          if (dateStr) return dateStr;
        }
      }
      return `${approxIdx + 1} / ${images.length}`;
    },
    [images, scrubberSortOrder],
  );

  const footerNode = useMemo(
    () =>
      isLoadingMore ? (
        <View style={styles.footerLoader}>
          <ActivityIndicator color={colors.text.tertiary} size="small" />
        </View>
      ) : null,
    [isLoadingMore],
  );

  const handleScrubToOffset = useCallback(
    (offset: number) => scrollToOffset(offset, false),
    [scrollToOffset],
  );

  const resolvedContentContainerStyle = useMemo(
    () => [
      (isMasonry || isGrid) && densityTokens.horizontalPadding > 0
        ? { paddingHorizontal: densityTokens.horizontalPadding }
        : null,
      contentContainerStyle,
    ],
    [contentContainerStyle, densityTokens.horizontalPadding, isGrid, isMasonry],
  );
  const edgeBleedStyle = useMemo(
    () =>
      (isMasonry || isGrid) && densityTokens.gap > 0
        ? { marginHorizontal: -(densityTokens.gap / 2) }
        : null,
    [densityTokens.gap, isGrid, isMasonry],
  );
  const safeScrubberTopInset = scrubberTopInset ?? Math.max(insets.top + 108, 120);

  const listEmptyElement = useMemo(
    () => (emptyComponent ? <View style={styles.emptyWrap}>{emptyComponent}</View> : null),
    [emptyComponent],
  );
  const listHeaderElement = useMemo(
    () => (headerComponent ? <>{headerComponent}</> : null),
    [headerComponent],
  );

  const handleContainerLayout = useCallback(
    (e: { nativeEvent: { layout: { height: number } } }) => {
      const nextHeight = e.nativeEvent.layout.height;
      viewportHeightRef.current = nextHeight;
      maxScrollOffsetRef.current = Math.max(0, contentHeightRef.current - nextHeight);
      if (enableFastScrubber) {
        setViewportHeight(nextHeight);
      }
    },
    [enableFastScrubber],
  );

  const handleContentSizeChange = useCallback(
    (_w: number, h: number) => {
      contentHeightRef.current = h;
      maxScrollOffsetRef.current = Math.max(0, h - viewportHeightRef.current);
      if (enableFastScrubber) {
        setContentHeight(h);
      }
    },
    [enableFastScrubber],
  );

  const handleMomentumScrollBegin = useCallback(() => {
    if (enableFastScrubber) {
      setIsCollectionScrolling(true);
    }
    scrollHandlers.onMomentumScrollBegin();
  }, [enableFastScrubber, scrollHandlers]);

  const handleMomentumScrollEnd = useCallback(() => {
    if (enableFastScrubber) {
      setIsCollectionScrolling(false);
    }
    scrollHandlers.onMomentumScrollEnd();
  }, [enableFastScrubber, scrollHandlers]);

  const handleScrollBeginDrag = useCallback(() => {
    if (enableFastScrubber) {
      setIsCollectionScrolling(true);
    }
    scrollHandlers.onScrollBeginDrag();
  }, [enableFastScrubber, scrollHandlers]);

  const handleScrollEndDrag = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      scrollHandlers.onScrollEndDrag(e);
      if (enableFastScrubber) {
        const vel = e?.nativeEvent?.velocity;
        if (!vel || (Math.abs(vel.y) < 0.05 && Math.abs(vel.x) < 0.05)) {
          setIsCollectionScrolling(false);
        }
      }
    },
    [enableFastScrubber, scrollHandlers],
  );

  return (
    <GestureDetector gesture={composedGesture}>
      <View
        onLayout={handleContainerLayout}
        style={styles.container}
        {...(panHandlers ?? {})}
      >
        <View style={styles.listViewport}>
          <Animated.View style={[styles.listWrapper, animatedContainerStyle, edgeBleedStyle]}>
            <FlashList
              key={flashListKey}
              ref={assignListRef}
              contentContainerStyle={resolvedContentContainerStyle}
              data={listData}
              drawDistance={520}
              extraData={extraData}
              getItemType={getItemType}
              keyExtractor={keyExtractor}
              ListEmptyComponent={listEmptyElement}
              ListFooterComponent={footerNode}
              ListHeaderComponent={listHeaderElement}
              maintainVisibleContentPosition={{ disabled: true }}
              masonry={isMasonry}
              numColumns={isJustified || isDetail ? 1 : densityTokens.columns}
              onCommitLayoutEffect={restorePendingAnchor}
              onContentSizeChange={handleContentSizeChange}
              onEndReached={onEndReached}
              onEndReachedThreshold={0.65}
              onMomentumScrollBegin={handleMomentumScrollBegin}
              onMomentumScrollEnd={handleMomentumScrollEnd}
              onScroll={handleScroll}
              onScrollBeginDrag={handleScrollBeginDrag}
              onScrollEndDrag={handleScrollEndDrag}
              onViewableItemsChanged={handleViewableItemsChanged}
              optimizeItemArrangement={isMasonry}
              overrideItemLayout={overrideItemLayout}
              renderItem={renderItem}
              renderScrollComponent={GestureScrollView as unknown as ComponentType<ScrollViewProps>}
              scrollEnabled={scrollEnabled && !isScrubbing}
              scrollEventThrottle={16}
              showsVerticalScrollIndicator={false}
              viewabilityConfig={viewabilityConfig}
            />
          </Animated.View>
        </View>

        {enableFastScrubber ? (
          <GalleryFastScrubber
            ref={scrubberRef}
            bottomInset={scrubberBottomInset}
            contentHeight={contentHeight}
            getLabelForRatio={getScrubLabel}
            isScrolling={isCollectionScrolling}
            onScrubbingChange={handleScrubbingChange}
            onScrubToOffset={handleScrubToOffset}
            scrollOffsetRef={effectiveScrollOffsetRef}
            topInset={safeScrubberTopInset}
            viewportHeight={viewportHeight}
            visibleCount={images.length}
          />
        ) : null}

        {activeTierLabel ? (
          <View pointerEvents="none" style={[styles.tierToastWrap, { top: insets.top + 56 }]}>
            <View style={styles.tierToastBlur}>
              <BlurView
                intensity={Platform.OS === 'ios' ? 48 : 30}
                style={StyleSheet.absoluteFill}
                tint="light"
              />
              <LiquidGlassBezel active contentIntensity="light" radius={radius.pill} />
              <Text style={styles.tierToastText}>{activeTierLabel}</Text>
            </View>
          </View>
        ) : null}
      </View>
    </GestureDetector>
  );
});

const styles = StyleSheet.create({
  container: {
    flex: 1,
    position: 'relative',
  },
  listViewport: {
    flex: 1,
    overflow: 'hidden',
  },
  listWrapper: {
    flex: 1,
  },
  emptyWrap: {
    minHeight: 320,
    paddingHorizontal: spacing[4],
  },
  footerLoader: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing[4],
  },
  tierToastWrap: {
    alignItems: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    top: spacing[4],
    zIndex: 40,
  },
  tierToastBlur: {
    ...shadows.md,
    backgroundColor: 'rgba(255, 255, 255, 0.9)',
    borderColor: colors.border.subtle,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    paddingHorizontal: spacing[4],
    paddingVertical: 7,
  },
  tierToastText: {
    ...typography.textStyles.caption,
    color: colors.text.heading,
    fontWeight: '600',
  },
});
