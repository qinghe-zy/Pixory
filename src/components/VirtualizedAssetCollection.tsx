import { FlashList, type FlashListRef, type ListRenderItemInfo, type ViewToken } from '@shopify/flash-list';
import { BlurView } from 'expo-blur';
import {
  createContext,
  forwardRef,
  memo,
  useCallback,
  useContext,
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
  AppState,
  Dimensions,
  Platform,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type GestureResponderHandlers,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Gesture, GestureDetector, ScrollView as GestureScrollView } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import type { ImageListItem, ImageSortOrder, PixorySpace } from '../database';
import { colors, layout, radius, shadows, spacing, typography } from '../design/tokens';
import { useHorizontalSwipeSelect } from '../hooks/useHorizontalSwipeSelect';
import { usePinchGalleryDensity } from '../hooks/usePinchGalleryDensity';
import { useStableTopInset } from '../hooks/useStableTopInset';
import { clearVideoTileSpriteCache } from '../media/videoTileSpriteCache';
import { addNativeMemoryPressureListener } from '../native/pixoryMediaModule';
import { registerGalleryHeroTarget } from '../navigation/galleryHeroCoordinator';
import {
  getLiveGalleryMotionEnabledSync,
  loadLiveGalleryMotionEnabled,
  subscribeLiveGalleryMotionPreference,
} from '../services/mediaExperiencePreferences';
import {
  selectActiveLiveVideoIds,
  type LiveVideoCandidateRect,
} from '../utils/liveGalleryMotionPolicy';
import {
  createLiveGalleryMotionStore,
  LiveGalleryMotionContext,
} from './gallery/LiveGalleryMotionContext';
import { useRouteFocus } from './RootOverlayPortal';

const JustifiedHeroVisibilityCell = memo(function JustifiedHeroVisibilityCell({
  assetId,
  hiddenAssetIdSV,
  children,
}: {
  assetId: number;
  hiddenAssetIdSV: SharedValue<number>;
  children: ReactNode;
}) {
  const cellAssetIdSV = useSharedValue<number>(assetId);
  useLayoutEffect(() => {
    cellAssetIdSV.value = assetId;
  }, [assetId, cellAssetIdSV]);
  const animStyle = useAnimatedStyle(() => ({
    opacity: hiddenAssetIdSV.value > 0 && hiddenAssetIdSV.value === cellAssetIdSV.value ? 0 : 1,
  }), [cellAssetIdSV, hiddenAssetIdSV]);
  return <Animated.View style={[styles.justifiedHeroWrap, animStyle]}>{children}</Animated.View>;
});
import {
  DEFAULT_GALLERY_DENSITY_STATE,
  getDensityVisualTokens,
  type AssetCardPresentationMode,
  type AssetListViewMode,
  type GalleryDensityState,
  type GalleryDensityTokens,
} from '../utils/galleryDensityPolicy';
import { computeJustifiedLayout, type JustifiedRow } from '../utils/justifiedLayout';
import {
  computeMasonryEstimates,
  getMasonryItemType,
  resolveMasonryAspectInfo,
} from '../utils/masonryLayout';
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
  getAssetRectSync?: (imageId: number) => HeroSourceRect | null;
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

interface LiveCellRect {
  screenX: number;
  listY: number;
  width: number;
  height: number;
  assetId?: number;
  listIndex?: number;
}

type LayoutTransitionKind = 'none' | 'flip' | 'cross-mode';

interface ActiveLayoutTransition {
  id: number;
  kind: LayoutTransitionKind;
  phase: 'measuring' | 'animating' | 'done';
  prevRects: Map<string, LiveCellRect>;
  expectedLayouts: Map<string, { x: number; y: number; width: number; height: number }> | null;
  settledKeys: Set<string>;
  measureWaitFrames: number;
  prevScrollY: number;
  nextScrollY: number;
  startedAt: number;
  expiresAt: number;
}

interface GalleryCellTransitionContextValue {
  listDataRef: { current: readonly any[] };
  isJustifiedRef: { current: boolean };
  containerOffsetXRef: { current: number };
  layoutSignatureRef: { current: string };
  liveCellRectsRef: { current: Map<string, LiveCellRect> };
  transitionRef: { current: ActiveLayoutTransition | null };
  activeTransitionId: SharedValue<number>;
  transitionProgress: SharedValue<number>;
  heroHiddenAssetIdSV: SharedValue<number>;
}

const GalleryCellTransitionContext = createContext<GalleryCellTransitionContextValue | null>(null);

function resolveCollectionItemKey(rawItem: any, index: number, isJustified: boolean): string {
  if (!rawItem) {
    return `idx-${index}`;
  }
  if (isJustified && 'cells' in rawItem && Array.isArray(rawItem.cells)) {
    const firstId = rawItem.cells[0]?.item?.id;
    return firstId !== undefined ? `jr-${firstId}` : `jr-${index}`;
  }
  if (rawItem.id !== undefined) {
    return String(rawItem.id);
  }
  return `idx-${index}`;
}

