import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';

import { markInterruptedGenerationJobs } from '../ai/generation/aiGenerationRepository';
import { registerDatabaseSpace } from './databaseSpaceRegistry';
import { serializeSqliteDatabase, withLowPrioritySqlite } from './sqliteSerialization';
import { withTolerantMigrationExec } from './tolerantMigrationExec';

import {
  DATABASE_NAME,
  DATABASE_VERSION,
  MEMORY_SCOPE_GOVERNANCE_STATEMENTS,
  MIGRATION_STATEMENTS_V1,
  MIGRATION_STATEMENTS_V2,
  MIGRATION_STATEMENTS_V3,
  MIGRATION_STATEMENTS_V4,
  MIGRATION_STATEMENTS_V5,
  MIGRATION_STATEMENTS_V6,
  MIGRATION_STATEMENTS_V7,
  MIGRATION_STATEMENTS_V8,
  MIGRATION_STATEMENTS_V9,
  MIGRATION_STATEMENTS_V10,
  MIGRATION_STATEMENTS_V11,
  MIGRATION_STATEMENTS_V12,
  MIGRATION_STATEMENTS_V13,
  MIGRATION_STATEMENTS_V14,
  MIGRATION_STATEMENTS_V15,
  MIGRATION_STATEMENTS_V16,
  MIGRATION_STATEMENTS_V17,
  MIGRATION_STATEMENTS_V18,
  MIGRATION_STATEMENTS_V19,
  MIGRATION_STATEMENTS_V20,
  MIGRATION_STATEMENTS_V21,
  MIGRATION_STATEMENTS_V22,
  MIGRATION_STATEMENTS_V23,
  MIGRATION_STATEMENTS_V24,
  MIGRATION_STATEMENTS_V25,
  MIGRATION_STATEMENTS_V26,
  MIGRATION_STATEMENTS_V27,
  MIGRATION_STATEMENTS_V28,
  MIGRATION_STATEMENTS_V29,
  MIGRATION_STATEMENTS_V30,
  MIGRATION_STATEMENTS_V31,
  MIGRATION_STATEMENTS_V32,
  MIGRATION_STATEMENTS_V33,
  MIGRATION_STATEMENTS_V34,
  MIGRATION_STATEMENTS_V35,
  MIGRATION_STATEMENTS_V36,
  MIGRATION_STATEMENTS_V37,
  MIGRATION_STATEMENTS_V38,
  MIGRATION_STATEMENTS_V39,
  MIGRATION_STATEMENTS_V40,
  MIGRATION_STATEMENTS_V41,
  MIGRATION_STATEMENTS_V42,
  MIGRATION_STATEMENTS_V43,
  MIGRATION_STATEMENTS_V44,
  MIGRATION_STATEMENTS_V45,
  MIGRATION_STATEMENTS_V46,
  MIGRATION_STATEMENTS_V47,
  MIGRATION_STATEMENTS_V47_ADD_LINEAGE_COLUMN,
  MIGRATION_STATEMENTS_V48,
  MIGRATION_STATEMENTS_V49,
  MIGRATION_STATEMENTS_V50,
  MIGRATION_STATEMENTS_V51,
  MIGRATION_STATEMENTS_V52,
  MIGRATION_STATEMENTS_V53,
  MIGRATION_STATEMENTS_V54,
  MIGRATION_STATEMENTS_V55,
  MIGRATION_STATEMENTS_V56,
  MIGRATION_STATEMENTS_V57,
  MIGRATION_STATEMENTS_V58,
  MIGRATION_STATEMENTS_V59,
  MIGRATION_STATEMENTS_V60,
  MIGRATION_STATEMENTS_V61,
  MIGRATION_STATEMENTS_V62,
  MIGRATION_STATEMENTS_V63,
  MIGRATION_STATEMENTS_V64,
  MIGRATION_STATEMENTS_V65,
  MIGRATION_STATEMENTS_V66,
  MIGRATION_STATEMENTS_V67,
  MIGRATION_STATEMENTS_V68,
  MIGRATION_STATEMENTS_V69,
  MIGRATION_STATEMENTS_V69_COMPANION_MEM_REBUILD,
  MIGRATION_STATEMENTS_V70,
  MIGRATION_STATEMENTS_V71,
  MIGRATION_STATEMENTS_V72,
  MIGRATION_STATEMENTS_V73,
  MIGRATION_STATEMENTS_V74,
  MIGRATION_STATEMENTS_V75,
  MIGRATION_STATEMENTS_V76,
  MIGRATION_STATEMENTS_V77,
  MIGRATION_STATEMENTS_V78,
  MIGRATION_STATEMENTS_V79,
  MIGRATION_STATEMENTS_V80,
  MIGRATION_STATEMENTS_V81,
  MIGRATION_STATEMENTS_V82,
  MIGRATION_STATEMENTS_V83,
  MIGRATION_STATEMENTS_V84,
  MIGRATION_STATEMENTS_V85,
  MIGRATION_STATEMENTS_V86,
  PERSONAL_DATABASE_NAME,
} from './schema';
export { rebuildAiMemoryFtsIndex } from './aiMemoryFts';

export type PixorySpace = 'normal' | 'personal';

const databasePromises: Partial<Record<PixorySpace, Promise<SQLiteDatabase>>> = {};
const initializationPromises: Partial<Record<PixorySpace, Promise<SQLiteDatabase>>> = {};
const MEMORY_SCOPE_GOVERNANCE_SETTING_KEY = 'ai_memory_scope_governance_applied';
const SCHEMA_VERIFIED_VERSION_SETTING_KEY = 'schema_verified_version';
export const SCHEMA_VERIFIED_FINGERPRINT = `${DATABASE_VERSION}:v86-zine-edits-20261227`;

export async function clearSchemaVerifiedSentinel(db: SQLiteDatabase): Promise<void> {
  try {
    await db.runAsync('DELETE FROM app_settings WHERE key = ?', SCHEMA_VERIFIED_VERSION_SETTING_KEY);
  } catch {
    // Ignore when app_settings table does not exist yet
  }
}
const MEDIA_PERFORMANCE_INDEX_STATEMENTS = `
  CREATE INDEX IF NOT EXISTS idx_image_assets_ip_media_live_created
    ON image_assets(ipId, mediaType, deletedAt, createdAt DESC, id DESC);
  CREATE INDEX IF NOT EXISTS idx_image_assets_ip_live_updated
    ON image_assets(ipId, deletedAt, updatedAt DESC, id DESC);
  CREATE INDEX IF NOT EXISTS idx_image_assets_media_live_viewed
    ON image_assets(mediaType, deletedAt, lastViewedAt DESC, id DESC);
  CREATE INDEX IF NOT EXISTS idx_image_groups_group_asset
    ON image_groups(groupId, imageAssetId);
  CREATE INDEX IF NOT EXISTS idx_ai_messages_thread_created_id
    ON ai_messages(threadId, createdAt DESC, id DESC);
  CREATE INDEX IF NOT EXISTS idx_ai_message_versions_thread
    ON ai_message_versions(threadId, originalMessageId);
`;

