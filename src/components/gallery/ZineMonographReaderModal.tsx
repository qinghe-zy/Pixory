import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { Image as ExpoImage } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  AppState,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Easing,
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedProps,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';

import {
  imageRepository,
  runWithDatabaseSpace,
  type ImageListItem,
  type PixorySpace,
} from '../../database';
import { radius, spacing, typography } from '../../design/tokens';
import {
  clearPersonalZineExportPreferences,
  loadZineExportPreferences,
  saveZineExportPreferences,
} from '../../services/mediaExperiencePreferences';
import {
  ZINE_AUTOPLAY_DEFAULT_S,
  ZINE_CHROME_AUTOHIDE_MS,
  ZINE_IMAGE_READY_FALLBACK_MS,
  resolveNextAutoPlayStep,
  shouldPauseAutoPlay,
  type ZineAutoPlayIntervalSec,
} from '../../utils/zineAutoPlay';
import { createZineSessionSeed } from '../../utils/zineCurationEngine';
import {
  buildZineBook,
  buildZineVolumeSummaries,
  cycleZinePageTemplate,
  reconcileZineBookAfterResume,
  ZINE_MAX_IMAGES_PER_VOLUME,
  type ZineBook,
  type ZineEditionMode,
  type ZineImageAsset,
  type ZinePage,
  type ZinePaperFinish,
  type ZinePaperSelection,
} from '../../utils/zineLayoutEngine';
import {
  applyChromaticPoolToggle,
  assignZineBookPagePapers,
  DEFAULT_ZINE_CHROMATIC_POOL,
  resolveChromaticEntryPool,
  ZINE_OUTER_BAR_PAPER_FINISHES,
  type ZinePageMoodProfile,
} from '../../utils/zinePaperChromatic';
import { oklabToOklch, srgbToOklab } from '../../utils/oklabColor';
import { InWindowModal } from '../InWindowModal';
import { PersonalStealthCurtain } from '../PersonalStealthCurtain';
import { useOnRouteResume, useRouteFocus } from '../RootOverlayPortal';
import { SecureImage } from '../SecureImage';
import { ZineAutoPlayPopover } from './ZineAutoPlayPopover';
import { ZineChromaticOrb } from './ZineChromaticOrb';
import {
  ZINE_PAPER_THEMES,
  ZinePageRenderer,
  ZinePostcardBackFace,
  type ZinePaperTheme,
} from './ZinePageRenderer';
import { ZinePaperPoolPopover } from './ZinePaperPoolPopover';
import { TactileArtifactModal } from './TactileArtifactModal';
import { ZinePostcardExportModal } from './ZinePostcardExportModal';
import { ZineVolumeSwitcherPopover } from './ZineVolumeSwitcherPopover';

const PAGE_TURN_SPRING = {
  damping: 30,
  stiffness: 290,
  mass: 0.92,
  overshootClamping: true,
};

const MAX_ZINE_FETCH_PAGES = 25;
const ZINE_FETCH_PAGE_SIZE = 200;

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const TIMER_RING_SIZE = 30;
const TIMER_RING_STROKE = 1.5;
const TIMER_RING_RADIUS = (TIMER_RING_SIZE - TIMER_RING_STROKE) / 2 - 1;
const TIMER_RING_CIRCUMFERENCE = 2 * Math.PI * TIMER_RING_RADIUS;

interface ZinePageSlotProps {
  page: ZinePage;
  book: ZineBook;
  /** Immutable page index in `book.pages` (0..N-1). Never changes across turns -> 0-frame flash! */
  slotIndex: number;
  isCurrentPage: boolean;
  /** Continuous floating-point page cursor (0..N-1). Never resets to 0 on commit! */
  scrollProgressSV: SharedValue<number>;
  stageWidth: number;
  stageHeight: number;
  topInset: number;
  bottomInset: number;
  space: PixorySpace;
  theme: ZinePaperTheme;
  isFlipped: boolean;
  /** WP5: subtle 1.0 -> 1.014 Ken Burns breathing push during exhibition auto-play */
  breathingActive: boolean;
  autoPlaySeconds: number;
  onToggleFlip: () => void;
  onArtworkTouchStart: () => void;
  onFocusImage: (image: ZineImageAsset) => void;
  onOpenViewer: (image: ZineImageAsset) => void;
  onPageReady: (pageId: string) => void;
  onNextVolume?: () => void;
  onSwitchToMix?: () => void;
  onNoteEditingChange?: (editing: boolean) => void;
  onNoteUpdated?: (imageId: number, nextNote: string | null) => void;
  onToast: (message: string) => void;
}

/**
 * Zero-flash continuous cover-turn page slot.
 * Because `slotIndex` and `zIndex = 2000 - slotIndex` are strictly immutable for the life
 * of the sheet and `scrollProgressSV` advances continuously (0 -> 1 -> 2...) without ever
 * resetting across the JS/UI bridge, page turns are mathematically guaranteed 0-frame flash.
 */
const ZinePageSlot = memo(function ZinePageSlot({
  page,
  book,
  slotIndex,
  isCurrentPage,
  scrollProgressSV,
  stageWidth,
  stageHeight,
  topInset,
  bottomInset,
  space,
  theme,
  isFlipped,
  breathingActive,
  autoPlaySeconds,
  onToggleFlip,
  onArtworkTouchStart,
  onFocusImage,
  onOpenViewer,
  onPageReady,
  onNextVolume,
  onSwitchToMix,
  onNoteEditingChange,
  onNoteUpdated,
  onToast,
}: ZinePageSlotProps) {
  const zIndex = 2000 - slotIndex;
  const breathingScaleSV = useSharedValue(1);

  useEffect(() => {
    if (isCurrentPage && breathingActive) {
      breathingScaleSV.value = 1;
      breathingScaleSV.value = withTiming(1.014, {
        duration: Math.max(900, autoPlaySeconds * 1000),
        easing: Easing.inOut(Easing.sin),
      });
    } else {
      cancelAnimation(breathingScaleSV);
      breathingScaleSV.value = withTiming(1, { duration: 160, easing: Easing.out(Easing.quad) });
    }
    return () => {
      cancelAnimation(breathingScaleSV);
    };
  }, [autoPlaySeconds, breathingActive, breathingScaleSV, isCurrentPage]);

  const breathingAnimStyle = useAnimatedStyle(() => ({
    transform: [{ scale: breathingScaleSV.value }],
  }));

  const slotStyle = useAnimatedStyle(() => {
    const delta = slotIndex - scrollProgressSV.value;
    if (delta <= -1) {
      // Already peeled off to the left
      return {
        opacity: 0,
        transform: [{ translateX: -stageWidth }, { scale: 1 }],
      };
    }
    if (delta < 0) {
      // Actively peeling left (or pulling right back into view from the left)
      return {
        opacity: 1,
        transform: [{ translateX: delta * stageWidth }, { scale: 1 }],
      };
    }
    // Resting at 0 or seated underneath the top sheet (delta in [0, 1+])
    const scale = interpolate(delta, [0, 1], [1, 0.985], Extrapolation.CLAMP);
    const opacity = interpolate(delta, [0, 1], [1, 0.92], Extrapolation.CLAMP);
    return {
      opacity,
      transform: [{ translateX: 0 }, { scale }],
    };
  }, [slotIndex, stageWidth]);

  const spineShadowStyle = useAnimatedStyle(() => {
    const delta = slotIndex - scrollProgressSV.value;
    const isMovingEdge = delta < -0.004 && delta > -0.996;
    return { opacity: isMovingEdge ? 1 : 0 };
  }, [slotIndex]);

  const specularFoldStyle = useAnimatedStyle(() => {
    const delta = slotIndex - scrollProgressSV.value;
    if (delta >= -0.005 || delta <= -0.995) {
      return { opacity: 0 };
    }
    // Peaks gently around mid-peel, simulating raking light along turned archival paper edge
    const progress = Math.min(1, Math.max(0, -delta));
    const curve = Math.sin(progress * Math.PI);
    return { opacity: curve * (theme.isDark ? 0.55 : 0.95) };
  }, [slotIndex, theme.isDark]);

  return (
    <Animated.View
      pointerEvents={isCurrentPage ? 'auto' : 'none'}
      style={[styles.slotContainer, { zIndex }, slotStyle]}
    >
      {/* Single-page overflow:hidden shell bounds the 1.0 -> 1.014 breathing micro-push cleanly */}
      <View style={styles.slotBreathingClip}>
        <Animated.View style={[styles.slotBreathingInner, breathingAnimStyle]}>
          <ZinePageRenderer
            book={book}
            bottomInset={bottomInset}
            isCurrentPage={isCurrentPage}
            isFlipped={isCurrentPage && isFlipped}
            onArtworkTouchStart={onArtworkTouchStart}
            onFocusImage={onFocusImage}
            onOpenViewer={onOpenViewer}
            onNextVolume={onNextVolume}
            onNoteEditingChange={onNoteEditingChange}
            onNoteUpdated={onNoteUpdated}
            onPageReady={onPageReady}
            onSwitchToMix={onSwitchToMix}
            onToast={onToast}
            onToggleFlip={onToggleFlip}
            page={page}
            space={space}
            stageHeight={stageHeight}
            stageWidth={stageWidth}
            theme={theme}
            topInset={topInset}
          />
        </Animated.View>

        {/* WP5: 18px specular paper fold highlight along the peeling right edge */}
        <Animated.View
          pointerEvents="none"
          style={[styles.specularFoldHighlight, specularFoldStyle]}
        >
          <LinearGradient
            colors={
              theme.isDark
                ? ['rgba(255, 255, 255, 0)', 'rgba(255, 255, 255, 0.11)', 'rgba(255, 255, 255, 0.04)']
                : ['rgba(255, 255, 255, 0)', 'rgba(255, 255, 255, 0.24)', 'rgba(255, 255, 255, 0.08)']
            }
            end={{ x: 1, y: 0.5 }}
            start={{ x: 0, y: 0.5 }}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
      </View>

      {/* 24px physical paper spine drop-shadow cast onto the lower sheet */}
      <Animated.View
        pointerEvents="none"
        style={[styles.spineEdgeShadow, spineShadowStyle]}
      >
        <LinearGradient
          colors={['rgba(0, 0, 0, 0.24)', 'rgba(0, 0, 0, 0.08)', 'rgba(0, 0, 0, 0)']}
          end={{ x: 1, y: 0.5 }}
          start={{ x: 0, y: 0.5 }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
    </Animated.View>
  );
});

const ZINE_IDLE_CHROME_AUTOHIDE_MS = 10_000;

/**
 * Unified artwork spotlight preview card for BOTH single-image and multi-image spreads.
 * - Tapping the front image enters ImageViewerScreen directly (no redundant "查看原图" button).
 * - Compact bottom-right flip icon button flips smoothly to the archival postcard back face.
 */
const ZineArtworkPreviewCard = memo(function ZineArtworkPreviewCard({
  image,
  ipName,
  plateLabel,
  space,
  theme,
  onClose,
  onOpenViewer,
  onOpenTactile,
  onNoteEditingChange,
  onNoteUpdated,
  onToast,
}: {
  image: ZineImageAsset;
  ipName: string;
  plateLabel: string;
  space: PixorySpace;
  theme: ZinePaperTheme;
  onClose: () => void;
  onOpenViewer: (image: ZineImageAsset) => void;
  onOpenTactile?: (image: ZineImageAsset) => void;
  onNoteEditingChange?: (editing: boolean) => void;
  onNoteUpdated?: (imageId: number, nextNote: string | null) => void;
  onToast: (message: string) => void;
}) {
  const [flipped, setFlipped] = useState(false);
  const progress = useSharedValue(0);

  useEffect(() => {
    progress.value = withTiming(flipped ? 1 : 0, {
      duration: 420,
      easing: Easing.bezier(0.22, 1, 0.36, 1),
    });
  }, [flipped, progress]);

  const frontStyle = useAnimatedStyle(() => {
    if (progress.value <= 0.001) {
      return { opacity: 1, transform: [] };
    }
    return {
      opacity: progress.value < 0.5 ? 1 : 0,
      transform: [{ perspective: 1200 }, { rotateY: `${interpolate(progress.value, [0, 1], [0, 180])}deg` }],
    };
  });

  const backStyle = useAnimatedStyle(() => {
    if (progress.value >= 0.999) {
      return { opacity: 1, transform: [] };
    }
    return {
      opacity: progress.value >= 0.5 ? 1 : 0,
      transform: [{ perspective: 1200 }, { rotateY: `${interpolate(progress.value, [0, 1], [-180, 0])}deg` }],
    };
  });

  const uri = image.originalFileUri || image.coverThumbnailFileUri || image.thumbnailFileUri || '';

  return (
    <View style={styles.focusOverlayBackdrop}>
      <Pressable onPress={onClose} style={StyleSheet.absoluteFill} />
      <View style={styles.focusCardStage}>
        <Animated.View
          pointerEvents={flipped ? 'none' : 'auto'}
          style={[
            styles.focusFace,
            { backgroundColor: theme.bg, borderColor: theme.hairline },
            frontStyle,
          ]}
        >
          <Pressable
            accessibilityLabel="查看原图"
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              onOpenViewer(image);
            }}
            style={({ pressed }) => [styles.focusFrontImageWrap, pressed && styles.pressed]}
          >
            <SecureImage
              contentFit="contain"
              space={space}
              style={StyleSheet.absoluteFill}
              transition={0}
              uri={uri}
            />
          </Pressable>

          {/* Bottom-left symmetric tactile inspection icon button */}
          {onOpenTactile ? (
            <Pressable
              accessibilityLabel="实体把玩"
              hitSlop={10}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                onOpenTactile(image);
              }}
              style={({ pressed }) => [
                styles.focusCornerTactileBtn,
                { backgroundColor: theme.cardBg, borderColor: theme.hairline },
                pressed && styles.pressed,
              ]}
            >
              <Ionicons color={theme.inkPrimary} name="cube-outline" size={16} />
            </Pressable>
          ) : null}

          {/* Compact bottom-right corner flip icon button */}
          <Pressable
            accessibilityLabel="翻至背面"
            hitSlop={10}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              setFlipped(true);
            }}
            style={({ pressed }) => [
              styles.focusCornerFlipBtn,
              { backgroundColor: theme.cardBg, borderColor: theme.hairline },
              pressed && styles.pressed,
            ]}
          >
            <Ionicons color={theme.inkPrimary} name="repeat-outline" size={16} />
          </Pressable>
        </Animated.View>

        <Animated.View
          pointerEvents={flipped ? 'auto' : 'none'}
          style={[styles.focusFace, backStyle]}
        >
          <ZinePostcardBackFace
            active={flipped}
            image={image}
            ipName={ipName}
            onFlipBack={() => setFlipped(false)}
            onNoteEditingChange={onNoteEditingChange}
            onNoteUpdated={onNoteUpdated}
            onOpenViewer={onOpenViewer}
            onToast={onToast}
            plateLabel={plateLabel}
            space={space}
            theme={theme}
          />
        </Animated.View>
      </View>

      <Pressable
        accessibilityLabel="关闭预览卡片"
        onPress={onClose}
        style={({ pressed }) => [styles.focusClosePill, pressed && styles.pressed]}
      >
        <Ionicons color="#F4F4F2" name="close" size={18} />
        <Text style={styles.focusCloseText}>返回画册</Text>
      </Pressable>
    </View>
  );
});

