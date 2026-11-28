#!/usr/bin/env node

/**
 * 架构物理隔离与安全静态边界守门脚本 (Architecture & Security Boundary Guard)
 *
 * 检查规则：
 * 1. src/im <-> src/ai 禁止新增跨层直接引用（既有 9 处历史债显式登记，新增一律拦截）。
 * 2. src/agent-core/kernel/** 与 src/agent-core/protocol/** 零宿主依赖（禁 react / react-native / expo-* / database / ai / im / plugins / components / screens）。
 * 3. src/agent-core/** 严禁静态导入业务或 UI 层（src/ai / src/im / src/plugins / src/components / src/screens）。
 * 4. src/plugins/<A>/** 严禁导入 src/plugins/<B>/**（唯一装配入口 src/plugins/bootstrap.ts 除外）。
 * 5. 安全静态规则：
 *    - src/agent-core/** 与 src/plugins/** 禁 eval / new Function / 非字面量动态 import 或 require。
 *    - src/plugins/**（豁免存量 src/plugins/rag/** 与 bootstrap.ts）禁直接导入 expo-secure-store / expo-sqlite / src/database / expo/fetch / Linking 或调用全局 fetch(...)，受审 T0 例外须逐项登记 T0_PLUGIN_HOST_ALLOWLIST。
 */

const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const ROOT_DIR = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT_DIR, 'src');
const IM_DIR = path.join(SRC_DIR, 'im');
const AI_DIR = path.join(SRC_DIR, 'ai');
const AGENT_CORE_DIR = path.join(SRC_DIR, 'agent-core');
const PLUGINS_DIR = path.join(SRC_DIR, 'plugins');

// 既有历史遗留引用登记表：严禁继续增加，只允许逐步清零
const LEGACY_IM_ALLOWLIST = new Set([
  'src/im/components/ImChatList.tsx::../../components/ai/AiScrollToLatestButton',
  'src/im/components/ImInputBar.tsx::../../components/ai/AiVoiceInputStatus',
  'src/im/components/ImRoleSecondFloor.tsx::../../ai/types',
  'src/im/components/ImRoleSecondFloor.tsx::../../ai/utils/rolePromptSanitizer',
  'src/im/components/renderers/TextBubbleRenderer.tsx::../../../components/ai/AiSandboxArtifactViewfinder',
  'src/im/components/renderers/TextBubbleRenderer.tsx::../../../components/ai/AiSandboxArtifactCard',
  'src/im/screens/ImHomeScreen.tsx::../../ai/aiRoleCardService',
  'src/im/screens/ImHomeScreen.tsx::../../ai/types',
  'src/im/screens/ImHomeScreen.tsx::../../components/ai/AiRoleCardRail',
]);

/**
 * 后续 T0 内置插件宿主直连白名单（每项必须记录明确理由，按插件子目录名与能力键值登记）
 * 示例: 'system-assistant': new Set(['database', 'ai_repository'])
 */
const T0_PLUGIN_HOST_ALLOWLIST = {};

function toPosixRelative(absPath) {
  return path.relative(ROOT_DIR, absPath).replace(/\\/g, '/');
}

function getFilesRecursively(dir, fileList = []) {
  if (!fs.existsSync(dir)) return fileList;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      getFilesRecursively(fullPath, fileList);
    } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) {
      fileList.push(fullPath);
    }
  }
  return fileList;
}

function resolveRepoModulePath(fromFile, specifier) {
  if (!specifier.startsWith('.')) return null;
  const abs = path.resolve(path.dirname(fromFile), specifier);
  return toPosixRelative(abs);
}