function getDatabaseNameForSpace(space: PixorySpace): string {
  return space === 'personal' ? PERSONAL_DATABASE_NAME : DATABASE_NAME;
}

async function openPixoryDatabase(space: PixorySpace = 'normal'): Promise<SQLiteDatabase> {
  if (!databasePromises[space]) {
    databasePromises[space] = openDatabaseAsync(getDatabaseNameForSpace(space))
      .then((database) => {
        const serialized = serializeSqliteDatabase(database, { enablePreparedStatementCache: true });
        registerDatabaseSpace(serialized, space);
        return serialized;
      })
      .catch((error) => {
        databasePromises[space] = undefined;
        throw error;
      });
  }

  return databasePromises[space];
}

async function configureDatabase(db: SQLiteDatabase, space: PixorySpace = 'normal'): Promise<void> {
  // Keep native page cache and mmap budgets bounded per space so dual-space sessions stay
  // well below Android LMKD RSS kill thresholds while preserving hot index cache hit rates.
  const cacheSizeKb = space === 'personal' ? -8000 : -12000;
  const mmapSizeBytes = space === 'personal' ? 33554432 : 67108864;
  await db.execAsync(
    `PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 10000; PRAGMA cache_size = ${cacheSizeKb}; PRAGMA temp_store = MEMORY; PRAGMA mmap_size = ${mmapSizeBytes};`
  );
}

async function ensureImportTemplatesSchema(db: SQLiteDatabase): Promise<void> {
  const table = await db.getFirstAsync<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'import_templates'"
  );

  if (!table) {
    await db.execAsync(MIGRATION_STATEMENTS_V9);
  }
}

async function hasTable(db: SQLiteDatabase, tableName: string): Promise<boolean> {
  const table = await db.getFirstAsync<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
    tableName
  );
  return Boolean(table);
}

async function hasColumn(db: SQLiteDatabase, tableName: string, columnName: string): Promise<boolean> {
  const columns = await db.getAllAsync<{ name: string }>(`PRAGMA table_info(${tableName})`);
  return columns.some((column) => column.name === columnName);
}

async function ensureAiBranchSchema(db: SQLiteDatabase): Promise<void> {
  if (await hasTable(db, 'ai_threads')) {
    if (!(await hasColumn(db, 'ai_threads', 'currentBranchRootMessageId'))) {
      await db.execAsync('ALTER TABLE ai_threads ADD COLUMN currentBranchRootMessageId TEXT;');
    }
    if (!(await hasColumn(db, 'ai_threads', 'currentBranchVersionIndex'))) {
      await db.execAsync('ALTER TABLE ai_threads ADD COLUMN currentBranchVersionIndex INTEGER;');
    }
    if (!(await hasColumn(db, 'ai_threads', 'webSearchEnabled'))) {
      await db.execAsync('ALTER TABLE ai_threads ADD COLUMN webSearchEnabled INTEGER NOT NULL DEFAULT 1;');
    }
  }

  if (!(await hasTable(db, 'ai_branch_route_metadata'))) {
    await db.execAsync(MIGRATION_STATEMENTS_V35);
  }

  if (await hasTable(db, 'ai_messages') && (await hasTable(db, 'ai_message_versions'))) {
    await db.execAsync(`
      UPDATE ai_messages
      SET createdAt = (
        SELECT v.messageCreatedAt
        FROM ai_message_versions v
        WHERE v.originalMessageId = ai_messages.id
          AND v.versionIndex = 1
      )
      WHERE id IN (
        SELECT v.originalMessageId
        FROM ai_message_versions v
        WHERE v.versionIndex = 1
          AND v.messageCreatedAt IS NOT NULL
      )
      AND createdAt != (
        SELECT v.messageCreatedAt
        FROM ai_message_versions v
        WHERE v.originalMessageId = ai_messages.id
          AND v.versionIndex = 1
      );
    `);
  }
}

async function ensureAiMemoryLineageSchema(db: SQLiteDatabase): Promise<void> {
  if (!(await hasTable(db, 'ai_threads'))) {
    return;
  }
  if (!(await hasColumn(db, 'ai_threads', 'lineageVersion'))) {
    await db.execAsync(MIGRATION_STATEMENTS_V47_ADD_LINEAGE_COLUMN);
  }
}

async function ensureAiContinuityImportConsentSchema(db: SQLiteDatabase): Promise<void> {
  if (!(await hasTable(db, 'ai_continuity_import_sessions'))) {
    return;
  }
  // 新装用户走 V1 基线建表且跳过 `>=25 && <44` 的 V44 增量，必须在此兜底补齐，否则摘要段落写入会报 no such column。
  if (
    (await hasTable(db, 'ai_thread_summary_segments')) &&
    !(await hasColumn(db, 'ai_thread_summary_segments', 'continuityImportSessionId'))
  ) {
    await db.execAsync(
      'ALTER TABLE ai_thread_summary_segments ADD COLUMN continuityImportSessionId TEXT REFERENCES ai_continuity_import_sessions(id) ON DELETE SET NULL;'
    );
  }
  if (await hasColumn(db, 'ai_thread_summary_segments', 'continuityImportSessionId')) {
    await db.execAsync(
      'CREATE INDEX IF NOT EXISTS idx_ai_summary_segments_continuity_import_session ON ai_thread_summary_segments(continuityImportSessionId, createdAt);'
    );
  }
  if (!(await hasColumn(db, 'ai_continuity_import_sessions', 'remoteModelConsent'))) {
    await db.execAsync(
      'ALTER TABLE ai_continuity_import_sessions ADD COLUMN remoteModelConsent INTEGER NOT NULL DEFAULT 0;'
    );
  }
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY NOT NULL,
      appliedAt TEXT NOT NULL
    );
  `);
}

async function ensureAiPerformanceIndexes(db: SQLiteDatabase): Promise<void> {
  if (!(await hasTable(db, 'ai_threads'))) {
    return;
  }

  await db.execAsync(`
    CREATE INDEX IF NOT EXISTS idx_ai_threads_role_card_activity
      ON ai_threads(space, archivedAt, roleCardId, updatedAt);
    CREATE INDEX IF NOT EXISTS idx_ai_documents_owner_updated_id
      ON ai_documents(space, ownerType, ownerId, updatedAt DESC, id DESC);
  `);
}

async function ensureMediaPerformanceIndexes(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(MEDIA_PERFORMANCE_INDEX_STATEMENTS);
  if ((await hasTable(db, 'image_assets')) && (await hasTable(db, 'ips'))) {
    await db.execAsync(MIGRATION_STATEMENTS_V85);
  }
}

async function ensureMediaColorSchema(db: SQLiteDatabase): Promise<void> {
  if (!(await hasTable(db, 'image_assets'))) {
    return;
  }
  const colorColumns: Array<[string, string]> = [
    ['dominantHex', 'TEXT'],
    ['dominantHue', 'REAL'],
    ['dominantL', 'REAL'],
    ['dominantS', 'REAL'],
    ['dominantOkHue', 'REAL'],
    ['paletteVec', 'TEXT'],
    ['paletteJson', 'TEXT'],
    ['visualPHash', 'TEXT'],
    ['visualPHashFlip', 'TEXT'],
    ['visualCldL', 'TEXT'],
    ['visualCldAb', 'TEXT'],
    ['visualMiniEhd', 'TEXT'],
    ['visualFeaturesVersion', 'INTEGER'],
  ];
  for (const [colName, colType] of colorColumns) {
    if (!(await hasColumn(db, 'image_assets', colName))) {
      await db.execAsync(`ALTER TABLE image_assets ADD COLUMN ${colName} ${colType};`);
    }
  }
  await db.execAsync(`
    CREATE INDEX IF NOT EXISTS idx_image_assets_dominant_hue ON image_assets(dominantHue);
    CREATE INDEX IF NOT EXISTS idx_image_assets_visual_features_version ON image_assets(visualFeaturesVersion);
    CREATE TABLE IF NOT EXISTS image_palettes (
      imageAssetId INTEGER NOT NULL,
      slot INTEGER NOT NULL,
      hueBucket TEXT NOT NULL,
      l REAL NOT NULL,
      s REAL NOT NULL,
      weight REAL NOT NULL,
      PRIMARY KEY (imageAssetId, slot),
      FOREIGN KEY (imageAssetId) REFERENCES image_assets(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_image_palettes_bucket_weight
      ON image_palettes(hueBucket, weight DESC, imageAssetId);
  `);
}

async function ensureAssetStackSchema(db: SQLiteDatabase): Promise<void> {
  if (!(await hasTable(db, 'image_assets'))) {
    return;
  }
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS asset_stacks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ipId INTEGER NOT NULL,
      title TEXT,
      coverAssetId INTEGER,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      FOREIGN KEY (ipId) REFERENCES ips(id) ON DELETE CASCADE,
      FOREIGN KEY (coverAssetId) REFERENCES image_assets(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS idx_asset_stacks_ip
      ON asset_stacks(ipId, updatedAt DESC);
  `);
  if (!(await hasColumn(db, 'image_assets', 'stackId'))) {
    await db.execAsync(
      'ALTER TABLE image_assets ADD COLUMN stackId INTEGER REFERENCES asset_stacks(id) ON DELETE SET NULL;'
    );
  }
  if (!(await hasColumn(db, 'image_assets', 'stackOrder'))) {
    await db.execAsync('ALTER TABLE image_assets ADD COLUMN stackOrder INTEGER NOT NULL DEFAULT 0;');
  }
  await db.execAsync(`
    CREATE INDEX IF NOT EXISTS idx_image_assets_stack
      ON image_assets(stackId, deletedAt, stackOrder ASC, id ASC);
  `);
}

