import type { ImageListItem } from '../database';
import { colors } from '../design/tokens/colors';
import { parseHexRgb } from '../services/imagePaletteService';
import type {
  ExhibitionCaptionMode,
  ExhibitionFinish,
  ExhibitionIntervalSec,
  ExhibitionOrderMode,
  ExhibitionSceneMode,
  ExhibitionScopeMode,
} from '../services/mediaExperiencePreferences';
import { computeTimeOfDayMood } from './komorebiShaders';
import { rgbToHsvHue, srgbToOklab } from './oklabColor';

export type {
  ExhibitionCaptionMode,
  ExhibitionFinish,
  ExhibitionIntervalSec,
  ExhibitionOrderMode,
  ExhibitionSceneMode,
  ExhibitionScopeMode,
};

export interface ExhibitionSceneSpec {
  readonly id: ExhibitionSceneMode;
  readonly shortLabel: string;
  readonly label: string;
}

export const EXHIBITION_SCENE_ORDER: ReadonlyArray<ExhibitionSceneMode> = [
  'komorebi-sun',
  'komorebi-leaves',
  'komorebi-rain',
  'minimal-clock',
  'classic',
];

export const EXHIBITION_SCENE_SPECS: Record<ExhibitionSceneMode, ExhibitionSceneSpec> = {
  'komorebi-sun': { id: 'komorebi-sun', shortLabel: '斜阳', label: '百叶窗斜阳' },
  'komorebi-leaves': { id: 'komorebi-leaves', shortLabel: '树影', label: '木漏日树影' },
  'komorebi-rain': { id: 'komorebi-rain', shortLabel: '雨夜', label: '雨夜窗影' },
  'minimal-clock': { id: 'minimal-clock', shortLabel: '时钟', label: '极简桌搭时钟' },
  classic: { id: 'classic', shortLabel: '纯框', label: '纯净美术馆框' },
};

export interface ExhibitionFinishSpec {
  id: ExhibitionFinish;
  label: string;
  shortLabel: string;
  hasMat: boolean;
  useBacklitGlow: boolean;
  bg: string;
  swatchColor: string;
  inkPrimary: string;
  inkMuted: string;
  bevelTopLeft: string;
  bevelBottomRight: string;
  spotlightColors: readonly [string, string, string];
  grainColor: string;
  grainOpacity: number;
  statusBarStyle: 'light' | 'dark';
}

export const EXHIBITION_FINISH_ORDER: ReadonlyArray<ExhibitionFinish> = [
  'pure-white',
  'warm-paper',
  'darkroom-backlit',
  'obsidian-mat',
];

export const EXHIBITION_INTERVAL_OPTIONS: ReadonlyArray<ExhibitionIntervalSec> = [
  1, 3, 8, 12, 20, 30,
];

/**
 * Computes an adaptive crossfade duration that never exceeds the active dwell interval
 * (prevents 1s / 3s rapid exhibition modes from staying permanently mid-fade).
 */
export function resolveExhibitionCrossfadeMs(
  intervalSec: ExhibitionIntervalSec,
  fast: boolean,
  reducedMotion: boolean,
): number {
  if (reducedMotion) {
    return 180;
  }
  if (fast) {
    return 320;
  }
  if (intervalSec <= 1) {
    return 360;
  }
  if (intervalSec <= 3) {
    return 720;
  }
  return 2200;
}

/**
 * Computes preload failsafe timeout scaled to the active dwell interval so 1s / 3s modes
 * never stall longer than their cadence when an image decodes slowly or from cache.
 */
export function resolveExhibitionPreloadFailsafeMs(
  intervalSec: ExhibitionIntervalSec,
  fast: boolean,
): number {
  if (fast) {
    return 140;
  }
  return Math.min(1600, Math.max(240, Math.round(intervalSec * 350)));
}

