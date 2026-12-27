import { Image as ExpoImage } from 'expo-image';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';


import { setLatestAssistantBubbleContentWidth } from '../../ai/aiStreamingBubbleWidthRegistry';
import { ProportionalSecureImage } from '../ProportionalSecureImage';
import { SecureImage } from '../SecureImage';
import type { AiMessageWithCitations } from '../../ai/aiChatService';
import type { AiCitationRecord } from '../../ai/types';
import type { PixorySpace } from '../../database';
import { colors, metrics, radius, rhythm, spacing, typography } from '../../design/tokens';
import { AiCitationList } from './AiCitationList';
import { aiLightColors } from './aiLightTheme';
import { AiInlineFeedback } from './AiInlineFeedback';
import { AiMessageContent } from './AiMessageContent';
import { AiSandboxArtifactViewfinder } from './AiSandboxArtifactViewfinder';
import { AiStreamingMessageText, AiStreamingReasoningText } from './AiStreamingMessageText';
import { AiThinkingBlock } from './AiThinkingBlock';
import { readThinkingEndedAt, readThinkingStartedAt } from '../../ai/aiGenerationMetrics';
import { SystemAssistantProgress } from './SystemAssistantProgress';
import type { SystemTaskSnapshot } from '../../ai/systemAssistant/systemAssistantTypes';
import {
  AgentApprovalBottomSheet,
  AgentApprovalCard,
  AgentCitationBar,
  AgentDeliverableCard,
  AgentIcon,
  AgentQuestionCard,
  AgentStepTimeline,
  AgentSystemChangeCard,
  extractInlineThinkingSteps,
  isInlineThinkingStep,
  isLightSearchOnlyRun,
  useAgentRunSnapshot,
} from '../agent';
import type {
  AgentApprovalDecision,
  AgentApprovalRequest,
  AgentArtifactRef,
  AgentCitation,
  AgentQuestionAnswer,
  AgentRunSnapshot,
  AgentStep,
} from '../../agent-core/kernel/types';
import { getAgentRuntimeContainer } from '../../ai/agentChatBridge';
import { AiTypingIndicator } from './AiTypingIndicator';
import { AiVersionStepper } from './AiVersionStepper';
import {
  getCachedAiStreamingPacingMode,
  useChatAppearancePreferences,
  useChatTypographyPreferences,
} from '../../services/aiChatPreferences';
import {
  ContinueReplyIcon,
  CopyIcon,
  EditIcon,
  FavoriteStarIcon,
  RegenerateIcon,
  ReplyAssistIcon,
  VoiceSpeakIcon,
} from './AiMessageActionIcons';
import { formatAiFullMinute } from '../../utils/aiTimeFormatters';
import type { AiStreamingMessageIdentity } from '../../ai/aiStreamingMessageStore';
import type { AiMessageAttachmentRecord } from '../../database/repositories/aiThreadRepository';
import type { AiTailSegmentEdge } from '../../ai/aiStreamingTailRenderContract';

const AI_SYSTEM_AVATAR = require('../../../assets/ai_system_avatar.png');

const SINGLE_ATTACHMENT_IMAGE_BOUNDS = {
  fallbackHeight: 135,
  fallbackWidth: 180,
  maxAspectRatio: 2.2,
  maxHeight: 280,
  maxWidth: 220,
  minAspectRatio: 0.45,
  minHeight: 84,
  minWidth: 96,
} as const;

const MULTI_ATTACHMENT_IMAGE_BOUNDS = {
  fallbackHeight: 112,
  fallbackWidth: 132,
  maxAspectRatio: 2.2,
  maxHeight: 196,
  maxWidth: 144,
  minAspectRatio: 0.45,
  minHeight: 72,
  minWidth: 80,
} as const;

import { DocumentBubbleCard } from '../document/DocumentBubbleCard';
import { parseDocumentTag, parseDocumentPatchTag } from '../../im/engine/imTagParser';
import { stripMetaTags } from '../../im/engine/tagAwareStreamParser';
import { exportDocumentToShare } from '../../im/utils/documentExport';
import { fastSafeSlice } from '../../hooks/streamingWatermarkStore';
import {
  buildAgentInlineRenderSegments,
  parseOrderedInlineSegments,
  sliceOrderedInlineSegmentsByVisibleChars,
} from '../../services/sandbox/inlineContentSegments';

interface AiMessageBubbleProps {
  isSystemAssistant?: boolean;
  systemTask?: SystemTaskSnapshot | null;
  message: AiMessageWithCitations;
  isLatestMessage?: boolean;
  isDeepHistory?: boolean;
  replyActionMode?: 'continue' | 'reply';
  assistantAvatar?: {
    avatarEnabled: boolean;
    avatarUri: string | null;
  };
  assistantDisplayName?: string | null;
  assistantBubbleEdge?: AiTailSegmentEdge;
  showAvatar?: boolean;
  showUserAvatar?: boolean;
  userProfile?: {
    avatarEnabled: boolean;
    avatarUri: string | null;
    nickname: string | null;
  };
  space: PixorySpace;
  streaming?: boolean;
  streamingReadFrozen?: boolean;
  frozenVisibleChars?: number | null;
  isOptimisticPlaceholder?: boolean;
  streamingIdentity?: AiStreamingMessageIdentity | null;
  onHorizontalGestureActiveChange?: (gestureId: string, active: boolean) => void;
  generating?: boolean;
  thinkingExpected?: boolean;
  thinkingDefaultExpanded?: boolean;
  surfaceColor?: string;
  disableShadow?: boolean;
  displayName?: string;
  editingMessageId?: string | null;
  initialEditDraft?: string | null;
  favorited?: boolean;
  favoriteDisabledByGeneration?: boolean;
  favoritePending?: boolean;
  hideCitations?: boolean;
  hideFooterActions?: boolean;
  isSandboxModalOpen?: boolean;
  showActionButtons?: boolean;
  pendingActionMessageId?: string | null;
  onCopy: (message: AiMessageWithCitations) => void;
  onEditUser: (messageId: string, customDraft?: string) => void;
  onChangeEditDraft?: (content: string) => void;
  onSubmitEdit: (messageId: string, content: string) => void;
  onCancelEdit: () => void;
  onContinue: (messageId: string) => void;
  onContinueReply: (messageId: string) => void;
  onReplyToAssistant: (messageId: string) => void;
  onOpenSandbox?: (params: { code: string; language?: string; title?: string; messageId?: string }) => void;
  onRequestTweak?: (params: { code: string; language?: string; title?: string; messageId?: string }) => void;
  onRegenerate: (messageId: string) => void;
  onRegenerateOptions?: (messageId: string) => void;
  onSelectVersion: (messageId: string, versionIndex: number) => void;
  onToggleFavorite?: (message: AiMessageWithCitations) => void;
  onLongPress?: (message: AiMessageWithCitations, pageX: number, pageY: number) => void;
  onThinkingExpandedChange?: (messageId: string, expanded: boolean) => void;
  onAnchorShift?: (offsetDelta: number) => void;
  onOpenCitation: (citation: AiCitationRecord) => void;
  onAttachmentPress?: (attachment: AiMessageAttachmentRecord) => void;
  pinnedDocumentIds?: Set<string>;
  pinningDocumentId?: string | null;
  inKbDocumentIds?: Set<string>;
  injectedDocumentIds?: Set<string>;
  documentCharCounts?: Record<string, number>;
  onToggleKnowledgeBase?: (documentId: string, title: string) => void;
  onToggleContextInject?: (documentId: string, title: string) => void;
  onPinDocument?: (documentId: string, title: string) => void;
  onUnpinDocument?: (documentId: string, title: string) => void;
  onOpenDocumentActionSheet?: (documentId: string, title: string) => void;
  onOpenDocument?: (target: { uri?: string; title?: string; content?: string | Uint8Array; mode?: 'clean' | 'diff' }) => void;
  isPlayingVoice?: boolean;
  isLoadingVoice?: boolean;
  onToggleVoiceSpeak?: (message: AiMessageWithCitations) => void;
  onReplyAssist?: () => void;
  replyAssistDisabled?: boolean;
  agentRun?: AgentRunSnapshot | null;
  onResolveAgentApproval?: (approvalId: string, decision: AgentApprovalDecision) => void | Promise<void>;
  onRequestOpenApproval?: (request: AgentApprovalRequest) => void;
  onUndoAgentStep?: (undoToken: Record<string, unknown>) => Promise<{ ok: boolean; message?: string }>;
  onOpenAgentCitation?: (citation: AgentCitation) => void;
  onOpenAgentSources?: (citations: AgentCitation[], focusedCitation?: AgentCitation) => void;
  onInspectAgentStep?: (step: AgentStep, message?: AiMessageWithCitations) => void;
  onRetryAgentRun?: (message: AiMessageWithCitations) => void;
  onPreviewAgentArtifact?: (artifact: AgentArtifactRef, message: AiMessageWithCitations) => void;
  onExportAgentArtifact?: (artifact: AgentArtifactRef, message: AiMessageWithCitations) => void;
  onSubmitAgentQuestion?: (questionId: string, answers: AgentQuestionAnswer[]) => void | Promise<void>;
  onSkipAgentQuestion?: (questionId: string) => void | Promise<void>;
}

function InlineStreamingCursor() {
  if (getCachedAiStreamingPacingMode() === 'typewriter') {
    return <Text style={styles.inlineStreamingCursor}>▍</Text>;
  }
  return null;
}

type AiMessageFooterActionsProps = {
  message: AiMessageWithCitations;
  replyActionMode?: 'continue' | 'reply';
  favorited?: boolean;
  favoriteDisabledByGeneration?: boolean;
  favoritePending?: boolean;
  generating?: boolean;
  pendingActionMessageId?: string | null;
  showActionButtons?: boolean;
  onCopy: (message: AiMessageWithCitations) => void;
  onContinue: (messageId: string) => void;
  onContinueReply: (messageId: string) => void;
  onReplyToAssistant: (messageId: string) => void;
  onEditUser: (messageId: string, customDraft?: string) => void;
  onRegenerate: (messageId: string) => void;
  onRegenerateOptions?: (messageId: string) => void;
  onOpenCitation: (citation: AiCitationRecord) => void;
  onSelectVersion: (messageId: string, versionIndex: number) => void;
  onToggleFavorite?: (message: AiMessageWithCitations) => void;
  isPlayingVoice?: boolean;
  isLoadingVoice?: boolean;
  onToggleVoiceSpeak?: (message: AiMessageWithCitations) => void;
  onReplyAssist?: () => void;
  replyAssistDisabled?: boolean;
};