async function ensureZineEditionsSchema(db: SQLiteDatabase): Promise<void> {
  if (!(await hasTable(db, 'ips'))) {
    return;
  }
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS zine_editions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scopeType TEXT NOT NULL CHECK (scopeType IN ('ip', 'global')),
      ipId INTEGER REFERENCES ips(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      dedication TEXT,
      coverAssetId INTEGER REFERENCES image_assets(id) ON DELETE SET NULL,
      assetIdsJson TEXT NOT NULL DEFAULT '[]',
      craftConfigJson TEXT,
      paperSelection TEXT NOT NULL DEFAULT 'chromatic',
      layoutSeed INTEGER NOT NULL DEFAULT 0,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_zine_editions_scope
      ON zine_editions(scopeType, ipId, updatedAt DESC);
  `);
  if (!(await hasColumn(db, 'zine_editions', 'pageEditsJson'))) {
    await db.execAsync('ALTER TABLE zine_editions ADD COLUMN pageEditsJson TEXT;');
  }
}

async function ensureVideoLabSchema(db: SQLiteDatabase): Promise<void> {
  if (!(await hasTable(db, 'image_assets'))) {
    return;
  }
  if (!(await hasColumn(db, 'image_assets', 'sourceVideoAssetId'))) {
    await db.execAsync(
      'ALTER TABLE image_assets ADD COLUMN sourceVideoAssetId INTEGER REFERENCES image_assets(id) ON DELETE SET NULL;',
    );
  }
  if (!(await hasColumn(db, 'image_assets', 'sourceVideoTimestampMs'))) {
    await db.execAsync(
      'ALTER TABLE image_assets ADD COLUMN sourceVideoTimestampMs INTEGER;',
    );
  }
  if (!(await hasColumn(db, 'image_assets', 'videoBarcodeJson'))) {
    await db.execAsync(
      'ALTER TABLE image_assets ADD COLUMN videoBarcodeJson TEXT;',
    );
  }
  await db.execAsync(`
    CREATE INDEX IF NOT EXISTS idx_image_assets_source_video
      ON image_assets(sourceVideoAssetId)
      WHERE sourceVideoAssetId IS NOT NULL;
  `);
}

/**
 * memory_episodes / memory_relational_states / memory_profiles were added to
 * MIGRATION_STATEMENTS_V47 after some devices had already applied that
 * migration version.  Create the tables if absent and add the scopeType column
 * if it is missing so that export / package queries don't crash.
 */
async function ensureMemoryAggregateSchema(db: SQLiteDatabase): Promise<void> {
  // memory_episodes
  if (!(await hasTable(db, 'memory_episodes'))) {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS memory_episodes (
        id TEXT PRIMARY KEY NOT NULL,
        space TEXT NOT NULL CHECK (space IN ('normal', 'personal')),
        scopeType TEXT NOT NULL,
        scopeId TEXT,
        lane TEXT NOT NULL CHECK (lane IN ('confirmed', 'working', 'archive')),
        status TEXT NOT NULL CHECK (status IN ('active', 'closed', 'archived', 'deleted')),
        title TEXT NOT NULL,
        summaryText TEXT NOT NULL,
        startMessageId TEXT,
        endMessageId TEXT,
        validFrom TEXT,
        validTo TEXT,
        sourceClaimIdsJson TEXT NOT NULL DEFAULT '[]',
        sourceMessageIdsJson TEXT NOT NULL DEFAULT '[]',
        branchRootMessageId TEXT,
        branchVersionIndex INTEGER,
        confidenceBand TEXT NOT NULL CHECK (confidenceBand IN ('high', 'medium', 'low')),
        importance INTEGER NOT NULL CHECK (importance BETWEEN 0 AND 100),
        projectionVersion INTEGER NOT NULL,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        archivedAt TEXT,
        deletedAt TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_memory_episodes_scope
        ON memory_episodes(space, scopeType, scopeId, lane, status, updatedAt);
    `);
  } else if (!(await hasColumn(db, 'memory_episodes', 'scopeType'))) {
    await db.execAsync(`ALTER TABLE memory_episodes ADD COLUMN scopeType TEXT NOT NULL DEFAULT 'thread';`);
  }

  // memory_relational_states
  if (!(await hasTable(db, 'memory_relational_states'))) {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS memory_relational_states (
        id TEXT PRIMARY KEY NOT NULL,
        space TEXT NOT NULL CHECK (space IN ('normal', 'personal')),
        scopeType TEXT NOT NULL,
        scopeId TEXT,
        subjectEntityId TEXT NOT NULL,
        metric TEXT NOT NULL CHECK (metric IN ('affinity', 'trust', 'tension', 'familiarity')),
        value REAL NOT NULL CHECK (value BETWEEN -1.0 AND 1.0),
        signalWeight REAL NOT NULL CHECK (signalWeight >= 0),
        decayHalfLifeDays REAL NOT NULL CHECK (decayHalfLifeDays > 0),
        lastEvidenceAt TEXT,
        evidenceIdsJson TEXT NOT NULL DEFAULT '[]',
        projectionVersion INTEGER NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        UNIQUE(space, scopeType, scopeId, subjectEntityId, metric)
      );
    `);
  } else if (!(await hasColumn(db, 'memory_relational_states', 'scopeType'))) {
    await db.execAsync(`ALTER TABLE memory_relational_states ADD COLUMN scopeType TEXT NOT NULL DEFAULT 'thread';`);
  }

  // memory_profiles
  if (!(await hasTable(db, 'memory_profiles'))) {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS memory_profiles (
        id TEXT PRIMARY KEY NOT NULL,
        space TEXT NOT NULL CHECK (space IN ('normal', 'personal')),
        scopeType TEXT NOT NULL,
        scopeId TEXT,
        profileJson TEXT NOT NULL,
        profileText TEXT NOT NULL,
        sourceClaimIdsJson TEXT NOT NULL DEFAULT '[]',
        sourceMessageIdsJson TEXT NOT NULL DEFAULT '[]',
        version INTEGER NOT NULL DEFAULT 1,
        projectionVersion INTEGER NOT NULL,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        UNIQUE(space, scopeType, scopeId)
      );
    `);
  } else if (!(await hasColumn(db, 'memory_profiles', 'scopeType'))) {
    await db.execAsync(`ALTER TABLE memory_profiles ADD COLUMN scopeType TEXT NOT NULL DEFAULT 'thread';`);
  }

  // memory_claim_feedback
  if (!(await hasTable(db, 'memory_claim_feedback'))) {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS memory_claim_feedback (
        claimId TEXT PRIMARY KEY NOT NULL,
        space TEXT NOT NULL CHECK (space IN ('normal', 'personal')),
        injectedCount INTEGER NOT NULL DEFAULT 0,
        usedCount INTEGER NOT NULL DEFAULT 0,
        lastInjectedAt TEXT,
        lastUsedAt TEXT,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        FOREIGN KEY (claimId) REFERENCES memory_claims(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_memory_claim_feedback_space
        ON memory_claim_feedback(space, usedCount, injectedCount);
    `);
  }
}

function isBenignSchemaAlterError(error: unknown): boolean {
  const message = String((error as { message?: unknown })?.message || '').toLowerCase();
  return message.includes('duplicate column name') || message.includes('already exists');
}

async function execSchemaMigrationStatement(db: SQLiteDatabase, sql: string, context: string): Promise<void> {
  try {
    await db.execAsync(sql);
  } catch (error) {
    if (!isBenignSchemaAlterError(error)) {
      console.warn(`[DB] ${context} failed:`, error);
      throw error;
    }
  }
}

async function getTableColumnSet(db: SQLiteDatabase, tableName: string): Promise<Set<string>> {
  const columns = await db.getAllAsync<{ name: string }>(`PRAGMA table_info(${tableName})`);
  return new Set(columns.map((column) => column.name));
}

export async function ensureAiCompanionMemorySchema(db: SQLiteDatabase): Promise<void> {
  // Step A: 新装库保底建表（包含最新 5 种 Tier）
  if (!(await hasTable(db, 'ai_companion_memories'))) {
    await db.execAsync(MIGRATION_STATEMENTS_V68);
  }
  // Step B: 存量旧表增量列安全补全（确保 18 个字段齐全后再查 SELECT）
  const existingMemoryCols = await getTableColumnSet(db, 'ai_companion_memories');
  const memoryCols = [
    { name: 'expires_at', type: 'INTEGER DEFAULT NULL' },
    { name: 'superseded_by', type: 'TEXT DEFAULT NULL' },
    { name: 'deleted_at', type: 'INTEGER DEFAULT NULL' },
    { name: 'confidence', type: 'REAL NOT NULL DEFAULT 0.85' },
    { name: 'source_mode', type: "TEXT DEFAULT 'im'" },
    { name: 'available_from_epoch', type: 'INTEGER DEFAULT 0' },
    { name: 'source_thread_id', type: 'TEXT DEFAULT NULL' },
  ];
  for (const col of memoryCols) {
    if (existingMemoryCols.has(col.name)) {
      continue;
    }
    await execSchemaMigrationStatement(
      db,
      `ALTER TABLE ai_companion_memories ADD COLUMN ${col.name} ${col.type};`,
      `ensureAiCompanionMemorySchema.addColumn(${col.name})`,
    );
  }
  await execSchemaMigrationStatement(
    db,
    'CREATE INDEX IF NOT EXISTS idx_ai_companion_memories_expires ON ai_companion_memories(expires_at);',
    'ensureAiCompanionMemorySchema.indexExpires',
  );
  await execSchemaMigrationStatement(
    db,
    'CREATE INDEX IF NOT EXISTS idx_ai_companion_memories_deleted ON ai_companion_memories(deleted_at);',
    'ensureAiCompanionMemorySchema.indexDeleted',
  );
  await execSchemaMigrationStatement(
    db,
    'CREATE INDEX IF NOT EXISTS idx_memories_role_thread_epoch ON ai_companion_memories(role_card_id, space, source_thread_id, available_from_epoch);',
    'ensureAiCompanionMemorySchema.indexRoleThreadEpoch',
  );

  // Step C: 检查 CHECK 约束，若旧约束未包含 L2_FACT 则执行无损重建迁移
  try {
    const row = await db.getFirstAsync<{ sql: string }>(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'ai_companion_memories';"
    );
    if (row?.sql && !row.sql.includes('L2_FACT')) {
      await db.execAsync(MIGRATION_STATEMENTS_V69_COMPANION_MEM_REBUILD);
    }
  } catch (err) {
    console.warn('[DB] ensureAiCompanionMemorySchema rebuild failed:', err);
  }
}

async function ensureImThreadSettingsSchema(db: SQLiteDatabase): Promise<void> {
  const existingThreadCols = await getTableColumnSet(db, 'ai_threads');
  const columns = [
    { name: 'background_image_uri', type: 'TEXT' },
    { name: 'nudge_text', type: 'TEXT' },
    { name: 'context_window_n', type: 'INTEGER DEFAULT 20' },
    { name: 'heartbeat_enabled', type: 'INTEGER DEFAULT 1' },
    { name: 'proactive_enabled', type: 'INTEGER DEFAULT 1' },
    { name: 'im_settings_json', type: "TEXT NOT NULL DEFAULT '{}'" },
    { name: 'living_state_json', type: 'TEXT' },
    { name: 'consecutive_unreplied_count', type: 'INTEGER DEFAULT 0' },
    { name: 'last_user_interaction_at', type: 'INTEGER' },
    { name: 'pending_diary_hook', type: 'TEXT' },
    { name: 'pending_ping_at', type: 'INTEGER' },
    { name: 'pending_ping_intent', type: 'TEXT' },
    { name: 'ping_retry_count', type: 'INTEGER DEFAULT 0' },
    { name: 'im_unread_count', type: 'INTEGER DEFAULT 0' },
    { name: 'dnd_override_enabled', type: 'INTEGER DEFAULT NULL' },
    { name: 'dnd_start_time', type: 'TEXT DEFAULT NULL' },
    { name: 'dnd_end_time', type: 'TEXT DEFAULT NULL' },
    { name: 'im_is_folded', type: 'INTEGER DEFAULT 0' },
    { name: 'im_hidden_from_list', type: 'INTEGER DEFAULT 0' },
  ];
  for (const col of columns) {
    if (existingThreadCols.has(col.name)) {
      continue;
    }
    await execSchemaMigrationStatement(
      db,
      `ALTER TABLE ai_threads ADD COLUMN ${col.name} ${col.type};`,
      `ensureImThreadSettingsSchema.addColumn(${col.name})`,
    );
  }
  const existingMessageCols = await getTableColumnSet(db, 'ai_messages');
  if (!existingMessageCols.has('delivery_status')) {
    await execSchemaMigrationStatement(
      db,
      "ALTER TABLE ai_messages ADD COLUMN delivery_status TEXT DEFAULT 'delivered';",
      'ensureImThreadSettingsSchema.deliveryStatus',
    );
  }
  await execSchemaMigrationStatement(
    db,
    "CREATE INDEX IF NOT EXISTS idx_ai_threads_pending_ping ON ai_threads(pending_ping_at);",
    'ensureImThreadSettingsSchema.indexPendingPing',
  );
  await execSchemaMigrationStatement(
    db,
    "CREATE INDEX IF NOT EXISTS idx_ai_threads_im_folded ON ai_threads(space, im_is_folded, im_hidden_from_list);",
    'ensureImThreadSettingsSchema.indexImFolded',
  );
  await execSchemaMigrationStatement(
    db,
    "CREATE INDEX IF NOT EXISTS idx_ai_messages_im_visible ON ai_messages(threadId, delivery_status, visible_at);",
    'ensureImThreadSettingsSchema.indexImVisible',
  );
}

export async function ensureAgentVfsSchema(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(MIGRATION_STATEMENTS_V71);
}

export async function ensureVoiceSchema(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(MIGRATION_STATEMENTS_V73);
}

export async function ensureAgentRuntimeSchema(db: SQLiteDatabase): Promise<void> {
  // Step 1: 存量旧表增量安全补全（若 ai_agent_runs 已存在但缺少 versionIndex，必须在执行任何依赖索引前先补全列）
  if (await hasTable(db, 'ai_agent_runs')) {
    const existingCols = await getTableColumnSet(db, 'ai_agent_runs');
    if (!existingCols.has('versionIndex')) {
      await execSchemaMigrationStatement(
        db,
        'ALTER TABLE ai_agent_runs ADD COLUMN versionIndex INTEGER NOT NULL DEFAULT 1;',
        'ensureAgentRuntimeSchema.versionIndex.pre',
      );
    }
  }

  // Step 2: 保底建表（MIGRATION_STATEMENTS_V77 不含尚未确保字段的复合索引）
  await db.execAsync(MIGRATION_STATEMENTS_V77);

  // Step 3: 再次保底确认 versionIndex 存在
  if (await hasTable(db, 'ai_agent_runs')) {
    const existingCols = await getTableColumnSet(db, 'ai_agent_runs');
    if (!existingCols.has('versionIndex')) {
      await execSchemaMigrationStatement(
        db,
        'ALTER TABLE ai_agent_runs ADD COLUMN versionIndex INTEGER NOT NULL DEFAULT 1;',
        'ensureAgentRuntimeSchema.versionIndex.post',
      );
    }
  }

  // Step 4: 确保字段存在后再安全创建索引
  await execSchemaMigrationStatement(
    db,
    'CREATE INDEX IF NOT EXISTS idx_ai_agent_runs_msg_ver ON ai_agent_runs(messageId, versionIndex);',
    'ensureAgentRuntimeSchema.indexMsgVer',
  );
}

export async function ensureAiDocumentSchema(db: SQLiteDatabase): Promise<void> {
  if (!(await hasTable(db, 'ai_documents'))) {
    return;
  }

  const tableInfo = await db.getFirstAsync<{ sql: string }>(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'ai_documents'"
  );

  if (!tableInfo?.sql || tableInfo.sql.includes("'pptx'")) {
    return;
  }

  // ai_documents exists but CHECK constraint does not allow 'pptx'
  // SQLite requires disabling foreign keys OUTSIDE of an active transaction to allow table drops.
  await db.execAsync('PRAGMA foreign_keys = OFF;');
  try {
    await db.withTransactionAsync(async () => {
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS ai_documents_v2 (
          id TEXT PRIMARY KEY NOT NULL,
          space TEXT NOT NULL CHECK (space IN ('normal', 'personal')),
          ownerType TEXT NOT NULL CHECK (ownerType IN ('knowledge_base', 'ip', 'thread')),
          ownerId TEXT NOT NULL,
          sourceType TEXT NOT NULL CHECK (sourceType IN ('manual_text', 'txt', 'markdown', 'pdf', 'docx', 'pptx', 'ip_generated')),
          title TEXT NOT NULL,
          originalFilename TEXT,
          localUri TEXT,
          mimeType TEXT,
          fileSize INTEGER,
          parserStatus TEXT NOT NULL CHECK (parserStatus IN ('pending', 'parsing', 'parsed', 'chunked', 'searchable', 'embedding_pending', 'embedding_ready', 'failed')),
          parserError TEXT,
          metadataJson TEXT NOT NULL DEFAULT '{}',
          createdAt TEXT NOT NULL,
          updatedAt TEXT NOT NULL
        );
        INSERT INTO ai_documents_v2 (
          id, space, ownerType, ownerId, sourceType, title, originalFilename, localUri, mimeType, fileSize, parserStatus, parserError, metadataJson, createdAt, updatedAt
        )
        SELECT
          id, space, ownerType, ownerId, sourceType, title, originalFilename, localUri, mimeType, fileSize, parserStatus, parserError, metadataJson, createdAt, updatedAt
        FROM ai_documents;
        DROP TABLE ai_documents;
        ALTER TABLE ai_documents_v2 RENAME TO ai_documents;
        CREATE INDEX IF NOT EXISTS idx_ai_documents_owner_status
          ON ai_documents(space, ownerType, ownerId, parserStatus);
        CREATE INDEX IF NOT EXISTS idx_ai_documents_owner_updated_id
          ON ai_documents(space, ownerType, ownerId, updatedAt DESC, id DESC);
      `);
    });
  } finally {
    await db.execAsync('PRAGMA foreign_keys = ON;');
  }
}

