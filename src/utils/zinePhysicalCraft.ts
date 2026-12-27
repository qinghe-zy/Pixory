/**
 * Orthogonal Physical Paper-Craft, Layout-Aware Mounting & In-Place Optical Print Specs
 * for Pixory Zine & Postcard.
 *
 * Pure TypeScript (zero React Native imports) serving as the SINGLE SOURCE OF TRUTH shared 1:1
 * by React Native / SVG / Skia preview components AND WebView Canvas 2D offscreen export.
 */

import type { PostcardCraftBorderId } from './postcardBorderRegistry';
import type { ZineFrameMountStyle, ZinePaperTextureKind } from './zineCompositionSystem';
import type { ZinePaperFinish } from './zineLayoutEngine';

export type ZinePaperTextureOverride = 'auto' | ZinePaperTextureKind;
export type ZineFrameMountOverride = 'auto' | ZineFrameMountStyle;

export type ZineActivePaperTextureId =
  | 'none'
  | 'cotton-fiber'
  | 'unryu-washi'
  | 'baryta-silver';

export type ZineActiveFrameMountId =
  | 'none'
  | 'gallery-float'
  | 'passe-partout'
  | 'plate-mark'
  | 'archival-corners';

export type ZineFinishCraftId =
  | 'none'
  | 'blind-deboss'
  | 'foil-champagne'
  | 'foil-pewter'
  | 'foil-uv-black';

export type ZineActiveFinishCraftId =
  | 'none'
  | 'blind-deboss'
  | 'foil-champagne'
  | 'foil-pewter';

export type ZineAmbientLightId = 'none' | 'gallery-spot' | 'komorebi';

export type ZineCraftPresetId = 'pure' | 'museum' | 'washi' | 'darkroom';

export type ZineMountLayoutMode = 'full' | 'compact' | 'group-plate' | 'unsupported';

export interface ZinePhysicalCraftConfig {
  /** Paper surface tactile texture (`none` = crisp pure paper, 0 extra nodes). */
  paperTexture: ZinePaperTextureOverride;
  /** Physical mounting frame (`none` = clean frameless full-size artwork). */
  frameMount: ZineFrameMountOverride;
  /** In-place typographic print finish (tints native ordinals, hairlines & colophon marks — ZERO floating stickers or black boxes). */
  finishCraft: ZineFinishCraftId;
  /** Restrained gallery ambient lighting (`<= 8%` luminance perturbation, never shifts artwork color). */
  ambientLight: ZineAmbientLightId;
  /** Optional translucent vellum interleaf strictly on monograph cover pages. */
  vellumInterleaf: boolean;
  /** Optional hardcover dual-spread spine gutter shadow (shown only in dual spread / dual export contexts). */
  bookGutter: boolean;
}

/**
 * Q1 = Option A: Pure minimalist baseline (`none + none`) so opening a monograph delivers
 * zero-overhead crisp archival plates, with one-tap curated craft presets inside the Studio Drawer.
 */
export const DEFAULT_ZINE_PHYSICAL_CRAFT: ZinePhysicalCraftConfig = {
  paperTexture: 'none',
  frameMount: 'none',
  finishCraft: 'none',
  ambientLight: 'none',
  vellumInterleaf: false,
  bookGutter: false,
};

export interface ZineCraftPresetSpec {
  readonly id: ZineCraftPresetId;
  readonly label: string;
  readonly patch: Pick<
    ZinePhysicalCraftConfig,
    'paperTexture' | 'frameMount' | 'finishCraft' | 'ambientLight'
  >;
}

