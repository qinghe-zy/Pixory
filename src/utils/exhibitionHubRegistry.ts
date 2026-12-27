/**
 * Declarative registry for the unified "策展展厅 (Exhibition Hub)" across both
 * Global Home Hub (semantic dual-section layout: 3 spatial + 4 archive) and
 * Single-IP Hub (60dp spectrum + 1 featured wide + 2x2 paired grid).
 * Pure TypeScript (zero RN runtime dependencies) so it can be unit-tested in Node.
 */

export type ExhibitionHubScope = 'global' | 'ip';
export type GlobalExhibitionPoolFilter = 'curated' | 'favorites' | 'portrait' | 'landscape';

export type ExhibitionHubModeId =
  | 'spotlight-corridor'
  | 'ambient-frame'
  | 'tabletop-scatter'
  | 'chromatic-constellation'
  | 'chromatic-harp'
  | 'photomosaic-zoom'
  | 'monograph-zine'
  | 'diptych-reader'
  | 'contact-sheet';

export type ExhibitionHubGroupId = 'immerse' | 'tactile' | 'optical';
export type ExhibitionHubSectionId = 'spatial' | 'archive';

export type ExhibitionHubGlyphType =
  | 'spotlight'
  | 'komorebi-clock'
  | 'scatter-deck'
  | 'constellation-map'
  | 'chromatic-harp'
  | 'photomosaic-grid'
  | 'monograph-folio'
  | 'diptych-spread'
  | 'contact-film';

export interface ExhibitionHubEntrySpec {
  readonly id: ExhibitionHubModeId;
  readonly group: ExhibitionHubGroupId;
  readonly section: ExhibitionHubSectionId;
  readonly title: string;
  readonly subtitle: string;
  readonly minImages: number;
  readonly glyphType: ExhibitionHubGlyphType;
  readonly isNew?: boolean;
}

export interface ResolvedExhibitionHubItem extends ExhibitionHubEntrySpec {
  readonly available: boolean;
  readonly isLastUsed: boolean;
  readonly disabledReason: string | null;
}

export interface ResolvedExhibitionHubSection {
  readonly id: ExhibitionHubSectionId;
  readonly title: string;
  readonly eyebrow: string;
  readonly items: ResolvedExhibitionHubItem[];
}

export const DEFAULT_EXHIBITION_HUB_MODE_ID: ExhibitionHubModeId = 'spotlight-corridor';

export const EXHIBITION_HUB_MODE_IDS: ReadonlyArray<ExhibitionHubModeId> = [
  'spotlight-corridor',
  'ambient-frame',
  'tabletop-scatter',
  'chromatic-constellation',
  'chromatic-harp',
  'photomosaic-zoom',
  'monograph-zine',
  'diptych-reader',
  'contact-sheet',
];

export const GLOBAL_EXHIBITION_FILTERS: ReadonlyArray<{
  id: GlobalExhibitionPoolFilter;
  label: string;
}> = [
  { id: 'curated', label: '精选连贯' },
  { id: 'favorites', label: '收藏' },
  { id: 'portrait', label: '竖幅' },
  { id: 'landscape', label: '横幅' },
];

export const EXHIBITION_CONSTELLATION_ENTRY: ExhibitionHubEntrySpec = {
  id: 'chromatic-constellation',
  group: 'optical',
  section: 'archive',
  title: '审美星图',
  subtitle: 'OKLab 光谱色彩宇宙',
  minImages: 1,
  glyphType: 'constellation-map',
};

export const EXHIBITION_ZINE_ENTRY: ExhibitionHubEntrySpec = {
  id: 'monograph-zine',
  group: 'optical',
  section: 'archive',
  title: '全库画册',
  subtitle: '跨 IP 精选装帧特辑',
  minImages: 1,
  glyphType: 'monograph-folio',
};

/** Curated 5 spatial/optical modes shared across IP Hub (1 wide + 2x2) and Global Hub. */
export const EXHIBITION_HUB_ENTRIES: ReadonlyArray<ExhibitionHubEntrySpec> = [
  {
    id: 'spotlight-corridor',
    group: 'immerse',
    section: 'spatial',
    title: '深夜暗廊',
    subtitle: '洗墙光影与美术馆切光',
    minImages: 1,
    glyphType: 'spotlight',
  },
  {
    id: 'ambient-frame',
    group: 'immerse',
    section: 'spatial',
    title: '木漏日桌搭',
    subtitle: '自然光影与极简时钟',
    minImages: 1,
    glyphType: 'komorebi-clock',
  },
  {
    id: 'tabletop-scatter',
    group: 'tactile',
    section: 'spatial',
    title: '散落相纸堆',
    subtitle: '桌面把玩与情绪板定格',
    minImages: 2,
    glyphType: 'scatter-deck',
  },
  {
    id: 'diptych-reader',
    group: 'optical',
    section: 'archive',
    title: '双联对页',
    subtitle: '左右跨页对比赏析',
    minImages: 2,
    glyphType: 'diptych-spread',
  },
  {
    id: 'contact-sheet',
    group: 'optical',
    section: 'archive',
    title: '光学接触表',
    subtitle: '35mm 暗房划选工作台',
    minImages: 1,
    glyphType: 'contact-film',
  },
  {
    id: 'chromatic-harp',
    group: 'optical',
    section: 'archive',
    title: '色带琴弦',
    subtitle: '拨弦巡览与基因年轮',
    minImages: 3,
    glyphType: 'chromatic-harp',
    isNew: true,
  },
  {
    id: 'photomosaic-zoom',
    group: 'immerse',
    section: 'spatial',
    title: '千图马赛克',
    subtitle: '宏微双境活体拼图',
    minImages: 6,
    glyphType: 'photomosaic-grid',
    isNew: true,
  },
];

