/**
 * Pure deterministic curation & layout engine for the Zine Monograph Reader.
 *
 * Architectural invariants:
 * - Zero React Native imports so Node unit tests can import directly.
 * - Strictly images-only (`mediaType !== 'video'`).
 * - Hard volume cap of 54 images per book (within the 48-60 ceiling) with OKLab k-center diversity sampling.
 * - 13 museum-grade Swiss editorial spreads backed by closed-form BSP geometry & OKLab palette harmony.
 * - Stable `pageId` keys for zero-remount single-.map() 3-slot page turns.
 */

import {
  composePageVisualSpec,
  selectEditionForSession,
  toRomanOrdinal,
  type ZineChapterOpenerMeta,
  type ZineEditionId,
  type ZineGallerySkeletonExtension,
  type ZinePageCompositionSpec,
} from './zineCompositionSystem';
import {
  createSeededRng,
  curateBodySpreads,
  extractAssetHexPalette,
  extractCurationFeatures,
  orderBodyWithArcAndSoftmax,
  rankFeasibleBspSolutions,
  rankPageTemplateAlternatives,
  resolveSafeAspectRatio,
  sampleDiverseEdition,
  selectCuratedCover,
  type BspTopologyId,
} from './zineCurationEngine';

export const ZINE_MAX_IMAGES_PER_VOLUME = 54;
export const ZINE_RECENT_TEMPLATE_WINDOW = 3;

export type ZinePaperFinish =
  | 'warm'
  | 'cool'
  | 'blush'
  | 'ochre'
  | 'sage'
  | 'mist'
  | 'linen'
  | 'forest'
  | 'dusk'
  | 'obsidian';

export type ZinePaperSelection = 'chromatic' | ZinePaperFinish;

export type ZinePageTemplate =
  | 'colophon-cover'
  | 'cover-centered'
  | 'asymmetric-solo-left'
  | 'asymmetric-solo-right'
  | 'optical-mat-solo'
  | 'plinth-landscape'
  | 'margin-note-portrait'
  | 'cinematic-letterbox'
  | 'full-bleed-editorial'
  | 'staggered-diptych'
  | 'paired-dialogue'
  | 'anchor-satellite'
  | 'row-justified-23'
  | 'triptych-contact'
  | 'triptych-strip'
  | 'colophon-end'
  | ZineGallerySkeletonExtension;

export type ZinePostcardStyleId =
  | 'current-spread'
  | 'folio-monogram'
  | 'archival-index-plate'
  | 'editorial-letterpress'
  | 'bauhaus-grid'
  | 'kyoto-ma'
  | 'aperture-monograph'
  | 'moma-catalogue'
  | 'polaroid-specimen'
  | 'museum-mat'
  | 'airmail-stamp'
  | 'darkroom-film'
  | 'swiss-asymmetric'
  | 'tinted-passepartout'
  | 'museum-exhibition'
  | 'archival-frame'
  | 'gallery-magazine'
  | 'contact-film'
  | 'polaroid-archive'
  | 'minimal-hairline'
  | 'leica-folio'
  | 'exhibition-placard';

export type ZinePostcardArchitecture =
  | 'current-spread'
  | 'folio-monogram'
  | 'archival-index-plate'
  | 'editorial-letterpress'
  | 'bauhaus-grid'
  | 'kyoto-ma'
  | 'aperture-monograph'
  | 'moma-catalogue'
  | 'polaroid-specimen'
  | 'gallery-plinth'
  | 'swiss-index'
  | 'cinema-letterbox'
  | 'editorial-margin'
  | 'tinted-passepartout'
  | 'museum-exhibition-card'
  | 'archival-frame'
  | 'gallery-magazine'
  | 'contact-film-strip'
  | 'diptych-folio'
  | 'silent-border'
  | 'leica-folio'
  | 'exhibition-placard';

export interface ZinePostcardStyleSpec {
  readonly id: ZinePostcardStyleId;
  readonly architecture: ZinePostcardArchitecture;
  readonly label: string;
  readonly paperBg: string;
  readonly inkPrimary: string;
  readonly inkSecondary: string;
  readonly inkMuted: string;
  readonly borderColor: string;
  readonly isDark: boolean;
}

