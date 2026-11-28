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
  extractToolResult,
  fetchWithTtfbTimeout,
  findLastUserMessageIndex,
  parseJsonSafely,
} from './agentTransportUtils';
import { streamSseReader } from './sseStreamReader';

export interface ClaudeAgentTurnOptions {
  disableNativeSearch?: boolean;
  capabilityCache?: ProviderCapabilityCache;
}

function extractClaudeSearchResultCitations(content: unknown, callId: string): AgentCitation[] {
  if (!Array.isArray(content)) {
    return [];
  }
  const citations: AgentCitation[] = [];
  for (let i = 0; i < content.length; i++) {
    const item = content[i];
    if (!item || typeof item !== 'object') {
      continue;
    }
    const rec = item as Record<string, unknown>;
    if (
      rec.type &&
      rec.type !== 'web_search_result' &&
      rec.type !== 'deepseek_web_search_result' &&
      rec.type !== 'read_url_result'
    ) {
      continue;
    }
    const citation = buildWebCitation({
      idPrefix: `${callId}_res`,
      index: i,
      url: rec.url,
      title: rec.title,
      snippet: rec.cited_text ?? rec.snippet ?? rec.summary,
      siteName: rec.site_name ?? rec.siteName,
      siteIconUrl: rec.site_icon ?? rec.siteIconUrl,
      publishedAt: rec.date ?? rec.published_at ?? rec.page_age,
      ...(typeof rec.page_age === 'string' ? { metadata: { pageAge: rec.page_age } } : {}),
    });
    if (citation) {
      citations.push(citation);
    }
  }
  return citations;
}

/**
 * 组装 Claude (Anthropic Messages API) 专用的 HTTP 请求 Payload
 *
 * 核心关键：
 * 1. 严格回传历史 assistant 消息中的 thinking 块与 signature 签名；
 * 2. 回传 server_tool_use / web_search_tool_result 保持服务端搜索链路连贯；
 * 3. 多轮工具调用结果严格包装在 role: 'user' 的 tool_result 块中；
 * 4. 保留 GM-02 默认契约。
 */
