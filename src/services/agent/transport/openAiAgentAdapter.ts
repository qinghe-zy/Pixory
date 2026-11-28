import { fetch as expoFetch } from 'expo/fetch';
import {
  buildProviderCapabilityCacheKey,
  defaultProviderCapabilityCache,
  ProviderCapabilityCache,
  resolveProviderCapabilities,
  shouldAttemptNativeSearch,
} from '../../../agent-core/protocol/providerCapabilities';
import {
  assertOkResponse,
  isNativeDowngradeError,
  providerEndpoint,
  type AgentTurnRequest,
  type AiStreamEvent,
  type AiStreamEventHandler,
  type AiToolDefinition,
} from '../../../ai/providers/base';
import type { AgentCitation, AgentToolCall } from '../kernel/agentTypes';
import {
  buildWebCitation,
  collectAttachmentsForMessage,
  extractTextContent,
  extractThinkingContent,
  extractToolResult,
  fetchWithTtfbTimeout,
  findLastUserMessageIndex,
} from './agentTransportUtils';
import { streamOpenAiResponsesTurn } from './openAiResponsesAdapter';
import { streamSseReader } from './sseStreamReader';

export { extractTextContent };

export interface OpenAiAgentTurnOptions {
  disableNativeSearch?: boolean;
  capabilityCache?: ProviderCapabilityCache;
}

function buildOpenAiUserMessageContent(
  content: AgentTurnRequest['messages'][number]['content'],
  trailingAttachments: ReturnType<typeof collectAttachmentsForMessage>,
): string | Array<Record<string, unknown>> {
  const blocks: Array<Record<string, unknown>> = [];
  let hasImages = false;
  let plainText = '';

  if (typeof content === 'string') {
    plainText = content;
    if (content) {
      blocks.push({ type: 'text', text: content });
    }
  } else {
    for (let i = 0; i < content.length; i++) {
      const p = content[i];
      if (p.type === 'text') {
        plainText += p.text;
        blocks.push({ type: 'text', text: p.text });
      } else if (p.type === 'image') {
        hasImages = true;
        blocks.push({
          type: 'image_url',
          image_url: { url: `data:${p.mimeType};base64,${p.base64Data}` },
        });
      }
    }
  }

  for (let i = 0; i < trailingAttachments.length; i++) {
    const att = trailingAttachments[i];
    if (att.type === 'input_image') {
      hasImages = true;
      blocks.push({
        type: 'image_url',
        image_url: { url: `data:${att.mimeType};base64,${att.base64Data}` },
      });
    }
  }

  return hasImages ? blocks : plainText;
}

function extractOpenAiCitationsFromAnnotations(rawAnnotations: unknown, idPrefix: string): AgentCitation[] {
  if (!Array.isArray(rawAnnotations)) {
    return [];
  }
  const citations: AgentCitation[] = [];
  for (let i = 0; i < rawAnnotations.length; i++) {
    const item = rawAnnotations[i];
    if (!item || typeof item !== 'object') {
      continue;
    }
    const rec = item as Record<string, any>;
    const inner = rec.type === 'url_citation' && rec.url_citation ? rec.url_citation : rec;
    const citation = buildWebCitation({
      idPrefix,
      index: i,
      url: inner.url,
      title: inner.title,
      snippet: inner.content ?? inner.snippet ?? rec.content,
    });
    if (citation) {
      citations.push(citation);
    }
  }
  return citations;
}

function extractTopLevelCitations(rawList: unknown, idPrefix: string): AgentCitation[] {
  if (!Array.isArray(rawList)) {
    return [];
  }
  const citations: AgentCitation[] = [];
  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i];
    if (typeof item === 'string') {
      const citation = buildWebCitation({ idPrefix, index: i, url: item, title: item });
      if (citation) citations.push(citation);
      continue;
    }
    if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      const citation = buildWebCitation({
        idPrefix,
        index: i,
        url: rec.link ?? rec.url,
        title: rec.title ?? rec.media,
        snippet: rec.content ?? rec.snippet,
      });
      if (citation) citations.push(citation);
    }
  }
  return citations;
}

