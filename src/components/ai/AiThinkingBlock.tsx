import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';

import { colors, rhythm, spacing, typography } from '../../design/tokens';
import type { AgentStep } from '../../agent-core/kernel/types';
import { getCachedAiStreamingPacingMode } from '../../services/aiChatPreferences';
import { splitStreamingParagraphs } from '../../utils/streamingParagraphSplitter';
import { AgentIcon, AgentStateIndicator } from '../agent/AgentIcons';
import {
  formatDeepSeekInlineStepTitle,
  resolveStepIconName,
} from '../agent/agentStepPresentation';
import { AiStreamingHeightAbsorberB } from './AiStreamingHeightAbsorberB';
import { SourceFaviconCluster } from './SourceFaviconCluster';
import { aiLightColors } from './aiLightTheme';
import type { AiMessageStatus } from '../../ai/types';

interface AiThinkingBlockProps {
  messageId?: string;
  reasoningText?: string | null;
  status: AiMessageStatus;
  thinkingActive?: boolean;
  readFrozen?: boolean;
  createdAt: string;
  completedAt?: string | null;
  thinkingEndedAt?: string | null;
  defaultExpanded?: boolean;
  searchSteps?: AgentStep[];
  surfaceColor?: string;
  onInspectSearchStep?: (step: AgentStep) => void;
  onExpandedChange?: (expanded: boolean) => void;
  onHeaderAnchorShift?: (offsetDelta: number) => void;
}

interface InterleavedThinkingItem {
  id: string;
  kind: 'thinking';
  text: string;
  isStreaming?: boolean;
}

interface InterleavedToolItem {
  id: string;
  kind: 'tool';
  step: AgentStep;
}

type InterleavedTimelineItem = InterleavedThinkingItem | InterleavedToolItem;

const THINKING_LINE_HEIGHT = 22;
const THINKING_CLEAR_LINES = 5;
const THINKING_CLEAR_HEIGHT = THINKING_LINE_HEIGHT * THINKING_CLEAR_LINES;
const THINKING_FADE_HEIGHT = 22;
const THINKING_MASKED_MAX_HEIGHT = THINKING_CLEAR_HEIGHT + THINKING_FADE_HEIGHT * 2;
const PREVIEW_WINDOW_STEP_CHARS = 300;
const FADE_TOP_LOCATIONS = [0, 0.22, 0.52, 0.8, 1] as const;
const FADE_BOTTOM_LOCATIONS = [0, 0.2, 0.48, 0.78, 1] as const;

function parseColorRgb(colorStr: string): [number, number, number] {
  const raw = (colorStr || '').trim();
  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(raw);
  if (hexMatch) {
    const hex = hexMatch[1];
    if (hex.length === 3) {
      return [
        parseInt(hex[0] + hex[0], 16),
        parseInt(hex[1] + hex[1], 16),
        parseInt(hex[2] + hex[2], 16),
      ];
    }
    return [
      parseInt(hex.slice(0, 2), 16),
      parseInt(hex.slice(2, 4), 16),
      parseInt(hex.slice(4, 6), 16),
    ];
  }
  const rgbMatch = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i.exec(raw);
  if (rgbMatch) {
    return [
      Math.min(255, Number(rgbMatch[1])),
      Math.min(255, Number(rgbMatch[2])),
      Math.min(255, Number(rgbMatch[3])),
    ];
  }
  return [255, 255, 255];
}

export function buildSameHueFadeColors(
  surfaceHex: string,
  edge: 'top' | 'bottom',
): [string, string, string, string, string] {
  const [r, g, b] = parseColorRgb(surfaceHex);
  const rgba = (alpha: number) => `rgba(${r}, ${g}, ${b}, ${alpha})`;
  if (edge === 'top') {
    return [rgba(1), rgba(0.78), rgba(0.42), rgba(0.12), rgba(0)];
  }
  return [rgba(0), rgba(0.12), rgba(0.42), rgba(0.78), rgba(1)];
}

