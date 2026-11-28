import type { IntentContext, IntentProbe, ProbeEvaluationOutput } from '../types';

// 第二人称情感疑问词特征（严禁将其误判为知识库查询）
const EMOTIONAL_SECOND_PERSON_QUESTIONS = [
  /你(?:今天|最近)?(?:为什么|怎么|咋)(?:这么|这么样|突然|变了|不理我|冷淡|不高兴|生气|开心)/,
  /你(?:到底|究竟)?是(?:怎么|什么)(?:意思|情况|态度)/,
  /你是不是(?:不理我|嫌我烦|生气了|难过了)/,
  /你怎么看(?:我|我们)/,
];

// 知识库/文档强特征模式
const KNOWLEDGE_STRONG_PATTERNS = [
  /(?:设定|背景|世界观|大纲|设定集|百科|属性|技能|战力|派系|阵营|门派)/,
  /(?:第[0-9零一二三四五六七八九十百]+章|卷[0-9一二三四]|章节|原著|小说|剧情|角色表)/,
  /(?:文档|资料|文件|pdf|docx|txt|表格|笔记)(?:里|中|写了|提到|讲了什么)/,
  /(?:总结|概括|梳理|盘点|列出)(?:一下|下)?(?:关于|这篇|这份|上述)?(?:设定|剧情|文档|资料)/,
];

// 知识性疑问词（必须配合领域锚词使用）
const KNOWLEDGE_ANCHOR_COMBINATIONS = [
  /(?:主角|配角|反派|boss|男主|女主|作者|角色)(?:叫什么|是谁|是什么人|有什么故事|的能力)/,
  /(?:这篇|该|本)?(?:文档|材料|设定|文件)(?:的主要内容|的核心观点|讲了什么|怎么解释)/,
];

export const knowledgePatternRule: IntentProbe = {
  id: 'probe:knowledge_pattern',
  name: '知识与文档模式探针',
  priority: 20,
  evaluate(query: string, _context: IntentContext): ProbeEvaluationOutput | null {
    const trimmed = query.trim();

    // 1. 优先排除第二人称情感疑问句（如“你为什么这么冷淡”）
    for (const pattern of EMOTIONAL_SECOND_PERSON_QUESTIONS) {
      if (pattern.test(trimmed)) {
        return null;
      }
    }

    // 2. 检查强知识特征
    for (const pattern of KNOWLEDGE_STRONG_PATTERNS) {
      if (pattern.test(trimmed)) {
        return {
          knowledge: {
            score: 85,
            evidence: `命中强知识/设定模式: ${trimmed.slice(0, 30)}`,
          },
        };
      }
    }

    // 3. 检查知识锚词组合
    for (const pattern of KNOWLEDGE_ANCHOR_COMBINATIONS) {
      if (pattern.test(trimmed)) {
        return {
          knowledge: {
            score: 80,
            evidence: `命中知识锚词组合: ${trimmed.slice(0, 30)}`,
          },
        };
      }
    }

    return null;
  },
};