/** 4 curated one-tap studio recipes placed at the top of the Craft Studio Drawer. */
export const ZINE_CRAFT_PRESETS: ReadonlyArray<ZineCraftPresetSpec> = [
  {
    id: 'pure',
    label: '纯净档案',
    patch: {
      paperTexture: 'none',
      frameMount: 'none',
      finishCraft: 'none',
      ambientLight: 'none',
    },
  },
  {
    id: 'museum',
    label: '美术馆',
    patch: {
      paperTexture: 'cotton-fiber',
      frameMount: 'passe-partout',
      finishCraft: 'none',
      ambientLight: 'gallery-spot',
    },
  },
  {
    id: 'washi',
    label: '和纸手制',
    patch: {
      paperTexture: 'unryu-washi',
      frameMount: 'gallery-float',
      finishCraft: 'blind-deboss',
      ambientLight: 'komorebi',
    },
  },
  {
    id: 'darkroom',
    label: '暗房金箔',
    patch: {
      paperTexture: 'baryta-silver',
      frameMount: 'plate-mark',
      finishCraft: 'foil-champagne',
      ambientLight: 'gallery-spot',
    },
  },
];

export function matchCraftPresetId(config: ZinePhysicalCraftConfig): ZineCraftPresetId | null {
  for (const preset of ZINE_CRAFT_PRESETS) {
    if (
      config.paperTexture === preset.patch.paperTexture &&
      config.frameMount === preset.patch.frameMount &&
      config.finishCraft === preset.patch.finishCraft &&
      config.ambientLight === preset.patch.ambientLight
    ) {
      return preset.id;
    }
  }
  return null;
}

export const ZINE_PAPER_TEXTURE_OPTIONS: ReadonlyArray<{
  id: ZineActivePaperTextureId;
  label: string;
}> = [
  { id: 'none', label: '纯净原纸' },
  { id: 'cotton-fiber', label: '冷压棉纸' },
  { id: 'unryu-washi', label: '轻盈云龙' },
  { id: 'baryta-silver', label: '银盐微粒' },
];

export const ZINE_FRAME_MOUNT_OPTIONS: ReadonlyArray<{
  id: ZineActiveFrameMountId;
  label: string;
}> = [
  { id: 'none', label: '无框纯净' },
  { id: 'gallery-float', label: '画廊浮影' },
  { id: 'passe-partout', label: '博物厚卡' },
  { id: 'plate-mark', label: '铜版压痕' },
  { id: 'archival-corners', label: '标本护角' },
];

export const ZINE_FINISH_CRAFT_OPTIONS: ReadonlyArray<{
  id: ZineActiveFinishCraftId;
  label: string;
}> = [
  { id: 'none', label: '素印' },
  { id: 'blind-deboss', label: '纸面盲压' },
  { id: 'foil-champagne', label: '香槟金' },
  { id: 'foil-pewter', label: '冷锡银' },
];

export const ZINE_AMBIENT_LIGHT_OPTIONS: ReadonlyArray<{
  id: ZineAmbientLightId;
  label: string;
}> = [
  { id: 'none', label: '自然平光' },
  { id: 'gallery-spot', label: '展厅射灯' },
  { id: 'komorebi', label: '斜窗漫光' },
];

const ACTIVE_PAPER_TEXTURES = new Set<string>([
  'none',
  'cotton-fiber',
  'unryu-washi',
  'baryta-silver',
]);

const ACTIVE_FRAME_MOUNTS = new Set<string>([
  'none',
  'gallery-float',
  'passe-partout',
  'plate-mark',
  'archival-corners',
]);

const ACTIVE_FINISH_CRAFTS = new Set<string>([
  'none',
  'blind-deboss',
  'foil-champagne',
  'foil-pewter',
]);

const VALID_AMBIENT_LIGHTS = new Set<string>(['none', 'gallery-spot', 'komorebi']);

/**
 * Normalizes & silently migrates legacy stored preferences to the curated craft catalog:
 * - `paperTexture`: `'auto'` -> `'none'`; `'grain-subtle' | 'fine-tooth'` -> `'cotton-fiber'`
 * - `frameMount`: `'auto' | 'raw-bevel' | 'darkroom-proof' | 'hairline-offset'` -> `'none'`
 * - `finishCraft`: `'foil-uv-black'` -> `'none'`
 */
