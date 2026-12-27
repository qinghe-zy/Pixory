/**
 * IM Companion Wakeup Generation Service (伴侣预约主动唤醒与后台静默生成服务)
 *
 * 核心职责：
 * 1. 解耦于任何特定 UI 组件的后台/离线追平静默生成（无需通知权限亦 100% 落库执行）；
 * 2. 处理 Android Headless Alarm / GlobalHeartbeatEngine 触发的主动唤醒与杀后台补偿；
 * 3. 作息感知自钳位：Headless 深夜唤醒 (23:30 ~ 07:00) 顺延至次晨 07:30，前台补偿则智能恢复；
 * 4. 完整装填五层连续记忆快照 (Layer 1~5)，修复 baseUrl/apiKey 透传与并发幂等互斥；
 * 5. 生成结果落盘 ai_messages，递增未读红点计数并自动接力下一阶梯退避闹钟。
 */

import { initDatabase, type PixorySpace } from '../../database';
import { markImThreadsMutated } from '../../services/aiHomeMutationEvents';
import { streamClient, isNativeReasoningModelId } from '../../core/llm-transport/streamClient';
import { getActiveProviderConfig } from '../../core/llm-transport/secureApiKey';
import type { CompanionMemoryRecord, MemoryRecallCandidate } from '../../core/memory/memoryTypes';
import {
  getPendingPing,
  clearPendingPing,
  postponePendingPing,
  savePendingPing,
  getVisibleImMessages,
  getContextMessagesFromAnchor,
  consumeThreadPendingDiaryHook,
  insertImMessage,
  updateThreadLivingState,
} from '../repository/imThreadRepository';
import type { ImCompanionPersonalization } from '../repository/imSettingsRepository';
import { resolveEffectiveDnd, DEFAULT_DND_CONFIG, type EffectiveDndConfig } from '../heartbeat/imDndGuard';
import { HIBERNATION_CUTOFF_MS } from '../heartbeat/proactivePacingGuard';
import { buildChatPayload } from '../engine/imContextBuilder';
import { parseStatusTag, parsePingTag, parseVoiceTag, tokenizeMultimodalSegment } from '../engine/imTagParser';
import { stripMetaTags, sanitizeThoughtForUi } from '../engine/tagAwareStreamParser';
import { sanitizeCompanionBubble } from '../engine/humanizeOutputGate';
import { advanceLivingState } from '../engine/imAgencyEngine';
import { isTimeInSleepPeriod, getNextMorning730 } from '../engine/naturalTimeParser';
import { planFallbackProactivePing } from '../engine/imProactiveFallbackPlanner';
import { resolveCompanionRolePrompt, type CompanionRoleCardSnapshot } from '../engine/imRolePromptResolver';
import { scheduleProactivePingAlarm } from './imNotificationManager';
import { GlobalHeartbeatEngine } from '../heartbeat/globalHeartbeatEngine';
import type { ImMessage, ImCompanionLivingState } from '../types';

export { resolveCompanionRolePrompt };

// 模块级提升的分句正则常量 (js-hoist-regexp)
const BR_SPLIT_REGEX = /\[br\s*\/?\]|<\/?br\s*\/?>/i;
const THINK_BLOCK_MATCH_REGEX = /<(?:think|thought)>([\s\S]*?)<\/(?:think|thought)>/i;
const THINK_BLOCK_STRIP_REGEX = /<(?:think|thought)>[\s\S]*?<\/(?:think|thought)>/gi;
const HEADLESS_GENERATION_TIMEOUT_MS = 35000;

// 并发唤醒互斥锁与用户抢占取消表
const inFlightWakeups = new Map<string, AbortController>();

export function cancelInFlightWakeup(space: PixorySpace, threadId: string): void {
  const key = `${space}:${threadId}`;
  const ctrl = inFlightWakeups.get(key);
  if (ctrl) {
    ctrl.abort();
    inFlightWakeups.delete(key);
  }
}

export function cancelAllWakeupsForSpace(space: PixorySpace): void {
  const prefix = `${space}:`;
  for (const [key, ctrl] of Array.from(inFlightWakeups.entries())) {
    if (key.startsWith(prefix)) {
      ctrl.abort();
      inFlightWakeups.delete(key);
    }
  }
}

