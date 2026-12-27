// Pure math & HTML builders stay zero-native-import so Node.js unit tests run directly;
// Expo runtime modules are loaded lazily inside the async export helpers below.

import {
  getCraftPluginById,
  type PostcardCraftBorderId,
} from './postcardBorderRegistry';
import {
  computePostcardLayout,
  isPureLatinLayoutText,
  resolveOpticalLatinLayoutSize,
  type PostcardColorRole,
} from './postcardLayoutEngine';
import {
  getPostcardStyleById,
  resolveDefaultEditorialArchitectureForPage,
  type ZineBook,
  type ZineImageAsset,
  type ZinePage,
} from './zineLayoutEngine';
import {
  DEFAULT_ZINE_PHYSICAL_CRAFT,
  resolveEffectivePaperTexture,
  resolveFinishCraftVisualSpec,
  resolveLayoutCraftCapabilities,
  type ZinePhysicalCraftConfig,
} from './zinePhysicalCraft';
import { resolveEditorialArtworkTitle } from './zineSpreadPixelLayout';

export type ZineA5PlateTemplate = 'portrait-plate' | 'landscape-plate' | 'square-plate';

export interface ZineA5PageThemeTokens {
  id: string;
  bg: string;
  cardBg?: string;
  inkPrimary: string;
  inkSecondary: string;
  inkMuted: string;
  hairline: string;
  isDark: boolean;
}

export interface ZineBookA5ExportPage {
  page: ZinePage;
  theme: ZineA5PageThemeTokens;
}

export type ZineBookPdfQualityTier = 'high' | 'share';
export type ZineBookPdfSpreadMode = 'a5-single' | 'a4-spread';

export interface ZineBookA5PdfInput {
  title: string;
  dedication?: string | null;
  isGlobalScope: boolean;
  editionMode?: 'volume' | 'mix';
  volumeIndex: number;
  volumeImageCount: number;
  dateRangeLabel: string;
  bookPaletteHexes: readonly string[];
  pages: readonly ZineBookA5ExportPage[];
  dataUriByImageId: Readonly<Record<string, string>>;
  imageDimensionsById?: Readonly<Record<string, { width: number; height: number }>>;
  craftConfig?: ZinePhysicalCraftConfig;
  pageSpreadMode?: ZineBookPdfSpreadMode;
  showFooterMeta?: boolean;
  showSwatches?: boolean;
  dateStamp?: string;
}

export interface LongScrollSegmentPlan {
  index: number;
  startPage: number;
  endPage: number;
  label: string;
  plan: LongScrollBookPlan;
}

export interface LongScrollBookPlan {
  canvasWidth: number;
  pageHeight: number;
  pageGap: number;
  totalHeight: number;
  pages: ZinePage[];
  truncatedPageCount: number;
  expectedImageSlots: number;
}

export interface ZineExportablePlate {
  id: number;
  ipId?: number;
  ipName?: string | null;
  uri: string;
  width: number;
  height: number;
  note?: string | null;
  dominantColorHex?: string | null;
  createdAt?: string | null;
}

export interface ZineA5PdfBuildInput {
  title: string;
  dedication?: string | null;
  isGlobalScope: boolean;
  paperHex: string;
  inkPrimary: string;
  inkSecondary: string;
  hairline: string;
  swatches: readonly string[];
  plates: readonly (ZineExportablePlate & { dataUri: string })[];
  /** Optional embedded @font-face CSS (kept empty by default for instant Android PrintDocumentAdapter paint). */
  fontFaceCss?: string;
  dateStamp?: string;
}

export interface LongScrollProofSlot {
  id: number;
  uri: string;
  template: ZineA5PlateTemplate;
  frameWidth: number;
  frameHeight: number;
  plateNumber: string;
  caption: string | null;
  ipDividerTitle: string | null;
}

export interface LongScrollProofPlan {
  canvasWidth: number;
  totalHeight: number;
  headerHeight: number;
  footerHeight: number;
  slots: LongScrollProofSlot[];
  truncatedCount: number;
}

/** Maximum plates in a single Long-Scroll Proof PNG (Android Bitmap OOM guard). */
export const ZINE_LONG_SCROLL_MAX_PAGES = 12;
/** Maximum plates in legacy plate-only A5 PDF export. */
export const ZINE_A5_PDF_MAX_PLATES = 36;
/** Maximum unique images in full-book A5 PDF export (matches ZINE_MAX_IMAGES_PER_VOLUME = 54 so no edited page is truncated). */
export const ZINE_BOOK_A5_PDF_MAX_PLATES = 54;
/** Maximum single font size (bytes) eligible for Base64 inline into expo-print HTML. */
export const ZINE_PDF_MAX_INLINE_FONT_BYTES = 260 * 1024;
/** Safe clamped display aspect ratio bounds for extreme 1:3 or 21:9 images. */
export const ZINE_SAFE_MIN_ASPECT = 0.42;
export const ZINE_SAFE_MAX_ASPECT = 2.35;

/**
 * Legacy conservative JPEG budget (kept intact for legacy `exportZineEditionToA5Pdf`).
 */
export function resolvePdfImageCompressionBudget(plateCount: number): {
  maxEdgePx: number;
  quality: number;
} {
  if (plateCount <= 6) return { maxEdgePx: 800, quality: 0.76 };
  if (plateCount <= 14) return { maxEdgePx: 620, quality: 0.70 };
  if (plateCount <= 24) return { maxEdgePx: 480, quality: 0.64 };
  return { maxEdgePx: 380, quality: 0.58 };
}

/**
 * JPEG budgets for full-book PDF export:
 * - `high`: 230–380 DPI archival quality for local save & printing
 * - `share`: compact payload targeting ~<=10 MB for messaging apps
 * - `balanced`: automatic safety fallback if Android WebView fails on `high`
 */
export function resolveBookPdfImageCompressionBudget(
  plateCount: number,
  tier: 'high' | 'balanced' | 'share' = 'high',
): {
  maxEdgePx: number;
  quality: number;
} {
  if (tier === 'share') {
    if (plateCount <= 8) return { maxEdgePx: 1080, quality: 0.72 };
    if (plateCount <= 18) return { maxEdgePx: 960, quality: 0.68 };
    if (plateCount <= 32) return { maxEdgePx: 820, quality: 0.64 };
    return { maxEdgePx: 680, quality: 0.60 };
  }
  if (tier === 'balanced') {
    if (plateCount <= 8) return { maxEdgePx: 1200, quality: 0.82 };
    if (plateCount <= 18) return { maxEdgePx: 1024, quality: 0.78 };
    if (plateCount <= 32) return { maxEdgePx: 860, quality: 0.74 };
    return { maxEdgePx: 720, quality: 0.70 };
  }
  if (plateCount <= 8) return { maxEdgePx: 1800, quality: 0.90 };
  if (plateCount <= 18) return { maxEdgePx: 1600, quality: 0.88 };
  if (plateCount <= 32) return { maxEdgePx: 1360, quality: 0.85 };
  return { maxEdgePx: 1120, quality: 0.82 };
}

/**
 * Estimates final PDF file size in bytes (pure heuristic for UI preview feedback before export).
 */
export function estimateBookPdfSizeBytes(
  uniqueImageCount: number,
  tier: ZineBookPdfQualityTier = 'high',
): number {
  const safeInput = Number.isFinite(uniqueImageCount) ? uniqueImageCount : 0;
  const count = Math.max(0, Math.min(ZINE_BOOK_A5_PDF_MAX_PLATES, Math.round(safeInput)));
  if (count === 0) return 0;
  const { maxEdgePx, quality } = resolveBookPdfImageCompressionBudget(count, tier);
  const avgArea = maxEdgePx * maxEdgePx * 0.72;
  const bpp = quality >= 0.88 ? 0.24 : quality >= 0.82 ? 0.19 : quality >= 0.68 ? 0.13 : 0.10;
  const perImageBytes = Math.max(36 * 1024, Math.round(avgArea * bpp));
  const pdfOverheadBytes = 48 * 1024 + count * 4 * 1024;
  return count * perImageBytes + pdfOverheadBytes;
}

/**
 * Computes explicit CSS millimetre width & height so Chromium Blink lays out every
 * A5 PDF image synchronously on first pass without 0x0 collapse or overflow spill.
 */
function fitMmBox(
  width: number,
  height: number,
  maxWmm: number,
  maxHmm: number,
): { wMm: number; hMm: number } {
  const ratio = clampZinePlateAspect(width, height);
  let wMm = maxWmm;
  let hMm = wMm / ratio;
  if (hMm > maxHmm) {
    hMm = maxHmm;
    wMm = hMm * ratio;
  }
  return {
    wMm: Number(Math.max(20, wMm).toFixed(1)),
    hMm: Number(Math.max(20, hMm).toFixed(1)),
  };
}

/**
 * Classifies an image into one of 3 A5 archival layout templates based on aspect ratio.
 */
export function classifyA5PlateTemplate(width: number, height: number): ZineA5PlateTemplate {
  const safeW = Math.max(1, Number.isFinite(width) ? width : 1);
  const safeH = Math.max(1, Number.isFinite(height) ? height : 1);
  const ratio = safeW / safeH;
  if (ratio >= 1.18) return 'landscape-plate';
  if (ratio <= 0.85) return 'portrait-plate';
  return 'square-plate';
}

