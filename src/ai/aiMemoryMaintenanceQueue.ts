import { aiThreadRepository, runWithDatabaseSpace, type PixorySpace } from '../database';
import { agentRunRepository } from '../database/repositories/agentRunRepository';
import type { AiBranchScope, AiMessageRecord } from '../database/repositories/aiThreadRepository';
import { captureDeepMemoryForExchange } from './aiMemoryCaptureService';
import { reviewContinuityImportSession } from './aiContinuityImportReviewService';
import { drainCurrentTurnMemory, runLocalFastExtraction } from './memory/localFastExtractor';
import { runMemoryLifecycleMaintenance } from './memory/memoryCalibrationService';
import { drainMemoryIndexOutbox } from './memory/memoryIndexOutboxService';
import { recordRelationalSignals } from './memory/memoryRelationalStateService';
import {
  hasStrongProfileSignal,
  maybeInitializeUserProfile,
  maybeUpdateUserProfile,
  type ProfileUpdateReason,
} from './aiMemoryProfileService';
import { compressOldestThreadRounds, maybeMergeSummarySegments, type MemoryMaintenanceStepResult } from './aiMemorySummaryService';
import type { AiThreadRecord } from './types';

export type MemoryMaintenanceReason = 'reply_completed' | 'leave_chat' | 'app_background' | 'manual';

export interface ScheduleMemoryMaintenanceInput {
  space: PixorySpace;
  threadId: string;
  reason: MemoryMaintenanceReason;
  branchScopes?: AiBranchScope[];
  thread?: AiThreadRecord;
  userMessage?: Pick<AiMessageRecord, 'id' | 'content'>;
  assistantMessageId?: string;
  currentTurnExtractionDone?: boolean;
  allowRemoteModelForPersonal?: boolean;
  signal?: AbortSignal;
}

interface ActiveMaintenanceTask {
  controller: AbortController;
  currentInput: ScheduleMemoryMaintenanceInput;
  done: (error?: unknown) => void;
  pendingReason: MemoryMaintenanceReason | null;
  pendingInput: ScheduleMemoryMaintenanceInput | null;
  promise: Promise<void>;
  reason: MemoryMaintenanceReason;
}

interface MaintenancePassAccumulator {
  error: string | null;
  modelId: string | null;
  providerId: string | null;
  remoteFailedUsedFallback: boolean;
  usedFallback: boolean;
  usedRemote: boolean;
}

type ImportAwareMaintenanceContext = {
  reversibleImportSessionId?: string | null;
  allowIrreversibleImportEffects: boolean;
  signal?: AbortSignal;
};

const activeMaintenanceTasks = new Map<string, ActiveMaintenanceTask>();
const queuedMaintenanceTasks: ActiveMaintenanceTask[] = [];
const suspendedMemorySpaces = new Set<PixorySpace>();
let globalMaintenanceRunnerActive = false;

function assertMemoryMaintenanceActive(input: Pick<ScheduleMemoryMaintenanceInput, 'signal' | 'space'>): void {
  if (suspendedMemorySpaces.has(input.space) || input.signal?.aborted) {
    throw new Error('Memory maintenance space is suspended.');
  }
}

export function resumeMemoryMaintenanceSpace(space: PixorySpace): void {
  suspendedMemorySpaces.delete(space);
}

function maintenanceTaskKey(space: PixorySpace, threadId: string): string {
  return `${space}:${threadId}`;
}

function reasonPriority(reason: MemoryMaintenanceReason): number {
  if (reason === 'app_background' || reason === 'leave_chat') {
    return 3;
  }
  if (reason === 'reply_completed') {
    return 2;
  }
  return 1;
}

function chooseStrongerReason(left: MemoryMaintenanceReason | null, right: MemoryMaintenanceReason): MemoryMaintenanceReason {
  if (!left || reasonPriority(right) > reasonPriority(left)) {
    return right;
  }
  return left;
}

function profileReasonForMaintenance(reason: MemoryMaintenanceReason): ProfileUpdateReason {
  if (reason === 'reply_completed' || reason === 'manual') {
    return 'message_interval';
  }
  return reason;
}

function consumeStep(accumulator: MaintenancePassAccumulator, result: MemoryMaintenanceStepResult): void {
  accumulator.usedRemote = accumulator.usedRemote || result.usedRemote;
  accumulator.usedFallback = accumulator.usedFallback || result.usedFallback;
  accumulator.remoteFailedUsedFallback = accumulator.remoteFailedUsedFallback || Boolean(result.error && result.usedFallback);
  accumulator.error = accumulator.error ?? result.error;
  accumulator.providerId = accumulator.providerId ?? result.providerId;
  accumulator.modelId = accumulator.modelId ?? result.modelId;
}