export function normalizeExhibitionHubModeId(value: unknown): ExhibitionHubModeId | null {
  if (typeof value !== 'string') {
    return null;
  }
  if (value === 'tactile-artifact') {
    return DEFAULT_EXHIBITION_HUB_MODE_ID;
  }
  return (EXHIBITION_HUB_MODE_IDS as readonly string[]).includes(value)
    ? (value as ExhibitionHubModeId)
    : null;
}

function resolveEntry(
  entry: ExhibitionHubEntrySpec,
  safeCount: number,
  normalizedLast: ExhibitionHubModeId | null,
): ResolvedExhibitionHubItem {
  const available = safeCount >= entry.minImages;
  const disabledReason = available
    ? null
    : entry.minImages <= 1
      ? '需至少 1 张静图'
      : `需至少 ${entry.minImages} 张静图`;
  return {
    ...entry,
    available,
    isLastUsed: available && normalizedLast === entry.id,
    disabledReason,
  };
}

/**
 * Resolves the 7 IP exhibition hub cards against the current static-image count and last-used mode.
 */
export function resolveExhibitionHubItems(
  staticImageCount: number,
  lastUsedId: ExhibitionHubModeId | null | undefined,
): ResolvedExhibitionHubItem[] {
  const safeCount = Number.isFinite(staticImageCount) ? Math.max(0, Math.floor(staticImageCount)) : 0;
  const normalizedLast = normalizeExhibitionHubModeId(lastUsedId);
  return EXHIBITION_HUB_ENTRIES.map((entry) => resolveEntry(entry, safeCount, normalizedLast));
}

/**
 * Resolves the single-IP compact 60dp Constellation spectrum bar entry.
 */
export function resolveIpConstellationHubItem(
  staticImageCount: number,
  lastUsedId: ExhibitionHubModeId | null | undefined,
): ResolvedExhibitionHubItem {
  const safeCount = Number.isFinite(staticImageCount) ? Math.max(0, Math.floor(staticImageCount)) : 0;
  const normalizedLast = normalizeExhibitionHubModeId(lastUsedId);
  return resolveEntry(EXHIBITION_CONSTELLATION_ENTRY, safeCount, normalizedLast);
}

/**
 * Resolves the Home Global Exhibition Hub into 2 semantic sections (9 items total):
 * 1. "空间与陈列" (Spatial Exhibition: 4 items — 2x2 including Photomosaic Zoom)
 * 2. "编目与观察" (Archive & Index: 5 items — 1 featured wide + 2x2 including Constellation, Zine, and Chromatic Harp)
 */
export function resolveGlobalExhibitionSections(
  staticImageCount: number,
  lastUsedId: ExhibitionHubModeId | null | undefined,
): ResolvedExhibitionHubSection[] {
  const safeCount = Number.isFinite(staticImageCount) ? Math.max(0, Math.floor(staticImageCount)) : 0;
  const normalizedLast = normalizeExhibitionHubModeId(lastUsedId);

  const spatialEntries = EXHIBITION_HUB_ENTRIES.filter((e) => e.section === 'spatial');
  const archiveEntries: ExhibitionHubEntrySpec[] = [
    EXHIBITION_CONSTELLATION_ENTRY,
    EXHIBITION_ZINE_ENTRY,
    ...EXHIBITION_HUB_ENTRIES.filter((e) => e.section === 'archive'),
  ];

  return [
    {
      id: 'spatial',
      title: '空间与陈列',
      eyebrow: 'SPATIAL EXHIBITION',
      items: spatialEntries.map((entry) => resolveEntry(entry, safeCount, normalizedLast)),
    },
    {
      id: 'archive',
      title: '编目与观察',
      eyebrow: 'ARCHIVE & INDEX',
      items: archiveEntries.map((entry) => resolveEntry(entry, safeCount, normalizedLast)),
    },
  ];
}
