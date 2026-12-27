import { StatusBar } from 'expo-status-bar';
import * as Font from 'expo-font';
import * as Haptics from 'expo-haptics';
import * as SplashScreen from 'expo-splash-screen';
import * as Updates from 'expo-updates';
import { useFonts, PlayfairDisplay_400Regular, PlayfairDisplay_400Regular_Italic } from '@expo-google-fonts/playfair-display';
import { JetBrainsMono_400Regular, JetBrainsMono_700Bold } from '@expo-google-fonts/jetbrains-mono';
import { MaShanZheng_400Regular } from '@expo-google-fonts/ma-shan-zheng';
import { startTransition, useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type ComponentType } from 'react';
import { Alert, AppState, BackHandler, InteractionManager, Linking, Platform, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import Animated, { Easing, cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withSequence, withSpring, withTiming, type SharedValue } from 'react-native-reanimated';
import type { SQLiteDatabase } from 'expo-sqlite';

function createLazyScreen<TComponent extends ComponentType<any>>(
  loader: () => TComponent
): TComponent {
  let CachedComponent: TComponent | null = null;
  const LazyScreen = (props: ComponentProps<TComponent>) => {
    if (!CachedComponent) {
      CachedComponent = loader();
    }
    const Resolved = CachedComponent as ComponentType<any>;
    return <Resolved {...props} />;
  };
  return LazyScreen as unknown as TComponent;
}

function useFocusedRefreshToken(rawToken: number, focused: boolean): number {
  const [syncedToken, setSyncedToken] = useState(rawToken);
  useEffect(() => {
    if (focused && syncedToken !== rawToken) {
      setSyncedToken(rawToken);
    }
  }, [focused, rawToken, syncedToken]);
  return focused ? rawToken : syncedToken;
}

import { AppDialog } from './src/components/AppDialog';
import { LazyMountedOverlay } from './src/components/LazyMountedOverlay';
import { AppScreen, FloatingFooterContext } from './src/components/AppScreen';
import { AppToastProvider, useToast } from './src/components/AppToast';
import { RootOverlayHost, RootOverlayProvider, RouteFocusProvider } from './src/components/RootOverlayPortal';
const ArchiveReaderScreen = createLazyScreen<typeof import('./src/screens/ArchiveReaderScreen').ArchiveReaderScreen>(() => require('./src/screens/ArchiveReaderScreen').ArchiveReaderScreen);
const BackupExportManagerScreen = createLazyScreen<typeof import('./src/screens/BackupExportManagerScreen').BackupExportManagerScreen>(() => require('./src/screens/BackupExportManagerScreen').BackupExportManagerScreen);
const BackupScreen = createLazyScreen<typeof import('./src/screens/BackupScreen').BackupScreen>(() => require('./src/screens/BackupScreen').BackupScreen);
import { BottomTabBar, resolveFloatingBottomBarMetrics, type RootTabKey } from './src/components/BottomTabBar';
import {
  BottomTabBarQuickSwitcher,
  type BottomTabBarQuickSwitcherHandle,
  type BottomTabBarQuickSwitcherResult,
} from './src/components/tabBar/BottomTabBarQuickSwitcher';
import { resolveBottomBarStyleExtraHeight } from './src/components/tabBar/tabBarShared';
import { ROOT_PAGER_SPRING, StrictPager } from './src/components/StrictPager';
import { PersonalStealthCurtain } from './src/components/PersonalStealthCurtain';
import { PersonalUnlockModal } from './src/components/PersonalUnlockModal';
import { PrimaryButton } from './src/components/PrimaryButton';
import { clearPersonalImageCache } from './src/components/SecureImage';
import { subscribeTaxonomyChanged } from './src/taxonomy';
import { clearLastViewedAssetId } from './src/services/globalViewState';
import { useStableBottomInset } from './src/hooks/useStableTopInset';
import { clearPagedScreenCache } from './src/hooks/usePagedScreenLoad';
import { clearScreenLoadCache } from './src/hooks/useScreenLoad';
import { clearPersonalMediaReaderSessions } from './src/media/mediaReaderSessionCache';
import { clearGalleryHeroTargetsBySpace } from './src/navigation/galleryHeroCoordinator';
import { clearPersonalImagePaletteCache, type PaletteSwatch } from './src/services/imagePaletteService';
import { pauseColorExtractionForBackground, resumeColorExtractionFromBackground } from './src/services/colorExtractionService';
import type { ImageColorHueBucket } from './src/utils/colorSpectrum';
import type { PaletteToneVariant, VisualSimilarityMode } from './src/utils/visualSimilarity';
import { colors, spacing, typography, componentTokens, layout, radius, shadows } from './src/design/tokens';
import { markGalleryDisplayFontLoaded } from './src/design/tokens/fontConfig';
import { imageRepository, initDatabase, resetDatabaseSpaceCache, runWithDatabaseSpace, settingsRepository, type IpLibraryFilter, type PixorySpace } from './src/database';
import { AllImagesScreen } from './src/screens/AllImagesScreen';
import { BatchManageImagesScreen } from './src/screens/BatchManageImagesScreen';
import { CreateGroupScreen } from './src/screens/CreateGroupScreen';
import { CreateIpScreen } from './src/screens/CreateIpScreen';
import { EditGroupScreen } from './src/screens/EditGroupScreen';
import { EditIpScreen } from './src/screens/EditIpScreen';
import { EditImageScreen } from './src/screens/EditImageScreen';
import { FavoritesScreen } from './src/screens/FavoritesScreen';
import { GlobalAssetWorkspaceScreen } from './src/screens/GlobalAssetWorkspaceScreen';
import { GlobalGroupsScreen } from './src/screens/GlobalGroupsScreen';
import { GlobalSearchHistoryScreen } from './src/screens/GlobalSearchHistoryScreen';
import { GlobalSearchScreen } from './src/screens/GlobalSearchScreen';
import { GroupImagesScreen } from './src/screens/GroupImagesScreen';
import { GroupCoverPickerScreen } from './src/screens/GroupCoverPickerScreen';
import { GroupOverviewScreen } from './src/screens/GroupOverviewScreen';
const AboutScreen = createLazyScreen<typeof import('./src/screens/AboutScreen').AboutScreen>(() => require('./src/screens/AboutScreen').AboutScreen);
import { clearFastMediaBytesCache, HomeLibraryScreen } from './src/screens/HomeLibraryScreen';
import { clearSpaceStorageSnapshotCache } from './src/services/storageUsageSnapshotCache';
import { GlobalHeartbeatEngine } from './src/im/heartbeat/globalHeartbeatEngine';
const AiBranchTreeScreen = createLazyScreen<typeof import('./src/screens/AiBranchTreeScreen').AiBranchTreeScreen>(() => require('./src/screens/AiBranchTreeScreen').AiBranchTreeScreen);
import { AiChatScreen } from './src/screens/AiChatScreen';
import { FileTransferScreen } from './src/screens/FileTransferScreen';
import { AiChatSearchScreen } from './src/screens/AiChatSearchScreen';
const AiDocumentReaderScreen = createLazyScreen<typeof import('./src/screens/AiDocumentReaderScreen').AiDocumentReaderScreen>(() => require('./src/screens/AiDocumentReaderScreen').AiDocumentReaderScreen);
import { AiHistoryScreen } from './src/screens/AiHistoryScreen';
import { AiHomeScreen, clearAiHomeMemoryCache, preloadAiHomeData } from './src/screens/AiHomeScreen';
import { clearCachedRoleCards } from './src/components/ai/AiRoleCardRail';
import { AiIpPickerScreen } from './src/screens/AiIpPickerScreen';
import { AiKnowledgeBaseScreen } from './src/screens/AiKnowledgeBaseScreen';
import { AiMaterialImportScreen } from './src/screens/AiMaterialImportScreen';
import { AiMaterialListScreen } from './src/screens/AiMaterialListScreen';
import { AiMemoryBoardScreen } from './src/screens/AiMemoryBoardScreen';
const AiProviderSettingsScreen = createLazyScreen<typeof import('./src/screens/AiProviderSettingsScreen').AiProviderSettingsScreen>(() => require('./src/screens/AiProviderSettingsScreen').AiProviderSettingsScreen);
import { AiRoleCardEditorScreen } from './src/screens/AiRoleCardEditorScreen';
import { AiRoleCardDetailScreen } from './src/screens/AiRoleCardDetailScreen';
import { AiRoleLibraryScreen } from './src/screens/AiRoleLibraryScreen';
import { AiSessionConfigScreen } from './src/screens/AiSessionConfigScreen';
const VoiceSettingsScreen = createLazyScreen<typeof import('./src/voice/ui/VoiceSettingsScreen').VoiceSettingsScreen>(() => require('./src/voice/ui/VoiceSettingsScreen').VoiceSettingsScreen);
import { ImChatScreen } from './src/im/screens/ImChatScreen';
import { ImHomeScreen } from './src/im/screens/ImHomeScreen';
import { ImCompanionSettingsScreen } from './src/im/screens/ImCompanionSettingsScreen';
import { getOrCreateImThread, getTotalImUnreadCount, clearAllImUnread } from './src/im/repository/imThreadRepository';
import { exportRoleContinuityPackage } from './src/ai/aiRoleCardContinuityExportService';
import { listRoleCards } from './src/ai/aiRoleCardService';
const DiaryReaderScreen = createLazyScreen<typeof import('./src/screens/DiaryReaderScreen').DiaryReaderScreen>(() => require('./src/screens/DiaryReaderScreen').DiaryReaderScreen);
const DreamReaderScreen = createLazyScreen<typeof import('./src/screens/DreamReaderScreen').DreamReaderScreen>(() => require('./src/screens/DreamReaderScreen').DreamReaderScreen);
const CompanionInnerLifeScreen = createLazyScreen<typeof import('./src/screens/CompanionInnerLifeScreen').CompanionInnerLifeScreen>(() => require('./src/screens/CompanionInnerLifeScreen').CompanionInnerLifeScreen);
const CompanionRuntimeManagerScreen = createLazyScreen<typeof import('./src/screens/CompanionRuntimeManagerScreen').CompanionRuntimeManagerScreen>(() => require('./src/screens/CompanionRuntimeManagerScreen').CompanionRuntimeManagerScreen);
import { applyRoleCardToThread, createNormalThreadFromRoleCard, type AiMessageFavoriteListItem } from './src/ai/aiChatService';
import { adoptBranchSelection } from './src/ai/aiBranchTreeService';
import type { ComposerEntranceReason } from './src/ai/aiComposerEntrancePolicy';
import type { AiDocumentOwnerType } from './src/ai/types';
import { resumeCompanionMemoryMaintenance, scheduleCompanionMemoryMaintenance, suspendCompanionMemoryMaintenance } from './src/ai/aiMemoryMaintenanceService';
import { reconcileThoughtSessions, settleActiveThoughtSessions } from './src/ai/thought/thoughtSessionCoordinator';
import { resumeDiaryBackgroundTasks, suspendDiaryBackgroundTasks } from './src/ai/diary/diaryGenerationManager';
import { coordinateDiaryRuntime } from './src/ai/diary/diaryRuntimeCoordinator';
import { resumePersonalCompanionMaintenance, runCompanionMaintenancePass, suspendCompanionMaintenance } from './src/ai/companion/companionMaintenanceQueue';
import { aiGenerationManager } from './src/ai/aiGenerationManager';
import { clearThreadMessagePrefetch, prefetchThreadMessages } from './src/ai/aiThreadMessagePrefetch';
import { FILE_TRANSFER_THREAD_ID } from './src/ai/systemAssistant/capabilityProfile';
import type { AiBranchScope } from './src/database/repositories/aiThreadRepository';
import { ImageDetailScreen } from './src/screens/ImageDetailScreen';
import { ImageViewerScreen } from './src/screens/ImageViewerScreen';
import type { HeroSourceRect } from './src/components/SharedAssetHeroOverlay';
import { IpHeroTransitionOverlay } from './src/components/IpHeroTransitionOverlay';
import { triggerReverseIpHeroTransition } from './src/navigation/ipHeroCoordinator';
import type { AiComposerAttachment } from './src/components/ai/AiChatComposer';
import type { ImageListItem } from './src/database';
import { toAiComposerAttachments } from './src/utils/assetActions';
const ImportDevelopmentScreen = createLazyScreen<typeof import('./src/screens/ImportDevelopmentScreen').ImportDevelopmentScreen>(() => require('./src/screens/ImportDevelopmentScreen').ImportDevelopmentScreen);
const DuplicateReviewScreen = createLazyScreen<typeof import('./src/screens/DuplicateReviewScreen').DuplicateReviewScreen>(() => require('./src/screens/DuplicateReviewScreen').DuplicateReviewScreen);
const ImportBatchHistoryScreen = createLazyScreen<typeof import('./src/screens/ImportBatchHistoryScreen').ImportBatchHistoryScreen>(() => require('./src/screens/ImportBatchHistoryScreen').ImportBatchHistoryScreen);
import type { BatchInitialMode } from './src/screens/ImportBatchReviewScreen';
const ImportBatchReviewScreen = createLazyScreen<typeof import('./src/screens/ImportBatchReviewScreen').ImportBatchReviewScreen>(() => require('./src/screens/ImportBatchReviewScreen').ImportBatchReviewScreen);
import { ImportImagesScreen } from './src/screens/ImportImagesScreen';
import { IpDetailScreen } from './src/screens/IpDetailScreen';
import { IpCoverPickerScreen } from './src/screens/IpCoverPickerScreen';
const IpStorageDetailScreen = createLazyScreen<typeof import('./src/screens/IpStorageDetailScreen').IpStorageDetailScreen>(() => require('./src/screens/IpStorageDetailScreen').IpStorageDetailScreen);
import { MeScreen } from './src/screens/MeScreen';
const DiagnosticsSettingsScreen = createLazyScreen<typeof import('./src/screens/DiagnosticsSettingsScreen').DiagnosticsSettingsScreen>(() => require('./src/screens/DiagnosticsSettingsScreen').DiagnosticsSettingsScreen);
import { NotificationSettingsScreen } from './src/screens/NotificationSettingsScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { SystemSessionsSettingsScreen } from './src/screens/SystemSessionsSettingsScreen';
import { AdvancedSettingsScreen } from './src/screens/AdvancedSettingsScreen';
import { AppearanceSettingsScreen } from './src/screens/AppearanceSettingsScreen';
import { ChatAppearanceSettingsScreen } from './src/screens/ChatAppearanceSettingsScreen';
import { ProfileInfoScreen } from './src/screens/ProfileInfoScreen';
import { PerformanceSettingsScreen } from './src/screens/PerformanceSettingsScreen';
import { PasswordAndSecurityScreen } from './src/screens/PasswordAndSecurityScreen';
const DeveloperModeSettingsScreen = createLazyScreen<typeof import('./src/screens/DeveloperModeSettingsScreen').DeveloperModeSettingsScreen>(() => require('./src/screens/DeveloperModeSettingsScreen').DeveloperModeSettingsScreen);
import { initializeDiagnostics } from './src/diagnostics/diagnosticLogger';
import { MoveImageGroupScreen } from './src/screens/MoveImageGroupScreen';
const OriginalStorageScreen = createLazyScreen<typeof import('./src/screens/OriginalStorageScreen').OriginalStorageScreen>(() => require('./src/screens/OriginalStorageScreen').OriginalStorageScreen);
import { OrganizeScreen } from './src/screens/OrganizeScreen';
import { PlaceholderScreen } from './src/screens/PlaceholderScreen';
const ProductDocumentationScreen = createLazyScreen<typeof import('./src/screens/ProductDocumentationScreen').ProductDocumentationScreen>(() => require('./src/screens/ProductDocumentationScreen').ProductDocumentationScreen);
import { QuickOrganizeScreen } from './src/screens/QuickOrganizeScreen';
import { RecentViewedScreen } from './src/screens/RecentViewedScreen';
import { TagResultScreen } from './src/screens/TagResultScreen';
import { TagsOverviewScreen } from './src/screens/TagsOverviewScreen';
import { GlobalTrashScreen } from './src/screens/GlobalTrashScreen';
import { VideoDetailScreen } from './src/screens/VideoDetailScreen';
import { VideoPlayerScreen } from './src/screens/VideoPlayerScreen';
import type { ImageViewerContext } from './src/navigation/imageViewerContext';
import {
  BACKGROUND_MEMORY_CACHE_CLEAR_DELAY_MS,
  cleanupDailyAppTempCache,
  cleanupOldTempFiles,
  clearImageMemoryCache,
} from './src/services/cacheCleanupService';
import { clearExpiredTrashOnIdle } from './src/services/trashService';
import { ensureAppDirectories } from './src/services/fileStorageService';
import { checkForAppUpdate, type AppUpdateInfo } from './src/services/updateCheckService';
import { checkForRemoteAnnouncement, type RemoteAnnouncementInfo } from './src/services/announcementService';
import {
  changePersonalPassword,
  hasPersonalPassword,
  resetPersonalSystemData,
  setPersonalPattern,
  setPersonalPassword,
  verifyPersonalPassword,
  generateAndSetRecoveryKey,
  forceResetPersonalPassword,
  getPersonalBackgroundLockTimeoutMs,
  isPersonalScopedCacheKey,
  subscribePersonalBackgroundLockTimeout,
  getPersonalLockStatus,
  subscribePersonalLockStatus,
} from './src/services/personalSystemService';
import { createPersonalTaskToken, invalidatePersonalTaskToken, waitForPersonalTasks, type PersonalTaskToken } from './src/services/personalTaskToken';
import { isDevToolsEnabled } from './src/utils/dev';
import {
  addNativeIntentListener,
  finishNativeShareActivity,
  getInitialExternalOpen,
  getInitialShareIntent,
  setPersonalRecentsBlurEnabled,
  type NativeExternalOpen,
  type NativeShareIntent,
  type NativeShareItem,
} from './src/native/pixoryMediaModule';
import { ShareCollectScreen } from './src/screens/ShareCollectScreen';
const StorageUsageScreen = createLazyScreen<typeof import('./src/screens/StorageUsageScreen').StorageUsageScreen>(() => require('./src/screens/StorageUsageScreen').StorageUsageScreen);
const ChatStorageUsageScreen = createLazyScreen<typeof import('./src/screens/ChatStorageUsageScreen').ChatStorageUsageScreen>(() => require('./src/screens/ChatStorageUsageScreen').ChatStorageUsageScreen);
const MilestonesDetailScreen = createLazyScreen<typeof import('./src/screens/MilestonesDetailScreen').MilestonesDetailScreen>(() => require('./src/screens/MilestonesDetailScreen').MilestonesDetailScreen);
import type { AiDocumentReaderLocator } from './src/ai/readers/readerTypes';
import {
  getBottomTabBarLongPressHintSeen,
  getBottomTabBarSwitcherTipSeen,
  getCachedAiSidebarStyleMode,
  markBottomTabBarLongPressHintSeen,
  markBottomTabBarSwitcherTipSeen,
  preloadBottomTabBarStylePreference,
  useBottomTabBarStylePreference,
  useHomePageStylePreference,
  useOrganizePageStylePreference,
} from './src/services/aiChatPreferences';
import { useUserSoftMistBackdrop } from './src/hooks/useSoftMistBackdrop';
import { useDockDominantHex } from './src/hooks/useDockDominantHex';
import { clearAssetListPreferencesCache } from './src/services/assetListPreferences';
import { resumeColorExtraction, suspendColorExtraction } from './src/services/colorExtractionService';
import { clearAllPersonalSessionCaches } from './src/services/personalSessionCleanup';
import { markAiThreadsMutated } from './src/services/aiHomeMutationEvents';
import { preloadImageViewerPreferences } from './src/services/mediaExperiencePreferences';
import {
  perfMarkBackNavStart,
  perfMarkPersonalDbReady,
  perfMarkPersonalUnlockStart,
  perfMarkTabSwitchPagerStart,
  perfMarkTabSwitchStart,
} from './src/utils/perfMetrics';

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

type AppRoute =
  | { name: 'root'; tab: RootTabKey; initialFilter?: IpLibraryFilter }
  | { name: 'create-ip'; space: PixorySpace }
  | { name: 'ip-detail'; ipId: number; space: PixorySpace }
  | { name: 'ip-cover-picker'; ipId: number; space: PixorySpace }
  | { name: 'group-cover-picker'; ipId: number; groupId: number; space: PixorySpace }
  | { name: 'edit-ip'; ipId: number; space: PixorySpace }
  | { name: 'edit-group'; ipId: number; groupId: number; space: PixorySpace }
  | { name: 'edit-image'; imageId: number; space: PixorySpace }
  | { name: 'edit-media'; imageId: number; space: PixorySpace }
  | { name: 'group-overview'; ipId: number; space: PixorySpace }
  | { name: 'create-group'; ipId?: number; space: PixorySpace }
  | { name: 'group-images'; ipId: number; groupId: number; space: PixorySpace }
  | {
      name: 'batch-manage-images';
      ipId: number;
      space: PixorySpace;
      source: 'ip-detail' | 'all-images' | 'group-images';
      groupId?: number | null;
      importBatchId?: number | null;
      scopeImageIds?: number[];
      initialSelectedImageIds?: number[];
      initialMode?: BatchInitialMode;
    }
  | { name: 'import-images'; ipId: number; groupId?: number | null; initialMediaPicker?: 'images' | 'videos'; space: PixorySpace }
  | { name: 'import-result'; ipId: number; imageIds: number[]; importBatchId: number | null; space: PixorySpace }
  | { name: 'import-batch-history'; ipId: number; space: PixorySpace }
  | { name: 'duplicate-review'; ipId?: number; importBatchId?: number | null; space: PixorySpace }
  | {
      name: 'all-images';
      ipId: number;
      space: PixorySpace;
      initialFavoriteOnly?: boolean;
      initialHueBucket?: ImageColorHueBucket | null;
      initialIncludeSecondaryPalette?: boolean;
      initialSimilarSeedImage?: ImageListItem | null;
      initialSimilarityMode?: VisualSimilarityMode;
      initialPaletteToneVariant?: PaletteToneVariant;
      initialRecipeSwatches?: PaletteSwatch[] | null;
      initialSelectionMode?: boolean;
      initialSelectedImageIds?: number[];
    }
  | {
      name: 'global-assets';
      space: PixorySpace;
      initialHueBucket?: ImageColorHueBucket | null;
      initialIncludeSecondaryPalette?: boolean;
      initialSimilarSeedImage?: ImageListItem | null;
      initialSimilarityMode?: VisualSimilarityMode;
      initialPaletteToneVariant?: PaletteToneVariant;
      initialRecipeSwatches?: PaletteSwatch[] | null;
      initialIpIds?: number[];
      initialTagIds?: number[];
    }
  | {
      name: 'image-viewer';
      imageId: number;
      space: PixorySpace;
      context: ImageViewerContext;
      heroOriginRect?: HeroSourceRect | null;
      heroScopeKey?: string;
      initialImage?: ImageListItem | null;
      sessionMode?: 'primary' | 'similar';
      sessionLabel?: string;
      routeKey?: string;
    }
  | { name: 'image-detail'; imageId: number; space: PixorySpace; context?: ImageViewerContext }
  | { name: 'video-detail'; videoId: number; space: PixorySpace }
  | { name: 'video-player'; videoId: number; space: PixorySpace; initialPlaybackTimeMs?: number }
  | { name: 'external-video-player'; uri: string; fileName: string; mimeType?: string | null; fileSize?: number | null }
  | { name: 'archive-reader'; uri: string; fileName: string }
  | { name: 'external-package-placeholder'; fileName: string }
  | { name: 'share-collect'; items: NativeShareItem[] }
  | { name: 'move-image-group'; imageId: number; space: PixorySpace }
  | { name: 'tag-result'; tagId: number; space: PixorySpace }
  | { name: 'favorites'; space: PixorySpace }
  | { name: 'recent-viewed'; space: PixorySpace }
  | { name: 'quick-organize'; ipId?: number; importBatchId?: number | null; space: PixorySpace }
  | { name: 'global-search'; query?: string; space: PixorySpace }
  | { name: 'global-search-history'; space: PixorySpace }
  | { name: 'global-groups'; space: PixorySpace }
  | { name: 'tags-overview'; space: PixorySpace }
  | { name: 'trash'; space: PixorySpace; storageMode?: boolean }
  | { name: 'backup'; space: PixorySpace }
  | { name: 'storage-usage'; space: PixorySpace }
  | { name: 'chat-storage-usage'; space: PixorySpace }
  | { name: 'milestones-detail'; space: PixorySpace; preloadedMarkdown?: string | null }
  | { name: 'product-doc'; space: PixorySpace; preloadedMarkdown?: string | null }
  | { name: 'original-storage'; space: PixorySpace }
  | { name: 'about'; space: PixorySpace }
  | { name: 'ip-storage-detail'; ipId: number; space: PixorySpace }
  | { name: 'backup-export-manager'; space: PixorySpace }
  | {
      name: 'ai-chat';
      space: PixorySpace;
      contextTitle?: string;
      contextType?: 'normal' | 'ip' | 'knowledge_base';
      ipId?: number;
      knowledgeBaseId?: string;
      includeIpDocuments?: boolean;
      threadId?: string;
      initialAttachments?: AiComposerAttachment[];
      routeKey?: string;
      modelRefreshKey?: number;
      searchTargetMessageId?: string;
      searchTargetKey?: string;
      searchTargetBranchScopes?: AiBranchScope[];
      composerEntranceReason?: ComposerEntranceReason;
      branchTreeSelection?: {
        branchRootMessageId: string;
        branchVersionIndex: number;
        selectionMap: Record<string, number>;
      };
    }
  | {
      name: 'file-transfer';
      space: PixorySpace;
      searchTargetMessageId?: string;
      searchTargetKey?: string;
    }
  | {
      name: 'im-chat';
      space: PixorySpace;
      threadId: string;
      roleCardId: string;
      roleName: string;
      roleAvatarUri?: string | null;
      initialLeftOpen?: boolean;
      initialRightOpen?: boolean;
    }
  | {
      name: 'im-companion-settings';
      space: PixorySpace;
    }
  | {
      name: 'notification-settings';
      space: PixorySpace;
    }
  | {
      name: 'ai-branch-tree';
      space: PixorySpace;
      threadId: string;
      contextTitle?: string;
      contextType?: 'normal' | 'ip' | 'knowledge_base';
      currentBranchScopes?: AiBranchScope[];
    }
  | {
      name: 'ai-chat-search';
      space: PixorySpace;
      threadId: string;
      contextTitle?: string;
      contextType?: 'normal' | 'ip' | 'knowledge_base';
      branchScopes?: AiBranchScope[];
    }

  | { name: 'diary-reader'; space: PixorySpace; diaryId: string; versionId?: string }
  | { name: 'dream-reader'; space: PixorySpace; dreamId: string }
  | { name: 'companion-inner-life'; space: PixorySpace; threadId: string }
  | { name: 'companion-runtime-manager'; space: PixorySpace; threadId: string }
  | { name: 'ai-memory-board'; space: PixorySpace; threadId: string }
  | { name: 'ai-provider-settings'; space: PixorySpace }
  | { name: 'voice-settings'; space: PixorySpace }
  | { name: 'settings'; space: PixorySpace }
  | { name: 'advanced-settings'; space: PixorySpace }
  | { name: 'password-security-settings'; space: PixorySpace }
  | { name: 'performance-settings'; space: PixorySpace }
  | { name: 'appearance-settings'; space: PixorySpace }
  | { name: 'chat-appearance-settings'; space: PixorySpace }
  | { name: 'profile-info-settings'; space: PixorySpace }
  | { name: 'developer-mode-settings'; space: PixorySpace }
  | { name: 'diagnostics-settings'; space: PixorySpace }
  | { name: 'system-sessions-settings'; space: PixorySpace }
  | { name: 'ai-role-library'; space: PixorySpace; threadId?: string; mode?: 'library' | 'apply_to_thread' }
  | { name: 'ai-role-card-detail'; space: PixorySpace; roleCardId: string; threadId?: string; mode?: 'library' | 'apply_to_thread' }
  | { name: 'ai-role-card-editor'; space: PixorySpace; roleCardId?: string; threadId?: string; autoImport?: boolean; origin?: 'im' | 'ai' }
  | { name: 'ai-ip-picker'; space: PixorySpace }
  | { name: 'ai-knowledge-base'; space: PixorySpace }
  | { name: 'ai-material-import'; space: PixorySpace; knowledgeBaseId?: string; threadId?: string; initialSource?: 'ip' | 'file' | 'manual_text' }
  | { name: 'ai-material-list'; space: PixorySpace; knowledgeBaseId?: string; ownerType?: AiDocumentOwnerType; ownerId?: string; ownerTitle?: string }
  | { name: 'ai-thread-material-list'; space: PixorySpace; threadId: string; title?: string }
  | { name: 'ai-document-reader'; space: PixorySpace; documentId?: string; title?: string; locator?: AiDocumentReaderLocator; fileUri?: string; fileName?: string; mimeType?: string | null }
  | { name: 'ai-history'; space: PixorySpace }
  | { name: 'placeholder'; title: string; description: string }
  | { name: 'import-development' };

type PersonalSessionState = 'locked' | 'unlocking' | 'unlocked' | 'locking';
type PersonalLockReason = 'manual' | 'background' | 'auth-expired' | 'error';

type SpaceSession = {
  space: PixorySpace;
  sessionId: string;
  generation: number;
  db: SQLiteDatabase;
  taskToken: PersonalTaskToken;
  assertActive: () => void;
};

const INITIAL_ROUTE: AppRoute = { name: 'root', tab: 'home' };
const ROOT_TABS: RootTabKey[] = ['home', 'organize', 'im', 'ai', 'me'];

function buildRootTabWarmupOrder(activeTab: RootTabKey): RootTabKey[] {
  const activeIndex = ROOT_TABS.indexOf(activeTab);
  return ROOT_TABS
    .filter((tab) => tab !== activeTab)
    .sort((left, right) => {
      const distance = Math.abs(ROOT_TABS.indexOf(left) - activeIndex) - Math.abs(ROOT_TABS.indexOf(right) - activeIndex);
      return distance || ROOT_TABS.indexOf(left) - ROOT_TABS.indexOf(right);
    });
}
const PERSONAL_BACKGROUND_LOCK_GRACE_MS = 60 * 1000;

function isPersonalRoute(route: AppRoute): boolean {
  return 'space' in route && route.space === 'personal';
}

function isExternalEntryRoute(route: AppRoute): boolean {
  return (
    route.name === 'external-video-player' ||
    route.name === 'archive-reader' ||
    route.name === 'external-package-placeholder' ||
    route.name === 'share-collect' ||
    (route.name === 'ai-document-reader' && Boolean(route.fileUri))
  );
}

function scheduleAiChatMemoryMaintenanceForRoute(route: AppRoute | undefined, reason: 'leave_chat' | 'app_background'): void {
  if (route?.name !== 'ai-chat' || !route.threadId) {
    return;
  }
  void scheduleCompanionMemoryMaintenance({
    reason,
    space: route.space,
    threadId: route.threadId,
  });
}

function buildAiChatRouteFromBranchTree(
  branchTreeRoute: Extract<AppRoute, { name: 'ai-branch-tree' }>,
  selection: {
    branchRootMessageId: string;
    branchVersionIndex: number;
    selectionMap: Record<string, number>;
  },
  previousRoute?: AppRoute
): Extract<AppRoute, { name: 'ai-chat' }> {
  const previousChat = previousRoute?.name === 'ai-chat' ? previousRoute : undefined;
  return {
    branchTreeSelection: selection,
    composerEntranceReason: 'replace_current',
    contextTitle: branchTreeRoute.contextTitle ?? previousChat?.contextTitle,
    contextType: branchTreeRoute.contextType ?? previousChat?.contextType ?? 'normal',
    includeIpDocuments: previousChat?.includeIpDocuments,
    ipId: previousChat?.ipId,
    knowledgeBaseId: previousChat?.knowledgeBaseId,
    routeKey: previousChat?.routeKey,
    space: branchTreeRoute.space,
    threadId: branchTreeRoute.threadId,
    name: 'ai-chat',
  };
}

function buildAiChatRouteFromSearch(
  searchRoute: Extract<AppRoute, { name: 'ai-chat-search' }>,
  result: { messageId: string },
  branchScopes: AiBranchScope[],
  previousRoute?: AppRoute
): Extract<AppRoute, { name: 'ai-chat' }> {
  const previousChat = previousRoute?.name === 'ai-chat' ? previousRoute : undefined;
  return {
    composerEntranceReason: 'replace_current',
    contextTitle: searchRoute.contextTitle ?? previousChat?.contextTitle,
    contextType: searchRoute.contextType ?? previousChat?.contextType ?? 'normal',
    includeIpDocuments: previousChat?.includeIpDocuments,
    ipId: previousChat?.ipId,
    knowledgeBaseId: previousChat?.knowledgeBaseId,
    routeKey: previousChat?.routeKey,
    searchTargetBranchScopes: branchScopes,
    searchTargetKey: `${result.messageId}:${Date.now()}`,
    searchTargetMessageId: result.messageId,
    space: searchRoute.space,
    threadId: searchRoute.threadId,
    name: 'ai-chat',
  };
}

function buildAiChatRouteFromFavorite(
  favorite: AiMessageFavoriteListItem,
  space: PixorySpace
): Extract<AppRoute, { name: 'ai-chat' }> {
  return {
    composerEntranceReason: 'replace_current',
    contextTitle: favorite.threadTitle,
    contextType: favorite.contextType,
    includeIpDocuments: favorite.includeIpDocuments,
    ipId: favorite.boundIpId ?? undefined,
    knowledgeBaseId: favorite.boundKnowledgeBaseId ?? undefined,
    searchTargetBranchScopes: favorite.branchScopes,
    searchTargetKey: `${favorite.messageId}:${Date.now()}`,
    searchTargetMessageId: favorite.messageId,
    space,
    threadId: favorite.threadId,
    name: 'ai-chat',
  };
}

let aiChatRouteInstanceCounter = 0;

function createAiChatRouteInstanceKey(): string {
  aiChatRouteInstanceCounter += 1;
  return `ai-chat-route-${aiChatRouteInstanceCounter}`;
}

function buildFileTransferRoute(
  space: PixorySpace,
  searchTargetMessageId?: string,
  searchTargetKey?: string
): Extract<AppRoute, { name: 'file-transfer' }> {
  return {
    name: 'file-transfer',
    space,
    searchTargetKey,
    searchTargetMessageId,
  };
}

function prepareAiChatRouteForPush(route: Extract<AppRoute, { name: 'ai-chat' }>): Extract<AppRoute, { name: 'ai-chat' }> {
  return { ...route, composerEntranceReason: route.composerEntranceReason ?? 'open_thread', routeKey: route.routeKey ?? createAiChatRouteInstanceKey() };
}

function prepareAiChatRouteForReplace(
  route: Extract<AppRoute, { name: 'ai-chat' }>,
  previousRoute?: AppRoute
): Extract<AppRoute, { name: 'ai-chat' }> {
  const previousKey = previousRoute?.name === 'ai-chat' ? previousRoute.routeKey : undefined;
  return { ...route, composerEntranceReason: route.composerEntranceReason ?? 'replace_current', routeKey: route.routeKey ?? previousKey ?? createAiChatRouteInstanceKey() };
}

function aiChatRouteKey(route: Extract<AppRoute, { name: 'ai-chat' }>, stackDepth: number): string {
  if (route.routeKey) {
    return route.routeKey;
  }
  return [
    route.name,
    stackDepth,
    route.space,
    route.contextType ?? 'normal',
    route.ipId ?? 'none',
    route.knowledgeBaseId ?? 'none',
    route.includeIpDocuments ? 'with-docs' : 'without-docs',
  ].join(':');
}

function popRouteStack(current: AppRoute[]): AppRoute[] {
  const closingRoute = current[current.length - 1];
  const next = current.slice(0, -1);
  const previousRoute = next[next.length - 1];











  return next;
}

function isArchiveMimeType(mimeType: string | null | undefined): boolean {
  return mimeType === 'application/zip' || mimeType === 'application/x-cbz' || mimeType === 'application/vnd.comicbook+zip';
}

function resolveExternalEntryFileName(externalOpen: NativeExternalOpen, fallbackName: string): string {
  const [cleanUri] = (externalOpen.uri ?? '').split('?');
  return externalOpen.name ?? cleanUri.split('/').pop() ?? fallbackName;
}

function resolveExternalEntryRoute(externalOpen: NativeExternalOpen | null | undefined): AppRoute | null {
  if (!externalOpen?.uri) {
    return null;
  }

  const candidateName = (externalOpen.name ?? externalOpen.uri).toLowerCase();
  const mimeType = externalOpen.mimeType ?? null;
  if (
    externalOpen.action === 'android.intent.action.VIEW' &&
    (mimeType?.startsWith('video/') || /\.(mp4|mkv|mov|webm|m4v|avi)(\?|$)/.test(candidateName))
  ) {
    return {
      name: 'external-video-player',
      uri: externalOpen.uri,
      fileName: resolveExternalEntryFileName(externalOpen, 'external-video.mp4'),
      mimeType,
      fileSize: externalOpen.fileSize ?? null,
    };
  }

  if (
    externalOpen.action === 'android.intent.action.VIEW' &&
    (isArchiveMimeType(mimeType) || /\.(zip|cbz)(\?|$)/.test(candidateName))
  ) {
    return {
      name: 'archive-reader',
      uri: externalOpen.uri,
      fileName: resolveExternalEntryFileName(externalOpen, 'external.zip'),
    };
  }

  if (
    externalOpen.action === 'android.intent.action.VIEW' &&
    (mimeType === 'application/pdf' ||
      mimeType?.includes('wordprocessingml') ||
      mimeType?.includes('presentationml') ||
      mimeType?.startsWith('text/') ||
      /\.(pdf|docx|pptx|ppt|md|markdown|txt|html)(\?|$)/.test(candidateName))
  ) {
    const defaultDocName = resolveExternalEntryFileName(externalOpen, 'document');
    return {
      name: 'ai-document-reader',
      space: 'normal',
      fileUri: externalOpen.uri,
      fileName: defaultDocName,
      mimeType,
      title: defaultDocName,
    };
  }

  if (externalOpen.action === 'android.intent.action.VIEW' && /\.(pixorypack)(\?|$)/.test(candidateName)) {
    return {
      name: 'external-package-placeholder',
      fileName: resolveExternalEntryFileName(externalOpen, 'external.pixorypack'),
    };
  }

  return null;
}

function resolveShareRoute(shareIntent: NativeShareIntent | null | undefined): AppRoute | null {
  if (!shareIntent?.hasShare || shareIntent.items.length === 0) {
    return null;
  }

  return { name: 'share-collect', items: shareIntent.items };
}

function getUpdateVersionKey(update: AppUpdateInfo): string {
  return update.versionCode != null ? `code:${update.versionCode}` : `version:${update.version}`;
}

export default function App() {
  const { width: windowWidth } = useWindowDimensions();
  const sw = Math.max(1, Math.round(windowWidth));
  const swRef = useRef(sw);
  swRef.current = sw;
  const globalScrollOffset = useSharedValue(0);
  const rootPagerTargetIndexSV = useSharedValue(0);

  const [fontsLoaded, fontError] = useFonts({
    // Only lightweight Latin/Mono accent fonts (~586 KB total) load on frame 1;
    // regular CJK UI and IM/AI chat follow the device's native system font (saves 20.6 MB cold-start block).
    JetBrainsMono_400Regular,
    JetBrainsMono_700Bold,
    PlayfairDisplay_400Regular,
    PlayfairDisplay_400Regular_Italic,
  });
  const [isReady, setIsReady] = useState(false);
  const [routeStack, setRouteStack] = useState<AppRoute[]>([INITIAL_ROUTE]);
  const routeStackRef = useRef(routeStack);
  const [libraryRefreshTokens, setLibraryRefreshTokens] = useState<Record<PixorySpace, number>>({
    normal: 0,
    personal: 0,
  });
  const [initializationError, setInitializationError] = useState<string | null>(null);
  const [initializationKey, setInitializationKey] = useState(0);
  const [checkingFixUpdate, setCheckingFixUpdate] = useState(false);

  const bumpLibraryRefreshToken = useCallback((space: PixorySpace | 'both' = 'both') => {
    setLibraryRefreshTokens((current) => {
      if (space === 'both') {
        return { normal: current.normal + 1, personal: current.personal + 1 };
      }
      return { ...current, [space]: current[space] + 1 };
    });
  }, []);

  useEffect(() => {
    const unsubNormal = subscribeTaxonomyChanged('normal', () => {
      bumpLibraryRefreshToken('normal');
    });
    const unsubPersonal = subscribeTaxonomyChanged('personal', () => {
      bumpLibraryRefreshToken('personal');
    });
    return () => {
      unsubNormal();
      unsubPersonal();
    };
  }, [bumpLibraryRefreshToken]);

  // 初始化失败时（此时常规更新检查尚未运行）主动拉取 OTA 修复包，避免用户被困在失败页。
  const handleCheckFixUpdate = useCallback(async (silent = false) => {
    if (__DEV__ || !Updates.isEnabled) {
      return;
    }
    setCheckingFixUpdate(true);
    try {
      const result = await Updates.checkForUpdateAsync();
      if (result.isAvailable) {
        await Updates.fetchUpdateAsync();
        await Updates.reloadAsync();
        return;
      }
      if (!silent) {
        Alert.alert('提示', '暂无可用的修复更新。');
      }
    } catch (error) {
      if (!silent) {
        Alert.alert('检查更新失败', error instanceof Error ? error.message : '请检查网络后重试');
      }
    } finally {
      setCheckingFixUpdate(false);
    }
  }, []);

  useEffect(() => {
    if (initializationError) {
      void handleCheckFixUpdate(true);
    }
  }, [handleCheckFixUpdate, initializationError]);
  const [personalSessionState, setPersonalSessionState] = useState<PersonalSessionState>('locked');
  const [personalSession, setPersonalSession] = useState<SpaceSession | null>(null);
  const [personalCredentialAvailable, setPersonalCredentialAvailable] = useState<boolean | null>(null);
  const [personalUnlockVisible, setPersonalUnlockVisible] = useState(false);
  const [personalAuthBusy, setPersonalAuthBusy] = useState(false);
  const [personalLockedUntil, setPersonalLockedUntil] = useState<string | null>(null);
  const [availableUpdate, setAvailableUpdate] = useState<AppUpdateInfo | null>(null);
  const [availableAnnouncement, setAvailableAnnouncement] = useState<RemoteAnnouncementInfo | null>(null);
  const [isImSecondFloorActive, setIsImSecondFloorActive] = useState(false);
  const [isOrganizeSelectionActive, setIsOrganizeSelectionActive] = useState(false);
  const personalGenerationRef = useRef(0);
  const personalTaskTokenRef = useRef<PersonalTaskToken | null>(null);
  const personalSessionStateRef = useRef(personalSessionState);
  const personalBackgroundLockTimeoutRef = useRef<number>(60 * 1000);
  const personalBackgroundedAtRef = useRef<number | null>(null);
  const backgroundLockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const backgroundMemoryCacheTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const currentRoute = routeStack[routeStack.length - 1] ?? INITIAL_ROUTE;
  const activeSpace = personalSessionState === 'unlocked' ? 'personal' : 'normal';
  const activeSpaceRef = useRef<PixorySpace>(activeSpace);
  activeSpaceRef.current = activeSpace;
  const libraryRefreshToken = libraryRefreshTokens[activeSpace];
  const currentTab = currentRoute.name === 'root' ? currentRoute.tab : undefined;
  const [renderedTabs, setRenderedTabs] = useState<Set<RootTabKey>>(
    new Set([currentTab ?? 'home'])
  );
  const renderedTabsRef = useRef(renderedTabs);
  renderedTabsRef.current = renderedTabs;
  const tabSwitchSourceRef = useRef<'tap' | 'swipe'>('tap');

  useEffect(() => {
    if (!isReady) {
      return;
    }
    GlobalHeartbeatEngine.shared.start();
    let diagInteraction: ReturnType<typeof InteractionManager.runAfterInteractions> | null = null;
    const diagTimer = setTimeout(() => {
      diagInteraction = InteractionManager.runAfterInteractions(() => {
        void initializeDiagnostics(activeSpace).catch(() => undefined);
        void preloadImageViewerPreferences().catch(() => undefined);
      });
    }, activeSpace === 'personal' ? 1200 : 400);

    let interaction: ReturnType<typeof InteractionManager.runAfterInteractions> | null = null;
    const preloadDelayMs = activeSpace === 'personal' ? 5000 : 1600;
    const timer = setTimeout(() => {
      interaction = InteractionManager.runAfterInteractions(() => {
        if (!renderedTabsRef.current.has('ai')) {
          void preloadAiHomeData(activeSpace);
        }
      });
    }, preloadDelayMs);
    return () => {
      clearTimeout(diagTimer);
      diagInteraction?.cancel();
      clearTimeout(timer);
      interaction?.cancel();
    };
  }, [activeSpace, isReady]);

  const currentRouteRef = useRef(currentRoute);
  currentRouteRef.current = currentRoute;

  // Incremented only when leaving AI/IM routes or on explicit refreshLibrary so closing gallery/viewer never reloads AI/IM tabs.
  const [aiHomeRefreshToken, setAiHomeRefreshToken] = useState(0);
  const isRootFocused = currentRoute.name === 'root';
  const rootLibraryRefreshToken = useFocusedRefreshToken(libraryRefreshToken, isRootFocused);
  const rootAiHomeRefreshToken = useFocusedRefreshToken(aiHomeRefreshToken, isRootFocused);
  const routeRefreshTokenCacheRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    const activeKeys = new Set(
      routeStack.map((route, index) =>
        route.name === 'image-viewer' && route.routeKey
          ? `${route.routeKey}-${index}`
          : `${route.name}-${index}`
      )
    );
    for (const key of routeRefreshTokenCacheRef.current.keys()) {
      if (!activeKeys.has(key)) {
        routeRefreshTokenCacheRef.current.delete(key);
      }
    }
  }, [routeStack]);

  useEffect(() => {
    if (currentRoute.name !== 'root' || !currentTab) {
      return;
    }
    // Keep Personal space tabs on-demand so unlocking does not silently mount heavy
    // Home/Organize/IM/AI trees and contend with the serialized personal SQLite queue.
    if (activeSpace === 'personal') {
      return;
    }

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const initialDelayMs = 900;
    const pendingTabs = buildRootTabWarmupOrder(currentTab);
    const interaction = InteractionManager.runAfterInteractions(() => {
      const warmNextTab = () => {
        if (cancelled || currentRouteRef.current.name !== 'root') {
          return;
        }
        const nextTab = pendingTabs.shift();
        if (!nextTab) {
          return;
        }
        setRenderedTabs((previous) => {
          if (previous.has(nextTab)) {
            return previous;
          }
          const next = new Set(previous);
          next.add(nextTab);
          return next;
        });
        timer = setTimeout(warmNextTab, 900);
      };
      timer = setTimeout(warmNextTab, initialDelayMs);
    });

    return () => {
      cancelled = true;
      interaction.cancel();
      if (timer) {
        clearTimeout(timer);
      }
    };
  }, [activeSpace, currentRoute.name, currentTab]);

  useEffect(() => {
    if (currentRoute.name !== 'root' || !currentTab) {
      return;
    }
    if (renderedTabsRef.current.has(currentTab)) {
      return;
    }
    // StrictPager.onChange only fires after swipe release settles, so mount target tab immediately with zero blank delay.
    setRenderedTabs((prev) => {
      if (prev.has(currentTab)) return prev;
      const next = new Set(prev);
      next.add(currentTab);
      return next;
    });
  }, [currentRoute.name, currentTab]);

  async function checkRemoteNotices(isStillActive: () => boolean = () => true) {
    const activeRoute = routeStackRef.current[routeStackRef.current.length - 1] ?? INITIAL_ROUTE;
    if (!isStillActive() || isExternalEntryRoute(activeRoute)) {
      return;
    }

    const updateInfo = await checkForAppUpdate();
    if (!isStillActive()) {
      return;
    }
    if (updateInfo) {
      const skippedUpdateVersionKey = await runWithDatabaseSpace('normal', (db) => settingsRepository.getSkippedUpdateVersionKey(db)).catch(() => null);
      if (!isStillActive()) {
        return;
      }
      if (skippedUpdateVersionKey !== getUpdateVersionKey(updateInfo)) {
        setAvailableAnnouncement(null);
        setAvailableUpdate(updateInfo);
        return;
      }
    }

    const announcement = await checkForRemoteAnnouncement();
    if (!isStillActive() || !announcement) {
      return;
    }
    const activeRouteAfterAnnouncement = routeStackRef.current[routeStackRef.current.length - 1] ?? INITIAL_ROUTE;
    const dismissedAnnouncementId = await runWithDatabaseSpace('normal', (db) => settingsRepository.getDismissedAnnouncementId(db)).catch(() => null);
    if (isStillActive() && !isExternalEntryRoute(activeRouteAfterAnnouncement) && announcement.id !== dismissedAnnouncementId) {
      setAvailableAnnouncement(announcement);
    }
  }

  useEffect(() => {
    routeStackRef.current = routeStack;
  }, [routeStack]);

  useEffect(() => {
    personalSessionStateRef.current = personalSessionState;
  }, [personalSessionState]);

  useEffect(() => {
    void getPersonalLockStatus().then((status) => {
      setPersonalLockedUntil(status.lockedUntil);
    });
    void getPersonalBackgroundLockTimeoutMs().then((timeoutMs) => {
      personalBackgroundLockTimeoutRef.current = timeoutMs;
    });
    const unsubscribeLockStatus = subscribePersonalLockStatus((status) => {
      setPersonalLockedUntil(status.lockedUntil);
    });
    const unsubscribeTimeout = subscribePersonalBackgroundLockTimeout((nextTimeoutMs) => {
      personalBackgroundLockTimeoutRef.current = nextTimeoutMs;
    });
    return () => {
      unsubscribeLockStatus();
      unsubscribeTimeout();
    };
  }, []);

  function resumeCompanionRuntimes(): void {
    void reconcileThoughtSessions('normal').then(() => runCompanionMaintenancePass({ space: 'normal' })).catch(() => undefined);
    void coordinateDiaryRuntime({ space: 'normal' }).catch(() => undefined);
    if (personalSessionStateRef.current === 'unlocked') {
      void reconcileThoughtSessions('personal').then(() => runCompanionMaintenancePass({ allowRemoteModelForPersonal: true, space: 'personal' })).catch(() => undefined);
      void coordinateDiaryRuntime({ allowPersonal: true, space: 'personal' }).catch(() => undefined);
    }
  }

  useEffect(() => {
    let isMounted = true;

    async function initialize() {
      setInitializationError(null);
      setIsReady(false);

      try {
        await Promise.all([
          ensureAppDirectories(),
          initDatabase(),
        ]);
        void coordinateDiaryRuntime({ space: 'normal' }).catch(() => undefined);
        void aiGenerationManager.reconcileInterruptedGenerations('normal').catch(() => undefined);
        void reconcileThoughtSessions('normal').catch(() => undefined);
        void runCompanionMaintenancePass({ space: 'normal' }).catch(() => undefined);
        void cleanupOldTempFiles('personal', 0).catch((error) => {
          console.warn('Pixory personal temp startup cleanup failed.', {
            message: error instanceof Error ? error.message : 'unknown personal temp cleanup error',
          });
        });
        void cleanupDailyAppTempCache().catch((error) => {
          console.warn('Pixory temp cache cleanup failed.', {
            message: error instanceof Error ? error.message : 'unknown temp cache cleanup error',
          });
        });
        setTimeout(() => {
          InteractionManager.runAfterInteractions(() => {
            void clearExpiredTrashOnIdle('normal').catch((error) => {
              console.warn('Pixory normal trash idle cleanup failed.', {
                message: error instanceof Error ? error.message : 'unknown trash cleanup error',
              });
            });
          });
        }, 1400);

        // Guard cold-start bottom bar preload with try/catch + 600ms timeout so SQLite contention never blocks splash
        let preloadTimer: ReturnType<typeof setTimeout> | null = null;
        try {
          await Promise.race([
            preloadBottomTabBarStylePreference('normal'),
            new Promise<void>((resolve) => {
              preloadTimer = setTimeout(resolve, 600);
            }),
          ]);
        } catch {
          // Safe fallback to cached default 'ink_ribbon'
        } finally {
          if (preloadTimer !== null) {
            clearTimeout(preloadTimer);
          }
        }

        if (isMounted) {
          setIsReady(true);
        }
      } catch (error) {
        if (isMounted) {
          setIsReady(false);
          const message = error instanceof Error ? error.message : '未知错误';
          setInitializationError(message);
        }
      }
    }

    initialize();

    return () => {
      isMounted = false;
    };
  }, [initializationKey]);

  useEffect(() => {
    if (!isReady) {
      return;
    }
    const interaction = InteractionManager.runAfterInteractions(() => {
      void Font.loadAsync({
        DiaryHandwriting: MaShanZheng_400Regular,
      })
        .then(() => {
          markGalleryDisplayFontLoaded();
        })
        .catch((error) => {
          console.warn('Pixory deferred diary font load failed.', {
            message: error instanceof Error ? error.message : 'unknown diary font load error',
          });
        });
    });
    return () => interaction.cancel();
  }, [isReady]);

  useEffect(() => {
    if (!initializationError && (!isReady || (!fontsLoaded && !fontError))) {
      return;
    }
    const frame = requestAnimationFrame(() => {
      void SplashScreen.hideAsync().catch(() => undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [fontError, fontsLoaded, initializationError, isReady]);

  useEffect(() => {
    if (!isReady) {
      return;
    }

    let isMounted = true;
    void checkRemoteNotices(() => isMounted).catch(() => undefined);

    return () => {
      isMounted = false;
    };
  }, [isReady]);

  useEffect(() => {
    if (!isReady) {
      return;
    }
    let isMounted = true;
    void (async () => {
      const shareIntent = await getInitialShareIntent().catch(() => null);
      const shareRoute = resolveShareRoute(shareIntent);
      if (isMounted && shareRoute) {
        setRouteStack([shareRoute]);
        return;
      }

      const externalOpen = await getInitialExternalOpen().catch(() => null);
      if (!isMounted) {
        return;
      }
      const externalRoute = resolveExternalEntryRoute(externalOpen);
      if (externalRoute) {
        setRouteStack([externalRoute]);
      }
    })()
      .catch(() => undefined);

    return () => {
      isMounted = false;
    };
  }, [isReady]);

  useEffect(() => {
    if (!isReady) {
      return;
    }

    const subscription = addNativeIntentListener((event) => {
      if (event.kind === 'share') {
        const shareRoute = resolveShareRoute(event.shareIntent);
        if (shareRoute) {
          setRouteStack([shareRoute]);
        }
        return;
      }

      if (event.kind === 'externalOpen') {
        const externalRoute = resolveExternalEntryRoute(event.externalOpen);
        if (externalRoute) {
          setRouteStack([externalRoute]);
        }
      }
    });

    return () => subscription.remove();
  }, [isReady]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        const backgroundedAt = personalBackgroundedAtRef.current;
        const elapsedMs = backgroundedAt == null ? 0 : Date.now() - personalBackgroundedAtRef.current!;
        personalBackgroundedAtRef.current = null;
        clearPendingPersonalBackgroundLock();
        clearPendingBackgroundMemoryCacheCleanup();
        const timeoutMs = personalBackgroundLockTimeoutRef.current;
        if (personalSessionStateRef.current === 'unlocked' && timeoutMs !== -1 && elapsedMs >= timeoutMs) {
          void lockPersonalSpace('background');
          return;
        }
        void checkRemoteNotices().catch(() => undefined);
        resumeCompanionRuntimes();
        resumeColorExtractionFromBackground();
        return;
      }

      personalBackgroundedAtRef.current = Date.now();
      schedulePersonalBackgroundLock();
      void settleActiveThoughtSessions().catch(() => undefined);
      scheduleAiChatMemoryMaintenanceForRoute(routeStackRef.current[routeStackRef.current.length - 1], 'app_background');
      pauseColorExtractionForBackground();
      scheduleBackgroundMemoryCacheCleanup();
    });

    return () => {
      clearPendingPersonalBackgroundLock();
      clearPendingBackgroundMemoryCacheCleanup();
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    let isMounted = true;
    void hasPersonalPassword().then((nextValue) => {
      if (isMounted) {
        setPersonalCredentialAvailable(nextValue);
      }
    });
    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    let mounted = true;
    const handleDeepLink = async (rawUrl: string | null) => {
      if (!rawUrl || !mounted) return;
      try {
        const match = rawUrl.match(/threadId=([^&]+)/);
        if (match && match[1]) {
          const targetThreadId = decodeURIComponent(match[1]);
          const currentSpace = activeSpaceRef.current;
          let db = await initDatabase(currentSpace);
          let thread = await db.getFirstAsync<{ id: string; roleCardId: string | null; title: string; space: PixorySpace }>(
            'SELECT id, roleCardId, title, space FROM ai_threads WHERE id = ? LIMIT 1;',
            [targetThreadId]
          );

          // 跨空间健壮性兜底: 系统通知源于普通空间，若用户当前处于隐私空间，转查普通空间
          if (!thread && currentSpace !== 'normal') {
            db = await initDatabase('normal');
            thread = await db.getFirstAsync<{ id: string; roleCardId: string | null; title: string; space: PixorySpace }>(
              'SELECT id, roleCardId, title, space FROM ai_threads WHERE id = ? LIMIT 1;',
              [targetThreadId]
            );
          }

          if (thread && mounted) {
            const roleCard = thread.roleCardId
              ? await db.getFirstAsync<{ name: string; avatarUri: string | null }>(
                  'SELECT name, avatarUri FROM ai_role_cards WHERE id = ? LIMIT 1;',
                  [thread.roleCardId]
                )
              : null;
            pushRoute({
              name: 'im-chat',
              space: thread.space || 'normal',
              threadId: thread.id,
              roleCardId: thread.roleCardId || '',
              roleName: roleCard?.name || thread.title || '角色',
              roleAvatarUri: roleCard?.avatarUri || null,
            });
          }
        }
      } catch (error) {
        console.warn('Failed to handle deep link URL:', error);
      }
    };

    void Linking.getInitialURL().then(handleDeepLink);
    const subscription = Linking.addEventListener('url', (event) => void handleDeepLink(event.url));
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    if (personalSessionState !== 'unlocked' && isPersonalRoute(currentRoute)) {
      setRouteStack([INITIAL_ROUTE]);
    }
  }, [currentRoute, personalSessionState]);

  function clearPendingPersonalBackgroundLock() {
    if (backgroundLockTimerRef.current) {
      clearTimeout(backgroundLockTimerRef.current);
      backgroundLockTimerRef.current = null;
    }
  }

  function clearPendingBackgroundMemoryCacheCleanup() {
    if (backgroundMemoryCacheTimerRef.current) {
      clearTimeout(backgroundMemoryCacheTimerRef.current);
      backgroundMemoryCacheTimerRef.current = null;
    }
  }

  function scheduleBackgroundMemoryCacheCleanup() {
    clearPendingBackgroundMemoryCacheCleanup();
    backgroundMemoryCacheTimerRef.current = setTimeout(() => {
      backgroundMemoryCacheTimerRef.current = null;
      void clearImageMemoryCache().catch(reportBackgroundMemoryCacheCleanupFailure);
    }, BACKGROUND_MEMORY_CACHE_CLEAR_DELAY_MS);
  }

  function reportBackgroundMemoryCacheCleanupFailure(error: unknown) {
    console.warn('Pixory background memory cache cleanup failed.', {
      message: error instanceof Error ? error.message : 'unknown memory cache cleanup error',
    });
  }

  function schedulePersonalBackgroundLock() {
    if (personalSessionStateRef.current !== 'unlocked') {
      return;
    }

    clearPendingPersonalBackgroundLock();
    const timeoutMs = personalBackgroundLockTimeoutRef.current;
    if (timeoutMs === -1) {
      return;
    }
    if (timeoutMs === 0) {
      void lockPersonalSpace('background');
      return;
    }
    backgroundLockTimerRef.current = setTimeout(() => {
      backgroundLockTimerRef.current = null;
      if (personalSessionStateRef.current === 'unlocked') {
        void lockPersonalSpace('background');
        return;
      }
    }, timeoutMs);
  }

  async function unlockPersonalSpace(secret: string) {
    setPersonalAuthBusy(true);
    setPersonalSessionState('unlocking');
    personalSessionStateRef.current = 'unlocking';
    try {
      const result = await verifyPersonalPassword(secret);
      if (!result.ok) {
        throw new Error(result.message ?? '隐私模式验证失败。');
      }
      perfMarkPersonalUnlockStart();
      const [, db] = await Promise.all([
        ensureAppDirectories('personal'),
        initDatabase('personal'),
      ]);
      perfMarkPersonalDbReady();
      const generation = personalGenerationRef.current + 1;
      personalGenerationRef.current = generation;
      const sessionId = `${Date.now()}-${generation}`;
      const taskToken = createPersonalTaskToken(sessionId, generation);
      personalTaskTokenRef.current = taskToken;
      setRenderedTabs(new Set([currentRouteRef.current.name === 'root' ? currentRouteRef.current.tab : 'home']));
      const session: SpaceSession = {
        space: 'personal',
        sessionId,
        generation,
        db,
        taskToken,
        assertActive: () => {
          if (!taskToken.isActive() || personalGenerationRef.current !== generation) {
            throw new Error('Personal session is no longer active.');
          }
        },
      };
      setPersonalSession(session);
      setPersonalSessionState('unlocked');
      personalSessionStateRef.current = 'unlocked';
      void setPersonalRecentsBlurEnabled(true).catch(() => undefined);
      aiGenerationManager.resumeSpace('personal');
      resumePersonalCompanionMaintenance();
      resumeCompanionMemoryMaintenance('personal');
      resumeDiaryBackgroundTasks('personal');
      GlobalHeartbeatEngine.shared.setPersonalSpaceUnlocked(true);
      setPersonalUnlockVisible(false);
      setTimeout(() => {
        if (taskToken.isActive()) {
          InteractionManager.runAfterInteractions(() => {
            if (!taskToken.isActive()) {
              return;
            }
            resumeColorExtraction('personal');
            void coordinateDiaryRuntime({ allowPersonal: true, space: 'personal' }).catch(() => undefined);
            void aiGenerationManager.reconcileInterruptedGenerations('personal').catch(() => undefined);
            void reconcileThoughtSessions('personal')
              .then(() => runCompanionMaintenancePass({ allowRemoteModelForPersonal: true, space: 'personal' }))
              .catch(() => undefined);
            void clearExpiredTrashOnIdle('personal').catch((error) => {
              console.warn('Pixory personal trash idle cleanup failed.', {
                message: error instanceof Error ? error.message : 'unknown personal trash cleanup error',
              });
            });
          });
        }
      }, 4500);
    } catch (error) {
      setPersonalSessionState('locked');
      personalSessionStateRef.current = 'locked';
      throw error;
    } finally {
      setPersonalAuthBusy(false);
    }
  }

  async function setupPersonalSpace(secret: string, method: 'password' | 'pattern' = 'password') {
    setPersonalAuthBusy(true);
    try {
      if (method === 'pattern') {
        await setPersonalPattern(secret);
      } else {
        await setPersonalPassword(secret);
      }
      const newRecoveryKey = await generateAndSetRecoveryKey();
      Alert.alert(
        '请保存恢复密钥',
        `这是您找回隐私密码的唯一凭证，请务必截图或妥善保管：\n\n【 ${newRecoveryKey} 】`,
        [{ text: '我已保存' }]
      );
      
      setPersonalCredentialAvailable(true);
      await unlockPersonalSpace(secret);
    } finally {
      setPersonalAuthBusy(false);
    }
  }

  async function updatePersonalPassword(currentSecret: string, nextSecret: string, method: 'password' | 'pattern' = 'password') {
    setPersonalAuthBusy(true);
    try {
      await changePersonalPassword(currentSecret, nextSecret, method);
      setPersonalCredentialAvailable(true);
    } finally {
      setPersonalAuthBusy(false);
    }
  }

  async function resetPersonalDataFromSettings() {
    setPersonalAuthBusy(true);
    try {
      await resetPersonalSystemData();
      setPersonalCredentialAvailable(false);
      await lockPersonalSpace('manual');
    } finally {
      setPersonalAuthBusy(false);
    }
  }

  async function lockPersonalSpace(reason: PersonalLockReason) {
    clearPendingPersonalBackgroundLock();
    const st = personalSessionStateRef.current;
    if (st === 'locking' || (st === 'locked' && !personalTaskTokenRef.current)) { return; }

    setPersonalSessionState((current) => (current === 'locked' ? 'locked' : 'locking'));
    personalSessionStateRef.current = 'locking';
    suspendColorExtraction('personal');
    clearAssetListPreferencesCache('personal');
    clearLastViewedAssetId('personal');
    void setPersonalRecentsBlurEnabled(false).catch(() => undefined);
    setRenderedTabs(new Set([currentRouteRef.current.name === 'root' ? currentRouteRef.current.tab : 'home']));
    const lockingTaskToken = personalTaskTokenRef.current;
    invalidatePersonalTaskToken(lockingTaskToken);
    const runtimeResults = await Promise.allSettled([
      GlobalHeartbeatEngine.shared.suspendPersonalSpace(),
      aiGenerationManager.suspendSpace('personal'),
      suspendCompanionMaintenance('personal'),
      suspendCompanionMemoryMaintenance('personal'),
      suspendDiaryBackgroundTasks('personal'),
      waitForPersonalTasks(lockingTaskToken),
    ]);
    for (const runtimeResult of runtimeResults) {
      if (runtimeResult.status === 'rejected') {
        console.warn('Pixory personal runtime suspension failed.', {
          message: runtimeResult.reason instanceof Error ? runtimeResult.reason.message : 'unknown runtime suspension error',
        });
      }
    }
    personalTaskTokenRef.current = null;
    personalGenerationRef.current += 1;
    setPersonalSession(null);
    setPersonalUnlockVisible(false);
    clearThreadMessagePrefetch('personal');

    const cleanupResults = await Promise.allSettled([
      clearPersonalMediaReaderSessions(),
      clearPersonalImageCache(),
      clearPersonalImagePaletteCache(),
      clearGalleryHeroTargetsBySpace('personal'),
      cleanupOldTempFiles('personal', 0),
      resetDatabaseSpaceCache('personal'),
    ]);
    clearPagedScreenCache(isPersonalScopedCacheKey);
    clearScreenLoadCache(isPersonalScopedCacheKey);
    clearAiHomeMemoryCache('personal');
    clearCachedRoleCards('personal');
    clearSpaceStorageSnapshotCache('personal');
    clearFastMediaBytesCache('personal');
    clearAllPersonalSessionCaches();
    for (const cleanupResult of cleanupResults) {
      if (cleanupResult.status === 'rejected') {
        console.warn('Pixory personal lock cleanup failed.', {
          message: cleanupResult.reason instanceof Error ? cleanupResult.reason.message : 'unknown cleanup error',
        });
      }
    }

    setPersonalSessionState('locked');
    personalSessionStateRef.current = 'locked';
    // Only bump personal refresh token; keep normal space token untouched so returning to normal is an instant cache hit.
    bumpLibraryRefreshToken('personal');
  }

  function pushRoute(route: AppRoute) {
    if (route.name === 'ai-chat') {
      const targetThreadId = route.threadId === FILE_TRANSFER_THREAD_ID ? FILE_TRANSFER_THREAD_ID : route.threadId;
      if (targetThreadId) {
        prefetchThreadMessages(route.space, targetThreadId);
      }
      scheduleAiChatMemoryMaintenanceForRoute(routeStackRef.current[routeStackRef.current.length - 1], 'leave_chat');
      const nextRoute: AppRoute =
        route.threadId === FILE_TRANSFER_THREAD_ID
          ? buildFileTransferRoute(route.space, route.searchTargetMessageId, route.searchTargetKey)
          : prepareAiChatRouteForPush(route);
      setRouteStack((current) => [...current, nextRoute]);
      return;
    }
    if (route.name === 'file-transfer') {
      prefetchThreadMessages(route.space, FILE_TRANSFER_THREAD_ID);
    }
    setRouteStack((current) => [...current, route]);
  }

  function openAiChatRoute(route: Extract<AppRoute, { name: 'ai-chat' }>) {
    const isFileTransferTarget = route.threadId === FILE_TRANSFER_THREAD_ID;
    const prefetchTargetId = isFileTransferTarget ? FILE_TRANSFER_THREAD_ID : route.threadId;
    if (prefetchTargetId) {
      prefetchThreadMessages(route.space, prefetchTargetId);
    }
    scheduleAiChatMemoryMaintenanceForRoute(routeStackRef.current[routeStackRef.current.length - 1], 'leave_chat');
    const nextRoute: Extract<AppRoute, { name: 'ai-chat' | 'file-transfer' }> = isFileTransferTarget
      ? buildFileTransferRoute(route.space, route.searchTargetMessageId, route.searchTargetKey)
      : prepareAiChatRouteForPush(route);
    setRouteStack((current) => {
      const currentRoute = current[current.length - 1];
      if (currentRoute?.name === 'ai-chat' || currentRoute?.name === 'file-transfer') {
        return [...current.slice(0, -1), nextRoute];
      }
      if (currentRoute?.name === 'ai-history') {
        const previousRoute = current[current.length - 2];
        if (previousRoute?.name === 'ai-chat' || previousRoute?.name === 'file-transfer') {
          return [...current.slice(0, -2), nextRoute];
        }
        return [...current.slice(0, -1), nextRoute];
      }
      return [...current, nextRoute];
    });
  }

  function openNewAiChat(space: PixorySpace) {
    const top = routeStackRef.current[routeStackRef.current.length - 1];
    const routeKey = top?.name === 'ai-chat' && getCachedAiSidebarStyleMode() === 'push_scale' ? top.routeKey : undefined;
    openAiChatRoute({
      name: 'ai-chat',
      composerEntranceReason: 'new_chat',
      contextTitle: '普通聊天',
      contextType: 'normal',
      routeKey,
      space,
    });
  }

  async function startChatWithRoleCard(space: PixorySpace, roleCardId: string) {
    scheduleAiChatMemoryMaintenanceForRoute(routeStackRef.current[routeStackRef.current.length - 1], 'leave_chat');
    const thread = await createNormalThreadFromRoleCard({ roleCardId, space });
    replaceAiChatFlowWithRoute({
      name: 'ai-chat',
      contextTitle: thread.title,
      contextType: 'normal',
      space,
      threadId: thread.id,
    });
  }

  function popRoute() {
    const current = routeStackRef.current;
    if (current.length > 1) {
      const closingRoute = current[current.length - 1];
      const previousRoute = current[current.length - 2];
      if (
        closingRoute.name === 'ip-detail' &&
        previousRoute?.name === 'root' &&
        previousRoute.tab === 'home'
      ) {
        triggerReverseIpHeroTransition(closingRoute.space, closingRoute.ipId);
      }
      perfMarkBackNavStart(closingRoute.name);
      scheduleAiChatMemoryMaintenanceForRoute(closingRoute, 'leave_chat');
    }
    setRouteStack((currentStack) => (currentStack.length > 1 ? popRouteStack(currentStack) : currentStack));
  }

  function closeDeletedAiThread(threadId?: string) {
    setRouteStack((current) => {
      const next = current.slice(0, -1);
      const previousRoute = next[next.length - 1];
      if (threadId && previousRoute?.name === 'ai-chat' && previousRoute.threadId === threadId) {
        return next.length > 1 ? next.slice(0, -1) : [INITIAL_ROUTE];
      }
      return next.length > 0 ? next : [INITIAL_ROUTE];
    });
  }

  function exitExternalEntry() {
    if (Platform.OS === 'android') {
      BackHandler.exitApp();
      return;
    }
    setRouteStack([INITIAL_ROUTE]);
  }

  function exitShareEntry() {
    if (Platform.OS === 'android') {
      void finishNativeShareActivity().catch(() => BackHandler.exitApp());
      return;
    }
    setRouteStack([INITIAL_ROUTE]);
  }

  useEffect(() => {
    if (Platform.OS !== 'android') {
      return undefined;
    }

    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      const current = routeStackRef.current;
      let nextRouteStack: AppRoute[] | null = null;

      if (current.length > 1) {
        nextRouteStack = popRouteStack(current);
      } else {
        const [rootRoute] = current;
        if (rootRoute && isExternalEntryRoute(rootRoute)) {
          BackHandler.exitApp();
          return true;
        }
        if (rootRoute?.name === 'root' && rootRoute.tab !== 'home') {
          nextRouteStack = [INITIAL_ROUTE];
        } else if (rootRoute?.name !== 'root') {
          nextRouteStack = [INITIAL_ROUTE];
        }
      }

      if (!nextRouteStack) {
        return false;
      }

      const closingRoute = current[current.length - 1];
      const previousRoute = current.length > 1 ? current[current.length - 2] : null;
      if (
        closingRoute.name === 'ip-detail' &&
        previousRoute?.name === 'root' &&
        previousRoute.tab === 'home'
      ) {
        triggerReverseIpHeroTransition(closingRoute.space, closingRoute.ipId);
      }
      perfMarkBackNavStart(closingRoute.name);
      scheduleAiChatMemoryMaintenanceForRoute(closingRoute, 'leave_chat');
      routeStackRef.current = nextRouteStack;
      setRouteStack(nextRouteStack);
      return true;
    });

    return () => subscription.remove();
  }, []);

  function popAndRefresh() {
    const closing = routeStackRef.current[routeStackRef.current.length - 1];
    const targetSpace = closing && 'space' in closing ? closing.space : activeSpaceRef.current;
    bumpLibraryRefreshToken(targetSpace);
    popRoute();
  }

  function refreshLibrary(space?: PixorySpace) {
    const targetSpace: PixorySpace =
      space === 'normal' || space === 'personal' ? space : activeSpaceRef.current;
    bumpLibraryRefreshToken(targetSpace);
    markAiThreadsMutated(targetSpace);
  }

  function refreshAllSpacesLibrary() {
    bumpLibraryRefreshToken('both');
    setAiHomeRefreshToken((current) => current + 1);
  }

  const viewerActionsRef = useRef({
    pushRoute,
    openImageDetail,
    openSimilarViewerSession,
    openAiChatWithImages,
    popRoute,
  });
  viewerActionsRef.current = {
    pushRoute,
    openImageDetail,
    openSimilarViewerSession,
    openAiChatWithImages,
    popRoute,
  };
  const viewerSpaceRef = useRef<PixorySpace>(activeSpace);
  const viewerContextRef = useRef<ImageViewerContext | undefined>(undefined);
  if (currentRoute.name === 'image-viewer') {
    viewerSpaceRef.current = currentRoute.space;
    viewerContextRef.current = currentRoute.context;
  }

  const handleViewerBack = useCallback(() => {
    viewerActionsRef.current.popRoute();
  }, []);

  const handleViewerExploreColor = useCallback((hueBucket: ImageColorHueBucket, ipId?: number) => {
    const targetSpace = viewerSpaceRef.current;
    if (ipId) {
      viewerActionsRef.current.pushRoute({
        name: 'all-images',
        ipId,
        space: targetSpace,
        initialHueBucket: hueBucket,
        initialIncludeSecondaryPalette: true,
      });
    } else {
      viewerActionsRef.current.pushRoute({
        name: 'global-assets',
        space: targetSpace,
        initialHueBucket: hueBucket,
        initialIncludeSecondaryPalette: true,
      });
    }
  }, []);

  const handleViewerExploreSimilar = useCallback(
    (
      seedImage: ImageListItem,
      scope?: 'ip' | 'global',
      options?: {
        similarityMode?: VisualSimilarityMode;
        paletteToneVariant?: PaletteToneVariant;
      },
    ) => {
      const targetSpace = viewerSpaceRef.current;
      if (scope === 'global') {
        viewerActionsRef.current.pushRoute({
          name: 'global-assets',
          space: targetSpace,
          initialSimilarSeedImage: seedImage,
          initialSimilarityMode: options?.similarityMode,
          initialPaletteToneVariant: options?.paletteToneVariant,
        });
      } else {
        viewerActionsRef.current.pushRoute({
          name: 'all-images',
          ipId: seedImage.ipId,
          space: targetSpace,
          initialSimilarSeedImage: seedImage,
          initialSimilarityMode: options?.similarityMode,
          initialPaletteToneVariant: options?.paletteToneVariant,
        });
      }
    },
    [],
  );

  const handleViewerExploreRecipe = useCallback((swatches: PaletteSwatch[], ipId?: number) => {
    const targetSpace = viewerSpaceRef.current;
    if (ipId) {
      viewerActionsRef.current.pushRoute({
        name: 'all-images',
        ipId,
        space: targetSpace,
        initialRecipeSwatches: swatches,
      });
    } else {
      viewerActionsRef.current.pushRoute({
        name: 'global-assets',
        space: targetSpace,
        initialRecipeSwatches: swatches,
      });
    }
  }, []);

  const handleViewerOpenDetail = useCallback((imageId: number) => {
    viewerActionsRef.current.openImageDetail(imageId, viewerContextRef.current);
  }, []);

  const handleViewerOpenGroup = useCallback((ipId: number, groupId: number) => {
    viewerActionsRef.current.pushRoute({ name: 'group-images', ipId, groupId, space: viewerSpaceRef.current });
  }, []);

  const handleViewerOpenIp = useCallback((ipId: number) => {
    viewerActionsRef.current.pushRoute({ name: 'ip-detail', ipId, space: viewerSpaceRef.current });
  }, []);

  const handleViewerOpenSimilarSession = useCallback((targetImageId: number, similarIds: number[], label?: string) => {
    viewerActionsRef.current.openSimilarViewerSession(targetImageId, similarIds, viewerSpaceRef.current, label);
  }, []);

  const handleViewerOpenTag = useCallback((tagId: number) => {
    viewerActionsRef.current.pushRoute({ name: 'tag-result', tagId, space: viewerSpaceRef.current });
  }, []);

  const handleViewerRefreshed = useCallback(() => {
    bumpLibraryRefreshToken(viewerSpaceRef.current);
  }, [bumpLibraryRefreshToken]);

  const handleViewerSendToAi = useCallback((image: ImageListItem) => {
    viewerActionsRef.current.openAiChatWithImages(viewerSpaceRef.current, [image]);
  }, []);

  function resetHome(filter: IpLibraryFilter = 'all') {
    tabSwitchSourceRef.current = 'tap';
    rootPagerTargetIndexSV.value = 0;
    globalScrollOffset.value = withSpring(0, ROOT_PAGER_SPRING);
    setRouteStack([{ name: 'root', tab: 'home', initialFilter: filter }]);
  }

  const switchRootTab = useCallback(
    (tab: RootTabKey, source: 'tap' | 'swipe' = 'tap') => {
      tabSwitchSourceRef.current = source;
      const targetIndex = ROOT_TABS.indexOf(tab);
      if (source === 'tap' && targetIndex >= 0) {
        perfMarkTabSwitchStart(tab);
        rootPagerTargetIndexSV.value = targetIndex;
        globalScrollOffset.value = withSpring(-targetIndex * swRef.current, ROOT_PAGER_SPRING);
        perfMarkTabSwitchPagerStart(tab);
      }
      startTransition(() => {
        setRouteStack([{ name: 'root', tab }]);
        if (!renderedTabsRef.current.has(tab)) {
          setRenderedTabs((prev) => {
            if (prev.has(tab)) return prev;
            const next = new Set(prev);
            next.add(tab);
            return next;
          });
        }
      });
    },
    [globalScrollOffset, rootPagerTargetIndexSV],
  );

  function openImageViewer(
    imageId: number,
    context: ImageViewerContext,
    heroOriginRect?: HeroSourceRect | null,
    heroScopeKey?: string,
    initialImage?: ImageListItem | null,
  ) {
    const top = routeStackRef.current[routeStackRef.current.length - 1];
    if (top?.name === 'image-viewer' && top.imageId === imageId && top.space === context.space) {
      return;
    }
    pushRoute({
      name: 'image-viewer',
      imageId,
      space: context.space,
      context,
      heroOriginRect,
      heroScopeKey,
      initialImage: initialImage ?? null,
      sessionMode: 'primary',
      routeKey: `viewer-primary-${Date.now()}-${imageId}`,
    });
  }

  function openSimilarViewerSession(
    imageId: number,
    imageIds: number[],
    space: PixorySpace,
    label?: string,
  ) {
    const similarRoute: AppRoute = {
      name: 'image-viewer',
      imageId,
      space,
      context: {
        type: 'image-scope',
        imageIds,
        label: label ?? '同频视觉',
        space,
      },
      heroOriginRect: null,
      heroScopeKey: undefined,
      sessionMode: 'similar',
      sessionLabel: label ?? '同频视觉',
      routeKey: `viewer-similar-${Date.now()}-${imageId}`,
    };
    const top = routeStackRef.current[routeStackRef.current.length - 1];
    // Cap similar sub-session depth strictly at 1 to prevent unbounded full-screen viewer stacking / OOM.
    if (top?.name === 'image-viewer' && top.sessionMode === 'similar') {
      replaceCurrentRoute(similarRoute);
      return;
    }
    pushRoute(similarRoute);
  }

  function openAiChatWithImages(space: PixorySpace, images: ImageListItem[], ipId?: number) {
    const attachments = toAiComposerAttachments(images);
    if (attachments.length === 0) {
      return;
    }
    const inferredIpIds = [...new Set(images.map((item) => item.ipId).filter((id): id is number => id != null))];
    const resolvedIpId = ipId ?? (inferredIpIds.length === 1 ? inferredIpIds[0] : undefined);
    openAiChatRoute({
      name: 'ai-chat',
      space,
      contextType: resolvedIpId ? 'ip' : 'normal',
      ipId: resolvedIpId,
      initialAttachments: attachments,
      composerEntranceReason: 'open_thread',
    });
  }

  function openImageDetail(imageId: number, context?: ImageViewerContext) {
    const routeSpace = context?.space ?? activeSpace;
    const initialTop = routeStackRef.current[routeStackRef.current.length - 1];
    if (
      (initialTop?.name === 'image-detail' && initialTop.imageId === imageId && initialTop.space === routeSpace) ||
      (initialTop?.name === 'video-player' && initialTop.videoId === imageId && initialTop.space === routeSpace)
    ) {
      return;
    }
    void runWithDatabaseSpace(routeSpace, (db) => imageRepository.findById(db, imageId, { includeDeleted: true, mediaType: 'all' }))
      .then((asset) => {
        const currentTop = routeStackRef.current[routeStackRef.current.length - 1];
        if (asset?.mediaType === 'video') {
          if (currentTop?.name === 'video-player' && currentTop.videoId === imageId && currentTop.space === routeSpace) {
            return;
          }
          pushRoute({ name: 'video-player', videoId: imageId, space: routeSpace });
          return;
        }
        if (currentTop?.name === 'image-detail' && currentTop.imageId === imageId && currentTop.space === routeSpace) {
          return;
        }
        pushRoute({ name: 'image-detail', imageId, space: routeSpace, context });
      })
      .catch(() => {
        const currentTop = routeStackRef.current[routeStackRef.current.length - 1];
        if (currentTop?.name === 'image-detail' && currentTop.imageId === imageId && currentTop.space === routeSpace) {
          return;
        }
        pushRoute({ name: 'image-detail', imageId, space: routeSpace, context });
      });
  }

  function openTrashMedia(imageId: number, space: PixorySpace, trashIpId?: number | null) {
    const trashViewerRequest = trashIpId != null
      ? { deletedOnly: true, ipId: trashIpId }
      : { deletedOnly: true, excludeDeletedIpAssets: true };
    void runWithDatabaseSpace(space, (db) => imageRepository.findById(db, imageId, { includeDeleted: true, mediaType: 'all' }))
      .then((asset) => {
        if (asset?.mediaType === 'video') {
          const currentTop = routeStackRef.current[routeStackRef.current.length - 1];
          if (currentTop?.name === 'video-player' && currentTop.videoId === imageId && currentTop.space === space) {
            return;
          }
          pushRoute({ name: 'video-player', videoId: imageId, space });
          return;
        }
        openImageViewer(imageId, { type: 'media-query', space, request: trashViewerRequest });
      })
      .catch(() => {
        openImageViewer(imageId, { type: 'media-query', space, request: trashViewerRequest });
      });
  }

  function replaceCurrentRoute(route: AppRoute) {
    if (route.name === 'ai-chat' && route.threadId === FILE_TRANSFER_THREAD_ID) {
      prefetchThreadMessages(route.space, FILE_TRANSFER_THREAD_ID);
      const transferRoute = buildFileTransferRoute(route.space, route.searchTargetMessageId, route.searchTargetKey);
      setRouteStack((current) => [...current.slice(0, -1), transferRoute]);
      return;
    }
    if (route.name === 'ai-chat' && route.threadId) {
      prefetchThreadMessages(route.space, route.threadId);
    }
    if (route.name === 'file-transfer') {
      prefetchThreadMessages(route.space, FILE_TRANSFER_THREAD_ID);
    }
    setRouteStack((current) => {
      const previousRoute = current[current.length - 1];
      const nextRoute = route.name === 'ai-chat' ? prepareAiChatRouteForReplace(route, previousRoute) : route;
      return [...current.slice(0, -1), nextRoute];
    });
  }

  function replaceAiChatFlowWithRoute(route: Extract<AppRoute, { name: 'ai-chat' }>) {
    if (route.threadId) {
      prefetchThreadMessages(route.space, route.threadId);
    }
    const nextRoute = prepareAiChatRouteForPush(route);
    setRouteStack((current) => {
      const stableRoutes = current.filter((entry) => ![
        'ai-chat',
        'ai-role-library',
        'ai-role-card-detail',
        'ai-role-card-editor',
      ].includes(entry.name));
      return [...(stableRoutes.length ? stableRoutes : [INITIAL_ROUTE]), nextRoute];
    });
  }

  async function applyRoleToCurrentThread(space: PixorySpace, threadId: string | undefined, roleCardId: string) {
    if (!threadId) {
      throw new Error('未找到当前会话，无法应用角色。');
    }
    const updated = await applyRoleCardToThread({ roleCardId, space, threadId });
    if (!updated) {
      throw new Error('当前会话不存在或已被删除。');
    }
    setRouteStack((current) => {
      const next = [...current];
      while (next.length > 1) {
        const top = next[next.length - 1];
        if (!['ai-role-library', 'ai-role-card-detail', 'ai-role-card-editor'].includes(top.name)) {
          break;
        }
        next.pop();
      }
      return next.length ? next : [INITIAL_ROUTE];
    });
  }

  function updateCurrentAiChatRoute(patch: Partial<Extract<AppRoute, { name: 'ai-chat' }>>, expectedRouteKey?: string) {
    setRouteStack((current) => {
      const currentRoute = current[current.length - 1];
      if (currentRoute?.name !== 'ai-chat') {
        return current;
      }
      if (expectedRouteKey && currentRoute.routeKey !== expectedRouteKey) {
        return current;
      }
      const nextRoute = prepareAiChatRouteForReplace({ ...currentRoute, ...patch }, currentRoute);
      return [...current.slice(0, -1), nextRoute];
    });
  }

  function openAvailableUpdate() {
    const downloadUrl = availableUpdate?.downloadUrl;
    setAvailableUpdate(null);
    if (!downloadUrl) {
      return;
    }

    void Linking.openURL(downloadUrl).catch((error) => {
      console.warn('Pixory update link open failed.', {
        message: error instanceof Error ? error.message : 'unknown link error',
      });
    });
  }

  function skipAvailableUpdate() {
    const update = availableUpdate;
    setAvailableUpdate(null);
    if (!update) {
      return;
    }

    void runWithDatabaseSpace('normal', (db) => settingsRepository.setSkippedUpdateVersionKey(db, getUpdateVersionKey(update))).catch((error) => {
      console.warn('Pixory update skip save failed.', {
        message: error instanceof Error ? error.message : 'unknown update skip error',
      });
    });
  }

  async function handleExportRole() {
    try {
      const cards = await listRoleCards(activeSpace);
      if (!cards.length) {
        Alert.alert('提示', '当前空间暂无角色卡可供导出。');
        return;
      }
      if (cards.length === 1) {
        const card = cards[0];
        Alert.alert('导出角色卡', `确定要导出角色【${card.name}】吗？`, [
          { text: '取消', style: 'cancel' },
          {
            text: '导出',
            onPress: async () => {
              try {
                await exportRoleContinuityPackage({
                  space: activeSpace,
                  roleCardId: card.id,
                  includeMarkdown: true,
                });
                Alert.alert('导出成功', `已将【${card.name}】导出至系统目录。`);
              } catch (e: unknown) {
                Alert.alert('导出失败', e instanceof Error ? e.message : '导出过程出现异常');
              }
            },
          },
        ]);
        return;
      }
      Alert.alert(
        '导出角色卡',
        '请选择要导出的角色：',
        [
          ...cards.slice(0, 6).map((c) => ({
            text: c.name,
            onPress: async () => {
              try {
                await exportRoleContinuityPackage({
                  space: activeSpace,
                  roleCardId: c.id,
                  includeMarkdown: true,
                });
                Alert.alert('导出成功', `已将【${c.name}】导出至系统目录。`);
              } catch (e: unknown) {
                Alert.alert('导出失败', e instanceof Error ? e.message : '导出过程出现异常');
              }
            },
          })),
          { text: '取消', style: 'cancel' },
        ]
      );
    } catch (e: unknown) {
      Alert.alert('导出失败', e instanceof Error ? e.message : '读取角色卡失败');
    }
  }

  function dismissAvailableAnnouncement() {
    const announcement = availableAnnouncement;
    setAvailableAnnouncement(null);
    if (!announcement) {
      return;
    }

    void runWithDatabaseSpace('normal', (db) => settingsRepository.setDismissedAnnouncementId(db, announcement.id)).catch((error) => {
      console.warn('Pixory announcement dismiss save failed.', {
        message: error instanceof Error ? error.message : 'unknown announcement dismiss error',
      });
    });
  }

  const rootActionsRef = useRef({
    pushRoute,
    openImageViewer,
    openImageDetail,
    openAiChatRoute,
    openAiChatWithImages,
    refreshLibrary,
    startChatWithRoleCard,
    handleExportRole,
    lockPersonalSpace,
    switchRootTab,
  });
  rootActionsRef.current = {
    pushRoute,
    openImageViewer,
    openImageDetail,
    openAiChatRoute,
    openAiChatWithImages,
    refreshLibrary,
    startChatWithRoleCard,
    handleExportRole,
    lockPersonalSpace,
    switchRootTab,
  };

  // Stable callbacks for all 5 memoized root tab screens (prevents React.memo invalidation on tab switch / route push)
  const handleRootCreateIp = useCallback(() => rootActionsRef.current.pushRoute({ name: 'create-ip', space: activeSpaceRef.current }), []);
  const handleRootOpenGlobalAssets = useCallback(() => rootActionsRef.current.pushRoute({ name: 'global-assets', space: activeSpaceRef.current }), []);
  const handleRootOpenGlobalSearch = useCallback(() => {
    rootActionsRef.current.pushRoute({ name: 'global-search', query: '', space: activeSpaceRef.current });
  }, []);
  const handleRootOpenNeedsOrganizing = useCallback(() => rootActionsRef.current.pushRoute({ name: 'quick-organize', space: activeSpaceRef.current }), []);
  const handleRootImportIp = useCallback((ipId: number) => rootActionsRef.current.pushRoute({ name: 'import-images', ipId, space: activeSpaceRef.current }), []);
  const handleRootEditIp = useCallback((ipId: number) => rootActionsRef.current.pushRoute({ name: 'edit-ip', ipId, space: activeSpaceRef.current }), []);
  const handleRootOpenIp = useCallback((ipId: number) => rootActionsRef.current.pushRoute({ name: 'ip-detail', ipId, space: activeSpaceRef.current }), []);
  const handleRootOpenImage = useCallback(
    (
      imageId: number,
      context: ImageViewerContext,
      heroOriginRect?: HeroSourceRect | null,
      heroScopeKey?: string,
      initialImage?: ImageListItem | null,
    ) => rootActionsRef.current.openImageViewer(imageId, context, heroOriginRect, heroScopeKey, initialImage),
    [],
  );
  const handleRootOpenImageDetail = useCallback(
    (imageId: number, context?: ImageViewerContext) => rootActionsRef.current.openImageDetail(imageId, context),
    [],
  );
  const handleRootStartChatWithIp = useCallback(
    (ipId: number, ipName: string) =>
      rootActionsRef.current.pushRoute({
        name: 'ai-chat',
        contextTitle: ipName,
        contextType: 'ip',
        includeIpDocuments: true,
        ipId,
        space: activeSpaceRef.current,
      }),
    [],
  );
  const handleRootRefreshLibrary = useCallback(() => rootActionsRef.current.refreshLibrary(activeSpaceRef.current), []);
  const handleRootCreateGroup = useCallback((ipId?: number) => rootActionsRef.current.pushRoute({ name: 'create-group', ipId, space: activeSpaceRef.current }), []);
  const handleRootOpenGroupCoverPicker = useCallback((ipId: number, groupId: number) => rootActionsRef.current.pushRoute({ name: 'group-cover-picker', ipId, groupId, space: activeSpaceRef.current }), []);
  const handleRootEditGroup = useCallback((ipId: number, groupId: number) => rootActionsRef.current.pushRoute({ name: 'edit-group', ipId, groupId, space: activeSpaceRef.current }), []);
  const handleRootImportImagesToGroup = useCallback((ipId: number, groupId: number) => rootActionsRef.current.pushRoute({ name: 'import-images', ipId, groupId, initialMediaPicker: 'images', space: activeSpaceRef.current }), []);
  const handleRootImportVideosToGroup = useCallback((ipId: number, groupId: number) => rootActionsRef.current.pushRoute({ name: 'import-images', ipId, groupId, initialMediaPicker: 'videos', space: activeSpaceRef.current }), []);
  const handleRootOpenGroup = useCallback((ipId: number, groupId: number) => rootActionsRef.current.pushRoute({ name: 'group-images', ipId, groupId, space: activeSpaceRef.current }), []);
  const handleRootOpenTag = useCallback((tagId: number) => rootActionsRef.current.pushRoute({ name: 'tag-result', tagId, space: activeSpaceRef.current }), []);
  const handleRootSendToAi = useCallback((images: ImageListItem[]) => rootActionsRef.current.openAiChatWithImages(activeSpaceRef.current, images), []);
  const handleRootCreateRoleIm = useCallback(() => rootActionsRef.current.pushRoute({ name: 'ai-role-card-editor', space: activeSpaceRef.current, origin: 'im' }), []);
  const handleRootImportRoleIm = useCallback(() => rootActionsRef.current.pushRoute({ name: 'ai-role-card-editor', space: activeSpaceRef.current, autoImport: true, origin: 'im' }), []);
  const handleRootOpenImChat = useCallback(async (thread: { roleCardId: string; title: string; avatarUri?: string | null }) => {
    try {
      const targetSpace = activeSpaceRef.current;
      const effective = await getOrCreateImThread(targetSpace, thread.roleCardId, {
        defaultTitle: thread.title,
      });
      rootActionsRef.current.pushRoute({
        name: 'im-chat',
        space: targetSpace,
        threadId: effective.id,
        roleCardId: thread.roleCardId,
        roleName: thread.title,
        roleAvatarUri: effective.avatarUri ?? thread.avatarUri,
      });
    } catch {
      // Ignore failed launch so the drawer/list stays responsive without an unhandled promise rejection.
    }
  }, []);
  const handleRootOpenRoleLibrary = useCallback(() => rootActionsRef.current.pushRoute({ name: 'ai-role-library', space: activeSpaceRef.current }), []);
  const handleRootOpenRoleCardDetail = useCallback((roleCardId: string) => rootActionsRef.current.pushRoute({ name: 'ai-role-card-detail', roleCardId, space: activeSpaceRef.current }), []);
  const handleRootOpenGlobalMaterials = useCallback(() => rootActionsRef.current.pushRoute({ name: 'ai-material-list', space: activeSpaceRef.current }), []);
  const handleRootOpenHistory = useCallback(() => rootActionsRef.current.pushRoute({ name: 'ai-history', space: activeSpaceRef.current }), []);
  const handleRootOpenAiSearch = useCallback(() => rootActionsRef.current.pushRoute({ name: 'global-search', space: activeSpaceRef.current }), []);
  const handleRootOpenIpChatPicker = useCallback(() => rootActionsRef.current.pushRoute({ name: 'ai-ip-picker', space: activeSpaceRef.current }), []);
  const handleRootOpenKnowledgeBase = useCallback(() => rootActionsRef.current.pushRoute({ name: 'ai-knowledge-base', space: activeSpaceRef.current }), []);
  const handleRootOpenProviderSettings = useCallback(() => rootActionsRef.current.pushRoute({ name: 'ai-provider-settings', space: activeSpaceRef.current }), []);
  const handleRootOpenAiThread = useCallback(
    (thread: { id: string; title: string; contextType: 'normal' | 'ip' | 'knowledge_base'; includeIpDocuments: boolean; boundIpId?: number | null; boundKnowledgeBaseId?: string | null }) =>
      rootActionsRef.current.openAiChatRoute({
        name: 'ai-chat',
        composerEntranceReason: 'open_thread',
        contextTitle: thread.title,
        contextType: thread.contextType,
        includeIpDocuments: thread.includeIpDocuments,
        ipId: thread.boundIpId ?? undefined,
        knowledgeBaseId: thread.boundKnowledgeBaseId ?? undefined,
        space: activeSpaceRef.current,
        threadId: thread.id,
      }),
    [],
  );
  const handleRootStartNormalChat = useCallback(
    () =>
      rootActionsRef.current.pushRoute({
        name: 'ai-chat',
        contextTitle: '普通聊天',
        contextType: 'normal',
        space: activeSpaceRef.current,
      }),
    [],
  );
  const handleRootStartChatWithRole = useCallback((roleCardId: string) => rootActionsRef.current.startChatWithRoleCard(activeSpaceRef.current, roleCardId), []);
  const handleRootCreateRoleAi = useCallback(() => rootActionsRef.current.pushRoute({ name: 'ai-role-card-editor', space: activeSpaceRef.current, origin: 'ai' }), []);
  const handleRootImportRoleAi = useCallback(() => rootActionsRef.current.pushRoute({ name: 'ai-role-card-editor', space: activeSpaceRef.current, autoImport: true, origin: 'ai' }), []);
  const handleRootExportRole = useCallback(() => {
    void rootActionsRef.current.handleExportRole();
  }, []);
  const handleRootOpenFavorites = useCallback(() => rootActionsRef.current.pushRoute({ name: 'favorites', space: activeSpaceRef.current }), []);
  const handleRootOpenBackup = useCallback(() => rootActionsRef.current.pushRoute({ name: 'backup', space: activeSpaceRef.current }), []);
  const handleRootOpenDuplicateReview = useCallback(() => rootActionsRef.current.pushRoute({ name: 'duplicate-review', space: activeSpaceRef.current }), []);
  const handleRootOpenAbout = useCallback(() => rootActionsRef.current.pushRoute({ name: 'about', space: activeSpaceRef.current }), []);
  const handleRootOpenSettings = useCallback(() => rootActionsRef.current.pushRoute({ name: 'settings', space: activeSpaceRef.current }), []);
  const handleRootOpenProfileInfo = useCallback(() => rootActionsRef.current.pushRoute({ name: 'profile-info-settings', space: activeSpaceRef.current }), []);
  const handleRootOpenChatAppearance = useCallback(() => rootActionsRef.current.pushRoute({ name: 'chat-appearance-settings', space: activeSpaceRef.current }), []);
  const handleRootOpenStorageUsage = useCallback(() => rootActionsRef.current.pushRoute({ name: 'storage-usage', space: activeSpaceRef.current }), []);
  const handleRootRequestPersonalUnlock = useCallback(() => setPersonalUnlockVisible(true), []);
  const handleRootLockPersonalSpace = useCallback(() => {
    void rootActionsRef.current.lockPersonalSpace('manual');
  }, []);
  const handleRootOpenRecentViewed = useCallback(() => rootActionsRef.current.pushRoute({ name: 'recent-viewed', space: activeSpaceRef.current }), []);
  const handleRootOpenTrash = useCallback(() => rootActionsRef.current.pushRoute({ name: 'trash', space: activeSpaceRef.current }), []);
  const handleRootPagerChange = useCallback((index: number) => {
    const tab = ROOT_TABS[index];
    const base = routeStackRef.current[0];
    if (tab && (base?.name !== 'root' || base.tab !== tab)) {
      rootActionsRef.current.switchRootTab(tab, 'swipe');
    }
  }, []);
  const rootPageStyle = useMemo(() => ({ width: sw, flex: 1 }), [sw]);

  if (!isReady || (!fontsLoaded && !fontError)) {
    return (
      <SafeAreaProvider>
        <View style={styles.startupFallback}>
          {initializationError ? (
            <View style={styles.stateCard}>
              <Text style={styles.title}>Pixory</Text>
              <Text style={styles.message}>初始化失败：{initializationError}</Text>
              <PrimaryButton label="重新初始化" onPress={() => setInitializationKey((current) => current + 1)} variant="outline" />
              <PrimaryButton
                label={checkingFixUpdate ? '正在检查修复更新…' : '检查修复更新'}
                onPress={() => { void handleCheckFixUpdate(); }}
                variant="outline"
                disabled={checkingFixUpdate}
              />
            </View>
          ) : null}
          <StatusBar style="light" />
        </View>
      </SafeAreaProvider>
    );
  }

  const rootFooter = undefined;

  // The base route is always routeStack[0]. It's a 'root' route except in
  // external-entry flows (share, archive) which replace the entire stack.
  const baseRoute = routeStack[0];
  const baseRootRoute = baseRoute?.name === 'root'
    ? (baseRoute as Extract<AppRoute, { name: 'root' }>)
    : null;

  // Always-mounted root tab pager. Stays alive while overlay screens are shown
  // on top, eliminating the mount/unmount flash on every back-navigation.
  const rootTabContent = baseRootRoute ? (
    <FloatingFooterProvider space={activeSpace}>
      <StrictPager
        activeIndex={baseRootRoute.tab ? ROOT_TABS.indexOf(baseRootRoute.tab) : 0}
        enabled={!isImSecondFloorActive && !isOrganizeSelectionActive}
        onChange={handleRootPagerChange}
        pageWidth={sw}
        scrollOffset={globalScrollOffset}
        targetIndexSV={rootPagerTargetIndexSV}
      >
        <View style={rootPageStyle}>
          {renderedTabs.has('home') ? (
            <HomeLibraryScreen
              initialFilter={baseRootRoute.initialFilter ?? 'all'}
              isActive={currentTab === 'home'}
              onCreateIp={handleRootCreateIp}
              onOpenGlobalAssets={handleRootOpenGlobalAssets}
              onOpenGlobalSearch={handleRootOpenGlobalSearch}
              onOpenNeedsOrganizing={handleRootOpenNeedsOrganizing}
              onImportIp={handleRootImportIp}
              onEditIp={handleRootEditIp}
              onOpenIp={handleRootOpenIp}
              onOpenImage={handleRootOpenImage}
              onStartChatWithIp={handleRootStartChatWithIp}
              refreshKey={rootLibraryRefreshToken}
              space={activeSpace}
            />
          ) : null}
        </View>
        <View style={rootPageStyle}>
          {renderedTabs.has('organize') ? (
            <OrganizeScreen
              isActive={currentTab === 'organize'}
              space={activeSpace}
              onChanged={handleRootRefreshLibrary}
              onCreateFirstIp={handleRootCreateIp}
              onCreateGroup={handleRootCreateGroup}
              onOpenCoverPicker={handleRootOpenGroupCoverPicker}
              onEditGroup={handleRootEditGroup}
              onImportImagesToGroup={handleRootImportImagesToGroup}
              onImportVideosToGroup={handleRootImportVideosToGroup}
              onOpenGroup={handleRootOpenGroup}
              onOpenImage={handleRootOpenImage}
              onOpenImageDetail={handleRootOpenImageDetail}
              onOpenNeedsOrganizing={handleRootOpenNeedsOrganizing}
              onOpenTag={handleRootOpenTag}
              onSelectionModeChange={setIsOrganizeSelectionActive}
              onSendToAi={handleRootSendToAi}
              refreshToken={rootLibraryRefreshToken}
            />
          ) : null}
        </View>
        <View style={rootPageStyle}>
          {renderedTabs.has('im') ? (
            <ImHomeScreen
              isActive={currentTab === 'im'}
              onCreateRole={handleRootCreateRoleIm}
              onImportRole={handleRootImportRoleIm}
              onOpenImChat={handleRootOpenImChat}
              onOpenRoleLibrary={handleRootOpenRoleLibrary}
              onOpenRoleCardDetail={handleRootOpenRoleCardDetail}
              onSecondFloorStateChange={setIsImSecondFloorActive}
              refreshToken={rootAiHomeRefreshToken}
              space={activeSpace}
            />
          ) : null}
        </View>
        <View style={rootPageStyle}>
          {renderedTabs.has('ai') ? (
            <AiHomeScreen
              isActive={currentTab === 'ai'}
              onOpenGlobalMaterials={handleRootOpenGlobalMaterials}
              onOpenHistory={handleRootOpenHistory}
              onOpenSearch={handleRootOpenAiSearch}
              onOpenIpChatPicker={handleRootOpenIpChatPicker}
              onOpenKnowledgeBase={handleRootOpenKnowledgeBase}
              onOpenProviderSettings={handleRootOpenProviderSettings}
              onOpenRoleLibrary={handleRootOpenRoleLibrary}
              onOpenThread={handleRootOpenAiThread}
              onStartNormalChat={handleRootStartNormalChat}
              onStartChatWithRole={handleRootStartChatWithRole}
              onCreateRole={handleRootCreateRoleAi}
              onImportRole={handleRootImportRoleAi}
              onExportRole={handleRootExportRole}
              refreshToken={rootAiHomeRefreshToken}
              space={activeSpace}
            />
          ) : null}
        </View>
        <View style={rootPageStyle}>
          {renderedTabs.has('me') ? (
            <MeScreen
              isActive={currentTab === 'me'}
              space={activeSpace}
              onOpenFavorites={handleRootOpenFavorites}
              onOpenBackup={handleRootOpenBackup}
              onOpenDuplicateReview={handleRootOpenDuplicateReview}
              onOpenAbout={handleRootOpenAbout}
              onOpenSettings={handleRootOpenSettings}
              onOpenProfileInfo={handleRootOpenProfileInfo}
              onOpenChatAppearance={handleRootOpenChatAppearance}
              onOpenStorageUsage={handleRootOpenStorageUsage}
              onRequestPersonalUnlock={handleRootRequestPersonalUnlock}
              onLockPersonalSpace={handleRootLockPersonalSpace}
              onOpenRecentViewed={handleRootOpenRecentViewed}
              onOpenTrash={handleRootOpenTrash}
              personalSessionState={personalSessionState}
              personalLockedUntil={personalLockedUntil}
              refreshToken={rootLibraryRefreshToken}
            />
          ) : null}
        </View>
      </StrictPager>
    </FloatingFooterProvider>
  ) : null;

  const renderRouteContent = (currentRoute: AppRoute, routeIndex: number, libraryRefreshToken: number) => {
  const isTop = routeIndex === routeStack.length - 1;
  let content;

  if (isPersonalRoute(currentRoute) && personalSessionState !== 'unlocked') {
    content = (
      <AppScreen contentStyle={styles.stateScreen}>
        <View style={styles.stateCard}>
          <Text style={styles.title}>Pixory</Text>
          <Text style={styles.message}>隐私模式已锁定，正在返回普通空间。</Text>
        </View>
      </AppScreen>
    );
  } else if (currentRoute.name === 'create-ip') {
    content = (
      <CreateIpScreen
        space={currentRoute.space}
        onCancel={() => popRoute()}
        onCreated={(ipId) => {
          bumpLibraryRefreshToken(currentRoute.space);
          replaceCurrentRoute({ name: 'ip-detail', ipId, space: currentRoute.space });
        }}
      />
    );
  } else if (currentRoute.name === 'ip-detail') {
    content = (
      <IpDetailScreen
        ipId={currentRoute.ipId}
        space={currentRoute.space}
        onBack={popRoute}
        onCreateGroup={() => pushRoute({ name: 'create-group', ipId: currentRoute.ipId, space: currentRoute.space })}
        onEdit={() => pushRoute({ name: 'edit-ip', ipId: currentRoute.ipId, space: currentRoute.space })}
        onEditGroup={(groupId) => pushRoute({ name: 'edit-group', ipId: currentRoute.ipId, groupId, space: currentRoute.space })}
        onImportImages={() => pushRoute({ name: 'import-images', ipId: currentRoute.ipId, space: currentRoute.space })}
        onOpenAllImages={() => pushRoute({ name: 'all-images', ipId: currentRoute.ipId, space: currentRoute.space })}
        onOpenFavorites={() =>
          pushRoute({
            name: 'all-images',
            ipId: currentRoute.ipId,
            space: currentRoute.space,
            initialFavoriteOnly: true,
          })
        }
        onOpenAllImagesByColor={(hueBucket) =>
          pushRoute({
            name: 'all-images',
            ipId: currentRoute.ipId,
            space: currentRoute.space,
            initialHueBucket: hueBucket,
            initialIncludeSecondaryPalette: true,
          })
        }
        onEnterGalleryMultiSelect={(imageId) =>
          pushRoute({
            name: 'all-images',
            ipId: currentRoute.ipId,
            space: currentRoute.space,
            initialSelectionMode: true,
            initialSelectedImageIds: [imageId],
          })
        }
        onOpenImportBatches={() => pushRoute({ name: 'import-batch-history', ipId: currentRoute.ipId, space: currentRoute.space })}
        onOpenNeedsOrganizing={() => pushRoute({ name: 'quick-organize', ipId: currentRoute.ipId, space: currentRoute.space })}
        onOpenGroups={() => pushRoute({ name: 'group-overview', ipId: currentRoute.ipId, space: currentRoute.space })}
        onOpenGroup={(groupId) => pushRoute({ name: 'group-images', ipId: currentRoute.ipId, groupId, space: currentRoute.space })}
        onOpenGroupCoverPicker={(groupId) => pushRoute({ name: 'group-cover-picker', ipId: currentRoute.ipId, groupId, space: currentRoute.space })}
        onOpenCoverPicker={() => pushRoute({ name: 'ip-cover-picker', ipId: currentRoute.ipId, space: currentRoute.space })}
        onOpenImage={openImageViewer}
        onOpenImageDetail={openImageDetail}
        onChanged={refreshLibrary}
        refreshToken={libraryRefreshToken}
      />
    );
  } else if (currentRoute.name === 'ip-cover-picker') {
    content = (
      <IpCoverPickerScreen
        ipId={currentRoute.ipId}
        space={currentRoute.space}
        onBack={popRoute}
        onChanged={refreshLibrary}
      />
    );
  } else if (currentRoute.name === 'group-cover-picker') {
    content = (
      <GroupCoverPickerScreen
        groupId={currentRoute.groupId}
        ipId={currentRoute.ipId}
        space={currentRoute.space}
        onBack={popRoute}
        onChanged={refreshLibrary}
      />
    );
  } else if (currentRoute.name === 'edit-ip') {
    content = <EditIpScreen ipId={currentRoute.ipId} space={currentRoute.space} onBack={popRoute} onSaved={popAndRefresh} onSelectCover={() => pushRoute({ name: 'ip-cover-picker', ipId: currentRoute.ipId, space: currentRoute.space })} />;
  } else if (currentRoute.name === 'edit-group') {
    content = (
      <EditGroupScreen
        groupId={currentRoute.groupId}
        ipId={currentRoute.ipId}
        space={currentRoute.space}
        onBack={popRoute}
        onDeleted={popAndRefresh}
        onSaved={popAndRefresh}
      />
    );
  } else if (currentRoute.name === 'edit-image') {
    content = (
      <EditImageScreen
        imageId={currentRoute.imageId}
        space={currentRoute.space}
        onBack={popRoute}
        onSaved={popAndRefresh}
        refreshToken={libraryRefreshToken}
      />
    );
  } else if (currentRoute.name === 'group-overview') {
    content = (
      <GroupOverviewScreen
        ipId={currentRoute.ipId}
        space={currentRoute.space}
        onBack={popRoute}
        onCreateGroup={() => pushRoute({ name: 'create-group', ipId: currentRoute.ipId, space: currentRoute.space })}
        onEditGroup={(groupId) => pushRoute({ name: 'edit-group', ipId: currentRoute.ipId, groupId, space: currentRoute.space })}
        onOpenCoverPicker={(groupId) => pushRoute({ name: 'group-cover-picker', ipId: currentRoute.ipId, groupId, space: currentRoute.space })}
        onOpenGroup={(groupId) => pushRoute({ name: 'group-images', ipId: currentRoute.ipId, groupId, space: currentRoute.space })}
        refreshToken={libraryRefreshToken}
      />
    );
  } else if (currentRoute.name === 'create-group') {
    content = <CreateGroupScreen ipId={currentRoute.ipId} space={currentRoute.space} onBack={popRoute} onCreated={popAndRefresh} />;
  } else if (currentRoute.name === 'group-images') {
    content = (
      <GroupImagesScreen
        groupId={currentRoute.groupId}
        ipId={currentRoute.ipId}
        isFocused={isTop}
        space={currentRoute.space}
        onBack={popRoute}
        onChanged={refreshLibrary}
        onSendToAi={(images) => openAiChatWithImages(currentRoute.space, images, currentRoute.ipId)}
        onImportImages={() =>
          pushRoute({
            name: 'import-images',
            ipId: currentRoute.ipId,
            groupId: currentRoute.groupId,
            space: currentRoute.space,
          })
        }
        onOpenImage={openImageViewer}
        onOpenImageDetail={openImageDetail}
        refreshToken={libraryRefreshToken}
      />
    );
  } else if (currentRoute.name === 'batch-manage-images') {
    content = (
      <BatchManageImagesScreen
        groupId={currentRoute.groupId ?? null}
        space={currentRoute.space}
        initialSelectedImageIds={currentRoute.initialSelectedImageIds}
        importBatchId={currentRoute.importBatchId ?? null}
        initialMode={currentRoute.initialMode}
        ipId={currentRoute.ipId}
        onBack={popRoute}
        onChanged={refreshLibrary}
        onDeleted={popAndRefresh}
        onImportImages={() =>
          pushRoute({
            name: 'import-images',
            ipId: currentRoute.ipId,
            groupId: currentRoute.groupId ?? null,
            space: currentRoute.space,
          })
        }
        onOpenImage={openImageViewer}
        onOpenImageDetail={openImageDetail}
        onSendToAi={(images) => openAiChatWithImages(currentRoute.space, images, currentRoute.ipId)}
        refreshToken={libraryRefreshToken}
        scopeImageIds={currentRoute.scopeImageIds}
        source={currentRoute.source}
      />
    );
  } else if (currentRoute.name === 'import-images') {
    content = (
      <ImportImagesScreen
        defaultGroupId={currentRoute.groupId ?? null}
        initialMediaPicker={currentRoute.initialMediaPicker}
        ipId={currentRoute.ipId}
        space={currentRoute.space}
        taskToken={currentRoute.space === 'personal' ? personalSession?.taskToken ?? null : null}
        onBack={popRoute}
        onImported={(imageIds, importBatchId) => {
          refreshLibrary();
          replaceCurrentRoute({ name: 'import-result', ipId: currentRoute.ipId, imageIds, importBatchId, space: currentRoute.space });
        }}
      />
    );
  } else if (currentRoute.name === 'import-result') {
    content = (
      <ImportBatchReviewScreen
        imageIds={currentRoute.imageIds}
        importBatchId={currentRoute.importBatchId}
        ipId={currentRoute.ipId}
        space={currentRoute.space}
        onBack={popRoute}
        onBatchOrganize={(imageIds, initialMode) =>
          pushRoute({
            name: 'batch-manage-images',
            ipId: currentRoute.ipId,
            space: currentRoute.space,
            source: 'all-images',
            importBatchId: currentRoute.importBatchId,
            scopeImageIds: imageIds,
            initialSelectedImageIds: imageIds,
            initialMode,
          })
        }
        onOpenDuplicateReview={(importBatchId) =>
          pushRoute({ name: 'duplicate-review', ipId: currentRoute.ipId, importBatchId, space: currentRoute.space })
        }
        onImportAgain={() => replaceCurrentRoute({ name: 'import-images', ipId: currentRoute.ipId, space: currentRoute.space })}
        onQuickOrganize={(importBatchId) => pushRoute({ name: 'quick-organize', ipId: currentRoute.ipId, importBatchId, space: currentRoute.space })}
        onOpenImage={openImageViewer}
        onOpenImageDetail={openImageDetail}
        refreshToken={libraryRefreshToken}
      />
    );
  } else if (currentRoute.name === 'import-batch-history') {
    content = (
      <ImportBatchHistoryScreen
        ipId={currentRoute.ipId}
        space={currentRoute.space}
        onBack={popRoute}
        onOpenBatch={(batch) =>
          pushRoute({
            name: 'import-result',
            ipId: currentRoute.ipId,
            imageIds: [],
            importBatchId: batch.id,
            space: currentRoute.space,
          })
        }
        refreshToken={libraryRefreshToken}
      />
    );
  } else if (currentRoute.name === 'duplicate-review') {
    content = (
      <DuplicateReviewScreen
        importBatchId={currentRoute.importBatchId ?? null}
        space={currentRoute.space}
        onBack={popRoute}
        refreshToken={libraryRefreshToken}
      />
    );
  } else if (currentRoute.name === 'all-images') {
    content = (
      <AllImagesScreen
        ipId={currentRoute.ipId}
        space={currentRoute.space}
        initialFavoriteOnly={currentRoute.initialFavoriteOnly}
        initialHueBucket={currentRoute.initialHueBucket ?? null}
        initialIncludeSecondaryPalette={currentRoute.initialIncludeSecondaryPalette}
        initialPaletteToneVariant={currentRoute.initialPaletteToneVariant}
        initialRecipeSwatches={currentRoute.initialRecipeSwatches ?? null}
        initialSimilarSeedImage={currentRoute.initialSimilarSeedImage ?? null}
        initialSimilarityMode={currentRoute.initialSimilarityMode}
        initialSelectionMode={currentRoute.initialSelectionMode}
        initialSelectedImageIds={currentRoute.initialSelectedImageIds}
        onBack={popRoute}
        onChanged={refreshLibrary}
        onSendToAi={(images) => openAiChatWithImages(currentRoute.space, images, currentRoute.ipId)}
        onImportImages={() => pushRoute({ name: 'import-images', ipId: currentRoute.ipId, space: currentRoute.space })}
        onOpenImage={openImageViewer}
        onOpenImageDetail={openImageDetail}
        refreshToken={libraryRefreshToken}
      />
    );
  } else if (currentRoute.name === 'global-assets') {
    content = (
      <GlobalAssetWorkspaceScreen
        space={currentRoute.space}
        initialHueBucket={currentRoute.initialHueBucket ?? null}
        initialIncludeSecondaryPalette={currentRoute.initialIncludeSecondaryPalette}
        initialPaletteToneVariant={currentRoute.initialPaletteToneVariant}
        initialRecipeSwatches={currentRoute.initialRecipeSwatches ?? null}
        initialSimilarSeedImage={currentRoute.initialSimilarSeedImage ?? null}
        initialSimilarityMode={currentRoute.initialSimilarityMode}
        initialIpIds={currentRoute.initialIpIds}
        initialTagIds={currentRoute.initialTagIds}
        onBack={popRoute}
        onChanged={refreshLibrary}
        onOpenImage={openImageViewer}
        onOpenImageDetail={openImageDetail}
        onSendToAi={(images) => openAiChatWithImages(currentRoute.space, images)}
        refreshToken={libraryRefreshToken}
      />
    );
  } else if (currentRoute.name === 'image-viewer') {
    content = (
      <ImageViewerScreen
        context={currentRoute.context}
        heroOriginRect={currentRoute.heroOriginRect}
        heroScopeKey={currentRoute.heroScopeKey}
        imageId={currentRoute.imageId}
        initialImage={currentRoute.initialImage}
        isFocused={isTop}
        onBack={handleViewerBack}
        onExploreColorInGallery={handleViewerExploreColor}
        onExploreRecipeInGallery={handleViewerExploreRecipe}
        onExploreSimilarInGallery={handleViewerExploreSimilar}
        onOpenDetail={handleViewerOpenDetail}
        onOpenGroup={handleViewerOpenGroup}
        onOpenIp={handleViewerOpenIp}
        onOpenSimilarSession={handleViewerOpenSimilarSession}
        onOpenSourceVideo={(videoId, timestampMs) =>
          pushRoute({
            name: 'video-player',
            videoId,
            space: currentRoute.context.space,
            initialPlaybackTimeMs: timestampMs,
          })
        }
        onOpenTag={handleViewerOpenTag}
        onRefreshed={handleViewerRefreshed}
        onSendToAi={handleViewerSendToAi}
        refreshToken={libraryRefreshToken}
        sessionLabel={currentRoute.sessionLabel}
        sessionMode={currentRoute.sessionMode ?? 'primary'}
      />
    );
  } else if (currentRoute.name === 'image-detail') {
    content = (
      <ImageDetailScreen
        imageId={currentRoute.imageId}
        space={currentRoute.space}
        context={currentRoute.context}
        onBack={popRoute}
        onDeleted={popRoute}
        onEdit={(imageId) => pushRoute({ name: 'edit-image', imageId, space: currentRoute.space })}
        onMoveGroup={(imageId) => pushRoute({ name: 'move-image-group', imageId, space: currentRoute.space })}
        onNavigateImage={(imageId, context) => replaceCurrentRoute({ name: 'image-detail', imageId, space: context?.space ?? currentRoute.space, context })}
        onOpenGroup={(ipId, groupId) => pushRoute({ name: 'group-images', ipId, groupId, space: currentRoute.space })}
        onOpenIp={(ipId) => pushRoute({ name: 'ip-detail', ipId, space: currentRoute.space })}
        onOpenTag={(tagId) => pushRoute({ name: 'tag-result', tagId, space: currentRoute.space })}
        onOpenSourceVideo={(videoId, timestampMs) =>
          pushRoute({
            name: 'video-player',
            videoId,
            space: currentRoute.space,
            initialPlaybackTimeMs: timestampMs,
          })
        }
        onOpenViewer={(imageId, context) =>
          openImageViewer(
            imageId,
            context ?? { type: 'image-scope', space: currentRoute.space, imageIds: [imageId] },
          )
        }
        onRefreshed={() => bumpLibraryRefreshToken(currentRoute.space)}
        refreshToken={libraryRefreshTokens[currentRoute.space]}
      />
    );
  } else if (currentRoute.name === 'video-detail') {
    content = (
      <VideoDetailScreen
        videoId={currentRoute.videoId}
        space={currentRoute.space}
        onBack={popRoute}
        onDeleted={popAndRefresh}
        onEdit={(videoId) => pushRoute({ name: 'edit-media', imageId: videoId, space: currentRoute.space })}
        onPlay={(videoId) => pushRoute({ name: 'video-player', videoId, space: currentRoute.space })}
        onRefreshed={refreshLibrary}
        refreshToken={libraryRefreshToken}
      />
    );
  } else if (currentRoute.name === 'edit-media') {
    content = (
      <EditImageScreen
        imageId={currentRoute.imageId}
        space={currentRoute.space}
        refreshToken={libraryRefreshToken}
        onBack={popRoute}
        onSaved={popAndRefresh}
      />
    );
  } else if (currentRoute.name === 'video-player') {
    content = (
      <VideoPlayerScreen
        initialPlaybackTimeMs={currentRoute.initialPlaybackTimeMs}
        videoId={currentRoute.videoId}
        space={currentRoute.space}
        onBack={popRoute}
        onOpenDetail={(videoId) => pushRoute({ name: 'video-detail', videoId, space: currentRoute.space })}
        refreshToken={libraryRefreshToken}
      />
    );
  } else if (currentRoute.name === 'external-video-player') {
    content = (
      <VideoPlayerScreen
        externalSource={{
          uri: currentRoute.uri,
          fileName: currentRoute.fileName,
          mimeType: currentRoute.mimeType ?? 'video/mp4',
          fileSize: currentRoute.fileSize ?? null,
        }}
        onBack={exitExternalEntry}
        refreshToken={libraryRefreshToken}
      />
    );
  } else if (currentRoute.name === 'archive-reader') {
    content = (
      <ArchiveReaderScreen
        archiveName={currentRoute.fileName}
        archiveUri={currentRoute.uri}
        onBack={exitExternalEntry}
      />
    );
  } else if (currentRoute.name === 'external-package-placeholder') {
    content = (
      <PlaceholderScreen
        description={`Pixory 资源包暂时需要在应用内导入。\n\n请先进入 Pixory，打开目标 IP，再使用“选择资源包”导入 ${currentRoute.fileName}。`}
        onBack={exitExternalEntry}
        title="资源包入口待接入"
      />
    );
  } else if (currentRoute.name === 'share-collect') {
    content = (
      <ShareCollectScreen
        items={currentRoute.items}
        onClose={exitShareEntry}
        onSaved={refreshLibrary}
      />
    );
  } else if (currentRoute.name === 'move-image-group') {
    content = (
      <MoveImageGroupScreen
        imageId={currentRoute.imageId}
        space={currentRoute.space}
        onBack={popRoute}
        onSaved={popAndRefresh}
        refreshToken={libraryRefreshToken}
      />
    );
  } else if (currentRoute.name === 'tag-result') {
    content = (
      <TagResultScreen
        onBack={popRoute}
        onChanged={refreshLibrary}
        onOpenImage={openImageViewer}
        onOpenImageDetail={openImageDetail}
        onSendToAi={(images) => openAiChatWithImages(currentRoute.space, images)}
        refreshToken={libraryRefreshToken}
        space={currentRoute.space}
        tagId={currentRoute.tagId}
      />
    );
  } else if (currentRoute.name === 'favorites') {
    content = (
      <FavoritesScreen
        onBack={popRoute}
        onChanged={refreshLibrary}
        onOpenAiMessageFavorite={(favorite) =>
          openAiChatRoute(buildAiChatRouteFromFavorite(favorite, currentRoute.space))
        }
        onOpenImage={openImageViewer}
        onOpenImageDetail={openImageDetail}
        onSendToAi={(images) => openAiChatWithImages(currentRoute.space, images)}
        refreshToken={libraryRefreshToken}
        space={currentRoute.space}
      />
    );
  } else if (currentRoute.name === 'recent-viewed') {
    content = (
      <RecentViewedScreen
        onBack={popRoute}
        onOpenImage={openImageViewer}
        onOpenImageDetail={openImageDetail}
        onRefreshed={refreshLibrary}
        onSendToAi={(images) => openAiChatWithImages(currentRoute.space, images)}
        refreshToken={libraryRefreshToken}
        space={currentRoute.space}
      />
    );
  } else if (currentRoute.name === 'quick-organize') {
    content = (
      <QuickOrganizeScreen
        importBatchId={currentRoute.importBatchId ?? null}
        ipId={currentRoute.ipId}
        space={currentRoute.space}
        onBack={popRoute}
        onChanged={refreshLibrary}
        onOpenImage={openImageViewer}
        onOpenImageDetail={openImageDetail}
      />
    );
  } else if (currentRoute.name === 'global-search') {
    content = (
      <GlobalSearchScreen
        space={currentRoute.space}
        onBack={popRoute}
        onOpenGroup={(ipId, groupId) => pushRoute({ name: 'group-images', ipId, groupId, space: currentRoute.space })}
        onOpenImage={openImageViewer}
        onOpenImageDetail={(imageId) => openImageDetail(imageId, { type: 'image-scope', imageIds: [imageId], label: '搜索结果', space: currentRoute.space })}
        onOpenIp={(ipId) => pushRoute({ name: 'ip-detail', ipId, space: currentRoute.space })}
        onOpenTag={(tagId) => pushRoute({ name: 'tag-result', tagId, space: currentRoute.space })}
        onOpenThread={(threadId, messageId) => pushRoute({ name: 'ai-chat', threadId, space: currentRoute.space, searchTargetMessageId: messageId, searchTargetKey: messageId ? String(Date.now()) : undefined })}
        onOpenRoleCard={(roleCardId) => pushRoute({ name: 'ai-role-card-detail', roleCardId, space: currentRoute.space })}
        onOpenHistory={() => pushRoute({ name: 'global-search-history', space: currentRoute.space })}
        onOpenRoute={(routeName, params) => pushRoute({ name: routeName as any, ...params, space: currentRoute.space })}
        query={currentRoute.query ?? ''}
        isTop={isTop}
      />
    );
  } else if (currentRoute.name === 'global-search-history') {
    content = (
      <GlobalSearchHistoryScreen
        space={currentRoute.space}
        onBack={popRoute}
        onUseItem={(keyword) => {
          pushRoute({ name: 'global-search', query: keyword, space: currentRoute.space });
        }}
      />
    );
  } else if (currentRoute.name === 'global-groups') {
    content = (
      <GlobalGroupsScreen
        space={currentRoute.space}
        onCreateFirstIp={() => pushRoute({ name: 'create-ip', space: currentRoute.space })}
        onCreateGroup={(ipId) => pushRoute({ name: 'create-group', ipId, space: currentRoute.space })}
        onOpenCoverPicker={(ipId, groupId) => pushRoute({ name: 'group-cover-picker', ipId, groupId, space: currentRoute.space })}
        onEditGroup={(ipId, groupId) => pushRoute({ name: 'edit-group', ipId, groupId, space: currentRoute.space })}
        onImportImagesToGroup={(ipId, groupId) => pushRoute({ name: 'import-images', ipId, groupId, initialMediaPicker: 'images', space: currentRoute.space })}
        onImportVideosToGroup={(ipId, groupId) => pushRoute({ name: 'import-images', ipId, groupId, initialMediaPicker: 'videos', space: currentRoute.space })}
        onOpenGroup={(ipId, groupId) => pushRoute({ name: 'group-images', ipId, groupId, space: currentRoute.space })}
        refreshToken={libraryRefreshToken}
        onBack={popRoute}
      />
    );
  } else if (currentRoute.name === 'tags-overview') {
    content = (
      <TagsOverviewScreen
        space={currentRoute.space}
        onOpenTag={(tagId) => pushRoute({ name: 'tag-result', tagId, space: currentRoute.space })}
        refreshToken={libraryRefreshToken}
        onBack={popRoute}
      />
    );
  } else if (currentRoute.name === 'trash') {
    content = <GlobalTrashScreen onBack={popRoute} onChanged={refreshLibrary} refreshToken={libraryRefreshToken} space={currentRoute.space} storageMode={currentRoute.storageMode} onOpenThread={(thread) => openAiChatRoute({ name: 'ai-chat', composerEntranceReason: 'open_thread', contextTitle: thread.title, contextType: thread.contextType, includeIpDocuments: thread.includeIpDocuments, ipId: thread.boundIpId ?? undefined, knowledgeBaseId: thread.boundKnowledgeBaseId ?? undefined, space: thread.space, threadId: thread.id })} onOpenImage={(imageId, ipId) => openTrashMedia(imageId, currentRoute.space, ipId)} />;
  } else if (currentRoute.name === 'backup') {
    content = (
      <BackupScreen
        onBack={popRoute}
        refreshToken={libraryRefreshToken}
        space={currentRoute.space}
        taskToken={currentRoute.space === 'personal' ? personalSession?.taskToken ?? null : null}
      />
    );
  } else if (currentRoute.name === 'storage-usage') {
    content = (
      <StorageUsageScreen
        onBack={popRoute}
        onOpenBackups={() => pushRoute({ name: 'backup-export-manager', space: currentRoute.space })}
        onOpenOriginals={() => pushRoute({ name: 'original-storage', space: currentRoute.space })}
        onOpenTrash={() => pushRoute({ name: 'trash', space: currentRoute.space, storageMode: true })}
        onOpenChatStorage={() => pushRoute({ name: 'chat-storage-usage', space: currentRoute.space })}
        refreshToken={libraryRefreshToken}
        space={currentRoute.space}
      />
    );
  } else if (currentRoute.name === 'chat-storage-usage') {
    content = (
      <ChatStorageUsageScreen
        onBack={popRoute}
        onOpenChat={(threadId) => pushRoute({ name: 'ai-chat', threadId, space: currentRoute.space })}
        refreshToken={libraryRefreshToken}
        space={currentRoute.space}
      />
    );
  } else if (currentRoute.name === 'about') {
    content = <AboutScreen onBack={popRoute} onPushRoute={pushRoute} space={currentRoute.space} isFocused={routeIndex === routeStack.length - 1} />;
  } else if (currentRoute.name === 'original-storage') {
    content = (
      <OriginalStorageScreen
        onBack={popRoute}
        onOpenIp={(ipId) => pushRoute({ name: 'ip-storage-detail', ipId, space: currentRoute.space })}
        refreshToken={libraryRefreshToken}
        space={currentRoute.space}
      />
    );
  } else if (currentRoute.name === 'ip-storage-detail') {
    content = (
      <IpStorageDetailScreen
        ipId={currentRoute.ipId}
        onBack={popRoute}
        onOpenImage={(imageId) => openImageDetail(imageId, { type: 'ip-all', ipId: currentRoute.ipId, filter: { type: 'all' }, space: currentRoute.space })}
        refreshToken={libraryRefreshToken}
        space={currentRoute.space}
      />
    );
  } else if (currentRoute.name === 'backup-export-manager') {
    content = (
      <BackupExportManagerScreen
        onBack={popRoute}
        onChanged={refreshAllSpacesLibrary}
        refreshToken={libraryRefreshTokens[currentRoute.space]}
        space={currentRoute.space}
      />
    );
  } else if (currentRoute.name === 'ai-chat') {
    content = (
      <AiChatScreen
        isFocused={isTop}
        key={aiChatRouteKey(currentRoute, routeStack.length)}
        composerEntranceKey={currentRoute.routeKey}
        composerEntranceReason={currentRoute.composerEntranceReason ?? 'replace_current'}
        contextTitle={currentRoute.contextTitle}
        contextType={currentRoute.contextType ?? 'normal'}
        boundIpId={currentRoute.ipId}
        boundKnowledgeBaseId={currentRoute.knowledgeBaseId}
        initialAttachments={currentRoute.initialAttachments}
        includeIpDocuments={currentRoute.includeIpDocuments}
        branchTreeSelection={currentRoute.branchTreeSelection}
        onOpenHistory={() => pushRoute({ name: 'ai-history', space: currentRoute.space })}
        onOpenRoleLibrary={() => pushRoute({ name: 'ai-role-library', space: currentRoute.space, threadId: currentRoute.threadId, mode: 'apply_to_thread' })}
        onOpenGlobalMaterials={() => pushRoute({ name: 'ai-material-list', space: currentRoute.space })}
        onOpenProviderSettings={() => pushRoute({ name: 'ai-provider-settings', space: currentRoute.space })}
        onOpenBranchTree={(threadId) =>
          pushRoute({
            name: 'ai-branch-tree',
            contextTitle: currentRoute.contextTitle,
            contextType: currentRoute.contextType,
            space: currentRoute.space,
            threadId,
          })
        }
        onOpenChatSearch={(threadId) =>
          pushRoute({
            name: 'ai-chat-search',
            contextTitle: currentRoute.contextTitle,
            contextType: currentRoute.contextType,
            space: currentRoute.space,
            threadId,
          })
        }
        onOpenThreadMaterials={(threadId) =>
          pushRoute({
            name: 'ai-thread-material-list',
            title: currentRoute.contextTitle,
            space: currentRoute.space,
            threadId,
          })
        }
        onOpenInnerLife={(threadId) =>
          pushRoute({
            name: 'companion-inner-life',
            space: currentRoute.space,
            threadId,
          })
        }
        onOpenCompanionRuntime={(threadId) =>
          pushRoute({
            name: 'companion-runtime-manager',
            space: currentRoute.space,
            threadId,
          })
        }
        onCurrentThreadDeleted={() => {
          if (currentRoute.threadId) {
            closeDeletedAiThread(currentRoute.threadId);
          }
        }}
        onNavigateToCreateIp={() => pushRoute({ name: 'create-ip', space: activeSpace })}
        onNavigateToImportImages={(ipId) => pushRoute({ name: 'import-images', ipId, space: activeSpace })}
        onNavigateToStorageUsage={() => pushRoute({ name: 'storage-usage', space: activeSpace })}
        onNavigateToTrash={() => pushRoute({ name: 'trash', space: activeSpace })}
        onNavigateToGlobalRoute={(route, routeParams) => {
          if (route === 'batch-manage-images' && typeof routeParams.ipId === 'number' && !routeParams.source) {
            pushRoute({ name: 'batch-manage-images', space: activeSpace, ...routeParams, source: 'all-images' } as AppRoute);
            return;
          }
          pushRoute({ name: route as any, space: activeSpace, ...routeParams });
        }}
        onNavigateToIpDetail={(ipId) => pushRoute({ name: 'ip-detail', ipId, space: activeSpace })}
        canLockPersonalSpace={() => {
          const st = personalSessionStateRef.current;
          return st !== 'locked' || Boolean(personalTaskTokenRef.current);
        }}
        onNavigateToPersonalSpaceLock={() => {
          const st = personalSessionStateRef.current;
          if (st === 'locking' || (st === 'locked' && !personalTaskTokenRef.current)) {
            return false;
          }
          void lockPersonalSpace('manual');
          return true;
        }}
        onOpenMemoryBoard={(threadId) => pushRoute({ name: 'ai-memory-board', space: currentRoute.space, threadId })}
        onOpenDiary={(diaryId, versionId) => pushRoute({ name: 'diary-reader', space: currentRoute.space, diaryId, versionId })}
        onOpenDream={(dreamId) => pushRoute({ name: 'dream-reader', space: currentRoute.space, dreamId })}
        onStartChatWithRole={(roleCardId) => startChatWithRoleCard(currentRoute.space, roleCardId)}
        onNewChat={() => openNewAiChat(currentRoute.space)}
        onOpenThread={(thread) =>
          openAiChatRoute({
            name: 'ai-chat',
            composerEntranceReason: 'open_thread',
            contextTitle: thread.title,
            contextType: thread.contextType,
            includeIpDocuments: thread.includeIpDocuments,
            ipId: thread.boundIpId ?? undefined,
            knowledgeBaseId: thread.boundKnowledgeBaseId ?? undefined,
            routeKey: getCachedAiSidebarStyleMode() === 'push_scale' ? currentRoute.routeKey : undefined,
            space: currentRoute.space,
            threadId: thread.id,
          })
        }
        onOpenImageSource={(imageId) => pushRoute({ name: 'image-detail', imageId, space: currentRoute.space })}
        onOpenIpSource={(ipId, locator) => {
          const kind = typeof locator?.kind === 'string' ? locator.kind : undefined;
          if (kind === 'groups') {
            pushRoute({ name: 'group-overview', ipId, space: currentRoute.space });
          } else if (kind === 'import_batches') {
            pushRoute({ name: 'import-batch-history', ipId, space: currentRoute.space });
          } else if (kind === 'filenames' || kind === 'tags') {
            pushRoute({ name: 'all-images', ipId, space: currentRoute.space });
          } else {
            pushRoute({ name: 'ip-detail', ipId, space: currentRoute.space });
          }
        }}
        onOpenSource={(documentId, title, locator) => pushRoute({ name: 'ai-document-reader', documentId, locator, title, space: currentRoute.space })}
        onThreadReady={(threadId) => updateCurrentAiChatRoute({ threadId }, currentRoute.routeKey)}
        onThreadTitleChange={(title) => updateCurrentAiChatRoute({ contextTitle: title }, currentRoute.routeKey)}
        modelRefreshKey={currentRoute.modelRefreshKey}
        searchTargetBranchScopes={currentRoute.searchTargetBranchScopes}
        searchTargetKey={currentRoute.searchTargetKey}
        searchTargetMessageId={currentRoute.searchTargetMessageId}
        space={currentRoute.space}
        threadId={currentRoute.threadId}
      />
    );
  } else if (currentRoute.name === 'file-transfer') {
    content = (
      <FileTransferScreen
        isFocused={isTop && (currentRoute.space !== 'personal' || personalSessionState === 'unlocked')}
        onBack={popRoute}
        onOpenSource={(documentId, title) =>
          pushRoute({ name: 'ai-document-reader', documentId, title, space: currentRoute.space })
        }
        searchTargetKey={currentRoute.searchTargetKey}
        searchTargetMessageId={currentRoute.searchTargetMessageId}
        space={currentRoute.space}
      />
    );
  } else if (currentRoute.name === 'diary-reader') {
    content = <DiaryReaderScreen diaryId={currentRoute.diaryId} onBack={popRoute} space={currentRoute.space} versionId={currentRoute.versionId} />;
  } else if (currentRoute.name === 'ai-branch-tree') {
    const previousRoute = routeStack[routeStack.length - 2];
    content = (
      <AiBranchTreeScreen
        currentBranchScopes={currentRoute.currentBranchScopes}
        onBack={popRoute}
        onCheckoutBranch={async (selection) => {
          const adoptedSelection = await adoptBranchSelection({
            branchRootMessageId: selection.branchRootMessageId,
            branchVersionIndex: selection.branchVersionIndex,
            space: currentRoute.space,
            threadId: currentRoute.threadId,
          });
          const nextRoute = buildAiChatRouteFromBranchTree(currentRoute, adoptedSelection, previousRoute);
          setRouteStack((current) => [...current.slice(0, -1), nextRoute]);
        }}
        onDeriveBranch={(selection) => {
          const nextRoute = buildAiChatRouteFromBranchTree(currentRoute, selection, previousRoute);
          setRouteStack((current) => [...current.slice(0, -1), nextRoute]);
        }}
        space={currentRoute.space}
        threadId={currentRoute.threadId}
      />
    );
  } else if (currentRoute.name === 'ai-chat-search') {
    const previousRoute = routeStack[routeStack.length - 2];
    content = (
      <AiChatSearchScreen
        branchScopes={currentRoute.branchScopes}
        contextTitle={currentRoute.contextTitle}
        onBack={popRoute}
        onSelectResult={(result, branchScopes) => {
          if (currentRoute.threadId === FILE_TRANSFER_THREAD_ID) {
            const transferRoute = buildFileTransferRoute(
              currentRoute.space,
              result.messageId,
              `${result.messageId}:${Date.now()}`
            );
            setRouteStack((current) => {
              const withoutSearch = current.slice(0, -1);
              if (withoutSearch[withoutSearch.length - 1]?.name === 'file-transfer') {
                return [...withoutSearch.slice(0, -1), transferRoute];
              }
              return [...withoutSearch, transferRoute];
            });
            return;
          }
          const nextRoute = buildAiChatRouteFromSearch(currentRoute, result, branchScopes, previousRoute);
          setRouteStack((current) => [...current.slice(0, -1), nextRoute]);
        }}
        space={currentRoute.space}
        threadId={currentRoute.threadId}
      />
    );
  } else if (currentRoute.name === 'ai-memory-board') {
    content = <AiMemoryBoardScreen onBack={popRoute} space={currentRoute.space} threadId={currentRoute.threadId} />;
  } else if (currentRoute.name === 'dream-reader') {
    content = <DreamReaderScreen dreamId={currentRoute.dreamId} onBack={popRoute} space={currentRoute.space} />;
  } else if (currentRoute.name === 'companion-inner-life') {
    content = <CompanionInnerLifeScreen onBack={popRoute} onOpenDiary={(diaryId, versionId) => pushRoute({ name: 'diary-reader', space: currentRoute.space, diaryId, versionId })} onOpenDream={(dreamId) => pushRoute({ name: 'dream-reader', space: currentRoute.space, dreamId })} space={currentRoute.space} threadId={currentRoute.threadId} />;
  } else if (currentRoute.name === 'companion-runtime-manager') {
    content = <CompanionRuntimeManagerScreen onBack={popRoute} space={currentRoute.space} threadId={currentRoute.threadId} />;
  } else if (currentRoute.name === 'milestones-detail') {
    content = <MilestonesDetailScreen onBack={popRoute} onPushRoute={pushRoute} space={currentRoute.space} preloadedMarkdown={currentRoute.preloadedMarkdown} />;
  } else if (currentRoute.name === 'product-doc') {
    content = <ProductDocumentationScreen onBack={popRoute} preloadedMarkdown={currentRoute.preloadedMarkdown} />;
  } else if (currentRoute.name === 'ai-provider-settings') {
    content = <AiProviderSettingsScreen onBack={popRoute} space={currentRoute.space} />;
  } else if (currentRoute.name === 'voice-settings') {
    content = <VoiceSettingsScreen space={currentRoute.space} onBack={popRoute} />;
  } else if (currentRoute.name === 'advanced-settings') {
    content = <AdvancedSettingsScreen space={currentRoute.space} onBack={popRoute} />;
  } else if (currentRoute.name === 'performance-settings') {
    content = <PerformanceSettingsScreen space={currentRoute.space} onBack={popRoute} />;
  } else if (currentRoute.name === 'appearance-settings') {
    content = (
      <AppearanceSettingsScreen
        space={currentRoute.space}
        onBack={popRoute}
        onOpenChatAppearance={() => pushRoute({ name: 'chat-appearance-settings', space: currentRoute.space })}
      />
    );
  } else if (currentRoute.name === 'chat-appearance-settings') {
    content = <ChatAppearanceSettingsScreen space={currentRoute.space} onBack={popRoute} />;
  } else if (currentRoute.name === 'profile-info-settings') {
    content = <ProfileInfoScreen space={currentRoute.space} onBack={popRoute} />;
  } else if (currentRoute.name === 'settings') {
    content = (
      <SettingsScreen 
        space={currentRoute.space} 
        onBack={popRoute} 
        onOpenDeveloperMode={() => pushRoute({ name: 'developer-mode-settings', space: currentRoute.space })} 
        onOpenDiagnostics={() => pushRoute({ name: 'diagnostics-settings', space: currentRoute.space })} 
        onOpenPasswordSecurity={() => pushRoute({ name: 'password-security-settings', space: currentRoute.space })}
        onOpenAdvancedSettings={() => pushRoute({ name: 'advanced-settings', space: currentRoute.space })}
        onOpenPerformanceSettings={() => pushRoute({ name: 'performance-settings', space: currentRoute.space })}
        onOpenAppearanceSettings={() => pushRoute({ name: 'appearance-settings', space: currentRoute.space })}
        onOpenChatAppearance={() => pushRoute({ name: 'chat-appearance-settings', space: currentRoute.space })}
        onOpenProviderSettings={() => pushRoute({ name: 'ai-provider-settings', space: currentRoute.space })}
        onOpenProfileInfo={() => pushRoute({ name: 'profile-info-settings', space: currentRoute.space })}
        onOpenImCompanionSettings={() => pushRoute({ name: 'im-companion-settings', space: currentRoute.space })}
        onOpenVoiceSettings={() => pushRoute({ name: 'voice-settings', space: currentRoute.space })}
        onOpenNotificationSettings={() => pushRoute({ name: 'notification-settings', space: currentRoute.space })}
        onOpenSystemSessions={() => pushRoute({ name: 'system-sessions-settings', space: currentRoute.space })}
      />
    );
  } else if (currentRoute.name === 'system-sessions-settings') {
    content = <SystemSessionsSettingsScreen space={currentRoute.space} onBack={popRoute} />;
  } else if (currentRoute.name === 'im-companion-settings') {
    content = <ImCompanionSettingsScreen onBack={popRoute} space={currentRoute.space} />;
  } else if (currentRoute.name === 'notification-settings') {
    content = <NotificationSettingsScreen onBack={popRoute} space={currentRoute.space} />;
  } else if (currentRoute.name === 'password-security-settings') {
    content = <PasswordAndSecurityScreen onBack={popRoute} space={currentRoute.space} isPersonalUnlocked={personalSessionState === 'unlocked'} />;
  } else if (currentRoute.name === 'developer-mode-settings') {
    content = <DeveloperModeSettingsScreen onBack={popRoute} space={currentRoute.space} />;
  } else if (currentRoute.name === 'diagnostics-settings') {
    content = <DiagnosticsSettingsScreen onBack={popRoute} space={currentRoute.space} />;
  } else if (currentRoute.name === 'ai-role-library') {
    content = (
      <AiRoleLibraryScreen
        onBack={popRoute}
        onCreateRole={() => pushRoute({ name: 'ai-role-card-editor', space: currentRoute.space, threadId: currentRoute.threadId })}
        onImportRole={() => pushRoute({ name: 'ai-role-card-editor', space: currentRoute.space, threadId: currentRoute.threadId })}
        onApplyRoleToThread={(roleCardId) => applyRoleToCurrentThread(currentRoute.space, currentRoute.threadId, roleCardId)}
        onOpenRoleDetail={(roleCardId) => pushRoute({ name: 'ai-role-card-detail', roleCardId, space: currentRoute.space, threadId: currentRoute.threadId, mode: currentRoute.mode })}
        onStartChatWithRole={(roleCardId) => startChatWithRoleCard(currentRoute.space, roleCardId)}
        onStartImChat={async (card) => {
          const thread = await getOrCreateImThread(currentRoute.space, card.id, {
            defaultTitle: card.name,
          });
          pushRoute({
            name: 'im-chat',
            space: currentRoute.space,
            threadId: thread.id,
            roleCardId: card.id,
            roleName: card.name,
            roleAvatarUri: card.avatarUri ?? thread.avatarUri,
          });
        }}
        mode={currentRoute.mode ?? 'library'}
        space={currentRoute.space}
      />
    );
  } else if (currentRoute.name === 'ai-role-card-detail') {
    content = (
      <AiRoleCardDetailScreen
        onBack={popRoute}
        onEditRole={(roleCardId) => pushRoute({ name: 'ai-role-card-editor', roleCardId, space: currentRoute.space, threadId: currentRoute.threadId })}
        onApplyRoleToThread={(roleCardId) => applyRoleToCurrentThread(currentRoute.space, currentRoute.threadId, roleCardId)}
        onStartChatWithRole={(roleCardId) => startChatWithRoleCard(currentRoute.space, roleCardId)}
        onStartImChat={async (roleCardId) => {
          const thread = await getOrCreateImThread(currentRoute.space, roleCardId);
          pushRoute({
            name: 'im-chat',
            space: currentRoute.space,
            threadId: thread.id,
            roleCardId,
            roleName: thread.title,
            roleAvatarUri: thread.avatarUri,
          });
        }}
        mode={currentRoute.mode ?? 'library'}
        roleCardId={currentRoute.roleCardId}
        space={currentRoute.space}
      />
    );
  } else if (currentRoute.name === 'im-chat') {
    content = (
      <ImChatScreen
        initialLeftOpen={currentRoute.initialLeftOpen}
        initialRightOpen={currentRoute.initialRightOpen}
        key={`im-chat-${currentRoute.threadId}-${currentRoute.roleCardId}`}
        onBack={popRoute}
        onOpenProviderSettings={() =>
          pushRoute({
            name: 'ai-provider-settings',
            space: currentRoute.space,
          })
        }
        onImportRole={() =>
          pushRoute({
            name: 'ai-role-card-editor',
            origin: 'im',
            space: currentRoute.space,
            autoImport: true,
          })
        }
        onNewRole={() =>
          pushRoute({
            name: 'ai-role-card-editor',
            origin: 'im',
            space: currentRoute.space,
          })
        }
        onOpenRoleDetail={(roleCardId) => {
          setRouteStack((prev) => {
            const updated = [...prev];
            const top = updated[updated.length - 1];
            if (top && top.name === 'im-chat') {
              updated[updated.length - 1] = { ...top, initialRightOpen: true };
            }
            return [...updated, { name: 'ai-role-card-detail', roleCardId, space: currentRoute.space }];
          });
        }}
        onSwitchCompanion={async (newRoleCardId, newRoleName, newAvatarUri) => {
          const thread = await getOrCreateImThread(currentRoute.space, newRoleCardId, {
            defaultTitle: newRoleName,
          });
          replaceCurrentRoute({
            initialLeftOpen: true,
            name: 'im-chat',
            roleAvatarUri: newAvatarUri ?? thread.avatarUri,
            roleCardId: newRoleCardId,
            roleName: newRoleName,
            space: currentRoute.space,
            threadId: thread.id,
          });
        }}
        roleAvatarUri={currentRoute.roleAvatarUri}
        roleCardId={currentRoute.roleCardId}
        roleName={currentRoute.roleName}
        space={currentRoute.space}
        threadId={currentRoute.threadId}
      />
    );
  } else if (currentRoute.name === 'ai-role-card-editor') {
    content = (
      <AiRoleCardEditorScreen
        autoImport={currentRoute.autoImport}
        onApplyRoleCard={popRoute}
        onBack={popRoute}
        onStartChatWithRole={async (roleCardId) => {
          if (currentRoute.origin === 'im') {
            const thread = await getOrCreateImThread(currentRoute.space, roleCardId);
            replaceCurrentRoute({
              name: 'im-chat',
              roleAvatarUri: thread.avatarUri,
              roleCardId,
              roleName: thread.title,
              space: currentRoute.space,
              threadId: thread.id,
            });
          } else {
            await startChatWithRoleCard(currentRoute.space, roleCardId);
          }
        }}
        roleCardId={currentRoute.roleCardId}
        space={currentRoute.space}
        threadId={currentRoute.threadId}
      />
    );
  } else if (currentRoute.name === 'ai-ip-picker') {
    content = (
      <AiIpPickerScreen
        onBack={popRoute}
        onSelectIp={(ipId, title, includeIpDocuments) =>
          pushRoute({
            name: 'ai-chat',
            contextTitle: title,
            contextType: 'ip',
            includeIpDocuments,
            ipId,
            space: currentRoute.space,
          })
        }
        space={currentRoute.space}
      />
    );
  } else if (currentRoute.name === 'ai-knowledge-base') {
    content = (
      <AiKnowledgeBaseScreen
        onBack={popRoute}
        onImportMaterial={(knowledgeBaseId) => pushRoute({ name: 'ai-material-import', knowledgeBaseId, space: currentRoute.space })}
        onOpenMaterials={(knowledgeBaseId) => pushRoute({ name: 'ai-material-list', knowledgeBaseId, space: currentRoute.space })}
        onStartChat={(knowledgeBaseId, title) =>
          pushRoute({
            name: 'ai-chat',
            contextTitle: title,
            contextType: 'knowledge_base',
            knowledgeBaseId,
            space: currentRoute.space,
          })
        }
        space={currentRoute.space}
      />
    );
  } else if (currentRoute.name === 'ai-material-import') {
    content = <AiMaterialImportScreen initialSource={currentRoute.initialSource} knowledgeBaseId={currentRoute.knowledgeBaseId} onBack={popRoute} space={currentRoute.space} threadId={currentRoute.threadId} />;
  } else if (currentRoute.name === 'ai-material-list') {
    content = (
      <AiMaterialListScreen
        knowledgeBaseId={currentRoute.knowledgeBaseId}
        onBack={popRoute}
        onOpenDocument={(documentId, title) => pushRoute({ name: 'ai-document-reader', documentId, title, space: currentRoute.space })}
        onOpenMaterialOwner={(group) => {
          if (group.ownerType === 'thread') {
            pushRoute({ name: 'ai-thread-material-list', space: currentRoute.space, threadId: group.ownerId, title: group.ownerLabel });
            return;
          }
          pushRoute({
            name: 'ai-material-list',
            ownerId: group.ownerId,
            ownerTitle: group.ownerLabel,
            ownerType: group.ownerType,
            space: currentRoute.space,
          });
        }}
        ownerId={currentRoute.ownerId}
        ownerTitle={currentRoute.ownerTitle}
        ownerType={currentRoute.ownerType}
        space={currentRoute.space}
      />
    );
  } else if (currentRoute.name === 'ai-thread-material-list') {
    content = (
      <AiMaterialListScreen
        onBack={popRoute}
        onImportMaterial={(threadId, source) => pushRoute({ name: 'ai-material-import', initialSource: source, space: currentRoute.space, threadId })}
        onOpenDocument={(documentId, title) => pushRoute({ name: 'ai-document-reader', documentId, title, space: currentRoute.space })}
        space={currentRoute.space}
        threadId={currentRoute.threadId}
      />
    );
  } else if (currentRoute.name === 'ai-document-reader') {
    content = (
      <AiDocumentReaderScreen
        documentId={currentRoute.documentId}
        fileName={currentRoute.fileName}
        fileUri={currentRoute.fileUri}
        locator={currentRoute.locator}
        mimeType={currentRoute.mimeType}
        onBack={popRoute}
        space={currentRoute.space}
        title={currentRoute.title}
      />
    );
  } else if (currentRoute.name === 'ai-history') {
    content = (
      <AiHistoryScreen
        onBack={popRoute}
        onOpenThread={(thread) =>
          openAiChatRoute({
            name: 'ai-chat',
            composerEntranceReason: 'open_thread',
            contextTitle: thread.title,
            contextType: thread.contextType,
            includeIpDocuments: thread.includeIpDocuments,
            ipId: thread.boundIpId ?? undefined,
            knowledgeBaseId: thread.boundKnowledgeBaseId ?? undefined,
            space: currentRoute.space,
            threadId: thread.id,
          })
        }
        space={currentRoute.space}
      />
    );
  } else if (currentRoute.name === 'placeholder') {
    content = <PlaceholderScreen description={currentRoute.description} onBack={popRoute} title={currentRoute.title} />;
  } else if (currentRoute.name === 'import-development') {
    content = isDevToolsEnabled ? (
      <ImportDevelopmentScreen onBack={popRoute} />
    ) : (
      <PlaceholderScreen
        description="这个入口仅用于开发回归，非开发环境下不会显示。"
        onBack={popRoute}
        title="开发入口不可用"
      />
    );
  } else if (currentRoute.name === 'root') {
    // Root tabs are always mounted via rootTabContent above the overlay layer.
    // No overlay content is needed when the user is at the root level.
    content = null;
  }
    return content;
  };

  return (
    <GestureHandlerRootView style={styles.gestureRoot}>
      <SafeAreaProvider>
      <KeyboardProvider>
      <RootOverlayProvider>
      <AppToastProvider>
        <AppUpdateAppliedNotice isReady={isReady} />
        <AppOtaUpdateFetchNotice isReady={isReady} />
        <View style={{ flex: 1 }}>
          {/* Always-mounted base layer: root tab pager stays alive under overlays */}
          <View collapsable={false} style={StyleSheet.absoluteFill} pointerEvents={currentRoute.name === 'root' ? 'auto' : 'none'}>
            <RouteFocusProvider focused={currentRoute.name === 'root'} overlayScope="root">
              {rootTabContent}
            </RouteFocusProvider>
          </View>
          {/* Scoped overlay host for root tabs (above BottomTabBar, physically below pushed routeStack) */}
          <RootOverlayHost scope="root" style={{ zIndex: 9 }} />
          
          {/* Overlays: keep top-2 routes (plus active chat routes) live-mounted; suspend deeper buried screens to cap memory */}
          {routeStack.map((route, index) => {
            const isTop = index === routeStack.length - 1;
            const shouldMountRoute =
              index >= routeStack.length - 2 ||
              route.name === 'ai-chat' ||
              route.name === 'im-chat';
            if (!shouldMountRoute) return null;
            const routeWrapperKey =
              route.name === 'image-viewer' && route.routeKey
                ? `${route.routeKey}-${index}`
                : `${route.name}-${index}`;
            const routeSpace: PixorySpace = 'space' in route ? route.space : activeSpace;
            const liveToken = libraryRefreshTokens[routeSpace];
            const effectiveRefreshToken = isTop
              ? liveToken
              : (routeRefreshTokenCacheRef.current.get(routeWrapperKey) ?? liveToken);
            if (isTop) {
              routeRefreshTokenCacheRef.current.set(routeWrapperKey, liveToken);
            }
            const routeContent = renderRouteContent(route, index, effectiveRefreshToken);
            if (routeContent == null) return null;
            return (
              <View
                collapsable={isTop ? false : undefined}
                key={routeWrapperKey}
                style={[StyleSheet.absoluteFill, { zIndex: 10 + index }]}
                pointerEvents={isTop ? 'auto' : 'none'}
              >
                <RouteFocusProvider focused={isTop} overlayScope={routeWrapperKey}>
                  {routeContent}
                </RouteFocusProvider>
                <RootOverlayHost scope={routeWrapperKey} style={{ zIndex: 500 }} />
              </View>
            );
          })}
          {/* Tab bar: kept mounted (hidden off-root) so exiting IP Detail never remounts Skia Canvas or hitches */}
          {baseRootRoute ? (
            <FloatingRootFooter
              activeTab={baseRootRoute.tab}
              appReady={isReady}
              hidden={
                currentRoute.name !== 'root' ||
                (isImSecondFloorActive && baseRootRoute.tab === 'im') ||
                (isOrganizeSelectionActive && baseRootRoute.tab === 'organize')
              }
              onSelectTab={switchRootTab}
              refreshToken={rootLibraryRefreshToken}
              scrollOffset={globalScrollOffset}
              space={activeSpace}
            />
          ) : null}
          {/* Same stacking context: close flight (zIndex: 2) tucks strictly BEHIND FloatingRootFooter (zIndex: 4); open flight (zIndex: 18) rides above routeStack */}
          <IpHeroTransitionOverlay />
        </View>
        <RootOverlayHost measureOrigin />
        <LazyMountedOverlay visible={personalUnlockVisible}>
          <PersonalUnlockModal
            hasCredential={personalCredentialAvailable}
            loading={personalAuthBusy}
            lockedUntil={personalLockedUntil}
            onChangePassword={updatePersonalPassword}
            onClose={() => setPersonalUnlockVisible(false)}
            onResetPersonalData={resetPersonalDataFromSettings}
            onSetup={setupPersonalSpace}
            onUnlock={unlockPersonalSpace}
            visible={personalUnlockVisible}
          />
        </LazyMountedOverlay>
        <LazyMountedOverlay visible={Boolean(availableUpdate)}>
          <AppDialog
            actionLayout="primaryThenSplit"
            backgroundVariant="home"
            compactActions
            message={availableUpdate?.message}
            onClose={() => setAvailableUpdate(null)}
            onPrimary={openAvailableUpdate}
            primaryLabel="去更新"
            secondaryLabel="稍后"
            tertiaryLabel="跳过此版本"
            onTertiary={skipAvailableUpdate}
            title={availableUpdate?.title ?? '发现 Pixory 新版本'}
            visible={Boolean(availableUpdate)}
          >
            {availableUpdate?.releaseNotes.length ? (
              <ScrollView
                bounces={false}
                contentContainerStyle={styles.updateNotes}
                nestedScrollEnabled={true}
                showsVerticalScrollIndicator={true}
                style={styles.updateNotesScroll}
              >
                <Text style={styles.updateVersion}>最新版本 {availableUpdate.version}</Text>
                {availableUpdate.releaseNotes.map((note, index) => (
                  <Text key={`${note}-${index}`} style={styles.updateNote}>
                    {note}
                  </Text>
                ))}
              </ScrollView>
            ) : availableUpdate ? (
              <Text style={styles.updateVersion}>最新版本 {availableUpdate.version}</Text>
            ) : null}
          </AppDialog>
        </LazyMountedOverlay>
        <LazyMountedOverlay visible={Boolean(availableAnnouncement) && !availableUpdate}>
          <AppDialog
            message={availableAnnouncement?.message}
            onClose={dismissAvailableAnnouncement}
            onPrimary={dismissAvailableAnnouncement}
            primaryLabel={availableAnnouncement?.actionLabel ?? '知道了'}
            secondaryLabel="关闭"
            title={availableAnnouncement?.title ?? '公告'}
            visible={Boolean(availableAnnouncement) && !availableUpdate}
          >
            {availableAnnouncement?.detailLines.length ? (
              <ScrollView
                bounces={false}
                contentContainerStyle={styles.updateNotes}
                nestedScrollEnabled={true}
                showsVerticalScrollIndicator={true}
                style={styles.updateNotesScroll}
              >
                {availableAnnouncement.detailLines.map((line, index) => (
                  <Text key={`${line}-${index}`} style={styles.updateNote}>
                    {line}
                  </Text>
                ))}
              </ScrollView>
            ) : null}
          </AppDialog>
        </LazyMountedOverlay>
        <PersonalStealthCurtain
          space={activeSpace === 'personal' || (currentRoute.name !== 'root' && 'space' in currentRoute && currentRoute.space === 'personal') ? 'personal' : 'normal'}
        />
        <StatusBar style="dark" />
      </AppToastProvider>
      </RootOverlayProvider>
      </KeyboardProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

function FloatingFooterProvider({
  children,
  space = 'normal',
}: {
  children: React.ReactNode;
  space?: PixorySpace;
}) {
  const stableBottomInset = useStableBottomInset();
  const { resolvedStyle } = useBottomTabBarStylePreference(space);
  const { totalFooterHeight } = resolveFloatingBottomBarMetrics(stableBottomInset);
  const effectiveFooterHeight =
    totalFooterHeight + resolveBottomBarStyleExtraHeight(resolvedStyle);
  return <FloatingFooterContext.Provider value={effectiveFooterHeight}>{children}</FloatingFooterContext.Provider>;
}

function FloatingRootFooter({
  activeTab,
  appReady = false,
  onSelectTab,
  refreshToken = 0,
  scrollOffset,
  space,
  hidden = false,
}: {
  activeTab: RootTabKey;
  appReady?: boolean;
  onSelectTab: (tab: RootTabKey) => void;
  refreshToken?: number;
  scrollOffset?: SharedValue<number>;
  space: PixorySpace;
  hidden?: boolean;
}) {
  const { showToast } = useToast();
  const [imUnread, setImUnread] = useState(0);
  const [switcherVisible, setSwitcherVisible] = useState(false);
  const [holdScrubActive, setHoldScrubActive] = useState(false);
  const [showPressHintCaption, setShowPressHintCaption] = useState(false);
  const switcherRef = useRef<BottomTabBarQuickSwitcherHandle | null>(null);
  const hintDismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hintStartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hintResolvedRef = useRef(false);
  const hintInFlightRef = useRef(false);
  const [homeStyleMode] = useHomePageStylePreference(space);
  const [organizeStyleMode] = useOrganizePageStylePreference(space);
  const {
    resolvedStyle: bottomBarStyleMode,
    autoRandomEnabled,
    dampingLevel,
    applySwitcherSelection,
  } = useBottomTabBarStylePreference(space);
  const isSoftMistTab = activeTab === 'im' || activeTab === 'ai' || activeTab === 'me';
  const isGalleryAccentTab = activeTab === 'home' || activeTab === 'organize';
  const { theme: softMistTheme } = useUserSoftMistBackdrop(space, { enabled: isSoftMistTab });
  const dockDominantHex = useDockDominantHex({
    space,
    enabled: isGalleryAccentTab,
    refreshToken,
  });
  const reducedMotion = useReducedMotion();
  const footerTranslateY = useSharedValue(hidden ? 120 : 0);
  const footerOpacity = useSharedValue(hidden ? 0 : 1);
  const hintPressYSV = useSharedValue(0);
  const hintPressScaleSV = useSharedValue(1);
  const hintCaptionOpacitySV = useSharedValue(0);
  // 底部导航栏全站统一透明样式，按所在板块叠加对应底色贴底半高渐隐防底缝露字
  const bottomBarSurfaceTone = 'transparent' as const;
  // Normal space unifies all 5 root tabs onto warm translucent white glass; darkroom smoked glass is strictly Personal space.
  const bottomBarVisualMode = space === 'personal' ? 'dark' : 'light';
  const bottomBarFadeMaskColor =
    activeTab === 'organize' && organizeStyleMode === 'immersive'
      ? undefined
      : isSoftMistTab
        ? softMistTheme.bottomMistColor
        : activeTab === 'home' && homeStyleMode === 'gallery'
          ? '#FAFAF8'
          : '#F6F6F7';

  const cancelFirstLaunchHint = useCallback(() => {
    if (hintStartTimerRef.current !== null) {
      clearTimeout(hintStartTimerRef.current);
      hintStartTimerRef.current = null;
    }
    if (hintDismissTimerRef.current !== null) {
      clearTimeout(hintDismissTimerRef.current);
      hintDismissTimerRef.current = null;
    }
    cancelAnimation(hintPressYSV);
    cancelAnimation(hintPressScaleSV);
    cancelAnimation(hintCaptionOpacitySV);
    hintPressYSV.value = withTiming(0, { duration: 140 });
    hintPressScaleSV.value = withTiming(1, { duration: 140 });
    hintCaptionOpacitySV.value = withTiming(0, { duration: 160 });
    setShowPressHintCaption(false);
  }, [hintCaptionOpacitySV, hintPressScaleSV, hintPressYSV]);

  useEffect(() => {
    return () => {
      if (hintStartTimerRef.current !== null) clearTimeout(hintStartTimerRef.current);
      if (hintDismissTimerRef.current !== null) clearTimeout(hintDismissTimerRef.current);
    };
  }, []);

  // One-time subtle first-launch press-down breathing hint on the bottom bar (never repeats once shown)
  useEffect(() => {
    if (!appReady || hidden || switcherVisible || hintResolvedRef.current || hintInFlightRef.current) {
      return;
    }
    hintInFlightRef.current = true;
    let cancelled = false;
    void getBottomTabBarLongPressHintSeen()
      .then((seen) => {
        hintInFlightRef.current = false;
        if (seen) {
          hintResolvedRef.current = true;
          return;
        }
        if (cancelled) return;
        hintStartTimerRef.current = setTimeout(() => {
          hintStartTimerRef.current = null;
          if (cancelled || hintResolvedRef.current) return;
          hintResolvedRef.current = true;
          markBottomTabBarLongPressHintSeen();
          setShowPressHintCaption(true);
          if (reducedMotion) {
            hintCaptionOpacitySV.value = withSequence(
              withTiming(0.75, { duration: 220 }),
              withDelay(2400, withTiming(0, { duration: 300 })),
            );
          } else {
            // Two calm, gentle downward breathing press cues inviting long-press discovery
            hintPressYSV.value = withSequence(
              withTiming(2.8, { duration: 360, easing: Easing.inOut(Easing.quad) }),
              withDelay(180, withTiming(0, { duration: 340, easing: Easing.out(Easing.cubic) })),
              withDelay(320, withTiming(2.8, { duration: 360, easing: Easing.inOut(Easing.quad) })),
              withDelay(180, withTiming(0, { duration: 340, easing: Easing.out(Easing.cubic) })),
            );
            hintPressScaleSV.value = withSequence(
              withTiming(0.984, { duration: 360, easing: Easing.inOut(Easing.quad) }),
              withDelay(180, withTiming(1, { duration: 340, easing: Easing.out(Easing.cubic) })),
              withDelay(320, withTiming(0.984, { duration: 360, easing: Easing.inOut(Easing.quad) })),
              withDelay(180, withTiming(1, { duration: 340, easing: Easing.out(Easing.cubic) })),
            );
            hintCaptionOpacitySV.value = withSequence(
              withTiming(0.76, { duration: 300, easing: Easing.out(Easing.cubic) }),
              withDelay(2300, withTiming(0, { duration: 420, easing: Easing.in(Easing.cubic) })),
            );
          }
          hintDismissTimerRef.current = setTimeout(() => {
            hintDismissTimerRef.current = null;
            setShowPressHintCaption(false);
          }, 3200);
        }, 1200);
      })
      .catch(() => {
        hintInFlightRef.current = false;
      });
    return () => {
      cancelled = true;
      if (hintStartTimerRef.current !== null) {
        clearTimeout(hintStartTimerRef.current);
        hintStartTimerRef.current = null;
      }
    };
  }, [
    appReady,
    hidden,
    hintCaptionOpacitySV,
    hintPressScaleSV,
    hintPressYSV,
    reducedMotion,
    switcherVisible,
  ]);

  // Auto-close switcher if user navigates away from root or footer becomes hidden
  useEffect(() => {
    if (hidden && switcherVisible) {
      setSwitcherVisible(false);
      setHoldScrubActive(false);
    }
  }, [hidden, switcherVisible]);

  useEffect(() => {
    cancelAnimation(footerTranslateY);
    cancelAnimation(footerOpacity);
    if (reducedMotion) {
      footerTranslateY.value = hidden ? 120 : 0;
      footerOpacity.value = hidden ? 0 : 1;
      return;
    }
    footerTranslateY.value = withTiming(hidden ? 120 : 0, {
      duration: 210,
      easing: Easing.out(Easing.cubic),
    });
    footerOpacity.value = withTiming(hidden ? 0 : 1, {
      duration: 170,
      easing: Easing.out(Easing.cubic),
    });
  }, [footerOpacity, footerTranslateY, hidden, reducedMotion]);

  const animatedFooterStyle = useAnimatedStyle(() => ({
    opacity: switcherVisible ? 0 : footerOpacity.value,
    transform: [
      { translateY: footerTranslateY.value + hintPressYSV.value },
      { scale: hintPressScaleSV.value },
    ],
  }));

  const hintCaptionAnimatedStyle = useAnimatedStyle(() => ({
    opacity: hintCaptionOpacitySV.value,
  }));

  const handleLongPressBar = useCallback(() => {
    hintResolvedRef.current = true;
    cancelFirstLaunchHint();
    markBottomTabBarLongPressHintSeen();
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    switcherRef.current?.beginScrub(autoRandomEnabled ? 'random' : bottomBarStyleMode);
    setHoldScrubActive(true);
    setSwitcherVisible(true);
  }, [autoRandomEnabled, bottomBarStyleMode, cancelFirstLaunchHint]);

  const handleLongPressScrubDelta = useCallback((dx: number) => {
    switcherRef.current?.scrubByDelta(dx);
  }, []);

  const handleLongPressScrubEnd = useCallback(() => {
    setHoldScrubActive(false);
    switcherRef.current?.endScrub();
  }, []);

  const handleSwitcherCancel = useCallback(() => {
    setSwitcherVisible(false);
    setHoldScrubActive(false);
  }, []);

  const handleSwitcherConfirm = useCallback(
    (result: BottomTabBarQuickSwitcherResult) => {
      setSwitcherVisible(false);
      setHoldScrubActive(false);
      if (result.changed) {
        applySwitcherSelection({
          resolvedStyle: result.resolvedStyle,
          autoRandomEnabled: result.autoRandomEnabled,
          dampingLevel: result.dampingLevel,
        });
        void getBottomTabBarSwitcherTipSeen().then((seen) => {
          if (seen) return;
          markBottomTabBarSwitcherTipSeen();
          showToast({
            message: '底栏样式与自由滑动可在「我的 - 设置 - 外观设置」中调整',
            tone: 'info',
            durationMs: 3600,
          });
        });
      }
    },
    [applySwitcherSelection, showToast],
  );

  useEffect(() => {
    let mounted = true;
    const fetchUnread = () => {
      void getTotalImUnreadCount(space).then((c) => {
        if (mounted) setImUnread(c);
      });
    };
    fetchUnread();
    const unsub = GlobalHeartbeatEngine.shared.subscribe((_, targetSpace) => {
      if (!targetSpace || targetSpace === space) {
        fetchUnread();
      }
    });
    return () => {
      mounted = false;
      unsub();
    };
  }, [space]);

  const handleClearAllImUnread = useCallback(async () => {
    setImUnread(0);
    try {
      await clearAllImUnread(space);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } catch (err) {
      console.warn('[App] clearAllImUnread failed:', err);
    }
  }, [space]);

  const footerPointerEvents =
    hidden || (switcherVisible && !holdScrubActive) ? 'none' : 'box-none';

  return (
    <>
      <Animated.View
        importantForAccessibility={hidden || switcherVisible ? 'no-hide-descendants' : 'auto'}
        pointerEvents={footerPointerEvents}
        style={[
          {
            position: 'absolute',
            bottom: 0,
            left: 0,
            right: 0,
            zIndex: 4,
          },
          animatedFooterStyle,
        ]}
      >
        {showPressHintCaption && !switcherVisible ? (
          <Animated.View
            pointerEvents="none"
            style={[
              {
                alignItems: 'center',
                marginBottom: 6,
              },
              hintCaptionAnimatedStyle,
            ]}
          >
            <Text
              allowFontScaling={false}
              style={{
                color: bottomBarVisualMode === 'dark' ? 'rgba(244, 241, 234, 0.72)' : 'rgba(24, 24, 27, 0.56)',
                fontSize: 11,
                fontWeight: '500',
                letterSpacing: 0.4,
              }}
            >
              长按底栏可切换样式
            </Text>
          </Animated.View>
        ) : null}
        <BottomTabBar
          activeTab={activeTab}
          barStyle={bottomBarStyleMode}
          dampingLevel={dampingLevel}
          dominantHex={dockDominantHex}
          fadeMaskColor={bottomBarFadeMaskColor}
          imUnreadCount={switcherVisible ? 0 : imUnread}
          onClearAllImUnread={handleClearAllImUnread}
          onLongPressBar={handleLongPressBar}
          onLongPressScrubDelta={handleLongPressScrubDelta}
          onLongPressScrubEnd={handleLongPressScrubEnd}
          onSelectTab={onSelectTab}
          onUserInteract={cancelFirstLaunchHint}
          space={space}
          surfaceTone={bottomBarSurfaceTone}
          visualMode={bottomBarVisualMode}
        />
      </Animated.View>

      <BottomTabBarQuickSwitcher
        activeTab={activeTab}
        dominantHex={dockDominantHex}
        fadeMaskColor={bottomBarFadeMaskColor}
        initialAutoRandom={autoRandomEnabled}
        initialDamping={dampingLevel}
        initialStyle={bottomBarStyleMode}
        onCancel={handleSwitcherCancel}
        onConfirm={handleSwitcherConfirm}
        ref={switcherRef}
        space={space}
        visible={switcherVisible}
        visualMode={bottomBarVisualMode}
      />
    </>
  );
}

function AppUpdateAppliedNotice({ isReady }: { isReady: boolean }) {
  const notifiedUpdateIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isReady || !Updates.isEnabled || Updates.isEmbeddedLaunch || !Updates.updateId) {
      return undefined;
    }

    const updateId = Updates.updateId;
    if (notifiedUpdateIdRef.current === updateId) {
      return undefined;
    }

    let isMounted = true;
    void runWithDatabaseSpace('normal', async (db) => {
      const lastNoticeId = await settingsRepository.getLastAppliedUpdateNoticeId(db);
      if (lastNoticeId === updateId) {
        return false;
      }
      await settingsRepository.setLastAppliedUpdateNoticeId(db, updateId);
      return true;
    })
      .then((shouldShowNotice) => {
        if (!isMounted || !shouldShowNotice) {
          return;
        }
        notifiedUpdateIdRef.current = updateId;
        // 静默更新：启动生效时不弹出 toast
      })
      .catch((error) => {
        console.warn('Pixory applied update notice failed.', {
          message: error instanceof Error ? error.message : 'unknown applied update notice error',
        });
      });

    return () => {
      isMounted = false;
    };
  }, [isReady]);

  return null;
}