async function recordMaintenanceResult(space: PixorySpace, threadId: string, accumulator: MaintenancePassAccumulator): Promise<void> {
  await runWithDatabaseSpace(space, (db) =>
    aiThreadRepository.updateThreadMemoryJob(db, {
      lastMaintenanceCompletedAt: new Date().toISOString(),
      lastMaintenanceError: accumulator.error,
      lastMaintenanceModelId: accumulator.modelId,
      lastMaintenanceModelProviderId: accumulator.providerId,
      lastMaintenanceUsedFallback: accumulator.remoteFailedUsedFallback ? 1 : 0,
      threadId,
    })
  );
}

async function recordMaintenanceFailure(space: PixorySpace, threadId: string, error: unknown): Promise<void> {
  const message = error instanceof Error ? error.message : 'memory_maintenance_failed';
  await runWithDatabaseSpace(space, (db) =>
    aiThreadRepository.updateThreadMemoryJob(db, {
      lastMaintenanceCompletedAt: new Date().toISOString(),
      lastMaintenanceError: message,
      threadId,
    })
  ).catch(() => undefined);
}

async function loadLastUserMessage(space: PixorySpace, threadId: string, branchScopes?: AiBranchScope[]): Promise<AiMessageRecord | null> {
  return runWithDatabaseSpace(space, async (db) => {
    const messages = await aiThreadRepository.listRecentCompletedNonSystemMessages(db, threadId, 12, branchScopes);
    return [...messages].reverse().find((message) => message.role === 'user' && message.status === 'completed') ?? null;
  });
}

export async function runLocalCurrentTurnExtraction(input: ScheduleMemoryMaintenanceInput): Promise<void> {
  assertMemoryMaintenanceActive(input);
  const branchScopes = input.branchScopes ?? [];
  const [reviewGateState, rollbackState] = await runWithDatabaseSpace(input.space, async (db) => {
    const gate = await aiThreadRepository.loadContinuityImportReviewGateState(
      db,
      input.threadId,
      branchScopes
    );
    const importSessionId = await aiThreadRepository.resolveContinuityImportSessionIdForBranchScopes(
      db,
      input.threadId,
      branchScopes
    );
    const session = importSessionId
      ? await aiThreadRepository.findContinuityImportSessionById(db, importSessionId)
      : null;
    return [gate, session?.rollbackState ?? null] as const;
  });
  assertMemoryMaintenanceActive(input);
  if (
    reviewGateState === 'pending_review'
    || reviewGateState === 'failed'
    || rollbackState === 'available'
  ) {
    return;
  }
  if (!input.thread || !input.userMessage) {
    await drainCurrentTurnMemory({ maxDurationMs: 20, space: input.space, threadId: input.threadId });
    return;
  }
  await runLocalFastExtraction({
    branchScopes,
    branchRootMessageId: input.branchScopes?.[0]?.branchRootMessageId ?? null,
    branchVersionIndex: input.branchScopes?.[0]?.branchVersionIndex ?? null,
    messageContent: input.userMessage.content,
    messageId: input.userMessage.id,
    reasoningText: null,
    space: input.space,
    threadId: input.threadId,
  });
}

