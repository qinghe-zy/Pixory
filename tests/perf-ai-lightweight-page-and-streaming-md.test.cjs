const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const root = path.resolve(__dirname, '..');

test('Phase 5: buildLightweightAiMessageSelectColumns strips 40KB promptSnapshotJson while preserving all UI fields', () => {
  const repo = loadTsModule(path.join(root, 'src/database/repositories/aiThreadRepository.ts'));
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`
      CREATE TABLE ai_messages (
        id TEXT PRIMARY KEY,
        threadId TEXT NOT NULL,
        branchRootMessageId TEXT,
        branchVersionIndex INTEGER,
        role TEXT NOT NULL,
        status TEXT NOT NULL,
        content TEXT NOT NULL,
        reasoningText TEXT,
        errorMessage TEXT,
        providerId TEXT,
        modelId TEXT,
        modelSnapshotJson TEXT NOT NULL,
        promptSnapshotJson TEXT NOT NULL,
        continuityImportSessionId TEXT,
        continuitySyntheticKind TEXT,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        completedAt TEXT
      );
    `);

    const hugeSnapshot = JSON.stringify({
      resetContext: true,
      messageDisplayKind: 'standalone_assistant',
      contextTrimmed: true,
      contextTrimmedByBudget: true,
      contextTrimmedByCount: false,
      generationMetrics: {
        context: { generationId: 'aigen_test_123' },
        timestamps: {
          thinkingStartedAt: '2026-12-26T09:59:55.000Z',
          thinkingEndedAt: '2026-12-26T10:00:00.000Z',
        },
      },
      bloatedDiagnostics: 'x'.repeat(40_000),
    });
    const smallSnapshot = JSON.stringify({ resetContext: true });

    db.prepare(`
      INSERT INTO ai_messages VALUES (
        'm_huge', 't1', NULL, NULL, 'assistant', 'completed', 'hello', NULL, NULL,
        'deepseek', 'deepseek-v4-flash', '{}', ?, NULL, NULL,
        '2026-12-26T10:00:00.000Z', '2026-12-26T10:00:00.000Z', '2026-12-26T10:00:00.000Z'
      )
    `).run(hugeSnapshot);
    db.prepare(`
      INSERT INTO ai_messages VALUES (
        'm_small', 't1', NULL, NULL, 'user', 'completed', 'hi', NULL, NULL,
        NULL, NULL, '{}', ?, NULL, NULL,
        '2026-12-26T09:59:00.000Z', '2026-12-26T09:59:00.000Z', '2026-12-26T09:59:00.000Z'
      )
    `).run(smallSnapshot);

    const cols = repo.buildLightweightAiMessageSelectColumns('ai_messages');
    const rows = db.prepare(`SELECT ${cols} FROM ai_messages ORDER BY id ASC`).all();
    assert.equal(rows.length, 2);

    const hugeRow = rows.find((r) => r.id === 'm_huge');
    const smallRow = rows.find((r) => r.id === 'm_small');

    assert.ok(hugeRow.promptSnapshotJson.length < 400, `expected <400 bytes, got ${hugeRow.promptSnapshotJson.length}`);
    const parsedHuge = JSON.parse(hugeRow.promptSnapshotJson);
    assert.equal(parsedHuge.resetContext, 1);
    assert.equal(parsedHuge.messageDisplayKind, 'standalone_assistant');
    assert.equal(parsedHuge.contextTrimmed, 1);
    assert.equal(parsedHuge.contextTrimmedByBudget, 1);
    assert.equal(parsedHuge.contextTrimmedByCount, 0);
    assert.equal(parsedHuge.generationMetrics.context.generationId, 'aigen_test_123');
    assert.equal(parsedHuge.generationMetrics.timestamps.thinkingStartedAt, '2026-12-26T09:59:55.000Z');
    assert.equal(parsedHuge.generationMetrics.timestamps.thinkingEndedAt, '2026-12-26T10:00:00.000Z');
    assert.equal(parsedHuge.bloatedDiagnostics, undefined);

    assert.equal(smallRow.promptSnapshotJson, smallSnapshot);
  } finally {
    db.close();
  }
});

test('Security audit: sqlChunkUtils rejects unsafe column identifiers and personal space ExpoImage never writes disk cache', () => {
  const fs = require('node:fs');
  const sqlChunk = loadTsModule(path.join(root, 'src/database/sqlChunkUtils.ts'));
  assert.throws(() => sqlChunk.buildSafeSqliteInClause('id; DROP TABLE ips--', [1, 2]), /Unsafe SQL column expression/);
  assert.equal(sqlChunk.buildSafeSqliteInClause('image_assets.id', [1, 2]).clause, 'image_assets.id IN (?, ?)');

  const importScreen = fs.readFileSync(path.join(root, 'src/screens/ImportImagesScreen.tsx'), 'utf8');
  assert.doesNotMatch(importScreen, /cachePolicy="memory-disk"/, 'ImportImagesScreen must gate disk cache on space !== personal');

  const msgContent = fs.readFileSync(path.join(root, 'src/components/ai/AiMessageContent.tsx'), 'utf8');
  assert.doesNotMatch(msgContent, /cachePolicy="memory-disk"/, 'AiMessageContent must gate disk cache on space !== personal');

  const linkPreview = fs.readFileSync(path.join(root, 'src/components/ai/AiLinkPreviewCard.tsx'), 'utf8');
  assert.doesNotMatch(linkPreview, /cachePolicy="memory-disk"/, 'AiLinkPreviewCard must gate disk cache on space !== personal');

  const prewarmer = fs.readFileSync(path.join(root, 'src/core/llm-transport/connectionPrewarmer.ts'), 'utf8');
  assert.doesNotMatch(prewarmer, /Connection:\s*['"]keep-alive['"]/, 'connectionPrewarmer must not send HTTP/2 forbidden Connection: keep-alive');
});
