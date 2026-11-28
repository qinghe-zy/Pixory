const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const { CordisSpaceKernel } = loadTsModule('src/agent-core/index.ts');
const {
  UniversalDocxZipAdapter,
} = loadTsModule('src/services/sandbox/docx/docxZipAdapter.ts');
const {
  DocxDriver,
  buildMinimalDocxBytes,
  validateDocumentXmlStructure,
} = loadTsModule('src/services/sandbox/drivers/docxDriver.ts');
const { MarkdownDriver } = loadTsModule('src/services/sandbox/drivers/markdownDriver.ts');
const { NodeVfsStorageDriver } = loadTsModule('src/services/agent/vfs/vfsStorageDriver.ts');
const { VfsWorkspaceManager } = loadTsModule('src/services/agent/vfs/vfsWorkspace.ts');
const { AgentOrchestrator } = loadTsModule('src/services/agent/orchestrator/agentOrchestrator.ts');
const { createDocumentOpsPlugin } = loadTsModule('src/plugins/document-ops/index.ts');
const {
  buildNormalChatPrompt,
  buildMaterialBoundPrompt,
  STABLE_INTERACTIVE_GIFT_POLICY,
  STABLE_INTERACTIVE_GIFT_POLICY_AGENT_DOC,
} = loadTsModule('src/ai/promptBuilder.ts');

class AsyncSqliteDb {
  constructor() {
    this.db = new DatabaseSync(':memory:');
    this.db.exec(`
      CREATE TABLE agent_runs (
        id TEXT PRIMARY KEY,
        threadId TEXT,
        docUri TEXT NOT NULL,
        status TEXT NOT NULL,
        totalSteps INTEGER NOT NULL DEFAULT 0,
        currentCheckpointId TEXT,
        vfsRootHash TEXT,
        space TEXT NOT NULL,
        createdAt INTEGER NOT NULL,
        updatedAt INTEGER NOT NULL
      );
      CREATE TABLE agent_step_checkpoints (
        id TEXT PRIMARY KEY,
        runId TEXT NOT NULL,
        stepIndex INTEGER NOT NULL,
        toolName TEXT NOT NULL,
        toolArgsJson TEXT NOT NULL,
        toolResultJson TEXT NOT NULL,
        vfsTreeHash TEXT NOT NULL,
        manifestJson TEXT NOT NULL,
        status TEXT NOT NULL,
        createdAt INTEGER NOT NULL
      );
    `);
  }
  async execAsync(sql) {
    this.db.exec(sql);
  }
  async runAsync(sql, ...params) {
    const bind = params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
    return this.db.prepare(sql).run(...bind);
  }
  async getFirstAsync(sql, ...params) {
    const bind = params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
    return this.db.prepare(sql).get(...bind) ?? null;
  }
  async getAllAsync(sql, ...params) {
    const bind = params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
    return this.db.prepare(sql).all(...bind);
  }
  close() {
    this.db.close();
  }
}

