/**
 * Agent 运行态实时订阅仓储（Space-Isolated Reactive Run Store）
 *
 * 按 `${space}:${messageId}` 存储实时 AgentRunSnapshot，供聊天消息列表
 * 以 O(1) 精确键订阅方式零轮询渲染步骤树、人工审批卡片与引用来源栏。
 * Personal 空间加锁时调用 clearAgentRunSpace('personal') 可在毫秒内彻底清空内存快照。
 */
import { useEffect, useState } from 'react';
import type { AgentRunSnapshot, AgentSpace, AgentStep } from '../../agent-core/kernel/types';

type StoreListener = () => void;

const MAX_RUN_SNAPSHOT_CACHE_ENTRIES = 200;
const snapshotsByKey = new Map<string, AgentRunSnapshot>();
const listenersByKey = new Map<string, Set<StoreListener>>();
const globalListeners = new Set<StoreListener>();

function setBoundedSnapshot(key: string, snapshot: AgentRunSnapshot): void {
  snapshotsByKey.delete(key);
  snapshotsByKey.set(key, snapshot);
  if (snapshotsByKey.size <= MAX_RUN_SNAPSHOT_CACHE_ENTRIES) {
    return;
  }
  for (const [candidateKey, candidate] of snapshotsByKey) {
    if (snapshotsByKey.size <= MAX_RUN_SNAPSHOT_CACHE_ENTRIES) {
      break;
    }
    if (candidate.status !== 'running' && candidate.status !== 'waiting_approval') {
      snapshotsByKey.delete(candidateKey);
    }
  }
}

function buildRunKey(space: AgentSpace, messageId: string, versionIndex?: number | null): string {
  return typeof versionIndex === 'number' && versionIndex > 0
    ? `${space}:${messageId}#v${versionIndex}`
    : `${space}:${messageId}`;
}

function invokeListeners(set: Set<StoreListener> | undefined): void {
  if (!set || set.size === 0) return;
  for (const listener of Array.from(set)) {
    try {
      listener();
    } catch (err) {
      void err;
    }
  }
}

function notifyKey(key: string): void {
  invokeListeners(listenersByKey.get(key));
  invokeListeners(globalListeners);
}

export function upsertAgentRunSnapshot(snapshot: AgentRunSnapshot): void {
  const baseKey = buildRunKey(snapshot.space, snapshot.messageId);
  const incomingVersion =
    typeof snapshot.versionIndex === 'number' && snapshot.versionIndex > 0
      ? snapshot.versionIndex
      : 0;
  const existingBase = snapshotsByKey.get(baseKey);
  const existingBaseVersion =
    typeof existingBase?.versionIndex === 'number' && existingBase.versionIndex > 0
      ? existingBase.versionIndex
      : 0;
  const baseActiveDifferentRun = Boolean(
    existingBase &&
      existingBase.id !== snapshot.id &&
      (existingBase.status === 'running' || existingBase.status === 'waiting_approval'),
  );
  const baseHasNewerVersion =
    existingBaseVersion > 0 && incomingVersion > 0 && existingBaseVersion > incomingVersion;

  if (!baseActiveDifferentRun && !baseHasNewerVersion) {
    setBoundedSnapshot(baseKey, snapshot);
    notifyKey(baseKey);
  }

  if (incomingVersion > 0) {
    const verKey = buildRunKey(snapshot.space, snapshot.messageId, incomingVersion);
    setBoundedSnapshot(verKey, snapshot);
    notifyKey(verKey);
  }
}

/**
 * 批量回填从 SQLite 恢复的历史运行快照，绝不覆盖内存中仍在执行/等待确认的活跃任务。
 */
export function hydrateAgentRunSnapshotsBatch(snapshots: AgentRunSnapshot[]): number {
  if (!snapshots || snapshots.length === 0) return 0;
  const updatedKeys: string[] = [];
  const seenBaseKeys = new Set<string>();
  let hydratedCount = 0;
  for (const snapshot of snapshots) {
    if (!snapshot?.messageId) continue;
    const key = buildRunKey(snapshot.space, snapshot.messageId);
    const incomingVer =
      typeof snapshot.versionIndex === 'number' && snapshot.versionIndex > 0
        ? snapshot.versionIndex
        : 0;

    let applied = false;
    // 仅允许最新版本（按 updatedAt DESC 排在前列）回填未带版本号的 baseKey，避免旧历史版本反向覆盖
    if (!seenBaseKeys.has(key)) {
      seenBaseKeys.add(key);
      const existing = snapshotsByKey.get(key);
      const existingVer =
        typeof existing?.versionIndex === 'number' && existing.versionIndex > 0
          ? existing.versionIndex
          : 0;
      const existingHasNewerVersion =
        existingVer > 0 && incomingVer > 0 && existingVer > incomingVer;
      if (
        !existingHasNewerVersion &&
        (!existing ||
          (existing.status !== 'running' &&
            existing.status !== 'waiting_approval' &&
            (existing.id !== snapshot.id || existing.updatedAt !== snapshot.updatedAt)))
      ) {
        setBoundedSnapshot(key, snapshot);
        updatedKeys.push(key);
        applied = true;
      }
    }

    if (incomingVer > 0) {
      const verKey = buildRunKey(snapshot.space, snapshot.messageId, incomingVer);
      const existingVerSnap = snapshotsByKey.get(verKey);
      if (
        !existingVerSnap ||
        (existingVerSnap.status !== 'running' &&
          existingVerSnap.status !== 'waiting_approval' &&
          (existingVerSnap.id !== snapshot.id || existingVerSnap.updatedAt !== snapshot.updatedAt))
      ) {
        setBoundedSnapshot(verKey, snapshot);
        updatedKeys.push(verKey);
        applied = true;
      }
    }
    if (applied) {
      hydratedCount += 1;
    }
  }
  for (const key of updatedKeys) {
    invokeListeners(listenersByKey.get(key));
  }
  if (updatedKeys.length > 0) {
    invokeListeners(globalListeners);
  }
  return hydratedCount;
}

