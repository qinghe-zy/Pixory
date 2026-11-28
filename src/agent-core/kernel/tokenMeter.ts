/**
 * 全成分 Token 计量器与真实 Usage EMA 自校准追踪器（零宿主依赖）
 *
 * 与既有 aiContextBudget 保持基线口径兼容，补齐 tools Schema、toolCalls、tool_result、images 等开销，
 * 并基于供应商真实返回的 promptTokens 用 EMA (alpha=0.25) 持续校准系数。
 */
import type { AgentMessage, AgentToolDefinition, AgentTurnAttachment } from './types';

export interface TokenEstimateOptions {
  isDeepSeek?: boolean;
  providerProtocol?: string;
  providerType?: string;
  safetyMargin?: number;
}

function isCjkCodeUnit(code: number): boolean {
  return (
    (code >= 0x3400 && code <= 0x9fff) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0x3040 && code <= 0x30ff) ||
    (code >= 0xac00 && code <= 0xd7af)
  );
}

export function estimateBaselineTokens(value: string, options?: TokenEstimateOptions): number {
  if (!value) return 0;
  let cjkChars = 0;
  for (let i = 0; i < value.length; i += 1) {
    if (isCjkCodeUnit(value.charCodeAt(i))) {
      cjkChars += 1;
    }
  }
  const nonCjkChars = Math.max(0, value.length - cjkChars);

  const hasCalibration = Boolean(
    options && (options.providerProtocol || options.providerType || options.isDeepSeek !== undefined),
  );
  if (!hasCalibration) {
    return Math.max(1, Math.ceil(cjkChars * 0.8) + Math.ceil(nonCjkChars / 4));
  }

  const isDeepSeek = Boolean(
    options?.isDeepSeek ||
      options?.providerProtocol === 'deepseek' ||
      options?.providerType === 'deepseek',
  );
  const cjkMultiplier = isDeepSeek ? 0.85 : 1.25;
  const nonCjkMultiplier = isDeepSeek ? 0.25 : 0.26;
  const safetyMargin =
    typeof options?.safetyMargin === 'number' && Number.isFinite(options.safetyMargin)
      ? options.safetyMargin
      : isDeepSeek
        ? 0.02
        : 0.06;

  const base = Math.ceil(cjkChars * cjkMultiplier) + Math.ceil(nonCjkChars * nonCjkMultiplier);
  return Math.max(1, Math.ceil(base * (1 + safetyMargin)));
}

export function estimateAgentMessageTokens(
  msg: AgentMessage,
  options?: TokenEstimateOptions,
): number {
  let tokens = 16; // 消息角色与 JSON 结构框架开销
  if (typeof msg.content === 'string') {
    tokens += estimateBaselineTokens(msg.content, options);
  } else if (Array.isArray(msg.content)) {
    for (const part of msg.content) {
      if (part.type === 'text') {
        tokens += estimateBaselineTokens(part.text, options);
      } else if (part.type === 'thinking') {
        tokens += estimateBaselineTokens(part.thinking, options);
      } else if (part.type === 'tool_result') {
        tokens += estimateBaselineTokens(part.content, options) + 8;
      } else if (part.type === 'tool_call') {
        tokens +=
          estimateBaselineTokens(part.toolCall.name, options) +
          estimateBaselineTokens(part.toolCall.arguments, options) +
          12;
      } else if (part.type === 'server_tool_use') {
        tokens +=
          estimateBaselineTokens(part.name, options) +
          estimateBaselineTokens(JSON.stringify(part.input || {}), options) +
          12;
      } else if (part.type === 'server_tool_result') {
        tokens += estimateBaselineTokens(JSON.stringify(part.content ?? ''), options) + 10;
      } else if (part.type === 'image') {
        tokens += 4096;
      }
    }
  }

  if (msg.toolCalls && msg.toolCalls.length > 0) {
    for (const tc of msg.toolCalls) {
      tokens +=
        estimateBaselineTokens(tc.name, options) +
        estimateBaselineTokens(tc.arguments, options) +
        12;
    }
  }
  return tokens;
}

export function estimateToolDefinitionsTokens(
  tools: AgentToolDefinition[] | undefined,
  options?: TokenEstimateOptions,
): number {
  if (!tools || tools.length === 0) return 0;
  let tokens = 24;
  for (const tool of tools) {
    tokens +=
      estimateBaselineTokens(tool.name, options) +
      estimateBaselineTokens(tool.description, options) +
      estimateBaselineTokens(JSON.stringify(tool.parameters ?? {}), options) +
      16;
  }
  return tokens;
}

