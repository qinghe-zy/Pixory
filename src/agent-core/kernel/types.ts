/**
 * Pixory Cordis 风格微内核统一契约定义（零宿主依赖）
 *
 * 严格遵循纯内核边界：不导入 react / react-native / expo-* / database / ai / im / plugins。
 */
import type { z } from 'zod';
import type {
  AgentCitation,
  AgentMessage,
  AgentSpace,
  AgentStreamEventHandler,
  AgentToolCall,
  AgentToolDefinition,
  AgentTurnRequest,
} from '../protocol/types';

export * from '../protocol/types';

export const PLUGIN_API_VERSION = 1 as const;

export type Disposer = () => void | Promise<void>;

export type AgentSessionProfileId = 'long_chat' | 'system_assistant' | 'im_companion';

export type SessionContextMode = 'general' | 'story_rp' | 'agent_work';

export interface AgentSessionProfile {
  id: AgentSessionProfileId;
  enabled: boolean;
  defaultContextMode: SessionContextMode;
  maxSteps: number;
  maxToolCalls: number;
  allowedPluginIds: string[] | '*';
  progressSlotId: string;
  allowDirectReversibleWrite: boolean;
  allowMemoryWriteFromTools: boolean;
}

export const DEFAULT_SESSION_PROFILES: Readonly<Record<AgentSessionProfileId, AgentSessionProfile>> = {
  long_chat: {
    id: 'long_chat',
    enabled: true,
    defaultContextMode: 'general',
    maxSteps: 8,
    maxToolCalls: 16,
    allowedPluginIds: '*',
    progressSlotId: 'ui.slot.agentProgress',
    allowDirectReversibleWrite: false,
    allowMemoryWriteFromTools: false,
  },
  system_assistant: {
    id: 'system_assistant',
    enabled: true,
    defaultContextMode: 'agent_work',
    maxSteps: 6,
    maxToolCalls: 12,
    allowedPluginIds: '*',
    progressSlotId: 'ui.slot.agentProgress',
    allowDirectReversibleWrite: true,
    allowMemoryWriteFromTools: false,
  },
  im_companion: {
    id: 'im_companion',
    enabled: false,
    defaultContextMode: 'general',
    maxSteps: 3,
    maxToolCalls: 6,
    allowedPluginIds: [],
    progressSlotId: 'ui.slot.imProgress',
    allowDirectReversibleWrite: false,
    allowMemoryWriteFromTools: false,
  },
};

export type DataProvenance = 'user' | 'local_trusted' | 'local_derived' | 'untrusted_external';

export type ToolEgressLevel = 'none' | 'fixed_host' | 'free_form';
export type ToolWriteLevel = 'none' | 'local_deliverable' | 'local_reversible' | 'local_irreversible' | 'external';

export interface AgentToolEffects {
  egress: ToolEgressLevel;
  write: ToolWriteLevel;
  requiresGrant?: boolean;
}

export type PluginSpacePolicy = 'all' | 'normal_only' | 'confirm_in_personal';

export type AgentCancelCause =
  | { readonly kind: 'user' }
  | { readonly kind: 'parent' }
  | { readonly kind: 'disposed' }
  | { readonly kind: 'hook'; readonly reason: string };

export type AgentDriverPhaseKind = 'idle' | 'maintenance' | 'running';

export type AgentDriverPhase =
  | { readonly kind: 'idle'; readonly lastTurn: number }
  | {
      readonly kind: 'maintenance';
      readonly lastTurn: number;
      readonly wakeRequested: boolean;
    }
  | {
      readonly kind: 'running';
      readonly turn: number;
      readonly step: number;
      readonly wakeRequested: boolean;
    };

export type InboxTarget = 'next-turn' | 'next-step';

export interface AgentArtifactRef {
  id: string;
  kind: 'document' | 'sandbox_html' | 'sandbox_svg' | 'image' | 'file';
  title: string;
  uri?: string;
  mimeType?: string;
  charCount?: number;
  checkpointId?: string;
  metadata?: Record<string, unknown>;
}

export interface AgentToolErrorInfo {
  code: string;
  message: string;
  retryable: boolean;
  hintForModel?: string;
}

export interface AgentToolOutput {
  ok: boolean;
  llmContent: string;
  uiPayload?: Record<string, unknown>;
  citations?: AgentCitation[];
  artifacts?: AgentArtifactRef[];
  rendererId?: string;
  provenance?: DataProvenance;
  undoToken?: Record<string, unknown>;
  error?: AgentToolErrorInfo;
}

