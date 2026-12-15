import type { SQLiteDatabase } from 'expo-sqlite';

import { bumpDataEpoch } from '../../services/dataEpochService';
import { getRegisteredDatabaseSpace } from '../databaseSpaceRegistry';
import { withScopedTransaction } from '../sqliteSerialization';
import type {
  AssetStackRecord,
  AssetStackWithMembers,
  ImageListItem,
  ImageListItemRow,
} from '../types';
import { createTimestamp, mapImageListItemRow, normalizeOptionalText } from '../utils';

export interface AssetStackMemberPreMergeState {
  assetId: number;
  stackId: number | null;
  stackOrder: number;
}

export interface AssetStackMergeRollbackSnapshot {
  createdStackId: number | null;
  targetStackId: number;
  previousStacks: AssetStackRecord[];
  previousMembers: AssetStackMemberPreMergeState[];
}

export interface AssetStackMergeResult extends AssetStackWithMembers {
  rollbackSnapshot: AssetStackMergeRollbackSnapshot;
}

const STACK_MEMBER_SELECT = `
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

function normalizePositiveIds(ids: readonly number[]): number[] {
  return [...new Set(ids.filter((id) => Number.isInteger(id) && id > 0))];
}

function buildPlaceholders(count: number): string {
  return Array.from({ length: count }, () => '?').join(', ');
}

/**
 * Reconciles affected `asset_stacks` rows inside an active transaction:
 * - Promotes a live member when `coverAssetId` is missing or soft-deleted.
 * - When `pruneUnderTwo` is true (e.g. permanent purge, asset removal, cross-IP move),
 *   dissolves stacks whose total remaining asset count drops below 2.
 */
export async function reconcileStacksInTransaction(
  tx: SQLiteDatabase,
  stackIds: readonly number[],
  options?: { pruneUnderTwo?: boolean },
): Promise<void> {
  const uniqueStackIds = normalizePositiveIds(stackIds);
  if (uniqueStackIds.length === 0) {
    return;
  }

  const now = createTimestamp();
  const pruneUnderTwo = Boolean(options?.pruneUnderTwo);

  for (const stackId of uniqueStackIds) {
    const stack = await tx.getFirstAsync<AssetStackRecord>(
      'SELECT * FROM asset_stacks WHERE id = ?',
      stackId,
    );
    if (!stack) {
      continue;
    }

    const totalRow = await tx.getFirstAsync<{ count: number }>(
      'SELECT COUNT(*) AS count FROM image_assets WHERE stackId = ?',
      stackId,
    );
    const totalCount = totalRow?.count ?? 0;

    if (totalCount === 0 || (pruneUnderTwo && totalCount < 2)) {
      await tx.runAsync(
        'UPDATE image_assets SET stackId = NULL, stackOrder = 0, updatedAt = ? WHERE stackId = ?',
        now,
        stackId,
      );
      await tx.runAsync('DELETE FROM asset_stacks WHERE id = ?', stackId);
      continue;
    }

    const liveMembers = await tx.getAllAsync<{ id: number }>(
      `SELECT id
       FROM image_assets
       WHERE stackId = ? AND deletedAt IS NULL
       ORDER BY stackOrder ASC, createdAt ASC, id ASC`,
      stackId,
    );

    if (liveMembers.length === 0) {
      if (stack.coverAssetId !== null) {
        await tx.runAsync(
          'UPDATE asset_stacks SET coverAssetId = NULL, updatedAt = ? WHERE id = ?',
          now,
          stackId,
        );
      }
      continue;
    }

    const currentCoverIsLive =
      stack.coverAssetId != null && liveMembers.some((member) => member.id === stack.coverAssetId);
    if (!currentCoverIsLive) {
      // Promote the latest chronological live member (typically the newest version/final artwork).
      const promotedCoverId = liveMembers[liveMembers.length - 1].id;
      await tx.runAsync(
        'UPDATE asset_stacks SET coverAssetId = ?, updatedAt = ? WHERE id = ?',
        promotedCoverId,
        now,
        stackId,
      );
    }
  }
}

export const assetStackRepository = {
  async findById(db: SQLiteDatabase, stackId: number): Promise<AssetStackRecord | null> {
    if (!Number.isInteger(stackId) || stackId <= 0) {
      return null;
    }
    const row = await db.getFirstAsync<AssetStackRecord>(
      'SELECT * FROM asset_stacks WHERE id = ?',
      stackId,
    );
    return row ?? null;
  },

  async findByIpId(db: SQLiteDatabase, ipId: number): Promise<AssetStackRecord[]> {
    if (!Number.isInteger(ipId) || ipId <= 0) {
      return [];
    }
    return db.getAllAsync<AssetStackRecord>(
      'SELECT * FROM asset_stacks WHERE ipId = ? ORDER BY updatedAt DESC, id DESC',
      ipId,
    );
  },

  async findMembersByStackId(
    db: SQLiteDatabase,
    stackId: number,
    options?: { includeDeleted?: boolean },
  ): Promise<ImageListItem[]> {
    if (!Number.isInteger(stackId) || stackId <= 0) {
      return [];
    }
    const deletedClause = options?.includeDeleted ? '' : ' AND image_assets.deletedAt IS NULL';
    const rows = await db.getAllAsync<ImageListItemRow>(
      `${STACK_MEMBER_SELECT}
       WHERE image_assets.stackId = ?${deletedClause}
       GROUP BY image_assets.id
       ORDER BY image_assets.stackOrder ASC, image_assets.createdAt ASC, image_assets.id ASC`,
      stackId,
    );
    return rows.map(mapImageListItemRow);
  },

  async findStackWithMembers(
    db: SQLiteDatabase,
    stackId: number,
  ): Promise<AssetStackWithMembers | null> {
    const stack = await this.findById(db, stackId);
    if (!stack) {
      return null;
    }
    const members = await this.findMembersByStackId(db, stackId, { includeDeleted: false });
    return { stack, members };
  },

  async findLiveMembersByStackIds(
    db: SQLiteDatabase,
    stackIds: readonly number[],
  ): Promise<ImageListItem[]> {
    const uniqueStackIds = normalizePositiveIds(stackIds);
    if (uniqueStackIds.length === 0) {
      return [];
    }
    const placeholders = buildPlaceholders(uniqueStackIds.length);
    const rows = await db.getAllAsync<ImageListItemRow>(
      `${STACK_MEMBER_SELECT}
       WHERE image_assets.stackId IN (${placeholders})
         AND image_assets.deletedAt IS NULL
       GROUP BY image_assets.id
       ORDER BY image_assets.stackId ASC, image_assets.stackOrder ASC, image_assets.createdAt ASC, image_assets.id ASC`,
      ...uniqueStackIds,
    );
    return rows.map(mapImageListItemRow);
  },

  /**
   * Creates a new version stack or merges existing stacks for the given same-IP assets.
   * All existing members of any selected stack are automatically pulled into the merged stack.
   * Captures and returns an exact pre-transaction `rollbackSnapshot` so undo restores prior
   * stacks without dissolving pre-existing stacks.
   */
  async createOrMergeStack(
    db: SQLiteDatabase,
    assetIds: readonly number[],
    options?: { title?: string | null; coverAssetId?: number | null },
  ): Promise<AssetStackMergeResult> {
    const uniqueIds = normalizePositiveIds(assetIds);
    if (uniqueIds.length < 2) {
      throw new Error('至少选择 2 张素材才能创建版本叠栈。');
    }

    const placeholders = buildPlaceholders(uniqueIds.length);
    const selectedRows = await db.getAllAsync<{
      id: number;
      ipId: number;
      stackId: number | null;
      stackOrder: number;
      createdAt: string;
    }>(
      `SELECT id, ipId, stackId, stackOrder, createdAt
       FROM image_assets
       WHERE id IN (${placeholders}) AND deletedAt IS NULL`,
      ...uniqueIds,
    );

    if (selectedRows.length < 2) {
      throw new Error('至少需要 2 张有效素材才能创建版本叠栈。');
    }

    const ipIds = [...new Set(selectedRows.map((row) => row.ipId))];
    if (ipIds.length !== 1) {
      throw new Error('只能将同一个 IP 下的素材合并为版本叠栈。');
    }
    const ipId = ipIds[0];

    const existingStackIds = normalizePositiveIds(
      selectedRows
        .map((row) => row.stackId)
        .filter((id): id is number => id != null),
    );

    const previousStacks: AssetStackRecord[] =
      existingStackIds.length > 0
        ? await db.getAllAsync<AssetStackRecord>(
            `SELECT * FROM asset_stacks WHERE id IN (${buildPlaceholders(existingStackIds.length)})`,
            ...existingStackIds,
          )
        : [];

    const existingStackMemberRows =
      existingStackIds.length > 0
        ? await db.getAllAsync<{
            id: number;
            ipId: number;
            stackId: number | null;
            stackOrder: number;
            deletedAt: string | null;
            createdAt: string;
          }>(
            `SELECT id, ipId, stackId, stackOrder, deletedAt, createdAt
             FROM image_assets
             WHERE stackId IN (${buildPlaceholders(existingStackIds.length)})`,
            ...existingStackIds,
          )
        : [];

    const mergedById = new Map<
      number,
      {
        id: number;
        deletedAt: string | null;
        createdAt: string;
        prevStackId: number | null;
        prevStackOrder: number;
      }
    >();
    for (const row of selectedRows) {
      mergedById.set(row.id, {
        id: row.id,
        deletedAt: null,
        createdAt: row.createdAt,
        prevStackId: row.stackId ?? null,
        prevStackOrder: row.stackOrder ?? 0,
      });
    }
    for (const row of existingStackMemberRows) {
      if (row.ipId === ipId && !mergedById.has(row.id)) {
        mergedById.set(row.id, {
          id: row.id,
          deletedAt: row.deletedAt,
          createdAt: row.createdAt,
          prevStackId: row.stackId ?? null,
          prevStackOrder: row.stackOrder ?? 0,
        });
      }
    }

    const previousMembers: AssetStackMemberPreMergeState[] = [...mergedById.values()].map(
      (entry) => ({
        assetId: entry.id,
        stackId: entry.prevStackId,
        stackOrder: entry.prevStackOrder,
      }),
    );

    const orderedMembers = [...mergedById.values()].sort((a, b) => {
      const cmp = a.createdAt.localeCompare(b.createdAt);
      return cmp !== 0 ? cmp : a.id - b.id;
    });
    const liveOrdered = orderedMembers.filter((m) => m.deletedAt === null);
    if (liveOrdered.length < 2) {
      throw new Error('至少需要 2 张有效素材才能创建版本叠栈。');
    }

    const preferredCover =
      options?.coverAssetId != null && liveOrdered.some((m) => m.id === options.coverAssetId)
        ? options.coverAssetId
        : liveOrdered[liveOrdered.length - 1].id;

    const normalizedTitle = normalizeOptionalText(options?.title) ?? null;
    const now = createTimestamp();
    let targetStackId = existingStackIds[0] ?? 0;
    let createdStackId: number | null = null;

    await withScopedTransaction(db, async (tx) => {
      if (targetStackId > 0) {
        const currentStack = await tx.getFirstAsync<AssetStackRecord>(
          'SELECT * FROM asset_stacks WHERE id = ?',
          targetStackId,
        );
        if (currentStack) {
          await tx.runAsync(
            `UPDATE asset_stacks
             SET title = COALESCE(?, title), coverAssetId = ?, updatedAt = ?
             WHERE id = ?`,
            normalizedTitle,
            preferredCover,
            now,
            targetStackId,
          );
        } else {
          targetStackId = 0;
        }
      }

      if (targetStackId === 0) {
        const insertResult = await tx.runAsync(
          `INSERT INTO asset_stacks (ipId, title, coverAssetId, createdAt, updatedAt)
           VALUES (?, ?, ?, ?, ?)`,
          ipId,
          normalizedTitle,
          preferredCover,
          now,
          now,
        );
        targetStackId = Number(insertResult.lastInsertRowId);
        createdStackId = targetStackId;
      }

      for (let index = 0; index < orderedMembers.length; index += 1) {
        await tx.runAsync(
          `UPDATE image_assets
           SET stackId = ?, stackOrder = ?, updatedAt = ?
           WHERE id = ?`,
          targetStackId,
          index,
          now,
          orderedMembers[index].id,
        );
      }

      const obsoleteStackIds = existingStackIds.filter((id) => id !== targetStackId);
      if (obsoleteStackIds.length > 0) {
        await tx.runAsync(
          `DELETE FROM asset_stacks WHERE id IN (${buildPlaceholders(obsoleteStackIds.length)})`,
          ...obsoleteStackIds,
        );
      }
    });

    const registeredSpace = getRegisteredDatabaseSpace(db);
    bumpDataEpoch('media', registeredSpace);

    const result = await this.findStackWithMembers(db, targetStackId);
    if (!result) {
      throw new Error('创建版本叠栈后未能读取叠栈数据。');
    }
    return {
      ...result,
      rollbackSnapshot: {
        createdStackId,
        targetStackId,
        previousStacks,
        previousMembers,
      },
    };
  },

  /**
   * Restores the exact pre-merge stack state captured by `createOrMergeStack`.
   * Strict foreign-key transaction order:
   *   1. Re-insert / restore prior `asset_stacks` rows with their original `id`.
   *   2. Restore `image_assets.stackId` and `stackOrder` for every affected member.
   *   3. Delete newly created `createdStackId` (if any) once no assets reference it.
   */
  async restoreMergeRollbackSnapshot(
    db: SQLiteDatabase,
    snapshot: AssetStackMergeRollbackSnapshot,
  ): Promise<void> {
    const now = createTimestamp();
    const priorStackIdSet = new Set(snapshot.previousStacks.map((s) => s.id));

    await withScopedTransaction(db, async (tx) => {
      // Step 1: Restore absorbed/modified previous stacks FIRST so foreign keys on image_assets.stackId are valid.
      for (const stack of snapshot.previousStacks) {
        await tx.runAsync(
          `INSERT OR REPLACE INTO asset_stacks (id, ipId, title, coverAssetId, createdAt, updatedAt)
           VALUES (?, ?, ?, ?, ?, ?)`,
          stack.id,
          stack.ipId,
          stack.title ?? null,
          stack.coverAssetId ?? null,
          stack.createdAt || now,
          stack.updatedAt || now,
        );
      }

      // Step 2: Restore each affected asset's exact prior stackId and stackOrder.
      for (const member of snapshot.previousMembers) {
        await tx.runAsync(
          `UPDATE image_assets
           SET stackId = ?, stackOrder = ?, updatedAt = ?
           WHERE id = ?`,
          member.stackId,
          member.stackOrder,
          now,
          member.assetId,
        );
      }

      // Step 3: Remove the newly created stack row AFTER all assets are detached from it.
      if (snapshot.createdStackId != null && !priorStackIdSet.has(snapshot.createdStackId)) {
        await tx.runAsync('DELETE FROM asset_stacks WHERE id = ?', snapshot.createdStackId);
      }
    });

    bumpDataEpoch('media', getRegisteredDatabaseSpace(db));
  },

  async setCoverAsset(db: SQLiteDatabase, stackId: number, coverAssetId: number): Promise<void> {
    const member = await db.getFirstAsync<{ id: number }>(
      'SELECT id FROM image_assets WHERE id = ? AND stackId = ? AND deletedAt IS NULL',
      coverAssetId,
      stackId,
    );
    if (!member) {
      throw new Error('所选封面不属于该版本叠栈。');
    }
    const now = createTimestamp();
    await withScopedTransaction(db, async (tx) => {
      await tx.runAsync(
        'UPDATE asset_stacks SET coverAssetId = ?, updatedAt = ? WHERE id = ?',
        coverAssetId,
        now,
        stackId,
      );
    });
    bumpDataEpoch('media', getRegisteredDatabaseSpace(db));
  },

  async renameStack(db: SQLiteDatabase, stackId: number, title: string | null): Promise<void> {
    const normalized = normalizeOptionalText(title) ?? null;
    const now = createTimestamp();
    await withScopedTransaction(db, async (tx) => {
      await tx.runAsync(
        'UPDATE asset_stacks SET title = ?, updatedAt = ? WHERE id = ?',
        normalized,
        now,
        stackId,
      );
    });
    bumpDataEpoch('media', getRegisteredDatabaseSpace(db));
  },

  async reorderMembers(
    db: SQLiteDatabase,
    stackId: number,
    orderedAssetIds: readonly number[],
  ): Promise<void> {
    const uniqueIds = normalizePositiveIds(orderedAssetIds);
    if (uniqueIds.length === 0) {
      return;
    }
    const now = createTimestamp();
    await withScopedTransaction(db, async (tx) => {
      for (let index = 0; index < uniqueIds.length; index += 1) {
        await tx.runAsync(
          'UPDATE image_assets SET stackOrder = ?, updatedAt = ? WHERE id = ? AND stackId = ?',
          index,
          now,
          uniqueIds[index],
          stackId,
        );
      }
      await tx.runAsync('UPDATE asset_stacks SET updatedAt = ? WHERE id = ?', now, stackId);
    });
    bumpDataEpoch('media', getRegisteredDatabaseSpace(db));
  },

  async removeAssetFromStack(db: SQLiteDatabase, assetId: number): Promise<{ dissolved: boolean }> {
    const row = await db.getFirstAsync<{ stackId: number | null }>(
      'SELECT stackId FROM image_assets WHERE id = ?',
      assetId,
    );
    if (!row?.stackId) {
      return { dissolved: false };
    }
    const stackId = row.stackId;
    const now = createTimestamp();
    let dissolved = false;

    await withScopedTransaction(db, async (tx) => {
      await tx.runAsync(
        'UPDATE image_assets SET stackId = NULL, stackOrder = 0, updatedAt = ? WHERE id = ?',
        now,
        assetId,
      );
      await reconcileStacksInTransaction(tx, [stackId], { pruneUnderTwo: true });
      const remaining = await tx.getFirstAsync<{ id: number }>(
        'SELECT id FROM asset_stacks WHERE id = ?',
        stackId,
      );
      dissolved = !remaining;
    });

    bumpDataEpoch('media', getRegisteredDatabaseSpace(db));
    return { dissolved };
  },

  async dissolveStacks(db: SQLiteDatabase, stackIds: readonly number[]): Promise<number> {
    const uniqueIds = normalizePositiveIds(stackIds);
    if (uniqueIds.length === 0) {
      return 0;
    }
    const now = createTimestamp();
    const placeholders = buildPlaceholders(uniqueIds.length);
    let dissolvedCount = 0;

    await withScopedTransaction(db, async (tx) => {
      await tx.runAsync(
        `UPDATE image_assets
         SET stackId = NULL, stackOrder = 0, updatedAt = ?
         WHERE stackId IN (${placeholders})`,
        now,
        ...uniqueIds,
      );
      const result = await tx.runAsync(
        `DELETE FROM asset_stacks WHERE id IN (${placeholders})`,
        ...uniqueIds,
      );
      dissolvedCount = result.changes;
    });

    if (dissolvedCount > 0) {
      bumpDataEpoch('media', getRegisteredDatabaseSpace(db));
    }
    return dissolvedCount;
  },

  async dissolveStack(db: SQLiteDatabase, stackId: number): Promise<boolean> {
    const count = await this.dissolveStacks(db, [stackId]);
    return count > 0;
  },

  /**
   * Detaches assets from any source stack (used when moving assets across IPs)
   * and reconciles the old stacks inside a transaction.
   */
  async detachAssetsFromStacks(db: SQLiteDatabase, assetIds: readonly number[]): Promise<void> {
    const uniqueIds = normalizePositiveIds(assetIds);
    if (uniqueIds.length === 0) {
      return;
    }
    const placeholders = buildPlaceholders(uniqueIds.length);
    const affectedRows = await db.getAllAsync<{ stackId: number | null }>(
      `SELECT DISTINCT stackId FROM image_assets WHERE id IN (${placeholders}) AND stackId IS NOT NULL`,
      ...uniqueIds,
    );
    const stackIds = normalizePositiveIds(
      affectedRows
        .map((r) => r.stackId)
        .filter((id): id is number => id != null),
    );
    if (stackIds.length === 0) {
      return;
    }

    const now = createTimestamp();
    await withScopedTransaction(db, async (tx) => {
      await tx.runAsync(
        `UPDATE image_assets
         SET stackId = NULL, stackOrder = 0, updatedAt = ?
         WHERE id IN (${placeholders})`,
        now,
        ...uniqueIds,
      );
      await reconcileStacksInTransaction(tx, stackIds, { pruneUnderTwo: true });
    });
    bumpDataEpoch('media', getRegisteredDatabaseSpace(db));
  },

  /**
   * Rebuilds asset stacks inside a target space during IP space migration (`normal <-> personal`).
   */
  async cloneStacksForMigratedIp(
    db: SQLiteDatabase,
    targetIpId: number,
    sourceStacks: readonly AssetStackRecord[],
    sourceAssets: ReadonlyArray<{
      id: number;
      stackId?: number | null;
      stackOrder?: number;
      deletedAt?: string | null;
    }>,
    assetIdMap: ReadonlyMap<number, number>,
  ): Promise<void> {
    if (sourceStacks.length === 0) {
      return;
    }
    const now = createTimestamp();
    await withScopedTransaction(db, async (tx) => {
      for (const stack of sourceStacks) {
        const mappedMembers = sourceAssets
          .filter((asset) => asset.stackId === stack.id)
          .map((asset) => ({
            sourceId: asset.id,
            targetId: assetIdMap.get(asset.id),
            stackOrder: asset.stackOrder ?? 0,
            isLive: asset.deletedAt == null,
          }))
          .filter(
            (
              entry,
            ): entry is {
              sourceId: number;
              targetId: number;
              stackOrder: number;
              isLive: boolean;
            } => entry.targetId != null,
          )
          .sort((a, b) => a.stackOrder - b.stackOrder || a.targetId - b.targetId);

        if (mappedMembers.length < 2) {
          continue;
        }

        const liveMappedMembers = mappedMembers.filter((m) => m.isLive);
        const mappedCover =
          stack.coverAssetId != null ? (assetIdMap.get(stack.coverAssetId) ?? null) : null;
        const resolvedCover =
          mappedCover != null && liveMappedMembers.some((m) => m.targetId === mappedCover)
            ? mappedCover
            : liveMappedMembers.length > 0
              ? liveMappedMembers[liveMappedMembers.length - 1].targetId
              : null;

        const insertResult = await tx.runAsync(
          `INSERT INTO asset_stacks (ipId, title, coverAssetId, createdAt, updatedAt)
           VALUES (?, ?, ?, ?, ?)`,
          targetIpId,
          stack.title ?? null,
          resolvedCover,
          stack.createdAt || now,
          stack.updatedAt || now,
        );
        const targetStackId = Number(insertResult.lastInsertRowId);

        for (let index = 0; index < mappedMembers.length; index += 1) {
          await tx.runAsync(
            'UPDATE image_assets SET stackId = ?, stackOrder = ? WHERE id = ?',
            targetStackId,
            index,
            mappedMembers[index].targetId,
          );
        }
      }
    });
  },
};

export default assetStackRepository;
