const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const rootDir = path.resolve(__dirname, '..');

function walkTsFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkTsFiles(full, out);
    } else if (/\.(tsx|ts)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function collectHookViolations(filePath) {
  const code = fs.readFileSync(filePath, 'utf8');
  const sf = ts.createSourceFile(filePath, code, ts.ScriptTarget.Latest, true);
  const violations = [];

  function checkFunctionBody(fnNode, fnName) {
    if (!fnNode.body || !ts.isBlock(fnNode.body)) return;
    let seenEarlyReturn = false;

    for (const stmt of fnNode.body.statements) {
      function scanHooks(node, insideBranchOrLoop) {
        if (
          ts.isFunctionDeclaration(node) ||
          ts.isFunctionExpression(node) ||
          ts.isArrowFunction(node)
        ) {
          return;
        }
        if (ts.isCallExpression(node)) {
          const callee = node.expression.getText(sf);
          if (/^(React\.)?use[A-Z]/.test(callee)) {
            const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
            if (seenEarlyReturn || insideBranchOrLoop) {
              violations.push({
                file: path.relative(rootDir, filePath).replace(/\\/g, '/'),
                line,
                fnName,
                callee,
                reason: seenEarlyReturn ? 'HOOK_AFTER_EARLY_RETURN' : 'HOOK_IN_CONDITIONAL_OR_LOOP',
              });
            }
          }
        }
        const nextCond =
          insideBranchOrLoop ||
          ts.isIfStatement(node) ||
          ts.isForStatement(node) ||
          ts.isForOfStatement(node) ||
          ts.isForInStatement(node) ||
          ts.isWhileStatement(node) ||
          ts.isDoStatement(node) ||
          ts.isSwitchStatement(node) ||
          ts.isConditionalExpression(node) ||
          ts.isBinaryExpression(node);
        ts.forEachChild(node, (child) => scanHooks(child, nextCond));
      }

      scanHooks(stmt, false);

      function containsReturn(node) {
        if (
          ts.isFunctionDeclaration(node) ||
          ts.isFunctionExpression(node) ||
          ts.isArrowFunction(node)
        ) {
          return false;
        }
        if (ts.isReturnStatement(node)) return true;
        let found = false;
        ts.forEachChild(node, (child) => {
          if (containsReturn(child)) found = true;
        });
        return found;
      }

      if (containsReturn(stmt)) {
        seenEarlyReturn = true;
      }
    }
  }

  function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name) {
      checkFunctionBody(node, node.name.text);
    } else if (
      ts.isVariableDeclaration(node) &&
      node.initializer &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
    ) {
      checkFunctionBody(node.initializer, node.name.getText(sf));
    } else if (
      ts.isCallExpression(node) &&
      node.arguments.length > 0 &&
      (ts.isArrowFunction(node.arguments[0]) || ts.isFunctionExpression(node.arguments[0]))
    ) {
      checkFunctionBody(node.arguments[0], node.expression.getText(sf));
    }
    ts.forEachChild(node, visit);
  }

  visit(sf);
  return violations;
}

test('AI 聊天组件与流式 Hook 全域零条件/提前返回后 Hook 调用（根治 Rendered more hooks 崩溃）', () => {
  const targetFiles = [
    ...walkTsFiles(path.join(rootDir, 'src/components/ai')),
    ...walkTsFiles(path.join(rootDir, 'src/components/agent')),
    path.join(rootDir, 'src/components/common/SiteFaviconBadge.tsx'),
    ...walkTsFiles(path.join(rootDir, 'src/hooks')),
    path.join(rootDir, 'src/screens/AiChatScreen.tsx'),
  ];

  const allViolations = targetFiles.flatMap((file) => collectHookViolations(file));
  assert.deepEqual(
    allViolations,
    [],
    `发现违反 React Rules of Hooks 的调用（流式/冻结态切换将触发致命崩溃）：\n${JSON.stringify(allViolations, null, 2)}`
  );
});

test('checkAllAppUpdates 在 EAS 热更新检查超时或断网时不误报“当前已是最新版本”', async () => {
  const toasts = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({
      enabled: true,
      version: '2.9.6',
      versionCode: 29009,
      downloadUrl: 'https://mist01.com/#download',
    }),
  });

  try {
    const mod = loadTsModule('src/services/updateCheckService.ts', {
      'expo-constants': {
        default: {
          expoConfig: {
            version: '2.9.6',
            android: { versionCode: 29009 },
            extra: {
              updateCheck: {
                enabled: true,
                url: 'https://mist01.com/update-version.json',
                timeoutMs: 2000,
              },
            },
          },
        },
        expoConfig: {
          version: '2.9.6',
          android: { versionCode: 29009 },
          extra: {
            updateCheck: {
              enabled: true,
              url: 'https://mist01.com/update-version.json',
              timeoutMs: 2000,
            },
          },
        },
      },
      'react-native': {
        Alert: { alert: () => {} },
        Linking: { openURL: async () => {} },
      },
      'expo-updates': {
        isEnabled: true,
        checkForUpdateAsync: async () => {
          throw new Error('Network request timed out');
        },
        fetchUpdateAsync: async () => {},
        reloadAsync: async () => {},
      },
    });

    const prevDev = globalThis.__DEV__;
    globalThis.__DEV__ = false;
    try {
      await mod.checkAllAppUpdates((payload) => {
        toasts.push(typeof payload === 'string' ? payload : payload.message);
      });
    } finally {
      globalThis.__DEV__ = prevDev;
    }

    const lastToast = toasts[toasts.length - 1];
    assert.notEqual(lastToast, '当前已是最新版本');
    assert.match(lastToast, /超时|检查失败/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
