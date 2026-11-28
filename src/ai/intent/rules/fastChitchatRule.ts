import type { IntentContext, QueryIntentDecision } from '../types';

const PURE_CHITCHAT_PATTERNS = [
  /^(?:早安|早啊|早上好|晚安|午安|早呀|晚安呀|在吗|在不在|哈喽|hello|hi|hey|嗨)(?:呀|啊|啦|哇|呗|捏|喵)?[~！!？?]*$/i,
  /^(?:哈哈+|嘻嘻+|嘿嘿+|呵呵+|呜呜+|嘤嘤+|喵喵+|嗷呜+)[~！!？?]*$/i,
  /^(?:好的|收到|明白|知道啦|好呀|行吧|对的|是的|不是哦|恩恩|嗯嗯|谢谢|多谢|thx)(?:呀|啊|啦|哇|呗|捏)?[~！!？?]*$/i,
  /^(?:好可爱|太萌了|笑死我了|太搞笑了|好无聊|好累啊|抱抱|摸摸头)(?:呀|啊|啦|哇|呗|捏)?[~！!？?]*$/i,
];

const FOLLOWUP_PURE_FUNCTION_PATTERNS = [
  /^(?:还有呢|还有吗|还有没有|然后呢|再展开讲讲|展开说说|详细说说|继续|继续说|接着说|接着讲|还有其他的吗|再多说点|多说点|再说说)[~！!？?]*$/,
];

const FOLLOWUP_EXTENSION_PATTERNS = [
  /^(?:那|那么|还有|关于)(?:它的?|他的?|她的?)?(.+?)(?:呢|怎么样|如何|是什么|有哪些|有什么|么|吗|？|\?)*$/,
  /^(?:那|那么)?(?:它|他|她|这|该|此|其)(?:的|本身)?(.+?)(?:呢|怎么样|如何|是什么|有哪些|有什么|么|吗|？|\?)*$/,
  /^(?:有什么|有哪些|是否存在|后来)?(?:弱点|技能|能力|武器|装备|结局|背景|设定|来历|出处|属性|克制)(?:呢|怎么样|如何|是什么|有哪些|么|吗|？|\?)*$/,
];

/**
 * Tier 0 极速排他速断器（耗时 < 0.2ms）
 * 1. 严格保护带附件消息（绝不误杀）；
 * 2. 连续追问识别与基于实质主题（lastSubstantiveQuery）的主题延续；
 * 3. 常见问候、拟声词与极短应答秒级短路，彻底阻断无效 RAG。
 */
export function evaluateFastChitchatRule(query: string, context: IntentContext): QueryIntentDecision | null {
  const trimmed = query.trim();
  const startTime = Date.now();

  // 1. 若当前轮新挂载了文档附件，绝对不短路，放行进 Tier 1 确保触发 RAG
  if (context.hasDocumentAttachments || context.activeAttachmentsCount > 0) {
    return null;
  }

  // 2. 连续多轮追问继承识别
  if (context.lastIntent === 'knowledge_qa' || context.lastIntent === 'web_search') {
    // 若包含明确的第二人称情感/对话指代（你/您/你们），严禁误入追问拼接，放行至后续探针或闲聊
    if (!/^(?:你|您|你们|咱)/.test(trimmed)) {
      const isPureFollowup = FOLLOWUP_PURE_FUNCTION_PATTERNS.some((p) => p.test(trimmed));
      if (isPureFollowup) {
        const baseTopic = context.lastSubstantiveQuery?.trim() || '';
        return {
          primaryIntent: context.lastIntent,
          needsRag: context.lastIntent === 'knowledge_qa',
          suggestedRagMode: 'hybrid',
          needsWebSearch: context.lastIntent === 'web_search',
          needsAgentLoop: false,
          needsMemoryRecall: false,
          effectiveQuery: baseTopic || trimmed,
          confidence: 0.95,
          matchedRuleId: 'tier0:followup_pure_topic_reuse',
          reason: '连续追问纯功能词，自动复用上轮实质检索主题，避免 BM25 词汇稀释',
          telemetry: {
            durationMs: Date.now() - startTime,
            ruleCountChecked: 1,
            timestamp: startTime,
          },
        };
      }

      const extensionMatch = FOLLOWUP_EXTENSION_PATTERNS.some((p) => p.test(trimmed));
      if (extensionMatch) {
        const baseTopic = context.lastSubstantiveQuery?.trim() || '';
        const effectiveQuery = baseTopic ? `${baseTopic} ${trimmed}` : trimmed;
        return {
          primaryIntent: context.lastIntent,
          needsRag: context.lastIntent === 'knowledge_qa',
          suggestedRagMode: 'hybrid',
          needsWebSearch: context.lastIntent === 'web_search',
          needsAgentLoop: false,
          needsMemoryRecall: false,
          effectiveQuery,
          confidence: 0.92,
          matchedRuleId: 'tier0:followup_extension_topic_concat',
          reason: '连续追问带扩展槽，自动将实质主题与扩展词拼接用于高精检索',
          telemetry: {
            durationMs: Date.now() - startTime,
            ruleCountChecked: 1,
            timestamp: startTime,
          },
        };
      }
    }
  }

  // 3. 极短字符（<= 2 字符的纯标点、纯表情或单字语气助词）
  if (trimmed.length <= 2 && /^[\p{Emoji_Presentation}\p{P}\p{S}啊哦呃嗯吧呢呀哈好的]+$/u.test(trimmed)) {
    return {
      primaryIntent: 'chitchat',
      needsRag: false,
      suggestedRagMode: 'none',
      needsWebSearch: false,
      needsAgentLoop: false,
      needsMemoryRecall: false,
      confidence: 0.99,
      matchedRuleId: 'tier0:short_symbol_or_emoji',
      reason: '极短标点/表情或语气单字，秒断为闲聊',
      telemetry: {
        durationMs: Date.now() - startTime,
        ruleCountChecked: 1,
        timestamp: startTime,
      },
    };
  }

  // 4. 常见问候、拟声词、简短应答秒断
  for (const pattern of PURE_CHITCHAT_PATTERNS) {
    if (pattern.test(trimmed)) {
      return {
        primaryIntent: 'chitchat',
        needsRag: false,
        suggestedRagMode: 'none',
        needsWebSearch: false,
        needsAgentLoop: false,
        needsMemoryRecall: false,
        confidence: 0.98,
        matchedRuleId: 'tier0:common_greeting_and_chitchat',
        reason: '高置信度日常问候或拟声词，秒断为闲聊阻断 RAG',
        telemetry: {
          durationMs: Date.now() - startTime,
          ruleCountChecked: 1,
          timestamp: startTime,
        },
      };
    }
  }

  return null;
}
