import { Ionicons } from '@expo/vector-icons';
import * as Brightness from 'expo-brightness';
import * as Haptics from 'expo-haptics';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { LinearGradient } from 'expo-linear-gradient';
import * as ScreenOrientation from 'expo-screen-orientation';
import { StatusBar as ExpoStatusBar } from 'expo-status-bar';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Platform,
  Pressable,
  ScrollView,
  StatusBar as RNStatusBar,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Easing,
  FadeIn,
  FadeInDown,
  FadeOut,
  FadeOutDown,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, Pattern, Rect } from 'react-native-svg';

import type { ImageListItem, PixorySpace } from '../../database';
import { colors, radius, spacing, typography } from '../../design/tokens';
import {
  DEFAULT_EXHIBITION_PREFERENCES,
  loadImageViewerPreferences,
  saveImageViewerPreferences,
  type ExhibitionCaptionMode,
  type ExhibitionFinish,
  type ExhibitionIntervalSec,
  type ExhibitionOrderMode,
  type ExhibitionPreferences,
  type ExhibitionSceneMode,
  type ExhibitionScopeMode,
} from '../../services/mediaExperiencePreferences';
import {
  buildExhibitionPlaylist,
  computeBurnInOffset,
  computeExhibitionFrameBox,
  computeMinimalClockLayout,
  EXHIBITION_FINISH_ORDER,
  EXHIBITION_FINISH_SPECS,
  EXHIBITION_INTERVAL_OPTIONS,
  EXHIBITION_SCENE_ORDER,
  EXHIBITION_SCENE_SPECS,
  resolveExhibitionCrossfadeMs,
  resolveExhibitionPreloadFailsafeMs,
} from '../../utils/exhibitionPlaylist';
import { formatImageAssetCode } from '../../utils/imageAssetCode';
import { InWindowModal } from '../InWindowModal';
import { PersonalStealthCurtain } from '../PersonalStealthCurtain';
import { useRouteFocus } from '../RootOverlayPortal';
import { SecureImage } from '../SecureImage';
import { BacklitSlideGlow } from './BacklitSlideGlow';
import { KomorebiLightingOverlay } from './KomorebiLightingOverlay';

const EXHIBITION_KEEP_AWAKE_TAG = 'pixory-ambient-exhibition';
const HUD_AUTO_HIDE_MS = 4500;
const ENTRY_WHISPER_MS = 1800;
const DESK_SOFT_BRIGHTNESS = 0.34;

export interface AmbientExhibitionModalProps {
  visible: boolean;
  title?: string;
  images: readonly ImageListItem[];
  initialImageId?: number | null;
  space: PixorySpace;
  isLoading?: boolean;
  /** Restore Android/iOS status bar visibility on close. Pass false when parent (e.g. ImageViewerScreen) owns StatusBar. */
  restoreStatusBarOnClose?: boolean;
  /** Optional hook to restore parent screen's orientation lock after exhibition closes. */
  onRestoreOrientation?: () => void;
  onClose: () => void;
}

const MatPaperGrain = memo(function MatPaperGrain({
  color,
  opacity,
}: {
  color: string;
  opacity: number;
}) {
  if (opacity <= 0) {
    return null;
  }
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg height="100%" width="100%">
        <Defs>
          <Pattern height="16" id="exhibitionGrain" patternUnits="userSpaceOnUse" width="16">
            <Rect fill={color} fillOpacity={opacity} height="1" width="1" x="2" y="3" />
            <Rect fill={color} fillOpacity={opacity * 0.7} height="1" width="1" x="8" y="6" />
            <Rect fill={color} fillOpacity={opacity} height="1" width="1" x="14" y="2" />
            <Rect fill={color} fillOpacity={opacity * 0.65} height="1" width="1" x="5" y="11" />
            <Rect fill={color} fillOpacity={opacity * 0.85} height="1" width="1" x="12" y="10" />
            <Rect fill={color} fillOpacity={opacity * 0.75} height="1" width="1" x="1" y="14" />
          </Pattern>
        </Defs>
        <Rect fill="url(#exhibitionGrain)" height="100%" width="100%" />
      </Svg>
    </View>
  );
});

