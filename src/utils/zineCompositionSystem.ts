/**
 * Extensible 4-Axis Compositional Editorial & Ornament Engine for Pixory Zine Monographs.
 *
 * Axes:
 * 1. Edition Theme (`ZineEditionId`): mutually coherent publishing rules preventing visual clutter.
 * 2. Gallery Layout Skeleton (preserves all 16 legacy templates + 6 new museum gallery spreads).
 * 3. Physical Frame Mount (`ZineFrameMountStyle`): passe-partout, darkroom proof, float, hairline.
 * 4. Negative-Space Typography Blocks & Vector Micro-Ornaments strictly solved against
 *    mounted artwork AABBs so text/decor NEVER overlaps an artwork (auto-degrading when tight).
 *
 * Pure TypeScript (zero React Native imports) so Node unit tests verify every invariant directly.
 */

export type ZineEditionId =
  | 'classic-minimal'
  | 'modern-museum'
  | 'swiss-archive'
  | 'poetic-magazine';

export type ZineGallerySkeletonExtension =
  | 'gallery-baseline'
  | 'asymmetric-editorial'
  | 'full-bleed-edge'
  | 'detail-study'
  | 'contact-sheet'
  | 'chapter-opener';

export type ZineFrameMountStyle =
  | 'none'
  | 'raw-bevel'
  | 'passe-partout'
  | 'darkroom-proof'
  | 'gallery-float'
  | 'hairline-offset'
  | 'plate-mark'
  | 'archival-corners';

export type ZineTypographyBlockKind =
  | 'wall-label'
  | 'swiss-spec-grid'
  | 'vertical-margin'
  | 'watermark-folio'
  | 'cinema-title-band'
  | 'editorial-side-index'
  | 'folio-header';

export type ZinePaletteWidgetKind =
  | 'none'
  | 'proportional-bar'
  | 'pantone-strip'
  | 'dot-matrix';

export type ZinePrintMarkKind =
  | 'crop-marks'
  | 'registration-cross'
  | 'spine-crease';

export type ZinePaperTextureKind =
  | 'none'
  | 'grain-subtle'
  | 'cotton-fiber'
  | 'fine-tooth'
  | 'unryu-washi'
  | 'baryta-silver';

export type NegativeSpaceZoneId =
  | 'top-band'
  | 'bottom-band'
  | 'left-margin'
  | 'right-margin'
  | 'corner-pocket';

export interface ZineNormalizedRect {
  /** All coordinates normalized to [0, 1] inside the page's printable inner box. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ZinePlacedBlock {
  kind: ZineTypographyBlockKind;
  zone: NegativeSpaceZoneId;
  rect: ZineNormalizedRect;
  align: 'left' | 'center' | 'right';
}

export interface ZineDetailCropAnchor {
  /** Normalized focal point [0.22..0.78] inside the artwork. */
  fx: number;
  fy: number;
  /** Pure view magnification factor [1.9..2.6] (never mutates original asset). */
  zoom: number;
}

export interface ZineChapterOpenerMeta {
  ordinal: string;
  romanOrdinal: string;
  title: string;
  subtitle: string;
  swatchHexes: string[];
  previewIds: number[];
}

export interface ZinePageCompositionSpec {
  editionId: ZineEditionId;
  frameMount: ZineFrameMountStyle;
  baselineAxis?: 'centerline' | 'bottom';
  asymmetricAnchor?: 'left' | 'right' | 'top';
  detailCropAnchor?: ZineDetailCropAnchor;
  chapterMeta?: ZineChapterOpenerMeta;
  blocks: ZinePlacedBlock[];
  paletteWidget: ZinePaletteWidgetKind;
  printMarks: ZinePrintMarkKind[];
  paperTexture: ZinePaperTextureKind;
  degradedMinimal: boolean;
}

export interface ZineEditionProfile {
  readonly id: ZineEditionId;
  readonly label: string;
  readonly preferredMounts: ReadonlyArray<ZineFrameMountStyle>;
  readonly preferredBlocks: ReadonlyArray<ZineTypographyBlockKind>;
  readonly preferredPalettes: ReadonlyArray<ZinePaletteWidgetKind>;
  readonly preferredPrintMarks: ReadonlyArray<ZinePrintMarkKind>;
  readonly paperTexture: ZinePaperTextureKind;
}

export const ZINE_EDITION_ORDER: ReadonlyArray<ZineEditionId> = [
  'classic-minimal',
  'modern-museum',
  'swiss-archive',
  'poetic-magazine',
];

