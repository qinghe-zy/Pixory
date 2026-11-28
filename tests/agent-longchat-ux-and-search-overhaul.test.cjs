const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const { runMigrations } = loadTsModule('src/database/db.ts');
const schema = loadTsModule('src/database/schema.ts');
const { aiThreadRepository } = loadTsModule('src/database/repositories/aiThreadRepository.ts');
const {
  buildRecentRunsLedgerContext,
  decideToolExecution,
  DEFAULT_SESSION_PROFILES,
  CordisSpaceKernel,
} = loadTsModule('src/agent-core/index.ts');
const {
  createWebSearchPlugin,
  parseBingRssXml,
} = loadTsModule('src/plugins/web-search/index.ts');
const { createAgentSecretStoreFacade } = loadTsModule('src/services/agent/host/agentSecretStoreFacade.ts');
const { assembleSandboxHtml, buildSandboxAssembly } = loadTsModule('src/services/sandbox/sandboxAssembler.ts');

function createSqliteAdapter(db) {
  return {
    async execAsync(sql) {
      db.exec(sql);
    },
    async runAsync(sql, ...params) {
      return db.prepare(sql).run(...params);
    },
    async getFirstAsync(sql, ...params) {
      return db.prepare(sql).get(...params) ?? null;
    },
    async getAllAsync(sql, ...params) {
      return db.prepare(sql).all(...params);
    },
    async withTransactionAsync(fn) {
      db.exec('BEGIN IMMEDIATE');
      try {
        await fn();
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
  };
}

test('LC-01: Schema V80 新增 webSearchEnabled 默认开启且线程仓库持久化生效', async () => {
  assert.equal(schema.DATABASE_VERSION >= 80, true);
  assert.match(schema.MIGRATION_STATEMENTS_V80, /webSearchEnabled INTEGER NOT NULL DEFAULT 1/);

  const rawDb = new DatabaseSync(':memory:');
  const db = createSqliteAdapter(rawDb);
  await runMigrations(db, 'normal');

  const created = await aiThreadRepository.createThread(db, {
    id: 'thr_lc_01',
    space: 'normal',
    contextType: 'normal',
    title: '联网记忆测试',
    titleStatus: 'fallback',
    systemPrompt: null,
  });
  assert.equal(created.webSearchEnabled, true);

  const toggled = await aiThreadRepository.updateThread(db, 'thr_lc_01', { webSearchEnabled: false });
  assert.equal(toggled?.webSearchEnabled, false);

  const reloaded = await aiThreadRepository.findThreadById(db, 'thr_lc_01');
  assert.equal(reloaded?.webSearchEnabled, false);
  rawDb.close();
});

test('LC-02: buildRecentRunsLedgerContext 剔除失败/中断检索记录，防止重生成污染模型记忆', () => {
  const ledger = buildRecentRunsLedgerContext([
    {
      id: 'run_failed_search',
      schemaVersion: 1,
      space: 'normal',
      threadId: 't1',
      messageId: 'm_fail',
      profileId: 'long_chat',
      contextMode: 'general',
      status: 'completed',
      taintLevel: 0,
      steps: [
        {
          id: 's1',
          index: 0,
          kind: 'tool_call',
          status: 'failed',
          toolName: 'web_search',
          argsSummary: '宿迁天气',
          errorMessage: 'SEARCH_UNAVAILABLE',
          startedAt: '2026-11-24T10:00:00Z',
        },
      ],
      citations: [],
      artifacts: [],
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, stepsCount: 1 },
      createdAt: '2026-11-24T10:00:00Z',
      updatedAt: '2026-11-24T10:00:01Z',
    },
    {
      id: 'run_ok_artifact',
      schemaVersion: 1,
      space: 'normal',
      threadId: 't1',
      messageId: 'm_ok',
      profileId: 'long_chat',
      contextMode: 'general',
      status: 'completed',
      taintLevel: 0,
      steps: [
        {
          id: 's2',
          index: 0,
          kind: 'tool_call',
          status: 'completed',
          toolName: 'doc_create',
          argsSummary: 'plan.md',
          resultSummary: '已创建文档',
          startedAt: '2026-11-24T10:01:00Z',
        },
      ],
      citations: [],
      artifacts: [{ id: 'art_1', kind: 'document', title: 'plan.md', uri: 'file:///plan.md' }],
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, stepsCount: 1 },
      createdAt: '2026-11-24T10:01:00Z',
      updatedAt: '2026-11-24T10:01:05Z',
    },
  ]);

  assert.equal(ledger.includes('SEARCH_UNAVAILABLE'), false, '失败检索严禁进入台账污染后续重生成');
  assert.equal(ledger.includes('web_search'), false);
  assert.equal(ledger.includes('doc_create'), true);
});