export function sliceStableTail(text: string, chunkSize = 300): string {
  if (!text || text.length <= chunkSize * 2) return text ?? '';
  let start = Math.floor((text.length - chunkSize) / chunkSize) * chunkSize;
  if (start > 0 && start < text.length) {
    const code = text.charCodeAt(start);
    if (code >= 0xdc00 && code <= 0xdfff) {
      start += 1;
    }
  }
  return text.slice(start);
}

export function elapsedSeconds(createdAt: string, completedAt: string | null | undefined, now: number): number {
  const startedAt = Date.parse(createdAt);
  if (!Number.isFinite(startedAt)) {
    return 0;
  }
  const endedAt = completedAt ? Date.parse(completedAt) : now;
  if (!Number.isFinite(endedAt)) {
    return 0;
  }
  return Math.max(0, (endedAt - startedAt) / 1000);
}

export function buildInterleavedTimeline(
  steps: AgentStep[] | undefined,
  reasoningText: string | null | undefined,
  isThinkingActive: boolean,
): InterleavedTimelineItem[] {
  const items: InterleavedTimelineItem[] = [];
  const safeSteps = Array.isArray(steps) ? steps : [];
  const rawReasoning = (reasoningText || '').trim();
  let cursor = 0;
  let hasThinkingSteps = false;

  const advanceCursor = (segment: string, rawLength?: number) => {
    while (cursor < rawReasoning.length && /\s/.test(rawReasoning[cursor])) {
      cursor += 1;
    }
    const truncatedSuffix = '…[已截断]';
    const matchNeedle = segment.endsWith(truncatedSuffix)
      ? segment.slice(0, -truncatedSuffix.length)
      : segment;
    const effectiveAdvanceLen = Math.max(matchNeedle.length, rawLength ?? 0);

    if (cursor < rawReasoning.length && matchNeedle && rawReasoning.startsWith(matchNeedle, cursor)) {
      cursor = Math.min(rawReasoning.length, cursor + effectiveAdvanceLen);
    } else if (cursor < rawReasoning.length && matchNeedle) {
      const idx = rawReasoning.indexOf(matchNeedle, cursor);
      if (idx !== -1) {
        cursor = Math.min(rawReasoning.length, idx + effectiveAdvanceLen);
      } else {
        cursor = Math.min(rawReasoning.length, cursor + effectiveAdvanceLen);
      }
    } else {
      cursor = Math.min(rawReasoning.length, cursor + effectiveAdvanceLen);
    }
    while (cursor < rawReasoning.length && /\s/.test(rawReasoning[cursor])) {
      cursor += 1;
    }
  };

  for (const step of safeSteps) {
    if (step.kind === 'thinking') {
      const text = (step.detail || step.resultSummary || step.title || '').trim();
      if (text) {
        items.push({
          id: step.id,
          kind: 'thinking',
          text,
          isStreaming: false,
        });
        hasThinkingSteps = true;
        advanceCursor(text, step.rawDetailLength);
      }
    } else {
      items.push({
        id: step.id,
        kind: 'tool',
        step,
      });
    }
  }

  const hasRunningTool = safeSteps.some(
    (s) => s.kind !== 'thinking' && (s.status === 'running' || s.status === 'waiting_approval'),
  );
  const canShowThinkingCursor = isThinkingActive && !hasRunningTool;

  if (rawReasoning) {
    if (!hasThinkingSteps) {
      if (items.length === 0) {
        items.push({
          id: 'thinking_sole',
          kind: 'thinking',
          text: rawReasoning,
          isStreaming: canShowThinkingCursor,
        });
      } else {
        // 工具步骤已接管，前序引导思考段关闭尾部光标
        items.unshift({
          id: 'thinking_lead',
          kind: 'thinking',
          text: rawReasoning,
          isStreaming: false,
        });
      }
    } else if (cursor < rawReasoning.length) {
      const trailingText = rawReasoning.slice(cursor).trim();
      if (trailingText) {
        items.push({
          id: 'thinking_trailing',
          kind: 'thinking',
          text: trailingText,
          isStreaming: canShowThinkingCursor,
        });
      }
    }
  }

  return items;
}

function isStepFailure(step: AgentStep): boolean {
  return step.status === 'failed' || step.status === 'denied' || step.status === 'aborted';
}

