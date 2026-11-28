const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const root = path.resolve(__dirname, '..');

function readProjectFile(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), 'utf8');
}

function loadRepositoryModules() {
  const previousTsLoader = require.extensions['.ts'];
  require.extensions['.ts'] = function compileTypeScript(module, filename) {
    module._compile(
      ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        compilerOptions: {
          esModuleInterop: true,
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
        },
      }).outputText,
      filename,
    );
  };
  try {
    return {
      tagRepository: require(path.join(root, 'src/database/repositories/tagRepository.ts')).tagRepository,
      groupRepository: require(path.join(root, 'src/database/repositories/groupRepository.ts')).groupRepository,
      imageRepository: require(path.join(root, 'src/database/repositories/imageRepository.ts')).imageRepository,
    };
  } finally {
    if (previousTsLoader) require.extensions['.ts'] = previousTsLoader;
    else delete require.extensions['.ts'];
  }
}

class Phase2SqliteDb {
  constructor() {
    this.db = new DatabaseSync(':memory:');
    this.db.exec(`
      CREATE TABLE ips (id INTEGER PRIMARY KEY, name TEXT NOT NULL, deletedAt TEXT, updatedAt TEXT NOT NULL);
      CREATE TABLE groups (
        id INTEGER PRIMARY KEY,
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
      CREATE TABLE tags (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      );
      CREATE TABLE image_assets (
        id INTEGER PRIMARY KEY,
        ipId INTEGER NOT NULL,
        importBatchId INTEGER,
        sourceOrder INTEGER,
        groupId INTEGER,
        mediaType TEXT NOT NULL DEFAULT 'image',
        originalFileUri TEXT NOT NULL DEFAULT '',
        thumbnailFileUri TEXT,
        coverThumbnailFileUri TEXT,
        originalFilename TEXT NOT NULL DEFAULT '',
        internalFilename TEXT NOT NULL DEFAULT '',
        width INTEGER NOT NULL DEFAULT 100,
        height INTEGER NOT NULL DEFAULT 100,
        durationMs INTEGER,
        mimeType TEXT NOT NULL DEFAULT 'image/jpeg',
        fileSize INTEGER NOT NULL DEFAULT 100,
        isFavorite INTEGER NOT NULL DEFAULT 0,
        note TEXT,
        deletedAt TEXT,
        createdAt TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z',
        updatedAt TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z',
        lastViewedAt TEXT,
        lastPlaybackPositionMs INTEGER,
        previewStatus TEXT NOT NULL DEFAULT 'ready',
        contentHash TEXT,
        visualHash TEXT,
        dominantHex TEXT,
        dominantHue REAL
      );
      CREATE TABLE image_groups (
        imageAssetId INTEGER NOT NULL,
        groupId INTEGER NOT NULL,
        createdAt TEXT NOT NULL,
        PRIMARY KEY (imageAssetId, groupId)
      );
      CREATE TABLE image_tags (
        imageAssetId INTEGER NOT NULL,
        tagId INTEGER NOT NULL,
        createdAt TEXT NOT NULL,
        PRIMARY KEY (imageAssetId, tagId)
      );
      CREATE TABLE app_settings (
        key TEXT PRIMARY KEY NOT NULL,
        value TEXT,
        updatedAt TEXT NOT NULL
      );
    `);
  }

  async runAsync(sql, ...params) {
    const info = this.db.prepare(sql).run(...params);
    return { changes: info.changes, lastInsertRowId: Number(info.lastInsertRowId) };
  }

  async getFirstAsync(sql, ...params) {
    return this.db.prepare(sql).get(...params) ?? null;
  }

  async getAllAsync(sql, ...params) {
    return this.db.prepare(sql).all(...params);
  }

