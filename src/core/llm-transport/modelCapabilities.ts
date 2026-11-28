/**
 * Model Capability Profiles and Token Waterlines
 *
 * 管理长聊模型上下文物理容量、分级水线与交互档位映射
 */

export type InteractionTier = 'cold_chat' | 'hot_burst' | 'deep_work';

export interface TokenWaterline {
  prefetchTokens: number;
  commitTokens: number;
  hardLimitTokens: number;
  layer3BubbleMaxChars: number; // 静态常量，不随 tier 变化
}

export function resolveModelContextLimit(modelOrLimit?: number | string): number {
  if (typeof modelOrLimit === 'number' && !isNaN(modelOrLimit)) {
    return modelOrLimit;
  }
  if (typeof modelOrLimit === 'string') {
    const id = modelOrLimit.toLowerCase();
    if (id.includes('1m') || id.includes('gemini-1.5') || id.includes('gemini-2.0') || id.includes('gemini-pro')) {
      return 1_000_000;
    }
    if (id.includes('claude-3') || id.includes('gpt-4o') || id.includes('o1') || id.includes('o3') || id.includes('deepseek-r1') || id.includes('deepseek-v3')) {
      return 128_000;
    }
    if (id.includes('8k')) return 8_000;
    if (id.includes('16k')) return 16_000;
    if (id.includes('32k')) return 32_000;
  }
  return 128_000;
}

/**
 * 严格按可用容量与模型档位解析 Token 水线
 * Layer 3 气泡裁剪上限按静态模型窗口固定，杜绝冷热交替时动态还原击穿热缓存
 */
export function resolveTokenWaterline(
  modelOrLimit?: number | string,
  tier: InteractionTier = 'cold_chat',
  fixedOverheadTokens: number = 2_000,
  maxOutputTokens: number = 4_096
): TokenWaterline {
  const modelContextLimit = resolveModelContextLimit(modelOrLimit);
  const usable = Math.max(2000, modelContextLimit - fixedOverheadTokens - maxOutputTokens);
  const hardLimitTokens = Math.floor(usable * 0.85);
  const dynamicCap = Math.floor(usable * 0.65);

  // 1. 静态入窗裁剪阈值（按模型静态上限固定，冷热切换字节零漂移）
  const layer3BubbleMaxChars = modelContextLimit >= 64_000 ? 8_000 : 4_000;

  // 2. 动态软水线（仅限高频热聊/深度工作 && 大模型时升档）
  let softCommit = 10_000;
  if (modelContextLimit >= 200_000) {
    if (tier === 'deep_work') {
      softCommit = 96_000;
    } else if (tier === 'hot_burst') {
      softCommit = 48_000;
    } else {
      softCommit = 16_000;
    }
  } else if (modelContextLimit >= 64_000) {
    if (tier === 'deep_work') {
      softCommit = 36_000;
    } else if (tier === 'hot_burst') {
      softCommit = 24_000;
    } else {
      softCommit = 10_000;
    }
  } else {
    // 8K ~ 32K 小窗口模型
    softCommit = dynamicCap;
  }

  const commitTokens = Math.min(softCommit, dynamicCap);
  const prefetchTokens = Math.floor(commitTokens * 0.72);
  return { prefetchTokens, commitTokens, hardLimitTokens, layer3BubbleMaxChars };
}

/**
 * 校验目标回合切片边界是否处于未闭合的工具调用配对中间 (Tool-Pairing Boundary Guard)
 */
export function isInsideToolPair(allTurns: Array<{ messages: any[] }>, targetTurnIdx: number): boolean {
  if (!allTurns || targetTurnIdx < 0 || targetTurnIdx >= allTurns.length) return false;
  const currentTurn = allTurns[targetTurnIdx];
  const firstMsg = currentTurn?.messages?.[0];
  if (!firstMsg) return false;

  // 1. 若当前回合首条消息本身就是工具结果
  if (firstMsg.role === 'tool' || firstMsg.type === 'tool' || firstMsg.metadata?.toolCallId) {
    return true;
  }

  // 2. 检查此前所有历史消息中，是否有未闭合的 tool_calls
  let pendingToolCalls = 0;
  for (let t = 0; t < targetTurnIdx; t++) {
    for (const m of allTurns[t].messages) {
      if (m.role === 'assistant' && (m.metadata?.toolCalls || m.metadata?.tool_calls)) {
        const calls = m.metadata.toolCalls || m.metadata.tool_calls;
        pendingToolCalls += Array.isArray(calls) ? calls.length : 1;
      } else if (m.role === 'tool' || m.type === 'tool' || m.metadata?.toolCallId) {
        if (pendingToolCalls > 0) pendingToolCalls--;
      }
    }
  }

  return pendingToolCalls > 0;
}
