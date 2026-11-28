import type { CountRow, CreateTagInput, PageResult, TagRecord, TagSortOrder, TagUsageItem, TagUsageItemRow, UpdateTagInput } from '../types';
import { buildUpdateStatement, createTimestamp, escapeSqlLike, mapTagUsageItemRow, requireNonEmptyText } from '../utils';
import { withScopedTransaction } from '../sqliteSerialization';
import { settingsRepository } from './settingsRepository';
import type { SQLiteDatabase } from 'expo-sqlite';

const SQLITE_BIND_BATCH_SIZE = 400;

function chunkValues<T>(values: T[], size = SQLITE_BIND_BATCH_SIZE): T[][] {
  const chunks: T[][] = [];
  for (let offset = 0; offset < values.length; offset += size) {
    chunks.push(values.slice(offset, offset + size));
  }
  return chunks;
}

function normalizeTagNames(tagNames: string[]): string[] {
  const deduped = new Map<string, string>();

  for (const rawTagName of tagNames) {
    const tagName = rawTagName.trim();
    if (!tagName) {
      continue;
    }

    const lookupKey = tagName.toLowerCase();
    if (!deduped.has(lookupKey)) {
      deduped.set(lookupKey, tagName);
    }
  }

  return [...deduped.values()];
}

function buildInClause(ids: number[]): { placeholders: string; values: number[] } {
  const values = [...new Set(ids)];

  if (values.length === 0) {
    throw new Error('Expected at least one id.');
  }

  return {
    placeholders: values.map(() => '?').join(', '),
    values,
  };
}

async function getOrCreateTag(db: SQLiteDatabase, name: string): Promise<TagRecord> {
  const normalizedName = requireNonEmptyText(name, 'Tag name');
  const existing = await db.getFirstAsync<TagRecord>(
    'SELECT * FROM tags WHERE name = ? COLLATE NOCASE LIMIT 1',
    normalizedName
  );

  if (existing) {
    return existing;
  }

  const now = createTimestamp();

  try {
    const result = await db.runAsync(
      'INSERT INTO tags (name, createdAt, updatedAt) VALUES (?, ?, ?)',
      normalizedName,
      now,
      now
    );
    const created = await db.getFirstAsync<TagRecord>('SELECT * FROM tags WHERE id = ?', result.lastInsertRowId);

    if (!created) {
      throw new Error(`Tag ${result.lastInsertRowId} was created but could not be reloaded.`);
    }

    return created;
  } catch (error) {
    const concurrent = await db.getFirstAsync<TagRecord>(
      'SELECT * FROM tags WHERE name = ? COLLATE NOCASE LIMIT 1',
      normalizedName
    );

    if (concurrent) {
      return concurrent;
    }

    throw error;
  }
}

async function touchImagesAfterTagChange(db: SQLiteDatabase, imageIds: number[]): Promise<void> {
  const uniqueImageIds = [...new Set(imageIds)];
  if (uniqueImageIds.length === 0) {
    return;
  }

  const now = createTimestamp();
  const ipIds = new Set<number>();
  const groupIds = new Set<number>();

  for (const imageIdBatch of chunkValues(uniqueImageIds)) {
    const imageInClause = buildInClause(imageIdBatch);
    await db.runAsync(
      `UPDATE image_assets SET updatedAt = ? WHERE id IN (${imageInClause.placeholders})`,
      now,
      ...imageInClause.values
    );
    const parents = await db.getAllAsync<{ ipId: number; groupId: number | null }>(
      `SELECT DISTINCT image_assets.ipId, image_groups.groupId
       FROM image_assets
       LEFT JOIN image_groups ON image_groups.imageAssetId = image_assets.id
       WHERE image_assets.id IN (${imageInClause.placeholders})`,
      ...imageInClause.values
    );
    for (const parent of parents) {
      ipIds.add(parent.ipId);
      if (parent.groupId != null) {
        groupIds.add(parent.groupId);
      }
    }
  }

  for (const ipIdBatch of chunkValues([...ipIds])) {
    const ipInClause = buildInClause(ipIdBatch);
    await db.runAsync(
      `UPDATE ips SET updatedAt = ? WHERE id IN (${ipInClause.placeholders})`,
      now,
      ...ipInClause.values
    );
  }

  for (const groupIdBatch of chunkValues([...groupIds])) {
    const groupInClause = buildInClause(groupIdBatch);
    await db.runAsync(
      `UPDATE groups SET updatedAt = ? WHERE id IN (${groupInClause.placeholders})`,
      now,
      ...groupInClause.values
    );
  }
}