test('DH-01: AgentOrchestrator 真 CAS 检查点 + doc_undo 逐字节回滚且原件零修改', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pixory-dh01-'));
  const db = new AsyncSqliteDb();
  try {
    const sourcePath = path.join(tmpDir, 'assets', 'originals', 'contract.md');
    fs.mkdirSync(path.dirname(sourcePath), { recursive: true });
    const originalText = '# 合同正文\n\n第一条：甲方应按约定交付首批货款 500万元。\n\n第二条：违约责任按 30天 计算。';
    fs.writeFileSync(sourcePath, originalText, 'utf8');

    const storageDriver = new NodeVfsStorageDriver(path.join(tmpDir, 'vfs_root'));
    const workspace = new VfsWorkspaceManager(undefined, storageDriver);
    const orchestrator = new AgentOrchestrator({ vfsWorkspace: workspace, storageDriver });

    const runId = 'run_dh_01';
    const init = await workspace.initWorkspace({
      runId,
      sourceDocUri: sourcePath,
      space: 'normal',
      db,
    });
    assert.ok(init.initialCheckpoint.id);

    const mdDriver = new MarkdownDriver();
    const skeletons = await mdDriver.inspectSkeleton(originalText);
    const targetBlock = skeletons.find((s) => s.previewText.includes('500万元'));
    assert.ok(targetBlock);

    const patchOutcome = await orchestrator.executeTool(
      {
        runId,
        stepIndex: 1,
        documentUri: sourcePath,
        currentContent: originalText,
        skeletons,
        space: 'normal',
        virtualPath: 'contract.md',
        db,
      },
      'doc_batch_patch',
      {
        hunks: [
          {
            targetBlockId: targetBlock.blockId,
            search: '500万元',
            replace: '800万元',
            trackChanges: false,
          },
        ],
      },
    );

    assert.equal(patchOutcome.result.success, true);
    assert.ok(patchOutcome.checkpointId);
    assert.ok(String(patchOutcome.newContent).includes('800万元'));
    assert.ok(patchOutcome.result.updatedBlockIdMap[targetBlock.blockId]);
    assert.equal(fs.readFileSync(sourcePath, 'utf8'), originalText, '原件文件必须保持零修改');

    const undoOutcome = await orchestrator.executeTool(
      {
        runId,
        stepIndex: 2,
        documentUri: sourcePath,
        currentContent: patchOutcome.newContent,
        skeletons: patchOutcome.newSkeletons,
        space: 'normal',
        virtualPath: 'contract.md',
        db,
      },
      'doc_undo',
      { checkpointId: init.initialCheckpoint.id },
    );

    assert.equal(undoOutcome.result.success, true);
    assert.equal(undoOutcome.newContent, originalText);
    const diskWorkspaceBytes = await workspace.getWorkspaceFile(runId, 'contract.md', 'normal');
    assert.equal(Buffer.from(diskWorkspaceBytes).toString('utf8'), originalText);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('DH-02: UniversalDocxZipAdapter 纯 JS 跨端创建/扫描/修补/重构 .docx 且包含写后结构自检与邻近上下文', async () => {
  const docxBytes = await buildMinimalDocxBytes('测试报告', [
    '第一章 项目背景与目标',
    '核心预算为 120万元，工期 45天。',
    '第三章 交付清单与验收标准',
  ]);

  const zipAdapter = new UniversalDocxZipAdapter();
  const driver = new DocxDriver(zipAdapter);

  const skeletons = await driver.inspectSkeleton(docxBytes);
  assert.equal(skeletons.length, 3);

  const budgetBlock = skeletons[1];
  const patchRes = await driver.applyPatchBatch(
    docxBytes,
    [
      {
        targetBlockId: budgetBlock.blockId,
        search: '120万元',
        replace: '200万元',
        trackChanges: false,
      },
    ],
    { atomic: true, skeleton: skeletons },
  );

  assert.equal(patchRes.appliedCount, 1);
  assert.equal(patchRes.validationPassed, true);
  assert.ok(patchRes.newBytes instanceof Uint8Array);
  assert.ok(patchRes.updatedBlockIdMap[budgetBlock.blockId]);

  const blocksAfter = await driver.readBlocks(patchRes.newBytes, [
    patchRes.updatedBlockIdMap[budgetBlock.blockId],
  ]);
  assert.ok(Object.values(blocksAfter).some((txt) => txt.includes('200万元')));

  // 失配自愈返回 neighborContext
  const missRes = await driver.applyPatchBatch(
    docxBytes,
    [{ targetBlockId: budgetBlock.blockId, search: '不存在的字段', replace: 'x' }],
    { atomic: true, skeleton: skeletons },
  );
  assert.equal(missRes.appliedCount, 0);
  assert.ok(missRes.diagnostics[0].neighborContext);
  assert.ok(missRes.diagnostics[0].neighborContext.currentText.includes('120万元'));
  assert.ok(missRes.diagnostics[0].neighborContext.prevBlockPreview.includes('项目背景'));

  // XML 写后合法性自检：识别不闭合标签和表格跨度不守恒
  const brokenTagCheck = validateDocumentXmlStructure(
    '<w:document><w:body><w:p><w:r><w:t>abc</w:t></w:r></w:body></w:document>',
  );
  assert.equal(brokenTagCheck.valid, false);
  assert.ok(brokenTagCheck.errors.some((e) => e.includes('w:p')));

  const brokenTableCheck = validateDocumentXmlStructure(
    '<w:document><w:body><w:tbl><w:tr><w:tc><w:p/></w:tc><w:tc><w:p/></w:tc></w:tr><w:tr><w:tc><w:p/></w:tc></w:tr></w:tbl></w:body></w:document>',
  );
  assert.equal(brokenTableCheck.valid, false);
  assert.ok(brokenTableCheck.errors.some((e) => e.includes('表格')));
});

test('DH-03: document-ops 插件 doc_search CJK 检索、doc_create 隔离原件路径与热插拔边界', async () => {
  const kernel = new CordisSpaceKernel('normal');
  await kernel.registerPlugin(createDocumentOpsPlugin());

  const execCtx = {
    runId: 'run_doc_plugin_1',
    stepIndex: 1,
    callId: 'c1',
    space: 'normal',
    threadId: 'th_1',
    profileId: 'long_chat',
    signal: new AbortController().signal,
    taintLevel: 0,
  };

  const mdContent = [
    '# 采购协议',
    '',
    '第一条：首批采购金额为 500万元，结算周期为 30天。',
    '',
    '第二条：验收通过后一次性放款。',
  ].join('\n');

  const inspectTool = kernel.getToolByName('doc_inspect');
  const inspectOut = await inspectTool.execute({ documentUri: 'vfs://agreement.md', content: mdContent }, execCtx);
  assert.equal(inspectOut.ok, true);

  const searchTool = kernel.getToolByName('doc_search');
  const searchOut = await searchTool.execute({ documentUri: 'vfs://agreement.md', query: '500万元' }, execCtx);
  assert.equal(searchOut.ok, true);
  assert.ok(searchOut.llmContent.includes('500万元'));

  const createTool = kernel.getToolByName('doc_create');
  const forbiddenCreate = await createTool.execute(
    { fileName: 'assets/originals/hack.md', format: 'md', content: 'bad' },
    execCtx,
  );
  assert.equal(forbiddenCreate.ok, false);
  assert.equal(forbiddenCreate.error.code, 'DOC_CREATE_FAILED');

  const docxCreate = await createTool.execute(
    { fileName: 'report.docx', format: 'docx', content: '第一行内容\n第二行内容', title: '月度总结' },
    execCtx,
  );
  assert.equal(docxCreate.ok, true);
  assert.equal(docxCreate.artifacts[0].kind, 'document');
  assert.ok(docxCreate.uiPayload.bytesWritten > 100);
});

test('DH-04: promptBuilder 在 agentDocumentToolsActive 开关关闭时保持基线逐字节一致，开启时移除 DOCUMENT_PATCH 提示', () => {
  const baseInput = {
    chatMode: 'companion',
    memoryEpoch: 'epoch_1',
    systemPrompt: '你是温和的伙伴。',
    userMessage: '帮我改一下这份合同',
  };
  const legacyPrompt = buildNormalChatPrompt(baseInput);
  const explicitOffPrompt = buildNormalChatPrompt({ ...baseInput, agentDocumentToolsActive: false });
  assert.equal(legacyPrompt.system, explicitOffPrompt.system);
  assert.ok(legacyPrompt.system.includes('[DOCUMENT_PATCH:'));
  assert.ok(legacyPrompt.system.includes(STABLE_INTERACTIVE_GIFT_POLICY));

  const agentDocPrompt = buildNormalChatPrompt({ ...baseInput, agentDocumentToolsActive: true });
  assert.equal(agentDocPrompt.system.includes('[DOCUMENT_PATCH:'), false);
  assert.ok(agentDocPrompt.system.includes(STABLE_INTERACTIVE_GIFT_POLICY_AGENT_DOC));

  const materialPrompt = buildMaterialBoundPrompt({
    chatMode: 'knowledge',
    memoryEpoch: 'epoch_1',
    editablePrompt: '你是文档助理。',
    contextSummary: '摘要',
    snippets: [],
    agentDocumentToolsActive: true,
    userMessage: '修改报告',
  });
  assert.equal(materialPrompt.system.includes('[DOCUMENT_PATCH:'), false);
  assert.ok(materialPrompt.system.includes('doc_batch_patch'));
});
