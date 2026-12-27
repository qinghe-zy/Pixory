import type {
  ILlmStreamClient,
  LlmRole,
  LlmTokenUsage,
  LlmTransportMessage,
  LlmTransportOptions,
} from './types';

const resolveFetchFn = (): typeof fetch => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const expoMod = require('expo/fetch');
    if (typeof expoMod?.fetch === 'function') return expoMod.fetch;
  } catch {}
  return globalThis.fetch;
};

function resolveChatEndpoint(baseUrl: string, protocol?: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (protocol === 'anthropic') {
    if (trimmed.endsWith('/v1/messages') || trimmed.endsWith('/messages')) {
      return trimmed;
    }
    if (trimmed.endsWith('/v1')) {
      return `${trimmed}/messages`;
    }
    return `${trimmed}/v1/messages`;
  }

  if (trimmed.endsWith('/chat/completions')) {
    return trimmed;
  }
  if (trimmed.endsWith('/v1')) {
    return `${trimmed}/chat/completions`;
  }
  return `${trimmed}/v1/chat/completions`;
}

const originsWithoutStreamOptions = new Set<string>();

function normalizeStreamOriginKey(endpoint: string): string {
  try {
    return new URL(endpoint).origin.toLowerCase();
  } catch {
    return endpoint.trim().toLowerCase();
  }
}

export function mergeTokenUsage(
  prev: LlmTokenUsage | null,
  next: LlmTokenUsage
): LlmTokenUsage {
  const promptTokens = next.promptTokens ?? prev?.promptTokens;
  const completionTokens = next.completionTokens ?? prev?.completionTokens;
  const cachedPromptTokens = next.cachedPromptTokens ?? prev?.cachedPromptTokens;
  const cacheCreationTokens = next.cacheCreationTokens ?? prev?.cacheCreationTokens;
  const totalTokens =
    next.totalTokens ??
    (promptTokens !== undefined && completionTokens !== undefined
      ? promptTokens + completionTokens
      : prev?.totalTokens);
  const cacheHitRatio =
    promptTokens && promptTokens > 0 && cachedPromptTokens !== undefined
      ? Math.min(1, Math.max(0, cachedPromptTokens / promptTokens))
      : next.cacheHitRatio ?? prev?.cacheHitRatio;

  return {
    promptTokens,
    completionTokens,
    cachedPromptTokens,
    cacheCreationTokens,
    totalTokens,
    cacheHitRatio,
  };
}

