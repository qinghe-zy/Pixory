const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const root = path.resolve(__dirname, '..');

function loadRepoWithSqlite() {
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
      filename
    );
  };
  try {
    return require(path.join(root, 'src/database/repositories/imageRepository.ts'));
  } finally {
    if (previousTsLoader) require.extensions['.ts'] = previousTsLoader;
    else delete require.extensions['.ts'];
  }
}

const { circularHueDistance } = loadTsModule('src/utils/colorSpectrum.ts');
const { computeJustifiedLayout } = loadTsModule('src/utils/justifiedLayout.ts');
const { resolveMasonryAspectInfo } = loadTsModule('src/utils/masonryLayout.ts');
const { imageRepository } = loadRepoWithSqlite();

class V81TestDatabase {
  constructor() {
    this.db = new DatabaseSync(':memory:');
    this.db.exec(`
      CREATE TABLE ips (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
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
      CREATE TABLE groups (id INTEGER PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'custom', sortOrder INTEGER NOT NULL DEFAULT 0, updatedAt TEXT NOT NULL);
      CREATE TABLE image_groups (imageAssetId INTEGER NOT NULL, groupId INTEGER NOT NULL, createdAt TEXT NOT NULL);
      CREATE TABLE tags (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE image_tags (imageAssetId INTEGER NOT NULL, tagId INTEGER NOT NULL, createdAt TEXT NOT NULL);
      INSERT INTO ips (id, name) VALUES (1, 'IP1');
    `);
  }