export const EXHIBITION_FINISH_SPECS: Record<ExhibitionFinish, ExhibitionFinishSpec> = {
  'pure-white': {
    id: 'pure-white',
    label: '美术馆纯白卡纸',
    shortLabel: '纯白卡',
    hasMat: true,
    useBacklitGlow: false,
    bg: colors.gallery.matPureWhite, // #F7F7F5 optical gallery pure white mat
    swatchColor: '#F7F7F5',
    inkPrimary: '#141517',
    inkMuted: 'rgba(20, 21, 23, 0.36)',
    bevelTopLeft: 'rgba(20, 21, 23, 0.18)',
    bevelBottomRight: 'rgba(255, 255, 255, 0.86)',
    spotlightColors: [
      'rgba(255, 255, 255, 0.44)',
      'rgba(255, 255, 255, 0.02)',
      'rgba(18, 20, 24, 0.035)',
    ],
    grainColor: '#14161A',
    grainOpacity: 0.022,
    statusBarStyle: 'dark',
  },
  'warm-paper': {
    id: 'warm-paper',
    label: '暖调艺术棉纸',
    shortLabel: '暖棉纸',
    hasMat: true,
    useBacklitGlow: false,
    bg: '#F3EFE6', // Archival warm cotton museum board
    swatchColor: '#ECE5D6',
    inkPrimary: '#171614',
    inkMuted: 'rgba(23, 22, 20, 0.38)',
    bevelTopLeft: 'rgba(23, 22, 20, 0.20)',
    bevelBottomRight: 'rgba(255, 255, 255, 0.78)',
    spotlightColors: [
      'rgba(255, 252, 244, 0.42)',
      'rgba(255, 252, 244, 0.03)',
      'rgba(24, 20, 14, 0.045)',
    ],
    grainColor: '#1A1815',
    grainOpacity: 0.028,
    statusBarStyle: 'dark',
  },
  'darkroom-backlit': {
    id: 'darkroom-backlit',
    label: '暗房灯箱无边',
    shortLabel: '灯箱黑',
    hasMat: false,
    useBacklitGlow: true,
    bg: colors.gallery.darkroomObsidian, // #050505 pure dead-black OLED darkroom
    swatchColor: '#050505',
    inkPrimary: '#F4F4F2',
    inkMuted: 'rgba(244, 244, 242, 0.34)',
    bevelTopLeft: 'transparent',
    bevelBottomRight: 'transparent',
    spotlightColors: ['rgba(0,0,0,0)', 'rgba(0,0,0,0)', 'rgba(0,0,0,0)'],
    grainColor: '#FFFFFF',
    grainOpacity: 0,
    statusBarStyle: 'light',
  },
  'obsidian-mat': {
    id: 'obsidian-mat',
    label: '曜石暗卡纸',
    shortLabel: '曜石卡',
    hasMat: true,
    useBacklitGlow: false,
    bg: colors.gallery.matObsidian, // #111113 matte dark exhibition board
    swatchColor: '#1E1F24',
    inkPrimary: '#F2F2EF',
    inkMuted: 'rgba(242, 242, 239, 0.34)',
    bevelTopLeft: 'rgba(0, 0, 0, 0.72)',
    bevelBottomRight: 'rgba(255, 255, 255, 0.13)',
    spotlightColors: [
      'rgba(255, 255, 255, 0.055)',
      'rgba(255, 255, 255, 0)',
      'rgba(0, 0, 0, 0.24)',
    ],
    grainColor: '#FFFFFF',
    grainOpacity: 0.022,
    statusBarStyle: 'light',
  },
};

export interface ExhibitionPlaylistResult {
  items: ImageListItem[];
  initialIndex: number;
  hasFavorites: boolean;
  usedFavoriteFallback: boolean;
  totalImageCount: number;
}

function isRenderableExhibitionImage(item: ImageListItem): boolean {
  if (item.mediaType === 'video') {
    return false;
  }
  const uri = item.originalFileUri?.trim() || item.thumbnailFileUri?.trim();
  return Boolean(uri);
}

