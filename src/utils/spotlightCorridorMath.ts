/**
 * Pure optical wall-wash, directional cast-shadow, rim-light attenuation,
 * and museum framing-projector math for DarkroomGalleryWalkModal ("深夜暗廊").
 *
 * Zero React Native runtime dependencies — 100% unit-testable in Node.
 */

export type SpotlightLampPresetId = 'warm-3200k' | 'neutral-4200k' | 'amber-2700k';
export type SpotlightAngleId = 'overhead' | 'left-45' | 'right-45' | 'grazing-wide';

export const CORRIDOR_WALL_BASE_HEX = '#060607';
export const CORRIDOR_FRAMING_DARK_WALL_HEX = '#050507';
export const CORRIDOR_BACKING_PLATE_HEX = '#141416';
export const CORRIDOR_BACKING_BEVEL_DP = 2;
/** 80dp bleed guarantees blur=20 (sigma) + 24dp offset retains 56dp (2.8 sigma) before canvas edge */
export const CORRIDOR_SHADOW_BLEED_DP = 80;
export const CORRIDOR_WALL_GRAIN_OPACITY = 0.018;
export const CORRIDOR_PLACARD_OFFSET_DP = 48;
export const CORRIDOR_ASPECT_MIN = 0.42;
export const CORRIDOR_ASPECT_MAX = 2.35;

/**
 * Wide flat-top radial gradient curves (0%–38% holding 85%–100% peak before smooth falloff)
 * so the shadow-receiving wall 0–50dp outside the frame stays genuinely lit instead of hiding
 * the peak strictly behind the opaque artwork center.
 */
export const CORRIDOR_WASH_FLAT_TOP_POSITIONS: readonly number[] = [0, 0.22, 0.38, 0.60, 0.80, 1];
export const CORRIDOR_WASH_FLAT_TOP_WEIGHTS: readonly number[] = [1, 0.94, 0.86, 0.44, 0.14, 0];
export const CORRIDOR_CORE_FLAT_TOP_POSITIONS: readonly number[] = [0, 0.24, 0.38, 0.64, 0.84, 1];
export const CORRIDOR_CORE_FLAT_TOP_WEIGHTS: readonly number[] = [1, 0.92, 0.85, 0.42, 0.12, 0];
export const CORRIDOR_SOFT_TINT_POSITIONS: readonly number[] = [0, 0.26, 0.38, 0.68, 1];
export const CORRIDOR_SOFT_TINT_WEIGHTS: readonly number[] = [1, 0.90, 0.84, 0.34, 0];

export interface SpotlightLampSpec {
  readonly id: SpotlightLampPresetId;
  readonly label: string;
  readonly dotColor: string;
  /** Low-saturation gallery wall-wash base color (prevents sRGB gray-brown mud on Android) */
  readonly washHex: string;
  /** Secondary soft-light tonal tint */
  readonly softTintHex: string;
  /** Framing-projector illuminated stage wall color (#282623..#322F2B against #050507) */
  readonly framingWallHex: string;
  /** Crisp 1px directional bevel catch-light color */
  readonly rimHex: string;
  /** Primary sculpted wall-wash Screen peak opacity */
  readonly screenAlpha: number;
  /** Behind-artwork & shadow-zone extended Screen peak opacity */
  readonly coreScreenAlpha: number;
  /** Subtle soft-light tonal wash peak opacity */
  readonly softLightAlpha: number;
}

export interface CastShadowLayerSpec {
  readonly dx: number;
  readonly dy: number;
  readonly blur: number;
  readonly opacity: number;
}

export interface CorridorCastShadowPair {
  readonly contact: CastShadowLayerSpec;
  readonly penumbra: CastShadowLayerSpec;
}

export interface RimEdgeDecaySpec {
  readonly topPeak: number;
  readonly topStartRatio: number;
  readonly topEndRatio: number;
  readonly leftPeak: number;
  readonly leftEndRatio: number;
  readonly rightPeak: number;
  readonly rightEndRatio: number;
}

