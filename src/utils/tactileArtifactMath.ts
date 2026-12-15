/**
 * Pure optical geometry & foil-reflection math for TactileArtifactModal
 * (Transparent Thick Acrylic Block + Metallic Foil Specimen Card).
 *
 * Zero React Native runtime dependencies — 100% unit-testable in Node.
 */

export type TactileMaterialId = 'acrylic' | 'specimen';
export type AcrylicTintId = 'crystal' | 'smoked' | 'frosted';
export type SpecimenBaseId = 'warm-cotton' | 'obsidian';
export type SpecimenFoilId = 'champagne-gold' | 'holographic-silver';

export interface TactileCardFrame {
  readonly cardWidth: number;
  readonly cardHeight: number;
  readonly artWidth: number;
  readonly artHeight: number;
  readonly artLeft: number;
  readonly artTop: number;
  readonly borderRadius: number;
  readonly artBorderRadius: number;
}

export interface AcrylicSliceOffset {
  readonly dx: number;
  readonly dy: number;
  readonly opacity: number;
}

export interface AcrylicGeometry {
  readonly rotateXDeg: number;
  readonly rotateYDeg: number;
  readonly edgeOffsetX: number;
  readonly edgeOffsetY: number;
  readonly slices: readonly AcrylicSliceOffset[];
  readonly artShiftX: number;
  readonly artShiftY: number;
  readonly shadowX: number;
  readonly shadowY: number;
  readonly glintProgress: number;
  readonly rimIntensity: number;
}

export interface SpecimenFoilMetrics {
  readonly rotateXDeg: number;
  readonly rotateYDeg: number;
  readonly matShiftX: number;
  readonly matShiftY: number;
  readonly artShiftX: number;
  readonly artShiftY: number;
  readonly shadowX: number;
  readonly shadowY: number;
  readonly foilBandProgress: number;
  readonly foilSheen: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(min, Math.min(max, value));
}

/**
 * Computes strictly zero-crop dimensions for both the Acrylic Block and Foil Specimen Card.
 */
export function computeTactileCardFrame(
  stageWidth: number,
  stageHeight: number,
  imageWidth: number | null | undefined,
  imageHeight: number | null | undefined,
  material: TactileMaterialId,
): TactileCardFrame {
  const safeW = Math.max(180, Number.isFinite(stageWidth) ? stageWidth : 360);
  const safeH = Math.max(240, Number.isFinite(stageHeight) ? stageHeight : 640);
  const imgW = imageWidth && imageWidth > 0 ? imageWidth : 4;
  const imgH = imageHeight && imageHeight > 0 ? imageHeight : 5;
  const imgAspect = clamp(imgW / imgH, 0.35, 2.8);

  const maxCardW = Math.min(safeW - 44, 340);
  const maxCardH = Math.min(safeH - 72, 470);

  if (material === 'acrylic') {
    const padX = Math.max(11, Math.round(Math.min(maxCardW, maxCardH) * 0.045));
    const padY = padX;
    const availArtW = Math.max(80, maxCardW - padX * 2);
    const availArtH = Math.max(80, maxCardH - padY * 2);

    let artW = availArtW;
    let artH = artW / imgAspect;
    if (artH > availArtH) {
      artH = availArtH;
      artW = artH * imgAspect;
    }

    const rArtW = Math.max(72, Math.round(artW));
    const rArtH = Math.max(72, Math.round(artH));
    return {
      cardWidth: rArtW + padX * 2,
      cardHeight: rArtH + padY * 2,
      artWidth: rArtW,
      artHeight: rArtH,
      artLeft: padX,
      artTop: padY,
      borderRadius: 16,
      artBorderRadius: 6,
    };
  }

  // Specimen card: generous museum mat with optical bottom footer for foil index & title
  const padX = Math.max(18, Math.round(Math.min(maxCardW, maxCardH) * 0.072));
  const padTop = Math.max(20, Math.round(padX * 1.12));
  const footerHeight = 64;
  const availArtW = Math.max(80, maxCardW - padX * 2);
  const availArtH = Math.max(80, maxCardH - padTop - footerHeight);

  let artW = availArtW;
  let artH = artW / imgAspect;
  if (artH > availArtH) {
    artH = availArtH;
    artW = artH * imgAspect;
  }

  const rArtW = Math.max(72, Math.round(artW));
  const rArtH = Math.max(72, Math.round(artH));
  const cardWidth = Math.max(220, rArtW + padX * 2);
  const artLeft = Math.round((cardWidth - rArtW) / 2);

  return {
    cardWidth,
    cardHeight: rArtH + padTop + footerHeight,
    artWidth: rArtW,
    artHeight: rArtH,
    artLeft,
    artTop: padTop,
    borderRadius: 6,
    artBorderRadius: 1.5,
  };
}

