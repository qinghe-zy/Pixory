/**
 * Pure sorting, downsampling, and Gaussian wave envelope math for Chromatic Harp (WP4).
 * Zero React Native imports so it can be unit-tested directly in Node.
 */

export type ChromaticHarpSortMode = 'timeline' | 'oklab-hue' | 'luminance';

export interface ChromaticHarpItemLike {
  id: number;
  dominantHex: string | null;
  dominantHue: number | null;
  dominantOkHue: number | null;
  dominantL: number | null;
  dominantS: number | null;
  createdAt: string;
}

export interface HarpRenderedString {
  index: number;
  sourceIndex: number;
  itemId: number;
  hex: string;
  luminance: number;
  okHue: number | null;
}

export interface HarpWaveTransform {
  liftY: number;
  spreadX: number;
  glow: number;
}

const DEFAULT_FALLBACK_HEX = '#4B4E57';

function normalizeHex(hex: string | null | undefined): string {
  if (typeof hex === 'string' && /^#[0-9a-fA-F]{6}$/.test(hex.trim())) {
    return hex.trim().toUpperCase();
  }
  return DEFAULT_FALLBACK_HEX;
}

function estimateRelativeLuminance(hex: string): number {
  const clean = hex.slice(1);
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function resolveItemLuminance(item: ChromaticHarpItemLike): number {
  if (typeof item.dominantL === 'number' && Number.isFinite(item.dominantL)) {
    return Math.max(0, Math.min(1, item.dominantL));
  }
  return estimateRelativeLuminance(normalizeHex(item.dominantHex));
}

function resolveItemHue(item: ChromaticHarpItemLike): number | null {
  if (typeof item.dominantOkHue === 'number' && Number.isFinite(item.dominantOkHue) && item.dominantOkHue >= 0) {
    return item.dominantOkHue % 360;
  }
  if (typeof item.dominantHue === 'number' && Number.isFinite(item.dominantHue) && item.dominantHue >= 0) {
    return item.dominantHue % 360;
  }
  return null;
}

function isAchromatic(item: ChromaticHarpItemLike): boolean {
  if (item.dominantOkHue === -1 || item.dominantHue === -1) {
    return true;
  }
  if (typeof item.dominantS === 'number' && Number.isFinite(item.dominantS) && item.dominantS < 0.08) {
    return true;
  }
  return resolveItemHue(item) === null;
}

/**
 * Sorts collection items into one of 3 museum barcode narratives:
 * - `timeline`: chronological growth rings (`createdAt ASC, id ASC`)
 * - `oklab-hue`: achromatic charcoal core followed by smooth OKLab hue ring progression
 * - `luminance`: darkroom shadows -> bright high-key highlights
 */
export function sortChromaticHarpItems<T extends ChromaticHarpItemLike>(
  items: readonly T[],
  mode: ChromaticHarpSortMode,
): T[] {
  const copy = [...items];
  if (mode === 'timeline') {
    copy.sort((a, b) => {
      if (a.createdAt !== b.createdAt) {
        return a.createdAt < b.createdAt ? -1 : 1;
      }
      return a.id - b.id;
    });
    return copy;
  }

  if (mode === 'luminance') {
    copy.sort((a, b) => {
      const la = resolveItemLuminance(a);
      const lb = resolveItemLuminance(b);
      if (Math.abs(la - lb) > 0.001) {
        return la - lb;
      }
      return a.id - b.id;
    });
    return copy;
  }

  // `oklab-hue`: group neutrals first sorted by lightness, then vivid hues sweeping 0 -> 360°
  copy.sort((a, b) => {
    const aNeutral = isAchromatic(a);
    const bNeutral = isAchromatic(b);
    if (aNeutral && !bNeutral) return -1;
    if (!aNeutral && bNeutral) return 1;
    if (aNeutral && bNeutral) {
      const la = resolveItemLuminance(a);
      const lb = resolveItemLuminance(b);
      return Math.abs(la - lb) > 0.001 ? la - lb : a.id - b.id;
    }
    const ha = resolveItemHue(a) ?? 0;
    const hb = resolveItemHue(b) ?? 0;
    if (Math.abs(ha - hb) > 0.25) {
      return ha - hb;
    }
    const la = resolveItemLuminance(a);
    const lb = resolveItemLuminance(b);
    return Math.abs(la - lb) > 0.001 ? la - lb : a.id - b.id;
  });
  return copy;
}

/**
 * Downsamples large collections (>240 items) into crisp rendered barcode strings while keeping
 * exact sourceIndex mapping for accurate scrubbing across thousands of artworks.
 */
export function downsampleHarpStrings<T extends ChromaticHarpItemLike>(
  sortedItems: readonly T[],
  maxRenderStrings = 240,
): HarpRenderedString[] {
  const n = sortedItems.length;
  if (n === 0) return [];
  const cap = Math.max(1, Math.floor(maxRenderStrings));
  const count = Math.min(n, cap);
  const out: HarpRenderedString[] = [];

  for (let i = 0; i < count; i += 1) {
    const sourceIndex = count === 1 ? 0 : Math.round((i / (count - 1)) * (n - 1));
    const item = sortedItems[sourceIndex];
    const hex = normalizeHex(item.dominantHex);
    out.push({
      index: i,
      sourceIndex,
      itemId: item.id,
      hex,
      luminance: resolveItemLuminance(item),
      okHue: resolveItemHue(item),
    });
  }
  return out;
}

/**
 * Maps a normalized scrub position `[0, 1]` directly to the full (un-downsampled) item array index.
 */
export function resolveHarpScrubIndex(ratio: number, totalItems: number): number {
  if (totalItems <= 0) return -1;
  if (totalItems === 1) return 0;
  const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
  return Math.min(totalItems - 1, Math.round(clamped * (totalItems - 1)));
}

/**
 * Reanimated-safe Gaussian wave envelope for plucked chromatic harp strings.
 */
export function computeHarpStringWave(
  stringCenterX: number,
  fingerX: number,
  isTouching: boolean,
  sigmaPx = 26,
  maxLiftDp = 20,
): HarpWaveTransform {
  'worklet';
  if (!isTouching || sigmaPx <= 0) {
    return { liftY: 0, spreadX: 0, glow: 0 };
  }
  const dx = stringCenterX - fingerX;
  const distSq = dx * dx;
  const twoSigmaSq = 2 * sigmaPx * sigmaPx;
  const gauss = Math.exp(-distSq / twoSigmaSq);
  // Subtle outward parting wave around the exact touched string.
  const spreadX = Math.sign(dx) * gauss * (1 - gauss) * 14;
  return {
    liftY: -gauss * maxLiftDp,
    spreadX,
    glow: gauss,
  };
}

export interface HarpColorBucketStat {
  label: string;
  hex: string;
  ratio: number;
  percent: number;
}

const HUE_BUCKET_DEFS: ReadonlyArray<{ label: string; min: number; max: number; hex: string }> = [
  { label: '绯红', min: 345, max: 360, hex: '#C84B52' },
  { label: '绯红', min: 0, max: 25, hex: '#C84B52' },
  { label: '琥珀', min: 25, max: 65, hex: '#D48A42' },
  { label: '藤黄', min: 65, max: 110, hex: '#CBB14E' },
  { label: '松青', min: 110, max: 175, hex: '#5D9277' },
  { label: '天青', min: 175, max: 245, hex: '#4F84A8' },
  { label: '靛蓝', min: 245, max: 295, hex: '#5A60A2' },
  { label: '绛紫', min: 295, max: 345, hex: '#9E5888' },
];

/**
 * Computes top-N color family distribution percentages for the 3:4 DNA poster legend.
 */
export function computeHarpColorDistribution(
  items: readonly ChromaticHarpItemLike[],
  topN = 3,
): HarpColorBucketStat[] {
  if (items.length === 0) return [];
  const counts = new Map<string, { hex: string; count: number }>();

  for (const item of items) {
    let label = '灰阶';
    let hex = '#787C86';
    if (!isAchromatic(item)) {
      const hue = resolveItemHue(item) ?? 0;
      const def = HUE_BUCKET_DEFS.find((d) => hue >= d.min && hue < d.max);
      if (def) {
        label = def.label;
        hex = def.hex;
      }
    }
    const prev = counts.get(label);
    if (prev) {
      prev.count += 1;
    } else {
      counts.set(label, { hex, count: 1 });
    }
  }

  return [...counts.entries()]
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, Math.max(1, topN))
    .map(([label, meta]) => {
      const ratio = meta.count / items.length;
      return {
        label,
        hex: meta.hex,
        ratio,
        percent: Math.round(ratio * 100),
      };
    });
}
