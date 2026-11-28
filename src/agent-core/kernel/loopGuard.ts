/**
 * 通用 Agent 六层防死循环与资源预算纯函数控制器（零宿主依赖）
 *
 * L1: 步数与工具调用总数硬上限 + 提前收敛信号
 * L2: 周期指纹震荡熔断 (SHA-256, p = 1..4)
 * L3: 同工具连续失败拉黑 (2 次自愈提示，3 次本轮禁用)
 * L4: 无进展停滞检测 (连续空返回或结果指纹重叠 > 90%)
 * L5: 单次工具输出防爆截断 (4000 chars 头尾保留)
 * L6: Token 硬上限 (80% 预警) + 可暂停墙钟计时（审批挂起不计时）
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { canonicalJsonStringify } from './securityGuards';

export interface LoopGuardConfig {
  maxSteps: number;
  maxToolCalls: number;
  maxRunTokens: number;
  wallClockTimeoutMs: number;
  maxToolOutputChars: number;
  consecutiveErrorThreshold: number;
  stagnationThreshold: number;
  tokenWarningRatio: number;
}

export const DEFAULT_LOOP_GUARD_CONFIG: Readonly<LoopGuardConfig> = {
  maxSteps: 8,
  maxToolCalls: 16,
  maxRunTokens: 150_000,
  wallClockTimeoutMs: 180_000,
  maxToolOutputChars: 4000,
  consecutiveErrorThreshold: 3,
  stagnationThreshold: 2,
  tokenWarningRatio: 0.8,
};

export interface CycleCheckResult {
  hasCycle: boolean;
  period?: number;
  reason?: string;
}

export function computeLoopFingerprint(input: {
  toolName: string;
  args: Record<string, unknown> | string;
  worldStateHash?: string;
  resultHash?: string;
}): string {
  const encoder = new TextEncoder();
  const hasher = sha256.create();
  const argsCanonical =
    typeof input.args === 'string' ? input.args : canonicalJsonStringify(input.args || {});
  hasher.update(encoder.encode(input.toolName || ''));
  hasher.update(new Uint8Array([0]));
  hasher.update(encoder.encode(argsCanonical));
  hasher.update(new Uint8Array([0]));
  hasher.update(encoder.encode(input.worldStateHash || 'noworld'));
  hasher.update(new Uint8Array([0]));
  hasher.update(encoder.encode(input.resultHash || 'nores'));
  return bytesToHex(hasher.digest());
}

export function detectLoopCycle(history: string[], maxPeriod = 4): CycleCheckResult {
  const len = history.length;
  if (len < 3) {
    return { hasCycle: false };
  }
  const last = history[len - 1];
  if (history[len - 2] === last && history[len - 3] === last) {
    return {
      hasCycle: true,
      period: 1,
      reason: '检测到同一工具与参数在不变世界状态下连续重复 3 次',
    };
  }
  for (let p = 2; p <= maxPeriod; p += 1) {
    const repeats = p === 2 ? 3 : 2;
    const needed = p * repeats;
    if (len < needed) continue;
    const candidate = history.slice(len - p);
    let matched = true;
    for (let r = 1; r < repeats; r += 1) {
      const segStart = len - (r + 1) * p;
      for (let i = 0; i < p; i += 1) {
        if (history[segStart + i] !== candidate[i]) {
          matched = false;
          break;
        }
      }
      if (!matched) break;
    }
    if (matched) {
      return {
        hasCycle: true,
        period: p,
        reason: `检测到周期为 ${p} 的交替震荡调用循环`,
      };
    }
  }
  return { hasCycle: false };
}

export function truncateToolOutput(
  text: string,
  maxChars = 4000,
): { text: string; truncated: boolean; originalLength: number } {
  if (text.length <= maxChars) {
    return { text, truncated: false, originalLength: text.length };
  }
  const safeMax = Math.max(400, maxChars);
  const headLen = Math.floor(safeMax * 0.68);
  const tailLen = Math.floor(safeMax * 0.18);
  const omitted = text.length - headLen - tailLen;
  const marker = `\n\n[... 已截断 ${omitted} 字符（原文共 ${text.length} 字符）；如需精读中间部分请按关键词、段落或块范围重试 ...]\n\n`;
  return {
    text: `${text.slice(0, headLen)}${marker}${text.slice(text.length - tailLen)}`,
    truncated: true,
    originalLength: text.length,
  };
}

function buildCharTrigrams(text: string): Set<string> {
  const norm = text.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
  const out = new Set<string>();
  if (norm.length === 0) return out;
  if (norm.length < 3) {
    out.add(norm);
    return out;
  }
  for (let i = 0; i <= norm.length - 3; i += 1) {
    out.add(norm.slice(i, i + 3));
  }
  return out;
}

export function computeTextOverlapRatio(a: string, b: string): number {
  const setA = buildCharTrigrams(a);
  const setB = buildCharTrigrams(b);
  if (setA.size === 0 && setB.size === 0) return 1;
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const gram of setA) {
    if (setB.has(gram)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export interface StepBeginEvaluation {
  allowTools: boolean;
  forceFinalSynthesis: boolean;
  reason?: string;
  systemNudge?: string;
  budgetWarning?: { usedTokens: number; maxRunTokens: number; ratio: number };
}

export interface PreToolCheckResult {
  allowed: boolean;
  shouldForceConverge?: boolean;
  code?: 'TOOL_DISABLED_FOR_RUN' | 'TOOL_CALL_BUDGET_EXHAUSTED' | 'LOOP_DETECTED';
  hintForModel?: string;
}

export interface ToolOutcomeReport {
  toolDisabled: boolean;
  switchStrategyHint?: string;
}

export interface StepProgressEvaluation {
  stagnant: boolean;
  systemNudge?: string;
}

export class LoopGuardController {
  public readonly config: LoopGuardConfig;
  private readonly preCallHistory: string[] = [];
  private readonly fullHistory: string[] = [];
  private readonly errorStreaks = new Map<string, number>();
  private readonly disabledTools = new Set<string>();

  private totalToolCalls = 0;
  private cycleTrips = 0;
  private stagnationCount = 0;
  private lastStepCombinedResult = '';
  private usedTokens = 0;
  private warningEmitted = false;

  private accumulatedActiveMs = 0;
  private runningSinceMs: number | null;

  constructor(config: Partial<LoopGuardConfig> = {}, nowMs: number = Date.now()) {
    this.config = { ...DEFAULT_LOOP_GUARD_CONFIG, ...config };
    this.runningSinceMs = nowMs;
  }

  public pauseClock(nowMs: number = Date.now()): void {
    if (this.runningSinceMs !== null) {
      this.accumulatedActiveMs += Math.max(0, nowMs - this.runningSinceMs);
      this.runningSinceMs = null;
    }
  }

  public resumeClock(nowMs: number = Date.now()): void {
    if (this.runningSinceMs === null) {
      this.runningSinceMs = nowMs;
    }
  }

  public getActiveElapsedMs(nowMs: number = Date.now()): number {
    const active = this.runningSinceMs !== null ? Math.max(0, nowMs - this.runningSinceMs) : 0;
    return this.accumulatedActiveMs + active;
  }

  public getDisabledTools(): string[] {
    return Array.from(this.disabledTools);
  }

  public getUsedTokens(): number {
    return this.usedTokens;
  }

  public getTotalToolCalls(): number {
    return this.totalToolCalls;
  }

  public recordTokenUsage(tokens: number): {
    usedTokens: number;
    warning?: { usedTokens: number; maxRunTokens: number; ratio: number };
  } {
    if (Number.isFinite(tokens) && tokens > 0) {
      this.usedTokens += Math.ceil(tokens);
    }
    const ratio = this.config.maxRunTokens > 0 ? this.usedTokens / this.config.maxRunTokens : 0;
    if (!this.warningEmitted && ratio >= this.config.tokenWarningRatio) {
      this.warningEmitted = true;
      return {
        usedTokens: this.usedTokens,
        warning: {
          usedTokens: this.usedTokens,
          maxRunTokens: this.config.maxRunTokens,
          ratio,
        },
      };
    }
    return { usedTokens: this.usedTokens };
  }

  public beginStep(stepIndex: number, nowMs: number = Date.now()): StepBeginEvaluation {
    const elapsedMs = this.getActiveElapsedMs(nowMs);
    if (elapsedMs >= this.config.wallClockTimeoutMs) {
      return {
        allowTools: false,
        forceFinalSynthesis: true,
        reason: `整轮运行超时 (${Math.round(elapsedMs / 1000)}s / ${Math.round(this.config.wallClockTimeoutMs / 1000)}s)`,
        systemNudge: '总耗时已达到上限，请停止继续调用任何工具，直接基于目前已知信息向用户给出完整总结与未尽说明。',
      };
    }

    if (this.usedTokens >= this.config.maxRunTokens) {
      return {
        allowTools: false,
        forceFinalSynthesis: true,
        reason: `累计 Token 已达上限 (${this.usedTokens}/${this.config.maxRunTokens})`,
        systemNudge: '本轮 Token 预算已耗尽，请立即停止调用工具，直接整理并输出最终答案。',
      };
    }

    if (stepIndex >= this.config.maxSteps) {
      return {
        allowTools: false,
        forceFinalSynthesis: true,
        reason: `已达最大推演步数上限 (${this.config.maxSteps})`,
        systemNudge: '已到达最大操作步数限制，请停止调用工具，直接基于目前已收集的结果总结回答用户。',
      };
    }

    if (this.totalToolCalls >= this.config.maxToolCalls) {
      return {
        allowTools: false,
        forceFinalSynthesis: true,
        reason: `已达最大工具调用总次数 (${this.config.maxToolCalls})`,
        systemNudge: '工具调用次数已满，请直接整理现有信息输出最终答复。',
      };
    }

    let budgetWarning: StepBeginEvaluation['budgetWarning'];
    const ratio = this.config.maxRunTokens > 0 ? this.usedTokens / this.config.maxRunTokens : 0;
    if (!this.warningEmitted && ratio >= this.config.tokenWarningRatio) {
      this.warningEmitted = true;
      budgetWarning = { usedTokens: this.usedTokens, maxRunTokens: this.config.maxRunTokens, ratio };
    }

    if (stepIndex === this.config.maxSteps - 1) {
      return {
        allowTools: true,
        forceFinalSynthesis: false,
        budgetWarning,
        systemNudge: '这是允许调用工具的最后一步，请在收集完最后必要信息后准备向用户做最终总结。',
      };
    }

    return {
      allowTools: true,
      forceFinalSynthesis: false,
      budgetWarning,
    };
  }

  public checkPreToolCall(input: {
    toolName: string;
    args: Record<string, unknown>;
    worldStateHash?: string;
  }): PreToolCheckResult {
    if (this.disabledTools.has(input.toolName)) {
      return {
        allowed: false,
        code: 'TOOL_DISABLED_FOR_RUN',
        hintForModel: `工具 ${input.toolName} 因连续多次失败在本轮已被临时禁用，请换用其他方法或直接作答。`,
      };
    }

    if (this.totalToolCalls >= this.config.maxToolCalls) {
      return {
        allowed: false,
        shouldForceConverge: true,
        code: 'TOOL_CALL_BUDGET_EXHAUSTED',
        hintForModel: '本轮工具调用配额已用尽，请停止调用工具并总结作答。',
      };
    }

    const preFp = computeLoopFingerprint({
      toolName: input.toolName,
      args: input.args,
      worldStateHash: input.worldStateHash,
    });
    const cycle = detectLoopCycle([...this.preCallHistory, preFp]);
    if (cycle.hasCycle) {
      this.cycleTrips += 1;
      return {
        allowed: false,
        shouldForceConverge: this.cycleTrips >= 2,
        code: 'LOOP_DETECTED',
        hintForModel: `${cycle.reason}。请更换查询/参数或改用其他工具，若无新信息请直接基于现有证据回答。`,
      };
    }

    this.preCallHistory.push(preFp);
    this.totalToolCalls += 1;
    return { allowed: true };
  }

  public recordToolOutcome(input: {
    toolName: string;
    args: Record<string, unknown>;
    worldStateHash?: string;
    resultText: string;
    isError: boolean;
  }): ToolOutcomeReport {
    const resultHash = bytesToHex(sha256(new TextEncoder().encode(input.resultText || '')));
    const fullFp = computeLoopFingerprint({
      toolName: input.toolName,
      args: input.args,
      worldStateHash: input.worldStateHash,
      resultHash,
    });
    this.fullHistory.push(fullFp);

    const postCycle = detectLoopCycle(this.fullHistory);
    if (postCycle.hasCycle) {
      this.cycleTrips += 1;
    }

    if (input.isError) {
      const nextStreak = (this.errorStreaks.get(input.toolName) ?? 0) + 1;
      this.errorStreaks.set(input.toolName, nextStreak);
      if (nextStreak >= this.config.consecutiveErrorThreshold) {
        this.disabledTools.add(input.toolName);
        return {
          toolDisabled: true,
          switchStrategyHint: `工具 ${input.toolName} 已连续失败 ${nextStreak} 次，本轮已自动禁用该工具，请切换策略或直接作答。`,
        };
      }
      if (nextStreak === 2) {
        return {
          toolDisabled: false,
          switchStrategyHint: `工具 ${input.toolName} 连续失败 2 次，请检查参数格式或改换其他途径。`,
        };
      }
    } else {
      this.errorStreaks.set(input.toolName, 0);
    }

    return { toolDisabled: false };
  }

  public evaluateStepProgress(
    outcomes: Array<{ toolName: string; resultText: string; isError: boolean; retryable?: boolean }>,
  ): StepProgressEvaluation {
    if (outcomes.length === 0) {
      return { stagnant: false };
    }

    const nonErrorTexts = outcomes
      .filter((o) => !o.isError)
      .map((o) => o.resultText.trim())
      .filter((t) => t.length > 0 && !isEmptyResultJson(t));

    // 参数截断、JSON 语法纠偏或差异锚点未命中等明确可自愈错误不累加全局停滞计数（单工具 3 次连续失败上限仍单独严格熔断）
    const hasRetryableOnlyErrors =
      nonErrorTexts.length === 0 &&
      outcomes.every((o) => o.isError && o.retryable === true);

    if (nonErrorTexts.length === 0) {
      if (!hasRetryableOnlyErrors) {
        this.stagnationCount += 1;
      }
    } else {
      const combined = nonErrorTexts.join('\n');
      const overlap =
        this.lastStepCombinedResult.length > 0
          ? computeTextOverlapRatio(combined, this.lastStepCombinedResult)
          : 0;
      this.lastStepCombinedResult = combined;
      if (overlap > 0.9) {
        this.stagnationCount += 1;
      } else {
        this.stagnationCount = 0;
      }
    }

    if (this.stagnationCount >= this.config.stagnationThreshold || this.cycleTrips >= 2) {
      return {
        stagnant: true,
        systemNudge: '连续多步未获得新的有效进展，请立刻停止重复探索，依据目前已掌握的数据直接回答用户，若证据不足请坦诚说明。',
      };
    }

    return { stagnant: false };
  }
}

function isEmptyResultJson(text: string): boolean {
  if (text === '[]' || text === '{}' || text === 'null') return true;
  try {
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed)) return parsed.length === 0;
    if (parsed && typeof parsed === 'object') {
      const r = parsed as Record<string, unknown>;
      if (Array.isArray(r.results) && r.results.length === 0) return true;
      if (Array.isArray(r.items) && r.items.length === 0) return true;
      if (r.foundCount === 0) return true;
    }
  } catch {
    return false;
  }
  return false;
}
