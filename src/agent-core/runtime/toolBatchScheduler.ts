/**
 * 工具批调度器与执行流水线（独占屏障 + 有界滚动池 + 模型顺序提交 + 单调安全守卫 + 三态恢复）
 *
 * 对标 DeepSeek Harness (dsh-tools/src/{batch,pipeline}.ts & dsh-session/src/repair.ts)：
 * 1. Fail-Closed 并发分类：仅当 tool.isConcurrencySafe(args) === true 时入并行池，其余一律独占屏障；
 * 2. 模型顺序确定性提交：并发行可乱序完成，但 post-execute、状态记录与注入上下文严格按模型原始顺序提交；
 * 3. 单调不可重排安全守卫：内核安全规则与 registerGuard 在 tools/pre-execute 之后强制复核，插件无法绕过；
 * 4. 不可变快照与三态恢复：入参与终态结果经 deepFreeze，跳过/崩溃/未启动调用统一生成结构化恢复结果。
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { jsonrepair } from 'jsonrepair';
import { LoopGuardController, truncateToolOutput } from '../kernel/loopGuard';
import {
  decideToolExecution,
  deepFreeze,
  deriveEnvelopeNonce,
  snapshotJsonValue,
  verifyApprovalBinding,
  wrapUntrustedContent,
} from '../kernel/securityGuards';
import type {
  AgentApprovalDecision,
  AgentApprovalRequest,
  AgentCancelCause,
  AgentCitation,
  AgentHookDispatcher,
  AgentLoopRunInput,
  AgentMessage,
  AgentRunSnapshot,
  AgentStep,
  AgentToolCall,
  AgentToolExecContext,
  AgentToolGrant,
  AgentToolOutput,
  AgentToolSpec,
  PostToolDecision,
  PreToolDecision,
  ToolHookExecContext,
} from '../kernel/types';
import type { ApprovalCoordinator } from './approvalCoordinator';

export const ABORTED_BEFORE_DISPATCH = 'ABORTED_BEFORE_DISPATCH';
export const TOOL_OUTCOME_UNKNOWN = 'TOOL_OUTCOME_UNKNOWN';
export const TOOL_NOT_STARTED = 'TOOL_NOT_STARTED';

const MAX_TOOL_CONCURRENCY = 4;
const DEFAULT_TOOL_TIMEOUT_MS = 15_000;
const APPROVAL_TTL_MS = 10 * 60 * 1000;

export function isAbortError(err: unknown): boolean {
  return err instanceof Error && (err.name === 'AbortError' || /\babort(?:ed)?\b/i.test(err.message));
}

export function isTransientError(err: unknown): boolean {
  if (isAbortError(err)) return false;
  const msg = err instanceof Error ? err.message : String(err);
  return /(?:429|502|503|504|timeout|timed out|network|econnreset|fetch failed|rate limit)/i.test(msg);
}

export function createAbortError(message: string): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

export function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(createAbortError('延迟期间任务已被终止'));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError('退避等待已被终止'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export type RecoveryCallPhase = 'aborted_before_dispatch' | 'outcome_unknown' | 'not_started';

export function buildRecoveryToolMessage(params: {
  callId: string;
  toolName: string;
  phase: RecoveryCallPhase;
  cause?: AgentCancelCause;
}): AgentMessage {
  const code =
    params.phase === 'aborted_before_dispatch'
      ? ABORTED_BEFORE_DISPATCH
      : params.phase === 'outcome_unknown'
        ? TOOL_OUTCOME_UNKNOWN
        : TOOL_NOT_STARTED;

  const message =
    params.phase === 'aborted_before_dispatch'
      ? '工具调用在派发执行前已被终止。'
      : params.phase === 'outcome_unknown'
        ? `工具 ${params.toolName} 在执行期间被中断，结果未知。`
        : `工具 ${params.toolName} 在记录启动前已中断。`;

  const hintForModel =
    params.phase === 'aborted_before_dispatch'
      ? '任务已终止，该调用未执行。'
      : params.phase === 'outcome_unknown'
        ? '仅在操作只读或幂等时才可重试；若可能有副作用，请先核实外部状态或询问用户，严禁盲目重放。'
        : '该调用尚未启动，如仍需要可安全重试。';

  return {
    id: `tool_rec_${code.toLowerCase()}_${params.callId}`,
    role: 'tool',
    toolCallId: params.callId,
    isError: true,
    content: JSON.stringify({
      ok: false,
      code,
      message,
      hintForModel,
      ...(params.cause ? { cancelCause: params.cause } : {}),
    }),
  };
}

function summarizeArgsFallback(args: Record<string, unknown>): string {
  const keys = Object.keys(args);
  if (keys.length === 0) return '';
  const firstVal = args[keys[0]];
  if (typeof firstVal === 'string') {
    return firstVal.length > 60 ? `${firstVal.slice(0, 60)}…` : firstVal;
  }
  const serialized = JSON.stringify(args);
  return serialized.length > 80 ? `${serialized.slice(0, 80)}…` : serialized;
}

function extractUrlsFromArgs(args: Record<string, unknown>): string[] {
  const urls: string[] = [];
  for (const val of Object.values(args)) {
    if (typeof val === 'string') {
      const m = val.match(/https?:\/\/[^\s"'<>]+/gi);
      if (m) urls.push(...m);
    }
  }
  return urls;
}

function parseToolCallArguments(rawArgs: string): {
  ok: true;
  parsed: Record<string, unknown>;
  repaired: boolean;
} | {
  ok: false;
  error: string;
} {
  const trimmed = (rawArgs ?? '').trim();
  if (!trimmed) {
    return { ok: true, parsed: {}, repaired: false };
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { ok: true, parsed: parsed as Record<string, unknown>, repaired: false };
    }
  } catch {
    // 进入 jsonrepair 自愈流程
  }

  try {
    const repaired = jsonrepair(trimmed);
    const parsed = JSON.parse(repaired);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { ok: true, parsed: parsed as Record<string, unknown>, repaired: true };
    }
    return { ok: false, error: '工具参数必须是 JSON 对象' };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

interface PlannedToolCall {
  index: number;
  tc: AgentToolCall;
  spec: AgentToolSpec<any> | undefined;
  frozenArgs?: Readonly<Record<string, unknown>>;
  preError?: {
    status: 'failed' | 'denied';
    code: string;
    message: string;
    hintForModel?: string;
    retryable?: boolean;
    shouldRecordOutcome: boolean;
    argsForRecord: Record<string, unknown>;
  };
}

type SettledSlot =
  | {
      kind: 'error';
      status: 'failed' | 'denied' | 'aborted';
      code: string;
      message: string;
      hintForModel?: string;
      retryable?: boolean;
      forceConverge?: boolean;
      durationMs: number;
      runPostHook: boolean;
      hookCtx?: ToolHookExecContext;
    }
  | {
      kind: 'executed';
      spec: AgentToolSpec<any>;
      args: Readonly<Record<string, unknown>>;
      hookCtx: ToolHookExecContext;
      output: AgentToolOutput;
      hasSideEffect: boolean;
      durationMs: number;
      wasAborted?: boolean;
    };

export interface ToolBatchExecuteInput {
  toolCalls: AgentToolCall[];
  toolByName: Map<string, AgentToolSpec<any>>;
  stepIdx: number;
  input: AgentLoopRunInput;
  guard: LoopGuardController;
  snapshot: AgentRunSnapshot;
  stepIndicesByCallId: Map<string, number>;
  trustedUrls: Set<string>;
  activeGrants: AgentToolGrant[];
  runSecret: string;
  runSignal: AbortSignal;
  isRunActive: () => boolean;
  hooks?: AgentHookDispatcher;
  approvals: ApprovalCoordinator;
  addCitations: (items?: AgentCitation[]) => void;
  emitSnapshot: () => Promise<void>;
  maxParallelToolCalls?: number;
}

export interface ToolBatchExecuteResult {
  toolMessages: AgentMessage[];
  outcomes: Array<{ toolName: string; resultText: string; isError: boolean; retryable?: boolean }>;
  additionalContexts: AgentMessage[];
  forceConverge: boolean;
  aborted: boolean;
}

function classifyExecutionMode(plan: PlannedToolCall): 'parallel' | 'exclusive' {
  if (!plan.spec || !plan.spec.isConcurrencySafe || !plan.frozenArgs) {
    return 'exclusive';
  }
  try {
    return plan.spec.isConcurrencySafe(plan.frozenArgs) === true ? 'parallel' : 'exclusive';
  } catch {
    return 'exclusive';
  }
}

function planSingleCall(tc: AgentToolCall, index: number, spec: AgentToolSpec<any> | undefined): PlannedToolCall {
  if (!spec) {
    return {
      index,
      tc,
      spec: undefined,
      preError: {
        status: 'failed',
        code: 'UNKNOWN_TOOL',
        message: `未知或未启用的工具: ${tc.name}`,
        hintForModel: '仅可调用 tools 列表中已声明的工具名称。',
        shouldRecordOutcome: false,
        argsForRecord: {},
      },
    };
  }

  if (tc.truncatedByLength) {
    return {
      index,
      tc,
      spec,
      preError: {
        status: 'failed',
        code: 'TRUNCATED_TOOL_ARGS',
        message: `工具 ${tc.name} 参数因单轮输出 Token 达到上限被截断`,
        hintForModel:
          '上一次工具调用因输出过长被截断。请精简冗余注释、重复样式或非必要空白，立即重新调用该工具交付完整闭合的参数内容；在工具未返回成功前，严禁跳过工具仅用文字描述代替。',
        retryable: true,
        shouldRecordOutcome: true,
        argsForRecord: {},
      },
    };
  }

  const argParsed = parseToolCallArguments(tc.arguments);
  if (!argParsed.ok) {
    return {
      index,
      tc,
      spec,
      preError: {
        status: 'failed',
        code: 'INVALID_JSON_ARGS',
        message: `参数 JSON 解析失败: ${argParsed.error}`,
        hintForModel: '请检查参数是否为合法紧凑 JSON 对象后重试。',
        retryable: true,
        shouldRecordOutcome: true,
        argsForRecord: {},
      },
    };
  }

  const zodRes = spec.inputSchema.safeParse(argParsed.parsed);
  if (!zodRes.success) {
    const detail = zodRes.error.issues
      .map((issue: { path: ReadonlyArray<PropertyKey>; message: string }) =>
        `${issue.path.map(String).join('.') || 'root'}: ${issue.message}`)
      .join('; ');
    return {
      index,
      tc,
      spec,
      preError: {
        status: 'failed',
        code: 'SCHEMA_VALIDATION_FAILED',
        message: `参数校验未通过: ${detail}`,
        hintForModel: '请按字段要求修正参数后再次调用。',
        retryable: true,
        shouldRecordOutcome: true,
        argsForRecord: argParsed.parsed,
      },
    };
  }

  const snapped = snapshotJsonValue(zodRes.data as Record<string, unknown>);
  if (snapped === undefined) {
    return {
      index,
      tc,
      spec,
      preError: {
        status: 'failed',
        code: 'NON_SERIALIZABLE_ARGS',
        message: '工具参数必须可无损 JSON 序列化',
        shouldRecordOutcome: true,
        argsForRecord: {},
      },
    };
  }

  return {
    index,
    tc,
    spec,
    frozenArgs: deepFreeze(snapped),
  };
}

async function invokeToolWithTimeout(params: {
  spec: AgentToolSpec<any>;
  args: Readonly<Record<string, unknown>>;
  input: AgentLoopRunInput;
  stepIdx: number;
  callId: string;
  taintLevel: 0 | 1;
  callerSignal: AbortSignal;
  isRunActive: () => boolean;
  onProgress: (detail: string) => void;
  guard?: LoopGuardController;
}): Promise<AgentToolOutput> {
  const timeoutMs = params.spec.timeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS;
  const effectiveEffects = params.spec.resolveEffects
    ? params.spec.resolveEffects(params.args)
    : params.spec.effects;
  const allowRetry = Boolean(params.spec.idempotent && effectiveEffects.write === 'none');
  const maxAttempts = allowRetry ? 2 : 1;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const toolAbort = new AbortController();
    const forwardAbort = () => {
      toolAbort.abort(params.callerSignal.reason ?? 'run_aborted');
    };
    if (params.callerSignal.aborted) {
      forwardAbort();
      throw createAbortError('任务已终止');
    }
    params.callerSignal.addEventListener('abort', forwardAbort, { once: true });

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      toolAbort.abort('tool_timeout');
    }, timeoutMs);

    const execCtx: AgentToolExecContext = {
      runId: params.input.runId,
      stepIndex: params.stepIdx,
      callId: params.callId,
      space: params.input.space,
      threadId: params.input.threadId,
      profileId: params.input.profile.id,
      signal: toolAbort.signal,
      taintLevel: params.taintLevel,
      userWebSearchAuthorized: params.input.userWebSearchAuthorized,
      oriQuestion: params.input.oriQuestion,
      net: params.input.net,
      secrets: params.input.secrets,
      emitProgress: params.onProgress,
      pauseGuardTimer: params.guard
        ? () => {
            params.guard?.pauseClock();
            return () => params.guard?.resumeClock();
          }
        : undefined,
    };

    let onToolAbort: (() => void) | null = null;
    const abortPromise = new Promise<never>((_resolve, reject) => {
      onToolAbort = () => {
        reject(createAbortError(timedOut ? '工具执行超时' : '工具被用户终止'));
      };
      if (toolAbort.signal.aborted) {
        onToolAbort();
      } else {
        toolAbort.signal.addEventListener('abort', onToolAbort, { once: true });
      }
    });
    abortPromise.catch(() => undefined);

    try {
      const execPromise = Promise.resolve(params.spec.execute(params.args, execCtx));
      execPromise.catch(() => undefined);
      const res = await Promise.race([execPromise, abortPromise]);
      if (!params.isRunActive()) {
        throw createAbortError('工具回调期间任务已终止');
      }
      return res;
    } catch (err) {
      if (!params.isRunActive() || (!timedOut && params.callerSignal.aborted)) {
        throw createAbortError('工具被用户终止');
      }
      const retryable = attempt + 1 < maxAttempts && (timedOut || isTransientError(err));
      if (retryable) {
        await abortableDelay(500, params.callerSignal);
        continue;
      }
      return {
        ok: false,
        llmContent: timedOut
          ? `工具 ${params.spec.name} 执行超时 (${timeoutMs}ms)`
          : err instanceof Error
            ? err.message
            : String(err),
        error: {
          code: timedOut ? 'TOOL_TIMEOUT' : 'TOOL_EXCEPTION',
          message: timedOut
            ? `执行超时 (${Math.round(timeoutMs / 1000)}s)`
            : err instanceof Error
              ? err.message
              : String(err),
          retryable: false,
        },
      };
    } finally {
      clearTimeout(timer);
      params.callerSignal.removeEventListener('abort', forwardAbort);
      if (onToolAbort) {
        toolAbort.signal.removeEventListener('abort', onToolAbort);
      }
    }
  }

  return {
    ok: false,
    llmContent: '工具执行失败',
    error: { code: 'TOOL_FAILED', message: '工具执行失败', retryable: false },
  };
}

export async function executeToolBatch(batch: ToolBatchExecuteInput): Promise<ToolBatchExecuteResult> {
  const maxParallel = Math.max(1, batch.maxParallelToolCalls ?? MAX_TOOL_CONCURRENCY);
  const planned = batch.toolCalls.map((tc, idx) => planSingleCall(tc, idx, batch.toolByName.get(tc.name)));

  const finalToolMessages: AgentMessage[] = [];
  const finalOutcomes: Array<{ toolName: string; resultText: string; isError: boolean; retryable?: boolean }> = [];
  const finalAdditionalContexts: AgentMessage[] = [];
  let forceConverge = false;
  let batchAborted = batch.runSignal.aborted || !batch.isRunActive();

  const recordSkippedCall = async (plan: PlannedToolCall) => {
    const stepPos = batch.stepIndicesByCallId.get(plan.tc.id);
    const stepRef = stepPos !== undefined ? batch.snapshot.steps[stepPos] : undefined;
    if (stepRef) {
      stepRef.status = 'aborted';
      stepRef.errorMessage = '派发前已终止';
      stepRef.completedAt = new Date().toISOString();
    }
    const recMsg = buildRecoveryToolMessage({
      callId: plan.tc.id,
      toolName: plan.tc.name,
      phase: 'aborted_before_dispatch',
    });
    finalToolMessages.push(recMsg);
    finalOutcomes.push({
      toolName: plan.tc.name,
      resultText: typeof recMsg.content === 'string' ? recMsg.content : '',
      isError: true,
    });
    batch.hooks?.emit('tools/result', {
      runId: batch.input.runId,
      stepIndex: batch.stepIdx,
      callId: plan.tc.id,
      toolName: plan.tc.name,
      isError: true,
      llmContent: typeof recMsg.content === 'string' ? recMsg.content : '',
      durationMs: 0,
    });
  };

  const commitSlot = async (plan: PlannedToolCall, slot: SettledSlot) => {
    const stepPos = batch.stepIndicesByCallId.get(plan.tc.id);
    const stepRef = stepPos !== undefined ? batch.snapshot.steps[stepPos] : undefined;

    if (slot.kind === 'error') {
      if (slot.forceConverge) forceConverge = true;
      const errPayload = JSON.stringify({
        ok: false,
        code: slot.code,
        message: slot.message,
        ...(slot.hintForModel ? { hintForModel: slot.hintForModel } : {}),
      });

      let effectiveContent = errPayload;
      if (slot.runPostHook && batch.hooks && slot.hookCtx) {
        const fakeErrOut = deepFreeze(
          snapshotJsonValue<AgentToolOutput>({
            ok: false,
            llmContent: errPayload,
            error: {
              code: slot.code,
              message: slot.message,
              retryable: false,
              hintForModel: slot.hintForModel,
            },
          })!,
        );
        const postDecision = await batch.hooks.waterfall(
          'tools/post-execute',
          slot.hookCtx,
          fakeErrOut,
          async (): Promise<PostToolDecision> => ({ kind: 'accept' }),
        );
        if (postDecision.kind === 'block') {
          effectiveContent = postDecision.feedback;
        } else if (postDecision.content !== undefined) {
          effectiveContent = postDecision.content;
        }
        if (postDecision.additionalContexts && postDecision.additionalContexts.length > 0) {
          finalAdditionalContexts.push(...postDecision.additionalContexts);
        }
      }

      if (stepRef) {
        stepRef.status = slot.status;
        stepRef.errorMessage = slot.message;
        stepRef.durationMs = slot.durationMs;
        stepRef.completedAt = new Date().toISOString();
      }
      await batch.emitSnapshot();

      finalToolMessages.push({
        id: `tool_${plan.tc.id}`,
        role: 'tool',
        toolCallId: plan.tc.id,
        isError: true,
        content: effectiveContent,
      });
      finalOutcomes.push({
        toolName: plan.tc.name,
        resultText: effectiveContent,
        isError: true,
        retryable: Boolean(slot.retryable),
      });
      batch.hooks?.emit('tools/result', {
        runId: batch.input.runId,
        stepIndex: batch.stepIdx,
        callId: plan.tc.id,
        toolName: plan.tc.name,
        isError: true,
        llmContent: effectiveContent,
        durationMs: slot.durationMs,
      });
      return;
    }

    // 执行成功/失败的已调度工具结果提交流程
    if (slot.wasAborted || !batch.isRunActive()) {
      batchAborted = true;
      if (stepRef) {
        stepRef.status = 'aborted';
        stepRef.durationMs = slot.durationMs;
        stepRef.completedAt = new Date().toISOString();
      }
      const abortedMsg = buildRecoveryToolMessage({
        callId: plan.tc.id,
        toolName: plan.tc.name,
        phase: slot.hasSideEffect ? 'outcome_unknown' : 'aborted_before_dispatch',
      });
      finalToolMessages.push(abortedMsg);
      finalOutcomes.push({
        toolName: plan.tc.name,
        resultText: typeof abortedMsg.content === 'string' ? abortedMsg.content : '',
        isError: true,
      });
      return;
    }

    if (slot.hasSideEffect && batch.input.intentStore) {
      const digest = bytesToHex(sha256(new TextEncoder().encode(slot.output.llmContent || '')));
      await batch.input.intentStore.markDone(batch.input.runId, plan.tc.id, digest);
    }

    const rawSnapshotOut = deepFreeze(snapshotJsonValue(slot.output) ?? slot.output);
    let postDecision: PostToolDecision = { kind: 'accept' };
    if (batch.hooks) {
      postDecision = await batch.hooks.waterfall(
        'tools/post-execute',
        slot.hookCtx,
        rawSnapshotOut,
        async (): Promise<PostToolDecision> => ({ kind: 'accept' }),
      );
    }

    if (postDecision.additionalContexts && postDecision.additionalContexts.length > 0) {
      finalAdditionalContexts.push(...postDecision.additionalContexts);
    }

    const blockedByPost = postDecision.kind === 'block';
    const blockFeedback = postDecision.kind === 'block' ? postDecision.feedback : undefined;
    const effectiveOk = blockedByPost ? false : slot.output.ok;
    const rawText =
      postDecision.kind === 'block'
        ? postDecision.feedback
        : postDecision.content ?? slot.output.llmContent ?? '';

    const truncated = truncateToolOutput(rawText, batch.guard.config.maxToolOutputChars);
    const provenance =
      slot.output.provenance ?? (slot.spec.effects.egress !== 'none' ? 'untrusted_external' : 'local_trusted');

    if (provenance === 'untrusted_external') {
      batch.snapshot.taintLevel = 1;
    }

    if (!blockedByPost) {
      batch.addCitations(slot.output.citations);
      if (slot.output.artifacts) {
        if (!Array.isArray(batch.snapshot.contentParts)) {
          batch.snapshot.contentParts = [];
        }
        const parts = batch.snapshot.contentParts;
        const nextOrder = () =>
          parts.reduce((max, p) => (p.kind === 'artifact' ? Math.max(max, p.order + 1) : max), 0);

        for (const art of slot.output.artifacts) {
          const existingIdx = batch.snapshot.artifacts.findIndex((a) => a.id === art.id);
          if (existingIdx >= 0) {
            batch.snapshot.artifacts[existingIdx] = art;
          } else {
            batch.snapshot.artifacts.push(art);
          }

          // 原位绑定到流式创建的 artifact 段落（保持 part.id 不变防 WebView 重建闪白）；
          // artifact_patch 命中已有 artifactId 同样保持原位置不新增。
          const matchedPart = parts.find(
            (p): p is Extract<(typeof parts)[number], { kind: 'artifact' }> =>
              p.kind === 'artifact' &&
              (p.artifactId === art.id ||
                (Boolean(plan.tc.id) && p.callId === plan.tc.id && !p.artifactId)),
          );
          if (matchedPart) {
            matchedPart.artifactId = art.id;
            if (plan.tc.id && !matchedPart.callId) {
              matchedPart.callId = plan.tc.id;
            }
          } else {
            parts.push({
              kind: 'artifact',
              id: `part_art_${batch.stepIdx}_${plan.tc.id || art.id}_${parts.length}`,
              artifactId: art.id,
              callId: plan.tc.id,
              order: nextOrder(),
              stepIndex: batch.stepIdx,
            });
          }
        }
      }
    }

    const outcomeReport = batch.guard.recordToolOutcome({
      toolName: slot.spec.name,
      args: { ...slot.args },
      resultText: truncated.text,
      isError: !effectiveOk,
    });

    // 安全不可信信封强制包裹在 post-execute 之后，任何插件不可剥离
    let contentForModel = truncated.text;
    if (provenance === 'untrusted_external') {
      const firstUrl = extractUrlsFromArgs({ ...slot.args })[0];
      contentForModel = wrapUntrustedContent({
        source: slot.spec.name,
        url: firstUrl,
        runId: batch.input.runId,
        nonce: deriveEnvelopeNonce(batch.runSecret, plan.tc.id),
        content: contentForModel,
      });
    }
    if (!effectiveOk && (slot.output.error?.hintForModel || outcomeReport.switchStrategyHint)) {
      const hint = outcomeReport.switchStrategyHint ?? slot.output.error?.hintForModel;
      contentForModel = `${contentForModel}\n[提示: ${hint}]`;
    }

    if (stepRef) {
      stepRef.status = effectiveOk ? 'completed' : 'failed';
      stepRef.resultRaw = truncated.text;
      stepRef.resultSummary =
        blockFeedback !== undefined
          ? blockFeedback.slice(0, 80)
          : slot.spec.summarizeResult
            ? slot.spec.summarizeResult(slot.output)
            : effectiveOk
              ? '已完成'
              : slot.output.error?.message ?? '执行失败';
      stepRef.undoToken = blockedByPost ? undefined : slot.output.undoToken;
      stepRef.citationsCount = blockedByPost ? undefined : slot.output.citations?.length;
      stepRef.citations = blockedByPost ? undefined : slot.output.citations;
      stepRef.durationMs = slot.durationMs;
      stepRef.completedAt = new Date().toISOString();
      if (
        slot.output.uiPayload &&
        Array.isArray((slot.output.uiPayload as { subSteps?: AgentStep[] }).subSteps)
      ) {
        stepRef.subSteps = (slot.output.uiPayload as { subSteps: AgentStep[] }).subSteps;
      }
      if (!effectiveOk) {
        stepRef.errorMessage = blockFeedback !== undefined ? blockFeedback : slot.output.error?.message;
      }
    }
    await batch.emitSnapshot();

    finalToolMessages.push({
      id: `tool_${plan.tc.id}`,
      role: 'tool',
      toolCallId: plan.tc.id,
      isError: !effectiveOk,
      content: contentForModel,
    });
    finalOutcomes.push({
      toolName: slot.spec.name,
      resultText: truncated.text,
      isError: !effectiveOk,
      retryable: Boolean(!effectiveOk && slot.output.error?.retryable && !outcomeReport.toolDisabled),
    });
    batch.hooks?.emit('tools/result', {
      runId: batch.input.runId,
      stepIndex: batch.stepIdx,
      callId: plan.tc.id,
      toolName: slot.spec.name,
      isError: !effectiveOk,
      llmContent: truncated.text,
      durationMs: slot.durationMs,
    });
  };

  const runGroup = async (
    group: PlannedToolCall[],
    mode: 'parallel' | 'exclusive',
  ): Promise<{ consumed: number }> => {
    const slots: Array<SettledSlot | undefined> = group.map(() => undefined);
    const inFlight = new Map<number, Promise<number>>();
    let nextToStart = 0;
    let committed = 0;
    let startedCount = 0;

    const commitReady = async () => {
      while (committed < group.length) {
        const slot = slots[committed];
        if (slot === undefined) break;
        await commitSlot(group[committed], slot);
        committed += 1;
      }
    };

    const startGroupItem = async (gIdx: number) => {
      const plan = group[gIdx];
      const stepPos = batch.stepIndicesByCallId.get(plan.tc.id);
      const stepRef = stepPos !== undefined ? batch.snapshot.steps[stepPos] : undefined;
      const startedMs = Date.now();
      startedCount += 1;

      if (plan.preError) {
        if (plan.preError.shouldRecordOutcome) {
          batch.guard.recordToolOutcome({
            toolName: plan.tc.name,
            args: plan.preError.argsForRecord,
            resultText: plan.preError.message,
            isError: true,
          });
        }
        slots[gIdx] = {
          kind: 'error',
          status: plan.preError.status,
          code: plan.preError.code,
          message: plan.preError.message,
          hintForModel: plan.preError.hintForModel,
          retryable: plan.preError.retryable,
          durationMs: Date.now() - startedMs,
          runPostHook: false,
        };
        return;
      }

      const spec = plan.spec!;
      const validArgs = plan.frozenArgs!;
      if (stepRef) {
        stepRef.argsSummary = spec.summarizeCall
          ? spec.summarizeCall(validArgs)
          : summarizeArgsFallback({ ...validArgs });
        stepRef.title = stepRef.argsSummary ? `${spec.name} · ${stepRef.argsSummary}` : spec.name;
      }

      const hookCtx: ToolHookExecContext = {
        runId: batch.input.runId,
        stepIndex: batch.stepIdx,
        callId: plan.tc.id,
        toolName: spec.name,
        toolId: spec.id,
        space: batch.input.space,
        threadId: batch.input.threadId,
        profile: batch.input.profile,
        taintLevel: batch.snapshot.taintLevel,
        args: validArgs,
        signal: batch.runSignal,
        tool: spec,
      };

      const preCheck = batch.guard.checkPreToolCall({
        toolName: spec.name,
        args: { ...validArgs },
      });
      if (!preCheck.allowed) {
        slots[gIdx] = {
          kind: 'error',
          status: 'failed',
          code: preCheck.code ?? 'LOOP_DETECTED',
          message: preCheck.hintForModel ?? '触发循环防呆保护',
          hintForModel: preCheck.hintForModel,
          forceConverge: Boolean(preCheck.shouldForceConverge),
          durationMs: Date.now() - startedMs,
          runPostHook: true,
          hookCtx,
        };
        return;
      }

      // 1. 计算核心策略基线决策（受单调守卫锁定，任何 pre-execute 插件不可降级绕过）
      const kernelBaseline = decideToolExecution({
        tool: spec,
        args: { ...validArgs },
        space: batch.input.space,
        profile: batch.input.profile,
        taintLevel: batch.snapshot.taintLevel,
        privateCorpus: batch.input.privateCorpus,
        trustedUrls: Array.from(batch.trustedUrls),
        grants: batch.activeGrants,
        userWebSearchAuthorized: batch.input.userWebSearchAuthorized,
      });

      const baselineAsPre: PreToolDecision =
        kernelBaseline.decision === 'deny'
          ? { kind: 'deny', code: 'POLICY_DENIED', reason: kernelBaseline.reason }
          : kernelBaseline.decision === 'require_approval'
            ? {
                kind: 'ask',
                reason: kernelBaseline.reason,
                allowSessionGrant: kernelBaseline.allowSessionGrant,
              }
            : { kind: 'allow' };

      let preDecision: PreToolDecision = baselineAsPre;
      if (batch.hooks) {
        preDecision = await batch.hooks.waterfall(
          'tools/pre-execute',
          hookCtx,
          async (): Promise<PreToolDecision> => baselineAsPre,
        );
      }

      if (preDecision.kind === 'cancel' || batch.runSignal.aborted || !batch.isRunActive()) {
        batchAborted = true;
        slots[gIdx] = {
          kind: 'error',
          status: 'aborted',
          code: ABORTED_BEFORE_DISPATCH,
          message: preDecision.kind === 'cancel' && preDecision.reason ? preDecision.reason : '工具调用在派发前被取消',
          durationMs: Date.now() - startedMs,
          runPostHook: false,
        };
        return;
      }

      // 2. 单调安全守卫复核（不可绕过！顺序永远固定在 tools/pre-execute 之后、工具体之前）
      const extraGuardDenial = batch.hooks?.checkGuards({
        tool: spec,
        args: validArgs,
        space: batch.input.space,
        profile: batch.input.profile,
        taintLevel: batch.snapshot.taintLevel,
      });
      if (extraGuardDenial && extraGuardDenial.decision === 'deny') {
        slots[gIdx] = {
          kind: 'error',
          status: 'denied',
          code: extraGuardDenial.code ?? 'MONOTONIC_GUARD_DENIED',
          message: extraGuardDenial.reason ?? '安全守卫拒绝执行该工具',
          durationMs: Date.now() - startedMs,
          runPostHook: true,
          hookCtx,
        };
        return;
      }

      if (kernelBaseline.decision === 'deny' || preDecision.kind === 'deny') {
        const denyReason =
          kernelBaseline.decision === 'deny'
            ? kernelBaseline.reason
            : preDecision.kind === 'deny'
              ? preDecision.reason
              : '策略拒绝执行';
        const denyCode = preDecision.kind === 'deny' ? preDecision.code : 'POLICY_DENIED';
        slots[gIdx] = {
          kind: 'error',
          status: 'denied',
          code: denyCode,
          message: denyReason,
          durationMs: Date.now() - startedMs,
          runPostHook: true,
          hookCtx,
        };
        return;
      }

      // 若内核基线要求审批而插件企图放行，单调守卫强制升级回审批
      const effectiveAsk =
        preDecision.kind === 'ask'
          ? preDecision
          : kernelBaseline.decision === 'require_approval'
            ? {
                kind: 'ask' as const,
                reason: kernelBaseline.reason,
                allowSessionGrant: kernelBaseline.allowSessionGrant,
              }
            : null;

      const effectiveEffects = spec.resolveEffects
        ? spec.resolveEffects({ ...validArgs })
        : spec.effects;

      if (effectiveAsk) {
        const approvalReq: AgentApprovalRequest = {
          id: `appr_${batch.input.runId}_${plan.tc.id}`,
          runId: batch.input.runId,
          callId: plan.tc.id,
          toolId: spec.id,
          toolName: spec.name,
          space: batch.input.space,
          title: stepRef?.title ?? spec.name,
          argsSummary: stepRef?.argsSummary ?? summarizeArgsFallback({ ...validArgs }),
          argsHash: kernelBaseline.argsHash,
          effects: effectiveEffects,
          reason: effectiveAsk.reason,
          allowSessionGrant: effectiveAsk.allowSessionGrant && kernelBaseline.allowSessionGrant,
          issuedAt: Date.now(),
          expiresAt: Date.now() + APPROVAL_TTL_MS,
          status: 'waiting_approval',
        };

        batch.guard.pauseClock();
        batch.snapshot.status = 'waiting_approval';
        batch.snapshot.pendingApproval = approvalReq;
        if (stepRef) stepRef.status = 'waiting_approval';

        let userDecision: AgentApprovalDecision;
        try {
          const approvalPromise = batch.approvals.requestApproval({
            request: approvalReq,
            signal: batch.runSignal,
          });
          approvalPromise.catch(() => undefined);
          await batch.emitSnapshot();
          userDecision = await approvalPromise;
        } finally {
          batch.guard.resumeClock();
          batch.snapshot.pendingApproval = null;
          if (batch.isRunActive() && batch.snapshot.status === 'waiting_approval') {
            batch.snapshot.status = 'running';
          }
        }

        if (!batch.isRunActive() || batch.runSignal.aborted) {
          batchAborted = true;
          slots[gIdx] = {
            kind: 'error',
            status: 'aborted',
            code: ABORTED_BEFORE_DISPATCH,
            message: '等待审批期间任务已终止',
            durationMs: Date.now() - startedMs,
            runPostHook: false,
          };
          return;
        }

        if (userDecision === 'deny') {
          slots[gIdx] = {
            kind: 'error',
            status: 'denied',
            code: 'USER_DENIED',
            message: '用户拒绝执行该操作',
            hintForModel: '尊重用户选择，请调整方案或向用户说明情况，不要强行重试同一被拒操作。',
            durationMs: Date.now() - startedMs,
            runPostHook: true,
            hookCtx,
          };
          return;
        }

        const binding = verifyApprovalBinding(
          { ...approvalReq, status: 'waiting_approval' },
          { ...validArgs },
        );
        if (!binding.valid) {
          slots[gIdx] = {
            kind: 'error',
            status: 'denied',
            code: 'APPROVAL_BINDING_INVALID',
            message: binding.reason ?? '审批绑定失效',
            durationMs: Date.now() - startedMs,
            runPostHook: true,
            hookCtx,
          };
          return;
        }

        if (userDecision === 'allow_session' && approvalReq.allowSessionGrant) {
          const grant: AgentToolGrant = {
            pluginId: spec.pluginId ?? spec.id,
            toolId: spec.id,
            space: batch.input.space,
            scope: 'session',
            createdAt: Date.now(),
          };
          batch.activeGrants.push(grant);
          batch.input.onToolGrant?.(grant);
        }

        if (stepRef) stepRef.status = 'running';
        await batch.emitSnapshot();
      }

      // 3. 写前意图落盘（崩溃一致性）
      const hasSideEffect = effectiveEffects.write !== 'none';
      if (hasSideEffect && batch.input.intentStore) {
        if (batch.input.ensureRunPersisted) {
          await batch.input.ensureRunPersisted(batch.input.runId);
        }
        await batch.input.intentStore.writeIntent({
          runId: batch.input.runId,
          callId: plan.tc.id,
          toolId: spec.id,
          argsHash: kernelBaseline.argsHash,
          phase: 'intent',
          updatedAt: new Date().toISOString(),
        });
      }

      // 4. 并发派发工具体 + tools/execute waterfall 包装（允许 timeout-policy 派生 signal 并还原）
      const dispatchPromise = (async (): Promise<number> => {
        try {
          const invokeFallback = () =>
            invokeToolWithTimeout({
              spec,
              args: validArgs,
              input: batch.input,
              stepIdx: batch.stepIdx,
              callId: plan.tc.id,
              guard: batch.guard,
              taintLevel: batch.snapshot.taintLevel,
              callerSignal: hookCtx.signal,
              isRunActive: batch.isRunActive,
              onProgress: (detail) => {
                if (!batch.isRunActive()) return;
                if (stepRef) {
                  stepRef.detail = detail;
                  void batch.emitSnapshot();
                }
              },
            });

          const output = batch.hooks
            ? await batch.hooks.waterfall('tools/execute', hookCtx, invokeFallback)
            : await invokeFallback();

          slots[gIdx] = {
            kind: 'executed',
            spec,
            args: validArgs,
            hookCtx: { ...hookCtx, signal: batch.runSignal },
            output,
            hasSideEffect,
            durationMs: Date.now() - startedMs,
            wasAborted: batch.runSignal.aborted || !batch.isRunActive(),
          };
        } catch (err) {
          if (isAbortError(err) || batch.runSignal.aborted || !batch.isRunActive()) {
            slots[gIdx] = {
              kind: 'executed',
              spec,
              args: validArgs,
              hookCtx: { ...hookCtx, signal: batch.runSignal },
              output: { ok: false, llmContent: '任务已终止' },
              hasSideEffect,
              durationMs: Date.now() - startedMs,
              wasAborted: true,
            };
          } else {
            const msg = err instanceof Error ? err.message : String(err);
            slots[gIdx] = {
              kind: 'error',
              status: 'failed',
              code: 'EXECUTION_ERROR',
              message: msg,
              durationMs: Date.now() - startedMs,
              runPostHook: true,
              hookCtx: { ...hookCtx, signal: batch.runSignal },
            };
          }
        }
        return gIdx;
      })();

      inFlight.set(gIdx, dispatchPromise);
    };

    const fillPool = async () => {
      while (!batchAborted && nextToStart < group.length && inFlight.size < maxParallel) {
        if (nextToStart > 0 && mode === 'parallel' && classifyExecutionMode(group[nextToStart]) !== 'parallel') {
          break;
        }
        const gIdx = nextToStart;
        nextToStart += 1;
        await startGroupItem(gIdx);
        await commitReady();
        if (batch.runSignal.aborted || !batch.isRunActive()) {
          batchAborted = true;
        }
      }
    };

    await fillPool();
    while (inFlight.size > 0) {
      const settledIdx = await Promise.race(inFlight.values());
      inFlight.delete(settledIdx);
      await commitReady();
      if (batch.runSignal.aborted || !batch.isRunActive()) {
        batchAborted = true;
      }
      await fillPool();
    }
    await commitReady();

    if (batchAborted) {
      for (const skipped of group.slice(startedCount)) {
        await recordSkippedCall(skipped);
      }
      return { consumed: group.length };
    }

    return { consumed: startedCount };
  };

  let cursor = 0;
  while (cursor < planned.length) {
    if (batchAborted || batch.runSignal.aborted || !batch.isRunActive()) {
      batchAborted = true;
      for (const remaining of planned.slice(cursor)) {
        await recordSkippedCall(remaining);
      }
      break;
    }
    const mode = classifyExecutionMode(planned[cursor]);
    const group = mode === 'parallel' ? planned.slice(cursor) : [planned[cursor]];
    const outcome = await runGroup(group, mode);
    cursor += outcome.consumed;
  }

  return {
    toolMessages: finalToolMessages,
    outcomes: finalOutcomes,
    additionalContexts: finalAdditionalContexts,
    forceConverge,
    aborted: batchAborted,
  };
}
