import type { SQLiteDatabase } from 'expo-sqlite';
import type {
  CountRow,
  CreateGroupInput,
  GlobalGroupListItem,
  GlobalGroupListItemRow,
  GroupListItem,
  GroupListItemRow,
  GroupNameUsageItem,
  GroupRecord,
  GroupWithIpNameRecord,
  PageResult,
  GroupRow,
  UpdateGroupInput,
} from '../types';
import { DEFAULT_GROUP_TYPE, normalizeGroupCategoryValue } from '../../constants/groups';
import {
  booleanToSqlite,
  buildUpdateStatement,
  createTimestamp,
  escapeSqlLike,
  mapGlobalGroupListItemRow,
  mapGroupListItemRow,
  mapGroupRow,
  normalizeOptionalText,
  requireNonEmptyText,
} from '../utils';
import { withScopedTransaction } from '../sqliteSerialization';
import { settingsRepository } from './settingsRepository';

const NORMALIZED_GROUP_TYPE_SORT_EXPR =
  "CASE WHEN LOWER(TRIM(COALESCE(groups.type, ''))) IN ('', 'custom', 'uncategorized') THEN 'uncategorized' ELSE LOWER(TRIM(groups.type)) END";

async function touchIpUpdatedAt(db: SQLiteDatabase, ipId: number): Promise<void> {
  await db.runAsync('UPDATE ips SET updatedAt = ? WHERE id = ?', createTimestamp(), ipId);
}

const GROUP_TOTAL_ASSET_COUNT_EXPR = 'COUNT(CASE WHEN image_assets.deletedAt IS NULL THEN image_assets.id END)';

export interface GroupCoverContext {
  group: GroupRecord;
  coverImageAssetId: number | null;
  coverThumbnailFileUri: string | null;
  coverDominantHex: string | null;
  coverPaletteJson: string | null;
}

const GROUP_OVERVIEW_SELECT = `
  SELECT
    groups.id,
    groups.ipId,
    ips.name AS ipName,
    groups.name,
    groups.type,
    groups.sortOrder,
    groups.isPinned,
    groups.coverImageAssetId,
    groups.description,
    groups.createdAt,
    groups.updatedAt,
    ips.coverBlurEnabled AS ipCoverBlurEnabled,
    ips.coverBlurRadius AS ipCoverBlurRadius,
    COUNT(CASE WHEN image_assets.deletedAt IS NULL AND image_assets.mediaType = 'image' THEN image_assets.id END) AS imageCount,
    COUNT(CASE WHEN image_assets.deletedAt IS NULL AND image_assets.mediaType = 'video' THEN image_assets.id END) AS videoCount,
    MAX(COALESCE(CASE WHEN image_assets.deletedAt IS NULL THEN image_assets.updatedAt END, groups.updatedAt)) AS recentUpdatedAt,
    COALESCE(customCover.thumbnailFileUri, (
      SELECT image_assets.thumbnailFileUri
      FROM image_assets
      INNER JOIN image_groups ON image_groups.imageAssetId = image_assets.id
      WHERE image_groups.groupId = groups.id
        AND image_assets.deletedAt IS NULL
        AND image_assets.thumbnailFileUri IS NOT NULL
      ORDER BY image_assets.createdAt DESC, image_assets.id DESC
      LIMIT 1
    )) AS coverThumbnailFileUri,
    CASE WHEN customCover.id IS NOT NULL THEN 'custom' ELSE 'default' END AS coverSource
  FROM groups
  INNER JOIN ips ON ips.id = groups.ipId
  LEFT JOIN image_assets AS customCover ON customCover.id = groups.coverImageAssetId
    AND customCover.deletedAt IS NULL
  LEFT JOIN image_groups ON image_groups.groupId = groups.id
  LEFT JOIN image_assets ON image_assets.id = image_groups.imageAssetId
`;