export interface AgentNetFetchOptions {
  method?: 'GET' | 'POST' | 'HEAD';
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxBytes?: number;
  endpointMode?: 'strict' | 'user_endpoint';
  allowLan?: boolean;
  allowedContentTypes?: string[];
}

export interface AgentNetFetchResponse {
  ok: boolean;
  status: number;
  url: string;
  headers: Record<string, string>;
  bodyText: string;
  truncated: boolean;
}

export interface AgentNetClient {
  fetch(url: string, options?: AgentNetFetchOptions): Promise<AgentNetFetchResponse>;
}

export interface AgentSecretStoreFacade {
  get(space: AgentSpace, pluginId: string, field: string): Promise<string | null>;
  set(space: AgentSpace, pluginId: string, field: string, value: string): Promise<void>;
  delete(space: AgentSpace, pluginId: string, field: string): Promise<void>;
  deleteAllForPlugin(space: AgentSpace, pluginId: string): Promise<void>;
  has?(space: AgentSpace, pluginId: string, field: string): Promise<boolean>;
  clearPresenceCache?(space?: AgentSpace): void;
}

export interface AgentToolExecContext {
  runId: string;
  stepIndex: number;
  callId: string;
  space: AgentSpace;
  threadId: string;
  profileId: AgentSessionProfileId;
  signal: AbortSignal;
  taintLevel: 0 | 1;
  userWebSearchAuthorized?: boolean;
  oriQuestion?: string;
  net?: AgentNetClient;
  secrets?: AgentSecretStoreFacade;
  emitProgress?: (detail: string) => void;
  pauseGuardTimer?: () => () => void;
}

export interface AgentToolSpec<TInput extends z.ZodTypeAny = z.ZodTypeAny> {
  id: string;
  name: string;
  description: string;
  inputSchema: TInput;
  effects: AgentToolEffects;
  spacePolicy: PluginSpacePolicy;
  pluginId?: string;
  timeoutMs?: number;
  idempotent?: boolean;
  resolveEffects?: (args: z.infer<TInput>) => AgentToolEffects;
  isConcurrencySafe?: (args: z.infer<TInput>) => boolean;
  summarizeCall?: (args: z.infer<TInput>) => string;
  summarizeResult?: (out: AgentToolOutput) => string;
  execute: (args: z.infer<TInput>, ctx: AgentToolExecContext) => Promise<AgentToolOutput>;
}

export type AgentStepKind =
  | 'thinking'
  | 'tool_call'
  | 'native_search'
  | 'steering'
  | 'approval'
  | 'note'
  | 'error';

export type AgentStepStatus =
  | 'pending'
  | 'running'
  | 'waiting_approval'
  | 'completed'
  | 'failed'
  | 'denied'
  | 'aborted';

export interface AgentStep {
  id: string;
  index: number;
  kind: AgentStepKind;
  status: AgentStepStatus;
  title: string;
  detail?: string;
  toolId?: string;
  toolName?: string;
  callId?: string;
  providerNative?: boolean;
  argsSummary?: string;
  argsRaw?: string;
  resultSummary?: string;
  resultRaw?: string;
  undoToken?: Record<string, unknown>;
  citationsCount?: number;
  durationMs?: number;
  startedAt: string;
  completedAt?: string;
  errorMessage?: string;
  citations?: AgentCitation[];
  subSteps?: AgentStep[];
  rawDetailLength?: number;
}

export interface AgentTodoItem {
  id: string;
  content: string;
  status: 'pending' | 'in_progress' | 'completed';
}

export interface AgentQuestionItem {
  question: string;
  options: string[];
  is_multi_select?: boolean;
  header?: string;
}

export interface AgentQuestionRequest {
  id: string;
  space: AgentSpace;
  threadId: string;
  runId: string;
  stepIndex: number;
  questions: AgentQuestionItem[];
  createdAt: number;
  status: 'pending' | 'answered' | 'skipped' | 'cancelled';
}

export interface AgentQuestionAnswer {
  questionIndex: number;
  selectedOptions: string[];
  customAnswer?: string;
}

export interface AgentQuestionResponse {
  status: 'answered' | 'skipped' | 'cancelled';
  answers?: AgentQuestionAnswer[];
  skipped?: boolean;
}

