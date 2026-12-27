const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const root = path.resolve(__dirname, '..');

test('Phase 4: ImChatList and split components strictly respect AGENTS.md 300-line & 150-line redlines', () => {
  const limits = [
    ['src/im/screens/ImChatScreen.tsx', 150],
    ['src/im/components/ImChatList.tsx', 300],
    ['src/im/components/ImChatRowItem.tsx', 300],
    ['src/im/components/ImChatEmptyState.tsx', 300],
  ];
  for (const [relPath, maxLines] of limits) {
    const lines = fs.readFileSync(path.join(root, relPath), 'utf8').split('\n').length;
    assert.ok(lines <= maxLines, `${relPath} has ${lines} lines (limit ${maxLines})`);
  }
});

test('Phase 4: secureApiKey caches provider config and wipes personal cache on invalidation', async () => {
  let secureStoreReads = 0;
  let dbQueries = 0;
  const secureStore = {
    async getItemAsync(key) {
      secureStoreReads += 1;
      if (key === 'pixory.ai.provider.personal.deepseek.apiKey') return 'sk-personal-secret';
      if (key === 'pixory.ai.provider.normal.deepseek.apiKey') return 'sk-normal-secret';
      return null;
    },
  };
  const mockDb = {
    async getFirstAsync(sql) {
      dbQueries += 1;
      if (sql.includes('FROM ai_providers')) {
        return { id: 'deepseek', baseUrl: 'https://api.deepseek.com', protocol: 'openai_compatible', defaultChatModelId: 'deepseek-v4-flash' };
      }
      if (sql.includes('FROM ai_provider_models')) {
        return { modelId: 'deepseek-v4-flash', supportsThinking: 0 };
      }
      return null;
    },
    async getAllAsync() {
      dbQueries += 1;
      return [];
    },
  };

  const mod = loadTsModule(path.join(root, 'src/core/llm-transport/secureApiKey.ts'), {
    'expo-secure-store': secureStore,
    '../../database/index': { initDatabase: async () => mockDb },
    '../../database/repositories/settingsRepository': {
      settingsRepository: {
        getAiPromptCacheSettings: async () => ({ enabled: true, disabledProviderIds: [] }),
        getDefaultAiProviderId: async () => 'deepseek',
      },
    },
    '../../services/personalSessionCleanup': {
      registerPersonalSessionCleanup: () => {},
    },
  });

  const cfg1 = await mod.getActiveProviderConfig('personal', 'deepseek', 'deepseek-v4-flash');
  const readsAfterFirst = secureStoreReads;
  const queriesAfterFirst = dbQueries;
  const cfg2 = await mod.getActiveProviderConfig('personal', 'deepseek', 'deepseek-v4-flash');

  assert.equal(cfg1.apiKey, 'sk-personal-secret');
  assert.equal(cfg2.apiKey, 'sk-personal-secret');
  assert.equal(secureStoreReads, readsAfterFirst, 'second lookup should hit RAM cache with 0 SecureStore reads');
  assert.equal(dbQueries, queriesAfterFirst, 'second lookup should hit RAM cache with 0 SQLite reads');

  mod.invalidateActiveProviderConfigCache('personal');
  await mod.getActiveProviderConfig('personal', 'deepseek', 'deepseek-v4-flash');
  assert.ok(secureStoreReads > readsAfterFirst, 'invalidated personal cache must re-read from SecureStore');
});

test('Phase 4: mergeRevealedImMessages preserves object identity of untouched historical bubbles', () => {
  const src = fs.readFileSync(path.join(root, 'src/im/hooks/useImChatSession.ts'), 'utf8');
  assert.ok(src.includes('export function mergeRevealedImMessages'), 'mergeRevealedImMessages should be exported');
  const fnMatch = src.match(/export function mergeRevealedImMessages[\s\S]*?\n\}/);
  assert.ok(fnMatch, 'mergeRevealedImMessages body found');
  const mergeFn = new Function(
    'current',
    'revealed',
    'inFlightThought',
    fnMatch[0]
      .replace(/export function mergeRevealedImMessages\([\s\S]*?\):\s*ImMessage\[\]\s*\{/, '')
      .replace(/:\s*ImMessage\[\]/g, '')
      .replace(/<string,\s*number>/g, '')
      .replace(/\}\s*$/, '')
  );

  const old1 = { id: 'm1', content: 'hi', deliveryStatus: 'delivered', status: 'sent', createdAt: '2026-01-01T00:00:00.000Z' };
  const old2 = { id: 'm2', content: 'hello', deliveryStatus: 'delivered', status: 'sent', createdAt: '2026-01-01T00:00:01.000Z' };
  const thought = { id: 'th1', content: 'thinking...', type: 'thought', deliveryStatus: 'delivered', status: 'sent', createdAt: '2026-01-01T00:00:02.000Z' };
  const revealed = { id: 'm3', content: 'reply', deliveryStatus: 'delivered', status: 'sent', createdAt: '2026-01-01T00:00:03.000Z' };

  const merged = mergeFn([old1, old2, thought], [revealed], thought);
  assert.equal(merged.length, 4);
  assert.strictEqual(merged[0], old1, 'old1 object reference preserved');
  assert.strictEqual(merged[1], old2, 'old2 object reference preserved');
  assert.strictEqual(merged[2], revealed, 'new revealed bubble inserted before in-flight thought');
  assert.strictEqual(merged[3], thought, 'in-flight thought preserved at tail');
});

test('R-24: serializeImDocumentMessage bounds huge inline text when backed by CAS/file URI while keeping small docs verbatim', () => {
  const repo = loadTsModule(path.join(root, 'src/im/repository/imThreadRepository.ts'), {
    '../../database': {
      initDatabase: async () => ({}),
      withScopedTransaction: async (_db, fn) => fn(_db),
    },
    '../../services/im/imThreadsCache': { markImThreadsMutated: () => {} },
    '../utils/formatImPreviewText': { formatImPreviewText: (v) => v },
  });

  const hugeBody = '这是一段超长文档正文。'.repeat(5000); // ~50,000 chars
  const bigBackedDoc = {
    id: 'm_doc_big',
    threadId: 'th_1',
    role: 'assistant',
    content: '大部头.pdf',
    type: 'document',
    metadata: {
      document: {
        title: '大部头.pdf',
        casUri: 'file:///cas/big.pdf',
        casHash: 'sha256_big',
        size: 120000,
        extractedText: hugeBody,
        content: hugeBody,
      },
    },
    status: 'sent',
    deliveryStatus: 'delivered',
    createdAt: new Date().toISOString(),
  };

  const serializedBig = repo.serializeImDocumentMessage(bigBackedDoc);
  assert.ok(serializedBig.rawContent.length < 4000, `expected < 4000 chars, got ${serializedBig.rawContent.length}`);
  const parsedBig = repo.tryParseDocumentRowContent(serializedBig.rawContent);
  assert.equal(parsedBig.casHash, 'sha256_big');
  assert.equal(parsedBig.extractedText.length, 3000);
  assert.equal(parsedBig.content, undefined);

  const smallDoc = {
    ...bigBackedDoc,
    id: 'm_doc_small',
    metadata: {
      document: {
        title: '纪要.md',
        casUri: 'file:///cas/small.md',
        casHash: 'sha256_small',
        extractedText: '简短摘要',
        content: '# 简短正文',
      },
    },
  };
  const parsedSmall = repo.tryParseDocumentRowContent(repo.serializeImDocumentMessage(smallDoc).rawContent);
  assert.equal(parsedSmall.extractedText, '简短摘要');
  assert.equal(parsedSmall.content, '# 简短正文');
});