async function ensureMemoryScopeGovernance(db: SQLiteDatabase): Promise<void> {
  const applied = await db.getFirstAsync<{ value: string | null }>(
    'SELECT value FROM app_settings WHERE key = ?',
    MEMORY_SCOPE_GOVERNANCE_SETTING_KEY
  );

  if (applied?.value === '1') {
    return;
  }

  await db.execAsync(MEMORY_SCOPE_GOVERNANCE_STATEMENTS);
  await db.runAsync(
    `INSERT INTO app_settings (key, value, updatedAt)
     VALUES (?, '1', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt`,
    MEMORY_SCOPE_GOVERNANCE_SETTING_KEY,
    new Date().toISOString()
  );
}

export async function ensureIpsSchema(db: SQLiteDatabase): Promise<void> {
  const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(ips)');
  const hasSortOrder = columns.some((c) => c.name === 'sortOrder');
  if (!hasSortOrder) {
    try {
      await db.execAsync(`
        ALTER TABLE ips ADD COLUMN sortOrder INTEGER NOT NULL DEFAULT 0;
        CREATE INDEX IF NOT EXISTS idx_ips_sort_order ON ips(sortOrder);
      `);
    } catch (e: any) {
      if (!e.message?.includes('duplicate column')) throw e;
    }
  }
}