export type AgentApprovalDecision = 'allow_once' | 'allow_session' | 'deny';

export interface AgentApprovalRequest {
  id: string;
  runId: string;
  callId: string;
  toolId: string;
  toolName: string;
  space: AgentSpace;
  title: string;
  argsSummary: string;
  argsHash: string;
  effects: AgentToolEffects;
  reason: string;
  allowSessionGrant: boolean;
  issuedAt: number;
  expiresAt: number;
  status: 'waiting_approval' | 'resolved' | 'cancelled';
  decision?: AgentApprovalDecision;
}

export interface AgentToolGrant {
  pluginId: string;
  toolId: string;
  space: AgentSpace;
  scope: 'run' | 'session' | 'expiring';
  expiresAt?: number;
  createdAt: number;
}

export type AgentRunStatus =
  | 'running'
  | 'waiting_approval'
  | 'completed'
  | 'aborted'
  | 'failed';

export type AgentMessageContentPart =
  | {
      kind: 'text';
      id: string;
      text: string;
      stepIndex: number;
    }
  | {
      kind: 'artifact';
      id: string;
      artifactId?: string;
      callId?: string;
      order: number;
      stepIndex: number;
    };

export interface AgentRunSnapshot {
  id: string;
  schemaVersion: 1;
  space: AgentSpace;
  threadId: string;
  messageId: string;
  versionIndex?: number;
  generationId?: string;
  profileId: AgentSessionProfileId;
  contextMode: SessionContextMode;
  status: AgentRunStatus;
  taintLevel: 0 | 1;
  toolSetHash?: string;
  steps: AgentStep[];
  citations: AgentCitation[];
  artifacts: AgentArtifactRef[];
  contentParts?: AgentMessageContentPart[];
  pendingApproval?: AgentApprovalRequest | null;
  pendingQuestion?: AgentQuestionRequest | null;
  todos?: AgentTodoItem[];
  streamingArtifactDraft?: {
    callId: string;
    partId?: string;
    toolName?: 'artifact_create' | 'artifact_patch';
    artifactId?: string;
    title: string;
    kind: 'sandbox_html' | 'sandbox_svg';
    code: string;
    lineCount: number;
  } | null;
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    cachedTokens?: number;
    stepsCount: number;
  };
  abortedReason?: string;
  cancelCause?: AgentCancelCause;
  interrupted?: boolean;
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  parentRunId?: string;
  maxDepth?: number;
}

export interface AgentToolIntentRecord {
  runId: string;
  callId: string;
  toolId: string;
  argsHash: string;
  phase: 'intent' | 'done' | 'unknown';
  resultDigest?: string;
  updatedAt: string;
}

export interface AgentToolIntentStore {
  writeIntent(record: AgentToolIntentRecord): Promise<void>;
  markDone(runId: string, callId: string, resultDigest: string): Promise<void>;
  listPendingIntents(runId: string): Promise<AgentToolIntentRecord[]>;
  markUnknown(runId: string, callId: string): Promise<void>;
}

export interface PromptAssemblyContext {
  space: AgentSpace;
  threadId: string;
  profileId: AgentSessionProfileId;
  contextMode: SessionContextMode;
  roleCardId?: string | null;
  userQuery: string;
  memoryEpoch?: string;
  taintLevel?: 0 | 1;
  extra?: Record<string, unknown>;
}

export interface PromptSectionDef {
  name: string;
  order: number;
  cacheTier: 'static' | 'epoch' | 'ephemeral';
  when?: (ctx: PromptAssemblyContext) => boolean;
  text: (ctx: PromptAssemblyContext) => string | Promise<string>;
}

export interface AssembledPromptSection {
  name: string;
  order: number;
  cacheTier: 'static' | 'epoch' | 'ephemeral';
  text: string;
}

export interface AgentTransportService {
  readonly contractVersion: 1;
  readonly id: string;
  streamAgentTurn(request: AgentTurnRequest, onEvent: AgentStreamEventHandler): Promise<void>;
}