export function clampZinePlateAspect(width: number, height: number): number {
  const safeW = Math.max(1, Number.isFinite(width) ? width : 1);
  const safeH = Math.max(1, Number.isFinite(height) ? height : 1);
  return Math.max(ZINE_SAFE_MIN_ASPECT, Math.min(ZINE_SAFE_MAX_ASPECT, safeW / safeH));
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Builds deterministic layout plan for the Long-Scroll Proof Sheet PNG (max 12 plates).
 */
export function buildLongScrollProofPlan(
  plates: readonly ZineExportablePlate[],
  options: { canvasWidth?: number; isGlobalScope?: boolean } = {},
): LongScrollProofPlan {
  const canvasWidth = Math.max(320, options.canvasWidth ?? 900);
  const sidePad = Math.round(canvasWidth * 0.085);
  const innerWidth = canvasWidth - sidePad * 2;
  const headerHeight = Math.round(canvasWidth * 0.44);
  const footerHeight = Math.round(canvasWidth * 0.24);
  const plateGap = Math.round(canvasWidth * 0.065);
  const dividerExtra = Math.round(canvasWidth * 0.09);

  const limited = plates.slice(0, ZINE_LONG_SCROLL_MAX_PAGES);
  const truncatedCount = Math.max(0, plates.length - limited.length);

  let cursorY = headerHeight;
  let lastIpId: number | undefined;
  const slots: LongScrollProofSlot[] = limited.map((plate, idx) => {
    const template = classifyA5PlateTemplate(plate.width, plate.height);
    const clampedRatio = clampZinePlateAspect(plate.width, plate.height);

    let frameWidth = innerWidth;
    if (template === 'portrait-plate') {
      frameWidth = Math.round(innerWidth * 0.84);
    } else if (template === 'square-plate') {
      frameWidth = Math.round(innerWidth * 0.90);
    }
    const rawH = Math.round(frameWidth / clampedRatio);
    const frameHeight = Math.max(
      Math.round(canvasWidth * 0.34),
      Math.min(Math.round(canvasWidth * 1.24), rawH),
    );

    let ipDividerTitle: string | null = null;
    if (options.isGlobalScope && plate.ipId != null && plate.ipId !== lastIpId) {
      lastIpId = plate.ipId;
      ipDividerTitle = plate.ipName?.trim() || `ARCHIVE #${plate.ipId}`;
      cursorY += dividerExtra;
    }

    const caption = plate.note?.trim() ? plate.note.trim().slice(0, 72) : null;
    cursorY += frameHeight + plateGap + (caption ? 38 : 22);

    return {
      id: plate.id,
      uri: plate.uri,
      template,
      frameWidth,
      frameHeight,
      plateNumber: `PL.${String(idx + 1).padStart(2, '0')}`,
      caption,
      ipDividerTitle,
    };
  });

  return {
    canvasWidth,
    totalHeight: Math.max(headerHeight + footerHeight + 120, cursorY + footerHeight),
    headerHeight,
    footerHeight,
    slots,
    truncatedCount,
  };
}

/**
 * Generates rock-solid A5 (148mm × 210mm) archival Monograph HTML for Android/iOS `expo-print`:
 * - Uses classic block + table print layout (ZERO `display: flex` + `overflow: hidden` collapse
 *   bugs in Android Chromium WebView PrintDocumentAdapter!).
 * - Zero remote/heavy Base64 font stalls; synchronous system editorial serif + mono stack.
 * - 3 adaptive image bounding templates (`portrait-plate` / `landscape-plate` / `square-plate`).
 * - Automatic minimal IP Chapter Divider Pages in All-IP Global Zine mode.
 */
export function buildZineA5PdfHtml(input: ZineA5PdfBuildInput): string {
  const dateStamp =
    input.dateStamp ??
    (() => {
      const d = new Date();
      return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
    })();

  const swatches = (
    input.swatches.length > 0
      ? input.swatches
      : ['#5E6572', '#8B7D6B', '#6A7B76', '#9B8977', '#4B5058']
  ).slice(0, 5);
  const coverPlate = input.plates[0] ?? null;

  const swatchBarHtml = swatches
    .map((hex) => `<span class="dna-chip" style="background-color:${escapeHtml(hex)};"></span>`)
    .join('');

  let lastIpKey: string | null = null;
  let chapterIndex = 0;
  const pagesHtml: string[] = [];

  // 1. Cover Page
  const coverBox = coverPlate ? fitMmBox(coverPlate.width, coverPlate.height, 114, 110) : null;
  pagesHtml.push(`
    <div class="page">
      <div class="eyebrow">${input.isGlobalScope ? 'PIXORY · ALL ARCHIVES MONOGRAPH' : 'PIXORY · ARCHIVAL MONOGRAPH'}</div>
      <table class="stage-table cover-stage"><tr><td class="stage-cell">
        ${
          coverPlate && coverBox
            ? `<img class="cover-img" src="${escapeHtml(coverPlate.dataUri)}" style="width:${coverBox.wMm}mm;height:${coverBox.hMm}mm;" alt="" />`
            : `<div class="cover-empty">EMPTY EDITION</div>`
        }
      </td></tr></table>
      <div class="cover-meta">
        <div class="cover-title">${escapeHtml(input.title)}</div>
        ${input.dedication ? `<div class="cover-dedication">${escapeHtml(input.dedication)}</div>` : ''}
        <table class="meta-bar"><tr>
          <td class="mono-meta">${String(input.plates.length).padStart(2, '0')} PLATES · ${escapeHtml(dateStamp)}</td>
          <td class="meta-right">${swatchBarHtml}</td>
        </tr></table>
      </div>
    </div>
  `);

  // 2. Plate Pages (+ All-IP Chapter Dividers when isGlobalScope)
  input.plates.forEach((plate, idx) => {
    if (input.isGlobalScope) {
      const ipKey = plate.ipId != null ? String(plate.ipId) : (plate.ipName ?? 'archive');
      if (ipKey !== lastIpKey) {
        lastIpKey = ipKey;
        chapterIndex += 1;
        const chapterTitle = plate.ipName?.trim() || `ARCHIVE ${String(chapterIndex).padStart(2, '0')}`;
        pagesHtml.push(`
          <div class="page divider-page">
            <div class="divider-box">
              <div class="mono-meta">CHAPTER · ${String(chapterIndex).padStart(2, '0')}</div>
              <div class="divider-rule"></div>
              <div class="divider-title">${escapeHtml(chapterTitle)}</div>
            </div>
          </div>
        `);
      }
    }

    const template = classifyA5PlateTemplate(plate.width, plate.height);
    const bounds =
      template === 'portrait-plate'
        ? { maxW: 102, maxH: 132 }
        : template === 'landscape-plate'
          ? { maxW: 120, maxH: 94 }
          : { maxW: 108, maxH: 108 };
    const plateBox = fitMmBox(plate.width, plate.height, bounds.maxW, bounds.maxH);
    const caption = plate.note?.trim() ? escapeHtml(plate.note.trim().slice(0, 96)) : '';
    const plateCode = `PLATE ${String(idx + 1).padStart(2, '0')}`;

    pagesHtml.push(`
      <div class="page plate-page ${template}">
        <table class="plate-header"><tr>
          <td class="mono-meta">${plateCode}</td>
          <td class="mono-meta meta-right">${escapeHtml(input.title)}</td>
        </tr></table>
        <table class="stage-table plate-stage ${template}-stage"><tr><td class="stage-cell">
          <img class="plate-img ${template}-img" src="${escapeHtml(plate.dataUri)}" style="width:${plateBox.wMm}mm;height:${plateBox.hMm}mm;" alt="" />
        </td></tr></table>
        <table class="plate-footer"><tr>
          <td class="plate-caption">${caption}</td>
          <td class="mono-meta meta-right">${String(idx + 1).padStart(2, '0')} / ${String(input.plates.length).padStart(2, '0')}</td>
        </tr></table>
      </div>
    `);
  });

  // 3. Colophon Page
  pagesHtml.push(`
    <div class="page colophon-page">
      <div class="colophon-box">
        <div class="mono-meta">COLOPHON</div>
        <div class="colophon-title">${escapeHtml(input.title)}</div>
        ${input.dedication ? `<div class="colophon-note">${escapeHtml(input.dedication)}</div>` : ''}
        <div class="colophon-dna">${swatchBarHtml}</div>
        <div class="mono-meta colophon-meta">
          EDITION PRINTED VIA PIXORY ARCHIVE · A5 (148×210MM)<br/>
          ${String(input.plates.length).padStart(2, '0')} PLATES · ${escapeHtml(dateStamp)}
        </div>
      </div>
    </div>
  `);

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<style>
  ${input.fontFaceCss ?? ''}
  @page {
    size: 148mm 210mm;
    margin: 0;
  }
  * {
    box-sizing: border-box;
  }
  html, body {
    margin: 0;
    padding: 0;
    background-color: ${escapeHtml(input.paperHex)};
    color: ${escapeHtml(input.inkPrimary)};
    font-family: 'Noto Serif CJK SC', 'Source Han Serif CN', 'Songti SC', 'STSong', Georgia, 'Noto Sans CJK SC', serif;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .page {
    width: 148mm;
    height: 196mm;
    padding: 10mm 11mm;
    background-color: ${escapeHtml(input.paperHex)};
    page-break-after: always;
    break-after: page;
    page-break-inside: avoid;
    break-inside: avoid;
  }
  .page:last-child {
    page-break-after: auto;
    break-after: auto;
  }
  .eyebrow, .mono-meta {
    font-family: 'Roboto Mono', 'SFMono-Regular', Consolas, ui-monospace, monospace;
    font-size: 8pt;
    letter-spacing: 0.09em;
    color: ${escapeHtml(input.inkSecondary)};
  }
  .meta-bar, .plate-header, .plate-footer, .stage-table {
    width: 100%;
    border-collapse: collapse;
  }
  .stage-cell {
    text-align: center;
    vertical-align: middle;
  }
  .meta-right {
    text-align: right;
    white-space: nowrap;
  }
  .dna-chip {
    display: inline-block;
    width: 6mm;
    height: 2.4mm;
    margin-left: 1.5mm;
    border-radius: 0.6mm;
    border: 0.2mm solid ${escapeHtml(input.hairline)};
    vertical-align: middle;
  }
  .cover-stage {
    height: 114mm;
    margin: 5mm 0;
  }
  .cover-img, .plate-img {
    display: inline-block;
    object-fit: cover;
  }
  .cover-empty {
    display: inline-block;
    padding: 18mm 20mm;
    border: 0.3mm solid ${escapeHtml(input.hairline)};
    color: ${escapeHtml(input.inkSecondary)};
  }
  .cover-meta {
    padding-top: 3.5mm;
    border-top: 0.25mm solid ${escapeHtml(input.hairline)};
  }
  .cover-title {
    font-size: 17pt;
    font-weight: 600;
    letter-spacing: 0.05em;
    line-height: 1.3;
    margin-bottom: 2.5mm;
  }
  .cover-dedication {
    font-size: 9pt;
    line-height: 1.45;
    color: ${escapeHtml(input.inkSecondary)};
    margin-bottom: 3.5mm;
  }
  .divider-page {
    padding-top: 74mm;
    text-align: center;
  }
  .divider-box {
    width: 100mm;
    margin: 0 auto;
  }
  .divider-rule {
    width: 18mm;
    height: 0.3mm;
    background-color: ${escapeHtml(input.hairline)};
    margin: 5mm auto 6mm;
  }
  .divider-title {
    font-size: 16pt;
    font-weight: 600;
    letter-spacing: 0.08em;
    line-height: 1.4;
  }
  .plate-header {
    border-bottom: 0.2mm solid ${escapeHtml(input.hairline)};
  }
  .plate-header td {
    padding-bottom: 2mm;
  }
  .plate-stage {
    height: 136mm;
    margin: 3.5mm 0;
  }
  .plate-footer {
    border-top: 0.2mm solid ${escapeHtml(input.hairline)};
  }
  .plate-footer td {
    padding-top: 2.5mm;
    vertical-align: top;
  }
  .plate-caption {
    font-size: 8.5pt;
    line-height: 1.42;
    color: ${escapeHtml(input.inkSecondary)};
    padding-right: 6mm;
  }
  .colophon-page {
    padding-top: 108mm;
  }
  .colophon-box {
    border-top: 0.3mm solid ${escapeHtml(input.hairline)};
    padding-top: 7mm;
  }
  .colophon-title {
    font-size: 13pt;
    font-weight: 600;
    margin-top: 3mm;
  }
  .colophon-note {
    font-size: 9pt;
    line-height: 1.6;
    color: ${escapeHtml(input.inkSecondary)};
    margin-top: 2.5mm;
  }
  .colophon-dna {
    margin: 5mm 0;
  }
  .colophon-meta {
    line-height: 1.7;
  }
</style>
</head>
<body>
${pagesHtml.join('\n')}
</body>
</html>`;
}

/**
 * Runs async tasks with strict bounded concurrency (e.g. 2) so Android bitmap decoding
 * never saturates RAM during PDF preparation.
 */
export async function runWithBoundedConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const limit = Math.max(1, Math.trunc(Number.isFinite(concurrency) ? concurrency : 1));
  const results = new Array<R>(items.length);
  let cursor = 0;
  let firstError: unknown = null;
  let hasError = false;

  async function nextWorker(): Promise<void> {
    while (!hasError && cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      try {
        results[idx] = await worker(items[idx], idx);
      } catch (err) {
        if (!hasError) {
          hasError = true;
          firstError = err;
        }
        return;
      }
    }
  }

  const runners = Array.from({ length: Math.min(limit, items.length) }, () => nextWorker());
  // Wait for every active worker to settle so callers can clean temp files without post-cleanup leaks.
  await Promise.allSettled(runners);
  if (hasError) {
    throw firstError;
  }
  return results;
}

/**
 * Generates an A5 archival PDF via `expo-print` with Android WebView IPC memory budgeting,
 * block/table print CSS (immune to Android Flexbox print blanking), and strict `try / finally`
 * cleanup of all temporary scratch files.
 */
export async function exportZineEditionToA5Pdf(params: {
  title: string;
  dedication?: string | null;
  isGlobalScope: boolean;
  paperHex: string;
  inkPrimary: string;
  inkSecondary: string;
  hairline: string;
  swatches: readonly string[];
  plates: readonly ZineExportablePlate[];
  onProgress?: (completed: number, total: number) => void;
}): Promise<{ fileUri: string; plateCount: number }> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let printModule: any = null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    printModule = require('expo-print');
  } catch {
    printModule = null;
  }
  if (!printModule || typeof printModule.printToFileAsync !== 'function') {
    throw new Error('当前客户端未打包原生 PDF 引擎（expo-print），请改用「长卷样张 PNG」导出。');
  }

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const FileSystem = require('expo-file-system/legacy') as typeof import('expo-file-system/legacy');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ImageManipulator = require('expo-image-manipulator') as typeof import('expo-image-manipulator');

  const capped = params.plates.slice(0, ZINE_A5_PDF_MAX_PLATES);
  if (capped.length === 0) {
    throw new Error('当前画册没有可导出的静态图片。');
  }

  const { maxEdgePx, quality } = resolvePdfImageCompressionBudget(capped.length);
  const tempUrisToClean: string[] = [];
  let completedCount = 0;

  try {
    const encodedPlates = await runWithBoundedConcurrency(capped, 2, async (plate) => {
      const hasDims = plate.width > 0 && plate.height > 0;
      const resizeAction =
        !hasDims || plate.width >= plate.height
          ? { resize: { width: hasDims ? Math.min(maxEdgePx, plate.width) : maxEdgePx } }
          : { resize: { height: Math.min(maxEdgePx, plate.height) } };

      let manipulated = await ImageManipulator.manipulateAsync(plate.uri, [resizeAction], {
        compress: quality,
        format: ImageManipulator.SaveFormat.JPEG,
        base64: true,
      });
      if (manipulated.uri) {
        tempUrisToClean.push(manipulated.uri);
      }
      if (
        manipulated.width > 0 &&
        manipulated.height > 0 &&
        Math.max(manipulated.width, manipulated.height) > maxEdgePx * 1.05
      ) {
        const fixAction =
          manipulated.width >= manipulated.height
            ? { resize: { width: maxEdgePx } }
            : { resize: { height: maxEdgePx } };
        manipulated = await ImageManipulator.manipulateAsync(manipulated.uri, [fixAction], {
          compress: quality,
          format: ImageManipulator.SaveFormat.JPEG,
          base64: true,
        });
        if (manipulated.uri) {
          tempUrisToClean.push(manipulated.uri);
        }
      }
      const b64 =
        manipulated.base64 ??
        (await FileSystem.readAsStringAsync(manipulated.uri, {
          encoding: FileSystem.EncodingType.Base64,
        }));
      completedCount += 1;
      params.onProgress?.(completedCount, capped.length);
      return {
        ...plate,
        width: manipulated.width > 0 ? manipulated.width : plate.width,
        height: manipulated.height > 0 ? manipulated.height : plate.height,
        dataUri: `data:image/jpeg;base64,${b64}`,
      };
    });

    const html = buildZineA5PdfHtml({
      title: params.title,
      dedication: params.dedication,
      isGlobalScope: params.isGlobalScope,
      paperHex: params.paperHex,
      inkPrimary: params.inkPrimary,
      inkSecondary: params.inkSecondary,
      hairline: params.hairline,
      swatches: params.swatches,
      plates: encodedPlates,
    });

    // Match exact A5 PrintAttributes (148mm × 210mm = 420pt × 595pt at 72dpi in PrintPDFRenderTask.kt)
    const printResult = (await printModule.printToFileAsync({
      html,
      width: 420,
      height: 595,
    })) as { uri: string };

    if (!printResult?.uri) {
      throw new Error('生成 A5 PDF 失败。');
    }

    const safeTitle =
      params.title.replace(/[\\/:*?"<>|\r\n\t#?%;\u0000-\u001f]/g, '_').slice(0, 36) || 'Pixory_Zine';
    const exportDir = `${FileSystem.cacheDirectory ?? FileSystem.documentDirectory ?? ''}pixory_zine_exports/`;
    await FileSystem.makeDirectoryAsync(exportDir, { intermediates: true }).catch(() => undefined);
    try {
      const existing = await FileSystem.readDirectoryAsync(exportDir);
      await Promise.all(
        existing
          .filter((name) => name.toLowerCase().endsWith('.pdf'))
          .map((name) =>
            FileSystem.deleteAsync(`${exportDir}${name}`, { idempotent: true }).catch(() => undefined),
          ),
      );
    } catch {
      // Non-fatal prune failure
    }

    const finalPdfUri = `${exportDir}${safeTitle}_A5_${Date.now()}.pdf`;
    await FileSystem.copyAsync({ from: printResult.uri, to: finalPdfUri });
    tempUrisToClean.push(printResult.uri);

    const fileInfo = await FileSystem.getInfoAsync(finalPdfUri);
    if (!fileInfo.exists || (typeof fileInfo.size === 'number' && fileInfo.size < 1024)) {
      throw new Error('PDF 渲染为空文件，请尝试减少页数或使用「长卷样张 PNG」导出。');
    }

    return {
      fileUri: finalPdfUri,
      plateCount: capped.length,
    };
  } finally {
    await Promise.all(
      tempUrisToClean.map((uri) =>
        FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined),
      ),
    );
  }
}

const BOOK_DEDICATED_SPECIAL_TEMPLATES = new Set([
  'chapter-opener',
  'colophon-end',
  'colophon-cover',
  'cover-centered',
  'contact-sheet',
  'detail-study',
  'full-bleed-edge',
]);

function fitMmBoxExact(
  width: number,
  height: number,
  maxWmm: number,
  maxHmm: number,
): { wMm: number; hMm: number } {
  const safeW = Math.max(1, Number.isFinite(width) && width > 0 ? width : 1000);
  const safeH = Math.max(1, Number.isFinite(height) && height > 0 ? height : 1000);
  const ratio = Math.max(0.08, Math.min(12, safeW / safeH));
  let wMm = maxWmm;
  let hMm = wMm / ratio;
  if (hMm > maxHmm) {
    hMm = maxHmm;
    wMm = hMm * ratio;
  }
  return {
    wMm: Number(Math.max(4, wMm).toFixed(2)),
    hMm: Number(Math.max(4, hMm).toFixed(2)),
  };
}

function resolveBookPdfTitleFont(text: string): string {
  return isPureLatinLayoutText(text)
    ? "Georgia, 'Times New Roman', serif"
    : "'Noto Sans CJK SC', 'PingFang SC', 'Roboto', 'Helvetica Neue', sans-serif";
}

function hasResolvableImageUri(img: ZineImageAsset): boolean {
  return Boolean(img.originalFileUri || img.coverThumbnailFileUri || img.thumbnailFileUri);
}

function countBookPageSlots(page: ZinePage): number {
  const validImages = page.images.filter(hasResolvableImageUri);
  if (page.template === 'colophon-end') return 0;
  if (page.template === 'chapter-opener') return Math.min(4, validImages.length);
  if (page.template === 'contact-sheet') return Math.min(6, validImages.length);
  if (page.template === 'detail-study') return validImages.length > 0 ? 2 : 0;
  if (
    page.template === 'colophon-cover' ||
    page.template === 'cover-centered' ||
    page.template === 'full-bleed-edge'
  ) {
    return validImages.length > 0 ? 1 : 0;
  }
  if (validImages.length >= 4) return Math.min(6, validImages.length);
  return Math.min(3, validImages.length);
}

/**
 * Computes memory-safe Long-Scroll PNG geometry for page-faithful Zine book export
 * (capped at 12 pages; scales width cleanly so Android Canvas total height stays safely
 * below 14,000px to prevent Bitmap OOM while maximizing sharpness).
 */
export function buildLongScrollBookPlan(
  allPages: readonly ZinePage[],
  options: { maxPages?: number; canvasWidthOverride?: number } = {},
): LongScrollBookPlan {
  const rawMax =
    options.maxPages !== undefined && Number.isFinite(options.maxPages)
      ? options.maxPages
      : ZINE_LONG_SCROLL_MAX_PAGES;
  const cap = Math.max(1, Math.floor(rawMax));
  const included = allPages.slice(0, cap);
  const truncatedPageCount = Math.max(0, allPages.length - included.length);
  const canvasWidth =
    options.canvasWidthOverride != null && Number.isFinite(options.canvasWidthOverride)
      ? Math.max(240, Math.round(options.canvasWidthOverride))
      : included.length <= 6
        ? 1080
        : included.length <= 9
          ? 920
          : 800;
  const pageHeight = Math.round(canvasWidth * (210 / 148));
  const pageGap = Math.max(6, Math.round(canvasWidth * 0.018));
  const totalHeight =
    included.length * pageHeight + Math.max(0, included.length - 1) * pageGap;
  let expectedImageSlots = 0;
  for (const pg of included) {
    expectedImageSlots += countBookPageSlots(pg);
  }
  return {
    canvasWidth,
    pageHeight,
    pageGap,
    totalHeight,
    pages: [...included],
    truncatedPageCount,
    expectedImageSlots,
  };
}

/**
 * Splits any book into Android-OOM-safe Long-Scroll PNG segments (max 12 pages per PNG)
 * so books longer than 12 pages can be exported cleanly without losing later pages.
 */
export function buildLongScrollSegmentPlans(
  allPages: readonly ZinePage[],
  segmentSize = ZINE_LONG_SCROLL_MAX_PAGES,
): LongScrollSegmentPlan[] {
  const rawSize = Number.isFinite(segmentSize) ? Math.floor(segmentSize) : ZINE_LONG_SCROLL_MAX_PAGES;
  const safeSize = Math.max(1, Math.min(ZINE_LONG_SCROLL_MAX_PAGES, rawSize));
  const out: LongScrollSegmentPlan[] = [];
  for (let start = 0; start < allPages.length; start += safeSize) {
    const slice = allPages.slice(start, start + safeSize);
    const startPage = start + 1;
    const endPage = start + slice.length;
    out.push({
      index: out.length,
      startPage,
      endPage,
      label: `${String(startPage).padStart(2, '0')}–${String(endPage).padStart(2, '0')}`,
      plan: buildLongScrollBookPlan(slice, { maxPages: safeSize }),
    });
  }
  return out;
}

/**
 * Renders a sunk postcard paper-craft border (`postage-stamp`, `film-strip-35mm`, `airmail-editorial`, etc.)
 * as pure inline SVG overlay inside an A5 PDF page (zero `display:flex`, zero `<ClipPath>`).
 */
function buildCraftBorderSvgOverlayHtml(
  borderId: PostcardCraftBorderId | null | undefined,
  pageWmm: number,
  pageHmm: number,
  theme: ZineA5PageThemeTokens,
  seed: number,
  paletteHexes: readonly string[],
  frameCodeLabel: string,
): { svgHtml: string; insetScale: number } {
  if (!borderId) {
    return { svgHtml: '', insetScale: 1 };
  }
  const plugin = getCraftPluginById(borderId);
  if (!plugin) {
    return { svgHtml: '', insetScale: 1 };
  }
  const VW = 370;
  const VH = 523;
  const geom = plugin.resolveBorderGeometry({
    width: VW,
    height: VH,
    aspect: '3:4',
    isDarkPaper: theme.isDark,
    borderInkColor: theme.hairline,
    mutedInkColor: theme.inkMuted,
    seed,
    paletteHexes,
    frameCodeLabel,
  });

  const parts: string[] = [];
  if (geom.outerClipPathD) {
    const matFill = theme.isDark ? '#0B0C0F' : '#EAE5DB';
    if (geom.borderId === 'film-strip-35mm') {
      parts.push(
        `<path d="${geom.outerClipPathD}" fill="none" stroke="${escapeHtml(theme.hairline)}" stroke-width="1.2" />`,
      );
    } else {
      parts.push(
        `<path d="M0 0 H${VW} V${VH} H0 Z ${geom.outerClipPathD}" fill="${matFill}" fill-rule="evenodd" />`,
      );
    }
  }
  if (geom.outlineStrokePathD && geom.borderId !== 'film-strip-35mm') {
    parts.push(
      `<path d="${geom.outlineStrokePathD}" fill="none" stroke="${escapeHtml(theme.hairline)}" stroke-width="1.2" />`,
    );
  }
  for (const layer of geom.decorLayers) {
    const op = layer.opacity != null ? ` opacity="${layer.opacity}"` : '';
    if (layer.kind === 'path' && layer.d) {
      const fill = layer.fill ? escapeHtml(layer.fill) : 'none';
      const stroke = layer.stroke ? ` stroke="${escapeHtml(layer.stroke)}" stroke-width="${layer.strokeWidth ?? 1}"` : '';
      parts.push(`<path d="${layer.d}" fill="${fill}"${stroke}${op} />`);
    } else if (layer.kind === 'line') {
      const dash = layer.strokeDasharray?.length ? ` stroke-dasharray="${layer.strokeDasharray.join(' ')}"` : '';
      parts.push(
        `<line x1="${layer.x1 ?? 0}" y1="${layer.y1 ?? 0}" x2="${layer.x2 ?? 0}" y2="${layer.y2 ?? 0}" stroke="${escapeHtml(layer.stroke ?? theme.hairline)}" stroke-width="${layer.strokeWidth ?? 1}"${dash}${op} />`,
      );
    } else if (layer.kind === 'rect') {
      const fill = layer.fill ? escapeHtml(layer.fill) : 'none';
      const stroke = layer.stroke ? ` stroke="${escapeHtml(layer.stroke)}" stroke-width="${layer.strokeWidth ?? 1}"` : '';
      parts.push(
        `<rect x="${layer.x ?? 0}" y="${layer.y ?? 0}" width="${layer.w ?? 0}" height="${layer.h ?? 0}" rx="${layer.rx ?? 0}" fill="${fill}"${stroke}${op} />`,
      );
    } else if (layer.kind === 'text' && layer.text) {
      const anchor = layer.align === 'center' ? 'middle' : layer.align === 'right' ? 'end' : 'start';
      parts.push(
        `<text x="${layer.x ?? 0}" y="${(layer.y ?? 0) + (layer.fontSize ?? 10)}" font-family="Roboto Mono, Consolas, monospace" font-size="${layer.fontSize ?? 10}" fill="${escapeHtml(layer.fill ?? theme.inkMuted)}" text-anchor="${anchor}"${op}>${escapeHtml(layer.text)}</text>`,
      );
    }
  }

  const svgHtml = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${VW} ${VH}" style="position:absolute;left:0;top:0;width:${pageWmm}mm;height:${pageHmm}mm;pointer-events:none;">${parts.join('')}</svg>`;
  const insetScale =
    borderId === 'film-strip-35mm'
      ? 0.80
      : (() => {
          const insets = geom.contentSafeInsets;
          const maxFracX = Math.max(insets.left ?? 0, insets.right ?? 0) / VW;
          const maxFracY = Math.max(insets.top ?? 0, insets.bottom ?? 0) / VH;
          const worst = Math.max(maxFracX, maxFracY);
          return Number.isFinite(worst) && worst > 0 && worst < 0.35
            ? Number(Math.max(0.76, Math.min(0.92, 1 - worst * 2.05)).toFixed(3))
            : 0.90;
        })();
  return { svgHtml, insetScale };
}

function buildMountWrapperCss(
  mount: string,
  isDark: boolean,
  isGroupPlate: boolean,
): { boxCss: string; innerInsetMm: number; cornersHtml: string } {
  if (mount === 'none' || isGroupPlate) {
    return { boxCss: '', innerInsetMm: 0, cornersHtml: '' };
  }
  if (mount === 'gallery-float') {
    const shadow = isDark
      ? 'box-shadow:0 1.6mm 3.6mm rgba(0,0,0,0.52),0 0.4mm 1mm rgba(0,0,0,0.34);'
      : 'box-shadow:0 1.4mm 3.2mm rgba(20,18,15,0.22),0 0.35mm 0.9mm rgba(20,18,15,0.12);';
    return { boxCss: shadow, innerInsetMm: 0, cornersHtml: '' };
  }
  if (mount === 'passe-partout') {
    const bg = isDark ? '#1D1E22' : '#FAF8F3';
    const bdr = isDark ? 'rgba(255,255,255,0.16)' : 'rgba(23,22,20,0.16)';
    return {
      boxCss: `background-color:${bg};border:0.25mm solid ${bdr};box-shadow:0 1.1mm 2.6mm rgba(0,0,0,${isDark ? '0.42' : '0.14'});`,
      innerInsetMm: 2.2,
      cornersHtml: '',
    };
  }
  if (mount === 'plate-mark') {
    const topLeft = isDark ? 'rgba(0,0,0,0.55)' : 'rgba(23,22,20,0.22)';
    const botRight = isDark ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.85)';
    return {
      boxCss: `border-top:0.28mm solid ${topLeft};border-left:0.28mm solid ${topLeft};border-right:0.28mm solid ${botRight};border-bottom:0.28mm solid ${botRight};`,
      innerInsetMm: 1.6,
      cornersHtml: '',
    };
  }
  if (mount === 'archival-corners') {
    const fill = isDark ? 'rgba(238,236,230,0.82)' : 'rgba(24,22,20,0.78)';
    const sz = '4.2mm';
    const cornersHtml =
      `<div style="position:absolute;left:0;top:0;width:0;height:0;border-top:${sz} solid ${fill};border-right:${sz} solid transparent;"></div>` +
      `<div style="position:absolute;right:0;top:0;width:0;height:0;border-top:${sz} solid ${fill};border-left:${sz} solid transparent;"></div>` +
      `<div style="position:absolute;left:0;bottom:0;width:0;height:0;border-bottom:${sz} solid ${fill};border-right:${sz} solid transparent;"></div>` +
      `<div style="position:absolute;right:0;bottom:0;width:0;height:0;border-bottom:${sz} solid ${fill};border-left:${sz} solid transparent;"></div>`;
    return { boxCss: '', innerInsetMm: 0, cornersHtml };
  }
  return { boxCss: '', innerInsetMm: 0, cornersHtml: '' };
}

function buildPaperTextureOverlayHtml(texture: string, isDark: boolean): string {
  if (!texture || texture === 'none') return '';
  const stroke = isDark ? 'rgba(255,255,255,0.035)' : 'rgba(24,21,18,0.032)';
  const pattern =
    texture === 'unryu-washi'
      ? `repeating-linear-gradient(127deg, transparent 0, transparent 7mm, ${stroke} 7mm, ${stroke} 7.22mm), repeating-linear-gradient(38deg, transparent 0, transparent 11mm, ${stroke} 11mm, ${stroke} 11.18mm)`
      : `radial-gradient(${stroke} 0.3mm, transparent 0.35mm)`;
  const bgSize = texture === 'unryu-washi' ? 'auto' : '2.6mm 2.6mm';
  return `<div style="position:absolute;left:0;top:0;width:148mm;height:209.2mm;pointer-events:none;background-image:${pattern};background-size:${bgSize};"></div>`;
}

/**
 * Generates page-faithful A5 (148mm × 210mm) HTML for Android/iOS `expo-print` matching
 * the exact Zine Reader layouts, per-page chromatic paper finishes, multi-image BSP spreads,
 * refreshed styles, craft mounts, and edited titles/notes.
 * Strictly ZERO `display: flex` (uses absolute mm coordinates & classic tables) to prevent
 * Android Chromium PrintDocumentAdapter blank-page collapse bugs.
 * Page height is locked to `209.2mm` inside `420×596pt` (`148.17×210.26mm`) so Chromium
 * never overflows by 0.1mm onto extra blank spillover pages.
 */
export function buildZineBookA5PdfHtml(input: ZineBookA5PdfInput): string {
  const craftConfig = input.craftConfig ?? DEFAULT_ZINE_PHYSICAL_CRAFT;
  const spreadMode: ZineBookPdfSpreadMode = input.pageSpreadMode ?? 'a5-single';
  const showFooterMeta = input.showFooterMeta !== false;
  const showSwatches = input.showSwatches !== false;
  const dateStamp =
    input.dateStamp ??
    (() => {
      const d = new Date();
      return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
    })();

  const PAGE_W_MM = 148;
  const PAGE_H_MM = 209.2;
  const VIRTUAL_W = 370;
  const VIRTUAL_H = 523;
  const toMmX = (px: number) => Number(((px * PAGE_W_MM) / VIRTUAL_W).toFixed(2));
  const toMmY = (px: number) => Number(((px * PAGE_H_MM) / VIRTUAL_H).toFixed(2));
  // Exact A5 physical scale: 148mm = 419.53pt -> 419.53 / 370 = 1.134pt/px (use 1.12 to guard tight boxes)
  const toPt = (px: number) => Number((px * 1.12).toFixed(1));

  const pagesHtml: string[] = [];
  const pageEntriesMeta: Array<{ template: string; bg: string; innerHtml: string }> = [];

  for (const entry of input.pages) {
    const { page, theme } = entry;
    const resolveImageDims = (img: ZineImageAsset): { width: number; height: number } => {
      const resolved = input.imageDimensionsById?.[String(img.id)];
      if (resolved && resolved.width > 0 && resolved.height > 0) {
        return resolved;
      }
      return {
        width: img.width && img.width > 0 ? img.width : 1000,
        height: img.height && img.height > 0 ? img.height : 1000,
      };
    };
    const normalizedImages = page.images.map((img) => {
      const dims = resolveImageDims(img);
      return dims.width === img.width && dims.height === img.height
        ? img
        : { ...img, width: dims.width, height: dims.height };
    });
    const normalizedPage: ZinePage =
      normalizedImages.some((img, i) => img !== page.images[i])
        ? { ...page, images: normalizedImages }
        : page;
    const primary = normalizedPage.images[0];
    const effectiveTexture = resolveEffectivePaperTexture({
      override: craftConfig.paperTexture,
      editionTexture: normalizedPage.composition?.paperTexture ?? 'none',
      isDarkPaper: theme.isDark,
      paperFinish: theme.id as never,
    });
    const craftCaps = resolveLayoutCraftCapabilities(craftConfig.frameMount, {
      template: normalizedPage.template,
      imageCount: normalizedPage.images.length,
    });
    const activeMount = craftCaps.activeMount;
    const isGroupPlate = craftCaps.activeMountMode === 'group-plate';
    const finishSpec = resolveFinishCraftVisualSpec(craftConfig.finishCraft, theme.isDark);
    const mountInfo = buildMountWrapperCss(activeMount, theme.isDark, isGroupPlate);
    const textureOverlay = buildPaperTextureOverlayHtml(effectiveTexture, theme.isDark);
    const isSpecial = BOOK_DEDICATED_SPECIAL_TEMPLATES.has(normalizedPage.template);

    const resolveDataUri = (img?: ZineImageAsset | null): string =>
      img ? (input.dataUriByImageId[String(img.id)] ?? '') : '';

    const renderImgSlotHtml = (
      img: ZineImageAsset,
      xMm: number,
      yMm: number,
      wMm: number,
      hMm: number,
      fit: 'contain' | 'cover',
    ): string => {
      const dataUri = resolveDataUri(img);
      if (!dataUri) return '';
      const dims = resolveImageDims(img);
      const inset = mountInfo.innerInsetMm;
      const inW = Math.max(6, Number((wMm - inset * 2).toFixed(2)));
      const inH = Math.max(6, Number((hMm - inset * 2).toFixed(2)));
      const fitBoxInner =
        fit === 'contain'
          ? fitMmBoxExact(dims.width, dims.height, inW, inH)
          : { wMm: inW, hMm: inH };
      const imgLeft = Number(((inW - fitBoxInner.wMm) * 0.5).toFixed(2));
      const imgTop = Number(((inH - fitBoxInner.hMm) * 0.5).toFixed(2));
      // For `contain`, omit intermediate overflow:hidden + object-fit so Chromium SkPDF
      // embeds raw full-resolution JPEG bytes directly without 72-DPI software rasterization.
      const imgBody =
        fit === 'contain'
          ? `<img src="${escapeHtml(dataUri)}" style="position:absolute;left:${Number((inset + imgLeft).toFixed(2))}mm;top:${Number((inset + imgTop).toFixed(2))}mm;width:${fitBoxInner.wMm}mm;height:${fitBoxInner.hMm}mm;display:block;" alt="" />`
          : `<div style="position:absolute;left:${inset}mm;top:${inset}mm;width:${inW}mm;height:${inH}mm;overflow:hidden;"><img src="${escapeHtml(dataUri)}" style="width:${inW}mm;height:${inH}mm;object-fit:cover;display:block;" alt="" /></div>`;
      return `<div style="position:absolute;left:${xMm}mm;top:${yMm}mm;width:${wMm}mm;height:${hMm}mm;${mountInfo.boxCss}">${imgBody}${mountInfo.cornersHtml}</div>`;
    };

    const borderOverlay = buildCraftBorderSvgOverlayHtml(
      normalizedPage.craftBorderId,
      PAGE_W_MM,
      PAGE_H_MM,
      theme,
      primary?.id ?? normalizedPage.pageNumber,
      normalizedPage.accentHexes,
      `${String(normalizedPage.pageNumber).padStart(2, '0')}A`,
    );
    const hasBorder = Boolean(borderOverlay.svgHtml);
    const innerScaleStart = hasBorder
      ? `<div style="position:absolute;left:0;top:0;width:${PAGE_W_MM}mm;height:${PAGE_H_MM}mm;transform:scale(${borderOverlay.insetScale});transform-origin:center center;">`
      : '';
    const innerScaleEnd = hasBorder ? `</div>${borderOverlay.svgHtml}` : '';
    const pageFooterHtml =
      showFooterMeta &&
      normalizedPage.template !== 'cover-centered' &&
      normalizedPage.template !== 'colophon-cover' &&
      normalizedPage.template !== 'colophon-end'
        ? `<div class="mono-abs" style="right:7mm;bottom:4.5mm;font-size:6.6pt;color:${escapeHtml(theme.inkMuted)};opacity:0.78;">${String(normalizedPage.pageNumber).padStart(2, '0')}</div>`
        : '';

    const pushRenderedPage = (bodyHtml: string) => {
      const inner = `${textureOverlay}${innerScaleStart}${bodyHtml}${innerScaleEnd}${pageFooterHtml}`;
      pageEntriesMeta.push({
        template: normalizedPage.template,
        bg: theme.bg,
        innerHtml: inner,
      });
      pagesHtml.push(
        `<div class="page" data-template="${escapeHtml(normalizedPage.template)}" style="background-color:${escapeHtml(theme.bg)};color:${escapeHtml(theme.inkPrimary)};">${inner}</div>`,
      );
    };
    const pageWrapStart = '';
    const pageWrapEnd = '';

    // 1. Cover Centered
    if (normalizedPage.template === 'cover-centered' && primary) {
      const dims = resolveImageDims(primary);
      const box = fitMmBoxExact(dims.width, dims.height, 102, 108);
      const imgX = Number(((148 - box.wMm) * 0.5).toFixed(2));
      const imgY = Number((32 + (108 - box.hMm) * 0.5).toFixed(2));
      const coverTitle =
        normalizedPage.textOverrides?.title !== undefined
          ? normalizedPage.textOverrides.title.trim()
          : input.title;
      const customPlate =
        normalizedPage.textOverrides?.plateLabel !== undefined
          ? normalizedPage.textOverrides.plateLabel.trim()
          : null;
      const customSub =
        normalizedPage.textOverrides?.subtitle !== undefined
          ? normalizedPage.textOverrides.subtitle.trim()
          : null;
      const eyebrow =
        customPlate !== null
          ? [customPlate, customSub].filter((v): v is string => Boolean(v)).join(' · ')
          : `PIXORY EDITION · VOL.${String(input.volumeIndex + 1).padStart(2, '0')} · ${
              customSub !== null ? customSub : input.dateRangeLabel
            }`;
      const dotsHtml = normalizedPage.accentHexes
        .slice(0, 5)
        .map(
          (hex) =>
            `<span style="display:inline-block;width:2.2mm;height:2.2mm;border-radius:99mm;background-color:${escapeHtml(hex)};margin:0 0.8mm;vertical-align:middle;"></span>`,
        )
        .join('');
      pushRenderedPage(
        `${pageWrapStart}
          ${eyebrow ? `<div class="mono-abs" style="left:12mm;top:14mm;width:124mm;text-align:center;color:${escapeHtml(finishSpec.isMetallic ? finishSpec.baseInk : theme.inkMuted)};">${escapeHtml(eyebrow)}</div>` : ''}
          ${renderImgSlotHtml(primary, imgX, imgY, box.wMm, box.hMm, 'contain')}
          <div style="position:absolute;left:14mm;top:150mm;width:120mm;text-align:center;">
            ${coverTitle ? `<div style="font-family:${resolveBookPdfTitleFont(coverTitle)};font-size:18pt;font-weight:${isPureLatinLayoutText(coverTitle) ? '400' : '600'};line-height:1.3;color:${escapeHtml(finishSpec.isMetallic ? finishSpec.baseInk : theme.inkPrimary)};">${escapeHtml(coverTitle)}</div>` : ''}
            ${input.dedication ? `<div style="font-size:8.5pt;line-height:1.5;margin-top:2.5mm;color:${escapeHtml(theme.inkSecondary)};">${escapeHtml(input.dedication)}</div>` : ''}
            <div style="margin-top:4mm;">${showSwatches ? dotsHtml : ''}<span class="mono-inline" style="margin-left:${showSwatches ? '2.5mm' : '0'};color:${escapeHtml(theme.inkSecondary)};">${String(input.volumeImageCount).padStart(2, '0')} PLATES</span></div>
          </div>
        ${pageWrapEnd}`,
      );
      continue;
    }

    // 2. Colophon Cover
    if (normalizedPage.template === 'colophon-cover' && primary) {
      const dims = resolveImageDims(primary);
      const box = fitMmBoxExact(dims.width, dims.height, 98, 108);
      const imgX = Number((136 - box.wMm).toFixed(2));
      const imgY = Number((30 + (108 - box.hMm) * 0.5).toFixed(2));
      const coverTitle =
        normalizedPage.textOverrides?.title !== undefined
          ? normalizedPage.textOverrides.title.trim()
          : input.title;
      const leftMeta =
        normalizedPage.textOverrides?.plateLabel !== undefined
          ? normalizedPage.textOverrides.plateLabel.trim()
          : `PIXORY MONOGRAPH · VOL.${String(input.volumeIndex + 1).padStart(2, '0')}`;
      const rightMeta =
        normalizedPage.textOverrides?.subtitle !== undefined
          ? normalizedPage.textOverrides.subtitle.trim()
          : input.dateRangeLabel;
      const barsHtml = normalizedPage.accentHexes
        .slice(0, 5)
        .map(
          (hex) =>
            `<span style="display:inline-block;width:5mm;height:1.8mm;background-color:${escapeHtml(hex)};margin-left:1.2mm;vertical-align:middle;"></span>`,
        )
        .join('');
      pushRenderedPage(
        `${pageWrapStart}
          <table class="meta-bar" style="position:absolute;left:12mm;top:14mm;width:124mm;"><tr>
            <td class="mono-inline" style="color:${escapeHtml(finishSpec.isMetallic ? finishSpec.baseInk : theme.inkMuted)};">${escapeHtml(leftMeta)}</td>
            <td class="mono-inline meta-right" style="color:${escapeHtml(theme.inkMuted)};">${escapeHtml(rightMeta)}</td>
          </tr></table>
          ${renderImgSlotHtml(primary, imgX, imgY, box.wMm, box.hMm, 'contain')}
          <div style="position:absolute;left:12mm;top:148mm;width:124mm;">
            ${coverTitle ? `<div style="font-family:${resolveBookPdfTitleFont(coverTitle)};font-size:19pt;font-weight:${isPureLatinLayoutText(coverTitle) ? '400' : '600'};line-height:1.28;color:${escapeHtml(finishSpec.isMetallic ? finishSpec.baseInk : theme.inkPrimary)};">${escapeHtml(coverTitle)}</div>` : ''}
            ${input.dedication ? `<div style="font-size:8.5pt;line-height:1.45;margin-top:2.2mm;color:${escapeHtml(theme.inkSecondary)};">${escapeHtml(input.dedication)}</div>` : ''}
            <table class="meta-bar" style="margin-top:4mm;border-top:0.2mm solid ${escapeHtml(theme.hairline)};"><tr>
              <td class="mono-inline" style="padding-top:2.5mm;color:${escapeHtml(theme.inkSecondary)};">${String(input.volumeImageCount).padStart(2, '0')} PLATES</td>
              <td class="meta-right" style="padding-top:2.5mm;">${showSwatches ? barsHtml : ''}</td>
            </tr></table>
          </div>
        ${pageWrapEnd}`,
      );
      continue;
    }

    // 3. Chapter Opener
    if (normalizedPage.template === 'chapter-opener') {
      const meta = normalizedPage.composition?.chapterMeta;
      const chapterTitle = meta?.title ?? input.title;
      const swatches = (meta?.swatchHexes ?? normalizedPage.accentHexes).slice(0, 5);
      const previews = normalizedPage.images.slice(0, 4);
      const swatchHtml = swatches
        .map((hex) => `<td style="background-color:${escapeHtml(hex)};height:2mm;"></td>`)
        .join('');
      const thumbsHtml = previews
        .map((img) => {
          const uri = resolveDataUri(img);
          if (!uri) return '';
          return `<td style="padding:0 1.6mm;"><img src="${escapeHtml(uri)}" style="width:17mm;height:21mm;object-fit:cover;display:block;border:0.2mm solid ${escapeHtml(theme.hairline)};" alt="" /></td>`;
        })
        .join('');
      pushRenderedPage(
        `${pageWrapStart}
          <div style="position:absolute;left:14mm;top:52mm;width:120mm;text-align:center;">
            <div class="mono-inline" style="color:${escapeHtml(theme.inkMuted)};">${escapeHtml(meta?.subtitle ?? `${normalizedPage.plateLabel} · MONOGRAPH CHAPTER`)}</div>
            <div style="font-family:Georgia,serif;font-size:36pt;line-height:1.15;margin-top:4mm;color:${escapeHtml(finishSpec.isMetallic ? finishSpec.baseInk : theme.inkPrimary)};">${escapeHtml(meta?.ordinal ?? String(normalizedPage.pageNumber).padStart(2, '0'))}</div>
            <div style="font-family:${resolveBookPdfTitleFont(chapterTitle)};font-size:15pt;font-weight:${isPureLatinLayoutText(chapterTitle) ? '400' : '600'};margin-top:3mm;color:${escapeHtml(theme.inkPrimary)};">${escapeHtml(chapterTitle)}</div>
            <div style="width:26mm;height:0.25mm;background-color:${escapeHtml(finishSpec.id !== 'none' ? finishSpec.ruleStroke : theme.hairline)};margin:5mm auto;"></div>
            ${showSwatches && swatches.length > 0 ? `<table style="width:52mm;margin:0 auto;border-collapse:collapse;"><tr>${swatchHtml}</tr></table>` : ''}
            ${thumbsHtml ? `<table style="margin:8mm auto 0;border-collapse:collapse;"><tr>${thumbsHtml}</tr></table>` : ''}
          </div>
        ${pageWrapEnd}`,
      );
      continue;
    }

    // 4. Full-Bleed Edge
    if (normalizedPage.template === 'full-bleed-edge' && primary) {
      const dims = resolveImageDims(primary);
      const box = fitMmBoxExact(dims.width, dims.height, 148, 178);
      const imgX = Number(((148 - box.wMm) * 0.5).toFixed(2));
      const imgY = Number(((PAGE_H_MM - box.hMm) * 0.5).toFixed(2));
      const plateTxt =
        normalizedPage.textOverrides?.plateLabel !== undefined
          ? normalizedPage.textOverrides.plateLabel.trim()
          : normalizedPage.plateLabel;
      const titleTxt =
        normalizedPage.textOverrides?.title !== undefined
          ? normalizedPage.textOverrides.title.trim()
          : (resolveEditorialArtworkTitle(primary.originalFilename) ?? '');
      const subTxt =
        normalizedPage.textOverrides?.subtitle !== undefined
          ? normalizedPage.textOverrides.subtitle.trim()
          : '';
      const dataUri = resolveDataUri(primary);
      pushRenderedPage(
        `${pageWrapStart}
          ${dataUri ? `<img src="${escapeHtml(dataUri)}" style="position:absolute;left:${imgX}mm;top:${imgY}mm;width:${box.wMm}mm;height:${box.hMm}mm;display:block;" alt="" />` : ''}
          ${
            plateTxt || titleTxt || subTxt
              ? `<div style="position:absolute;left:8mm;bottom:10mm;background-color:${escapeHtml(theme.bg)};border:0.2mm solid ${escapeHtml(theme.hairline)};padding:2.2mm 3.6mm;max-width:118mm;">
                  ${plateTxt ? `<div class="mono-inline" style="color:${escapeHtml(theme.inkPrimary)};">${escapeHtml(plateTxt)}</div>` : ''}
                  ${titleTxt ? `<div style="font-size:8pt;margin-top:0.8mm;color:${escapeHtml(theme.inkSecondary)};">${escapeHtml(titleTxt)}</div>` : ''}
                  ${subTxt ? `<div class="mono-inline" style="font-size:6.8pt;margin-top:0.6mm;color:${escapeHtml(theme.inkMuted)};">${escapeHtml(subTxt)}</div>` : ''}
                </div>`
              : ''
          }
        ${pageWrapEnd}`,
      );
      continue;
    }

    // 5. Detail Study (full artwork + 1:1 magnified detail crop box)
    if (normalizedPage.template === 'detail-study' && primary) {
      const dims = resolveImageDims(primary);
      const mainBox = fitMmBoxExact(dims.width, dims.height, 122, 96);
      const mainX = Number(((148 - mainBox.wMm) * 0.5).toFixed(2));
      const mainY = Number((18 + (96 - mainBox.hMm) * 0.5).toFixed(2));
      const detailMm = 52;
      const detailX = 13;
      const detailY = 124;
      const anchor = normalizedPage.composition?.detailCropAnchor ?? { fx: 0.5, fy: 0.42, zoom: 2.2 };
      const shiftX = Number(((0.5 - anchor.fx) * detailMm * (anchor.zoom - 1)).toFixed(2));
      const shiftY = Number(((0.5 - anchor.fy) * detailMm * (anchor.zoom - 1)).toFixed(2));
      const dataUri = resolveDataUri(primary);
      const detailTitle =
        normalizedPage.textOverrides?.title !== undefined
          ? normalizedPage.textOverrides.title.trim()
          : (resolveEditorialArtworkTitle(primary.originalFilename) ?? '');
      const detailPlate =
        normalizedPage.textOverrides?.plateLabel !== undefined
          ? normalizedPage.textOverrides.plateLabel.trim()
          : normalizedPage.plateLabel;
      const detailSub =
        normalizedPage.textOverrides?.subtitle !== undefined
          ? normalizedPage.textOverrides.subtitle.trim()
          : `${dims.width}×${dims.height}`;
      const dotsHtml = normalizedPage.accentHexes
        .slice(0, 5)
        .map(
          (hex) =>
            `<span style="display:inline-block;width:2.2mm;height:2.2mm;border-radius:99mm;background-color:${escapeHtml(hex)};margin-right:1.4mm;"></span>`,
        )
        .join('');
      pushRenderedPage(
        `${pageWrapStart}
          ${renderImgSlotHtml(primary, mainX, mainY, mainBox.wMm, mainBox.hMm, 'contain')}
          <div style="position:absolute;left:${detailX}mm;top:${detailY}mm;width:${detailMm}mm;height:${detailMm}mm;overflow:hidden;border:0.25mm solid ${escapeHtml(theme.hairline)};">
            ${dataUri ? `<img src="${escapeHtml(dataUri)}" style="width:${detailMm}mm;height:${detailMm}mm;object-fit:cover;transform:translate(${shiftX}mm,${shiftY}mm) scale(${anchor.zoom});display:block;" alt="" />` : ''}
          </div>
          <div style="position:absolute;left:${detailX + detailMm + 6}mm;top:${detailY + 8}mm;width:64mm;">
            <div class="mono-inline" style="color:${escapeHtml(theme.inkMuted)};">DETAIL 1:1 · ${anchor.zoom.toFixed(1)}×</div>
            ${detailTitle ? `<div style="font-family:${resolveBookPdfTitleFont(detailTitle)};font-size:10.5pt;font-weight:${isPureLatinLayoutText(detailTitle) ? '400' : '600'};margin-top:2.5mm;line-height:1.35;color:${escapeHtml(theme.inkPrimary)};">${escapeHtml(detailTitle)}</div>` : ''}
            <div class="mono-inline" style="margin-top:2.5mm;color:${escapeHtml(theme.inkSecondary)};">${escapeHtml([detailPlate, detailSub].filter(Boolean).join(' · '))}</div>
            ${showSwatches ? `<div style="margin-top:3.5mm;">${dotsHtml}</div>` : ''}
          </div>
        ${pageWrapEnd}`,
      );
      continue;
    }

    // 6. Contact Sheet (2x2 or 2x3 grid; gracefully handles 1-3 kept frames after plate-cap truncation)
    if (normalizedPage.template === 'contact-sheet' && normalizedPage.images.length > 0) {
      const frames = normalizedPage.images.slice(0, 6);
      const cols = frames.length === 1 ? 1 : 2;
      const rows = Math.ceil(frames.length / cols);
      const padX = 12;
      const topY = 26;
      const gap = 4;
      const cellW = Number(((148 - padX * 2 - gap) / cols).toFixed(2));
      const cellH = Number(((165 - gap * (rows - 1)) / rows).toFixed(2));
      const contactTitle =
        normalizedPage.textOverrides?.title !== undefined
          ? normalizedPage.textOverrides.title.trim()
          : null;
      const contactPlate =
        normalizedPage.textOverrides?.plateLabel !== undefined
          ? normalizedPage.textOverrides.plateLabel.trim()
          : null;
      const contactSub =
        normalizedPage.textOverrides?.subtitle !== undefined
          ? normalizedPage.textOverrides.subtitle.trim()
          : null;
      const leftHeader =
        contactTitle !== null || contactPlate !== null
          ? [contactPlate, contactTitle].filter((v): v is string => Boolean(v)).join(' · ')
          : `CONTACT SHEET · ${input.title.toUpperCase()}`;
      const rightHeader =
        contactSub !== null ? contactSub : `${String(frames.length).padStart(2, '0')} FRAMES`;
      const cellsHtml = frames
        .map((img, idx) => {
          const col = idx % cols;
          const row = Math.floor(idx / cols);
          const cx = Number((padX + col * (cellW + gap)).toFixed(2));
          const cy = Number((topY + row * (cellH + gap)).toFixed(2));
          const dataUri = resolveDataUri(img);
          const dims = resolveImageDims(img);
          const innerW = Number((cellW - 4).toFixed(2));
          const innerH = Number((cellH - 9).toFixed(2));
          const box = fitMmBoxExact(dims.width, dims.height, innerW, innerH);
          const ix = Number((2 + (innerW - box.wMm) * 0.5).toFixed(2));
          const iy = Number((2 + (innerH - box.hMm) * 0.5).toFixed(2));
          return `<div style="position:absolute;left:${cx}mm;top:${cy}mm;width:${cellW}mm;height:${cellH}mm;background-color:${escapeHtml(theme.cardBg ?? theme.bg)};border:0.2mm solid ${escapeHtml(theme.hairline)};">
            ${dataUri ? `<img src="${escapeHtml(dataUri)}" style="position:absolute;left:${ix}mm;top:${iy}mm;width:${box.wMm}mm;height:${box.hMm}mm;display:block;" alt="" />` : ''}
            <div class="mono-abs" style="left:0;bottom:1.4mm;width:${cellW}mm;text-align:center;color:${escapeHtml(theme.inkMuted)};">${String(idx + 1).padStart(2, '0')}A</div>
          </div>`;
        })
        .join('');
      pushRenderedPage(
        `${pageWrapStart}
          <table class="meta-bar" style="position:absolute;left:12mm;top:14mm;width:124mm;"><tr>
            <td class="mono-inline" style="color:${escapeHtml(theme.inkMuted)};">${escapeHtml(leftHeader)}</td>
            <td class="mono-inline meta-right" style="color:${escapeHtml(theme.inkMuted)};">${escapeHtml(rightHeader)}</td>
          </tr></table>
          ${cellsHtml}
        ${pageWrapEnd}`,
      );
      continue;
    }

    // 7. Colophon End
    if (normalizedPage.template === 'colophon-end') {
      const spectrumCells = input.bookPaletteHexes
        .slice(0, 6)
        .map((hex) => `<td style="background-color:${escapeHtml(hex)};height:2.4mm;"></td>`)
        .join('');
      const isMixMode = input.editionMode === 'mix';
      pushRenderedPage(
        `${pageWrapStart}
          <div style="position:absolute;left:16mm;top:64mm;width:116mm;text-align:center;">
            <div class="mono-inline" style="color:${escapeHtml(theme.inkMuted)};">END OF EDITION</div>
            <div style="font-family:${resolveBookPdfTitleFont(input.title)};font-size:17pt;font-weight:${isPureLatinLayoutText(input.title) ? '400' : '600'};margin-top:4mm;color:${escapeHtml(theme.inkPrimary)};">${escapeHtml(input.title)}</div>
            ${input.dedication ? `<div style="font-size:8.5pt;line-height:1.5;margin-top:3mm;color:${escapeHtml(theme.inkSecondary)};">${escapeHtml(input.dedication)}</div>` : ''}
            <div style="width:28mm;height:0.25mm;background-color:${escapeHtml(finishSpec.id !== 'none' ? finishSpec.ruleStroke : theme.hairline)};margin:6mm auto;"></div>
            ${showSwatches && spectrumCells ? `<table style="width:68mm;margin:0 auto 7mm;border-collapse:collapse;"><tr>${spectrumCells}</tr></table>` : ''}
            <table style="width:86mm;margin:0 auto;border-collapse:collapse;"><tr>
              <td style="text-align:center;width:33%;"><div class="mono-stat">${String(input.volumeImageCount).padStart(2, '0')}</div><div class="stat-lbl" style="color:${escapeHtml(theme.inkMuted)};">本册收录</div></td>
              <td style="text-align:center;width:34%;border-left:0.2mm solid ${escapeHtml(theme.hairline)};border-right:0.2mm solid ${escapeHtml(theme.hairline)};"><div class="mono-stat">${String(pageEntriesMeta.length + 1).padStart(2, '0')}</div><div class="stat-lbl" style="color:${escapeHtml(theme.inkMuted)};">画册总页</div></td>
              <td style="text-align:center;width:33%;"><div class="mono-stat">${escapeHtml(isMixMode ? 'MIX' : `V${String(input.volumeIndex + 1).padStart(2, '0')}`)}</div><div class="stat-lbl" style="color:${escapeHtml(theme.inkMuted)};">${isMixMode ? '混编特辑' : '分册编号'}</div></td>
            </tr></table>
            <div class="mono-inline" style="margin-top:10mm;color:${escapeHtml(theme.inkMuted)};">PIXORY ARCHIVE EDITION · ${escapeHtml(input.dateRangeLabel || dateStamp)}</div>
          </div>
        ${pageWrapEnd}`,
      );
      continue;
    }

    // 8. Architectural Editorial Spreads (1:1 shared geometry with ZinePageRenderer)
    if (!isSpecial && normalizedPage.images.length > 0) {
      const arch = resolveDefaultEditorialArchitectureForPage(normalizedPage);
      const baseSpec = getPostcardStyleById('current-spread');
      const themedSpec = {
        ...baseSpec,
        architecture: arch,
        paperBg: theme.bg,
        inkPrimary: theme.inkPrimary,
        inkSecondary: theme.inkSecondary,
        inkMuted: theme.inkMuted,
        borderColor: theme.hairline,
        isDark: theme.isDark,
      };
      const layout = computePostcardLayout({
        page: { ...normalizedPage, editorialArchitecture: arch },
        styleSpec: themedSpec,
        ipName: input.title,
        showPlateCode: true,
        cardWidth: VIRTUAL_W,
        cardHeight: VIRTUAL_H,
        mode: 'spread',
        textOverrides: normalizedPage.textOverrides,
      });

      const resolveInk = (role: PostcardColorRole): string => {
        if (role === 'secondary') return theme.inkSecondary;
        if (role === 'muted') return theme.inkMuted;
        if (role === 'onBand') return '#F3F3EF';
        return theme.inkPrimary;
      };

      const chromeHtml = layout.chromeElements
        .map((el) => {
          const x = toMmX(el.x);
          const y = toMmY(el.y);
          const w = Math.max(0.25, toMmX(el.w));
          const h = Math.max(0.25, toMmY(el.h));
          if (el.kind === 'band') {
            return `<div style="position:absolute;left:${x}mm;top:${y}mm;width:${w}mm;height:${h}mm;background-color:${theme.isDark ? '#070709' : '#171614'};"></div>`;
          }
          if (el.kind === 'accent-block') {
            return `<div style="position:absolute;left:${x}mm;top:${y}mm;width:${w}mm;height:${h}mm;background-color:${escapeHtml(el.fillColor ?? theme.inkPrimary)};"></div>`;
          }
          if (el.kind === 'thick-rule') {
            return `<div style="position:absolute;left:${x}mm;top:${y}mm;width:${w}mm;height:${h}mm;background-color:${escapeHtml(finishSpec.isMetallic ? finishSpec.baseInk : theme.inkPrimary)};"></div>`;
          }
          if (el.kind === 'inner-hairline') {
            return `<div style="position:absolute;left:${x}mm;top:${y}mm;width:${w}mm;height:${h}mm;border:0.22mm solid ${escapeHtml(finishSpec.id !== 'none' ? finishSpec.ruleStroke : theme.hairline)};"></div>`;
          }
          if (el.kind === 'sprocket') {
            return `<div style="position:absolute;left:${x}mm;top:${y}mm;width:${w}mm;height:${h}mm;background-color:${theme.isDark ? 'rgba(255,255,255,0.22)' : 'rgba(23,22,20,0.18)'};border-radius:0.4mm;"></div>`;
          }
          return `<div style="position:absolute;left:${x}mm;top:${y}mm;width:${w}mm;height:${h}mm;background-color:${escapeHtml(finishSpec.id !== 'none' ? finishSpec.ruleStroke : theme.hairline)};"></div>`;
        })
        .join('');

      const groupPlateHtml =
        activeMount === 'plate-mark' && isGroupPlate
          ? `<div style="position:absolute;left:${Math.max(1, toMmX(layout.artBounds.x) - 2.2)}mm;top:${Math.max(1, toMmY(layout.artBounds.y) - 2.2)}mm;width:${Math.min(146, toMmX(layout.artBounds.w) + 4.4)}mm;height:${Math.min(207, toMmY(layout.artBounds.h) + 4.4)}mm;${buildMountWrapperCss('plate-mark', theme.isDark, false).boxCss}"></div>`
          : '';

      const slotsHtml = layout.slots
        .map((slot) => {
          const img = normalizedPage.images[slot.imageIndex];
          if (!img) return '';
          return renderImgSlotHtml(
            img,
            toMmX(slot.x),
            toMmY(slot.y),
            toMmX(slot.w),
            toMmY(slot.h),
            slot.fit,
          );
        })
        .join('');

      const textHtml = layout.textBlocks
        .map((tb) => {
          const isSerif = tb.tier === 'serifDisplay';
          const isMono = tb.tier !== 'title' && !isSerif;
          const isLatinTitle = !isSerif && !isMono && isPureLatinLayoutText(tb.text);
          const effFontPx = isLatinTitle ? resolveOpticalLatinLayoutSize(tb.fontSize) : tb.fontSize;
          const minLineRatio = isSerif ? 1.34 : isMono ? 1.30 : 1.28;
          const effLinePx = Math.max(tb.lineHeight, Math.ceil(effFontPx * minLineRatio));
          const fontFam =
            isSerif || isLatinTitle
              ? "Georgia, 'Times New Roman', serif"
              : isMono
                ? "'Roboto Mono', Consolas, ui-monospace, monospace"
                : "'Noto Sans CJK SC', 'PingFang SC', 'Roboto', 'Helvetica Neue', sans-serif";
          const isMetallic =
            (isSerif || tb.tier === 'eyebrow') && finishSpec.isMetallic && tb.colorRole !== 'onBand';
          const ink = isMetallic ? finishSpec.baseInk : resolveInk(tb.colorRole);
          const fontWeight = !isSerif && !isMono && !isLatinTitle ? '600' : '400';
          const linePt = toPt(effLinePx);
          const maxHpt = Number((linePt * Math.max(1, tb.maxLines) + 3.0).toFixed(1));
          const wrapCss =
            tb.maxLines <= 1
              ? 'white-space:nowrap;text-overflow:ellipsis;'
              : 'white-space:pre-wrap;word-break:normal;overflow-wrap:break-word;';
          const letterSpMm = Number((tb.letterSpacing * 0.30).toFixed(2));
          return `<div style="position:absolute;left:${toMmX(tb.x)}mm;top:${toMmY(tb.y)}mm;width:${toMmX(tb.w)}mm;max-height:${maxHpt}pt;font-family:${fontFam};font-size:${toPt(effFontPx)}pt;line-height:${linePt}pt;letter-spacing:${letterSpMm}mm;text-align:${tb.align};font-weight:${fontWeight};color:${escapeHtml(ink)};overflow:hidden;${wrapCss}">${escapeHtml(tb.text)}</div>`;
        })
        .join('');

      let swatchHtml = '';
      const strip = layout.swatchStrip;
      if (showSwatches && strip.visible && strip.items.length > 0) {
        const sx = toMmX(strip.x);
        const sy = toMmY(strip.y);
        const sw = toMmX(strip.w);
        const sh = Math.max(1.6, toMmY(strip.h));
        if (strip.shape === 'vertical-bar') {
          const segH = Number((sh / strip.items.length).toFixed(2));
          swatchHtml = `<div style="position:absolute;left:${sx}mm;top:${sy}mm;width:${sw}mm;height:${sh}mm;">${strip.items
            .map(
              (hex, i) =>
                `<div style="position:absolute;left:0;top:${Number((i * segH).toFixed(2))}mm;width:${sw}mm;height:${Math.max(1, Number((segH - 0.5).toFixed(2)))}mm;background-color:${escapeHtml(hex)};"></div>`,
            )
            .join('')}</div>`;
        } else if (strip.shape === 'spectrum') {
          const cells = strip.items
            .map((hex) => `<td style="background-color:${escapeHtml(hex)};height:${sh}mm;"></td>`)
            .join('');
          swatchHtml = `<table style="position:absolute;left:${sx}mm;top:${sy}mm;width:${sw}mm;border-collapse:collapse;"><tr>${cells}</tr></table>`;
        } else {
          const isBar = strip.shape === 'bar';
          const isTile = strip.shape === 'tile';
          const dotMm = Math.max(1.5, toMmX(strip.dotSize));
          const itemW = Number((isBar || isTile ? dotMm * 2.1 : dotMm).toFixed(2));
          const itemH = Number((isBar ? Math.max(1.1, dotMm * 0.65) : dotMm).toFixed(2));
          const gapMm = Math.max(0.8, toMmX(strip.gap));
          const chips = strip.items
            .map(
              (hex) =>
                `<span style="display:inline-block;width:${itemW}mm;height:${itemH}mm;background-color:${escapeHtml(hex)};border-radius:${isBar || isTile ? '0.4mm' : '99mm'};${isTile ? `border:0.2mm solid ${escapeHtml(theme.hairline)};` : ''}margin-right:${gapMm}mm;vertical-align:middle;"></span>`,
            )
            .join('');
          swatchHtml = `<div style="position:absolute;left:${sx}mm;top:${sy}mm;width:${sw}mm;text-align:${strip.align};line-height:${itemH}mm;">${chips}</div>`;
        }
      }

      pushRenderedPage(
        `${pageWrapStart}${chromeHtml}${groupPlateHtml}${slotsHtml}${textHtml}${swatchHtml}${pageWrapEnd}`,
      );
    }
  }

  const rootBg = input.pages[0]?.theme.bg ?? '#F4F1EA';
  const rootInk = input.pages[0]?.theme.inkPrimary ?? '#171614';

  let sheetWmm = 148;
  const sheetHmm = 209.2;
  let finalSheetsHtml = pagesHtml;

  if (spreadMode === 'a4-spread' && pageEntriesMeta.length > 0) {
    sheetWmm = 296;
    const sheets: string[] = [];
    let cursor = 0;
    const gutterBg = 'linear-gradient(90deg, rgba(0,0,0,0) 0%, rgba(0,0,0,0.08) 44%, rgba(0,0,0,0.14) 50%, rgba(0,0,0,0.08) 56%, rgba(0,0,0,0) 100%)';

    while (cursor < pageEntriesMeta.length) {
      const cur = pageEntriesMeta[cursor];
      const isSoloCover =
        cursor === 0 && (cur.template === 'cover-centered' || cur.template === 'colophon-cover');
      const isSoloEnd = cursor === pageEntriesMeta.length - 1 && cur.template === 'colophon-end';
      const isSoloBeforeEnd =
        cursor + 1 === pageEntriesMeta.length - 1 &&
        pageEntriesMeta[cursor + 1].template === 'colophon-end';
      if (isSoloCover || isSoloEnd || isSoloBeforeEnd || cursor + 1 >= pageEntriesMeta.length) {
        sheets.push(
          `<div class="page" data-spread="solo" style="background-color:${escapeHtml(cur.bg)};width:296mm;height:209.2mm;">
            <div style="position:absolute;left:74mm;top:0;width:148mm;height:209.2mm;overflow:hidden;background-color:${escapeHtml(cur.bg)};">${cur.innerHtml}</div>
          </div>`,
        );
        cursor += 1;
        continue;
      }
      const right = pageEntriesMeta[cursor + 1];
      sheets.push(
        `<div class="page" data-spread="pair" style="background-color:${escapeHtml(cur.bg)};width:296mm;height:209.2mm;">
          <div style="position:absolute;left:0;top:0;width:148mm;height:209.2mm;overflow:hidden;background-color:${escapeHtml(cur.bg)};">${cur.innerHtml}</div>
          <div style="position:absolute;left:148mm;top:0;width:148mm;height:209.2mm;overflow:hidden;background-color:${escapeHtml(right.bg)};">${right.innerHtml}</div>
          <div style="position:absolute;left:141mm;top:0;width:14mm;height:209.2mm;pointer-events:none;background:${gutterBg};"></div>
        </div>`,
      );
      cursor += 2;
    }
    finalSheetsHtml = sheets;
  }

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<style>
  @page {
    size: ${sheetWmm}mm 210mm;
    margin: 0;
  }
  * {
    box-sizing: border-box;
  }
  html, body {
    margin: 0;
    padding: 0;
    background-color: ${escapeHtml(rootBg)};
    color: ${escapeHtml(rootInk)};
    font-family: 'Noto Sans CJK SC', 'PingFang SC', 'Roboto', 'Helvetica Neue', sans-serif;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .page {
    position: relative;
    width: ${sheetWmm}mm;
    height: ${sheetHmm}mm;
    overflow: hidden;
    page-break-after: always;
    break-after: page;
    page-break-inside: avoid;
    break-inside: avoid;
  }
  .page:last-child {
    page-break-after: auto;
    break-after: auto;
  }
  .meta-bar {
    border-collapse: collapse;
  }
  .meta-right {
    text-align: right;
    white-space: nowrap;
  }
  .mono-inline {
    font-family: 'Roboto Mono', 'SFMono-Regular', Consolas, ui-monospace, monospace;
    font-size: 7.5pt;
    letter-spacing: 0.08em;
  }
  .mono-abs {
    position: absolute;
    font-family: 'Roboto Mono', 'SFMono-Regular', Consolas, ui-monospace, monospace;
    font-size: 7.5pt;
    letter-spacing: 0.08em;
  }
  .mono-stat {
    font-family: 'Roboto Mono', 'SFMono-Regular', Consolas, ui-monospace, monospace;
    font-size: 13pt;
    font-weight: 600;
  }
  .stat-lbl {
    font-size: 7.5pt;
    margin-top: 1.5mm;
  }
</style>
</head>
<body>
${finalSheetsHtml.join('\n')}
</body>
</html>`;
}

/**
 * Exports a full `ZineBook` (with user-refreshed layouts, kept page edits, per-page chromatic
 * paper themes, and craft mounts) into a faithful A5 (148×210mm) PDF via `expo-print`.
 */
export async function exportZineBookToA5Pdf(params: {
  book: ZineBook;
  title: string;
  dedication?: string | null;
  isGlobalScope: boolean;
  pageThemes: Readonly<Record<string, ZineA5PageThemeTokens>>;
  fallbackTheme: ZineA5PageThemeTokens;
  craftConfig?: ZinePhysicalCraftConfig;
  selectedPageIds?: ReadonlyArray<string>;
  qualityTier?: ZineBookPdfQualityTier;
  pageSpreadMode?: ZineBookPdfSpreadMode;
  showFooterMeta?: boolean;
  showSwatches?: boolean;
  onProgress?: (completed: number, total: number, tier?: 'high' | 'balanced' | 'share') => void;
}): Promise<{
  fileUri: string;
  pageCount: number;
  plateCount: number;
  truncatedImages: number;
  fileSizeBytes: number;
}> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let printModule: any = null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    printModule = require('expo-print');
  } catch {
    printModule = null;
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const nativeMedia = require('../native/pixoryMediaModule') as typeof import('../native/pixoryMediaModule');
  const hasNativeLocalPdf =
    typeof nativeMedia.hasNativeLocalPdfRenderSupport === 'function' &&
    nativeMedia.hasNativeLocalPdfRenderSupport();
  if (!hasNativeLocalPdf && (!printModule || typeof printModule.printToFileAsync !== 'function')) {
    throw new Error('当前客户端未打包原生 PDF 引擎（expo-print），请改用「长卷样张 PNG」导出。');
  }

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const FileSystem = require('expo-file-system/legacy') as typeof import('expo-file-system/legacy');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ImageManipulator = require('expo-image-manipulator') as typeof import('expo-image-manipulator');

  const selectedSet =
    params.selectedPageIds && params.selectedPageIds.length > 0
      ? new Set(params.selectedPageIds)
      : null;
  const sourcePages = selectedSet
    ? params.book.pages.filter((pg) => selectedSet.has(pg.pageId))
    : params.book.pages;
  if (sourcePages.length === 0) {
    throw new Error('请至少选择 1 页再导出 PDF。');
  }

  const uniqueImages: ZineImageAsset[] = [];
  const seenIds = new Set<number>();
  const includedPages: ZineBookA5ExportPage[] = [];
  let totalUniqueAvailable = 0;
  const allSeenAvailable = new Set<number>();
  for (const pg of sourcePages) {
    for (const img of pg.images) {
      if (!allSeenAvailable.has(img.id)) {
        allSeenAvailable.add(img.id);
        totalUniqueAvailable += 1;
      }
    }
  }

  for (const pg of sourcePages) {
    if (pg.template === 'colophon-end') {
      includedPages.push({
        page: pg,
        theme: params.pageThemes[pg.pageId] ?? params.fallbackTheme,
      });
      continue;
    }
    const newImgsOnPage = pg.images.filter((img) => !seenIds.has(img.id));
    if (
      pg.images.length > 0 &&
      uniqueImages.length >= ZINE_BOOK_A5_PDF_MAX_PLATES &&
      newImgsOnPage.length === pg.images.length
    ) {
      continue;
    }
    const keptImgs: ZineImageAsset[] = [];
    for (const img of pg.images) {
      if (seenIds.has(img.id)) {
        keptImgs.push(img);
      } else if (uniqueImages.length < ZINE_BOOK_A5_PDF_MAX_PLATES) {
        seenIds.add(img.id);
        uniqueImages.push(img);
        keptImgs.push(img);
      }
    }
    if (pg.images.length === 0 || keptImgs.length > 0) {
      includedPages.push({
        page: keptImgs.length === pg.images.length ? pg : { ...pg, images: keptImgs },
        theme: params.pageThemes[pg.pageId] ?? params.fallbackTheme,
      });
    }
  }

  if (uniqueImages.length === 0) {
    throw new Error('所选页面没有可导出的静态图片。');
  }

  const spreadMode: ZineBookPdfSpreadMode = params.pageSpreadMode ?? 'a5-single';
  const widthPt = spreadMode === 'a4-spread' ? 840 : 420;
  const heightPt = 596;
  const requestedTier: 'high' | 'share' = params.qualityTier === 'share' ? 'share' : 'high';
  const tempUrisToClean: string[] = [];

  const cleanupTempBatch = async (uris: string[]): Promise<void> => {
    const unique = [...new Set(uris)];
    uris.length = 0;
    await Promise.all(
      unique.map((uri) =>
        FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined),
      ),
    );
  };

  const renderBookPdfAtTier = async (
    tier: 'high' | 'balanced' | 'share',
    useNativeFileEngine: boolean,
  ): Promise<{ uri: string; isRenderError: boolean }> => {
    const { maxEdgePx, quality } = resolveBookPdfImageCompressionBudget(uniqueImages.length, tier);
    const tierTempUris: string[] = [];
    const dataUriByImageId: Record<string, string> = {};
    const imageDimensionsById: Record<string, { width: number; height: number }> = {};
    let completedCount = 0;

    try {
      await runWithBoundedConcurrency(uniqueImages, 2, async (img) => {
        const candidateUris = [
          img.originalFileUri,
          img.coverThumbnailFileUri,
          img.thumbnailFileUri,
        ].filter((u, i, arr): u is string => Boolean(u) && arr.indexOf(u) === i);
        if (candidateUris.length === 0) return;

        const w = img.width ?? 0;
        const h = img.height ?? 0;
        const hasDims = w > 0 && h > 0;
        const needsResize = !hasDims || Math.max(w, h) > maxEdgePx;
        const actions = needsResize
          ? !hasDims || w >= h
            ? [{ resize: { width: maxEdgePx } }]
            : [{ resize: { height: maxEdgePx } }]
          : [];

        const manipulated = await (async () => {
          let firstRes: { uri: string; width: number; height: number; base64?: string } | null = null;
          let lastErr: unknown = null;
          for (const srcUri of candidateUris) {
            try {
              firstRes = await ImageManipulator.manipulateAsync(srcUri, actions, {
                compress: quality,
                format: ImageManipulator.SaveFormat.JPEG,
                base64: !useNativeFileEngine,
              });
              break;
            } catch (err) {
              lastErr = err;
            }
          }
          if (!firstRes) {
            throw lastErr instanceof Error ? lastErr : new Error('图片解码失败');
          }
          if (firstRes.uri) {
            tierTempUris.push(firstRes.uri);
          }
          if (
            firstRes.width > 0 &&
            firstRes.height > 0 &&
            Math.max(firstRes.width, firstRes.height) > maxEdgePx * 1.05
          ) {
            const fixAction =
              firstRes.width >= firstRes.height
                ? { resize: { width: maxEdgePx } }
                : { resize: { height: maxEdgePx } };
            const secondRes = await ImageManipulator.manipulateAsync(firstRes.uri, [fixAction], {
              compress: quality,
              format: ImageManipulator.SaveFormat.JPEG,
              base64: !useNativeFileEngine,
            });
            if (secondRes.uri) {
              tierTempUris.push(secondRes.uri);
            }
            return secondRes;
          }
          return firstRes;
        })();
        if (useNativeFileEngine && manipulated.uri) {
          dataUriByImageId[String(img.id)] = manipulated.uri;
        } else {
          const b64 =
            manipulated.base64 ??
            (await FileSystem.readAsStringAsync(manipulated.uri, {
              encoding: FileSystem.EncodingType.Base64,
            }));
          dataUriByImageId[String(img.id)] = `data:image/jpeg;base64,${b64}`;
        }
        if (manipulated.width > 0 && manipulated.height > 0) {
          imageDimensionsById[String(img.id)] = {
            width: manipulated.width,
            height: manipulated.height,
          };
        }
        completedCount += 1;
        params.onProgress?.(completedCount, uniqueImages.length, tier);
      });
    } catch (encodeErr) {
      await cleanupTempBatch(tierTempUris);
      throw encodeErr;
    }

    try {
      const html = buildZineBookA5PdfHtml({
        title: params.title,
        dedication: params.dedication,
        isGlobalScope: params.isGlobalScope,
        editionMode: params.book.editionMode,
        volumeIndex: params.book.volumeIndex,
        volumeImageCount: params.selectedPageIds ? uniqueImages.length : params.book.volumeImageCount,
        dateRangeLabel: params.book.dateRangeLabel,
        bookPaletteHexes: params.book.bookPaletteHexes,
        pages: includedPages,
        dataUriByImageId,
        imageDimensionsById,
        craftConfig: params.craftConfig,
        pageSpreadMode: spreadMode,
        showFooterMeta: params.showFooterMeta,
        showSwatches: params.showSwatches,
      });

      let outputUri: string;
      if (useNativeFileEngine) {
        const scratchDir = `${FileSystem.cacheDirectory ?? ''}pixory_zine_pdf_tmp/`;
        await FileSystem.makeDirectoryAsync(scratchDir, { intermediates: true }).catch(() => undefined);
        try {
          const oldTmp = await FileSystem.readDirectoryAsync(scratchDir);
          await Promise.all(
            oldTmp.map((name) =>
              FileSystem.deleteAsync(`${scratchDir}${name}`, { idempotent: true }).catch(() => undefined),
            ),
          );
        } catch {
          // Non-fatal scratch prune failure
        }
        const stamp = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
        const htmlFileUri = `${scratchDir}book_${stamp}.html`;
        const pdfFileUri = `${scratchDir}book_${stamp}.pdf`;
        tierTempUris.push(htmlFileUri, pdfFileUri);
        await FileSystem.writeAsStringAsync(htmlFileUri, html, {
          encoding: FileSystem.EncodingType.UTF8,
        });
        const nativeRes = await nativeMedia.renderNativeLocalHtmlFileToPdf(
          htmlFileUri,
          pdfFileUri,
          widthPt,
          heightPt,
          tier === 'share' ? 180 : 300,
        );
        outputUri = nativeRes.uri;
      } else {
        const printResult = (await printModule.printToFileAsync({
          html,
          width: widthPt,
          height: heightPt,
        })) as { uri: string };
        outputUri = printResult?.uri ?? '';
      }

      if (!outputUri) {
        throw new Error('生成 PDF 失败。');
      }
      const rawInfo = await FileSystem.getInfoAsync(outputUri);
      if (!rawInfo.exists || (typeof rawInfo.size === 'number' && rawInfo.size < 1024)) {
        tierTempUris.push(outputUri);
        throw new Error('PDF 渲染为空文件');
      }
      tempUrisToClean.push(...tierTempUris);
      return { uri: outputUri, isRenderError: false };
    } catch (renderErr) {
      await cleanupTempBatch(tierTempUris);
      const errMsg = renderErr instanceof Error ? renderErr.message : String(renderErr);
      const isRetryableRenderErr =
        /PDF|print|WebView|renderer|timeout|empty|为空|渲染|cancelled/i.test(errMsg) &&
        !/ENOSPC|No space|Permission|EACCES|ENOENT/i.test(errMsg);
      if (isRetryableRenderErr && (useNativeFileEngine || tier === 'high')) {
        return {
          uri: errMsg || 'PDF 渲染失败',
          isRenderError: true,
        };
      }
      throw renderErr;
    }
  };

  try {
    let rawPrintUri: string;
    if (hasNativeLocalPdf) {
      const nativeAttempt = await renderBookPdfAtTier(requestedTier, true);
      if (nativeAttempt.isRenderError) {
        if (!printModule || typeof printModule.printToFileAsync !== 'function') {
          throw new Error(nativeAttempt.uri);
        }
        const fallbackAttempt = await renderBookPdfAtTier(
          requestedTier === 'high' ? 'balanced' : 'share',
          false,
        );
        if (fallbackAttempt.isRenderError) {
          throw new Error(fallbackAttempt.uri);
        }
        rawPrintUri = fallbackAttempt.uri;
      } else {
        rawPrintUri = nativeAttempt.uri;
      }
    } else {
      const firstAttempt = await renderBookPdfAtTier(requestedTier, false);
      rawPrintUri = firstAttempt.isRenderError
        ? (await renderBookPdfAtTier('balanced', false)).uri
        : firstAttempt.uri;
    }

    const safeTitle =
      params.title.replace(/[\\/:*?"<>|\r\n\t#?%;\u0000-\u001f]/g, '_').slice(0, 36) || 'Pixory_Zine';
    const exportDir = `${FileSystem.cacheDirectory ?? FileSystem.documentDirectory ?? ''}pixory_zine_exports/`;
    await FileSystem.makeDirectoryAsync(exportDir, { intermediates: true }).catch(() => undefined);
    try {
      const existing = await FileSystem.readDirectoryAsync(exportDir);
      await Promise.all(
        existing
          .filter((name) => name.toLowerCase().endsWith('.pdf'))
          .map((name) =>
            FileSystem.deleteAsync(`${exportDir}${name}`, { idempotent: true }).catch(() => undefined),
          ),
      );
    } catch {
      // Non-fatal prune failure
    }

    const sizeTag = spreadMode === 'a4-spread' ? 'A4' : 'A5';
    const finalPdfUri = `${exportDir}${safeTitle}_${sizeTag}_${Date.now()}.pdf`;
    await FileSystem.copyAsync({ from: rawPrintUri, to: finalPdfUri });
    tempUrisToClean.push(rawPrintUri);

    const fileInfo = await FileSystem.getInfoAsync(finalPdfUri);
    const fileSizeBytes = fileInfo.exists && typeof fileInfo.size === 'number' ? fileInfo.size : 0;
    if (!fileInfo.exists || fileSizeBytes < 1024) {
      throw new Error('PDF 渲染为空文件，请尝试减少页数或使用「长卷样张 PNG」导出。');
    }

    return {
      fileUri: finalPdfUri,
      pageCount: includedPages.length,
      plateCount: uniqueImages.length,
      truncatedImages: Math.max(0, totalUniqueAvailable - uniqueImages.length),
      fileSizeBytes,
    };
  } finally {
    await cleanupTempBatch(tempUrisToClean);
  }
}
