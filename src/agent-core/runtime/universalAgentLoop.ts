/**
 * UniversalAgentLoop 通用多步推演循环引擎
 *
 * 对标 DeepSeek Harness + Claude Code 工程不变量：
 * 1. 全链路层级 AbortController 树：物理中断正在飞的请求、工具、退避定时器和等待中的审批；
 * 2. 插件化生命周期扩展点：agent/{pre-step,request,request-error,turn-stopping} + tools/* 全部经由 Cordis 钩子驱动；
 * 3. ToolBatchScheduler 批调度：独占屏障 + 有界滚动并发池 + 模型顺序提交 + 单调不可绕过安全守卫；
 * 4. 崩溃写前意图防重放 (TOOL_OUTCOME_UNKNOWN) + 取消半截流 interrupted: true 正文保留；
 * 5. 六层防死循环 + 优雅收敛总结 + 有界快照裁剪。
 */
import { computeToolSetHash, zodSchemaToJsonSchema } from '../kernel/cordisKernel';
import { LoopGuardController } from '../kernel/loopGuard';
import { estimateAgentRequestTokens, TokenCalibrationTracker } from '../kernel/tokenMeter';
import {
  PLUGIN_API_VERSION,
  type AgentCancelCause,
  type AgentCitation,
  type AgentContentPart,
  type AgentHookDispatcher,
  type AgentLoopRunInput,
  type AgentLoopRunResult,
  type AgentLoopService,
  type AgentMessage,
  type AgentQuestionRequest,
  type AgentRunSnapshot,
  type AgentStep,
  type AgentTodoItem,
  type AgentToolCall,
  type AgentToolSpec,
  type AgentTransportService,
  type PixoryPluginModule,
  type RequestControlPatch,
} from '../kernel/types';
import { ApprovalCoordinator } from './approvalCoordinator';
import { QuestionCoordinator } from './questionCoordinator';
import {
  abortableDelay,
  buildRecoveryToolMessage,
  createAbortError,
  executeToolBatch,
  isAbortError,
  isTransientError,
} from './toolBatchScheduler';

const MAX_STEP_RAW_CHARS = 16_000;
const MAX_SNAPSHOT_JSON_BYTES = 256 * 1024;
const TRANSIENT_RETRY_DELAYS_MS = [800, 2000];

export interface UniversalAgentLoopCallbacks {
  onTurnResetToTools?: (intermediateText: string) => void;
}

export interface UniversalAgentLoopOptions {
  transport: AgentTransportService;
  approvalCoordinator?: ApprovalCoordinator;
  questionCoordinator?: QuestionCoordinator;
  tokenTracker?: TokenCalibrationTracker;
  hooks?: AgentHookDispatcher;
}

function normalizeCancelCause(reason: unknown, fallbackReason?: string): AgentCancelCause {
  if (reason && typeof reason === 'object' && 'kind' in reason) {
    const kind = (reason as { kind?: unknown; reason?: unknown }).kind;
    if (kind === 'user' || kind === 'parent' || kind === 'disposed') {
      return { kind };
    }
    if (kind === 'hook') {
      const hookMsg = (reason as { reason?: unknown }).reason;
      return { kind: 'hook', reason: typeof hookMsg === 'string' ? hookMsg : 'hook_cancelled' };
    }
  }
  const text = typeof reason === 'string' ? reason : fallbackReason ?? 'user_cancelled';
  if (/dispose|locked|personal/i.test(text)) return { kind: 'disposed' };
  if (/parent/i.test(text)) return { kind: 'parent' };
  return { kind: 'user' };
}

function clipStepText(value: string | undefined, max = MAX_STEP_RAW_CHARS): string | undefined {
  if (!value) return value;
  return value.length <= max ? value : `${value.slice(0, max)}…[已截断]`;
}

function decodePartialJsonString(rawFragment: string): string {
  let out = '';
  for (let i = 0; i < rawFragment.length; i += 1) {
    const ch = rawFragment[i];
    if (ch === '\\') {
      const next = rawFragment[i + 1];
      if (next === undefined) break;
      if (next === 'n') out += '\n';
      else if (next === 'r') out += '\r';
      else if (next === 't') out += '\t';
      else if (next === '"') out += '"';
      else if (next === '\\') out += '\\';
      else if (next === '/') out += '/';
      else if (next === 'u') {
        if (i + 6 > rawFragment.length) {
          break;
        }
        const hex = rawFragment.slice(i + 2, i + 6);
        if (/^[0-9a-fA-F]{4}$/.test(hex)) {
          out += String.fromCharCode(parseInt(hex, 16));
          i += 4;
        } else {
          out += next;
        }
      } else {
        out += next;
      }
      i += 1;
    } else if (ch === '"') {
      break;
    } else {
      out += ch;
    }
  }
  return out;
}

function extractPartialArtifactDraft(
  callId: string,
  toolName: string,
  rawJson: string,
): {
  callId: string;
  toolName: 'artifact_create' | 'artifact_patch';
  artifactId?: string;
  title: string;
  kind: 'sandbox_html' | 'sandbox_svg';
  code: string;
  lineCount: number;
} | null {
  if (toolName !== 'artifact_create' && toolName !== 'artifact_patch') {
    return null;
  }
  const artifactIdMatch = /"artifactId"\s*:\s*"((?:\\.|[^"\\])*)/.exec(rawJson);
  const titleMatch = /"title"\s*:\s*"((?:\\.|[^"\\])*)/.exec(rawJson);
  const langMatch = /"language"\s*:\s*"([^"]*)/.exec(rawJson);
  const codeFieldMatch = /"(?:code|diffText|html|content)"\s*:\s*"/.exec(rawJson);
  const artifactId = artifactIdMatch ? decodePartialJsonString(artifactIdMatch[1]).trim() : '';
  const title = titleMatch ? decodePartialJsonString(titleMatch[1]).trim() : '';
  const lang = (langMatch?.[1] ?? 'html').toLowerCase();
  const kind: 'sandbox_html' | 'sandbox_svg' = lang === 'svg' ? 'sandbox_svg' : 'sandbox_html';
  const rawCodeTail = codeFieldMatch ? rawJson.slice(codeFieldMatch.index + codeFieldMatch[0].length) : '';
  const code = rawCodeTail ? decodePartialJsonString(rawCodeTail) : '';
  let lineCount = code ? code.split('\n').length : 0;
  if (lineCount === 0 && toolName === 'artifact_patch') {
    const editsMatch = /"edits"\s*:\s*/.exec(rawJson);
    if (editsMatch) {
      lineCount = Math.max(1, rawJson.slice(editsMatch.index).split('\n').length);
    }
  }
  return {
    callId: callId || `stream_${toolName}`,
    toolName,
    ...(artifactId ? { artifactId } : {}),
    title:
      title ||
      (toolName === 'artifact_patch'
        ? '正在更新交互视图'
        : kind === 'sandbox_svg'
          ? '正在绘制矢量图形'
          : '正在构建交互视图'),
    kind,
    code,
    lineCount,
  };
}