export interface AgentLoopRunInput {
  runId: string;
  space: AgentSpace;
  threadId: string;
  messageId: string;
  versionIndex?: number;
  generationId?: string;
  profile: AgentSessionProfile;
  contextMode: SessionContextMode;
  apiKey: string;
  baseUrl: string;
  modelId: string;
  providerProtocol?: AgentTurnRequest['providerProtocol'];
  systemPrompt?: string;
  messages: AgentMessage[];
  tools: AgentToolSpec[];
  providerCachePolicy?: AgentTurnRequest['providerCachePolicy'];
  nativeTools?: AgentTurnRequest['nativeTools'];
  attachments?: AgentTurnRequest['attachments'];
  thinkingBudget?: number;
  thinkingDisabled?: boolean;
  maxOutputTokens?: number;
  temperature?: number;
  privateCorpus?: string[];
  trustedUserUrls?: string[];
  userWebSearchAuthorized?: boolean;
  oriQuestion?: string;
  grants?: AgentToolGrant[];
  runSecret?: string;
  maxRunTokens?: number;
  wallClockTimeoutMs?: number;
  signal: AbortSignal;
  isActive?: () => boolean;
  turn?: number;
  claimNextStepMessages?: () => AgentMessage[];
  hooks?: AgentHookDispatcher;
  net?: AgentNetClient;
  secrets?: AgentSecretStoreFacade;
  intentStore?: AgentToolIntentStore;
  ensureRunPersisted?: (runId: string) => Promise<void>;
  initialSnapshot?: AgentRunSnapshot;
  onSnapshot?: (snapshot: AgentRunSnapshot) => void | Promise<void>;
  onAnswerDelta?: (text: string) => void;
  onAnswerResetForTools?: (
    intermediateText: string,
    stepIndex: number,
    options?: { preserveVisiblePrefix?: boolean },
  ) => void;
  onThinkingDelta?: (text: string) => void;
  onThinkingSignature?: (signature: string) => void;
  onToolCallActivity?: () => void;
  onToolGrant?: (grant: AgentToolGrant) => void;
  onBudgetWarning?: (info: { usedTokens: number; maxRunTokens: number; ratio: number }) => void;
  waitWhilePaused?: (signal: AbortSignal) => Promise<void>;
  resumeFromRun?: AgentRunSnapshot;
}

export interface AgentLoopRunResult {
  snapshot: AgentRunSnapshot;
  finalAnswerText: string;
  finalThinkingText: string;
  finalThinkingSignature?: string;
  messages: AgentMessage[];
  pendingToolCalls?: AgentToolCall[];
}

export interface AgentLoopService {
  readonly contractVersion: 1;
  readonly id: string;
  run(input: AgentLoopRunInput): Promise<AgentLoopRunResult>;
}

export interface AgentMemoryService {
  readonly contractVersion: 1;
  readonly id: string;
  renderIndex(ctx: PromptAssemblyContext): Promise<string> | string;
  search?(input: { space: AgentSpace; threadId: string; query: string; scope?: string; limit?: number }): Promise<Array<{ id: string; title: string; snippet: string; scope: string }>>;
}

export interface AgentContextAssemblerService {
  readonly contractVersion: 1;
  readonly id: string;
  assemble(input: {
    ctx: PromptAssemblyContext;
    sections: PromptSectionDef[];
    tools: AgentToolDefinition[];
  }): Promise<{
    systemSections: AssembledPromptSection[];
    systemPrompt: string;
    toolSetHash: string;
  }>;
}

export interface AgentContextCompactorService {
  readonly contractVersion: 1;
  readonly id: string;
  compact(input: {
    messages: AgentMessage[];
    contextMode: SessionContextMode;
    budgetTokens: number;
    usedTokens: number;
  }): Promise<{
    messages: AgentMessage[];
    tierApplied: 0 | 1 | 2 | 3;
    tokensSaved: number;
  }>;
}

export interface AgentServiceMap {
  'agent.enabled': boolean;
  'agent.transport': AgentTransportService;
  'agent.loop': AgentLoopService;
  'agent.memory': AgentMemoryService;
  'agent.contextAssembler': AgentContextAssemblerService;
  'agent.contextCompactor': AgentContextCompactorService;
  'agent.net': AgentNetClient;
  'agent.secrets': AgentSecretStoreFacade;
  'agent.artifactStore'?: unknown;
  'agent.spillStore'?: unknown;
}

export interface UiSlotMap {
  'ui.slot.agentProgress': unknown;
  'ui.slot.approvalCard': unknown;
  'ui.slot.citationBar': unknown;
  'ui.slot.imProgress': unknown;
  [slotKey: `ui.slot.toolCard.${string}`]: unknown;
}