export function buildClaudeAgentPayload(
  input: AgentTurnRequest,
  options?: { disableNativeSearch?: boolean },
): Record<string, unknown> {
  const profile = resolveProviderCapabilities({
    baseUrl: input.baseUrl,
    modelId: input.modelId,
    apiStyle: 'claude',
  });
  const claudeMessages: Array<{ role: 'user' | 'assistant'; content: any }> = [];
  const lastUserIndex = findLastUserMessageIndex(input.messages);

  for (let idx = 0; idx < input.messages.length; idx++) {
    const msg = input.messages[idx];
    if (msg.role === 'system') {
      claudeMessages.push({
        role: 'user',
        content: extractTextContent(msg.content),
      });
    } else if (msg.role === 'user') {
      const trailingAttachments = collectAttachmentsForMessage(input, idx, lastUserIndex);
      if (typeof msg.content === 'string') {
        if (trailingAttachments.length === 0) {
          claudeMessages.push({
            role: 'user',
            content: msg.content,
          });
        } else {
          const blocks: any[] = [];
          if (msg.content) {
            blocks.push({ type: 'text', text: msg.content });
          }
          for (const att of trailingAttachments) {
            if (att.type === 'input_image') {
              blocks.push({
                type: 'image',
                source: { type: 'base64', media_type: att.mimeType, data: att.base64Data },
              });
            }
          }
          claudeMessages.push({ role: 'user', content: blocks });
        }
      } else {
        const blocks: any[] = [];
        for (let i = 0; i < msg.content.length; i++) {
          const p = msg.content[i];
          if (p.type === 'text') {
            blocks.push({ type: 'text', text: p.text });
          } else if (p.type === 'image') {
            blocks.push({
              type: 'image',
              source: { type: 'base64', media_type: p.mimeType, data: p.base64Data },
            });
          } else if (p.type === 'tool_result') {
            blocks.push({
              type: 'tool_result',
              tool_use_id: p.toolCallId,
              content: p.content,
              ...(p.isError ? { is_error: true } : {}),
            });
          }
        }
        for (const att of trailingAttachments) {
          if (att.type === 'input_image') {
            blocks.push({
              type: 'image',
              source: { type: 'base64', media_type: att.mimeType, data: att.base64Data },
            });
          }
        }
        claudeMessages.push({
          role: 'user',
          content: blocks.length === 1 && blocks[0].type === 'text' ? blocks[0].text : blocks,
        });
      }
    } else if (msg.role === 'assistant') {
      const blocks: any[] = [];
      const handledToolCallIds = new Set<string>();

      if (typeof msg.content === 'string') {
        if (msg.content) {
          blocks.push({ type: 'text', text: msg.content });
        }
      } else if (Array.isArray(msg.content)) {
        for (let i = 0; i < msg.content.length; i++) {
          const p = msg.content[i];
          if (p.type === 'thinking') {
            blocks.push({
              type: 'thinking',
              thinking: p.thinking,
              ...(p.signature ? { signature: p.signature } : {}),
            });
          } else if (p.type === 'redacted_thinking') {
            blocks.push({
              type: 'redacted_thinking',
              data: p.data,
            });
          } else if (p.type === 'text') {
            blocks.push({
              type: 'text',
              text: p.text,
            });
          } else if (p.type === 'server_tool_use') {
            blocks.push({
              type: 'server_tool_use',
              id: p.id,
              name: p.name,
              input: p.input,
            });
          } else if (p.type === 'server_tool_result') {
            const innerContent =
              p.content &&
              typeof p.content === 'object' &&
              !Array.isArray(p.content) &&
              (p.content as Record<string, unknown>).type === 'web_search_tool_result' &&
              'content' in (p.content as Record<string, unknown>)
                ? (p.content as Record<string, unknown>).content
                : p.content;
            blocks.push({
              type: 'web_search_tool_result',
              tool_use_id: p.toolUseId,
              content: innerContent,
            });
          } else if (p.type === 'tool_call') {
            handledToolCallIds.add(p.toolCall.id);
            blocks.push({
              type: 'tool_use',
              id: p.toolCall.id,
              name: p.toolCall.name,
              input: parseJsonSafely(p.toolCall.arguments),
            });
          }
        }
      }

      // 兜底补全未包含在 parts 里的 msg.toolCalls，防止调用遗漏
      if (msg.toolCalls && msg.toolCalls.length > 0) {
        for (let i = 0; i < msg.toolCalls.length; i++) {
          const tc = msg.toolCalls[i];
          if (!handledToolCallIds.has(tc.id)) {
            blocks.push({
              type: 'tool_use',
              id: tc.id,
              name: tc.name,
              input: parseJsonSafely(tc.arguments),
            });
          }
        }
      }

      claudeMessages.push({
        role: 'assistant',
        content: blocks,
      });
    } else if (msg.role === 'tool') {
      const toolRes = extractToolResult(msg);
      const toolResultBlock = {
        type: 'tool_result',
        tool_use_id: toolRes.toolCallId,
        content: toolRes.content,
        ...(toolRes.isError ? { is_error: true } : {}),
      };

      // 若上一条已经是 user 消息且也是 tool_result 集合，则直接合并（支持并行调用回传）
      const prevMsg = claudeMessages[claudeMessages.length - 1];
      if (prevMsg && prevMsg.role === 'user' && Array.isArray(prevMsg.content)) {
        prevMsg.content.push(toolResultBlock);
      } else {
        claudeMessages.push({
          role: 'user',
          content: [toolResultBlock],
        });
      }
    }
  }

  // 组装系统提示词（支持 Prompt Caching Ephemeral 块）
  let system: any = undefined;
  if (input.providerCachePolicy?.anthropicSystemBlocks?.length) {
    system = input.providerCachePolicy.anthropicSystemBlocks
      .filter((b) => b.text.trim())
      .map((b) => ({
        type: 'text' as const,
        text: b.text,
        ...(b.cacheControl ? { cache_control: { type: 'ephemeral' as const } } : {}),
      }));
  } else if (input.systemPrompt && input.systemPrompt.trim()) {
    system = input.systemPrompt;
  }

  const payload: Record<string, unknown> = {
    model: input.modelId,
    max_tokens: input.maxOutputTokens || 8192,
    messages: claudeMessages,
    stream: true,
  };

  if (system) {
    payload.system = system;
  }

  // Claude 工具定义 input_schema + 条件注入原生 web_search_20250305
  const toolsPayload: Array<Record<string, unknown>> = [];
  if (input.tools && input.tools.length > 0) {
    for (const t of input.tools as AiToolDefinition[]) {
      toolsPayload.push({
        name: t.name,
        description: t.description,
        input_schema: t.parameters,
      });
    }
  }

  if (
    profile.nativeSearchStrategy === 'anthropic_web_search' &&
    shouldAttemptNativeSearch(profile, input.nativeTools, options?.disableNativeSearch)
  ) {
    if (profile.family === 'deepseek') {
      toolsPayload.push({
        type: 'deepseek_web_search',
        name: 'deepseek_web_search',
      });
      if (input.nativeTools?.urlFetch !== false) {
        toolsPayload.push({
          type: 'deepseek_read_url',
          name: 'deepseek_read_url',
        });
      }
    } else {
      for (let i = toolsPayload.length - 1; i >= 0; i -= 1) {
        if (toolsPayload[i]?.name === 'web_search') {
          toolsPayload.splice(i, 1);
        }
      }
      const webTool: Record<string, unknown> = {
        type: 'web_search_20250305',
        name: 'web_search',
      };
      if (typeof input.nativeTools?.maxUses === 'number' && input.nativeTools.maxUses > 0) {
        webTool.max_uses = input.nativeTools.maxUses;
      }
      if (input.nativeTools?.allowedDomains?.length) {
        webTool.allowed_domains = input.nativeTools.allowedDomains;
      }
      if (input.nativeTools?.excludedDomains?.length) {
        webTool.excluded_domains = input.nativeTools.excludedDomains;
      }
      toolsPayload.push(webTool);
    }
  }

  if (toolsPayload.length > 0) {
    payload.tools = toolsPayload;
  }

  // Claude Prompt Caching 多步断点锚定（严格遵循 4 断点上限且仅在启用 anthropicSystemBlocks 时生效）
  if (input.providerCachePolicy?.anthropicSystemBlocks?.length) {
    let usedBreakpoints = Array.isArray(system)
      ? system.filter((b: { cache_control?: unknown }) => Boolean(b.cache_control)).length
      : 0;
    if (toolsPayload.length > 0 && usedBreakpoints < 4) {
      toolsPayload[toolsPayload.length - 1].cache_control = { type: 'ephemeral' };
      usedBreakpoints += 1;
    }
    if (usedBreakpoints < 4) {
      for (let i = claudeMessages.length - 1; i >= 0; i -= 1) {
        const msg = claudeMessages[i];
        if (msg.role !== 'user' || !Array.isArray(msg.content)) continue;
        let tagged = false;
        for (let j = msg.content.length - 1; j >= 0; j -= 1) {
          const blk = msg.content[j];
          if (blk && typeof blk === 'object' && blk.type === 'tool_result') {
            blk.cache_control = { type: 'ephemeral' };
            tagged = true;
            break;
          }
        }
        if (tagged) break;
      }
    }
  }

  // Claude 3.7+ Extended Thinking
  if (input.thinkingBudget && input.thinkingBudget > 0 && !input.thinkingDisabled) {
    payload.thinking = {
      type: 'enabled',
      budget_tokens: input.thinkingBudget,
    };
  }

  return payload;
}

