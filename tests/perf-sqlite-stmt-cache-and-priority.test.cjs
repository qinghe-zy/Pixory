const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const sqliteSerializationPath = path.resolve(__dirname, '../src/database/sqliteSerialization.ts');

function createMockNativeDatabase() {
  let prepareCount = 0;
  let finalizeCount = 0;
  let resetCount = 0;
  const executionLog = [];
  let releaseFirstOp = null;

  const db = {
    nativeDatabase: {},
    async execAsync(sql) {
      executionLog.push(`exec:${sql}`);
    },
    async prepareAsync(sql) {
      prepareCount += 1;
      const stmtId = prepareCount;
      return {
        async executeAsync(...params) {
          if (sql.includes('HOLD_ONCE') && !releaseFirstOp) {
            await new Promise((resolve) => {
              releaseFirstOp = resolve;
            });
          }
          executionLog.push(`run:${sql}:${params.join(',')}`);
          return {
            changes: 1,
            lastInsertRowId: stmtId,
            async getFirstAsync() {
              return { stmtId, params };
            },
            async getAllAsync() {
              return [{ stmtId, params }];
            },
            async resetAsync() {
              resetCount += 1;
            },
          };
        },
        async finalizeAsync() {
          finalizeCount += 1;
        },
      };
    },
    async closeAsync() {
      executionLog.push('close');
    },
    async isInTransactionAsync() {
      return false;
    },
    getStats() {
      return { prepareCount, finalizeCount, resetCount, executionLog };
    },
    releaseHold() {
      if (releaseFirstOp) {
        const fn = releaseFirstOp;
        releaseFirstOp = null;
        fn();
      }
    },
  };
  return db;
}

test('Phase 3: prepared statement LRU cache reuses compiled statements, resets cursors, invalidates on DDL, and finalizes on close', async () => {
  const { serializeSqliteDatabase, getSqliteSerializationDiagnostics } = loadTsModule(sqliteSerializationPath);
  const rawDb = createMockNativeDatabase();
  const db = serializeSqliteDatabase(rawDb, { enablePreparedStatementCache: true });

  const sql = 'SELECT id FROM ai_messages WHERE threadId = ? LIMIT 1';
  const r1 = await db.getFirstAsync(sql, 't1');
  const r2 = await db.getFirstAsync(sql, 't2');
  const r3 = await db.getAllAsync(sql, 't3');

  assert.equal(r1.stmtId, 1);
  assert.equal(r2.stmtId, 1, 'second call should reuse cached prepared statement');
  assert.equal(r3[0].stmtId, 1, 'third call should reuse cached prepared statement');
  assert.equal(rawDb.getStats().prepareCount, 1);
  assert.equal(rawDb.getStats().resetCount, 3);
  assert.equal(rawDb.getStats().finalizeCount, 0);

  const diag = getSqliteSerializationDiagnostics(db);
  assert.equal(diag.preparedStatementCacheSize, 1);
  assert.equal(diag.preparedStatementCacheHits, 2);
  assert.equal(diag.preparedStatementCacheMisses, 1);

  // DDL invalidates and finalizes cached statements immediately.
  await db.execAsync('CREATE INDEX IF NOT EXISTS idx_tmp ON ai_messages(id)');
  assert.equal(rawDb.getStats().finalizeCount, 1);
  assert.equal(getSqliteSerializationDiagnostics(db).preparedStatementCacheSize, 0);

  // Re-prepare after DDL, then verify closeAsync finalizes remaining cached handles.
  await db.getFirstAsync(sql, 't4');
  assert.equal(rawDb.getStats().prepareCount, 2);
  await db.closeAsync();
  assert.equal(rawDb.getStats().finalizeCount, 2);
});

test('Phase 3: foreground high-priority queries preempt queued background low-priority queries', async () => {
  const { serializeSqliteDatabase, withLowPrioritySqlite } = loadTsModule(sqliteSerializationPath);
  const rawDb = createMockNativeDatabase();
  const db = serializeSqliteDatabase(rawDb);

  // Hold the queue with an in-flight op.
  const blocker = db.getFirstAsync('SELECT 1 /* HOLD_ONCE */');

  // Queue two background low-priority ops FIRST, then a foreground high-priority op SECOND.
  const low1 = withLowPrioritySqlite(db, (lowDb) => lowDb.getFirstAsync('SELECT ? AS bg', 'low-1'));
  const low2 = withLowPrioritySqlite(db, (lowDb) => lowDb.getFirstAsync('SELECT ? AS bg', 'low-2'));
  const fg1 = db.getFirstAsync('SELECT ? AS fg', 'fg-urgent');

  // Let blocker enter executeAsync, then release it.
  await new Promise((r) => setTimeout(r, 15));
  rawDb.releaseHold();

  await Promise.all([blocker, low1, low2, fg1]);
  const log = rawDb.getStats().executionLog;
  const fgIdx = log.findIndex((entry) => entry.includes('fg-urgent'));
  const low1Idx = log.findIndex((entry) => entry.includes('low-1'));
  const low2Idx = log.findIndex((entry) => entry.includes('low-2'));

  assert.ok(fgIdx > 0, 'foreground query ran');
  assert.ok(fgIdx < low1Idx && fgIdx < low2Idx, `expected foreground query (${fgIdx}) before low-priority (${low1Idx}, ${low2Idx})`);
});
