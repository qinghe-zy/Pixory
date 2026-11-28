import type { IntentContext, IntentProbe, ProbeEvaluationOutput } from '../types';

const MEMORY_RECALL_PATTERNS = [
  /(?:你还记得|记得吗|还记得|还记不记得)(?:我们|我说过|我喜欢|我的|上次)/,
  /(?:之前|上次|昨天|前几天)(?:跟你说|和你聊|约好|提到|谈过)(?:的)?/,
  /(?:我叫什么|我的名字|我的生日|我的喜好|我最喜欢的|我不喜欢什么)/,
  /(?:我们之间的约定|我们的秘密|我们约好的)/,
];

export const memoryRecallPatternRule: IntentProbe = {
  id: 'probe:memory_recall',
  name: '历史约定与记忆回溯探针',
  priority: 40,
  evaluate(query: string, _context: IntentContext): ProbeEvaluationOutput | null {
    const trimmed = query.trim();

    for (const pattern of MEMORY_RECALL_PATTERNS) {
      if (pattern.test(trimmed)) {
        return {
          memoryRecall: {
            score: 85,
            evidence: `命中历史约定/个人记忆回溯特征: ${trimmed.slice(0, 30)}`,
          },
        };
      }
    }

    return null;
  },
};
