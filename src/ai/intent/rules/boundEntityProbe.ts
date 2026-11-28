import type { IntentContext, IntentProbe, ProbeEvaluationOutput } from '../types';

const COMMON_STOP_WORDS = new Set(['这个', '那个', '什么', '怎么', '为什么', '哪里', '我们', '你们', '他们', '自己', '今天', '明天', '昨天']);

/**
 * Tier 1 实体词表探针（BoundEntityProbe）
 * 1. 严格排除伴聊主角色自身称谓（如“林墨”、“小雪”），防止用户日常呼名闲聊（如“林墨今天好累”）被误判查设定；
 * 2. 仅当命中世界观专有名词、配角、地名、组织、章节等实体时，才独立触发高权重知识信号。
 */
export const boundEntityProbe: IntentProbe = {
  id: 'probe:bound_entity',
  name: '绑定世界观实体探针',
  priority: 15,
  evaluate(query: string, context: IntentContext): ProbeEvaluationOutput | null {
    const rawEntities = context.worldEntityKeywords ?? [];
    if (rawEntities.length === 0) {
      return null;
    }

    const primaryRoleSet = new Set((context.primaryRoleAliases ?? []).map((name) => name.trim().toLowerCase()));
    const normalizedQuery = query.toLowerCase();

    // 筛选有效专有名词实体：排除主角色称谓及单双字停用词
    const matchedEntities: string[] = [];
    for (const raw of rawEntities) {
      const entity = raw.trim().toLowerCase();
      if (!entity || entity.length < 2 || COMMON_STOP_WORDS.has(entity)) {
        continue;
      }
      // 主动排除主角色自身称谓，防止直呼角色名字反杀
      if (primaryRoleSet.has(entity)) {
        continue;
      }
      if (normalizedQuery.includes(entity)) {
        matchedEntities.push(raw);
      }
    }

    if (matchedEntities.length > 0) {
      return {
        boundEntity: {
          score: 90,
          evidence: `命中世界观专有实体: ${matchedEntities.slice(0, 3).join(', ')}`,
        },
      };
    }

    return null;
  },
};