export interface ArtworkSurfaceLightSpec {
  /** Normalized start/end points for subtle 6%–8% lit-corner warm-white lift */
  readonly litStart: { readonly x: number; readonly y: number };
  readonly litEnd: { readonly x: number; readonly y: number };
  readonly highlightAlpha: number;
  /** Normalized start/end points for clean 14%–18% opposite-diagonal charcoal falloff */
  readonly shadeStart: { readonly x: number; readonly y: number };
  readonly shadeEnd: { readonly x: number; readonly y: number };
  readonly shadeAlpha: number;
}

export interface SpotlightAngleSpec {
  readonly id: SpotlightAngleId;
  readonly label: string;
  readonly shortLabel: string;
  /** Wall wash focal X offset relative to artwork center (-1..1 of stageWidth) */
  readonly washBiasXRatio: number;
  /** Wall wash focal Y offset relative to artwork center (-1..1 of stageHeight) */
  readonly washBiasYRatio: number;
  /** Secondary focused wall-core bias relative to artwork center */
  readonly coreBiasXRatio: number;
  readonly coreBiasYRatio: number;
  /** Wall wash horizontal/vertical base radius multipliers */
  readonly washRxScale: number;
  readonly washRyScale: number;
  /** Elliptical track-spotlight shaping factors (narrow horizontal spread + directional tilt) */
  readonly washEllipseScaleX: number;
  readonly washEllipseScaleY: number;
  readonly washTiltDeg: number;
  /** Behind-artwork & lower shadow-zone elliptical spill shaping */
  readonly coreEllipseScaleX: number;
  readonly coreEllipseScaleY: number;
  readonly coreTiltDeg: number;
  /** Dual-layer directional cast shadow geometry */
  readonly shadows: CorridorCastShadowPair;
  /** 1px directional bevel rim light attenuation */
  readonly rimDecay: RimEdgeDecaySpec;
  /** Restrained clean directional artwork surface lighting response */
  readonly surfaceLight: ArtworkSurfaceLightSpec;
}

export interface SpotlightGradientStop {
  readonly offset: number;
  readonly opacity: number;
}

export interface CorridorPageMetrics {
  readonly focusFactor: number;
  /** Restrained off-center ambient dim (0 when centered, 0.08..0.15 off-center) */
  readonly ambientDimOpacity: number;
  readonly contactShadowShiftX: number;
  readonly contactShadowShiftY: number;
  readonly penumbraShadowShiftX: number;
  readonly penumbraShadowShiftY: number;
  readonly placardOpacity: number;
  readonly artworkScale: number;
}

export interface CorridorArtworkBox {
  readonly width: number;
  readonly height: number;
  readonly topOffset: number;
  readonly leftOffset: number;
  /** True when extreme aspect ratio (<0.42 or >2.35) triggers centered safe crop */
  readonly needsSafeCrop: boolean;
}

export interface FramingProjectorRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly cornerRadius: number;
  readonly featherDp: number;
}

export interface CorridorWallWashGeometry {
  readonly artCenterX: number;
  readonly artCenterY: number;
  readonly washCx: number;
  readonly washCy: number;
  readonly washRadius: number;
  readonly washScaleX: number;
  readonly washScaleY: number;
  readonly washTiltDeg: number;
  readonly coreCx: number;
  readonly coreCy: number;
  readonly coreRadius: number;
  readonly coreScaleX: number;
  readonly coreScaleY: number;
  readonly coreTiltDeg: number;
  /** Vertical extent of illuminated wall below artwork bottom edge (dp) */
  readonly belowArtworkReachDp: number;
}

