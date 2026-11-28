const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const test = require('node:test');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');

function loadWithExpoMocks(relPath) {
  const filename = path.join(root, relPath);
  const originalTs = require.extensions['.ts'];
  const originalLoad = Module._load;

  require.extensions['.ts'] = function compile(module, sourcePath) {
    const output = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
      compilerOptions: {
        esModuleInterop: true,
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
      fileName: sourcePath,
    }).outputText;
    module._compile(output, sourcePath);
  };
  Module._load = function mockExpo(request, parent, isMain) {
    if (request === 'expo-sqlite') {
      return {
        openDatabaseAsync: async () => {
          throw new Error('unexpected real openDatabaseAsync in test');
        },
      };
    }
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
  async runAsync(sql, ...params) {
    return this.db.prepare(sql).run(...params);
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
  async closeAsync() {
    this.db.close();
  }
}

test('DB-MIGRATE: 存量旧版 ai_agent_runs 缺少 versionIndex 列时，启动迁移平滑升级不崩溃', async () => {
  const dbModule = loadWithExpoMocks('src/database/db.ts');
  const db = new AsyncSqliteDb();

  // 1. 模拟存量老版本已存在的 ai_agent_runs（不含 versionIndex 列）
  await db.execAsync(`
    CREATE TABLE ai_agent_runs (
      id TEXT PRIMARY KEY NOT NULL,
      threadId TEXT NOT NULL,
      messageId TEXT NOT NULL,
      status TEXT NOT NULL,
      planJson TEXT NOT NULL,
      resultSummary TEXT,
      error TEXT,
      startedAt TEXT NOT NULL,
      completedAt TEXT
    );
    CREATE INDEX idx_ai_agent_runs_message ON ai_agent_runs(messageId);
  `);

  // 校验当前表确无 versionIndex
  const initialColumns = await db.getAllAsync('PRAGMA table_info(ai_agent_runs);');
  const initialNames = initialColumns.map((c) => c.name);
  assert.ok(!initialNames.includes('versionIndex'), '存量老表初始状态不应包含 versionIndex');

  // 2. 调用 ensureAgentRuntimeSchema，确保绝不抛出 "no such column: versionIndex"
  await assert.doesNotReject(async () => {
    await dbModule.ensureAgentRuntimeSchema(db);
  }, 'ensureAgentRuntimeSchema 必须平滑补齐 versionIndex 列并不抛出异常');

  // 3. 校验 versionIndex 已经成功被补齐，且索引 idx_ai_agent_runs_msg_ver 已创建
  const updatedColumns = await db.getAllAsync('PRAGMA table_info(ai_agent_runs);');
  const updatedNames = updatedColumns.map((c) => c.name);
  assert.ok(updatedNames.includes('versionIndex'), '迁移后 ai_agent_runs 必须包含 versionIndex 列');

  const indexes = await db.getAllAsync('PRAGMA index_list(ai_agent_runs);');
  const indexNames = indexes.map((i) => i.name);
  assert.ok(indexNames.includes('idx_ai_agent_runs_msg_ver'), '必须成功创建 idx_ai_agent_runs_msg_ver 复合索引');

  // 4. 幂等性校验：再次执行 ensureAgentRuntimeSchema 依然平滑成功
  await assert.doesNotReject(async () => {
    await dbModule.ensureAgentRuntimeSchema(db);
  }, '多次重复执行 ensureAgentRuntimeSchema 必须幂等');
});
