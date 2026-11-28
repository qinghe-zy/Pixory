import type { PrimaryIntent } from './types';
import { queryIntentEngine } from './queryIntentEngine';

export const PURE_FOLLOWUP_QUERY_PATTERN =
  /^(?:还有呢|还有吗|还有没有|然后呢|再展开讲讲|展开说说|详细说说|继续|继续说|接着说|接着讲|还有其他的吗|再多说点)[~！!？?]*$/;

export interface MessageIntentExtractSource {
  role: string;
  content: string;
  promptSnapshotJson?: string | null;
}

export interface ExtractedRecentIntentContext {
  lastIntent?: PrimaryIntent;
  lastSubstantiveQuery?: string;
  recentTurns: Array<{ role: 'user' | 'assistant'; content: string }>;
}

/**
 * 从对话历史中提取用于意图判定的多轮上下文：
 * 1. 提取最近轮次对话历史 recentTurns（支持多轮指代与追问分析）；
 * 2. 倒序提取最近一条非追问的实质性提问 lastSubstantiveQuery（防止连续追问时 BM25 稀释或主题丢失）；
 * 3. 倒序识别上一轮 assistant 消息或实质提问对应的意图 lastIntent（让 Tier 0 追问继承精准命中）。
 */
export function extractRecentConversationIntentContext(
  messages: MessageIntentExtractSource[],
  contextType?: 'normal' | 'ip' | 'knowledge_base'
): ExtractedRecentIntentContext {
  const recentTurns = messages
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .slice(-6)
    .map((m) => ({
      role: m.role as 'user' | 'assistant',
      content: m.content,
    }));

  let lastIntent: PrimaryIntent | undefined;
  let lastSubstantiveQuery: string | undefined;

  // 1. 倒序查找最近一条实质性用户提问（跳过“还有呢”、“再展开讲讲”等纯功能追问词）
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.role === 'user') {
      const trimmed = msg.content.trim();
      if (trimmed.length > 0 && !PURE_FOLLOWUP_QUERY_PATTERN.test(trimmed)) {
        lastSubstantiveQuery = trimmed;
        break;
      }
    }
  }

  // 2. 倒序查找最近已完成的 assistant 消息，推断上一轮意图
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.role === 'assistant' && msg.promptSnapshotJson) {
      try {
        const snapshot = JSON.parse(msg.promptSnapshotJson);
        const retrievalSnippetCount =
          snapshot?.generationMetrics?.context?.retrievalSnippetCount ?? 0;
        const retrievalMode = snapshot?.generationMetrics?.context?.retrievalMode;
        const citations = snapshot?.contextPlan?.citations;
        if (
          retrievalSnippetCount > 0 ||
          (retrievalMode && retrievalMode !== 'skipped') ||
          (Array.isArray(citations) && citations.length > 0)
        ) {
          lastIntent = 'knowledge_qa';
          break;
        }
      } catch {
        // 忽略非标准 JSON 快照解析异常
      }
    }
  }

  // 3. 若上一轮 assistant 消息未记录明确的 retrieval 指标，根据 lastSubstantiveQuery 极速分类兜底
  if (!lastIntent && lastSubstantiveQuery) {
    const prevDecision = queryIntentEngine.classify(lastSubstantiveQuery, {
      threadId: '',
      space: 'normal',
      contextType: contextType ?? 'normal',
      hasBoundOwner: contextType !== 'normal',
      hasDocuments: contextType !== 'normal',
      activeAttachmentsCount: 0,
      recentMessagesCount: 0,
    });
    if (prevDecision.primaryIntent === 'knowledge_qa' || prevDecision.primaryIntent === 'web_search') {
      lastIntent = prevDecision.primaryIntent;
    }
  }

  return {
    lastIntent,
    lastSubstantiveQuery,
    recentTurns,
  };
}
