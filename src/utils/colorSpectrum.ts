export type ImageColorHueBucket =
  | 'red'
  | 'orange'
  | 'yellow'
  | 'green'
  | 'blue'
  | 'purple'
  | 'monochrome';

export type ChromaticToneFilter = 'bright' | 'muted' | 'deep';

export interface ChromaticHueBand {
  id: ImageColorHueBucket;
  label: string;
  swatchHex: string;
  sqlCondition: string;
}

export interface ChromaticToneOption {
  id: ChromaticToneFilter;
  label: string;
  sqlCondition: string;
}

export const CHROMATIC_HUE_BANDS: readonly ChromaticHueBand[] = [
  {
    id: 'red',
    label: '赤红',
    swatchHex: '#C94A4A',
    sqlCondition:
      '(image_assets.dominantHue >= 330 OR (image_assets.dominantHue >= 0 AND image_assets.dominantHue < 22))',
  },
  {
    id: 'orange',
    label: '暖橙',
    swatchHex: '#D98245',
    sqlCondition: '(image_assets.dominantHue >= 22 AND image_assets.dominantHue < 48)',
  },
  {
    id: 'yellow',
    label: '明黄',
    swatchHex: '#D4AE4E',
    sqlCondition: '(image_assets.dominantHue >= 48 AND image_assets.dominantHue < 75)',
  },
  {
    id: 'green',
    label: '森绿',
    swatchHex: '#5B9A72',
    sqlCondition: '(image_assets.dominantHue >= 75 AND image_assets.dominantHue < 168)',
  },
  {
    id: 'blue',
    label: '蔚蓝',
    swatchHex: '#4A80C9',
    sqlCondition: '(image_assets.dominantHue >= 168 AND image_assets.dominantHue < 252)',
  },
  {
    id: 'purple',
    label: '堇紫',
    swatchHex: '#845EC2',
    sqlCondition: '(image_assets.dominantHue >= 252 AND image_assets.dominantHue < 330)',
  },
  {
    id: 'monochrome',
    label: '黑白灰',
    swatchHex: '#4A4D55',
    sqlCondition: '(image_assets.dominantHue = -1)',
  },
];

/**
 * Perceptual tone filters anchored on OKLab lightness (dominantL) and
 * OKHSL gamut-normalized relative saturation (dominantS).
 */
export const CHROMATIC_TONE_OPTIONS: readonly ChromaticToneOption[] = [
  {
    id: 'bright',
    label: '明亮',
    sqlCondition: '(image_assets.dominantL IS NOT NULL AND image_assets.dominantL >= 0.70)',
  },
  {
    id: 'muted',
    label: '柔和',
    sqlCondition:
      '(image_assets.dominantS IS NOT NULL AND image_assets.dominantS >= 0 AND image_assets.dominantS < 0.42 AND image_assets.dominantL >= 0.30 AND image_assets.dominantL <= 0.86)',
  },
  {
    id: 'deep',
    label: '深邃',
    sqlCondition: '(image_assets.dominantL IS NOT NULL AND image_assets.dominantL >= 0 AND image_assets.dominantL <= 0.38)',
  },
];

export const SECONDARY_PALETTE_MIN_WEIGHT = 0.15;

export function resolveHueBandById(id: ImageColorHueBucket | string | null | undefined): ChromaticHueBand | null {
  if (!id) {
    return null;
  }
  return CHROMATIC_HUE_BANDS.find((band) => band.id === id) ?? null;
}

export function getHueBucketSqlCondition(
  bucket: ImageColorHueBucket | null | undefined,
  includeSecondaryPalette = false,
): string | null {
  const band = resolveHueBandById(bucket);
  if (!band) {
    return null;
  }
  if (!includeSecondaryPalette) {
    return band.sqlCondition;
  }
  return `(${band.sqlCondition} OR EXISTS (SELECT 1 FROM image_palettes AS filter_pal WHERE filter_pal.imageAssetId = image_assets.id AND filter_pal.hueBucket = '${band.id}' AND filter_pal.weight >= ${SECONDARY_PALETTE_MIN_WEIGHT}))`;
}

export function getChromaticToneSqlCondition(tone: ChromaticToneFilter | null | undefined): string | null {
  if (!tone) {
    return null;
  }
  return CHROMATIC_TONE_OPTIONS.find((item) => item.id === tone)?.sqlCondition ?? null;
}

/**
 * Shortest angular distance on the 360-degree hue wheel (0..180).
 */
export function circularHueDistance(hueA: number, hueB: number): number {
  const diff = Math.abs(hueA - hueB) % 360;
  return diff > 180 ? 360 - diff : diff;
}
