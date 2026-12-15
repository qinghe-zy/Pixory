import { memo, useEffect, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { AiMessageStatus } from '../../ai/types';
import type { AiStreamingMessageIdentity } from '../../ai/aiStreamingMessageStore';
import { useStreamingMessageReasoningSnapshot, useStreamingMessageTextSnapshot } from '../../ai/aiStreamingMessageStore';
import type { AgentArtifactRef, AgentRunSnapshot, AgentStep } from '../../agent-core/kernel/types';
import { buildStreamingWatermarkKey } from '../../hooks/streamingWatermarkStore';
import { useSmoothStreamingText } from '../../hooks/useSmoothStreamingText';
import { useContinuousStreamPacingB } from '../../hooks/useContinuousStreamPacingB';
import { useThinkingSmoothText } from '../../hooks/useThinkingSmoothText';
import { getCachedAiStreamingPacingMode } from '../../services/aiChatPreferences';
import {
  buildAgentInlineRenderSegments,
  extractLinearVisibleMarkdownText,
  parseOrderedInlineSegments,
  sliceOrderedInlineSegmentsByVisibleChars,
  type OrderedInlineSegment,
} from '../../services/sandbox/inlineContentSegments';
import { exportDocumentToShare } from '../../im/utils/documentExport';
import { rhythm, spacing } from '../../design/tokens';
import { AgentDeliverableCard } from '../agent';
import { DocumentBubbleCard } from '../document/DocumentBubbleCard';
import { aiLightColors } from './aiLightTheme';
import { AiMessageContent, prewarmMarkdownContent } from './AiMessageContent';
import { AiSandboxArtifactViewfinder } from './AiSandboxArtifactViewfinder';
import { AiStreamingHeightAbsorberB } from './AiStreamingHeightAbsorberB';
import { AiThinkingBlock } from './AiThinkingBlock';
import { AiTypingIndicator } from './AiTypingIndicator';

interface AiStreamingMessageTextProps {
  identity: AiStreamingMessageIdentity;
  initialContent: string;
  agentRun?: AgentRunSnapshot | null;
  frozenVisibleChars?: number | null;
  isLatestMessage?: boolean;
  isSandboxModalOpen?: boolean;
  messageId?: string;
  readFrozen?: boolean;
  suppressTypingIndicator?: boolean;
  onHorizontalGestureActiveChange?: (gestureId: string, active: boolean) => void;
  onOpenDocument?: (target: { uri?: string; title?: string; content?: string | Uint8Array; mode?: 'clean' | 'diff' }) => void;
  onPreviewAgentArtifact?: (artifact: AgentArtifactRef) => void;
  onExportAgentArtifact?: (artifact: AgentArtifactRef) => void;
  onOpenSandbox?: (params: {
    code: string;
    language?: string;
    title?: string;
    initialTab?: 'preview' | 'code';
    messageId?: string;
  }) => void;
}

interface AiStreamingReasoningTextProps {
  thinkingEndedAt?: string | null;
  completedAt?: string | null;
  createdAt: string;
  defaultExpanded?: boolean;
  identity: AiStreamingMessageIdentity;
  initialReasoningText?: string | null;
  initialContent?: string;
  onExpandedChange?: (expanded: boolean) => void;
  onHeaderAnchorShift?: (offsetDelta: number) => void;
  readFrozen?: boolean;
  searchSteps?: AgentStep[];
  onInspectSearchStep?: (step: AgentStep) => void;
  status: AiMessageStatus;
  surfaceColor?: string;
  thinkingActive?: boolean;
}

function InlineStreamingCursor() {
  if (getCachedAiStreamingPacingMode() === 'typewriter') {
    return <Text style={styles.inlineStreamingCursor}>▍</Text>;
  }
  return null;
}

function AiStreamingMessageTextComponent({
  identity,
  initialContent,
  agentRun = null,
  frozenVisibleChars = null,
  isLatestMessage = true,
  isSandboxModalOpen,
  messageId,
  readFrozen = false,
  suppressTypingIndicator = false,
  onHorizontalGestureActiveChange,
  onOpenDocument,
  onPreviewAgentArtifact,
  onExportAgentArtifact,
  onOpenSandbox,
}: AiStreamingMessageTextProps) {
  const snapshot = useStreamingMessageTextSnapshot(identity);
  const liveContent = snapshot.hasSnapshot ? snapshot.content : initialContent;
  const rawContent = readFrozen ? initialContent : liveContent;
  const isStreaming =
    !readFrozen && (snapshot.hasSnapshot ? snapshot.status === 'generating' : false);
  const watermarkKey = buildStreamingWatermarkKey(identity, 'content');
  const resolvedMessageId = messageId ?? identity.messageId;

  // 1. 统一构建有序内嵌段（Agent contentParts 优先，否则直聊多沙箱 / [DOCUMENT] 解析）
  const { rawSegments, hasInlineCard } = useMemo(() => {
    const agentSegments = buildAgentInlineRenderSegments({
      agentRun,
      liveText: rawContent,
      messageId: resolvedMessageId,
      isMessageStreaming: isStreaming,
    });
    if (agentSegments) {
      return {
        rawSegments: agentSegments,
        hasInlineCard: agentSegments.some((s) => s.kind !== 'markdown'),
      };
    }
    const direct = parseOrderedInlineSegments(rawContent, isStreaming, resolvedMessageId);
    return {
      rawSegments: direct.segments,
      hasInlineCard: direct.hasInlineCard,
    };
  }, [agentRun, isStreaming, rawContent, resolvedMessageId]);

  // 2. 仅提取可见 markdown 正文喂给平滑器：折叠的 HTML/SVG 源码与文档正文 0 字节耗费打字机预算
  const linearVisibleMarkdown = useMemo(
    () => (hasInlineCard ? extractLinearVisibleMarkdownText(rawSegments) : rawContent),
    [hasInlineCard, rawContent, rawSegments],
  );

  const isContinuous = getCachedAiStreamingPacingMode() === 'continuous';
  // Option A: 100% original typewriter hook, idle when in continuous mode
  const typewriterContent = useSmoothStreamingText(
    linearVisibleMarkdown,
    !isContinuous && isStreaming,
    watermarkKey,
  );
  // Option B: Dedicated continuous kinetic smoother, idle when in typewriter mode
  const continuousContent = useContinuousStreamPacingB(
    linearVisibleMarkdown,
    isContinuous && isStreaming,
    watermarkKey,
  );

  const smoothedLinearText = isContinuous ? continuousContent : typewriterContent;

  useEffect(() => {
    if (!isStreaming && rawContent && rawContent.length > 20) {
      prewarmMarkdownContent(rawContent);
    }
  }, [rawContent, isStreaming]);

  // 3. 计算唯一线性裁剪上限：冻结态优先使用 frozenVisibleChars，流式态使用平滑器当前字符数
  const effectiveVisibleChars =
    readFrozen && typeof frozenVisibleChars === 'number'
      ? frozenVisibleChars
      : isStreaming
        ? smoothedLinearText.length
        : null;

  const visibleSegments: OrderedInlineSegment[] = useMemo(() => {
    if (!hasInlineCard) return [];
    return sliceOrderedInlineSegmentsByVisibleChars(rawSegments, effectiveVisibleChars);
  }, [effectiveVisibleChars, hasInlineCard, rawSegments]);

  if (hasInlineCard) {
    if (visibleSegments.length === 0) {
      return suppressTypingIndicator ? null : <AiTypingIndicator />;
    }
    const lastMarkdownIdx = visibleSegments.reduce(
      (acc, seg, idx) => (seg.kind === 'markdown' ? idx : acc),
      -1,
    );
    return (
      <AiStreamingHeightAbsorberB enabled={isContinuous && !readFrozen} isStreaming={isStreaming}>
        <View style={styles.inlineSegmentsWrap}>
          {visibleSegments.map((seg, idx) => {
            if (seg.kind === 'markdown') {
              const isTailSegment = isStreaming && idx === lastMarkdownIdx;
              return (
                <AiMessageContent
                  content={seg.text}
                  disableInlineArtifactSplit
                  isLatestMessage={isLatestMessage}
                  isSandboxModalOpen={isSandboxModalOpen}
                  key={seg.id}
                  messageId={resolvedMessageId}
                  onHorizontalGestureActiveChange={onHorizontalGestureActiveChange}
                  onOpenSandbox={onOpenSandbox}
                  streaming={isTailSegment}
                  trailingInline={isTailSegment ? <InlineStreamingCursor /> : undefined}
                />
              );
            }
            if (seg.kind === 'sandbox') {
              // key 与 id 严格绑定创建即不可变的 part.id，杜绝落盘瞬间 WebView 重建闪白
              return (
                <AiSandboxArtifactViewfinder
                  code={seg.sandbox.code}
                  cspPolicy={seg.sandbox.cspPolicy}
                  defaultExpanded={isLatestMessage}
                  id={seg.sandbox.partId}
                  isSandboxModalOpen={isSandboxModalOpen}
                  key={seg.id}
                  language={seg.sandbox.language}
                  lineCount={seg.sandbox.lineCount}
                  messageId={resolvedMessageId}
                  onHorizontalGestureActiveChange={onHorizontalGestureActiveChange}
                  onOpenSandbox={onOpenSandbox}
                  streaming={seg.sandbox.streaming}
                  title={seg.sandbox.title}
                />
              );
            }
            if (seg.kind === 'document') {
              return (
                <View key={seg.id} style={styles.inlineCardGap}>
                  <DocumentBubbleCard
                    charCount={seg.document.charCount}
                    diffSummary={seg.document.isPatch ? '基于原件差量修订' : undefined}
                    hasRevisions={seg.document.isPatch}
                    onPress={
                      seg.document.status === 'ready'
                        ? () =>
                            onOpenDocument?.({
                              title: seg.document.title,
                              content: seg.document.content,
                              mode: seg.document.isPatch ? 'diff' : 'clean',
                            })
                        : undefined
                    }
                    onShare={
                      seg.document.status === 'ready'
                        ? () => {
                            void exportDocumentToShare({
                              title: seg.document.title,
                              content: seg.document.content,
                            });
                          }
                        : undefined
                    }
                    status={seg.document.status === 'streaming' ? 'streaming' : undefined}
                    title={seg.document.title}
                  />
                </View>
              );
            }
            return (
              <AgentDeliverableCard
                artifact={seg.deliverable.artifact}
                key={seg.id}
                onExport={onExportAgentArtifact}
                onPreview={onPreviewAgentArtifact}
              />
            );
          })}
        </View>
      </AiStreamingHeightAbsorberB>
    );
  }

  const content =
    readFrozen && typeof frozenVisibleChars === 'number'
      ? smoothedLinearText.slice(0, frozenVisibleChars)
      : smoothedLinearText;

  if (!content.trim()) {
    return suppressTypingIndicator ? null : <AiTypingIndicator />;
  }

  return (
    <AiStreamingHeightAbsorberB enabled={isContinuous && !readFrozen} isStreaming={isStreaming}>
      <AiMessageContent
        content={content}
        isLatestMessage
        isSandboxModalOpen={isSandboxModalOpen}
        messageId={resolvedMessageId}
        onHorizontalGestureActiveChange={onHorizontalGestureActiveChange}
        onOpenSandbox={onOpenSandbox}
        streaming={isStreaming}
        trailingInline={isStreaming ? <InlineStreamingCursor /> : undefined}
      />
    </AiStreamingHeightAbsorberB>
  );
}

export const AiStreamingMessageText = memo(AiStreamingMessageTextComponent);

function AiStreamingReasoningTextComponent({
  thinkingEndedAt,
  completedAt,
  createdAt,
  defaultExpanded = false,
  identity,
  initialReasoningText = null,
  initialContent = '',
  onExpandedChange,
  onHeaderAnchorShift,
  readFrozen = false,
  searchSteps,
  onInspectSearchStep,
  status,
  surfaceColor,
  thinkingActive,
}: AiStreamingReasoningTextProps) {
  const snapshot = useStreamingMessageReasoningSnapshot(identity);
  const liveReasoningText = snapshot.hasSnapshot ? snapshot.reasoningText : initialReasoningText;
  const rawReasoningText = readFrozen ? initialReasoningText : liveReasoningText;
  const streamingStatus = readFrozen
    ? status
    : (snapshot.hasSnapshot ? snapshot.status : status);
  const hasAnswer = Boolean(
    readFrozen ? initialContent : (snapshot.hasSnapshot ? snapshot.content : initialContent),
  );
  const effectiveThinkingEndedAt = readFrozen
    ? thinkingEndedAt
    : (snapshot.thinkingEndedAt ?? thinkingEndedAt);
  const isReasoningStreaming =
    !readFrozen &&
    streamingStatus === 'generating' &&
    !hasAnswer &&
    !effectiveThinkingEndedAt &&
    (thinkingActive ?? true);
  const watermarkKey = buildStreamingWatermarkKey(identity, 'reasoning');
  const reasoningText = useThinkingSmoothText(
    rawReasoningText ?? '',
    isReasoningStreaming,
    watermarkKey,
  );
  return (
    <AiThinkingBlock
      messageId={identity.messageId}
      thinkingEndedAt={effectiveThinkingEndedAt}
      completedAt={completedAt}
      createdAt={createdAt}
      defaultExpanded={defaultExpanded}
      onExpandedChange={onExpandedChange}
      onHeaderAnchorShift={onHeaderAnchorShift}
      onInspectSearchStep={onInspectSearchStep}
      readFrozen={readFrozen}
      reasoningText={reasoningText}
      searchSteps={searchSteps}
      status={streamingStatus}
      surfaceColor={surfaceColor}
      thinkingActive={hasAnswer ? false : thinkingActive}
    />
  );
}

export const AiStreamingReasoningText = memo(AiStreamingReasoningTextComponent);

const styles = StyleSheet.create({
  inlineSegmentsWrap: {
    gap: rhythm.inlineGap,
    maxWidth: '100%',
    width: '100%',
  },
  inlineCardGap: {
    marginVertical: spacing[1],
  },
  inlineStreamingCursor: {
    color: aiLightColors.primaryActive,
    fontSize: 15,
    lineHeight: 24,
  },
});