async function cleanupInterruptedAiGenerations(db: SQLiteDatabase, space: PixorySpace): Promise<void> {
  const now = new Date().toISOString();
  await markInterruptedGenerationJobs(db, { now, space });
  await db.runAsync(
    `UPDATE ai_messages
     SET status = 'stopped',
         completedAt = ?,
         errorMessage = '生成被系统中断。'
     WHERE status = 'generating'
       AND NOT EXISTS (
         SELECT 1 FROM ai_generation_jobs j
          WHERE j.assistantMessageId = ai_messages.id
            AND j.state NOT IN ('completed', 'failed', 'stopped')
       )`,
    now
  );
}

export async function runMigrations(db?: SQLiteDatabase, space: PixorySpace = 'normal'): Promise<boolean> {
  // 迁移期间所有脚本逐条容错执行：对象已存在类漂移不再让启动初始化整体失败，真实错误仍会抛出。
  const database = withTolerantMigrationExec(db ?? (await openPixoryDatabase(space)));

  // Fast path: when user_version and schema fingerprint both match the current app build,
  // skip the 16 legacy ensure*Schema PRAGMA/DDL probes (cuts Personal unlock DB init dramatically).
  const quickVersionRow = await database.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  if ((quickVersionRow?.user_version ?? 0) === DATABASE_VERSION) {
    try {
      const sentinel = await database.getFirstAsync<{ value: string | null }>(
        'SELECT value FROM app_settings WHERE key = ?',
        SCHEMA_VERIFIED_VERSION_SETTING_KEY,
      );
      if (sentinel?.value === SCHEMA_VERIFIED_FINGERPRINT) {
        return true;
      }
    } catch {
      // Fall through to full migration/verification transaction if app_settings is missing
    }
  }

  await database.withTransactionAsync(async () => {
    const versionRow = await database.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    const currentVersion = versionRow?.user_version ?? 0;

    if (currentVersion < 1) {
      await database.execAsync(MIGRATION_STATEMENTS_V1);
    }

    if (currentVersion < 2) {
      await database.execAsync(MIGRATION_STATEMENTS_V2);
    }

    if (currentVersion < 3) {
      await database.execAsync(MIGRATION_STATEMENTS_V3);
    }

    if (currentVersion < 4) {
      await database.execAsync(MIGRATION_STATEMENTS_V4);
    }

    if (currentVersion < 5) {
      await database.execAsync(MIGRATION_STATEMENTS_V5);
    }

    if (currentVersion < 6) {
      await database.execAsync(MIGRATION_STATEMENTS_V6);
    }

    if (currentVersion < 7) {
      await database.execAsync(MIGRATION_STATEMENTS_V7);
    }

    if (currentVersion < 8) {
      await database.execAsync(MIGRATION_STATEMENTS_V8);
    }

    if (currentVersion < 9) {
      await database.execAsync(MIGRATION_STATEMENTS_V9);
    }

    if (currentVersion < 10) {
      await database.execAsync(MIGRATION_STATEMENTS_V10);
    }

    if (currentVersion < 11) {
      await database.execAsync(MIGRATION_STATEMENTS_V11);
    }

    if (currentVersion < 12) {
      await database.execAsync(MIGRATION_STATEMENTS_V12);
    }

    if (currentVersion < 13) {
      await database.execAsync(MIGRATION_STATEMENTS_V13);
    }

    if (currentVersion < 14) {
      await database.execAsync(MIGRATION_STATEMENTS_V14);
    }

    if (currentVersion < 15) {
      await database.execAsync(MIGRATION_STATEMENTS_V15);
    }

    if (currentVersion < 16) {
      await database.execAsync(MIGRATION_STATEMENTS_V16);
    }

    if (currentVersion < 17) {
      await database.execAsync(MIGRATION_STATEMENTS_V17);
    }

    if (currentVersion < 18) {
      await database.execAsync(MIGRATION_STATEMENTS_V18);
    }

    if (currentVersion < 19) {
      await database.execAsync(MIGRATION_STATEMENTS_V19);
    }

    if (currentVersion < 20) {
      await database.execAsync(MIGRATION_STATEMENTS_V20);
    }

    if (currentVersion < 21) {
      await database.execAsync(MIGRATION_STATEMENTS_V21);
    }

    if (currentVersion < 22) {
      await database.execAsync(MIGRATION_STATEMENTS_V22);
    }

    if (currentVersion < 23) {
      await database.execAsync(MIGRATION_STATEMENTS_V23);
    }

    if (currentVersion < 24) {
      await database.execAsync(MIGRATION_STATEMENTS_V24);
    }

    if (currentVersion < 25) {
      await database.execAsync(MIGRATION_STATEMENTS_V25);
    }

    if (currentVersion < 26) {
      await database.execAsync(MIGRATION_STATEMENTS_V26);
    }

    if (currentVersion < 27) {
      await database.execAsync(MIGRATION_STATEMENTS_V27);
    }

    if (currentVersion < 28) {
      await database.execAsync(MIGRATION_STATEMENTS_V28);
    }

    if (currentVersion < 29) {
      await database.execAsync(MIGRATION_STATEMENTS_V29);
    }

    if (currentVersion >= 17 && currentVersion < 30) {
      await database.execAsync(MIGRATION_STATEMENTS_V30);
    }

    if (currentVersion >= 17 && currentVersion < 31) {
      await database.execAsync(MIGRATION_STATEMENTS_V31);
    }

    if (currentVersion < 32) {
      await database.execAsync(MIGRATION_STATEMENTS_V32);
    }

    if (currentVersion < 33) {
      await database.execAsync(MIGRATION_STATEMENTS_V33);
    }

    if (currentVersion < 34) {
      await database.execAsync(MIGRATION_STATEMENTS_V34);
    }

    if (currentVersion < 35) {
      await database.execAsync(MIGRATION_STATEMENTS_V35);
    }

    if (currentVersion >= 17 && currentVersion < 36) {
      await database.execAsync(MIGRATION_STATEMENTS_V36);
    }

    if (currentVersion < 37) {
      await database.execAsync(MIGRATION_STATEMENTS_V37);
    }

    if (currentVersion >= 19 && currentVersion < 38) {
      await database.execAsync(MIGRATION_STATEMENTS_V38);
    }

    if (currentVersion >= 19 && currentVersion < 39) {
      await database.execAsync(MIGRATION_STATEMENTS_V39);
    }

    if (currentVersion >= 19 && currentVersion < 40) {
      await database.execAsync(MIGRATION_STATEMENTS_V40);
    }

    if (currentVersion >= 17 && currentVersion < 41) {
      await database.execAsync(MIGRATION_STATEMENTS_V41);
    }

    if (currentVersion < 42) {
      await database.execAsync(MIGRATION_STATEMENTS_V42);
    }

    if (currentVersion < 43) {
      await database.execAsync(MIGRATION_STATEMENTS_V43);
    }

    if (currentVersion >= 25 && currentVersion < 44) {
      await database.execAsync(MIGRATION_STATEMENTS_V44);
    }

    if (currentVersion < 45) {
      await database.execAsync(MIGRATION_STATEMENTS_V45);
    }

    if (currentVersion < 46) {
      await database.execAsync(MIGRATION_STATEMENTS_V46);
    }

    if (currentVersion < 47) {
      await database.execAsync(MIGRATION_STATEMENTS_V47);
    }

    if (currentVersion < 48) {
      await database.execAsync(MIGRATION_STATEMENTS_V48);
    }

    if (currentVersion < 49) {
      await database.execAsync(MIGRATION_STATEMENTS_V49);
    }

    if (currentVersion < 50) {
      await database.execAsync(MIGRATION_STATEMENTS_V50);
    }

    if (currentVersion < 51) {
      await database.execAsync(MIGRATION_STATEMENTS_V51);
    }

    if (currentVersion < 52) {
      await database.execAsync(MIGRATION_STATEMENTS_V52);
    }

    if (currentVersion < 53) {
      await database.execAsync(MIGRATION_STATEMENTS_V53);
    }
    if (currentVersion < 54) {
      await database.execAsync(MIGRATION_STATEMENTS_V54);
    }
    if (currentVersion < 55) {
      await database.execAsync(MIGRATION_STATEMENTS_V55);
    }
    if (currentVersion < 56) {
      await database.execAsync(MIGRATION_STATEMENTS_V56);
    }
    if (currentVersion < 57) {
      await database.execAsync(MIGRATION_STATEMENTS_V57);
    }
    if (currentVersion < 58) {
      await database.execAsync(MIGRATION_STATEMENTS_V58);
    }
    if (currentVersion < 59) {
      await database.execAsync(MIGRATION_STATEMENTS_V59);
    }
    if (currentVersion < 60) {
      await database.execAsync(MIGRATION_STATEMENTS_V60);
    }
    if (currentVersion < 61) {
      await database.execAsync(MIGRATION_STATEMENTS_V61);
    }
    if (currentVersion < 62) {
      await database.execAsync(MIGRATION_STATEMENTS_V62);
    }
    if (currentVersion < 63) {
      await database.execAsync(MIGRATION_STATEMENTS_V63);
    }
    if (currentVersion < 64) {
      try {
        await database.execAsync(MIGRATION_STATEMENTS_V64);
      } catch (e: any) {
        if (!e.message?.includes('duplicate column')) throw e;
      }
    }
    if (currentVersion < 65) {
      try {
        await database.execAsync(MIGRATION_STATEMENTS_V65);
      } catch (e: any) {
        if (!e.message?.includes('duplicate column')) throw e;
      }
    }

    if (currentVersion < 66) {
      await database.execAsync(MIGRATION_STATEMENTS_V66);
    }

    if (currentVersion < 67) {
      await database.execAsync(MIGRATION_STATEMENTS_V67);
    }

    if (currentVersion < 68) {
      await database.execAsync(MIGRATION_STATEMENTS_V68);
    }

    if (currentVersion < 69) {
      try {
        await database.execAsync(MIGRATION_STATEMENTS_V69);
      } catch (e: any) {
        if (!e.message?.includes('duplicate column')) throw e;
      }
    }

    if (currentVersion < 70) {
      try {
        await database.execAsync(MIGRATION_STATEMENTS_V70);
      } catch (e: any) {
        if (!e.message?.includes('duplicate column')) throw e;
      }
    }

    if (currentVersion < 71) {
      await database.execAsync(MIGRATION_STATEMENTS_V71);
    }

    if (currentVersion < 72) {
      await database.execAsync(MIGRATION_STATEMENTS_V72);
    }

    if (currentVersion < 73) {
      await database.execAsync(MIGRATION_STATEMENTS_V73);
    }

    if (currentVersion < 74) {
      await database.execAsync(MIGRATION_STATEMENTS_V74);
    }

    if (currentVersion < 75) {
      try {
        await database.execAsync(MIGRATION_STATEMENTS_V75);
      } catch (e: any) {
        if (!e.message?.includes('duplicate column')) throw e;
      }
    }

    if (currentVersion < 76) {
      try {
        await database.execAsync(MIGRATION_STATEMENTS_V76);
      } catch (e: any) {
        if (!e.message?.includes('duplicate column')) throw e;
      }
    }

    if (currentVersion < 77) {
      await database.execAsync(MIGRATION_STATEMENTS_V77);
    }

    if (currentVersion < 78) {
      await database.execAsync(MIGRATION_STATEMENTS_V78);
    }

    if (currentVersion < 79) {
      await database.execAsync(MIGRATION_STATEMENTS_V79);
    }

    if (currentVersion < 80) {
      try {
        await database.execAsync(MIGRATION_STATEMENTS_V80);
      } catch (e: unknown) {
        const msg = String((e as { message?: unknown })?.message || '').toLowerCase();
        if (!msg.includes('duplicate column')) throw e;
      }
    }

    if (currentVersion < 81) {
      try {
        await database.execAsync(MIGRATION_STATEMENTS_V81);
      } catch (e: unknown) {
        const msg = String((e as { message?: unknown })?.message || '').toLowerCase();
        if (!msg.includes('duplicate column')) throw e;
      }
    }

    if (currentVersion < 82) {
      try {
        await database.execAsync(MIGRATION_STATEMENTS_V82);
      } catch (e: unknown) {
        const msg = String((e as { message?: unknown })?.message || '').toLowerCase();
        if (!msg.includes('duplicate column')) throw e;
      }
    }

    if (currentVersion < 83) {
      try {
        await database.execAsync(MIGRATION_STATEMENTS_V83);
      } catch (e: unknown) {
        const msg = String((e as { message?: unknown })?.message || '').toLowerCase();
        if (!msg.includes('duplicate column')) throw e;
      }
    }

    if (currentVersion < 84) {
      try {
        await database.execAsync(MIGRATION_STATEMENTS_V84);
      } catch (e: unknown) {
        const msg = String((e as { message?: unknown })?.message || '').toLowerCase();
        if (!msg.includes('duplicate column')) throw e;
      }
    }

    if (currentVersion < 85) {
      await database.execAsync(MIGRATION_STATEMENTS_V85);
    }

    if (currentVersion < 86) {
      try {
        await database.execAsync(MIGRATION_STATEMENTS_V86);
      } catch (e: unknown) {
        const msg = String((e as { message?: unknown })?.message || '').toLowerCase();
        if (!msg.includes('duplicate column')) throw e;
      }
    }

    await ensureIpsSchema(database);
    await ensureImportTemplatesSchema(database);
    await ensureAiBranchSchema(database);
    await ensureAiMemoryLineageSchema(database);
    await ensureAiContinuityImportConsentSchema(database);
    await ensureAiPerformanceIndexes(database);
    await ensureMediaPerformanceIndexes(database);
    await ensureMediaColorSchema(database);
    await ensureAssetStackSchema(database);
    await ensureZineEditionsSchema(database);
    await ensureVideoLabSchema(database);
    await ensureMemoryAggregateSchema(database);
    await ensureMemoryScopeGovernance(database);
    await ensureAiCompanionMemorySchema(database);
    await ensureImThreadSettingsSchema(database);
    await ensureAgentVfsSchema(database);
    await ensureVoiceSchema(database);
    await ensureAgentRuntimeSchema(database);


    if (currentVersion !== DATABASE_VERSION) {
      await database.execAsync(`PRAGMA user_version = ${DATABASE_VERSION}`);
    }
  });
  return false;
}

