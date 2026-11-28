import type { AiProviderCachePolicy } from '../aiPromptCache';
import { classifyAiProviderError, redactProviderErrorText, toUserProviderErrorMessage } from '../aiProviderErrorClassifier';
import type {
  AgentCitation,
  AgentMessage,
  AgentNativeToolConfig,
  AgentStreamEvent,
  AgentThinkingBlock,
  AgentToolCall,
  AgentToolDefinition,
  AgentTurnRequest as NeutralAgentTurnRequest,
} from '../../agent-core/protocol/types';

export type AiThinkingBlock = AgentThinkingBlock;

export type AiToolCall = AgentToolCall;

export type AiToolDefinition = AgentToolDefinition;

export type AiStreamEvent =
  | { type: 'answer_delta'; text: string }
  | { type: 'reasoning_delta'; text: string }
  | { type: 'thinking_delta'; text: string }
  | { type: 'thinking_signature'; signature: string }
  | { type: 'tool_call_delta'; toolCallId?: string; index?: number; name?: string; argumentsDelta?: string }
  | { type: 'tool_call_complete'; toolCall: AiToolCall }
  | { type: 'server_tool_start'; callId: string; name: string; query?: string; providerNative?: boolean }
  | { type: 'server_tool_progress'; callId: string; status: 'in_progress' | 'searching' | 'reading' | 'completed'; query?: string }
  | { type: 'server_tool_result'; callId: string; name: string; itemsCount?: number; rawBlock?: unknown; citations?: AgentCitation[] }
  | { type: 'citation_delta'; citations: AgentCitation[] }
  | { type: 'provider_usage'; rawUsage: unknown }
  | { type: 'completed'; finishReason?: string }
  | { type: 'error'; message: string };

export type AssertAgentStreamEventEquivalence =
  [AiStreamEvent] extends [AgentStreamEvent]
    ? ([AgentStreamEvent] extends [AiStreamEvent] ? true : never)
    : never;

export type AiStreamEventHandler = (event: AiStreamEvent) => void | Promise<void>;

export function dispatchAiStreamEvent(
  onEvent: AiStreamEventHandler,
  event: AiStreamEvent,
): Promise<void> | void {
  if (
    event.type === 'answer_delta' ||
    event.type === 'reasoning_delta' ||
    event.type === 'thinking_delta' ||
    event.type === 'thinking_signature' ||
    event.type === 'tool_call_delta'
  ) {
    void onEvent(event);
    return;
  }
  return onEvent(event);
}

export interface AiChatAttachment {
  type: 'input_image';
  name: string;
  mimeType: string;
  base64Data: string;
}

export interface AiChatRequest {
  apiKey: string;
  baseUrl: string;
  modelId: string;
  systemPrompt: string;
  userPrompt: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  attachments?: AiChatAttachment[];
  providerCachePolicy?: AiProviderCachePolicy;
  thinkingDisabled?: boolean;
  maxOutputTokens?: number;
  responseFormat?: 'text' | 'json_object';
  responseJsonSchema?: Record<string, unknown>;
  signal?: AbortSignal;
}

export interface AgentTurnRequest {
  apiKey: string;
  baseUrl: string;
  modelId: string;
  systemPrompt?: string;
  messages: AgentMessage[];
  tools?: AiToolDefinition[];
  nativeTools?: AgentNativeToolConfig;
  attachments?: AiChatAttachment[];
  providerCachePolicy?: AiProviderCachePolicy;
  thinkingBudget?: number;
  thinkingDisabled?: boolean;
  maxOutputTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
}

export type AssertAgentTurnRequestCompatible =
  AgentTurnRequest extends NeutralAgentTurnRequest ? true : never;

export interface AiProviderAdapter {
  listModels(input: { apiKey: string; baseUrl: string; signal?: AbortSignal }): Promise<string[]>;
  verifyChatCompletion(input: { apiKey: string; baseUrl: string; modelId: string; signal?: AbortSignal }): Promise<void>;
  streamChat(input: AiChatRequest, onEvent: AiStreamEventHandler): Promise<void>;
  streamAgentTurn?(input: AgentTurnRequest, onEvent: AiStreamEventHandler): Promise<void>;
  embedText(input: { apiKey: string; baseUrl: string; modelId: string; text: string }): Promise<number[]>;
}

export function normalizeBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim();
  let withoutQuery = trimmed;
  try {
    const parsed = new URL(trimmed);
    parsed.search = '';
    parsed.hash = '';
    withoutQuery = parsed.toString();
  } catch {
    withoutQuery = trimmed.replace(/[?#].*$/, '');
  }
  return withoutQuery
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/+(chat\/completions|completions|models|embeddings)$/i, '')
    .replace(/\/+$/, '');
}

export function providerEndpoint(baseUrl: string, path: string): string {
  const normalizedBaseUrl = normalizeBaseUrl(baseUrl);
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${normalizedBaseUrl}${normalizedPath}`;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || /aborted/i.test(error.message));
}

export type ProviderHttpErrorCode =
  | 'CONTEXT_WINDOW_EXCEEDED'
  | 'BAD_REQUEST'
  | 'RATE_LIMIT'
  | 'AUTH'
  | 'NOT_FOUND'
  | 'UPSTREAM';

export interface ProviderHttpError extends Error {
  status?: number;
  code?: ProviderHttpErrorCode;
  rawDetail?: string;
}

const CONTEXT_OVERFLOW_PATTERN =
  /context.{0,24}(length|window|limit|size|exceed)|maximum.{0,16}context|too many tokens|prompt is too long|input.{0,16}too long|token limit/i;

function resolveProviderHttpErrorCode(status: number, detail: string, kind: string): ProviderHttpErrorCode {
  if (CONTEXT_OVERFLOW_PATTERN.test(detail)) {
    return 'CONTEXT_WINDOW_EXCEEDED';
  }
  if (status === 401 || status === 403 || kind === 'auth') {
    return 'AUTH';
  }
  if (status === 404) {
    return 'NOT_FOUND';
  }
  if (status === 429 || kind === 'rate_limit') {
    return 'RATE_LIMIT';
  }
  if (status === 400 || status === 422 || kind === 'model' || kind === 'bad_shape') {
    return 'BAD_REQUEST';
  }
  return 'UPSTREAM';
}

export function isNativeDowngradeError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const err = error as ProviderHttpError;
  if (err.code === 'CONTEXT_WINDOW_EXCEEDED' || err.code === 'AUTH' || err.code === 'RATE_LIMIT' || err.code === 'UPSTREAM') {
    return false;
  }
  return err.status === 400 || err.status === 404 || err.status === 422 || err.code === 'BAD_REQUEST' || err.code === 'NOT_FOUND';
}

export async function assertOkResponse(response: Response, fallbackMessage: string): Promise<void> {
  if (response.ok) {
    return;
  }
  let detail = '';
  try {
    detail = await response.text();
  } catch {
    detail = '';
  }
  const reason = classifyAiProviderError({ body: detail, status: response.status });
  const error = new Error(toUserProviderErrorMessage(reason) || fallbackMessage) as ProviderHttpError;
  error.status = response.status;
  error.code = resolveProviderHttpErrorCode(response.status, detail, reason.kind);
  const redactedDetail = redactProviderErrorText(detail);
  if (redactedDetail) {
    error.rawDetail = redactedDetail;
  }
  throw error;
}
