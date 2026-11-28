/**
 * Agent 提供商中立抽象协议与核心类型定义
 *
 * 严格遵循纯内核边界：零宿主依赖（严禁导入 react / react-native / expo-* / database / ai / im / plugins）。
 */

export type AgentSpace = 'normal' | 'personal';

export type AgentRole = 'system' | 'user' | 'assistant' | 'tool';

export interface AgentThinkingPart {
  type: 'thinking';
  thinking: string;
  signature?: string;
}

export interface AgentRedactedThinkingPart {
  type: 'redacted_thinking';
  data: string;
}

export interface AgentTextPart {
  type: 'text';
  text: string;
}

export interface AgentImagePart {
  type: 'image';
  mimeType: string;
  base64Data: string;
  name?: string;
}

export interface AgentToolCall {
  id: string;
  name: string;
  arguments: string;
  truncatedByLength?: boolean;
}

export interface AgentToolCallPart {
  type: 'tool_call';
  toolCall: AgentToolCall;
}

export interface AgentToolResultPart {
  type: 'tool_result';
  toolCallId: string;
  content: string;
  isError?: boolean;
}

export interface AgentServerToolUsePart {
  type: 'server_tool_use';
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface AgentServerToolResultPart {
  type: 'server_tool_result';
  toolUseId: string;
  name: string;
  content: unknown;
  isError?: boolean;
}

export type AgentContentPart =
  | AgentTextPart
  | AgentThinkingPart
  | AgentRedactedThinkingPart
  | AgentImagePart
  | AgentToolCallPart
  | AgentToolResultPart
  | AgentServerToolUsePart
  | AgentServerToolResultPart;

export interface AgentMessage {
  id: string;
  role: AgentRole;
  content: AgentContentPart[] | string;
  toolCalls?: AgentToolCall[];
  toolCallId?: string;
  isError?: boolean;
  interrupted?: boolean;
  isInternalReminder?: boolean;
  timestamp?: number;
}

export interface ToolInvocationFingerprintInput {
  toolName: string;
  args: Record<string, any> | string;
  vfsTreeHash?: string;
  resultSummaryHash?: string;
}

export interface LoopDetectionState {
  history: string[];
  maxHistoryLength: number;
}

export interface ContextPackerConfig {
  highWatermarkTokens: number;
  lowWatermarkTokens: number;
  recentProtectedTurns: number;
  heuristicCharsPerToken: number;
}

export type AgentThinkingBlock =
  | { type: 'thinking'; thinking: string; signature?: string }
  | { type: 'redacted_thinking'; data: string };

export interface AgentToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export type AgentCitationSourceType =
  | 'web'
  | 'knowledge'
  | 'memory'
  | 'document'
  | 'mcp'
  | 'chat';

export interface AgentCitation {
  id: string;
  sourceType: AgentCitationSourceType;
  title: string;
  url?: string;
  snippet?: string;
  documentId?: string;
  chunkId?: string;
  claimId?: string;
  domain?: string;
  siteName?: string;
  siteIconUrl?: string;
  publishedAt?: string;
  score?: number;
  metadata?: Record<string, unknown>;
}

export interface AgentProviderCachePolicy {
  requested: boolean;
  strategy: 'none' | 'deepseek_native' | 'openai_prompt_cache_key' | 'anthropic_ephemeral' | 'gemini_implicit';
  openAiIncludeUsage?: boolean;
  openAiPromptCacheKey?: string;
  anthropicSystemBlocks?: Array<{ text: string; cacheControl?: boolean }>;
  ttlMs: number;
}

export type AgentNativeSearchMode = 'off' | 'auto' | 'native_first' | 'plugin_only';

export interface AgentNativeToolConfig {
  webSearch?: boolean;
  urlFetch?: boolean;
  mode?: AgentNativeSearchMode;
  maxUses?: number;
  allowedDomains?: string[];
  excludedDomains?: string[];
  searchContextSize?: 'low' | 'medium' | 'high';
}

export interface AgentTurnAttachment {
  type: 'input_image';
  name: string;
  mimeType: string;
  base64Data: string;
}

export interface AgentTurnRequest {
  apiKey: string;
  baseUrl: string;
  modelId: string;
  providerProtocol?: 'openai' | 'claude' | 'gemini';
  systemPrompt?: string;
  messages: AgentMessage[];
  tools?: AgentToolDefinition[];
  nativeTools?: AgentNativeToolConfig;
  attachments?: AgentTurnAttachment[];
  providerCachePolicy?: AgentProviderCachePolicy;
  thinkingBudget?: number;
  thinkingDisabled?: boolean;
  maxOutputTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
}

export type AgentStreamEvent =
  | { type: 'answer_delta'; text: string }
  | { type: 'reasoning_delta'; text: string }
  | { type: 'thinking_delta'; text: string }
  | { type: 'thinking_signature'; signature: string }
  | { type: 'tool_call_delta'; toolCallId?: string; index?: number; name?: string; argumentsDelta?: string }
  | { type: 'tool_call_complete'; toolCall: AgentToolCall }
  | { type: 'server_tool_start'; callId: string; name: string; query?: string; providerNative?: boolean }
  | { type: 'server_tool_progress'; callId: string; status: 'in_progress' | 'searching' | 'reading' | 'completed'; query?: string }
  | { type: 'server_tool_result'; callId: string; name: string; itemsCount?: number; rawBlock?: unknown; citations?: AgentCitation[] }
  | { type: 'citation_delta'; citations: AgentCitation[] }
  | { type: 'provider_usage'; rawUsage: unknown }
  | { type: 'completed'; finishReason?: string }
  | { type: 'error'; message: string };

export type AgentStreamEventHandler = (event: AgentStreamEvent) => void | Promise<void>;
