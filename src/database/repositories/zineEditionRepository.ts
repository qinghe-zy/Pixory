import type { SQLiteDatabase } from 'expo-sqlite';

import type {
  CreateZineEditionInput,
  UpdateZineEditionInput,
  ZineEditionRecord,
  ZineEditionScopeType,
} from '../types';
import { createTimestamp, normalizeOptionalText } from '../utils';

/** Maximum curated saved editions per IP (or for the Global archive scope). */
export const MAX_SAVED_ZINE_EDITIONS_PER_SCOPE = 100;

const verifiedPageEditsColumnDbs = new WeakSet<SQLiteDatabase>();
const pendingPageEditsColumnChecks = new WeakMap<SQLiteDatabase, Promise<void>>();

export function invalidateZineEditionSchemaCache(db: SQLiteDatabase): void {
  verifiedPageEditsColumnDbs.delete(db);
  pendingPageEditsColumnChecks.delete(db);
}

/**
 * Defense-in-depth per-handle self-heal: guarantees `zine_editions.pageEditsJson` exists
 * even on pre-V86/restored databases before running any SELECT/INSERT/UPDATE referencing it.
 */
async function ensurePageEditsColumn(db: SQLiteDatabase): Promise<void> {
  if (verifiedPageEditsColumnDbs.has(db)) {
    return;
  }
  const existingPromise = pendingPageEditsColumnChecks.get(db);
  if (existingPromise) {
    return existingPromise;
  }
  const checkPromise = (async () => {
    const cols = await db.getAllAsync<{ name: string }>('PRAGMA table_info(zine_editions)');
    if (cols.length === 0) {
      return;
    }
    if (!cols.some((c) => c.name === 'pageEditsJson')) {
      try {
        await db.execAsync('ALTER TABLE zine_editions ADD COLUMN pageEditsJson TEXT;');
      } catch (e: unknown) {
        const msg = String((e as { message?: unknown })?.message || '').toLowerCase();
        if (!msg.includes('duplicate column')) {
          throw e;
        }
      }
    }
    verifiedPageEditsColumnDbs.add(db);
  })().finally(() => {
    pendingPageEditsColumnChecks.delete(db);
  });
  pendingPageEditsColumnChecks.set(db, checkPromise);
  return checkPromise;
}

interface ZineEditionRow {
  id: number;
  scopeType: ZineEditionScopeType;
  ipId: number | null;
  title: string;
  dedication: string | null;
  coverAssetId: number | null;
  assetIdsJson: string;
  craftConfigJson: string | null;
  paperSelection: string;
  layoutSeed: number;
  pageEditsJson?: string | null;
  createdAt: string;
  updatedAt: string;
}

export function sanitizeEditionAssetIds(raw: readonly number[]): number[] {
  const seen = new Set<number>();
  const out: number[] = [];
  for (const id of raw) {
    const num = Math.trunc(Number(id));
    if (Number.isFinite(num) && num > 0 && !seen.has(num)) {
      seen.add(num);
      out.push(num);
    }
  }
  return out;
}

export function parseEditionAssetIdsJson(json: string | null | undefined): number[] {
  if (!json) return [];
  try {
    const parsed: unknown = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return sanitizeEditionAssetIds(parsed as number[]);
  } catch {
    return [];
  }
}

/**
 * Reconciles a saved edition's frozen asset IDs against currently live (non-deleted) assets.
 * Preserves saved curation order while cleanly reporting missing/deleted items & empty editions.
 */
export function reconcileEditionAssetIds(
  savedAssetIds: readonly number[],
  liveAssetIdSet: ReadonlySet<number>,
): { liveIds: number[]; removedCount: number; isEmpty: boolean } {
  const liveIds: number[] = [];
  let removedCount = 0;
  for (const id of savedAssetIds) {
    if (liveAssetIdSet.has(id)) {
      liveIds.push(id);
    } else {
      removedCount += 1;
    }
  }
  return {
    liveIds,
    removedCount,
    isEmpty: liveIds.length === 0,
  };
}

function remapPageEditsJson(
  rawJson: string | null | undefined,
  assetIdMap: ReadonlyMap<number, number>,
): string | null {
  if (!rawJson) return null;
  try {
    const parsed = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return null;
    const remapped: Array<Record<string, unknown>> = [];
    for (const entry of parsed as Array<Record<string, unknown>>) {
      if (!entry || typeof entry !== 'object') continue;
      if (Array.isArray(entry.imageIds)) {
        const nextIds = entry.imageIds
          .map((oldId) => assetIdMap.get(Number(oldId)))
          .filter((id): id is number => id != null);
        // Drop entries whose original assets all disappeared so stale overrides never bleed onto unrelated pages.
        if (entry.imageIds.length > 0 && nextIds.length === 0) {
          continue;
        }
        remapped.push({ ...entry, imageIds: nextIds });
      } else {
        remapped.push(entry);
      }
    }
    return JSON.stringify(remapped);
  } catch {
    return null;
  }
}

