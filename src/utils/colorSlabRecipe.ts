/**
 * Pure TypeScript color-slab proportion engine for the Swiss Color Slab Mixer.
 *
 * Design principles:
 * - Zero React Native imports so Node unit tests can import directly.
 * - Curated 16-pigment Swiss museum matte palette (zero neon / cheap gradients).
 * - Supports 1-3 active color slabs with draggable 1px divider boundaries,
 *   enforcing MIN_SLAB_RATIO = 0.10 per slab and exact 1.00 total conservation.
 */

export const MAX_COLOR_SLABS = 3;
export const MIN_SLAB_RATIO = 0.1;

export interface SwissPigmentOption {
  readonly id: string;
  readonly hex: string;
  readonly nameZh: string;
  readonly nameEn: string;
  /** Precomputed high-contrast ink color ('#161614' or '#F6F5F1') for readable mono text on the slab. */
  readonly inkColor: string;
}

export interface ColorSlabEntry {
  readonly id: string;
  readonly hex: string;
  readonly nameZh: string;
  readonly nameEn: string;
  readonly inkColor: string;
  /** Normalized area weight in [MIN_SLAB_RATIO, 1.0]; all active slabs sum to 1.0. */
  readonly ratio: number;
}

export interface WeightedRecipeSwatch {
  readonly hex: string;
  readonly weight: number;
  readonly hue: number;
}

export const SWISS_PIGMENT_PALETTE: ReadonlyArray<SwissPigmentOption> = [
  { id: 'cinnabar', hex: '#C24234', nameZh: '朱砂', nameEn: 'Cinnabar', inkColor: '#F6F5F1' },
  { id: 'terracotta', hex: '#C86D4E', nameZh: '陶土', nameEn: 'Terracotta', inkColor: '#F6F5F1' },
  { id: 'amber', hex: '#D4933E', nameZh: '琥珀', nameEn: 'Amber', inkColor: '#161614' },
  { id: 'gamboge', hex: '#D9B64E', nameZh: '藤黄', nameEn: 'Gamboge', inkColor: '#161614' },
  { id: 'pine', hex: '#3F6A52', nameZh: '松绿', nameEn: 'Pine', inkColor: '#F6F5F1' },
  { id: 'celadon', hex: '#6E9A8C', nameZh: '青瓷', nameEn: 'Celadon', inkColor: '#161614' },
  { id: 'cobalt', hex: '#3A669C', nameZh: '钴蓝', nameEn: 'Cobalt', inkColor: '#F6F5F1' },
  { id: 'ultramarine', hex: '#2E467A', nameZh: '群青', nameEn: 'Ultramarine', inkColor: '#F6F5F1' },
  { id: 'indigo', hex: '#3B4463', nameZh: '靛青', nameEn: 'Indigo', inkColor: '#F6F5F1' },
  { id: 'lilac', hex: '#8E7AA8', nameZh: '丁香', nameEn: 'Lilac', inkColor: '#F6F5F1' },
  { id: 'lotus', hex: '#B38A96', nameZh: '藕荷', nameEn: 'Lotus', inkColor: '#161614' },
  { id: 'dusty-rose', hex: '#C98C8B', nameZh: '烟粉', nameEn: 'Rose', inkColor: '#161614' },
  { id: 'ivory', hex: '#E9E2D2', nameZh: '象牙', nameEn: 'Ivory', inkColor: '#161614' },
  { id: 'warm-stone', hex: '#9E978B', nameZh: '暖灰', nameEn: 'Stone', inkColor: '#161614' },
  { id: 'slate', hex: '#5F6872', nameZh: '石板', nameEn: 'Slate', inkColor: '#F6F5F1' },
  { id: 'charcoal', hex: '#242629', nameZh: '墨炭', nameEn: 'Charcoal', inkColor: '#F6F5F1' },
] as const;