/**
 * 有状态的 Claude SSE 解析器：
 * 严格按 content_block index 隔离 `server_tool_use` (srvtoolu_*) 的 `input_json_delta`，
 * 避免将其泄漏给客户端 `tool_call_delta`（导致误当成本地工具执行）。
 */
export function createClaudeAgentStreamLineParser(): (line: string) => AiStreamEvent[] {
  const serverToolBlocks = new Map<number, { callId: string; name: string; inputJson: string; emittedQuery?: string }>();

  return (line: string): AiStreamEvent[] => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) {
      return [];
    }
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === '[DONE]') {
      return [];
    }

    try {
      const parsed = JSON.parse(payload);
      const events: AiStreamEvent[] = [];

      if (parsed.type === 'message_start' && parsed.message?.usage) {
        events.push({ type: 'provider_usage', rawUsage: parsed.message.usage });
      }

      if (parsed.type === 'content_block_start') {
        const block = parsed.content_block;
        const index = typeof parsed.index === 'number' ? parsed.index : 0;
        if (block?.type === 'tool_use') {
          events.push({
            type: 'tool_call_delta',
            index,
            toolCallId: block.id,
            name: block.name,
            argumentsDelta: '',
          });
        } else if (block?.type === 'server_tool_use') {
          const callId = typeof block.id === 'string' && block.id ? block.id : `srvtoolu_${index}`;
          const name = typeof block.name === 'string' && block.name ? block.name : 'web_search';
          const initialQuery = typeof block.input?.query === 'string' ? block.input.query : undefined;
          serverToolBlocks.set(index, {
            callId,
            name,
            inputJson: '',
            ...(initialQuery ? { emittedQuery: initialQuery } : {}),
          });
          events.push({
            type: 'server_tool_start',
            callId,
            name,
            ...(initialQuery ? { query: initialQuery } : {}),
            providerNative: true,
          });
        } else if (
          block?.type === 'web_search_tool_result' ||
          block?.type === 'deepseek_web_search_tool_result' ||
          block?.type === 'read_url_tool_result'
        ) {
          const callId = typeof block.tool_use_id === 'string' && block.tool_use_id ? block.tool_use_id : `srvtoolu_${index}`;
          const citations = extractClaudeSearchResultCitations(block.content, callId);
          events.push({
            type: 'server_tool_result',
            callId,
            name: block.type === 'read_url_tool_result' ? 'web_fetch' : 'web_search',
            itemsCount: citations.length,
            rawBlock: block.content,
            ...(citations.length > 0 ? { citations } : {}),
          });
          if (citations.length > 0) {
            events.push({ type: 'citation_delta', citations });
          }
        }
      }

      if (parsed.type === 'content_block_delta') {
        const delta = parsed.delta;
        const index = typeof parsed.index === 'number' ? parsed.index : 0;
        if (delta) {
          if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string') {
            events.push({ type: 'thinking_delta', text: delta.thinking });
          } else if (delta.type === 'signature_delta' && typeof delta.signature === 'string') {
            events.push({ type: 'thinking_signature', signature: delta.signature });
          } else if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
            const srv = serverToolBlocks.get(index);
            if (srv) {
              srv.inputJson += delta.partial_json;
              try {
                const parsedInput = JSON.parse(srv.inputJson) as Record<string, unknown>;
                if (typeof parsedInput.query === 'string' && parsedInput.query && srv.emittedQuery !== parsedInput.query) {
                  srv.emittedQuery = parsedInput.query;
                  events.push({
                    type: 'server_tool_progress',
                    callId: srv.callId,
                    status: 'searching',
                    query: parsedInput.query,
                  });
                }
              } catch {
                // partial json still streaming
                void 0;
              }
            } else {
              events.push({
                type: 'tool_call_delta',
                index,
                argumentsDelta: delta.partial_json,
              });
            }
          } else if (delta.type === 'text_delta' && typeof delta.text === 'string') {
            events.push({ type: 'answer_delta', text: delta.text });
          } else if (delta.type === 'citations_delta' && delta.citation) {
            const cit = delta.citation as Record<string, unknown>;
            const citation = buildWebCitation({
              idPrefix: 'claude_cit',
              index,
              url: cit.url,
              title: cit.title,
              snippet: cit.cited_text ?? cit.snippet,
            });
            if (citation) {
              events.push({ type: 'citation_delta', citations: [citation] });
            }
          }
        }
      }

      if (parsed.type === 'content_block_stop') {
        const index = typeof parsed.index === 'number' ? parsed.index : -1;
        if (serverToolBlocks.has(index)) {
          serverToolBlocks.delete(index);
        }
      }

      if (parsed.type === 'message_delta') {
        if (parsed.usage) {
          events.push({ type: 'provider_usage', rawUsage: parsed.usage });
        }
        if (parsed.delta?.stop_reason) {
          events.push({ type: 'completed', finishReason: parsed.delta.stop_reason });
        }
      }

      if (parsed.type === 'message_stop') {
        events.push({ type: 'completed' });
      }

      return events;
    } catch {
      return [];
    }
  };
}

