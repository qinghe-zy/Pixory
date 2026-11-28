import { fetch as expoFetch } from 'expo/fetch';
import type { EventSourceMessage } from 'eventsource-parser';

import {
  assertOkResponse,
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
} from './agentTransportUtils';
import { streamTypedSseReader } from './sseStreamReader';

function toDataUrl(mimeType: string, base64Data: string): string {
  return `data:${mimeType};base64,${base64Data}`;
}

function buildResponsesUserContent(
  content: AgentTurnRequest['messages'][number]['content'],
  trailingAttachments: ReturnType<typeof collectAttachmentsForMessage>,
): { hasImages: boolean; text: string; parts: Array<Record<string, unknown>> } {
  const parts: Array<Record<string, unknown>> = [];
  let hasImages = false;
  let plainText = '';

  if (typeof content === 'string') {
    plainText = content;
    if (content) {
      parts.push({ type: 'input_text', text: content });
    }
  } else {
    for (let i = 0; i < content.length; i++) {
      const p = content[i];
      if (p.type === 'text') {
        plainText += p.text;
        parts.push({ type: 'input_text', text: p.text });
      } else if (p.type === 'image') {
        hasImages = true;
        parts.push({
          type: 'input_image',
          image_url: toDataUrl(p.mimeType, p.base64Data),
        });
      }
    }
  }

  for (let i = 0; i < trailingAttachments.length; i++) {
    const att = trailingAttachments[i];
    if (att.type === 'input_image') {
      hasImages = true;
      parts.push({
        type: 'input_image',
        image_url: toDataUrl(att.mimeType, att.base64Data),
      });
    }
  }

  return { hasImages, text: plainText, parts };
}

/**
 * 组装 OpenAI Responses API (/v1/responses) 请求体
 */
export function buildOpenAiResponsesPayload(input: AgentTurnRequest): Record<string, unknown> {
  const inputItems: Array<Record<string, unknown>> = [];
  const lastUserIndex = findLastUserMessageIndex(input.messages);

  for (let idx = 0; idx < input.messages.length; idx++) {
    const msg = input.messages[idx];
    if (msg.role === 'system') {
      inputItems.push({
        role: 'developer',
        content: extractTextContent(msg.content),
      });
    } else if (msg.role === 'user') {
      if (Array.isArray(msg.content)) {
        for (let i = 0; i < msg.content.length; i++) {
          const p = msg.content[i];
          if (p.type === 'tool_result') {
            inputItems.push({
              type: 'function_call_output',
              call_id: p.toolCallId,
              output: p.isError ? `Error: ${p.content}` : p.content,
            });
          }
        }
      }

      const trailingAttachments = collectAttachmentsForMessage(input, idx, lastUserIndex);
      const { hasImages, text, parts } = buildResponsesUserContent(msg.content, trailingAttachments);
      if (hasImages) {
        inputItems.push({ role: 'user', content: parts });
      } else if (text.length > 0 || !Array.isArray(msg.content)) {
        inputItems.push({ role: 'user', content: text });
      }
    } else if (msg.role === 'assistant') {
      const text = extractTextContent(msg.content);
      if (text) {
        inputItems.push({
          type: 'message',
          role: 'assistant',
          content: [{ type: 'output_text', text }],
        });
      }

      const seenCallIds = new Set<string>();
      const toolCalls: AgentToolCall[] = [];
      if (Array.isArray(msg.content)) {
        for (const p of msg.content) {
          if (p.type === 'tool_call' && !seenCallIds.has(p.toolCall.id)) {
            seenCallIds.add(p.toolCall.id);
            toolCalls.push(p.toolCall);
          }
        }
      }
      if (msg.toolCalls) {
        for (const tc of msg.toolCalls) {
          if (!seenCallIds.has(tc.id)) {
            seenCallIds.add(tc.id);
            toolCalls.push(tc);
          }
        }
      }

      for (const tc of toolCalls) {
        inputItems.push({
          type: 'function_call',
          call_id: tc.id,
          name: tc.name,
          arguments: tc.arguments,
        });
      }
    } else if (msg.role === 'tool') {
      const toolRes = extractToolResult(msg);
      inputItems.push({
        type: 'function_call_output',
        call_id: toolRes.toolCallId,
        output: toolRes.isError ? `Error: ${toolRes.content}` : toolRes.content,
      });
    }
  }

  const payload: Record<string, unknown> = {
    model: input.modelId,
    input: inputItems,
    stream: true,
  };

  if (input.systemPrompt && input.systemPrompt.trim()) {
    payload.instructions = input.systemPrompt;
  }
  if (typeof input.maxOutputTokens === 'number') {
    payload.max_output_tokens = input.maxOutputTokens;
  }
  if (typeof input.temperature === 'number') {
    payload.temperature = input.temperature;
  }

  const tools: Array<Record<string, unknown>> = [];
  if (input.tools && input.tools.length > 0) {
    for (const t of input.tools as AiToolDefinition[]) {
      tools.push({
        type: 'function',
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      });
    }
  }

  const nativeMode = input.nativeTools?.mode ?? 'auto';
  if (input.nativeTools?.webSearch && nativeMode !== 'off' && nativeMode !== 'plugin_only') {
    const searchTool: Record<string, unknown> = { type: 'web_search_preview' };
    if (input.nativeTools.searchContextSize) {
      searchTool.search_context_size = input.nativeTools.searchContextSize;
    }
    tools.push(searchTool);
  }

  if (tools.length > 0) {
    payload.tools = tools;
  }

  return payload;
}