export const ZINE_POSTCARD_STYLES: ReadonlyArray<ZinePostcardStyleSpec> = [
  {
    id: 'current-spread',
    architecture: 'current-spread',
    label: '当前画册版式',
    paperBg: '#F4F1EA',
    inkPrimary: '#171614',
    inkSecondary: '#5D5A54',
    inkMuted: '#8D8981',
    borderColor: 'rgba(23, 22, 20, 0.14)',
    isDark: false,
  },
  {
    id: 'folio-monogram',
    architecture: 'folio-monogram',
    label: '专著大序数',
    paperBg: '#F6F3EC',
    inkPrimary: '#151412',
    inkSecondary: '#59554E',
    inkMuted: '#8D8880',
    borderColor: 'rgba(21, 20, 18, 0.20)',
    isDark: false,
  },
  {
    id: 'archival-index-plate',
    architecture: 'archival-index-plate',
    label: '博物测绘图版',
    paperBg: '#F4F3EE',
    inkPrimary: '#141514',
    inkSecondary: '#545753',
    inkMuted: '#878B85',
    borderColor: 'rgba(20, 21, 20, 0.22)',
    isDark: false,
  },
  {
    id: 'editorial-letterpress',
    architecture: 'editorial-letterpress',
    label: '偏心活版信笺',
    paperBg: '#F8F5EE',
    inkPrimary: '#181613',
    inkSecondary: '#5E5A53',
    inkMuted: '#928D84',
    borderColor: 'rgba(24, 22, 19, 0.16)',
    isDark: false,
  },
  {
    id: 'bauhaus-grid',
    architecture: 'bauhaus-grid',
    label: '包豪斯标尺网格',
    paperBg: '#F4F1EA',
    inkPrimary: '#141413',
    inkSecondary: '#55524C',
    inkMuted: '#88837B',
    borderColor: 'rgba(20, 20, 19, 0.22)',
    isDark: false,
  },
  {
    id: 'kyoto-ma',
    architecture: 'kyoto-ma',
    label: '京都间画集',
    paperBg: '#F6F3EC',
    inkPrimary: '#191816',
    inkSecondary: '#5F5B54',
    inkMuted: '#928D85',
    borderColor: 'rgba(25, 24, 22, 0.16)',
    isDark: false,
  },
  {
    id: 'aperture-monograph',
    architecture: 'aperture-monograph',
    label: '摄影专刊跨页',
    paperBg: '#F2F3F5',
    inkPrimary: '#121315',
    inkSecondary: '#545861',
    inkMuted: '#878D97',
    borderColor: 'rgba(18, 19, 21, 0.18)',
    isDark: false,
  },
  {
    id: 'moma-catalogue',
    architecture: 'moma-catalogue',
    label: 'MoMA 策展目录',
    paperBg: '#F5F4F0',
    inkPrimary: '#131312',
    inkSecondary: '#575550',
    inkMuted: '#89867F',
    borderColor: 'rgba(19, 19, 18, 0.22)',
    isDark: false,
  },
  {
    id: 'polaroid-specimen',
    architecture: 'polaroid-specimen',
    label: '典藏标本相纸',
    paperBg: '#F7F4ED',
    inkPrimary: '#181614',
    inkSecondary: '#5D5952',
    inkMuted: '#8F8A81',
    borderColor: 'rgba(24, 22, 20, 0.18)',
    isDark: false,
  },
  {
    id: 'museum-mat',
    architecture: 'gallery-plinth',
    label: '美术馆展签',
    paperBg: '#F4F1EA',
    inkPrimary: '#171614',
    inkSecondary: '#5D5A54',
    inkMuted: '#8D8981',
    borderColor: 'rgba(23, 22, 20, 0.16)',
    isDark: false,
  },
  {
    id: 'airmail-stamp',
    architecture: 'swiss-index',
    label: '瑞士双栏网格',
    paperBg: '#F6F2E9',
    inkPrimary: '#1A1815',
    inkSecondary: '#5B564E',
    inkMuted: '#8F897F',
    borderColor: 'rgba(26, 24, 21, 0.24)',
    isDark: false,
  },
  {
    id: 'darkroom-film',
    architecture: 'cinema-letterbox',
    label: '电影宽幅信箱',
    paperBg: '#0E0F12',
    inkPrimary: '#F3F3EF',
    inkSecondary: 'rgba(243, 243, 239, 0.68)',
    inkMuted: 'rgba(243, 243, 239, 0.42)',
    borderColor: 'rgba(255, 255, 255, 0.16)',
    isDark: true,
  },
  {
    id: 'swiss-asymmetric',
    architecture: 'editorial-margin',
    label: '偏心竖栏注脚',
    paperBg: '#F7F8FA',
    inkPrimary: '#141517',
    inkSecondary: '#585C64',
    inkMuted: '#8A8F98',
    borderColor: 'rgba(20, 21, 23, 0.15)',
    isDark: false,
  },
  {
    id: 'tinted-passepartout',
    architecture: 'tinted-passepartout',
    label: '作品借色卡纸',
    paperBg: '#F3F1EC',
    inkPrimary: '#171614',
    inkSecondary: '#5B5852',
    inkMuted: '#8A867F',
    borderColor: 'rgba(23, 22, 20, 0.14)',
    isDark: false,
  },
  {
    id: 'museum-exhibition',
    architecture: 'museum-exhibition-card',
    label: '美术馆纪念卡',
    paperBg: '#F6F4EF',
    inkPrimary: '#151412',
    inkSecondary: '#59554E',
    inkMuted: '#8D8880',
    borderColor: 'rgba(21, 20, 18, 0.18)',
    isDark: false,
  },
  {
    id: 'archival-frame',
    architecture: 'archival-frame',
    label: '博物馆双框档案',
    paperBg: '#F4F1EA',
    inkPrimary: '#171614',
    inkSecondary: '#5B5750',
    inkMuted: '#8E8A82',
    borderColor: 'rgba(23, 22, 20, 0.22)',
    isDark: false,
  },
  {
    id: 'gallery-magazine',
    architecture: 'gallery-magazine',
    label: '艺术画报大扉页',
    paperBg: '#F7F5F0',
    inkPrimary: '#161513',
    inkSecondary: '#595650',
    inkMuted: '#8B8780',
    borderColor: 'rgba(22, 21, 19, 0.18)',
    isDark: false,
  },
  {
    id: 'contact-film',
    architecture: 'contact-film-strip',
    label: '暗房胶片印样',
    paperBg: '#121316',
    inkPrimary: '#F3F3EF',
    inkSecondary: 'rgba(243, 243, 239, 0.68)',
    inkMuted: 'rgba(243, 243, 239, 0.44)',
    borderColor: 'rgba(255, 255, 255, 0.18)',
    isDark: true,
  },
  {
    id: 'polaroid-archive',
    architecture: 'diptych-folio',
    label: '双联画册页',
    paperBg: '#FAF8F4',
    inkPrimary: '#1C1B19',
    inkSecondary: '#64605A',
    inkMuted: '#99948B',
    borderColor: 'rgba(28, 27, 25, 0.12)',
    isDark: false,
  },
  {
    id: 'minimal-hairline',
    architecture: 'silent-border',
    label: '纯画幅印记',
    paperBg: '#F2F4F6',
    inkPrimary: '#131518',
    inkSecondary: '#555B64',
    inkMuted: '#888F9A',
    borderColor: 'rgba(19, 21, 24, 0.22)',
    isDark: false,
  },
  {
    id: 'leica-folio',
    architecture: 'leica-folio',
    label: '徕卡横幅画册',
    paperBg: '#F5F2EB',
    inkPrimary: '#151412',
    inkSecondary: '#5B5852',
    inkMuted: '#8E8980',
    borderColor: 'rgba(21, 20, 18, 0.20)',
    isDark: false,
  },
  {
    id: 'exhibition-placard',
    architecture: 'exhibition-placard',
    label: '画廊横幅展签',
    paperBg: '#F6F4EF',
    inkPrimary: '#161513',
    inkSecondary: '#595650',
    inkMuted: '#8B8780',
    borderColor: 'rgba(22, 21, 19, 0.18)',
    isDark: false,
  },
] as const;

export function getNextPostcardStyle(currentId: ZinePostcardStyleId): ZinePostcardStyleSpec {
  const idx = ZINE_POSTCARD_STYLES.findIndex((item) => item.id === currentId);
  const nextIdx = idx < 0 ? 0 : (idx + 1) % ZINE_POSTCARD_STYLES.length;
  return ZINE_POSTCARD_STYLES[nextIdx] ?? ZINE_POSTCARD_STYLES[0];
}

export function getPostcardStyleById(id: ZinePostcardStyleId): ZinePostcardStyleSpec {
  return ZINE_POSTCARD_STYLES.find((item) => item.id === id) ?? ZINE_POSTCARD_STYLES[0];
}

export type ZineAspectClass = 'portrait' | 'square' | 'landscape' | 'panoramic';

