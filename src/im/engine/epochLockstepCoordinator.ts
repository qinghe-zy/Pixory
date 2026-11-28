import type { PixorySpace } from '../../database';
import { imEpochRepository, type ImEpochStateRow } from '../repository/imEpochRepository';
import { groupMessagesIntoLogicalTurns, type LogicalTurn } from '../context/turnNormalizer';
import type { ImMessage } from '../types';
import {
  resolveTokenWaterline,
  type TokenWaterline,
  type InteractionTier,
} from '../../core/llm-transport/modelCapabilities';

export interface EpochParameters {
  baseWindow: number;
  stepTurns: number;
  prefetchAt: number;
  commitAt: number;
  elasticMax: number;
  turnMinRetainTurns: number;
  tokenMinCompressibleTurns: number;
  tokenMinRetainTurns: number;
}

/**
 * 动态派生阶梯与水线参数
 * 根据用户自定义的 contextWindowN 自适应计算，解耦日常轮数与 Token 物理防爆门槛
 */
export function calculateEpochParameters(userConfiguredWindowN?: number): EpochParameters {
  const baseWindow = Math.max(10, userConfiguredWindowN || 20);
  const stepTurns = Math.min(8, Math.max(4, Math.round(baseWindow * 0.3)));
  const prefetchAt = baseWindow + stepTurns - 2;
  const commitAt = baseWindow + stepTurns;
  const elasticMax = commitAt + Math.max(2, Math.floor(stepTurns * 0.5));
  const turnMinRetainTurns = Math.max(4, Math.floor(baseWindow * 0.4));
  const tokenMinCompressibleTurns = 6;
  const tokenMinRetainTurns = Math.min(4, turnMinRetainTurns);

  return {
    baseWindow,
    stepTurns,
    prefetchAt,
    commitAt,
    elasticMax,
    turnMinRetainTurns,
    tokenMinCompressibleTurns,
    tokenMinRetainTurns,
  };
}

/**
 * Stage 1（Prefetch）步长计算：
 * 判定日常轮数驱动与 Token 突发防爆，返回需要提炼滑出的回合数。若均未达到门槛则返回 null。
 */
export function computeTargetStepTurns(
  activeTurns: LogicalTurn[],
  params: EpochParameters,
  activeTokens: number,
  waterline?: TokenWaterline
): number | null {
  const turnCount = activeTurns.length;

  const isTurnDriven = turnCount >= params.prefetchAt;
  const isTokenExplosion =
    waterline !== undefined &&
    activeTokens >= waterline.prefetchTokens &&
    turnCount >= params.tokenMinCompressibleTurns;

  if (!isTurnDriven && !isTokenExplosion) {
    return null;
  }

  const minRetain = isTokenExplosion
    ? params.tokenMinRetainTurns
    : params.turnMinRetainTurns;

  const maxAllowedStep = turnCount - minRetain;
  if (maxAllowedStep <= 0) return null;

  if (!isTokenExplosion || !waterline) {
    return Math.min(maxAllowedStep, Math.max(1, params.stepTurns));
  }

  let targetStep = Math.min(maxAllowedStep, Math.max(1, params.stepTurns));
  let runningTokens = activeTokens;
  const targetSafetyWaterline = waterline.prefetchTokens * 0.85;

  while (targetStep < maxAllowedStep && runningTokens > targetSafetyWaterline) {
    const turnToEvict = activeTurns[targetStep];
    const turnTokens = turnToEvict.messages.reduce(
      (sum, m) => sum + Math.ceil((m.content?.length || 0) / 3.5),
      0
    );
    runningTokens -= turnTokens;
    targetStep++;
  }

  return Math.min(maxAllowedStep, Math.max(1, targetStep));
}

export interface LockstepWindowResult {
  activeSlotJson: string;
  activeSummaryJson: string;
  activeCoreFactsJson: string;
  activeCatalogText?: string | null;
  windowMessages: ImMessage[];
  epochVersion: number;
  evictedUpToTurn: number;
  activeAnchorMessageId?: string | null;
  didStepEpoch: boolean;
}