export const ZINE_EDITION_PROFILES: Readonly<Record<ZineEditionId, ZineEditionProfile>> = {
  'classic-minimal': {
    id: 'classic-minimal',
    label: '经典极简',
    preferredMounts: ['raw-bevel', 'hairline-offset', 'gallery-float'],
    preferredBlocks: ['wall-label', 'cinema-title-band'],
    preferredPalettes: ['dot-matrix', 'none'],
    preferredPrintMarks: ['spine-crease'],
    paperTexture: 'grain-subtle',
  },
  'modern-museum': {
    id: 'modern-museum',
    label: '现代美术馆',
    preferredMounts: ['passe-partout', 'gallery-float', 'hairline-offset'],
    preferredBlocks: ['wall-label', 'watermark-folio', 'cinema-title-band'],
    preferredPalettes: ['proportional-bar', 'dot-matrix'],
    preferredPrintMarks: ['spine-crease'],
    paperTexture: 'cotton-fiber',
  },
  'swiss-archive': {
    id: 'swiss-archive',
    label: '瑞士档案',
    preferredMounts: ['hairline-offset', 'darkroom-proof', 'raw-bevel'],
    preferredBlocks: ['swiss-spec-grid', 'wall-label', 'vertical-margin'],
    preferredPalettes: ['pantone-strip', 'proportional-bar'],
    preferredPrintMarks: ['crop-marks', 'registration-cross'],
    paperTexture: 'fine-tooth',
  },
  'poetic-magazine': {
    id: 'poetic-magazine',
    label: '诗意杂志',
    preferredMounts: ['gallery-float', 'passe-partout', 'darkroom-proof'],
    preferredBlocks: ['vertical-margin', 'watermark-folio', 'cinema-title-band', 'wall-label'],
    preferredPalettes: ['proportional-bar', 'dot-matrix'],
    preferredPrintMarks: ['spine-crease', 'crop-marks'],
    paperTexture: 'cotton-fiber',
  },
};

export const ZINE_MAX_DECORATED_COVERAGE = 0.78;
export const ZINE_NEGATIVE_SPACE_GUTTER = 0.026; // ~12dp breathing gap on standard mobile spread

const BLOCK_MIN_DIMENSIONS: Record<ZineTypographyBlockKind, { minW: number; minH: number }> = {
  'wall-label': { minW: 0.34, minH: 0.11 },
  'swiss-spec-grid': { minW: 0.42, minH: 0.11 },
  'vertical-margin': { minW: 0.14, minH: 0.34 },
  'watermark-folio': { minW: 0.22, minH: 0.12 },
  'cinema-title-band': { minW: 0.52, minH: 0.10 },
  'editorial-side-index': { minW: 0.20, minH: 0.36 },
  'folio-header': { minW: 0.50, minH: 0.06 },
};

/**
 * Pure AABB intersection check with small epsilon tolerance.
 */
export function rectsOverlap(
  a: ZineNormalizedRect,
  b: ZineNormalizedRect,
  eps = 1e-4,
): boolean {
  return (
    a.x < b.x + b.w - eps &&
    a.x + a.w > b.x + eps &&
    a.y < b.y + b.h - eps &&
    a.y + a.h > b.y + eps
  );
}

export function clampNormalizedRect(rect: ZineNormalizedRect): ZineNormalizedRect | null {
  const x0 = Math.max(0, Math.min(1, rect.x));
  const y0 = Math.max(0, Math.min(1, rect.y));
  const x1 = Math.max(0, Math.min(1, rect.x + rect.w));
  const y1 = Math.max(0, Math.min(1, rect.y + rect.h));
  const w = x1 - x0;
  const h = y1 - y0;
  if (w <= 0.01 || h <= 0.01) return null;
  return { x: x0, y: y0, w, h };
}

export interface NegativeSpaceSlot {
  zone: NegativeSpaceZoneId;
  rect: ZineNormalizedRect;
}

/**
 * Solves guaranteed collision-free negative-space pockets outside all mounted artwork AABBs.
 * Every returned pocket maintains at least `gutter` distance from every artwork frame.
 */
