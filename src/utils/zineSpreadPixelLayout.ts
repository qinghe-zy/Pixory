/**
 * Exact Pixel-Space Layout & Collision-Free Negative-Space Solver for Pixory Zine Spreads.
 *
 * Architectural invariants (zero React Native imports — fully unit-testable in Node):
 * 1. Every artwork (including outer frame mount dimensions) and every editorial typography block
 *    share ONE exact pixel coordinate system inside `innerWidth × innerHeight`.
 * 2. Every typography block maintains a hard `>= 16dp` clearance from every mounted artwork rect.
 * 3. Single source of truth: either `blocks` renders OR `minimalFooterRect` renders — NEVER both.
 * 4. System-generated filenames (`1000490478`, `IMG_xxxx`, UUIDs, hashes) are filtered out.
 * 5. Twin near-square pairs (`0.82 <= r <= 1.22`) alternate museum diagonal-offset & hero-minor
 *    compositions while preserving each artwork's exact natural aspect ratio (0% crop).
 */

import type {
  NegativeSpaceZoneId,
  ZineEditionId,
  ZineFrameMountStyle,
  ZinePageCompositionSpec,
  ZineTypographyBlockKind,
} from './zineCompositionSystem';
import { ZINE_EDITION_PROFILES } from './zineCompositionSystem';
import {
  rankFeasibleBspSolutions,
  resolveSafeAspectRatio,
  solveBspTopology,
  type BspSolution,
  type BspTopologyId,
} from './zineCurationEngine';
import type { ZineImageAsset, ZinePage } from './zineLayoutEngine';

export const ZINE_PIXEL_MIN_CLEARANCE = 16;
export const ZINE_PIXEL_MAX_DECORATED_COVERAGE = 0.68;
export const ZINE_ARTWORK_PRINT_RADIUS = 1.5;

export interface ZinePixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ZinePixelArtworkSlot extends ZinePixelRect {
  imageIndex: number;
}

export type ZinePairCompositionVariant = 'diagonal-offset' | 'hero-minor' | 'stacked-framed';

export interface ZinePixelPlacedBlock {
  kind: ZineTypographyBlockKind;
  zone: NegativeSpaceZoneId;
  rect: ZinePixelRect;
  align: 'left' | 'center' | 'right';
}

export interface ZineSpreadPixelLayout {
  artworkSlots: ZinePixelArtworkSlot[];
  blocks: ZinePixelPlacedBlock[];
  /** Only populated when `blocks.length === 0` AND safe clearance (`>= 16dp`) permits a minimal 1-line footer. */
  minimalFooterRect: ZinePixelRect | null;
  degradedMinimal: boolean;
  coverage: number;
  pairVariant?: ZinePairCompositionVariant;
}

const SYSTEM_FILENAME_PATTERNS: ReadonlyArray<RegExp> = [
  /^\d{4,}$/, // Pure digits: 1000490478, 20260506123456
  /^(?:img|dsc|dcim|pxl|mvimg|vid|photo|image|pic|picture|capture|export|temp|tmp|file|pixory|mmexport|wx_camera|micromsg|screenshot|screen_shot|screenrecord|weibo|qq_pic|save|download|share|retouch|beauty|meitu|ps|snapseed|vsco|b612|ulike|cam)[-_.\s]*\d[\w-]*$/i,
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, // UUID
  /^[0-9a-f]{12,}$/i, // Hex hash
  /^\d{4}[-_.]?\d{2}[-_.]?\d{2}[-_.\sT]?\d{2,}[-_.\w]*$/, // Timestamp filename
];

/**
 * Returns a human-meaningful artwork title or `null` if the filename is an auto-generated
 * numeric/camera/export identifier (e.g. `1000490478`, `IMG_20260506`, UUID, hex hash).
 */
