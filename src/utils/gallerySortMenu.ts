import type { Ionicons } from '@expo/vector-icons';

import type { ImageSortOrder } from '../database';

export type GallerySortDimensionId =
  | 'source'
  | 'lastViewed'
  | 'created'
  | 'updated'
  | 'filename'
  | 'fileSize'
  | 'chroma';

export type GallerySortDirection = 'asc' | 'desc';

export interface GallerySortDimensionSpec {
  id: GallerySortDimensionId;
  label: string;
  triggerLabel: string;
  icon: keyof typeof Ionicons.glyphMap;
  directional: boolean;
  ascOrder: ImageSortOrder;
  descOrder?: ImageSortOrder;
  defaultDirection: GallerySortDirection | null;
}

/**
 * Orthogonal 7-row gallery sort specification:
 * decouples sort dimension from sort direction (except non-directional chroma spectrum).
 */
export const GALLERY_SORT_DIMENSIONS: ReadonlyArray<GallerySortDimensionSpec> = [
  {
    id: 'source',
    label: '来源',
    triggerLabel: '来源',
    icon: 'layers-outline',
    directional: true,
    ascOrder: 'sourceOrderAsc',
    descOrder: 'sourceOrderDesc',
    defaultDirection: 'asc',
  },
  {
    id: 'lastViewed',
    label: '查看时间',
    triggerLabel: '查看',
    icon: 'eye-outline',
    directional: true,
    ascOrder: 'lastViewedAtAsc',
    descOrder: 'lastViewedAtDesc',
    defaultDirection: 'desc',
  },
  {
    id: 'created',
    label: '导入时间',
    triggerLabel: '导入',
    icon: 'time-outline',
    directional: true,
    ascOrder: 'createdAtAsc',
    descOrder: 'createdAtDesc',
    defaultDirection: 'desc',
  },
  {
    id: 'updated',
    label: '更新时间',
    triggerLabel: '更新',
    icon: 'refresh-outline',
    directional: true,
    ascOrder: 'updatedAtAsc',
    descOrder: 'updatedAtDesc',
    defaultDirection: 'desc',
  },
  {
    id: 'filename',
    label: '名称',
    triggerLabel: '名称',
    icon: 'text-outline',
    directional: true,
    ascOrder: 'filenameAsc',
    descOrder: 'filenameDesc',
    defaultDirection: 'asc',
  },
  {
    id: 'fileSize',
    label: '文件大小',
    triggerLabel: '大小',
    icon: 'disc-outline',
    directional: true,
    ascOrder: 'fileSizeAsc',
    descOrder: 'fileSizeDesc',
    defaultDirection: 'desc',
  },
  {
    id: 'chroma',
    label: '色彩光谱',
    triggerLabel: '色彩光谱',
    icon: 'color-palette-outline',
    directional: false,
    ascOrder: 'chromaAsc',
    defaultDirection: null,
  },
];

export interface ResolvedSortDimensionState {
  dimension: GallerySortDimensionSpec;
  direction: GallerySortDirection | null;
}

export function resolveSortDimensionState(orderBy: ImageSortOrder): ResolvedSortDimensionState {
  for (const dim of GALLERY_SORT_DIMENSIONS) {
    if (!dim.directional) {
      if (orderBy === dim.ascOrder) {
        return { dimension: dim, direction: null };
      }
      continue;
    }
    if (orderBy === dim.ascOrder) {
      return { dimension: dim, direction: 'asc' };
    }
    if (dim.descOrder && orderBy === dim.descOrder) {
      return { dimension: dim, direction: 'desc' };
    }
  }
  const fallback = GALLERY_SORT_DIMENSIONS[2]; // createdAtDesc
  return { dimension: fallback, direction: 'desc' };
}

/**
 * Selects a dimension with its natural default direction, or flips asc/desc
 * immediately when tapping the already-selected directional dimension.
 */
export function selectOrToggleSortDimension(
  current: ImageSortOrder,
  dimensionId: GallerySortDimensionId,
): ImageSortOrder {
  const target = GALLERY_SORT_DIMENSIONS.find((item) => item.id === dimensionId);
  if (!target) {
    return current;
  }
  if (!target.directional || !target.descOrder) {
    return target.ascOrder;
  }
  const resolved = resolveSortDimensionState(current);
  if (resolved.dimension.id === target.id) {
    return resolved.direction === 'asc' ? target.descOrder : target.ascOrder;
  }
  return target.defaultDirection === 'asc' ? target.ascOrder : target.descOrder;
}

export interface SortTriggerParts {
  label: string;
  arrow: '↑' | '↓' | null;
  directionLabel: '升序' | '降序' | null;
}

export function formatSortTriggerParts(orderBy: ImageSortOrder): SortTriggerParts {
  const { dimension, direction } = resolveSortDimensionState(orderBy);
  if (!dimension.directional || !direction) {
    return {
      label: dimension.triggerLabel,
      arrow: null,
      directionLabel: null,
    };
  }
  return {
    label: dimension.triggerLabel,
    arrow: direction === 'asc' ? '↑' : '↓',
    directionLabel: direction === 'asc' ? '升序' : '降序',
  };
}