export function AiMessageFooterActions({
  favoriteDisabledByGeneration = false,
  favorited = false,
  favoritePending = false,
  generating = false,
  message,
  replyActionMode = 'continue',
  pendingActionMessageId = null,
  showActionButtons = true,
  onCopy,
  onContinue,
  onContinueReply,
  onReplyToAssistant,
  onEditUser,
  onRegenerate,
  onRegenerateOptions,
  onSelectVersion,
  onToggleFavorite,
  isPlayingVoice = false,
  isLoadingVoice = false,
  onToggleVoiceSpeak,
  onReplyAssist,
  replyAssistDisabled = false,
}: AiMessageFooterActionsProps) {
  const isUser = message.role === 'user';
  const actionPending = pendingActionMessageId === message.id;
  const assistantActionTargetsLatestVersion = message.versionIndex === message.versionTotal;
  const canCopy = Boolean((message.content || message.errorMessage || '').trim());
  const canEdit = isUser && !generating && !actionPending && message.versionIndex === message.versionTotal;
  const canContinueReply = !isUser && assistantActionTargetsLatestVersion && !generating && !actionPending && replyActionMode === 'continue' && Boolean(message.content.trim()) && message.status === 'completed';
  const canReplyToAssistant = !isUser && assistantActionTargetsLatestVersion && !generating && !actionPending && replyActionMode === 'reply' && Boolean(message.content.trim()) && message.status === 'completed';
  const canRegenerate = !isUser && !generating && !actionPending && (message.status === 'completed' || message.status === 'failed' || message.status === 'stopped');
  const canFavorite = !isUser && !favoriteDisabledByGeneration && !favoritePending && !actionPending && Boolean(onToggleFavorite);
  const canSpeak = !isUser && (!generating || isPlayingVoice || isLoadingVoice) && Boolean((message.content || '').trim()) && (message.status === 'completed' || message.status === 'stopped') && Boolean(onToggleVoiceSpeak);
  const canReplyAssist = !isUser && !generating && !actionPending && Boolean(message.content.trim()) && message.status === 'completed' && Boolean(onReplyAssist);
  const textReplyActionLabel = replyActionMode === 'reply' ? 'AI续写' : '续答';

  const starScale = useRef(new Animated.Value(1)).current;

  function handleFavoritePress() {
    Animated.sequence([
      Animated.timing(starScale, { toValue: 0.65, duration: 80, useNativeDriver: true }),
      Animated.spring(starScale, { toValue: 1.25, friction: 3, tension: 240, useNativeDriver: true }),
      Animated.spring(starScale, { toValue: 1.0, friction: 5, tension: 240, useNativeDriver: true }),
    ]).start();
    onToggleFavorite?.(message);
  }

  function selectVersion(offset: -1 | 1) {
    const nextVersionIndex = Math.min(message.versionTotal, Math.max(1, message.versionIndex + offset));
    if (nextVersionIndex !== message.versionIndex) {
      onSelectVersion(message.id, nextVersionIndex);
    }
  }

  if (isUser) {
    return (
      <View style={[styles.actionRow, styles.userActionRow]}>
        <View style={styles.leftActionGroup}>
          {message.versionTotal > 1 ? (
            <AiVersionStepper
              currentIndex={message.versionIndex}
              nextAccessibilityLabel="下一版消息"
              onNext={() => selectVersion(1)}
              onPrevious={() => selectVersion(-1)}
              previousAccessibilityLabel="上一版消息"
              total={message.versionTotal}
            />
          ) : null}
          {showActionButtons ? (
            <>
              <Pressable
                accessibilityLabel="复制消息"
                accessibilityRole="button"
                disabled={!canCopy}
                hitSlop={6}
                onPress={() => onCopy(message)}
                style={({ pressed }) => [styles.messageActionButton, !canCopy && styles.disabledAction, pressed && canCopy && styles.pressed]}
              >
                <CopyIcon color="#94A3B8" size={16} />
              </Pressable>
              <Pressable
                accessibilityLabel="重写消息"
                accessibilityRole="button"
                disabled={!canEdit}
                hitSlop={6}
                onPress={() => onEditUser(message.id)}
                style={({ pressed }) => [styles.messageActionButton, !canEdit && styles.disabledAction, pressed && canEdit && styles.pressed]}
              >
                <EditIcon color="#94A3B8" size={16} />
              </Pressable>
            </>
          ) : null}
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.actionRow, styles.assistantActionRow]}>
      <View style={styles.leftActionGroup}>
        {/* 1. 最左侧：多版本批次按钮（若有多版本） */}
        {message.versionTotal > 1 ? (
          <AiVersionStepper
            currentIndex={message.versionIndex}
            nextAccessibilityLabel="下一版消息"
            onNext={() => selectVersion(1)}
            onPrevious={() => selectVersion(-1)}
            previousAccessibilityLabel="上一版消息"
            total={message.versionTotal}
          />
        ) : null}

        {/* 2. 动作按钮组：若无 2/2，第一个复制按钮自动补位到最左侧 */}
        {showActionButtons ? (
          <>
            <Pressable
              accessibilityLabel="复制消息"
              accessibilityRole="button"
              disabled={!canCopy}
              hitSlop={6}
              onPress={() => onCopy(message)}
              style={({ pressed }) => [styles.messageActionButton, !canCopy && styles.disabledAction, pressed && canCopy && styles.pressed]}
            >
              <CopyIcon color="#94A3B8" size={16} />
            </Pressable>
            <Pressable
              accessibilityLabel={favorited ? '取消收藏 AI 消息' : '收藏 AI 消息'}
              accessibilityRole="button"
              accessibilityState={{ selected: favorited, disabled: !canFavorite }}
              disabled={!canFavorite}
              hitSlop={6}
              onPress={handleFavoritePress}
              style={({ pressed }) => [styles.messageActionButton, !canFavorite && styles.disabledAction, pressed && canFavorite && styles.pressed]}
            >
              <Animated.View style={{ transform: [{ scale: starScale }] }}>
                <FavoriteStarIcon favorited={favorited} size={16} />
              </Animated.View>
            </Pressable>
            {canContinueReply || canReplyToAssistant ? (
              <Pressable
                accessibilityLabel={textReplyActionLabel}
                accessibilityRole="button"
                disabled={!canContinueReply && !canReplyToAssistant}
                hitSlop={6}
                onPress={() => {
                  if (canReplyToAssistant) {
                    onReplyToAssistant(message.id);
                    return;
                  }
                  onContinueReply(message.id);
                }}
                style={({ pressed }) => [
                  styles.messageActionButton,
                  !canContinueReply && !canReplyToAssistant && styles.disabledAction,
                  pressed && (canContinueReply || canReplyToAssistant) && styles.pressed,
                ]}
              >
                <ContinueReplyIcon color="#94A3B8" size={16} />
              </Pressable>
            ) : null}
            {canSpeak ? (
              <Pressable
                accessibilityLabel={
                  isPlayingVoice
                    ? "停止朗读"
                    : isLoadingVoice
                      ? "正在准备朗读，点击取消"
                      : "朗读消息"
                }
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => onToggleVoiceSpeak?.(message)}
                style={({ pressed }) => [
                  styles.messageActionButton,
                  pressed && styles.pressed,
                ]}
              >
                <VoiceSpeakIcon isPlaying={isPlayingVoice} isLoading={isLoadingVoice} size={16} />
              </Pressable>
            ) : null}
            {canReplyAssist ? (
              <Pressable
                accessibilityLabel="AI 帮答"
                accessibilityRole="button"
                accessibilityState={{ disabled: replyAssistDisabled }}
                disabled={replyAssistDisabled}
                hitSlop={6}
                onPress={onReplyAssist}
                style={({ pressed }) => [
                  styles.messageActionButton,
                  replyAssistDisabled && styles.disabledAction,
                  pressed && !replyAssistDisabled && styles.pressed,
                ]}
              >
                <ReplyAssistIcon color="#94A3B8" size={16} />
              </Pressable>
            ) : null}
          </>
        ) : null}
      </View>

      {/* 3. 最右侧：重新生成按钮（靠右对齐，占据原 2/2 所在位置；长按打开换模型/风格重答） */}
      {showActionButtons && canRegenerate ? (
        <Pressable
          accessibilityHint="点按重新生成，长按可换模型或调风格重答"
          accessibilityLabel="重新生成回复"
          accessibilityRole="button"
          delayLongPress={320}
          disabled={!canRegenerate}
          hitSlop={6}
          onLongPress={onRegenerateOptions ? () => onRegenerateOptions(message.id) : undefined}
          onPress={() => onRegenerate(message.id)}
          style={({ pressed }) => [styles.messageActionButton, !canRegenerate && styles.disabledAction, pressed && canRegenerate && styles.pressed]}
        >
          <RegenerateIcon color="#94A3B8" size={16} />
        </Pressable>
      ) : null}
    </View>
  );
}

function isDarkColor(hex: string): boolean {
  const c = hex.replace('#', '');
  const r = parseInt(c.substring(0, 2), 16) || 0;
  const g = parseInt(c.substring(2, 4), 16) || 0;
  const b = parseInt(c.substring(4, 6), 16) || 0;
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance < 0.5;
}

