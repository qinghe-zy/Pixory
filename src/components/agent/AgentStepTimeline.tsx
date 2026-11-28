/**
 * Agent 状态机推演步骤树（AgentStepTimeline）
 *
 * 参考 DeepSeek Harness DisclosureRow / ToolRow / ChatGroupSeat 与 Claude Code 极简层级美学：
 * - Level 1 总览行：动态矢量状态指示器（运行中双圆旋转弧 / 待确认琥珀双环 / 完成对勾 / 异常告警）+
 *   150ms 防抖动聚合动作标题 + 隔离秒表计时 + 折叠箭头；
 * - Level 2 垂直轨道步骤树：每步显示语义矢量图标（联网/网页/检索/记忆/文档/脚本/插件）+ 动作与精简入参摘要 +
 *   耗时 + `tree-corner` 轻量结果行；点击任意步骤可展开查看结构化入参 / 输出 / 错误详情。
 * - 智能折叠策略：运行中、等待确认、失败或中止默认保持展开；完成后自动收敛为单行总览；
 *   一旦用户手动切换过展开/收起，严格尊重用户选择。
 */
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  LayoutAnimation,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  UIManager,
  View,
} from 'react-native';
import type { AgentRunSnapshot, AgentStep, AgentTodoItem } from '../../agent-core/kernel/types';
import {
  colors,
  metrics,
  radius,
  rhythm,
  spacing,
  typography,
} from '../../design/tokens';
import { resolveStatusTheme, type UnifiedStatusTone } from '../unified/statusTheme';
import {
  AgentIcon,
  AgentStateIndicator,
  type AgentIndicatorState,
} from './AgentIcons';
import {
  formatElapsedMs,
  formatHumanStepTitle,
  PROCESS_TITLE_MINIMUM_MS,
  resolveStepIconName,
  summarizeRunHeaderTitle,
} from './agentStepPresentation';

const isFabricRuntime = Boolean(
  (globalThis as { nativeFabricUIManager?: unknown }).nativeFabricUIManager,
);
if (
  Platform.OS === 'android' &&
  !isFabricRuntime &&
  typeof UIManager?.setLayoutAnimationEnabledExperimental === 'function'
) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

export interface AgentStepTimelineProps {
  snapshot: AgentRunSnapshot;
  defaultExpanded?: boolean;
  onRetryRun?: () => void;
  onInspectStep?: (step: AgentStep) => void;
}

function mapSnapshotToIndicator(
  status: AgentRunSnapshot['status'],
  hasFailedStep: boolean,
): AgentIndicatorState {
  switch (status) {
    case 'running':
      return 'running';
    case 'waiting_approval':
      return 'waiting';
    case 'aborted':
      return 'aborted';
    case 'failed':
      return 'failed';
    case 'completed':
      return hasFailedStep ? 'waiting' : 'completed';
    default:
      return 'pending';
  }
}

function mapSnapshotToTone(
  status: AgentRunSnapshot['status'],
  hasFailedStep: boolean,
): UnifiedStatusTone {
  switch (status) {
    case 'running':
      return 'running';
    case 'waiting_approval':
      return 'waiting';
    case 'failed':
      return 'error';
    case 'aborted':
      return 'neutral';
    case 'completed':
      return hasFailedStep ? 'waiting' : 'success';
    default:
      return 'neutral';
  }
}

function mapStepToIndicator(status: AgentStep['status']): AgentIndicatorState {
  switch (status) {
    case 'running':
      return 'running';
    case 'waiting_approval':
      return 'waiting';
    case 'completed':
      return 'completed';
    case 'failed':
    case 'denied':
      return 'failed';
    case 'aborted':
      return 'aborted';
    case 'pending':
    default:
      return 'pending';
  }
}

function resolveChildLine(step: AgentStep): { text: string; tone: 'normal' | 'error' | 'warning' } | null {
  if (step.errorMessage) return { text: step.errorMessage, tone: 'error' };
  if (step.resultSummary) return { text: step.resultSummary, tone: 'normal' };
  if (step.detail) return { text: step.detail, tone: 'normal' };
  if (step.status === 'running') return { text: '正在执行…', tone: 'normal' };
  if (step.status === 'waiting_approval') return { text: '等待用户确认后继续', tone: 'warning' };
  if (step.status === 'denied') return { text: '用户已拒绝本次操作', tone: 'error' };
  if (step.status === 'aborted') return { text: '任务已中止', tone: 'normal' };
  return null;
}