const CURATED_RANDOM_RECIPES: ReadonlyArray<ReadonlyArray<{ id: string; ratio: number }>> = [
  [
    { id: 'cobalt', ratio: 0.62 },
    { id: 'amber', ratio: 0.24 },
    { id: 'ivory', ratio: 0.14 },
  ],
  [
    { id: 'pine', ratio: 0.56 },
    { id: 'ivory', ratio: 0.28 },
    { id: 'terracotta', ratio: 0.16 },
  ],
  [
    { id: 'indigo', ratio: 0.58 },
    { id: 'dusty-rose', ratio: 0.27 },
    { id: 'warm-stone', ratio: 0.15 },
  ],
  [
    { id: 'celadon', ratio: 0.65 },
    { id: 'warm-stone', ratio: 0.35 },
  ],
  [
    { id: 'charcoal', ratio: 0.55 },
    { id: 'cinnabar', ratio: 0.25 },
    { id: 'ivory', ratio: 0.2 },
  ],
  [
    { id: 'ultramarine', ratio: 0.52 },
    { id: 'gamboge', ratio: 0.3 },
    { id: 'slate', ratio: 0.18 },
  ],
  [
    { id: 'lilac', ratio: 0.5 },
    { id: 'lotus', ratio: 0.32 },
    { id: 'ivory', ratio: 0.18 },
  ],
  [
    { id: 'terracotta', ratio: 0.6 },
    { id: 'celadon', ratio: 0.4 },
  ],
];

const PIGMENT_BY_ID = new Map(SWISS_PIGMENT_PALETTE.map((item) => [item.id, item]));
const PIGMENT_BY_HEX = new Map(SWISS_PIGMENT_PALETTE.map((item) => [item.hex.toUpperCase(), item]));

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function roundRatio(value: number): number {
  return Math.round(value * 100) / 100;
}

export function normalizeSlabRatios(slabs: ReadonlyArray<ColorSlabEntry>): ColorSlabEntry[] {
  if (slabs.length === 0) return [];
  const trimmed = slabs.slice(0, MAX_COLOR_SLABS);
  if (trimmed.length === 1) {
    return [{ ...trimmed[0], ratio: 1 }];
  }

  const rawSum = trimmed.reduce((sum, item) => sum + (Number.isFinite(item.ratio) && item.ratio > 0 ? item.ratio : 0), 0);
  const baseRatios = trimmed.map((item) =>
    rawSum > 0 ? Math.max(MIN_SLAB_RATIO, item.ratio / rawSum) : 1 / trimmed.length,
  );
  const clampedSum = baseRatios.reduce((sum, value) => sum + value, 0);
  const scaled = baseRatios.map((value) => value / clampedSum);

  // Convert to integer percentages summing to 100 while preserving MIN_SLAB_RATIO (>= 10%)
  const minPct = Math.round(MIN_SLAB_RATIO * 100);
  const pcts = scaled.map((value) => Math.max(minPct, Math.round(value * 100)));
  let diff = 100 - pcts.reduce((sum, value) => sum + value, 0);

  let guard = 0;
  while (diff !== 0 && guard < 20) {
    guard += 1;
    if (diff > 0) {
      // Give remainder to largest slab
      let bestIdx = 0;
      for (let i = 1; i < pcts.length; i += 1) {
        if (pcts[i] > pcts[bestIdx]) bestIdx = i;
      }
      pcts[bestIdx] += 1;
      diff -= 1;
    } else {
      // Take excess from largest slab above minPct
      let bestIdx = -1;
      for (let i = 0; i < pcts.length; i += 1) {
        if (pcts[i] > minPct && (bestIdx < 0 || pcts[i] > pcts[bestIdx])) {
          bestIdx = i;
        }
      }
      if (bestIdx < 0) break;
      pcts[bestIdx] -= 1;
      diff += 1;
    }
  }

  return trimmed.map((item, idx) => ({
    ...item,
    ratio: roundRatio(pcts[idx] / 100),
  }));
}

export function addColorSlab(
  current: ReadonlyArray<ColorSlabEntry>,
  pigment: SwissPigmentOption,
): ColorSlabEntry[] {
  const existingIdx = current.findIndex((item) => item.id === pigment.id || item.hex.toUpperCase() === pigment.hex.toUpperCase());
  if (existingIdx >= 0) {
    return removeColorSlab(current, current[existingIdx].id);
  }
  if (current.length >= MAX_COLOR_SLABS) {
    // Replace the smallest (last) slab so tapping a 4th color always feels responsive
    const kept = current.slice(0, MAX_COLOR_SLABS - 1);
    return normalizeSlabRatios([
      ...kept,
      { ...pigment, ratio: current[current.length - 1]?.ratio ?? 0.2 },
    ]);
  }

  const nextCount = current.length + 1;
  if (nextCount === 1) {
    return [{ ...pigment, ratio: 1 }];
  }
  if (nextCount === 2) {
    return normalizeSlabRatios([
      { ...current[0], ratio: 0.65 },
      { ...pigment, ratio: 0.35 },
    ]);
  }
  return normalizeSlabRatios([
    { ...current[0], ratio: 0.55 },
    { ...current[1], ratio: 0.3 },
    { ...pigment, ratio: 0.15 },
  ]);
}

