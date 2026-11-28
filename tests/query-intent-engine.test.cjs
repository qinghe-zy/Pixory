/**
 * 意图识别引擎多探针聚合与对抗回归测试
 */
const assert = require('assert');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

// 动态载入编译或模块
const { queryIntentEngine, intentTelemetry, extractRecentConversationIntentContext } = loadTsModule('src/ai/intent/index.ts');

async function runTests() {
  console.log('=== 开始意图识别引擎回归测试 ===');
  const telemetry = queryIntentEngine.getTelemetry();
  telemetry.reset();

  const baseContext = {
    threadId: 'th_test_1',
    space: 'normal',
    contextType: 'ip',
    hasBoundOwner: true,
    hasDocuments: true,
    hasDocumentAttachments: false,
    activeAttachmentsCount: 0,
    recentMessagesCount: 10,
    primaryRoleAliases: ['林墨', '小墨'],
    worldEntityKeywords: ['破晓之剑', '星穹之城', '瓦尔哈拉'],
  };

  // 1. 纯闲聊极速短路测试 (Tier 0)
  const chitchat1 = queryIntentEngine.classify('早安呀~', baseContext);
  assert.strictEqual(chitchat1.primaryIntent, 'chitchat');
  assert.strictEqual(chitchat1.needsRag, false);
  assert.strictEqual(chitchat1.matchedRuleId, 'tier0:common_greeting_and_chitchat');
  console.log('✔ 测试 1 通过: 早安等打招呼秒断闲聊并阻断 RAG');

  // 2. 伴聊日常长闲聊测试 (Tier 2 场景化兜底防误检索)
  const longChitchat = queryIntentEngine.classify('今天加班到九点，地铁挤得要命，晚饭都没吃上，好想直接躺平', baseContext);
  assert.strictEqual(longChitchat.primaryIntent, 'chitchat');
  assert.strictEqual(longChitchat.needsRag, false);
  assert.strictEqual(longChitchat.matchedRuleId, 'tier2:fallback_ip_chitchat');
  console.log('✔ 测试 2 通过: 伴聊日常长闲聊 100% 阻断 RAG 误检索');

  // 3. 呼角色名防反杀测试
  const callNameChitchat = queryIntentEngine.classify('林墨今天加班好累啊，抱抱', baseContext);
  assert.strictEqual(callNameChitchat.primaryIntent, 'chitchat');
  assert.strictEqual(callNameChitchat.needsRag, false);
  console.log('✔ 测试 3 通过: 直呼伴聊角色名字不被实体探针误判为查设定');

  // 4. 世界观专有名词精准触发测试
  const loreQuery = queryIntentEngine.classify('关于星穹之城的情报', baseContext);
  assert.strictEqual(loreQuery.primaryIntent, 'knowledge_qa');
  assert.strictEqual(loreQuery.needsRag, true);
  assert.strictEqual(loreQuery.matchedRuleId, 'probe:bound_entity');
  console.log('✔ 测试 4 通过: 世界观专有名词精准激活 RAG');

  // 5. 情感疑问句防误判测试
  const emotionalQuestion = queryIntentEngine.classify('你为什么这么冷淡呀', baseContext);
  assert.strictEqual(emotionalQuestion.primaryIntent, 'chitchat');
  assert.strictEqual(emotionalQuestion.needsRag, false);
  console.log('✔ 测试 5 通过: 第二人称情感疑问句不被误判为知识库提问');

  // 6. 单轮文档附件强制锁定测试
  const docAttachmentContext = {
    ...baseContext,
    hasDocumentAttachments: true,
    activeAttachmentsCount: 1,
  };
  const docQuery = queryIntentEngine.classify('看看', docAttachmentContext);
  assert.strictEqual(docQuery.needsRag, true);
  assert.strictEqual(docQuery.primaryIntent, 'knowledge_qa');
  assert.strictEqual(docQuery.matchedRuleId, 'context:has_document_attachments');
  console.log('✔ 测试 6 通过: 单轮挂载文档附件时，极短句依然强力锁定 RAG 检索');

  // 7. 连续多轮追问与实质主题保持测试
  const followupContext = {
    ...baseContext,
    lastIntent: 'knowledge_qa',
    lastSubstantiveQuery: '破晓之剑的来历与背景',
  };
  // 连续追问第 1 轮
  const followup1 = queryIntentEngine.classify('还有呢？', followupContext);
  assert.strictEqual(followup1.primaryIntent, 'knowledge_qa');
  assert.strictEqual(followup1.needsRag, true);
  assert.strictEqual(followup1.effectiveQuery, '破晓之剑的来历与背景');
  console.log('✔ 测试 7.1 通过: 纯功能追问自动复用实质检索主题');

  // 连续追问第 2 轮带实词
  const followup2 = queryIntentEngine.classify('那它的弱点呢？', followupContext);
  assert.strictEqual(followup2.primaryIntent, 'knowledge_qa');
  assert.strictEqual(followup2.needsRag, true);
  assert.ok(followup2.effectiveQuery.includes('破晓之剑的来历与背景'));
  assert.ok(followup2.effectiveQuery.includes('弱点'));
  console.log('✔ 测试 7.2 通过: 带新实词的追问自动将实质主题与扩展词拼接');

  // 连续追问第 3 轮：常见口语第三人称疑问（无“那/呢”引导词）
  const followup3 = queryIntentEngine.classify('它的弱点是什么？', followupContext);
  assert.strictEqual(followup3.primaryIntent, 'knowledge_qa');
  assert.strictEqual(followup3.needsRag, true);
  assert.ok(followup3.effectiveQuery.includes('破晓之剑的来历与背景'));
  console.log('✔ 测试 7.3 通过: 第三人称代词追问（无助词）自动无缝继承实质主题');

  // 连续追问伴聊防误判：第二人称主观提问（“你觉得它厉害吗？”）严禁误拼接为实体检索
  const personaInteractionMode = queryIntentEngine.classify('你觉得它厉害吗？', followupContext);
  assert.strictEqual(personaInteractionMode.primaryIntent, 'chitchat');
  assert.strictEqual(personaInteractionMode.needsRag, false);
  console.log('✔ 测试 7.4 通过: 第二人称情感与主观提问严禁被追问拼接反杀，安全走伴聊闲聊');

  // 8. 实时网络与复杂动作探针测试
  const webQuery = queryIntentEngine.classify('今天张家港天气怎么样', baseContext);
  assert.strictEqual(webQuery.primaryIntent, 'web_search');
  assert.strictEqual(webQuery.needsWebSearch, true);
  console.log('✔ 测试 8 通过: 实时天气资讯准确命中 web_search');

  // 9. 复合意图打标测试 (同时触发知识与记忆)
  const compoundQuery = queryIntentEngine.classify('你还记得上次关于星穹之城的秘密约定吗？', baseContext);
  assert.strictEqual(compoundQuery.needsRag, true);
  assert.strictEqual(compoundQuery.needsMemoryRecall, true);
  console.log('✔ 测试 9 通过: 复合意图同时输出 needsRag 与 needsMemoryRecall 标志');

  // 10. Telemetry 质量观测快照校验
  const stats = telemetry.getStats();
  assert.ok(stats.totalEvaluations >= 9);
  assert.ok(stats.ragSkippedCount >= 4);
  assert.ok(stats.ragTriggeredCount >= 4);
  console.log(`✔ 测试 10 通过: 质量遥测正常记录 (跳过数: ${stats.ragSkippedCount}, 触发数: ${stats.ragTriggeredCount}, 平均耗时: ${stats.averageDurationMs}ms)`);

  // 11. 历史上下文实质主题与意图提取器测试 (extractRecentConversationIntentContext)
  const mockMessages = [
    { role: 'user', content: '第三章主角的武器设定是什么？' },
    {
      role: 'assistant',
      content: '第三章主角使用的是破晓之剑。',
      promptSnapshotJson: JSON.stringify({
        generationMetrics: {
          context: {
            retrievalSnippetCount: 2,
            retrievalMode: 'hybrid',
          },
        },
      }),
    },
    { role: 'user', content: '还有呢？' },
    {
      role: 'assistant',
      content: '它的剑柄由星穹原石打磨而成。',
      promptSnapshotJson: JSON.stringify({
        generationMetrics: {
          context: {
            retrievalSnippetCount: 1,
            retrievalMode: 'hybrid',
          },
        },
      }),
    },
  ];
  const extracted = extractRecentConversationIntentContext(mockMessages, 'ip');
  assert.strictEqual(extracted.lastIntent, 'knowledge_qa');
  // 关键验证：即使上一轮用户说了“还有呢？”，实质主题依然成功倒序定位到最初的“第三章主角的武器设定是什么？”，彻底消灭连续追问丢失主题的隐患！
  assert.strictEqual(extracted.lastSubstantiveQuery, '第三章主角的武器设定是什么？');
  assert.strictEqual(extracted.recentTurns.length, 4);
  console.log('✔ 测试 11 通过: 对话历史实质主题提取器正确穿透功能追问词并锁定上一轮检索意图');

  // 12. 重新生成 Telemetry 挂接校验
  telemetry.recordUserRegeneration('asst_msg_test_1');
  const updatedStats = telemetry.getStats();
  assert.strictEqual(updatedStats.userRegenerationCount, 1);
  console.log('✔ 测试 12 通过: 用户重新生成指标成功记录进遥测快照');

  console.log('=== 全部 12 项意图引擎测试 100% 通过 ===\n');
}

runTests().catch((err) => {
  console.error('测试失败:', err);
  process.exit(1);
});
