import { z } from 'zod';

import {
  estimateAgentMessageTokens,
  type AgentContextCompactorService,
  type AgentMessage,
  type PixoryPluginModule,
  type SessionContextMode,
} from '../../agent-core';
import { offloadOldestImagesFromMessages } from './imageOffload';

export * from './imageOffload';

function estimateMessagesTokens(messages: ReadonlyArray<AgentMessage>): number {
  let total = 0;
  for (let i = 0; i < messages.length; i += 1) {
    total += estimateAgentMessageTokens(messages[i]);
  }
  return total;
}

export interface SceneWatermarkPolicy {
  tier2TriggerRatio: number;
  tier2TargetRatio: number;
  tier3TriggerRatio: number;
  protectedTailRatio: number;
}

/**
 * §12.6 分场景 Token 水位线（兼顾长聊、角色扮演文风与重工具工作流）
 */
export const SCENE_WATERMARKS: Readonly<Record<SessionContextMode, SceneWatermarkPolicy>> = {
  general: {
    tier2TriggerRatio: 0.75,
    tier2TargetRatio: 0.50,
    tier3TriggerRatio: 0.90,
    protectedTailRatio: 0.30,
  },
  story_rp: {
    tier2TriggerRatio: 0.85,
    tier2TargetRatio: 0.60,
    tier3TriggerRatio: 0.95,
    protectedTailRatio: 0.40,
  },
  agent_work: {
    tier2TriggerRatio: 0.70,
    tier2TargetRatio: 0.45,
    tier3TriggerRatio: 0.88,
    protectedTailRatio: 0.25,
  },
};

function sliceCodePoints(text: string, maxCodePoints: number): { head: string; tail: string; total: number } {
  const cps = Array.from(text);
  const total = cps.length;
  if (total <= maxCodePoints) {
    return { head: text, tail: '', total };
  }
  const headCount = Math.max(1, Math.floor(maxCodePoints * 0.65));
  const tailCount = Math.max(1, maxCodePoints - headCount);
  return {
    head: cps.slice(0, headCount).join(''),
    tail: cps.slice(total - tailCount).join(''),
    total,
  };
}

function collectAssistantOpenedCallIds(msg: AgentMessage): string[] {
  const ids: string[] = [];
  if (msg.role !== 'assistant') {
    return ids;
  }
  if (msg.toolCalls) {
    for (const tc of msg.toolCalls) {
      if (tc.id) ids.push(tc.id);
    }
  }
  if (Array.isArray(msg.content)) {
    for (const p of msg.content) {
      if (p.type === 'tool_call' && p.toolCall.id) {
        ids.push(p.toolCall.id);
      }
    }
  }
  return ids;
}

function collectClosedToolCallIds(msg: AgentMessage): string[] {
  const ids: string[] = [];
  if (msg.role === 'tool' && msg.toolCallId) {
    ids.push(msg.toolCallId);
  }
  if (Array.isArray(msg.content)) {
    for (const p of msg.content) {
      if (p.type === 'tool_result' && p.toolCallId) {
        ids.push(p.toolCallId);
      }
    }
  }
  return ids;
}

/**
 * §24.4-3 工具配对平衡切点计算（`toolPairingBalanced`）：
 * 返回所有前缀未闭合工具调用数 === 0 的消息索引边界 `[0..n]`，
 * 确保压缩区间绝不把 `assistant(tool_call)` 与对应 `tool_result` 拦腰切断。
 */
export function findToolPairingSafeBoundaries(messages: ReadonlyArray<AgentMessage>): number[] {
  const safe: number[] = [0];
  const openIds = new Set<string>();

  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i];
    for (const id of collectAssistantOpenedCallIds(msg)) {
      openIds.add(id);
    }
    for (const id of collectClosedToolCallIds(msg)) {
      openIds.delete(id);
    }
    if (openIds.size === 0) {
      safe.push(i + 1);
    }
  }

  return safe;
}