  insertAsset({ id, mediaType = 'image', visualHash = null, dominantHex = null, dominantHue = null, deletedAt = null }) {
    this.db
      .prepare(
        `INSERT INTO image_assets (id, ipId, mediaType, originalFilename, internalFilename, visualHash, dominantHex, dominantHue, deletedAt)
         VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, mediaType, `file-${id}.jpg`, `${id}.jpg`, visualHash, dominantHex, dominantHue, deletedAt);
  }

  async getAllAsync(sql, ...params) {
    return this.db.prepare(sql).all(...params);
  }

  async getFirstAsync(sql, ...params) {
    return this.db.prepare(sql).get(...params) ?? null;
  }

  close() {
    this.db.close();
  }
}

test('circularHueDistance wraps across 0/360 degree boundary accurately', () => {
  assert.equal(circularHueDistance(10, 10), 0);
  assert.equal(circularHueDistance(355, 5), 10);
  assert.equal(circularHueDistance(5, 355), 10);
  assert.equal(circularHueDistance(0, 180), 180);
  assert.equal(circularHueDistance(300, 60), 120);
});

test('findVisuallySimilarIds ranks close visualHash first and appends same-palette circular hue and monochrome matches', async () => {
  const db = new V81TestDatabase();
  try {
    // Same visualHash family (hex 64-bit / 16-char hashes) + same-palette hue neighbor
    db.insertAsset({ id: 1, visualHash: '0000000000000000', dominantHue: 20 });
    db.insertAsset({ id: 2, visualHash: '0000000000000001', dominantHue: 200 }); // hamming distance 1 (structural match)
    db.insertAsset({ id: 3, visualHash: 'ffffffffffffffff', dominantHue: 25 }); // distant hash, close hue (palette match)
    db.insertAsset({ id: 4, visualHash: 'ffffffffffffffff', dominantHue: 180 }); // distant hash & hue (excluded)
    db.insertAsset({ id: 5, visualHash: 'ffffffffffffffff', dominantHue: -2 }); // unextractable sentinel (excluded)

    const byHash = await imageRepository.findVisuallySimilarIds(
      db,
      { id: 1, visualHash: '0000000000000000', dominantHue: 20 },
      { ipId: 1 }
    );
    assert.deepEqual(byHash, [1, 2, 3]);

    // Color hue wrap-around fallback when visualHash is absent
    db.insertAsset({ id: 10, visualHash: null, dominantHue: 350 });
    db.insertAsset({ id: 11, visualHash: null, dominantHue: 355 }); // dist 5
    db.insertAsset({ id: 12, visualHash: null, dominantHue: 10 }); // dist 20
    db.insertAsset({ id: 13, visualHash: null, dominantHue: 180 }); // dist 170 (excluded)
    db.insertAsset({ id: 14, visualHash: null, dominantHue: -1 }); // monochrome (excluded)
    db.insertAsset({ id: 15, visualHash: null, dominantHue: 352, deletedAt: '2026-01-02T00:00:00.000Z' }); // deleted (excluded)

    const byHue = await imageRepository.findVisuallySimilarIds(
      db,
      { id: 10, visualHash: null, dominantHue: 350 },
      { ipId: 1 }
    );
    assert.deepEqual(byHue, [10, 11, 12]);

    // Monochrome fallback
    db.insertAsset({ id: 20, visualHash: null, dominantHue: -1 });
    const byMono = await imageRepository.findVisuallySimilarIds(
      db,
      { id: 14, visualHash: null, dominantHue: -1 },
      { ipId: 1 }
    );
    assert.deepEqual(byMono, [14, 20]);
  } finally {
    db.close();
  }
});

test('chromaAsc cursor pagination orders chromatic hues before monochrome and null colors cleanly', async () => {
  const db = new V81TestDatabase();
  try {
    db.insertAsset({ id: 1, dominantHue: null });
    db.insertAsset({ id: 2, dominantHue: 210 });
    db.insertAsset({ id: 3, dominantHue: -1 });
    db.insertAsset({ id: 4, dominantHue: 15 });
    db.insertAsset({ id: 5, dominantHue: 120 });

    const page1 = await imageRepository.findFilteredCursorPage(db, {
      direction: 'after',
      ipId: 1,
      limit: 3,
      mediaType: 'image',
      orderBy: 'chromaAsc',
    });
    assert.deepEqual(page1.items.map((item) => item.id), [4, 5, 2]);
    assert.equal(page1.hasOlder, true);

    const page2 = await imageRepository.findFilteredCursorPage(db, {
      cursor: page1.olderCursor,
      direction: 'after',
      ipId: 1,
      limit: 3,
      mediaType: 'image',
      orderBy: 'chromaAsc',
    });
    assert.deepEqual(page2.items.map((item) => item.id), [3, 1]);
    assert.equal(page2.hasOlder, false);
  } finally {
    db.close();
  }
});

test('computeJustifiedLayout handles wide banners and mixed extreme sequences cleanly after simplification', () => {
  const rows = computeJustifiedLayout(
    [
      { id: 1, width: 2100, height: 900 },
      { id: 2, width: 900, height: 1600 },
      { id: 3, width: 1600, height: 900 },
    ],
    { containerWidth: 390, targetHeight: 150 }
  );
  assert.ok(rows.length >= 1);
  const totalCells = rows.reduce((acc, row) => acc + row.cells.length, 0);
  assert.equal(totalCells, 3);
  for (const row of rows) {
    assert.ok(row.height > 0);
    for (const cell of row.cells) {
      assert.ok(cell.renderedWidth > 0);
    }
  }
});

test('lastViewedAtDesc and lastViewedAtAsc cursor sorts keep unviewed assets visible with NULLS LAST ordering', async () => {
  const db = new V81TestDatabase();
  try {
    db.insertAsset({ id: 1 });
    db.insertAsset({ id: 2 });
    db.insertAsset({ id: 3 });

    const allUnviewedDesc = await imageRepository.findFilteredCursorPage(db, {
      direction: 'after',
      ipId: 1,
      limit: 10,
      mediaType: 'all',
      orderBy: 'lastViewedAtDesc',
    });
    assert.deepEqual(allUnviewedDesc.items.map((item) => item.id), [3, 2, 1]);

    db.db.exec("UPDATE image_assets SET lastViewedAt = '2026-05-01T10:00:00.000Z' WHERE id = 2");
    db.db.exec("UPDATE image_assets SET lastViewedAt = '2026-05-02T10:00:00.000Z' WHERE id = 1");

    const mixedDesc = await imageRepository.findFilteredCursorPage(db, {
      direction: 'after',
      ipId: 1,
      limit: 2,
      mediaType: 'all',
      orderBy: 'lastViewedAtDesc',
    });
    assert.deepEqual(mixedDesc.items.map((item) => item.id), [1, 2]);
    const mixedDescPage2 = await imageRepository.findFilteredCursorPage(db, {
      cursor: mixedDesc.olderCursor,
      direction: 'after',
      ipId: 1,
      limit: 2,
      mediaType: 'all',
      orderBy: 'lastViewedAtDesc',
    });
    assert.deepEqual(mixedDescPage2.items.map((item) => item.id), [3]);

    const mixedAsc = await imageRepository.findFilteredCursorPage(db, {
      direction: 'after',
      ipId: 1,
      limit: 3,
      mediaType: 'all',
      orderBy: 'lastViewedAtAsc',
    });
    assert.deepEqual(mixedAsc.items.map((item) => item.id), [2, 1, 3]);
  } finally {
    db.close();
  }
});

test('findFilteredCursorPage chunks imageIds IN clauses above SQLite parameter limits cleanly', async () => {
  const db = new V81TestDatabase();
  try {
    const ids = [];
    for (let i = 1; i <= 1250; i += 1) {
      db.insertAsset({ id: i });
      ids.push(i);
    }

    const page = await imageRepository.findFilteredCursorPage(db, {
      direction: 'after',
      imageIds: ids,
      ipId: 1,
      limit: 25,
      mediaType: 'image',
      orderBy: 'createdAtDesc',
    });
    assert.equal(page.items.length, 25);
    assert.equal(page.items[0].id, 1250);

    const totalCount = await imageRepository.countFilteredCursorPage(db, {
      imageIds: ids,
      ipId: 1,
      mediaType: 'image',
    });
    assert.equal(totalCount, 1250);
  } finally {
    db.close();
  }
});

test('findSimilarImageIds groups exact and near-duplicate 64-bit hashes via SWAR popcount', async () => {
  const db = new V81TestDatabase();
  try {
    db.insertAsset({ id: 1, visualHash: 'aaaaaaaaaaaaaaaa' });
    db.insertAsset({ id: 2, visualHash: 'aaaaaaaaaaaaaaaa' }); // exact match
    db.insertAsset({ id: 3, visualHash: 'aaaaaaaaaaaaaab2' }); // nearby Hamming distance
    db.insertAsset({ id: 4, visualHash: '5555555555555555' }); // unrelated hash

    const similar = await imageRepository.findSimilarImageIds(db, { ipId: 1 });
    assert.equal(similar.includes(1), true);
    assert.equal(similar.includes(2), true);
    assert.equal(similar.includes(3), true);
    assert.equal(similar.includes(4), false);
  } finally {
    db.close();
  }
});

test('resolveMasonryAspectInfo preserves 3/4-column landscapes and distinguishes 9:16 from ultra-tall strips', () => {
  const landscape4Col = resolveMasonryAspectInfo(1600, 900, {
    columnWidth: 86,
    columns: 4,
    maxHeightRatio: 1.5,
  });
  assert.ok(landscape4Col.imageHeight < landscape4Col.cardWidth);

  const standardPhone9x16In3Col = resolveMasonryAspectInfo(1080, 1920, {
    columnWidth: 114,
    columns: 3,
    maxHeightRatio: 1.65,
  });
  assert.equal(standardPhone9x16In3Col.isTallOverflow, false);

  const ultraTallStrip = resolveMasonryAspectInfo(500, 2000, {
    columnWidth: 114,
    columns: 3,
    maxHeightRatio: 1.65,
  });
  assert.equal(ultraTallStrip.isTallOverflow, true);
});

test('computeJustifiedLayout fills 9:16 + 16:9 edge-to-edge without right blank space and prevents narrow split-screen last-row overflow', () => {
  const mixedRows = computeJustifiedLayout(
    [
      { id: 1, width: 900, height: 1600 },
      { id: 2, width: 1600, height: 900 },
    ],
    { containerWidth: 390, targetHeight: 150 }
  );
  assert.equal(mixedRows.length, 1);
  assert.equal(mixedRows[0].cells[0].renderedWidth + mixedRows[0].cells[1].renderedWidth, 390);
  assert.ok(mixedRows[0].cells[0].renderedWidth >= 82);

  const narrowWidth = 200;
  const padding = 4;
  const gap = 4;
  const narrowLastRow = computeJustifiedLayout(
    [
      { id: 10, width: 1000, height: 1000 },
      { id: 11, width: 1000, height: 1000 },
    ],
    { containerWidth: narrowWidth, horizontalPadding: padding, gap, targetHeight: 150 }
  );
  for (const row of narrowLastRow) {
    const cellsWidth = row.cells.reduce((sum, cell) => sum + cell.renderedWidth, 0);
    const totalRowWidth = cellsWidth + gap * Math.max(0, row.cells.length - 1);
    assert.ok(totalRowWidth <= narrowWidth - padding * 2);
  }
});
