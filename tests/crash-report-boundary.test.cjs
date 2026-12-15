const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const rootDir = path.resolve(__dirname, '..');

function createCrashServiceWithMocks(overrides = {}) {
  const writtenFiles = new Map();
  const deletedFiles = [];
  const safCalls = [];
  const safeShareCalls = [];
  const nativeShareCalls = [];

  const directoryEntries = overrides.directoryEntries ?? [];

  const fileSystemMock = {
    cacheDirectory: 'file:///cache/',
    documentDirectory: 'file:///doc/',
    EncodingType: { UTF8: 'utf8', Base64: 'base64' },
    getInfoAsync: async (uri) => ({
      exists: overrides.dirExists ?? false,
      uri,
    }),
    makeDirectoryAsync: async () => {},
    writeAsStringAsync: async (uri, content) => {
      writtenFiles.set(uri, content);
    },
    readDirectoryAsync: async () => [...directoryEntries],
    deleteAsync: async (uri) => {
      deletedFiles.push(uri);
    },
  };

  const mod = loadTsModule('src/diagnostics/crashReportService.ts', {
    'react-native': {
      Platform: {
        OS: overrides.platformOs ?? 'android',
        Version: overrides.platformVersion ?? 35,
      },
      Share: {
        share: async (payload) => {
          nativeShareCalls.push(payload);
          return { action: 'sharedAction' };
        },
      },
    },
    'expo-constants': {
      default: {
        expoConfig: {
          version: '2.9.6',
          runtimeVersion: '2.9.6',
        },
      },
      expoConfig: {
        version: '2.9.6',
        runtimeVersion: '2.9.6',
      },
    },
    'expo-file-system/legacy': fileSystemMock,
    'expo-updates': {
      runtimeVersion: '2.9.6',
      channel: 'production',
      isEmbeddedLaunch: false,
      updateId: 'update-12345',
    },
    '../services/export/exportDocumentService': {
      saveExportedDocumentToLocalSaf: async (fileUri, fileName, mimeType) => {
        safCalls.push({ fileUri, fileName, mimeType });
        return `content://saf/downloads/${fileName}`;
      },
      safeShareFileAsync: async (fileUri, options) => {
        safeShareCalls.push({ fileUri, options });
        return overrides.safeShareResult ?? true;
      },
    },
  });

  return {
    mod,
    writtenFiles,
    deletedFiles,
    safCalls,
    safeShareCalls,
    nativeShareCalls,
  };
}

