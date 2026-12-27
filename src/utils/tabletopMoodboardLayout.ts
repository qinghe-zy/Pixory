import type { TabletopCardVariant } from './tabletopScatterPhysics';

export type MoodboardAspectPreset = '3:4' | '1:1' | '16:9';
export type MoodboardSubstrateId = 'darkroom' | 'cotton' | 'gallery-white';
export type ScatterTrayAction = 'favorite' | 'group';

export interface MoodboardAspectSpec {
  id: MoodboardAspectPreset;
  label: string;
  width: number;
  height: number;
  ratio: number;
}

export const MOODBOARD_ASPECT_SPECS: Record<MoodboardAspectPreset, MoodboardAspectSpec> = {
  '3:4': {
    id: '3:4',
    label: '3:4 竖版',
    width: 1080,
    height: 1440,
    ratio: 3 / 4,
  },
  '1:1': {
    id: '1:1',
    label: '1:1 方形',
    width: 1200,
    height: 1200,
    ratio: 1,
  },
  '16:9': {
    id: '16:9',
    label: '16:9 横幅',
    width: 1440,
    height: 810,
    ratio: 16 / 9,
  },
};

export interface MoodboardSubstrateSpec {
  id: MoodboardSubstrateId;
  label: string;
  bgHex: string;
  inkPrimary: string;
  inkMuted: string;
  hairline: string;
  /** Warm gray-brown shadow on light cotton/white papers; never muddy pure black */
  cardShadowColor: string;
  cardBorderColor: string;
  isLight: boolean;
}

export const MOODBOARD_SUBSTRATE_SPECS: Record<MoodboardSubstrateId, MoodboardSubstrateSpec> = {
  darkroom: {
    id: 'darkroom',
    label: '暗房炭黑',
    bgHex: '#0F1013',
    inkPrimary: '#F2F0EC',
    inkMuted: 'rgba(242, 240, 236, 0.48)',
    hairline: 'rgba(242, 240, 236, 0.14)',
    cardShadowColor: 'rgba(0, 0, 0, 0.44)',
    cardBorderColor: 'rgba(0, 0, 0, 0.22)',
    isLight: false,
  },
  cotton: {
    id: 'cotton',
    label: '暖棉卡纸',
    bgHex: '#F4EFE6',
    inkPrimary: '#24201B',
    inkMuted: 'rgba(36, 32, 27, 0.50)',
    hairline: 'rgba(36, 32, 27, 0.12)',
    cardShadowColor: 'rgba(54, 44, 34, 0.17)',
    cardBorderColor: 'rgba(54, 44, 34, 0.10)',
    isLight: true,
  },
  'gallery-white': {
    id: 'gallery-white',
    label: '美术馆白',
    bgHex: '#FAFAFA',
    inkPrimary: '#1A1B1E',
    inkMuted: 'rgba(26, 27, 30, 0.46)',
    hairline: 'rgba(26, 27, 30, 0.10)',
    cardShadowColor: 'rgba(54, 44, 34, 0.14)',
    cardBorderColor: 'rgba(42, 38, 34, 0.09)',
    isLight: true,
  },
};

export interface TabletopCardPose {
  imageId: number;
  x: number;
  y: number;
  width: number;
  height: number;
  rotationDeg: number;
  zIndex: number;
  variant: TabletopCardVariant;
  index: number;
}

export interface ProjectedMoodboardCard {
  imageId: number;
  left: number;
  top: number;
  width: number;
  height: number;
  rotationDeg: number;
  zIndex: number;
  variant: TabletopCardVariant;
  index: number;
  scale: number;
}

export interface MoodboardProjectionOptions {
  canvasWidth: number;
  canvasHeight: number;
  /** Default 0.12 (10%–14% breathing gallery margin) */
  marginRatio?: number;
  /** Extra bottom reserve when signature + 5-color DNA strip are visible */
  showSignature?: boolean;
  /** Interactive pinch zoom fine-tuning [0.85, 1.45] */
  zoom?: number;
  /** Interactive pan fine-tuning in canvas px */
  panX?: number;
  panY?: number;
}

export interface MoodboardProjectionResult {
  cards: ProjectedMoodboardCard[];
  scale: number;
  marginX: number;
  marginTop: number;
  marginBottom: number;
  contentBounds: {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
  };
}

