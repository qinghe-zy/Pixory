const assert = require('node:assert/strict');
const test = require('node:test');

const { loadTsModule } = require('./helpers/loadTsModule.cjs');

function createMockDb(handlers = {}) {
  const executed = [];
  const db = {
    executed,
    async withTransactionAsync(fn) {
      await fn();
    },
    async runAsync(sql, ...params) {
      executed.push({ kind: 'run', sql, params });
      if (handlers.runAsync) {
        return handlers.runAsync(sql, params);
      }
      return { changes: 1, lastInsertRowId: 1 };
    },
    async getFirstAsync(sql, ...params) {
      executed.push({ kind: 'first', sql, params });
      if (handlers.getFirstAsync) {
        return handlers.getFirstAsync(sql, params);
      }
      return null;
    },
    async getAllAsync(sql, ...params) {
      executed.push({ kind: 'all', sql, params });
      if (handlers.getAllAsync) {
        return handlers.getAllAsync(sql, params);
      }
      return [];
    },
  };
  return db;
}

test('tagRepository.mergeTags migrates image_tags idempotently, deletes sources, and cleans moodboards', async () => {
  const cleanedMoodboards = [];
  const utils = loadTsModule('src/database/utils.ts');
  const { tagRepository } = loadTsModule('src/database/repositories/tagRepository.ts', {
    '../utils': utils,
    '../sqliteSerialization': {
      withScopedTransaction: async (_db, fn) => fn(_db),
    },
    './settingsRepository': {
      settingsRepository: {
        deleteCollectionMoodboardConfigs: async (_db, targetType, ids) => {
          cleanedMoodboards.push({ targetType, ids });
        },
      },
    },
  });

  const db = createMockDb({
    getFirstAsync: (sql) => {
      if (sql.includes('SELECT * FROM tags WHERE id = ?')) {
        return { id: 10, name: '角色立绘', createdAt: '2026-01-01', updatedAt: '2026-01-01' };
      }
      return null;
    },
    getAllAsync: (sql) => {
      if (sql.includes('SELECT DISTINCT imageAssetId FROM image_tags')) {
        return [{ imageAssetId: 101 }, { imageAssetId: 102 }];
      }
      return [];
    },
    runAsync: (sql) => {
      if (sql.includes('DELETE FROM tags WHERE id IN')) {
        return { changes: 2, lastInsertRowId: 0 };
      }
      return { changes: 1, lastInsertRowId: 0 };
    },
  });

  const res = await tagRepository.mergeTags(db, [11, 12, 10], 10);
  assert.equal(res.mergedTagCount, 2);
  assert.equal(res.affectedImageCount, 2);
  assert.ok(db.executed.some((e) => e.kind === 'run' && e.sql.includes('INSERT OR IGNORE INTO image_tags')));
  assert.ok(db.executed.some((e) => e.kind === 'run' && e.sql.includes('DELETE FROM tags WHERE id IN')));
  assert.deepEqual(cleanedMoodboards, [{ targetType: 'tag', ids: [11, 12] }]);
});

test('tagRepository.removeTagsFromImages deletes targeted image_tags pairs and touches affected assets', async () => {
  const utils = loadTsModule('src/database/utils.ts');
  const { tagRepository } = loadTsModule('src/database/repositories/tagRepository.ts', {
    '../utils': utils,
    '../sqliteSerialization': {
      withScopedTransaction: async (_db, fn) => fn(_db),
    },
    './settingsRepository': {
      settingsRepository: { deleteCollectionMoodboardConfigs: async () => undefined },
    },
  });

  const db = createMockDb({
    getAllAsync: (sql) => {
      if (sql.includes('SELECT DISTINCT imageAssetId')) {
        return [{ imageAssetId: 50 }];
      }
      return [];
    },
    runAsync: (sql) => {
      if (sql.includes('DELETE FROM image_tags')) {
        return { changes: 2, lastInsertRowId: 0 };
      }
      return { changes: 1, lastInsertRowId: 0 };
    },
  });

  const removed = await tagRepository.removeTagsFromImages(db, [50, 51], [7, 8]);
  assert.equal(removed, 2);
  assert.ok(db.executed.some((e) => e.kind === 'run' && e.sql.includes('DELETE FROM image_tags')));
  assert.ok(db.executed.some((e) => e.kind === 'run' && e.sql.includes('UPDATE image_assets SET updatedAt')));
});