export function resolveSafeNegativeSpaceSlots(
  mountedImageRects: ReadonlyArray<ZineNormalizedRect>,
  gutter = ZINE_NEGATIVE_SPACE_GUTTER,
): { slots: NegativeSpaceSlot[]; coverage: number } {
  if (mountedImageRects.length === 0) {
    return {
      slots: [
        { zone: 'top-band', rect: { x: 0.04, y: 0.04, w: 0.92, h: 0.2 } },
        { zone: 'bottom-band', rect: { x: 0.04, y: 0.72, w: 0.92, h: 0.24 } },
      ],
      coverage: 0,
    };
  }

  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  let areaSum = 0;

  for (const r of mountedImageRects) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.w);
    maxY = Math.max(maxY, r.y + r.h);
    areaSum += Math.max(0, r.w) * Math.max(0, r.h);
  }

  const coverage = Math.min(1, areaSum);
  const candidates: Array<{ zone: NegativeSpaceZoneId; rect: ZineNormalizedRect | null }> = [
    {
      zone: 'bottom-band',
      rect: clampNormalizedRect({
        x: 0.02,
        y: maxY + gutter,
        w: 0.96,
        h: 0.98 - (maxY + gutter),
      }),
    },
    {
      zone: 'top-band',
      rect: clampNormalizedRect({
        x: 0.02,
        y: 0.02,
        w: 0.96,
        h: minY - gutter - 0.02,
      }),
    },
    {
      zone: 'right-margin',
      rect: clampNormalizedRect({
        x: maxX + gutter,
        y: 0.04,
        w: 0.98 - (maxX + gutter),
        h: 0.92,
      }),
    },
    {
      zone: 'left-margin',
      rect: clampNormalizedRect({
        x: 0.02,
        y: 0.04,
        w: minX - gutter - 0.02,
        h: 0.92,
      }),
    },
    // Top-right or bottom-right corner pocket when artwork occupies opposite half
    {
      zone: 'corner-pocket',
      rect:
        minY > 0.16
          ? clampNormalizedRect({ x: 0.62, y: 0.02, w: 0.36, h: minY - gutter - 0.02 })
          : maxY < 0.84
            ? clampNormalizedRect({ x: 0.62, y: maxY + gutter, w: 0.36, h: 0.98 - (maxY + gutter) })
            : null,
    },
  ];

  const slots: NegativeSpaceSlot[] = [];
  for (const cand of candidates) {
    if (!cand.rect) continue;
    const inflatedBlocked = mountedImageRects.some((img) => {
      const padded: ZineNormalizedRect = {
        x: img.x - gutter * 0.5,
        y: img.y - gutter * 0.5,
        w: img.w + gutter,
        h: img.h + gutter,
      };
      return rectsOverlap(cand.rect!, padded);
    });
    if (!inflatedBlocked) {
      slots.push({ zone: cand.zone, rect: cand.rect });
    }
  }

  return { slots, coverage };
}

/**
 * Estimates normalized mounted artwork rectangles for a template so negative-space
 * typography blocks & ornaments are placed deterministically without overlapping images.
 */
export function estimateTemplateMountedRects(
  template: string,
  primaryAspect: number,
  options?: { asymmetricAnchor?: 'left' | 'right' | 'top' },
): ZineNormalizedRect[] {
  const safeRatio = Math.max(0.45, Math.min(2.2, primaryAspect || 0.8));
  const fitCentered = (
    maxW: number,
    maxH: number,
    centerY = 0.45,
    centerX = 0.5,
  ): ZineNormalizedRect => {
    // Printable inner canvas aspect is roughly 0.62 (width/height on portrait phone)
    const canvasAspect = 0.62;
    let w = maxW;
    let h = (w * canvasAspect) / safeRatio;
    if (h > maxH) {
      h = maxH;
      w = (h * safeRatio) / canvasAspect;
    }
    w = Math.min(maxW, Math.max(0.18, w));
    h = Math.min(maxH, Math.max(0.16, h));
    return {
      x: Math.max(0, Math.min(1 - w, centerX - w / 2)),
      y: Math.max(0, Math.min(1 - h, centerY - h / 2)),
      w,
      h,
    };
  };

  if (template === 'full-bleed-edge') {
    return [{ x: 0, y: 0.08, w: 1, h: 0.78 }];
  }
  if (template === 'chapter-opener' || template === 'colophon-end') {
    return [];
  }
  if (template === 'colophon-cover' || template === 'cover-centered') {
    return [fitCentered(0.8, 0.56, 0.43, 0.5)];
  }
  if (template === 'asymmetric-editorial') {
    const anchor = options?.asymmetricAnchor ?? 'left';
    if (anchor === 'left') {
      return [fitCentered(0.62, 0.68, 0.46, 0.33)];
    }
    if (anchor === 'right') {
      return [fitCentered(0.62, 0.68, 0.46, 0.67)];
    }
    return [fitCentered(0.82, 0.52, 0.30, 0.5)];
  }
  if (template === 'asymmetric-solo-left') {
    return [fitCentered(0.76, 0.64, 0.44, 0.40)];
  }
  if (template === 'asymmetric-solo-right') {
    return [fitCentered(0.76, 0.64, 0.44, 0.60)];
  }
  if (template === 'margin-note-portrait') {
    return [fitCentered(0.66, 0.76, 0.48, 0.34)];
  }
  if (template === 'cinematic-letterbox' || template === 'plinth-landscape') {
    return [fitCentered(0.92, 0.54, 0.40, 0.5)];
  }
  if (template === 'detail-study') {
    return [
      { x: 0.04, y: 0.06, w: 0.92, h: 0.46 },
      { x: 0.04, y: 0.56, w: 0.44, h: 0.28 },
    ];
  }
  if (template === 'gallery-baseline') {
    return [{ x: 0.03, y: 0.20, w: 0.94, h: 0.50 }];
  }
  if (template === 'contact-sheet') {
    return [{ x: 0.03, y: 0.14, w: 0.94, h: 0.64 }];
  }
  if (
    template === 'staggered-diptych' ||
    template === 'paired-dialogue' ||
    template === 'anchor-satellite' ||
    template === 'row-justified-23' ||
    template === 'triptych-contact' ||
    template === 'triptych-strip'
  ) {
    return [{ x: 0.03, y: 0.10, w: 0.94, h: 0.70 }];
  }
  if (template === 'full-bleed-editorial') {
    return [fitCentered(0.96, 0.78, 0.46, 0.5)];
  }
  // Default optical-mat-solo
  return [fitCentered(0.84, 0.62, 0.42, 0.5)];
}