export function getAgentRunSnapshot(
  space: AgentSpace,
  messageId?: string | null,
  versionIndex?: number | null,
): AgentRunSnapshot | null {
  if (!messageId) return null;
  if (typeof versionIndex === 'number' && versionIndex > 0) {
    const verSnap = snapshotsByKey.get(buildRunKey(space, messageId, versionIndex));
    if (verSnap) return verSnap;
    const baseSnap = snapshotsByKey.get(buildRunKey(space, messageId)) ?? null;
    if (!baseSnap) return null;
    // Do not cross-contaminate across versions: if v2 has not written its own snapshot yet,
    // never fall back to v1's baseKey snapshot.
    if (
      baseSnap.versionIndex === versionIndex ||
      (versionIndex === 1 && baseSnap.versionIndex == null)
    ) {
      return baseSnap;
    }
    return null;
  }
  return snapshotsByKey.get(buildRunKey(space, messageId)) ?? null;
}

/**
 * 在实时快照缓存中根据条件查找最新步进对象（强制按 space 隔离，优先匹配所属消息/运行，并按最近更新倒序遍历）
 */
export function findAgentStepInStore(
  space: AgentSpace,
  matcher: (step: AgentStep) => boolean,
  options?: { messageId?: string | null; runId?: string | null; versionIndex?: number | null },
): AgentStep | null {
  const matchStepInSnapshot = (snapshot: AgentRunSnapshot): AgentStep | null => {
    if (!snapshot?.steps || !Array.isArray(snapshot.steps)) return null;
    for (const step of snapshot.steps) {
      if (matcher(step)) return step;
      if (step.subSteps && Array.isArray(step.subSteps)) {
        for (const sub of step.subSteps) {
          if (matcher(sub)) return sub;
        }
      }
    }
    return null;
  };

  if (options?.messageId) {
    if (typeof options.versionIndex === 'number' && options.versionIndex > 0) {
      const verSnap = snapshotsByKey.get(buildRunKey(space, options.messageId, options.versionIndex));
      if (verSnap && verSnap.space === space && (!options.runId || verSnap.id === options.runId)) {
        const hit = matchStepInSnapshot(verSnap);
        if (hit) return hit;
      }
    }
    const direct = snapshotsByKey.get(buildRunKey(space, options.messageId));
    if (direct && direct.space === space && (!options.runId || direct.id === options.runId)) {
      const hit = matchStepInSnapshot(direct);
      if (hit) return hit;
    }
  }

  const allSnapshots = Array.from(snapshotsByKey.values());
  for (let i = allSnapshots.length - 1; i >= 0; i -= 1) {
    const snapshot = allSnapshots[i];
    if (!snapshot || snapshot.space !== space) continue;
    if (options?.messageId && snapshot.messageId !== options.messageId) continue;
    if (options?.runId && snapshot.id !== options.runId) continue;
    const hit = matchStepInSnapshot(snapshot);
    if (hit) return hit;
  }
  return null;
}

export function removeAgentRunSnapshot(
  space: AgentSpace,
  messageId: string,
  versionIndex?: number | null,
): void {
  const baseKey = buildRunKey(space, messageId);
  snapshotsByKey.delete(baseKey);
  notifyKey(baseKey);

  if (typeof versionIndex === 'number' && versionIndex > 0) {
    const verKey = buildRunKey(space, messageId, versionIndex);
    snapshotsByKey.delete(verKey);
    notifyKey(verKey);
  }
}

export function clearAgentRunSpace(space: AgentSpace): void {
  const prefix = `${space}:`;
  const removedKeys: string[] = [];
  for (const key of Array.from(snapshotsByKey.keys())) {
    if (key.startsWith(prefix)) {
      snapshotsByKey.delete(key);
      removedKeys.push(key);
    }
  }
  for (const key of removedKeys) {
    invokeListeners(listenersByKey.get(key));
  }
  if (removedKeys.length > 0) {
    invokeListeners(globalListeners);
  }
}

export function subscribeAgentRunKey(
  space: AgentSpace,
  messageId: string,
  listener: StoreListener,
  versionIndex?: number | null,
): () => void {
  const key = buildRunKey(space, messageId, versionIndex);
  let bucket = listenersByKey.get(key);
  if (!bucket) {
    bucket = new Set<StoreListener>();
    listenersByKey.set(key, bucket);
  }
  bucket.add(listener);
  return () => {
    const activeBucket = listenersByKey.get(key);
    if (!activeBucket) return;
    activeBucket.delete(listener);
    if (activeBucket.size === 0) {
      listenersByKey.delete(key);
    }
  };
}

export function subscribeAgentRunStore(listener: StoreListener): () => void {
  globalListeners.add(listener);
  return () => {
    globalListeners.delete(listener);
  };
}

export function useAgentRunSnapshot(
  space: AgentSpace,
  messageId?: string | null,
  versionIndex?: number | null,
): AgentRunSnapshot | null {
  const [snapshot, setSnapshot] = useState<AgentRunSnapshot | null>(() =>
    getAgentRunSnapshot(space, messageId, versionIndex),
  );

  useEffect(() => {
    setSnapshot(getAgentRunSnapshot(space, messageId, versionIndex));
    if (!messageId) {
      return undefined;
    }
    return subscribeAgentRunKey(space, messageId, () => {
      setSnapshot(getAgentRunSnapshot(space, messageId, versionIndex));
    }, versionIndex);
  }, [space, messageId, versionIndex]);

  return snapshot;
}