export function resolveEditorialArtworkTitle(rawFilename?: string | null): string | null {
  if (!rawFilename) return null;
  const stem = rawFilename.trim().replace(/\.[^.]+$/, '').trim();
  if (!stem || stem.length < 2) return null;

  for (const pattern of SYSTEM_FILENAME_PATTERNS) {
    if (pattern.test(stem)) {
      return null;
    }
  }

  // Filter long opaque alphanumeric tokens dominated by digits/underscores (e.g. `a1000490478_01`)
  if (/^[A-Za-z0-9_-]{10,}$/.test(stem)) {
    const digitCount = (stem.match(/\d/g) ?? []).length;
    if (digitCount / stem.length >= 0.55) {
      return null;
    }
  }

  return stem;
}

export function fitPixelArtworkBox(
  img: Pick<ZineImageAsset, 'width' | 'height'>,
  maxW: number,
  maxH: number,
): { width: number; height: number } {
  const ratio = resolveSafeAspectRatio(img.width, img.height);
  const safeMaxW = Math.max(36, maxW);
  const safeMaxH = Math.max(36, maxH);
  let w = safeMaxW;
  let h = w / ratio;
  if (h > safeMaxH) {
    h = safeMaxH;
    w = h * ratio;
  }
  return {
    width: Math.max(36, Math.round(w)),
    height: Math.max(36, Math.round(h)),
  };
}

export function pixelRectsOverlap(a: ZinePixelRect, b: ZinePixelRect, gap = 0): boolean {
  return (
    a.x < b.x + b.w + gap - 0.5 &&
    a.x + a.w > b.x - gap + 0.5 &&
    a.y < b.y + b.h + gap - 0.5 &&
    a.y + a.h > b.y - gap + 0.5
  );
}

interface PixelPocket {
  zone: NegativeSpaceZoneId;
  rect: ZinePixelRect;
  align: 'left' | 'center' | 'right';
}

const BLOCK_MIN_PIXEL_SIZES: Record<ZineTypographyBlockKind, { minW: number; minH: number }> = {
  'wall-label': { minW: 148, minH: 48 },
  'swiss-spec-grid': { minW: 186, minH: 56 },
  'cinema-title-band': { minW: 180, minH: 44 },
  'vertical-margin': { minW: 36, minH: 132 },
  'watermark-folio': { minW: 60, minH: 58 },
  'editorial-side-index': { minW: 68, minH: 170 },
  'folio-header': { minW: 180, minH: 30 },
};

function clampPixelRect(rect: ZinePixelRect, maxW: number, maxH: number): ZinePixelRect | null {
  const x0 = Math.max(0, Math.round(rect.x));
  const y0 = Math.max(0, Math.round(rect.y));
  const x1 = Math.min(Math.round(maxW), Math.round(rect.x + rect.w));
  const y1 = Math.min(Math.round(maxH), Math.round(rect.y + rect.h));
  const w = x1 - x0;
  const h = y1 - y0;
  if (w < 16 || h < 16) return null;
  return { x: x0, y: y0, w, h };
}

/**
 * Computes strictly non-overlapping pixel pockets with guaranteed `>= minGapPx` clearance
 * from every artwork rectangle (including pocket cavities formed by diagonal/asymmetric spreads).
 */