test('groupRepository.findCategorySummaries and renameOrMergeCategory update all matching groups and parent IPs', async () => {
  const utils = loadTsModule('src/database/utils.ts');
  const groupsConst = loadTsModule('src/constants/groups.ts');
  const { groupRepository } = loadTsModule('src/database/repositories/groupRepository.ts', {
    '../utils': utils,
    '../sqliteSerialization': {
      withScopedTransaction: async (_db, fn) => fn(_db),
    },
    '../../constants/groups': groupsConst,
    './settingsRepository': {
      buildCollectionMoodboardConfigKey: () => '',
      settingsRepository: { deleteCollectionMoodboardConfigs: async () => undefined },
    },
  });

  const db = createMockDb({
    getAllAsync: (sql) => {
      if (sql.includes('GROUP BY groups.type')) {
        return [{ type: '设定稿', groupCount: 4 }];
      }
      if (sql.includes('INNER JOIN ips ON ips.id = groups.ipId')) {
        return [
          { id: 101, ipId: 1, type: '人设图' },
          { id: 102, ipId: 1, type: '人设图' },
          { id: 103, ipId: 2, type: '人设图' },
          { id: 104, ipId: 2, type: '人设图' },
          { id: 105, ipId: 3, type: '场景图' },
        ];
      }
      return [];
    },
    runAsync: (sql) => {
      if (/UPDATE\s+groups\s+SET\s+type\s*=\s*\?/i.test(sql)) {
        return { changes: 4, lastInsertRowId: 0 };
      }
      return { changes: 1, lastInsertRowId: 0 };
    },
  });

  const summaries = await groupRepository.findCategorySummaries(db);
  assert.deepEqual(summaries, [{ type: '设定稿', groupCount: 4 }]);

  const changed = await groupRepository.renameOrMergeCategory(db, '人设图', '设定稿');
  assert.equal(changed, 4);
  const ipTouches = db.executed.filter((e) => e.kind === 'run' && e.sql.includes('UPDATE ips SET updatedAt'));
  assert.equal(ipTouches.length, 2);
  assert.ok(
    db.executed.some(
      (e) =>
        e.kind === 'run' &&
        /UPDATE\s+groups\s+SET\s+type\s*=\s*\?/i.test(e.sql) &&
        e.params.includes(101) &&
        e.params.includes(104) &&
        !e.params.includes(105)
    )
  );
});

test('imageRepository supports tagMatchMode all (AND intersection) vs any (OR union) and groupTypes filter', async () => {
  const utils = loadTsModule('src/database/utils.ts');
  const groupsConst = loadTsModule('src/constants/groups.ts');
  const colorSpectrum = loadTsModule('src/utils/colorSpectrum.ts');
  const { imageRepository } = loadTsModule('src/database/repositories/imageRepository.ts', {
    '../utils': utils,
    '../sqliteSerialization': {
      withScopedTransaction: async (_db, fn) => fn(_db),
    },
    '../../constants/groups': groupsConst,
    '../../utils/colorSpectrum': colorSpectrum,
    '../../utils/imageAssetCode': { buildImageAssetSearchCodeExpression: () => null },
  });

  const dbAnd = createMockDb({ getAllAsync: () => [] });
  await imageRepository.findFiltered(dbAnd, {
    tagIds: [1, 2],
    tagMatchMode: 'all',
    groupTypes: ['season', '设定稿'],
  });
  const andCall = dbAnd.executed.find((e) => e.kind === 'all');
  assert.ok(andCall, 'expected SQL query call');
  assert.ok(andCall.sql.includes('COUNT(DISTINCT filter_tags.tagId)'), 'expected exact AND intersection subquery');
  assert.ok(andCall.sql.includes('LOWER(filter_type_groups.type) IN'), 'expected case-insensitive groupTypes filter clause');
  assert.ok(andCall.params.includes(2), 'expected tag count bound parameter');

  const dbOr = createMockDb({ getAllAsync: () => [] });
  await imageRepository.findFiltered(dbOr, {
    tagIds: [1, 2],
    tagMatchMode: 'any',
  });
  const orCall = dbOr.executed.find((e) => e.kind === 'all');
  assert.ok(orCall, 'expected OR SQL query call');
  assert.ok(!orCall.sql.includes('COUNT(DISTINCT filter_tags.tagId)'), 'OR mode should use EXISTS IN');
  assert.ok(orCall.sql.includes('filter_tags.tagId IN'));
});
