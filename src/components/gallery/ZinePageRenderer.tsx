import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  PixelRatio,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { imageRepository, runWithDatabaseSpace, type PixorySpace } from '../../database';
import { colors, radius, spacing, typography } from '../../design/tokens';
import {
  formatExifSummaryLine,
  readAssetHeaderMetadata,
  type ParsedAssetHeaderMetadata,
} from '../../services/assetMetadataParser';
import {
  getImagePaletteDetailed,
  type PaletteSwatch,
} from '../../services/imagePaletteService';
import { extractSaliencyAnchorJs } from '../../services/jsDominantColorFallback';
import type { SaliencyAnchor } from '../../utils/zineVisualSaliency';
import { formatFileSize } from '../../utils/formatters';
import { matchPigmentFootnote } from '../../utils/pigmentFootnote';
import {
  computePostcardLayout,
  type PostcardColorRole,
} from '../../utils/postcardLayoutEngine';
import {
  resolveEditorialArtworkTitle,
  solveZineSpreadPixelLayout,
  ZINE_ARTWORK_PRINT_RADIUS,
} from '../../utils/zineSpreadPixelLayout';
import {
  getPostcardStyleById,
  resolveDefaultEditorialArchitectureForPage,
  type ZineBook,
  type ZineImageAsset,
  type ZinePage,
  type ZinePaperFinish,
} from '../../utils/zineLayoutEngine';
import {
  PLATE_MARK_SPEC,
  resolveEffectivePaperTexture,
  resolveFinishCraftVisualSpec,
  resolveLayoutCraftCapabilities,
  type ZinePhysicalCraftConfig,
} from '../../utils/zinePhysicalCraft';
import type { ZinePaperTextureKind } from '../../utils/zineCompositionSystem';
import { SecureImage } from '../SecureImage';
import {
  ZineEditorialBlocksLayer,
  ZineMountedFrame,
  ZinePaletteWidget,
  ZinePaperTextureLayer,
  ZinePrintMarksLayer,
} from './ZineCompositionalPrimitives';
import {
  ZineAmbientLightOverlay,
  ZineInPlaceFoilText,
  ZineVellumInterleaf,
} from './ZineOpticalCraftLayers';
import { CopperplateImpressionOverlay } from './ZinePaperMaterialLayers';
import {
  resolveCraftBorderContentScale,
  ZinePageCraftBorderOverlay,
} from './ZinePageCraftBorderOverlay';
import { ZinePostmarkStamp } from './ZinePostmarkStamp';

export interface ZinePaperTheme {
  id: ZinePaperFinish;
  label: string;
  isDark: boolean;
  bg: string;
  cardBg: string;
  swatchBg: string;
  inkPrimary: string;
  inkSecondary: string;
  inkMuted: string;
  hairline: string;
  bevelTopLeft: string;
  bevelBottomRight: string;
  grainColor: string;
  grainOpacity: number;
  postmarkBorder: string;
}

export const ZINE_PAPER_THEMES: Record<ZinePaperFinish, ZinePaperTheme> = {
  warm: {
    id: 'warm',
    label: '暖棉纸',
    isDark: false,
    bg: colors.gallery.matWarmPaper,
    cardBg: '#ECE7DC',
    swatchBg: '#E8DFCE',
    inkPrimary: '#171614',
    inkSecondary: '#5D5A54',
    inkMuted: '#8D8981',
    hairline: 'rgba(23, 22, 20, 0.11)',
    bevelTopLeft: 'rgba(23, 22, 20, 0.2)',
    bevelBottomRight: 'rgba(255, 255, 255, 0.78)',
    grainColor: '#1A1815',
    grainOpacity: 0.03,
    postmarkBorder: 'rgba(23, 22, 20, 0.28)',
  },
  cool: {
    id: 'cool',
    label: '冷白卡',
    isDark: false,
    bg: colors.gallery.matCoolWhite,
    cardBg: '#ECEEF2',
    swatchBg: '#F4F6F9',
    inkPrimary: '#141517',
    inkSecondary: '#585C64',
    inkMuted: '#898E96',
    hairline: 'rgba(20, 21, 23, 0.11)',
    bevelTopLeft: 'rgba(20, 21, 23, 0.18)',
    bevelBottomRight: 'rgba(255, 255, 255, 0.85)',
    grainColor: '#14161A',
    grainOpacity: 0.026,
    postmarkBorder: 'rgba(20, 21, 23, 0.26)',
  },
  blush: {
    id: 'blush',
    label: '陶粉纸',
    isDark: false,
    bg: '#F3EAE6',
    cardBg: '#E9DDD7',
    swatchBg: '#E5C5BC',
    inkPrimary: '#1F1816',
    inkSecondary: '#665752',
    inkMuted: '#95847E',
    hairline: 'rgba(31, 24, 22, 0.11)',
    bevelTopLeft: 'rgba(31, 24, 22, 0.18)',
    bevelBottomRight: 'rgba(255, 255, 255, 0.76)',
    grainColor: '#231A17',
    grainOpacity: 0.028,
    postmarkBorder: 'rgba(31, 24, 22, 0.26)',
  },
  ochre: {
    id: 'ochre',
    label: '麦芽纸',
    isDark: false,
    bg: '#EFE8D8',
    cardBg: '#E4DBC7',
    swatchBg: '#DFC896',
    inkPrimary: '#1E1A13',
    inkSecondary: '#625949',
    inkMuted: '#918673',
    hairline: 'rgba(30, 26, 19, 0.12)',
    bevelTopLeft: 'rgba(30, 26, 19, 0.19)',
    bevelBottomRight: 'rgba(255, 255, 255, 0.72)',
    grainColor: '#211C14',
    grainOpacity: 0.032,
    postmarkBorder: 'rgba(30, 26, 19, 0.28)',
  },
  sage: {
    id: 'sage',
    label: '雾苔青',
    isDark: false,
    bg: '#E9EEE8',
    cardBg: '#DFE6DE',
    swatchBg: '#BDD2BE',
    inkPrimary: '#19211B',
    inkSecondary: '#515E54',
    inkMuted: '#7E8C81',
    hairline: 'rgba(25, 33, 27, 0.12)',
    bevelTopLeft: 'rgba(25, 33, 27, 0.18)',
    bevelBottomRight: 'rgba(255, 255, 255, 0.72)',
    grainColor: '#1C241E',
    grainOpacity: 0.028,
    postmarkBorder: 'rgba(25, 33, 27, 0.26)',
  },
  mist: {
    id: 'mist',
    label: '冰瓷蓝',
    isDark: false,
    bg: '#E8EEF3',
    cardBg: '#DDE5EC',
    swatchBg: '#B9D0E3',
    inkPrimary: '#151D26',
    inkSecondary: '#505E6C',
    inkMuted: '#7E8D9B',
    hairline: 'rgba(21, 29, 38, 0.11)',
    bevelTopLeft: 'rgba(21, 29, 38, 0.18)',
    bevelBottomRight: 'rgba(255, 255, 255, 0.78)',
    grainColor: '#16202B',
    grainOpacity: 0.026,
    postmarkBorder: 'rgba(21, 29, 38, 0.26)',
  },
  linen: {
    id: 'linen',
    label: '亚麻灰',
    isDark: false,
    bg: '#E8E3DA',
    cardBg: '#DDD7CC',
    swatchBg: '#C8BEB0',
    inkPrimary: '#1E1B18',
    inkSecondary: '#5C564F',
    inkMuted: '#8A837A',
    hairline: 'rgba(30, 27, 24, 0.12)',
    bevelTopLeft: 'rgba(30, 27, 24, 0.2)',
    bevelBottomRight: 'rgba(255, 255, 255, 0.65)',
    grainColor: '#231F1B',
    grainOpacity: 0.034,
    postmarkBorder: 'rgba(30, 27, 24, 0.28)',
  },
  forest: {
    id: 'forest',
    label: '墨松绿',
    isDark: true,
    bg: '#16211D',
    cardBg: '#1E2C27',
    swatchBg: '#1E3E33',
    inkPrimary: '#EDF3F0',
    inkSecondary: 'rgba(237, 243, 240, 0.68)',
    inkMuted: 'rgba(237, 243, 240, 0.44)',
    hairline: 'rgba(237, 243, 240, 0.12)',
    bevelTopLeft: 'rgba(5, 10, 8, 0.72)',
    bevelBottomRight: 'rgba(237, 243, 240, 0.15)',
    grainColor: '#FFFFFF',
    grainOpacity: 0.025,
    postmarkBorder: 'rgba(237, 243, 240, 0.28)',
  },
  dusk: {
    id: 'dusk',
    label: '暮蓝纸',
    isDark: true,
    bg: '#171C24',
    cardBg: '#202631',
    swatchBg: '#24344D',
    inkPrimary: '#EEF1F6',
    inkSecondary: 'rgba(238, 241, 246, 0.68)',
    inkMuted: 'rgba(238, 241, 246, 0.44)',
    hairline: 'rgba(238, 241, 246, 0.12)',
    bevelTopLeft: 'rgba(6, 9, 14, 0.72)',
    bevelBottomRight: 'rgba(238, 241, 246, 0.15)',
    grainColor: '#FFFFFF',
    grainOpacity: 0.026,
    postmarkBorder: 'rgba(238, 241, 246, 0.28)',
  },
  obsidian: {
    id: 'obsidian',
    label: '暗房黑',
    isDark: true,
    bg: '#111214',
    cardBg: '#191B1F',
    swatchBg: '#151619',
    inkPrimary: '#F2F2EF',
    inkSecondary: 'rgba(242, 242, 239, 0.68)',
    inkMuted: 'rgba(242, 242, 239, 0.44)',
    hairline: 'rgba(255, 255, 255, 0.11)',
    bevelTopLeft: 'rgba(0, 0, 0, 0.72)',
    bevelBottomRight: 'rgba(255, 255, 255, 0.14)',
    grainColor: '#FFFFFF',
    grainOpacity: 0.024,
    postmarkBorder: 'rgba(242, 242, 239, 0.28)',
  },
};

export const ZINE_PAPER_ORDER: ReadonlyArray<ZinePaperFinish> = [
  'warm',
  'cool',
  'obsidian',
];

export const ZINE_ALL_PAPER_ORDER: ReadonlyArray<ZinePaperFinish> = [
  'warm',
  'cool',
  'blush',
  'ochre',
  'sage',
  'mist',
  'linen',
  'forest',
  'dusk',
  'obsidian',
];

function resolvePrimaryImageUri(image: ZineImageAsset): string {
  return image.originalFileUri || image.coverThumbnailFileUri || image.thumbnailFileUri || '';
}

function resolveFallbackThumbUri(image: ZineImageAsset): string {
  return image.thumbnailFileUri || image.coverThumbnailFileUri || '';
}

/**
 * Gallery-grade Zine plate image with a two-stage fail-safe render pipeline:
 * - Renders warm-cached thumbnail underneath as a real SecureImage (never expo-image's
 *   Android-flaky placeholder prop or mismatched decodeTargetSize), then swaps seamlessly
 *   when original finishes decoding.
 * - Falls back automatically to thumbnailFileUri if originalFileUri ever fails to decode.
 * - Hides the paper skeleton ONLY after a real `onLoad` bitmap delivery (never premature `onDisplay`).
 */
function computeBucketedDecodeSize(
  widthDp: number | undefined,
  heightDp: number | undefined,
  zoomFactor = 1,
  contentFit: 'contain' | 'cover' = 'contain',
  imageWidth?: number | null,
  imageHeight?: number | null,
): { width: number; height: number } | undefined {
  if (!widthDp || !heightDp || widthDp <= 0 || heightDp <= 0) {
    return undefined;
  }
  const dpr = Math.min(2.5, Math.max(1, PixelRatio.get() || 2));
  const safeZoom = Math.max(1, zoomFactor);
  // Match true native image aspect ratio so expo-image Android never mismatches source.{width,height}
  let effW = widthDp;
  let effH = heightDp;
  if (
    typeof imageWidth === 'number' &&
    typeof imageHeight === 'number' &&
    imageWidth > 0 &&
    imageHeight > 0
  ) {
    const imgAspect = imageWidth / imageHeight;
    const boxAspect = widthDp / heightDp;
    if (contentFit === 'cover') {
      if (imgAspect > boxAspect) {
        effW = heightDp * imgAspect;
        effH = heightDp;
      } else {
        effW = widthDp;
        effH = widthDp / imgAspect;
      }
    } else if (imgAspect > boxAspect) {
      effW = widthDp;
      effH = widthDp / imgAspect;
    } else {
      effW = heightDp * imgAspect;
      effH = heightDp;
    }
  }
  // Account for detail zoom (and cover overscan) before clamping up to 2048px, then bucket to 64px
  const maxPx = safeZoom > 1 ? 2048 : 1600;
  const rawW = effW * dpr * safeZoom;
  const rawH = effH * dpr * safeZoom;
  const scale = Math.min(1, maxPx / Math.max(rawW, rawH));
  const bucket = (v: number) => Math.max(64, Math.min(maxPx, Math.ceil((v * scale) / 64) * 64));
  return { width: bucket(rawW), height: bucket(rawH) };
}

/**
 * Isolated loading skeleton with a 140ms deferred visibility threshold:
 * - Cache-hit images during fast swipes settle in 1–2 frames and NEVER flash a skeleton.
 * - Unmounts completely once `isLoaded` turns true, releasing all Reanimated SharedValue/worklet resources.
 */
