/**
 * Pure OKLab 3D-bucket photomosaic solver and 3-tier LOD viewport culler (WP3).
 * Zero React Native imports so it can be unit-tested directly in Node.
 */

export interface OklabCoord {
  L: number;
  a: number;
  b: number;
}

export interface PhotomosaicCandidate {
  id: number;
  ipId: number;
  hex: string;
  oklab: OklabCoord;
  thumbnailUri: string;
  originalUri: string;
  filename: string;
}

export interface PhotomosaicCellAssignment {
  index: number;
  col: number;
  row: number;
  targetHex: string;
  candidateIndex: number;
  assetId: number;
  ipId: number;
  distance: number;
}

export interface PhotomosaicResult {
  cols: number;
  rows: number;
  assignments: PhotomosaicCellAssignment[];
  /** Auto-computed macro tint veil `[0..0.28]` to keep small pools looking cohesive from afar. */
  macroTintAlpha: number;
  averageDistance: number;
}

export interface MosaicViewportSlot {
  assignment: PhotomosaicCellAssignment;
  screenX: number;
  screenY: number;
  tier: 'mid' | 'macro';
}

export const MAX_MOSAIC_MID_SLOTS = 64;
export const MAX_MOSAIC_MACRO_SLOTS = 16;

function srgbToLinear(v: number): number {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/**
 * Lightweight sRGB (0..255) -> OKLab conversion matching Bjorn Ottosson's specification.
 */
export function rgbToOklabFast(r: number, g: number, b: number): OklabCoord {
  const lr = srgbToLinear(Math.max(0, Math.min(255, r)));
  const lg = srgbToLinear(Math.max(0, Math.min(255, g)));
  const lb = srgbToLinear(Math.max(0, Math.min(255, b)));

  const l = 0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb;
  const m = 0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb;
  const s = 0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb;

  const l_ = Math.cbrt(l);
  const m_ = Math.cbrt(m);
  const s_ = Math.cbrt(s);

  return {
    L: 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_,
    a: 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_,
    b: 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_,
  };
}

export function hexToOklabFast(hex: string | null | undefined): OklabCoord | null {
  if (typeof hex !== 'string') return null;
  const clean = hex.trim();
  if (!/^#[0-9a-fA-F]{6}$/.test(clean)) return null;
  const r = parseInt(clean.slice(1, 3), 16);
  const g = parseInt(clean.slice(3, 5), 16);
  const b = parseInt(clean.slice(5, 7), 16);
  return rgbToOklabFast(r, g, b);
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (x: number) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0');
  return `#${clamp(r)}${clamp(g)}${clamp(b)}`.toUpperCase();
}

export function oklabDistance(c1: OklabCoord, c2: OklabCoord): number {
  const dL = c1.L - c2.L;
  const da = c1.a - c2.a;
  const db = c1.b - c2.b;
  return Math.sqrt(dL * dL + da * da + db * db);
}

/**
 * Downsamples an RGBA bitmap into a `gridCols x gridRows` grid of average hex & OKLab targets.
 */
export function sampleTargetMosaicGrid(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  gridCols: number,
  gridRows: number,
): Array<{ col: number; row: number; hex: string; oklab: OklabCoord }> {
  const safeCols = Math.max(1, Math.floor(gridCols));
  const safeRows = Math.max(1, Math.floor(gridRows));
  const out: Array<{ col: number; row: number; hex: string; oklab: OklabCoord }> = [];

  for (let row = 0; row < safeRows; row += 1) {
    const y0 = Math.floor((row / safeRows) * height);
    const y1 = Math.max(y0 + 1, Math.floor(((row + 1) / safeRows) * height));
    for (let col = 0; col < safeCols; col += 1) {
      const x0 = Math.floor((col / safeCols) * width);
      const x1 = Math.max(x0 + 1, Math.floor(((col + 1) / safeCols) * width));
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let count = 0;
      for (let y = y0; y < y1 && y < height; y += 1) {
        const rowOff = y * width * 4;
        for (let x = x0; x < x1 && x < width; x += 1) {
          const off = rowOff + x * 4;
          const alpha = rgba[off + 3] / 255;
          // Composite translucent pixels over darkroom charcoal (#111215) so transparent PNGs don't crush to #000000.
          sumR += rgba[off] * alpha + 17 * (1 - alpha);
          sumG += rgba[off + 1] * alpha + 18 * (1 - alpha);
          sumB += rgba[off + 2] * alpha + 21 * (1 - alpha);
          count += 1;
        }
      }
      const r = count > 0 ? sumR / count : 128;
      const g = count > 0 ? sumG / count : 128;
      const b = count > 0 ? sumB / count : 128;
      out.push({
        col,
        row,
        hex: rgbToHex(r, g, b),
        oklab: rgbToOklabFast(r, g, b),
      });
    }
  }
  return out;
}

function voxelKey(c: OklabCoord): number {
  const qi = (val: number, min: number, max: number) =>
    Math.max(0, Math.min(7, Math.floor(((val - min) / (max - min)) * 8)));
  const li = qi(c.L, 0, 1);
  const ai = qi(c.a, -0.35, 0.35);
  const bi = qi(c.b, -0.35, 0.35);
  return (li << 6) | (ai << 3) | bi;
}

/**
 * Assigns each grid cell to the perceptually closest candidate image with spatial
 * anti-repetition penalty within Manhattan/Chebyshev radius `repeatRadius` (default 3).
 * Uses an 8x8x8 OKLab voxel acceleration table so solving 3,000 cells over 2,000 images stays fast.
 */
export function solvePhotomosaicTiles(
  targetCells: ReadonlyArray<{ col: number; row: number; hex: string; oklab: OklabCoord }>,
  candidates: readonly PhotomosaicCandidate[],
  cols: number,
  rows: number,
  options?: {
    repeatRadius?: number;
    repeatPenalty?: number;
  },
): PhotomosaicResult {
  if (targetCells.length === 0 || candidates.length === 0) {
    return {
      cols,
      rows,
      assignments: [],
      macroTintAlpha: 0,
      averageDistance: 0,
    };
  }

  const repeatRadius = options?.repeatRadius ?? 3;
  const repeatPenalty = options?.repeatPenalty ?? (candidates.length >= 60 ? 0.085 : 0.045);

  // Build 8x8x8 OKLab voxel index
  const buckets = new Map<number, number[]>();
  for (let i = 0; i < candidates.length; i += 1) {
    const key = voxelKey(candidates[i].oklab);
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    list.push(i);
  }

  const assignedIdxGrid = new Int32Array(cols * rows).fill(-1);
  const assignments: PhotomosaicCellAssignment[] = [];
  let distanceSum = 0;

  // Deterministic scanline assignment with neighbor anti-repetition penalty.
  for (let i = 0; i < targetCells.length; i += 1) {
    const cell = targetCells[i];
    const centerKey = voxelKey(cell.oklab);
    const li0 = (centerKey >> 6) & 7;
    const ai0 = (centerKey >> 3) & 7;
    const bi0 = centerKey & 7;

    // Collect neighborhood candidates from 3x3x3 voxel shell; fall back to full scan if sparse.
    let poolIndices: number[] = [];
    for (let dl = -1; dl <= 1; dl += 1) {
      const nl = li0 + dl;
      if (nl < 0 || nl > 7) continue;
      for (let da = -1; da <= 1; da += 1) {
        const na = ai0 + da;
        if (na < 0 || na > 7) continue;
        for (let db = -1; db <= 1; db += 1) {
          const nb = bi0 + db;
          if (nb < 0 || nb > 7) continue;
          const bList = buckets.get((nl << 6) | (na << 3) | nb);
          if (bList) {
            for (let k = 0; k < bList.length; k += 1) {
              poolIndices.push(bList[k]);
            }
          }
        }
      }
    }
    if (poolIndices.length === 0 || (poolIndices.length < 16 && candidates.length <= 2500)) {
      poolIndices = Array.from({ length: candidates.length }, (_, idx) => idx);
    }

    // Gather recently assigned neighbor counts within `repeatRadius`.
    const neighborCounts = new Map<number, number>();
    const rMin = Math.max(0, cell.row - repeatRadius);
    const cMin = Math.max(0, cell.col - repeatRadius);
    const cMax = Math.min(cols - 1, cell.col + repeatRadius);
    for (let nr = rMin; nr <= cell.row; nr += 1) {
      const rowOffset = nr * cols;
      for (let nc = cMin; nc <= cMax; nc += 1) {
        if (nr === cell.row && nc >= cell.col) continue;
        const used = assignedIdxGrid[rowOffset + nc];
        if (used >= 0) {
          neighborCounts.set(used, (neighborCounts.get(used) ?? 0) + 1);
        }
      }
    }

    let bestCandidateIdx = poolIndices[0] ?? 0;
    let bestCost = Number.POSITIVE_INFINITY;
    let bestDist = 0;

    for (let p = 0; p < poolIndices.length; p += 1) {
      const cIdx = poolIndices[p];
      const dist = oklabDistance(cell.oklab, candidates[cIdx].oklab);
      const repeats = neighborCounts.get(cIdx) ?? 0;
      const cost = dist + repeats * repeatPenalty;
      if (cost < bestCost) {
        bestCost = cost;
        bestCandidateIdx = cIdx;
        bestDist = dist;
      }
    }

    assignedIdxGrid[cell.row * cols + cell.col] = bestCandidateIdx;
    const chosen = candidates[bestCandidateIdx];
    distanceSum += bestDist;
    assignments.push({
      index: i,
      col: cell.col,
      row: cell.row,
      targetHex: cell.hex,
      candidateIndex: bestCandidateIdx,
      assetId: chosen.id,
      ipId: chosen.ipId,
      distance: bestDist,
    });
  }

  const averageDistance = distanceSum / assignments.length;
  // Auto-compute subtle tint veil [0..0.28] when small libraries have larger color gaps.
  const poolPenalty = candidates.length < 40 ? 0.14 : candidates.length < 120 ? 0.06 : 0;
  const macroTintAlpha = Math.max(
    0,
    Math.min(0.28, Number(((averageDistance - 0.05) * 1.1 + poolPenalty).toFixed(3))),
  );

  return {
    cols,
    rows,
    assignments,
    macroTintAlpha,
    averageDistance,
  };
}

/**
 * 3-tier LOD viewport culler:
 * - Far (`scale < 2.1`): returns `[]` (single Skia Canvas draws micro-tiles at 120fps).
 * - Mid (`2.1 <= scale < 5.2`): returns at most 64 visible slots closest to screen center (`tier: 'mid'`).
 * - Macro (`scale >= 5.2`): keeps up to 64 visible slots without abrupt disappearance, upgrading the
 *   center `<= 16` closest slots to `tier: 'macro'` (320px clarity) while surrounding slots stay `'mid'`.
 */
export function selectVisibleMosaicSlots(
  result: PhotomosaicResult,
  options: {
    scale: number;
    translateX: number;
    translateY: number;
    baseWidth: number;
    baseHeight: number;
    viewportWidth: number;
    viewportHeight: number;
  },
): MosaicViewportSlot[] {
  if (options.scale < 2.1 || result.cols <= 0 || result.rows <= 0 || result.assignments.length === 0) {
    return [];
  }

  const tileW = options.baseWidth / result.cols;
  const tileH = options.baseHeight / result.rows;
  const scaledTileW = tileW * options.scale;
  const scaledTileH = tileH * options.scale;

  const originX = options.viewportWidth * 0.5 + options.translateX - (options.baseWidth * options.scale) * 0.5;
  const originY = options.viewportHeight * 0.5 + options.translateY - (options.baseHeight * options.scale) * 0.5;

  const cStart = Math.max(0, Math.floor((0 - originX) / scaledTileW) - 1);
  const cEnd = Math.min(result.cols - 1, Math.ceil((options.viewportWidth - originX) / scaledTileW) + 1);
  const rStart = Math.max(0, Math.floor((0 - originY) / scaledTileH) - 1);
  const rEnd = Math.min(result.rows - 1, Math.ceil((options.viewportHeight - originY) / scaledTileH) + 1);

  const isMacro = options.scale >= 5.2;
  const centerX = options.viewportWidth * 0.5;
  const centerY = options.viewportHeight * 0.5;

  const visible: Array<{ slot: MosaicViewportSlot; distSq: number }> = [];
  for (let r = rStart; r <= rEnd; r += 1) {
    for (let c = cStart; c <= cEnd; c += 1) {
      const assignment = result.assignments[r * result.cols + c];
      if (!assignment) continue;
      const sx = originX + c * scaledTileW;
      const sy = originY + r * scaledTileH;
      const dx = sx + scaledTileW * 0.5 - centerX;
      const dy = sy + scaledTileH * 0.5 - centerY;
      visible.push({
        slot: {
          assignment,
          screenX: sx,
          screenY: sy,
          tier: 'mid',
        },
        distSq: dx * dx + dy * dy,
      });
    }
  }

  visible.sort((a, b) => a.distSq - b.distSq);
  return visible.slice(0, MAX_MOSAIC_MID_SLOTS).map((entry, idx) => ({
    ...entry.slot,
    tier: isMacro && idx < MAX_MOSAIC_MACRO_SLOTS ? 'macro' : 'mid',
  }));
}

/**
 * Returns adaptive grid dimensions matching the target artwork's aspect ratio.
 */
export function resolveMosaicGridDimensions(
  imageWidth: number,
  imageHeight: number,
  targetCellCount = 1536,
): { cols: number; rows: number } {
  const safeW = Number.isFinite(imageWidth) && imageWidth > 0 ? imageWidth : 3;
  const safeH = Number.isFinite(imageHeight) && imageHeight > 0 ? imageHeight : 4;
  const aspect = Math.max(0.45, Math.min(2.2, safeW / safeH));
  const cols = Math.max(16, Math.min(56, Math.round(Math.sqrt(targetCellCount * aspect))));
  const rows = Math.max(16, Math.min(56, Math.round(cols / aspect)));
  return { cols, rows };
}