export function isToolPairingBalanced(messages: ReadonlyArray<AgentMessage>): boolean {
  const openIds = new Set<string>();
  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i];
    for (const id of collectAssistantOpenedCallIds(msg)) {
      openIds.add(id);
    }
    for (const id of collectClosedToolCallIds(msg)) {
      if (!openIds.has(id)) {
        return false;
      }
      openIds.delete(id);
    }
  }
  return openIds.size === 0;
}

/**
 * Tier 1 零模型成本裁剪：按 Unicode 码点安全裁剪非尾部历史大体积工具返回，
 * 避免中文多字节 / Emoji 代理对被切成乱码。
 */
export function pruneToolResultsByCodePoints(
  messages: ReadonlyArray<AgentMessage>,
  options?: { keepRecentMessages?: number; maxCodePointsPerTool?: number },
): { messages: AgentMessage[]; modified: boolean } {
  const keepRecent = Math.max(2, Math.floor(options?.keepRecentMessages ?? 4));
  const maxCodePoints = Math.max(120, Math.floor(options?.maxCodePointsPerTool ?? 600));
  const protectFrom = Math.max(0, messages.length - keepRecent);
  let modified = false;

  const pruned = messages.map((msg, idx): AgentMessage => {
    if (idx >= protectFrom) {
      return msg;
    }
    if (msg.role === 'tool' && typeof msg.content === 'string') {
      const totalCps = Array.from(msg.content).length;
      if (totalCps <= maxCodePoints) {
        return msg;
      }
      modified = true;
      const sliced = sliceCodePoints(msg.content, maxCodePoints);
      const omitted = sliced.total - Array.from(sliced.head).length - Array.from(sliced.tail).length;
      return {
        ...msg,
        content: `${sliced.head}\n... [已按安全编码点裁剪历史工具输出 ${omitted} 字符] ...\n${sliced.tail}`,
      };
    }
    if (Array.isArray(msg.content)) {
      let partChanged = false;
      const nextParts = msg.content.map((p) => {
        if (p.type === 'tool_result') {
          const totalCps = Array.from(p.content).length;
          if (totalCps > maxCodePoints) {
            partChanged = true;
            const sliced = sliceCodePoints(p.content, maxCodePoints);
            const omitted = sliced.total - Array.from(sliced.head).length - Array.from(sliced.tail).length;
            return {
              ...p,
              content: `${sliced.head}\n... [已裁剪历史工具结果 ${omitted} 字符] ...\n${sliced.tail}`,
            };
          }
        }
        return p;
      });
      if (partChanged) {
        modified = true;
        return { ...msg, content: nextParts };
      }
    }
    return msg;
  });

  return { messages: pruned, modified };
}

function summarizeDroppedSliceDeterministically(dropped: ReadonlyArray<AgentMessage>): string {
  const lines: string[] = ['[历史上下文压缩摘要 — 以下内容为先前对话压缩摘要]'];
  for (let i = 0; i < dropped.length; i += 1) {
    const msg = dropped[i];
    if (msg.isInternalReminder) continue;
    const rawText =
      typeof msg.content === 'string'
        ? msg.content
        : msg.content.map((p) => (p.type === 'text' ? p.text : p.type === 'tool_call' ? `[call:${p.toolCall.name}]` : '')).join(' ');
    const cleaned = rawText.replace(/\s+/g, ' ').trim();
    if (!cleaned) continue;
    const cp = Array.from(cleaned);
    const short = cp.length > 120 ? `${cp.slice(0, 120).join('')}...` : cleaned;
    const roleLabel = msg.role === 'user' ? '用户' : msg.role === 'assistant' ? '助手' : msg.role === 'tool' ? '工具' : '系统';
    lines.push(`- ${roleLabel}: ${short}`);
  }
  return lines.slice(0, 18).join('\n');
}

export interface ContextCompactorOptions {
  reservedCompletionTokens?: number;
  maxOverflowRetries?: number;
  summarize?: (droppedMessages: AgentMessage[]) => Promise<string> | string;
}

