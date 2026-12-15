/**
 * Pixory Agent 聊天服务与生命周期桥接层（src/ai/agentChatBridge.ts）
 *
 * 职责边界：
 * 1. 管理按空间物理隔离的 AgentRuntimeContainer 与 ApprovalCoordinator 实例；
 * 2. 提供总开关与兜底判定（shouldUseAgentRuntime）：关闭或未激活时 100% 退回传统直聊；
 * 3. 在 aiChatService 中接管多步推演循环：工具执行、审批挂起、状态快照持久化、实时 UI 同步、
 *    中止信号（Stop / App 切后台）传播及污点标记传递；
 * 4. 在 aiGenerationManager 暂停/锁屏时清场（Personal 空间零残留销毁），重连时清理僵尸运行态。
 */
import type { SQLiteDatabase } from 'expo-sqlite';
import type { RegisteredPluginInfo } from '../agent-core/kernel/cordisKernel';
import { resolveProviderCapabilities } from '../agent-core/protocol/providerCapabilities';
import {
  DEFAULT_SESSION_PROFILES,
  type AgentApprovalDecision,
  type AgentMessage,
  type AgentRunSnapshot,
  type AgentSpace,
  type AgentToolIntentRecord,
  type AgentToolIntentStore,
  type AgentToolSpec,
  type AgentTurnRequest,
  type AssembledPromptSection,
} from '../agent-core/kernel/types';
import {
  buildOpenTurnRecoveryNote,
  buildRecentRunsLedgerContext,
} from '../agent-core/runtime/turnToolLedger';
import { ApprovalCoordinator } from '../agent-core/runtime/approvalCoordinator';
import { QuestionCoordinator } from '../agent-core/runtime/questionCoordinator';
import {
  createAgentRuntimeContainer,
  createSqlitePluginConfigLoader,
  registerRunBudget,
  unregisterRunBudget,
  type AgentRuntimeContainer,
} from '../plugins/bootstrap';
import {
  RuntimeContextProjector,
  SystemPromptAdmissionTracker,
  mapAiChatModeToContextMode,
  type LegacyAiChatMode,
  type RuntimeContextSection,
} from '../plugins/context-assembler/index';
import { getConservativeContextBudget } from './aiContextBudget';
import {
  clearAgentRunSpace,
  getAgentRunSnapshot,
  hydrateAgentRunSnapshotsBatch,
  upsertAgentRunSnapshot,
} from '../components/agent/agentRunStore';
import { invalidateAiPostReplySpace } from './aiPostReplyTaskQueue';
import { clearAgentQueueSpace } from '../components/agent/agentQueueStore';
import { runWithDatabaseSpace } from '../database';
import {
  agentRunRepository,
  createSqliteToolIntentStore,
} from '../database/repositories/agentRunRepository';
import { agentPluginConfigRepository } from '../database/repositories/agentPluginConfigRepository';
import {
  isFileTransferThread,
  isSystemAssistantThread,
} from './systemAssistant/capabilityProfile';
import { registerAgentSpaceLifecycleHandlers } from './aiStreamingRuntime';
import type { AiContextType, AiThreadRecord } from './types';

const AGENT_MASTER_CONFIG_ID = '__agent_master__';

const approvalCoordinators: Record<AgentSpace, ApprovalCoordinator> = {
  normal: new ApprovalCoordinator(),
  personal: new ApprovalCoordinator(),
};

const questionCoordinators: Record<AgentSpace, QuestionCoordinator> = {
  normal: new QuestionCoordinator(),
  personal: new QuestionCoordinator(),
};

let sharedContainer: AgentRuntimeContainer | null = null;
const inflightBootBySpace = new Map<AgentSpace, Promise<void>>();
const bootedSpaces = new Set<AgentSpace>();
const bridgeAdmissionTracker = new SystemPromptAdmissionTracker(128);
const bridgeRuntimeProjector = new RuntimeContextProjector(128);
const docSessionAdmitted = new Set<string>();
const SNAPSHOT_PERSIST_DEBOUNCE_MS = 350;

export const activeRunByMessageId = new Map<string, string>();
export const runPersistBarrierMap = new Map<string, Promise<void>>();

export async function ensureRunPersisted(runId: string): Promise<void> {
  const barrier = runPersistBarrierMap.get(runId);
  if (barrier) {
    await barrier;
  }
}

export function cancelPendingPersistForMessage(messageId: string): void {
  activeRunByMessageId.delete(messageId);
}

function formatHourGranularityIso(now = new Date()): string {
  return `${now.toISOString().slice(0, 13)}:00:00.000Z`;
}

export function getAgentRuntimeContainer(): AgentRuntimeContainer {
  if (!sharedContainer) {
    sharedContainer = createAgentRuntimeContainer({
      approvalCoordinators,
      questionCoordinators,
      configLoader: createSqlitePluginConfigLoader(),
    });
  }
  return sharedContainer;
}