/**
 * Computes a deterministic 1:1 magnified detail crop anchor around golden-ratio focal points
 * (never mutates original asset; used purely as a visual transform in `detail-study` & export).
 */
export function computeDeterministicDetailAnchor(seed: number): ZineDetailCropAnchor {
  const presets: ReadonlyArray<ZineDetailCropAnchor> = [
    { fx: 0.38, fy: 0.36, zoom: 2.25 },
    { fx: 0.62, fy: 0.38, zoom: 2.35 },
    { fx: 0.5, fy: 0.42, zoom: 2.2 },
    { fx: 0.42, fy: 0.56, zoom: 2.4 },
    { fx: 0.58, fy: 0.34, zoom: 2.15 },
  ];
  const idx = Math.abs(Math.floor(seed)) % presets.length;
  return presets[idx];
}

export function selectEditionForSession(seed: number): ZineEditionId {
  const idx = Math.abs(Math.floor(seed)) % ZINE_EDITION_ORDER.length;
  return ZINE_EDITION_ORDER[idx];
}

export function toRomanOrdinal(n: number): string {
  const table = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];
  return table[Math.max(0, Math.min(table.length - 1, n - 1))] ?? String(n);
}

/**
 * Solves a complete, edition-coherent, collision-free `ZinePageCompositionSpec` for a page.
 */