/**
 * 解析 Claude SSE 流中的单行数据（无状态单行版本，供直接行解析调用方兼容）
 */
export function parseClaudeAgentStreamLine(line: string): AiStreamEvent[] {
  return createClaudeAgentStreamLineParser()(line);
}

function buildClaudeBetaHeader(
  input: AgentTurnRequest,
  attemptNativeSearch: boolean,
  profile: ReturnType<typeof resolveProviderCapabilities>,
): string | undefined {
  const betas: string[] = [];
  if (input.providerCachePolicy?.anthropicSystemBlocks?.length) {
    betas.push('prompt-caching-2024-07-31');
  }
  if (attemptNativeSearch && profile.webSearchBetaHeader) {
    betas.push(profile.webSearchBetaHeader);
  }
  if (profile.supportsMidConversationToolChangesHeader && (attemptNativeSearch || (input.tools && input.tools.length > 0))) {
    betas.push(profile.supportsMidConversationToolChangesHeader);
  }
  return betas.length > 0 ? Array.from(new Set(betas)).join(',') : undefined;
}

async function postClaudeMessagesStream(
  input: AgentTurnRequest,
  onEvent: AiStreamEventHandler,
  fetchImpl: typeof fetch,
  disableNativeSearch: boolean,
  attemptNativeSearch: boolean,
  profile: ReturnType<typeof resolveProviderCapabilities>,
): Promise<void> {
  const payload = buildClaudeAgentPayload(input, { disableNativeSearch });
  const endpoint = providerEndpoint(input.baseUrl, '/v1/messages');

  const headers: Record<string, string> = {
    'x-api-key': input.apiKey,
    'anthropic-version': '2023-06-01',
    'Content-Type': 'application/json',
  };

  if (profile.family !== 'anthropic') {
    headers.Authorization = `Bearer ${input.apiKey}`;
  }

  const betaHeader = buildClaudeBetaHeader(input, attemptNativeSearch, profile);
  if (betaHeader) {
    headers['anthropic-beta'] = betaHeader;
  }

  const response = await fetchWithTtfbTimeout(fetchImpl, endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: input.signal,
  });

  await assertOkResponse(response, `Claude 请求失败 (${response.status})`);

  if (!response.body) {
    throw new Error('Claude 响应体为空');
  }

  await streamSseReader(response.body, createClaudeAgentStreamLineParser(), onEvent, {
    signal: input.signal,
  });
}

