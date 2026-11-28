const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');

// Helper to compile TypeScript module in memory
function loadTsModule(relativePath) {
  const fullPath = path.join(root, relativePath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      esModuleInterop: true,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const mod = { exports: {} };
  const fn = new Function('module', 'exports', 'require', '__dirname', '__filename', compiled);
  fn(mod, mod.exports, (id) => {
    if (id.startsWith('.')) {
      const resolved = path.resolve(path.dirname(fullPath), id);
      const tsFile = resolved.endsWith('.ts') ? resolved : `${resolved}.ts`;
      if (fs.existsSync(tsFile)) {
        return loadTsModule(path.relative(root, tsFile));
      }
    }
    return require(id);
  }, path.dirname(fullPath), fullPath);
  return mod.exports;
}

test('1. shouldUseAgentRuntime 路由单测：系统管家与文件传输助手严禁挂载 Agent', () => {
  const agentBridgeSrc = fs.readFileSync(path.join(root, 'src/ai/agentChatBridge.ts'), 'utf8');
  const chatServiceSrc = fs.readFileSync(path.join(root, 'src/ai/aiChatService.ts'), 'utf8');

  // 源码静态断言
  assert.ok(
    agentBridgeSrc.includes('if (isFileTransferThread(thread.id) || isSystemAssistantThread(thread.id))'),
    'shouldUseAgentRuntime 必须同时排除 isFileTransferThread 与 isSystemAssistantThread'
  );
  assert.ok(
    chatServiceSrc.includes('isSystemAssistantThread(input.thread.id) && useAgentRuntime'),
    'aiChatService 必须包含系统管家会话严禁挂载 Agent 运行时的硬断言'
  );

  // 逻辑执行断言
  const { isSystemAssistantThread, isFileTransferThread, SYSTEM_ASSISTANT_THREAD_ID, FILE_TRANSFER_THREAD_ID } =
    loadTsModule('src/ai/systemAssistant/capabilityProfile.ts');

  assert.strictEqual(isSystemAssistantThread(SYSTEM_ASSISTANT_THREAD_ID), true);
  assert.strictEqual(isFileTransferThread(FILE_TRANSFER_THREAD_ID), true);
  assert.strictEqual(isSystemAssistantThread('normal-companion-thread-1'), false);
  assert.strictEqual(isFileTransferThread('normal-companion-thread-1'), false);
});

test('2. 系统管家端到端协议与历史迁移测试：流式标签隐形拦截与生成中文档防误杀', async () => {
  const { SystemAssistantProtocol } = loadTsModule('src/ai/systemAssistant/systemAssistantProtocol.ts');
  const { migrateSystemAssistantHistory } = loadTsModule('src/ai/systemAssistant/systemAssistantHistory.ts');

  // 2.1 模拟带 <system_action> 的流式分块输出
  const protocol = new SystemAssistantProtocol();
  const chunk1 = '好的，马上为您打开回收站：\n<system_action ';
  const chunk2 = 'type="navigate" route="recycle_bin" />';
  const chunk3 = '\n请稍候。';

  const visible1 = protocol.push(chunk1);
  const visible2 = protocol.push(chunk2);
  const visible3 = protocol.push(chunk3);
  const visibleTail = protocol.finish();

  const totalVisible = visible1 + visible2 + visible3 + visibleTail;

  assert.ok(!totalVisible.includes('<system_action'), '输出正文严禁包含 <system_action 标签');
  assert.ok(!totalVisible.includes('navigate'), '输出正文严禁包含动作内部属性');
  assert.strictEqual(protocol.actions.length, 1, '协议层必须准确提取出 1 个系统动作');
  assert.strictEqual(protocol.actions[0].type, 'navigate');
  assert.strictEqual(protocol.actions[0].route, 'trash');

  // 2.2 历史迁移防并发误杀：正在生成中的消息绝不标记为 expired
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT, updatedAt TEXT);
    CREATE TABLE ai_messages (id TEXT PRIMARY KEY, threadId TEXT, role TEXT, status TEXT, content TEXT, reasoningText TEXT, createdAt TEXT);
    CREATE TABLE ai_message_versions (id TEXT PRIMARY KEY, threadId TEXT, role TEXT, content TEXT, reasoningText TEXT);
    CREATE VIRTUAL TABLE ai_message_fts USING fts5(id UNINDEXED, threadId UNINDEXED, content);
    CREATE VIRTUAL TABLE ai_message_version_fts USING fts5(id UNINDEXED, content);
    CREATE TABLE ai_threads (id TEXT PRIMARY KEY, roleSnapshotJson TEXT);
  `);

  const db = {
    getFirstAsync: async (sql, ...args) => sqlite.prepare(sql).get(...args),
    getAllAsync: async (sql, ...args) => sqlite.prepare(sql).all(...args),
    runAsync: async (sql, ...args) => sqlite.prepare(sql).run(...args),
    withTransactionAsync: async (callback) => {
      sqlite.exec('BEGIN');
      try {
        await callback();
        sqlite.exec('COMMIT');
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
    },
  };

  // 插入一条 status='generating' 的流式中途消息
  sqlite.prepare(`
    INSERT INTO ai_messages (id, threadId, role, status, content, createdAt)
    VALUES ('msg-generating', 'pixory-system-assistant', 'assistant', 'generating', '正在处理\n<system_action type="navigate" route="recycle_bin" />', '2026-11-23T12:00:00Z')
  `).run();

  // 插入一条 status='completed' 的历史未确认遗留消息
  sqlite.prepare(`
    INSERT INTO ai_messages (id, threadId, role, status, content, createdAt)
    VALUES ('msg-completed', 'pixory-system-assistant', 'assistant', 'completed', '历史遗留\n<system_action type="navigate" route="recycle_bin" />', '2026-11-23T11:00:00Z')
  `).run();

  await migrateSystemAssistantHistory(db, 'normal');

  // 验证 msg-generating 绝不生成 expired 任务
  const generatingTask = sqlite.prepare('SELECT value FROM app_settings WHERE key = ?').get('systemAssistantTask:v1:msg-generating');
  assert.strictEqual(generatingTask, undefined, '生成中的消息严禁被迁移逻辑抢占生成 expired 任务');

  // 验证 msg-completed 正常归档为 expired 历史任务
  const completedTaskRow = sqlite.prepare('SELECT value FROM app_settings WHERE key = ?').get('systemAssistantTask:v1:msg-completed');
  assert.ok(completedTaskRow, '已完成的历史消息应生成任务快照');
  const task = JSON.parse(completedTaskRow.value);
  assert.strictEqual(task.status, 'expired', '未确认的历史遗留动作应标记为 expired');
});

test('3. 虚拟切片保卡与排版测试：25 行长文后置沙箱卡片绝不被切除', () => {
  const contentSrc = fs.readFileSync(path.join(root, 'src/components/ai/AiMessageContent.tsx'), 'utf8');

  // 验证虚拟切片在遇到独立制品时无论累积行数是否超标均坚决保留
  assert.ok(contentSrc.includes('subset.push(block)'), '虚拟切片中遇到独立制品直接保留完整 block');
  assert.ok(contentSrc.includes('truncatedNoticeWrap'), '必须包含长文截断与卡片间的过渡提示容器');
  assert.ok(contentSrc.includes('展开上方折叠内容'), '必须包含“展开上方折叠内容”折叠提示词');

  // 逻辑模拟：构造 25 行正文 + 1 个 HTML 制品代码块
  const { detectStandaloneArtifactCandidate } = loadTsModule('src/services/sandbox/sandboxDetector.ts');

  const prose25Lines = Array.from({ length: 25 }, (_, i) => `这是正文第 ${i + 1} 行描述内容。`).join('\n');
  const artifactHtml = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>星际穿梭小游戏</title>
  <style>
    body { margin: 0; background: #000; overflow: hidden; }
    canvas { width: 100%; height: 100%; }
  </style>
</head>
<body>
  <canvas id="c" width="360" height="360"></canvas>
  <script>
    console.log("running interactive game loop");
  </script>
</body>
</html>`;

  const blocks = [
    { type: 'paragraph', text: prose25Lines },
    { type: 'code', text: artifactHtml, language: 'html' },
  ];

  // 模拟 AiMessageContent 的两阶段保卡虚拟切片核心算法
  const isFolded = true;
  const subset = [];
  let linesAccumulated = 0;
  let proseTruncated = false;
  let truncatedBeforeCard = false;

  for (const block of blocks) {
    if (block.type === 'code') {
      const candidate = detectStandaloneArtifactCandidate(block.text, block.language);
      if (candidate) {
        if (proseTruncated) {
          truncatedBeforeCard = true;
        }
        subset.push(block);
        linesAccumulated += 2;
        continue;
      }
    }

    if (linesAccumulated >= 14) {
      proseTruncated = true;
      continue;
    }

    if (block.type === 'paragraph') {
      const lines = block.text.split('\n').length;
      const remainingLines = Math.max(1, 14 - linesAccumulated);
      const slicedText = lines > remainingLines ? block.text.split('\n').slice(0, remainingLines).join('\n') : block.text;
      subset.push({ ...block, text: slicedText });
      linesAccumulated += Math.min(lines, remainingLines);
      if (lines > remainingLines) proseTruncated = true;
    }
  }

  // 断言：正文被切成 14 行，但制品代码块依然完整存在于 subset 中
  assert.strictEqual(subset.length, 2, '切片结果必须同时包含被截断的正文与完整的沙箱卡片');
  assert.strictEqual(subset[0].text.split('\n').length, 14, '正文应被截断为前 14 行');
  assert.strictEqual(subset[1].type, 'code', '第 2 个 block 必须为完整的沙箱代码块');
  assert.strictEqual(truncatedBeforeCard, true, '卡片前存在截断正文时必须触发截断提示标志');
});