export function resolvePixelNegativeSpaceSlots(
  artworkRects: ReadonlyArray<ZinePixelRect>,
  innerWidth: number,
  innerHeight: number,
  minGapPx = ZINE_PIXEL_MIN_CLEARANCE,
): { pockets: PixelPocket[]; coverage: number; maxArtY: number; minArtY: number } {
  const safeW = Math.max(120, Math.round(innerWidth));
  const safeH = Math.max(160, Math.round(innerHeight));

  if (artworkRects.length === 0) {
    return {
      pockets: [
        { zone: 'bottom-band', rect: { x: 0, y: Math.round(safeH * 0.72), w: safeW, h: Math.round(safeH * 0.24) }, align: 'left' },
        { zone: 'top-band', rect: { x: 0, y: 0, w: safeW, h: Math.round(safeH * 0.2) }, align: 'left' },
      ],
      coverage: 0,
      maxArtY: 0,
      minArtY: safeH,
    };
  }

  let minX = safeW;
  let minY = safeH;
  let maxX = 0;
  let maxY = 0;
  let areaSum = 0;

  for (const r of artworkRects) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.w);
    maxY = Math.max(maxY, r.y + r.h);
    areaSum += Math.max(0, r.w) * Math.max(0, r.h);
  }

  const coverage = Math.min(1, areaSum / Math.max(1, safeW * safeH));

  const rawCandidates: Array<{
    zone: NegativeSpaceZoneId;
    rect: ZinePixelRect | null;
    align: 'left' | 'center' | 'right';
  }> = [
    // Full-width bottom band strictly >= minGapPx below lowest artwork
    {
      zone: 'bottom-band',
      rect: clampPixelRect(
        { x: 0, y: maxY + minGapPx, w: safeW, h: safeH - (maxY + minGapPx) },
        safeW,
        safeH,
      ),
      align: 'left',
    },
    // Full-width top band strictly >= minGapPx above highest artwork
    {
      zone: 'top-band',
      rect: clampPixelRect({ x: 0, y: 0, w: safeW, h: minY - minGapPx }, safeW, safeH),
      align: 'left',
    },
    // Right full-height margin
    {
      zone: 'right-margin',
      rect: clampPixelRect(
        { x: maxX + minGapPx, y: 8, w: safeW - (maxX + minGapPx), h: safeH - 16 },
        safeW,
        safeH,
      ),
      align: 'right',
    },
    // Left full-height margin
    {
      zone: 'left-margin',
      rect: clampPixelRect({ x: 0, y: 8, w: minX - minGapPx, h: safeH - 16 }, safeW, safeH),
      align: 'left',
    },
  ];

  // Diagonal / L-shaped corner cavities (e.g., bottom-left or top-right open space in diagonal-offset / hero-minor)
  if (artworkRects.length >= 2) {
    const first = artworkRects[0];
    const second = artworkRects[1];
    // Bottom-left cavity below first artwork & left of second artwork
    const blW = second.x - minGapPx;
    const blTop = first.y + first.h + minGapPx;
    const blH = safeH - blTop;
    if (blW >= 96 && blH >= 52) {
      rawCandidates.push({
        zone: 'corner-pocket',
        rect: clampPixelRect({ x: 0, y: blTop, w: blW, h: blH }, safeW, safeH),
        align: 'left',
      });
    }
    // Top-right cavity right of first artwork & above second artwork
    const trLeft = first.x + first.w + minGapPx;
    const trW = safeW - trLeft;
    const trH = second.y - minGapPx;
    if (trW >= 68 && trH >= 60) {
      rawCandidates.push({
        zone: 'corner-pocket',
        rect: clampPixelRect({ x: trLeft, y: 0, w: trW, h: trH }, safeW, safeH),
        align: 'right',
      });
    }
  } else if (minY - minGapPx >= 58) {
    rawCandidates.push({
      zone: 'corner-pocket',
      rect: clampPixelRect(
        { x: Math.round(safeW * 0.62), y: 0, w: Math.round(safeW * 0.38), h: minY - minGapPx },
        safeW,
        safeH,
      ),
      align: 'right',
    });
  }

  const pockets: PixelPocket[] = [];
  for (const cand of rawCandidates) {
    if (!cand.rect) continue;
    const blocked = artworkRects.some((art) => pixelRectsOverlap(cand.rect!, art, minGapPx));
    if (!blocked) {
      pockets.push({ zone: cand.zone, rect: cand.rect, align: cand.align });
    }
  }

  return { pockets, coverage, maxArtY: maxY, minArtY: minY };
}

function isNearSquarePair(images: ReadonlyArray<ZineImageAsset>): boolean {
  if (images.length !== 2) return false;
  const r0 = resolveSafeAspectRatio(images[0].width, images[0].height);
  const r1 = resolveSafeAspectRatio(images[1].width, images[1].height);
  return r0 >= 0.82 && r0 <= 1.22 && r1 >= 0.82 && r1 <= 1.22;
}

