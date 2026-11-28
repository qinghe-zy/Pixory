import { Ionicons } from '@expo/vector-icons';
import { VolumeManager } from 'react-native-volume-manager';
import * as Haptics from 'expo-haptics';
import { Image as ExpoImage } from 'expo-image';
import * as ScreenOrientation from 'expo-screen-orientation';
import { StatusBar as ExpoStatusBar } from 'expo-status-bar';
import { forwardRef, useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import {
  ActivityIndicator,
  Animated,
  BackHandler,
  FlatList,
  PixelRatio,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
  type ListRenderItemInfo,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewProps,
  type ViewToken,
} from 'react-native';
import { ScrollView as GestureScrollView } from 'react-native-gesture-handler';
import { useReducedMotion, useSharedValue } from 'react-native-reanimated';

import { AppActionSheet } from '../components/AppActionSheet';
import { AppDialog } from '../components/AppDialog';
import { useToast } from '../components/AppToast';
import {
  SharedAssetHeroOverlay,
  type HeroSourceRect,
} from '../components/SharedAssetHeroOverlay';
import { ViewerAmbientBackdrop } from '../components/viewer/ViewerAmbientBackdrop';
import { ViewerCurationSheet } from '../components/viewer/ViewerCurationSheet';
import {
  ViewerDismissGestureLayer,
  type ViewerDismissGestureHandle,
} from '../components/viewer/ViewerDismissGestureLayer';
import { ViewerHudOverlay } from '../components/viewer/ViewerHudOverlay';
import { ViewerSettingsSheet } from '../components/viewer/ViewerSettingsSheet';
import {
  computeCanvasBaseDimensions,
  READER_ZONE_EDGE_RATIO,
  ZoomableImageCanvas,
  type ExternalBlockingGestureTarget,
} from '../components/viewer/ZoomableImageCanvas';
import {
  imageRepository,
  runWithDatabaseSpace,
  type ImageListItem,
} from '../database';
import { colors, metrics, radius, spacing, typography } from '../design/tokens';
import { useImageReaderData } from '../hooks/useImageReaderData';
import { MediaImagePrefetchCoordinator } from '../media/mediaImagePrefetchCoordinator';
import { MediaLastViewedQueue } from '../media/mediaLastViewedQueue';
import { type MediaMemoryPressure } from '../media/mediaPrefetchPolicy';
import { addNativeMemoryPressureListener } from '../native/pixoryMediaModule';
import {
  clearGalleryHeroHiddenAsset,
  prepareGalleryHeroReturnTarget,
  refreshGalleryHeroReturnTargetFast,
  setGalleryHeroHiddenAsset,
} from '../navigation/galleryHeroCoordinator';
import type { ImageViewerContext } from '../navigation/imageViewerContext';
import { emitAssetDeleted, emitAssetPatched } from '../services/assetMutationEvents';
import { setLastViewedAssetId } from '../services/globalViewState';
import type { PaletteSwatch } from '../services/imagePaletteService';
import type { ImageColorHueBucket } from '../utils/colorSpectrum';
import type { PaletteToneVariant, VisualSimilarityMode } from '../utils/visualSimilarity';
import {
  loadImageViewerPreferences,
  saveImageViewerPreferences,
  type ImageFitMode,
  type ImageReaderMode,
} from '../services/mediaExperiencePreferences';
import { saveImageToSystemAlbum } from '../services/mediaLibraryService';
import {
  clampViewerBoxToBudget,
  VIEWER_MAX_DECODE_EDGE,
  VIEWER_MAX_DECODE_PIXELS,
} from '../utils/imageViewerMath';

const RETURN_TARGET_PREPARE_DEBOUNCE_MS = 160;
const RESIZE_UNLOCK_FALLBACK_MS = 240;
const HERO_ENTRY_FAILSAFE_MS = 450;
const VOLUME_DELTA_THRESHOLD = 0.02;

interface PagerScrollViewProps extends ScrollViewProps {
  pagerGestureRef: MutableRefObject<GestureScrollView | null>;
}

const PagerScrollView = forwardRef<GestureScrollView, PagerScrollViewProps>(
  function PagerScrollView({ pagerGestureRef, ...scrollProps }, forwardedRef) {
    const handleRef = useCallback(
      (node: GestureScrollView | null) => {
        pagerGestureRef.current = node;
        if (typeof forwardedRef === 'function') {
          forwardedRef(node);
        } else if (forwardedRef) {
          forwardedRef.current = node;
        }
      },
      [forwardedRef, pagerGestureRef],
    );
    return (
      <GestureScrollView
        {...scrollProps}
        disallowInterruption={false}
        ref={handleRef}
      />
    );
  },
);

interface ImageViewerScreenProps {
  imageId: number;
  context: ImageViewerContext;
  refreshToken: number;
  isFocused?: boolean;
  heroOriginRect?: HeroSourceRect | null;
  heroScopeKey?: string;
  sessionMode?: 'primary' | 'similar';
  sessionLabel?: string;
  onBack: () => void;
  onOpenDetail: (imageId: number) => void;
  onOpenIp?: (ipId: number) => void;
  onOpenGroup?: (ipId: number, groupId: number) => void;
  onOpenTag?: (tagId: number) => void;
  onSendToAi?: (image: ImageListItem) => void;
  onOpenSimilarSession?: (targetImageId: number, similarIds: number[], label?: string) => void;
  onExploreSimilarInGallery?: (
    seedImage: ImageListItem,
    scope?: 'ip' | 'global',
    options?: {
      similarityMode?: VisualSimilarityMode;
      paletteToneVariant?: PaletteToneVariant;
    },
  ) => void;
  onExploreColorInGallery?: (hueBucket: ImageColorHueBucket, ipId?: number) => void;
  onExploreRecipeInGallery?: (swatches: PaletteSwatch[], ipId?: number) => void;
  onRefreshed: () => void;
}

export function ImageViewerScreen({
  imageId,
  context,
  refreshToken,
  isFocused = true,
  heroOriginRect = null,
  heroScopeKey,
  sessionMode = 'primary',
  sessionLabel,
  onBack,
  onOpenDetail,
  onOpenIp,
  onOpenGroup,
  onOpenTag,
  onSendToAi,
  onOpenSimilarSession,
  onExploreSimilarInGallery,
  onExploreColorInGallery,
  onExploreRecipeInGallery,
  onRefreshed,
}: ImageViewerScreenProps) {
  const { showToast, showUndoSnackbar } = useToast();
  const { width, height } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const listRef = useRef<FlatList<number>>(null);
  const verticalListRef = useRef<FlatList<number>>(null);
  const dismissLayerRef = useRef<ViewerDismissGestureHandle>(null);

  const [activeIndex, setActiveIndex] = useState(0);
  const [overrideScrollIndex, setOverrideScrollIndex] = useState<number | null>(null);
  const [controlsVisible, setControlsVisible] = useState(false);
  const [actionImage, setActionImage] = useState<ImageListItem | null>(null);
  const [pendingDeleteImage, setPendingDeleteImage] = useState<ImageListItem | null>(null);
  const [isDeletingImage, setIsDeletingImage] = useState(false);
  const [isSavingToAlbum, setIsSavingToAlbum] = useState(false);
  const [readerMode, setReaderMode] = useState<ImageReaderMode>('horizontal-ltr');
  const [fitMode, setFitMode] = useState<ImageFitMode>('contain');
  const [showFilmstrip, setShowFilmstrip] = useState(false);
  const [tapEdgeToPage, setTapEdgeToPage] = useState(true);
  const [readerSettingsVisible, setReaderSettingsVisible] = useState(false);
  const [curationSheetVisible, setCurationSheetVisible] = useState(false);
  const [showImmersiveHint, setShowImmersiveHint] = useState(false);
  const [isZoomed, setIsZoomed] = useState(false);
  const [isPinching, setIsPinching] = useState(false);
  const [memoryPressure, setMemoryPressure] = useState<MediaMemoryPressure>('normal');

  const hasEntryHero = Boolean(
    heroOriginRect &&
      heroOriginRect.width > 0 &&
      heroOriginRect.height > 0 &&
      heroOriginRect.thumbnailUri &&
      !reducedMotion,
  );
  const [entryHeroComplete, setEntryHeroComplete] = useState(!hasEntryHero);
  const [showDelayedLoading, setShowDelayedLoading] = useState(false);

  const controlsOpacity = useRef(new Animated.Value(0)).current;
  // Derive layout orientation strictly from real physical viewport dimensions
  // so sheets/modals can never desync and squeeze onto one half of a portrait screen.
  const effectiveLandscape = width > height;
  const effectiveLandscapeRef = useRef(effectiveLandscape);
  effectiveLandscapeRef.current = effectiveLandscape;
  const entryOrientationIsLandscapeRef = useRef(width > height);
  const isFocusedRef = useRef(isFocused);
  isFocusedRef.current = isFocused;
  const hasDeletedInSessionRef = useRef(false);
  const isMountedRef = useRef(true);
  const pageSize = Math.max(1, width);
  const pageHeight = Math.max(1, height);
  const pageMetricsRef = useRef({ pageSize, pageHeight });
  pageMetricsRef.current = { pageSize, pageHeight };

  // UI-thread shared values bridging ZoomableImageCanvas <-> ViewerDismissGestureLayer <-> ViewerAmbientBackdrop
  const isZoomedShared = useSharedValue(false);
  const isPinchingShared = useSharedValue(false);
  const atTopBoundary = useSharedValue(true);
  const atBottomBoundary = useSharedValue(true);
  const dismissProgress = useSharedValue(0);
  const stageScaleShared = useSharedValue(1);
  const cachedReturnRect = useSharedValue<HeroSourceRect | null>(heroOriginRect ?? null);

  // Sole NativeViewGestureHandler ref from RNGH GestureScrollView (carries native handlerTag for blocksExternalGesture)
  const pagerGestureRef = useRef<GestureScrollView | null>(null);
  const pagerNativeGesture = pagerGestureRef as unknown as ExternalBlockingGestureTarget;

  const renderHorizontalScrollComponent = useCallback(
    (scrollProps: ScrollViewProps) => (
      <PagerScrollView {...scrollProps} pagerGestureRef={pagerGestureRef} />
    ),
    [],
  );

  // Rotation & Resize Mutex Refs (P0 Android realignment contract)
  const isResizingRef = useRef(false);
  const expectedLandscapeRef = useRef<boolean | null>(null);
  const orientationAnchorIndexRef = useRef<number | null>(null);
  const suppressViewableUntilRef = useRef(0);
  const resizeUnlockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const realignRafRef = useRef<number | null>(null);
  const verticalRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastAlignedMetricsRef = useRef({ width, height });
  const verticalRetryCountRef = useRef(0);
  const isDismissingRef = useRef(false);
  const isDeletingRef = useRef(false);
  const isSavingRef = useRef(false);
  const hasInitializedIndexRef = useRef(false);
  const activeIndexRef = useRef(0);
  const activeImageIdRef = useRef<number | null>(imageId);
  const readerSettingsVisibleRef = useRef(readerSettingsVisible);
  readerSettingsVisibleRef.current = readerSettingsVisible;
  const curationSheetVisibleRef = useRef(curationSheetVisible);
  curationSheetVisibleRef.current = curationSheetVisible;
  const isZoomedRef = useRef(isZoomed);
  isZoomedRef.current = isZoomed;
  const lastScrollSampleRef = useRef<{ direction: -1 | 1; velocity: number }>({
    direction: 1,
    velocity: 0,
  });

  // Entry Hero failsafe so stage never stays hidden if Hero overlay cancels
  useEffect(() => {
    if (entryHeroComplete) {
      return undefined;
    }
    const timer = setTimeout(() => {
      setEntryHeroComplete(true);
    }, HERO_ENTRY_FAILSAFE_MS);
    return () => clearTimeout(timer);
  }, [entryHeroComplete]);

  const restorePortraitOrientation = useCallback(() => {
    void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
  }, []);

  const finishBackImmediate = useCallback(() => {
    clearGalleryHeroHiddenAsset(heroScopeKey, context.space);
    if (hasDeletedInSessionRef.current) {
      hasDeletedInSessionRef.current = false;
      onRefreshed();
    }
    // Avoid snapping an underlying landscape primary viewer back to portrait when popping a similar sub-session
    if (sessionMode !== 'similar' || !entryOrientationIsLandscapeRef.current) {
      restorePortraitOrientation();
    }
    onBack();
  }, [context.space, heroScopeKey, onBack, onRefreshed, restorePortraitOrientation, sessionMode]);

  // Never pop an underlying buried viewer route when its remaining images become empty;
  // also cancel pending close if undo/restore repopulates items before viewer regains focus.
  const pendingEmptyCloseRef = useRef(false);
  const handleEmptyCloseSafe = useCallback(() => {
    if (!isFocusedRef.current) {
      pendingEmptyCloseRef.current = true;
      return;
    }
    finishBackImmediate();
  }, [finishBackImmediate]);

  const {
    orderedIds,
    itemsById,
    initialIndex,
    isLoading,
    hasCompletedInitialLoad,
    errorMessage,
    ensureRangeLoaded,
    patchLocalItem,
    restoreDeletedItem,
    reverseOrder,
    reload,
  } = useImageReaderData({
    context,
    initialImageId: imageId,
    anchorImageIdRef: activeImageIdRef,
    refreshToken,
    onEmptyClose: handleEmptyCloseSafe,
  });

  const orderedIdsRef = useRef(orderedIds);
  orderedIdsRef.current = orderedIds;
  const itemsByIdRef = useRef(itemsById);
  itemsByIdRef.current = itemsById;
  const orderedIdsLengthRef = useRef(orderedIds.length);
  orderedIdsLengthRef.current = orderedIds.length;

  useEffect(() => {
    if (orderedIds.length > 0) {
      pendingEmptyCloseRef.current = false;
      return;
    }
    if (isFocused && pendingEmptyCloseRef.current) {
      pendingEmptyCloseRef.current = false;
      finishBackImmediate();
    }
  }, [finishBackImmediate, isFocused, orderedIds.length]);

  // Show subtle spinner if initial load exceeds Hero flight duration
  useEffect(() => {
    if (!isLoading || orderedIds.length > 0) {
      setShowDelayedLoading(false);
      return undefined;
    }
    if (!hasEntryHero) {
      setShowDelayedLoading(true);
      return undefined;
    }
    const timer = setTimeout(() => {
      setShowDelayedLoading(true);
    }, 420);
    return () => clearTimeout(timer);
  }, [hasEntryHero, isLoading, orderedIds.length]);

  // Sync activeIndex once initial orderedIds load completes; also clamp when tail item is deleted
  useEffect(() => {
    if (!hasCompletedInitialLoad) {
      hasInitializedIndexRef.current = false;
      setOverrideScrollIndex(null);
      return;
    }
    if (!hasInitializedIndexRef.current) {
      hasInitializedIndexRef.current = true;
      setActiveIndex(initialIndex);
      setOverrideScrollIndex(null);
      suppressViewableUntilRef.current = Date.now() + 260;
    } else if (orderedIds.length > 0 && activeIndex >= orderedIds.length) {
      const clamped = orderedIds.length - 1;
      setActiveIndex(clamped);
      suppressViewableUntilRef.current = Date.now() + 260;
      requestAnimationFrame(() => {
        if (readerMode === 'vertical-continuous') {
          verticalListRef.current?.scrollToOffset({
            offset: Math.max(0, clamped * pageHeight),
            animated: false,
          });
        } else {
          listRef.current?.scrollToOffset({
            offset: clamped * pageSize,
            animated: false,
          });
        }
      });
    }
  }, [activeIndex, hasCompletedInitialLoad, initialIndex, orderedIds.length, pageHeight, pageSize, readerMode]);

  const effectiveActiveIndex = hasInitializedIndexRef.current ? activeIndex : initialIndex;
  const clampedActiveIndex =
    orderedIds.length > 0 ? Math.max(0, Math.min(orderedIds.length - 1, effectiveActiveIndex)) : 0;
  activeIndexRef.current = clampedActiveIndex;
  const activeImageId = orderedIds[clampedActiveIndex] ?? null;
  activeImageIdRef.current = activeImageId;
  const activeImage = activeImageId != null ? itemsById.get(activeImageId) : undefined;
  const isVerticalContinuous = readerMode === 'vertical-continuous';
  const isViewingDeletedOnly =
    context.type === 'media-query' && Boolean(context.request.deletedOnly);

  // Clear action/delete sheets if their target image was deleted underneath
  useEffect(() => {
    if (actionImage && !itemsById.has(actionImage.id)) {
      setActionImage(null);
    }
    if (pendingDeleteImage && !itemsById.has(pendingDeleteImage.id)) {
      setPendingDeleteImage(null);
    }
  }, [actionImage, itemsById, pendingDeleteImage]);

  // Compute active artwork displayed contain dimensions for exact Hero return scaling
  const { baseW: activeBaseWidth, baseH: activeBaseHeight } = useMemo(
    () =>
      computeCanvasBaseDimensions(
        activeImage,
        pageSize,
        pageHeight,
        'contain',
        false,
      ),
    [activeImage?.height, activeImage?.width, pageHeight, pageSize],
  );

  // Ensure nearby metadata is hydrated whenever activeIndex moves
  useEffect(() => {
    if (orderedIds.length === 0) return;
    ensureRangeLoaded(clampedActiveIndex - 12, clampedActiveIndex + 16);
  }, [clampedActiveIndex, ensureRangeLoaded, orderedIds.length]);

  // Decode & Prefetch pipeline (clamped to Android 100MB safe decode budget)
  const { width: decodeMaxWidth, height: decodeMaxHeight } = useMemo(() => {
    const rawW = Math.max(1, Math.round(PixelRatio.getPixelSizeForLayoutSize(width)));
    const rawH = Math.max(1, Math.round(PixelRatio.getPixelSizeForLayoutSize(height)));
    return clampViewerBoxToBudget(rawW, rawH, VIEWER_MAX_DECODE_EDGE, VIEWER_MAX_DECODE_PIXELS);
  }, [height, width]);
  const decodePixelBoundsRef = useRef({ width: decodeMaxWidth, height: decodeMaxHeight });
  decodePixelBoundsRef.current = { width: decodeMaxWidth, height: decodeMaxHeight };

  const lastViewedQueue = useMemo(
    () =>
      new MediaLastViewedQueue({
        flushIds: async (assetIds) => {
          await runWithDatabaseSpace(context.space, (db) =>
            imageRepository.touchLastViewedAtMany(db, [...assetIds]),
          );
        },
      }),
    [context.space],
  );

  // Never tie prefetchCoordinator identity to viewport dimensions; read latest decode bounds via ref
  // so rotating to landscape never recreates the coordinator or triggers unmount side effects.
  const prefetchCoordinator = useMemo(
    () =>
      new MediaImagePrefetchCoordinator({
        prefetchEncoded: (uri, cachePolicy) => ExpoImage.prefetch(uri, cachePolicy),
        decodeImage: (uri) => {
          const { width: decodeMaxWidth, height: decodeMaxHeight } = decodePixelBoundsRef.current;
          return ExpoImage.loadAsync(uri, { maxWidth: decodeMaxWidth, maxHeight: decodeMaxHeight });
        },
      }),
    [],
  );

  const unmountCleanupRef = useRef({
    space: context.space,
    heroScopeKey,
    sessionMode,
    lastViewedQueue,
    prefetchCoordinator,
    restorePortraitOrientation,
    onRefreshed,
  });
  unmountCleanupRef.current = {
    space: context.space,
    heroScopeKey,
    sessionMode,
    lastViewedQueue,
    prefetchCoordinator,
    restorePortraitOrientation,
    onRefreshed,
  };

  // True mount/unmount-only cleanup: restore portrait ONLY when leaving ImageViewerScreen,
  // never when width/height swap during landscape rotation!
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      const latest = unmountCleanupRef.current;
      void latest.lastViewedQueue.flush().catch(() => {});
      latest.prefetchCoordinator.dispose();
      clearGalleryHeroHiddenAsset(latest.heroScopeKey, latest.space);
      if (resizeUnlockTimerRef.current) {
        clearTimeout(resizeUnlockTimerRef.current);
      }
      if (realignRafRef.current != null) {
        cancelAnimationFrame(realignRafRef.current);
      }
      if (verticalRetryTimerRef.current) {
        clearTimeout(verticalRetryTimerRef.current);
      }
      if (hasDeletedInSessionRef.current) {
        hasDeletedInSessionRef.current = false;
        latest.onRefreshed();
      }
      if (latest.sessionMode !== 'similar' || !entryOrientationIsLandscapeRef.current) {
        latest.restorePortraitOrientation();
      }
    };
  }, []);

  useEffect(() => {
    const sub = addNativeMemoryPressureListener((event) => {
      if (event.high) {
        setMemoryPressure('high');
      }
    });
    return () => {
      sub.remove();
    };
  }, []);

  // Load viewer preferences & one-time immersive gesture whisper hint (first 2 visits)
  useEffect(() => {
    let active = true;
    let hintTimer: ReturnType<typeof setTimeout> | null = null;

    void loadImageViewerPreferences().then((prefs) => {
      if (!active) return;
      setReaderMode(prefs.readerMode);
      setFitMode(prefs.fitMode);
      setShowFilmstrip(prefs.showFilmstrip);
      setTapEdgeToPage(Boolean(prefs.tapEdgeToPage));

      const seenCount = prefs.immersiveHintSeenCount ?? 0;
      if (seenCount < 2) {
        setShowImmersiveHint(true);
        void saveImageViewerPreferences({ immersiveHintSeenCount: seenCount + 1 });
        hintTimer = setTimeout(() => {
          if (active) {
            setShowImmersiveHint(false);
          }
        }, 2600);
      }
    });

    return () => {
      active = false;
      if (hintTimer) {
        clearTimeout(hintTimer);
      }
    };
  }, []);

  // Animate HUD fade (respecting reduced motion)
  useEffect(() => {
    if (reducedMotion) {
      controlsOpacity.setValue(controlsVisible ? 1 : 0);
      return;
    }
    Animated.timing(controlsOpacity, {
      toValue: controlsVisible ? 1 : 0,
      duration: 180,
      useNativeDriver: true,
    }).start();
  }, [controlsOpacity, controlsVisible, reducedMotion]);

  // Track last-viewed asset ID for BookmarkRibbon sync
  useEffect(() => {
    if (activeImageId == null) return;
    lastViewedQueue.enqueue(activeImageId);
    setLastViewedAssetId(context.space, activeImageId);
  }, [activeImageId, context.space, lastViewedQueue]);

  // Feed hydrated nearby items into the prefetch coordinator
  useEffect(() => {
    if (orderedIds.length === 0) return;
    const windowStart = Math.max(0, clampedActiveIndex - 6);
    const windowEnd = Math.min(orderedIds.length - 1, clampedActiveIndex + 8);
    const hydratedSlice: Array<{ id: number; originalFileUri: string }> = [];
    let mappedActiveIndex = 0;
    for (let i = windowStart; i <= windowEnd; i += 1) {
      const item = itemsById.get(orderedIds[i]);
      if (item) {
        if (i === clampedActiveIndex) {
          mappedActiveIndex = hydratedSlice.length;
        }
        hydratedSlice.push({ id: item.id, originalFileUri: item.originalFileUri });
      }
    }
    if (hydratedSlice.length === 0) return;
    prefetchCoordinator.updateTarget({
      items: hydratedSlice,
      index: mappedActiveIndex,
      direction: lastScrollSampleRef.current.direction,
      memoryPressure,
      velocity: lastScrollSampleRef.current.velocity,
      space: context.space,
    });
  }, [clampedActiveIndex, context.space, itemsById, memoryPressure, orderedIds, prefetchCoordinator]);

  // Background pre-alignment of return Hero coordinates (immediately invalidate stale rect on page switch!)
  const hasSwitchedAssetRef = useRef(false);
  useEffect(() => {
    if (activeImageId == null) {
      cachedReturnRect.value = null;
      return undefined;
    }
    if (activeImageId !== imageId) {
      hasSwitchedAssetRef.current = true;
    }
    if (hasSwitchedAssetRef.current) {
      cachedReturnRect.value = null;
    }
    if (
      !heroScopeKey ||
      sessionMode === 'similar' ||
      effectiveLandscape !== entryOrientationIsLandscapeRef.current
    ) {
      cachedReturnRect.value = null;
      return undefined;
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      void prepareGalleryHeroReturnTarget(heroScopeKey, activeImageId, context.space).then((rect) => {
        if (!cancelled && activeImageIdRef.current === activeImageId) {
          cachedReturnRect.value = rect;
        }
      });
    }, RETURN_TARGET_PREPARE_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activeImageId, cachedReturnRect, context.space, effectiveLandscape, heroScopeKey, imageId, sessionMode]);

  // Orientation lock & P0 Android resize mutex realignment (onLayout -> 1 rAF -> unlock, 240ms extreme fallback)
  const releaseResizeLock = useCallback(() => {
    if (resizeUnlockTimerRef.current) {
      clearTimeout(resizeUnlockTimerRef.current);
      resizeUnlockTimerRef.current = null;
    }
    if (realignRafRef.current != null) {
      cancelAnimationFrame(realignRafRef.current);
      realignRafRef.current = null;
    }
    expectedLandscapeRef.current = null;
    orientationAnchorIndexRef.current = null;
    isResizingRef.current = false;
  }, []);

  const performResizeRealign = useCallback(
    (targetWidth: number, targetHeight: number) => {
      if (resizeUnlockTimerRef.current) {
        clearTimeout(resizeUnlockTimerRef.current);
        resizeUnlockTimerRef.current = null;
      }
      if (realignRafRef.current != null) {
        cancelAnimationFrame(realignRafRef.current);
        realignRafRef.current = null;
      }
      lastAlignedMetricsRef.current = { width: targetWidth, height: targetHeight };
      const count = orderedIdsLengthRef.current;
      if (count === 0) {
        releaseResizeLock();
        return;
      }
      const anchor = orientationAnchorIndexRef.current ?? activeIndexRef.current;
      const targetIndex = Math.min(count - 1, Math.max(0, anchor));
      setActiveIndex(targetIndex);
      suppressViewableUntilRef.current = Date.now() + 180;

      realignRafRef.current = requestAnimationFrame(() => {
        realignRafRef.current = null;
        if (isVerticalContinuous) {
          verticalRetryCountRef.current = 0;
          try {
            verticalListRef.current?.scrollToIndex({
              index: targetIndex,
              animated: false,
              viewPosition: 0,
            });
          } catch {
            verticalListRef.current?.scrollToOffset({
              offset: Math.max(0, targetIndex * Math.max(1, targetHeight)),
              animated: false,
            });
          }
        } else {
          listRef.current?.scrollToOffset({
            offset: targetIndex * Math.max(1, targetWidth),
            animated: false,
          });
        }
        releaseResizeLock();
      });
    },
    [isVerticalContinuous, releaseResizeLock],
  );

  const prevMetricsRef = useRef({ width, height });
  useEffect(() => {
    const prev = prevMetricsRef.current;
    const changed = prev.width !== width || prev.height !== height;
    prevMetricsRef.current = { width, height };
    if (!changed || orderedIdsLengthRef.current === 0) {
      return undefined;
    }
    // Skip re-locking if handlePagerContainerLayout already aligned to these exact dimensions
    if (
      Math.abs(lastAlignedMetricsRef.current.width - width) <= 2 &&
      Math.abs(lastAlignedMetricsRef.current.height - height) <= 2 &&
      !isResizingRef.current
    ) {
      return undefined;
    }
    isResizingRef.current = true;
    orientationAnchorIndexRef.current = orientationAnchorIndexRef.current ?? activeIndexRef.current;
    suppressViewableUntilRef.current = Date.now() + 360;
    setIsZoomed(false);
    setIsPinching(false);

    if (resizeUnlockTimerRef.current) {
      clearTimeout(resizeUnlockTimerRef.current);
    }
    resizeUnlockTimerRef.current = setTimeout(() => {
      performResizeRealign(width, height);
    }, RESIZE_UNLOCK_FALLBACK_MS);

    return undefined;
  }, [height, performResizeRealign, width]);

  const handlePagerContainerLayout = useCallback(
    (event: LayoutChangeEvent) => {
      if (!isResizingRef.current) {
        return;
      }
      const layoutW = event.nativeEvent.layout.width;
      const layoutH = event.nativeEvent.layout.height;
      const expected = expectedLandscapeRef.current;
      if (expected !== null && (layoutW > layoutH) !== expected) {
        return;
      }
      if (Math.abs(layoutW - pageSize) <= 2 && Math.abs(layoutH - pageHeight) <= 2) {
        performResizeRealign(layoutW, layoutH);
      }
    },
    [pageHeight, pageSize, performResizeRealign],
  );

  const setViewerOrientation = useCallback(
    async (nextLandscape: boolean) => {
      if (nextLandscape === effectiveLandscapeRef.current) {
        return;
      }
      isResizingRef.current = true;
      expectedLandscapeRef.current = nextLandscape;
      orientationAnchorIndexRef.current = activeIndexRef.current;
      suppressViewableUntilRef.current = Date.now() + 450;
      if (resizeUnlockTimerRef.current) {
        clearTimeout(resizeUnlockTimerRef.current);
      }
      // Guarantee unlock even on devices/multi-window modes that silently ignore lockAsync
      resizeUnlockTimerRef.current = setTimeout(() => {
        performResizeRealign(pageMetricsRef.current.pageSize, pageMetricsRef.current.pageHeight);
      }, 380);
      try {
        await ScreenOrientation.lockAsync(
          nextLandscape
            ? ScreenOrientation.OrientationLock.LANDSCAPE
            : ScreenOrientation.OrientationLock.PORTRAIT_UP,
        );
        if (!isMountedRef.current) {
          return;
        }
        setIsZoomed(false);
        setIsPinching(false);
        void Haptics.selectionAsync().catch(() => {});
      } catch {
        releaseResizeLock();
        suppressViewableUntilRef.current = 0;
        if (isMountedRef.current) {
          showToast(nextLandscape ? '当前设备暂不支持横屏切换' : '恢复竖屏失败');
        }
      }
    },
    [performResizeRealign, releaseResizeLock, showToast],
  );

  const toggleOrientation = useCallback(() => {
    void setViewerOrientation(!effectiveLandscapeRef.current);
  }, [setViewerOrientation]);

  const handleRequestDismiss = useCallback(() => {
    if (readerSettingsVisible) {
      setReaderSettingsVisible(false);
      return;
    }
    if (curationSheetVisible) {
      setCurationSheetVisible(false);
      return;
    }
    if (isDismissingRef.current) {
      return;
    }
    if (orderedIdsLengthRef.current === 0 || !dismissLayerRef.current) {
      finishBackImmediate();
      return;
    }
    dismissLayerRef.current.triggerAnimatedDismiss();
  }, [curationSheetVisible, finishBackImmediate, readerSettingsVisible]);

  // Unified Android hardware Back — strictly gated on isFocused so buried viewers never steal Back presses!
  useEffect(() => {
    if (Platform.OS !== 'android') {
      return undefined;
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!isFocusedRef.current) {
        return false;
      }
      if (pendingDeleteImage) {
        setPendingDeleteImage(null);
        return true;
      }
      if (actionImage) {
        setActionImage(null);
        return true;
      }
      if (readerSettingsVisible) {
        setReaderSettingsVisible(false);
        return true;
      }
      if (curationSheetVisible) {
        setCurationSheetVisible(false);
        return true;
      }
      if (isDismissingRef.current) {
        return true;
      }
      handleRequestDismiss();
      return true;
    });
    return () => sub.remove();
  }, [actionImage, curationSheetVisible, handleRequestDismiss, pendingDeleteImage, readerSettingsVisible]);

  // Outbound navigation wrappers: always clear hero hidden state and restore portrait before pushing portrait screens
  const prepareOutboundNavigation = useCallback(() => {
    clearGalleryHeroHiddenAsset(heroScopeKey, context.space);
    restorePortraitOrientation();
  }, [context.space, heroScopeKey, restorePortraitOrientation]);

  const handleOpenDetailSafe = useCallback(
    (targetId: number) => {
      prepareOutboundNavigation();
      onOpenDetail(targetId);
    },
    [onOpenDetail, prepareOutboundNavigation],
  );

  const handleOpenIpSafe = useMemo(
    () =>
      onOpenIp
        ? (targetIpId: number) => {
            prepareOutboundNavigation();
            onOpenIp(targetIpId);
          }
        : undefined,
    [onOpenIp, prepareOutboundNavigation],
  );

  const handleOpenGroupSafe = useMemo(
    () =>
      onOpenGroup
        ? (targetIpId: number, targetGroupId: number) => {
            prepareOutboundNavigation();
            onOpenGroup(targetIpId, targetGroupId);
          }
        : undefined,
    [onOpenGroup, prepareOutboundNavigation],
  );

  const handleOpenTagSafe = useMemo(
    () =>
      onOpenTag
        ? (targetTagId: number) => {
            prepareOutboundNavigation();
            onOpenTag(targetTagId);
          }
        : undefined,
    [onOpenTag, prepareOutboundNavigation],
  );

  const handleSendToAiSafe = useMemo(
    () =>
      onSendToAi
        ? (target: ImageListItem) => {
            prepareOutboundNavigation();
            onSendToAi(target);
          }
        : undefined,
    [onSendToAi, prepareOutboundNavigation],
  );

  const handleExploreSimilarSafe = useMemo(
    () =>
      onExploreSimilarInGallery
        ? (
            seed: ImageListItem,
            scope?: 'ip' | 'global',
            options?: {
              similarityMode?: VisualSimilarityMode;
              paletteToneVariant?: PaletteToneVariant;
            },
          ) => {
            prepareOutboundNavigation();
            onExploreSimilarInGallery(seed, scope, options);
          }
        : undefined,
    [onExploreSimilarInGallery, prepareOutboundNavigation],
  );

  const handleExploreColorSafe = useMemo(
    () =>
      onExploreColorInGallery
        ? (bucket: ImageColorHueBucket, targetIpId?: number) => {
            prepareOutboundNavigation();
            onExploreColorInGallery(bucket, targetIpId);
          }
        : undefined,
    [onExploreColorInGallery, prepareOutboundNavigation],
  );

  const handleExploreRecipeSafe = useMemo(
    () =>
      onExploreRecipeInGallery
        ? (swatches: PaletteSwatch[], targetIpId?: number) => {
            prepareOutboundNavigation();
            onExploreRecipeInGallery(swatches, targetIpId);
          }
        : undefined,
    [onExploreRecipeInGallery, prepareOutboundNavigation],
  );

  // Navigation callbacks (declared BEFORE render callbacks per policy contract)
  const jumpToImageIndex = useCallback(
    (nextIndex: number, animated = true) => {
      const count = orderedIdsLengthRef.current;
      if (count === 0) return;
      const clamped = Math.max(0, Math.min(count - 1, nextIndex));
      const delta = clamped - activeIndexRef.current;
      lastScrollSampleRef.current = {
        direction: delta < 0 ? -1 : 1,
        velocity: Math.abs(delta),
      };
      // Suppress transient intermediate viewable callbacks during animated jumps
      // so HUD, filmstrip, and lastViewedQueue do not flicker through skipped slides.
      suppressViewableUntilRef.current = Date.now() + (animated ? 380 : 220);
      setOverrideScrollIndex(null);
      setActiveIndex(clamped);
      ensureRangeLoaded(clamped - 10, clamped + 14);
      if (isVerticalContinuous) {
        verticalRetryCountRef.current = 0;
        try {
          verticalListRef.current?.scrollToIndex({ animated, index: clamped, viewPosition: 0 });
        } catch {
          verticalListRef.current?.scrollToOffset({
            animated,
            offset: Math.max(0, clamped * pageHeight),
          });
        }
      } else {
        listRef.current?.scrollToOffset({ animated, offset: clamped * pageSize });
      }
    },
    [ensureRangeLoaded, isVerticalContinuous, pageHeight, pageSize],
  );

  const goToRelativeImage = useCallback(
    (delta: -1 | 1) => {
      const count = orderedIdsLengthRef.current;
      if (count <= 1) return;
      const target = activeIndexRef.current + delta;
      if (target < 0) {
        void Haptics.selectionAsync().catch(() => {});
        showToast('已经是第一张');
        return;
      }
      if (target >= count) {
        void Haptics.selectionAsync().catch(() => {});
        showToast('已经是最后一张');
        return;
      }
      jumpToImageIndex(target, true);
    },
    [jumpToImageIndex, showToast],
  );
  const goToRelativeImageRef = useRef(goToRelativeImage);
  goToRelativeImageRef.current = goToRelativeImage;

  const hasMultipleImages = orderedIds.length > 1;
  // Volume key page turning — gated on isFocused + volumeReady + tracked timer
  useEffect(() => {
    if (!isFocused || !hasMultipleImages) {
      return undefined;
    }
    let active = true;
    let volumeReady = false;
    let isResetting = false;
    let initialVolume = 0.5;
    let resetTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleResetClear = () => {
      if (resetTimer) {
        clearTimeout(resetTimer);
      }
      resetTimer = setTimeout(() => {
        resetTimer = null;
        isResetting = false;
      }, 160);
    };

    VolumeManager.showNativeVolumeUI({ enabled: false });
    void VolumeManager.getVolume()
      .then((res) => {
        if (!active) return;
        const vol = typeof res === 'number' ? res : res.volume;
        initialVolume = vol;
        volumeReady = true;
        if (vol >= 0.96) {
          isResetting = true;
          initialVolume = 0.88;
          void VolumeManager.setVolume(0.88, { showUI: false }).catch(() => {});
          scheduleResetClear();
        }
      })
      .catch(() => {});

    const listener = VolumeManager.addVolumeListener((res) => {
      if (!active || !volumeReady || isResetting || !isFocusedRef.current) return;
      const diff = res.volume - initialVolume;
      if (Math.abs(diff) > VOLUME_DELTA_THRESHOLD) {
        goToRelativeImageRef.current(diff < 0 ? 1 : -1);
        isResetting = true;
        void VolumeManager.setVolume(initialVolume, { showUI: false }).catch(() => {});
        scheduleResetClear();
      }
    });

    return () => {
      active = false;
      if (resetTimer) {
        clearTimeout(resetTimer);
      }
      listener.remove();
      VolumeManager.showNativeVolumeUI({ enabled: true });
    };
  }, [hasMultipleImages, isFocused]);

  const handleSingleTap = useCallback(
    (tapX: number) => {
      if (readerSettingsVisibleRef.current) {
        setReaderSettingsVisible(false);
        return;
      }
      if (curationSheetVisibleRef.current) {
        setCurationSheetVisible(false);
        return;
      }
      if (tapEdgeToPage && !isVerticalContinuous && !isZoomedRef.current && orderedIdsLengthRef.current > 1) {
        const leftBound = pageSize * READER_ZONE_EDGE_RATIO;
        const rightBound = pageSize * (1 - READER_ZONE_EDGE_RATIO);
        if (tapX <= leftBound) {
          goToRelativeImage(readerMode === 'horizontal-rtl' ? 1 : -1);
          return;
        }
        if (tapX >= rightBound) {
          goToRelativeImage(readerMode === 'horizontal-rtl' ? -1 : 1);
          return;
        }
      }
      setShowImmersiveHint(false);
      setControlsVisible((v) => !v);
    },
    [
      goToRelativeImage,
      isVerticalContinuous,
      pageSize,
      readerMode,
      tapEdgeToPage,
    ],
  );

  const toggleFavoriteForImage = useCallback(
    async (target: ImageListItem | undefined, withHaptics = false) => {
      if (!target) return;
      const nextFavorite = !target.isFavorite;
      if (withHaptics) {
        void Haptics.impactAsync(
          nextFavorite ? Haptics.ImpactFeedbackStyle.Light : Haptics.ImpactFeedbackStyle.Soft,
        ).catch(() => {});
      }
      patchLocalItem(target.id, { isFavorite: nextFavorite });
      emitAssetPatched(context.space, target.id, { isFavorite: nextFavorite });
      try {
        await runWithDatabaseSpace(context.space, (db) =>
          imageRepository.updateFavorite(db, target.id, nextFavorite),
        );
      } catch (error) {
        patchLocalItem(target.id, { isFavorite: target.isFavorite });
        emitAssetPatched(context.space, target.id, { isFavorite: target.isFavorite });
        showToast(error instanceof Error ? `更新收藏失败：${error.message}` : '更新收藏失败');
      }
    },
    [context.space, patchLocalItem, showToast],
  );

  const handleHudToggleFavorite = useCallback(() => {
    void toggleFavoriteForImage(activeImage, true);
  }, [activeImage, toggleFavoriteForImage]);

  const handleDoubleTapFavorite = useCallback(
    (item: ImageListItem) => {
      void toggleFavoriteForImage(item, false);
    },
    [toggleFavoriteForImage],
  );

  const handleImageLongPress = useCallback((image: ImageListItem) => {
    setActionImage(image);
  }, []);

  const handleZoomStateChange = useCallback((zoomed: boolean) => {
    setIsZoomed(zoomed);
    if (zoomed) {
      setControlsVisible(false);
    }
  }, []);

  const handlePinchStateChange = useCallback((pinching: boolean) => {
    setIsPinching(pinching);
  }, []);

  const renderHorizontalItem = useCallback(
    ({ item: id, index }: ListRenderItemInfo<number>) => (
      <ZoomableImageCanvas
        atBottomBoundary={atBottomBoundary}
        atTopBoundary={atTopBoundary}
        dismissProgress={dismissProgress}
        fallbackDominantHex={
          id === imageId && !hasSwitchedAssetRef.current
            ? (heroOriginRect?.dominantHex ?? null)
            : null
        }
        fitMode={fitMode}
        height={pageHeight}
        image={itemsById.get(id)}
        isActive={index === clampedActiveIndex}
        isPinchingShared={isPinchingShared}
        isZoomedShared={isZoomedShared}
        onDoubleTapFavorite={handleDoubleTapFavorite}
        onLongPress={handleImageLongPress}
        onPinchStateChange={handlePinchStateChange}
        onSingleTap={handleSingleTap}
        onZoomStateChange={handleZoomStateChange}
        pagerNativeGesture={pagerNativeGesture}
        space={context.space}
        stageScaleShared={stageScaleShared}
        tapEdgeToPage={tapEdgeToPage && hasMultipleImages}
        width={pageSize}
      />
    ),
    [
      atBottomBoundary,
      atTopBoundary,
      clampedActiveIndex,
      context.space,
      dismissProgress,
      fitMode,
      handleDoubleTapFavorite,
      handleImageLongPress,
      handlePinchStateChange,
      handleSingleTap,
      handleZoomStateChange,
      hasMultipleImages,
      heroOriginRect?.dominantHex,
      imageId,
      isPinchingShared,
      isZoomedShared,
      itemsById,
      pageHeight,
      pageSize,
      pagerNativeGesture,
      stageScaleShared,
      tapEdgeToPage,
    ],
  );

  const renderVerticalItem = useCallback(
    ({ item: id, index }: ListRenderItemInfo<number>) => (
      <ZoomableImageCanvas
        atBottomBoundary={atBottomBoundary}
        atTopBoundary={atTopBoundary}
        fitMode={fitMode}
        height={pageHeight}
        image={itemsById.get(id)}
        isActive={index === clampedActiveIndex}
        isPinchingShared={isPinchingShared}
        isVerticalFlow
        isZoomedShared={isZoomedShared}
        onDoubleTapFavorite={handleDoubleTapFavorite}
        onLongPress={handleImageLongPress}
        onPinchStateChange={handlePinchStateChange}
        onSingleTap={handleSingleTap}
        onZoomStateChange={handleZoomStateChange}
        space={context.space}
        tapEdgeToPage={false}
        width={pageSize}
      />
    ),
    [
      atBottomBoundary,
      atTopBoundary,
      clampedActiveIndex,
      context.space,
      fitMode,
      handleDoubleTapFavorite,
      handleImageLongPress,
      handlePinchStateChange,
      handleSingleTap,
      handleZoomStateChange,
      isPinchingShared,
      isZoomedShared,
      itemsById,
      pageHeight,
      pageSize,
    ],
  );

  const viewerViewabilityConfig = useRef({ itemVisiblePercentThreshold: 55 }).current;
  const handleViewerViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: ViewToken[] }) => {
      if (
        !hasInitializedIndexRef.current ||
        isResizingRef.current ||
        Date.now() < suppressViewableUntilRef.current
      ) {
        return;
      }
      const nextIndex = viewableItems.find(
        (item) => item.isViewable && typeof item.index === 'number',
      )?.index;
      if (typeof nextIndex === 'number') {
        setActiveIndex(nextIndex);
      }
    },
  ).current;

  const handleMomentumScrollEnd = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (isResizingRef.current || Date.now() < suppressViewableUntilRef.current) {
        return;
      }
      const nextIndex = Math.round(event.nativeEvent.contentOffset.x / pageSize);
      if (nextIndex >= 0 && nextIndex < orderedIdsLengthRef.current) {
        const indexDelta = nextIndex - activeIndexRef.current;
        lastScrollSampleRef.current = {
          direction: indexDelta < 0 ? -1 : 1,
          velocity: Math.abs(event.nativeEvent.velocity?.x ?? indexDelta),
        };
        setOverrideScrollIndex(null);
        setActiveIndex(nextIndex);
      }
    },
    [pageSize],
  );

  const handleVerticalScrollToIndexFailed = useCallback(
    ({ index, averageItemLength }: { index: number; averageItemLength: number }) => {
      const count = orderedIdsLengthRef.current;
      if (count === 0) return;
      const clamped = Math.max(0, Math.min(index, count - 1));
      const estimatedLength = averageItemLength > 0 ? averageItemLength : pageHeight;
      verticalListRef.current?.scrollToOffset({
        offset: Math.max(0, estimatedLength * clamped),
        animated: false,
      });
      if (verticalRetryCountRef.current < 2) {
        verticalRetryCountRef.current += 1;
        if (verticalRetryTimerRef.current) {
          clearTimeout(verticalRetryTimerRef.current);
        }
        verticalRetryTimerRef.current = setTimeout(() => {
          verticalRetryTimerRef.current = null;
          if (!isMountedRef.current) return;
          try {
            verticalListRef.current?.scrollToIndex({
              animated: false,
              index: clamped,
              viewPosition: 0,
            });
          } catch {
            // Offset fallback already applied above
          }
        }, 50);
      }
    },
    [pageHeight],
  );

  const handleReverseOrder = useCallback(() => {
    if (orderedIdsLengthRef.current <= 1) return;
    suppressViewableUntilRef.current = Date.now() + 300;
    const nextIndex = reverseOrder(activeIndexRef.current);
    setActiveIndex(nextIndex);
    setOverrideScrollIndex(nextIndex);
    void Haptics.selectionAsync().catch(() => {});
    showToast('已逆序当前浏览序列');
    requestAnimationFrame(() => {
      if (isVerticalContinuous) {
        verticalRetryCountRef.current = 0;
        try {
          verticalListRef.current?.scrollToIndex({ animated: false, index: nextIndex, viewPosition: 0 });
        } catch {
          verticalListRef.current?.scrollToOffset({
            animated: false,
            offset: Math.max(0, nextIndex * pageHeight),
          });
        }
      } else {
        listRef.current?.scrollToOffset({ animated: false, offset: nextIndex * pageSize });
      }
    });
  }, [isVerticalContinuous, pageHeight, pageSize, reverseOrder, showToast]);

  const handleSaveToAlbum = useCallback(
    async (image: ImageListItem) => {
      if (isSavingRef.current) return;
      isSavingRef.current = true;
      setIsSavingToAlbum(true);
      try {
        await saveImageToSystemAlbum(image.originalFileUri);
        if (isMountedRef.current) {
          showToast('已保存到相册');
        }
      } catch (error) {
        if (isMountedRef.current) {
          const message = error instanceof Error ? error.message : '未知错误';
          showToast(`保存相册失败：${message}`);
        }
      } finally {
        isSavingRef.current = false;
        if (isMountedRef.current) {
          setIsSavingToAlbum(false);
        }
      }
    },
    [showToast],
  );

  const confirmDeleteImage = useCallback(async () => {
    const target = pendingDeleteImage;
    if (!target || isDeletingRef.current) {
      return;
    }
    const deletedIndex = orderedIdsRef.current.indexOf(target.id);
    isDeletingRef.current = true;
    setIsDeletingImage(true);
    try {
      const deletedCount = await runWithDatabaseSpace(context.space, (db) =>
        imageRepository.softDeleteMany(db, [target.id]),
      );
      if (deletedCount === 0) {
        throw new Error('没有可删除的图片。');
      }
      hasDeletedInSessionRef.current = true;
      if (isMountedRef.current) {
        setPendingDeleteImage(null);
      }
      emitAssetDeleted(context.space, target.id);
      showUndoSnackbar({
        message: '已移入回收站',
        onUndo: () => {
          void (async () => {
            await runWithDatabaseSpace(context.space, (db) =>
              imageRepository.restoreMany(db, [target.id]),
            );
            if (isMountedRef.current) {
              const restoredIdx = restoreDeletedItem(
                target,
                deletedIndex >= 0 ? deletedIndex : activeIndexRef.current,
              );
              hasDeletedInSessionRef.current = true;
              requestAnimationFrame(() => {
                if (isMountedRef.current) {
                  jumpToImageIndex(restoredIdx, false);
                }
              });
            } else {
              onRefreshed();
            }
            showToast('已恢复');
          })().catch((undoError) => {
            const msg = undoError instanceof Error ? undoError.message : '未知错误';
            showToast(`恢复失败：${msg}`);
          });
        },
      });
    } catch (error) {
      if (isMountedRef.current) {
        setPendingDeleteImage(null);
        const message = error instanceof Error ? error.message : '未知错误';
        showToast(`删除失败：${message}`);
      }
    } finally {
      isDeletingRef.current = false;
      if (isMountedRef.current) {
        setIsDeletingImage(false);
      }
    }
  }, [
    context.space,
    jumpToImageIndex,
    onRefreshed,
    pendingDeleteImage,
    restoreDeletedItem,
    showToast,
    showUndoSnackbar,
  ]);

  const persistPreferences = useCallback(
    (next: Partial<{
      readerMode: ImageReaderMode;
      fitMode: ImageFitMode;
      showFilmstrip: boolean;
      tapEdgeToPage: boolean;
    }>) => {
      void saveImageViewerPreferences(next);
    },
    [],
  );

  const updateReaderMode = useCallback(
    (nextMode: ImageReaderMode) => {
      if (nextMode === readerMode) return;
      const anchor = activeIndexRef.current;
      suppressViewableUntilRef.current = Date.now() + 320;
      setOverrideScrollIndex(anchor);
      setReaderMode(nextMode);
      setIsZoomed(false);
      setIsPinching(false);
      persistPreferences({ readerMode: nextMode });
      requestAnimationFrame(() => {
        if (nextMode === 'vertical-continuous') {
          verticalRetryCountRef.current = 0;
          try {
            verticalListRef.current?.scrollToIndex({ animated: false, index: anchor, viewPosition: 0 });
          } catch {
            verticalListRef.current?.scrollToOffset({
              animated: false,
              offset: Math.max(0, anchor * pageHeight),
            });
          }
        } else {
          listRef.current?.scrollToOffset({ animated: false, offset: anchor * pageSize });
        }
      });
    },
    [pageHeight, pageSize, persistPreferences, readerMode],
  );

  const updateFitMode = useCallback(
    (nextFitMode: ImageFitMode) => {
      setFitMode(nextFitMode);
      persistPreferences({ fitMode: nextFitMode });
    },
    [persistPreferences],
  );

  const toggleFilmstrip = useCallback(
    (next: boolean) => {
      setShowFilmstrip(next);
      persistPreferences({ showFilmstrip: next });
    },
    [persistPreferences],
  );

  const toggleTapEdgeToPage = useCallback(
    (next: boolean) => {
      setTapEdgeToPage(next);
      persistPreferences({ tapEdgeToPage: next });
    },
    [persistPreferences],
  );

  // Dismiss Gesture callbacks
  const canFlyBackToHero =
    Boolean(heroScopeKey) &&
    sessionMode !== 'similar' &&
    effectiveLandscape === entryOrientationIsLandscapeRef.current;

  const handleDismissDragStart = useCallback(() => {
    setControlsVisible(false);
    setReaderSettingsVisible(false);
    setCurationSheetVisible(false);
    setShowImmersiveHint(false);
    if (!canFlyBackToHero || activeImageIdRef.current == null) {
      return;
    }
    const targetId = activeImageIdRef.current;
    setGalleryHeroHiddenAsset(heroScopeKey, targetId, context.space);
    void refreshGalleryHeroReturnTargetFast(heroScopeKey, targetId, context.space).then((fresh) => {
      if (fresh && activeImageIdRef.current === targetId) {
        cachedReturnRect.value = fresh;
      }
    });
  }, [cachedReturnRect, canFlyBackToHero, context.space, heroScopeKey]);

  const handleDismissCancelled = useCallback(() => {
    clearGalleryHeroHiddenAsset(heroScopeKey, context.space);
  }, [context.space, heroScopeKey]);

  const handleDismissComplete = useCallback(() => {
    isDismissingRef.current = true;
    finishBackImmediate();
  }, [finishBackImmediate]);

  const handleOpenCurationSheet = useCallback(() => {
    setControlsVisible(false);
    setReaderSettingsVisible(false);
    setShowImmersiveHint(false);
    setCurationSheetVisible(true);
  }, []);

  const handleCloseCurationSheet = useCallback(() => {
    setCurationSheetVisible(false);
  }, []);

  const handleToggleSettings = useCallback(() => {
    setCurationSheetVisible(false);
    setReaderSettingsVisible((v) => !v);
  }, []);

  const handleCloseSettings = useCallback(() => {
    setReaderSettingsVisible(false);
  }, []);

  const handleChangeOrientationFromSettings = useCallback(
    (nextLandscape: boolean) => {
      void setViewerOrientation(nextLandscape);
    },
    [setViewerOrientation],
  );

  const handleOpenSimilarSession = useCallback(
    (targetId: number, similarIds: number[], label?: string) => {
      if (onOpenSimilarSession) {
        onOpenSimilarSession(targetId, similarIds, label);
      } else {
        handleOpenDetailSafe(targetId);
      }
    },
    [handleOpenDetailSafe, onOpenSimilarSession],
  );

  const handleFilmstripVisibleRangeChange = useCallback(
    (startIndex: number, endIndex: number) => {
      ensureRangeLoaded(startIndex, endIndex);
    },
    [ensureRangeLoaded],
  );

  const handleEntryHeroComplete = useCallback(() => {
    setEntryHeroComplete(true);
  }, []);

  const horizontalExtraData = useMemo(
    () => ({ itemsById, clampedActiveIndex, fitMode, tapEdgeToPage }),
    [clampedActiveIndex, fitMode, itemsById, tapEdgeToPage],
  );

  const verticalExtraData = useMemo(
    () => ({ itemsById, clampedActiveIndex, fitMode }),
    [clampedActiveIndex, fitMode, itemsById],
  );

  const getHorizontalItemLayout = useCallback(
    (_: unknown, index: number) => ({
      index,
      length: pageSize,
      offset: pageSize * index,
    }),
    [pageSize],
  );

  const keyExtractor = useCallback((id: number) => String(id), []);

  const effectiveScrollIndex = overrideScrollIndex ?? initialIndex;
  const safeInitialScrollIndex =
    orderedIds.length > 0
      ? Math.max(0, Math.min(effectiveScrollIndex, orderedIds.length - 1))
      : 0;

  return (
    <View style={styles.shell}>
      {isFocused ? (
        <ExpoStatusBar
          animated
          hidden={effectiveLandscape || !controlsVisible}
          style="light"
          translucent
        />
      ) : null}

      {/* Layer 1: GPU-safe Museum Darkroom Ambient Backdrop (fades to reveal live waterfall during drag) */}
      <ViewerAmbientBackdrop
        dismissProgress={dismissProgress}
        fallbackDominantHex={
          activeImageId === imageId && !hasSwitchedAssetRef.current
            ? (heroOriginRect?.dominantHex ?? null)
            : null
        }
        image={activeImage}
      />

      {/* Layer 2: Entry Hero Overlay (smoothly scales from gallery card on open) */}
      {hasEntryHero && heroOriginRect ? (
        <SharedAssetHeroOverlay
          imageHeight={activeImage?.height ?? heroOriginRect.assetHeight}
          imageWidth={activeImage?.width ?? heroOriginRect.assetWidth}
          onAnimationComplete={handleEntryHeroComplete}
          originRect={heroOriginRect}
          space={context.space}
          targetHeight={pageHeight}
          targetWidth={pageSize}
          uri={activeImage?.thumbnailFileUri?.trim() || heroOriginRect.thumbnailUri}
        />
      ) : null}

      {/* Layer 3: Bidirectional 2D Dismiss & Swipe-up Curation Stage */}
      <ViewerDismissGestureLayer
        activeBaseHeight={activeBaseHeight}
        activeBaseWidth={activeBaseWidth}
        atBottomBoundary={atBottomBoundary}
        atTopBoundary={atTopBoundary}
        cachedReturnRect={cachedReturnRect}
        canFlyBackToHero={canFlyBackToHero}
        dismissProgress={dismissProgress}
        effectiveLandscape={effectiveLandscape}
        height={pageHeight}
        isPinchingShared={isPinchingShared}
        isSettingsOpen={readerSettingsVisible}
        isSheetOpen={curationSheetVisible}
        isVerticalContinuous={isVerticalContinuous}
        isZoomedShared={isZoomedShared}
        onCloseSheet={handleCloseCurationSheet}
        onDismissCancelled={handleDismissCancelled}
        onDismissComplete={handleDismissComplete}
        onDismissDragStart={handleDismissDragStart}
        onOpenSheet={handleOpenCurationSheet}
        ref={dismissLayerRef}
        stageScale={stageScaleShared}
        width={pageSize}
      >
        <View
          onLayout={handlePagerContainerLayout}
          style={[styles.pagerContainer, !entryHeroComplete && styles.stageHiddenDuringHero]}
        >
          {errorMessage ? (
            <View style={styles.stateWrap}>
              <Ionicons color="rgba(255,255,255,0.74)" name="alert-circle-outline" size={34} />
              <Text style={styles.stateTitle}>无法读取图片</Text>
              <Text style={styles.errorText}>{errorMessage}</Text>
              <View style={styles.stateActions}>
                <Pressable
                  accessibilityLabel="重新加载"
                  accessibilityRole="button"
                  onPress={reload}
                  style={({ pressed }) => [styles.statePrimaryBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.statePrimaryBtnText}>重新加载</Text>
                </Pressable>
                <Pressable
                  accessibilityLabel="返回画廊"
                  accessibilityRole="button"
                  onPress={finishBackImmediate}
                  style={({ pressed }) => [styles.stateSecondaryBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.stateSecondaryBtnText}>返回画廊</Text>
                </Pressable>
              </View>
            </View>
          ) : !hasCompletedInitialLoad ? (
            <View style={styles.stateWrap}>
              {showDelayedLoading ? (
                <ActivityIndicator color={colors.text.inverse} size="small" />
              ) : null}
            </View>
          ) : orderedIds.length === 0 ? (
            <View style={styles.stateWrap}>
              <Ionicons color="rgba(255,255,255,0.68)" name="images-outline" size={34} />
              <Text style={styles.stateTitle}>没有可浏览的图片</Text>
              <Text style={styles.emptyDesc}>当前筛选范围暂无可显示的图片，可返回画廊查看其他素材</Text>
              <Pressable
                accessibilityLabel="返回画廊"
                accessibilityRole="button"
                onPress={finishBackImmediate}
                style={({ pressed }) => [styles.statePrimaryBtn, pressed && styles.pressed]}
              >
                <Text style={styles.statePrimaryBtnText}>返回画廊</Text>
              </Pressable>
            </View>
          ) : isVerticalContinuous ? (
            <FlatList
              data={orderedIds}
              extraData={verticalExtraData}
              initialNumToRender={5}
              initialScrollIndex={safeInitialScrollIndex}
              key="vertical-continuous"
              keyExtractor={keyExtractor}
              maxToRenderPerBatch={4}
              onScrollToIndexFailed={handleVerticalScrollToIndexFailed}
              onViewableItemsChanged={handleViewerViewableItemsChanged}
              ref={verticalListRef}
              removeClippedSubviews={false}
              renderItem={renderVerticalItem}
              showsVerticalScrollIndicator={false}
              viewabilityConfig={viewerViewabilityConfig}
              windowSize={5}
            />
          ) : (
            <FlatList
              data={orderedIds}
              extraData={horizontalExtraData}
              getItemLayout={getHorizontalItemLayout}
              horizontal
              initialNumToRender={3}
              initialScrollIndex={safeInitialScrollIndex}
              inverted={readerMode === 'horizontal-rtl'}
              key={readerMode}
              keyExtractor={keyExtractor}
              maxToRenderPerBatch={3}
              onMomentumScrollEnd={handleMomentumScrollEnd}
              onViewableItemsChanged={handleViewerViewableItemsChanged}
              pagingEnabled
              ref={listRef}
              removeClippedSubviews={false}
              renderItem={renderHorizontalItem}
              renderScrollComponent={renderHorizontalScrollComponent}
              scrollEnabled={!isZoomed && !isPinching}
              showsHorizontalScrollIndicator={false}
              viewabilityConfig={viewerViewabilityConfig}
              windowSize={3}
            />
          )}
        </View>
      </ViewerDismissGestureLayer>

      {/* Layer 4: Full-Immersion HUD Overlay */}
      <ViewerHudOverlay
        activeImage={activeImage}
        activeIndex={clampedActiveIndex}
        controlsOpacity={controlsOpacity}
        controlsVisible={controlsVisible}
        curationSheetVisible={curationSheetVisible}
        effectiveLandscape={effectiveLandscape}
        fitMode={fitMode}
        isRtl={readerMode === 'horizontal-rtl'}
        isVerticalContinuous={isVerticalContinuous}
        itemsById={itemsById}
        onBack={handleRequestDismiss}
        onFilmstripVisibleRangeChange={handleFilmstripVisibleRangeChange}
        onJumpToIndex={jumpToImageIndex}
        onSendToAi={handleSendToAiSafe}
        onToggleFavorite={handleHudToggleFavorite}
        onToggleOrientation={toggleOrientation}
        onToggleSettings={handleToggleSettings}
        orderedIds={orderedIds}
        readerSettingsVisible={readerSettingsVisible}
        sessionLabel={sessionLabel}
        sessionMode={sessionMode}
        showFilmstrip={showFilmstrip}
        showImmersiveHint={showImmersiveHint}
        space={context.space}
        tapEdgeToPage={tapEdgeToPage}
      />

      {/* Layer 5: Swipe-Up Deep Curation Sheet (5-color palette + space-isolated similar strip) */}
      <ViewerCurationSheet
        effectiveLandscape={effectiveLandscape}
        image={activeImage}
        isRouteFocused={isFocused}
        isSavingToAlbum={isSavingToAlbum}
        onClose={handleCloseCurationSheet}
        onExploreColorInGallery={handleExploreColorSafe}
        onExploreRecipeInGallery={handleExploreRecipeSafe}
        onExploreSimilarInGallery={handleExploreSimilarSafe}
        onOpenDetail={handleOpenDetailSafe}
        onOpenGroup={handleOpenGroupSafe}
        onOpenIp={handleOpenIpSafe}
        onOpenSimilarSession={handleOpenSimilarSession}
        onOpenTag={handleOpenTagSafe}
        onSaveToAlbum={handleSaveToAlbum}
        onSendToAi={handleSendToAiSafe}
        onToast={showToast}
        space={context.space}
        visible={curationSheetVisible}
      />

      {/* Layer 6: Bottom Obsidian Settings Drawer */}
      <ViewerSettingsSheet
        canReverseOrder={orderedIds.length > 1}
        effectiveLandscape={effectiveLandscape}
        fitMode={fitMode}
        onChangeFitMode={updateFitMode}
        onChangeOrientation={handleChangeOrientationFromSettings}
        onChangeReaderMode={updateReaderMode}
        onClose={handleCloseSettings}
        onReverseOrder={handleReverseOrder}
        onToggleFilmstrip={toggleFilmstrip}
        onToggleTapEdgeToPage={toggleTapEdgeToPage}
        readerMode={readerMode}
        showFilmstrip={showFilmstrip}
        tapEdgeToPage={tapEdgeToPage}
        visible={readerSettingsVisible}
      />

      {/* Layer 7: Long-Press Action Sheet */}
      <AppActionSheet
        space={context.space}
        items={
          actionImage
            ? [
                {
                  key: 'curation',
                  label: '色板与找同频',
                  icon: 'color-palette-outline',
                  meta: '提取 5 色主色并探索相似作品',
                  onPress: () => {
                    if (!isMountedRef.current) return;
                    handleOpenCurationSheet();
                  },
                },
                {
                  key: 'save-album',
                  label: isSavingToAlbum ? '保存中…' : '保存到系统相册',
                  icon: 'download-outline',
                  meta: '将当前原图写入系统相册',
                  disabled: isSavingToAlbum,
                  onPress: () => {
                    if (!isMountedRef.current) return;
                    const target = itemsByIdRef.current.get(actionImage.id) ?? actionImage;
                    void handleSaveToAlbum(target);
                  },
                },
                {
                  key: 'favorite',
                  label: actionImage.isFavorite ? '取消收藏' : '加入收藏',
                  icon: actionImage.isFavorite ? 'star' : 'star-outline',
                  onPress: () => {
                    if (!isMountedRef.current) return;
                    const target = itemsByIdRef.current.get(actionImage.id) ?? actionImage;
                    void toggleFavoriteForImage(target, true);
                  },
                },
                ...(handleSendToAiSafe
                  ? [
                      {
                        key: 'send-ai',
                        label: '发送给 AI',
                        icon: 'chatbubble-ellipses-outline' as const,
                        meta: '作为附件带入 AI 对话',
                        onPress: () => {
                          if (!isMountedRef.current) return;
                          const target = itemsByIdRef.current.get(actionImage.id) ?? actionImage;
                          handleSendToAiSafe(target);
                        },
                      },
                    ]
                  : []),
                {
                  key: 'detail',
                  label: '查看详情',
                  icon: 'information-circle-outline',
                  meta: '查看尺寸、大小、分组、标签和备注',
                  onPress: () => {
                    if (!isMountedRef.current) return;
                    handleOpenDetailSafe(actionImage.id);
                  },
                },
                ...(!isViewingDeletedOnly
                  ? [
                      {
                        key: 'delete',
                        label: '删除到回收站',
                        icon: 'trash-outline' as const,
                        meta: '移入回收站，可在回收站恢复',
                        danger: true,
                        disabled: isDeletingImage,
                        onPress: () => {
                          if (!isMountedRef.current) return;
                          const target = itemsByIdRef.current.get(actionImage.id) ?? actionImage;
                          setPendingDeleteImage(target);
                        },
                      },
                    ]
                  : []),
              ]
            : []
        }
        message={actionImage?.originalFilename}
        onClose={() => setActionImage(null)}
        title="图片操作"
        visible={Boolean(actionImage)}
      />

      <AppDialog
        danger
        dismissible={!isDeletingImage}
        message="删除后会进入回收站状态，原图和缩略图文件仍会保留在本地。"
        onClose={() => setPendingDeleteImage(null)}
        onPrimary={() => {
          void confirmDeleteImage();
        }}
        primaryDisabled={isDeletingImage}
        primaryLabel={isDeletingImage ? '删除中…' : '确认删除'}
        space={context.space}
        title="确认删除到回收站"
        visible={Boolean(pendingDeleteImage)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  shell: {
    backgroundColor: 'transparent',
    flex: 1,
  },
  pagerContainer: {
    flex: 1,
  },
  stageHiddenDuringHero: {
    opacity: 0,
  },
  stateWrap: {
    alignItems: 'center',
    flex: 1,
    gap: spacing[3],
    justifyContent: 'center',
    paddingHorizontal: spacing[6],
  },
  stateTitle: {
    ...typography.textStyles.body,
    color: colors.text.inverse,
    fontWeight: '700',
  },
  errorText: {
    ...typography.textStyles.caption,
    color: 'rgba(255, 196, 196, 0.92)',
    textAlign: 'center',
  },
  emptyDesc: {
    ...typography.textStyles.caption,
    color: 'rgba(255, 255, 255, 0.68)',
    textAlign: 'center',
  },
  stateActions: {
    flexDirection: 'row',
    gap: spacing[3],
    marginTop: spacing[2],
  },
  statePrimaryBtn: {
    alignItems: 'center',
    backgroundColor: colors.text.inverse,
    borderRadius: radius.pill,
    justifyContent: 'center',
    minHeight: metrics.minTouchSize,
    minWidth: 112,
    paddingHorizontal: spacing[5],
  },
  statePrimaryBtnText: {
    ...typography.textStyles.caption,
    color: colors.text.heading,
    fontWeight: '700',
  },
  stateSecondaryBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderColor: 'rgba(255, 255, 255, 0.2)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
    minHeight: metrics.minTouchSize,
    minWidth: 112,
    paddingHorizontal: spacing[5],
  },
  stateSecondaryBtnText: {
    ...typography.textStyles.caption,
    color: colors.text.inverse,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.76,
  },
});
