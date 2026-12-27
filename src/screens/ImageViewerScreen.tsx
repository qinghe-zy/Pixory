import { Ionicons } from '@expo/vector-icons';
import { VolumeManager } from 'react-native-volume-manager';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { Image as ExpoImage } from 'expo-image';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import * as ScreenOrientation from 'expo-screen-orientation';
import { StatusBar as ExpoStatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ActivityIndicator,
  Animated,
  BackHandler,
  Dimensions,
  FlatList,
  InteractionManager,
  PixelRatio,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
  type ListRenderItemInfo,
  type ViewToken,
} from 'react-native';
import { useReducedMotion, useSharedValue } from 'react-native-reanimated';

import { AppDialog } from '../components/AppDialog';
import { LazyMountedOverlay } from '../components/LazyMountedOverlay';
import { useToast } from '../components/AppToast';
import {
  SharedAssetHeroOverlay,
  type HeroSourceRect,
} from '../components/SharedAssetHeroOverlay';
import { ViewerActionPopover } from '../components/viewer/ViewerActionPopover';
import { WallpaperStudioModal } from '../components/viewer/WallpaperStudioModal';
import { useLivePixelEyedropper } from '../hooks/useLivePixelEyedropper';
import {
  DEFAULT_OPTICAL_XRAY_CONFIG,
  type OpticalXRayConfig,
} from '../utils/opticalXRayShaders';
import { ViewerAmbientBackdrop } from '../components/viewer/ViewerAmbientBackdrop';
import { ViewerCurationSheet } from '../components/viewer/ViewerCurationSheet';
import {
  ViewerDismissGestureLayer,
  type ViewerDismissGestureHandle,
} from '../components/viewer/ViewerDismissGestureLayer';
import {
  ViewerHorizontalPager,
  type ViewerHorizontalPagerHandle,
  type ViewerHorizontalPagerProps,
} from '../components/viewer/ViewerHorizontalPager';
import { ViewerHudOverlay } from '../components/viewer/ViewerHudOverlay';
import {
  DarkroomOpticalToolbar,
  ReferenceLockPill,
} from '../components/viewer/DarkroomOpticalToolbar';
import { AmbientExhibitionModal } from '../components/viewer/AmbientExhibitionModal';
import { LightboxCompareModal } from '../components/viewer/LightboxCompareModal';
import { ViewerMuseumFrameOverlay } from '../components/viewer/ViewerMuseumFrameOverlay';
import { ViewerSettingsSheet } from '../components/viewer/ViewerSettingsSheet';
import {
  computeCanvasBaseDimensions,
  READER_ZONE_EDGE_RATIO,
  ZoomableImageCanvas,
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
  getGalleryHeroHiddenSharedValue,
  getViewerShellOrigin,
  prepareGalleryHeroReturnTarget,
  refreshGalleryHeroReturnTargetFast,
  setGalleryHeroHiddenAsset,
  setViewerShellOrigin,
} from '../navigation/galleryHeroCoordinator';
import type { ImageViewerContext } from '../navigation/imageViewerContext';
import { emitAssetDeleted, emitAssetPatched, emitAssetRestored } from '../services/assetMutationEvents';
import { setLastViewedAssetId } from '../services/globalViewState';
import type { PaletteSwatch } from '../services/imagePaletteService';
import type { ImageColorHueBucket } from '../utils/colorSpectrum';
import type { PaletteToneVariant, VisualSimilarityMode } from '../utils/visualSimilarity';
import {
  getCachedImageViewerPreferencesSync,
  loadImageViewerPreferences,
  saveImageViewerPreferences,
  type ImageFitMode,
  type ImageReaderMode,
} from '../services/mediaExperiencePreferences';
import { perfMarkViewerCanvasMount, perfMarkViewerFirstFrame } from '../utils/perfMetrics';
import { saveImageToSystemAlbum } from '../services/mediaLibraryService';
import {
  clampViewerBoxToBudget,
  resolveViewerPagerStride,
  VIEWER_MAX_DECODE_EDGE,
  VIEWER_MAX_DECODE_PIXELS,
} from '../utils/imageViewerMath';
import {
  cycleSpiralOrientation,
  cycleValueCheckMode,
  DEFAULT_DARKROOM_OPTICAL_STATE,
  hasActiveOpticalTools,
  type CompositionGridMode,
  type DarkroomOpticalState,
} from '../utils/opticalInspector';

const RETURN_TARGET_PREPARE_DEBOUNCE_MS = 160;
const RESIZE_UNLOCK_FALLBACK_MS = 240;
const HERO_ENTRY_FAILSAFE_MS = 450;
const VOLUME_DELTA_THRESHOLD = 0.02;