export function removeColorSlab(
  current: ReadonlyArray<ColorSlabEntry>,
  slabId: string,
): ColorSlabEntry[] {
  const filtered = current.filter((item) => item.id !== slabId);
  return normalizeSlabRatios(filtered);
}

/**
 * Updates slab ratios from normalized divider boundary positions.
 * - For 2 slabs: `split1` in [MIN_SLAB_RATIO, 1 - MIN_SLAB_RATIO].
 * - For 3 slabs: `split1` in [MIN_SLAB_RATIO, 1 - 2 * MIN_SLAB_RATIO],
 *                `split2` in [split1 + MIN_SLAB_RATIO, 1 - MIN_SLAB_RATIO].
 */
export function applyDividerSplits(
  slabs: ReadonlyArray<ColorSlabEntry>,
  split1: number,
  split2?: number,
): ColorSlabEntry[] {
  if (slabs.length <= 1) {
    return normalizeSlabRatios(slabs);
  }
  if (slabs.length === 2) {
    const s1 = clamp(split1, MIN_SLAB_RATIO, 1 - MIN_SLAB_RATIO);
    return normalizeSlabRatios([
      { ...slabs[0], ratio: s1 },
      { ...slabs[1], ratio: 1 - s1 },
    ]);
  }
  const s1 = clamp(split1, MIN_SLAB_RATIO, 1 - MIN_SLAB_RATIO * 2);
  const rawS2 = typeof split2 === 'number' ? split2 : s1 + slabs[1].ratio;
  const s2 = clamp(rawS2, s1 + MIN_SLAB_RATIO, 1 - MIN_SLAB_RATIO);
  return normalizeSlabRatios([
    { ...slabs[0], ratio: s1 },
    { ...slabs[1], ratio: s2 - s1 },
    { ...slabs[2], ratio: 1 - s2 },
  ]);
}

function computeHexHue(hex: string): number {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return -1;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta < 0.04) return -1;
  let h = 0;
  if (max === r) {
    h = ((g - b) / delta) % 6;
  } else if (max === g) {
    h = (b - r) / delta + 2;
  } else {
    h = (r - g) / delta + 4;
  }
  return Math.round(((h * 60) + 360) % 360);
}

export function slabsToPaletteSwatches(slabs: ReadonlyArray<ColorSlabEntry>): WeightedRecipeSwatch[] {
  return normalizeSlabRatios(slabs).map((item) => ({
    hex: item.hex,
    weight: item.ratio,
    hue: computeHexHue(item.hex),
  }));
}

export function swatchesToColorSlabs(
  swatches: ReadonlyArray<{ hex: string; weight?: number }> | null | undefined,
): ColorSlabEntry[] {
  if (!swatches || swatches.length === 0) return [];
  const entries: ColorSlabEntry[] = [];
  for (let i = 0; i < Math.min(MAX_COLOR_SLABS, swatches.length); i += 1) {
    const sw = swatches[i];
    const hex = sw.hex.trim().toUpperCase();
    const w = typeof sw.weight === 'number' && sw.weight > 0 ? sw.weight : 1 / swatches.length;
    const known = PIGMENT_BY_HEX.get(hex);
    if (known) {
      entries.push({ ...known, ratio: w });
    } else {
      entries.push({
        id: `custom-${i}-${hex}`,
        hex,
        nameZh: hex,
        nameEn: hex,
        inkColor: computeContrastInk(hex),
        ratio: w,
      });
    }
  }
  return normalizeSlabRatios(entries);
}

export function pickCuratedRandomSlabs(seed: number): ColorSlabEntry[] {
  const index = Math.abs(Math.floor(seed)) % CURATED_RANDOM_RECIPES.length;
  const preset = CURATED_RANDOM_RECIPES[index] ?? CURATED_RANDOM_RECIPES[0];
  const entries: ColorSlabEntry[] = [];
  for (const item of preset) {
    const pigment = PIGMENT_BY_ID.get(item.id);
    if (pigment) {
      entries.push({ ...pigment, ratio: item.ratio });
    }
  }
  return normalizeSlabRatios(entries);
}

export function computeContrastInk(hex: string): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return '#F6F5F1';
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luma > 152 ? '#161614' : '#F6F5F1';
}