const ArtworkLoadingSkeleton = memo(function ArtworkLoadingSkeleton({
  theme,
  skeletonCode,
  isFailed,
}: {
  theme: ZinePaperTheme;
  skeletonCode?: string;
  isFailed: boolean;
}) {
  const reducedMotion = useReducedMotion();
  const [showVisible, setShowVisible] = useState(false);
  const shimmer = useSharedValue(reducedMotion ? 0.85 : 0.6);

  useEffect(() => {
    const timer = setTimeout(() => {
      setShowVisible(true);
    }, 140);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!showVisible || isFailed || reducedMotion) {
      cancelAnimation(shimmer);
      shimmer.value = 0.85;
      return;
    }
    shimmer.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 720, easing: Easing.inOut(Easing.quad) }),
        withTiming(0.55, { duration: 720, easing: Easing.inOut(Easing.quad) }),
      ),
      -1,
      false,
    );
    return () => {
      cancelAnimation(shimmer);
    };
  }, [isFailed, reducedMotion, shimmer, showVisible]);

  const skeletonStyle = useAnimatedStyle(() => ({
    opacity: shimmer.value,
  }));

  if (!showVisible) {
    return null;
  }

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.skeletonOverlay,
        { backgroundColor: theme.cardBg },
        skeletonStyle,
      ]}
    >
      <View style={[styles.skeletonInnerRule, { borderColor: theme.hairline }]} />
      <View style={[styles.skeletonCrossH, { backgroundColor: theme.hairline }]} />
      <View style={[styles.skeletonCrossV, { backgroundColor: theme.hairline }]} />
      {skeletonCode ? (
        <Text
          allowFontScaling={false}
          maxFontSizeMultiplier={1}
          style={[styles.skeletonCodeText, { color: theme.inkMuted }]}
        >
          {skeletonCode}
        </Text>
      ) : null}
    </Animated.View>
  );
});

const ZineArtworkImage = memo(function ZineArtworkImage({
  image,
  space,
  theme,
  priority = 'normal',
  contentFit = 'contain',
  skeletonCode,
  borderRadius = ZINE_ARTWORK_PRINT_RADIUS,
  slotWidth,
  slotHeight,
  zoomFactor = 1,
  slotDistance = 0,
  onSettled,
}: {
  image: ZineImageAsset;
  space: PixorySpace;
  theme: ZinePaperTheme;
  priority?: 'low' | 'normal' | 'high';
  contentFit?: 'contain' | 'cover';
  skeletonCode?: string;
  borderRadius?: number;
  slotWidth?: number;
  slotHeight?: number;
  zoomFactor?: number;
  /** Distance in pages from active spread (`0` = current, `1` = adjacent full, `>=2` = thumbnail-only). */
  slotDistance?: number;
  onSettled?: (imageId: number) => void;
}) {
  const primaryUri = resolvePrimaryImageUri(image);
  const thumbUri = resolveFallbackThumbUri(image);
  const [useFallbackUri, setUseFallbackUri] = useState(false);
  const [loadedPrimaryUri, setLoadedPrimaryUri] = useState<string | null>(null);
  const [loadedThumbUri, setLoadedThumbUri] = useState<string | null>(null);
  const [failedUri, setFailedUri] = useState<string | null>(null);

  useEffect(() => {
    setUseFallbackUri(false);
    setLoadedPrimaryUri((prev) => (prev === primaryUri ? prev : null));
    setLoadedThumbUri((prev) => (prev === thumbUri ? prev : null));
    setFailedUri(null);
  }, [primaryUri, thumbUri]);

  // Guardrail #3: slotDistance >= 2 preloads thumbnail only; <= 1 promotes directly to bucketed target size.
  // In personal space, keep thumb loaded on 2->1 only when already decoded in memory (zero extra disk/memory waste).
  const isSameUri = Boolean(thumbUri && primaryUri && thumbUri === primaryUri);
  const shouldUsePrimary = slotDistance <= 1 && !useFallbackUri;
  const activeUri = shouldUsePrimary ? primaryUri : (thumbUri || primaryUri);
  const isPrimaryLoaded = Boolean(
    activeUri &&
      (loadedPrimaryUri === activeUri || (isSameUri && loadedThumbUri === activeUri)),
  );
  const showThumbUnderlay = Boolean(
    thumbUri &&
      activeUri &&
      thumbUri !== activeUri &&
      !isPrimaryLoaded &&
      (space !== 'personal' || loadedThumbUri === thumbUri),
  );
  const decodeTargetSize = useMemo(
    () =>
      shouldUsePrimary
        ? computeBucketedDecodeSize(
            slotWidth,
            slotHeight,
            zoomFactor,
            contentFit,
            image.width,
            image.height,
          )
        : undefined,
    [contentFit, image.height, image.width, shouldUsePrimary, slotHeight, slotWidth, zoomFactor],
  );

  const isThumbLoaded = Boolean(thumbUri && loadedThumbUri === thumbUri);
  const isLoaded =
    isPrimaryLoaded ||
    (showThumbUnderlay && isThumbLoaded) ||
    (!shouldUsePrimary && isThumbLoaded);
  const isFailed = Boolean(!activeUri || failedUri === activeUri);

  useEffect(() => {
    if (!activeUri) {
      onSettled?.(image.id);
    }
  }, [activeUri, image.id, onSettled]);

  const handleThumbLoad = useCallback(() => {
    if (thumbUri) {
      setLoadedThumbUri(thumbUri);
      onSettled?.(image.id);
    }
  }, [image.id, onSettled, thumbUri]);

  const handleLoad = useCallback(() => {
    if (activeUri) {
      setFailedUri(null);
      if (shouldUsePrimary || activeUri === primaryUri) {
        setLoadedPrimaryUri(activeUri);
      }
      if (!shouldUsePrimary || activeUri === thumbUri) {
        setLoadedThumbUri(activeUri);
      }
      onSettled?.(image.id);
    }
  }, [activeUri, image.id, onSettled, primaryUri, shouldUsePrimary, thumbUri]);

  const handleError = useCallback(() => {
    if (shouldUsePrimary && thumbUri && thumbUri !== primaryUri) {
      setUseFallbackUri(true);
      return;
    }
    if (activeUri) {
      setFailedUri(activeUri);
      onSettled?.(image.id);
    }
  }, [activeUri, image.id, onSettled, primaryUri, shouldUsePrimary, thumbUri]);

  const imgRadius = borderRadius > 0 ? Math.round(borderRadius) : 0;

  return (
    <View
      collapsable={false}
      style={[
        styles.artworkSlotRoot,
        {
          // Keep subtle paper cardBg backing behind decoded image until primary finishes to guard Fabric blanking
          backgroundColor: isPrimaryLoaded ? 'transparent' : theme.cardBg,
        },
      ]}
    >
      {showThumbUnderlay ? (
        <SecureImage
          allowDownscaling
          contentFit={contentFit}
          onLoad={handleThumbLoad}
          priority={priority}
          space={space}
          style={[StyleSheet.absoluteFill, imgRadius > 0 ? { borderRadius: imgRadius } : null]}
          transition={0}
          uri={thumbUri}
        />
      ) : null}

      {activeUri ? (
        <SecureImage
          allowDownscaling
          contentFit={contentFit}
          decodeTargetSize={decodeTargetSize}
          key={`primary-${activeUri}`}
          onError={handleError}
          onLoad={handleLoad}
          priority={priority}
          space={space}
          style={[StyleSheet.absoluteFill, imgRadius > 0 ? { borderRadius: imgRadius } : null]}
          transition={0}
          uri={activeUri}
        />
      ) : null}

      {!isLoaded ? (
        <ArtworkLoadingSkeleton
          isFailed={isFailed}
          skeletonCode={skeletonCode}
          theme={theme}
        />
      ) : null}
    </View>
  );
});

function resolveDisplayTitle(image: ZineImageAsset): string | null {
  return resolveEditorialArtworkTitle(image.originalFilename);
}

function formatAspectCode(width?: number | null, height?: number | null): string {
  if (!width || !height || width <= 0 || height <= 0) return 'ARCHIVE';
  const ratio = width / height;
  if (Math.abs(ratio - 16 / 9) < 0.08) return '16:9';
  if (Math.abs(ratio - 3 / 2) < 0.06) return '3:2';
  if (Math.abs(ratio - 4 / 3) < 0.06) return '4:3';
  if (Math.abs(ratio - 1) < 0.06) return '1:1';
  if (Math.abs(ratio - 4 / 5) < 0.06) return '4:5';
  if (Math.abs(ratio - 2 / 3) < 0.06) return '2:3';
  if (Math.abs(ratio - 9 / 16) < 0.06) return '9:16';
  return `${width}×${height}`;
}

function formatPostmarkDate(iso?: string | null): string {
  if (!iso) return 'ARCHIVE';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (!match) return 'ARCHIVE';
  return `${match[1]}.${match[2]}.${match[3]}`;
}

function fitArtworkBox(
  img: ZineImageAsset,
  maxW: number,
  maxH: number,
): { width: number; height: number } {
  const iw = img.width && img.width > 0 ? img.width : 4;
  const ih = img.height && img.height > 0 ? img.height : 5;
  const ratio = iw / ih;
  let w = maxW;
  let h = w / ratio;
  if (h > maxH) {
    h = maxH;
    w = h * ratio;
  }
  return {
    width: Math.max(36, Math.round(w)),
    height: Math.max(36, Math.round(h)),
  };
}

export interface ZinePostcardBackFaceProps {
  image: ZineImageAsset;
  ipName?: string;
  plateLabel: string;
  space: PixorySpace;
  theme: ZinePaperTheme;
  paperTexture?: ZinePaperTextureKind;
  stageWidth?: number;
  stageHeight?: number;
  active: boolean;
  onFlipBack: () => void;
  onOpenViewer: (image: ZineImageAsset) => void;
  onNoteEditingChange?: (editing: boolean) => void;
  onNoteUpdated?: (imageId: number, nextNote: string | null) => void;
  onToast: (message: string) => void;
}

/**
 * Physical archival postcard back face.
 * Strictly component-lifecycle state (no module-level cache) for privacy isolation.
 */