/**
 * 组装 OpenAI / DeepSeek 兼容的 HTTP 请求 Payload
 * 保持 GM-02 默认契约：未开启原生搜索或无图片时零额外字段注入。
 */
export function buildOpenAiAgentPayload(
  input: AgentTurnRequest,
  options?: { disableNativeSearch?: boolean },
): Record<string, unknown> {
  const profile = resolveProviderCapabilities({
    baseUrl: input.baseUrl,
    modelId: input.modelId,
    apiStyle: 'openai',
  });
  const messages: Array<Record<string, unknown>> = [];
  const lastUserIndex = findLastUserMessageIndex(input.messages);

  // 1. 系统提示词
  if (input.systemPrompt && input.systemPrompt.trim()) {
    messages.push({
      role: 'system',
      content: input.systemPrompt,
    });
  }

  // 2. 转换各轮次历史消息
  for (let idx = 0; idx < input.messages.length; idx++) {
    const msg = input.messages[idx];
    if (msg.role === 'system') {
      messages.push({
        role: 'system',
        content: extractTextContent(msg.content),
      });
    } else if (msg.role === 'user') {
      const trailingAttachments = collectAttachmentsForMessage(input, idx, lastUserIndex);
      messages.push({
        role: 'user',
        content: buildOpenAiUserMessageContent(msg.content, trailingAttachments),
      });
    } else if (msg.role === 'assistant') {
      const text = extractTextContent(msg.content);
      const asstEntry: Record<string, unknown> = {
        role: 'assistant',
        content: text || null,
      };

      // 仅对明确支持 reasoning_content 回传的模型家族（DeepSeek/Qwen/Kimi/GLM 等）回填
      if (profile.supportsReasoningContent) {
        const thinkingText = extractThinkingContent(msg.content);
        if (thinkingText) {
          asstEntry.reasoning_content = thinkingText;
        }
      }

      // 提取工具调用
      const toolCalls: AgentToolCall[] = msg.toolCalls ? [...msg.toolCalls] : [];
      if (toolCalls.length === 0 && Array.isArray(msg.content)) {
        for (const p of msg.content) {
          if (p.type === 'tool_call') {
            toolCalls.push(p.toolCall);
          }
        }
      }

      if (toolCalls.length > 0) {
        asstEntry.tool_calls = toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.name,
            arguments: tc.arguments,
          },
        }));
      }

      messages.push(asstEntry);
    } else if (msg.role === 'tool') {
      const toolRes = extractToolResult(msg);
      messages.push({
        role: 'tool',
        tool_call_id: toolRes.toolCallId,
        content: toolRes.isError ? `Error: ${toolRes.content}` : toolRes.content,
      });
    }
  }

  const payload: Record<string, unknown> = {
    model: input.modelId,
    messages,
    stream: true,
    stream_options: { include_usage: true },
  };

  if (typeof input.maxOutputTokens === 'number') {
    payload.max_tokens = input.maxOutputTokens;
  }
  if (typeof input.temperature === 'number') {
    payload.temperature = input.temperature;
  }
  if (
    input.thinkingDisabled === true &&
    profile.family === 'deepseek' &&
    /^deepseek-(?:v\d+|flash|pro)/i.test(input.modelId.trim())
  ) {
    payload.thinking = { type: 'disabled' };
  }

  if (input.providerCachePolicy?.openAiPromptCacheKey) {
    payload.prompt_cache_key = input.providerCachePolicy.openAiPromptCacheKey;
  }

  const toolsPayload: Array<Record<string, unknown>> = [];
  if (input.tools && input.tools.length > 0) {
    for (const t of input.tools as AiToolDefinition[]) {
      toolsPayload.push({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        },
      });
    }
  }

  // 条件注入官方验证过的 Chat Completions 原生搜索字段；第三方中转站保持保守不注入
  if (shouldAttemptNativeSearch(profile, input.nativeTools, options?.disableNativeSearch)) {
    if (profile.nativeSearchStrategy === 'qwen_enable_search') {
      payload.enable_search = true;
    } else if (profile.nativeSearchStrategy === 'glm_web_search') {
      toolsPayload.push({
        type: 'web_search',
        web_search: { enable: true, search_result: true },
      });
    } else if (profile.nativeSearchStrategy === 'kimi_builtin_search') {
      toolsPayload.push({
        type: 'builtin_function',
        function: { name: '$web_search' },
      });
    } else if (profile.nativeSearchStrategy === 'openrouter_web_plugin') {
      payload.plugins = [{ id: 'web' }];
    }
  }

  if (toolsPayload.length > 0) {
    payload.tools = toolsPayload;
    payload.tool_choice = 'auto';
  }

  return payload;
}

