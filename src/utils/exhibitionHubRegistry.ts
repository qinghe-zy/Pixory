/**
 * Declarative registry for the unified "策展展厅 (Exhibition Hub)".
 * Pure TypeScript (zero RN runtime dependencies) so it can be unit-tested in Node.
 */

export type ExhibitionHubModeId =
  | 'spotlight-corridor'
  | 'ambient-frame'
  | 'tactile-artifact'
  | 'tabletop-scatter'
  | 'diptych-reader'
  | 'contact-sheet';

export type ExhibitionHubGroupId = 'immerse' | 'tactile' | 'optical';

export type ExhibitionHubGlyphType =
  | 'spotlight'
  | 'komorebi-clock'
  | 'acrylic-foil'
  | 'scatter-deck'
  | 'diptych-spread'
  | 'contact-film';

export interface ExhibitionHubEntrySpec {
  readonly id: ExhibitionHubModeId;
  readonly group: ExhibitionHubGroupId;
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

export const EXHIBITION_HUB_MODE_IDS: ReadonlyArray<ExhibitionHubModeId> = [
  'spotlight-corridor',
  'ambient-frame',
  'tactile-artifact',
  'tabletop-scatter',
  'diptych-reader',
  'contact-sheet',
];

export const EXHIBITION_HUB_ENTRIES: ReadonlyArray<ExhibitionHubEntrySpec> = [
  {
    id: 'spotlight-corridor',
    group: 'immerse',
    title: '深夜暗廊',
    subtitle: '锥形射灯漫步赏画',
    minImages: 1,
    glyphType: 'spotlight',
    isNew: true,
  },
  {
    id: 'ambient-frame',
    group: 'immerse',
    title: '木漏日桌搭',
    subtitle: '自然光影与极简时钟',
    minImages: 1,
    glyphType: 'komorebi-clock',
    isNew: true,
  },
  {
    id: 'tactile-artifact',
    group: 'tactile',
    title: '实体藏品',
    subtitle: '厚亚克力砖与烫金卡',
    minImages: 1,
    glyphType: 'acrylic-foil',
    isNew: true,
  },
  {
    id: 'tabletop-scatter',
    group: 'tactile',
    title: '散落相纸堆',
    subtitle: '物理拖甩与摇一摇',
    minImages: 2,
    glyphType: 'scatter-deck',
    isNew: true,
  },
  {
    id: 'diptych-reader',
    group: 'optical',
    title: '双联对页',
    subtitle: '左右跨页对比赏析',
    minImages: 2,
    glyphType: 'diptych-spread',
  },
  {
    id: 'contact-sheet',
    group: 'optical',
    title: '光学接触表',
    subtitle: '35mm 胶片索引挑片',
    minImages: 1,
    glyphType: 'contact-film',
  },
];

export function normalizeExhibitionHubModeId(value: unknown): ExhibitionHubModeId | null {
  if (typeof value !== 'string') {
    return null;
  }
  return (EXHIBITION_HUB_MODE_IDS as readonly string[]).includes(value)
    ? (value as ExhibitionHubModeId)
    : null;
}

/**
 * Resolves the 6 exhibition hub cards against the current static-image count and last-used mode.
 */
export function resolveExhibitionHubItems(
  staticImageCount: number,
  lastUsedId: ExhibitionHubModeId | null | undefined,
): ResolvedExhibitionHubItem[] {
  const safeCount = Number.isFinite(staticImageCount) ? Math.max(0, Math.floor(staticImageCount)) : 0;
  const normalizedLast = normalizeExhibitionHubModeId(lastUsedId);

  return EXHIBITION_HUB_ENTRIES.map((entry) => {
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
  });
}

/**
 * Selects the default initial image when opening "实体藏品" directly from the Exhibition Hub:
 * prefers the IP cover image if it is a static image inside the pool; otherwise picks the first static image.
 */
export function resolveInitialTactileImageId<T extends { id: number; mediaType?: string }>(
  images: readonly T[],
  coverImageAssetId: number | null | undefined,
): number | null {
  const staticImages = images.filter((item) => item.mediaType !== 'video');
  if (staticImages.length === 0) {
    return null;
  }
  if (coverImageAssetId != null) {
    const coverHit = staticImages.find((item) => item.id === coverImageAssetId);
    if (coverHit) {
      return coverHit.id;
    }
  }
  return staticImages[0].id;
}