export function getQuestionCoordinator(space: AgentSpace): QuestionCoordinator {
  return questionCoordinators[space];
}

export interface SteerAgentTurnResult {
  accepted: boolean;
  mode: 'next-step' | 'next-turn' | 'rejected' | 'idle';
  messageId?: string;
}

export function steerAgentTurn(
  space: AgentSpace,
  threadId: string,
  text: string,
  options?: { messageId?: string },
): SteerAgentTurnResult {
  try {
    if (!sharedContainer || !bootedSpaces.has(space)) {
      return { accepted: false, mode: 'idle' };
    }
    const driver = sharedContainer.getDriver(space, threadId);
    if (driver.status === 'running') {
      const messageId =
        options?.messageId?.trim() ||
        `steer_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const res = driver.steer({
        id: messageId,
        role: 'user',
        content: text,
      });
      return {
        accepted: res.accepted,
        mode: res.mode,
        messageId,
      };
    }
  } catch (err) {
    void err;
  }
  return { accepted: false, mode: 'idle' };
}

export function retractPendingSteer(
  space: AgentSpace,
  threadId: string,
  messageId: string,
): boolean {
  try {
    if (!sharedContainer || !bootedSpaces.has(space)) {
      return false;
    }
    return sharedContainer.getDriver(space, threadId).removePendingStepMessage(messageId);
  } catch {
    return false;
  }
}

export function pauseAgentThreadForBackground(space: AgentSpace, threadId: string): void {
  try {
    if (!sharedContainer || !bootedSpaces.has(space)) return;
    const driver = sharedContainer.getDriver(space, threadId);
    if (driver.status === 'running') {
      driver.pauseAtStepBoundary();
    }
  } catch (err) {
    void err;
  }
}

export function resumeAgentThreadFromBackground(space: AgentSpace, threadId: string): void {
  try {
    if (!sharedContainer || !bootedSpaces.has(space)) return;
    sharedContainer.getDriver(space, threadId).resumeFromPause();
  } catch (err) {
    void err;
  }
}

export async function ensureAgentSpaceBooted(space: AgentSpace): Promise<AgentRuntimeContainer> {
  const container = getAgentRuntimeContainer();
  if (bootedSpaces.has(space) && container.registry.hasKernel(space)) {
    return container;
  }
  const existingBoot = inflightBootBySpace.get(space);
  if (existingBoot) {
    await existingBoot;
    return container;
  }

  const task = (async () => {
    await container.bootSpace(space);
    try {
      const savedMaster = await runWithDatabaseSpace(space, (db) =>
        agentPluginConfigRepository.getPluginConfig(db, AGENT_MASTER_CONFIG_ID),
      );
      if (savedMaster) {
        container.setAgentEnabled(space, savedMaster.enabled);
      }
    } catch (err) {
      void err;
    }
    bootedSpaces.add(space);
  })().finally(() => {
    inflightBootBySpace.delete(space);
  });

  inflightBootBySpace.set(space, task);
  await task;
  return container;
}

export function isAgentEnabledForSpace(space: AgentSpace): boolean {
  if (!sharedContainer || !bootedSpaces.has(space)) {
    return false;
  }
  return sharedContainer.isAgentEnabled(space);
}

export async function setAgentEnabledForSpace(space: AgentSpace, enabled: boolean): Promise<void> {
  const container = await ensureAgentSpaceBooted(space);
  container.setAgentEnabled(space, enabled);
  try {
    await runWithDatabaseSpace(space, (db) =>
      agentPluginConfigRepository.savePluginConfig(db, {
        pluginId: AGENT_MASTER_CONFIG_ID,
        enabled,
        settings: {},
      }),
    );
  } catch (err) {
    void err;
  }
}

export function shouldUseAgentRuntime(space: AgentSpace, thread: Pick<AiThreadRecord, 'id'>): boolean {
  if (isFileTransferThread(thread.id) || isSystemAssistantThread(thread.id)) {
    return false;
  }
  if (!sharedContainer || !bootedSpaces.has(space)) {
    return false;
  }
  if (!sharedContainer.isAgentEnabled(space)) {
    return false;
  }
  const kernel = sharedContainer.registry.getKernel(space);
  return kernel.hasService('agent.loop');
}

export function resolveAgentApproval(
  space: AgentSpace,
  approvalId: string,
  decision: AgentApprovalDecision,
): { resolved: boolean; reason?: string } {
  return approvalCoordinators[space].resolveApproval({
    approvalId,
    decision,
    space,
  });
}

export async function undoAgentSystemStep(
  space: AgentSpace,
  undoToken: Record<string, unknown>,
): Promise<{ ok: boolean; message?: string }> {
  try {
    const container = await ensureAgentSpaceBooted(space);
    const kernel = container.getKernel(space);
    const undoTool = kernel.getToolByName('system_undo_action');
    if (!undoTool) {
      return { ok: false, message: '撤销能力未启用' };
    }
    const out = await undoTool.execute(
      { undoToken },
      {
        runId: `undo_${Date.now().toString(36)}`,
        stepIndex: 0,
        callId: `undo_${Date.now().toString(36)}`,
        space,
        threadId: 'pixory-system-assistant',
        profileId: 'system_assistant',
        signal: new AbortController().signal,
        taintLevel: 0,
      },
    );
    return {
      ok: out.ok,
      message: out.ok ? undefined : out.error?.message || out.llmContent,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : '撤销执行失败',
    };
  }
}

export async function saveAgentPluginSecret(
  space: AgentSpace,
  pluginId: string,
  field: string,
  value: string,
): Promise<void> {
  const container = await ensureAgentSpaceBooted(space);
  const secrets = container.getKernel(space).getService('agent.secrets');
  if (!secrets) {
    throw new Error('密钥安全存储外观未就绪');
  }
  if (!value.trim()) {
    await secrets.delete(space, pluginId, field);
  } else {
    await secrets.set(space, pluginId, field, value.trim());
  }
}

export async function setAgentPluginEnabled(
  space: AgentSpace,
  pluginId: string,
  enabled: boolean,
): Promise<RegisteredPluginInfo[]> {
  const container = await ensureAgentSpaceBooted(space);
  await runWithDatabaseSpace(space, (db) =>
    agentPluginConfigRepository.setPluginEnabled(db, pluginId, enabled),
  );
  await container.setPluginEnabled(space, pluginId, enabled);
  return container.listPlugins(space);
}

export async function saveAgentPluginSettings(
  space: AgentSpace,
  pluginId: string,
  settings: Record<string, unknown>,
): Promise<RegisteredPluginInfo[]> {
  const container = await ensureAgentSpaceBooted(space);
  await runWithDatabaseSpace(space, async (db) => {
    await agentPluginConfigRepository.savePluginConfig(db, {
      pluginId,
      settings,
      enabled: true,
    });
    if (pluginId === 'mcp-bridge' && space === 'normal' && Array.isArray(settings.servers)) {
      const existingServers = await agentPluginConfigRepository.listMcpServers(db);
      const nextServers = settings.servers.filter(
        (item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object',
      );
      const nextIds = new Set(
        nextServers
          .map((srv) => (typeof srv.id === 'string' ? srv.id.trim() : ''))
          .filter(Boolean),
      );
      for (const prev of existingServers) {
        if (!nextIds.has(prev.id)) {
          await agentPluginConfigRepository.deleteMcpServer(db, prev.id);
        }
      }
      for (const srv of nextServers) {
        const id = typeof srv.id === 'string' ? srv.id.trim() : '';
        const name = typeof srv.name === 'string' ? srv.name.trim() : '';
        const url = typeof srv.url === 'string' ? srv.url.trim() : '';
        if (!id || !name || !url) continue;
        await agentPluginConfigRepository.upsertMcpServer(db, {
          id,
          name,
          url,
          lan: Boolean(srv.allowLan),
          toolsDigest: typeof srv.pinnedToolsDigest === 'string' ? srv.pinnedToolsDigest : null,
          enabledTools: Array.isArray(srv.enabledTools)
            ? srv.enabledTools.filter((t): t is string => typeof t === 'string')
            : [],
        });
      }
    }
  });
  await container.reloadPluginConfig(space, pluginId, settings);
  return container.listPlugins(space);
}

export interface AgentChatTurnInput {
  space: AgentSpace;
  thread: Pick<AiThreadRecord, 'id' | 'thinkingDisabled'> & {
    contextType?: AiContextType;
    roleCardId?: string | null;
    boundIpId?: number | null;
    boundKnowledgeBaseId?: string | null;
  };
  assistantMessageId: string;
  versionIndex?: number;
  generationId: string;
  apiKey: string;
  baseUrl: string;
  modelId: string;
  modelContextWindowTokens?: number | null;
  providerProtocol?: 'openai' | 'claude' | 'gemini';
  systemPrompt: string;
  userPrompt: string;
  oriQuestion?: string;
  history: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  historyMessageIds?: string[];
  branchRouteHash?: string;
  userWebSearchAuthorized?: boolean;
  attachments?: AgentTurnRequest['attachments'];
  providerCachePolicy?: AgentTurnRequest['providerCachePolicy'];
  nativeTools?: AgentTurnRequest['nativeTools'];
  signal: AbortSignal;
  resumeFromRun?: AgentRunSnapshot;
  onToolCallActivity?: () => void;
  onAnswerDelta?: (text: string) => void;
  onAnswerResetForTools?: (
    intermediateText?: string,
    stepIndex?: number,
    options?: { preserveVisiblePrefix?: boolean },
  ) => void;
  onThinkingDelta?: (text: string) => void;
  onThinkingSignature?: (signature: string) => void;
}

export interface AgentChatTurnOutcome {
  finalAnswerText: string;
  finalThinkingText: string;
  finalThinkingSignature?: string;
  snapshot: AgentRunSnapshot;
  taintLevel: 0 | 1;
}

function createSpaceScopedToolIntentStore(space: AgentSpace): AgentToolIntentStore {
  return {
    writeIntent: (record) =>
      runWithDatabaseSpace(space, (db) => createSqliteToolIntentStore(db).writeIntent(record)),
    markDone: (runId, callId, resultDigest) =>
      runWithDatabaseSpace(space, (db) =>
        createSqliteToolIntentStore(db).markDone(runId, callId, resultDigest),
      ),
    listPendingIntents: (runId) =>
      runWithDatabaseSpace(space, (db) => createSqliteToolIntentStore(db).listPendingIntents(runId)),
    markUnknown: (runId, callId) =>
      runWithDatabaseSpace(space, (db) => createSqliteToolIntentStore(db).markUnknown(runId, callId)),
  };
}

function sanitizeAgentTurnMessages(msgs: AgentMessage[]): AgentMessage[] {
  const result: AgentMessage[] = [];
  for (const m of msgs) {
    const text = typeof m.content === 'string' ? m.content.trim() : '';
    if (!text && (!Array.isArray(m.content) || m.content.length === 0) && !m.toolCalls?.length) {
      continue;
    }
    const prev = result[result.length - 1];
    if (
      prev &&
      prev.role === m.role &&
      typeof prev.content === 'string' &&
      typeof m.content === 'string' &&
      !prev.toolCalls?.length &&
      !m.toolCalls?.length
    ) {
      prev.content = `${prev.content}\n\n${m.content}`;
      if (m.isInternalReminder) prev.isInternalReminder = true;
    } else {
      result.push({ ...m });
    }
  }
  return result;
}

export async function runAgentTurnWithContainer(
  container: AgentRuntimeContainer,
  input: AgentChatTurnInput,
  options?: { db?: SQLiteDatabase },
): Promise<AgentChatTurnOutcome> {
  const kernel = container.getKernel(input.space);
  const loop = kernel.getService('agent.loop');
  if (!loop) {
    throw new Error('Agent 推演循环服务未注册');
  }

  const profile = isSystemAssistantThread(input.thread.id)
    ? DEFAULT_SESSION_PROFILES.system_assistant
    : DEFAULT_SESSION_PROFILES.long_chat;

  const legacyMode: LegacyAiChatMode =
    input.thread.contextType === 'knowledge_base' ? 'knowledge' : 'companion';
  const contextMode = mapAiChatModeToContextMode(legacyMode, {
    isSystemAssistant: profile.id === 'system_assistant',
    hasRoleCard: Boolean(input.thread.roleCardId),
  });
  const runId = `arun_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

  const budgetTokens = getConservativeContextBudget(input.modelContextWindowTokens);
  registerRunBudget(runId, { budgetTokens, contextMode });

  const intentStore = options?.db
    ? createSqliteToolIntentStore(options.db)
    : createSpaceScopedToolIntentStore(input.space);

  const providerCaps = resolveProviderCapabilities({
    baseUrl: input.baseUrl,
    modelId: input.modelId,
    ...(input.providerProtocol
      ? { apiStyle: input.providerProtocol === 'claude' ? 'claude' : input.providerProtocol === 'gemini' ? 'gemini' : 'openai' }
      : {}),
  });
  const hasBuiltinModelSearch =
    providerCaps.nativeSearchStrategy === 'openai_responses' ||
    providerCaps.nativeSearchStrategy === 'anthropic_web_search' ||
    providerCaps.nativeSearchStrategy === 'gemini_google_search' ||
    providerCaps.nativeSearchStrategy === 'qwen_enable_search' ||
    providerCaps.nativeSearchStrategy === 'kimi_builtin_search' ||
    providerCaps.nativeSearchStrategy === 'glm_web_search' ||
    providerCaps.nativeSearchStrategy === 'openrouter_web_plugin';
  const webSearchEnabled = Boolean(input.nativeTools?.webSearch);
  const memorySvc = kernel.getService('agent.memory');

  const fetchDbContext = async (activeDb: SQLiteDatabase) => {
    const listRuns = typeof agentRunRepository.listRunsForTurnLedger === 'function'
      ? agentRunRepository.listRunsForTurnLedger.bind(agentRunRepository)
      : agentRunRepository.listRunsByThread.bind(agentRunRepository);
    const rawRuns = await listRuns(activeDb, input.thread.id, 8);
    const activeBranchMessageIds =
      input.historyMessageIds && input.historyMessageIds.length > 0
        ? new Set(input.historyMessageIds)
        : null;
    const filteredRuns = rawRuns.filter(
      (r) =>
        r.messageId !== input.assistantMessageId &&
        (!activeBranchMessageIds || activeBranchMessageIds.has(r.messageId)),
    );
    const firstRun = filteredRuns.length > 0 ? filteredRuns[0] : null;
    // Sequential SQLite queries on the same activeDb connection (expo-sqlite prepared-statement safety).
    const pendingIntents = firstRun
      ? await createSqliteToolIntentStore(activeDb)
          .listPendingIntents(firstRun.id)
          .catch(() => [] as AgentToolIntentRecord[])
      : ([] as AgentToolIntentRecord[]);
    const rawGrants = await agentPluginConfigRepository.listActiveGrants(activeDb).catch(() => []);
    return { recentRuns: filteredRuns, pendingIntents, grants: rawGrants };
  };

  const dbPrepPromise = (options?.db
    ? fetchDbContext(options.db)
    : runWithDatabaseSpace(input.space, fetchDbContext)
  ).catch(() => ({
    recentRuns: [] as AgentRunSnapshot[],
    pendingIntents: [] as AgentToolIntentRecord[],
    grants: [] as Awaited<ReturnType<typeof agentPluginConfigRepository.listActiveGrants>>,
  }));

  const secretCheckPromise = (async () => {
    if (!webSearchEnabled || !hasBuiltinModelSearch) return false;
    const secretSvc = kernel.getService('agent.secrets');
    if (!secretSvc) return false;
    const checkPresent = (field: string) =>
      secretSvc.has
        ? secretSvc.has(input.space, 'web-search', field).catch(() => false)
        : secretSvc.get(input.space, 'web-search', field).then(Boolean).catch(() => false);
    const checks = await Promise.all([
      checkPresent('tavily_api_key'),
      checkPresent('bocha_api_key'),
      checkPresent('exa_api_key'),
    ]);
    return checks.some(Boolean);
  })();

  const memoryIndexPromise = (async () => {
    if (!memorySvc?.renderIndex) return '';
    try {
      return await memorySvc.renderIndex({
        space: input.space,
        threadId: input.thread.id,
        profileId: profile.id,
        contextMode,
        userQuery: input.userPrompt,
        roleCardId: input.thread.roleCardId,
        extra: {
          boundIpId: input.thread.boundIpId,
          boundKnowledgeBaseId: input.thread.boundKnowledgeBaseId,
        },
      });
    } catch {
      return '';
    }
  })();

  const [{ recentRuns, pendingIntents, grants }, hasExternalSearchKey, memoryIndex] =
    await Promise.all([dbPrepPromise, secretCheckPromise, memoryIndexPromise]);

  const sessionKey = `${input.space}:${input.thread.id}`;
  const branchAdmissionKey = input.branchRouteHash
    ? `${sessionKey}:${input.branchRouteHash}`
    : sessionKey;
  const hasDocEvidence =
    Boolean(
      input.thread.boundKnowledgeBaseId ||
        input.thread.boundIpId ||
        (input.attachments && input.attachments.length > 0),
    ) ||
    recentRuns.some((r) =>
      r.steps.some((s) => typeof s.toolName === 'string' && s.toolName.startsWith('doc_') && s.status === 'completed'),
    ) ||
    Boolean(
      input.resumeFromRun?.steps?.some(
        (s) => typeof s.toolName === 'string' && s.toolName.startsWith('doc_'),
      ),
    );
  if (hasDocEvidence) {
    docSessionAdmitted.add(sessionKey);
  }
  const hasDocToolsAdmitted = docSessionAdmitted.has(sessionKey);
  const preferNativeSearchOverClientPlugin = hasBuiltinModelSearch && !hasExternalSearchKey;
  const tools = kernel.getTools(profile.allowedPluginIds).filter((tool: AgentToolSpec) => {
    if (
      profile.id !== 'system_assistant' &&
      (tool.pluginId === 'system-assistant' || tool.name.startsWith('system_'))
    ) {
      return false;
    }
    if (!webSearchEnabled && (tool.name === 'web_search' || tool.name === 'web_fetch')) {
      return false;
    }
    if (preferNativeSearchOverClientPlugin && tool.name === 'web_search') {
      return false;
    }
    if (
      !hasDocToolsAdmitted &&
      tool.name !== 'doc_create' &&
      (tool.pluginId === 'document-ops' || tool.name.startsWith('doc_'))
    ) {
      return false;
    }
    return true;
  });

  const promptSections: AssembledPromptSection[] = [
    {
      name: 'system_core',
      order: 10,
      cacheTier: 'static',
      text: input.systemPrompt,
    },
  ];
  if (memoryIndex.trim().length > 0) {
    promptSections.push({
      name: 'memory_l1_index',
      order: 20,
      cacheTier: 'epoch',
      text: memoryIndex.trim(),
    });
  }

  const toolLedgerText = buildRecentRunsLedgerContext(recentRuns, { maxRuns: 3 });
  if (toolLedgerText.trim().length > 0) {
    promptSections.push({
      name: 'recent_turn_tool_ledger',
      order: 30,
      cacheTier: 'epoch',
      text: toolLedgerText.trim(),
    });
  }

  // 检查上一轮未决工具意图与物理中断恢复状态
  const lastRun = recentRuns.length > 0 ? recentRuns[0] : null;
  const recoveryNote = buildOpenTurnRecoveryNote(pendingIntents, lastRun);

  const admitted = bridgeAdmissionTracker.admit({
    sessionKey: branchAdmissionKey,
    sections: promptSections,
  });

  const runtimeSections: RuntimeContextSection[] = [
    {
      id: 'runtime_env',
      title: '运行时环境',
      data: {
        time: formatHourGranularityIso(),
        space: input.space,
        contextMode,
        threadId: input.thread.id,
      },
    },
  ];
  if (input.attachments && input.attachments.length > 0) {
    runtimeSections.push({
      id: 'current_attachments',
      title: '当前活动附件',
      data: input.attachments.map((a) => ({
        name: a.name,
        mimeType: a.mimeType,
        sizeChars: a.base64Data.length,
      })),
    });
  }

  const reminderMessage = bridgeRuntimeProjector.project({
    sessionKey: branchAdmissionKey,
    sections: runtimeSections,
  });

  const messages: AgentMessage[] = input.history.map((m, idx) => ({
    id: `hist_${idx}_${runId}`,
    role: m.role,
    content: m.content,
  }));
  if (admitted.deltaMessages.length > 0) {
    messages.push(...admitted.deltaMessages);
  }
  if (reminderMessage) {
    messages.push(reminderMessage);
  }
  if (recoveryNote) {
    messages.push({
      id: `rec_${runId}`,
      role: 'user',
      content: recoveryNote,
      isInternalReminder: true,
      timestamp: Date.now(),
    });
  }
  messages.push({
    id: `usr_${runId}`,
    role: 'user',
    content: input.userPrompt,
  });

  const sanitizedMessages = sanitizeAgentTurnMessages(messages);

  activeRunByMessageId.set(input.assistantMessageId, runId);

  const initialSnapshot: AgentRunSnapshot = {
    id: runId,
    schemaVersion: 1,
    space: input.space,
    threadId: input.thread.id,
    messageId: input.assistantMessageId,
    versionIndex: input.versionIndex ?? 1,
    ...(input.generationId ? { generationId: input.generationId } : {}),
    profileId: profile.id,
    contextMode,
    status: 'running',
    taintLevel: 0,
    steps: [],
    citations: [],
    artifacts: [],
    usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, stepsCount: 0 },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  upsertAgentRunSnapshot(initialSnapshot);

  let createdInDb = false;
  let pendingSnapshotToWrite: AgentRunSnapshot | null = null;
  let persistTimer: ReturnType<typeof setTimeout> | null = null;
  // 严格串行化 createRun 与后续 updateRunSnapshot：先 createRun 再更新，避免并行竞态覆盖或丢卡
  let persistChain: Promise<void> = (async () => {
    try {
      const writeWork = async (activeDb: SQLiteDatabase) => {
        await agentRunRepository.createRun(activeDb, initialSnapshot);
        createdInDb = true;
      };
      if (options?.db) {
        await writeWork(options.db);
      } else {
        await runWithDatabaseSpace(input.space, writeWork);
      }
    } catch (err) {
      void err;
    }
  })();
  runPersistBarrierMap.set(runId, persistChain);
  let persistQueuedInFlight = false;

  const triggerSingleFlightFlush = () => {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    if (persistQueuedInFlight) {
      return;
    }
    persistQueuedInFlight = true;
    persistChain = persistChain.then(async () => {
      try {
        while (pendingSnapshotToWrite) {
          const snapshotToPersist = pendingSnapshotToWrite;
          pendingSnapshotToWrite = null;
          if (activeRunByMessageId.get(snapshotToPersist.messageId) !== runId) {
            continue;
          }
          try {
            const writeWork = async (activeDb: SQLiteDatabase) => {
              if (!createdInDb) {
                createdInDb = true;
                await agentRunRepository.createRun(activeDb, snapshotToPersist);
              } else {
                await agentRunRepository.updateRunSnapshot(activeDb, snapshotToPersist);
              }
            };
            if (options?.db) {
              await writeWork(options.db);
            } else {
              await runWithDatabaseSpace(input.space, writeWork);
            }
          } catch (err) {
            void err;
          }
        }
      } finally {
        persistQueuedInFlight = false;
        if (pendingSnapshotToWrite && activeRunByMessageId.get(pendingSnapshotToWrite.messageId) === runId) {
          triggerSingleFlightFlush();
        }
      }
    });
  };

  const enqueueSnapshotPersist = (snapshot: AgentRunSnapshot) => {
    if (activeRunByMessageId.get(snapshot.messageId) !== runId) {
      return;
    }
    upsertAgentRunSnapshot(snapshot);
    pendingSnapshotToWrite = snapshot;
    const isMilestone =
      snapshot.status === 'completed' ||
      snapshot.status === 'aborted' ||
      snapshot.status === 'failed' ||
      snapshot.status === 'waiting_approval' ||
      Boolean(snapshot.pendingQuestion);
    const hasJustCompletedStep =
      snapshot.steps.length > 0 &&
      snapshot.steps[snapshot.steps.length - 1]?.status === 'completed';
    if (isMilestone || hasJustCompletedStep) {
      triggerSingleFlightFlush();
      return;
    }
    if (!persistTimer && !persistQueuedInFlight) {
      persistTimer = setTimeout(() => {
        persistTimer = null;
        triggerSingleFlightFlush();
      }, SNAPSHOT_PERSIST_DEBOUNCE_MS);
    }
  };

  const flushPersist = async () => {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    if (pendingSnapshotToWrite) {
      triggerSingleFlightFlush();
    }
    await persistChain;
    if (pendingSnapshotToWrite) {
      triggerSingleFlightFlush();
      await persistChain;
    }
  };

  const thinkingEnabled = !input.thread.thinkingDisabled;
  const preferredMaxOutputTokens =
    thinkingEnabled || input.providerProtocol === 'claude' || input.providerProtocol === 'gemini'
      ? 16384
      : 8192;
  const maxOutputTokens =
    typeof input.modelContextWindowTokens === 'number' && input.modelContextWindowTokens > 0
      ? Math.max(4096, Math.min(preferredMaxOutputTokens, Math.floor(input.modelContextWindowTokens * 0.5)))
      : preferredMaxOutputTokens;

  const driver = container.getDriver(input.space, input.thread.id);
  const onExternalAbort = () => {
    driver.cancel({ kind: 'user' });
  };
  input.signal.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const result = await new Promise<Awaited<ReturnType<typeof loop.run>>>((resolve, reject) => {
      driver.followup({
        buildRunInput: ({ signal, claimNextStepMessages }) => ({
          runId,
          space: input.space,
          threadId: input.thread.id,
          claimNextStepMessages,
          messageId: input.assistantMessageId,
          generationId: input.generationId,
          versionIndex: input.versionIndex ?? 1,
          profile,
          contextMode,
          apiKey: input.apiKey,
          baseUrl: input.baseUrl,
          modelId: input.modelId,
          providerProtocol: input.providerProtocol,
          systemPrompt: admitted.systemPrompt,
          messages: sanitizedMessages,
          tools,
          providerCachePolicy: input.providerCachePolicy,
          nativeTools: input.nativeTools,
          attachments: input.attachments,
          thinkingDisabled: input.thread.thinkingDisabled,
          maxOutputTokens,
          userWebSearchAuthorized: input.userWebSearchAuthorized ?? webSearchEnabled,
          oriQuestion: input.oriQuestion,
          grants: grants.map((g) => ({
            pluginId: g.pluginId,
            toolId: g.toolId,
            space: input.space,
            scope: g.scope,
            expiresAt: g.expiresAt ? Date.parse(g.expiresAt) : undefined,
            createdAt: Date.parse(g.createdAt) || Date.now(),
          })),
          hooks: kernel,
          net: kernel.getService('agent.net'),
          secrets: kernel.getService('agent.secrets'),
          intentStore,
          ensureRunPersisted,
          resumeFromRun: input.resumeFromRun,
          onSnapshot: enqueueSnapshotPersist,
          onToolCallActivity: input.onToolCallActivity,
          onAnswerDelta: input.onAnswerDelta,
          onAnswerResetForTools: input.onAnswerResetForTools,
          onThinkingDelta: input.onThinkingDelta,
          onThinkingSignature: input.onThinkingSignature,
          onToolGrant: (grant) => {
            const grantWork = (db: SQLiteDatabase) =>
              agentPluginConfigRepository.grantTool(db, {
                pluginId: grant.pluginId,
                toolId: grant.toolId,
                scope: grant.scope,
                expiresAt: grant.expiresAt ? new Date(grant.expiresAt).toISOString() : null,
              });
            const promise = options?.db
              ? grantWork(options.db)
              : runWithDatabaseSpace(input.space, grantWork);
            void promise.catch((err) => {
              void err;
            });
          },
          isActive: () => !input.signal.aborted && !signal.aborted,
        }),
        onResult: (res) => resolve(res),
        onError: (err) => reject(err),
      });
    });

    await flushPersist();
    return {
      finalAnswerText: result.finalAnswerText,
      finalThinkingText: result.finalThinkingText,
      finalThinkingSignature: result.finalThinkingSignature,
      snapshot: result.snapshot,
      taintLevel: result.snapshot.taintLevel,
    };
  } finally {
    unregisterRunBudget(runId);
    input.signal.removeEventListener('abort', onExternalAbort);
    // 必须先等待最终状态（含 artifacts/steps）落盘完毕，再注销 activeRunByMessageId，
    // 否则 triggerSingleFlightFlush 会误判 runId 失效而直接跳过最终快照写入导致退出重进丢卡
    await flushPersist();
    runPersistBarrierMap.delete(runId);
    if (activeRunByMessageId.get(input.assistantMessageId) === runId) {
      activeRunByMessageId.delete(input.assistantMessageId);
    }
  }
}

export async function runAgentChatTurn(input: AgentChatTurnInput): Promise<AgentChatTurnOutcome> {
  const container = await ensureAgentSpaceBooted(input.space);
  return runAgentTurnWithContainer(container, input);
}

/**
 * 为已持久化消息列表从 SQLite 异步回填历史 Agent 运行态（步骤树/来源引用/撤销回执），
 * 仅查询当前内存缓存缺失的消息 ID，且绝不覆盖仍在活跃运行的快照。
 */
export type HydrateAgentRunTarget = string | { id: string; versionIndex?: number | null };

export async function hydrateAgentRunsForMessages(
  space: AgentSpace,
  targets: HydrateAgentRunTarget[],
): Promise<number> {
  const missingIds = Array.from(
    new Set(
      targets
        .map((item) => {
          if (typeof item === 'string') {
            const id = item.trim();
            return id && getAgentRunSnapshot(space, id) === null ? id : '';
          }
          const id = typeof item.id === 'string' ? item.id.trim() : '';
          if (!id) return '';
          return getAgentRunSnapshot(space, id, item.versionIndex) === null ? id : '';
        })
        .filter(Boolean),
    ),
  );
  if (missingIds.length === 0) {
    return 0;
  }
  try {
    const snapshots = await runWithDatabaseSpace(space, (db) =>
      agentRunRepository.listRunsByMessageIds(db, space, missingIds),
    );
    return hydrateAgentRunSnapshotsBatch(snapshots);
  } catch (err) {
    void err;
    return 0;
  }
}

export async function suspendAgentSpace(space: AgentSpace): Promise<void> {
  approvalCoordinators[space].cancelAllForSpace(space);
  questionCoordinators[space].cancelAllForSpace(space);
  invalidateAiPostReplySpace(space);
  clearAgentRunSpace(space);
  clearAgentQueueSpace(space);
  try {
    if (sharedContainer && sharedContainer.registry.hasKernel(space)) {
      sharedContainer.registry.getKernel(space).getService('agent.secrets')?.clearPresenceCache?.(space);
    }
  } catch {
    // ignore cleanup errors on already-disposed kernel
  }
  if (space === 'personal') {
    for (const key of Array.from(docSessionAdmitted)) {
      if (key.startsWith('personal:')) {
        docSessionAdmitted.delete(key);
      }
    }
    bridgeAdmissionTracker.clear();
    bridgeRuntimeProjector.clear();
    bootedSpaces.delete('personal');
    inflightBootBySpace.delete('personal');
    if (sharedContainer) {
      await Promise.race([
        sharedContainer.suspendPersonalSpace(),
        new Promise<void>((resolve) => setTimeout(resolve, 2000)),
      ]);
    }
  } else if (sharedContainer && bootedSpaces.has('normal')) {
    sharedContainer.getDriver('normal').cancel({ kind: 'parent' });
  }
}

export async function reconcileZombieAgentRunsInDb(
  db: SQLiteDatabase,
  space: AgentSpace,
): Promise<number> {
  const now = new Date().toISOString();
  const staleRows = await db.getAllAsync<{ id: string }>(
    `SELECT id FROM ai_agent_runs
     WHERE space = ? AND status IN ('running', 'waiting_approval')`,
    space,
  );
  if (staleRows.length === 0) return 0;

  let cleaned = 0;
  for (const row of staleRows) {
    const snap = await agentRunRepository.getRunById(db, row.id);
    if (!snap) continue;
    await agentRunRepository.markPendingIntentsUnknown(db, row.id);
    const updated = await agentRunRepository.updateRunSnapshot(
      db,
      {
        ...snap,
        status: 'aborted',
        abortedReason: 'interrupted_restart',
        interrupted: true,
        pendingApproval: null,
        updatedAt: now,
        completedAt: now,
      },
      ['running', 'waiting_approval'],
    );
    if (updated) cleaned += 1;
  }
  return cleaned;
}

export async function reconcileZombieAgentRuns(space: AgentSpace): Promise<number> {
  try {
    return await runWithDatabaseSpace(space, (db) =>
      reconcileZombieAgentRunsInDb(db, space),
    );
  } catch (err) {
    void err;
    return 0;
  }
}

registerAgentSpaceLifecycleHandlers({
  suspendSpace: suspendAgentSpace,
  reconcileSpace: async (space) => {
    await reconcileZombieAgentRuns(space);
  },
});