function computeChromaticSortKey(item: ImageListItem): [number, number, number] {
  const rgb = parseHexRgb(item.dominantHex);
  if (!rgb) {
    return [2, 0, item.id];
  }
  const lab = srgbToOklab(rgb[0], rgb[1], rgb[2]);
  const chroma = Math.hypot(lab.a, lab.b);
  if (chroma < 0.03) {
    // Place monochrome / neutral plates cleanly together ordered by luminance
    return [1, lab.l, item.id];
  }
  const { hue } = rgbToHsvHue(rgb[0], rgb[1], rgb[2]);
  // Quantize hue into 18 gentle 20-deg sectors, then flow smoothly by perceptual lightness
  const sector = Math.floor((((hue % 360) + 360) % 360) / 20);
  const lightnessFlow = sector % 2 === 0 ? lab.l : 1 - lab.l;
  return [0, sector * 10 + lightnessFlow, item.id];
}

function seededRandom(seed: number): () => number {
  let state = (seed >>> 0) || 0x9e3779b9;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

/**
 * Scores an artwork's OKLab luminance & warmth against the current hour of day
 * so Desk Clock / Komorebi modes naturally surface bright pieces in morning and calm tones at night.
 */
export function scoreImageForTimeOfDay(item: ImageListItem, hour: number): number {
  const rgb = parseHexRgb(item.dominantHex);
  if (!rgb) {
    return 0.5;
  }
  const lab = srgbToOklab(rgb[0], rgb[1], rgb[2]);
  const warmth = lab.a * 0.45 + lab.b * 0.85; // positive = warm gold/amber, negative = cool blue
  const mood = computeTimeOfDayMood(hour);

  if (mood === 'morning') {
    // High luminance + clean slight warmth/neutrality
    return Math.max(0, Math.min(1, lab.l * 0.78 + (1 - Math.abs(warmth - 0.03) * 3.5) * 0.22));
  }
  if (mood === 'afternoon') {
    const chroma = Math.hypot(lab.a, lab.b);
    return Math.max(0, Math.min(1, lab.l * 0.55 + Math.min(0.25, chroma) * 1.4 + warmth * 0.4));
  }
  if (mood === 'dusk') {
    // Warm amber / golden mid-tones
    const midLum = 1 - Math.abs(lab.l - 0.56) * 1.4;
    return Math.max(0, Math.min(1, midLum * 0.48 + Math.max(-0.2, warmth) * 2.1 + 0.25));
  }
  // Night: calm low-luminance / nocturnal plates
  return Math.max(0, Math.min(1, (1 - lab.l) * 0.78 + Math.max(0, -warmth) * 0.9 + 0.1));
}

/**
 * Builds a curated static-image playlist for Ambient Exhibition Mode:
 * - Filters out videos and broken URIs automatically.
 * - Supports `favorites-first` (falling back seamlessly to all images when none are favorited).
 * - Supports `curated`, `chromatic` (OKLab/hue flow), and `shuffle` (anchored to `initialImageId`).
 * - Optionally blends time-of-day OKLab mood ordering when `timeAwareHour` is supplied.
 */
export function buildExhibitionPlaylist(
  rawImages: readonly ImageListItem[],
  options: {
    scopeMode: ExhibitionScopeMode;
    orderMode: ExhibitionOrderMode;
    initialImageId?: number | null;
    shuffleSeed?: number;
    timeAwareHour?: number | null;
  },
): ExhibitionPlaylistResult {
  const validImages = rawImages.filter(isRenderableExhibitionImage);
  const favorites = validImages.filter((item) => Boolean(item.isFavorite));
  const hasFavorites = favorites.length > 0;
  // Never trap the user on 1 single image when an IP has multiple images but only 1 favorite.
  const canUseFavoritesOnly = favorites.length >= 2 || validImages.length <= 1;
  const usedFavoriteFallback =
    options.scopeMode === 'favorites-first' && (!hasFavorites || !canUseFavoritesOnly);
  const basePool =
    options.scopeMode === 'favorites-first' && hasFavorites
      ? canUseFavoritesOnly
        ? [...favorites]
        : [
            ...favorites,
            ...validImages.filter((item) => !item.isFavorite),
          ]
      : [...validImages];

  if (basePool.length === 0) {
    return {
      items: [],
      initialIndex: 0,
      hasFavorites,
      usedFavoriteFallback,
      totalImageCount: validImages.length,
    };
  }

  let ordered: ImageListItem[];
  if (options.orderMode === 'chromatic') {
    ordered = [...basePool].sort((a, b) => {
      const ka = computeChromaticSortKey(a);
      const kb = computeChromaticSortKey(b);
      if (ka[0] !== kb[0]) return ka[0] - kb[0];
      if (ka[1] !== kb[1]) return ka[1] - kb[1];
      return ka[2] - kb[2];
    });
  } else if (options.orderMode === 'shuffle') {
    const rng = seededRandom(options.shuffleSeed ?? basePool.length * 7919 + basePool[0].id);
    ordered = [...basePool];
    for (let i = ordered.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = ordered[i];
      ordered[i] = ordered[j];
      ordered[j] = tmp;
    }
    if (options.initialImageId != null) {
      const anchorIdx = ordered.findIndex((item) => item.id === options.initialImageId);
      if (anchorIdx > 0) {
        const [anchor] = ordered.splice(anchorIdx, 1);
        ordered.unshift(anchor);
      }
    }
  } else if (options.timeAwareHour != null && Number.isFinite(options.timeAwareHour)) {
    const hour = options.timeAwareHour;
    ordered = [...basePool].sort((a, b) => {
      const sa = scoreImageForTimeOfDay(a, hour);
      const sb = scoreImageForTimeOfDay(b, hour);
      if (Math.abs(sb - sa) > 0.0001) return sb - sa;
      return a.id - b.id;
    });
  } else {
    ordered = basePool;
  }

  let initialIndex = 0;
  if (options.initialImageId != null && options.orderMode !== 'shuffle') {
    const foundIdx = ordered.findIndex((item) => item.id === options.initialImageId);
    if (foundIdx >= 0) {
      initialIndex = foundIdx;
    }
  }

  return {
    items: ordered,
    initialIndex,
    hasFavorites,
    usedFavoriteFallback,
    totalImageCount: validImages.length,
  };
}

export interface ExhibitionFrameBox {
  width: number;
  height: number;
  matMargin: number;
  opticalOffsetY: number;
}

/**
 * Computes responsive portrait/landscape artwork framing:
 * - Mat modes enforce a strict 12% museum margin relative to the viewport short edge (>= 24dp),
 *   plus subtle 48%/52% optical vertical balance.
 * - Frameless backlit mode leaves a restrained 14dp breathing edge so 1px lightbox glow stays visible.
 */
export function computeExhibitionFrameBox(
  viewportWidth: number,
  viewportHeight: number,
  imageWidth: number | null | undefined,
  imageHeight: number | null | undefined,
  hasMat: boolean,
): ExhibitionFrameBox {
  const safeVW = Math.max(120, viewportWidth);
  const safeVH = Math.max(120, viewportHeight);
  const shortEdge = Math.min(safeVW, safeVH);
  const matMargin = hasMat ? Math.max(24, Math.round(shortEdge * 0.12)) : 14;

  const availW = Math.max(64, safeVW - matMargin * 2);
  const availH = Math.max(64, safeVH - matMargin * 2);

  const validImgW = imageWidth && imageWidth > 0 ? imageWidth : 4;
  const validImgH = imageHeight && imageHeight > 0 ? imageHeight : 5;
  const aspect = validImgW / validImgH;

  let frameW = availW;
  let frameH = frameW / aspect;
  if (frameH > availH) {
    frameH = availH;
    frameW = frameH * aspect;
  }

  const slackH = Math.max(0, availH - frameH);
  // Subtle museum optical centering (48% top / 52% bottom) bounded to never touch mat edges
  const opticalOffsetY = hasMat ? -Math.min(12, Math.round(slackH * 0.04)) : 0;

  return {
    width: Math.max(1, Math.round(frameW)),
    height: Math.max(1, Math.round(frameH)),
    matMargin,
    opticalOffsetY,
  };
}

const BURN_IN_SHIFT_CYCLE: ReadonlyArray<{ x: number; y: number }> = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 2, y: -1 },
  { x: 1, y: -2 },
  { x: 0, y: -1 },
  { x: -1, y: 0 },
  { x: -2, y: 1 },
  { x: -1, y: 2 },
];