export interface ZineImageAsset {
  id: number;
  ipId: number;
  mediaType?: 'image' | 'video' | string | null;
  originalFilename?: string | null;
  originalFileUri: string;
  thumbnailFileUri?: string | null;
  coverThumbnailFileUri?: string | null;
  width?: number | null;
  height?: number | null;
  fileSize?: number | null;
  mimeType?: string | null;
  dominantHex?: string | null;
  paletteJson?: string | null;
  cldL?: string | null;
  note?: string | null;
  notes?: string | null;
  isFavorite?: boolean;
  createdAt?: string | null;
  sourceOrder?: number | null;
}

export interface ZinePage {
  /** Stable key for single-.map() rendering; never derived from transient array index alone. */
  pageId: string;
  pageNumber: number;
  template: ZinePageTemplate;
  images: ZineImageAsset[];
  /** For `paired-dialogue` / `row-justified-23`: side-by-side vs vertically stacked. */
  orientationVariant?: 'horizontal' | 'vertical';
  /** Pre-solved BSP binary split tree for 0%-crop multi-image spreads. */
  bspTopology?: BspTopologyId;
  /** Optional explicit high-density editorial architecture assigned/cycled for this Zine spread. */
  editorialArchitecture?: ZinePostcardArchitecture;
  /** Tracks cycled layout signatures on this page so "换一换" cycles cleanly without immediate repeats. */
  visitedTemplateSigs?: string[];
  /** Editorial plate code such as `PLATE 04` or `PLATE 04–05`. */
  plateLabel: string;
  /** Derived 3-5 color accent hex dots for archival margin decoration. */
  accentHexes: string[];
  /** 4-axis compositional frame mount, negative-space blocks & vector ornaments. */
  composition?: ZinePageCompositionSpec;
}

export type ZineEditionMode = 'volume' | 'mix';

export interface ZineVolumeSummary {
  volumeIndex: number;
  label: string;
  coverImage: ZineImageAsset;
  dateRangeLabel: string;
  paletteHexes: string[];
  imageCount: number;
  startIndex: number;
  endIndex: number;
}

export interface ZineBook {
  ipName: string;
  seed: number;
  editionId: ZineEditionId;
  editionMode: ZineEditionMode;
  volumeIndex: number;
  volumeCount: number;
  totalEligibleImages: number;
  volumeImageCount: number;
  dateRangeLabel: string;
  bookPaletteHexes: string[];
  pages: ZinePage[];
}

export interface BuildZineBookInput {
  ipName: string;
  images: ReadonlyArray<ZineImageAsset>;
  coverImageId?: number | null;
  seed?: number;
  editionId?: ZineEditionId;
  editionMode?: ZineEditionMode;
  volumeIndex?: number;
  /** When true on multi-volume IPs, samples a fresh seeded 54-image edition across all eligible works. */
  shuffleAcrossLibrary?: boolean;
  maxImagesPerVolume?: number;
}

export function filterZineEligibleImages<T extends ZineImageAsset>(images: ReadonlyArray<T>): T[] {
  return images.filter((item) => item.mediaType !== 'video');
}

export function classifyZineAspect(width?: number | null, height?: number | null): ZineAspectClass {
  const w = typeof width === 'number' && width > 0 ? width : 4;
  const h = typeof height === 'number' && height > 0 ? height : 5;
  const ratio = w / h;
  if (ratio >= 1.65) {
    return 'panoramic';
  }
  if (ratio >= 1.15) {
    return 'landscape';
  }
  if (ratio <= 0.86) {
    return 'portrait';
  }
  return 'square';
}

