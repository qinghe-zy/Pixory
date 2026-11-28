/**
 * 企业级底层意图识别引擎类型契约与接口定义
 */

export type PrimaryIntent =
  | 'chitchat'          // 纯情感陪伴、问候、语气词、日常闲聊
  | 'knowledge_qa'     // 针对本地知识库、IP设定、上传文档的提问
  | 'memory_recall'    // 追溯用户与角色之间的历史约定、偏好、过往对白
  | 'web_search'       // 涉及最新时效、外部事实、天气、股市、新闻资讯
  | 'complex_task';    // 需要多步计算、编写代码、沙箱运行的动作意图

export interface IntentContext {
  threadId: string;
  space: 'normal' | 'personal';
  contextType: 'normal' | 'ip' | 'knowledge_base';
  hasBoundOwner: boolean;
  hasDocuments: boolean;
  /**
   * 严格单轮作用域（Turn-Scoped）：仅在当前本条消息新挂载了文档附件（PDF/DOCX/TXT/MD）时为 true。
   * 历史文档不计入此项，纯图片附件走多模态通道亦不计入。
   */
  hasDocumentAttachments?: boolean;
  activeAttachmentsCount: number;
  recentMessagesCount: number;
  recentTurns?: Array<{ role: 'user' | 'assistant'; content: string }>;
  lastIntent?: PrimaryIntent;
  /** 最近一条非追问的实质性查询主题（用于连续追问时防止丢失核心检索目标） */
  lastSubstantiveQuery?: string;
  /** 当前伴聊主角色自身称谓与昵称（用于主动排除，防直呼名字被误判查设定） */
  primaryRoleAliases?: string[];
  /** 世界观专有名词、配角名、地名、组织、章节名等实体词集 */
  worldEntityKeywords?: string[];
}

export interface QueryIntentDecision {
  primaryIntent: PrimaryIntent;

  // 路由分流标志
  needsRag: boolean;
  suggestedRagMode: 'hybrid' | 'keyword' | 'none';
  needsWebSearch: boolean;
  needsAgentLoop: boolean;
  needsMemoryRecall: boolean;

  /**
   * 经过追问拼接或改写后的实际生效检索 Query（若无需改写则为原 Query）
   */
  effectiveQuery?: string;

  confidence: number;
  matchedRuleId?: string;
  reason: string;

  telemetry: {
    durationMs: number;
    ruleCountChecked: number;
    timestamp: number;
  };
}

export interface IntentProbeScore {
  score: number; // 0 ~ 100
  evidence?: string;
}

export interface ProbeEvaluationOutput {
  knowledge?: IntentProbeScore;
  webSearch?: IntentProbeScore;
  memoryRecall?: IntentProbeScore;
  complexTask?: IntentProbeScore;
  boundEntity?: IntentProbeScore;
}

/** 意图探针接口 */
export interface IntentProbe {
  id: string;
  name: string;
  priority: number;
  evaluate: (query: string, context: IntentContext) => ProbeEvaluationOutput | null;
}

/** 预留的 Query 重写/扩展中间件插槽 */
export interface QueryRewriteMiddleware {
  id: string;
  name: string;
  rewrite: (query: string, context: IntentContext, decision: QueryIntentDecision) => Promise<string | null>;
}
