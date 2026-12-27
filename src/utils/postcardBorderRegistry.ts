/**
 * Declarative Paper-Craft Postcard Border Registry (WP1):
 * - Pure TypeScript (zero React Native imports) so Node unit tests run directly.
 * - Single source of truth for SVG `<Path>` (`react-native-svg` 15.x) AND WebView Canvas `Path2D`.
 * - ZERO `<ClipPath>` dependency (immune to Android Fabric ClipPath path-caching bugs).
 * - Extensible contract supporting `parametric-svg`, `skia-shader`, `nine-slice-svg`, and
 *   `fixed-ratio-overlay` so future Figma SVG corners or transparent PNG overlays plug right in.
 */

import { generateDeckleEdgeGeometry } from './deckleEdgeGeometry';
import { oklabToOklch, oklabToSrgb, srgbToOklab } from './oklabColor';
import { resolveSafeAspectRatio } from './zineCurationEngine';
import type { ZineImageAsset, ZinePaperFinish } from './zineLayoutEngine';

export type PostcardAspectPreset = '3:4' | '3:2' | '1:1' | '9:16';
export type PostcardStyleCategory = 'classic' | 'craft';
export type PostcardBorderRenderMode =
  | 'parametric-svg'
  | 'skia-shader'
  | 'nine-slice-svg'
  | 'fixed-ratio-overlay';

export type PostcardCraftBorderId =
  | 'postage-stamp'
  | 'ticket-stub'
  | 'airmail-editorial'
  | 'film-strip-35mm'
  | 'chamfered-exlibris'
  | 'octagonal-bevel'
  | 'cathedral-arch'
  | 'archival-hangtag'
  | 'slide-mount-120'
  | 'binder-folio'
  | 'press-proof-sheet'
  | 'deckle-edge';

export interface PostcardSafeInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface PostcardBorderDecorLayer {
  kind: 'path' | 'line' | 'rect' | 'text';
  d?: string;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  rx?: number;
  text?: string;
  fontSize?: number;
  align?: 'left' | 'center' | 'right';
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  strokeDasharray?: number[];
  opacity?: number;
  rotateDeg?: number;
}

export interface PostcardBorderGeometry {
  borderId: PostcardCraftBorderId;
  renderMode: PostcardBorderRenderMode;
  width: number;
  height: number;
  /** Single closed outer silhouette path (`film-strip-35mm` includes rounded sprocket holes via `evenodd`). */
  outerClipPathD: string;
  fillRule: 'nonzero' | 'evenodd';
  /** Optional crisp perimeter outline stroke path matching the outer silhouette. */
  outlineStrokePathD?: string;
  /** Flat vector decor layers (dashed tear rules, 45° clipped airmail stripes, frame codes — ZERO ClipPath). */
  decorLayers: PostcardBorderDecorLayer[];
  /** Guaranteed inner content safe insets deducted for scallops, notches, airmail bands, or film rails. */
  contentSafeInsets: PostcardSafeInsets;
  /** Ticket-stub split geometry so `postcardLayoutEngine` places art in 72% main zone & metadata in 28% stub. */
  ticketSplit?: {
    axis: 'horizontal' | 'vertical';
    splitCoord: number;
    notchRadius: number;
  };
  /** Deterministic 3-frequency torn cotton deckle-edge data shared 1:1 by Skia, SVG OTA, and Canvas export. */
  deckleConfig?: {
    seed: number;
    baseFreq: number;
    ampPx: number;
    fiberHaloPx: number;
    featherPx: number;
    vertexCount: number;
    pulpOuterPathD: string;
    pulpShiftPathD: string;
    topLeftHighlightPathD: string;
  };
  /** Minimal geometric signature used by the Blueprint Split-Screen Drawer. */
  skeletonGlyph: {
    kind:
      | 'stamp'
      | 'ticket-v'
      | 'ticket-h'
      | 'airmail'
      | 'film-35mm'
      | 'exlibris'
      | 'octagon'
      | 'arch'
      | 'hangtag'
      | 'slide-120'
      | 'binder-v'
      | 'binder-h'
      | 'press-proof'
      | 'deckle';
    splitRatio?: number;
  };
  /** Non-rectangular crafts default to a 6% matte studio frame + soft contour shadow on preview & export. */
  preferMatteExportFrame: boolean;
}

export interface PostcardBorderResolveInput {
  width: number;
  height: number;
  aspect: PostcardAspectPreset;
  isDarkPaper: boolean;
  borderInkColor: string;
  mutedInkColor: string;
  seed?: number;
  paletteHexes?: ReadonlyArray<string>;
  topSafeInsetRatio?: number;
  frameCodeLabel?: string;
}

export interface PostcardCraftPlugin {
  readonly id: PostcardCraftBorderId;
  readonly category: 'craft';
  readonly label: string;
  readonly renderMode: PostcardBorderRenderMode;
  /** When true, strictly gated behind native Skia runtime availability (hidden on non-Skia OTA builds). */
  readonly requiresSkia?: boolean;
  /** Extension slot for future `nine-slice-svg` or `fixed-ratio-overlay` assets. */
  readonly assetSpec?: {
    nineSliceInsetPx?: number;
    supportedAspects?: ReadonlyArray<PostcardAspectPreset>;
  };
  readonly defaultPaperFinish?: ZinePaperFinish;
  readonly eligibility: (
    images: ReadonlyArray<ZineImageAsset>,
    aspect: PostcardAspectPreset,
  ) => boolean;
  readonly resolvePreferredAspect: (
    images: ReadonlyArray<ZineImageAsset>,
  ) => PostcardAspectPreset;
  readonly resolveBorderGeometry: (input: PostcardBorderResolveInput) => PostcardBorderGeometry;
}

function fmt(n: number): string {
  return Number.isFinite(n) ? Number(n.toFixed(2)).toString() : '0';
}

function oklchToSrgbLocal(l: number, c: number, hDeg: number): [number, number, number] {
  const rad = (hDeg * Math.PI) / 180;
  return oklabToSrgb(l, c * Math.cos(rad), c * Math.sin(rad));
}