function AiMessageBubbleComponent({
  assistantBubbleEdge,
  assistantAvatar,
  assistantDisplayName = null,
  isSystemAssistant = false,
  systemTask,
  generating = false,
  message,
  replyActionMode = 'continue',
  showAvatar = true,
  showUserAvatar = false,
  space,
  streaming = false,
  streamingReadFrozen = false,
  frozenVisibleChars = null,
  isOptimisticPlaceholder = false,
  streamingIdentity = null,
  onHorizontalGestureActiveChange,
  userProfile,
  disableShadow = false,
  displayName,
  editingMessageId = null,
  initialEditDraft = null,
  favorited = false,
  favoriteDisabledByGeneration = false,
  favoritePending = false,
  hideCitations = false,
  hideFooterActions = false,
  isSandboxModalOpen = false,
  isLatestMessage = false,
  isDeepHistory = false,
  showActionButtons = false,
  pendingActionMessageId = null,
  thinkingExpected = false,
  thinkingDefaultExpanded = false,
  surfaceColor = aiLightColors.canvas,
  onCopy,
  onCancelEdit,
  onChangeEditDraft,
  onEditUser,
  onContinue,
  onContinueReply,
  onReplyToAssistant,
  onOpenSandbox,
  onRequestTweak,
  onOpenCitation,
  onRegenerate,
  onRegenerateOptions,
  onSelectVersion,
  onToggleFavorite,
  onLongPress,
  onThinkingExpandedChange,
  onAnchorShift,
  onSubmitEdit,
  onAttachmentPress,
  pinnedDocumentIds,
  pinningDocumentId,
  inKbDocumentIds,
  injectedDocumentIds,
  documentCharCounts,
  onToggleKnowledgeBase,
  onToggleContextInject,
  onPinDocument,
  onUnpinDocument,
  onOpenDocumentActionSheet,
  onOpenDocument,
  isPlayingVoice,
  isLoadingVoice = false,
  onToggleVoiceSpeak,
  onReplyAssist,
  replyAssistDisabled = false,
  agentRun,
  onResolveAgentApproval,
  onRequestOpenApproval,
  onUndoAgentStep,
  onOpenAgentCitation,
  onOpenAgentSources,
  onInspectAgentStep,
  onRetryAgentRun,
  onPreviewAgentArtifact,
  onExportAgentArtifact,
  onSubmitAgentQuestion,
  onSkipAgentQuestion,
}: AiMessageBubbleProps) {
  const chatAppearance = useChatAppearancePreferences(space);
  const chatTypography = useChatTypographyPreferences(space);
  const isUser = message.role === 'user';
  const liveAgentRun = useAgentRunSnapshot(
    space,
    !isUser ? message.id : null,
    message.versionIndex ?? message.branchVersionIndex,
  );
  const effectiveAgentRun = agentRun !== undefined ? agentRun : liveAgentRun;
  const latestMessageRef = useRef(message);
  latestMessageRef.current = message;
  const handleInspectStep = useMemo(
    () =>
      onInspectAgentStep
        ? (step: AgentStep) => onInspectAgentStep(step, latestMessageRef.current)
        : undefined,
    [onInspectAgentStep],
  );
  const handlePreviewAgentArtifact = useMemo(
    () =>
      onPreviewAgentArtifact
        ? (artifact: AgentArtifactRef) => onPreviewAgentArtifact(artifact, latestMessageRef.current)
        : undefined,
    [onPreviewAgentArtifact],
  );
  const handleExportAgentArtifact = useMemo(
    () =>
      onExportAgentArtifact
        ? (artifact: AgentArtifactRef) => onExportAgentArtifact(artifact, latestMessageRef.current)
        : undefined,
    [onExportAgentArtifact],
  );
  const isLightSearchRun = useMemo(
    () => (!isUser ? isLightSearchOnlyRun(effectiveAgentRun) : false),
    [effectiveAgentRun, isUser],
  );
  const inlineThinkingSteps = useMemo(
    () => (!isUser ? extractInlineThinkingSteps(effectiveAgentRun) : []),
    [effectiveAgentRun, isUser],
  );
  const renderedAgentArtifacts = useMemo(() => {
    type RenderedArtifactSlot = {
      slotKey: string;
      viewfinderId: string;
      kind: AgentArtifactRef['kind'];
      title: string;
      code: string;
      language: 'html' | 'svg';
      lineCount?: number;
      cspPolicy?: string;
      streaming: boolean;
      rawArtifact?: AgentArtifactRef;
      isSandbox: boolean;
    };
    if (isUser) return [] as RenderedArtifactSlot[];

    const list = Array.isArray(effectiveAgentRun?.artifacts) ? effectiveAgentRun.artifacts : [];
    const isRunActivelyStreaming =
      effectiveAgentRun?.status === 'running' || effectiveAgentRun?.status === 'waiting_approval';
    const draft =
      isRunActivelyStreaming &&
      effectiveAgentRun?.streamingArtifactDraft &&
      (generating || message.status === 'generating')
        ? effectiveAgentRun.streamingArtifactDraft
        : null;

    const items: RenderedArtifactSlot[] = list.map((art, idx) => {
      const isSandbox = art.kind === 'sandbox_html' || art.kind === 'sandbox_svg';
      const code = typeof art.metadata?.code === 'string' ? art.metadata.code : '';
      return {
        slotKey: `art-slot-${idx}`,
        viewfinderId: `${message.id}-agent-slot-${idx}`,
        kind: art.kind,
        title: art.title,
        code,
        language: (art.kind === 'sandbox_svg' ? 'svg' : 'html') as 'html' | 'svg',
        lineCount: art.charCount ? Math.ceil(art.charCount / 40) : undefined,
        cspPolicy: typeof art.metadata?.cspPolicy === 'string' ? art.metadata.cspPolicy : undefined,
        streaming: false,
        rawArtifact: art,
        isSandbox,
      };
    });

    if (draft) {
      if (draft.toolName === 'artifact_patch') {
        // 增量修补已有工件：优先按 artifactId 精准匹配，保留原有标题与可运行源码，绝不将 diffText 当作 HTML 覆盖或新增双卡
        let patchTargetIdx = draft.artifactId
          ? items.findIndex((x) => x.isSandbox && x.rawArtifact?.id === draft.artifactId)
          : -1;
        if (patchTargetIdx < 0) {
          for (let i = items.length - 1; i >= 0; i -= 1) {
            if (items[i].isSandbox) {
              patchTargetIdx = i;
              break;
            }
          }
        }
        if (patchTargetIdx >= 0) {
          items[patchTargetIdx] = {
            ...items[patchTargetIdx],
            lineCount: Math.max(items[patchTargetIdx].lineCount ?? 0, draft.lineCount),
            streaming: true,
          };
        } else {
          const nextIdx = items.length;
          items.push({
            slotKey: `art-slot-${nextIdx}`,
            viewfinderId: `${message.id}-agent-slot-${nextIdx}`,
            kind: draft.kind,
            title: draft.title,
            code: '',
            language: draft.kind === 'sandbox_svg' ? 'svg' : 'html',
            lineCount: draft.lineCount,
            cspPolicy: undefined,
            streaming: true,
            rawArtifact: undefined,
            isSandbox: true,
          });
        }
      } else {
        // artifact_create 流式构建：若已有同名或同 ID 槽位则原地更新，否则追加新槽位
        let createTargetIdx = -1;
        for (let i = items.length - 1; i >= 0; i -= 1) {
          if (
            items[i].isSandbox &&
            ((draft.artifactId && items[i].rawArtifact?.id === draft.artifactId) ||
              items[i].title === draft.title)
          ) {
            createTargetIdx = i;
            break;
          }
        }
        if (createTargetIdx >= 0) {
          items[createTargetIdx] = {
            ...items[createTargetIdx],
            code: draft.code,
            language: draft.kind === 'sandbox_svg' ? 'svg' : 'html',
            lineCount: draft.lineCount,
            streaming: true,
          };
        } else {
          const nextIdx = items.length;
          items.push({
            slotKey: `art-slot-${nextIdx}`,
            viewfinderId: `${message.id}-agent-slot-${nextIdx}`,
            kind: draft.kind,
            title: draft.title,
            code: draft.code,
            language: draft.kind === 'sandbox_svg' ? 'svg' : 'html',
            lineCount: draft.lineCount,
            cspPolicy: undefined,
            streaming: true,
            rawArtifact: undefined,
            isSandbox: true,
          });
        }
      }
    }

    return items;
  }, [effectiveAgentRun?.artifacts, effectiveAgentRun?.status, effectiveAgentRun?.streamingArtifactDraft, generating, isUser, message.id, message.status]);
  const externalTimelineRun = useMemo(() => {
    if (!effectiveAgentRun) return null;
    const rawSteps = Array.isArray(effectiveAgentRun.steps) ? effectiveAgentRun.steps : [];
    const filteredSteps = rawSteps.filter((s) => !isInlineThinkingStep(s));
    return {
      ...effectiveAgentRun,
      steps: filteredSteps,
    };
  }, [effectiveAgentRun]);
  const hasLightSearchSteps = inlineThinkingSteps.length > 0;
  const [localApprovalVisible, setLocalApprovalVisible] = useState(false);
  const hasAgentFailed = Boolean(
    effectiveAgentRun &&
      (effectiveAgentRun.status === 'failed' ||
        effectiveAgentRun.steps?.some((s) => s.status === 'failed')),
  );
  const isFailed = message.status === 'failed';
  const content = message.content || (streaming ? '正在生成...' : isFailed ? message.errorMessage ?? '生成失败' : message.status === 'stopped' ? '已停止' : '');
  const showAssistantAvatar = !isUser && showAvatar && (isSystemAssistant || assistantAvatar?.avatarEnabled);
  const showUserAvatarHeader = isUser && showUserAvatar && userProfile?.avatarEnabled;
  const assistantHeaderVisible = !isUser && showAvatar && (isSystemAssistant || assistantAvatar?.avatarEnabled);
  const userHeaderVisible = isUser && showUserAvatar && userProfile?.avatarEnabled;
  const editing = editingMessageId === message.id;
  const actionPending = pendingActionMessageId === message.id;
  const canRegenerate = !isUser && !generating && !actionPending && (message.status === 'completed' || message.status === 'failed' || message.status === 'stopped');
  const messageTimestamp = message.completedAt ?? message.updatedAt ?? message.createdAt;
  const headerTime = formatAiFullMinute(messageTimestamp);
  const assistantName = assistantDisplayName?.trim() || 'AI';
  const userName = userProfile?.nickname?.trim() || '我';
  const assistantTerminal =
    message.status === 'completed' ||
    message.status === 'failed' ||
    message.status === 'stopped';
  const hasReasoningText = Boolean(message.reasoningText?.trim());
  const hasActiveToolStep = inlineThinkingSteps.some(
    (s) => s.status === 'running' || s.status === 'waiting_approval',
  );
  const hasStreamingArtifact = renderedAgentArtifacts.some((slot) => slot.streaming);
  const thinkingActive = Boolean(
    thinkingExpected && (message.status === 'generating' || message.status === 'queued'),
  );
  const waitingForFirstToken =
    generating && !message.content.trim() && !thinkingActive && !hasLightSearchSteps && !hasActiveToolStep && !hasStreamingArtifact;
  const shouldRenderThinking =
    !isUser &&
    !isSystemAssistant &&
    (hasLightSearchSteps ||
      thinkingActive ||
      (hasReasoningText &&
        (thinkingExpected ||
          (message.status !== 'generating' && message.status !== 'queued'))));
  const isContinuousPacing = getCachedAiStreamingPacingMode() === 'continuous';
  const isMessageGenerating = generating || message.status === 'generating';
  const footerActionsVisible =
    !isOptimisticPlaceholder &&
    !hideFooterActions &&
    (!isContinuousPacing || !isMessageGenerating) &&
    ((showActionButtons && !isUser && assistantTerminal) ||
      message.versionTotal > 1);
  const docTag = useMemo(() => (!isUser ? parseDocumentTag(message.content) : null), [isUser, message.content]);
  const patchTag = useMemo(() => (!isUser ? parseDocumentPatchTag(message.content) : null), [isUser, message.content]);

  // 流式未闭合文档嗅探：当正在生成且尚未闭合时，实时截取前文并呈现流式文档卡片
  const streamingDoc = useMemo(() => {
    if (isUser || !generating || docTag || patchTag) return null;
    const match = message.content.match(/\[(?:DOCUMENT|DOC):\s*([^\]\n]+?)\]([\s\S]*)$/i);
    if (!match) return null;
    const title = match[1].trim();
    const streamedBody = match[2];
    return {
      title,
      charCount: streamedBody.length,
      preText: message.content.slice(0, match.index).trim(),
    };
  }, [isUser, generating, docTag, patchTag, message.content]);

  const rawContent = message.content;
  let displayContent = rawContent;
  if (!isUser && (docTag || patchTag)) {
    displayContent = stripMetaTags(rawContent);
  } else if (!isUser && streamingDoc) {
    displayContent = streamingDoc.preText;
  } else if (isUser) {
    const attachmentMarkerIndex = rawContent.indexOf('\n\n[附件]');
    if (attachmentMarkerIndex !== -1) {
      displayContent = rawContent.slice(0, attachmentMarkerIndex);
    }
    if (displayContent === '请根据以下附件继续对话。') {
      displayContent = '';
    }
  }

  const effectiveAssistantContent = displayContent || (streamingDoc ? '' : content);

  // 有序三明治内嵌分段：优先使用 Agent 结构化 contentParts，其次解析直聊多沙箱或 [DOCUMENT] 三明治文本
  const orderedInlineSegments = useMemo(() => {
    if (isUser) return null;
    const agentSegs = buildAgentInlineRenderSegments({
      agentRun: effectiveAgentRun,
      liveText: effectiveAssistantContent,
      messageId: message.id,
      isMessageStreaming: Boolean(streaming && !streamingReadFrozen),
    });
    if (agentSegs && agentSegs.some((s) => s.kind !== 'markdown')) {
      return agentSegs;
    }
    const mayContainInlineCard = Boolean(
      docTag ||
        patchTag ||
        streamingDoc ||
        rawContent.includes('```') ||
        rawContent.includes('<html') ||
        rawContent.includes('<!doctype') ||
        rawContent.includes('<!DOCTYPE') ||
        rawContent.includes('<svg'),
    );
    if (mayContainInlineCard) {
      const directParsed = parseOrderedInlineSegments(
        rawContent,
        Boolean(streaming && !streamingReadFrozen),
        message.id,
      );
      if (directParsed.hasInlineCard) {
        return directParsed.segments;
      }
    }
    return null;
  }, [
    docTag,
    effectiveAgentRun,
    effectiveAssistantContent,
    isUser,
    message.id,
    patchTag,
    rawContent,
    streaming,
    streamingDoc,
    streamingReadFrozen,
  ]);
  const hasInlineOrderedLayout = Boolean(orderedInlineSegments && orderedInlineSegments.length > 0);
  const frozenAppliedOrderedSegments = useMemo(() => {
    if (!orderedInlineSegments) return null;
    if (streamingReadFrozen && typeof frozenVisibleChars === 'number') {
      return sliceOrderedInlineSegmentsByVisibleChars(orderedInlineSegments, frozenVisibleChars);
    }
    return orderedInlineSegments;
  }, [frozenVisibleChars, orderedInlineSegments, streamingReadFrozen]);

  const assistantHasBody =
    !isUser &&
    (editing ||
      hasInlineOrderedLayout ||
      Boolean(effectiveAssistantContent.trim()) ||
      waitingForFirstToken ||
      Boolean(message.errorMessage?.trim()) ||
      (!hideCitations && message.citations.length > 0));
  // User bubble is only rendered when there is visible text or the message is being edited.
  // Without this guard, sending an image with no text would show an empty bubble shell.
  const userHasBody = isUser && (editing || Boolean(displayContent));
  const shouldRenderBubble = userHasBody || assistantHasBody;
  const [editDraft, setEditDraft] = useState('');
  const [copyFeedbackVisible, setCopyFeedbackVisible] = useState(false);
  const copyFeedbackTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const handleOpenSandbox = useCallback(
    (params: { code: string; language?: string; title?: string; initialTab?: 'preview' | 'code' }) => {
      onOpenSandbox?.({ ...params, messageId: message.id });
    },
    [onOpenSandbox, message.id]
  );

  const handleRequestTweak = useCallback(
    (params: { code: string; language?: string; title?: string }) => {
      onRequestTweak?.({ ...params, messageId: message.id });
    },
    [onRequestTweak, message.id]
  );

  function renderAssistantContentWithCursor(content: string, streaming: boolean) {
    const resolvedContent =
      streamingReadFrozen && typeof frozenVisibleChars === 'number'
        ? fastSafeSlice(content, frozenVisibleChars)
        : content;
    if (!streaming || !resolvedContent.trim()) {
      return (
        <AiMessageContent
          content={resolvedContent}
          isDeepHistory={isDeepHistory}
          isLatestMessage={isLatestMessage}
          isSandboxModalOpen={isSandboxModalOpen}
          messageId={message.id}
          onAnchorShift={onAnchorShift}
          onHorizontalGestureActiveChange={onHorizontalGestureActiveChange}
          onOpenSandbox={onOpenSandbox ? handleOpenSandbox : undefined}
          onRequestTweak={onRequestTweak ? handleRequestTweak : undefined}
          surfaceColor={surfaceColor}
        />
      );
    }
    return (
      <AiMessageContent
        content={resolvedContent}
        isLatestMessage={isLatestMessage}
        isSandboxModalOpen={isSandboxModalOpen}
        messageId={message.id}
        onHorizontalGestureActiveChange={onHorizontalGestureActiveChange}
        onOpenSandbox={onOpenSandbox ? handleOpenSandbox : undefined}
        onRequestTweak={onRequestTweak ? handleRequestTweak : undefined}
        streaming={streaming}
        surfaceColor={surfaceColor}
        trailingInline={<InlineStreamingCursor />}
      />
    );
  }

  useEffect(() => {
    if (editing) {
      setEditDraft(initialEditDraft ?? displayContent);
    }
  }, [editing, displayContent, initialEditDraft]);

  useEffect(() => {
    return () => {
      if (copyFeedbackTimeoutRef.current) {
        clearTimeout(copyFeedbackTimeoutRef.current);
        copyFeedbackTimeoutRef.current = null;
      }
    };
  }, []);

  function updateEditDraft(nextDraft: string) {
    setEditDraft(nextDraft);
    onChangeEditDraft?.(nextDraft);
  }

  function handleSubmitEdit() {
    let finalDraft = editDraft;
    const attachmentMarkerIndex = rawContent.indexOf('\n\n[附件]');
    if (attachmentMarkerIndex !== -1) {
      finalDraft = `${editDraft}${rawContent.slice(attachmentMarkerIndex)}`;
    } else if (rawContent === '请根据以下附件继续对话。' && !editDraft.trim()) {
      finalDraft = rawContent;
    }
    onSubmitEdit(message.id, finalDraft);
  }

  return (
    <View style={[styles.messageRow, isUser ? styles.userRow : styles.assistantRow,
      isSystemAssistant && !isUser && styles.systemAssistantRow]}>
      <View style={[styles.messageStack, isUser ? styles.userStack : styles.assistantStack,
        isSystemAssistant && !isUser && styles.systemAssistantStack]}>
        {assistantHeaderVisible ? (
          <View style={[styles.headerRow, styles.assistantHeaderRow]}>
            {showAssistantAvatar ? (
              <View style={[styles.avatar, { borderRadius: chatAppearance.avatarRadius }]}>
                {isSystemAssistant ? (
                  <ExpoImage source={AI_SYSTEM_AVATAR} style={styles.avatarImage} />
                ) : assistantAvatar?.avatarUri ? (
                  <SecureImage
                    contentFit="cover"
                    recyclingKey={`${space}:assistant-avatar:${assistantAvatar.avatarUri}`}
                    space={space}
                    style={styles.avatarImage}
                    transition={0}
                    uri={assistantAvatar.avatarUri}
                  />
                ) : (
                  <Ionicons color={aiLightColors.primary} name="chatbubble-ellipses-outline" size={metrics.iconSizeSm} />
                )}
              </View>
            ) : null}
            <View style={[styles.headerMeta, styles.assistantHeaderMeta]}>
              <Text numberOfLines={1} style={styles.headerName}>{assistantName}</Text>
              {headerTime ? <Text numberOfLines={1} style={styles.headerTime}>{headerTime}</Text> : null}
            </View>
          </View>
        ) : null}
        {userHeaderVisible ? (
          <View style={[styles.headerRow, styles.userHeaderRow]}>
            <View style={[styles.headerMeta, styles.userHeaderMeta]}>
              <Text numberOfLines={1} style={styles.headerName}>{userName}</Text>
              {headerTime ? <Text numberOfLines={1} style={styles.headerTime}>{headerTime}</Text> : null}
            </View>
            {showUserAvatarHeader ? (
              <View style={[styles.avatar, { borderRadius: chatAppearance.avatarRadius }]}>
                {userProfile?.avatarUri ? (
                  <SecureImage
                    contentFit="cover"
                    recyclingKey={`${space}:user-avatar:${userProfile.avatarUri}`}
                    space={space}
                    style={styles.avatarImage}
                    transition={0}
                    uri={userProfile.avatarUri}
                  />
                ) : (
                  <Ionicons color={aiLightColors.muted} name="person-outline" size={metrics.iconSizeSm} />
                )}
              </View>
            ) : null}
          </View>
        ) : null}
        {message.attachments && message.attachments.length > 0 ? (
          <View style={[styles.attachmentGalleryOuter, !isUser && styles.attachmentGalleryOuterAssistant]}>
            {(() => {
              const imageAttachmentCount = message.attachments.filter((item) => item.kind === 'image').length;
              const imageBounds = imageAttachmentCount > 1
                ? MULTI_ATTACHMENT_IMAGE_BOUNDS
                : SINGLE_ATTACHMENT_IMAGE_BOUNDS;
              return message.attachments.map((attachment) => {
                const isPinned = attachment.documentId ? pinnedDocumentIds?.has(attachment.documentId) : false;
                const isPinning = attachment.documentId ? pinningDocumentId === attachment.documentId : false;

                if (attachment.kind === 'image') {
                  return (
                    <Pressable
                      key={attachment.id}
                      delayLongPress={260}
                      onLongPress={
                        !editing && onLongPress
                          ? (event) =>
                              onLongPress(
                                message,
                                event.nativeEvent.pageX,
                                event.nativeEvent.pageY,
                              )
                          : undefined
                      }
                      onPress={() => onAttachmentPress?.(attachment)}
                    >
                      <ProportionalSecureImage
                        bounds={imageBounds}
                        contentFit="cover"
                        space={space}
                        style={styles.attachmentImageOuter}
                        uri={attachment.localUri}
                      />
                    </Pressable>
                  );
                }

                return (
                  <View key={attachment.id} style={{ marginVertical: 4 }}>
                    <DocumentBubbleCard
                      localUri={attachment.localUri}
                      mimeType={attachment.mimeType}
                      sizeBytes={attachment.fileSize ?? undefined}
                      title={attachment.name}
                      onLongPress={
                        !editing && onLongPress
                          ? (event) =>
                              onLongPress(
                                message,
                                event?.nativeEvent?.pageX ?? 0,
                                event?.nativeEvent?.pageY ?? 0,
                              )
                          : undefined
                      }
                      onPress={() => {
                        if (onOpenDocument) {
                          onOpenDocument({ uri: attachment.localUri, title: attachment.name });
                        } else if (attachment.documentId) {
                          onAttachmentPress?.(attachment);
                        }
                      }}
                      onShare={() => {
                        void exportDocumentToShare({
                          uri: attachment.localUri,
                          title: attachment.name,
                        });
                      }}
                    />
                    {attachment.documentId && (onToggleKnowledgeBase || onToggleContextInject || onPinDocument || onUnpinDocument) ? (() => {
                      const docId = attachment.documentId!;
                      const isOperating = pinningDocumentId === docId;
                      const isInKb = inKbDocumentIds ? inKbDocumentIds.has(docId) : (pinnedDocumentIds?.has(docId) ?? false);
                      const isInjected = injectedDocumentIds ? injectedDocumentIds.has(docId) : false;
                      const charCount = documentCharCounts?.[docId];
                      const isShortDoc = charCount !== undefined
                        ? (charCount > 0 && charCount < 2500)
                        : (isInjected || (attachment.fileSize ? attachment.fileSize < 15000 : true));

                      return (
                        <View
                          style={[
                            styles.pinActionsRow,
                            isUser ? styles.pinActionsRowUser : styles.pinActionsRowAssistant,
                          ]}
                        >
                          {/* 按钮 1：原文注入 (仅在短文档 < 2500 字符时展示) */}
                          {isShortDoc ? (
                            <Pressable
                              accessibilityLabel={isInjected ? '已原文注入，点击取消' : '点击原文注入'}
                              accessibilityRole="button"
                              accessibilityState={{ busy: isOperating, disabled: isOperating, selected: isInjected }}
                              disabled={isOperating}
                              hitSlop={8}
                              onPress={() => {
                                if (isOperating) return;
                                if (onToggleContextInject) {
                                  onToggleContextInject(docId, attachment.name);
                                } else if (isInjected) {
                                  onUnpinDocument?.(docId, attachment.name);
                                } else {
                                  onPinDocument?.(docId, attachment.name);
                                }
                              }}
                              style={({ pressed }) => [
                                styles.pinPill,
                                isInjected && styles.pinPillActive,
                                isOperating && styles.disabledAction,
                                pressed && !isOperating && styles.pressed,
                              ]}
                            >
                              <Text style={[styles.pinPillText, isInjected && styles.pinPillTextActive]}>
                                {isOperating && isInjected
                                  ? '处理中...'
                                  : isInjected
                                    ? '📌 已原文注入'
                                    : '📌 原文注入'}
                              </Text>
                            </Pressable>
                          ) : null}

                          {/* 按钮 2：纳入资料库 (短文档和长文档均展示) */}
                          <Pressable
                            accessibilityLabel={isInKb ? '已纳入资料库，点击移出' : '点击纳入资料库'}
                            accessibilityRole="button"
                            accessibilityState={{ busy: isOperating, disabled: isOperating, selected: isInKb }}
                            disabled={isOperating}
                            hitSlop={8}
                            onPress={() => {
                              if (isOperating) return;
                              if (onToggleKnowledgeBase) {
                                onToggleKnowledgeBase(docId, attachment.name);
                              } else if (isInKb) {
                                onUnpinDocument?.(docId, attachment.name);
                              } else {
                                onPinDocument?.(docId, attachment.name);
                              }
                            }}
                            style={({ pressed }) => [
                              styles.pinPill,
                              isInKb && styles.pinPillActive,
                              isOperating && styles.disabledAction,
                              pressed && !isOperating && styles.pressed,
                            ]}
                          >
                            <Text style={[styles.pinPillText, isInKb && styles.pinPillTextActive]}>
                              {isOperating && isInKb
                                ? '处理中...'
                                : isInKb
                                  ? '📌 已纳入资料库'
                                  : '📌 纳入资料库'}
                            </Text>
                          </Pressable>
                        </View>
                      );
                    })() : null}
                  </View>
                );
              });
            })()}
          </View>
        ) : null}
        {isSystemAssistant && !isUser && !effectiveAgentRun ? (
          <View style={[styles.thinkingWrap, styles.systemProgressWrap]}>
            <SystemAssistantProgress task={systemTask} messageStatus={message.status} hasAnswer={Boolean(message.content.trim())}
              defaultExpanded={thinkingDefaultExpanded}
              onExpandedChange={expanded => onThinkingExpandedChange?.(message.id, expanded)} />
          </View>
        ) : null}
        {!isUser &&
        effectiveAgentRun &&
        ((isSystemAssistant && !isLightSearchRun && externalTimelineRun && externalTimelineRun.steps.length > 0) ||
          (effectiveAgentRun.status === 'failed' && inlineThinkingSteps.length === 0)) ? (
          <View style={styles.thinkingWrap}>
            <AgentStepTimeline
              onInspectStep={handleInspectStep}
              onRetryRun={
                !generating
                  ? () => {
                      if (onRetryAgentRun) {
                        onRetryAgentRun(message);
                      } else {
                        onRegenerate(message.id);
                      }
                    }
                  : undefined
              }
              snapshot={externalTimelineRun ?? effectiveAgentRun}
            />
          </View>
        ) : null}
        {shouldRenderThinking ? (
          <View style={styles.thinkingWrap}>
            {(() => {
              const thinkingStartedAt = readThinkingStartedAt(message.promptSnapshotJson) ?? message.createdAt;
              const searchActive = Boolean(
                hasActiveToolStep ||
                  hasStreamingArtifact ||
                  (effectiveAgentRun?.status === 'running' && !message.content.trim()),
              );
              const isLiveBottomStreaming = Boolean(
                streaming &&
                  !streamingReadFrozen &&
                  isLatestMessage &&
                  (generating || message.status === 'generating'),
              );
              const resolvedThinkingAnchorShift = isLiveBottomStreaming ? undefined : onAnchorShift;
              return streaming && streamingIdentity ? (
                <AiStreamingReasoningText
                  thinkingEndedAt={message.thinkingEndedAt ?? readThinkingEndedAt(message.promptSnapshotJson)}
                  completedAt={message.completedAt}
                  createdAt={thinkingStartedAt}
                  defaultExpanded={thinkingDefaultExpanded}
                  identity={streamingIdentity}
                  initialReasoningText={message.reasoningText}
                  initialContent={message.content}
                  onExpandedChange={(expanded) => onThinkingExpandedChange?.(message.id, expanded)}
                  onHeaderAnchorShift={resolvedThinkingAnchorShift}
                  onInspectSearchStep={handleInspectStep}
                  readFrozen={streamingReadFrozen}
                  searchSteps={inlineThinkingSteps}
                  status={message.status}
                  surfaceColor={surfaceColor}
                  thinkingActive={thinkingActive || searchActive}
                />
              ) : (
                <AiThinkingBlock
                  messageId={message.id}
                  thinkingEndedAt={message.thinkingEndedAt ?? readThinkingEndedAt(message.promptSnapshotJson)}
                  completedAt={message.completedAt}
                  createdAt={thinkingStartedAt}
                  defaultExpanded={thinkingDefaultExpanded}
                  onExpandedChange={(expanded) => onThinkingExpandedChange?.(message.id, expanded)}
                  onHeaderAnchorShift={resolvedThinkingAnchorShift}
                  onInspectSearchStep={handleInspectStep}
                  reasoningText={message.reasoningText}
                  searchSteps={inlineThinkingSteps}
                  status={message.status}
                  surfaceColor={surfaceColor}
                  thinkingActive={(thinkingActive || searchActive) && !message.content}
                />
              );
            })()}
          </View>
        ) : null}
        {!isUser &&
        effectiveAgentRun &&
        (Boolean(effectiveAgentRun.pendingApproval && effectiveAgentRun.pendingApproval.status === 'waiting_approval' && onResolveAgentApproval) ||
          Boolean(effectiveAgentRun.pendingQuestion && effectiveAgentRun.pendingQuestion.status === 'pending') ||
          Boolean(onUndoAgentStep && effectiveAgentRun.steps.some((step) => step.status === 'completed' && Boolean(step.undoToken)))) ? (
          <View style={styles.thinkingWrap}>
            {effectiveAgentRun.pendingApproval &&
            effectiveAgentRun.pendingApproval.status === 'waiting_approval' &&
            onResolveAgentApproval ? (
              <Pressable
                accessibilityLabel="点击查看并处理操作确认"
                accessibilityRole="button"
                onPress={() => {
                  if (onRequestOpenApproval) {
                    onRequestOpenApproval(effectiveAgentRun.pendingApproval!);
                  } else {
                    setLocalApprovalVisible(true);
                  }
                }}
                style={({ pressed }) => [styles.approvalPill, pressed && styles.pressed]}
              >
                <AgentIcon color={colors.semantic.warning} name="shield" size={14} strokeWidth={1.3} />
                <Text style={styles.approvalPillText}>需要确认操作 · 点击处理</Text>
                <Ionicons color={colors.semantic.warning} name="chevron-forward" size={14} />
              </Pressable>
            ) : null}
            {!onRequestOpenApproval &&
            effectiveAgentRun.pendingApproval &&
            effectiveAgentRun.pendingApproval.status === 'waiting_approval' &&
            onResolveAgentApproval ? (
              <AgentApprovalBottomSheet
                onClose={() => setLocalApprovalVisible(false)}
                onResolve={onResolveAgentApproval}
                request={effectiveAgentRun.pendingApproval}
                visible={localApprovalVisible}
              />
            ) : null}
            {effectiveAgentRun.pendingQuestion &&
            effectiveAgentRun.pendingQuestion.status === 'pending' ? (
              <AgentQuestionCard
                onSkip={
                  onSkipAgentQuestion
                    ? () => onSkipAgentQuestion(effectiveAgentRun.pendingQuestion!.id)
                    : () => {
                        const container = getAgentRuntimeContainer();
                        container.getQuestionCoordinator(space).skipQuestion({
                          questionId: effectiveAgentRun.pendingQuestion!.id,
                          space,
                        });
                      }
                }
                onSubmit={
                  onSubmitAgentQuestion
                    ? (answers) => onSubmitAgentQuestion(effectiveAgentRun.pendingQuestion!.id, answers)
                    : (answers) => {
                        const container = getAgentRuntimeContainer();
                        container.getQuestionCoordinator(space).submitAnswers({
                          questionId: effectiveAgentRun.pendingQuestion!.id,
                          space,
                          answers,
                        });
                      }
                }
                request={effectiveAgentRun.pendingQuestion}
              />
            ) : null}
            {onUndoAgentStep && Array.isArray(effectiveAgentRun.steps)
              ? effectiveAgentRun.steps
                  .filter((step) => step.status === 'completed' && Boolean(step.undoToken))
                  .map((step) => (
                    <AgentSystemChangeCard
                      diffSummary={step.resultSummary || step.detail || ''}
                      key={`undo_${step.id}`}
                      onUndo={onUndoAgentStep}
                      title={step.title}
                      undoToken={step.undoToken!}
                    />
                  ))
              : null}
          </View>
        ) : null}
        {copyFeedbackVisible ? <AiInlineFeedback message="已复制" tone="success" /> : null}
        {shouldRenderBubble ? (
          <Pressable
            accessibilityHint={editing ? undefined : '长按打开消息操作'}
            delayLongPress={500}
            unstable_pressDelay={50}
            onLongPress={
              editing || isOptimisticPlaceholder || !onLongPress
                ? undefined
                : (event) =>
                    onLongPress(
                      message,
                      event.nativeEvent.pageX,
                      event.nativeEvent.pageY,
                    )
            }
            style={[
              styles.bubble,
              isUser
                ? [
                    styles.userBubble,
                    {
                      backgroundColor: chatAppearance.userBubbleColor,
                      borderRadius: chatAppearance.bubbleRadius,
                      borderTopRightRadius: Math.min(6, chatAppearance.bubbleRadius),
                    },
                  ]
                : [
                    styles.assistantBubble,
                    (assistantBubbleEdge === "first" ||
                      assistantBubbleEdge === "middle") &&
                      styles.assistantBubbleOpenBottom,
                    (assistantBubbleEdge === "middle" ||
                      assistantBubbleEdge === "last") &&
                      styles.assistantBubbleOpenTop,
                  ],
              isFailed && styles.failedBubble,
            ]}
          >
            {editing ? (
              <View style={styles.inlineEditor}>
                <TextInput
                  autoFocus
                  cursorColor={aiLightColors.ink}
                  multiline
                  onChangeText={updateEditDraft}
                  placeholder="重写这条消息"
                  placeholderTextColor={aiLightColors.mutedSoft}
                  selectionColor={aiLightColors.ink}
                  style={styles.inlineEditorInput}
                  textAlignVertical="top"
                  value={editDraft}
                />
                <View style={styles.inlineEditorActions}>
                  <Pressable accessibilityLabel="取消重写" accessibilityRole="button" onPress={onCancelEdit} style={({ pressed }) => [styles.inlineEditorButton, pressed && styles.pressed]}>
                    <Text style={styles.inlineEditorButtonText}>取消</Text>
                  </Pressable>
                  <Pressable accessibilityLabel="提交重写" accessibilityRole="button" disabled={!editDraft.trim() && rawContent !== '请根据以下附件继续对话。'} onPress={handleSubmitEdit} style={({ pressed }) => [styles.inlineEditorButton, styles.inlineEditorPrimary, (!editDraft.trim() && rawContent !== '请根据以下附件继续对话。') && styles.disabledAction, pressed && (editDraft.trim() || rawContent === '请根据以下附件继续对话。') && styles.pressed]}>
                    <Text style={[styles.inlineEditorButtonText, styles.inlineEditorPrimaryText]}>发送</Text>
                  </Pressable>
                </View>
              </View>
            ) : isUser ? (
              <View style={styles.userContentWrap}>
                {displayContent ? (
                  <Text
                    selectable={false}
                    style={[
                      styles.content,
                      styles.userText,
                      {
                        color: isDarkColor(chatAppearance.userBubbleColor) ? '#FFFFFF' : '#0F172A',
                        fontSize: chatTypography.fontSize,
                        lineHeight: chatTypography.lineHeight,
                        letterSpacing: chatTypography.letterSpacing,
                      },
                    ]}
                  >
                    {displayContent}
                  </Text>
                ) : null}
              </View>
            ) : (
              <View
                onLayout={(event) => {
                  if (!isUser) {
                    setLatestAssistantBubbleContentWidth(
                      event.nativeEvent.layout.width,
                    );
                  }
                }}
                style={styles.assistantContentMeasure}
              >
                {streaming && streamingIdentity ? (
                  <AiStreamingMessageText
                    agentRun={effectiveAgentRun}
                    frozenVisibleChars={streamingReadFrozen ? frozenVisibleChars : null}
                    identity={streamingIdentity}
                    initialContent={message.content}
                    isLatestMessage={isLatestMessage}
                    isSandboxModalOpen={isSandboxModalOpen}
                    messageId={message.id}
                    onExportAgentArtifact={handleExportAgentArtifact}
                    onHorizontalGestureActiveChange={onHorizontalGestureActiveChange}
                    onOpenDocument={onOpenDocument}
                    onOpenSandbox={onOpenSandbox ? handleOpenSandbox : undefined}
                    onPreviewAgentArtifact={handlePreviewAgentArtifact}
                    readFrozen={streamingReadFrozen}
                    suppressTypingIndicator={Boolean(
                      thinkingActive ||
                        hasLightSearchSteps ||
                        hasActiveToolStep ||
                        hasStreamingArtifact,
                    )}
                  />
                ) : waitingForFirstToken ? (
                  <AiTypingIndicator />
                ) : frozenAppliedOrderedSegments && frozenAppliedOrderedSegments.length > 0 ? (
                  <View style={styles.artifactsWrap}>
                    {frozenAppliedOrderedSegments.map((seg) => {
                      if (seg.kind === 'markdown') {
                        return (
                          <AiMessageContent
                            content={seg.text}
                            disableInlineArtifactSplit
                            isDeepHistory={isDeepHistory}
                            isLatestMessage={isLatestMessage}
                            isSandboxModalOpen={isSandboxModalOpen}
                            key={seg.id}
                            messageId={message.id}
                            onAnchorShift={onAnchorShift}
                            onHorizontalGestureActiveChange={onHorizontalGestureActiveChange}
                            onOpenSandbox={onOpenSandbox ? handleOpenSandbox : undefined}
                            onRequestTweak={onRequestTweak ? handleRequestTweak : undefined}
                            surfaceColor={surfaceColor}
                          />
                        );
                      }
                      if (seg.kind === 'sandbox') {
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
                            messageId={message.id}
                            onHorizontalGestureActiveChange={onHorizontalGestureActiveChange}
                            onOpenSandbox={onOpenSandbox ? handleOpenSandbox : undefined}
                            streaming={seg.sandbox.streaming}
                            title={seg.sandbox.title}
                          />
                        );
                      }
                      if (seg.kind === 'document') {
                        return (
                          <View key={seg.id} style={styles.inlineDocCardWrap}>
                            <DocumentBubbleCard
                              charCount={seg.document.charCount}
                              diffSummary={seg.document.isPatch ? '基于原件差量修订' : undefined}
                              hasRevisions={seg.document.isPatch}
                              onLongPress={
                                !editing && !isOptimisticPlaceholder && onLongPress
                                  ? (event) =>
                                      onLongPress(
                                        message,
                                        event?.nativeEvent?.pageX ?? 0,
                                        event?.nativeEvent?.pageY ?? 0,
                                      )
                                  : undefined
                              }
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
                          onExport={handleExportAgentArtifact}
                          onPreview={handlePreviewAgentArtifact}
                        />
                      );
                    })}
                  </View>
                ) : (
                  renderAssistantContentWithCursor(effectiveAssistantContent, streaming)
                )}
                {effectiveAgentRun?.interrupted && message.status === 'stopped' && message.content.trim().length > 0 ? (
                  <Text style={styles.interruptedNote}>已停止生成</Text>
                ) : null}
                {isFailed && !hasAgentFailed && message.content.trim() && message.errorMessage ? <Text style={styles.errorText}>{message.errorMessage}</Text> : null}
                {isFailed && !hasAgentFailed && canRegenerate && !isSystemAssistant ? (
                  <Pressable accessibilityRole="button" onPress={() => onRegenerate(message.id)} style={({ pressed }) => [styles.inlineRetryButton, pressed && styles.pressed]}>
                    <Ionicons color={aiLightColors.primaryActive} name="refresh-outline" size={15} />
                    <Text style={styles.inlineRetryText}>重试</Text>
                  </Pressable>
                ) : null}
              </View>
            )}
            {!isUser && !hideCitations ? (
              <AiCitationList citations={message.citations} onOpenCitation={onOpenCitation} />
            ) : null}
            {!isUser && !hideCitations && effectiveAgentRun?.citations?.length ? (
              <AgentCitationBar
                citations={effectiveAgentRun.citations}
                gestureScopeId={message.id}
                onHorizontalGestureActiveChange={onHorizontalGestureActiveChange}
                onOpenCitation={onOpenAgentCitation}
                onOpenSources={onOpenAgentSources}
              />
            ) : null}
          </Pressable>
        ) : null}
        {!hasInlineOrderedLayout && docTag ? (
          <View style={{ marginTop: 8, alignSelf: isUser ? 'flex-end' : 'flex-start' }}>
            <DocumentBubbleCard
              title={docTag.title}
              charCount={docTag.content.length}
              onLongPress={
                !editing && onLongPress
                  ? (event) =>
                      onLongPress(
                        message,
                        event?.nativeEvent?.pageX ?? 0,
                        event?.nativeEvent?.pageY ?? 0,
                      )
                  : undefined
              }
              onPress={() => onOpenDocument?.({ title: docTag.title, content: docTag.content })}
              onShare={() => {
                void exportDocumentToShare({
                  title: docTag.title,
                  content: docTag.content,
                });
              }}
            />
          </View>
        ) : patchTag ? (
          <View style={{ marginTop: 8, alignSelf: isUser ? 'flex-end' : 'flex-start' }}>
            <DocumentBubbleCard
              title={patchTag.title}
              charCount={patchTag.patchContent.length}
              hasRevisions
              diffSummary="基于原件差量修订"
              onLongPress={
                !editing && onLongPress
                  ? (event) =>
                      onLongPress(
                        message,
                        event?.nativeEvent?.pageX ?? 0,
                        event?.nativeEvent?.pageY ?? 0,
                      )
                  : undefined
              }
              onPress={() => onOpenDocument?.({ title: patchTag.title, content: patchTag.patchContent, mode: 'diff' })}
              onShare={() => {
                void exportDocumentToShare({
                  title: patchTag.title,
                  content: patchTag.patchContent,
                });
              }}
            />
          </View>
        ) : streamingDoc ? (
          <View style={{ marginTop: 8, alignSelf: isUser ? 'flex-end' : 'flex-start' }}>
            <DocumentBubbleCard
              title={streamingDoc.title}
              charCount={streamingDoc.charCount}
              status="streaming"
            />
          </View>
        ) : null}
        {!hasInlineOrderedLayout && renderedAgentArtifacts.length > 0 ? (
          <View style={styles.artifactsWrap}>
            {renderedAgentArtifacts.map((slot) => {
              if ((slot.kind === 'sandbox_html' || slot.kind === 'sandbox_svg') && (slot.code || slot.streaming)) {
                return (
                  <AiSandboxArtifactViewfinder
                    key={slot.slotKey}
                    code={slot.code}
                    cspPolicy={slot.cspPolicy}
                    defaultExpanded={isLatestMessage}
                    id={slot.viewfinderId}
                    isSandboxModalOpen={isSandboxModalOpen}
                    language={slot.language}
                    lineCount={slot.lineCount}
                    messageId={message.id}
                    onHorizontalGestureActiveChange={onHorizontalGestureActiveChange}
                    onOpenSandbox={onOpenSandbox ? handleOpenSandbox : undefined}
                    streaming={slot.streaming}
                    title={slot.title}
                  />
                );
              }
              if (!slot.rawArtifact) return null;
              return (
                <AgentDeliverableCard
                  key={slot.rawArtifact.id}
                  artifact={slot.rawArtifact}
                  onExport={onExportAgentArtifact ? (artifact) => onExportAgentArtifact(artifact, message) : undefined}
                  onPreview={onPreviewAgentArtifact ? (artifact) => onPreviewAgentArtifact(artifact, message) : undefined}
                />
              );
            })}
          </View>
        ) : null}
        {footerActionsVisible ? (
          <AiMessageFooterActions
            favoriteDisabledByGeneration={favoriteDisabledByGeneration}
            favorited={favorited}
            favoritePending={favoritePending}
            generating={generating}
            message={message}
            pendingActionMessageId={pendingActionMessageId}
            showActionButtons={showActionButtons}
            isPlayingVoice={isPlayingVoice}
            isLoadingVoice={isLoadingVoice}
            onToggleVoiceSpeak={onToggleVoiceSpeak}
            onReplyAssist={onReplyAssist}
            replyAssistDisabled={replyAssistDisabled}
            onCopy={(targetMessage) => {
              onCopy(targetMessage);
              setCopyFeedbackVisible(true);
              if (copyFeedbackTimeoutRef.current) {
                clearTimeout(copyFeedbackTimeoutRef.current);
              }
              copyFeedbackTimeoutRef.current = setTimeout(() => {
                setCopyFeedbackVisible(false);
                copyFeedbackTimeoutRef.current = null;
              }, 1400);
            }}
            onContinue={onContinue}
            onContinueReply={onContinueReply}
            onReplyToAssistant={onReplyToAssistant}
            onEditUser={onEditUser}
            onRegenerate={onRegenerate}
            onRegenerateOptions={onRegenerateOptions}
            onOpenCitation={onOpenCitation}
            replyActionMode={replyActionMode}
            onSelectVersion={onSelectVersion}
            onToggleFavorite={onToggleFavorite}
          />
        ) : null}
      </View>
    </View>
  );
}