function resolveAbortReasonLabel(snapshot: AgentRunSnapshot): string {
  if (snapshot.errorMessage) return snapshot.errorMessage;
  if (snapshot.abortedReason === 'interrupted_restart') {
    return '上次任务因应用重启中断';
  }
  if (snapshot.cancelCause?.kind === 'user' || snapshot.abortedReason === 'user') {
    return '已由用户主动停止';
  }
  if (snapshot.cancelCause?.kind === 'hook') {
    return snapshot.cancelCause.reason || '被运行策略中止';
  }
  if (snapshot.status === 'aborted') {
    return '任务已停止';
  }
  return '执行未完成，请重试或调整提示后继续';
}

interface AgentLiveClockProps {
  createdAt: string;
  completedAt?: string;
  running: boolean;
  steps: AgentStep[];
}

const AgentLiveClock = memo(function AgentLiveClock({
  createdAt,
  completedAt,
  running,
  steps,
}: AgentLiveClockProps) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!running) return undefined;
    setNowMs(Date.now());
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, [running]);

  const startMs = Date.parse(createdAt);
  const endMs = completedAt ? Date.parse(completedAt) : NaN;

  let elapsedMs = 0;
  if (running && Number.isFinite(startMs)) {
    elapsedMs = Math.max(0, nowMs - startMs);
  } else if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
    elapsedMs = endMs - startMs;
  } else {
    for (const s of steps) {
      if (typeof s.durationMs === 'number' && s.durationMs > 0) {
        elapsedMs += s.durationMs;
      }
    }
  }

  if (elapsedMs <= 0 && !running) {
    return null;
  }

  return (
    <Text style={styles.clockText}>
      {formatElapsedMs(elapsedMs)}
    </Text>
  );
});

interface AgentStepRowProps {
  step: AgentStep;
  isLast: boolean;
  onInspectStep?: (step: AgentStep) => void;
}

const AgentStepRow = memo(function AgentStepRow({
  step,
  isLast,
  onInspectStep,
}: AgentStepRowProps) {
  const iconName = resolveStepIconName(step);
  const humanTitle = formatHumanStepTitle(step);
  const child = resolveChildLine(step);
  const inlineSummary =
    step.argsSummary ||
    ((step.kind === 'steering' || step.kind === 'note') && step.detail
      ? step.detail.trim().slice(0, 48)
      : undefined);

  const hasDetailContent = Boolean(
    step.argsSummary ||
      step.argsRaw ||
      step.resultSummary ||
      step.resultRaw ||
      step.detail ||
      step.errorMessage,
  );
  const canInspect = Boolean(hasDetailContent && onInspectStep);
  const isErrorStep = step.status === 'failed' || step.status === 'denied';
  const isWaitingStep = step.status === 'waiting_approval';
  const isRunningStep = step.status === 'running';

  const iconColor = isErrorStep
    ? colors.semantic.danger
    : isWaitingStep
      ? colors.semantic.warning
      : isRunningStep
        ? colors.primary.default
        : colors.text.secondary;

  return (
    <View style={styles.stepRowOuter}>
      {/* 左侧垂直状态机轨道 */}
      <View style={styles.railCol}>
        <View style={styles.railIconBox}>
          {isRunningStep ? (
            <AgentStateIndicator size={14} state="running" />
          ) : (
            <AgentIcon color={iconColor} name={iconName} size={14} strokeWidth={1.3} />
          )}
        </View>
        {!isLast ? <View style={styles.railConnector} /> : null}
      </View>

      {/* 右侧步骤主内容 */}
      <View style={styles.stepContentCol}>
        <Pressable
          accessibilityLabel={humanTitle}
          accessibilityRole={canInspect ? 'button' : 'none'}
          accessibilityState={canInspect ? { expanded: false } : undefined}
          disabled={!canInspect}
          hitSlop={spacing[2]}
          onPress={() => onInspectStep?.(step)}
          style={({ pressed }) => [
            styles.stepHeaderRow,
            canInspect && pressed && styles.pressed,
          ]}
        >
          <View style={styles.stepTitleWrap}>
            <Text
              numberOfLines={1}
              style={[
                styles.stepTitle,
                isErrorStep && styles.stepTitleError,
                isWaitingStep && styles.stepTitleWarning,
              ]}
            >
              {humanTitle}
            </Text>
            {inlineSummary ? (
              <>
                <View style={styles.dotSeparator} />
                <Text numberOfLines={1} style={styles.stepArgInline}>
                  {inlineSummary}
                </Text>
              </>
            ) : null}
          </View>

          <View style={styles.stepMetaRight}>
            {typeof step.durationMs === 'number' && step.durationMs > 0 ? (
              <Text style={styles.durationText}>{formatElapsedMs(step.durationMs)}</Text>
            ) : null}
            {!isRunningStep ? (
              <AgentStateIndicator size={12} state={mapStepToIndicator(step.status)} />
            ) : null}
            {canInspect ? (
              <AgentIcon
                color={colors.text.tertiary}
                name="chevron-right"
                size={12}
              />
            ) : null}
          </View>
        </Pressable>

        {/* 精简结果回显（完整详情通过底部弹层查看） */}
        {child ? (
          <View style={styles.childPreviewRow}>
            <AgentIcon color={colors.text.tertiary} name="tree-corner" size={11} />
            <Text
              numberOfLines={2}
              style={[
                styles.childPreviewText,
                child.tone === 'error' && styles.childTextError,
                child.tone === 'warning' && styles.childTextWarning,
              ]}
            >
              {child.text}
            </Text>
          </View>
        ) : null}

        {/* Phase E5: 嵌套子智能体步骤轨道 */}
        {step.subSteps && step.subSteps.length > 0 ? (
          <View style={styles.subStepsContainer}>
            <Text style={styles.subStepsTitle}>子智能体执行步骤 ({step.subSteps.length})</Text>
            {step.subSteps.map((subStep, subIdx) => {
              const subIcon = resolveStepIconName(subStep);
              return (
                <View key={subStep.id || `sub_${subIdx}`} style={styles.subStepRow}>
                  <AgentIcon color={colors.text.secondary} name={subIcon} size={11} />
                  <Text numberOfLines={1} style={styles.subStepText}>
                    {subStep.title}
                  </Text>
                </View>
              );
            })}
          </View>
        ) : null}
      </View>
    </View>
  );
});