function aggregateBookPalette(images: ReadonlyArray<ZineImageAsset>, maxColors = 5): string[] {
  const counts = new Map<string, number>();
  for (const img of images) {
    for (const hex of extractAssetHexPalette(img, 3)) {
      counts.set(hex, (counts.get(hex) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, maxColors)
    .map(([hex]) => hex);
}

function formatYearMonth(iso?: string | null): string | null {
  if (!iso) return null;
  const match = /^(\d{4})-(\d{2})/.exec(iso.trim());
  if (!match) return null;
  return `${match[1]}.${match[2]}`;
}

function computeDateRangeLabel(images: ReadonlyArray<ZineImageAsset>): string {
  const dates = images
    .map((img) => formatYearMonth(img.createdAt))
    .filter((value): value is string => value !== null)
    .sort();
  if (dates.length === 0) {
    return 'ARCHIVE EDITION';
  }
  const first = dates[0];
  const last = dates[dates.length - 1];
  return first === last ? first : `${first} — ${last}`;
}

function padTwo(value: number): string {
  return String(Math.max(0, value)).padStart(2, '0');
}

export function sortImagesForDeterministicVolumes(
  images: ReadonlyArray<ZineImageAsset>,
): ZineImageAsset[] {
  return [...images].sort((a, b) => {
    const ta = a.createdAt ? Date.parse(a.createdAt) : 0;
    const tb = b.createdAt ? Date.parse(b.createdAt) : 0;
    const safeTa = Number.isFinite(ta) ? ta : 0;
    const safeTb = Number.isFinite(tb) ? tb : 0;
    if (safeTb !== safeTa) return safeTb - safeTa;
    return b.id - a.id;
  });
}

/**
 * Slices a large collection into deterministic, non-overlapping, zero-omission chronological volumes
 * (54 images per volume by default) so every image belongs to one stable volume (`VOL.01`, `VOL.02`, ...).
 */
export function buildZineVolumeSummaries(
  images: ReadonlyArray<ZineImageAsset>,
  maxImagesPerVolume = ZINE_MAX_IMAGES_PER_VOLUME,
): ZineVolumeSummary[] {
  const cap = Math.max(12, Math.min(60, Math.floor(maxImagesPerVolume)));
  const eligible = sortImagesForDeterministicVolumes(filterZineEligibleImages(images));
  if (eligible.length === 0) return [];
  const count = Math.ceil(eligible.length / cap);
  const summaries: ZineVolumeSummary[] = [];
  for (let v = 0; v < count; v += 1) {
    const startIndex = v * cap;
    const slice = eligible.slice(startIndex, startIndex + cap);
    if (slice.length === 0) continue;
    const coverImage = slice.find((img) => Boolean(img.isFavorite)) ?? slice[0];
    summaries.push({
      volumeIndex: v,
      label: `VOL.${padTwo(v + 1)}`,
      coverImage,
      dateRangeLabel: computeDateRangeLabel(slice),
      paletteHexes: aggregateBookPalette(slice, 4),
      imageCount: slice.length,
      startIndex,
      endIndex: startIndex + slice.length,
    });
  }
  return summaries;
}

export function buildZineBook(input: BuildZineBookInput): ZineBook {
  const cap = Math.max(12, Math.min(60, Math.floor(input.maxImagesPerVolume ?? ZINE_MAX_IMAGES_PER_VOLUME)));
  const eligible = sortImagesForDeterministicVolumes(filterZineEligibleImages(input.images));
  const totalEligibleImages = eligible.length;
  const volumeCount = Math.max(1, Math.ceil(totalEligibleImages / cap));
  const safeVolumeIndex = Math.max(0, Math.min(volumeCount - 1, Math.floor(input.volumeIndex ?? 0)));
  const editionMode: ZineEditionMode =
    input.editionMode ?? (input.shuffleAcrossLibrary ? 'mix' : 'volume');
  const seed = Math.floor(input.seed ?? 0);
  const editionId: ZineEditionId =
    input.editionId ?? selectEditionForSession(seed + safeVolumeIndex * 13);
  const rng = createSeededRng((seed + 1) * 2654435761 + (safeVolumeIndex + 1) * 40503);

  if (totalEligibleImages === 0) {
    return {
      ipName: input.ipName,
      seed,
      editionId,
      editionMode,
      volumeIndex: 0,
      volumeCount: 1,
      totalEligibleImages: 0,
      volumeImageCount: 0,
      dateRangeLabel: 'ARCHIVE EDITION',
      bookPaletteHexes: [],
      pages: [],
    };
  }

  const allFeatures = eligible.map((img) => extractCurationFeatures(img));

  let selectedFeatures: typeof allFeatures;
  if (totalEligibleImages <= cap) {
    selectedFeatures = allFeatures;
  } else if (editionMode === 'mix') {
    const pool =
      safeVolumeIndex > 0
        ? [
            ...allFeatures.slice((safeVolumeIndex * cap) % allFeatures.length),
            ...allFeatures.slice(0, (safeVolumeIndex * cap) % allFeatures.length),
          ]
        : allFeatures;
    selectedFeatures = sampleDiverseEdition(pool, cap, seed + safeVolumeIndex * 97, rng);
    if (input.coverImageId != null && !selectedFeatures.some((f) => f.asset.id === input.coverImageId)) {
      const explicitFeature = allFeatures.find((f) => f.asset.id === input.coverImageId);
      if (explicitFeature) {
        selectedFeatures = [explicitFeature, ...selectedFeatures.slice(0, cap - 1)];
      }
    }
  } else {
    const start = safeVolumeIndex * cap;
    selectedFeatures = allFeatures.slice(start, start + cap);
  }

  const coverIndex = selectCuratedCover(selectedFeatures, input.coverImageId, rng);
  const coverFeature = selectedFeatures[coverIndex] ?? selectedFeatures[0];
  const restFeatures = selectedFeatures.filter((_, idx) => idx !== coverIndex);

  const orderedBodyFeatures =
    seed > 0 ? orderBodyWithArcAndSoftmax(restFeatures, rng) : restFeatures;

  const pages: ZinePage[] = [];
  let plateCounter = 1;

  // Page 1: Cover Colophon
  const coverAspect = resolveSafeAspectRatio(coverFeature.asset.width, coverFeature.asset.height);
  pages.push({
    pageId: `zine-v${safeVolumeIndex}-s${seed}-cover-${coverFeature.asset.id}`,
    pageNumber: 1,
    template: 'colophon-cover',
    images: [coverFeature.asset],
    bspTopology: 'solo',
    plateLabel: `COVER · VOL.${padTwo(safeVolumeIndex + 1)}`,
    accentHexes: extractAssetHexPalette(coverFeature.asset, 4),
    composition: composePageVisualSpec({
      editionId,
      template: 'colophon-cover',
      pageIndex: 0,
      primaryAspect: coverAspect,
      imageCount: 1,
      seed,
    }),
  });

  if (orderedBodyFeatures.length === 0) {
    pages.push({
      pageId: `zine-v${safeVolumeIndex}-s${seed}-solo-${coverFeature.asset.id}`,
      pageNumber: 2,
      template: 'optical-mat-solo',
      images: [coverFeature.asset],
      bspTopology: 'solo',
      plateLabel: 'PLATE 01',
      accentHexes: extractAssetHexPalette(coverFeature.asset, 3),
      composition: composePageVisualSpec({
        editionId,
        template: 'optical-mat-solo',
        pageIndex: 1,
        primaryAspect: coverAspect,
        imageCount: 1,
        seed,
      }),
    });
  } else {
    // Reserve one 4-6 image Contact Sheet spread on richer libraries (>= 14 body images)
    let contactSheetAssets: ZineImageAsset[] = [];
    let bodyForCuration = orderedBodyFeatures;
    if (orderedBodyFeatures.length >= 14 && (editionId === 'swiss-archive' || editionId === 'poetic-magazine' || seed % 2 === 1)) {
      const sheetCount = orderedBodyFeatures.length >= 20 ? 6 : 4;
      const startIdx = Math.max(3, Math.floor(orderedBodyFeatures.length * 0.52));
      const sliceEnd = Math.min(orderedBodyFeatures.length, startIdx + sheetCount);
      if (sliceEnd - startIdx >= 4) {
        contactSheetAssets = orderedBodyFeatures.slice(startIdx, sliceEnd).map((f) => f.asset);
        bodyForCuration = [
          ...orderedBodyFeatures.slice(0, startIdx),
          ...orderedBodyFeatures.slice(sliceEnd),
        ];
      }
    }

    const spreads = curateBodySpreads(bodyForCuration, rng);

    // Incrementally weave 4 gallery-grade spread extensions while preserving all 16 legacy templates
    const CHAPTER_TITLES = [
      { title: '序章 · 光色纪', subtitle: 'CHAPTER I · CHROMATIC STUDY' },
      { title: '二章 · 留白间', subtitle: 'CHAPTER II · QUIET INTERVALS' },
    ];
    const isDenseSpread = (p: ZinePage | undefined) =>
      Boolean(p && p.template !== 'chapter-opener' && p.images.length > 1);
    const shouldInsertChapters = orderedBodyFeatures.length >= 12 && editionId !== 'classic-minimal';
    // Find clean solo-adjacent anchor for Chapter II near midpoint
    const midIdx = Math.floor(spreads.length * 0.5);
    let chapter2At = -1;
    if (shouldInsertChapters && spreads.length >= 6) {
      for (let d = 0; d < spreads.length; d += 1) {
        for (const cand of [midIdx + d, midIdx - d]) {
          if (cand >= 2 && cand < spreads.length - 1 && spreads[cand].items.length === 1) {
            chapter2At = cand;
            break;
          }
        }
        if (chapter2At >= 0) break;
      }
    }

    const pushChapterOpener = (chapterIdx: number, sampleAssets: ZineImageAsset[]) => {
      const metaCopy = CHAPTER_TITLES[chapterIdx] ?? CHAPTER_TITLES[0];
      const previews = sampleAssets.slice(0, 4);
      const swatches = aggregateBookPalette(previews.length > 0 ? previews : [coverFeature.asset], 5);
      const chapterMeta: ZineChapterOpenerMeta = {
        ordinal: padTwo(chapterIdx + 1),
        romanOrdinal: toRomanOrdinal(chapterIdx + 1),
        title: metaCopy.title,
        subtitle: metaCopy.subtitle,
        swatchHexes: swatches,
        previewIds: previews.map((p) => p.id),
      };
      pages.push({
        pageId: `zine-v${safeVolumeIndex}-s${seed}-chapter-${chapterIdx + 1}`,
        pageNumber: pages.length + 1,
        template: 'chapter-opener',
        images: previews,
        bspTopology: 'solo',
        plateLabel: `CHAPTER ${padTwo(chapterIdx + 1)}`,
        accentHexes: swatches,
        composition: composePageVisualSpec({
          editionId,
          template: 'chapter-opener',
          pageIndex: pages.length,
          primaryAspect: 1,
          imageCount: previews.length,
          seed,
          chapterMeta,
        }),
      });
    };

    // Open with Chapter I whenever spreads[0] + spreads[1] aren't both multi-image dense spreads
    if (
      shouldInsertChapters &&
      !(spreads[0]?.items.length > 1 && (spreads[1]?.items.length ?? 0) > 1)
    ) {
      pushChapterOpener(0, bodyForCuration.slice(0, 4).map((f) => f.asset));
    }

    let insertedChapter2 = false;
    let fullBleedCount = 0;
    let detailStudyCount = 0;
    let galleryBaselineCount = 0;
    let lastWasSpecial = false;
    let insertedContactSheet = false;

    for (let sIdx = 0; sIdx < spreads.length; sIdx += 1) {
      if (
        shouldInsertChapters &&
        !insertedChapter2 &&
        chapter2At > 0 &&
        sIdx >= chapter2At &&
        !isDenseSpread(pages[pages.length - 1]) &&
        !(spreads[sIdx].items.length > 1 && (spreads[sIdx + 1]?.items.length ?? 0) > 1)
      ) {
        insertedChapter2 = true;
        pushChapterOpener(1, spreads.slice(sIdx, sIdx + 3).flatMap((sp) => sp.items.map((it) => it.asset)));
      }
      const prevWasBreather =
        pages.length === 0 ||
        pages[pages.length - 1].images.length <= 1 ||
        pages[pages.length - 1].template === 'chapter-opener';
      const nextIsBreather = spreads[sIdx].items.length <= 1;
      if (
        !insertedContactSheet &&
        contactSheetAssets.length >= 4 &&
        sIdx >= Math.floor(spreads.length * 0.45) &&
        prevWasBreather &&
        nextIsBreather
      ) {
        insertedContactSheet = true;
        const startPlate = plateCounter;
        const endPlate = plateCounter + contactSheetAssets.length - 1;
        plateCounter += contactSheetAssets.length;
        pages.push({
          pageId: `zine-v${safeVolumeIndex}-s${seed}-contact-${contactSheetAssets.map((g) => g.id).join('_')}`,
          pageNumber: pages.length + 1,
          template: 'contact-sheet',
          images: contactSheetAssets,
          bspTopology: 'solo',
          plateLabel: `CONTACT ${padTwo(startPlate)}–${padTwo(endPlate)}`,
          accentHexes: aggregateBookPalette(contactSheetAssets, 5),
          composition: composePageVisualSpec({
            editionId,
            template: 'contact-sheet',
            pageIndex: pages.length,
            primaryAspect: 1,
            imageCount: contactSheetAssets.length,
            seed,
          }),
        });
      }

      const spread = spreads[sIdx];
      const imgs = spread.items.map((f) => f.asset);
      const startPlate = plateCounter;
      const endPlate = plateCounter + imgs.length - 1;
      plateCounter += imgs.length;

      let chosenTemplate: ZinePageTemplate = spread.template;
      const primaryAspect = resolveSafeAspectRatio(imgs[0]?.width, imgs[0]?.height);
      const isExtremeAspect = primaryAspect < 0.42 || primaryAspect > 2.4;

      if (!lastWasSpecial && editionId !== 'classic-minimal') {
        if (imgs.length === 1 && !isExtremeAspect) {
          const roll = (seed + sIdx * 29 + imgs[0].id) % 10;
          if (fullBleedCount < 2 && roll === 1 && (editionId === 'poetic-magazine' || editionId === 'modern-museum')) {
            chosenTemplate = 'full-bleed-edge';
            fullBleedCount += 1;
            lastWasSpecial = true;
          } else if (detailStudyCount < 2 && roll === 4 && (editionId === 'poetic-magazine' || editionId === 'modern-museum' || editionId === 'swiss-archive')) {
            chosenTemplate = 'detail-study';
            detailStudyCount += 1;
            lastWasSpecial = true;
          } else if (roll === 7 || roll === 8) {
            chosenTemplate = 'asymmetric-editorial';
            lastWasSpecial = true;
          }
        } else if ((imgs.length === 2 || imgs.length === 3) && galleryBaselineCount < 3) {
          const roll = (seed + sIdx * 17 + imgs[0].id) % 5;
          if (roll === 0 || (editionId === 'modern-museum' && roll === 2)) {
            chosenTemplate = 'gallery-baseline';
            galleryBaselineCount += 1;
            lastWasSpecial = true;
          }
        }
      } else {
        lastWasSpecial = false;
      }

      const pageIndex = pages.length;
      pages.push({
        pageId: `zine-v${safeVolumeIndex}-s${seed}-${chosenTemplate}-${imgs.map((g) => g.id).join('_')}`,
        pageNumber: pageIndex + 1,
        template: chosenTemplate,
        images: imgs,
        orientationVariant: spread.orientationVariant,
        bspTopology: spread.bspTopology,
        plateLabel:
          imgs.length === 1
            ? `PLATE ${padTwo(startPlate)}`
            : `PLATE ${padTwo(startPlate)}–${padTwo(endPlate)}`,
        accentHexes:
          imgs.length === 1
            ? extractAssetHexPalette(imgs[0], 3)
            : aggregateBookPalette(imgs, 4),
        composition: composePageVisualSpec({
          editionId,
          template: chosenTemplate,
          pageIndex,
          primaryAspect,
          imageCount: imgs.length,
          seed,
        }),
      });
    }

    if (!insertedContactSheet && contactSheetAssets.length >= 4) {
      const startPlate = plateCounter;
      const endPlate = plateCounter + contactSheetAssets.length - 1;
      plateCounter += contactSheetAssets.length;
      const contactPage: ZinePage = {
        pageId: `zine-v${safeVolumeIndex}-s${seed}-contact-${contactSheetAssets.map((g) => g.id).join('_')}`,
        pageNumber: pages.length + 1,
        template: 'contact-sheet',
        images: contactSheetAssets,
        bspTopology: 'solo',
        plateLabel: `CONTACT ${padTwo(startPlate)}–${padTwo(endPlate)}`,
        accentHexes: aggregateBookPalette(contactSheetAssets, 5),
        composition: composePageVisualSpec({
          editionId,
          template: 'contact-sheet',
          pageIndex: pages.length,
          primaryAspect: 1,
          imageCount: contactSheetAssets.length,
          seed,
        }),
      };
      // Insert after a solo breather if tail already ends with dense spreads
      const insertAt = pages.findIndex(
        (p, idx) =>
          idx >= 1 &&
          p.images.length <= 1 &&
          (pages[idx + 1]?.images.length ?? 0) <= 1,
      );
      if (insertAt >= 1) {
        pages.splice(insertAt + 1, 0, contactPage);
      } else {
        pages.push(contactPage);
      }
    }
  }

  const selectedAssets = selectedFeatures.map((f) => f.asset);
  const bookPaletteHexes = aggregateBookPalette(selectedAssets, 5);
  const dateRangeLabel = computeDateRangeLabel(selectedAssets);
  pages.push({
    pageId: `zine-v${safeVolumeIndex}-s${seed}-colophon-end`,
    pageNumber: pages.length + 1,
    template: 'colophon-end',
    images: [],
    plateLabel: `COLOPHON · VOL.${padTwo(safeVolumeIndex + 1)}`,
    accentHexes: bookPaletteHexes,
    composition: composePageVisualSpec({
      editionId,
      template: 'colophon-end',
      pageIndex: pages.length,
      primaryAspect: 1,
      imageCount: 0,
      seed,
    }),
  });

  // Assign high-density editorial architectures across the entire book using:
  // Aspect-Affinity + Seeded Deck/Bag Shuffle (every architecture appears) + 3-page Anti-Repeat window.
  const assignedPages = assignCuratedEditorialArchitectures(pages, rng);

  return {
    ipName: input.ipName,
    seed,
    editionId,
    editionMode,
    volumeIndex: safeVolumeIndex,
    volumeCount,
    totalEligibleImages,
    volumeImageCount: selectedAssets.length,
    dateRangeLabel,
    bookPaletteHexes,
    pages: assignedPages,
  };
}

/**
 * Reconciles an open ZineBook after returning from ImageViewerScreen (`useOnRouteResume`):
 * - Updates surviving image records (notes, favorite status, filename).
 * - Removes deleted images cleanly without resetting the entire reader unless empty.
 * - Clamps `currentPageIndex` safely into the reconciled page range.
 */
export function reconcileZineBookAfterResume(
  book: ZineBook,
  survivingById: ReadonlyMap<number, ZineImageAsset>,
  currentPageIndex: number,
): { book: ZineBook; nextPageIndex: number; removedCount: number } {
  const seenIds = new Set<number>();
  let removedCount = 0;

  const updatedPages: ZinePage[] = [];
  for (const page of book.pages) {
    if (page.template === 'colophon-end' || page.template === 'chapter-opener') {
      if (page.template === 'chapter-opener') {
        const survivingPreviews: ZineImageAsset[] = [];
        for (const img of page.images) {
          const live = survivingById.get(img.id);
          if (live) {
            survivingPreviews.push(live);
          }
        }
        updatedPages.push({ ...page, images: survivingPreviews });
      } else {
        updatedPages.push(page);
      }
      continue;
    }

    const survivingPageImages: ZineImageAsset[] = [];
    for (const img of page.images) {
      const live = survivingById.get(img.id);
      if (live) {
        survivingPageImages.push(live);
        seenIds.add(live.id);
      } else {
        removedCount += 1;
      }
    }

    if (survivingPageImages.length === 0) {
      continue;
    }

    // Downgrade multi-image spread gracefully if a sibling was deleted
    let nextTemplate = page.template;
    let nextTopology = page.bspTopology;
    if (
      survivingPageImages.length === 1 &&
      (page.template === 'staggered-diptych' ||
        page.template === 'paired-dialogue' ||
        page.template === 'anchor-satellite' ||
        page.template === 'row-justified-23' ||
        page.template === 'triptych-contact' ||
        page.template === 'triptych-strip' ||
        page.template === 'gallery-baseline' ||
        page.template === 'contact-sheet')
    ) {
      nextTemplate = 'optical-mat-solo';
      nextTopology = 'solo';
    } else if (
      survivingPageImages.length === 2 &&
      (page.template === 'triptych-contact' ||
        page.template === 'triptych-strip' ||
        page.template === 'contact-sheet')
    ) {
      nextTemplate = 'paired-dialogue';
      const ratios = survivingPageImages.map((img) => resolveSafeAspectRatio(img.width, img.height));
      nextTopology = rankFeasibleBspSolutions(ratios)[0]?.solution.topology ?? 'h-2';
    } else if (survivingPageImages.length === 3 && page.template === 'contact-sheet') {
      nextTemplate = 'triptych-contact';
      const ratios = survivingPageImages.map((img) => resolveSafeAspectRatio(img.width, img.height));
      nextTopology = rankFeasibleBspSolutions(ratios)[0]?.solution.topology ?? 'h-l-v2';
    }

    updatedPages.push({
      ...page,
      template: nextTemplate,
      bspTopology: nextTopology,
      images: survivingPageImages,
    });
  }

  // If all image pages were deleted, return empty book so caller closes cleanly
  const hasAnyImagePage = updatedPages.some((p) => p.images.length > 0);
  if (!hasAnyImagePage) {
    return {
      book: {
        ...book,
        volumeImageCount: 0,
        pages: [],
      },
      nextPageIndex: 0,
      removedCount,
    };
  }

  const renumberedPages = updatedPages.map((page, index) => ({
    ...page,
    pageNumber: index + 1,
  }));

  const nextPageIndex = Math.max(0, Math.min(renumberedPages.length - 1, currentPageIndex));
  return {
    book: {
      ...book,
      volumeImageCount: seenIds.size,
      pages: renumberedPages,
    },
    nextPageIndex,
    removedCount,
  };
}

/**
 * Cycles ONLY the given page to the next compatible high-scoring BSP / editorial template in place.
 * Preserves `pageId`, `pageNumber`, and `images` so flipping away and back retains the
 * user's chosen layout without jumping back to page 1.
 */
const RICH_SOLO_SPREAD_ARCHITECTURES: ReadonlyArray<ZinePostcardArchitecture> = [
  'bauhaus-grid',
  'kyoto-ma',
  'aperture-monograph',
  'moma-catalogue',
  'polaroid-specimen',
  'gallery-magazine',
  'archival-frame',
  'editorial-margin',
  'swiss-index',
  'museum-exhibition-card',
  'contact-film-strip',
  'cinema-letterbox',
];

const RICH_MULTI_SPREAD_ARCHITECTURES: ReadonlyArray<ZinePostcardArchitecture> = [
  'diptych-folio',
  'bauhaus-grid',
  'aperture-monograph',
  'kyoto-ma',
  'moma-catalogue',
  'polaroid-specimen',
  'gallery-magazine',
  'archival-frame',
  'editorial-margin',
  'swiss-index',
  'museum-exhibition-card',
  'contact-film-strip',
];

const DEDICATED_SPECIAL_TEMPLATES = new Set<ZinePageTemplate>([
  'colophon-cover',
  'cover-centered',
  'colophon-end',
  'chapter-opener',
  'contact-sheet',
  'detail-study',
  'full-bleed-edge',
]);

function scoreArchitectureAspectAffinity(
  arch: ZinePostcardArchitecture,
  imageCount: number,
  primaryRatio: number,
): number {
  if (imageCount >= 2) {
    // Wide 2-image pairs (e.g. twin 16:9) shine in generous vertical-stacked museum architectures
    if (imageCount === 2 && primaryRatio >= 1.18) {
      if (
        arch === 'aperture-monograph' ||
        arch === 'bauhaus-grid' ||
        arch === 'moma-catalogue' ||
        arch === 'diptych-folio' ||
        arch === 'gallery-magazine'
      ) {
        return 1.0;
      }
      if (arch === 'cinema-letterbox' || arch === 'polaroid-specimen') {
        return 0.86;
      }
      return 0.6;
    }
    if (arch === 'diptych-folio' || arch === 'bauhaus-grid' || arch === 'kyoto-ma' || arch === 'aperture-monograph') {
      return 1.0;
    }
    if (arch === 'moma-catalogue' || arch === 'polaroid-specimen' || arch === 'gallery-magazine') {
      return 0.85;
    }
    return 0.65;
  }
  if (primaryRatio >= 1.2) {
    // Landscape solo
    if (arch === 'aperture-monograph' || arch === 'cinema-letterbox' || arch === 'bauhaus-grid' || arch === 'moma-catalogue') {
      return 1.0;
    }
    if (arch === 'gallery-magazine' || arch === 'contact-film-strip') return 0.82;
    return 0.55;
  }
  if (primaryRatio <= 0.84) {
    // Portrait solo
    if (arch === 'kyoto-ma' || arch === 'editorial-margin' || arch === 'swiss-index' || arch === 'archival-frame') {
      return 1.0;
    }
    if (arch === 'bauhaus-grid' || arch === 'moma-catalogue') return 0.85;
    return 0.58;
  }
  // Square / near-square solo
  if (arch === 'polaroid-specimen' || arch === 'bauhaus-grid' || arch === 'kyoto-ma' || arch === 'moma-catalogue' || arch === 'gallery-magazine') {
    return 1.0;
  }
  return 0.72;
}

/**
 * Assigns every regular Zine spread a high-density editorial architecture using:
 * 1. Seeded deck/bag shuffle so all 12 top architectures rotate evenly without blind spots
 * 2. Aspect-ratio affinity bonus (landscape/portrait/square/multi-image harmony)
 * 3. Hard 3-page anti-repeat window so consecutive pages NEVER look repetitive
 */
function assignCuratedEditorialArchitectures(
  pages: ZinePage[],
  rng: () => number,
): ZinePage[] {
  let soloBag: ZinePostcardArchitecture[] = [...RICH_SOLO_SPREAD_ARCHITECTURES];
  let multiBag: ZinePostcardArchitecture[] = [...RICH_MULTI_SPREAD_ARCHITECTURES];
  const recentWindow: ZinePostcardArchitecture[] = [];

  return pages.map((page, idx) => {
    const renumbered = { ...page, pageNumber: idx + 1 };
    if (DEDICATED_SPECIAL_TEMPLATES.has(page.template) || page.images.length === 0) {
      return renumbered;
    }

    const isMulti = page.images.length >= 2;
    const fullPool = isMulti ? RICH_MULTI_SPREAD_ARCHITECTURES : RICH_SOLO_SPREAD_ARCHITECTURES;
    let bag = isMulti ? multiBag : soloBag;
    if (bag.length === 0) {
      bag = [...fullPool];
      if (isMulti) multiBag = bag;
      else soloBag = bag;
    }

    const primaryRatio = resolveSafeAspectRatio(page.images[0]?.width, page.images[0]?.height);
    const nonRecent = bag.filter((a) => !recentWindow.includes(a));
    const candidates = nonRecent.length > 0 ? nonRecent : bag;

    let bestArch = candidates[0];
    let bestScore = -Infinity;
    for (const arch of candidates) {
      const affinity = scoreArchitectureAspectAffinity(arch, page.images.length, primaryRatio);
      const score = affinity + rng() * 0.42;
      if (score > bestScore) {
        bestScore = score;
        bestArch = arch;
      }
    }

    const removeIdx = bag.indexOf(bestArch);
    if (removeIdx >= 0) {
      bag.splice(removeIdx, 1);
    }
    recentWindow.push(bestArch);
    if (recentWindow.length > 3) {
      recentWindow.shift();
    }

    return {
      ...renumbered,
      editorialArchitecture: bestArch,
    };
  });
}

export function resolveDefaultEditorialArchitectureForPage(
  page: Pick<ZinePage, 'images' | 'pageNumber' | 'template' | 'editorialArchitecture'>,
): ZinePostcardArchitecture {
  if (page.editorialArchitecture && page.editorialArchitecture !== 'current-spread') {
    if (page.editorialArchitecture === 'diptych-folio' && page.images.length < 2) {
      return 'museum-exhibition-card';
    }
    return page.editorialArchitecture;
  }
  if (page.template === 'contact-sheet' || page.images.length >= 4) {
    return 'contact-film-strip';
  }
  const pool =
    page.images.length >= 2 ? RICH_MULTI_SPREAD_ARCHITECTURES : RICH_SOLO_SPREAD_ARCHITECTURES;
  const seedHash = (page.images[0]?.id ?? 0) * 7 + (page.pageNumber ?? 1) * 3;
  return pool[Math.abs(seedHash) % pool.length] ?? 'museum-exhibition-card';
}

function nextRichEditorialArchitecture(page: ZinePage): ZinePostcardArchitecture {
  const pool =
    page.images.length >= 2 ? RICH_MULTI_SPREAD_ARCHITECTURES : RICH_SOLO_SPREAD_ARCHITECTURES;
  const current = resolveDefaultEditorialArchitectureForPage(page);
  const idx = pool.indexOf(current);
  return pool[(idx + 1 + pool.length) % pool.length] ?? pool[0];
}

export function cycleZinePageTemplate(page: ZinePage): ZinePage {
  if (
    page.template === 'colophon-end' ||
    page.template === 'chapter-opener' ||
    page.images.length === 0
  ) {
    return page;
  }

  const editionId = page.composition?.editionId ?? 'modern-museum';
  const primaryAspect = resolveSafeAspectRatio(page.images[0]?.width, page.images[0]?.height);
  const nextVariantIndex = (page.visitedTemplateSigs?.length ?? 0) + 1;
  const buildComp = (tpl: ZinePageTemplate) =>
    composePageVisualSpec({
      editionId,
      template: tpl,
      pageIndex: page.pageNumber,
      primaryAspect,
      imageCount: page.images.length,
      seed: page.images[0].id * 31 + page.pageNumber * 17,
      variantIndex: nextVariantIndex,
    });

  if (page.template === 'colophon-cover' || page.template === 'cover-centered') {
    const nextTpl: ZinePageTemplate =
      page.template === 'colophon-cover' ? 'cover-centered' : 'colophon-cover';
    return {
      ...page,
      template: nextTpl,
      bspTopology: 'solo',
      composition: buildComp(nextTpl),
    };
  }

  if (page.template === 'contact-sheet') {
    // Rotate frame mount & vector ornament combination in place for 4-6 image contact sheets
    return {
      ...page,
      visitedTemplateSigs: [...(page.visitedTemplateSigs ?? []), `contact:${nextVariantIndex}`],
      composition: buildComp('contact-sheet'),
    };
  }

  const currentSig = `${page.template}:${page.orientationVariant ?? ''}`;
  const visited = new Set(page.visitedTemplateSigs ?? []);
  visited.add(currentSig);

  if (page.images.length === 1) {
    const ranked = rankPageTemplateAlternatives(page, visited);
    const soloPool: ZinePageTemplate[] = [
      ...ranked.map((r) => r.template),
      'asymmetric-editorial',
      'detail-study',
      'full-bleed-edge',
    ];
    const deduped = [...new Set(soloPool)];
    const nextTpl =
      deduped.find((t) => t !== page.template && !visited.has(`${t}:`)) ??
      deduped.find((t) => t !== page.template) ??
      'optical-mat-solo';
    const allExplored = deduped.every((t) => visited.has(`${t}:`));
    return {
      ...page,
      template: nextTpl,
      orientationVariant: undefined,
      bspTopology: 'solo',
      editorialArchitecture: nextRichEditorialArchitecture(page),
      visitedTemplateSigs: allExplored ? [currentSig] : Array.from(visited),
      composition: buildComp(nextTpl),
    };
  }

  if (page.images.length === 2) {
    // Preserve clean diptych progression while adding gallery-baseline挂法 + fresh mount/block combos
    const ranked = rankPageTemplateAlternatives(page, visited);
    const preferredOrder: Array<{ template: ZinePageTemplate; variant?: 'horizontal' | 'vertical' }> = [
      { template: 'paired-dialogue', variant: 'horizontal' },
      { template: 'paired-dialogue', variant: 'vertical' },
      { template: 'gallery-baseline', variant: undefined },
      { template: 'row-justified-23', variant: ranked[0]?.bspTopology === 'v-2' ? 'vertical' : 'horizontal' },
      { template: 'anchor-satellite', variant: undefined },
      { template: 'staggered-diptych', variant: undefined },
    ];
    for (const item of preferredOrder) {
      const sig = `${item.template}:${item.variant ?? ''}`;
      if (sig !== currentSig && !visited.has(sig)) {
        const match = ranked.find((r) => r.template === item.template && r.orientationVariant === item.variant);
        const ratios = page.images.map((img) => resolveSafeAspectRatio(img.width, img.height));
        const bsp = match?.bspTopology ?? rankFeasibleBspSolutions(ratios)[0]?.solution.topology ?? 'h-2';
        return {
          ...page,
          template: item.template,
          orientationVariant: item.variant,
          bspTopology: bsp,
          editorialArchitecture: nextRichEditorialArchitecture(page),
          visitedTemplateSigs: Array.from(visited),
          composition: buildComp(item.template),
        };
      }
    }
    const fallback = ranked[0];
    const fallbackTpl = fallback?.template ?? 'paired-dialogue';
    return {
      ...page,
      template: fallbackTpl,
      orientationVariant: fallback?.orientationVariant ?? 'horizontal',
      bspTopology: fallback?.bspTopology ?? 'h-2',
      editorialArchitecture: nextRichEditorialArchitecture(page),
      visitedTemplateSigs: [currentSig],
      composition: buildComp(fallbackTpl),
    };
  }

  const ranked = rankPageTemplateAlternatives(page, visited);
  const trioPool: Array<{ template: ZinePageTemplate; orientationVariant?: 'horizontal' | 'vertical'; bspTopology?: ZinePage['bspTopology'] }> = [
    ...ranked,
    { template: 'gallery-baseline', orientationVariant: undefined, bspTopology: undefined },
  ];
  const next =
    trioPool.find((opt) => !visited.has(`${opt.template}:${opt.orientationVariant ?? ''}`)) ??
    trioPool[0];
  if (!next) {
    return page;
  }

  const allExplored = trioPool.every((opt) => visited.has(`${opt.template}:${opt.orientationVariant ?? ''}`));
  return {
    ...page,
    template: next.template,
    orientationVariant: next.orientationVariant,
    bspTopology: next.bspTopology,
    editorialArchitecture: nextRichEditorialArchitecture(page),
    visitedTemplateSigs: allExplored ? [currentSig] : Array.from(visited),
    composition: buildComp(next.template),
  };
}