function areAiMessageBubblePropsEqual(previous: AiMessageBubbleProps, next: AiMessageBubbleProps): boolean {
  // 0. 文档常驻状态与锁定变动优先响应（必须先于历史消息免疫盾，确保气泡能即时切换选中态与取消锁定）
  const hasDocAttachments = Boolean(
    previous.message.attachments?.some((a) => a.documentId) ||
    next.message.attachments?.some((a) => a.documentId)
  );
  if (hasDocAttachments) {
    if (previous.pinningDocumentId !== next.pinningDocumentId) return false;
    if (previous.inKbDocumentIds !== next.inKbDocumentIds) return false;
    if (previous.injectedDocumentIds !== next.injectedDocumentIds) return false;
    if (previous.documentCharCounts !== next.documentCharCounts) return false;
    if (previous.pinnedDocumentIds !== next.pinnedDocumentIds) return false;
    if (previous.onToggleKnowledgeBase !== next.onToggleKnowledgeBase) return false;
    if (previous.onToggleContextInject !== next.onToggleContextInject) return false;
    if (previous.onPinDocument !== next.onPinDocument) return false;
    if (previous.onUnpinDocument !== next.onUnpinDocument) return false;
  }

  // 1. 历史消息绝对免疫盾：流式打字期间历史气泡零唤醒、零重渲染
  const isHistorical = !previous.isLatestMessage && !next.isLatestMessage;
  if (isHistorical) {
    return (
      previous.message === next.message &&
      previous.agentRun === next.agentRun &&
      previous.surfaceColor === next.surfaceColor &&
      previous.thinkingDefaultExpanded === next.thinkingDefaultExpanded &&
      previous.onAnchorShift === next.onAnchorShift &&
      previous.onInspectAgentStep === next.onInspectAgentStep &&
      previous.isSystemAssistant === next.isSystemAssistant &&
      previous.systemTask === next.systemTask &&
      previous.replyActionMode === next.replyActionMode &&
      previous.assistantBubbleEdge === next.assistantBubbleEdge &&
      previous.space === next.space &&
      previous.favorited === next.favorited &&
      previous.favoritePending === next.favoritePending &&
      previous.isDeepHistory === next.isDeepHistory &&
      previous.isSandboxModalOpen === next.isSandboxModalOpen &&
      previous.editingMessageId === next.editingMessageId &&
      previous.pendingActionMessageId === next.pendingActionMessageId &&
      previous.showAvatar === next.showAvatar &&
      previous.showUserAvatar === next.showUserAvatar &&
      previous.hideCitations === next.hideCitations &&
      previous.hideFooterActions === next.hideFooterActions &&
      previous.assistantDisplayName === next.assistantDisplayName &&
      previous.assistantAvatar?.avatarEnabled === next.assistantAvatar?.avatarEnabled &&
      previous.assistantAvatar?.avatarUri === next.assistantAvatar?.avatarUri &&
      previous.userProfile?.avatarEnabled === next.userProfile?.avatarEnabled &&
      previous.userProfile?.avatarUri === next.userProfile?.avatarUri &&
      previous.userProfile?.nickname === next.userProfile?.nickname &&
      previous.isPlayingVoice === next.isPlayingVoice &&
      previous.isLoadingVoice === next.isLoadingVoice &&
      previous.isOptimisticPlaceholder === next.isOptimisticPlaceholder
    );
  }

  // 2. 最新活跃消息或状态更迭：执行完整属性对比
  const generatingMatters =
    previous.streaming ||
    next.streaming ||
    previous.showActionButtons ||
    next.showActionButtons ||
    previous.message.status === 'generating' ||
    next.message.status === 'generating' ||
    previous.message.status === 'queued' ||
    next.message.status === 'queued' ||
    previous.message.status === 'failed' ||
    next.message.status === 'failed' ||
    previous.message.versionTotal > 1 ||
    next.message.versionTotal > 1;

  return (
    previous.message === next.message &&
    previous.agentRun === next.agentRun &&
    previous.surfaceColor === next.surfaceColor &&
    previous.onInspectAgentStep === next.onInspectAgentStep &&
    previous.isSystemAssistant === next.isSystemAssistant &&
    previous.systemTask === next.systemTask &&
    previous.replyActionMode === next.replyActionMode &&
    previous.assistantBubbleEdge === next.assistantBubbleEdge &&
    previous.space === next.space &&
    previous.streaming === next.streaming &&
    previous.streamingReadFrozen === next.streamingReadFrozen &&
    previous.frozenVisibleChars === next.frozenVisibleChars &&
    previous.isOptimisticPlaceholder === next.isOptimisticPlaceholder &&
    previous.onHorizontalGestureActiveChange === next.onHorizontalGestureActiveChange &&
    previous.streamingIdentity?.generationId === next.streamingIdentity?.generationId &&
    previous.streamingIdentity?.messageId === next.streamingIdentity?.messageId &&
    (!generatingMatters || previous.generating === next.generating) &&
    previous.thinkingExpected === next.thinkingExpected &&
    previous.thinkingDefaultExpanded === next.thinkingDefaultExpanded &&
    previous.onAnchorShift === next.onAnchorShift &&
    previous.favorited === next.favorited &&
    previous.isSandboxModalOpen === next.isSandboxModalOpen &&
    previous.favoriteDisabledByGeneration === next.favoriteDisabledByGeneration &&
    previous.favoritePending === next.favoritePending &&
    previous.isLatestMessage === next.isLatestMessage &&
    previous.isDeepHistory === next.isDeepHistory &&
    previous.hideCitations === next.hideCitations &&
    previous.hideFooterActions === next.hideFooterActions &&
    previous.showActionButtons === next.showActionButtons &&
    previous.pendingActionMessageId === next.pendingActionMessageId &&
    previous.showAvatar === next.showAvatar &&
    previous.showUserAvatar === next.showUserAvatar &&
    previous.editingMessageId === next.editingMessageId &&
    previous.assistantDisplayName === next.assistantDisplayName &&
    previous.assistantAvatar?.avatarEnabled === next.assistantAvatar?.avatarEnabled &&
    previous.assistantAvatar?.avatarUri === next.assistantAvatar?.avatarUri &&
    previous.userProfile?.avatarEnabled === next.userProfile?.avatarEnabled &&
    previous.userProfile?.avatarUri === next.userProfile?.avatarUri &&
    previous.userProfile?.nickname === next.userProfile?.nickname &&
    previous.isPlayingVoice === next.isPlayingVoice &&
    previous.isLoadingVoice === next.isLoadingVoice &&
    previous.replyAssistDisabled === next.replyAssistDisabled
  );
}

