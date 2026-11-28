import type { IntentContext, IntentProbe, ProbeEvaluationOutput } from '../types';

const COMPLEX_TASK_PATTERNS = [
  /(?:写一段|编写|运行|执行|debug|调试|计算一下|算一下)(?:代码|脚本|程序|python|js|数学公式|方程)/i,
  /(?:生成一份|创建|制作)(?:完整的|详细的)?(?:表格|excel|markdown|图表|思维导图|流程图)/,
  /(?:深度调研|全面分析|深度分析|多步推演|规划方案|撰写PRD|技术方案)/,
];

export const complexTaskPatternRule: IntentProbe = {
  id: 'probe:complex_task',
  name: '复杂动作与计算探针',
  priority: 50,
  evaluate(query: string, _context: IntentContext): ProbeEvaluationOutput | null {
    const trimmed = query.trim();

    for (const pattern of COMPLEX_TASK_PATTERNS) {
      if (pattern.test(trimmed)) {
        return {
          complexTask: {
            score: 85,
            evidence: `命中复杂任务/代码沙箱计算特征: ${trimmed.slice(0, 30)}`,
          },
        };
      }
    }

    return null;
  },
};