export function isWakeupInFlight(space: PixorySpace, threadId: string): boolean {
  return inFlightWakeups.has(`${space}:${threadId}`);
}

interface ThreadRow {
  id: string;
  roleCardId: string | null;
  providerId?: string | null;
  modelId?: string | null;
  proactive_enabled?: number | null;
  context_window_n: number | null;
  living_state_json: string | null;
  consecutive_unreplied_count: number | null;
  last_user_interaction_at?: number | null;
  dnd_override_enabled?: number | null;
  dnd_start_time?: string | null;
  dnd_end_time?: string | null;
  im_settings_json?: string | null;
}

export async function executeWakeupGeneration(
  space: PixorySpace,
  threadId: string,
  options?: { isHeadless?: boolean; now?: number }
): Promise<boolean> {
  // 隐私边界守卫：私密空间在后台 Headless 或未解锁状态下严禁打开数据库或发起模型请求
  if (space === 'personal') {
    if (options?.isHeadless === true) return false;
    if (
      typeof GlobalHeartbeatEngine.shared.isPersonalSpaceUnlocked === 'function' &&
      !GlobalHeartbeatEngine.shared.isPersonalSpaceUnlocked()
    ) {
      return false;
    }
  }

  const lockKey = `${space}:${threadId}`;
  if (inFlightWakeups.has(lockKey)) {
    return false;
  }

  const now = options?.now || Date.now();
  const ping = await getPendingPing(space, threadId);
  if (!ping || ping.pendingPingAt > now) {
    return false;
  }

  const db = await initDatabase(space);
  const thread = await db.getFirstAsync<ThreadRow>(
    `SELECT id, roleCardId, providerId, modelId, proactive_enabled, context_window_n,
            living_state_json, consecutive_unreplied_count, last_user_interaction_at,
            dnd_override_enabled, dnd_start_time, dnd_end_time, im_settings_json
     FROM ai_threads WHERE id = ? LIMIT 1;`,
    [threadId]
  );

  // 解析会话级免打扰与专属个性化契约
  let effectiveDnd: EffectiveDndConfig = DEFAULT_DND_CONFIG;
  if (thread?.dnd_override_enabled !== null && thread?.dnd_override_enabled !== undefined) {
    effectiveDnd = {
      enabled: Boolean(thread.dnd_override_enabled),
      startTime: thread.dnd_start_time || DEFAULT_DND_CONFIG.startTime,
      endTime: thread.dnd_end_time || DEFAULT_DND_CONFIG.endTime,
      source: 'custom_override',
    };
  }

  let personalization: ImCompanionPersonalization | null = null;
  let voiceReplyEnabled = true;
  if (thread?.im_settings_json) {
    try {
      const parsed = JSON.parse(thread.im_settings_json);
      personalization = parsed;
      if (typeof parsed?.voiceReplyEnabled === 'boolean') {
        voiceReplyEnabled = parsed.voiceReplyEnabled;
      }
    } catch {}
  }

  // 1. 作息感知自校准：
  // - 若为后台 Headless 唤醒，或原定闹钟本身落在睡眠期，顺延至次晨醒来时刻；
  // - 若为用户主动打开 App 触发的离线追平 (isHeadless === false) 且原闹钟在白天/傍晚，立即静默补偿生成！
  const isForegroundCatchUp = options?.isHeadless === false;
  if (isTimeInSleepPeriod(now, effectiveDnd) && (!isForegroundCatchUp || isTimeInSleepPeriod(ping.pendingPingAt, effectiveDnd))) {
    const nextMorning = getNextMorning730(now, effectiveDnd);
    await postponePendingPing(space, threadId, nextMorning);
    void scheduleProactivePingAlarm(threadId, nextMorning, space);
    return false;
  }

  if (!thread || thread.proactive_enabled === 0) {
    await clearPendingPing(space, threadId);
    return false;
  }

  // 2. 72小时断连守卫：只有当超过 72 小时无任何互动时，才进入休眠
  const elapsedSinceUser = thread.last_user_interaction_at ? now - thread.last_user_interaction_at : 0;
  if (elapsedSinceUser >= HIBERNATION_CUTOFF_MS) {
    await clearPendingPing(space, threadId);
    return false;
  }

  let livingState: ImCompanionLivingState | undefined;
  if (thread.living_state_json) {
    try {
      livingState = JSON.parse(thread.living_state_json) as ImCompanionLivingState;
    } catch {}
  }

  // 若伴侣处于 sleeping 且当前仍在睡眠窗，顺延至次晨
  if (livingState?.activityLoad === 'sleeping' && (!isForegroundCatchUp || isTimeInSleepPeriod(now, effectiveDnd))) {
    const nextMorning = getNextMorning730(now, effectiveDnd);
    await postponePendingPing(space, threadId, nextMorning);
    void scheduleProactivePingAlarm(threadId, nextMorning, space);
    return false;
  }

  let role: CompanionRoleCardSnapshot | null = null;
  if (thread.roleCardId) {
    role = await db.getFirstAsync<CompanionRoleCardSnapshot>(
      `SELECT name, prompt, description, sourceJson FROM ai_role_cards WHERE id = ? LIMIT 1;`,
      [thread.roleCardId]
    );
  }

  const { rolePrompt, companionName, personaAnchor } = resolveCompanionRolePrompt(role, undefined, personalization);
  const windowN = thread.context_window_n || 20;

  let recentMessages: ImMessage[] = [];
  let epochSlotJson: string | undefined;
  let epochSummaryJson: string | undefined;
  let epochCoreFactsJson: string | undefined;
  let anchorMessageId: string | undefined;
  let l1Slots: CompanionMemoryRecord[] = [];
  let l1Summary: CompanionMemoryRecord | null = null;
  let coreFacts: CompanionMemoryRecord[] = [];
  let allL2Memories: CompanionMemoryRecord[] = [];
  let recalledMemories: MemoryRecallCandidate[] = [];
  let epochCatalogText: string | undefined;
  let activeArcNotice: string | null | undefined;
  let pendingDiaryHook: string | null = null;

  try {
    const { imEpochRepository } = await import('../repository/imEpochRepository');
    const preEpochState =
      thread.roleCardId && typeof imEpochRepository?.getOrCreateState === 'function'
        ? await imEpochRepository.getOrCreateState(space, threadId, thread.roleCardId).catch(() => null)
        : null;
    anchorMessageId = preEpochState?.active_anchor_msg_id || undefined;
  } catch {}

  if (anchorMessageId && typeof getContextMessagesFromAnchor === 'function') {
    recentMessages = await getContextMessagesFromAnchor(space, threadId, anchorMessageId, Math.max(windowN * 4, 120)).catch(() => []);
  }
  if (recentMessages.length === 0) {
    recentMessages = (await getVisibleImMessages(space, threadId, Math.max(windowN * 3, 60))).reverse();
  }

  try {
    const diaryHookPromise =
      typeof consumeThreadPendingDiaryHook === 'function'
        ? consumeThreadPendingDiaryHook(space, threadId).catch(() => null)
        : Promise.resolve(null);

    if (thread.roleCardId) {
      const recentUserMsg = [...recentMessages].reverse().find((m) => m.role === 'user' && m.content);
      const memoryUserInput = recentUserMsg?.content || ping.intent || '';
      const { prepareTurnMemoryContext } = await import('../engine/memoryTurnCoordinator');
      const [prepared, diaryHook] = await Promise.all([
        prepareTurnMemoryContext({
          space,
          threadId,
          roleCardId: thread.roleCardId,
          userInput: memoryUserInput,
          recentMessages,
          recallLimit: 3,
          isWakeupOrProactive: true,
          nowMs: now,
        }),
        diaryHookPromise,
      ]);
      epochSlotJson = prepared.epochState?.active_slot_json;
      epochSummaryJson = prepared.epochState?.active_summary_json;
      epochCoreFactsJson = prepared.epochState?.active_core_facts_json;
      anchorMessageId = prepared.epochState?.active_anchor_msg_id || anchorMessageId;
      l1Slots = prepared.slots;
      l1Summary = prepared.l1Summary;
      coreFacts = prepared.coreFacts;
      allL2Memories = prepared.allL2Memories;
      recalledMemories = prepared.recalled;
      epochCatalogText = prepared.epochCatalogText;
      activeArcNotice = prepared.activeArcNotice;
      pendingDiaryHook = diaryHook;
    } else {
      pendingDiaryHook = await diaryHookPromise;
    }
  } catch {
    // 轻量测试环境无完整表时平滑降级
  }

  let midEpochDeltaFacts: CompanionMemoryRecord[] = [];
  if (epochCoreFactsJson && coreFacts.length > 0) {
    try {
      const { computeMidEpochDeltaFacts } = await import('../engine/imContextBuilder');
      midEpochDeltaFacts = computeMidEpochDeltaFacts(coreFacts, epochCoreFactsJson);
    } catch {}
  }

  // 4. 获取会话级 Provider 配置并完整透传 baseUrl + apiKey 调用大模型
  const providerConfig = await getActiveProviderConfig(space, thread.providerId, thread.modelId);
  if (!providerConfig || !providerConfig.apiKey) {
    await clearPendingPing(space, threadId);
    return false;
  }

  const isNativeReasoningModel = typeof isNativeReasoningModelId === 'function'
    ? isNativeReasoningModelId(thread.modelId || providerConfig.modelId, providerConfig.supportsThinking)
    : false;

  // 若杀后台逾期较久后在深夜补偿白天闹钟，时间锚定为原定闹钟时刻以保持作息逻辑自洽
  const lastMsgTime = recentMessages.length > 0 && recentMessages[recentMessages.length - 1]?.createdAt
    ? (Date.parse(recentMessages[recentMessages.length - 1].createdAt) || 0)
    : 0;
  const effectiveContextNow =
    isForegroundCatchUp && isTimeInSleepPeriod(now) && !isTimeInSleepPeriod(ping.pendingPingAt) && ping.pendingPingAt > lastMsgTime
      ? ping.pendingPingAt
      : now;

  const payload = buildChatPayload(
    {
      rolePrompt,
      roleName: companionName,
      l1Slots,
      l1Summary,
      coreFacts,
      allL2Memories,
      epochCatalogText,
      activeArcNotice,
      epochSlotJson,
      epochSummaryJson,
      epochCoreFactsJson,
      midEpochDeltaFacts,
      recalledMemories,
      pendingDiaryHook,
      historyMessages: recentMessages,
      livingState,
      now: effectiveContextNow,
      isWakeupPing: true,
      pingIntent: ping.intent,
      milestones: personalization?.milestones,
      windowN,
      anchorMessageId,
      voiceReplyEnabled,
      personaAnchor,
      isNativeReasoningModel,
    },
    ''
  );

  let fullRawResponse = '';
  let wakeupUsage: any = undefined;
  const streamStartTime = Date.now();
  const abortController = new AbortController();
  inFlightWakeups.set(lockKey, abortController);
  const timeoutId = setTimeout(() => abortController.abort(), HEADLESS_GENERATION_TIMEOUT_MS);

  try {
    const stream = streamClient.streamText(payload, {
      providerId: providerConfig.providerId,
      modelId: thread.modelId || providerConfig.modelId,
      baseUrl: providerConfig.baseUrl,
      apiKey: providerConfig.apiKey,
      protocol: providerConfig.protocol,
      supportsThinking: providerConfig.supportsThinking,
      companionFastThinking: true,
      thinkingBudgetTokens: isNativeReasoningModel ? 1536 : undefined,
      abortSignal: abortController.signal,
      onUsage: (u) => {
        wakeupUsage = u;
      },
    });

    for await (const chunk of stream) {
      fullRawResponse += chunk;
    }
  } catch (err: any) {
    if (err?.name === 'AbortError' && !inFlightWakeups.has(lockKey)) {
      // 用户主动发消息抢占取消，直接退出不覆盖用户状态
      return false;
    }
    // 离线/弱网保底：若 retryCount < 2，顺延 10 分钟重试
    if (ping.retryCount < 2) {
      const retryAt = now + 10 * 60 * 1000;
      await postponePendingPing(space, threadId, retryAt);
      void scheduleProactivePingAlarm(threadId, retryAt, space);
    } else {
      await clearPendingPing(space, threadId);
    }
    return false;
  } finally {
    clearTimeout(timeoutId);
    inFlightWakeups.delete(lockKey);
  }

  // 5. 解析伴侣状态流转 [STATUS: ...]
  const statusUpdate = parseStatusTag(fullRawResponse);
  let updatedLiving = livingState;
  if (statusUpdate) {
    updatedLiving = advanceLivingState(livingState, statusUpdate, effectiveContextNow);
    void updateThreadLivingState(space, threadId, updatedLiving);
  }

  // 6. 解析新预约的主动闹钟 [PING: ...]
  const nextPing = parsePingTag(fullRawResponse, now, updatedLiving, effectiveDnd);

  // 7. 剥离深度思考块与切分短句气泡并持久化落库
  let thoughtText = '';
  let textWithoutThought = fullRawResponse;
  const thinkMatch = fullRawResponse.match(THINK_BLOCK_MATCH_REGEX);
  if (thinkMatch) {
    thoughtText = sanitizeThoughtForUi(thinkMatch[1].trim(), { isFinal: true });
    textWithoutThought = fullRawResponse.replace(THINK_BLOCK_STRIP_REGEX, '');
  }

  const rawSentences = textWithoutThought.split(BR_SPLIT_REGEX);
  const cleanItems: Array<{ text: string; isVoice: boolean; style?: string }> = [];
  for (const s of rawSentences) {
    const trimmed = s.trim();
    if (!trimmed || trimmed === '[PASS]') continue;
    const atoms = tokenizeMultimodalSegment(trimmed);
    for (const atom of atoms) {
      if (atom.kind === 'text') {
        const sanitized = sanitizeCompanionBubble(atom.payload, { preserveInlineStageActions: true });
        if (sanitized && sanitized !== '[PASS]') {
          cleanItems.push({ text: sanitized, isVoice: false });
        }
      } else if (atom.kind === 'voice') {
        const vTag = parseVoiceTag(atom.payload);
        if (vTag) {
          if (voiceReplyEnabled) {
            cleanItems.push({ text: vTag.text, isVoice: true, style: vTag.styleDirective });
          } else {
            cleanItems.push({ text: vTag.text, isVoice: false });
          }
        }
      }
    }
  }

  // 当整轮回复无实质对白/语音（含 [PASS]，无论是否带 <think>）时：
  // 清除本次闹钟，不落库孤立 thought 气泡，不递增未回计数，不挂载下一轮 fallback 闹钟（仅当模型显式输出新 [PING:...] 时才保存该预约）
  if (cleanItems.length === 0) {
    await clearPendingPing(space, threadId);
    if (nextPing && typeof savePendingPing === 'function') {
      await savePendingPing(space, threadId, nextPing.targetTimestamp, nextPing.intent);
      void scheduleProactivePingAlarm(threadId, nextPing.targetTimestamp, space);
    }
    return false;
  }

  const baseMsgTime = Math.max(effectiveContextNow, lastMsgTime + 1000);
  const burstGroupId = `burst_wakeup_${baseMsgTime}`;

  // 若模型包含了深度思考内容，以独立的思考气泡率先入库（默认闭合）
  if (thoughtText.length > 0) {
    const thoughtMsg: ImMessage = {
      id: `im_msg_${baseMsgTime}_thought_w`,
      threadId,
      burstGroupId,
      role: 'assistant',
      content: thoughtText,
      type: 'thought',
      status: 'sent',
      deliveryStatus: 'delivered',
      visibleAt: null,
      metadata: {
        isThinking: false,
        durationSeconds: 2,
        isCollapsed: true, // 默认单行闭合
      },
      createdAt: new Date(baseMsgTime).toISOString(),
    };
    await insertImMessage(space, thoughtMsg);
  }

  for (let i = 0; i < cleanItems.length; i++) {
    const item = cleanItems[i];
    const msgTime = baseMsgTime + (i + 1) * 500;
    const estDurationMs = Math.max(1000, Math.min(60000, Math.round(item.text.length * 240)));
    const msg: ImMessage = {
      id: `im_msg_${baseMsgTime}_${i}_w`,
      threadId,
      burstGroupId,
      role: 'assistant',
      content: item.text,
      type: item.isVoice ? 'voice' : 'text',
      voice: item.isVoice
        ? {
            audioUri: '',
            durationMs: estDurationMs,
            transcription: item.text,
            isPlayed: false,
            style: item.style,
          }
        : undefined,
      status: 'sent',
      deliveryStatus: 'delivered',
      visibleAt: null,
      createdAt: new Date(msgTime).toISOString(),
    };
    await insertImMessage(space, msg);
  }

  if (thread.roleCardId && cleanItems.length > 0) {
    try {
      const { settlePostReplyMemorySignals } = await import('../engine/memoryTurnCoordinator');
      const streamLatencyMs = Math.max(0, Date.now() - streamStartTime);
      await settlePostReplyMemorySignals({
        space,
        threadId,
        roleCardId: thread.roleCardId,
        recalled: recalledMemories,
        fullRawResponse,
        alreadyExecutedRecallRound: true,
        telemetry: wakeupUsage
          ? {
              turnId: `wakeup_${baseMsgTime}`,
              modelId: thread.modelId || providerConfig.modelId,
              inputTokens: wakeupUsage.promptTokens ?? 0,
              outputTokens: wakeupUsage.completionTokens ?? 0,
              cacheReadTokens: wakeupUsage.cachedPromptTokens ?? 0,
              cacheWriteTokens: 0,
              totalTokens: (wakeupUsage.promptTokens ?? 0) + (wakeupUsage.completionTokens ?? 0),
              latencyMs: streamLatencyMs,
            }
          : undefined,
      });
    } catch {
      // 轻量测试环境或记忆库不可用时平滑降级
    }
  }

  // 8. 递增未回复计数与未读红点计数（若用户当前未停留在该聊天窗口）
  const newUnrepliedCount = (thread.consecutive_unreplied_count ?? 0) + 1;
  const isThreadActivelyOpen =
    typeof GlobalHeartbeatEngine.shared.isThreadActivelyOpen === 'function' &&
    GlobalHeartbeatEngine.shared.isThreadActivelyOpen(space, threadId);
  const unreadDelta = isThreadActivelyOpen ? 0 : cleanItems.length;

  await db.runAsync(
    `UPDATE ai_threads
     SET consecutive_unreplied_count = ?,
         im_unread_count = COALESCE(im_unread_count, 0) + ?,
         updatedAt = ?
     WHERE id = ?;`,
    [newUnrepliedCount, unreadDelta, new Date(baseMsgTime).toISOString(), threadId]
  );
  markImThreadsMutated(space);

  // 9. 先清除已完成的本次闹钟，再按模型显式 [PING] 或三阶退避兜底规划器挂载下一轮闹钟
  await clearPendingPing(space, threadId);
  if (typeof savePendingPing === 'function') {
    const effectiveNextPing =
      nextPing ||
      (thread.proactive_enabled !== undefined
        ? planFallbackProactivePing({
            consecutiveUnreplied: newUnrepliedCount,
            lastUserInteractionAt: thread.last_user_interaction_at ?? now,
            livingState: updatedLiving,
            now,
            dndConfig: effectiveDnd,
            proactiveFrequencyGear: personalization?.proactiveFrequencyGear,
          })
        : null);

    if (effectiveNextPing) {
      await savePendingPing(space, threadId, effectiveNextPing.targetTimestamp, effectiveNextPing.intent);
      void scheduleProactivePingAlarm(threadId, effectiveNextPing.targetTimestamp, space);
    }
  }

  // 10. 广播全局心跳事件（刷新会话列表预览与未读红点），并在普通空间且非当前会话窗口时发送系统通知
  GlobalHeartbeatEngine.shared.notifyListeners(threadId, space);
  if (unreadDelta > 0 && space === 'normal') {
    try {
      const { postCompanionNotificationSafely } = await import('./imNotificationManager');
      const previewText = cleanItems.map((it) => it.text).join(' ').slice(0, 80);
      void postCompanionNotificationSafely(space, threadId, companionName, previewText);
    } catch {}
  }

  return true;
}
