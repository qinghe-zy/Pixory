import type { SQLiteDatabase } from 'expo-sqlite';
import type {
  CountRow,
  CreateIpInput,
  DeletedIpTrashItem,
  IpDetailRecord,
  IpLibraryQuery,
  IpListItem,
  IpListItemRow,
  IpRecord,
  IpRow,
  PageResult,
  UpdateIpInput,
} from '../types';
import {
  booleanToSqlite,
  buildUpdateStatement,
  createTimestamp,
  mapIpDetailRow,
  mapIpListItemRow,
  mapIpRow,
  normalizeOptionalText,
  requireNonEmptyText,
} from '../utils';
import { bumpDataEpoch } from '../../services/dataEpochService';
import { invalidateVisualFeatureIndex } from '../../services/visualFeatureIndexService';
import { getRegisteredDatabaseSpace } from '../databaseSpaceRegistry';
import { settingsRepository } from './settingsRepository';

export interface IpCoverContext {
  ip: IpRecord;
  coverImageAssetId: number | null;
  coverThumbnailFileUri: string | null;
  coverDominantHex: string | null;
  coverPaletteJson: string | null;
}

export interface IpExhibitionMeta {
  ipId: number;
  paletteHexes: string[];
  previewThumbnailUris: string[];
}

const IP_LIBRARY_SELECT = `
  SELECT
    ips.id,
    ips.name,
    ips.description,
    ips.isFavorite,
    ips.isPinned,
    ips.coverImageAssetId,
    ips.coverBlurEnabled,
    ips.coverBlurRadius,
    ips.deletedAt,
    ips.createdAt,
    ips.updatedAt,
    COUNT(DISTINCT CASE WHEN image_assets.deletedAt IS NULL AND image_assets.mediaType = 'image' THEN image_assets.id END) AS imageCount,
    COUNT(DISTINCT CASE WHEN image_assets.deletedAt IS NULL AND image_assets.mediaType = 'video' THEN image_assets.id END) AS videoCount,
    COUNT(DISTINCT groups.id) AS groupCount,
    COALESCE(SUM(DISTINCT CASE WHEN image_assets.deletedAt IS NULL THEN image_assets.fileSize ELSE 0 END), 0) AS totalBytes,
    COALESCE(
      (
        SELECT customCover.thumbnailFileUri
        FROM image_assets AS customCover
        WHERE customCover.id = ips.coverImageAssetId
          AND customCover.ipId = ips.id
          AND customCover.deletedAt IS NULL
        LIMIT 1
      ),
      (
        SELECT defaultCover.thumbnailFileUri
        FROM image_assets AS defaultCover
        WHERE defaultCover.ipId = ips.id
          AND defaultCover.deletedAt IS NULL
          AND defaultCover.thumbnailFileUri IS NOT NULL
        ORDER BY defaultCover.updatedAt DESC, defaultCover.id DESC
        LIMIT 1
      )
    ) AS coverThumbnailFileUri,
    CASE
      WHEN EXISTS (
        SELECT 1
        FROM image_assets AS customCover
        WHERE customCover.id = ips.coverImageAssetId
          AND customCover.ipId = ips.id
          AND customCover.deletedAt IS NULL
      )
      THEN 'custom'
      ELSE 'default'
    END AS coverSource
  FROM ips
  LEFT JOIN image_assets ON image_assets.ipId = ips.id
  LEFT JOIN groups ON groups.ipId = ips.id
`;

const IP_DETAIL_SELECT = `
  SELECT
    ips.id,
    ips.name,
    ips.description,
    ips.isFavorite,
    ips.isPinned,
    ips.coverImageAssetId,
    ips.coverBlurEnabled,
    ips.coverBlurRadius,
    ips.deletedAt,
    ips.createdAt,
    ips.updatedAt,
    COUNT(DISTINCT CASE WHEN image_assets.deletedAt IS NULL AND image_assets.mediaType = 'image' THEN image_assets.id END) AS imageCount,
    COUNT(DISTINCT CASE WHEN image_assets.deletedAt IS NULL AND image_assets.mediaType = 'video' THEN image_assets.id END) AS videoCount,
    COUNT(DISTINCT groups.id) AS groupCount,
    COUNT(DISTINCT CASE WHEN image_assets.deletedAt IS NULL THEN image_tags.tagId END) AS tagCount,
    COALESCE(SUM(DISTINCT CASE WHEN image_assets.deletedAt IS NULL THEN image_assets.fileSize ELSE 0 END), 0) AS totalBytes,
    MAX(
      MAX(
        COALESCE(image_assets.updatedAt, ips.updatedAt),
        COALESCE(groups.updatedAt, ips.updatedAt),
        ips.updatedAt
      )
    ) AS recentUpdatedAt
    ,
    COALESCE(
      (
        SELECT customCover.thumbnailFileUri
        FROM image_assets AS customCover
        WHERE customCover.id = ips.coverImageAssetId
          AND customCover.ipId = ips.id
          AND customCover.deletedAt IS NULL
        LIMIT 1
      ),
      (
        SELECT defaultCover.thumbnailFileUri
        FROM image_assets AS defaultCover
        WHERE defaultCover.ipId = ips.id
          AND defaultCover.deletedAt IS NULL
          AND defaultCover.thumbnailFileUri IS NOT NULL
        ORDER BY defaultCover.updatedAt DESC, defaultCover.id DESC
        LIMIT 1
      )
    ) AS coverThumbnailFileUri,
    CASE
      WHEN EXISTS (
        SELECT 1
        FROM image_assets AS customCover
        WHERE customCover.id = ips.coverImageAssetId
          AND customCover.ipId = ips.id
          AND customCover.deletedAt IS NULL
      )
      THEN 'custom'
      ELSE 'default'
    END AS coverSource
  FROM ips
  LEFT JOIN groups ON groups.ipId = ips.id
  LEFT JOIN image_assets ON image_assets.ipId = ips.id
  LEFT JOIN image_tags ON image_tags.imageAssetId = image_assets.id
`;