export async function initDatabase(space: PixorySpace = 'normal'): Promise<SQLiteDatabase> {
  if (!initializationPromises[space]) {
    initializationPromises[space] = (async () => {
      const db = await openPixoryDatabase(space);
      await configureDatabase(db, space);
      const schemaAlreadyVerified = await runMigrations(db, space);
      if (!schemaAlreadyVerified) {
        await ensureAiDocumentSchema(db);
        try {
          await db.runAsync(
            `INSERT INTO app_settings (key, value, updatedAt)
             VALUES (?, ?, ?)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt`,
            SCHEMA_VERIFIED_VERSION_SETTING_KEY,
            SCHEMA_VERIFIED_FINGERPRINT,
            new Date().toISOString(),
          );
        } catch {
          // Non-fatal: next open will simply re-verify schema
        }
      }
      await cleanupInterruptedAiGenerations(db, space);
      return db;
    })().catch((error) => {
      initializationPromises[space] = undefined;
      throw error;
    });
  }

  return initializationPromises[space];
}

const activeSpaceTasks: Record<PixorySpace, Set<Promise<unknown>>> = {
  normal: new Set(),
  personal: new Set(),
};
const closingSpacePromises: Partial<Record<PixorySpace, Promise<void>>> = {};

function trackSpaceTask<T>(space: PixorySpace, promise: Promise<T>): Promise<T> {
  const tracked = promise.finally(() => {
    activeSpaceTasks[space].delete(tracked);
  });
  activeSpaceTasks[space].add(tracked);
  return tracked;
}