function formatClockHHMM(date: Date): string {
  const h = String(date.getHours()).padStart(2, '0');
  const m = String(date.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

const WEEKDAY_LABELS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const;

function formatMinimalClockDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const wd = WEEKDAY_LABELS[date.getDay()] ?? 'MON';
  return `${date.getFullYear()}.${month}.${day} · ${wd}`;
}

interface ExhibitionSlotProps {
  image: ImageListItem | null;
  space: PixorySpace;
  viewportWidth: number;
  viewportHeight: number;
  finish: ExhibitionFinish;
  onImageLoaded?: (imageId: number) => void;
}

const ExhibitionArtworkPlate = memo(function ExhibitionArtworkPlate({
  image,
  space,
  viewportWidth,
  viewportHeight,
  finish,
  onImageLoaded,
}: ExhibitionSlotProps) {
  const spec = EXHIBITION_FINISH_SPECS[finish];
  const frameBox = useMemo(
    () =>
      computeExhibitionFrameBox(
        viewportWidth,
        viewportHeight,
        image?.width,
        image?.height,
        spec.hasMat,
      ),
    [image?.height, image?.width, spec.hasMat, viewportHeight, viewportWidth],
  );

  if (!image) {
    return null;
  }

  const uri = image.originalFileUri?.trim() || image.thumbnailFileUri?.trim() || '';
  const thumbUri = image.thumbnailFileUri?.trim() || undefined;

  return (
    <View
      pointerEvents="none"
      style={[
        styles.plateStage,
        { transform: [{ translateY: frameBox.opticalOffsetY }] },
      ]}
    >
      {spec.useBacklitGlow ? (
        <View style={{ height: frameBox.height, position: 'relative', width: frameBox.width }}>
          <BacklitSlideGlow
            dominantHex={image.dominantHex}
            height={frameBox.height}
            width={frameBox.width}
          />
          <SecureImage
            allowDownscaling
            contentFit="contain"
            onLoad={() => onImageLoaded?.(image.id)}
            placeholder={thumbUri ? { uri: thumbUri } : undefined}
            priority="high"
            recyclingKey={`exhibition-${image.id}`}
            space={space}
            style={{ height: frameBox.height, width: frameBox.width }}
            uri={uri}
          />
        </View>
      ) : (
        <View
          style={[
            styles.matAperture,
            {
              borderBottomColor: spec.bevelBottomRight,
              borderLeftColor: spec.bevelTopLeft,
              borderRightColor: spec.bevelBottomRight,
              borderTopColor: spec.bevelTopLeft,
              height: frameBox.height + 2,
              width: frameBox.width + 2,
            },
          ]}
        >
          <SecureImage
            allowDownscaling
            contentFit="cover"
            onLoad={() => onImageLoaded?.(image.id)}
            placeholder={thumbUri ? { uri: thumbUri } : undefined}
            priority="high"
            recyclingKey={`exhibition-${image.id}`}
            space={space}
            style={{ height: frameBox.height, width: frameBox.width }}
            uri={uri}
          />
        </View>
      )}
    </View>
  );
});

/**
 * Ambient Exhibition Mode (Desktop Art Frame):
 * - 100% UI dissolution after entry whisper; tap anywhere to summon quiet matte control dock.
 * - Dual-slot 12s crossfade (with hidden-slot preloading, 2-image immediate reuse, rapid-swipe
 *   index latching, and hydration-safe slide preservation so transitions never flash or stall).
 * - 4 curated museum finishes: 12% Pure White Mat, 12% Warm Cotton Paper, #050505 Backlit Slide
 *   Darkroom, and 12% Obsidian Mat; auto-adapts seamlessly across portrait and landscape.
 * - KeepAwake + unlocked orientation + Android-safe adaptive brightness restore + OLED pixel shift.
 * - Personal space safety: auto-exits immediately if the app moves to background/inactive.
 */
export const AmbientExhibitionModal = memo(function AmbientExhibitionModal({
  visible,
  title,
  images,
  initialImageId = null,
  space,
  isLoading = false,
  restoreStatusBarOnClose = true,
  onRestoreOrientation,
  onClose,
}: AmbientExhibitionModalProps) {
  const { width: viewportWidth, height: viewportHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const isRouteFocused = useRouteFocus();

  const [prefs, setPrefs] = useState<ExhibitionPreferences>(DEFAULT_EXHIBITION_PREFERENCES);
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const [currentHour, setCurrentHour] = useState(() => new Date().getHours());
  const [clockDateText, setClockDateText] = useState(() => formatMinimalClockDate(new Date()));
  const [shuffleSeed, setShuffleSeed] = useState(() => Date.now() & 0xfffffff);
  const [paused, setPaused] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(false);
  const [entryWhisperVisible, setEntryWhisperVisible] = useState(false);
  const [softBrightnessEnabled, setSoftBrightnessEnabled] = useState(false);
  const [clockText, setClockText] = useState(() => formatClockHHMM(new Date()));

  // Dual-slot crossfade state
  const [activeSlot, setActiveSlot] = useState<0 | 1>(0);
  const [slotImages, setSlotImages] = useState<[ImageListItem | null, ImageListItem | null]>([
    null,
    null,
  ]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [stepCount, setStepCount] = useState(0);

  const slotAOpacity = useSharedValue(1);
  const slotBOpacity = useSharedValue(0);
  const slotAScale = useSharedValue(1);
  const slotBScale = useSharedValue(1);

  const activeSlotRef = useRef<0 | 1>(0);
  activeSlotRef.current = activeSlot;
  const slotImagesRef = useRef<[ImageListItem | null, ImageListItem | null]>([null, null]);
  slotImagesRef.current = slotImages;
  const currentIndexRef = useRef(0);
  currentIndexRef.current = currentIndex;
  // Tracks the latest requested index immediately (even before async crossfade commits) so rapid swipes advance smoothly.
  const requestedIndexRef = useRef(0);
  const displayedImageIdRef = useRef<number | null>(null);
  const playlistModeKeyRef = useRef<string>('');
  const sessionTokenRef = useRef(0);
  const isOpenRef = useRef(false);
  isOpenRef.current = visible;
  const brightnessAppliedRef = useRef(false);

  const pendingTransitionTargetRef = useRef<{
    slot: 0 | 1;
    imageId: number;
    nextIndex: number;
    fast: boolean;
  } | null>(null);
  const preloadFailsafeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hudHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const whisperTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const originalBrightnessRef = useRef<number | null>(null);
  const onRestoreOrientationRef = useRef(onRestoreOrientation);
  onRestoreOrientationRef.current = onRestoreOrientation;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const restoreStatusBarRef = useRef(restoreStatusBarOnClose);
  restoreStatusBarRef.current = restoreStatusBarOnClose;

  const activeSceneMode: ExhibitionSceneMode = prefs.sceneMode ?? 'komorebi-sun';
  const isMinimalClock = activeSceneMode === 'minimal-clock';
  const isMinimalClockRef = useRef(isMinimalClock);
  isMinimalClockRef.current = isMinimalClock;
  const isDarkMinimalClock = prefs.finish === 'darkroom-backlit' || prefs.finish === 'obsidian-mat';

  const playlist = useMemo(
    () =>
      buildExhibitionPlaylist(images, {
        scopeMode: prefs.scopeMode,
        orderMode: prefs.orderMode,
        initialImageId,
        shuffleSeed,
        timeAwareHour:
          prefs.timeAwareOrder !== false && prefs.orderMode === 'curated'
            ? currentHour
            : null,
      }),
    [currentHour, images, initialImageId, prefs.orderMode, prefs.scopeMode, prefs.timeAwareOrder, shuffleSeed],
  );

  const spec = EXHIBITION_FINISH_SPECS[prefs.finish];
  const activeImage = playlist.items[currentIndex] ?? null;

  const patchPrefs = useCallback(
    (patch: Partial<ExhibitionPreferences>) => {
      setPrefs((prev) => {
        const next = { ...prev, ...patch };
        if (space !== 'personal') {
          void saveImageViewerPreferences({ exhibition: next }).catch(() => undefined);
        }
        return next;
      });
    },
    [space],
  );

  const restoreBrightnessSafely = useCallback(async () => {
    if (!brightnessAppliedRef.current) {
      originalBrightnessRef.current = null;
      return;
    }
    brightnessAppliedRef.current = false;
    const saved = originalBrightnessRef.current;
    originalBrightnessRef.current = null;
    try {
      if (Platform.OS === 'android') {
        // Resets Activity override back to Android system/adaptive brightness cleanly
        await Brightness.restoreSystemBrightnessAsync();
      } else if (saved != null) {
        await Brightness.setBrightnessAsync(saved);
      }
    } catch {
      // Graceful fallback on restricted devices
    }
  }, []);

  // Load persisted exhibition preferences on open
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    void loadImageViewerPreferences()
      .then((loaded) => {
        if (!cancelled && loaded.exhibition) {
          setPrefs({ ...DEFAULT_EXHIBITION_PREFERENCES, ...loaded.exhibition });
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [visible]);

  // KeepAwake + Free Orientation + Brightness & StatusBar restore lifecycle
  useEffect(() => {
    if (!visible) {
      return;
    }
    sessionTokenRef.current += 1;
    displayedImageIdRef.current = null;
    playlistModeKeyRef.current = '';
    setPaused(false);
    setControlsVisible(false);
    setSoftBrightnessEnabled(false);
    setEntryWhisperVisible(true);

    void activateKeepAwakeAsync(EXHIBITION_KEEP_AWAKE_TAG).catch(() => undefined);
    void ScreenOrientation.unlockAsync().catch(() => undefined);

    if (whisperTimerRef.current) clearTimeout(whisperTimerRef.current);
    whisperTimerRef.current = setTimeout(() => {
      setEntryWhisperVisible(false);
    }, ENTRY_WHISPER_MS);

    return () => {
      sessionTokenRef.current += 1;
      if (whisperTimerRef.current) {
        clearTimeout(whisperTimerRef.current);
        whisperTimerRef.current = null;
      }
      if (hudHideTimerRef.current) {
        clearTimeout(hudHideTimerRef.current);
        hudHideTimerRef.current = null;
      }
      if (preloadFailsafeTimerRef.current) {
        clearTimeout(preloadFailsafeTimerRef.current);
        preloadFailsafeTimerRef.current = null;
      }
      void deactivateKeepAwake(EXHIBITION_KEEP_AWAKE_TAG);
      void restoreBrightnessSafely();
      if (restoreStatusBarRef.current) {
        RNStatusBar.setHidden(false, 'fade');
      }
      if (onRestoreOrientationRef.current) {
        onRestoreOrientationRef.current();
      } else {
        void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(
          () => undefined,
        );
      }
    };
  }, [restoreBrightnessSafely, visible]);

  // AppState lifecycle: personal space auto-closes; normal space pauses shader & releases KeepAwake in background
  useEffect(() => {
    if (!visible) {
      return;
    }
    const sub = AppState.addEventListener('change', (nextState) => {
      const active = nextState === 'active';
      setAppActive(active);
      if (!active) {
        if (space === 'personal') {
          onCloseRef.current();
        } else {
          void deactivateKeepAwake(EXHIBITION_KEEP_AWAKE_TAG);
          void restoreBrightnessSafely();
        }
      } else if (space !== 'personal') {
        void activateKeepAwakeAsync(EXHIBITION_KEEP_AWAKE_TAG).catch(() => undefined);
      }
    });
    return () => {
      sub.remove();
    };
  }, [restoreBrightnessSafely, space, visible]);

  // Clock updater (active for minimal-clock scene or clock micro-caption)
  useEffect(() => {
    if (!visible || (prefs.captionMode !== 'clock' && !isMinimalClock)) {
      return;
    }
    const syncNow = () => {
      const now = new Date();
      setClockText(formatClockHHMM(now));
      setClockDateText(formatMinimalClockDate(now));
      setCurrentHour(now.getHours());
    };
    syncNow();
    const timer = setInterval(syncNow, 10_000);
    return () => clearInterval(timer);
  }, [isMinimalClock, prefs.captionMode, visible]);

  // Initialize slot A when exhibition opens or mode changes; preserve active artwork across async hydration
  useEffect(() => {
    if (!visible) return;
    if (playlist.items.length === 0) {
      displayedImageIdRef.current = null;
      requestedIndexRef.current = 0;
      setSlotImages([null, null]);
      setCurrentIndex(0);
      return;
    }

    const modeKey = `${prefs.scopeMode}:${prefs.orderMode}:${shuffleSeed}`;
    const prevDisplayedId = displayedImageIdRef.current;

    // If playlist simply hydrated additional items while keeping the same mode, keep current plate untouched
    if (prevDisplayedId != null && playlistModeKeyRef.current === modeKey) {
      const preservedIdx = playlist.items.findIndex((item) => item.id === prevDisplayedId);
      if (preservedIdx >= 0) {
        if (preservedIdx !== currentIndexRef.current) {
          setCurrentIndex(preservedIdx);
          requestedIndexRef.current = preservedIdx;
        }
        return;
      }
    }

    playlistModeKeyRef.current = modeKey;
    const startIdx = Math.max(0, Math.min(playlist.items.length - 1, playlist.initialIndex));
    const startImg = playlist.items[startIdx];
    pendingTransitionTargetRef.current = null;
    if (preloadFailsafeTimerRef.current) {
      clearTimeout(preloadFailsafeTimerRef.current);
      preloadFailsafeTimerRef.current = null;
    }
    cancelAnimation(slotAOpacity);
    cancelAnimation(slotBOpacity);
    cancelAnimation(slotAScale);
    cancelAnimation(slotBScale);
    slotAOpacity.value = 1;
    slotBOpacity.value = 0;
    slotAScale.value = 1;
    slotBScale.value = 1;
    displayedImageIdRef.current = startImg.id;
    requestedIndexRef.current = startIdx;
    setActiveSlot(0);
    setCurrentIndex(startIdx);
    setSlotImages([startImg, null]);
  }, [
    playlist,
    prefs.orderMode,
    prefs.scopeMode,
    shuffleSeed,
    slotAOpacity,
    slotAScale,
    slotBOpacity,
    slotBScale,
    visible,
  ]);

  // Subtle Ken Burns gentle breath on the active slot when enabled
  useEffect(() => {
    if (!visible || paused || reducedMotion || !prefs.gentleBreath || playlist.items.length === 0) {
      cancelAnimation(slotAScale);
      cancelAnimation(slotBScale);
      slotAScale.value = withTiming(1, { duration: 400 });
      slotBScale.value = withTiming(1, { duration: 400 });
      return;
    }
    const activeScale = activeSlot === 0 ? slotAScale : slotBScale;
    const inactiveScale = activeSlot === 0 ? slotBScale : slotAScale;
    cancelAnimation(activeScale);
    activeScale.value = 1;
    activeScale.value = withTiming(1.024, {
      duration: prefs.intervalSec * 1000,
      easing: Easing.inOut(Easing.quad),
    });
    inactiveScale.value = 1;
  }, [
    activeSlot,
    currentIndex,
    paused,
    playlist.items.length,
    prefs.gentleBreath,
    prefs.intervalSec,
    reducedMotion,
    slotAScale,
    slotBScale,
    visible,
  ]);

  const commitCrossfade = useCallback(
    (targetSlot: 0 | 1, nextIdx: number, imageId: number, fast = false) => {
      if (preloadFailsafeTimerRef.current) {
        clearTimeout(preloadFailsafeTimerRef.current);
        preloadFailsafeTimerRef.current = null;
      }
      pendingTransitionTargetRef.current = null;

      const duration = resolveExhibitionCrossfadeMs(prefs.intervalSec, fast, reducedMotion);
      const easing = Easing.inOut(Easing.sin);

      if (targetSlot === 0) {
        slotAOpacity.value = withTiming(1, { duration, easing });
        slotBOpacity.value = withTiming(0, { duration, easing });
      } else {
        slotBOpacity.value = withTiming(1, { duration, easing });
        slotAOpacity.value = withTiming(0, { duration, easing });
      }
      displayedImageIdRef.current = imageId;
      requestedIndexRef.current = nextIdx;
      setActiveSlot(targetSlot);
      setCurrentIndex(nextIdx);
      setStepCount((n) => n + 1);
    },
    [prefs.intervalSec, reducedMotion, slotAOpacity, slotBOpacity],
  );

  const transitionToIndex = useCallback(
    (nextIdx: number, fast = false) => {
      const items = playlist.items;
      if (items.length <= 1) return;
      const wrapped = ((nextIdx % items.length) + items.length) % items.length;
      const nextImg = items[wrapped];
      if (!nextImg) return;

      requestedIndexRef.current = wrapped;
      const targetSlot: 0 | 1 = activeSlotRef.current === 0 ? 1 : 0;

      // In minimal-clock mode, ExhibitionArtworkPlate slots are unmounted — commit immediately
      // and keep slotImages synced so switching back to komorebi/classic shows the exact active plate.
      if (isMinimalClockRef.current) {
        setSlotImages((prev) =>
          targetSlot === 0 ? [nextImg, prev[1]] : [prev[0], nextImg],
        );
        commitCrossfade(targetSlot, wrapped, nextImg.id, true);
        return;
      }

      // If the inactive slot ALREADY has this exact image mounted (e.g. 2-image playlist loop),
      // expo-image will not re-fire onLoad — commit crossfade immediately without stalling.
      if (slotImagesRef.current[targetSlot]?.id === nextImg.id) {
        commitCrossfade(targetSlot, wrapped, nextImg.id, fast);
        return;
      }

      pendingTransitionTargetRef.current = {
        slot: targetSlot,
        imageId: nextImg.id,
        nextIndex: wrapped,
        fast,
      };

      setSlotImages((prev) =>
        targetSlot === 0 ? [nextImg, prev[1]] : [prev[0], nextImg],
      );

      if (preloadFailsafeTimerRef.current) {
        clearTimeout(preloadFailsafeTimerRef.current);
      }
      // Guarantee transition even if image came synchronously from memory cache or errored
      preloadFailsafeTimerRef.current = setTimeout(() => {
        const pending = pendingTransitionTargetRef.current;
        if (pending && pending.slot === targetSlot && pending.imageId === nextImg.id) {
          commitCrossfade(targetSlot, wrapped, nextImg.id, pending.fast);
        }
      }, resolveExhibitionPreloadFailsafeMs(prefs.intervalSec, fast));
    },
    [commitCrossfade, playlist.items, prefs.intervalSec],
  );

  const handleSlotImageLoaded = useCallback(
    (slot: 0 | 1, imageId: number) => {
      const pending = pendingTransitionTargetRef.current;
      if (pending && pending.slot === slot && pending.imageId === imageId) {
        commitCrossfade(slot, pending.nextIndex, imageId, pending.fast);
      }
    },
    [commitCrossfade],
  );

  // Stable per-slot callbacks preserve memo(ExhibitionArtworkPlate) across HUD/clock updates
  const handleSlotALoaded = useCallback(
    (imageId: number) => handleSlotImageLoaded(0, imageId),
    [handleSlotImageLoaded],
  );
  const handleSlotBLoaded = useCallback(
    (imageId: number) => handleSlotImageLoaded(1, imageId),
    [handleSlotImageLoaded],
  );

  // Automatic exhibition dwell timer (default 12s; paused when unfocused or backgrounded)
  useEffect(() => {
    if (!visible || paused || !appActive || !isRouteFocused || playlist.items.length <= 1) {
      return;
    }
    const timer = setTimeout(() => {
      transitionToIndex(currentIndexRef.current + 1, false);
    }, prefs.intervalSec * 1000);
    return () => clearTimeout(timer);
  }, [appActive, currentIndex, isRouteFocused, paused, playlist.items.length, prefs.intervalSec, transitionToIndex, visible]);

  const scheduleHudAutoHide = useCallback(() => {
    if (hudHideTimerRef.current) clearTimeout(hudHideTimerRef.current);
    hudHideTimerRef.current = setTimeout(() => {
      setControlsVisible(false);
    }, HUD_AUTO_HIDE_MS);
  }, []);

  const toggleControls = useCallback(() => {
    setEntryWhisperVisible(false);
    setControlsVisible((prev) => {
      const next = !prev;
      if (next) {
        scheduleHudAutoHide();
      } else if (hudHideTimerRef.current) {
        clearTimeout(hudHideTimerRef.current);
        hudHideTimerRef.current = null;
      }
      return next;
    });
  }, [scheduleHudAutoHide]);

  const handleToggleSoftBrightness = useCallback(() => {
    scheduleHudAutoHide();
    void Haptics.selectionAsync().catch(() => undefined);
    const activeSession = sessionTokenRef.current;
    setSoftBrightnessEnabled((prev) => {
      const next = !prev;
      void (async () => {
        try {
          if (next) {
            if (Platform.OS !== 'android' && originalBrightnessRef.current == null) {
              const currentLevel = await Brightness.getBrightnessAsync();
              if (!isOpenRef.current || sessionTokenRef.current !== activeSession) {
                return;
              }
              originalBrightnessRef.current = currentLevel;
            }
            if (!isOpenRef.current || sessionTokenRef.current !== activeSession) {
              return;
            }
            await Brightness.setBrightnessAsync(DESK_SOFT_BRIGHTNESS);
            if (!isOpenRef.current || sessionTokenRef.current !== activeSession) {
              // Modal closed while setBrightnessAsync was in flight — restore immediately
              brightnessAppliedRef.current = true;
              await restoreBrightnessSafely();
              return;
            }
            brightnessAppliedRef.current = true;
          } else {
            await restoreBrightnessSafely();
          }
        } catch {
          // Graceful fallback on devices restricting brightness API
        }
      })();
      return next;
    });
  }, [restoreBrightnessSafely, scheduleHudAutoHide]);

  const handleManualStep = useCallback(
    (delta: -1 | 1) => {
      void Haptics.selectionAsync().catch(() => undefined);
      if (controlsVisible) {
        scheduleHudAutoHide();
      }
      transitionToIndex(requestedIndexRef.current + delta, true);
    },
    [controlsVisible, scheduleHudAutoHide, transitionToIndex],
  );

  const stageGesture = useMemo(() => {
    const tap = Gesture.Tap()
      .maxDistance(14)
      .onEnd((_e, success) => {
        'worklet';
        if (success) {
          runOnJS(toggleControls)();
        }
      });

    const pan = Gesture.Pan()
      .minDistance(16)
      .onEnd((e) => {
        'worklet';
        const absX = Math.abs(e.translationX);
        const absY = Math.abs(e.translationY);
        if (e.translationY > 96 && absY > absX * 1.35) {
          runOnJS(onCloseRef.current)();
          return;
        }
        if ((absX > 32 || Math.abs(e.velocityX) > 340) && absX >= absY * 0.95) {
          runOnJS(handleManualStep)(e.translationX < 0 ? 1 : -1);
        }
      });

    return Gesture.Race(pan, tap);
  }, [handleManualStep, toggleControls]);

  const slotAAnimStyle = useAnimatedStyle(() => ({
    opacity: slotAOpacity.value,
    transform: [{ scale: slotAScale.value }],
  }));

  const slotBAnimStyle = useAnimatedStyle(() => ({
    opacity: slotBOpacity.value,
    transform: [{ scale: slotBScale.value }],
  }));

  const burnInOffset = useMemo(() => computeBurnInOffset(stepCount), [stepCount]);

  const minimalClockLayout = useMemo(
    () =>
      computeMinimalClockLayout(
        viewportWidth,
        viewportHeight,
        activeImage?.width,
        activeImage?.height,
        insets.top,
        insets.bottom,
      ),
    [activeImage?.height, activeImage?.width, insets.bottom, insets.top, viewportHeight, viewportWidth],
  );

  const microCaptionText = useMemo(() => {
    if (prefs.captionMode === 'off' || !activeImage) {
      return null;
    }
    if (prefs.captionMode === 'clock') {
      return clockText;
    }
    const code = formatImageAssetCode(activeImage);
    return title ? `${title} · ${code}` : code;
  }, [activeImage, clockText, prefs.captionMode, title]);

  if (!visible) {
    return null;
  }

  const counterText =
    playlist.items.length > 0
      ? `${String(currentIndex + 1).padStart(2, '0')} / ${String(playlist.items.length).padStart(2, '0')}`
      : '00 / 00';

  const cycleOrderMode = () => {
    scheduleHudAutoHide();
    void Haptics.selectionAsync().catch(() => undefined);
    const nextOrder: ExhibitionOrderMode =
      prefs.orderMode === 'curated'
        ? 'chromatic'
        : prefs.orderMode === 'chromatic'
          ? 'shuffle'
          : 'curated';
    if (nextOrder === 'shuffle') {
      setShuffleSeed((Date.now() ^ 0x5bd1e995) >>> 0);
    }
    patchPrefs({ orderMode: nextOrder });
  };

  const cycleCaptionMode = () => {
    scheduleHudAutoHide();
    void Haptics.selectionAsync().catch(() => undefined);
    const nextCaption: ExhibitionCaptionMode =
      prefs.captionMode === 'off'
        ? 'code'
        : prefs.captionMode === 'code'
          ? 'clock'
          : 'off';
    patchPrefs({ captionMode: nextCaption });
  };

  const toggleScopeMode = () => {
    scheduleHudAutoHide();
    void Haptics.selectionAsync().catch(() => undefined);
    const nextScope: ExhibitionScopeMode =
      prefs.scopeMode === 'favorites-first' ? 'all' : 'favorites-first';
    patchPrefs({ scopeMode: nextScope });
  };

  const cycleInterval = () => {
    scheduleHudAutoHide();
    void Haptics.selectionAsync().catch(() => undefined);
    const idx = EXHIBITION_INTERVAL_OPTIONS.indexOf(prefs.intervalSec);
    const nextSec: ExhibitionIntervalSec =
      EXHIBITION_INTERVAL_OPTIONS[(idx + 1) % EXHIBITION_INTERVAL_OPTIONS.length];
    patchPrefs({ intervalSec: nextSec });
  };

  const orderLabel =
    prefs.orderMode === 'chromatic'
      ? '色韵'
      : prefs.orderMode === 'shuffle'
        ? '随机'
        : '顺序';
  const captionLabel =
    prefs.captionMode === 'clock'
      ? '时钟'
      : prefs.captionMode === 'code'
        ? '编号'
        : '无标';
  const scopeLabel =
    prefs.scopeMode === 'favorites-first' && !playlist.usedFavoriteFallback ? '精选' : '全部';

  const rootBg = isMinimalClock ? (isDarkMinimalClock ? '#090A0D' : '#F8F8F7') : spec.bg;
  const rootStatusBarStyle = isMinimalClock
    ? isDarkMinimalClock
      ? 'light'
      : 'dark'
    : spec.statusBarStyle;
  const clockInkPrimary = isDarkMinimalClock ? '#F4F4F2' : '#111214';
  const clockInkMuted = isDarkMinimalClock ? 'rgba(244,244,242,0.46)' : 'rgba(17,18,20,0.44)';
  const clockHairline = isDarkMinimalClock ? 'rgba(244,244,242,0.14)' : 'rgba(17,18,20,0.12)';
  const lightingActive = visible && appActive && isRouteFocused;

  return (
    <InWindowModal
      animationType="none"
      onRequestClose={onClose}
      overlayOrder={45}
      statusBarTranslucent
      transparent
      visible={visible}
    >
      <View style={[styles.root, { backgroundColor: rootBg }]}>
        <ExpoStatusBar animated hidden style={rootStatusBarStyle} translucent />

        {/* Subtle museum paper grain & overhead spotlight (mat modes only; disabled in modern minimal-clock) */}
        {spec.hasMat && !isMinimalClock ? (
          <>
            <MatPaperGrain color={spec.grainColor} opacity={spec.grainOpacity} />
            <LinearGradient
              colors={spec.spotlightColors}
              locations={[0, 0.55, 1]}
              pointerEvents="none"
              style={StyleSheet.absoluteFill}
            />
          </>
        ) : null}

        {/* Full-bleed gesture canvas with dual-slot crossfade */}
        <GestureDetector gesture={stageGesture}>
          <View style={styles.stageRoot}>
            {isLoading && playlist.items.length === 0 ? (
              <View style={styles.centerState}>
                <ActivityIndicator color={spec.inkPrimary} size="small" />
              </View>
            ) : playlist.items.length === 0 ? (
              <View style={styles.centerState}>
                <Ionicons color={spec.inkMuted} name="images-outline" size={32} />
                <Text style={[styles.emptyTitle, { color: spec.inkPrimary }]}>暂无可展映图片</Text>
                <Pressable
                  accessibilityLabel="退出展映"
                  accessibilityRole="button"
                  onPress={onClose}
                  style={({ pressed }) => [
                    styles.emptyExitBtn,
                    { borderColor: spec.inkMuted },
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[styles.emptyExitText, { color: spec.inkPrimary }]}>返回</Text>
                </Pressable>
              </View>
            ) : isMinimalClock && activeImage ? (
              <View
                pointerEvents="none"
                style={[
                  styles.minimalClockStage,
                  {
                    flexDirection:
                      minimalClockLayout.orientation === 'landscape' ? 'row' : 'column',
                    paddingBottom: Math.max(insets.bottom, minimalClockLayout.outerPadding),
                    paddingHorizontal: minimalClockLayout.outerPadding,
                    paddingTop: Math.max(insets.top + 8, minimalClockLayout.outerPadding),
                  },
                ]}
              >
                {minimalClockLayout.orientation === 'portrait' ? (
                  <>
                    <View
                      style={[
                        styles.minimalClockHeader,
                        {
                          transform: [
                            { translateX: burnInOffset.x },
                            { translateY: burnInOffset.y },
                          ],
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.minimalClockDigits,
                          { color: clockInkPrimary, fontSize: minimalClockLayout.clockFontSize },
                        ]}
                      >
                        {clockText}
                      </Text>
                      <View style={styles.minimalClockMetaRow}>
                        <Text style={[styles.minimalClockMeta, { color: clockInkMuted }]}>
                          {clockDateText}
                        </Text>
                        <Text style={[styles.minimalClockMeta, { color: clockInkMuted }]}>
                          {title ? title.slice(0, 14) : 'PIXORY'}
                        </Text>
                      </View>
                    </View>
                    <View
                      style={[
                        styles.minimalClockRuleH,
                        {
                          backgroundColor: clockHairline,
                          marginVertical: minimalClockLayout.dividerGap,
                        },
                      ]}
                    />
                    <View style={styles.minimalClockArtWrap}>
                      <View
                        style={[
                          styles.minimalClockArtBox,
                          {
                            borderColor: clockHairline,
                            height: minimalClockLayout.artHeight,
                            width: minimalClockLayout.artWidth,
                          },
                        ]}
                      >
                        <SecureImage
                          allowDownscaling
                          contentFit="contain"
                          onLoad={() => handleSlotALoaded(activeImage.id)}
                          priority="high"
                          recyclingKey={`clock-${activeImage.id}`}
                          space={space}
                          style={StyleSheet.absoluteFill}
                          transition={260}
                          uri={
                            activeImage.originalFileUri?.trim() ||
                            activeImage.thumbnailFileUri?.trim() ||
                            ''
                          }
                        />
                      </View>
                    </View>
                  </>
                ) : (
                  <>
                    <View style={styles.minimalClockArtWrap}>
                      <View
                        style={[
                          styles.minimalClockArtBox,
                          {
                            borderColor: clockHairline,
                            height: minimalClockLayout.artHeight,
                            width: minimalClockLayout.artWidth,
                          },
                        ]}
                      >
                        <SecureImage
                          allowDownscaling
                          contentFit="contain"
                          onLoad={() => handleSlotALoaded(activeImage.id)}
                          priority="high"
                          recyclingKey={`clock-${activeImage.id}`}
                          space={space}
                          style={StyleSheet.absoluteFill}
                          transition={260}
                          uri={
                            activeImage.originalFileUri?.trim() ||
                            activeImage.thumbnailFileUri?.trim() ||
                            ''
                          }
                        />
                      </View>
                    </View>
                    <View
                      style={[
                        styles.minimalClockRuleV,
                        {
                          backgroundColor: clockHairline,
                          marginHorizontal: minimalClockLayout.dividerGap,
                        },
                      ]}
                    />
                    <View
                      style={[
                        styles.minimalClockSideCol,
                        {
                          transform: [
                            { translateX: burnInOffset.x },
                            { translateY: burnInOffset.y },
                          ],
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.minimalClockDigits,
                          { color: clockInkPrimary, fontSize: minimalClockLayout.clockFontSize },
                        ]}
                      >
                        {clockText}
                      </Text>
                      <Text style={[styles.minimalClockMeta, { color: clockInkMuted, marginTop: 8 }]}>
                        {clockDateText}
                      </Text>
                      <Text style={[styles.minimalClockMeta, { color: clockInkMuted, marginTop: 18 }]}>
                        {`${String(currentIndex + 1).padStart(2, '0')} / ${String(playlist.items.length).padStart(2, '0')}`}
                      </Text>
                    </View>
                  </>
                )}
              </View>
            ) : (
              <>
                <Animated.View
                  pointerEvents="none"
                  style={[StyleSheet.absoluteFill, styles.slotLayer, slotAAnimStyle]}
                >
                  <ExhibitionArtworkPlate
                    finish={prefs.finish}
                    image={slotImages[0]}
                    onImageLoaded={handleSlotALoaded}
                    space={space}
                    viewportHeight={viewportHeight}
                    viewportWidth={viewportWidth}
                  />
                </Animated.View>

                <Animated.View
                  pointerEvents="none"
                  style={[StyleSheet.absoluteFill, styles.slotLayer, slotBAnimStyle]}
                >
                  <ExhibitionArtworkPlate
                    finish={prefs.finish}
                    image={slotImages[1]}
                    onImageLoaded={handleSlotBLoaded}
                    space={space}
                    viewportHeight={viewportHeight}
                    viewportWidth={viewportWidth}
                  />
                </Animated.View>

                {/* Komorebi natural lighting overlay (0.5x ~26fps SkSL or Reanimated fallback; unmounted in classic/clock) */}
                <KomorebiLightingOverlay
                  active={lightingActive}
                  height={viewportHeight}
                  sceneMode={activeSceneMode}
                  width={viewportWidth}
                />
              </>
            )}

            {/* Optional OLED burn-in-shifted micro caption / desk clock (hidden when full minimal-clock is active) */}
            {microCaptionText && !controlsVisible && !isMinimalClock ? (
              <View
                pointerEvents="none"
                style={[
                  styles.microCaptionWrap,
                  {
                    bottom: Math.max(insets.bottom + spacing[3], spacing[4]),
                    right: Math.max(insets.right + spacing[4], spacing[5]),
                    transform: [
                      { translateX: burnInOffset.x },
                      { translateY: burnInOffset.y },
                    ],
                  },
                ]}
              >
                <Text style={[styles.microCaptionMono, { color: spec.inkMuted }]}>
                  {microCaptionText}
                </Text>
              </View>
            ) : null}

            {/* Brief 1.8s entry whisper that dissolves completely to 0% UI */}
            {entryWhisperVisible && !controlsVisible && playlist.items.length > 0 ? (
              <Animated.View
                entering={reducedMotion ? undefined : FadeIn.duration(220)}
                exiting={reducedMotion ? undefined : FadeOut.duration(480)}
                pointerEvents="none"
                style={[
                  styles.whisperWrap,
                  { bottom: Math.max(insets.bottom + spacing[5], spacing[7]) },
                ]}
              >
                <View style={styles.whisperPill}>
                  <Text style={styles.whisperText}>
                    {`${EXHIBITION_SCENE_SPECS[activeSceneMode].label} · ${prefs.intervalSec}s 切换 · 轻触调节`}
                  </Text>
                </View>
              </Animated.View>
            ) : null}
          </View>
        </GestureDetector>

        {/* Quiet matte control dock (summoned on tap, dissolves after 4.5s idle) */}
        {controlsVisible ? (
          <Animated.View
            entering={reducedMotion ? undefined : FadeInDown.duration(180)}
            exiting={reducedMotion ? undefined : FadeOutDown.duration(160)}
            pointerEvents="box-none"
            style={[
              styles.dockOuter,
              {
                paddingBottom: Math.max(insets.bottom + spacing[3], spacing[4]),
                paddingLeft: Math.max(spacing[4], insets.left + spacing[3]),
                paddingRight: Math.max(spacing[4], insets.right + spacing[3]),
              },
            ]}
          >
            <View style={styles.dockPanel}>
              {/* Top row: transport + progress counter + exit */}
              <View style={styles.dockTopRow}>
                <View style={styles.transportGroup}>
                  <Pressable
                    accessibilityLabel="上一张"
                    accessibilityRole="button"
                    disabled={playlist.items.length <= 1}
                    hitSlop={8}
                    onPress={() => handleManualStep(-1)}
                    style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
                  >
                    <Ionicons color={colors.gallery.darkroomInk} name="play-skip-back-outline" size={16} />
                  </Pressable>
                  <Pressable
                    accessibilityLabel={paused ? '继续轮播' : '暂停轮播'}
                    accessibilityRole="button"
                    hitSlop={8}
                    onPress={() => {
                      scheduleHudAutoHide();
                      void Haptics.selectionAsync().catch(() => undefined);
                      setPaused((p) => !p);
                    }}
                    style={({ pressed }) => [
                      styles.iconBtn,
                      styles.playBtn,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Ionicons
                      color={colors.gallery.sheetDarkBg}
                      name={paused ? 'play' : 'pause'}
                      size={15}
                    />
                  </Pressable>
                  <Pressable
                    accessibilityLabel="下一张"
                    accessibilityRole="button"
                    disabled={playlist.items.length <= 1}
                    hitSlop={8}
                    onPress={() => handleManualStep(1)}
                    style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
                  >
                    <Ionicons color={colors.gallery.darkroomInk} name="play-skip-forward-outline" size={16} />
                  </Pressable>
                  <Text style={styles.counterMono}>{counterText}</Text>
                </View>

                <View style={styles.finishRow}>
                  {EXHIBITION_FINISH_ORDER.map((id) => {
                    const f = EXHIBITION_FINISH_SPECS[id];
                    const selected = prefs.finish === id;
                    return (
                      <Pressable
                        accessibilityLabel={`切换画框色调：${f.label}`}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: selected }}
                        hitSlop={6}
                        key={id}
                        onPress={() => {
                          scheduleHudAutoHide();
                          void Haptics.selectionAsync().catch(() => undefined);
                          patchPrefs({ finish: id });
                        }}
                        style={[
                          styles.finishRing,
                          selected && styles.finishRingSelected,
                        ]}
                      >
                        <View style={[styles.finishDot, { backgroundColor: f.swatchColor }]} />
                      </Pressable>
                    );
                  })}
                </View>

                <Pressable
                  accessibilityLabel="退出桌面画框展映"
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={onClose}
                  style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
                >
                  <Ionicons color={colors.gallery.darkroomInk} name="close" size={18} />
                </Pressable>
              </View>

              <View style={styles.dockHairline} />

              {/* Compact scene switcher: 斜阳 / 树影 / 雨夜 / 时钟 / 纯框 */}
              <View style={styles.sceneRow}>
                {EXHIBITION_SCENE_ORDER.map((sid) => {
                  const sSpec = EXHIBITION_SCENE_SPECS[sid];
                  const selected = activeSceneMode === sid;
                  return (
                    <Pressable
                      accessibilityLabel={`切换展映光影：${sSpec.label}`}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: selected }}
                      key={sid}
                      onPress={() => {
                        scheduleHudAutoHide();
                        void Haptics.selectionAsync().catch(() => undefined);
                        patchPrefs({ sceneMode: sid });
                      }}
                      style={({ pressed }) => [
                        styles.sceneChip,
                        selected && styles.sceneChipActive,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text
                        style={[
                          styles.sceneChipText,
                          selected && styles.sceneChipTextActive,
                        ]}
                      >
                        {sSpec.shortLabel}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View style={styles.dockHairline} />

              {/* Bottom row: horizontally scrollable matte chips for curation, interval, flow, caption, desk dim */}
              <ScrollView
                contentContainerStyle={styles.dockChipsRow}
                horizontal
                showsHorizontalScrollIndicator={false}
              >
                <Pressable
                  accessibilityLabel={`展映范围：${scopeLabel}`}
                  accessibilityRole="button"
                  disabled={!playlist.hasFavorites}
                  onPress={toggleScopeMode}
                  style={({ pressed }) => [
                    styles.dockChip,
                    !playlist.hasFavorites && styles.dockChipDisabled,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.dockChipText}>{scopeLabel}</Text>
                </Pressable>

                <Pressable
                  accessibilityLabel={`切换停留时长：当前 ${prefs.intervalSec} 秒`}
                  accessibilityRole="button"
                  onPress={cycleInterval}
                  style={({ pressed }) => [styles.dockChip, pressed && styles.pressed]}
                >
                  <Text style={styles.dockChipMono}>{`${prefs.intervalSec}s`}</Text>
                </Pressable>

                <Pressable
                  accessibilityLabel={`切换排序序律：当前${orderLabel}`}
                  accessibilityRole="button"
                  onPress={cycleOrderMode}
                  style={({ pressed }) => [styles.dockChip, pressed && styles.pressed]}
                >
                  <Text style={styles.dockChipText}>{orderLabel}</Text>
                </Pressable>

                <Pressable
                  accessibilityLabel={`切换微角标：当前${captionLabel}`}
                  accessibilityRole="button"
                  onPress={cycleCaptionMode}
                  style={({ pressed }) => [
                    styles.dockChip,
                    prefs.captionMode !== 'off' && styles.dockChipActive,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text
                    style={[
                      styles.dockChipText,
                      prefs.captionMode !== 'off' && styles.dockChipTextActive,
                    ]}
                  >
                    {captionLabel}
                  </Text>
                </Pressable>

                <Pressable
                  accessibilityLabel={softBrightnessEnabled ? '恢复原屏幕亮度' : '开启桌面柔光亮度'}
                  accessibilityRole="button"
                  onPress={handleToggleSoftBrightness}
                  style={({ pressed }) => [
                    styles.dockChip,
                    softBrightnessEnabled && styles.dockChipActive,
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons
                    color={
                      softBrightnessEnabled
                        ? colors.gallery.sheetDarkBg
                        : colors.gallery.darkroomInk
                    }
                    name="sunny-outline"
                    size={12}
                  />
                  <Text
                    style={[
                      styles.dockChipText,
                      softBrightnessEnabled && styles.dockChipTextActive,
                    ]}
                  >
                    柔光
                  </Text>
                </Pressable>
              </ScrollView>
            </View>
          </Animated.View>
        ) : null}

        <PersonalStealthCurtain space={space} />
      </View>
    </InWindowModal>
  );
});

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  stageRoot: {
    flex: 1,
  },
  slotLayer: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  plateStage: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  matAperture: {
    alignItems: 'center',
    borderWidth: 1,
    justifyContent: 'center',
  },
  centerState: {
    alignItems: 'center',
    flex: 1,
    gap: spacing[3],
    justifyContent: 'center',
  },
  emptyTitle: {
    fontFamily: typography.family.base,
    fontSize: 14,
    fontWeight: '500',
  },
  emptyExitBtn: {
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
  },
  emptyExitText: {
    fontFamily: typography.family.base,
    fontSize: 12.5,
    fontWeight: '500',
  },
  microCaptionWrap: {
    position: 'absolute',
    zIndex: 6,
  },
  microCaptionMono: {
    fontFamily: typography.family.mono,
    fontSize: 10,
    fontVariant: ['tabular-nums'],
    letterSpacing: 0.6,
  },
  whisperWrap: {
    alignItems: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    zIndex: 8,
  },
  whisperPill: {
    backgroundColor: 'rgba(18, 18, 20, 0.84)',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[1.5],
  },
  whisperText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.base,
    fontSize: 11.5,
    fontWeight: '500',
  },
  dockOuter: {
    alignItems: 'center',
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
    zIndex: 14,
  },
  dockPanel: {
    backgroundColor: colors.gallery.sheetDarkBg, // Matte solid #121214 control dock
    borderColor: colors.gallery.sheetDarkHairline,
    borderRadius: radius.sm, // 12dp restrained panel
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: 460,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[3],
    width: '100%',
  },
  dockTopRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: spacing[2],
  },
  transportGroup: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[1.5],
  },
  iconBtn: {
    alignItems: 'center',
    height: 32,
    justifyContent: 'center',
    width: 32,
  },
  playBtn: {
    backgroundColor: colors.gallery.sheetDarkActive,
    borderRadius: 6,
    height: 30,
    width: 30,
  },
  counterMono: {
    color: colors.gallery.darkroomMuted,
    fontFamily: typography.family.mono,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    marginLeft: 2,
  },
  finishRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  finishRing: {
    alignItems: 'center',
    borderColor: 'rgba(255, 255, 255, 0.22)',
    borderRadius: 11,
    borderWidth: 1,
    height: 22,
    justifyContent: 'center',
    width: 22,
  },
  finishRingSelected: {
    borderColor: colors.gallery.sheetDarkActive,
    borderWidth: 1.5,
  },
  finishDot: {
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
    height: 14,
    width: 14,
  },
  dockHairline: {
    backgroundColor: colors.gallery.sheetDarkHairline,
    height: StyleSheet.hairlineWidth,
    marginVertical: spacing[2],
  },
  dockChipsRow: {
    flexDirection: 'row',
    flexGrow: 1,
    gap: 8,
    paddingHorizontal: 2,
  },
  dockChip: {
    alignItems: 'center',
    backgroundColor: colors.gallery.sheetDarkWell,
    borderColor: colors.gallery.sheetDarkHairline,
    borderRadius: 6, // Flat <= 8dp chip
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    flexShrink: 0,
    gap: 4,
    justifyContent: 'center',
    minHeight: 34,
    paddingHorizontal: spacing[3],
  },
  dockChipActive: {
    backgroundColor: colors.gallery.sheetDarkActive,
    borderColor: colors.gallery.sheetDarkActive,
  },
  dockChipDisabled: {
    opacity: 0.42,
  },
  dockChipText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.base,
    fontSize: 11.5,
    fontWeight: '500',
  },
  dockChipMono: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.mono,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  dockChipTextActive: {
    color: colors.gallery.sheetDarkBg,
    fontWeight: '600',
  },
  sceneRow: {
    flexDirection: 'row',
    gap: 6,
  },
  sceneChip: {
    alignItems: 'center',
    backgroundColor: colors.gallery.sheetDarkWell,
    borderColor: colors.gallery.sheetDarkHairline,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    height: 30,
    justifyContent: 'center',
  },
  sceneChipActive: {
    backgroundColor: colors.gallery.sheetDarkActive,
    borderColor: colors.gallery.sheetDarkActive,
  },
  sceneChipText: {
    ...typography.createControlLabelStyle(11.5),
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.sansMedium,
  },
  sceneChipTextActive: {
    color: colors.gallery.sheetDarkBg,
  },
  minimalClockStage: {
    flex: 1,
  },
  minimalClockHeader: {
    width: '100%',
  },
  minimalClockDigits: {
    fontFamily: typography.family.mono,
    fontVariant: ['tabular-nums'],
    letterSpacing: -2,
  },
  minimalClockMetaRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 6,
  },
  minimalClockMeta: {
    fontFamily: typography.family.mono,
    fontSize: 11,
    letterSpacing: 1.1,
  },
  minimalClockRuleH: {
    height: StyleSheet.hairlineWidth,
    width: '100%',
  },
  minimalClockRuleV: {
    height: '100%',
    width: StyleSheet.hairlineWidth,
  },
  minimalClockArtWrap: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  minimalClockArtBox: {
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  minimalClockSideCol: {
    justifyContent: 'center',
    minWidth: 170,
  },
  pressed: {
    opacity: 0.68,
  },
});