export function normalizeZinePhysicalCraft(raw: unknown): ZinePhysicalCraftConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_ZINE_PHYSICAL_CRAFT };
  }
  const obj = raw as Record<string, unknown>;

  let paperTexture: ZineActivePaperTextureId = 'none';
  if (typeof obj.paperTexture === 'string') {
    if (ACTIVE_PAPER_TEXTURES.has(obj.paperTexture)) {
      paperTexture = obj.paperTexture as ZineActivePaperTextureId;
    } else if (obj.paperTexture === 'grain-subtle' || obj.paperTexture === 'fine-tooth') {
      paperTexture = 'cotton-fiber';
    }
  }

  let frameMount: ZineActiveFrameMountId = 'none';
  if (typeof obj.frameMount === 'string' && ACTIVE_FRAME_MOUNTS.has(obj.frameMount)) {
    frameMount = obj.frameMount as ZineActiveFrameMountId;
  }

  let finishCraft: ZineActiveFinishCraftId = 'none';
  if (typeof obj.finishCraft === 'string' && ACTIVE_FINISH_CRAFTS.has(obj.finishCraft)) {
    finishCraft = obj.finishCraft as ZineActiveFinishCraftId;
  }

  const ambientLight: ZineAmbientLightId =
    typeof obj.ambientLight === 'string' && VALID_AMBIENT_LIGHTS.has(obj.ambientLight)
      ? (obj.ambientLight as ZineAmbientLightId)
      : 'none';

  return {
    paperTexture,
    frameMount,
    finishCraft,
    ambientLight,
    vellumInterleaf: typeof obj.vellumInterleaf === 'boolean' ? obj.vellumInterleaf : false,
    bookGutter: typeof obj.bookGutter === 'boolean' ? obj.bookGutter : false,
  };
}

/**
 * Resolves the active physical paper texture.
 * What-you-pick-is-what-you-get: `'none'` and legacy `'auto'` return `'none'` (zero hidden washout).
 */
export function resolveEffectivePaperTexture(params: {
  override?: ZinePaperTextureOverride;
  editionTexture?: ZinePaperTextureKind;
  isDarkPaper: boolean;
  paperFinish?: ZinePaperFinish;
}): ZineActivePaperTextureId {
  const { override = 'none' } = params;
  if (override === 'none' || override === 'auto') {
    return 'none';
  }
  if (override === 'cotton-fiber' || override === 'unryu-washi' || override === 'baryta-silver') {
    return override;
  }
  return 'cotton-fiber';
}

/**
 * Die-cut / narrow-margin postcard craft borders that must NOT stack thick inner mats or
 * copperplate impressions (`passe-partout` / `plate-mark`) so artwork never gets squeezed.
 */
const NARROW_OR_ORGANIC_BORDERS = new Set<PostcardCraftBorderId>([
  'deckle-edge',
  'postage-stamp',
  'ticket-stub',
  'film-strip-35mm',
  'slide-mount-120',
  'archival-hangtag',
  'binder-folio',
]);

const FRAMELESS_ONLY_TEMPLATES = new Set<string>([
  'full-bleed-edge',
  'contact-sheet',
  'chapter-opener',
  'colophon-end',
]);

export interface LayoutCraftContext {
  template?: string | null;
  imageCount?: number;
  borderId?: PostcardCraftBorderId | null;
  isCoverPage?: boolean;
  isDualSpread?: boolean;
}

export interface LayoutCraftCapabilities {
  mountModes: Record<ZineActiveFrameMountId, ZineMountLayoutMode>;
  activeMount: ZineActiveFrameMountId;
  activeMountMode: ZineMountLayoutMode;
  isRequestedMountDegraded: boolean;
  /** Brief single-line contextual hint only when the current spread adapts/skips the selected mount. */
  contextHint: string | null;
}

/**
 * Layout-Aware Physical Mount Matcher:
 * Matches each of the 5 curated mounts cleanly to the current page template, image count & postcard craft border:
 * - Full-bleed / Contact Sheet / Chapter / Colophon -> strictly frameless (`none`) so grids/bleeds never distort.
 * - Multi-image spreads (2–3+ plates) -> `passe-partout` tightens to `'compact'`; `plate-mark` elevates to
 *   `'group-plate'` (one unified impression around the whole artwork group rather than cramped per-tile frames).
 * - Die-cut postcard borders -> mutually exclude `passe-partout` & `plate-mark`.
 */