/**
 * 解析 OpenAI / DeepSeek SSE 流中的单行数据
 */
export function parseOpenAiAgentStreamLine(line: string): AiStreamEvent[] {
  const trimmed = line.trim();
  if (!trimmed.startsWith('data:')) {
    return [];
  }
  const payload = trimmed.slice(5).trim();
  if (!payload) {
    return [];
  }
  if (payload === '[DONE]') {
    return [{ type: 'completed' }];
  }

  try {
    const parsed = JSON.parse(payload);
    const events: AiStreamEvent[] = [];

    // 1. Token 消耗统计
    if (parsed.usage) {
      events.push({ type: 'provider_usage', rawUsage: parsed.usage });
    }

    // 1b. 顶层搜索结果 / 引用列表 (GLM web_search / Perplexity-OpenRouter citations)
    const topCitations = extractTopLevelCitations(parsed.web_search, 'oai_ws');
    if (topCitations.length > 0) {
      events.push({
        type: 'server_tool_result',
        callId: 'oai_ws_0',
        name: 'web_search',
        itemsCount: topCitations.length,
        citations: topCitations,
        rawBlock: parsed.web_search,
      });
      events.push({ type: 'citation_delta', citations: topCitations });
    } else if (Array.isArray(parsed.citations) && parsed.citations.length > 0) {
      const citations = extractTopLevelCitations(parsed.citations, 'oai_top_cit');
      if (citations.length > 0) {
        events.push({ type: 'citation_delta', citations });
      }
    }

    const choice = parsed.choices?.[0];
    if (!choice) {
      return events;
    }

    const delta = choice.delta;
    if (delta) {
      // 2. 捕获 DeepSeek / 推理模型的思考链流 (reasoning_content / reasoning)
      const reasoning = delta.reasoning_content ?? delta.reasoning;
      if (typeof reasoning === 'string' && reasoning.length > 0) {
        events.push({ type: 'thinking_delta', text: reasoning });
      }

      // 3. 捕获常规回答文本流
      if (typeof delta.content === 'string' && delta.content.length > 0) {
        events.push({ type: 'answer_delta', text: delta.content });
      }

      // 3b. OpenAI Chat Completions search / OpenRouter annotations
      const deltaCitations = extractOpenAiCitationsFromAnnotations(delta.annotations, 'oai_ann');
      if (deltaCitations.length > 0) {
        events.push({ type: 'citation_delta', citations: deltaCitations });
      }

      // 4. 捕获工具调用切片 (tool_calls)
      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          events.push({
            type: 'tool_call_delta',
            index: typeof tc.index === 'number' ? tc.index : 0,
            toolCallId: tc.id,
            name: tc.function?.name,
            argumentsDelta: tc.function?.arguments,
          });
        }
      }
    }

    const messageAnnotations = extractOpenAiCitationsFromAnnotations(choice.message?.annotations, 'oai_msg_ann');
    if (messageAnnotations.length > 0) {
      events.push({ type: 'citation_delta', citations: messageAnnotations });
    }

    // 5. 结束原因
    if (choice.finish_reason) {
      events.push({ type: 'completed', finishReason: choice.finish_reason });
    }

    return events;
  } catch {
    return [];
  }
}

