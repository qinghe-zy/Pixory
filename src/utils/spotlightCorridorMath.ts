/**
 * Pure optical falloff, multi-angle gallery lamp geometry, and corridor framing math
 * for DarkroomGalleryWalkModal ("深夜聚光灯暗廊").
 *
 * Zero React Native runtime dependencies — 100% unit-testable in Node.
 */

export type SpotlightLampPresetId = 'warm-3200k' | 'neutral-4200k' | 'amber-2700k';
export type SpotlightAngleId = 'overhead' | 'left-45' | 'right-45' | 'grazing-wide';

export interface SpotlightLampSpec {
  readonly id: SpotlightLampPresetId;
  readonly label: string;
  readonly dotColor: string;
  readonly coreHex: string;
  readonly haloHex: string;
  readonly rimHex: string;
  readonly peakAlpha: number;
}

export interface SpotlightAngleSpec {
  readonly id: SpotlightAngleId;
  readonly label: string;
  readonly shortLabel: string;
  /** Beam axis rotation angle in degrees (negative tilts left-to-right, positive right-to-left) */
  readonly beamRotateDeg: number;
  /** Horizontal center ratio of the volumetric light shaft across stage width (0..1) */
  readonly beamCenterXRatio: number;
  /** Vertical center ratio of the volumetric light shaft across stage height (0..1) */
  readonly beamCenterYRatio: number;
  /** Volumetric beam ellipse width ratio relative to stage width */
  readonly beamRxRatio: number;
  /** Volumetric beam ellipse height ratio relative to stage height */
  readonly beamRyRatio: number;
  /** Wall wash halo focal X ratio */
  readonly sourceXRatio: number;
  /** Wall wash halo focal Y ratio */
  readonly haloYRatio: number;
  /** Base horizontal wall shadow offset (dp) cast by the lamp angle */
  readonly shadowBiasX: number;
  /** Base vertical wall shadow offset (dp) cast by the lamp angle */
  readonly shadowBiasY: number;
  /** Beam intensity multiplier */
  readonly intensityBoost: number;
  /** Dramatic chiaroscuro shadow overlay opacity across the unlit side of the artwork */
  readonly unlitSideShadeOpacity: number;
  /** Lit side highlight wash opacity across the lit side of the artwork */
  readonly litSideWashOpacity: number;
  /** Lit edges on the artwork frame */
  readonly litEdges: {
    readonly top: number;
    readonly left: number;
    readonly right: number;
    readonly bottom: number;
  };
}

export interface SpotlightGradientStop {
  readonly offset: number;
  readonly opacity: number;
}

export interface CorridorPageMetrics {
  readonly beamIntensity: number;
  readonly artworkDarkVeilOpacity: number;
  readonly frameShadowShiftX: number;
  readonly frameShadowShiftY: number;
  readonly placardOpacity: number;
  readonly artworkScale: number;
}

export interface CorridorArtworkBox {
  readonly width: number;
  readonly height: number;
  readonly topOffset: number;
}

export const SPOTLIGHT_LAMP_PRESETS: Record<SpotlightLampPresetId, SpotlightLampSpec> = {
  'warm-3200k': {
    id: 'warm-3200k',
    label: '暖白 3200K',
    dotColor: '#F6E4C1',
    coreHex: '#FFF2D6',
    haloHex: '#F0C987',
    rimHex: '#FFEBC4',
    peakAlpha: 0.56,
  },
  'neutral-4200k': {
    id: 'neutral-4200k',
    label: '中性 4200K',
    dotColor: '#E9EEF5',
    coreHex: '#F4F9FF',
    haloHex: '#C6DCF7',
    rimHex: '#EBF3FF',
    peakAlpha: 0.52,
  },
  'amber-2700k': {
    id: 'amber-2700k',
    label: '微醺 2700K',
    dotColor: '#E8B87D',
    coreHex: '#FFD494',
    haloHex: '#DB8D3E',
    rimHex: '#FFCF8C',
    peakAlpha: 0.60,
  },
};