export function composePageVisualSpec(params: {
  editionId: ZineEditionId;
  template: string;
  pageIndex: number;
  primaryAspect: number;
  imageCount: number;
  seed: number;
  variantIndex?: number;
  chapterMeta?: ZineChapterOpenerMeta;
}): ZinePageCompositionSpec {
  const {
    editionId,
    template,
    pageIndex,
    primaryAspect,
    seed,
    variantIndex = 0,
    chapterMeta,
  } = params;

  const profile = ZINE_EDITION_PROFILES[editionId] ?? ZINE_EDITION_PROFILES['modern-museum'];
  const hash = Math.abs(seed + pageIndex * 131 + variantIndex * 37);

  const asymmetricAnchors: ReadonlyArray<'left' | 'right' | 'top'> = ['left', 'right', 'top'];
  const asymmetricAnchor =
    template === 'asymmetric-editorial'
      ? asymmetricAnchors[hash % asymmetricAnchors.length]
      : undefined;

  const baselineAxis: 'centerline' | 'bottom' | undefined =
    template === 'gallery-baseline'
      ? hash % 2 === 0
        ? 'centerline'
        : 'bottom'
      : undefined;

  const detailCropAnchor =
    template === 'detail-study'
      ? computeDeterministicDetailAnchor(seed + pageIndex * 17 + variantIndex * 7)
      : undefined;

  // Pick mount strictly within the edition's aesthetic palette (full-bleed skips heavy frame)
  const frameMount: ZineFrameMountStyle =
    template === 'full-bleed-edge' || template === 'full-bleed-editorial'
      ? 'raw-bevel'
      : profile.preferredMounts[hash % profile.preferredMounts.length];

  const mountedRects = estimateTemplateMountedRects(template, primaryAspect, { asymmetricAnchor });
  const { slots, coverage } = resolveSafeNegativeSpaceSlots(mountedRects);

  const isSpecialUnframed =
    template === 'chapter-opener' ||
    template === 'colophon-end' ||
    template === 'colophon-cover' ||
    template === 'cover-centered';

  // Automatic degradation when coverage > 78% (prevents visual crowding & text overlap)
  if (isSpecialUnframed || (coverage > ZINE_MAX_DECORATED_COVERAGE && template !== 'full-bleed-edge')) {
    return {
      editionId,
      frameMount,
      baselineAxis,
      asymmetricAnchor,
      detailCropAnchor,
      chapterMeta,
      blocks: [],
      paletteWidget: isSpecialUnframed ? 'proportional-bar' : 'none',
      printMarks: template === 'colophon-end' ? [] : profile.preferredPrintMarks.slice(0, 1),
      paperTexture: profile.paperTexture,
      degradedMinimal: !isSpecialUnframed,
    };
  }

  const placedBlocks: ZinePlacedBlock[] = [];
  const usedZones = new Set<NegativeSpaceZoneId>();

  const tryPlaceBlock = (
    kind: ZineTypographyBlockKind,
    preferredZones: NegativeSpaceZoneId[],
  ): boolean => {
    const req = BLOCK_MIN_DIMENSIONS[kind];
    for (const z of preferredZones) {
      if (usedZones.has(z)) continue;
      const slot = slots.find((s) => s.zone === z);
      if (!slot) continue;
      if (slot.rect.w >= req.minW && slot.rect.h >= req.minH) {
        const align: 'left' | 'center' | 'right' =
          z === 'right-margin' || z === 'corner-pocket'
            ? 'right'
            : kind === 'cinema-title-band'
              ? 'center'
              : 'left';
        placedBlocks.push({
          kind,
          zone: z,
          rect: { ...slot.rect },
          align,
        });
        usedZones.add(z);
        return true;
      }
    }
    return false;
  };

  // Pick 1 primary editorial block (+ optional watermark folio in a separate unoccupied pocket)
  const blockPool = profile.preferredBlocks;
  const primaryKind = blockPool[hash % blockPool.length];
  if (primaryKind === 'vertical-margin') {
    if (!tryPlaceBlock('vertical-margin', ['right-margin', 'left-margin'])) {
      tryPlaceBlock('wall-label', ['bottom-band', 'top-band']);
    }
  } else if (primaryKind === 'cinema-title-band') {
    if (!tryPlaceBlock('cinema-title-band', ['bottom-band', 'top-band'])) {
      tryPlaceBlock('wall-label', ['bottom-band', 'top-band']);
    }
  } else if (primaryKind === 'swiss-spec-grid') {
    if (!tryPlaceBlock('swiss-spec-grid', ['bottom-band', 'top-band'])) {
      tryPlaceBlock('wall-label', ['bottom-band', 'right-margin', 'left-margin']);
    }
  } else if (primaryKind === 'watermark-folio') {
    tryPlaceBlock('watermark-folio', ['corner-pocket', 'top-band', 'right-margin', 'left-margin']);
    tryPlaceBlock('wall-label', ['bottom-band']);
  } else {
    tryPlaceBlock('wall-label', ['bottom-band', 'right-margin', 'left-margin', 'top-band']);
  }

  // Secondary watermark folio in modern-museum / poetic-magazine if top/corner pocket is genuinely open
  if (
    (editionId === 'modern-museum' || editionId === 'poetic-magazine') &&
    !placedBlocks.some((b) => b.kind === 'watermark-folio') &&
    hash % 2 === 0
  ) {
    tryPlaceBlock('watermark-folio', ['corner-pocket', 'top-band']);
  }

  const paletteWidget: ZinePaletteWidgetKind =
    placedBlocks.length === 0
      ? 'none'
      : profile.preferredPalettes[hash % profile.preferredPalettes.length];

  const printMarks: ZinePrintMarkKind[] =
    coverage > 0.72
      ? []
      : profile.preferredPrintMarks.filter((_, i) => (hash + i) % 2 === 0).slice(0, 2);

  return {
    editionId,
    frameMount,
    baselineAxis,
    asymmetricAnchor,
    detailCropAnchor,
    chapterMeta,
    blocks: placedBlocks,
    paletteWidget,
    printMarks,
    paperTexture: profile.paperTexture,
    degradedMinimal: placedBlocks.length === 0,
  };
}