export interface EstimateAgentRequestTokensInput {
  systemPrompt?: string;
  systemSections?: string[];
  tools?: AgentToolDefinition[];
  messages: AgentMessage[];
  attachments?: AgentTurnAttachment[];
  userInput?: string;
  options?: TokenEstimateOptions;
}

export interface AgentRequestTokenBreakdown {
  systemTokens: number;
  toolsTokens: number;
  historyTokens: number;
  attachmentsTokens: number;
  userInputTokens: number;
  totalInputTokens: number;
}

export function estimateAgentRequestTokens(
  input: EstimateAgentRequestTokensInput,
): AgentRequestTokenBreakdown {
  let systemTokens = input.systemPrompt ? estimateBaselineTokens(input.systemPrompt, input.options) : 0;
  if (input.systemSections) {
    for (const sec of input.systemSections) {
      if (sec) systemTokens += estimateBaselineTokens(sec, input.options) + 8;
    }
  }

  const toolsTokens = estimateToolDefinitionsTokens(input.tools, input.options);

  let historyTokens = 0;
  for (const msg of input.messages) {
    historyTokens += estimateAgentMessageTokens(msg, input.options);
  }

  const attachmentsTokens = (input.attachments?.length ?? 0) * 4096;
  const userInputTokens = input.userInput
    ? estimateBaselineTokens(input.userInput, input.options) + 16
    : 0;

  return {
    systemTokens,
    toolsTokens,
    historyTokens,
    attachmentsTokens,
    userInputTokens,
    totalInputTokens:
      systemTokens + toolsTokens + historyTokens + attachmentsTokens + userInputTokens + 32,
  };
}

export interface TokenCalibrationEntry {
  factor: number;
  sampleCount: number;
  lastObservedPromptTokens: number;
}

const MIN_CALIBRATION_FACTOR = 0.65;
const MAX_CALIBRATION_FACTOR = 1.8;
const CALIBRATION_EMA_ALPHA = 0.25;

function clampCalibrationFactor(value: number): number {
  return Math.max(MIN_CALIBRATION_FACTOR, Math.min(MAX_CALIBRATION_FACTOR, value));
}

export class TokenCalibrationTracker {
  private readonly entries = new Map<string, TokenCalibrationEntry>();

  public getFactor(modelKey: string): number {
    return this.entries.get(modelKey)?.factor ?? 1;
  }

  public getEntry(modelKey: string): TokenCalibrationEntry | undefined {
    const item = this.entries.get(modelKey);
    return item ? { ...item } : undefined;
  }

  public recordObservedUsage(
    modelKey: string,
    rawEstimatedInputTokens: number,
    actualPromptTokens: number,
  ): TokenCalibrationEntry | null {
    if (
      !modelKey ||
      !Number.isFinite(rawEstimatedInputTokens) ||
      !Number.isFinite(actualPromptTokens) ||
      rawEstimatedInputTokens <= 0 ||
      actualPromptTokens <= 0
    ) {
      return null;
    }
    const ratio = clampCalibrationFactor(actualPromptTokens / rawEstimatedInputTokens);
    const prev = this.entries.get(modelKey);
    const nextFactor = prev
      ? clampCalibrationFactor(
          (1 - CALIBRATION_EMA_ALPHA) * prev.factor + CALIBRATION_EMA_ALPHA * ratio,
        )
      : ratio;

    const updated: TokenCalibrationEntry = {
      factor: nextFactor,
      sampleCount: (prev?.sampleCount ?? 0) + 1,
      lastObservedPromptTokens: actualPromptTokens,
    };
    this.entries.set(modelKey, updated);
    return { ...updated };
  }

  public applyCalibration(rawTokens: number, modelKey: string): number {
    if (!Number.isFinite(rawTokens) || rawTokens <= 0) return 0;
    return Math.ceil(rawTokens * this.getFactor(modelKey));
  }

  public exportState(): Record<string, TokenCalibrationEntry> {
    const out: Record<string, TokenCalibrationEntry> = {};
    for (const [k, v] of this.entries.entries()) {
      out[k] = { ...v };
    }
    return out;
  }

  public importState(raw: Record<string, TokenCalibrationEntry> | null | undefined): void {
    if (!raw || typeof raw !== 'object') return;
    for (const [k, v] of Object.entries(raw)) {
      if (
        v &&
        Number.isFinite(v.factor) &&
        Number.isFinite(v.sampleCount) &&
        Number.isFinite(v.lastObservedPromptTokens)
      ) {
        this.entries.set(k, {
          factor: clampCalibrationFactor(v.factor),
          sampleCount: Math.max(0, Math.floor(v.sampleCount)),
          lastObservedPromptTokens: Math.max(0, Math.floor(v.lastObservedPromptTokens)),
        });
      }
    }
  }
}