function extractResponsesSources(sources: unknown, callId: string): AgentCitation[] {
  if (!Array.isArray(sources)) {
    return [];
  }
  const citations: AgentCitation[] = [];
  for (let i = 0; i < sources.length; i++) {
    const item = sources[i];
    if (!item || typeof item !== 'object') {
      continue;
    }
    const rec = item as Record<string, unknown>;
    const citation = buildWebCitation({
      idPrefix: `${callId}_src`,
      index: i,
      url: rec.url,
      title: rec.title,
      snippet: rec.snippet ?? rec.cited_text,
    });
    if (citation) {
      citations.push(citation);
    }
  }
  return citations;
}

/**
 * 解析 OpenAI Responses API 强类型 SSE 事件
 */
export function parseOpenAiResponsesSseEvent(message: Pick<EventSourceMessage, 'event' | 'data'>): AiStreamEvent[] {
  const payload = message.data?.trim();
  if (!payload || payload === '[DONE]') {
    return payload === '[DONE]' ? [{ type: 'completed' }] : [];
  }

  try {
    const dataObj = JSON.parse(payload) as Record<string, any>;
    const eventType = typeof dataObj.type === 'string' ? dataObj.type : (message.event || '');
    const events: AiStreamEvent[] = [];

    if (eventType === 'response.output_text.delta' && typeof dataObj.delta === 'string' && dataObj.delta) {
      events.push({ type: 'answer_delta', text: dataObj.delta });
      return events;
    }

    if (
      (eventType === 'response.reasoning_summary_text.delta' || eventType === 'response.reasoning_text.delta') &&
      typeof dataObj.delta === 'string' &&
      dataObj.delta
    ) {
      events.push({ type: 'thinking_delta', text: dataObj.delta });
      return events;
    }

    if (eventType === 'response.output_item.added' && dataObj.item) {
      const item = dataObj.item as Record<string, any>;
      const outputIndex = typeof dataObj.output_index === 'number' ? dataObj.output_index : undefined;
      if (item.type === 'function_call') {
        events.push({
          type: 'tool_call_delta',
          index: outputIndex ?? 0,
          toolCallId: item.call_id || item.id,
          name: item.name,
          argumentsDelta: typeof item.arguments === 'string' ? item.arguments : '',
        });
      } else if (item.type === 'web_search_call') {
        events.push({
          type: 'server_tool_start',
          callId: item.id || `ws_${outputIndex ?? 0}`,
          name: 'web_search',
          query: typeof item.action?.query === 'string' ? item.action.query : undefined,
          providerNative: true,
        });
      }
      return events;
    }

    if (eventType === 'response.function_call_arguments.delta' && typeof dataObj.delta === 'string') {
      const outputIndex = typeof dataObj.output_index === 'number' ? dataObj.output_index : undefined;
      events.push({
        type: 'tool_call_delta',
        ...(outputIndex !== undefined ? { index: outputIndex } : { toolCallId: dataObj.item_id }),
        argumentsDelta: dataObj.delta,
      });
      return events;
    }

    if (
      eventType === 'response.web_search_call.in_progress' ||
      eventType === 'response.web_search_call.searching' ||
      eventType === 'response.web_search_call.completed'
    ) {
      const status =
        eventType === 'response.web_search_call.searching'
          ? 'searching'
          : eventType === 'response.web_search_call.completed'
            ? 'completed'
            : 'in_progress';
      events.push({
        type: 'server_tool_progress',
        callId: dataObj.item_id || `ws_${dataObj.output_index ?? 0}`,
        status,
      });
      return events;
    }

    if (eventType === 'response.output_item.done' && dataObj.item) {
      const item = dataObj.item as Record<string, any>;
      if (item.type === 'web_search_call') {
        const callId = item.id || `ws_${dataObj.output_index ?? 0}`;
        const citations = extractResponsesSources(item.action?.sources, callId);
        events.push({
          type: 'server_tool_result',
          callId,
          name: 'web_search',
          rawBlock: item,
          ...(citations.length > 0 ? { itemsCount: citations.length, citations } : {}),
        });
      }
      return events;
    }

    if (eventType === 'response.output_text.annotation.added' && dataObj.annotation) {
      const ann = dataObj.annotation as Record<string, any>;
      if (ann.type === 'url_citation') {
        const citation = buildWebCitation({
          idPrefix: 'oai_resp_cit',
          index: typeof dataObj.annotation_index === 'number' ? dataObj.annotation_index : 0,
          url: ann.url,
          title: ann.title,
          snippet: ann.snippet ?? ann.text,
        });
        if (citation) {
          events.push({ type: 'citation_delta', citations: [citation] });
        }
      }
      return events;
    }

    if (eventType === 'response.completed') {
      if (dataObj.response?.usage) {
        events.push({ type: 'provider_usage', rawUsage: dataObj.response.usage });
      }
      events.push({
        type: 'completed',
        finishReason: dataObj.response?.status === 'completed' ? 'stop' : dataObj.response?.status,
      });
      return events;
    }

    if (eventType === 'response.failed' || eventType === 'error') {
      const errMsg =
        dataObj.error?.message ||
        dataObj.response?.error?.message ||
        'OpenAI Responses API error';
      events.push({ type: 'error', message: String(errMsg) });
      return events;
    }

    return events;
  } catch {
    return [];
  }
}

