const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const test = require('node:test');

const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const rootDir = path.resolve(__dirname, '..');

function readProjectFile(relativePath) {
  return fs.readFileSync(path.join(rootDir, relativePath), 'utf8');
}

function createSqliteAdapter(db) {
  return {
    async execAsync(sql) {
      db.exec(sql);
    },
    async runAsync(sql, ...params) {
      const result = db.prepare(sql).run(...params);
      return {
        changes: Number(result.changes ?? 0),
        lastInsertRowId: Number(result.lastInsertRowid ?? 0),
      };
    },
    async getFirstAsync(sql, ...params) {
      return db.prepare(sql).get(...params) ?? null;
    },
    async getAllAsync(sql, ...params) {
      return db.prepare(sql).all(...params);
    },
    async withTransactionAsync(fn) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const res = await fn();
        db.exec('COMMIT');
        return res;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

function createSchema(rawDb) {
  rawDb.exec(`
    CREATE TABLE ips (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT,
      isFavorite INTEGER NOT NULL DEFAULT 0,
      isPinned INTEGER NOT NULL DEFAULT 0,
      sortOrder INTEGER NOT NULL DEFAULT 0,
      coverImageAssetId INTEGER,
      coverBlurEnabled INTEGER,
      coverBlurRadius INTEGER,
      deletedAt TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );
    CREATE TABLE groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ipId INTEGER NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'uncategorized',
      sortOrder INTEGER NOT NULL DEFAULT 0,
      isPinned INTEGER NOT NULL DEFAULT 0,
      coverImageAssetId INTEGER,
      description TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );
    CREATE TABLE import_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ipId INTEGER NOT NULL,
      createdAt TEXT NOT NULL
    );
    CREATE TABLE image_assets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ipId INTEGER NOT NULL,
      originalFilename TEXT NOT NULL,
      originalFileUri TEXT NOT NULL,
      thumbnailFileUri TEXT,
      mediaType TEXT NOT NULL DEFAULT 'image',
      fileSize INTEGER NOT NULL DEFAULT 0,
      deletedAt TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );
    CREATE TABLE app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
}

test('ipRepository supports querying deleted IPs (including empty IPs) and restoring whole IP without resurrecting older deleted assets', async () => {
  const rawDb = new DatabaseSync(':memory:');
  createSchema(rawDb);
  const db = createSqliteAdapter(rawDb);

  const utils = loadTsModule('src/database/utils.ts');
  const { ipRepository } = loadTsModule('src/database/repositories/ipRepository.ts', {
    '../utils': utils,
    '../../services/dataEpochService': { bumpDataEpoch: () => {} },
    '../../services/visualFeatureIndexService': { invalidateVisualFeatureIndex: () => {} },
    '../databaseSpaceRegistry': { getRegisteredDatabaseSpace: () => 'normal' },
    './settingsRepository': {
      settingsRepository: {
        deleteCollectionMoodboardConfigs: async () => {},
      },
    },
  });

  try {
    // IP 1: has 1 earlier-deleted image (2026-10-01) and 2 active images + 1 group.
    rawDb.exec(`
      INSERT INTO ips (id, name, description, isFavorite, isPinned, sortOrder, coverImageAssetId, deletedAt, createdAt, updatedAt)
      VALUES
        (1, '星穹角色', '完整企划', 1, 0, 0, 102, NULL, '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z'),
        (2, '空IP企划', NULL, 0, 0, 10, NULL, NULL, '2026-10-02T00:00:00Z', '2026-10-02T00:00:00Z');
      INSERT INTO groups (id, ipId, name, type, createdAt, updatedAt)
      VALUES (10, 1, '主立绘', 'season', '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z');
      INSERT INTO image_assets (id, ipId, originalFilename, originalFileUri, thumbnailFileUri, mediaType, fileSize, deletedAt, createdAt, updatedAt)
      VALUES
        (101, 1, 'old-trash.jpg', 'file:///old.jpg', 'file:///old-t.jpg', 'image', 500, '2026-10-05T00:00:00.000Z', '2026-10-01T00:00:00Z', '2026-10-05T00:00:00Z'),
        (102, 1, 'cover.jpg', 'file:///cover.jpg', 'file:///cover-t.jpg', 'image', 1200, NULL, '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z'),
        (103, 1, 'clip.mp4', 'file:///clip.mp4', 'file:///clip-t.jpg', 'video', 2500, NULL, '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z');
    `);

    const del1 = await ipRepository.softDeleteById(db, 1);
    assert.equal(del1.ipDeletedCount, 1);
    assert.equal(del1.imageDeletedCount, 2);

    const del2 = await ipRepository.softDeleteById(db, 2);
    assert.equal(del2.ipDeletedCount, 1);
    assert.equal(del2.imageDeletedCount, 0);

    const deletedIps = await ipRepository.findDeletedLibraryItems(db);
    assert.equal(deletedIps.length, 2);

    const deletedIp1 = deletedIps.find((item) => item.id === 1);
    const deletedIp2 = deletedIps.find((item) => item.id === 2);
    assert.ok(deletedIp1);
    assert.ok(deletedIp2);
    assert.equal(deletedIp1.imageCount, 2); // 101 + 102 deleted
    assert.equal(deletedIp1.videoCount, 1); // 103 deleted
    assert.equal(deletedIp1.groupCount, 1);
    assert.equal(deletedIp1.totalBytes, 4200);
    assert.equal(deletedIp1.coverThumbnailFileUri, 'file:///cover-t.jpg');
    assert.equal(deletedIp2.imageCount, 0);
    assert.equal(deletedIp2.videoCount, 0);
    assert.equal(deletedIp2.coverThumbnailFileUri, null);

    // Restore IP 1 atomically: 102 & 103 come back, while 101 (deleted weeks earlier) stays trashed.
    const restored1 = await ipRepository.restoreWithAssetsById(db, 1);
    assert.equal(restored1.ipRestoredCount, 1);
    assert.equal(restored1.imageRestoredCount, 2);

    const row101 = rawDb.prepare('SELECT deletedAt FROM image_assets WHERE id = 101').get();
    const row102 = rawDb.prepare('SELECT deletedAt FROM image_assets WHERE id = 102').get();
    const row103 = rawDb.prepare('SELECT deletedAt FROM image_assets WHERE id = 103').get();
    assert.ok(row101.deletedAt, 'earlier single-item delete must remain in trash');
    assert.equal(row102.deletedAt, null);
    assert.equal(row103.deletedAt, null);

    // Restore empty IP 2 cleanly.
    const restored2 = await ipRepository.restoreWithAssetsById(db, 2);
    assert.equal(restored2.ipRestoredCount, 1);
    assert.equal(restored2.imageRestoredCount, 0);
    assert.equal((await ipRepository.findDeletedLibraryItems(db)).length, 0);
  } finally {
    rawDb.close();
  }
});

test('imageRepository excludeDeletedIpAssets hides soft-deleted IP assets in all-IP trash until filtered to that IP', async () => {
  const rawDb = new DatabaseSync(':memory:');
  createSchema(rawDb);
  const db = createSqliteAdapter(rawDb);

  const utils = loadTsModule('src/database/utils.ts');
  const { imageRepository } = loadTsModule('src/database/repositories/imageRepository.ts', {
    '../utils': utils,
    '../../services/dataEpochService': { bumpDataEpoch: () => {} },
    '../../services/visualFeatureIndexService': { invalidateVisualFeatureIndex: () => {} },
    '../databaseSpaceRegistry': { getRegisteredDatabaseSpace: () => 'normal' },
    './settingsRepository': { settingsRepository: {} },
  });

  try {
    rawDb.exec(`
      CREATE TABLE IF NOT EXISTS groups (id INTEGER PRIMARY KEY, ipId INTEGER, name TEXT, type TEXT, sortOrder INTEGER DEFAULT 0, isPinned INTEGER DEFAULT 0, coverImageAssetId INTEGER, description TEXT, createdAt TEXT, updatedAt TEXT);
      CREATE TABLE IF NOT EXISTS tags (id INTEGER PRIMARY KEY, name TEXT, createdAt TEXT, updatedAt TEXT);
      CREATE TABLE IF NOT EXISTS image_groups (imageAssetId INTEGER, groupId INTEGER, createdAt TEXT, PRIMARY KEY (imageAssetId, groupId));
      CREATE TABLE IF NOT EXISTS image_tags (imageAssetId INTEGER, tagId INTEGER, createdAt TEXT, PRIMARY KEY (imageAssetId, tagId));
      INSERT INTO ips (id, name, isFavorite, isPinned, sortOrder, deletedAt, createdAt, updatedAt)
      VALUES
        (1, '活跃IP', 0, 0, 0, NULL, '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z'),
        (2, '整套已删IP', 0, 0, 1, '2026-10-10T00:00:00Z', '2026-10-01T00:00:00Z', '2026-10-10T00:00:00Z');
      INSERT INTO image_assets (id, ipId, originalFilename, originalFileUri, thumbnailFileUri, mediaType, fileSize, deletedAt, createdAt, updatedAt)
      VALUES
        (11, 1, 'standalone.jpg', 'file:///11.jpg', 'file:///11-t.jpg', 'image', 300, '2026-10-08T00:00:00Z', '2026-10-01T00:00:00Z', '2026-10-08T00:00:00Z'),
        (21, 2, 'ip-asset-1.jpg', 'file:///21.jpg', 'file:///21-t.jpg', 'image', 400, '2026-10-10T00:00:00Z', '2026-10-01T00:00:00Z', '2026-10-10T00:00:00Z'),
        (22, 2, 'ip-asset-2.jpg', 'file:///22.jpg', 'file:///22-t.jpg', 'image', 500, '2026-10-10T00:00:00Z', '2026-10-01T00:00:00Z', '2026-10-10T00:00:00Z');
    `);

    const standalonePage = await imageRepository.findFilteredCursorPage(db, {
      deletedOnly: true,
      excludeDeletedIpAssets: true,
      mediaType: 'all',
      orderBy: 'deletedAtDesc',
    });
    assert.deepEqual(standalonePage.items.map((item) => item.id), [11]);

    const standaloneSummary = await imageRepository.getFilteredStorageSummary(db, {
      deletedOnly: true,
      excludeDeletedIpAssets: true,
      mediaType: 'all',
    });
    assert.deepEqual(standaloneSummary, { count: 1, totalBytes: 300 });

    const scopedIpPage = await imageRepository.findFilteredCursorPage(db, {
      deletedOnly: true,
      excludeDeletedIpAssets: false,
      ipId: 2,
      mediaType: 'all',
      orderBy: 'deletedAtDesc',
    });
    assert.deepEqual(scopedIpPage.items.map((item) => item.id).sort(), [21, 22]);
  } finally {
    rawDb.close();
  }
});

test('TrashScreen, DeletedIpTrashSection, and trashService wire full-IP trash display, cleanup, and privacy protection', () => {
  const trashScreen = readProjectFile('src/screens/TrashScreen.tsx');
  const section = readProjectFile('src/components/DeletedIpTrashSection.tsx');
  const trashService = readProjectFile('src/services/trashService.ts');
  const deletionService = readProjectFile('src/services/ipDeletionService.ts');

  assert.match(deletionService, /export async function restoreDeletedIpFromTrash/);
  assert.match(trashService, /ipRepository\.findDeletedRecords/);
  assert.match(trashService, /clearExpiredTrashOnIdle[\s\S]*permanentlyDeleteIp/);
  assert.match(trashService, /clearTrash[\s\S]*deletePermanentlyById/);

  assert.match(section, /<SecureImage[\s\S]*blurRadius=\{coverBlurRadius\}[\s\S]*space=\{space\}/);
  assert.match(section, /<MediaCountMeta/);
  assert.match(section, /恢复 IP/);
  assert.match(section, /永久删除/);
  assert.match(section, /空 IP（无关联素材）/);
  // Card outer container must be a View so actionRow Pressables are never nested inside another Pressable.
  assert.doesNotMatch(section, /accessibilityLabel=\{`已删除 IP：/);
  assert.match(section, /accessibilityLabel=\{`筛选已删除 IP：/);

  assert.match(trashService, /ipDeletedCount\?:\s*number/);
  assert.match(trashScreen, /<DeletedIpTrashSection/);
  assert.match(trashScreen, /restoreDeletedIpFromTrash/);
  assert.match(trashScreen, /permanentlyDeleteIp/);
  assert.match(trashScreen, /result\.ipDeletedCount/);
  assert.match(trashScreen, /trashCount > 0 \|\| deletedIps\.length > 0/);
  assert.match(trashScreen, /presentation=\{space === 'personal' \? 'portal' : 'modal'\}/);
  assert.match(trashScreen, /const TRASH_VIEW_MODE = 'grid'/);
  assert.match(trashScreen, /grid:\s*4/);
  assert.match(trashScreen, /enablePinchDensity=\{false\}/);
  assert.match(trashScreen, /const excludeDeletedIpAssets = activeIpId == null/);
  assert.match(trashScreen, /GallerySelectTriggerButton/);
  assert.doesNotMatch(trashScreen, /<GalleryToolbarRow/);
});