function parseHexRgb(hex: string | null | undefined): [number, number, number] | null {
  if (!hex) return null;
  const cleaned = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return null;
  return [
    Number.parseInt(cleaned.slice(0, 2), 16),
    Number.parseInt(cleaned.slice(2, 4), 16),
    Number.parseInt(cleaned.slice(4, 6), 16),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clampByte(r), clampByte(g), clampByte(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

/**
 * Extracts 2 editorial low-saturation OKLCh pigments (`C in [0.04, 0.09]`) from the artwork palette
 * for `airmail-editorial`, avoiding harsh neon red/blue while falling back to archival warm/cool grays.
 */
export function resolveAirmailPigments(
  paletteHexes: ReadonlyArray<string> | undefined,
  isDarkPaper: boolean,
): [string, string] {
  const fallbackA = isDarkPaper ? '#8A847B' : '#6E6A63';
  const fallbackB = isDarkPaper ? '#677482' : '#4A525A';
  if (!paletteHexes || paletteHexes.length === 0) {
    return [fallbackA, fallbackB];
  }

  const picked: Array<{ hex: string; h: number }> = [];
  const targetL = isDarkPaper ? 0.62 : 0.48;

  for (const raw of paletteHexes) {
    const rgb = parseHexRgb(raw);
    if (!rgb) continue;
    const lab = srgbToOklab(rgb[0], rgb[1], rgb[2]);
    const lch = oklabToOklch(lab.l, lab.a, lab.b);
    if (lch.c < 0.025) continue;

    // Ensure second color has meaningful hue separation from the first
    if (picked.length === 1) {
      const dh = Math.abs(lch.h - picked[0].h);
      const wrapDh = Math.min(dh, 360 - dh);
      if (wrapDh < 28) continue;
    }

    const clampedC = Math.max(0.04, Math.min(0.09, lch.c * 0.62 + 0.03));
    const adjustedL = picked.length === 0 ? targetL : isDarkPaper ? targetL + 0.08 : targetL + 0.1;
    const [sr, sg, sb] = oklchToSrgbLocal(adjustedL, clampedC, lch.h);
    picked.push({ hex: rgbToHex(sr, sg, sb), h: lch.h });
    if (picked.length >= 2) break;
  }

  if (picked.length === 2) {
    return [picked[0].hex, picked[1].hex];
  }
  if (picked.length === 1) {
    // Pair single chromatic pigment with an analogous cool/warm archival partner
    const partnerHue = (picked[0].h + 150) % 360;
    const [pr, pg, pb] = oklchToSrgbLocal(isDarkPaper ? 0.66 : 0.56, 0.05, partnerHue);
    return [picked[0].hex, rgbToHex(pr, pg, pb)];
  }
  return [fallbackA, fallbackB];
}

function buildRoundedRectSubpath(x: number, y: number, w: number, h: number, r: number): string {
  const cr = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
  if (cr <= 0.2) {
    return `M${fmt(x)} ${fmt(y)} H${fmt(x + w)} V${fmt(y + h)} H${fmt(x)} Z`;
  }
  return (
    `M${fmt(x + cr)} ${fmt(y)} ` +
    `H${fmt(x + w - cr)} A${fmt(cr)} ${fmt(cr)} 0 0 1 ${fmt(x + w)} ${fmt(y + cr)} ` +
    `V${fmt(y + h - cr)} A${fmt(cr)} ${fmt(cr)} 0 0 1 ${fmt(x + w - cr)} ${fmt(y + h)} ` +
    `H${fmt(x + cr)} A${fmt(cr)} ${fmt(cr)} 0 0 1 ${fmt(x)} ${fmt(y + h - cr)} ` +
    `V${fmt(y + cr)} A${fmt(cr)} ${fmt(cr)} 0 0 1 ${fmt(x + cr)} ${fmt(y)} Z`
  );
}

function buildCircleSubpath(cx: number, cy: number, r: number): string {
  const rr = Math.max(0.5, r);
  return (
    `M${fmt(cx + rr)} ${fmt(cy)} ` +
    `A${fmt(rr)} ${fmt(rr)} 0 1 0 ${fmt(cx - rr)} ${fmt(cy)} ` +
    `A${fmt(rr)} ${fmt(rr)} 0 1 0 ${fmt(cx + rr)} ${fmt(cy)} Z`
  );
}

/**
 * Builds a closed silhouette with 4 exact quarter-circle concave (inverted) corners,
 * optionally inset by `inset` with exact concentric arcs centered on the outer corners.
 */
function buildConcaveCornerPath(W: number, H: number, cornerR: number, inset = 0): string {
  const rOut = Math.max(4, Math.min(cornerR, Math.min(W, H) * 0.22));
  if (inset <= 0.1) {
    return (
      `M${fmt(rOut)} 0 ` +
      `H${fmt(W - rOut)} A${fmt(rOut)} ${fmt(rOut)} 0 0 0 ${fmt(W)} ${fmt(rOut)} ` +
      `V${fmt(H - rOut)} A${fmt(rOut)} ${fmt(rOut)} 0 0 0 ${fmt(W - rOut)} ${fmt(H)} ` +
      `H${fmt(rOut)} A${fmt(rOut)} ${fmt(rOut)} 0 0 0 0 ${fmt(H - rOut)} ` +
      `V${fmt(rOut)} A${fmt(rOut)} ${fmt(rOut)} 0 0 0 ${fmt(rOut)} 0 Z`
    );
  }
  const rIn = rOut + inset;
  const reach = Math.sqrt(Math.max(1, rIn * rIn - inset * inset));
  const clampedReach = Math.min(reach, Math.min(W, H) * 0.34);
  return (
    `M${fmt(clampedReach)} ${fmt(inset)} ` +
    `H${fmt(W - clampedReach)} A${fmt(rIn)} ${fmt(rIn)} 0 0 0 ${fmt(W - inset)} ${fmt(clampedReach)} ` +
    `V${fmt(H - clampedReach)} A${fmt(rIn)} ${fmt(rIn)} 0 0 0 ${fmt(W - clampedReach)} ${fmt(H - inset)} ` +
    `H${fmt(clampedReach)} A${fmt(rIn)} ${fmt(rIn)} 0 0 0 ${fmt(inset)} ${fmt(H - clampedReach)} ` +
    `V${fmt(clampedReach)} A${fmt(rIn)} ${fmt(rIn)} 0 0 0 ${fmt(clampedReach)} ${fmt(inset)} Z`
  );
}

/**
 * Clips a 45° diagonal stripe polygon `x + y in [s0, s1]` against an axis-aligned rectangle
 * `[rx0, rx1] x [ry0, ry1]` using exact Sutherland-Hodgman half-plane clipping (ZERO SVG ClipPath!).
 */
function clipDiagonalStripeToRect(
  s0: number,
  s1: number,
  rx0: number,
  ry0: number,
  rx1: number,
  ry1: number,
): string | null {
  type Pt = [number, number];
  let poly: Pt[] = [
    [rx0, ry0],
    [rx1, ry0],
    [rx1, ry1],
    [rx0, ry1],
  ];

  const clipHalfPlane = (pts: Pt[], evalFn: (p: Pt) => number): Pt[] => {
    if (pts.length === 0) return [];
    const out: Pt[] = [];
    for (let i = 0; i < pts.length; i += 1) {
      const curr = pts[i];
      const next = pts[(i + 1) % pts.length];
      const vc = evalFn(curr);
      const vn = evalFn(next);
      const inC = vc >= -1e-6;
      const inN = vn >= -1e-6;
      if (inC && inN) {
        out.push(next);
      } else if (inC && !inN) {
        const t = vc / (vc - vn);
        out.push([curr[0] + t * (next[0] - curr[0]), curr[1] + t * (next[1] - curr[1])]);
      } else if (!inC && inN) {
        const t = vc / (vc - vn);
        out.push([curr[0] + t * (next[0] - curr[0]), curr[1] + t * (next[1] - curr[1])]);
        out.push(next);
      }
    }
    return out;
  };

  // Keep x + y >= s0 AND x + y <= s1
  poly = clipHalfPlane(poly, ([x, y]) => x + y - s0);
  poly = clipHalfPlane(poly, ([x, y]) => s1 - (x + y));
  if (poly.length < 3) return null;

  return (
    `M${fmt(poly[0][0])} ${fmt(poly[0][1])} ` +
    poly
      .slice(1)
      .map(([x, y]) => `L${fmt(x)} ${fmt(y)}`)
      .join(' ') +
    ' Z'
  );
}

/**
 * Returns the contrasting studio presentation matte color for non-rectangular paper crafts
 * (preview & export 1:1): light papers sit on deep museum darkroom black `#0F1013`,
 * dark papers on warm archival museum stone `#E6E1D7`.
 */
export function resolveMatteFrameColor(isDarkPaper: boolean): string {
  return isDarkPaper ? '#E6E1D7' : '#0F1013';
}

function getPrimaryRatio(images: ReadonlyArray<ZineImageAsset>): number {
  const first = images[0];
  return first ? resolveSafeAspectRatio(first.width, first.height) : 1;
}

const POSTAGE_STAMP_PLUGIN: PostcardCraftPlugin = {
  id: 'postage-stamp',
  category: 'craft',
  label: '邮票齿孔',
  renderMode: 'parametric-svg',
  eligibility: (images) => images.length >= 1 && images.length <= 3,
  resolvePreferredAspect: (images) => {
    const r = getPrimaryRatio(images);
    if (images.length === 2) return '3:2';
    if (r >= 1.25) return '3:2';
    if (r >= 0.9 && r <= 1.12) return '1:1';
    return '3:4';
  },
  resolveBorderGeometry: ({
    width: W,
    height: H,
    borderInkColor,
    topSafeInsetRatio = 0,
  }) => {
    const shortEdge = Math.min(W, H);
    const targetPitch = Math.max(11, Math.min(26, shortEdge * 0.056));
    const baseR = targetPitch * 0.28;
    const cornerPad = Math.max(baseR * 1.5, targetPitch * 0.48);

    const spanX = Math.max(targetPitch, W - cornerPad * 2);
    const spanY = Math.max(targetPitch, H - cornerPad * 2);
    const nx = Math.max(5, Math.round(spanX / targetPitch));
    const ny = Math.max(5, Math.round(spanY / targetPitch));
    const stepX = spanX / nx;
    const stepY = spanY / ny;
    // Uniform circular scallop radius on all 4 edges -> geometrically exact semicircles everywhere
    const R = Math.max(2.2, Math.min(baseR, stepX * 0.3, stepY * 0.3));
    const padX = (W - nx * stepX) * 0.5;
    const padY = (H - ny * stepY) * 0.5;

    const parts: string[] = [`M0 0`];
    // Top edge left -> right (concave downward semicircle => sweep 0)
    for (let i = 0; i < nx; i += 1) {
      const cx = padX + (i + 0.5) * stepX;
      parts.push(`L${fmt(cx - R)} 0 A${fmt(R)} ${fmt(R)} 0 0 0 ${fmt(cx + R)} 0`);
    }
    parts.push(`L${fmt(W)} 0`);
    // Right edge top -> bottom (concave leftward => sweep 0)
    for (let i = 0; i < ny; i += 1) {
      const cy = padY + (i + 0.5) * stepY;
      parts.push(`L${fmt(W)} ${fmt(cy - R)} A${fmt(R)} ${fmt(R)} 0 0 0 ${fmt(W)} ${fmt(cy + R)}`);
    }
    parts.push(`L${fmt(W)} ${fmt(H)}`);
    // Bottom edge right -> left (concave upward => sweep 0)
    for (let i = nx - 1; i >= 0; i -= 1) {
      const cx = padX + (i + 0.5) * stepX;
      parts.push(`L${fmt(cx + R)} ${fmt(H)} A${fmt(R)} ${fmt(R)} 0 0 0 ${fmt(cx - R)} ${fmt(H)}`);
    }
    parts.push(`L0 ${fmt(H)}`);
    // Left edge bottom -> top (concave rightward => sweep 0)
    for (let i = ny - 1; i >= 0; i -= 1) {
      const cy = padY + (i + 0.5) * stepY;
      parts.push(`L0 ${fmt(cy + R)} A${fmt(R)} ${fmt(R)} 0 0 0 0 ${fmt(cy - R)}`);
    }
    parts.push('Z');
    const outerPath = parts.join(' ');

    const innerFrameInset = Math.round(R + Math.max(5, shortEdge * 0.024));
    const safeInset = Math.round(R + Math.max(10, shortEdge * 0.044));
    const topSafePx = topSafeInsetRatio > 0 ? Math.round(H * topSafeInsetRatio) : 0;

    return {
      borderId: 'postage-stamp',
      renderMode: 'parametric-svg',
      width: W,
      height: H,
      outerClipPathD: outerPath,
      fillRule: 'nonzero',
      outlineStrokePathD: outerPath,
      decorLayers: [
        {
          kind: 'rect',
          x: innerFrameInset,
          y: innerFrameInset,
          w: Math.max(20, W - innerFrameInset * 2),
          h: Math.max(20, H - innerFrameInset * 2),
          stroke: borderInkColor,
          strokeWidth: Math.max(0.75, shortEdge * 0.0028),
          opacity: 0.72,
        },
      ],
      contentSafeInsets: {
        top: Math.max(safeInset, topSafePx),
        right: safeInset,
        bottom: safeInset,
        left: safeInset,
      },
      skeletonGlyph: { kind: 'stamp' },
      preferMatteExportFrame: true,
    };
  },
};

const TICKET_STUB_PLUGIN: PostcardCraftPlugin = {
  id: 'ticket-stub',
  category: 'craft',
  label: '美术馆票根',
  renderMode: 'parametric-svg',
  eligibility: (images, aspect) => {
    if (images.length < 1 || images.length > 2) return false;
    if (aspect === '1:1') return false;
    const r = getPrimaryRatio(images);
    if (aspect === '3:2') {
      // Horizontal ticket works best for landscape solo or twin side-by-side; reject super-tall solo portraits
      return images.length === 2 || r >= 0.65;
    }
    // Vertical ticket (3:4 / 9:16): works best for square/portrait solo or twin; reject ultra-wide panoramas
    return r <= 1.8;
  },
  resolvePreferredAspect: (images) => {
    const r = getPrimaryRatio(images);
    if (images.length === 2 || r >= 1.15) return '3:2';
    return '3:4';
  },
  resolveBorderGeometry: ({
    width: W,
    height: H,
    aspect,
    borderInkColor,
    topSafeInsetRatio = 0,
  }) => {
    const shortEdge = Math.min(W, H);
    const isHorizontal = aspect === '3:2' || W > H * 1.08;
    const notchR = Math.max(5.5, Math.round(shortEdge * 0.042));
    const cr = Math.max(2.5, Math.round(shortEdge * 0.014));
    const topSafePx = topSafeInsetRatio > 0 ? Math.round(H * topSafeInsetRatio) : 0;
    const safePad = Math.max(12, Math.round(shortEdge * 0.052));
    const dashLen = Math.max(2.5, Math.round(shortEdge * 0.013));

    if (isHorizontal) {
      const splitX = Math.round(W * 0.72);
      const outerPath = [
        `M${fmt(cr)} 0`,
        `L${fmt(splitX - notchR)} 0`,
        `A${fmt(notchR)} ${fmt(notchR)} 0 0 0 ${fmt(splitX + notchR)} 0`,
        `L${fmt(W - cr)} 0`,
        `A${fmt(cr)} ${fmt(cr)} 0 0 1 ${fmt(W)} ${fmt(cr)}`,
        `L${fmt(W)} ${fmt(H - cr)}`,
        `A${fmt(cr)} ${fmt(cr)} 0 0 1 ${fmt(W - cr)} ${fmt(H)}`,
        `L${fmt(splitX + notchR)} ${fmt(H)}`,
        `A${fmt(notchR)} ${fmt(notchR)} 0 0 0 ${fmt(splitX - notchR)} ${fmt(H)}`,
        `L${fmt(cr)} ${fmt(H)}`,
        `A${fmt(cr)} ${fmt(cr)} 0 0 1 0 ${fmt(H - cr)}`,
        `L0 ${fmt(cr)}`,
        `A${fmt(cr)} ${fmt(cr)} 0 0 1 ${fmt(cr)} 0`,
        'Z',
      ].join(' ');

      return {
        borderId: 'ticket-stub',
        renderMode: 'parametric-svg',
        width: W,
        height: H,
        outerClipPathD: outerPath,
        fillRule: 'nonzero',
        outlineStrokePathD: outerPath,
        decorLayers: [
          {
            kind: 'line',
            x1: splitX,
            y1: notchR + Math.max(4, Math.round(shortEdge * 0.016)),
            x2: splitX,
            y2: H - notchR - Math.max(4, Math.round(shortEdge * 0.016)),
            stroke: borderInkColor,
            strokeWidth: Math.max(0.85, shortEdge * 0.003),
            strokeDasharray: [dashLen, dashLen],
            opacity: 0.85,
          },
        ],
        contentSafeInsets: {
          top: safePad,
          right: safePad,
          bottom: safePad,
          left: safePad,
        },
        ticketSplit: {
          axis: 'vertical',
          splitCoord: splitX,
          notchRadius: notchR,
        },
        skeletonGlyph: { kind: 'ticket-h', splitRatio: 0.72 },
        preferMatteExportFrame: true,
      };
    }

    // Vertical ticket stub (3:4 / 9:16)
    const usableH = Math.max(80, H - topSafePx);
    const splitY = Math.round(topSafePx + usableH * 0.72);
    const outerPath = [
      `M${fmt(cr)} 0`,
      `L${fmt(W - cr)} 0`,
      `A${fmt(cr)} ${fmt(cr)} 0 0 1 ${fmt(W)} ${fmt(cr)}`,
      `L${fmt(W)} ${fmt(splitY - notchR)}`,
      `A${fmt(notchR)} ${fmt(notchR)} 0 0 0 ${fmt(W)} ${fmt(splitY + notchR)}`,
      `L${fmt(W)} ${fmt(H - cr)}`,
      `A${fmt(cr)} ${fmt(cr)} 0 0 1 ${fmt(W - cr)} ${fmt(H)}`,
      `L${fmt(cr)} ${fmt(H)}`,
      `A${fmt(cr)} ${fmt(cr)} 0 0 1 0 ${fmt(H - cr)}`,
      `L0 ${fmt(splitY + notchR)}`,
      `A${fmt(notchR)} ${fmt(notchR)} 0 0 0 0 ${fmt(splitY - notchR)}`,
      `L0 ${fmt(cr)}`,
      `A${fmt(cr)} ${fmt(cr)} 0 0 1 ${fmt(cr)} 0`,
      'Z',
    ].join(' ');

    return {
      borderId: 'ticket-stub',
      renderMode: 'parametric-svg',
      width: W,
      height: H,
      outerClipPathD: outerPath,
      fillRule: 'nonzero',
      outlineStrokePathD: outerPath,
      decorLayers: [
        {
          kind: 'line',
          x1: notchR + Math.max(4, Math.round(shortEdge * 0.016)),
          y1: splitY,
          x2: W - notchR - Math.max(4, Math.round(shortEdge * 0.016)),
          y2: splitY,
          stroke: borderInkColor,
          strokeWidth: Math.max(0.85, shortEdge * 0.003),
          strokeDasharray: [dashLen, dashLen],
          opacity: 0.85,
        },
      ],
      contentSafeInsets: {
        top: Math.max(safePad, topSafePx),
        right: safePad,
        bottom: safePad,
        left: safePad,
      },
      ticketSplit: {
        axis: 'horizontal',
        splitCoord: splitY,
        notchRadius: notchR,
      },
      skeletonGlyph: { kind: 'ticket-v', splitRatio: 0.72 },
      preferMatteExportFrame: true,
    };
  },
};

const AIRMAIL_EDITORIAL_PLUGIN: PostcardCraftPlugin = {
  id: 'airmail-editorial',
  category: 'craft',
  label: '航空信封',
  renderMode: 'parametric-svg',
  eligibility: (images) => images.length >= 1,
  resolvePreferredAspect: (images) => {
    const r = getPrimaryRatio(images);
    if (r >= 1.25 || images.length === 2) return '3:2';
    return '3:4';
  },
  resolveBorderGeometry: ({
    width: W,
    height: H,
    isDarkPaper,
    borderInkColor,
    paletteHexes,
    topSafeInsetRatio = 0,
  }) => {
    const shortEdge = Math.min(W, H);
    const band = Math.max(6, Math.round(shortEdge * 0.032));
    const [colorA, colorB] = resolveAirmailPigments(paletteHexes, isDarkPaper);
    const outerPath = buildRoundedRectSubpath(0, 0, W, H, 1.5);

    // Exact 45° parallelogram stripe polygons clipped to the 4 perimeter bands (ZERO SVG ClipPath!)
    const stripeW = Math.max(7, Math.round(band * 1.45));
    const gapW = Math.max(4, Math.round(band * 0.85));
    const period = (stripeW + gapW) * 2;
    const strips: Array<[number, number, number, number]> = [
      [0, 0, W, band], // top
      [0, H - band, W, H], // bottom
      [0, band, band, H - band], // left (inner span to avoid double-drawing corners)
      [W - band, band, W, H - band], // right
    ];

    const pathsA: string[] = [];
    const pathsB: string[] = [];
    const maxS = W + H + period;

    for (let s = -period; s < maxS; s += period) {
      for (const [rx0, ry0, rx1, ry1] of strips) {
        const pA = clipDiagonalStripeToRect(s, s + stripeW, rx0, ry0, rx1, ry1);
        if (pA) pathsA.push(pA);
        const sB = s + stripeW + gapW;
        const pB = clipDiagonalStripeToRect(sB, sB + stripeW, rx0, ry0, rx1, ry1);
        if (pB) pathsB.push(pB);
      }
    }

    const innerRuleInset = band + Math.max(3, Math.round(shortEdge * 0.012));
    const safeInset = innerRuleInset + Math.max(8, Math.round(shortEdge * 0.036));
    const topSafePx = topSafeInsetRatio > 0 ? Math.round(H * topSafeInsetRatio) : 0;

    const decorLayers: PostcardBorderDecorLayer[] = [];
    if (pathsA.length > 0) {
      decorLayers.push({ kind: 'path', d: pathsA.join(' '), fill: colorA, opacity: 0.88 });
    }
    if (pathsB.length > 0) {
      decorLayers.push({ kind: 'path', d: pathsB.join(' '), fill: colorB, opacity: 0.84 });
    }
    decorLayers.push({
      kind: 'rect',
      x: innerRuleInset,
      y: innerRuleInset,
      w: Math.max(20, W - innerRuleInset * 2),
      h: Math.max(20, H - innerRuleInset * 2),
      stroke: borderInkColor,
      strokeWidth: Math.max(0.7, shortEdge * 0.0025),
      opacity: 0.65,
    });

    return {
      borderId: 'airmail-editorial',
      renderMode: 'parametric-svg',
      width: W,
      height: H,
      outerClipPathD: outerPath,
      fillRule: 'nonzero',
      outlineStrokePathD: outerPath,
      decorLayers,
      contentSafeInsets: {
        top: Math.max(safeInset, topSafePx),
        right: safeInset,
        bottom: safeInset,
        left: safeInset,
      },
      skeletonGlyph: { kind: 'airmail' },
      preferMatteExportFrame: false,
    };
  },
};

const FILM_STRIP_35MM_PLUGIN: PostcardCraftPlugin = {
  id: 'film-strip-35mm',
  category: 'craft',
  label: '35mm 胶片',
  renderMode: 'parametric-svg',
  defaultPaperFinish: 'obsidian',
  eligibility: (images) => {
    if (images.length < 1) return false;
    // Reject solo ultra-tall portraits; 35mm film shines on landscape, square, and 2-6 multi-frame spreads
    if (images.length === 1 && getPrimaryRatio(images) < 0.6) return false;
    return true;
  },
  resolvePreferredAspect: (images) => {
    const r = getPrimaryRatio(images);
    if (r >= 1.15 || images.length >= 2) return '3:2';
    return '3:4';
  },
  resolveBorderGeometry: ({
    width: W,
    height: H,
    aspect,
    borderInkColor,
    mutedInkColor,
    topSafeInsetRatio = 0,
    frameCodeLabel = '01A',
  }) => {
    const shortEdge = Math.min(W, H);
    const isHorizontal = aspect === '3:2' || W > H * 1.08;
    const railThickness = isHorizontal
      ? Math.max(20, Math.round(shortEdge * 0.112))
      : Math.max(16, Math.round(shortEdge * 0.095));
    const outerSub = buildRoundedRectSubpath(0, 0, W, H, Math.max(2, shortEdge * 0.01));
    const holes: string[] = [];
    const decorLayers: PostcardBorderDecorLayer[] = [];

    const holeLong = Math.max(7, Math.round(railThickness * 0.52));
    const holeShort = Math.max(4.5, Math.round(railThickness * 0.31));
    const holeR = Math.max(1.2, holeShort * 0.28);
    const targetPitch = Math.max(holeLong * 1.65, shortEdge * 0.068);
    const fontSize = Math.max(5.2, Math.round(railThickness * 0.23));

    if (isHorizontal) {
      // Sprocket perforations along outer half of TOP & BOTTOM rails; frame codes sit cleanly in the inner track
      const count = Math.max(8, Math.round((W - 12) / targetPitch));
      const pitch = (W - 12) / count;
      const outerHoleMargin = Math.max(2.5, Math.round(railThickness * 0.14));
      const topY = outerHoleMargin;
      const botY = H - outerHoleMargin - holeShort;
      const codeY = H - railThickness + Math.max(1.5, Math.round((railThickness - outerHoleMargin - holeShort - fontSize) * 0.45));
      for (let i = 0; i < count; i += 1) {
        const hx = 6 + (i + 0.5) * pitch - holeLong * 0.5;
        holes.push(buildRoundedRectSubpath(hx, topY, holeLong, holeShort, holeR));
        holes.push(buildRoundedRectSubpath(hx, botY, holeLong, holeShort, holeR));
      }
      decorLayers.push(
        {
          kind: 'line',
          x1: 8,
          y1: railThickness,
          x2: W - 8,
          y2: railThickness,
          stroke: borderInkColor,
          strokeWidth: Math.max(0.65, shortEdge * 0.0022),
          opacity: 0.55,
        },
        {
          kind: 'line',
          x1: 8,
          y1: H - railThickness,
          x2: W - 8,
          y2: H - railThickness,
          stroke: borderInkColor,
          strokeWidth: Math.max(0.65, shortEdge * 0.0022),
          opacity: 0.55,
        },
        {
          kind: 'text',
          x: 12,
          y: codeY,
          text: `PIXORY 400 · ${frameCodeLabel}`,
          fontSize,
          fill: mutedInkColor,
          align: 'left',
          opacity: 0.72,
        },
        {
          kind: 'text',
          x: W - 12,
          y: codeY,
          text: '35MM',
          fontSize,
          fill: mutedInkColor,
          align: 'right',
          opacity: 0.72,
        },
      );

      const safeSide = Math.max(12, Math.round(shortEdge * 0.048));
      const safeVert = railThickness + Math.max(8, Math.round(shortEdge * 0.032));
      return {
        borderId: 'film-strip-35mm',
        renderMode: 'parametric-svg',
        width: W,
        height: H,
        outerClipPathD: `${outerSub} ${holes.join(' ')}`,
        fillRule: 'evenodd',
        outlineStrokePathD: outerSub,
        decorLayers,
        contentSafeInsets: {
          top: safeVert,
          right: safeSide,
          bottom: safeVert,
          left: safeSide,
        },
        skeletonGlyph: { kind: 'film-35mm' },
        preferMatteExportFrame: true,
      };
    }

    // Vertical / Square / 9:16: sprocket perforations along LEFT & RIGHT rails
    const count = Math.max(8, Math.round((H - 12) / targetPitch));
    const pitch = (H - 12) / count;
    const leftX = (railThickness - holeShort) * 0.45;
    const rightX = W - railThickness + (railThickness - holeShort) * 0.55;
    for (let i = 0; i < count; i += 1) {
      const hy = 6 + (i + 0.5) * pitch - holeLong * 0.5;
      holes.push(buildRoundedRectSubpath(leftX, hy, holeShort, holeLong, holeR));
      holes.push(buildRoundedRectSubpath(rightX, hy, holeShort, holeLong, holeR));
    }
    decorLayers.push(
      {
        kind: 'line',
        x1: railThickness,
        y1: 8,
        x2: railThickness,
        y2: H - 8,
        stroke: borderInkColor,
        strokeWidth: Math.max(0.65, shortEdge * 0.0022),
        opacity: 0.55,
      },
      {
        kind: 'line',
        x1: W - railThickness,
        y1: 8,
        x2: W - railThickness,
        y2: H - 8,
        stroke: borderInkColor,
        strokeWidth: Math.max(0.65, shortEdge * 0.0022),
        opacity: 0.55,
      },
      {
        kind: 'text',
        x: W * 0.5,
        y: H - Math.max(13, Math.round(shortEdge * 0.046)),
        text: `35MM · ${frameCodeLabel}`,
        fontSize,
        fill: mutedInkColor,
        align: 'center',
        opacity: 0.68,
      },
    );

    const safeSide = railThickness + Math.max(8, Math.round(shortEdge * 0.03));
    const safeTop = Math.max(
      Math.max(12, Math.round(shortEdge * 0.048)),
      topSafeInsetRatio > 0 ? Math.round(H * topSafeInsetRatio) : 0,
    );
    const safeBottom = Math.max(20, Math.round(shortEdge * 0.074));

    return {
      borderId: 'film-strip-35mm',
      renderMode: 'parametric-svg',
      width: W,
      height: H,
      outerClipPathD: `${outerSub} ${holes.join(' ')}`,
      fillRule: 'evenodd',
      outlineStrokePathD: outerSub,
      decorLayers,
      contentSafeInsets: {
        top: safeTop,
        right: safeSide,
        bottom: safeBottom,
        left: safeSide,
      },
      skeletonGlyph: { kind: 'film-35mm' },
      preferMatteExportFrame: true,
    };
  },
};

const CHAMFERED_EXLIBRIS_PLUGIN: PostcardCraftPlugin = {
  id: 'chamfered-exlibris',
  category: 'craft',
  label: '凹角藏书票',
  renderMode: 'parametric-svg',
  eligibility: (images) => images.length >= 1 && images.length <= 3,
  resolvePreferredAspect: (images) => {
    const r = getPrimaryRatio(images);
    if (r >= 1.22) return '3:2';
    if (r >= 0.88 && r <= 1.14) return '1:1';
    return '3:4';
  },
  resolveBorderGeometry: ({
    width: W,
    height: H,
    borderInkColor,
    mutedInkColor,
    topSafeInsetRatio = 0,
  }) => {
    const shortEdge = Math.min(W, H);
    // Scale-invariant proportional geometry so 280dp phone preview and 1440px HD export match 1:1
    const cornerR = Math.max(6, shortEdge * 0.056);
    const outerPath = buildConcaveCornerPath(W, H, cornerR, 0);
    const frameInset1 = Math.max(3.5, shortEdge * 0.022);
    const frameInset2 = frameInset1 + Math.max(2, shortEdge * 0.01);
    const innerRule1 = buildConcaveCornerPath(W, H, cornerR, frameInset1);
    const innerRule2 = buildConcaveCornerPath(W, H, cornerR, frameInset2);
    const strokeW = Math.max(0.75, shortEdge * 0.0028);

    // 4 delicate architectural registration crosshairs nestled inside the concave corners
    const tickArm = Math.max(1.8, shortEdge * 0.009);
    const cornerAnchor = cornerR * 0.72 + frameInset2 + tickArm * 1.4;
    const cornerPts: Array<[number, number]> = [
      [cornerAnchor, cornerAnchor],
      [W - cornerAnchor, cornerAnchor],
      [cornerAnchor, H - cornerAnchor],
      [W - cornerAnchor, H - cornerAnchor],
    ];

    const decorLayers: PostcardBorderDecorLayer[] = [
      {
        kind: 'path',
        d: innerRule1,
        stroke: borderInkColor,
        strokeWidth: strokeW * 1.15,
        opacity: 0.78,
      },
      {
        kind: 'path',
        d: innerRule2,
        stroke: borderInkColor,
        strokeWidth: strokeW * 0.75,
        opacity: 0.42,
      },
    ];
    for (const [cx, cy] of cornerPts) {
      decorLayers.push(
        {
          kind: 'line',
          x1: cx - tickArm,
          y1: cy,
          x2: cx + tickArm,
          y2: cy,
          stroke: mutedInkColor,
          strokeWidth: strokeW * 0.8,
          opacity: 0.52,
        },
        {
          kind: 'line',
          x1: cx,
          y1: cy - tickArm,
          x2: cx,
          y2: cy + tickArm,
          stroke: mutedInkColor,
          strokeWidth: strokeW * 0.8,
          opacity: 0.52,
        },
      );
    }

    const safePad = Math.round(Math.max(cornerAnchor + tickArm + 4, shortEdge * 0.095));
    const topSafePx = topSafeInsetRatio > 0 ? Math.round(H * topSafeInsetRatio) : 0;

    return {
      borderId: 'chamfered-exlibris',
      renderMode: 'parametric-svg',
      width: W,
      height: H,
      outerClipPathD: outerPath,
      fillRule: 'nonzero',
      outlineStrokePathD: outerPath,
      decorLayers,
      contentSafeInsets: {
        top: Math.max(safePad, topSafePx),
        right: safePad,
        bottom: safePad,
        left: safePad,
      },
      skeletonGlyph: { kind: 'exlibris' },
      preferMatteExportFrame: true,
    };
  },
};

const SLIDE_MOUNT_120_PLUGIN: PostcardCraftPlugin = {
  id: 'slide-mount-120',
  category: 'craft',
  label: '120 幻灯片夹',
  renderMode: 'parametric-svg',
  eligibility: (images, aspect) =>
    images.length >= 1 && images.length <= 2 && aspect !== '9:16',
  resolvePreferredAspect: (images) => {
    const r = getPrimaryRatio(images);
    if (r >= 1.18) return '3:2';
    if (r >= 0.88 && r <= 1.14) return '1:1';
    return '3:4';
  },
  resolveBorderGeometry: ({
    width: W,
    height: H,
    aspect,
    borderInkColor,
    mutedInkColor,
    frameCodeLabel,
    topSafeInsetRatio = 0,
  }) => {
    const shortEdge = Math.min(W, H);
    // Scale-invariant 120 slide mount geometry (matches 280dp preview and 1440px/1920px HD export 1:1)
    const cr = Math.max(5, shortEdge * 0.044);
    const notchR = Math.max(5, shortEdge * 0.036);
    const notchDepth = Math.round(notchR * 0.64);
    const midX = W * 0.5;

    // Classic 120 slide cardboard mount silhouette: rounded corners + top-center thumb pull notch
    const outerPath =
      `M${fmt(cr)} 0 ` +
      `H${fmt(midX - notchR)} ` +
      `A${fmt(notchR)} ${fmt(notchDepth)} 0 0 0 ${fmt(midX + notchR)} 0 ` +
      `H${fmt(W - cr)} A${fmt(cr)} ${fmt(cr)} 0 0 1 ${fmt(W)} ${fmt(cr)} ` +
      `V${fmt(H - cr)} A${fmt(cr)} ${fmt(cr)} 0 0 1 ${fmt(W - cr)} ${fmt(H)} ` +
      `H${fmt(cr)} A${fmt(cr)} ${fmt(cr)} 0 0 1 0 ${fmt(H - cr)} ` +
      `V${fmt(cr)} A${fmt(cr)} ${fmt(cr)} 0 0 1 ${fmt(cr)} 0 Z`;

    const padSide = Math.round(Math.max(12, shortEdge * 0.082));
    const padTop = Math.round(Math.max(notchDepth + 10, shortEdge * 0.112));
    const padBottom = Math.round(Math.max(12, shortEdge * 0.088));
    const strokeW = Math.max(0.75, shortEdge * 0.0028);

    // Recessed beveled aperture window frame inside the cardboard mount
    const winX = Math.round(padSide * 0.62);
    const winY = Math.round(padTop * 0.72);
    const winW = Math.max(24, W - winX * 2);
    const winH = Math.max(24, H - winY - Math.round(padBottom * 0.62));
    const winR = Math.max(1.5, cr * 0.3);
    const winGap = Math.max(1.5, shortEdge * 0.0085);
    const winOuterPath = buildRoundedRectSubpath(winX, winY, winW, winH, winR);
    const winInnerPath = buildRoundedRectSubpath(
      winX + winGap,
      winY + winGap,
      Math.max(18, winW - winGap * 2),
      Math.max(18, winH - winGap * 2),
      Math.max(1, winR * 0.7),
    );

    const fontSize = Math.max(5.5, shortEdge * 0.023);
    const railTextY = Math.max(3, Math.round((winY - fontSize) * 0.52));
    const formatMark = aspect === '1:1' ? '6×6' : aspect === '3:2' ? '6×9' : '6×7';
    const rightMark = (frameCodeLabel?.trim() || formatMark).slice(0, 12);

    // Midpoint alignment hairline ticks on left/right cardboard rails
    const tickLen = Math.max(3, padSide * 0.34);
    const decorLayers: PostcardBorderDecorLayer[] = [
      {
        kind: 'path',
        d: winOuterPath,
        stroke: borderInkColor,
        strokeWidth: strokeW * 1.25,
        opacity: 0.72,
      },
      {
        kind: 'path',
        d: winInnerPath,
        stroke: borderInkColor,
        strokeWidth: strokeW * 0.7,
        opacity: 0.34,
      },
      {
        kind: 'text',
        x: winX + 2,
        y: railTextY,
        text: 'SLIDE · 120',
        fontSize,
        align: 'left',
        fill: mutedInkColor,
        opacity: 0.66,
      },
      {
        kind: 'text',
        x: W - winX - 2,
        y: railTextY,
        text: rightMark,
        fontSize,
        align: 'right',
        fill: mutedInkColor,
        opacity: 0.66,
      },
      {
        kind: 'line',
        x1: Math.max(3, (winX - tickLen) * 0.5),
        y1: H * 0.5,
        x2: Math.max(3, (winX - tickLen) * 0.5) + tickLen,
        y2: H * 0.5,
        stroke: mutedInkColor,
        strokeWidth: strokeW * 0.85,
        opacity: 0.44,
      },
      {
        kind: 'line',
        x1: W - Math.max(3, (winX - tickLen) * 0.5) - tickLen,
        y1: H * 0.5,
        x2: W - Math.max(3, (winX - tickLen) * 0.5),
        y2: H * 0.5,
        stroke: mutedInkColor,
        strokeWidth: strokeW * 0.85,
        opacity: 0.44,
      },
    ];

    const topSafePx = topSafeInsetRatio > 0 ? Math.round(H * topSafeInsetRatio) : 0;

    return {
      borderId: 'slide-mount-120',
      renderMode: 'parametric-svg',
      width: W,
      height: H,
      outerClipPathD: outerPath,
      fillRule: 'nonzero',
      outlineStrokePathD: outerPath,
      decorLayers,
      contentSafeInsets: {
        top: Math.max(padTop, topSafePx),
        right: padSide,
        bottom: padBottom,
        left: padSide,
      },
      skeletonGlyph: { kind: 'slide-120' },
      preferMatteExportFrame: true,
    };
  },
};

const BINDER_FOLIO_PLUGIN: PostcardCraftPlugin = {
  id: 'binder-folio',
  category: 'craft',
  label: '活页装订孔',
  renderMode: 'parametric-svg',
  eligibility: (images) => images.length >= 1 && images.length <= 3,
  resolvePreferredAspect: (images) => {
    const r = getPrimaryRatio(images);
    if (r >= 1.25) return '3:2';
    if (r >= 0.9 && r <= 1.12) return '1:1';
    return '3:4';
  },
  resolveBorderGeometry: ({
    width: W,
    height: H,
    aspect,
    borderInkColor,
    mutedInkColor,
    topSafeInsetRatio = 0,
  }) => {
    const shortEdge = Math.min(W, H);
    const isHoriz = aspect === '3:2';
    // Scale-invariant punched binder holes & crease line across blueprint, preview, and HD export
    const cr = Math.max(2, shortEdge * 0.015);
    const outerSilhouette = buildRoundedRectSubpath(0, 0, W, H, cr);
    const holeR = Math.max(2.4, shortEdge * 0.0185);
    const holeCount = 5;
    const strokeW = Math.max(0.75, shortEdge * 0.0028);

    const holeSubpaths: string[] = [];
    const decorLayers: PostcardBorderDecorLayer[] = [];
    const standardPad = Math.round(Math.max(14, shortEdge * 0.068));
    const topSafePx = topSafeInsetRatio > 0 ? Math.round(H * topSafeInsetRatio) : 0;

    let safeTop = Math.max(standardPad, topSafePx);
    let safeLeft = standardPad;

    if (isHoriz) {
      // Horizontal 3:2 card: 5 punched binder holes along top edge + horizontal fold crease
      const holeCy = Math.round(holeR * 2.2);
      const startX = W * 0.14;
      const endX = W * 0.86;
      const step = (endX - startX) / (holeCount - 1);
      for (let i = 0; i < holeCount; i += 1) {
        const cx = startX + i * step;
        const circleD = buildCircleSubpath(cx, holeCy, holeR);
        holeSubpaths.push(circleD);
        decorLayers.push({
          kind: 'path',
          d: circleD,
          stroke: borderInkColor,
          strokeWidth: strokeW * 0.9,
          opacity: 0.5,
        });
      }
      const creaseY = Math.round(holeCy + holeR * 2.15);
      decorLayers.push({
        kind: 'line',
        x1: Math.max(6, cr),
        y1: creaseY,
        x2: W - Math.max(6, cr),
        y2: creaseY,
        stroke: mutedInkColor,
        strokeWidth: strokeW,
        strokeDasharray: [Math.max(3, shortEdge * 0.014), Math.max(2.5, shortEdge * 0.011)],
        opacity: 0.48,
      });
      safeTop = Math.max(topSafePx, Math.round(creaseY + Math.max(10, shortEdge * 0.044)));
    } else {
      // Portrait / Square / 9:16 card: 5 punched binder holes along left edge + vertical fold crease
      const holeCx = Math.round(holeR * 2.2);
      const startY = H * 0.13;
      const endY = H * 0.87;
      const step = (endY - startY) / (holeCount - 1);
      for (let i = 0; i < holeCount; i += 1) {
        const cy = startY + i * step;
        const circleD = buildCircleSubpath(holeCx, cy, holeR);
        holeSubpaths.push(circleD);
        decorLayers.push({
          kind: 'path',
          d: circleD,
          stroke: borderInkColor,
          strokeWidth: strokeW * 0.9,
          opacity: 0.5,
        });
      }
      const creaseX = Math.round(holeCx + holeR * 2.15);
      decorLayers.push({
        kind: 'line',
        x1: creaseX,
        y1: Math.max(6, cr),
        x2: creaseX,
        y2: H - Math.max(6, cr),
        stroke: mutedInkColor,
        strokeWidth: strokeW,
        strokeDasharray: [Math.max(3, shortEdge * 0.014), Math.max(2.5, shortEdge * 0.011)],
        opacity: 0.48,
      });
      safeLeft = Math.round(creaseX + Math.max(10, shortEdge * 0.044));
    }

    return {
      borderId: 'binder-folio',
      renderMode: 'parametric-svg',
      width: W,
      height: H,
      outerClipPathD: `${outerSilhouette} ${holeSubpaths.join(' ')}`,
      fillRule: 'evenodd',
      outlineStrokePathD: outerSilhouette,
      decorLayers,
      contentSafeInsets: {
        top: safeTop,
        right: standardPad,
        bottom: standardPad,
        left: safeLeft,
      },
      skeletonGlyph: { kind: isHoriz ? 'binder-h' : 'binder-v' },
      preferMatteExportFrame: true,
    };
  },
};

/**
 * Builds an exact 45-degree chamfered octagon path with optional uniform perpendicular inset `inset`
 * (every horizontal, vertical, and 45-degree diagonal edge maintains exact wall thickness `inset`).
 */
function buildOctagonBevelPath(W: number, H: number, chamfer: number, inset = 0): string {
  const ch = Math.max(4, Math.min(chamfer, Math.min(W, H) * 0.24));
  if (inset <= 0.1) {
    return (
      `M${fmt(ch)} 0 ` +
      `H${fmt(W - ch)} L${fmt(W)} ${fmt(ch)} ` +
      `V${fmt(H - ch)} L${fmt(W - ch)} ${fmt(H)} ` +
      `H${fmt(ch)} L0 ${fmt(H - ch)} ` +
      `V${fmt(ch)} Z`
    );
  }
  const k = Math.min(ch + inset * (Math.SQRT2 - 1), Math.min(W, H) * 0.36);
  return (
    `M${fmt(k)} ${fmt(inset)} ` +
    `H${fmt(W - k)} L${fmt(W - inset)} ${fmt(k)} ` +
    `V${fmt(H - k)} L${fmt(W - k)} ${fmt(H - inset)} ` +
    `H${fmt(k)} L${fmt(inset)} ${fmt(H - k)} ` +
    `V${fmt(k)} Z`
  );
}

const DECKLE_EDGE_SKIA_PLUGIN: PostcardCraftPlugin = {
  id: 'deckle-edge',
  category: 'craft',
  label: '手撕棉纸',
  renderMode: 'parametric-svg',
  requiresSkia: false,
  eligibility: (images) => images.length >= 1,
  resolvePreferredAspect: (images) => {
    const r = getPrimaryRatio(images);
    if (r >= 1.25) return '3:2';
    return '3:4';
  },
  resolveBorderGeometry: ({
    width: W,
    height: H,
    seed = 1,
    topSafeInsetRatio = 0,
  }) => {
    const shortEdge = Math.min(W, H);
    const deckle = generateDeckleEdgeGeometry({
      width: W,
      height: H,
      seed,
    });
    const topSafePx = topSafeInsetRatio > 0 ? Math.round(H * topSafeInsetRatio) : 0;

    return {
      borderId: 'deckle-edge',
      renderMode: 'parametric-svg',
      width: W,
      height: H,
      outerClipPathD: deckle.mainPathD,
      fillRule: 'nonzero',
      decorLayers: [],
      contentSafeInsets: {
        top: Math.max(deckle.safeInsetPx, topSafePx),
        right: deckle.safeInsetPx,
        bottom: deckle.safeInsetPx,
        left: deckle.safeInsetPx,
      },
      deckleConfig: {
        seed: deckle.seed,
        baseFreq: Number((0.036 * (280 / Math.max(200, shortEdge))).toFixed(5)),
        ampPx: deckle.ampPx,
        fiberHaloPx: deckle.pulpOutsetPx,
        featherPx: deckle.featherPx,
        vertexCount: deckle.vertexCount,
        pulpOuterPathD: deckle.pulpOuterPathD,
        pulpShiftPathD: deckle.pulpShiftPathD,
        topLeftHighlightPathD: deckle.topLeftHighlightPathD,
      },
      skeletonGlyph: { kind: 'deckle' },
      preferMatteExportFrame: true,
    };
  },
};

const OCTAGONAL_BEVEL_PLUGIN: PostcardCraftPlugin = {
  id: 'octagonal-bevel',
  category: 'craft',
  label: '八角斜切',
  renderMode: 'parametric-svg',
  eligibility: (images) => images.length >= 1 && images.length <= 3,
  resolvePreferredAspect: (images) => {
    const r = getPrimaryRatio(images);
    if (r >= 1.22) return '3:2';
    if (r >= 0.88 && r <= 1.14) return '1:1';
    return '3:4';
  },
  resolveBorderGeometry: ({
    width: W,
    height: H,
    borderInkColor,
    mutedInkColor,
    topSafeInsetRatio = 0,
  }) => {
    const shortEdge = Math.min(W, H);
    const chamfer = Math.max(7, shortEdge * 0.068);
    const outerPath = buildOctagonBevelPath(W, H, chamfer, 0);
    const d1 = Math.max(3.5, shortEdge * 0.022);
    const d2 = d1 + Math.max(2, shortEdge * 0.011);
    const innerRule1 = buildOctagonBevelPath(W, H, chamfer, d1);
    const innerRule2 = buildOctagonBevelPath(W, H, chamfer, d2);
    const strokeW = Math.max(0.75, shortEdge * 0.0028);

    // Subtle Art Deco parallel accent slash inside each 45-degree chamfer corner
    const accentK = chamfer + (d2 + Math.max(2, shortEdge * 0.009)) * (Math.SQRT2 - 1);
    const accentPad = d2 + Math.max(2, shortEdge * 0.009);
    const slashT0 = 0.24;
    const slashT1 = 0.76;
    const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
    const bevelSegments: Array<[number, number, number, number]> = [
      [accentPad, accentK, accentK, accentPad],
      [W - accentK, accentPad, W - accentPad, accentK],
      [W - accentPad, H - accentK, W - accentK, H - accentPad],
      [accentK, H - accentPad, accentPad, H - accentK],
    ];

    const decorLayers: PostcardBorderDecorLayer[] = [
      {
        kind: 'path',
        d: innerRule1,
        stroke: borderInkColor,
        strokeWidth: strokeW * 1.15,
        opacity: 0.78,
      },
      {
        kind: 'path',
        d: innerRule2,
        stroke: borderInkColor,
        strokeWidth: strokeW * 0.72,
        opacity: 0.42,
      },
      ...bevelSegments.map(([x0, y0, x1, y1]): PostcardBorderDecorLayer => ({
        kind: 'line',
        x1: lerp(x0, x1, slashT0),
        y1: lerp(y0, y1, slashT0),
        x2: lerp(x0, x1, slashT1),
        y2: lerp(y0, y1, slashT1),
        stroke: mutedInkColor,
        strokeWidth: strokeW * 0.9,
        opacity: 0.56,
      })),
    ];

    const safePad = Math.round(Math.max(chamfer * 0.74 + d2 + 4, shortEdge * 0.095));
    const topSafePx = topSafeInsetRatio > 0 ? Math.round(H * topSafeInsetRatio) : 0;

    return {
      borderId: 'octagonal-bevel',
      renderMode: 'parametric-svg',
      width: W,
      height: H,
      outerClipPathD: outerPath,
      fillRule: 'nonzero',
      outlineStrokePathD: outerPath,
      decorLayers,
      contentSafeInsets: {
        top: Math.max(safePad, topSafePx),
        right: safePad,
        bottom: safePad,
        left: safePad,
      },
      skeletonGlyph: { kind: 'octagon' },
      preferMatteExportFrame: true,
    };
  },
};

const CATHEDRAL_ARCH_PLUGIN: PostcardCraftPlugin = {
  id: 'cathedral-arch',
  category: 'craft',
  label: '拱门画龛',
  renderMode: 'parametric-svg',
  eligibility: (images, aspect) =>
    images.length >= 1 && images.length <= 2 && aspect !== '3:2',
  resolvePreferredAspect: (images) => {
    const r = getPrimaryRatio(images);
    if (r >= 0.92 && r <= 1.12) return '1:1';
    return '3:4';
  },
  resolveBorderGeometry: ({
    width: W,
    height: H,
    borderInkColor,
    mutedInkColor,
    topSafeInsetRatio = 0,
  }) => {
    const shortEdge = Math.min(W, H);
    const archH = Math.round(Math.max(12, shortEdge * 0.145));
    const rx = W * 0.5;
    const strokeW = Math.max(0.75, shortEdge * 0.0028);

    // Architectural segmental Roman arch dome on top + crisp square museum base
    const outerPath =
      `M0 ${fmt(archH)} ` +
      `A${fmt(rx)} ${fmt(archH)} 0 0 1 ${fmt(W)} ${fmt(archH)} ` +
      `V${fmt(H)} H0 Z`;

    const inPad = Math.max(4, shortEdge * 0.025);
    const inRx = Math.max(12, rx - inPad);
    const inRy = Math.max(8, archH - inPad * 0.78);
    const inSpringY = archH + inPad * 0.12;
    const innerArchPath =
      `M${fmt(inPad)} ${fmt(inSpringY)} ` +
      `A${fmt(inRx)} ${fmt(inRy)} 0 0 1 ${fmt(W - inPad)} ${fmt(inSpringY)} ` +
      `V${fmt(H - inPad)} H${fmt(inPad)} Z`;

    // Delicate architectural impost ticks at the arch springline + tiny keystone mark at crown
    const tickW = Math.max(4, shortEdge * 0.022);
    const keystoneH = Math.max(3, shortEdge * 0.015);
    const decorLayers: PostcardBorderDecorLayer[] = [
      {
        kind: 'path',
        d: innerArchPath,
        stroke: borderInkColor,
        strokeWidth: strokeW * 1.1,
        opacity: 0.74,
      },
      {
        kind: 'line',
        x1: inPad,
        y1: inSpringY,
        x2: inPad + tickW,
        y2: inSpringY,
        stroke: mutedInkColor,
        strokeWidth: strokeW * 0.9,
        opacity: 0.55,
      },
      {
        kind: 'line',
        x1: W - inPad - tickW,
        y1: inSpringY,
        x2: W - inPad,
        y2: inSpringY,
        stroke: mutedInkColor,
        strokeWidth: strokeW * 0.9,
        opacity: 0.55,
      },
      {
        kind: 'line',
        x1: W * 0.5,
        y1: inPad * 0.45,
        x2: W * 0.5,
        y2: inPad * 0.45 + keystoneH,
        stroke: mutedInkColor,
        strokeWidth: strokeW * 0.95,
        opacity: 0.52,
      },
    ];

    const sidePad = Math.round(Math.max(12, shortEdge * 0.08));
    const safeTop = Math.round(archH + Math.max(8, shortEdge * 0.038));
    const topSafePx = topSafeInsetRatio > 0 ? Math.round(H * topSafeInsetRatio) : 0;

    return {
      borderId: 'cathedral-arch',
      renderMode: 'parametric-svg',
      width: W,
      height: H,
      outerClipPathD: outerPath,
      fillRule: 'nonzero',
      outlineStrokePathD: outerPath,
      decorLayers,
      contentSafeInsets: {
        top: Math.max(safeTop, topSafePx),
        right: sidePad,
        bottom: sidePad,
        left: sidePad,
      },
      skeletonGlyph: { kind: 'arch' },
      preferMatteExportFrame: true,
    };
  },
};

const ARCHIVAL_HANGTAG_PLUGIN: PostcardCraftPlugin = {
  id: 'archival-hangtag',
  category: 'craft',
  label: '收藏吊牌',
  renderMode: 'parametric-svg',
  eligibility: (images, aspect) =>
    images.length >= 1 && images.length <= 2 && (aspect === '3:4' || aspect === '1:1'),
  resolvePreferredAspect: (images) => {
    const r = getPrimaryRatio(images);
    if (r >= 0.92 && r <= 1.12) return '1:1';
    return '3:4';
  },
  resolveBorderGeometry: ({
    width: W,
    height: H,
    borderInkColor,
    mutedInkColor,
    frameCodeLabel,
    topSafeInsetRatio = 0,
  }) => {
    const shortEdge = Math.min(W, H);
    const shoulderX = Math.round(W * 0.175);
    const shoulderY = Math.round(Math.max(12, shortEdge * 0.135));
    const bottomCr = Math.max(3, shortEdge * 0.016);
    const strokeW = Math.max(0.75, shortEdge * 0.0028);

    // Classic museum / atelier paper hangtag silhouette: beveled dual shoulders + bottom micro-corners
    const outerSilhouette =
      `M${fmt(shoulderX)} 0 ` +
      `H${fmt(W - shoulderX)} ` +
      `L${fmt(W)} ${fmt(shoulderY)} ` +
      `V${fmt(H - bottomCr)} A${fmt(bottomCr)} ${fmt(bottomCr)} 0 0 1 ${fmt(W - bottomCr)} ${fmt(H)} ` +
      `H${fmt(bottomCr)} A${fmt(bottomCr)} ${fmt(bottomCr)} 0 0 1 0 ${fmt(H - bottomCr)} ` +
      `V${fmt(shoulderY)} Z`;

    // True `evenodd` punched string eyelet hole centered in the top header tab
    const holeR = Math.max(3, shortEdge * 0.025);
    const holeCx = W * 0.5;
    const holeCy = Math.round(shoulderY * 0.54);
    const holeSubpath = buildCircleSubpath(holeCx, holeCy, holeR);
    const eyeletOuterRing = buildCircleSubpath(holeCx, holeCy, holeR * 1.52);

    const sidePad = Math.round(Math.max(12, shortEdge * 0.078));
    const creaseY = Math.round(shoulderY + Math.max(2, shortEdge * 0.008));
    const fontSize = Math.max(5.5, shortEdge * 0.02);
    const tagCode = (frameCodeLabel?.trim() || 'NO.01').slice(0, 10);

    const decorLayers: PostcardBorderDecorLayer[] = [
      {
        kind: 'path',
        d: holeSubpath,
        stroke: borderInkColor,
        strokeWidth: strokeW * 1.05,
        opacity: 0.64,
      },
      {
        kind: 'path',
        d: eyeletOuterRing,
        stroke: borderInkColor,
        strokeWidth: strokeW * 0.85,
        opacity: 0.42,
      },
      {
        kind: 'line',
        x1: sidePad * 0.55,
        y1: creaseY,
        x2: W - sidePad * 0.55,
        y2: creaseY,
        stroke: mutedInkColor,
        strokeWidth: strokeW * 0.9,
        strokeDasharray: [Math.max(3, shortEdge * 0.014), Math.max(2.5, shortEdge * 0.011)],
        opacity: 0.48,
      },
      {
        kind: 'text',
        x: W - sidePad * 0.65,
        y: Math.max(3, Math.round(creaseY - fontSize - Math.max(3, shortEdge * 0.014))),
        text: tagCode,
        fontSize,
        align: 'right',
        fill: mutedInkColor,
        opacity: 0.58,
      },
    ];

    const safeTop = Math.round(creaseY + Math.max(9, shortEdge * 0.036));
    const topSafePx = topSafeInsetRatio > 0 ? Math.round(H * topSafeInsetRatio) : 0;

    return {
      borderId: 'archival-hangtag',
      renderMode: 'parametric-svg',
      width: W,
      height: H,
      outerClipPathD: `${outerSilhouette} ${holeSubpath}`,
      fillRule: 'evenodd',
      outlineStrokePathD: outerSilhouette,
      decorLayers,
      contentSafeInsets: {
        top: Math.max(safeTop, topSafePx),
        right: sidePad,
        bottom: sidePad,
        left: sidePad,
      },
      skeletonGlyph: { kind: 'hangtag' },
      preferMatteExportFrame: true,
    };
  },
};

const PRESS_PROOF_SHEET_PLUGIN: PostcardCraftPlugin = {
  id: 'press-proof-sheet',
  category: 'craft',
  label: '印刷压样',
  renderMode: 'parametric-svg',
  eligibility: (images) => images.length >= 1,
  resolvePreferredAspect: (images) => {
    const r = getPrimaryRatio(images);
    if (r >= 1.2) return '3:2';
    if (r >= 0.9 && r <= 1.12) return '1:1';
    return '3:4';
  },
  resolveBorderGeometry: ({
    width: W,
    height: H,
    isDarkPaper,
    borderInkColor,
    mutedInkColor,
    paletteHexes,
    topSafeInsetRatio = 0,
  }) => {
    const shortEdge = Math.min(W, H);
    const outerPath = buildRoundedRectSubpath(0, 0, W, H, Math.max(1.5, shortEdge * 0.008));
    const strokeW = Math.max(0.75, shortEdge * 0.0026);

    const trimInset = Math.round(Math.max(9, shortEdge * 0.048));
    const cropLen = Math.max(5, Math.round(trimInset * 0.62));
    const cropGap = Math.max(2, Math.round(trimInset * 0.22));
    const safePad = Math.round(trimInset + Math.max(7, shortEdge * 0.032));
    const topSafePx = topSafeInsetRatio > 0 ? Math.round(H * topSafeInsetRatio) : 0;

    // 4-corner press trim crop marks (8 short lines pointing cleanly at the trim rectangle)
    const decorLayers: PostcardBorderDecorLayer[] = [
      // Top-left crop mark
      { kind: 'line', x1: trimInset, y1: trimInset - cropGap - cropLen, x2: trimInset, y2: trimInset - cropGap, stroke: borderInkColor, strokeWidth: strokeW, opacity: 0.78 },
      { kind: 'line', x1: trimInset - cropGap - cropLen, y1: trimInset, x2: trimInset - cropGap, y2: trimInset, stroke: borderInkColor, strokeWidth: strokeW, opacity: 0.78 },
      // Top-right crop mark
      { kind: 'line', x1: W - trimInset, y1: trimInset - cropGap - cropLen, x2: W - trimInset, y2: trimInset - cropGap, stroke: borderInkColor, strokeWidth: strokeW, opacity: 0.78 },
      { kind: 'line', x1: W - trimInset + cropGap, y1: trimInset, x2: W - trimInset + cropGap + cropLen, y2: trimInset, stroke: borderInkColor, strokeWidth: strokeW, opacity: 0.78 },
      // Bottom-left crop mark
      { kind: 'line', x1: trimInset, y1: H - trimInset + cropGap, x2: trimInset, y2: H - trimInset + cropGap + cropLen, stroke: borderInkColor, strokeWidth: strokeW, opacity: 0.78 },
      { kind: 'line', x1: trimInset - cropGap - cropLen, y1: H - trimInset, x2: trimInset - cropGap, y2: H - trimInset, stroke: borderInkColor, strokeWidth: strokeW, opacity: 0.78 },
      // Bottom-right crop mark
      { kind: 'line', x1: W - trimInset, y1: H - trimInset + cropGap, x2: W - trimInset, y2: H - trimInset + cropGap + cropLen, stroke: borderInkColor, strokeWidth: strokeW, opacity: 0.78 },
      { kind: 'line', x1: W - trimInset + cropGap, y1: H - trimInset, x2: W - trimInset + cropGap + cropLen, y2: H - trimInset, stroke: borderInkColor, strokeWidth: strokeW, opacity: 0.78 },
    ];

    // 4 midpoint optical registration targets (circle + crosshair)
    const regR = Math.max(2.2, shortEdge * 0.011);
    const regArm = regR * 1.7;
    const regOffset = Math.max(regArm + 1.5, trimInset * 0.5);
    const regCenters: Array<[number, number]> = [
      [W * 0.5, regOffset],
      [W * 0.5, H - regOffset],
      [regOffset, H * 0.5],
      [W - regOffset, H * 0.5],
    ];
    for (const [rx, ry] of regCenters) {
      decorLayers.push(
        { kind: 'path', d: buildCircleSubpath(rx, ry, regR), stroke: mutedInkColor, strokeWidth: strokeW * 0.85, opacity: 0.62 },
        { kind: 'line', x1: rx - regArm, y1: ry, x2: rx + regArm, y2: ry, stroke: mutedInkColor, strokeWidth: strokeW * 0.85, opacity: 0.62 },
        { kind: 'line', x1: rx, y1: ry - regArm, x2: rx, y2: ry + regArm, stroke: mutedInkColor, strokeWidth: strokeW * 0.85, opacity: 0.62 },
      );
    }

    // Precision 4-step calibration bar (OKLCh artwork pigments + neutral key steps) tucked in top-left proof rail
    const [pigA, pigB] = resolveAirmailPigments(paletteHexes, isDarkPaper);
    const stepColors = isDarkPaper
      ? [pigA, pigB, '#9A9790', '#D8D5CE']
      : [pigA, pigB, '#7A766F', '#232220'];
    const barW = Math.max(4, Math.round(shortEdge * 0.022));
    const barH = Math.max(2.5, Math.round(shortEdge * 0.012));
    const barGap = Math.max(1.5, Math.round(shortEdge * 0.005));
    const barY = Math.max(2, Math.round((trimInset - barH) * 0.5));
    const barStartX = trimInset + Math.max(4, Math.round(shortEdge * 0.02));
    stepColors.forEach((hex, idx) => {
      decorLayers.push({
        kind: 'rect',
        x: barStartX + idx * (barW + barGap),
        y: barY,
        w: barW,
        h: barH,
        fill: hex,
        opacity: 0.86,
      });
    });

    const fontSize = Math.max(5, shortEdge * 0.018);
    decorLayers.push({
      kind: 'text',
      x: W - trimInset - Math.max(4, Math.round(shortEdge * 0.02)),
      y: Math.max(2, Math.round((trimInset - fontSize) * 0.5)),
      text: 'PROOF · 4C',
      fontSize,
      align: 'right',
      fill: mutedInkColor,
      opacity: 0.58,
    });

    return {
      borderId: 'press-proof-sheet',
      renderMode: 'parametric-svg',
      width: W,
      height: H,
      outerClipPathD: outerPath,
      fillRule: 'nonzero',
      outlineStrokePathD: outerPath,
      decorLayers,
      contentSafeInsets: {
        top: Math.max(safePad, topSafePx),
        right: safePad,
        bottom: safePad,
        left: safePad,
      },
      skeletonGlyph: { kind: 'press-proof' },
      preferMatteExportFrame: false,
    };
  },
};

export const POSTCARD_CRAFT_REGISTRY: ReadonlyArray<PostcardCraftPlugin> = [
  POSTAGE_STAMP_PLUGIN,
  TICKET_STUB_PLUGIN,
  CHAMFERED_EXLIBRIS_PLUGIN,
  OCTAGONAL_BEVEL_PLUGIN,
  CATHEDRAL_ARCH_PLUGIN,
  ARCHIVAL_HANGTAG_PLUGIN,
  SLIDE_MOUNT_120_PLUGIN,
  BINDER_FOLIO_PLUGIN,
  PRESS_PROOF_SHEET_PLUGIN,
  AIRMAIL_EDITORIAL_PLUGIN,
  FILM_STRIP_35MM_PLUGIN,
  DECKLE_EDGE_SKIA_PLUGIN,
];

export function getCraftPluginById(
  id: PostcardCraftBorderId | string | null | undefined,
): PostcardCraftPlugin | null {
  if (!id) return null;
  return POSTCARD_CRAFT_REGISTRY.find((p) => p.id === id) ?? null;
}

/**
 * Returns craft plugins eligible for the current image set, aspect ratio, and runtime capability.
 * Strictly hides `requiresSkia` plugins (`deckle-edge`) on non-Skia OTA clients (no cheap sawtooth fallback!).
 */
export function getEligibleCraftPlugins(
  images: ReadonlyArray<ZineImageAsset>,
  aspect: PostcardAspectPreset,
  options?: { skiaAvailable?: boolean },
): PostcardCraftPlugin[] {
  const skiaOk = Boolean(options?.skiaAvailable);
  return POSTCARD_CRAFT_REGISTRY.filter((plugin) => {
    if (plugin.requiresSkia && !skiaOk) return false;
    return plugin.eligibility(images, aspect);
  });
}

/**
 * Returns all craft plugins compatible with the current image set across ANY aspect ratio
 * (used by the Blueprint Drawer so a user on `1:1` can still see and pick `ticket-stub` and have
 * the aspect smoothly auto-switch to `3:4` or `3:2`).
 */
export function getDiscoverableCraftPlugins(
  images: ReadonlyArray<ZineImageAsset>,
  options?: { skiaAvailable?: boolean },
): PostcardCraftPlugin[] {
  const skiaOk = Boolean(options?.skiaAvailable);
  const allAspects: ReadonlyArray<PostcardAspectPreset> = ['3:4', '3:2', '1:1', '9:16'];
  return POSTCARD_CRAFT_REGISTRY.filter((plugin) => {
    if (plugin.requiresSkia && !skiaOk) return false;
    return allAspects.some((asp) => plugin.eligibility(images, asp));
  });
}

export interface AspectAndCraftSyncResult {
  nextAspect: PostcardAspectPreset;
  nextCraftId: PostcardCraftBorderId;
  aspectChanged: boolean;
  craftFallbackApplied: boolean;
}

/**
 * Smart bidirectional aspect <-> craft synchronization:
 * - Selecting an incompatible craft (e.g. picking `ticket-stub` while on `1:1`) switches smoothly to
 *   the plugin's `resolvePreferredAspect(images)` (e.g. `3:4` for portrait/square, `3:2` for landscape).
 * - Manually switching aspect to one incompatible with the active craft (e.g. `3:4 ticket-stub` -> `1:1`)
 *   smoothly falls back to the highest-priority eligible craft for the new aspect.
 */
export function resolveAspectAndCraftSync(params: {
  images: ReadonlyArray<ZineImageAsset>;
  currentAspect: PostcardAspectPreset;
  currentCraftId: PostcardCraftBorderId;
  intent:
    | { type: 'select-craft'; craftId: PostcardCraftBorderId }
    | { type: 'select-aspect'; aspect: PostcardAspectPreset };
  skiaAvailable?: boolean;
}): AspectAndCraftSyncResult {
  const { images, currentAspect, currentCraftId, intent, skiaAvailable } = params;

  if (intent.type === 'select-craft') {
    const plugin = getCraftPluginById(intent.craftId);
    if (!plugin || (plugin.requiresSkia && !skiaAvailable)) {
      const eligible = getEligibleCraftPlugins(images, currentAspect, { skiaAvailable });
      return {
        nextAspect: currentAspect,
        nextCraftId: eligible[0]?.id ?? 'airmail-editorial',
        aspectChanged: false,
        craftFallbackApplied: true,
      };
    }
    if (plugin.eligibility(images, currentAspect)) {
      return {
        nextAspect: currentAspect,
        nextCraftId: plugin.id,
        aspectChanged: false,
        craftFallbackApplied: false,
      };
    }
    const preferredAspect = plugin.resolvePreferredAspect(images);
    if (plugin.eligibility(images, preferredAspect)) {
      return {
        nextAspect: preferredAspect,
        nextCraftId: plugin.id,
        aspectChanged: preferredAspect !== currentAspect,
        craftFallbackApplied: false,
      };
    }
    const eligible = getEligibleCraftPlugins(images, currentAspect, { skiaAvailable });
    return {
      nextAspect: currentAspect,
      nextCraftId: eligible[0]?.id ?? 'airmail-editorial',
      aspectChanged: false,
      craftFallbackApplied: true,
    };
  }

  // Intent: user manually switched aspect ratio
  const nextAspect = intent.aspect;
  const activePlugin = getCraftPluginById(currentCraftId);
  if (activePlugin && (!activePlugin.requiresSkia || skiaAvailable) && activePlugin.eligibility(images, nextAspect)) {
    return {
      nextAspect,
      nextCraftId: activePlugin.id,
      aspectChanged: nextAspect !== currentAspect,
      craftFallbackApplied: false,
    };
  }
  const eligibleForNext = getEligibleCraftPlugins(images, nextAspect, { skiaAvailable });
  return {
    nextAspect,
    nextCraftId: eligibleForNext[0]?.id ?? 'airmail-editorial',
    aspectChanged: nextAspect !== currentAspect,
    craftFallbackApplied: true,
  };
}