function parseTokenUsage(rawUsage: any): LlmTokenUsage | undefined {
  if (!rawUsage || typeof rawUsage !== 'object') return undefined;

  const cachedPromptTokens =
    typeof rawUsage.prompt_cache_hit_tokens === 'number'
      ? rawUsage.prompt_cache_hit_tokens // DeepSeek
      : typeof rawUsage.prompt_tokens_details?.cached_tokens === 'number'
        ? rawUsage.prompt_tokens_details.cached_tokens // OpenAI
        : typeof rawUsage.input_tokens_details?.cached_tokens === 'number'
          ? rawUsage.input_tokens_details.cached_tokens // OpenAI Responses / relay
          : typeof rawUsage.cache_read_input_tokens === 'number'
            ? rawUsage.cache_read_input_tokens // Anthropic
            : typeof rawUsage.cached_tokens === 'number'
              ? rawUsage.cached_tokens // Generic relay
              : typeof rawUsage.usageMetadata?.cachedContentTokenCount === 'number' // Gemini
                ? rawUsage.usageMetadata.cachedContentTokenCount
                : typeof rawUsage.cachedContentTokenCount === 'number' // Gemini direct
                  ? rawUsage.cachedContentTokenCount
                  : undefined;

  const cacheCreationTokens =
    typeof rawUsage.cache_creation_input_tokens === 'number' // Anthropic write
      ? rawUsage.cache_creation_input_tokens
      : undefined;

  const rawPromptTokens =
    typeof rawUsage.prompt_tokens === 'number'
      ? rawUsage.prompt_tokens
      : typeof rawUsage.input_tokens === 'number'
        ? rawUsage.input_tokens
        : typeof rawUsage.promptTokenCount === 'number' // Gemini
          ? rawUsage.promptTokenCount
          : undefined;

  // Real Anthropic Messages API reports input_tokens as uncached-only (smaller than cache_read_input_tokens),
  // whereas some relays report input_tokens as already including cached tokens.
  const promptTokens =
    rawPromptTokens !== undefined &&
    typeof rawUsage.prompt_tokens !== 'number' &&
    typeof rawUsage.input_tokens === 'number' &&
    cachedPromptTokens !== undefined &&
    rawPromptTokens < cachedPromptTokens
      ? rawPromptTokens + cachedPromptTokens + (cacheCreationTokens ?? 0)
      : rawPromptTokens;

  const completionTokens =
    typeof rawUsage.completion_tokens === 'number'
      ? rawUsage.completion_tokens
      : typeof rawUsage.output_tokens === 'number'
        ? rawUsage.output_tokens
        : typeof rawUsage.candidatesTokenCount === 'number' // Gemini
          ? rawUsage.candidatesTokenCount
          : undefined;

  const totalTokens =
    typeof rawUsage.total_tokens === 'number'
      ? rawUsage.total_tokens
      : typeof rawUsage.totalTokenCount === 'number' // Gemini
        ? rawUsage.totalTokenCount
        : promptTokens !== undefined && completionTokens !== undefined
          ? promptTokens + completionTokens
          : undefined;

  const cacheHitRatio =
    promptTokens && promptTokens > 0 && cachedPromptTokens !== undefined
      ? Math.min(1, Math.max(0, cachedPromptTokens / promptTokens))
      : undefined;

  return {
    promptTokens,
    completionTokens,
    cachedPromptTokens,
    cacheCreationTokens,
    totalTokens,
    cacheHitRatio,
  };
}

export function parseSseLine(line: string): { delta: string | null; reasoning?: string | null; usage?: LlmTokenUsage; isDone?: boolean; finishReason?: string | null } {
  const trimmed = line.trim();
  if (!trimmed.startsWith('data:')) return { delta: null };
  const payload = trimmed.slice(5).trim();
  if (payload === '[DONE]') return { delta: null, isDone: true, finishReason: 'stop' };

  try {
    const json = JSON.parse(payload);
    let delta: string | null = null;
    let reasoning: string | null = null;
    let isDone = false;
    let finishReason: string | null = null;

    // OpenAI / DeepSeek delta & reasoning
    const choice = json.choices?.[0];
    const openAiDelta = choice?.delta?.content;
    const openAiReasoning = choice?.delta?.reasoning_content ?? choice?.delta?.reasoning;
    if (choice?.finish_reason && choice.finish_reason !== 'null') {
      // Do NOT set isDone=true on finish_reason: OpenAI / DeepSeek / OpenAI-compatible relays
      // emit the trailing usage chunk AFTER finish_reason and BEFORE `data: [DONE]`.
      finishReason = String(choice.finish_reason);
    }

    if (typeof openAiReasoning === 'string' && openAiReasoning.length > 0) {
      reasoning = openAiReasoning;
    }

    if (typeof openAiDelta === 'string') {
      delta = openAiDelta;
    } else if (
      json.type === 'content_block_delta' &&
      typeof json.delta?.thinking === 'string' &&
      json.delta.thinking.length > 0
    ) {
      // Anthropic thinking_delta
      reasoning = json.delta.thinking;
    } else if (json.type === 'content_block_delta' && json.delta?.text) {
      // Anthropic delta
      delta = json.delta.text;
    } else if (json.type === 'message_delta' && json.delta?.stop_reason) {
      // Wait for `message_stop` (or EOF) so trailing usage / metadata frames are not truncated.
      finishReason = String(json.delta.stop_reason);
    } else if (json.type === 'message_stop') {
      isDone = true;
      finishReason = 'stop';
    }

    const usage = parseTokenUsage(json.usage || json.message?.usage || json.usageMetadata);
    return { delta, reasoning, usage, isDone, finishReason };
  } catch {
    return { delta: null };
  }
}

