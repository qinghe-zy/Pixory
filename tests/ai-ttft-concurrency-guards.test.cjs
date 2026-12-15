const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');
const Module = require('node:module');

const root = path.resolve(__dirname, '..');

function loadTsWithMocks(filePath, mocks) {
  const source = fs.readFileSync(filePath, 'utf8');
  const output = ts.transpileModule(source, {
    compilerOptions: {
      esModuleInterop: true,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: filePath,
  }).outputText;

  const mod = new Module(filePath);
  mod.filename = filePath;
  mod.paths = Module._nodeModulePaths(path.dirname(filePath));
  const customRequire = (request) => {
    if (Object.prototype.hasOwnProperty.call(mocks, request)) {
      return mocks[request];
    }
    const resolved = path.resolve(path.dirname(filePath), request);
    if (fs.existsSync(resolved + '.ts')) {
      return loadTsWithMocks(resolved + '.ts', mocks);
    }
    return require(request);
  };
  const fn = new Function('exports', 'require', 'module', '__filename', '__dirname', output);
  fn(mod.exports, customRequire, mod, filePath, path.dirname(filePath));
  return mod.exports;
}

test('agentSecretStoreFacade caches boolean presence per space without storing plaintext secrets', async () => {
  const backingStore = new Map();
  let secretGetCalls = 0;

  const secureStoreMock = {
    getItemAsync: async (key) => {
      if (!key.includes('__idx__')) {
        secretGetCalls += 1;
      }
      return backingStore.has(key) ? backingStore.get(key) : null;
    },
    setItemAsync: async (key, value) => {
      backingStore.set(key, value);
    },
    deleteItemAsync: async (key) => {
      backingStore.delete(key);
    },
  };

  const { createAgentSecretStoreFacade } = loadTsWithMocks(
    path.join(root, 'src/services/agent/host/agentSecretStoreFacade.ts'),
    { 'expo-secure-store': secureStoreMock },
  );

  const facade = createAgentSecretStoreFacade();

  // First has() queries SecureStore
  assert.equal(await facade.has('normal', 'web-search', 'api_key'), false);
  assert.equal(secretGetCalls, 1);

  // Second has() hits in-memory boolean presence cache (0 extra SecureStore IPC calls)
  assert.equal(await facade.has('normal', 'web-search', 'api_key'), false);
  assert.equal(secretGetCalls, 1);

  // set() updates presence to true atomically and keeps personal space isolated
  await facade.set('normal', 'web-search', 'api_key', 'sk-secret-value');
  assert.equal(await facade.has('normal', 'web-search', 'api_key'), true);
  assert.equal(secretGetCalls, 1);

  assert.equal(await facade.has('personal', 'web-search', 'api_key'), false);
  assert.equal(secretGetCalls, 2);

  // clearPresenceCache('personal') clears personal only
  await facade.set('personal', 'web-search', 'api_key', 'sk-personal-secret');
  assert.equal(await facade.has('personal', 'web-search', 'api_key'), true);
  facade.clearPresenceCache('personal');

  // normal stays cached, personal re-reads from SecureStore
  assert.equal(await facade.has('normal', 'web-search', 'api_key'), true);
  assert.equal(secretGetCalls, 2);
  assert.equal(await facade.has('personal', 'web-search', 'api_key'), true);
  assert.equal(secretGetCalls, 3);

  // delete() updates presence to false immediately
  await facade.delete('normal', 'web-search', 'api_key');
  assert.equal(await facade.has('normal', 'web-search', 'api_key'), false);
  assert.equal(secretGetCalls, 3);
});

test('transitionGenerationJob preserves terminal states monotonically against late streaming writes (T4 guard)', async () => {
  const { transitionGenerationJob } = loadTsWithMocks(
    path.join(root, 'src/ai/generation/aiGenerationRepository.ts'),
    {},
  );

  for (const terminalState of ['completed', 'stopped', 'failed']) {
    let runAsyncCalls = 0;
    const terminalRow = {
      id: 'gen-1',
      space: 'normal',
      thread_id: 'thread-1',
      user_message_id: 'u-1',
      assistant_message_id: 'a-1',
      kind: 'send',
      state: terminalState,
      provider_id: 'p-1',
      model_id: 'm-1',
      active_content: 'final answer',
      active_reasoning: null,
      error_message: terminalState === 'failed' ? 'boom' : null,
      attempt_count: 1,
      created_at: '2026-12-06T00:00:00.000Z',
      updated_at: '2026-12-06T00:00:01.000Z',
      heartbeat_at: '2026-12-06T00:00:01.000Z',
      completed_at: '2026-12-06T00:00:01.000Z',
    };

    const fakeDb = {
      getFirstAsync: async () => terminalRow,
      runAsync: async () => {
        runAsyncCalls += 1;
      },
    };

    // Late background `streaming` transition must NOT throw and must NOT overwrite terminal state
    const result = await transitionGenerationJob(fakeDb, 'gen-1', 'streaming');
    assert.ok(result);
    assert.equal(result.state, terminalState);
    assert.equal(runAsyncCalls, 0);
  }
});
