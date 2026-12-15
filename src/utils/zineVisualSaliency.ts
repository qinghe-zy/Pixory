/**
 * Visual Saliency & Compositional Balance Engine (WP4):
 * - Pure TypeScript (zero React Native imports) so Node tests run directly.
 * - Computes 32x32 Sobel gradient + local contrast focal point ("visual eye") for Detail Study crops.
 * - Computes horizontal visual weight balance [-1, +1] from RGBA pixels or SQLite 4x4 CLD-L hex descriptors
 *   so diptych pairings lean harmoniously inward rather than pulling outward.
 */

export interface SaliencyAnchor {
  /** Normalized focal X in [0.18, 0.82] */
  fx: number;
  /** Normalized focal Y in [0.18, 0.82] */
  fy: number;
  /** Confidence in [0, 1]; low values indicate a flat/uniform frame */
  confidence: number;
}

const ANCHOR_MIN = 0.18;
const ANCHOR_MAX = 0.82;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Extracts the highest-salience visual focal region from a small RGBA buffer (e.g. 32x32).
 * Combines:
 * 1. Sobel luminance edge magnitude (structural detail / faces / eyes / crisp silhouettes)
 * 2. Local luminance + chroma contrast against the frame mean (pop-out foreground subjects)
 * 3. Gentle center-upper portrait prior (breaks ties on flat scenes without overriding strong off-center subjects)
 */
export function computeSaliencyAnchorFromRgba(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): SaliencyAnchor {
  if (width < 4 || height < 4 || rgba.length < width * height * 4) {
    return { fx: 0.5, fy: 0.42, confidence: 0 };
  }

  const pixelCount = width * height;
  const lum = new Float32Array(pixelCount);
  const sat = new Float32Array(pixelCount);
  let meanLum = 0;
  let validCount = 0;

  for (let i = 0; i < pixelCount; i += 1) {
    const off = i * 4;
    const a = rgba[off + 3];
    if (a < 28) continue;
    const r = rgba[off] / 255;
    const g = rgba[off + 1] / 255;
    const b = rgba[off + 2] / 255;
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    lum[i] = y;
    sat[i] = maxC > 0.001 ? (maxC - minC) / maxC : 0;
    meanLum += y;
    validCount += 1;
  }

  if (validCount === 0) {
    return { fx: 0.5, fy: 0.42, confidence: 0 };
  }
  meanLum /= validCount;

  // Build per-pixel saliency energy map
  const energy = new Float32Array(pixelCount);
  let maxEnergy = 0;
  let totalEnergy = 0;

  for (let y = 1; y < height - 1; y += 1) {
    const ny = (y + 0.5) / height;
    for (let x = 1; x < width - 1; x += 1) {
      const idx = y * width + x;
      if (rgba[idx * 4 + 3] < 28) continue;

      // 3x3 Sobel edge gradient
      const tl = lum[(y - 1) * width + (x - 1)];
      const tc = lum[(y - 1) * width + x];
      const tr = lum[(y - 1) * width + (x + 1)];
      const ml = lum[y * width + (x - 1)];
      const mr = lum[y * width + (x + 1)];
      const bl = lum[(y + 1) * width + (x - 1)];
      const bc = lum[(y + 1) * width + x];
      const br = lum[(y + 1) * width + (x + 1)];

      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      const edge = Math.min(1.5, Math.sqrt(gx * gx + gy * gy));

      // Local contrast + chromatic pop
      const contrast = Math.abs(lum[idx] - meanLum);
      const chromaBoost = sat[idx] * 0.35;

      // Subtle golden-upper center prior (max 1.0 near (0.5, 0.42), drops gently to 0.72 at corners)
      const nx = (x + 0.5) / width;
      const dx = nx - 0.5;
      const dy = ny - 0.42;
      const prior = 0.72 + 0.28 * Math.exp(-(dx * dx + dy * dy) * 3.2);

      const score = (edge * 0.62 + contrast * 0.55 + chromaBoost * 0.28) * prior;
      energy[idx] = score;
      totalEnergy += score;
      if (score > maxEnergy) {
        maxEnergy = score;
      }
    }
  }

  const innerCount = Math.max(1, (width - 2) * (height - 2));
  const meanEnergy = totalEnergy / innerCount;
  if (maxEnergy <= 0.015) {
    return { fx: 0.5, fy: 0.42, confidence: 0 };
  }

  // Sliding 5x5 box window to find peak saliency region (resistant to single-pixel noise)
  const radius = Math.max(1, Math.min(2, Math.floor(Math.min(width, height) / 10)));
  let bestWinScore = -1;
  let bestCx = width * 0.5;
  let bestCy = height * 0.42;

  for (let cy = radius + 1; cy < height - radius - 1; cy += 1) {
    for (let cx = radius + 1; cx < width - radius - 1; cx += 1) {
      let winSum = 0;
      let wx = 0;
      let wy = 0;
      for (let dy = -radius; dy <= radius; dy += 1) {
        const rowOff = (cy + dy) * width;
        for (let dx = -radius; dx <= radius; dx += 1) {
          const e = energy[rowOff + (cx + dx)];
          winSum += e;
          wx += (cx + dx + 0.5) * e;
          wy += (cy + dy + 0.5) * e;
        }
      }
      if (winSum > bestWinScore) {
        bestWinScore = winSum;
        if (winSum > 0) {
          bestCx = wx / winSum;
          bestCy = wy / winSum;
        }
      }
    }
  }

  const winCells = (radius * 2 + 1) * (radius * 2 + 1);
  const peakMean = bestWinScore / winCells;
  const peakRatio = meanEnergy > 0.0001 ? peakMean / meanEnergy : 1;
  const confidence = clamp((peakRatio - 1.05) / 1.8, 0, 1);

  return {
    fx: clamp(bestCx / width, ANCHOR_MIN, ANCHOR_MAX),
    fy: clamp(bestCy / height, ANCHOR_MIN, ANCHOR_MAX),
    confidence,
  };
}