export const SPOTLIGHT_LAMP_PRESETS: Record<SpotlightLampPresetId, SpotlightLampSpec> = {
  'warm-3200k': {
    id: 'warm-3200k',
    label: '暖白 3200K',
    dotColor: '#EFE6D5',
    washHex: '#F4E8D4',
    softTintHex: '#E8DAC2',
    framingWallHex: '#2E2B27',
    rimHex: '#F5EFE3',
    screenAlpha: 0.205,
    coreScreenAlpha: 0.105,
    softLightAlpha: 0.22,
  },
  'neutral-4200k': {
    id: 'neutral-4200k',
    label: '中性 4200K',
    dotColor: '#DCE6F5',
    washHex: '#DDE8F6',
    softTintHex: '#CADAF0',
    framingWallHex: '#282C32',
    rimHex: '#EEF4FD',
    screenAlpha: 0.20,
    coreScreenAlpha: 0.10,
    softLightAlpha: 0.20,
  },
  'amber-2700k': {
    id: 'amber-2700k',
    label: '微醺 2700K',
    dotColor: '#ECCB9C',
    washHex: '#F6D8AE',
    softTintHex: '#E8C38F',
    framingWallHex: '#322D25',
    rimHex: '#F8E3C6',
    screenAlpha: 0.21,
    coreScreenAlpha: 0.105,
    softLightAlpha: 0.24,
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
    label: '左斜洗墙 · 45°',
    shortLabel: '左斜',
    washBiasXRatio: -0.06,
    washBiasYRatio: 0.01,
    coreBiasXRatio: 0.08,
    coreBiasYRatio: 0.10,
    washRxScale: 1.10,
    washRyScale: 0.96,
    washEllipseScaleX: 0.66,
    washEllipseScaleY: 1.44,
    washTiltDeg: -32,
    coreEllipseScaleX: 0.74,
    coreEllipseScaleY: 1.18,
    coreTiltDeg: -24,
    shadows: {
      contact: { dx: 6, dy: 5, blur: 6, opacity: 0.80 },
      penumbra: { dx: 24, dy: 20, blur: 20, opacity: 0.68 },
    },
    rimDecay: {
      topPeak: 0.75,
      topStartRatio: 0,
      topEndRatio: 0.85,
      leftPeak: 0.75,
      leftEndRatio: 0.85,
      rightPeak: 0,
      rightEndRatio: 0,
    },
    surfaceLight: {
      litStart: { x: 0, y: 0 },
      litEnd: { x: 0.56, y: 0.56 },
      highlightAlpha: 0.06,
      shadeStart: { x: 1, y: 1 },
      shadeEnd: { x: 0.28, y: 0.28 },
      shadeAlpha: 0.16,
    },
  },
  overhead: {
    id: 'overhead',
    label: '正顶洗墙 · 90°',
    shortLabel: '正顶',
    washBiasXRatio: 0,
    washBiasYRatio: 0,
    coreBiasXRatio: 0,
    coreBiasYRatio: 0.10,
    washRxScale: 1.08,
    washRyScale: 0.96,
    washEllipseScaleX: 0.64,
    washEllipseScaleY: 1.44,
    washTiltDeg: 0,
    coreEllipseScaleX: 0.72,
    coreEllipseScaleY: 1.18,
    coreTiltDeg: 0,
    shadows: {
      contact: { dx: 0, dy: 6, blur: 6, opacity: 0.80 },
      penumbra: { dx: 0, dy: 24, blur: 20, opacity: 0.68 },
    },
    rimDecay: {
      topPeak: 0.75,
      topStartRatio: 0.5,
      topEndRatio: 1,
      leftPeak: 0,
      leftEndRatio: 0,
      rightPeak: 0,
      rightEndRatio: 0,
    },
    surfaceLight: {
      litStart: { x: 0.5, y: 0 },
      litEnd: { x: 0.5, y: 0.45 },
      highlightAlpha: 0.06,
      shadeStart: { x: 0.5, y: 1 },
      shadeEnd: { x: 0.5, y: 0.34 },
      shadeAlpha: 0.16,
    },
  },
  'right-45': {
    id: 'right-45',
    label: '右斜洗墙 · 45°',
    shortLabel: '右斜',
    washBiasXRatio: 0.06,
    washBiasYRatio: 0.01,
    coreBiasXRatio: -0.08,
    coreBiasYRatio: 0.10,
    washRxScale: 1.10,
    washRyScale: 0.96,
    washEllipseScaleX: 0.66,
    washEllipseScaleY: 1.44,
    washTiltDeg: 32,
    coreEllipseScaleX: 0.74,
    coreEllipseScaleY: 1.18,
    coreTiltDeg: 24,
    shadows: {
      contact: { dx: -6, dy: 5, blur: 6, opacity: 0.80 },
      penumbra: { dx: -24, dy: 20, blur: 20, opacity: 0.68 },
    },
    rimDecay: {
      topPeak: 0.75,
      topStartRatio: 1,
      topEndRatio: 0.15,
      leftPeak: 0,
      leftEndRatio: 0,
      rightPeak: 0.75,
      rightEndRatio: 0.85,
    },
    surfaceLight: {
      litStart: { x: 1, y: 0 },
      litEnd: { x: 0.44, y: 0.56 },
      highlightAlpha: 0.06,
      shadeStart: { x: 0, y: 1 },
      shadeEnd: { x: 0.72, y: 0.28 },
      shadeAlpha: 0.16,
    },
  },
  'grazing-wide': {
    id: 'grazing-wide',
    label: '美术馆切光灯',
    shortLabel: '切光',
    washBiasXRatio: 0,
    washBiasYRatio: 0,
    coreBiasXRatio: 0,
    coreBiasYRatio: 0,
    washRxScale: 1,
    washRyScale: 1,
    washEllipseScaleX: 1,
    washEllipseScaleY: 1,
    washTiltDeg: 0,
    coreEllipseScaleX: 1,
    coreEllipseScaleY: 1,
    coreTiltDeg: 0,
    shadows: {
      contact: { dx: 0, dy: 5, blur: 6, opacity: 0.72 },
      penumbra: { dx: 0, dy: 16, blur: 18, opacity: 0.54 },
    },
    rimDecay: {
      topPeak: 0.22,
      topStartRatio: 0.5,
      topEndRatio: 1,
      leftPeak: 0,
      leftEndRatio: 0,
      rightPeak: 0,
      rightEndRatio: 0,
    },
    surfaceLight: {
      litStart: { x: 0.5, y: 0 },
      litEnd: { x: 0.5, y: 0.5 },
      highlightAlpha: 0,
      shadeStart: { x: 0.5, y: 1 },
      shadeEnd: { x: 0.5, y: 0.5 },
      shadeAlpha: 0,
    },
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
 * Generates multi-stop cubic-eased gradient stops `(1 - t)^3` for smooth dark-mode wall wash.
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
 * Computes dual-layer directional cast shadows (tight contact shadow + wide offset penumbra)
 * that respond physically to lamp angle and horizontal stroll parallax.
 */
export function computeCorridorCastShadows(
  angleId: SpotlightAngleId,
  normalizedOffset = 0,
): CorridorCastShadowPair {
  const safeOffset = clamp(normalizedOffset, -1.5, 1.5);
  const base = SPOTLIGHT_ANGLE_SPECS[angleId].shadows;
  return {
    contact: {
      dx: clamp(base.contact.dx - safeOffset * 3, -12, 12),
      dy: base.contact.dy,
      blur: base.contact.blur,
      opacity: base.contact.opacity,
    },
    penumbra: {
      dx: clamp(base.penumbra.dx - safeOffset * 10, -36, 36),
      dy: base.penumbra.dy,
      blur: base.penumbra.blur,
      opacity: base.penumbra.opacity,
    },
  };
}

/**
 * Computes synchronized gallery-walk metrics for a slide at `normalizedOffset`
 * (`slotIndex - scrollProgress`, where `0` is centered under the active lamp).
 * Centered artwork stays 100% pure (0 dim); off-center slides take a restrained 8%..15% ambient dim.
 */
export function computeCorridorPageMetrics(
  normalizedOffset: number,
  angleId: SpotlightAngleId = 'overhead',
): CorridorPageMetrics {
  const safeOffset = clamp(normalizedOffset, -1.5, 1.5);
  const absOff = Math.abs(safeOffset);
  const falloffK = angleId === 'grazing-wide' ? 3.2 : 2.6;
  const focusFactor = Math.exp(-falloffK * safeOffset * safeOffset);
  // Restrained global ambient dim (0% centered -> 14% off-center) — never crushes artwork corners
  const ambientDimOpacity = Number(clamp((1 - focusFactor) * 0.145, 0, 0.15).toFixed(4));
  const shadows = computeCorridorCastShadows(angleId, safeOffset);
  const placardOpacity = absOff < 0.28 ? clamp(1 - absOff / 0.28, 0, 1) : 0;
  const artworkScale = 0.965 + 0.035 * focusFactor;

  return {
    focusFactor,
    ambientDimOpacity,
    contactShadowShiftX: shadows.contact.dx,
    contactShadowShiftY: shadows.contact.dy,
    penumbraShadowShiftX: shadows.penumbra.dx,
    penumbraShadowShiftY: shadows.penumbra.dy,
    placardOpacity,
    artworkScale,
  };
}

/**
 * Computes gallery wall artwork dimensions constrained to 72%–76% of screen width
 * (side safety margin >= 46dp on standard phones, generous vertical breathing room)
 * so the artwork genuinely hangs on an illuminated gallery wall with ample space for
 * directional light pools, ±24dp cast shadows, and non-overlapping placards.
 */
export function resolveCorridorArtworkBox(
  stageWidth: number,
  stageHeight: number,
  imageWidth: number | null | undefined,
  imageHeight: number | null | undefined,
  topInset: number,
  bottomInset: number,
): CorridorArtworkBox {
  const safeW = Math.max(220, Number.isFinite(stageWidth) ? stageWidth : 360);
  const safeH = Math.max(320, Number.isFinite(stageHeight) ? stageHeight : 760);
  const safeTop = Math.max(0, Number.isFinite(topInset) ? topInset : 0);
  const safeBottom = Math.max(0, Number.isFinite(bottomInset) ? bottomInset : 0);

  const imgW = imageWidth && imageWidth > 0 ? imageWidth : 4;
  const imgH = imageHeight && imageHeight > 0 ? imageHeight : 5;
  const rawAspect = imgW / imgH;
  const needsSafeCrop = rawAspect < CORRIDOR_ASPECT_MIN || rawAspect > CORRIDOR_ASPECT_MAX;
  const aspect = clamp(rawAspect, CORRIDOR_ASPECT_MIN, CORRIDOR_ASPECT_MAX);

  // Constrain max artwork width to ~74% (72%–76% band) with >= 46dp wall margin on each side
  const sideMargin = Math.max(46, Math.round(safeW * 0.128));
  const topReserve = safeTop + Math.max(88, Math.round(safeH * 0.15));
  const bottomReserve = safeBottom + Math.max(182, Math.round(safeH * 0.245));

  const availW = Math.max(100, safeW - sideMargin * 2);
  const availH = Math.max(120, safeH - topReserve - bottomReserve);

  let width = availW;
  let height = width / aspect;
  if (height > availH) {
    height = availH;
    width = height * aspect;
  }

  const finalW = Math.max(84, Math.round(width));
  const finalH = Math.max(84, Math.round(height));
  const slackH = Math.max(0, availH - finalH);
  const topOffset = Math.round(topReserve + slackH * 0.42);
  const leftOffset = Math.round((safeW - finalW) * 0.5);

  return {
    width: finalW,
    height: finalH,
    topOffset,
    leftOffset,
    needsSafeCrop,
  };
}

/**
 * Computes the fixed wall-centered museum framing-projector rectangular light pool
 * expanding evenly outside the centered artwork (`16–18dp` on all four sides)
 * with soft feathered edges so the artwork and all four corners stay 100% untouched.
 */
export function computeFramingProjectorRect(
  stageWidth: number,
  stageHeight: number,
  box: CorridorArtworkBox,
  marginDp = 17,
  featherDp = 13,
): FramingProjectorRect {
  const safeMargin = clamp(marginDp, 12, 24);
  const width = Math.min(stageWidth - 16, box.width + safeMargin * 2);
  const height = Math.min(stageHeight - 24, box.height + safeMargin * 2);
  const x = Math.round((stageWidth - width) * 0.5);
  const y = Math.round(box.topOffset + (box.height - height) * 0.5);

  return {
    x,
    y,
    width: Math.round(width),
    height: Math.round(height),
    cornerRadius: 4,
    featherDp: clamp(featherDp, 8, 22),
  };
}

/**
 * Single-source geometric solver for the sculpted elliptical wall-wash and
 * behind/below-artwork shadow-receiving core. Guarantees illuminated wall extends
 * 60–90dp+ below the artwork bottom edge while opposite corners drop to #060607.
 */
export function computeCorridorWallWashGeometry(
  stageWidth: number,
  stageHeight: number,
  box: CorridorArtworkBox,
  angleId: SpotlightAngleId,
): CorridorWallWashGeometry {
  const safeW = Math.max(220, Number.isFinite(stageWidth) ? stageWidth : 360);
  const safeH = Math.max(320, Number.isFinite(stageHeight) ? stageHeight : 760);
  const angle = SPOTLIGHT_ANGLE_SPECS[angleId];

  const artCenterX = box.leftOffset + box.width * 0.5;
  const artCenterY = box.topOffset + box.height * 0.5;
  const artBottom = box.topOffset + box.height;

  const washCx = artCenterX + safeW * angle.washBiasXRatio;
  const washCy = artCenterY + safeH * angle.washBiasYRatio;
  const coreCx = artCenterX + safeW * angle.coreBiasXRatio;
  const coreCy = artCenterY + safeH * angle.coreBiasYRatio;

  const washRadius = Math.max(
    box.width * angle.washRxScale,
    box.height * angle.washRyScale,
    safeW * 0.86,
  );
  const coreRadius = Math.max(box.width * 1.08, box.height * 0.84, safeW * 0.78);

  // Measure visible lit vertical reach (~0.62 radial falloff contour) beneath artwork bottom edge
  const effectiveWashBottom = washCy + washRadius * angle.washEllipseScaleY * 0.62;
  const effectiveCoreBottom = coreCy + coreRadius * angle.coreEllipseScaleY * 0.68;
  const belowArtworkReachDp = Math.max(
    0,
    Math.round(Math.max(effectiveWashBottom, effectiveCoreBottom) - artBottom),
  );

  return {
    artCenterX,
    artCenterY,
    washCx,
    washCy,
    washRadius,
    washScaleX: angle.washEllipseScaleX,
    washScaleY: angle.washEllipseScaleY,
    washTiltDeg: angle.washTiltDeg,
    coreCx,
    coreCy,
    coreRadius,
    coreScaleX: angle.coreEllipseScaleX,
    coreScaleY: angle.coreEllipseScaleY,
    coreTiltDeg: angle.coreTiltDeg,
    belowArtworkReachDp,
  };
}

function parseHexRgbUnit(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255,
  ];
}

function evaluatePiecewiseStop(
  t: number,
  positions: readonly number[],
  weights: readonly number[],
): number {
  if (t <= 0) return weights[0] ?? 1;
  if (t >= 1) return weights[weights.length - 1] ?? 0;
  for (let i = 1; i < positions.length; i += 1) {
    if (t <= positions[i]) {
      const p0 = positions[i - 1];
      const p1 = positions[i];
      const w0 = weights[i - 1];
      const w1 = weights[i];
      const frac = p1 > p0 ? (t - p0) / (p1 - p0) : 0;
      return w0 + (w1 - w0) * frac;
    }
  }
  return 0;
}

function normalizedEllipseDistance(
  px: number,
  py: number,
  cx: number,
  cy: number,
  radius: number,
  scaleX: number,
  scaleY: number,
  tiltDeg: number,
): number {
  const dx = px - cx;
  const dy = py - cy;
  const rad = (-tiltDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const rx = (dx * cos - dy * sin) / Math.max(0.05, scaleX);
  const ry = (dx * sin + dy * cos) / Math.max(0.05, scaleY);
  return Math.hypot(rx, ry) / Math.max(1, radius);
}

/**
 * Evaluates the composited Screen wall RGB [0..255] at any wall coordinate (x, y)
 * using the exact transformed wide-flat-top elliptical gradients rendered by Skia.
 */
export function sampleCorridorWallWashRgb(
  stageWidth: number,
  stageHeight: number,
  box: CorridorArtworkBox,
  angleId: SpotlightAngleId,
  lampPreset: SpotlightLampPresetId,
  x: number,
  y: number,
): { r: number; g: number; b: number } {
  const lamp = SPOTLIGHT_LAMP_PRESETS[lampPreset];
  const [br, bg, bb] = parseHexRgbUnit(CORRIDOR_WALL_BASE_HEX);
  if (angleId === 'grazing-wide') {
    return {
      r: Math.round(br * 255),
      g: Math.round(bg * 255),
      b: Math.round(bb * 255),
    };
  }
  const geom = computeCorridorWallWashGeometry(stageWidth, stageHeight, box, angleId);
  const [wr, wg, wb] = parseHexRgbUnit(lamp.washHex);
  const screen = (dst: number, src: number, a: number) => 1 - (1 - dst) * (1 - src * a);

  const tWash = normalizedEllipseDistance(
    x,
    y,
    geom.washCx,
    geom.washCy,
    geom.washRadius,
    geom.washScaleX,
    geom.washScaleY,
    geom.washTiltDeg,
  );
  const tCore = normalizedEllipseDistance(
    x,
    y,
    geom.coreCx,
    geom.coreCy,
    geom.coreRadius,
    geom.coreScaleX,
    geom.coreScaleY,
    geom.coreTiltDeg,
  );

  const aWash =
    lamp.screenAlpha *
    evaluatePiecewiseStop(tWash, CORRIDOR_WASH_FLAT_TOP_POSITIONS, CORRIDOR_WASH_FLAT_TOP_WEIGHTS);
  const aCore =
    lamp.coreScreenAlpha *
    evaluatePiecewiseStop(tCore, CORRIDOR_CORE_FLAT_TOP_POSITIONS, CORRIDOR_CORE_FLAT_TOP_WEIGHTS);

  const r1 = screen(br, wr, aWash);
  const g1 = screen(bg, wg, aWash);
  const b1 = screen(bb, wb, aWash);

  return {
    r: Math.round(screen(r1, wr, aCore) * 255),
    g: Math.round(screen(g1, wg, aCore) * 255),
    b: Math.round(screen(b1, wb, aCore) * 255),
  };
}

/**
 * Estimates peak sRGB lit-core wall RGB [0..255] after dual-layer Screen compositing over `#060607`,
 * targeting `#3E3A35`–`#4C4740` (luminance ~60–76) with clear 3-lamp color temperature separation.
 */
export function estimateCompositedWallCoreRgb(
  lampPreset: SpotlightLampPresetId,
): { r: number; g: number; b: number } {
  const lamp = SPOTLIGHT_LAMP_PRESETS[lampPreset];
  const [br, bg, bb] = parseHexRgbUnit(CORRIDOR_WALL_BASE_HEX);
  const [wr, wg, wb] = parseHexRgbUnit(lamp.washHex);
  const screen = (dst: number, src: number, a: number) => 1 - (1 - dst) * (1 - src * a);

  const r1 = screen(br, wr, lamp.screenAlpha);
  const g1 = screen(bg, wg, lamp.screenAlpha);
  const b1 = screen(bb, wb, lamp.screenAlpha);
  const coreOverlap = lamp.coreScreenAlpha * 0.92;

  return {
    r: Math.round(screen(r1, wr, coreOverlap) * 255),
    g: Math.round(screen(g1, wg, coreOverlap) * 255),
    b: Math.round(screen(b1, wb, coreOverlap) * 255),
  };
}

/**
 * Formats integer pixel dimensions into a concise gallery aspect ratio label (e.g. `16:9`, `3:4`).
 */
export function formatCorridorAspectLabel(width?: number | null, height?: number | null): string {
  const w = width && width > 0 ? Math.round(width) : 0;
  const h = height && height > 0 ? Math.round(height) : 0;
  if (w <= 0 || h <= 0) {
    return '3:4';
  }
  const ratio = w / h;
  const presets: ReadonlyArray<[number, string]> = [
    [1, '1:1'],
    [4 / 3, '4:3'],
    [3 / 4, '3:4'],
    [3 / 2, '3:2'],
    [2 / 3, '2:3'],
    [16 / 9, '16:9'],
    [9 / 16, '9:16'],
    [5 / 4, '5:4'],
    [4 / 5, '4:5'],
    [21 / 9, '21:9'],
  ];
  for (const [target, label] of presets) {
    if (Math.abs(ratio - target) / target <= 0.04) {
      return label;
    }
  }
  return `${ratio.toFixed(2)}:1`;
}

/**
 * Cleans an image filename/note into a tasteful gallery caption; returns `null` for raw numeric
 * camera/screenshot identifiers (e.g. `1000490478.jpg`, `IMG_20260506`, `Screenshot_...`).
 */
export function sanitizeCorridorCaptionTitle(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw
    .trim()
    .replace(/\.[a-zA-Z0-9]{2,5}$/, '')
    .trim();
  if (!trimmed) {
    return null;
  }
  if (
    /^\d{5,}$/.test(trimmed) ||
    /^(IMG|DSC|PXL|MVIMG|VID|Screenshot|WXWork|mmexport|QQ|Photo|image)[-_ ]?\d+/i.test(trimmed) ||
    /^[0-9a-f]{16,}$/i.test(trimmed)
  ) {
    return null;
  }
  return trimmed;
}
