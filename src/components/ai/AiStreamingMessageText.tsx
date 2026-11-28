import { memo, useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { AiMessageStatus } from '../../ai/types';
import type { AiStreamingMessageIdentity } from '../../ai/aiStreamingMessageStore';
import { useStreamingMessageReasoningSnapshot, useStreamingMessageTextSnapshot } from '../../ai/aiStreamingMessageStore';
import { buildStreamingWatermarkKey } from '../../hooks/streamingWatermarkStore';
import { useSmoothStreamingText } from '../../hooks/useSmoothStreamingText';
import { useContinuousStreamPacingB } from '../../hooks/useContinuousStreamPacingB';
import { useThinkingSmoothText } from '../../hooks/useThinkingSmoothText';
import { getCachedAiStreamingPacingMode } from '../../services/aiChatPreferences';
import type { AgentStep } from '../../agent-core/kernel/types';
import { aiLightColors } from './aiLightTheme';
import { AiMessageContent, prewarmMarkdownContent } from './AiMessageContent';
import { AiStreamingHeightAbsorberB } from './AiStreamingHeightAbsorberB';
import { AiThinkingBlock } from './AiThinkingBlock';
import { AiTypingIndicator } from './AiTypingIndicator';

interface AiStreamingMessageTextProps {
  identity: AiStreamingMessageIdentity;
  initialContent: string;
  isSandboxModalOpen?: boolean;
  messageId?: string;
  readFrozen?: boolean;
  suppressTypingIndicator?: boolean;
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
  isSandboxModalOpen,
  messageId,
  readFrozen = false,
  suppressTypingIndicator = false,
  onOpenSandbox,
}: AiStreamingMessageTextProps) {
  const snapshot = useStreamingMessageTextSnapshot(identity);
  const liveContent = snapshot.hasSnapshot ? snapshot.content : initialContent;
  const rawContent = readFrozen ? initialContent : liveContent;
  const isStreaming =
    !readFrozen && (snapshot.hasSnapshot ? snapshot.status === 'generating' : false);
  const watermarkKey = buildStreamingWatermarkKey(identity, 'content');

  const isContinuous = getCachedAiStreamingPacingMode() === 'continuous';
  // Option A: 100% original typewriter hook, idle when in continuous mode
  const typewriterContent = useSmoothStreamingText(
    rawContent,
    !isContinuous && isStreaming,
    watermarkKey,
  );
  // Option B: Dedicated continuous kinetic smoother, idle when in typewriter mode
  const continuousContent = useContinuousStreamPacingB(
    rawContent,
    isContinuous && isStreaming,
    watermarkKey,
  );

  const content = isContinuous ? continuousContent : typewriterContent;

  useEffect(() => {
    if (!isStreaming && rawContent && rawContent.length > 20) {
      prewarmMarkdownContent(rawContent);
    }
  }, [rawContent, isStreaming]);

  if (!content.trim()) {
    return suppressTypingIndicator ? null : <AiTypingIndicator />;
  }

  return (
    <AiStreamingHeightAbsorberB enabled={isContinuous} isStreaming={isStreaming}>
      <AiMessageContent
        content={content}
        isLatestMessage
        isSandboxModalOpen={isSandboxModalOpen}
        messageId={messageId}
        onOpenSandbox={onOpenSandbox}
        streaming
        trailingInline={<InlineStreamingCursor />}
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
  inlineStreamingCursor: {
    color: aiLightColors.primaryActive,
    fontSize: 15,
    lineHeight: 24,
  },
});