test('4. 流式 / 静态解析单轨一致性测试：围栏代码与裸 HTML 跨生命周期 100% 深度一致', () => {
  const { parseStreamingArtifactSegments } = loadTsModule('src/services/sandbox/streamingArtifactSplitter.ts');

  // Case A: 带 Markdown 围栏的代码块
  const fencedMessage = `为你准备好了交互组件：
\`\`\`html
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>时钟罗盘</title>
  <style>
    body { margin: 0; background: #0f172a; color: #fff; }
    #clock { font-size: 24px; text-align: center; }
  </style>
</head>
<body>
  <div id="clock">12:00:00</div>
  <script>
    console.log("running clock");
  </script>
</body>
</html>
\`\`\`
点击全屏可以体验交互效果。`;

  const fencedStream = parseStreamingArtifactSegments(fencedMessage, true);
  const fencedSettled = parseStreamingArtifactSegments(fencedMessage, false);

  assert.strictEqual(fencedStream.hasArtifact, true);
  assert.strictEqual(fencedSettled.hasArtifact, true);
  assert.strictEqual(fencedStream.preText, fencedSettled.preText, '围栏代码前置引导语必须一致');
  assert.strictEqual(fencedStream.artifact.code, fencedSettled.artifact.code, '围栏代码制品源码必须一致');
  assert.strictEqual(fencedStream.artifact.title, fencedSettled.artifact.title, '制品标题提取必须一致');
  assert.strictEqual(fencedStream.artifact.language, fencedSettled.artifact.language, '语言类型必须一致');
  assert.strictEqual(fencedStream.postText, fencedSettled.postText, '后置说明文本必须一致');

  // Case B: 裸 HTML 格式输出（无 ```html 围栏）
  const bareHtmlMessage = `为你准备的裸 HTML 应用：
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>纯净画布</title>
  <style>
    body { margin: 0; background: #fff; }
    canvas { display: block; border: 1px solid #ccc; }
  </style>
</head>
<body>
  <canvas width="300" height="300"></canvas>
  <script>
    console.log("ready");
  </script>
</body>
</html>
祝你玩得愉快！`;

  const bareStream = parseStreamingArtifactSegments(bareHtmlMessage, true);
  const bareSettled = parseStreamingArtifactSegments(bareHtmlMessage, false);

  assert.strictEqual(bareStream.hasArtifact, true);
  assert.strictEqual(bareSettled.hasArtifact, true);
  assert.strictEqual(bareStream.preText, bareSettled.preText, '裸 HTML 前置引导语必须一致');
  assert.strictEqual(bareStream.artifact.code, bareSettled.artifact.code, '裸 HTML 制品源码必须一致');
  assert.strictEqual(bareStream.artifact.title, bareSettled.artifact.title, '裸 HTML 制品标题提取必须一致');
  assert.strictEqual(bareStream.artifact.language, 'html');
  assert.strictEqual(bareStream.postText, bareSettled.postText, '裸 HTML 后置交待文本必须一致');
});

