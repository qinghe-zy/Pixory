import { ipRepository } from './ipRepository';
import { reconcileStacksInTransaction } from './assetStackRepository';
import { normalizeGroupCategoryValue } from '../../constants/groups';
import type {
  CountRow,
  CreateImageAssetInput,
  ImageAssetQueryOptions,
  AssetMediaTypeFilter,
  ImageAssetRecord,
  ImageAssetRow,
  ImageDetailRecord,
  ImageDetailRow,
  ImageListQueryOptions,
  ImageListItem,
  ImageListItemRow,
  DuplicateImageGroup,
  GroupRecord,
  GroupRow,
  IpOrganizationProgress,
  MediaCursorPageRequest,
  MediaCursorSortOrder,
  MediaPageCursor,
  MediaPageResult,
  NeedsOrganizingScope,
  PageRequest,
  PageResult,
  SuspectedDuplicateGroup,
  SumRow,
  UpdateImageAssetInput,
} from '../types';
import {
  booleanToSqlite,
  buildUpdateStatement,
  createTimestamp,
  escapeSqlLike,
  mapImageAssetRow,
  mapGroupRow,
  mapImageDetailRow,
  mapImageListItemRow,
  normalizeOptionalText,
  requireNonEmptyText,
} from '../utils';
import type { SQLiteDatabase } from 'expo-sqlite';
import { bumpDataEpoch } from '../../services/dataEpochService';
import { getRegisteredDatabaseSpace } from '../databaseSpaceRegistry';
import { emitRecentViewedMutated } from '../../services/assetMutationEvents';
import { withScopedTransaction } from '../sqliteSerialization';
import {
  circularHueDistance,
  getChromaticToneSqlCondition,
  getHueBucketSqlCondition,
} from '../../utils/colorSpectrum';
import {
  buildPaletteSlots,
  parsePaletteJsonSwatches,
  type OklabWeightedTarget,
} from '../../utils/oklabColor';
import type { ConstellationSourcePoint } from '../../utils/constellationLayout';
import type {
  PaletteToneVariant,
  SimilarMatchReason,
  VisualSimilarityMode,
} from '../../utils/visualSimilarity';
import {
  hasV82VisualColumns,
  invalidateVisualFeatureIndex,
  rankRecipePaletteMatches,
  rankRecipePaletteMatchesDetailed,
  rankSimilarVisualMatches,
  upsertVisualFeatureRecords,
  type RankedRecipePaletteResult,
  type VisualFeatureUpsertEntry,
} from '../../services/visualFeatureIndexService';

const SAFE_THUMBNAIL_OR_IMAGE_URI_SQL = `CASE
  WHEN COALESCE(NULLIF(TRIM(image_assets.coverThumbnailFileUri), ''), NULLIF(TRIM(image_assets.thumbnailFileUri), '')) IS NOT NULL
    THEN COALESCE(NULLIF(TRIM(image_assets.coverThumbnailFileUri), ''), NULLIF(TRIM(image_assets.thumbnailFileUri), ''))
  WHEN image_assets.mediaType != 'video'
    THEN NULLIF(TRIM(image_assets.originalFileUri), '')
  ELSE NULL
END`;

const LEGACY_CHROMA_SORT_EXPRESSION =
  'COALESCE(CASE WHEN image_assets.dominantHue >= 0 THEN image_assets.dominantHue WHEN image_assets.dominantHue = -1 THEN 500 END, 999)';

const V82_CHROMA_SORT_EXPRESSION = `COALESCE(
  CASE
    WHEN COALESCE(image_assets.dominantOkHue, image_assets.dominantHue) >= 0 THEN
      (CAST(COALESCE(image_assets.dominantOkHue, image_assets.dominantHue) / 12 AS INTEGER) * 10.0) +
      CASE
        WHEN (CAST(COALESCE(image_assets.dominantOkHue, image_assets.dominantHue) / 12 AS INTEGER) % 2) = 0
          THEN (1.0 - COALESCE(image_assets.dominantL, 0.5))
        ELSE COALESCE(image_assets.dominantL, 0.5)
      END
    WHEN COALESCE(image_assets.dominantOkHue, image_assets.dominantHue) = -1 THEN
      500.0 + (1.0 - COALESCE(image_assets.dominantL, 0.5))
  END,
  999.0
)`;

const VISUAL_HASH_REVIEW_DISTANCE_THRESHOLD = 6;
const WEAK_REPOSITORY_FILENAME_PREFIXES = new Set(['img', 'image', 'dsc', 'pxl', 'photo', 'video', 'vid']);

const v86ColumnCache = new WeakMap<object, boolean>();

async function hasV86VideoLabColumns(db: SQLiteDatabase): Promise<boolean> {
  if (typeof db !== 'object' || db === null) return false;
  if (v86ColumnCache.get(db) === true) return true;
  try {
    const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(image_assets)');
    const names = new Set(columns.map((c) => c.name));
    const ok =
      names.has('sourceVideoAssetId') &&
      names.has('sourceVideoTimestampMs') &&
      names.has('videoBarcodeJson');
    if (ok) {
      v86ColumnCache.set(db, true);
    }
    return ok;
  } catch {
    return false;
  }
}

export interface ChromaticHarpSourceItem {
  id: number;
  ipId: number;
  ipName: string;
  originalFilename: string;
  width: number;
  height: number;
  dominantHex: string | null;
  dominantHue: number | null;
  dominantOkHue: number | null;
  dominantL: number | null;
  dominantS: number | null;
  thumbnailFileUri: string | null;
  coverThumbnailFileUri: string | null;
  originalFileUri: string;
  isFavorite: boolean;
  createdAt: string;
}

function getRepositoryFilenamePrefix(filename: string): string | null {
  const baseName = filename.replace(/\.[^.]+$/, '');
  const [prefix] = baseName.split(/[_\-\s.]+/);
  const normalized = prefix?.trim();
  if (!normalized || normalized.length < 2 || /^\d+$/.test(normalized) || WEAK_REPOSITORY_FILENAME_PREFIXES.has(normalized.toLowerCase())) {
    return null;
  }
  return normalized;
}

function buildDeletedFilter(columnPrefix = '', options?: ImageAssetQueryOptions): string {
  const filters: string[] = [];
  const deletedColumn = columnPrefix ? `${columnPrefix}.deletedAt` : 'deletedAt';
  const mediaTypeColumn = columnPrefix ? `${columnPrefix}.mediaType` : 'mediaType';
  const mediaType = resolveMediaTypeFilter(options?.mediaType);

  if (options?.deletedOnly) {
    filters.push(`${deletedColumn} IS NOT NULL`);
  } else if (!options?.includeDeleted) {
    filters.push(`${deletedColumn} IS NULL`);
  }

  if (mediaType !== 'all') {
    filters.push(`${mediaTypeColumn} = '${mediaType}'`);
  }

  return filters.join(' AND ');
}

function resolveMediaTypeFilter(mediaType?: AssetMediaTypeFilter): AssetMediaTypeFilter {
  if (mediaType === 'all' || mediaType === 'image' || mediaType === 'video') {
    return mediaType;
  }
  return 'image';
}

function buildOrderByClause(orderBy?: ImageListQueryOptions['orderBy'], useV82Chroma = false): string {
  if (orderBy === 'createdAtAsc') {
    return 'ORDER BY image_assets.createdAt ASC, image_assets.id ASC';
  }

  if (orderBy === 'updatedAtDesc') {
    return 'ORDER BY image_assets.updatedAt DESC, image_assets.id DESC';
  }

  if (orderBy === 'updatedAtAsc') {
    return 'ORDER BY image_assets.updatedAt ASC, image_assets.id ASC';
  }

  if (orderBy === 'lastViewedAtDesc') {
    return "ORDER BY COALESCE(image_assets.lastViewedAt, '') DESC, image_assets.id DESC";
  }

  if (orderBy === 'lastViewedAtAsc') {
    return "ORDER BY COALESCE(image_assets.lastViewedAt, '9999-99-99T99:99:99.999Z') ASC, image_assets.id ASC";
  }

  if (orderBy === 'sourceOrderAsc') {
    return 'ORDER BY image_assets.sourceOrder ASC, image_assets.createdAt ASC, image_assets.id ASC';
  }

  if (orderBy === 'sourceOrderDesc') {
    return 'ORDER BY image_assets.sourceOrder DESC, image_assets.createdAt DESC, image_assets.id DESC';
  }

  if (orderBy === 'deletedAtDesc') {
    return 'ORDER BY image_assets.deletedAt DESC, image_assets.id DESC';
  }

  if (orderBy === 'filenameAsc') {
    return 'ORDER BY image_assets.originalFilename COLLATE NOCASE ASC, image_assets.id ASC';
  }

  if (orderBy === 'filenameDesc') {
    return 'ORDER BY image_assets.originalFilename COLLATE NOCASE DESC, image_assets.id DESC';
  }

  if (orderBy === 'fileSizeDesc') {
    return 'ORDER BY image_assets.fileSize DESC, image_assets.id DESC';
  }

  if (orderBy === 'fileSizeAsc') {
    return 'ORDER BY image_assets.fileSize ASC, image_assets.id ASC';
  }

  if (orderBy === 'chromaAsc') {
    return `ORDER BY ${useV82Chroma ? V82_CHROMA_SORT_EXPRESSION : LEGACY_CHROMA_SORT_EXPRESSION} ASC, image_assets.id ASC`;
  }

  return 'ORDER BY image_assets.createdAt DESC, image_assets.id DESC';
}