export function mergeLayer4IntoUserContent(
  userContent: string | Array<{ type: string; text?: string; image_url?: any }>,
  anchorText: string
): string | Array<{ type: string; text?: string; image_url?: any }> {
  if (!anchorText || !anchorText.trim()) return userContent;
  const wrapped = `\n<context_anchor>\n${anchorText.trim()}\n</context_anchor>\n`;
  if (typeof userContent === 'string') {
    return `${wrapped}${userContent}`.trim();
  }
  if (Array.isArray(userContent)) {
    let merged = false;
    const cloned = userContent.map((item) => {
      if (item.type === 'text' && !merged) {
        merged = true;
        return { ...item, text: `${wrapped}${item.text || ''}`.trim() };
      }
      return item;
    });
    if (!merged) {
      cloned.unshift({ type: 'text', text: wrapped.trim() });
    }
    return cloned;
  }
  return userContent;
}

/**
 * 传输层消息合规化与前缀缓存收敛器：
 * 1. 确保开头的 system 节点（Layer 1 / Layer 2）保持绝对纯净。
 * 2. 若中间出现后置的 system 节点（如 Layer 4 场记层），安全折叠进末尾 user 节点（使用 <context_anchor>），
 *    防止 OpenAI / DeepSeek / Gemini 等网关因后置 system 报 400 校验错误。
 * 3. 针对 Anthropic 协议，构造支持 cache_control 的结构。
 */