test('5. 源码查看与沙箱全屏交互 initialTab 全链路贯通测试', () => {
  const viewfinderSrc = fs.readFileSync(path.join(root, 'src/components/ai/AiSandboxArtifactViewfinder.tsx'), 'utf8');
  const chatScreenSrc = fs.readFileSync(path.join(root, 'src/screens/AiChatScreen.tsx'), 'utf8');
  const modalSrc = fs.readFileSync(path.join(root, 'src/components/common/AiSandboxViewerModal.tsx'), 'utf8');

  // 1. 取景框查看源码按钮必须透传 initialTab: 'code'
  assert.ok(viewfinderSrc.includes("initialTab: 'code'"), '取景框查看源码必须传递 initialTab: code');

  // 2. AiChatScreen 状态与 handleOpenSandbox 必须持久化并向下透传 initialTab
  assert.ok(chatScreenSrc.includes("initialTab?: 'preview' | 'code'"), 'AiChatScreen 状态必须包含 initialTab 字段');
  assert.ok(chatScreenSrc.includes('initialTab={sandboxViewerState?.initialTab}'), 'AiChatScreen 挂载 AiSandboxViewerModal 必须传递 initialTab');

  // 3. AiSandboxViewerModal 必须响应 initialTab 并同步激活状态
  assert.ok(modalSrc.includes("initialTab === 'code' || initialTab === 'source' ? 'source' : 'preview'"), '沙箱模态窗必须根据 initialTab 正确激活 source 源码 Tab');
});