export type PreStepDecision =
  | { readonly kind: 'reject'; readonly reason?: string }
  | { readonly kind: 'enter'; readonly messages: AgentMessage[]; readonly startsRequestSeries?: boolean };

export interface RequestControlPatch {
  temperature?: number;
  maxOutputTokens?: number;
  thinkingBudget?: number;
  thinkingDisabled?: boolean;
  systemPromptOverride?: string;
  readonly modelId?: string;
  readonly baseUrl?: string;
}

export type RequestErrorAction =
  | { readonly kind: 'retry'; readonly reason?: string; readonly messages?: AgentMessage[] }
  | undefined;

export interface ToolHookExecContext {
  readonly runId: string;
  readonly stepIndex: number;
  readonly callId: string;
  readonly toolName: string;
  readonly toolId: string;
  readonly space: AgentSpace;
  readonly threadId: string;
  readonly profile: AgentSessionProfile;
  readonly taintLevel: 0 | 1;
  readonly args: Readonly<Record<string, unknown>>;
  signal: AbortSignal;
  readonly tool: AgentToolSpec<any>;
}

export type PreToolDecision =
  | { readonly kind: 'allow' }
  | { readonly kind: 'ask'; readonly reason: string; readonly allowSessionGrant: boolean }
  | { readonly kind: 'deny'; readonly code: string; readonly reason: string }
  | { readonly kind: 'cancel'; readonly reason?: string };

export type PostToolDecision =
  | { readonly kind: 'accept'; readonly content?: string; readonly additionalContexts?: AgentMessage[] }
  | { readonly kind: 'block'; readonly feedback: string; readonly code?: string; readonly additionalContexts?: AgentMessage[] };

export interface MonotonicToolGuardInput {
  readonly tool: AgentToolSpec<any>;
  readonly args: Readonly<Record<string, unknown>>;
  readonly space: AgentSpace;
  readonly profile: AgentSessionProfile;
  readonly taintLevel: 0 | 1;
}

export interface MonotonicToolGuardVerdict {
  readonly decision: 'deny' | 'abstain';
  readonly code?: string;
  readonly reason?: string;
}

export type MonotonicToolGuard = (input: MonotonicToolGuardInput) => MonotonicToolGuardVerdict;

export interface HookSubscribeOptions {
  prepend?: boolean;
}

export interface AgentEventMap {
  'plugin:registered': { pluginId: string; space: AgentSpace };
  'plugin:enabled': { pluginId: string; space: AgentSpace };
  'plugin:disabled': { pluginId: string; space: AgentSpace };
  'plugin:unregistered': { pluginId: string; space: AgentSpace };
  'service:changed': { service: keyof AgentServiceMap; space: AgentSpace };
  'run:snapshot': { snapshot: AgentRunSnapshot };
  'run:approval_resolved': { approvalId: string; runId: string; decision: AgentApprovalDecision; space: AgentSpace };
  'run:question_requested': { question: AgentQuestionRequest; space: AgentSpace };
  'run:question_resolved': { questionId: string; runId: string; response: AgentQuestionResponse; space: AgentSpace };
  'run:todos_updated': { runId: string; todos: AgentTodoItem[]; space: AgentSpace };
  'agent/status': { runId?: string; status: 'idle' | 'running'; space: AgentSpace };
  'agent/assistant-stream': {
    runId: string;
    stepIndex: number;
    phase: 'start' | 'delta' | 'end';
    text?: string;
    interrupted?: boolean;
  };
  'tools/result': {
    runId: string;
    stepIndex: number;
    callId: string;
    toolName: string;
    isError: boolean;
    llmContent: string;
    durationMs: number;
  };
}

export interface AgentWaterfallMap {
  'agent/pre-step': {
    args: [{
      readonly runId: string;
      readonly turn: number;
      readonly step: number;
      readonly space: AgentSpace;
      readonly messages: AgentMessage[];
      readonly signal: AbortSignal;
    }];
    result: PreStepDecision;
  };
  'agent/request': {
    args: [{
      readonly runId: string;
      readonly turn: number;
      readonly step: number;
      readonly modelId: string;
      readonly baseUrl: string;
      readonly controls: RequestControlPatch;
      readonly signal: AbortSignal;
    }];
    result: RequestControlPatch;
  };
  'agent/request-error': {
    args: [{
      readonly runId: string;
      readonly turn: number;
      readonly step: number;
      readonly error: Error;
      readonly errorCode?: string;
      readonly attempt: number;
      readonly signal: AbortSignal;
    }];
    result: RequestErrorAction;
  };
  'tools/pre-execute': {
    args: [ToolHookExecContext];
    result: PreToolDecision;
  };
  'tools/execute': {
    args: [ToolHookExecContext];
    result: AgentToolOutput;
  };
  'tools/post-execute': {
    args: [ToolHookExecContext, Readonly<AgentToolOutput>];
    result: PostToolDecision;
  };
}