export function normalizeMessagesForTransport(
  messages: LlmTransportMessage[],
  protocol?: string
): {
  normalizedMessages: LlmTransportMessage[];
  anthropicSystem?: Array<{ type: 'text'; text: string; cache_control?: { type: 'ephemeral' } }>;
  anthropicMessages?: any[];
} {
  // 分离头部 system 与后续消息
  let firstNonSystemIdx = messages.findIndex((m) => m.role !== 'system');
  if (firstNonSystemIdx === -1) {
    firstNonSystemIdx = messages.length;
  }

  const leadingSystemMsgs = messages.slice(0, firstNonSystemIdx);
  const remainderMsgs = messages.slice(firstNonSystemIdx);

  // 检查 remainderMsgs 中是否有 trailing system（如 Layer 4）
  const trailingSystemMsgs = remainderMsgs.filter((m) => m.role === 'system');
  const nonSystemRemainder = remainderMsgs.filter((m) => m.role !== 'system');

  let normalizedRemainder = nonSystemRemainder;
  if (trailingSystemMsgs.length > 0) {
    const trailingSystemText = trailingSystemMsgs
      .map((m) => (typeof m.content === 'string' ? m.content : ''))
      .filter(Boolean)
      .join('\n\n');

    let lastUserIdx = -1;
    for (let i = normalizedRemainder.length - 1; i >= 0; i--) {
      if (normalizedRemainder[i].role === 'user') {
        lastUserIdx = i;
        break;
      }
    }

    if (lastUserIdx !== -1) {
      normalizedRemainder = normalizedRemainder.map((msg, idx) => {
        if (idx === lastUserIdx) {
          return {
            ...msg,
            content: mergeLayer4IntoUserContent(msg.content as any, trailingSystemText) as any,
          };
        }
        return msg;
      });
    } else {
      normalizedRemainder = [
        ...normalizedRemainder,
        {
          role: 'user',
          content: `<context_anchor>\n${trailingSystemText}\n</context_anchor>`,
        },
      ];
    }
  }

  // 严格保证角色交替 (Roles Must Alternate Guard):
  // 遍历 normalizedRemainder，将连续相同的角色节点安全合并（使用 \n），从根源杜绝 DeepSeek/Claude 400 Bad Request
  const alternatingRemainder: LlmTransportMessage[] = [];
  for (const msg of normalizedRemainder) {
    const prev = alternatingRemainder[alternatingRemainder.length - 1];
    if (prev && prev.role === msg.role) {
      if (typeof prev.content === 'string' && typeof msg.content === 'string') {
        prev.content = `${prev.content}\n${msg.content}`;
      } else {
        const prevParts = typeof prev.content === 'string' ? [{ type: 'text', text: prev.content }] : prev.content;
        const msgParts = typeof msg.content === 'string' ? [{ type: 'text', text: msg.content }] : msg.content;
        prev.content = [...prevParts, ...msgParts] as any;
      }
    } else {
      alternatingRemainder.push({ ...msg });
    }
  }

  if (protocol === 'anthropic') {
    const anthropicSystem: Array<{ type: 'text'; text: string; cache_control?: { type: 'ephemeral' } }> = [];

    // Breakpoint 1: Layer 1 静态人设与协议
    const l1 = leadingSystemMsgs[0];
    const l1Text = typeof l1?.content === 'string' ? l1.content.trim() : '';
    if (l1Text) {
      anthropicSystem.push({
        type: 'text',
        text: l1Text,
        cache_control: { type: 'ephemeral' },
      });
    }

    // Breakpoint 2: Layer 2 世代摘要与核心事实（仅当非空时 push，防 400 报错）
    if (leadingSystemMsgs.length > 1) {
      const remainingSystemText = leadingSystemMsgs
        .slice(1)
        .map((m) => (typeof m.content === 'string' ? m.content.trim() : ''))
        .filter((t) => t.length > 0)
        .join('\n\n');

      if (remainingSystemText.length > 0) {
        anthropicSystem.push({
          type: 'text',
          text: remainingSystemText,
          cache_control: { type: 'ephemeral' },
        });
      }
    }

    // Breakpoint 3: 挂在历史视窗倒数第二条消息（即历史末尾），如只有单条用户消息则挂在该条用户消息末尾
    const targetCheckpointIdx =
      alternatingRemainder.length >= 2 ? alternatingRemainder.length - 2 : alternatingRemainder.length - 1;

    const anthropicMessages = alternatingRemainder.map((m, idx) => {
      const isThirdCheckpoint = idx === targetCheckpointIdx && targetCheckpointIdx >= 0;
      if (typeof m.content === 'string') {
        if (isThirdCheckpoint && m.content.trim().length > 0) {
          return {
            role: m.role,
            content: [
              {
                type: 'text',
                text: m.content,
                cache_control: { type: 'ephemeral' },
              },
            ],
          };
        }
        return { role: m.role, content: m.content };
      }
      if (Array.isArray(m.content)) {
        if (isThirdCheckpoint && m.content.length > 0) {
          const clonedParts = [...m.content];
          const lastPart = clonedParts[clonedParts.length - 1];
          clonedParts[clonedParts.length - 1] = {
            ...lastPart,
            cache_control: { type: 'ephemeral' },
          } as any;
          return { role: m.role, content: clonedParts };
        }
        return { role: m.role, content: m.content };
      }
      return m;
    });

    return {
      normalizedMessages: [
        ...leadingSystemMsgs,
        ...alternatingRemainder,
      ],
      anthropicSystem,
      anthropicMessages,
    };
  }

  // 非 Claude 渠道（OpenAI / Gemini / DeepSeek 等网关）：若存在多个 leading system，安全合并为单条 system，防 400 错误
  const mergedLeadingSystem: LlmTransportMessage[] = [];
  if (leadingSystemMsgs.length > 1) {
    const combinedSystemText = leadingSystemMsgs
      .map((m) => (typeof m.content === 'string' ? m.content : ''))
      .filter((t) => t.trim().length > 0)
      .join('\n\n');
    if (combinedSystemText.length > 0) {
      mergedLeadingSystem.push({ role: 'system', content: combinedSystemText });
    }
  } else if (leadingSystemMsgs.length === 1) {
    mergedLeadingSystem.push(leadingSystemMsgs[0]);
  }

  const normalizedMessages: LlmTransportMessage[] = [
    ...mergedLeadingSystem,
    ...alternatingRemainder,
  ];

  return { normalizedMessages };
}

/**
 * 传输层 1-Shot 快速透明重试控制器
 * 捕获网络握手微抖动或网关瞬时 502/503/504 换机抖动，退避 350ms 后静默重试一次
 */