export const AiMessageBubble = memo(AiMessageBubbleComponent, areAiMessageBubblePropsEqual);

const styles = StyleSheet.create({
  messageRow: {
    maxWidth: '100%',
    minWidth: 0,
  },
  userRow: {
    alignItems: 'flex-end',
  },
  assistantRow: {
    alignItems: 'flex-start',
    width: '100%',
  },
  systemAssistantRow: { width: '100%' },
  messageStack: {
    gap: rhythm.microGap,
    maxWidth: '94%',
    minWidth: 0,
  },
  userStack: {
    alignSelf: 'flex-end',
    alignItems: 'flex-end',
  },
  assistantStack: {
    alignSelf: 'stretch',
    alignItems: 'flex-start',
    maxWidth: '100%',
  },
  // The typing placeholder must not determine the width of assistant metadata or progress.
  systemAssistantStack: { width: '94%', minWidth: 0 },
  avatar: {
    alignItems: 'center',
    backgroundColor: aiLightColors.canvas,
    borderColor: aiLightColors.hairline,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    height: metrics.minTouchSize,
    justifyContent: 'center',
    overflow: 'hidden',
    width: metrics.minTouchSize,
  },
  avatarImage: {
    height: '100%',
    width: '100%',
  },
  headerRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    minHeight: metrics.minTouchSize,
  },
  assistantHeaderRow: {
    alignSelf: 'stretch',
    justifyContent: 'flex-start',
  },
  userHeaderRow: {
    alignSelf: 'flex-end',
    justifyContent: 'flex-end',
  },
  headerMeta: {
    gap: spacing[1],
    minWidth: 0,
  },
  assistantHeaderMeta: {
    alignItems: 'flex-start',
    flex: 1,
  },
  userHeaderMeta: {
    alignItems: 'flex-end',
    maxWidth: '78%',
  },
  headerName: {
    ...typography.textStyles.bodyStrong,
    color: aiLightColors.ink,
  },
  headerTime: {
    ...typography.textStyles.caption,
    color: aiLightColors.muted,
  },
  bubble: {
    gap: rhythm.cardContentGap,
    maxWidth: '100%',
    padding: spacing[3],
  },
  userBubble: {
    backgroundColor: aiLightColors.userBubble,
    borderColor: '#E8EAED',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.lg,
    borderTopRightRadius: radius.sm,
  },
  assistantBubble: {
    alignSelf: 'stretch',
    backgroundColor: 'transparent',
    paddingHorizontal: 0,
    paddingVertical: spacing[1],
  },
  assistantBubbleOpenBottom: {
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    borderBottomWidth: 0,
  },
  assistantBubbleOpenTop: {
    borderTopLeftRadius: 0,
    borderTopRightRadius: 0,
    borderTopWidth: 0,
  },
  failedBubble: {
    borderColor: aiLightColors.primary,
  },
  content: {
    ...typography.textStyles.body,
    fontSize: 15,
    lineHeight: 24,
  },
  inlineStreamingCursor: {
    color: aiLightColors.primaryActive,
    fontWeight: '700',
  },
  userText: {
    color: aiLightColors.ink,
  },
  assistantText: {
    color: aiLightColors.ink,
  },
  assistantContentMeasure: {
    alignSelf: 'stretch',
    width: '100%',
  },
  errorText: {
    ...typography.textStyles.caption,
    color: aiLightColors.primaryActive,
  },
  interruptedNote: {
    ...typography.textStyles.caption,
    color: aiLightColors.muted,
    marginTop: spacing[1],
  },
  inlineRetryButton: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderColor: aiLightColors.hairline,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[1],
    paddingHorizontal: spacing[2],
    paddingVertical: spacing[1],
  },
  inlineRetryText: {
    ...typography.textStyles.caption,
    color: aiLightColors.primaryActive,
    fontWeight: '700',
  },
  thinkingWrap: {
    alignSelf: 'stretch',
    maxWidth: '100%',
  },
  artifactsWrap: {
    marginTop: spacing[2],
    alignSelf: 'flex-start',
    width: '100%',
  },
  systemProgressWrap: { alignSelf: 'stretch', minWidth: 0 },
  actionRow: {
    alignItems: 'center',
    borderTopColor: 'rgba(241, 245, 249, 0.9)',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: spacing[1],
    paddingTop: 8,
    width: '100%',
  },
  leftActionGroup: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  userActionRow: {
    justifyContent: 'space-between',
  },
  assistantActionRow: {
    justifyContent: 'space-between',
  },
  messageActionButton: {
    alignItems: 'center',
    backgroundColor: 'transparent',
    borderRadius: 8,
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
  continueReplyActionButton: {
    alignItems: 'center',
    backgroundColor: 'transparent',
    borderRadius: 8,
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
  continueReplyActionText: {
    ...typography.textStyles.caption,
    color: '#94A3B8',
    fontWeight: '600',
    textAlign: 'center',
  },
  favoriteActionButtonActive: {
    backgroundColor: 'transparent',
  },
  versionControl: {
    alignItems: 'center',
    backgroundColor: aiLightColors.canvas,
    borderColor: aiLightColors.hairline,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    minHeight: 28,
    paddingHorizontal: spacing[1],
  },
  versionButton: {
    alignItems: 'center',
    height: 24,
    justifyContent: 'center',
    width: 22,
  },
  versionText: {
    ...typography.textStyles.micro,
    color: aiLightColors.muted,
    fontWeight: '700',
    minWidth: 28,
    textAlign: 'center',
  },
  inlineEditor: {
    gap: rhythm.microGap,
    minWidth: 220,
  },
  inlineEditorInput: {
    ...typography.textStyles.body,
    color: aiLightColors.ink,
    lineHeight: 22,
    maxHeight: 132,
    minHeight: 44,
    padding: 0,
  },
  inlineEditorActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    justifyContent: 'flex-end',
  },
  inlineEditorButton: {
    alignItems: 'center',
    backgroundColor: aiLightColors.canvas,
    borderColor: aiLightColors.hairline,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
    minHeight: 30,
    paddingHorizontal: spacing[3],
    paddingVertical: 0,
  },
  inlineEditorPrimary: {
    backgroundColor: aiLightColors.primary,
    borderColor: aiLightColors.primary,
  },
  inlineEditorButtonText: {
    ...typography.textStyles.caption,
    color: aiLightColors.ink,
    fontWeight: '700',
    textAlign: 'center',
  },
  inlineEditorPrimaryText: {
    color: aiLightColors.onPrimary,
  },
  disabledAction: {
    opacity: 0.36,
  },
  pressed: {
    opacity: 0.78,
  },
  userContentWrap: {
    gap: spacing[2],
  },
  attachmentGalleryOuter: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[2],
    marginBottom: spacing[2],
    justifyContent: 'flex-end',
  },
  attachmentGalleryOuterAssistant: {
    justifyContent: 'flex-start',
  },
  attachmentImageOuter: {
    borderRadius: radius.md,
    backgroundColor: aiLightColors.surface,
    borderColor: aiLightColors.hairline,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  attachmentDocumentOuter: {
    alignItems: 'center',
    backgroundColor: aiLightColors.surface,
    borderColor: aiLightColors.hairline,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'column',
    height: 120,
    justifyContent: 'center',
    padding: spacing[2],
    width: 120,
  },
  attachmentDocumentTextOuter: {
    ...typography.textStyles.caption,
    color: aiLightColors.ink,
    marginTop: spacing[1],
    textAlign: 'center',
    width: '100%',
  },
  pinActionsRow: {
    flexDirection: 'row',
    gap: spacing[2],
    marginTop: spacing[1],
    flexWrap: 'wrap',
  },
  pinActionsRowUser: {
    justifyContent: 'flex-end',
  },
  pinActionsRowAssistant: {
    justifyContent: 'flex-start',
  },
  pinPill: {
    alignItems: 'center',
    backgroundColor: aiLightColors.canvas,
    borderColor: aiLightColors.hairline,
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 3,
    marginTop: spacing[1],
    paddingHorizontal: spacing[2],
    paddingVertical: 3,
  },
  pinPillActive: {
    borderColor: aiLightColors.primary,
    backgroundColor: aiLightColors.primary,
    borderWidth: 1,
  },
  pinPillText: {
    ...typography.textStyles.micro,
    color: aiLightColors.muted,
    fontSize: 10,
  },
  pinPillTextActive: {
    color: aiLightColors.onPrimary,
    fontWeight: '600',
  },
  approvalPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1.5],
    alignSelf: 'flex-start',
    backgroundColor: colors.semantic.warningBackground,
    borderWidth: 1,
    borderColor: 'rgba(234, 179, 8, 0.25)',
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1.5],
    borderRadius: radius.pill,
    marginTop: spacing[2],
    marginBottom: spacing[1],
  },
  approvalPillText: {
    ...typography.textStyles.caption,
    fontSize: 13,
    fontWeight: '500',
    color: colors.semantic.warning,
  },
  inlineDocCardWrap: {
    alignSelf: 'flex-start',
    marginVertical: spacing[1],
  },
});