test('buildCrashReportDocument 生成结构化 .md 报告并脱敏密钥、Base64 与隐私空间路径', () => {
  const { mod } = createCrashServiceWithMocks();
  const occurredAt = new Date(2026, 11, 6, 19, 44, 18);

  const doc = mod.buildCrashReportDocument({
    errorName: 'RangeError',
    errorMessage:
      'Maximum call stack size exceeded with Bearer secret_jwt_token_123 and sk-abcdefgh12345678 and api_key=my_secret_99',
    errorStack: [
      'at renderMarkdown (http://localhost:8081/index.bundle:1024:36)',
      'at loadAsset (file:///data/user/0/com.pixory.app/files/personal/ip_01/secret.png)',
      'at inlineData (data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==)',
    ].join('\n'),
    componentStack: '\n    in AiMessageContent\n    in AiChatScreen',
    occurredAt,
  });

  assert.equal(doc.fileName, 'Pixory_Crash_20261206_194418.md');
  assert.equal(doc.mimeType, 'text/markdown');
  assert.equal(doc.occurredAtDisplay, '2026-12-06 19:44:18');

  // 包含核心排查章节与保留的代码行号
  assert.match(doc.markdownContent, /^# Pixory 运行异常报告/m);
  assert.match(doc.markdownContent, /## 错误摘要/);
  assert.match(doc.markdownContent, /## JavaScript 调用栈/);
  assert.match(doc.markdownContent, /## React 组件调用栈/);
  assert.match(doc.markdownContent, /index\.bundle:1024:36/);
  assert.match(doc.markdownContent, /in AiMessageContent/);

  // 严禁泄露敏感凭据、Base64 与隐私空间物理路径
  assert.doesNotMatch(doc.markdownContent, /secret_jwt_token_123/);
  assert.doesNotMatch(doc.markdownContent, /sk-abcdefgh12345678/);
  assert.doesNotMatch(doc.markdownContent, /my_secret_99/);
  assert.doesNotMatch(doc.markdownContent, /ip_01\/secret\.png/);
  assert.doesNotMatch(doc.markdownContent, /iVBORw0KGgo/);
  assert.match(doc.markdownContent, /Bearer \[REDACTED\]/);
  assert.match(doc.markdownContent, /\[REDACTED_API_KEY\]/);
  assert.match(doc.markdownContent, /api_key=\[REDACTED\]/);
  assert.match(doc.markdownContent, /file:\/\/\/\[PERSONAL_SPACE_PATH_REDACTED\]/);
  assert.match(doc.markdownContent, /data:\[REDACTED_BASE64\]/);
});

test('sanitizeCrashDiagnosticText 与 normalizeThrownError 安全处理超长递归堆栈与非标准异常', () => {
  const { mod } = createCrashServiceWithMocks();

  const hugeStack = 'at recursiveFrame (index.bundle:1:20)\n'.repeat(5000);
  const sanitized = mod.sanitizeCrashDiagnosticText(hugeStack, 1000);
  assert.ok(sanitized.length < 1100);
  assert.match(sanitized, /内容过长已截断/);

  // 内部含 ``` 时自动升级外层代码围栏，防止破坏 Markdown 结构
  const docWithBackticks = mod.buildCrashReportDocument({
    errorName: 'SyntaxError',
    errorMessage: 'Unexpected fence ```html in parser',
    errorStack: 'at parse',
  });
  assert.match(docWithBackticks.markdownContent, /~~~~text/);

  // 非 Error 类型抛错兼容
  assert.equal(mod.normalizeThrownError('string crash').errorName, 'ThrownString');
  assert.equal(mod.normalizeThrownError(undefined).errorName, 'UnknownError');

  const circular = {};
  circular.self = circular;
  assert.equal(mod.normalizeThrownError(circular).errorMessage, '无法序列化的异常对象');
});

test('保存与分享流程正确写入缓存、淘汰超额旧文件并支持原生分享降级', async () => {
  const existing = Array.from({ length: 12 }, (_, idx) =>
    `Pixory_Crash_20261201_0000${String(idx).padStart(2, '0')}.md`
  );
  const { mod, writtenFiles, deletedFiles, safCalls, safeShareCalls } = createCrashServiceWithMocks({
    directoryEntries: existing,
    platformOs: 'android',
    safeShareResult: true,
  });

  const doc = mod.buildCrashReportDocument({
    errorName: 'Error',
    errorMessage: 'Stream render failed',
    errorStack: 'at stream',
    occurredAt: new Date(2026, 11, 6, 20, 0, 0),
  });

  const saved = await mod.saveCrashReportToLocalDirectoryAsync(doc);
  assert.equal(saved.fileUri, 'file:///cache/pixory_crash_reports/Pixory_Crash_20261206_200000.md');
  assert.equal(writtenFiles.get(saved.fileUri), doc.markdownContent);
  assert.equal(safCalls.length, 1);
  assert.equal(safCalls[0].mimeType, 'text/markdown');

  // 等待异步清理完成，12 个存量应清理最旧的 2 个
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(deletedFiles.length, 2);

  await mod.shareCrashReportFileAsync(doc, saved.fileUri);
  assert.equal(safeShareCalls.length, 1);
  assert.equal(safeShareCalls[0].options.mimeType, 'text/markdown');

  // 降级分支：宿主缺失 ExpoSharing 时回退至 React Native Share.share
  const fallbackCtx = createCrashServiceWithMocks({ safeShareResult: false });
  await fallbackCtx.mod.shareCrashReportFileAsync(doc, saved.fileUri);
  assert.equal(fallbackCtx.nativeShareCalls.length, 1);
  assert.equal(fallbackCtx.nativeShareCalls[0].title, doc.fileName);
});

test('GlobalErrorBoundary 移除整屏堆栈墙，遵循设计 Token 且零外部 Provider 强依赖', () => {
  const source = fs.readFileSync(
    path.join(rootDir, 'src/components/GlobalErrorBoundary.tsx'),
    'utf8'
  );

  // 1. 不再直接渲染详细堆栈文本墙
  assert.doesNotMatch(source, /详细堆栈 \(供开发者排查\)/);
  assert.doesNotMatch(source, /this\.state\.errorStack/);
  assert.match(source, /numberOfLines=\{3\}/);

  // 2. 提供保存 .md 文件、发送 .md 文件、重新加载界面与检查热更新入口
  assert.match(source, /保存错误报告 \(\.md\)/);
  assert.match(source, /发送报告文件 \(\.md\)/);
  assert.match(source, /重新加载界面/);
  assert.match(source, /检查热更新/);
  assert.match(source, /复制报告全文/);
  assert.match(source, /key=\{this\.state\.resetKey\}/);

  // 3. 根组件位于 App 之外，严禁依赖内部 Context Provider
  assert.doesNotMatch(source, /useSafeAreaInsets|useToast|InWindowModal|KeyboardAvoidingView/);

  // 4. 全部色彩走共享设计 Token，无局部硬编码十六进制色值
  assert.doesNotMatch(source, /#[0-9A-Fa-f]{3,8}\b/);
  assert.match(source, /from '\.\.\/design\/tokens'/);
});
