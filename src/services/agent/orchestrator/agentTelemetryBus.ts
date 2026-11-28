/**
 * AgentTelemetryBus 运行遥测与响应式可观测事件总线 (纯函数内核 - 零宿主依赖)
 *
 * 核心机制:
 * 1. 双空间物理分片隔离 (normal / personal): clearSpace(space) 一键清场，隐私锁定时内存零明文残留;
 * 2. 响应式事件派发: 实时广播思考流 (thought)、工具调用 (tool_call)、执行状态与检查点;
 * 3. 零轮询驱动与历史回放: 支持按 runId 订阅并回放同空间已有事件。
 */
import type { AgentSpace } from '../../../agent-core/protocol/types';

export type AgentRunState =
  | 'IDLE'
  | 'INSPECTING'
  | 'PLANNING'
  | 'PATCHING'
  | 'VERIFYING'
  | 'COMMITTED'
  | 'ROLLED_BACK'
  | 'ERROR';

export type AgentTelemetryEventType =
  | 'run:start'
  | 'step:start'
  | 'thought:chunk'
  | 'tool:call'
  | 'tool:result'
  | 'checkpoint:created'
  | 'run:finish'
  | 'run:error';

export interface AgentTelemetryPayloadMap {
  'run:start': { runId: string; documentUri: string; userPrompt: string; timestamp: number; space?: AgentSpace };
  'step:start': { runId: string; stepIndex: number; state: AgentRunState; timestamp: number; space?: AgentSpace };
  'thought:chunk': { runId: string; chunk: string; fullThought: string; timestamp: number; space?: AgentSpace };
  'tool:call': { runId: string; stepIndex: number; toolName: string; args: Record<string, any>; timestamp: number; space?: AgentSpace };
  'tool:result': { runId: string; stepIndex: number; toolName: string; result?: any; error?: string; timestamp: number; space?: AgentSpace };
  'checkpoint:created': { runId: string; checkpointId: string; stepIndex: number; vfsTreeHash: string; timestamp: number; space?: AgentSpace };
  'run:finish': {
    runId: string;
    status: 'success' | 'failed' | 'aborted';
    durationMs: number;
    resultDocumentUri?: string;
    checkpointsCount: number;
    timestamp: number;
    space?: AgentSpace;
  };
  'run:error': { runId: string; error: string; stepIndex?: number; timestamp: number; space?: AgentSpace };
}

export interface AgentTelemetryEvent<K extends AgentTelemetryEventType = AgentTelemetryEventType> {
  type: K;
  payload: AgentTelemetryPayloadMap[K];
}

export type AgentTelemetryListener<K extends AgentTelemetryEventType = AgentTelemetryEventType> = (
  event: AgentTelemetryEvent<K>,
) => void;

interface SpaceShard {
  listeners: Set<AgentTelemetryListener<any>>;
  runEventLog: Map<string, AgentTelemetryEvent<any>[]>;
}

export class AgentTelemetryBus {
  private static instance: AgentTelemetryBus | null = null;
  private readonly shards: Record<AgentSpace, SpaceShard> = {
    normal: { listeners: new Set(), runEventLog: new Map() },
    personal: { listeners: new Set(), runEventLog: new Map() },
  };
  private readonly runToSpace = new Map<string, AgentSpace>();
  private readonly MAX_RUN_HISTORY = 50;

  public static getInstance(): AgentTelemetryBus {
    if (!AgentTelemetryBus.instance) {
      AgentTelemetryBus.instance = new AgentTelemetryBus();
    }
    return AgentTelemetryBus.instance;
  }

  public static resetInstance(): void {
    AgentTelemetryBus.instance = null;
  }

  private resolveEmitSpace(payload: { runId?: string; space?: AgentSpace }, explicitSpace?: AgentSpace): AgentSpace {
    if (explicitSpace) return explicitSpace;
    if (payload.space) return payload.space;
    if (payload.runId && this.runToSpace.has(payload.runId)) {
      return this.runToSpace.get(payload.runId)!;
    }
    return 'normal';
  }

  public emit<K extends AgentTelemetryEventType>(
    type: K,
    payload: AgentTelemetryPayloadMap[K],
    space?: AgentSpace,
  ): void {
    const event: AgentTelemetryEvent<K> = { type, payload };
    const targetSpace = this.resolveEmitSpace(payload, space);
    const shard = this.shards[targetSpace];
    const runId = payload.runId;

    if (runId) {
      this.runToSpace.set(runId, targetSpace);
      let history = shard.runEventLog.get(runId);
      if (!history) {
        if (shard.runEventLog.size >= this.MAX_RUN_HISTORY) {
          const oldestKey = shard.runEventLog.keys().next().value;
          if (oldestKey) {
            shard.runEventLog.delete(oldestKey);
            this.runToSpace.delete(oldestKey);
          }
        }
        history = [];
        shard.runEventLog.set(runId, history);
      }
      history.push(event);
    }

    for (const listener of Array.from(shard.listeners)) {
      try {
        listener(event);
      } catch {
        // 保护遥测通道不被单个异常监听器阻断
      }
    }
  }

  public subscribe(
    listener: AgentTelemetryListener<any>,
    space: AgentSpace = 'normal',
  ): () => void {
    const shard = this.shards[space];
    shard.listeners.add(listener);
    return () => {
      shard.listeners.delete(listener);
    };
  }

  public subscribeRun(
    runId: string,
    listener: AgentTelemetryListener<any>,
    replayExisting = true,
    space: AgentSpace = 'normal',
  ): () => void {
    const shard = this.shards[space];
    if (replayExisting) {
      const history = shard.runEventLog.get(runId);
      if (history) {
        for (const ev of history) {
          try {
            listener(ev);
          } catch {
            // 忽略单个监听器异常
          }
        }
      }
    }

    const filteredListener: AgentTelemetryListener<any> = (ev) => {
      if (ev.payload.runId === runId) {
        listener(ev);
      }
    };

    shard.listeners.add(filteredListener);
    return () => {
      shard.listeners.delete(filteredListener);
    };
  }

  public getHistory(runId: string, space: AgentSpace = 'normal'): AgentTelemetryEvent<any>[] {
    return [...(this.shards[space].runEventLog.get(runId) || [])];
  }

  public clearRun(runId: string, space?: AgentSpace): void {
    if (space) {
      this.shards[space].runEventLog.delete(runId);
    } else {
      this.shards.normal.runEventLog.delete(runId);
      this.shards.personal.runEventLog.delete(runId);
    }
    this.runToSpace.delete(runId);
  }

  public clearSpace(space: AgentSpace): void {
    const shard = this.shards[space];
    for (const runId of shard.runEventLog.keys()) {
      this.runToSpace.delete(runId);
    }
    shard.runEventLog.clear();
    shard.listeners.clear();
  }

  public getSpaceRunCount(space: AgentSpace): number {
    return this.shards[space].runEventLog.size;
  }
}