export async function runUnifiedMemoryMaintenancePass(input: ScheduleMemoryMaintenanceInput): Promise<void> {
  assertMemoryMaintenanceActive(input);
  const branchScopes = input.branchScopes ?? [];
  const accumulator: MaintenancePassAccumulator = {
    error: null,
    modelId: null,
    providerId: null,
    remoteFailedUsedFallback: false,
    usedFallback: false,
    usedRemote: false,
  };
  const baseAllowRemoteModel = input.space !== 'personal' || input.allowRemoteModelForPersonal === true;
  let allowRemoteModel = baseAllowRemoteModel;
  let reversibleImportSessionId: string | null = null;
  let rollbackState: 'available' | 'locked' | 'rolled_back' | null = null;
  const runStep = async (step: Promise<MemoryMaintenanceStepResult>) => {
    const result = await step;
    assertMemoryMaintenanceActive(input);
    consumeStep(accumulator, result);
    if (result.usedRemote) {
      allowRemoteModel = false;
    }
  };

  let reviewGateState = await runWithDatabaseSpace(input.space, (db) =>
    aiThreadRepository.loadContinuityImportReviewGateState(db, input.threadId, branchScopes)
  );
  assertMemoryMaintenanceActive(input);
  const pendingImportSessionId = await runWithDatabaseSpace(input.space, (db) =>
    aiThreadRepository.resolveContinuityImportSessionIdForBranchScopes(db, input.threadId, branchScopes)
  );
  if (reviewGateState === 'pending_review' && pendingImportSessionId) {
    await reviewContinuityImportSession({
      importSessionId: pendingImportSessionId,
      signal: input.signal,
      space: input.space,
    });
    assertMemoryMaintenanceActive(input);
    reviewGateState = await runWithDatabaseSpace(input.space, (db) =>
      aiThreadRepository.loadContinuityImportReviewGateState(db, input.threadId, branchScopes)
    );
  }
  rollbackState = await runWithDatabaseSpace(input.space, async (db) => {
    const importSessionId = pendingImportSessionId
      ?? await aiThreadRepository.resolveContinuityImportSessionIdForBranchScopes(db, input.threadId, branchScopes);
    if (!importSessionId) {
      return null;
    }
    const session = await aiThreadRepository.findContinuityImportSessionById(db, importSessionId);
    return session?.rollbackState ?? null;
  });
  assertMemoryMaintenanceActive(input);
  const importAwareContext: ImportAwareMaintenanceContext = {
    allowIrreversibleImportEffects: true,
    reversibleImportSessionId,
    signal: input.signal,
  };
  if ((reviewGateState === 'pending_review' || reviewGateState === 'failed') || rollbackState === 'available') {
    importAwareContext.allowIrreversibleImportEffects = false;
    reversibleImportSessionId = await runWithDatabaseSpace(input.space, (db) =>
      aiThreadRepository.resolveContinuityImportSessionIdForBranchScopes(db, input.threadId, branchScopes)
    );
    importAwareContext.reversibleImportSessionId = reversibleImportSessionId;
  }
  if (importAwareContext.allowIrreversibleImportEffects === false && !importAwareContext.reversibleImportSessionId) {
    await recordMaintenanceResult(input.space, input.threadId, accumulator);
    return;
  }

  if (input.currentTurnExtractionDone) {
    await drainCurrentTurnMemory({ maxDurationMs: 20, space: input.space, threadId: input.threadId });
  } else {
    await runLocalCurrentTurnExtraction(input);
  }
  assertMemoryMaintenanceActive(input);
  if (input.userMessage) {
    await recordRelationalSignals({
      messageContent: input.userMessage.content,
      messageId: input.userMessage.id,
      space: input.space,
      threadId: input.threadId,
    }).catch(() => undefined);
  }
  await runMemoryLifecycleMaintenance(input.space).catch(() => undefined);
  await drainMemoryIndexOutbox({ space: input.space }).catch(() => undefined);
  assertMemoryMaintenanceActive(input);

  await runStep(compressOldestThreadRounds(input.space, input.threadId, { allowRemoteModel, branchScopes, ...importAwareContext }));
  await runStep(maybeInitializeUserProfile(input.space, input.threadId, { allowRemoteModel, branchScopes, ...importAwareContext }));
  await runStep(maybeUpdateUserProfile(input.space, input.threadId, profileReasonForMaintenance(input.reason), { allowRemoteModel, branchScopes, ...importAwareContext }));

  const lastUserMessage = await loadLastUserMessage(input.space, input.threadId, branchScopes);
  if (lastUserMessage && hasStrongProfileSignal(lastUserMessage.content)) {
    await runStep(maybeUpdateUserProfile(input.space, input.threadId, 'strong_signal', { allowRemoteModel, branchScopes, ...importAwareContext }));
  }

  if (input.thread && input.userMessage && input.assistantMessageId) {
    const agentRun = await runWithDatabaseSpace(input.space, (db) =>
      agentRunRepository.getRunByMessageId(db, input.assistantMessageId!),
    ).catch((err) => {
      void err;
      return null;
    });
    await runStep(captureDeepMemoryForExchange({
      allowRemoteModel,
      allowIrreversibleImportEffects: importAwareContext.allowIrreversibleImportEffects,
      assistantMessageId: input.assistantMessageId,
      branchScopes,
      reversibleImportSessionId: importAwareContext.reversibleImportSessionId,
      signal: input.signal,
      space: input.space,
      taintLevel: agentRun?.taintLevel ?? 0,
      thread: input.thread,
      userMessage: input.userMessage,
    }));
  }

  allowRemoteModel = baseAllowRemoteModel;
  await runStep(maybeMergeSummarySegments(input.space, input.threadId, { allowRemoteModel, branchScopes, ...importAwareContext }));
  assertMemoryMaintenanceActive(input);
  await recordMaintenanceResult(input.space, input.threadId, accumulator);
}

