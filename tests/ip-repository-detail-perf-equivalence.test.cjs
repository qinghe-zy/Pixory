const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { DatabaseSync } = require('node:sqlite');
const test = require('node:test');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');

function loadTs(relPath) {
  const filename = path.join(root, relPath);
  const originalTs = require.extensions['.ts'];
  const originalLoad = Module._load;
  require.extensions['.ts'] = function compile(module, sourcePath) {
    const output = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
      compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      fileName: sourcePath,
    }).outputText;
    module._compile(output, sourcePath);
  };
  Module._load = function mock(request, parent, isMain) {
    if (request === 'expo-sqlite') return { openDatabaseAsync: async () => { throw new Error('no real db'); } };
    if (request === 'expo-file-system') return { File: class File {} };
    if (request === 'expo-file-system/legacy') return { documentDirectory: 'file:///test/' };
    if (request.endsWith('pixoryMediaModule')) return { copyUriToFileWithProgress: async () => undefined };
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    delete require.cache[require.resolve(filename)];
    return require(filename);
  } finally {
    Module._load = originalLoad;
    if (originalTs) require.extensions['.ts'] = originalTs;
    else delete require.extensions['.ts'];
  }
}

class AsyncSqliteDb {
  constructor() {
    this.db = new DatabaseSync(':memory:');
  }
  async execAsync(sql) {
    this.db.exec(sql);
  }
  async runAsync(sql, ...p) {
    const res = this.db.prepare(sql).run(...p.map((v) => (v === undefined ? null : v)));
    return {
      changes: Number(res.changes ?? 0),
      lastInsertRowId: Number(res.lastInsertRowId ?? res.lastInsertRowid ?? 0),
    };
  }
  async getFirstAsync(sql, ...p) {
    return this.db.prepare(sql).get(...p.map((v) => (v === undefined ? null : v))) ?? null;
  }
  async getAllAsync(sql, ...p) {
    return this.db.prepare(sql).all(...p.map((v) => (v === undefined ? null : v)));
  }
  async withTransactionAsync(fn) {
    this.db.exec('BEGIN');
    try {
      const r = await fn();
      this.db.exec('COMMIT');
      return r;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
}

test('WP4 ipRepository.findDetailById and findLibraryItems eliminate Cartesian row explosion, accurately sum duplicate-size assets, and extract palette hexes without SQL errors', async () => {
  const dbModule = loadTs('src/database/db.ts');
  const { ipRepository } = loadTs('src/database/repositories/ipRepository.ts');
  const db = new AsyncSqliteDb();
  await dbModule.runMigrations(db, 'normal');

  const created = await ipRepository.create(db, { name: 'Nier Automata', description: 'Archive' });

  // Seed 24 groups, 400 assets (many sharing identical 204800-byte fileSize!), and 4 tags per image
  db.db.exec('BEGIN IMMEDIATE');
  for (let g = 1; g <= 24; g += 1) {
    db.db
      .prepare(
        `INSERT INTO groups (ipId, name, type, sortOrder, createdAt, updatedAt)
         VALUES (?, ?, 'custom', ?, '2026-12-01T00:00:00.000Z', '2026-12-10T00:00:00.000Z')`,
      )
      .run(created.id, `Chapter ${g}`, g);
  }
  for (let t = 1; t <= 8; t += 1) {
    db.db
      .prepare(
        `INSERT INTO tags (id, name, createdAt, updatedAt)
         VALUES (?, ?, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`,
      )
      .run(t, `tag_${t}`);
  }

  const insertAsset = db.db.prepare(
    `INSERT INTO image_assets (
       ipId, originalFileUri, thumbnailFileUri, originalFilename, internalFilename,
       width, height, mimeType, mediaType, fileSize, isFavorite, deletedAt,
       dominantHex, paletteJson, createdAt, updatedAt
     ) VALUES (?, ?, ?, ?, ?, 1080, 1440, 'image/jpeg', ?, ?, 0, ?, ?, ?, '2026-12-01T00:00:00.000Z', ?)`,
  );
  const insertImageTag = db.db.prepare(
    `INSERT INTO image_tags (imageAssetId, tagId, createdAt) VALUES (?, ?, '2026-12-01T00:00:00.000Z')`,
  );

  for (let i = 1; i <= 400; i += 1) {
    const isDeleted = i > 380 ? '2026-12-20T00:00:00.000Z' : null;
    const mediaType = i % 10 === 0 ? 'video' : 'image';
    // Intentionally use identical 100_000 byte sizes across assets to prove SUM(fileSize) does not deduplicate!
    const res = insertAsset.run(
      created.id,
      `file:///orig/${i}.jpg`,
      `file:///thumb/${i}.jpg`,
      `${i}.jpg`,
      `internal_${i}.jpg`,
      mediaType,
      100_000,
      isDeleted,
      '#B8503C',
      JSON.stringify([{ hex: '#B8503C', weight: 0.6 }, { hex: '#2D6A4F', weight: 0.4 }]),
      `2026-12-15T00:00:${String(i % 60).padStart(2, '0')}.000Z`,
    );
    const assetId = Number(res.lastInsertRowId ?? res.lastInsertRowid);
    for (let t = 1; t <= 4; t += 1) {
      insertImageTag.run(assetId, ((i + t) % 6) + 1);
    }
  }
  db.db.exec('COMMIT');

  const t0 = performance.now();
  const detail = await ipRepository.findDetailById(db, created.id);
  const detailElapsedMs = performance.now() - t0;

  assert.ok(detail, 'IP detail record must load');
  // Active assets: 380 total -> 38 videos (10,20,...,380), 342 images
  assert.equal(detail.imageCount, 342);
  assert.equal(detail.videoCount, 38);
  assert.equal(detail.groupCount, 24);
  assert.equal(detail.tagCount, 6);
  // 380 active assets * 100_000 bytes = 38_000_000 exact bytes (old SUM(DISTINCT) returned only 100_000!)
  assert.equal(detail.totalBytes, 38_000_000);
  assert.ok(detail.coverResolvedImageAssetId && detail.coverResolvedImageAssetId > 0);
  assert.equal(detail.coverDominantHex, '#B8503C');
  assert.ok(detail.coverPaletteJson && detail.coverPaletteJson.includes('#2D6A4F'));
  assert.ok(detailElapsedMs < 80, `findDetailById should execute rapidly without Cartesian explosion (took ${detailElapsedMs.toFixed(2)}ms)`);

  // Verify empty IP (0 images) still loads cleanly through LEFT JOIN resolved_cover
  const emptyIp = await ipRepository.create(db, { name: 'Empty IP' });
  const emptyDetail = await ipRepository.findDetailById(db, emptyIp.id);
  assert.ok(emptyDetail, 'Empty IP detail must still return a row');
  assert.equal(emptyDetail.imageCount, 0);
  assert.equal(emptyDetail.coverResolvedImageAssetId, null);
  assert.equal(emptyDetail.coverThumbnailFileUri, null);
  assert.equal(emptyDetail.coverSource, 'default');

  const singleItem = await ipRepository.findLibraryItemById(db, created.id);
  assert.ok(singleItem);
  assert.equal(singleItem.imageCount, 342);
  assert.equal(singleItem.videoCount, 38);
  assert.equal(singleItem.groupCount, 24);
  assert.equal(singleItem.totalBytes, 38_000_000);

  const listItems = await ipRepository.findLibraryItems(db);
  assert.equal(listItems.length, 2);
  const perfListItem = listItems.find((item) => item.id === created.id);
  assert.ok(perfListItem);
  assert.equal(perfListItem.totalBytes, 38_000_000);

  const meta = await ipRepository.findExhibitionMetaByIpIds(db, [created.id]);
  assert.ok(meta[created.id]);
  assert.equal(meta[created.id].previewThumbnailUris.length, 3);
  assert.deepEqual(meta[created.id].paletteHexes.slice(0, 2), ['#B8503C', '#2D6A4F']);

  const spaceHexes = await ipRepository.findSpaceSpectrumHexes(db, 4);
  assert.deepEqual(spaceHexes.slice(0, 2), ['#B8503C', '#2D6A4F']);
});