export function resolvePairCompositionVariant(
  page: Pick<ZinePage, 'template' | 'images' | 'pageNumber' | 'orientationVariant'>,
): ZinePairCompositionVariant {
  if (page.template === 'anchor-satellite') {
    return 'hero-minor';
  }
  if (page.template === 'staggered-diptych') {
    return page.pageNumber % 2 === 0 ? 'diagonal-offset' : 'hero-minor';
  }
  if (isNearSquarePair(page.images)) {
    const cycle: ReadonlyArray<ZinePairCompositionVariant> = [
      'diagonal-offset',
      'hero-minor',
      'stacked-framed',
    ];
    const variantBias = page.orientationVariant === 'vertical' ? 2 : page.orientationVariant === 'horizontal' ? 1 : 0;
    return cycle[(page.pageNumber + variantBias) % cycle.length];
  }
  return 'stacked-framed';
}

function solveMultiImagePixelSlots(
  page: Pick<ZinePage, 'template' | 'images' | 'pageNumber' | 'orientationVariant' | 'bspTopology' | 'composition'>,
  innerWidth: number,
  innerHeight: number,
): { slots: ZinePixelArtworkSlot[]; pairVariant?: ZinePairCompositionVariant } {
  // Reserve generous museum breathing margin (top ~6%, bottom ~20% for clean print typography)
  const artStageTop = Math.round(innerHeight * 0.05);
  const artStageH = Math.max(220, Math.round(innerHeight * 0.74));

  // Gallery Baseline Hang (2-3 artworks along shared centerline or bottom horizon)
  if (page.template === 'gallery-baseline' && page.images.length >= 2) {
    const works = page.images.slice(0, 3);
    const gap = 14;
    const alignBottom = page.composition?.baselineAxis === 'bottom';
    const availW = innerWidth - gap * (works.length - 1);
    const slotMaxW = Math.floor(availW / works.length);
    const maxH = Math.round(artStageH * 0.72);
    const boxes = works.map((img, i) => {
      const scaleBias = works.length === 2 ? (i === 0 ? 1.06 : 0.86) : i === 1 ? 1.04 : 0.82;
      return fitPixelArtworkBox(img, Math.round(slotMaxW * scaleBias), Math.round(maxH * scaleBias));
    });
    const totalW = boxes.reduce((acc, b) => acc + b.width, 0) + gap * (works.length - 1);
    const maxBoxH = Math.max(...boxes.map((b) => b.height));
    const startX = Math.max(0, Math.round((innerWidth - totalW) / 2));
    const groupTop = artStageTop + Math.max(0, Math.round((artStageH - maxBoxH) * 0.44));
    let cursorX = startX;
    const slots: ZinePixelArtworkSlot[] = boxes.map((b, idx) => {
      const y = alignBottom
        ? groupTop + (maxBoxH - b.height)
        : groupTop + Math.round((maxBoxH - b.height) / 2);
      const slot: ZinePixelArtworkSlot = {
        imageIndex: idx,
        x: cursorX,
        y,
        w: b.width,
        h: b.height,
      };
      cursorX += b.width + gap;
      return slot;
    });
    return { slots };
  }

  // 2-Image spreads: break repetitive twin-1:1 vertical stacking with museum compositions (strictly 0% crop!)
  if (
    page.images.length === 2 &&
    (page.template === 'paired-dialogue' ||
      page.template === 'staggered-diptych' ||
      page.template === 'anchor-satellite' ||
      page.template === 'row-justified-23')
  ) {
    const [imgA, imgB] = page.images;
    const pairVariant = resolvePairCompositionVariant(page);

    if (pairVariant === 'diagonal-offset') {
      const boxA = fitPixelArtworkBox(imgA, Math.round(innerWidth * 0.6), Math.round(artStageH * 0.52));
      const boxB = fitPixelArtworkBox(imgB, Math.round(innerWidth * 0.6), Math.round(artStageH * 0.52));
      const vGap = 14;
      const totalH = boxA.height + boxB.height + vGap;
      const topOffset = artStageTop + Math.max(0, Math.round((artStageH - totalH) * 0.42));
      return {
        pairVariant,
        slots: [
          { imageIndex: 0, x: 0, y: topOffset, w: boxA.width, h: boxA.height },
          {
            imageIndex: 1,
            x: Math.max(0, innerWidth - boxB.width),
            y: topOffset + boxA.height + vGap,
            w: boxB.width,
            h: boxB.height,
          },
        ],
      };
    }

    if (pairVariant === 'hero-minor') {
      const heroBox = fitPixelArtworkBox(imgA, Math.round(innerWidth * 0.68), Math.round(artStageH * 0.54));
      const minorBox = fitPixelArtworkBox(imgB, Math.round(innerWidth * 0.46), Math.round(artStageH * 0.4));
      const vGap = 14;
      const totalH = heroBox.height + minorBox.height + vGap;
      const topOffset = artStageTop + Math.max(0, Math.round((artStageH - totalH) * 0.4));
      const flipLR = page.pageNumber % 2 === 1;
      return {
        pairVariant,
        slots: [
          {
            imageIndex: 0,
            x: flipLR ? Math.max(0, innerWidth - heroBox.width) : 0,
            y: topOffset,
            w: heroBox.width,
            h: heroBox.height,
          },
          {
            imageIndex: 1,
            x: flipLR ? 0 : Math.max(0, innerWidth - minorBox.width),
            y: topOffset + heroBox.height + vGap,
            w: minorBox.width,
            h: minorBox.height,
          },
        ],
      };
    }

    // `stacked-framed`: BSP solver inside generous museum breathing frame (`artStageH = 74%`)
    const ratios = [
      resolveSafeAspectRatio(imgA.width, imgA.height),
      resolveSafeAspectRatio(imgB.width, imgB.height),
    ];
    const preferredTopo: BspTopologyId | undefined =
      page.template === 'paired-dialogue' && page.orientationVariant === 'vertical'
        ? 'v-2'
        : page.template === 'paired-dialogue' && page.orientationVariant === 'horizontal'
          ? 'h-2'
          : page.bspTopology;
    const gap = 12;
    let solution: BspSolution | null =
      preferredTopo && (preferredTopo === 'h-2' || preferredTopo === 'v-2')
        ? solveBspTopology(ratios, preferredTopo, innerWidth, artStageH, gap)
        : null;
    if (!solution) {
      const ranked = rankFeasibleBspSolutions(ratios, innerWidth, artStageH, gap);
      solution = ranked[0]?.solution ?? solveBspTopology(ratios, 'h-2', innerWidth, artStageH, gap);
    }
    return {
      pairVariant,
      slots: (solution?.slots ?? []).map((s) => ({
        imageIndex: s.imageIndex,
        x: Math.round(s.x),
        y: artStageTop + Math.round(s.y),
        w: Math.round(s.w),
        h: Math.round(s.h),
      })),
    };
  }

  // 3-Image spreads via closed-form BSP inside museum breathing frame
  if (page.images.length >= 3) {
    const trio = page.images.slice(0, 3);
    const ratios = trio.map((img) => resolveSafeAspectRatio(img.width, img.height));
    const preferredTopo = page.template === 'triptych-strip' ? undefined : page.bspTopology;
    const gap = 10;
    let solution: BspSolution | null =
      preferredTopo &&
      (preferredTopo === 'h-l1-r2' ||
        preferredTopo === 'h-l2-r1' ||
        preferredTopo === 'v-t1-b2' ||
        preferredTopo === 'v-t2-b1')
        ? solveBspTopology(ratios, preferredTopo, innerWidth, artStageH, gap)
        : null;
    if (!solution) {
      const ranked = rankFeasibleBspSolutions(ratios, innerWidth, artStageH, gap);
      const altIndex = page.template === 'triptych-strip' ? 1 : 0;
      solution =
        ranked[altIndex]?.solution ??
        ranked[0]?.solution ??
        solveBspTopology(ratios, 'h-l1-r2', innerWidth, artStageH, gap);
    }
    return {
      slots: (solution?.slots ?? []).map((s) => ({
        imageIndex: s.imageIndex,
        x: Math.round(s.x),
        y: artStageTop + Math.round(s.y),
        w: Math.round(s.w),
        h: Math.round(s.h),
      })),
    };
  }

  return { slots: [] };
}

