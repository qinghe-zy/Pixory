/**
 * AgentDriver 会话级三态驱动状态机与双车道收件箱
 *
 * 对标 DeepSeek Harness (packages/core/agent-loop/src/{agent,inbox}.ts)：
 * 1. 闭合三态判别联合：idle | maintenance | running，消除并发维护与多任务竞争；
 * 2. 双车道收件箱：next-turn (followup 排队) + next-step (steer 运行中中途纠偏 + inject 静默注入)；
 * 3. whenIdle() 收敛屏障：挂起维护/锁屏清理/热替换插件前等待彻底排空；
 * 4. 闭合 AgentCancelCause + wakingAfterAbort 锁存重放（disposed 绝不重放）。
 */
import type {
  AgentCancelCause,
  AgentDriverPhase,
  AgentHookDispatcher,
  AgentLoopRunInput,
  AgentLoopRunResult,
  AgentLoopService,
  AgentMessage,
  AgentSpace,
  InboxTarget,
} from '../kernel/types';

export interface AgentDriverTurnRequest {
  /** 创建本轮 Loop 输入的工厂（在真正进入 running 时构造成完整上下文）。 */
  buildRunInput: (params: {
    turn: number;
    claimedNextStep: AgentMessage[];
    signal: AbortSignal;
    claimNextStepMessages: () => AgentMessage[];
  }) => Promise<Omit<AgentLoopRunInput, 'signal' | 'turn' | 'claimNextStepMessages'>> | Omit<AgentLoopRunInput, 'signal' | 'turn' | 'claimNextStepMessages'>;
  onResult?: (result: AgentLoopRunResult) => void | Promise<void>;
  onError?: (error: unknown) => void | Promise<void>;
}

export interface AgentDriverOptions {
  space: AgentSpace;
  loop: AgentLoopService | (() => AgentLoopService);
  hooks?: AgentHookDispatcher;
  /** 当仅有 steer 唤醒而无显式 queued turn 时使用的默认轮次构建器（可选） */
  defaultTurnRequest?: AgentDriverTurnRequest;
}

type InternalPhase =
  | { kind: 'idle'; lastTurn: number }
  | { kind: 'maintenance'; abort: AbortController; lastTurn: number; wakeRequested: boolean }
  | { kind: 'running'; abort: AbortController; turn: number; step: number; wakeRequested: boolean };

