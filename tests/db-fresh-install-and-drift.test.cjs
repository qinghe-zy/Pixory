const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const test = require('node:test');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');

function load(relPath) {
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
  constructor() { this.db = new DatabaseSync(':memory:'); }
  async execAsync(sql) { this.db.exec(sql); }
  async runAsync(sql, ...p) { return this.db.prepare(sql).run(...p); }
  async getFirstAsync(sql, ...p) { return this.db.prepare(sql).get(...p) ?? null; }
  async getAllAsync(sql, ...p) { return this.db.prepare(sql).all(...p); }
  async withTransactionAsync(fn) {
    this.db.exec('BEGIN');
    try { const r = await fn(); this.db.exec('COMMIT'); return r; }
    catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
}

const dbModule = load('src/database/db.ts');
const schema = load('src/database/schema.ts');

function snapshot(db) {
  const tables = db.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  const out = {};
  for (const { name } of tables) {
    out[name] = db.db.prepare(`PRAGMA table_info(${name})`).all().map((c) => c.name).sort();
  }
  return out;
}

test('FRESH: 全新用户空库一次性完整建库且 user_version 到最新、可重复执行', async () => {
  const db = new AsyncSqliteDb();
  await dbModule.runMigrations(db, 'normal');
  const v = db.db.prepare('PRAGMA user_version').get().user_version;
  assert.equal(v, schema.DATABASE_VERSION);
  const snap = snapshot(db);
  assert.ok(snap.ai_agent_runs.includes('versionIndex'));
  assert.ok(snap.image_assets.includes('sourceVideoAssetId'));
  assert.ok(snap.image_assets.includes('sourceVideoTimestampMs'));
  assert.ok(snap.image_assets.includes('videoBarcodeJson'));
  const sourceVideoIdx = db.db
    .prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_image_assets_source_video'")
    .get();
  assert.ok(sourceVideoIdx, 'V86 idx_image_assets_source_video 索引应存在');
  assert.ok(Object.keys(snap).length > 30, '表数量应完整');
  await dbModule.runMigrations(db, 'normal');
  assert.deepEqual(snapshot(db), snap, '重复迁移不得改变结构');
});

function diffSnapshots(expected, actual) {
  const out = [];
  for (const t of new Set([...Object.keys(expected), ...Object.keys(actual)])) {
    const e = expected[t] || [];
    const a = actual[t] || [];
    const missing = e.filter((c) => !a.includes(c));
    const extra = a.filter((c) => !e.includes(c));
    if (missing.length || extra.length) out.push(`${t}[-${missing.join(',')} +${extra.join(',')}]`);
  }
  return out.join('; ');
}

test('DRIFT: 已是最新结构但 user_version 回退到任意旧版本时重跑迁移不得崩溃且结构一致', async () => {
  const baseline = new AsyncSqliteDb();
  await dbModule.runMigrations(baseline, 'normal');
  const expected = snapshot(baseline);
  const failures = [];
  for (let v = 0; v < schema.DATABASE_VERSION; v += 1) {
    const db = new AsyncSqliteDb();
    await dbModule.runMigrations(db, 'normal');
    db.db.exec(`PRAGMA user_version = ${v}`);
    try {
      await dbModule.runMigrations(db, 'normal');
      const diff = diffSnapshots(expected, snapshot(db));
      if (diff) failures.push(`v${v}: ${diff}`);
    } catch (e) {
      failures.push(`v${v}: ${e.message}`);
    }
  }
  assert.deepEqual(failures, [], `以下版本重跑迁移失败:\n${failures.join('\n')}`);
});