export function resolveLayoutCraftCapabilities(
  requestedMount: ZineFrameMountOverride | undefined,
  ctx: LayoutCraftContext = {},
): LayoutCraftCapabilities {
  const { template, imageCount = 1, borderId = null } = ctx;
  const normalizedMount: ZineActiveFrameMountId =
    requestedMount && ACTIVE_FRAME_MOUNTS.has(requestedMount)
      ? (requestedMount as ZineActiveFrameMountId)
      : 'none';

  const mountModes: Record<ZineActiveFrameMountId, ZineMountLayoutMode> = {
    none: 'full',
    'gallery-float': 'full',
    'passe-partout': 'full',
    'plate-mark': 'full',
    'archival-corners': 'full',
  };

  let degradeReason: string | null = null;

  if (template && FRAMELESS_ONLY_TEMPLATES.has(template)) {
    mountModes['gallery-float'] = 'unsupported';
    mountModes['passe-partout'] = 'unsupported';
    mountModes['plate-mark'] = 'unsupported';
    mountModes['archival-corners'] = 'unsupported';
    degradeReason =
      template === 'full-bleed-edge'
        ? '全出血页自动保持无框，翻至常规页生效'
        : template === 'contact-sheet'
          ? '联系表自动保持无框，翻至常规页生效'
          : '当前篇章页无独立装裱，翻至正页生效';
  } else if (borderId && NARROW_OR_ORGANIC_BORDERS.has(borderId)) {
    mountModes['passe-partout'] = 'unsupported';
    mountModes['plate-mark'] = 'unsupported';
    degradeReason = '异形纸边已自动避让厚卡与压痕，避免画幅受挤';
  } else if (imageCount >= 2) {
    mountModes['passe-partout'] = 'compact';
    mountModes['plate-mark'] = 'group-plate';
    mountModes['archival-corners'] = 'compact';
  }

  const requestedMode = mountModes[normalizedMount];
  const isRequestedMountDegraded = requestedMode === 'unsupported';
  const activeMount: ZineActiveFrameMountId = isRequestedMountDegraded ? 'none' : normalizedMount;
  const activeMountMode: ZineMountLayoutMode = isRequestedMountDegraded ? 'full' : requestedMode;

  return {
    mountModes,
    activeMount,
    activeMountMode,
    isRequestedMountDegraded,
    contextHint: isRequestedMountDegraded ? degradeReason : null,
  };
}

export function resolveEffectiveFrameMount(params: {
  override?: ZineFrameMountOverride;
  editionMount?: ZineFrameMountStyle;
  borderId?: PostcardCraftBorderId | null;
  template?: string | null;
  imageCount?: number;
}): ZineActiveFrameMountId {
  const { override = 'none', borderId = null, template = null, imageCount = 1 } = params;
  return resolveLayoutCraftCapabilities(override, { borderId, template, imageCount }).activeMount;
}

export function isFrameMountCompatibleWithBorder(
  mount: ZineFrameMountOverride,
  borderId?: PostcardCraftBorderId | null,
  template?: string | null,
): boolean {
  if (mount === 'auto' || mount === 'none') return true;
  if (!ACTIVE_FRAME_MOUNTS.has(mount)) return false;
  const caps = resolveLayoutCraftCapabilities(mount, { borderId, template });
  return caps.mountModes[mount as ZineActiveFrameMountId] !== 'unsupported';
}

// ============================================================================
// SINGLE SOURCE OF TRUTH VISUAL SPECS (Shared 1:1 by RN/SVG/Skia & Canvas 2D)
// ============================================================================

/**
 * Ultra-airy 180×180 handmade Unryu Washi kozo fiber segments:
 * Only 4 graceful sparse filaments per 180dp tile (eliminates blotchy gray PNG dirtiness).
 */