/**
 * 执行 Claude 协议（含 DeepSeek Anthropic 兼容端点）的 Agent 单轮流式会话
 */
export async function streamClaudeAgentTurn(
  input: AgentTurnRequest,
  onEvent: AiStreamEventHandler,
  fetchImpl: typeof fetch = (expoFetch as unknown as typeof fetch),
  options?: ClaudeAgentTurnOptions,
): Promise<void> {
  const cache = options?.capabilityCache ?? defaultProviderCapabilityCache;
  const profile = resolveProviderCapabilities({
    baseUrl: input.baseUrl,
    modelId: input.modelId,
    apiStyle: 'claude',
  });
  const cacheKey = buildProviderCapabilityCacheKey({
    baseUrl: input.baseUrl,
    modelId: input.modelId,
    apiStyle: 'claude',
  });

  const attemptNativeSearch =
    profile.nativeSearchStrategy === 'anthropic_web_search' &&
    shouldAttemptNativeSearch(
      profile,
      input.nativeTools,
      options?.disableNativeSearch || cache.isDowngraded(cacheKey, 'native_search'),
    );

  try {
    await postClaudeMessagesStream(
      input,
      onEvent,
      fetchImpl,
      !attemptNativeSearch,
      attemptNativeSearch,
      profile,
    );
  } catch (error) {
    if (attemptNativeSearch && isNativeDowngradeError(error) && !input.signal?.aborted) {
      cache.markDowngraded(cacheKey, 'native_search');
      await postClaudeMessagesStream(input, onEvent, fetchImpl, true, false, profile);
      return;
    }
    throw error;
  }
}