export interface EvaluateAndAssembleOptions {
  modelId?: string;
  providerId?: string;
  activeTokens?: number;
  tier?: InteractionTier;
  waterline?: TokenWaterline;
}

export class EpochLockstepCoordinatorService {
  private inFlightTasks = new Set<string>();
  private activeAbortControllers = new Map<string, AbortController>();

  /**
   * 每一轮组装 Prompt 时调用：极速判定水位并协调预提炼与原子跃迁
   */
  public async evaluateAndAssemble(
    space: PixorySpace,
    threadId: string,
    roleCardId: string,
    userConfiguredWindowN: number,
    allVisibleMessages: ImMessage[],
    llmCompactor?: (evictingSlice: ImMessage[], prevSlot: string, prevSumm: string) => Promise<{
      slotJson?: string;
      summaryJson?: string;
      coreFactsJson?: string;
      catalogText?: string;
      l2Mutations?: any[];
    } | null>,
    latestCoreFacts?: any[],
    latestCatalogText?: string | null,
    options?: EvaluateAndAssembleOptions
  ): Promise<LockstepWindowResult> {
    const params = calculateEpochParameters(userConfiguredWindowN);
    const tier = options?.tier || 'hot_burst';
    const waterline =
      options?.waterline ||
      (typeof resolveTokenWaterline === 'function'
        ? resolveTokenWaterline(options?.modelId, tier)
        : undefined);

    let state = await imEpochRepository.getOrCreateState(space, threadId, roleCardId);

    // 世代初始画像冻结机制：若当前世代 core facts 为空且存在实时画像，执行首次快照冻结
    if (
      (!state.active_core_facts_json || state.active_core_facts_json === '[]') &&
      Array.isArray(latestCoreFacts) &&
      latestCoreFacts.length > 0
    ) {
      const serialized = JSON.stringify(latestCoreFacts);
      await imEpochRepository.updateActiveCoreFacts(space, threadId, serialized);
      state = await imEpochRepository.getOrCreateState(space, threadId, roleCardId);
    }

    // 世代初始目录冻结机制：仅当 active_catalog_text 处于 NULL/未初始化态时一次性落盘，Epoch 内字节零漂移
    if (
      (state.active_catalog_text === null || state.active_catalog_text === undefined) &&
      typeof latestCatalogText === 'string' &&
      typeof imEpochRepository.updateActiveCatalogText === 'function'
    ) {
      await imEpochRepository.updateActiveCatalogText(space, threadId, latestCatalogText);
      state = await imEpochRepository.getOrCreateState(space, threadId, roleCardId);
    }

    const allTurns = groupMessagesIntoLogicalTurns(allVisibleMessages);

    if (allTurns.length === 0) {
      return {
        activeSlotJson: state.active_slot_json,
        activeSummaryJson: state.active_summary_json,
        activeCoreFactsJson: state.active_core_facts_json || '[]',
        activeCatalogText: state.active_catalog_text ?? null,
        windowMessages: [],
        epochVersion: state.epoch_version,
        evictedUpToTurn: state.evicted_up_to_turn,
        activeAnchorMessageId: state.active_anchor_msg_id,
        didStepEpoch: false,
      };
    }

    // 1. 定位当前活跃锚点回合 (严格区分“首次初始化/真被删”与“分页切片截断”，杜绝假性野指针自愈吞掉预提炼)
    let anchorTurnIdx = this.findTurnIndex(allTurns, state.active_anchor_msg_id);
    if (anchorTurnIdx === -1) {
      const verifiedAnchor = state.active_anchor_msg_id
        ? await imEpochRepository.verifyAndHealAnchor(space, threadId)
        : null;

      if (!verifiedAnchor) {
        anchorTurnIdx = Math.max(0, allTurns.length - params.baseWindow);
        const healedAnchorId = allTurns[anchorTurnIdx].firstMessageId;
        await imEpochRepository.updateActiveAnchor(space, threadId, healedAnchorId);
        state = await imEpochRepository.getOrCreateState(space, threadId, roleCardId);
      } else {
        anchorTurnIdx = 0;
      }
    }

    let activeTurns = allTurns.slice(anchorTurnIdx);
    let didStepEpoch = false;

    const activeTokens =
      options?.activeTokens ??
      activeTurns.reduce((sum, t) => {
        return (
          sum +
          t.messages.reduce(
            (mSum, m) => mSum + Math.ceil((m.content?.length || 0) / 3.5),
            0
          )
        );
      }, 0);

    // 2. 检查阶段 2 COMMIT 水位
    // 条件 1：日常轮数驱动 (activeTurns.length >= params.commitAt)
    // 条件 2：Token 物理防爆 (activeTokens >= waterline.commitTokens 且 activeTurns.length >= params.tokenMinCompressibleTurns)
    const isTurnCommit = activeTurns.length >= params.commitAt;
    const isTokenCommit =
      waterline !== undefined &&
      activeTokens >= waterline.commitTokens &&
      activeTurns.length >= params.tokenMinCompressibleTurns;

    if (isTurnCommit || isTokenCommit) {
      const stagedTargetAnchor = state.staged_target_anchor_id || state.staged_next_anchor_msg_id;
      let stagedAnchorMatches = false;
      let stagedStep = params.stepTurns;

      if (stagedTargetAnchor) {
        const foundIdx = this.findTurnIndex(allTurns, stagedTargetAnchor);
        if (foundIdx > anchorTurnIdx) {
          stagedAnchorMatches = true;
          stagedStep = foundIdx - anchorTurnIdx;
        } else if (foundIdx === -1 && state.active_anchor_msg_id) {
          // Staged 目标锚点消息在当前切片中未找到：
          // 仅当确认被物理删除或不可达时自愈退回 idle
          if (typeof imEpochRepository.resetStagedToIdle === 'function') {
            await imEpochRepository.resetStagedToIdle(space, threadId);
            state = await imEpochRepository.getOrCreateState(space, threadId, roleCardId);
          }
        }
      }

      const nextEvictedTurnIndex = Math.max(
        state.evicted_up_to_turn,
        anchorTurnIdx + stagedStep - 1
      );

      // 情况 A (就绪态)：阶段 1 预提炼产物已落盘且锚点对齐目标切换回合 -> 原子翻转
      if (stagedAnchorMatches && stagedTargetAnchor) {
        state = await imEpochRepository.commitStagedEpochLockstep(
          space,
          threadId,
          roleCardId,
          nextEvictedTurnIndex
        );
        anchorTurnIdx += stagedStep;
        activeTurns = allTurns.slice(anchorTurnIdx);
        didStepEpoch = true;
      }
      // 情况 B (手速超快弹性态)：在弹性范围以内且未击穿 hardLimit 物理红线 -> 保持旧锚点不跳！
      else if (
        activeTurns.length <= params.elasticMax &&
        (waterline === undefined || activeTokens < waterline.hardLimitTokens)
      ) {
        if (llmCompactor) {
          const calculatedStep =
            computeTargetStepTurns(activeTurns, params, activeTokens, waterline) ||
            params.stepTurns;
          this.triggerShadowPreCompaction(
            space,
            threadId,
            roleCardId,
            params,
            state,
            activeTurns,
            calculatedStep,
            llmCompactor,
            latestCoreFacts,
            latestCatalogText
          );
        }
      }
      // 情况 C (网络/接口兜底态)：突破 elasticMax 或 hardLimit 物理红线，启动【零丢失本地启发式降级提取】后强制跃迁
      else {
        const fallbackStep =
          computeTargetStepTurns(activeTurns, params, activeTokens, waterline) ||
          params.stepTurns;
        const targetNextAnchor = allTurns[anchorTurnIdx + fallbackStep];
        const fallbackAnchorId = targetNextAnchor?.firstMessageId;

        if (fallbackAnchorId) {
          const evictingTurns = activeTurns.slice(0, fallbackStep);
          const fallbackSummary = this.generateLocalFallbackSummary(
            state.active_summary_json,
            evictingTurns.flatMap((t) => t.messages)
          );
          const nextCoreFactsJson = Array.isArray(latestCoreFacts)
            ? JSON.stringify(latestCoreFacts)
            : state.active_core_facts_json;
          const nextCatalogText =
            typeof latestCatalogText === 'string'
              ? latestCatalogText
              : state.active_catalog_text ?? null;

          await imEpochRepository.saveStagedPreCompaction({
            space,
            threadId,
            expectedEpochVersion: state.epoch_version,
            expectedAnchorMsgId: state.active_anchor_msg_id,
            nextAnchorMsgId: fallbackAnchorId,
            evictEndMsgId: evictingTurns[evictingTurns.length - 1].lastMessageId,
            slotJson: state.active_slot_json,
            summaryJson: fallbackSummary,
            coreFactsJson: nextCoreFactsJson,
            catalogText: nextCatalogText,
          });

          state = await imEpochRepository.commitStagedEpochLockstep(
            space,
            threadId,
            roleCardId,
            Math.max(state.evicted_up_to_turn, anchorTurnIdx + fallbackStep - 1)
          );
          anchorTurnIdx += fallbackStep;
          activeTurns = allTurns.slice(anchorTurnIdx);
          didStepEpoch = true;
        }
      }
    }

    // 3. 检查阶段 1 PREFETCH 水位
    const calculatedPrefetchStep = computeTargetStepTurns(
      activeTurns,
      params,
      activeTokens,
      waterline
    );
    const isStagedPending = Boolean(
      state.staged_target_anchor_id || state.staged_next_anchor_msg_id
    );

    if (calculatedPrefetchStep !== null && !isStagedPending && llmCompactor) {
      this.triggerShadowPreCompaction(
        space,
        threadId,
        roleCardId,
        params,
        state,
        activeTurns,
        calculatedPrefetchStep,
        llmCompactor,
        latestCoreFacts,
        latestCatalogText
      );
    }

    return {
      activeSlotJson: state.active_slot_json,
      activeSummaryJson: state.active_summary_json,
      activeCoreFactsJson: state.active_core_facts_json || '[]',
      activeCatalogText: state.active_catalog_text ?? null,
      windowMessages: activeTurns.flatMap((t) => t.messages),
      epochVersion: state.epoch_version,
      evictedUpToTurn: state.evicted_up_to_turn,
      activeAnchorMessageId: state.active_anchor_msg_id,
      didStepEpoch,
    };
  }

