/**
 * Agent 线程消息队列状态存储（Space + Thread 物理隔离）
 *
 * 支持：
 * 1. Busy 发送默认入队（next-turn），不中断当前生成；
 * 2. 点击单条向右箭头“立即插话/纠偏”，先标为 steering 并在送达/执行完毕后移除；
 * 3. 点击停止生成保留队列并进入 paused 态，防止自动连发，待用户手动编辑/点发送/删条后恢复；
 * 4. Personal 空间锁屏时 clearAgentQueueSpace('personal') 瞬时彻底清空内存。
 */
import { useEffect, useState } from 'react';
import type { AgentSpace } from '../../agent-core/kernel/types';

export interface QueuedAgentMessage {
  id: string;
  text: string;
  createdAt: number;
  status: 'queued' | 'steering';
}

export interface AgentThreadQueueState {
  items: QueuedAgentMessage[];
  paused: boolean;
}

const EMPTY_QUEUE_STATE: AgentThreadQueueState = {
  items: [],
  paused: false,
};

type QueueListener = () => void;

const queueByKey = new Map<string, AgentThreadQueueState>();
const listenersByKey = new Map<string, Set<QueueListener>>();

function buildQueueKey(space: AgentSpace, threadId: string): string {
  return `${space}:${threadId}`;
}

function createQueueItemId(): string {
  return `aqueue_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function notifyKey(key: string): void {
  const listeners = listenersByKey.get(key);
  if (!listeners || listeners.size === 0) return;
  for (const listener of Array.from(listeners)) {
    try {
      listener();
    } catch (err) {
      void err;
    }
  }
}

export function getAgentThreadQueue(
  space: AgentSpace,
  threadId?: string | null,
): AgentThreadQueueState {
  if (!threadId) return EMPTY_QUEUE_STATE;
  return queueByKey.get(buildQueueKey(space, threadId)) ?? EMPTY_QUEUE_STATE;
}

export function enqueueAgentMessage(
  space: AgentSpace,
  threadId: string,
  text: string,
  options?: { unpause?: boolean },
): QueuedAgentMessage {
  const normalized = text.trim();
  const key = buildQueueKey(space, threadId);
  const current = queueByKey.get(key) ?? EMPTY_QUEUE_STATE;
  const item: QueuedAgentMessage = {
    id: createQueueItemId(),
    text: normalized,
    createdAt: Date.now(),
    status: 'queued',
  };
  queueByKey.set(key, {
    items: [...current.items, item],
    paused: options?.unpause ? false : current.paused,
  });
  notifyKey(key);
  return item;
}

export function updateQueuedAgentMessage(
  space: AgentSpace,
  threadId: string,
  id: string,
  nextText: string,
): boolean {
  const normalized = nextText.trim();
  if (!normalized) return false;
  const key = buildQueueKey(space, threadId);
  const current = queueByKey.get(key);
  if (!current) return false;
  let updated = false;
  const nextItems = current.items.map((item) => {
    if (item.id !== id) return item;
    updated = true;
    return { ...item, text: normalized };
  });
  if (!updated) return false;
  queueByKey.set(key, {
    ...current,
    items: nextItems,
  });
  notifyKey(key);
  return true;
}

export function removeQueuedAgentMessage(
  space: AgentSpace,
  threadId: string,
  id: string,
): boolean {
  const key = buildQueueKey(space, threadId);
  const current = queueByKey.get(key);
  if (!current) return false;
  const nextItems = current.items.filter((item) => item.id !== id);
  if (nextItems.length === current.items.length) return false;
  if (nextItems.length === 0 && !current.paused) {
    queueByKey.delete(key);
  } else {
    queueByKey.set(key, {
      ...current,
      items: nextItems,
    });
  }
  notifyKey(key);
  return true;
}

export function markQueuedAgentMessageSteering(
  space: AgentSpace,
  threadId: string,
  id: string,
): QueuedAgentMessage | null {
  const key = buildQueueKey(space, threadId);
  const current = queueByKey.get(key);
  if (!current) return null;
  let target: QueuedAgentMessage | null = null;
  const nextItems = current.items.map((item) => {
    if (item.id !== id) return item;
    target = { ...item, status: 'steering' };
    return target;
  });
  if (!target) return null;
  queueByKey.set(key, {
    ...current,
    items: nextItems,
  });
  notifyKey(key);
  return target;
}

export function shiftNextQueuedAgentMessage(
  space: AgentSpace,
  threadId: string,
): QueuedAgentMessage | null {
  const key = buildQueueKey(space, threadId);
  const current = queueByKey.get(key);
  if (!current || current.paused) return null;
  const nextIdx = current.items.findIndex((item) => item.status === 'queued');
  if (nextIdx < 0) return null;
  const target = current.items[nextIdx] ?? null;
  if (!target) return null;
  const nextItems = current.items.filter((_, idx) => idx !== nextIdx);
  if (nextItems.length === 0 && !current.paused) {
    queueByKey.delete(key);
  } else {
    queueByKey.set(key, {
      ...current,
      items: nextItems,
    });
  }
  notifyKey(key);
  return target;
}

export function setAgentQueuePaused(
  space: AgentSpace,
  threadId: string,
  paused: boolean,
): void {
  const key = buildQueueKey(space, threadId);
  const current = queueByKey.get(key);
  if (!current || current.items.length === 0) {
    if (!paused) {
      queueByKey.delete(key);
      notifyKey(key);
    }
    return;
  }
  if (current.paused === paused) return;
  queueByKey.set(key, {
    ...current,
    paused,
  });
  notifyKey(key);
}

export function clearAgentThreadQueue(space: AgentSpace, threadId: string): void {
  const key = buildQueueKey(space, threadId);
  if (queueByKey.delete(key)) {
    notifyKey(key);
  }
}

export function clearAgentQueueSpace(space: AgentSpace): void {
  const prefix = `${space}:`;
  const removedKeys: string[] = [];
  for (const key of Array.from(queueByKey.keys())) {
    if (key.startsWith(prefix)) {
      queueByKey.delete(key);
      removedKeys.push(key);
    }
  }
  for (const key of removedKeys) {
    notifyKey(key);
  }
}

export function useAgentQueue(
  space: AgentSpace,
  threadId?: string | null,
): AgentThreadQueueState {
  const [state, setState] = useState<AgentThreadQueueState>(() =>
    getAgentThreadQueue(space, threadId),
  );

  useEffect(() => {
    setState(getAgentThreadQueue(space, threadId));
    if (!threadId) return undefined;
    const key = buildQueueKey(space, threadId);
    let set = listenersByKey.get(key);
    if (!set) {
      set = new Set<QueueListener>();
      listenersByKey.set(key, set);
    }
    const listener = () => {
      setState(getAgentThreadQueue(space, threadId));
    };
    set.add(listener);
    return () => {
      const listeners = listenersByKey.get(key);
      if (!listeners) return;
      listeners.delete(listener);
      if (listeners.size === 0) {
        listenersByKey.delete(key);
      }
    };
  }, [space, threadId]);

  return state;
}
