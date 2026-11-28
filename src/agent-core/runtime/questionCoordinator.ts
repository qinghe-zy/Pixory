/**
 * 结构化追问协调器（QuestionCoordinator）
 *
 * 对标 DeepSeek Harness (packages/interaction/user-questions)：
 * 1. 管理挂起的用户交互追问请求（CAS 幂等消费 + 空间物理隔离）；
 * 2. 暂停 LoopGuard 墙钟计时，防止用户思考/选择时误判为模型死锁超时；
 * 3. 联动 AbortSignal 与空间锁屏级联取消。
 */
import type {
  AgentQuestionAnswer,
  AgentQuestionRequest,
  AgentQuestionResponse,
  AgentSpace,
} from '../kernel/types';

interface PendingQuestionEntry {
  request: AgentQuestionRequest;
  resolve: (response: AgentQuestionResponse) => void;
  reject: (error: Error) => void;
  cleanupAbort: () => void;
  resumeGuardTimer?: () => void;
}

function createAbortError(message: string): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

export class QuestionCoordinator {
  private readonly pending = new Map<string, PendingQuestionEntry>();

  public requestQuestion(input: {
    request: AgentQuestionRequest;
    signal: AbortSignal;
    pauseGuardTimer?: () => () => void;
  }): Promise<AgentQuestionResponse> {
    const { request, signal, pauseGuardTimer } = input;
    if (signal.aborted) {
      request.status = 'cancelled';
      return Promise.reject(createAbortError('追问在发起前已被终止'));
    }
    if (this.pending.has(request.id)) {
      return Promise.reject(new Error(`重复的追问 ID: ${request.id}`));
    }

    const resumeGuardTimer = pauseGuardTimer ? pauseGuardTimer() : undefined;

    return new Promise<AgentQuestionResponse>((resolve, reject) => {
      const onAbort = () => {
        const cur = this.pending.get(request.id);
        if (!cur) return;
        this.pending.delete(request.id);
        cur.request.status = 'cancelled';
        cur.cleanupAbort();
        if (cur.resumeGuardTimer) {
          cur.resumeGuardTimer();
        }
        cur.reject(createAbortError('追问已随任务终止取消'));
      };

      const cleanupAbort = () => {
        signal.removeEventListener('abort', onAbort);
      };

      signal.addEventListener('abort', onAbort, { once: true });
      this.pending.set(request.id, {
        request,
        resolve,
        reject,
        cleanupAbort,
        resumeGuardTimer,
      });
    });
  }

  public submitAnswers(input: {
    questionId: string;
    space: AgentSpace;
    answers: AgentQuestionAnswer[];
  }): { success: boolean; reason?: string } {
    const entry = this.pending.get(input.questionId);
    if (!entry) {
      return { success: false, reason: '追问不存在或已被处理' };
    }
    if (entry.request.space !== input.space) {
      return { success: false, reason: '空间隔离拒绝跨空间提交答案' };
    }

    this.pending.delete(input.questionId);
    entry.cleanupAbort();
    if (entry.resumeGuardTimer) {
      entry.resumeGuardTimer();
    }

    entry.request.status = 'answered';
    entry.resolve({
      status: 'answered',
      answers: input.answers,
      skipped: false,
    });
    return { success: true };
  }

  public skipQuestion(input: {
    questionId: string;
    space: AgentSpace;
  }): { success: boolean; reason?: string } {
    const entry = this.pending.get(input.questionId);
    if (!entry) {
      return { success: false, reason: '追问不存在或已被处理' };
    }
    if (entry.request.space !== input.space) {
      return { success: false, reason: '空间隔离拒绝跨空间跳过' };
    }

    this.pending.delete(input.questionId);
    entry.cleanupAbort();
    if (entry.resumeGuardTimer) {
      entry.resumeGuardTimer();
    }

    entry.request.status = 'skipped';
    entry.resolve({
      status: 'skipped',
      skipped: true,
    });
    return { success: true };
  }

  public cancel(questionId: string): void {
    const entry = this.pending.get(questionId);
    if (!entry) return;
    this.pending.delete(questionId);
    entry.cleanupAbort();
    if (entry.resumeGuardTimer) {
      entry.resumeGuardTimer();
    }
    entry.request.status = 'cancelled';
    entry.resolve({
      status: 'cancelled',
      skipped: true,
    });
  }

  public cancelAllForSpace(space: AgentSpace): void {
    for (const [id, entry] of this.pending.entries()) {
      if (entry.request.space === space) {
        this.pending.delete(id);
        entry.cleanupAbort();
        if (entry.resumeGuardTimer) {
          entry.resumeGuardTimer();
        }
        entry.request.status = 'cancelled';
        entry.resolve({
          status: 'cancelled',
          skipped: true,
        });
      }
    }
  }

  public getPending(questionId: string): AgentQuestionRequest | null {
    return this.pending.get(questionId)?.request ?? null;
  }

  public listPending(space?: AgentSpace): AgentQuestionRequest[] {
    const result: AgentQuestionRequest[] = [];
    for (const entry of this.pending.values()) {
      if (!space || entry.request.space === space) {
        result.push(entry.request);
      }
    }
    return result;
  }
}