export const groupRepository = {
  async create(db: SQLiteDatabase, input: CreateGroupInput): Promise<GroupRecord> {
    const now = createTimestamp();
    const name = requireNonEmptyText(input.name, 'Group name');
    const type = normalizeGroupCategoryValue(input.type ?? DEFAULT_GROUP_TYPE);
    const sortOrder = input.sortOrder ?? 0;
    const isPinned = booleanToSqlite(input.isPinned ?? false);
    const coverImageAssetId = input.coverImageAssetId ?? null;
    const description = normalizeOptionalText(input.description) ?? null;

    const result = await db.runAsync(
      'INSERT INTO groups (ipId, name, type, sortOrder, isPinned, coverImageAssetId, description, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      input.ipId,
      name,
      type,
      sortOrder,
      isPinned,
      coverImageAssetId,
      description,
      now,
      now
    );

    await touchIpUpdatedAt(db, input.ipId);

    const record = await this.findById(db, result.lastInsertRowId);
    if (!record) {
      throw new Error(`Group ${result.lastInsertRowId} was created but could not be reloaded.`);
    }

    return record;
  },

  async update(db: SQLiteDatabase, id: number, input: UpdateGroupInput): Promise<GroupRecord | null> {
    const current = await this.findById(db, id);
    if (!current) {
      return null;
    }

    const updates = buildUpdateStatement({
      ipId: input.ipId,
      name: input.name !== undefined ? requireNonEmptyText(input.name, 'Group name') : undefined,
      type: input.type !== undefined ? normalizeGroupCategoryValue(input.type) : undefined,
      sortOrder: input.sortOrder,
      isPinned: input.isPinned !== undefined ? booleanToSqlite(input.isPinned) : undefined,
      coverImageAssetId: input.coverImageAssetId,
      description: normalizeOptionalText(input.description),
      updatedAt: createTimestamp(),
    });

    if (!updates.setClause) {
      return current;
    }

    const result = await db.runAsync(
      `UPDATE groups SET ${updates.setClause} WHERE id = ?`,
      ...updates.values,
      id
    );

    if (result.changes === 0) {
      return null;
    }

    await touchIpUpdatedAt(db, input.ipId ?? current.ipId);
    if (input.ipId && input.ipId !== current.ipId) {
      await touchIpUpdatedAt(db, current.ipId);
    }

    return this.findById(db, id);
  },

  async findById(db: SQLiteDatabase, id: number): Promise<GroupRecord | null> {
    const row = await db.getFirstAsync<GroupRow>('SELECT * FROM groups WHERE id = ?', id);
    return row ? mapGroupRow(row) : null;
  },

  async findCoverContextById(db: SQLiteDatabase, id: number): Promise<GroupCoverContext | null> {
    const row = await db.getFirstAsync<GroupRow>('SELECT * FROM groups WHERE id = ?', id);
    if (!row) {
      return null;
    }
    const group = mapGroupRow(row);
    let coverRow =
      group.coverImageAssetId != null
        ? await db.getFirstAsync<{
            id: number;
            thumbnailFileUri: string | null;
            dominantHex: string | null;
            paletteJson: string | null;
          }>(
            `SELECT id, thumbnailFileUri, dominantHex, paletteJson
             FROM image_assets
             WHERE id = ?
               AND deletedAt IS NULL
               AND thumbnailFileUri IS NOT NULL
             LIMIT 1`,
            group.coverImageAssetId,
          )
        : null;

    if (!coverRow) {
      coverRow = await db.getFirstAsync<{
        id: number;
        thumbnailFileUri: string | null;
        dominantHex: string | null;
        paletteJson: string | null;
      }>(
        `SELECT image_assets.id, image_assets.thumbnailFileUri, image_assets.dominantHex, image_assets.paletteJson
         FROM image_assets
         INNER JOIN image_groups ON image_groups.imageAssetId = image_assets.id
         WHERE image_groups.groupId = ?
           AND image_assets.deletedAt IS NULL
           AND image_assets.thumbnailFileUri IS NOT NULL
         ORDER BY image_assets.createdAt DESC, image_assets.id DESC
         LIMIT 1`,
        id,
      );
    }

    return {
      group,
      coverImageAssetId: coverRow?.id ?? null,
      coverThumbnailFileUri: normalizeOptionalText(coverRow?.thumbnailFileUri) ?? null,
      coverDominantHex: normalizeOptionalText(coverRow?.dominantHex) ?? null,
      coverPaletteJson: normalizeOptionalText(coverRow?.paletteJson) ?? null,
    };
  },

  async findAll(db: SQLiteDatabase): Promise<GroupRecord[]> {
    const rows = await db.getAllAsync<GroupRow>(
      'SELECT * FROM groups ORDER BY ipId ASC, isPinned DESC, sortOrder ASC, updatedAt DESC, id DESC'
    );
    return rows.map(mapGroupRow);
  },

  async findByIpId(db: SQLiteDatabase, ipId: number): Promise<GroupRecord[]> {
    const rows = await db.getAllAsync<GroupRow>(
      'SELECT * FROM groups WHERE ipId = ? ORDER BY isPinned DESC, type ASC, sortOrder ASC, updatedAt DESC, id DESC',
      ipId
    );
    return rows.map(mapGroupRow);
  },

  async findByIpIdAndName(db: SQLiteDatabase, ipId: number, name: string): Promise<GroupRecord | null> {
    const row = await db.getFirstAsync<GroupRow>(
      'SELECT * FROM groups WHERE ipId = ? AND name = ? COLLATE NOCASE LIMIT 1',
      ipId,
      requireNonEmptyText(name, 'Group name')
    );
    return row ? mapGroupRow(row) : null;
  },

  async findOverviewByIpId(db: SQLiteDatabase, ipId: number): Promise<GroupListItem[]> {
    const rows = await db.getAllAsync<GroupListItemRow>(
      `${GROUP_OVERVIEW_SELECT} WHERE groups.ipId = ? GROUP BY groups.id ORDER BY groups.type ASC, groups.isPinned DESC, groups.sortOrder ASC, ${GROUP_TOTAL_ASSET_COUNT_EXPR} DESC, groups.updatedAt DESC, groups.id DESC`,
      ipId
    );
    return rows.map(mapGroupListItemRow);
  },

  async findOverviewPreviewByIpId(db: SQLiteDatabase, ipId: number, limit = 4): Promise<GroupListItem[]> {
    const rows = await db.getAllAsync<GroupListItemRow>(
      `${GROUP_OVERVIEW_SELECT} WHERE groups.ipId = ? GROUP BY groups.id ORDER BY groups.type ASC, groups.isPinned DESC, groups.sortOrder ASC, ${GROUP_TOTAL_ASSET_COUNT_EXPR} DESC, groups.updatedAt DESC, groups.id DESC LIMIT ?`,
      ipId,
      Math.max(1, Math.min(20, Math.floor(limit)))
    );
    return rows.map(mapGroupListItemRow);
  },

  async findOverviewPage(db: SQLiteDatabase, input?: { ipId?: number; limit?: number; offset?: number }): Promise<PageResult<GlobalGroupListItem>> {
    const limit = Math.max(1, Math.min(100, Math.floor(input?.limit ?? 30)));
    const offset = Math.max(0, Math.floor(input?.offset ?? 0));
    const where = input?.ipId == null ? 'ips.deletedAt IS NULL' : 'ips.deletedAt IS NULL AND groups.ipId = ?';
    const rows = await db.getAllAsync<GlobalGroupListItemRow>(
      `WITH page_groups AS (
         SELECT
           groups.id,
           groups.ipId,
           ips.name AS ipName,
           groups.name,
           groups.type,
           groups.sortOrder,
           groups.isPinned,
           groups.coverImageAssetId,
           groups.description,
           groups.createdAt,
           groups.updatedAt,
           ips.coverBlurEnabled AS ipCoverBlurEnabled,
           ips.coverBlurRadius AS ipCoverBlurRadius,
           COUNT(CASE WHEN image_assets.deletedAt IS NULL AND image_assets.mediaType = 'image' THEN image_assets.id END) AS imageCount,
           COUNT(CASE WHEN image_assets.deletedAt IS NULL AND image_assets.mediaType = 'video' THEN image_assets.id END) AS videoCount,
           ${GROUP_TOTAL_ASSET_COUNT_EXPR} AS totalAssetCount,
           ${NORMALIZED_GROUP_TYPE_SORT_EXPR} AS normalizedTypeSort,
           MAX(COALESCE(CASE WHEN image_assets.deletedAt IS NULL THEN image_assets.updatedAt END, groups.updatedAt)) AS recentUpdatedAt
         FROM groups
         INNER JOIN ips ON ips.id = groups.ipId
         LEFT JOIN image_groups ON image_groups.groupId = groups.id
         LEFT JOIN image_assets ON image_assets.id = image_groups.imageAssetId
         WHERE ${where}
         GROUP BY groups.id
         ORDER BY normalizedTypeSort ASC, groups.isPinned DESC, groups.sortOrder ASC, totalAssetCount DESC, groups.updatedAt DESC, groups.id DESC
         LIMIT ? OFFSET ?
       )
       SELECT
         page_groups.id,
         page_groups.ipId,
         page_groups.ipName,
         page_groups.name,
         page_groups.type,
         page_groups.sortOrder,
         page_groups.isPinned,
         page_groups.coverImageAssetId,
         page_groups.description,
         page_groups.createdAt,
         page_groups.updatedAt,
         page_groups.ipCoverBlurEnabled,
         page_groups.ipCoverBlurRadius,
         page_groups.imageCount,
         page_groups.videoCount,
         page_groups.recentUpdatedAt,
         COALESCE(customCover.thumbnailFileUri, (
           SELECT image_assets.thumbnailFileUri
           FROM image_assets
           INNER JOIN image_groups ON image_groups.imageAssetId = image_assets.id
           WHERE image_groups.groupId = page_groups.id
             AND image_assets.deletedAt IS NULL
             AND image_assets.thumbnailFileUri IS NOT NULL
           ORDER BY image_assets.createdAt DESC, image_assets.id DESC
           LIMIT 1
         )) AS coverThumbnailFileUri,
         CASE WHEN customCover.id IS NOT NULL THEN 'custom' ELSE 'default' END AS coverSource
       FROM page_groups
       LEFT JOIN image_assets AS customCover ON customCover.id = page_groups.coverImageAssetId
         AND customCover.deletedAt IS NULL
       ORDER BY page_groups.normalizedTypeSort ASC, page_groups.isPinned DESC, page_groups.sortOrder ASC, page_groups.totalAssetCount DESC, page_groups.updatedAt DESC, page_groups.id DESC`,
      ...(input?.ipId == null ? [] : [input.ipId]),
      limit + 1,
      offset
    );
    return {
      items: rows.slice(0, limit).map(mapGlobalGroupListItemRow),
      hasMore: rows.length > limit,
    };
  },

  async findOverviewSearch(db: SQLiteDatabase, searchText: string, limit = 20): Promise<{ items: GlobalGroupListItem[]; totalCount: number }> {
    const normalizedSearchText = searchText.trim();
    if (!normalizedSearchText) {
      return { items: [], totalCount: 0 };
    }
    const boundedLimit = Math.max(1, Math.min(100, Math.floor(limit)));
    const likeValue = `%${escapeSqlLike(normalizedSearchText)}%`;
    
    const countRow = await db.getFirstAsync<{ count: number }>(
      `SELECT COUNT(DISTINCT groups.id) as count 
       FROM groups
       JOIN ips ON groups.ipId = ips.id
       WHERE ips.deletedAt IS NULL
         AND (groups.name LIKE ? ESCAPE '\\' COLLATE NOCASE OR ips.name LIKE ? ESCAPE '\\' COLLATE NOCASE)`,
      likeValue,
      likeValue
    );
    const totalCount = countRow?.count ?? 0;

    const rows = await db.getAllAsync<GlobalGroupListItemRow>(
      `${GROUP_OVERVIEW_SELECT}
       WHERE ips.deletedAt IS NULL
         AND (groups.name LIKE ? ESCAPE '\\' COLLATE NOCASE OR ips.name LIKE ? ESCAPE '\\' COLLATE NOCASE)
       GROUP BY groups.id
       ORDER BY groups.isPinned DESC, ${GROUP_TOTAL_ASSET_COUNT_EXPR} DESC, groups.updatedAt DESC, groups.id DESC
       LIMIT ?`,
      likeValue,
      likeValue,
      boundedLimit
    );
    return { items: rows.map(mapGlobalGroupListItemRow), totalCount };
  },

  async findOverview(db: SQLiteDatabase): Promise<GlobalGroupListItem[]> {
    const rows = await db.getAllAsync<GlobalGroupListItemRow>(
      `${GROUP_OVERVIEW_SELECT} WHERE ips.deletedAt IS NULL GROUP BY groups.id ORDER BY groups.isPinned DESC, ${GROUP_TOTAL_ASSET_COUNT_EXPR} DESC, groups.type ASC, groups.sortOrder ASC, groups.updatedAt DESC, groups.id DESC`
    );
    return rows.map(mapGlobalGroupListItemRow);
  },

  async count(db: SQLiteDatabase): Promise<number> {
    const row = await db.getFirstAsync<CountRow>('SELECT COUNT(*) AS count FROM groups');
    return row?.count ?? 0;
  },

  async deleteById(db: SQLiteDatabase, id: number): Promise<number> {
    const current = await this.findById(db, id);
    if (!current) {
      return 0;
    }

    const now = createTimestamp();
    let changedCount = 0;

    await withScopedTransaction(db, async (tx) => {
      await tx.runAsync(
        `UPDATE image_assets
         SET groupId = (
           SELECT image_groups.groupId
           FROM image_groups
           WHERE image_groups.imageAssetId = image_assets.id
             AND image_groups.groupId != ?
           ORDER BY image_groups.createdAt ASC, image_groups.groupId ASC
           LIMIT 1
         ),
         updatedAt = ?
         WHERE groupId = ?`,
        id,
        now,
        id
      );
      await tx.runAsync('DELETE FROM image_groups WHERE groupId = ?', id);
      await settingsRepository.deleteCollectionMoodboardConfigs(tx, 'group', [id]);
      const result = await tx.runAsync('DELETE FROM groups WHERE id = ?', id);
      changedCount = result.changes;
      await tx.runAsync('UPDATE ips SET updatedAt = ? WHERE id = ?', now, current.ipId);
    });

    return changedCount;
  },

  async updatePinned(db: SQLiteDatabase, id: number, isPinned: boolean): Promise<GroupRecord | null> {
    return this.update(db, id, { isPinned });
  },

  async setCoverImage(db: SQLiteDatabase, groupId: number, imageAssetId: number): Promise<GroupRecord | null> {
    const current = await this.findById(db, groupId);
    if (!current) {
      return null;
    }

    const image = await db.getFirstAsync<{ id: number }>(
      `SELECT image_assets.id
       FROM image_assets
       INNER JOIN image_groups ON image_groups.imageAssetId = image_assets.id
       WHERE image_assets.id = ?
         AND image_groups.groupId = ?
         AND image_assets.ipId = ?
         AND image_assets.deletedAt IS NULL
       LIMIT 1`,
      imageAssetId,
      groupId,
      current.ipId
    );

    if (!image) {
      throw new Error('只能选择当前分组内的素材作为封面。');
    }

    return this.update(db, groupId, { coverImageAssetId: imageAssetId });
  },

  async clearCoverImage(db: SQLiteDatabase, groupId: number): Promise<GroupRecord | null> {
    return this.update(db, groupId, { coverImageAssetId: null });
  },

  async updateSortOrders(
    db: SQLiteDatabase,
    updates: Array<{ id: number; sortOrder: number; isPinned?: boolean }>
  ): Promise<void> {
    if (updates.length === 0) return;
    const now = createTimestamp();
    await withScopedTransaction(db, async (tx) => {
      for (const item of updates) {
        if (item.isPinned !== undefined) {
          await tx.runAsync(
            'UPDATE groups SET sortOrder = ?, isPinned = ?, updatedAt = ? WHERE id = ?',
            item.sortOrder,
            booleanToSqlite(item.isPinned),
            now,
            item.id
          );
        } else {
          await tx.runAsync(
            'UPDATE groups SET sortOrder = ?, updatedAt = ? WHERE id = ?',
            item.sortOrder,
            now,
            item.id
          );
        }
      }
    });
  },

  async findAllWithIpName(db: SQLiteDatabase): Promise<GroupWithIpNameRecord[]> {
    const rows = await db.getAllAsync<GroupRow & { ipName: string }>(
      `SELECT groups.*, ips.name AS ipName
       FROM groups
       INNER JOIN ips ON ips.id = groups.ipId
       WHERE ips.deletedAt IS NULL
       ORDER BY ips.isPinned DESC, ips.sortOrder ASC, groups.isPinned DESC, groups.sortOrder ASC, groups.name COLLATE NOCASE ASC, groups.id ASC`
    );
    return rows.map((row) => ({
      ...mapGroupRow(row),
      ipName: row.ipName,
    }));
  },

  async findCategorySummaries(
    db: SQLiteDatabase,
    options?: { ipId?: number }
  ): Promise<Array<{ type: string; groupCount: number }>> {
    const whereClause =
      options?.ipId != null ? 'WHERE ips.deletedAt IS NULL AND groups.ipId = ?' : 'WHERE ips.deletedAt IS NULL';
    const values = options?.ipId != null ? [options.ipId] : [];
    const rows = await db.getAllAsync<{ type: string; groupCount: number }>(
      `SELECT groups.type AS type, COUNT(groups.id) AS groupCount
       FROM groups
       INNER JOIN ips ON ips.id = groups.ipId
       ${whereClause}
       GROUP BY groups.type
       ORDER BY groupCount DESC, groups.type COLLATE NOCASE ASC`,
      ...values
    );
    return rows.map((row) => ({
      type: row.type,
      groupCount: Number(row.groupCount ?? 0),
    }));
  },

  async renameOrMergeCategory(db: SQLiteDatabase, fromType: string, toType: string): Promise<number> {
    const normalizedFrom = requireNonEmptyText(fromType, 'Source group category');
    const normalizedTo = normalizeGroupCategoryValue(toType);
    if (normalizedFrom === normalizedTo) {
      return 0;
    }

    const fromLower = normalizedFrom.toLowerCase();
    const isSourceUncategorized =
      fromLower === DEFAULT_GROUP_TYPE || fromLower === 'custom';
    const fromCandidates = isSourceUncategorized
      ? [DEFAULT_GROUP_TYPE, 'custom', '']
      : [normalizedFrom];
    const fromCandidateLowerSet = new Set(fromCandidates.map((item) => item.toLowerCase()));
    const fromPlaceholders = fromCandidates.map(() => '?').join(', ');

    const now = createTimestamp();
    let changedCount = 0;

    await withScopedTransaction(db, async (tx) => {
      // Load active-IP groups for Unicode-safe case matching (SQLite LOWER() is ASCII-only).
      const activeGroups = await tx.getAllAsync<{ id: number; ipId: number; type: string | null }>(
        `SELECT groups.id, groups.ipId, groups.type
         FROM groups
         INNER JOIN ips ON ips.id = groups.ipId
         WHERE ips.deletedAt IS NULL`
      );
      const matchedGroups = activeGroups.filter((row) =>
        fromCandidateLowerSet.has((row.type ?? '').trim().toLowerCase())
      );

      if (matchedGroups.length > 0) {
        const affectedIpIds = [...new Set(matchedGroups.map((row) => row.ipId))];
        const matchedGroupIds = matchedGroups.map((row) => row.id);
        for (let offset = 0; offset < matchedGroupIds.length; offset += 400) {
          const chunk = matchedGroupIds.slice(offset, offset + 400);
          const placeholders = chunk.map(() => '?').join(', ');
          const result = await tx.runAsync(
            `UPDATE groups SET type = ?, updatedAt = ? WHERE id IN (${placeholders})`,
            normalizedTo,
            now,
            ...chunk
          );
          changedCount += result.changes;
        }
        for (const ipId of affectedIpIds) {
          await tx.runAsync('UPDATE ips SET updatedAt = ? WHERE id = ?', now, ipId);
        }
        return;
      }

      // Fallback direct SQL path (preserves compatibility with lightweight mock DBs that stub UPDATE/SELECT).
      const affectedIps = await tx.getAllAsync<{ ipId: number }>(
        `SELECT DISTINCT ipId
         FROM groups
         WHERE ipId IN (SELECT id FROM ips WHERE deletedAt IS NULL)
           AND LOWER(TRIM(COALESCE(type, ''))) IN (${fromPlaceholders})`,
        ...fromCandidates.map((item) => item.toLowerCase())
      );
      const result = await tx.runAsync(
        `UPDATE groups
         SET type = ?, updatedAt = ?
         WHERE ipId IN (SELECT id FROM ips WHERE deletedAt IS NULL)
           AND LOWER(TRIM(COALESCE(type, ''))) IN (${fromPlaceholders})`,
        normalizedTo,
        now,
        ...fromCandidates.map((item) => item.toLowerCase())
      );
      changedCount = result.changes;
      for (const row of affectedIps) {
        await tx.runAsync('UPDATE ips SET updatedAt = ? WHERE id = ?', now, row.ipId);
      }
    });

    return changedCount;
  },

  async findDistinctGroupNameStats(
    db: SQLiteDatabase,
    options?: { excludeIpId?: number }
  ): Promise<GroupNameUsageItem[]> {
    const whereClause =
      options?.excludeIpId != null
        ? 'WHERE ips.deletedAt IS NULL AND groups.ipId != ?'
        : 'WHERE ips.deletedAt IS NULL';
    const values = options?.excludeIpId != null ? [options.excludeIpId] : [];
    const rows = await db.getAllAsync<{
      name: string;
      groupCount: number;
      ipCount: number;
      sampleType: string;
    }>(
      `SELECT
         MIN(groups.name) AS name,
         COUNT(groups.id) AS groupCount,
         COUNT(DISTINCT groups.ipId) AS ipCount,
         MAX(CASE WHEN LOWER(TRIM(COALESCE(groups.type, ''))) IN ('', 'custom', 'uncategorized') THEN '' ELSE groups.type END) AS sampleType
       FROM groups
       INNER JOIN ips ON ips.id = groups.ipId
       ${whereClause}
       GROUP BY LOWER(groups.name)
       ORDER BY groupCount DESC, MAX(groups.updatedAt) DESC, MIN(groups.name) COLLATE NOCASE ASC`,
      ...values
    );
    return rows.map((row) => ({
      name: row.name,
      groupCount: Number(row.groupCount ?? 0),
      ipCount: Number(row.ipCount ?? 0),
      sampleType: row.sampleType && row.sampleType.trim() ? row.sampleType : DEFAULT_GROUP_TYPE,
    }));
  },
};

export default groupRepository;