export const SPOTLIGHT_LAMP_ORDER: ReadonlyArray<SpotlightLampPresetId> = [
  'warm-3200k',
  'neutral-4200k',
  'amber-2700k',
];

export const SPOTLIGHT_ANGLE_ORDER: ReadonlyArray<SpotlightAngleId> = [
  'left-45',
  'overhead',
  'right-45',
  'grazing-wide',
];

export const SPOTLIGHT_ANGLE_SPECS: Record<SpotlightAngleId, SpotlightAngleSpec> = {
  'left-45': {
    id: 'left-45',
    label: '左侧斜射 · 45°',
    shortLabel: '左斜',
    beamRotateDeg: -32,
    beamCenterXRatio: 0.36,
    beamCenterYRatio: 0.38,
    beamRxRatio: 0.44,
    beamRyRatio: 0.58,
    sourceXRatio: 0.14,
    haloYRatio: 0.36,
    shadowBiasX: 26,
    shadowBiasY: 24,
    intensityBoost: 1.08,
    unlitSideShadeOpacity: 0.58,
    litSideWashOpacity: 0.22,
    litEdges: { top: 0.58, left: 0.72, right: 0.06, bottom: 0.05 },
  },
  overhead: {
    id: 'overhead',
    label: '正顶聚光 · 90°',
    shortLabel: '正顶',
    beamRotateDeg: 0,
    beamCenterXRatio: 0.5,
    beamCenterYRatio: 0.36,
    beamRxRatio: 0.48,
    beamRyRatio: 0.54,
    sourceXRatio: 0.5,
    haloYRatio: 0.38,
    shadowBiasX: 0,
    shadowBiasY: 24,
    intensityBoost: 1.04,
    unlitSideShadeOpacity: 0.38,
    litSideWashOpacity: 0.18,
    litEdges: { top: 0.72, left: 0.18, right: 0.18, bottom: 0.06 },
  },
  'right-45': {
    id: 'right-45',
    label: '右侧斜射 · 45°',
    shortLabel: '右斜',
    beamRotateDeg: 32,
    beamCenterXRatio: 0.64,
    beamCenterYRatio: 0.38,
    beamRxRatio: 0.44,
    beamRyRatio: 0.58,
    sourceXRatio: 0.86,
    haloYRatio: 0.36,
    shadowBiasX: -26,
    shadowBiasY: 24,
    intensityBoost: 1.08,
    unlitSideShadeOpacity: 0.58,
    litSideWashOpacity: 0.22,
    litEdges: { top: 0.58, left: 0.06, right: 0.72, bottom: 0.05 },
  },
  'grazing-wide': {
    id: 'grazing-wide',
    label: '剧场点射 · 聚光',
    shortLabel: '聚光',
    beamRotateDeg: 0,
    beamCenterXRatio: 0.5,
    beamCenterYRatio: 0.45,
    beamRxRatio: 0.36,
    beamRyRatio: 0.34,
    sourceXRatio: 0.5,
    haloYRatio: 0.45,
    shadowBiasX: 0,
    shadowBiasY: 16,
    intensityBoost: 1.12,
    unlitSideShadeOpacity: 0.68,
    litSideWashOpacity: 0.20,
    litEdges: { top: 0.44, left: 0.44, right: 0.44, bottom: 0.44 },
  },
};

