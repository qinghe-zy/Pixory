import type { IntentContext, PrimaryIntent, ProbeEvaluationOutput, QueryIntentDecision } from './types';

/**
 * 意图决策合成器（IntentDecisionAggregator）
 * 1. 汇总所有 Tier 1 探针评分；
 * 2. 强锁定当前消息挂载的单轮文档附件（hasDocumentAttachments）；
 * 3. 产生支持多意图复合标志（如 needsRag && needsMemoryRecall）；
 * 4. 按 contextType 严格分化 Tier 2 兜底（伴聊模式长闲聊 100% 阻断 RAG）。
 */
export function aggregateProbeDecisions(
  query: string,
  context: IntentContext,
  probeOutputs: ProbeEvaluationOutput[],
  startTime: number
): QueryIntentDecision {
  let highestScore = 0;
  let primaryIntent: PrimaryIntent = 'chitchat';
  let matchedRuleId: string | undefined;
  let reason = '未命中显式探针特征';

  let hasKnowledge = false;
  let hasWebSearch = false;
  let hasMemoryRecall = false;
  let hasComplexTask = false;

  // 1. 汇总所有探针的打标信号
  for (const out of probeOutputs) {
    if (out.boundEntity && out.boundEntity.score > 0) {
      hasKnowledge = true;
      if (out.boundEntity.score > highestScore) {
        highestScore = out.boundEntity.score;
        primaryIntent = 'knowledge_qa';
        matchedRuleId = 'probe:bound_entity';
        reason = out.boundEntity.evidence ?? '命中世界观专有实体';
      }
    }
    if (out.knowledge && out.knowledge.score > 0) {
      hasKnowledge = true;
      if (out.knowledge.score > highestScore) {
        highestScore = out.knowledge.score;
        primaryIntent = 'knowledge_qa';
        matchedRuleId = 'probe:knowledge_pattern';
        reason = out.knowledge.evidence ?? '命中知识与文档模式';
      }
    }
    if (out.webSearch && out.webSearch.score > 0) {
      hasWebSearch = true;
      if (out.webSearch.score > highestScore) {
        highestScore = out.webSearch.score;
        primaryIntent = 'web_search';
        matchedRuleId = 'probe:realtime_web';
        reason = out.webSearch.evidence ?? '命中实时网络检索特征';
      }
    }
    if (out.memoryRecall && out.memoryRecall.score > 0) {
      hasMemoryRecall = true;
      if (out.memoryRecall.score > highestScore) {
        highestScore = out.memoryRecall.score;
        primaryIntent = 'memory_recall';
        matchedRuleId = 'probe:memory_recall';
        reason = out.memoryRecall.evidence ?? '命中历史约定/记忆回溯特征';
      }
    }
    if (out.complexTask && out.complexTask.score > 0) {
      hasComplexTask = true;
      if (out.complexTask.score > highestScore) {
        highestScore = out.complexTask.score;
        primaryIntent = 'complex_task';
        matchedRuleId = 'probe:complex_task';
        reason = out.complexTask.evidence ?? '命中复杂计算与动作特征';
      }
    }
  }

  // 2. 单轮新挂载文档附件强制锁定
  if (context.hasDocumentAttachments) {
    hasKnowledge = true;
    if (primaryIntent === 'chitchat') {
      primaryIntent = 'knowledge_qa';
      matchedRuleId = 'context:has_document_attachments';
      reason = '当前消息挂载新文档附件，强制锁定知识检索';
      highestScore = Math.max(highestScore, 95);
    }
  }

  // 3. Tier 2 场景化差异兜底（若无任何显式信号命中，如“今天加班好累想躺平”）
  if (highestScore === 0) {
    if (context.contextType === 'knowledge_base') {
      // 知识库模式：保召回
      primaryIntent = 'knowledge_qa';
      hasKnowledge = context.hasDocuments || context.hasBoundOwner;
      matchedRuleId = 'tier2:fallback_knowledge_base';
      reason = '知识库问答会话兜底：默认激活检索以保障专业知识召回';
    } else if (context.contextType === 'ip') {
      // 伴聊模式：保人设纯净，彻底阻断长闲聊误检索！
      primaryIntent = 'chitchat';
      hasKnowledge = false;
      matchedRuleId = 'tier2:fallback_ip_chitchat';
      reason = '伴聊模式日常闲聊兜底：未检出世界观专有名词，阻断 RAG 保障人设纯净';
    } else {
      // normal 模式：普通闲聊默认不查历史旧文档
      primaryIntent = 'chitchat';
      hasKnowledge = false;
      matchedRuleId = 'tier2:fallback_normal_chitchat';
      reason = '普通聊天日常闲聊兜底：阻断历史文档检索';
    }
  }

  const durationMs = Date.now() - startTime;

  return {
    primaryIntent,
    needsRag: hasKnowledge && (context.hasBoundOwner || context.hasDocuments || Boolean(context.hasDocumentAttachments)),
    suggestedRagMode: hasKnowledge ? 'hybrid' : 'none',
    needsWebSearch: hasWebSearch,
    needsAgentLoop: hasComplexTask,
    needsMemoryRecall: hasMemoryRecall,
    effectiveQuery: query.trim(),
    confidence: highestScore > 0 ? highestScore / 100 : 0.7,
    matchedRuleId,
    reason,
    telemetry: {
      durationMs,
      ruleCountChecked: probeOutputs.length + 1,
      timestamp: startTime,
    },
  };
}