export const MOODBOARD_DEFAULT_MARGIN_RATIO = 0.12;
export const MOODBOARD_MIN_MARGIN_RATIO = 0.1;
export const MOODBOARD_MAX_MARGIN_RATIO = 0.14;
export const MOODBOARD_MIN_ZOOM = 0.85;
export const MOODBOARD_MAX_ZOOM = 1.45;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Computes exact rotated AABB corners for a card centered at (x + w/2, y + h/2).
 */
export function computeRotatedCardBounds(pose: Pick<TabletopCardPose, 'x' | 'y' | 'width' | 'height' | 'rotationDeg'>) {
  const cx = pose.x + pose.width * 0.5;
  const cy = pose.y + pose.height * 0.5;
  const rad = (pose.rotationDeg * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const halfW = pose.width * 0.5 * cos + pose.height * 0.5 * sin;
  const halfH = pose.width * 0.5 * sin + pose.height * 0.5 * cos;
  return {
    minX: cx - halfW,
    maxX: cx + halfW,
    minY: cy - halfH,
    maxY: cy + halfH,
  };
}

/**
 * Projects settled tabletop card poses cleanly into the target moodboard canvas with
 * 10%–14% breathing gallery margins, extra signature reserve, and safe pinch/pan clamping.
 */
export function computeMoodboardProjection(
  poses: readonly TabletopCardPose[],
  options: MoodboardProjectionOptions,
): MoodboardProjectionResult {
  const canvasW = Math.max(120, options.canvasWidth);
  const canvasH = Math.max(120, options.canvasHeight);
  const marginRatio = clamp(
    options.marginRatio ?? MOODBOARD_DEFAULT_MARGIN_RATIO,
    MOODBOARD_MIN_MARGIN_RATIO,
    MOODBOARD_MAX_MARGIN_RATIO,
  );
  const showSignature = options.showSignature ?? true;
  const zoom = clamp(options.zoom ?? 1, MOODBOARD_MIN_ZOOM, MOODBOARD_MAX_ZOOM);

  const marginX = canvasW * marginRatio;
  const marginTop = canvasH * marginRatio;
  const marginBottom = canvasH * (showSignature ? marginRatio + 0.085 : marginRatio);

  const availW = Math.max(40, canvasW - marginX * 2);
  const availH = Math.max(40, canvasH - marginTop - marginBottom);

  if (poses.length === 0) {
    return {
      cards: [],
      scale: 1,
      marginX,
      marginTop,
      marginBottom,
      contentBounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
    };
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const pose of poses) {
    const b = computeRotatedCardBounds(pose);
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }

  const bboxW = Math.max(1, maxX - minX);
  const bboxH = Math.max(1, maxY - minY);
  const bboxCx = (minX + maxX) * 0.5;
  const bboxCy = (minY + maxY) * 0.5;

  // Single-card compositions stay modest so they don't blow up to touch edges awkwardly.
  const singleCap = poses.length === 1 ? 0.78 : 1;
  const baseScale = Math.min(availW / bboxW, availH / bboxH) * singleCap;
  const finalScale = baseScale * zoom;

  const maxPanX = canvasW * 0.28;
  const maxPanY = canvasH * 0.28;
  const safePanX = clamp(options.panX ?? 0, -maxPanX, maxPanX);
  const safePanY = clamp(options.panY ?? 0, -maxPanY, maxPanY);

  const targetCx = marginX + availW * 0.5 + safePanX;
  const targetCy = marginTop + availH * 0.5 + safePanY;

  const sorted = [...poses].sort((a, b) => a.zIndex - b.zIndex);
  const cards: ProjectedMoodboardCard[] = sorted.map((pose) => {
    const cardCx = pose.x + pose.width * 0.5;
    const cardCy = pose.y + pose.height * 0.5;
    const projW = pose.width * finalScale;
    const projH = pose.height * finalScale;
    const projCx = targetCx + (cardCx - bboxCx) * finalScale;
    const projCy = targetCy + (cardCy - bboxCy) * finalScale;
    return {
      imageId: pose.imageId,
      left: projCx - projW * 0.5,
      top: projCy - projH * 0.5,
      width: projW,
      height: projH,
      rotationDeg: pose.rotationDeg,
      zIndex: pose.zIndex,
      variant: pose.variant,
      index: pose.index,
      scale: finalScale,
    };
  });

  return {
    cards,
    scale: finalScale,
    marginX,
    marginTop,
    marginBottom,
    contentBounds: { minX, minY, maxX, maxY },
  };
}

/**
 * Extracts up to 5 distinct dominant hex swatches from tabletop images for the moodboard DNA bar.
 */
export function extractMoodboardColorDna(
  images: ReadonlyArray<{ dominantHex?: string | null; dominantColorHex?: string | null }>,
  maxCount = 5,
): string[] {
  const fallback = ['#5E6572', '#8B7D6B', '#6A7B76', '#9B8977', '#4B5058'];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const img of images) {
    const raw = (img.dominantHex ?? img.dominantColorHex)?.trim().toUpperCase();
    if (!raw || !/^#[0-9A-F]{6}$/.test(raw) || seen.has(raw)) {
      continue;
    }
    seen.add(raw);
    out.push(raw);
    if (out.length >= maxCount) break;
  }
  return out.length > 0 ? out : fallback.slice(0, maxCount);
}