export const UNRYU_WASHI_TILE_PX = 180;
export const UNRYU_WASHI_FIBER_SEGMENTS: ReadonlyArray<{
  x0: number;
  y0: number;
  cx: number;
  cy: number;
  x1: number;
  y1: number;
  width: number;
  isSilkHighlight: boolean;
}> = [
  { x0: 12, y0: 28, cx: 48, cy: 19, x1: 86, y1: 31, width: 0.6, isSilkHighlight: false },
  { x0: 108, y0: 76, cx: 138, cy: 90, x1: 168, y1: 72, width: 0.55, isSilkHighlight: false },
  { x0: 34, y0: 136, cx: 68, cy: 124, x1: 104, y1: 144, width: 0.65, isSilkHighlight: true },
  { x0: 134, y0: 18, cx: 126, cy: 48, x1: 142, y1: 78, width: 0.5, isSilkHighlight: true },
];

export const PAPER_SURFACE_SPEC: Readonly<
  Record<
    Exclude<ZineActivePaperTextureId, 'none'>,
    { lightOpacity: number; darkOpacity: number }
  >
> = {
  'cotton-fiber': { lightOpacity: 0.044, darkOpacity: 0.036 },
  'unryu-washi': { lightOpacity: 0.042, darkOpacity: 0.038 },
  'baryta-silver': { lightOpacity: 0.04, darkOpacity: 0.052 },
};

/** 3-layer soft gallery-float contact shadow (shared identically by RN SVG & Canvas 2D). */
export const GALLERY_FLOAT_SHADOW_SPEC = {
  light: [
    { dy: 1.5, spread: 0.5, opacity: 0.085 },
    { dy: 4.5, spread: 2, opacity: 0.048 },
    { dy: 8.5, spread: 4, opacity: 0.024 },
  ],
  dark: [
    { dy: 2, spread: 0.5, opacity: 0.24 },
    { dy: 5.5, spread: 2, opacity: 0.14 },
    { dy: 10, spread: 4, opacity: 0.07 },
  ],
  topRimLight: 'rgba(255, 255, 255, 0.55)',
  topRimDark: 'rgba(255, 255, 255, 0.14)',
} as const;

/** Museum 45° beveled acid-free Passe-Partout mat spec (shared 1:1 by RN SVG & Canvas 2D). */
export const PASSE_PARTOUT_SPEC = {
  bevelThicknessDp: 2,
  fullPadRatio: 0.056,
  fullPadMinDp: 9,
  fullPadMaxDp: 16,
  compactPadRatio: 0.034,
  compactPadMinDp: 5,
  compactPadMaxDp: 9,
  light: {
    matBg: '#F6F3EC',
    outerBorder: 'rgba(24, 22, 19, 0.09)',
    topLeftBevel: 'rgba(176, 170, 160, 0.68)',
    bottomRightBevel: '#FDFCF9',
    innerCastShadow: 'rgba(20, 18, 15, 0.16)',
  },
  dark: {
    matBg: '#191B20',
    outerBorder: 'rgba(255, 255, 255, 0.09)',
    topLeftBevel: 'rgba(8, 10, 12, 0.62)',
    bottomRightBevel: 'rgba(232, 236, 240, 0.24)',
    innerCastShadow: 'rgba(0, 0, 0, 0.34)',
  },
} as const;

/** Soft double-step copperplate intaglio deboss impression spec (zero hard Win95 borders). */
export const PLATE_MARK_SPEC = {
  padRatio: 0.044,
  padMinDp: 8,
  padMaxDp: 12,
  groupPadDp: 8,
  light: {
    outerShadow: 'rgba(24, 22, 19, 0.11)',
    softHalo: 'rgba(24, 22, 19, 0.045)',
    innerHighlight: 'rgba(255, 255, 255, 0.54)',
  },
  dark: {
    outerShadow: 'rgba(0, 0, 0, 0.42)',
    softHalo: 'rgba(0, 0, 0, 0.18)',
    innerHighlight: 'rgba(255, 255, 255, 0.14)',
  },
} as const;