function buildLibraryQuery(query?: IpLibraryQuery): { sql: string; values: Array<number | string> } {
  const values: Array<number | string> = [];
  const whereClauses: string[] = ['ips.deletedAt IS NULL'];
  const normalizedSearchText = query?.searchText?.trim();
  const filter = query?.filter ?? 'all';

  if (normalizedSearchText) {
    const likeValue = `%${normalizedSearchText}%`;
    whereClauses.push(
      "(ips.name LIKE ? COLLATE NOCASE OR COALESCE(ips.description, '') LIKE ? COLLATE NOCASE)"
    );
    values.push(likeValue, likeValue);
  }

  if (filter === 'favorite') {
    whereClauses.push('ips.isFavorite = 1');
  }

  const whereStatement = whereClauses.length ? ` WHERE ${whereClauses.join(' AND ')}` : '';
  
  let orderBy = filter === 'all'
    ? 'ips.sortOrder ASC, ips.name COLLATE NOCASE ASC, ips.updatedAt DESC, ips.id DESC'
    : 'ips.updatedAt DESC, ips.id DESC';

  if (query?.orderBy) {
    switch (query.orderBy) {
      case 'createdAtAsc':
        orderBy = 'ips.createdAt ASC, ips.id ASC';
        break;
      case 'createdAtDesc':
        orderBy = 'ips.createdAt DESC, ips.id DESC';
        break;
      case 'nameAsc':
        orderBy = 'ips.name COLLATE NOCASE ASC, ips.id ASC';
        break;
      case 'nameDesc':
        orderBy = 'ips.name COLLATE NOCASE DESC, ips.id DESC';
        break;
    }
  }

  const orderByStatement = ` ORDER BY ips.isPinned DESC, ${orderBy}`;

  return {
    sql: `${IP_LIBRARY_SELECT}${whereStatement} GROUP BY ips.id${orderByStatement}`,
    values,
  };
}