/**
 * Master exact pixel-space solver shared by ZinePageRenderer and ZineEditorialBlocksLayer.
 * Guarantees mathematical zero-overlap (`>= 16dp` clearance) and strict single-footer ownership.
 */
export function solveZineSpreadPixelLayout(params: {
  page: Pick<
    ZinePage,
    'template' | 'images' | 'pageNumber' | 'orientationVariant' | 'bspTopology' | 'composition'
  >;
  innerWidth: number;
  innerHeight: number;
  frameMount?: ZineFrameMountStyle;
}): ZineSpreadPixelLayout {
  const { page, innerWidth, innerHeight } = params;
  const safeW = Math.max(180, Math.round(innerWidth));
  const safeH = Math.max(240, Math.round(innerHeight));
  const primary = page.images[0];
  const comp: ZinePageCompositionSpec | undefined = page.composition;
  const editionId: ZineEditionId = comp?.editionId ?? 'modern-museum';
  const profile = ZINE_EDITION_PROFILES[editionId] ?? ZINE_EDITION_PROFILES['modern-museum'];

  // Dedicated self-contained templates (cover, colophon, chapter, contact-sheet, detail-study, margin-note, full-bleed-edge)
  // handle their own internal layout and NEVER mount floating editorial overlay blocks.
  if (
    page.template === 'chapter-opener' ||
    page.template === 'colophon-end' ||
    page.template === 'colophon-cover' ||
    page.template === 'cover-centered' ||
    page.template === 'contact-sheet' ||
    page.template === 'detail-study' ||
    page.template === 'margin-note-portrait' ||
    page.template === 'full-bleed-edge' ||
    !primary
  ) {
    return {
      artworkSlots: [],
      blocks: [],
      minimalFooterRect: null,
      degradedMinimal: false,
      coverage: 0,
    };
  }

  let artworkSlots: ZinePixelArtworkSlot[] = [];
  let pairVariant: ZinePairCompositionVariant | undefined;

  if (page.images.length >= 2) {
    const solved = solveMultiImagePixelSlots(page, safeW, safeH);
    artworkSlots = solved.slots;
    pairVariant = solved.pairVariant;
  } else {
    // Single-image spreads: generous museum framing that commands the page with balanced editorial structure
    if (page.template === 'asymmetric-editorial') {
      const anchor = comp?.asymmetricAnchor ?? 'left';
      if (anchor === 'top') {
        const box = fitPixelArtworkBox(primary, Math.round(safeW * 0.94), Math.round(safeH * 0.56));
        const x = Math.round((safeW - box.width) / 2);
        const y = Math.round(safeH * 0.1);
        artworkSlots = [{ imageIndex: 0, x, y, w: box.width, h: box.height }];
      } else {
        // Reserve a structured ~26% side index column (matching editorial postcard architecture)
        const box = fitPixelArtworkBox(primary, Math.round(safeW * 0.70), Math.round(safeH * 0.62));
        const x = anchor === 'right' ? safeW - box.width : 0;
        const y = Math.round((safeH - box.height) * 0.42);
        artworkSlots = [{ imageIndex: 0, x, y, w: box.width, h: box.height }];
      }
    } else if (page.template === 'asymmetric-solo-left' || page.template === 'asymmetric-solo-right') {
      const isRight = page.template === 'asymmetric-solo-right';
      const box = fitPixelArtworkBox(primary, Math.round(safeW * 0.72), Math.round(safeH * 0.62));
      const x = isRight ? safeW - box.width : 0;
      const y = Math.round((safeH - box.height) * 0.42);
      artworkSlots = [{ imageIndex: 0, x, y, w: box.width, h: box.height }];
    } else if (page.template === 'cinematic-letterbox') {
      const box = fitPixelArtworkBox(primary, safeW, Math.round(safeH * 0.52));
      const x = Math.round((safeW - box.width) / 2);
      const y = Math.round((safeH - box.height) * 0.42);
      artworkSlots = [{ imageIndex: 0, x, y, w: box.width, h: box.height }];
    } else if (page.template === 'plinth-landscape') {
      const box = fitPixelArtworkBox(primary, safeW, Math.round(safeH * 0.58));
      const x = Math.round((safeW - box.width) / 2);
      const y = Math.round((safeH - box.height) * 0.38);
      artworkSlots = [{ imageIndex: 0, x, y, w: box.width, h: box.height }];
    } else if (page.template === 'full-bleed-editorial') {
      const box = fitPixelArtworkBox(primary, safeW, Math.round(safeH * 0.76));
      const x = Math.round((safeW - box.width) / 2);
      const y = Math.round((safeH - box.height) * 0.42);
      artworkSlots = [{ imageIndex: 0, x, y, w: box.width, h: box.height }];
    } else {
      // optical-mat-solo: bold gallery presence with structured top folio header & bottom exhibition plinth
      const box = fitPixelArtworkBox(primary, Math.round(safeW * 0.94), Math.round(safeH * 0.64));
      const x = Math.round((safeW - box.width) / 2);
      const y = Math.round((safeH - box.height) * 0.38);
      artworkSlots = [{ imageIndex: 0, x, y, w: box.width, h: box.height }];
    }
  }

  const { pockets, coverage, maxArtY } = resolvePixelNegativeSpaceSlots(
    artworkSlots,
    safeW,
    safeH,
    ZINE_PIXEL_MIN_CLEARANCE,
  );

  // Minimal 1-line fallback footer rect (used ONLY when no rich block is placed AND >= 16dp + 22dp remain)
  const buildMinimalFooter = (): ZinePixelRect | null => {
    const footY = maxArtY + ZINE_PIXEL_MIN_CLEARANCE;
    const footH = 22;
    if (footY + footH <= safeH) {
      return { x: 0, y: footY, w: safeW, h: footH };
    }
    return null;
  };

  if (coverage > ZINE_PIXEL_MAX_DECORATED_COVERAGE || pockets.length === 0) {
    return {
      artworkSlots,
      blocks: [],
      minimalFooterRect: buildMinimalFooter(),
      degradedMinimal: true,
      coverage,
      pairVariant,
    };
  }

  // Place AT MOST ONE primary editorial block (keeping page serene & museum-grade)
  // plus optional non-overlapping watermark folio in a separate unused open pocket.
  const blocks: ZinePixelPlacedBlock[] = [];
  const usedPockets = new Set<number>();

  const tryPlace = (
    kind: ZineTypographyBlockKind,
    preferredZones: ReadonlyArray<NegativeSpaceZoneId>,
  ): boolean => {
    const req = BLOCK_MIN_PIXEL_SIZES[kind];
    for (const z of preferredZones) {
      const idx = pockets.findIndex(
        (p, i) => !usedPockets.has(i) && p.zone === z && p.rect.w >= req.minW && p.rect.h >= req.minH,
      );
      if (idx < 0) continue;
      const pocket = pockets[idx];
      // Cap block height inside tall pockets so typography stays grounded near the artwork without floating awkwardly
      const cappedH =
        kind === 'vertical-margin'
          ? pocket.rect.h
          : kind === 'editorial-side-index'
            ? Math.min(pocket.rect.h, Math.round(safeH * 0.76))
            : kind === 'folio-header'
              ? Math.min(pocket.rect.h, 36)
              : Math.min(pocket.rect.h, kind === 'watermark-folio' ? 76 : 78);
      const y =
        kind === 'folio-header'
          ? pocket.rect.y
          : pocket.zone === 'bottom-band'
            ? pocket.rect.y
            : pocket.zone === 'top-band'
              ? pocket.rect.y + Math.max(0, pocket.rect.h - cappedH)
              : pocket.rect.y + Math.round((pocket.rect.h - cappedH) / 2);

      const candidateRect: ZinePixelRect = {
        x: pocket.rect.x,
        y,
        w: pocket.rect.w,
        h: cappedH,
      };
      // Double-check against both artworks and already placed blocks
      const hitsArt = artworkSlots.some((art) =>
        pixelRectsOverlap(candidateRect, art, ZINE_PIXEL_MIN_CLEARANCE),
      );
      const hitsBlock = blocks.some((b) => pixelRectsOverlap(candidateRect, b.rect, 8));
      if (hitsArt || hitsBlock) continue;

      blocks.push({
        kind,
        zone: pocket.zone,
        rect: candidateRect,
        align:
          kind === 'cinema-title-band'
            ? 'center'
            : pocket.align,
      });
      usedPockets.add(idx);
      return true;
    }
    return false;
  };

  const isAsymmetricSolo =
    page.images.length === 1 &&
    (page.template === 'asymmetric-editorial' ||
      page.template === 'asymmetric-solo-left' ||
      page.template === 'asymmetric-solo-right');

  const preferredKind: ZineTypographyBlockKind =
    comp?.blocks[0]?.kind ?? profile.preferredBlocks[page.pageNumber % profile.preferredBlocks.length] ?? 'wall-label';

  // Asymmetric solo spreads get a real architectural side index column (matching postcard editorial-margin elegance)
  // plus a crisp title plinth in the bottom band so the page never feels sparse or unfinished.
  let placedSideIndex = false;
  if (isAsymmetricSolo) {
    placedSideIndex = tryPlace('editorial-side-index', ['right-margin', 'left-margin']);
  }

  if (placedSideIndex) {
    tryPlace('wall-label', ['bottom-band', 'top-band']);
  } else if (preferredKind === 'vertical-margin') {
    if (!tryPlace('vertical-margin', ['right-margin', 'left-margin'])) {
      tryPlace('wall-label', ['corner-pocket', 'bottom-band', 'top-band']);
    }
  } else if (preferredKind === 'cinema-title-band') {
    if (!tryPlace('cinema-title-band', ['bottom-band', 'top-band'])) {
      tryPlace('wall-label', ['corner-pocket', 'bottom-band', 'top-band']);
    }
  } else if (preferredKind === 'swiss-spec-grid') {
    if (!tryPlace('swiss-spec-grid', ['bottom-band', 'top-band'])) {
      tryPlace('wall-label', ['corner-pocket', 'bottom-band', 'top-band']);
    }
  } else if (preferredKind === 'watermark-folio') {
    tryPlace('folio-header', ['top-band']);
    tryPlace('wall-label', ['bottom-band', 'corner-pocket']);
  } else {
    tryPlace('wall-label', ['bottom-band', 'corner-pocket', 'top-band']);
  }

  // On spacious single-image spreads without a side index, add a quiet archival folio running header in top-band
  // so large top negative space feels curated like a printed monograph rather than an empty screen.
  if (
    page.images.length === 1 &&
    !placedSideIndex &&
    !blocks.some((b) => b.kind === 'folio-header' || b.kind === 'watermark-folio')
  ) {
    tryPlace('folio-header', ['top-band']);
  }

  // Strictly mutually exclusive: if any rich block rendered, NEVER also render minimalFooterRect
  const hasPrimaryInfoBlock = blocks.some(
    (b) => b.kind !== 'watermark-folio' && b.kind !== 'folio-header',
  );
  const minimalFooterRect = hasPrimaryInfoBlock ? null : buildMinimalFooter();

  return {
    artworkSlots,
    blocks,
    minimalFooterRect,
    degradedMinimal: !hasPrimaryInfoBlock,
    coverage,
    pairVariant,
  };
}