/** Delicate translucent vellum archival corner pocket spec (shared 1:1 by RN SVG & Canvas 2D). */
export const ARCHIVAL_CORNERS_SPEC = {
  fullSizeRatio: 0.082,
  fullMinDp: 11,
  fullMaxDp: 17,
  compactSizeRatio: 0.072,
  compactMinDp: 8,
  compactMaxDp: 13,
  light: {
    fill: 'rgba(250, 246, 238, 0.78)',
    stroke: 'rgba(28, 25, 21, 0.16)',
    shadow: 'rgba(20, 18, 15, 0.13)',
    crease: 'rgba(255, 255, 255, 0.62)',
  },
  dark: {
    fill: 'rgba(238, 236, 230, 0.22)',
    stroke: 'rgba(255, 255, 255, 0.24)',
    shadow: 'rgba(0, 0, 0, 0.36)',
    crease: 'rgba(255, 255, 255, 0.16)',
  },
} as const;

/** Restrained 35° diagonal warm window-raking beam stops (OTA komorebi track & Canvas 2D, strictly <= 7%). */
export const AMBIENT_WINDOW_RAKING_SPEC = {
  light: {
    beamPeakAlpha: 0.062,
    shadeEdgeAlpha: 0.036,
    warmColor: '#FFF5E0',
    shadeColor: '#161412',
  },
  dark: {
    beamPeakAlpha: 0.068,
    shadeEdgeAlpha: 0.045,
    warmColor: '#FFF3D8',
    shadeColor: '#050608',
  },
} as const;

/**
 * Automatic Ink-into-Paper fusion parameters for Skia / Canvas 2D export (ZERO forced inner border).
 */
export interface InkIntoPaperSpec {
  enabled: boolean;
  texture: ZinePaperTextureKind;
  overlayOpacity: number;
  skiaBlendMode: 'multiply' | 'softLight';
  edgeRimColor: string;
}

export function resolveInkIntoPaperSpec(
  texture: ZinePaperTextureKind,
  isDarkPaper: boolean,
): InkIntoPaperSpec {
  if (texture === 'none') {
    return {
      enabled: false,
      texture: 'none',
      overlayOpacity: 0,
      skiaBlendMode: isDarkPaper ? 'softLight' : 'multiply',
      edgeRimColor: 'transparent',
    };
  }
  const baseOpacity =
    texture === 'unryu-washi' ? 0.016 : texture === 'baryta-silver' ? 0.018 : 0.018;
  return {
    enabled: true,
    texture,
    overlayOpacity: isDarkPaper ? Number((baseOpacity * 0.9).toFixed(3)) : baseOpacity,
    skiaBlendMode: isDarkPaper ? 'softLight' : 'multiply',
    edgeRimColor: 'transparent',
  };
}

/**
 * Resolves the soft lifted torn cotton pulp core color for `deckle-edge` across all 10 paper finishes.
 */
export function resolveDecklePulpColor(paperFinish: ZinePaperFinish | undefined, isDarkPaper: boolean): {
  primaryPulp: string;
  secondaryPulp: string;
  highlightRim: string;
} {
  if (isDarkPaper) {
    if (paperFinish === 'forest') {
      return {
        primaryPulp: 'rgba(130, 152, 142, 0.36)',
        secondaryPulp: 'rgba(164, 184, 174, 0.20)',
        highlightRim: 'rgba(237, 243, 240, 0.14)',
      };
    }
    if (paperFinish === 'dusk') {
      return {
        primaryPulp: 'rgba(136, 150, 174, 0.36)',
        secondaryPulp: 'rgba(170, 184, 206, 0.20)',
        highlightRim: 'rgba(238, 241, 246, 0.14)',
      };
    }
    return {
      primaryPulp: 'rgba(148, 146, 142, 0.34)',
      secondaryPulp: 'rgba(182, 180, 175, 0.18)',
      highlightRim: 'rgba(242, 242, 239, 0.13)',
    };
  }
  return {
    primaryPulp: '#FAF6EE',
    secondaryPulp: 'rgba(252, 249, 243, 0.72)',
    highlightRim: 'rgba(255, 255, 255, 0.52)',
  };
}

export interface MatteDarkroomSpec {
  bgColor: string;
  grainColor: string;
  grainOpacity: number;
  innerVignetteColor: string;
}