async function fetchWithOneShotRetry(
  fetchFn: (url: any, init?: any) => Promise<any>,
  endpoint: string,
  init: RequestInit,
  abortSignal?: AbortSignal
): Promise<Response> {
  try {
    const res = await fetchFn(endpoint, init);
    if (!res.ok && [502, 503, 504].includes(res.status) && !abortSignal?.aborted) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      if (!abortSignal?.aborted) {
        return await fetchFn(endpoint, init);
      }
    }
    return res;
  } catch (err: any) {
    if (abortSignal?.aborted) {
      throw err;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
    if (abortSignal?.aborted) {
      throw err;
    }
    return await fetchFn(endpoint, init);
  }
}

export const REASONING_MODEL_REGEX =
  /r1|reasoner|reasoning|thinking|qwq|o1|o3|deepseek-v4|gpt-5|gemini-2\.5|claude-sonnet-4\.5|claude-haiku-4\.5/i;
const O4_MODEL_REGEX = /(?:^|[/-])o4(?:-|$)/i;

export function isNativeReasoningModelId(
  modelId?: string | null,
  supportsThinking?: boolean
): boolean {
  return (
    Boolean(supportsThinking) ||
    REASONING_MODEL_REGEX.test(modelId || '') ||
    O4_MODEL_REGEX.test(modelId || '')
  );
}

export const isReasoningModelTarget = isNativeReasoningModelId;
export const isReasoningModel = isNativeReasoningModelId;

export function clampThinkingBudgetTokens(budgetTokens?: number): number | undefined {
  if (typeof budgetTokens !== 'number' || !Number.isFinite(budgetTokens)) {
    return undefined;
  }
  return Math.min(2048, Math.max(1024, Math.round(budgetTokens)));
}

function supportsOpenAiReasoningEffort(modelId?: string | null): boolean {
  const normalized = (modelId || '').trim().toLowerCase();
  if (!normalized) return false;
  if (/^(?:o1-mini|o1-preview)\b/.test(normalized) || /-chat\b/.test(normalized)) {
    return false;
  }
  return /^(?:o1|o3|o4|gpt-5)(?:-|$)/.test(normalized);
}

function isKnownHybridDeepSeekEndpoint(baseUrl: string, modelId?: string | null): boolean {
  try {
    const raw = baseUrl.trim();
    const url = raw.startsWith('http://') || raw.startsWith('https://') ? raw : `https://${raw}`;
    const host = new URL(url).hostname.toLowerCase();
    return (
      (host === 'api.deepseek.com' || host.endsWith('.deepseek.com')) &&
      /^deepseek-v\d+/i.test(modelId || '')
    );
  } catch {
    return false;
  }
}

interface SseStreamYieldState {
  inReasoning: boolean;
  streamedReasoningChars: number;
  reasoningCapReached: boolean;
  reasoningSoftCapChars: number;
}

function collectSseLineOutputs(
  delta: string | null,
  reasoning: string | null | undefined,
  state: SseStreamYieldState
): string[] {
  const outputs: string[] = [];
  if (reasoning && !state.reasoningCapReached) {
    if (!state.inReasoning) {
      state.inReasoning = true;
      outputs.push('<think>');
    }
    const remaining = state.reasoningSoftCapChars - state.streamedReasoningChars;
    if (remaining <= 0) {
      state.reasoningCapReached = true;
      state.inReasoning = false;
      outputs.push('</think>');
    } else if (reasoning.length <= remaining) {
      state.streamedReasoningChars += reasoning.length;
      outputs.push(reasoning);
    } else {
      const clipped = reasoning.slice(0, remaining);
      if (clipped.length > 0) {
        state.streamedReasoningChars += clipped.length;
        outputs.push(clipped);
      }
      state.reasoningCapReached = true;
      state.inReasoning = false;
      outputs.push('</think>');
    }
  }
  if (delta) {
    let cleanDelta = delta;
    if (state.inReasoning) {
      state.inReasoning = false;
      outputs.push('</think>');
      if (/^<think>/i.test(cleanDelta)) {
        cleanDelta = cleanDelta.replace(/^<think>/i, '');
      }
    }
    if (cleanDelta.length > 0) {
      outputs.push(cleanDelta);
    }
  }
  return outputs;
}