export const tagRepository = {
  async create(db: SQLiteDatabase, input: CreateTagInput): Promise<TagRecord> {
    const now = createTimestamp();
    const name = requireNonEmptyText(input.name, 'Tag name').replace(/\s+/g, ' ');

    return withScopedTransaction(db, async (tx) => {
      const existing = await tx.getFirstAsync<TagRecord>(
        'SELECT * FROM tags WHERE name = ? COLLATE NOCASE LIMIT 1',
        name
      );
      if (existing) {
        throw new Error(`UNIQUE constraint failed: tags.name (${existing.name})`);
      }

      const result = await tx.runAsync(
        'INSERT INTO tags (name, createdAt, updatedAt) VALUES (?, ?, ?)',
        name,
        now,
        now
      );

      const record = await tx.getFirstAsync<TagRecord>('SELECT * FROM tags WHERE id = ?', result.lastInsertRowId);
      if (!record) {
        throw new Error(`Tag ${result.lastInsertRowId} was created but could not be reloaded.`);
      }

      return record;
    });
  },

  async update(db: SQLiteDatabase, id: number, input: UpdateTagInput): Promise<TagRecord | null> {
    const updates = buildUpdateStatement({
      name: input.name !== undefined ? requireNonEmptyText(input.name, 'Tag name') : undefined,
      updatedAt: createTimestamp(),
    });

    if (!updates.setClause) {
      return this.findById(db, id);
    }

    const result = await db.runAsync(
      `UPDATE tags SET ${updates.setClause} WHERE id = ?`,
      ...updates.values,
      id
    );

    if (result.changes === 0) {
      return null;
    }

    return this.findById(db, id);
  },

  async findById(db: SQLiteDatabase, id: number): Promise<TagRecord | null> {
    return db.getFirstAsync<TagRecord>('SELECT * FROM tags WHERE id = ?', id);
  },

  async findAll(db: SQLiteDatabase): Promise<TagRecord[]> {
    return db.getAllAsync<TagRecord>('SELECT * FROM tags ORDER BY name COLLATE NOCASE ASC, id ASC');
  },

  async findByName(db: SQLiteDatabase, name: string): Promise<TagRecord | null> {
    return db.getFirstAsync<TagRecord>(
      'SELECT * FROM tags WHERE name = ? COLLATE NOCASE LIMIT 1',
      requireNonEmptyText(name, 'Tag name')
    );
  },

  async count(db: SQLiteDatabase): Promise<number> {
    const row = await db.getFirstAsync<CountRow>('SELECT COUNT(*) AS count FROM tags');
    return row?.count ?? 0;
  },

  async countByIpId(db: SQLiteDatabase, ipId: number): Promise<number> {
    const row = await db.getFirstAsync<CountRow>(
      `SELECT COUNT(DISTINCT image_tags.tagId) AS count
       FROM image_tags
       INNER JOIN image_assets ON image_assets.id = image_tags.imageAssetId
       WHERE image_assets.ipId = ? AND image_assets.deletedAt IS NULL`,
      ipId
    );
    return row?.count ?? 0;
  },

  async findUsageOverview(db: SQLiteDatabase): Promise<TagUsageItem[]> {
    const rows = await db.getAllAsync<TagUsageItemRow>(
      `SELECT
         tags.*,
         COUNT(DISTINCT CASE WHEN image_assets.deletedAt IS NULL THEN image_tags.imageAssetId END) AS imageCount,
         MAX(CASE WHEN image_assets.deletedAt IS NULL THEN COALESCE(image_assets.lastViewedAt, image_assets.updatedAt) END) AS lastUsedAt
       FROM tags
       LEFT JOIN image_tags ON image_tags.tagId = tags.id
       LEFT JOIN image_assets ON image_assets.id = image_tags.imageAssetId
       GROUP BY tags.id
       ORDER BY tags.name COLLATE NOCASE ASC, tags.id ASC`
    );

    return rows.map(mapTagUsageItemRow);
  },

  async findUsageOverviewPage(
    db: SQLiteDatabase,
    input?: { searchText?: string; sortBy?: TagSortOrder; onlyUnused?: boolean; limit?: number; offset?: number }
  ): Promise<PageResult<TagUsageItem>> {
    const limit = Math.max(1, Math.min(100, Math.floor(input?.limit ?? 60)));
    const offset = Math.max(0, Math.floor(input?.offset ?? 0));
    const searchText = input?.searchText?.trim();
    const whereClauses: string[] = [];
    const values: Array<number | string> = [];
    if (searchText) {
      whereClauses.push("tags.name LIKE ? ESCAPE '\\' COLLATE NOCASE");
      values.push(`%${escapeSqlLike(searchText)}%`);
    }
    if (input?.onlyUnused) {
      whereClauses.push(
        'NOT EXISTS (SELECT 1 FROM image_tags AS used_it WHERE used_it.tagId = tags.id)'
      );
    }
    const where = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';
    let orderBy = 'tags.name COLLATE NOCASE ASC, tags.id ASC';
    if (input?.sortBy === 'countDesc') {
      orderBy = 'imageCount DESC, tags.name COLLATE NOCASE ASC, tags.id ASC';
    } else if (input?.sortBy === 'recentDesc') {
      orderBy = 'lastUsedAt DESC, imageCount DESC, tags.name COLLATE NOCASE ASC, tags.id ASC';
    }
    const countRow = await db.getFirstAsync<{ count: number }>(`SELECT COUNT(*) as count FROM tags ${where}`, ...values);
    const rows = await db.getAllAsync<TagUsageItemRow>(
      `SELECT
         tags.*,
         COUNT(DISTINCT CASE WHEN image_assets.deletedAt IS NULL THEN image_tags.imageAssetId END) AS imageCount,
         MAX(CASE WHEN image_assets.deletedAt IS NULL THEN COALESCE(image_assets.lastViewedAt, image_assets.updatedAt) END) AS lastUsedAt
       FROM tags
       LEFT JOIN image_tags ON image_tags.tagId = tags.id
       LEFT JOIN image_assets ON image_assets.id = image_tags.imageAssetId
       ${where}
       GROUP BY tags.id
       ORDER BY ${orderBy}
       LIMIT ? OFFSET ?`,
      ...values,
      limit + 1,
      offset
    );
    return {
      items: rows.slice(0, limit).map(mapTagUsageItemRow),
      hasMore: rows.length > limit,
      totalCount: countRow?.count ?? 0,
    };
  },

  async findPopular(db: SQLiteDatabase, limit = 6): Promise<TagUsageItem[]> {
    const rows = await db.getAllAsync<TagUsageItemRow>(
      `SELECT
         tags.*,
         COUNT(DISTINCT CASE WHEN image_assets.deletedAt IS NULL THEN image_tags.imageAssetId END) AS imageCount,
         MAX(CASE WHEN image_assets.deletedAt IS NULL THEN COALESCE(image_assets.lastViewedAt, image_assets.updatedAt) END) AS lastUsedAt
       FROM tags
       LEFT JOIN image_tags ON image_tags.tagId = tags.id
       LEFT JOIN image_assets ON image_assets.id = image_tags.imageAssetId
       GROUP BY tags.id
       HAVING imageCount > 0
       ORDER BY imageCount DESC, tags.name COLLATE NOCASE ASC, tags.id ASC
       LIMIT ?`,
      Math.max(1, Math.min(20, Math.floor(limit)))
    );
    return rows.map(mapTagUsageItemRow);
  },

  async findUsageOverviewByIpId(db: SQLiteDatabase, ipId: number): Promise<TagUsageItem[]> {
    const rows = await db.getAllAsync<TagUsageItemRow>(
      `SELECT
         tags.*,
         COUNT(DISTINCT image_assets.id) AS imageCount,
         MAX(COALESCE(image_assets.lastViewedAt, image_assets.updatedAt)) AS lastUsedAt
       FROM tags
       INNER JOIN image_tags ON image_tags.tagId = tags.id
       INNER JOIN image_assets ON image_assets.id = image_tags.imageAssetId
       WHERE image_assets.ipId = ? AND image_assets.deletedAt IS NULL
       GROUP BY tags.id
       ORDER BY tags.name COLLATE NOCASE ASC, tags.id ASC`,
      ipId
    );

    return rows.map(mapTagUsageItemRow);
  },

  async findRecentlyUsed(db: SQLiteDatabase, limit = 8): Promise<TagUsageItem[]> {
    const rows = await db.getAllAsync<TagUsageItemRow>(
      `SELECT
         tags.*,
         COUNT(DISTINCT CASE WHEN image_assets.deletedAt IS NULL THEN image_tags.imageAssetId END) AS imageCount,
         MAX(CASE WHEN image_assets.deletedAt IS NULL THEN COALESCE(image_assets.lastViewedAt, image_assets.updatedAt, image_assets.createdAt) END) AS lastUsedAt
       FROM tags
       INNER JOIN image_tags ON image_tags.tagId = tags.id
       INNER JOIN image_assets ON image_assets.id = image_tags.imageAssetId
       WHERE image_assets.deletedAt IS NULL
       GROUP BY tags.id
       ORDER BY lastUsedAt DESC, imageCount DESC, tags.name COLLATE NOCASE ASC
       LIMIT ?`,
      limit
    );

    return rows.map(mapTagUsageItemRow);
  },

  async replaceImageTags(db: SQLiteDatabase, imageAssetId: number, tagIds: number[]): Promise<void> {
    const uniqueTagIds = [...new Set(tagIds)];
    const createdAt = createTimestamp();

    await withScopedTransaction(db, async (tx) => {
      await tx.runAsync('DELETE FROM image_tags WHERE imageAssetId = ?', imageAssetId);

      for (const tagId of uniqueTagIds) {
        await tx.runAsync(
          'INSERT INTO image_tags (imageAssetId, tagId, createdAt) VALUES (?, ?, ?)',
          imageAssetId,
          tagId,
          createdAt
        );
      }

      await touchImagesAfterTagChange(tx, [imageAssetId]);
    });
  },

  async setImageTags(db: SQLiteDatabase, imageAssetId: number, tagNames: string[]): Promise<TagRecord[]> {
    const normalizedTagNames = normalizeTagNames(tagNames);
    const createdAt = createTimestamp();

    try {
      await withScopedTransaction(db, async (tx) => {
        const resolvedTags: TagRecord[] = [];
        for (const tagName of normalizedTagNames) {
          resolvedTags.push(await getOrCreateTag(tx, tagName));
        }

        await tx.runAsync('DELETE FROM image_tags WHERE imageAssetId = ?', imageAssetId);
        for (const tag of resolvedTags) {
          await tx.runAsync(
            'INSERT INTO image_tags (imageAssetId, tagId, createdAt) VALUES (?, ?, ?)',
            imageAssetId,
            tag.id,
            createdAt
          );
        }

        await touchImagesAfterTagChange(tx, [imageAssetId]);
      });

      return this.findByImageId(db, imageAssetId);
    } catch (error) {
      console.error('Pixory tagRepository.setImageTags failed.', {
        imageAssetId,
        tagNames: normalizedTagNames,
        error,
      });
      throw error;
    }
  },

  async addTagsToImages(db: SQLiteDatabase, imageIds: number[], tagNames: string[]): Promise<TagRecord[]> {
    const uniqueImageIds = [...new Set(imageIds)];
    const normalizedTagNames = normalizeTagNames(tagNames);

    if (uniqueImageIds.length === 0 || normalizedTagNames.length === 0) {
      return [];
    }

    const createdAt = createTimestamp();

    try {
      return await withScopedTransaction(db, async (tx) => {
        const resolvedTags: TagRecord[] = [];
        for (const tagName of normalizedTagNames) {
          resolvedTags.push(await getOrCreateTag(tx, tagName));
        }

        for (const imageId of uniqueImageIds) {
          for (const tag of resolvedTags) {
            await tx.runAsync(
              'INSERT OR IGNORE INTO image_tags (imageAssetId, tagId, createdAt) VALUES (?, ?, ?)',
              imageId,
              tag.id,
              createdAt
            );
          }
        }

        await touchImagesAfterTagChange(tx, uniqueImageIds);
        return resolvedTags;
      });
    } catch (error) {
      console.error('Pixory tagRepository.addTagsToImages failed.', {
        imageIds: uniqueImageIds,
        tagNames: normalizedTagNames,
        error,
      });
      throw error;
    }
  },

  async findByImageId(db: SQLiteDatabase, imageAssetId: number): Promise<TagRecord[]> {
    return db.getAllAsync<TagRecord>(
      `SELECT tags.*
       FROM tags
       INNER JOIN image_tags ON image_tags.tagId = tags.id
       WHERE image_tags.imageAssetId = ?
       ORDER BY tags.name COLLATE NOCASE ASC, tags.id ASC`,
      imageAssetId
    );
  },

  async findNamesByImageIds(db: SQLiteDatabase, imageAssetIds: number[]): Promise<Map<number, string[]>> {
    const result = new Map<number, string[]>();
    for (const chunk of chunkValues([...new Set(imageAssetIds)])) {
      if (chunk.length === 0) continue;
      const inClause = buildInClause(chunk);
      const rows = await db.getAllAsync<{ imageAssetId: number; name: string }>(
        `SELECT image_tags.imageAssetId, tags.name
         FROM image_tags
         INNER JOIN tags ON tags.id = image_tags.tagId
         WHERE image_tags.imageAssetId IN (${inClause.placeholders})
         ORDER BY image_tags.imageAssetId ASC, tags.name COLLATE NOCASE ASC, tags.id ASC`,
        ...inClause.values
      );
      for (const row of rows) {
        const names = result.get(row.imageAssetId) ?? [];
        names.push(row.name);
        result.set(row.imageAssetId, names);
      }
    }
    return result;
  },

  async deleteById(db: SQLiteDatabase, id: number): Promise<number> {
    return withScopedTransaction(db, async (tx) => {
      const affectedImages = await tx.getAllAsync<{ imageAssetId: number }>(
        'SELECT imageAssetId FROM image_tags WHERE tagId = ?',
        id
      );
      const affectedImageIds = affectedImages.map((image) => image.imageAssetId);
      await tx.runAsync('DELETE FROM image_tags WHERE tagId = ?', id);
      await settingsRepository.deleteCollectionMoodboardConfigs(tx, 'tag', [id]);
      const result = await tx.runAsync('DELETE FROM tags WHERE id = ?', id);
      await touchImagesAfterTagChange(tx, affectedImageIds);
      return result.changes;
    });
  },

  async deleteMany(db: SQLiteDatabase, ids: number[]): Promise<number> {
    const tagIds = [...new Set(ids.filter((id) => Number.isInteger(id) && id > 0))];
    if (tagIds.length === 0) {
      return 0;
    }

    return withScopedTransaction(db, async (tx) => {
      let changedCount = 0;
      for (const tagIdBatch of chunkValues(tagIds)) {
        const tagInClause = buildInClause(tagIdBatch);
        const affectedImages = await tx.getAllAsync<{ imageAssetId: number }>(
          `SELECT DISTINCT imageAssetId FROM image_tags WHERE tagId IN (${tagInClause.placeholders})`,
          ...tagInClause.values
        );
        await tx.runAsync(
          `DELETE FROM image_tags WHERE tagId IN (${tagInClause.placeholders})`,
          ...tagInClause.values
        );
        const result = await tx.runAsync(
          `DELETE FROM tags WHERE id IN (${tagInClause.placeholders})`,
          ...tagInClause.values
        );
        await settingsRepository.deleteCollectionMoodboardConfigs(tx, 'tag', tagIdBatch);
        changedCount += result.changes;
        await touchImagesAfterTagChange(tx, affectedImages.map((image) => image.imageAssetId));
      }
      return changedCount;
    });
  },

  async findByImageIds(db: SQLiteDatabase, imageIds: number[]): Promise<TagUsageItem[]> {
    const uniqueImageIds = [...new Set(imageIds.filter((id) => Number.isInteger(id) && id > 0))];
    if (uniqueImageIds.length === 0) {
      return [];
    }

    const byTagId = new Map<number, TagUsageItem>();
    for (const chunk of chunkValues(uniqueImageIds)) {
      const inClause = buildInClause(chunk);
      const rows = await db.getAllAsync<TagUsageItemRow>(
        `SELECT
           tags.*,
           COUNT(DISTINCT image_tags.imageAssetId) AS imageCount,
           MAX(image_tags.createdAt) AS lastUsedAt
         FROM tags
         INNER JOIN image_tags ON image_tags.tagId = tags.id
         WHERE image_tags.imageAssetId IN (${inClause.placeholders})
         GROUP BY tags.id`,
        ...inClause.values
      );
      for (const row of rows) {
        const mapped = mapTagUsageItemRow(row);
        const existing = byTagId.get(mapped.id);
        if (existing) {
          existing.imageCount += mapped.imageCount;
          if ((mapped.lastUsedAt ?? '') > (existing.lastUsedAt ?? '')) {
            existing.lastUsedAt = mapped.lastUsedAt;
          }
        } else {
          byTagId.set(mapped.id, mapped);
        }
      }
    }

    return [...byTagId.values()].sort(
      (left, right) => right.imageCount - left.imageCount || left.name.localeCompare(right.name)
    );
  },

  async removeTagsFromImages(db: SQLiteDatabase, imageIds: number[], tagIds: number[]): Promise<number> {
    const uniqueImageIds = [...new Set(imageIds.filter((id) => Number.isInteger(id) && id > 0))];
    const uniqueTagIds = [...new Set(tagIds.filter((id) => Number.isInteger(id) && id > 0))];
    if (uniqueImageIds.length === 0 || uniqueTagIds.length === 0) {
      return 0;
    }

    let removedCount = 0;
    const touchedImageIds = new Set<number>();

    await withScopedTransaction(db, async (tx) => {
      for (const imageChunk of chunkValues(uniqueImageIds, 200)) {
        const imageIn = buildInClause(imageChunk);
        for (const tagChunk of chunkValues(uniqueTagIds, 200)) {
          const tagIn = buildInClause(tagChunk);
          const affected = await tx.getAllAsync<{ imageAssetId: number }>(
            `SELECT DISTINCT imageAssetId
             FROM image_tags
             WHERE imageAssetId IN (${imageIn.placeholders})
               AND tagId IN (${tagIn.placeholders})`,
            ...imageIn.values,
            ...tagIn.values
          );
          for (const row of affected) {
            touchedImageIds.add(row.imageAssetId);
          }
          const result = await tx.runAsync(
            `DELETE FROM image_tags
             WHERE imageAssetId IN (${imageIn.placeholders})
               AND tagId IN (${tagIn.placeholders})`,
            ...imageIn.values,
            ...tagIn.values
          );
          removedCount += result.changes;
        }
      }
      if (touchedImageIds.size > 0) {
        await touchImagesAfterTagChange(tx, [...touchedImageIds]);
      }
    });

    return removedCount;
  },

  async mergeTags(
    db: SQLiteDatabase,
    sourceTagIds: number[],
    targetTagId: number
  ): Promise<{ mergedTagCount: number; affectedImageCount: number }> {
    const uniqueSourceIds = [
      ...new Set(sourceTagIds.filter((id) => Number.isInteger(id) && id > 0 && id !== targetTagId)),
    ];
    if (uniqueSourceIds.length === 0) {
      return { mergedTagCount: 0, affectedImageCount: 0 };
    }

    const affectedImageIds = new Set<number>();
    let mergedTagCount = 0;

    await withScopedTransaction(db, async (tx) => {
      const targetTag = await tx.getFirstAsync<TagRecord>('SELECT * FROM tags WHERE id = ?', targetTagId);
      if (!targetTag) {
        throw new Error('目标标签不存在。');
      }

      for (const sourceBatch of chunkValues(uniqueSourceIds)) {
        const sourceIn = buildInClause(sourceBatch);
        const affectedRows = await tx.getAllAsync<{ imageAssetId: number }>(
          `SELECT DISTINCT imageAssetId FROM image_tags WHERE tagId IN (${sourceIn.placeholders})`,
          ...sourceIn.values
        );
        for (const row of affectedRows) {
          affectedImageIds.add(row.imageAssetId);
        }

        await tx.runAsync(
          `INSERT OR IGNORE INTO image_tags (imageAssetId, tagId, createdAt)
           SELECT imageAssetId, ?, createdAt
           FROM image_tags
           WHERE tagId IN (${sourceIn.placeholders})`,
          targetTagId,
          ...sourceIn.values
        );

        await tx.runAsync(
          `DELETE FROM image_tags WHERE tagId IN (${sourceIn.placeholders})`,
          ...sourceIn.values
        );

        await settingsRepository.deleteCollectionMoodboardConfigs(tx, 'tag', sourceBatch);

        const deleteRes = await tx.runAsync(
          `DELETE FROM tags WHERE id IN (${sourceIn.placeholders})`,
          ...sourceIn.values
        );
        mergedTagCount += deleteRes.changes;
      }

      await tx.runAsync('UPDATE tags SET updatedAt = ? WHERE id = ?', createTimestamp(), targetTagId);
      if (affectedImageIds.size > 0) {
        await touchImagesAfterTagChange(tx, [...affectedImageIds]);
      }
    });

    return { mergedTagCount, affectedImageCount: affectedImageIds.size };
  },

  async findUnusedCount(db: SQLiteDatabase): Promise<number> {
    const row = await db.getFirstAsync<CountRow>(
      `SELECT COUNT(*) AS count
       FROM tags
       WHERE NOT EXISTS (
         SELECT 1
         FROM image_tags
         WHERE image_tags.tagId = tags.id
       )`
    );
    return row?.count ?? 0;
  },

  async deleteUnusedTags(db: SQLiteDatabase): Promise<number> {
    return withScopedTransaction(db, async (tx) => {
      const unusedRows = await tx.getAllAsync<{ id: number }>(
        `SELECT id
         FROM tags
         WHERE NOT EXISTS (
           SELECT 1
           FROM image_tags
           WHERE image_tags.tagId = tags.id
         )`
      );
      if (unusedRows.length === 0) {
        return 0;
      }

      const candidateIds = unusedRows.map((row) => row.id);
      let deletedCount = 0;

      for (const batch of chunkValues(candidateIds)) {
        const inClause = buildInClause(batch);
        const result = await tx.runAsync(
          `DELETE FROM tags
           WHERE id IN (${inClause.placeholders})
             AND NOT EXISTS (
               SELECT 1
               FROM image_tags
               WHERE image_tags.tagId = tags.id
             )`,
          ...inClause.values
        );
        deletedCount += result.changes;
        if (result.changes > 0) {
          await settingsRepository.deleteCollectionMoodboardConfigs(tx, 'tag', batch);
        }
      }

      return deletedCount;
    });
  },
};

export default tagRepository;

