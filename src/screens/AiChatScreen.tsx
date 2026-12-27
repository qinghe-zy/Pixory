import { clearAiThreadMessages } from '../ai/aiChatService';
import { FILE_TRANSFER_THREAD_ID, SYSTEM_ASSISTANT_THREAD_ID } from '../ai/systemAssistant/capabilityProfile';
import {
  getAiAppearanceMutationVersion,
  getAiThreadsMutationVersion,
  getRoleCardsMutationVersion,
} from '../services/aiHomeMutationEvents';
import { registerPersonalSessionCleanup } from '../services/personalSessionCleanup';
import { Ionicons } from "@expo/vector-icons";

const aiChatGuideSeenCache: Partial<Record<'normal' | 'personal', boolean>> = {};
registerPersonalSessionCleanup('aiChatGuideSeenCache', () => {
  delete aiChatGuideSeenCache.personal;
});
import { Image as ExpoImage } from "expo-image";
import * as Clipboard from "expo-clipboard";

const AI_SYSTEM_AVATAR = require('../../assets/ai_system_avatar.png');
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useReducer,
} from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  BackHandler,
  Easing,
  FlatList,
  InteractionManager,
  Keyboard,
  Linking,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type NativeTouchEvent,
  PermissionsAndroid,
  Platform,
  PanResponder,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  ViewToken,
  View,
  ToastAndroid,
  Dimensions,
  Image,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { asrService } from '../voice/asrService';
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";

import { ParallaxLightSweep } from "../components/ParallaxLightSweep";
import {
  AiChatComposer,
  type AiComposerAttachment,
} from "../components/ai/AiChatComposer";
import {
  AiIpImagePickerPanel,
  type IpImageItem,
} from "../components/ai/AiIpImagePickerPanel";
import { AiChatErrorBanner } from "../components/ai/AiChatErrorBanner";
import { AiChatMessageSkeleton } from "../components/ai/AiChatMessageSkeleton";
import { DiaryChatCard } from '../components/ai/DiaryChatCard';
import { DreamChatCard } from '../components/ai/DreamChatCard';
import {
  AnchoredContextMenu,
  type AnchoredContextMenuAction,
} from '../components/AnchoredContextMenu';
import { AppActionSheet, type AppActionSheetItem } from "../components/AppActionSheet";
import { AppDialog } from "../components/AppDialog";
import { useToast } from "../components/AppToast";
import {
  addDocumentToKnowledgeBase,
  removeDocumentFromKnowledgeBase,
  injectDocumentToContext,
  removeDocumentFromContext,
  replaceInjectedDocuments,
  listInjectedDocuments,
  getDocumentCharCount,
  type InjectedDocumentItem,
  pinDocumentToKnowledgeBase,
  unpinDocumentFromKnowledgeBase,
} from "../ai/aiDocumentPinService";
import { AiLoreOverflowSheet } from "../components/ai/AiLoreOverflowSheet";
import { AiComprehensiveRecordDrawer } from "../components/ai/AiComprehensiveRecordDrawer";
import { AiPushScaleDrawerStage } from "../components/ai/AiPushScaleDrawerStage";
import { AiChatGuideOverlay, type AiChatGuideStep, type GuideHighlightRect } from "../components/ai/AiChatGuideOverlay";
import { AiChatNoKeyBanner } from "../components/ai/AiChatNoKeyBanner";
import { SystemAssistantTaskCard, shouldRenderSystemTaskCard } from "../components/ai/SystemAssistantTaskCard";
import { useSystemAssistantAdapter } from "./useSystemAssistantAdapter";
import type { SystemTaskSnapshot } from "../ai/systemAssistant/systemAssistantTypes";
import { AiSessionConfigScreen } from "./AiSessionConfigScreen";
import type { AiVoiceInputState } from "../components/ai/AiVoiceInputStatus";
import {
  aiLightColors,
  aiLightDisplayFont,
} from "../components/ai/aiLightTheme";
import { AiMemoryCaptureNotice } from "../components/ai/AiMemoryCaptureNotice";
import { AiCitationList } from "../components/ai/AiCitationList";
import { AiReplyAssistModal } from "../components/ai/AiReplyAssistModal";
import {
  AiQuickModelSheet,
  type SessionFavoriteJumpItem,
} from "../components/ai/AiQuickModelSheet";
import { AiChatShareCardModal } from "../components/ai/AiChatShareCardModal";
import { AiImageCropModal } from "../components/ai/AiImageCropModal";
import { AiMessageBubble } from "../components/ai/AiMessageBubble";
import { prewarmMarkdownContent } from "../components/ai/AiMessageContent";
import {
  AiMessageContextMenu,
  type AiMessageContextMenuAction,
} from "../components/ai/AiMessageContextMenu";
import {
  ContinueGenerationIcon,
  ContinueReplyIcon,
  CopyIcon,
  EditIcon,
  FavoriteStarIcon,
  RegenerateIcon,
  ReplyAssistIcon,
  SelectTextIcon,
  VoiceSpeakIcon,
} from "../components/ai/AiMessageActionIcons";
import { VoiceMiniPlayer } from "../voice/ui/VoiceMiniPlayer";
import { useSpeechToText } from "../voice/ui/useSpeechToText";
import { voiceService } from "../voice/voiceService";
import { resetTier1CircuitBreaker } from "../voice/fallbackChain";
import { AiMessageTextSelectionModal } from "../components/ai/AiMessageTextSelectionModal";
import { mergeBufferedStreamingPatchIntoContextMenuTarget } from "../components/ai/aiMessageContextMenuTarget";
import { AiStreamingTailSpacer } from "../components/ai/AiStreamingTailSpacer";
import { AiStreamingTailContinuationBubble } from "../components/ai/AiStreamingTailContinuationBubble";
import { AiStreamingTailMessageSegment } from "../components/ai/AiStreamingTailMessageSegment";
import { ChatImageGalleryModal } from "../components/common/ChatImageGalleryModal";
import { AiScrollToLatestButton } from "../components/ai/AiScrollToLatestButton";
import { AiSandboxViewerModal } from "../components/common/AiSandboxViewerModal";
import {
  AgentApprovalBottomSheet,
  AgentIcon,
  AgentPluginDrawer,
  AgentQueueDock,
  AgentSearchResultsSheet,
  AgentSourcesSheet,
  AgentStepDetailSheet,
  enqueueAgentMessage,
  getAgentRunSnapshot,
  removeQueuedAgentMessage,
  resolveCitationIconName,
  setAgentQueuePaused,
  shiftNextQueuedAgentMessage,
  subscribeAgentRunKey,
  updateQueuedAgentMessage,
  useAgentQueue,
  type QueuedAgentMessage,
} from "../components/agent";
import {
  UnifiedBottomSheet,
  UnifiedDialog,
} from "../components/unified";
import type {
  AgentApprovalDecision,
  AgentApprovalRequest,
  AgentArtifactRef,
  AgentCitation,
  AgentQuestionAnswer,
  AgentRunSnapshot,
  AgentStep,
} from "../agent-core/kernel/types";
import type { RegisteredPluginInfo } from "../agent-core/kernel/cordisKernel";
import type { ArtifactStoreAdapter } from "../services/agent/host/agentHostPorts";
import {
  ensureAgentSpaceBooted,
  getAgentRuntimeContainer,
  getQuestionCoordinator,
  hydrateAgentRunsForMessages,
  isAgentEnabledForSpace,
  pauseAgentThreadForBackground,
  resolveAgentApproval,
  resumeAgentThreadFromBackground,
  retractPendingSteer,
  saveAgentPluginSecret,
  saveAgentPluginSettings,
  setAgentEnabledForSpace,
  setAgentPluginEnabled,
  steerAgentTurn,
  undoAgentSystemStep,
} from "../ai/agentChatBridge";
import { getVfsStorageDriver } from "../services/agent/vfs/vfsStorageDriver";
import { ImDocumentMinimalViewer } from "../components/document/ImDocumentMinimalViewer";
import { exportDocumentToShare } from "../im/utils/documentExport";
import { applySearchReplacePatch, extractArtifactTitle } from "../services/sandbox/sandboxAssembler";
import { extractSandboxExecutableCode } from "../services/sandbox/sandboxDetector";
import { buildSandboxDynamicPromptSection } from "../services/sandbox/sandboxIntentRouter";
import { AppScreen } from "../components/AppScreen";
import {
  addNativeSpeechRecognitionListener,
  cancelSpeechRecognition,
  getSpeechRecognitionCapabilities,
  startSpeechRecognition,
  stopSpeechRecognition,
} from "../native/pixoryMediaModule";
import {
  deleteMemory,
  dismissMemoryCapture,
  listRecentMemoryCaptures,
  markMemoryInaccurate,
  replaceRecentMemoryCaptures,
  updateMemoryContent,
  type MemoryCaptureNoticeItem,
} from "../ai/aiMemoryService";
import {
  createAiMessageId,
  createThreadFromContext,
  DEFAULT_AI_USER_AVATAR_ENABLED,
  deleteAiThreads,
  getCurrentChatModelPresentation,
  generateReplyAssistSuggestions,
  listThreadMessages,
  loadThreadMessagePage,
  loadThreadMessagePageAroundAnchor,
  loadThreadContinuityMilestones,
  loadThreadMessageAppearanceConfig,
  loadThreadTitle,
  listAiHistoryThreads,
  renameAiThread,
  rollbackThreadContinuityImport,
  listFavoriteAssistantMessageKeys,
  toggleAiThreadPin,
  toggleAssistantMessageFavorite,
  type AiReplyAssistMode,
  type AiMessageWithCitations,
  type AiStreamingMessagePatch,
} from "../ai/aiChatService";
import {
  buildQuoteReplyExcerpt,
  composeMessageWithQuote,
  exportMessagesAsMarkdownFile,
  formatMessagesAsPlainText,
} from "../services/aiChatShareService";
import type { AiModelIconBrand } from "../ai/aiModelIconService";
import { persistActiveStreamingGeneration } from '../ai/aiStreamingRuntime';
import {
  aiGenerationManager,
  type AiGenerationSubscriber,
} from "../ai/aiGenerationManager";
import {
  getActiveBranchForNextMessageFromVisibleMessages,
  getSelectedMessageVersionIndex as resolveSelectedMessageVersionIndex,
  messageMatchesSelectedBranchPath,
} from "../ai/aiBranching";
import { buildBranchSelectionMap, prefetchBranchTree } from "../ai/aiBranchTreeService";
import {
  resolveScrollToLatestGestureDirection,
  shouldKeepReadBufferFrozenOnSettled,
  shouldPreserveDetachedOnScrollEnd,
  shouldReattachToLatest,
  shouldShowScrollToLatest,
  type ScrollToLatestGestureDirection,
} from "../ai/aiScrollToLatestPolicy";
import {
  createComposerEntranceRun,
  isCurrentComposerEntranceRun,
  shouldStartComposerEntrance,
  type ComposerEntranceReason,
  type ComposerEntranceRun,
} from "../ai/aiComposerEntrancePolicy";
import {
  clearStreamingMessage,
  getStreamingMessageSnapshot,
  publishStreamingMessage,
  type AiStreamingMessageIdentity,
} from "../ai/aiStreamingMessageStore";
import {
  buildStreamingWatermarkKey,
  clearStreamingIdentityWatermarks,
  getStreamingWatermark,
  hasStreamingWatermark,
} from "../hooks/streamingWatermarkStore";
import {
  groupPromotedStreamingTailBlocks,
  type AiStreamingTailContinuationGroup,
} from "../ai/aiStreamingTailContinuation";
import {
  calculateRemainingStreamingTailHeight,
  calculateEffectiveTotalReservedHeight,
  createEmptyStreamingTailState,
  mergeStreamingTailPatch,
  promoteStreamingTailBlocks,
  settleStreamingTailShrinkDebt,
  startStreamingTailDetach,
  updateStreamingTailBlockMeasurement,
  type AiStreamingTailState,
} from "../ai/aiStreamingTailModel";
import {
  getAssistantBubbleContentWidthFallback,
  getLatestAssistantBubbleContentWidth,
} from "../ai/aiStreamingBubbleWidthRegistry";
import {
  deriveStreamingTailViewportPolicy,
  type StreamingTailViewportPolicy,
} from "../ai/aiStreamingTailViewportPolicy";
import { streamingTailPerfDebug } from "../ai/aiStreamingPerfDebug";
import { recordDiagnosticEvent, recordDiagnosticIncident, recordDiagnosticWindow } from '../diagnostics/diagnosticLogger';
import { createAiGenerationState, transitionAiGeneration, type AiGenerationState } from '../ai/aiGenerationStateMachine';
import { shouldSuspectBlankScreen } from '../diagnostics/diagnosticWindowAggregator';
import {
  recordDetachedTailMerge,
  recordStreamingUiCommit,
} from "../ai/aiStreamingPerformanceDiagnostics";
import {
  getAiTailReplaySingleBubbleEnabled,
  refreshAiTailReplaySingleBubbleEnabled,
} from "../ai/aiStreamingTailFeatureFlags";
import {
  buildTailMessageSegments,
  canCommitStreamingTailToMessage,
  createTailDebtSpacer,
  footerVisible,
  getTailReplayItemKey,
  selectVisibleMessage,
  shouldPayoffDebt,
  stitchTailSegmentEdgeAfterFrozenPrefix,
  type AiTailDebtSpacerItem,
  type AiTailMessageSegment,
  type AiTailSegmentEdge,
} from "../ai/aiStreamingTailRenderContract";
import {
  clearComposerAttachmentDraft,
  clearComposerDraft,
  getComposerAttachmentDraft,
  getComposerDraft,
  setComposerAttachmentDraft,
  setComposerDraft,
} from "../ai/aiComposerDraftService";
import type { AiCitationRecord, AiContextType } from "../ai/types";
import type { AiDocumentReaderLocator } from "../ai/readers/readerTypes";
import {
  aiThreadRepository,
  runWithDatabaseSpace,
  settingsRepository,
  type PixorySpace,
} from "../database";
import {
  diaryRepository,
  type RoleDiaryRecord,
  type RoleDiaryVersionGroup,
  type RoleDiaryVersionRecord,
} from '../ai/diary/diaryRepository';
import { regenerateDiaryVersion } from '../ai/diary/diaryVersionService';
import { companionArtifactChatStateRepository } from '../ai/companion/companionArtifactChatStateRepository';
import {
  buildCompanionArtifactTimeline,
  isDiaryEligibleForCompanionTimeline,
  type CompanionArtifactEntry,
} from '../ai/companion/companionArtifactTimelineService';
import { scheduleCompanionMaintenance } from '../ai/companion/companionMaintenanceQueue';
import { runDiaryJobInBackground, runDiaryTaskInBackground } from '../ai/diary/diaryGenerationManager';
import { isDiaryCreationRequest } from '../ai/diary/diaryCommandIntent';
import { prepareAndScheduleDiaryJob } from '../ai/diary/diarySchedulerService';
import { beijingDiaryDate } from '../ai/diary/diaryTypes';
import { subscribeDiaryRuntimeNotices } from '../ai/diary/diaryRuntimeEvents';
import {
  dreamRepository,
  type DreamJobRecord,
  type DreamRecord,
  type DreamVersionGroup,
} from '../ai/dream/dreamRepository';
import {
  confirmManualDream,
  regenerateDreamFromCurrentConversation,
  regenerateDreamVersion,
} from '../ai/dream/dreamService';
import { cancelDreamGeneration, retryDreamGeneration } from '../ai/dream/dreamWorker';
import { presentDreamFailure } from '../ai/dream/dreamPolicy';
import { clearDreamRuntimeNotice, loadDreamRuntimeNotice, subscribeDreamRuntimeNotices, type DreamRuntimeNotice } from '../ai/dream/dreamRuntimeEvents';
import { hashBranchRoute } from '../ai/context/conversationCoverage';
import { hashPromptCacheText } from '../ai/aiPromptCache';
import { prewarmDefaultAiConnection } from '../ai/aiConnectionPrewarmer';
import type {
  AiBranchScope,
  AiMessagePageCursor,
  AiThreadContinuityMilestoneRecord,
  AiThreadHistoryItem,
} from "../database/repositories/aiThreadRepository";
import {
  colors,
  layout,
  metrics,
  radius,
  rhythm,
  shadows,
  spacing,
  typography,
} from "../design/tokens";
import { formatAiMessageMinute } from "../utils/aiTimeFormatters";
import { consumeThreadMessagePrefetch } from "../ai/aiThreadMessagePrefetch";
import { mergeOrderedMessagePages } from "../ai/aiMessagePageMerge";
import { validateAiChatAttachments } from "../ai/aiAttachmentPolicy";
import {
  isAdoptedThreadRouteSnapshotCurrent,
  loadPersistedAdoptedThreadBranchScopes,
} from "../ai/aiThreadRouteSnapshotService";
import { subscribeAiThreadPresentation } from "../ai/aiThreadPresentationEvents";
import {
  getCachedAiWebSearchDefaultEnabled,
  setAiWebSearchDefaultEnabledPreference,
  useAiSidebarSpatialPresetPreference,
  useAiSidebarStylePreference,
} from "../services/aiChatPreferences";
import {
  extractSafeFileNameFromUri,
  normalizeImageMimeType,
  resolveAttachmentKind,
} from "../utils/attachmentKind";
import {
  collectAiChatGalleryImages,
  resolveChatGalleryState,
  type ChatImageViewerState,
} from "../utils/chatImageGallery";
import {
  copyCachedImageDimensions,
  rememberImageDimensions,
} from "../utils/chatImageSizing";

const MESSAGE_STREAM_FOLLOW_THRESHOLD = 48;
const MESSAGE_SAFE_FLUSH_OFFSET = 32;
const STICK_TO_BOTTOM_OFFSET_PX = 70;
const USER_SCROLL_IDLE_TIMEOUT_MS = 150;
const SHRINK_DEBOUNCE_MS = 150;
const SHRINK_STABLE_DELAY_MS = 200;
const RETAIN_RECONCILE_WINDOW_MS = 350;
// Reasoning remains inside unified AiThinkingBlock and is never sliced into Detached Tail caption rows.
const ACTIVE_DETACHED_TAIL_LANES: ("content" | "reasoning")[] = ["content"];
const CHAT_MESSAGE_PAGE_SIZE = 60;
const COMPOSER_ENTRANCE_DURATION_MS = 500;
const COMPOSER_FOCUS_VISIBILITY_DELAYS_MS = [80, 260];
const ACTIVE_LATEST_JUMP_RETRY_DELAYS_MS = [50, 120, 180, 400, 700];
const BRANCH_TREE_SCROLL_RETRY_DELAYS_MS = [80, 260, 520];
const SEARCH_SCROLL_RETRY_DELAYS_MS = [80, 260, 520, 900, 1400, 2200, 3400];
const SEARCH_HIGHLIGHT_DURATION_MS = 1800;
const INLINE_EDIT_VISIBILITY_SCROLL_DELAYS_MS = [80, 320];
const INLINE_EDIT_SCROLL_RETRY_DELAY_MS = 120;
const DRAWER_SWIPE_ACTIVATION_DISTANCE = 6;
const DRAWER_SWIPE_RELEASE_DISTANCE = 10;
const DRAWER_SWIPE_HORIZONTAL_RATIO = 1.2;
// Pixel-level badge alignment; spacing tokens are too coarse for this small overlay.
const NEW_CHAT_BADGE_OFFSET = 1;
// Scroll affordance copy: 回到最新.

type MessageContextMenuState = {
  anchorX: number;
  anchorY: number;
  messageId: string;
};

type ArtifactContextMenuState = {
  anchorX: number;
  anchorY: number;
  artifactKind: 'diary' | 'dream' | 'dreamJob';
  createdAt: string;
  groupId: string;
  versionId: string;
};

const CHAT_DOCUMENT_TYPES = [
  "application/pdf",
  "text/plain",
  "text/markdown",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "*/*",
];

function getFileNameFromUri(uri: string, fallback: string): string {
  return extractSafeFileNameFromUri(uri, fallback);
}

function toUserFacingErrorMessage(error: unknown, fallback: string): string {
  const rawMessage = error instanceof Error ? error.message : "";
  if (/database is locked|finalizeAsync|SQLITE_BUSY|cannot rollback/i.test(rawMessage)) {
    return "本地数据库繁忙，已暂停并保护当前状态，请稍后重试";
  }
  return rawMessage || fallback;
}

function describeAttachmentKind(kind: AiComposerAttachment["kind"]): string {
  if (kind === "image") {
    return "图片";
  }
  return "文档";
}

function buildChatMessageContent(
  text: string,
  attachments: AiComposerAttachment[],
): string {
  if (!attachments.length) {
    return text;
  }
  const attachmentLines = attachments.map((attachment) => {
    const type = attachment.mimeType ? `，类型：${attachment.mimeType}` : "";
    return `- ${describeAttachmentKind(attachment.kind)}：${attachment.name}${type}`;
  });
  return [
    text || "请根据以下附件继续对话。",
    "",
    "[附件]",
    ...attachmentLines,
  ].join("\n");
}

function getSelectableMessageContent(
  message: AiMessageWithCitations,
): string {
  const content = message.content || message.errorMessage || "";
  if (message.role !== "user") {
    return content;
  }
  const attachmentMarkerIndex = content.indexOf("\n\n[附件]");
  const visibleContent =
    attachmentMarkerIndex >= 0
      ? content.slice(0, attachmentMarkerIndex)
      : content;
  return visibleContent === "请根据以下附件继续对话。" ? "" : visibleContent;
}

function createOptimisticUserMessage(
  threadId: string,
  userMessageId: string,
  content: string,
  createdAt: string,
  branchRootMessageId: string | null,
  branchVersionIndex: number | null,
  attachments?: AiComposerAttachment[],
  resetContext?: boolean,
): AiMessageWithCitations {
  return {
    attachments: attachments?.map((attachment) => ({
      createdAt,
      documentId: null,
      fileSize: attachment.size ?? null,
      id: attachment.id,
      kind: attachment.kind,
      localUri: attachment.uri,
      messageId: userMessageId,
      mimeType: attachment.mimeType ?? null,
      name: attachment.name,
      threadId,
    })),
    branchRootMessageId,
    branchVersionIndex,
    citations: [],
    completedAt: createdAt,
    continuityImportSessionId: null,
    continuitySyntheticKind: null,
    content,
    createdAt,
    errorMessage: null,
    id: userMessageId,
    messageVersions: [],
    modelId: null,
    modelSnapshotJson: "",
    promptSnapshotJson: resetContext ? JSON.stringify({ resetContext: true }) : "",
    providerId: null,
    reasoningText: null,
    role: 'user',
    status: 'completed',
    threadId,
    updatedAt: createdAt,
    versionIndex: 1,
    versionTotal: 1,
  };
}

function createStreamingAssistantMessage(
  threadId: string,
  assistantMessageId: string,
): AiMessageWithCitations {
  const now = new Date().toISOString();
  return {
    branchRootMessageId: null,
    branchVersionIndex: null,
    citations: [],
    completedAt: null,
    continuityImportSessionId: null,
    continuitySyntheticKind: null,
    content: "",
    createdAt: now,
    errorMessage: null,
    id: assistantMessageId,
    messageVersions: [],
    modelId: null,
    modelSnapshotJson: "",
    promptSnapshotJson: "",
    providerId: null,
    reasoningText: null,
    role: 'assistant',
    status: 'generating',
    threadId,
    updatedAt: now,
    versionIndex: 1,
    versionTotal: 1,
  };
}

function applyStreamingPatchToMessage(
  message: AiMessageWithCitations,
  patch: AiStreamingMessagePatch,
): AiMessageWithCitations {
  return {
    ...message,
    status: patch.status ?? message.status,
    content: patch.content ?? message.content,
    reasoningText:
      patch.reasoningText === undefined
        ? message.reasoningText
        : patch.reasoningText,
    errorMessage:
      patch.errorMessage === undefined
        ? message.errorMessage
        : patch.errorMessage,
    providerId:
      patch.providerId === undefined ? message.providerId : patch.providerId,
    modelId: patch.modelId === undefined ? message.modelId : patch.modelId,
    modelSnapshotJson: patch.modelSnapshotJson ?? message.modelSnapshotJson,
    promptSnapshotJson: patch.promptSnapshotJson ?? message.promptSnapshotJson,
    thinkingEndedAt: patch.thinkingEndedAt === undefined ? message.thinkingEndedAt : patch.thinkingEndedAt,
    createdAt: patch.createdAt ?? message.createdAt,
    completedAt:
      patch.completedAt === undefined ? message.completedAt : patch.completedAt,
    citations: patch.citations ?? message.citations,
    updatedAt: patch.completedAt ?? new Date().toISOString(),
  };
}

function formatDateSeparator(dateKey: string): string {
  if (dateKey === beijingDiaryDate(new Date())) {
    return "今天";
  }
  if (dateKey === beijingDiaryDate(new Date(Date.now() - 24 * 60 * 60 * 1_000))) {
    return "昨天";
  }
  return dateKey;
}

function getAiChatStarterGroup(date = new Date()): { greeting: string; suggestions: readonly string[] } {
  const hour = date.getHours();
  
  if (hour >= 6 && hour < 10) {
    return {
      greeting: "早安，今天也要开开心心呀",
      suggestions: [
        "昨晚做了一个奇怪的梦",
        "今天有什么好建议吗？",
        "给我一句元气满满的鼓励"
      ]
    };
  } else if (hour >= 10 && hour < 12) {
    return {
      greeting: "上午好！在忙些什么呢？",
      suggestions: [
        "刚才发生了一件好玩的事",
        "我来找你吐槽一下",
        "帮我梳理一下现在的思绪"
      ]
    };
  } else if (hour >= 12 && hour < 14) {
    return {
      greeting: "午饭时间到，快来歇一会儿～",
      suggestions: [
        "中午吃点什么好呢？",
        "我好困，给我讲个笑话吧",
        "闲着也是闲着，玩个文字游戏？"
      ]
    };
  } else if (hour >= 14 && hour < 18) {
    return {
      greeting: "下午好，是不是有点犯困了？",
      suggestions: [
        "我有点累了，陪我聊会儿",
        "推荐一首适合现在听的歌",
        "带我出去脑洞大开一下！"
      ]
    };
  } else if (hour >= 18 && hour < 23) {
    return {
      greeting: "终于闲下来了，今天过得怎样？",
      suggestions: [
        "终于可以彻底放松啦！",
        "晚上有什么好玩的计划？",
        "安静地听我说说今天的心事"
      ]
    };
  } else {
    // 23:00 - 05:59
    return {
      greeting: "夜深了，全世界都睡了，我还在。",
      suggestions: [
        "睡不着，陪我聊聊天",
        "忽然想起来一段往事",
        "别说话，快哄我睡觉"
      ]
    };
  }
}

function buildReplyAssistTranscript(
  messages: AiMessageWithCitations[],
): Array<{ role: "user" | "assistant"; content: string }> {
  return messages
    .filter(
      (
        message,
      ): message is AiMessageWithCitations & {
        role: "user" | "assistant";
      } =>
        (message.role === "user" || message.role === "assistant") &&
        message.status !== "generating" &&
        message.content.trim().length > 0,
    )
    .slice(-12)
    .map((message) => ({
      content: message.content.trim(),
      role: message.role,
    }));
}

function canOpenReplyAssist(messages: AiMessageWithCitations[]): boolean {
  const transcript = buildReplyAssistTranscript(messages);
  if (transcript.length === 0) {
    return false;
  }
  return transcript[transcript.length - 1]?.role === "assistant";
}

type ReplyAssistPagesByMode = Record<AiReplyAssistMode, string[][]>;

type ReplyAssistPageIndexByMode = Record<AiReplyAssistMode, number>;

type ReplyAssistRequestSnapshot = {
  branchScopes: AiBranchScope[];
  contextSignature: string;
  threadId: string;
  transcript: Array<{ role: "user" | "assistant"; content: string }>;
};

function createEmptyReplyAssistPagesByMode(): ReplyAssistPagesByMode {
  return {
    long: [],
    short: [],
  };
}

function createEmptyReplyAssistPageIndexByMode(): ReplyAssistPageIndexByMode {
  return {
    long: 0,
    short: 0,
  };
}

function cloneReplyAssistPagesByMode(
  pagesByMode: ReplyAssistPagesByMode,
): ReplyAssistPagesByMode {
  return {
    long: pagesByMode.long.map((page) => [...page]),
    short: pagesByMode.short.map((page) => [...page]),
  };
}

function buildReplyAssistContextSignature(input: {
  threadId: string | null;
  branchScopes: AiBranchScope[];
  visibleMessages: AiMessageWithCitations[];
}): string {
  const branchScopeKey = [...input.branchScopes]
    .sort((left, right) =>
      left.branchRootMessageId.localeCompare(right.branchRootMessageId) ||
      left.branchVersionIndex - right.branchVersionIndex,
    )
    .map(
      (scope) => `${scope.branchRootMessageId}:${scope.branchVersionIndex}`,
    )
    .join("|");
  const transcriptKey = input.visibleMessages
    .filter(
      (message) =>
        (message.role === "user" || message.role === "assistant") &&
        message.status !== "generating" &&
        message.content.trim().length > 0,
    )
    .slice(-12)
    .map(
      (message) =>
        `${message.id}:${message.versionIndex}:${message.role}:${message.content.trim()}`,
    )
    .join("|");
  return [input.threadId ?? "no-thread", branchScopeKey, transcriptKey].join(
    "::",
  );
}

function isReplyAssistAbortError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "AbortError" || /aborted?/i.test(error.message))
  );
}

function messageHasContextTrim(message: AiMessageWithCitations): boolean {
  try {
    const snapshot = message.promptSnapshotJson
      ? JSON.parse(message.promptSnapshotJson)
      : null;
    return Boolean(
      snapshot?.contextTrimmedByBudget ||
      snapshot?.contextTrimmedByCount ||
      snapshot?.contextTrimmed,
    );
  } catch {
    return false;
  }
}

function messageUsesStandaloneAssistantDisplay(message: AiMessageWithCitations): boolean {
  try {
    const snapshot = message.promptSnapshotJson
      ? JSON.parse(message.promptSnapshotJson)
      : null;
    return snapshot?.messageDisplayKind === "standalone_assistant";
  } catch {
    return false;
  }
}

type VisibleMessageItem =
  | { type: "systemTask"; id: string; task: SystemTaskSnapshot; }
  | {
      id: string;
      type: 'message';
      message: AiMessageWithCitations;
      isRoleTransition?: boolean;
      showAvatar: boolean;
      showUserAvatar: boolean;
    }
  | {
      type: "dateSeparator"; id: string; label: string; dateKey: string; } | { type: "systemTaskEnded"; id: string; }
  | {
      type: "streamTailSpacer";
      id: string;
      height: number;
      messageId: string;
    }
  | AiTailMessageSegment
  | AiTailDebtSpacerItem
  | {
      type: "streamTailContinuation";
      id: string;
      group: AiStreamingTailContinuationGroup;
    }
  | {
      type: 'diary';
      id: string;
      diary: RoleDiaryRecord;
      version: RoleDiaryVersionRecord;
      versionIndex: number;
      versionTotal: number;
    }
  | {
      type: 'dream';
      id: string;
      anchorCreatedAt: string;
      dream: DreamRecord;
      versionIndex: number;
      versionTotal: number;
    }
  | {
      type: 'dreamJob';
      id: string;
      job: DreamJobRecord;
    };

type ChatCompanionArtifactPayload =
  | { diary: RoleDiaryRecord; version: RoleDiaryVersionRecord; versionIndex: number; versionTotal: number }
  | { anchorCreatedAt: string; dream: DreamRecord; versionIndex: number; versionTotal: number }
  | DreamJobRecord;

type ActiveStreamingIdentity = AiStreamingMessageIdentity;

type MessageFavoriteIdentity = {
  branchScopes: AiBranchScope[];
  key: string;
  messageVersionIndex?: number;
};

type ReloadMessagesOptions = {
  anchorMessageId?: string;
  branchScopes?: AiBranchScope[];
  forceToLatest?: boolean;
  limitOverride?: number;
};

type ActiveContinuityMilestone = AiThreadContinuityMilestoneRecord & {
  label: string;
  detailLines: string[];
};

function formatMinute(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function continuitySourceLabel(
  sourceKind: AiThreadContinuityMilestoneRecord["sourceKind"],
): string {
  return sourceKind === "pixory_native_markdown"
    ? "Pixory 原生连续性"
    : "外部连续性文档";
}

function continuityReviewLabel(
  reviewGateState: AiThreadContinuityMilestoneRecord["reviewGateState"],
): string {
  if (reviewGateState === "accepted" || reviewGateState === "not_required") {
    return "记忆审读：已通过";
  }
  if (reviewGateState === "failed") {
    return "记忆审读：未通过";
  }
  if (reviewGateState === "pending_review") {
    return "记忆审读：待审读";
  }
  return "记忆审读：不可用";
}

const shouldUseLiveStreamingPatch = (patch: AiStreamingMessagePatch) => {
  return (
    patch.status === "generating" &&
    patch.errorMessage === undefined &&
    patch.providerId === undefined &&
    patch.modelId === undefined &&
    patch.modelSnapshotJson === undefined &&
    patch.promptSnapshotJson === undefined &&
    patch.createdAt === undefined &&
    patch.completedAt === undefined &&
    patch.citations === undefined
  );
};

function findLatestAssistantMessage(
  messages: AiMessageWithCitations[],
): AiMessageWithCitations | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === "assistant") {
      return messages[index];
    }
  }
  return undefined;
}

function findLatestVisibleBranchRootMessageId(
  messages: AiMessageWithCitations[],
): string | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const branchRootMessageId = messages[index]?.branchRootMessageId;
    if (
      typeof branchRootMessageId === "string" &&
      branchRootMessageId.length > 0
    ) {
      return branchRootMessageId;
    }
  }
  return null;
}

function AiChatStarterHints({
  isSystemAssistant,
  onPickSuggestion,
}: {
  isSystemAssistant?: boolean;
  onPickSuggestion: (value: string) => void;
}) {
  if (isSystemAssistant) {
    return (
      <View style={styles.starterWrap}>
        <View style={styles.systemStarterCard}>
          <ExpoImage
            accessibilityLabel="Pixory 系统管家头像"
            contentFit="cover"
            source={AI_SYSTEM_AVATAR}
            style={styles.starterAvatarImage}
          />
          <View style={styles.starterCardHeader}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={styles.starterCardTitle}>Pixory 系统管家</Text>
              <View style={styles.starterSystemBadge}>
                <Text style={styles.starterSystemBadgeText}>系统</Text>
              </View>
            </View>
            <Text style={styles.starterCardSubtitle}>
              系统指令执行、角色卡共创与设置控制
            </Text>
          </View>

          <View style={styles.starterFeatureList}>
            <View style={styles.starterFeatureRow}>
              <Ionicons color={aiLightColors.ink} name="construct-outline" size={16} />
              <Text style={styles.starterFeatureText}>
                支持自然语言下达系统操作指令，零多余寒暄
              </Text>
            </View>
            <View style={styles.starterFeatureRow}>
              <Ionicons color={aiLightColors.ink} name="person-add-outline" size={16} />
              <Text style={styles.starterFeatureText}>
                支持自然对话共创专属 AI 角色卡并存入角色库
              </Text>
            </View>
          </View>

          <View style={styles.starterSuggestions}>
            {['帮我创建一个新角色卡', '切换全局默认模型', '打开角色库', '查看当前系统状态与时间'].map((suggestion) => (
              <Pressable
                accessibilityLabel={suggestion}
                accessibilityRole="button"
                hitSlop={spacing[2]}
                key={suggestion}
                onPress={() => onPickSuggestion(suggestion)}
                style={({ pressed }) => [
                  styles.starterChip,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.starterChipText}>{suggestion}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      </View>
    );
  }

  const starter = getAiChatStarterGroup();
  return (
    <View style={styles.starterWrap}>
      <Text style={styles.starterGreeting}>{starter.greeting}</Text>
      <View style={styles.starterSuggestions}>
        {starter.suggestions.map((suggestion) => (
          <Pressable
            accessibilityRole="button"
            key={suggestion}
            onPress={() => onPickSuggestion(suggestion)}
            style={({ pressed }) => [
              styles.starterChip,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.starterChipText}>{suggestion}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

interface AiChatScreenProps {
  space: PixorySpace;
  contextType: AiContextType;
  contextTitle?: string;
  boundIpId?: number;
  boundKnowledgeBaseId?: string;
  initialAttachments?: AiComposerAttachment[];
  composerEntranceKey?: string;
  composerEntranceReason?: ComposerEntranceReason;
  includeIpDocuments?: boolean;
  modelRefreshKey?: number;
  threadId?: string;
  isFocused?: boolean;
  searchTargetMessageId?: string;
  searchTargetKey?: string;
  searchTargetBranchScopes?: AiBranchScope[];
  branchTreeSelection?: {
    branchRootMessageId: string;
    branchVersionIndex: number;
    selectionMap: Record<string, number>;
  };
  onOpenHistory: () => void;
  onOpenRoleLibrary: () => void;
  onOpenGlobalMaterials: () => void;
  onOpenProviderSettings: () => void;
    onOpenMemoryBoard: (threadId: string) => void;
    onOpenBranchTree: (threadId: string) => void;
    onOpenChatSearch: (threadId: string) => void;
    onOpenThreadMaterials: (threadId: string) => void;
    onOpenInnerLife: (threadId: string) => void;
    onOpenCompanionRuntime: (threadId: string) => void;
    onCurrentThreadDeleted: (threadId: string) => void;
  onOpenDiary: (diaryId: string, versionId?: string) => void;
  onOpenDream: (dreamId: string) => void;
  onStartChatWithRole?: (roleCardId: string) => Promise<void> | void;
  onNewChat: () => void;
  onNavigateToGlobalRoute?: (route: string, params: Record<string, string | number>) => void;
  onNavigateToCreateIp?: () => void;
  onNavigateToImportImages?: (ipId: number) => void;
  onNavigateToStorageUsage?: () => void;
  onNavigateToTrash?: () => void;
  onNavigateToIpDetail?: (ipId: number) => void;
  onNavigateToPersonalSpaceLock?: () => boolean | void;
  canLockPersonalSpace?: () => boolean;
  onOpenThread: (thread: AiThreadHistoryItem) => void;
  onOpenSource: (
    documentId: string,
    title: string,
    locator?: AiDocumentReaderLocator,
  ) => void;
  onOpenIpSource: (ipId: number, locator?: Record<string, unknown>) => void;
  onOpenImageSource: (imageId: number) => void;
  onThreadReady?: (threadId: string) => void;
  onThreadTitleChange?: (title: string) => void;
}

const AiChatMessageListFooter = memo(function AiChatMessageListFooter({
  thinkingAnchorSpacerHeight,
  errorBannerMessage,
  onRetryFooter,
  hasEarlierMessages,
  isLoadingEarlier = false,
  onLoadEarlierMessages,
}: {
  thinkingAnchorSpacerHeight: number;
  errorBannerMessage: string | null;
  onRetryFooter?: () => void;
  hasEarlierMessages: boolean;
  isLoadingEarlier?: boolean;
  onLoadEarlierMessages: () => void;
}) {
  return (
    <>
      {thinkingAnchorSpacerHeight > 0 ? (
        <View style={{ height: thinkingAnchorSpacerHeight }} />
      ) : null}
      {errorBannerMessage ? (
        <AiChatErrorBanner
          message={errorBannerMessage}
          onRetry={onRetryFooter}
        />
      ) : null}
      {hasEarlierMessages ? (
        <Pressable
          accessibilityLabel={isLoadingEarlier ? "正在加载更早消息" : "加载更早消息"}
          accessibilityRole="button"
          accessibilityState={{ busy: isLoadingEarlier, disabled: isLoadingEarlier }}
          disabled={isLoadingEarlier}
          hitSlop={spacing[2]}
          onPress={onLoadEarlierMessages}
          style={({ pressed }) => [
            styles.loadEarlierButton,
            isLoadingEarlier && styles.pressed,
            pressed && !isLoadingEarlier && styles.pressed,
          ]}
        >
          {isLoadingEarlier ? (
            <ActivityIndicator color={aiLightColors.muted} size="small" />
          ) : (
            <Ionicons
              color={aiLightColors.muted}
              name="chevron-up"
              size={15}
            />
          )}
          <Text style={styles.loadEarlierText}>
            {isLoadingEarlier ? "正在加载更早消息..." : "加载更早消息"}
          </Text>
        </Pressable>
      ) : null}
    </>
  );
});

const AiChatSystemTaskHeader = memo(function AiChatSystemTaskHeader({
  visible,
  onContinue,
}: {
  visible: boolean;
  onContinue: () => void;
}) {
  if (!visible) return null;
  return (
    <View style={styles.systemTaskEndedRow}>
      <Text style={styles.systemTaskEndedMutedText}>任务已结束</Text>
      <Pressable
        accessibilityLabel="继续任务"
        accessibilityRole="button"
        hitSlop={spacing[2]}
        onPress={onContinue}
        style={({ pressed }) => [
          styles.systemTaskEndedAction,
          pressed && styles.pressed,
        ]}
      >
        <Text style={styles.systemTaskEndedActionText}>[继续任务]</Text>
      </Pressable>
    </View>
  );
});

export function AiChatScreen({
  space,
  contextType,
  contextTitle,
  boundIpId,
  boundKnowledgeBaseId,
  initialAttachments,
  composerEntranceKey,
  composerEntranceReason = "replace_current",
  includeIpDocuments = false,
  modelRefreshKey,
  threadId,
  isFocused,
  searchTargetMessageId,
  searchTargetKey,
  searchTargetBranchScopes,
  branchTreeSelection,
  onOpenHistory,
  onOpenRoleLibrary,
  onOpenGlobalMaterials,
  onOpenProviderSettings,
    onOpenMemoryBoard,
    onOpenBranchTree,
    onOpenChatSearch,
    onOpenThreadMaterials,
    onOpenInnerLife,
    onOpenCompanionRuntime,
    onCurrentThreadDeleted,
  onOpenDiary,
  onOpenDream,
  onStartChatWithRole,
  onNewChat,
  onNavigateToGlobalRoute,
  onNavigateToCreateIp,
  onNavigateToImportImages,
  onNavigateToStorageUsage,
  onNavigateToTrash,
  onNavigateToIpDetail,
  onNavigateToPersonalSpaceLock,
  canLockPersonalSpace,
  onOpenThread,
  onOpenSource,
  onOpenIpSource,
  onOpenImageSource,
  onThreadReady,
  onThreadTitleChange,
}: AiChatScreenProps) {
  const insets = useSafeAreaInsets();
  const isSystemAssistant = threadId === SYSTEM_ASSISTANT_THREAD_ID;
  const isSystemAssistantRef = useRef(isSystemAssistant);
  isSystemAssistantRef.current = isSystemAssistant;

  const initialBottomInsetRef = useRef(insets.bottom);
  const { showToast, showUndoSnackbar } = useToast();
  const [pinnedDocumentIds, setPinnedDocumentIds] = useState<Set<string>>(() => new Set());
  const [inKbDocumentIds, setInKbDocumentIds] = useState<Set<string>>(() => new Set());
  const [injectedDocumentIds, setInjectedDocumentIds] = useState<Set<string>>(() => new Set());
  const [documentCharCounts, setDocumentCharCounts] = useState<Record<string, number>>({});
  const [overflowModalVisible, setOverflowModalVisible] = useState(false);
  const [overflowIncomingDoc, setOverflowIncomingDoc] = useState<InjectedDocumentItem | null>(null);
  const [overflowCurrentInjectedDocs, setOverflowCurrentInjectedDocs] = useState<InjectedDocumentItem[]>([]);
  const [pinningDocumentId, setPinningDocumentId] = useState<string | null>(null);
  const [activeDocAction, setActiveDocAction] = useState<{ documentId: string; title: string } | null>(null);
  const statusBarHeight =
    Platform.OS === "android"
      ? Math.max(StatusBar.currentHeight ?? 0, insets.top)
      : insets.top;
  const resolvedContextTitle =
    contextTitle ??
    (contextType === "ip"
      ? "IP 对话"
      : contextType === "knowledge_base"
        ? "知识库对话"
        : "普通聊天");
  const messageListRef = useRef<FlatList<VisibleMessageItem> | null>(null);
  const pendingBranchTreeScrollMessageIdRef = useRef<string | null>(null);
  const pendingSearchScrollMessageIdRef = useRef<string | null>(null);
  const pendingReplyTargetScrollMessageIdRef = useRef<string | null>(null);
  const appliedBranchTreeSelectionKeyRef = useRef<string | null>(null);
  const appliedSearchTargetKeyRef = useRef<string | null>(null);
  const activeMessageBranchScopesRef = useRef<AiBranchScope[] | undefined>(
    undefined,
  );
  const selectedVersionByMessageIdRef = useRef<Record<string, number>>({});

  const [nowForSystemTask, setNowForSystemTask] = useState(() => Date.now());
  const [systemTaskContinuedTime, setSystemTaskContinuedTime] = useState<number>(0);
  
  useEffect(() => {
    if (!isSystemAssistant || !isFocused) return;
    setNowForSystemTask(Date.now());
    const interval = setInterval(() => setNowForSystemTask(Date.now()), 15000);
    return () => clearInterval(interval);
  }, [isFocused, isSystemAssistant]);

  useEffect(() => {
    void prewarmDefaultAiConnection(space, null, threadId ?? activeThreadIdRef.current);
  }, [space, threadId]);


  const spaceRef = useRef(space);
  spaceRef.current = space;
  const isPushScaleSidebarRef = useRef(true);
  const isMultiSelectModeRef = useRef(false);
  const isComposerGestureActiveRef = useRef(false);
  const isTaskCardInteractionActiveRef = useRef(false);
  const nestedHorizontalGestureIdsRef = useRef(new Set<string>());

  // Right-swipe opens the left record drawer; left-swipe opens the right config drawer (classic mode; push_scale is handled interactively by AiPushScaleDrawerStage).
  const swipeDrawerPanResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_evt, gs) =>
        !isPushScaleSidebarRef.current &&
        !isMultiSelectModeRef.current &&
        !isComposerGestureActiveRef.current &&
        !isTaskCardInteractionActiveRef.current &&
        nestedHorizontalGestureIdsRef.current.size === 0 &&
        Math.abs(gs.dx) > DRAWER_SWIPE_ACTIVATION_DISTANCE &&
        Math.abs(gs.dx) > Math.abs(gs.dy) * DRAWER_SWIPE_HORIZONTAL_RATIO,
      onPanResponderRelease: (_evt, gs) => {
        // Right swipe → left record drawer
        if (
          gs.dx > DRAWER_SWIPE_RELEASE_DISTANCE ||
          (gs.dx > DRAWER_SWIPE_ACTIVATION_DISTANCE && gs.vx > 0.18)
        ) {
          setRecordDrawerVisible(true);
          return;
        }
        // Left swipe → right config drawer
        if (
          gs.dx < -DRAWER_SWIPE_RELEASE_DISTANCE ||
          (gs.dx < -DRAWER_SWIPE_ACTIVATION_DISTANCE && gs.vx < -0.18)
        ) {
          if (activeThreadIdRef.current !== 'pixory-system-assistant') {
            if (activeThreadIdRef.current) {
              prefetchBranchTree({ space, threadId: activeThreadIdRef.current });
            }
            setConfigDrawerVisible(true);
          }
        }
      },
    }),
  ).current;

  const olderMessageCursorRef = useRef<AiMessagePageCursor | null>(null);
  const userScrolledAwayFromBottomRef = useRef(false);
  const bottomLockedRef = useRef(true);
  const isUserDraggingRef = useRef(false);
  const isTouchActiveRef = useRef(false);
  const isMomentumScrollingRef = useRef(false);
  const [dynamicDecelerationRate, setDynamicDecelerationRate] = useState<number | 'normal' | 'fast'>(
    Platform.OS === 'android' ? 0.995 : 'normal',
  );
  const dragStartYRef = useRef<number>(0);
  const dragStartTimeRef = useRef<number>(0);
  const lastFlingReleaseTimeRef = useRef<number>(0);
  const wasCruisingAtDragStartRef = useRef<boolean>(false);
  const isNearBottomRef = useRef(true);
  const escapedFromLockRef = useRef(false);
  const lastUserScrollAtRef = useRef(0);
  const showScrollToLatestRef = useRef(false);
  const messageScrollOffsetRef = useRef(0);
  const messageTouchStartYRef = useRef<number | null>(null);
  const messageTouchDirectionRef =
    useRef<ScrollToLatestGestureDirection>('undetermined');
  const lastExplicitGestureDirectionRef =
    useRef<ScrollToLatestGestureDirection>('undetermined');
  const streamingReadBufferActiveRef = useRef(false);
  const bufferedStreamingPatchRef = useRef<AiStreamingMessagePatch | null>(
    null,
  );
  const pendingFinalReloadRef = useRef(false);
  const pendingFinalStreamingIdentityRef =
    useRef<ActiveStreamingIdentity | null>(null);
  const hasBufferedStreamingUpdateRef = useRef(false);
  const frozenStreamingMessageByIdRef = useRef(
    new Map<string, AiMessageWithCitations>(),
  );
  const frozenVisibleCharsByMessageIdRef = useRef(new Map<string, number>());
  const frozenAgentRunByMessageIdRef = useRef(
    new Map<string, AgentRunSnapshot | null>(),
  );
  const stableRenderKeyByMessageIdRef = useRef(new Map<string, string>());
  const optimisticPlaceholderIdsRef = useRef(new Set<string>());
  const messagesRef = useRef<AiMessageWithCitations[]>([]);
  const messageIndexByIdRef = useRef(new Map<string, number>());
  const visibleMessagesRef = useRef<AiMessageWithCitations[]>([]);
  const replyAssistAbortControllersRef = useRef(new Set<AbortController>());
  const replyAssistCacheRef = useRef(new Map<string, ReplyAssistPagesByMode>());
  const replyAssistContextSignatureRef = useRef<string | null>(null);
  const replyAssistInFlightRef = useRef(new Map<string, Promise<string[]>>());
  const replyAssistSessionIdRef = useRef(0);
  const replyAssistWarmupTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const replyAssistBackgroundPrefetchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const inlineEditSafeVisibleMessageIdsRef = useRef(new Set<string>());
  const inlineEditViewabilityConfigRef = useRef({
    itemVisiblePercentThreshold: 82,
  });
  const streamingTailViewabilityConfigRef = useRef({
    viewAreaCoveragePercentThreshold: 0.1,
  });
  const userScrollIdleTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const shrinkSettlementTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const reconcileRetainTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const reconcileAnimationFrameRef = useRef<number | null>(null);
  const liveStreamingRestoreAnimationFrameRef = useRef<number | null>(null);
  const reconcileForceRenderRef = useRef(false);
  const reconcileAllowFollowLatestRef = useRef(false);
  const reconcileReasonRef = useRef<string | null>(null);
  const allowFullShrinkSettlementRef = useRef(false);
  const pendingStreamingTailCommitRef = useRef(false);
  const commitStreamingTailIfStableRef = useRef<() => boolean>(() => false);
  const visibleStreamingTailMessageIdsRef = useRef(new Set<string>());
  const messageContentHeightRef = useRef(0);
  const blankScreenSinceRef = useRef<number | null>(null);
  const blankIncidentFingerprintRef = useRef<string | null>(null);
  const recordBlankScreenIncidentIfNeeded = () => {
    const threadId = activeThreadIdRef.current;
    if (!threadId || !isMessageListReady || isInitialMessageLoading) return;
    const visibleMessageIds = new Set([
      ...inlineEditSafeVisibleMessageIdsRef.current,
      ...visibleStreamingTailMessageIdsRef.current,
    ]);
    const visibleItemCount = visibleMessageIds.size;
    const suspect = shouldSuspectBlankScreen({
      dataCount: messagesRef.current.length,
      visibleItemCount,
      mountedItemCount: visibleItemCount,
      contentHeight: messageContentHeightRef.current,
      generating,
      uiCommitAgeMs: Date.now() - lastStreamingUiCommitAtRef.current,
      threadMatch: activeThreadIdRef.current === threadId,
    });
    if (!suspect) {
      blankScreenSinceRef.current = null;
      blankIncidentFingerprintRef.current = null;
      return;
    }
    const now = Date.now();
    blankScreenSinceRef.current ??= now;
    if (now - blankScreenSinceRef.current < 250) return;
    const generationId = activeStreamingIdentityRef.current?.generationId ?? 'none';
    const fingerprint = 'blank_screen:' + threadId + ':' + generationId;
    if (blankIncidentFingerprintRef.current === fingerprint) return;
    blankIncidentFingerprintRef.current = fingerprint;
    recordDiagnosticIncident({
      id: fingerprint + ':' + now,
      space,
      incidentType: 'blank_screen_suspected',
      severity: 'error',
      fingerprint,
      occurredAtUtc: new Date(now).toISOString(),
      traceId: diagnosticTraceIdRef.current,
      threadIdHash: hashPromptCacheText(`${space}:thread:${threadId}`),
      generationId: activeStreamingIdentityRef.current?.generationId,
      payload: {
        metrics: { dataCount: messagesRef.current.length, visibleItemCount, contentHeight: messageContentHeightRef.current, viewportHeight: messageViewportHeightRef.current },
        state: { generating, removeClippedSubviews: tailListRemoveClippedSubviews },
        anomalies: ['blank_screen_suspected'],
      },
    });
  };
  // prettier-ignore
  const handleInlineEditViewableItemsChangedRef = useRef(({ viewableItems }: { viewableItems: ViewToken<VisibleMessageItem>[] }) => {
      const nextVisibleMessageIds = new Set(
        viewableItems
          .filter((item) => item.isViewable && item.item?.id)
          .map((item) => item.item.id),
      );
      inlineEditSafeVisibleMessageIdsRef.current = nextVisibleMessageIds;
      const pendingSearchMessageId = pendingSearchScrollMessageIdRef.current;
      if (
        pendingSearchMessageId &&
        nextVisibleMessageIds.has(pendingSearchMessageId)
      ) {
        pendingSearchScrollMessageIdRef.current = null;
        clearSearchScrollTimeouts();
      }
      const pendingReplyTargetMessageId =
        pendingReplyTargetScrollMessageIdRef.current;
      if (
        pendingReplyTargetMessageId &&
        nextVisibleMessageIds.has(pendingReplyTargetMessageId)
      ) {
        pendingReplyTargetScrollMessageIdRef.current = null;
        clearReplyTargetVisibilityTimeouts();
      }
    },
  );
  // Keep replay visibility independent from the stricter inline-edit threshold.
  const handleStreamingTailViewableItemsChangedRef = useRef(({ viewableItems }: { viewableItems: ViewToken<VisibleMessageItem>[] }) => {
      const nextVisibleMessageIds = new Set<string>();
      viewableItems.forEach((token) => {
        if (!token.isViewable) {
          return;
        }
        const item = token.item;
        if (item.type === "message") {
          nextVisibleMessageIds.add(item.message.id);
        } else if (item.type === "messageSegment" || item.type === "tailDebtSpacer") {
          nextVisibleMessageIds.add(item.messageId);
        } else if (item.type === "streamTailContinuation") {
          nextVisibleMessageIds.add(item.group.messageId);
        } else if (item.type === "streamTailSpacer" && item.messageId) {
          nextVisibleMessageIds.add(item.messageId);
        }
      });
      visibleStreamingTailMessageIdsRef.current = nextVisibleMessageIds;
      recordBlankScreenIncidentIfNeeded();
      commitStreamingTailIfStableRef.current();
    },
  );
  const viewabilityConfigCallbackPairsRef = useRef([
    {
      onViewableItemsChanged: handleInlineEditViewableItemsChangedRef.current,
      viewabilityConfig: inlineEditViewabilityConfigRef.current,
    },
    {
      onViewableItemsChanged: handleStreamingTailViewableItemsChangedRef.current,
      viewabilityConfig: streamingTailViewabilityConfigRef.current,
    },
  ]);
  const isLoadingEarlierRef = useRef(false);
  const displayTitleRef = useRef(resolvedContextTitle);
  const activeThreadIdRef = useRef<string | null>(threadId ?? null);
  const diagnosticTraceIdRef = useRef(`chat-screen-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const chatPageLoadStartedAtRef = useRef(Date.now());
  const chatFirstLayoutKeyRef = useRef<string | null>(null);
  const streamDiagnosticWindowRef = useRef({ generationId: "", recordedAt: 0, answerChars: 0, reasoningChars: 0 });
  const latestRequestRef = useRef({
    avatar: 0,
    continuity: 0,
    memory: 0,
    messages: 0,
    model: 0,
    title: 0,
  });
  const screenMountedRef = useRef(true);
  const appActiveRef = useRef(AppState.currentState === "active");
  const generationSubscriptionRef = useRef<(() => void) | null>(null);
  const generationStateRef = useRef<AiGenerationState | null>(null);
  const lastStreamingUiCommitAtRef = useRef(Date.now());
  const activeStreamGenerationRef = useRef(0);
  const activeStreamingIdentityRef = useRef<ActiveStreamingIdentity | null>(
    null,
  );
  const thinkingExpectedByMessageIdRef = useRef(new Map<string, boolean>());
  const generationBusyRef = useRef(false);
  const generationActionTokenRef = useRef(0);
  const newChatFeedbackTimeoutRef = useRef<ReturnType<
    typeof setTimeout
  > | null>(null);
  const composerFocusVisibilityTimeoutsRef = useRef<
    Array<ReturnType<typeof setTimeout>>
  >([]);
  const latestJumpTimeoutsRef = useRef<Array<ReturnType<typeof setTimeout>>>(
    [],
  );
  const branchTreeScrollTimeoutsRef = useRef<
    Array<ReturnType<typeof setTimeout>>
  >([]);
  const searchScrollTimeoutsRef = useRef<Array<ReturnType<typeof setTimeout>>>(
    [],
  );
  const searchHighlightTimeoutRef = useRef<ReturnType<
    typeof setTimeout
  > | null>(null);
  const inlineEditVisibilityTimeoutsRef = useRef<
    Array<ReturnType<typeof setTimeout>>
  >([]);
  const replyTargetVisibilityTimeoutsRef = useRef<
    Array<ReturnType<typeof setTimeout>>
  >([]);
  const voiceResetTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const voiceSessionActiveRef = useRef(false);
  const voiceCancelledRef = useRef(false);
  const voiceSessionTokenRef = useRef(0);
  const voiceStopRequestedRef = useRef(false);
  const thinkingExpandedByMessageIdRef = useRef(new Map<string, boolean>());
  const playedComposerEntranceKeysRef = useRef(new Set<string>());
  const previousComposerEntranceKeyRef = useRef<string | undefined>(undefined);
  const composerEntranceRunRef = useRef<ComposerEntranceRun | null>(null);
  const shouldPrimeComposerEntrance = shouldStartComposerEntrance({
    nextRouteKey: composerEntranceKey,
    playedRouteKeys: playedComposerEntranceKeysRef.current,
    previousRouteKey: previousComposerEntranceKeyRef.current,
    reason: composerEntranceReason,
  });
  const composerEntranceProgress = useRef(
    new Animated.Value(shouldPrimeComposerEntrance ? 0 : 1),
  ).current;
  const [activeThreadId, setActiveThreadId] = useState<string | null>(
    threadId ?? null,
  );
  const [threadBoundIpId, setThreadBoundIpId] = useState<number | null>(
    boundIpId ?? null,
  );
  const [isIpPickerOpen, setIsIpPickerOpen] = useState(false);
  const effectiveIpId = boundIpId ?? threadBoundIpId;

  useEffect(() => {
    if (boundIpId != null) {
      setThreadBoundIpId(boundIpId);
      return;
    }
    if (!activeThreadId) {
      setThreadBoundIpId(null);
      return;
    }
    let active = true;
    void runWithDatabaseSpace(space, (db) =>
      aiThreadRepository.findThreadById(db, activeThreadId),
    )
      .then((thread) => {
        if (active) {
          setThreadBoundIpId(thread?.boundIpId ?? null);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [activeThreadId, boundIpId, space]);
  const [messages, setMessages] = useState<AiMessageWithCitations[]>([]);
  const [roleDiaries, setRoleDiaries] = useState<RoleDiaryRecord[]>([]);
  const [diaryVersionsById, setDiaryVersionsById] = useState<
    Record<string, RoleDiaryVersionRecord[]>
  >({});
  const activeDiaryRoleCardIdRef = useRef<string | null>(null);
  const [roleDreams, setRoleDreams] = useState<DreamRecord[]>([]);
  const [dreamVersionsByGroupId, setDreamVersionsByGroupId] = useState<
    Record<string, DreamRecord[]>
  >({});
  const [selectedArtifactVersionByGroupId, setSelectedArtifactVersionByGroupId] =
    useState<Record<string, string>>({});
  const regeneratedArtifactGroupIdsRef = useRef(new Set<string>());
  const pendingDreamRegenerationBaseVersionByGroupIdRef = useRef(new Map<string, string>());
  const [roleDreamJobs, setRoleDreamJobs] = useState<DreamJobRecord[]>([]);
  const [regeneratingDreamGroupIds, setRegeneratingDreamGroupIds] = useState<Set<string>>(new Set());
  const [dreamNotice, setDreamNotice] = useState<DreamRuntimeNotice | null>(null);
  const dismissPendingManualDreamConfirmation = useCallback((targetThreadId?: string | null) => {
    const threadId = targetThreadId ?? activeThreadIdRef.current;
    if (!threadId) return;
    setDreamNotice((previous) => (previous?.type === 'manual_confirmation' ? null : previous));
    clearDreamRuntimeNotice(threadId, 'manual_confirmation');
  }, []);
  const [diaryManualHint, setDiaryManualHint] = useState(false);
  const [diaryCommandHint, setDiaryCommandHint] = useState(false);
  const [diaryGenerationStatus, setDiaryGenerationStatus] = useState<
    'generating' | { message: string; state: 'failed' } | null
  >(null);
  const [activeVoicePlaybackId, setActiveVoicePlaybackId] = useState<string | null>(
    () => voiceService.getPlaybackState().activeId
  );
  const [synthesizingVoiceMessageId, setSynthesizingVoiceMessageId] = useState<string | null>(null);
  const [voiceNoticeDialog, setVoiceNoticeDialog] = useState<{
    visible: boolean;
    title: string;
    message: string;
  }>({
    visible: false,
    title: '',
    message: '',
  });

  useEffect(() => {
    const unsub = voiceService.subscribe((state) => {
      setActiveVoicePlaybackId(state.isPlaying ? state.activeId : null);
    });
    return () => {
      unsub();
      void voiceService.stop();
    };
  }, []);

  useEffect(() => {
    void voiceService.stop();
  }, [activeThreadId]);
  const diaryGenerationJobRef = useRef<Promise<void> | null>(null);
  const [streamingTailVersion, forceUpdateTailState] = useReducer(
    (x) => x + 1,
    0,
  );
  const initialMessageViewportHeight = Dimensions.get("window").height;
  const streamingTailStateRef = useRef<AiStreamingTailState>(
    createEmptyStreamingTailState(),
  );
  const maxTailReservedHeightRef = useRef<number>(0);
  const maxTailReservedHeightMessageIdRef = useRef<string | null>(null);
  const messageViewportHeightRef = useRef(initialMessageViewportHeight);
  const nativeMessageScrollOffsetRef = useRef(0);
  const thinkingHeaderReadingRef = useRef<string | null>(null);
  const previousMessageScrollOffsetRef = useRef(0);
  const scrollingTowardLatestRef = useRef(true);
  const tailViewportPolicyRef = useRef<StreamingTailViewportPolicy>(
    deriveStreamingTailViewportPolicy({
      scrollOffset: 0,
      scrollingTowardLatest: true,
      totalReservedHeight: 0,
      viewportHeight: initialMessageViewportHeight,
    }),
  );
  const [tailViewportPolicy, setTailViewportPolicy] =
    useState<StreamingTailViewportPolicy>(tailViewportPolicyRef.current);
  const [replyAssistVisible, setReplyAssistVisible] = useState(false);
  const [replyAssistMode, setReplyAssistMode] =
    useState<AiReplyAssistMode>("short");
  const [replyAssistPagesByMode, setReplyAssistPagesByMode] = useState<
    ReplyAssistPagesByMode
  >(createEmptyReplyAssistPagesByMode);
  const [replyAssistPageIndexByMode, setReplyAssistPageIndexByMode] = useState<
    ReplyAssistPageIndexByMode
  >(createEmptyReplyAssistPageIndexByMode);
  const [replyAssistLoading, setReplyAssistLoading] = useState(false);
  const [replyAssistError, setReplyAssistError] = useState<string | null>(null);
  const updateStreamingLockStateSnapshot = useCallback((offsetY: number) => {
    const atBottom = offsetY <= MESSAGE_STREAM_FOLLOW_THRESHOLD;
    const nearBottom = offsetY <= STICK_TO_BOTTOM_OFFSET_PX;
    if (!hasPendingStreamingReadBuffer() && !thinkingHeaderReadingRef.current) {
      bottomLockedRef.current = atBottom;
    } else if (!atBottom) {
      bottomLockedRef.current = false;
    }
    isNearBottomRef.current = atBottom || (nearBottom && messageTouchDirectionRef.current !== 'away_from_latest');
    escapedFromLockRef.current = !atBottom;
    streamingTailPerfDebug.recordLockState({
      atBottom,
      escapedFromLock: escapedFromLockRef.current,
      nearBottom: isNearBottomRef.current,
      });
  }, []);

  const syncTailViewportPolicy = useCallback((occupiedTailHeight: number) => {
    const nextPolicy = deriveStreamingTailViewportPolicy({
      scrollOffset: messageScrollOffsetRef.current,
      scrollingTowardLatest: scrollingTowardLatestRef.current,
      totalReservedHeight: occupiedTailHeight,
      viewportHeight: messageViewportHeightRef.current,
    });
    const currentPolicy = tailViewportPolicyRef.current;
    const changed =
      currentPolicy.hotZone !== nextPolicy.hotZone ||
      currentPolicy.prePromotionHeight !== nextPolicy.prePromotionHeight ||
      currentPolicy.targetDetachedFps !== nextPolicy.targetDetachedFps ||
      currentPolicy.shouldRelaxClipping !== nextPolicy.shouldRelaxClipping ||
      currentPolicy.shouldExpandRenderWindow !==
        nextPolicy.shouldExpandRenderWindow;
    tailViewportPolicyRef.current = nextPolicy;
    if (changed) {
      setTailViewportPolicy(nextPolicy);
    }
    return nextPolicy;
  }, []);

  const syncTailViewportPolicyForCurrentTailState = useCallback(() => {
    const tailState = streamingTailStateRef.current;
    if (tailState.status === "idle") {
      return syncTailViewportPolicy(0);
    }
    return syncTailViewportPolicy(
      calculateEffectiveTotalReservedHeight(
        tailState,
        ACTIVE_DETACHED_TAIL_LANES,
      ),
    );
  }, [syncTailViewportPolicy]);

  const recomputeVisibleStreamingTailForCurrentScroll = useCallback(
    (options?: { forceRender?: boolean }) => {
      const tailState = streamingTailStateRef.current;
      if (tailState.status === "idle") {
        syncTailViewportPolicy(0);
        return;
      }

      const thinkingDefaultExpanded = false;
      const isExpanded =
        !isSystemAssistantRef.current &&
        (tailState.messageId
          ? (thinkingExpandedByMessageIdRef.current.get(tailState.messageId) ??
              thinkingDefaultExpanded)
          : thinkingDefaultExpanded);

      const activeLanes = ACTIVE_DETACHED_TAIL_LANES;
      const effectiveReservedHeight = calculateEffectiveTotalReservedHeight(
        tailState,
        activeLanes,
      );

      let reservedHeight = effectiveReservedHeight;
      if (!isExpanded) {
        maxTailReservedHeightMessageIdRef.current = tailState.messageId;
        maxTailReservedHeightRef.current = effectiveReservedHeight;
      } else if (
        tailState.messageId === maxTailReservedHeightMessageIdRef.current
      ) {
        reservedHeight = Math.max(
          maxTailReservedHeightRef.current,
          effectiveReservedHeight,
        );
        maxTailReservedHeightRef.current = reservedHeight;
      } else {
        maxTailReservedHeightMessageIdRef.current = tailState.messageId;
        maxTailReservedHeightRef.current = effectiveReservedHeight;
      }

      const tailViewportPolicy = syncTailViewportPolicy(reservedHeight);
      const visibleTailHeight = Math.max(
        0,
        reservedHeight - messageScrollOffsetRef.current,
      );
      const nextTailState = promoteStreamingTailBlocks({
        activeLanes,
        previous: tailState,
        replayHorizonHeight:
          visibleTailHeight + tailViewportPolicy.prePromotionHeight,
      });

      if (nextTailState !== tailState) {
        streamingTailStateRef.current = nextTailState;
        forceUpdateTailState();
      } else if (options?.forceRender) {
        forceUpdateTailState();
      }
    },
    [syncTailViewportPolicy],
  );

  const maybeSettleStreamingTailShrinkDebt = useCallback(
    (reason: string) => {
      const tailState = streamingTailStateRef.current;
      if (
        tailState.status === "idle" ||
        !tailState.debtPayoffEligible ||
        tailState.pendingShrinkHeight <= 0 ||
        tailState.shrinkStableSince == null
      ) {
        return;
      }
      if (Date.now() - tailState.shrinkStableSince < SHRINK_STABLE_DELAY_MS) {
        return;
      }
      const settleAllBlocks =
        allowFullShrinkSettlementRef.current ||
        reason === "return-to-latest" ||
        (bottomLockedRef.current && !hasPendingStreamingReadBuffer());
      const payoffSafe = shouldPayoffDebt({
        debtHeight: tailState.pendingShrinkHeight,
        isAtBottom: bottomLockedRef.current,
        isListIdle: !isUserDraggingRef.current,
        isMvcpCompensatedSide: false,
        isSpacerOffscreen:
          allowFullShrinkSettlementRef.current ||
          reason === "return-to-latest",
      });
      if (!payoffSafe) {
        return;
      }
      const nextTailState = settleStreamingTailShrinkDebt({
        canApplyBlock: (block) =>
          settleAllBlocks ||
          tailState.promotedBlockIds.has(block.blockId),
        previous: tailState,
      });
      allowFullShrinkSettlementRef.current = false;
      if (nextTailState !== tailState) {
        streamingTailStateRef.current = nextTailState;
        forceUpdateTailState();
      }
    },
    [],
  );

  const scheduleStreamingTailReconcile = useCallback(
    (
      reason: string,
      options?: {
        allowFollowLatest?: boolean;
        forceRender?: boolean;
        retainWindow?: boolean;
      },
    ) => {
      reconcileReasonRef.current = reason;
      reconcileForceRenderRef.current =
        reconcileForceRenderRef.current || Boolean(options?.forceRender);
      reconcileAllowFollowLatestRef.current =
        reconcileAllowFollowLatestRef.current ||
        Boolean(options?.allowFollowLatest);

      if (reconcileRetainTimeoutRef.current) {
        clearTimeout(reconcileRetainTimeoutRef.current);
        reconcileRetainTimeoutRef.current = null;
      }
      if (options?.retainWindow) {
        reconcileRetainTimeoutRef.current = setTimeout(() => {
          reconcileRetainTimeoutRef.current = null;
          scheduleStreamingTailReconcile(`${reason}:retained`, {
            allowFollowLatest: options.allowFollowLatest,
          });
        }, RETAIN_RECONCILE_WINDOW_MS);
      }

      if (reconcileAnimationFrameRef.current != null) {
        return;
      }
      reconcileAnimationFrameRef.current = requestAnimationFrame(() => {
        reconcileAnimationFrameRef.current = null;
        const now = Date.now();
        if (
          isUserDraggingRef.current &&
          now - lastUserScrollAtRef.current < USER_SCROLL_IDLE_TIMEOUT_MS &&
          tailViewportPolicyRef.current.hotZone === "cold"
        ) {
          return;
        }

        streamingTailPerfDebug.incrementReconcileCount();
        recomputeVisibleStreamingTailForCurrentScroll({
          forceRender: reconcileForceRenderRef.current,
        });
        maybeSettleStreamingTailShrinkDebt(
          reconcileReasonRef.current ?? reason,
        );
        commitStreamingTailIfStableRef.current();

        if (
          reconcileAllowFollowLatestRef.current &&
          !isTouchActiveRef.current &&
          !isUserDraggingRef.current &&
          !isMomentumScrollingRef.current &&
          !thinkingHeaderReadingRef.current &&
          !userScrolledAwayFromBottomRef.current &&
          messageScrollOffsetRef.current <= MESSAGE_STREAM_FOLLOW_THRESHOLD &&
          (bottomLockedRef.current || isNearBottomRef.current) &&
          !hasPendingStreamingReadBuffer()
        ) {
          followLatestMessage(false);
        }

        reconcileAllowFollowLatestRef.current = false;
        reconcileForceRenderRef.current = false;
      });
    },
    [maybeSettleStreamingTailShrinkDebt, recomputeVisibleStreamingTailForCurrentScroll],
  );

  const scheduleShrinkDebtSettlementCheck = useCallback(() => {
    if (shrinkSettlementTimeoutRef.current) {
      clearTimeout(shrinkSettlementTimeoutRef.current);
    }
    shrinkSettlementTimeoutRef.current = setTimeout(() => {
      shrinkSettlementTimeoutRef.current = null;
      scheduleStreamingTailReconcile("shrink-settle");
    }, SHRINK_DEBOUNCE_MS);
  }, [scheduleStreamingTailReconcile]);

  const handleMeasuredTailBlock = useCallback(
    (blockId: string, measuredHeight: number) => {
      const tailState = streamingTailStateRef.current;
      if (tailState.status === "idle") return;
      const nextTailState = updateStreamingTailBlockMeasurement({
        blockId,
        measuredAt: Date.now(),
        measuredHeight,
        previous: tailState,
      });
      if (nextTailState !== tailState) {
        streamingTailStateRef.current = nextTailState;
        forceUpdateTailState();
        scheduleShrinkDebtSettlementCheck();
        scheduleStreamingTailReconcile("measured-block", {
          allowFollowLatest: bottomLockedRef.current || isNearBottomRef.current,
          retainWindow: true,
        });
      }
    },
    [scheduleShrinkDebtSettlementCheck, scheduleStreamingTailReconcile],
  );

  function resetStreamingTailOccupancy() {
    maxTailReservedHeightRef.current = 0;
    maxTailReservedHeightMessageIdRef.current = null;
    allowFullShrinkSettlementRef.current = false;
    syncTailViewportPolicy(0);

    if (streamingTailStateRef.current.status !== "idle") {
      streamingTailStateRef.current = createEmptyStreamingTailState();
      forceUpdateTailState();
    }
  }

  useEffect(() => {
    return () => {
      abortReplyAssistRequest();
      if (replyAssistWarmupTimeoutRef.current) {
        clearTimeout(replyAssistWarmupTimeoutRef.current);
      }
      if (replyAssistBackgroundPrefetchTimeoutRef.current) {
        clearTimeout(replyAssistBackgroundPrefetchTimeoutRef.current);
      }
      if (userScrollIdleTimeoutRef.current) {
        clearTimeout(userScrollIdleTimeoutRef.current);
      }
      if (shrinkSettlementTimeoutRef.current) {
        clearTimeout(shrinkSettlementTimeoutRef.current);
      }
      if (reconcileRetainTimeoutRef.current) {
        clearTimeout(reconcileRetainTimeoutRef.current);
      }
      if (reconcileAnimationFrameRef.current != null) {
        cancelAnimationFrame(reconcileAnimationFrameRef.current);
      }
      if (liveStreamingRestoreAnimationFrameRef.current != null) {
        cancelAnimationFrame(liveStreamingRestoreAnimationFrameRef.current);
      }
    };
  }, []);

  function getMessageItemIdAtIndex(index: number): string | null {
    const item = invertedMessageItems[index];
    return item?.type === "message" ? item.message.id : null;
  }

  const [hasEarlierMessages, setHasEarlierMessages] = useState(false);
  const [isLoadingEarlier, setIsLoadingEarlier] = useState(false);
  const [hasBufferedScrollUpdates, setHasBufferedScrollUpdates] = useState(false);
  const [inlineErrorBannerHeight, setInlineErrorBannerHeight] = useState(0);
  const [composerText, setComposerText] = useState("");
  const [generating, setGenerating] = useState(false);
  const [isInitialMessageLoading, setIsInitialMessageLoading] = useState(true);
  const [isMessageListReady, setIsMessageListReady] = useState(false);
  const [showDelayedSkeleton, setShowDelayedSkeleton] = useState(false);
  const [appIsActive, setAppIsActive] = useState(AppState.currentState === "active");
  const [composerClearSignal, setComposerClearSignal] = useState(0);
  const locallyCreatedThreadIdRef = useRef<string | null>(null);
  const suppressNextAppStateReloadRef = useRef(false);

  const [showSweep, setShowSweep] = useState(true);

  useEffect(() => {
    if (!isInitialMessageLoading) {
      const timer = setTimeout(() => setShowSweep(false), 500);
      return () => clearTimeout(timer);
    } else {
      setShowSweep(true);
    }
  }, [isInitialMessageLoading]);

  useEffect(() => {
    if (isMessageListReady || !isInitialMessageLoading) {
      setShowDelayedSkeleton(false);
      return;
    }
    const timer = setTimeout(() => {
      if (screenMountedRef.current) {
        setShowDelayedSkeleton(true);
      }
    }, 120);
    return () => clearTimeout(timer);
  }, [isInitialMessageLoading, isMessageListReady]);

  useEffect(() => {
    if (!isInitialMessageLoading && !isMessageListReady) {
      const timer = setTimeout(() => {
        if (screenMountedRef.current) {
          if (!pendingSearchScrollMessageIdRef.current) {
            messageListRef.current?.scrollToOffset({ animated: false, offset: 0 });
          }
          setIsMessageListReady(true);
        }
      }, 50);
      return () => clearTimeout(timer);
    }
  }, [isInitialMessageLoading, isMessageListReady]);
  const [singleBubbleTailReplayEnabled] = useState(
    getAiTailReplaySingleBubbleEnabled,
  );

  useEffect(() => {
    void refreshAiTailReplaySingleBubbleEnabled();
  }, []);

  const [activeAssistantId, setActiveAssistantId] = useState<string | null>(
    null,
  );
  const activeAssistantIdRef = useRef<string | null>(null);
  useEffect(() => {
    activeAssistantIdRef.current = activeAssistantId;
  }, [activeAssistantId]);

  const [sandboxViewerState, setSandboxViewerState] = useState<{
    visible: boolean;
    code: string;
    language?: string;
    title?: string;
    artifactId?: string;
    messageId?: string;
    cspPolicy?: string;
    initialTab?: 'preview' | 'code';
  } | null>(null);

  const [docViewerState, setDocViewerState] = useState<{
    visible: boolean;
    title?: string;
    uri?: string;
    content?: string | Uint8Array;
    mode?: 'clean' | 'diff';
  } | null>(null);

  const [activeTweakArtifact, setActiveTweakArtifact] = useState<{
    id: string;
    title: string;
    code: string;
    language?: string;
    version?: number;
    messageId?: string;
  } | null>(null);
  const activeTweakArtifactRef = useRef(activeTweakArtifact);
  useEffect(() => {
    activeTweakArtifactRef.current = activeTweakArtifact;
  }, [activeTweakArtifact]);

  const handleOpenSandbox = useCallback(
    (params: { code: string; language?: string; title?: string; artifactId?: string; messageId?: string; cspPolicy?: string; initialTab?: 'preview' | 'code' }) => {
      const artId = params.artifactId || (params.messageId ? `art_${params.messageId.slice(0, 12)}` : `art_${Date.now().toString(36)}`);
      setSandboxViewerState({
        visible: true,
        code: params.code,
        language: params.language,
        title: params.title || extractArtifactTitle(params.code, params.language),
        artifactId: artId,
        messageId: params.messageId,
        cspPolicy: params.cspPolicy,
        initialTab: params.initialTab,
      });
    },
    []
  );

  const handleToggleKnowledgeBase = useCallback(
    async (documentId: string, _title: string) => {
      const currentThreadId = activeThreadId ?? threadId ?? '';
      const isCurrentlyInKb = inKbDocumentIds.has(documentId);
      try {
        setPinningDocumentId(documentId);
        if (isCurrentlyInKb) {
          await removeDocumentFromKnowledgeBase({ space, documentId, threadId: currentThreadId });
          setInKbDocumentIds((prev) => {
            const next = new Set(prev);
            next.delete(documentId);
            return next;
          });
          setInjectedDocumentIds((prev) => {
            const next = new Set(prev);
            next.delete(documentId);
            return next;
          });
          setPinnedDocumentIds((prev) => {
            const next = new Set(prev);
            next.delete(documentId);
            return next;
          });
          showUndoSnackbar({
            message: '已从资料库移出',
            undoLabel: '撤销',
            durationMs: 5000,
            onUndo: () => {
              void (async () => {
                try {
                  const res = await addDocumentToKnowledgeBase({ space, documentId, threadId: currentThreadId || undefined });
                  setInKbDocumentIds((prev) => new Set([...prev, documentId]));
                  setPinnedDocumentIds((prev) => new Set([...prev, documentId]));
                  showToast(`已恢复纳入资料库「${res.knowledgeBaseName}」`);
                } catch {
                  showToast('恢复失败');
                }
              })();
            },
          });
        } else {
          const result = await addDocumentToKnowledgeBase({
            space,
            documentId,
            threadId: currentThreadId || undefined,
          });
          setInKbDocumentIds((prev) => new Set([...prev, documentId]));
          setPinnedDocumentIds((prev) => new Set([...prev, documentId]));
          showUndoSnackbar({
            message: `已纳入资料库「${result.knowledgeBaseName}」`,
            undoLabel: '撤销',
            durationMs: 5000,
            onUndo: () => {
              void (async () => {
                try {
                  await removeDocumentFromKnowledgeBase({ space, documentId, threadId: currentThreadId });
                  setInKbDocumentIds((prev) => {
                    const next = new Set(prev);
                    next.delete(documentId);
                    return next;
                  });
                  setInjectedDocumentIds((prev) => {
                    const next = new Set(prev);
                    next.delete(documentId);
                    return next;
                  });
                  setPinnedDocumentIds((prev) => {
                    const next = new Set(prev);
                    next.delete(documentId);
                    return next;
                  });
                  showToast('已撤销纳入资料库');
                } catch {
                  showToast('撤销失败');
                }
              })();
            },
          });
        }
      } catch (error) {
        showToast(error instanceof Error ? error.message : '操作失败');
      } finally {
        setPinningDocumentId(null);
      }
    },
    [space, threadId, activeThreadId, inKbDocumentIds, showToast, showUndoSnackbar]
  );

  const handleToggleContextInject = useCallback(
    async (documentId: string, _title: string) => {
      const currentThreadId = activeThreadId ?? threadId ?? '';
      if (!currentThreadId) {
        showToast('请先发送消息建立会话');
        return;
      }
      const isCurrentlyInjected = injectedDocumentIds.has(documentId);
      try {
        setPinningDocumentId(documentId);
        if (isCurrentlyInjected) {
          await removeDocumentFromContext({ space, documentId, threadId: currentThreadId });
          setInjectedDocumentIds((prev) => {
            const next = new Set(prev);
            next.delete(documentId);
            return next;
          });
          showToast('已取消原文注入（已释放上下文配额，保留在资料库中）');
        } else {
          const result = await injectDocumentToContext({
            space,
            documentId,
            threadId: currentThreadId,
          });
          if (result.success) {
            setInjectedDocumentIds((prev) => new Set([...prev, documentId]));
            setInKbDocumentIds((prev) => new Set([...prev, documentId]));
            setPinnedDocumentIds((prev) => new Set([...prev, documentId]));
            showToast('已原文注入上下文');
          } else if (result.reason === 'too_large') {
            showToast(`文档超过 ${result.limit} 字符，无法全文常驻，已自动走资料库`);
          } else if (result.reason === 'overflow') {
            setOverflowIncomingDoc(result.incomingDoc);
            setOverflowCurrentInjectedDocs(result.currentInjectedDocs);
            setOverflowModalVisible(true);
          }
        }
      } catch (error) {
        showToast(error instanceof Error ? error.message : '操作失败');
      } finally {
        setPinningDocumentId(null);
      }
    },
    [space, threadId, activeThreadId, injectedDocumentIds, showToast]
  );

  const handleConfirmOverflowReplace = useCallback(
    async (removeDocumentIds: string[]) => {
      if (!overflowIncomingDoc) return;
      const currentThreadId = activeThreadId ?? threadId ?? '';
      await replaceInjectedDocuments({
        space,
        threadId: currentThreadId,
        removeDocumentIds,
        addDocumentId: overflowIncomingDoc.id,
      });
      setInjectedDocumentIds((prev) => {
        const next = new Set(prev);
        for (const rid of removeDocumentIds) next.delete(rid);
        next.add(overflowIncomingDoc.id);
        return next;
      });
      setInKbDocumentIds((prev) => new Set([...prev, overflowIncomingDoc.id]));
      setPinnedDocumentIds((prev) => new Set([...prev, overflowIncomingDoc.id]));
      showToast('已更新注入上下文');
    },
    [space, threadId, activeThreadId, overflowIncomingDoc, showToast]
  );

  const handlePinDocument = handleToggleKnowledgeBase;
  const handleUnpinDocument = handleToggleKnowledgeBase;

  const handleOpenDocumentActionSheet = useCallback((documentId: string, title: string) => {
    setActiveDocAction({ documentId, title });
  }, []);

  const handleUnpinActiveDoc = useCallback(async () => {
    if (!activeDocAction) return;
    const { documentId } = activeDocAction;
    const currentThreadId = activeThreadId ?? threadId ?? '';
    try {
      await removeDocumentFromKnowledgeBase({ space, documentId, threadId: currentThreadId });
      setInKbDocumentIds((prev) => {
        const next = new Set(prev);
        next.delete(documentId);
        return next;
      });
      setInjectedDocumentIds((prev) => {
        const next = new Set(prev);
        next.delete(documentId);
        return next;
      });
      setPinnedDocumentIds((prev) => {
        const next = new Set(prev);
        next.delete(documentId);
        return next;
      });
      showToast('已从资料库移出（还原为临时文档）');
    } catch {
      showToast('移出失败');
    } finally {
      setActiveDocAction(null);
    }
  }, [activeDocAction, space, threadId, activeThreadId, showToast]);

  // 提取消息中的文档 ID 集合键，避免流式打字期间因消息文本刷新频繁触发数据库同步
  const messageDocIdsKey = useMemo(() => {
    const ids: string[] = [];
    for (const msg of messages) {
      if (msg.attachments) {
        for (const att of msg.attachments) {
          if (att.kind === 'document' && att.documentId) {
            ids.push(att.documentId);
          }
        }
      }
    }
    return ids.sort().join(',');
  }, [messages]);

  // 从 SQLite 同步消息附件中已纳入资料库与原文注入的文档状态
  useEffect(() => {
    if (!messageDocIdsKey) return;
    const docIds = messageDocIdsKey.split(',').filter(Boolean);
    if (docIds.length === 0) return;

    let cancelled = false;
    const currentThreadId = activeThreadId ?? threadId ?? '';
    void runWithDatabaseSpace(space, async (db) => {
      try {
        const uniqueDocIds = Array.from(new Set(docIds));
        const placeholders = uniqueDocIds.map(() => '?').join(', ');
        const rows = await db.getAllAsync<{ id: string }>(
          `SELECT id FROM ai_documents WHERE id IN (${placeholders}) AND ownerType = 'knowledge_base' AND space = ?`,
          [...uniqueDocIds, space]
        );
        if (!cancelled && rows.length > 0) {
          setInKbDocumentIds((prev) => {
            const next = new Set(prev);
            for (const r of rows) next.add(r.id);
            return next;
          });
          setPinnedDocumentIds((prev) => {
            const next = new Set(prev);
            for (const r of rows) next.add(r.id);
            return next;
          });
        }

        const counts: Record<string, number> = {};
        for (const dId of uniqueDocIds) {
          counts[dId] = await getDocumentCharCount(db, space, dId);
        }
        if (!cancelled) {
          setDocumentCharCounts((prev) => ({ ...prev, ...counts }));
        }

        if (currentThreadId) {
          const injectedResult = await listInjectedDocuments({ space, threadId: currentThreadId });
          if (!cancelled) {
            setInjectedDocumentIds(new Set(injectedResult.items.map((i) => i.id)));
          }
        }
      } catch {
        // 静默容错
      }
    });
    return () => {
      cancelled = true;
    };
  }, [messageDocIdsKey, space, activeThreadId, threadId]);

  const docActionItems: AppActionSheetItem[] = useMemo(() => {
    if (!activeDocAction) return [];
    return [
      {
        key: 'view_doc',
        label: '查看完整文档',
        icon: 'document-text-outline',
        onPress: () => {
          const doc = activeDocAction;
          setActiveDocAction(null);
          onOpenSource(doc.documentId, doc.title);
        },
      },
      {
        key: 'unpin_doc',
        label: '从资料库移出（还原为临时文档）',
        icon: 'trash-outline',
        danger: true,
        onPress: () => {
          void handleUnpinActiveDoc();
        },
      },
    ];
  }, [activeDocAction, onOpenSource, handleUnpinActiveDoc]);

  const handleRequestTweak = useCallback(
    (params: { code: string; language?: string; title?: string; messageId?: string }) => {
      const artId = params.messageId ? `art_${params.messageId.slice(0, 12)}` : `art_${Date.now().toString(36)}`;
      const artTitle = params.title || extractArtifactTitle(params.code, params.language);
      setActiveTweakArtifact({
        id: artId,
        title: artTitle,
        code: params.code,
        language: params.language,
        version: 1,
        messageId: params.messageId,
      });
    },
    []
  );

  const handleRequestAiFix = useCallback(
    (errorReport: string) => {
      if (sandboxViewerState) {
        setActiveTweakArtifact({
          id: sandboxViewerState.artifactId || `art_${Date.now().toString(36)}`,
          title: sandboxViewerState.title || '交互式沙箱',
          code: sandboxViewerState.code,
          language: sandboxViewerState.language,
          version: 1,
          messageId: sandboxViewerState.messageId,
        });
        setComposerText(`运行报错了，请帮我修复一下：\n${errorReport}`);
      }
    },
    [sandboxViewerState]
  );

  const reconcileActiveTweakPatch = useCallback(() => {
    if (activeTweakArtifactRef.current) {
      const currentTweak = activeTweakArtifactRef.current;
      const currentMessages = messagesRef.current;
      const lastAssistant = [...currentMessages].reverse().find((m) => m.role === 'assistant');
      if (lastAssistant?.content && lastAssistant.content.includes('<<<<<<< SEARCH')) {
        const patchResult = applySearchReplacePatch(currentTweak.code, lastAssistant.content);
        if (patchResult.success) {
          const nextVer = (currentTweak.version || 1) + 1;
          const updatedArtifact = {
            ...currentTweak,
            code: patchResult.result,
            version: nextVer,
          };
          setActiveTweakArtifact(updatedArtifact);
          setSandboxViewerState((cur) => {
            if (cur && cur.visible) {
              return {
                ...cur,
                code: patchResult.result,
                title: `${currentTweak.title} v${nextVer}`,
              };
            }
            return cur;
          });
        }
      }
    }
  }, []);

  const draftThreadKey = threadId ?? "new_chat";
  const isComposerDraftLoadedRef = useRef(false);
  const isAttachmentDraftLoadedRef = useRef(false);

  useEffect(() => {
    isComposerDraftLoadedRef.current = false;
    isAttachmentDraftLoadedRef.current = false;
    setComposerText("");
    setAssistantReplyTarget(null);
    setQuotedReply(null);
    let isMounted = true;
    void Promise.all([
      getComposerDraft(draftThreadKey),
      getComposerAttachmentDraft(draftThreadKey),
    ]).then(([draft, attachmentDraft]) => {
      if (!isMounted) return;
      isComposerDraftLoadedRef.current = true;
      isAttachmentDraftLoadedRef.current = true;
      if (draft) {
        setComposerText(draft);
      }
      if (attachmentDraft.length > 0 && !appliedInitialAttachmentsKeyRef.current) {
        setPendingAttachments(attachmentDraft);
      } else if (!initialAttachments || initialAttachments.length === 0) {
        setPendingAttachments([]);
      }
    });
    return () => {
      isMounted = false;
    };
  }, [draftThreadKey]);

  useEffect(() => {
    if (!isComposerDraftLoadedRef.current) return;
    const timeout = setTimeout(() => {
      if (isComposerDraftLoadedRef.current) {
        void setComposerDraft(draftThreadKey, composerText);
      }
    }, 500);
    return () => clearTimeout(timeout);
  }, [composerText, draftThreadKey]);
  const [editingUserMessageId, setEditingUserMessageId] = useState<
    string | null
  >(null);
  const [editingUserMessageInitialDraft, setEditingUserMessageInitialDraft] = useState<
    string | null
  >(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [messageLoadError, setMessageLoadError] = useState<string | null>(null);
  const [pendingAttachments, setPendingAttachments] = useState<
    AiComposerAttachment[]
  >([]);
  const [quotedReply, setQuotedReply] = useState<{
    messageId: string;
    speakerLabel: string;
    excerpt: string;
  } | null>(null);
  const [quickModelSheetState, setQuickModelSheetState] = useState<{
    visible: boolean;
    mode: 'switch' | 'regenerate';
    targetMessageId?: string | null;
  }>({ visible: false, mode: 'switch', targetMessageId: null });
  const [regenerateOptionsMessageId, setRegenerateOptionsMessageId] = useState<string | null>(null);
  const [shareCardMessages, setShareCardMessages] = useState<AiMessageWithCitations[] | null>(null);
  const [croppingAttachment, setCroppingAttachment] = useState<{
    id: string;
    uri: string;
  } | null>(null);
  const previewIsPendingAttachmentsRef = useRef(false);
  const [composerDismissPopoverSignal, setComposerDismissPopoverSignal] = useState(0);

  useEffect(() => {
    if (!isAttachmentDraftLoadedRef.current) return;
    const timeout = setTimeout(() => {
      if (isAttachmentDraftLoadedRef.current) {
        void setComposerAttachmentDraft(draftThreadKey, pendingAttachments);
      }
    }, 350);
    return () => clearTimeout(timeout);
  }, [draftThreadKey, pendingAttachments]);
  const appliedInitialAttachmentsKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!initialAttachments || initialAttachments.length === 0) {
      return;
    }
    const applyKey = `${composerEntranceKey ?? 'default'}:${initialAttachments.map((item) => item.id).join(',')}`;
    if (appliedInitialAttachmentsKeyRef.current === applyKey) {
      return;
    }
    appliedInitialAttachmentsKeyRef.current = applyKey;
    setPendingAttachments((current) => {
      const existingIds = new Set(current.map((item) => item.id));
      const next = [...current];
      for (const item of initialAttachments) {
        if (!existingIds.has(item.id)) {
          next.push(item);
        }
      }
      return next.slice(0, 6);
    });
  }, [composerEntranceKey, initialAttachments]);
  const [assistantReplyTarget, setAssistantReplyTarget] = useState<{
    messageId: string;
  } | null>(null);
  const [pendingMessageActionId, setPendingMessageActionId] = useState<
    string | null
  >(null);
  const [favoriteStateByKey, setFavoriteStateByKey] = useState<
    Record<string, boolean>
  >({});
  const [messageContextMenuState, setMessageContextMenuState] =
    useState<MessageContextMenuState | null>(null);
  const [isMultiSelectMode, setIsMultiSelectMode] = useState(false);
  isMultiSelectModeRef.current = isMultiSelectMode;
  const [selectedMessageIds, setSelectedMessageIds] = useState<Set<string>>(new Set());
  const lastSelectedMessageIdRef = useRef<string | null>(null);

  const resetMultiSelectState = useCallback(() => {
    lastSelectedMessageIdRef.current = null;
    setIsMultiSelectMode(false);
    setSelectedMessageIds(new Set());
  }, []);

  useEffect(() => {
    if (!isMultiSelectMode) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      resetMultiSelectState();
      return true;
    });
    return () => sub.remove();
  }, [isMultiSelectMode, resetMultiSelectState]);

  const toggleMultiSelectMessage = useCallback((messageId: string) => {
    setSelectedMessageIds((current) => {
      const next = new Set(current);
      if (next.has(messageId)) {
        next.delete(messageId);
        if (lastSelectedMessageIdRef.current === messageId) {
          lastSelectedMessageIdRef.current = null;
        }
      } else {
        next.add(messageId);
        lastSelectedMessageIdRef.current = messageId;
      }
      return next;
    });
  }, []);

  const selectMultiSelectRangeTo = useCallback(
    (targetMessageId: string) => {
      const anchorId = lastSelectedMessageIdRef.current;
      const list = visibleMessagesRef.current;
      if (!anchorId || anchorId === targetMessageId) {
        toggleMultiSelectMessage(targetMessageId);
        return;
      }
      const anchorIndex = list.findIndex((m) => m.id === anchorId);
      const targetIndex = list.findIndex((m) => m.id === targetMessageId);
      if (anchorIndex < 0 || targetIndex < 0) {
        toggleMultiSelectMessage(targetMessageId);
        return;
      }
      const start = Math.min(anchorIndex, targetIndex);
      const end = Math.max(anchorIndex, targetIndex);
      const rangeIds = list
        .slice(start, end + 1)
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .map((m) => m.id);
      if (rangeIds.length === 0) {
        return;
      }
      lastSelectedMessageIdRef.current = targetMessageId;
      setSelectedMessageIds((current) => {
        const next = new Set(current);
        for (const id of rangeIds) {
          next.add(id);
        }
        return next;
      });
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      if (Platform.OS === 'android') {
        ToastAndroid.show(`已连选 ${rangeIds.length} 条消息`, ToastAndroid.SHORT);
      }
    },
    [toggleMultiSelectMessage],
  );
  const [artifactContextMenuState, setArtifactContextMenuState] =
    useState<ArtifactContextMenuState | null>(null);
  const [artifactActionPending, setArtifactActionPending] = useState(false);
  const [messageTextSelectionContent, setMessageTextSelectionContent] = useState<{
    messageId: string; content: string; role: string;
  } | null>(null);
  const [previewImageState, setPreviewImageState] = useState<ChatImageViewerState | null>(null);
  const [favoritePendingByKey, setFavoritePendingByKey] = useState<
    Record<string, boolean>
  >({});
  const [selectedVersionByMessageId, setSelectedVersionByMessageId] = useState<
    Record<string, number>
  >({});
  const [persistedCurrentBranchScopes, setPersistedCurrentBranchScopes] =
    useState<AiBranchScope[]>([]);
  const [modelLabel, setModelLabel] = useState("");
  const [modelIconBrand, setModelIconBrand] =
    useState<AiModelIconBrand>("default");
  const [displayTitle, setDisplayTitle] = useState(resolvedContextTitle);
  const [participantAppearance, setParticipantAppearance] = useState({
    assistantAvatarEnabled: false,
    assistantAvatarUri: null as string | null,
    assistantName: null as string | null,
    userAvatarEnabled: DEFAULT_AI_USER_AVATAR_ENABLED,
    userAvatarUri: null as string | null,
    userNickname: null as string | null,
  });
  const [memoryCaptures, setMemoryCaptures] = useState<
    MemoryCaptureNoticeItem[]
  >([]);
  const stt = useSpeechToText({
    space,
    onTextChange: (next) => {
      setComposerText(next);
      if (typeof next === 'string' && next.trim()) {
        setErrorMessage(null);
      }
    },
  });
  const [voiceMode, setVoiceMode] = useState<'on_device' | 'system' | null>(null);
  const [showScrollToLatest, setShowScrollToLatest] = useState(false);
  const [composerPanelHeight, setComposerPanelHeight] = useState(0);
  const [composerShellHeight, setComposerShellHeight] = useState(0);
  const [recentThreads, setRecentThreads] = useState<AiThreadHistoryItem[]>([]);
  const [newChatFeedbackVisible, setNewChatFeedbackVisible] = useState(false);
  const [recordDrawerVisible, setRecordDrawerVisible] = useState(false);
  const [configDrawerVisible, setConfigDrawerVisible] = useState(false);
  const [agentDrawerVisible, setAgentDrawerVisible] = useState(false);
  const [agentEnabled, setAgentEnabled] = useState(true);
  const [agentPlugins, setAgentPlugins] = useState<RegisteredPluginInfo[]>([]);
  const [webSearchEnabled, setWebSearchEnabled] = useState(() =>
    getCachedAiWebSearchDefaultEnabled(space),
  );
  const webSearchEnabledRef = useRef(webSearchEnabled);
  webSearchEnabledRef.current = webSearchEnabled;

  useEffect(() => {
    let cancelled = false;
    const targetThreadId = activeThreadId ?? threadId ?? null;
    if (!targetThreadId) {
      const cached = getCachedAiWebSearchDefaultEnabled(space);
      webSearchEnabledRef.current = cached;
      setWebSearchEnabled(cached);
      void runWithDatabaseSpace(space, (db) =>
        settingsRepository.getAiWebSearchDefaultEnabled(db),
      )
        .then((val) => {
          if (cancelled) return;
          webSearchEnabledRef.current = val;
          setWebSearchEnabled(val);
        })
        .catch(() => undefined);
      return () => {
        cancelled = true;
      };
    }
    void runWithDatabaseSpace(space, (db) =>
      aiThreadRepository.findThreadById(db, targetThreadId),
    )
      .then((found) => {
        if (cancelled) return;
        const nextVal = found ? found.webSearchEnabled : getCachedAiWebSearchDefaultEnabled(space);
        webSearchEnabledRef.current = nextVal;
        setWebSearchEnabled(nextVal);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [activeThreadId, space, threadId]);

  const handleToggleWebSearch = useCallback(() => {
    const next = !webSearchEnabledRef.current;
    webSearchEnabledRef.current = next;
    setWebSearchEnabled(next);
    setAiWebSearchDefaultEnabledPreference(space, next);
    const targetThreadId = activeThreadIdRef.current;
    if (targetThreadId) {
      void runWithDatabaseSpace(space, (db) =>
        aiThreadRepository.updateThread(db, targetThreadId, {
          webSearchEnabled: next,
        }),
      ).catch(() => undefined);
    }
  }, [space]);
  const [pendingExternalCitation, setPendingExternalCitation] = useState<{
    citation: AgentCitation;
    host: string;
  } | null>(null);
  const [localCitationPreview, setLocalCitationPreview] = useState<AgentCitation | null>(null);
  const [sourcesSheetState, setSourcesSheetState] = useState<{
    visible: boolean;
    citations: AgentCitation[];
    initialCitationId?: string | null;
  }>({ visible: false, citations: [], initialCitationId: null });
  const [inspectedStep, setInspectedStep] = useState<AgentStep | null>(null);
  const [inspectedStepContext, setInspectedStepContext] = useState<{
    messageId: string;
    runId?: string;
    versionIndex?: number | null;
  } | null>(null);
  const [inspectedStepCitations, setInspectedStepCitations] = useState<AgentCitation[] | undefined>(undefined);
  const [activeApprovalRequest, setActiveApprovalRequest] = useState<AgentApprovalRequest | null>(null);
  const dismissedApprovalIdsRef = useRef<Set<string>>(new Set());
  const [thinkingAnchorSpacerHeight, setThinkingAnchorSpacerHeight] = useState(0);
  const thinkingAnchorSpacerRef = useRef(0);
  const committedSpacerHeightRef = useRef(0);
  const lastContentSizeHeightRef = useRef(0);
  const uncommittedLayoutDeltaRef = useRef(0);
  const pendingThinkingAnchorOffsetRef = useRef<number | null>(null);

  useEffect(() => {
    setActiveApprovalRequest(null);
    dismissedApprovalIdsRef.current.clear();
    thinkingAnchorSpacerRef.current = 0;
    committedSpacerHeightRef.current = 0;
    lastContentSizeHeightRef.current = 0;
    uncommittedLayoutDeltaRef.current = 0;
    pendingThinkingAnchorOffsetRef.current = null;
    setThinkingAnchorSpacerHeight(0);
  }, [activeThreadId]);

  const handleInspectAgentStep = useCallback(
    (step: AgentStep, targetMessage?: AiMessageWithCitations) => {
      setInspectedStep(step);
      const stepVersionIndex = targetMessage
        ? (targetMessage.versionIndex ?? targetMessage.branchVersionIndex ?? null)
        : null;
      const snap = targetMessage
        ? getAgentRunSnapshot(
            space,
            targetMessage.id,
            stepVersionIndex,
          )
        : null;
      setInspectedStepContext(
        targetMessage
          ? {
              messageId: targetMessage.id,
              runId: snap?.id,
              versionIndex: stepVersionIndex,
            }
          : null,
      );
      const fallbackList: AgentCitation[] | undefined =
        step.citations?.length
          ? step.citations
          : snap?.citations?.length
            ? snap.citations
            : targetMessage?.citations?.map((c) => ({
                id: c.id,
                sourceType: 'web' as const,
                url: typeof c.locator?.url === 'string' ? c.locator.url : '',
                title: c.label || (typeof c.locator?.title === 'string' ? c.locator.title : ''),
                snippet: typeof c.locator?.snippet === 'string' ? c.locator.snippet : undefined,
                siteName: typeof c.locator?.siteName === 'string' ? c.locator.siteName : undefined,
              }));
      setInspectedStepCitations(fallbackList);
    },
    [space],
  );
  const [agentNoticeDialog, setAgentNoticeDialog] = useState<{
    title: string;
    message: string;
  } | null>(null);
  const currentQueueThreadId = activeThreadId ?? threadId;
  const agentQueue = useAgentQueue(space, currentQueueThreadId);
  const userStoppedGenerationRef = useRef(false);
  const wasGeneratingQueueRef = useRef(false);
  const handleComposerGestureActiveChange = useCallback((active: boolean) => {
    isComposerGestureActiveRef.current = active;
  }, []);
  const handleSystemTaskCardInteractionChange = useCallback((active: boolean) => {
    isTaskCardInteractionActiveRef.current = active;
  }, []);
  const handleHorizontalGestureActiveChange = useCallback(
    (gestureId: string, active: boolean) => {
      if (active) {
        nestedHorizontalGestureIdsRef.current.add(gestureId);
      } else {
        nestedHorizontalGestureIdsRef.current.delete(gestureId);
      }
    },
    [],
  );
  const handleComposerTypingStart = useCallback(() => {
    void prewarmDefaultAiConnection(space, null, activeThreadIdRef.current);
  }, [space]);
  const [sidebarStyleMode] = useAiSidebarStylePreference(space);
  const [sidebarSpatialPreset] = useAiSidebarSpatialPresetPreference(space);
  const isPushScaleSidebar = sidebarStyleMode === 'push_scale';
  isPushScaleSidebarRef.current = isPushScaleSidebar;
  // ── 新手引导状态 ──
  const [guideStep, setGuideStep] = useState<AiChatGuideStep | null>(null);
  const [settingsButtonRect, setSettingsButtonRect] = useState<GuideHighlightRect | null>(null);
  // 是否在首条 AI 回复后显示无 Key 提示（仅本 session 内）
  const [showNoKeyBanner, setShowNoKeyBanner] = useState(false);
  const noKeyBannerShownRef = useRef(false);

  const [searchHighlightMessageId, setSearchHighlightMessageId] = useState<
    string | null
  >(null);
  const [continuityMilestones, setContinuityMilestones] = useState<
    AiThreadContinuityMilestoneRecord[]
  >([]);
  const editingUserMessageIdRef = useRef<string | null>(null);
  const thinking = generating;
  const inlineEditingActive = Boolean(editingUserMessageId);
  // composerEntranceStyle left empty – outer panel stays transparent and floats cleanly.
  const composerEntranceStyle = {};
  const latestAssistantMessage = useMemo(
    () => findLatestAssistantMessage(messages),
    [messages],
  );
  const diarySessionStartedAtRef = useRef(new Date().toISOString());

  const reloadRoleDiaries = useCallback(async () => {
    const targetThreadId = activeThreadIdRef.current;
    if (!targetThreadId) {
      activeDiaryRoleCardIdRef.current = null;
      setRoleDiaries([]);
      setDiaryVersionsById({});
      return;
    }
    const diaryState = await runWithDatabaseSpace(space, async (db) => {
      const thread = await aiThreadRepository.findThreadById(db, targetThreadId);
      if (!thread?.roleCardId) return { groups: [], roleCardId: null };
      const groups = await diaryRepository.listVersionGroupsForRole(db, thread.roleCardId);
      const hiddenGroupIds = await companionArtifactChatStateRepository.listHiddenGroupIds(db, targetThreadId, 'diary');
      return {
        groups: groups.filter((group) => !hiddenGroupIds.has(group.diary.id)),
        roleCardId: thread.roleCardId,
      };
    });
    if (screenMountedRef.current && targetThreadId === activeThreadIdRef.current) {
      activeDiaryRoleCardIdRef.current = diaryState.roleCardId;
      setRoleDiaries(diaryState.groups.map((group) => group.diary));
      setDiaryVersionsById(Object.fromEntries(
        diaryState.groups.map((group) => [group.diary.id, group.versions]),
      ));
      setSelectedArtifactVersionByGroupId((previous) => {
        const next = { ...previous };
        for (const group of diaryState.groups) {
          const currentVersionId = group.diary.currentVersionId ?? group.versions.at(-1)?.id;
          if (!currentVersionId) continue;
          if (regeneratedArtifactGroupIdsRef.current.delete(group.diary.id) || !group.versions.some((version) => version.id === next[group.diary.id])) {
            next[group.diary.id] = currentVersionId;
          }
        }
        return next;
      });
    }
  }, [space]);

  useEffect(() => subscribeDiaryRuntimeNotices((notice) => {
    if (notice.space !== space || notice.roleCardId !== activeDiaryRoleCardIdRef.current) return;
    void reloadRoleDiaries();
  }), [reloadRoleDiaries, space]);

  const reloadRoleDreams = useCallback(async () => {
    const targetThreadId = activeThreadIdRef.current;
    if (!targetThreadId) { setRoleDreams([]); setDreamVersionsByGroupId({}); setRoleDreamJobs([]); setRegeneratingDreamGroupIds(new Set()); return; }
    const { groups, jobs, regeneratingGroupIds } = await runWithDatabaseSpace(space, async (db) => {
      const thread = await aiThreadRepository.findThreadById(db, targetThreadId);
      if (!thread?.roleCardId) return { groups: [], jobs: [], regeneratingGroupIds: [] };
      const scopes = persistedCurrentBranchScopes.length > 0 ? persistedCurrentBranchScopes : activeMessageBranchScopesRef.current ?? [];
      const route = hashBranchRoute(scopes);
      const allGroups = await dreamRepository.listVersionGroupsForRole(db, thread.roleCardId);
      const allJobs = await dreamRepository.listJobsForRole(db, thread.roleCardId);
      const hiddenGroupIds = await companionArtifactChatStateRepository.listHiddenGroupIds(db, targetThreadId, 'dream');
      const routeJobs = allJobs.filter(job => job.threadId === targetThreadId && job.branchRouteHash === route && job.lineageVersion <= (thread.lineageVersion ?? 0));
      return {
        groups: allGroups.filter((group) => {
          const current = group.versions.find((dream) => dream.isCurrent) ?? group.versions.at(-1);
          if (!current) return false;
          return !hiddenGroupIds.has(group.id)
            && current.sourceThreadId === targetThreadId
            && current.sourceBranchRouteHash === route
            && current.lineageVersion <= (thread.lineageVersion ?? 0);
        }),
        jobs: routeJobs.filter(job => job.targetVersionGroupId == null && job.phase === 'generating'),
        regeneratingGroupIds: routeJobs
          .filter(job => job.targetVersionGroupId != null && ['pending', 'running', 'retry', 'waiting_model'].includes(job.status))
          .map(job => job.targetVersionGroupId as string),
      };
    });
    if (screenMountedRef.current && targetThreadId === activeThreadIdRef.current) {
      setRoleDreams(groups.map((group) => group.versions.find((dream) => dream.isCurrent) ?? group.versions.at(-1)).filter((dream): dream is DreamRecord => Boolean(dream)));
      setDreamVersionsByGroupId(Object.fromEntries(groups.map((group) => [group.id, group.versions])));
      setSelectedArtifactVersionByGroupId((previous) => {
        const next = { ...previous };
        for (const group of groups) {
          const current = group.versions.find((dream) => dream.isCurrent) ?? group.versions.at(-1);
          if (!current) continue;
          const regenerationBaseVersionId = pendingDreamRegenerationBaseVersionByGroupIdRef.current.get(group.id);
          if (regenerationBaseVersionId && current.id !== regenerationBaseVersionId) {
            next[group.id] = current.id;
            pendingDreamRegenerationBaseVersionByGroupIdRef.current.delete(group.id);
          } else if (!group.versions.some((dream) => dream.id === next[group.id])) {
            next[group.id] = current.id;
          }
        }
        return next;
      });
      setRoleDreamJobs(jobs);
      setRegeneratingDreamGroupIds(new Set(regeneratingGroupIds));
    }
  }, [persistedCurrentBranchScopes, space]);

  useEffect(() => {
    let cancelled = false;
    void ensureAgentSpaceBooted(space)
      .then((container) => {
        if (cancelled) return;
        setAgentEnabled(isAgentEnabledForSpace(space));
        setAgentPlugins(container.listPlugins(space));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [space]);

  const handleOpenAgentDrawer = useCallback(async () => {
    try {
      const container = await ensureAgentSpaceBooted(space);
      setAgentEnabled(isAgentEnabledForSpace(space));
      setAgentPlugins(container.listPlugins(space));
      setAgentDrawerVisible(true);
    } catch (err) {
      setAgentNoticeDialog({
        title: '加载插件失败',
        message: err instanceof Error ? err.message : '无法加载智能体与插件列表',
      });
    }
  }, [space]);

  const handleToggleAgentEnabled = useCallback(
    async (enabled: boolean) => {
      await setAgentEnabledForSpace(space, enabled);
      setAgentEnabled(enabled);
    },
    [space],
  );

  const handleToggleAgentPlugin = useCallback(
    async (pluginId: string, enabled: boolean) => {
      const nextPlugins = await setAgentPluginEnabled(space, pluginId, enabled);
      setAgentPlugins(nextPlugins);
    },
    [space],
  );

  const handleSaveAgentPluginSettings = useCallback(
    async (pluginId: string, settings: Record<string, unknown>) => {
      const nextPlugins = await saveAgentPluginSettings(space, pluginId, settings);
      setAgentPlugins(nextPlugins);
    },
    [space],
  );

  const handleSaveAgentPluginSecret = useCallback(
    async (pluginId: string, field: string, value: string) => {
      await saveAgentPluginSecret(space, pluginId, field, value);
    },
    [space],
  );

  const handleResolveAgentApproval = useCallback(
    (approvalId: string, decision: AgentApprovalDecision) => {
      resolveAgentApproval(space, approvalId, decision);
    },
    [space],
  );

  const handleSubmitAgentQuestion = useCallback(
    (questionId: string, answers: AgentQuestionAnswer[]) => {
      try {
        const container = getAgentRuntimeContainer();
        const coordinator = container.getQuestionCoordinator(space);
        coordinator.submitAnswers({ questionId, space, answers });
      } catch (err) {
        void err;
      }
    },
    [space],
  );

  const handleSkipAgentQuestion = useCallback(
    (questionId: string) => {
      try {
        const container = getAgentRuntimeContainer();
        const coordinator = container.getQuestionCoordinator(space);
        coordinator.skipQuestion({ questionId, space });
      } catch (err) {
        void err;
      }
    },
    [space],
  );

  const handleUndoAgentStep = useCallback(
    (undoToken: Record<string, unknown>) => undoAgentSystemStep(space, undoToken),
    [space],
  );

  const handleOpenAgentCitation = useCallback((citation: AgentCitation) => {
    if (citation.url && /^https?:\/\//i.test(citation.url)) {
      let host = citation.domain || '';
      if (!host) {
        try {
          host = new URL(citation.url).hostname.replace(/^www\./, '');
        } catch {
          host = citation.url;
        }
      }
      setPendingExternalCitation({ citation, host });
      return;
    }
    setLocalCitationPreview(citation);
  }, []);

  const resolveAgentArtifactPayload = useCallback(
    async (
      artifact: AgentArtifactRef,
      targetMessage?: AiMessageWithCitations | null,
    ): Promise<{ content: string; cspPolicy?: string; language?: string }> => {
      let content = '';
      let cspPolicy =
        artifact.metadata &&
        artifact.metadata.tainted === true &&
        typeof artifact.metadata.cspPolicy === 'string'
          ? artifact.metadata.cspPolicy
          : undefined;
      let language =
        artifact.metadata && typeof artifact.metadata.language === 'string'
          ? artifact.metadata.language
          : artifact.kind === 'sandbox_svg'
            ? 'svg'
            : artifact.kind === 'sandbox_html'
              ? 'html'
              : undefined;

      if (artifact.metadata && typeof artifact.metadata.code === 'string' && artifact.metadata.code) {
        content = artifact.metadata.code;
      } else if (
        artifact.metadata &&
        typeof artifact.metadata.content === 'string' &&
        artifact.metadata.content
      ) {
        content = artifact.metadata.content;
      }

      if (!content) {
        try {
          const container = await ensureAgentSpaceBooted(space);
          const kernel = container.getKernel(space);
          const store = kernel.getService('agent.artifactStore') as ArtifactStoreAdapter | undefined;
          if (store?.get) {
            const item = await store.get(space, artifact.id);
            if (item?.code) {
              content = item.code;
            }
            if (!cspPolicy && item?.tainted && item.cspPolicy) {
              cspPolicy = item.cspPolicy;
            }
            if (!language && item?.language) {
              language = item.language;
            }
          }
        } catch (err) {
          void err;
        }
      }

      const lowerUri = (artifact.uri || '').toLowerCase();
      const isBinaryUri = lowerUri.endsWith('.docx') || lowerUri.endsWith('.pdf');
      if (!content && artifact.uri && !isBinaryUri) {
        try {
          const driver = getVfsStorageDriver();
          const text = await driver.readText(artifact.uri);
          if (text) content = text;
        } catch (err) {
          void err;
        }
      }

      if (!content && targetMessage) {
        const snap = getAgentRunSnapshot(
          space,
          targetMessage.id,
          targetMessage.versionIndex ?? targetMessage.branchVersionIndex,
        );
        for (const step of snap?.steps ?? []) {
          if (
            (step.toolName === 'artifact_create' || step.toolName === 'doc_create') &&
            step.argsRaw
          ) {
            try {
              const args = JSON.parse(step.argsRaw) as Record<string, unknown>;
              const candidate =
                typeof args.code === 'string'
                  ? args.code
                  : typeof args.content === 'string'
                    ? args.content
                    : '';
              if (candidate) {
                content = candidate;
                break;
              }
            } catch {
              // ignore unparseable args
            }
          }
        }
      }

      return { content, cspPolicy, language };
    },
    [space],
  );

  const handlePreviewAgentArtifact = useCallback(
    async (artifact: AgentArtifactRef, targetMessage: AiMessageWithCitations) => {
      const resolved = await resolveAgentArtifactPayload(artifact, targetMessage);
      if (artifact.kind === 'sandbox_html' || artifact.kind === 'sandbox_svg') {
        handleOpenSandbox({
          code: resolved.content || `<p>未能读取到工件 ${artifact.title} 的源码正文 (${artifact.id})</p>`,
          language: resolved.language || (artifact.kind === 'sandbox_svg' ? 'svg' : 'html'),
          title: artifact.title,
          artifactId: artifact.id,
          cspPolicy: resolved.cspPolicy,
          messageId: targetMessage.id,
        });
      } else {
        setDocViewerState({
          visible: true,
          title: artifact.title,
          uri: artifact.uri,
          content: resolved.content,
          mode: 'clean',
        });
      }
    },
    [handleOpenSandbox, resolveAgentArtifactPayload],
  );

  const handleRetryAgentRun = useCallback(
    (targetMessage: AiMessageWithCitations) => {
      const snap = getAgentRunSnapshot(
        space,
        targetMessage.id,
        targetMessage.versionIndex ?? targetMessage.branchVersionIndex,
      );
      const resumable =
        snap &&
        (snap.interrupted || snap.status === 'aborted') &&
        snap.steps.length > 0
          ? snap
          : undefined;
      void handleRegenerate(targetMessage.id, resumable);
    },
    [handleRegenerate, space],
  );

  const handleExportAgentArtifact = useCallback(
    async (artifact: AgentArtifactRef, targetMessage?: AiMessageWithCitations) => {
      const resolved = await resolveAgentArtifactPayload(artifact, targetMessage);
      const explicitExt =
        artifact.kind === 'sandbox_html'
          ? 'html'
          : artifact.kind === 'sandbox_svg'
            ? 'svg'
            : undefined;
      if (!resolved.content && !artifact.uri) {
        setAgentNoticeDialog({
          title: '导出失败',
          message: `未能读取到「${artifact.title || '未命名工件'}」的本地文件内容。`,
        });
        return;
      }
      try {
        await exportDocumentToShare({
          title: artifact.title,
          uri: artifact.uri,
          content: resolved.content || undefined,
          extension: explicitExt,
          mimeType: artifact.mimeType,
        });
      } catch (err) {
        setAgentNoticeDialog({
          title: '导出失败',
          message: err instanceof Error ? err.message : '文件导出异常，请稍后重试。',
        });
      }
    },
    [resolveAgentArtifactPayload],
  );

  useEffect(() => {
    let disposed = false;
    const targetThreadId = activeThreadIdRef.current;
    const branchScopes = persistedCurrentBranchScopes.length > 0
      ? persistedCurrentBranchScopes
      : activeMessageBranchScopesRef.current ?? [];
    const reloadDreamNotice = async () => {
      if (!targetThreadId) return null;
      const notice = await runWithDatabaseSpace(space, async (db) => {
        const thread = await aiThreadRepository.findThreadById(db, targetThreadId);
        if (!thread) return null;
        return loadDreamRuntimeNotice(db, {
          branchRouteHash: hashBranchRoute(branchScopes),
          lineageVersion: thread.lineageVersion ?? 0,
          threadId: targetThreadId,
        });
      });
      if (!disposed && targetThreadId === activeThreadIdRef.current) setDreamNotice(notice);
      return notice;
    };
    if (targetThreadId) {
      void (async () => {
        await reloadDreamNotice().catch(() => {
          if (!disposed && targetThreadId === activeThreadIdRef.current) setDreamNotice(null);
        });
        await reloadRoleDreams().catch(() => undefined);
      })();
    } else {
      setDreamNotice(null);
    }
    const unsubscribe = subscribeDreamRuntimeNotices((notice) => {
      if (notice.threadId !== activeThreadIdRef.current) return;
      void (async () => {
        await reloadDreamNotice().catch(() => undefined);
        await reloadRoleDreams().catch(() => undefined);
      })();
    });
    return () => { disposed = true; unsubscribe(); };
  }, [activeThreadId, persistedCurrentBranchScopes, reloadRoleDreams, space]);

  useEffect(() => {
    if (dreamNotice?.type !== 'failed') return;
    let disposed = false;
    void runWithDatabaseSpace(space, (db) => dreamRepository.findJob(db, dreamNotice.jobId))
      .then((failedJob) => {
        if (disposed || !failedJob?.targetVersionGroupId) return;
        pendingDreamRegenerationBaseVersionByGroupIdRef.current.delete(failedJob.targetVersionGroupId);
        setErrorMessage(`梦境重新生成失败：${presentDreamFailure(failedJob.lastErrorCode).message}`);
      })
      .catch(() => undefined);
    return () => { disposed = true; };
  }, [dreamNotice, space]);

  const handleDreamJobRetry = useCallback(async (job: DreamJobRecord) => {
    try {
      setErrorMessage(null);
      const failure = presentDreamFailure(job.lastErrorCode);
      if (failure.retryMode === 'regenerate_current') {
        const replacementJobId = await regenerateDreamFromCurrentConversation({ failedJobId: job.id, space });
        if (!replacementJobId) {
          setErrorMessage('原梦境任务状态已变化，请刷新后再试。');
        }
      } else {
        const retryResult = await retryDreamGeneration(space, job.id);
        if (retryResult.status === 'frequency_blocked') {
          setErrorMessage('已达到今日次数或仍在梦境间隔内，请稍后再试。');
        } else if (retryResult.status === 'not_retryable') {
          setErrorMessage('梦境任务状态已变化，请刷新后再试。');
        }
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? `梦境重试失败：${error.message}` : '梦境重试失败，请稍后再试。');
    } finally {
      await reloadRoleDreams().catch(() => undefined);
    }
  }, [reloadRoleDreams, space]);

  const handleDreamJobCancel = useCallback(async (job: DreamJobRecord) => {
    try {
      setErrorMessage(null);
      await cancelDreamGeneration(space, job.id);
    } catch (error) {
      setErrorMessage(error instanceof Error ? `取消梦境制作失败：${error.message}` : '取消梦境制作失败，请稍后再试。');
    } finally {
      await reloadRoleDreams().catch(() => undefined);
    }
  }, [reloadRoleDreams, space]);

  useEffect(() => {
    if (!thinking && !isInitialMessageLoading) {
      void reloadRoleDiaries();
    }
  }, [activeThreadId, isInitialMessageLoading, reloadRoleDiaries, thinking]);

  const generateDiaryManually = useCallback(async () => {
    if (diaryGenerationJobRef.current) {
      return diaryGenerationJobRef.current;
    }
    const targetThreadId = activeThreadIdRef.current;
    if (!targetThreadId) {
      return;
    }
    const task = runDiaryTaskInBackground({
      space,
      taskKey: `${space}:manual-diary:${targetThreadId}`,
      task: async () => {
      setDiaryGenerationStatus('generating');
      try {
        const job = await prepareAndScheduleDiaryJob({
          space,
          threadId: targetThreadId,
          diaryDate: beijingDiaryDate(diarySessionStartedAtRef.current),
          triggerKind: 'manual',
          scheduledFor: new Date().toISOString(),
          branchScopes: persistedCurrentBranchScopes.length > 0
            ? persistedCurrentBranchScopes
            : activeMessageBranchScopesRef.current ?? [],
        });
        setDiaryManualHint(false);
        await runDiaryJobInBackground({ jobId: job.id, space });
        const completedJob = await runWithDatabaseSpace(space, (db) =>
          diaryRepository.findJobById(db, job.id),
        );
        if (completedJob?.status !== 'completed') {
          throw new Error(completedJob?.errorMessage ?? '日记生成失败，请稍后重试。');
        }
        await reloadRoleDiaries();
        if (activeThreadIdRef.current === targetThreadId) {
          setDiaryGenerationStatus(null);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : '日记生成失败，请稍后重试。';
        if (activeThreadIdRef.current === targetThreadId) {
          setDiaryGenerationStatus({ message, state: 'failed' });
        }
        throw error;
      }
      },
    });
    diaryGenerationJobRef.current = task;
    try {
      await task;
    } finally {
      if (diaryGenerationJobRef.current === task) {
        diaryGenerationJobRef.current = null;
      }
    }
  }, [persistedCurrentBranchScopes, reloadRoleDiaries, space]);

  const generateDiaryFromCommand = useCallback(async () => {
    setDiaryCommandHint(false);
    await generateDiaryManually();
  }, [generateDiaryManually]);

  useEffect(() => {
    setRoleDiaries([]);
    setDiaryVersionsById({});
    setRoleDreams([]);
    setDreamVersionsByGroupId({});
    setSelectedArtifactVersionByGroupId({});
    setRoleDreamJobs([]);
    setDreamNotice(null);
    setDiaryManualHint(false);
    setDiaryCommandHint(false);
    setDiaryGenerationStatus(null);
    diarySessionStartedAtRef.current = new Date().toISOString();
  }, [activeThreadId]);

  const systemAssistant = useSystemAssistantAdapter({
    threadId: isSystemAssistant ? activeThreadId : null,
    isFocused,
    space,
    messageIds: isSystemAssistant ? messages.filter(message => message.role === 'assistant').map(message => message.id) : [],
    navigation: {
      createIp: onNavigateToCreateIp, importImages: onNavigateToImportImages,
      ipDetail: onNavigateToIpDetail, storage: onNavigateToStorageUsage,
      trash: onNavigateToTrash, lockPersonal: onNavigateToPersonalSpaceLock,
      canLockPersonal: canLockPersonalSpace,
      global: onNavigateToGlobalRoute,
    },
    canContinue: () => !generating && !aiGenerationManager.getActiveTaskForThread(space, 'pixory-system-assistant'),
    continueTask: handleSystemAssistantContinue,
    stopTask: task => aiGenerationManager.stopGeneration({
      space: task.space, threadId: 'pixory-system-assistant', assistantMessageId: task.assistantMessageId,
    }),
    changed: () => {
      if (activeThreadIdRef.current === 'pixory-system-assistant') {
        void reloadParticipantAppearance('pixory-system-assistant');
        // We will trigger the jump via the useEffect below.
      }
    },
    reportError: setErrorMessage,
  });

  const systemAssistantTasksSignature = isSystemAssistant ? Object.values(systemAssistant.tasks).map(t => `${t.taskId}:${t.status}:${t.updatedAt}`).join(',') : '';
  const renderableSystemTaskSignature = isSystemAssistant
    ? Object.values(systemAssistant.tasks)
        .filter(t => shouldRenderSystemTaskCard(t))
        .map(t => `${t.taskId}:${t.status}:${t.updatedAt}`)
        .join(',')
    : '';
  const systemAssistantIpsSignature = isSystemAssistant ? systemAssistant.ips.map(ip => `${ip.id}:${ip.name}`).join(',') : '';

  const refreshSystemTaskRef = useRef(systemAssistant.refreshTask);
  refreshSystemTaskRef.current = systemAssistant.refreshTask;
  const refreshSystemTasksRef = useRef(systemAssistant.refreshTasks);
  refreshSystemTasksRef.current = systemAssistant.refreshTasks;

  const refreshSystemAssistantTask = useCallback((assistantMessageId?: string | null) => {
    if (!isSystemAssistantRef.current) return;
    const targetId = assistantMessageId === undefined
      ? (activeAssistantIdRef.current ?? null)
      : assistantMessageId;
    if (targetId) {
      void refreshSystemTaskRef.current(targetId);
    } else {
      void refreshSystemTasksRef.current();
    }
  }, []);

  const wasGeneratingForSystemRef = useRef(generating);
  useEffect(() => {
    const wasGenerating = wasGeneratingForSystemRef.current;
    wasGeneratingForSystemRef.current = generating;
    if (wasGenerating && !generating && isSystemAssistant) {
      refreshSystemAssistantTask(null);
    }
  }, [generating, isSystemAssistant, refreshSystemAssistantTask]);

  function getSelectedMessageVersionIndex(
    messageId: string,
    versionTotal: number,
  ): number {
    return resolveSelectedMessageVersionIndex(
      selectedVersionByMessageId,
      messageId,
      versionTotal,
    );
  }

  function getBoundMessageVersionIndex(
    message: AiMessageWithCitations,
    previousMessage?: AiMessageWithCitations,
  ): number {
      if (
        message.role === 'assistant' &&
        !message.branchRootMessageId &&
        previousMessage?.role === 'user'
      ) {
      const selectedUserVersionIndex =
        selectedVersionByMessageId[previousMessage.id];
      if (
        selectedUserVersionIndex &&
        selectedUserVersionIndex <= message.versionTotal
      ) {
        return selectedUserVersionIndex;
      }
    }
    return getSelectedMessageVersionIndex(message.id, message.versionTotal);
  }

  function messageMatchesSelectedBranch(
    message: AiMessageWithCitations,
  ): boolean {
    return messageMatchesSelectedBranchPath(
      message,
      messagesById,
      selectedVersionByMessageId,
    );
  }

  const visibleMessageState = useMemo(() => {
    const nextMessagesById = new Map<string, AiMessageWithCitations>();
    for (const message of messages) {
      nextMessagesById.set(message.id, message);
    }

    const nextVisibleMessages: AiMessageWithCitations[] = [];
    for (const message of messages) {
      if (!messageMatchesSelectedBranchPath(message, nextMessagesById, selectedVersionByMessageId)) {
        continue;
      }
      const previousMessage =
        nextVisibleMessages[nextVisibleMessages.length - 1];
      const selectedVersionIndex = getBoundMessageVersionIndex(
        message,
        previousMessage,
      );
      if (selectedVersionIndex >= message.versionTotal) {
        // prettier-ignore
        nextVisibleMessages.push(message.versionIndex === message.versionTotal ? message : { ...message, versionIndex: message.versionTotal });
        continue;
      }
      const selectedVersion = message.messageVersions.find(
        (version) => version.versionIndex === selectedVersionIndex,
      );
      if (!selectedVersion) {
        // prettier-ignore
        nextVisibleMessages.push(message.versionIndex === message.versionTotal ? message : { ...message, versionIndex: message.versionTotal });
        continue;
      }
      nextVisibleMessages.push({
        ...message,
        content: selectedVersion.content,
        reasoningText: selectedVersion.reasoningText,
        errorMessage: selectedVersion.errorMessage,
        providerId: selectedVersion.providerId,
        modelId: selectedVersion.modelId,
        modelSnapshotJson: selectedVersion.modelSnapshotJson,
        promptSnapshotJson: selectedVersion.promptSnapshotJson,
        citations: selectedVersion.citations,
        createdAt: selectedVersion.messageCreatedAt,
        updatedAt: selectedVersion.messageUpdatedAt,
        completedAt: selectedVersion.messageCompletedAt,
        status: selectedVersion.status,
        versionIndex: selectedVersion.versionIndex,
      });
    }

    nextVisibleMessages.sort((left, right) =>
      left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id)
    );

    const tailState = streamingTailStateRef.current;
    const tailOverride =
      tailState.status !== "idle" && tailState.messageId
        ? {
            completedAt: tailState.completedAt,
            errorMessage: tailState.errorMessage,
            frozenContent: tailState.frozenContent,
            frozenReasoningText: tailState.frozenReasoningText,
            messageId: tailState.messageId,
            messageStatus: tailState.messageStatus,
            status: tailState.status,
            updatedAt: tailState.updatedAt,
          }
        : undefined;
    const displayMessages = nextVisibleMessages.map((message) =>
      selectVisibleMessage({ message, tailOverride }),
    );
    const visibleBranchScopes = persistedCurrentBranchScopes.length > 0
      ? persistedCurrentBranchScopes
      : activeMessageBranchScopesRef.current ?? [];
    const artifactEntries: Array<CompanionArtifactEntry<ChatCompanionArtifactPayload>> = [
      ...roleDiaries
        .filter((diary) => isDiaryEligibleForCompanionTimeline({
          activeBranchScopes: visibleBranchScopes,
          activeThreadId,
          sourceBranchRouteJson: diary.sourceBranchRouteJson,
          sourceThreadId: diary.sourceThreadId,
        }))
        .flatMap((diary) => {
          const versions = diaryVersionsById[diary.id] ?? [];
          const selectedVersionId = selectedArtifactVersionByGroupId[diary.id];
          const version = versions.find((entry) => entry.id === selectedVersionId)
            ?? versions.find((entry) => entry.id === diary.currentVersionId)
            ?? versions.at(-1);
          if (!version) return [];
          const versionIndex = Math.max(0, versions.findIndex((entry) => entry.id === version.id)) + 1;
          return [{
          createdAt: diary.createdAt,
          id: diary.id,
          kind: 'diary' as const,
          payload: { diary, version, versionIndex, versionTotal: versions.length },
          sourceMessageIds: diary.sourceMessageIds,
          }];
        }),
      ...roleDreams.flatMap((currentDream) => {
        const groupId = currentDream.versionGroupId;
        const versions = dreamVersionsByGroupId[groupId] ?? [];
        const anchorDream = versions.at(0) ?? currentDream;
        const selectedVersionId = selectedArtifactVersionByGroupId[groupId];
        const dream = versions.find((entry) => entry.id === selectedVersionId)
          ?? versions.find((entry) => entry.isCurrent)
          ?? currentDream;
        const versionIndex = Math.max(0, versions.findIndex((entry) => entry.id === dream.id)) + 1;
        return [{
        createdAt: anchorDream.displayAt,
        id: groupId,
        kind: 'dream' as const,
        payload: { anchorCreatedAt: anchorDream.displayAt, dream, versionIndex, versionTotal: versions.length },
        sourceMessageIds: anchorDream.sourceMessageIds,
        }];
      }),
      ...roleDreamJobs.map((job) => ({
        createdAt: job.createdAt,
        id: job.id,
        kind: 'dreamJob' as const,
        payload: job,
        sourceMessageIds: job.sourceMessageIds,
      })),
    ];
    const timelineItems = buildCompanionArtifactTimeline({
      artifacts: artifactEntries,
      messages: displayMessages,
    });
    const nextVisibleMessageItems: VisibleMessageItem[] = [];
    let previousMessage: AiMessageWithCitations | undefined;
    let previousMessageDateKey: string | null = null;
    timelineItems.forEach((item) => {
      if (item.type === 'artifact') {
        if (item.artifact.kind === 'diary') {
          const payload = item.artifact.payload as Extract<ChatCompanionArtifactPayload, { diary: RoleDiaryRecord }>;
          nextVisibleMessageItems.push({ type: 'diary', id: item.id, ...payload });
        } else if (item.artifact.kind === 'dream') {
          const payload = item.artifact.payload as Extract<ChatCompanionArtifactPayload, { dream: DreamRecord }>;
          nextVisibleMessageItems.push({ type: 'dream', id: item.id, ...payload });
        } else {
          const job = item.artifact.payload as DreamJobRecord;
          nextVisibleMessageItems.push({ type: 'dreamJob', id: item.id, job });
        }
        return;
      }

      const message = item.message;

      let isTaskReset = false;

      if (isSystemAssistant && message.promptSnapshotJson) {

        try {

          const parsed = JSON.parse(message.promptSnapshotJson);

          if (parsed.resetContext) { isTaskReset = true; }

        } catch(e) {}

      }

      if (isTaskReset) {

        nextVisibleMessageItems.push({ type: 'systemTaskEnded', id: 'task-ended-' + message.id });

      }

      const dateKey = beijingDiaryDate(message.createdAt);

      const startsNewDate = dateKey !== previousMessageDateKey;
      if (startsNewDate) {
        nextVisibleMessageItems.push({
          type: "dateSeparator",
          id: `date-separator-${dateKey}`,
          label: formatDateSeparator(dateKey),
          dateKey,
        });
        previousMessageDateKey = dateKey;
      }
      const isRoleTransition =
        previousMessage != null && previousMessage.role !== message.role;
      nextVisibleMessageItems.push({
        id: message.id,
        type: "message",
        message,
        isRoleTransition,
        showAvatar:
          message.role === 'assistant' &&
          (startsNewDate ||
            previousMessage?.role !== 'assistant' ||
            messageUsesStandaloneAssistantDisplay(message)),
        showUserAvatar:
          message.role === 'user' &&
          (startsNewDate || previousMessage?.role !== 'user'),
      });
      const systemTask = isSystemAssistant ? systemAssistant.tasks[message.id] : null;
      const isLatestOrGenerating = message.versionIndex === message.versionTotal || message.versionIndex === 0 || message.status === 'generating';
      if (systemTask && isLatestOrGenerating && shouldRenderSystemTaskCard(systemTask)) {
        nextVisibleMessageItems.push({ type: 'systemTask', id: systemTask.taskId, task: systemTask });
      }
      previousMessage = message;
    });
    const nextVisibleMessagesById = new Map<string, AiMessageWithCitations>();
    nextVisibleMessageItems.forEach((item) => {
      if (item.type === "message") {
        nextVisibleMessagesById.set(item.message.id, item.message);
      }
    });

    const nextInvertedMessageItems = nextVisibleMessageItems.slice().reverse();
    // When user is detached in read-buffer mode, NEVER unshift growing tail segments or spacers
    // at index 0 of an inverted Android FlatList (without native content-offset anchoring, any
    // index-0 height expansion shifts all upper messages downward at generation speed).
    if (
      !streamingReadBufferActiveRef.current &&
      (tailState.status === "detached" || tailState.status === "completed") &&
      tailState.generationId
    ) {
      const activeLanes = ACTIVE_DETACHED_TAIL_LANES;
      const hiddenTailHeight = calculateRemainingStreamingTailHeight(
        tailState,
        activeLanes,
      );
      if (singleBubbleTailReplayEnabled && tailState.messageId) {
        const promotedBlocks = tailState.blocks.filter(
          (block) =>
            activeLanes.includes(block.lane) &&
            tailState.promotedBlockIds.has(block.blockId),
        );
        const promotedTailSegments = buildTailMessageSegments({
          blocks: promotedBlocks,
        }).map(
          (segment): VisibleMessageItem => ({
            ...segment,
            edge:
              segment.blockRange.lane === "content" &&
              Boolean(tailState.frozenContent.trim())
                ? stitchTailSegmentEdgeAfterFrozenPrefix(segment.edge)
                : segment.edge,
          }),
        );
        for (let index = 0; index < promotedTailSegments.length; index += 1) {
          nextInvertedMessageItems.unshift(promotedTailSegments[index]);
        }
        nextInvertedMessageItems.unshift(
          createTailDebtSpacer(tailState.messageId, hiddenTailHeight),
        );
      } else {
        const promotedTailGroups = groupPromotedStreamingTailBlocks({
          activeLanes,
          blocks: tailState.blocks,
          promotedBlockIds: tailState.promotedBlockIds,
        }).map((group): VisibleMessageItem => ({
          group,
          id: group.groupId,
          type: "streamTailContinuation",
        }));
        for (let index = 0; index < promotedTailGroups.length; index += 1) {
          nextInvertedMessageItems.unshift(promotedTailGroups[index]);
        }
        if (hiddenTailHeight > 0) {
          nextInvertedMessageItems.unshift({
            height: hiddenTailHeight,
            id: "stream-tail-spacer",
            messageId: tailState.messageId ?? "",
            type: "streamTailSpacer",
          });
        }
      }
      if (tailState.messageId) {
        const tailTaskIdx = nextInvertedMessageItems.findIndex(
          (item) => item.type === 'systemTask' && item.task.assistantMessageId === tailState.messageId,
        );
        if (tailTaskIdx > 0) {
          const [tailTaskItem] = nextInvertedMessageItems.splice(tailTaskIdx, 1);
          nextInvertedMessageItems.unshift(tailTaskItem);
        }
      }
    }

    const nextInvertedMessageIndexById = new Map<string, number>();
    nextInvertedMessageItems.forEach((item, index) => {
      if (item.type === "message") {
        nextInvertedMessageIndexById.set(item.message.id, index);
      }
    });
    // prettier-ignore
    const latestVisibleAssistant = findLatestAssistantMessage(nextVisibleMessages);

    return {
      invertedMessageIndexById: nextInvertedMessageIndexById,
      invertedMessageItems: nextInvertedMessageItems,
      messagesById: nextMessagesById,
      visibleMessagesById: nextVisibleMessagesById,
      visibleMessageItems: nextVisibleMessageItems,
      visibleMessages: nextVisibleMessages,
    };
  }, [
    activeThreadId,
    messages,
    persistedCurrentBranchScopes,
    selectedVersionByMessageId,
    singleBubbleTailReplayEnabled,
    streamingTailVersion,
    systemAssistant.tasks,
    roleDiaries,
    diaryVersionsById,
    roleDreams,
    dreamVersionsByGroupId,
    roleDreamJobs,
    selectedArtifactVersionByGroupId,
    thinking,
  ]);
  const {
    invertedMessageIndexById,
    invertedMessageItems,
    messagesById,
    visibleMessagesById,
    visibleMessageItems,
    visibleMessages,
  } = visibleMessageState;
  const latestVisibleMessageId =
    visibleMessages[visibleMessages.length - 1]?.id ?? null;
  const latestVisibleBranchRootMessageId = useMemo(
    () => findLatestVisibleBranchRootMessageId(visibleMessages),
    [visibleMessages],
  );
  const replyActionModeByMessageId = useMemo(() => {
    const next = new Map<string, "continue" | "reply">();
    visibleMessages.forEach((message, index) => {
      if (message.role !== "assistant" || message.status !== "completed") {
        return;
      }
      next.set(
        message.id,
        index < visibleMessages.length - 1 ? "reply" : "continue",
      );
    });
    return next;
  }, [visibleMessages]);
  useEffect(() => {
    if (!assistantReplyTarget) {
      return;
    }
    const targetMessage = visibleMessagesById.get(assistantReplyTarget.messageId);
    if (
      !targetMessage ||
      targetMessage.role !== "assistant" ||
      targetMessage.status !== "completed" ||
      targetMessage.versionIndex !== targetMessage.versionTotal ||
      replyActionModeByMessageId.get(assistantReplyTarget.messageId) !== "reply"
    ) {
      setAssistantReplyTarget(null);
    }
  }, [assistantReplyTarget, replyActionModeByMessageId, visibleMessagesById]);
  useEffect(() => {
    if (assistantReplyTarget) {
      return;
    }
    pendingReplyTargetScrollMessageIdRef.current = null;
    clearReplyTargetVisibilityTimeouts();
  }, [assistantReplyTarget]);
  const replyAssistContextSignature = useMemo(
    () =>
      buildReplyAssistContextSignature({
        branchScopes:
          persistedCurrentBranchScopes.length > 0
            ? persistedCurrentBranchScopes
            : Object.entries(selectedVersionByMessageId).map(
                ([branchRootMessageId, branchVersionIndex]) => ({
                  branchRootMessageId,
                  branchVersionIndex,
                }),
              ),
        threadId: activeThreadId,
        visibleMessages,
      }),
    [
      activeThreadId,
      persistedCurrentBranchScopes,
      selectedVersionByMessageId,
      visibleMessages,
    ],
  );
  useEffect(() => {
    if (
      replyAssistVisible &&
      replyAssistContextSignatureRef.current &&
      replyAssistContextSignatureRef.current !== replyAssistContextSignature
    ) {
      closeReplyAssistModal();
      return;
    }
    if (!replyAssistVisible) {
      replyAssistContextSignatureRef.current = replyAssistContextSignature;
    }
  }, [replyAssistContextSignature, replyAssistVisible]);
  // prettier-ignore
  const activeContinuityMilestone = useMemo<ActiveContinuityMilestone | null>(() => {
      if (continuityMilestones.length === 0) {
        return null;
      }
      const matched = latestVisibleBranchRootMessageId
        ? continuityMilestones.find(
            (milestone) =>
              milestone.branchRootMessageId ===
              latestVisibleBranchRootMessageId,
          )
        : null;
      if (!matched) {
        return null;
      }
      if (matched.rollbackState !== "available") {
        return null;
      }
      return {
        ...matched,
        label:
          matched.rollbackState === "available"
            ? `还可回退：剩余 ${matched.rollbackRoundsRemaining} 轮`
            : "回退窗口已关闭",
        detailLines: [
          continuitySourceLabel(matched.sourceKind),
          matched.sourcePlatform ? `来源平台：${matched.sourcePlatform}` : null,
          `导入时间：${formatMinute(matched.createdAt)}`,
          `恢复消息：${matched.parsedMessageCount} 条`,
          matched.containsCompressedContinuity
            ? "包含压缩连续性块"
            : "无压缩连续性块",
          continuityReviewLabel(matched.reviewGateState),
        ].filter((line): line is string => Boolean(line)),
      };
    }, [continuityMilestones, latestVisibleBranchRootMessageId]);
  const fallbackMemoryCaptures = useMemo(
    () => memoryCaptures.filter((item) => !item.sourceMessageId),
    [memoryCaptures],
  );
  const memoryCapturesBySourceMessageId = useMemo(() => {
    const map = new Map<string, MemoryCaptureNoticeItem[]>();
    for (const item of memoryCaptures) {
      if (!item.sourceMessageId) {
        continue;
      }
      const list = map.get(item.sourceMessageId) ?? [];
      list.push(item);
      map.set(item.sourceMessageId, list);
    }
    return map;
  }, [memoryCaptures]);
  function nextRequestId(kind: keyof typeof latestRequestRef.current): number {
    latestRequestRef.current[kind] += 1;
    return latestRequestRef.current[kind];
  }

  function isLatestRequest(
    kind: keyof typeof latestRequestRef.current,
    requestId: number,
    targetThreadId: string | null,
  ): boolean {
    return (
      latestRequestRef.current[kind] === requestId &&
      activeThreadIdRef.current === targetThreadId
    );
  }

  function isCurrentStream(
    targetThreadId: string,
    generation: number,
  ): boolean {
    return (
      activeStreamGenerationRef.current === generation &&
      activeThreadIdRef.current === targetThreadId
    );
  }

  function isCurrentStreamingPatch(
    targetThreadId: string,
    generation: number,
    patch: AiStreamingMessagePatch,
  ): boolean {
    if (!isCurrentStream(targetThreadId, generation)) {
      return false;
    }
    if (!activeStreamingIdentityRef.current) {
      return false;
    }
    if (
      patch.generationId !== activeStreamingIdentityRef.current.generationId
    ) {
      return false;
    }
    return patch.id === activeStreamingIdentityRef.current.messageId;
  }

  function shouldPublishLiveStreamingPatch(
    targetThreadId: string,
    generation: number,
    patch: AiStreamingMessagePatch,
  ): boolean {
    if (!isCurrentStreamingPatch(targetThreadId, generation, patch)) {
      return false;
    }
    return screenMountedRef.current && appActiveRef.current;
  }

  function promptRollbackContinuityImport(
    milestone: ActiveContinuityMilestone,
  ) {
    if (milestone.rollbackState !== "available") {
      return;
    }
    Alert.alert(
      "回退接回分支",
      "这会回到接回前的会话状态，并保留导入内容作为审计记录。",
      [
        { text: "取消", style: "cancel" },
        {
          text: "确认回退",
          style: "destructive",
          onPress: () => {
            void (async () => {
              try {
                await rollbackThreadContinuityImport({
                  importSessionId: milestone.importSessionId,
                  space,
                });
                const targetThreadId = activeThreadIdRef.current;
                if (targetThreadId) {
                  const currentBranchScopes =
                    await syncPersistedCurrentBranchRoute(targetThreadId, true);
                  await reloadMessages(targetThreadId, {
                    branchScopes: currentBranchScopes,
                    forceToLatest: false,
                  });
                }
              } catch (error) {
                setErrorMessage(
                  error instanceof Error ? error.message : "回退连续性导入失败",
                );
              }
            })();
          },
        },
      ],
    );
  }

  function showContinuityMilestoneDetails(
    milestone: ActiveContinuityMilestone,
  ) {
    const detailText = [
      ...milestone.detailLines,
      milestone.rollbackState === "available"
        ? `还可回退：剩余 ${milestone.rollbackRoundsRemaining} 轮`
        : "回退窗口已关闭",
    ].join("\n");
    if (milestone.rollbackState !== "available") {
      Alert.alert("接回详情", detailText);
      return;
    }
    Alert.alert("接回详情", detailText, [
      { text: "关闭", style: "cancel" },
      {
        text: "回退接回分支",
        style: "destructive",
        onPress: () => promptRollbackContinuityImport(milestone),
      },
    ]);
  }

  function clearActiveStreamingIdentity() {
    const identity = activeStreamingIdentityRef.current;
    if (identity) {
      clearStreamingMessage(identity);
      clearStreamingIdentityWatermarks(identity);
    }
    activeStreamingIdentityRef.current = null;
  }

  function clearStreamingIdentity(identity: ActiveStreamingIdentity | null) {
    if (!identity) {
      return;
    }
    clearStreamingMessage(identity);
    clearStreamingIdentityWatermarks(identity);
    if (
      activeStreamingIdentityRef.current?.generationId ===
        identity.generationId &&
      activeStreamingIdentityRef.current?.messageId === identity.messageId
    ) {
      activeStreamingIdentityRef.current = null;
    }
  }

  async function flushActiveStreamingSnapshot() {
    const identity = activeStreamingIdentityRef.current;
    if (!identity) {
      return;
    }
    // Persist the generation owner's newest chunks, never a potentially stale visible preview.
    try {
      await persistActiveStreamingGeneration(identity.space, identity.threadId, identity.generationId);
    } catch (error) {
      console.warn('Pixory AI background snapshot persistence failed.', error);
    }
  }

  function getActiveStreamingVisibility(
    targetThreadId: string,
    generation: number,
  ) {
    // prettier-ignore
    const routeFocused = screenMountedRef.current && appActiveRef.current && isCurrentStream(targetThreadId, generation);
    return {
      appActive: screenMountedRef.current && appActiveRef.current,
      // bottomLocked is an auto-scroll attachment signal; route/app focus controls live streaming publication.
      bottomLocked: bottomLockedRef.current,
      routeFocused,
    };
  }

  function clearGenerationSubscription() {
    generationSubscriptionRef.current?.();
    generationSubscriptionRef.current = null;
  }

  function transitionGenerationPhase(nextPhase: Parameters<typeof transitionAiGeneration>[1]): void {
    const currentState = generationStateRef.current;
    if (!currentState) return;
    const result = transitionAiGeneration(currentState, nextPhase, new Date().toISOString());
    generationStateRef.current = result.state;
    if (!result.accepted) {
      recordDiagnosticIncident({
        id: `generation_transition_${currentState.generationId}_${Date.now()}`,
        space,
        incidentType: result.reason === 'duplicate_terminal' ? 'generation_duplicate_terminal' : 'generation_invalid_transition',
        severity: 'error',
        fingerprint: `generation_transition:${result.reason}:${currentState.phase}:${nextPhase}`,
        occurredAtUtc: new Date().toISOString(),
        traceId: diagnosticTraceIdRef.current,
        threadIdHash: hashPromptCacheText(`${space}:thread:${currentState.threadId}`),
        generationId: currentState.generationId,
        payload: { state: { previousPhase: currentState.phase, nextPhase }, anomalies: [result.reason ?? 'invalid_transition'] },
      });
    }
  }

  function createGenerationSubscriber(
    targetThreadId: string,
    generation: number,
    pendingUserMessage?: {
      attachments?: AiComposerAttachment[];
      branchRootMessageId: string | null;
      branchVersionIndex: number | null;
      content: string;
      createdAt: string;
      hasAttachments: boolean;
      resetContext?: boolean;
      tempAssistantMessageId?: string;
      tempMessageId?: string;
    },
  ): AiGenerationSubscriber {
    let currentAssistantMessageId: string | null = null;
    return {
      // prettier-ignore
      getStreamingVisibility: () => getActiveStreamingVisibility(targetThreadId, generation),
      onCreated: ({ assistantMessageId, generationId, thinkingExpected, userMessageId }) => {
        if (!isCurrentStream(targetThreadId, generation)) {
          return;
        }
        currentAssistantMessageId = assistantMessageId;
        activeAssistantIdRef.current = assistantMessageId;
        const tempAssistantId = pendingUserMessage?.tempAssistantMessageId;
        if (tempAssistantId) {
          const stableKey = stableRenderKeyByMessageIdRef.current.get(tempAssistantId);
          if (stableKey) {
            stableRenderKeyByMessageIdRef.current.set(assistantMessageId, stableKey);
            stableRenderKeyByMessageIdRef.current.delete(tempAssistantId);
          }
          optimisticPlaceholderIdsRef.current.delete(tempAssistantId);
        }
        if (pendingUserMessage?.tempMessageId) {
          optimisticPlaceholderIdsRef.current.delete(pendingUserMessage.tempMessageId);
        }
        const streamingIdentity = {
          generationId,
          messageId: assistantMessageId,
          space,
          threadId: targetThreadId,
        };
        activeStreamingIdentityRef.current = streamingIdentity;
        generationStateRef.current = createAiGenerationState({ generationId, threadId: targetThreadId, messageId: assistantMessageId, occurredAtUtc: new Date().toISOString() });
        transitionGenerationPhase('local_persisted');
        transitionGenerationPhase('request_started');
        thinkingExpectedByMessageIdRef.current.set(
          assistantMessageId,
          Boolean(thinkingExpected),
        );
        // prettier-ignore
        publishStreamingMessage(streamingIdentity, { content: '', reasoningText: null, status: 'generating' });
        // prettier-ignore
        thinkingExpandedByMessageIdRef.current.set(assistantMessageId, false);
        setActiveAssistantId(assistantMessageId);
        setMessages((current) => {
          let nextMessages = current;
          if (!pendingUserMessage) {
            const branchPointId = userMessageId ?? assistantMessageId;
            if (branchPointId) {
              const branchIndex = nextMessages.findIndex((m) => m.id === branchPointId);
              if (branchIndex !== -1) {
                nextMessages = nextMessages.slice(0, branchIndex + 1);
              }
            }
          }
          if (pendingUserMessage?.tempMessageId && userMessageId) {
            const tempIdx = nextMessages.findIndex((m) => m.id === pendingUserMessage.tempMessageId);
            if (tempIdx !== -1) {
              nextMessages = nextMessages.map((m, idx) =>
                idx === tempIdx
                  ? {
                      ...m,
                      id: userMessageId,
                      threadId: targetThreadId,
                      attachments: m.attachments?.map((att) => ({
                        ...att,
                        messageId: userMessageId,
                        threadId: targetThreadId,
                      })),
                    }
                  : m,
              );
            }
          }
          if (
            pendingUserMessage &&
            !nextMessages.some((message) => message.id === userMessageId)
          ) {
            nextMessages = [
              ...nextMessages,
              createOptimisticUserMessage(
                targetThreadId,
                userMessageId,
                pendingUserMessage.content,
                pendingUserMessage.createdAt,
                pendingUserMessage.branchRootMessageId,
                pendingUserMessage.branchVersionIndex,
                pendingUserMessage.attachments,
                pendingUserMessage.resetContext,
              ),
            ];
          }
          if (tempAssistantId) {
            const tempAsstIdx = nextMessages.findIndex((m) => m.id === tempAssistantId);
            if (tempAsstIdx !== -1) {
              nextMessages = nextMessages.map((m, idx) =>
                idx === tempAsstIdx
                  ? {
                      ...m,
                      id: assistantMessageId,
                      threadId: targetThreadId,
                    }
                  : m,
              );
            }
          }
          if (!nextMessages.some((message) => message.id === assistantMessageId)) {
            nextMessages = [
              ...nextMessages,
              createStreamingAssistantMessage(targetThreadId, assistantMessageId),
            ];
          }
          messagesRef.current = nextMessages;
          rebuildMessageIndex(nextMessages);
          return nextMessages;
        });
        scheduleIntentionalLatestJump(false);
        if (!pendingUserMessage) {
          void reloadMessages(targetThreadId);
        }
      },
      onAttachmentsPersisted: ({ threadId: persistedThreadId, userMessageId, attachments }) => {
        if (!isCurrentStream(persistedThreadId, generation) || attachments.length === 0) {
          return;
        }
        setMessages((current) => {
          let changed = false;
          const next = current.map((msg) => {
            if (msg.id !== userMessageId) {
              return msg;
            }
            changed = true;
            const previousAttachments = msg.attachments ?? [];
            attachments.forEach((persistedAtt, idx) => {
              const prevLocalUri = previousAttachments[idx]?.localUri;
              if (prevLocalUri && persistedAtt.localUri) {
                copyCachedImageDimensions(prevLocalUri, persistedAtt.localUri);
              }
            });
            return {
              ...msg,
              threadId: persistedThreadId,
              attachments,
            };
          });
          if (!changed) {
            return current;
          }
          messagesRef.current = next;
          rebuildMessageIndex(next);
          return next;
        });
      },
      onMessagePatch: (patch) => {
        if (!isCurrentStreamingPatch(targetThreadId, generation, patch)) {
          return;
        }
        const now = Date.now();
        const answerChars = patch.content?.length ?? 0;
        const reasoningChars = patch.reasoningText?.length ?? 0;
        const previous = streamDiagnosticWindowRef.current;
        const terminal = patch.status === "completed" || patch.status === "failed" || patch.status === "stopped";
        if (previous.generationId !== patch.generationId || now - previous.recordedAt >= 500 || terminal) {
          const answerCharsDelta = previous.generationId === patch.generationId ? Math.max(0, answerChars - previous.answerChars) : answerChars;
          const reasoningCharsDelta = previous.generationId === patch.generationId ? Math.max(0, reasoningChars - previous.reasoningChars) : reasoningChars;
          const anomalyFlags = activeThreadIdRef.current === targetThreadId ? [] : ['thread_delta_mismatch'];
          recordDiagnosticWindow({
            id: 'stream_' + patch.generationId + '_' + now,
            space,
            occurredAtUtc: new Date(now).toISOString(),
            traceId: diagnosticTraceIdRef.current,
            payload: { generationId: patch.generationId, metrics: { deltaCount: 1, answerCharsDelta, reasoningCharsDelta, visibleItemCount: visibleStreamingTailMessageIdsRef.current.size, contentHeight: messageContentHeightRef.current, viewportHeight: messageViewportHeightRef.current }, state: { status: patch.status ?? 'generating', threadMatch: activeThreadIdRef.current === targetThreadId }, anomalies: anomalyFlags },
          });
          if (terminal) {
            recordDiagnosticEvent({ eventType: "chat_stream_terminal", space, traceId: diagnosticTraceIdRef.current, generationId: patch.generationId, durationMs: previous.generationId === patch.generationId ? now - previous.recordedAt : 0, payload: { status: patch.status ?? null, answerChars, reasoningChars, answerCharsDelta, reasoningCharsDelta } });
          }
          streamDiagnosticWindowRef.current = { generationId: patch.generationId, recordedAt: now, answerChars, reasoningChars };
        }
        if (generationStateRef.current && patch.generationId) {
          const nextPhase = terminal ? 'terminal' : patch.thinkingEndedAt || patch.content?.trim() ? 'answer' : patch.reasoningText?.trim() ? 'reasoning' : 'first_byte';
          transitionGenerationPhase(nextPhase);
        }
        applyOrBufferStreamingMessagePatch(targetThreadId, generation, patch);
      },
      onSettled: () => {
        if (!isCurrentStream(targetThreadId, generation) || !screenMountedRef.current) return;
        if (generationStateRef.current && generationStateRef.current.phase !== 'terminal' && generationStateRef.current.phase !== 'final_persisted' && generationStateRef.current.phase !== 'ui_stable') {
          transitionGenerationPhase('terminal');
        }
        const keepReadBufferFrozen = shouldKeepReadBufferFrozenOnSettled({
          hasPendingReadBuffer: hasPendingStreamingReadBuffer(),
          bottomLocked: bottomLockedRef.current,
          userScrolledAwayFromBottom: userScrolledAwayFromBottomRef.current,
          offsetY: messageScrollOffsetRef.current,
        });
        const terminalBufferedPatch = bufferedStreamingPatchRef.current;
        if (keepReadBufferFrozen) {
          // Patch #1: Decouple read-buffer freeze from isStreaming. Never flush buffered content
          // into index 0 of the inverted list while user is still reading upper history.
          if (currentAssistantMessageId) {
            freezeVisibleStreamingMessage(currentAssistantMessageId);
          }
          streamingReadBufferActiveRef.current = true;
          pendingFinalReloadRef.current = true;
          pendingStreamingTailCommitRef.current = true;
          hasBufferedStreamingUpdateRef.current = true;
          setHasBufferedScrollUpdates(true);
          pendingFinalStreamingIdentityRef.current =
            activeStreamingIdentityRef.current;
          setGenerating(false);
          refreshSystemAssistantTask(currentAssistantMessageId);
          activeAssistantIdRef.current = null;
          setActiveAssistantId(null);
          setPendingMessageActionId(null);
          clearGenerationSubscription();
          syncScrollToLatestVisibility();
          reconcileActiveTweakPatch();
          return;
        }
        if (terminalBufferedPatch && (terminalBufferedPatch.status === 'completed' || terminalBufferedPatch.status === 'failed' || terminalBufferedPatch.status === 'stopped')) {
          applyStreamingMessagePatch(terminalBufferedPatch);
        }
        setGenerating(false);
        refreshSystemAssistantTask(currentAssistantMessageId);
        activeAssistantIdRef.current = null;
        setActiveAssistantId(null);
        setPendingMessageActionId(null);
        clearGenerationSubscription();
        void (async () => {
          reconcileActiveTweakPatch();
          await reloadContinuityMilestones(targetThreadId);
          await reloadMemoryCaptures(targetThreadId);
          if (isCurrentStream(targetThreadId, generation)) {
            clearActiveStreamingIdentity();
          }
        })();
      },
      onUpdated: () => {
        if (!isCurrentStream(targetThreadId, generation)) {
          return;
        }
        void reloadThreadTitle(targetThreadId);
      },
    };
  }

  function beginStreamingRequest(
    targetThreadId: string,
    pendingUserMessage?: {
      attachments?: AiComposerAttachment[];
      branchRootMessageId: string | null;
      branchVersionIndex: number | null;
      content: string;
      createdAt: string;
      hasAttachments: boolean;
      resetContext?: boolean;
      tempAssistantMessageId?: string;
      tempMessageId?: string;
    },
  ): {
    generation: number;
    subscriber: AiGenerationSubscriber;
  } {
    clearGenerationSubscription();
    resetStreamingReadBufferState();
    clearActiveStreamingIdentity();
    activeStreamGenerationRef.current += 1;
    nextRequestId('messages');
    activeThreadIdRef.current = targetThreadId;
    const generation = activeStreamGenerationRef.current;
    return {
      generation,
      subscriber: createGenerationSubscriber(
        targetThreadId,
        generation,
        pendingUserMessage,
      ),
    };
  }

  function beginGenerationAction(): number | null {
    if (generationBusyRef.current) {
      return null;
    }
    generationBusyRef.current = true;
    generationActionTokenRef.current += 1;
    return generationActionTokenRef.current;
  }

  function finishGenerationAction(actionToken: number) {
    if (generationActionTokenRef.current === actionToken) {
      generationBusyRef.current = false;
    }
  }

  function isGenerationActionCurrent(actionToken: number): boolean {
    return (
      generationBusyRef.current &&
      generationActionTokenRef.current === actionToken
    );
  }

  function cancelGenerationAction() {
    generationActionTokenRef.current += 1;
    generationBusyRef.current = false;
  }

  function abortActiveStreamingRequest() {
    void flushActiveStreamingSnapshot();
    clearGenerationSubscription();
    clearActiveStreamingIdentity();
    activeStreamGenerationRef.current += 1;
  }

  function hasPendingStreamingReadBuffer(): boolean {
    return (
      streamingReadBufferActiveRef.current ||
      hasBufferedStreamingUpdateRef.current ||
      pendingFinalReloadRef.current
    );
  }

  function setScrollToLatestVisible(nextValue: boolean) {
    if (showScrollToLatestRef.current === nextValue) {
      return;
    }
    showScrollToLatestRef.current = nextValue;
    setShowScrollToLatest(nextValue);
  }

  function syncScrollToLatestVisibility(offsetY = messageScrollOffsetRef.current) {
    const hasBuffered =
      hasBufferedStreamingUpdateRef.current || pendingFinalReloadRef.current;
    const nextShowScrollToLatest = shouldShowScrollToLatest(offsetY, hasBuffered);
    setScrollToLatestVisible(nextShowScrollToLatest);
  }

  function getStreamingBubbleWidth() {
    const screenWidth = Dimensions.get("window").width;
    return (
      getLatestAssistantBubbleContentWidth() ??
      getAssistantBubbleContentWidthFallback({
        bubbleHorizontalPadding: spacing[3],
        messageStackRatio: 1,
        pagePaddingHorizontal: layout.pagePaddingHorizontal,
        screenWidth,
      })
    );
  }

  function freezeVisibleStreamingMessage(messageId: string) {
    if (frozenStreamingMessageByIdRef.current.has(messageId)) {
      return;
    }
    const visibleMessage = messagesRef.current.find(
      (message) => message.id === messageId,
    );
    if (visibleMessage) {
      const streamingIdentity = activeStreamingIdentityRef.current;
      const streamingSnapshot =
        streamingIdentity?.messageId === messageId
          ? getStreamingMessageSnapshot(streamingIdentity)
          : null;
      if (streamingIdentity?.messageId === messageId) {
        const contentWatermarkKey = buildStreamingWatermarkKey(
          streamingIdentity,
          "content",
        );
        if (hasStreamingWatermark(contentWatermarkKey)) {
          frozenVisibleCharsByMessageIdRef.current.set(
            messageId,
            getStreamingWatermark(contentWatermarkKey),
          );
        }
      }
      const existingAgentRun = getAgentRunSnapshot(
        space,
        messageId,
        visibleMessage.versionIndex ?? visibleMessage.branchVersionIndex,
      );
      if (existingAgentRun) {
        frozenAgentRunByMessageIdRef.current.set(messageId, existingAgentRun);
      }
      frozenStreamingMessageByIdRef.current.set(
        messageId,
        streamingSnapshot?.hasSnapshot
          ? {
              ...visibleMessage,
              content: streamingSnapshot.content,
              reasoningText: streamingSnapshot.reasoningText,
              status: streamingSnapshot.status,
              updatedAt: new Date(streamingSnapshot.updatedAt).toISOString(),
            }
          : visibleMessage,
      );
    }
  }

  function mergeBufferedStreamingPatch(patch: AiStreamingMessagePatch) {
    const current = bufferedStreamingPatchRef.current;
    if (!current || current.id !== patch.id) {
      bufferedStreamingPatchRef.current = patch;
      return;
    }
    bufferedStreamingPatchRef.current = {
      ...current,
      ...patch,
      status: patch.status ?? current.status,
      content: patch.content ?? current.content,
      reasoningText:
        patch.reasoningText === undefined
          ? current.reasoningText
          : patch.reasoningText,
      errorMessage:
        patch.errorMessage === undefined
          ? current.errorMessage
          : patch.errorMessage,
      providerId:
        patch.providerId === undefined ? current.providerId : patch.providerId,
      modelId: patch.modelId === undefined ? current.modelId : patch.modelId,
      modelSnapshotJson: patch.modelSnapshotJson ?? current.modelSnapshotJson,
      promptSnapshotJson:
        patch.promptSnapshotJson ?? current.promptSnapshotJson,
      createdAt: patch.createdAt ?? current.createdAt,
      completedAt:
        patch.completedAt === undefined
          ? current.completedAt
          : patch.completedAt,
      citations: patch.citations ?? current.citations,
    };
  }

  function preserveReadModeFrozenMessages(
    nextMessages: AiMessageWithCitations[],
  ): AiMessageWithCitations[] {
    if (
      !hasPendingStreamingReadBuffer() ||
      frozenStreamingMessageByIdRef.current.size === 0
    ) {
      return nextMessages;
    }
    return nextMessages.map(
      (message) =>
        frozenStreamingMessageByIdRef.current.get(message.id) ?? message,
    );
  }

  // prettier-ignore
  function preserveLiveStreamingMessages(nextMessages: AiMessageWithCitations[]): AiMessageWithCitations[] {
    const currentLiveMessages = messagesRef.current.filter(
      (message) => message.status === 'generating',
    );
    const nextMessageIds = new Set(nextMessages.map((message) => message.id));
    const missingLiveMessages = currentLiveMessages.filter(
      (message) => !nextMessageIds.has(message.id),
    );
    const mergedMessages = [...nextMessages, ...missingLiveMessages].sort(
      (left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt),
    );
    return mergedMessages.map((message) => {
      const currentIndex = messageIndexByIdRef.current.get(message.id);
      const currentMessage =
        currentIndex == null ? undefined : messagesRef.current[currentIndex];
      let resolvedMessage = message;
      if (currentMessage?.attachments && currentMessage.attachments.length > 0) {
        if (!message.attachments || message.attachments.length < currentMessage.attachments.length) {
          resolvedMessage = { ...message, attachments: currentMessage.attachments };
        }
      }
      if (resolvedMessage.status !== 'generating') {
        return resolvedMessage;
      }
      if (!currentMessage || currentMessage.status !== 'generating') {
        return resolvedMessage;
      }
      const currentContentLength =
        currentMessage.content.length +
        (currentMessage.reasoningText?.length ?? 0);
      const nextContentLength =
        resolvedMessage.content.length + (resolvedMessage.reasoningText?.length ?? 0);
      if (
        currentContentLength === 0 ||
        nextContentLength >= currentContentLength
      ) {
        return resolvedMessage;
      }
      return {
        ...resolvedMessage,
        citations: currentMessage.citations,
        content: currentMessage.content,
        reasoningText: currentMessage.reasoningText,
        updatedAt: currentMessage.updatedAt,
      };
    });
  }

  function resetStreamingReadBufferState() {
    thinkingHeaderReadingRef.current = null;
    if (liveStreamingRestoreAnimationFrameRef.current != null) {
      cancelAnimationFrame(liveStreamingRestoreAnimationFrameRef.current);
      liveStreamingRestoreAnimationFrameRef.current = null;
    }
    pendingStreamingTailCommitRef.current = false;
    visibleStreamingTailMessageIdsRef.current.clear();
    streamingReadBufferActiveRef.current = false;
    bufferedStreamingPatchRef.current = null;
    pendingFinalReloadRef.current = false;
    pendingFinalStreamingIdentityRef.current = null;
    hasBufferedStreamingUpdateRef.current = false;
    setHasBufferedScrollUpdates(false);
    frozenStreamingMessageByIdRef.current.clear();
    frozenVisibleCharsByMessageIdRef.current.clear();
    frozenAgentRunByMessageIdRef.current.clear();
    lastExplicitGestureDirectionRef.current = 'undetermined';
    nestedHorizontalGestureIdsRef.current.clear();
    bottomLockedRef.current = true;
    isNearBottomRef.current = true;
    escapedFromLockRef.current = false;
    isUserDraggingRef.current = false;
    isTouchActiveRef.current = false;
    isMomentumScrollingRef.current = false;
    messageScrollOffsetRef.current = 0;
    previousMessageScrollOffsetRef.current = 0;
    scrollingTowardLatestRef.current = true;
    userScrolledAwayFromBottomRef.current = false;
    setScrollToLatestVisible(false);
    if (userScrollIdleTimeoutRef.current) {
      clearTimeout(userScrollIdleTimeoutRef.current);
      userScrollIdleTimeoutRef.current = null;
    }
    if (shrinkSettlementTimeoutRef.current) {
      clearTimeout(shrinkSettlementTimeoutRef.current);
      shrinkSettlementTimeoutRef.current = null;
    }

    resetStreamingTailOccupancy();
  }

  function markIntentionalLatestJump() {
    bottomLockedRef.current = true;
    isNearBottomRef.current = true;
    escapedFromLockRef.current = false;
    messageScrollOffsetRef.current = 0;
    previousMessageScrollOffsetRef.current = 0;
    scrollingTowardLatestRef.current = true;
    userScrolledAwayFromBottomRef.current = false;
    setScrollToLatestVisible(false);
    allowFullShrinkSettlementRef.current = true;
    syncTailViewportPolicyForCurrentTailState();
  }

  const scrollToLatestMessage = useCallback(
    (animated = true, force = false) => {
      if (!force && userScrolledAwayFromBottomRef.current) {
        return;
      }
      if (force) {
        messageScrollOffsetRef.current = 0;
        previousMessageScrollOffsetRef.current = 0;
        scrollingTowardLatestRef.current = true;
      }
      messageListRef.current?.scrollToOffset({ animated, offset: 0 });
    },
    [],
  );

  const followLatestMessage = useCallback(
    (animated = true) => {
      thinkingHeaderReadingRef.current = null;
      userScrolledAwayFromBottomRef.current = false;
      bottomLockedRef.current = true;
      isNearBottomRef.current = true;
      escapedFromLockRef.current = false;
      messageScrollOffsetRef.current = 0;
      previousMessageScrollOffsetRef.current = 0;
      scrollingTowardLatestRef.current = true;
      setScrollToLatestVisible(false);
      syncTailViewportPolicyForCurrentTailState();
      scrollToLatestMessage(animated, true);
    },
    [scrollToLatestMessage, syncTailViewportPolicyForCurrentTailState],
  );

  const handleMessageTouchStart = useCallback(
    (event: NativeSyntheticEvent<NativeTouchEvent>) => {
      isTouchActiveRef.current = true;
      setComposerDismissPopoverSignal((n) => n + 1);
      clearLatestJumpTimeouts();
      clearComposerFocusVisibilityTimeouts();
      reconcileAllowFollowLatestRef.current = false;
      if (Platform.OS === 'android') {
        setDynamicDecelerationRate((prev) => (prev !== 0.995 ? 0.995 : prev));
      }
      messageTouchStartYRef.current = event.nativeEvent.pageY;
      messageTouchDirectionRef.current = 'undetermined';
      lastExplicitGestureDirectionRef.current = 'undetermined';
    },
    [],
  );

  const handleMessageTouchMove = useCallback(
    (event: NativeSyntheticEvent<NativeTouchEvent>) => {
      const startY = messageTouchStartYRef.current;
      if (startY == null) return;
      const nextDirection = resolveScrollToLatestGestureDirection(
        messageTouchDirectionRef.current,
        event.nativeEvent.pageY - startY,
      );
      messageTouchDirectionRef.current = nextDirection;
      if (nextDirection !== 'undetermined') {
        lastExplicitGestureDirectionRef.current = nextDirection;
      }
    },
    [],
  );

  const resetMessageTouchGesture = useCallback(() => {
    isTouchActiveRef.current = false;
    messageTouchStartYRef.current = null;
    messageTouchDirectionRef.current = 'undetermined';
    // Keep lastExplicitGestureDirectionRef intact for onScrollEndDrag / onMomentumScrollEnd.
  }, []);

  const handleMessageListContentSizeChange = useCallback((_: number, contentHeight: number) => {
    messageContentHeightRef.current = Math.max(0, Math.round(contentHeight));
    lastContentSizeHeightRef.current = messageContentHeightRef.current;
    committedSpacerHeightRef.current = thinkingAnchorSpacerRef.current;
    uncommittedLayoutDeltaRef.current = 0;
    if (pendingThinkingAnchorOffsetRef.current !== null && messageViewportHeightRef.current > 0) {
      const maxOffset = Math.max(0, messageContentHeightRef.current - messageViewportHeightRef.current);
      const targetOffset = Math.min(maxOffset, Math.max(0, pendingThinkingAnchorOffsetRef.current));
      pendingThinkingAnchorOffsetRef.current = null;
      nativeMessageScrollOffsetRef.current = targetOffset;
      messageScrollOffsetRef.current = targetOffset;
      previousMessageScrollOffsetRef.current = targetOffset;
      messageListRef.current?.scrollToOffset({ animated: false, offset: targetOffset });
    }
    recordBlankScreenIncidentIfNeeded();
    if (!isInitialMessageLoading && invertedMessageItems.length === 0 && activeThreadIdRef.current) {
      recordDiagnosticIncident({ id: `blank_${space}_${Date.now()}`, space, incidentType: 'message_list_empty', severity: 'error', fingerprint: `message_list_empty:${activeThreadIdRef.current}`, occurredAtUtc: new Date().toISOString(), traceId: diagnosticTraceIdRef.current, generationId: activeStreamingIdentityRef.current?.generationId, payload: { state: { generating, isMessageListReady }, metrics: { messageCount: 0 }, anomalies: ['message_list_empty'] } });
    }
    if (!isInitialMessageLoading && invertedMessageItems.length > 0) {
      const layoutKey = `${activeThreadIdRef.current ?? "new"}:${invertedMessageItems.length}`;
      if (chatFirstLayoutKeyRef.current !== layoutKey) {
        chatFirstLayoutKeyRef.current = layoutKey;
        recordDiagnosticEvent({ eventType: "chat_content_layout", space, traceId: diagnosticTraceIdRef.current, durationMs: Date.now() - chatPageLoadStartedAtRef.current, payload: { itemCount: invertedMessageItems.length, threadSelected: Boolean(activeThreadIdRef.current) } });
      }
      if (!isMessageListReady && !pendingSearchScrollMessageIdRef.current) {
        // First layout with real data: the inverted list starts at offset 0
        // (= latest message), but initial layout adjustments can shift it
        // during the initial render burst. Force it back unconditionally so the
        // user always lands on the newest message after the skeleton hides.
        // Skip when a search anchor is pending — that scroll will be handled
        // by scheduleSearchTargetScroll instead.
        messageListRef.current?.scrollToOffset({ animated: false, offset: 0 });
        setTimeout(() => {
          if (screenMountedRef.current) {
            setIsMessageListReady(true);
          }
        }, 80);
      } else if (!isMessageListReady) {
        setIsMessageListReady(true);
      }
    }
  }, [invertedMessageItems.length, isInitialMessageLoading, isMessageListReady, space]);

  const resetThinkingAnchorSpacerIfNeeded = useCallback((offsetY: number) => {
    if (offsetY <= 2 && thinkingAnchorSpacerRef.current > 0) {
      thinkingAnchorSpacerRef.current = 0;
      pendingThinkingAnchorOffsetRef.current = null;
      setThinkingAnchorSpacerHeight(0);
    }
  }, []);

  // prettier-ignore
  const handleMessageScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset } = event.nativeEvent;
    const offsetDelta = contentOffset.y - previousMessageScrollOffsetRef.current;
    nativeMessageScrollOffsetRef.current = contentOffset.y;
    scrollingTowardLatestRef.current = offsetDelta <= 0;
    previousMessageScrollOffsetRef.current = contentOffset.y;
    messageScrollOffsetRef.current = contentOffset.y;
    if (
      thinkingHeaderReadingRef.current &&
      contentOffset.y <= MESSAGE_SAFE_FLUSH_OFFSET &&
      (messageTouchDirectionRef.current === 'toward_latest' ||
        !isUserDraggingRef.current) &&
      offsetDelta < 0
    ) {
      thinkingHeaderReadingRef.current = null;
    }
    if (thinkingHeaderReadingRef.current && !isUserDraggingRef.current && !isTouchActiveRef.current) {
      setScrollToLatestVisible(shouldShowScrollToLatest(contentOffset.y));
      return;
    }
    if (!isUserDraggingRef.current && !isTouchActiveRef.current) {
      resetThinkingAnchorSpacerIfNeeded(contentOffset.y);
    }
    if (
      isUserDraggingRef.current ||
      isTouchActiveRef.current ||
      isMomentumScrollingRef.current
    ) {
      lastUserScrollAtRef.current = Date.now();
    }
    updateStreamingLockStateSnapshot(contentOffset.y);
    syncTailViewportPolicyForCurrentTailState();
    if (messageTouchDirectionRef.current === 'away_from_latest') {
      bottomLockedRef.current = false;
      userScrolledAwayFromBottomRef.current = true;
      allowFullShrinkSettlementRef.current = false;
      // Immediately freeze the live streaming bubble on first upward scroll intent (0ms)
      // instead of waiting for the next SSE chunk to arrive.
      const liveAssistantId = activeAssistantIdRef.current;
      if (
        liveAssistantId &&
        activeStreamingIdentityRef.current?.messageId === liveAssistantId &&
        !streamingReadBufferActiveRef.current
      ) {
        streamingReadBufferActiveRef.current = true;
        hasBufferedStreamingUpdateRef.current = true;
        setHasBufferedScrollUpdates(true);
        freezeVisibleStreamingMessage(liveAssistantId);
        forceUpdateTailState();
      }
    } else {
      userScrolledAwayFromBottomRef.current = !isNearBottomRef.current;
    }
    if (
      shouldReattachToLatest({
        direction: messageTouchDirectionRef.current,
        offsetY: contentOffset.y,
        isDragging: isUserDraggingRef.current || isTouchActiveRef.current,
        isThinkingReadingPaused: Boolean(thinkingHeaderReadingRef.current),
        offsetDelta,
      })
    ) {
      resetMessageTouchGesture();
      followLatestMessage(false);
      return;
    }
    const nextShowScrollToLatest = shouldShowScrollToLatest(
      contentOffset.y,
      hasBufferedStreamingUpdateRef.current || pendingFinalReloadRef.current,
    );
    setScrollToLatestVisible(nextShowScrollToLatest);
    scheduleStreamingTailReconcile("scroll");
  }, [followLatestMessage, resetMessageTouchGesture, resetThinkingAnchorSpacerIfNeeded, scheduleStreamingTailReconcile, syncTailViewportPolicyForCurrentTailState, updateStreamingLockStateSnapshot]);

  const queueFollowLatestMessageAfterLayout = useCallback(
    (animated = false) => {
      requestAnimationFrame(() => {
        if (
          !screenMountedRef.current ||
          isTouchActiveRef.current ||
          isUserDraggingRef.current ||
          isMomentumScrollingRef.current ||
          userScrolledAwayFromBottomRef.current
        ) {
          return;
        }
        followLatestMessage(animated);
      });
    },
    [followLatestMessage],
  );

  const preserveThinkingHeaderAnchor = useCallback((offsetDelta: number) => {
    if (!screenMountedRef.current || !Number.isFinite(offsetDelta)) return;
    uncommittedLayoutDeltaRef.current += offsetDelta;
    const desiredOffset = Math.max(0, nativeMessageScrollOffsetRef.current + offsetDelta);
    if (offsetDelta < 0) {
      resetThinkingAnchorSpacerIfNeeded(desiredOffset);
    }
    const viewportH = Math.max(1, messageViewportHeightRef.current);
    const uncommittedSpacer = Math.max(0, thinkingAnchorSpacerRef.current - committedSpacerHeightRef.current);
    const projectedContentHeight = Math.max(
      messageContentHeightRef.current,
      lastContentSizeHeightRef.current + uncommittedLayoutDeltaRef.current + uncommittedSpacer,
    );
    const effectiveMaxOffset = Math.max(0, projectedContentHeight - viewportH);
    const needsSpacerExpansion = desiredOffset > effectiveMaxOffset;
    if (needsSpacerExpansion) {
      const extraSpacer = (desiredOffset - effectiveMaxOffset) + viewportH;
      const neededSpacer = thinkingAnchorSpacerRef.current + extraSpacer;
      thinkingAnchorSpacerRef.current = neededSpacer;
      setThinkingAnchorSpacerHeight(neededSpacer);
      pendingThinkingAnchorOffsetRef.current = desiredOffset;
    }
    const offset = Math.min(effectiveMaxOffset, desiredOffset);
    nativeMessageScrollOffsetRef.current = offset;
    messageScrollOffsetRef.current = offset;
    previousMessageScrollOffsetRef.current = offset;
    if (!thinkingHeaderReadingRef.current) {
      updateStreamingLockStateSnapshot(offset);
      userScrolledAwayFromBottomRef.current = !isNearBottomRef.current;
      setScrollToLatestVisible(shouldShowScrollToLatest(offset));
    }
    messageListRef.current?.scrollToOffset({ animated: false, offset });
    if (!needsSpacerExpansion) {
      requestAnimationFrame(() => {
        if (screenMountedRef.current && pendingThinkingAnchorOffsetRef.current === null) {
          messageListRef.current?.scrollToOffset({ animated: false, offset });
        }
      });
    }
  }, [resetThinkingAnchorSpacerIfNeeded, updateStreamingLockStateSnapshot]);

  useEffect(() => {
    if (!isSystemAssistant) return;
    if (isNearBottomRef.current || !userScrolledAwayFromBottomRef.current) {
      queueFollowLatestMessageAfterLayout(false);
    }
  }, [
    systemAssistantTasksSignature,
    renderableSystemTaskSignature,
    systemAssistantIpsSignature,
    isSystemAssistant,
    queueFollowLatestMessageAfterLayout,
  ]);

  function clearLatestJumpTimeouts() {
    latestJumpTimeoutsRef.current.forEach((timeout) => clearTimeout(timeout));
    latestJumpTimeoutsRef.current = [];
  }

  function scheduleIntentionalLatestJump(animated = false) {
    clearLatestJumpTimeouts();
    markIntentionalLatestJump();
    followLatestMessage(animated);
    queueFollowLatestMessageAfterLayout(animated);
    ACTIVE_LATEST_JUMP_RETRY_DELAYS_MS.forEach((delay) => {
      latestJumpTimeoutsRef.current.push(
        setTimeout(() => {
          if (
            !screenMountedRef.current ||
            isTouchActiveRef.current ||
            isUserDraggingRef.current ||
            isMomentumScrollingRef.current ||
            userScrolledAwayFromBottomRef.current
          ) {
            return;
          }
          markIntentionalLatestJump();
          followLatestMessage(animated || delay > 250);
        }, delay),
      );
    });
  }

  function clearComposerFocusVisibilityTimeouts() {
    composerFocusVisibilityTimeoutsRef.current.forEach((timeout) =>
      clearTimeout(timeout),
    );
    composerFocusVisibilityTimeoutsRef.current = [];
  }

  function scheduleComposerFocusVisibility() {
    clearComposerFocusVisibilityTimeouts();
    followLatestMessage(false);
    COMPOSER_FOCUS_VISIBILITY_DELAYS_MS.forEach((delay) => {
      composerFocusVisibilityTimeoutsRef.current.push(
        setTimeout(() => followLatestMessage(false), delay),
      );
    });
  }

  function handleComposerFocus() {
    void prewarmDefaultAiConnection(space, null, activeThreadIdRef.current);
    if (editingUserMessageIdRef.current) {
      return;
    }
    if (hasPendingStreamingReadBuffer()) {
      return;
    }
    if (assistantReplyTarget?.messageId) {
      scheduleReplyTargetVisibility(assistantReplyTarget.messageId);
      return;
    }
    scheduleComposerFocusVisibility();
  }

  const handleComposerHeightChange = useCallback(() => {
    if (editingUserMessageIdRef.current) {
      return;
    }
    if (pendingSearchScrollMessageIdRef.current) {
      return;
    }
    if (assistantReplyTarget?.messageId) {
      scheduleReplyTargetVisibility(assistantReplyTarget.messageId);
      return;
    }
    if (
      hasPendingStreamingReadBuffer() ||
      userScrolledAwayFromBottomRef.current ||
      !bottomLockedRef.current
    ) {
      scheduleStreamingTailReconcile("composer-height", { forceRender: true });
      return;
    }
    scheduleStreamingTailReconcile("composer-height", {
      allowFollowLatest: true,
      retainWindow: true,
    });
  }, [assistantReplyTarget, scheduleStreamingTailReconcile]);

  function clearInlineEditVisibilityTimeouts() {
    inlineEditVisibilityTimeoutsRef.current.forEach((timeout) =>
      clearTimeout(timeout),
    );
    inlineEditVisibilityTimeoutsRef.current = [];
  }

  function clearReplyTargetVisibilityTimeouts() {
    replyTargetVisibilityTimeoutsRef.current.forEach((timeout) =>
      clearTimeout(timeout),
    );
    replyTargetVisibilityTimeoutsRef.current = [];
  }

  function clearBranchTreeScrollTimeouts() {
    branchTreeScrollTimeoutsRef.current.forEach((timeout) =>
      clearTimeout(timeout),
    );
    branchTreeScrollTimeoutsRef.current = [];
  }

  function clearSearchScrollTimeouts() {
    searchScrollTimeoutsRef.current.forEach((timeout) => clearTimeout(timeout));
    searchScrollTimeoutsRef.current = [];
  }

  function clearSearchHighlightTimeout() {
    if (searchHighlightTimeoutRef.current) {
      clearTimeout(searchHighlightTimeoutRef.current);
      searchHighlightTimeoutRef.current = null;
    }
  }

  function clearVoiceResetTimeout() {
    if (voiceResetTimeoutRef.current) {
      clearTimeout(voiceResetTimeoutRef.current);
      voiceResetTimeoutRef.current = null;
    }
  }

  function scrollBranchTreeTargetIntoView(messageId: string) {
    if (pendingBranchTreeScrollMessageIdRef.current !== messageId) {
      return;
    }
    const index = invertedMessageIndexById.get(messageId);
    if (index == null) {
      return;
    }
    messageListRef.current?.scrollToIndex({
      animated: true,
      index,
      viewPosition: 0.42,
    });
  }

  // prettier-ignore
  function retryBranchTreeScrollToIndex(info: { averageItemLength: number; index: number }) {
    const targetMessageId = pendingBranchTreeScrollMessageIdRef.current;
    if (!targetMessageId) {
      return;
    }
    const failedMessageId = getMessageItemIdAtIndex(info.index);
    if (failedMessageId !== targetMessageId) {
      return;
    }
    messageListRef.current?.scrollToOffset({
      animated: true,
      offset: Math.max(0, info.averageItemLength * info.index),
    });
    branchTreeScrollTimeoutsRef.current.push(
      setTimeout(
        () => scrollBranchTreeTargetIntoView(targetMessageId),
        INLINE_EDIT_SCROLL_RETRY_DELAY_MS,
      ),
    );
  }

  function scheduleBranchTreeTargetScroll(messageId: string) {
    clearBranchTreeScrollTimeouts();
    branchTreeScrollTimeoutsRef.current =
      BRANCH_TREE_SCROLL_RETRY_DELAYS_MS.map((delay) =>
        setTimeout(() => scrollBranchTreeTargetIntoView(messageId), delay),
      );
  }

  function scrollSearchTargetIntoView(messageId: string) {
    if (pendingSearchScrollMessageIdRef.current !== messageId) {
      return;
    }
    const index = invertedMessageIndexById.get(messageId);
    if (index == null) {
      return;
    }
    messageListRef.current?.scrollToIndex({
      animated: true,
      index,
      viewPosition: 0.42,
    });
  }

  // prettier-ignore
  function retrySearchScrollToIndex(info: { averageItemLength: number; index: number }) {
    const targetMessageId = pendingSearchScrollMessageIdRef.current;
    if (!targetMessageId) {
      return;
    }
    const failedMessageId = getMessageItemIdAtIndex(info.index);
    if (failedMessageId !== targetMessageId) {
      return;
    }
    messageListRef.current?.scrollToOffset({
      animated: true,
      offset: Math.max(0, info.averageItemLength * info.index),
    });
    searchScrollTimeoutsRef.current.push(
      setTimeout(
        () => scrollSearchTargetIntoView(targetMessageId),
        INLINE_EDIT_SCROLL_RETRY_DELAY_MS,
      ),
    );
  }

  function scheduleSearchTargetScroll(messageId: string) {
    clearSearchScrollTimeouts();
    searchScrollTimeoutsRef.current = SEARCH_SCROLL_RETRY_DELAYS_MS.map(
      (delay) => setTimeout(() => scrollSearchTargetIntoView(messageId), delay),
    );
  }

  function flashSearchHighlight(messageId: string) {
    clearSearchHighlightTimeout();
    setSearchHighlightMessageId(messageId);
    searchHighlightTimeoutRef.current = setTimeout(() => {
      setSearchHighlightMessageId((current) =>
        current === messageId ? null : current,
      );
      searchHighlightTimeoutRef.current = null;
    }, SEARCH_HIGHLIGHT_DURATION_MS);
  }

  function scrollInlineEditMessageIntoView(messageId: string) {
    if (editingUserMessageIdRef.current !== messageId) {
      return;
    }
    if (inlineEditSafeVisibleMessageIdsRef.current.has(messageId)) {
      return;
    }
    const index = invertedMessageIndexById.get(messageId);
    if (index == null) {
      return;
    }
    messageListRef.current?.scrollToIndex({
      animated: true,
      index,
      viewPosition: 0.42,
    });
  }

  function retryInlineEditScrollToIndex(info: {
    averageItemLength: number;
    index: number;
  }) {
    const failedMessageId = getMessageItemIdAtIndex(info.index);
    if (
      !failedMessageId ||
      editingUserMessageIdRef.current !== failedMessageId ||
      inlineEditSafeVisibleMessageIdsRef.current.has(failedMessageId)
    ) {
      return;
    }
    messageListRef.current?.scrollToOffset({
      animated: true,
      offset: Math.max(0, info.averageItemLength * info.index),
    });
    inlineEditVisibilityTimeoutsRef.current.push(
      setTimeout(
        () => scrollInlineEditMessageIntoView(failedMessageId),
        INLINE_EDIT_SCROLL_RETRY_DELAY_MS,
      ),
    );
  }

  function scheduleInlineEditVisibility(messageId: string) {
    clearInlineEditVisibilityTimeouts();
    inlineEditVisibilityTimeoutsRef.current =
      INLINE_EDIT_VISIBILITY_SCROLL_DELAYS_MS.map((delay) =>
        setTimeout(() => scrollInlineEditMessageIntoView(messageId), delay),
      );
  }

  function scrollReplyTargetMessageIntoView(messageId: string) {
    if (pendingReplyTargetScrollMessageIdRef.current !== messageId) {
      return;
    }
    if (inlineEditSafeVisibleMessageIdsRef.current.has(messageId)) {
      return;
    }
    const index = invertedMessageIndexById.get(messageId);
    if (index == null) {
      return;
    }
    messageListRef.current?.scrollToIndex({
      animated: true,
      index,
      viewPosition: 0.42,
    });
  }

  function retryReplyTargetScrollToIndex(info: {
    averageItemLength: number;
    index: number;
  }) {
    const failedMessageId = getMessageItemIdAtIndex(info.index);
    if (
      !failedMessageId ||
      pendingReplyTargetScrollMessageIdRef.current !== failedMessageId ||
      inlineEditSafeVisibleMessageIdsRef.current.has(failedMessageId)
    ) {
      return;
    }
    messageListRef.current?.scrollToOffset({
      animated: true,
      offset: Math.max(0, info.averageItemLength * info.index),
    });
    replyTargetVisibilityTimeoutsRef.current.push(
      setTimeout(
        () => scrollReplyTargetMessageIntoView(failedMessageId),
        INLINE_EDIT_SCROLL_RETRY_DELAY_MS,
      ),
    );
  }

  function scheduleReplyTargetVisibility(messageId: string) {
    clearReplyTargetVisibilityTimeouts();
    pendingReplyTargetScrollMessageIdRef.current = messageId;
    replyTargetVisibilityTimeoutsRef.current =
      INLINE_EDIT_VISIBILITY_SCROLL_DELAYS_MS.map((delay) =>
        setTimeout(() => scrollReplyTargetMessageIntoView(messageId), delay),
      );
  }

  function handleMessageScrollToIndexFailed(info: {
    averageItemLength: number;
    index: number;
  }) {
    retryInlineEditScrollToIndex(info);
    retryReplyTargetScrollToIndex(info);
    retryBranchTreeScrollToIndex(info);
    retrySearchScrollToIndex(info);
  }

  function showLatestMessageVersion(messageId: string) {
    setSelectedVersionByMessageId((current) => {
      if (!(messageId in current)) {
        return current;
      }
      const next = { ...current };
      delete next[messageId];
      return next;
    });
  }

  function getActiveBranchForNextMessage(): {
    branchRootMessageId: string;
    branchVersionIndex: number;
  } | null {
    return getActiveBranchForNextMessageFromVisibleMessages(
      visibleMessages,
      selectedVersionByMessageId,
    );
  }

  function getActiveBranchForSelection(selectionMap: Record<string, number>): AiBranchScope | null {
    const visibleBranchMessages = messages.filter((message) =>
      messageMatchesSelectedBranchPath(message, messagesById, selectionMap),
    );
    return getActiveBranchForNextMessageFromVisibleMessages(
      visibleBranchMessages,
      selectionMap,
    );
  }

  function getCurrentBranchScopesForSelection(
    selectionMap: Record<string, number>,
  ): AiBranchScope[] {
    const explicitScopes = Object.entries(selectionMap).map(
      ([branchRootMessageId, branchVersionIndex]) => ({
        branchRootMessageId,
        branchVersionIndex,
      }),
    );
    const activeBranch = getActiveBranchForSelection(selectionMap);
    if (!activeBranch) {
      return explicitScopes;
    }
    if (
      explicitScopes.some(
        (scope) =>
          scope.branchRootMessageId === activeBranch.branchRootMessageId,
      )
    ) {
      return explicitScopes;
    }
    return [...explicitScopes, activeBranch];
  }

  function branchScopesFromSelectionMap(
    selectionMap: Record<string, number>,
  ): AiBranchScope[] {
    return Object.entries(selectionMap).map(
      ([branchRootMessageId, branchVersionIndex]) => ({
        branchRootMessageId,
        branchVersionIndex,
      }),
    );
  }

  function getCurrentBranchScopes(): AiBranchScope[] {
    return getCurrentBranchScopesForSelection(selectedVersionByMessageId);
  }

  function getPersistedCurrentBranchScopes(): AiBranchScope[] {
    return persistedCurrentBranchScopes.length > 0
      ? persistedCurrentBranchScopes
      : getCurrentBranchScopes();
  }

  const favoriteBranchIdentityState = useMemo(() => {
    const branchScopes = getPersistedCurrentBranchScopes();
    const normalizedScopes = branchScopes.slice().sort((left, right) => {
      const rootCompare = left.branchRootMessageId.localeCompare(
        right.branchRootMessageId,
      );
      return rootCompare !== 0
        ? rootCompare
        : left.branchVersionIndex - right.branchVersionIndex;
    });
    return {
      branchScopeSignature: JSON.stringify(normalizedScopes),
      branchScopes,
    };
  }, [persistedCurrentBranchScopes, selectedVersionByMessageId]);

  function buildMessageFavoriteIdentity(
    message: AiMessageWithCitations,
  ): MessageFavoriteIdentity {
    const key = [
      space,
      message.id,
      favoriteBranchIdentityState.branchScopeSignature,
      message.versionIndex ?? "current",
    ].join("|");
    return {
      branchScopes: favoriteBranchIdentityState.branchScopes,
      key,
      messageVersionIndex: message.versionIndex,
    };
  }

  const favoriteIdentityByMessageId = useMemo(() => {
    const next = new Map<string, MessageFavoriteIdentity>();
    for (const message of visibleMessages) {
      next.set(message.id, buildMessageFavoriteIdentity(message));
    }
    return next;
  }, [favoriteBranchIdentityState, space, visibleMessages]);

  const assistantFavoriteKeyState = useMemo(() => {
    // prettier-ignore
    const keys = Array.from(favoriteIdentityByMessageId.values()).map((identity) => identity.key);
    return {
      keys,
      // prettier-ignore
      signature: keys.join('\u001f'),
    };
  }, [favoriteIdentityByMessageId]);

  const applyDisplayTitle = useCallback(
    (title: string) => {
      if (title === displayTitleRef.current) {
        return;
      }
      displayTitleRef.current = title;
      setDisplayTitle(title);
      onThreadTitleChange?.(title);
    },
    [onThreadTitleChange],
  );

  function rebuildMessageIndex(nextMessages: AiMessageWithCitations[]): void {
    messageIndexByIdRef.current = new Map(
      nextMessages.map((message, index) => [message.id, index]),
    );
  }

  function replaceMessages(nextMessages: AiMessageWithCitations[]): void {
    messagesRef.current = nextMessages;
    rebuildMessageIndex(nextMessages);
    setMessages(nextMessages);
  }

  const reloadContinuityMilestones = useCallback(
    async (targetThreadId: string | null) => {
      const requestId = nextRequestId("continuity");
      if (!targetThreadId) {
        setContinuityMilestones([]);
        return;
      }
      const nextContinuityMilestones = await loadThreadContinuityMilestones(
        space,
        targetThreadId,
      );
      if (!isLatestRequest("continuity", requestId, targetThreadId)) {
        return;
      }
      setContinuityMilestones(nextContinuityMilestones);
    },
    [space],
  );

  const reloadMessages = useCallback(
    async (
      targetThreadId: string | null,
      forceToLatestOrOptions: boolean | ReloadMessagesOptions = false,
      branchScopesOverride?: AiBranchScope[],
      limitOverride?: number,
    ) => {
      const requestStartedAt = Date.now();
      recordDiagnosticEvent({ eventType: "chat_history_load_started", space, traceId: diagnosticTraceIdRef.current, payload: { targetThread: Boolean(targetThreadId), forceToLatest: typeof forceToLatestOrOptions === "boolean" ? forceToLatestOrOptions : Boolean(forceToLatestOrOptions.forceToLatest), anchor: Boolean(typeof forceToLatestOrOptions === "object" && forceToLatestOrOptions.anchorMessageId) } });
      const requestId = nextRequestId("messages");
      const options: ReloadMessagesOptions =
        typeof forceToLatestOrOptions === "object"
          ? forceToLatestOrOptions
          : {
              branchScopes: branchScopesOverride,
              forceToLatest: forceToLatestOrOptions,
              limitOverride,
            };
      if (!targetThreadId) {
        resetStreamingReadBufferState();
        replaceMessages([]);
        setMessageLoadError(null);
        void reloadContinuityMilestones(null);
        setHasEarlierMessages(false);
        olderMessageCursorRef.current = null;
        setMemoryCaptures([]);
        isLoadingEarlierRef.current = false;
        userScrolledAwayFromBottomRef.current = false;
        bottomLockedRef.current = true;
        setScrollToLatestVisible(false);
        return;
      }
      const forceToLatest = options.forceToLatest ?? false;
      const messageLimit = options.limitOverride ?? CHAT_MESSAGE_PAGE_SIZE;
      // An explicit empty route means the main trunk. Never widen it to an
      // unrestricted all-branch query when the persisted route is absent or invalid.
      let branchScopes: AiBranchScope[] | undefined = options.branchScopes;
      if (branchScopes === undefined) {
        try {
          branchScopes = (await loadPersistedAdoptedThreadBranchScopes(space, targetThreadId)) ?? [];
        } catch {
          branchScopes = [];
        }
      }
      const resolvedScopes = branchScopes ?? [];
      const routeSelection = buildBranchSelectionMap(resolvedScopes);
      // Direct message load – avoids the snapshot DB chain that crashed expo-sqlite.
      let nextMessages: AiMessageWithCitations[];
      let nextHasEarlierMessages: boolean;
      let nextOlderCursor: AiMessagePageCursor | null;
      try {
        if (options.anchorMessageId) {
          const page = await loadThreadMessagePageAroundAnchor(space, targetThreadId, {
            anchorMessageId: options.anchorMessageId,
            branchScopes: resolvedScopes,
            limit: messageLimit,
            selectedVersionByMessageId: routeSelection,
          });
          nextMessages = page.messages;
          nextHasEarlierMessages = page.hasEarlierMessages;
          nextOlderCursor = page.olderCursor;
        } else {
          const page = await loadThreadMessagePage(space, targetThreadId, {
            branchScopes: resolvedScopes,
            limit: messageLimit,
            selectedVersionByMessageId: routeSelection,
          });
          nextMessages = page.messages;
          nextHasEarlierMessages = page.hasEarlierMessages;
          nextOlderCursor = page.olderCursor;
        }
      } catch (error) {
        if (isLatestRequest("messages", requestId, targetThreadId)) {
          setMessageLoadError(
            error instanceof Error
              ? `聊天记录加载失败：${error.message}`
              : "聊天记录加载失败，请重试。",
          );
        }
        return;
      }
      if (!screenMountedRef.current || spaceRef.current !== space || !isLatestRequest("messages", requestId, targetThreadId)) {
        return;
      }
      setMessageLoadError(null);
      recordDiagnosticEvent({ eventType: "chat_history_load_completed", space, traceId: diagnosticTraceIdRef.current, durationMs: Date.now() - requestStartedAt, payload: { messageCount: nextMessages.length, hasEarlierMessages: nextHasEarlierMessages, requestId } });
      activeMessageBranchScopesRef.current = resolvedScopes;
      selectedVersionByMessageIdRef.current = buildBranchSelectionMap(resolvedScopes);
      setSelectedVersionByMessageId(selectedVersionByMessageIdRef.current);
      setPersistedCurrentBranchScopes(resolvedScopes);
      olderMessageCursorRef.current = nextOlderCursor;
      setHasEarlierMessages(nextHasEarlierMessages);
      if (forceToLatest) {
        userScrolledAwayFromBottomRef.current = false;
        bottomLockedRef.current = true;
        messageScrollOffsetRef.current = 0;
        previousMessageScrollOffsetRef.current = 0;
        scrollingTowardLatestRef.current = true;
        setScrollToLatestVisible(false);
      }
      // prettier-ignore
      const renderedMessages = preserveLiveStreamingMessages(forceToLatest ? nextMessages : preserveReadModeFrozenMessages(nextMessages));
      replaceMessages(renderedMessages);
      const assistantIds = renderedMessages
        .filter((m) => m.role === 'assistant')
        .map((m) => ({ id: m.id, versionIndex: m.versionIndex ?? m.branchVersionIndex }));
      if (assistantIds.length > 0) {
        void hydrateAgentRunsForMessages(space, assistantIds);
      }
      void reloadContinuityMilestones(targetThreadId);
    },
    [reloadContinuityMilestones, space],
  );

  async function loadPersistedCurrentBranchScopes(targetThreadId: string): Promise<AiBranchScope[]> {
    return runWithDatabaseSpace(space, async (db) => {
      const thread = await aiThreadRepository.findThreadById(
        db,
        targetThreadId,
      );
      if (
        !thread?.currentBranchRootMessageId ||
        thread.currentBranchVersionIndex == null
      ) {
        return [];
      }
      return aiThreadRepository.resolveBranchLineage(
        db,
        thread.currentBranchRootMessageId,
        thread.currentBranchVersionIndex,
      );
    });
  }

  async function syncPersistedCurrentBranchRoute(targetThreadId: string, applySelection = false): Promise<AiBranchScope[]> {
    const currentBranchScopes =
      await loadPersistedCurrentBranchScopes(targetThreadId);
    if (
      !screenMountedRef.current ||
      activeThreadIdRef.current !== targetThreadId
    ) {
      return currentBranchScopes;
    }
    setPersistedCurrentBranchScopes(currentBranchScopes);
    if (applySelection) {
      setSelectedVersionByMessageId(buildBranchSelectionMap(currentBranchScopes));
    }
    return currentBranchScopes;
  }

  async function persistCurrentBranchRoute(activeBranch: AiBranchScope | null): Promise<void> {
    const targetThreadId = activeThreadIdRef.current;
    if (!targetThreadId) {
      return;
    }
    const branchRootMessageId = activeBranch ? activeBranch.branchRootMessageId : null;
    const branchVersionIndex = activeBranch ? activeBranch.branchVersionIndex : null;
    await runWithDatabaseSpace(space, async (db) => {
      await aiThreadRepository.setThreadCurrentBranch(db, {
        branchRootMessageId,
        branchVersionIndex,
        threadId: targetThreadId,
      });
    });
  }

  const applyStreamingMessagePatch = useCallback(
    (patch: AiStreamingMessagePatch) => {
      setMessages((current) => {
        const messageIndex = messageIndexByIdRef.current.get(patch.id);
        if (messageIndex != null && current[messageIndex]?.id === patch.id) {
          const nextMessages = current.slice();
          nextMessages[messageIndex] = applyStreamingPatchToMessage(
            current[messageIndex],
            patch,
          );
          messagesRef.current = nextMessages;
          return nextMessages;
        }
        const nextMessages = current.map((message) =>
          message.id === patch.id
            ? applyStreamingPatchToMessage(message, patch)
            : message,
        );
        messagesRef.current = nextMessages;
        rebuildMessageIndex(nextMessages);
        return nextMessages;
      });
    },
    [],
  );

  const applyOrBufferStreamingMessagePatch = useCallback(
    (
      targetThreadId: string,
      generation: number,
      patch: AiStreamingMessagePatch,
    ) => {
      const streamingIdentity = activeStreamingIdentityRef.current;
      const canPublishLive = Boolean(
        streamingIdentity &&
        patch.id === streamingIdentity.messageId &&
        patch.generationId === streamingIdentity.generationId &&
        shouldUseLiveStreamingPatch(patch) &&
        shouldPublishLiveStreamingPatch(targetThreadId, generation, patch),
      );

      // prettier-ignore
      const canAttachLiveLayout = bottomLockedRef.current && !hasPendingStreamingReadBuffer();

      if (canAttachLiveLayout && canPublishLive && streamingIdentity) {
        publishStreamingMessage(streamingIdentity, {
          content: patch.content,
          reasoningText: patch.reasoningText,
          thinkingEndedAt: patch.thinkingEndedAt,
          status: patch.status === "generating" ? patch.status : undefined,
        });
        requestAnimationFrame(() => {
          const visibleChars = (patch.content?.length ?? 0) + (patch.reasoningText?.length ?? 0);
          lastStreamingUiCommitAtRef.current = Date.now();
          recordStreamingUiCommit({
            ...streamingIdentity,
            backlogAgeMs: 0,
            backlogChars: 0,
            visibleChars,
          });
        });
      }

      if (canAttachLiveLayout) {
        if (canPublishLive) {
          return;
        }
        if (streamingIdentity) {
          publishStreamingMessage(streamingIdentity, {
            content: patch.content,
            reasoningText: patch.reasoningText,
            thinkingEndedAt: patch.thinkingEndedAt,
            status: patch.status === 'generating' || patch.status === 'completed' || patch.status === 'failed' || patch.status === 'stopped' ? patch.status : undefined,
          });
        }
        applyStreamingMessagePatch(patch);
      } else {
        streamingTailPerfDebug.incrementDetachedPatchCount();
        bottomLockedRef.current = false;
        const targetBubbleWidth = getStreamingBubbleWidth();
        const wasReadBufferActive = streamingReadBufferActiveRef.current;
        let didForceTailRender = false;
        streamingReadBufferActiveRef.current = true;
        hasBufferedStreamingUpdateRef.current = true;
        setHasBufferedScrollUpdates(true);
        freezeVisibleStreamingMessage(patch.id);
        const frozen = frozenStreamingMessageByIdRef.current.get(patch.id);
        if (frozen && patch.thinkingEndedAt && frozen.thinkingEndedAt !== patch.thinkingEndedAt) {
          frozenStreamingMessageByIdRef.current.set(patch.id, { ...frozen, thinkingEndedAt: patch.thinkingEndedAt });
          applyStreamingMessagePatch({ id: patch.id, generationId: patch.generationId, thinkingEndedAt: patch.thinkingEndedAt });
        }
        mergeBufferedStreamingPatch(patch);
        // Zero-drift detached read mode: index 0 of the inverted FlatList stays completely frozen
        // while the user is reading upper history; only force a single render on initial detach
        // so the streaming bubble switches into frozenVisibleChars + frozenAgentRun snapshot mode.
        if (!wasReadBufferActive) {
          forceUpdateTailState();
        }

        syncScrollToLatestVisibility();
      }
    },
    [applyStreamingMessagePatch],
  );

  const loadEarlierMessages = useCallback(() => {
    const targetThreadId = activeThreadIdRef.current;
    const beforeCursor = olderMessageCursorRef.current;
    if (!targetThreadId || !beforeCursor || isLoadingEarlierRef.current) {
      return;
    }
    isLoadingEarlierRef.current = true;
    setIsLoadingEarlier(true);
    setMessageLoadError(null);
    const startedAt = Date.now();
    recordDiagnosticEvent({ eventType: "chat_history_page_started", space, traceId: diagnosticTraceIdRef.current, payload: { pageSize: CHAT_MESSAGE_PAGE_SIZE } });
    void (async () => {
      try {
        const page = await loadThreadMessagePage(space, targetThreadId, {
          beforeCursor,
          branchScopes: activeMessageBranchScopesRef.current ?? [],
          limit: CHAT_MESSAGE_PAGE_SIZE,
          selectedVersionByMessageId: selectedVersionByMessageIdRef.current,
        });
        if (
          activeThreadIdRef.current !== targetThreadId
          || olderMessageCursorRef.current !== beforeCursor
        ) {
          return;
        }
        const mergedMessages = mergeOrderedMessagePages(
          page.messages,
          messagesRef.current,
        );
        olderMessageCursorRef.current = page.olderCursor;
        setHasEarlierMessages(page.hasEarlierMessages);
        replaceMessages(mergedMessages);
        const pageAssistantIds = page.messages
          .filter((m) => m.role === 'assistant')
          .map((m) => ({ id: m.id, versionIndex: m.versionIndex ?? m.branchVersionIndex }));
        if (pageAssistantIds.length > 0) {
          void hydrateAgentRunsForMessages(space, pageAssistantIds);
        }
        recordDiagnosticEvent({ eventType: "chat_history_page_completed", space, traceId: diagnosticTraceIdRef.current, durationMs: Date.now() - startedAt, payload: { loadedCount: page.messages.length, totalCount: mergedMessages.length, hasEarlierMessages: page.hasEarlierMessages } });

        if (page.messages.length > 0) {
          const assistantContents = page.messages
            .filter((m) => m.role === 'assistant' && m.content?.trim())
            .map((m) => m.content);
          if (assistantContents.length > 0) {
            let prewarmIndex = 0;
            const prewarmStep = () => {
              if (prewarmIndex >= assistantContents.length) return;
              const nextContent = assistantContents[prewarmIndex++];
              if (nextContent) {
                prewarmMarkdownContent(nextContent);
              }
              if (prewarmIndex < assistantContents.length) {
                setTimeout(prewarmStep, 16);
              }
            };
            setTimeout(prewarmStep, 80);
          }
        }
      } catch (error) {
        setMessageLoadError(
          error instanceof Error
            ? `聊天记录加载失败：${error.message}`
            : "聊天记录加载失败，请重试。",
        );
      } finally {
        isLoadingEarlierRef.current = false;
        if (screenMountedRef.current) {
          setIsLoadingEarlier(false);
        }
      }
    })();
  }, [space]);

  const reloadThreadTitle = useCallback(
    async (targetThreadId: string | null) => {
      const requestId = nextRequestId("title");
      if (!targetThreadId) {
        applyDisplayTitle(resolvedContextTitle);
        return;
      }
      const title = await loadThreadTitle(space, targetThreadId);
      if (title && isLatestRequest("title", requestId, targetThreadId)) {
        applyDisplayTitle(title);
      }
    },
    [applyDisplayTitle, resolvedContextTitle, space],
  );

  const reloadModelLabel = useCallback(
    async (targetThreadId: string | null) => {
      const requestId = nextRequestId("model");
      const { label, iconBrand } = await getCurrentChatModelPresentation(space, targetThreadId);
      if (!isLatestRequest("model", requestId, targetThreadId)) {
        return;
      }
      setModelLabel(label);
      setModelIconBrand(iconBrand);
    },
    [space],
  );

  const reloadParticipantAppearance = useCallback(
    async (targetThreadId: string | null) => {
      const requestId = nextRequestId("avatar");
      if (!targetThreadId) {
        setParticipantAppearance({
          assistantAvatarEnabled: false,
          assistantAvatarUri: null,
          assistantName: null,
          userAvatarEnabled: DEFAULT_AI_USER_AVATAR_ENABLED,
          userAvatarUri: null,
          userNickname: null,
        });
        return;
      }
      const nextAppearanceConfig = await loadThreadMessageAppearanceConfig(
        space,
        targetThreadId,
      );
      const profile = await runWithDatabaseSpace(space, async (db) => ({
        avatarUri: await settingsRepository.getProfileAvatarUri(db),
        nickname: await settingsRepository.getProfileNickname(db),
      }));
      if (!isLatestRequest("avatar", requestId, targetThreadId)) {
        return;
      }
      setParticipantAppearance({
        assistantAvatarEnabled: nextAppearanceConfig.assistantAvatar.avatarEnabled,
        assistantAvatarUri: nextAppearanceConfig.assistantAvatar.avatarUri,
        assistantName: nextAppearanceConfig.assistantName,
        userAvatarEnabled: nextAppearanceConfig.userAvatarEnabled,
        userAvatarUri: profile.avatarUri,
        userNickname: profile.nickname,
      });
    },
    [space],
  );

  const reloadMemoryCaptures = useCallback(
    async (targetThreadId: string | null) => {
      const requestId = nextRequestId("memory");
      if (!targetThreadId) {
        setMemoryCaptures([]);
        return;
      }
      const captures = await listRecentMemoryCaptures(space, targetThreadId);
      if (!isLatestRequest("memory", requestId, targetThreadId)) {
        return;
      }
      setMemoryCaptures(captures);
    },
    [space],
  );

  const reloadRecentThreads = useCallback(async () => {
    try {
      setRecentThreads(await listAiHistoryThreads({ limit: 50, space }));
    } catch {
      // Keep existing list on error; don't blank the sidebar.
    }
  }, [space]);

  const flushBufferedStreamingState = useCallback(
    async ({
      followLatest,
      resetTail = false,
    }: {
      followLatest: boolean;
      resetTail?: boolean;
    }) => {
      const flushGeneration = activeStreamGenerationRef.current;
      pendingStreamingTailCommitRef.current = false;
      const bufferedPatch = bufferedStreamingPatchRef.current;
      const shouldReloadFinal = pendingFinalReloadRef.current;
      const pendingFinalStreamingIdentity =
        pendingFinalStreamingIdentityRef.current;
      const targetThreadId = pendingFinalStreamingIdentity
        ? pendingFinalStreamingIdentity.threadId
        : activeThreadIdRef.current;
      const shouldResetTailAfterFlush =
        resetTail ||
        followLatest ||
        bottomLockedRef.current ||
        messageScrollOffsetRef.current <= MESSAGE_SAFE_FLUSH_OFFSET;

      const wasReadBufferActive = streamingReadBufferActiveRef.current;
      const wasTailNonIdle = streamingTailStateRef.current.status !== "idle";
      streamingReadBufferActiveRef.current = false;
      bufferedStreamingPatchRef.current = null;
      pendingFinalReloadRef.current = false;
      pendingFinalStreamingIdentityRef.current = null;
      hasBufferedStreamingUpdateRef.current = false;
      setHasBufferedScrollUpdates(false);
      frozenStreamingMessageByIdRef.current.clear();
      frozenVisibleCharsByMessageIdRef.current.clear();
      frozenAgentRunByMessageIdRef.current.clear();
      bottomLockedRef.current = bottomLockedRef.current || followLatest || messageScrollOffsetRef.current <= MESSAGE_SAFE_FLUSH_OFFSET;
      isNearBottomRef.current = bottomLockedRef.current || messageScrollOffsetRef.current <= STICK_TO_BOTTOM_OFFSET_PX;
      escapedFromLockRef.current = !isNearBottomRef.current;
      if (followLatest) {
        allowFullShrinkSettlementRef.current = true;
        maybeSettleStreamingTailShrinkDebt("return-to-latest");
        followLatestMessage(false);
      } else {
        setScrollToLatestVisible(false);
      }
      if (bufferedPatch) {
        const streamingIdentity = activeStreamingIdentityRef.current;
        if (
          streamingIdentity &&
          bufferedPatch.id === streamingIdentity.messageId &&
          bufferedPatch.generationId === streamingIdentity.generationId
        ) {
          publishStreamingMessage(streamingIdentity, {
            content: bufferedPatch.content,
            reasoningText: bufferedPatch.reasoningText,
            thinkingEndedAt: bufferedPatch.thinkingEndedAt,
            status:
              bufferedPatch.status === "completed" ||
              bufferedPatch.status === "failed" ||
              bufferedPatch.status === "generating" ||
              bufferedPatch.status === "stopped"
                ? bufferedPatch.status
                : undefined,
          });
        }
        applyStreamingMessagePatch(bufferedPatch);
      }
      if (shouldResetTailAfterFlush) {
        resetStreamingTailOccupancy();
      }
      if (
        wasReadBufferActive &&
        !bufferedPatch &&
        !(shouldResetTailAfterFlush && wasTailNonIdle)
      ) {
        forceUpdateTailState();
      }
      if (shouldReloadFinal && targetThreadId) {
        const terminalBufferedApplied = Boolean(
          bufferedPatch &&
          (bufferedPatch.status === "completed" ||
            bufferedPatch.status === "failed" ||
            bufferedPatch.status === "stopped") &&
          messagesRef.current.some((message) => message.id === bufferedPatch.id),
        );
        const shouldSkipFinalMessageReload =
          terminalBufferedApplied &&
          targetThreadId !== SYSTEM_ASSISTANT_THREAD_ID &&
          !activeDiaryRoleCardIdRef.current;
        if (!shouldSkipFinalMessageReload) {
          await reloadMessages(targetThreadId, followLatest);
          if (!screenMountedRef.current || spaceRef.current !== space || !isCurrentStream(targetThreadId, flushGeneration)) return;
        }
        if (targetThreadId === SYSTEM_ASSISTANT_THREAD_ID) {
          refreshSystemAssistantTask(bufferedPatch?.id ?? null);
        }
        await reloadContinuityMilestones(targetThreadId);
        await reloadMemoryCaptures(targetThreadId);
        if (!screenMountedRef.current || spaceRef.current !== space || !isCurrentStream(targetThreadId, flushGeneration)) return;
        clearStreamingIdentity(pendingFinalStreamingIdentity);
      }
    },
    [
      applyStreamingMessagePatch,
      followLatestMessage,
      maybeSettleStreamingTailShrinkDebt,
      refreshSystemAssistantTask,
      reloadContinuityMilestones,
      reloadMemoryCaptures,
      reloadMessages,
      space,
    ],
  );

  const canRestoreLiveStreamingAtBottom = useCallback(() => {
    if (
      nativeMessageScrollOffsetRef.current > MESSAGE_SAFE_FLUSH_OFFSET ||
      isTouchActiveRef.current ||
      isUserDraggingRef.current ||
      isMomentumScrollingRef.current ||
      Date.now() - lastUserScrollAtRef.current < USER_SCROLL_IDLE_TIMEOUT_MS
    ) {
      return false;
    }
    const tailState = streamingTailStateRef.current;
    const activeLanes = ACTIVE_DETACHED_TAIL_LANES;
    const activeBlocks = tailState.blocks.filter((block) =>
      activeLanes.includes(block.lane),
    );
    if (
      tailState.pendingShrinkHeight > 0 ||
      calculateRemainingStreamingTailHeight(tailState, activeLanes) > 0 ||
      activeBlocks.some(
        (block) =>
          tailState.promotedBlockIds.has(block.blockId) &&
          typeof block.measuredHeight !== "number",
      )
    ) {
      return false;
    }
    return true;
  }, []);

  const restoreLiveStreamingAtBottom = useCallback(() => {
    const tailState = streamingTailStateRef.current;
    if (
      nativeMessageScrollOffsetRef.current <= MESSAGE_SAFE_FLUSH_OFFSET &&
      !isTouchActiveRef.current &&
      !isUserDraggingRef.current &&
      !isMomentumScrollingRef.current &&
      Date.now() - lastUserScrollAtRef.current >= USER_SCROLL_IDLE_TIMEOUT_MS &&
      tailState.pendingShrinkHeight > 0
    ) {
      const settledTailState = settleStreamingTailShrinkDebt({
        allowGeneratingPayoff: true,
        canApplyBlock: (block) =>
          tailState.promotedBlockIds.has(block.blockId),
        previous: tailState,
      });
      if (settledTailState !== tailState) {
        streamingTailStateRef.current = settledTailState;
        forceUpdateTailState();
      }
    }
    if (!canRestoreLiveStreamingAtBottom()) {
      return false;
    }
    if (liveStreamingRestoreAnimationFrameRef.current != null) {
      return true;
    }
    liveStreamingRestoreAnimationFrameRef.current = requestAnimationFrame(() => {
      liveStreamingRestoreAnimationFrameRef.current = null;
      if (!canRestoreLiveStreamingAtBottom()) {
        return;
      }
      pendingStreamingTailCommitRef.current = false;
      void flushBufferedStreamingState({
        followLatest: true,
        resetTail: true,
      });
    });
    return true;
  }, [canRestoreLiveStreamingAtBottom, flushBufferedStreamingState]);

  const commitStreamingTailIfStable = useCallback(() => {
    if (!pendingStreamingTailCommitRef.current) {
      return false;
    }
    if (restoreLiveStreamingAtBottom()) {
      return true;
    }
    const tailState = streamingTailStateRef.current;
    const activeLanes = ACTIVE_DETACHED_TAIL_LANES;
    const activeBlocks = tailState.blocks.filter((block) =>
      activeLanes.includes(block.lane),
    );
    const safeToCommit = canCommitStreamingTailToMessage({
      dragging: isUserDraggingRef.current,
      pendingShrinkHeight: tailState.pendingShrinkHeight,
      replayVisible: Boolean(
        tailState.messageId &&
          visibleStreamingTailMessageIdsRef.current.has(tailState.messageId),
      ),
      remainingTailHeight: calculateRemainingStreamingTailHeight(
        tailState,
        activeLanes,
      ),
      unmeasuredBlockCount: activeBlocks.filter(
        (block) =>
          tailState.promotedBlockIds.has(block.blockId) &&
          typeof block.measuredHeight !== "number",
      ).length,
    });
    if (!safeToCommit) {
      return false;
    }
    pendingStreamingTailCommitRef.current = false;
    void flushBufferedStreamingState({
      followLatest: false,
      resetTail: true,
    });
    return true;
  }, [flushBufferedStreamingState, restoreLiveStreamingAtBottom]);
  commitStreamingTailIfStableRef.current = commitStreamingTailIfStable;

  const requestStreamingTailCommit = useCallback(() => {
    if (!hasPendingStreamingReadBuffer()) {
      pendingStreamingTailCommitRef.current = false;
      return;
    }
    if (nativeMessageScrollOffsetRef.current > MESSAGE_SAFE_FLUSH_OFFSET) {
      return;
    }
    pendingStreamingTailCommitRef.current = true;
    allowFullShrinkSettlementRef.current = true;
    scheduleStreamingTailReconcile("latest-commit-request", {
      forceRender: true,
      retainWindow: true,
    });
    commitStreamingTailIfStableRef.current();
  }, [scheduleStreamingTailReconcile]);

  const handleMessageScrollBeginDrag = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      clearLatestJumpTimeouts();
      clearComposerFocusVisibilityTimeouts();
      reconcileAllowFollowLatestRef.current = false;
      dragStartYRef.current = event.nativeEvent.contentOffset.y;
      dragStartTimeRef.current = Date.now();
      wasCruisingAtDragStartRef.current = isMomentumScrollingRef.current;
      nativeMessageScrollOffsetRef.current = event.nativeEvent.contentOffset.y;
      isUserDraggingRef.current = true;
      lastUserScrollAtRef.current = Date.now();
      scrollingTowardLatestRef.current =
        event.nativeEvent.contentOffset.y <= previousMessageScrollOffsetRef.current;
      previousMessageScrollOffsetRef.current = event.nativeEvent.contentOffset.y;
      messageScrollOffsetRef.current = event.nativeEvent.contentOffset.y;
      updateStreamingLockStateSnapshot(messageScrollOffsetRef.current);
      syncTailViewportPolicyForCurrentTailState();
      if (userScrollIdleTimeoutRef.current) {
        clearTimeout(userScrollIdleTimeoutRef.current);
        userScrollIdleTimeoutRef.current = null;
      }
    },
    [syncTailViewportPolicyForCurrentTailState, updateStreamingLockStateSnapshot],
  );

  const markScrollGestureSettled = useCallback(() => {
    if (userScrollIdleTimeoutRef.current) {
      clearTimeout(userScrollIdleTimeoutRef.current);
    }
    userScrollIdleTimeoutRef.current = setTimeout(() => {
      userScrollIdleTimeoutRef.current = null;
      if (Date.now() - lastUserScrollAtRef.current < USER_SCROLL_IDLE_TIMEOUT_MS) {
        markScrollGestureSettled();
        return;
      }
      isUserDraggingRef.current = false;
      resetThinkingAnchorSpacerIfNeeded(nativeMessageScrollOffsetRef.current);
      scheduleStreamingTailReconcile("scroll-settled", {
        allowFollowLatest:
          !isTouchActiveRef.current &&
          !isUserDraggingRef.current &&
          !thinkingHeaderReadingRef.current &&
          bottomLockedRef.current,
        retainWindow: true,
      });
      if (
        nativeMessageScrollOffsetRef.current <= MESSAGE_SAFE_FLUSH_OFFSET &&
        bottomLockedRef.current &&
        !userScrolledAwayFromBottomRef.current
      ) {
        requestStreamingTailCommit();
      }
    }, USER_SCROLL_IDLE_TIMEOUT_MS);
  }, [requestStreamingTailCommit, resetThinkingAnchorSpacerIfNeeded, scheduleStreamingTailReconcile]);

  const handleMessageMomentumScrollBegin = useCallback(() => {
    isMomentumScrollingRef.current = true;
    clearLatestJumpTimeouts();
    clearComposerFocusVisibilityTimeouts();
  }, []);

  const handleMessageScrollEnd = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const offsetY = event.nativeEvent.contentOffset.y;
      if (Platform.OS === 'android') {
        const dragDistance = Math.abs(offsetY - dragStartYRef.current);
        const dragDuration = Math.max(1, Date.now() - dragStartTimeRef.current);
        const dragVelocity = dragDistance / dragDuration;
        const releaseVelocity = Math.abs(event.nativeEvent.velocity?.y ?? 0);
        const isChainedFling =
          wasCruisingAtDragStartRef.current &&
          Date.now() - lastFlingReleaseTimeRef.current < 450;

        const isLongGlideIntent =
          releaseVelocity > 1.3 ||
          dragVelocity > 1.1 ||
          (dragDistance > 130 && (releaseVelocity > 0.7 || dragVelocity > 0.6)) ||
          isChainedFling;

        if (isLongGlideIntent) {
          lastFlingReleaseTimeRef.current = Date.now();
          setDynamicDecelerationRate((prev) => (prev !== 0.9982 ? 0.9982 : prev));
        } else {
          setDynamicDecelerationRate((prev) => (prev !== 0.995 ? 0.995 : prev));
        }
      }
      nativeMessageScrollOffsetRef.current = offsetY;
      scrollingTowardLatestRef.current =
        offsetY <= previousMessageScrollOffsetRef.current;
      previousMessageScrollOffsetRef.current = offsetY;
      messageScrollOffsetRef.current = offsetY;
      lastUserScrollAtRef.current = Date.now();
      updateStreamingLockStateSnapshot(offsetY);
      syncTailViewportPolicyForCurrentTailState();
      const effectiveDirection =
        messageTouchDirectionRef.current !== 'undetermined'
          ? messageTouchDirectionRef.current
          : lastExplicitGestureDirectionRef.current;
      const preserveDetached = shouldPreserveDetachedOnScrollEnd({
        offsetY,
        explicitDirection: effectiveDirection,
        safeFlushOffset: MESSAGE_SAFE_FLUSH_OFFSET,
      });
      if (preserveDetached) {
        bottomLockedRef.current = false;
        userScrolledAwayFromBottomRef.current = true;
        isUserDraggingRef.current = false;
        syncScrollToLatestVisibility(offsetY);
        markScrollGestureSettled();
        return;
      }
      const hasPendingBufferedFlush = hasBufferedStreamingUpdateRef.current || pendingFinalReloadRef.current;
      if (offsetY <= MESSAGE_SAFE_FLUSH_OFFSET) {
        thinkingHeaderReadingRef.current = null;
        bottomLockedRef.current = true;
        isNearBottomRef.current = true;
        escapedFromLockRef.current = false;
        userScrolledAwayFromBottomRef.current = false;
        isUserDraggingRef.current = false;
        previousMessageScrollOffsetRef.current = 0;
        scrollingTowardLatestRef.current = true;
        resetThinkingAnchorSpacerIfNeeded(offsetY);
        if (!hasPendingBufferedFlush) {
          syncScrollToLatestVisibility(offsetY);
          markScrollGestureSettled();
          return;
        }
        void flushBufferedStreamingState({ followLatest: true, resetTail: true });
        markScrollGestureSettled();
        return;
      }
      syncScrollToLatestVisibility(offsetY);
      markScrollGestureSettled();
    },
    [
      flushBufferedStreamingState,
      markScrollGestureSettled,
      resetThinkingAnchorSpacerIfNeeded,
      syncTailViewportPolicyForCurrentTailState,
      updateStreamingLockStateSnapshot,
    ],
  );

  const handleMessageMomentumScrollEnd = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      isMomentumScrollingRef.current = false;
      if (Platform.OS === 'android') {
        setDynamicDecelerationRate((prev) => (prev !== 0.995 ? 0.995 : prev));
      }
      resetThinkingAnchorSpacerIfNeeded(event.nativeEvent.contentOffset.y);
      handleMessageScrollEnd(event);
      lastExplicitGestureDirectionRef.current = 'undetermined';
    },
    [handleMessageScrollEnd, resetThinkingAnchorSpacerIfNeeded],
  );

  useEffect(() => {
    const tailState = streamingTailStateRef.current;
    if (
      !generating ||
      tailState.status !== "detached" ||
      tailViewportPolicy.hotZone === "cold"
    ) {
      return;
    }
    const rafId = requestAnimationFrame(() => {
      scheduleStreamingTailReconcile("detached-fast-path");
    });
    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [
    generating,
    scheduleStreamingTailReconcile,
    streamingTailVersion,
    tailViewportPolicy.hotZone,
  ]);

  const tailReplayReadinessActive =
    streamingTailStateRef.current.status !== "idle" &&
    tailViewportPolicy.shouldExpandRenderWindow;
  const shouldExpandRenderWindow = tailReplayReadinessActive;
  const tailListMaxToRenderPerBatch = shouldExpandRenderWindow ? 16 : 12;
  const tailListWindowSize = shouldExpandRenderWindow ? 15 : 11;
  const tailListUpdateCellsBatchingPeriod = shouldExpandRenderWindow ? 16 : 30;
  // Disable Android FlatList subview clipping permanently to avoid Fabric inverted-list blank frames on image attachments.
  const tailListRemoveClippedSubviews = Platform.OS === "android" ? false : undefined;

  const handleReturnToLatestPress = useCallback(() => {
    lastExplicitGestureDirectionRef.current = 'toward_latest';
    if (hasPendingStreamingReadBuffer()) {
      void flushBufferedStreamingState({ followLatest: true, resetTail: true });
    } else {
      followLatestMessage(false);
    }
    markScrollGestureSettled();
  }, [flushBufferedStreamingState, followLatestMessage, markScrollGestureSettled]);

  async function renameRecentThread(
    thread: AiThreadHistoryItem,
    title: string,
  ) {
    await renameAiThread(space, thread.id, title);
    await reloadRecentThreads();
    if (thread.id === activeThreadIdRef.current) {
      applyDisplayTitle(title);
    }
  }

  async function deleteRecentThread(thread: AiThreadHistoryItem) {
    await deleteAiThreads(space, [thread.id]);
    await reloadRecentThreads();
    if (thread.id === activeThreadIdRef.current) {
      onNewChat();
    }
  }

  async function togglePinRecentThread(thread: AiThreadHistoryItem, isPinned: boolean) {
    await toggleAiThreadPin(space, thread.id, isPinned);
    await reloadRecentThreads();
  }

  useEffect(() => {
    const nextThreadId = threadId ?? null;
    chatPageLoadStartedAtRef.current = Date.now();
    chatFirstLayoutKeyRef.current = null;
    const nextDisplayTitle =
      contextTitle ??
      (contextType === "ip"
        ? "IP 对话"
        : contextType === "knowledge_base"
          ? "知识库对话"
          : "普通聊天");
    if (activeThreadIdRef.current === nextThreadId) {
      setActiveThreadId(nextThreadId);
      applyDisplayTitle(nextDisplayTitle);
      return;
    }
    activeThreadIdRef.current = nextThreadId;
    setActiveThreadId(nextThreadId);
    thinkingExpandedByMessageIdRef.current.clear();
    thinkingExpectedByMessageIdRef.current.clear();
    clearComposerFocusVisibilityTimeouts();
    clearLatestJumpTimeouts();
    clearInlineEditVisibilityTimeouts();
    clearReplyTargetVisibilityTimeouts();
    clearBranchTreeScrollTimeouts();
    clearSearchScrollTimeouts();
    clearSearchHighlightTimeout();
    inlineEditSafeVisibleMessageIdsRef.current = new Set();
    pendingReplyTargetScrollMessageIdRef.current = null;
    pendingSearchScrollMessageIdRef.current = null;
    editingUserMessageIdRef.current = null;
    setEditingUserMessageId(null);
    resetMultiSelectState();
    setSelectedVersionByMessageId({});
    setMessageLoadError(null);
    setPendingAttachments([]);
    clearGenerationSubscription();
    clearActiveStreamingIdentity();
    activeStreamGenerationRef.current += 1;
    resetStreamingReadBufferState();
    setGenerating(false);
    setActiveAssistantId(null);
    olderMessageCursorRef.current = null;
    setHasEarlierMessages(false);
    setSearchHighlightMessageId(null);
    replaceMessages([]);
    visibleMessagesRef.current = [];
    if (!nextThreadId) {
      setMemoryCaptures([]);
    }
    userScrolledAwayFromBottomRef.current = false;
    bottomLockedRef.current = true;
    setScrollToLatestVisible(false);
    setIsInitialMessageLoading(true);
    setIsMessageListReady(false);
    applyDisplayTitle(nextDisplayTitle);
  }, [applyDisplayTitle, contextTitle, contextType, threadId]);

  // prettier-ignore
  useEffect(() => {
    const targetThreadId = threadId ?? null;
    if (!targetThreadId) {
      void reloadMessages(null, true);
      setIsInitialMessageLoading(false);
      setIsMessageListReady(true);
      return;
    }
    if (
      locallyCreatedThreadIdRef.current === targetThreadId &&
      generationBusyRef.current
    ) {
      locallyCreatedThreadIdRef.current = null;
      setIsInitialMessageLoading(false);
      setIsMessageListReady(true);
      return;
    }
    locallyCreatedThreadIdRef.current = null;
    let cancelled = false;
    const hasSearchTarget = Boolean(searchTargetMessageId);
    void (async () => {
      // ── Prefetch fast path ──────────────────────────────────────────────
      // If the user tapped this thread from the home/history screen, its
      // messages were pre-loaded during the navigation animation.  Try to
      // consume that cached result before touching the database again.
      if (!hasSearchTarget) {
        let prefetched = null;
        try {
          const candidate = await consumeThreadMessagePrefetch(space, targetThreadId);
          if (candidate && await isAdoptedThreadRouteSnapshotCurrent(candidate)) {
            prefetched = candidate;
          }
        } catch {
          // Treat a stale or failed prefetch as a cache miss and use the direct loader.
        }
        if (
          prefetched
          && !cancelled
        ) {
          // Apply data behind the readiness skeleton. The inverted list owns
          // offset zero and reveals only after its first non-empty layout.
          userScrolledAwayFromBottomRef.current = false;
          bottomLockedRef.current = true;
          messageScrollOffsetRef.current = 0;
          previousMessageScrollOffsetRef.current = 0;
          scrollingTowardLatestRef.current = true;
          setScrollToLatestVisible(false);
          activeMessageBranchScopesRef.current = prefetched.branchScopes;
          selectedVersionByMessageIdRef.current = prefetched.selectedVersionByMessageId;
          setSelectedVersionByMessageId(prefetched.selectedVersionByMessageId);
          setPersistedCurrentBranchScopes(prefetched.branchScopes);
          olderMessageCursorRef.current = prefetched.olderCursor;
          setHasEarlierMessages(prefetched.hasEarlierMessages);
          setMessageLoadError(null);
          replaceMessages(prefetched.messages);
          const prefetchedAssistants = prefetched.messages
            .filter((m) => m.role === 'assistant')
            .map((m) => ({ id: m.id, versionIndex: m.versionIndex ?? m.branchVersionIndex }));
          if (prefetchedAssistants.length > 0) {
            void hydrateAgentRunsForMessages(space, prefetchedAssistants);
          }
          setIsInitialMessageLoading(false);
          if (prefetched.messages.length === 0) {
            setIsMessageListReady(true);
          }
          return;
        }
      }
      // ── Normal path (no prefetch hit) ───────────────────────────────────
      if (cancelled) {
        return;
      }
      await reloadMessages(targetThreadId, {
        anchorMessageId: searchTargetMessageId ?? undefined,
        branchScopes: searchTargetBranchScopes,
        forceToLatest: !hasSearchTarget,
      });
      if (!cancelled) {
        setIsInitialMessageLoading(false);
        if (messagesRef.current.length === 0) {
          setIsMessageListReady(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadMessages, searchTargetBranchScopes, searchTargetMessageId, space, threadId]);

  useEffect(() => {
    messagesRef.current = messages;
    rebuildMessageIndex(messages);
  }, [messages]);

  useEffect(() => {
    selectedVersionByMessageIdRef.current = selectedVersionByMessageId;
  }, [selectedVersionByMessageId]);

  useEffect(() => {
    visibleMessagesRef.current = visibleMessages;
  }, [visibleMessages]);

  const lastVisibleMessage = visibleMessages[visibleMessages.length - 1];
  const approvalWatchMessageId =
    lastVisibleMessage?.role === 'assistant' ? lastVisibleMessage.id : null;
  const approvalWatchVersionIndex =
    lastVisibleMessage?.role === 'assistant'
      ? (lastVisibleMessage.versionIndex ?? lastVisibleMessage.branchVersionIndex ?? null)
      : null;

  useEffect(() => {
    if (!activeThreadId || !approvalWatchMessageId) {
      setActiveApprovalRequest((prev) => (prev ? null : prev));
      return;
    }
    const syncPendingApproval = () => {
      const snap = getAgentRunSnapshot(
        space,
        approvalWatchMessageId,
        approvalWatchVersionIndex,
      );
      const pending = snap?.pendingApproval;
      if (pending && pending.status === 'waiting_approval') {
        if (!dismissedApprovalIdsRef.current.has(pending.id)) {
          setActiveApprovalRequest(pending);
        }
      } else {
        setActiveApprovalRequest((prev) => (prev ? null : prev));
      }
    };
    syncPendingApproval();
    return subscribeAgentRunKey(
      space,
      approvalWatchMessageId,
      syncPendingApproval,
      approvalWatchVersionIndex,
    );
  }, [activeThreadId, space, approvalWatchMessageId, approvalWatchVersionIndex]);

  useEffect(() => {
    const favoriteKeys = assistantFavoriteKeyState.keys;
    if (favoriteKeys.length === 0) {
      setFavoriteStateByKey({});
      return;
    }
    let cancelled = false;
    void (async () => {
      // prettier-ignore
      const favoritedKeys = await listFavoriteAssistantMessageKeys({ favoriteKeys, space });
      const entries = favoriteKeys.map(
        (key) => [key, favoritedKeys.has(key)] as const,
      );
      if (!cancelled) {
        setFavoriteStateByKey(Object.fromEntries(entries));
      }
    })().catch((error) => {
      if (!cancelled) {
        const rawMessage = error instanceof Error ? error.message : '';
        const isLockError = /database is locked|finalizeAsync|SQLITE_BUSY|cannot rollback/i.test(rawMessage);
        if (isLockError) {
          // 数据库独占写入时非致命并发锁，静默抑制，绝不泄漏为顶栏报错蓝条打扰用户
          return;
        }
        setErrorMessage(
          error instanceof Error ? error.message : "读取 AI 消息收藏状态失败",
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [assistantFavoriteKeyState.signature, space]);

  useEffect(() => {
    const targetThreadId = threadId ?? null;
    if (!targetThreadId) {
      return undefined;
    }
    const activeTask = aiGenerationManager.getActiveTaskForThread(
      space,
      targetThreadId,
    );
    if (
      !activeTask ||
      (activeTask.assistantMessageId &&
        !aiGenerationManager.hasActiveTask(activeTask.assistantMessageId))
    ) {
      return undefined;
    }
    const { generation, subscriber } = beginStreamingRequest(targetThreadId);
    const unsubscribe = aiGenerationManager.subscribeToThread(
      space,
      targetThreadId,
      subscriber,
    );
    generationSubscriptionRef.current = unsubscribe;
    setGenerating(true);
    activeAssistantIdRef.current = activeTask.assistantMessageId;
    setActiveAssistantId(activeTask.assistantMessageId);
    return () => {
      if (
        isCurrentStream(targetThreadId, generation) &&
        generationSubscriptionRef.current === unsubscribe
      ) {
        clearGenerationSubscription();
      } else {
        unsubscribe();
      }
    };
  }, [threadId, space]);

  useEffect(() => {
    void reloadModelLabel(threadId ?? null);
  }, [modelRefreshKey, reloadModelLabel, threadId]);

  const lastFocusedAppearanceSigRef = useRef<string | null>(null);
  const lastFocusedTitleSigRef = useRef<string | null>(null);

  useEffect(() => {
    const targetId = threadId ?? null;
    if (targetId) {
      lastFocusedAppearanceSigRef.current = `${space}:${targetId}:${getAiAppearanceMutationVersion(space)}:${getRoleCardsMutationVersion(space)}`;
    }
    void reloadParticipantAppearance(targetId);
  }, [reloadParticipantAppearance, space, threadId]);

  useEffect(() => {
    if (!isFocused || !activeThreadId) {
      return;
    }
    const nextAppearanceSig = `${space}:${activeThreadId}:${getAiAppearanceMutationVersion(space)}:${getRoleCardsMutationVersion(space)}`;
    if (lastFocusedAppearanceSigRef.current !== nextAppearanceSig) {
      lastFocusedAppearanceSigRef.current = nextAppearanceSig;
      void reloadParticipantAppearance(activeThreadId);
    }
    const nextTitleSig = `${space}:${activeThreadId}:${getAiThreadsMutationVersion(space)}`;
    if (lastFocusedTitleSigRef.current !== nextTitleSig) {
      lastFocusedTitleSigRef.current = nextTitleSig;
      void reloadThreadTitle(activeThreadId);
    }
  }, [isFocused, activeThreadId, reloadParticipantAppearance, reloadThreadTitle, space]);

  useEffect(() => {
    const targetId = threadId ?? null;
    if (targetId) {
      lastFocusedTitleSigRef.current = `${space}:${targetId}:${getAiThreadsMutationVersion(space)}`;
    }
    void reloadThreadTitle(targetId);
  }, [reloadThreadTitle, space, threadId]);

  useEffect(() => {
    if (!threadId) {
      return;
    }
    return subscribeAiThreadPresentation(space, threadId, () => {
      void reloadThreadTitle(threadId);
    });
  }, [reloadThreadTitle, space, threadId]);

  useEffect(() => {
    if (isInitialMessageLoading) {
      return;
    }
    const interaction = InteractionManager.runAfterInteractions(() => {
      void reloadMemoryCaptures(threadId ?? null);
    });
    return () => interaction.cancel();
  }, [isInitialMessageLoading, reloadMemoryCaptures, threadId]);

  useEffect(() => {
    if (!recordDrawerVisible) {
      return;
    }
    // 借力内存已有的 recentThreads 快照在 0ms 首帧直接渲染抽屉，延后 280ms 待 Reanimated 展开弹簧完全落定后再静默刷新 SQLite，杜绝动画期间重渲染掉帧
    const timer = setTimeout(() => {
      void reloadRecentThreads();
    }, 280);
    return () => clearTimeout(timer);
  }, [recordDrawerVisible, reloadRecentThreads]);

  // ── 新手引导：首次进入聊天页面且未完成引导时触发 ──
  const guideTransitionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!isFocused || aiChatGuideSeenCache[space]) return;
    let cancelled = false;
    let openTimer: ReturnType<typeof setTimeout> | null = null;
    void runWithDatabaseSpace(space, async (db) => {
      const seen = await settingsRepository.getAiChatGuideSeen(db);
      if (seen) {
        aiChatGuideSeenCache[space] = true;
        return;
      }
      if (!cancelled) {
        // 延迟 700ms 等页面完全渲染和转场动画结束后展开左侧栏并进入步骤 1
        openTimer = setTimeout(() => {
          if (cancelled) return;
          setRecordDrawerVisible(true);
          // 步骤 1 在左侧栏展开后显示
          setGuideStep(1);
        }, 700);
      }
    });
    return () => {
      cancelled = true;
      if (openTimer) {
        clearTimeout(openTimer);
      }
      if (guideTransitionTimerRef.current) {
        clearTimeout(guideTransitionTimerRef.current);
        guideTransitionTimerRef.current = null;
      }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── 无 Key 提示：引导已完成，但首条 AI 回复后仍未配置 Key ──
  // 检测时机：generating 从 true 变为 false（流式回复完成）
  useEffect(() => {
    if (generating || noKeyBannerShownRef.current) return;
    // 只在有 AI 回复后触发一次
    const assistantMessages = messages.filter((m) => m.role === 'assistant');
    if (assistantMessages.length === 0) return;
    void runWithDatabaseSpace(space, async (db) => {
      const seen = aiChatGuideSeenCache[space] ?? (await settingsRepository.getAiChatGuideSeen(db));
      if (seen) {
        aiChatGuideSeenCache[space] = true;
      }
      if (!seen) return; // 还在引导流程中，不重叠显示
      // 检查是否有任何 provider 已配置 Key
      const { listProviderCards } = await import('../ai/aiProviderService');
      const cards = await listProviderCards(space);
      const hasAnyKey = cards.some((c) => c.hasApiKey);
      if (!hasAnyKey) {
        noKeyBannerShownRef.current = true;
        setShowNoKeyBanner(true);
      }
    });
  }, [generating, messages, space]);

  useEffect(() => {
    if (isLoadingEarlierRef.current) {
      const timeout = setTimeout(() => {
        isLoadingEarlierRef.current = false;
      }, 250);
      return () => clearTimeout(timeout);
    }
    return undefined;
  }, [messages]);

  useEffect(() => {
    if (!branchTreeSelection) {
      return;
    }
    const selectionKey = [
      branchTreeSelection.branchRootMessageId,
      branchTreeSelection.branchVersionIndex,
      Object.entries(branchTreeSelection.selectionMap)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([messageId, versionIndex]) => `${messageId}:${versionIndex}`)
        .join("|"),
    ].join(":");
    if (appliedBranchTreeSelectionKeyRef.current === selectionKey) {
      return;
    }
    const targetThreadId = threadId;
    if (!targetThreadId) {
      return;
    }
    appliedBranchTreeSelectionKeyRef.current = selectionKey;
    pendingBranchTreeScrollMessageIdRef.current =
      branchTreeSelection.branchRootMessageId;
    const branchTreeScopes = branchScopesFromSelectionMap(branchTreeSelection.selectionMap);
    selectedVersionByMessageIdRef.current = branchTreeSelection.selectionMap;
    setPersistedCurrentBranchScopes(branchTreeScopes);
    setSelectedVersionByMessageId(branchTreeSelection.selectionMap);
    void reloadMessages(targetThreadId, {
      anchorMessageId: branchTreeSelection.branchRootMessageId,
      branchScopes: branchTreeScopes,
      forceToLatest: false,
    });
  }, [branchTreeSelection, reloadMessages, threadId]);

  useEffect(() => {
    const targetMessageId = pendingBranchTreeScrollMessageIdRef.current;
    if (!targetMessageId) {
      return;
    }
    if (
      branchTreeSelection &&
      selectedVersionByMessageId !== branchTreeSelection.selectionMap
    ) {
      return;
    }
    const index = invertedMessageIndexById.get(targetMessageId);
    if (index == null) {
      if (messagesRef.current.length === 0) {
        return;
      }
      if (hasEarlierMessages) {
        loadEarlierMessages();
        return;
      }
      if (!hasEarlierMessages) {
        pendingBranchTreeScrollMessageIdRef.current = null;
        setErrorMessage("已切换路线，但目标消息暂未加载。");
      }
      return;
    }
    clearBranchTreeScrollTimeouts();
    messageListRef.current?.scrollToIndex({
      animated: true,
      index,
      viewPosition: 0.42,
    });
    scheduleBranchTreeTargetScroll(targetMessageId);
    branchTreeScrollTimeoutsRef.current.push(
      setTimeout(
        () => {
          if (pendingBranchTreeScrollMessageIdRef.current === targetMessageId) {
            pendingBranchTreeScrollMessageIdRef.current = null;
          }
        },
        BRANCH_TREE_SCROLL_RETRY_DELAYS_MS.at(-1) ?? 0,
      ),
    );
  }, [
    branchTreeSelection,
    hasEarlierMessages,
    invertedMessageIndexById,
    loadEarlierMessages,
    selectedVersionByMessageId,
  ]);

  useEffect(() => {
    if (!searchTargetMessageId) {
      return;
    }
    const targetKey = searchTargetKey ?? searchTargetMessageId;
    if (appliedSearchTargetKeyRef.current === targetKey) {
      return;
    }
    appliedSearchTargetKeyRef.current = targetKey;
    pendingSearchScrollMessageIdRef.current = searchTargetMessageId;
    flashSearchHighlight(searchTargetMessageId);
    scheduleSearchTargetScroll(searchTargetMessageId);
  }, [searchTargetKey, searchTargetMessageId]);

  useEffect(() => {
    const targetMessageId = pendingSearchScrollMessageIdRef.current;
    if (!targetMessageId) {
      return;
    }
    const index = invertedMessageIndexById.get(targetMessageId);
    if (index == null) {
      if (messagesRef.current.length === 0) {
        return;
      }
      if (hasEarlierMessages) {
        loadEarlierMessages();
        return;
      }
      pendingSearchScrollMessageIdRef.current = null;
      setErrorMessage("没有在当前路线里找到这条搜索结果。");
      return;
    }
    if (inlineEditSafeVisibleMessageIdsRef.current.has(targetMessageId)) {
      pendingSearchScrollMessageIdRef.current = null;
      clearSearchScrollTimeouts();
      flashSearchHighlight(targetMessageId);
      return;
    }
    clearSearchScrollTimeouts();
    messageListRef.current?.scrollToIndex({
      animated: true,
      index,
      viewPosition: 0.42,
    });
    flashSearchHighlight(targetMessageId);
    scheduleSearchTargetScroll(targetMessageId);
  }, [hasEarlierMessages, invertedMessageIndexById, loadEarlierMessages]);

  useEffect(() => {
    // prettier-ignore
    const subscription = AppState.addEventListener('change', (state) => {
      appActiveRef.current = state === "active";
      setAppIsActive(state === "active");
      if (state === 'active') {
        if (spaceRef.current === 'normal' && activeThreadIdRef.current) {
          resumeAgentThreadFromBackground('normal', activeThreadIdRef.current);
        }
        const shouldSkipPickerReload = suppressNextAppStateReloadRef.current;
        suppressNextAppStateReloadRef.current = false;
        const targetThreadId = activeThreadIdRef.current;
        if (targetThreadId) {
          const active = aiGenerationManager.refreshThread(spaceRef.current, targetThreadId);
          if (active) {
            scheduleStreamingTailReconcile('foreground', { forceRender: true });
          } else if (!shouldSkipPickerReload) {
            const hadFinalBuffer = pendingFinalReloadRef.current;
            const resumeGeneration = activeStreamGenerationRef.current;
            void (async () => {
              await flushBufferedStreamingState({ followLatest: false, resetTail: true });
              if (!screenMountedRef.current || activeThreadIdRef.current !== targetThreadId || spaceRef.current !== space || activeStreamGenerationRef.current !== resumeGeneration) return;
              if (!hadFinalBuffer) {
                await reloadMessages(targetThreadId, {
                  branchScopes: activeMessageBranchScopesRef.current ?? [],
                  limitOverride: Math.max(CHAT_MESSAGE_PAGE_SIZE, messagesRef.current.length),
                });
              }
              if (targetThreadId === SYSTEM_ASSISTANT_THREAD_ID) {
                refreshSystemAssistantTask(null);
              }
            })().catch(() => undefined);
          }
          if (targetThreadId === SYSTEM_ASSISTANT_THREAD_ID) {
            refreshSystemAssistantTask(null);
          }
        }
        void reloadRoleDiaries().catch(() => undefined);
        scheduleCompanionMaintenance({ delayMs: 0, space: spaceRef.current });
      }
      if (state !== 'active') {
        if (state === 'background' && spaceRef.current === 'normal' && activeThreadIdRef.current) {
          pauseAgentThreadForBackground('normal', activeThreadIdRef.current);
        }
        voiceSessionActiveRef.current = false;
        voiceCancelledRef.current = true;
        void cancelSpeechRecognition().catch(() => undefined);
        void flushActiveStreamingSnapshot();
        scheduleCompanionMaintenance({ delayMs: 0, space: spaceRef.current });
      }
    });
    return () => subscription.remove();
  }, [reloadRoleDiaries, space, flushBufferedStreamingState, reloadMessages, scheduleStreamingTailReconcile, refreshSystemAssistantTask]);

  useEffect(() => {
    screenMountedRef.current = true;
    return () => {
      screenMountedRef.current = false;
      void flushActiveStreamingSnapshot();
      scheduleCompanionMaintenance({ delayMs: 0, space: spaceRef.current });
      clearComposerFocusVisibilityTimeouts();
      clearLatestJumpTimeouts();
      clearInlineEditVisibilityTimeouts();
      clearReplyTargetVisibilityTimeouts();
      clearBranchTreeScrollTimeouts();
      clearSearchScrollTimeouts();
      clearSearchHighlightTimeout();
      cancelGenerationAction();
      clearGenerationSubscription();
      clearActiveStreamingIdentity();
      activeStreamGenerationRef.current += 1;
      clearVoiceResetTimeout();
      voiceSessionActiveRef.current = false;
      voiceCancelledRef.current = true;
      void cancelSpeechRecognition().catch(() => undefined);
      if (newChatFeedbackTimeoutRef.current) {
        clearTimeout(newChatFeedbackTimeoutRef.current);
        newChatFeedbackTimeoutRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    // Wait until message loading is settled before playing the entrance
    // animation.  Starting the mask fade while the FlatList is still being
    // populated causes the composer to flicker/jump on re-render.
    if (isInitialMessageLoading) {
      return;
    }

    const shouldStart = shouldStartComposerEntrance({
      nextRouteKey: composerEntranceKey,
      playedRouteKeys: playedComposerEntranceKeysRef.current,
      previousRouteKey: previousComposerEntranceKeyRef.current,
      reason: composerEntranceReason,
    });
    previousComposerEntranceKeyRef.current = composerEntranceKey;
    if (!composerEntranceKey || !shouldStart) {
      composerEntranceRunRef.current = null;
      composerEntranceProgress.setValue(1);
      return;
    }

    const run = createComposerEntranceRun(composerEntranceKey);
    composerEntranceRunRef.current = run;

    let cancelled = false;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((reduceMotionEnabled) => {
        // prettier-ignore
        if (cancelled || !isCurrentComposerEntranceRun(composerEntranceRunRef.current, run.key, run.token)) {
          return;
        }
        playedComposerEntranceKeysRef.current.add(composerEntranceKey);
        if (reduceMotionEnabled) {
          composerEntranceProgress.setValue(1);
          return;
        }
        composerEntranceProgress.setValue(0);
        Animated.timing(composerEntranceProgress, {
          duration: COMPOSER_ENTRANCE_DURATION_MS,
          easing: Easing.out(Easing.cubic),
          toValue: 1,
          useNativeDriver: true,
        }).start();
      })
      .catch(() => {
        // prettier-ignore
        if (cancelled || !isCurrentComposerEntranceRun(composerEntranceRunRef.current, run.key, run.token)) {
          return;
        }
        playedComposerEntranceKeysRef.current.add(composerEntranceKey);
        composerEntranceProgress.setValue(1);
      });

    return () => {
      cancelled = true;
      composerEntranceRunRef.current = null;
      composerEntranceProgress.stopAnimation();
    };
  }, [composerEntranceKey, composerEntranceProgress, composerEntranceReason, isInitialMessageLoading]);

  function showNewChatFeedback() {
    if (newChatFeedbackTimeoutRef.current) {
      clearTimeout(newChatFeedbackTimeoutRef.current);
    }
    setNewChatFeedbackVisible(true);
    newChatFeedbackTimeoutRef.current = setTimeout(() => {
      setNewChatFeedbackVisible(false);
      newChatFeedbackTimeoutRef.current = null;
    }, 1400);
  }

  function handleNewChatPress() {
    if (generating) {
      Alert.alert(
        "停止当前回复并新建聊天？",
        "当前已生成内容会保留在原会话。",
        [
          { text: "取消", style: "cancel" },
          {
            text: "停止并新建",
            style: "destructive",
            onPress: () => {
              setNewChatFeedbackVisible(false);
              onNewChat();
              void stopCurrentGeneration({ reloadAfterStop: false }).catch(
                () => undefined,
              );
            },
          },
        ],
      );
      return;
    }

    const alreadyBlankNewChat =
      !activeThreadId &&
      messages.length === 0 &&
      composerText.trim().length === 0 &&
      pendingAttachments.length === 0 &&
      !errorMessage;

    if (alreadyBlankNewChat) {
      showNewChatFeedback();
      return;
    }
    setNewChatFeedbackVisible(false);
    onNewChat();
  }

  async function ensureThread(
    options?: { preserveComposerDraft?: boolean; },
  ): Promise<string | null> {
    if (!screenMountedRef.current) {
      return null;
    }
    if (activeThreadId || activeThreadIdRef.current) {
      return activeThreadId || activeThreadIdRef.current;
    }
    const thread = await createThreadFromContext({
      boundIpId: boundIpId ?? null,
      boundKnowledgeBaseId: boundKnowledgeBaseId ?? null,
      contextType,
      includeIpDocuments,
      space,
      title: resolvedContextTitle,
      webSearchEnabled: webSearchEnabledRef.current,
    });
    if (!screenMountedRef.current) {
      return null;
    }

    const preserveComposerDraft = options?.preserveComposerDraft !== false;
    if (preserveComposerDraft && composerText) {
      void setComposerDraft(thread.id, composerText);
      void clearComposerDraft(draftThreadKey);
    } else if (!preserveComposerDraft) {
      void clearComposerDraft(thread.id);
      void clearComposerDraft(draftThreadKey);
    }
    if (preserveComposerDraft && pendingAttachments.length > 0) {
      void setComposerAttachmentDraft(thread.id, pendingAttachments);
      void clearComposerAttachmentDraft(draftThreadKey);
    } else if (!preserveComposerDraft) {
      void clearComposerAttachmentDraft(thread.id);
      void clearComposerAttachmentDraft(draftThreadKey);
    }

    locallyCreatedThreadIdRef.current = thread.id;
    activeThreadIdRef.current = thread.id;
    setActiveThreadId(thread.id);
    onThreadReady?.(thread.id);
    void reloadModelLabel(thread.id);
    void reloadParticipantAppearance(thread.id);
    void reloadRecentThreads();
    return thread.id;
  }

  async function handleClearSystemChat() {
    Alert.alert('清空记录', '确定要清空与管家的聊天记录吗？', [
      { text: '取消', style: 'cancel' },
      {
        text: '清空',
        style: 'destructive',
        onPress: () => {
          const targetThreadId = activeThreadIdRef.current;
            if (!targetThreadId) return;
          void (async () => {
            try {
              await clearAiThreadMessages(space, targetThreadId);
              setMessages([]);
              await reloadMessages(targetThreadId, true);
            } catch (e) {
              console.error(e);
            }
          })();
        },
      },
    ]);
  }

  async function handleOpenSessionConfig() {
    if (activeThreadIdRef.current === 'pixory-system-assistant') return;
    try {
      const nextThreadId = await ensureThread();
      if (!nextThreadId || !screenMountedRef.current) {
          return;
        }
        prefetchBranchTree({ space, threadId: nextThreadId });
        setConfigDrawerVisible(true);
      } catch (error) {
      if (!screenMountedRef.current) {
        return;
      }
      setErrorMessage(
        error instanceof Error ? error.message : "无法打开会话设置",
      );
    }
  }

  async function handleOpenQuickModelSheet(
    mode: 'switch' | 'regenerate' = 'switch',
    targetMessageId: string | null = null,
  ) {
    if (activeThreadIdRef.current === SYSTEM_ASSISTANT_THREAD_ID) return;
    Keyboard.dismiss();
    try {
      const nextThreadId = await ensureThread();
      if (!nextThreadId || !screenMountedRef.current) return;
      setQuickModelSheetState({
        visible: true,
        mode,
        targetMessageId,
      });
    } catch (error) {
      if (!screenMountedRef.current) return;
      setErrorMessage(
        error instanceof Error ? error.message : '无法打开模型切换面板',
      );
    }
  }

  async function handleQuickModelApplied() {
    const targetThreadId = activeThreadIdRef.current ?? activeThreadId;
    if (!targetThreadId) return;
    void reloadModelLabel(targetThreadId);
    void prewarmDefaultAiConnection(space, null, targetThreadId);
    if (
      quickModelSheetState.mode === 'regenerate' &&
      quickModelSheetState.targetMessageId
    ) {
      const regenerateTargetId = quickModelSheetState.targetMessageId;
      void handleRegenerate(regenerateTargetId);
    }
  }

  async function handleRegenerateWithStyle(
    messageId: string,
    replyPreference: 'concise' | 'detailed',
  ) {
    const targetThreadId = activeThreadIdRef.current ?? activeThreadId;
    if (!targetThreadId || generating) return;
    let previousPreference: 'auto' | 'concise' | 'detailed' | null = null;
    try {
      const existing = await runWithDatabaseSpace(space, (db) =>
        aiThreadRepository.findThreadById(db, targetThreadId),
      );
      previousPreference = existing?.replyPreference ?? null;
      if (previousPreference !== replyPreference) {
        await runWithDatabaseSpace(space, (db) =>
          aiThreadRepository.updateThread(db, targetThreadId, {
            replyPreference,
          }),
        );
      }
    } catch {
      previousPreference = null;
    }
    try {
      await handleRegenerate(messageId);
    } finally {
      if (previousPreference && previousPreference !== replyPreference) {
        const restorePref = previousPreference;
        void runWithDatabaseSpace(space, (db) =>
          aiThreadRepository.updateThread(db, targetThreadId, {
            replyPreference: restorePref,
          }),
        ).catch(() => undefined);
      }
    }
  }

  async function onOpenMemoryBoardFromChat() {
    try {
      const nextThreadId = await ensureThread();
      if (!nextThreadId || !screenMountedRef.current) {
        return;
      }
      onOpenMemoryBoard(nextThreadId);
    } catch (error) {
      if (!screenMountedRef.current) {
        return;
      }
      setErrorMessage(
        error instanceof Error ? error.message : "无法打开记忆管理",
      );
    }
  }

  async function persistMemoryCaptures(
    nextCaptures: MemoryCaptureNoticeItem[],
  ) {
    if (!activeThreadId) {
      setMemoryCaptures(nextCaptures);
      return;
    }
    setMemoryCaptures(nextCaptures);
    if (nextCaptures.length === 0) {
      await dismissMemoryCapture(space, activeThreadId);
      return;
    }
    await replaceRecentMemoryCaptures(space, activeThreadId, nextCaptures);
  }

  async function onUndoMemoryCapture(
    targetItems: MemoryCaptureNoticeItem[] = memoryCaptures,
  ) {
    if (!activeThreadId) {
      return;
    }
    try {
      const targetIds = new Set(targetItems.map((memory) => memory.id));
      const deletableItems = targetItems.filter(
        (memory) => memory.kind !== "conflict",
      );
      await Promise.all(
        deletableItems.map((memory) => deleteMemory(space, memory.id)),
      );
      await persistMemoryCaptures(
        memoryCaptures.filter((memory) => !targetIds.has(memory.id)),
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "撤销记忆失败");
    }
  }

  async function onSaveMemoryCapture(memoryId: string, content: string) {
    if (!activeThreadId) {
      return;
    }
    try {
      const memory = await updateMemoryContent(space, memoryId, content);
      const next = memoryCaptures.map((item) =>
        item.id === memoryId
          ? { ...item, content: memory?.content ?? content }
          : item,
      );
      await persistMemoryCaptures(next);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "更新记忆失败");
    }
  }

  async function onMarkMemoryCaptureInaccurate(memoryId: string) {
    if (!activeThreadId) {
      return;
    }
    try {
      await markMemoryInaccurate(space, memoryId);
      const next = memoryCaptures.filter((item) => item.id !== memoryId);
      await persistMemoryCaptures(next);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "标记记忆失败");
    }
  }

  async function takeChatPhoto() {
    suppressNextAppStateReloadRef.current = true;
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        throw new Error("需要相机权限才能拍照上传。");
      }
      const result = await ImagePicker.launchCameraAsync({
        allowsEditing: false,
        mediaTypes: ["images"],
        quality: 1,
      });
      if (result.canceled || !result.assets?.[0]) {
        return;
      }
      const asset = result.assets[0];
      rememberImageDimensions(asset.uri, asset.width, asset.height);
      const resolvedName =
        asset.fileName?.trim() ||
        extractSafeFileNameFromUri(asset.uri, `photo-${Date.now()}.jpg`);
      const photoAttachment: AiComposerAttachment = {
        id: `camera-${Date.now()}-${asset.uri}`,
        kind: "image",
        mimeType: normalizeImageMimeType(
          asset.mimeType,
          resolvedName,
          asset.uri,
        ),
        name: resolvedName,
        size: asset.fileSize ?? null,
        uri: asset.uri,
      };
      const nextAttachments = [...pendingAttachments, photoAttachment];
      const validation = validateAiChatAttachments(nextAttachments);
      if (!validation.ok) {
        throw new Error(validation.message);
      }
      setPendingAttachments(nextAttachments);
      setErrorMessage(null);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "拍照失败");
    } finally {
      setTimeout(() => {
        suppressNextAppStateReloadRef.current = false;
      }, 1200);
    }
  }

  const handlePreviewPendingAttachment = useCallback(
    (attachment: AiComposerAttachment) => {
      if (attachment.kind === "image") {
        const imageAttachments = pendingAttachments.filter((a) => a.kind === "image");
        const initialIndex = Math.max(
          0,
          imageAttachments.findIndex((a) => a.id === attachment.id),
        );
        previewIsPendingAttachmentsRef.current = true;
        setPreviewImageState({
          images: imageAttachments.map((a) => ({
            id: a.id,
            title: a.name,
            uri: a.uri,
          })),
          initialIndex,
        });
        return;
      }
      setDocViewerState({
        visible: true,
        title: attachment.name,
        uri: attachment.uri,
        content: "",
        mode: "clean",
      });
    },
    [pendingAttachments],
  );

  async function pickChatImages() {
    suppressNextAppStateReloadRef.current = true;
    try {
      const permission =
        await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        throw new Error("需要相册权限才能上传图片。");
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        allowsEditing: false,
        allowsMultipleSelection: true,
        mediaTypes: ["images"],
        preferredAssetRepresentationMode:
          ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Current,
        quality: 1,
      });
      if (result.canceled) {
        return;
      }
      const picked = result.assets.map<AiComposerAttachment>((asset, index) => {
        rememberImageDimensions(asset.uri, asset.width, asset.height);
        const resolvedName =
          asset.fileName?.trim() ||
          extractSafeFileNameFromUri(asset.uri, `image-${index + 1}`);
        return {
          id: `image-${Date.now()}-${index}-${asset.uri}`,
          kind: "image",
          mimeType: normalizeImageMimeType(
            asset.mimeType,
            resolvedName,
            asset.uri,
          ),
          name: resolvedName,
          size: asset.fileSize ?? null,
          uri: asset.uri,
        };
      });
      const nextAttachments = [...pendingAttachments, ...picked];
      const validation = validateAiChatAttachments(nextAttachments);
      if (!validation.ok) {
        throw new Error(validation.message);
      }
      setPendingAttachments(nextAttachments);
      setErrorMessage(null);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "选择图片失败");
    } finally {
      setTimeout(() => {
        suppressNextAppStateReloadRef.current = false;
      }, 1200);
    }
  }

  const handleCloseIpPicker = useCallback(() => {
    setIsIpPickerOpen(false);
  }, []);

  const selectedIpImageUris = useMemo(
    () =>
      pendingAttachments
        .filter((attachment) => attachment.kind === "image")
        .map((attachment) => attachment.uri),
    [pendingAttachments],
  );

  const handleToggleIpImage = useCallback(
    (asset: IpImageItem) => {
      if (asset.uri) {
        Image.getSize(
          asset.uri,
          (width, height) => {
            rememberImageDimensions(asset.uri, width, height);
          },
          () => undefined,
        );
      }
      setPendingAttachments((current) => {
        const existingIndex = current.findIndex(
          (a) =>
            a.kind === "image" &&
            (a.uri === asset.uri || a.id === `ip-image-${asset.id}`),
        );
        if (existingIndex >= 0) {
          return current.filter((_, idx) => idx !== existingIndex);
        }
        const resolvedName = asset.name || `image-${asset.id}.jpg`;
        const newAttachment: AiComposerAttachment = {
          id: `ip-image-${asset.id}`,
          kind: "image",
          mimeType: normalizeImageMimeType(
            asset.mimeType,
            resolvedName,
            asset.uri,
          ),
          name: resolvedName,
          size: asset.size ?? null,
          uri: asset.uri,
        };
        const nextAttachments = [...current, newAttachment];
        const validation = validateAiChatAttachments(nextAttachments);
        if (!validation.ok) {
          setErrorMessage(validation.message);
          return current;
        }
        setErrorMessage(null);
        return nextAttachments;
      });
    },
    [],
  );

  async function pickChatDocuments() {
    suppressNextAppStateReloadRef.current = true;
    try {
      const result = await DocumentPicker.getDocumentAsync({
        copyToCacheDirectory: true,
        multiple: true,
        type: '*/*',
      });
      if (result.canceled) {
        return;
      }
      const picked = result.assets.map<AiComposerAttachment>(
        (asset, index) => {
          const resolvedName =
            asset.name?.trim() ||
            extractSafeFileNameFromUri(asset.uri, `document-${index + 1}`);
          const kind = resolveAttachmentKind(
            asset.mimeType,
            resolvedName,
            asset.uri,
            { includeSvg: false },
          );
          if (kind === "image") {
            Image.getSize(
              asset.uri,
              (width, height) => {
                rememberImageDimensions(asset.uri, width, height);
              },
              () => undefined,
            );
          }
          return {
            id: `${kind}-${Date.now()}-${index}-${asset.uri}`,
            kind,
            mimeType:
              kind === "image"
                ? normalizeImageMimeType(asset.mimeType, resolvedName, asset.uri)
                : (asset.mimeType ?? null),
            name: resolvedName,
            size: asset.size ?? null,
            uri: asset.uri,
          };
        },
      );
      const nextAttachments = [...pendingAttachments, ...picked];
      const validation = validateAiChatAttachments(nextAttachments);
      if (!validation.ok) {
        throw new Error(validation.message);
      }
      setPendingAttachments(nextAttachments);
      setErrorMessage(null);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "选择文档失败");
    } finally {
      setTimeout(() => {
        suppressNextAppStateReloadRef.current = false;
      }, 1200);
    }
  }

  async function copyMessageContent(message: AiMessageWithCitations) {
    const content = message.content || message.errorMessage || "";
    if (!content.trim()) {
      return;
    }
    try {
      await Clipboard.setStringAsync(content);
      setErrorMessage(null);
    } catch {
      setErrorMessage("复制失败，请稍后重试");
    }
  }

  function abortReplyAssistRequest() {
    replyAssistAbortControllersRef.current.forEach((controller) =>
      controller.abort(),
    );
    replyAssistAbortControllersRef.current.clear();
  }

  function readReplyAssistCachedPages(
    contextSignature: string,
  ): ReplyAssistPagesByMode {
    const cached = replyAssistCacheRef.current.get(contextSignature);
    return cached
      ? cloneReplyAssistPagesByMode(cached)
      : createEmptyReplyAssistPagesByMode();
  }

  function writeReplyAssistCachedPages(
    contextSignature: string,
    nextPagesByMode: ReplyAssistPagesByMode,
  ) {
    const cloned = cloneReplyAssistPagesByMode(nextPagesByMode);
    replyAssistCacheRef.current.set(contextSignature, cloned);
    if (replyAssistContextSignatureRef.current === contextSignature) {
      setReplyAssistPagesByMode(cloned);
      setReplyAssistPageIndexByMode((current) => ({
        long: Math.min(current.long, Math.max(cloned.long.length - 1, 0)),
        short: Math.min(current.short, Math.max(cloned.short.length - 1, 0)),
      }));
    }
  }

  function appendReplyAssistCachedPage(
    contextSignature: string,
    mode: AiReplyAssistMode,
    suggestions: string[],
  ) {
    const cached = readReplyAssistCachedPages(contextSignature);
    cached[mode] = [...cached[mode], suggestions];
    writeReplyAssistCachedPages(contextSignature, cached);
  }

  function buildReplyAssistRequestSnapshot():
    | ReplyAssistRequestSnapshot
    | null {
    const threadId = activeThreadIdRef.current;
    if (!threadId) {
      return null;
    }
    const transcript = buildReplyAssistTranscript(visibleMessagesRef.current);
    if (
      transcript.length === 0 ||
      transcript[transcript.length - 1]?.role !== "assistant"
    ) {
      return null;
    }
    const branchScopes = getPersistedCurrentBranchScopes();
    return {
      branchScopes,
      contextSignature: buildReplyAssistContextSignature({
        branchScopes,
        threadId,
        visibleMessages: visibleMessagesRef.current,
      }),
      threadId,
      transcript,
    };
  }

  async function runReplyAssistRequest(
    requestKey: string,
    input: {
      mode: AiReplyAssistMode;
      snapshot: ReplyAssistRequestSnapshot;
    },
  ) {
    const existing = replyAssistInFlightRef.current.get(requestKey);
    if (existing) {
      return existing;
    }
    const controller = new AbortController();
    replyAssistAbortControllersRef.current.add(controller);
    const promise = generateReplyAssistSuggestions({
      branchScopes: input.snapshot.branchScopes,
      mode: input.mode,
      signal: controller.signal,
      space,
      threadId: input.snapshot.threadId,
      transcript: input.snapshot.transcript,
    }).finally(() => {
      replyAssistAbortControllersRef.current.delete(controller);
      if (replyAssistInFlightRef.current.get(requestKey) === promise) {
        replyAssistInFlightRef.current.delete(requestKey);
      }
    });
    replyAssistInFlightRef.current.set(requestKey, promise);
    return promise;
  }

  function closeReplyAssistModal() {
    abortReplyAssistRequest();
    replyAssistSessionIdRef.current += 1;
    replyAssistContextSignatureRef.current = replyAssistContextSignature;
    setReplyAssistVisible(false);
    setReplyAssistMode("short");
    setReplyAssistPagesByMode(createEmptyReplyAssistPagesByMode());
    setReplyAssistPageIndexByMode(createEmptyReplyAssistPageIndexByMode());
    setReplyAssistError(null);
    setReplyAssistLoading(false);
  }

  async function ensureReplyAssistFirstPage(
    mode: AiReplyAssistMode,
    options?: {
      foreground?: boolean;
      sessionId?: number;
      snapshot?: ReplyAssistRequestSnapshot;
    },
  ) {
    const snapshot = options?.snapshot ?? buildReplyAssistRequestSnapshot();
    if (!snapshot) {
      throw new Error("当前还没有可供帮答的 AI 回复。");
    }
    const cached = readReplyAssistCachedPages(snapshot.contextSignature);
    if (cached[mode].length > 0) {
      if (options?.foreground) {
        setReplyAssistPagesByMode(cached);
        setReplyAssistPageIndexByMode((current) => ({
          ...current,
          [mode]: Math.min(current[mode], Math.max(cached[mode].length - 1, 0)),
        }));
      }
      return cached[mode][0];
    }
    const sessionId = options?.sessionId ?? replyAssistSessionIdRef.current;
    if (options?.foreground) {
      setReplyAssistLoading(true);
      setReplyAssistError(null);
    }
    try {
      const suggestions = await runReplyAssistRequest(
        `${snapshot.contextSignature}:${mode}:page:0`,
        {
          mode,
          snapshot,
        },
      );
      const nextPagesByMode = readReplyAssistCachedPages(
        snapshot.contextSignature,
      );
      if (nextPagesByMode[mode].length === 0) {
        nextPagesByMode[mode] = [suggestions];
        writeReplyAssistCachedPages(snapshot.contextSignature, nextPagesByMode);
      }
      if (
        options?.foreground &&
        screenMountedRef.current &&
        replyAssistSessionIdRef.current === sessionId
      ) {
        const refreshedPages = readReplyAssistCachedPages(
          snapshot.contextSignature,
        );
        setReplyAssistPagesByMode(refreshedPages);
        setReplyAssistPageIndexByMode((current) => ({
          ...current,
          [mode]: 0,
        }));
      }
      return suggestions;
    } catch (error) {
      if (options?.foreground && !isReplyAssistAbortError(error)) {
        if (
          screenMountedRef.current &&
          replyAssistSessionIdRef.current === sessionId
        ) {
          setReplyAssistError(
            error instanceof Error ? error.message : "AI 帮答生成失败",
          );
        }
      }
      throw error;
    } finally {
      if (
        options?.foreground &&
        screenMountedRef.current &&
        replyAssistSessionIdRef.current === sessionId
      ) {
        setReplyAssistLoading(false);
      }
    }
  }

  async function appendReplyAssistPage(
    mode: AiReplyAssistMode,
    options?: {
      foreground?: boolean;
      sessionId?: number;
      snapshot?: ReplyAssistRequestSnapshot;
    },
  ) {
    const snapshot = options?.snapshot ?? buildReplyAssistRequestSnapshot();
    if (!snapshot) {
      throw new Error("当前还没有可供帮答的 AI 回复。");
    }
    const cached = readReplyAssistCachedPages(snapshot.contextSignature);
    const nextPageIndex = cached[mode].length;
    const sessionId = options?.sessionId ?? replyAssistSessionIdRef.current;
    if (options?.foreground) {
      setReplyAssistLoading(true);
      setReplyAssistError(null);
    }
    try {
      const suggestions = await runReplyAssistRequest(
        `${snapshot.contextSignature}:${mode}:page:${nextPageIndex}`,
        {
          mode,
          snapshot,
        },
      );
      const latestCached = readReplyAssistCachedPages(snapshot.contextSignature);
      if (latestCached[mode].length <= nextPageIndex) {
        appendReplyAssistCachedPage(snapshot.contextSignature, mode, suggestions);
      }
      if (
        options?.foreground &&
        screenMountedRef.current &&
        replyAssistSessionIdRef.current === sessionId
      ) {
        setReplyAssistPageIndexByMode((current) => ({
          ...current,
          [mode]: nextPageIndex,
        }));
      }
      return suggestions;
    } catch (error) {
      if (options?.foreground && !isReplyAssistAbortError(error)) {
        if (
          screenMountedRef.current &&
          replyAssistSessionIdRef.current === sessionId
        ) {
          setReplyAssistError(
            error instanceof Error ? error.message : "AI 帮答生成失败",
          );
        }
      }
      throw error;
    } finally {
      if (
        options?.foreground &&
        screenMountedRef.current &&
        replyAssistSessionIdRef.current === sessionId
      ) {
        setReplyAssistLoading(false);
      }
    }
  }

  async function handleOpenReplyAssist() {
    if (generating || !canOpenReplyAssist(visibleMessagesRef.current)) {
      return;
    }
    const snapshot = buildReplyAssistRequestSnapshot();
    if (!snapshot) {
      return;
    }
    replyAssistSessionIdRef.current += 1;
    const sessionId = replyAssistSessionIdRef.current;
    replyAssistContextSignatureRef.current = snapshot.contextSignature;
    setReplyAssistVisible(true);
    setReplyAssistError(null);
    setReplyAssistPagesByMode(readReplyAssistCachedPages(snapshot.contextSignature));
    setReplyAssistPageIndexByMode(createEmptyReplyAssistPageIndexByMode());
    try {
      await ensureReplyAssistFirstPage(replyAssistMode, {
        foreground: true,
        sessionId,
        snapshot,
      });
    } catch (error) {
      if (!isReplyAssistAbortError(error)) {
        return;
      }
    }
  }

  async function handleRefreshReplyAssistPage(
    mode = replyAssistMode,
    sessionId = replyAssistSessionIdRef.current,
  ) {
    try {
      await appendReplyAssistPage(mode, {
        foreground: true,
        sessionId,
      });
    } catch (error) {
      if (isReplyAssistAbortError(error)) {
        return;
      }
    }
  }

  async function handleChangeReplyAssistMode(mode: AiReplyAssistMode) {
    if (mode === replyAssistMode) {
      return;
    }
    setReplyAssistMode(mode);
    setReplyAssistError(null);
    const cached = readReplyAssistCachedPages(replyAssistContextSignatureRef.current ?? replyAssistContextSignature);
    setReplyAssistPagesByMode(cached);
    if (cached[mode].length > 0) {
      return;
    }
    try {
      await ensureReplyAssistFirstPage(mode, {
        foreground: true,
        sessionId: replyAssistSessionIdRef.current,
      });
    } catch (error) {
      if (!isReplyAssistAbortError(error)) {
        return;
      }
    }
  }

  useEffect(() => {
    if (replyAssistWarmupTimeoutRef.current) {
      clearTimeout(replyAssistWarmupTimeoutRef.current);
      replyAssistWarmupTimeoutRef.current = null;
    }
    if (
      generating ||
      replyAssistVisible ||
      !canOpenReplyAssist(visibleMessages)
    ) {
      return;
    }
    const snapshot = buildReplyAssistRequestSnapshot();
    if (!snapshot) {
      return;
    }
    const cached = readReplyAssistCachedPages(snapshot.contextSignature);
    if (cached.short.length > 0) {
      return;
    }
    replyAssistWarmupTimeoutRef.current = setTimeout(() => {
      void ensureReplyAssistFirstPage("short", {
        foreground: false,
        snapshot,
      }).catch(() => undefined);
    }, 480);
    return () => {
      if (replyAssistWarmupTimeoutRef.current) {
        clearTimeout(replyAssistWarmupTimeoutRef.current);
        replyAssistWarmupTimeoutRef.current = null;
      }
    };
  }, [generating, replyAssistContextSignature, replyAssistVisible, visibleMessages]);

  useEffect(() => {
    if (replyAssistBackgroundPrefetchTimeoutRef.current) {
      clearTimeout(replyAssistBackgroundPrefetchTimeoutRef.current);
      replyAssistBackgroundPrefetchTimeoutRef.current = null;
    }
    if (
      !replyAssistVisible ||
      replyAssistMode !== "short" ||
      replyAssistLoading
    ) {
      return;
    }
    const snapshot = buildReplyAssistRequestSnapshot();
    if (!snapshot) {
      return;
    }
    const cached = readReplyAssistCachedPages(snapshot.contextSignature);
    if (cached.short.length !== 1) {
      return;
    }
    replyAssistBackgroundPrefetchTimeoutRef.current = setTimeout(() => {
      void appendReplyAssistPage("short", {
        foreground: false,
        snapshot,
      }).catch(() => undefined);
    }, 260);
    return () => {
      if (replyAssistBackgroundPrefetchTimeoutRef.current) {
        clearTimeout(replyAssistBackgroundPrefetchTimeoutRef.current);
        replyAssistBackgroundPrefetchTimeoutRef.current = null;
      }
    };
  }, [
    replyAssistContextSignature,
    replyAssistLoading,
    replyAssistMode,
    replyAssistPagesByMode,
    replyAssistVisible,
  ]);

  async function handleSystemAssistantContinue(task: SystemTaskSnapshot) {
    if (activeThreadIdRef.current !== 'pixory-system-assistant' || task.space !== space || generating) {
      throw new Error('任务暂时无法继续。');
    }
    const actionToken = beginGenerationAction();
    if (!actionToken) throw new Error('请等待当前请求完成。');
    const targetThreadId = 'pixory-system-assistant';
    const { generation, subscriber } = beginStreamingRequest(targetThreadId);
    let unsubscribe: (() => void) | null = null;
    try {
      setGenerating(true);
      activeAssistantIdRef.current = task.assistantMessageId;
      setActiveAssistantId(task.assistantMessageId);
      const managed = aiGenerationManager.startSystemAssistantTask({
        space, threadId: targetThreadId, assistantMessageId: task.assistantMessageId, subscriber,
      });
      unsubscribe = managed.unsubscribe;
      generationSubscriptionRef.current = unsubscribe;
      await managed.promise;
    } finally {
      refreshSystemAssistantTask(task.assistantMessageId);
      finishGenerationAction(actionToken);
      if (screenMountedRef.current && isCurrentStream(targetThreadId, generation)) {
        setGenerating(false);
        refreshSystemAssistantTask(task.assistantMessageId);
        activeAssistantIdRef.current = null;
        setActiveAssistantId(null);
        if (generationSubscriptionRef.current === unsubscribe) clearGenerationSubscription();
      }
    }
  }

  async function dispatchSendMessage({
    typedText,
    attachments,
    clearComposer,
    resumeFromRun,
  }: {
    typedText: string;
    attachments: typeof pendingAttachments;
    clearComposer: boolean;
    resumeFromRun?: AgentRunSnapshot;
  }) {
    const sendPressedAt = new Date().toISOString();
    const diaryCommandRequested = isDiaryCreationRequest(typedText);
    let content = buildChatMessageContent(typedText, attachments);
    if (clearComposer && activeTweakArtifact) {
      const dynamicSection = buildSandboxDynamicPromptSection({
        activeArtifact: activeTweakArtifact,
        userMessage: typedText,
      });
      if (dynamicSection) {
        content = `${content}\n\n<active_artifact_context>\n${dynamicSection}\n</active_artifact_context>`;
      }
    }
    const replyTarget = clearComposer ? assistantReplyTarget : null;
    if (!typedText && !attachments.length) {
      return;
    }
    userStoppedGenerationRef.current = false;
    setDiaryCommandHint(false);
    const actionToken = beginGenerationAction();
    if (!actionToken) {
      return;
    }
    const userMessageId = createAiMessageId();
    const optimisticAssistantId = `opt_asst_${userMessageId}`;
    const assistantRenderKey = `rk_asst_${userMessageId}`;
    const activeBranch = replyTarget ? null : getActiveBranchForNextMessage();
    const optimisticInitialThreadId = activeThreadIdRef.current ?? threadId ?? 'draft_thread';
    const optimisticUserMessage = createOptimisticUserMessage(
      optimisticInitialThreadId,
      userMessageId,
      content,
      sendPressedAt,
      activeBranch?.branchRootMessageId ?? null,
      activeBranch?.branchVersionIndex ?? null,
      attachments,
      false,
    );
    const optimisticAssistantMessage = createStreamingAssistantMessage(
      optimisticInitialThreadId,
      optimisticAssistantId,
    );
    function rollbackOptimisticSend() {
      optimisticPlaceholderIdsRef.current.delete(userMessageId);
      optimisticPlaceholderIdsRef.current.delete(optimisticAssistantId);
      stableRenderKeyByMessageIdRef.current.delete(optimisticAssistantId);
      if (activeAssistantIdRef.current === optimisticAssistantId) {
        activeAssistantIdRef.current = null;
        setActiveAssistantId(null);
      }
      setMessages((current) => {
        const next = current.filter(
          (m) => m.id !== userMessageId && m.id !== optimisticAssistantId,
        );
        messagesRef.current = next;
        rebuildMessageIndex(next);
        return next;
      });
    }
    let nextThreadId: string | null = null;
    let streamUnsubscribe: (() => void) | null = null;
    let streamGeneration = 0;
    try {
      markIntentionalLatestJump();
      await flushBufferedStreamingState({ followLatest: false });
      if (clearComposer) {
        setComposerText("");
        setComposerClearSignal((current) => current + 1);
        void clearComposerDraft(draftThreadKey);
        void clearComposerAttachmentDraft(draftThreadKey);
        setPendingAttachments([]);
        setQuotedReply(null);
        setIsIpPickerOpen(false);
      }
      setGenerating(true);
      setErrorMessage(null);
      // T2 Frame 0: Dual optimistic render (user + thinking assistant placeholder)
      // with immutable clientRenderKey so onCreated ID replacement never remounts the bubble.
      stableRenderKeyByMessageIdRef.current.set(
        optimisticAssistantId,
        assistantRenderKey,
      );
      optimisticPlaceholderIdsRef.current.add(userMessageId);
      optimisticPlaceholderIdsRef.current.add(optimisticAssistantId);
      activeAssistantIdRef.current = optimisticAssistantId;
      setActiveAssistantId(optimisticAssistantId);
      setMessages((current) => {
        const next = [...current, optimisticUserMessage, optimisticAssistantMessage];
        messagesRef.current = next;
        rebuildMessageIndex(next);
        return next;
      });
      scheduleIntentionalLatestJump(false);
      nextThreadId = await ensureThread({ preserveComposerDraft: !clearComposer });
      if (!nextThreadId || !screenMountedRef.current) {
        rollbackOptimisticSend();
        return;
      }
      if (!isGenerationActionCurrent(actionToken)) {
        rollbackOptimisticSend();
        return;
      }
      const targetThreadId = nextThreadId;
      let shouldOfferDiaryCreation = false;
      if (diaryCommandRequested) {
        try {
          shouldOfferDiaryCreation = await runWithDatabaseSpace(space, async (db) => {
            const [enabled, thread] = await Promise.all([
              settingsRepository.getValue(db, 'AI_ROLE_DIARY_ENABLED'),
              aiThreadRepository.findThreadById(db, targetThreadId),
            ]);
            return enabled !== 'false' && Boolean(thread?.roleCardId);
          });
        } catch {
          shouldOfferDiaryCreation = false;
        }
      }
      const shouldResetContext = isSystemAssistant && visibleMessages.length > 0 && nowForSystemTask - new Date(visibleMessages[visibleMessages.length - 1].createdAt).getTime() > 10 * 60 * 1000 && new Date(visibleMessages[visibleMessages.length - 1].createdAt).getTime() > systemTaskContinuedTime;
      dismissPendingManualDreamConfirmation(targetThreadId);
      const streamRequest = beginStreamingRequest(
        targetThreadId,
        {
          attachments,
          branchRootMessageId: activeBranch?.branchRootMessageId ?? null,
          branchVersionIndex: activeBranch?.branchVersionIndex ?? null,
          content,
          createdAt: sendPressedAt,
          hasAttachments: attachments.length > 0,
          resetContext: shouldResetContext,
          tempAssistantMessageId: optimisticAssistantId,
          tempMessageId: userMessageId,
        },
      );
      streamGeneration = streamRequest.generation;
      const managedGeneration = replyTarget
        ? aiGenerationManager.startReplyToAssistantMessage({
            assistantMessageId: replyTarget.messageId,
            attachments,
            content,
            sendPressedAt,
            space,
            subscriber: {
              ...streamRequest.subscriber,
              onCreated: ({
                assistantMessageId,
                generationId,
                userMessageId: createdUserMessageId,
                thinkingExpected,
              }) => {
                if (!isCurrentStream(targetThreadId, streamGeneration)) {
                  return;
                }
                streamRequest.subscriber.onCreated?.({
                  assistantMessageId,
                  generationId,
                  thinkingExpected,
                  userMessageId: createdUserMessageId,
                });
                showLatestMessageVersion(replyTarget.messageId);
              },
            },
            threadId: targetThreadId,
            userMessageId,
            webSearchEnabled: agentEnabled && webSearchEnabledRef.current,
          })
        : (() => {
            return aiGenerationManager.startSendUserMessage({
              attachments,
              branchRootMessageId: activeBranch?.branchRootMessageId,
              branchVersionIndex: activeBranch?.branchVersionIndex,
              resetContext: shouldResetContext,
              resumeFromRun,
              webSearchEnabled: agentEnabled && webSearchEnabled,
              content,
              sendPressedAt,
              space,
              subscriber: streamRequest.subscriber,
              threadId: targetThreadId,
              userMessageId,
            });
          })();
      streamUnsubscribe = managedGeneration.unsubscribe;
      generationSubscriptionRef.current = managedGeneration.unsubscribe;
      if (shouldOfferDiaryCreation) {
        setDiaryCommandHint(true);
      }
      await managedGeneration.promise;
      setAssistantReplyTarget(null);
      await syncPersistedCurrentBranchRoute(targetThreadId, true);
    } catch (error) {
      if (!streamUnsubscribe || optimisticPlaceholderIdsRef.current.has(optimisticAssistantId)) {
        rollbackOptimisticSend();
        if (clearComposer) {
          setComposerText(typedText);
          setPendingAttachments(attachments);
        }
      }
      if (
        !screenMountedRef.current ||
        (nextThreadId && !isCurrentStream(nextThreadId, streamGeneration))
      ) {
        return;
      }
      setErrorMessage(toUserFacingErrorMessage(error, "发送失败"));
    } finally {
      refreshSystemAssistantTask();
      finishGenerationAction(actionToken);
      if (!screenMountedRef.current) {
        return;
      }
      const stillCurrent =
        nextThreadId && streamGeneration
          ? isCurrentStream(nextThreadId, streamGeneration)
          : true;
      if (stillCurrent) {
        setGenerating(false);
        refreshSystemAssistantTask();
        activeAssistantIdRef.current = null;
        setActiveAssistantId(null);
        if (generationSubscriptionRef.current === streamUnsubscribe) {
          clearGenerationSubscription();
        }
      }
    }
  }

  async function handleSend() {
    if (stt.isListening) {
      stt.cancelVoiceInput();
    }
    const typedText = composerText.trim();
    const attachments = pendingAttachments;
    if (!typedText && !attachments.length) {
      return;
    }

    if (generating) {
      const currentAssistantId = activeAssistantIdRef.current ?? activeAssistantId;
      const activeRunSnap = currentAssistantId
        ? getAgentRunSnapshot(space, currentAssistantId)
        : null;
      if (
        activeRunSnap?.pendingQuestion &&
        activeRunSnap.pendingQuestion.status === 'pending' &&
        typedText
      ) {
        getQuestionCoordinator(space).submitAnswers({
          questionId: activeRunSnap.pendingQuestion.id,
          space,
          answers: [
            {
              questionIndex: 0,
              selectedOptions: [],
              customAnswer: typedText,
            },
          ],
        });
        setComposerText("");
        setComposerClearSignal((current) => current + 1);
        void clearComposerDraft(draftThreadKey);
        return;
      }
      const queueTargetThreadId = activeThreadIdRef.current ?? threadId;
      if (queueTargetThreadId && typedText) {
        enqueueAgentMessage(space, queueTargetThreadId, typedText, { unpause: true });
        setComposerText("");
        setComposerClearSignal((current) => current + 1);
        void clearComposerDraft(draftThreadKey);
      }
      return;
    }

    let resumeFromRun: AgentRunSnapshot | undefined;
    if (
      attachments.length === 0 &&
      /^(继续|接着|continue|go on|resume)[。！!.]*$/i.test(typedText)
    ) {
      const latestAssistant = [...visibleMessages]
        .reverse()
        .find((m) => m.role === 'assistant');
      if (latestAssistant) {
        const snap = getAgentRunSnapshot(
          space,
          latestAssistant.id,
          latestAssistant.versionIndex ?? latestAssistant.branchVersionIndex,
        );
        if (snap && (snap.interrupted || snap.status === 'aborted') && snap.steps.length > 0) {
          resumeFromRun = snap;
        }
      }
    }

    const outgoingText =
      quotedReply && typedText
        ? composeMessageWithQuote(quotedReply.excerpt, typedText)
        : typedText;

    await dispatchSendMessage({
      typedText: outgoingText,
      attachments,
      clearComposer: true,
      resumeFromRun,
    });
  }

  async function handleSubmitInlineRewrite(
    messageId: string,
    nextContent: string,
  ) {
    const sendPressedAt = new Date().toISOString();
    const content = nextContent.trim();
    if (!content || generating || !activeThreadId) {
      return;
    }
    const userMessageId = messageId;
    const actionToken = beginGenerationAction();
    if (!actionToken) {
      return;
    }
    const targetThreadId = activeThreadId;
    let streamUnsubscribe: (() => void) | null = null;
    const { generation: streamGeneration, subscriber } =
      beginStreamingRequest(targetThreadId);
    try {
      markIntentionalLatestJump();
      await flushBufferedStreamingState({ followLatest: false });
      setPendingMessageActionId(userMessageId);
      editingUserMessageIdRef.current = null;
      setEditingUserMessageId(null);
      setDreamNotice(null);
      clearDreamRuntimeNotice(targetThreadId);
      setGenerating(true);
      setErrorMessage(null);
      scheduleIntentionalLatestJump(false);
      const managedGeneration = aiGenerationManager.startRewriteUserMessage({
        content,
        sendPressedAt,
        space,
        webSearchEnabled: agentEnabled && webSearchEnabledRef.current,
        subscriber: {
          ...subscriber,
          onCreated: ({
            assistantMessageId,
            generationId,
            thinkingExpected,
          }) => {
            if (!isCurrentStream(targetThreadId, streamGeneration)) {
              return;
            }
            subscriber.onCreated?.({
              userMessageId,
              assistantMessageId,
              generationId,
              thinkingExpected,
            });
            showLatestMessageVersion(userMessageId);
            showLatestMessageVersion(assistantMessageId);
          },
        },
        threadId: targetThreadId,
        userMessageId,
      });
      streamUnsubscribe = managedGeneration.unsubscribe;
      generationSubscriptionRef.current = managedGeneration.unsubscribe;
      await managedGeneration.promise;
      await syncPersistedCurrentBranchRoute(targetThreadId, true);
    } catch (error) {
      if (!isCurrentStream(targetThreadId, streamGeneration)) {
        return;
      }
      editingUserMessageIdRef.current = userMessageId;
      setEditingUserMessageId(userMessageId);
      setErrorMessage(toUserFacingErrorMessage(error, "重写失败"));
    } finally {
      setPendingMessageActionId(null);
      finishGenerationAction(actionToken);
      if (isCurrentStream(targetThreadId, streamGeneration)) {
        setGenerating(false);
        refreshSystemAssistantTask();
        activeAssistantIdRef.current = null;
        setActiveAssistantId(null);
        if (generationSubscriptionRef.current === streamUnsubscribe) {
          clearGenerationSubscription();
        }
      }
    }
  }

  async function stopCurrentGeneration({
    reloadAfterStop,
  }: {
    reloadAfterStop: boolean;
  }) {
    const rawTargetAssistantId = activeAssistantIdRef.current ?? activeAssistantId;
    const isUnpersistedOptimisticAssistant = Boolean(
      rawTargetAssistantId &&
      optimisticPlaceholderIdsRef.current.has(rawTargetAssistantId),
    );
    const targetAssistantId = isUnpersistedOptimisticAssistant
      ? null
      : rawTargetAssistantId;
    const targetThreadId = activeThreadIdRef.current;
    if (optimisticPlaceholderIdsRef.current.size > 0) {
      const pendingTempIds = new Set(optimisticPlaceholderIdsRef.current);
      optimisticPlaceholderIdsRef.current.clear();
      pendingTempIds.forEach((id) => stableRenderKeyByMessageIdRef.current.delete(id));
      setMessages((current) => {
        const next = current.filter((m) => !pendingTempIds.has(m.id));
        if (next.length === current.length) return current;
        messagesRef.current = next;
        rebuildMessageIndex(next);
        return next;
      });
    }
    cancelGenerationAction();
    abortActiveStreamingRequest();
    setGenerating(false);
    activeAssistantIdRef.current = null;
    setActiveAssistantId(null);
    if (!targetAssistantId && !targetThreadId) {
      setGenerating(false);
      return;
    }
    await aiGenerationManager.stopGeneration({ assistantMessageId: targetAssistantId, space, threadId: targetThreadId });
    if (reloadAfterStop && screenMountedRef.current) {
      await reloadMessages(targetThreadId);
    }
    if (targetThreadId === SYSTEM_ASSISTANT_THREAD_ID && screenMountedRef.current) {
      refreshSystemAssistantTask(targetAssistantId ?? null);
    }
  }

  async function handleStop() {
    userStoppedGenerationRef.current = true;
    const queueTargetThreadId = activeThreadIdRef.current ?? threadId;
    if (queueTargetThreadId) {
      setAgentQueuePaused(space, queueTargetThreadId, true);
    }
    await stopCurrentGeneration({ reloadAfterStop: true });
  }

  useEffect(() => {
    const wasGenerating = wasGeneratingQueueRef.current;
    wasGeneratingQueueRef.current = generating;
    if (!wasGenerating || generating) {
      return;
    }
    const wasUserStopped = userStoppedGenerationRef.current;
    userStoppedGenerationRef.current = false;
    const queueTargetThreadId = activeThreadIdRef.current ?? threadId;
    if (wasUserStopped || !queueTargetThreadId || !screenMountedRef.current) {
      return;
    }
    const nextItem = shiftNextQueuedAgentMessage(space, queueTargetThreadId);
    if (nextItem) {
      void dispatchSendMessage({
        typedText: nextItem.text,
        attachments: [],
        clearComposer: false,
      });
    }
  }, [generating, space, threadId]);

  const handleQueueEditItem = useCallback(
    (item: QueuedAgentMessage, nextText: string) => {
      const targetId = activeThreadIdRef.current ?? threadId;
      if (!targetId) return;
      if (item.status === 'steering') {
        retractPendingSteer(space, targetId, item.id);
      }
      updateQueuedAgentMessage(space, targetId, item.id, nextText);
    },
    [space, threadId],
  );

  const handleQueueSteerOrSendItem = useCallback(
    (item: QueuedAgentMessage) => {
      const targetId = activeThreadIdRef.current ?? threadId;
      if (!targetId) return;
      if (generating) {
        const res = steerAgentTurn(space, targetId, item.text, { messageId: item.id });
        if (res.accepted && res.mode === 'next-step') {
          removeQueuedAgentMessage(space, targetId, item.id);
          return;
        }
      }
      setAgentQueuePaused(space, targetId, false);
      removeQueuedAgentMessage(space, targetId, item.id);
      void dispatchSendMessage({
        typedText: item.text,
        attachments: [],
        clearComposer: false,
      });
    },
    [generating, space, threadId],
  );

  const handleQueueDeleteItem = useCallback(
    (item: QueuedAgentMessage) => {
      const targetId = activeThreadIdRef.current ?? threadId;
      if (!targetId) return;
      if (item.status === 'steering') {
        retractPendingSteer(space, targetId, item.id);
      }
      removeQueuedAgentMessage(space, targetId, item.id);
    },
    [space, threadId],
  );

  async function handleRegenerate(
    messageId?: string,
    resumeFromRun?: AgentRunSnapshot,
  ) {
    const targetMessageId = messageId ?? latestAssistantMessage?.id;
    if (!targetMessageId || !activeThreadId) {
      return;
    }
    userStoppedGenerationRef.current = false;
    const targetThreadId = activeThreadId;
    const actionToken = beginGenerationAction();
    if (!actionToken) {
      return;
    }
    return handleConfirmedRegenerate(
      targetThreadId,
      targetMessageId,
      actionToken,
      resumeFromRun,
    );
  }

  async function handleConfirmedRegenerate(
    targetThreadId: string,
    targetMessageId: string,
    actionToken: number,
    resumeFromRun?: AgentRunSnapshot,
  ) {
    const sendPressedAt = new Date().toISOString();
    let streamUnsubscribe: (() => void) | null = null;
    dismissPendingManualDreamConfirmation(targetThreadId);
    const { generation: streamGeneration, subscriber } =
      beginStreamingRequest(targetThreadId);
    try {
      markIntentionalLatestJump();
      await flushBufferedStreamingState({ followLatest: false });
      setPendingMessageActionId(targetMessageId);
      setGenerating(true);
      activeAssistantIdRef.current = targetMessageId;
      setActiveAssistantId(targetMessageId);
      setErrorMessage(null);
      showLatestMessageVersion(targetMessageId);
      scheduleIntentionalLatestJump(false);
      const managedGeneration =
        aiGenerationManager.startRegenerateAssistantMessage({
          assistantMessageId: targetMessageId,
          resumeFromRun,
          sendPressedAt,
          space,
          subscriber,
          threadId: targetThreadId,
          webSearchEnabled: agentEnabled && webSearchEnabledRef.current,
        });
      streamUnsubscribe = managedGeneration.unsubscribe;
      generationSubscriptionRef.current = managedGeneration.unsubscribe;
      await managedGeneration.promise;
      await syncPersistedCurrentBranchRoute(targetThreadId, true);
    } catch (error) {
      if (!isCurrentStream(targetThreadId, streamGeneration)) {
        return;
      }
      setErrorMessage(toUserFacingErrorMessage(error, "刷新失败"));
    } finally {
      setPendingMessageActionId(null);
      finishGenerationAction(actionToken);
      if (isCurrentStream(targetThreadId, streamGeneration)) {
        setGenerating(false);
        refreshSystemAssistantTask(targetMessageId);
        activeAssistantIdRef.current = null;
        setActiveAssistantId(null);
        if (generationSubscriptionRef.current === streamUnsubscribe) {
          clearGenerationSubscription();
        }
      }
    }
  }

  async function handleContinueAssistantMessage(messageId: string) {
    const targetThreadId = activeThreadId;
    if (!targetThreadId || generating) {
      return;
    }
    const targetMessage = visibleMessagesRef.current.find(
      (message) => message.id === messageId,
    );
    if (
      !targetMessage ||
      targetMessage.role !== "assistant" ||
      targetMessage.versionIndex !== targetMessage.versionTotal
    ) {
      return;
    }
    const actionToken = beginGenerationAction();
    if (!actionToken) {
      return;
    }
    const sendPressedAt = new Date().toISOString();
    let streamUnsubscribe: (() => void) | null = null;
    dismissPendingManualDreamConfirmation(targetThreadId);
    const { generation: streamGeneration, subscriber } =
      beginStreamingRequest(targetThreadId);
    const continuingMessage =
      messagesRef.current.find((message) => message.id === messageId) ?? null;
    try {
      markIntentionalLatestJump();
      await flushBufferedStreamingState({ followLatest: false });
      setPendingMessageActionId(messageId);
      setGenerating(true);
      activeAssistantIdRef.current = messageId;
      setActiveAssistantId(messageId);
      setErrorMessage(null);
      showLatestMessageVersion(messageId);
      scheduleIntentionalLatestJump(false);
      const managedGeneration =
        aiGenerationManager.startContinueAssistantMessage({
          assistantMessageId: messageId,
          sendPressedAt,
          space,
          subscriber: {
            ...subscriber,
            onCreated: ({
              assistantMessageId,
              generationId,
              userMessageId,
              thinkingExpected,
            }) => {
              subscriber.onCreated?.({
                assistantMessageId,
                generationId,
                thinkingExpected,
                userMessageId,
              });
              if (
                !isCurrentStream(targetThreadId, streamGeneration) ||
                !continuingMessage
              ) {
                return;
              }
              publishStreamingMessage(
                {
                  generationId,
                  messageId: assistantMessageId,
                  space,
                  threadId: targetThreadId,
                },
                {
                  content: continuingMessage.content,
                  reasoningText: continuingMessage.reasoningText,
                  status: 'generating',
                },
              );
            },
          },
          threadId: targetThreadId,
          webSearchEnabled: agentEnabled && webSearchEnabledRef.current,
        });
      streamUnsubscribe = managedGeneration.unsubscribe;
      generationSubscriptionRef.current = managedGeneration.unsubscribe;
      await managedGeneration.promise;
      await syncPersistedCurrentBranchRoute(targetThreadId, true);
    } catch (error) {
      if (!isCurrentStream(targetThreadId, streamGeneration)) {
        return;
      }
      setErrorMessage(toUserFacingErrorMessage(error, "继续生成失败"));
    } finally {
      setPendingMessageActionId(null);
      finishGenerationAction(actionToken);
      if (isCurrentStream(targetThreadId, streamGeneration)) {
        setGenerating(false);
        refreshSystemAssistantTask(messageId);
        activeAssistantIdRef.current = null;
        setActiveAssistantId(null);
        if (generationSubscriptionRef.current === streamUnsubscribe) {
          clearGenerationSubscription();
        }
      }
    }
  }

  async function handleContinueAssistantReply(messageId: string) {
    const targetThreadId = activeThreadId;
    if (!targetThreadId || generating) {
      return;
    }
    const targetMessage = visibleMessagesRef.current.find(
      (message) => message.id === messageId,
    );
    if (
      !targetMessage ||
      targetMessage.role !== "assistant" ||
      targetMessage.versionIndex !== targetMessage.versionTotal
    ) {
      return;
    }
    const actionToken = beginGenerationAction();
    if (!actionToken) {
      return;
    }
    const sendPressedAt = new Date().toISOString();
    let streamUnsubscribe: (() => void) | null = null;
    dismissPendingManualDreamConfirmation(targetThreadId);
    const { generation: streamGeneration, subscriber } =
      beginStreamingRequest(targetThreadId);
    try {
      markIntentionalLatestJump();
      await flushBufferedStreamingState({ followLatest: false });
      setPendingMessageActionId(messageId);
      setGenerating(true);
      setErrorMessage(null);
      scheduleIntentionalLatestJump(false);
      const managedGeneration =
        aiGenerationManager.startContinueAssistantReply({
          assistantMessageId: messageId,
          sendPressedAt,
          space,
          webSearchEnabled: agentEnabled && webSearchEnabledRef.current,
          subscriber: {
            ...subscriber,
            onCreated: ({
              assistantMessageId,
              generationId,
              userMessageId,
              thinkingExpected,
            }) => {
              if (!isCurrentStream(targetThreadId, streamGeneration)) {
                return;
              }
              subscriber.onCreated?.({
                assistantMessageId,
                generationId,
                thinkingExpected,
                userMessageId,
              });
              setMessages((current) => {
                let changed = false;
                const nextMessages = current.map((message) => {
                  if (message.id !== assistantMessageId) {
                    return message;
                  }
                  changed = true;
                  return {
                    ...message,
                    promptSnapshotJson: JSON.stringify({
                      messageDisplayKind: "standalone_assistant",
                    }),
                  };
                });
                if (!changed) {
                  return current;
                }
                messagesRef.current = nextMessages;
                rebuildMessageIndex(nextMessages);
                return nextMessages;
              });
              showLatestMessageVersion(assistantMessageId);
            },
          },
          threadId: targetThreadId,
        });
      streamUnsubscribe = managedGeneration.unsubscribe;
      generationSubscriptionRef.current = managedGeneration.unsubscribe;
      await managedGeneration.promise;
      await syncPersistedCurrentBranchRoute(targetThreadId, true);
    } catch (error) {
      if (!isCurrentStream(targetThreadId, streamGeneration)) {
        return;
      }
      setErrorMessage(toUserFacingErrorMessage(error, "续答失败"));
    } finally {
      setPendingMessageActionId(null);
      finishGenerationAction(actionToken);
      if (isCurrentStream(targetThreadId, streamGeneration)) {
        setGenerating(false);
        refreshSystemAssistantTask(messageId);
        activeAssistantIdRef.current = null;
        setActiveAssistantId(null);
        if (generationSubscriptionRef.current === streamUnsubscribe) {
          clearGenerationSubscription();
        }
      }
    }
  }

  function handleReplyToAssistant(messageId: string) {
    if (generating) {
      return;
    }
    if (assistantReplyTarget?.messageId === messageId) {
      pendingReplyTargetScrollMessageIdRef.current = null;
      clearReplyTargetVisibilityTimeouts();
      setAssistantReplyTarget(null);
      return;
    }
    const targetMessage = visibleMessagesRef.current.find(
      (message) => message.id === messageId,
    );
    if (
      !targetMessage ||
      targetMessage.role !== "assistant" ||
      targetMessage.status !== "completed" ||
      targetMessage.versionIndex !== targetMessage.versionTotal
    ) {
      return;
    }
    setAssistantReplyTarget({
      messageId,
    });
    setErrorMessage(null);
    scheduleReplyTargetVisibility(messageId);
  }

  function handleEditUserMessage(messageId: string, customDraft?: string) {
    if (generating) {
      return;
    }
    editingUserMessageIdRef.current = messageId;
    setEditingUserMessageId(messageId);
    setEditingUserMessageInitialDraft(customDraft ?? null);
    setErrorMessage(null);
    scheduleInlineEditVisibility(messageId);
  }

  function cancelInlineEdit() {
    clearInlineEditVisibilityTimeouts();
    editingUserMessageIdRef.current = null;
    setEditingUserMessageId(null);
    setEditingUserMessageInitialDraft(null);
  }

  async function handleVoiceStart() {
    if (Platform.OS === 'android') {
      const permission = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      );
      if (permission !== PermissionsAndroid.RESULTS.GRANTED) {
        const message = permission === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN
          ? '麦克风权限已被永久拒绝，请到系统设置中为 Pixory 开启。'
          : '需要麦克风权限才能进行语音输入。';
        ToastAndroid.show(message, ToastAndroid.SHORT);
        setErrorMessage(message);
        return;
      }
    }
    const caps = await getSpeechRecognitionCapabilities().catch(() => ({ available: false, onDeviceAvailable: false }));
    setVoiceMode(caps.onDeviceAvailable ? 'on_device' : 'system');
    // startSpeechRecognition is safely coordinated inside stt.startVoiceInput
    await stt.startVoiceInput();
  }

  async function handleVoiceStop() {
    await stopSpeechRecognition().catch(() => false);
    // asrService.transcribeAudio is coordinated by speech-to-text / event.type === 'result'
    await stt.stopVoiceInput();
  }

  async function handleVoiceInput() {
    await stt.toggleVoiceInput();
  }

  function handleCancelVoiceInput() {
    stt.cancelVoiceInput();
  }

  function openCitation(citation: AiCitationRecord) {
    if (citation.sourceType === "document_chunk") {
      onOpenSource(
        citation.sourceId,
        citation.label,
        citation.locator as AiDocumentReaderLocator,
      );
      return;
    }
    // prettier-ignore
    if (citation.sourceType === 'ip_metadata') {
      const ipId =
        typeof citation.locator.ipId === "number"
          ? citation.locator.ipId
          : Number(citation.sourceId);
      if (Number.isFinite(ipId)) {
        onOpenIpSource(ipId, citation.locator);
      }
      return;
    }
    // prettier-ignore
    if (citation.sourceType === 'image_note') {
      const imageId =
        typeof citation.locator.imageId === "number"
          ? citation.locator.imageId
          : Number(citation.sourceId);
      if (Number.isFinite(imageId)) {
        onOpenImageSource(imageId);
      }
    }
  }

  function handleSelectMessageVersion(messageId: string, versionIndex: number) {
    const nextSelection = { ...selectedVersionByMessageId, [messageId]: versionIndex };
    const nextBranchScopes = getCurrentBranchScopesForSelection(nextSelection);
    const activeBranch = getActiveBranchForSelection(nextSelection);
    const targetThreadId = activeThreadIdRef.current;
    selectedVersionByMessageIdRef.current = nextSelection;
    setSelectedVersionByMessageId(nextSelection);
    setPersistedCurrentBranchScopes(nextBranchScopes);
    void persistCurrentBranchRoute(activeBranch);
    if (targetThreadId) {
      void reloadMessages(targetThreadId, false, nextBranchScopes);
    }
  }

  async function handleToggleMessageFavorite(message: AiMessageWithCitations) {
    const targetThreadId = activeThreadIdRef.current;
    if (!targetThreadId) {
      return;
    }
    const identity = buildMessageFavoriteIdentity(message);
    const nextFavorited = !favoriteStateByKey[identity.key];
    setFavoritePendingByKey((current) => ({
      ...current,
      [identity.key]: true,
    }));
    try {
      await toggleAssistantMessageFavorite({
        branchScopes: identity.branchScopes,
        favorited: nextFavorited,
        messageId: message.id,
        messageVersionIndex: identity.messageVersionIndex,
        space,
        threadId: targetThreadId,
      });
      setFavoriteStateByKey((current) => ({
        ...current,
        [identity.key]: nextFavorited,
      }));
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "更新消息收藏失败",
      );
    } finally {
      setFavoritePendingByKey((current) => {
        const next = { ...current };
        delete next[identity.key];
        return next;
      });
    }
  }

  const handleBatchDeleteSelectedMessages = useCallback(() => {
    if (selectedMessageIds.size === 0) return;
    const count = selectedMessageIds.size;
    Alert.alert('批量删除消息', `确定要删除选中的 ${count} 条消息吗？相关附件也将被移除。`, [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            const idsToDelete = Array.from(selectedMessageIds);
            await runWithDatabaseSpace(space, async (db) => {
              await aiThreadRepository.deleteMessagesByIds(db, idsToDelete);
            });
            resetMultiSelectState();
            await reloadMessages(activeThreadIdRef.current ?? threadId ?? null, false);
            void reloadRecentThreads();
          })();
        },
      },
    ]);
  }, [reloadMessages, reloadRecentThreads, resetMultiSelectState, selectedMessageIds, space, threadId]);

  const selectedAssistantMessageCount = useMemo(() => {
    if (!isMultiSelectMode || selectedMessageIds.size === 0) return 0;
    let count = 0;
    for (const msg of visibleMessages) {
      if (msg.role === 'assistant' && selectedMessageIds.has(msg.id)) {
        count += 1;
      }
    }
    return count;
  }, [isMultiSelectMode, selectedMessageIds, visibleMessages]);

  const handleBatchCopySelectedMessages = useCallback(() => {
    if (selectedMessageIds.size === 0) return;
    const copyableMessages = visibleMessages.filter((m) => {
      if (!selectedMessageIds.has(m.id)) return false;
      if (m.role !== 'user' && m.role !== 'assistant') return false;
      return formatMessagesAsPlainText({
        assistantName: participantAppearance.assistantName,
        messages: [m],
        userName: participantAppearance.userNickname,
      }).trim().length > 0;
    });
    if (copyableMessages.length === 0) {
      if (Platform.OS === 'android') {
        ToastAndroid.show('所选消息暂无可复制内容', ToastAndroid.SHORT);
      }
      return;
    }
    const text = formatMessagesAsPlainText({
      assistantName: participantAppearance.assistantName,
      messages: copyableMessages,
      userName: participantAppearance.userNickname,
    });
    void Clipboard.setStringAsync(text)
      .then(() => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        resetMultiSelectState();
        if (Platform.OS === 'android') {
          ToastAndroid.show(`已合并复制 ${copyableMessages.length} 条消息`, ToastAndroid.SHORT);
        }
      })
      .catch(() => {
        if (Platform.OS === 'android') {
          ToastAndroid.show('复制失败，请重试', ToastAndroid.SHORT);
        }
      });
  }, [
    participantAppearance.assistantName,
    participantAppearance.userNickname,
    resetMultiSelectState,
    selectedMessageIds,
    visibleMessages,
  ]);

  const handleBatchFavoriteSelectedMessages = useCallback(() => {
    if (selectedMessageIds.size === 0) return;
    const targetThreadId = activeThreadIdRef.current ?? threadId;
    if (!targetThreadId) return;
    const assistantMessages = visibleMessages.filter(
      (m) => m.role === 'assistant' && selectedMessageIds.has(m.id),
    );
    if (assistantMessages.length === 0) return;
    void (async () => {
      let succeeded = 0;
      for (const msg of assistantMessages) {
        const identity = buildMessageFavoriteIdentity(msg);
        try {
          await toggleAssistantMessageFavorite({
            branchScopes: identity.branchScopes,
            favorited: true,
            messageId: msg.id,
            messageVersionIndex: identity.messageVersionIndex,
            space,
            threadId: targetThreadId,
          });
          setFavoriteStateByKey((prev) => ({
            ...prev,
            [identity.key]: true,
          }));
          succeeded += 1;
        } catch (e) {
          console.error(e);
        }
      }
      resetMultiSelectState();
      if (Platform.OS === 'android') {
        const msgText =
          succeeded === assistantMessages.length
            ? `已收藏 ${succeeded} 条 AI 回复`
            : succeeded > 0
              ? `已收藏 ${succeeded}/${assistantMessages.length} 条 AI 回复，其余失败`
              : '收藏失败，请重试';
        ToastAndroid.show(msgText, ToastAndroid.SHORT);
      }
    })();
  }, [
    buildMessageFavoriteIdentity,
    resetMultiSelectState,
    selectedMessageIds,
    space,
    threadId,
    visibleMessages,
  ]);

  const guardPersonalShare = useCallback(
    (proceed: () => void) => {
      if (space !== 'personal') {
        proceed();
        return;
      }
      Alert.alert(
        '私密空间内容提醒',
        '当前对话位于私密空间，分享或导出会将所选内容带出本地隔离区，确定继续吗？',
        [
          { text: '取消', style: 'cancel' },
          { text: '继续导出', style: 'destructive', onPress: proceed },
        ],
      );
    },
    [space],
  );

  const handleBatchShareCardSelectedMessages = useCallback(() => {
    if (selectedMessageIds.size === 0) return;
    const selected = visibleMessages.filter((m) => selectedMessageIds.has(m.id));
    if (selected.length === 0) return;
    guardPersonalShare(() => {
      resetMultiSelectState();
      setShareCardMessages(selected);
    });
  }, [guardPersonalShare, resetMultiSelectState, selectedMessageIds, visibleMessages]);

  const handleBatchExportMarkdownSelectedMessages = useCallback(() => {
    if (selectedMessageIds.size === 0) return;
    const selected = visibleMessages.filter((m) => selectedMessageIds.has(m.id));
    if (selected.length === 0) return;
    guardPersonalShare(() => {
      void exportMessagesAsMarkdownFile({
        assistantName: participantAppearance.assistantName,
        messages: selected,
        title: displayTitle,
        userName: participantAppearance.userNickname,
      })
        .then(() => {
          resetMultiSelectState();
        })
        .catch((error) => {
          setErrorMessage(error instanceof Error ? error.message : '导出 Markdown 失败');
        });
    });
  }, [
    displayTitle,
    guardPersonalShare,
    participantAppearance.assistantName,
    participantAppearance.userNickname,
    resetMultiSelectState,
    selectedMessageIds,
    visibleMessages,
  ]);

  const handleArtifactLongPress = useCallback((
    artifactKind: 'diary' | 'dream' | 'dreamJob',
    groupId: string,
    versionId: string,
    createdAt: string,
    pageX: number,
    pageY: number,
  ) => {
    if (isUserDraggingRef.current || isMomentumScrollingRef.current) return;
    setArtifactContextMenuState({
      anchorX: pageX,
      anchorY: pageY,
      artifactKind,
      createdAt,
      groupId,
      versionId,
    });
  }, []);

  const handleHideArtifactFromChat = useCallback(async () => {
    const artifact = artifactContextMenuState;
    const targetThreadId = activeThreadIdRef.current;
    if (!artifact || !targetThreadId || artifact.artifactKind === 'dreamJob') return;
    setArtifactActionPending(true);
    try {
      await runWithDatabaseSpace(space, (db) =>
        companionArtifactChatStateRepository.hide(db, {
          artifactGroupId: artifact.groupId,
          artifactKind: artifact.artifactKind as 'diary' | 'dream',
          threadId: targetThreadId,
        }),
      );
      if (artifact.artifactKind === 'diary') {
        await reloadRoleDiaries();
      } else {
        await reloadRoleDreams();
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? `从聊天中移除失败：${error.message}` : '从聊天中移除失败，请稍后重试。');
    } finally {
      setArtifactActionPending(false);
    }
  }, [artifactContextMenuState, reloadRoleDiaries, reloadRoleDreams, space]);

  const handleRegenerateArtifactVersion = useCallback(async () => {
    const artifact = artifactContextMenuState;
    if (!artifact || artifact.artifactKind === 'dreamJob') return;
    setArtifactActionPending(true);
    try {
      if (artifact.artifactKind === 'diary') {
        regeneratedArtifactGroupIdsRef.current.add(artifact.groupId);
        const result = await regenerateDiaryVersion({ space, versionId: artifact.versionId });
        setSelectedArtifactVersionByGroupId((current) => ({ ...current, [artifact.groupId]: result.versionId }));
        await reloadRoleDiaries();
      } else {
        pendingDreamRegenerationBaseVersionByGroupIdRef.current.set(artifact.groupId, artifact.versionId);
        setRegeneratingDreamGroupIds((current) => new Set(current).add(artifact.groupId));
        await regenerateDreamVersion({ dreamId: artifact.versionId, space });
      }
    } catch (error) {
      regeneratedArtifactGroupIdsRef.current.delete(artifact.groupId);
      pendingDreamRegenerationBaseVersionByGroupIdRef.current.delete(artifact.groupId);
      setRegeneratingDreamGroupIds((current) => {
        const next = new Set(current);
        next.delete(artifact.groupId);
        return next;
      });
      setErrorMessage(error instanceof Error ? `重新生成失败：${error.message}` : '重新生成失败，请稍后重试。');
    } finally {
      setArtifactActionPending(false);
    }
  }, [artifactContextMenuState, reloadRoleDiaries, reloadRoleDreams, space]);

  const handleDeleteDreamJob = useCallback(async () => {
    const artifact = artifactContextMenuState;
    if (!artifact || artifact.artifactKind !== 'dreamJob') return;
    setArtifactActionPending(true);
    try {
      await runWithDatabaseSpace(space, (db) => dreamRepository.deleteJob(db, artifact.groupId));
      await reloadRoleDreams();
    } catch (error) {
      setErrorMessage(error instanceof Error ? `删除失败：${error.message}` : '删除失败，请稍后重试。');
    } finally {
      setArtifactActionPending(false);
    }
  }, [artifactContextMenuState, reloadRoleDreams, space]);

  const artifactContextMenuActions: AnchoredContextMenuAction[] = artifactContextMenuState
    ? artifactContextMenuState.artifactKind === 'dreamJob'
      ? [
          {
            disabled: artifactActionPending,
            icon: 'trash-outline',
            key: 'delete-dream-job',
            label: '删除',
            onPress: () => { void handleDeleteDreamJob(); },
          },
        ]
      : [
          {
            disabled: artifactActionPending
              || (artifactContextMenuState.artifactKind === 'dream'
                && regeneratingDreamGroupIds.has(artifactContextMenuState.groupId)),
            icon: 'refresh-outline',
            key: 'regenerate-artifact',
            label: '重新生成',
            onPress: () => { void handleRegenerateArtifactVersion(); },
          },
          {
            disabled: artifactActionPending,
            icon: 'eye-off-outline',
            key: 'hide-artifact-from-chat',
            label: '从聊天中移除',
            onPress: () => { void handleHideArtifactFromChat(); },
          },
        ]
    : [];

  const baseMessageContextMenuTarget = messageContextMenuState
    ? (visibleMessagesById.get(messageContextMenuState.messageId) ?? null)
    : null;
  const messageContextMenuTarget = baseMessageContextMenuTarget
    ? mergeBufferedStreamingPatchIntoContextMenuTarget(
        baseMessageContextMenuTarget,
        bufferedStreamingPatchRef.current,
      )
    : null;
  const messageContextMenuPresentation = messageContextMenuTarget
    ? {
        anchorX: messageContextMenuState?.anchorX ?? 0,
        anchorY: messageContextMenuState?.anchorY ?? 0,
        timeLabel: formatAiMessageMinute(
          messageContextMenuTarget.completedAt ??
            messageContextMenuTarget.updatedAt ??
            messageContextMenuTarget.createdAt,
        ),
      }
    : null;

  useEffect(() => {
    if (messageContextMenuState && !messageContextMenuTarget) {
      setMessageContextMenuState(null);
    }
  }, [messageContextMenuState, messageContextMenuTarget]);

  const handleMessageLongPress = useCallback(
    (
      message: AiMessageWithCitations,
      pageX: number,
      pageY: number,
    ) => {
      if (isUserDraggingRef.current || isMomentumScrollingRef.current) return;
      if (isMultiSelectModeRef.current) {
        toggleMultiSelectMessage(message.id);
        return;
      }
      setMessageContextMenuState({
        anchorX: pageX,
        anchorY: pageY,
        messageId: message.id,
      });
    },
    [toggleMultiSelectMessage],
  );

  const handleToggleVoiceSpeak = useCallback(
    (targetMessage: AiMessageWithCitations) => {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      const isSpeakingThis = activeVoicePlaybackId === targetMessage.id;
      const isLoadingThis = synthesizingVoiceMessageId === targetMessage.id;
      if (isSpeakingThis || isLoadingThis) {
        void voiceService.stop();
        setSynthesizingVoiceMessageId(null);
        return;
      }
      // 若当前有其他正在播放或合成的朗读，先停止清理
      if (activeVoicePlaybackId || synthesizingVoiceMessageId) {
        void voiceService.stop();
      }
      const content = targetMessage.content || targetMessage.errorMessage || "";
      if (!content.trim()) return;

      setSynthesizingVoiceMessageId(targetMessage.id);
      void runWithDatabaseSpace(space, async (db) => {
        try {
          await voiceService.speak(
            content,
            {
              db,
              space,
              scopeType: 'thread_long',
              threadId: activeThreadId,
              roleCardId: activeDiaryRoleCardIdRef.current,
            },
            targetMessage.id,
          );
        } catch (error) {
          const rawMsg = error instanceof Error ? error.message : "语音朗读失败";
          let userFriendlyMsg = rawMsg;
          if (rawMsg.includes('熔断') || rawMsg.includes('连续失败')) {
            resetTier1CircuitBreaker();
            userFriendlyMsg = '云端语音服务连续请求受阻，已为您自动重置保护状态，请再次点击朗读尝试。';
          } else if (rawMsg.includes('超时')) {
            userFriendlyMsg = `${rawMsg}（长消息生成时间较长，建议在【声音与朗读】中检查模型地址或稍后重试）`;
          }
          if (Platform.OS === 'android') {
            ToastAndroid.show(userFriendlyMsg, ToastAndroid.SHORT);
          }
          setVoiceNoticeDialog({
            visible: true,
            title: '朗读提示',
            message: userFriendlyMsg,
          });
          setErrorMessage(`语音朗读提示：${userFriendlyMsg}`);
        } finally {
          setSynthesizingVoiceMessageId((current) => (current === targetMessage.id ? null : current));
        }
      });
    },
    [space, activeThreadId, activeVoicePlaybackId, synthesizingVoiceMessageId],
  );

  const handleScrollToVoiceMessage = useCallback(
    (messageId: string) => {
      const index = invertedMessageIndexById.get(messageId);
      if (typeof index === 'number' && index >= 0) {
        messageListRef.current?.scrollToIndex({
          animated: true,
          index,
          viewPosition: 0.42,
        });
      }
    },
    [invertedMessageIndexById],
  );

  const messageContextMenuActions: AiMessageContextMenuAction[] = [];
  if (messageContextMenuTarget) {
    const message = messageContextMenuTarget;
    const content = message.content || message.errorMessage || "";
    const hasContent = Boolean(content.trim());
    const selectableContent = getSelectableMessageContent(message);
    const actionPending = pendingMessageActionId === message.id;
    const targetsLatestVersion =
      message.versionIndex === message.versionTotal;

    messageContextMenuActions.push(
      {
        disabled: !hasContent,
        icon: "copy-outline",
        key: "copy",
        label: "复制",
        onPress: () => {
          void copyMessageContent(message);
        },
        renderIcon: ({ color, size }) => <CopyIcon color={color} size={size} />,
      },
      {
        disabled: !selectableContent.trim(),
        icon: "text-outline",
        key: "select-text",
        label: "选择文本",
        onPress: () => setMessageTextSelectionContent({
          messageId: message.id,
          content: selectableContent,
          role: message.role,
        }),
        renderIcon: ({ color, size }) => <SelectTextIcon color={color} size={size} />,
      },
      {
        disabled: generating || !selectableContent.trim(),
        icon: "return-down-forward-outline",
        key: "quote-reply",
        label: "引用追问",
        onPress: () => {
          const excerpt = buildQuoteReplyExcerpt(selectableContent);
          if (!excerpt) return;
          void Haptics.selectionAsync().catch(() => {});
          const speakerLabel =
            message.role === "user"
              ? (participantAppearance.userNickname?.trim() || "我")
              : (participantAppearance.assistantName?.trim() || "AI");
          setActiveTweakArtifact(null);
          setQuotedReply({
            excerpt,
            messageId: message.id,
            speakerLabel,
          });
        },
        renderIcon: ({ color, size }) => (
          <Ionicons color={color} name="return-down-forward-outline" size={size} />
        ),
      },
      {
        disabled: !hasContent,
        icon: "share-outline",
        key: "share-message",
        label: "分享卡片",
        onPress: () => {
          guardPersonalShare(() => {
            setShareCardMessages([message]);
          });
        },
        renderIcon: ({ color, size }) => (
          <Ionicons color={color} name="share-outline" size={size} />
        ),
      },
    );

    const executableSandboxTarget = extractSandboxExecutableCode(message.content);
    if (executableSandboxTarget) {
      messageContextMenuActions.push({
        disabled: false,
        icon: "play-circle-outline",
        key: "sandbox-run",
        label: "沙箱运行",
        onPress: () => {
          handleOpenSandbox({
            code: executableSandboxTarget.code,
            language: executableSandboxTarget.language,
            messageId: message.id,
          });
        },
        renderIcon: ({ color, size }) => (
          <Ionicons color={color} name="play-circle-outline" size={size} />
        ),
      });
    }

    const favoriteIdentity =
      favoriteIdentityByMessageId.get(message.id) ?? null;
    const favorited = favoriteIdentity
      ? Boolean(favoriteStateByKey[favoriteIdentity.key])
      : false;
    const favoritePending = favoriteIdentity
      ? Boolean(favoritePendingByKey[favoriteIdentity.key])
      : false;

    messageContextMenuActions.push(
      {
        disabled:
          !favoriteIdentity ||
          favoritePending ||
          actionPending ||
          (generating && message.id === activeAssistantId),
        icon: favorited ? "star" : "star-outline",
        key: "favorite",
        label: favorited ? "取消收藏" : "收藏",
        onPress: () => {
          void handleToggleMessageFavorite(message);
        },
        renderIcon: ({ color, size }) => <FavoriteStarIcon color={color} favorited={favorited} size={size} />,
        selected: favorited,
      },
      {
        disabled: generating || actionPending,
        icon: "checkbox-outline",
        key: "multi-select",
        label: "多选",
        onPress: () => {
          Keyboard.dismiss();
          lastSelectedMessageIdRef.current = message.id;
          setIsMultiSelectMode(true);
          setSelectedMessageIds(new Set([message.id]));
          setMessageContextMenuState(null);
        },
        renderIcon: ({ color, size }) => (
          <Ionicons color={color} name="checkbox-outline" size={size} />
        ),
      },
    );

    if (message.role === "user") {
      messageContextMenuActions.push({
        disabled: generating || actionPending || !targetsLatestVersion,
        icon: "create-outline",
        key: "edit",
        label: "修改",
        onPress: () => handleEditUserMessage(message.id),
        renderIcon: ({ color, size }) => <EditIcon color={color} size={size} />,
      });
    }

    messageContextMenuActions.push({
      danger: true,
      disabled: generating || actionPending,
      icon: "trash-outline",
      key: "delete",
      label: "删除",
      onPress: () => {
        Alert.alert('删除消息', '确定要删除这条消息吗？相关附件也将被移除。', [
          { text: '取消', style: 'cancel' },
          {
            text: '删除',
            style: 'destructive',
            onPress: () => {
              void (async () => {
                await runWithDatabaseSpace(space, async (db) => {
                  await aiThreadRepository.deleteMessagesByIds(db, [message.id]);
                });
                await reloadMessages(activeThreadIdRef.current ?? threadId ?? null, false);
                void reloadRecentThreads();
              })();
            },
          },
        ]);
      },
      renderIcon: ({ color, size }) => <Ionicons color={color} name="trash-outline" size={size} />,
    });

    if (message.role !== "user") {
      const replyActionMode =
        replyActionModeByMessageId.get(message.id) ?? "continue";
      const canContinueGeneration =
        targetsLatestVersion &&
        !generating &&
        !actionPending &&
        hasContent &&
        (message.status === "failed" || message.status === "stopped");
      const canContinueOrReply =
        targetsLatestVersion &&
        !generating &&
        !actionPending &&
        hasContent &&
        message.status === "completed";
      const canRegenerate =
        !generating &&
        !actionPending &&
        (message.status === "completed" ||
          message.status === "failed" ||
          message.status === "stopped");

      if (canContinueGeneration) {
        messageContextMenuActions.push({
          disabled: !canContinueGeneration,
          icon: "play-forward-outline",
          key: "continue-generation",
          label: "断点接续",
          onPress: () => handleContinueAssistantMessage(message.id),
          renderIcon: ({ color, size }) => <ContinueGenerationIcon color={color} size={size} />,
        });
      }
      if (canContinueOrReply || !canContinueGeneration) {
        messageContextMenuActions.push({
          disabled: !canContinueOrReply,
          icon: "chatbubble-ellipses-outline",
          key: "continue-or-reply",
          label: replyActionMode === "reply" ? "AI续写" : "续答",
          onPress: () => {
            if (replyActionMode === "reply") {
              handleReplyToAssistant(message.id);
              return;
            }
            handleContinueAssistantReply(message.id);
          },
          renderIcon: ({ color, size }) => <ContinueReplyIcon color={color} size={size} />,
        });
      }
      messageContextMenuActions.push(
        {
          disabled: !canRegenerate,
          icon: "refresh-outline",
          key: "regenerate",
          label: "重新生成",
          onPress: () => {
            void handleRegenerate(message.id);
          },
          renderIcon: ({ color, size }) => <RegenerateIcon color={color} size={size} />,
        },
        {
          disabled: !canRegenerate || isSystemAssistant,
          icon: "sparkles-outline",
          key: "regenerate-options",
          label: "换模型",
          onPress: () => {
            setRegenerateOptionsMessageId(message.id);
          },
          renderIcon: ({ color, size }) => (
            <Ionicons color={color} name="sparkles-outline" size={size} />
          ),
        },
      );

      const isSpeakingThis = activeVoicePlaybackId === message.id;
      const isLoadingThis = synthesizingVoiceMessageId === message.id;
      messageContextMenuActions.push({
        disabled: !hasContent || isLoadingThis,
        icon: isSpeakingThis ? "stop-circle-outline" : "volume-medium-outline",
        key: "voice-speak",
        label: isLoadingThis ? "准备中..." : (isSpeakingThis ? "停止朗读" : "朗读"),
        onPress: () => {
          handleToggleVoiceSpeak(message);
        },
        renderIcon: ({ color, size }) => (
          isLoadingThis ? (
            <ActivityIndicator color={color} size={size * 0.75} />
          ) : (
            <VoiceSpeakIcon activeColor={color} color={color} isPlaying={isSpeakingThis} size={size} />
          )
        ),
      });

      if (!isSystemAssistant && message.id === latestVisibleMessageId) {
        const canReplyAssistInMenu =
          !generating &&
          !actionPending &&
          hasContent &&
          message.status === "completed" &&
          canOpenReplyAssist(visibleMessages);
        messageContextMenuActions.push({
          disabled: !canReplyAssistInMenu,
          icon: "bulb-outline",
          key: "reply-assist",
          label: "帮答",
          onPress: () => {
            void handleOpenReplyAssist();
          },
          renderIcon: ({ color, size }) => (
            <ReplyAssistIcon color={color} size={size} />
          ),
        });
      }
    }
  }

  const handleToggleMessageFavoriteRef = useRef(handleToggleMessageFavorite);
  handleToggleMessageFavoriteRef.current = handleToggleMessageFavorite;
  const copyMessageContentRef = useRef(copyMessageContent);
  copyMessageContentRef.current = copyMessageContent;
  const handleRegenerateRef = useRef(handleRegenerate);
  handleRegenerateRef.current = handleRegenerate;
  const handleSubmitInlineRewriteRef = useRef(handleSubmitInlineRewrite);
  handleSubmitInlineRewriteRef.current = handleSubmitInlineRewrite;

  const handleOpenBubbleDocument = useCallback(
    (target: { uri?: string; title?: string; content?: string | Uint8Array; mode?: 'clean' | 'diff' }) => {
      if (
        target.uri &&
        resolveAttachmentKind(undefined, target.title ?? "", target.uri, {
          includeSvg: true,
        }) === "image"
      ) {
        const collected = collectAiChatGalleryImages(visibleMessagesRef.current);
        previewIsPendingAttachmentsRef.current = false;
        setPreviewImageState(
          resolveChatGalleryState(collected, {
            uri: target.uri,
            title: target.title,
          }),
        );
        return;
      }
      setDocViewerState({
        visible: true,
        title: target.title,
        uri: target.uri,
        content: target.content,
        mode: target.mode,
      });
    },
    [],
  );

  const handleBubbleAttachmentPress = useCallback(
    (attachment: NonNullable<AiMessageWithCitations['attachments']>[number]) => {
      if (
        attachment.localUri &&
        (attachment.kind === "image" ||
          resolveAttachmentKind(
            attachment.mimeType,
            attachment.name,
            attachment.localUri,
            { includeSvg: true },
          ) === "image")
      ) {
        const collected = collectAiChatGalleryImages(visibleMessagesRef.current);
        previewIsPendingAttachmentsRef.current = false;
        setPreviewImageState(
          resolveChatGalleryState(collected, {
            idSuffix: attachment.id ? `:${attachment.id}` : undefined,
            uri: attachment.localUri,
            title: attachment.name,
          }),
        );
        return;
      }
      if (attachment.kind === "document") {
        if (attachment.documentId) {
          onOpenSource(attachment.documentId, attachment.name);
        } else if (attachment.localUri) {
          setDocViewerState({
            visible: true,
            title: attachment.name,
            uri: attachment.localUri,
            content: "",
            mode: "clean",
          });
        }
      }
    },
    [onOpenSource],
  );

  const handleBubbleToggleFavorite = useCallback((targetMessage: AiMessageWithCitations) => {
    void handleToggleMessageFavoriteRef.current(targetMessage);
  }, []);

  const handleBubbleCopy = useCallback((targetMessage: AiMessageWithCitations) => {
    void copyMessageContentRef.current(targetMessage);
  }, []);

  const handleRequestOpenApproval = useCallback((req: AgentApprovalRequest) => {
    setActiveApprovalRequest(req);
  }, []);

  const handleOpenAgentSources = useCallback(
    (citations: AgentCitation[], focused?: AgentCitation) => {
      setSourcesSheetState({
        visible: true,
        citations,
        initialCitationId: focused?.id ?? null,
      });
    },
    [],
  );

  const handleBubbleRegenerate = useCallback((messageId: string) => {
    void handleRegenerateRef.current(messageId);
  }, []);

  const handleOpenRegenerateOptions = useCallback((messageId: string) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setRegenerateOptionsMessageId(messageId);
  }, []);

  const handleBubbleSubmitEdit = useCallback((messageId: string, content: string) => {
    void handleSubmitInlineRewriteRef.current(messageId, content);
  }, []);

  const messageKeyExtractor = useCallback(
    (item: VisibleMessageItem) =>
      item.type === "messageSegment" || item.type === "tailDebtSpacer"
        ? getTailReplayItemKey(item)
        : item.type === "message"
          ? (stableRenderKeyByMessageIdRef.current.get(item.message.id) ?? item.id)
          : item.id,
    [],
  );

  const renderMessageItem = useCallback(
    ({ item, index }: { item: VisibleMessageItem; index: number }) => {
      if (item.type === 'systemTask') {
        return (
          <View style={styles.messageItemRowSpacing}>
            <SystemAssistantTaskCard task={item.task} ips={systemAssistant.ips}
              disabled={['executing', 'undoing'].includes(item.task.status)}
              onSelectIp={ipId => { void systemAssistant.runtime?.resolveInput(item.task.assistantMessageId, ipId); }}
              onConfirm={() => { void systemAssistant.runtime?.approve(item.task.assistantMessageId); }}
              onCancel={() => { void systemAssistant.runtime?.cancel(item.task.assistantMessageId); }}
              onRetry={() => {
                if (!item.task.action || item.task.action.type === 'role-draft') handleBubbleRegenerate(item.task.assistantMessageId);
                else void systemAssistant.runtime?.retry(item.task.assistantMessageId);
              }}
              onUndo={() => { void systemAssistant.runtime?.undo(item.task.assistantMessageId); }}
              onCreateIp={() => onNavigateToCreateIp?.()}
              onOpenRole={roleCardId => onNavigateToGlobalRoute?.('ai-role-card-detail', { roleCardId })}
              onStartChat={onStartChatWithRole ? async (roleCardId) => {
                try {
                  await onStartChatWithRole(roleCardId);
                } catch (error) {
                  setErrorMessage(error instanceof Error && error.message.trim() ? error.message.trim() : '无法开启角色对话，请重试。');
                }
              } : undefined}
              onTouchInteractionChange={handleSystemTaskCardInteractionChange} />
          </View>
        );
      }
      if (item.type === "dateSeparator") {
        return <Text style={styles.dateSeparator}>{item.label}</Text>;
      }
      if (item.type === "systemTaskEnded") {
        return (
          <View style={[styles.messageItemRowSpacing, { padding: 12, alignItems: 'center', flexDirection: 'row', justifyContent: 'center' }]}>
            <Text style={{ color: aiLightColors.muted, fontSize: 12 }}>任务已结束</Text>
          </View>
        );
      }
      if (item.type === 'diary') {
        return (
          <View style={styles.messageItemRowSpacing}>
            <DiaryChatCard
              contextOptIn={item.diary.contextOptIn}
              createdAt={item.diary.updatedAt}
              diaryDate={item.diary.diaryDate}
              onContextChoice={(accepted) => {
                // Optimistic update: reflect the choice immediately in the UI
                // without waiting for the async DB write to complete.
                setRoleDiaries((prev) =>
                  prev.map((d) => d.id === item.diary.id ? { ...d, contextOptIn: accepted } : d),
                );
                void runWithDatabaseSpace(space, (db) =>
                  diaryRepository.setContextOptIn(db, item.diary.id, accepted),
                )
                  .then(() => reloadRoleDiaries())
                  .catch(() => undefined);
              }}
              onLongPress={(pageX, pageY) => handleArtifactLongPress(
                'diary', item.diary.id, item.version.id, item.diary.updatedAt, pageX, pageY,
              )}
              onNextVersion={() => setSelectedArtifactVersionByGroupId((current) => ({
                ...current,
                [item.diary.id]: (diaryVersionsById[item.diary.id] ?? [])[Math.min(item.versionIndex, item.versionTotal - 1)]?.id ?? item.version.id,
              }))}
              onOpen={() => onOpenDiary(item.diary.id, item.version.id)}
              onPreviousVersion={() => setSelectedArtifactVersionByGroupId((current) => ({
                ...current,
                [item.diary.id]: (diaryVersionsById[item.diary.id] ?? [])[Math.max(0, item.versionIndex - 2)]?.id ?? item.version.id,
              }))}
              themeKey={item.diary.themeKey}
              versionIndex={item.versionIndex}
              versionTotal={item.versionTotal}
            />
          </View>
        );
      }
      switch (item.type) {
        case 'dream':
          return (
            <View style={styles.messageItemRowSpacing}>
              <DreamChatCard
                createdAt={item.anchorCreatedAt}
                onLongPress={(pageX, pageY) => handleArtifactLongPress(
                  'dream', item.dream.versionGroupId, item.dream.id, item.anchorCreatedAt, pageX, pageY,
                )}
                onNextVersion={() => setSelectedArtifactVersionByGroupId((current) => ({
                  ...current,
                  [item.dream.versionGroupId]: (dreamVersionsByGroupId[item.dream.versionGroupId] ?? [])[Math.min(item.versionIndex, item.versionTotal - 1)]?.id ?? item.dream.id,
                }))}
                onOpen={() => onOpenDream(item.dream.id)}
                onPreviousVersion={() => setSelectedArtifactVersionByGroupId((current) => ({
                  ...current,
                  [item.dream.versionGroupId]: (dreamVersionsByGroupId[item.dream.versionGroupId] ?? [])[Math.max(0, item.versionIndex - 2)]?.id ?? item.dream.id,
                }))}
                title={item.dream.title}
                versionIndex={item.versionIndex}
                versionTotal={item.versionTotal}
              />
            </View>
          );
        case 'dreamJob':
          const failure = presentDreamFailure(item.job.lastErrorCode);
          return (
            <View style={styles.messageItemRowSpacing}>
              <DreamChatCard actionLabel={failure.actionLabel} createdAt={item.job.createdAt} failureMessage={failure.message} title="未命名梦境" status={item.job.status === 'waiting_model' ? 'waiting_model' : item.job.status === 'failed' ? 'failed' : 'generating'} onCancel={() => void handleDreamJobCancel(item.job)} onRetry={() => void handleDreamJobRetry(item.job)} onLongPress={(pageX, pageY) => handleArtifactLongPress('dreamJob', item.job.id, item.job.id, item.job.createdAt, pageX, pageY)} />
            </View>
          );
      }
      if (item.type === "streamTailSpacer") {
        return <AiStreamingTailSpacer height={item.height} />;
      }
      if (item.type === "tailDebtSpacer") {
        return <AiStreamingTailSpacer height={item.height} />;
      }
      if (item.type === "streamTailContinuation") {
        const message = visibleMessagesById.get(item.group.messageId) ?? null;
        return (
          <AiStreamingTailContinuationBubble
            bubbleWidth={getStreamingBubbleWidth()}
            group={item.group}
            onLongPress={
              message
                ? (pageX, pageY) => handleMessageLongPress(message, pageX, pageY)
                : undefined
            }
            onMeasured={handleMeasuredTailBlock}
          />
        );
      }
      if (item.type === "messageSegment") {
        const tailState = streamingTailStateRef.current;
        const blocks = tailState.blocks.filter(
          (block) =>
            block.messageId === item.messageId &&
            block.lane === item.blockRange.lane &&
            block.blockIndex >= item.blockRange.startBlockIndex &&
            block.blockIndex <= item.blockRange.endBlockIndex,
        );
        if (blocks.length === 0) {
          return null;
        }
        const message = visibleMessagesById.get(item.messageId) ?? null;
        return (
          <AiStreamingTailMessageSegment
            blocks={blocks}
            bubbleWidth={getStreamingBubbleWidth()}
            citations={
              message ? (
                <AiCitationList
                  citations={message.citations}
                  onOpenCitation={openCitation}
                />
              ) : null
            }
            edge={item.edge}
            onLongPress={
              message
                ? (pageX, pageY) => handleMessageLongPress(message, pageX, pageY)
                : undefined
            }
            onMeasured={handleMeasuredTailBlock}
          />
        );
      }

      const { message } = item;
      const inlineMemoryCaptures =
        memoryCapturesBySourceMessageId.get(message.id) ?? [];
      const favoriteIdentity = favoriteIdentityByMessageId.get(message.id) ?? null;
      const activeStreamingIdentity = activeStreamingIdentityRef.current;
      // prettier-ignore
      const streamingIdentity = activeStreamingIdentity?.messageId === message.id ? activeStreamingIdentity : null;
      // Patch #1: Decouple read-buffer freeze from `generating` / `message.status === 'generating'`
      // so a completed reply remains frozen at its exact visible watermark while detached.
      const streamingReadModeActive =
        hasPendingStreamingReadBuffer() &&
        (message.status === 'generating' ||
          frozenStreamingMessageByIdRef.current.has(message.id) ||
          frozenVisibleCharsByMessageIdRef.current.has(message.id));
      const frozenVisibleChars = streamingReadModeActive
        ? (frozenVisibleCharsByMessageIdRef.current.get(message.id) ?? null)
        : null;
      const frozenAgentRun =
        streamingReadModeActive && frozenAgentRunByMessageIdRef.current.has(message.id)
          ? frozenAgentRunByMessageIdRef.current.get(message.id)
          : undefined;
      const isOptimisticPlaceholder = optimisticPlaceholderIdsRef.current.has(message.id);
      const displayMessage = streamingReadModeActive
        ? (frozenStreamingMessageByIdRef.current.get(message.id) ?? message)
        : message;
      // Keep live streaming subtrees mounted during detached read mode so returning to latest never replays from char 0.
      const streamingMountActive = Boolean(streamingIdentity) && generating && message.id === activeAssistantId;
      const activeTailState = streamingTailStateRef.current;
      const singleBubbleTailMessage =
        singleBubbleTailReplayEnabled &&
        activeTailState.messageId === message.id &&
        activeTailState.status !== "idle";
      const thinkingExpected = Boolean(
        thinkingExpectedByMessageIdRef.current.get(message.id),
      );
      const activeTailLanes = ACTIVE_DETACHED_TAIL_LANES;
      const activeTailPromotedBlockCount = singleBubbleTailMessage
        ? activeTailState.blocks.filter(
            (block) =>
              activeTailLanes.includes(block.lane) &&
              activeTailState.promotedBlockIds.has(block.blockId),
          ).length
        : 0;
      const baseTailEdge: AiTailSegmentEdge =
        singleBubbleTailMessage && activeTailPromotedBlockCount > 0
          ? "first"
          : "single";
      const baseTailHasPendingTail = singleBubbleTailMessage
        ? calculateRemainingStreamingTailHeight(activeTailState, activeTailLanes) > 0
        : false;
      const baseTailTerminalState =
        message.status === "completed" ||
        message.status === "failed" ||
        message.status === "stopped"
          ? message.status
          : "streaming";
      const baseTailFooterVisible = singleBubbleTailMessage
        ? footerVisible(
            {
              hasPendingTail: baseTailHasPendingTail,
              terminalState:
                activeTailState.status === "completed"
                  ? "completed"
                  : baseTailTerminalState,
            },
            baseTailEdge,
          )
        : true;
      const baseTailHideCitations =
        singleBubbleTailMessage && baseTailEdge !== "single";
      return (
        <>
          <View
            style={[
              styles.messageItemRowSpacing,
              searchHighlightMessageId === message.id && styles.searchHighlightWrap,
              item.isRoleTransition && styles.roleTransitionSpacing,
              isMultiSelectMode && styles.multiSelectRow,
              isMultiSelectMode &&
                selectedMessageIds.has(message.id) &&
                styles.multiSelectRowSelected,
            ]}
          >
            {isMultiSelectMode ? (
              <Pressable
                accessibilityHint="长按可连选区间"
                accessibilityLabel={selectedMessageIds.has(message.id) ? "取消选择" : "选择此条消息"}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: selectedMessageIds.has(message.id) }}
                delayLongPress={260}
                hitSlop={spacing[2]}
                onLongPress={() => selectMultiSelectRangeTo(message.id)}
                onPress={() => toggleMultiSelectMessage(message.id)}
                style={styles.multiSelectCheckCircle}
              >
                <Ionicons
                  color={selectedMessageIds.has(message.id) ? aiLightColors.primaryActive : colors.border.default}
                  name={selectedMessageIds.has(message.id) ? "checkmark-circle" : "ellipse-outline"}
                  size={22}
                />
              </Pressable>
            ) : null}
            <Pressable
              delayLongPress={260}
              disabled={!isMultiSelectMode}
              onLongPress={isMultiSelectMode ? () => selectMultiSelectRangeTo(message.id) : undefined}
              onPress={() => toggleMultiSelectMessage(message.id)}
              style={isMultiSelectMode ? styles.multiSelectBubblePressable : undefined}
            >
              <View
                pointerEvents={isMultiSelectMode ? 'none' : 'auto'}
                style={isMultiSelectMode ? styles.multiSelectBubbleInner : undefined}
              >
              <AiMessageBubble
              isSystemAssistant={isSystemAssistant}
              systemTask={isSystemAssistant && (message.versionIndex === message.versionTotal || message.versionIndex === 0 || message.status === 'generating') ? systemAssistant.tasks[message.id] : null}
              assistantAvatar={{
                avatarEnabled: isSystemAssistant ? true : participantAppearance.assistantAvatarEnabled,
                avatarUri: isSystemAssistant ? null : participantAppearance.assistantAvatarUri,
              }}
              assistantDisplayName={participantAppearance.assistantName}
              editingMessageId={editingUserMessageId}
              initialEditDraft={editingUserMessageId === message.id ? editingUserMessageInitialDraft : null}
              favorited={
                favoriteIdentity
                  ? Boolean(favoriteStateByKey[favoriteIdentity.key])
                  : false
              }
              favoriteDisabledByGeneration={
                generating && message.id === activeAssistantId
              }
              favoritePending={
                favoriteIdentity
                  ? Boolean(favoritePendingByKey[favoriteIdentity.key])
                  : false
              }
              generating={generating}
              assistantBubbleEdge={singleBubbleTailMessage ? baseTailEdge : undefined}
              hideCitations={baseTailHideCitations}
              hideFooterActions={
                singleBubbleTailMessage ? !baseTailFooterVisible : false
              }
              isLatestMessage={message.id === latestVisibleMessageId}
              isSandboxModalOpen={Boolean(sandboxViewerState?.visible)}
              isDeepHistory={index >= 8}
              message={displayMessage}
              pinnedDocumentIds={pinnedDocumentIds}
              pinningDocumentId={pinningDocumentId}
              inKbDocumentIds={inKbDocumentIds}
              injectedDocumentIds={injectedDocumentIds}
              documentCharCounts={documentCharCounts}
              onToggleKnowledgeBase={handleToggleKnowledgeBase}
              onToggleContextInject={handleToggleContextInject}
              onPinDocument={handlePinDocument}
              onUnpinDocument={handleUnpinDocument}
              onOpenDocumentActionSheet={handleOpenDocumentActionSheet}
              onOpenDocument={handleOpenBubbleDocument}
              onAttachmentPress={handleBubbleAttachmentPress}
              pendingActionMessageId={pendingMessageActionId}
              replyActionMode={replyActionModeByMessageId.get(message.id)}
              showAvatar={item.showAvatar}
              showActionButtons={message.role === "assistant" && message.id === latestVisibleMessageId}
              showUserAvatar={item.showUserAvatar}
              space={space}
              onOpenSandbox={handleOpenSandbox}
              onRequestTweak={handleRequestTweak}
              onToggleFavorite={handleBubbleToggleFavorite}
              streaming={streamingMountActive}
              streamingReadFrozen={streamingReadModeActive}
              frozenVisibleChars={frozenVisibleChars}
              agentRun={frozenAgentRun}
              isOptimisticPlaceholder={isOptimisticPlaceholder}
              onHorizontalGestureActiveChange={handleHorizontalGestureActiveChange}
              streamingIdentity={streamingIdentity}
              thinkingExpected={thinkingExpected}
              // prettier-ignore
              thinkingDefaultExpanded={thinkingExpandedByMessageIdRef.current.get(message.id) ?? false}
              onAnchorShift={preserveThinkingHeaderAnchor}
              onCopy={handleBubbleCopy}
              onCancelEdit={cancelInlineEdit}
              onContinue={handleContinueAssistantMessage}
              onContinueReply={handleContinueAssistantReply}
              onReplyToAssistant={handleReplyToAssistant}
              onEditUser={handleEditUserMessage}
              onOpenCitation={openCitation}
              onResolveAgentApproval={handleResolveAgentApproval}
              onRequestOpenApproval={handleRequestOpenApproval}
              onSubmitAgentQuestion={handleSubmitAgentQuestion}
              onSkipAgentQuestion={handleSkipAgentQuestion}
              onUndoAgentStep={handleUndoAgentStep}
              onOpenAgentCitation={handleOpenAgentCitation}
              onOpenAgentSources={handleOpenAgentSources}
              onInspectAgentStep={handleInspectAgentStep}
              onPreviewAgentArtifact={handlePreviewAgentArtifact}
              onExportAgentArtifact={handleExportAgentArtifact}
              onRetryAgentRun={handleRetryAgentRun}
              onLongPress={handleMessageLongPress}
              isPlayingVoice={activeVoicePlaybackId === message.id}
              isLoadingVoice={synthesizingVoiceMessageId === message.id}
              onToggleVoiceSpeak={handleToggleVoiceSpeak}
              onReplyAssist={!isSystemAssistant ? () => { void handleOpenReplyAssist(); } : undefined}
              replyAssistDisabled={generating || !canOpenReplyAssist(visibleMessages)}
              onRegenerate={handleBubbleRegenerate}
              onRegenerateOptions={!isSystemAssistant ? handleOpenRegenerateOptions : undefined}
              onSelectVersion={handleSelectMessageVersion}
              onSubmitEdit={handleBubbleSubmitEdit}
              onThinkingExpandedChange={(messageId, expanded) => {
                clearLatestJumpTimeouts();
                clearComposerFocusVisibilityTimeouts();
                thinkingExpandedByMessageIdRef.current.set(messageId, expanded);
                const atLiveBottomStreaming =
                  nativeMessageScrollOffsetRef.current <= MESSAGE_SAFE_FLUSH_OFFSET &&
                  generating &&
                  messageId === activeAssistantId;
                // Only pause auto-follow when user expands while scrolled away from live bottom;
                // at live bottom the thinking timeline expands smoothly inline above the composer.
                thinkingHeaderReadingRef.current =
                  expanded && !atLiveBottomStreaming
                    ? messageId
                    : (thinkingHeaderReadingRef.current === messageId ? null : thinkingHeaderReadingRef.current);
                if (!expanded) {
                  resetThinkingAnchorSpacerIfNeeded(nativeMessageScrollOffsetRef.current);
                }
                const sameTailMessage =
                  streamingTailStateRef.current.messageId === messageId &&
                  streamingTailStateRef.current.status !== "idle";
                if (sameTailMessage) scheduleStreamingTailReconcile("thinking-expanded", {
                  allowFollowLatest: false,
                  forceRender: false,
                  retainWindow: sameTailMessage,
                });
              }}
              userProfile={{
                avatarEnabled: participantAppearance.userAvatarEnabled,
                avatarUri: participantAppearance.userAvatarUri,
                nickname: participantAppearance.userNickname,
              }}
            />
              </View>
            </Pressable>
          </View>
          {inlineMemoryCaptures.length > 0 ? (
            <View style={styles.inlineMemoryNotice}>
              <AiMemoryCaptureNotice
                count={inlineMemoryCaptures.length}
                items={inlineMemoryCaptures}
                summary={inlineMemoryCaptures[0]?.content}
                onManage={() => void onOpenMemoryBoardFromChat()}
                onMarkInaccurate={(memoryId) =>
                  void onMarkMemoryCaptureInaccurate(memoryId)
                }
                onSave={(memoryId, content) =>
                  void onSaveMemoryCapture(memoryId, content)
                }
                onUndo={() => void onUndoMemoryCapture(inlineMemoryCaptures)}
              />
            </View>
          ) : null}
        </>
      );
    },
    [
      activeAssistantId,
      systemAssistant.runtime,
      systemAssistant.ips,
      systemAssistant.tasks,
      onNavigateToGlobalRoute,
      onNavigateToCreateIp,
      onStartChatWithRole,
      handleSystemTaskCardInteractionChange,
      participantAppearance,
      cancelInlineEdit,
      editingUserMessageId,
      favoritePendingByKey,
      favoriteStateByKey,
      favoriteIdentityByMessageId,
      generating,
      handleEditUserMessage,
      handleMessageLongPress,
      handleContinueAssistantMessage,
      handleContinueAssistantReply,
      handleReplyToAssistant,
      handleOpenBubbleDocument,
      handleBubbleAttachmentPress,
      handleBubbleToggleFavorite,
      handleBubbleCopy,
      handleRequestOpenApproval,
      handleOpenAgentSources,
      handleInspectAgentStep,
      handleBubbleRegenerate,
      handleBubbleSubmitEdit,
      handleSelectMessageVersion,
      latestVisibleMessageId,
      memoryCapturesBySourceMessageId,
      openCitation,
      pendingMessageActionId,
      preserveThinkingHeaderAnchor,
      resetThinkingAnchorSpacerIfNeeded,
      replyActionModeByMessageId,
      searchHighlightMessageId,
      singleBubbleTailReplayEnabled,
      space,
      scheduleStreamingTailReconcile,
      diaryVersionsById,
      dreamVersionsByGroupId,
      handleArtifactLongPress,
      onOpenDiary,
      onOpenDream,
      reloadRoleDiaries,
      reloadRoleDreams,
      handleDreamJobCancel,
      handleDreamJobRetry,
      activeVoicePlaybackId,
      synthesizingVoiceMessageId,
      handleToggleVoiceSpeak,
      isMultiSelectMode,
      selectedMessageIds,
      selectMultiSelectRangeTo,
      toggleMultiSelectMessage,
      hasBufferedScrollUpdates,
      handleHorizontalGestureActiveChange,
    ],
  );

  const canRetryMessageLoadFooter = Boolean(
    messageLoadError && (olderMessageCursorRef.current || activeThreadId),
  );
  const handleRetryMessageLoadFooter = useCallback(() => {
    if (messagesRef.current.length > 0 && olderMessageCursorRef.current) {
      loadEarlierMessages();
      return;
    }
    if (activeThreadId) {
      void reloadMessages(activeThreadId, { forceToLatest: false });
    }
  }, [activeThreadId, loadEarlierMessages, reloadMessages]);
  const handleMessageListEndReached = useCallback(() => {
    if (
      !isMessageListReady ||
      isInitialMessageLoading ||
      !hasEarlierMessages ||
      isLoadingEarlierRef.current ||
      invertedMessageItems.length === 0
    ) {
      return;
    }
    loadEarlierMessages();
  }, [
    hasEarlierMessages,
    invertedMessageItems.length,
    isInitialMessageLoading,
    isMessageListReady,
    loadEarlierMessages,
  ]);
  const messageListFooterElement = useMemo(
    () => (
      <AiChatMessageListFooter
        errorBannerMessage={messageLoadError}
        hasEarlierMessages={hasEarlierMessages}
        isLoadingEarlier={isLoadingEarlier}
        onLoadEarlierMessages={loadEarlierMessages}
        onRetryFooter={canRetryMessageLoadFooter ? handleRetryMessageLoadFooter : undefined}
        thinkingAnchorSpacerHeight={thinkingAnchorSpacerHeight}
      />
    ),
    [
      canRetryMessageLoadFooter,
      handleRetryMessageLoadFooter,
      hasEarlierMessages,
      isLoadingEarlier,
      loadEarlierMessages,
      messageLoadError,
      thinkingAnchorSpacerHeight,
    ],
  );
  const latestSystemTaskCreatedAt =
    isSystemAssistant && visibleMessages.length > 0
      ? visibleMessages[visibleMessages.length - 1].createdAt
      : null;
  const isSystemTaskEnded = useMemo(() => {
    if (!isSystemAssistant || !latestSystemTaskCreatedAt) return false;
    const latestTime = new Date(latestSystemTaskCreatedAt).getTime();
    return (
      nowForSystemTask - latestTime > 10 * 60 * 1000 &&
      latestTime > systemTaskContinuedTime
    );
  }, [
    isSystemAssistant,
    latestSystemTaskCreatedAt,
    nowForSystemTask,
    systemTaskContinuedTime,
  ]);
  const handleContinueSystemTask = useCallback(() => {
    setSystemTaskContinuedTime(Date.now());
  }, []);
  const systemTaskHeaderElement = useMemo(
    () => (
      <AiChatSystemTaskHeader
        onContinue={handleContinueSystemTask}
        visible={isSystemTaskEnded}
      />
    ),
    [handleContinueSystemTask, isSystemTaskEnded],
  );

  const messageListExtraData = useMemo(
    () => ({
      activeVoicePlaybackId,
      synthesizingVoiceMessageId,
      latestVisibleMessageId,
      editingUserMessageId,
      favoriteStateByKey,
      isMultiSelectMode,
      selectedMessageIds,
      generating,
      hasBufferedScrollUpdates,
      systemAssistantTasksSignature,
      systemAssistantIpsSignature,
    }),
    [
      activeVoicePlaybackId,
      synthesizingVoiceMessageId,
      latestVisibleMessageId,
      editingUserMessageId,
      favoriteStateByKey,
      isMultiSelectMode,
      selectedMessageIds,
      generating,
      hasBufferedScrollUpdates,
      systemAssistantTasksSignature,
      systemAssistantIpsSignature,
    ],
  );

  const sessionFavoriteJumpItems = useMemo<SessionFavoriteJumpItem[]>(() => {
    const items: SessionFavoriteJumpItem[] = [];
    for (const msg of visibleMessages) {
      const favId = favoriteIdentityByMessageId.get(msg.id);
      if (!favId || !favoriteStateByKey[favId.key]) continue;
      const preview = buildQuoteReplyExcerpt(msg.content || '', 38) || '收藏消息';
      items.push({
        id: msg.id,
        preview,
        role: msg.role === 'user' ? 'user' : 'assistant',
        timeLabel: formatMinute(msg.completedAt ?? msg.createdAt).slice(5),
      });
    }
    return items.reverse();
  }, [favoriteIdentityByMessageId, favoriteStateByKey, visibleMessages]);

  const regenerateOptionItems = useMemo<AppActionSheetItem[]>(() => {
    if (!regenerateOptionsMessageId) return [];
    const targetId = regenerateOptionsMessageId;
    return [
      {
        key: 'regenerate-direct',
        label: '直接重新生成',
        onPress: () => {
          setRegenerateOptionsMessageId(null);
          void handleRegenerate(targetId);
        },
      },
      {
        key: 'regenerate-switch-model',
        label: '换模型',
        onPress: () => {
          setRegenerateOptionsMessageId(null);
          void handleOpenQuickModelSheet('regenerate', targetId);
        },
      },
      {
        key: 'regenerate-concise',
        label: '更简洁地重答',
        onPress: () => {
          setRegenerateOptionsMessageId(null);
          void handleRegenerateWithStyle(targetId, 'concise');
        },
      },
      {
        key: 'regenerate-detailed',
        label: '更详细地重答',
        onPress: () => {
          setRegenerateOptionsMessageId(null);
          void handleRegenerateWithStyle(targetId, 'detailed');
        },
      },
    ];
  }, [regenerateOptionsMessageId]);

  const mainBottomPadding =
    initialBottomInsetRef.current + layout.pageBottomOffset - spacing[2];

  const mainChatContentNode = (
    /* prettier-ignore */
    /* Uses react-native-keyboard-controller's KeyboardAvoidingView which tracks
         keyboard frames via WindowInsetsAnimationCompat on Android 14+ edge-to-edge,
         eliminating the stuck-height / residual-padding bugs of the RN built-in KAV. */
    <KeyboardAvoidingView
      behavior="padding"
      style={styles.keyboardAvoidingHost}
    >
      {/* prettier-ignore */}
      <View
        style={[
          styles.screenContent,
          {
            paddingTop:
              statusBarHeight + spacing[1.5],
          },
        ]}
        {...swipeDrawerPanResponder.panHandlers}
      >
          <View style={styles.header}>
            {/* Left: drawer OR cancel multi-select (matched minWidth with right side for true title centering) */}
            <View style={[styles.headerSide, styles.headerSideLeft]}>
              {isMultiSelectMode ? (
                <Pressable
                  accessibilityLabel="取消多选"
                  accessibilityRole="button"
                  onPress={() => {
                    resetMultiSelectState();
                  }}
                  style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
                >
                  <Text style={{ fontSize: 15, color: aiLightColors.ink, fontWeight: '500' }}>取消</Text>
                </Pressable>
              ) : (
                <Pressable
                  accessibilityLabel="打开综合记录"
                  accessibilityRole="button"
                  onPress={() => setRecordDrawerVisible(true)}
                  style={({ pressed }) => [
                    styles.iconBtn,
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons color={aiLightColors.ink} name="menu-outline" size={22} />
                </Pressable>
              )}
            </View>
            {/* Center: title (pressable to open quick model switcher) */}
            <Pressable
              accessibilityLabel={!isMultiSelectMode && !isSystemAssistant ? '快捷切换模型与思考设置' : undefined}
              accessibilityRole={!isMultiSelectMode && !isSystemAssistant ? 'button' : undefined}
              disabled={isMultiSelectMode || isSystemAssistant}
              onPress={() => void handleOpenQuickModelSheet('switch')}
              style={({ pressed }) => [
                styles.titleBlock,
                pressed && !isMultiSelectMode && !isSystemAssistant && styles.pressed,
              ]}
            >
              <View style={styles.titleLine}>
                <Text numberOfLines={1} style={styles.title}>
                  {isMultiSelectMode
                    ? (selectedMessageIds.size > 0 ? `已选择 ${selectedMessageIds.size} 项` : '选择消息')
                    : isSystemAssistant
                    ? 'Pixory 系统管家'
                    : displayTitle}
                </Text>
                {!isMultiSelectMode && isSystemAssistant ? (
                  <View style={styles.headerSystemBadge}>
                    <Text style={styles.headerSystemBadgeText}>系统</Text>
                  </View>
                ) : null}
                {!isMultiSelectMode && thinking ? <View style={styles.liveDot} /> : null}
              </View>
              {!isMultiSelectMode && !isSystemAssistant && modelLabel ? (
                <View style={styles.modelSubtitleRow}>
                  <Text numberOfLines={1} style={styles.modelSubtitle}>
                    {modelLabel}
                  </Text>
                  <Ionicons color={aiLightColors.muted} name="chevron-down" size={12} />
                </View>
              ) : null}
            </Pressable>
            {/* Right: agent plugins + session settings OR select all */}
            <View style={[styles.headerSide, styles.headerSideRight]}>
              {isMultiSelectMode ? (
                <Pressable
                  accessibilityLabel={selectedMessageIds.size === visibleMessages.length && visibleMessages.length > 0 ? "取消全选" : "全选"}
                  accessibilityRole="button"
                  onPress={() => {
                    if (selectedMessageIds.size === visibleMessages.length) {
                      lastSelectedMessageIdRef.current = null;
                      setSelectedMessageIds(new Set());
                    } else {
                      lastSelectedMessageIdRef.current =
                        visibleMessages[visibleMessages.length - 1]?.id ?? null;
                      setSelectedMessageIds(new Set(visibleMessages.map((m) => m.id)));
                    }
                  }}
                  style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
                >
                  <Text style={{ fontSize: 15, color: aiLightColors.primaryActive, fontWeight: '500' }}>
                    {selectedMessageIds.size === visibleMessages.length && visibleMessages.length > 0 ? '取消全选' : '全选'}
                  </Text>
                </Pressable>
              ) : !isSystemAssistant ? (
                <>
                  <Pressable
                    accessibilityLabel="智能体与插件"
                    accessibilityRole="button"
                    onPress={() => void handleOpenAgentDrawer()}
                    style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
                  >
                    <AgentIcon
                      color={agentEnabled ? aiLightColors.primaryActive : aiLightColors.ink}
                      name="plugin"
                      size={20}
                      strokeWidth={1.3}
                    />
                  </Pressable>
                  <Pressable
                    accessibilityLabel="会话设置"
                    accessibilityRole="button"
                    onPress={() => void handleOpenSessionConfig()}
                    style={({ pressed }) => [
                      styles.iconBtn,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Ionicons color={aiLightColors.ink} name="ellipsis-horizontal" size={22} />
                  </Pressable>
                </>
              ) : (
                <>
                  <Pressable
                    accessibilityLabel="智能体与插件"
                    accessibilityRole="button"
                    onPress={() => void handleOpenAgentDrawer()}
                    style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
                  >
                    <AgentIcon
                      color={agentEnabled ? aiLightColors.primaryActive : aiLightColors.ink}
                      name="plugin"
                      size={20}
                      strokeWidth={1.3}
                    />
                  </Pressable>
                  <Pressable
                    accessibilityLabel="清空聊天记录"
                    accessibilityRole="button"
                    onPress={() => void handleClearSystemChat()}
                    style={({ pressed }) => [
                      styles.iconBtn,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Ionicons color={aiLightColors.ink} name="trash-outline" size={22} />
                  </Pressable>
                </>
              )}
            </View>
          </View>
          {newChatFeedbackVisible ? (
            <View
              accessibilityLiveRegion="polite"
              style={styles.newChatFeedback}
            >
              <Ionicons
                color={aiLightColors.primaryActive}
                name="checkmark-circle-outline"
                size={14}
              />
              <Text style={styles.newChatFeedbackText}>已在新的空白聊天</Text>
            </View>
          ) : null}

          <View
            onLayout={(event) => {
              const nextViewportHeight = Math.round(
                event.nativeEvent.layout.height,
              );
              if (
                nextViewportHeight <= 0 ||
                nextViewportHeight === messageViewportHeightRef.current
              ) {
                return;
              }
              messageViewportHeightRef.current = nextViewportHeight;
              syncTailViewportPolicyForCurrentTailState();
              scheduleStreamingTailReconcile("viewport-height", {
                forceRender: true,
              });
            }}
            style={styles.messageArea}
          >
            <View style={[styles.messageListFade, !isMessageListReady && { opacity: 0 }]}>
              <FlatList
                ref={messageListRef}
                data={invertedMessageItems}
                extraData={messageListExtraData}
                inverted
                decelerationRate={dynamicDecelerationRate}
                initialNumToRender={10}
                keyboardDismissMode={inlineEditingActive ? 'none' : Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
                keyboardShouldPersistTaps="handled"
                keyExtractor={messageKeyExtractor}
                maxToRenderPerBatch={tailListMaxToRenderPerBatch}
                removeClippedSubviews={tailListRemoveClippedSubviews}
                updateCellsBatchingPeriod={tailListUpdateCellsBatchingPeriod}
                windowSize={tailListWindowSize}
                ListFooterComponent={messageListFooterElement}
                onScrollBeginDrag={handleMessageScrollBeginDrag}
                onScroll={handleMessageScroll}
                onMomentumScrollBegin={handleMessageMomentumScrollBegin}
                onMomentumScrollEnd={handleMessageMomentumScrollEnd}
                onContentSizeChange={handleMessageListContentSizeChange}
                onEndReached={handleMessageListEndReached}
                onEndReachedThreshold={0.25}
                onScrollEndDrag={handleMessageScrollEnd}
                onScrollToIndexFailed={handleMessageScrollToIndexFailed}
                onTouchCancel={resetMessageTouchGesture}
                onTouchEnd={resetMessageTouchGesture}
                onTouchMove={handleMessageTouchMove}
                onTouchStart={handleMessageTouchStart}
                renderItem={renderMessageItem}
                ListHeaderComponent={systemTaskHeaderElement}
                scrollEventThrottle={16}
                showsVerticalScrollIndicator={false}
                style={styles.messageScroller}
                contentContainerStyle={styles.messageScrollContent}
                viewabilityConfigCallbackPairs={viewabilityConfigCallbackPairsRef.current}
              />
            </View>
            {showDelayedSkeleton && !isMessageListReady ? (
              <View pointerEvents="none" style={styles.skeletonOverlay}>
                <AiChatMessageSkeleton />
              </View>
            ) : null}
            {invertedMessageItems.length === 0 && isMessageListReady && !messageLoadError ? (
              <View style={styles.starterOverlay}>
                <AiChatStarterHints
                  isSystemAssistant={isSystemAssistant}
                  onPickSuggestion={setComposerText}
                />
              </View>
            ) : null}
          </View>

          {/* 无 Key 提示：首条 AI 回复后、用户尚未配置任何 API Key 时显示 */}
          {showNoKeyBanner ? (
            <AiChatNoKeyBanner
              onOpenProviderSettings={() => {
                setShowNoKeyBanner(false);
                onOpenProviderSettings();
              }}
            />
          ) : null}

          {/* System Task Ended Banner */}


          {isMultiSelectMode ? (
            <View style={styles.multiSelectActionBar}>
              <Pressable
                accessibilityLabel="合并复制所选消息"
                accessibilityRole="button"
                accessibilityState={{ disabled: selectedMessageIds.size === 0 }}
                disabled={selectedMessageIds.size === 0}
                onPress={handleBatchCopySelectedMessages}
                style={({ pressed }) => [
                  styles.multiSelectActionBtn,
                  pressed && selectedMessageIds.size > 0 && styles.multiSelectActionBtnPressed,
                ]}
              >
                <Ionicons
                  color={selectedMessageIds.size === 0 ? aiLightColors.mutedSoft : aiLightColors.ink}
                  name="copy-outline"
                  size={19}
                />
                <Text
                  numberOfLines={1}
                  style={[
                    styles.multiSelectActionBtnText,
                    { color: selectedMessageIds.size === 0 ? aiLightColors.mutedSoft : aiLightColors.ink },
                  ]}
                >
                  复制
                </Text>
              </Pressable>

              <Pressable
                accessibilityLabel={
                  selectedAssistantMessageCount > 0
                    ? "收藏所选 AI 回复"
                    : "收藏所选 AI 回复（当前未选中 AI 回复）"
                }
                accessibilityRole="button"
                accessibilityState={{ disabled: selectedAssistantMessageCount === 0 }}
                disabled={selectedAssistantMessageCount === 0}
                onPress={handleBatchFavoriteSelectedMessages}
                style={({ pressed }) => [
                  styles.multiSelectActionBtn,
                  pressed && selectedAssistantMessageCount > 0 && styles.multiSelectActionBtnPressed,
                ]}
              >
                <Ionicons
                  color={selectedAssistantMessageCount === 0 ? aiLightColors.mutedSoft : aiLightColors.ink}
                  name="star-outline"
                  size={19}
                />
                <Text
                  numberOfLines={1}
                  style={[
                    styles.multiSelectActionBtnText,
                    { color: selectedAssistantMessageCount === 0 ? aiLightColors.mutedSoft : aiLightColors.ink },
                  ]}
                >
                  收藏
                </Text>
              </Pressable>

              <Pressable
                accessibilityLabel="生成所选对话分享长图"
                accessibilityRole="button"
                accessibilityState={{ disabled: selectedMessageIds.size === 0 }}
                disabled={selectedMessageIds.size === 0}
                onPress={handleBatchShareCardSelectedMessages}
                style={({ pressed }) => [
                  styles.multiSelectActionBtn,
                  pressed && selectedMessageIds.size > 0 && styles.multiSelectActionBtnPressed,
                ]}
              >
                <Ionicons
                  color={selectedMessageIds.size === 0 ? aiLightColors.mutedSoft : aiLightColors.ink}
                  name="share-outline"
                  size={19}
                />
                <Text
                  numberOfLines={1}
                  style={[
                    styles.multiSelectActionBtnText,
                    { color: selectedMessageIds.size === 0 ? aiLightColors.mutedSoft : aiLightColors.ink },
                  ]}
                >
                  分享长图
                </Text>
              </Pressable>

              <Pressable
                accessibilityLabel="导出所选消息为 Markdown"
                accessibilityRole="button"
                accessibilityState={{ disabled: selectedMessageIds.size === 0 }}
                disabled={selectedMessageIds.size === 0}
                onPress={handleBatchExportMarkdownSelectedMessages}
                style={({ pressed }) => [
                  styles.multiSelectActionBtn,
                  pressed && selectedMessageIds.size > 0 && styles.multiSelectActionBtnPressed,
                ]}
              >
                <Ionicons
                  color={selectedMessageIds.size === 0 ? aiLightColors.mutedSoft : aiLightColors.ink}
                  name="document-text-outline"
                  size={19}
                />
                <Text
                  numberOfLines={1}
                  style={[
                    styles.multiSelectActionBtnText,
                    { color: selectedMessageIds.size === 0 ? aiLightColors.mutedSoft : aiLightColors.ink },
                  ]}
                >
                  导出 MD
                </Text>
              </Pressable>

              <View style={styles.multiSelectActionDivider} />

              <Pressable
                accessibilityLabel={
                  selectedMessageIds.size > 0
                    ? `删除所选的 ${selectedMessageIds.size} 条消息`
                    : "删除所选消息"
                }
                accessibilityRole="button"
                accessibilityState={{ disabled: selectedMessageIds.size === 0 }}
                disabled={selectedMessageIds.size === 0}
                onPress={() => void handleBatchDeleteSelectedMessages()}
                style={({ pressed }) => [
                  styles.multiSelectActionBtn,
                  pressed && selectedMessageIds.size > 0 && styles.multiSelectActionBtnPressed,
                ]}
              >
                <Ionicons
                  color={selectedMessageIds.size === 0 ? aiLightColors.mutedSoft : colors.semantic.danger}
                  name="trash-outline"
                  size={19}
                />
                <Text
                  numberOfLines={1}
                  style={[
                    styles.multiSelectActionBtnText,
                    { color: selectedMessageIds.size === 0 ? aiLightColors.mutedSoft : colors.semantic.danger },
                  ]}
                >
                  删除
                </Text>
              </Pressable>
            </View>
          ) : inlineEditingActive ? null : (
            <Animated.View onLayout={(event) => setComposerPanelHeight(event.nativeEvent.layout.height)} style={[styles.composerPanel, composerEntranceStyle]}>
              {dreamNotice && dreamNotice.type === 'manual_confirmation' ? (
                <View style={styles.diaryHint}>
                  <Ionicons color={aiLightColors.primaryActive} name="moon" size={metrics.iconSizeSm} />
                  <Text style={styles.diaryHintText}>是否触发梦境？</Text>
                  <Pressable
                    accessibilityLabel="确认制作梦境"
                    accessibilityRole="button"
                    hitSlop={8}
                    onPress={() => {
                      setDreamNotice(null);
                      void confirmManualDream(space, dreamNotice.seedId, true);
                    }}
                    style={styles.diaryHintTouch}
                  >
                    <Text style={styles.diaryHintAction}>是</Text>
                  </Pressable>
                  <Pressable
                    accessibilityLabel="取消制作梦境"
                    accessibilityRole="button"
                    hitSlop={8}
                    onPress={() => {
                      setDreamNotice(null);
                      void confirmManualDream(space, dreamNotice.seedId, false);
                    }}
                    style={styles.diaryHintTouch}
                  >
                    <Text style={styles.diaryHintDismiss}>否</Text>
                  </Pressable>
                </View>
              ) : null}
              {diaryGenerationStatus ? (
                <View style={styles.diaryHint}>
                  {diaryGenerationStatus === 'generating' ? (
                    <ActivityIndicator color={aiLightColors.primaryActive} size="small" style={styles.diaryHintSpinner} />
                  ) : null}
                  <Text style={styles.diaryHintText}>
                    {diaryGenerationStatus === 'generating'
                      ? '正在为您创作日记...'
                      : `日记生成失败：${diaryGenerationStatus.message}`}
                  </Text>
                  {diaryGenerationStatus !== 'generating' ? (
                    <Pressable onPress={() => void generateDiaryManually().catch(() => undefined)}>
                      <Text style={styles.diaryHintAction}>重试</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : diaryCommandHint && !thinking ? (
                <View style={styles.diaryHint}>
                  <Text style={styles.diaryHintText}>是否要为您创作日记</Text>
                  <Pressable onPress={() => void generateDiaryFromCommand().catch(() => undefined)}>
                    <Text style={styles.diaryHintAction}>是</Text>
                  </Pressable>
                  <Pressable onPress={() => setDiaryCommandHint(false)}>
                    <Text style={styles.diaryHintDismiss}>否</Text>
                  </Pressable>
                </View>
              ) : diaryManualHint && !thinking ? (
                <View style={styles.diaryHint}>
                  <Text style={styles.diaryHintText}>今天快结束了，</Text>
                  <Pressable onPress={() => void generateDiaryManually().catch(() => undefined)}><Text style={styles.diaryHintAction}>点击生成今天的日记</Text></Pressable>
                </View>
              ) : null}
              {activeContinuityMilestone ? (
                <View style={styles.continuityInlineNotice}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() =>
                      showContinuityMilestoneDetails(activeContinuityMilestone)
                    }
                    style={({ pressed }) => [
                      styles.continuityInlineNoticeMain,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Ionicons
                      color={
                        activeContinuityMilestone.rollbackState === "available"
                          ? aiLightColors.primaryActive
                          : aiLightColors.muted
                      }
                      name={
                        activeContinuityMilestone.rollbackState === "available"
                          ? "git-branch-outline"
                          : "lock-closed-outline"
                      }
                      size={14}
                    />
                    <Text
                      numberOfLines={1}
                      style={styles.continuityInlineNoticeText}
                    >
                      {`${continuitySourceLabel(activeContinuityMilestone.sourceKind)} · ${activeContinuityMilestone.label}`}
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() =>
                      showContinuityMilestoneDetails(activeContinuityMilestone)
                    }
                    style={({ pressed }) => [
                      styles.continuityInlineNoticeDetail,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={styles.continuityInlineNoticeDetailText}>
                      查看详情
                    </Text>
                  </Pressable>
                </View>
              ) : null}
              {fallbackMemoryCaptures.length > 0 ? (
                <AiMemoryCaptureNotice
                  count={fallbackMemoryCaptures.length}
                  items={fallbackMemoryCaptures}
                  summary={fallbackMemoryCaptures[0]?.content}
                  onManage={() => void onOpenMemoryBoardFromChat()}
                  onMarkInaccurate={(memoryId) =>
                    void onMarkMemoryCaptureInaccurate(memoryId)
                  }
                  onSave={(memoryId, content) =>
                    void onSaveMemoryCapture(memoryId, content)
                  }
                  onUndo={() =>
                    void onUndoMemoryCapture(fallbackMemoryCaptures)
                  }
                />
              ) : null}
              {quotedReply ? (
                <View style={styles.tweakReferenceBar}>
                  <View style={styles.tweakReferenceLeft}>
                    <Ionicons color={aiLightColors.primaryActive} name="return-down-forward-outline" size={14} />
                    <Text numberOfLines={2} style={styles.tweakReferenceText}>
                      {`引用 ${quotedReply.speakerLabel}：${quotedReply.excerpt}`}
                    </Text>
                  </View>
                  <Pressable
                    accessibilityLabel="取消引用"
                    accessibilityRole="button"
                    hitSlop={8}
                    onPress={() => setQuotedReply(null)}
                    style={({ pressed }) => [styles.tweakCancelButton, pressed && styles.pressed]}
                  >
                    <Ionicons color="#6B7280" name="close-outline" size={15} />
                    <Text style={styles.tweakCancelText}>取消</Text>
                  </Pressable>
                </View>
              ) : null}
              {activeTweakArtifact ? (
                <View style={styles.tweakReferenceBar}>
                  <View style={styles.tweakReferenceLeft}>
                    <Ionicons color="#4B5563" name="code-slash-outline" size={13} />
                    <Text numberOfLines={1} style={styles.tweakReferenceText}>
                      正在调整：{activeTweakArtifact.title} {activeTweakArtifact.version ? `v${activeTweakArtifact.version}` : 'v1'}
                    </Text>
                  </View>
                  <Pressable
                    accessibilityLabel="取消微调"
                    accessibilityRole="button"
                    hitSlop={8}
                    onPress={() => setActiveTweakArtifact(null)}
                    style={({ pressed }) => [styles.tweakCancelButton, pressed && styles.pressed]}
                  >
                    <Ionicons color="#6B7280" name="close-outline" size={15} />
                    <Text style={styles.tweakCancelText}>取消</Text>
                  </Pressable>
                </View>
              ) : null}
              {!editingUserMessageId ? (
                <AgentQueueDock
                  items={agentQueue.items}
                  onDeleteItem={handleQueueDeleteItem}
                  onEditItem={handleQueueEditItem}
                  onSteerOrSendItem={handleQueueSteerOrSendItem}
                  paused={agentQueue.paused}
                />
              ) : null}
              {errorMessage ? (
                <View
                  onLayout={(event) => {
                    setInlineErrorBannerHeight(
                      Math.round(event.nativeEvent.layout.height),
                    );
                  }}
                  style={styles.inlineErrorBannerWrap}
                >
                  <AiChatErrorBanner
                    message={errorMessage}
                    onDismiss={() => {
                      setErrorMessage(null);
                      setInlineErrorBannerHeight(0);
                    }}
                    onRetry={
                      latestAssistantMessage?.status === "failed"
                        ? () => {
                            setErrorMessage(null);
                            setInlineErrorBannerHeight(0);
                            void handleRegenerateRef.current(
                              latestAssistantMessage.id,
                            );
                          }
                        : composerText.trim().length > 0 || pendingAttachments.length > 0
                          ? () => {
                              setErrorMessage(null);
                              setInlineErrorBannerHeight(0);
                              void handleSend();
                            }
                          : undefined
                    }
                  />
                </View>
              ) : null}
              <AiChatComposer
                attachments={pendingAttachments}
                clearSignal={composerClearSignal}
                dismissPopoverSignal={composerDismissPopoverSignal}
                generating={generating}
                hideReplyAssist
                modelIconBrand={isSystemAssistant ? undefined : modelIconBrand}
                onToggleWebSearch={handleToggleWebSearch}
                showWebSearchToggle={agentEnabled}
                space={space}
                voiceAvailable={true}
                webSearchEnabled={webSearchEnabled}
                onAddDocumentAttachment={() => void pickChatDocuments()}
                onAddImageAttachment={() => void pickChatImages()}
                onTakePhotoAttachment={() => void takeChatPhoto()}
                onChangeText={setComposerText}
                onComposerHeightChange={handleComposerHeightChange}
                onComposerShellHeightChange={setComposerShellHeight}
                onFocus={handleComposerFocus}
                onTypingStart={handleComposerTypingStart}
                onInputGestureActiveChange={handleComposerGestureActiveChange}
                onModelIconPress={() => void handleOpenQuickModelSheet('switch')}
                onPreviewAttachment={handlePreviewPendingAttachment}
                onReplyAssist={() => {
                  void handleOpenReplyAssist();
                }}
                onRemoveAttachment={(id) =>
                  setPendingAttachments((current) =>
                    current.filter((attachment) => attachment.id !== id),
                  )
                }
                placeholder=""
                replyAssistDisabled={
                  generating || !canOpenReplyAssist(visibleMessages)
                }
                hasBoundIp={effectiveIpId != null}
                onSelectIpImages={() => {
                  Keyboard.dismiss();
                  setIsIpPickerOpen((current) => !current);
                }}
                onSend={() => {
                  void handleSend();
                }}
                onStop={() => {
                  void handleStop();
                }}
                onVoiceInput={() => {
                  void handleVoiceInput();
                }}
                onVoiceStart={() => {
                  void handleVoiceStart();
                }}
                onVoiceStop={() => {
                  void handleVoiceStop();
                }}
                onCancelVoiceInput={handleCancelVoiceInput}
                value={composerText}
                voiceError={stt.voiceError}
                voiceMode={voiceMode}
                voiceState={stt.voiceState}
              />
              <AiIpImagePickerPanel
                ipId={effectiveIpId ?? null}
                onClose={handleCloseIpPicker}
                onToggleImage={handleToggleIpImage}
                selectedUris={selectedIpImageUris}
                space={space}
                visible={isIpPickerOpen}
              />
              <View
                pointerEvents="none"
                style={styles.composerBottomMask}
              />
            </Animated.View>
          )}
          <AiScrollToLatestButton
            bottomOffset={
              Math.max(
                composerPanelHeight,
                composerShellHeight + (errorMessage ? inlineErrorBannerHeight : 0) + spacing[3],
              ) + spacing[1.5]
            }
            generating={generating}
            hasBufferedUpdates={hasBufferedScrollUpdates}
            visible={isMessageListReady && showScrollToLatest && !inlineEditingActive && !isMultiSelectMode}
            onPress={handleReturnToLatestPress}
          />
        </View>
      </KeyboardAvoidingView>
  );

  const rightConfigDrawerNode = (
    <AiSessionConfigScreen
      contextTitle={contextTitle}
      contextType={contextType}
      presentationMode={sidebarStyleMode}
      onBack={() => {
        setConfigDrawerVisible(false);
        if (activeThreadId) {
          const tid = activeThreadId;
          setTimeout(() => {
            void reloadParticipantAppearance(tid);
            void reloadThreadTitle(tid);
          }, 280);
        }
      }}
      onCurrentThreadDeleted={() => {
        if (activeThreadId) {
          onCurrentThreadDeleted(activeThreadId);
        }
        setConfigDrawerVisible(false);
      }}
      onOpenProviderSettings={() => {
        setConfigDrawerVisible(false);
        onOpenProviderSettings();
      }}
      onOpenRoleLibrary={() => {
        setConfigDrawerVisible(false);
        onOpenRoleLibrary();
      }}
      onOpenBranchTree={() => {
        if (activeThreadId) {
          setConfigDrawerVisible(false);
          onOpenBranchTree(activeThreadId);
        }
      }}
      onOpenChatSearch={() => {
        if (activeThreadId) {
          setConfigDrawerVisible(false);
          onOpenChatSearch(activeThreadId);
        }
      }}
      onOpenThreadMaterials={() => {
        if (activeThreadId) {
          setConfigDrawerVisible(false);
          onOpenThreadMaterials(activeThreadId);
        }
      }}
      onOpenMemoryBoard={() => {
        if (activeThreadId) {
          setConfigDrawerVisible(false);
          onOpenMemoryBoard(activeThreadId);
        }
      }}
      onOpenInnerLife={() => {
        if (activeThreadId) {
          setConfigDrawerVisible(false);
          onOpenInnerLife(activeThreadId);
        }
      }}
      onOpenCompanionRuntime={() => {
        if (activeThreadId) {
          setConfigDrawerVisible(false);
          onOpenCompanionRuntime(activeThreadId);
        }
      }}
      onSettingsChanged={() => {
        void prewarmDefaultAiConnection(
          space,
          null,
          activeThreadId ?? activeThreadIdRef.current,
        );
        if (activeThreadId) {
          void reloadParticipantAppearance(activeThreadId);
          void reloadThreadTitle(activeThreadId);
        }
      }}
      onStartChat={() => {
        setConfigDrawerVisible(false);
        if (activeThreadId) {
          void reloadParticipantAppearance(activeThreadId);
          void reloadThreadTitle(activeThreadId);
        }
      }}
      space={space}
      threadId={activeThreadId ?? undefined}
      visible={configDrawerVisible}
    />
  );

  const leftRecordDrawerNode = (
    <AiComprehensiveRecordDrawer
      activeThreadId={activeThreadId}
      presentationMode={sidebarStyleMode}
      recentThreads={recentThreads}
      visible={recordDrawerVisible}
      onClose={() => setRecordDrawerVisible(false)}
      onOpenProviderSettings={() => {
        setRecordDrawerVisible(false);
        onOpenProviderSettings();
      }}
      onNewChat={() => {
        if (!isPushScaleSidebar) {
          setRecordDrawerVisible(false);
        }
        handleNewChatPress();
      }}
      onOpenRoleLibrary={() => {
        setRecordDrawerVisible(false);
        onOpenRoleLibrary();
      }}
      onOpenHistory={() => {
        setRecordDrawerVisible(false);
        onOpenHistory();
      }}
      onOpenGlobalMaterials={() => {
        setRecordDrawerVisible(false);
        onOpenGlobalMaterials();
      }}
      onOpenThread={(thread) => {
        if (!isPushScaleSidebar) {
          setRecordDrawerVisible(false);
        }
        onOpenThread(thread);
      }}
      onTogglePinThread={(thread, isPinned) => togglePinRecentThread(thread, isPinned)}
      onRenameThread={(thread, title) => renameRecentThread(thread, title)}
      onDeleteThread={(thread) => deleteRecentThread(thread)}
      onSettingsButtonLayout={(rect) => {
        setSettingsButtonRect(rect);
      }}
    />
  );

  return (
    <AppScreen
      backgroundColor={isPushScaleSidebar ? aiLightColors.underlayCanvas : aiLightColors.canvas}
      contentStyle={[
        styles.drawerHost,
        {
          paddingBottom: initialBottomInsetRef.current
            ? (isPushScaleSidebar ? 0 : mainBottomPadding)
            : 0,
        },
      ]}
    >
      {isPushScaleSidebar ? (
        <AiPushScaleDrawerStage
          canOpenRightDrawer={activeThreadId !== SYSTEM_ASSISTANT_THREAD_ID}
          disableSwipeOpen={() =>
            isComposerGestureActiveRef.current ||
            isTaskCardInteractionActiveRef.current ||
            nestedHorizontalGestureIdsRef.current.size > 0
          }
          leftDrawer={leftRecordDrawerNode}
          leftDrawerVisible={recordDrawerVisible}
          mainCardContentStyle={{ paddingBottom: mainBottomPadding }}
          onCloseLeftDrawer={() => setRecordDrawerVisible(false)}
          onCloseRightDrawer={() => setConfigDrawerVisible(false)}
          onOpenLeftDrawer={() => setRecordDrawerVisible(true)}
          onOpenRightDrawer={() => {
            if (activeThreadId !== SYSTEM_ASSISTANT_THREAD_ID) {
              if (activeThreadId) {
                prefetchBranchTree({ space, threadId: activeThreadId });
              }
              setConfigDrawerVisible(true);
            }
          }}
          rightDrawer={rightConfigDrawerNode}
          rightDrawerVisible={configDrawerVisible}
          spatialPreset={sidebarSpatialPreset}
        >
          {mainChatContentNode}
        </AiPushScaleDrawerStage>
      ) : (
        <>
          {mainChatContentNode}
          {rightConfigDrawerNode}
          {leftRecordDrawerNode}
        </>
      )}
      {/* 新手引导遮罩层：完全独立，不影响现有逻辑 */}
      <AiChatGuideOverlay
        settingsButtonRect={settingsButtonRect}
        step={guideStep}
        onNext={() => {
          if (guideStep === 2) {
            if (guideTransitionTimerRef.current) {
              return;
            }
            // 步骤 2 → 步骤 3：立即收起镂空高亮框并关左侧栏，随后展开右侧会话控制台
            setSettingsButtonRect(null);
            setRecordDrawerVisible(false);
            guideTransitionTimerRef.current = setTimeout(() => {
              guideTransitionTimerRef.current = null;
              setConfigDrawerVisible(true);
              setGuideStep(3);
            }, 260);
          } else {
            setGuideStep((s) => (s !== null && s < 3 ? ((s + 1) as AiChatGuideStep) : s));
          }
        }}
        onDone={() => {
          if (guideTransitionTimerRef.current) {
            clearTimeout(guideTransitionTimerRef.current);
            guideTransitionTimerRef.current = null;
          }
          setGuideStep(null);
          setConfigDrawerVisible(false);
          // 完成新手引导：标记为已读，单次呈现限制生效
          aiChatGuideSeenCache[space] = true;
          void runWithDatabaseSpace(space, (db) =>
            settingsRepository.setAiChatGuideSeen(db, true)
          );
        }}
      />
      {replyAssistVisible ? (
        <AiReplyAssistModal
          bottomInset={insets.bottom}
          errorMessage={replyAssistError}
          loading={replyAssistLoading}
          mode={replyAssistMode}
          onClose={closeReplyAssistModal}
          onNextPage={() =>
            setReplyAssistPageIndexByMode((current) => ({
              ...current,
              [replyAssistMode]: Math.min(
                current[replyAssistMode] + 1,
                Math.max(replyAssistPagesByMode[replyAssistMode].length - 1, 0),
              ),
            }))
          }
          onPreviousPage={() =>
            setReplyAssistPageIndexByMode((current) => ({
              ...current,
              [replyAssistMode]: Math.max(current[replyAssistMode] - 1, 0),
            }))
          }
          onRefresh={() => {
            void handleRefreshReplyAssistPage();
          }}
          onSelectSuggestion={(suggestion) => {
            setComposerText(suggestion);
            closeReplyAssistModal();
          }}
          onSetMode={(mode) => {
            void handleChangeReplyAssistMode(mode);
          }}
          pageIndex={replyAssistPageIndexByMode[replyAssistMode]}
          pages={replyAssistPagesByMode[replyAssistMode]}
          visible={replyAssistVisible}
        />
      ) : null}
      <AiMessageContextMenu
        actions={messageContextMenuActions}
        anchorX={messageContextMenuPresentation?.anchorX ?? 0}
        anchorY={messageContextMenuPresentation?.anchorY ?? 0}
        onClose={() => setMessageContextMenuState(null)}
        timeLabel={messageContextMenuPresentation?.timeLabel ?? ""}
        visible={Boolean(messageContextMenuPresentation)}
      />
      <AnchoredContextMenu
        actions={artifactContextMenuActions}
        anchorX={artifactContextMenuState?.anchorX ?? 0}
        anchorY={artifactContextMenuState?.anchorY ?? 0}
        dismissAccessibilityLabel="关闭卡片操作菜单"
        onClose={() => setArtifactContextMenuState(null)}
        timeLabel={artifactContextMenuState ? formatAiMessageMinute(artifactContextMenuState.createdAt) : ''}
        visible={Boolean(artifactContextMenuState)}
      />
      <AiMessageTextSelectionModal
        content={messageTextSelectionContent?.content ?? ""}
        onClose={(editedText) => {
          const selection = messageTextSelectionContent;
          setMessageTextSelectionContent(null);
          if (selection && editedText !== undefined && editedText !== selection.content) {
            if (selection.role === "user") {
              handleEditUserMessage(selection.messageId, editedText);
            } else {
              setComposerText(editedText);
            }
          }
        }}
        onOpenSandbox={(params) => {
          handleOpenSandbox({
            ...params,
            messageId: params.messageId || messageTextSelectionContent?.messageId,
          });
        }}
        visible={messageTextSelectionContent !== null}
      />
      {previewImageState ? (
        <ChatImageGalleryModal
          images={previewImageState.images}
          initialIndex={previewImageState.initialIndex}
          onClose={() => {
            previewIsPendingAttachmentsRef.current = false;
            setPreviewImageState(null);
          }}
          onCropImage={
            previewIsPendingAttachmentsRef.current
              ? (item) => {
                  previewIsPendingAttachmentsRef.current = false;
                  setPreviewImageState(null);
                  setCroppingAttachment({ id: item.id, uri: item.uri });
                }
              : undefined
          }
          space={space}
          visible
        />
      ) : null}
      {croppingAttachment ? (
        <AiImageCropModal
          onCancel={() => setCroppingAttachment(null)}
          onConfirm={(croppedUri) => {
            const targetId = croppingAttachment.id;
            setCroppingAttachment(null);
            setPendingAttachments((current) =>
              current.map((att) =>
                att.id === targetId ? { ...att, uri: croppedUri } : att,
              ),
            );
          }}
          sourceUri={croppingAttachment.uri}
        />
      ) : null}
      {sandboxViewerState?.visible ? (
        <AiSandboxViewerModal
          artifactId={sandboxViewerState.artifactId}
          code={sandboxViewerState.code || ''}
          cspPolicy={sandboxViewerState.cspPolicy}
          generating={generating}
          initialTab={sandboxViewerState.initialTab}
          language={sandboxViewerState.language}
          messageId={sandboxViewerState.messageId}
          onClose={() => setSandboxViewerState(null)}
          onRequestAiFix={handleRequestAiFix}
          onRegenerate={(msgId) => {
            void handleRegenerate(msgId);
          }}
          title={sandboxViewerState.title}
          visible
        />
      ) : null}
      {docViewerState?.visible ? (
        <ImDocumentMinimalViewer
          content={docViewerState.content}
          documentTitle={docViewerState.title}
          documentUri={docViewerState.uri}
          initialMode={docViewerState.mode}
          onClose={() => setDocViewerState(null)}
          onExport={() => {
            if (docViewerState) {
              void exportDocumentToShare({
                content: docViewerState.content,
                title: docViewerState.title,
                uri: docViewerState.uri,
              });
            }
          }}
          visible
        />
      ) : null}
      {quickModelSheetState.visible ? (
        <AiQuickModelSheet
          favoritedMessages={sessionFavoriteJumpItems}
          mode={quickModelSheetState.mode}
          onClose={() =>
            setQuickModelSheetState((prev) => ({
              ...prev,
              visible: false,
            }))
          }
          onJumpToMessage={handleScrollToVoiceMessage}
          onModelApplied={handleQuickModelApplied}
          onOpenProviderSettings={onOpenProviderSettings}
          onOpenSessionConfig={() => void handleOpenSessionConfig()}
          onToggleWebSearch={handleToggleWebSearch}
          showWebSearch={agentEnabled}
          space={space}
          threadId={activeThreadId}
          visible
          webSearchEnabled={webSearchEnabled}
        />
      ) : null}
      {shareCardMessages ? (
        <AiChatShareCardModal
          assistantName={participantAppearance.assistantName}
          messages={shareCardMessages}
          onClose={() => setShareCardMessages(null)}
          title={displayTitle}
          userName={participantAppearance.userNickname}
          visible
        />
      ) : null}
      <AppActionSheet
        items={regenerateOptionItems}
        onClose={() => setRegenerateOptionsMessageId(null)}
        title="重新生成选项"
        visible={Boolean(regenerateOptionsMessageId)}
      />
      <AgentPluginDrawer
        agentEnabled={agentEnabled}
        onClose={() => setAgentDrawerVisible(false)}
        onSavePluginSecret={handleSaveAgentPluginSecret}
        onSavePluginSettings={handleSaveAgentPluginSettings}
        onToggleAgentEnabled={handleToggleAgentEnabled}
        onTogglePlugin={handleToggleAgentPlugin}
        plugins={agentPlugins}
        space={space}
        visible={agentDrawerVisible}
      />
      <AgentSourcesSheet
        citations={sourcesSheetState.citations}
        initialCitationId={sourcesSheetState.initialCitationId}
        onClose={() => setSourcesSheetState((prev) => ({ ...prev, visible: false }))}
        onOpenCitation={(citation) => {
          setSourcesSheetState((prev) => ({ ...prev, visible: false }));
          handleOpenAgentCitation(citation);
        }}
        visible={sourcesSheetState.visible}
      />
      {(() => {
        const isSearchStep = Boolean(
          inspectedStep &&
            (inspectedStep.kind === "native_search" ||
              inspectedStep.toolName === "web_search" ||
              inspectedStep.toolName === "web_fetch" ||
              inspectedStep.toolName === "deepseek_web_search" ||
              inspectedStep.toolName === "deepseek_read_url"),
        );
        return (
          <>
            <AgentSearchResultsSheet
              fallbackCitations={inspectedStepCitations}
              onClose={() => {
                setInspectedStep(null);
                setInspectedStepContext(null);
                setInspectedStepCitations(undefined);
              }}
              onOpenCitation={(citation) => {
                setInspectedStep(null);
                setInspectedStepContext(null);
                setInspectedStepCitations(undefined);
                handleOpenAgentCitation(citation);
              }}
              step={isSearchStep ? inspectedStep : null}
              visible={isSearchStep}
            />
            <AgentStepDetailSheet
              messageId={inspectedStepContext?.messageId}
              onClose={() => {
                setInspectedStep(null);
                setInspectedStepContext(null);
              }}
              runId={inspectedStepContext?.runId}
              space={space}
              step={isSearchStep ? null : inspectedStep}
              versionIndex={inspectedStepContext?.versionIndex}
              visible={Boolean(inspectedStep) && !isSearchStep}
            />
          </>
        );
      })()}
      <AgentApprovalBottomSheet
        onClose={() => {
          if (activeApprovalRequest) {
            dismissedApprovalIdsRef.current.add(activeApprovalRequest.id);
          }
          setActiveApprovalRequest(null);
        }}
        onResolve={handleResolveAgentApproval}
        request={activeApprovalRequest}
        visible={Boolean(activeApprovalRequest)}
      />
      <UnifiedDialog
        confirmLabel="打开链接"
        message={
          pendingExternalCitation
            ? `即将跳转至外部网站：${pendingExternalCitation.host}\n\n${pendingExternalCitation.citation.title || pendingExternalCitation.citation.url}`
            : ''
        }
        onCancel={() => setPendingExternalCitation(null)}
        onConfirm={() => {
          const url = pendingExternalCitation?.citation.url;
          setPendingExternalCitation(null);
          if (url) {
            void Linking.openURL(url).catch(() => undefined);
          }
        }}
        title="确认访问外部来源"
        visible={Boolean(pendingExternalCitation)}
      />
      <UnifiedDialog
        confirmLabel="知道了"
        hideCancel
        message={agentNoticeDialog?.message}
        onCancel={() => setAgentNoticeDialog(null)}
        onConfirm={() => setAgentNoticeDialog(null)}
        title={agentNoticeDialog?.title || '提示'}
        visible={Boolean(agentNoticeDialog)}
      />
      <UnifiedBottomSheet
        onClose={() => setLocalCitationPreview(null)}
        title={localCitationPreview?.title || '参考来源详情'}
        visible={Boolean(localCitationPreview)}
      >
        {localCitationPreview ? (
          <View style={styles.citationPreviewBody}>
            <View style={styles.citationPreviewMetaRow}>
              <AgentIcon
                color={colors.text.secondary}
                name={resolveCitationIconName(localCitationPreview.sourceType)}
                size={15}
              />
              <Text style={styles.citationPreviewType}>
                {localCitationPreview.sourceType === 'knowledge'
                  ? '知识库切片'
                  : localCitationPreview.sourceType === 'memory'
                    ? '本地记忆'
                    : localCitationPreview.sourceType === 'document'
                      ? '会话文档'
                      : localCitationPreview.sourceType === 'mcp'
                        ? '外部工具结果'
                        : '引用摘要'}
              </Text>
            </View>
            <Text selectable style={styles.citationPreviewText}>
              {localCitationPreview.snippet || localCitationPreview.url || '暂无详细摘要内容'}
            </Text>
          </View>
        ) : null}
      </UnifiedBottomSheet>
      <ParallaxLightSweep
        active={showSweep && appIsActive}
        color1="#A7F3D0"
        color2="#BAE6FD"
        fadeDuration={500}
        opacity={0.65}
        variant="edges"
        visible={showSweep}
      />
      <AppActionSheet
        items={docActionItems}
        message={activeDocAction?.title}
        onClose={() => setActiveDocAction(null)}
        title="资料库文档设置"
        visible={Boolean(activeDocAction)}
      />
      {overflowModalVisible ? (
        <AiLoreOverflowSheet
          currentInjectedDocs={overflowCurrentInjectedDocs}
          incomingDoc={overflowIncomingDoc}
          onClose={() => setOverflowModalVisible(false)}
          onConfirmReplace={handleConfirmOverflowReplace}
          visible={overflowModalVisible}
        />
      ) : null}
      <VoiceMiniPlayer
        bottomOffset={Math.max(104, composerPanelHeight + 12, composerShellHeight + 16)}
        onScrollToMessage={handleScrollToVoiceMessage}
      />
      <AppDialog
        appearance="opaqueMonochrome"
        visible={voiceNoticeDialog.visible}
        title={voiceNoticeDialog.title}
        message={voiceNoticeDialog.message}
        primaryLabel="我知道了"
        onPrimary={() => setVoiceNoticeDialog((prev) => ({ ...prev, visible: false }))}
        onClose={() => setVoiceNoticeDialog((prev) => ({ ...prev, visible: false }))}
        secondaryLabel={null}
      />
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  drawerHost: {
    flex: 1,
    gap: 0,
    paddingHorizontal: 0,
  },
  keyboardAvoidingHost: {
    flex: 1,
  },
  screenContent: {
    flex: 1,
    gap: 0,
    paddingHorizontal: layout.pagePaddingHorizontal,
  },
  composerPanel: {
    backgroundColor: 'transparent',
    borderTopLeftRadius: 0,
    borderTopRightRadius: 0,
    paddingBottom: spacing[3],
    paddingTop: 0,
    ...shadows.none,
  },
  tweakReferenceBar: {
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderColor: '#E5E7EB',
    borderRadius: 8,
    borderWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: spacing[1],
    marginHorizontal: spacing[1],
    paddingHorizontal: spacing[3],
    paddingVertical: 6,
  },
  tweakReferenceLeft: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    marginRight: spacing[2],
  },
  tweakReferenceText: {
    color: '#374151',
    fontSize: 12,
    fontWeight: '500',
  },
  tweakCancelButton: {
    alignItems: 'center',
    backgroundColor: '#F3F4F6',
    borderRadius: 4,
    flexDirection: 'row',
    gap: 2,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  tweakCancelText: {
    color: '#6B7280',
    fontSize: 11,
  },
  composerBottomMask: {
    backgroundColor: aiLightColors.canvas,
    bottom: -160,
    height: 160,
    left: -layout.pagePaddingHorizontal,
    position: 'absolute',
    right: -layout.pagePaddingHorizontal,
  },
  diaryHint: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'center',
    marginBottom: spacing[1],
  },
  diaryHintText: { ...typography.textStyles.caption, color: aiLightColors.muted },
  diaryHintSpinner: { marginRight: spacing[2] },
  diaryHintTouch: { alignItems: 'center', justifyContent: 'center', minHeight: metrics.minTouchSize },
  diaryHintAction: { ...typography.textStyles.caption, color: aiLightColors.primaryActive, marginLeft: spacing[2] },
  diaryHintDismiss: { ...typography.textStyles.caption, color: aiLightColors.muted, marginLeft: spacing[3] },
  systemTaskEndedRow: { alignItems: "center", flexDirection: "row", justifyContent: "center", padding: spacing[3] },
  systemTaskEndedMutedText: { ...typography.textStyles.caption, color: aiLightColors.muted },
  systemTaskEndedAction: { marginLeft: spacing[2] },
  systemTaskEndedActionText: { ...typography.textStyles.caption, color: aiLightColors.primaryActive },
  header: {
    alignItems: "center",
    borderBottomColor: aiLightColors.hairline,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    marginBottom: spacing[2],
    minHeight: spacing[10],
  },
  headerSide: {
    alignItems: "center",
    flexDirection: "row",
  },
  headerSideLeft: {
    justifyContent: "flex-start",
    minWidth: spacing[10] * 2,
  },
  headerSideRight: {
    justifyContent: "flex-end",
    minWidth: spacing[10] * 2,
  },
  pressed: {
    opacity: 0.72,
  },
  iconBtn: {
    alignItems: "center",
    height: spacing[10],
    justifyContent: "center",
    width: spacing[10],
  },
  modelSubtitleRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 2,
    justifyContent: "center",
    maxWidth: "92%",
  },
  iconBtnDisabled: {
    opacity: 0.3,
  },
  newChatIconWrap: {
    alignItems: "center",
    height: spacing[7],
    justifyContent: "center",
    width: spacing[7],
  },
  newChatIconBadge: {
    alignItems: "center",
    backgroundColor: aiLightColors.primaryActive,
    borderColor: aiLightColors.canvas,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    height: spacing[3],
    justifyContent: "center",
    minWidth: spacing[3],
    position: "absolute",
    right: NEW_CHAT_BADGE_OFFSET,
    top: NEW_CHAT_BADGE_OFFSET,
  },
  titleBlock: {
    alignItems: "center",
    flex: 1,
    gap: rhythm.microGap,
    justifyContent: "center",
  },
  titleLine: {
    alignItems: "center",
    flexDirection: "row",
    gap: rhythm.microGap,
    justifyContent: "center",
    maxWidth: "100%",
  },
  title: {
    color: aiLightColors.ink,
    fontSize: typography.textStyles.body.fontSize,
    fontWeight: typography.textStyles.body.fontWeight,
    lineHeight: typography.textStyles.body.lineHeight,
    maxWidth: "90%",
  },
  headerSystemBadge: {
    marginLeft: 6,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    backgroundColor: 'rgba(0, 0, 0, 0.08)',
  },
  headerSystemBadgeText: {
    fontSize: 10,
    fontWeight: '600',
    color: '#4A5568',
  },
  modelSubtitle: {
    ...typography.textStyles.caption,
    color: aiLightColors.muted,
    maxWidth: "92%",
    textAlign: "center",
  },
  newChatFeedback: {
    alignItems: "center",
    alignSelf: "center",
    backgroundColor: aiLightColors.surface,
    borderColor: aiLightColors.hairline,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: spacing[1],
    minHeight: spacing[7],
    paddingHorizontal: spacing[3],
  },
  newChatFeedbackText: {
    ...typography.textStyles.caption,
    color: aiLightColors.ink,
    fontWeight: "600",
  },
  continuityInlineNotice: {
    alignItems: "center",
    flexDirection: "row",
    gap: spacing[2],
    minHeight: spacing[6],
    paddingVertical: spacing[1],
  },
  continuityInlineNoticeMain: {
    alignItems: "center",
    flex: 1,
    flexDirection: "row",
    gap: spacing[2],
  },
  continuityInlineNoticeText: {
    ...typography.textStyles.caption,
    color: aiLightColors.ink,
    flex: 1,
    fontWeight: "600",
  },
  continuityInlineNoticeDetail: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: spacing[7],
  },
  continuityInlineNoticeDetailText: {
    ...typography.textStyles.caption,
    color: aiLightColors.primaryActive,
    fontWeight: "600",
  },
  liveDot: {
    backgroundColor: aiLightColors.primary,
    borderRadius: radius.pill,
    height: spacing[1.5],
    width: spacing[1.5],
  },
  error: {
    ...typography.textStyles.caption,
    color: aiLightColors.primaryActive,
    textAlign: "center",
  },
  messageScroller: {
    flex: 1,
  },
  messageArea: {
    flex: 1,
  },
  messageScrollContent: {
    flexGrow: 1,
    paddingBottom: spacing[3],
    paddingTop: spacing[2],
  },
  messageItemRowSpacing: {
    // Half of prior 14px list gap on each row; avoids Fabric inverted FlatList gap blank screens.
    marginVertical: 7,
  },
  roleTransitionSpacing: {
    marginTop: 4,
  },
  starterOverlay: {
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  messageListFade: {
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  skeletonOverlay: {
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  starterWrap: {
    alignItems: "center",
    flex: 1,
    gap: rhythm.inlineGap,
    justifyContent: "flex-end",
    paddingBottom: spacing[8],
    paddingHorizontal: spacing[2],
  },
  systemStarterCard: {
    backgroundColor: aiLightColors.surface,
    borderRadius: radius.xl,
    padding: spacing[5],
    width: '100%',
    maxWidth: 360,
    alignItems: 'center',
    gap: rhythm.microGap,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: aiLightColors.hairline,
    ...shadows.sm,
  },
  starterAvatarImage: {
    width: 56,
    height: 56,
    borderRadius: radius.lg,
  },
  starterCardHeader: {
    alignItems: 'center',
    gap: spacing[1],
  },
  starterCardTitle: {
    ...typography.textStyles.sectionTitle,
    color: aiLightColors.ink,
  },
  starterSystemBadge: {
    paddingHorizontal: spacing[1],
    paddingVertical: 2,
    borderRadius: radius.xs,
    backgroundColor: 'rgba(0, 0, 0, 0.08)',
  },
  starterSystemBadgeText: {
    fontSize: 10,
    fontWeight: '600',
    color: aiLightColors.muted,
  },
  starterCardSubtitle: {
    ...typography.textStyles.caption,
    color: aiLightColors.muted,
    textAlign: 'center',
  },
  starterFeatureList: {
    width: '100%',
    backgroundColor: aiLightColors.canvas,
    borderRadius: radius.md,
    padding: spacing[3],
    gap: spacing[2],
  },
  starterFeatureRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  starterFeatureText: {
    flex: 1,
    ...typography.textStyles.micro,
    color: aiLightColors.ink,
    lineHeight: 16,
  },
  starterGreeting: {
    color: aiLightColors.ink,
    fontFamily: aiLightDisplayFont,
    fontSize: 28,
    fontWeight: '400',
    letterSpacing: 0,
    lineHeight: 36,
    opacity: 0.78,
    textAlign: "center",
  },
  starterSuggestions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: rhythm.microGap,
    justifyContent: "center",
  },
  starterChip: {
    borderColor: aiLightColors.hairline,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1],
  },
  starterChipText: {
    ...typography.textStyles.caption,
    color: aiLightColors.muted,
  },
  loadEarlierButton: {
    alignItems: "center",
    alignSelf: "center",
    backgroundColor: aiLightColors.canvas,
    borderColor: aiLightColors.hairline,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: spacing[1],
    minHeight: 30,
    paddingHorizontal: spacing[3],
  },
  loadEarlierText: {
    ...typography.textStyles.caption,
    color: aiLightColors.muted,
    fontWeight: "600",
  },
  dateSeparator: {
    ...typography.textStyles.micro,
    alignSelf: "center",
    color: aiLightColors.muted,
    // Matches messageItemRowSpacing vertical rhythm without FlatList gap
    marginVertical: 7,
    paddingVertical: spacing[1],
  },
  inlineMemoryNotice: {
    alignSelf: "flex-end",
    maxWidth: "88%",
  },
  inlineErrorBannerWrap: {
    marginBottom: rhythm.inlineGap,
    paddingHorizontal: layout.pagePaddingHorizontal,
  },
  tailBlockContainer: {
    paddingHorizontal: spacing[4],
  },
  searchHighlightWrap: {
    backgroundColor: aiLightColors.primarySoft,
    borderColor: aiLightColors.primary,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: spacing[1],
  },
  multiSelectRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    borderRadius: radius.md,
    minWidth: 0,
    paddingVertical: spacing[1],
    width: '100%',
  },
  multiSelectRowSelected: {
    backgroundColor: 'rgba(91, 156, 246, 0.06)',
  },
  multiSelectCheckCircle: {
    alignItems: 'center',
    flexShrink: 0,
    justifyContent: 'center',
    paddingLeft: 2,
    paddingRight: spacing[2],
    paddingTop: spacing[3],
  },
  multiSelectBubblePressable: {
    flex: 1,
    minWidth: 0,
  },
  multiSelectBubbleInner: {
    minWidth: 0,
    width: '100%',
  },
  multiSelectActionBar: {
    alignItems: 'center',
    backgroundColor: aiLightColors.surface,
    borderTopColor: aiLightColors.hairline,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    paddingBottom: Platform.OS === 'android' ? spacing[2] : spacing[3],
    paddingHorizontal: spacing[2],
    paddingTop: spacing[1.5],
  },
  multiSelectActionDivider: {
    backgroundColor: aiLightColors.hairline,
    height: spacing[6],
    marginHorizontal: spacing[1],
    width: StyleSheet.hairlineWidth,
  },
  multiSelectActionBtn: {
    alignItems: 'center',
    borderRadius: radius.md,
    flex: 1,
    flexDirection: 'column',
    gap: 3,
    justifyContent: 'center',
    minHeight: metrics.minTouchSize + spacing[1],
    minWidth: 0,
    paddingHorizontal: spacing[1],
    paddingVertical: spacing[1],
  },
  multiSelectActionBtnPressed: {
    backgroundColor: aiLightColors.userBubble,
  },
  multiSelectActionBtnText: {
    ...typography.createControlLabelStyle(typography.size.micro),
    textAlign: 'center',
  },
  citationPreviewBody: {
    gap: spacing[3],
  },
  citationPreviewMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  citationPreviewType: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  citationPreviewText: {
    ...typography.textStyles.body,
    color: colors.text.body,
    lineHeight: 22,
  },
});
