/**
 * 兼容 `data: ...` 行解析入口（供单元测试与行级调用方使用）
 */
export function parseOpenAiResponsesStreamLine(line: string): AiStreamEvent[] {
  const trimmed = line.trim();
  if (!trimmed.startsWith('data:')) {
    return [];
  }
  return parseOpenAiResponsesSseEvent({ data: trimmed.slice(5).trim() });
}

/**
 * 执行 OpenAI Responses API (/v1/responses) 单轮流式请求
 */
export async function streamOpenAiResponsesTurn(
  input: AgentTurnRequest,
  onEvent: AiStreamEventHandler,
  fetchImpl: typeof fetch = (expoFetch as unknown as typeof fetch),
): Promise<void> {
  const payload = buildOpenAiResponsesPayload(input);
  const endpoint = providerEndpoint(input.baseUrl, '/responses');

  const response = await fetchWithTtfbTimeout(fetchImpl, endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${input.apiKey}`,
    },
    body: JSON.stringify(payload),
    signal: input.signal,
  });

  await assertOkResponse(response, `OpenAI Responses 请求失败 (${response.status})`);

  if (!response.body) {
    throw new Error('OpenAI Responses 响应体为空');
  }

  await streamTypedSseReader(response.body, parseOpenAiResponsesSseEvent, onEvent, {
    signal: input.signal,
  });
}