/**
 * Computes horizontal visual weight balance in [-1, +1] directly from RGBA pixels:
 * - Negative => subject/contrast weight leans LEFT
 * - Positive => subject/contrast weight leans RIGHT
 */
export function computeHorizontalVisualBalance(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): number {
  if (width < 2 || height < 2 || rgba.length < width * height * 4) return 0;

  const pixelCount = width * height;
  let meanLum = 0;
  let valid = 0;
  const lum = new Float32Array(pixelCount);

  for (let i = 0; i < pixelCount; i += 1) {
    const off = i * 4;
    if (rgba[off + 3] < 28) continue;
    const y = (0.299 * rgba[off] + 0.587 * rgba[off + 1] + 0.114 * rgba[off + 2]) / 255;
    lum[i] = y;
    meanLum += y;
    valid += 1;
  }
  if (valid === 0) return 0;
  meanLum /= valid;

  let weightedX = 0;
  let totalW = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x;
      if (rgba[idx * 4 + 3] < 28) continue;
      const w = Math.abs(lum[idx] - meanLum) + 0.04;
      const xNorm = ((x + 0.5) / width) * 2 - 1; // [-1, +1]
      weightedX += xNorm * w;
      totalW += w;
    }
  }
  return totalW > 0 ? clamp(weightedX / totalW, -1, 1) : 0;
}

/**
 * Zero-IO estimate of horizontal visual weight balance [-1, +1] from SQLite's persisted
 * 4x4 OKLab-L spatial fingerprint (`cld_l`: 32 hex chars = 16 bytes, row-major 4x4).
 *
 * Negative => heavier contrast weight on LEFT half.
 * Positive => heavier contrast weight on RIGHT half.
 */
export function estimateHorizontalBalanceFromCldL(cldL: string | null | undefined): number {
  if (!cldL || typeof cldL !== 'string') return 0;
  const cleaned = cldL.trim();
  if (cleaned.length < 32) return 0;

  const grid = new Float32Array(16);
  let mean = 0;
  for (let i = 0; i < 16; i += 1) {
    const byte = Number.parseInt(cleaned.slice(i * 2, i * 2 + 2), 16);
    if (!Number.isFinite(byte)) return 0;
    const val = byte / 255;
    grid[i] = val;
    mean += val;
  }
  mean /= 16;

  // Column x positions mapped to [-1, -1/3, +1/3, +1]
  const colPos = [-1, -1 / 3, 1 / 3, 1];
  let weightedX = 0;
  let totalW = 0;
  for (let cy = 0; cy < 4; cy += 1) {
    for (let cx = 0; cx < 4; cx += 1) {
      const val = grid[cy * 4 + cx];
      const contrast = Math.abs(val - mean) + 0.03;
      weightedX += colPos[cx] * contrast;
      totalW += contrast;
    }
  }

  return totalW > 0 ? clamp((weightedX / totalW) * 1.4, -1, 1) : 0;
}