async function drainActiveSpaceTasks(space: PixorySpace): Promise<void> {
  while (activeSpaceTasks[space].size > 0) {
    const pending = [...activeSpaceTasks[space]];
    await Promise.allSettled(pending);
  }
}

async function runTrackedSpaceTask<T>(space: PixorySpace, fn: (db: SQLiteDatabase) => Promise<T>): Promise<T> {
  while (closingSpacePromises[space]) {
    await closingSpacePromises[space];
  }
  return trackSpaceTask(space, getDatabase(space).then(fn));
}

export async function getDatabase(space: PixorySpace): Promise<SQLiteDatabase> {
  while (closingSpacePromises[space]) {
    await closingSpacePromises[space];
  }
  return initDatabase(space);
}

export function isDatabaseSpaceActive(space: PixorySpace): boolean {
  return Boolean(databasePromises[space] && !closingSpacePromises[space]);
}

export function runWithDatabaseSpace<T>(
  space: PixorySpace,
  task: (db: SQLiteDatabase) => Promise<T>,
  maxRetries = 5,
): Promise<T> {
  return runTrackedSpaceTask(space, (db) => runWithSqliteRetry(() => task(db), maxRetries));
}

/**
 * Low-priority lane for background maintenance (color backfill, idle trash cleanup, heartbeat polls).
 * Always yields to foreground UI and chat send queries on the same serialized connection.
 */