function summarizeStreamingToolProgress(toolName: string, rawArgs: string): string {
  const lower = toolName.toLowerCase();
  if (lower === 'artifact_create' || lower === 'artifact_patch') {
    const explicitTitleMatch = /"title"\s*:\s*"((?:\\.|[^"\\])*)/.exec(rawArgs);
    const explicitTitle = explicitTitleMatch ? decodePartialJsonString(explicitTitleMatch[1]).trim() : '';
    const draft = extractPartialArtifactDraft('', toolName, rawArgs);
    const lines = draft?.lineCount ?? 0;
    if (lower === 'artifact_patch') {
      return lines > 0 ? `正在更新交互视图（已处理 ${lines} 行）…` : '正在准备更新交互视图…';
    }
    if (explicitTitle && lines > 0) {
      return `正在生成「${explicitTitle.slice(0, 20)}」交互视图（已写 ${lines} 行）…`;
    }
    if (lines > 0) {
      return `正在编写交互视图代码（已写 ${lines} 行）…`;
    }
    return explicitTitle ? `正在准备生成「${explicitTitle.slice(0, 20)}」交互视图…` : '正在准备生成交互视图…';
  }
  if (lower === 'doc_create' || lower === 'doc_batch_patch' || lower === 'doc_patch') {
    const titleMatch = /"title"\s*:\s*"((?:\\.|[^"\\])*)/.exec(rawArgs);
    const docTitle = titleMatch ? decodePartialJsonString(titleMatch[1]).trim() : '';
    const contentMatch = /"(?:content|edits|diffText)"\s*:\s*/.exec(rawArgs);
    if (lower === 'doc_create') {
      const approxChars = contentMatch ? Math.max(1, Math.round((rawArgs.length - contentMatch.index) * 0.7)) : 0;
      const label = docTitle ? `「${docTitle.slice(0, 18)}」` : '';
      return approxChars > 10 ? `正在撰写文档${label}（约 ${approxChars} 字）…` : `正在准备撰写文档${label}…`;
    }
    return '正在修订文档内容…';
  }
  if (lower === 'web_search') {
    const qMatch = /"query"\s*:\s*"((?:\\.|[^"\\])*)/.exec(rawArgs);
    const q = qMatch ? decodePartialJsonString(qMatch[1]).trim() : '';
    return q ? `正在搜索「${q.slice(0, 24)}」…` : '正在搜索网页…';
  }
  if (lower === 'web_fetch') {
    return '正在精读网页内容…';
  }
  if (lower === 'js_eval') {
    return '正在准备并执行计算脚本…';
  }
  if (lower === 'local_rag_search' || lower === 'rag_search') {
    return '正在检索知识库…';
  }
  if (lower === 'memory_hub' || lower === 'local_memory_search') {
    return '正在查阅本地记忆…';
  }
  return `正在准备调用 ${toolName}…`;
}