test('6. 协调器平滑接管与安全注销测试：单调 Token 机制与流式属性完整性', () => {
  const { ActiveSandboxArtifactManager } = loadTsModule('src/components/ai/activeSandboxArtifactManager.ts');
  const manager = new ActiveSandboxArtifactManager();

  let collapseNotifiedCount = 0;
  let lastActiveId = null;
  manager.subscribe((activeId) => {
    lastActiveId = activeId;
    if (activeId === null) collapseNotifiedCount++;
  });

  // 6.1 流式生成阶段注册
  const token1 = manager.claimActive('msg-1:artifact-0');
  assert.strictEqual(manager.getActiveId(), 'msg-1:artifact-0');
  assert.strictEqual(lastActiveId, 'msg-1:artifact-0');

  // 6.2 流式结束静态卡片平滑接管同 key 业务实体（单调递增 Token）
  const token2 = manager.claimActive('msg-1:artifact-0');
  assert.strictEqual(token2 > token1, true, '静态接管必须分配单调递增的新 Token');
  assert.strictEqual(manager.getActiveId(), 'msg-1:artifact-0');

  // 6.3 旧组件延迟卸载 cleanup：尝试释放已经失效的旧 Token 1
  manager.releaseActive('msg-1:artifact-0', token1);
  assert.strictEqual(manager.getActiveId(), 'msg-1:artifact-0', '旧实例的失效 Token 绝对不可注销新实例活跃态');
  assert.strictEqual(collapseNotifiedCount, 0, '旧实例注销不可发送被动收拢广播');

  // 6.4 新组件主动收拢时才允许释放 Token 2
  manager.releaseActive('msg-1:artifact-0', token2);
  assert.strictEqual(manager.getActiveId(), null, '有效 Token 才能成功注销活跃态');
  assert.strictEqual(collapseNotifiedCount, 1, '有效释放才触发广播');

  // 6.5 流式属性全链路穿透静态断言
  const contentSrc = fs.readFileSync(path.join(root, 'src/components/ai/AiMessageContent.tsx'), 'utf8');
  const streamTextSrc = fs.readFileSync(path.join(root, 'src/components/ai/AiStreamingMessageText.tsx'), 'utf8');
  const bubbleSrc = fs.readFileSync(path.join(root, 'src/components/ai/AiMessageBubble.tsx'), 'utf8');

  assert.ok(contentSrc.includes('streaming={streaming}'), 'AiMessageContent 必须向取景框与小卡片透传 streaming 属性');
  assert.ok(contentSrc.includes('(isLatestMessage || streaming)'), 'AiMessageContent 在流式期间必须视作最新活跃卡片');
  assert.ok(streamTextSrc.includes('isLatestMessage'), 'AiStreamingMessageText 必须向 AiMessageContent 透传 isLatestMessage');
  assert.ok(bubbleSrc.includes('isLatestMessage={isLatestMessage}'), 'AiMessageBubble 流式分支必须向 AiMessageContent 透传 isLatestMessage');
});