// ---------------------------------------------------------------------------
// Hidden Darkroom Corner Trays — Anti-Mis-Trigger Hover Dwell (WP6)
// ---------------------------------------------------------------------------

/** Required continuous hover dwell (180–220ms spec) before tray magnetically locks. */
export const SCATTER_TRAY_DWELL_MS = 200;
export const SCATTER_TRAY_HIT_RADIUS_DP = 58;

export interface ScatterTrayDwellState {
  candidateTray: ScatterTrayAction | null;
  enteredAtMs: number;
  lockedTray: ScatterTrayAction | null;
}

export const INITIAL_SCATTER_TRAY_DWELL_STATE: ScatterTrayDwellState = {
  candidateTray: null,
  enteredAtMs: 0,
  lockedTray: null,
};

/**
 * Narrow bottom-corner hotzones tucked cleanly outside the central tabletop tossing area:
 * - Bottom-left corner: 'favorite'
 * - Bottom-right corner: 'group' (only when single-IP grouping is available)
 */
export function hitTestScatterTray(
  fingerX: number,
  fingerY: number,
  tableWidth: number,
  tableHeight: number,
  bottomInset: number,
  enableGroupTray: boolean,
): ScatterTrayAction | null {
  const cornerY = tableHeight - Math.max(bottomInset + 44, 54);
  const leftCx = 46;
  const rightCx = tableWidth - 46;
  const r2 = SCATTER_TRAY_HIT_RADIUS_DP * SCATTER_TRAY_HIT_RADIUS_DP;

  const dlx = fingerX - leftCx;
  const dly = fingerY - cornerY;
  if (dlx * dlx + dly * dly <= r2) {
    return 'favorite';
  }
  if (enableGroupTray) {
    const drx = fingerX - rightCx;
    const dry = fingerY - cornerY;
    if (drx * drx + dry * dry <= r2) {
      return 'group';
    }
  }
  return null;
}

/**
 * Pure hover-dwell state machine:
 * - Fast tosses passing through corner hotzone (< 200ms) never lock.
 * - Continuous hover >= dwellMs locks the tray and sets `didJustLock: true` once for haptic cue.
 */
export function evaluateTrayDwellState(
  prev: ScatterTrayDwellState,
  hitTray: ScatterTrayAction | null,
  nowMs: number,
  dwellMs = SCATTER_TRAY_DWELL_MS,
): { state: ScatterTrayDwellState; didJustLock: boolean } {
  if (!hitTray) {
    if (!prev.candidateTray && !prev.lockedTray) {
      return { state: prev, didJustLock: false };
    }
    return { state: INITIAL_SCATTER_TRAY_DWELL_STATE, didJustLock: false };
  }
  if (prev.candidateTray !== hitTray) {
    return {
      state: {
        candidateTray: hitTray,
        enteredAtMs: nowMs,
        lockedTray: null,
      },
      didJustLock: false,
    };
  }
  if (prev.lockedTray === hitTray) {
    return { state: prev, didJustLock: false };
  }
  if (nowMs - prev.enteredAtMs >= dwellMs) {
    return {
      state: {
        candidateTray: hitTray,
        enteredAtMs: prev.enteredAtMs,
        lockedTray: hitTray,
      },
      didJustLock: true,
    };
  }
  return { state: prev, didJustLock: false };
}