function buildLibraryPageQuery(query?: IpLibraryQuery): { sql: string; values: Array<number | string>; limit: number; countSql: string; countValues: Array<number | string> } {
  const values: Array<number | string> = [];
  const whereClauses: string[] = ['ips.deletedAt IS NULL'];
  const normalizedSearchText = query?.searchText?.trim();
  const filter = query?.filter ?? 'all';
  const limit = Math.max(1, Math.min(100, Math.floor(query?.limit ?? 20)));
  const offset = Math.max(0, Math.floor(query?.offset ?? 0));

  if (normalizedSearchText) {
    const likeValue = `%${normalizedSearchText}%`;
    whereClauses.push("(ips.name LIKE ? COLLATE NOCASE OR COALESCE(ips.description, '') LIKE ? COLLATE NOCASE)");
    values.push(likeValue, likeValue);
  }

  if (filter === 'favorite') {
    whereClauses.push('ips.isFavorite = 1');
  }

  let orderBy = filter === 'all'
    ? 'ips.sortOrder ASC, ips.name COLLATE NOCASE ASC, ips.updatedAt DESC, ips.id DESC'
    : 'ips.updatedAt DESC, ips.id DESC';

  if (query?.orderBy) {
    switch (query.orderBy) {
      case 'createdAtAsc':
        orderBy = 'ips.createdAt ASC, ips.id ASC';
        break;
      case 'createdAtDesc':
        orderBy = 'ips.createdAt DESC, ips.id DESC';
        break;
      case 'nameAsc':
        orderBy = 'ips.name COLLATE NOCASE ASC, ips.id ASC';
        break;
      case 'nameDesc':
        orderBy = 'ips.name COLLATE NOCASE DESC, ips.id DESC';
        break;
    }
  }

  return {
    sql: `WITH page_ips AS (
      SELECT ips.*
      FROM ips
      WHERE ${whereClauses.join(' AND ')}
      ORDER BY ips.isPinned DESC, ${orderBy}
      LIMIT ? OFFSET ?
    ),
    image_stats AS (
      SELECT
        image_assets.ipId,
        COUNT(CASE WHEN image_assets.deletedAt IS NULL AND image_assets.mediaType = 'image' THEN image_assets.id END) AS imageCount,
        COUNT(CASE WHEN image_assets.deletedAt IS NULL AND image_assets.mediaType = 'video' THEN image_assets.id END) AS videoCount,
        COALESCE(SUM(CASE WHEN image_assets.deletedAt IS NULL THEN image_assets.fileSize ELSE 0 END), 0) AS totalBytes
      FROM page_ips
      CROSS JOIN image_assets
      WHERE image_assets.ipId = page_ips.id
      GROUP BY image_assets.ipId
    ),
    group_stats AS (
      SELECT groups.ipId, COUNT(*) AS groupCount
      FROM page_ips
      CROSS JOIN groups
      WHERE groups.ipId = page_ips.id
      GROUP BY groups.ipId
    )
    SELECT
      page_ips.id,
      page_ips.name,
      page_ips.description,
      page_ips.isFavorite,
      page_ips.isPinned,
      page_ips.coverImageAssetId,
      page_ips.coverBlurEnabled,
      page_ips.coverBlurRadius,
      page_ips.deletedAt,
      page_ips.createdAt,
      page_ips.updatedAt,
      COALESCE(image_stats.imageCount, 0) AS imageCount,
      COALESCE(image_stats.videoCount, 0) AS videoCount,
      COALESCE(group_stats.groupCount, 0) AS groupCount,
      COALESCE(image_stats.totalBytes, 0) AS totalBytes,
      COALESCE(
        (
          SELECT customCover.thumbnailFileUri
          FROM image_assets AS customCover
          WHERE customCover.id = page_ips.coverImageAssetId
            AND customCover.ipId = page_ips.id
            AND customCover.deletedAt IS NULL
          LIMIT 1
        ),
        (
          SELECT defaultCover.thumbnailFileUri
          FROM image_assets AS defaultCover
          WHERE defaultCover.ipId = page_ips.id
            AND defaultCover.deletedAt IS NULL
            AND defaultCover.thumbnailFileUri IS NOT NULL
          ORDER BY defaultCover.updatedAt DESC, defaultCover.id DESC
          LIMIT 1
        )
      ) AS coverThumbnailFileUri,
      CASE WHEN EXISTS (
        SELECT 1
        FROM image_assets AS customCover
        WHERE customCover.id = page_ips.coverImageAssetId
          AND customCover.ipId = page_ips.id
          AND customCover.deletedAt IS NULL
      ) THEN 'custom' ELSE 'default' END AS coverSource
    FROM page_ips
    LEFT JOIN image_stats ON image_stats.ipId = page_ips.id
    LEFT JOIN group_stats ON group_stats.ipId = page_ips.id
    ORDER BY page_ips.isPinned DESC, ${orderBy.replaceAll('ips.', 'page_ips.')}`,
    values: [...values, limit + 1, offset],
    limit,
    countSql: `SELECT COUNT(*) AS count FROM ips WHERE ${whereClauses.join(' AND ')}`,
    countValues: values,
  };
}