export interface MinimalClockLayout {
  readonly orientation: 'portrait' | 'landscape';
  readonly artWidth: number;
  readonly artHeight: number;
  readonly clockFontSize: number;
  readonly outerPadding: number;
  readonly dividerGap: number;
}

/**
 * Computes zero-crop modern Swiss desk-clock poster geometry for both portrait and landscape stands.
 */
export function computeMinimalClockLayout(
  viewportWidth: number,
  viewportHeight: number,
  imageWidth: number | null | undefined,
  imageHeight: number | null | undefined,
  topInset: number,
  bottomInset: number,
): MinimalClockLayout {
  const safeVW = Math.max(240, Number.isFinite(viewportWidth) ? viewportWidth : 360);
  const safeVH = Math.max(240, Number.isFinite(viewportHeight) ? viewportHeight : 760);
  const safeTop = Math.max(0, Number.isFinite(topInset) ? topInset : 0);
  const safeBottom = Math.max(0, Number.isFinite(bottomInset) ? bottomInset : 0);
  const isLandscape = safeVW > safeVH * 1.05;

  const imgW = imageWidth && imageWidth > 0 ? imageWidth : 4;
  const imgH = imageHeight && imageHeight > 0 ? imageHeight : 5;
  const aspect = Math.max(0.35, Math.min(2.8, imgW / imgH));

  const outerPadding = Math.max(20, Math.round(Math.min(safeVW, safeVH) * 0.065));
  const dividerGap = 18;

  if (isLandscape) {
    const clockColW = Math.max(180, Math.round(safeVW * 0.34));
    const availW = Math.max(120, safeVW - outerPadding * 2 - clockColW - dividerGap * 2);
    const availH = Math.max(120, safeVH - outerPadding * 2 - Math.max(safeTop, safeBottom));
    let artW = availW;
    let artH = artW / aspect;
    if (artH > availH) {
      artH = availH;
      artW = artH * aspect;
    }
    return {
      orientation: 'landscape',
      artWidth: Math.max(80, Math.round(artW)),
      artHeight: Math.max(80, Math.round(artH)),
      clockFontSize: Math.max(46, Math.min(76, Math.round(clockColW * 0.28))),
      outerPadding,
      dividerGap,
    };
  }

  const clockBandH = Math.max(118, Math.round(safeVH * 0.2));
  const availW = Math.max(120, safeVW - outerPadding * 2);
  const availH = Math.max(140, safeVH - safeTop - safeBottom - outerPadding * 2 - clockBandH - dividerGap * 2);
  let artW = availW;
  let artH = artW / aspect;
  if (artH > availH) {
    artH = availH;
    artW = artH * aspect;
  }

  return {
    orientation: 'portrait',
    artWidth: Math.max(80, Math.round(artW)),
    artHeight: Math.max(80, Math.round(artH)),
    clockFontSize: Math.max(52, Math.min(82, Math.round(safeVW * 0.18))),
    outerPadding,
    dividerGap,
  };
}

/**
 * Deterministic sub-2px OLED burn-in pixel shift applied to optional corner exhibition micro-captions.
 */
export function computeBurnInOffset(stepIndex: number): { x: number; y: number } {
  const safeIdx = ((Math.trunc(stepIndex) % BURN_IN_SHIFT_CYCLE.length) + BURN_IN_SHIFT_CYCLE.length) % BURN_IN_SHIFT_CYCLE.length;
  return BURN_IN_SHIFT_CYCLE[safeIdx];
}
