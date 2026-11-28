import type { AiMessageRecord } from '../../database/repositories/aiThreadRepository';

export interface EpochContextOptions {
  baseWindow?: number;   // 基础保留轮数，默认 16
  epochStride?: number;  // 分块滚动步长，默认 8
  maxEpochTokens?: number; // 分块内累计新增 Token 水位上限，默认 12,000
}

export interface EpochContextResult {
  historyMessages: AiMessageRecord[];
  activeAnchorMessageId: string | null;
  shouldAdvanceEpoch: boolean;
  isAnchorSelfHealed: boolean;
}

/** 估算消息 Token 开销（纯纯端侧轻量计算：中文 ~0.8，西文 ~0.25） */
export function estimateMessageTokens(text: string): number {
  if (!text) return 0;
  let tokens = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    // CJK 范围
    if (code >= 0x4e00 && code <= 0x9fa5) {
      tokens += 0.8;
    } else {
      tokens += 0.25;
    }
  }
  return Math.ceil(tokens);
}

/**
 * 独立的无状态长对话 Epoch 分块缓存协调器 (EpochContextManager)
 * 1. 落实 baseWindow (16) + epochStride (8) 的分块周期递增模型，使稳态 KV Cache 命中率达到 (8-1)/8 = 87.5%；
 * 2. 轮次阈值与 Token 水位线双触发翻页；
 * 3. 内置锚点悬空（Orphan Anchor）自愈逻辑，消息删除/重试/切分支时 100% 稳定运行。
 */
export function computeEpochContext(
  messages: AiMessageRecord[],
  persistedAnchorMessageId: string | null | undefined,
  options?: EpochContextOptions
): EpochContextResult {
  const baseWindow = Math.max(4, options?.baseWindow ?? 16);
  const epochStride = Math.max(2, options?.epochStride ?? 8);
  const maxEpochTokens = Math.max(2000, options?.maxEpochTokens ?? 12000);

  // 仅筛选已完成的对话轮次
  const completed = messages.filter((m) => m.role !== 'system' && m.status === 'completed');

  if (completed.length === 0) {
    return {
      historyMessages: [],
      activeAnchorMessageId: null,
      shouldAdvanceEpoch: false,
      isAnchorSelfHealed: false,
    };
  }

  // 1. 校验或自愈当前锚点
  let anchorIndex = -1;
  let isAnchorSelfHealed = false;

  if (persistedAnchorMessageId) {
    anchorIndex = completed.findIndex((m) => m.id === persistedAnchorMessageId);
  }

  // 锚点不存在（新会话、或消息被用户删除/分支切换导致的孤儿锚点）
  if (anchorIndex < 0) {
    // 首次初始化或自愈：锚点设在倒数 baseWindow 处
    anchorIndex = Math.max(0, completed.length - baseWindow);
    isAnchorSelfHealed = Boolean(persistedAnchorMessageId); // 若原本有锚点但找不到，标记自愈
  }

  // 2. 计算自当前锚点以来的增量范围
  const currentEpochSlice = completed.slice(anchorIndex);
  const activeAnchorMessageId = completed[anchorIndex]?.id ?? null;

  // 3. 计算自锚点以来的累计轮次与 Token 水位
  const deltaRounds = currentEpochSlice.length - baseWindow;
  let totalDeltaTokens = 0;
  if (deltaRounds > 0) {
    for (const m of currentEpochSlice.slice(baseWindow)) {
      totalDeltaTokens += estimateMessageTokens(m.content ?? '');
    }
  }

  // 4. 双触发判定：增量轮次达到 stride，或者新增 Token 冲破阈值
  const shouldAdvanceEpoch = deltaRounds >= epochStride || totalDeltaTokens >= maxEpochTokens;

  return {
    historyMessages: currentEpochSlice,
    activeAnchorMessageId,
    shouldAdvanceEpoch,
    isAnchorSelfHealed,
  };
}

/**
 * 推进 Epoch 翻页计算：当应当翻页时，将锚点向前移动 epochStride 步
 */
export function advanceEpochAnchor(
  messages: AiMessageRecord[],
  currentAnchorId: string | null,
  options?: EpochContextOptions
): { nextAnchorMessageId: string | null } {
  const epochStride = Math.max(2, options?.epochStride ?? 8);
  const completed = messages.filter((m) => m.role !== 'system' && m.status === 'completed');

  if (completed.length === 0) {
    return { nextAnchorMessageId: null };
  }

  let anchorIndex = completed.findIndex((m) => m.id === currentAnchorId);
  if (anchorIndex < 0) {
    anchorIndex = 0;
  }

  const nextIndex = Math.min(completed.length - 1, anchorIndex + epochStride);
  return {
    nextAnchorMessageId: completed[nextIndex]?.id ?? null,
  };
}