export function runWithLowPriorityDatabaseSpace<T>(
  space: PixorySpace,
  task: (db: SQLiteDatabase) => Promise<T>,
  maxRetries = 5,
): Promise<T> {
  return runTrackedSpaceTask(space, (db) =>
    runWithSqliteRetry(() => withLowPrioritySqlite(db, task), maxRetries),
  );
}

function isSqliteLockError(error: unknown): boolean {
  const message = String((error as { message?: unknown })?.message || '');
  return (
    message.includes('database is locked') ||
    message.includes('database is busy') ||
    message.includes('cannot start a transaction') ||
    message.includes('cannot rollback') ||
    message.includes('SQLITE_BUSY') ||
    message.includes('SQLITE_LOCKED')
  );
}

async function runWithSqliteRetry<T>(operation: () => Promise<T>, maxRetries: number): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await operation();
    } catch (error: unknown) {
      attempt += 1;
      if (isSqliteLockError(error) && attempt <= maxRetries) {
        const jitter = Math.floor(Math.random() * 25);
        const backoffMs = Math.min(800, 50 * Math.pow(2, attempt - 1)) + jitter;
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
        continue;
      }
      throw error;
    }
  }
}

export async function runWithTransactionRetry<T>(
  db: SQLiteDatabase,
  fn: (txn: SQLiteDatabase) => Promise<T>,
  maxRetries = 5,
): Promise<T> {
  return runWithSqliteRetry(async () => {
    let result: T;
    const runTx = db.withTransactionAsync as unknown as (
      task: (txn?: SQLiteDatabase) => Promise<void>,
    ) => Promise<void>;
    await runTx.call(db, async (txn) => {
      result = await fn(txn ?? db);
    });
    return result!;
  }, maxRetries);
}

export async function checkpointDatabase(space: PixorySpace): Promise<void> {
  const database = await databasePromises[space]?.catch(() => null);
  if (!database) {
    return;
  }

  await database.execAsync('PRAGMA wal_checkpoint(TRUNCATE);');
}

export async function resetDatabaseSpaceCache(space: PixorySpace): Promise<void> {
  if (closingSpacePromises[space]) {
    return closingSpacePromises[space];
  }
  const closing = (async () => {
    await drainActiveSpaceTasks(space);
    const database = await databasePromises[space]?.catch(() => null);
    if (database) {
      await checkpointDatabase(space);
      await database.closeAsync();
    }
    databasePromises[space] = undefined;
    initializationPromises[space] = undefined;
  })();
  closingSpacePromises[space] = closing;
  try {
    await closing;
  } finally {
    if (closingSpacePromises[space] === closing) {
      closingSpacePromises[space] = undefined;
    }
  }
}