interface ImageViewerScreenProps {
  imageId: number;
  context: ImageViewerContext;
  refreshToken: number;
  isFocused?: boolean;
  heroOriginRect?: HeroSourceRect | null;
  heroScopeKey?: string;
  initialImage?: ImageListItem | null;
  sessionMode?: 'primary' | 'similar';
  sessionLabel?: string;
  onBack: () => void;
  onOpenDetail: (imageId: number) => void;
  onOpenIp?: (ipId: number) => void;
  onOpenGroup?: (ipId: number, groupId: number) => void;
  onOpenTag?: (tagId: number) => void;
  onOpenSourceVideo?: (videoId: number, timestampMs: number) => void;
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
  initialImage = null,
  sessionMode = 'primary',
  sessionLabel,
  onBack,
  onOpenDetail,
  onOpenIp,
  onOpenGroup,
  onOpenTag,
  onOpenSourceVideo,
  onSendToAi,
  onOpenSimilarSession,
  onExploreSimilarInGallery,
  onExploreColorInGallery,
  onExploreRecipeInGallery,
  onRefreshed,
}: ImageViewerScreenProps) {
  const { showToast, showUndoSnackbar } = useToast();
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const [shellMetrics, setShellMetrics] = useState<{
    width: number;
    height: number;
    originX: number;
    originY: number;
  }>(() => {
    const cachedOrigin = getViewerShellOrigin();
    return {
      width: Math.max(1, Math.round(windowWidth)),
      height: Math.max(1, Math.round(windowHeight)),
      originX: cachedOrigin.x,
      originY: cachedOrigin.y,
    };
  });
  const shellViewRef = useRef<View | null>(null);
  const shellOriginRef = useRef({ x: shellMetrics.originX, y: shellMetrics.originY });
  shellOriginRef.current = { x: shellMetrics.originX, y: shellMetrics.originY };
  const width = shellMetrics.width;
  const height = shellMetrics.height;
  const toShellLocalRect = useCallback((rect: HeroSourceRect | null | undefined): HeroSourceRect | null => {
    if (!rect) return null;
    const ox = shellOriginRef.current.x;
    const oy = shellOriginRef.current.y;
    if (ox === 0 && oy === 0) return rect;
    return {
      ...rect,
      x: rect.x - ox,
      y: rect.y - oy,
    };
  }, []);
  const reducedMotion = useReducedMotion();
  const horizontalPagerRef = useRef<ViewerHorizontalPagerHandle>(null);
  const verticalListRef = useRef<FlatList<number>>(null);
  const dismissLayerRef = useRef<ViewerDismissGestureHandle>(null);

  const [activeIndex, setActiveIndex] = useState(0);
  const [overrideScrollIndex, setOverrideScrollIndex] = useState<number | null>(null);
  const [controlsVisible, setControlsVisible] = useState(false);
  const [actionImage, setActionImage] = useState<ImageListItem | null>(null);
  const [pendingDeleteImage, setPendingDeleteImage] = useState<ImageListItem | null>(null);
  const [isDeletingImage, setIsDeletingImage] = useState(false);
  const [isSavingToAlbum, setIsSavingToAlbum] = useState(false);
  const cachedViewerPrefs = getCachedImageViewerPreferencesSync();
  const [readerMode, setReaderMode] = useState<ImageReaderMode>(cachedViewerPrefs.readerMode);
  const [fitMode, setFitMode] = useState<ImageFitMode>(cachedViewerPrefs.fitMode);
  const [showFilmstrip, setShowFilmstrip] = useState(cachedViewerPrefs.showFilmstrip);
  const [backlitSlideGlow, setBacklitSlideGlow] = useState(cachedViewerPrefs.backlitSlideGlow !== false);
  const [tapEdgeToPage, setTapEdgeToPage] = useState(cachedViewerPrefs.tapEdgeToPage !== false);
  const [isOrderReversed, setIsOrderReversed] = useState(false);
  const [measuredBottomBarHeight, setMeasuredBottomBarHeight] = useState(0);
  const [readerSettingsVisible, setReaderSettingsVisible] = useState(false);
  const [curationSheetVisible, setCurationSheetVisible] = useState(false);
  const [museumFrameVisible, setMuseumFrameVisible] = useState(false);
  const [exhibitionVisible, setExhibitionVisible] = useState(false);
  const [comparePair, setComparePair] = useState<{
    a: ImageListItem;
    b: ImageListItem;
    candidates?: ImageListItem[];
  } | null>(null);
  const [opticalToolbarVisible, setOpticalToolbarVisible] = useState(false);
  const [opticalState, setOpticalState] = useState<DarkroomOpticalState>(
    DEFAULT_DARKROOM_OPTICAL_STATE,
  );
  const [xRayConfig, setXRayConfig] = useState<OpticalXRayConfig>(DEFAULT_OPTICAL_XRAY_CONFIG);
  const [eyedropperEnabled, setEyedropperEnabled] = useState(false);
  const [histogramVisible, setHistogramVisible] = useState(false);
  const [wallpaperImage, setWallpaperImage] = useState<ImageListItem | null>(null);
  const lastLockedBackPressAtRef = useRef(0);
  const referenceLockedRef = useRef(false);
  referenceLockedRef.current = opticalState.referenceLocked;
  const [showImmersiveHint, setShowImmersiveHint] = useState(false);
  const [isZoomed, setIsZoomed] = useState(false);
  const [isPinching, setIsPinching] = useState(false);
  const [isLoupeActive, setIsLoupeActive] = useState(false);
  const [memoryPressure, setMemoryPressure] = useState<MediaMemoryPressure>('normal');

  const hasEntryHero = Boolean(
    heroOriginRect &&
      heroOriginRect.width > 0 &&
      heroOriginRect.height > 0 &&
      heroOriginRect.thumbnailUri &&
      !reducedMotion,
  );
  const [entryHeroArrived, setEntryHeroArrived] = useState(!hasEntryHero);
  const [entryHeroComplete, setEntryHeroComplete] = useState(!hasEntryHero);
  const [entryFirstFramePainted, setEntryFirstFramePainted] = useState(!hasEntryHero);
  const heroEntryProgressSV = useSharedValue(hasEntryHero ? 0 : 1);
  const [showDelayedLoading, setShowDelayedLoading] = useState(false);

  const handleEntryFirstFramePainted = useCallback(
    (paintedId: number) => {
      if (paintedId === imageId) {
        perfMarkViewerFirstFrame(paintedId);
        setEntryFirstFramePainted(true);
      }
    },
    [imageId],
  );

  const controlsOpacity = useRef(new Animated.Value(0)).current;
  // Derive layout orientation strictly from real physical viewport dimensions
  // so sheets/modals can never desync and squeeze onto one half of a portrait screen.
  const effectiveLandscape = width > height;
  const effectiveLandscapeRef = useRef(effectiveLandscape);
  effectiveLandscapeRef.current = effectiveLandscape;
  const entryOrientationIsLandscapeRef = useRef(width > height);
  const isFocusedRef = useRef(isFocused);
  isFocusedRef.current = isFocused;
  const isMountedRef = useRef(true);
  const isExitingRef = useRef(false);
  const portraitWaitCancelRef = useRef<(() => void) | null>(null);
  const heroHiddenAssetIdSV = useMemo(
    () => getGalleryHeroHiddenSharedValue(heroScopeKey, context.space),
    [context.space, heroScopeKey],
  );
  const { pageWidth: pageSize } = useMemo(() => resolveViewerPagerStride(width), [width]);
  const pageHeight = Math.max(1, Math.round(height));
  const pageMetricsRef = useRef({ pageSize, pageHeight });
  pageMetricsRef.current = { pageSize, pageHeight };

  // UI-thread shared values bridging ZoomableImageCanvas <-> ViewerHorizontalPager <-> ViewerDismissGestureLayer <-> ViewerAmbientBackdrop
  const isZoomedShared = useSharedValue(false);
  const isPinchingShared = useSharedValue(false);
  const isLoupeActiveShared = useSharedValue(false);
  const atTopBoundary = useSharedValue(true);
  const atBottomBoundary = useSharedValue(true);
  const atLeftBoundary = useSharedValue(true);
  const atRightBoundary = useSharedValue(true);
  const dismissProgress = useSharedValue(0);
  const stageScaleShared = useSharedValue(1);
  const cachedReturnRect = useSharedValue<HeroSourceRect | null>(toShellLocalRect(heroOriginRect));

  // Rotation & Resize Mutex Refs (P0 Android realignment contract)
  const isResizingRef = useRef(false);
  const expectedLandscapeRef = useRef<boolean | null>(null);
  const orientationAnchorIndexRef = useRef<number | null>(null);
  const orientationAnchorImageIdRef = useRef<number | null>(null);
  const hasCompletedInitialLoadRef = useRef(false);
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
      heroEntryProgressSV.value = 1;
      setEntryHeroArrived(true);
      setEntryHeroComplete(true);
    }, HERO_ENTRY_FAILSAFE_MS);
    return () => clearTimeout(timer);
  }, [entryHeroComplete, heroEntryProgressSV]);

  const restorePortraitOrientation = useCallback(() => {
    void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
  }, []);

  const waitForPortraitDimensions = useCallback((timeoutMs = 280): Promise<void> => {
    const currentWindow = Dimensions.get('window');
    if (currentWindow.height > currentWindow.width) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      let settled = false;
      let subscription: { remove?: () => void } | null = null;
      const finish = () => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        subscription?.remove?.();
        if (portraitWaitCancelRef.current === finish) {
          portraitWaitCancelRef.current = null;
        }
        resolve();
      };
      portraitWaitCancelRef.current = finish;
      const timer = setTimeout(finish, timeoutMs);
      subscription = Dimensions.addEventListener('change', ({ window }) => {
        if (window.height > window.width) {
          finish();
        }
      });
    });
  }, []);

  const finishBackImmediate = useCallback(() => {
    if (isExitingRef.current) {
      return;
    }
    isExitingRef.current = true;
    const latestHiddenSV = getGalleryHeroHiddenSharedValue(heroScopeKey, context.space);
    if (latestHiddenSV) {
      latestHiddenSV.value = -1;
    }
    clearGalleryHeroHiddenAsset(heroScopeKey, context.space);
    // Avoid snapping an underlying landscape primary viewer back to portrait when popping a similar sub-session
    const shouldRestorePortrait =
      sessionMode !== 'similar' || !entryOrientationIsLandscapeRef.current;
    if (shouldRestorePortrait && effectiveLandscapeRef.current) {
      void (async () => {
        try {
          await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP);
        } catch {
          // Ignore orientation lock failures on unsupported platforms
        }
        await waitForPortraitDimensions(280);
        if (isMountedRef.current) {
          onBack();
        }
      })();
      return;
    }
    if (shouldRestorePortrait) {
      restorePortraitOrientation();
    }
    onBack();
  }, [context.space, heroScopeKey, onBack, restorePortraitOrientation, sessionMode, waitForPortraitDimensions]);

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
    initialImage,
    anchorImageIdRef: activeImageIdRef,
    refreshToken,
    onEmptyClose: handleEmptyCloseSafe,
  });

  useEffect(() => {
    if (orderedIds.length > 0 && itemsById.has(imageId)) {
      perfMarkViewerCanvasMount(imageId);
    }
  }, [imageId, itemsById, orderedIds.length]);

  const orderedIdsRef = useRef(orderedIds);
  orderedIdsRef.current = orderedIds;
  const itemsByIdRef = useRef(itemsById);
  itemsByIdRef.current = itemsById;
  const orderedIdsLengthRef = useRef(orderedIds.length);
  orderedIdsLengthRef.current = orderedIds.length;
  hasCompletedInitialLoadRef.current = hasCompletedInitialLoad;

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
      orientationAnchorImageIdRef.current = null;
      orientationAnchorIndexRef.current = null;
      setOverrideScrollIndex(null);
      return undefined;
    }
    let pendingRafId: number | null = null;
    if (!hasInitializedIndexRef.current) {
      hasInitializedIndexRef.current = true;
      setActiveIndex(initialIndex);
      setOverrideScrollIndex(null);
      suppressViewableUntilRef.current = Date.now() + 260;
      if (readerMode === 'vertical-continuous' && initialIndex > 0) {
        pendingRafId = requestAnimationFrame(() => {
          pendingRafId = null;
          verticalRetryCountRef.current = 0;
          try {
            verticalListRef.current?.scrollToIndex({
              index: initialIndex,
              animated: false,
              viewPosition: 0,
            });
          } catch {
            verticalListRef.current?.scrollToOffset({
              offset: Math.max(0, initialIndex * Math.max(1, pageHeight)),
              animated: false,
            });
          }
        });
      }
    } else if (orderedIds.length > 0 && activeIndex >= orderedIds.length) {
      const clamped = orderedIds.length - 1;
      setActiveIndex(clamped);
      suppressViewableUntilRef.current = Date.now() + 260;
      pendingRafId = requestAnimationFrame(() => {
        pendingRafId = null;
        if (readerMode === 'vertical-continuous') {
          verticalListRef.current?.scrollToOffset({
            offset: Math.max(0, clamped * pageHeight),
            animated: false,
          });
        } else {
          horizontalPagerRef.current?.scrollToIndex(clamped, false);
        }
      });
    }
    return () => {
      if (pendingRafId != null) {
        cancelAnimationFrame(pendingRafId);
      }
    };
  }, [activeIndex, hasCompletedInitialLoad, initialIndex, orderedIds.length, pageHeight, pageSize, readerMode]);

  const effectiveActiveIndex = hasInitializedIndexRef.current ? activeIndex : initialIndex;
  const clampedActiveIndex =
    orderedIds.length > 0 ? Math.max(0, Math.min(orderedIds.length - 1, effectiveActiveIndex)) : 0;
  activeIndexRef.current = clampedActiveIndex;
  const activeImageId = orderedIds[clampedActiveIndex] ?? null;
  activeImageIdRef.current = activeImageId;
  const activeImage = activeImageId != null ? itemsById.get(activeImageId) : undefined;
  const eyedropper = useLivePixelEyedropper(
    activeImage?.thumbnailFileUri || activeImage?.originalFileUri || null,
    (eyedropperEnabled || histogramVisible) && activeImage?.mediaType !== 'video',
    context.space,
  );
  const sampleAtNormalizedStable = eyedropper.sampleAtNormalized;
  const eyedropperHex = eyedropper.currentSample?.hex ?? null;
  const eyedropperPigment = eyedropper.currentSample?.pigmentName ?? null;
  const eyedropperReadoutMemo = useMemo(
    () => (eyedropperHex ? { hex: eyedropperHex, pigmentName: eyedropperPigment } : null),
    [eyedropperHex, eyedropperPigment],
  );

  useEffect(() => {
    setXRayConfig(DEFAULT_OPTICAL_XRAY_CONFIG);
    setEyedropperEnabled(false);
    setHistogramVisible(false);
    setWallpaperImage(null);
  }, [context.space]);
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
      portraitWaitCancelRef.current?.();
      portraitWaitCancelRef.current = null;
      const latest = unmountCleanupRef.current;
      void latest.lastViewedQueue.flush().catch(() => {});
      latest.prefetchCoordinator.dispose();
      const hiddenSV = getGalleryHeroHiddenSharedValue(latest.heroScopeKey, latest.space);
      if (hiddenSV) {
        hiddenSV.value = -1;
      }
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
      setReaderMode((prev) => (prev === prefs.readerMode ? prev : prefs.readerMode));
      setFitMode((prev) => (prev === prefs.fitMode ? prev : prefs.fitMode));
      setShowFilmstrip((prev) => (prev === prefs.showFilmstrip ? prev : prefs.showFilmstrip));
      const nextGlow = prefs.backlitSlideGlow !== false;
      setBacklitSlideGlow((prev) => (prev === nextGlow ? prev : nextGlow));
      const nextTapEdge = Boolean(prefs.tapEdgeToPage);
      setTapEdgeToPage((prev) => (prev === nextTapEdge ? prev : nextTapEdge));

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

  // Track last-viewed asset ID for BookmarkRibbon sync — deferred past entry transition so
  // underlying gallery screens do not re-render mid-entry animation.
  useEffect(() => {
    if (activeImageId == null) return;
    lastViewedQueue.enqueue(activeImageId);
    const task = InteractionManager.runAfterInteractions(() => {
      if (isMountedRef.current) {
        setLastViewedAssetId(context.space, activeImageId);
      }
    });
    return () => {
      task.cancel();
    };
  }, [activeImageId, context.space, lastViewedQueue]);

  // Feed hydrated nearby items into the prefetch coordinator after entry transition settles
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
    const task = InteractionManager.runAfterInteractions(() => {
      if (!isMountedRef.current) return;
      prefetchCoordinator.updateTarget({
        items: hydratedSlice,
        index: mappedActiveIndex,
        direction: lastScrollSampleRef.current.direction,
        memoryPressure,
        velocity: lastScrollSampleRef.current.velocity,
        space: context.space,
      });
    });
    return () => {
      task.cancel();
    };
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
    // Synchronize underlying hidden Hero tile across page swipes so swiping A -> B never leaves A hidden.
    const latestHiddenSV = getGalleryHeroHiddenSharedValue(heroScopeKey, context.space);
    if (latestHiddenSV && latestHiddenSV.value > 0 && latestHiddenSV.value !== activeImageId) {
      latestHiddenSV.value = isDismissingRef.current ? activeImageId : -1;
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

    if (!hasSwitchedAssetRef.current && activeImageId === imageId) {
      let cancelled = false;
      void refreshGalleryHeroReturnTargetFast(heroScopeKey, activeImageId, context.space).then((rect) => {
        if (!cancelled && activeImageIdRef.current === activeImageId) {
          cachedReturnRect.value = toShellLocalRect(rect) ?? toShellLocalRect(heroOriginRect);
        }
      });
      return () => {
        cancelled = true;
      };
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      void prepareGalleryHeroReturnTarget(heroScopeKey, activeImageId, context.space).then((rect) => {
        if (!cancelled && activeImageIdRef.current === activeImageId) {
          cachedReturnRect.value = toShellLocalRect(rect);
        }
      });
    }, RETURN_TARGET_PREPARE_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activeImageId, cachedReturnRect, context.space, effectiveLandscape, heroOriginRect, heroScopeKey, imageId, sessionMode, toShellLocalRect]);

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
    orientationAnchorImageIdRef.current = null;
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
      // Resolve anchor by stable imageId first so initial seed-list expansion never snaps back to index 0
      const anchorId = orientationAnchorImageIdRef.current;
      const resolvedIdIndex =
        anchorId != null ? orderedIdsRef.current.indexOf(anchorId) : -1;
      const anchor =
        resolvedIdIndex >= 0
          ? resolvedIdIndex
          : (orientationAnchorIndexRef.current ?? activeIndexRef.current);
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
          horizontalPagerRef.current?.scrollToIndex(targetIndex, false);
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
    // Never capture a transient seed-array index (0) before the full orderedIds list has settled
    if (!hasCompletedInitialLoadRef.current) {
      lastAlignedMetricsRef.current = { width, height };
      return undefined;
    }
    // Pure safe-area / statusbar height adjustment in horizontal pager mode does not alter page stride
    const isSameOrientation = (prev.width > prev.height) === (width > height);
    if (!isVerticalContinuous && isSameOrientation && Math.abs(prev.width - width) <= 2 && !isResizingRef.current) {
      lastAlignedMetricsRef.current = { width, height };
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
    orientationAnchorImageIdRef.current =
      orientationAnchorImageIdRef.current ?? activeImageIdRef.current ?? imageId;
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
  }, [height, imageId, isVerticalContinuous, performResizeRealign, width]);

  const handleShellLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const nextW = Math.max(1, Math.round(event.nativeEvent.layout.width));
      const nextH = Math.max(1, Math.round(event.nativeEvent.layout.height));
      setShellMetrics((prev) =>
        prev.width === nextW && prev.height === nextH
          ? prev
          : { ...prev, width: nextW, height: nextH },
      );
      shellViewRef.current?.measureInWindow((wx, wy) => {
        if (!isMountedRef.current) {
          return;
        }
        const originX = Number.isFinite(wx) ? wx : 0;
        const originY = Number.isFinite(wy) ? wy : 0;
        setViewerShellOrigin(originX, originY);
        shellOriginRef.current = { x: originX, y: originY };
        setShellMetrics((prev) =>
          prev.width === nextW &&
          prev.height === nextH &&
          Math.abs(prev.originX - originX) < 0.5 &&
          Math.abs(prev.originY - originY) < 0.5
            ? prev
            : { width: nextW, height: nextH, originX, originY },
        );
      });
    },
    [],
  );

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
      orientationAnchorImageIdRef.current = activeImageIdRef.current ?? imageId;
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
    if (isDismissingRef.current || isExitingRef.current) {
      return;
    }
    const needsLandscapeRestore =
      effectiveLandscapeRef.current &&
      (sessionMode !== 'similar' || !entryOrientationIsLandscapeRef.current);
    if (needsLandscapeRestore || orderedIdsLengthRef.current === 0 || !dismissLayerRef.current) {
      finishBackImmediate();
      return;
    }
    dismissLayerRef.current.triggerAnimatedDismiss();
  }, [curationSheetVisible, finishBackImmediate, readerSettingsVisible, sessionMode]);

  // Unified Android hardware Back — strictly gated on isFocused so buried viewers never steal Back presses!
  useEffect(() => {
    if (Platform.OS !== 'android') {
      return undefined;
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!isFocusedRef.current) {
        return false;
      }
      if (opticalState.referenceLocked) {
        const now = Date.now();
        if (now - lastLockedBackPressAtRef.current <= 1500) {
          lastLockedBackPressAtRef.current = 0;
          setOpticalState((prev) => ({ ...prev, referenceLocked: false }));
          handleRequestDismiss();
          return true;
        }
        lastLockedBackPressAtRef.current = now;
        showToast('临摹专注锁已开启，长按右上角解锁，或再按一次返回退出');
        return true;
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
      if (isDismissingRef.current || isExitingRef.current) {
        return true;
      }
      handleRequestDismiss();
      return true;
    });
    return () => sub.remove();
  }, [
    actionImage,
    curationSheetVisible,
    handleRequestDismiss,
    opticalState.referenceLocked,
    pendingDeleteImage,
    readerSettingsVisible,
    showToast,
  ]);

  // Keep screen awake strictly while Reference Focus Lock is active and screen is focused
  useEffect(() => {
    const KEEP_AWAKE_TAG = 'pixory-reference-lock';
    if (opticalState.referenceLocked && isFocused) {
      void activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {});
    } else {
      void deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {});
    }
    return () => {
      void deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {});
    };
  }, [isFocused, opticalState.referenceLocked]);

  // Auto-release Reference Focus Lock and active loupe HUD fade when entering vertical continuous flow
  useEffect(() => {
    if (isVerticalContinuous) {
      setIsLoupeActive(false);
    }
    if (isVerticalContinuous && opticalState.referenceLocked) {
      setOpticalState((prev) => ({ ...prev, referenceLocked: false }));
    }
  }, [isVerticalContinuous, opticalState.referenceLocked]);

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

  const handleOpenSourceVideoSafe = useMemo(
    () =>
      onOpenSourceVideo
        ? (videoId: number, timestampMs: number) => {
            prepareOutboundNavigation();
            onOpenSourceVideo(videoId, timestampMs);
          }
        : undefined,
    [onOpenSourceVideo, prepareOutboundNavigation],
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
        horizontalPagerRef.current?.scrollToIndex(clamped, animated);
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
      if (
        !active ||
        !volumeReady ||
        isResetting ||
        !isFocusedRef.current ||
        referenceLockedRef.current
      ) {
        return;
      }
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

  const renderHorizontalPage = useCallback(
    (
      id: number,
      index: number,
      isActiveSlot: boolean,
      pagerGesture: Parameters<ViewerHorizontalPagerProps['renderPage']>[3],
    ) => (
      <ZoomableImageCanvas
        atBottomBoundary={atBottomBoundary}
        atLeftBoundary={atLeftBoundary}
        atRightBoundary={atRightBoundary}
        atTopBoundary={atTopBoundary}
        backlitGlowEnabled={backlitSlideGlow}
        compositionGrid={opticalState.compositionGrid}
        dismissProgress={dismissProgress}
        eyedropperEnabled={eyedropperEnabled}
        eyedropperReadout={eyedropperReadoutMemo}
        onLoupeSampleUV={sampleAtNormalizedStable}
        xRayConfig={xRayConfig}
        fallbackDominantHex={
          id === imageId && !hasSwitchedAssetRef.current
            ? (heroOriginRect?.dominantHex ?? null)
            : null
        }
        fitMode={fitMode}
        height={pageHeight}
        heroPlaceholderUri={id === imageId ? (heroOriginRect?.thumbnailUri ?? null) : null}
        image={itemsById.get(id)}
        isActive={isActiveSlot}
        isLoupeActiveShared={isLoupeActiveShared}
        isPinchingShared={isPinchingShared}
        isReferenceLocked={opticalState.referenceLocked}
        isZoomedShared={isZoomedShared}
        mirrorX={opticalState.mirrorX}
        onDoubleTapFavorite={handleDoubleTapFavorite}
        onFirstFramePainted={id === imageId ? handleEntryFirstFramePainted : undefined}
        onLongPress={handleImageLongPress}
        onLoupeActiveChange={setIsLoupeActive}
        onPinchStateChange={handlePinchStateChange}
        onSingleTap={handleSingleTap}
        onZoomStateChange={handleZoomStateChange}
        pagerNativeGesture={pagerGesture}
        safeLeftInset={insets.left}
        safeRightInset={insets.right}
        safeTopInset={insets.top}
        space={context.space}
        spiralOrientation={opticalState.spiralOrientation}
        stageScaleShared={stageScaleShared}
        tapEdgeToPage={tapEdgeToPage && hasMultipleImages}
        valueCheckMode={opticalState.valueCheckMode}
        width={pageSize}
      />
    ),
    [
      atBottomBoundary,
      atLeftBoundary,
      atRightBoundary,
      atTopBoundary,
      backlitSlideGlow,
      context.space,
      dismissProgress,
      eyedropperEnabled,
      eyedropperReadoutMemo,
      fitMode,
      sampleAtNormalizedStable,
      handleDoubleTapFavorite,
      handleEntryFirstFramePainted,
      handleImageLongPress,
      handlePinchStateChange,
      handleSingleTap,
      handleZoomStateChange,
      hasMultipleImages,
      heroOriginRect?.dominantHex,
      heroOriginRect?.thumbnailUri,
      imageId,
      insets.left,
      insets.right,
      insets.top,
      isLoupeActiveShared,
      isPinchingShared,
      isZoomedShared,
      itemsById,
      opticalState.compositionGrid,
      opticalState.mirrorX,
      opticalState.referenceLocked,
      opticalState.spiralOrientation,
      opticalState.valueCheckMode,
      pageHeight,
      pageSize,
      stageScaleShared,
      tapEdgeToPage,
      xRayConfig,
    ],
  );

  const handleHorizontalActiveIndexChange = useCallback(
    (nextIndex: number, direction: -1 | 1, velocity: number) => {
      if (isResizingRef.current) return;
      lastScrollSampleRef.current = { direction, velocity };
      setOverrideScrollIndex(null);
      setActiveIndex(nextIndex);
    },
    [],
  );

  const renderVerticalItem = useCallback(
    ({ item: id, index }: ListRenderItemInfo<number>) => (
      <ZoomableImageCanvas
        atBottomBoundary={atBottomBoundary}
        atTopBoundary={atTopBoundary}
        backlitGlowEnabled={backlitSlideGlow}
        compositionGrid={opticalState.compositionGrid}
        eyedropperEnabled={false}
        eyedropperReadout={null}
        fitMode={fitMode}
        onLoupeSampleUV={undefined}
        xRayConfig={xRayConfig}
        height={pageHeight}
        heroPlaceholderUri={id === imageId ? (heroOriginRect?.thumbnailUri ?? null) : null}
        image={itemsById.get(id)}
        isActive={index === clampedActiveIndex}
        isPinchingShared={isPinchingShared}
        isVerticalFlow
        isZoomedShared={isZoomedShared}
        mirrorX={opticalState.mirrorX}
        onDoubleTapFavorite={handleDoubleTapFavorite}
        onFirstFramePainted={id === imageId ? handleEntryFirstFramePainted : undefined}
        onLongPress={handleImageLongPress}
        onPinchStateChange={handlePinchStateChange}
        onSingleTap={handleSingleTap}
        onZoomStateChange={handleZoomStateChange}
        space={context.space}
        spiralOrientation={opticalState.spiralOrientation}
        tapEdgeToPage={false}
        valueCheckMode={opticalState.valueCheckMode}
        width={pageSize}
      />
    ),
    [
      atBottomBoundary,
      atTopBoundary,
      backlitSlideGlow,
      clampedActiveIndex,
      context.space,
      eyedropperEnabled,
      eyedropperReadoutMemo,
      fitMode,
      sampleAtNormalizedStable,
      handleDoubleTapFavorite,
      handleEntryFirstFramePainted,
      handleImageLongPress,
      handlePinchStateChange,
      handleSingleTap,
      handleZoomStateChange,
      heroOriginRect?.thumbnailUri,
      imageId,
      isPinchingShared,
      isZoomedShared,
      itemsById,
      opticalState.compositionGrid,
      opticalState.mirrorX,
      opticalState.spiralOrientation,
      opticalState.valueCheckMode,
      pageHeight,
      pageSize,
      tapEdgeToPage,
      xRayConfig,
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
    setIsOrderReversed((prev) => !prev);
    void Haptics.selectionAsync().catch(() => {});
    showToast('已切换浏览顺序');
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
        horizontalPagerRef.current?.scrollToIndex(nextIndex, false);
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
      // Soft delete already propagates via emitAssetDeleted without invalidating every mounted list's refreshToken.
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
            emitAssetRestored(context.space, target.id);
            if (isMountedRef.current) {
              const restoredIdx = restoreDeletedItem(
                target,
                deletedIndex >= 0 ? deletedIndex : activeIndexRef.current,
              );
              requestAnimationFrame(() => {
                if (isMountedRef.current) {
                  jumpToImageIndex(restoredIdx, false);
                }
              });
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
      backlitSlideGlow: boolean;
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
          horizontalPagerRef.current?.scrollToIndex(anchor, false);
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

  const toggleBacklitSlideGlow = useCallback(
    (next: boolean) => {
      setBacklitSlideGlow(next);
      persistPreferences({ backlitSlideGlow: next });
    },
    [persistPreferences],
  );

  const preExhibitionLandscapeRef = useRef(false);

  const handleStartExhibition = useCallback(() => {
    preExhibitionLandscapeRef.current = effectiveLandscapeRef.current;
    setControlsVisible(false);
    setReaderSettingsVisible(false);
    setCurationSheetVisible(false);
    setOpticalToolbarVisible(false);
    setMuseumFrameVisible(false);
    setOpticalState((prev) => (prev.referenceLocked ? { ...prev, referenceLocked: false } : prev));
    if (orderedIdsRef.current.length > 0) {
      ensureRangeLoaded(0, Math.min(orderedIdsRef.current.length - 1, 120));
    }
    setExhibitionVisible(true);
  }, [ensureRangeLoaded]);

  const handleRestoreOrientationAfterExhibition = useCallback(() => {
    const targetLock = preExhibitionLandscapeRef.current
      ? ScreenOrientation.OrientationLock.LANDSCAPE
      : ScreenOrientation.OrientationLock.PORTRAIT_UP;
    void ScreenOrientation.lockAsync(targetLock).catch(() => undefined);
  }, []);

  const exhibitionImages = useMemo(() => {
    if (!exhibitionVisible) {
      return [] as ImageListItem[];
    }
    const list: ImageListItem[] = [];
    for (const id of orderedIds) {
      const item = itemsById.get(id);
      if (item && item.mediaType !== 'video') {
        list.push(item);
      }
    }
    return list;
  }, [exhibitionVisible, itemsById, orderedIds]);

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

  const handleDismissDragStart = useCallback(
    (shouldHideHeroTile = true) => {
      setControlsVisible(false);
      setReaderSettingsVisible(false);
      setCurationSheetVisible(false);
      setShowImmersiveHint(false);
      if (!canFlyBackToHero || activeImageIdRef.current == null) {
        return;
      }
      const targetId = activeImageIdRef.current;
      if (shouldHideHeroTile) {
        setGalleryHeroHiddenAsset(heroScopeKey, targetId, context.space);
      } else {
        clearGalleryHeroHiddenAsset(heroScopeKey, context.space);
      }
      void refreshGalleryHeroReturnTargetFast(heroScopeKey, targetId, context.space).then((fresh) => {
        if (fresh && activeImageIdRef.current === targetId) {
          cachedReturnRect.value = toShellLocalRect(fresh);
        }
      });
    },
    [cachedReturnRect, canFlyBackToHero, context.space, heroScopeKey, toShellLocalRect],
  );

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

  const handleEntryHeroArrived = useCallback(() => {
    setEntryHeroArrived(true);
  }, []);

  const handleEntryHeroComplete = useCallback(() => {
    setEntryHeroArrived(true);
    setEntryHeroComplete(true);
  }, []);

  const verticalExtraData = useMemo(
    () => ({ itemsById, clampedActiveIndex, fitMode, opticalState }),
    [clampedActiveIndex, fitMode, itemsById, opticalState],
  );

  const keyExtractor = useCallback((id: number) => String(id), []);

  const effectiveScrollIndex = overrideScrollIndex ?? initialIndex;
  const safeInitialScrollIndex =
    orderedIds.length > 0
      ? Math.max(0, Math.min(effectiveScrollIndex, orderedIds.length - 1))
      : 0;

  return (
    <View collapsable={false} onLayout={handleShellLayout} ref={shellViewRef} style={styles.shell}>
      {isFocused ? (
        <ExpoStatusBar
          animated
          hidden={effectiveLandscape || (Platform.OS !== 'android' && !controlsVisible)}
          style="light"
          translucent
        />
      ) : null}

      {/* Layer 1: GPU-safe Museum Darkroom Ambient Backdrop (fades in with Hero lift & out on dismiss) */}
      <ViewerAmbientBackdrop
        dismissProgress={dismissProgress}
        entryProgress={heroEntryProgressSV}
        fallbackDominantHex={
          activeImageId === imageId && !hasSwitchedAssetRef.current
            ? (heroOriginRect?.dominantHex ?? null)
            : null
        }
        image={activeImage}
      />

      {/* Layer 2: Entry Hero Overlay (smoothly scales from gallery card, waits for canvas first frame before fading) */}
      {hasEntryHero && heroOriginRect ? (
        <SharedAssetHeroOverlay
          entryProgressSV={heroEntryProgressSV}
          imageHeight={activeImage?.height ?? heroOriginRect.assetHeight}
          imageWidth={activeImage?.width ?? heroOriginRect.assetWidth}
          onAnimationComplete={handleEntryHeroComplete}
          onFlightArrived={handleEntryHeroArrived}
          originOffsetX={shellMetrics.originX}
          originOffsetY={shellMetrics.originY}
          originRect={heroOriginRect}
          space={context.space}
          targetHeight={pageHeight}
          targetWidth={pageSize}
          underlyingReady={entryFirstFramePainted && activeImageId === imageId}
          uri={heroOriginRect.thumbnailUri}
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
        heroHiddenAssetIdSV={heroHiddenAssetIdSV}
        isLoupeActiveShared={isLoupeActiveShared}
        isPinchingShared={isPinchingShared}
        isReferenceLocked={opticalState.referenceLocked}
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
          style={[styles.pagerContainer, !entryHeroArrived && styles.stageHiddenDuringHero]}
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
          ) : !hasCompletedInitialLoad && orderedIds.length === 0 ? (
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
            <ViewerHorizontalPager
              activeIndex={clampedActiveIndex}
              atLeftBoundary={atLeftBoundary}
              atRightBoundary={atRightBoundary}
              deferNeighbors={!entryHeroArrived && !entryFirstFramePainted}
              enabled={!opticalState.referenceLocked}
              isLoupeActiveShared={isLoupeActiveShared}
              isPinchingShared={isPinchingShared}
              isRtl={readerMode === 'horizontal-rtl'}
              onActiveIndexChange={handleHorizontalActiveIndexChange}
              orderedIds={orderedIds}
              pageHeight={pageHeight}
              pageWidth={pageSize}
              ref={horizontalPagerRef}
              renderPage={renderHorizontalPage}
            />
          )}
        </View>
      </ViewerDismissGestureLayer>

      {/* Layer 4: Full-Immersion HUD Overlay (deferred until Hero flight finishes to keep entry 60fps) */}
      {entryHeroArrived ? (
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
        loupeActive={isLoupeActive}
        onBack={handleRequestDismiss}
        onBottomBarHeightChange={setMeasuredBottomBarHeight}
        onFilmstripVisibleRangeChange={handleFilmstripVisibleRangeChange}
        onJumpToIndex={jumpToImageIndex}
        onOpenMoreActions={(img) => {
          void Haptics.selectionAsync().catch(() => {});
          setActionImage(img);
        }}
        onSendToAi={handleSendToAiSafe}
        onToggleFavorite={handleHudToggleFavorite}
        onToggleOpticalInspector={() => {
          setReaderSettingsVisible(false);
          setCurationSheetVisible(false);
          setMuseumFrameVisible(false);
          setOpticalToolbarVisible((v) => !v);
        }}
        opticalInspectorActive={
          opticalToolbarVisible ||
          hasActiveOpticalTools(opticalState) ||
          xRayConfig.mode !== 'off' ||
          eyedropperEnabled ||
          histogramVisible
        }
        opticalToolsLatched={
          !opticalToolbarVisible &&
          (hasActiveOpticalTools(opticalState) ||
            xRayConfig.mode !== 'off' ||
            eyedropperEnabled ||
            histogramVisible)
        }
        referenceLocked={opticalState.referenceLocked}
        onToggleMuseumFrame={() => {
          setReaderSettingsVisible(false);
          setCurationSheetVisible(false);
          setOpticalToolbarVisible(false);
          setOpticalState((prev) => (prev.referenceLocked ? { ...prev, referenceLocked: false } : prev));
          setMuseumFrameVisible((v) => !v);
        }}
        museumFrameVisible={museumFrameVisible}
        onStartExhibition={handleStartExhibition}
        onToggleOrientation={toggleOrientation}
        onToggleSettings={handleToggleSettings}
        orderedIds={orderedIds}
        readerSettingsVisible={readerSettingsVisible}
        reducedMotion={reducedMotion}
        sessionLabel={sessionLabel}
        sessionMode={sessionMode}
        showFilmstrip={showFilmstrip}
        showImmersiveHint={showImmersiveHint}
        space={context.space}
        tapEdgeToPage={tapEdgeToPage}
      />
      ) : null}

      {/* Layer 4b: Darkroom Optical Inspector Toolbar & Reference Focus Lock Unlock Pill */}
      <LazyMountedOverlay
        visible={
          opticalToolbarVisible &&
          !curationSheetVisible &&
          !readerSettingsVisible &&
          !museumFrameVisible &&
          !comparePair
        }
      >
        <DarkroomOpticalToolbar
          bottomOffset={
            controlsVisible
              ? insets.bottom + (showFilmstrip ? 148 : 88)
              : Math.max(insets.bottom + spacing[4], spacing[6])
          }
          eyedropperEnabled={eyedropperEnabled}
          eyedropperSample={eyedropper.currentSample}
          histogram={eyedropper.histogram}
          histogramVisible={histogramVisible}
          isVerticalContinuous={isVerticalContinuous}
          onChangeGrid={(mode: CompositionGridMode) =>
            setOpticalState((prev) => ({ ...prev, compositionGrid: mode }))
          }
          onChangeXRayConfig={(patch) =>
            setXRayConfig((prev) => ({ ...prev, ...patch }))
          }
          onCopyPinnedSwatches={() => {
            const hexes = eyedropper.pinnedSwatches.map((s) => s.hex).join(', ');
            if (hexes) {
              void Clipboard.setStringAsync(hexes).catch(() => undefined);
              showToast(`已复制 ${eyedropper.pinnedSwatches.length} 枚色板`);
            }
          }}
          onCycleSpiralOrientation={() =>
            setOpticalState((prev) => ({
              ...prev,
              spiralOrientation: cycleSpiralOrientation(prev.spiralOrientation),
            }))
          }
          onCycleValueCheck={() =>
            setOpticalState((prev) => ({
              ...prev,
              valueCheckMode: cycleValueCheckMode(prev.valueCheckMode),
            }))
          }
          onEnableReferenceLock={() => {
            setControlsVisible(false);
            setOpticalToolbarVisible(false);
            setReaderSettingsVisible(false);
            setCurationSheetVisible(false);
            setOpticalState((prev) => ({ ...prev, referenceLocked: true }));
            showToast('已开启临摹专注锁（屏幕常亮 · 长按右上角解锁）');
          }}
          onPinEyedropperSwatch={() => {
            eyedropper.pinCurrentSwatch();
            if (eyedropper.currentSample) {
              showToast(`已采集 ${eyedropper.currentSample.hex}`);
            }
          }}
          onRemovePinnedSwatch={eyedropper.removePinnedSwatch}
          onResetAll={() => {
            setOpticalState(DEFAULT_DARKROOM_OPTICAL_STATE);
            setXRayConfig(DEFAULT_OPTICAL_XRAY_CONFIG);
            setEyedropperEnabled(false);
            setHistogramVisible(false);
            eyedropper.clearPinnedSwatches();
          }}
          onToggleEyedropper={() => setEyedropperEnabled((v) => !v)}
          onToggleHistogram={() => setHistogramVisible((v) => !v)}
          onToggleMirrorX={() =>
            setOpticalState((prev) => ({ ...prev, mirrorX: !prev.mirrorX }))
          }
          pinnedSwatches={eyedropper.pinnedSwatches}
          state={opticalState}
          xRayConfig={xRayConfig}
          visible={
            opticalToolbarVisible &&
            !curationSheetVisible &&
            !readerSettingsVisible &&
            !museumFrameVisible &&
            !comparePair
          }
        />
      </LazyMountedOverlay>

      <LazyMountedOverlay visible={opticalState.referenceLocked}>
        <ReferenceLockPill
          onUnlock={() => {
            setOpticalState((prev) => ({ ...prev, referenceLocked: false }));
            showToast('已解除临摹专注锁');
          }}
          visible={opticalState.referenceLocked}
        />
      </LazyMountedOverlay>

      {/* Layer 5: Swipe-Up Deep Curation Sheet (5-color palette + space-isolated similar strip) */}
      <LazyMountedOverlay visible={curationSheetVisible}>
        <ViewerCurationSheet
          effectiveLandscape={effectiveLandscape}
          image={activeImage}
          isRouteFocused={isFocused}
          isSavingToAlbum={isSavingToAlbum}
          onClose={handleCloseCurationSheet}
          onCompareImages={(imageA, imageB) => setComparePair({ a: imageA, b: imageB })}
          onExploreColorInGallery={handleExploreColorSafe}
          onExploreRecipeInGallery={handleExploreRecipeSafe}
          onExploreSimilarInGallery={handleExploreSimilarSafe}
          onOpenDetail={handleOpenDetailSafe}
          onOpenGroup={handleOpenGroupSafe}
          onOpenIp={handleOpenIpSafe}
          onOpenSimilarSession={handleOpenSimilarSession}
          onOpenSourceVideo={handleOpenSourceVideoSafe}
          onOpenTag={handleOpenTagSafe}
          onSaveToAlbum={handleSaveToAlbum}
          onSendToAi={handleSendToAiSafe}
          onToast={showToast}
          space={context.space}
          visible={curationSheetVisible}
        />
      </LazyMountedOverlay>

      {/* Layer 5b: Physical Optical Museum Frame & Archival Placard */}
      <LazyMountedOverlay visible={museumFrameVisible}>
        <ViewerMuseumFrameOverlay
          image={activeImage}
          onClose={() => setMuseumFrameVisible(false)}
          onExploreColor={handleExploreColorSafe}
          onToast={showToast}
          space={context.space}
          visible={museumFrameVisible}
        />
      </LazyMountedOverlay>

      {/* Layer 5c: Dual-Image Lightbox Cull & Align Studio */}
      <LazyMountedOverlay visible={Boolean(comparePair)}>
        <LightboxCompareModal
          candidates={comparePair?.candidates}
          imageA={comparePair?.a ?? null}
          imageB={comparePair?.b ?? null}
          onClose={() => setComparePair(null)}
          onMutated={onRefreshed}
          onToast={showToast}
          space={context.space}
          visible={Boolean(comparePair)}
        />
      </LazyMountedOverlay>

      {/* Layer 5d: Ambient Exhibition Mode (Desktop Electronic Art Frame) */}
      <LazyMountedOverlay visible={exhibitionVisible}>
        <AmbientExhibitionModal
          images={exhibitionImages}
          initialImageId={activeImageId}
          onClose={() => setExhibitionVisible(false)}
          onRestoreOrientation={handleRestoreOrientationAfterExhibition}
          restoreStatusBarOnClose={false}
          space={context.space}
          title={sessionLabel}
          visible={exhibitionVisible}
        />
      </LazyMountedOverlay>

      {/* Layer 6: Compact Floating Darkroom Settings Card */}
      <LazyMountedOverlay visible={readerSettingsVisible}>
        <ViewerSettingsSheet
          backlitSlideGlow={backlitSlideGlow}
          canReverseOrder={orderedIds.length > 1}
          canStartExhibition={orderedIds.length > 0}
          effectiveLandscape={effectiveLandscape}
          fitMode={fitMode}
          isOrderReversed={isOrderReversed}
          onChangeFitMode={updateFitMode}
          onChangeOrientation={handleChangeOrientationFromSettings}
          onChangeReaderMode={updateReaderMode}
          onClose={handleCloseSettings}
          onReverseOrder={handleReverseOrder}
          onStartExhibition={handleStartExhibition}
          onToggleBacklitSlideGlow={toggleBacklitSlideGlow}
          onToggleFilmstrip={toggleFilmstrip}
          onToggleTapEdgeToPage={toggleTapEdgeToPage}
          readerMode={readerMode}
          showFilmstrip={showFilmstrip}
          tapEdgeToPage={tapEdgeToPage}
          visible={readerSettingsVisible}
        />
      </LazyMountedOverlay>

      {/* Layer 7: Compact Bottom-Right Anchored Darkroom Action Popover */}
      <LazyMountedOverlay visible={Boolean(actionImage)}>
        <ViewerActionPopover
          canDelete={!isViewingDeletedOnly}
          canLightboxCompare={Boolean(actionImage && orderedIds.length >= 2 && actionImage.mediaType !== 'video')}
          canSendToAi={Boolean(handleSendToAiSafe)}
          isDeletingImage={isDeletingImage}
          isSavingToAlbum={isSavingToAlbum}
          measuredBottomBarHeight={measuredBottomBarHeight}
          onClose={() => setActionImage(null)}
          onOpenCurationSheet={() => {
            if (!isMountedRef.current) return;
            handleOpenCurationSheet();
          }}
          onOpenWallpaperStudio={
            actionImage && actionImage.mediaType !== 'video'
              ? () => {
                  if (!isMountedRef.current || !actionImage) return;
                  const target = itemsByIdRef.current.get(actionImage.id) ?? actionImage;
                  setWallpaperImage(target);
                }
              : undefined
          }
          onOpenDetail={() => {
            if (!isMountedRef.current || !actionImage) return;
            handleOpenDetailSafe(actionImage.id);
          }}
          onOpenLightboxCompare={() => {
            if (!isMountedRef.current || !actionImage) return;
            const loadedPhotos = orderedIds
              .map((id) => itemsByIdRef.current.get(id))
              .filter(
                (item): item is ImageListItem =>
                  item != null && item.mediaType !== 'video',
              );
            const current = itemsByIdRef.current.get(actionImage.id) ?? actionImage;
            const curIdx = loadedPhotos.findIndex((p) => p.id === current.id);
            const partner =
              curIdx >= 0
                ? (loadedPhotos[curIdx + 1] ?? loadedPhotos[curIdx - 1])
                : loadedPhotos.find((p) => p.id !== current.id);
            if (!partner) {
              showToast('当前至少需要 2 张静态图片才可进入灯箱对比');
              return;
            }
            setComparePair({ a: current, b: partner, candidates: loadedPhotos });
          }}
          onRequestDelete={() => {
            if (!isMountedRef.current || !actionImage) return;
            const target = itemsByIdRef.current.get(actionImage.id) ?? actionImage;
            setPendingDeleteImage(target);
          }}
          onSaveToAlbum={() => {
            if (!isMountedRef.current || !actionImage) return;
            const target = itemsByIdRef.current.get(actionImage.id) ?? actionImage;
            void handleSaveToAlbum(target);
          }}
          onSendToAi={
            handleSendToAiSafe
              ? () => {
                  if (!isMountedRef.current || !actionImage) return;
                  const target = itemsByIdRef.current.get(actionImage.id) ?? actionImage;
                  handleSendToAiSafe(target);
                }
              : undefined
          }
          visible={Boolean(actionImage)}
        />
      </LazyMountedOverlay>

      <LazyMountedOverlay visible={Boolean(wallpaperImage)}>
        <WallpaperStudioModal
          image={wallpaperImage}
          onClose={() => setWallpaperImage(null)}
          onToast={showToast}
          space={context.space}
          visible={Boolean(wallpaperImage)}
        />
      </LazyMountedOverlay>

      <LazyMountedOverlay visible={Boolean(pendingDeleteImage)}>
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
          tone="dark"
          visible={Boolean(pendingDeleteImage)}
        />
      </LazyMountedOverlay>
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
    fontFamily: typography.family.base,
    fontWeight: '600',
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