const AgentTodoChecklist = memo(function AgentTodoChecklist({ todos }: { todos: AgentTodoItem[] }) {
  const [checklistOpen, setChecklistOpen] = useState(todos.length <= 3);
  const completedCount = todos.filter((t) => t.status === 'completed').length;
  const inProgress = todos.find((t) => t.status === 'in_progress');

  return (
    <View style={styles.todoBox}>
      <Pressable
        accessibilityLabel={`规划清单，共 ${todos.length} 项，已完成 ${completedCount} 项`}
        accessibilityRole="button"
        hitSlop={spacing[1.5]}
        onPress={() => setChecklistOpen((prev) => !prev)}
        style={styles.todoHeader}
      >
        <View style={styles.todoHeaderLeft}>
          <AgentIcon color={colors.primary.default} name="layers" size={13} />
          <Text style={styles.todoHeaderTitle}>
            规划进度 {completedCount}/{todos.length}
          </Text>
          {inProgress ? (
            <Text numberOfLines={1} style={styles.todoInProgressSnippet}>
              进行中: {inProgress.content}
            </Text>
          ) : null}
        </View>
        <AgentIcon
          color={colors.text.tertiary}
          name={checklistOpen ? 'chevron-up' : 'chevron-down'}
          size={12}
        />
      </Pressable>

      {checklistOpen ? (
        <View style={styles.todoList}>
          {todos.map((item) => (
            <View key={item.id} style={styles.todoItemRow}>
              <View style={styles.todoItemIcon}>
                {item.status === 'completed' ? (
                  <AgentIcon color={colors.semantic.taskSuccess} name="check-circle" size={12} />
                ) : item.status === 'in_progress' ? (
                  <AgentStateIndicator size={12} state="running" />
                ) : (
                  <View style={styles.todoDotPending} />
                )}
              </View>
              <Text
                style={[
                  styles.todoItemText,
                  item.status === 'completed' && styles.todoItemCompleted,
                  item.status === 'in_progress' && styles.todoItemInProgress,
                ]}
              >
                {item.content}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
});

function AgentStepTimelineComponent({
  snapshot,
  defaultExpanded,
  onRetryRun,
  onInspectStep,
}: AgentStepTimelineProps) {
  const visibleSteps = useMemo(
    () => snapshot.steps.filter((s) => s.kind !== 'thinking'),
    [snapshot.steps],
  );

  const isBusy = snapshot.status === 'running' || snapshot.status === 'waiting_approval';
  const hasFailedStep = useMemo(
    () => visibleSteps.some((s) => s.status === 'failed' || s.status === 'denied'),
    [visibleSteps],
  );
  const shouldKeepOpen =
    isBusy ||
    snapshot.status === 'failed' ||
    snapshot.status === 'aborted' ||
    hasFailedStep;

  const [expanded, setExpanded] = useState<boolean>(
    defaultExpanded ?? shouldKeepOpen,
  );
  const userToggledRef = useRef(false);
  const lastRunIdRef = useRef(snapshot.id);
  const wasBusyRef = useRef(isBusy);
  const reduceMotionRef = useRef(false);

  const rawHeaderTitle = useMemo(
    () => summarizeRunHeaderTitle(snapshot, visibleSteps),
    [snapshot, visibleSteps],
  );
  const [displayHeaderTitle, setDisplayHeaderTitle] = useState<string>(rawHeaderTitle);

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        reduceMotionRef.current = enabled;
      })
      .catch(() => undefined);
  }, []);

  // 150ms 防闪烁标题稳定器（参考 DeepSeek Harness PROCESS_TITLE_MINIMUM_MS）
  useEffect(() => {
    if (!isBusy || rawHeaderTitle === displayHeaderTitle) {
      setDisplayHeaderTitle(rawHeaderTitle);
      return undefined;
    }
    const timer = setTimeout(() => {
      setDisplayHeaderTitle(rawHeaderTitle);
    }, PROCESS_TITLE_MINIMUM_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [isBusy, rawHeaderTitle, displayHeaderTitle]);

  // 切换不同运行记录时重置手动覆盖状态
  useEffect(() => {
    if (lastRunIdRef.current !== snapshot.id) {
      lastRunIdRef.current = snapshot.id;
      userToggledRef.current = false;
      wasBusyRef.current = isBusy;
      setExpanded(defaultExpanded ?? shouldKeepOpen);
    }
  }, [snapshot.id, defaultExpanded, shouldKeepOpen, isBusy]);

  // 仅在未手动干预时按状态机生命周期自动展开/收敛
  useEffect(() => {
    if (userToggledRef.current || defaultExpanded !== undefined) {
      wasBusyRef.current = isBusy;
      return;
    }
    if (shouldKeepOpen) {
      setExpanded(true);
    } else if (wasBusyRef.current && !isBusy && snapshot.status === 'completed') {
      setExpanded(false);
    }
    wasBusyRef.current = isBusy;
  }, [isBusy, shouldKeepOpen, snapshot.status, defaultExpanded]);

  const animateToggle = useCallback(() => {
    if (!reduceMotionRef.current) {
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    }
  }, []);

  const handleToggleTimeline = useCallback(() => {
    userToggledRef.current = true;
    animateToggle();
    setExpanded((prev) => !prev);
  }, [animateToggle]);

  if (visibleSteps.length === 0) {
    return null;
  }

  const headerIndicator = mapSnapshotToIndicator(snapshot.status, hasFailedStep);
  const headerTone = mapSnapshotToTone(snapshot.status, hasFailedStep);
  const toneTheme = resolveStatusTheme(headerTone);
  const isErrorOrAborted =
    snapshot.status === 'failed' || snapshot.status === 'aborted';

  return (
    <View style={styles.container}>
      {/* Level 1: 极简可控折叠总览栏 */}
      <Pressable
        accessibilityLabel={`${displayHeaderTitle}，共 ${visibleSteps.length} 步`}
        accessibilityRole="button"
        accessibilityState={{ expanded, busy: isBusy }}
        hitSlop={spacing[1]}
        onPress={handleToggleTimeline}
        style={({ pressed }) => [styles.summaryRow, pressed && styles.pressed]}
      >
        <AgentStateIndicator size={15} state={headerIndicator} />
        <Text
          numberOfLines={1}
          style={[
            styles.summaryTitle,
            snapshot.status === 'failed' && { color: toneTheme.text },
          ]}
        >
          {displayHeaderTitle}
        </Text>

        <View style={styles.summaryRight}>
          {snapshot.status === 'waiting_approval' ? (
            <View style={[styles.phaseTag, { backgroundColor: toneTheme.tintBackground }]}>
              <Text style={[styles.phaseTagText, { color: toneTheme.text }]}>待确认</Text>
            </View>
          ) : isBusy ? (
            <Text style={styles.stepCountBadge}>{visibleSteps.length} 步</Text>
          ) : null}

          <AgentLiveClock
            completedAt={snapshot.completedAt}
            createdAt={snapshot.createdAt}
            running={snapshot.status === 'running'}
            steps={visibleSteps}
          />

          <AgentIcon
            color={colors.text.secondary}
            name={expanded ? 'chevron-up' : 'chevron-down'}
            size={14}
          />
        </View>
      </Pressable>

      {/* Level 2: 无边框自然流式步骤轨道 */}
      {expanded ? (
        <View style={styles.treeBody}>
          {/* 任务规划实时清单 */}
          {snapshot.todos && snapshot.todos.length > 0 ? (
            <AgentTodoChecklist todos={snapshot.todos} />
          ) : null}

          <View style={styles.stepsList}>
            {visibleSteps.map((step, index) => (
              <AgentStepRow
                key={step.id}
                isLast={index === visibleSteps.length - 1}
                onInspectStep={onInspectStep}
                step={step}
              />
            ))}
          </View>

          {isErrorOrAborted ? (
            <View style={styles.recoveryBar}>
              <Text numberOfLines={2} style={styles.recoveryText}>
                {resolveAbortReasonLabel(snapshot)}
              </Text>
              {onRetryRun ? (
                <Pressable
                  accessibilityLabel="重新执行"
                  accessibilityRole="button"
                  hitSlop={spacing[2]}
                  onPress={onRetryRun}
                  style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
                >
                  <AgentIcon color={colors.text.heading} name="refresh" size={13} />
                  <Text style={styles.retryBtnText}>重试</Text>
                </Pressable>
              ) : null}
            </View>
          ) : snapshot.usage.totalTokens > 0 || snapshot.taintLevel === 1 ? (
            <View style={styles.footerMetaRow}>
              <Text numberOfLines={1} style={styles.footerMetaText}>
                {[
                  `共 ${visibleSteps.length} 步`,
                  snapshot.usage.totalTokens > 0
                    ? `${snapshot.usage.totalTokens} tokens`
                    : null,
                  snapshot.usage.cachedTokens && snapshot.usage.cachedTokens > 0
                    ? `命中缓存 ${snapshot.usage.cachedTokens}${
                        snapshot.usage.promptTokens > 0
                          ? ` (${Math.min(100, Math.round((snapshot.usage.cachedTokens / snapshot.usage.promptTokens) * 100))}%)`
                          : ''
                      }`
                    : null,
                  snapshot.taintLevel === 1 ? '含外部网页上下文(只读受保护)' : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

export const AgentStepTimeline = memo(AgentStepTimelineComponent);

const styles = StyleSheet.create({
  container: {
    marginBottom: spacing[2],
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: metrics.chipHeight + 4,
    paddingVertical: spacing[1],
    gap: rhythm.inlineGap,
  },
  summaryTitle: {
    ...typography.textStyles.caption,
    color: colors.text.heading,
    fontWeight: '500',
    flex: 1,
  },
  summaryRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rhythm.inlineGap,
  },
  phaseTag: {
    paddingHorizontal: spacing[2],
    paddingVertical: 2, // 紧凑状态徽标内边距
    borderRadius: radius.pill,
  },
  phaseTagText: {
    fontSize: typography.size.micro,
    fontWeight: '600',
  },
  stepCountBadge: {
    fontFamily: typography.family.mono,
    fontSize: typography.size.micro,
    color: colors.text.secondary,
  },
  clockText: {
    fontFamily: typography.family.mono,
    fontSize: typography.size.micro,
    color: colors.text.secondary,
    fontVariant: ['tabular-nums'],
  },
  treeBody: {
    paddingTop: spacing[1],
    paddingBottom: spacing[1],
  },
  stepsList: {
    paddingLeft: spacing[1],
  },
  stepRowOuter: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  railCol: {
    width: 20, // 状态机左侧矢量图标轨道固定宽度
    alignItems: 'center',
  },
  railIconBox: {
    height: 22, // 对齐单行动作标题高度
    alignItems: 'center',
    justifyContent: 'center',
  },
  railConnector: {
    flex: 1,
    width: StyleSheet.hairlineWidth,
    backgroundColor: colors.border.default,
    marginVertical: 2, // 轨道上下呼吸间距
  },
  stepContentCol: {
    flex: 1,
    paddingLeft: spacing[2],
    paddingBottom: spacing[2],
    gap: rhythm.microGap,
  },
  stepHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 28, // 保证移动端 >= 44dp 有效点击盒
    gap: rhythm.inlineGap,
  },
  stepTitleWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0,
    gap: spacing[1.5],
  },
  stepTitle: {
    ...typography.textStyles.caption,
    color: colors.text.heading,
    fontWeight: '500',
    flexShrink: 0,
  },
  stepTitleError: {
    color: colors.semantic.danger,
  },
  stepTitleWarning: {
    color: colors.semantic.warning,
  },
  dotSeparator: {
    width: 2.5, // DeepSeek Harness 风格 2.5px 小圆点分隔符
    height: 2.5,
    borderRadius: radius.pill,
    backgroundColor: colors.text.tertiary,
  },
  stepArgInline: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    flex: 1,
  },
  stepMetaRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1.5],
  },
  durationText: {
    fontFamily: typography.family.mono,
    fontSize: typography.size.micro,
    color: colors.text.secondary,
    fontVariant: ['tabular-nums'],
  },
  childPreviewRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[1.5],
    paddingTop: 1, // 微调与树角线对齐
  },
  childPreviewText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    flex: 1,
  },
  childTextError: {
    color: colors.semantic.danger,
  },
  childTextWarning: {
    color: colors.semantic.warning,
  },
  recoveryBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing[1],
    paddingVertical: spacing[1.5],
    gap: rhythm.inlineGap,
  },
  recoveryText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    flex: 1,
  },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: metrics.minTouchSize,
    paddingHorizontal: spacing[3],
    borderRadius: radius.sm,
    backgroundColor: colors.background.soft,
    gap: spacing[1],
  },
  retryBtnText: {
    ...typography.textStyles.caption,
    fontWeight: '600',
    color: colors.text.heading,
  },
  footerMetaRow: {
    marginTop: spacing[1],
    paddingTop: spacing[1],
  },
  footerMetaText: {
    fontFamily: typography.family.mono,
    fontSize: typography.size.micro,
    color: colors.text.secondary,
  },
  pressed: {
    opacity: 0.72,
  },
  todoBox: {
    marginBottom: spacing[2],
    paddingLeft: spacing[2],
    borderLeftWidth: 2,
    borderLeftColor: colors.border.default,
  },
  todoHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  todoHeaderLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1.5],
    minWidth: 0,
  },
  todoHeaderTitle: {
    ...typography.textStyles.caption,
    fontWeight: '600',
    color: colors.text.heading,
  },
  todoInProgressSnippet: {
    ...typography.textStyles.caption,
    fontSize: typography.size.micro,
    color: colors.text.secondary,
    flex: 1,
  },
  todoList: {
    marginTop: spacing[1.5],
    paddingTop: spacing[1.5],
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border.divider,
    gap: spacing[1],
  },
  todoItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1.5],
  },
  todoItemIcon: {
    width: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  todoDotPending: {
    width: 5,
    height: 5,
    borderRadius: radius.pill,
    backgroundColor: colors.border.strong,
  },
  todoItemText: {
    ...typography.textStyles.caption,
    fontSize: typography.size.caption,
    color: colors.text.primary,
    flex: 1,
  },
  todoItemCompleted: {
    color: colors.text.tertiary,
    textDecorationLine: 'line-through',
  },
  todoItemInProgress: {
    color: colors.primary.default,
    fontWeight: '600',
  },
  subStepsContainer: {
    marginTop: spacing[1.5],
    paddingLeft: spacing[2],
    borderLeftWidth: 1.5,
    borderLeftColor: colors.border.default,
    gap: spacing[1],
  },
  subStepsTitle: {
    ...typography.textStyles.caption,
    fontSize: typography.size.micro,
    color: colors.text.tertiary,
    fontWeight: '500',
  },
  subStepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
  },
  subStepText: {
    ...typography.textStyles.caption,
    fontSize: typography.size.micro,
    color: colors.text.secondary,
    flex: 1,
  },
});