  async withTransactionAsync(fn) {
    this.db.exec('BEGIN');
    try {
      const res = await fn();
      this.db.exec('COMMIT');
      return res;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  close() {
    this.db.close();
  }
}

test('deleteUnusedTags preserves tags still referenced by Recycle Bin (soft-deleted) images', async () => {
  const { tagRepository } = loadRepositoryModules();
  const db = new Phase2SqliteDb();
  try {
    db.db.exec(`
      INSERT INTO ips (id, name, deletedAt, updatedAt) VALUES (1, 'IP-A', NULL, '2026-11-27T00:00:00.000Z');
      INSERT INTO image_assets (id, ipId, deletedAt) VALUES
        (10, 1, NULL),
        (11, 1, '2026-11-27T01:00:00.000Z');
      INSERT INTO tags (id, name, createdAt, updatedAt) VALUES
        (1, '在用标签', '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z'),
        (2, '回收站标签', '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z'),
        (3, '真正空标签', '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z');
      INSERT INTO image_tags (imageAssetId, tagId, createdAt) VALUES
        (10, 1, '2026-11-27T00:00:00.000Z'),
        (11, 2, '2026-11-27T00:00:00.000Z');
    `);

    assert.equal(await tagRepository.findUnusedCount(db), 1);
    const deleted = await tagRepository.deleteUnusedTags(db);
    assert.equal(deleted, 1);
    assert.ok(await tagRepository.findById(db, 1));
    assert.ok(await tagRepository.findById(db, 2), 'tag on trashed image must survive unused cleanup');
    assert.equal(await tagRepository.findById(db, 3), null);
  } finally {
    db.close();
  }
});

test('groupRepository.findDistinctGroupNameStats prefers non-uncategorized sampleType and imageRepository expands legacy custom', async () => {
  const { groupRepository, imageRepository } = loadRepositoryModules();
  const db = new Phase2SqliteDb();
  try {
    db.db.exec(`
      INSERT INTO ips (id, name, deletedAt, updatedAt) VALUES
        (1, 'IP-A', NULL, '2026-11-27T00:00:00.000Z'),
        (2, 'IP-B', NULL, '2026-11-27T00:00:00.000Z');
      INSERT INTO groups (id, ipId, name, type, sortOrder, isPinned, createdAt, updatedAt) VALUES
        (10, 1, '立绘', 'scene', 0, 0, '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z'),
        (11, 2, '立绘', 'uncategorized', 0, 0, '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z'),
        (12, 1, '旧分组', 'custom', 1, 0, '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z');
      INSERT INTO image_assets (id, ipId, groupId) VALUES (100, 1, 12);
      INSERT INTO image_groups (imageAssetId, groupId, createdAt) VALUES (100, 12, '2026-11-27T00:00:00.000Z');
    `);

    const stats = await groupRepository.findDistinctGroupNameStats(db);
    const lihui = stats.find((s) => s.name === '立绘');
    assert.ok(lihui);
    assert.equal(lihui.sampleType, 'scene', 'scene must win over uncategorized');

    const uncategorizedImages = await imageRepository.findFilteredMediaIds(db, {
      groupTypes: ['uncategorized'],
    });
    assert.deepEqual(uncategorizedImages, [100], 'filtering uncategorized must include legacy custom rows');
  } finally {
    db.close();
  }
});

test('Phase 2 governance, entity navigation, and cross-IP filter contracts hold across screens', () => {
  const tagsOverview = readProjectFile('src/screens/TagsOverviewScreen.tsx');
  assert.match(tagsOverview, /TagMergeDialog/);
  assert.match(tagsOverview, /SmartCompletionInput/);
  assert.match(tagsOverview, /renameTagSafely/);
  assert.match(tagsOverview, /deleteUnusedTagsAndNotify/);
  assert.match(tagsOverview, /onlyUnused/);
  assert.match(tagsOverview, /sortBy/);

  const globalGroups = readProjectFile('src/screens/GlobalGroupsScreen.tsx');
  assert.match(globalGroups, /GroupCategoryManagerSheet/);
  assert.match(globalGroups, /buildGroupCategorySections/);

  const groupOverview = readProjectFile('src/screens/GroupOverviewScreen.tsx');
  assert.match(groupOverview, /GroupCategoryManagerSheet/);
  assert.match(groupOverview, /space=\{space\}/);

  const imageDetail = readProjectFile('src/screens/ImageDetailScreen.tsx');
  assert.match(imageDetail, /EntityBadgeStrip/);
  assert.match(imageDetail, /onOpenIp/);
  assert.match(imageDetail, /onOpenGroup/);
  assert.match(imageDetail, /onOpenTag/);

  const curationSheet = readProjectFile('src/components/viewer/ViewerCurationSheet.tsx');
  assert.match(curationSheet, /EntityBadgeStrip/);
  assert.match(curationSheet, /onOpenIp/);
  assert.match(curationSheet, /onOpenGroup/);
  assert.match(curationSheet, /onOpenTag/);

  for (const screenPath of [
    'src/screens/TagResultScreen.tsx',
    'src/screens/FavoritesScreen.tsx',
    'src/screens/AllImagesScreen.tsx',
    'src/screens/GroupImagesScreen.tsx',
  ]) {
    const src = readProjectFile(screenPath);
    assert.match(src, /CrossIpFilterSections/, `${screenPath} must reuse CrossIpFilterSections`);
    assert.match(src, /tagMatchMode:\s*'all'/, `${screenPath} must default tagMatchMode to 'all' (AND)`);
  }

  // Verify Phase 1 P0/P1 audit fixes hold
  const unifiedTagPicker = readProjectFile('src/components/taxonomy/UnifiedTagPicker.tsx');
  assert.doesNotMatch(unifiedTagPicker, /submitDelimiterPattern=\{mode === 'add' \? \/\[,\\uFF0C\\s\]\//, 'Android Pinyin IME space must not prematurely commit tags');

  const importScreen = readProjectFile('src/screens/ImportImagesScreen.tsx');
  assert.doesNotMatch(importScreen, /mergeDraftTagNames\(/, 'ImportImagesScreen must use mergeDelimitedDraftTagNames');

  const homeScreen = readProjectFile('src/screens/HomeLibraryScreen.tsx');
  const appDialogs = [...homeScreen.matchAll(/<AppDialog\b[\s\S]*?(?:\n\s*\/>|<\/AppDialog>)/g)];
  assert.ok(appDialogs.length >= 3, 'Expected at least 3 AppDialog components in HomeLibraryScreen');
  const dialogsWithoutSpace = appDialogs.filter((m) => !m[0].includes('space={space}'));
  assert.equal(dialogsWithoutSpace.length, 0, 'Every AppDialog in HomeLibraryScreen must pass space={space}');
  assert.match(homeScreen, /<AnchoredContextMenu[\s\S]*?space=\{space\}/);

  const groupsConst = loadTsModule('src/constants/groups.ts');
  assert.equal(groupsConst.getGroupTypeLabel('toString'), 'toString');
  assert.equal(groupsConst.normalizeGroupCategoryValue('未分类'), 'uncategorized');
  assert.equal(groupsConst.normalizeGroupCategoryValue('custom'), 'uncategorized');
});
