import { evaluateFastChitchatRule } from './rules/fastChitchatRule';
import { boundEntityProbe } from './rules/boundEntityProbe';
import { knowledgePatternRule } from './rules/knowledgePatternRule';
import { realtimeWebPatternRule } from './rules/realtimeWebPatternRule';
import { memoryRecallPatternRule } from './rules/memoryRecallPatternRule';
import { complexTaskPatternRule } from './rules/complexTaskPatternRule';
import { aggregateProbeDecisions } from './intentDecisionAggregator';
import { intentTelemetry } from './intentTelemetry';
import type {
  IntentContext,
  IntentProbe,
  ProbeEvaluationOutput,
  QueryIntentDecision,
  QueryRewriteMiddleware,
} from './types';

export class QueryIntentEngine {
  private readonly probes: IntentProbe[] = [];
  private readonly rewriteMiddlewares: QueryRewriteMiddleware[] = [];

  public getTelemetry() {
    return intentTelemetry;
  }

  constructor() {
    // 默认按优先级注册核心内置探针
    this.registerProbe(boundEntityProbe);
    this.registerProbe(knowledgePatternRule);
    this.registerProbe(realtimeWebPatternRule);
    this.registerProbe(memoryRecallPatternRule);
    this.registerProbe(complexTaskPatternRule);
  }

  public registerProbe(probe: IntentProbe): void {
    this.probes.push(probe);
    this.probes.sort((a, b) => a.priority - b.priority);
  }

  public registerRewriteMiddleware(middleware: QueryRewriteMiddleware): void {
    this.rewriteMiddlewares.push(middleware);
  }

  /**
   * 纯同步极速意图判定（耗时 < 1ms）
   * 适合在不需要异步 Query Rewrite 的极速伴聊 Fast-Path 中调用
   */
  public classify(query: string, context: IntentContext): QueryIntentDecision {
    const startTime = Date.now();

    // 1. Tier 0 排他速断层（检查单轮文档附件、追问继承与纯闲聊）
    const fastDecision = evaluateFastChitchatRule(query, context);
    if (fastDecision) {
      intentTelemetry.recordDecision(fastDecision);
      return fastDecision;
    }

    // 2. Tier 1 多探针并行打标层（所有已注册探针全部执行）
    const probeOutputs: ProbeEvaluationOutput[] = [];
    for (const probe of this.probes) {
      try {
        const out = probe.evaluate(query, context);
        if (out) {
          probeOutputs.push(out);
        }
      } catch {
        // 单个探针执行异常静默容错，不阻断主链路
      }
    }

    // 3. 决策合成层（含单轮附件强锁定与 Tier 2 场景化差异兜底）
    const decision = aggregateProbeDecisions(query, context, probeOutputs, startTime);
    intentTelemetry.recordDecision(decision);
    return decision;
  }

  /**
   * 业务层统一调用入口：
   * 1. 内部先执行纯同步 classify；
   * 2. 若无需 Rewrite，以微任务极速返回（Fast-Path，< 1ms）；
   * 3. 若有注册的 QueryRewriteMiddleware 且命中了检索意图，按需执行异步重写。
   */
  public async resolve(query: string, context: IntentContext): Promise<QueryIntentDecision> {
    const decision = this.classify(query, context);

    if (
      this.rewriteMiddlewares.length === 0 ||
      (!decision.needsRag && !decision.needsWebSearch)
    ) {
      return decision;
    }

    let currentEffectiveQuery = decision.effectiveQuery ?? query;
    for (const mw of this.rewriteMiddlewares) {
      try {
        const rewritten = await mw.rewrite(currentEffectiveQuery, context, decision);
        if (rewritten && rewritten.trim().length > 0) {
          currentEffectiveQuery = rewritten.trim();
        }
      } catch {
        // 重写中间件异常时安全兜底，保留原 effectiveQuery
      }
    }

    return {
      ...decision,
      effectiveQuery: currentEffectiveQuery,
    };
  }
}

export const queryIntentEngine = new QueryIntentEngine();