export function getNextSpotlightAngle(current: SpotlightAngleId): SpotlightAngleId {
  const idx = SPOTLIGHT_ANGLE_ORDER.indexOf(current);
  return SPOTLIGHT_ANGLE_ORDER[(idx + 1) % SPOTLIGHT_ANGLE_ORDER.length];
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

/**
 * Generates multi-stop cubic-eased gradient stops `(1 - t)^3` to eliminate 8-bit dark-mode
 * banding on Android OLED/LCD panels (WP3 Guardrail #3).
 */
export function buildCubicSpotlightStops(
  peakAlpha: number,
  stopCount = 9,
): SpotlightGradientStop[] {
  const safeCount = Math.max(4, Math.min(16, Math.round(stopCount)));
  const safePeak = clamp(peakAlpha, 0, 1);
  const stops: SpotlightGradientStop[] = [];
  for (let i = 0; i < safeCount; i += 1) {
    const t = i / (safeCount - 1);
    const falloff = Math.pow(1 - t, 3);
    stops.push({
      offset: Number(t.toFixed(4)),
      opacity: Number((safePeak * falloff).toFixed(4)),
    });
  }
  return stops;
}

/**
 * Computes synchronized gallery-walk visual optics for a slide at `normalizedOffset`
 * (`slotIndex - scrollProgress`, where `0` is directly beneath the active gallery lamp).
 */
export function computeCorridorPageMetrics(
  normalizedOffset: number,
  angleId: SpotlightAngleId = 'overhead',
): CorridorPageMetrics {
  const safeOffset = clamp(normalizedOffset, -1.5, 1.5);
  const absOff = Math.abs(safeOffset);
  const angleSpec = SPOTLIGHT_ANGLE_SPECS[angleId];
  const falloffK = angleId === 'grazing-wide' ? 3.8 : 3.0;
  const beamIntensity = Math.exp(-falloffK * safeOffset * safeOffset);
  const artworkDarkVeilOpacity = clamp((1 - beamIntensity) * 0.88, 0, 0.90);
  const frameShadowShiftX = clamp(angleSpec.shadowBiasX - safeOffset * 20, -40, 40);
  const frameShadowShiftY = angleSpec.shadowBiasY;
  const placardOpacity = absOff < 0.28 ? clamp(1 - absOff / 0.28, 0, 1) : 0;
  const artworkScale = 0.94 + 0.06 * beamIntensity;

  return {
    beamIntensity,
    artworkDarkVeilOpacity,
    frameShadowShiftX,
    frameShadowShiftY,
    placardOpacity,
    artworkScale,
  };
}

/**
 * Computes strictly zero-crop gallery wall artwork dimensions with optical headroom for
 * the overhead spotlight cone and room below for the wall placard.
 */
export function resolveCorridorArtworkBox(
  stageWidth: number,
  stageHeight: number,
  imageWidth: number | null | undefined,
  imageHeight: number | null | undefined,
  topInset: number,
  bottomInset: number,
): CorridorArtworkBox {
  const safeW = Math.max(200, Number.isFinite(stageWidth) ? stageWidth : 360);
  const safeH = Math.max(320, Number.isFinite(stageHeight) ? stageHeight : 760);
  const safeTop = Math.max(0, Number.isFinite(topInset) ? topInset : 0);
  const safeBottom = Math.max(0, Number.isFinite(bottomInset) ? bottomInset : 0);

  const imgW = imageWidth && imageWidth > 0 ? imageWidth : 4;
  const imgH = imageHeight && imageHeight > 0 ? imageHeight : 5;
  const aspect = clamp(imgW / imgH, 0.35, 2.8);

  const sideMargin = Math.max(28, Math.round(safeW * 0.1));
  const topReserve = safeTop + Math.max(82, Math.round(safeH * 0.15));
  const bottomReserve = safeBottom + Math.max(122, Math.round(safeH * 0.19));

  const availW = Math.max(100, safeW - sideMargin * 2);
  const availH = Math.max(120, safeH - topReserve - bottomReserve);

  let width = availW;
  let height = width / aspect;
  if (height > availH) {
    height = availH;
    width = height * aspect;
  }

  const finalW = Math.max(80, Math.round(width));
  const finalH = Math.max(80, Math.round(height));
  const slackH = Math.max(0, availH - finalH);
  const topOffset = Math.round(topReserve + slackH * 0.44);

  return {
    width: finalW,
    height: finalH,
    topOffset,
  };
}