function createDeferred<T>(): { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void } {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function isDisposedReason(reason: unknown): boolean {
  return Boolean(
    reason &&
    typeof reason === 'object' &&
    'kind' in reason &&
    (reason as { kind?: unknown }).kind === 'disposed',
  );
}

export class AgentDriver {
  private readonly space: AgentSpace;
  private readonly getLoop: () => AgentLoopService;
  private readonly hooks?: AgentHookDispatcher;
  private readonly defaultTurnRequest?: AgentDriverTurnRequest;

  private phaseState: InternalPhase = { kind: 'idle', lastTurn: 0 };
  private activityDone: Promise<void> = Promise.resolve();
  private disposed = false;

  private readonly nextTurnQueue: AgentDriverTurnRequest[] = [];
  private readonly nextStepQueue: AgentMessage[] = [];
  private readonly pendingMessageIds = new Set<string>();
  private paused = false;
  private pauseWaiters: Array<{ resolve: () => void; reject: (err: unknown) => void }> = [];

  constructor(options: AgentDriverOptions) {
    this.space = options.space;
    this.getLoop = typeof options.loop === 'function' ? options.loop : () => options.loop as AgentLoopService;
    this.hooks = options.hooks;
    this.defaultTurnRequest = options.defaultTurnRequest;
  }

  public get status(): 'idle' | 'running' {
    return this.phaseState.kind === 'running' ? 'running' : 'idle';
  }

  public getPhase(): AgentDriverPhase {
    if (this.phaseState.kind === 'idle') {
      return { kind: 'idle', lastTurn: this.phaseState.lastTurn };
    }
    if (this.phaseState.kind === 'maintenance') {
      return {
        kind: 'maintenance',
        lastTurn: this.phaseState.lastTurn,
        wakeRequested: this.phaseState.wakeRequested,
      };
    }
    return {
      kind: 'running',
      turn: this.phaseState.turn,
      step: this.phaseState.step,
      wakeRequested: this.phaseState.wakeRequested,
    };
  }

  public get hasPending(): boolean {
    return this.nextTurnQueue.length > 0 || this.nextStepQueue.length > 0;
  }

  public getInboxCounts(): { nextTurn: number; nextStep: number } {
    return {
      nextTurn: this.nextTurnQueue.length,
      nextStep: this.nextStepQueue.length,
    };
  }

  private setPhase(next: InternalPhase, runId?: string): void {
    const prevStatus = this.status;
    this.phaseState = next;
    const nextStatus = this.status;
    if (nextStatus !== prevStatus) {
      this.hooks?.emit('agent/status', { runId, status: nextStatus, space: this.space });
    }
  }

  private enqueueStepMessage(message: AgentMessage): void {
    if (this.pendingMessageIds.has(message.id)) {
      throw new Error(`收件箱消息 ID 重复: ${message.id}`);
    }
    this.pendingMessageIds.add(message.id);
    this.nextStepQueue.push(message);
  }

  private claimNextStep(): AgentMessage[] {
    if (this.nextStepQueue.length === 0) return [];
    const claimed = this.nextStepQueue.splice(0, this.nextStepQueue.length);
    for (const msg of claimed) {
      this.pendingMessageIds.delete(msg.id);
    }
    return claimed;
  }

  public clearInbox(): void {
    this.nextStepQueue.splice(0, this.nextStepQueue.length);
    this.nextTurnQueue.splice(0, this.nextTurnQueue.length);
    this.pendingMessageIds.clear();
  }

  public listPendingStepMessages(): AgentMessage[] {
    return [...this.nextStepQueue];
  }

  public removePendingStepMessage(messageId: string): boolean {
    const idx = this.nextStepQueue.findIndex((m) => m.id === messageId);
    if (idx === -1) return false;
    this.nextStepQueue.splice(idx, 1);
    this.pendingMessageIds.delete(messageId);
    return true;
  }

  public get isPausedAtStepBoundary(): boolean {
    return this.paused;
  }

  public pauseAtStepBoundary(): void {
    this.paused = true;
  }

  public resumeFromPause(): void {
    if (!this.paused) return;
    this.paused = false;
    const waiters = this.pauseWaiters.splice(0, this.pauseWaiters.length);
    for (const w of waiters) {
      w.resolve();
    }
  }

  public waitWhilePaused(signal: AbortSignal): Promise<void> {
    if (signal.aborted) {
      return Promise.reject(new Error('任务已终止'));
    }
    if (!this.paused) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const waiter = {
        resolve: () => {
          if (settled) return;
          settled = true;
          signal.removeEventListener('abort', onAbort);
          resolve();
        },
        reject: (err: unknown) => {
          if (settled) return;
          settled = true;
          signal.removeEventListener('abort', onAbort);
          reject(err);
        },
      };
      const onAbort = () => {
        const idx = this.pauseWaiters.indexOf(waiter);
        if (idx !== -1) this.pauseWaiters.splice(idx, 1);
        waiter.reject(new Error('暂停等待期间任务已终止'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      this.pauseWaiters.push(waiter);
    });
  }

  public followup(request: AgentDriverTurnRequest): void {
    if (this.disposed) return;
    const wakingAfterAbort = this.phaseState.kind !== 'idle' && this.phaseState.abort.signal.aborted;
    this.nextTurnQueue.push(request);
    this.wakeDriver(wakingAfterAbort);
  }

  public steer(
    message: AgentMessage,
    fallbackRequest?: AgentDriverTurnRequest,
  ): { accepted: boolean; mode: 'next-step' | 'next-turn' | 'rejected' } {
    if (this.disposed) {
      return { accepted: false, mode: 'rejected' };
    }
    const wakingAfterAbort = this.phaseState.kind !== 'idle' && this.phaseState.abort.signal.aborted;
    this.enqueueStepMessage(message);

    // 若当前空闲或刚被中断，且尚无排队轮次，则利用兜底构建器唤醒新轮次
    const willOpenNewTurn =
      (this.phaseState.kind !== 'running' || wakingAfterAbort) && this.nextTurnQueue.length === 0;
    if (willOpenNewTurn) {
      const req = fallbackRequest ?? this.defaultTurnRequest;
      if (req) {
        this.nextTurnQueue.push(req);
      }
    }
    this.wakeDriver(wakingAfterAbort);
    return {
      accepted: true,
      mode: willOpenNewTurn && (fallbackRequest ?? this.defaultTurnRequest) ? 'next-turn' : 'next-step',
    };
  }

  public inject(message: AgentMessage): void {
    if (this.disposed) return;
    this.enqueueStepMessage(message);
  }

  public cancel(cause: AgentCancelCause, options: { keepInbox?: boolean } = {}): void {
    try {
      if (!options.keepInbox) {
        this.clearInbox();
      }
    } finally {
      if (this.paused) {
        this.paused = false;
        const waiters = this.pauseWaiters.splice(0, this.pauseWaiters.length);
        for (const w of waiters) {
          w.reject(new Error('任务已取消'));
        }
      }
      if (this.phaseState.kind !== 'idle') {
        if (!options.keepInbox) {
          this.phaseState.wakeRequested = false;
        }
        this.phaseState.abort.abort(cause);
      }
    }
  }

  public async runMaintenance<T>(job: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.phaseState.kind !== 'idle') {
      throw new Error(`驱动器正在运行 (${this.phaseState.kind})，无法进入维护态`);
    }
    const done = createDeferred<void>();
    const maintenance: InternalPhase = {
      kind: 'maintenance',
      abort: new AbortController(),
      lastTurn: this.phaseState.lastTurn,
      wakeRequested: false,
    };
    this.setPhase(maintenance);
    this.activityDone = done.promise;

    try {
      return await job(maintenance.abort.signal);
    } finally {
      this.setPhase({ kind: 'idle', lastTurn: maintenance.lastTurn });
      const abortedByDispose =
        maintenance.abort.signal.aborted && isDisposedReason(maintenance.abort.signal.reason);
      if (!this.disposed && !abortedByDispose && maintenance.wakeRequested && this.hasPending) {
        this.wakeDriver(false);
      }
      done.resolve();
    }
  }

  public async whenIdle(): Promise<void> {
    let activity: Promise<void>;
    do {
      activity = this.activityDone;
      await activity;
    } while (activity !== this.activityDone);
  }

  public async dispose(): Promise<void> {
    this.disposed = true;
    this.cancel({ kind: 'disposed' });
    await this.whenIdle();
  }

  private wakeDriver(wakeAfterAbort: boolean): void {
    if (this.disposed) return;
    if (this.phaseState.kind !== 'idle') {
      const disposed =
        this.phaseState.abort.signal.aborted && isDisposedReason(this.phaseState.abort.signal.reason);
      if (!disposed && (this.phaseState.kind === 'maintenance' || wakeAfterAbort)) {
        this.phaseState.wakeRequested = true;
      }
      return;
    }

    if (!this.hasPending) return;
    if (this.nextTurnQueue.length === 0 && this.nextStepQueue.length > 0 && !this.defaultTurnRequest) {
      return;
    }

    const done = createDeferred<void>();
    this.activityDone = done.promise;
    const abortController = new AbortController();
    const initialTurn = this.phaseState.lastTurn;
    this.setPhase({
      kind: 'running',
      abort: abortController,
      turn: initialTurn,
      step: 0,
      wakeRequested: false,
    });

    void this.kick().then(done.resolve, done.reject);
  }

  private async kick(): Promise<void> {
    try {
      while (!this.disposed && this.phaseState.kind === 'running') {
        const nextReq = this.nextTurnQueue.shift() ?? (this.nextStepQueue.length > 0 ? this.defaultTurnRequest : undefined);
        if (!nextReq) break;

        if (this.phaseState.abort.signal.aborted) {
          if (isDisposedReason(this.phaseState.abort.signal.reason)) break;
          // 旧轮次被中断但已有后续锁存唤醒：为下一轮重置独立控制器
          this.phaseState.abort = new AbortController();
          this.phaseState.wakeRequested = false;
        }

        const turn = this.phaseState.turn + 1;
        this.phaseState.turn = turn;
        this.phaseState.step = 0;

        const claimedNextStep = this.claimNextStep();
        const signal = this.phaseState.abort.signal;

        try {
          const built = await nextReq.buildRunInput({
            turn,
            claimedNextStep,
            signal,
            claimNextStepMessages: () => {
              if (this.phaseState.kind === 'running') {
                this.phaseState.step += 1;
              }
              return this.claimNextStep();
            },
          });

          const existingIds = new Set(built.messages.map((m) => m.id));
          const mergedMessages =
            claimedNextStep.length > 0
              ? [...built.messages, ...claimedNextStep.filter((m) => !existingIds.has(m.id))]
              : built.messages;

          const loop = this.getLoop();
          const result = await loop.run({
            ...built,
            messages: mergedMessages,
            turn,
            signal,
            waitWhilePaused: built.waitWhilePaused ?? ((sig) => this.waitWhilePaused(sig)),
            claimNextStepMessages: () => {
              if (this.phaseState.kind === 'running') {
                this.phaseState.step += 1;
              }
              return this.claimNextStep();
            },
          });
          await nextReq.onResult?.(result);
        } catch (err) {
          await nextReq.onError?.(err);
        }

        if (this.phaseState.kind === 'running' && this.phaseState.abort.signal.aborted) {
          if (isDisposedReason(this.phaseState.abort.signal.reason) || !this.phaseState.wakeRequested) {
            break;
          }
          this.phaseState.abort = new AbortController();
          this.phaseState.wakeRequested = false;
        }
      }
    } finally {
      if (this.phaseState.kind === 'running') {
        const { turn, wakeRequested, abort } = this.phaseState;
        const disposedNow = this.disposed || (abort.signal.aborted && isDisposedReason(abort.signal.reason));
        this.setPhase({ kind: 'idle', lastTurn: turn });
        if (!disposedNow && wakeRequested && this.hasPending) {
          this.wakeDriver(false);
        }
      }
    }
  }
}

export type { InboxTarget };