/**
 * 构建分场景、工具配对平衡的上下文压缩器；支持 Tier 1 零模型剪枝 -> Tier 2 摘要压缩 -> Tier 3 紧急截断。
 */
export function createContextCompactorService(options?: ContextCompactorOptions): AgentContextCompactorService {
  const reservedCompletionTokens = Math.max(0, Math.floor(options?.reservedCompletionTokens ?? 2048));
  const maxTier1ToolMaxChars = 600;

  return {
    contractVersion: 1,
    id: 'pixory.context-compactor',
    async compact(input: {
      messages: AgentMessage[];
      contextMode: SessionContextMode;
      budgetTokens: number;
      usedTokens: number;
    }) {
      const policy = SCENE_WATERMARKS[input.contextMode] ?? SCENE_WATERMARKS.general;
      const effectiveBudget = Math.max(512, input.budgetTokens - reservedCompletionTokens);
      const initialTokens = Math.max(input.usedTokens, estimateMessagesTokens(input.messages));
      const initialRatio = initialTokens / effectiveBudget;

      if (initialRatio < policy.tier2TriggerRatio || input.messages.length <= 2) {
        return {
          messages: [...input.messages],
          tierApplied: 0 as const,
          tokensSaved: 0,
        };
      }

      // Tier 1a: 先行降级历史图片以挽救 Base64 上下文膨胀
      const imageOffloaded = offloadOldestImagesFromMessages(input.messages, { keepRecentImages: 1 });
      const currentMessages = imageOffloaded.offloadedCount > 0 ? imageOffloaded.messages : input.messages;

      // Tier 1b: Zero-cost Unicode-safe pruning of older tool results
      const tier1 = pruneToolResultsByCodePoints(currentMessages, {
        keepRecentMessages: 4,
        maxCodePointsPerTool: maxTier1ToolMaxChars,
      });
      const afterTier1Tokens = estimateMessagesTokens(tier1.messages);
      const tier1Ratio = afterTier1Tokens / effectiveBudget;

      if (
        (tier1.modified || imageOffloaded.offloadedCount > 0) &&
        tier1Ratio <= policy.tier2TriggerRatio &&
        tier1Ratio < policy.tier3TriggerRatio
      ) {
        return {
          messages: tier1.messages,
          tierApplied: 1 as const,
          tokensSaved: Math.max(0, initialTokens - afterTier1Tokens),
        };
      }

      // Determine safe cut boundaries respecting toolPairingBalanced invariant
      const safeBoundaries = findToolPairingSafeBoundaries(tier1.messages);
      const minProtectedTailTokens = Math.max(256, Math.floor(afterTier1Tokens * policy.protectedTailRatio));
      let tailTokens = 0;
      let maxCutIndex = 0;
      for (let i = tier1.messages.length - 1; i >= 0; i -= 1) {
        tailTokens += estimateMessagesTokens([tier1.messages[i]]);
        if (tailTokens >= minProtectedTailTokens) {
          maxCutIndex = i;
          break;
        }
      }

      const chooseCutIndex = (targetRatio: number, allowAggressiveCut: boolean): number => {
        const targetBudgetTokens = Math.max(256, Math.floor(effectiveBudget * targetRatio));
        const limitBound = allowAggressiveCut ? tier1.messages.length - 1 : maxCutIndex;
        let chosen = 0;
        for (const bound of safeBoundaries) {
          if (bound <= 0 || bound > limitBound) continue;
          const remainingTokens = estimateMessagesTokens(tier1.messages.slice(bound));
          chosen = bound;
          if (remainingTokens <= targetBudgetTokens) {
            return bound;
          }
        }
        return chosen;
      };

      const isEmergency = initialRatio >= policy.tier3TriggerRatio || tier1Ratio >= policy.tier3TriggerRatio;
      let cutIdx = chooseCutIndex(policy.tier2TargetRatio, isEmergency);
      let tier: 1 | 2 | 3 = isEmergency ? 3 : 2;

      if (cutIdx <= 0 && safeBoundaries.length > 2) {
        // Fallback to earliest non-zero safe boundary if tail ratio left 0 cut room under overflow
        const secondToLast = safeBoundaries[safeBoundaries.length - 2];
        if (secondToLast > 0) {
          cutIdx = secondToLast;
          tier = 3;
        }
      }

      if (cutIdx <= 0) {
        const saved = Math.max(0, initialTokens - afterTier1Tokens);
        return {
          messages: tier1.messages,
          tierApplied: tier1.modified && saved > 0 ? (1 as const) : (0 as const),
          tokensSaved: saved,
        };
      }

      const dropped = tier1.messages.slice(0, cutIdx);
      const preservedTail = tier1.messages.slice(cutIdx);
      const summaryText = options?.summarize
        ? await options.summarize(dropped)
        : summarizeDroppedSliceDeterministically(dropped);

      const bridgeMessage: AgentMessage = {
        id: `compact_bridge_${Date.now()}_${cutIdx}`,
        role: 'user',
        content: summaryText,
        isInternalReminder: true,
        timestamp: Date.now(),
      };

      const compacted = [bridgeMessage, ...preservedTail];
      const finalTokens = estimateMessagesTokens(compacted);
      return {
        messages: compacted,
        tierApplied: tier,
        tokensSaved: Math.max(0, initialTokens - finalTokens),
      };
    },
  };
}