function enqueueMaintenanceTask(entry: ActiveMaintenanceTask): void {
  queuedMaintenanceTasks.push(entry);
  queuedMaintenanceTasks.sort((left, right) => reasonPriority(right.reason) - reasonPriority(left.reason));
  void drainMaintenanceQueue();
}

async function drainMaintenanceQueue(): Promise<void> {
  if (globalMaintenanceRunnerActive) {
    return;
  }
  globalMaintenanceRunnerActive = true;
  try {
    while (queuedMaintenanceTasks.length > 0) {
      const entry = queuedMaintenanceTasks.shift();
      if (!entry) {
        continue;
      }
      let currentInput = entry.currentInput;
      while (true) {
        currentInput = { ...currentInput, signal: entry.controller.signal };
        try {
          await runUnifiedMemoryMaintenancePass(currentInput);
        } catch (error) {
          if (!suspendedMemorySpaces.has(currentInput.space) && !entry.controller.signal.aborted) {
            await recordMaintenanceFailure(currentInput.space, currentInput.threadId, error);
          }
        }
        const pendingReason = entry.pendingReason;
        const pendingInput = entry.pendingInput;
        entry.pendingReason = null;
        entry.pendingInput = null;
        if (!pendingReason) {
          break;
        }
        const hasPendingExchange = Boolean(pendingInput?.thread && pendingInput.userMessage && pendingInput.assistantMessageId);
        const hasStrongerReason = reasonPriority(pendingReason) > reasonPriority(currentInput.reason);
        const hasDifferentReason = pendingReason !== currentInput.reason;
        if (!hasPendingExchange && !hasStrongerReason && !hasDifferentReason) {
          break;
        }
        currentInput = {
          ...(pendingInput ?? currentInput),
          reason: pendingReason,
        };
        entry.reason = pendingReason;
      }
      entry.done(undefined);
    }
  } finally {
    globalMaintenanceRunnerActive = false;
  }
}

export async function scheduleMemoryMaintenance(input: ScheduleMemoryMaintenanceInput): Promise<void> {
  if (suspendedMemorySpaces.has(input.space)) return;
  const key = maintenanceTaskKey(input.space, input.threadId);
  const activeEntry = activeMaintenanceTasks.get(key);
  if (activeEntry) {
    const nextReason = chooseStrongerReason(activeEntry.reason, input.reason);
    activeEntry.reason = nextReason;
    if (queuedMaintenanceTasks.includes(activeEntry)) {
      activeEntry.currentInput = {
        ...input,
        reason: nextReason,
      };
      queuedMaintenanceTasks.sort((left, right) => reasonPriority(right.reason) - reasonPriority(left.reason));
      return activeEntry.promise;
    }
    activeEntry.pendingReason = chooseStrongerReason(activeEntry.pendingReason, input.reason);
    activeEntry.pendingInput = input;
    return activeEntry.promise;
  }
  let finishTask: (error?: unknown) => void = () => undefined;
  const promise = new Promise<void>((resolve, reject) => {
    finishTask = (error?: unknown) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    };
  });
  const entry: ActiveMaintenanceTask = {
    controller: new AbortController(),
    currentInput: input,
    done: finishTask,
    pendingInput: null,
    pendingReason: null,
    promise,
    reason: input.reason,
  };
  entry.promise = entry.promise.finally(() => {
    if (activeMaintenanceTasks.get(key) === entry) {
      activeMaintenanceTasks.delete(key);
    }
  });
  activeMaintenanceTasks.set(key, entry);
  enqueueMaintenanceTask(entry);
  return entry.promise;
}

export function isThreadMemoryMaintenanceActive(space: PixorySpace, threadId: string): boolean {
  return activeMaintenanceTasks.has(maintenanceTaskKey(space, threadId));
}

export async function suspendMemoryMaintenanceSpace(space: PixorySpace): Promise<void> {
  suspendedMemorySpaces.add(space);
  const affected = [...activeMaintenanceTasks.values()].filter((entry) => entry.currentInput.space === space);
  affected.forEach((entry) => entry.controller.abort());
  for (let index = queuedMaintenanceTasks.length - 1; index >= 0; index -= 1) {
    const entry = queuedMaintenanceTasks[index];
    if (entry.currentInput.space !== space) continue;
    queuedMaintenanceTasks.splice(index, 1);
    entry.done(undefined);
  }
  await Promise.allSettled(affected.map((entry) => entry.promise));
}