export interface AgentSerialMap {
  'agent/turn-stopping': {
    readonly runId: string;
    readonly turn: number;
    readonly space: AgentSpace;
    readonly signal: AbortSignal;
  };
}

export type WaterfallListener<K extends keyof AgentWaterfallMap> = (
  ...params: [...AgentWaterfallMap[K]['args'], () => Promise<AgentWaterfallMap[K]['result']>]
) => Promise<AgentWaterfallMap[K]['result']>;

export type SerialListener<K extends keyof AgentSerialMap> = (
  payload: AgentSerialMap[K],
) => Promise<void> | void;

export type AnyHookName = keyof AgentEventMap | keyof AgentWaterfallMap | keyof AgentSerialMap;

export type HookListenerFor<E extends AnyHookName> =
  E extends keyof AgentEventMap
    ? (payload: AgentEventMap[E]) => void
    : E extends keyof AgentWaterfallMap
      ? WaterfallListener<E>
      : E extends keyof AgentSerialMap
        ? SerialListener<E>
        : never;

export interface AgentHookDispatcher {
  emit<E extends keyof AgentEventMap>(event: E, payload: AgentEventMap[E]): void;
  waterfall<K extends keyof AgentWaterfallMap>(
    event: K,
    ...args: [...AgentWaterfallMap[K]['args'], () => Promise<AgentWaterfallMap[K]['result']>]
  ): Promise<AgentWaterfallMap[K]['result']>;
  serial<K extends keyof AgentSerialMap>(event: K, payload: AgentSerialMap[K]): Promise<void>;
  checkGuards(input: MonotonicToolGuardInput): MonotonicToolGuardVerdict | undefined;
  on?<E extends keyof AgentEventMap>(event: E, listener: (payload: AgentEventMap[E]) => void): Disposer;
}

export interface PluginContext {
  readonly space: AgentSpace;
  readonly hooks: AgentHookDispatcher;
  provide<K extends keyof AgentServiceMap>(service: K, impl: AgentServiceMap[K]): Disposer;
  getService<K extends keyof AgentServiceMap>(service: K): AgentServiceMap[K] | undefined;
  readonly tools: {
    register(spec: AgentToolSpec<any>): Disposer;
    registerGuard(guard: MonotonicToolGuard): Disposer;
    get(name: string): AgentToolSpec<any> | undefined;
  };
  readonly systemPrompt: {
    section(def: PromptSectionDef): Disposer;
  };
  readonly ui: {
    registerSlot<K extends keyof UiSlotMap>(slot: K, component: UiSlotMap[K]): Disposer;
  };
  on<E extends keyof AgentEventMap>(
    event: E,
    listener: (payload: AgentEventMap[E]) => void,
    options?: HookSubscribeOptions,
  ): Disposer;
  on<E extends keyof AgentWaterfallMap>(
    event: E,
    listener: WaterfallListener<E>,
    options?: HookSubscribeOptions,
  ): Disposer;
  on<E extends keyof AgentSerialMap>(
    event: E,
    listener: SerialListener<E>,
    options?: HookSubscribeOptions,
  ): Disposer;
  effect(cleanup: Disposer): void;
}

export interface PixoryPluginModule {
  readonly id: string;
  readonly apiVersion: number;
  readonly name: string;
  readonly version: string;
  readonly icon?: string;
  readonly category: 'system' | 'capability' | 'mcp' | 'ui';
  readonly inject?: Array<keyof AgentServiceMap>;
  readonly spacePolicy: PluginSpacePolicy;
  readonly settingsSchema?: z.ZodObject<any>;
  migrateConfig?: (fromVersion: number, toVersion: number, raw: Record<string, unknown>) => Record<string, unknown>;
  apply(ctx: PluginContext, config: Record<string, unknown>): void | Promise<void>;
}