export function resolveMatteDarkroomSpec(isDarkPaper: boolean): MatteDarkroomSpec {
  if (isDarkPaper) {
    return {
      bgColor: '#E6E1D7',
      grainColor: '#1E1B17',
      grainOpacity: 0.032,
      innerVignetteColor: 'rgba(20, 18, 15, 0.04)',
    };
  }
  return {
    bgColor: '#0F1013',
    grainColor: '#FFFFFF',
    grainOpacity: 0.028,
    innerVignetteColor: 'rgba(255, 255, 255, 0.03)',
  };
}

export interface BookGutterSpec {
  /** Strictly capped <= 0.18 (light paper) / <= 0.28 (dark paper) to avoid a dirty black stripe. */
  centerShadowPeakAlpha: number;
  centerShadowColor: string;
  midShadowColor: string;
  creaseHairlineColor: string;
  catchlightColor: string;
  outerStackEdgePrimary: string;
  outerStackEdgeSecondary: string;
  gutterSpanRatio: number;
}

export function resolveBookGutterSpec(isDarkPaper: boolean): BookGutterSpec {
  const peak = isDarkPaper ? 0.26 : 0.16;
  const mid = isDarkPaper ? 0.1 : 0.06;
  return {
    centerShadowPeakAlpha: peak,
    centerShadowColor: `rgba(0, 0, 0, ${peak})`,
    midShadowColor: `rgba(0, 0, 0, ${mid})`,
    creaseHairlineColor: isDarkPaper ? 'rgba(0, 0, 0, 0.34)' : 'rgba(18, 16, 14, 0.14)',
    catchlightColor: isDarkPaper ? 'rgba(255, 255, 255, 0.045)' : 'rgba(255, 255, 255, 0.34)',
    outerStackEdgePrimary: isDarkPaper ? 'rgba(255, 255, 255, 0.10)' : 'rgba(23, 22, 20, 0.12)',
    outerStackEdgeSecondary: isDarkPaper ? 'rgba(255, 255, 255, 0.05)' : 'rgba(23, 22, 20, 0.06)',
    gutterSpanRatio: 0.055,
  };
}

/** Maximum allowed luminance perturbation alpha for ambient light overlays (strictly <= 8%). */
export const MAX_AMBIENT_LIGHT_ALPHA = 0.08;

/** Minimum font size (dp) for two-layer blind-deboss relief; smaller glyphs degrade cleanly to subtle ink. */
export const BLIND_DEBOSS_MIN_FONT_SIZE = 20;

export interface FinishCraftVisualSpec {
  id: ZineActiveFinishCraftId;
  /** Applied directly to native display ordinals, edition eyebrows & titles. */
  baseInk: string;
  /** Applied directly to native architectural hairlines & thick rules. */
  ruleStroke: string;
  /** Crisp specular highlight tint (used for Canvas 2D gradient / subtle sheen layer). */
  sheenHighlight: string;
  sheenMid: string;
  /** Blind-deboss primary recessed shadow ink (for >=20dp display glyphs). */
  debossShadow: string;
  /** Blind-deboss (+0.75, +0.75) highlight edge ink (for >=20dp display glyphs). */
  debossHighlight: string;
  /** Subtle low-contrast ink when blind-deboss falls on <20dp secondary text (prevents blur). */
  debossSmallInk: string;
  isMetallic: boolean;
}

/**
 * In-Place Typographic Foil & Blind-Deboss palette resolver:
 * - Zero floating sticker boxes, zero page-perimeter black rectangles.
 * - Light-paper `foil-pewter` uses refined cool titanium slate (`#525D6D`) + icy specular glint so it
 *   clearly reads as metallic ink rather than dull gray caption text.
 */