test('LC-03: DeepSeek /v1/tools/search 对齐官方入参、site_name/site_icon/date 提取、rerank 过滤及 RSS/Wiki 降级', async () => {
  const secretStore = createAgentSecretStoreFacade({
    async getItemAsync(k) {
      return k.includes('normal.web-search.deepseek_api_key') ? 'sk-ds-test' : null;
    },
    async setItemAsync() {},
    async deleteItemAsync() {},
  });

  const capturedBodies = [];
  const net = {
    async fetch(url, opts) {
      if (String(url).includes('/v1/tools/search')) {
        capturedBodies.push(JSON.parse(String(opts.body)));
        return {
          ok: true,
          status: 200,
          url: String(url),
          headers: { 'content-type': 'application/json' },
          bodyText: JSON.stringify({
            results: [
              {
                title: '宿迁今日天气预报',
                url: 'https://www.weather.com.cn/weather/101191301.shtml',
                snippet: '晴 9°C / 1°C 东北风微风',
                site_name: '中央气象台',
                site_icon: 'https://www.weather.com.cn/favicon.ico',
                date: '2026-11-24',
                rerank_score: 0.92,
              },
              {
                title: '低相关广告噪音',
                url: 'https://spam.example.com/ad',
                snippet: '低置信噪声结果',
                rerank_score: 0.05,
              },
            ],
          }),
          truncated: false,
        };
      }
      throw new Error(`Unexpected url ${url}`);
    },
  };

  const kernel = new CordisSpaceKernel({ space: 'normal' });
  kernel.provide('agent.net', net);
  kernel.provide('agent.secrets', secretStore);
  await kernel.registerPlugin(createWebSearchPlugin(), { enabled: true, config: { provider: 'auto' } });

  const searchTool = kernel.getToolByName('web_search');
  assert.ok(searchTool);

  const out = await searchTool.execute(
    { query: '宿迁天气', maxResults: 8 },
    {
      runId: 'r1',
      stepIndex: 0,
      callId: 'c1',
      space: 'normal',
      threadId: 't1',
      profileId: 'long_chat',
      signal: new AbortController().signal,
      taintLevel: 0,
      oriQuestion: '宿迁今天冷不冷',
    },
  );

  assert.equal(out.ok, true);
  assert.equal(capturedBodies.length, 1);
  assert.equal(capturedBodies[0].count, 8);
  assert.equal(capturedBodies[0].need_content, false);
  assert.equal(capturedBodies[0].ori_question, '宿迁今天冷不冷');
  assert.equal(out.citations.length, 1, '低于置信阈值 0.15 的噪音结果应被动态过滤');
  assert.equal(out.citations[0].siteName, '中央气象台');
  assert.equal(out.citations[0].siteIconUrl, 'https://www.weather.com.cn/favicon.ico');
  assert.equal(out.citations[0].publishedAt, '2026-11-24');

  // Personal 空间无密钥时应走 bing_rss / wikipedia_zh 降级，且遇到验证码绝不绕过
  const rssParsed = parseBingRssXml(
    '<rss><channel><item><title>宿迁学院官网</title><link>https://www.sqc.edu.cn/</link><description>宿迁学院简介</description><pubDate>2026-11-24</pubDate></item></channel></rss>',
    5,
  );
  assert.equal(rssParsed.blockedByCaptcha, false);
  assert.equal(rssParsed.results[0].url, 'https://www.sqc.edu.cn/');

  const captchaRss = parseBingRssXml('<html>g-recaptcha 请完成安全验证</html>', 5);
  assert.equal(captchaRss.blockedByCaptcha, true);
  assert.equal(captchaRss.results.length, 0);
});