export const ZinePostcardBackFace = memo(function ZinePostcardBackFace({
  image,
  ipName = 'PIXORY',
  plateLabel,
  space,
  theme,
  paperTexture = 'grain-subtle',
  stageWidth,
  stageHeight,
  active,
  onFlipBack,
  onOpenViewer,
  onNoteEditingChange,
  onNoteUpdated,
  onToast,
}: ZinePostcardBackFaceProps) {
  const [swatches, setSwatches] = useState<PaletteSwatch[]>([]);
  const [metadata, setMetadata] = useState<ParsedAssetHeaderMetadata | null>(null);
  const [promptExpanded, setPromptExpanded] = useState(false);
  const initialNote = (image.note ?? image.notes ?? '').trim();
  const [noteText, setNoteText] = useState(initialNote);
  const [noteInputDefault, setNoteInputDefault] = useState(initialNote);
  const [noteInputKey, setNoteInputKey] = useState(0);
  const noteDraftRef = useRef(initialNote);
  const [isEditingNote, setIsEditingNote] = useState(false);
  const [isSavingNote, setIsSavingNote] = useState(false);

  useEffect(() => {
    const synced = (image.note ?? image.notes ?? '').trim();
    setNoteText(synced);
    if (!isEditingNote) {
      noteDraftRef.current = synced;
      setNoteInputDefault(synced);
    }
  }, [image.id, image.note, image.notes, isEditingNote]);

  useEffect(() => {
    if (!active && isEditingNote) {
      setIsEditingNote(false);
      onNoteEditingChange?.(false);
    }
  }, [active, isEditingNote, onNoteEditingChange]);

  useEffect(() => {
    return () => {
      onNoteEditingChange?.(false);
    };
  }, [onNoteEditingChange]);

  const handleBeginEditNote = useCallback(() => {
    noteDraftRef.current = noteText;
    setNoteInputDefault(noteText);
    setNoteInputKey((k) => k + 1);
    setIsEditingNote(true);
    onNoteEditingChange?.(true);
  }, [noteText, onNoteEditingChange]);

  const handleCancelEditNote = useCallback(() => {
    noteDraftRef.current = noteText;
    setNoteInputDefault(noteText);
    setIsEditingNote(false);
    onNoteEditingChange?.(false);
  }, [noteText, onNoteEditingChange]);

  const handleSaveNote = useCallback(async () => {
    if (isSavingNote) return;
    const trimmed = noteDraftRef.current.trim();
    setIsSavingNote(true);
    try {
      const nextVal = trimmed.length > 0 ? trimmed : null;
      await runWithDatabaseSpace(space, (db) =>
        imageRepository.updateManyNote(db, [image.id], nextVal),
      );
      noteDraftRef.current = trimmed;
      setNoteText(trimmed);
      setNoteInputDefault(trimmed);
      setIsEditingNote(false);
      onNoteEditingChange?.(false);
      onNoteUpdated?.(image.id, nextVal);
      void Haptics.selectionAsync().catch(() => undefined);
      onToast(nextVal ? '已保存策展手记' : '已清空策展手记');
    } catch (error) {
      onToast(error instanceof Error ? `保存失败：${error.message}` : '保存手记失败');
    } finally {
      setIsSavingNote(false);
    }
  }, [image.id, isSavingNote, onNoteEditingChange, onNoteUpdated, onToast, space]);

  useEffect(() => {
    setSwatches([]);
    setMetadata(null);
    setPromptExpanded(false);
    if (!active) {
      return;
    }
    let cancelled = false;

    void getImagePaletteDetailed({
      imageId: image.id,
      uri: image.thumbnailFileUri || image.originalFileUri,
      space,
      maxColors: 5,
      persistedPaletteJson: image.paletteJson,
    })
      .then((res) => {
        if (!cancelled && res.status === 'ok') {
          setSwatches(res.swatches);
        }
      })
      .catch(() => undefined);

    void readAssetHeaderMetadata(image.originalFileUri, space)
      .then((parsed) => {
        if (!cancelled) {
          setMetadata(parsed);
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [active, image.id, image.originalFileUri, image.paletteJson, image.thumbnailFileUri, space]);

  const exifSummary = formatExifSummaryLine(metadata?.exif);
  const aiPrompt = metadata?.ai?.prompt?.trim() || null;
  const aiModel = metadata?.ai?.model?.trim() || null;
  const displayTitle = resolveDisplayTitle(image);
  const formatExt = (image.mimeType?.split('/')[1] || metadata?.format || 'IMG').toUpperCase();

  const handleCopy = (text: string, label: string) => {
    void Clipboard.setStringAsync(text)
      .then(() => {
        void Haptics.selectionAsync().catch(() => undefined);
        onToast(`已复制${label}`);
      })
      .catch(() => undefined);
  };

  return (
    <KeyboardAvoidingView
      behavior="padding"
      style={[styles.postcardBackShell, { backgroundColor: theme.bg, borderColor: theme.hairline }]}
    >
      <ZinePaperTextureLayer
        color={theme.grainColor}
        height={stageHeight}
        opacity={theme.grainOpacity}
        texture={paperTexture}
        width={stageWidth}
      />

      <ScrollView
        contentContainerStyle={styles.postcardBackContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* Top row: Archival index & pure-vector circular museum postmark stamp */}
        <View style={styles.postcardTopRow}>
          <View style={styles.postcardTitleCol}>
            <Text numberOfLines={1} style={[styles.postcardPlateCode, { color: theme.inkMuted }]}>
              {plateLabel}
            </Text>
            {displayTitle ? (
              <Text
                numberOfLines={2}
                style={[
                  styles.postcardTitle,
                  typography.resolveGalleryTitleFontStyle(displayTitle, 16, { allowLatinSerif: true }),
                  { color: theme.inkPrimary },
                ]}
              >
                {displayTitle}
              </Text>
            ) : null}
            <Text numberOfLines={1} style={[styles.postcardSpecsMono, { color: theme.inkSecondary }]}>
              {image.width && image.height ? `${image.width}×${image.height} PX` : 'ARCHIVE'}
              {image.fileSize ? `  ·  ${formatFileSize(image.fileSize)}` : ''}
              {`  ·  ${formatExt}`}
            </Text>
          </View>

          <ZinePostmarkStamp
            dateCode={formatPostmarkDate(image.createdAt)}
            inkColor={theme.inkMuted}
            ipName={ipName}
            size={58}
          />
        </View>

        <View style={[styles.hairlineRule, { backgroundColor: theme.hairline }]} />

        {/* 5-color pigment palette */}
        <View style={styles.backSection}>
          <Text style={[styles.backSectionLabel, { color: theme.inkMuted }]}>CHROMATIC SWATCHES</Text>
          {swatches.length > 0 ? (
            <View style={styles.swatchRow}>
              {swatches.map((sw) => {
                const pigment = matchPigmentFootnote(sw.hex);
                return (
                  <Pressable
                    key={sw.hex}
                    onPress={() => handleCopy(sw.hex.toUpperCase(), `色值 ${sw.hex.toUpperCase()}`)}
                    style={({ pressed }) => [styles.swatchItem, pressed && styles.pressed]}
                  >
                    <View
                      style={[
                        styles.swatchBlock,
                        { backgroundColor: sw.hex, borderColor: theme.hairline },
                      ]}
                    />
                    <Text numberOfLines={1} style={[styles.swatchName, { color: theme.inkPrimary }]}>
                      {pigment?.name ?? sw.hex.slice(1, 5)}
                    </Text>
                    <Text numberOfLines={1} style={[styles.swatchHex, { color: theme.inkMuted }]}>
                      {sw.hex.toUpperCase()}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : (
            <Text style={[styles.backHintText, { color: theme.inkMuted }]}>
              {image.dominantHex ? `主色 ${image.dominantHex.toUpperCase()}` : '暂无色票记录'}
            </Text>
          )}
        </View>

        {/* EXIF / AI Prompt archival record */}
        {exifSummary || aiPrompt ? (
          <>
            <View style={[styles.hairlineRule, { backgroundColor: theme.hairline }]} />
            <View style={styles.backSection}>
              <View style={styles.backSectionHeaderRow}>
                <Text style={[styles.backSectionLabel, { color: theme.inkMuted }]}>
                  {aiPrompt ? 'GENERATION RECORD' : 'OPTICAL EXIF'}
                </Text>
                {aiPrompt ? (
                  <Pressable
                    hitSlop={8}
                    onPress={() => handleCopy(aiPrompt, '提示词')}
                    style={({ pressed }) => [styles.inlineActionBtn, pressed && styles.pressed]}
                  >
                    <Ionicons color={theme.inkSecondary} name="copy-outline" size={12} />
                    <Text style={[styles.inlineActionText, { color: theme.inkSecondary }]}>复制</Text>
                  </Pressable>
                ) : null}
              </View>

              {exifSummary ? (
                <Text style={[styles.exifMonoLine, { color: theme.inkPrimary }]}>{exifSummary}</Text>
              ) : null}

              {aiModel ? (
                <Text numberOfLines={1} style={[styles.exifMonoLine, { color: theme.inkSecondary }]}>
                  MODEL · {aiModel}
                </Text>
              ) : null}

              {aiPrompt ? (
                <Pressable onPress={() => setPromptExpanded((prev) => !prev)}>
                  <Text
                    numberOfLines={promptExpanded ? undefined : 4}
                    style={[styles.promptText, { color: theme.inkPrimary }]}
                  >
                    {aiPrompt}
                  </Text>
                  <Text style={[styles.expandHint, { color: theme.inkMuted }]}>
                    {promptExpanded ? '收起提示词' : '轻点展开完整提示词'}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </>
        ) : null}

        <View style={[styles.hairlineRule, { backgroundColor: theme.hairline }]} />

        {/* Editable Postcard Curatorial Note (persisted to SQLite image_assets.note, dual-space isolated) */}
        <View style={styles.backSection}>
          <View style={styles.backSectionHeaderRow}>
            <Text style={[styles.backSectionLabel, { color: theme.inkMuted }]}>CURATOR NOTE</Text>
            {!isEditingNote ? (
              <Pressable
                accessibilityLabel="编辑策展手记"
                hitSlop={8}
                onPress={handleBeginEditNote}
                style={({ pressed }) => [styles.inlineActionBtn, pressed && styles.pressed]}
              >
                <Ionicons color={theme.inkSecondary} name="create-outline" size={12} />
                <Text style={[styles.inlineActionText, { color: theme.inkSecondary }]}>
                  {noteText ? '编辑' : '写一句'}
                </Text>
              </Pressable>
            ) : null}
          </View>

          {isEditingNote ? (
            <View style={styles.noteEditWrap}>
              <TextInput
                autoFocus
                defaultValue={noteInputDefault}
                key={`note-input-${image.id}-${noteInputKey}`}
                maxLength={140}
                multiline
                onChangeText={(val) => {
                  noteDraftRef.current = val;
                }}
                placeholder="写一句关于这幅作品的策展手记…"
                placeholderTextColor={theme.inkMuted}
                style={[
                  styles.noteTextInput,
                  {
                    backgroundColor: theme.cardBg,
                    borderColor: theme.hairline,
                    color: theme.inkPrimary,
                  },
                ]}
              />
              <View style={styles.noteEditActions}>
                <Pressable
                  disabled={isSavingNote}
                  onPress={handleCancelEditNote}
                  style={({ pressed }) => [
                    styles.noteCancelBtn,
                    { borderColor: theme.hairline },
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[styles.noteCancelText, { color: theme.inkSecondary }]}>取消</Text>
                </Pressable>
                <Pressable
                  disabled={isSavingNote}
                  onPress={() => {
                    void handleSaveNote();
                  }}
                  style={({ pressed }) => [
                    styles.noteSaveBtn,
                    { backgroundColor: theme.inkPrimary },
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[styles.noteSaveText, { color: theme.bg }]}>
                    {isSavingNote ? '保存中…' : '保存'}
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <Pressable
              accessibilityLabel="轻点编辑策展手记"
              onPress={handleBeginEditNote}
              style={[styles.noteLineBox, { borderBottomColor: theme.hairline }]}
            >
              <Text style={[styles.noteBodyText, { color: noteText ? theme.inkPrimary : theme.inkMuted }]}>
                {noteText || '轻点写一句策展手记…'}
              </Text>
            </Pressable>
          )}
        </View>
      </ScrollView>

      {/* Minimalist bottom-right flip-back icon button (matches front preview card corner action) */}
      <Pressable
        accessibilityLabel="翻回正面"
        hitSlop={10}
        onPress={onFlipBack}
        style={({ pressed }) => [
          styles.cardCornerFlipIconBtn,
          { backgroundColor: theme.cardBg, borderColor: theme.hairline },
          pressed && styles.pressed,
        ]}
      >
        <Ionicons color={theme.inkPrimary} name="repeat-outline" size={16} />
      </Pressable>
    </KeyboardAvoidingView>
  );
});

export interface ZinePageRendererProps {
  page: ZinePage;
  book: ZineBook;
  space: PixorySpace;
  theme: ZinePaperTheme;
  craftConfig?: ZinePhysicalCraftConfig;
  tiltXSV?: SharedValue<number>;
  tiltYSV?: SharedValue<number>;
  isReaderActive?: boolean;
  coverVellumRevealed?: boolean;
  onPeelCoverVellum?: () => void;
  onDrapeCoverVellum?: () => void;
  stageWidth: number;
  stageHeight: number;
  topInset: number;
  bottomInset: number;
  isCurrentPage: boolean;
  /** Page distance from current active spread (`0` = active, `1` = adjacent full, `>=2` = lightweight thumb). */
  slotDistance?: number;
  isFlipped: boolean;
  onToggleFlip: () => void;
  onArtworkTouchStart?: () => void;
  onFocusImage: (image: ZineImageAsset) => void;
  onOpenViewer: (image: ZineImageAsset) => void;
  onPageReady?: (pageId: string) => void;
  onNextVolume?: () => void;
  nextVolumeLabel?: string;
  onSwitchToMix?: () => void;
  onOpenDirectory?: () => void;
  onNoteEditingChange?: (editing: boolean) => void;
  onNoteUpdated?: (imageId: number, nextNote: string | null) => void;
  onToast: (message: string) => void;
}

/**
 * Renders one museum-grade Zine page with optional in-place 3D postcard flip
 * for single-image pages (Android-safe: perspective first + back pre-rotated -180deg -> 0deg).
 */
export const ZinePageRenderer = memo(function ZinePageRenderer({
  page,
  book,
  space,
  theme,
  craftConfig,
  tiltXSV,
  tiltYSV,
  isReaderActive = true,
  coverVellumRevealed = false,
  onPeelCoverVellum,
  onDrapeCoverVellum,
  stageWidth,
  stageHeight,
  topInset,
  bottomInset,
  isCurrentPage,
  slotDistance = 0,
  isFlipped,
  onToggleFlip,
  onArtworkTouchStart,
  onFocusImage,
  onOpenViewer,
  onPageReady,
  onNextVolume,
  nextVolumeLabel,
  onSwitchToMix,
  onOpenDirectory,
  onNoteEditingChange,
  onNoteUpdated,
  onToast,
}: ZinePageRendererProps) {
  const settledIdsRef = useRef<Set<number>>(new Set());
  const notifiedReadyKeyRef = useRef<string | null>(null);
  const readyKey = `${page.pageId}:${page.template}`;

  useEffect(() => {
    settledIdsRef.current.clear();
    notifiedReadyKeyRef.current = null;
    if (
      page.template === 'colophon-end' ||
      page.template === 'chapter-opener' ||
      page.images.length === 0
    ) {
      notifiedReadyKeyRef.current = readyKey;
      onPageReady?.(page.pageId);
    }
  }, [onPageReady, page.images.length, page.pageId, page.template, readyKey]);

  const handleArtworkSettled = useCallback(
    (imageId: number) => {
      settledIdsRef.current.add(imageId);
      if (notifiedReadyKeyRef.current === readyKey) {
        return;
      }
      const expectedCount =
        page.template === 'colophon-end' || page.template === 'chapter-opener'
          ? 0
          : page.template === 'contact-sheet'
            ? Math.min(6, page.images.length)
            : page.template === 'gallery-baseline'
              ? Math.min(3, page.images.length)
              : page.template === 'triptych-strip' ||
                  page.template === 'triptych-contact' ||
                  page.template === 'row-justified-23'
                ? Math.min(3, page.images.length)
                : page.template === 'staggered-diptych' ||
                    page.template === 'paired-dialogue' ||
                    page.template === 'anchor-satellite'
                  ? Math.min(2, page.images.length)
                  : Math.min(1, page.images.length);
      const expected = page.images.slice(0, expectedCount);
      if (expected.every((item) => settledIdsRef.current.has(item.id))) {
        notifiedReadyKeyRef.current = readyKey;
        onPageReady?.(page.pageId);
      }
    },
    [onPageReady, page.images, page.pageId, page.template, readyKey],
  );
  const canFlipInPlace =
    page.images.length === 1 &&
    page.template !== 'colophon-end' &&
    page.template !== 'chapter-opener';
  const effectiveFlipped = isCurrentPage && canFlipInPlace && isFlipped;
  // Guardrail #1 (PERF-2): Lazy-mount back face ONLY when flipped; on flip-back keep mounted
  // until after the 3D turn clears 90°/finishes (450ms), and unmount immediately if `!isCurrentPage`.
  const [backMounted, setBackMounted] = useState(effectiveFlipped);
  useEffect(() => {
    if (!isCurrentPage) {
      setBackMounted(false);
      return undefined;
    }
    if (effectiveFlipped) {
      setBackMounted(true);
      return undefined;
    }
    const timer = setTimeout(() => {
      setBackMounted(false);
    }, 450);
    return () => clearTimeout(timer);
  }, [effectiveFlipped, isCurrentPage]);

  const composition = page.composition;
  const craftCaps = resolveLayoutCraftCapabilities(craftConfig?.frameMount, {
    template: page.template,
    imageCount: page.images.length,
  });
  const activeMount = craftCaps.activeMount;
  const activeMountMode = craftCaps.activeMountMode;
  const activeFinishCraft = craftConfig?.finishCraft ?? 'none';
  const finishSpec = useMemo(
    () => resolveFinishCraftVisualSpec(activeFinishCraft, theme.isDark),
    [activeFinishCraft, theme.isDark],
  );
  const effectivePaperTexture = resolveEffectivePaperTexture({
    override: craftConfig?.paperTexture,
    editionTexture: composition?.paperTexture ?? 'none',
    isDarkPaper: theme.isDark,
    paperFinish: theme.id,
  });

  const flipProgress = useSharedValue(effectiveFlipped ? 1 : 0);
  const [liveSaliencyAnchor, setLiveSaliencyAnchor] = useState<SaliencyAnchor | null>(null);

  // WP4 Visual Saliency ("visual eye") for Detail Study spreads:
  // Strictly disabled in `personal` space (zero temp disk I/O), active only on current page, cancelled on turn.
  const detailStudyPrimaryId = page.template === 'detail-study' ? (page.images[0]?.id ?? null) : null;
  const detailStudyPrimaryUri =
    page.template === 'detail-study'
      ? (page.images[0]?.thumbnailFileUri ?? page.images[0]?.originalFileUri ?? null)
      : null;

  useEffect(() => {
    setLiveSaliencyAnchor(null);
    if (
      page.template !== 'detail-study' ||
      !isCurrentPage ||
      space === 'personal' ||
      !detailStudyPrimaryUri
    ) {
      return;
    }
    let cancelled = false;
    void extractSaliencyAnchorJs(detailStudyPrimaryUri, () => cancelled).then((anchor) => {
      if (!cancelled && anchor && anchor.confidence >= 0.18) {
        setLiveSaliencyAnchor(anchor);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [detailStudyPrimaryId, detailStudyPrimaryUri, isCurrentPage, page.template, space]);

  useEffect(() => {
    flipProgress.value = withTiming(effectiveFlipped ? 1 : 0, {
      duration: 420,
      easing: Easing.bezier(0.22, 1, 0.36, 1),
    });
  }, [effectiveFlipped, flipProgress]);

  // Android 3D invariant: perspective MUST be first in transform array when flipping.
  // Crucially, at rest (flipProgress === 0 or 1), omit perspective/rotateY completely so Android
  // Fabric never forces a 3D hardware-layer projection matrix over nested expo-image or TextInput views.
  const frontAnimatedStyle = useAnimatedStyle(() => {
    if (flipProgress.value <= 0.001) {
      return {
        opacity: 1,
        transform: [],
      };
    }
    const deg = interpolate(flipProgress.value, [0, 1], [0, 180]);
    return {
      opacity: flipProgress.value < 0.5 ? 1 : 0,
      transform: [{ perspective: 1200 }, { rotateY: `${deg}deg` }],
    };
  });

  const backAnimatedStyle = useAnimatedStyle(() => {
    if (flipProgress.value >= 0.999) {
      return {
        opacity: 1,
        transform: [],
      };
    }
    const deg = interpolate(flipProgress.value, [0, 1], [-180, 0]);
    return {
      opacity: flipProgress.value >= 0.5 ? 1 : 0,
      transform: [{ perspective: 1200 }, { rotateY: `${deg}deg` }],
    };
  });

  const contentPadTop = topInset + 52;
  const contentPadBottom = bottomInset + 58;
  // Full-bleed spread width for high-density architectural renderer + 26dp museum inner box for fallback/special spreads
  const spreadWidth = Math.max(240, stageWidth);
  const spreadHeight = Math.max(300, stageHeight - contentPadTop - contentPadBottom);
  // Constrain full-screen editorial plate to golden monograph proportions (1.38-1.48) so tall 9:20 phones
  // NEVER stretch headers and footers far apart into an empty hollow void!
  const firstImg = page.images[0];
  const firstRatio =
    firstImg && firstImg.width && firstImg.height && firstImg.width > 0 && firstImg.height > 0
      ? firstImg.width / firstImg.height
      : 1;
  const targetPlateAspect = page.images.length === 1 && firstRatio >= 1.22 ? 1.38 : 1.48;
  const editorialCardHeight = Math.min(
    spreadHeight,
    Math.max(420, Math.round(spreadWidth * targetPlateAspect)),
  );
  const innerWidth = Math.max(210, stageWidth - 52);
  const innerHeight = Math.max(290, stageHeight - contentPadTop - contentPadBottom);

  const isDedicatedSpecialTemplate =
    page.template === 'chapter-opener' ||
    page.template === 'colophon-end' ||
    page.template === 'colophon-cover' ||
    page.template === 'cover-centered' ||
    page.template === 'contact-sheet' ||
    page.template === 'detail-study' ||
    page.template === 'full-bleed-edge';

  // High-density publication layout shared directly with the richest postcard architectures (`mode: 'spread'`)
  const architecturalSpreadLayout = useMemo(() => {
    if (isDedicatedSpecialTemplate || page.images.length === 0) return null;
    const arch = resolveDefaultEditorialArchitectureForPage(page);
    const baseSpec = getPostcardStyleById('current-spread');
    const themedSpec = {
      ...baseSpec,
      architecture: arch,
      paperBg: theme.bg,
      inkPrimary: theme.inkPrimary,
      inkSecondary: theme.inkSecondary,
      inkMuted: theme.inkMuted,
      borderColor: theme.hairline,
      isDark: theme.isDark,
    };
    return computePostcardLayout({
      page: { ...page, editorialArchitecture: arch },
      styleSpec: themedSpec,
      ipName: book.ipName,
      showPlateCode: true,
      cardWidth: spreadWidth,
      cardHeight: editorialCardHeight,
      mode: 'spread',
      textOverrides: page.textOverrides,
    });
  }, [
    book.ipName,
    editorialCardHeight,
    isDedicatedSpecialTemplate,
    page,
    spreadWidth,
    theme.bg,
    theme.hairline,
    theme.inkMuted,
    theme.inkPrimary,
    theme.inkSecondary,
    theme.isDark,
  ]);

  const pixelLayout = useMemo(
    () =>
      architecturalSpreadLayout
        ? {
            artworkSlots: [],
            blocks: [],
            minimalFooterRect: null,
            degradedMinimal: false,
            coverage: 0,
          }
        : solveZineSpreadPixelLayout({
            page,
            innerWidth,
            innerHeight,
            frameMount: activeMount,
          }),
    [activeMount, architecturalSpreadLayout, innerHeight, innerWidth, page],
  );

  const renderFrontSpread = () => {
    const primary = page.images[0];

    // New Extension 1: Chapter Opener divider spread
    if (page.template === 'chapter-opener') {
      const meta = composition?.chapterMeta;
      const previews = page.images.slice(0, 4);
      const swatches = meta?.swatchHexes ?? page.accentHexes;
      const chapterTitle = meta?.title ?? book.ipName;
      return (
        <View style={styles.chapterOpenerWrap}>
          <Text allowFontScaling={false} maxFontSizeMultiplier={1} style={[styles.microMono, { color: theme.inkMuted }]}>
            {meta?.subtitle ?? `${page.plateLabel} · MONOGRAPH CHAPTER`}
          </Text>
          <View style={styles.chapterOrdinalHost}>
            <ZineInPlaceFoilText
              baseColor={theme.inkPrimary}
              finishCraft={activeFinishCraft}
              fontSize={64}
              isDarkPaper={theme.isDark}
              style={styles.chapterOrdinalSerif}
              text={meta?.ordinal ?? String(page.pageNumber).padStart(2, '0')}
              tiltXSV={tiltXSV}
              tiltYSV={tiltYSV}
            />
          </View>
          <Text
            allowFontScaling={false}
            maxFontSizeMultiplier={1}
            numberOfLines={2}
            style={[
              styles.chapterTitleAccent,
              typography.resolveGalleryTitleFontStyle(chapterTitle, 26, { allowLatinSerif: true }),
              { color: theme.inkPrimary },
            ]}>
            {chapterTitle}
          </Text>
          <View
            style={[
              styles.chapterRule,
              { backgroundColor: finishSpec.id !== 'none' ? finishSpec.ruleStroke : theme.hairline },
            ]}
          />
          {swatches.length > 0 ? (
            <View style={styles.chapterSwatchBand}>
              {swatches.slice(0, 5).map((hex, i) => (
                <View key={`${hex}-${i}`} style={{ flex: 1, height: 5, backgroundColor: hex }} />
              ))}
            </View>
          ) : null}
          {previews.length > 0 ? (
            <View style={styles.chapterThumbStrip}>
              {previews.map((img) => (
                <Pressable
                  key={img.id}
                  onPress={() => onFocusImage(img)}
                  onPressIn={onArtworkTouchStart}
                  style={({ pressed }) => [
                    styles.chapterMiniThumb,
                    { borderColor: theme.hairline },
                    pressed && styles.pressed,
                  ]}
                >
                  <ZineArtworkImage
                    borderRadius={activeMount === 'none' ? 0 : ZINE_ARTWORK_PRINT_RADIUS}
                    contentFit="cover"
                    image={img}
                    onSettled={handleArtworkSettled}
                    priority={isCurrentPage ? 'high' : 'normal'}
                    slotDistance={slotDistance}
                    slotHeight={54}
                    slotWidth={44}
                    space={space}
                    theme={theme}
                  />
                </Pressable>
              ))}
            </View>
          ) : null}
        </View>
      );
    }

    // New Extension 2: Full-Bleed Edge spread (breaks white margins cleanly, corner floating placard)
    if (page.template === 'full-bleed-edge' && primary) {
      const box = fitArtworkBox(primary, stageWidth, Math.round(stageHeight * 0.78));
      const fullBleedPlate =
        page.textOverrides?.plateLabel !== undefined
          ? page.textOverrides.plateLabel.trim()
          : page.plateLabel;
      const fullBleedTitle =
        page.textOverrides?.title !== undefined
          ? page.textOverrides.title.trim()
          : (resolveDisplayTitle(primary) ?? '');
      const fullBleedSub =
        page.textOverrides?.subtitle !== undefined
          ? page.textOverrides.subtitle.trim()
          : '';
      return (
        <View style={styles.fullBleedEdgeWrap}>
          <Pressable
            onPress={() => onFocusImage(primary)}
            onPressIn={onArtworkTouchStart}
            style={({ pressed }) => [
              { width: box.width, height: box.height, overflow: 'hidden' },
              pressed && styles.pressed,
            ]}
          >
            <ZineArtworkImage
              borderRadius={activeMount === 'none' ? 0 : ZINE_ARTWORK_PRINT_RADIUS}
              image={primary}
              onSettled={handleArtworkSettled}
              priority={isCurrentPage ? 'high' : 'normal'}
              skeletonCode={page.plateLabel}
              slotDistance={slotDistance}
              slotHeight={box.height}
              slotWidth={box.width}
              space={space}
              theme={theme}
            />
          </Pressable>
          {fullBleedPlate || fullBleedTitle || fullBleedSub ? (
            <View
              pointerEvents="none"
              style={[
                styles.fullBleedCornerTag,
                {
                  backgroundColor: theme.bg,
                  borderColor: theme.hairline,
                  bottom: bottomInset + 64,
                },
              ]}
            >
              {fullBleedPlate ? (
                <Text
                  allowFontScaling={false}
                  maxFontSizeMultiplier={1}
                  style={[styles.microMono, { color: theme.inkPrimary }]}
                >
                  {fullBleedPlate}
                </Text>
              ) : null}
              {fullBleedTitle ? (
                <Text
                  allowFontScaling={false}
                  maxFontSizeMultiplier={1}
                  numberOfLines={1}
                  style={[
                    styles.fullBleedCornerTitle,
                    typography.resolveGalleryTitleFontStyle(fullBleedTitle, 11.5, {
                      allowLatinSerif: true,
                    }),
                    { color: theme.inkSecondary },
                  ]}
                >
                  {fullBleedTitle}
                </Text>
              ) : null}
              {fullBleedSub ? (
                <Text
                  allowFontScaling={false}
                  maxFontSizeMultiplier={1}
                  numberOfLines={1}
                  style={[styles.microMono, { color: theme.inkMuted, fontSize: 9.5 }]}
                >
                  {fullBleedSub}
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>
      );
    }

    // New Extension 3: Detail Study spread (complete full-frame + visual-saliency 1:1 magnified detail slice)
    if (page.template === 'detail-study' && primary) {
      const mainBox = fitArtworkBox(primary, innerWidth, Math.round(innerHeight * 0.48));
      const detailSize = Math.max(108, Math.min(Math.round(innerWidth * 0.44), Math.round(innerHeight * 0.28)));
      const fallbackAnchor = composition?.detailCropAnchor ?? { fx: 0.5, fy: 0.42, zoom: 2.2 };
      const anchor = liveSaliencyAnchor
        ? { fx: liveSaliencyAnchor.fx, fy: liveSaliencyAnchor.fy, zoom: fallbackAnchor.zoom }
        : fallbackAnchor;
      const cropShiftX = (0.5 - anchor.fx) * detailSize * (anchor.zoom - 1);
      const cropShiftY = (0.5 - anchor.fy) * detailSize * (anchor.zoom - 1);
      return (
        <View style={styles.detailStudyWrap}>
          <ZineMountedFrame
            backlitGlowHex={theme.isDark ? (primary.dominantHex ?? page.accentHexes[0] ?? null) : null}
            height={mainBox.height}
            isDarkPaper={theme.isDark}
            mount={activeMount}
            mountMode={activeMountMode}
            onPress={() => onFocusImage(primary)}
            onPressIn={onArtworkTouchStart}
            paperTexture={effectivePaperTexture}
            theme={theme}
            width={mainBox.width}
          >
            <ZineArtworkImage
              borderRadius={activeMount === 'none' ? 0 : ZINE_ARTWORK_PRINT_RADIUS}
              image={primary}
              onSettled={handleArtworkSettled}
              priority={isCurrentPage ? 'high' : 'normal'}
              skeletonCode={page.plateLabel}
              slotDistance={slotDistance}
              slotHeight={mainBox.height}
              slotWidth={mainBox.width}
              space={space}
              theme={theme}
            />
          </ZineMountedFrame>

          <View style={styles.detailStudyLowerRow}>
            <Pressable
              onPress={() => onFocusImage(primary)}
              style={({ pressed }) => [
                styles.detailZoomFrame,
                { width: detailSize, height: detailSize, borderColor: theme.hairline },
                pressed && styles.pressed,
              ]}
            >
              <View
                style={{
                  width: detailSize,
                  height: detailSize,
                  transform: [
                    { translateX: cropShiftX },
                    { translateY: cropShiftY },
                    { scale: anchor.zoom },
                  ],
                }}
              >
                <ZineArtworkImage
                  borderRadius={activeMount === 'none' ? 0 : ZINE_ARTWORK_PRINT_RADIUS}
                  contentFit="cover"
                  image={primary}
                  priority={isCurrentPage ? 'high' : 'normal'}
                  slotDistance={slotDistance}
                  slotHeight={detailSize}
                  slotWidth={detailSize}
                  space={space}
                  theme={theme}
                  zoomFactor={anchor.zoom}
                />
              </View>
            </Pressable>

            <View style={styles.detailMetaCol}>
              <Text allowFontScaling={false} maxFontSizeMultiplier={1} style={[styles.microMono, { color: theme.inkMuted }]}>
                DETAIL 1:1 · {anchor.zoom.toFixed(1)}×
              </Text>
              {(page.textOverrides?.title !== undefined
                ? page.textOverrides.title.trim()
                : (resolveDisplayTitle(primary) ?? '')) ? (
                <Text
                  allowFontScaling={false}
                  maxFontSizeMultiplier={1}
                  numberOfLines={2}
                  style={[
                    styles.plateCaptionSans,
                    typography.resolveGalleryTitleFontStyle(
                      page.textOverrides?.title !== undefined
                        ? page.textOverrides.title.trim()
                        : (resolveDisplayTitle(primary) ?? ''),
                      12.5,
                      { allowLatinSerif: true },
                    ),
                    { color: theme.inkPrimary },
                  ]}
                >
                  {page.textOverrides?.title !== undefined
                    ? page.textOverrides.title.trim()
                    : resolveDisplayTitle(primary)}
                </Text>
              ) : null}
              {[
                page.textOverrides?.plateLabel !== undefined
                  ? page.textOverrides.plateLabel.trim()
                  : page.plateLabel,
                page.textOverrides?.subtitle !== undefined
                  ? page.textOverrides.subtitle.trim()
                  : formatAspectCode(primary.width, primary.height),
              ].filter(Boolean).length > 0 ? (
                <Text allowFontScaling={false} maxFontSizeMultiplier={1} style={[styles.microMono, { color: theme.inkSecondary }]}>
                  {[
                    page.textOverrides?.plateLabel !== undefined
                      ? page.textOverrides.plateLabel.trim()
                      : page.plateLabel,
                    page.textOverrides?.subtitle !== undefined
                      ? page.textOverrides.subtitle.trim()
                      : formatAspectCode(primary.width, primary.height),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              ) : null}
              <ZinePaletteWidget
                hexes={page.accentHexes}
                kind={composition?.paletteWidget === 'none' ? 'dot-matrix' : (composition?.paletteWidget ?? 'dot-matrix')}
                theme={theme}
              />
            </View>
          </View>
        </View>
      );
    }

    // New Extension 6: Contact Sheet Index spread (4-6 harmonious images in 2x2 or 2x3 film contact grid)
    if (page.template === 'contact-sheet' && page.images.length >= 4) {
      const frames = page.images.slice(0, 6);
      const cols = 2;
      const rows = Math.ceil(frames.length / cols);
      const gap = 10;
      const cellW = Math.floor((innerWidth - gap * (cols - 1)) / cols);
      const maxCellH = Math.floor((innerHeight * 0.72 - gap * (rows - 1)) / rows);
      const cellH = Math.max(82, Math.min(Math.round(cellW * 0.92), maxCellH));
      const contactTitle =
        page.textOverrides?.title !== undefined ? page.textOverrides.title.trim() : null;
      const contactPlate =
        page.textOverrides?.plateLabel !== undefined ? page.textOverrides.plateLabel.trim() : null;
      const contactSub =
        page.textOverrides?.subtitle !== undefined ? page.textOverrides.subtitle.trim() : null;
      const contactLeftHeader =
        contactTitle !== null || contactPlate !== null
          ? [contactPlate !== null ? contactPlate : page.plateLabel, contactTitle]
              .filter((v): v is string => Boolean(v))
              .join(' · ')
          : `CONTACT SHEET · ${book.ipName.toUpperCase()}`;
      const contactRightHeader =
        contactSub !== null ? contactSub : `${String(frames.length).padStart(2, '0')} FRAMES`;
      return (
        <View style={styles.contactSheetWrap}>
          {contactLeftHeader || contactRightHeader ? (
            <View style={styles.contactSheetHeader}>
              {contactLeftHeader ? (
                <Text numberOfLines={1} style={[styles.microMono, { color: theme.inkMuted, flexShrink: 1 }]}>
                  {contactLeftHeader}
                </Text>
              ) : (
                <View style={{ flex: 1 }} />
              )}
              {contactRightHeader ? (
                <Text style={[styles.microMono, { color: theme.inkMuted }]}>
                  {contactRightHeader}
                </Text>
              ) : null}
            </View>
          ) : null}
          <View style={[styles.contactSheetGrid, { gap }]}>
            {frames.map((img, idx) => (
              <Pressable
                key={img.id}
                onPress={() => onFocusImage(img)}
                onPressIn={onArtworkTouchStart}
                style={({ pressed }) => [
                  styles.contactSheetCell,
                  { width: cellW, borderColor: theme.hairline, backgroundColor: theme.cardBg },
                  pressed && styles.pressed,
                ]}
              >
                <View style={{ width: cellW - 8, height: cellH - 18, overflow: 'hidden', position: 'relative' }}>
                  <ZineArtworkImage
                    borderRadius={activeMount === 'none' ? 0 : ZINE_ARTWORK_PRINT_RADIUS}
                    contentFit="contain"
                    image={img}
                    onSettled={handleArtworkSettled}
                    priority={isCurrentPage ? 'high' : 'normal'}
                    skeletonCode={`${String(idx + 1).padStart(2, '0')}A`}
                    slotDistance={slotDistance}
                    slotHeight={Math.max(20, cellH - 18)}
                    slotWidth={Math.max(20, cellW - 8)}
                    space={space}
                    theme={theme}
                  />
                </View>
                <Text style={[styles.contactFrameNum, { color: theme.inkMuted }]}>
                  {String(idx + 1).padStart(2, '0')}A
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      );
    }

    if (page.template === 'cover-centered' && primary) {
      const box = fitArtworkBox(primary, Math.round(innerWidth * 0.8), Math.round(innerHeight * 0.56));
      const coverTitle =
        page.textOverrides?.title !== undefined ? page.textOverrides.title.trim() : book.ipName;
      const customCoverPlate =
        page.textOverrides?.plateLabel !== undefined ? page.textOverrides.plateLabel.trim() : null;
      const customCoverSub =
        page.textOverrides?.subtitle !== undefined ? page.textOverrides.subtitle.trim() : null;
      const coverEyebrow =
        customCoverPlate !== null
          ? [customCoverPlate, customCoverSub !== null ? customCoverSub : book.dateRangeLabel]
              .filter((v): v is string => Boolean(v))
              .join(' · ')
          : [`PIXORY EDITION · VOL.${String(book.volumeIndex + 1).padStart(2, '0')}`, customCoverSub !== null ? customCoverSub : book.dateRangeLabel]
              .filter((v): v is string => Boolean(v))
              .join(' · ');
      return (
        <View style={styles.coverCenteredSpread}>
          {coverEyebrow ? (
            <Text
              allowFontScaling={false}
              maxFontSizeMultiplier={1}
              style={[
                styles.microMono,
                { color: finishSpec.isMetallic ? finishSpec.baseInk : theme.inkMuted },
              ]}
            >
              {coverEyebrow}
            </Text>
          ) : null}
          <ZineMountedFrame
            height={box.height}
            isDarkPaper={theme.isDark}
            mount={activeMount}
            mountMode={activeMountMode}
            onPress={() => onFocusImage(primary)}
            onPressIn={onArtworkTouchStart}
            paperTexture={effectivePaperTexture}
            theme={theme}
            width={box.width}
          >
            <ZineArtworkImage
              borderRadius={activeMount === 'none' ? 0 : ZINE_ARTWORK_PRINT_RADIUS}
              image={primary}
              onSettled={handleArtworkSettled}
              priority={isCurrentPage ? 'high' : 'normal'}
              skeletonCode="COVER"
              slotDistance={slotDistance}
              slotHeight={box.height}
              slotWidth={box.width}
              space={space}
              theme={theme}
            />
          </ZineMountedFrame>
          <View style={styles.coverCenteredFoot}>
            {coverTitle ? (
              <ZineInPlaceFoilText
                baseColor={theme.inkPrimary}
                finishCraft={activeFinishCraft}
                fontSize={28}
                isDarkPaper={theme.isDark}
                numberOfLines={2}
                style={[
                  styles.coverCenteredTitle,
                  typography.resolveGalleryTitleFontStyle(coverTitle, 28, { allowLatinSerif: true }),
                ]}
                text={coverTitle}
                tiltXSV={tiltXSV}
                tiltYSV={tiltYSV}
              />
            ) : null}
            <View style={styles.dotPaletteRow}>
              <ZinePaletteWidget hexes={page.accentHexes} kind="dot-matrix" theme={theme} />
              <Text allowFontScaling={false} maxFontSizeMultiplier={1} style={[styles.microMono, { color: theme.inkSecondary }]}>
                {String(book.volumeImageCount).padStart(2, '0')} PLATES
              </Text>
            </View>
          </View>
        </View>
      );
    }

    if (page.template === 'colophon-cover' && primary) {
      const heroW = Math.round(innerWidth * 0.78);
      const heroH = Math.round(innerHeight * 0.56);
      const box = fitArtworkBox(primary, heroW, heroH);
      const coverTitle =
        page.textOverrides?.title !== undefined ? page.textOverrides.title.trim() : book.ipName;
      const coverLeftMeta =
        page.textOverrides?.plateLabel !== undefined
          ? page.textOverrides.plateLabel.trim()
          : `PIXORY MONOGRAPH · VOL.${String(book.volumeIndex + 1).padStart(2, '0')}`;
      const coverRightMeta =
        page.textOverrides?.subtitle !== undefined
          ? page.textOverrides.subtitle.trim()
          : book.dateRangeLabel;
      return (
        <View style={styles.coverSpread}>
          <View style={styles.coverTopMetaRow}>
            <Text
              allowFontScaling={false}
              maxFontSizeMultiplier={1}
              style={[
                styles.microMono,
                { color: finishSpec.isMetallic ? finishSpec.baseInk : theme.inkMuted },
              ]}
            >
              {coverLeftMeta}
            </Text>
            <Text
              allowFontScaling={false}
              maxFontSizeMultiplier={1}
              style={[styles.microMono, { color: theme.inkMuted }]}
            >
              {coverRightMeta}
            </Text>
          </View>

          <View style={styles.coverImageRightWrap}>
            <ZineMountedFrame
              height={box.height}
              isDarkPaper={theme.isDark}
              mount={activeMount}
              mountMode={activeMountMode}
              onPress={() => onFocusImage(primary)}
              onPressIn={onArtworkTouchStart}
              paperTexture={effectivePaperTexture}
              theme={theme}
              width={box.width}
            >
              <ZineArtworkImage
                borderRadius={activeMount === 'none' ? 0 : ZINE_ARTWORK_PRINT_RADIUS}
                image={primary}
                onSettled={handleArtworkSettled}
                priority={isCurrentPage ? 'high' : 'normal'}
                skeletonCode="COVER"
                slotDistance={slotDistance}
                slotHeight={box.height}
                slotWidth={box.width}
                space={space}
                theme={theme}
              />
            </ZineMountedFrame>
          </View>

          <View style={styles.coverTitleBlock}>
            {coverTitle ? (
              <ZineInPlaceFoilText
                baseColor={theme.inkPrimary}
                finishCraft={activeFinishCraft}
                fontSize={30}
                isDarkPaper={theme.isDark}
                numberOfLines={2}
                style={[
                  styles.coverAccentTitle,
                  typography.resolveGalleryTitleFontStyle(coverTitle, 30, { allowLatinSerif: true }),
                ]}
                text={coverTitle}
                tiltXSV={tiltXSV}
                tiltYSV={tiltYSV}
              />
            ) : null}
            <View style={styles.coverMetaFootRow}>
              <Text allowFontScaling={false} maxFontSizeMultiplier={1} style={[styles.microMono, { color: theme.inkSecondary }]}>
                {String(book.volumeImageCount).padStart(2, '0')} PLATES
              </Text>
              <ZinePaletteWidget hexes={page.accentHexes} kind="proportional-bar" theme={theme} />
            </View>
          </View>
        </View>
      );
    }

    if (page.template === 'colophon-end') {
      return (
        <View style={styles.colophonEndWrap}>
          <Text allowFontScaling={false} maxFontSizeMultiplier={1} style={[styles.microMono, { color: theme.inkMuted }]}>END OF EDITION</Text>
          <Text
            allowFontScaling={false}
            maxFontSizeMultiplier={1}
            numberOfLines={2}
            style={[
              styles.colophonEndTitle,
              typography.resolveGalleryTitleFontStyle(book.ipName, 26, { allowLatinSerif: true }),
              { color: theme.inkPrimary },
            ]}
          >
            {book.ipName}
          </Text>
          <View
            style={[
              styles.colophonRule,
              { backgroundColor: finishSpec.id !== 'none' ? finishSpec.ruleStroke : theme.hairline },
            ]}
          />

          {book.bookPaletteHexes.length > 0 ? (
            <View style={styles.colophonSpectrumStrip}>
              {book.bookPaletteHexes.map((hex) => (
                <View
                  key={hex}
                  style={[styles.colophonSpectrumBar, { backgroundColor: hex }]}
                />
              ))}
            </View>
          ) : null}

          <View style={styles.colophonStatGrid}>
            <View style={styles.colophonStatItem}>
              <Text style={[styles.colophonStatNum, { color: theme.inkPrimary }]}>
                {String(book.volumeImageCount).padStart(2, '0')}
              </Text>
              <Text style={[styles.colophonStatLabel, { color: theme.inkMuted }]}>本册收录</Text>
            </View>
            <View style={[styles.colophonStatDivider, { backgroundColor: theme.hairline }]} />
            <View style={styles.colophonStatItem}>
              <Text style={[styles.colophonStatNum, { color: theme.inkPrimary }]}>
                {String(book.pages.length).padStart(2, '0')}
              </Text>
              <Text style={[styles.colophonStatLabel, { color: theme.inkMuted }]}>画册总页</Text>
            </View>
            <View style={[styles.colophonStatDivider, { backgroundColor: theme.hairline }]} />
            <View style={styles.colophonStatItem}>
              <Text style={[styles.colophonStatNum, { color: theme.inkPrimary }]}>
                {book.editionMode === 'mix' ? 'MIX' : `V${String(book.volumeIndex + 1).padStart(2, '0')}`}
              </Text>
              <Text style={[styles.colophonStatLabel, { color: theme.inkMuted }]}>
                {book.editionMode === 'mix' ? '混编特辑' : '分册编号'}
              </Text>
            </View>
          </View>

          {(onNextVolume || onSwitchToMix || onOpenDirectory) ? (
            <View style={styles.colophonActionRow}>
              {onNextVolume ? (
                <Pressable
                  accessibilityLabel={
                    nextVolumeLabel ??
                    (book.volumeCount > 1
                      ? book.volumeIndex + 1 < book.volumeCount
                        ? `翻开下一卷 VOL.${String(book.volumeIndex + 2).padStart(2, '0')}`
                        : '回到第一卷 VOL.01'
                      : '重新策展下一版')
                  }
                  onPress={onNextVolume}
                  onPressIn={onArtworkTouchStart}
                  style={({ pressed }) => [
                    styles.colophonPrimaryBtn,
                    { borderColor: theme.inkPrimary, backgroundColor: theme.inkPrimary },
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[styles.colophonPrimaryBtnText, { color: theme.bg }]}>
                    {nextVolumeLabel ??
                      (book.volumeCount > 1
                        ? book.volumeIndex + 1 < book.volumeCount
                          ? `翻开下一卷 VOL.${String(book.volumeIndex + 2).padStart(2, '0')}`
                          : '回到第一卷 VOL.01'
                        : '重新策展下一版')}
                  </Text>
                </Pressable>
              ) : null}
              {onSwitchToMix ? (
                <Pressable
                  accessibilityLabel="开启随机混编特辑"
                  onPress={onSwitchToMix}
                  onPressIn={onArtworkTouchStart}
                  style={({ pressed }) => [
                    styles.colophonSecondaryBtn,
                    { borderColor: theme.hairline },
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons color={theme.inkSecondary} name="shuffle-outline" size={13} />
                  <Text style={[styles.colophonSecondaryBtnText, { color: theme.inkSecondary }]}>
                    随机混编
                  </Text>
                </Pressable>
              ) : null}
              {onOpenDirectory ? (
                <Pressable
                  accessibilityLabel="打开画册版本目录"
                  onPress={onOpenDirectory}
                  onPressIn={onArtworkTouchStart}
                  style={({ pressed }) => [
                    styles.colophonSecondaryBtn,
                    { borderColor: theme.hairline },
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons color={theme.inkSecondary} name="albums-outline" size={13} />
                  <Text style={[styles.colophonSecondaryBtnText, { color: theme.inkSecondary }]}>
                    版本目录
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}

          <Text style={[styles.colophonStampFoot, { color: theme.inkMuted }]}>
            PIXORY ARCHIVE EDITION · {book.dateRangeLabel}
          </Text>
        </View>
      );
    }

    // High-density publication spread renderer (mirrors the richest museum/magazine/archival export architectures
    // directly inside the Zine reader: double rules, corner registration marks, serif folio ordinals, 2-col spec
    // tables, diagonal staggered diptychs, film sprockets & editorial margins with 0% crop and zero overlap).
    if (architecturalSpreadLayout && primary) {
      const resolveInk = (role: PostcardColorRole): string => {
        if (role === 'secondary') return theme.inkSecondary;
        if (role === 'muted') return theme.inkMuted;
        if (role === 'onBand') return '#F3F3EF';
        return theme.inkPrimary;
      };
      const { swatchStrip } = architecturalSpreadLayout;
      const isSwatchBar = swatchStrip.shape === 'bar';
      const isSwatchTile = swatchStrip.shape === 'tile';
      const isSwatchVertical = swatchStrip.shape === 'vertical-bar';
      const isSwatchSpectrum = swatchStrip.shape === 'spectrum';
      const swatchItemW = isSwatchTile
        ? swatchStrip.dotSize * 2.1
        : isSwatchBar
          ? swatchStrip.dotSize * 2.2
          : swatchStrip.dotSize;
      const swatchItemH = isSwatchTile
        ? swatchStrip.dotSize
        : isSwatchBar
          ? Math.max(3, swatchStrip.dotSize * 0.65)
          : swatchStrip.dotSize;

      return (
        <View
          style={[
            styles.pixelSpreadStage,
            {
              width: spreadWidth,
              height: editorialCardHeight,
              alignSelf: 'center',
            },
          ]}
        >
          {/* Architectural chrome: bands, pigment seals, thick rules, hairlines, corner ticks, spine seam & sprockets */}
          {architecturalSpreadLayout.chromeElements.map((el, idx) => (
            <View
              key={`arch-chrome-${idx}`}
              pointerEvents="none"
              style={[
                styles.archAbsLayer,
                el.kind === 'band'
                  ? {
                      backgroundColor: theme.isDark ? '#070709' : '#171614',
                      height: el.h,
                      left: el.x,
                      top: el.y,
                      width: el.w,
                    }
                  : el.kind === 'accent-block'
                    ? {
                        backgroundColor: el.fillColor ?? theme.inkPrimary,
                        height: el.h,
                        left: el.x,
                        top: el.y,
                        width: el.w,
                      }
                    : el.kind === 'thick-rule'
                      ? {
                          backgroundColor: finishSpec.isMetallic ? finishSpec.baseInk : theme.inkPrimary,
                          height: el.h,
                          left: el.x,
                          top: el.y,
                          width: el.w,
                        }
                      : el.kind === 'inner-hairline'
                        ? {
                            borderColor: finishSpec.id !== 'none' ? finishSpec.ruleStroke : theme.hairline,
                            borderWidth: StyleSheet.hairlineWidth,
                            height: el.h,
                            left: el.x,
                            top: el.y,
                            width: el.w,
                          }
                        : el.kind === 'sprocket'
                          ? {
                              backgroundColor: theme.isDark
                                ? 'rgba(255,255,255,0.22)'
                                : 'rgba(23,22,20,0.18)',
                              borderRadius: 1,
                              height: el.h,
                              left: el.x,
                              top: el.y,
                              width: el.w,
                            }
                          : {
                              backgroundColor: finishSpec.id !== 'none' ? finishSpec.ruleStroke : theme.hairline,
                              height: el.h,
                              left: el.x,
                              top: el.y,
                              width: el.w,
                            },
              ]}
            />
          ))}

          {/* Multi-image group copperplate impression: ONE unified deboss frame enclosing the whole artwork group */}
          {activeMount === 'plate-mark' && activeMountMode === 'group-plate' ? (
            <View
              pointerEvents="none"
              style={{
                height: architecturalSpreadLayout.artBounds.h + PLATE_MARK_SPEC.groupPadDp * 2,
                left: Math.max(2, architecturalSpreadLayout.artBounds.x - PLATE_MARK_SPEC.groupPadDp),
                position: 'absolute',
                top: Math.max(2, architecturalSpreadLayout.artBounds.y - PLATE_MARK_SPEC.groupPadDp),
                width: Math.min(
                  spreadWidth - 4,
                  architecturalSpreadLayout.artBounds.w + PLATE_MARK_SPEC.groupPadDp * 2,
                ),
              }}
            >
              <CopperplateImpressionOverlay
                height={architecturalSpreadLayout.artBounds.h + PLATE_MARK_SPEC.groupPadDp * 2}
                isDarkPaper={theme.isDark}
                width={Math.min(
                  spreadWidth - 4,
                  architecturalSpreadLayout.artBounds.w + PLATE_MARK_SPEC.groupPadDp * 2,
                )}
              />
            </View>
          ) : null}

          {/* Interactive zero-crop artworks mounted in exact pixel coordinates */}
          {architecturalSpreadLayout.slots.map((slot, slotIdx) => {
            const img = page.images[slot.imageIndex];
            if (!img) return null;
            return (
              <View
                key={`arch-slot-${img.id}-${slot.imageIndex}-${slotIdx}`}
                style={{
                  position: 'absolute',
                  left: slot.x,
                  top: slot.y,
                  width: slot.w,
                  height: slot.h,
                }}
              >
                <ZineMountedFrame
                  backlitGlowHex={theme.isDark ? (img.dominantHex ?? page.accentHexes[0] ?? null) : null}
                  height={slot.h}
                  isDarkPaper={theme.isDark}
                  mount={activeMount}
                  mountMode={activeMountMode}
                  onPress={() => onFocusImage(img)}
                  onPressIn={onArtworkTouchStart}
                  paperTexture={effectivePaperTexture}
                  theme={theme}
                  width={slot.w}
                >
                  <ZineArtworkImage
                    borderRadius={activeMount === 'none' ? 0 : ZINE_ARTWORK_PRINT_RADIUS}
                    image={img}
                    onSettled={handleArtworkSettled}
                    priority={isCurrentPage ? 'high' : 'normal'}
                    skeletonCode={
                      page.images.length > 1 ? `0${slot.imageIndex + 1}` : page.plateLabel
                    }
                    slotDistance={slotDistance}
                    slotHeight={slot.h}
                    slotWidth={slot.w}
                    space={space}
                    theme={theme}
                  />
                </ZineMountedFrame>
              </View>
            );
          })}

          {/* Structured publication typography blocks (Playfair Serif display & optical Latin titles, system CJK '600', JetBrainsMono specs + in-place foil) */}
          {architecturalSpreadLayout.textBlocks.map((tb) => {
            const isSerif = tb.tier === 'serifDisplay';
            const isMono = tb.tier !== 'title' && !isSerif;
            const isLatinTitle = !isSerif && !isMono && typography.isPureLatinText(tb.text);
            const effFontSize = isLatinTitle
              ? typography.resolveOpticalLatinTitleSize(tb.fontSize)
              : tb.fontSize;
            const minLineRatio = isSerif ? 1.34 : isMono ? 1.30 : 1.28;
            const effLineHeight = Math.max(tb.lineHeight, Math.ceil(effFontSize * minLineRatio));
            const effBoxHeight = Math.max(
              tb.h,
              tb.maxLines > 1 ? effLineHeight * tb.maxLines : effLineHeight,
            );
            const isEyebrowFoil = tb.tier === 'eyebrow' && finishSpec.isMetallic && tb.colorRole !== 'onBand';
            const baseInk = isEyebrowFoil ? finishSpec.baseInk : resolveInk(tb.colorRole);
            const blockStyle = [
              styles.archTextBlock,
              {
                fontFamily: isSerif || isLatinTitle
                  ? typography.family.serif
                  : isMono
                    ? typography.family.numeric
                    : typography.family.sansMedium,
                fontSize: effFontSize,
                fontWeight: (!isSerif && !isMono && !isLatinTitle ? '600' : '400') as '600' | '400',
                height: effBoxHeight,
                left: tb.x,
                letterSpacing: tb.letterSpacing,
                lineHeight: effLineHeight,
                textAlign: tb.align,
                top: tb.y,
                width: tb.w,
              },
            ];
            if (isSerif && activeFinishCraft !== 'none' && tb.colorRole !== 'onBand') {
              return (
                <ZineInPlaceFoilText
                  baseColor={baseInk}
                  finishCraft={activeFinishCraft}
                  fontSize={effFontSize}
                  isDarkPaper={theme.isDark}
                  key={tb.id}
                  numberOfLines={tb.maxLines}
                  style={blockStyle}
                  text={tb.text}
                  tiltXSV={tiltXSV}
                  tiltYSV={tiltYSV}
                />
              );
            }
            return (
              <Text
                allowFontScaling={false}
                key={tb.id}
                maxFontSizeMultiplier={1}
                numberOfLines={tb.maxLines}
                pointerEvents="none"
                style={[blockStyle, { color: baseInk }]}
              >
                {tb.text}
              </Text>
            );
          })}

          {/* Deduplicated OKLab pigment swatches (dots, bars, vertical Japanese bar, seamless spectrum, Pantone tiles) */}
          {swatchStrip.visible && swatchStrip.items.length > 0 ? (
            isSwatchVertical ? (
              <View
                pointerEvents="none"
                style={[
                  styles.archAbsLayer,
                  {
                    flexDirection: 'column',
                    gap: swatchStrip.gap,
                    height: swatchStrip.h,
                    left: swatchStrip.x,
                    top: swatchStrip.y,
                    width: swatchStrip.w,
                  },
                ]}
              >
                {swatchStrip.items.map((hex, idx) => (
                  <View key={`${hex}-${idx}`} style={{ backgroundColor: hex, borderRadius: 1, flex: 1 }} />
                ))}
              </View>
            ) : isSwatchSpectrum ? (
              <View
                pointerEvents="none"
                style={[
                  styles.archSwatchRow,
                  {
                    gap: 0,
                    height: swatchStrip.h,
                    left: swatchStrip.x,
                    top: swatchStrip.y,
                    width: swatchStrip.w,
                  },
                ]}
              >
                {swatchStrip.items.map((hex, idx) => (
                  <View key={`${hex}-${idx}`} style={{ backgroundColor: hex, flex: 1, height: swatchStrip.h }} />
                ))}
              </View>
            ) : (
              <View
                pointerEvents="none"
                style={[
                  styles.archSwatchRow,
                  {
                    gap: swatchStrip.gap,
                    height: Math.max(swatchItemH, swatchStrip.h),
                    justifyContent:
                      swatchStrip.align === 'center'
                        ? 'center'
                        : swatchStrip.align === 'right'
                          ? 'flex-end'
                          : 'flex-start',
                    left: swatchStrip.x,
                    top: swatchStrip.y,
                    width: swatchStrip.w,
                  },
                ]}
              >
                {swatchStrip.items.map((hex, idx) => (
                  <View
                    key={`${hex}-${idx}`}
                    style={{
                      backgroundColor: hex,
                      borderColor: isSwatchTile ? theme.hairline : 'transparent',
                      borderRadius: isSwatchTile || isSwatchBar ? 1.5 : 99,
                      borderWidth: isSwatchTile ? StyleSheet.hairlineWidth : 0,
                      height: swatchItemH,
                      width: swatchItemW,
                    }}
                  />
                ))}
              </View>
            )
          ) : null}
        </View>
      );
    }

    // Fallback pixel-exact spread renderer
    if (!primary || pixelLayout.artworkSlots.length === 0) return null;
    const showStripIndexPills = page.template === 'triptych-strip' && page.images.length >= 3;

    return (
      <View style={[styles.pixelSpreadStage, { width: innerWidth, height: innerHeight }]}>
        {pixelLayout.artworkSlots.map((slot) => {
          const img = page.images[slot.imageIndex];
          if (!img) return null;
          return (
            <View
              key={`${img.id}-${slot.imageIndex}`}
              style={{
                position: 'absolute',
                left: slot.x,
                top: slot.y,
                width: slot.w,
                height: slot.h,
              }}
            >
              <ZineMountedFrame
                height={slot.h}
                isDarkPaper={theme.isDark}
                mount={activeMount}
                mountMode={activeMountMode}
                onPress={() => onFocusImage(img)}
                onPressIn={onArtworkTouchStart}
                paperTexture={effectivePaperTexture}
                theme={theme}
                width={slot.w}
              >
                <ZineArtworkImage
                  borderRadius={activeMount === 'none' ? 0 : ZINE_ARTWORK_PRINT_RADIUS}
                  image={img}
                  onSettled={handleArtworkSettled}
                  priority={isCurrentPage ? 'high' : 'normal'}
                  skeletonCode={page.images.length > 1 ? `0${slot.imageIndex + 1}` : page.plateLabel}
                  slotDistance={slotDistance}
                  slotHeight={slot.h}
                  slotWidth={slot.w}
                  space={space}
                  theme={theme}
                />
              </ZineMountedFrame>
              {showStripIndexPills ? (
                <View pointerEvents="none" style={styles.triptychStripIndexPill}>
                  <Text style={styles.triptychStripIndexText}>0{slot.imageIndex + 1}</Text>
                </View>
              ) : null}
            </View>
          );
        })}

        {/* Strict single-source typography layer: EITHER solved blocks OR minimal 1-line footer, NEVER both */}
        {pixelLayout.blocks.length > 0 ? (
          <ZineEditorialBlocksLayer
            accentHexes={page.accentHexes}
            aspectCode={formatAspectCode(primary.width, primary.height)}
            blocks={pixelLayout.blocks}
            dateCode={formatPostmarkDate(primary.createdAt)}
            ipName={book.ipName}
            pageNumber={page.pageNumber}
            paletteWidget={composition?.paletteWidget ?? 'dot-matrix'}
            plateLabel={page.plateLabel}
            primaryImage={primary}
            theme={theme}
            volumeIndex={book.volumeIndex}
          />
        ) : null}

        {pixelLayout.minimalFooterRect ? (
          <View
            pointerEvents="none"
            style={[
              styles.pixelMinimalFooter,
              {
                left: pixelLayout.minimalFooterRect.x,
                top: pixelLayout.minimalFooterRect.y,
                width: pixelLayout.minimalFooterRect.w,
                height: pixelLayout.minimalFooterRect.h,
              },
            ]}
          >
            <Text style={[styles.microMono, { color: theme.inkSecondary }]}>{page.plateLabel}</Text>
            <ZinePaletteWidget
              hexes={page.accentHexes}
              kind={
                composition?.paletteWidget && composition.paletteWidget !== 'none'
                  ? composition.paletteWidget
                  : 'dot-matrix'
              }
              theme={theme}
            />
          </View>
        ) : null}
      </View>
    );
  };

  const singleImage = page.images.length === 1 ? page.images[0] : null;

  return (
    <View style={[styles.pageRoot, { backgroundColor: theme.bg, width: stageWidth, height: stageHeight }]}>
      {slotDistance <= 1 && effectivePaperTexture !== 'none' ? (
        <ZinePaperTextureLayer
          color={theme.grainColor}
          height={stageHeight}
          opacity={theme.grainOpacity}
          texture={effectivePaperTexture}
          width={stageWidth}
        />
      ) : null}
      <ZinePrintMarksLayer
        bottomInset={bottomInset}
        marks={
          architecturalSpreadLayout
            ? (composition?.printMarks ?? []).filter((m) => m === 'spine-crease')
            : (composition?.printMarks ?? [])
        }
        stageHeight={stageHeight}
        stageWidth={stageWidth}
        theme={theme}
        topInset={topInset}
      />

      {/* Front Face (External flip button deliberately removed — flip lives inside the artwork preview card) */}
      {canFlipInPlace ? (
        <Animated.View
          collapsable={false}
          pointerEvents={effectiveFlipped ? 'none' : 'box-none'}
          style={[
            styles.faceLayer,
            page.template === 'full-bleed-edge'
              ? styles.fullBleedFaceLayer
              : {
                  paddingHorizontal: architecturalSpreadLayout ? 0 : 26,
                  paddingTop: contentPadTop,
                  paddingBottom: contentPadBottom,
                },
            frontAnimatedStyle,
          ]}
        >
          <View
            style={[
              styles.spreadBody,
              page.craftBorderId
                ? {
                    transform: [
                      {
                        scale: resolveCraftBorderContentScale(
                          page.craftBorderId,
                          stageWidth,
                          stageHeight,
                        ),
                      },
                    ],
                  }
                : null,
            ]}
          >
            {renderFrontSpread()}
          </View>
          {page.craftBorderId ? (
            <ZinePageCraftBorderOverlay
              borderId={page.craftBorderId}
              frameCodeLabel={`${String(page.pageNumber).padStart(2, '0')}A`}
              height={stageHeight}
              paletteHexes={page.accentHexes}
              seed={page.images[0]?.id ?? page.pageNumber}
              theme={theme}
              width={stageWidth}
            />
          ) : null}
        </Animated.View>
      ) : (
        <View
          collapsable={false}
          pointerEvents="box-none"
          style={[
            styles.faceLayer,
            page.template === 'full-bleed-edge'
              ? styles.fullBleedFaceLayer
              : {
                  paddingHorizontal: architecturalSpreadLayout ? 0 : 26,
                  paddingTop: contentPadTop,
                  paddingBottom: contentPadBottom,
                },
          ]}
        >
          <View
            style={[
              styles.spreadBody,
              page.craftBorderId
                ? {
                    transform: [
                      {
                        scale: resolveCraftBorderContentScale(
                          page.craftBorderId,
                          stageWidth,
                          stageHeight,
                        ),
                      },
                    ],
                  }
                : null,
            ]}
          >
            {renderFrontSpread()}
          </View>
          {page.craftBorderId ? (
            <ZinePageCraftBorderOverlay
              borderId={page.craftBorderId}
              frameCodeLabel={`${String(page.pageNumber).padStart(2, '0')}A`}
              height={stageHeight}
              paletteHexes={page.accentHexes}
              seed={page.images[0]?.id ?? page.pageNumber}
              theme={theme}
              width={stageWidth}
            />
          ) : null}
        </View>
      )}

      {/* Phase 2: Restrained <=8% gallery ambient light overlay (Skia komorebi shader / OTA 35° warm window beam) */}
      {slotDistance <= 1 && !effectiveFlipped && craftConfig && craftConfig.ambientLight !== 'none' ? (
        <ZineAmbientLightOverlay
          active={isCurrentPage && isReaderActive}
          ambientLight={craftConfig.ambientLight}
          height={stageHeight}
          isDarkPaper={theme.isDark}
          width={stageWidth}
        />
      ) : null}

      {/* Phase 2: Cover Vellum Interleaf (tap or first left-swipe peels open cleanly with zero pager conflict) */}
      {!effectiveFlipped &&
      (page.template === 'colophon-cover' || page.template === 'cover-centered') &&
      Boolean(craftConfig?.vellumInterleaf) &&
      onPeelCoverVellum &&
      onDrapeCoverVellum ? (
        <ZineVellumInterleaf
          bottomInset={bottomInset}
          dateRangeLabel={book.dateRangeLabel}
          ipName={book.ipName}
          isDarkPaper={theme.isDark}
          onDrapeClose={onDrapeCoverVellum}
          onPeelOpen={onPeelCoverVellum}
          revealed={coverVellumRevealed}
          stageHeight={stageHeight}
          stageWidth={stageWidth}
          topInset={topInset}
          visible
          volumeLabel={`VOL.${String(book.volumeIndex + 1).padStart(2, '0')}`}
        />
      ) : null}

      {/* Back Face: lazily mounted ONLY on active page when flipped; stays mounted 450ms during flip-back */}
      {canFlipInPlace && singleImage && backMounted ? (
        <Animated.View
          pointerEvents={effectiveFlipped ? 'auto' : 'none'}
          style={[
            styles.faceLayer,
            styles.backFacePadding,
            {
              paddingTop: topInset + 56,
              paddingBottom: bottomInset + 24,
            },
            backAnimatedStyle,
          ]}
        >
          <ZinePostcardBackFace
            active={effectiveFlipped}
            image={
              page.textOverrides?.backNote !== undefined
                ? { ...singleImage, note: page.textOverrides.backNote }
                : singleImage
            }
            ipName={book.ipName}
            onFlipBack={onToggleFlip}
            onNoteEditingChange={onNoteEditingChange}
            onNoteUpdated={onNoteUpdated}
            onOpenViewer={onOpenViewer}
            onToast={onToast}
            paperTexture={effectivePaperTexture}
            plateLabel={
              page.textOverrides?.plateLabel !== undefined
                ? page.textOverrides.plateLabel
                : page.plateLabel
            }
            space={space}
            stageHeight={stageHeight}
            stageWidth={stageWidth}
            theme={theme}
          />
        </Animated.View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  archAbsLayer: {
    position: 'absolute',
  },
  archTextBlock: {
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    position: 'absolute',
  },
  archSwatchRow: {
    alignItems: 'center',
    flexDirection: 'row',
    position: 'absolute',
  },
  artworkSlotRoot: {
    // Absolute fill (no % resolution / no parent overflow:hidden clip) avoids Android Fabric ExpoImage blanking
    ...StyleSheet.absoluteFillObject,
  },
  artworkFill: {
    height: '100%',
    width: '100%',
  },
  skeletonOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 12,
  },
  skeletonInnerRule: {
    ...StyleSheet.absoluteFillObject,
    borderWidth: StyleSheet.hairlineWidth,
    margin: 10,
  },
  skeletonCrossH: {
    height: StyleSheet.hairlineWidth,
    position: 'absolute',
    width: 18,
  },
  skeletonCrossV: {
    height: 18,
    position: 'absolute',
    width: StyleSheet.hairlineWidth,
  },
  pageRoot: {
    overflow: 'hidden',
    position: 'relative',
  },
  faceLayer: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'space-between',
    paddingHorizontal: 26,
  },
  pixelSpreadStage: {
    position: 'relative',
  },
  pixelMinimalFooter: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    position: 'absolute',
  },
  backFacePadding: {
    paddingHorizontal: 20,
  },
  spreadBody: {
    flex: 1,
    justifyContent: 'center',
  },
  folioFooter: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: spacing[2],
  },
  fullBleedFrameBox: {
    alignSelf: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  plinthRule: {
    height: StyleSheet.hairlineWidth,
    marginTop: spacing[3],
    width: 48,
  },
  marginNoteSpread: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: spacing[3],
    justifyContent: 'space-between',
  },
  marginNoteCol: {
    borderLeftWidth: StyleSheet.hairlineWidth,
    flex: 1,
    gap: spacing[2],
    justifyContent: 'center',
    paddingLeft: spacing[3],
  },
  bspStageBox: {
    position: 'relative',
  },
  bspSlotCard: {
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    position: 'absolute',
  },
  pressed: {
    opacity: 0.72,
  },
  microMono: {
    fontFamily: typography.family.numeric,
    fontSize: 10,
    fontVariant: ['tabular-nums'],
    letterSpacing: 0.7,
  },
  plateCaptionSans: {
    fontFamily: typography.family.sansMedium,
    fontSize: 12.5,
    letterSpacing: -0.1,
  },
  multiTapHint: {
    fontFamily: typography.family.sans,
    fontSize: 11,
    textAlign: 'right',
  },
  matBevelFrame: {
    borderWidth: 1,
    overflow: 'hidden',
  },
  dotPaletteRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 5,
  },
  miniColorDot: {
    borderRadius: 99,
    borderWidth: StyleSheet.hairlineWidth,
    height: 7,
    width: 7,
  },
  coverCenteredSpread: {
    alignItems: 'center',
    flex: 1,
    gap: spacing[4],
    justifyContent: 'center',
    paddingVertical: spacing[2],
  },
  coverCenteredFoot: {
    alignItems: 'center',
    gap: spacing[2],
  },
  coverCenteredTitle: {
    fontSize: 28,
    letterSpacing: 0.4,
    lineHeight: 35,
    textAlign: 'center',
  },
  triptychStripWrap: {
    flex: 1,
    gap: spacing[2],
    justifyContent: 'center',
  },
  triptychStripFrame: {
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    overflow: 'hidden',
    position: 'relative',
    width: '100%',
  },
  triptychStripIndexPill: {
    backgroundColor: 'rgba(12, 13, 16, 0.56)',
    bottom: 6,
    paddingHorizontal: 5,
    paddingVertical: 1,
    position: 'absolute',
    right: 6,
  },
  triptychStripIndexText: {
    color: '#F4F4F2',
    fontFamily: typography.family.numeric,
    fontSize: 9,
    fontVariant: ['tabular-nums'],
  },
  // Cover Colophon
  coverSpread: {
    flex: 1,
    justifyContent: 'space-between',
    paddingVertical: spacing[2],
  },
  coverTopMetaRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  coverImageRightWrap: {
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingVertical: spacing[3],
  },
  coverTitleBlock: {
    gap: spacing[2],
  },
  coverAccentTitle: {
    fontSize: 30,
    letterSpacing: 0.4,
    lineHeight: 38,
  },
  coverMetaFootRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  // End Colophon
  colophonEndWrap: {
    alignItems: 'center',
    flex: 1,
    gap: spacing[4],
    justifyContent: 'center',
    paddingHorizontal: spacing[3],
  },
  colophonEndTitle: {
    fontSize: 26,
    letterSpacing: 0.4,
    lineHeight: 33,
    textAlign: 'center',
  },
  colophonRule: {
    height: StyleSheet.hairlineWidth,
    width: 72,
  },
  colophonSpectrumStrip: {
    borderRadius: 2,
    flexDirection: 'row',
    height: 8,
    overflow: 'hidden',
    width: 180,
  },
  colophonSpectrumBar: {
    flex: 1,
    height: '100%',
  },
  colophonStatGrid: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[4],
    marginTop: spacing[2],
  },
  colophonStatItem: {
    alignItems: 'center',
    gap: 3,
  },
  colophonStatNum: {
    fontFamily: typography.family.numericBold,
    fontSize: 18,
    fontVariant: ['tabular-nums'],
  },
  colophonStatLabel: {
    fontFamily: typography.family.sans,
    fontSize: 11,
  },
  colophonStatDivider: {
    height: 22,
    width: StyleSheet.hairlineWidth,
  },
  colophonStampFoot: {
    fontFamily: typography.family.numeric,
    fontSize: 10,
    letterSpacing: 1.1,
    marginTop: spacing[4],
  },
  colophonActionRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    justifyContent: 'center',
    marginTop: spacing[2],
  },
  colophonPrimaryBtn: {
    alignItems: 'center',
    borderRadius: 99,
    borderWidth: StyleSheet.hairlineWidth,
    height: 36,
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  colophonPrimaryBtnText: {
    fontFamily: typography.family.sansMedium,
    fontSize: 12,
    includeFontPadding: false,
  },
  colophonSecondaryBtn: {
    alignItems: 'center',
    borderRadius: 99,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 5,
    height: 36,
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  colophonSecondaryBtnText: {
    fontFamily: typography.family.sansMedium,
    fontSize: 12,
    includeFontPadding: false,
  },
  // Full bleed
  fullBleedWrap: {
    flex: 1,
    gap: spacing[2],
    justifyContent: 'center',
  },
  fullBleedFrame: {
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    overflow: 'hidden',
  },
  plateFooterRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    justifyContent: 'space-between',
  },
  // Cinematic letterbox
  cinematicWrap: {
    alignItems: 'center',
    flex: 1,
    gap: spacing[3],
    justifyContent: 'center',
  },
  cinematicFootRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    width: '100%',
  },
  // Asymmetric solo
  asymmetricWrap: {
    flex: 1,
    gap: spacing[4],
    justifyContent: 'center',
  },
  asymmetricArtworkRow: {
    width: '100%',
  },
  asymmetricCaptionBox: {
    gap: 4,
    width: '100%',
  },
  alignStart: {
    alignItems: 'flex-start',
    alignSelf: 'flex-start',
  },
  alignEnd: {
    alignItems: 'flex-end',
    alignSelf: 'flex-end',
  },
  // Staggered diptych
  staggeredWrap: {
    flex: 1,
    gap: spacing[3],
    justifyContent: 'center',
  },
  staggeredCard: {
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  staggeredMiddleRuleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
  },
  staggeredRule: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
  },
  // Paired dialogue
  pairedWrap: {
    flex: 1,
    gap: spacing[3],
    justifyContent: 'center',
  },
  pairedRow: {
    flexDirection: 'row',
    gap: spacing[2],
    height: '72%',
  },
  pairedColumn: {
    flexDirection: 'column',
    gap: spacing[2],
    height: '78%',
  },
  pairedSlotHorizontal: {
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    height: '100%',
    overflow: 'hidden',
  },
  pairedSlotVertical: {
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    overflow: 'hidden',
    width: '100%',
  },
  // Triptych contact
  triptychWrap: {
    flex: 1,
    gap: spacing[2],
    justifyContent: 'center',
  },
  triptychLead: {
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1.35,
    overflow: 'hidden',
    width: '100%',
  },
  triptychSubRow: {
    flex: 0.9,
    flexDirection: 'row',
    gap: spacing[2],
  },
  triptychSubCard: {
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    height: '100%',
    overflow: 'hidden',
  },
  // Optical mat solo
  opticalMatWrap: {
    alignItems: 'center',
    flex: 1,
    gap: spacing[4],
  },
  opticalPlacard: {
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing[3],
  },
  // Postcard Back Face
  postcardBackShell: {
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    overflow: 'hidden',
  },
  postcardBackContent: {
    gap: spacing[3],
    padding: spacing[4],
  },
  postcardTopRow: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: spacing[3],
    justifyContent: 'space-between',
  },
  postcardTitleCol: {
    flex: 1,
    gap: 4,
    minWidth: 0,
  },
  postcardPlateCode: {
    fontFamily: typography.family.numeric,
    fontSize: 10,
    letterSpacing: 0.9,
  },
  postcardTitle: {
    fontFamily: typography.family.sansMedium,
    fontSize: 16,
    lineHeight: 22,
  },
  postcardSpecsMono: {
    fontFamily: typography.family.numeric,
    fontSize: 10.5,
    fontVariant: ['tabular-nums'],
  },
  postmarkBox: {
    alignItems: 'center',
    borderRadius: 2,
    borderStyle: 'dashed',
    borderWidth: 1,
    gap: 2,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  postmarkStampTop: {
    fontFamily: typography.family.numeric,
    fontSize: 8.5,
    letterSpacing: 1.2,
  },
  postmarkStampNum: {
    fontFamily: typography.family.numericBold,
    fontSize: 10.5,
    fontVariant: ['tabular-nums'],
  },
  postmarkStampDate: {
    fontFamily: typography.family.numeric,
    fontSize: 9,
    fontVariant: ['tabular-nums'],
  },
  hairlineRule: {
    height: StyleSheet.hairlineWidth,
    width: '100%',
  },
  backSection: {
    gap: spacing[2],
  },
  backSectionHeaderRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  backSectionLabel: {
    fontFamily: typography.family.numeric,
    fontSize: 9.5,
    letterSpacing: 1,
  },
  inlineActionBtn: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4,
  },
  inlineActionText: {
    fontFamily: typography.family.sansMedium,
    fontSize: 11,
  },
  swatchRow: {
    flexDirection: 'row',
    gap: spacing[2],
  },
  swatchItem: {
    alignItems: 'center',
    flex: 1,
    gap: 3,
  },
  swatchBlock: {
    borderRadius: 2,
    borderWidth: StyleSheet.hairlineWidth,
    height: 24,
    width: '100%',
  },
  swatchName: {
    fontFamily: typography.family.sans,
    fontSize: 10,
  },
  swatchHex: {
    fontFamily: typography.family.numeric,
    fontSize: 8.5,
    fontVariant: ['tabular-nums'],
  },
  backHintText: {
    fontFamily: typography.family.sans,
    fontSize: 12,
  },
  exifMonoLine: {
    fontFamily: typography.family.numeric,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    lineHeight: 17,
  },
  promptText: {
    fontFamily: typography.family.sans,
    fontSize: 12,
    lineHeight: 19,
  },
  expandHint: {
    fontFamily: typography.family.sans,
    fontSize: 11,
    marginTop: 4,
  },
  noteLineBox: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    minHeight: 46,
    paddingBottom: spacing[2],
  },
  noteBodyText: {
    fontFamily: typography.family.sans,
    fontSize: 13,
    lineHeight: 20,
  },
  noteEditWrap: {
    gap: 8,
  },
  noteTextInput: {
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    fontFamily: typography.family.sans,
    fontSize: 12.5,
    lineHeight: 19,
    minHeight: 68,
    paddingHorizontal: 10,
    paddingVertical: 8,
    textAlignVertical: 'top',
  },
  noteEditActions: {
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'flex-end',
  },
  noteCancelBtn: {
    alignItems: 'center',
    borderRadius: 99,
    borderWidth: StyleSheet.hairlineWidth,
    height: 30,
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  noteCancelText: {
    fontFamily: typography.family.sans,
    fontSize: 11.5,
    includeFontPadding: false,
  },
  noteSaveBtn: {
    alignItems: 'center',
    borderRadius: 99,
    height: 30,
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  noteSaveText: {
    fontFamily: typography.family.sansMedium,
    fontSize: 11.5,
    includeFontPadding: false,
  },
  postcardBackFooter: {
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[2],
    padding: spacing[3],
  },
  postcardFooterBtn: {
    alignItems: 'center',
    borderRadius: radius.xs,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    height: 38,
    justifyContent: 'center',
  },
  postcardFooterBtnText: {
    ...typography.createControlLabelStyle(12.5),
  },
  cardCornerFlipIconBtn: {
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
  skeletonCodeText: {
    fontFamily: typography.family.numeric,
    fontSize: 9,
    fontVariant: ['tabular-nums'],
    letterSpacing: 1.1,
    marginTop: 22,
  },
  fullBleedFaceLayer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 0,
  },
  fullBleedEdgeWrap: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    position: 'relative',
    width: '100%',
  },
  fullBleedCornerTag: {
    borderWidth: StyleSheet.hairlineWidth,
    bottom: 24,
    left: 16,
    maxWidth: '68%',
    opacity: 0.92,
    paddingHorizontal: 10,
    paddingVertical: 6,
    position: 'absolute',
  },
  fullBleedCornerTitle: {
    fontFamily: typography.family.sans,
    fontSize: 11,
    marginTop: 2,
  },
  chapterOpenerWrap: {
    alignItems: 'center',
    flex: 1,
    gap: spacing[3],
    justifyContent: 'center',
    paddingHorizontal: spacing[3],
  },
  chapterOrdinalHost: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 72,
    position: 'relative',
  },
  chapterOrdinalSerif: {
    fontFamily: typography.family.serif,
    fontSize: 64,
    includeFontPadding: false,
    letterSpacing: -1,
    lineHeight: 70,
  },
  chapterTitleAccent: {
    fontSize: 26,
    textAlign: 'center',
  },
  chapterRule: {
    height: StyleSheet.hairlineWidth,
    width: 56,
  },
  chapterSwatchBand: {
    flexDirection: 'row',
    overflow: 'hidden',
    width: 140,
  },
  chapterThumbStrip: {
    flexDirection: 'row',
    gap: 8,
    marginTop: spacing[2],
  },
  chapterMiniThumb: {
    borderWidth: StyleSheet.hairlineWidth,
    height: 54,
    overflow: 'hidden',
    width: 44,
  },
  detailStudyWrap: {
    alignItems: 'center',
    flex: 1,
    gap: 16,
    justifyContent: 'center',
  },
  detailStudyLowerRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 14,
    width: '100%',
  },
  detailZoomFrame: {
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    position: 'relative',
  },
  detailMetaCol: {
    flex: 1,
    gap: 6,
    minWidth: 0,
  },
  asymmetricEditorialWrap: {
    flex: 1,
    width: '100%',
  },
  galleryBaselineWrap: {
    flex: 1,
    gap: 14,
    justifyContent: 'center',
    width: '100%',
  },
  galleryBaselineRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    width: '100%',
  },
  contactSheetWrap: {
    flex: 1,
    gap: 12,
    justifyContent: 'center',
    width: '100%',
  },
  contactSheetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    width: '100%',
  },
  contactSheetGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    width: '100%',
  },
  contactSheetCell: {
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    gap: 3,
    padding: 4,
  },
  contactFrameNum: {
    fontFamily: typography.family.numeric,
    fontSize: 8.5,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    letterSpacing: 0.8,
  },
});
