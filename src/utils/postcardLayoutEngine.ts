/**
 * Unified Architectural Postcard Layout Engine (WP4):
 * - Zero React Native imports so both RN preview and WebView HTML Canvas consume the EXACT same JSON geometry.
 * - Uses closed-form BSP (`solveBspTopology` / `rankFeasibleBspSolutions`) for 0%-crop aspect preservation.
 * - Optical centering (42-45% top / 55-58% bottom), >= 8% outer margin, >= 14dp art-to-text gutter.
 * - Hidden plate-code space redistributed strictly 45% top / 55% bottom so重心 stays balanced.
 * - Deduplicated 4-5 swatch pigment dots/bars computed in OKLab space.
 */

import { deltaEOklab, srgbToOklab, type OklabColor } from './oklabColor';
import type {
  PostcardAspectPreset,
  PostcardBorderGeometry,
  PostcardCraftBorderId,
  PostcardStyleCategory,
} from './postcardBorderRegistry';
import type { ZineDetailCropAnchor } from './zineCompositionSystem';
import {
  extractAssetHexPalette,
  rankFeasibleBspSolutions,
  resolveSafeAspectRatio,
  solveBspTopology,
  type BspTopologyId,
} from './zineCurationEngine';
import {
  resolveDefaultEditorialArchitectureForPage,
  ZINE_POSTCARD_STYLES,
  type ZineImageAsset,
  type ZinePage,
  type ZinePageTemplate,
  type ZinePageTextOverrides,
  type ZinePaperFinish,
  type ZinePostcardArchitecture,
  type ZinePostcardStyleId,
  type ZinePostcardStyleSpec,
} from './zineLayoutEngine';
import { resolveEditorialArtworkTitle } from './zineSpreadPixelLayout';

export interface PostcardRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PostcardImageSlot extends PostcardRect {
  imageIndex: number;
  fit: 'contain' | 'cover';
  drawFrameBorder: boolean;
  /** Optional deterministic 1:1 magnified detail crop anchor (`detail-study` pages). */
  detailCrop?: ZineDetailCropAnchor;
}

export type PostcardTextTier = 'eyebrow' | 'title' | 'meta' | 'micro' | 'serifDisplay';
export type PostcardColorRole = 'primary' | 'secondary' | 'muted' | 'onBand';

export interface PostcardTextBlock extends PostcardRect {
  id: string;
  text: string;
  fontSize: number;
  lineHeight: number;
  letterSpacing: number;
  tier: PostcardTextTier;
  align: 'left' | 'center' | 'right';
  colorRole: PostcardColorRole;
  maxLines: number;
  vertical?: boolean;
}

export interface PostcardChromeElement extends PostcardRect {
  kind:
    | 'band'
    | 'line'
    | 'thick-rule'
    | 'spine-seam'
    | 'inner-hairline'
    | 'sprocket'
    | 'accent-block';
  colorRole: 'border' | 'letterbox' | 'accent';
  /** Optional explicit pigment hex used by `'accent-block'` (e.g. Bauhaus anchor / Kyoto seal). */
  fillColor?: string;
}

export interface PostcardSwatchStrip extends PostcardRect {
  visible: boolean;
  items: string[];
  shape: 'dot' | 'bar' | 'vertical-bar' | 'spectrum' | 'tile';
  dotSize: number;
  gap: number;
  align: 'left' | 'center' | 'right';
}

export interface PostcardLayoutGeometry {
  architecture: ZinePostcardArchitecture;
  cardWidth: number;
  cardHeight: number;
  outerMarginX: number;
  outerMarginTop: number;
  outerMarginBottom: number;
  opticalTopRatio: number;
  opticalBottomRatio: number;
  hiddenPlateTopBoost: number;
  hiddenPlateBottomBoost: number;
  artBounds: PostcardRect;
  slots: PostcardImageSlot[];
  chromeElements: PostcardChromeElement[];
  textBlocks: PostcardTextBlock[];
  swatchStrip: PostcardSwatchStrip;
}

export type { PostcardAspectPreset } from './postcardBorderRegistry';
export type PostcardExportSide = 'front' | 'dual';
export type PostcardDualOrientation = 'horizontal' | 'vertical';

export const POSTCARD_EXPORT_DIMENSIONS: Readonly<
  Record<
    PostcardAspectPreset,
    { width: number; height: number; topSafeInsetRatio: number; supportsDual: boolean }
  >
> = {
  '3:4': { width: 1440, height: 1920, topSafeInsetRatio: 0, supportsDual: true },
  '3:2': { width: 1920, height: 1280, topSafeInsetRatio: 0, supportsDual: true },
  '1:1': { width: 1440, height: 1440, topSafeInsetRatio: 0, supportsDual: true },
  '9:16': { width: 1080, height: 1920, topSafeInsetRatio: 0.23, supportsDual: false },
};

export const POSTCARD_DUAL_SPECS: Readonly<
  Record<
    '3:4' | '3:2' | '1:1',
    { width: number; height: number; orientation: PostcardDualOrientation }
  >
> = {
  '3:4': { width: 2560, height: 1700, orientation: 'horizontal' },
  '3:2': { width: 1920, height: 2560, orientation: 'vertical' },
  '1:1': { width: 2560, height: 1280, orientation: 'horizontal' },
};

export const POSTCARD_DUAL_EXPORT_DIMENSIONS = {
  width: 2560,
  height: 1700,
} as const;

export function getPostcardDualSpec(aspect: PostcardAspectPreset): {
  width: number;
  height: number;
  orientation: PostcardDualOrientation;
} {
  if (aspect === '3:2') return POSTCARD_DUAL_SPECS['3:2'];
  if (aspect === '1:1') return POSTCARD_DUAL_SPECS['1:1'];
  return POSTCARD_DUAL_SPECS['3:4'];
}

export type PostcardTextOverrides = ZinePageTextOverrides;

export interface ZineStyleImageLimit {
  minImages: number;
  maxImages: number;
  label: string;
}

const CRAFT_MAX_2_BORDERS = new Set<PostcardCraftBorderId>([
  'ticket-stub',
  'slide-mount-120',
  'cathedral-arch',
  'archival-hangtag',
]);

const CRAFT_MAX_3_BORDERS = new Set<PostcardCraftBorderId>([
  'postage-stamp',
  'chamfered-exlibris',
  'octagonal-bevel',
  'binder-folio',
]);

const CLASSIC_MAX_6_STYLES = new Set<ZinePostcardStyleId>([
  'contact-film',
  'polaroid-archive',
  'minimal-hairline',
]);

const DEDICATED_SOLO_TEMPLATES = new Set<ZinePageTemplate>([
  'colophon-cover',
  'cover-centered',
  'detail-study',
  'full-bleed-edge',
]);

/**
 * Resolves the exact minimum and maximum number of images supported by the active
 * postcard / Zine style or paper-craft border so the editor enforces style-faithful limits.
 */
export function resolveZineStyleImageLimit(params: {
  activeCategory: PostcardStyleCategory;
  styleId: ZinePostcardStyleId;
  craftId?: PostcardCraftBorderId;
  aspectPreset: PostcardAspectPreset;
  pageTemplate?: ZinePageTemplate;
}): ZineStyleImageLimit {
  const { activeCategory, styleId, craftId, aspectPreset, pageTemplate } = params;

  if (activeCategory === 'craft' && craftId) {
    if (CRAFT_MAX_2_BORDERS.has(craftId)) {
      return { minImages: 1, maxImages: 2, label: '当前边框最多 2 张' };
    }
    if (CRAFT_MAX_3_BORDERS.has(craftId)) {
      return { minImages: 1, maxImages: 3, label: '当前边框最多 3 张' };
    }
    return { minImages: 1, maxImages: 6, label: '当前边框最多 6 张' };
  }

  if (styleId === 'current-spread' && pageTemplate) {
    if (DEDICATED_SOLO_TEMPLATES.has(pageTemplate)) {
      return { minImages: 1, maxImages: 1, label: '当前画册版式固定 1 张' };
    }
    if (pageTemplate === 'contact-sheet') {
      return { minImages: 1, maxImages: 6, label: '印样网格最多 6 张' };
    }
  }

  if (CLASSIC_MAX_6_STYLES.has(styleId)) {
    return { minImages: 1, maxImages: 6, label: '当前样式最多 6 张' };
  }
  if (styleId === 'leica-folio' || styleId === 'exhibition-placard') {
    const maxImages = aspectPreset === '3:4' ? 1 : 3;
    return { minImages: 1, maxImages, label: `当前样式最多 ${maxImages} 张` };
  }
  if (styleId === 'darkroom-film') {
    const maxImages = aspectPreset === '3:2' ? 2 : 3;
    return { minImages: 1, maxImages, label: `当前样式最多 ${maxImages} 张` };
  }

  return { minImages: 1, maxImages: 3, label: '当前样式最多 3 张' };
}

export interface PostcardLayoutInput {
  page: Pick<
    ZinePage,
    | 'template'
    | 'images'
    | 'orientationVariant'
    | 'plateLabel'
    | 'accentHexes'
    | 'bspTopology'
    | 'composition'
    | 'pageNumber'
    | 'editorialArchitecture'
  >;
  styleSpec: ZinePostcardStyleSpec;
  ipName: string;
  showPlateCode: boolean;
  cardWidth: number;
  cardHeight: number;
  /** `'postcard'` (default, >=8.8% card margins) or `'spread'` (full-screen Zine reader margins). */
  mode?: 'postcard' | 'spread';
  /** Optional custom front-face text overrides (`''` hides the corresponding line). */
  textOverrides?: PostcardTextOverrides;
  /** Optional top safe inset ratio (e.g. `0.23` for `9:16` lockscreen wallpaper clock clearance). */
  topSafeInsetRatio?: number;
  /** Optional paper-craft border geometry whose `contentSafeInsets` & `ticketSplit` guide placement. */
  craftBorder?: PostcardBorderGeometry | null;
}

function parseHexRgb(hex: string): [number, number, number] | null {
  const cleaned = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return null;
  return [
    Number.parseInt(cleaned.slice(0, 2), 16),
    Number.parseInt(cleaned.slice(2, 4), 16),
    Number.parseInt(cleaned.slice(4, 6), 16),
  ];
}

function formatDateStamp(iso?: string | null): string {
  if (!iso) return 'ARCHIVE';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  return match ? `${match[1]}.${match[2]}.${match[3]}` : 'ARCHIVE';
}

function resolveDisplayTitle(img: ZineImageAsset, fallbackTitle?: string): string {
  return resolveEditorialArtworkTitle(img.originalFilename) ?? fallbackTitle ?? '';
}

function formatAspectLabel(img: ZineImageAsset): string {
  if (!img.width || !img.height || img.width <= 0 || img.height <= 0) return 'ARCHIVE';
  const r = img.width / img.height;
  if (Math.abs(r - 16 / 9) < 0.08) return '16:9';
  if (Math.abs(r - 3 / 2) < 0.06) return '3:2';
  if (Math.abs(r - 4 / 3) < 0.06) return '4:3';
  if (Math.abs(r - 1) < 0.06) return '1:1';
  if (Math.abs(r - 4 / 5) < 0.06) return '4:5';
  if (Math.abs(r - 2 / 3) < 0.06) return '2:3';
  if (Math.abs(r - 9 / 16) < 0.06) return '9:16';
  return `${img.width}×${img.height}`;
}

/**
 * Collects 4-5 distinct swatches from page & image palettes, removing perceptual OKLab near-duplicates.
 */
export function collectDistinctSwatches(
  page: Pick<ZinePage, 'images' | 'accentHexes'>,
  maxCount = 5,
): string[] {
  const candidates: string[] = [...(page.accentHexes ?? [])];
  for (const img of page.images) {
    candidates.push(...extractAssetHexPalette(img, 5));
  }

  const kept: string[] = [];
  const keptLabs: OklabColor[] = [];
  for (const raw of candidates) {
    const hex = raw.trim().toUpperCase();
    const rgb = parseHexRgb(hex);
    if (!rgb) continue;
    const lab = srgbToOklab(rgb[0], rgb[1], rgb[2]);
    if (keptLabs.some((existing) => deltaEOklab(existing, lab) < 0.06)) {
      continue;
    }
    kept.push(hex);
    keptLabs.push(lab);
    if (kept.length >= maxCount) break;
  }
  return kept;
}

function linearToSrgbByte(c: number): number {
  const clamped = Math.max(0, Math.min(1, c));
  const gamma =
    clamped <= 0.0031308
      ? 12.92 * clamped
      : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(gamma * 255)));
}

/**
 * Converts OKLab -> sRGB hex for OKLCh-clamped artwork-tinted passe-partout mats.
 */