export function resolveFinishCraftVisualSpec(
  finishCraft: ZineFinishCraftId,
  isDarkPaper: boolean,
): FinishCraftVisualSpec {
  if (finishCraft === 'foil-champagne') {
    return {
      id: 'foil-champagne',
      baseInk: isDarkPaper ? '#DEC28E' : '#B48D44',
      ruleStroke: isDarkPaper ? 'rgba(222, 194, 142, 0.56)' : 'rgba(180, 141, 68, 0.46)',
      sheenHighlight: isDarkPaper ? 'rgba(255, 246, 218, 0.92)' : 'rgba(248, 228, 176, 0.88)',
      sheenMid: isDarkPaper ? 'rgba(214, 180, 118, 0.36)' : 'rgba(184, 148, 78, 0.30)',
      debossShadow: 'transparent',
      debossHighlight: 'transparent',
      debossSmallInk: isDarkPaper ? '#DEC28E' : '#B48D44',
      isMetallic: true,
    };
  }
  if (finishCraft === 'foil-pewter') {
    return {
      id: 'foil-pewter',
      baseInk: isDarkPaper ? '#CDD6E2' : '#536073',
      ruleStroke: isDarkPaper ? 'rgba(205, 214, 226, 0.56)' : 'rgba(83, 96, 115, 0.48)',
      sheenHighlight: isDarkPaper ? 'rgba(248, 252, 255, 0.94)' : 'rgba(216, 228, 242, 0.90)',
      sheenMid: isDarkPaper ? 'rgba(176, 188, 204, 0.38)' : 'rgba(104, 118, 138, 0.34)',
      debossShadow: 'transparent',
      debossHighlight: 'transparent',
      debossSmallInk: isDarkPaper ? '#CDD6E2' : '#536073',
      isMetallic: true,
    };
  }
  if (finishCraft === 'blind-deboss') {
    return {
      id: 'blind-deboss',
      baseInk: isDarkPaper ? 'rgba(0, 0, 0, 0.56)' : 'rgba(24, 21, 17, 0.24)',
      ruleStroke: isDarkPaper ? 'rgba(255, 255, 255, 0.14)' : 'rgba(24, 21, 17, 0.16)',
      sheenHighlight: 'transparent',
      sheenMid: 'transparent',
      debossShadow: isDarkPaper ? 'rgba(0, 0, 0, 0.58)' : 'rgba(24, 21, 17, 0.25)',
      debossHighlight: isDarkPaper ? 'rgba(255, 255, 255, 0.17)' : 'rgba(255, 255, 255, 0.78)',
      debossSmallInk: isDarkPaper ? 'rgba(244, 244, 242, 0.42)' : 'rgba(24, 21, 17, 0.44)',
      isMetallic: false,
    };
  }
  return {
    id: 'none',
    baseInk: 'transparent',
    ruleStroke: 'transparent',
    sheenHighlight: 'transparent',
    sheenMid: 'transparent',
    debossShadow: 'transparent',
    debossHighlight: 'transparent',
    debossSmallInk: 'transparent',
    isMetallic: false,
  };
}

/**
 * Dual-track ambient lights: both OTA and Skia expose all 3 refined lighting modes
 * (`komorebi` uses 0.5x SkSL canopy shader on Skia, and crisp 35° warm window-raking light on OTA).
 */
export function resolveAvailableAmbientLights(
  _skiaEffectAvailable?: boolean,
): ReadonlyArray<ZineAmbientLightId> {
  return ['none', 'gallery-spot', 'komorebi'];
}

export function resolveEffectiveAmbientLight(
  requested: ZineAmbientLightId | undefined,
  _skiaEffectAvailable?: boolean,
): ZineAmbientLightId {
  if (requested === 'gallery-spot') return 'gallery-spot';
  if (requested === 'komorebi') return 'komorebi';
  return 'none';
}

export interface AmbientLightBoundsSpec {
  spotHighlightAlpha: number;
  spotFalloffAlpha: number;
  komorebiMaxAlpha: number;
}

export function resolveAmbientLightBounds(isDarkPaper: boolean): AmbientLightBoundsSpec {
  return {
    spotHighlightAlpha: isDarkPaper ? 0.058 : 0.05,
    spotFalloffAlpha: isDarkPaper ? 0.07 : 0.056,
    komorebiMaxAlpha: isDarkPaper ? 0.072 : 0.068,
  };
}