export function createLegacyPassthroughCompactorService(): AgentContextCompactorService {
  return {
    contractVersion: 1,
    id: 'pixory.context-compactor-legacy',
    async compact(input) {
      return {
        messages: [...input.messages],
        tierApplied: 0 as const,
        tokensSaved: 0,
      };
    },
  };
}

const compactorSettingsSchema = z.object({
  mode: z.enum(['token_watermark', 'legacy']).optional(),
  reservedCompletionTokens: z.number().int().min(0).max(65536).optional(),
  maxOverflowRetries: z.number().int().min(0).max(4).optional(),
});

const MAX_TRACKED_RUNS = 200;

function setBoundedRunState<V>(map: Map<string, V>, key: string, value: V): void {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= MAX_TRACKED_RUNS) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

export interface ContextCompactorPluginHooksInput {
  contextMode?: SessionContextMode;
  getContextMode?: (runId: string) => SessionContextMode | undefined;
  getBudgetTokens?: (runId: string) => number | undefined;
  onCompactionApplied?: (info: {
    runId: string;
    surfaceReplaceGeneration: number;
    tierApplied: 0 | 1 | 2 | 3;
    tokensSaved: number;
  }) => void;
  compactorOptions?: ContextCompactorOptions;
}

/**
 * 构建支持接入 Cordis `agent/pre-step` 与 `agent/request-error` 步内溢出自救的压缩器插件
 */