function AppOtaUpdateFetchNotice({ isReady }: { isReady: boolean }) {
  const hasCheckedRef = useRef(false);

  useEffect(() => {
    if (!isReady || !Updates.isEnabled || hasCheckedRef.current) {
      return undefined;
    }

    hasCheckedRef.current = true;
    let isMounted = true;
    void Updates.checkForUpdateAsync()
      .then(async (checkResult) => {
        if (!isMounted || !checkResult.isAvailable) {
          return;
        }
        // 静默更新：发现更新时不弹 toast，后台拉取
        const fetchResult = await Updates.fetchUpdateAsync();
        if (!isMounted || (!fetchResult.isNew && !fetchResult.isRollBackToEmbedded)) {
          return;
        }
        // 静默更新：拉取完成时不弹 toast，下次打开自动生效
      })
      .catch((error) => {
        console.warn('Pixory OTA update fetch notice failed.', {
          message: error instanceof Error ? error.message : 'unknown OTA update fetch notice error',
        });
      });

    return () => {
      isMounted = false;
    };
  }, [isReady]);

  return null;
}

const styles = StyleSheet.create({
  gestureRoot: {
    flex: 1,
    backgroundColor: colors.background.page,
  },
  stateScreen: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  startupFallback: {
    alignItems: 'center',
    backgroundColor: '#4a7bf7', // Matches the native Android splash during the React hand-off.
    flex: 1,
    justifyContent: 'center',
    padding: spacing[5],
  },
  stateCard: {
    alignSelf: 'stretch',
    backgroundColor: colors.background.surface,
    borderColor: colors.border.default,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    gap: spacing[4],
    padding: spacing[6],
    width: '100%',
  },
  title: {
    ...typography.textStyles.navTitle,
    textAlign: 'center',
  },
  message: {
    ...typography.textStyles.body,
    textAlign: 'center',
  },
  updateNotesScroll: {
    maxHeight: 220,
    flexShrink: 1,
  },
  updateNotes: {
    gap: spacing[2],
    paddingVertical: spacing[1],
  },
  floatingAnchor: {
    top: spacing[3],
  },
  updateVersion: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  updateNote: {
    ...typography.textStyles.body,
    color: colors.text.body,
    lineHeight: 22,
  },
});