function oklabToHex(L: number, a: number, b: number): string {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const r = linearToSrgbByte(+4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  const g = linearToSrgbByte(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  const bl = linearToSrgbByte(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);

  return (
    '#' +
    r.toString(16).padStart(2, '0') +
    g.toString(16).padStart(2, '0') +
    bl.toString(16).padStart(2, '0')
  ).toUpperCase();
}

/**
 * Guardrail #6: Computes an OKLCh-clamped artwork-tinted passe-partout palette.
 * - Light mat: L strictly clamped to [0.91, 0.96], C <= 0.025 -> dark museum ink.
 * - Dark mat:  L strictly clamped to [0.12, 0.18], C <= 0.025 -> misty light ink.
 */
export function computeTintedPassepartoutPalette(
  dominantHex: string | null | undefined,
): {
  paperBg: string;
  inkPrimary: string;
  inkSecondary: string;
  inkMuted: string;
  borderColor: string;
  isDark: boolean;
  oklchL: number;
  oklchC: number;
} {
  const rgb = dominantHex ? parseHexRgb(dominantHex) : null;
  const lab = rgb ? srgbToOklab(rgb[0], rgb[1], rgb[2]) : { l: 0.75, a: 0.01, b: 0.02 };
  const rawC = Math.sqrt(lab.a * lab.a + lab.b * lab.b);
  const hueRad = Math.atan2(lab.b, lab.a);
  const isDark = lab.l < 0.36;

  const targetL = isDark
    ? Math.max(0.12, Math.min(0.18, 0.13 + lab.l * 0.12))
    : Math.max(0.91, Math.min(0.96, 0.92 + (lab.l - 0.36) * 0.055));
  const targetC = Math.min(0.025, rawC * 0.28);
  const paperBg = oklabToHex(
    targetL,
    Math.cos(hueRad) * targetC,
    Math.sin(hueRad) * targetC,
  );

  if (isDark) {
    return {
      paperBg,
      inkPrimary: '#F3F3EF',
      inkSecondary: 'rgba(243, 243, 239, 0.70)',
      inkMuted: 'rgba(243, 243, 239, 0.44)',
      borderColor: 'rgba(255, 255, 255, 0.16)',
      isDark: true,
      oklchL: targetL,
      oklchC: targetC,
    };
  }
  return {
    paperBg,
    inkPrimary: '#171614',
    inkSecondary: '#5B5852',
    inkMuted: '#8A867F',
    borderColor: 'rgba(23, 22, 20, 0.14)',
    isDark: false,
    oklchL: targetL,
    oklchC: targetC,
  };
}

export type PostcardPaperColorChoice = 'tinted' | ZinePaperFinish;

export interface PostcardPaperThemeTokens {
  bg: string;
  inkPrimary: string;
  inkSecondary: string;
  inkMuted: string;
  hairline: string;
  isDark?: boolean;
}

/**
 * Applies an explicit independent paper color choice (`'tinted'` OKLCh artwork tint OR any of the 10
 * museum paper finishes) onto ANY postcard layout architecture, decoupling layout swiping from color.
 */
export function applyPostcardPaperColor(
  baseSpec: ZinePostcardStyleSpec,
  colorChoice: PostcardPaperColorChoice,
  page: Pick<ZinePage, 'images' | 'accentHexes'> | null | undefined,
  paperThemes: Readonly<Record<ZinePaperFinish, PostcardPaperThemeTokens>>,
): ZinePostcardStyleSpec {
  if (colorChoice === 'tinted') {
    const hex = page?.images[0]?.dominantHex ?? page?.accentHexes?.[0] ?? null;
    const tinted = computeTintedPassepartoutPalette(hex);
    return {
      ...baseSpec,
      paperBg: tinted.paperBg,
      inkPrimary: tinted.inkPrimary,
      inkSecondary: tinted.inkSecondary,
      inkMuted: tinted.inkMuted,
      borderColor: tinted.borderColor,
      isDark: tinted.isDark,
    };
  }
  const theme = paperThemes[colorChoice];
  if (!theme) {
    return baseSpec;
  }
  return {
    ...baseSpec,
    paperBg: theme.bg,
    inkPrimary: theme.inkPrimary,
    inkSecondary: theme.inkSecondary,
    inkMuted: theme.inkMuted,
    borderColor: theme.hairline,
    isDark: Boolean(theme.isDark),
  };
}

/**
 * Resolves the effective postcard style colors (handling dynamic `current-spread` paper finish
 * and OKLCh-clamped `tinted-passepartout` artwork tinting identically for RN & Canvas).
 */
export function resolveEffectivePostcardStyle(
  baseSpec: ZinePostcardStyleSpec,
  page: Pick<ZinePage, 'images' | 'accentHexes'> | null | undefined,
  paperTheme?: { bg: string; inkPrimary: string; inkSecondary: string; inkMuted: string; hairline: string; isDark?: boolean },
): ZinePostcardStyleSpec {
  if (baseSpec.id === 'current-spread' && paperTheme) {
    return {
      ...baseSpec,
      paperBg: paperTheme.bg,
      inkPrimary: paperTheme.inkPrimary,
      inkSecondary: paperTheme.inkSecondary,
      inkMuted: paperTheme.inkMuted,
      borderColor: paperTheme.hairline,
      isDark: Boolean(paperTheme.isDark),
    };
  }
  if (baseSpec.architecture === 'tinted-passepartout') {
    const hex = page?.images[0]?.dominantHex ?? page?.accentHexes?.[0] ?? null;
    const tinted = computeTintedPassepartoutPalette(hex);
    return {
      ...baseSpec,
      paperBg: tinted.paperBg,
      inkPrimary: tinted.inkPrimary,
      inkSecondary: tinted.inkSecondary,
      inkMuted: tinted.inkMuted,
      borderColor: tinted.borderColor,
      isDark: tinted.isDark,
    };
  }
  return baseSpec;
}

/**
 * Returns aspect-aware ordered styles for the current Zine page:
 * - Index 0 is always `'current-spread'`.
 * - Guardrail #5: `contact-sheet` (4-6 frames) restricts to multi-grid-compatible styles.
 * - `'diptych-folio'` (`polaroid-archive`) is ONLY included when `page.images.length >= 2`.
 * - Remaining architectures prioritize Portrait -> Editorial Margin, Landscape/Panoramic -> Cinema Letterbox.
 */
export function getOrderedPostcardStylesForPage(
  page: Pick<ZinePage, 'images'> & Partial<Pick<ZinePage, 'template'>> | null | undefined,
): ZinePostcardStyleSpec[] {
  const imgs = page?.images ?? [];
  const current = ZINE_POSTCARD_STYLES[0];

  if (page?.template === 'contact-sheet' || imgs.length >= 4) {
    const allowedMultiGridIds: ZinePostcardStyleId[] = [
      'current-spread',
      'contact-film',
      'polaroid-archive',
      'minimal-hairline',
    ];
    return allowedMultiGridIds
      .map((id) => ZINE_POSTCARD_STYLES.find((s) => s.id === id))
      .filter((s): s is ZinePostcardStyleSpec => Boolean(s));
  }

  const rest = ZINE_POSTCARD_STYLES.slice(1).filter(
    (s) => s.architecture !== 'diptych-folio' || imgs.length >= 2,
  );

  if (imgs.length === 0) return [current, ...rest];

  const primaryRatio = resolveSafeAspectRatio(imgs[0].width, imgs[0].height);
  const priorityOrder: ZinePostcardStyleId[] =
    imgs.length >= 2
      ? [
          'polaroid-archive',
          'bauhaus-grid',
          'aperture-monograph',
          'kyoto-ma',
          'moma-catalogue',
          'polaroid-specimen',
          'gallery-magazine',
          'archival-frame',
          'museum-exhibition',
          'airmail-stamp',
          'swiss-asymmetric',
          'contact-film',
          'darkroom-film',
          'museum-mat',
          'tinted-passepartout',
          'minimal-hairline',
        ]
      : primaryRatio <= 0.86
        ? [
            'swiss-asymmetric',
            'folio-monogram',
            'editorial-letterpress',
            'archival-index-plate',
            'kyoto-ma',
            'bauhaus-grid',
            'moma-catalogue',
            'polaroid-specimen',
            'aperture-monograph',
            'archival-frame',
            'gallery-magazine',
            'museum-exhibition',
            'airmail-stamp',
            'contact-film',
            'darkroom-film',
            'museum-mat',
            'tinted-passepartout',
            'minimal-hairline',
          ]
        : primaryRatio >= 1.15
          ? [
              'darkroom-film',
              'folio-monogram',
              'archival-index-plate',
              'editorial-letterpress',
              'aperture-monograph',
              'bauhaus-grid',
              'moma-catalogue',
              'polaroid-specimen',
              'kyoto-ma',
              'gallery-magazine',
              'archival-frame',
              'museum-exhibition',
              'airmail-stamp',
              'swiss-asymmetric',
              'contact-film',
              'museum-mat',
              'tinted-passepartout',
              'minimal-hairline',
            ]
          : [
              'folio-monogram',
              'archival-index-plate',
              'editorial-letterpress',
              'bauhaus-grid',
              'kyoto-ma',
              'aperture-monograph',
              'moma-catalogue',
              'polaroid-specimen',
              'museum-exhibition',
              'archival-frame',
              'gallery-magazine',
              'airmail-stamp',
              'swiss-asymmetric',
              'contact-film',
              'darkroom-film',
              'museum-mat',
              'tinted-passepartout',
              'minimal-hairline',
            ];

  const byId = new Map(rest.map((s) => [s.id, s]));
  const ordered = priorityOrder
    .map((id) => byId.get(id))
    .filter((s): s is ZinePostcardStyleSpec => Boolean(s));

  for (const s of rest) {
    if (!ordered.some((o) => o.id === s.id)) {
      ordered.push(s);
    }
  }
  return [current, ...ordered];
}

export function getNextOrderedPostcardStyle(
  currentId: ZinePostcardStyleId,
  page: Pick<ZinePage, 'images'> | null | undefined,
): ZinePostcardStyleSpec {
  const list = getOrderedPostcardStylesForPage(page);
  const idx = list.findIndex((s) => s.id === currentId);
  return list[(idx + 1) % list.length] ?? list[0];
}

/**
 * Determines whether a classic editorial architecture is genuinely compatible with the given
 * artwork set and target card aspect (prevents awkwardly squashing incompatible portrait styles onto 3:2
 * or horizontal exhibition cards onto 9:16 lockscreen wallpapers).
 */
export function isClassicStyleEligibleForAspect(
  spec: ZinePostcardStyleSpec,
  page: Pick<ZinePage, 'images'> & Partial<Pick<ZinePage, 'template' | 'pageNumber' | 'editorialArchitecture'>>,
  aspect: PostcardAspectPreset,
): boolean {
  const images = page.images ?? [];
  const count = images.length;
  const primary = images[0];
  const r = primary ? resolveSafeAspectRatio(primary.width, primary.height) : 1;
  const arch = resolveEffectivePostcardArchitecture(spec, {
    template: page.template ?? 'optical-mat-solo',
    images,
    pageNumber: page.pageNumber ?? 1,
    editorialArchitecture: page.editorialArchitecture,
  });

  if (aspect === '9:16') {
    if (arch === 'leica-folio' || arch === 'exhibition-placard') return false;
  }

  if (aspect === '3:2') {
    // Ultra-tall solo portraits do not harmonize with rigid cinema letterbox or narrow vertical margin rails on 3:2
    if (count === 1 && r < 0.58 && (arch === 'cinema-letterbox' || arch === 'editorial-margin')) {
      return false;
    }
    // 3+ images in narrow cinema letterbox strip get cramped vertically on 3:2
    if (count >= 3 && arch === 'cinema-letterbox') {
      return false;
    }
  }

  if (aspect === '3:4' && (arch === 'leica-folio' || arch === 'exhibition-placard')) {
    // Keep landscape-first signature cards focused on 3:2 and 1:1 where horizontal balance shines
    return count === 1 && r >= 1.25;
  }

  // Keep negative-space editorial styles clean (exclude 4-6 image contact sheets)
  if (count >= 4 && (arch === 'folio-monogram' || arch === 'editorial-letterpress')) {
    return false;
  }

  return true;
}

/**
 * Returns swipeable export postcard styles with:
 * - color-only duplicate `'tinted-passepartout'` excluded (paper color is picked independently below)
 * - aspect-aware smart eligibility filtering (`3:2` prioritizes native landscape architectures)
 * - ZERO duplicate visual architectures (every swipe produces a visibly distinct layout).
 */
export function getUniqueOrderedPostcardStylesForPage(
  page:
    | (Pick<ZinePage, 'images'> &
        Partial<Pick<ZinePage, 'template' | 'pageNumber' | 'editorialArchitecture'>>)
    | null
    | undefined,
  aspect?: PostcardAspectPreset,
): ZinePostcardStyleSpec[] {
  const baseOrdered = getOrderedPostcardStylesForPage(page).filter(
    (s) => s.id !== 'tinted-passepartout',
  );
  if (!page) return baseOrdered;

  let ordered = baseOrdered;
  if (aspect === '3:2') {
    // Promote native landscape-first architectures to the front on 3:2 horizontal postcards
    const landscapeLead: ZinePostcardStyleId[] = [
      'current-spread',
      'folio-monogram',
      'editorial-letterpress',
      'archival-index-plate',
      'leica-folio',
      'exhibition-placard',
      'polaroid-archive',
      'aperture-monograph',
      'bauhaus-grid',
      'moma-catalogue',
      'gallery-magazine',
    ];
    const byId = new Map(baseOrdered.map((s) => [s.id, s]));
    const promoted = landscapeLead
      .map((id) => byId.get(id))
      .filter((s): s is ZinePostcardStyleSpec => Boolean(s));
    for (const s of baseOrdered) {
      if (!promoted.some((p) => p.id === s.id)) promoted.push(s);
    }
    ordered = promoted;
  }

  const seenArch = new Set<ZinePostcardArchitecture>();
  const unique: ZinePostcardStyleSpec[] = [];
  for (const spec of ordered) {
    if (aspect && !isClassicStyleEligibleForAspect(spec, page, aspect)) {
      continue;
    }
    const resolvedArch = resolveEffectivePostcardArchitecture(spec, {
      template: page.template ?? 'optical-mat-solo',
      images: page.images,
      pageNumber: page.pageNumber ?? 1,
      editorialArchitecture: page.editorialArchitecture,
    });
    if (seenArch.has(resolvedArch)) continue;
    seenArch.add(resolvedArch);
    unique.push(spec);
  }
  return unique.length > 0 ? unique : [baseOrdered[0]].filter(Boolean);
}

function resolveArtBspSlots(
  images: ReadonlyArray<ZineImageAsset>,
  zone: PostcardRect,
  gapPx: number,
  preferredTopology?: BspTopologyId,
  drawFrameBorder = true,
): { slots: PostcardImageSlot[]; artBounds: PostcardRect } {
  if (images.length === 0) {
    return { slots: [], artBounds: zone };
  }

  // Multi-frame contact-sheet grid solver: 3x2 in landscape zones, 2x3 in portrait zones!
  if (images.length >= 4) {
    const frames = images.slice(0, 6);
    const cols = zone.w > zone.h * 1.08 && frames.length >= 5 ? 3 : zone.w > zone.h * 1.35 ? 3 : 2;
    const rows = Math.ceil(frames.length / cols);
    const cellW = Math.floor((zone.w - gapPx * (cols - 1)) / cols);
    const cellH = Math.floor((zone.h - gapPx * (rows - 1)) / rows);
    const usedW = cellW * cols + gapPx * (cols - 1);
    const usedH = cellH * rows + gapPx * (rows - 1);
    const startX = zone.x + Math.round((zone.w - usedW) * 0.5);
    const startY = zone.y + Math.round((zone.h - usedH) * 0.5);
    const slots: PostcardImageSlot[] = frames.map((_, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      return {
        imageIndex: idx,
        x: startX + col * (cellW + gapPx),
        y: startY + row * (cellH + gapPx),
        w: cellW,
        h: cellH,
        fit: 'contain',
        drawFrameBorder,
      };
    });
    return {
      slots,
      artBounds: { x: startX, y: startY, w: usedW, h: usedH },
    };
  }

  const active = images.slice(0, 3);
  const ratios = active.map((img) => resolveSafeAspectRatio(img.width, img.height));

  let sol =
    preferredTopology &&
    ((active.length === 1 && preferredTopology === 'solo') ||
      (active.length === 2 && (preferredTopology === 'h-2' || preferredTopology === 'v-2')) ||
      (active.length === 3 &&
        (preferredTopology === 'h-l1-r2' ||
          preferredTopology === 'h-l2-r1' ||
          preferredTopology === 'v-t1-b2' ||
          preferredTopology === 'v-t2-b1')))
      ? solveBspTopology(ratios, preferredTopology, zone.w, zone.h, gapPx)
      : null;

  if (!sol) {
    if (ratios.length === 1) {
      sol = solveBspTopology(ratios, 'solo', zone.w, zone.h, gapPx);
    } else {
      const ranked = rankFeasibleBspSolutions(ratios, zone.w, zone.h, gapPx);
      sol =
        ranked[0]?.solution ??
        solveBspTopology(ratios, ratios.length === 2 ? 'h-2' : 'h-l1-r2', zone.w, zone.h, gapPx);
    }
  }

  if (!sol) {
    return {
      slots: [
        {
          imageIndex: 0,
          x: zone.x,
          y: zone.y,
          w: zone.w,
          h: zone.h,
          fit: 'contain',
          drawFrameBorder,
        },
      ],
      artBounds: zone,
    };
  }

  const slots: PostcardImageSlot[] = sol.slots.map((s) => ({
    imageIndex: s.imageIndex,
    x: zone.x + s.x,
    y: zone.y + s.y,
    w: s.w,
    h: s.h,
    fit: 'contain',
    drawFrameBorder,
  }));

  return {
    slots,
    artBounds: {
      x: zone.x + sol.bounds.x,
      y: zone.y + sol.bounds.y,
      w: sol.bounds.w,
      h: sol.bounds.h,
    },
  };
}

/**
 * Re-composes a Zine page from an arbitrary edited image sequence (after removals, replacements,
 * or additions up to 6 images), updating template, BSP topology, architecture compatibility,
 * and OKLab accent swatches cleanly with ZERO blank slots left behind.
 */
export function buildEditedPostcardPage<
  T extends Pick<
    ZinePage,
    | 'template'
    | 'images'
    | 'orientationVariant'
    | 'plateLabel'
    | 'accentHexes'
    | 'bspTopology'
    | 'composition'
    | 'pageNumber'
    | 'editorialArchitecture'
  >,
>(page: T | null | undefined, editedImages: ReadonlyArray<ZineImageAsset>): T | null {
  if (!page) return null;
  const kept = editedImages.length > 0 ? editedImages.slice(0, 6) : page.images.slice(0, 1);
  if (kept.length === 0) return page;

  const sameSequence =
    kept.length === page.images.length &&
    kept.every((img, idx) => img.id === page.images[idx]?.id);
  if (sameSequence) {
    return page;
  }

  let nextTemplate = page.template;
  let nextBsp: BspTopologyId | undefined = page.bspTopology;
  let nextArch = page.editorialArchitecture;
  let nextOrientation = page.orientationVariant;

  if (kept.length === 1) {
    if (
      nextTemplate === 'contact-sheet' ||
      nextTemplate === 'paired-dialogue' ||
      nextTemplate === 'staggered-diptych' ||
      nextTemplate === 'anchor-satellite' ||
      nextTemplate === 'gallery-baseline' ||
      nextTemplate === 'row-justified-23' ||
      nextTemplate === 'triptych-contact' ||
      nextTemplate === 'triptych-strip'
    ) {
      nextTemplate = 'optical-mat-solo';
    }
    nextBsp = 'solo';
    nextOrientation = undefined;
    if (nextArch === 'diptych-folio') {
      nextArch = 'gallery-magazine';
    }
  } else if (kept.length === 2) {
    if (
      nextTemplate !== 'paired-dialogue' &&
      nextTemplate !== 'staggered-diptych' &&
      nextTemplate !== 'anchor-satellite' &&
      nextTemplate !== 'row-justified-23' &&
      nextTemplate !== 'gallery-baseline'
    ) {
      nextTemplate = 'paired-dialogue';
    }
    const ratios = kept.map((img) => resolveSafeAspectRatio(img.width, img.height));
    nextBsp = rankFeasibleBspSolutions(ratios)[0]?.solution.topology ?? 'v-2';
    nextOrientation = nextBsp === 'v-2' ? 'vertical' : 'horizontal';
  } else if (kept.length === 3) {
    if (
      nextTemplate !== 'triptych-contact' &&
      nextTemplate !== 'triptych-strip' &&
      nextTemplate !== 'row-justified-23' &&
      nextTemplate !== 'gallery-baseline'
    ) {
      nextTemplate = 'triptych-contact';
    }
    const ratios = kept.map((img) => resolveSafeAspectRatio(img.width, img.height));
    nextBsp = rankFeasibleBspSolutions(ratios)[0]?.solution.topology ?? 'h-l1-r2';
    nextOrientation = undefined;
  } else {
    nextTemplate = 'contact-sheet';
    nextBsp = undefined;
    nextOrientation = undefined;
    if (
      nextArch &&
      nextArch !== 'contact-film-strip' &&
      nextArch !== 'diptych-folio' &&
      nextArch !== 'silent-border'
    ) {
      nextArch = 'contact-film-strip';
    }
  }

  return {
    ...page,
    template: nextTemplate,
    images: [...kept],
    orientationVariant: nextOrientation,
    bspTopology: nextBsp,
    editorialArchitecture: nextArch,
    accentHexes: collectDistinctSwatches({ images: kept, accentHexes: [] }, 5),
  };
}

/**
 * Filters user-excluded images from a multi-image (2-3 or 4-6 contact-sheet) page for postcard export,
 * guaranteeing at least 1 image remains and automatically downgrading template & BSP topology so
 * layouts immediately re-compose cleanly with ZERO blank slots left behind.
 */
export function buildFilteredPostcardPage<
  T extends Pick<
    ZinePage,
    | 'template'
    | 'images'
    | 'orientationVariant'
    | 'plateLabel'
    | 'accentHexes'
    | 'bspTopology'
    | 'composition'
    | 'pageNumber'
    | 'editorialArchitecture'
  >,
>(page: T | null | undefined, excludedImageIds: ReadonlyArray<number>): T | null {
  if (!page) return null;
  if (excludedImageIds.length === 0 || page.images.length <= 1) {
    return page;
  }
  const excludedSet = new Set(excludedImageIds);
  const kept = page.images.filter((img) => !excludedSet.has(img.id));
  return buildEditedPostcardPage(page, kept.length > 0 ? kept : [page.images[0]]);
}

export function resolveEffectivePostcardArchitecture(
  styleSpec: Pick<ZinePostcardStyleSpec, 'architecture'>,
  page: Pick<ZinePage, 'images' | 'template'> &
    Partial<Pick<ZinePage, 'pageNumber' | 'editorialArchitecture'>>,
): ZinePostcardArchitecture {
  if (styleSpec.architecture !== 'current-spread') {
    // Gate Diptych Folio strictly to multi-image pages
    if (styleSpec.architecture === 'diptych-folio' && page.images.length < 2) {
      return 'gallery-plinth';
    }
    return styleSpec.architecture;
  }

  // Dedicated special templates in the Zine reader take precedence over stale editorialArchitecture
  // so cycling "换一换" onto detail-study / full-bleed-edge / cover / contact-sheet matches export 1:1.
  if (page.template === 'detail-study' && page.images.length === 1) {
    return 'gallery-plinth';
  }
  if (page.template === 'full-bleed-edge' && page.images.length === 1) {
    return 'silent-border';
  }
  if (page.template === 'contact-sheet' || page.images.length >= 4) {
    return 'contact-film-strip';
  }
  if (page.template === 'colophon-cover' && page.images.length === 1) {
    return 'gallery-magazine';
  }
  if (page.template === 'cover-centered' && page.images.length === 1) {
    return 'gallery-plinth';
  }

  if (page.editorialArchitecture && page.editorialArchitecture !== 'current-spread') {
    if (page.editorialArchitecture === 'diptych-folio' && page.images.length < 2) {
      return 'museum-exhibition-card';
    }
    return page.editorialArchitecture;
  }

  if (page.images.length >= 2) {
    return 'diptych-folio';
  }
  switch (page.template) {
    case 'cinematic-letterbox':
    case 'plinth-landscape':
      return 'cinema-letterbox';
    case 'margin-note-portrait':
    case 'asymmetric-solo-left':
    case 'asymmetric-solo-right':
    case 'asymmetric-editorial':
      return 'editorial-margin';
    case 'full-bleed-editorial':
      return 'silent-border';
    default:
      return resolveDefaultEditorialArchitectureForPage({
        images: page.images,
        pageNumber: page.pageNumber ?? 1,
        template: page.template,
        editorialArchitecture: page.editorialArchitecture,
      });
  }
}

// Pure-TS Latin title detector (matches typography.ts with zero RN imports)
const PURE_LATIN_LAYOUT_REGEX = /^[A-Za-z0-9\u00C0-\u024F\s\-–—_.,'’"():;\[\]!&?/+·•~#@]+$/;
const HAS_LATIN_LAYOUT_ALNUM = /[A-Za-z0-9\u00C0-\u024F]/;

export function isPureLatinLayoutText(text: string): boolean {
  const trimmed = String(text || '').trim();
  return Boolean(trimmed) && PURE_LATIN_LAYOUT_REGEX.test(trimmed) && HAS_LATIN_LAYOUT_ALNUM.test(trimmed);
}

/**
 * Mirrors typography.ts optical size bump for PlayfairDisplay_400Regular so layout width & collision
 * checks accurately budget the wider rendered Latin title glyphs (zero single-line overflow surprises).
 */
export function resolveOpticalLatinLayoutSize(baseFontSize: number): number {
  return baseFontSize <= 20 ? Number((baseFontSize + 1.5).toFixed(1)) : Math.round(baseFontSize + 2);
}

/**
 * Conservative cross-platform single-line text pixel width estimator (CJK + monospace/Latin + letterSpacing).
 * Accounts for PlayfairDisplay optical size compensation (+1.5/+2dp) and 1.14x serif width safety margin.
 */
export function estimatePostcardTextWidthPx(
  text: string,
  fontSize: number,
  letterSpacing = 0,
  tier: PostcardTextBlock['tier'] = 'meta',
): number {
  const lines = String(text || '').split(/\r?\n/);
  let maxLineW = 0;
  const isMono = tier !== 'title' && tier !== 'serifDisplay';
  const isLatinTitle = tier === 'title' && isPureLatinLayoutText(text);
  const effFontSize = isLatinTitle ? resolveOpticalLatinLayoutSize(fontSize) : fontSize;
  for (const line of lines) {
    let w = 0;
    for (let i = 0; i < line.length; i += 1) {
      const code = line.charCodeAt(i);
      const isWide = code > 0x2e7f; // CJK / full-width punctuation
      const glyphFactor = isWide ? 1.03 : isMono ? 0.62 : isLatinTitle ? 0.66 : 0.58;
      w += effFontSize * glyphFactor;
      if (i > 0) w += letterSpacing;
    }
    if (w > maxLineW) maxLineW = w;
  }
  return maxLineW * (isLatinTitle ? 1.1 : 1.06);
}

/**
 * True vertical line-height multiplier per typography tier (calibrated to Android PlayfairDisplay
 * hhea 1.333x and JetBrainsMono 1.32x metrics so descenders and numeral tails never clip).
 */
export function resolveSafeTierLineHeightRatio(tier: PostcardTextTier, text: string): number {
  if (tier === 'serifDisplay') return 1.34;
  if (tier === 'title') {
    return isPureLatinLayoutText(text) ? 1.30 : 1.28;
  }
  return 1.30; // eyebrow, meta, micro (JetBrainsMono / Roboto Mono)
}

function countWrappedLines(
  text: string,
  maxWidth: number,
  fontSize: number,
  letterSpacing: number,
  tier: PostcardTextTier,
): { lines: number; maxTokenWidth: number } {
  const hardLines = text.split('\n');
  let totalLines = 0;
  let maxTokenWidth = 0;

  for (const hardLine of hardLines) {
    const trimmed = hardLine.trim();
    if (!trimmed) {
      totalLines += 1;
      continue;
    }
    const tokens = trimmed.split(/\s+/).filter(Boolean);
    let currentLineW = 0;
    let lineCountForHard = 1;
    const spaceW = estimatePostcardTextWidthPx(' ', fontSize, 0, tier);

    for (let i = 0; i < tokens.length; i += 1) {
      const tokW = estimatePostcardTextWidthPx(tokens[i], fontSize, letterSpacing, tier);
      if (tokW > maxTokenWidth) maxTokenWidth = tokW;
      if (i === 0) {
        currentLineW = tokW;
      } else if (currentLineW + spaceW + tokW <= maxWidth) {
        currentLineW += spaceW + tokW;
      } else {
        lineCountForHard += 1;
        currentLineW = tokW;
      }
    }
    totalLines += lineCountForHard;
  }
  return { lines: Math.max(1, totalLines), maxTokenWidth };
}

/**
 * Global Layer-2 Smart Auto-Fit Pass (both single-line AND multi-line narrow-column blocks):
 * Guarantees printed metadata & editorial captions never clip, break mid-date, or spill into `...`:
 * 1. Tightens letterSpacing down to 35% if tight.
 * 2. Scales fontSize & lineHeight down smoothly to fit `tb.w` (including multi-line token-width & line-count checks).
 * 3. For system-generated multi-segment single-line metadata (`a · b · c`), drops trailing secondary segments
 *    gracefully rather than letting RN/PDF chop mid-word.
 */
export function fitPostcardTextBlocks(
  blocks: ReadonlyArray<PostcardTextBlock>,
  options?: { preserveTitleText?: boolean },
): PostcardTextBlock[] {
  return blocks.map((tb) => {
    if (!tb.text || tb.w <= 8) return tb;

    const safeRatio = resolveSafeTierLineHeightRatio(tb.tier, tb.text);

    // Multi-line auto-fit: ensure every unbroken token (e.g. `2026.05.06`, `25-26`) fits `tb.w`
    // AND total wrapped lines fit within `tb.maxLines` so PDF/RN never slices off the last digit.
    if (tb.maxLines > 1) {
      let nextFontSize = tb.fontSize;
      let nextLetterSpacing = tb.letterSpacing;
      let nextLineHeight = Math.max(tb.lineHeight, Math.ceil(nextFontSize * safeRatio));
      const initialMeasure = countWrappedLines(tb.text, tb.w, nextFontSize, nextLetterSpacing, tb.tier);
      if (initialMeasure.maxTokenWidth <= tb.w && initialMeasure.lines <= tb.maxLines) {
        return {
          ...tb,
          lineHeight: nextLineHeight,
          h: Math.max(tb.h, nextLineHeight * initialMeasure.lines),
        };
      }

      if (nextLetterSpacing > 0) {
        nextLetterSpacing = Number((nextLetterSpacing * 0.35).toFixed(2));
      }
      const minFont = tb.tier === 'title' ? Math.max(7.5, tb.fontSize * 0.72) : Math.max(5.5, tb.fontSize * 0.65);
      let measured = countWrappedLines(tb.text, tb.w, nextFontSize, nextLetterSpacing, tb.tier);
      let guard = 0;
      while ((measured.maxTokenWidth > tb.w || measured.lines > tb.maxLines) && nextFontSize > minFont && guard < 12) {
        guard += 1;
        const tokenScale = measured.maxTokenWidth > tb.w ? (tb.w / measured.maxTokenWidth) * 0.96 : 0.92;
        const stepRatio = Math.max(0.84, Math.min(0.94, tokenScale));
        nextFontSize = Number(Math.max(minFont, nextFontSize * stepRatio).toFixed(2));
        nextLetterSpacing = Number((nextLetterSpacing * stepRatio).toFixed(2));
        measured = countWrappedLines(tb.text, tb.w, nextFontSize, nextLetterSpacing, tb.tier);
      }
      nextLineHeight = Math.max(Math.ceil(nextFontSize * safeRatio), Math.round(tb.lineHeight * (nextFontSize / Math.max(1, tb.fontSize))));
      const effectiveLines = Math.min(tb.maxLines, Math.max(1, measured.lines));
      return {
        ...tb,
        fontSize: nextFontSize,
        lineHeight: nextLineHeight,
        letterSpacing: nextLetterSpacing,
        h: Math.max(tb.h, nextLineHeight * effectiveLines),
      };
    }

    const est = estimatePostcardTextWidthPx(tb.text, tb.fontSize, tb.letterSpacing, tb.tier);
    if (est <= tb.w) return tb;

    let nextLetterSpacing = tb.letterSpacing > 0 ? tb.letterSpacing * 0.35 : tb.letterSpacing;
    let nextFontSize = tb.fontSize;
    let nextLineHeight = tb.lineHeight;
    let nextText = tb.text;

    let currentEst = estimatePostcardTextWidthPx(nextText, nextFontSize, nextLetterSpacing, tb.tier);
    if (currentEst <= tb.w) {
      return { ...tb, letterSpacing: Number(nextLetterSpacing.toFixed(2)) };
    }

    const minRatio = tb.tier === 'title' ? 0.78 : 0.72;
    const neededRatio = tb.w / Math.max(1, currentEst);
    const appliedRatio = Math.max(minRatio, Math.min(1, neededRatio * 0.97));
    nextFontSize = Number(Math.max(5.5, tb.fontSize * appliedRatio).toFixed(2));
    nextLineHeight = Math.max(Math.ceil(nextFontSize * safeRatio), Math.round(tb.lineHeight * appliedRatio));
    nextLetterSpacing = Number((nextLetterSpacing * appliedRatio).toFixed(2));

    currentEst = estimatePostcardTextWidthPx(nextText, nextFontSize, nextLetterSpacing, tb.tier);
    if (currentEst <= tb.w) {
      return {
        ...tb,
        fontSize: nextFontSize,
        lineHeight: nextLineHeight,
        letterSpacing: nextLetterSpacing,
      };
    }

    const isProtectedTitle = tb.tier === 'title' && options?.preserveTitleText;
    if (!isProtectedTitle && /·|\//.test(nextText)) {
      const parts = nextText
        .split(/\s*[·/]\s*/)
        .map((p) => p.trim())
        .filter(Boolean);
      while (parts.length > 1) {
        parts.pop();
        const candidate = parts.join(' · ');
        const candEst = estimatePostcardTextWidthPx(
          candidate,
          nextFontSize,
          nextLetterSpacing,
          tb.tier,
        );
        nextText = candidate;
        if (candEst <= tb.w) break;
      }
      const finalEst = estimatePostcardTextWidthPx(nextText, nextFontSize, nextLetterSpacing, tb.tier);
      if (finalEst > tb.w && tb.tier !== 'title') {
        const extraRatio = Math.max(0.62, (tb.w / finalEst) * 0.96);
        nextFontSize = Number(Math.max(5, nextFontSize * extraRatio).toFixed(2));
        nextLineHeight = Math.max(Math.ceil(nextFontSize * safeRatio), Math.round(nextLineHeight * extraRatio));
      }
    }

    return {
      ...tb,
      text: nextText,
      fontSize: nextFontSize,
      lineHeight: nextLineHeight,
      letterSpacing: nextLetterSpacing,
    };
  });
}

function formatShortDateYY(isoDateLabel: string): string {
  const m = /^\d{2}(\d{2}\.\d{2}\.\d{2})$/.exec(isoDateLabel.trim());
  return m ? m[1] : isoDateLabel;
}

function rectOverlapsWithPad(a: PostcardRect, b: PostcardRect, pad = 0): boolean {
  return (
    a.x < b.x + b.w + pad - 0.5 &&
    a.x + a.w + pad > b.x + 0.5 &&
    a.y < b.y + b.h + pad - 0.5 &&
    a.y + a.h + pad > b.y + 0.5
  );
}

function getTextPriorityRank(tier: PostcardTextTier): number {
  if (tier === 'title') return 5;
  if (tier === 'serifDisplay') return 4;
  if (tier === 'meta') return 3;
  if (tier === 'eyebrow') return 2;
  return 1; // 'micro'
}

/**
 * Global Layer-3 Pixel AABB Collision Guard:
 * Runs after `fitPostcardTextBlocks` across ALL 22 postcard/spread architectures and craft borders so:
 * 1. `textBlocks` NEVER overlap artwork `slots` or each other (respecting Latin optical lineHeight).
 * 2. `swatchStrip` NEVER overlaps any `textBlock` or `slot` (nudges cleanly in open margin or hides gracefully).
 */
/**
 * Global Layer-3 Smart Anti-Collision & Auto-Scaling Guard:
 * Runs after `fitPostcardTextBlocks` across ALL 22 postcard/spread architectures and craft borders so:
 * 1. Every `textBlock` uses true Android/PDF font metrics (`serifDisplay >= 1.34x`, `mono >= 1.30x`),
 *    eliminating bottom clipping on Playfair numerals (`25`) and JetBrainsMono banners (`MUSEUM CATALOGUE`).
 * 2. `onBand` text blocks are auto-fitted and mathematically vertically centered inside their banner band.
 * 3. `textBlocks` NEVER collide with horizontal divider lines (`chromeElements` lines/rules), artwork `slots`,
 *    or each other — resolving tight gaps via directional nudge + proportional font auto-shrink before dropping.
 * 4. `swatchStrip` NEVER overlaps any `textBlock` or `slot`.
 */
export function resolvePostcardCollisionGuard(
  geometry: PostcardLayoutGeometry,
): PostcardLayoutGeometry {
  const { cardWidth, cardHeight, outerMarginBottom, outerMarginTop, slots, chromeElements } = geometry;
  const minY = Math.max(2, outerMarginTop);
  const maxY = Math.max(minY + 12, cardHeight - Math.max(2, outerMarginBottom));

  const bands = chromeElements.filter((el) => el.kind === 'band' && el.h >= 12);
  const horizontalRules = chromeElements.filter(
    (el) => (el.kind === 'line' || el.kind === 'spine-seam') && el.w > el.h * 3 && el.h <= 4,
  );

  // Step 1: Enforce true vertical font-metric heights & band-centered auto-fit for every block
  const normalizedBlocks: PostcardTextBlock[] = geometry.textBlocks.map((tb) => {
    const isLatinTitle = tb.tier === 'title' && isPureLatinLayoutText(tb.text);
    const effSize = isLatinTitle ? resolveOpticalLatinLayoutSize(tb.fontSize) : tb.fontSize;
    const safeRatio = resolveSafeTierLineHeightRatio(tb.tier, tb.text);
    let nextFontSize = tb.fontSize;
    let nextLineHeight = Math.max(tb.lineHeight, Math.ceil(effSize * safeRatio));
    const lineCount =
      tb.maxLines <= 1
        ? 1
        : Math.min(tb.maxLines, countWrappedLines(tb.text, tb.w, tb.fontSize, tb.letterSpacing, tb.tier).lines);
    let nextH = tb.maxLines <= 1 ? Math.max(tb.h, nextLineHeight) : Math.max(tb.h, nextLineHeight * lineCount);
    let nextY = tb.y;

    // Band-hosted text (e.g. MOMA dark banner): auto-shrink if taller than band and vertically center
    if (tb.colorRole === 'onBand') {
      const hostBand = bands.find(
        (b) => tb.x + tb.w > b.x && tb.x < b.x + b.w && tb.y + tb.h > b.y - 4 && tb.y < b.y + b.h + 4,
      );
      if (hostBand) {
        const maxInsideH = Math.max(8, hostBand.h - 4);
        if (nextH > maxInsideH) {
          const shrink = Math.max(0.7, maxInsideH / Math.max(1, nextH));
          nextFontSize = Number(Math.max(5.5, tb.fontSize * shrink).toFixed(2));
          nextLineHeight = Math.min(maxInsideH, Math.ceil(nextFontSize * safeRatio));
          nextH = Math.min(maxInsideH, nextLineHeight);
        }
        nextY = Math.round(hostBand.y + (hostBand.h - nextH) * 0.5);
      }
    }

    return {
      ...tb,
      fontSize: nextFontSize,
      lineHeight: nextLineHeight,
      h: nextH,
      y: nextY,
    };
  });

  // Sort processing priority (higher-rank blocks anchor first; lower-rank blocks yield on conflict)
  const indexed = normalizedBlocks.map((block, originalIndex) => ({
    block,
    originalIndex,
    rank: getTextPriorityRank(block.tier),
  }));
  indexed.sort((a, b) => b.rank - a.rank || a.originalIndex - b.originalIndex);

  const accepted: Array<{ block: PostcardTextBlock; originalIndex: number }> = [];
  const collidesWithAnySlot = (r: PostcardRect) =>
    slots.some((s) => rectOverlapsWithPad(r, s, 1.5));
  const collidesWithAccepted = (r: PostcardRect) =>
    accepted.some((item) => rectOverlapsWithPad(r, item.block, 1.5));
  const collidesWithHorizontalRule = (r: PostcardRect, colorRole: PostcardColorRole) => {
    if (colorRole === 'onBand') return false;
    return horizontalRules.some((rule) => {
      // Only treat as collision if horizontally overlapping the rule span
      const horizOverlap = r.x < rule.x + rule.w - 1 && r.x + r.w > rule.x + 1;
      if (!horizOverlap) return false;
      return r.y < rule.y + rule.h + 1.5 && r.y + r.h > rule.y - 1.5;
    });
  };
  const hasAnyConflict = (r: PostcardRect, colorRole: PostcardColorRole) =>
    collidesWithAnySlot(r) || collidesWithAccepted(r) || collidesWithHorizontalRule(r, colorRole);

  const buildScaledBlock = (tb: PostcardTextBlock, scaleRatio: number): PostcardTextBlock => {
    const nextFontSize = Number(Math.max(5.5, tb.fontSize * scaleRatio).toFixed(2));
    const safeRatio = resolveSafeTierLineHeightRatio(tb.tier, tb.text);
    const nextLineHeight = Math.max(Math.ceil(nextFontSize * safeRatio), Math.round(tb.lineHeight * scaleRatio));
    const lines =
      tb.maxLines <= 1
        ? 1
        : Math.min(tb.maxLines, countWrappedLines(tb.text, tb.w, nextFontSize, tb.letterSpacing * scaleRatio, tb.tier).lines);
    return {
      ...tb,
      fontSize: nextFontSize,
      lineHeight: nextLineHeight,
      letterSpacing: Number((tb.letterSpacing * scaleRatio).toFixed(2)),
      h: nextLineHeight * lines,
    };
  };

  for (const entry of indexed) {
    const cand = { ...entry.block };
    if (!hasAnyConflict(cand, cand.colorRole)) {
      accepted.push({ block: cand, originalIndex: entry.originalIndex });
      continue;
    }

    // Attempt 1: Deterministic nudge around overlapping blocks, slots, and horizontal divider rules
    const tryResolveWithNudge = (probe: PostcardTextBlock): PostcardTextBlock | null => {
      const stepCandidates: number[] = [];
      for (const blocker of [...accepted.map((a) => a.block), ...slots]) {
        if (rectOverlapsWithPad(probe, blocker, 1.5)) {
          stepCandidates.push(Math.ceil(blocker.y + blocker.h + 2));
          stepCandidates.push(Math.floor(blocker.y - probe.h - 2));
        }
      }
      if (probe.colorRole !== 'onBand') {
        for (const rule of horizontalRules) {
          const horizOverlap = probe.x < rule.x + rule.w - 1 && probe.x + probe.w > rule.x + 1;
          if (horizOverlap && probe.y < rule.y + rule.h + 1.5 && probe.y + probe.h > rule.y - 1.5) {
            const centerAboveRule = probe.y + probe.h * 0.5 <= rule.y;
            if (centerAboveRule) {
              stepCandidates.push(Math.floor(rule.y - probe.h - 2.5));
              stepCandidates.push(Math.ceil(rule.y + rule.h + 2.5));
            } else {
              stepCandidates.push(Math.ceil(rule.y + rule.h + 2.5));
              stepCandidates.push(Math.floor(rule.y - probe.h - 2.5));
            }
          }
        }
      }
      const hostBand =
        probe.colorRole === 'onBand'
          ? bands.find(
              (b) =>
                probe.x + probe.w > b.x &&
                probe.x < b.x + b.w &&
                probe.y + probe.h > b.y - 4 &&
                probe.y < b.y + b.h + 4,
            )
          : undefined;
      const bandMinY = hostBand ? hostBand.y : minY - 2;
      const bandMaxY = hostBand ? hostBand.y + hostBand.h : maxY + 4;
      for (const tryY of stepCandidates) {
        if (tryY < bandMinY || tryY + probe.h > bandMaxY) continue;
        const moved: PostcardTextBlock = { ...probe, y: tryY };
        if (!hasAnyConflict(moved, moved.colorRole)) {
          return moved;
        }
      }
      return null;
    };

    let resolved = tryResolveWithNudge(cand);

    // Attempt 2: Progressive proportional auto-shrink (0.90x -> 0.82x -> 0.74x) + nudge
    if (!resolved) {
      for (const factor of [0.9, 0.82, 0.74]) {
        const shrunk = buildScaledBlock(cand, factor);
        if (!hasAnyConflict(shrunk, shrunk.colorRole)) {
          resolved = shrunk;
          break;
        }
        const nudgedShrunk = tryResolveWithNudge(shrunk);
        if (nudgedShrunk) {
          resolved = nudgedShrunk;
          break;
        }
      }
    }

    if (resolved) {
      accepted.push({ block: resolved, originalIndex: entry.originalIndex });
    } else if (entry.rank >= 4) {
      // Primary title / serifDisplay: try gentler slot-only fallback (allowing tight rule proximity if space is microscopic)
      const shrunkPrimary = buildScaledBlock(cand, 0.84);
      const fallbackPos =
        !collidesWithAnySlot(shrunkPrimary) && !collidesWithAccepted(shrunkPrimary)
          ? shrunkPrimary
          : cand;
      accepted.push({ block: fallbackPos, originalIndex: entry.originalIndex });
    }
    // Lower-priority micro/meta/eyebrow that cannot clear a collision is dropped cleanly rather than overlapping
  }

  accepted.sort((a, b) => a.originalIndex - b.originalIndex);
  const finalBlocks = accepted.map((a) => a.block);

  // Guard swatchStrip against ALL surviving textBlocks & slots
  let finalSwatch = { ...geometry.swatchStrip };
  if (finalSwatch.visible && finalSwatch.items.length > 0) {
    const swatchRect: PostcardRect = {
      x: finalSwatch.x,
      y: finalSwatch.y,
      w: finalSwatch.w,
      h: Math.max(finalSwatch.h, finalSwatch.dotSize),
    };
    const swatchBlocked = (r: PostcardRect) =>
      slots.some((s) => rectOverlapsWithPad(r, s, 2)) ||
      finalBlocks.some((tb) => rectOverlapsWithPad(r, tb, 2));

    if (swatchBlocked(swatchRect)) {
      let movedY: number | null = null;
      const blockers = [
        ...finalBlocks.filter((tb) => rectOverlapsWithPad(swatchRect, tb, 2)),
        ...slots.filter((s) => rectOverlapsWithPad(swatchRect, s, 2)),
      ];
      const yTries: number[] = [];
      for (const b of blockers) {
        yTries.push(Math.ceil(b.y + b.h + 3));
        yTries.push(Math.floor(b.y - swatchRect.h - 3));
      }
      for (const tryY of yTries) {
        if (tryY < minY || tryY + swatchRect.h > cardHeight - 2) continue;
        const candidateRect = { ...swatchRect, y: tryY };
        if (!swatchBlocked(candidateRect)) {
          movedY = tryY;
          break;
        }
      }
      if (movedY !== null) {
        finalSwatch = { ...finalSwatch, y: movedY };
      } else {
        finalSwatch = { ...finalSwatch, visible: false };
      }
    }
  }

  // Clamp all text horizontal bounds cleanly inside cardWidth
  const clampedBlocks = finalBlocks.map((tb) => ({
    ...tb,
    x: Math.max(0, tb.x),
    w: Math.max(8, Math.min(tb.w, cardWidth - Math.max(0, tb.x))),
  }));

  return {
    ...geometry,
    textBlocks: clampedBlocks,
    swatchStrip: finalSwatch,
  };
}

/**
 * Computes normalized pixel geometry shared identically by:
 * - Zine full-screen spread reader (`mode: 'spread'`)
 * - RN postcard export live preview (`mode: 'postcard'`)
 * - Offscreen Canvas / native view-shot PNG export (`mode: 'postcard'`)
 */
export function computePostcardLayout(input: PostcardLayoutInput): PostcardLayoutGeometry {
  const raw = computePostcardLayoutRaw(input);
  const preserveTitleText = input.textOverrides?.title !== undefined;
  const fitted: PostcardLayoutGeometry = {
    ...raw,
    textBlocks: fitPostcardTextBlocks(raw.textBlocks, { preserveTitleText }),
  };
  return resolvePostcardCollisionGuard(fitted);
}

function computePostcardLayoutRaw(input: PostcardLayoutInput): PostcardLayoutGeometry {
  const {
    page,
    styleSpec,
    ipName,
    showPlateCode: rawShowPlateCode,
    cardWidth,
    cardHeight,
    mode = 'postcard',
    textOverrides,
    topSafeInsetRatio = 0,
    craftBorder = null,
  } = input;
  const W = Math.max(60, cardWidth);
  const H = Math.max(60, cardHeight);
  const isLandscapeCard = W > H * 1.08;
  // Balanced scale for portrait (280x373 ref), landscape 3:2 (373x248 ref), and mini blueprint cards
  const scale = isLandscapeCard
    ? Math.min(W / 373, H / 248)
    : Math.min(W / 280, H / 373);

  const architecture = resolveEffectivePostcardArchitecture(styleSpec, page);
  const images = page.images;
  const primary = images[0];
  // Never print meaningless numeric/camera filenames (e.g. 1000490478); fall back gracefully to collection name
  const curatedArtworkTitle = primary ? resolveDisplayTitle(primary) : '';
  const defaultTitle = curatedArtworkTitle || ipName;
  const title =
    textOverrides?.title !== undefined ? textOverrides.title.trim() : defaultTitle;
  const rawDateLabel = formatDateStamp(primary?.createdAt);
  const dateLabel =
    textOverrides?.subtitle !== undefined ? textOverrides.subtitle.trim() : rawDateLabel;
  const hasCustomSubtitle = textOverrides?.subtitle !== undefined;
  const aspectText = primary ? formatAspectLabel(primary) : 'ARCHIVE';
  const pagePlateLabel =
    textOverrides?.plateLabel !== undefined ? textOverrides.plateLabel.trim() : page.plateLabel;
  const showPlateCode = rawShowPlateCode && pagePlateLabel.length > 0;
  const effectiveShowPlateCode = showPlateCode;
  const swatches = collectDistinctSwatches(page, 5);

  // Wide-pair anti-postage-stamp rule: ONLY use side-by-side h-2 when average aspect ratio <= 1.15 (portraits/squares).
  // Wide landscapes (e.g. twin 16:9) automatically stack vertically / offset wide so each image stays bold & crisp!
  const avgPairRatio =
    images.length === 2
      ? (resolveSafeAspectRatio(images[0].width, images[0].height) +
          resolveSafeAspectRatio(images[1].width, images[1].height)) *
        0.5
      : 1;
  const allowHorizontalPair = images.length === 2 && avgPairRatio <= 1.15;

  const isSpread = mode === 'spread';
  const minOuterMargin = isSpread
    ? Math.round(W * 0.055)
    : Math.round(Math.min(W, H) * 0.088); // Always >= 8% short edge in postcard mode
  const baseVerticalMargin = isSpread ? Math.round(H * 0.024) : minOuterMargin;
  const topSafePx =
    topSafeInsetRatio > 0 ? Math.round(H * Math.max(0, Math.min(0.32, topSafeInsetRatio))) : 0;
  const minVerticalMargin = baseVerticalMargin;
  const minVerticalTop = Math.max(baseVerticalMargin, topSafePx);
  const gutter = Math.max(Math.round(14 * scale), Math.round(Math.min(W, H) * 0.044)); // Always >= 14dp on phone, >= 55px on canvas
  const gapPx = Math.max(Math.round(6 * scale), 6);

  // Reserved plate-code vertical space when hidden -> split 45% top / 55% bottom
  const plateReserveH = Math.round(16 * scale);
  const hiddenPlateTopBoost = effectiveShowPlateCode ? 0 : Math.round(plateReserveH * 0.45);
  const hiddenPlateBottomBoost = effectiveShowPlateCode ? 0 : plateReserveH - hiddenPlateTopBoost;

  const chromeElements: PostcardChromeElement[] = [];
  const rawTextBlocks: PostcardTextBlock[] = [];
  // Wrapper so custom empty text overrides (`''`) cleanly vanish without leaving empty ghost boxes
  const textBlocks = {
    push(block: PostcardTextBlock) {
      if (block.text.trim().length > 0) {
        rawTextBlocks.push(block);
      }
    },
  };
  const resolvedMetaLine = hasCustomSubtitle
    ? dateLabel
    : curatedArtworkTitle
      ? `${ipName} · ${aspectText} · ${dateLabel}`
      : `${aspectText} · ${dateLabel}`;
  const resolvedDateSpecLine = hasCustomSubtitle ? dateLabel : `${aspectText} · ${dateLabel}`;

  // =========================================================================
  // CRAFT BORDER LAYOUT ENGINE (WP1/WP2): honors `craftBorder.contentSafeInsets`
  // and `ticketSplit` (72% main artwork zone + 28% museum stub metadata zone)
  // =========================================================================
  if (craftBorder) {
    const safe = craftBorder.contentSafeInsets;
    const monoSz = Math.round(8.2 * scale);
    const titleSz = Math.round(12.2 * scale);
    const dotSize = Math.max(4, Math.round(5.2 * scale));

    // Dedicated Ticket Stub 72 / 28 layout (horizontal on 3:2, vertical on 3:4 & 9:16)
    if (craftBorder.ticketSplit) {
      const split = craftBorder.ticketSplit;
      const tearPad = Math.max(10, Math.round(split.notchRadius + 6 * scale));

      if (split.axis === 'vertical') {
        // Horizontal 3:2 Ticket Stub: Left 72% art + Right 28% archival stub
        const artX = safe.left;
        const artY = safe.top;
        const artW = Math.max(40, split.splitCoord - tearPad - artX);
        const artH = Math.max(40, H - safe.top - safe.bottom);
        const preferredTopo: BspTopologyId | undefined =
          images.length === 2 ? (avgPairRatio <= 1.25 ? 'h-2' : 'v-2') : page.bspTopology;
        const { slots, artBounds } = resolveArtBspSlots(
          images,
          { x: artX, y: artY, w: artW, h: artH },
          gapPx,
          preferredTopo,
          true,
        );

        const stubX = split.splitCoord + tearPad;
        const stubW = Math.max(36, W - safe.right - stubX);
        const stubTop = safe.top + Math.round(2 * scale);
        const stubBottom = H - safe.bottom - Math.round(2 * scale);

        if (showPlateCode) {
          textBlocks.push({
            id: 'eyebrow',
            text: pagePlateLabel,
            x: stubX,
            y: stubTop,
            w: stubW,
            h: Math.round(monoSz * 1.4),
            fontSize: monoSz,
            lineHeight: Math.round(monoSz * 1.25),
            letterSpacing: 0.7 * scale,
            tier: 'eyebrow',
            align: 'left',
            colorRole: 'muted',
            maxLines: 1,
          });
        }
        const titleY = stubTop + (showPlateCode ? Math.round(monoSz * 2.1) : 0);
        textBlocks.push({
          id: 'title',
          text: title,
          x: stubX,
          y: titleY,
          w: stubW,
          h: Math.round(titleSz * 2.6),
          fontSize: titleSz,
          lineHeight: Math.round(titleSz * 1.25),
          letterSpacing: 0,
          tier: 'title',
          align: 'left',
          colorRole: 'primary',
          maxLines: 2,
        });
        const swatchY = stubBottom - dotSize;
        const metaH = Math.round(monoSz * 1.4);
        const preferredMetaY = swatchY - metaH - Math.round(4 * scale);
        const minMetaY = titleY + Math.round(titleSz * 2.65);
        if (preferredMetaY >= minMetaY) {
          textBlocks.push({
            id: 'meta',
            text: hasCustomSubtitle ? dateLabel : `${aspectText} · ${formatShortDateYY(dateLabel)}`,
            x: stubX,
            y: preferredMetaY,
            w: stubW,
            h: metaH,
            fontSize: monoSz,
            lineHeight: Math.round(monoSz * 1.25),
            letterSpacing: 0.4 * scale,
            tier: 'meta',
            align: 'left',
            colorRole: 'secondary',
            maxLines: 1,
          });
        }

        const swatchStrip: PostcardSwatchStrip = {
          visible: swatches.length > 0 && swatchY >= titleY + Math.round(titleSz * 2.65),
          items: swatches.slice(0, 4),
          x: stubX,
          y: swatchY,
          w: stubW,
          h: dotSize,
          shape: 'bar',
          dotSize,
          gap: Math.round(3.5 * scale),
          align: 'left',
        };

        return {
          architecture,
          cardWidth: W,
          cardHeight: H,
          outerMarginX: safe.left,
          outerMarginTop: safe.top,
          outerMarginBottom: safe.bottom,
          opticalTopRatio: 0.45,
          opticalBottomRatio: 0.55,
          hiddenPlateTopBoost: 0,
          hiddenPlateBottomBoost: 0,
          artBounds,
          slots,
          chromeElements,
          textBlocks: rawTextBlocks,
          swatchStrip,
        };
      }

      // Vertical 3:4 / 9:16 Ticket Stub: Top 72% art + Bottom 28% exhibition stub
      const artX = safe.left;
      const artY = safe.top;
      const artW = Math.max(40, W - safe.left - safe.right);
      const artH = Math.max(40, split.splitCoord - tearPad - artY);
      const preferredTopo: BspTopologyId | undefined =
        images.length === 2 ? (allowHorizontalPair ? 'h-2' : 'v-2') : page.bspTopology;
      const { slots, artBounds } = resolveArtBspSlots(
        images,
        { x: artX, y: artY, w: artW, h: artH },
        gapPx,
        preferredTopo,
        true,
      );

      const stubTop = split.splitCoord + tearPad;
      const stubH = Math.max(36, H - safe.bottom - stubTop);
      const stubW = Math.max(40, W - safe.left - safe.right);
      const leftW = Math.round(stubW * 0.62);
      const rightX = safe.left + leftW + Math.round(8 * scale);
      const rightW = Math.max(32, stubW - leftW - Math.round(8 * scale));

      let curY = stubTop + Math.max(0, Math.round((stubH - (titleSz * 1.5 + monoSz * 3.2)) * 0.35));
      if (showPlateCode) {
        textBlocks.push({
          id: 'eyebrow',
          text: pagePlateLabel,
          x: safe.left,
          y: curY,
          w: leftW,
          h: Math.round(monoSz * 1.35),
          fontSize: monoSz,
          lineHeight: Math.round(monoSz * 1.2),
          letterSpacing: 0.8 * scale,
          tier: 'eyebrow',
          align: 'left',
          colorRole: 'muted',
          maxLines: 1,
        });
        curY += Math.round(monoSz * 1.6);
      }
      textBlocks.push({
        id: 'title',
        text: title,
        x: safe.left,
        y: curY,
        w: leftW,
        h: Math.round(titleSz * 1.45),
        fontSize: titleSz,
        lineHeight: Math.round(titleSz * 1.25),
        letterSpacing: 0,
        tier: 'title',
        align: 'left',
        colorRole: 'primary',
        maxLines: 1,
      });
      textBlocks.push({
        id: 'meta',
        text: hasCustomSubtitle ? dateLabel : `${aspectText} · ${dateLabel}`,
        x: safe.left,
        y: curY + Math.round(titleSz * 1.45),
        w: leftW,
        h: Math.round(monoSz * 1.35),
        fontSize: monoSz,
        lineHeight: Math.round(monoSz * 1.2),
        letterSpacing: 0.45 * scale,
        tier: 'meta',
        align: 'left',
        colorRole: 'secondary',
        maxLines: 1,
      });

      textBlocks.push({
        id: 'stub-right-code',
        text: images.length > 1 ? `0${images.length}P · ADMIT` : 'ADMIT ONE',
        x: rightX,
        y: stubTop + Math.round(2 * scale),
        w: rightW,
        h: Math.round(monoSz * 1.35),
        fontSize: monoSz,
        lineHeight: Math.round(monoSz * 1.2),
        letterSpacing: 0.8 * scale,
        tier: 'micro',
        align: 'right',
        colorRole: 'muted',
        maxLines: 1,
      });

      const swatchStrip: PostcardSwatchStrip = {
        visible: swatches.length > 0,
        items: swatches.slice(0, 5),
        x: rightX,
        y: curY + Math.round(titleSz * 1.45),
        w: rightW,
        h: dotSize,
        shape: 'dot',
        dotSize,
        gap: Math.round(4 * scale),
        align: 'right',
      };

      return {
        architecture,
        cardWidth: W,
        cardHeight: H,
        outerMarginX: safe.left,
        outerMarginTop: safe.top,
        outerMarginBottom: safe.bottom,
        opticalTopRatio: 0.45,
        opticalBottomRatio: 0.55,
        hiddenPlateTopBoost: 0,
        hiddenPlateBottomBoost: 0,
        artBounds,
        slots,
        chromeElements,
        textBlocks: rawTextBlocks,
        swatchStrip,
      };
    }

    // General Safe-Inset Craft Composition (postage-stamp / airmail-editorial / film-strip-35mm / deckle-edge)
    const innerW = Math.max(40, W - safe.left - safe.right);
    const innerH = Math.max(40, H - safe.top - safe.bottom);
    const primaryRatio = primary ? resolveSafeAspectRatio(primary.width, primary.height) : 1;

    if (isLandscapeCard && !(images.length === 1 && primaryRatio >= 1.55)) {
      const colGap = Math.max(10, Math.round(12 * scale));
      const plinthW = Math.max(48, Math.round(innerW * 0.29));
      const artW = Math.max(40, innerW - plinthW - colGap);
      const preferredTopo: BspTopologyId | undefined =
        images.length === 2 ? (avgPairRatio <= 1.28 ? 'h-2' : 'v-2') : page.bspTopology;
      const { slots, artBounds } = resolveArtBspSlots(
        images,
        { x: safe.left, y: safe.top, w: artW, h: innerH },
        gapPx,
        preferredTopo,
        true,
      );

      const railX = safe.left + artW + Math.round(colGap * 0.45);
      chromeElements.push({
        kind: 'line',
        x: railX,
        y: safe.top,
        w: Math.max(1, Math.round(0.75 * scale)),
        h: innerH,
        colorRole: 'border',
      });

      const tx = safe.left + artW + colGap;
      let ty = safe.top + Math.round(2 * scale);
      if (showPlateCode) {
        textBlocks.push({
          id: 'eyebrow',
          text: pagePlateLabel,
          x: tx,
          y: ty,
          w: plinthW,
          h: Math.round(monoSz * 1.4),
          fontSize: monoSz,
          lineHeight: Math.round(monoSz * 1.25),
          letterSpacing: 0.75 * scale,
          tier: 'eyebrow',
          align: 'left',
          colorRole: 'muted',
          maxLines: 1,
        });
        ty += Math.round(monoSz * 2);
      }
      textBlocks.push({
        id: 'title',
        text: title,
        x: tx,
        y: ty,
        w: plinthW,
        h: Math.round(titleSz * 2.6),
        fontSize: titleSz,
        lineHeight: Math.round(titleSz * 1.25),
        letterSpacing: 0,
        tier: 'title',
        align: 'left',
        colorRole: 'primary',
        maxLines: 2,
      });
      const craftMetaY = Math.max(
        ty + Math.round(titleSz * 2.65),
        safe.top + innerH - Math.round(monoSz * 2.2) - dotSize,
      );
      textBlocks.push({
        id: 'meta',
        text: hasCustomSubtitle ? dateLabel : `${aspectText} · ${formatShortDateYY(dateLabel)}`,
        x: tx,
        y: Math.min(safe.top + innerH - dotSize - Math.round(monoSz * 1.4), craftMetaY),
        w: plinthW,
        h: Math.round(monoSz * 1.35),
        fontSize: monoSz,
        lineHeight: Math.round(monoSz * 1.2),
        letterSpacing: 0.4 * scale,
        tier: 'meta',
        align: 'left',
        colorRole: 'secondary',
        maxLines: 1,
      });
      const swatchStrip: PostcardSwatchStrip = {
        visible: swatches.length > 0,
        items: swatches.slice(0, 4),
        x: tx,
        y: safe.top + innerH - dotSize,
        w: plinthW,
        h: dotSize,
        shape: 'bar',
        dotSize,
        gap: Math.round(3.5 * scale),
        align: 'left',
      };

      return {
        architecture,
        cardWidth: W,
        cardHeight: H,
        outerMarginX: safe.left,
        outerMarginTop: safe.top,
        outerMarginBottom: safe.bottom,
        opticalTopRatio: 0.45,
        opticalBottomRatio: 0.55,
        hiddenPlateTopBoost: 0,
        hiddenPlateBottomBoost: 0,
        artBounds,
        slots,
        chromeElements,
        textBlocks: rawTextBlocks,
        swatchStrip,
      };
    }

    // Portrait / Square / Panoramic-Horizontal Craft Composition
    const captionH = Math.round(
      (showPlateCode ? monoSz * 1.5 : 0) +
        titleSz * 1.45 +
        monoSz * 1.55 +
        (swatches.length > 0 ? dotSize + 8 * scale : 0),
    );
    const captionGap = Math.max(8, Math.round(10 * scale));
    const artZoneH = Math.max(44, innerH - captionH - captionGap);
    const preferredTopo: BspTopologyId | undefined =
      images.length === 2
        ? isLandscapeCard
          ? 'h-2'
          : allowHorizontalPair
            ? 'h-2'
            : 'v-2'
        : page.bspTopology;
    const { slots, artBounds } = resolveArtBspSlots(
      images,
      { x: safe.left, y: safe.top, w: innerW, h: artZoneH },
      gapPx,
      preferredTopo,
      true,
    );

    const footTop = safe.top + artZoneH + captionGap;
    let ty = footTop;
    if (showPlateCode) {
      textBlocks.push({
        id: 'eyebrow',
        text: pagePlateLabel,
        x: safe.left,
        y: ty,
        w: innerW,
        h: Math.round(monoSz * 1.35),
        fontSize: monoSz,
        lineHeight: Math.round(monoSz * 1.2),
        letterSpacing: 0.9 * scale,
        tier: 'eyebrow',
        align: 'center',
        colorRole: 'muted',
        maxLines: 1,
      });
      ty += Math.round(monoSz * 1.5);
    }
    textBlocks.push({
      id: 'title',
      text: title,
      x: safe.left,
      y: ty,
      w: innerW,
      h: Math.round(titleSz * 1.4),
      fontSize: titleSz,
      lineHeight: Math.round(titleSz * 1.25),
      letterSpacing: 0,
      tier: 'title',
      align: 'center',
      colorRole: 'primary',
      maxLines: 1,
    });
    ty += Math.round(titleSz * 1.42);
    textBlocks.push({
      id: 'meta',
      text: resolvedMetaLine,
      x: safe.left,
      y: ty,
      w: innerW,
      h: Math.round(monoSz * 1.35),
      fontSize: monoSz,
      lineHeight: Math.round(monoSz * 1.2),
      letterSpacing: 0.45 * scale,
      tier: 'meta',
      align: 'center',
      colorRole: 'secondary',
      maxLines: 1,
    });
    ty += Math.round(monoSz * 1.55);

    const maxSwatchY = H - safe.bottom - dotSize;
    const swatchStrip: PostcardSwatchStrip = {
      visible: swatches.length > 0 && ty <= maxSwatchY,
      items: swatches,
      x: safe.left,
      y: ty,
      w: innerW,
      h: dotSize,
      shape: 'dot',
      dotSize,
      gap: Math.round(5 * scale),
      align: 'center',
    };

    return {
      architecture,
      cardWidth: W,
      cardHeight: H,
      outerMarginX: safe.left,
      outerMarginTop: safe.top,
      outerMarginBottom: safe.bottom,
      opticalTopRatio: 0.44,
      opticalBottomRatio: 0.56,
      hiddenPlateTopBoost: 0,
      hiddenPlateBottomBoost: 0,
      artBounds,
      slots,
      chromeElements,
      textBlocks: rawTextBlocks,
      swatchStrip,
    };
  }

  // =========================================================================
  // TRUE 3:2 LANDSCAPE STRUCTURAL TRANSFORMATION + 2 LANDSCAPE-FIRST ARCHITECTURES
  // Never compress portrait templates onto a horizontal sheet!
  // =========================================================================
  const hasNativeResponsiveLayout =
    architecture === 'folio-monogram' ||
    architecture === 'archival-index-plate' ||
    architecture === 'editorial-letterpress';

  if (
    (!hasNativeResponsiveLayout && isLandscapeCard) ||
    architecture === 'leica-folio' ||
    architecture === 'exhibition-placard'
  ) {
    const outerX = minOuterMargin;
    const outerTop = minVerticalTop + hiddenPlateTopBoost;
    const outerBottom = minVerticalMargin + hiddenPlateBottomBoost;
    const contentW = Math.max(80, W - outerX * 2);
    const contentH = Math.max(80, H - outerTop - outerBottom);
    const monoSz = Math.round(8.2 * scale);
    const titleSz = Math.round(12.5 * scale);
    const serifSz = Math.round(30 * scale);
    const dotSize = Math.max(4, Math.round(5.2 * scale));
    const pageNumStr = String(page.pageNumber ?? 1).padStart(2, '0');
    const primaryRatio = primary ? resolveSafeAspectRatio(primary.width, primary.height) : 1;

    // 1) Native Landscape Signature #1: Leica Monograph Folio
    if (architecture === 'leica-folio') {
      const colGap = Math.max(10, Math.round(12 * scale));
      const rightW = Math.max(58, Math.round(contentW * (isLandscapeCard ? 0.23 : 0.24)));
      const artW = Math.max(60, contentW - rightW - colGap);
      const preferredTopo: BspTopologyId | undefined =
        images.length === 2
          ? isLandscapeCard && avgPairRatio <= 1.35
            ? 'h-2'
            : 'v-2'
          : page.bspTopology;
      const { slots, artBounds } = resolveArtBspSlots(
        images,
        { x: outerX, y: outerTop, w: artW, h: contentH },
        gapPx,
        preferredTopo,
        true,
      );

      const railX = outerX + artW + Math.round(colGap * 0.45);
      chromeElements.push({
        kind: 'line',
        x: railX,
        y: outerTop,
        w: Math.max(1, Math.round(0.75 * scale)),
        h: contentH,
        colorRole: 'border',
      });

      const rx = outerX + artW + colGap;
      textBlocks.push({
        id: 'leica-ordinal',
        text: pageNumStr,
        x: rx,
        y: outerTop - Math.round(4 * scale),
        w: rightW,
        h: Math.round(serifSz * 1.15),
        fontSize: serifSz,
        lineHeight: Math.round(serifSz * 1.05),
        letterSpacing: -0.5 * scale,
        tier: 'serifDisplay',
        align: 'left',
        colorRole: 'primary',
        maxLines: 1,
      });

      let curY = outerTop + Math.round(serifSz * 1.25);
      if (showPlateCode) {
        textBlocks.push({
          id: 'eyebrow',
          text: pagePlateLabel,
          x: rx,
          y: curY,
          w: rightW,
          h: Math.round(monoSz * 1.35),
          fontSize: monoSz,
          lineHeight: Math.round(monoSz * 1.2),
          letterSpacing: 0.85 * scale,
          tier: 'eyebrow',
          align: 'left',
          colorRole: 'muted',
          maxLines: 1,
        });
        curY += Math.round(monoSz * 1.8);
      }

      const swatchStrip: PostcardSwatchStrip = {
        visible: swatches.length > 0,
        items: swatches.slice(0, 5),
        x: rx,
        y: curY + Math.round(2 * scale),
        w: Math.max(4, Math.round(5.5 * scale)),
        h: Math.max(24, Math.round(contentH * 0.24)),
        shape: 'vertical-bar',
        dotSize: Math.max(4, Math.round(5 * scale)),
        gap: Math.round(3 * scale),
        align: 'left',
      };

      const footBottomY = outerTop + contentH;
      const metaY = footBottomY - Math.round(monoSz * 1.4);
      const titleY = metaY - Math.round(titleSz * 1.55);
      chromeElements.push({
        kind: 'line',
        x: rx,
        y: titleY - Math.round(6 * scale),
        w: rightW,
        h: Math.max(1, Math.round(0.75 * scale)),
        colorRole: 'border',
      });
      textBlocks.push({
        id: 'title',
        text: title,
        x: rx,
        y: titleY,
        w: rightW,
        h: Math.round(titleSz * 1.4),
        fontSize: titleSz,
        lineHeight: Math.round(titleSz * 1.25),
        letterSpacing: 0,
        tier: 'title',
        align: 'left',
        colorRole: 'primary',
        maxLines: 1,
      });
      textBlocks.push({
        id: 'meta',
        text: hasCustomSubtitle ? dateLabel : `${aspectText} · ${formatShortDateYY(dateLabel)}`,
        x: rx,
        y: metaY,
        w: rightW,
        h: Math.round(monoSz * 1.35),
        fontSize: monoSz,
        lineHeight: Math.round(monoSz * 1.2),
        letterSpacing: 0.45 * scale,
        tier: 'meta',
        align: 'left',
        colorRole: 'secondary',
        maxLines: 1,
      });

      return {
        architecture,
        cardWidth: W,
        cardHeight: H,
        outerMarginX: outerX,
        outerMarginTop: outerTop,
        outerMarginBottom: outerBottom,
        opticalTopRatio: 0.46,
        opticalBottomRatio: 0.54,
        hiddenPlateTopBoost,
        hiddenPlateBottomBoost,
        artBounds,
        slots,
        chromeElements,
        textBlocks: rawTextBlocks,
        swatchStrip,
      };
    }

    // 2) Native Landscape Signature #2: Exhibition Wall Placard
    if (architecture === 'exhibition-placard') {
      const footH = Math.round(titleSz * 1.5 + monoSz * 1.8 + 10 * scale);
      const artH = Math.max(60, contentH - footH - Math.round(12 * scale));
      const preferredTopo: BspTopologyId | undefined =
        images.length === 2 ? (avgPairRatio <= 1.45 ? 'h-2' : 'v-2') : page.bspTopology;
      const { slots, artBounds } = resolveArtBspSlots(
        images,
        { x: outerX, y: outerTop, w: contentW, h: artH },
        gapPx,
        preferredTopo,
        true,
      );

      const ruleY = outerTop + artH + Math.round(8 * scale);
      chromeElements.push({
        kind: 'line',
        x: outerX,
        y: ruleY,
        w: contentW,
        h: Math.max(1, Math.round(0.75 * scale)),
        colorRole: 'border',
      });

      const footY = ruleY + Math.round(7 * scale);
      const leftW = Math.round(contentW * 0.56);
      const rightX = outerX + leftW + Math.round(10 * scale);
      const rightW = Math.max(40, contentW - leftW - Math.round(10 * scale));

      if (showPlateCode) {
        textBlocks.push({
          id: 'eyebrow',
          text: pagePlateLabel,
          x: outerX,
          y: footY,
          w: leftW,
          h: Math.round(monoSz * 1.35),
          fontSize: monoSz,
          lineHeight: Math.round(monoSz * 1.2),
          letterSpacing: 0.9 * scale,
          tier: 'eyebrow',
          align: 'left',
          colorRole: 'muted',
          maxLines: 1,
        });
      }
      textBlocks.push({
        id: 'title',
        text: title,
        x: outerX,
        y: footY + (showPlateCode ? Math.round(monoSz * 1.45) : 0),
        w: leftW,
        h: Math.round(titleSz * 1.4),
        fontSize: titleSz,
        lineHeight: Math.round(titleSz * 1.25),
        letterSpacing: 0,
        tier: 'title',
        align: 'left',
        colorRole: 'primary',
        maxLines: 1,
      });

      textBlocks.push({
        id: 'meta',
        text: hasCustomSubtitle ? dateLabel : `${aspectText} · ${dateLabel}`,
        x: rightX,
        y: footY,
        w: rightW,
        h: Math.round(monoSz * 1.35),
        fontSize: monoSz,
        lineHeight: Math.round(monoSz * 1.2),
        letterSpacing: 0.5 * scale,
        tier: 'meta',
        align: 'right',
        colorRole: 'secondary',
        maxLines: 1,
      });

      const swatchStrip: PostcardSwatchStrip = {
        visible: swatches.length > 0,
        items: swatches,
        x: rightX,
        y: footY + Math.round(monoSz * 1.75),
        w: rightW,
        h: dotSize,
        shape: 'dot',
        dotSize,
        gap: Math.round(4.5 * scale),
        align: 'right',
      };

      return {
        architecture,
        cardWidth: W,
        cardHeight: H,
        outerMarginX: outerX,
        outerMarginTop: outerTop,
        outerMarginBottom: outerBottom,
        opticalTopRatio: 0.44,
        opticalBottomRatio: 0.56,
        hiddenPlateTopBoost,
        hiddenPlateBottomBoost,
        artBounds,
        slots,
        chromeElements,
        textBlocks: rawTextBlocks,
        swatchStrip,
      };
    }

    // 3) Landscape Structural Conversion for ALL remaining classic architectures on 3:2
    if (isLandscapeCard) {
      if (architecture === 'contact-film-strip') {
        const railH = Math.max(12, Math.round(14 * scale));
        const spW = Math.max(6, Math.round(8 * scale));
        const spH = Math.max(4, Math.round(5 * scale));
        const spCount = Math.max(8, Math.floor((W - outerX * 2) / Math.max(14, Math.round(18 * scale))));
        const spStep = (W - outerX * 2) / spCount;
        for (let i = 0; i < spCount; i += 1) {
          const sx = Math.round(outerX + (i + 0.5) * spStep - spW * 0.5);
          chromeElements.push(
            { kind: 'sprocket', x: sx, y: Math.round(outerTop * 0.5), w: spW, h: spH, colorRole: 'border' },
            { kind: 'sprocket', x: sx, y: H - Math.round(outerBottom * 0.5) - spH, w: spW, h: spH, colorRole: 'border' },
          );
        }
        const artTop = outerTop + railH;
        const footH = Math.round(monoSz * 1.8);
        const artH = Math.max(60, H - outerBottom - railH - footH - artTop - Math.round(6 * scale));
        const { slots, artBounds } = resolveArtBspSlots(
          images,
          { x: outerX, y: artTop, w: contentW, h: artH },
          gapPx,
          images.length === 2 ? 'h-2' : page.bspTopology,
          true,
        );
        const footY = artTop + artH + Math.round(6 * scale);
        textBlocks.push({
          id: 'film-left',
          text: showPlateCode ? `${pagePlateLabel} · ${title}` : title,
          x: outerX,
          y: footY,
          w: Math.round(contentW * 0.65),
          h: Math.round(monoSz * 1.4),
          fontSize: monoSz,
          lineHeight: Math.round(monoSz * 1.2),
          letterSpacing: 0.6 * scale,
          tier: 'meta',
          align: 'left',
          colorRole: 'primary',
          maxLines: 1,
        });
        textBlocks.push({
          id: 'film-right',
          text: hasCustomSubtitle ? dateLabel : `${aspectText} · ${formatShortDateYY(dateLabel)}`,
          x: outerX + Math.round(contentW * 0.68),
          y: footY,
          w: Math.round(contentW * 0.32),
          h: Math.round(monoSz * 1.4),
          fontSize: monoSz,
          lineHeight: Math.round(monoSz * 1.2),
          letterSpacing: 0.5 * scale,
          tier: 'micro',
          align: 'right',
          colorRole: 'muted',
          maxLines: 1,
        });
        return {
          architecture,
          cardWidth: W,
          cardHeight: H,
          outerMarginX: outerX,
          outerMarginTop: artTop,
          outerMarginBottom: outerBottom + railH,
          opticalTopRatio: 0.48,
          opticalBottomRatio: 0.52,
          hiddenPlateTopBoost,
          hiddenPlateBottomBoost,
          artBounds,
          slots,
          chromeElements,
          textBlocks: rawTextBlocks,
          swatchStrip: {
            visible: false,
            items: swatches,
            x: outerX,
            y: footY,
            w: 0,
            h: 0,
            shape: 'dot',
            dotSize,
            gap: 4,
            align: 'left',
          },
        };
      }

      if (architecture === 'diptych-folio' && images.length >= 2) {
        const footH = Math.round(titleSz * 1.4 + monoSz * 1.5 + 8 * scale);
        const artH = Math.max(60, contentH - footH - Math.round(10 * scale));
        const spineGap = Math.max(12, Math.round(16 * scale));
        const { slots, artBounds } = resolveArtBspSlots(
          images,
          { x: outerX, y: outerTop, w: contentW, h: artH },
          spineGap,
          'h-2',
          true,
        );
        if (slots.length === 2 && slots[1].x > slots[0].x + slots[0].w + 2) {
          const seamX = Math.round((slots[0].x + slots[0].w + slots[1].x) * 0.5);
          chromeElements.push({
            kind: 'spine-seam',
            x: seamX,
            y: artBounds.y,
            w: Math.max(1, Math.round(0.9 * scale)),
            h: artBounds.h,
            colorRole: 'border',
          });
        }
        const footY = outerTop + artH + Math.round(10 * scale);
        const leftW = Math.round(contentW * 0.55);
        textBlocks.push({
          id: 'diptych-title',
          text: title,
          x: outerX,
          y: footY,
          w: leftW,
          h: Math.round(titleSz * 1.4),
          fontSize: titleSz,
          lineHeight: Math.round(titleSz * 1.25),
          letterSpacing: 0,
          tier: 'title',
          align: 'left',
          colorRole: 'primary',
          maxLines: 1,
        });
        textBlocks.push({
          id: 'diptych-meta',
          text: hasCustomSubtitle ? dateLabel : `${aspectText} · 0${images.length}P`,
          x: outerX,
          y: footY + Math.round(titleSz * 1.45),
          w: leftW,
          h: Math.round(monoSz * 1.35),
          fontSize: monoSz,
          lineHeight: Math.round(monoSz * 1.2),
          letterSpacing: 0.45 * scale,
          tier: 'meta',
          align: 'left',
          colorRole: 'secondary',
          maxLines: 1,
        });
        const swatchStrip: PostcardSwatchStrip = {
          visible: swatches.length > 0,
          items: swatches,
          x: outerX + leftW + Math.round(8 * scale),
          y: footY + Math.round(titleSz * 0.6),
          w: Math.max(40, contentW - leftW - Math.round(8 * scale)),
          h: dotSize,
          shape: 'bar',
          dotSize,
          gap: Math.round(4 * scale),
          align: 'right',
        };
        return {
          architecture,
          cardWidth: W,
          cardHeight: H,
          outerMarginX: outerX,
          outerMarginTop: outerTop,
          outerMarginBottom: outerBottom,
          opticalTopRatio: 0.45,
          opticalBottomRatio: 0.55,
          hiddenPlateTopBoost,
          hiddenPlateBottomBoost,
          artBounds,
          slots,
          chromeElements,
          textBlocks: rawTextBlocks,
          swatchStrip,
        };
      }

      const isSpineLeftArch =
        architecture === 'bauhaus-grid' ||
        architecture === 'moma-catalogue' ||
        architecture === 'aperture-monograph' ||
        architecture === 'gallery-magazine' ||
        architecture === 'swiss-index' ||
        architecture === 'kyoto-ma';

      if (isSpineLeftArch) {
        const colGap = Math.max(10, Math.round(12 * scale));
        const spineW = Math.max(58, Math.round(contentW * 0.23));
        const artX = outerX + spineW + colGap;
        const artW = Math.max(60, contentW - spineW - colGap);
        const preferredTopo: BspTopologyId | undefined =
          images.length === 2 ? (avgPairRatio <= 1.35 ? 'h-2' : 'v-2') : page.bspTopology;
        const { slots, artBounds } = resolveArtBspSlots(
          images,
          { x: artX, y: outerTop, w: artW, h: contentH },
          gapPx,
          preferredTopo,
          true,
        );

        const accentHex = swatches[0] ?? styleSpec.inkPrimary;
        if (architecture === 'bauhaus-grid') {
          chromeElements.push(
            {
              kind: 'accent-block',
              x: outerX,
              y: outerTop,
              w: Math.max(16, Math.round(22 * scale)),
              h: Math.max(16, Math.round(22 * scale)),
              colorRole: 'accent',
              fillColor: accentHex,
            },
            {
              kind: 'thick-rule',
              x: outerX + spineW + Math.round(colGap * 0.42),
              y: outerTop,
              w: Math.max(2, Math.round(2.4 * scale)),
              h: contentH,
              colorRole: 'accent',
            },
          );
        } else if (architecture === 'moma-catalogue') {
          chromeElements.push(
            {
              kind: 'band',
              x: outerX,
              y: outerTop,
              w: spineW,
              h: Math.max(16, Math.round(19 * scale)),
              colorRole: 'letterbox',
            },
            {
              kind: 'inner-hairline',
              x: outerX,
              y: outerTop,
              w: spineW,
              h: contentH,
              colorRole: 'border',
            },
          );
        } else {
          chromeElements.push({
            kind: 'line',
            x: outerX + spineW + Math.round(colGap * 0.45),
            y: outerTop,
            w: Math.max(1, Math.round(0.75 * scale)),
            h: contentH,
            colorRole: 'border',
          });
        }

        const innerPadX = architecture === 'moma-catalogue' ? Math.round(6 * scale) : 0;
        const textX = outerX + innerPadX;
        const textW = Math.max(40, spineW - innerPadX * 2);
        let topCursor =
          outerTop +
          (architecture === 'bauhaus-grid'
            ? Math.round(28 * scale)
            : architecture === 'moma-catalogue'
              ? Math.round(24 * scale)
              : 0);

        if (architecture === 'moma-catalogue') {
          textBlocks.push({
            id: 'moma-band-label',
            text: showPlateCode ? pagePlateLabel : 'EXHIBITION',
            x: textX,
            y: outerTop + Math.round(4.5 * scale),
            w: textW,
            h: Math.round(monoSz * 1.3),
            fontSize: Math.max(6.5, Math.round(monoSz * 0.9)),
            lineHeight: Math.round(monoSz * 1.15),
            letterSpacing: 0.7 * scale,
            tier: 'eyebrow',
            align: 'left',
            colorRole: 'onBand',
            maxLines: 1,
          });
        } else if (showPlateCode) {
          textBlocks.push({
            id: 'eyebrow',
            text: pagePlateLabel,
            x: textX,
            y: topCursor,
            w: textW,
            h: Math.round(monoSz * 1.35),
            fontSize: monoSz,
            lineHeight: Math.round(monoSz * 1.2),
            letterSpacing: 0.8 * scale,
            tier: 'eyebrow',
            align: 'left',
            colorRole: 'muted',
            maxLines: 1,
          });
          topCursor += Math.round(monoSz * 1.9);
        }

        if (architecture === 'gallery-magazine' || architecture === 'aperture-monograph') {
          textBlocks.push({
            id: 'spine-ordinal',
            text: pageNumStr,
            x: textX,
            y: topCursor,
            w: textW,
            h: Math.round(serifSz * 1.1),
            fontSize: Math.round(serifSz * 0.9),
            lineHeight: Math.round(serifSz * 0.95),
            letterSpacing: -0.4 * scale,
            tier: 'serifDisplay',
            align: 'left',
            colorRole: 'primary',
            maxLines: 1,
          });
        }

        const swatchH =
          architecture === 'aperture-monograph' ? Math.max(4, Math.round(5 * scale)) : dotSize;
        const bottomY = outerTop + contentH - innerPadX;
        const swatchY = bottomY - swatchH;
        const metaY = swatchY - Math.round(monoSz * 1.8);
        const titleY = metaY - Math.round(titleSz * 1.55);

        textBlocks.push({
          id: 'title',
          text: title,
          x: textX,
          y: titleY,
          w: textW,
          h: Math.round(titleSz * 1.4),
          fontSize: titleSz,
          lineHeight: Math.round(titleSz * 1.25),
          letterSpacing: 0,
          tier: 'title',
          align: 'left',
          colorRole: 'primary',
          maxLines: 1,
        });
        textBlocks.push({
          id: 'meta',
          text: hasCustomSubtitle ? dateLabel : `${aspectText} · ${formatShortDateYY(dateLabel)}`,
          x: textX,
          y: metaY,
          w: textW,
          h: Math.round(monoSz * 1.35),
          fontSize: monoSz,
          lineHeight: Math.round(monoSz * 1.2),
          letterSpacing: 0.4 * scale,
          tier: 'meta',
          align: 'left',
          colorRole: 'secondary',
          maxLines: 1,
        });

        const swatchStrip: PostcardSwatchStrip = {
          visible: swatches.length > 0,
          items: swatches.slice(0, 5),
          x: textX,
          y: swatchY,
          w: textW,
          h: swatchH,
          shape: architecture === 'aperture-monograph' ? 'spectrum' : 'dot',
          dotSize,
          gap: Math.round(4 * scale),
          align: 'left',
        };

        return {
          architecture,
          cardWidth: W,
          cardHeight: H,
          outerMarginX: outerX,
          outerMarginTop: outerTop,
          outerMarginBottom: outerBottom,
          opticalTopRatio: 0.46,
          opticalBottomRatio: 0.54,
          hiddenPlateTopBoost,
          hiddenPlateBottomBoost,
          artBounds,
          slots,
          chromeElements,
          textBlocks: rawTextBlocks,
          swatchStrip,
        };
      }

      const useFullWidthBand =
        architecture === 'cinema-letterbox' ||
        architecture === 'polaroid-specimen' ||
        (images.length === 1 && primaryRatio >= 1.55);

      if (useFullWidthBand) {
        const isSilent = architecture === 'silent-border';
        const footH = isSilent
          ? Math.round(monoSz * 1.8)
          : Math.round(titleSz * 1.45 + monoSz * 1.6 + 8 * scale);
        const artH = Math.max(60, contentH - footH - Math.round(10 * scale));
        const { slots, artBounds } = resolveArtBspSlots(
          images,
          { x: outerX, y: outerTop, w: contentW, h: artH },
          gapPx,
          images.length === 2 ? 'h-2' : page.bspTopology,
          true,
        );
        const footY = outerTop + artH + Math.round(10 * scale);
        if (architecture === 'archival-frame') {
          chromeElements.push({
            kind: 'inner-hairline',
            x: Math.round(outerX * 0.55),
            y: Math.round(outerTop * 0.55),
            w: W - Math.round(outerX * 1.1),
            h: H - Math.round((outerTop + outerBottom) * 0.55),
            colorRole: 'border',
          });
        }
        if (!isSilent) {
          const leftW = Math.round(contentW * 0.58);
          textBlocks.push({
            id: 'title',
            text: title,
            x: outerX,
            y: footY,
            w: leftW,
            h: Math.round(titleSz * 1.4),
            fontSize: titleSz,
            lineHeight: Math.round(titleSz * 1.25),
            letterSpacing: 0,
            tier: 'title',
            align: 'left',
            colorRole: 'primary',
            maxLines: 1,
          });
          textBlocks.push({
            id: 'meta',
            text: hasCustomSubtitle ? dateLabel : `${aspectText} · ${dateLabel}`,
            x: outerX,
            y: footY + Math.round(titleSz * 1.45),
            w: leftW,
            h: Math.round(monoSz * 1.35),
            fontSize: monoSz,
            lineHeight: Math.round(monoSz * 1.2),
            letterSpacing: 0.45 * scale,
            tier: 'meta',
            align: 'left',
            colorRole: 'secondary',
            maxLines: 1,
          });
        } else {
          textBlocks.push({
            id: 'title-silent',
            text: showPlateCode ? `${pagePlateLabel} · ${title}` : title,
            x: outerX,
            y: footY,
            w: contentW,
            h: Math.round(monoSz * 1.4),
            fontSize: monoSz,
            lineHeight: Math.round(monoSz * 1.2),
            letterSpacing: 0.6 * scale,
            tier: 'micro',
            align: 'center',
            colorRole: 'muted',
            maxLines: 1,
          });
        }
        const swatchStrip: PostcardSwatchStrip = {
          visible: !isSilent && swatches.length > 0,
          items: swatches,
          x: outerX + Math.round(contentW * 0.62),
          y: footY + Math.round(titleSz * 0.55),
          w: Math.max(40, Math.round(contentW * 0.38)),
          h: dotSize,
          shape: architecture === 'polaroid-specimen' ? 'tile' : 'dot',
          dotSize,
          gap: Math.round(4 * scale),
          align: 'right',
        };
        return {
          architecture,
          cardWidth: W,
          cardHeight: H,
          outerMarginX: outerX,
          outerMarginTop: outerTop,
          outerMarginBottom: outerBottom,
          opticalTopRatio: 0.44,
          opticalBottomRatio: 0.56,
          hiddenPlateTopBoost,
          hiddenPlateBottomBoost,
          artBounds,
          slots,
          chromeElements,
          textBlocks: rawTextBlocks,
          swatchStrip,
        };
      }

      const colGap = Math.max(10, Math.round(12 * scale));
      const plinthW = Math.max(58, Math.round(contentW * 0.23));
      const artW = Math.max(60, contentW - plinthW - colGap);
      const { slots, artBounds } = resolveArtBspSlots(
        images,
        { x: outerX, y: outerTop, w: artW, h: contentH },
        gapPx,
        images.length === 2 ? 'h-2' : page.bspTopology,
        true,
      );
      if (architecture === 'archival-frame') {
        chromeElements.push({
          kind: 'inner-hairline',
          x: Math.round(outerX * 0.55),
          y: Math.round(outerTop * 0.55),
          w: W - Math.round(outerX * 1.1),
          h: H - Math.round((outerTop + outerBottom) * 0.55),
          colorRole: 'border',
        });
      }
      const rx = outerX + artW + colGap;
      const isSilent = architecture === 'silent-border';
      if (showPlateCode && !isSilent) {
        textBlocks.push({
          id: 'eyebrow',
          text: pagePlateLabel,
          x: rx,
          y: outerTop,
          w: plinthW,
          h: Math.round(monoSz * 1.35),
          fontSize: monoSz,
          lineHeight: Math.round(monoSz * 1.2),
          letterSpacing: 0.8 * scale,
          tier: 'eyebrow',
          align: 'left',
          colorRole: 'muted',
          maxLines: 1,
        });
      }
      const bottomY = outerTop + contentH;
      const swatchY = bottomY - dotSize;
      const metaY = isSilent ? bottomY - Math.round(monoSz * 1.4) : swatchY - Math.round(monoSz * 1.8);
      const titleY = metaY - Math.round(titleSz * 1.55);

      textBlocks.push({
        id: 'title',
        text: title,
        x: rx,
        y: titleY,
        w: plinthW,
        h: Math.round(titleSz * 1.4),
        fontSize: titleSz,
        lineHeight: Math.round(titleSz * 1.25),
        letterSpacing: 0,
        tier: 'title',
        align: 'left',
        colorRole: 'primary',
        maxLines: 1,
      });
      if (!isSilent) {
        textBlocks.push({
          id: 'meta',
          text: hasCustomSubtitle ? dateLabel : `${aspectText} · ${formatShortDateYY(dateLabel)}`,
          x: rx,
          y: metaY,
          w: plinthW,
          h: Math.round(monoSz * 1.35),
          fontSize: monoSz,
          lineHeight: Math.round(monoSz * 1.2),
          letterSpacing: 0.45 * scale,
          tier: 'meta',
          align: 'left',
          colorRole: 'secondary',
          maxLines: 1,
        });
      }
      const swatchStrip: PostcardSwatchStrip = {
        visible: !isSilent && swatches.length > 0,
        items: swatches.slice(0, 5),
        x: rx,
        y: swatchY,
        w: plinthW,
        h: dotSize,
        shape: 'dot',
        dotSize,
        gap: Math.round(4 * scale),
        align: 'left',
      };

      return {
        architecture,
        cardWidth: W,
        cardHeight: H,
        outerMarginX: outerX,
        outerMarginTop: outerTop,
        outerMarginBottom: outerBottom,
        opticalTopRatio: 0.45,
        opticalBottomRatio: 0.55,
        hiddenPlateTopBoost,
        hiddenPlateBottomBoost,
        artBounds,
        slots,
        chromeElements,
        textBlocks: rawTextBlocks,
        swatchStrip,
      };
    }
  }

  // Select the most expressive museum pigment from extracted swatches (fallback: archival cinnabar / warm brass)
  const primaryAccentHex = (() => {
    let bestHex: string | null = null;
    let bestChroma = -1;
    for (const hex of swatches) {
      const rgb = parseHexRgb(hex);
      if (!rgb) continue;
      const lab = srgbToOklab(rgb[0], rgb[1], rgb[2]);
      const c = Math.sqrt(lab.a * lab.a + lab.b * lab.b);
      if (lab.l >= 0.22 && lab.l <= 0.78 && c > bestChroma) {
        bestChroma = c;
        bestHex = hex;
      }
    }
    return bestHex ?? (styleSpec.isDark ? '#C89B5E' : '#A9382C');
  })();

  // Architecture S1: Bauhaus Golden Ruler Grid (Josef Müller-Brockmann / Swiss International Style)
  if (architecture === 'bauhaus-grid') {
    const outerX = minOuterMargin;
    const outerTop = minVerticalTop + hiddenPlateTopBoost;
    const outerBottom = minVerticalMargin + hiddenPlateBottomBoost;
    const contentW = W - outerX * 2;
    const contentH = H - outerTop - outerBottom;
    const ruleT = Math.max(1, Math.round(0.8 * scale));
    const thickT = Math.max(2, Math.round(2.8 * scale));
    const monoSz = Math.round(7.8 * scale);
    const titleSz = Math.round(11.5 * scale);
    const serifSz = Math.round(22 * scale);

    // Left 13% mathematical ruler rail with primary pigment anchor block & graduation ticks
    const railW = Math.round(contentW * 0.13);
    const railGap = Math.round(10 * scale);
    const sqSize = Math.min(railW - Math.round(4 * scale), Math.round(14 * scale));
    chromeElements.push(
      {
        kind: 'accent-block',
        x: outerX,
        y: outerTop,
        w: sqSize,
        h: sqSize,
        colorRole: 'accent',
        fillColor: primaryAccentHex,
      },
      {
        kind: 'line',
        x: outerX + railW - ruleT,
        y: outerTop,
        w: ruleT,
        h: contentH,
        colorRole: 'border',
      },
    );
    const tickLen = Math.round(5 * scale);
    for (let t = 1; t <= 4; t += 1) {
      const ty = outerTop + Math.round((contentH * t) / 5);
      chromeElements.push({
        kind: 'line',
        x: outerX + railW - tickLen,
        y: ty,
        w: tickLen,
        h: ruleT,
        colorRole: 'border',
      });
    }
    const pageIdxStr = String(page.pageNumber ?? 1).padStart(2, '0');
    textBlocks.push({
      id: 'bauhaus-coord',
      text: `X·${pageIdxStr}`,
      x: outerX,
      y: outerTop + sqSize + Math.round(8 * scale),
      w: Math.max(20, railW - Math.round(4 * scale)),
      h: Math.round(monoSz * 1.4),
      fontSize: Math.round(monoSz * 0.88),
      lineHeight: Math.round(monoSz * 1.2),
      letterSpacing: 0.4 * scale,
      tier: 'micro',
      align: 'left',
      colorRole: 'muted',
      maxLines: 1,
    });
    textBlocks.push({
      id: 'bauhaus-ratio-rail',
      text: aspectText,
      x: outerX,
      y: H - outerBottom - Math.round(monoSz * 1.4),
      w: Math.max(20, railW - Math.round(4 * scale)),
      h: Math.round(monoSz * 1.4),
      fontSize: Math.round(monoSz * 0.86),
      lineHeight: Math.round(monoSz * 1.2),
      letterSpacing: 0.2 * scale,
      tier: 'micro',
      align: 'left',
      colorRole: 'secondary',
      maxLines: 1,
    });

    // Right 87% main column: upper asymmetric artwork stage + lower heavy/light double-bar matrix
    const rightX = outerX + railW + railGap;
    const rightW = Math.max(120, outerX + contentW - rightX);
    const footH = Math.round(58 * scale);
    const footTop = H - outerBottom - footH;
    const artZoneH = Math.max(Math.round(H * 0.4), footTop - Math.round(12 * scale) - outerTop);

    const { slots, artBounds } = resolveArtBspSlots(
      images,
      { x: rightX, y: outerTop, w: rightW, h: artZoneH },
      gapPx,
      images.length === 2 ? (allowHorizontalPair ? 'h-2' : 'v-2') : page.bspTopology,
      true,
    );

    // Signature Bauhaus heavy-over-hairline structural bar
    chromeElements.push(
      { kind: 'thick-rule', x: rightX, y: footTop, w: rightW, h: thickT, colorRole: 'accent' },
      {
        kind: 'line',
        x: rightX,
        y: footTop + thickT + Math.round(3.5 * scale),
        w: rightW,
        h: ruleT,
        colorRole: 'border',
      },
    );

    const colTop = footTop + thickT + Math.round(9 * scale);
    const leftColW = Math.round(rightW * 0.48);
    const midRuleX = rightX + leftColW + Math.round(4 * scale);
    const rightColX = midRuleX + Math.round(8 * scale);
    const rightColW = Math.max(50, rightX + rightW - rightColX);

    chromeElements.push({
      kind: 'line',
      x: midRuleX,
      y: colTop,
      w: ruleT,
      h: Math.max(24, H - outerBottom - colTop),
      colorRole: 'border',
    });

    textBlocks.push({
      id: 'bauhaus-ordinal',
      text: `${pageIdxStr}/`,
      x: rightX,
      y: colTop - Math.round(2 * scale),
      w: leftColW,
      h: Math.round(serifSz * 1.15),
      fontSize: serifSz,
      lineHeight: Math.round(serifSz * 1.05),
      letterSpacing: -0.5 * scale,
      tier: 'serifDisplay',
      align: 'left',
      colorRole: 'primary',
      maxLines: 1,
    });
    textBlocks.push({
      id: 'bauhaus-title',
      text: title,
      x: rightX,
      y: colTop + Math.round(serifSz * 1.12),
      w: leftColW,
      h: Math.round(titleSz * 1.4),
      fontSize: titleSz,
      lineHeight: Math.round(titleSz * 1.25),
      letterSpacing: 0,
      tier: 'title',
      align: 'left',
      colorRole: 'primary',
      maxLines: 1,
    });

    if (effectiveShowPlateCode) {
      textBlocks.push({
        id: 'eyebrow',
        text: pagePlateLabel,
        x: rightColX,
        y: colTop,
        w: rightColW,
        h: Math.round(monoSz * 1.35),
        fontSize: monoSz,
        lineHeight: Math.round(monoSz * 1.25),
        letterSpacing: 0.9 * scale,
        tier: 'eyebrow',
        align: 'right',
        colorRole: 'muted',
        maxLines: 1,
      });
    }
    textBlocks.push({
      id: 'bauhaus-date',
      text: hasCustomSubtitle ? dateLabel : `${dateLabel} · ${images.length}P`,
      x: rightColX,
      y: colTop + Math.round((effectiveShowPlateCode ? 13 : 2) * scale),
      w: rightColW,
      h: Math.round(monoSz * 1.35),
      fontSize: monoSz,
      lineHeight: Math.round(monoSz * 1.25),
      letterSpacing: 0.5 * scale,
      tier: 'meta',
      align: 'right',
      colorRole: 'secondary',
      maxLines: 1,
    });

    const barSz = Math.round(5.2 * scale);
    return {
      architecture,
      cardWidth: W,
      cardHeight: H,
      outerMarginX: outerX,
      outerMarginTop: outerTop,
      outerMarginBottom: outerBottom,
      opticalTopRatio: 0.42,
      opticalBottomRatio: 0.58,
      hiddenPlateTopBoost,
      hiddenPlateBottomBoost,
      artBounds,
      slots,
      chromeElements,
      textBlocks: rawTextBlocks,
      swatchStrip: {
        visible: swatches.length > 0,
        items: swatches,
        x: rightColX,
        y: H - outerBottom - Math.round(barSz * 1.3),
        w: rightColW,
        h: Math.max(4, Math.round(barSz * 0.75)),
        shape: 'bar',
        dotSize: barSz,
        gap: Math.round(3.5 * scale),
        align: 'right',
      },
    };
  }

  // Architecture S2: Kyoto "Ma" Japanese Art Book (Kenya Hara / Tokyo TDC asymmetric negative space + pigment seal + vertical color rail)
  if (architecture === 'kyoto-ma') {
    const outerX = minOuterMargin;
    const outerTop = minVerticalTop + hiddenPlateTopBoost;
    const outerBottom = minVerticalMargin + hiddenPlateBottomBoost;
    const contentW = W - outerX * 2;
    const contentH = H - outerTop - outerBottom;
    const monoSz = Math.round(8 * scale);
    const titleSz = Math.round(13 * scale);
    const ruleT = Math.max(1, Math.round(0.75 * scale));

    // Upper generous poetic "Ma" negative space (~23% height)
    const maH = Math.round(contentH * 0.23);
    const sealSz = Math.round(20 * scale);
    const pageNumStr = String(page.pageNumber ?? 1).padStart(2, '0');

    // Hanko pigment seal stamp top-right with reverse crisp ordinal
    const sealX = outerX + contentW - sealSz;
    chromeElements.push({
      kind: 'accent-block',
      x: sealX,
      y: outerTop,
      w: sealSz,
      h: sealSz,
      colorRole: 'accent',
      fillColor: primaryAccentHex,
    });
    textBlocks.push({
      id: 'kyoto-seal-num',
      text: pageNumStr,
      x: sealX,
      y: outerTop + Math.round((sealSz - monoSz * 1.15) * 0.5),
      w: sealSz,
      h: Math.round(monoSz * 1.25),
      fontSize: Math.round(monoSz * 0.96),
      lineHeight: Math.round(monoSz * 1.15),
      letterSpacing: 0.4 * scale,
      tier: 'micro',
      align: 'center',
      colorRole: 'onBand',
      maxLines: 1,
    });

    const maTextW = Math.max(80, sealX - outerX - Math.round(12 * scale));
    let maCursorY = outerTop;
    if (showPlateCode) {
      textBlocks.push({
        id: 'eyebrow',
        text: `第 ${pageNumStr} 帧  ·  ${pagePlateLabel}`,
        x: outerX,
        y: maCursorY,
        w: maTextW,
        h: Math.round(monoSz * 1.4),
        fontSize: monoSz,
        lineHeight: Math.round(monoSz * 1.25),
        letterSpacing: 1.2 * scale,
        tier: 'eyebrow',
        align: 'left',
        colorRole: 'muted',
        maxLines: 1,
      });
      maCursorY += Math.round(monoSz * 1.9);
    }
    // Delicate short Japanese vertical stem next to title
    chromeElements.push({
      kind: 'line',
      x: outerX,
      y: maCursorY + Math.round(2 * scale),
      w: ruleT,
      h: Math.round(titleSz * 2.1),
      colorRole: 'border',
    });
    textBlocks.push({
      id: 'kyoto-title',
      text: title,
      x: outerX + Math.round(9 * scale),
      y: maCursorY,
      w: Math.max(60, maTextW - Math.round(9 * scale)),
      h: Math.round(titleSz * 1.45),
      fontSize: titleSz,
      lineHeight: Math.round(titleSz * 1.3),
      letterSpacing: 0.8 * scale,
      tier: 'title',
      align: 'left',
      colorRole: 'primary',
      maxLines: 1,
    });
    textBlocks.push({
      id: 'kyoto-meta',
      text: curatedArtworkTitle ? `${ipName}  ·  ${dateLabel}` : `${aspectText}  ·  ${dateLabel}`,
      x: outerX + Math.round(9 * scale),
      y: maCursorY + Math.round(titleSz * 1.5),
      w: Math.max(60, maTextW - Math.round(9 * scale)),
      h: Math.round(monoSz * 1.35),
      fontSize: monoSz,
      lineHeight: Math.round(monoSz * 1.25),
      letterSpacing: 0.7 * scale,
      tier: 'meta',
      align: 'left',
      colorRole: 'secondary',
      maxLines: 1,
    });

    // Lower asymmetric region: slender left traditional vertical swatch rail + grounded right artwork stage
    const lowerTop = outerTop + maH + Math.round(10 * scale);
    const lowerH = Math.max(120, H - outerBottom - lowerTop);
    const leftRailW = Math.round(contentW * 0.16);
    const railGap = Math.round(12 * scale);
    const artX = outerX + leftRailW + railGap;
    const artW = Math.max(120, outerX + contentW - artX);

    let slots: PostcardImageSlot[] = [];
    let artBounds: PostcardRect;
    if (images.length === 2 && allowHorizontalPair) {
      // Hanging scroll asymmetric twin pair (ONLY for portraits & squares so wide landscapes never crush!)
      const pairGap = Math.max(6, Math.round(8 * scale));
      const colW = Math.floor((artW - pairGap) / 2);
      const fitS = (img: ZineImageAsset, mw: number, mh: number) => {
        const r = resolveSafeAspectRatio(img.width, img.height);
        let w = mw;
        let h = w / r;
        if (h > mh) {
          h = mh;
          w = h * r;
        }
        return { w: Math.round(w), h: Math.round(h) };
      };
      const b0 = fitS(images[0], colW, Math.round(lowerH * 0.72));
      const b1 = fitS(images[1], colW, Math.round(lowerH * 0.72));
      const y0 = lowerTop + Math.round((lowerH - b0.h) * 0.14);
      const y1 = lowerTop + Math.round((lowerH - b1.h) * 0.86);
      slots = [
        { imageIndex: 0, x: artX + (colW - b0.w), y: y0, w: b0.w, h: b0.h, fit: 'contain', drawFrameBorder: true },
        { imageIndex: 1, x: artX + colW + pairGap, y: y1, w: b1.w, h: b1.h, fit: 'contain', drawFrameBorder: true },
      ];
      const minY = Math.min(y0, y1);
      const maxY = Math.max(y0 + b0.h, y1 + b1.h);
      artBounds = { x: artX, y: minY, w: artW, h: maxY - minY };
    } else if (images.length === 2) {
      // Wide-pair anti-postage-stamp rule: bold staggered wide horizontal bands (90% width each, ~5x larger area!)
      const pairGap = Math.max(8, Math.round(12 * scale));
      const fitW = (img: ZineImageAsset, mw: number, mh: number) => {
        const r = resolveSafeAspectRatio(img.width, img.height);
        let w = mw;
        let h = w / r;
        if (h > mh) {
          h = mh;
          w = h * r;
        }
        return { w: Math.round(w), h: Math.round(h) };
      };
      const bandMaxW = Math.round(artW * 0.9);
      const bandMaxH = Math.floor((lowerH - pairGap) * 0.48);
      const b0 = fitW(images[0], bandMaxW, bandMaxH);
      const b1 = fitW(images[1], bandMaxW, bandMaxH);
      const totalH = b0.h + pairGap + b1.h;
      const topY = lowerTop + Math.max(0, Math.round((lowerH - totalH) * 0.48));
      slots = [
        { imageIndex: 0, x: artX, y: topY, w: b0.w, h: b0.h, fit: 'contain', drawFrameBorder: true },
        {
          imageIndex: 1,
          x: artX + artW - b1.w,
          y: topY + b0.h + pairGap,
          w: b1.w,
          h: b1.h,
          fit: 'contain',
          drawFrameBorder: true,
        },
      ];
      artBounds = { x: artX, y: topY, w: artW, h: totalH };
    } else {
      const bsp = resolveArtBspSlots(
        images,
        { x: artX, y: lowerTop, w: artW, h: lowerH },
        gapPx,
        page.bspTopology,
        true,
      );
      // Ground artwork gently toward lower-right for serene Japanese Ma gravity
      const dy = Math.round((lowerTop + lowerH - (bsp.artBounds.y + bsp.artBounds.h)) * 0.35);
      slots = bsp.slots.map((s) => ({ ...s, y: s.y + dy }));
      artBounds = { ...bsp.artBounds, y: bsp.artBounds.y + dy };
    }

    const vSwatchW = Math.round(6 * scale);
    const vSwatchH = Math.min(Math.round(90 * scale), Math.round(lowerH * 0.48));
    textBlocks.push({
      id: 'kyoto-foot-aspect',
      text: aspectText,
      x: outerX,
      y: H - outerBottom - Math.round(monoSz * 1.4),
      w: leftRailW,
      h: Math.round(monoSz * 1.4),
      fontSize: Math.round(monoSz * 0.88),
      lineHeight: Math.round(monoSz * 1.2),
      letterSpacing: 0.4 * scale,
      tier: 'micro',
      align: 'left',
      colorRole: 'muted',
      maxLines: 1,
    });

    return {
      architecture,
      cardWidth: W,
      cardHeight: H,
      outerMarginX: outerX,
      outerMarginTop: outerTop,
      outerMarginBottom: outerBottom,
      opticalTopRatio: 0.62,
      opticalBottomRatio: 0.38,
      hiddenPlateTopBoost,
      hiddenPlateBottomBoost,
      artBounds,
      slots,
      chromeElements,
      textBlocks: rawTextBlocks,
      swatchStrip: {
        visible: swatches.length > 0,
        items: swatches,
        x: outerX,
        y: lowerTop + Math.round(4 * scale),
        w: vSwatchW,
        h: vSwatchH,
        shape: 'vertical-bar',
        dotSize: vSwatchW,
        gap: Math.round(4 * scale),
        align: 'left',
      },
    };
  }

  // Architecture S3: Aperture / Steidl Photography Monograph (near-full-bleed upper plate + seamless proof color control bar)
  if (architecture === 'aperture-monograph') {
    const outerX = minOuterMargin;
    const outerBottom = minVerticalMargin + hiddenPlateBottomBoost;
    const artPadX = isSpread ? Math.round(W * 0.022) : Math.round(W * 0.042);
    const baseArtTop = isSpread ? Math.round(H * 0.014) : Math.round(H * 0.032);
    const artTop = Math.max(baseArtTop, topSafePx) + hiddenPlateTopBoost;
    const contentW = W - outerX * 2;
    const ruleT = Math.max(1, Math.round(0.75 * scale));
    const monoSz = Math.round(8 * scale);
    const titleSz = Math.round(12 * scale);
    const serifSz = Math.round(24 * scale);

    const footH = Math.round(64 * scale);
    const footTop = H - outerBottom - footH;
    const artZoneH = Math.max(Math.round(H * 0.46), footTop - Math.round(14 * scale) - artTop);

    const { slots, artBounds } = resolveArtBspSlots(
      images,
      { x: artPadX, y: artTop, w: W - artPadX * 2, h: artZoneH },
      images.length === 2 ? Math.max(3, Math.round(3.5 * scale)) : gapPx,
      images.length === 2 ? (allowHorizontalPair ? 'h-2' : 'v-2') : page.bspTopology,
      false,
    );

    // Full-width Steidl rule + crisp centered registration pip
    const pipSz = Math.max(3, Math.round(3.5 * scale));
    chromeElements.push(
      { kind: 'line', x: outerX, y: footTop, w: contentW, h: ruleT, colorRole: 'border' },
      {
        kind: 'thick-rule',
        x: Math.round(W * 0.5 - pipSz * 0.5),
        y: footTop - Math.round(pipSz * 0.4),
        w: pipSz,
        h: pipSz,
        colorRole: 'accent',
      },
    );

    const colY = footTop + Math.round(10 * scale);
    const leftW = Math.round(contentW * 0.52);
    const rightX = outerX + leftW + Math.round(8 * scale);
    const rightW = Math.max(60, contentW - leftW - Math.round(8 * scale));
    const ordinalW = Math.round(32 * scale);

    textBlocks.push({
      id: 'aperture-ordinal',
      text: String(page.pageNumber ?? 1).padStart(2, '0'),
      x: outerX,
      y: colY - Math.round(2 * scale),
      w: ordinalW,
      h: Math.round(serifSz * 1.15),
      fontSize: serifSz,
      lineHeight: Math.round(serifSz * 1.05),
      letterSpacing: -0.4 * scale,
      tier: 'serifDisplay',
      align: 'left',
      colorRole: 'primary',
      maxLines: 1,
    });
    textBlocks.push({
      id: 'aperture-title',
      text: title,
      x: outerX + ordinalW + Math.round(6 * scale),
      y: colY + Math.round(1 * scale),
      w: Math.max(40, leftW - ordinalW - Math.round(6 * scale)),
      h: Math.round(titleSz * 1.4),
      fontSize: titleSz,
      lineHeight: Math.round(titleSz * 1.25),
      letterSpacing: 0.1 * scale,
      tier: 'title',
      align: 'left',
      colorRole: 'primary',
      maxLines: 1,
    });
    textBlocks.push({
      id: 'aperture-sub',
      text: curatedArtworkTitle ? ipName : 'MONOGRAPH EDITION',
      x: outerX + ordinalW + Math.round(6 * scale),
      y: colY + Math.round(titleSz * 1.48),
      w: Math.max(40, leftW - ordinalW - Math.round(6 * scale)),
      h: Math.round(monoSz * 1.35),
      fontSize: monoSz,
      lineHeight: Math.round(monoSz * 1.2),
      letterSpacing: 0.7 * scale,
      tier: 'micro',
      align: 'left',
      colorRole: 'muted',
      maxLines: 1,
    });

    if (showPlateCode) {
      textBlocks.push({
        id: 'eyebrow',
        text: `APERTURE · ${pagePlateLabel}`,
        x: rightX,
        y: colY + Math.round(1 * scale),
        w: rightW,
        h: Math.round(monoSz * 1.35),
        fontSize: monoSz,
        lineHeight: Math.round(monoSz * 1.2),
        letterSpacing: 0.9 * scale,
        tier: 'eyebrow',
        align: 'right',
        colorRole: 'muted',
        maxLines: 1,
      });
    }
    textBlocks.push({
      id: 'aperture-meta',
      text: `${aspectText}  ·  ${dateLabel}`,
      x: rightX,
      y: colY + Math.round((showPlateCode ? 14 : 4) * scale),
      w: rightW,
      h: Math.round(monoSz * 1.35),
      fontSize: monoSz,
      lineHeight: Math.round(monoSz * 1.2),
      letterSpacing: 0.5 * scale,
      tier: 'meta',
      align: 'right',
      colorRole: 'secondary',
      maxLines: 1,
    });

    // Full-width seamless prepress Color Control Bar
    const specH = Math.max(4, Math.round(5.5 * scale));
    return {
      architecture,
      cardWidth: W,
      cardHeight: H,
      outerMarginX: outerX,
      outerMarginTop: artTop,
      outerMarginBottom: outerBottom,
      opticalTopRatio: 0.4,
      opticalBottomRatio: 0.6,
      hiddenPlateTopBoost,
      hiddenPlateBottomBoost,
      artBounds,
      slots,
      chromeElements,
      textBlocks: rawTextBlocks,
      swatchStrip: {
        visible: swatches.length > 0,
        items: swatches,
        x: outerX,
        y: H - outerBottom - specH,
        w: contentW,
        h: specH,
        shape: 'spectrum',
        dotSize: specH,
        gap: 0,
        align: 'left',
      },
    };
  }

  // Architecture S4: MoMA Museum Catalogue Card (inverted header banner + double breathing mat frame + 3-col ruled grid table)
  if (architecture === 'moma-catalogue') {
    const outerX = minOuterMargin;
    const outerTop = minVerticalTop + hiddenPlateTopBoost;
    const outerBottom = minVerticalMargin + hiddenPlateBottomBoost;
    const contentW = W - outerX * 2;
    const ruleT = Math.max(1, Math.round(0.75 * scale));
    const monoSz = Math.round(7.8 * scale);
    const titleSz = Math.round(10.8 * scale);

    // Top inverted museum header banner
    const bannerH = Math.round(24 * scale);
    chromeElements.push({
      kind: 'band',
      x: outerX,
      y: outerTop,
      w: contentW,
      h: bannerH,
      colorRole: 'letterbox',
    });
    const bannerPadX = Math.round(9 * scale);
    const bannerGapX = Math.round(6 * scale);
    const bannerTextY = outerTop + Math.round((bannerH - monoSz * 1.3) * 0.5);
    const bannerLeftW = Math.max(40, Math.round(contentW * 0.52) - bannerPadX - bannerGapX);
    textBlocks.push({
      id: 'moma-banner-left',
      text: 'MUSEUM CATALOGUE',
      x: outerX + bannerPadX,
      y: bannerTextY,
      w: bannerLeftW,
      h: Math.round(monoSz * 1.35),
      fontSize: monoSz,
      lineHeight: Math.round(monoSz * 1.3),
      letterSpacing: 1.15 * scale,
      tier: 'micro',
      align: 'left',
      colorRole: 'onBand',
      maxLines: 1,
    });
    if (showPlateCode) {
      textBlocks.push({
        id: 'eyebrow',
        text: `CAT. ${pagePlateLabel}`,
        x: outerX + Math.round(contentW * 0.54),
        y: bannerTextY,
        w: Math.max(36, Math.round(contentW * 0.46) - bannerPadX),
        h: Math.round(monoSz * 1.35),
        fontSize: monoSz,
        lineHeight: Math.round(monoSz * 1.3),
        letterSpacing: 0.85 * scale,
        tier: 'eyebrow',
        align: 'right',
        colorRole: 'onBand',
        maxLines: 1,
      });
    }

    // Bottom 2-row × 3-column ruled specification table
    const row1H = Math.round(24 * scale);
    const row2H = Math.round(22 * scale);
    const tableH = row1H + row2H;
    const tableTop = H - outerBottom - tableH;

    // Double breathing museum mat frame strictly between banner and table
    const frameTop = outerTop + bannerH + Math.round(10 * scale);
    const frameH = Math.max(Math.round(H * 0.36), tableTop - Math.round(10 * scale) - frameTop);
    const matGap = Math.round(4 * scale);
    const innerPad = Math.round(10 * scale);
    chromeElements.push(
      { kind: 'inner-hairline', x: outerX, y: frameTop, w: contentW, h: frameH, colorRole: 'border' },
      {
        kind: 'inner-hairline',
        x: outerX + matGap,
        y: frameTop + matGap,
        w: contentW - matGap * 2,
        h: frameH - matGap * 2,
        colorRole: 'border',
      },
    );

    const { slots, artBounds } = resolveArtBspSlots(
      images,
      {
        x: outerX + innerPad,
        y: frameTop + innerPad,
        w: Math.max(80, contentW - innerPad * 2),
        h: Math.max(80, frameH - innerPad * 2),
      },
      gapPx,
      images.length === 2 ? (allowHorizontalPair ? 'h-2' : 'v-2') : page.bspTopology,
      true,
    );

    // Table rules: 3 horizontal + 2 vertical in row 1
    const c1End = outerX + Math.round(contentW * 0.44);
    const c2End = outerX + Math.round(contentW * 0.7);
    chromeElements.push(
      { kind: 'thick-rule', x: outerX, y: tableTop, w: contentW, h: Math.max(1, Math.round(1.4 * scale)), colorRole: 'accent' },
      { kind: 'line', x: outerX, y: tableTop + row1H, w: contentW, h: ruleT, colorRole: 'border' },
      { kind: 'line', x: outerX, y: tableTop + tableH, w: contentW, h: ruleT, colorRole: 'border' },
      { kind: 'line', x: c1End, y: tableTop, w: ruleT, h: row1H, colorRole: 'border' },
      { kind: 'line', x: c2End, y: tableTop, w: ruleT, h: row1H, colorRole: 'border' },
    );

    const r1TextY = tableTop + Math.round((row1H - titleSz * 1.2) * 0.5);
    const r1MonoY = tableTop + Math.round((row1H - monoSz * 1.2) * 0.5);
    textBlocks.push({
      id: 'moma-cell-title',
      text: title,
      x: outerX + Math.round(2 * scale),
      y: r1TextY,
      w: Math.max(40, c1End - outerX - Math.round(6 * scale)),
      h: Math.round(titleSz * 1.3),
      fontSize: titleSz,
      lineHeight: Math.round(titleSz * 1.2),
      letterSpacing: 0,
      tier: 'title',
      align: 'left',
      colorRole: 'primary',
      maxLines: 1,
    });
    textBlocks.push({
      id: 'moma-cell-aspect',
      text: aspectText,
      x: c1End + Math.round(3 * scale),
      y: r1MonoY,
      w: Math.max(30, c2End - c1End - Math.round(6 * scale)),
      h: Math.round(monoSz * 1.3),
      fontSize: monoSz,
      lineHeight: Math.round(monoSz * 1.2),
      letterSpacing: 0.4 * scale,
      tier: 'meta',
      align: 'center',
      colorRole: 'secondary',
      maxLines: 1,
    });
    textBlocks.push({
      id: 'moma-cell-date',
      text: dateLabel,
      x: c2End + Math.round(3 * scale),
      y: r1MonoY,
      w: Math.max(40, outerX + contentW - c2End - Math.round(5 * scale)),
      h: Math.round(monoSz * 1.3),
      fontSize: monoSz,
      lineHeight: Math.round(monoSz * 1.2),
      letterSpacing: 0.4 * scale,
      tier: 'micro',
      align: 'right',
      colorRole: 'muted',
      maxLines: 1,
    });

    const r2Y = tableTop + row1H + Math.round((row2H - monoSz * 1.2) * 0.5);
    textBlocks.push({
      id: 'moma-row2-right',
      text: `PIXORY · ${images.length > 1 ? `${images.length}P` : 'ARCHIVE'}`,
      x: outerX + Math.round(contentW * 0.44),
      y: r2Y,
      w: Math.round(contentW * 0.56) - Math.round(2 * scale),
      h: Math.round(monoSz * 1.3),
      fontSize: monoSz,
      lineHeight: Math.round(monoSz * 1.2),
      letterSpacing: 0.8 * scale,
      tier: 'micro',
      align: 'right',
      colorRole: 'muted',
      maxLines: 1,
    });

    const dotSz = Math.round(5.2 * scale);
    return {
      architecture,
      cardWidth: W,
      cardHeight: H,
      outerMarginX: outerX,
      outerMarginTop: outerTop,
      outerMarginBottom: outerBottom,
      opticalTopRatio: 0.46,
      opticalBottomRatio: 0.54,
      hiddenPlateTopBoost,
      hiddenPlateBottomBoost,
      artBounds,
      slots,
      chromeElements,
      textBlocks: rawTextBlocks,
      swatchStrip: {
        visible: swatches.length > 0,
        items: swatches,
        x: outerX + Math.round(2 * scale),
        y: tableTop + row1H + Math.round((row2H - dotSz) * 0.5),
        w: Math.round(contentW * 0.4),
        h: dotSz,
        shape: 'dot',
        dotSize: dotSz,
        gap: Math.round(5 * scale),
        align: 'left',
      },
    };
  }

  // Architecture S5: Polaroid Specimen Card (classic thick-bottom collector proportions + Pantone tiles + real HEX codes)
  if (architecture === 'polaroid-specimen') {
    const outerX = minOuterMargin;
    const outerTop = minVerticalTop + hiddenPlateTopBoost;
    const outerBottom = minVerticalMargin + hiddenPlateBottomBoost;
    const contentW = W - outerX * 2;
    const ruleT = Math.max(1, Math.round(0.75 * scale));
    const monoSz = Math.round(7.8 * scale);
    const serifTitleSz = Math.round(16 * scale);

    // Classic Polaroid deep lower plinth (~28% card height)
    const plinthH = Math.round(Math.max(88 * scale, H * 0.25));
    const artZoneH = Math.max(Math.round(H * 0.42), H - outerBottom - plinthH - Math.round(12 * scale) - outerTop);

    let slots: PostcardImageSlot[] = [];
    let artBounds: PostcardRect;
    if (images.length === 2) {
      // Signature Polaroid Specimen dual arrangement: bold upper-left hero + compact lower-right companion
      const pairGap = Math.max(6, Math.round(8 * scale));
      const fitP = (img: ZineImageAsset, mw: number, mh: number) => {
        const r = resolveSafeAspectRatio(img.width, img.height);
        let w = mw;
        let h = w / r;
        if (h > mh) {
          h = mh;
          w = h * r;
        }
        return { w: Math.round(w), h: Math.round(h) };
      };
      const heroBox = fitP(
        images[0],
        Math.round(contentW * (allowHorizontalPair ? 0.66 : 0.9)),
        Math.round(artZoneH * (allowHorizontalPair ? 0.62 : 0.48)),
      );
      const minorBox = fitP(
        images[1],
        Math.round(contentW * (allowHorizontalPair ? 0.48 : 0.86)),
        Math.round(artZoneH * (allowHorizontalPair ? 0.36 : 0.46)),
      );
      const groupH = heroBox.h + pairGap + minorBox.h;
      const topY = outerTop + Math.max(0, Math.round((artZoneH - groupH) * 0.5));
      slots = [
        { imageIndex: 0, x: outerX, y: topY, w: heroBox.w, h: heroBox.h, fit: 'contain', drawFrameBorder: true },
        {
          imageIndex: 1,
          x: outerX + contentW - minorBox.w,
          y: topY + heroBox.h + pairGap,
          w: minorBox.w,
          h: minorBox.h,
          fit: 'contain',
          drawFrameBorder: true,
        },
      ];
      artBounds = { x: outerX, y: topY, w: contentW, h: groupH };
    } else {
      const bsp = resolveArtBspSlots(
        images,
        { x: outerX, y: outerTop, w: contentW, h: artZoneH },
        gapPx,
        page.bspTopology,
        true,
      );
      slots = bsp.slots;
      artBounds = bsp.artBounds;
    }

    // Darkroom easel hairline tightly framing artBounds
    const easelPad = Math.round(3 * scale);
    chromeElements.push({
      kind: 'inner-hairline',
      x: Math.max(2, artBounds.x - easelPad),
      y: Math.max(2, artBounds.y - easelPad),
      w: Math.min(W - 4, artBounds.w + easelPad * 2),
      h: artBounds.h + easelPad * 2,
      colorRole: 'border',
    });

    const plinthTop = artBounds.y + artBounds.h + Math.round(14 * scale);
    let cursorY = plinthTop;
    textBlocks.push({
      id: 'specimen-title',
      text: title,
      x: outerX,
      y: cursorY,
      w: contentW,
      h: Math.round(serifTitleSz * 1.3),
      fontSize: serifTitleSz,
      lineHeight: Math.round(serifTitleSz * 1.2),
      letterSpacing: 0.4 * scale,
      tier: 'serifDisplay',
      align: 'center',
      colorRole: 'primary',
      maxLines: 1,
    });
    cursorY += Math.round(serifTitleSz * 1.45);

    // Crisp short centered archival divider
    const shortRuleW = Math.round(34 * scale);
    chromeElements.push({
      kind: 'line',
      x: Math.round(W * 0.5 - shortRuleW * 0.5),
      y: cursorY,
      w: shortRuleW,
      h: ruleT,
      colorRole: 'border',
    });
    cursorY += Math.round(8 * scale);

    if (showPlateCode) {
      textBlocks.push({
        id: 'eyebrow',
        text: `SPECIMEN  ·  ${pagePlateLabel}  ·  ${aspectText}`,
        x: outerX,
        y: cursorY,
        w: contentW,
        h: Math.round(monoSz * 1.35),
        fontSize: monoSz,
        lineHeight: Math.round(monoSz * 1.25),
        letterSpacing: 1.0 * scale,
        tier: 'eyebrow',
        align: 'center',
        colorRole: 'muted',
        maxLines: 1,
      });
      cursorY += Math.round(monoSz * 1.8);
    }

    // Large museum Pantone pigment swatch tiles + extracted HEX pigment signature line
    const tileSz = Math.round(11 * scale);
    const swatchY = cursorY;
    const hexLine = swatches.slice(0, 3).join('  ·  ');
    if (hexLine) {
      textBlocks.push({
        id: 'specimen-hexes',
        text: hexLine,
        x: outerX,
        y: swatchY + tileSz + Math.round(6 * scale),
        w: contentW,
        h: Math.round(monoSz * 1.35),
        fontSize: Math.round(monoSz * 0.9),
        lineHeight: Math.round(monoSz * 1.2),
        letterSpacing: 0.8 * scale,
        tier: 'micro',
        align: 'center',
        colorRole: 'secondary',
        maxLines: 1,
      });
    }

    return {
      architecture,
      cardWidth: W,
      cardHeight: H,
      outerMarginX: outerX,
      outerMarginTop: outerTop,
      outerMarginBottom: outerBottom,
      opticalTopRatio: 0.34,
      opticalBottomRatio: 0.66,
      hiddenPlateTopBoost,
      hiddenPlateBottomBoost,
      artBounds,
      slots,
      chromeElements,
      textBlocks: rawTextBlocks,
      swatchStrip: {
        visible: swatches.length > 0,
        items: swatches,
        x: outerX,
        y: swatchY,
        w: contentW,
        h: tileSz,
        shape: 'tile',
        dotSize: tileSz,
        gap: Math.round(6 * scale),
        align: 'center',
      },
    };
  }

  // Architecture A: Contact Film Strip (darkroom proof strip with top/bottom sprocket ticks; supports 1..6 frames)
  if (architecture === 'contact-film-strip') {
    const outerX = minOuterMargin;
    const bandH = Math.round(H * 0.085);
    const topBandBaseY = topSafePx > 0 ? topSafePx : 0;
    const sprocketW = Math.max(4, Math.round(7 * scale));
    const sprocketH = Math.max(3, Math.round(4.5 * scale));
    const sprocketCount = 9;
    const sprocketSpan = W - outerX * 2;
    for (let i = 0; i < sprocketCount; i += 1) {
      const sx = Math.round(outerX + (i / (sprocketCount - 1)) * (sprocketSpan - sprocketW));
      chromeElements.push({
        kind: 'sprocket',
        x: sx,
        y: topBandBaseY + Math.round(bandH * 0.36),
        w: sprocketW,
        h: sprocketH,
        colorRole: 'border',
      });
      chromeElements.push({
        kind: 'sprocket',
        x: sx,
        y: H - Math.round(bandH * 0.36) - sprocketH,
        w: sprocketW,
        h: sprocketH,
        colorRole: 'border',
      });
    }

    const monoSz = Math.round(8.2 * scale);
    const titleSz = Math.round(11 * scale);
    const artTop = topBandBaseY + bandH + Math.round(10 * scale) + hiddenPlateTopBoost;
    const footerH = Math.round((showPlateCode ? 34 : 20) * scale);
    const artBottomLimit = H - bandH - footerH - gutter - hiddenPlateBottomBoost;
    const artZone: PostcardRect = {
      x: outerX,
      y: artTop,
      w: W - outerX * 2,
      h: Math.max(Math.round(H * 0.42), artBottomLimit - artTop),
    };
    const { slots, artBounds } = resolveArtBspSlots(
      images,
      artZone,
      Math.max(gapPx, Math.round(8 * scale)),
      page.bspTopology,
      true,
    );

    const textY = artBounds.y + artBounds.h + Math.round(12 * scale);
    if (showPlateCode) {
      textBlocks.push({
        id: 'film-code',
        text: `${pagePlateLabel}  ·  35MM CONTACT PROOF`,
        x: outerX,
        y: textY,
        w: W - outerX * 2,
        h: Math.round(monoSz * 1.4),
        fontSize: monoSz,
        lineHeight: Math.round(monoSz * 1.3),
        letterSpacing: 1.2 * scale,
        tier: 'eyebrow',
        align: 'left',
        colorRole: 'muted',
        maxLines: 1,
      });
    }
    textBlocks.push({
      id: 'film-title',
      text: `${title}  ·  ${dateLabel}`,
      x: outerX,
      y: showPlateCode ? textY + Math.round(monoSz * 1.55) : textY,
      w: W - outerX * 2,
      h: Math.round(titleSz * 1.4),
      fontSize: titleSz,
      lineHeight: Math.round(titleSz * 1.3),
      letterSpacing: 0.4 * scale,
      tier: 'title',
      align: 'left',
      colorRole: 'primary',
      maxLines: 1,
    });

    return {
      architecture,
      cardWidth: W,
      cardHeight: H,
      outerMarginX: outerX,
      outerMarginTop: bandH + hiddenPlateTopBoost,
      outerMarginBottom: bandH + hiddenPlateBottomBoost,
      opticalTopRatio: 0.44,
      opticalBottomRatio: 0.56,
      hiddenPlateTopBoost,
      hiddenPlateBottomBoost,
      artBounds,
      slots,
      chromeElements,
      textBlocks: rawTextBlocks,
      swatchStrip: {
        visible: swatches.length > 0,
        items: swatches,
        x: W - outerX - Math.round(78 * scale),
        y: textY + Math.round(2 * scale),
        w: Math.round(78 * scale),
        h: Math.round(5 * scale),
        shape: 'bar',
        dotSize: Math.round(5.5 * scale),
        gap: Math.round(4 * scale),
        align: 'right',
      },
    };
  }

  // Architecture B: Museum Exhibition Collector Card (top double rule + oversized serif ordinal + archival stamp)
  if (architecture === 'museum-exhibition-card') {
    const outerX = minOuterMargin;
    const outerTop = minVerticalTop + hiddenPlateTopBoost;
    const outerBottom = minVerticalMargin + hiddenPlateBottomBoost;
    const contentW = W - outerX * 2;
    const monoSz = Math.round(8.2 * scale);
    const titleSz = Math.round(11.5 * scale);
    const ordinalSz = Math.round(30 * scale);
    const headerH = showPlateCode ? Math.round(24 * scale) : Math.round(10 * scale);

    chromeElements.push({
      kind: 'line',
      x: outerX,
      y: outerTop,
      w: contentW,
      h: Math.max(1, Math.round(1 * scale)),
      colorRole: 'border',
    });
    if (showPlateCode) {
      textBlocks.push({
        id: 'exhibition-eyebrow',
        text: `EXHIBITION · ${pagePlateLabel}`,
        x: outerX,
        y: outerTop + Math.round(6 * scale),
        w: contentW,
        h: Math.round(monoSz * 1.4),
        fontSize: monoSz,
        lineHeight: Math.round(monoSz * 1.25),
        letterSpacing: 1.3 * scale,
        tier: 'eyebrow',
        align: 'left',
        colorRole: 'muted',
        maxLines: 1,
      });
    }
    chromeElements.push({
      kind: 'line',
      x: outerX,
      y: outerTop + headerH,
      w: contentW,
      h: Math.max(1, Math.round(0.6 * scale)),
      colorRole: 'border',
    });

    const footerH = Math.round(52 * scale);
    const artTop = outerTop + headerH + Math.round(14 * scale);
    const artMaxH = Math.max(Math.round(H * 0.42), H - outerBottom - footerH - gutter - artTop);
    const { slots, artBounds } = resolveArtBspSlots(
      images,
      { x: outerX, y: artTop, w: contentW, h: artMaxH },
      gapPx,
      page.bspTopology,
      true,
    );

    const footTop = artBounds.y + artBounds.h + gutter;
    const ordinalW = Math.round(48 * scale);
    const ordinalText = String(page.pageNumber ?? 1).padStart(2, '0');
    textBlocks.push({
      id: 'exhibition-ordinal',
      text: ordinalText,
      x: outerX,
      y: footTop - Math.round(3 * scale),
      w: ordinalW,
      h: Math.round(ordinalSz * 1.1),
      fontSize: ordinalSz,
      lineHeight: Math.round(ordinalSz * 1.05),
      letterSpacing: -0.5 * scale,
      tier: 'serifDisplay',
      align: 'left',
      colorRole: 'primary',
      maxLines: 1,
    });
    textBlocks.push({
      id: 'exhibition-title',
      text: title,
      x: outerX + ordinalW + Math.round(8 * scale),
      y: footTop,
      w: contentW - ordinalW - Math.round(8 * scale),
      h: Math.round(titleSz * 1.45),
      fontSize: titleSz,
      lineHeight: Math.round(titleSz * 1.3),
      letterSpacing: 0.1 * scale,
      tier: 'title',
      align: 'left',
      colorRole: 'primary',
      maxLines: 1,
    });
    textBlocks.push({
      id: 'exhibition-meta',
      text: resolvedMetaLine,
      x: outerX + ordinalW + Math.round(8 * scale),
      y: footTop + Math.round(titleSz * 1.65),
      w: contentW - ordinalW - Math.round(8 * scale),
      h: Math.round(monoSz * 1.4),
      fontSize: monoSz,
      lineHeight: Math.round(monoSz * 1.25),
      letterSpacing: 0.6 * scale,
      tier: 'meta',
      align: 'left',
      colorRole: 'secondary',
      maxLines: 1,
    });

    return {
      architecture,
      cardWidth: W,
      cardHeight: H,
      outerMarginX: outerX,
      outerMarginTop: outerTop,
      outerMarginBottom: outerBottom,
      opticalTopRatio: 0.43,
      opticalBottomRatio: 0.57,
      hiddenPlateTopBoost,
      hiddenPlateBottomBoost,
      artBounds,
      slots,
      chromeElements,
      textBlocks: rawTextBlocks,
      swatchStrip: {
        visible: swatches.length > 0,
        items: swatches,
        x: outerX + ordinalW + Math.round(8 * scale),
        y: footTop + Math.round(titleSz * 1.65 + monoSz * 1.65),
        w: contentW - ordinalW - Math.round(8 * scale),
        h: Math.round(5.5 * scale),
        shape: 'dot',
        dotSize: Math.round(5.5 * scale),
        gap: Math.round(6 * scale),
        align: 'left',
      },
    };
  }

  // Architecture C: Archival Frame (museum perimeter hairline + 4 corner registration ticks + 2-col Swiss spec table)
  if (architecture === 'archival-frame') {
    const outerX = minOuterMargin;
    const outerTop = minVerticalTop + hiddenPlateTopBoost;
    const outerBottom = minVerticalMargin + hiddenPlateBottomBoost;
    const frameW = W - outerX * 2;
    const frameH = H - outerTop - outerBottom;
    const pad = Math.round(11 * scale);
    const inX = outerX + pad;
    const inW = Math.max(120, frameW - pad * 2);
    const ruleT = Math.max(1, Math.round(0.8 * scale));
    const tickLen = Math.round(8 * scale);
    const tickT = Math.max(1, Math.round(1.1 * scale));

    // Perimeter inner frame + 4 corner architectural registration L-marks
    chromeElements.push(
      { kind: 'inner-hairline', x: outerX, y: outerTop, w: frameW, h: frameH, colorRole: 'border' },
      // Top-left L
      { kind: 'line', x: outerX, y: outerTop, w: tickLen, h: tickT, colorRole: 'border' },
      { kind: 'line', x: outerX, y: outerTop, w: tickT, h: tickLen, colorRole: 'border' },
      // Top-right L
      { kind: 'line', x: outerX + frameW - tickLen, y: outerTop, w: tickLen, h: tickT, colorRole: 'border' },
      { kind: 'line', x: outerX + frameW - tickT, y: outerTop, w: tickT, h: tickLen, colorRole: 'border' },
      // Bottom-left L
      { kind: 'line', x: outerX, y: outerTop + frameH - tickT, w: tickLen, h: tickT, colorRole: 'border' },
      { kind: 'line', x: outerX, y: outerTop + frameH - tickLen, w: tickT, h: tickLen, colorRole: 'border' },
      // Bottom-right L
      { kind: 'line', x: outerX + frameW - tickLen, y: outerTop + frameH - tickT, w: tickLen, h: tickT, colorRole: 'border' },
      { kind: 'line', x: outerX + frameW - tickT, y: outerTop + frameH - tickLen, w: tickT, h: tickLen, colorRole: 'border' },
    );

    const monoSz = Math.round(8 * scale);
    const titleSz = Math.round(11.5 * scale);
    const headerH = showPlateCode ? Math.round(18 * scale) : Math.round(6 * scale);
    const headerY = outerTop + pad;

    if (showPlateCode) {
      textBlocks.push({
        id: 'eyebrow',
        text: 'PIXORY ARCHIVE',
        x: inX,
        y: headerY,
        w: Math.round(inW * 0.56),
        h: Math.round(monoSz * 1.4),
        fontSize: monoSz,
        lineHeight: Math.round(monoSz * 1.25),
        letterSpacing: 1.3 * scale,
        tier: 'eyebrow',
        align: 'left',
        colorRole: 'muted',
        maxLines: 1,
      });
      textBlocks.push({
        id: 'frame-plate',
        text: pagePlateLabel,
        x: inX + Math.round(inW * 0.58),
        y: headerY,
        w: Math.round(inW * 0.42),
        h: Math.round(monoSz * 1.4),
        fontSize: monoSz,
        lineHeight: Math.round(monoSz * 1.25),
        letterSpacing: 1.0 * scale,
        tier: 'eyebrow',
        align: 'right',
        colorRole: 'secondary',
        maxLines: 1,
      });
    }
    chromeElements.push({
      kind: 'line',
      x: inX,
      y: headerY + headerH,
      w: inW,
      h: ruleT,
      colorRole: 'border',
    });

    const tableH = Math.round(40 * scale);
    const tableTop = outerTop + frameH - pad - tableH;
    const artTop = headerY + headerH + Math.round(11 * scale);
    const artZoneH = Math.max(Math.round(H * 0.36), tableTop - Math.round(11 * scale) - artTop);
    const { slots, artBounds } = resolveArtBspSlots(
      images,
      { x: inX, y: artTop, w: inW, h: artZoneH },
      gapPx,
      page.bspTopology,
      true,
    );

    // Bottom 2-column Swiss specification table
    const colDividerX = inX + Math.round(inW * 0.54);
    chromeElements.push(
      { kind: 'line', x: inX, y: tableTop, w: inW, h: ruleT, colorRole: 'border' },
      {
        kind: 'line',
        x: colDividerX,
        y: tableTop + Math.round(5 * scale),
        w: ruleT,
        h: tableH - Math.round(5 * scale),
        colorRole: 'border',
      },
    );

    const cellY = tableTop + Math.round(7 * scale);
    const leftW = Math.max(60, colDividerX - inX - Math.round(8 * scale));
    const rightX = colDividerX + Math.round(8 * scale);
    const rightW = Math.max(60, inX + inW - rightX);

    textBlocks.push({
      id: 'frame-title',
      text: title,
      x: inX,
      y: cellY,
      w: leftW,
      h: Math.round(titleSz * 1.4),
      fontSize: titleSz,
      lineHeight: Math.round(titleSz * 1.25),
      letterSpacing: 0.1 * scale,
      tier: 'title',
      align: 'left',
      colorRole: 'primary',
      maxLines: 1,
    });
    textBlocks.push({
      id: 'frame-sub',
      text: curatedArtworkTitle ? ipName : `VOL.01  ·  EDITION`,
      x: inX,
      y: cellY + Math.round(titleSz * 1.55),
      w: leftW,
      h: Math.round(monoSz * 1.4),
      fontSize: monoSz,
      lineHeight: Math.round(monoSz * 1.25),
      letterSpacing: 0.7 * scale,
      tier: 'micro',
      align: 'left',
      colorRole: 'muted',
      maxLines: 1,
    });
    textBlocks.push({
      id: 'frame-spec',
      text: resolvedDateSpecLine,
      x: rightX,
      y: cellY + Math.round(1 * scale),
      w: rightW,
      h: Math.round(monoSz * 1.4),
      fontSize: monoSz,
      lineHeight: Math.round(monoSz * 1.25),
      letterSpacing: 0.5 * scale,
      tier: 'meta',
      align: 'right',
      colorRole: 'secondary',
      maxLines: 1,
    });

    const barDotSz = Math.round(5 * scale);
    return {
      architecture,
      cardWidth: W,
      cardHeight: H,
      outerMarginX: outerX,
      outerMarginTop: outerTop,
      outerMarginBottom: outerBottom,
      opticalTopRatio: 0.45,
      opticalBottomRatio: 0.55,
      hiddenPlateTopBoost,
      hiddenPlateBottomBoost,
      artBounds,
      slots,
      chromeElements,
      textBlocks: rawTextBlocks,
      swatchStrip: {
        visible: swatches.length > 0,
        items: swatches,
        x: rightX,
        y: cellY + Math.round(titleSz * 1.65),
        w: rightW,
        h: Math.max(4, Math.round(barDotSz * 0.75)),
        shape: 'bar',
        dotSize: barDotSz,
        gap: Math.round(3.5 * scale),
        align: 'right',
      },
    };
  }

  // Architecture D: Gallery Magazine Folio (oversized top-left serif No.XX masthead + asymmetric 2-col colophon)
  if (architecture === 'gallery-magazine') {
    const outerX = minOuterMargin;
    const outerTop = minVerticalTop + hiddenPlateTopBoost;
    const outerBottom = minVerticalMargin + hiddenPlateBottomBoost;
    const contentW = W - outerX * 2;
    const monoSz = Math.round(8 * scale);
    const titleSz = Math.round(12.5 * scale);
    const serifSz = Math.round(25 * scale);
    const ruleT = Math.max(1, Math.round(0.9 * scale));

    const mastheadH = Math.round(34 * scale);
    const ordinalLabel = `No.${String(page.pageNumber ?? 1).padStart(2, '0')}`;
    textBlocks.push({
      id: 'mag-ordinal',
      text: ordinalLabel,
      x: outerX,
      y: outerTop - Math.round(2 * scale),
      w: Math.round(contentW * 0.44),
      h: Math.round(serifSz * 1.15),
      fontSize: serifSz,
      lineHeight: Math.round(serifSz * 1.05),
      letterSpacing: -0.4 * scale,
      tier: 'serifDisplay',
      align: 'left',
      colorRole: 'primary',
      maxLines: 1,
    });

    const mastRightX = outerX + Math.round(contentW * 0.44);
    const mastRightW = contentW - Math.round(contentW * 0.44);
    if (showPlateCode) {
      textBlocks.push({
        id: 'eyebrow',
        text: `MONOGRAPH  ·  ${pagePlateLabel}`,
        x: mastRightX,
        y: outerTop + Math.round(3 * scale),
        w: mastRightW,
        h: Math.round(monoSz * 1.35),
        fontSize: monoSz,
        lineHeight: Math.round(monoSz * 1.25),
        letterSpacing: 1.0 * scale,
        tier: 'eyebrow',
        align: 'right',
        colorRole: 'muted',
        maxLines: 1,
      });
    }
    textBlocks.push({
      id: 'mag-date',
      text: resolvedDateSpecLine,
      x: mastRightX,
      y: outerTop + Math.round((showPlateCode ? 15 : 9) * scale),
      w: mastRightW,
      h: Math.round(monoSz * 1.35),
      fontSize: monoSz,
      lineHeight: Math.round(monoSz * 1.25),
      letterSpacing: 0.6 * scale,
      tier: 'meta',
      align: 'right',
      colorRole: 'secondary',
      maxLines: 1,
    });
    chromeElements.push({
      kind: 'line',
      x: outerX,
      y: outerTop + mastheadH,
      w: contentW,
      h: ruleT,
      colorRole: 'border',
    });

    const footH = Math.round(38 * scale);
    const footTop = H - outerBottom - footH;
    const artTop = outerTop + mastheadH + Math.round(12 * scale);
    const artZoneH = Math.max(Math.round(H * 0.38), footTop - Math.round(12 * scale) - artTop);
    const { slots, artBounds } = resolveArtBspSlots(
      images,
      { x: outerX, y: artTop, w: contentW, h: artZoneH },
      gapPx,
      images.length === 2 ? (allowHorizontalPair ? 'h-2' : 'v-2') : page.bspTopology,
      true,
    );

    chromeElements.push({
      kind: 'line',
      x: outerX,
      y: footTop,
      w: contentW,
      h: Math.max(1, Math.round(0.6 * scale)),
      colorRole: 'border',
    });

    const footTextY = footTop + Math.round(7 * scale);
    const footLeftW = Math.round(contentW * 0.58);
    const footRightX = outerX + footLeftW + Math.round(8 * scale);
    const footRightW = Math.max(50, contentW - footLeftW - Math.round(8 * scale));

    textBlocks.push({
      id: 'mag-title',
      text: title,
      x: outerX,
      y: footTextY,
      w: footLeftW,
      h: Math.round(titleSz * 1.4),
      fontSize: titleSz,
      lineHeight: Math.round(titleSz * 1.25),
      letterSpacing: -0.1 * scale,
      tier: 'title',
      align: 'left',
      colorRole: 'primary',
      maxLines: 1,
    });
    textBlocks.push({
      id: 'mag-sub',
      text: curatedArtworkTitle ? `${ipName} · ARCHIVE` : 'PIXORY EDITION',
      x: outerX,
      y: footTextY + Math.round(titleSz * 1.45),
      w: footLeftW,
      h: Math.round(monoSz * 1.35),
      fontSize: monoSz,
      lineHeight: Math.round(monoSz * 1.25),
      letterSpacing: 0.7 * scale,
      tier: 'micro',
      align: 'left',
      colorRole: 'muted',
      maxLines: 1,
    });
    textBlocks.push({
      id: 'mag-tag',
      text: `${images.length > 1 ? `0${images.length}P` : 'SOLO'}`,
      x: footRightX,
      y: footTextY + Math.round(titleSz * 1.45),
      w: footRightW,
      h: Math.round(monoSz * 1.35),
      fontSize: monoSz,
      lineHeight: Math.round(monoSz * 1.25),
      letterSpacing: 0.8 * scale,
      tier: 'micro',
      align: 'right',
      colorRole: 'secondary',
      maxLines: 1,
    });

    const dotSz = Math.round(5.2 * scale);
    return {
      architecture,
      cardWidth: W,
      cardHeight: H,
      outerMarginX: outerX,
      outerMarginTop: outerTop,
      outerMarginBottom: outerBottom,
      opticalTopRatio: 0.44,
      opticalBottomRatio: 0.56,
      hiddenPlateTopBoost,
      hiddenPlateBottomBoost,
      artBounds,
      slots,
      chromeElements,
      textBlocks: rawTextBlocks,
      swatchStrip: {
        visible: swatches.length > 0,
        items: swatches,
        x: footRightX,
        y: footTextY + Math.round(3 * scale),
        w: footRightW,
        h: dotSz,
        shape: 'dot',
        dotSize: dotSz,
        gap: Math.round(5 * scale),
        align: 'right',
      },
    };
  }

  // Architecture E: Redesigned Diagonal Staggered Diptych Folio (exclusively for 2-image spreads — dramatic magazine composition)
  if (architecture === 'diptych-folio' && images.length === 2) {
    const outerX = minOuterMargin;
    const outerTop = minVerticalTop + hiddenPlateTopBoost;
    const outerBottom = minVerticalMargin + hiddenPlateBottomBoost;
    const contentW = W - outerX * 2;
    const contentH = H - outerTop - outerBottom;
    const monoSz = Math.round(8 * scale);
    const titleSz = Math.round(12 * scale);
    const serifSz = Math.round(28 * scale);
    const vGap = Math.max(Math.round(14 * scale), 14);
    const hGap = Math.max(Math.round(10 * scale), 10);

    const fitBox = (img: ZineImageAsset, maxW: number, maxH: number) => {
      const r = resolveSafeAspectRatio(img.width, img.height);
      let w = maxW;
      let h = w / r;
      if (h > maxH) {
        h = maxH;
        w = h * r;
      }
      return { w: Math.round(w), h: Math.round(h) };
    };

    const rowMaxH = Math.floor((contentH - vGap) * 0.48);
    const slotMaxW = Math.round(contentW * (allowHorizontalPair ? 0.61 : 0.78));
    const box0 = fitBox(images[0], slotMaxW, rowMaxH);
    const box1 = fitBox(images[1], slotMaxW, rowMaxH);

    const totalH = box0.h + vGap + box1.h;
    const startY = outerTop + Math.max(0, Math.round((contentH - totalH) * 0.46));

    const slot0: PostcardImageSlot = {
      imageIndex: 0,
      x: outerX,
      y: startY,
      w: box0.w,
      h: box0.h,
      fit: 'contain',
      drawFrameBorder: true,
    };
    const slot1: PostcardImageSlot = {
      imageIndex: 1,
      x: outerX + contentW - box1.w,
      y: startY + box0.h + vGap,
      w: box1.w,
      h: box1.h,
      fit: 'contain',
      drawFrameBorder: true,
    };
    const slots = [slot0, slot1];
    const artBounds: PostcardRect = {
      x: outerX,
      y: startY,
      w: contentW,
      h: totalH,
    };

    // Architectural spine-seam strictly inside horizontal gutter (never slices either artwork)
    const seamH = Math.max(1, Math.round(0.75 * scale));
    chromeElements.push({
      kind: 'spine-seam',
      x: outerX,
      y: startY + box0.h + Math.round((vGap - seamH) * 0.5),
      w: contentW,
      h: seamH,
      colorRole: 'border',
    });

    // Top-right editorial quadrant (right of slot0, strictly above slot1)
    const trX = slot0.x + slot0.w + hGap;
    const trW = outerX + contentW - trX;
    const trTallEnough = box0.h >= Math.round(60 * scale);
    const ordinalText = String(page.pageNumber ?? 1).padStart(2, '0');

    if (trW >= Math.round(56 * scale) && trTallEnough) {
      let trY = slot0.y;
      textBlocks.push({
        id: 'diptych-ordinal',
        text: ordinalText,
        x: trX,
        y: trY,
        w: trW,
        h: Math.round(serifSz * 1.1),
        fontSize: serifSz,
        lineHeight: Math.round(serifSz * 1.05),
        letterSpacing: -0.5 * scale,
        tier: 'serifDisplay',
        align: 'right',
        colorRole: 'primary',
        maxLines: 1,
      });
      trY += Math.round(serifSz * 1.15);
      if (showPlateCode && trY + Math.round(monoSz * 1.4) <= slot0.y + slot0.h) {
        textBlocks.push({
          id: 'eyebrow',
          text: pagePlateLabel,
          x: trX,
          y: trY,
          w: trW,
          h: Math.round(monoSz * 1.4),
          fontSize: monoSz,
          lineHeight: Math.round(monoSz * 1.25),
          letterSpacing: 0.9 * scale,
          tier: 'eyebrow',
          align: 'right',
          colorRole: 'muted',
          maxLines: 1,
        });
        trY += Math.round(monoSz * 1.6);
      }
      if (trY + Math.round(monoSz * 1.4) <= slot0.y + slot0.h) {
        textBlocks.push({
          id: 'diptych-date',
          text: dateLabel,
          x: trX,
          y: trY,
          w: trW,
          h: Math.round(monoSz * 1.4),
          fontSize: monoSz,
          lineHeight: Math.round(monoSz * 1.25),
          letterSpacing: 0.5 * scale,
          tier: 'micro',
          align: 'right',
          colorRole: 'secondary',
          maxLines: 1,
        });
      }
    } else if (startY - outerTop >= Math.round(24 * scale)) {
      // Ultra-wide panoramic fallback: place crisp top header cleanly above slot0
      if (showPlateCode) {
        textBlocks.push({
          id: 'eyebrow',
          text: `${pagePlateLabel}  ·  DIPTYCH`,
          x: outerX,
          y: outerTop,
          w: contentW,
          h: Math.round(monoSz * 1.4),
          fontSize: monoSz,
          lineHeight: Math.round(monoSz * 1.25),
          letterSpacing: 1.0 * scale,
          tier: 'eyebrow',
          align: 'left',
          colorRole: 'muted',
          maxLines: 1,
        });
      }
    }

    // Bottom-left editorial quadrant (left of slot1, strictly below slot0)
    const blW = slot1.x - outerX - hGap;
    const blTallEnough = box1.h >= Math.round(58 * scale);
    const barDotSz = Math.round(5 * scale);
    let swatchStrip: PostcardSwatchStrip = {
      visible: false,
      items: swatches,
      x: outerX,
      y: slot1.y,
      w: Math.max(40, blW),
      h: Math.max(4, Math.round(barDotSz * 0.7)),
      shape: 'bar',
      dotSize: barDotSz,
      gap: Math.round(3.5 * scale),
      align: 'left',
    };

    if (blW >= Math.round(64 * scale) && blTallEnough) {
      const colH = Math.round(titleSz * 1.55 + monoSz * 1.55 + barDotSz + 10 * scale);
      const blStartY = Math.max(slot1.y, slot1.y + slot1.h - colH);
      textBlocks.push({
        id: 'diptych-title',
        text: title,
        x: outerX,
        y: blStartY,
        w: blW,
        h: Math.round(titleSz * 1.45),
        fontSize: titleSz,
        lineHeight: Math.round(titleSz * 1.25),
        letterSpacing: -0.1 * scale,
        tier: 'title',
        align: 'left',
        colorRole: 'primary',
        maxLines: 1,
      });
      textBlocks.push({
        id: 'diptych-meta',
        text: `${aspectText} · 02P`,
        x: outerX,
        y: blStartY + Math.round(titleSz * 1.5),
        w: blW,
        h: Math.round(monoSz * 1.4),
        fontSize: monoSz,
        lineHeight: Math.round(monoSz * 1.25),
        letterSpacing: 0.5 * scale,
        tier: 'meta',
        align: 'left',
        colorRole: 'secondary',
        maxLines: 1,
      });
      swatchStrip = {
        ...swatchStrip,
        visible: swatches.length > 0,
        y: blStartY + Math.round(titleSz * 1.5 + monoSz * 1.75),
      };
    } else if (H - outerBottom - (startY + totalH) >= Math.round(32 * scale)) {
      const footY = startY + totalH + Math.round(10 * scale);
      textBlocks.push({
        id: 'diptych-title',
        text: title,
        x: outerX,
        y: footY,
        w: contentW,
        h: Math.round(titleSz * 1.4),
        fontSize: titleSz,
        lineHeight: Math.round(titleSz * 1.25),
        letterSpacing: 0,
        tier: 'title',
        align: 'left',
        colorRole: 'primary',
        maxLines: 1,
      });
      swatchStrip = {
        ...swatchStrip,
        visible: swatches.length > 0,
        x: outerX,
        y: footY + Math.round(titleSz * 1.55),
        w: contentW,
      };
    }

    return {
      architecture,
      cardWidth: W,
      cardHeight: H,
      outerMarginX: outerX,
      outerMarginTop: outerTop,
      outerMarginBottom: outerBottom,
      opticalTopRatio: 0.46,
      opticalBottomRatio: 0.54,
      hiddenPlateTopBoost,
      hiddenPlateBottomBoost,
      artBounds,
      slots,
      chromeElements,
      textBlocks: rawTextBlocks,
      swatchStrip,
    };
  }

  if (architecture === 'swiss-index') {
    const outerX = minOuterMargin;
    const outerTop = minVerticalTop + hiddenPlateTopBoost;
    const outerBottom = minVerticalMargin + hiddenPlateBottomBoost;
    const contentH = H - outerTop - outerBottom;
    const contentW = W - outerX * 2;
    const isWidePair =
      images.length === 2 &&
      (resolveSafeAspectRatio(images[0].width, images[0].height) +
        resolveSafeAspectRatio(images[1].width, images[1].height)) *
        0.5 >
        1.15;
    const leftColW = Math.round(contentW * (isWidePair ? 0.24 : 0.34));
    const colGutter = Math.max(gutter, Math.round(14 * scale));
    const rightZone: PostcardRect = {
      x: outerX + leftColW + colGutter,
      y: outerTop,
      w: contentW - leftColW - colGutter,
      h: contentH,
    };

    chromeElements.push({
      kind: 'line',
      x: outerX + leftColW + Math.round(colGutter * 0.45),
      y: outerTop,
      w: Math.max(1, Math.round(0.75 * scale)),
      h: contentH,
      colorRole: 'border',
    });

    const bsp = resolveArtBspSlots(
      images,
      rightZone,
      gapPx,
      isWidePair ? 'v-2' : page.bspTopology,
      true,
    );

    const monoSz = Math.round(8.5 * scale);
    const titleSz = Math.round(12.5 * scale);
    let cursorY = outerTop + Math.round(4 * scale);

    if (showPlateCode) {
      textBlocks.push({
        id: 'eyebrow',
        text: pagePlateLabel,
        x: outerX,
        y: cursorY,
        w: leftColW,
        h: Math.round(monoSz * 1.4),
        fontSize: monoSz,
        lineHeight: Math.round(monoSz * 1.3),
        letterSpacing: 0.9 * scale,
        tier: 'eyebrow',
        align: 'left',
        colorRole: 'muted',
        maxLines: 1,
      });
      cursorY += Math.round(monoSz * 2.1);
    }

    textBlocks.push({
      id: 'title',
      text: title,
      x: outerX,
      y: cursorY,
      w: leftColW,
      h: Math.round(titleSz * 2.7),
      fontSize: titleSz,
      lineHeight: Math.round(titleSz * 1.3),
      letterSpacing: -0.15 * scale,
      tier: 'title',
      align: 'left',
      colorRole: 'primary',
      maxLines: 2,
    });

    const bottomY = H - outerBottom - Math.round(monoSz * 3.1);
    const dotSize = Math.round(5.5 * scale);
    const dotGap = Math.round(4 * scale);
    const swatchStrip: PostcardSwatchStrip = {
      visible: swatches.length > 0,
      items: swatches,
      x: outerX,
      y: bottomY - Math.round(dotSize + 10 * scale),
      w: leftColW,
      h: dotSize,
      shape: 'bar',
      dotSize,
      gap: dotGap,
      align: 'left',
    };

    textBlocks.push({
      id: 'meta-ip',
      text: curatedArtworkTitle ? ipName : `${aspectText} · ${dateLabel}`,
      x: outerX,
      y: bottomY,
      w: leftColW,
      h: Math.round(monoSz * 1.4),
      fontSize: monoSz,
      lineHeight: Math.round(monoSz * 1.3),
      letterSpacing: 0.6 * scale,
      tier: 'meta',
      align: 'left',
      colorRole: 'secondary',
      maxLines: 1,
    });

    textBlocks.push({
      id: 'meta-date',
      text: `${aspectText} · ${dateLabel}`,
      x: outerX,
      y: bottomY + Math.round(monoSz * 1.55),
      w: leftColW,
      h: Math.round(monoSz * 1.4),
      fontSize: monoSz,
      lineHeight: Math.round(monoSz * 1.3),
      letterSpacing: 0.5 * scale,
      tier: 'micro',
      align: 'left',
      colorRole: 'muted',
      maxLines: 1,
    });

    return {
      architecture,
      cardWidth: W,
      cardHeight: H,
      outerMarginX: outerX,
      outerMarginTop: outerTop,
      outerMarginBottom: outerBottom,
      opticalTopRatio: 0.5,
      opticalBottomRatio: 0.5,
      hiddenPlateTopBoost,
      hiddenPlateBottomBoost,
      artBounds: bsp.artBounds,
      slots: bsp.slots,
      chromeElements,
      textBlocks: rawTextBlocks,
      swatchStrip,
    };
  }

  if (architecture === 'cinema-letterbox') {
    const outerX = minOuterMargin;
    const bandH = Math.round(H * 0.105);
    const topBandH = Math.max(bandH, topSafePx);
    chromeElements.push(
      { kind: 'band', x: 0, y: 0, w: W, h: topBandH, colorRole: 'letterbox' },
      { kind: 'band', x: 0, y: H - bandH, w: W, h: bandH, colorRole: 'letterbox' },
    );

    const monoSz = Math.round(8.5 * scale);
    const titleSz = Math.round(12 * scale);
    if (showPlateCode) {
      textBlocks.push({
        id: 'cinema-top-stamp',
        text: `PIXORY CINEMA  ·  ${pagePlateLabel}`,
        x: outerX,
        y: Math.max(
          Math.round((topBandH - monoSz * 1.25) * 0.5),
          topSafePx > 0 ? topSafePx - Math.round(monoSz * 2.2) : 0,
        ),
        w: W - outerX * 2,
        h: Math.round(monoSz * 1.35),
        fontSize: Math.round(monoSz * 0.92),
        lineHeight: Math.round(monoSz * 1.2),
        letterSpacing: 1.4 * scale,
        tier: 'micro',
        align: 'center',
        colorRole: 'onBand',
        maxLines: 1,
      });
    }
    const captionBlockH = Math.round(titleSz * 1.4 + monoSz * 1.6 + (showPlateCode ? plateReserveH : 0));
    const innerTop = topBandH + Math.round(12 * scale) + hiddenPlateTopBoost;
    const innerBottom = H - bandH - Math.round(12 * scale) - hiddenPlateBottomBoost;
    const artZoneMaxH = Math.max(80, innerBottom - innerTop - gutter - captionBlockH);

    // Solve BSP inside max box, then apply subtle 44/56 optical centering within free slack
    const rawBsp = resolveArtBspSlots(
      images,
      { x: outerX, y: innerTop, w: W - outerX * 2, h: artZoneMaxH },
      gapPx,
      page.bspTopology,
      true,
    );
    const slack = Math.max(0, innerBottom - innerTop - captionBlockH - gutter - rawBsp.artBounds.h);
    const topShift = Math.round(slack * 0.44);
    const dy = innerTop + topShift - rawBsp.artBounds.y;
    const slots = rawBsp.slots.map((s) => ({ ...s, y: s.y + dy }));
    const artBounds = { ...rawBsp.artBounds, y: rawBsp.artBounds.y + dy };

    const captionY = artBounds.y + artBounds.h + gutter;
    if (showPlateCode) {
      textBlocks.push({
        id: 'eyebrow',
        text: pagePlateLabel,
        x: outerX,
        y: captionY,
        w: W - outerX * 2,
        h: Math.round(monoSz * 1.4),
        fontSize: monoSz,
        lineHeight: Math.round(monoSz * 1.3),
        letterSpacing: 1.2 * scale,
        tier: 'eyebrow',
        align: 'center',
        colorRole: 'muted',
        maxLines: 1,
      });
    }

    const titleY = captionY + (showPlateCode ? Math.round(monoSz * 1.7) : 0);
    textBlocks.push({
      id: 'title',
      text: title,
      x: outerX,
      y: titleY,
      w: W - outerX * 2,
      h: Math.round(titleSz * 1.45),
      fontSize: titleSz,
      lineHeight: Math.round(titleSz * 1.3),
      letterSpacing: 0.2 * scale,
      tier: 'title',
      align: 'center',
      colorRole: 'primary',
      maxLines: 1,
    });

    const metaY = titleY + Math.round(titleSz * 1.55);
    textBlocks.push({
      id: 'meta',
      text: curatedArtworkTitle ? `${ipName} · ${dateLabel}` : `${aspectText} · ${dateLabel}`,
      x: outerX,
      y: metaY,
      w: W - outerX * 2,
      h: Math.round(monoSz * 1.3),
      fontSize: monoSz,
      lineHeight: Math.round(monoSz * 1.25),
      letterSpacing: 0.6 * scale,
      tier: 'meta',
      align: 'center',
      colorRole: 'secondary',
      maxLines: 1,
    });

    const dotSize = Math.round(4.5 * scale);
    const swatchStrip: PostcardSwatchStrip = {
      visible: swatches.length > 0,
      items: swatches,
      x: outerX,
      y: H - Math.round(bandH * 0.55),
      w: W - outerX * 2,
      h: dotSize,
      shape: 'bar',
      dotSize,
      gap: Math.round(5 * scale),
      align: 'center',
    };

    const totalSlack = Math.max(1, slack + hiddenPlateTopBoost + hiddenPlateBottomBoost);
    return {
      architecture,
      cardWidth: W,
      cardHeight: H,
      outerMarginX: outerX,
      outerMarginTop: innerTop,
      outerMarginBottom: H - innerBottom,
      opticalTopRatio: (topShift + hiddenPlateTopBoost) / totalSlack,
      opticalBottomRatio: (slack - topShift + hiddenPlateBottomBoost) / totalSlack,
      hiddenPlateTopBoost,
      hiddenPlateBottomBoost,
      artBounds,
      slots,
      chromeElements,
      textBlocks: rawTextBlocks,
      swatchStrip,
    };
  }

  if (architecture === 'editorial-margin') {
    const outerX = minOuterMargin;
    const outerTop = minVerticalTop + hiddenPlateTopBoost;
    const outerBottom = minVerticalMargin + hiddenPlateBottomBoost;
    const monoSz = Math.round(8.5 * scale);
    const titleSz = Math.round(12.5 * scale);
    const footH = Math.round(titleSz * 1.5 + monoSz * 1.5 + (showPlateCode ? plateReserveH * 0.65 : 0));

    const contentW = W - outerX * 2;
    const marginColW = Math.round(contentW * 0.25);
    const artZoneW = contentW - marginColW - gutter;
    const artZoneH = Math.max(80, H - outerTop - outerBottom - gutter - footH);

    // Art occupies generous left column, vertical editorial margin sits cleanly on the right
    const bsp = resolveArtBspSlots(
      images,
      { x: outerX, y: outerTop, w: artZoneW, h: artZoneH },
      gapPx,
      page.bspTopology,
      true,
    );

    const railX = outerX + artZoneW + Math.round(gutter * 0.5);
    chromeElements.push({
      kind: 'line',
      x: railX,
      y: outerTop,
      w: Math.max(1, Math.round(0.75 * scale)),
      h: artZoneH,
      colorRole: 'border',
    });

    const railTextX = outerX + artZoneW + gutter;
    if (showPlateCode) {
      textBlocks.push({
        id: 'eyebrow',
        text: pagePlateLabel,
        x: railTextX,
        y: outerTop + Math.round(4 * scale),
        w: marginColW,
        h: Math.round(monoSz * 2.8),
        fontSize: monoSz,
        lineHeight: Math.round(monoSz * 1.32),
        letterSpacing: 0.45 * scale,
        tier: 'eyebrow',
        align: 'left',
        colorRole: 'muted',
        maxLines: 2,
      });
    }

    textBlocks.push({
      id: 'meta-vertical',
      text: dateLabel ? `${aspectText}\n${dateLabel}` : aspectText,
      x: railTextX,
      y: outerTop + Math.round(artZoneH * 0.48),
      w: marginColW,
      h: Math.round(monoSz * 2.9),
      fontSize: monoSz,
      lineHeight: Math.round(monoSz * 1.32),
      letterSpacing: 0.35 * scale,
      tier: 'micro',
      align: 'left',
      colorRole: 'secondary',
      maxLines: 2,
      vertical: true,
    });

    const dotSize = Math.round(5.5 * scale);
    const swatchStrip: PostcardSwatchStrip = {
      visible: swatches.length > 0,
      items: swatches,
      x: railTextX,
      y: outerTop + artZoneH - Math.round(dotSize * 2.2),
      w: marginColW,
      h: dotSize,
      shape: 'dot',
      dotSize,
      gap: Math.round(3.5 * scale),
      align: 'left',
    };

    const footY = outerTop + artZoneH + gutter;
    textBlocks.push({
      id: 'title',
      text: title,
      x: outerX,
      y: footY,
      w: contentW,
      h: Math.round(titleSz * 1.45),
      fontSize: titleSz,
      lineHeight: Math.round(titleSz * 1.3),
      letterSpacing: -0.1 * scale,
      tier: 'title',
      align: 'left',
      colorRole: 'primary',
      maxLines: 1,
    });

    textBlocks.push({
      id: 'meta-ip',
      text: curatedArtworkTitle ? ipName : `${aspectText} · ${dateLabel}`,
      x: outerX,
      y: footY + Math.round(titleSz * 1.5),
      w: contentW,
      h: Math.round(monoSz * 1.4),
      fontSize: monoSz,
      lineHeight: Math.round(monoSz * 1.3),
      letterSpacing: 0.5 * scale,
      tier: 'meta',
      align: 'left',
      colorRole: 'muted',
      maxLines: 1,
    });

    return {
      architecture,
      cardWidth: W,
      cardHeight: H,
      outerMarginX: outerX,
      outerMarginTop: outerTop,
      outerMarginBottom: outerBottom,
      opticalTopRatio: 0.44,
      opticalBottomRatio: 0.56,
      hiddenPlateTopBoost,
      hiddenPlateBottomBoost,
      artBounds: bsp.artBounds,
      slots: bsp.slots,
      chromeElements,
      textBlocks: rawTextBlocks,
      swatchStrip,
    };
  }

  // =========================================================================
  // 1. FOLIO MONOGRAM: Giant serif ordinal anchors top/left while artwork grounds bottom/right
  // =========================================================================
  if (architecture === 'folio-monogram') {
    const outerX = minOuterMargin;
    const outerTop = minVerticalTop + hiddenPlateTopBoost;
    const outerBottom = minVerticalMargin + hiddenPlateBottomBoost;
    const contentW = W - outerX * 2;
    const contentH = Math.max(100, H - outerTop - outerBottom);
    const ordinal = String(Math.max(1, page.pageNumber ?? 1)).padStart(2, '0');
    const monoSz = Math.round(8.2 * scale);
    const titleSz = Math.round(12.2 * scale);
    const ruleThickness = Math.max(1, Math.round(0.9 * scale));
    const thickRuleH = Math.max(1.5, Math.round(1.8 * scale));
    const dotSize = Math.max(4, Math.round(5.2 * scale));

    if (isLandscapeCard) {
      // Horizontal 3:2 card: Left 24% giant serif monogram column + Right 72% zero-crop artwork
      const colGap = Math.max(10, Math.round(12 * scale));
      const colW = Math.max(56, Math.round(contentW * 0.24));
      const artX = outerX + colW + colGap;
      const artW = Math.max(60, contentW - colW - colGap);
      const preferredTopo: BspTopologyId | undefined =
        images.length === 2 ? (avgPairRatio <= 1.25 ? 'h-2' : 'v-2') : page.bspTopology;
      const bsp = resolveArtBspSlots(
        images,
        { x: artX, y: outerTop, w: artW, h: contentH },
        gapPx,
        preferredTopo,
        true,
      );

      const ordinalSz = Math.round(Math.min(colW * 0.62, 42 * scale));
      const ordinalH = Math.round(ordinalSz * 1.04);
      textBlocks.push({
        id: 'monogram-ordinal',
        text: ordinal,
        x: outerX,
        y: outerTop,
        w: colW,
        h: ordinalH,
        fontSize: ordinalSz,
        lineHeight: ordinalH,
        letterSpacing: -1.2 * scale,
        tier: 'serifDisplay',
        align: 'left',
        colorRole: 'primary',
        maxLines: 1,
      });

      const ruleY = outerTop + ordinalH + Math.round(6 * scale);
      chromeElements.push({
        kind: 'thick-rule',
        x: outerX,
        y: ruleY,
        w: Math.round(colW * 0.48),
        h: thickRuleH,
        colorRole: 'accent',
      });

      if (showPlateCode) {
        textBlocks.push({
          id: 'eyebrow',
          text: pagePlateLabel,
          x: outerX,
          y: ruleY + thickRuleH + Math.round(6 * scale),
          w: colW,
          h: Math.round(monoSz * 1.35),
          fontSize: monoSz,
          lineHeight: Math.round(monoSz * 1.25),
          letterSpacing: 0.7 * scale,
          tier: 'eyebrow',
          align: 'left',
          colorRole: 'muted',
          maxLines: 1,
        });
      }

      // Vertical hairline separating monogram column and artwork
      chromeElements.push({
        kind: 'line',
        x: outerX + colW + Math.round(colGap * 0.5),
        y: outerTop,
        w: ruleThickness,
        h: contentH,
        colorRole: 'border',
      });

      // Bottom-left metadata anchor (strictly below top ordinal block; collapses cleanly when fields are cleared)
      const hasTitle = title.length > 0;
      const hasMeta = resolvedDateSpecLine.length > 0;
      const swatchH = swatches.length > 0 ? dotSize : 0;
      const titleH = hasTitle ? Math.round(titleSz * 1.45) : 0;
      const metaH = hasMeta ? Math.round(monoSz * 1.35) : 0;
      const bottomBlockH =
        titleH +
        (hasTitle && hasMeta ? Math.round(3 * scale) : 0) +
        metaH +
        (swatchH > 0 ? (hasTitle || hasMeta ? Math.round(8 * scale) : 0) + swatchH : 0);
      const minFooterY = ruleY + thickRuleH + (showPlateCode ? Math.round(monoSz * 2.4) : Math.round(8 * scale));
      const footY = Math.max(minFooterY, outerTop + contentH - bottomBlockH);

      let curFootY = footY;
      if (hasTitle) {
        textBlocks.push({
          id: 'title',
          text: title,
          x: outerX,
          y: curFootY,
          w: colW,
          h: titleH,
          fontSize: titleSz,
          lineHeight: Math.round(titleSz * 1.3),
          letterSpacing: -0.15 * scale,
          tier: 'title',
          align: 'left',
          colorRole: 'primary',
          maxLines: 1,
        });
        curFootY += titleH + Math.round(3 * scale);
      }

      if (hasMeta) {
        textBlocks.push({
          id: 'meta',
          text: resolvedDateSpecLine,
          x: outerX,
          y: curFootY,
          w: colW,
          h: metaH,
          fontSize: monoSz,
          lineHeight: Math.round(monoSz * 1.25),
          letterSpacing: 0.45 * scale,
          tier: 'meta',
          align: 'left',
          colorRole: 'secondary',
          maxLines: 1,
        });
        curFootY += metaH + Math.round(8 * scale);
      }

      const swatchStrip: PostcardSwatchStrip = {
        visible: swatches.length > 0,
        items: swatches.slice(0, 4),
        x: outerX,
        y: curFootY,
        w: colW,
        h: dotSize,
        shape: 'bar',
        dotSize,
        gap: Math.round(3 * scale),
        align: 'left',
      };

      return {
        architecture,
        cardWidth: W,
        cardHeight: H,
        outerMarginX: outerX,
        outerMarginTop: outerTop,
        outerMarginBottom: outerBottom,
        opticalTopRatio: 0.46,
        opticalBottomRatio: 0.54,
        hiddenPlateTopBoost,
        hiddenPlateBottomBoost,
        artBounds: bsp.artBounds,
        slots: bsp.slots,
        chromeElements,
        textBlocks: rawTextBlocks,
        swatchStrip,
      };
    }

    // Portrait / Square / 9:16: Top giant serif ordinal + right-aligned title/spec, bottom artwork
    const ordinalSz = Math.round(Math.min(44 * scale, contentH * 0.14));
    const ordinalH = Math.round(ordinalSz * 1.04);
    const ordinalColW = Math.round(Math.max(ordinalSz * 1.35, contentW * 0.28));
    const rightColX = outerX + ordinalColW + Math.round(8 * scale);
    const rightColW = Math.max(56, contentW - ordinalColW - Math.round(8 * scale));

    const headerMinH =
      (showPlateCode ? Math.round(monoSz * 1.55) : 0) +
      Math.round(titleSz * 1.48) +
      Math.round(monoSz * 1.4);
    const headerH = Math.max(ordinalH, headerMinH);

    textBlocks.push({
      id: 'monogram-ordinal',
      text: ordinal,
      x: outerX,
      y: outerTop + Math.max(0, Math.round((headerH - ordinalH) * 0.5)),
      w: ordinalColW,
      h: ordinalH,
      fontSize: ordinalSz,
      lineHeight: ordinalH,
      letterSpacing: -1.4 * scale,
      tier: 'serifDisplay',
      align: 'left',
      colorRole: 'primary',
      maxLines: 1,
    });

    let rightY = outerTop + Math.max(0, Math.round((headerH - headerMinH) * 0.5));
    if (showPlateCode) {
      textBlocks.push({
        id: 'eyebrow',
        text: pagePlateLabel,
        x: rightColX,
        y: rightY,
        w: rightColW,
        h: Math.round(monoSz * 1.35),
        fontSize: monoSz,
        lineHeight: Math.round(monoSz * 1.25),
        letterSpacing: 0.85 * scale,
        tier: 'eyebrow',
        align: 'right',
        colorRole: 'muted',
        maxLines: 1,
      });
      rightY += Math.round(monoSz * 1.55);
    }

    textBlocks.push({
      id: 'title',
      text: title,
      x: rightColX,
      y: rightY,
      w: rightColW,
      h: Math.round(titleSz * 1.42),
      fontSize: titleSz,
      lineHeight: Math.round(titleSz * 1.28),
      letterSpacing: -0.1 * scale,
      tier: 'title',
      align: 'right',
      colorRole: 'primary',
      maxLines: 1,
    });
    rightY += Math.round(titleSz * 1.48);

    textBlocks.push({
      id: 'meta',
      text: resolvedDateSpecLine,
      x: rightColX,
      y: rightY,
      w: rightColW,
      h: Math.round(monoSz * 1.35),
      fontSize: monoSz,
      lineHeight: Math.round(monoSz * 1.25),
      letterSpacing: 0.45 * scale,
      tier: 'meta',
      align: 'right',
      colorRole: 'secondary',
      maxLines: 1,
    });

    const headerRuleY = outerTop + headerH + Math.round(gutter * 0.45);
    chromeElements.push({
      kind: 'line',
      x: outerX,
      y: headerRuleY,
      w: contentW,
      h: ruleThickness,
      colorRole: 'border',
    });

    const swatchReserveH = swatches.length > 0 ? dotSize + Math.round(10 * scale) : 0;
    const artTop = outerTop + headerH + gutter;
    const artZoneH = Math.max(76, H - outerBottom - swatchReserveH - artTop);
    const bsp = resolveArtBspSlots(
      images,
      { x: outerX, y: artTop, w: contentW, h: artZoneH },
      gapPx,
      page.bspTopology,
      true,
    );

    const swatchY = Math.min(
      H - outerBottom - dotSize,
      bsp.artBounds.y + bsp.artBounds.h + Math.round(10 * scale),
    );
    const swatchStrip: PostcardSwatchStrip = {
      visible: swatches.length > 0,
      items: swatches,
      x: outerX,
      y: swatchY,
      w: contentW,
      h: dotSize,
      shape: 'bar',
      dotSize,
      gap: Math.round(4 * scale),
      align: 'left',
    };

    return {
      architecture,
      cardWidth: W,
      cardHeight: H,
      outerMarginX: outerX,
      outerMarginTop: outerTop,
      outerMarginBottom: outerBottom,
      opticalTopRatio: 0.42,
      opticalBottomRatio: 0.58,
      hiddenPlateTopBoost,
      hiddenPlateBottomBoost,
      artBounds: bsp.artBounds,
      slots: bsp.slots,
      chromeElements,
      textBlocks: rawTextBlocks,
      swatchStrip,
    };
  }

  // =========================================================================
  // 2. ARCHIVAL INDEX PLATE: Precision botanical/architectural plate with top calibration ticks & 3-col title table
  // =========================================================================
  if (architecture === 'archival-index-plate') {
    const frameX = Math.round(minOuterMargin * 0.58);
    const frameTop = Math.max(
      Math.round(minVerticalMargin * 0.58),
      topSafePx > 0 ? topSafePx : Math.round(minVerticalMargin * 0.58),
    );
    const frameBottom = Math.round(minVerticalMargin * 0.58);
    const frameW = Math.max(48, W - frameX * 2);
    const frameH = Math.max(60, H - frameTop - frameBottom);

    const ruleW = Math.max(1, Math.round(0.8 * scale));
    const monoSz = Math.round(7.8 * scale);
    const titleSz = Math.round(11.4 * scale);
    const padIn = Math.max(Math.round(10 * scale), minOuterMargin - frameX);
    const innerX = frameX + padIn;
    const innerW = Math.max(40, W - innerX * 2);
    const dotSize = Math.max(4, Math.round(5 * scale));

    // Precision outer archival frame border
    chromeElements.push({
      kind: 'inner-hairline',
      x: frameX,
      y: frameTop,
      w: frameW,
      h: frameH,
      colorRole: 'border',
    });

    // Subtle calibration ruler ticks along top inner frame edge
    const tickCount = 7;
    const tickShortH = Math.max(3, Math.round(3.5 * scale));
    const tickLongH = Math.max(5, Math.round(6 * scale));
    for (let i = 0; i < tickCount; i += 1) {
      const tx = Math.round(innerX + (innerW * i) / (tickCount - 1));
      const isMajor = i === 0 || i === Math.floor(tickCount / 2) || i === tickCount - 1;
      chromeElements.push({
        kind: 'line',
        x: tx,
        y: frameTop,
        w: ruleW,
        h: isMajor ? tickLongH : tickShortH,
        colorRole: 'border',
      });
    }

    // Bottom 3-column architectural spec table anchored inside frame
    const row1H = Math.round(titleSz * 1.4);
    const row2H = Math.round(monoSz * 1.45);
    const cellPadY = Math.round(5 * scale);
    const tableH = Math.max(
      Math.round(32 * scale),
      cellPadY * 2 + row1H + Math.round(3 * scale) + row2H,
    );
    const tableY = frameTop + frameH - tableH;

    // Horizontal table header rule
    chromeElements.push({
      kind: 'line',
      x: frameX,
      y: tableY,
      w: frameW,
      h: ruleW,
      colorRole: 'border',
    });

    // 3 columns: Left FIG.XX (24%) | Center Title & Archive (46%) | Right Date & Swatches (30%)
    const col1W = Math.round(frameW * 0.24);
    const col3W = Math.round(frameW * 0.30);
    const col2W = Math.max(32, frameW - col1W - col3W);
    const col1X = frameX;
    const col2X = frameX + col1W;
    const col3X = col2X + col2W;
    const cellPadX = Math.round(Math.max(5, 7 * scale));

    chromeElements.push(
      {
        kind: 'line',
        x: col2X,
        y: tableY,
        w: ruleW,
        h: tableH,
        colorRole: 'border',
      },
      {
        kind: 'line',
        x: col3X,
        y: tableY,
        w: ruleW,
        h: tableH,
        colorRole: 'border',
      },
    );

    const artTop = frameTop + tickLongH + Math.round(Math.max(8, 10 * scale));
    const artZoneH = Math.max(60, tableY - gutter - artTop);
    const preferredTopo: BspTopologyId | undefined =
      isLandscapeCard && images.length === 2
        ? avgPairRatio <= 1.25
          ? 'h-2'
          : 'v-2'
        : page.bspTopology;
    const bsp = resolveArtBspSlots(
      images,
      { x: innerX, y: artTop, w: innerW, h: artZoneH },
      gapPx,
      preferredTopo,
      true,
    );

    const ordinal = String(Math.max(1, page.pageNumber ?? 1)).padStart(2, '0');
    const row1Y = tableY + cellPadY;
    const row2Y = row1Y + row1H + Math.round(3 * scale);

    // Col 1: FIG. XX + aspect label (vertically center aspect label when plate code is hidden)
    if (showPlateCode) {
      textBlocks.push({
        id: 'eyebrow',
        text: `FIG.${ordinal}`,
        x: col1X + cellPadX,
        y: row1Y + Math.round((row1H - monoSz * 1.25) * 0.5),
        w: Math.max(16, col1W - cellPadX * 2),
        h: Math.round(monoSz * 1.3),
        fontSize: monoSz,
        lineHeight: Math.round(monoSz * 1.2),
        letterSpacing: 0.7 * scale,
        tier: 'eyebrow',
        align: 'left',
        colorRole: 'primary',
        maxLines: 1,
      });
    }
    textBlocks.push({
      id: 'spec-aspect',
      text: aspectText,
      x: col1X + cellPadX,
      y: showPlateCode ? row2Y : tableY + Math.round((tableH - row2H) * 0.5),
      w: Math.max(16, col1W - cellPadX * 2),
      h: row2H,
      fontSize: monoSz,
      lineHeight: Math.round(monoSz * 1.25),
      letterSpacing: 0.45 * scale,
      tier: 'micro',
      align: 'left',
      colorRole: 'muted',
      maxLines: 1,
    });

    // Col 2: Title + plate / collection secondary line
    textBlocks.push({
      id: 'title',
      text: title,
      x: col2X + cellPadX,
      y: row1Y,
      w: Math.max(20, col2W - cellPadX * 2),
      h: row1H,
      fontSize: titleSz,
      lineHeight: Math.round(titleSz * 1.26),
      letterSpacing: -0.1 * scale,
      tier: 'title',
      align: 'left',
      colorRole: 'primary',
      maxLines: 1,
    });
    const col2Sub =
      curatedArtworkTitle && ipName !== title
        ? ipName
        : showPlateCode
          ? pagePlateLabel
          : '';
    if (col2Sub) {
      textBlocks.push({
        id: 'meta-col2',
        text: col2Sub,
        x: col2X + cellPadX,
        y: row2Y,
        w: Math.max(20, col2W - cellPadX * 2),
        h: row2H,
        fontSize: monoSz,
        lineHeight: Math.round(monoSz * 1.25),
        letterSpacing: 0.45 * scale,
        tier: 'micro',
        align: 'left',
        colorRole: 'secondary',
        maxLines: 1,
      });
    }

    // Col 3: Compact date / custom subtitle (row 1; empty custom subtitle cleanly hides!) + 4-tile micro swatches (row 2)
    textBlocks.push({
      id: 'meta',
      text: hasCustomSubtitle ? dateLabel : formatShortDateYY(dateLabel),
      x: col3X + cellPadX,
      y: row1Y + Math.round((row1H - monoSz * 1.25) * 0.5),
      w: Math.max(18, col3W - cellPadX * 2),
      h: Math.round(monoSz * 1.3),
      fontSize: monoSz,
      lineHeight: Math.round(monoSz * 1.2),
      letterSpacing: 0.5 * scale,
      tier: 'meta',
      align: 'right',
      colorRole: 'secondary',
      maxLines: 1,
    });

    const swatchStrip: PostcardSwatchStrip = {
      visible: swatches.length > 0,
      items: swatches.slice(0, 4),
      x: col3X + cellPadX,
      y: row2Y + Math.max(0, Math.round((row2H - dotSize) * 0.5)),
      w: Math.max(18, col3W - cellPadX * 2),
      h: dotSize,
      shape: 'tile',
      dotSize,
      gap: Math.round(3 * scale),
      align: 'right',
    };

    return {
      architecture,
      cardWidth: W,
      cardHeight: H,
      outerMarginX: innerX,
      outerMarginTop: frameTop,
      outerMarginBottom: frameBottom,
      opticalTopRatio: 0.45,
      opticalBottomRatio: 0.55,
      hiddenPlateTopBoost,
      hiddenPlateBottomBoost,
      artBounds: bsp.artBounds,
      slots: bsp.slots,
      chromeElements,
      textBlocks: rawTextBlocks,
      swatchStrip,
    };
  }

  // =========================================================================
  // 3. EDITORIAL LETTERPRESS: Asymmetric top-left artwork + quiet bottom-right vertical-rule colophon
  // =========================================================================
  if (architecture === 'editorial-letterpress') {
    const outerX = minOuterMargin;
    const outerTop = minVerticalTop + hiddenPlateTopBoost;
    const outerBottom = minVerticalMargin + hiddenPlateBottomBoost;
    const contentW = W - outerX * 2;
    const contentH = Math.max(100, H - outerTop - outerBottom);
    const monoSz = Math.round(8.2 * scale);
    const titleSz = Math.round(12 * scale);
    const dotSize = Math.max(4, Math.round(5 * scale));
    const ruleW = Math.max(1, Math.round(1 * scale));
    const ruleGap = Math.round(8 * scale);

    const hasTitle = title.length > 0;
    const hasMeta = resolvedDateSpecLine.length > 0;
    const stampEyebrowH = showPlateCode ? Math.round(monoSz * 1.5) : 0;
    const stampTitleH = hasTitle ? Math.round(titleSz * 1.48) : 0;
    const stampMetaH = hasMeta ? Math.round(monoSz * 1.45) : 0;
    const stampSwatchH = swatches.length > 0 ? dotSize + Math.round(7 * scale) : 0;
    const stampH = stampEyebrowH + stampTitleH + stampMetaH + stampSwatchH;

    if (isLandscapeCard) {
      // Horizontal 3:2 card: Left 72% artwork anchored top-left + right breathing field with bottom-right colophon
      const colGap = Math.max(10, Math.round(12 * scale));
      const colW = Math.max(54, Math.round(contentW * 0.24));
      const artW = Math.max(60, contentW - colW - colGap);
      const preferredTopo: BspTopologyId | undefined =
        images.length === 2 ? (avgPairRatio <= 1.25 ? 'h-2' : 'v-2') : page.bspTopology;
      const bsp = resolveArtBspSlots(
        images,
        { x: outerX, y: outerTop, w: artW, h: contentH },
        gapPx,
        preferredTopo,
        true,
      );

      const stampY = Math.max(outerTop, outerTop + contentH - stampH);
      const rightEdgeX = W - outerX;
      const textAreaW = Math.max(40, colW - ruleGap - ruleW);
      const textAreaX = rightEdgeX - ruleW - ruleGap - textAreaW;

      if (stampH > 0) {
        chromeElements.push({
          kind: 'line',
          x: rightEdgeX - ruleW,
          y: stampY,
          w: ruleW,
          h: stampH,
          colorRole: 'border',
        });
      }

      let curY = stampY;
      if (showPlateCode) {
        textBlocks.push({
          id: 'eyebrow',
          text: pagePlateLabel,
          x: textAreaX,
          y: curY,
          w: textAreaW,
          h: Math.round(monoSz * 1.35),
          fontSize: monoSz,
          lineHeight: Math.round(monoSz * 1.25),
          letterSpacing: 0.75 * scale,
          tier: 'eyebrow',
          align: 'right',
          colorRole: 'muted',
          maxLines: 1,
        });
        curY += stampEyebrowH;
      }

      if (hasTitle) {
        textBlocks.push({
          id: 'title',
          text: title,
          x: textAreaX,
          y: curY,
          w: textAreaW,
          h: Math.round(titleSz * 1.42),
          fontSize: titleSz,
          lineHeight: Math.round(titleSz * 1.28),
          letterSpacing: -0.1 * scale,
          tier: 'title',
          align: 'right',
          colorRole: 'primary',
          maxLines: 1,
        });
        curY += stampTitleH;
      }

      if (hasMeta) {
        textBlocks.push({
          id: 'meta',
          text: resolvedDateSpecLine,
          x: textAreaX,
          y: curY,
          w: textAreaW,
          h: Math.round(monoSz * 1.35),
          fontSize: monoSz,
          lineHeight: Math.round(monoSz * 1.25),
          letterSpacing: 0.45 * scale,
          tier: 'meta',
          align: 'right',
          colorRole: 'secondary',
          maxLines: 1,
        });
        curY += stampMetaH;
      }

      const swatchStrip: PostcardSwatchStrip = {
        visible: swatches.length > 0,
        items: swatches.slice(0, 4),
        x: textAreaX,
        y: curY + Math.round(5 * scale),
        w: textAreaW,
        h: dotSize,
        shape: 'dot',
        dotSize,
        gap: Math.round(4.5 * scale),
        align: 'right',
      };

      return {
        architecture,
        cardWidth: W,
        cardHeight: H,
        outerMarginX: outerX,
        outerMarginTop: outerTop,
        outerMarginBottom: outerBottom,
        opticalTopRatio: 0.42,
        opticalBottomRatio: 0.58,
        hiddenPlateTopBoost,
        hiddenPlateBottomBoost,
        artBounds: bsp.artBounds,
        slots: bsp.slots,
        chromeElements,
        textBlocks: rawTextBlocks,
        swatchStrip,
      };
    }

    // Portrait / Square / 9:16: Top-left asymmetric artwork (82% width) + generous breathing margin + bottom-right stamp
    const artZoneW = Math.round(contentW * 0.82);
    const maxArtH = Math.max(76, Math.round((contentH - (stampH > 0 ? gutter + stampH : 0)) * 0.9));
    const rawBsp = resolveArtBspSlots(
      images,
      { x: outerX, y: outerTop, w: artZoneW, h: maxArtH },
      gapPx,
      page.bspTopology,
      true,
    );
    // Keep artwork deliberately flush-left inside the asymmetric top-left field
    const shiftX = outerX - rawBsp.artBounds.x;
    const shiftY = outerTop - rawBsp.artBounds.y;
    const slots = rawBsp.slots.map((s) => ({ ...s, x: s.x + shiftX, y: s.y + shiftY }));
    const artBounds = {
      ...rawBsp.artBounds,
      x: rawBsp.artBounds.x + shiftX,
      y: rawBsp.artBounds.y + shiftY,
    };

    const stampY = Math.max(
      artBounds.y + artBounds.h + gutter,
      H - outerBottom - stampH,
    );
    const rightEdgeX = W - outerX;
    const textAreaW = Math.max(60, Math.round(contentW * 0.72) - ruleGap - ruleW);
    const textAreaX = rightEdgeX - ruleW - ruleGap - textAreaW;

    if (stampH > 0) {
      chromeElements.push({
        kind: 'line',
        x: rightEdgeX - ruleW,
        y: stampY,
        w: ruleW,
        h: stampH,
        colorRole: 'border',
      });
    }

    let curY = stampY;
    if (showPlateCode) {
      textBlocks.push({
        id: 'eyebrow',
        text: pagePlateLabel,
        x: textAreaX,
        y: curY,
        w: textAreaW,
        h: Math.round(monoSz * 1.35),
        fontSize: monoSz,
        lineHeight: Math.round(monoSz * 1.25),
        letterSpacing: 0.8 * scale,
        tier: 'eyebrow',
        align: 'right',
        colorRole: 'muted',
        maxLines: 1,
      });
      curY += stampEyebrowH;
    }

    if (hasTitle) {
      textBlocks.push({
        id: 'title',
        text: title,
        x: textAreaX,
        y: curY,
        w: textAreaW,
        h: Math.round(titleSz * 1.42),
        fontSize: titleSz,
        lineHeight: Math.round(titleSz * 1.28),
        letterSpacing: -0.1 * scale,
        tier: 'title',
        align: 'right',
        colorRole: 'primary',
        maxLines: 1,
      });
      curY += stampTitleH;
    }

    if (hasMeta) {
      textBlocks.push({
        id: 'meta',
        text: resolvedDateSpecLine,
        x: textAreaX,
        y: curY,
        w: textAreaW,
        h: Math.round(monoSz * 1.35),
        fontSize: monoSz,
        lineHeight: Math.round(monoSz * 1.25),
        letterSpacing: 0.45 * scale,
        tier: 'meta',
        align: 'right',
        colorRole: 'secondary',
        maxLines: 1,
      });
      curY += stampMetaH;
    }

    const swatchStrip: PostcardSwatchStrip = {
      visible: swatches.length > 0,
      items: swatches.slice(0, 4),
      x: textAreaX,
      y: curY + Math.round(5 * scale),
      w: textAreaW,
      h: dotSize,
      shape: 'dot',
      dotSize,
      gap: Math.round(5 * scale),
      align: 'right',
    };

    return {
      architecture,
      cardWidth: W,
      cardHeight: H,
      outerMarginX: outerX,
      outerMarginTop: outerTop,
      outerMarginBottom: outerBottom,
      opticalTopRatio: 0.36,
      opticalBottomRatio: 0.64,
      hiddenPlateTopBoost,
      hiddenPlateBottomBoost,
      artBounds,
      slots,
      chromeElements,
      textBlocks: rawTextBlocks,
      swatchStrip,
    };
  }

  // Gallery Plinth, Diptych Folio, Silent Border share clean vertical optical staging
  const isSilent = architecture === 'silent-border';
  const isDiptych = architecture === 'diptych-folio';
  const outerX = isSilent ? Math.round(minOuterMargin * 1.1) : minOuterMargin;
  const basePadTop = Math.max(minOuterMargin, topSafePx) + hiddenPlateTopBoost;
  const basePadBottom = minOuterMargin + hiddenPlateBottomBoost;

  const monoSz = Math.round(8.5 * scale);
  const titleSz = Math.round((isSilent ? 11.5 : 13) * scale);
  const dotSize = Math.round(5.5 * scale);

  const placardContentH = isSilent
    ? Math.round(titleSz * 1.5 + (showPlateCode ? plateReserveH : 0))
    : Math.round(
        titleSz * 1.55 +
          monoSz * 1.5 +
          (swatches.length > 0 ? dotSize + 10 * scale : 0) +
          (showPlateCode ? plateReserveH : 0),
      );

  const stageW = W - outerX * 2;
  const availableTotalH = H - basePadTop - basePadBottom;
  const maxArtH = Math.max(90, Math.round((availableTotalH - gutter - placardContentH) * (isSilent ? 0.92 : 0.88)));

  // Guardrail #5: `detail-study` pages preserve both full artwork + 1:1 magnified detail crop slice
  const isDetailStudy =
    page.template === 'detail-study' &&
    images.length === 1 &&
    (architecture === 'gallery-plinth' || architecture === 'tinted-passepartout');
  const isTintedPassepartout = architecture === 'tinted-passepartout';

  let rawBsp: { slots: PostcardImageSlot[]; artBounds: PostcardRect };
  if (isDetailStudy) {
    const mainZoneH = Math.round(maxArtH * 0.62);
    const detailSize = Math.min(Math.round(stageW * 0.42), Math.max(48, maxArtH - mainZoneH - gapPx));
    const mainBsp = resolveArtBspSlots(
      images,
      { x: outerX, y: basePadTop, w: stageW, h: mainZoneH },
      gapPx,
      'solo',
      true,
    );
    const mainBounds = mainBsp.artBounds;
    const detailY = mainBounds.y + mainBounds.h + gapPx;
    const detailSlot: PostcardImageSlot = {
      imageIndex: 0,
      x: outerX,
      y: detailY,
      w: detailSize,
      h: detailSize,
      fit: 'cover',
      drawFrameBorder: true,
      detailCrop: page.composition?.detailCropAnchor ?? { fx: 0.5, fy: 0.42, zoom: 2.2 },
    };
    const combinedH = detailY + detailSize - mainBounds.y;
    rawBsp = {
      slots: [...mainBsp.slots, detailSlot],
      artBounds: {
        x: Math.min(mainBounds.x, outerX),
        y: mainBounds.y,
        w: Math.max(mainBounds.w, detailSize),
        h: combinedH,
      },
    };
  } else {
    rawBsp = resolveArtBspSlots(
      images,
      { x: outerX, y: basePadTop, w: stageW, h: maxArtH },
      isDiptych ? Math.max(gapPx, Math.round(10 * scale)) : gapPx,
      page.bspTopology,
      !isSilent,
    );
  }

  // Enforce optical museum balance (43-44% top slack / 56-57% bottom slack)
  const verticalSlack = Math.max(
    Math.round(12 * scale),
    availableTotalH - rawBsp.artBounds.h - gutter - placardContentH,
  );
  const opticalTopSlack = Math.round(verticalSlack * 0.435);
  const opticalBottomSlack = verticalSlack - opticalTopSlack;

  const targetArtTop = basePadTop + opticalTopSlack;
  const dy = targetArtTop - rawBsp.artBounds.y;
  const slots = rawBsp.slots.map((s) => ({ ...s, y: s.y + dy }));
  const artBounds = { ...rawBsp.artBounds, y: rawBsp.artBounds.y + dy };

  if (isSilent || isTintedPassepartout) {
    const inset = Math.round(outerX * (isTintedPassepartout ? 0.45 : 0.55));
    chromeElements.push({
      kind: 'inner-hairline',
      x: inset,
      y: inset,
      w: W - inset * 2,
      h: H - inset * 2,
      colorRole: 'border',
    });
  } else if (isDiptych && slots.length >= 2) {
    // Architectural folio seam placed strictly in the BSP gutter (never slicing across an artwork)
    const sortedByX = [...slots].sort((a, b) => a.x - b.x);
    const leftEdgeEnd = sortedByX[0].x + sortedByX[0].w;
    const rightGroupStart = sortedByX.find((s) => s.x >= leftEdgeEnd - 0.5)?.x;
    const seamW = Math.max(1, Math.round(0.75 * scale));

    if (rightGroupStart !== undefined && rightGroupStart >= leftEdgeEnd - 0.5) {
      const seamX = Math.round((leftEdgeEnd + rightGroupStart) * 0.5);
      const minY = Math.min(...slots.map((s) => s.y));
      const maxBottom = Math.max(...slots.map((s) => s.y + s.h));
      chromeElements.push({
        kind: 'spine-seam',
        x: seamX,
        y: minY,
        w: seamW,
        h: Math.max(20, maxBottom - minY),
        colorRole: 'border',
      });
    } else {
      const sortedByY = [...slots].sort((a, b) => a.y - b.y);
      const topEdgeEnd = sortedByY[0].y + sortedByY[0].h;
      const bottomGroupStart = sortedByY.find((s) => s.y >= topEdgeEnd - 0.5)?.y;
      if (bottomGroupStart !== undefined && bottomGroupStart >= topEdgeEnd - 0.5) {
        const seamY = Math.round((topEdgeEnd + bottomGroupStart) * 0.5);
        const minX = Math.min(...slots.map((s) => s.x));
        const maxRight = Math.max(...slots.map((s) => s.x + s.w));
        chromeElements.push({
          kind: 'spine-seam',
          x: minX,
          y: seamY,
          w: Math.max(20, maxRight - minX),
          h: seamW,
          colorRole: 'border',
        });
      }
    }
  }

  let textY = artBounds.y + artBounds.h + gutter;
  if (showPlateCode) {
    textBlocks.push({
      id: 'eyebrow',
      text: pagePlateLabel,
      x: outerX,
      y: textY,
      w: stageW,
      h: Math.round(monoSz * 1.35),
      fontSize: monoSz,
      lineHeight: Math.round(monoSz * 1.25),
      letterSpacing: 1.1 * scale,
      tier: 'eyebrow',
      align: 'center',
      colorRole: 'muted',
      maxLines: 1,
    });
    textY += Math.round(monoSz * 1.65);
  }

  if (!isSilent || showPlateCode) {
    textBlocks.push({
      id: 'title',
      text: title,
      x: outerX,
      y: textY,
      w: stageW,
      h: Math.round(titleSz * 1.45),
      fontSize: titleSz,
      lineHeight: Math.round(titleSz * 1.3),
      letterSpacing: -0.1 * scale,
      tier: 'title',
      align: 'center',
      colorRole: 'primary',
      maxLines: 1,
    });
    textY += Math.round(titleSz * 1.5);
  } else {
    // Silent border with plate codes hidden keeps only whisper-quiet title corner mark
    textBlocks.push({
      id: 'title-silent',
      text: title,
      x: outerX,
      y: textY + Math.round(4 * scale),
      w: stageW,
      h: Math.round(monoSz * 1.4),
      fontSize: monoSz,
      lineHeight: Math.round(monoSz * 1.3),
      letterSpacing: 0.6 * scale,
      tier: 'micro',
      align: 'center',
      colorRole: 'muted',
      maxLines: 1,
    });
  }

  if (!isSilent) {
    textBlocks.push({
      id: 'meta',
      text: resolvedMetaLine,
      x: outerX,
      y: textY,
      w: stageW,
      h: Math.round(monoSz * 1.35),
      fontSize: monoSz,
      lineHeight: Math.round(monoSz * 1.25),
      letterSpacing: 0.55 * scale,
      tier: 'meta',
      align: 'center',
      colorRole: 'secondary',
      maxLines: 1,
    });
    textY += Math.round(monoSz * 1.75);
  }

  const swatchStrip: PostcardSwatchStrip = {
    visible: !isSilent && swatches.length > 0,
    items: swatches,
    x: outerX,
    y: textY,
    w: stageW,
    h: dotSize,
    shape: 'dot',
    dotSize,
    gap: Math.round(6 * scale),
    align: 'center',
  };

  const slackSum = Math.max(1, opticalTopSlack + opticalBottomSlack + hiddenPlateTopBoost + hiddenPlateBottomBoost);
  return {
    architecture,
    cardWidth: W,
    cardHeight: H,
    outerMarginX: outerX,
    outerMarginTop: targetArtTop,
    outerMarginBottom: Math.max(basePadBottom, opticalBottomSlack),
    opticalTopRatio: (opticalTopSlack + hiddenPlateTopBoost) / slackSum,
    opticalBottomRatio: (opticalBottomSlack + hiddenPlateBottomBoost) / slackSum,
    hiddenPlateTopBoost,
    hiddenPlateBottomBoost,
    artBounds,
    slots,
    chromeElements,
    textBlocks: rawTextBlocks,
    swatchStrip,
  };
}