/**
 * Computes 3D rotation, 4 micro-stepped rounded bevel slices (zero corner artifacts),
 * internal suspended-artwork parallax, cast shadow, and specular glass glint.
 */
export function computeAcrylicGeometry(
  rawTiltX: number,
  rawTiltY: number,
  thicknessDp = 11,
): AcrylicGeometry {
  const tx = clamp(rawTiltX, -1, 1);
  const ty = clamp(rawTiltY, -1, 1);
  const safeThick = clamp(thicknessDp, 4, 18);

  const rotateYDeg = tx * 14;
  const rotateXDeg = -ty * 14;

  // Exposed rear acrylic wall shifts opposite the viewing angle
  const edgeOffsetX = -tx * safeThick;
  const edgeOffsetY = -ty * safeThick;

  // 4 micro-stepped rounded slices guarantee smooth beveled crystal walls without sharp corner poke
  const sliceCount = 4;
  const slices: AcrylicSliceOffset[] = [];
  for (let i = 1; i <= sliceCount; i += 1) {
    const t = i / sliceCount;
    slices.push({
      dx: edgeOffsetX * t,
      dy: edgeOffsetY * t,
      opacity: Number((0.44 - t * 0.14).toFixed(3)),
    });
  }

  const mag = Math.min(1, Math.hypot(tx, ty));
  return {
    rotateXDeg,
    rotateYDeg,
    edgeOffsetX,
    edgeOffsetY,
    slices,
    artShiftX: tx * 3.2,
    artShiftY: ty * 3.2,
    shadowX: -tx * 16,
    shadowY: 16 - ty * 12,
    glintProgress: clamp(0.5 + tx * 0.65 + ty * 0.45, -0.4, 1.4),
    rimIntensity: clamp(0.32 + mag * 0.56, 0.32, 0.92),
  };
}

/**
 * Computes 2.5D parallax & metallic foil sweep metrics for the Specimen Card.
 */
export function computeSpecimenFoilMetrics(
  rawTiltX: number,
  rawTiltY: number,
): SpecimenFoilMetrics {
  const tx = clamp(rawTiltX, -1, 1);
  const ty = clamp(rawTiltY, -1, 1);
  const mag = Math.min(1, Math.hypot(tx, ty));

  return {
    rotateXDeg: -ty * 12,
    rotateYDeg: tx * 12,
    matShiftX: tx * 1.5,
    matShiftY: ty * 1.5,
    artShiftX: tx * 4.4,
    artShiftY: ty * 4.4,
    shadowX: -tx * 14,
    shadowY: 14 - ty * 10,
    foilBandProgress: clamp(0.5 + tx * 0.72 + ty * 0.48, -0.2, 1.2),
    foilSheen: clamp(0.2 + mag * 0.8, 0.18, 1.0),
  };
}

const SYSTEM_FILENAME_RE =
  /^(?:img|pxl|dsc|mvimg|vid|mmexport|wx_camera|screenshot|photo|image|pic|file|media|camera)?[-_\s]*\d{4,}$|^[0-9a-f]{8}-[0-9a-f-]{12,}$|^[0-9a-f]{16,}$/i;

/**
 * Filters out meaningless camera/system numeric filenames (e.g. `1000490478`, `IMG_20250101`).
 */
export function sanitizeTactileCaptionTitle(rawTitle: string | null | undefined): string | null {
  if (!rawTitle) return null;
  const cleaned = rawTitle
    .trim()
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .trim();
  if (!cleaned || SYSTEM_FILENAME_RE.test(cleaned)) {
    return null;
  }
  return cleaned;
}

export function formatTactileAspectLabel(
  width: number | null | undefined,
  height: number | null | undefined,
): string {
  if (!width || !height || width <= 0 || height <= 0) {
    return 'PLATE';
  }
  const r = width / height;
  if (Math.abs(r - 1) < 0.06) return '1:1';
  if (Math.abs(r - 4 / 3) < 0.08) return '4:3';
  if (Math.abs(r - 3 / 4) < 0.08) return '3:4';
  if (Math.abs(r - 3 / 2) < 0.08) return '3:2';
  if (Math.abs(r - 2 / 3) < 0.08) return '2:3';
  if (Math.abs(r - 16 / 9) < 0.1) return '16:9';
  if (Math.abs(r - 9 / 16) < 0.08) return '9:16';
  return `${width}×${height}`;
}