export const ipRepository = {
  async create(db: SQLiteDatabase, input: CreateIpInput): Promise<IpRecord> {
    const now = createTimestamp();
    const name = requireNonEmptyText(input.name, 'IP name');
    const description = normalizeOptionalText(input.description) ?? null;
    const sortOrder = input.sortOrder ?? 0;

    const result = await db.runAsync(
      'INSERT INTO ips (name, description, isFavorite, isPinned, sortOrder, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)',
      name,
      description,
      booleanToSqlite(Boolean(input.isFavorite)),
      booleanToSqlite(Boolean(input.isPinned)),
      sortOrder,
      now,
      now
    );

    const record = await this.findById(db, result.lastInsertRowId);
    if (!record) {
      throw new Error(`IP ${result.lastInsertRowId} was created but could not be reloaded.`);
    }

    return record;
  },

  async update(db: SQLiteDatabase, id: number, input: UpdateIpInput): Promise<IpRecord | null> {
    const updates = buildUpdateStatement({
      name: input.name !== undefined ? requireNonEmptyText(input.name, 'IP name') : undefined,
      description: normalizeOptionalText(input.description),
      isFavorite: input.isFavorite !== undefined ? booleanToSqlite(input.isFavorite) : undefined,
      isPinned: input.isPinned !== undefined ? booleanToSqlite(input.isPinned) : undefined,
      sortOrder: input.sortOrder,
      coverImageAssetId: input.coverImageAssetId,
      coverBlurEnabled: input.coverBlurEnabled === undefined ? undefined : input.coverBlurEnabled == null ? null : booleanToSqlite(input.coverBlurEnabled),
      coverBlurRadius: input.coverBlurRadius,
      updatedAt: createTimestamp(),
    });

    if (!updates.setClause) {
      return this.findById(db, id);
    }

    const result = await db.runAsync(
      `UPDATE ips SET ${updates.setClause} WHERE id = ?`,
      ...updates.values,
      id
    );

    if (result.changes === 0) {
      return null;
    }

    return this.findById(db, id);
  },

  async updateSortOrders(
    db: SQLiteDatabase,
    updates: Array<{ id: number; sortOrder: number; isPinned?: boolean }>
  ): Promise<void> {
    if (updates.length === 0) return;
    const now = createTimestamp();
    await db.withTransactionAsync(async () => {
      for (const item of updates) {
        if (item.isPinned !== undefined) {
          await db.runAsync(
            'UPDATE ips SET sortOrder = ?, isPinned = ?, updatedAt = ? WHERE id = ?',
            item.sortOrder,
            booleanToSqlite(item.isPinned),
            now,
            item.id
          );
        } else {
          await db.runAsync(
            'UPDATE ips SET sortOrder = ?, updatedAt = ? WHERE id = ?',
            item.sortOrder,
            now,
            item.id
          );
        }
      }
    });
  },

  async findById(db: SQLiteDatabase, id: number): Promise<IpRecord | null> {
    const row = await db.getFirstAsync<IpRow>('SELECT * FROM ips WHERE id = ? AND deletedAt IS NULL', id);
    return row ? mapIpRow(row) : null;
  },

  async findCoverContextById(db: SQLiteDatabase, id: number): Promise<IpCoverContext | null> {
    const ipRow = await db.getFirstAsync<IpRow>('SELECT * FROM ips WHERE id = ? AND deletedAt IS NULL', id);
    if (!ipRow) {
      return null;
    }
    const ip = mapIpRow(ipRow);
    const coverRow = await db.getFirstAsync<{
      id: number;
      thumbnailFileUri: string | null;
      dominantHex: string | null;
      paletteJson: string | null;
    }>(
      ip.coverImageAssetId != null
        ? `SELECT id, thumbnailFileUri, dominantHex, paletteJson
           FROM image_assets
           WHERE ipId = ?
             AND deletedAt IS NULL
             AND thumbnailFileUri IS NOT NULL
           ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END, updatedAt DESC, id DESC
           LIMIT 1`
        : `SELECT id, thumbnailFileUri, dominantHex, paletteJson
           FROM image_assets
           WHERE ipId = ?
             AND deletedAt IS NULL
             AND thumbnailFileUri IS NOT NULL
           ORDER BY updatedAt DESC, id DESC
           LIMIT 1`,
      ...(ip.coverImageAssetId != null ? [id, ip.coverImageAssetId] : [id]),
    );
    return {
      ip,
      coverImageAssetId: coverRow?.id ?? null,
      coverThumbnailFileUri: normalizeOptionalText(coverRow?.thumbnailFileUri) ?? null,
      coverDominantHex: normalizeOptionalText(coverRow?.dominantHex) ?? null,
      coverPaletteJson: normalizeOptionalText(coverRow?.paletteJson) ?? null,
    };
  },

  async findByName(db: SQLiteDatabase, name: string): Promise<IpRecord | null> {
    const row = await db.getFirstAsync<IpRow>(
      'SELECT * FROM ips WHERE name = ? COLLATE NOCASE AND deletedAt IS NULL ORDER BY updatedAt DESC, id DESC LIMIT 1',
      requireNonEmptyText(name, 'IP name')
    );
    return row ? mapIpRow(row) : null;
  },

  async findAll(db: SQLiteDatabase): Promise<IpRecord[]> {
    const rows = await db.getAllAsync<IpRow>('SELECT * FROM ips WHERE deletedAt IS NULL ORDER BY updatedAt DESC, id DESC');
    return rows.map(mapIpRow);
  },

  async findAllIncludingDeleted(db: SQLiteDatabase): Promise<IpRecord[]> {
    const rows = await db.getAllAsync<IpRow>('SELECT * FROM ips ORDER BY deletedAt IS NULL DESC, updatedAt DESC, id DESC');
    return rows.map(mapIpRow);
  },

  async findDeletedLibraryItems(db: SQLiteDatabase): Promise<DeletedIpTrashItem[]> {
    const rows = await db.getAllAsync<IpListItemRow>(
      `SELECT
         ips.id,
         ips.name,
         ips.description,
         ips.isFavorite,
         ips.isPinned,
         ips.sortOrder,
         ips.coverImageAssetId,
         ips.coverBlurEnabled,
         ips.coverBlurRadius,
         ips.deletedAt,
         ips.createdAt,
         ips.updatedAt,
         COUNT(DISTINCT CASE WHEN image_assets.deletedAt IS NOT NULL AND image_assets.mediaType = 'image' THEN image_assets.id END) AS imageCount,
         COUNT(DISTINCT CASE WHEN image_assets.deletedAt IS NOT NULL AND image_assets.mediaType = 'video' THEN image_assets.id END) AS videoCount,
         (SELECT COUNT(*) FROM groups WHERE groups.ipId = ips.id) AS groupCount,
         (SELECT COALESCE(SUM(ia.fileSize), 0) FROM image_assets AS ia WHERE ia.ipId = ips.id AND ia.deletedAt IS NOT NULL) AS totalBytes,
         COALESCE(
           (
             SELECT customCover.thumbnailFileUri
             FROM image_assets AS customCover
             WHERE customCover.id = ips.coverImageAssetId
               AND customCover.ipId = ips.id
               AND customCover.thumbnailFileUri IS NOT NULL
             LIMIT 1
           ),
           (
             SELECT defaultCover.thumbnailFileUri
             FROM image_assets AS defaultCover
             WHERE defaultCover.ipId = ips.id
               AND defaultCover.thumbnailFileUri IS NOT NULL
             ORDER BY (defaultCover.deletedAt IS NOT NULL) DESC, defaultCover.updatedAt DESC, defaultCover.id DESC
             LIMIT 1
           )
         ) AS coverThumbnailFileUri,
         CASE
           WHEN EXISTS (
             SELECT 1
             FROM image_assets AS customCover
             WHERE customCover.id = ips.coverImageAssetId
               AND customCover.ipId = ips.id
               AND customCover.thumbnailFileUri IS NOT NULL
           )
           THEN 'custom'
           ELSE 'default'
         END AS coverSource
       FROM ips
       LEFT JOIN image_assets ON image_assets.ipId = ips.id
       WHERE ips.deletedAt IS NOT NULL
       GROUP BY ips.id
       ORDER BY ips.deletedAt DESC, ips.id DESC`
    );
    return rows.map(mapIpListItemRow);
  },

  async findDeletedRecords(db: SQLiteDatabase): Promise<Array<{ id: number; deletedAt: string | null }>> {
    return db.getAllAsync<{ id: number; deletedAt: string | null }>(
      'SELECT id, deletedAt FROM ips WHERE deletedAt IS NOT NULL ORDER BY deletedAt DESC, id DESC'
    );
  },

  async findLibraryItems(db: SQLiteDatabase, query?: IpLibraryQuery): Promise<IpListItem[]> {
    const builtQuery = buildLibraryQuery(query);
    const rows = await db.getAllAsync<IpListItemRow>(builtQuery.sql, ...builtQuery.values);
    return rows.map(mapIpListItemRow);
  },

  async findLibraryItemsPage(db: SQLiteDatabase, query?: IpLibraryQuery): Promise<PageResult<IpListItem>> {
    const builtQuery = buildLibraryPageQuery(query);
    let totalCount: number | undefined;
    if (query?.includeTotalCount !== false) {
      const countRow = await db.getFirstAsync<{ count: number }>(builtQuery.countSql, ...builtQuery.countValues);
      totalCount = countRow?.count ?? 0;
    }

    const rows = await db.getAllAsync<IpListItemRow>(builtQuery.sql, ...builtQuery.values);
    const hasMore = rows.length > builtQuery.limit;
    return {
      items: rows.slice(0, builtQuery.limit).map(mapIpListItemRow),
      hasMore,
      ...(totalCount !== undefined ? { totalCount } : {}),
    };
  },

  async findLibraryItemById(db: SQLiteDatabase, id: number): Promise<IpListItem | null> {
    const row = await db.getFirstAsync<IpListItemRow>(
      `${IP_LIBRARY_SELECT} WHERE ips.id = ? AND ips.deletedAt IS NULL GROUP BY ips.id`,
      id
    );
    return row ? mapIpListItemRow(row) : null;
  },

  async findDetailById(db: SQLiteDatabase, id: number): Promise<IpDetailRecord | null> {
    const row = await db.getFirstAsync<
      IpRow & {
        imageCount: number;
        videoCount: number;
        groupCount: number;
        tagCount: number;
        totalBytes: number | null;
        recentUpdatedAt: string | null;
        coverThumbnailFileUri: string | null;
        coverSource: 'custom' | 'default' | null;
      }
    >(`${IP_DETAIL_SELECT} WHERE ips.id = ? AND ips.deletedAt IS NULL GROUP BY ips.id`, id);
    return row ? mapIpDetailRow(row) : null;
  },

  async findCoversByIds(
    db: SQLiteDatabase,
    ipIds: number[]
  ): Promise<Map<number, { name: string; coverThumbnailFileUri: string | null }>> {
    const validIds = [...new Set(ipIds.filter((id) => typeof id === 'number' && Number.isFinite(id)))];
    if (validIds.length === 0) {
      return new Map();
    }
    const placeholders = validIds.map(() => '?').join(',');
    const rows = await db.getAllAsync<{ id: number; name: string; coverThumbnailFileUri: string | null }>(
      `SELECT
        ips.id,
        ips.name,
        COALESCE(
          (
            SELECT customCover.thumbnailFileUri
            FROM image_assets AS customCover
            WHERE customCover.id = ips.coverImageAssetId
              AND customCover.ipId = ips.id
              AND customCover.deletedAt IS NULL
            LIMIT 1
          ),
          (
            SELECT defaultCover.thumbnailFileUri
            FROM image_assets AS defaultCover
            WHERE defaultCover.ipId = ips.id
              AND defaultCover.deletedAt IS NULL
              AND defaultCover.thumbnailFileUri IS NOT NULL
            ORDER BY defaultCover.updatedAt DESC, defaultCover.id DESC
            LIMIT 1
          )
        ) AS coverThumbnailFileUri
      FROM ips
      WHERE ips.id IN (${placeholders})`,
      ...validIds
    );
    return new Map(rows.map((r) => [r.id, { name: r.name, coverThumbnailFileUri: r.coverThumbnailFileUri }]));
  },

  async setCoverImage(db: SQLiteDatabase, ipId: number, imageAssetId: number): Promise<IpRecord | null> {
    const image = await db.getFirstAsync<{ id: number }>(
      'SELECT id FROM image_assets WHERE id = ? AND ipId = ? AND deletedAt IS NULL',
      imageAssetId,
      ipId
    );
    if (!image) {
      throw new Error('只能选择当前 IP 下未删除的素材作为封面。');
    }

    return this.update(db, ipId, { coverImageAssetId: imageAssetId });
  },

  async clearCoverImage(db: SQLiteDatabase, ipId: number): Promise<IpRecord | null> {
    return this.update(db, ipId, { coverImageAssetId: null });
  },

  async setPinned(db: SQLiteDatabase, ipId: number, pinned: boolean): Promise<IpRecord | null> {
    return this.update(db, ipId, { isPinned: pinned });
  },

  async setCoverBlurEnabled(db: SQLiteDatabase, ipId: number, enabled: boolean): Promise<IpRecord | null> {
    return this.update(db, ipId, { coverBlurEnabled: enabled });
  },

  async setCoverBlurRadius(db: SQLiteDatabase, ipId: number, radius: number): Promise<IpRecord | null> {
    const normalizedRadius = Math.max(0, Math.min(12, Math.round(radius)));
    return this.update(db, ipId, { coverBlurRadius: normalizedRadius });
  },

  async count(db: SQLiteDatabase): Promise<number> {
    const row = await db.getFirstAsync<CountRow>('SELECT COUNT(*) AS count FROM ips WHERE deletedAt IS NULL');
    return row?.count ?? 0;
  },

  async softDeleteById(db: SQLiteDatabase, id: number): Promise<{ ipDeletedCount: number; imageDeletedCount: number }> {
    const now = createTimestamp();
    let ipDeletedCount = 0;
    let imageDeletedCount = 0;

    await db.withTransactionAsync(async () => {
      const ipResult = await db.runAsync(
        'UPDATE ips SET deletedAt = ?, updatedAt = ? WHERE id = ? AND deletedAt IS NULL',
        now,
        now,
        id
      );
      ipDeletedCount = ipResult.changes;

      const imageResult = await db.runAsync(
        'UPDATE image_assets SET deletedAt = ?, updatedAt = ? WHERE ipId = ? AND deletedAt IS NULL',
        now,
        now,
        id
      );
      imageDeletedCount = imageResult.changes;
    });

    if (ipDeletedCount > 0 || imageDeletedCount > 0) {
      const space = getRegisteredDatabaseSpace(db);
      bumpDataEpoch('media', space);
      if (imageDeletedCount > 0) {
        bumpDataEpoch('mediaColorInput', space);
        if (space) {
          invalidateVisualFeatureIndex(space);
        }
      }
    }

    return { ipDeletedCount, imageDeletedCount };
  },

  async restoreById(db: SQLiteDatabase, id: number): Promise<number> {
    const result = await db.runAsync(
      'UPDATE ips SET deletedAt = NULL, updatedAt = ? WHERE id = ? AND deletedAt IS NOT NULL',
      createTimestamp(),
      id
    );
    if (result.changes > 0) {
      const space = getRegisteredDatabaseSpace(db);
      bumpDataEpoch('media', space);
      bumpDataEpoch('mediaColorInput', space);
      if (space) {
        invalidateVisualFeatureIndex(space);
      }
    }
    return result.changes;
  },

  async restoreWithAssetsById(
    db: SQLiteDatabase,
    id: number
  ): Promise<{ ipRestoredCount: number; imageRestoredCount: number }> {
    const targetIp = await db.getFirstAsync<Pick<IpRow, 'id' | 'deletedAt'>>(
      'SELECT id, deletedAt FROM ips WHERE id = ? AND deletedAt IS NOT NULL',
      id
    );
    if (!targetIp) {
      return { ipRestoredCount: 0, imageRestoredCount: 0 };
    }

    const now = createTimestamp();
    let ipRestoredCount = 0;
    let imageRestoredCount = 0;

    await db.withTransactionAsync(async () => {
      const ipResult = await db.runAsync(
        'UPDATE ips SET deletedAt = NULL, updatedAt = ? WHERE id = ? AND deletedAt IS NOT NULL',
        now,
        id
      );
      ipRestoredCount = ipResult.changes;

      // Only restore assets soft-deleted together with (or after) this IP so earlier single-item deletes stay trashed.
      const imageResult = targetIp.deletedAt
        ? await db.runAsync(
            'UPDATE image_assets SET deletedAt = NULL, updatedAt = ? WHERE ipId = ? AND deletedAt IS NOT NULL AND deletedAt >= ?',
            now,
            id,
            targetIp.deletedAt
          )
        : await db.runAsync(
            'UPDATE image_assets SET deletedAt = NULL, updatedAt = ? WHERE ipId = ? AND deletedAt IS NOT NULL',
            now,
            id
          );
      imageRestoredCount = imageResult.changes;
    });

    if (ipRestoredCount > 0 || imageRestoredCount > 0) {
      const space = getRegisteredDatabaseSpace(db);
      bumpDataEpoch('media', space);
      if (imageRestoredCount > 0) {
        bumpDataEpoch('mediaColorInput', space);
        if (space) {
          invalidateVisualFeatureIndex(space);
        }
      }
    }

    return { ipRestoredCount, imageRestoredCount };
  },

  async deletePermanentlyById(db: SQLiteDatabase, id: number): Promise<{ ipDeletedCount: number; imageDeletedCount: number; groupDeletedCount: number; importBatchDeletedCount: number }> {
    let ipDeletedCount = 0;
    let imageDeletedCount = 0;
    let groupDeletedCount = 0;
    let importBatchDeletedCount = 0;

    await db.withTransactionAsync(async () => {
      const groupRows = await db.getAllAsync<{ id: number }>('SELECT id FROM groups WHERE ipId = ?', id);
      await settingsRepository.deleteCollectionMoodboardConfigs(
        db,
        'group',
        groupRows.map((row) => row.id)
      );

      const imageResult = await db.runAsync('DELETE FROM image_assets WHERE ipId = ?', id);
      imageDeletedCount = imageResult.changes;

      const groupResult = await db.runAsync('DELETE FROM groups WHERE ipId = ?', id);
      groupDeletedCount = groupResult.changes;

      const importBatchResult = await db.runAsync('DELETE FROM import_batches WHERE ipId = ?', id);
      importBatchDeletedCount = importBatchResult.changes;

      const ipResult = await db.runAsync('DELETE FROM ips WHERE id = ?', id);
      ipDeletedCount = ipResult.changes;
    });

    if (ipDeletedCount > 0 || imageDeletedCount > 0) {
      const space = getRegisteredDatabaseSpace(db);
      bumpDataEpoch('media', space);
      if (imageDeletedCount > 0) {
        bumpDataEpoch('mediaColorInput', space);
        if (space) {
          invalidateVisualFeatureIndex(space);
        }
      }
    }

    return { ipDeletedCount, imageDeletedCount, groupDeletedCount, importBatchDeletedCount };
  },

  async findExhibitionMetaByIpIds(
    db: SQLiteDatabase,
    ipIds: number[],
  ): Promise<Record<number, IpExhibitionMeta>> {
    const uniqueIds = Array.from(new Set(ipIds.filter((id) => Number.isInteger(id) && id > 0)));
    if (uniqueIds.length === 0) {
      return {};
    }

    const placeholders = uniqueIds.map(() => '?').join(', ');
    const result: Record<number, IpExhibitionMeta> = {};
    for (const id of uniqueIds) {
      result[id] = { ipId: id, paletteHexes: [], previewThumbnailUris: [] };
    }

    // 1. Aggregate top weighted pigment colors per IP from image_palettes (fallback to dominantHex)
    try {
      const paletteRows = await db.getAllAsync<{
        ipId: number;
        hex: string;
        totalWeight: number;
      }>(
        `
          SELECT
            image_assets.ipId AS ipId,
            UPPER(image_palettes.hex) AS hex,
            SUM(image_palettes.weight) AS totalWeight
          FROM image_palettes
          INNER JOIN image_assets ON image_assets.id = image_palettes.imageAssetId
          WHERE image_assets.ipId IN (${placeholders})
            AND image_assets.deletedAt IS NULL
            AND image_palettes.hex IS NOT NULL
            AND LENGTH(image_palettes.hex) >= 7
          GROUP BY image_assets.ipId, UPPER(image_palettes.hex)
          ORDER BY image_assets.ipId ASC, totalWeight DESC
        `,
        ...uniqueIds,
      );

      for (const row of paletteRows) {
        const entry = result[row.ipId];
        if (!entry || entry.paletteHexes.length >= 6) continue;
        const hex = row.hex.trim().toUpperCase();
        if (/^#[0-9A-F]{6}$/.test(hex) && !entry.paletteHexes.includes(hex)) {
          entry.paletteHexes.push(hex);
        }
      }
    } catch {
      // Older DBs without image_palettes gracefully fall back to dominantHex below
    }

    // Fallback to image_assets.dominantHex for any IP still missing palette colors
    const missingPaletteIds = uniqueIds.filter((id) => result[id].paletteHexes.length === 0);
    if (missingPaletteIds.length > 0) {
      try {
        const fallbackPlaceholders = missingPaletteIds.map(() => '?').join(', ');
        const domRows = await db.getAllAsync<{ ipId: number; dominantHex: string }>(
          `
            SELECT ipId, UPPER(dominantHex) AS dominantHex
            FROM image_assets
            WHERE ipId IN (${fallbackPlaceholders})
              AND deletedAt IS NULL
              AND dominantHex IS NOT NULL
            ORDER BY updatedAt DESC, id DESC
            LIMIT ?
          `,
          ...missingPaletteIds,
          missingPaletteIds.length * 10,
        );
        for (const row of domRows) {
          const entry = result[row.ipId];
          if (!entry || entry.paletteHexes.length >= 5) continue;
          const hex = row.dominantHex.trim().toUpperCase();
          if (/^#[0-9A-F]{6}$/.test(hex) && !entry.paletteHexes.includes(hex)) {
            entry.paletteHexes.push(hex);
          }
        }
      } catch {
        // Ignore gracefully
      }
    }

    // 2. Fetch up to 3 recent thumbnail URIs per IP for subtle contact preview strip
    try {
      const thumbRows = await db.getAllAsync<{ ipId: number; thumbnailFileUri: string }>(
        `
          SELECT ipId, thumbnailFileUri
          FROM (
            SELECT
              ipId,
              thumbnailFileUri,
              ROW_NUMBER() OVER (PARTITION BY ipId ORDER BY updatedAt DESC, id DESC) AS rn
            FROM image_assets
            WHERE ipId IN (${placeholders})
              AND deletedAt IS NULL
              AND thumbnailFileUri IS NOT NULL
          )
          WHERE rn <= 3
          ORDER BY ipId ASC, rn ASC
        `,
        ...uniqueIds,
      );
      for (const row of thumbRows) {
        const entry = result[row.ipId];
        if (entry && row.thumbnailFileUri && entry.previewThumbnailUris.length < 3) {
          entry.previewThumbnailUris.push(row.thumbnailFileUri);
        }
      }
    } catch {
      // Ignore if window functions unavailable
    }

    return result;
  },

  async deleteById(db: SQLiteDatabase, id: number): Promise<number> {
    const imageCountRow = await db.getFirstAsync<CountRow>(
      'SELECT COUNT(*) AS count FROM image_assets WHERE ipId = ?',
      id
    );

    if ((imageCountRow?.count ?? 0) > 0) {
      throw new Error('此 IP 下仍有图片记录，请先将图片移入回收站并清空回收站后再删除 IP。');
    }

    let changedCount = 0;
    await db.withTransactionAsync(async () => {
      const groupRows = await db.getAllAsync<{ id: number }>('SELECT id FROM groups WHERE ipId = ?', id);
      await settingsRepository.deleteCollectionMoodboardConfigs(
        db,
        'group',
        groupRows.map((row) => row.id)
      );
      const result = await db.runAsync('DELETE FROM ips WHERE id = ?', id);
      changedCount = result.changes;
    });

    return changedCount;
  },
};

export default ipRepository;