export class LlmStreamClient implements ILlmStreamClient {
  async *streamText(
    messages: LlmTransportMessage[],
    options: LlmTransportOptions
  ): AsyncIterable<string> {
    const baseUrl = options.baseUrl || 'https://api.deepseek.com';
    const endpoint = resolveChatEndpoint(baseUrl, options.protocol);
    const fetchFn = resolveFetchFn();

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      'Cache-Control': 'no-cache',
    };
    if (options.apiKey) {
      if (options.protocol === 'anthropic') {
        headers['x-api-key'] = options.apiKey;
        headers['anthropic-version'] = '2023-06-01';
      } else {
        headers.Authorization = `Bearer ${options.apiKey}`;
      }
    }

    const isReasoningModel = isNativeReasoningModelId(options.modelId, options.supportsThinking);
    const isOpenAiOSeries = /^(?:o1|o3|o4)(?:-|$)/i.test(options.modelId || '');
    const defaultBudget = isReasoningModel ? 8192 : 4096;
    const tokenBudget = options.maxTokens ?? defaultBudget;
    const clampedThinkingBudget = clampThinkingBudgetTokens(options.thinkingBudgetTokens);
    const isGeminiThinkingModel = /gemini-(?:2\.5|3)|gemini-(?:flash|pro)-latest/i.test(options.modelId || '');
    const isGeminiEndpoint = options.protocol === 'gemini' || /generativelanguage\.googleapis\.com/i.test(baseUrl);
    const originKey = normalizeStreamOriginKey(endpoint);
    const supportsStreamOptions =
      options.protocol !== 'anthropic' &&
      !isGeminiEndpoint &&
      !originsWithoutStreamOptions.has(originKey);

    let bodyObj: any;
    if (options.protocol === 'anthropic') {
      const normalized = normalizeMessagesForTransport(messages, 'anthropic');
      const anthropicThinkingEnabled = clampedThinkingBudget !== undefined;
      const anthropicMaxTokens = anthropicThinkingEnabled
        ? Math.max(tokenBudget, clampedThinkingBudget + 4096)
        : tokenBudget;
      bodyObj = {
        model: options.modelId,
        ...(normalized.anthropicSystem && normalized.anthropicSystem.length > 0
          ? { system: normalized.anthropicSystem }
          : {}),
        messages: normalized.anthropicMessages,
        stream: true,
        max_tokens: anthropicMaxTokens,
        ...(anthropicThinkingEnabled
          ? { thinking: { type: 'enabled', budget_tokens: clampedThinkingBudget } }
          : isReasoningModel
            ? {}
            : { temperature: options.temperature ?? 0.7 }),
      };
    } else {
      const normalized = normalizeMessagesForTransport(messages, options.protocol);
      const effectiveTokenBudget =
        clampedThinkingBudget !== undefined && isReasoningModel
          ? Math.max(tokenBudget, clampedThinkingBudget + 4096)
          : tokenBudget;
      bodyObj = {
        model: options.modelId,
        messages: normalized.normalizedMessages,
        stream: true,
        ...(supportsStreamOptions ? { stream_options: { include_usage: true } } : {}),
        ...(isReasoningModel ? {} : { temperature: options.temperature ?? 0.7 }),
        ...(isOpenAiOSeries
          ? { max_completion_tokens: effectiveTokenBudget }
          : { max_tokens: effectiveTokenBudget }),
      };

      if (
        options.companionFastThinking &&
        options.protocol !== 'gemini' &&
        supportsOpenAiReasoningEffort(options.modelId)
      ) {
        bodyObj.reasoning_effort = 'low';
      }

      if (isGeminiThinkingModel || isGeminiEndpoint) {
        const geminiBudget =
          clampedThinkingBudget !== undefined
            ? clampedThinkingBudget
            : options.companionFastThinking && !isReasoningModel && isGeminiThinkingModel
              ? (/gemini-2\.5-pro/i.test(options.modelId || '') ? 128 : 0)
              : undefined;
        if (geminiBudget !== undefined) {
          bodyObj.reasoning_effort = geminiBudget === 0 ? 'none' : 'low';
          if (isGeminiEndpoint && isGeminiThinkingModel) {
            bodyObj.google = { thinking_config: { thinking_budget: geminiBudget } };
          }
        }
      }

      if (
        options.companionFastThinking &&
        !isReasoningModel &&
        isKnownHybridDeepSeekEndpoint(baseUrl, options.modelId)
      ) {
        bodyObj.thinking = { type: 'disabled' };
      }
    }