function areStringArraysEqual(prev: string[], next: string[]): boolean {
  if (prev === next) return true;
  if (prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i += 1) {
    if (prev[i] !== next[i]) return false;
  }
  return true;
}

const FrozenThinkingParagraphs = memo(
  function FrozenThinkingParagraphs({
    blocks,
  }: {
    blocks: string[];
  }) {
    return (
      <>
        {blocks.map((block, index) => (
          <Text key={`tp-${index}`} style={[styles.thinkingText, styles.thinkingParagraphGap]}>
            {block}
          </Text>
        ))}
      </>
    );
  },
  (prev, next) => areStringArraysEqual(prev.blocks, next.blocks),
);

export function AiThinkingBlock({
  messageId,
  reasoningText,
  status,
  thinkingActive,
  readFrozen = false,
  createdAt,
  completedAt,
  thinkingEndedAt: phaseEndedAt,
  defaultExpanded = false,
  searchSteps,
  surfaceColor = aiLightColors.canvas,
  onInspectSearchStep,
  onExpandedChange,
  onHeaderAnchorShift,
}: AiThinkingBlockProps) {
  const identityKey = messageId ?? createdAt;
  const [expanded, setExpanded] = useState(defaultExpanded);
  const requestedExpandedRef = useRef(defaultExpanded);
  const [thinkingEndedAt, setThinkingEndedAt] = useState<string | null>(null);
  const [previewRawHeight, setPreviewRawHeight] = useState(THINKING_LINE_HEIGHT);
  const [isScrolledUpInPreview, setIsScrolledUpInPreview] = useState(false);
  const layoutGenerationRef = useRef<string | null>(createdAt);
  const wrapHeightRef = useRef<number>(0);
  const toggleAnchorRef = useRef<{ baseHeight: number; revision: number; measuredOnce: boolean } | null>(null);
  const toggleRevisionRef = useRef(0);
  const userManuallyExpandedRef = useRef(false);
  const wasThinkingRef = useRef(false);
  const lastTargetYRef = useRef(0);
  const terminalStatus = status === 'completed' || status === 'failed' || status === 'stopped';
  const isStreaming = status === 'generating' || status === 'queued';
  // 工具检索/计算/工件生成阶段仍属于连续思考过程：保持计时与自滚动活跃直至正文输出
  const thinking =
    !phaseEndedAt &&
    !terminalStatus &&
    (thinkingActive !== undefined ? thinkingActive : isStreaming);
  const isRunning = Boolean(isStreaming && thinking && !phaseEndedAt && !thinkingEndedAt && !completedAt);

  const [, setTick] = useState(0);
  useEffect(() => {
    if (!isRunning) return;
    const interval = setInterval(() => {
      setTick((t) => (t + 1) % 1_000_000);
    }, 1000);
    return () => clearInterval(interval);
  }, [isRunning]);

  // 非运行态严格用明确的结束时间或最后更新/创建时间冻结，杜绝历史/中断消息狂飙
  const frozenEnd = phaseEndedAt ?? thinkingEndedAt ?? completedAt ?? createdAt;
  const duration = isRunning
    ? elapsedSeconds(createdAt, undefined, Date.now())
    : elapsedSeconds(createdAt, frozenEnd, Date.parse(frozenEnd) || Date.now());
  const formattedSeconds = Math.max(1, Math.floor(duration));

  const hasReasoningText = Boolean(reasoningText?.trim());
  const hasSearchSteps = Boolean(searchSteps && searchSteps.length > 0);

  // 对标 DeepSeek 手机端：“已思考（用时 5 秒） v” 极简样式
  const headerLabel = thinking
    ? `正在思考中…（用时 ${formattedSeconds} 秒）`
    : hasReasoningText || hasSearchSteps
      ? `已思考（用时 ${formattedSeconds} 秒）`
      : '已思考';

  const waitingForReasoningText = thinking && expanded && !hasReasoningText && !hasSearchSteps;
  const waitingForReasoningPreviewText = thinking && !hasReasoningText && !hasSearchSteps;
  const bodyVisible = expanded && (hasReasoningText || thinking || hasSearchSteps);
  const previewVisible = thinking && !expanded;
  const bodyRenderable = bodyVisible || previewVisible;

  const topFadeColors = useMemo(
    () => buildSameHueFadeColors(surfaceColor, 'top'),
    [surfaceColor],
  );
  const bottomFadeColors = useMemo(
    () => buildSameHueFadeColors(surfaceColor, 'bottom'),
    [surfaceColor],
  );

  const timelineItems = useMemo(
    () => buildInterleavedTimeline(searchSteps, reasoningText, thinking),
    [searchSteps, reasoningText, thinking],
  );

  const previewItems = useMemo(() => {
    if (!previewVisible) return [];
    // 缩进态尾部窗口裁剪：只取最后 3 个活跃节点，防止长 CoT 节点爆炸
    const tailNodes = timelineItems.slice(-3);
    return tailNodes.map((item) => {
      if (item.kind === 'thinking') {
        const slicedText = sliceStableTail(item.text, PREVIEW_WINDOW_STEP_CHARS);
        return {
          ...item,
          text: slicedText,
        };
      }
      return item;
    });
  }, [previewVisible, timelineItems]);

  const isOverflowingFiveLines = previewRawHeight > THINKING_CLEAR_HEIGHT + 2;
  const dynamicPreviewHeight = isOverflowingFiveLines
    ? THINKING_MASKED_MAX_HEIGHT
    : Math.max(THINKING_LINE_HEIGHT, Math.min(THINKING_CLEAR_HEIGHT, previewRawHeight));

  const translateY = useSharedValue(0);
  const previewAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  const handlePreviewContentLayout = (event: { nativeEvent: { layout: { height: number } } }) => {
    const rawH = Math.round(event.nativeEvent.layout.height);
    if (!Number.isFinite(rawH) || rawH <= 0) return;

    setPreviewRawHeight((prev) => (Math.abs(rawH - prev) >= 1 ? rawH : prev));

    const overflowing = rawH > THINKING_CLEAR_HEIGHT + 2;
    const targetY = overflowing
      ? Math.min(0, -(rawH + THINKING_FADE_HEIGHT * 2 - THINKING_MASKED_MAX_HEIGHT))
      : 0;
    const nextScrolledUp = targetY < -1;
    setIsScrolledUpInPreview((prev) => (prev !== nextScrolledUp ? nextScrolledUp : prev));

    // 仅基于 JS 侧记录的 lastTargetYRef 触发 Reanimated，杜绝高频读写 sharedValue.value 引发动画饥饿卡死
    if (Math.abs(targetY - lastTargetYRef.current) >= 2) {
      if (!reduceMotionEnabled && targetY < lastTargetYRef.current) {
        translateY.value = withTiming(targetY, { duration: 110 });
      } else {
        cancelAnimation(translateY);
        translateY.value = targetY;
      }
      lastTargetYRef.current = targetY;
    }
  };

  // 列表单元格复用时重置 translateY、高度状态与锚点状态
  useLayoutEffect(() => {
    cancelAnimation(translateY);
    translateY.value = 0;
    lastTargetYRef.current = 0;
    toggleAnchorRef.current = null;
    wrapHeightRef.current = 0;
    userManuallyExpandedRef.current = false;
    setIsScrolledUpInPreview(false);
    setPreviewRawHeight(THINKING_LINE_HEIGHT);
  }, [identityKey]);

  useLayoutEffect(() => {
    layoutGenerationRef.current = identityKey;
    return () => { layoutGenerationRef.current = null; };
  }, [identityKey]);

  useLayoutEffect(() => {
    requestedExpandedRef.current = defaultExpanded;
    setExpanded(defaultExpanded);
  }, [defaultExpanded]);

  const [reduceMotionEnabled, setReduceMotionEnabled] = useState(false);

  useEffect(() => {
    setThinkingEndedAt(null);
  }, [identityKey]);

  useEffect(() => {
    let cancelled = false;
    AccessibilityInfo?.isReduceMotionEnabled?.()
      .then((enabled) => {
        if (!cancelled) {
          setReduceMotionEnabled(Boolean(enabled));
        }
      })
      .catch(() => {});
    const subscription = AccessibilityInfo?.addEventListener?.(
      'reduceMotionChanged',
      (enabled) => {
        if (!cancelled) {
          setReduceMotionEnabled(Boolean(enabled));
        }
      },
    );
    return () => {
      cancelled = true;
      subscription?.remove?.();
    };
  }, []);

  useLayoutEffect(() => {
    if (wasThinkingRef.current && !thinking) {
      setThinkingEndedAt(phaseEndedAt ?? completedAt ?? new Date().toISOString());
      if (expanded && !userManuallyExpandedRef.current) {
        changeExpanded(false, false);
      }
    }
    wasThinkingRef.current = thinking;
  }, [thinking, phaseEndedAt, completedAt]);

  useEffect(() => () => {
    toggleRevisionRef.current += 1;
    toggleAnchorRef.current = null;
  }, [createdAt]);

  useLayoutEffect(() => {
    if (thinking && toggleAnchorRef.current?.measuredOnce) {
      // 展开首轮排版已锚定后，流式期间新到的思考文本/工具步骤不再劫持用户的向下滚动锚点
      toggleAnchorRef.current = null;
    }
  }, [reasoningText, searchSteps, thinking]);

  function changeExpanded(nextExpanded: boolean, userInitiated = false) {
    requestedExpandedRef.current = nextExpanded;
    if (userInitiated) {
      userManuallyExpandedRef.current = nextExpanded;
    } else if (!nextExpanded) {
      userManuallyExpandedRef.current = false;
    }
    const revision = ++toggleRevisionRef.current;
    if (userInitiated && onHeaderAnchorShift && wrapHeightRef.current > 0) {
      toggleAnchorRef.current = { baseHeight: wrapHeightRef.current, revision, measuredOnce: false };
    } else {
      toggleAnchorRef.current = null;
    }
    setExpanded(nextExpanded);
    onExpandedChange?.(nextExpanded);
  }

  // 基于外层常驻容器本征高度差（ΔH）做确定性纯向下补偿：与列表滚动偏移物理正交，彻底消除异步 measureInWindow 回弹竞态
  const handleWrapLayout = (event: { nativeEvent: { layout: { height: number } } }) => {
    const nextHeight = Math.round(event.nativeEvent.layout.height);
    if (!Number.isFinite(nextHeight) || nextHeight <= 0) return;
    wrapHeightRef.current = nextHeight;

    const anchor = toggleAnchorRef.current;
    if (!anchor || anchor.revision !== toggleRevisionRef.current) return;

    const delta = nextHeight - anchor.baseHeight;
    if (Math.abs(delta) >= 1) {
      anchor.baseHeight = nextHeight;
      anchor.measuredOnce = true;
      onHeaderAnchorShift?.(delta);
    }
    if (!expanded) {
      toggleAnchorRef.current = null;
    }
  };

  const renderToolStepRow = useMemo(() => (step: AgentStep, compact: boolean) => {
    const failed = isStepFailure(step);
    const hasCitations = Boolean(step.citations && step.citations.length > 0);
    const iconSize = compact ? 13 : 14;
    const title = formatDeepSeekInlineStepTitle(step);

    return (
      <Pressable
        accessibilityLabel={title}
        accessibilityRole={onInspectSearchStep ? 'button' : undefined}
        disabled={!onInspectSearchStep}
        hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
        onPress={() => onInspectSearchStep?.(step)}
        style={({ pressed }) => [
          compact ? styles.previewToolRow : styles.toolRow,
          pressed && onInspectSearchStep && styles.pressed,
        ]}
      >
        {compact ? (
          <View style={styles.previewToolIconWrap}>
            {step.status === 'running' ? (
              <AgentStateIndicator size={iconSize} state="running" />
            ) : failed ? (
              <AgentIcon
                color={colors.semantic.danger}
                name="warning"
                size={iconSize}
                strokeWidth={1.3}
              />
            ) : (
              <AgentIcon
                color={colors.text.secondary}
                name={resolveStepIconName(step)}
                size={iconSize}
                strokeWidth={1.3}
              />
            )}
          </View>
        ) : null}
        <Text
          numberOfLines={1}
          style={[
            compact ? styles.previewToolTitleText : styles.toolTitleText,
            failed && styles.toolTitleTextError,
          ]}
        >
          {title}
        </Text>
        <SourceFaviconCluster
          onPress={() => onInspectSearchStep?.(step)}
          step={step}
        />
        {onInspectSearchStep && !hasCitations ? (
          <Ionicons
            color={failed ? colors.semantic.danger : aiLightColors.mutedSoft}
            name="chevron-forward"
            size={compact ? 12 : 13}
            style={styles.toolLinkIcon}
          />
        ) : null}
      </Pressable>
    );
  }, [onInspectSearchStep]);

  const isContinuousPacing = getCachedAiStreamingPacingMode() === 'continuous';

  const expandedTimelineNode = useMemo(() => {
    if (!expanded) return null;
    const freezeParagraphs = Boolean(thinking && !readFrozen);
    return (
      <View collapsable={false} style={styles.timelineContainer}>
        {timelineItems.map((item, idx) => {
          const isFirst = idx === 0;
          const isLast = idx === timelineItems.length - 1;
          const toolFailed = item.kind === 'tool' && isStepFailure(item.step);
          const thinkingBlocks =
            item.kind === 'thinking' && freezeParagraphs
              ? splitStreamingParagraphs(item.text)
              : null;
          const hasFrozenThinkingBlocks = Boolean(thinkingBlocks && thinkingBlocks.length > 1);
          const frozenThinkingBlocks = hasFrozenThinkingBlocks && thinkingBlocks
            ? thinkingBlocks.slice(0, -1)
            : [];
          const tailThinkingText = thinkingBlocks
            ? (thinkingBlocks[thinkingBlocks.length - 1] ?? '')
            : (item.kind === 'thinking' ? item.text : '');

          return (
            <View key={item.id} style={styles.timelineRow}>
              <View style={styles.timelineAxis}>
                {!isFirst && !isLast ? (
                  <View style={styles.axisLineFull} />
                ) : isFirst && !isLast ? (
                  <View style={styles.axisLineFirst} />
                ) : !isFirst && isLast ? (
                  <View style={styles.axisLineLast} />
                ) : null}
                <View
                  style={[
                    styles.nodeIndicatorWrap,
                    item.kind === 'tool' && { backgroundColor: surfaceColor },
                  ]}
                >
                  {item.kind === 'thinking' ? (
                    <View style={styles.thinkingDot} />
                  ) : item.step.status === 'running' ? (
                    <AgentStateIndicator size={14} state="running" />
                  ) : toolFailed ? (
                    <AgentIcon
                      color={colors.semantic.danger}
                      name="warning"
                      size={14}
                      strokeWidth={1.3}
                    />
                  ) : (
                    <AgentIcon
                      color={colors.text.secondary}
                      name={resolveStepIconName(item.step)}
                      size={14}
                      strokeWidth={1.3}
                    />
                  )}
                </View>
              </View>

              <View style={styles.timelineContent}>
                {item.kind === 'thinking' ? (
                  hasFrozenThinkingBlocks ? (
                    <View>
                      <FrozenThinkingParagraphs blocks={frozenThinkingBlocks} />
                      <Text style={styles.thinkingText}>
                        {tailThinkingText}
                        {item.isStreaming ? ' ▍' : ''}
                      </Text>
                    </View>
                  ) : (
                    <Text style={styles.thinkingText}>
                      {tailThinkingText}
                      {item.isStreaming ? ' ▍' : ''}
                    </Text>
                  )
                ) : (
                  renderToolStepRow(item.step, false)
                )}
              </View>
            </View>
          );
        })}
        {waitingForReasoningText ? (
          <View style={styles.timelineRow}>
            <View style={styles.timelineAxis}>
              <View style={styles.nodeIndicatorWrap}>
                <View style={styles.thinkingDot} />
              </View>
            </View>
            <View style={styles.timelineContent}>
              <Text style={styles.thinkingText}>正在等待思考内容…</Text>
            </View>
          </View>
        ) : null}
      </View>
    );
  }, [expanded, readFrozen, renderToolStepRow, surfaceColor, thinking, timelineItems, waitingForReasoningText]);

  const smoothPreviewGrowth = Boolean(isContinuousPacing && !reduceMotionEnabled && thinking && !readFrozen);
  const smoothExpandedGrowth = Boolean(isContinuousPacing && !reduceMotionEnabled && thinking && !readFrozen);

  return (
    <View collapsable={false} onLayout={handleWrapLayout} style={styles.wrap}>
      <Pressable
        accessibilityLabel={expanded ? '折叠思考过程' : '展开思考过程'}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        disabled={!hasReasoningText && !thinking && !hasSearchSteps}
        hitSlop={8}
        onPress={() => changeExpanded(!requestedExpandedRef.current, true)}
        style={({ pressed }) => [styles.header, pressed && styles.pressed]}
      >
        <Text style={styles.headerLabel}>{headerLabel}</Text>
        <Ionicons
          color={aiLightColors.mutedReadable}
          name={expanded ? 'chevron-up' : 'chevron-down'}
          size={16}
        />
      </Pressable>

      <View
        accessibilityElementsHidden={!bodyRenderable}
        importantForAccessibility={bodyRenderable ? 'auto' : 'no-hide-descendants'}
        pointerEvents={bodyRenderable ? 'auto' : 'none'}
        style={[
          styles.thinkingAnimatedBody,
          !bodyRenderable && styles.hiddenBody,
          previewVisible && !smoothPreviewGrowth && { height: dynamicPreviewHeight, overflow: 'hidden' as const },
          bodyRenderable && styles.bodySpacing,
        ]}
      >
        {expanded ? (
          <AiStreamingHeightAbsorberB
            key="thinking-expanded-absorber"
            enabled={smoothExpandedGrowth}
            isStreaming={Boolean(thinking && !readFrozen)}
          >
            {expandedTimelineNode}
          </AiStreamingHeightAbsorberB>
        ) : previewVisible ? (
          <AiStreamingHeightAbsorberB
            key="thinking-preview-absorber"
            enabled={smoothPreviewGrowth}
            isStreaming={smoothPreviewGrowth}
          >
            <View style={[styles.previewViewport, { height: dynamicPreviewHeight }]}>
              <View pointerEvents="none" style={styles.previewVerticalGuide} />
              <Animated.View
                style={[
                  styles.previewContentContainer,
                  isOverflowingFiveLines && { paddingVertical: THINKING_FADE_HEIGHT },
                  previewAnimatedStyle,
                ]}
              >
                <View collapsable={false} onLayout={handlePreviewContentLayout}>
                  {previewItems.length === 0 ? (
                    <Text style={styles.previewText}>
                      {waitingForReasoningPreviewText ? '正在等待思考内容…' : ''}
                    </Text>
                  ) : (
                    previewItems.map((item, idx) => {
                      const isLast = idx === previewItems.length - 1;
                      if (item.kind === 'thinking') {
                        return (
                          <Text
                            key={item.id}
                            onPress={() => changeExpanded(true, true)}
                            style={styles.previewText}
                          >
                            {item.text}
                            {isLast && item.isStreaming ? <Text style={styles.streamingCursor}> ▍</Text> : null}
                          </Text>
                        );
                      }
                      return (
                        <View key={item.id}>
                          {renderToolStepRow(item.step, true)}
                        </View>
                      );
                    })
                  )}
                </View>
              </Animated.View>
            </View>
          </AiStreamingHeightAbsorberB>
        ) : null}

        {previewVisible && isOverflowingFiveLines && isScrolledUpInPreview ? (
          <LinearGradient
            pointerEvents="none"
            colors={topFadeColors}
            locations={FADE_TOP_LOCATIONS as unknown as [number, number, ...number[]]}
            style={styles.previewFadeTop}
          />
        ) : null}
        {previewVisible && isOverflowingFiveLines ? (
          <LinearGradient
            pointerEvents="none"
            colors={bottomFadeColors}
            locations={FADE_BOTTOM_LOCATIONS as unknown as [number, number, ...number[]]}
            style={styles.previewFadeBottom}
          />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignSelf: 'stretch',
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: rhythm.microGap,
    minHeight: 32,
    paddingVertical: spacing[1],
  },
  headerLabel: {
    ...typography.textStyles.body,
    fontSize: 14,
    lineHeight: 22,
    color: aiLightColors.mutedReadable,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  thinkingAnimatedBody: {
    flexGrow: 0,
    flexShrink: 0,
    overflow: 'hidden',
  },
  hiddenBody: {
    height: 0,
  },
  bodySpacing: {
    marginBottom: spacing[2],
  },
  thinkingParagraphGap: {
    marginBottom: spacing[2],
  },
  timelineContainer: {
    paddingTop: spacing[1.5],
    paddingBottom: spacing[1],
  },
  timelineRow: {
    flexDirection: 'row',
    minHeight: 26,
    marginBottom: spacing[1.5],
  },
  timelineAxis: {
    width: 22,
    alignItems: 'center',
    position: 'relative',
  },
  axisLineFull: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 10,
    width: 1.5,
    backgroundColor: colors.border.default,
  },
  axisLineFirst: {
    position: 'absolute',
    top: 11,
    bottom: 0,
    left: 10,
    width: 1.5,
    backgroundColor: colors.border.default,
  },
  axisLineLast: {
    position: 'absolute',
    top: 0,
    height: 11,
    left: 10,
    width: 1.5,
    backgroundColor: colors.border.default,
  },
  nodeIndicatorWrap: {
    position: 'absolute',
    top: 3,
    width: 16,
    height: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  thinkingDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: aiLightColors.mutedReadable,
  },
  timelineContent: {
    flex: 1,
    paddingLeft: spacing[1],
    paddingRight: spacing[1.5],
    justifyContent: 'flex-start',
  },
  thinkingText: {
    ...typography.textStyles.body,
    fontSize: 14,
    lineHeight: THINKING_LINE_HEIGHT,
    color: aiLightColors.mutedReadable,
    includeFontPadding: false,
  },
  toolRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1.5],
    flexWrap: 'wrap',
    paddingVertical: 1,
  },
  toolTitleText: {
    ...typography.textStyles.body,
    fontSize: 14,
    lineHeight: 22,
    color: colors.text.primary,
    fontWeight: '500',
    flexShrink: 1,
  },
  toolTitleTextError: {
    color: colors.semantic.danger,
  },
  toolLinkIcon: {
    marginLeft: 1,
  },
  previewViewport: {
    overflow: 'hidden',
    position: 'relative',
    paddingLeft: 14,
  },
  previewContentContainer: {
    position: 'absolute',
    top: 0,
    left: 14,
    right: 0,
  },
  previewToolRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1.5],
    paddingVertical: 2,
    marginVertical: 1,
  },
  previewToolIconWrap: {
    width: 14,
    height: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewToolTitleText: {
    ...typography.textStyles.body,
    fontSize: 13,
    lineHeight: 20,
    color: colors.text.primary,
    fontWeight: '500',
    flexShrink: 1,
  },
  streamingCursor: {
    color: aiLightColors.primary,
    fontWeight: '600',
  },
  previewBodyContent: {
    flexShrink: 0,
    paddingLeft: 14,
  },
  previewVerticalGuide: {
    position: 'absolute',
    top: 2,
    bottom: 2,
    left: 2,
    borderLeftColor: colors.border.default,
    borderLeftWidth: 2,
  },
  previewText: {
    ...typography.textStyles.body,
    fontSize: 14,
    lineHeight: THINKING_LINE_HEIGHT,
    color: aiLightColors.mutedReadable,
    includeFontPadding: false,
    flexShrink: 0,
  },
  previewFadeTop: {
    position: 'absolute',
    left: 14, // 避开左侧 paddingLeft: 14 内的竖向引导线，防止渐变遮罩淡化竖线
    right: 0,
    top: 0,
    height: THINKING_FADE_HEIGHT,
    zIndex: 2,
  },
  previewFadeBottom: {
    position: 'absolute',
    left: 14, // 避开左侧 paddingLeft: 14 内的竖向引导线，防止渐变遮罩淡化竖线
    right: 0,
    bottom: 0,
    height: THINKING_FADE_HEIGHT,
    zIndex: 2,
  },
  pressed: {
    opacity: 0.72,
  },
});