function mapRow(row: ZineEditionRow): ZineEditionRecord {
  return {
    id: row.id,
    scopeType: row.scopeType === 'global' ? 'global' : 'ip',
    ipId: row.ipId ?? null,
    title: row.title,
    dedication: row.dedication ?? null,
    coverAssetId: row.coverAssetId ?? null,
    assetIds: parseEditionAssetIdsJson(row.assetIdsJson),
    craftConfigJson: row.craftConfigJson ?? null,
    paperSelection: row.paperSelection || 'chromatic',
    layoutSeed: Number.isFinite(row.layoutSeed) ? Math.trunc(row.layoutSeed) : 0,
    pageEditsJson: row.pageEditsJson ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export const zineEditionRepository = {
  async listAll(db: SQLiteDatabase): Promise<ZineEditionRecord[]> {
    await ensurePageEditsColumn(db);
    const rows = await db.getAllAsync<ZineEditionRow>(
      `SELECT id, scopeType, ipId, title, dedication, coverAssetId, assetIdsJson,
              craftConfigJson, paperSelection, layoutSeed, pageEditsJson, createdAt, updatedAt
         FROM zine_editions
        ORDER BY updatedAt DESC, id DESC`,
    );
    return rows.map(mapRow);
  },

  async listByScope(
    db: SQLiteDatabase,
    scopeType: ZineEditionScopeType,
    ipId?: number | null,
  ): Promise<ZineEditionRecord[]> {
    await ensurePageEditsColumn(db);
    const rows =
      scopeType === 'ip' && ipId != null
        ? await db.getAllAsync<ZineEditionRow>(
            `SELECT id, scopeType, ipId, title, dedication, coverAssetId, assetIdsJson,
                    craftConfigJson, paperSelection, layoutSeed, pageEditsJson, createdAt, updatedAt
               FROM zine_editions
              WHERE scopeType = 'ip' AND ipId = ?
              ORDER BY updatedAt DESC, id DESC`,
            ipId,
          )
        : await db.getAllAsync<ZineEditionRow>(
            `SELECT id, scopeType, ipId, title, dedication, coverAssetId, assetIdsJson,
                    craftConfigJson, paperSelection, layoutSeed, pageEditsJson, createdAt, updatedAt
               FROM zine_editions
              WHERE scopeType = 'global'
              ORDER BY updatedAt DESC, id DESC`,
          );
    return rows.map(mapRow);
  },

  async countByScope(
    db: SQLiteDatabase,
    scopeType: ZineEditionScopeType,
    ipId?: number | null,
  ): Promise<number> {
    const row =
      scopeType === 'ip' && ipId != null
        ? await db.getFirstAsync<{ total: number }>(
            `SELECT COUNT(*) AS total FROM zine_editions WHERE scopeType = 'ip' AND ipId = ?`,
            ipId,
          )
        : await db.getFirstAsync<{ total: number }>(
            `SELECT COUNT(*) AS total FROM zine_editions WHERE scopeType = 'global'`,
          );
    return Number(row?.total ?? 0);
  },

  async findById(db: SQLiteDatabase, id: number): Promise<ZineEditionRecord | null> {
    await ensurePageEditsColumn(db);
    const row = await db.getFirstAsync<ZineEditionRow>(
      `SELECT id, scopeType, ipId, title, dedication, coverAssetId, assetIdsJson,
              craftConfigJson, paperSelection, layoutSeed, pageEditsJson, createdAt, updatedAt
         FROM zine_editions
        WHERE id = ?`,
      id,
    );
    return row ? mapRow(row) : null;
  },

  async create(
    db: SQLiteDatabase,
    input: CreateZineEditionInput,
    options?: { skipCapCheck?: boolean },
  ): Promise<ZineEditionRecord> {
    await ensurePageEditsColumn(db);
    const scopeType: ZineEditionScopeType = input.scopeType === 'global' ? 'global' : 'ip';
    const ipId = scopeType === 'ip' ? (input.ipId ?? null) : null;
    if (scopeType === 'ip' && ipId == null) {
      throw new Error('创建 IP 典藏画册版本需要指定 IP。');
    }

    const doInsert = async (execDb: SQLiteDatabase): Promise<number> => {
      if (!options?.skipCapCheck) {
        const existingCount = await this.countByScope(execDb, scopeType, ipId);
        if (existingCount >= MAX_SAVED_ZINE_EDITIONS_PER_SCOPE) {
          throw new Error(
            `每个画册最多可珍藏 ${MAX_SAVED_ZINE_EDITIONS_PER_SCOPE} 个版本，请先在管理态删除旧版本。`,
          );
        }
      }

      const title = input.title.trim().slice(0, 60) || '未命名典藏版';
      const dedication = normalizeOptionalText(input.dedication)?.slice(0, 120) ?? null;
      const assetIds = sanitizeEditionAssetIds(input.assetIds);
      const coverAssetId = input.coverAssetId != null ? Math.trunc(input.coverAssetId) : null;
      const paperSelection = (input.paperSelection || 'chromatic').trim() || 'chromatic';
      const layoutSeed = Number.isFinite(input.layoutSeed) ? Math.trunc(input.layoutSeed ?? 0) : 0;
      const pageEditsJson = input.pageEditsJson ?? null;
      const timestamp = createTimestamp();

      const res = await execDb.runAsync(
        `INSERT INTO zine_editions (
           scopeType, ipId, title, dedication, coverAssetId, assetIdsJson,
           craftConfigJson, paperSelection, layoutSeed, pageEditsJson, createdAt, updatedAt
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        scopeType,
        ipId,
        title,
        dedication,
        coverAssetId,
        JSON.stringify(assetIds),
        input.craftConfigJson ?? null,
        paperSelection,
        layoutSeed,
        pageEditsJson,
        timestamp,
        timestamp,
      );
      return Number(res.lastInsertRowId);
    };

    const insertedId =
      typeof db.withTransactionAsync === 'function'
        ? await (async () => {
            let rowId = 0;
            await db.withTransactionAsync(async () => {
              rowId = await doInsert(db);
            });
            return rowId;
          })()
        : await doInsert(db);

    const created = await this.findById(db, insertedId);
    if (!created) {
      throw new Error('保存画册版本失败。');
    }
    return created;
  },

  async update(
    db: SQLiteDatabase,
    id: number,
    input: UpdateZineEditionInput,
  ): Promise<ZineEditionRecord | null> {
    await ensurePageEditsColumn(db);
    const existing = await this.findById(db, id);
    if (!existing) return null;

    const nextTitle =
      input.title !== undefined ? input.title.trim().slice(0, 60) || existing.title : existing.title;
    const nextDedication =
      input.dedication !== undefined
        ? normalizeOptionalText(input.dedication)?.slice(0, 120) ?? null
        : existing.dedication;
    const nextCoverId =
      input.coverAssetId !== undefined ? input.coverAssetId : existing.coverAssetId;
    const nextAssetIds =
      input.assetIds !== undefined ? sanitizeEditionAssetIds(input.assetIds) : existing.assetIds;
    const nextCraftJson =
      input.craftConfigJson !== undefined ? input.craftConfigJson : existing.craftConfigJson;
    const nextPaper =
      input.paperSelection !== undefined
        ? (input.paperSelection || 'chromatic').trim()
        : existing.paperSelection;
    const nextSeed =
      input.layoutSeed !== undefined ? Math.trunc(input.layoutSeed) : existing.layoutSeed;
    const nextPageEditsJson =
      input.pageEditsJson !== undefined ? input.pageEditsJson : (existing.pageEditsJson ?? null);
    const timestamp = createTimestamp();

    await db.runAsync(
      `UPDATE zine_editions
          SET title = ?,
              dedication = ?,
              coverAssetId = ?,
              assetIdsJson = ?,
              craftConfigJson = ?,
              paperSelection = ?,
              layoutSeed = ?,
              pageEditsJson = ?,
              updatedAt = ?
        WHERE id = ?`,
      nextTitle,
      nextDedication,
      nextCoverId,
      JSON.stringify(nextAssetIds),
      nextCraftJson,
      nextPaper,
      nextSeed,
      nextPageEditsJson,
      timestamp,
      id,
    );

    return this.findById(db, id);
  },

  async deleteById(db: SQLiteDatabase, id: number): Promise<boolean> {
    const res = await db.runAsync('DELETE FROM zine_editions WHERE id = ?', id);
    return (res.changes ?? 0) > 0;
  },

  async cloneEditionsForMigratedIp(
    db: SQLiteDatabase,
    targetIpId: number,
    editions: readonly ZineEditionRecord[],
    assetIdMap: ReadonlyMap<number, number>,
  ): Promise<void> {
    for (const edition of editions) {
      const mappedAssetIds = edition.assetIds
        .map((oldId) => assetIdMap.get(oldId))
        .filter((newId): newId is number => newId != null);
      const mappedCoverId =
        edition.coverAssetId != null ? (assetIdMap.get(edition.coverAssetId) ?? null) : null;
      await this.create(
        db,
        {
          scopeType: 'ip',
          ipId: targetIpId,
          title: edition.title,
          dedication: edition.dedication,
          coverAssetId: mappedCoverId,
          assetIds: mappedAssetIds,
          craftConfigJson: edition.craftConfigJson,
          paperSelection: edition.paperSelection,
          layoutSeed: edition.layoutSeed,
          pageEditsJson: remapPageEditsJson(edition.pageEditsJson, assetIdMap),
        },
        { skipCapCheck: true },
      );
    }
  },
};