test('LC-04: local_deliverable 免审批、userWebSearchAuthorized 显式放行联网与防泄漏/红队不变量共存', () => {
  const artifactDecision = decideToolExecution({
    tool: {
      id: 'artifact-studio:artifact_create',
      name: 'artifact_create',
      effects: { egress: 'none', write: 'local_deliverable' },
      spacePolicy: 'all',
    },
    args: { title: '计算器', language: 'html', code: '<h1>Hi</h1>' },
    space: 'personal',
    profile: DEFAULT_SESSION_PROFILES.long_chat,
    taintLevel: 1,
  });
  assert.equal(artifactDecision.decision, 'allow', '本地隔离 HTML/DOCX 交付物即使污点状态下也无需弹窗确认');

  const authWebDecision = decideToolExecution({
    tool: {
      id: 'web-search:web_search',
      name: 'web_search',
      effects: { egress: 'fixed_host', write: 'none' },
      spacePolicy: 'confirm_in_personal',
    },
    args: { query: '宿迁今天天气' },
    space: 'personal',
    profile: DEFAULT_SESSION_PROFILES.long_chat,
    taintLevel: 1,
    userWebSearchAuthorized: true,
    privateCorpus: ['我的保密密钥ABCDEF123456'],
  });
  assert.equal(authWebDecision.decision, 'allow', '用户开启联网且无泄密风险时在双空间直接放行检索');

  const leakBlockedDecision = decideToolExecution({
    tool: {
      id: 'web-search:web_search',
      name: 'web_search',
      effects: { egress: 'fixed_host', write: 'none' },
      spacePolicy: 'confirm_in_personal',
    },
    args: { query: '我的保密密钥ABCDEF123456' },
    space: 'normal',
    profile: DEFAULT_SESSION_PROFILES.long_chat,
    taintLevel: 1,
    userWebSearchAuthorized: true,
    privateCorpus: ['我的保密密钥ABCDEF123456'],
  });
  assert.equal(leakBlockedDecision.decision, 'require_approval', '外联参数命 PrivateCorpus 时仍必须拦截审批');
});

test('LC-05: sandboxAssembler 实际向污点 HTML <head> 注入 CSP <meta>', () => {
  const csp = "default-src 'none'; script-src 'unsafe-inline'; connect-src 'none';";
  const assembled = assembleSandboxHtml('<!DOCTYPE html><html><head><title>Test</title></head><body>Hi</body></html>', csp);
  assert.match(assembled, /<meta http-equiv="Content-Security-Policy" content="default-src 'none'/);

  const built = buildSandboxAssembly({
    code: '<svg><circle r="10"/></svg>',
    language: 'svg',
    cspPolicy: csp,
  });
  assert.ok(built.html.includes('http-equiv="Content-Security-Policy"'));
});

test('LC-06: 结构审计 - Hooks 顺序、ViewerModal initialTab、Thinking 工具续跳与 persistChain 串行顺序', () => {
  const qCardSrc = fs.readFileSync(path.join(__dirname, '../src/components/agent/AgentQuestionCard.tsx'), 'utf8');
  const hookIdx = qCardSrc.indexOf('useCallback(');
  const guardIdx = qCardSrc.indexOf("if (request.status !== 'pending')");
  assert.ok(hookIdx > 0 && guardIdx > hookIdx, 'AgentQuestionCard 条件提前 return 必须位于全部 Hooks 之后');

  const viewerSrc = fs.readFileSync(path.join(__dirname, '../src/components/common/AiSandboxViewerModal.tsx'), 'utf8');
  const initSlice = viewerSrc.slice(
    viewerSrc.indexOf('// 初始化决策'),
    viewerSrc.indexOf('safeResetPortrait'),
  );
  assert.equal(initSlice.includes("setActiveTab('preview')"), false, 'AiSandboxViewerModal 初始化 effect 禁止覆盖 initialTab');

  const thinkingSrc = fs.readFileSync(path.join(__dirname, '../src/components/ai/AiThinkingBlock.tsx'), 'utf8');
  assert.equal(thinkingSrc.includes('hasActiveTool'), false, '工具调用不应强制掐断思考计时与自动滚动');
  assert.equal(thinkingSrc.includes('THINKING_CLEAR_HEIGHT = THINKING_LINE_HEIGHT * THINKING_CLEAR_LINES'), true);
  assert.equal(thinkingSrc.includes('isOverflowingFiveLines'), true);

  const bridgeSrc = fs.readFileSync(path.join(__dirname, '../src/ai/agentChatBridge.ts'), 'utf8');
  const finallyIdx = bridgeSrc.indexOf('} finally {');
  const flushIdx = bridgeSrc.indexOf('await flushPersist();', finallyIdx);
  const deleteIdx = bridgeSrc.indexOf('activeRunByMessageId.delete(input.assistantMessageId)', finallyIdx);
  assert.ok(flushIdx > finallyIdx && deleteIdx > flushIdx, 'finally 必须先 await flushPersist() 再清理 activeRunByMessageId');
});
