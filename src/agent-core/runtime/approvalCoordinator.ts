/**
 * 内联审批协调器（CAS 幂等消费 + 空间隔离 + AbortSignal 联动取消）
 */
import type { AgentApprovalDecision, AgentApprovalRequest, AgentSpace } from '../kernel/types';

interface PendingApprovalEntry {
  request: AgentApprovalRequest;
  resolve: (decision: AgentApprovalDecision) => void;
  reject: (error: Error) => void;
  cleanupAbort: () => void;
}

function createAbortError(message: string): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

export class ApprovalCoordinator {
  private readonly pending = new Map<string, PendingApprovalEntry>();

  public requestApproval(input: {
    request: AgentApprovalRequest;
    signal: AbortSignal;
  }): Promise<AgentApprovalDecision> {
    const { request, signal } = input;
    if (signal.aborted) {
      request.status = 'cancelled';
      return Promise.reject(createAbortError('审批在发起前已被终止'));
    }
    if (this.pending.has(request.id)) {
      return Promise.reject(new Error(`重复的审批 ID: ${request.id}`));
    }

    return new Promise<AgentApprovalDecision>((resolve, reject) => {
      const onAbort = () => {
        const cur = this.pending.get(request.id);
        if (!cur) return;
        this.pending.delete(request.id);
        cur.request.status = 'cancelled';
        cur.cleanupAbort();
        cur.reject(createAbortError('审批已随任务终止取消'));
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
      });
    });
  }

  public resolveApproval(input: {
    approvalId: string;
    decision: AgentApprovalDecision;
    space: AgentSpace;
    nowMs?: number;
  }): { resolved: boolean; reason?: string } {
    const entry = this.pending.get(input.approvalId);
    if (!entry) {
      return { resolved: false, reason: '审批不存在或已被处理' };
    }
    if (entry.request.space !== input.space) {
      return { resolved: false, reason: '空间隔离拒绝跨空间审批' };
    }

    // 先摘除再决议，彻底防止双击竞态重复消费
    this.pending.delete(input.approvalId);
    entry.cleanupAbort();

    const nowMs = input.nowMs ?? Date.now();
    if (input.decision !== 'deny' && nowMs > entry.request.expiresAt) {
      entry.request.status = 'resolved';
      entry.request.decision = 'deny';
      entry.resolve('deny');
      return { resolved: false, reason: '审批已过期，已自动拒绝' };
    }

    const effectiveDecision: AgentApprovalDecision =
      input.decision === 'allow_session' && !entry.request.allowSessionGrant
        ? 'allow_once'
        : input.decision;

    entry.request.status = 'resolved';
    entry.request.decision = effectiveDecision;
    entry.resolve(effectiveDecision);
    return { resolved: true };
  }

  public cancelForRun(runId: string): number {
    let count = 0;
    for (const [id, entry] of Array.from(this.pending.entries())) {
      if (entry.request.runId === runId) {
        this.pending.delete(id);
        entry.cleanupAbort();
        entry.request.status = 'cancelled';
        entry.reject(createAbortError('任务终止，审批已取消'));
        count += 1;
      }
    }
    return count;
  }

  public cancelAllForSpace(space: AgentSpace): number {
    let count = 0;
    for (const [id, entry] of Array.from(this.pending.entries())) {
      if (entry.request.space === space) {
        this.pending.delete(id);
        entry.cleanupAbort();
        entry.request.status = 'cancelled';
        entry.reject(createAbortError('隐私空间锁定或已销毁，审批已清除'));
        count += 1;
      }
    }
    return count;
  }

  public getPendingCount(space?: AgentSpace): number {
    if (!space) return this.pending.size;
    let count = 0;
    for (const entry of this.pending.values()) {
      if (entry.request.space === space) count += 1;
    }
    return count;
  }
}