export interface ZineMonographReaderModalProps {
  visible: boolean;
  ipId?: number | null;
  groupId?: number | null;
  tagId?: number | null;
  ipName: string;
  coverImageId?: number | null;
  space: PixorySpace;
  onClose: () => void;
  /** Opens ImageViewerScreen WITHOUT closing this modal (RouteFocusContext lossless suspension). */
  onOpenImage: (image: ZineImageAsset) => void;
  onMutated?: () => void;
  onToast: (message: string) => void;
}

export const ZineMonographReaderModal = memo(function ZineMonographReaderModal({
  visible,
  ipId,
  groupId,
  tagId,
  ipName,
  coverImageId,
  space,
  onClose,
  onOpenImage,
  onMutated,
  onToast,
}: ZineMonographReaderModalProps) {
  const insets = useSafeAreaInsets();
  const { width: stageWidth, height: stageHeight } = useWindowDimensions();

  const reducedMotion = useReducedMotion();
  const isRouteFocused = useRouteFocus();

  // Strictly component-lifecycle state — zero module-level cache for privacy isolation
  const [poolImages, setPoolImages] = useState<ImageListItem[]>([]);
  const [book, setBook] = useState<ZineBook | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [pageIndex, setPageIndex] = useState(0);
  const [volumeIndex, setVolumeIndex] = useState(0);
  const [editionMode, setEditionMode] = useState<ZineEditionMode>('volume');
  const [isVolumePopoverOpen, setIsVolumePopoverOpen] = useState(false);
  const [paperSelection, setPaperSelection] = useState<ZinePaperSelection>('chromatic');
  const [chromaticPaperPool, setChromaticPaperPool] = useState<ZinePaperFinish[]>(() => [
    ...DEFAULT_ZINE_CHROMATIC_POOL,
  ]);
  const [isPaperPoolPopoverOpen, setIsPaperPoolPopoverOpen] = useState(false);
  const [paperPoolAnchorX, setPaperPoolAnchorX] = useState<number | null>(null);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [isPageFlipped, setIsPageFlipped] = useState(false);
  const [focusedImage, setFocusedImage] = useState<ZineImageAsset | null>(null);
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [tactilePreviewImage, setTactilePreviewImage] = useState<ZineImageAsset | null>(null);
  const [isEditingBackNote, setIsEditingBackNote] = useState(false);

  // WP2 Auto-Play Exhibition state
  const [isAutoPlaying, setIsAutoPlaying] = useState(false);
  const [autoPlaySeconds, setAutoPlaySeconds] =
    useState<ZineAutoPlayIntervalSec>(ZINE_AUTOPLAY_DEFAULT_S);
  const [isAutoPlayPopoverOpen, setIsAutoPlayPopoverOpen] = useState(false);
  const [autoPlayAnchorX, setAutoPlayAnchorX] = useState<number | null>(null);
  const [isAppActive, setIsAppActive] = useState(() => AppState.currentState === 'active');
  const [isGestureActive, setIsGestureActive] = useState(false);
  const [isPageTurnAnimating, setIsPageTurnAnimating] = useState(false);
  const [readyPageVersion, setReadyPageVersion] = useState(0);
  const [failsafeReadyPageId, setFailsafeReadyPageId] = useState<string | null>(null);
  const [manualTurnNonce, setManualTurnNonce] = useState(0);
  const [chromeActivityNonce, setChromeActivityNonce] = useState(0);
  const [multiWhisperTextVisible, setMultiWhisperTextVisible] = useState(false);

  const markChildTouchStart = useCallback(() => {
    lastChildPressAtRef.current = Date.now();
  }, []);

  const bumpChromeIdleTimer = useCallback(() => {
    setChromeActivityNonce((n) => n + 1);
  }, []);

  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;
  const coverImageIdRef = useRef(coverImageId);
  coverImageIdRef.current = coverImageId;
  const ipNameRef = useRef(ipName);
  ipNameRef.current = ipName;
  const pageIndexRef = useRef(0);
  pageIndexRef.current = pageIndex;
  const bookRef = useRef<ZineBook | null>(null);
  bookRef.current = book;
  const chromeVisibleRef = useRef(chromeVisible);
  chromeVisibleRef.current = chromeVisible;
  const lastChildPressAtRef = useRef(0);
  const isAutoPlayingRef = useRef(false);
  isAutoPlayingRef.current = isAutoPlaying;
  const lastSessionSeedRef = useRef(0);
  const hasShownMultiWhisperRef = useRef(false);
  const multiWhisperTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const readyPageIdsRef = useRef<Set<string>>(new Set());
  const autoPlayCycleKeyRef = useRef('');
  const prevPagePaperMapRef = useRef<Record<string, ZinePaperFinish>>({});
  const prevPaperPoolKeyRef = useRef<string>('');
  const currentPageIdRef = useRef<string | null>(null);
  const timerBtnRef = useRef<View | null>(null);
  const chromaticBtnRef = useRef<View | null>(null);
  const countdownRemainingMsRef = useRef(ZINE_AUTOPLAY_DEFAULT_S * 1000);
  const countdownStartedAtRef = useRef<number | null>(null);

  // Continuous page cursor — NEVER reset across turns (mathematically 0-frame flash)
  const scrollProgressSV = useSharedValue(0);
  const dragStartProgressSV = useSharedValue(0);
  const pageCountSV = useSharedValue(0);
  const gestureLockedSV = useSharedValue(false);
  const autoPlayProgressSV = useSharedValue(0);
  const chromeSlideSV = useSharedValue(1);
  // Tactile vertical swipe-up to export postcard progress (0..1, strictly UI-thread driven)
  const panActiveSV = useSharedValue(false);
  const exportPullSV = useSharedValue(0);
  const exportPullActiveSV = useSharedValue(false);
  const exportPullCrossedSV = useSharedValue(false);
  const [isExportPullReady, setIsExportPullReady] = useState(false);

  const pageCount = book?.pages.length ?? 0;

  useEffect(() => {
    pageCountSV.value = pageCount;
  }, [pageCount, pageCountSV]);

  useEffect(() => {
    gestureLockedSV.value =
      isPageFlipped ||
      isEditingBackNote ||
      isVolumePopoverOpen ||
      focusedImage !== null ||
      isExportModalOpen ||
      isAutoPlayPopoverOpen ||
      isPaperPoolPopoverOpen;
  }, [
    focusedImage,
    gestureLockedSV,
    isAutoPlayPopoverOpen,
    isEditingBackNote,
    isExportModalOpen,
    isPageFlipped,
    isPaperPoolPopoverOpen,
    isVolumePopoverOpen,
  ]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      setIsAppActive(nextState === 'active');
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    void loadZineExportPreferences(space).then((prefs) => {
      if (!cancelled) {
        setAutoPlaySeconds(prefs.autoPlaySeconds);
        countdownRemainingMsRef.current = prefs.autoPlaySeconds * 1000;
        setPaperSelection(prefs.paperSelection);
        setChromaticPaperPool(prefs.chromaticPaperPool);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [space, visible]);

  useEffect(() => {
    return () => {
      cancelAnimation(autoPlayProgressSV);
      if (multiWhisperTimerRef.current) {
        clearTimeout(multiWhisperTimerRef.current);
        multiWhisperTimerRef.current = null;
      }
      if (space === 'personal') {
        lastSessionSeedRef.current = 0;
        clearPersonalZineExportPreferences();
      }
    };
  }, [autoPlayProgressSV, space]);

  // Load images-only pool strictly inside component lifecycle via runWithDatabaseSpace
  useEffect(() => {
    if (!visible) {
      if (space === 'personal') {
        lastSessionSeedRef.current = 0;
        clearPersonalZineExportPreferences();
        setPaperSelection('chromatic');
        setChromaticPaperPool([...DEFAULT_ZINE_CHROMATIC_POOL]);
      }
      prevPagePaperMapRef.current = {};
      prevPaperPoolKeyRef.current = '';
      hasShownMultiWhisperRef.current = false;
      setMultiWhisperTextVisible(false);
      if (multiWhisperTimerRef.current) {
        clearTimeout(multiWhisperTimerRef.current);
        multiWhisperTimerRef.current = null;
      }
      readyPageIdsRef.current.clear();
      setPoolImages([]);
      setBook(null);
      setPageIndex(0);
      setIsPageFlipped(false);
      setFocusedImage(null);
      setIsExportModalOpen(false);
      setIsAutoPlaying(false);
      setIsAutoPlayPopoverOpen(false);
      setIsPaperPoolPopoverOpen(false);
      setIsVolumePopoverOpen(false);
      setIsEditingBackNote(false);
      setEditionMode('volume');
      setIsGestureActive(false);
      setIsPageTurnAnimating(false);
      setFailsafeReadyPageId(null);
      setChromeVisible(true);
      cancelAnimation(autoPlayProgressSV);
      autoPlayProgressSV.value = 0;
      scrollProgressSV.value = 0;
      return;
    }

    let cancelled = false;
    prevPagePaperMapRef.current = {};
    prevPaperPoolKeyRef.current = '';
    readyPageIdsRef.current.clear();
    setIsLoading(true);
    setVolumeIndex(0);
    setEditionMode('volume');
    setIsVolumePopoverOpen(false);
    setIsEditingBackNote(false);
    setPageIndex(0);
    setIsPageFlipped(false);
    setFocusedImage(null);
    setIsExportModalOpen(false);
    setIsAutoPlaying(false);
    setIsAutoPlayPopoverOpen(false);
    setIsPaperPoolPopoverOpen(false);
    setFailsafeReadyPageId(null);
    scrollProgressSV.value = 0;

    void (async () => {
      try {
        const scopeSeedKey =
          (ipId ?? 0) * 1009 + (groupId ?? 0) * 313 + (tagId ?? 0) * 97;
        const collected: ImageListItem[] = [];
        await runWithDatabaseSpace(space, async (db) => {
          let offset = 0;
          for (let page = 0; page < MAX_ZINE_FETCH_PAGES; page += 1) {
            const res = await imageRepository.findFilteredPage(db, {
              ...(ipId != null ? { ipId } : {}),
              ...(groupId != null ? { groupId } : {}),
              ...(tagId != null ? { tagId } : {}),
              mediaType: 'image',
              orderBy: 'createdAtDesc',
              limit: ZINE_FETCH_PAGE_SIZE,
              offset,
            });
            collected.push(...res.items);
            if (!res.hasMore || res.items.length < ZINE_FETCH_PAGE_SIZE) {
              break;
            }
            offset += res.items.length;
          }
        });

        if (cancelled) return;
        setPoolImages(collected);
        const sessionSeed = createZineSessionSeed(scopeSeedKey, lastSessionSeedRef.current);
        lastSessionSeedRef.current = sessionSeed;
        const built = buildZineBook({
          ipName: ipNameRef.current,
          images: collected,
          coverImageId: coverImageIdRef.current,
          seed: sessionSeed,
          editionMode: 'volume',
          volumeIndex: 0,
          maxImagesPerVolume: ZINE_MAX_IMAGES_PER_VOLUME,
        });
        setBook(built);
      } catch (error) {
        if (!cancelled) {
          onToastRef.current(
            error instanceof Error ? `画册加载失败：${error.message}` : '画册加载失败',
          );
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [groupId, ipId, scrollProgressSV, space, tagId, visible]);

  // Prefetch nearby thumbnails first + immediate neighbors for normal space without saturating Android Glide pool
  useEffect(() => {
    if (!visible || !book || space === 'personal') return;
    const thumbUrls: string[] = [];
    const primaryUrls: string[] = [];
    for (const offset of [-1, 1, 2]) {
      const targetPage = book.pages[pageIndex + offset];
      if (!targetPage) continue;
      for (const img of targetPage.images) {
        if (img.thumbnailFileUri) {
          thumbUrls.push(img.thumbnailFileUri);
        }
        const uri = img.originalFileUri || img.coverThumbnailFileUri;
        if (uri && uri !== img.thumbnailFileUri) {
          primaryUrls.push(uri);
        }
      }
    }
    const urls = [...thumbUrls, ...primaryUrls];
    if (urls.length > 0) {
      void ExpoImage.prefetch(urls).catch(() => undefined);
    }
  }, [book, pageIndex, space, visible]);

  // Reconcile surviving images when returning from ImageViewerScreen via RouteFocusContext
  const reconcileOnResume = useCallback(async () => {
    const currentBook = bookRef.current;
    if (!currentBook || currentBook.pages.length === 0) return;
    const allIds = new Set<number>();
    for (const page of currentBook.pages) {
      for (const img of page.images) {
        allIds.add(img.id);
      }
    }
    if (allIds.size === 0) return;

    try {
      const liveItems = await runWithDatabaseSpace(space, (db) =>
        imageRepository.findByIds(db, Array.from(allIds), { mediaType: 'image' }),
      );
      const liveById = new Map<number, ZineImageAsset>(liveItems.map((item) => [item.id, item]));
      const reconciled = reconcileZineBookAfterResume(currentBook, liveById, pageIndexRef.current);

      if (reconciled.book.pages.length === 0) {
        onMutated?.();
        onClose();
        return;
      }

      setBook(reconciled.book);
      if (reconciled.nextPageIndex !== pageIndexRef.current) {
        setPageIndex(reconciled.nextPageIndex);
        scrollProgressSV.value = reconciled.nextPageIndex;
      }
      if (reconciled.removedCount > 0 || liveItems.length > 0) {
        const deletedIds = new Set<number>();
        for (const id of allIds) {
          if (!liveById.has(id)) {
            deletedIds.add(id);
          }
        }
        const liveListById = new Map<number, ImageListItem>(
          liveItems.map((live) => [live.id, live]),
        );
        setPoolImages((prev) =>
          prev
            .filter((item) => !deletedIds.has(item.id))
            .map((item) => liveListById.get(item.id) ?? item),
        );
      }
      if (focusedImage && !liveById.has(focusedImage.id)) {
        setFocusedImage(null);
      } else if (focusedImage && liveById.has(focusedImage.id)) {
        setFocusedImage(liveById.get(focusedImage.id) ?? null);
      }
      if (reconciled.removedCount > 0) {
        onMutated?.();
      }
    } catch {
      // Non-critical silent reconciliation
    }
  }, [focusedImage, onClose, onMutated, scrollProgressSV, space]);

  useOnRouteResume(visible, () => {
    void reconcileOnResume();
  });

  // Commit pageIndex IMMEDIATELY upon page-turn decision (Guardrail #4: rapid swipes never stall or show blank white pages)
  const commitPageIndexImmediate = useCallback((nextIdx: number, playHaptic: boolean) => {
    if (playHaptic) {
      void Haptics.selectionAsync().catch(() => undefined);
    }
    setIsPageFlipped(false);
    setFocusedImage(null);
    setChromeActivityNonce((n) => n + 1);
    setPageIndex((prev) => {
      const total = bookRef.current?.pages.length ?? 0;
      if (total <= 0) return 0;
      const clamped = Math.max(0, Math.min(total - 1, nextIdx));
      return clamped === prev ? prev : clamped;
    });
  }, []);

  const markPageTurnSettled = useCallback(() => {
    setIsPageTurnAnimating(false);
  }, []);

  const animateToPage = useCallback(
    (targetIdx: number) => {
      const total = bookRef.current?.pages.length ?? 0;
      if (total <= 0) return;
      const clamped = Math.max(0, Math.min(total - 1, targetIdx));
      const changed = clamped !== pageIndexRef.current;
      commitPageIndexImmediate(clamped, changed);
      setIsPageTurnAnimating(true);
      scrollProgressSV.value = withSpring(clamped, PAGE_TURN_SPRING, (finished) => {
        if (finished) {
          runOnJS(markPageTurnSettled)();
        }
      });
    },
    [commitPageIndexImmediate, markPageTurnSettled, scrollProgressSV],
  );

  const handleTapZone = useCallback(
    (x: number, y: number) => {
      if (
        isPageFlipped ||
        isEditingBackNote ||
        isVolumePopoverOpen ||
        focusedImage !== null ||
        isExportModalOpen ||
        isAutoPlayPopoverOpen ||
        isPaperPoolPopoverOpen
      ) {
        return;
      }
      if (Date.now() - lastChildPressAtRef.current < 240) return;
      // Guardrail #4: When exhibition chrome is hidden, tapping anywhere wakes chrome first cleanly
      if (!chromeVisibleRef.current) {
        setChromeVisible(true);
        bumpChromeIdleTimer();
        return;
      }
      if (y < insets.top + 56) {
        bumpChromeIdleTimer();
        return;
      }
      // Manual toggle: clicking anywhere outside artwork/top toggles bottom+top chrome smoothly
      if (y > stageHeight - insets.bottom - 96) {
        setChromeVisible(false);
        return;
      }
      setChromeVisible(false);
      void x;
    },
    [
      bumpChromeIdleTimer,
      focusedImage,
      insets.bottom,
      insets.top,
      isAutoPlayPopoverOpen,
      isEditingBackNote,
      isExportModalOpen,
      isPageFlipped,
      isPaperPoolPopoverOpen,
      isVolumePopoverOpen,
      stageHeight,
    ],
  );

  // In-place current-page layout cycling (stays on exact page & persists override on this page)
  const handleCycleCurrentPageLayout = useCallback(() => {
    const currentBook = bookRef.current;
    if (!currentBook) return;
    const idx = pageIndexRef.current;
    const targetPage = currentBook.pages[idx];
    if (!targetPage || targetPage.template === 'colophon-end' || targetPage.images.length === 0) {
      return;
    }
    void Haptics.selectionAsync().catch(() => undefined);
    const updatedPage = cycleZinePageTemplate(targetPage);
    if (updatedPage === targetPage) return;
    setBook((prev) => {
      if (!prev) return prev;
      const nextPages = [...prev.pages];
      nextPages[idx] = updatedPage;
      return { ...prev, pages: nextPages };
    });
  }, []);

  const volumeSummaries = useMemo(
    () => buildZineVolumeSummaries(poolImages, ZINE_MAX_IMAGES_PER_VOLUME),
    [poolImages],
  );

  // Atomic volume / mix edition transition: resets cursor, stops auto-play, clears single-page overrides & flip state
  const handleSelectEdition = useCallback(
    (nextMode: ZineEditionMode, nextVolIndex: number) => {
      if (!book || poolImages.length === 0) return;
      void Haptics.selectionAsync().catch(() => undefined);
      const safeVol = Math.max(0, Math.min(Math.max(0, book.volumeCount - 1), nextVolIndex));
      prevPagePaperMapRef.current = {};
      prevPaperPoolKeyRef.current = '';
      readyPageIdsRef.current.clear();
      setEditionMode(nextMode);
      setVolumeIndex(safeVol);
      setIsVolumePopoverOpen(false);
      setIsEditingBackNote(false);
      setIsAutoPlaying(false);
      setIsAutoPlayPopoverOpen(false);
      setIsPaperPoolPopoverOpen(false);
      setIsPageFlipped(false);
      setFocusedImage(null);
      setFailsafeReadyPageId(null);
      setPageIndex(0);
      cancelAnimation(autoPlayProgressSV);
      autoPlayProgressSV.value = 0;
      scrollProgressSV.value = 0;
      const scopeSeedKey =
        (ipId ?? 0) * 1009 + (groupId ?? 0) * 313 + (tagId ?? 0) * 97;
      const nextSeed = createZineSessionSeed(scopeSeedKey, lastSessionSeedRef.current);
      lastSessionSeedRef.current = nextSeed;
      setBook(
        buildZineBook({
          ipName,
          images: poolImages,
          coverImageId: nextMode === 'volume' && safeVol === 0 ? coverImageId : null,
          seed: nextSeed,
          editionMode: nextMode,
          volumeIndex: safeVol,
          maxImagesPerVolume: ZINE_MAX_IMAGES_PER_VOLUME,
        }),
      );
      onToast(
        nextMode === 'mix'
          ? '已开启随机混编特辑'
          : `切换至 VOL.${String(safeVol + 1).padStart(2, '0')}`,
      );
    },
    [
      autoPlayProgressSV,
      book,
      coverImageId,
      groupId,
      ipId,
      ipName,
      onToast,
      poolImages,
      scrollProgressSV,
      tagId,
    ],
  );

  const handleOpenNextVolume = useCallback(() => {
    if (!book || book.volumeCount <= 1) return;
    const nextVol = (volumeIndex + 1) % book.volumeCount;
    handleSelectEdition('volume', nextVol);
  }, [book, handleSelectEdition, volumeIndex]);

  const handleOpenMixEdition = useCallback(() => {
    handleSelectEdition('mix', volumeIndex);
  }, [handleSelectEdition, volumeIndex]);

  const handlePanBeginJS = useCallback(() => {
    setIsGestureActive(true);
    setIsPageTurnAnimating(false);
  }, []);

  const handlePanEndCommitJS = useCallback(() => {
    setIsGestureActive(false);
    setIsPageTurnAnimating(true);
    setManualTurnNonce((n) => n + 1);
  }, []);

  const handlePanFinalizeJS = useCallback(() => {
    setIsGestureActive(false);
  }, []);

  const handleExportPullHapticJS = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    setIsExportPullReady(true);
  }, []);

  const handleExportPullUncrossJS = useCallback(() => {
    setIsExportPullReady(false);
  }, []);

  const handleOpenExportFromSwipeUpJS = useCallback(() => {
    lastChildPressAtRef.current = Date.now();
    bumpChromeIdleTimer();
    setIsExportPullReady(false);
    setIsGestureActive(false);
    setIsPaperPoolPopoverOpen(false);
    setIsAutoPlayPopoverOpen(false);
    setIsVolumePopoverOpen(false);
    setIsExportModalOpen(true);
  }, [bumpChromeIdleTimer]);

  const handleExportPullFinalizeJS = useCallback(() => {
    setIsExportPullReady(false);
    setIsGestureActive(false);
  }, []);

  const currentPage = book?.pages[pageIndex] ?? null;
  currentPageIdRef.current = currentPage?.pageId ?? null;
  const canMutateOrExportPage = Boolean(
    currentPage &&
      currentPage.template !== 'colophon-end' &&
      currentPage.template !== 'chapter-opener' &&
      currentPage.images.length > 0,
  );
  const canSwipeUpToExport =
    canMutateOrExportPage &&
    !isPageFlipped &&
    focusedImage === null &&
    !isExportModalOpen &&
    !isEditingBackNote &&
    !isVolumePopoverOpen &&
    !isPaperPoolPopoverOpen &&
    !isAutoPlayPopoverOpen &&
    !isPageTurnAnimating;

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(
          !isEditingBackNote &&
            !isVolumePopoverOpen &&
            !isPaperPoolPopoverOpen &&
            !isAutoPlayPopoverOpen,
        )
        .activeOffsetX([-10, 10])
        .failOffsetY([-22, 22])
        .onStart(() => {
          if (gestureLockedSV.value) return;
          panActiveSV.value = true;
          cancelAnimation(scrollProgressSV);
          dragStartProgressSV.value = scrollProgressSV.value;
          runOnJS(handlePanBeginJS)();
        })
        .onUpdate((event) => {
          if (gestureLockedSV.value || !panActiveSV.value) return;
          const maxIndex = Math.max(0, pageCountSV.value - 1);
          const rawNext = dragStartProgressSV.value - event.translationX / Math.max(1, stageWidth);
          // Clamp to at most ±1 page per gesture + subtle edge rubber-band
          const minBound = Math.max(-0.18, Math.floor(dragStartProgressSV.value) - 1);
          const maxBound = Math.min(maxIndex + 0.18, Math.ceil(dragStartProgressSV.value) + 1);
          let clamped = Math.max(minBound, Math.min(maxBound, rawNext));
          if (clamped < 0) {
            clamped = clamped * 0.25;
          } else if (clamped > maxIndex) {
            clamped = maxIndex + (clamped - maxIndex) * 0.25;
          }
          scrollProgressSV.value = clamped;
        })
        .onEnd((event) => {
          if (gestureLockedSV.value || !panActiveSV.value) return;
          panActiveSV.value = false;
          const maxIndex = Math.max(0, pageCountSV.value - 1);
          const startPage = Math.round(dragStartProgressSV.value);
          const delta = scrollProgressSV.value - startPage;
          const vx = event.velocityX;

          let target = startPage;
          if (delta > 0.2 || vx < -360) {
            target = Math.min(maxIndex, startPage + 1);
          } else if (delta < -0.2 || vx > 360) {
            target = Math.max(0, startPage - 1);
          }

          const changed = target !== startPage;
          runOnJS(handlePanEndCommitJS)();
          // Immediately commit pageIndex so rapid consecutive swipes mount target ±2 pages without blank flash
          runOnJS(commitPageIndexImmediate)(target, changed);
          scrollProgressSV.value = withSpring(target, PAGE_TURN_SPRING, (finished) => {
            if (finished) {
              runOnJS(markPageTurnSettled)();
            }
          });
        })
        .onFinalize(() => {
          if (!panActiveSV.value) return;
          panActiveSV.value = false;
          const settleTarget = Math.max(
            0,
            Math.min(Math.max(0, pageCountSV.value - 1), Math.round(scrollProgressSV.value)),
          );
          scrollProgressSV.value = withSpring(settleTarget, PAGE_TURN_SPRING);
          runOnJS(handlePanFinalizeJS)();
        }),
    [
      commitPageIndexImmediate,
      dragStartProgressSV,
      gestureLockedSV,
      handlePanBeginJS,
      handlePanEndCommitJS,
      handlePanFinalizeJS,
      isAutoPlayPopoverOpen,
      isEditingBackNote,
      isPaperPoolPopoverOpen,
      isVolumePopoverOpen,
      markPageTurnSettled,
      pageCountSV,
      panActiveSV,
      scrollProgressSV,
      stageWidth,
    ],
  );

  const swipeUpExportGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(canSwipeUpToExport)
        .activeOffsetY([-18, 9999])
        .failOffsetX([-14, 14])
        .onStart(() => {
          if (gestureLockedSV.value) return;
          exportPullActiveSV.value = true;
          cancelAnimation(exportPullSV);
          exportPullCrossedSV.value = false;
          runOnJS(handlePanBeginJS)();
        })
        .onUpdate((event) => {
          if (gestureLockedSV.value || !exportPullActiveSV.value) return;
          const up = Math.max(0, -event.translationY);
          exportPullSV.value = Math.min(1, up / 96);
          const ready = up >= 68;
          if (ready && !exportPullCrossedSV.value) {
            exportPullCrossedSV.value = true;
            runOnJS(handleExportPullHapticJS)();
          } else if (!ready && exportPullCrossedSV.value) {
            exportPullCrossedSV.value = false;
            runOnJS(handleExportPullUncrossJS)();
          }
        })
        .onEnd((event) => {
          if (gestureLockedSV.value || !exportPullActiveSV.value) return;
          exportPullActiveSV.value = false;
          const triggered = event.translationY <= -68 || event.velocityY <= -520;
          exportPullCrossedSV.value = false;
          if (triggered) {
            if (event.translationY > -68) {
              runOnJS(handleExportPullHapticJS)();
            }
            exportPullSV.value = withTiming(0, {
              duration: 160,
              easing: Easing.out(Easing.quad),
            });
            runOnJS(handleOpenExportFromSwipeUpJS)();
          } else {
            exportPullSV.value = withSpring(0, { damping: 20, stiffness: 280, mass: 0.7 });
            runOnJS(handleExportPullFinalizeJS)();
          }
        })
        .onFinalize(() => {
          // Only clean up when this gesture actually activated and was cancelled before onEnd;
          // prevents losing race to horizontal pan/tap from resetting isGestureActive mid-turn or stomping onEnd animation.
          if (!exportPullActiveSV.value) return;
          exportPullActiveSV.value = false;
          exportPullCrossedSV.value = false;
          if (exportPullSV.value > 0) {
            exportPullSV.value = withSpring(0, { damping: 20, stiffness: 280, mass: 0.7 });
          }
          runOnJS(handleExportPullFinalizeJS)();
        }),
    [
      canSwipeUpToExport,
      exportPullActiveSV,
      exportPullCrossedSV,
      exportPullSV,
      gestureLockedSV,
      handleExportPullFinalizeJS,
      handleExportPullHapticJS,
      handleExportPullUncrossJS,
      handleOpenExportFromSwipeUpJS,
      handlePanBeginJS,
    ],
  );

  const stagePullAnimStyle = useAnimatedStyle(() => {
    if (exportPullSV.value <= 0.001) {
      return { transform: [] };
    }
    return {
      transform: [
        { translateY: interpolate(exportPullSV.value, [0, 1], [0, -28], Extrapolation.CLAMP) },
        { scale: interpolate(exportPullSV.value, [0, 1], [1, 0.965], Extrapolation.CLAMP) },
      ],
    };
  });

  const exportPullPillAnimStyle = useAnimatedStyle(() => ({
    opacity: interpolate(exportPullSV.value, [0.08, 0.42], [0, 1], Extrapolation.CLAMP),
    transform: [
      { translateY: interpolate(exportPullSV.value, [0, 1], [18, -8], Extrapolation.CLAMP) },
    ],
  }));

  const tapGesture = useMemo(
    () =>
      Gesture.Tap()
        .numberOfTaps(1)
        .maxDuration(240)
        .onEnd((event) => {
          if (gestureLockedSV.value) return;
          runOnJS(handleTapZone)(event.x, event.y);
        }),
    [gestureLockedSV, handleTapZone],
  );

  const composedGesture = useMemo(
    () => Gesture.Race(panGesture, swipeUpExportGesture, tapGesture),
    [panGesture, swipeUpExportGesture, tapGesture],
  );

  // Unified `.map()` 5-slot pre-mounted window [pageIndex - 2 .. pageIndex + 2]
  // with immutable absolute `slotIndex` & `key={page.pageId}` -> 0 blank screens on rapid swipes!
  const visibleSlots = useMemo(() => {
    if (!book || book.pages.length === 0) return [];
    const list: Array<{ slotIndex: number; page: ZinePage }> = [];
    for (const offset of [-2, -1, 0, 1, 2] as const) {
      const idx = pageIndex + offset;
      if (idx >= 0 && idx < book.pages.length) {
        list.push({ slotIndex: idx, page: book.pages[idx] });
      }
    }
    return list;
  }, [book, pageIndex]);

  // Pre-assign deterministic non-repeating per-page finishes for the entire session so incoming pages
  // are already color-locked before swiping and NEVER flicker mid-turn.
  // When the user edits the color pool live, ONLY the visible page stays locked while all other pages
  // immediately redistribute across the updated pool so newly added colors appear right on the next swipe!
  const pagePaperMap = useMemo(() => {
    const pages = book?.pages ?? [];
    if (pages.length === 0) {
      prevPagePaperMapRef.current = {};
      prevPaperPoolKeyRef.current = '';
      return {} as Record<string, ZinePaperFinish>;
    }
    const poolKey = chromaticPaperPool.join(',');
    const poolChangedMidSession =
      prevPaperPoolKeyRef.current !== '' && prevPaperPoolKeyRef.current !== poolKey;
    const pageMoods: Record<string, ZinePageMoodProfile> = {};
    for (const pg of pages) {
      const hex = pg.accentHexes[0] ?? pg.images[0]?.dominantHex;
      if (!hex || !hex.startsWith('#') || (hex.length !== 7 && hex.length !== 4)) continue;
      const fullHex =
        hex.length === 4
          ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`
          : hex;
      const r = Number.parseInt(fullHex.slice(1, 3), 16);
      const g = Number.parseInt(fullHex.slice(3, 5), 16);
      const b = Number.parseInt(fullHex.slice(5, 7), 16);
      if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) continue;
      const lab = srgbToOklab(r, g, b);
      const lch = oklabToOklch(lab.l, lab.a, lab.b);
      pageMoods[pg.pageId] = { avgL: lab.l, avgA: lab.a, avgB: lab.b, avgC: lch.c };
    }
    const nextMap = assignZineBookPagePapers(pages, chromaticPaperPool, book?.seed ?? 1, {
      prevMap: prevPagePaperMapRef.current,
      redistributeOthers: poolChangedMidSession,
      anchorPageId: poolChangedMidSession ? currentPageIdRef.current : null,
      pageMoods,
    });
    prevPagePaperMapRef.current = nextMap;
    prevPaperPoolKeyRef.current = poolKey;
    return nextMap;
  }, [book?.pages, book?.seed, chromaticPaperPool]);

  const activePaperFinish: ZinePaperFinish =
    paperSelection === 'chromatic'
      ? (currentPage ? pagePaperMap[currentPage.pageId] : undefined) ??
        chromaticPaperPool[0] ??
        'warm'
      : paperSelection;
  const theme = ZINE_PAPER_THEMES[activePaperFinish];

  // Show multi-image focus whisper once per session on the first multi-image spread, then auto-dismiss after 3s
  useEffect(() => {
    if (
      !visible ||
      hasShownMultiWhisperRef.current ||
      !currentPage ||
      currentPage.images.length <= 1
    ) {
      return;
    }
    hasShownMultiWhisperRef.current = true;
    setMultiWhisperTextVisible(true);
    if (multiWhisperTimerRef.current) {
      clearTimeout(multiWhisperTimerRef.current);
    }
    multiWhisperTimerRef.current = setTimeout(() => {
      multiWhisperTimerRef.current = null;
      setMultiWhisperTextVisible(false);
    }, 3000);
  }, [currentPage, visible]);

  const handlePageReady = useCallback((pageId: string) => {
    if (readyPageIdsRef.current.has(pageId)) return;
    readyPageIdsRef.current.add(pageId);
    setReadyPageVersion((v) => v + 1);
  }, []);

  const currentPageId = currentPage?.pageId ?? null;
  const isCurrentPageReady = Boolean(
    currentPage &&
      (currentPage.template === 'colophon-end' ||
        failsafeReadyPageId === currentPage.pageId ||
        readyPageIdsRef.current.has(currentPage.pageId)),
  );
  void readyPageVersion;

  // 600ms failsafe so auto-play never stalls indefinitely if an artwork decode hangs
  useEffect(() => {
    if (!visible || !isAutoPlaying || !currentPageId || isCurrentPageReady || isPageTurnAnimating) {
      return;
    }
    const timer = setTimeout(() => {
      setFailsafeReadyPageId(currentPageId);
    }, ZINE_IMAGE_READY_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, [currentPageId, isAutoPlaying, isCurrentPageReady, isPageTurnAnimating, visible]);

  // Auto-hide chrome smoothly after 10 seconds of idle inactivity (or 2.5s during exhibition auto-play)
  useEffect(() => {
    if (
      !visible ||
      !chromeVisible ||
      isAutoPlayPopoverOpen ||
      isPaperPoolPopoverOpen ||
      isVolumePopoverOpen ||
      isEditingBackNote ||
      isPageFlipped ||
      focusedImage !== null ||
      isExportModalOpen
    ) {
      return;
    }
    const timeoutMs = isAutoPlaying ? ZINE_CHROME_AUTOHIDE_MS : ZINE_IDLE_CHROME_AUTOHIDE_MS;
    const timer = setTimeout(() => {
      setChromeVisible(false);
    }, timeoutMs);
    return () => clearTimeout(timer);
  }, [
    chromeActivityNonce,
    chromeVisible,
    focusedImage,
    isAutoPlayPopoverOpen,
    isAutoPlaying,
    isEditingBackNote,
    isExportModalOpen,
    isPageFlipped,
    isPaperPoolPopoverOpen,
    isVolumePopoverOpen,
    visible,
  ]);

  const showTopChrome = chromeVisible && !focusedImage && !isExportModalOpen;
  const showBottomChrome = Boolean(
    chromeVisible && !isPageFlipped && !focusedImage && !isExportModalOpen && book && book.pages.length > 0,
  );

  useEffect(() => {
    chromeSlideSV.value = withTiming(showTopChrome ? 1 : 0, {
      duration: reducedMotion ? 0 : 240,
      easing: Easing.out(Easing.cubic),
    });
  }, [chromeSlideSV, reducedMotion, showTopChrome]);

  const topChromeAnimStyle = useAnimatedStyle(() => ({
    opacity: chromeSlideSV.value,
    transform: [
      { translateY: interpolate(chromeSlideSV.value, [0, 1], [-56, 0], Extrapolation.CLAMP) },
    ],
  }));

  const bottomChromeAnimStyle = useAnimatedStyle(() => ({
    opacity: chromeSlideSV.value,
    transform: [
      { translateY: interpolate(chromeSlideSV.value, [0, 1], [76, 0], Extrapolation.CLAMP) },
    ],
  }));

  const autoPlayStep = resolveNextAutoPlayStep(pageIndex, pageCount);

  useEffect(() => {
    if (
      visible &&
      isAutoPlaying &&
      pageCount > 0 &&
      autoPlayStep.action === 'stop' &&
      !isPageTurnAnimating
    ) {
      setIsAutoPlaying(false);
      cancelAnimation(autoPlayProgressSV);
      autoPlayProgressSV.value = 0;
    }
  }, [
    autoPlayProgressSV,
    autoPlayStep.action,
    isAutoPlaying,
    isPageTurnAnimating,
    pageCount,
    visible,
  ]);

  const isAutoPlayPaused =
    !isAutoPlaying ||
    shouldPauseAutoPlay({
      visible,
      isLoading: isLoading || !isCurrentPageReady,
      isPageFlipped,
      isFocusedImageOpen: focusedImage !== null,
      isExportModalOpen,
      isAppActive,
      isRouteFocused,
      isGestureActive,
      isPopoverOpen:
        isAutoPlayPopoverOpen ||
        isPaperPoolPopoverOpen ||
        isVolumePopoverOpen ||
        isEditingBackNote,
      isPageTurnAnimating,
    });

  useEffect(() => {
    if (!visible || !isAutoPlaying || autoPlayStep.action !== 'advance') {
      autoPlayCycleKeyRef.current = '';
      countdownRemainingMsRef.current = autoPlaySeconds * 1000;
      countdownStartedAtRef.current = null;
      cancelAnimation(autoPlayProgressSV);
      autoPlayProgressSV.value = 0;
      return;
    }

    const cycleKey = `${pageIndex}:${autoPlaySeconds}:${manualTurnNonce}`;
    if (autoPlayCycleKeyRef.current !== cycleKey) {
      autoPlayCycleKeyRef.current = cycleKey;
      countdownRemainingMsRef.current = autoPlaySeconds * 1000;
    }

    if (isAutoPlayPaused) {
      cancelAnimation(autoPlayProgressSV);
      return;
    }

    const totalMs = autoPlaySeconds * 1000;
    const remainingMs = Math.max(80, Math.min(totalMs, countdownRemainingMsRef.current));
    countdownStartedAtRef.current = Date.now();
    autoPlayProgressSV.value = remainingMs / totalMs;
    if (!reducedMotion) {
      autoPlayProgressSV.value = withTiming(0, {
        duration: remainingMs,
        easing: Easing.linear,
      });
    }

    const timer = setTimeout(() => {
      countdownRemainingMsRef.current = totalMs;
      countdownStartedAtRef.current = null;
      animateToPage(autoPlayStep.nextIndex);
    }, remainingMs);

    return () => {
      clearTimeout(timer);
      cancelAnimation(autoPlayProgressSV);
      if (countdownStartedAtRef.current !== null) {
        const elapsed = Math.max(0, Date.now() - countdownStartedAtRef.current);
        countdownRemainingMsRef.current = Math.max(0, remainingMs - elapsed);
        countdownStartedAtRef.current = null;
      }
    };
  }, [
    animateToPage,
    autoPlayProgressSV,
    autoPlaySeconds,
    autoPlayStep,
    isAutoPlayPaused,
    isAutoPlaying,
    manualTurnNonce,
    pageIndex,
    reducedMotion,
    visible,
  ]);

  const timerRingAnimatedProps = useAnimatedProps(() => ({
    strokeDashoffset: TIMER_RING_CIRCUMFERENCE * (1 - autoPlayProgressSV.value),
  }));

  const handleToggleAutoPlay = useCallback(() => {
    lastChildPressAtRef.current = Date.now();
    void Haptics.selectionAsync().catch(() => undefined);
    if (isAutoPlayingRef.current) {
      setIsAutoPlaying(false);
      return;
    }
    const total = bookRef.current?.pages.length ?? 0;
    if (total <= 1 || pageIndexRef.current >= total - 1) {
      onToast('已至末页，请先翻回前面页面');
      return;
    }
    setIsAutoPlaying(true);
  }, [onToast]);

  const handleClosePaperPoolPopover = useCallback(() => {
    lastChildPressAtRef.current = Date.now();
    bumpChromeIdleTimer();
    setIsPaperPoolPopoverOpen(false);
  }, [bumpChromeIdleTimer]);

  const handlePressChromaticOrb = useCallback(() => {
    lastChildPressAtRef.current = Date.now();
    bumpChromeIdleTimer();
    void Haptics.selectionAsync().catch(() => undefined);
    setIsAutoPlayPopoverOpen(false);

    if (isPaperPoolPopoverOpen) {
      setIsPaperPoolPopoverOpen(false);
      return;
    }

    if (paperSelection !== 'chromatic') {
      const nextPool = resolveChromaticEntryPool(chromaticPaperPool);
      setChromaticPaperPool(nextPool);
      setPaperSelection('chromatic');
      void saveZineExportPreferences(space, {
        paperSelection: 'chromatic',
        chromaticPaperPool: nextPool,
      });
    }

    if (chromaticBtnRef.current && typeof chromaticBtnRef.current.measureInWindow === 'function') {
      chromaticBtnRef.current.measureInWindow((x, _y, width) => {
        if (width > 0) {
          setPaperPoolAnchorX(x + width / 2);
        }
        setIsPaperPoolPopoverOpen(true);
      });
      return;
    }
    setIsPaperPoolPopoverOpen(true);
  }, [bumpChromeIdleTimer, chromaticPaperPool, isPaperPoolPopoverOpen, paperSelection, space]);

  const handleTogglePaperInPool = useCallback(
    (finish: ZinePaperFinish) => {
      lastChildPressAtRef.current = Date.now();
      bumpChromeIdleTimer();
      void Haptics.selectionAsync().catch(() => undefined);
      const { nextPool, nextSelection } = applyChromaticPoolToggle(chromaticPaperPool, finish);
      setChromaticPaperPool(nextPool);
      setPaperSelection(nextSelection);
      void saveZineExportPreferences(space, {
        paperSelection: nextSelection,
        chromaticPaperPool: nextPool,
      });
    },
    [bumpChromeIdleTimer, chromaticPaperPool, space],
  );

  const handleSelectOuterPaperFinish = useCallback(
    (finishId: ZinePaperFinish) => {
      lastChildPressAtRef.current = Date.now();
      bumpChromeIdleTimer();
      void Haptics.selectionAsync().catch(() => undefined);
      setIsPaperPoolPopoverOpen(false);
      setPaperSelection(finishId);
      void saveZineExportPreferences(space, { paperSelection: finishId });
    },
    [bumpChromeIdleTimer, space],
  );

  const handleOpenAutoPlayPopover = useCallback(() => {
    lastChildPressAtRef.current = Date.now();
    setIsPaperPoolPopoverOpen(false);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    if (timerBtnRef.current && typeof timerBtnRef.current.measureInWindow === 'function') {
      timerBtnRef.current.measureInWindow((x, _y, width) => {
        if (width > 0) {
          setAutoPlayAnchorX(x + width / 2);
        }
        setIsAutoPlayPopoverOpen(true);
      });
      return;
    }
    setIsAutoPlayPopoverOpen(true);
  }, []);

  const handleSelectAutoPlayInterval = useCallback(
    (seconds: ZineAutoPlayIntervalSec) => {
      setAutoPlaySeconds(seconds);
      countdownRemainingMsRef.current = seconds * 1000;
      void saveZineExportPreferences(space, { autoPlaySeconds: seconds });
      if (!isAutoPlayingRef.current) {
        const total = bookRef.current?.pages.length ?? 0;
        if (total > 1 && pageIndexRef.current < total - 1) {
          setIsAutoPlaying(true);
        }
      }
    },
    [space],
  );

  const handleNoteUpdated = useCallback(
    (imageId: number, nextNote: string | null) => {
      setPoolImages((prev) =>
        prev.map((item) => (item.id === imageId ? { ...item, note: nextNote } : item)),
      );
      setBook((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          pages: prev.pages.map((p) =>
            p.images.some((img) => img.id === imageId)
              ? {
                  ...p,
                  images: p.images.map((img) =>
                    img.id === imageId ? { ...img, note: nextNote, notes: nextNote } : img,
                  ),
                }
              : p,
          ),
        };
      });
      setFocusedImage((prev) =>
        prev && prev.id === imageId ? { ...prev, note: nextNote, notes: nextNote } : prev,
      );
      // Note edits persist to SQLite (bumping media epoch for detail/viewer reads) and sync in-place above;
      // intentionally do NOT invoke `onMutated()` so underlying gallery lists never reload or lose scroll position.
    },
    [],
  );

  // Navigate to ImageViewerScreen WITHOUT calling onClose() so RouteFocusContext suspends cleanly
  const handleOpenViewerPreservingStack = useCallback(
    (image: ZineImageAsset) => {
      onOpenImage(image);
    },
    [onOpenImage],
  );

  return (
    <InWindowModal
      animationType="fade"
      onRequestClose={() => {
        if (isVolumePopoverOpen) {
          setIsVolumePopoverOpen(false);
          return;
        }
        if (isPaperPoolPopoverOpen) {
          handleClosePaperPoolPopover();
          return;
        }
        if (isAutoPlayPopoverOpen) {
          setIsAutoPlayPopoverOpen(false);
          return;
        }
        if (isExportModalOpen) {
          setIsExportModalOpen(false);
          return;
        }
        if (focusedImage) {
          setFocusedImage(null);
          return;
        }
        if (isPageFlipped) {
          setIsPageFlipped(false);
          return;
        }
        onClose();
      }}
      visible={visible}
    >
      <View style={[styles.modalRoot, { backgroundColor: theme.bg }]}>
        {isLoading ? (
          <View style={styles.loadingStage}>
            <ActivityIndicator color={theme.inkSecondary} size="small" />
            <Text style={[styles.loadingText, { color: theme.inkSecondary }]}>正在装帧画册…</Text>
          </View>
        ) : !book || book.pages.length === 0 ? (
          <View style={styles.loadingStage}>
            <Ionicons color={theme.inkMuted} name="book-outline" size={28} />
            <Text style={[styles.emptyTitle, { color: theme.inkPrimary }]}>暂无可装帧的图片</Text>
            <Text style={[styles.emptyDesc, { color: theme.inkMuted }]}>
              画册模式仅收录图片作品，导入图片后即可生成实体限定画册。
            </Text>
            <Pressable
              onPress={onClose}
              style={({ pressed }) => [
                styles.emptyCloseBtn,
                { borderColor: theme.hairline },
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.emptyCloseText, { color: theme.inkPrimary }]}>返回 IP 详情</Text>
            </Pressable>
          </View>
        ) : (
          <GestureDetector gesture={composedGesture}>
            <View collapsable={false} style={styles.stageContainer}>
              <Animated.View collapsable={false} style={[styles.stagePullLayer, stagePullAnimStyle]}>
                {visibleSlots.map(({ page, slotIndex }) => {
                  const slotTheme =
                    paperSelection === 'chromatic'
                      ? ZINE_PAPER_THEMES[pagePaperMap[page.pageId] ?? activePaperFinish]
                      : theme;
                  return (
                    <ZinePageSlot
                      autoPlaySeconds={autoPlaySeconds}
                      book={book}
                      bottomInset={insets.bottom}
                      breathingActive={
                        isAutoPlaying &&
                        !chromeVisible &&
                        !reducedMotion &&
                        !isPageFlipped &&
                        !isPageTurnAnimating &&
                        !isGestureActive &&
                        !focusedImage &&
                        !isExportModalOpen &&
                        isRouteFocused &&
                        isAppActive
                      }
                      isCurrentPage={slotIndex === pageIndex}
                      isFlipped={isPageFlipped}
                      key={page.pageId}
                      onArtworkTouchStart={markChildTouchStart}
                      onFocusImage={(img) => {
                        lastChildPressAtRef.current = Date.now();
                        if (!chromeVisibleRef.current && isAutoPlayingRef.current) {
                          setChromeVisible(true);
                          bumpChromeIdleTimer();
                          return;
                        }
                        bumpChromeIdleTimer();
                        void Haptics.selectionAsync().catch(() => undefined);
                        setFocusedImage(img);
                      }}
                      onNextVolume={book.volumeCount > 1 ? handleOpenNextVolume : undefined}
                      onNoteEditingChange={setIsEditingBackNote}
                      onNoteUpdated={handleNoteUpdated}
                      onOpenViewer={handleOpenViewerPreservingStack}
                      onPageReady={handlePageReady}
                      onSwitchToMix={book.volumeCount > 1 ? handleOpenMixEdition : undefined}
                      onToast={onToast}
                      onToggleFlip={() => {
                        lastChildPressAtRef.current = Date.now();
                        if (!chromeVisibleRef.current) {
                          setChromeVisible(true);
                          return;
                        }
                        void Haptics.selectionAsync().catch(() => undefined);
                        setIsPageFlipped((prev) => !prev);
                      }}
                      page={page}
                      scrollProgressSV={scrollProgressSV}
                      slotIndex={slotIndex}
                      space={space}
                      stageHeight={stageHeight}
                      stageWidth={stageWidth}
                      theme={slotTheme}
                      topInset={insets.top}
                    />
                  );
                })}
              </Animated.View>

              {/* Floating pull-up export cue (strictly invisible at rest; fades in only while swiping up) */}
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.exportPullCueWrap,
                  { bottom: insets.bottom + 56 },
                  exportPullPillAnimStyle,
                ]}
              >
                <View
                  style={[
                    styles.exportPullCuePill,
                    {
                      backgroundColor: isExportPullReady ? theme.inkPrimary : theme.cardBg,
                      borderColor: theme.hairline,
                    },
                  ]}
                >
                  <Ionicons
                    color={isExportPullReady ? theme.bg : theme.inkPrimary}
                    name="arrow-up-outline"
                    size={13}
                  />
                  <Text
                    style={[
                      styles.exportPullCueText,
                      { color: isExportPullReady ? theme.bg : theme.inkPrimary },
                    ]}
                  >
                    {isExportPullReady ? '松手进入导出' : '上滑导出明信片'}
                  </Text>
                </View>
              </Animated.View>
            </View>
          </GestureDetector>
        )}

        {/* Minimalist floating top bar with smooth slide-down / slide-up transition */}
        <Animated.View
          pointerEvents={showTopChrome ? 'box-none' : 'none'}
          style={[styles.topChromeBar, { paddingTop: insets.top + 8 }, topChromeAnimStyle]}
        >
          <Pressable
            accessibilityLabel="关闭画册"
            hitSlop={10}
            onPress={onClose}
            style={({ pressed }) => [styles.topPlainIconBtn, pressed && styles.pressed]}
          >
            <Ionicons color={theme.inkPrimary} name="chevron-back" size={20} />
          </Pressable>

          <View style={styles.topCenterMeta}>
            <Text numberOfLines={1} style={[styles.topIpTitle, { color: theme.inkPrimary }]}>
              {ipName}
            </Text>
            {book && book.volumeCount > 1 ? (
              <Pressable
                accessibilityLabel="打开画册分册目录"
                accessibilityRole="button"
                accessibilityState={{ expanded: isVolumePopoverOpen }}
                hitSlop={8}
                onPress={() => {
                  bumpChromeIdleTimer();
                  setIsPaperPoolPopoverOpen(false);
                  setIsAutoPlayPopoverOpen(false);
                  setIsVolumePopoverOpen((prev) => !prev);
                }}
                style={({ pressed }) => [
                  styles.volumeBadge,
                  { borderColor: theme.hairline },
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.volumeBadgeText, { color: theme.inkSecondary }]}>
                  {editionMode === 'mix'
                    ? 'MIX'
                    : `VOL.${String(book.volumeIndex + 1).padStart(2, '0')}`}
                </Text>
                <Ionicons color={theme.inkMuted} name="chevron-down" size={10} />
              </Pressable>
            ) : null}
          </View>

          <Text style={[styles.pageCounterPlainText, { color: theme.inkSecondary }]}>
            {book ? `${String(pageIndex + 1).padStart(2, '0')}/${String(book.pages.length).padStart(2, '0')}` : '--'}
          </Text>
        </Animated.View>

        {/* Borderless, backgroundless, tightly spaced icon-only bottom bar with smooth bottom slide-up/down */}
        {book && book.pages.length > 0 ? (
          <Animated.View
            pointerEvents={showBottomChrome ? 'box-none' : 'none'}
            style={[
              styles.bottomChromeBar,
              { paddingBottom: insets.bottom + 14 },
              bottomChromeAnimStyle,
            ]}
          >
            <View style={styles.bottomSeamlessRow}>
              {/* Minimalist 4 dots: shimmering dynamic Chromatic orb + Warm / Cool / Obsidian */}
              <View style={styles.paperDotsGroup}>
                <View collapsable={false} ref={chromaticBtnRef}>
                  <Pressable
                    accessibilityLabel="纸张：彩色随机（点击展开色卡）"
                    accessibilityRole="button"
                    accessibilityState={{
                      selected: paperSelection === 'chromatic',
                      expanded: isPaperPoolPopoverOpen,
                    }}
                    hitSlop={6}
                    onPress={handlePressChromaticOrb}
                    style={[
                      styles.paperDotOuter,
                      paperSelection === 'chromatic' && { borderColor: theme.inkPrimary },
                    ]}
                  >
                    <ZineChromaticOrb
                      active={visible && isRouteFocused && showBottomChrome}
                      borderColor={theme.hairline}
                    />
                  </Pressable>
                </View>

                {ZINE_OUTER_BAR_PAPER_FINISHES.map((finishId) => {
                  const spec = ZINE_PAPER_THEMES[finishId];
                  const selected = paperSelection === finishId;
                  return (
                    <Pressable
                      accessibilityLabel={`纸张：${spec.label}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      hitSlop={6}
                      key={finishId}
                      onPress={() => handleSelectOuterPaperFinish(finishId)}
                      style={[
                        styles.paperDotOuter,
                        selected && { borderColor: theme.inkPrimary },
                      ]}
                    >
                      <View
                        style={[
                          styles.paperDotInner,
                          { backgroundColor: spec.swatchBg, borderColor: theme.hairline },
                        ]}
                      />
                    </Pressable>
                  );
                })}
              </View>

              {/* Hairline vertical divider separating paper dots from right-hand actions (360dp mis-tap guard) */}
              <View style={[styles.bottomBarDivider, { backgroundColor: theme.hairline }]} />

              {book.pages.length > 1 ? (
                <View collapsable={false} ref={timerBtnRef}>
                  <Pressable
                    accessibilityLabel={
                      isAutoPlaying ? `停止自动翻页（当前 ${autoPlaySeconds} 秒）` : '开启自动翻页（长按调档）'
                    }
                    delayLongPress={400}
                    hitSlop={10}
                    onLongPress={() => {
                      bumpChromeIdleTimer();
                      handleOpenAutoPlayPopover();
                    }}
                    onPress={() => {
                      bumpChromeIdleTimer();
                      handleToggleAutoPlay();
                    }}
                    style={({ pressed }) => [styles.seamlessIconBtn, pressed && styles.pressed]}
                  >
                    {isAutoPlaying ? (
                      <View pointerEvents="none" style={styles.timerRingWrap}>
                        <Svg height={TIMER_RING_SIZE} width={TIMER_RING_SIZE}>
                          <Circle
                            cx={TIMER_RING_SIZE / 2}
                            cy={TIMER_RING_SIZE / 2}
                            fill="none"
                            r={TIMER_RING_RADIUS}
                            stroke={theme.hairline}
                            strokeWidth={TIMER_RING_STROKE}
                          />
                          <AnimatedCircle
                            animatedProps={timerRingAnimatedProps}
                            cx={TIMER_RING_SIZE / 2}
                            cy={TIMER_RING_SIZE / 2}
                            fill="none"
                            origin={`${TIMER_RING_SIZE / 2}, ${TIMER_RING_SIZE / 2}`}
                            r={TIMER_RING_RADIUS}
                            rotation={-90}
                            stroke={theme.inkPrimary}
                            strokeDasharray={TIMER_RING_CIRCUMFERENCE}
                            strokeLinecap="round"
                            strokeWidth={TIMER_RING_STROKE}
                          />
                        </Svg>
                      </View>
                    ) : null}
                    <Ionicons
                      color={theme.inkPrimary}
                      name={isAutoPlaying ? 'timer' : 'timer-outline'}
                      size={18}
                    />
                    {isAutoPlaying ? (
                      <Text
                        pointerEvents="none"
                        style={[
                          styles.timerBadgeText,
                          { backgroundColor: theme.bg, color: theme.inkPrimary },
                        ]}
                      >
                        {autoPlaySeconds}
                      </Text>
                    ) : null}
                  </Pressable>
                </View>
              ) : null}

              {canMutateOrExportPage ? (
                <>
                  <Pressable
                    accessibilityLabel="切换当前页排版"
                    hitSlop={10}
                    onPress={() => {
                      lastChildPressAtRef.current = Date.now();
                      bumpChromeIdleTimer();
                      handleCycleCurrentPageLayout();
                    }}
                    style={({ pressed }) => [styles.seamlessIconBtn, pressed && styles.pressed]}
                  >
                    <Ionicons color={theme.inkPrimary} name="sync-outline" size={18} />
                  </Pressable>

                  <Pressable
                    accessibilityLabel="导出精致明信片"
                    hitSlop={10}
                    onPress={() => {
                      lastChildPressAtRef.current = Date.now();
                      bumpChromeIdleTimer();
                      void Haptics.selectionAsync().catch(() => undefined);
                      setIsExportModalOpen(true);
                    }}
                    style={({ pressed }) => [styles.seamlessIconBtn, pressed && styles.pressed]}
                  >
                    <Ionicons color={theme.inkPrimary} name="share-outline" size={18} />
                  </Pressable>
                </>
              ) : null}
            </View>
          </Animated.View>
        ) : null}

        {/* One-shot multi-image focus whisper (first encounter only, fades out cleanly after 3s) */}
        {multiWhisperTextVisible && !focusedImage && !isExportModalOpen ? (
          <View
            pointerEvents="none"
            style={[
              styles.multiWhisperPill,
              { backgroundColor: theme.cardBg, borderColor: theme.hairline, bottom: insets.bottom + 64 },
            ]}
          >
            <Text style={[styles.multiWhisperText, { color: theme.inkSecondary }]}>
              轻点任意画幅预览、翻面或看原图
            </Text>
          </View>
        ) : null}

        {/* Unified single & multi artwork spotlight preview card */}
        {focusedImage ? (
          <ZineArtworkPreviewCard
            image={focusedImage}
            ipName={ipName}
            onClose={() => {
              setIsEditingBackNote(false);
              setFocusedImage(null);
            }}
            onNoteEditingChange={setIsEditingBackNote}
            onNoteUpdated={handleNoteUpdated}
            onOpenTactile={(img) => {
              setFocusedImage(null);
              setTactilePreviewImage(img);
            }}
            onOpenViewer={handleOpenViewerPreservingStack}
            onToast={onToast}
            plateLabel={currentPage?.plateLabel ?? 'PLATE'}
            space={space}
            theme={theme}
          />
        ) : null}

        {/* Tactile artifact single-image stage launched from Zine artwork preview */}
        <TactileArtifactModal
          images={tactilePreviewImage ? [tactilePreviewImage as unknown as import('../../database').ImageListItem] : []}
          initialImageId={tactilePreviewImage?.id ?? null}
          ipName={ipName}
          onClose={() => setTactilePreviewImage(null)}
          onNoteUpdated={handleNoteUpdated}
          onToast={onToast}
          space={space}
          visible={tactilePreviewImage != null}
        />

        {/* Floating bordered postcard export preview & high-res download */}
        <ZinePostcardExportModal
          ipName={ipName}
          onClose={() => setIsExportModalOpen(false)}
          onToast={onToast}
          page={currentPage}
          paperFinish={activePaperFinish}
          space={space}
          visible={isExportModalOpen}
        />

        <ZinePaperPoolPopover
          anchorCenterX={paperPoolAnchorX}
          bottomInset={insets.bottom}
          isChromaticActive={paperSelection === 'chromatic'}
          onClose={handleClosePaperPoolPopover}
          onTogglePaper={handleTogglePaperInPool}
          selectedPool={chromaticPaperPool}
          theme={theme}
          visible={isPaperPoolPopoverOpen}
        />

        <ZineAutoPlayPopover
          activeSeconds={autoPlaySeconds}
          anchorCenterX={autoPlayAnchorX}
          bottomInset={insets.bottom}
          onClose={() => setIsAutoPlayPopoverOpen(false)}
          onSelectInterval={handleSelectAutoPlayInterval}
          theme={theme}
          visible={isAutoPlayPopoverOpen}
        />

        <ZineVolumeSwitcherPopover
          activeEditionMode={editionMode}
          activeVolumeIndex={volumeIndex}
          onClose={() => setIsVolumePopoverOpen(false)}
          onSelectMixEdition={handleOpenMixEdition}
          onSelectVolume={(volIdx) => handleSelectEdition('volume', volIdx)}
          space={space}
          theme={theme}
          topOffset={insets.top + 48}
          visible={isVolumePopoverOpen}
          volumes={volumeSummaries}
        />

        <PersonalStealthCurtain space={space} />
      </View>
    </InWindowModal>
  );
});