function analyzeFileAst(filePath) {
  const code = fs.readFileSync(filePath, 'utf8');
  const sf = ts.createSourceFile(filePath, code, ts.ScriptTarget.Latest, true);
  const imports = [];
  const securityHits = [];

  function recordPos(node) {
    return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  }

  function visit(node) {
    if (ts.isImportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const namedImports = [];
      const clause = node.importClause;
      if (clause && clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        for (const el of clause.namedBindings.elements) {
          namedImports.push(el.propertyName ? el.propertyName.text : el.name.text);
        }
      }
      imports.push({
        module: node.moduleSpecifier.text,
        line: recordPos(node),
        namedImports,
      });
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      imports.push({
        module: node.moduleSpecifier.text,
        line: recordPos(node),
        namedImports: [],
      });
    } else if (ts.isNewExpression(node)) {
      if (ts.isIdentifier(node.expression) && node.expression.text === 'Function') {
        securityHits.push({ line: recordPos(node), code: node.getText(sf), kind: 'new Function' });
      }
    } else if (ts.isCallExpression(node)) {
      const expr = node.expression;
      if (ts.isIdentifier(expr) && expr.text === 'eval') {
        securityHits.push({ line: recordPos(node), code: node.getText(sf).slice(0, 80), kind: 'eval' });
      } else if (expr.kind === ts.SyntaxKind.ImportKeyword) {
        const arg0 = node.arguments[0];
        if (arg0 && ts.isStringLiteral(arg0)) {
          imports.push({ module: arg0.text, line: recordPos(node), namedImports: [] });
        } else {
          securityHits.push({ line: recordPos(node), code: node.getText(sf).slice(0, 80), kind: 'non-literal dynamic import()' });
        }
      } else if (ts.isIdentifier(expr) && expr.text === 'require') {
        const arg0 = node.arguments[0];
        if (arg0 && ts.isStringLiteral(arg0)) {
          imports.push({ module: arg0.text, line: recordPos(node), namedImports: [] });
        } else {
          securityHits.push({ line: recordPos(node), code: node.getText(sf).slice(0, 80), kind: 'non-literal require()' });
        }
      } else if (
        (ts.isIdentifier(expr) && expr.text === 'fetch') ||
        (ts.isPropertyAccessExpression(expr) &&
          expr.name.text === 'fetch' &&
          ts.isIdentifier(expr.expression) &&
          (expr.expression.text === 'globalThis' || expr.expression.text === 'window' || expr.expression.text === 'global'))
      ) {
        securityHits.push({ line: recordPos(node), code: node.getText(sf).slice(0, 80), kind: 'direct fetch()' });
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sf);
  return { imports, securityHits };
}

function extractSpecifierFromLegacyLine(line) {
  const fromMatch = /from\s+['"]([^'"]+)['"]/.exec(line);
  if (fromMatch) return fromMatch[1];
  const reqMatch = /require\(['"]([^'"]+)['"]\)/.exec(line);
  if (reqMatch) return reqMatch[1];
  return null;
}

const violations = [];
let legacyImAllowCount = 0;

// 1. 检查 src/im -> src/ai 新增违规（精确放行既有 9 处历史债）
const imFiles = getFilesRecursively(IM_DIR);
for (const file of imFiles) {
  const relPath = toPosixRelative(file);
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, index) => {
    if (/(from\s+['"][^'"]*\/ai\/[^'"]*['"])|(require\(['"][^'"]*\/ai\/[^'"]*['"]\))/.test(line)) {
      const spec = extractSpecifierFromLegacyLine(line);
      if (spec && LEGACY_IM_ALLOWLIST.has(`${relPath}::${spec}`)) {
        legacyImAllowCount += 1;
        return;
      }
      violations.push({
        file: relPath,
        line: index + 1,
        code: line.trim(),
        reason: 'src/im 严禁新增对 src/ai 业务代码的直接依赖，必须通过 src/core 或 src/agent-core 解耦！',
      });
    }
  });
}

// 2. 检查 src/ai -> src/im 违规依赖
const aiFiles = getFilesRecursively(AI_DIR);
for (const file of aiFiles) {
  const relPath = toPosixRelative(file);
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, index) => {
    if (/(from\s+['"][^'"]*\/im\/[^'"]*['"])|(require\(['"][^'"]*\/im\/[^'"]*['"]\))/.test(line)) {
      violations.push({
        file: relPath,
        line: index + 1,
        code: line.trim(),
        reason: 'src/ai 严禁直接依赖 src/im，短长聊天必须保持完全物理隔离！',
      });
    }
  });
}

// 3 & 4 & 5(part). 检查 src/agent-core/** 纯度、分层与安全规则
const PURE_AGENT_CORE_HOST_PATTERNS = [
  /^react(-native)?($|\/)/,
  /^@react-native/,
  /^expo(-|\/|$)/,
  /zustand/,
  /async-storage/,
];
const PURE_AGENT_CORE_REPO_PREFIXES = [
  'src/database',
  'src/ai',
  'src/im',
  'src/plugins',
  'src/components',
  'src/screens',
];
const AGENT_CORE_FORBIDDEN_REPO_PREFIXES = [
  'src/ai',
  'src/im',
  'src/plugins',
  'src/components',
  'src/screens',
];

const agentCoreFiles = getFilesRecursively(AGENT_CORE_DIR);
for (const file of agentCoreFiles) {
  const relPath = toPosixRelative(file);
  const isPureLayer =
    relPath.startsWith('src/agent-core/kernel/') || relPath.startsWith('src/agent-core/protocol/');
  const { imports, securityHits } = analyzeFileAst(file);

  for (const hit of securityHits) {
    if (hit.kind === 'direct fetch()') {
      if (!isPureLayer) continue; // transport/net facade lives outside pure kernel & protocol
      violations.push({
        file: relPath,
        line: hit.line,
        code: hit.code,
        reason: 'src/agent-core/{kernel,protocol} 严禁直接调用全局 fetch()！',
      });
      continue;
    }
    violations.push({
      file: relPath,
      line: hit.line,
      code: hit.code,
      reason: `src/agent-core 严禁使用危险动态代码原语 (${hit.kind})！`,
    });
  }

  for (const imp of imports) {
    if (imp.module === 'expo-secure-store') {
      violations.push({
        file: relPath,
        line: imp.line,
        code: imp.module,
        reason: 'src/agent-core 严禁直接导入 expo-secure-store，密钥必须经由宿主 AgentSecretStoreFacade 注入！',
      });
      continue;
    }
    const resolved = resolveRepoModulePath(file, imp.module);
    if (isPureLayer) {
      if (PURE_AGENT_CORE_HOST_PATTERNS.some((p) => p.test(imp.module))) {
        violations.push({
          file: relPath,
          line: imp.line,
          code: imp.module,
          reason: 'src/agent-core/{kernel,protocol} 必须保持零宿主依赖！',
        });
      }
      if (
        resolved &&
        PURE_AGENT_CORE_REPO_PREFIXES.some((prefix) => resolved === prefix || resolved.startsWith(`${prefix}/`))
      ) {
        violations.push({
          file: relPath,
          line: imp.line,
          code: `${imp.module} -> ${resolved}`,
          reason: 'src/agent-core/{kernel,protocol} 严禁引用 database / ai / im / plugins / UI！',
        });
      }
    } else if (
      resolved &&
      AGENT_CORE_FORBIDDEN_REPO_PREFIXES.some((prefix) => resolved === prefix || resolved.startsWith(`${prefix}/`))
    ) {
      violations.push({
        file: relPath,
        line: imp.line,
        code: `${imp.module} -> ${resolved}`,
        reason: 'src/agent-core 严禁静态导入业务或 UI 层（ai / im / plugins / components / screens）！',
      });
    }
  }
}

// 5 & 6. 检查 src/plugins/** 跨插件零互引与安全规则
const pluginFiles = getFilesRecursively(PLUGINS_DIR);
for (const file of pluginFiles) {
  const relPath = toPosixRelative(file);
  const isBootstrap = relPath === 'src/plugins/bootstrap.ts';
  const relUnderPlugins = relPath.slice('src/plugins/'.length);
  const pluginBucket = relUnderPlugins.includes('/') ? relUnderPlugins.split('/')[0] : null;
  const isLegacyRag = pluginBucket === 'rag';

  const { imports, securityHits } = analyzeFileAst(file);

  for (const hit of securityHits) {
    if (hit.kind !== 'direct fetch()') {
      violations.push({
        file: relPath,
        line: hit.line,
        code: hit.code,
        reason: `src/plugins 严禁使用危险动态代码原语 (${hit.kind})！`,
      });
    } else if (!isLegacyRag && !isBootstrap) {
      const allowed = pluginBucket && T0_PLUGIN_HOST_ALLOWLIST[pluginBucket];
      if (!allowed || !allowed.has('fetch')) {
        violations.push({
          file: relPath,
          line: hit.line,
          code: hit.code,
          reason: '插件严禁直接调用全局 fetch()，外联必须统一经由内核 ctx.net.fetch 出口！',
        });
      }
    }
  }

  for (const imp of imports) {
    const resolved = resolveRepoModulePath(file, imp.module);

    // 跨插件互引拦截（bootstrap.ts 除外）
    if (!isBootstrap && pluginBucket && resolved && resolved.startsWith('src/plugins/')) {
      const targetUnder = resolved.slice('src/plugins/'.length);
      const targetBucket = targetUnder.includes('/') ? targetUnder.split('/')[0] : null;
      if (targetBucket && targetBucket !== pluginBucket) {
        violations.push({
          file: relPath,
          line: imp.line,
          code: `${imp.module} -> ${resolved}`,
          reason: `插件 "${pluginBucket}" 严禁直接导入另一个插件 "${targetBucket}"，必须通过微内核事件/服务解耦！`,
        });
      }
    }

    // 安全直连宿主拦截（存量 src/plugins/rag 与 bootstrap.ts 豁免）
    if (!isLegacyRag && !isBootstrap) {
      const allowed = pluginBucket && T0_PLUGIN_HOST_ALLOWLIST[pluginBucket];
      if (imp.module === 'expo-secure-store') {
        violations.push({
          file: relPath,
          line: imp.line,
          code: imp.module,
          reason: '插件严禁直接导入 expo-secure-store，密钥必须通过 SecretStore facade 访问！',
        });
      } else if (imp.module === 'expo-sqlite' && !(allowed && allowed.has('sqlite'))) {
        violations.push({
          file: relPath,
          line: imp.line,
          code: imp.module,
          reason: '插件严禁直接导入 expo-sqlite！',
        });
      } else if (imp.module === 'expo/fetch' && !(allowed && allowed.has('fetch'))) {
        violations.push({
          file: relPath,
          line: imp.line,
          code: imp.module,
          reason: '插件严禁直接导入 expo/fetch，外联必须经由内核 ctx.net.fetch！',
        });
      } else if (
        (imp.module === 'expo-linking' ||
          (imp.module === 'react-native' && imp.namedImports.includes('Linking'))) &&
        !(allowed && allowed.has('linking'))
      ) {
        violations.push({
          file: relPath,
          line: imp.line,
          code: imp.module,
          reason: '插件严禁直接导入 Linking 打开外部链接！',
        });
      } else if (
        resolved &&
        (resolved === 'src/database' || resolved.startsWith('src/database/')) &&
        !(allowed && allowed.has('database'))
      ) {
        violations.push({
          file: relPath,
          line: imp.line,
          code: `${imp.module} -> ${resolved}`,
          reason: '插件严禁直接访问 src/database，须经 Host Facade 或登记 T0 白名单！',
        });
      }
    }
  }
}

if (violations.length > 0) {
  console.error('\x1b[31m[架构与安全隔离门禁检查失败] 发现物理隔离边界或安全策略违规：\x1b[0m');
  violations.forEach((v) => {
    console.error(`- ${v.file}:${v.line} -> ${v.code}`);
    console.error(`  原因: ${v.reason}`);
  });
  process.exit(1);
} else {
  console.log(
    `\x1b[32m✔ [架构与安全隔离门禁通过] im(${imFiles.length}, 历史白名单放行 ${legacyImAllowCount}), ai(${aiFiles.length}), agent-core(${agentCoreFiles.length}), plugins(${pluginFiles.length}) 均符合边界规约。\x1b[0m`
  );
  process.exit(0);
}