const AnimatedGalleryCell = memo(
  forwardRef<View, any>(function AnimatedGalleryCell(
    { children, index, onLayout, style, ...rest },
    ref,
  ) {
    const ctx = useContext(GalleryCellTransitionContext);
    const activeTransitionIdShared = ctx?.activeTransitionId;
    const transitionProgressShared = ctx?.transitionProgress;
    const heroHiddenAssetIdShared = ctx?.heroHiddenAssetIdSV;
    const flatStyle = StyleSheet.flatten(style) as ViewStyle | undefined;
    const left = typeof flatStyle?.left === 'number' ? flatStyle.left : 0;
    const top = typeof flatStyle?.top === 'number' ? flatStyle.top : 0;
    const width = typeof flatStyle?.width === 'number' ? flatStyle.width : 0;

    const rawItem = ctx?.listDataRef.current[index];
    const isJustifiedMode = Boolean(ctx?.isJustifiedRef.current);
    const cellAssetId =
      !isJustifiedMode && rawItem && typeof rawItem.id === 'number' ? rawItem.id : -1;
    const cellKey = ctx
      ? resolveCollectionItemKey(rawItem, index, isJustifiedMode)
      : `idx-${index}`;
    const layoutSignature = ctx?.layoutSignatureRef.current ?? '';

    const ctxRef = useRef(ctx);
    ctxRef.current = ctx;
    const cellKeyRef = useRef(cellKey);
    cellKeyRef.current = cellKey;
    const cellAssetIdRef = useRef(cellAssetId);
    cellAssetIdRef.current = cellAssetId;
    const indexRef = useRef(index);
    indexRef.current = index;
    const leftRef = useRef(left);
    leftRef.current = left;
    const topRef = useRef(top);
    topRef.current = top;
    const widthRef = useRef(width);
    widthRef.current = width;
    const measuredSizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });

    const cellAssetIdSV = useSharedValue<number>(cellAssetId);
    const cellTransitionId = useSharedValue(0);
    const startDx = useSharedValue(0);
    const startDy = useSharedValue(0);
    const startSx = useSharedValue(1);
    const startSy = useSharedValue(1);
    const startOpacity = useSharedValue(1);

    useLayoutEffect(() => {
      cellAssetIdSV.value = cellAssetId;
      const currentCtx = ctxRef.current;
      if (!currentCtx) {
        return;
      }
      const active = currentCtx.transitionRef.current;
      const now = Date.now();
      const curW = width > 0 ? width : measuredSizeRef.current.width;
      const curH = measuredSizeRef.current.height;

      if (!active || active.kind === 'none' || active.phase === 'done' || now > active.expiresAt) {
        if (cellTransitionId.value !== 0) {
          cellTransitionId.value = 0;
        }
        if (curW > 0 && curH > 0) {
          currentCtx.liveCellRectsRef.current.set(cellKey, {
            screenX: currentCtx.containerOffsetXRef.current + left,
            listY: top,
            width: curW,
            height: curH,
            assetId: cellAssetId,
            listIndex: index,
          });
        }
        return;
      }

      if (active.phase === 'measuring') {
        if (active.kind === 'flip') {
          const prev = active.prevRects.get(cellKey);
          const expected = active.expectedLayouts?.get(cellKey);
          if (!expected || (Math.abs(top - expected.y) <= 4 && Math.abs(left - expected.x) <= 4)) {
            active.settledKeys.add(cellKey);
          }
          const resolvedW = expected?.width ?? (curW > 0 ? curW : (prev?.width ?? 120));
          const resolvedH = expected?.height ?? (curH > 0 ? curH : (prev?.height ?? 120));
          if (prev && resolvedW > 0 && resolvedH > 0) {
            const curScreenX = currentCtx.containerOffsetXRef.current + left;
            const curScreenY = top - active.nextScrollY;
            const prevScreenY = prev.listY - active.prevScrollY;
            startDx.value = prev.screenX + prev.width / 2 - (curScreenX + resolvedW / 2);
            startDy.value = prevScreenY + prev.height / 2 - (curScreenY + resolvedH / 2);
            startSx.value = Math.max(0.25, Math.min(4, prev.width / resolvedW));
            startSy.value = Math.max(0.25, Math.min(4, prev.height / resolvedH));
            startOpacity.value = 1;
          } else {
            startDx.value = 0;
            startDy.value = 0;
            startSx.value = 0.92;
            startSy.value = 0.92;
            startOpacity.value = 0;
          }
        } else {
          active.settledKeys.add(cellKey);
          startDx.value = 0;
          startDy.value = 0;
          startSx.value = 0.97;
          startSy.value = 0.97;
          startOpacity.value = 0.35;
        }
        cellTransitionId.value = active.id;
      } else if (cellTransitionId.value !== active.id && now - active.startedAt < 120) {
        startDx.value = 0;
        startDy.value = 0;
        startSx.value = 0.94;
        startSy.value = 0.94;
        startOpacity.value = 0;
        cellTransitionId.value = active.id;
      }
    }, [
      cellAssetId,
      cellAssetIdSV,
      cellKey,
      cellTransitionId,
      layoutSignature,
      left,
      startDx,
      startDy,
      startOpacity,
      startSx,
      startSy,
      top,
      width,
    ]);

    const handleLayout = useCallback(
      (event: LayoutChangeEvent) => {
        onLayout?.(event);
        const { width: mw, height: mh } = event.nativeEvent.layout;
        measuredSizeRef.current = { width: mw, height: mh };
        const currentCtx = ctxRef.current;
        if (!currentCtx || mw <= 0 || mh <= 0) {
          return;
        }
        const active = currentCtx.transitionRef.current;
        if (!active || active.phase !== 'measuring' || Date.now() > active.expiresAt) {
          currentCtx.liveCellRectsRef.current.set(cellKeyRef.current, {
            screenX: currentCtx.containerOffsetXRef.current + leftRef.current,
            listY: topRef.current,
            width: mw,
            height: mh,
            assetId: cellAssetIdRef.current,
            listIndex: indexRef.current,
          });
        }
      },
      [onLayout],
    );

    const animatedStyle = useAnimatedStyle(() => {
      const hiddenAssetId = heroHiddenAssetIdShared ? heroHiddenAssetIdShared.value : -1;
      const isHeroHidden = hiddenAssetId > 0 && cellAssetIdSV.value > 0 && hiddenAssetId === cellAssetIdSV.value;
      if (!activeTransitionIdShared || !transitionProgressShared) {
        return {
          opacity: isHeroHidden ? 0 : 1,
          transform: [
            { translateX: 0 },
            { translateY: 0 },
            { scaleX: 1 },
            { scaleY: 1 },
          ],
        };
      }
      const p = transitionProgressShared.value;
      if (activeTransitionIdShared.value !== cellTransitionId.value || p >= 1) {
        return {
          opacity: isHeroHidden ? 0 : 1,
          transform: [
            { translateX: 0 },
            { translateY: 0 },
            { scaleX: 1 },
            { scaleY: 1 },
          ],
        };
      }
      const invP = 1 - p;
      return {
        opacity: isHeroHidden ? 0 : startOpacity.value + (1 - startOpacity.value) * p,
        transform: [
          { translateX: startDx.value * invP },
          { translateY: startDy.value * invP },
          { scaleX: startSx.value + (1 - startSx.value) * p },
          { scaleY: startSy.value + (1 - startSy.value) * p },
        ],
      };
    }, [
      activeTransitionIdShared,
      cellAssetIdSV,
      cellTransitionId,
      heroHiddenAssetIdShared,
      startDx,
      startDy,
      startOpacity,
      startSx,
      startSy,
      transitionProgressShared,
    ]);

    return (
      <View ref={ref} onLayout={handleLayout} style={style} {...rest}>
        <Animated.View style={[styles.cellAnimatedInner, animatedStyle]}>
          {children}
        </Animated.View>
      </View>
    );
  }),
);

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
  // UI-thread hero-hide shared value: hiding/restoring the dismiss-target cell NEVER triggers
  // React state updates or FlashList re-renders (-1 means no asset hidden).
  const heroHiddenAssetIdSV = useSharedValue<number>(-1);
  const setHeroHiddenAssetIdOnUi = useCallback(
    (id: number | null) => {
      heroHiddenAssetIdSV.value = typeof id === 'number' && id > 0 ? id : -1;
    },
    [heroHiddenAssetIdSV],
  );
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const stableTopInset = useStableTopInset();
  const isMasonry = viewMode === 'masonry';
  const isJustified = viewMode === 'justified';
  const isGrid = viewMode === 'grid';
  const isDetail = viewMode === 'detail';

  const densityTokens = useMemo(
    () => getDensityVisualTokens(viewMode, densityState),
    [densityState, viewMode],
  );

  const fallbackListRef = useRef<FlashListRef<any> | null>(null);
  const listViewportRef = useRef<View | null>(null);
  const listWindowOriginRef = useRef<{ x: number; y: number; valid: boolean }>({
    x: 0,
    y: 0,
    valid: false,
  });
  // Exact algebraic mapping from FlashList AutoLayoutView cell rect -> window rect:
  //   windowX = deltaX + entry.screenX
  //   windowY = deltaY + entry.listY - scrollOffset
  //   windowW = entry.width - widthDelta, windowH = entry.height - heightDelta
  // Automatically accounts for ListHeaderComponent height, contentContainerStyle padding,
  // edgeBleedStyle, and ThumbnailTile wrapper margins with 0.0px error.
  const cellCalibrationRef = useRef<{
    deltaX: number;
    deltaY: number;
    widthDelta: number;
    heightDelta: number;
    valid: boolean;
  }>({
    deltaX: 0,
    deltaY: 0,
    widthDelta: 0,
    heightDelta: 0,
    valid: false,
  });
  const calibrationRafRef = useRef<number | null>(null);
  const calibrateListWindowOriginRef = useRef<() => void>(() => {});
  const lastHeaderHeightRef = useRef<number>(-1);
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

  // WP2: Fine-grained Live Motion Wall store & refs declared before scroll/scrub handlers.
  const liveMotionStore = useMemo(() => createLiveGalleryMotionStore(), []);
  const isScrollingLiveRef = useRef(false);
  const scheduleLiveVideoSelectionRef = useRef<(delayMs?: number) => void>(() => undefined);

  const handleScrubbingChange = useCallback((dragging: boolean) => {
    isScrubbingRef.current = dragging;
    setIsScrubbing(dragging);
    if (dragging) {
      isScrollingLiveRef.current = true;
      liveMotionStore.setActiveIds([]);
    } else {
      isScrollingLiveRef.current = false;
      scheduleLiveVideoSelectionRef.current(220);
    }
  }, [liveMotionStore]);

  const useAnnotatedCard =
    cardPresentation === 'annotated' && densityTokens.allowAnnotationFooter;
  const layoutModeSignature = isJustified
    ? `justified-${densityTokens.targetHeight ?? 150}`
    : isDetail
      ? 'detail'
      : isGrid
        ? `grid-${densityTokens.columns}`
        : `masonry-${densityTokens.columns}-${useAnnotatedCard ? 'annotated' : 'pure'}`;
  // Keep a single FlashList mounted across all viewMode and column-count switches so
  // ViewHolderCollection never drops to opacity 0 on remount (zero white-screen flash).
  const flashListKey =
    datasetResetKey !== undefined && datasetResetKey !== null
      ? `collection-ds-${String(datasetResetKey)}`
      : 'collection-root';

  const reducedMotion = useReducedMotion();
  const prevDatasetResetKeyRef = useRef(datasetResetKey);
  const prevLayoutSignatureRef = useRef(layoutModeSignature);
  const prevModeStateRef = useRef({
    viewMode,
    isSingleAssetTile: isMasonry || isGrid,
  });

  const liveCellRectsRef = useRef<Map<string, LiveCellRect>>(new Map());
  const transitionRef = useRef<ActiveLayoutTransition | null>(null);
  const transitionIdCounterRef = useRef(0);
  const transitionRafRef = useRef<number | null>(null);
  const transitionCleanupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSyncScrollRef = useRef<number | null>(null);
  const pendingTransitionSetupRef = useRef<{ id: number; reset: boolean } | null>(null);

  const activeTransitionId = useSharedValue(0);
  const transitionProgress = useSharedValue(1);
  const listDataRef = useRef<readonly any[]>(images);
  const containerOffsetXRef = useRef(
    isMasonry || isGrid ? densityTokens.horizontalPadding - densityTokens.gap / 2 : 0,
  );
  containerOffsetXRef.current =
    isMasonry || isGrid ? densityTokens.horizontalPadding - densityTokens.gap / 2 : 0;
  const layoutSignatureRef = useRef(layoutModeSignature);
  layoutSignatureRef.current = layoutModeSignature;

  useEffect(() => {
    const callbacksMap = cellRefCallbacksMapRef.current;
    const viewsMap = cellViewsMapRef.current;
    const liveRects = liveCellRectsRef.current;
    return () => {
      if (transitionRafRef.current !== null) {
        cancelAnimationFrame(transitionRafRef.current);
        transitionRafRef.current = null;
      }
      if (transitionCleanupTimerRef.current !== null) {
        clearTimeout(transitionCleanupTimerRef.current);
        transitionCleanupTimerRef.current = null;
      }
      cancelAnimation(transitionProgress);
      callbacksMap.clear();
      viewsMap.clear();
      liveRects.clear();
      markScrollEnded();
    };
  }, [flashListKey, transitionProgress]);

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
      if (!cellCalibrationRef.current.valid && calibrationRafRef.current === null) {
        calibrationRafRef.current = requestAnimationFrame(() => {
          calibrationRafRef.current = null;
          calibrateListWindowOriginRef.current();
        });
      }
    } else {
      cellViewsMapRef.current.delete(imageId);
      cellRefCallbacksMapRef.current.delete(imageId);
      liveCellRectsRef.current.delete(String(imageId));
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
        const screenDims = Dimensions.get('screen');
        const maxViewportHeight = Math.max(
          windowHeight,
          viewportHeightRef.current,
          screenDims.height,
        );
        const maxViewportWidth = Math.max(windowWidth, screenDims.width);
        try {
          view.measureInWindow((x, y, width, height) => {
            const isVisibleInViewport =
              Number.isFinite(x) &&
              Number.isFinite(y) &&
              width > 0 &&
              height > 0 &&
              y + height > 0 &&
              y < maxViewportHeight &&
              x + width > 0 &&
              x < maxViewportWidth;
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

  const calibrateListWindowOrigin = useCallback(() => {
    listViewportRef.current?.measureInWindow((wx, wy) => {
      if (Number.isFinite(wx) && Number.isFinite(wy)) {
        listWindowOriginRef.current = { x: wx, y: wy, valid: true };
      }
    });
    // Sample one mounted visible tile to capture exact combined offset (window origin +
    // ListHeaderComponent height + contentContainerStyle padding + edgeBleedStyle + tile margins).
    const activeTransition = transitionRef.current;
    if (activeTransition && activeTransition.kind !== 'none' && activeTransition.phase !== 'done') {
      cellCalibrationRef.current.valid = false;
      return;
    }
    const scrollAtMeasure = effectiveScrollOffsetRef.current;
    for (const [sampleId, sampleView] of cellViewsMapRef.current.entries()) {
      const sampleEntry = liveCellRectsRef.current.get(String(sampleId));
      const expectedIndex = indexByIdRef.current.get(sampleId);
      if (
        !sampleEntry ||
        sampleEntry.assetId !== sampleId ||
        expectedIndex === undefined ||
        sampleEntry.listIndex !== expectedIndex ||
        listDataRef.current[expectedIndex]?.id !== sampleId ||
        sampleEntry.width <= 4 ||
        sampleEntry.height <= 4
      ) {
        continue;
      }
      try {
        sampleView.measureInWindow((wx, wy, ww, wh) => {
          // Discard if scroll moved significantly while measureInWindow crossed the bridge
          if (Math.abs(effectiveScrollOffsetRef.current - scrollAtMeasure) > 1) {
            return;
          }
          if (
            Number.isFinite(wx) &&
            Number.isFinite(wy) &&
            Number.isFinite(ww) &&
            Number.isFinite(wh) &&
            ww > 4 &&
            wh > 4
          ) {
            cellCalibrationRef.current = {
              deltaX: wx - sampleEntry.screenX,
              deltaY: wy - (sampleEntry.listY - scrollAtMeasure),
              widthDelta: sampleEntry.width - ww,
              heightDelta: sampleEntry.height - wh,
              valid: true,
            };
          }
        });
      } catch {
        // Ignore stale native view ref during recycle
      }
      return;
    }
  }, [effectiveScrollOffsetRef]);
  calibrateListWindowOriginRef.current = calibrateListWindowOrigin;

  const scheduleRecalibration = useCallback(() => {
    cellCalibrationRef.current.valid = false;
    if (calibrationRafRef.current !== null) {
      cancelAnimationFrame(calibrationRafRef.current);
    }
    calibrationRafRef.current = requestAnimationFrame(() => {
      calibrationRafRef.current = null;
      calibrateListWindowOrigin();
    });
  }, [calibrateListWindowOrigin]);

  useEffect(() => {
    listWindowOriginRef.current.valid = false;
    scheduleRecalibration();
    return () => {
      if (calibrationRafRef.current !== null) {
        cancelAnimationFrame(calibrationRafRef.current);
        calibrationRafRef.current = null;
      }
    };
  }, [
    isSelectionMode,
    layoutModeSignature,
    scheduleRecalibration,
    stableTopInset,
    windowHeight,
    windowWidth,
  ]);

  const getAssetRectSync = useCallback(
    (imageId: number): HeroSourceRect | null => {
      // Only use zero-bridge sync math for pure single-tile grid/masonry cells with exact cell calibration
      const activeTransition = transitionRef.current;
      if (
        (!isGrid && !(isMasonry && !useAnnotatedCard)) ||
        !listWindowOriginRef.current.valid ||
        !cellCalibrationRef.current.valid ||
        (activeTransition && activeTransition.kind !== 'none' && activeTransition.phase !== 'done')
      ) {
        return null;
      }
      if (!cellViewsMapRef.current.has(imageId)) {
        return null;
      }
      const entry = liveCellRectsRef.current.get(String(imageId));
      if (!entry || entry.assetId !== imageId) {
        return null;
      }
      const expectedIndex = indexByIdRef.current.get(imageId);
      if (expectedIndex === undefined || entry.listIndex !== expectedIndex) {
        return null;
      }
      const currentData = listDataRef.current;
      if (currentData[expectedIndex]?.id !== imageId) {
        return null;
      }

      const origin = listWindowOriginRef.current;
      const cal = cellCalibrationRef.current;
      const tileX = cal.deltaX + entry.screenX;
      const tileY = cal.deltaY + entry.listY - effectiveScrollOffsetRef.current;
      const tileW = entry.width - cal.widthDelta;
      const tileH = entry.height - cal.heightDelta;

      const screenDims = Dimensions.get('screen');
      const maxViewportHeight = Math.max(windowHeight, viewportHeightRef.current, screenDims.height);
      const maxViewportWidth = Math.max(windowWidth, screenDims.width);
      const isVisibleInViewport =
        Number.isFinite(tileX) &&
        Number.isFinite(tileY) &&
        tileW > 4 &&
        tileH > 4 &&
        tileY + tileH > origin.y &&
        tileY < maxViewportHeight &&
        tileX + tileW > 0 &&
        tileX < maxViewportWidth;

      if (!isVisibleInViewport) {
        return null;
      }

      return {
        x: tileX,
        y: tileY,
        width: tileW,
        height: tileH,
        borderRadius: densityTokens.borderRadius,
      };
    },
    [
      densityTokens.borderRadius,
      effectiveScrollOffsetRef,
      isGrid,
      isMasonry,
      useAnnotatedCard,
      windowHeight,
      windowWidth,
    ],
  );

  useImperativeHandle(
    collectionRef,
    () => ({
      scrollToOffset,
      scrollToIndex,
      measureAssetRect,
      getAssetRectSync,
    }),
    [getAssetRectSync, measureAssetRect, scrollToIndex, scrollToOffset],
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
      setHeroHiddenAssetId: setHeroHiddenAssetIdOnUi,
      heroHiddenAssetIdSV,
    });
  }, [heroHiddenAssetIdSV, measureAssetRect, resolvedHeroScopeKey, scrollToAssetAndMeasure, setHeroHiddenAssetIdOnUi, space]);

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

  const listData = isJustified ? justifiedRows : images;
  listDataRef.current = listData;

  const isSingleAssetTile = isMasonry || isGrid;
  const didDatasetReset = prevDatasetResetKeyRef.current !== datasetResetKey;

  if (didDatasetReset) {
    prevDatasetResetKeyRef.current = datasetResetKey;
    prevLayoutSignatureRef.current = layoutModeSignature;
    prevModeStateRef.current = { viewMode, isSingleAssetTile };
    pendingAnchorIdRef.current = null;
    pendingSyncScrollRef.current = 0;
    capturedScrollOffsetRef.current = 0;
    transitionRef.current = null;
    liveCellRectsRef.current.clear();
    pendingTransitionSetupRef.current = { id: 0, reset: true };
  } else if (prevLayoutSignatureRef.current !== layoutModeSignature) {
    const prevModeState = prevModeStateRef.current;
    prevLayoutSignatureRef.current = layoutModeSignature;
    prevModeStateRef.current = { viewMode, isSingleAssetTile };

    const preservedOffset = Math.max(
      effectiveScrollOffsetRef.current,
      capturedScrollOffsetRef.current,
    );
    const prevRectsSnapshot = new Map(liveCellRectsRef.current);

    const transitionKind: LayoutTransitionKind =
      reducedMotion || images.length === 0
        ? 'none'
        : prevModeState.isSingleAssetTile && isSingleAssetTile
          ? 'flip'
          : 'cross-mode';

    let expectedLayouts: Map<string, { x: number; y: number; width: number; height: number }> | null =
      null;
    if (transitionKind === 'flip') {
      if (isMasonry && !useAnnotatedCard) {
        const estimate = computeMasonryEstimates(images, {
          containerWidth: windowWidth,
          columns: densityTokens.columns,
          gap: densityTokens.gap,
          rowGap: densityTokens.rowGap,
          horizontalPadding: densityTokens.horizontalPadding,
          maxHeightRatio: densityTokens.maxHeightRatio,
          allowPanoramaSpan: densityTokens.allowPanoramaSpan,
        });
        expectedLayouts = new Map();
        const containerOffset = densityTokens.horizontalPadding - densityTokens.gap / 2;
        for (const p of estimate.placements) {
          expectedLayouts.set(String(p.id), {
            x: p.x - containerOffset - densityTokens.gap / 2,
            y: p.y,
            width: p.width + densityTokens.gap,
            height: p.height + densityTokens.rowGap,
          });
        }
      } else if (isGrid) {
        expectedLayouts = new Map();
        const cols = Math.max(1, densityTokens.columns);
        const colStride = gridCellSize + densityTokens.gap;
        const rowStride = gridCellSize + densityTokens.rowGap;
        for (let i = 0; i < images.length; i += 1) {
          const col = i % cols;
          const row = Math.floor(i / cols);
          expectedLayouts.set(String(images[i].id), {
            x: col * colStride,
            y: row * rowStride,
            width: colStride,
            height: rowStride,
          });
        }
      }
    }

    let targetScrollY = 0;
    let estimatedTotalHeight = 0;
    if (preservedOffset > 16) {
      const targetId = anchorImageIdRef.current ?? images[0]?.id ?? null;
      const prevAnchorRect =
        targetId !== null ? prevRectsSnapshot.get(String(targetId)) : undefined;
      let newAnchorY: number | undefined;

      if (expectedLayouts && targetId !== null) {
        newAnchorY = expectedLayouts.get(String(targetId))?.y;
      }
      if (isMasonry) {
        const estimate =
          newAnchorY !== undefined
            ? null
            : computeMasonryEstimates(images, {
                containerWidth: windowWidth,
                columns: densityTokens.columns,
                gap: densityTokens.gap,
                rowGap: densityTokens.rowGap,
                horizontalPadding: densityTokens.horizontalPadding,
                maxHeightRatio: densityTokens.maxHeightRatio,
                allowPanoramaSpan: densityTokens.allowPanoramaSpan,
                extraBottomHeight: useAnnotatedCard ? () => 30 : undefined,
              });
        if (estimate) {
          estimatedTotalHeight = estimate.totalHeight;
          if (targetId !== null) {
            newAnchorY = estimate.placements.find((p) => Number(p.id) === targetId)?.y;
          }
        } else if (expectedLayouts && images.length > 0) {
          let maxBottom = 0;
          expectedLayouts.forEach((v) => {
            maxBottom = Math.max(maxBottom, v.y + v.height);
          });
          estimatedTotalHeight = maxBottom;
        }
      } else if (isGrid) {
        const cols = Math.max(1, densityTokens.columns);
        const rowStride = gridCellSize + densityTokens.rowGap;
        estimatedTotalHeight = Math.ceil(images.length / cols) * rowStride;
        if (newAnchorY === undefined && targetId !== null) {
          const idx = indexById.get(targetId);
          if (idx !== undefined) {
            newAnchorY = Math.floor(idx / cols) * rowStride;
          }
        }
      } else if (isJustified) {
        let accY = 0;
        const targetRowIdx =
          targetId !== null ? (justifiedRowIndexById.get(targetId) ?? -1) : -1;
        for (let r = 0; r < justifiedRows.length; r += 1) {
          if (r === targetRowIdx) {
            newAnchorY = accY;
          }
          accY += justifiedRows[r].height + densityTokens.rowGap;
        }
        estimatedTotalHeight = accY;
      } else {
        const approxRowHeight = 82;
        estimatedTotalHeight = images.length * approxRowHeight;
        if (targetId !== null) {
          const idx = indexById.get(targetId);
          if (idx !== undefined) {
            newAnchorY = idx * approxRowHeight;
          }
        }
      }

      if (preservedOffset <= 180) {
        targetScrollY = preservedOffset;
      } else if (newAnchorY !== undefined && prevAnchorRect) {
        targetScrollY = Math.max(0, preservedOffset + (newAnchorY - prevAnchorRect.listY));
      } else if (newAnchorY !== undefined) {
        targetScrollY = Math.max(0, newAnchorY);
      } else {
        targetScrollY = preservedOffset;
        pendingAnchorIdRef.current = targetId;
      }

      if (estimatedTotalHeight > 0 && viewportHeightRef.current > 0) {
        const approxMaxScroll = Math.max(0, estimatedTotalHeight + 220 - viewportHeightRef.current);
        targetScrollY = Math.min(targetScrollY, approxMaxScroll);
      }
      capturedScrollOffsetRef.current = targetScrollY;
    } else {
      pendingAnchorIdRef.current = null;
      capturedScrollOffsetRef.current = 0;
      targetScrollY = 0;
    }

    pendingSyncScrollRef.current = targetScrollY;

    if (transitionKind !== 'none') {
      const nextId = transitionIdCounterRef.current + 1;
      transitionIdCounterRef.current = nextId;
      pendingTransitionSetupRef.current = { id: nextId, reset: false };
      transitionRef.current = {
        id: nextId,
        kind: transitionKind,
        phase: 'measuring',
        prevRects: prevRectsSnapshot,
        expectedLayouts,
        settledKeys: new Set(),
        measureWaitFrames: 0,
        prevScrollY: preservedOffset,
        nextScrollY: targetScrollY,
        startedAt: Date.now(),
        expiresAt: Date.now() + 360,
      };
    } else {
      transitionRef.current = null;
      pendingTransitionSetupRef.current = { id: 0, reset: true };
    }
  }

  const scheduleTransitionAnimation = useCallback(() => {
    const active = transitionRef.current;
    if (!active || active.kind === 'none' || active.phase !== 'measuring') {
      return;
    }
    if (transitionRafRef.current !== null) {
      cancelAnimationFrame(transitionRafRef.current);
    }
    const scheduledId = active.id;
    const stepWaitOrStart = () => {
      transitionRafRef.current = null;
      const current = transitionRef.current;
      if (!current || current.id !== scheduledId || current.phase !== 'measuring') {
        return;
      }
      if (
        current.kind === 'flip' &&
        current.expectedLayouts &&
        current.settledKeys.size === 0 &&
        current.measureWaitFrames < 3
      ) {
        current.measureWaitFrames += 1;
        transitionRafRef.current = requestAnimationFrame(stepWaitOrStart);
        return;
      }
      current.phase = 'animating';
      const duration = current.kind === 'flip' ? 260 : 200;
      transitionProgress.value = withTiming(1, {
        duration,
        easing: Easing.bezier(0.22, 1, 0.36, 1),
      });
      if (transitionCleanupTimerRef.current !== null) {
        clearTimeout(transitionCleanupTimerRef.current);
      }
      transitionCleanupTimerRef.current = setTimeout(() => {
        transitionCleanupTimerRef.current = null;
        if (transitionRef.current?.id === scheduledId) {
          transitionRef.current.phase = 'done';
        }
      }, duration + 40);
    };
    transitionRafRef.current = requestAnimationFrame(stepWaitOrStart);
  }, [transitionProgress]);

  useLayoutEffect(() => {
    if (!enableFastScrubber) {
      setIsCollectionScrolling(false);
    }
  }, [enableFastScrubber]);

  useLayoutEffect(() => {
    if (pendingTransitionSetupRef.current !== null) {
      const setup = pendingTransitionSetupRef.current;
      pendingTransitionSetupRef.current = null;
      cancelAnimation(transitionProgress);
      if (setup.reset) {
        activeTransitionId.value = 0;
        transitionProgress.value = 1;
      } else {
        activeTransitionId.value = setup.id;
        transitionProgress.value = 0;
      }
    }
    if (pendingSyncScrollRef.current !== null) {
      const targetOffset = pendingSyncScrollRef.current;
      pendingSyncScrollRef.current = null;
      fallbackListRef.current?.scrollToOffset({ offset: targetOffset, animated: false });
      effectiveScrollOffsetRef.current = targetOffset;
      if (scrollY) {
        scrollY.value = targetOffset;
      }
    }
    if (transitionRef.current?.phase === 'measuring') {
      scheduleTransitionAnimation();
    }
  }, [
    activeTransitionId,
    datasetResetKey,
    effectiveScrollOffsetRef,
    layoutModeSignature,
    scheduleTransitionAnimation,
    scrollY,
    transitionProgress,
  ]);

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

  const handleCommitLayoutEffect = useCallback(() => {
    restorePendingAnchor();
    if (transitionRef.current?.phase === 'measuring') {
      scheduleTransitionAnimation();
    }
  }, [restorePendingAnchor, scheduleTransitionAnimation]);

  const cellTransitionContextValue = useMemo<GalleryCellTransitionContextValue>(
    () => ({
      listDataRef,
      isJustifiedRef,
      containerOffsetXRef,
      layoutSignatureRef,
      liveCellRectsRef,
      transitionRef,
      activeTransitionId,
      transitionProgress,
      heroHiddenAssetIdSV,
    }),
    [activeTransitionId, heroHiddenAssetIdSV, transitionProgress],
  );

  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 25 }).current;

  // WP2: Fine-grained Live Motion Wall scheduler (max 2 concurrent muted textureView videos).
  const isRouteFocused = useRouteFocus();
  const [liveMotionEnabled, setLiveMotionEnabled] = useState<boolean>(() =>
    getLiveGalleryMotionEnabledSync(space),
  );
  const [isAppActive, setIsAppActive] = useState<boolean>(() => AppState.currentState === 'active');
  const memoryPressureRef = useRef(false);
  const liveMotionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const liveScrollEndFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const liveVisibleVideoIdsRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    let cancelled = false;
    liveMotionStore.setActiveIds([]);
    setLiveMotionEnabled(getLiveGalleryMotionEnabledSync(space));
    void loadLiveGalleryMotionEnabled(space).then((val) => {
      if (!cancelled) setLiveMotionEnabled(val);
    });
    const unsubPref = subscribeLiveGalleryMotionPreference(() => {
      setLiveMotionEnabled(getLiveGalleryMotionEnabledSync(space));
    });
    return () => {
      cancelled = true;
      unsubPref();
    };
  }, [liveMotionStore, space]);

  useEffect(() => {
    liveMotionStore.setActiveIds([]);
  }, [datasetResetKey, liveMotionStore]);

  useEffect(() => {
    let memRecoverTimer: ReturnType<typeof setTimeout> | null = null;
    const appSub = AppState.addEventListener('change', (nextState) => {
      const active = nextState === 'active';
      setIsAppActive(active);
      if (!active) {
        liveMotionStore.setActiveIds([]);
        clearVideoTileSpriteCache();
      } else {
        memoryPressureRef.current = false;
        scheduleLiveVideoSelectionRef.current(220);
      }
    });
    const memSub = addNativeMemoryPressureListener(() => {
      memoryPressureRef.current = true;
      liveMotionStore.setActiveIds([]);
      clearVideoTileSpriteCache();
      if (memRecoverTimer) clearTimeout(memRecoverTimer);
      memRecoverTimer = setTimeout(() => {
        memoryPressureRef.current = false;
        scheduleLiveVideoSelectionRef.current(220);
      }, 15_000);
    });
    return () => {
      if (memRecoverTimer) clearTimeout(memRecoverTimer);
      appSub.remove();
      memSub?.remove();
    };
  }, [liveMotionStore]);

  const flushLiveVideoSelection = useCallback(() => {
    const viewportH = viewportHeightRef.current;
    const scrollYOffset = effectiveScrollOffsetRef.current;
    const cal = cellCalibrationRef.current;
    const origin = listWindowOriginRef.current;
    const listYOffset = cal.valid && origin.valid ? Math.max(0, cal.deltaY - origin.y) : 0;
    const candidates: LiveVideoCandidateRect[] = [];

    if (!isJustified) {
      for (const rect of liveCellRectsRef.current.values()) {
        if (typeof rect.assetId !== 'number') continue;
        const item = itemByIdRef.current.get(rect.assetId);
        if (!item || item.mediaType !== 'video') continue;
        if (
          liveVisibleVideoIdsRef.current.size > 0 &&
          !liveVisibleVideoIdsRef.current.has(item.id)
        ) {
          continue;
        }
        const top = rect.listY + listYOffset - scrollYOffset;
        candidates.push({
          id: item.id,
          top,
          bottom: top + rect.height,
          durationMs: item.durationMs,
        });
      }
    }

    const nextIds = selectActiveLiveVideoIds(candidates, {
      isEnabledByUser: liveMotionEnabled && !isJustified && !isDetail,
      space,
      isScrolling: isScrollingLiveRef.current || isScrubbingRef.current,
      isSelectionMode,
      isRouteFocused,
      isAppActive,
      reducedMotion,
      memoryPressureActive: memoryPressureRef.current,
      viewportHeight: viewportH,
    });
    liveMotionStore.setActiveIds(nextIds);
  }, [
    effectiveScrollOffsetRef,
    isAppActive,
    isDetail,
    isJustified,
    isRouteFocused,
    isSelectionMode,
    liveCellRectsRef,
    liveMotionEnabled,
    liveMotionStore,
    reducedMotion,
    space,
  ]);

  const scheduleLiveVideoSelection = useCallback(
    (delayMs = 220) => {
      if (liveMotionTimerRef.current) {
        clearTimeout(liveMotionTimerRef.current);
      }
      liveMotionTimerRef.current = setTimeout(() => {
        liveMotionTimerRef.current = null;
        flushLiveVideoSelection();
      }, delayMs);
    },
    [flushLiveVideoSelection],
  );
  scheduleLiveVideoSelectionRef.current = scheduleLiveVideoSelection;

  useEffect(() => {
    if (!liveMotionEnabled || isSelectionMode || !isRouteFocused || !isAppActive || reducedMotion) {
      liveMotionStore.setActiveIds([]);
      return;
    }
    scheduleLiveVideoSelection(260);
    return () => {
      if (liveMotionTimerRef.current) {
        clearTimeout(liveMotionTimerRef.current);
        liveMotionTimerRef.current = null;
      }
    };
  }, [
    images.length,
    isAppActive,
    isRouteFocused,
    isSelectionMode,
    liveMotionEnabled,
    liveMotionStore,
    reducedMotion,
    scheduleLiveVideoSelection,
  ]);

  useEffect(() => {
    return () => {
      if (liveMotionTimerRef.current) {
        clearTimeout(liveMotionTimerRef.current);
      }
      if (liveScrollEndFallbackTimerRef.current) {
        clearTimeout(liveScrollEndFallbackTimerRef.current);
      }
      liveMotionStore.setActiveIds([]);
    };
  }, [liveMotionStore]);

  const handleViewableItemsChanged = useCallback(
    (info: { viewableItems: ViewToken<any>[] }) => {
      const visibleVideos = new Set<number>();
      for (const token of info.viewableItems) {
        if (!token.isViewable || !token.item) continue;
        if (!('cells' in token.item) && token.item.mediaType === 'video' && typeof token.item.id === 'number') {
          visibleVideos.add(token.item.id);
        }
      }
      liveVisibleVideoIdsRef.current = visibleVideos;
      if (!isScrollingLiveRef.current) {
        scheduleLiveVideoSelectionRef.current(180);
      }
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
          <JustifiedHeroVisibilityCell assetId={item.id} hiddenAssetIdSV={heroHiddenAssetIdSV}>
            {renderAsset(item, itemIndex, true, {
              aspectRatio: 'auto',
              imageHeight: cellHeight,
              isTallOverflow: aspect.isTallOverflow,
              isUltraWide: aspect.isUltraWide,
              span: 1,
              densityTokens,
              cardPresentation: 'pure',
              heroHidden: false,
            })}
          </JustifiedHeroVisibilityCell>
        </View>
      );
    },
    [densityTokens, getCellRefCallback, heroHiddenAssetIdSV, renderAsset],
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
              cellRadius={densityTokens.borderRadius}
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
              heroHidden: false,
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
                heroHidden: false,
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
              heroHidden: false,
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
      isDetail,
      isGrid,
      isJustified,
      masonryColumnWidth,
      renderAsset,
      renderJustifiedCell,
      useAnnotatedCard,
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

  const extraData = useMemo(
    () => ({
      viewMode,
      densityState,
      cardPresentation,
      selectedIds,
      isSelectionMode,
    }),
    [
      cardPresentation,
      densityState,
      isSelectionMode,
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
  const safeScrubberTopInset = scrubberTopInset ?? Math.max(stableTopInset + 108, 120);
  // Keep header/empty slots full-bleed across 0..windowWidth when FlashList applies masonry horizontalPadding + edgeBleedStyle.
  const outerBleedCompensation =
    isMasonry || isGrid ? densityTokens.horizontalPadding - densityTokens.gap / 2 : 0;

  const listEmptyElement = useMemo(
    () =>
      emptyComponent ? (
        <View
          style={[
            styles.emptyWrap,
            outerBleedCompensation !== 0 ? { marginHorizontal: -outerBleedCompensation } : null,
          ]}
        >
          {emptyComponent}
        </View>
      ) : null,
    [emptyComponent, outerBleedCompensation],
  );
  const handleListHeaderLayout = useCallback(
    (e: { nativeEvent: { layout: { height: number } } }) => {
      const nextHeight = Math.round(e.nativeEvent.layout.height);
      if (Math.abs(nextHeight - lastHeaderHeightRef.current) > 1) {
        lastHeaderHeightRef.current = nextHeight;
        scheduleRecalibration();
      }
    },
    [scheduleRecalibration],
  );
  const listHeaderElement = useMemo(
    () =>
      headerComponent ? (
        <View
          onLayout={handleListHeaderLayout}
          style={[
            outerBleedCompensation !== 0 ? { marginHorizontal: -outerBleedCompensation } : null,
            (isMasonry || isJustified) && images.length > 0 && densityTokens.rowGap > 0
              ? { marginBottom: densityTokens.rowGap }
              : null,
          ]}
        >
          {headerComponent}
        </View>
      ) : null,
    [densityTokens.rowGap, handleListHeaderLayout, headerComponent, images.length, isJustified, isMasonry, outerBleedCompensation],
  );

  const handleContainerLayout = useCallback(
    (e: { nativeEvent: { layout: { height: number } } }) => {
      const prevHeight = viewportHeightRef.current;
      const nextHeight = e.nativeEvent.layout.height;
      viewportHeightRef.current = nextHeight;
      maxScrollOffsetRef.current = Math.max(0, contentHeightRef.current - nextHeight);
      if (enableFastScrubber) {
        setViewportHeight(nextHeight);
      }
      if (prevHeight <= 0 && nextHeight > 0 && !isScrollingLiveRef.current) {
        scheduleLiveVideoSelectionRef.current(180);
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
    if (liveScrollEndFallbackTimerRef.current) {
      clearTimeout(liveScrollEndFallbackTimerRef.current);
      liveScrollEndFallbackTimerRef.current = null;
    }
    isScrollingLiveRef.current = true;
    liveMotionStore.setActiveIds([]);
    if (enableFastScrubber) {
      setIsCollectionScrolling(true);
    }
    scrollHandlers.onMomentumScrollBegin();
  }, [enableFastScrubber, liveMotionStore, scrollHandlers]);

  const handleMomentumScrollEnd = useCallback(() => {
    if (liveScrollEndFallbackTimerRef.current) {
      clearTimeout(liveScrollEndFallbackTimerRef.current);
      liveScrollEndFallbackTimerRef.current = null;
    }
    isScrollingLiveRef.current = false;
    scheduleLiveVideoSelection(220);
    if (enableFastScrubber) {
      setIsCollectionScrolling(false);
    }
    scrollHandlers.onMomentumScrollEnd();
  }, [enableFastScrubber, scheduleLiveVideoSelection, scrollHandlers]);

  const handleScrollBeginDrag = useCallback(() => {
    if (liveScrollEndFallbackTimerRef.current) {
      clearTimeout(liveScrollEndFallbackTimerRef.current);
      liveScrollEndFallbackTimerRef.current = null;
    }
    isScrollingLiveRef.current = true;
    liveMotionStore.setActiveIds([]);
    if (enableFastScrubber) {
      setIsCollectionScrolling(true);
    }
    scrollHandlers.onScrollBeginDrag();
  }, [enableFastScrubber, liveMotionStore, scrollHandlers]);

  const handleScrollEndDrag = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      scrollHandlers.onScrollEndDrag(e);
      if (liveScrollEndFallbackTimerRef.current) {
        clearTimeout(liveScrollEndFallbackTimerRef.current);
        liveScrollEndFallbackTimerRef.current = null;
      }
      const vel = e?.nativeEvent?.velocity;
      const stopped = !vel || (Math.abs(vel.y) < 0.05 && Math.abs(vel.x) < 0.05);
      if (stopped) {
        isScrollingLiveRef.current = false;
        scheduleLiveVideoSelection(220);
      } else {
        // Android borderline flicks / edge overscroll may never emit onMomentumScrollBegin/End.
        liveScrollEndFallbackTimerRef.current = setTimeout(() => {
          liveScrollEndFallbackTimerRef.current = null;
          isScrollingLiveRef.current = false;
          scheduleLiveVideoSelectionRef.current(220);
        }, 180);
      }
      if (enableFastScrubber && stopped) {
        setIsCollectionScrolling(false);
      }
    },
    [enableFastScrubber, scheduleLiveVideoSelection, scrollHandlers],
  );

  return (
    <GestureDetector gesture={composedGesture}>
      <View
        onLayout={handleContainerLayout}
        style={styles.container}
        {...(panHandlers ?? {})}
      >
        <View
          collapsable={false}
          onLayout={calibrateListWindowOrigin}
          ref={listViewportRef}
          style={styles.listViewport}
        >
          <Animated.View style={[styles.listWrapper, animatedContainerStyle, edgeBleedStyle]}>
            <LiveGalleryMotionContext.Provider value={liveMotionStore}>
              <GalleryCellTransitionContext.Provider value={cellTransitionContextValue}>
              <FlashList
                key={flashListKey}
                ref={assignListRef}
                CellRendererComponent={AnimatedGalleryCell}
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
                onCommitLayoutEffect={handleCommitLayoutEffect}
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
            </GalleryCellTransitionContext.Provider>
            </LiveGalleryMotionContext.Provider>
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
          <View pointerEvents="none" style={[styles.tierToastWrap, { top: stableTopInset + 56 }]}>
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
  justifiedHeroWrap: {
    height: '100%',
    width: '100%',
  },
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
  cellAnimatedInner: {
    width: '100%',
  },
  emptyWrap: {
    minHeight: 320,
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