    let response = await fetchWithOneShotRetry(
      fetchFn,
      endpoint,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyObj),
        signal: options.abortSignal,
      },
      options.abortSignal
    );

    if (!response.ok && response.status === 400 && bodyObj.stream_options) {
      const errText = await response.text().catch(() => '');
      if (/stream_options|include_usage|unknown field|extra inputs|unrecognized/i.test(errText)) {
        originsWithoutStreamOptions.add(originKey);
        const fallbackBody = { ...bodyObj };
        delete fallbackBody.stream_options;
        response = await fetchWithOneShotRetry(
          fetchFn,
          endpoint,
          {
            method: 'POST',
            headers,
            body: JSON.stringify(fallbackBody),
            signal: options.abortSignal,
          },
          options.abortSignal
        );
      } else {
        throw new Error(`LLM stream error (${response.status}): ${errText.slice(0, 200)}`);
      }
    }

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(`LLM stream error (${response.status}): ${errText.slice(0, 200)}`);
    }

    if (!response.body) {
      const fallbackText = await response.text();
      yield fallbackText;
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const hasReasoningSoftCap = Boolean(
      options.companionFastThinking || options.thinkingBudgetTokens !== undefined
    );
    const streamState: SseStreamYieldState = {
      inReasoning: false,
      streamedReasoningChars: 0,
      reasoningCapReached: false,
      reasoningSoftCapChars: hasReasoningSoftCap
        ? Math.max(4096, (clampedThinkingBudget ?? 1536) * 4)
        : Infinity,
    };
    let sawAnyContent = false;
    let sawDone = false;
    let sawFinishReason = false;
    let mergedUsage: LlmTokenUsage | null = null;
    let lastActivityAt = Date.now();
    let stallTimedOut = false;
    // Single stream-level watchdog timer avoids allocating a Promise + setTimeout per SSE chunk.
    const watchdogTimer = setInterval(() => {
      if (sawFinishReason && Date.now() - lastActivityAt >= 3000) {
        // Proxy finished generating without sending [DONE]/EOF; treat as clean completion.
        sawDone = true;
        clearInterval(watchdogTimer);
        void reader.cancel?.().catch(() => {});
        return;
      }
      const stallTimeoutMs = !sawAnyContent && isReasoningModel ? 75000 : 45000;
      if (Date.now() - lastActivityAt >= stallTimeoutMs) {
        stallTimedOut = true;
        clearInterval(watchdogTimer);
        void reader.cancel?.().catch(() => {});
      }
    }, 1000);

    try {
      while (!sawDone) {
        if (options.abortSignal?.aborted) {
          break;
        }
        let readResult: { done: boolean; value?: Uint8Array };
        try {
          readResult = await reader.read();
        } catch (readErr) {
          // 若已经收到显式 [DONE] 或停机信号，服务端的连接关闭属于正常结束
          if (sawDone) {
            break;
          }
          if (sawFinishReason) {
            break;
          }
          if (stallTimedOut) {
            throw new Error('LLM stream read stall timeout (45s without data)');
          }
          try {
            await reader.cancel?.().catch(() => {});
          } catch {}
          throw readErr;
        }
        if (stallTimedOut) {
          throw new Error('LLM stream read stall timeout (45s without data)');
        }
        lastActivityAt = Date.now();
        const { done, value } = readResult;
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const { delta, reasoning, usage, isDone, finishReason } = parseSseLine(line);
          if (finishReason) {
            sawFinishReason = true;
            if (options.onFinishReason) {
              options.onFinishReason(finishReason);
            }
          }
          if (isDone) {
            sawDone = true;
          }
          if (usage) {
            mergedUsage = mergeTokenUsage(mergedUsage, usage);
          }
          if (reasoning || delta) {
            sawAnyContent = true;
            for (const chunk of collectSseLineOutputs(delta, reasoning, streamState)) {
              yield chunk;
            }
          }
          if (sawDone) break;
        }
      }

      if (buffer) {
        const { delta, reasoning, usage, finishReason } = parseSseLine(buffer);
        if (finishReason) {
          sawFinishReason = true;
          if (options.onFinishReason) {
            options.onFinishReason(finishReason);
          }
        }
        if (usage) {
          mergedUsage = mergeTokenUsage(mergedUsage, usage);
        }
        if (reasoning || delta) {
          sawAnyContent = true;
          for (const chunk of collectSseLineOutputs(delta, reasoning, streamState)) {
            yield chunk;
          }
        }
      }

      if (mergedUsage && options.onUsage) {
        options.onUsage(mergedUsage);
      }

      if (streamState.inReasoning) {
        streamState.inReasoning = false;
        yield '</think>';
      }
    } finally {
      clearInterval(watchdogTimer);
      try {
        reader.releaseLock?.();
      } catch {}
    }
  }

  async completeText(
    messages: LlmTransportMessage[],
    options: LlmTransportOptions
  ): Promise<{ text: string; usage?: LlmTokenUsage }> {
    const baseUrl = options.baseUrl || 'https://api.deepseek.com';
    const endpoint = resolveChatEndpoint(baseUrl, options.protocol);
    const fetchFn = resolveFetchFn();

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (options.apiKey) {
      if (options.protocol === 'anthropic') {
        headers['x-api-key'] = options.apiKey;
        headers['anthropic-version'] = '2023-06-01';
      } else {
        headers.Authorization = `Bearer ${options.apiKey}`;
      }
    }

    const isReasoningModel = isNativeReasoningModelId(options.modelId, options.supportsThinking);
    const isOpenAiOSeries = /^(?:o1|o3|o4)(?:-|$)/i.test(options.modelId || '');
    const defaultBudget = isReasoningModel ? 8192 : 4096;
    const tokenBudget = options.maxTokens ?? defaultBudget;

    let bodyObj: any;
    if (options.protocol === 'anthropic') {
      const normalized = normalizeMessagesForTransport(messages, 'anthropic');
      bodyObj = {
        model: options.modelId,
        ...(normalized.anthropicSystem && normalized.anthropicSystem.length > 0
          ? { system: normalized.anthropicSystem }
          : {}),
        messages: normalized.anthropicMessages,
        stream: false,
        max_tokens: tokenBudget,
        ...(isReasoningModel ? {} : { temperature: options.temperature ?? 0.3 }),
      };
    } else {
      const normalized = normalizeMessagesForTransport(messages, options.protocol);
      bodyObj = {
        model: options.modelId,
        messages: normalized.normalizedMessages,
        stream: false,
        ...(isReasoningModel ? {} : { temperature: options.temperature ?? 0.3 }),
        ...(isOpenAiOSeries ? { max_completion_tokens: tokenBudget } : { max_tokens: tokenBudget }),
      };
    }

    const response = await fetchWithOneShotRetry(
      fetchFn,
      endpoint,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyObj),
        signal: options.abortSignal,
      },
      options.abortSignal
    );

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(`LLM completion error (${response.status}): ${errText.slice(0, 200)}`);
    }

    const json = await response.json();
    let text = '';
    if (options.protocol === 'anthropic') {
      const textBlock = json.content?.find((c: any) => c.type === 'text');
      text = textBlock?.text || '';
    } else {
      const msg = json.choices?.[0]?.message;
      const reasoning = msg?.reasoning_content ?? msg?.reasoning;
      const content = msg?.content || '';
      if (reasoning && typeof reasoning === 'string' && reasoning.length > 0) {
        text = `<think>${reasoning}</think>${content}`;
      } else {
        text = content;
      }
    }

    const usage = parseTokenUsage(json.usage);
    if (usage && options.onUsage) {
      options.onUsage(usage);
    }

    return { text, usage };
  }
}

export const streamClient = new LlmStreamClient();