function extractHttpUrlsFromText(text: string): string[] {
  if (!text) return [];
  const matches = text.match(/https?:\/\/[^\s<>"{}|\\^`\[\]]+/gi);
  if (!matches) return [];
  return matches.map((u) => u.replace(/[),.;:!?'"\]）」。，；：！？]+$/g, '')).filter(Boolean);
}

function extractMessagePlainText(msg: AgentMessage): string {
  if (typeof msg.content === 'string') return msg.content;
  if (!Array.isArray(msg.content)) return '';
  return msg.content
    .filter((p): p is { type: 'text'; text: string } => p.type === 'text' && typeof p.text === 'string')
    .map((p) => p.text)
    .join('\n');
}

function cloneAndBoundSnapshot(snapshot: AgentRunSnapshot): AgentRunSnapshot {
  let estimatedStepChars = snapshot.streamingArtifactDraft?.code?.length ?? 0;
  const copy: AgentRunSnapshot = {
    ...snapshot,
    steps: snapshot.steps.map((s) => {
      const clippedArgs = clipStepText(s.argsRaw);
      const clippedResult = clipStepText(s.resultRaw);
      const clippedDetail = clipStepText(s.detail, 4000);
      estimatedStepChars +=
        (clippedArgs?.length ?? 0) +
        (clippedResult?.length ?? 0) +
        (clippedDetail?.length ?? 0) +
        (s.title?.length ?? 0);
      return {
        ...s,
        argsRaw: clippedArgs,
        resultRaw: clippedResult,
        ...(s.detail && s.detail.length > 4000 ? { rawDetailLength: s.detail.length } : {}),
        detail: clippedDetail,
        citations: s.citations ? s.citations.map((c) => ({ ...c })) : undefined,
        subSteps: s.subSteps ? s.subSteps.map((sub) => ({ ...sub })) : undefined,
      };
    }),
    citations: [...snapshot.citations],
    artifacts: [...snapshot.artifacts],
    ...(Array.isArray(snapshot.contentParts)
      ? { contentParts: snapshot.contentParts.map((part) => ({ ...part })) }
      : {}),
    pendingApproval: snapshot.pendingApproval ? { ...snapshot.pendingApproval } : null,
    pendingQuestion: snapshot.pendingQuestion ? { ...snapshot.pendingQuestion } : null,
    todos: snapshot.todos ? [...snapshot.todos] : undefined,
    usage: { ...snapshot.usage },
  };

  if (
    estimatedStepChars > Math.floor(MAX_SNAPSHOT_JSON_BYTES / 4) &&
    JSON.stringify(copy).length > MAX_SNAPSHOT_JSON_BYTES
  ) {
    for (let i = 0; i < copy.steps.length - 1; i += 1) {
      copy.steps[i].argsRaw = undefined;
      copy.steps[i].resultRaw = undefined;
      if (JSON.stringify(copy).length <= MAX_SNAPSHOT_JSON_BYTES) break;
    }
  }
  return copy;
}

function extractUsageTokens(rawUsage: unknown): {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  cachedTokens?: number;
} | null {
  if (!rawUsage || typeof rawUsage !== 'object') return null;
  const u = rawUsage as Record<string, unknown>;
  const promptTokens = Number(u.prompt_tokens ?? u.input_tokens ?? u.promptTokenCount ?? 0);
  const completionTokens = Number(u.completion_tokens ?? u.output_tokens ?? u.candidatesTokenCount ?? 0);
  const totalTokens = Number(u.total_tokens ?? u.totalTokenCount ?? promptTokens + completionTokens);
  const promptDetails =
    u.prompt_tokens_details && typeof u.prompt_tokens_details === 'object'
      ? (u.prompt_tokens_details as Record<string, unknown>)
      : null;
  const cachedTokensRaw =
    promptDetails?.cached_tokens ?? u.cache_read_input_tokens ?? u.cachedContentTokenCount;
  const cachedTokens = typeof cachedTokensRaw === 'number' ? cachedTokensRaw : undefined;
  if (promptTokens <= 0 && completionTokens <= 0 && totalTokens <= 0) return null;
  return {
    promptTokens: Math.max(0, promptTokens),
    completionTokens: Math.max(0, completionTokens),
    totalTokens: Math.max(0, totalTokens),
    cachedTokens,
  };
}

function detectErrorCode(err: unknown): string | undefined {
  if (err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string') {
    return (err as { code: string }).code;
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (/(?:context[_ ]length[_ ]exceeded|maximum context length|too many tokens)/i.test(msg)) {
    return 'CONTEXT_WINDOW_EXCEEDED';
  }
  return undefined;
}

export class UniversalAgentLoop implements AgentLoopService {
  public readonly contractVersion = 1 as const;
  public readonly id = 'loop.universal-react';
  private readonly transport: AgentTransportService;
  private readonly approvals: ApprovalCoordinator;
  private readonly questions: QuestionCoordinator;
  private readonly tokenTracker: TokenCalibrationTracker;
  private readonly hooks?: AgentHookDispatcher;

  constructor(options: UniversalAgentLoopOptions) {
    this.transport = options.transport;
    this.approvals = options.approvalCoordinator ?? new ApprovalCoordinator();
    this.questions = options.questionCoordinator ?? new QuestionCoordinator();
    this.tokenTracker = options.tokenTracker ?? new TokenCalibrationTracker();
    this.hooks = options.hooks;
  }

  public getApprovalCoordinator(): ApprovalCoordinator {
    return this.approvals;
  }

  public getQuestionCoordinator(): QuestionCoordinator {
    return this.questions;
  }

  public async run(
    input: AgentLoopRunInput,
    callbacks?: UniversalAgentLoopCallbacks,
  ): Promise<AgentLoopRunResult> {
    const activeHooks = input.hooks ?? this.hooks;
    const turn = input.turn ?? 1;

    const runAbort = new AbortController();
    const onParentAbort = () => {
      runAbort.abort(input.signal.reason ?? { kind: 'parent' });
      this.approvals.cancelForRun(input.runId);
    };
    if (input.signal.aborted) {
      onParentAbort();
    } else {
      input.signal.addEventListener('abort', onParentAbort, { once: true });
    }

    const isRunActive = () =>
      !runAbort.signal.aborted && (!input.isActive || input.isActive());

    const guard = new LoopGuardController({
      maxSteps: input.profile.maxSteps,
      maxToolCalls: input.profile.maxToolCalls,
      maxRunTokens: input.maxRunTokens ?? 150_000,
      wallClockTimeoutMs: input.wallClockTimeoutMs ?? 180_000,
    });

    const nowIso = () => new Date().toISOString();
    const resumeBase = !input.initialSnapshot && input.resumeFromRun
      ? cloneAndBoundSnapshot(input.resumeFromRun)
      : null;
    const resumedCompletedSteps = resumeBase
      ? resumeBase.steps
          .filter((s) => s.status === 'completed')
          .map((s, idx) => ({ ...s, index: idx }))
      : [];
    const resolvedVersionIndex =
      typeof input.versionIndex === 'number' && input.versionIndex > 0
        ? input.versionIndex
        : input.initialSnapshot?.versionIndex ?? resumeBase?.versionIndex;

    const snapshot: AgentRunSnapshot = input.initialSnapshot
      ? cloneAndBoundSnapshot({
          ...input.initialSnapshot,
          ...(resolvedVersionIndex !== undefined ? { versionIndex: resolvedVersionIndex } : {}),
        })
      : resumeBase
        ? {
            ...resumeBase,
            id: input.runId,
            space: input.space,
            threadId: input.threadId,
            messageId: input.messageId,
            generationId: input.generationId,
            ...(resolvedVersionIndex !== undefined ? { versionIndex: resolvedVersionIndex } : {}),
            profileId: input.profile.id,
            contextMode: input.contextMode,
            status: 'running',
            steps: resumedCompletedSteps,
            pendingApproval: null,
            pendingQuestion: null,
            interrupted: undefined,
            abortedReason: undefined,
            cancelCause: undefined,
            errorMessage: undefined,
            completedAt: undefined,
            usage: {
              promptTokens: 0,
              completionTokens: 0,
              totalTokens: 0,
              cachedTokens: 0,
              stepsCount: 0,
            },
            createdAt: nowIso(),
            updatedAt: nowIso(),
          }
        : {
            id: input.runId,
            schemaVersion: 1,
            space: input.space,
            threadId: input.threadId,
            messageId: input.messageId,
            generationId: input.generationId,
            ...(resolvedVersionIndex !== undefined ? { versionIndex: resolvedVersionIndex } : {}),
            profileId: input.profile.id,
            contextMode: input.contextMode,
            status: 'running',
            taintLevel: 0,
            steps: [],
            citations: [],
            artifacts: [],
            contentParts: [],
            pendingApproval: null,
            usage: {
              promptTokens: 0,
              completionTokens: 0,
              totalTokens: 0,
              cachedTokens: 0,
              stepsCount: 0,
            },
            createdAt: nowIso(),
            updatedAt: nowIso(),
          };

    const messages: AgentMessage[] = [...input.messages];
    if (resumeBase && (resumedCompletedSteps.length > 0 || (resumeBase.todos?.length ?? 0) > 0)) {
      const stepLines = resumedCompletedSteps
        .slice(-12)
        .map((s, idx) => `${idx + 1}. [${s.kind}] ${s.title}${s.detail ? ` (${s.detail.slice(0, 120)})` : ''}`);
      const todoLines = (resumeBase.todos ?? []).map(
        (t) => `- [${t.status}] ${t.content}`,
      );
      messages.push({
        id: `resume_${input.runId}`,
        role: 'user',
        isInternalReminder: true,
        timestamp: Date.now(),
        content: [
          '<system-reminder>',
          '当前任务正从上一次中断处恢复继续执行，请勿重复执行已完成步骤，直接顺着未完成目标推进：',
          ...(stepLines.length > 0 ? ['已完成步骤：', ...stepLines] : []),
          ...(todoLines.length > 0 ? ['任务清单状态：', ...todoLines] : []),
          '</system-reminder>',
        ].join('\n'),
      });
    }
    const trustedUrls = new Set<string>(input.trustedUserUrls ?? []);
    for (const msg of input.messages) {
      if (msg.role === 'user' && !msg.isInternalReminder) {
        for (const u of extractHttpUrlsFromText(extractMessagePlainText(msg))) {
          trustedUrls.add(u);
        }
      }
    }
    const activeGrants = [...(input.grants ?? [])];
    const citationIds = new Set<string>(snapshot.citations.map((c) => c.id));
    const runSecret = input.runSecret ?? `sec_${input.runId}_${Date.now()}`;

    const emitSnapshot = async () => {
      if (input.isActive && !input.isActive()) return;
      snapshot.updatedAt = nowIso();
      const boundedSnapshot = cloneAndBoundSnapshot(snapshot);
      activeHooks?.emit('run:snapshot', { snapshot: boundedSnapshot });
      if (input.onSnapshot) {
        await input.onSnapshot(boundedSnapshot);
      }
    };

    const addCitations = (items?: AgentCitation[]) => {
      if (!items || items.length === 0) return;
      for (const c of items) {
        if (c.url) trustedUrls.add(c.url);
        if (!citationIds.has(c.id)) {
          citationIds.add(c.id);
          snapshot.citations.push(c);
        }
      }
    };

    let finalAnswerText = '';
    let finalThinkingText = '';
    let finalThinkingSignature: string | undefined;
    let pendingNudge: string | undefined;
    let forceConvergeNext = false;
    let convergenceGraceRetryUsed = false;
    let streamedPrefixOnAbort = '';

    const recordSteeringSteps = async (steered: AgentMessage[]) => {
      if (steered.length === 0) return;
      for (const msg of steered) {
        const text = extractMessagePlainText(msg).trim();
        if (!text) continue;
        snapshot.steps.push({
          id: `step_steer_${snapshot.steps.length}_${msg.id}`,
          index: snapshot.steps.length,
          kind: 'steering',
          status: 'completed',
          title: '中途补充指令',
          detail: text,
          startedAt: nowIso(),
          completedAt: nowIso(),
        });
      }
      await emitSnapshot();
    };

    const unsubTodos = activeHooks?.on?.('run:todos_updated', ({ runId, todos }: { runId: string; todos: AgentTodoItem[] }) => {
      if (runId === input.runId) {
        snapshot.todos = todos;
        void emitSnapshot();
      }
    });

    const unsubQuestionReq = activeHooks?.on?.('run:question_requested', ({ question }: { question: AgentQuestionRequest }) => {
      if (question.runId === input.runId) {
        snapshot.pendingQuestion = question;
        void emitSnapshot();
      }
    });

    const unsubQuestionRes = activeHooks?.on?.('run:question_resolved', ({ runId }: { runId: string }) => {
      if (runId === input.runId) {
        snapshot.pendingQuestion = null;
        void emitSnapshot();
      }
    });

    try {
      // 崩溃一致性恢复检查：若存在未完成写意图，绝不盲目重放，直接通知模型先核实
      if (input.intentStore) {
        const pendingIntents = await input.intentStore.listPendingIntents(input.runId);
        for (const intent of pendingIntents) {
          await input.intentStore.markUnknown(input.runId, intent.callId);
          messages.push(
            buildRecoveryToolMessage({
              callId: intent.callId,
              toolName: intent.toolId,
              phase: 'outcome_unknown',
            }),
          );
        }
      }

      for (let stepIdx = 0; ; stepIdx += 1) {
        if (!isRunActive()) {
          throw createAbortError('任务已被取消');
        }

        if (stepIdx > 0 && input.waitWhilePaused) {
          guard.pauseClock();
          try {
            await input.waitWhilePaused(runAbort.signal);
          } finally {
            guard.resumeClock();
          }
          if (!isRunActive()) {
            throw createAbortError('暂停恢复检查时任务已被取消');
          }
        }

        if (stepIdx > 0 && input.claimNextStepMessages) {
          const steered = input.claimNextStepMessages();
          if (steered.length > 0) {
            messages.push(...steered);
            await recordSteeringSteps(steered);
          }
        }

        // pre-step 扩展点：允许压缩插件、重复调用清理器与上下文注入介入
        if (activeHooks) {
          const preDecision = await activeHooks.waterfall(
            'agent/pre-step',
            {
              runId: input.runId,
              turn,
              step: stepIdx,
              space: input.space,
              messages: [...messages],
              signal: runAbort.signal,
            },
            async () => ({ kind: 'enter', messages: [] }),
          );
          if (!isRunActive()) {
            throw createAbortError('pre-step 阶段任务已被取消');
          }
          if (preDecision.kind === 'reject') {
            snapshot.status = 'completed';
            snapshot.completedAt = nowIso();
            await emitSnapshot();
            break;
          }
          if (preDecision.startsRequestSeries) {
            messages.splice(0, messages.length, ...preDecision.messages);
          } else if (preDecision.messages.length > 0) {
            messages.push(...preDecision.messages);
          }
        }

        const stepEval = guard.beginStep(stepIdx);
        if (stepEval.budgetWarning) {
          input.onBudgetWarning?.(stepEval.budgetWarning);
        }

        const allowTools = !forceConvergeNext && stepEval.allowTools;
        // 关键 KV Cache 保护：收敛时严禁清空 toolDefs！保持输入的全量工具声明不变，确保请求头部 Token 序列完全对齐
        const toolDefs = input.tools.map((t) => ({
          name: t.name,
          description: t.description,
          parameters: zodSchemaToJsonSchema(t.inputSchema),
        }));
        snapshot.toolSetHash = computeToolSetHash(toolDefs);

        // 保持头部 systemPrompt 在循环期间逐字节稳定（保护 Provider KV Cache），收敛提示改为尾部瞬态消息注入
        const convergenceReminder = !allowTools
          ? '【系统收敛拦截】已达推演步数或时间上限，工具调用已被禁用，请综合前序推演结果直接输出最终答复，严禁再次发起任何工具调用。若用户要求交互卡片/图表且尚未通过工具创建成功，请在正文中直接输出完整闭合的 ```html <!DOCTYPE html> ... ```（或 ```svg）自包含代码块，禁止空口描述卡片已生成。'
          : undefined;
        const effectiveNudge = convergenceReminder ?? stepEval.systemNudge ?? pendingNudge;
        pendingNudge = undefined;
        const baseSystemPrompt = input.systemPrompt;
        const stepRequestMessages = effectiveNudge
          ? [
              ...messages,
              {
                id: `nudge_${input.runId}_${stepIdx}`,
                role: 'user' as const,
                content: `<system-reminder>\n[执行收敛指引]\n${effectiveNudge}\n</system-reminder>`,
                isInternalReminder: true,
                timestamp: Date.now(),
              },
            ]
          : messages;

        // request 控制参数扩展点（严禁在此篡改模型与通道路由）
        let controls: RequestControlPatch = {
          modelId: input.modelId,
          baseUrl: input.baseUrl,
          thinkingBudget: input.thinkingBudget,
          thinkingDisabled: input.thinkingDisabled,
          maxOutputTokens: input.maxOutputTokens,
          temperature: input.temperature,
          systemPromptOverride: baseSystemPrompt,
        };
        if (activeHooks) {
          controls = await activeHooks.waterfall(
            'agent/request',
            {
              runId: input.runId,
              turn,
              step: stepIdx,
              modelId: input.modelId,
              baseUrl: input.baseUrl,
              controls: { ...controls },
              signal: runAbort.signal,
            },
            async () => controls,
          );
          if (
            (controls.modelId && controls.modelId !== input.modelId) ||
            (controls.baseUrl && controls.baseUrl !== input.baseUrl)
          ) {
            throw new Error('agent/request 钩子严禁篡改既定模型或端点路由');
          }
          if (!isRunActive()) {
            throw createAbortError('请求准备阶段任务已被取消');
          }
        }

        const effectiveSystemPrompt = controls.systemPromptOverride ?? baseSystemPrompt;
        const modelKey = `${input.baseUrl}:${input.modelId}`;
        const rawEst = estimateAgentRequestTokens({
          systemPrompt: effectiveSystemPrompt,
          tools: toolDefs,
          messages: stepRequestMessages,
          attachments: input.attachments,
        });
        const calibratedEst = this.tokenTracker.applyCalibration(rawEst.totalInputTokens, modelKey);

        streamedPrefixOnAbort = '';
        let stepResetEmitted = false;
        let stepPreservedPrefix = false;
        const triggerAnswerResetForTools = (
          intermediateText: string,
          options?: { preserveVisiblePrefix?: boolean },
        ) => {
          streamedPrefixOnAbort = '';
          if (stepResetEmitted) {
            if (options?.preserveVisiblePrefix && !stepPreservedPrefix) {
              stepPreservedPrefix = true;
              input.onAnswerResetForTools?.(intermediateText, stepIdx, { preserveVisiblePrefix: true });
            }
            return;
          }
          stepResetEmitted = true;
          stepPreservedPrefix = Boolean(options?.preserveVisiblePrefix);
          callbacks?.onTurnResetToTools?.(intermediateText);
          input.onAnswerResetForTools?.(intermediateText, stepIdx, options);
        };

        const turnResult = await this.streamTurnWithRetry({
          input,
          turn,
          controls,
          systemPrompt: effectiveSystemPrompt,
          messages: stepRequestMessages,
          toolDefs,
          attachments: input.attachments,
          signal: runAbort.signal,
          isActive: isRunActive,
          stepIdx,
          snapshot,
          hooks: activeHooks,
          addCitations,
          emitSnapshot,
          onPartialText: (txt) => {
            streamedPrefixOnAbort = txt;
          },
          onResetForTools: triggerAnswerResetForTools,
        });

        snapshot.usage.stepsCount += 1;
        if (turnResult.thinkingText) {
          finalThinkingText = finalThinkingText
            ? `${finalThinkingText}\n${turnResult.thinkingText}`
            : turnResult.thinkingText;
        }
        if (turnResult.thinkingSignature) {
          finalThinkingSignature = turnResult.thinkingSignature;
        }

        if (turnResult.usage) {
          snapshot.usage.promptTokens += turnResult.usage.promptTokens;
          snapshot.usage.completionTokens += turnResult.usage.completionTokens;
          snapshot.usage.totalTokens += turnResult.usage.totalTokens;
          if (turnResult.usage.cachedTokens != null) {
            snapshot.usage.cachedTokens =
              (snapshot.usage.cachedTokens ?? 0) + turnResult.usage.cachedTokens;
          }
          const rec = guard.recordTokenUsage(turnResult.usage.totalTokens);
          if (rec.warning) input.onBudgetWarning?.(rec.warning);
          this.tokenTracker.recordObservedUsage(
            modelKey,
            rawEst.totalInputTokens,
            turnResult.usage.promptTokens,
          );
        } else {
          const fallbackTokens = calibratedEst + Math.ceil(turnResult.answerText.length / 2);
          const rec = guard.recordTokenUsage(fallbackTokens);
          if (rec.warning) input.onBudgetWarning?.(rec.warning);
        }

        if (!isRunActive()) {
          throw createAbortError('任务在流结束时已被终止');
        }

        // 以 toolCalls 数量而非 finish_reason 作为唯一进入工具阶段的依据（兼容非标中转）
        const shouldExecuteTools = allowTools && turnResult.toolCalls.length > 0;
        if (!shouldExecuteTools) {
          // 若处于收敛阶段但模型依然强行吐出 toolCalls 且正文过短/为空
          if (!allowTools && turnResult.toolCalls.length > 0 && turnResult.answerText.trim().length < 20) {
            if (!convergenceGraceRetryUsed) {
              convergenceGraceRetryUsed = true;
              // 关键修复 1：为并发的每一个 tool_call_id 分别合成本地拒绝回执，彻底杜绝 400 协议缺失报错
              messages.push({
                id: `asst_conv_${input.runId}_${stepIdx}`,
                role: 'assistant',
                content: turnResult.answerText || '',
                toolCalls: turnResult.toolCalls,
              });
              for (const call of turnResult.toolCalls) {
                messages.push({
                  id: `tool_reject_${call.id}`,
                  role: 'tool',
                  toolCallId: call.id,
                  content: '【系统收敛拦截】已达推演步数上限，工具调用已安全禁用，请严格基于已有观察直接输出最终答复；若用户要求交互卡片或图表且尚未成功创建，请在正文中直接输出完整闭合的 ```html <!DOCTYPE html> ... ```（或 ```svg）代码块交付。',
                });
              }
              // 关键修复 2：前缀 100% 缓存命中，追加最后 1 次无工具开销的尾部收敛生成
              continue;
            }
            // 二次硬熔断：若重试后仍无正文，严禁泄露 reasoning_content，采用安全降级答案
            turnResult.answerText = '已完成任务推演，但受步骤上限约束未能生成更进一步文本。以上为已收集到的所有信息。';
          }
          const midSteered = input.claimNextStepMessages?.() ?? [];
          if (midSteered.length > 0) {
            if (turnResult.answerText.trim()) {
              triggerAnswerResetForTools(turnResult.answerText);
              snapshot.steps.push({
                id: `step_note_${stepIdx}`,
                index: snapshot.steps.length,
                kind: 'note',
                status: 'completed',
                title: '阶段说明',
                detail: turnResult.answerText.trim(),
                startedAt: nowIso(),
                completedAt: nowIso(),
              });
            }
            if (turnResult.answerText) {
              messages.push({
                id: `asst_${input.runId}_${stepIdx}`,
                role: 'assistant',
                content: turnResult.answerText,
              });
            }
            messages.push(...midSteered);
            await recordSteeringSteps(midSteered);
            continue;
          }

          if (activeHooks) {
            await activeHooks.serial('agent/turn-stopping', {
              runId: input.runId,
              turn,
              space: input.space,
              signal: runAbort.signal,
            });
            const afterStopSteered = input.claimNextStepMessages?.() ?? [];
            if (afterStopSteered.length > 0) {
              if (turnResult.answerText.trim()) {
                triggerAnswerResetForTools(turnResult.answerText);
                snapshot.steps.push({
                  id: `step_note_${stepIdx}`,
                  index: snapshot.steps.length,
                  kind: 'note',
                  status: 'completed',
                  title: '阶段说明',
                  detail: turnResult.answerText.trim(),
                  startedAt: nowIso(),
                  completedAt: nowIso(),
                });
              }
              if (turnResult.answerText) {
                messages.push({
                  id: `asst_${input.runId}_${stepIdx}`,
                  role: 'assistant',
                  content: turnResult.answerText,
                });
              }
              messages.push(...afterStopSteered);
              await recordSteeringSteps(afterStopSteered);
              continue;
            }
          }

          if (turnResult.thinkingText && turnResult.thinkingText.trim()) {
            const trimmedThinking = turnResult.thinkingText.trim();
            const existingThinkStep = turnResult.committedThinkingStep
              ? snapshot.steps.find((s) => s.id === `step_think_${stepIdx}`)
              : undefined;
            if (existingThinkStep) {
              existingThinkStep.detail = trimmedThinking;
            } else {
              snapshot.steps.push({
                id: `step_think_${stepIdx}`,
                index: snapshot.steps.length,
                kind: 'thinking',
                status: 'completed',
                title: '思考过程',
                detail: trimmedThinking,
                startedAt: nowIso(),
                completedAt: nowIso(),
              });
            }
          }

          if (Array.isArray(snapshot.contentParts) && snapshot.contentParts.length > 0) {
            const finalTrimmed = turnResult.answerText.trim();
            if (finalTrimmed) {
              snapshot.contentParts.push({
                kind: 'text',
                id: `part_text_final_${stepIdx}`,
                text: finalTrimmed,
                stepIndex: stepIdx,
              });
            }
            finalAnswerText = snapshot.contentParts
              .filter((p): p is Extract<(typeof snapshot.contentParts)[number], { kind: 'text' }> => p.kind === 'text' && Boolean(p.text.trim()))
              .map((p) => p.text.trim())
              .join('\n\n');
          } else {
            finalAnswerText = turnResult.answerText;
          }
          snapshot.status = 'completed';
          snapshot.completedAt = nowIso();
          await emitSnapshot();
          break;
        }

        if (turnResult.thinkingText && turnResult.thinkingText.trim()) {
          const trimmedThinking = turnResult.thinkingText.trim();
          const existingThinkStep = turnResult.committedThinkingStep
            ? snapshot.steps.find((s) => s.id === `step_think_${stepIdx}`)
            : undefined;
          if (existingThinkStep) {
            existingThinkStep.detail = trimmedThinking;
          } else {
            snapshot.steps.push({
              id: `step_think_${stepIdx}`,
              index: snapshot.steps.length,
              kind: 'thinking',
              status: 'completed',
              title: '思考过程',
              detail: trimmedThinking,
              startedAt: nowIso(),
              completedAt: nowIso(),
            });
          }
        }

        const hasArtifactCreateCall = turnResult.toolCalls.some((tc) => tc.name === 'artifact_create');
        if (turnResult.answerText.trim()) {
          if (hasArtifactCreateCall) {
            if (!Array.isArray(snapshot.contentParts)) {
              snapshot.contentParts = [];
            }
            const preTextId = `part_text_${stepIdx}`;
            const existingTextPart = snapshot.contentParts.find(
              (p): p is Extract<(typeof snapshot.contentParts)[number], { kind: 'text' }> =>
                p.kind === 'text' && p.id === preTextId,
            );
            if (existingTextPart) {
              existingTextPart.text = turnResult.answerText.trim();
            } else {
              // Insert before the first artifact part of this step if already pre-created during streaming
              const firstStepArtIdx = snapshot.contentParts.findIndex(
                (p) => p.kind === 'artifact' && p.stepIndex === stepIdx,
              );
              const textPart = {
                kind: 'text' as const,
                id: preTextId,
                text: turnResult.answerText.trim(),
                stepIndex: stepIdx,
              };
              if (firstStepArtIdx >= 0) {
                snapshot.contentParts.splice(firstStepArtIdx, 0, textPart);
              } else {
                snapshot.contentParts.push(textPart);
              }
            }
            triggerAnswerResetForTools(turnResult.answerText, { preserveVisiblePrefix: true });
          } else {
            triggerAnswerResetForTools(turnResult.answerText);
            snapshot.steps.push({
              id: `step_note_${stepIdx}`,
              index: snapshot.steps.length,
              kind: 'note',
              status: 'completed',
              title: '推演过程说明',
              detail: turnResult.answerText.trim(),
              startedAt: nowIso(),
              completedAt: nowIso(),
            });
          }
        }

        const assistantParts: AgentContentPart[] = [];
        if (turnResult.thinkingText) {
          assistantParts.push({
            type: 'thinking',
            thinking: turnResult.thinkingText,
            signature: turnResult.thinkingSignature,
          });
        }
        if (turnResult.answerText) {
          assistantParts.push({ type: 'text', text: turnResult.answerText });
        }
        for (const st of turnResult.serverParts) {
          assistantParts.push(st);
        }
        for (const tc of turnResult.toolCalls) {
          assistantParts.push({ type: 'tool_call', toolCall: tc });
        }

        messages.push({
          id: `asst_${input.runId}_${stepIdx}`,
          role: 'assistant',
          content: assistantParts,
          toolCalls: turnResult.toolCalls,
        });

        const toolByName = new Map<string, AgentToolSpec<any>>(
          input.tools.map((t) => [t.name, t]),
        );

        const stepIndicesByCallId = new Map<string, number>();
        for (const tc of turnResult.toolCalls) {
          const spec = toolByName.get(tc.name);
          const existingPos = turnResult.precreatedStepPosByCallId.get(tc.id);
          if (existingPos !== undefined && snapshot.steps[existingPos]) {
            const existingStep = snapshot.steps[existingPos];
            existingStep.id = `step_${stepIdx}_${tc.id}`;
            existingStep.status = 'running';
            existingStep.toolId = spec?.id;
            existingStep.toolName = tc.name;
            existingStep.callId = tc.id;
            existingStep.argsRaw = tc.arguments;
            stepIndicesByCallId.set(tc.id, existingPos);
          } else {
            const stepEntry: AgentStep = {
              id: `step_${stepIdx}_${tc.id}`,
              index: snapshot.steps.length,
              kind: 'tool_call',
              status: 'running',
              title: spec ? `准备调用 ${spec.name}` : `调用未知工具 ${tc.name}`,
              toolId: spec?.id,
              toolName: tc.name,
              callId: tc.id,
              argsRaw: tc.arguments,
              startedAt: nowIso(),
            };
            stepIndicesByCallId.set(tc.id, snapshot.steps.length);
            snapshot.steps.push(stepEntry);
          }
        }
        await emitSnapshot();

        const batchResult = await executeToolBatch({
          toolCalls: turnResult.toolCalls,
          toolByName,
          stepIdx,
          input,
          guard,
          snapshot,
          stepIndicesByCallId,
          trustedUrls,
          activeGrants,
          runSecret,
          runSignal: runAbort.signal,
          isRunActive,
          hooks: activeHooks,
          approvals: this.approvals,
          addCitations,
          emitSnapshot,
        });

        messages.push(...batchResult.toolMessages);
        if (batchResult.additionalContexts.length > 0) {
          messages.push(...batchResult.additionalContexts);
        }
        if (batchResult.forceConverge) {
          forceConvergeNext = true;
        }
        if (batchResult.aborted) {
          throw createAbortError('工具执行阶段任务已终止');
        }

        const progressEval = guard.evaluateStepProgress(batchResult.outcomes);
        if (progressEval.stagnant) {
          forceConvergeNext = true;
          pendingNudge = progressEval.systemNudge;
        }
        snapshot.streamingArtifactDraft = null;
        await emitSnapshot();
      }
    } catch (err) {
      if (isAbortError(err) || runAbort.signal.aborted || (input.isActive && !input.isActive())) {
        if (streamedPrefixOnAbort.trim().length > 0) {
          finalAnswerText = streamedPrefixOnAbort;
          snapshot.interrupted = true;
          messages.push({
            id: `asst_interrupted_${input.runId}_${snapshot.usage.stepsCount}`,
            role: 'assistant',
            content: streamedPrefixOnAbort,
            interrupted: true,
          });
        }
        snapshot.status = 'aborted';
        snapshot.streamingArtifactDraft = null;
        snapshot.cancelCause = normalizeCancelCause(
          runAbort.signal.reason,
          err instanceof Error ? err.message : undefined,
        );
        snapshot.abortedReason =
          typeof runAbort.signal.reason === 'string'
            ? runAbort.signal.reason
            : snapshot.cancelCause.kind;
        snapshot.pendingApproval = null;
        for (const s of snapshot.steps) {
          if (s.status === 'running' || s.status === 'waiting_approval' || s.status === 'pending') {
            s.status = 'aborted';
            s.completedAt = nowIso();
          }
        }
        snapshot.completedAt = nowIso();
        await emitSnapshot();
      } else {
        snapshot.status = 'failed';
        snapshot.streamingArtifactDraft = null;
        snapshot.errorMessage = err instanceof Error ? err.message : String(err);
        snapshot.pendingApproval = null;
        for (const s of snapshot.steps) {
          if (s.status === 'running' || s.status === 'waiting_approval' || s.status === 'pending') {
            s.status = 'failed';
            s.errorMessage = s.errorMessage ?? (err instanceof Error ? err.message : '执行异常中断');
            s.completedAt = nowIso();
          }
        }
        snapshot.completedAt = nowIso();
        await emitSnapshot();
      }
    } finally {
      unsubTodos?.();
      unsubQuestionReq?.();
      unsubQuestionRes?.();
      input.signal.removeEventListener('abort', onParentAbort);
      this.approvals.cancelForRun(input.runId);
      if (!runAbort.signal.aborted) {
        runAbort.abort({ kind: 'parent' });
      }
    }

    return {
      snapshot: cloneAndBoundSnapshot(snapshot),
      finalAnswerText,
      finalThinkingText,
      finalThinkingSignature,
      messages,
    };
  }

  private async streamTurnWithRetry(params: {
    input: AgentLoopRunInput;
    turn: number;
    controls: RequestControlPatch;
    systemPrompt?: string;
    messages: AgentMessage[];
    toolDefs: Array<{ name: string; description: string; parameters: Record<string, unknown> }>;
    attachments?: AgentLoopRunInput['attachments'];
    signal: AbortSignal;
    isActive: () => boolean;
    stepIdx: number;
    snapshot: AgentRunSnapshot;
    hooks?: AgentHookDispatcher;
    addCitations: (items?: AgentCitation[]) => void;
    emitSnapshot: () => Promise<void>;
    onPartialText: (text: string) => void;
    onResetForTools?: (intermediateText: string, options?: { preserveVisiblePrefix?: boolean }) => void;
  }): Promise<{
    answerText: string;
    thinkingText: string;
    thinkingSignature?: string;
    toolCalls: AgentToolCall[];
    serverParts: AgentContentPart[];
    usage: ReturnType<typeof extractUsageTokens>;
    committedThinkingStep: boolean;
    precreatedStepPosByCallId: Map<string, number>;
  }> {
    const maxAttempts = 1 + TRANSIENT_RETRY_DELAYS_MS.length;
    let hookRetriesUsed = 0;

    for (let attempt = 0; ; attempt += 1) {
      const stepCountAtAttemptStart = params.snapshot.steps.length;
      const contentPartsCountAtAttemptStart = params.snapshot.contentParts?.length ?? 0;
      let receivedAnyByte = false;
      let hasStartedToolsInAttempt = false;
      let committedStreamThinkingStep = false;
      let finishReason: string | undefined;
      const answerChunks: string[] = [];
      const thinkingChunks: string[] = [];
      const signatureChunks: string[] = [];
      const toolCallsByIdx = new Map<number, { id: string; name: string; argChunks: string[] }>();
      const streamStepPosByIdx = new Map<number, number>();
      const streamArtifactPartIdByIdx = new Map<number, string>();
      const completeCalls: AgentToolCall[] = [];
      const completeStepPos: number[] = [];
      const seenCallIds = new Set<string>();
      const serverParts: AgentContentPart[] = [];
      const serverStepPos = new Map<string, number>();
      let lastDraftEmitAt = 0;
      let lastStreamStepEmitAt = 0;
      let usage: ReturnType<typeof extractUsageTokens> = null;
      let streamErrorMsg: string | null = null;
      let nextAutoIdx = 0;

      const ensureInlineArtifactCreatePart = (slotKey: number, callId: string): string => {
        if (!Array.isArray(params.snapshot.contentParts)) {
          params.snapshot.contentParts = [];
        }
        const parts = params.snapshot.contentParts;
        const preText = answerChunks.join('').trim();
        const preTextId = `part_text_${params.stepIdx}`;
        if (preText && !parts.some((p) => p.kind === 'text' && p.id === preTextId)) {
          parts.push({
            kind: 'text',
            id: preTextId,
            text: preText,
            stepIndex: params.stepIdx,
          });
        }
        let partId = streamArtifactPartIdByIdx.get(slotKey);
        if (!partId) {
          partId = `part_art_${params.stepIdx}_${slotKey}`;
          streamArtifactPartIdByIdx.set(slotKey, partId);
        }
        const existing = parts.find(
          (p): p is Extract<(typeof parts)[number], { kind: 'artifact' }> =>
            p.kind === 'artifact' && p.id === partId,
        );
        if (existing) {
          if (callId && !existing.callId) {
            existing.callId = callId;
          }
          return partId;
        }
        const nextOrder = parts.reduce(
          (max, p) => (p.kind === 'artifact' ? Math.max(max, p.order + 1) : max),
          0,
        );
        parts.push({
          kind: 'artifact',
          id: partId,
          callId: callId || `stream_${params.stepIdx}_${slotKey}`,
          order: nextOrder,
          stepIndex: params.stepIdx,
        });
        return partId;
      };

      const ensurePreToolThinkingCommitted = () => {
        if (committedStreamThinkingStep) return;
        const currentThinking = thinkingChunks.join('').trim();
        if (!currentThinking) return;
        committedStreamThinkingStep = true;
        const ts = new Date().toISOString();
        params.snapshot.steps.push({
          id: `step_think_${params.stepIdx}`,
          index: params.snapshot.steps.length,
          kind: 'thinking',
          status: 'completed',
          title: '思考过程',
          detail: currentThinking,
          startedAt: ts,
          completedAt: ts,
        });
      };

      const notifyToolTransitionIfNeeded = (toolName?: string) => {
        params.input.onToolCallActivity?.();
        const preserveVisiblePrefix = toolName === 'artifact_create';
        if (hasStartedToolsInAttempt) {
          if (preserveVisiblePrefix && answerChunks.length > 0) {
            params.onResetForTools?.(answerChunks.join(''), { preserveVisiblePrefix: true });
          }
          return;
        }
        hasStartedToolsInAttempt = true;
        if (answerChunks.length > 0) {
          params.onResetForTools?.(answerChunks.join(''), preserveVisiblePrefix ? { preserveVisiblePrefix: true } : undefined);
        }
      };

      const allocateId = (rawId: string | undefined, idx: number): string => {
        const base = rawId && rawId.trim() ? rawId.trim() : `tc_${params.stepIdx}_${idx}`;
        if (!seenCallIds.has(base)) {
          seenCallIds.add(base);
          return base;
        }
        const unique = `${base}_dup_${idx}`;
        seenCallIds.add(unique);
        return unique;
      };

      params.hooks?.emit('agent/assistant-stream', {
        runId: params.input.runId,
        stepIndex: params.stepIdx,
        phase: 'start',
      });

      let settledWithInterrupt = false;
      let onStreamAbort: (() => void) | null = null;
      const streamAbortPromise = new Promise<never>((_resolve, reject) => {
        onStreamAbort = () => {
          reject(createAbortError('流式传输被信号立即终止'));
        };
        if (params.signal.aborted) {
          onStreamAbort();
        } else {
          params.signal.addEventListener('abort', onStreamAbort, { once: true });
        }
      });
      streamAbortPromise.catch(() => undefined);

      try {
        const streamPromise = Promise.resolve(
          this.transport.streamAgentTurn(
            {
              apiKey: params.input.apiKey,
              baseUrl: params.input.baseUrl,
              modelId: params.input.modelId,
              providerProtocol: params.input.providerProtocol,
              systemPrompt: params.systemPrompt,
              messages: params.messages,
              tools: params.toolDefs.length > 0 ? params.toolDefs : undefined,
              nativeTools: params.input.nativeTools,
              attachments: params.attachments,
              providerCachePolicy: params.input.providerCachePolicy,
              thinkingBudget: params.controls.thinkingBudget,
              thinkingDisabled: params.controls.thinkingDisabled,
              maxOutputTokens: params.controls.maxOutputTokens,
              temperature: params.controls.temperature,
              signal: params.signal,
            },
            async (ev) => {
              if (!params.isActive()) return;
              receivedAnyByte = true;
              if (ev.type === 'answer_delta') {
                answerChunks.push(ev.text);
                if (!hasStartedToolsInAttempt) {
                  params.onPartialText(answerChunks.join(''));
                }
                params.input.onAnswerDelta?.(ev.text);
                params.hooks?.emit('agent/assistant-stream', {
                  runId: params.input.runId,
                  stepIndex: params.stepIdx,
                  phase: 'delta',
                  text: ev.text,
                });
              } else if (ev.type === 'thinking_delta' || ev.type === 'reasoning_delta') {
                thinkingChunks.push(ev.text);
                params.input.onThinkingDelta?.(ev.text);
              } else if (ev.type === 'thinking_signature') {
                signatureChunks.push(ev.signature);
                params.input.onThinkingSignature?.(ev.signature);
              } else if (ev.type === 'tool_call_delta') {
                const idx = typeof ev.index === 'number' ? ev.index : nextAutoIdx++;
                let rec = toolCallsByIdx.get(idx);
                if (!rec) {
                  rec = { id: ev.toolCallId ?? '', name: ev.name ?? '', argChunks: [] };
                  toolCallsByIdx.set(idx, rec);
                }
                if (ev.toolCallId && !rec.id) rec.id = ev.toolCallId;
                if (ev.name && !rec.name) rec.name = ev.name;
                if (ev.argumentsDelta) rec.argChunks.push(ev.argumentsDelta);
                notifyToolTransitionIfNeeded(rec.name);

                const isArtifactTool = rec.name === 'artifact_create' || rec.name === 'artifact_patch';
                const streamPartId =
                  rec.name === 'artifact_create'
                    ? ensureInlineArtifactCreatePart(idx, rec.id)
                    : undefined;
                const stepPosExisting = streamStepPosByIdx.get(idx);
                const now = Date.now();
                const shouldComputeDraft = isArtifactTool && now - lastDraftEmitAt >= 120;
                const shouldComputeStep = Boolean(
                  rec.name &&
                  (stepPosExisting === undefined || shouldComputeDraft || now - lastStreamStepEmitAt >= 120),
                );
                if (!shouldComputeDraft && !shouldComputeStep) {
                  return;
                }

                const rawJoined = rec.argChunks.join('');
                let didEmitDraftSnapshot = false;
                if (shouldComputeDraft) {
                  const draft = extractPartialArtifactDraft(rec.id, rec.name, rawJoined);
                  if (draft) {
                    params.snapshot.streamingArtifactDraft = streamPartId
                      ? { ...draft, partId: streamPartId }
                      : draft;
                    lastDraftEmitAt = now;
                    didEmitDraftSnapshot = true;
                    void params.emitSnapshot();
                  }
                }
                if (shouldComputeStep && rec.name) {
                  ensurePreToolThinkingCommitted();
                  const progressLabel = summarizeStreamingToolProgress(rec.name, rawJoined);
                  if (stepPosExisting === undefined) {
                    const stepPos = params.snapshot.steps.length;
                    streamStepPosByIdx.set(idx, stepPos);
                    const spec = params.input.tools.find((t) => t.name === rec!.name);
                    params.snapshot.steps.push({
                      id: `step_${params.stepIdx}_stream_${idx}`,
                      index: stepPos,
                      kind: 'tool_call',
                      status: 'running',
                      title: progressLabel,
                      detail: progressLabel,
                      toolId: spec?.id,
                      toolName: rec.name,
                      callId: rec.id || `stream_${params.stepIdx}_${idx}`,
                      argsRaw: rawJoined,
                      startedAt: new Date().toISOString(),
                    });
                    lastStreamStepEmitAt = now;
                    if (!didEmitDraftSnapshot) {
                      void params.emitSnapshot();
                    }
                  } else {
                    const stepRef = params.snapshot.steps[stepPosExisting];
                    if (stepRef) {
                      stepRef.argsRaw = rawJoined;
                      stepRef.detail = progressLabel;
                      stepRef.title = progressLabel;
                      if (rec.id) stepRef.callId = rec.id;
                    }
                    if (!didEmitDraftSnapshot && now - lastStreamStepEmitAt >= 120) {
                      lastStreamStepEmitAt = now;
                      void params.emitSnapshot();
                    }
                  }
                }
              } else if (ev.type === 'tool_call_complete') {
                notifyToolTransitionIfNeeded(ev.toolCall.name);
                ensurePreToolThinkingCommitted();
                const allocatedId = allocateId(ev.toolCall.id, completeCalls.length);
                if (ev.toolCall.name === 'artifact_create') {
                  ensureInlineArtifactCreatePart(completeCalls.length, allocatedId);
                }
                completeCalls.push({
                  ...ev.toolCall,
                  id: allocatedId,
                });
                const existingStreamPos = Array.from(streamStepPosByIdx.values()).find((pos) => {
                  const s = params.snapshot.steps[pos];
                  return s && s.callId === ev.toolCall.id && s.toolName === ev.toolCall.name;
                });
                if (existingStreamPos !== undefined) {
                  completeStepPos.push(existingStreamPos);
                  const s = params.snapshot.steps[existingStreamPos];
                  if (s) {
                    s.callId = allocatedId;
                    s.argsRaw = ev.toolCall.arguments;
                    const progressLabel = summarizeStreamingToolProgress(ev.toolCall.name, ev.toolCall.arguments);
                    s.detail = progressLabel;
                    s.title = progressLabel;
                  }
                } else {
                  const pos = params.snapshot.steps.length;
                  const spec = params.input.tools.find((t) => t.name === ev.toolCall.name);
                  const progressLabel = summarizeStreamingToolProgress(ev.toolCall.name, ev.toolCall.arguments);
                  params.snapshot.steps.push({
                    id: `step_${params.stepIdx}_${allocatedId}`,
                    index: pos,
                    kind: 'tool_call',
                    status: 'running',
                    title: progressLabel,
                    detail: progressLabel,
                    toolId: spec?.id,
                    toolName: ev.toolCall.name,
                    callId: allocatedId,
                    argsRaw: ev.toolCall.arguments,
                    startedAt: new Date().toISOString(),
                  });
                  completeStepPos.push(pos);
                  void params.emitSnapshot();
                }
              } else if (ev.type === 'server_tool_start') {
                params.input.onToolCallActivity?.();
                const pos = params.snapshot.steps.length;
                serverStepPos.set(ev.callId, pos);
                params.snapshot.steps.push({
                  id: `srv_${params.stepIdx}_${ev.callId}`,
                  index: pos,
                  kind: 'native_search',
                  status: 'running',
                  title: ev.query ? `搜索 "${ev.query}"` : `正在执行 ${ev.name}`,
                  toolName: ev.name,
                  callId: ev.callId,
                  providerNative: true,
                  argsSummary: ev.query,
                  startedAt: new Date().toISOString(),
                });
                serverParts.push({
                  type: 'server_tool_use',
                  id: ev.callId,
                  name: ev.name,
                  input: ev.query ? { query: ev.query } : {},
                });
                await params.emitSnapshot();
              } else if (ev.type === 'server_tool_progress') {
                const pos = serverStepPos.get(ev.callId);
                if (pos !== undefined && params.snapshot.steps[pos]) {
                  params.snapshot.steps[pos].detail = ev.query ?? ev.status;
                  await params.emitSnapshot();
                }
              } else if (ev.type === 'server_tool_result') {
                const pos = serverStepPos.get(ev.callId);
                if (pos !== undefined && params.snapshot.steps[pos]) {
                  const st = params.snapshot.steps[pos];
                  st.status = 'completed';
                  st.completedAt = new Date().toISOString();
                  st.citationsCount = ev.citations?.length;
                  st.citations = ev.citations;
                  if (typeof ev.itemsCount === 'number') {
                    st.resultSummary = `找到 ${ev.itemsCount} 条结果`;
                  }
                }
                if (ev.citations) params.addCitations(ev.citations);
                serverParts.push({
                  type: 'server_tool_result',
                  toolUseId: ev.callId,
                  name: ev.name,
                  content: ev.rawBlock ?? [],
                });
                await params.emitSnapshot();
              } else if (ev.type === 'citation_delta') {
                params.addCitations(ev.citations);
              } else if (ev.type === 'provider_usage') {
                usage = extractUsageTokens(ev.rawUsage) ?? usage;
              } else if (ev.type === 'completed') {
                if (ev.finishReason) {
                  finishReason = ev.finishReason;
                }
              } else if (ev.type === 'error') {
                streamErrorMsg = ev.message;
              }
            },
          ),
        );
        streamPromise.catch(() => undefined);
        await Promise.race([streamPromise, streamAbortPromise]);

        if (streamErrorMsg) {
          throw new Error(streamErrorMsg);
        }

        params.hooks?.emit('agent/assistant-stream', {
          runId: params.input.runId,
          stepIndex: params.stepIdx,
          phase: 'end',
          interrupted: false,
        });

        const precreatedStepPosByCallId = new Map<string, number>();
        const mergedCalls: AgentToolCall[] = completeCalls.map((call, idx) => {
          const pos = completeStepPos[idx];
          if (pos !== undefined) {
            precreatedStepPosByCallId.set(call.id, pos);
          }
          return call;
        });
        const sortedIndices = Array.from(toolCallsByIdx.keys()).sort((a, b) => a - b);
        for (let i = 0; i < sortedIndices.length; i += 1) {
          const idxKey = sortedIndices[i];
          const rec = toolCallsByIdx.get(idxKey)!;
          if (!rec.name) continue;
          const callId = allocateId(rec.id, mergedCalls.length);
          const prePartId = streamArtifactPartIdByIdx.get(idxKey);
          if (prePartId && Array.isArray(params.snapshot.contentParts)) {
            const part = params.snapshot.contentParts.find(
              (p): p is Extract<(typeof params.snapshot.contentParts)[number], { kind: 'artifact' }> =>
                p.kind === 'artifact' && p.id === prePartId,
            );
            if (part) {
              part.callId = callId;
            }
          }
          const prePos = streamStepPosByIdx.get(idxKey);
          if (prePos !== undefined && params.snapshot.steps[prePos]) {
            precreatedStepPosByCallId.set(callId, prePos);
            params.snapshot.steps[prePos].id = `step_${params.stepIdx}_${callId}`;
            params.snapshot.steps[prePos].callId = callId;
            params.snapshot.steps[prePos].argsRaw = rec.argChunks.join('');
          }
          mergedCalls.push({
            id: callId,
            name: rec.name,
            arguments: rec.argChunks.join(''),
          });
        }
        // Normalize finish reason: Claude emits 'max_tokens', Gemini emits 'MAX_TOKENS', OpenAI emits 'length'
        const isTruncatedByTokenLimit =
          finishReason === 'length' || finishReason === 'max_tokens' || finishReason === 'MAX_TOKENS';
        if (isTruncatedByTokenLimit && mergedCalls.length > 0 && sortedIndices.length > 0) {
          mergedCalls[mergedCalls.length - 1].truncatedByLength = true;
        }

        return {
          answerText: answerChunks.join(''),
          thinkingText: thinkingChunks.join(''),
          thinkingSignature: signatureChunks.length > 0 ? signatureChunks.join('') : undefined,
          toolCalls: mergedCalls,
          serverParts,
          usage,
          committedThinkingStep: committedStreamThinkingStep,
          precreatedStepPosByCallId,
        };
      } catch (err) {
        if (!params.isActive() || isAbortError(err)) {
          settledWithInterrupt = true;
          params.hooks?.emit('agent/assistant-stream', {
            runId: params.input.runId,
            stepIndex: params.stepIdx,
            phase: 'end',
            interrupted: true,
          });
          throw createAbortError('流式传输已被终止');
        }

        const rollbackAttemptSteps = () => {
          if (params.snapshot.steps.length > stepCountAtAttemptStart) {
            params.snapshot.steps.length = stepCountAtAttemptStart;
          }
          if (
            Array.isArray(params.snapshot.contentParts) &&
            params.snapshot.contentParts.length > contentPartsCountAtAttemptStart
          ) {
            params.snapshot.contentParts.length = contentPartsCountAtAttemptStart;
          }
          params.snapshot.streamingArtifactDraft = null;
        };

        // 先走 agent/request-error waterfall（如上下文溢出压缩重试），再走首字前瞬时重连
        if (params.hooks && hookRetriesUsed < 2) {
          const errorObj = err instanceof Error ? err : new Error(String(err));
          const action = await params.hooks.waterfall(
            'agent/request-error',
            {
              runId: params.input.runId,
              turn: params.turn,
              step: params.stepIdx,
              error: errorObj,
              errorCode: detectErrorCode(err),
              attempt,
              signal: params.signal,
            },
            async () => undefined,
          );
          if (action?.kind === 'retry' && params.isActive()) {
            rollbackAttemptSteps();
            if (action.messages && action.messages.length > 0) {
              params.messages.splice(0, params.messages.length, ...action.messages);
            }
            hookRetriesUsed += 1;
            continue;
          }
        }

        const canTransientRetry =
          !receivedAnyByte &&
          attempt < maxAttempts - 1 &&
          isTransientError(err);
        if (!canTransientRetry) {
          if (!settledWithInterrupt) {
            params.hooks?.emit('agent/assistant-stream', {
              runId: params.input.runId,
              stepIndex: params.stepIdx,
              phase: 'end',
              interrupted: true,
            });
          }
          throw err;
        }
        rollbackAttemptSteps();
        await abortableDelay(TRANSIENT_RETRY_DELAYS_MS[attempt], params.signal);
      } finally {
        if (onStreamAbort) {
          params.signal.removeEventListener('abort', onStreamAbort);
        }
      }
    }
  }
}

export function createUniversalLoopPlugin(
  options: {
    approvalCoordinator?: ApprovalCoordinator;
    questionCoordinator?: QuestionCoordinator;
    tokenTracker?: TokenCalibrationTracker;
  } = {},
): PixoryPluginModule {
  return {
    id: 'pixory.loop-react',
    apiVersion: PLUGIN_API_VERSION,
    name: '通用推演循环',
    version: '1.0.0',
    category: 'system',
    inject: ['agent.transport'],
    spacePolicy: 'all',
    apply(ctx) {
      const transport = ctx.getService('agent.transport');
      if (!transport) return;
      const loop = new UniversalAgentLoop({
        transport,
        hooks: ctx.hooks,
        approvalCoordinator: options.approvalCoordinator,
        questionCoordinator: options.questionCoordinator,
        tokenTracker: options.tokenTracker,
      });
      ctx.provide('agent.loop', loop);
    },
  };
}