async function postChatCompletionsStream(
  input: AgentTurnRequest,
  onEvent: AiStreamEventHandler,
  fetchImpl: typeof fetch,
  disableNativeSearch: boolean,
  retriedMaxTokens = false,
): Promise<void> {
  const payload = buildOpenAiAgentPayload(input, { disableNativeSearch });
  const endpoint = providerEndpoint(input.baseUrl, '/chat/completions');

  const response = await fetchWithTtfbTimeout(fetchImpl, endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${input.apiKey}`,
    },
    body: JSON.stringify(payload),
    signal: input.signal,
  });

  if (!response.ok) {
    try {
      await assertOkResponse(response, `OpenAI/DeepSeek 请求失败 (${response.status})`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isContextWindowOverflow = /context[_ ]length|maximum context|prompt[_ ]tokens|input[_ ]tokens/i.test(msg);
      const isMaxTokenReject =
        !retriedMaxTokens &&
        (response.status === 400 || response.status === 422) &&
        typeof input.maxOutputTokens === 'number' &&
        !input.signal?.aborted &&
        !isContextWindowOverflow &&
        /max_tokens|max_completion_tokens|maximum.*output.*tokens|max output/i.test(msg);
      if (isMaxTokenReject) {
        await postChatCompletionsStream(
          { ...input, maxOutputTokens: undefined },
          onEvent,
          fetchImpl,
          disableNativeSearch,
          true,
        );
        return;
      }
      throw err;
    }
  }

  if (!response.body) {
    throw new Error('OpenAI/DeepSeek 响应体为空');
  }

  await streamSseReader(response.body, parseOpenAiAgentStreamLine, onEvent, {
    signal: input.signal,
  });
}

/**
 * 执行 OpenAI / DeepSeek 协议的 Agent 单轮流式会话
 * 支持：
 * 1. OpenAI Responses API (/v1/responses) 首选与 400/404/422 自动降级至 /chat/completions；
 * 2. Chat Completions 原生搜索参数失败时自动降级并写入 24h TTL 能力缓存；
 * 3. SSE 物理 Abort 断流与空闲超时保护。
 */
export async function streamOpenAiAgentTurn(
  input: AgentTurnRequest,
  onEvent: AiStreamEventHandler,
  fetchImpl: typeof fetch = (expoFetch as unknown as typeof fetch),
  options?: OpenAiAgentTurnOptions,
): Promise<void> {
  const cache = options?.capabilityCache ?? defaultProviderCapabilityCache;
  const profile = resolveProviderCapabilities({
    baseUrl: input.baseUrl,
    modelId: input.modelId,
    apiStyle: 'openai',
  });
  const cacheKey = buildProviderCapabilityCacheKey({
    baseUrl: input.baseUrl,
    modelId: input.modelId,
    apiStyle: 'openai',
  });

  if (
    profile.nativeSearchStrategy === 'openai_responses' &&
    shouldAttemptNativeSearch(
      profile,
      input.nativeTools,
      options?.disableNativeSearch || cache.isDowngraded(cacheKey, 'responses_api'),
    )
  ) {
    try {
      await streamOpenAiResponsesTurn(input, onEvent, fetchImpl);
      return;
    } catch (error) {
      if (!isNativeDowngradeError(error) || input.signal?.aborted) {
        throw error;
      }
      cache.markDowngraded(cacheKey, 'responses_api');
    }
  }

  const isChatCompletionsNativeStrategy =
    profile.nativeSearchStrategy === 'qwen_enable_search' ||
    profile.nativeSearchStrategy === 'glm_web_search' ||
    profile.nativeSearchStrategy === 'kimi_builtin_search' ||
    profile.nativeSearchStrategy === 'openrouter_web_plugin';

  const attemptChatNativeSearch =
    isChatCompletionsNativeStrategy &&
    shouldAttemptNativeSearch(
      profile,
      input.nativeTools,
      options?.disableNativeSearch || cache.isDowngraded(cacheKey, 'native_search'),
    );
  const disableChatNative = !attemptChatNativeSearch;

  try {
    await postChatCompletionsStream(input, onEvent, fetchImpl, disableChatNative);
  } catch (error) {
    if (
      attemptChatNativeSearch &&
      !disableChatNative &&
      isNativeDowngradeError(error) &&
      !input.signal?.aborted
    ) {
      cache.markDowngraded(cacheKey, 'native_search');
      await postChatCompletionsStream(input, onEvent, fetchImpl, true);
      return;
    }
    throw error;
  }
}
