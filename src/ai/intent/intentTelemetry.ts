import type { PrimaryIntent, QueryIntentDecision } from './types';

export interface IntentTelemetryStats {
  totalEvaluations: number;
  intentDistribution: Record<PrimaryIntent, number>;
  ragSkippedCount: number;
  ragTriggeredCount: number;
  lowScoreDroppedCount: number;
  userRegenerationCount: number;
  averageDurationMs: number;
  lastEvaluatedAt: number | null;
}

class IntentTelemetryService {
  private total = 0;
  private totalDurationMs = 0;
  private distribution: Record<PrimaryIntent, number> = {
    chitchat: 0,
    knowledge_qa: 0,
    memory_recall: 0,
    web_search: 0,
    complex_task: 0,
  };
  private ragSkipped = 0;
  private ragTriggered = 0;
  private lowScoreDropped = 0;
  private userRegenerations = 0;
  private lastAt: number | null = null;

  public recordDecision(decision: QueryIntentDecision): void {
    this.total += 1;
    this.totalDurationMs += decision.telemetry.durationMs;
    this.distribution[decision.primaryIntent] = (this.distribution[decision.primaryIntent] ?? 0) + 1;

    if (decision.needsRag) {
      this.ragTriggered += 1;
    } else {
      this.ragSkipped += 1;
    }
    this.lastAt = decision.telemetry.timestamp;
  }

  public recordLowScoreDrop(): void {
    this.lowScoreDropped += 1;
  }

  public recordUserRegeneration(_turnId?: string): void {
    this.userRegenerations += 1;
  }

  public getStats(): IntentTelemetryStats {
    return {
      totalEvaluations: this.total,
      intentDistribution: { ...this.distribution },
      ragSkippedCount: this.ragSkipped,
      ragTriggeredCount: this.ragTriggered,
      lowScoreDroppedCount: this.lowScoreDropped,
      userRegenerationCount: this.userRegenerations,
      averageDurationMs: this.total > 0 ? Number((this.totalDurationMs / this.total).toFixed(2)) : 0,
      lastEvaluatedAt: this.lastAt,
    };
  }

  public reset(): void {
    this.total = 0;
    this.totalDurationMs = 0;
    this.distribution = {
      chitchat: 0,
      knowledge_qa: 0,
      memory_recall: 0,
      web_search: 0,
      complex_task: 0,
    };
    this.ragSkipped = 0;
    this.ragTriggered = 0;
    this.lowScoreDropped = 0;
    this.userRegenerations = 0;
    this.lastAt = null;
  }
}

export const intentTelemetry = new IntentTelemetryService();