export function createContextCompactorPlugin(
  runtimeOpts?: ContextCompactorPluginHooksInput,
): PixoryPluginModule {
  return {
    id: 'pixory.context-compactor',
    apiVersion: 1,
    name: '智能上下文压缩器（按场景 Token 水位线）',
    version: '1.0.0',
    category: 'system',
    spacePolicy: 'all',
    settingsSchema: compactorSettingsSchema,
    apply(ctx, config) {
      const parsed = compactorSettingsSchema.safeParse(config ?? {});
      const mode = parsed.success ? parsed.data.mode ?? 'token_watermark' : 'token_watermark';
      const maxOverflowRetries = parsed.success ? parsed.data.maxOverflowRetries ?? 2 : 2;
      const reservedCompletionTokens =
        parsed.success && parsed.data.reservedCompletionTokens !== undefined
          ? parsed.data.reservedCompletionTokens
          : runtimeOpts?.compactorOptions?.reservedCompletionTokens ?? 2048;

      if (mode === 'legacy') {
        ctx.provide('agent.contextCompactor', createLegacyPassthroughCompactorService());
        return;
      }

      const compactor = createContextCompactorService({
        ...runtimeOpts?.compactorOptions,
        reservedCompletionTokens,
      });
      ctx.provide('agent.contextCompactor', compactor);

      const surfaceGenByRun = new Map<string, number>();
      const latestMessagesByRun = new Map<string, AgentMessage[]>();

      ctx.on('agent/pre-step', async (payload, next) => {
        const prevResult = await next();
        if (prevResult.kind === 'reject') {
          return prevResult;
        }
        const effectiveMsgs = prevResult.startsRequestSeries
          ? prevResult.messages
          : [...payload.messages, ...prevResult.messages];
        setBoundedRunState(latestMessagesByRun, payload.runId, effectiveMsgs);

        const budgetTokens = runtimeOpts?.getBudgetTokens?.(payload.runId);
        if (!budgetTokens || budgetTokens <= 0) {
          return prevResult;
        }
        const usedTokens = estimateMessagesTokens(effectiveMsgs);
        const effectiveMode =
          runtimeOpts?.getContextMode?.(payload.runId) ?? runtimeOpts?.contextMode ?? 'general';
        const result = await compactor.compact({
          messages: effectiveMsgs,
          contextMode: effectiveMode,
          budgetTokens,
          usedTokens,
        });
        if (result.tierApplied > 0 && result.tokensSaved > 0) {
          const nextGen = (surfaceGenByRun.get(payload.runId) ?? 0) + 1;
          setBoundedRunState(surfaceGenByRun, payload.runId, nextGen);
          setBoundedRunState(latestMessagesByRun, payload.runId, result.messages);
          runtimeOpts?.onCompactionApplied?.({
            runId: payload.runId,
            surfaceReplaceGeneration: nextGen,
            tierApplied: result.tierApplied,
            tokensSaved: result.tokensSaved,
          });
          return {
            kind: 'enter',
            messages: result.messages,
            startsRequestSeries: true,
          };
        }
        return prevResult;
      });

      ctx.on('agent/request-error', async (payload, next) => {
        const isOverflow =
          payload.errorCode === 'CONTEXT_WINDOW_EXCEEDED' ||
          /CONTEXT_WINDOW_EXCEEDED|context.{0,20}(length|window|exceed)/i.test(payload.error.message);
        if (!isOverflow || payload.attempt >= maxOverflowRetries) {
          return next();
        }
        const tracked = latestMessagesByRun.get(payload.runId);
        if (!tracked || tracked.length <= 2) {
          return next();
        }
        const usedTokens = estimateMessagesTokens(tracked);
        const emergencyBudget = Math.max(512, Math.floor(usedTokens * 0.6) + reservedCompletionTokens);
        const result = await compactor.compact({
          messages: tracked,
          contextMode: runtimeOpts?.contextMode ?? 'agent_work',
          budgetTokens: emergencyBudget,
          usedTokens,
        });
        if (result.tierApplied > 0 && result.tokensSaved > 0) {
          const nextGen = (surfaceGenByRun.get(payload.runId) ?? 0) + 1;
          setBoundedRunState(surfaceGenByRun, payload.runId, nextGen);
          setBoundedRunState(latestMessagesByRun, payload.runId, result.messages);
          runtimeOpts?.onCompactionApplied?.({
            runId: payload.runId,
            surfaceReplaceGeneration: nextGen,
            tierApplied: result.tierApplied,
            tokensSaved: result.tokensSaved,
          });
          return {
            kind: 'retry',
            reason: `emergency_compaction_tier_${result.tierApplied}_gen_${nextGen}`,
            messages: result.messages,
          };
        }
        return next();
      });

      ctx.effect(() => {
        surfaceGenByRun.clear();
        latestMessagesByRun.clear();
      });
    },
  };
}

export const contextCompactorPlugin: PixoryPluginModule = createContextCompactorPlugin();

export const legacyPassthroughCompactorPlugin: PixoryPluginModule = {
  id: 'pixory.context-compactor-legacy',
  apiVersion: 1,
  name: '传统透传压缩器（兜底模式）',
  version: '1.0.0',
  category: 'system',
  spacePolicy: 'all',
  apply(ctx) {
    ctx.provide('agent.contextCompactor', createLegacyPassthroughCompactorService());
  },
};