  private triggerShadowPreCompaction(
    space: PixorySpace,
    threadId: string,
    roleCardId: string,
    params: EpochParameters,
    state: ImEpochStateRow,
    activeTurns: LogicalTurn[],
    calculatedStep: number,
    llmCompactor: (evictingSlice: ImMessage[], prevSlot: string, prevSumm: string) => Promise<any>,
    latestCoreFacts?: any[],
    latestCatalogText?: string | null
  ) {
    if (activeTurns.length <= calculatedStep) return;

    const taskKey = `${space}:${threadId}:${state.epoch_version}:${state.active_anchor_msg_id}`;
    if (this.inFlightTasks.has(taskKey)) return;

    const evictingTurns = activeTurns.slice(0, calculatedStep);
    const nextAnchorTurn = activeTurns[calculatedStep];
    if (!nextAnchorTurn) return;

    const jobId = `job_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const cancelKey = `${space}:${threadId}`;

    const prevCtrl = this.activeAbortControllers.get(cancelKey);
    if (prevCtrl) {
      try {
        prevCtrl.abort();
      } catch {}
    }
    const abortCtrl = new AbortController();
    this.activeAbortControllers.set(cancelKey, abortCtrl);

    const evictingMessages = evictingTurns.flatMap((t) => t.messages);
    const expectedEpochVersion = state.epoch_version;
    const expectedAnchorMsgId = state.active_anchor_msg_id;
    const nextAnchorMsgId = nextAnchorTurn.firstMessageId;
    const evictEndMsgId = evictingTurns[evictingTurns.length - 1].lastMessageId;

    this.inFlightTasks.add(taskKey);

    Promise.resolve()
      .then(async () => {
        if (typeof imEpochRepository.tryAcquireCompactionLock === 'function') {
          const locked = await imEpochRepository.tryAcquireCompactionLock(space, threadId, jobId);
          if (!locked) return;
        }

        if (abortCtrl.signal.aborted) {
          if (typeof imEpochRepository.releaseCompactionLock === 'function') {
            await imEpochRepository.releaseCompactionLock(space, threadId, jobId).catch(() => {});
          }
          return;
        }

        const result = await llmCompactor(evictingMessages, state.active_slot_json, state.active_summary_json);
        if (!result || abortCtrl.signal.aborted) {
          if (typeof imEpochRepository.releaseCompactionLock === 'function') {
            await imEpochRepository.releaseCompactionLock(space, threadId, jobId).catch(() => {});
          }
          return;
        }

        const stagedCoreFacts =
          result.coreFactsJson !== undefined
            ? result.coreFactsJson
            : Array.isArray(latestCoreFacts)
              ? JSON.stringify(latestCoreFacts)
              : state.active_core_facts_json;
        const stagedCatalog =
          result.catalogText !== undefined
            ? result.catalogText
            : typeof latestCatalogText === 'string'
              ? latestCatalogText
              : state.active_catalog_text ?? null;

        if (typeof imEpochRepository.saveStagedCompactionResult === 'function') {
          await imEpochRepository.saveStagedCompactionResult({
            space,
            threadId,
            jobId,
            targetAnchorId: nextAnchorMsgId,
            nextAnchorMsgId,
            evictEndMsgId,
            slotJson: result.slotJson || state.active_slot_json,
            summaryJson: result.summaryJson || state.active_summary_json,
            coreFactsJson: stagedCoreFacts,
            catalogText: stagedCatalog,
          });
        }

        if (typeof imEpochRepository.saveStagedPreCompaction === 'function') {
          await imEpochRepository.saveStagedPreCompaction({
            space,
            threadId,
            expectedEpochVersion,
            expectedAnchorMsgId,
            nextAnchorMsgId,
            evictEndMsgId,
            slotJson: result.slotJson || state.active_slot_json,
            summaryJson: result.summaryJson || state.active_summary_json,
            coreFactsJson: stagedCoreFacts,
            catalogText: stagedCatalog,
          });
        }
      })
      .catch((err) => {
        console.warn('[EpochLockstep] Prefetch compaction failed:', err);
        if (typeof imEpochRepository.releaseCompactionLock === 'function') {
          imEpochRepository.releaseCompactionLock(space, threadId, jobId).catch(() => {});
        }
      })
      .finally(() => {
        this.inFlightTasks.delete(taskKey);
        if (this.activeAbortControllers.get(cancelKey) === abortCtrl) {
          this.activeAbortControllers.delete(cancelKey);
        }
      });
  }

  /**
   * 本地启发式零丢失降级抽取器：断网或极端超时时毫秒级生成保底摘要
   */
  public generateLocalFallbackSummary(prevSummaryJson: string, evictingMessages: ImMessage[]): string {
    const keyPhrases = evictingMessages
      .filter((m) => m.content && m.content.trim().length > 0)
      .slice(-4)
      .map((m) => `${m.role === 'user' ? '用户' : '伴侣'}: ${m.content.slice(0, 30)}`)
      .join('；');

    let baseNarrative = '';
    try {
      const parsed = JSON.parse(prevSummaryJson);
      baseNarrative = parsed.narrative_summary || '';
    } catch {
      baseNarrative = prevSummaryJson || '';
    }

    return JSON.stringify({
      narrative_summary: `${baseNarrative ? `${baseNarrative}。` : ''}前情承接: [${keyPhrases}]`.slice(-400),
      emotional_aftertaste: '温和陪伴',
      unresolved_tension: '',
    });
  }

  private findTurnIndex(turns: LogicalTurn[], anchorMsgId: string | null): number {
    if (!anchorMsgId) return -1;
    return turns.findIndex((t) => t.messages.some((m) => m.id === anchorMsgId));
  }
}

export const epochLockstepCoordinator = new EpochLockstepCoordinatorService();