const styles = StyleSheet.create({
  modalRoot: {
    flex: 1,
    position: 'relative',
  },
  stageContainer: {
    flex: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  stagePullLayer: {
    flex: 1,
    position: 'relative',
  },
  exportPullCueWrap: {
    alignItems: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    zIndex: 2500,
  },
  exportPullCuePill: {
    alignItems: 'center',
    borderRadius: 99,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 5,
    paddingHorizontal: 13,
    paddingVertical: 7,
  },
  exportPullCueText: {
    fontFamily: typography.family.sansMedium,
    fontSize: 12,
    includeFontPadding: false,
    letterSpacing: 0.4,
  },
  slotContainer: {
    ...StyleSheet.absoluteFillObject,
  },
  slotBreathingClip: {
    flex: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  slotBreathingInner: {
    flex: 1,
  },
  specularFoldHighlight: {
    bottom: 0,
    position: 'absolute',
    right: 0,
    top: 0,
    width: 18,
  },
  spineEdgeShadow: {
    bottom: 0,
    position: 'absolute',
    right: -24,
    top: 0,
    width: 24,
  },
  loadingStage: {
    alignItems: 'center',
    flex: 1,
    gap: spacing[3],
    justifyContent: 'center',
    paddingHorizontal: spacing[6],
  },
  loadingText: {
    fontFamily: typography.family.sans,
    fontSize: 13,
  },
  emptyTitle: {
    fontFamily: typography.family.sansMedium,
    fontSize: 16,
  },
  emptyDesc: {
    fontFamily: typography.family.sans,
    fontSize: 12.5,
    lineHeight: 20,
    textAlign: 'center',
  },
  emptyCloseBtn: {
    borderRadius: radius.xs,
    borderWidth: StyleSheet.hairlineWidth,
    marginTop: spacing[2],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
  },
  emptyCloseText: {
    ...typography.createControlLabelStyle(13),
  },
  topChromeBar: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    justifyContent: 'space-between',
    left: 0,
    paddingHorizontal: 18,
    position: 'absolute',
    right: 0,
    top: 0,
    zIndex: 60,
  },
  topPlainIconBtn: {
    alignItems: 'center',
    height: 34,
    justifyContent: 'center',
    width: 34,
  },
  topCenterMeta: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: spacing[2],
    justifyContent: 'center',
    minWidth: 0,
  },
  topIpTitle: {
    flexShrink: 1,
    fontFamily: typography.family.sansMedium,
    fontSize: 13.5,
  },
  volumeBadge: {
    alignItems: 'center',
    borderRadius: radius.xs,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  volumeBadgeText: {
    fontFamily: typography.family.numeric,
    fontSize: 10,
    fontVariant: ['tabular-nums'],
  },
  pageCounterPlainText: {
    fontFamily: typography.family.numeric,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    minWidth: 38,
    textAlign: 'right',
  },
  bottomChromeBar: {
    alignItems: 'center',
    bottom: 0,
    left: 0,
    paddingHorizontal: 18,
    position: 'absolute',
    right: 0,
    zIndex: 60,
  },
  bottomSeamlessRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'center',
    paddingVertical: 4,
  },
  paperDotsGroup: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  bottomBarDivider: {
    height: 16,
    marginHorizontal: 2,
    width: StyleSheet.hairlineWidth,
  },
  paperDotOuter: {
    alignItems: 'center',
    borderColor: 'transparent',
    borderRadius: 99,
    borderWidth: 1.25,
    height: 20,
    justifyContent: 'center',
    width: 20,
  },
  paperDotInner: {
    borderRadius: 99,
    borderWidth: StyleSheet.hairlineWidth,
    height: 12,
    width: 12,
  },
  seamlessIconBtn: {
    alignItems: 'center',
    height: 34,
    justifyContent: 'center',
    position: 'relative',
    width: 34,
  },
  timerRingWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'absolute',
  },
  timerBadgeText: {
    borderRadius: 4,
    fontFamily: typography.family.mono,
    fontSize: 8,
    includeFontPadding: false,
    lineHeight: 9,
    overflow: 'hidden',
    paddingHorizontal: 2,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  multiWhisperPill: {
    alignSelf: 'center',
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing[3],
    paddingVertical: 5,
    position: 'absolute',
    zIndex: 25,
  },
  multiWhisperText: {
    fontFamily: typography.family.sans,
    fontSize: 11,
  },
  pressed: {
    opacity: 0.68,
  },
  // Multi-image spotlight focus overlay
  focusOverlayBackdrop: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    backgroundColor: 'rgba(8, 9, 11, 0.84)',
    gap: spacing[4],
    justifyContent: 'center',
    paddingHorizontal: 22,
    zIndex: 80,
  },
  focusCardStage: {
    height: '68%',
    position: 'relative',
    width: '100%',
  },
  focusFace: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  focusFrontImageWrap: {
    flex: 1,
    padding: spacing[3],
  },
  focusCornerTactileBtn: {
    alignItems: 'center',
    borderRadius: 99,
    borderWidth: StyleSheet.hairlineWidth,
    bottom: 14,
    height: 36,
    justifyContent: 'center',
    left: 14,
    position: 'absolute',
    width: 36,
    zIndex: 10,
  },
  focusCornerFlipBtn: {
    alignItems: 'center',
    borderRadius: 99,
    borderWidth: StyleSheet.hairlineWidth,
    bottom: 14,
    height: 36,
    justifyContent: 'center',
    position: 'absolute',
    right: 14,
    width: 36,
    zIndex: 10,
  },
  focusClosePill: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderColor: 'rgba(255, 255, 255, 0.2)',
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: spacing[4],
    paddingVertical: 8,
  },
  focusCloseText: {
    ...typography.createControlLabelStyle(12.5),
    color: '#F4F4F2',
  },
});