function parseBase36CodeSegment(value: string | undefined): number | null {
  if (!value) {
    return null;
  }

  const parsed = Number.parseInt(value, 36);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function buildImageAssetSearchCodeExpression(searchText: string): { clause: string; values: number[] } | null {
  const upperSearchText = searchText.toUpperCase().trim();
  const match = /^PX-([0-9A-Z]+)(?:-([0-9A-Z]+))?(?:-(\d+)X(\d+))?$/.exec(upperSearchText);

  if (!match) {
    return null;
  }

  const ipId = parseBase36CodeSegment(match[1]);
  const imageId = parseBase36CodeSegment(match[2]);
  const clauses: string[] = [];
  const values: number[] = [];

  if (ipId != null) {
    clauses.push('image_assets.ipId = ?');
    values.push(ipId);
  }

  if (imageId != null) {
    clauses.push('image_assets.id = ?');
    values.push(imageId);
  }

  if (match[3] && match[4]) {
    clauses.push('image_assets.width = ? AND image_assets.height = ?');
    values.push(Number(match[3]), Number(match[4]));
  }

  return clauses.length > 0 ? { clause: `(${clauses.join(' AND ')})`, values } : null;
}

function buildImageListQueryParts(
  baseClauses: string[],
  baseValues: Array<number | string>,
  options?: ImageListQueryOptions
): { whereClause: string; values: Array<number | string>; orderByClause: string } {
  const clauses = [...baseClauses];
  const values = [...baseValues];
  const deletedFilter = buildDeletedFilter('image_assets', options);

  if (deletedFilter) {
    clauses.push(deletedFilter);
  }

  if (options?.excludeDeletedIpAssets) {
    clauses.push('ips.deletedAt IS NULL');
  }

  if (options?.favoritesOnly) {
    clauses.push('image_assets.isFavorite = 1');
  }

  if (options?.ungroupedOnly) {
    clauses.push(
      'image_assets.groupId IS NULL AND NOT EXISTS (SELECT 1 FROM image_groups AS ungrouped_groups WHERE ungrouped_groups.imageAssetId = image_assets.id)'
    );
  }

  if (options?.untaggedOnly) {
    clauses.push('NOT EXISTS (SELECT 1 FROM image_tags AS untagged_tags WHERE untagged_tags.imageAssetId = image_assets.id)');
  }

  if (options?.recentlyViewedOnly) {
    clauses.push('image_assets.lastViewedAt IS NOT NULL');
  }

  if (options?.ipId != null) {
    clauses.push('image_assets.ipId = ?');
    values.push(options.ipId);
  }

  if (options?.ipIds && options.ipIds.length > 0) {
    const ipInCondition = buildChunkedInCondition('image_assets.ipId', options.ipIds);
    clauses.push(ipInCondition.clause);
    values.push(...ipInCondition.values);
  }

  if (options?.importBatchId != null) {
    clauses.push('image_assets.importBatchId = ?');
    values.push(options.importBatchId);
  }

  if (options?.groupId != null) {
    clauses.push(
      'EXISTS (SELECT 1 FROM image_groups AS filter_groups WHERE filter_groups.imageAssetId = image_assets.id AND filter_groups.groupId = ?)'
    );
    values.push(options.groupId);
  }

  if (options?.groupIds && options.groupIds.length > 0) {
    const groupInCondition = buildChunkedInCondition('filter_groups.groupId', options.groupIds);
    clauses.push(
      `EXISTS (SELECT 1 FROM image_groups AS filter_groups WHERE filter_groups.imageAssetId = image_assets.id AND ${groupInCondition.clause})`
    );
    values.push(...groupInCondition.values);
  }

  if (options?.groupTypes && options.groupTypes.length > 0) {
    const expandedTypes = new Set<string>();
    const rawExactTypes = new Set<string>();
    for (const raw of options.groupTypes) {
      const normalized = normalizeGroupCategoryValue(raw);
      const lower = normalized.toLowerCase();
      if (lower === 'uncategorized') {
        expandedTypes.add('uncategorized');
        expandedTypes.add('custom');
        expandedTypes.add('');
        rawExactTypes.add('uncategorized');
        rawExactTypes.add('custom');
        rawExactTypes.add('');
      } else {
        expandedTypes.add(lower);
        rawExactTypes.add(normalized);
      }
    }
    const normalizedTypes = [...expandedTypes];
    const exactTypes = [...rawExactTypes];
    if (normalizedTypes.length > 0) {
      const lowerPlaceholders = normalizedTypes.map(() => '?').join(', ');
      const exactPlaceholders = exactTypes.map(() => '?').join(', ');
      clauses.push(
        `EXISTS (
          SELECT 1
          FROM image_groups AS filter_type_ig
          INNER JOIN groups AS filter_type_groups ON filter_type_groups.id = filter_type_ig.groupId
          WHERE filter_type_ig.imageAssetId = image_assets.id
            AND (
              LOWER(filter_type_groups.type) IN (${lowerPlaceholders})
              OR TRIM(COALESCE(filter_type_groups.type, '')) IN (${exactPlaceholders})
            )
        )`
      );
      values.push(...normalizedTypes, ...exactTypes);
    }
  }

  if (options?.tagId != null) {
    clauses.push(
      'EXISTS (SELECT 1 FROM image_tags AS filter_tags WHERE filter_tags.imageAssetId = image_assets.id AND filter_tags.tagId = ?)'
    );
    values.push(options.tagId);
  }

  if (options?.tagIds && options.tagIds.length > 0) {
    const tagInClause = buildInClause(options.tagIds);
    if (options.tagMatchMode === 'all' && tagInClause.values.length > 1) {
      const tagInCondition = buildChunkedInCondition('filter_tags.tagId', tagInClause.values);
      clauses.push(
        `(
          SELECT COUNT(DISTINCT filter_tags.tagId)
          FROM image_tags AS filter_tags
          WHERE filter_tags.imageAssetId = image_assets.id
            AND ${tagInCondition.clause}
        ) = ?`
      );
      values.push(...tagInCondition.values, tagInClause.values.length);
    } else {
      const tagInCondition = buildChunkedInCondition('filter_tags.tagId', tagInClause.values);
      clauses.push(
        `EXISTS (SELECT 1 FROM image_tags AS filter_tags WHERE filter_tags.imageAssetId = image_assets.id AND ${tagInCondition.clause})`
      );
      values.push(...tagInCondition.values);
    }
  }

  if (options?.mimeType) {
    clauses.push('image_assets.mimeType = ?');
    values.push(options.mimeType);
  }

  if (options?.aspectRatio === 'landscape') {
    clauses.push('image_assets.width > 0 AND image_assets.height > 0 AND image_assets.width > image_assets.height AND image_assets.width * 1.0 / image_assets.height < 2.2');
  }

  if (options?.aspectRatio === 'portrait') {
    clauses.push('image_assets.width > 0 AND image_assets.height > 0 AND image_assets.height > image_assets.width AND image_assets.height * 1.0 / image_assets.width < 2.2');
  }

  if (options?.aspectRatio === 'square') {
    clauses.push('image_assets.width > 0 AND image_assets.height > 0 AND ABS(image_assets.width - image_assets.height) <= MAX(image_assets.width, image_assets.height) * 0.08');
  }

  if (options?.aspectRatio === 'panorama') {
    clauses.push('image_assets.width > 0 AND image_assets.height > 0 AND MAX(image_assets.width * 1.0 / image_assets.height, image_assets.height * 1.0 / image_assets.width) >= 2.2');
  }

  const hueCondition = getHueBucketSqlCondition(
    options?.hueBucket,
    Boolean(options?.includeSecondaryPalette),
  );
  if (hueCondition) {
    clauses.push(hueCondition);
  }

  const toneCondition = getChromaticToneSqlCondition(options?.toneFilter);
  if (toneCondition) {
    clauses.push(toneCondition);
  }

  if (options?.minFileSize != null) {
    clauses.push('image_assets.fileSize >= ?');
    values.push(options.minFileSize);
  }

  if (options?.maxFileSize != null) {
    clauses.push('image_assets.fileSize <= ?');
    values.push(options.maxFileSize);
  }

  const searchText = options?.searchText?.trim();
  if (searchText) {
    const codeExpression = buildImageAssetSearchCodeExpression(searchText);
    const searchClauses = [
      "image_assets.originalFilename LIKE ? ESCAPE '\\'",
      "image_assets.note LIKE ? ESCAPE '\\'",
      "ips.name LIKE ? ESCAPE '\\'",
      `EXISTS (
        SELECT 1
        FROM image_tags AS search_image_tags
        INNER JOIN tags AS search_tags ON search_tags.id = search_image_tags.tagId
        WHERE search_image_tags.imageAssetId = image_assets.id
          AND search_tags.name LIKE ? ESCAPE '\\'
      )`,
      `EXISTS (
        SELECT 1
        FROM image_groups AS search_image_groups
        INNER JOIN groups AS search_groups ON search_groups.id = search_image_groups.groupId
        WHERE search_image_groups.imageAssetId = image_assets.id
          AND search_groups.name LIKE ? ESCAPE '\\'
      )`,
    ];
    if (codeExpression) {
      searchClauses.push(codeExpression.clause);
    }
    clauses.push(`(${searchClauses.join(' OR ')})`);
    const likeValue = `%${escapeSqlLike(searchText)}%`;
    values.push(likeValue, likeValue, likeValue, likeValue, likeValue);
    if (codeExpression) {
      values.push(...codeExpression.values);
    }
  }

  // Scheme A safety invariant: only allow stack collapsing when NO narrow filter/search/group/tag/trash
  // predicate is active, preventing non-cover stack members from vanishing inside filtered subsets.
  const hasNarrowFilter = Boolean(
    options?.deletedOnly ||
      options?.favoritesOnly ||
      options?.ungroupedOnly ||
      options?.untaggedOnly ||
      options?.recentlyViewedOnly ||
      options?.groupId != null ||
      (options?.groupIds && options.groupIds.length > 0) ||
      (options?.groupTypes && options.groupTypes.length > 0) ||
      options?.tagId != null ||
      (options?.tagIds && options.tagIds.length > 0) ||
      options?.mimeType ||
      options?.aspectRatio ||
      options?.hueBucket ||
      options?.toneFilter ||
      options?.minFileSize != null ||
      options?.maxFileSize != null ||
      searchText ||
      options?.importBatchId != null,
  );
  if (options?.collapseStacks && !hasNarrowFilter) {
    clauses.push(`(
      image_assets.stackId IS NULL
      OR image_assets.id = COALESCE(
        (
          SELECT s.coverAssetId
          FROM asset_stacks AS s
          INNER JOIN image_assets AS sc ON sc.id = s.coverAssetId
          WHERE s.id = image_assets.stackId
            AND sc.stackId = image_assets.stackId
            AND sc.deletedAt IS NULL
          LIMIT 1
        ),
        (
          SELECT s_fallback.id
          FROM image_assets AS s_fallback
          WHERE s_fallback.stackId = image_assets.stackId
            AND s_fallback.deletedAt IS NULL
          ORDER BY s_fallback.stackOrder ASC, s_fallback.id ASC
          LIMIT 1
        )
      )
    )`);
  }

  return {
    whereClause: clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '',
    values,
    orderByClause: buildOrderByClause(options?.orderBy ?? (options?.importBatchId != null ? 'sourceOrderAsc' : undefined)),
  };
}

function buildImageListQueryPartsWithChroma(
  baseClauses: string[],
  baseValues: Array<number | string>,
  options: ImageListQueryOptions | undefined,
  useV82Chroma: boolean,
): { whereClause: string; values: Array<number | string>; orderByClause: string } {
  const parts = buildImageListQueryParts(baseClauses, baseValues, options);
  return {
    ...parts,
    orderByClause: buildOrderByClause(
      options?.orderBy ?? (options?.importBatchId != null ? 'sourceOrderAsc' : undefined),
      useV82Chroma,
    ),
  };
}

async function resolveImageListQueryParts(
  db: SQLiteDatabase,
  baseClauses: string[],
  baseValues: Array<number | string>,
  options?: ImageListQueryOptions,
): Promise<{ whereClause: string; values: Array<number | string>; orderByClause: string }> {
  const useV82Chroma = options?.orderBy === 'chromaAsc' && await hasV82VisualColumns(db);
  return buildImageListQueryPartsWithChroma(baseClauses, baseValues, options, useV82Chroma);
}

function normalizePositiveIntIds(ids: readonly number[]): number[] {
  return [...new Set(ids.filter((id) => Number.isInteger(id) && id > 0))];
}

function chunkIds(ids: readonly number[], chunkSize = MAX_SQLITE_IN_CHUNK_SIZE): number[][] {
  const uniqueIds = normalizePositiveIntIds(ids);
  const chunks: number[][] = [];
  for (let offset = 0; offset < uniqueIds.length; offset += chunkSize) {
    chunks.push(uniqueIds.slice(offset, offset + chunkSize));
  }
  return chunks;
}

function buildInClause(ids: number[]): { placeholders: string; values: number[] } {
  const values = normalizePositiveIntIds(ids);

  if (values.length === 0) {
    throw new Error('Expected at least one image id.');
  }

  return {
    placeholders: values.map(() => '?').join(', '),
    values,
  };
}

const MAX_SQLITE_IN_CHUNK_SIZE = 400;

function buildChunkedInCondition(
  columnExpression: string,
  ids: readonly number[],
  chunkSize = MAX_SQLITE_IN_CHUNK_SIZE,
): { clause: string; values: Array<number | string> } {
  const uniqueIds = normalizePositiveIntIds(ids);
  if (uniqueIds.length === 0) {
    return { clause: '1 = 0', values: [] };
  }
  if (uniqueIds.length <= chunkSize) {
    return {
      clause: `${columnExpression} IN (${uniqueIds.map(() => '?').join(', ')})`,
      values: uniqueIds,
    };
  }
  // Use SQLite json_each(?) when exceeding SQLite bind limits so arbitrary-length ID filters bind only 1 variable.
  return {
    clause: `${columnExpression} IN (SELECT CAST(value AS INTEGER) FROM json_each(?))`,
    values: [JSON.stringify(uniqueIds)],
  };
}

function isVisualHash(value: string | null | undefined): value is string {
  return typeof value === 'string' && /^[0-9a-f]{16}$/i.test(value);
}

function popcount32(value: number): number {
  let x = value >>> 0;
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return ((((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24);
}

function countBits(value: number): number {
  let count = 0;
  let next = value;
  while (next > 0) {
    count += next & 1;
    next >>= 1;
  }
  return count;
}

function getVisualHashDistance(left: string | null | undefined, right: string | null | undefined): number | null {
  if (!isVisualHash(left) || !isVisualHash(right)) {
    return null;
  }

  let distance = 0;
  for (let index = 0; index < left.length; index += 1) {
    const leftNibble = Number.parseInt(left[index], 16);
    const rightNibble = Number.parseInt(right[index], 16);
    distance += countBits(leftNibble ^ rightNibble);
  }

  return distance;
}

function belongsToVisualGroup(image: ImageListItem, groupImages: ImageListItem[]): boolean {
  return groupImages.some((groupImage) => {
    const distance = getVisualHashDistance(image.visualHash, groupImage.visualHash);
    return distance != null && distance <= VISUAL_HASH_REVIEW_DISTANCE_THRESHOLD;
  });
}

async function loadImagesByIds(db: SQLiteDatabase, ids: number[]): Promise<ImageAssetRecord[]> {
  const records: ImageAssetRecord[] = [];
  for (const chunk of chunkIds(ids)) {
    const inClause = buildInClause(chunk);
    const rows = await db.getAllAsync<ImageAssetRow>(
      `SELECT * FROM image_assets WHERE id IN (${inClause.placeholders})`,
      ...inClause.values
    );
    for (const row of rows) {
      records.push(mapImageAssetRow(row));
    }
  }
  return records;
}

async function touchParentRecords(db: SQLiteDatabase, ipId: number, groupId?: number | null): Promise<void> {
  const now = createTimestamp();

  await db.runAsync('UPDATE ips SET updatedAt = ? WHERE id = ?', now, ipId);

  if (groupId != null) {
    await db.runAsync('UPDATE groups SET updatedAt = ? WHERE id = ?', now, groupId);
  }
}

async function touchParentRecordsByGroupIds(db: SQLiteDatabase, ipIds: number[], groupIds: number[]): Promise<void> {
  const now = createTimestamp();

  for (const chunk of chunkIds(ipIds)) {
    const inClause = buildInClause(chunk);
    await db.runAsync(
      `UPDATE ips SET updatedAt = ? WHERE id IN (${inClause.placeholders})`,
      now,
      ...inClause.values
    );
  }

  for (const chunk of chunkIds(groupIds)) {
    const inClause = buildInClause(chunk);
    await db.runAsync(
      `UPDATE groups SET updatedAt = ? WHERE id IN (${inClause.placeholders})`,
      now,
      ...inClause.values
    );
  }
}

async function touchManyParentRecords(
  db: SQLiteDatabase,
  records: Array<Pick<ImageAssetRecord, 'ipId' | 'groupId'>>
): Promise<void> {
  if (records.length === 0) {
    return;
  }

  const ipIds = [...new Set(records.map((record) => record.ipId))];
  const groupIds = [
    ...new Set(records.map((record) => record.groupId).filter((groupId): groupId is number => groupId != null)),
  ];
  await touchParentRecordsByGroupIds(db, ipIds, groupIds);
}

async function ensureGroupBelongsToIp(db: SQLiteDatabase, groupId: number, ipId: number): Promise<void> {
  const group = await db.getFirstAsync<{ id: number; ipId: number }>('SELECT id, ipId FROM groups WHERE id = ?', groupId);

  if (!group) {
    throw new Error(`Group ${groupId} does not exist.`);
  }

  if (group.ipId !== ipId) {
    throw new Error(`Group ${groupId} does not belong to IP ${ipId}.`);
  }
}

function normalizeGroupIds(groupIds: number[]): number[] {
  return [...new Set(groupIds.filter((groupId) => Number.isInteger(groupId) && groupId > 0))];
}

async function ensureGroupsBelongToIp(db: SQLiteDatabase, groupIds: number[], ipId: number): Promise<void> {
  const uniqueGroupIds = normalizeGroupIds(groupIds);

  for (const groupId of uniqueGroupIds) {
    await ensureGroupBelongsToIp(db, groupId, ipId);
  }
}

async function loadGroupIdsByImageIds(db: SQLiteDatabase, imageIds: number[]): Promise<Map<number, number[]>> {
  const grouped = new Map<number, number[]>();
  for (const chunk of chunkIds(imageIds)) {
    const inClause = buildInClause(chunk);
    const rows = await db.getAllAsync<{ imageAssetId: number; groupId: number }>(
      `SELECT imageAssetId, groupId
       FROM image_groups
       WHERE imageAssetId IN (${inClause.placeholders})`,
      ...inClause.values
    );

    for (const row of rows) {
      grouped.set(row.imageAssetId, [...(grouped.get(row.imageAssetId) ?? []), row.groupId]);
    }
  }

  return grouped;
}

async function replaceImageGroupsInTransaction(
  db: SQLiteDatabase,
  imageId: number,
  groupIds: number[],
  createdAt: string
): Promise<void> {
  const uniqueGroupIds = normalizeGroupIds(groupIds);
  const primaryGroupId = uniqueGroupIds[0] ?? null;

  await db.runAsync('DELETE FROM image_groups WHERE imageAssetId = ?', imageId);

  for (const groupId of uniqueGroupIds) {
    await db.runAsync(
      'INSERT OR IGNORE INTO image_groups (imageAssetId, groupId, createdAt) VALUES (?, ?, ?)',
      imageId,
      groupId,
      createdAt
    );
  }

  await db.runAsync('UPDATE image_assets SET groupId = ? WHERE id = ?', primaryGroupId, imageId);
}

const IMAGE_WITH_RELATIONS_SELECT = `
  SELECT
    image_assets.*,
    ips.name AS ipName,
    (
      SELECT GROUP_CONCAT(groups.name, '、')
      FROM image_groups
      INNER JOIN groups ON groups.id = image_groups.groupId
      WHERE image_groups.imageAssetId = image_assets.id
      ORDER BY groups.type ASC, groups.sortOrder ASC, groups.updatedAt DESC, groups.id DESC
    ) AS groupName,
    CASE
      WHEN (SELECT COUNT(*) FROM image_groups WHERE image_groups.imageAssetId = image_assets.id) = 1
      THEN (
        SELECT groups.type
        FROM image_groups
        INNER JOIN groups ON groups.id = image_groups.groupId
        WHERE image_groups.imageAssetId = image_assets.id
        LIMIT 1
      )
      ELSE NULL
    END AS groupType,
    (SELECT COUNT(*) FROM image_groups WHERE image_groups.imageAssetId = image_assets.id) AS groupCount
  FROM image_assets
  INNER JOIN ips ON ips.id = image_assets.ipId
`;

const IMAGE_LIST_SELECT = `
  SELECT
    image_assets.*,
    ips.name AS ipName,
    (
      SELECT CASE
        WHEN COUNT(*) > 1 THEN COUNT(*) || ' 个分组'
        ELSE MAX(groups.name)
      END
      FROM image_groups
      INNER JOIN groups ON groups.id = image_groups.groupId
      WHERE image_groups.imageAssetId = image_assets.id
    ) AS groupName,
    (SELECT COUNT(*) FROM image_groups WHERE image_groups.imageAssetId = image_assets.id) AS groupCount,
    (SELECT COUNT(DISTINCT image_tags.tagId) FROM image_tags WHERE image_tags.imageAssetId = image_assets.id) AS tagCount,
    (
      SELECT GROUP_CONCAT(tags.name, char(31))
      FROM image_tags
      INNER JOIN tags ON tags.id = image_tags.tagId
      WHERE image_tags.imageAssetId = image_assets.id
      ORDER BY tags.name COLLATE NOCASE ASC, tags.id ASC
    ) AS tagNames,
    CASE
      WHEN image_assets.stackId IS NOT NULL THEN (
        SELECT COUNT(*)
        FROM image_assets AS stack_members
        WHERE stack_members.stackId = image_assets.stackId
          AND stack_members.deletedAt IS NULL
      )
      ELSE 0
    END AS stackCount
  FROM image_assets
  INNER JOIN ips ON ips.id = image_assets.ipId
`;

interface MediaCursorSortSpec {
  expression: string;
  orderBy: MediaCursorSortOrder;
  ascending: boolean;
}

function resolveMediaCursorSort(
  orderBy: MediaCursorPageRequest['orderBy'],
  useV82Chroma = false,
): MediaCursorSortSpec {
  if (orderBy == null || orderBy === 'createdAtDesc') {
    return { expression: 'image_assets.createdAt', orderBy: 'createdAtDesc', ascending: false };
  }
  const sorts: Record<Exclude<MediaCursorSortOrder, 'createdAtDesc'>, Omit<MediaCursorSortSpec, 'orderBy'>> = {
    createdAtAsc: { expression: 'image_assets.createdAt', ascending: true },
    updatedAtDesc: { expression: 'image_assets.updatedAt', ascending: false },
    updatedAtAsc: { expression: 'image_assets.updatedAt', ascending: true },
    lastViewedAtDesc: { expression: "COALESCE(image_assets.lastViewedAt, '')", ascending: false },
    lastViewedAtAsc: { expression: "COALESCE(image_assets.lastViewedAt, '9999-99-99T99:99:99.999Z')", ascending: true },
    sourceOrderAsc: { expression: 'COALESCE(image_assets.sourceOrder, image_assets.id)', ascending: true },
    sourceOrderDesc: { expression: 'COALESCE(image_assets.sourceOrder, image_assets.id)', ascending: false },
    deletedAtDesc: { expression: 'image_assets.deletedAt', ascending: false },
    filenameAsc: { expression: 'image_assets.originalFilename COLLATE NOCASE', ascending: true },
    filenameDesc: { expression: 'image_assets.originalFilename COLLATE NOCASE', ascending: false },
    fileSizeDesc: { expression: 'image_assets.fileSize', ascending: false },
    fileSizeAsc: { expression: 'image_assets.fileSize', ascending: true },
    chromaAsc: { expression: useV82Chroma ? V82_CHROMA_SORT_EXPRESSION : LEGACY_CHROMA_SORT_EXPRESSION, ascending: true },
  };
  const spec = sorts[orderBy];
  if (!spec) {
    return { expression: 'image_assets.createdAt', orderBy: 'createdAtDesc', ascending: false };
  }
  return { ...spec, orderBy };
}

function computeChromaSortValue(
  item: Pick<ImageListItem, 'dominantOkHue' | 'dominantHue' | 'dominantL'>,
  useV82Chroma: boolean,
): number {
  if (!useV82Chroma) {
    const hue = item.dominantHue;
    return hue != null ? (hue >= 0 ? hue : hue === -1 ? 500 : 999) : 999;
  }
  const rawHue = item.dominantOkHue ?? item.dominantHue;
  if (rawHue == null) {
    return 999;
  }
  const l = item.dominantL ?? 0.5;
  if (rawHue >= 0) {
    const bucket = Math.trunc(rawHue / 12);
    const tone = bucket % 2 === 0 ? 1.0 - l : l;
    return bucket * 10.0 + tone;
  }
  if (rawHue === -1) {
    return 500.0 + (1.0 - l);
  }
  return 999;
}

function createMediaCursor(item: ImageListItem, sort: MediaCursorSortSpec, useV82Chroma = false): MediaPageCursor {
  if (sort.orderBy === 'lastViewedAtDesc') {
    return { id: item.id, sortValue: item.lastViewedAt ?? '' };
  }
  if (sort.orderBy === 'lastViewedAtAsc') {
    return { id: item.id, sortValue: item.lastViewedAt ?? '9999-99-99T99:99:99.999Z' };
  }
  if (sort.orderBy === 'sourceOrderAsc' || sort.orderBy === 'sourceOrderDesc') {
    return { id: item.id, sortValue: item.sourceOrder ?? item.id };
  }
  if (sort.orderBy === 'updatedAtDesc' || sort.orderBy === 'updatedAtAsc') {
    return { id: item.id, sortValue: item.updatedAt };
  }
  if (sort.orderBy === 'deletedAtDesc') {
    return { id: item.id, sortValue: item.deletedAt };
  }
  if (sort.orderBy === 'filenameAsc' || sort.orderBy === 'filenameDesc') {
    return { id: item.id, sortValue: item.originalFilename };
  }
  if (sort.orderBy === 'fileSizeDesc' || sort.orderBy === 'fileSizeAsc') {
    return { id: item.id, sortValue: item.fileSize };
  }
  if (sort.orderBy === 'chromaAsc') {
    return { id: item.id, sortValue: computeChromaSortValue(item, useV82Chroma) };
  }
  return { id: item.id, sortValue: item.createdAt };
}

function normalizeMediaCursorLimit(limit?: number): number {
  return Math.max(1, Math.min(100, Math.floor(limit ?? 40)));
}

function buildMediaCursorBase(
  request: MediaCursorPageRequest,
  sort: MediaCursorSortSpec
): { clauses: string[]; values: Array<number | string> } {
  const clauses: string[] = [];
  const values: Array<number | string> = [];
  if (request.imageIds) {
    if (request.imageIds.length === 0) {
      clauses.push('1 = 0');
    } else {
      const chunkedIn = buildChunkedInCondition('image_assets.id', request.imageIds);
      clauses.push(chunkedIn.clause);
      values.push(...chunkedIn.values);
    }
  }
  if (sort.orderBy === 'deletedAtDesc') {
    clauses.push('image_assets.deletedAt IS NOT NULL');
  }
  return { clauses, values };
}

function buildMediaCursorBoundary(
  cursor: MediaPageCursor,
  direction: 'before' | 'after',
  sort: MediaCursorSortSpec
): { clause: string; values: Array<number | string>; orderByClause: string } {
  if (cursor.sortValue == null) {
    throw new Error('Media cursor sortValue cannot be null for this sort.');
  }
  const followsNaturalOrder = direction === 'after';
  const valueOperator = sort.ascending === followsNaturalOrder ? '>' : '<';
  const idOperator = sort.ascending === followsNaturalOrder ? '>' : '<';
  const queryAscending = direction === 'after' ? sort.ascending : !sort.ascending;
  const queryDirection = queryAscending ? 'ASC' : 'DESC';
  return {
    clause: `(${sort.expression} ${valueOperator} ? OR (${sort.expression} = ? AND image_assets.id ${idOperator} ?))`,
    values: [cursor.sortValue, cursor.sortValue, cursor.id],
    orderByClause: `ORDER BY ${sort.expression} ${queryDirection}, image_assets.id ${queryDirection}`,
  };
}

function emptyMediaPage<T>(): MediaPageResult<T> {
  return { items: [], olderCursor: null, newerCursor: null, hasOlder: false, hasNewer: false };
}

async function replaceImagePalettesInTransaction(
  db: SQLiteDatabase,
  imageAssetId: number,
  slots: ReadonlyArray<{
    slot: number;
    hueBucket: string;
    l: number;
    s: number;
    weight: number;
  }>,
): Promise<void> {
  await db.runAsync('DELETE FROM image_palettes WHERE imageAssetId = ?', imageAssetId);
  for (const item of slots) {
    await db.runAsync(
      `INSERT OR REPLACE INTO image_palettes (imageAssetId, slot, hueBucket, l, s, weight)
       VALUES (?, ?, ?, ?, ?, ?)`,
      imageAssetId,
      item.slot,
      item.hueBucket,
      item.l,
      item.s,
      item.weight,
    );
  }
}

export const imageRepository = {
  async create(db: SQLiteDatabase, input: CreateImageAssetInput): Promise<ImageAssetRecord> {
    const now = createTimestamp();
    const groupIds = normalizeGroupIds(input.groupIds ?? (input.groupId != null ? [input.groupId] : []));
    await ensureGroupsBelongToIp(db, groupIds, input.ipId);
    const primaryGroupId = groupIds[0] ?? null;
    const supportsV82 = await hasV82VisualColumns(db);
    const supportsV86 = await hasV86VideoLabColumns(db);

    const columns = [
      'ipId',
      'importBatchId',
      'sourceOrder',
      'groupId',
      'mediaType',
      'originalFileUri',
      'thumbnailFileUri',
      'coverThumbnailFileUri',
      'originalFilename',
      'internalFilename',
      'width',
      'height',
      'durationMs',
      'mimeType',
      'fileSize',
      'isFavorite',
      'note',
      'deletedAt',
      'createdAt',
      'updatedAt',
      'lastViewedAt',
      'lastPlaybackPositionMs',
      'previewStatus',
      'contentHash',
      'visualHash',
      'dominantHex',
      'dominantHue',
    ];
    const params: Array<number | string | null> = [
      input.ipId,
      input.importBatchId ?? null,
      input.sourceOrder ?? null,
      primaryGroupId,
      input.mediaType ?? 'image',
      requireNonEmptyText(input.originalFileUri, 'Original file URI'),
      normalizeOptionalText(input.thumbnailFileUri) ?? null,
      normalizeOptionalText(input.coverThumbnailFileUri) ?? null,
      requireNonEmptyText(input.originalFilename, 'Original filename'),
      requireNonEmptyText(input.internalFilename, 'Internal filename'),
      input.width,
      input.height,
      input.durationMs ?? null,
      requireNonEmptyText(input.mimeType, 'MIME type'),
      input.fileSize,
      booleanToSqlite(input.isFavorite ?? false),
      normalizeOptionalText(input.note) ?? null,
      input.deletedAt ?? null,
      now,
      now,
      input.lastViewedAt ?? null,
      input.lastPlaybackPositionMs ?? null,
      input.previewStatus ?? 'ready',
      normalizeOptionalText(input.contentHash) ?? null,
      normalizeOptionalText(input.visualHash) ?? null,
      normalizeOptionalText(input.dominantHex) ?? null,
      input.dominantHue ?? null,
    ];

    if (supportsV82) {
      columns.push(
        'dominantL',
        'dominantS',
        'dominantOkHue',
        'paletteVec',
        'paletteJson',
        'visualPHash',
        'visualPHashFlip',
        'visualCldL',
        'visualCldAb',
        'visualMiniEhd',
        'visualFeaturesVersion',
      );
      params.push(
        input.dominantL ?? null,
        input.dominantS ?? null,
        input.dominantOkHue ?? null,
        normalizeOptionalText(input.paletteVec) ?? null,
        normalizeOptionalText(input.paletteJson) ?? null,
        normalizeOptionalText(input.visualPHash) ?? null,
        normalizeOptionalText(input.visualPHashFlip) ?? null,
        normalizeOptionalText(input.visualCldL) ?? null,
        normalizeOptionalText(input.visualCldAb) ?? null,
        normalizeOptionalText(input.visualMiniEhd) ?? null,
        input.visualFeaturesVersion ?? null,
      );
    }

    if (supportsV86) {
      columns.push(
        'sourceVideoAssetId',
        'sourceVideoTimestampMs',
        'videoBarcodeJson',
      );
      params.push(
        input.sourceVideoAssetId ?? null,
        input.sourceVideoTimestampMs != null ? Math.max(0, Math.round(input.sourceVideoTimestampMs)) : null,
        normalizeOptionalText(input.videoBarcodeJson) ?? null,
      );
    }

    const result = await db.runAsync(
      `INSERT INTO image_assets (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
      ...params,
    );

    if (groupIds.length > 0) {
      for (const groupId of groupIds) {
        await db.runAsync(
          'INSERT OR IGNORE INTO image_groups (imageAssetId, groupId, createdAt) VALUES (?, ?, ?)',
          result.lastInsertRowId,
          groupId,
          now
        );
      }
    }

    const derivedPaletteSlots =
      supportsV82 && (!input.paletteSlots || input.paletteSlots.length === 0) && input.paletteJson
        ? buildPaletteSlots(parsePaletteJsonSwatches(input.paletteJson))
        : input.paletteSlots;
    if (supportsV82 && derivedPaletteSlots && derivedPaletteSlots.length > 0) {
      await replaceImagePalettesInTransaction(db, result.lastInsertRowId, derivedPaletteSlots);
    }

    await touchParentRecords(db, input.ipId, primaryGroupId);

    const record = await this.findById(db, result.lastInsertRowId, {
      includeDeleted: true,
      mediaType: input.mediaType ?? 'image',
    });
    if (!record) {
      throw new Error(`Image asset ${result.lastInsertRowId} was created but could not be reloaded.`);
    }

    const registeredSpace = getRegisteredDatabaseSpace(db);
    bumpDataEpoch('media', registeredSpace);
    if (input.dominantHue == null || (supportsV82 && (input.visualFeaturesVersion ?? 0) < 2)) {
      bumpDataEpoch('mediaColorInput', registeredSpace);
    }
    if (registeredSpace && supportsV82) {
      upsertVisualFeatureRecords(registeredSpace, [
        {
          id: record.id,
          mediaType: record.mediaType,
          width: record.width,
          height: record.height,
          visualHash: record.visualHash,
          dominantHue: record.dominantHue,
          visualPHash: record.visualPHash,
          visualPHashFlip: record.visualPHashFlip,
          visualCldL: record.visualCldL,
          visualCldAb: record.visualCldAb,
          visualMiniEhd: record.visualMiniEhd,
          paletteVec: record.paletteVec,
        },
      ]);
    }
    return record;
  },

  async update(db: SQLiteDatabase, id: number, input: UpdateImageAssetInput): Promise<ImageAssetRecord | null> {
    const current = await this.findById(db, id, {
      includeDeleted: true,
      mediaType: 'all',
    });
    if (!current) {
      return null;
    }

    const nextGroupIds =
      input.groupIds !== undefined
        ? normalizeGroupIds(input.groupIds)
        : input.groupId !== undefined
          ? normalizeGroupIds(input.groupId != null ? [input.groupId] : [])
          : null;
    const nextPrimaryGroupId = nextGroupIds ? nextGroupIds[0] ?? null : input.groupId;
    const nextIpId = input.ipId ?? current.ipId;

    if (nextGroupIds) {
      await ensureGroupsBelongToIp(db, nextGroupIds, nextIpId);
    } else if (nextPrimaryGroupId != null) {
      await ensureGroupBelongsToIp(db, nextPrimaryGroupId, nextIpId);
    }

    const updates = buildUpdateStatement({
      ipId: input.ipId,
      importBatchId: input.importBatchId,
      sourceOrder: input.sourceOrder,
      groupId: nextPrimaryGroupId,
      mediaType: input.mediaType,
      originalFileUri:
        input.originalFileUri !== undefined
          ? requireNonEmptyText(input.originalFileUri, 'Original file URI')
          : undefined,
      thumbnailFileUri: normalizeOptionalText(input.thumbnailFileUri),
      coverThumbnailFileUri: normalizeOptionalText(input.coverThumbnailFileUri),
      originalFilename:
        input.originalFilename !== undefined
          ? requireNonEmptyText(input.originalFilename, 'Original filename')
          : undefined,
      internalFilename:
        input.internalFilename !== undefined
          ? requireNonEmptyText(input.internalFilename, 'Internal filename')
          : undefined,
      width: input.width,
      height: input.height,
      durationMs: input.durationMs,
      mimeType: input.mimeType !== undefined ? requireNonEmptyText(input.mimeType, 'MIME type') : undefined,
      fileSize: input.fileSize,
      isFavorite: input.isFavorite !== undefined ? booleanToSqlite(input.isFavorite) : undefined,
      note: normalizeOptionalText(input.note),
      deletedAt: input.deletedAt,
      lastViewedAt: input.lastViewedAt,
      lastPlaybackPositionMs: input.lastPlaybackPositionMs,
      previewStatus: input.previewStatus,
      contentHash: normalizeOptionalText(input.contentHash),
      visualHash: normalizeOptionalText(input.visualHash),
      dominantHex: normalizeOptionalText(input.dominantHex),
      dominantHue: input.dominantHue,
      ...(await hasV82VisualColumns(db)
        ? {
            dominantL: input.dominantL,
            dominantS: input.dominantS,
            dominantOkHue: input.dominantOkHue,
            paletteVec: normalizeOptionalText(input.paletteVec),
            paletteJson: normalizeOptionalText(input.paletteJson),
            visualPHash: normalizeOptionalText(input.visualPHash),
            visualPHashFlip: normalizeOptionalText(input.visualPHashFlip),
            visualCldL: normalizeOptionalText(input.visualCldL),
            visualCldAb: normalizeOptionalText(input.visualCldAb),
            visualMiniEhd: normalizeOptionalText(input.visualMiniEhd),
            visualFeaturesVersion: input.visualFeaturesVersion,
          }
        : {}),
      ...(await hasV86VideoLabColumns(db)
        ? {
            sourceVideoAssetId: input.sourceVideoAssetId,
            sourceVideoTimestampMs:
              input.sourceVideoTimestampMs !== undefined
                ? input.sourceVideoTimestampMs != null
                  ? Math.max(0, Math.round(input.sourceVideoTimestampMs))
                  : null
                : undefined,
            videoBarcodeJson: normalizeOptionalText(input.videoBarcodeJson),
          }
        : {}),
      updatedAt: createTimestamp(),
    });

    if (!updates.setClause && !nextGroupIds && !input.paletteSlots) {
      return current;
    }

    let changedCount = 0;
    const supportsV82 = await hasV82VisualColumns(db);
    await db.withTransactionAsync(async () => {
      if (updates.setClause) {
        const result = await db.runAsync(
          `UPDATE image_assets SET ${updates.setClause} WHERE id = ?`,
          ...updates.values,
          id
        );
        changedCount = result.changes;
      } else {
        await db.runAsync('UPDATE image_assets SET updatedAt = ? WHERE id = ?', createTimestamp(), id);
        changedCount = 1;
      }

      if (nextGroupIds) {
        await replaceImageGroupsInTransaction(db, id, nextGroupIds, createTimestamp());
      }
      if (supportsV82 && input.paletteSlots) {
        await replaceImagePalettesInTransaction(db, id, input.paletteSlots);
      }
    });

    if (changedCount === 0) {
      return null;
    }

    const nextGroupId = nextGroupIds ? nextGroupIds[0] ?? null : input.groupId !== undefined ? input.groupId : current.groupId;
    await touchParentRecords(db, nextIpId, nextGroupId);

    if (current.ipId !== nextIpId || current.groupId !== nextGroupId) {
      await touchParentRecords(db, current.ipId, current.groupId);
    }

    const record = await this.findById(db, id, { includeDeleted: true, mediaType: input.mediaType ?? current.mediaType });
    bumpDataEpoch('media', getRegisteredDatabaseSpace(db));
    return record;
  },

  async findById(db: SQLiteDatabase, id: number, options?: ImageAssetQueryOptions): Promise<ImageAssetRecord | null> {
    const deletedFilter = buildDeletedFilter('', options);
    const row = await db.getFirstAsync<ImageAssetRow>(
      `SELECT * FROM image_assets WHERE id = ?${deletedFilter ? ` AND ${deletedFilter}` : ''}`,
      id
    );

    return row ? mapImageAssetRow(row) : null;
  },

  async findAll(db: SQLiteDatabase, options?: ImageAssetQueryOptions): Promise<ImageAssetRecord[]> {
    const deletedFilter = buildDeletedFilter('', options);
    const rows = await db.getAllAsync<ImageAssetRow>(
      `SELECT * FROM image_assets${deletedFilter ? ` WHERE ${deletedFilter}` : ''} ORDER BY updatedAt DESC, id DESC`
    );

    return rows.map(mapImageAssetRow);
  },

  async findRecentByIpId(db: SQLiteDatabase, ipId: number, limit = 6, options?: ImageAssetQueryOptions): Promise<ImageListItem[]> {
    const rows = await db.getAllAsync<ImageListItemRow>(
      `${IMAGE_LIST_SELECT}
       WHERE image_assets.ipId = ? AND ${buildDeletedFilter('image_assets', options)}
       GROUP BY image_assets.id
       ORDER BY image_assets.createdAt DESC, image_assets.id DESC
       LIMIT ?`,
      ipId,
      limit
    );

    return rows.map(mapImageListItemRow);
  },

  async findByIpId(db: SQLiteDatabase, ipId: number, options?: ImageListQueryOptions): Promise<ImageListItem[]> {
    const queryParts = await resolveImageListQueryParts(db, ['image_assets.ipId = ?'], [ipId], options);
    const limit = typeof options?.limit === 'number' && Number.isFinite(options.limit) && options.limit > 0
      ? Math.floor(options.limit)
      : null;
    const rows = await db.getAllAsync<ImageListItemRow>(
      `${IMAGE_LIST_SELECT}
       ${queryParts.whereClause}
       GROUP BY image_assets.id
       ${queryParts.orderByClause}${limit != null ? '\n       LIMIT ?' : ''}`,
      ...(limit != null ? [...queryParts.values, limit] : queryParts.values)
    );

    return rows.map(mapImageListItemRow);
  },

  async findByImportBatchId(db: SQLiteDatabase, importBatchId: number, options?: ImageListQueryOptions): Promise<ImageListItem[]> {
    const queryParts = await resolveImageListQueryParts(db, ['image_assets.importBatchId = ?'], [importBatchId], options);
    const rows = await db.getAllAsync<ImageListItemRow>(
      `${IMAGE_LIST_SELECT}
       ${queryParts.whereClause}
       GROUP BY image_assets.id
       ${queryParts.orderByClause}`,
      ...queryParts.values
    );

    return rows.map(mapImageListItemRow);
  },

  async findFiltered(db: SQLiteDatabase, options?: ImageListQueryOptions): Promise<ImageListItem[]> {
    const queryParts = await resolveImageListQueryParts(db, [], [], options);
    const limit = typeof options?.limit === 'number' && Number.isFinite(options.limit) && options.limit > 0
      ? Math.floor(options.limit)
      : null;
    const rows = await db.getAllAsync<ImageListItemRow>(
      `${IMAGE_LIST_SELECT}
       ${queryParts.whereClause}
       GROUP BY image_assets.id
       ${queryParts.orderByClause}${limit != null ? '\n       LIMIT ?' : ''}`,
      ...(limit != null ? [...queryParts.values, limit] : queryParts.values)
    );

    return rows.map(mapImageListItemRow);
  },

  async getFilteredStorageSummary(
    db: SQLiteDatabase,
    options?: ImageListQueryOptions
  ): Promise<{ count: number; totalBytes: number }> {
    const queryParts = await resolveImageListQueryParts(db, [], [], options);
    const row = await db.getFirstAsync<{ count: number; totalBytes: number | null }>(
      `SELECT COUNT(DISTINCT image_assets.id) AS count, COALESCE(SUM(image_assets.fileSize), 0) AS totalBytes
       FROM image_assets
       INNER JOIN ips ON ips.id = image_assets.ipId
       ${queryParts.whereClause}`,
      ...queryParts.values
    );
    return { count: row?.count ?? 0, totalBytes: row?.totalBytes ?? 0 };
  },

  async findSimilarImageIds(db: SQLiteDatabase, options?: ImageListQueryOptions): Promise<number[]> {
    const queryParts = buildImageListQueryParts(
      ['image_assets.visualHash IS NOT NULL', "LENGTH(TRIM(image_assets.visualHash)) = 16"],
      [],
      { ...options, mediaType: 'image' },
    );
    const rows = await db.getAllAsync<{ id: number; visualHash: string | null }>(
      `SELECT image_assets.id, image_assets.visualHash
       FROM image_assets
       INNER JOIN ips ON ips.id = image_assets.ipId
       ${queryParts.whereClause}
       GROUP BY image_assets.id
       ORDER BY image_assets.id DESC`,
      ...queryParts.values
    );

    const idsByExactHash = new Map<string, number[]>();
    for (const row of rows) {
      if (!isVisualHash(row.visualHash)) {
        continue;
      }
      const normalized = row.visualHash.toLowerCase();
      const bucket = idsByExactHash.get(normalized);
      if (bucket) {
        bucket.push(row.id);
      } else {
        idsByExactHash.set(normalized, [row.id]);
      }
    }

    const similarIds = new Set<number>();
    const uniqueHashes: string[] = [];
    for (const [hash, bucket] of idsByExactHash.entries()) {
      uniqueHashes.push(hash);
      if (bucket.length > 1) {
        for (const id of bucket) {
          similarIds.add(id);
        }
      }
    }

    // Bound pairwise Hamming comparisons to the most recent 2,500 unique hashes so 10k+ libraries never stall the UI thread.
    const compareHashes = uniqueHashes.slice(0, 2500);
    const hashCount = compareHashes.length;
    const hiWords = new Uint32Array(hashCount);
    const loWords = new Uint32Array(hashCount);
    for (let i = 0; i < hashCount; i += 1) {
      const hex = compareHashes[i];
      hiWords[i] = Number.parseInt(hex.slice(0, 8), 16) >>> 0;
      loWords[i] = Number.parseInt(hex.slice(8, 16), 16) >>> 0;
    }

    for (let i = 0; i < hashCount; i += 1) {
      const leftHi = hiWords[i];
      const leftLo = loWords[i];
      for (let j = i + 1; j < hashCount; j += 1) {
        const dist = popcount32(leftHi ^ hiWords[j]) + popcount32(leftLo ^ loWords[j]);
        if (dist <= VISUAL_HASH_REVIEW_DISTANCE_THRESHOLD) {
          const leftIds = idsByExactHash.get(compareHashes[i]);
          const rightIds = idsByExactHash.get(compareHashes[j]);
          if (leftIds) {
            for (const id of leftIds) similarIds.add(id);
          }
          if (rightIds) {
            for (const id of rightIds) similarIds.add(id);
          }
        }
      }
    }

    return [...similarIds];
  },

  async findVisuallySimilarMatches(
    db: SQLiteDatabase,
    seedImage: Pick<
      ImageListItem,
      | 'id'
      | 'mediaType'
      | 'width'
      | 'height'
      | 'visualHash'
      | 'dominantHue'
      | 'visualPHash'
      | 'visualPHashFlip'
      | 'visualCldL'
      | 'visualCldAb'
      | 'visualMiniEhd'
      | 'paletteVec'
    >,
    options?: ImageListQueryOptions & {
      similarityMode?: VisualSimilarityMode;
      paletteToneVariant?: PaletteToneVariant;
    },
    limit = 80
  ): Promise<Array<{ id: number; score: number; reason: SimilarMatchReason; flipped: boolean }>> {
    const mode: VisualSimilarityMode = options?.similarityMode ?? 'balanced';
    const paletteToneVariant: PaletteToneVariant = options?.paletteToneVariant ?? 'similar';
    const mediaFilter = mode === 'palette' ? (options?.mediaType ?? 'all') : 'image';
    const queryParts = buildImageListQueryParts([], [], { ...options, mediaType: mediaFilter });

    const candidateRows = await db.getAllAsync<{ id: number }>(
      `SELECT image_assets.id
       FROM image_assets
       INNER JOIN ips ON ips.id = image_assets.ipId
       ${queryParts.whereClause}
       GROUP BY image_assets.id`,
      ...queryParts.values
    );
    const allowedCandidateIds = new Set<number>(candidateRows.map((row) => row.id));
    if (allowedCandidateIds.size === 0) {
      return [];
    }

    return rankSimilarVisualMatches(db, seedImage, allowedCandidateIds, {
      mode,
      paletteToneVariant,
      limit,
    });
  },

  async findVisuallySimilarIds(
    db: SQLiteDatabase,
    seedImage: Pick<
      ImageListItem,
      | 'id'
      | 'mediaType'
      | 'width'
      | 'height'
      | 'visualHash'
      | 'dominantHue'
      | 'visualPHash'
      | 'visualPHashFlip'
      | 'visualCldL'
      | 'visualCldAb'
      | 'visualMiniEhd'
      | 'paletteVec'
    >,
    options?: ImageListQueryOptions & {
      similarityMode?: VisualSimilarityMode;
      paletteToneVariant?: PaletteToneVariant;
    },
    limit = 80
  ): Promise<number[]> {
    const matches = await this.findVisuallySimilarMatches(db, seedImage, options, limit);
    return matches.map((item) => item.id);
  },

  async findRecipeMatchedImageIdsDetailed(
    db: SQLiteDatabase,
    targets: ReadonlyArray<OklabWeightedTarget>,
    options?: ImageListQueryOptions,
    limit = 160
  ): Promise<RankedRecipePaletteResult> {
    if (targets.length === 0) {
      return { ids: [], exactCount: 0, fallbackCount: 0 };
    }
    const queryParts = buildImageListQueryParts([], [], {
      ...options,
      mediaType: options?.mediaType ?? 'all',
    });
    const candidateRows = await db.getAllAsync<{ id: number }>(
      `SELECT image_assets.id
       FROM image_assets
       INNER JOIN ips ON ips.id = image_assets.ipId
       ${queryParts.whereClause}
       GROUP BY image_assets.id`,
      ...queryParts.values
    );
    const allowedCandidateIds = new Set<number>(candidateRows.map((row) => row.id));
    if (allowedCandidateIds.size === 0) {
      return { ids: [], exactCount: 0, fallbackCount: 0 };
    }
    return rankRecipePaletteMatchesDetailed(db, targets, allowedCandidateIds, limit);
  },

  async findRecipeMatchedImageIds(
    db: SQLiteDatabase,
    targets: ReadonlyArray<OklabWeightedTarget>,
    options?: ImageListQueryOptions,
    limit = 160
  ): Promise<number[]> {
    const detailed = await this.findRecipeMatchedImageIdsDetailed(db, targets, options, limit);
    return detailed.ids;
  },

  /**
   * Lightweight chromatic observatory projection for ChromaticConstellationModal.
   * Explicitly excludes videos, deleted assets, and unindexed assets (`dominantHex IS NULL`)
   * so uncolored images never clump at the center of the polar chart.
   */
  async listChromaticConstellationPoints(
    db: SQLiteDatabase,
    limit = 1200,
    options?: { ipId?: number },
  ): Promise<{ items: ConstellationSourcePoint[]; unindexedCount: number }> {
    const safeLimit = Math.max(1, Math.min(1200, Math.floor(limit)));
    const targetIpId = options?.ipId != null ? options.ipId : null;
    const hasV82 = await hasV82VisualColumns(db);
    const okColumnsSql = hasV82
      ? 'image_assets.dominantOkHue, image_assets.dominantL'
      : 'NULL AS dominantOkHue, NULL AS dominantL';

    const ipClause = targetIpId != null ? 'AND image_assets.ipId = ?' : '';
    const ipUnindexedClause = targetIpId != null ? 'AND ipId = ?' : '';
    const pointsParams = targetIpId != null ? [targetIpId, safeLimit] : [safeLimit];
    const unindexedParams = targetIpId != null ? [targetIpId] : [];

    const [rows, unindexedRow] = await Promise.all([
      db.getAllAsync<{
        id: number;
        ipId: number;
        ipName: string;
        originalFilename: string;
        dominantHex: string | null;
        dominantHue: number | null;
        dominantOkHue: number | null;
        dominantL: number | null;
        width: number | null;
        height: number | null;
        thumbnailFileUri: string | null;
        coverThumbnailFileUri: string | null;
        originalFileUri: string;
        isFavorite: number;
        createdAt: string | null;
      }>(
        `SELECT
           image_assets.id,
           image_assets.ipId,
           ips.name AS ipName,
           image_assets.originalFilename,
           image_assets.dominantHex,
           image_assets.dominantHue,
           ${okColumnsSql},
           image_assets.width,
           image_assets.height,
           image_assets.thumbnailFileUri,
           image_assets.coverThumbnailFileUri,
           image_assets.originalFileUri,
           image_assets.isFavorite,
           image_assets.createdAt
         FROM image_assets
         INNER JOIN ips ON ips.id = image_assets.ipId
         WHERE image_assets.deletedAt IS NULL
           AND image_assets.mediaType = 'image'
           AND image_assets.dominantHex IS NOT NULL
           AND TRIM(image_assets.dominantHex) != ''
           ${ipClause}
         ORDER BY image_assets.isFavorite DESC, image_assets.createdAt DESC, image_assets.id DESC
         LIMIT ?`,
        ...pointsParams,
      ),
      db.getFirstAsync<{ count: number }>(
        `SELECT COUNT(*) AS count
         FROM image_assets
         WHERE deletedAt IS NULL
           AND mediaType = 'image'
           AND (dominantHex IS NULL OR TRIM(dominantHex) = '')
           ${ipUnindexedClause}`,
        ...unindexedParams,
      ),
    ]);

    return {
      items: rows.map((row) => ({
        id: row.id,
        ipId: row.ipId,
        ipName: row.ipName,
        originalFilename: row.originalFilename,
        dominantHex: row.dominantHex,
        dominantHue: row.dominantHue,
        dominantOkHue: row.dominantOkHue,
        dominantL: row.dominantL,
        dominantC: null,
        width: row.width,
        height: row.height,
        thumbnailFileUri: row.thumbnailFileUri,
        coverThumbnailFileUri: row.coverThumbnailFileUri,
        originalFileUri: row.originalFileUri,
        isFavorite: Boolean(row.isFavorite),
        createdAt: row.createdAt,
      })),
      unindexedCount: unindexedRow?.count ?? 0,
    };
  },

  async findRepeatedAttributeImageIds(
    db: SQLiteDatabase,
    options: ImageListQueryOptions,
    filters: { sameSize?: boolean; sameFileSignature?: boolean; filenamePrefix?: boolean }
  ): Promise<number[]> {
    if (!filters.sameSize && !filters.sameFileSignature && !filters.filenamePrefix) {
      return [];
    }
    const queryParts = buildImageListQueryParts([], [], { ...options, mediaType: 'image' });
    const rows = await db.getAllAsync<{
      id: number;
      width: number;
      height: number;
      fileSize: number;
      originalFilename: string;
    }>(
      `SELECT image_assets.id, image_assets.width, image_assets.height, image_assets.fileSize, image_assets.originalFilename
       FROM image_assets
       INNER JOIN ips ON ips.id = image_assets.ipId
       ${queryParts.whereClause}
       GROUP BY image_assets.id`,
      ...queryParts.values
    );
    const sizeCounts = new Map<string, number>();
    const signatureCounts = new Map<string, number>();
    const prefixCounts = new Map<string, number>();
    const prefixById = new Map<number, string | null>();
    for (const row of rows) {
      const sizeKey = `${row.width}x${row.height}`;
      const signatureKey = `${sizeKey}:${row.fileSize}`;
      const prefix = getRepositoryFilenamePrefix(row.originalFilename);
      sizeCounts.set(sizeKey, (sizeCounts.get(sizeKey) ?? 0) + 1);
      signatureCounts.set(signatureKey, (signatureCounts.get(signatureKey) ?? 0) + 1);
      prefixById.set(row.id, prefix);
      if (prefix) prefixCounts.set(prefix, (prefixCounts.get(prefix) ?? 0) + 1);
    }
    return rows
      .filter((row) => {
        const sizeKey = `${row.width}x${row.height}`;
        if (filters.sameSize && (sizeCounts.get(sizeKey) ?? 0) <= 1) return false;
        if (filters.sameFileSignature && (signatureCounts.get(`${sizeKey}:${row.fileSize}`) ?? 0) <= 1) return false;
        if (filters.filenamePrefix) {
          const prefix = prefixById.get(row.id);
          if (!prefix || (prefixCounts.get(prefix) ?? 0) <= 1) return false;
        }
        return true;
      })
      .map((row) => row.id);
  },

  async findFilteredPage(db: SQLiteDatabase, options?: ImageListQueryOptions & PageRequest): Promise<PageResult<ImageListItem>> {
    const limit = Math.max(1, Math.min(100, Math.floor(options?.limit ?? 20)));
    const offset = Math.max(0, Math.floor(options?.offset ?? 0));
    const queryParts = buildImageListQueryParts([], [], options);
    const countRow = await db.getFirstAsync<{ count: number }>(`SELECT COUNT(DISTINCT image_assets.id) AS count FROM image_assets INNER JOIN ips ON ips.id = image_assets.ipId ${queryParts.whereClause}`, ...queryParts.values);
    const rows = await db.getAllAsync<ImageListItemRow>(
      `${IMAGE_LIST_SELECT}
       ${queryParts.whereClause}
       GROUP BY image_assets.id
       ${queryParts.orderByClause}
       LIMIT ? OFFSET ?`,
      ...queryParts.values,
      limit + 1,
      offset
    );
    return {
      items: rows.slice(0, limit).map(mapImageListItemRow),
      hasMore: rows.length > limit,
      totalCount: countRow?.count ?? 0,
    };
  },

  async countFilteredCursorPage(
    db: SQLiteDatabase,
    request: MediaCursorPageRequest = {}
  ): Promise<number> {
    const sort = resolveMediaCursorSort(request.orderBy);
    const base = buildMediaCursorBase(request, sort);
    const queryParts = buildImageListQueryParts(base.clauses, base.values, request);
    const row = await db.getFirstAsync<{ count: number }>(
      `SELECT COUNT(*) AS count
       FROM image_assets
       INNER JOIN ips ON ips.id = image_assets.ipId
       ${queryParts.whereClause}`,
      ...queryParts.values
    );
    return row?.count ?? 0;
  },

  async countFilteredMediaTypeBreakdown(
    db: SQLiteDatabase,
    request: MediaCursorPageRequest = {}
  ): Promise<{ totalCount: number; imageCount: number; videoCount: number }> {
    if (request.imageIds && request.imageIds.length === 0) {
      return { totalCount: 0, imageCount: 0, videoCount: 0 };
    }
    const normalizedRequest: MediaCursorPageRequest = {
      ...request,
      mediaType: request.mediaType ?? 'all',
    };
    const sort = resolveMediaCursorSort(normalizedRequest.orderBy);
    const base = buildMediaCursorBase(normalizedRequest, sort);
    const queryParts = buildImageListQueryParts(base.clauses, base.values, normalizedRequest);
    const row = await db.getFirstAsync<{
      totalCount: number;
      imageCount: number | null;
      videoCount: number | null;
    }>(
      `SELECT
         COUNT(*) AS totalCount,
         COALESCE(SUM(CASE WHEN image_assets.mediaType = 'image' THEN 1 ELSE 0 END), 0) AS imageCount,
         COALESCE(SUM(CASE WHEN image_assets.mediaType = 'video' THEN 1 ELSE 0 END), 0) AS videoCount
       FROM image_assets
       INNER JOIN ips ON ips.id = image_assets.ipId
       ${queryParts.whereClause}`,
      ...queryParts.values
    );
    return {
      totalCount: row?.totalCount ?? 0,
      imageCount: row?.imageCount ?? 0,
      videoCount: row?.videoCount ?? 0,
    };
  },

  async findRecentCoverUrisByGroupId(
    db: SQLiteDatabase,
    groupId: number,
    limit = 3
  ): Promise<string[]> {
    const safeLimit = Math.max(1, Math.min(12, Math.floor(limit)));
    const rows = await db.getAllAsync<{ coverUri: string | null }>(
      `SELECT ${SAFE_THUMBNAIL_OR_IMAGE_URI_SQL} AS coverUri
       FROM image_assets
       INNER JOIN image_groups ON image_groups.imageAssetId = image_assets.id
       WHERE image_groups.groupId = ?
         AND image_assets.deletedAt IS NULL
         AND (${SAFE_THUMBNAIL_OR_IMAGE_URI_SQL}) IS NOT NULL
       ORDER BY image_assets.createdAt DESC, image_assets.id DESC
       LIMIT ?`,
      groupId,
      safeLimit
    );
    return rows
      .map((row) => row.coverUri)
      .filter((uri): uri is string => Boolean(uri));
  },

  async findRecentCoverUrisByTagId(
    db: SQLiteDatabase,
    tagId: number,
    limit = 3
  ): Promise<string[]> {
    const safeLimit = Math.max(1, Math.min(12, Math.floor(limit)));
    const rows = await db.getAllAsync<{ coverUri: string | null }>(
      `SELECT ${SAFE_THUMBNAIL_OR_IMAGE_URI_SQL} AS coverUri
       FROM image_assets
       INNER JOIN image_tags ON image_tags.imageAssetId = image_assets.id
       WHERE image_tags.tagId = ?
         AND image_assets.deletedAt IS NULL
         AND (${SAFE_THUMBNAIL_OR_IMAGE_URI_SQL}) IS NOT NULL
       ORDER BY image_assets.createdAt DESC, image_assets.id DESC
       LIMIT ?`,
      tagId,
      safeLimit
    );
    return rows
      .map((row) => row.coverUri)
      .filter((uri): uri is string => Boolean(uri));
  },

  async findScopedCoverUrisByIds(
    db: SQLiteDatabase,
    imageIds: number[],
    scope: { groupId?: number; tagId?: number }
  ): Promise<Map<number, string>> {
    const validIds = [...new Set(imageIds.filter((id) => Number.isInteger(id) && id > 0))];
    const result = new Map<number, string>();
    if (validIds.length === 0) {
      return result;
    }

    const joins: string[] = [];
    const baseClauses = ['image_assets.deletedAt IS NULL'];
    const baseValues: Array<number | string> = [];

    if (scope.groupId != null) {
      joins.push('INNER JOIN image_groups ON image_groups.imageAssetId = image_assets.id');
      baseClauses.push('image_groups.groupId = ?');
      baseValues.push(scope.groupId);
    }
    if (scope.tagId != null) {
      joins.push('INNER JOIN image_tags ON image_tags.imageAssetId = image_assets.id');
      baseClauses.push('image_tags.tagId = ?');
      baseValues.push(scope.tagId);
    }

    const chunkedIn = buildChunkedInCondition('image_assets.id', validIds);
    const rows = await db.getAllAsync<{ id: number; coverUri: string | null }>(
      `SELECT DISTINCT
         image_assets.id,
         (${SAFE_THUMBNAIL_OR_IMAGE_URI_SQL}) AS coverUri
       FROM image_assets
       ${joins.join('\n       ')}
       WHERE ${[...baseClauses, chunkedIn.clause].join(' AND ')}`,
      ...baseValues,
      ...chunkedIn.values
    );

    for (const row of rows) {
      if (row.coverUri) {
        result.set(row.id, row.coverUri);
      }
    }
    return result;
  },

  async findFilteredCursorPage(
    db: SQLiteDatabase,
    request: MediaCursorPageRequest = {}
  ): Promise<MediaPageResult<ImageListItem>> {
    const limit = normalizeMediaCursorLimit(request.limit);
    const direction = request.direction ?? 'after';

    if (request.preserveImageIdsOrder && request.imageIds) {
      const orderedIds = request.imageIds.filter((id) => Number.isInteger(id) && id > 0);
      if (orderedIds.length === 0) {
        return emptyMediaPage();
      }
      const rawOffset =
        request.cursor && typeof request.cursor.sortValue === 'number' && Number.isFinite(request.cursor.sortValue)
          ? Math.max(0, Math.floor(request.cursor.sortValue))
          : 0;
      const sliceStart = direction === 'before' ? Math.max(0, rawOffset - limit) : rawOffset;
      const sliceEnd = direction === 'before' ? rawOffset : sliceStart + limit;
      const slicedIds = orderedIds.slice(sliceStart, sliceEnd);
      if (slicedIds.length === 0) {
        return emptyMediaPage();
      }
      const deletedFilter = buildDeletedFilter('image_assets', request);
      const chunkedIn = buildChunkedInCondition('image_assets.id', slicedIds);
      const rows = await db.getAllAsync<ImageListItemRow>(
        `${IMAGE_LIST_SELECT}
         WHERE ${chunkedIn.clause}${deletedFilter ? ` AND ${deletedFilter}` : ''}
         GROUP BY image_assets.id`,
        ...chunkedIn.values
      );
      const itemById = new Map<number, ImageListItem>();
      for (const row of rows) {
        const mapped = mapImageListItemRow(row);
        itemById.set(mapped.id, mapped);
      }
      const items = slicedIds
        .map((id) => itemById.get(id))
        .filter((item): item is ImageListItem => Boolean(item));
      const nextOffset = sliceStart + slicedIds.length;
      const hasOlder = nextOffset < orderedIds.length;
      const hasNewer = sliceStart > 0;
      return {
        items,
        olderCursor: hasOlder ? { id: slicedIds[slicedIds.length - 1], sortValue: nextOffset } : null,
        newerCursor: hasNewer ? { id: slicedIds[0], sortValue: sliceStart } : null,
        hasOlder,
        hasNewer,
      };
    }

    const useV82Chroma = request.orderBy === 'chromaAsc' && await hasV82VisualColumns(db);
    const sort = resolveMediaCursorSort(request.orderBy, useV82Chroma);
    const base = buildMediaCursorBase(request, sort);
    let orderByClause = `ORDER BY ${sort.expression} ${sort.ascending ? 'ASC' : 'DESC'}, image_assets.id ${sort.ascending ? 'ASC' : 'DESC'}`;
    if (request.cursor) {
      const boundary = buildMediaCursorBoundary(request.cursor, direction, sort);
      base.clauses.push(boundary.clause);
      base.values.push(...boundary.values);
      orderByClause = boundary.orderByClause;
    }
    const queryParts = buildImageListQueryPartsWithChroma(base.clauses, base.values, {
      ...request,
      orderBy: sort.orderBy,
    }, useV82Chroma);
    const rows = await db.getAllAsync<ImageListItemRow>(
      `${IMAGE_LIST_SELECT}
       ${queryParts.whereClause}
       GROUP BY image_assets.id
       ${orderByClause}
       LIMIT ?`,
      ...queryParts.values,
      limit + 1
    );
    const hasMore = rows.length > limit;
    const pageRows = rows.slice(0, limit);
    if (direction === 'before') {
      pageRows.reverse();
    }
    const items = pageRows.map(mapImageListItemRow);
    if (items.length === 0) {
      return emptyMediaPage();
    }
    return {
      items,
      olderCursor: createMediaCursor(items[items.length - 1], sort, useV82Chroma),
      newerCursor: createMediaCursor(items[0], sort, useV82Chroma),
      hasOlder: direction === 'after' ? hasMore : Boolean(request.cursor),
      hasNewer: direction === 'before' ? hasMore : Boolean(request.cursor),
    };
  },

  async findFilteredMediaIds(
    db: SQLiteDatabase,
    request: Omit<MediaCursorPageRequest, 'limit' | 'cursor' | 'direction'> = {}
  ): Promise<number[]> {
    let sanitizedImageIds: number[] | undefined;
    if (request.imageIds) {
      sanitizedImageIds = [...new Set(request.imageIds.filter((id) => Number.isInteger(id) && id > 0))];
      if (sanitizedImageIds.length === 0) {
        return [];
      }
    }

    const effectiveOrderBy =
      request.orderBy ?? (request.importBatchId != null ? 'sourceOrderAsc' : undefined);
    const useV82Chroma = effectiveOrderBy === 'chromaAsc' && await hasV82VisualColumns(db);
    const sort = resolveMediaCursorSort(effectiveOrderBy, useV82Chroma);

    if (request.preserveImageIdsOrder && sanitizedImageIds) {
      const { imageIds: _omitted, ...unscopedRequest } = request;
      const base = buildMediaCursorBase(unscopedRequest, sort);
      const queryParts = buildImageListQueryPartsWithChroma(base.clauses, base.values, {
        ...unscopedRequest,
        orderBy: sort.orderBy,
      }, useV82Chroma);
      const rows = await db.getAllAsync<{ id: number }>(
        `SELECT image_assets.id
         FROM image_assets
         INNER JOIN ips ON ips.id = image_assets.ipId
         ${queryParts.whereClause}
         GROUP BY image_assets.id`,
        ...queryParts.values
      );
      const allowedSet = new Set(rows.map((r) => r.id));
      return sanitizedImageIds.filter((id) => allowedSet.has(id));
    }

    // Avoid SQLite 999 variable limit when caller passes > 800 explicit imageIds
    if (sanitizedImageIds && sanitizedImageIds.length > 800) {
      const allowedSet = new Set(sanitizedImageIds);
      const { imageIds: _omitted, ...unscopedRequest } = request;
      const base = buildMediaCursorBase(unscopedRequest, sort);
      const orderByClause = `ORDER BY ${sort.expression} ${sort.ascending ? 'ASC' : 'DESC'}, image_assets.id ${sort.ascending ? 'ASC' : 'DESC'}`;
      const queryParts = buildImageListQueryPartsWithChroma(base.clauses, base.values, {
        ...unscopedRequest,
        orderBy: sort.orderBy,
      }, useV82Chroma);
      const rows = await db.getAllAsync<{ id: number }>(
        `SELECT image_assets.id
         FROM image_assets
         INNER JOIN ips ON ips.id = image_assets.ipId
         ${queryParts.whereClause}
         GROUP BY image_assets.id
         ${orderByClause}`,
        ...queryParts.values
      );
      return rows.map((row) => row.id).filter((id) => allowedSet.has(id));
    }

    const normalizedRequest = sanitizedImageIds
      ? { ...request, imageIds: sanitizedImageIds }
      : request;
    const base = buildMediaCursorBase(normalizedRequest, sort);
    const orderByClause = `ORDER BY ${sort.expression} ${sort.ascending ? 'ASC' : 'DESC'}, image_assets.id ${sort.ascending ? 'ASC' : 'DESC'}`;
    const queryParts = buildImageListQueryPartsWithChroma(base.clauses, base.values, {
      ...normalizedRequest,
      orderBy: sort.orderBy,
    }, useV82Chroma);
    const rows = await db.getAllAsync<{ id: number }>(
      `SELECT image_assets.id
       FROM image_assets
       INNER JOIN ips ON ips.id = image_assets.ipId
       ${queryParts.whereClause}
       GROUP BY image_assets.id
       ${orderByClause}`,
      ...queryParts.values
    );
    return rows.map((row) => row.id);
  },

  async findAllFiltered(
    db: SQLiteDatabase,
    request: Omit<MediaCursorPageRequest, 'limit' | 'cursor' | 'direction'> = {}
  ): Promise<ImageListItem[]> {
    const useV82Chroma = request.orderBy === 'chromaAsc' && await hasV82VisualColumns(db);
    const sort = resolveMediaCursorSort(request.orderBy, useV82Chroma);
    const base = buildMediaCursorBase(request, sort);
    const orderByClause = `ORDER BY ${sort.expression} ${sort.ascending ? 'ASC' : 'DESC'}, image_assets.id ${sort.ascending ? 'ASC' : 'DESC'}`;
    const queryParts = buildImageListQueryPartsWithChroma(base.clauses, base.values, {
      ...request,
      orderBy: sort.orderBy,
    }, useV82Chroma);
    const rows = await db.getAllAsync<ImageListItemRow>(
      `${IMAGE_LIST_SELECT}
       ${queryParts.whereClause}
       GROUP BY image_assets.id
       ${orderByClause}`,
      ...queryParts.values
    );
    return rows.map(mapImageListItemRow);
  },

  async findCursorPageAroundId(
    db: SQLiteDatabase,
    anchorId: number,
    request: Omit<MediaCursorPageRequest, 'cursor' | 'direction'> = {}
  ): Promise<MediaPageResult<ImageListItem>> {
    const limit = normalizeMediaCursorLimit(request.limit);
    if (request.preserveImageIdsOrder && request.imageIds) {
      const orderedIds = request.imageIds.filter((id) => Number.isInteger(id) && id > 0);
      const anchorIndex = orderedIds.indexOf(anchorId);
      if (anchorIndex < 0) {
        throw new Error(`Media anchor ${anchorId} was not found in the requested context.`);
      }
      const beforeLimit = Math.floor((limit - 1) / 2);
      const afterLimit = limit - beforeLimit - 1;
      const startIdx = Math.max(0, anchorIndex - beforeLimit);
      const endIdx = Math.min(orderedIds.length, anchorIndex + 1 + afterLimit);
      const sliceIds = orderedIds.slice(startIdx, endIdx);
      const deletedFilter = buildDeletedFilter('image_assets', request);
      const chunkedIn = buildChunkedInCondition('image_assets.id', sliceIds);
      const rows = await db.getAllAsync<ImageListItemRow>(
        `${IMAGE_LIST_SELECT}
         WHERE ${chunkedIn.clause}${deletedFilter ? ` AND ${deletedFilter}` : ''}
         GROUP BY image_assets.id`,
        ...chunkedIn.values
      );
      const byId = new Map<number, ImageListItem>();
      for (const row of rows) {
        const mapped = mapImageListItemRow(row);
        byId.set(mapped.id, mapped);
      }
      const items = sliceIds.map((id) => byId.get(id)).filter((item): item is ImageListItem => Boolean(item));
      if (!items.some((item) => item.id === anchorId)) {
        throw new Error(`Media anchor ${anchorId} was not found in the requested context.`);
      }
      return {
        items,
        olderCursor: endIdx < orderedIds.length ? { id: sliceIds[sliceIds.length - 1], sortValue: endIdx } : null,
        newerCursor: startIdx > 0 ? { id: sliceIds[0], sortValue: startIdx } : null,
        hasOlder: endIdx < orderedIds.length,
        hasNewer: startIdx > 0,
      };
    }

    const useV82Chroma = request.orderBy === 'chromaAsc' && await hasV82VisualColumns(db);
    const sort = resolveMediaCursorSort(request.orderBy, useV82Chroma);
    const base = buildMediaCursorBase(request, sort);
    base.clauses.push('image_assets.id = ?');
    base.values.push(anchorId);
    const anchorQuery = buildImageListQueryPartsWithChroma(base.clauses, base.values, {
      ...request,
      orderBy: sort.orderBy,
    }, useV82Chroma);
    const anchorRow = await db.getFirstAsync<ImageListItemRow>(
      `${IMAGE_LIST_SELECT}
       ${anchorQuery.whereClause}
       GROUP BY image_assets.id
       LIMIT 1`,
      ...anchorQuery.values
    );
    if (!anchorRow) {
      throw new Error(`Media anchor ${anchorId} was not found in the requested context.`);
    }
    const anchor = mapImageListItemRow(anchorRow);
    const anchorCursor = createMediaCursor(anchor, sort, useV82Chroma);
    const beforeLimit = Math.floor((limit - 1) / 2);
    const afterLimit = limit - beforeLimit - 1;
    const beforePage = beforeLimit > 0
      ? await this.findFilteredCursorPage(db, { ...request, cursor: anchorCursor, direction: 'before', limit: beforeLimit })
      : emptyMediaPage<ImageListItem>();
    const afterPage = afterLimit > 0
      ? await this.findFilteredCursorPage(db, { ...request, cursor: anchorCursor, direction: 'after', limit: afterLimit })
      : emptyMediaPage<ImageListItem>();
    const items = [...beforePage.items, anchor, ...afterPage.items];
    return {
      items,
      olderCursor: createMediaCursor(items[items.length - 1], sort, useV82Chroma),
      newerCursor: createMediaCursor(items[0], sort, useV82Chroma),
      hasOlder: afterPage.hasOlder,
      hasNewer: beforePage.hasNewer,
    };
  },

  async findByIds(db: SQLiteDatabase, ids: number[], options?: ImageListQueryOptions): Promise<ImageListItem[]> {
    const chunks = chunkIds(ids);
    if (chunks.length === 0) {
      return [];
    }
    const useV82Chroma = options?.orderBy === 'chromaAsc' && await hasV82VisualColumns(db);
    if (chunks.length === 1) {
      const inClause = buildInClause(chunks[0]);
      const deletedFilter = buildDeletedFilter('image_assets', options);
      const rows = await db.getAllAsync<ImageListItemRow>(
        `${IMAGE_LIST_SELECT}
         WHERE image_assets.id IN (${inClause.placeholders})${deletedFilter ? ` AND ${deletedFilter}` : ''}
         GROUP BY image_assets.id
         ${buildOrderByClause(options?.orderBy, useV82Chroma)}`,
        ...inClause.values
      );
      return rows.map(mapImageListItemRow);
    }

    const deletedFilter = buildDeletedFilter('image_assets', options);
    const inCond = buildChunkedInCondition('image_assets.id', ids);
    const rows = await db.getAllAsync<ImageListItemRow>(
      `${IMAGE_LIST_SELECT}
       WHERE ${inCond.clause}${deletedFilter ? ` AND ${deletedFilter}` : ''}
       GROUP BY image_assets.id
       ${buildOrderByClause(options?.orderBy, useV82Chroma)}`,
      ...inCond.values
    );

    return rows.map(mapImageListItemRow);
  },

  async findByGroupId(db: SQLiteDatabase, groupId: number, options?: ImageListQueryOptions): Promise<ImageListItem[]> {
    const queryParts = await resolveImageListQueryParts(
      db,
      ['EXISTS (SELECT 1 FROM image_groups AS filter_groups WHERE filter_groups.imageAssetId = image_assets.id AND filter_groups.groupId = ?)'],
      [groupId],
      options
    );
    const rows = await db.getAllAsync<ImageListItemRow>(
      `${IMAGE_LIST_SELECT}
       ${queryParts.whereClause}
       GROUP BY image_assets.id
       ${queryParts.orderByClause}`,
      ...queryParts.values
    );

    return rows.map(mapImageListItemRow);
  },

  async findByTagId(db: SQLiteDatabase, tagId: number, options?: ImageListQueryOptions): Promise<ImageListItem[]> {
    const queryParts = await resolveImageListQueryParts(db, [], [], {
      ...options,
      tagId,
    });
    const rows = await db.getAllAsync<ImageListItemRow>(
      `${IMAGE_LIST_SELECT}
       ${queryParts.whereClause}
       GROUP BY image_assets.id
       ${queryParts.orderByClause}`,
      ...queryParts.values
    );

    return rows.map(mapImageListItemRow);
  },

  async findFavorites(db: SQLiteDatabase, options?: ImageListQueryOptions): Promise<ImageListItem[]> {
    const queryParts = await resolveImageListQueryParts(db, [], [], {
      ...options,
      favoritesOnly: true,
    });
    const rows = await db.getAllAsync<ImageListItemRow>(
      `${IMAGE_LIST_SELECT}
       ${queryParts.whereClause}
       GROUP BY image_assets.id
       ${queryParts.orderByClause}`,
      ...queryParts.values
    );

    return rows.map(mapImageListItemRow);
  },

  async findRecentViewed(db: SQLiteDatabase, limit = 60, options?: ImageListQueryOptions): Promise<ImageListItem[]> {
    const queryParts = buildImageListQueryParts(['image_assets.lastViewedAt IS NOT NULL'], [], {
      ...options,
      orderBy: 'lastViewedAtDesc',
    });
    const useV82Chroma = options?.orderBy === 'chromaAsc' && await hasV82VisualColumns(db);
    const rows = await db.getAllAsync<ImageListItemRow>(
      `WITH recent_ids AS (
         SELECT image_assets.id
         FROM image_assets
         INNER JOIN ips ON ips.id = image_assets.ipId
         ${queryParts.whereClause}
         GROUP BY image_assets.id
         ORDER BY COALESCE(image_assets.lastViewedAt, '') DESC, image_assets.id DESC
         LIMIT ?
       )
       ${IMAGE_LIST_SELECT}
       WHERE image_assets.id IN (SELECT id FROM recent_ids)
       GROUP BY image_assets.id
       ${buildOrderByClause(options?.orderBy ?? 'lastViewedAtDesc', useV82Chroma)}`,
      ...queryParts.values,
      limit
    );

    return rows.map(mapImageListItemRow);
  },

  async findDeleted(db: SQLiteDatabase, options?: ImageAssetQueryOptions): Promise<ImageListItem[]> {
    const mediaFilter = options?.mediaType === 'all' ? '' : ` AND image_assets.mediaType = '${options?.mediaType ?? 'image'}'`;
    const rows = await db.getAllAsync<ImageListItemRow>(
      `${IMAGE_LIST_SELECT}
       WHERE image_assets.deletedAt IS NOT NULL${mediaFilter}
       GROUP BY image_assets.id
       ORDER BY image_assets.deletedAt DESC, image_assets.id DESC`
    );

    return rows.map(mapImageListItemRow);
  },

  async findDeletedByIpId(db: SQLiteDatabase, ipId: number, options?: ImageAssetQueryOptions): Promise<ImageListItem[]> {
    const mediaFilter = options?.mediaType === 'all' ? '' : ` AND image_assets.mediaType = '${options?.mediaType ?? 'image'}'`;
    const rows = await db.getAllAsync<ImageListItemRow>(
      `${IMAGE_LIST_SELECT}
       WHERE image_assets.deletedAt IS NOT NULL${mediaFilter} AND image_assets.ipId = ?
       GROUP BY image_assets.id
       ORDER BY image_assets.deletedAt DESC, image_assets.id DESC`,
      ipId
    );

    return rows.map(mapImageListItemRow);
  },

  async findDetailById(db: SQLiteDatabase, id: number, options?: ImageAssetQueryOptions): Promise<ImageDetailRecord | null> {
    const deletedFilter = buildDeletedFilter('image_assets', options);
    const row = await db.getFirstAsync<ImageDetailRow>(
      `${IMAGE_WITH_RELATIONS_SELECT}
       WHERE image_assets.id = ?${deletedFilter ? ` AND ${deletedFilter}` : ''}`,
      id
    );

    return row ? mapImageDetailRow(row) : null;
  },

  async findGroupsByImageId(db: SQLiteDatabase, imageId: number): Promise<GroupRecord[]> {
    const rows = await db.getAllAsync<GroupRow>(
      `SELECT groups.*
       FROM groups
       INNER JOIN image_groups ON image_groups.groupId = groups.id
       WHERE image_groups.imageAssetId = ?
       ORDER BY groups.isPinned DESC, groups.type ASC, groups.sortOrder ASC, image_groups.createdAt ASC, groups.id ASC`,
      imageId
    );

    return rows.map(mapGroupRow);
  },

  async countNeedsOrganizing(db: SQLiteDatabase, scope?: number | NeedsOrganizingScope): Promise<number> {
    const normalizedScope = typeof scope === 'number' ? { ipId: scope } : scope;
    const mode = normalizedScope?.mode ?? 'ungrouped';
    const modeClause =
      mode === 'untagged'
        ? 'NOT EXISTS (SELECT 1 FROM image_tags WHERE image_tags.imageAssetId = image_assets.id)'
        : mode === 'all-incomplete'
          ? '(NOT EXISTS (SELECT 1 FROM image_groups WHERE image_groups.imageAssetId = image_assets.id) OR NOT EXISTS (SELECT 1 FROM image_tags WHERE image_tags.imageAssetId = image_assets.id))'
          : 'NOT EXISTS (SELECT 1 FROM image_groups WHERE image_groups.imageAssetId = image_assets.id)';
    const clauses = [
      'image_assets.deletedAt IS NULL',
      modeClause,
    ];
    const values: number[] = [];

    if (normalizedScope?.ipId != null) {
      clauses.push('image_assets.ipId = ?');
      values.push(normalizedScope.ipId);
    }

    if (normalizedScope?.importBatchId != null) {
      clauses.push('image_assets.importBatchId = ?');
      values.push(normalizedScope.importBatchId);
    }

    const row = await db.getFirstAsync<CountRow>(
      `SELECT COUNT(*) AS count FROM image_assets WHERE ${clauses.join(' AND ')}`,
      ...values
    );
    return row?.count ?? 0;
  },

  async getOrganizationProgress(db: SQLiteDatabase, ipId: number): Promise<IpOrganizationProgress> {
    const row = await db.getFirstAsync<{
      totalCount: number;
      organizedCount: number;
      ungroupedCount: number;
      untaggedCount: number;
      recentImportUnorganizedCount: number;
    }>(
      `SELECT
        COUNT(*) AS totalCount,
        SUM(CASE
          WHEN EXISTS (SELECT 1 FROM image_groups WHERE image_groups.imageAssetId = image_assets.id)
          THEN 1 ELSE 0 END
        ) AS organizedCount,
        SUM(CASE
          WHEN NOT EXISTS (SELECT 1 FROM image_groups WHERE image_groups.imageAssetId = image_assets.id)
          THEN 1 ELSE 0 END
        ) AS ungroupedCount,
        SUM(CASE
          WHEN NOT EXISTS (SELECT 1 FROM image_tags WHERE image_tags.imageAssetId = image_assets.id)
          THEN 1 ELSE 0 END
        ) AS untaggedCount,
        SUM(CASE
          WHEN image_assets.importBatchId IS NOT NULL
           AND image_assets.createdAt >= datetime('now', '-14 days')
           AND (
             NOT EXISTS (SELECT 1 FROM image_groups WHERE image_groups.imageAssetId = image_assets.id)
           )
          THEN 1 ELSE 0 END
        ) AS recentImportUnorganizedCount
       FROM image_assets
       WHERE image_assets.ipId = ? AND image_assets.deletedAt IS NULL`,
      ipId
    );
    const totalCount = row?.totalCount ?? 0;
    const organizedCount = row?.organizedCount ?? 0;

    return {
      totalCount,
      organizedCount,
      organizationPercent: totalCount > 0 ? Math.round((organizedCount / totalCount) * 100) : 100,
      ungroupedCount: row?.ungroupedCount ?? 0,
      untaggedCount: row?.untaggedCount ?? 0,
      recentImportUnorganizedCount: row?.recentImportUnorganizedCount ?? 0,
    };
  },

  async countGlobalStaticImages(
    db: SQLiteDatabase,
    filter: 'curated' | 'favorites' | 'portrait' | 'landscape' = 'curated',
  ): Promise<number> {
    const clauses = ['deletedAt IS NULL', "mediaType = 'image'"];
    if (filter === 'favorites') {
      clauses.push('isFavorite = 1');
    } else if (filter === 'portrait') {
      clauses.push('height > width');
    } else if (filter === 'landscape') {
      clauses.push('width > height');
    }
    const row = await db.getFirstAsync<{ count: number }>(
      `SELECT COUNT(*) AS count
       FROM image_assets
       WHERE ${clauses.join(' AND ')}`,
    );
    return row?.count ?? 0;
  },

  async listGlobalExhibitionStaticImages(
    db: SQLiteDatabase,
    options?: {
      limit?: number;
      filter?: 'curated' | 'favorites' | 'portrait' | 'landscape';
    },
  ): Promise<ImageListItem[]> {
    const safeLimit = Math.max(12, Math.min(240, Math.floor(options?.limit ?? 180)));
    const filter = options?.filter ?? 'curated';
    const clauses = [
      'image_assets.deletedAt IS NULL',
      "image_assets.mediaType = 'image'",
    ];
    if (filter === 'favorites') {
      clauses.push('image_assets.isFavorite = 1');
    } else if (filter === 'portrait') {
      clauses.push('image_assets.height > image_assets.width');
    } else if (filter === 'landscape') {
      clauses.push('image_assets.width > image_assets.height');
    }

    const orderBy =
      filter === 'curated'
        ? 'ORDER BY image_assets.isFavorite DESC, image_assets.updatedAt DESC, image_assets.id DESC'
        : 'ORDER BY image_assets.createdAt DESC, image_assets.id DESC';

    const rows = await db.getAllAsync<ImageListItemRow>(
      `${IMAGE_LIST_SELECT}
       WHERE ${clauses.join(' AND ')}
       GROUP BY image_assets.id
       ${orderBy}
       LIMIT ?`,
      safeLimit,
    );
    return rows.map(mapImageListItemRow);
  },

  async findNeedsOrganizing(db: SQLiteDatabase, scope?: NeedsOrganizingScope | number): Promise<ImageListItem[]> {
    const normalizedScope = typeof scope === 'number' ? { ipId: scope } : scope;
    const mode = normalizedScope?.mode ?? 'ungrouped';
    const modeClause =
      mode === 'untagged'
        ? 'NOT EXISTS (SELECT 1 FROM image_tags WHERE image_tags.imageAssetId = image_assets.id)'
        : mode === 'all-incomplete'
          ? '(NOT EXISTS (SELECT 1 FROM image_groups WHERE image_groups.imageAssetId = image_assets.id) OR NOT EXISTS (SELECT 1 FROM image_tags WHERE image_tags.imageAssetId = image_assets.id))'
          : 'NOT EXISTS (SELECT 1 FROM image_groups WHERE image_groups.imageAssetId = image_assets.id)';
    const clauses = [
      'image_assets.deletedAt IS NULL',
      modeClause,
    ];
    const values: number[] = [];

    if (normalizedScope?.ipId != null) {
      clauses.push('image_assets.ipId = ?');
      values.push(normalizedScope.ipId);
    }

    if (normalizedScope?.importBatchId != null) {
      clauses.push('image_assets.importBatchId = ?');
      values.push(normalizedScope.importBatchId);
    }
    const orderByClause = normalizedScope?.importBatchId != null
      ? 'ORDER BY image_assets.sourceOrder ASC, image_assets.createdAt ASC, image_assets.id ASC'
      : 'ORDER BY image_assets.createdAt ASC, image_assets.id ASC';
    const rows = await db.getAllAsync<ImageListItemRow>(
      `${IMAGE_LIST_SELECT}
       WHERE ${clauses.join(' AND ')}
       GROUP BY image_assets.id
       ${orderByClause}`,
      ...values
    );

    return rows.map(mapImageListItemRow);
  },

  async findSuspectedDuplicateGroupsByImportBatchId(db: SQLiteDatabase, importBatchId: number): Promise<SuspectedDuplicateGroup[]> {
    const images = await this.findByImportBatchId(db, importBatchId);
    const groups = new Map<string, ImageListItem[]>();

    for (const image of images) {
      const key = `${image.width}x${image.height}:${image.fileSize}`;
      groups.set(key, [...(groups.get(key) ?? []), image]);
    }

    return [...groups.entries()]
      .map(([key, duplicateImages]) => ({
        key,
        width: duplicateImages[0]?.width ?? 0,
        height: duplicateImages[0]?.height ?? 0,
        fileSize: duplicateImages[0]?.fileSize ?? 0,
        images: duplicateImages,
      }))
      .filter((group) => group.images.length > 1)
      .sort((left, right) => right.images.length - left.images.length || right.fileSize - left.fileSize);
  },

  async findByContentHash(db: SQLiteDatabase, contentHash: string, options?: ImageListQueryOptions): Promise<ImageListItem[]> {
    const normalizedHash = normalizeOptionalText(contentHash);
    if (!normalizedHash) {
      return [];
    }

    const queryParts = buildImageListQueryParts(['image_assets.contentHash = ?'], [normalizedHash], {
      ...options,
      mediaType: options?.mediaType ?? 'all',
    });
    const rows = await db.getAllAsync<ImageListItemRow>(
      `${IMAGE_LIST_SELECT}
       ${queryParts.whereClause}
       GROUP BY image_assets.id
       ${queryParts.orderByClause}`,
      ...queryParts.values
    );

    return rows.map(mapImageListItemRow);
  },

  async findByVisualHash(db: SQLiteDatabase, visualHash: string, options?: ImageListQueryOptions): Promise<ImageListItem[]> {
    const normalizedHash = normalizeOptionalText(visualHash);
    if (!isVisualHash(normalizedHash)) {
      return [];
    }

    const queryParts = buildImageListQueryParts(["image_assets.visualHash IS NOT NULL", "image_assets.mediaType = 'image'"], [], options);
    const rows = await db.getAllAsync<ImageListItemRow>(
      `${IMAGE_LIST_SELECT}
       ${queryParts.whereClause}
       GROUP BY image_assets.id
       ${queryParts.orderByClause}`,
      ...queryParts.values
    );

    return rows
      .map(mapImageListItemRow)
      .filter((image) => {
        const distance = getVisualHashDistance(normalizedHash, image.visualHash);
        return distance != null && distance <= VISUAL_HASH_REVIEW_DISTANCE_THRESHOLD;
      });
  },

  async findExactDuplicateGroups(db: SQLiteDatabase, options?: ImageListQueryOptions): Promise<DuplicateImageGroup[]> {
    const duplicateOptions = {
      ...options,
      includeDeleted: false,
      mediaType: options?.mediaType ?? 'all',
    };
    const hashQuery = buildImageListQueryParts(
      ['image_assets.contentHash IS NOT NULL', "TRIM(image_assets.contentHash) <> ''"],
      [],
      duplicateOptions
    );
    const duplicateHashes = await db.getAllAsync<{ contentHash: string }>(
      `SELECT image_assets.contentHash
       FROM image_assets
       INNER JOIN ips ON ips.id = image_assets.ipId
       ${hashQuery.whereClause}
       GROUP BY image_assets.contentHash
       HAVING COUNT(*) > 1`,
      ...hashQuery.values
    );
    const images: ImageListItem[] = [];
    for (let offset = 0; offset < duplicateHashes.length; offset += 400) {
      const hashes = duplicateHashes.slice(offset, offset + 400).map((row) => row.contentHash);
      if (hashes.length === 0) continue;
      const placeholders = hashes.map(() => '?').join(', ');
      const query = buildImageListQueryParts(
        [`image_assets.contentHash IN (${placeholders})`],
        hashes,
        duplicateOptions
      );
      const rows = await db.getAllAsync<ImageListItemRow>(
        `${IMAGE_LIST_SELECT}
         ${query.whereClause}
         GROUP BY image_assets.id
         ${query.orderByClause}`,
        ...query.values
      );
      images.push(...rows.map(mapImageListItemRow));
    }
    const groups = new Map<string, ImageListItem[]>();

    for (const image of images) {
      if (!image.contentHash) {
        continue;
      }
      groups.set(image.contentHash, [...(groups.get(image.contentHash) ?? []), image]);
    }

    return [...groups.entries()]
      .filter(([, duplicateImages]) => duplicateImages.length > 1)
      .map(([key, duplicateImages]) => ({
        key,
        kind: 'exact' as const,
        confidence: 'exact' as const,
        contentHash: key,
        visualHash: null,
        images: duplicateImages,
      }))
      .sort((left, right) => right.images.length - left.images.length || left.key.localeCompare(right.key));
  },

  async findSimilarImageGroups(db: SQLiteDatabase, options?: ImageListQueryOptions): Promise<DuplicateImageGroup[]> {
    const images = await this.findFiltered(db, {
      ...options,
      includeDeleted: false,
      mediaType: 'image',
    });
    const groups: ImageListItem[][] = [];

    for (const image of images) {
      if (!isVisualHash(image.visualHash)) {
        continue;
      }
      const existingGroup = groups.find((groupImages) => belongsToVisualGroup(image, groupImages));
      if (existingGroup) {
        existingGroup.push(image);
      } else {
        groups.push([image]);
      }
    }

    return groups
      .filter((duplicateImages) => duplicateImages.length > 1)
      .map((duplicateImages) => ({
        key: duplicateImages[0]?.visualHash ?? 'similar',
        kind: 'similar' as const,
        confidence: 'review' as const,
        contentHash: null,
        visualHash: duplicateImages[0]?.visualHash ?? null,
        images: duplicateImages,
      }))
      .sort((left, right) => right.images.length - left.images.length || left.key.localeCompare(right.key));
  },

  async findAssetsMissingDuplicateHashes(db: SQLiteDatabase, limit = 50): Promise<ImageAssetRecord[]> {
    const rows = await db.getAllAsync<ImageAssetRow>(
      `SELECT *
       FROM image_assets
       WHERE deletedAt IS NULL
         AND (
           contentHash IS NULL
           OR (mediaType = 'image' AND visualHash IS NULL)
         )
       ORDER BY updatedAt ASC, id ASC
       LIMIT ?`,
      limit
    );

    return rows.map(mapImageAssetRow);
  },

  async updateDuplicateHashes(
    db: SQLiteDatabase,
    id: number,
    hashes: { contentHash?: string | null; visualHash?: string | null }
  ): Promise<ImageAssetRecord | null> {
    const updates = buildUpdateStatement({
      contentHash: normalizeOptionalText(hashes.contentHash),
      visualHash: normalizeOptionalText(hashes.visualHash),
      updatedAt: createTimestamp(),
    });

    if (!updates.setClause) {
      return this.findById(db, id, { includeDeleted: true, mediaType: 'all' });
    }

    const result = await db.runAsync(
      `UPDATE image_assets SET ${updates.setClause} WHERE id = ?`,
      ...updates.values,
      id
    );
    if (result.changes === 0) {
      return null;
    }

    return this.findById(db, id, { includeDeleted: true, mediaType: 'all' });
  },

  async findAssetsMissingDominantColor(db: SQLiteDatabase, limit = 24): Promise<ImageAssetRecord[]> {
    const supportsV82 = await hasV82VisualColumns(db);
    const missingPredicate = supportsV82
      ? `(
          dominantHue IS NULL
          OR (
            COALESCE(dominantHue, 0) != -2
            AND COALESCE(visualFeaturesVersion, 0) != -2
            AND (visualFeaturesVersion IS NULL OR visualFeaturesVersion < 2)
          )
        )`
      : 'dominantHue IS NULL';

    const rows = await db.getAllAsync<ImageAssetRow>(
      `SELECT *
       FROM image_assets
       WHERE deletedAt IS NULL
         AND ${missingPredicate}
         AND (
           mediaType = 'image'
           OR (mediaType = 'video' AND COALESCE(coverThumbnailFileUri, thumbnailFileUri) IS NOT NULL)
         )
       ORDER BY updatedAt DESC, id DESC
       LIMIT ?`,
      limit
    );

    return rows.map(mapImageAssetRow);
  },

  async getVisualFeatureCoverage(
    db: SQLiteDatabase,
  ): Promise<{ totalCount: number; readyCount: number }> {
    const supportsV82 = await hasV82VisualColumns(db);
    if (!supportsV82) {
      return { totalCount: 0, readyCount: 0 };
    }
    const row = await db.getFirstAsync<{ totalCount: number; readyCount: number }>(
      `SELECT
         COUNT(*) AS totalCount,
         COALESCE(SUM(CASE WHEN visualFeaturesVersion >= 2 OR visualFeaturesVersion = -2 OR dominantHue = -2 THEN 1 ELSE 0 END), 0) AS readyCount
       FROM image_assets
       WHERE deletedAt IS NULL
         AND (
           mediaType = 'image'
           OR (mediaType = 'video' AND COALESCE(coverThumbnailFileUri, thumbnailFileUri) IS NOT NULL)
         )`
    );
    return {
      totalCount: row?.totalCount ?? 0,
      readyCount: row?.readyCount ?? 0,
    };
  },

  async updateDominantColor(
    db: SQLiteDatabase,
    id: number,
    color: { dominantHex: string | null; dominantHue: number | null }
  ): Promise<void> {
    await db.runAsync(
      `UPDATE image_assets
       SET dominantHex = ?, dominantHue = ?
       WHERE id = ?`,
      normalizeOptionalText(color.dominantHex) ?? null,
      color.dominantHue ?? null,
      id
    );
  },

  /**
   * Persists the 48-slice movie color barcode JSON without bumping structural list ordering.
   */
  async updateVideoBarcodeJson(
    db: SQLiteDatabase,
    assetId: number,
    barcodeJson: string | null,
  ): Promise<void> {
    if (!(await hasV86VideoLabColumns(db))) {
      return;
    }
    await db.runAsync(
      'UPDATE image_assets SET videoBarcodeJson = ? WHERE id = ?',
      normalizeOptionalText(barcodeJson) ?? null,
      assetId,
    );
  },

  /**
   * Lightweight indexed projection shared by Chromatic Harp (WP4) and Photomosaic Zoom (WP3).
   */
  async listChromaticHarpItems(
    db: SQLiteDatabase,
    options?: {
      ipId?: number | null;
      filter?: 'curated' | 'favorites' | 'portrait' | 'landscape';
      limit?: number;
    },
  ): Promise<ChromaticHarpSourceItem[]> {
    const safeLimit = Math.max(1, Math.min(3000, Math.floor(options?.limit ?? 1500)));
    const hasV82 = await hasV82VisualColumns(db);
    const okColumnsSql = hasV82
      ? 'image_assets.dominantOkHue, image_assets.dominantL, image_assets.dominantS'
      : 'NULL AS dominantOkHue, NULL AS dominantL, NULL AS dominantS';

    const clauses = [
      'image_assets.deletedAt IS NULL',
      'ips.deletedAt IS NULL',
      "image_assets.mediaType = 'image'",
    ];
    const params: Array<number | string> = [];

    if (options?.ipId != null) {
      clauses.push('image_assets.ipId = ?');
      params.push(options.ipId);
    }

    const filter = options?.filter ?? 'curated';
    if (filter === 'favorites') {
      clauses.push('image_assets.isFavorite = 1');
    } else if (filter === 'portrait') {
      clauses.push('image_assets.height > image_assets.width');
    } else if (filter === 'landscape') {
      clauses.push('image_assets.width > image_assets.height');
    }

    params.push(safeLimit);

    const rows = await db.getAllAsync<{
      id: number;
      ipId: number;
      ipName: string;
      originalFilename: string;
      width: number | null;
      height: number | null;
      dominantHex: string | null;
      dominantHue: number | null;
      dominantOkHue: number | null;
      dominantL: number | null;
      dominantS: number | null;
      thumbnailFileUri: string | null;
      coverThumbnailFileUri: string | null;
      originalFileUri: string;
      isFavorite: number;
      createdAt: string | null;
    }>(
      `SELECT
         image_assets.id,
         image_assets.ipId,
         ips.name AS ipName,
         image_assets.originalFilename,
         image_assets.width,
         image_assets.height,
         image_assets.dominantHex,
         image_assets.dominantHue,
         ${okColumnsSql},
         image_assets.thumbnailFileUri,
         image_assets.coverThumbnailFileUri,
         image_assets.originalFileUri,
         image_assets.isFavorite,
         image_assets.createdAt
       FROM image_assets
       INNER JOIN ips ON ips.id = image_assets.ipId
       WHERE ${clauses.join(' AND ')}
       ORDER BY image_assets.createdAt ASC, image_assets.id ASC
       LIMIT ?`,
      ...params,
    );

    return rows.map((row) => ({
      id: row.id,
      ipId: row.ipId,
      ipName: row.ipName,
      originalFilename: row.originalFilename,
      width: row.width ?? 0,
      height: row.height ?? 0,
      dominantHex: row.dominantHex ?? null,
      dominantHue: row.dominantHue ?? null,
      dominantOkHue: row.dominantOkHue ?? null,
      dominantL: row.dominantL ?? null,
      dominantS: row.dominantS ?? null,
      thumbnailFileUri: row.thumbnailFileUri ?? null,
      coverThumbnailFileUri: row.coverThumbnailFileUri ?? null,
      originalFileUri: row.originalFileUri,
      isFavorite: Boolean(row.isFavorite),
      createdAt: row.createdAt ?? '',
    }));
  },

  async updateDominantColorsBatch(
    db: SQLiteDatabase,
    entries: ReadonlyArray<{
      id: number;
      dominantHex: string | null;
      dominantHue: number | null;
    }>
  ): Promise<number> {
    if (entries.length === 0) {
      return 0;
    }
    let updatedChanges = 0;
    const writeAll = async (targetDb: SQLiteDatabase) => {
      for (const entry of entries) {
        const result = await targetDb.runAsync(
          `UPDATE image_assets
           SET dominantHex = ?, dominantHue = ?
           WHERE id = ?`,
          normalizeOptionalText(entry.dominantHex) ?? null,
          entry.dominantHue ?? null,
          entry.id
        );
        updatedChanges += result.changes;
      }
    };
    if (typeof db.withTransactionAsync === 'function') {
      await withScopedTransaction(db, writeAll);
    } else {
      await writeAll(db);
    }
    return updatedChanges;
  },

  async updateVisualFeaturesBatch(
    db: SQLiteDatabase,
    entries: ReadonlyArray<{
      id: number;
      dominantHex: string | null;
      dominantHue: number | null;
      dominantL?: number | null;
      dominantS?: number | null;
      dominantOkHue?: number | null;
      paletteVec?: string | null;
      paletteJson?: string | null;
      visualPHash?: string | null;
      visualPHashFlip?: string | null;
      visualCldL?: string | null;
      visualCldAb?: string | null;
      visualMiniEhd?: string | null;
      visualFeaturesVersion: number;
      paletteSlots?: ReadonlyArray<{
        slot: number;
        hueBucket: string;
        l: number;
        s: number;
        weight: number;
      }>;
    }>
  ): Promise<number> {
    if (entries.length === 0) {
      return 0;
    }
    const supportsV82 = await hasV82VisualColumns(db);
    if (!supportsV82) {
      return this.updateDominantColorsBatch(
        db,
        entries.map((entry) => ({
          id: entry.id,
          dominantHex: entry.dominantHex,
          dominantHue: entry.dominantHue,
        })),
      );
    }

    let updatedChanges = 0;
    const writeAll = async (targetDb: SQLiteDatabase) => {
      for (const entry of entries) {
        const result = await targetDb.runAsync(
          `UPDATE image_assets
           SET dominantHex = ?,
               dominantHue = ?,
               dominantL = ?,
               dominantS = ?,
               dominantOkHue = ?,
               paletteVec = ?,
               paletteJson = ?,
               visualPHash = ?,
               visualPHashFlip = ?,
               visualCldL = ?,
               visualCldAb = ?,
               visualMiniEhd = ?,
               visualFeaturesVersion = ?
           WHERE id = ?`,
          normalizeOptionalText(entry.dominantHex) ?? null,
          entry.dominantHue ?? null,
          entry.dominantL ?? null,
          entry.dominantS ?? null,
          entry.dominantOkHue ?? null,
          normalizeOptionalText(entry.paletteVec) ?? null,
          normalizeOptionalText(entry.paletteJson) ?? null,
          normalizeOptionalText(entry.visualPHash) ?? null,
          normalizeOptionalText(entry.visualPHashFlip) ?? null,
          normalizeOptionalText(entry.visualCldL) ?? null,
          normalizeOptionalText(entry.visualCldAb) ?? null,
          normalizeOptionalText(entry.visualMiniEhd) ?? null,
          entry.visualFeaturesVersion,
          entry.id
        );
        if (entry.paletteSlots) {
          await replaceImagePalettesInTransaction(targetDb, entry.id, entry.paletteSlots);
        }
        updatedChanges += result.changes;
      }
    };
    if (typeof db.withTransactionAsync === 'function') {
      await withScopedTransaction(db, writeAll);
    } else {
      await writeAll(db);
    }

    const registeredSpace = getRegisteredDatabaseSpace(db);
    if (registeredSpace) {
      const upserts: VisualFeatureUpsertEntry[] = entries.map((entry) => ({
        id: entry.id,
        dominantHue: entry.dominantHue,
        visualPHash: entry.visualPHash ?? null,
        visualPHashFlip: entry.visualPHashFlip ?? null,
        visualCldL: entry.visualCldL ?? null,
        visualCldAb: entry.visualCldAb ?? null,
        visualMiniEhd: entry.visualMiniEhd ?? null,
        paletteVec: entry.paletteVec ?? null,
      }));
      upsertVisualFeatureRecords(registeredSpace, upserts);
    }
    return updatedChanges;
  },

  async softDelete(db: SQLiteDatabase, id: number): Promise<ImageAssetRecord | null> {
    const affectedCount = await this.softDeleteMany(db, [id]);
    if (affectedCount === 0) {
      return null;
    }

    return this.findById(db, id, { includeDeleted: true });
  },

  async count(db: SQLiteDatabase, options?: ImageAssetQueryOptions): Promise<number> {
    const deletedFilter = buildDeletedFilter('', options);
    const row = await db.getFirstAsync<CountRow>(
      `SELECT COUNT(*) AS count FROM image_assets${deletedFilter ? ` WHERE ${deletedFilter}` : ''}`
    );
    return row?.count ?? 0;
  },

  async updateMetadata(db: SQLiteDatabase,
    id: number,
    input: {
      originalFilename?: string;
      groupId?: number | null;
      groupIds?: number[];
      note?: string | null;
      isFavorite?: boolean;
    }
  ): Promise<ImageAssetRecord | null> {
    const current = await this.findById(db, id, { includeDeleted: true, mediaType: 'all' });
    if (!current) {
      return null;
    }

    if (input.groupIds !== undefined) {
      await ensureGroupsBelongToIp(db, input.groupIds, current.ipId);
    } else if (input.groupId != null) {
      await ensureGroupBelongsToIp(db, input.groupId, current.ipId);
    }

    try {
      return this.update(db, id, {
        originalFilename: input.originalFilename,
        groupId: input.groupId,
        groupIds: input.groupIds,
        note: input.note,
        isFavorite: input.isFavorite,
      });
    } catch (error) {
      console.error('Pixory imageRepository.updateMetadata failed.', {
        imageId: id,
        input,
        error,
      });
      throw error;
    }
  },

  async updateGroup(db: SQLiteDatabase, id: number, groupId: number | null): Promise<ImageAssetRecord | null> {
    return this.setImageGroups(db, id, groupId != null ? [groupId] : []);
  },

  async setImageGroups(db: SQLiteDatabase, id: number, groupIds: number[]): Promise<ImageAssetRecord | null> {
    const current = await this.findById(db, id, { includeDeleted: true });
    if (!current) {
      return null;
    }

    const nextGroupIds = normalizeGroupIds(groupIds);
    await ensureGroupsBelongToIp(db, nextGroupIds, current.ipId);
    const previousGroupIds = await loadGroupIdsByImageIds(db, [id]);
    const now = createTimestamp();

    try {
      await db.withTransactionAsync(async () => {
        await replaceImageGroupsInTransaction(db, id, nextGroupIds, now);
        await db.runAsync('UPDATE image_assets SET updatedAt = ? WHERE id = ?', now, id);
        await touchParentRecordsByGroupIds(
          db,
          [current.ipId],
          [...(previousGroupIds.get(id) ?? []), ...nextGroupIds]
        );
      });

      const record = await this.findById(db, id, { includeDeleted: true });
      bumpDataEpoch('media', getRegisteredDatabaseSpace(db));
      return record;
    } catch (error) {
      console.error('Pixory imageRepository.setImageGroups failed.', {
        imageId: id,
        groupIds: nextGroupIds,
        error,
      });
      throw error;
    }
  },

  async findGroupIdsByImageId(db: SQLiteDatabase, imageId: number): Promise<number[]> {
    const rows = await db.getAllAsync<{ groupId: number }>(
      'SELECT groupId FROM image_groups WHERE imageAssetId = ? ORDER BY createdAt ASC, groupId ASC',
      imageId
    );
    return rows.map((row) => row.groupId);
  },

  async findGroupIdsByImageIds(db: SQLiteDatabase, imageIds: number[]): Promise<Map<number, number[]>> {
    const result = new Map<number, number[]>();
    const uniqueIds = [...new Set(imageIds)];
    for (let offset = 0; offset < uniqueIds.length; offset += 400) {
      const chunk = uniqueIds.slice(offset, offset + 400);
      if (chunk.length === 0) continue;
      const inClause = buildInClause(chunk);
      const rows = await db.getAllAsync<{ imageAssetId: number; groupId: number }>(
        `SELECT imageAssetId, groupId FROM image_groups
         WHERE imageAssetId IN (${inClause.placeholders})
         ORDER BY imageAssetId ASC, createdAt ASC, groupId ASC`,
        ...inClause.values
      );
      for (const row of rows) {
        const ids = result.get(row.imageAssetId) ?? [];
        ids.push(row.groupId);
        result.set(row.imageAssetId, ids);
      }
    }
    return result;
  },

  async updateFavorite(db: SQLiteDatabase, id: number, isFavorite: boolean): Promise<ImageAssetRecord | null> {
    try {
      return this.update(db, id, {
        isFavorite,
      });
    } catch (error) {
      console.error('Pixory imageRepository.updateFavorite failed.', {
        imageId: id,
        isFavorite,
        error,
      });
      throw error;
    }
  },

  async touchLastViewedAt(db: SQLiteDatabase, id: number): Promise<ImageAssetRecord | null> {
    const viewedAt = createTimestamp();
    const result = await db.runAsync(
      'UPDATE image_assets SET lastViewedAt = ? WHERE id = ? AND deletedAt IS NULL',
      viewedAt,
      id
    );

    if (result.changes === 0) {
      return null;
    }

    emitRecentViewedMutated(getRegisteredDatabaseSpace(db) ?? 'normal');
    return this.findById(db, id);
  },

  async touchLastViewedAtMany(db: SQLiteDatabase, ids: number[]): Promise<number> {
    const chunks = chunkIds(ids);
    if (chunks.length === 0) {
      return 0;
    }
    const viewedAt = createTimestamp();
    const changed = await withScopedTransaction(db, async (tx) => {
      let totalChanged = 0;
      for (const chunk of chunks) {
        const inClause = buildInClause(chunk);
        const result = await tx.runAsync(
          `UPDATE image_assets SET lastViewedAt = ? WHERE id IN (${inClause.placeholders}) AND deletedAt IS NULL`,
          viewedAt,
          ...inClause.values
        );
        totalChanged += result.changes;
      }
      return totalChanged;
    });
    if (changed > 0) {
      emitRecentViewedMutated(getRegisteredDatabaseSpace(db) ?? 'normal');
    }
    return changed;
  },

  async clearRecentViewed(db: SQLiteDatabase): Promise<number> {
    const result = await db.runAsync(
      'UPDATE image_assets SET lastViewedAt = NULL WHERE deletedAt IS NULL AND lastViewedAt IS NOT NULL'
    );

    if (result.changes > 0) {
      const space = getRegisteredDatabaseSpace(db) ?? 'normal';
      bumpDataEpoch('media', space);
      emitRecentViewedMutated(space);
    }
    return result.changes;
  },

  async updateManyGroup(db: SQLiteDatabase, imageIds: number[], groupId: number | null): Promise<number> {
    if (imageIds.length === 0) {
      return 0;
    }

    const currentImages = await loadImagesByIds(db, imageIds);
    if (currentImages.length === 0) {
      return 0;
    }

    const ipIds = [...new Set(currentImages.map((image) => image.ipId))];
    if (ipIds.length !== 1) {
      throw new Error('Batch group move requires all images to belong to the same IP.');
    }

    const nextGroupIds = groupId != null ? [groupId] : [];
    await ensureGroupsBelongToIp(db, nextGroupIds, ipIds[0]);
    const now = createTimestamp();
    const targetIds = currentImages.map((image) => image.id);
    const previousGroupIds = await loadGroupIdsByImageIds(db, targetIds);

    try {
      let changedCount = 0;
      await withScopedTransaction(db, async (tx) => {
        for (const chunk of chunkIds(targetIds)) {
          const inClause = buildInClause(chunk);
          const updateResult = await tx.runAsync(
            `UPDATE image_assets
             SET groupId = ?, updatedAt = ?
             WHERE id IN (${inClause.placeholders})`,
            groupId,
            now,
            ...inClause.values
          );
          changedCount += updateResult.changes;
        }

        for (const image of currentImages) {
          await replaceImageGroupsInTransaction(tx, image.id, nextGroupIds, now);
        }

        const parentRecords = [
          ...currentImages.map((image) => ({ ipId: image.ipId, groupId: image.groupId })),
          ...currentImages.map((image) => ({ ipId: image.ipId, groupId })),
        ];
        await touchManyParentRecords(tx, parentRecords);
        await touchParentRecordsByGroupIds(
          tx,
          ipIds,
          [...previousGroupIds.values()].flat().concat(nextGroupIds)
        );
      });

      if (changedCount > 0) {
        const registeredSpace = getRegisteredDatabaseSpace(db);
        bumpDataEpoch('media', registeredSpace);
        bumpDataEpoch('mediaColorInput', registeredSpace);
      }
      return changedCount;
    } catch (error) {
      console.error('Pixory imageRepository.updateManyGroup failed.', {
        imageIds: targetIds,
        groupId,
        error,
      });
      throw error;
    }
  },

  async addManyToGroup(db: SQLiteDatabase, imageIds: number[], groupId: number): Promise<number> {
    if (imageIds.length === 0) {
      return 0;
    }

    const currentImages = await loadImagesByIds(db, imageIds);
    if (currentImages.length === 0) {
      return 0;
    }

    const ipIds = [...new Set(currentImages.map((image) => image.ipId))];
    if (ipIds.length !== 1) {
      throw new Error('Batch group update requires all images to belong to the same IP.');
    }

    await ensureGroupBelongsToIp(db, groupId, ipIds[0]);
    const now = createTimestamp();
    let changedCount = 0;

    try {
      await db.withTransactionAsync(async () => {
        for (const image of currentImages) {
          const result = await db.runAsync(
            'INSERT OR IGNORE INTO image_groups (imageAssetId, groupId, createdAt) VALUES (?, ?, ?)',
            image.id,
            groupId,
            now
          );
          changedCount += result.changes;

          if (image.groupId == null) {
            await db.runAsync('UPDATE image_assets SET groupId = ?, updatedAt = ? WHERE id = ?', groupId, now, image.id);
          } else {
            await db.runAsync('UPDATE image_assets SET updatedAt = ? WHERE id = ?', now, image.id);
          }
        }

        await touchParentRecordsByGroupIds(db, ipIds, [groupId]);
      });

      if (changedCount > 0) {
        const registeredSpace = getRegisteredDatabaseSpace(db);
        bumpDataEpoch('media', registeredSpace);
        bumpDataEpoch('mediaColorInput', registeredSpace);
      }
      return changedCount;
    } catch (error) {
      console.error('Pixory imageRepository.addManyToGroup failed.', {
        imageIds: currentImages.map((image) => image.id),
        groupId,
        error,
      });
      throw error;
    }
  },

  async removeManyFromGroup(db: SQLiteDatabase, imageIds: number[], groupId: number): Promise<number> {
    if (imageIds.length === 0) {
      return 0;
    }

    const currentImages = await loadImagesByIds(db, imageIds);
    if (currentImages.length === 0) {
      return 0;
    }
    const now = createTimestamp();
    const previousGroupIds = await loadGroupIdsByImageIds(db, currentImages.map((image) => image.id));
    let changedCount = 0;

    try {
      await db.withTransactionAsync(async () => {
        for (const image of currentImages) {
          const existingGroupIds = previousGroupIds.get(image.id) ?? [];
          const nextGroupIds = existingGroupIds.filter((item) => item !== groupId);
          const deleteResult = await db.runAsync(
            'DELETE FROM image_groups WHERE imageAssetId = ? AND groupId = ?',
            image.id,
            groupId
          );
          changedCount += deleteResult.changes;
          await db.runAsync(
            'UPDATE image_assets SET groupId = ?, updatedAt = ? WHERE id = ?',
            nextGroupIds[0] ?? null,
            now,
            image.id
          );
        }

        await touchParentRecordsByGroupIds(
          db,
          [...new Set(currentImages.map((image) => image.ipId))],
          [groupId]
        );
      });

      if (changedCount > 0) {
        const registeredSpace = getRegisteredDatabaseSpace(db);
        bumpDataEpoch('media', registeredSpace);
        bumpDataEpoch('mediaColorInput', registeredSpace);
      }
      return changedCount;
    } catch (error) {
      console.error('Pixory imageRepository.removeManyFromGroup failed.', {
        imageIds: currentImages.map((image) => image.id),
        groupId,
        error,
      });
      throw error;
    }
  },

  async updateManyFavorite(db: SQLiteDatabase, imageIds: number[], isFavorite: boolean): Promise<number> {
    if (imageIds.length === 0) {
      return 0;
    }

    const currentImages = await loadImagesByIds(db, imageIds);
    if (currentImages.length === 0) {
      return 0;
    }
    const now = createTimestamp();
    const targetIds = currentImages.map((image) => image.id);

    try {
      let changedCount = 0;
      await withScopedTransaction(db, async (tx) => {
        for (const chunk of chunkIds(targetIds)) {
          const inClause = buildInClause(chunk);
          const updateResult = await tx.runAsync(
            `UPDATE image_assets
             SET isFavorite = ?, updatedAt = ?
             WHERE id IN (${inClause.placeholders})`,
            booleanToSqlite(isFavorite),
            now,
            ...inClause.values
          );
          changedCount += updateResult.changes;
        }

        await touchManyParentRecords(tx, currentImages);
      });

      if (changedCount > 0) {
        const registeredSpace = getRegisteredDatabaseSpace(db);
        bumpDataEpoch('media', registeredSpace);
        bumpDataEpoch('mediaColorInput', registeredSpace);
      }
      return changedCount;
    } catch (error) {
      console.error('Pixory imageRepository.updateManyFavorite failed.', {
        imageIds: targetIds,
        isFavorite,
        error,
      });
      throw error;
    }
  },

  async updateManyNote(db: SQLiteDatabase, imageIds: number[], note: string | null): Promise<number> {
    if (imageIds.length === 0) {
      return 0;
    }

    const currentImages = await loadImagesByIds(db, imageIds);
    if (currentImages.length === 0) {
      return 0;
    }
    const now = createTimestamp();
    const targetIds = currentImages.map((image) => image.id);

    try {
      let changedCount = 0;
      await withScopedTransaction(db, async (tx) => {
        for (const chunk of chunkIds(targetIds)) {
          const inClause = buildInClause(chunk);
          const updateResult = await tx.runAsync(
            `UPDATE image_assets
             SET note = ?, updatedAt = ?
             WHERE id IN (${inClause.placeholders})`,
            normalizeOptionalText(note) ?? null,
            now,
            ...inClause.values
          );
          changedCount += updateResult.changes;
        }

        await touchManyParentRecords(tx, currentImages);
      });

      if (changedCount > 0) {
        const registeredSpace = getRegisteredDatabaseSpace(db);
        bumpDataEpoch('media', registeredSpace);
        bumpDataEpoch('mediaColorInput', registeredSpace);
      }
      return changedCount;
    } catch (error) {
      console.error('Pixory imageRepository.updateManyNote failed.', {
        imageIds: targetIds,
        error,
      });
      throw error;
    }
  },

  async softDeleteMany(db: SQLiteDatabase, imageIds: number[]): Promise<number> {
    if (imageIds.length === 0) {
      return 0;
    }

    const currentImages = await loadImagesByIds(db, imageIds);
    if (currentImages.length === 0) {
      return 0;
    }
    const now = createTimestamp();
    const targetIds = currentImages.map((image) => image.id);

    try {
      let changedCount = 0;
      await withScopedTransaction(db, async (tx) => {
        for (const chunk of chunkIds(targetIds)) {
          const inClause = buildInClause(chunk);
          const updateResult = await tx.runAsync(
            `UPDATE image_assets
             SET deletedAt = ?, updatedAt = ?
             WHERE id IN (${inClause.placeholders}) AND deletedAt IS NULL`,
            now,
            now,
            ...inClause.values
          );
          changedCount += updateResult.changes;
        }

        const affectedStackIds = currentImages
          .map((image) => image.stackId)
          .filter((stackId): stackId is number => stackId != null);
        if (affectedStackIds.length > 0) {
          await reconcileStacksInTransaction(tx, affectedStackIds, { pruneUnderTwo: false });
        }

        await touchManyParentRecords(tx, currentImages);
      });

      if (changedCount > 0) {
        const registeredSpace = getRegisteredDatabaseSpace(db);
        bumpDataEpoch('media', registeredSpace);
        bumpDataEpoch('mediaColorInput', registeredSpace);
      }
      return changedCount;
    } catch (error) {
      console.error('Pixory imageRepository.softDeleteMany failed.', {
        imageIds: targetIds,
        error,
      });
      throw error;
    }
  },

  async restoreMany(db: SQLiteDatabase, imageIds: number[]): Promise<number> {
    if (imageIds.length === 0) {
      return 0;
    }

    const currentImages = await loadImagesByIds(db, imageIds);
    if (currentImages.length === 0) {
      return 0;
    }
    const now = createTimestamp();
    const targetIds = currentImages.map((image) => image.id);

    try {
      let changedCount = 0;
      await withScopedTransaction(db, async (tx) => {
        for (const chunk of chunkIds(targetIds)) {
          const inClause = buildInClause(chunk);
          const updateResult = await tx.runAsync(
            `UPDATE image_assets
             SET deletedAt = NULL, updatedAt = ?
             WHERE id IN (${inClause.placeholders}) AND deletedAt IS NOT NULL`,
            now,
            ...inClause.values
          );
          changedCount += updateResult.changes;
        }

        const affectedStackIds = currentImages
          .map((image) => image.stackId)
          .filter((stackId): stackId is number => stackId != null);
        if (affectedStackIds.length > 0) {
          await reconcileStacksInTransaction(tx, affectedStackIds, { pruneUnderTwo: false });
        }

        await touchManyParentRecords(tx, currentImages);
      });

      for (const ipId of [...new Set(currentImages.map((image) => image.ipId))]) {
        await ipRepository.restoreById(db, ipId);
      }

      if (changedCount > 0) {
        const registeredSpace = getRegisteredDatabaseSpace(db);
        bumpDataEpoch('media', registeredSpace);
        bumpDataEpoch('mediaColorInput', registeredSpace);
      }
      return changedCount;
    } catch (error) {
      console.error('Pixory imageRepository.restoreMany failed.', {
        imageIds: targetIds,
        error,
      });
      throw error;
    }
  },

  async deletePermanentlyMany(db: SQLiteDatabase, imageIds: number[]): Promise<number> {
    if (imageIds.length === 0) {
      return 0;
    }

    const currentImages = await loadImagesByIds(db, imageIds);
    if (currentImages.length === 0) {
      return 0;
    }
    const targetIds = currentImages.map((image) => image.id);

    try {
      let changedCount = 0;
      await withScopedTransaction(db, async (tx) => {
        for (const chunk of chunkIds(targetIds)) {
          const inClause = buildInClause(chunk);
          const deleteResult = await tx.runAsync(
            `DELETE FROM image_assets WHERE id IN (${inClause.placeholders})`,
            ...inClause.values
          );
          changedCount += deleteResult.changes;
        }

        const affectedStackIds = currentImages
          .map((image) => image.stackId)
          .filter((stackId): stackId is number => stackId != null);
        if (affectedStackIds.length > 0) {
          await reconcileStacksInTransaction(tx, affectedStackIds, { pruneUnderTwo: true });
        }

        await touchManyParentRecords(tx, currentImages);
      });

      if (changedCount > 0) {
        const registeredSpace = getRegisteredDatabaseSpace(db);
        bumpDataEpoch('media', registeredSpace);
        bumpDataEpoch('mediaColorInput', registeredSpace);
      }
      return changedCount;
    } catch (error) {
      console.error('Pixory imageRepository.deletePermanentlyMany failed.', {
        imageIds: targetIds,
        error,
      });
      throw error;
    }
  },

  async countFavorites(db: SQLiteDatabase): Promise<number> {
    const row = await db.getFirstAsync<CountRow>(
      'SELECT COUNT(*) AS count FROM image_assets WHERE deletedAt IS NULL AND isFavorite = 1'
    );
    return row?.count ?? 0;
  },

  async countDeleted(db: SQLiteDatabase): Promise<number> {
    const row = await db.getFirstAsync<CountRow>(
      'SELECT COUNT(*) AS count FROM image_assets WHERE deletedAt IS NOT NULL'
    );
    return row?.count ?? 0;
  },

  async countRecentViewed(db: SQLiteDatabase): Promise<number> {
    const row = await db.getFirstAsync<CountRow>(
      'SELECT COUNT(*) AS count FROM image_assets WHERE deletedAt IS NULL AND lastViewedAt IS NOT NULL'
    );
    return row?.count ?? 0;
  },

  async sumFileSize(db: SQLiteDatabase, options?: ImageAssetQueryOptions): Promise<number> {
    const deletedFilter = buildDeletedFilter('', options);
    const row = await db.getFirstAsync<SumRow>(
      `SELECT COALESCE(SUM(fileSize), 0) AS totalBytes FROM image_assets${deletedFilter ? ` WHERE ${deletedFilter}` : ''}`
    );
    return row?.totalBytes ?? 0;
  },

  /**
   * Single-pass conditional aggregate for MeScreen stats (replaces 6 separate table scans).
   */
  async getMeScreenAssetSummary(db: SQLiteDatabase): Promise<{
    activeAssetCount: number;
    recentViewedCount: number;
    favoriteImageCount: number;
    deletedImageCount: number;
    imageOriginalBytes: number;
    videoOriginalBytes: number;
  }> {
    const row = await db.getFirstAsync<{
      activeAssetCount: number;
      recentViewedCount: number;
      favoriteImageCount: number;
      deletedImageCount: number;
      imageOriginalBytes: number;
      videoOriginalBytes: number;
    }>(
      `SELECT
         COALESCE(SUM(CASE WHEN deletedAt IS NULL THEN 1 ELSE 0 END), 0) AS activeAssetCount,
         COALESCE(SUM(CASE WHEN deletedAt IS NULL AND lastViewedAt IS NOT NULL THEN 1 ELSE 0 END), 0) AS recentViewedCount,
         COALESCE(SUM(CASE WHEN deletedAt IS NULL AND isFavorite = 1 THEN 1 ELSE 0 END), 0) AS favoriteImageCount,
         COALESCE(SUM(CASE WHEN deletedAt IS NOT NULL THEN 1 ELSE 0 END), 0) AS deletedImageCount,
         COALESCE(SUM(CASE WHEN mediaType = 'image' THEN COALESCE(fileSize, 0) ELSE 0 END), 0) AS imageOriginalBytes,
         COALESCE(SUM(CASE WHEN mediaType = 'video' THEN COALESCE(fileSize, 0) ELSE 0 END), 0) AS videoOriginalBytes
       FROM image_assets`,
    );
    return {
      activeAssetCount: row?.activeAssetCount ?? 0,
      recentViewedCount: row?.recentViewedCount ?? 0,
      favoriteImageCount: row?.favoriteImageCount ?? 0,
      deletedImageCount: row?.deletedImageCount ?? 0,
      imageOriginalBytes: row?.imageOriginalBytes ?? 0,
      videoOriginalBytes: row?.videoOriginalBytes ?? 0,
    };
  },
};

export default imageRepository;
