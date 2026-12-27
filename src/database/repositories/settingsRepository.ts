import type { SQLiteDatabase } from 'expo-sqlite';
import { getRegisteredDatabaseSpace } from '../databaseSpaceRegistry';
import { markAiAppearanceMutated } from '../../services/aiHomeMutationEvents';
import type { AppSettingRecord, ImageSortOrder, IpSortOrder } from '../types';
import { createTimestamp } from '../utils';
import {
  DEFAULT_GALLERY_DENSITY_STATE,
  normalizeAssetListViewMode,
  normalizeCardPresentationMode,
  normalizeGalleryDensityState,
  type AssetCardPresentationMode,
  type AssetListViewMode,
  type GalleryDensityState,
} from '../../utils/galleryDensityPolicy';
import {
  normalizeMoodboardConfig,
  type CollectionMoodboardConfig,
} from '../../utils/moodboardTemplates';

const PROFILE_AVATAR_KEY = 'profileAvatarUri';
const PROFILE_NICKNAME_KEY = 'profileNickname';
const RECENT_IMPORT_GROUP_IDS_KEY = 'recentImportGroupIds';
const LAST_BACKUP_AT_KEY = 'lastBackupAt';
const BACKUP_EXPORT_DIRECTORY_URI_KEY = 'backupExportDirectoryUri';
const SKIPPED_UPDATE_VERSION_KEY = 'skippedUpdateVersionKey';
const DISMISSED_ANNOUNCEMENT_ID_KEY = 'dismissedAnnouncementId';
const LAST_APPLIED_UPDATE_NOTICE_ID_KEY = 'lastAppliedUpdateNoticeId';
export const AI_DEFAULT_CHAT_PROVIDER_ID_KEY = 'aiDefaultChatProviderId';
export const AI_PROVIDER_PROMPT_CACHE_ENABLED_KEY = 'aiProviderPromptCacheEnabled';
export const AI_PROVIDER_PROMPT_CACHE_DISABLED_PROVIDER_IDS_KEY = 'aiProviderPromptCacheDisabledProviderIds';
export const AI_PROVIDER_PROMPT_CACHE_TTL_MS_KEY = 'aiProviderPromptCacheTtlMs';
export const DIAGNOSTICS_ENABLED_KEY = 'diagnosticsEnabled';
export const DIAGNOSTICS_RETENTION_DAYS_KEY = 'diagnosticsRetentionDays';
export const DIAGNOSTICS_MAX_EVENTS_KEY = 'diagnosticsMaxEvents';
export const SYSTEM_ASSISTANT_ENABLED_KEY = 'systemAssistantEnabled';
export const FILE_TRANSFER_ENABLED_KEY = 'fileTransferEnabled';
export const AI_WEB_SEARCH_DEFAULT_ENABLED_KEY = 'aiWebSearchDefaultEnabled';

export const MEMORY_MAINTENANCE_MODE_KEY = 'memoryMaintenanceMode';
export const MEMORY_MAINTENANCE_PROVIDER_ID_KEY = 'memoryMaintenanceProviderId';
export const MEMORY_MAINTENANCE_MODEL_ID_KEY = 'memoryMaintenanceModelId';
export const MEMORY_MAINTENANCE_LAST_TEST_AT_KEY = 'memoryMaintenanceLastTestAt';
export const MEMORY_MAINTENANCE_LAST_TEST_STATUS_KEY = 'memoryMaintenanceLastTestStatus';
export const MEMORY_MAINTENANCE_LAST_TEST_MESSAGE_KEY = 'memoryMaintenanceLastTestMessage';
export const MEMORY_MAINTENANCE_TESTED_PROVIDER_ID_KEY = 'memoryMaintenanceTestedProviderId';
export const MEMORY_MAINTENANCE_TESTED_MODEL_ID_KEY = 'memoryMaintenanceTestedModelId';
export const MEMORY_MAINTENANCE_TESTED_BASE_URL_HASH_KEY = 'memoryMaintenanceTestedBaseUrlHash';
export const ASSET_LIST_VIEW_MODE_KEY = 'assetListViewMode';
export const ASSET_LIST_DENSITY_STATE_KEY = 'assetListDensityState';
export const ASSET_LIST_CARD_PRESENTATION_KEY = 'assetListCardPresentation';
export const ASSET_LIST_SORT_ORDER_KEY = 'assetListSortOrder';
export const COLLECTION_MOODBOARD_CONFIG_KEY_PREFIX = 'collectionMoodboardConfig:';

export interface CollectionMoodboardBackupEntry {
  targetType: 'group' | 'tag';
  targetId: number;
  config: CollectionMoodboardConfig;
}

export function buildCollectionMoodboardConfigKey(targetType: 'group' | 'tag', targetId: number): string {
  return `${COLLECTION_MOODBOARD_CONFIG_KEY_PREFIX}${targetType}:${targetId}`;
}
export const IP_LIST_SORT_ORDER_KEY = 'ipListSortOrder';
export const IMAGE_IMPORT_SOURCE_MODE_KEY = 'imageImportSourceMode';
export const VIDEO_IMPORT_NAMING_MODE_KEY = 'videoImportNamingMode';
export const IMAGE_MEDIA_PICKER_SOURCE_KEY = 'imageMediaPickerSource';
export const VIDEO_MEDIA_PICKER_SOURCE_KEY = 'videoMediaPickerSource';
export const MOVE_IMPORT_WARNING_DISMISSED_KEY = 'moveImportWarningDismissed';
export const VIDEO_PREVIEW_MODE_KEY = 'videoPreviewMode';
export const AI_CHAT_GUIDE_SEEN_KEY = 'aiChatGuideSeen';
export const AI_CHAT_GUIDE_SEEN_EPOCH = 'push_scale_always_on_20261023';
export const AI_HISTORY_LONG_MESSAGE_FOLDING_ENABLED_KEY = 'aiHistoryLongMessageFoldingEnabled';
export const AI_STREAMING_PACING_MODE_KEY = 'aiStreamingPacingMode';
export const AI_SIDEBAR_STYLE_MODE_KEY = 'aiSidebarStyleMode';
export const AI_SIDEBAR_SPATIAL_PRESET_KEY = 'aiSidebarSpatialPreset';
export const PROFILE_PAGE_STYLE_MODE_KEY = 'profilePageStyleMode';
export const HOME_PAGE_STYLE_MODE_KEY = 'homePageStyleMode';
export const ORGANIZE_PAGE_STYLE_MODE_KEY = 'organizePageStyleMode';
export const ORGANIZE_GROUP_LAYOUT_KEY = 'organizeGroupLayout';
export const PROFILE_AVATAR_RADIUS_KEY = 'profileAvatarRadius';
export const PROFILE_AVATAR_FRAME_ENABLED_KEY = 'profileAvatarFrameEnabled';
export const BOTTOM_TAB_BAR_STYLE_MODE_KEY = 'bottom_tab_bar_style_mode';
export const BOTTOM_TAB_BAR_AUTO_RANDOM_ENABLED_KEY = 'bottom_tab_bar_auto_random_enabled';
export const BOTTOM_TAB_BAR_LAST_RANDOM_STYLE_KEY = 'bottom_tab_bar_last_random_style';
export const BOTTOM_TAB_BAR_LAST_RANDOM_AT_KEY = 'bottom_tab_bar_last_random_at';
export const BOTTOM_TAB_BAR_DAMPING_LEVEL_KEY = 'bottom_tab_bar_damping_level';
export const BOTTOM_TAB_BAR_LONG_PRESS_HINT_SEEN_KEY = 'bottom_tab_bar_long_press_hint_seen';
export const BOTTOM_TAB_BAR_SWITCHER_TIP_SEEN_KEY = 'bottom_tab_bar_switcher_tip_seen';
export const CHAT_AVATAR_RADIUS_KEY = 'chatAvatarRadius';
export const CHAT_BUBBLE_RADIUS_KEY = 'chatBubbleRadius';
export const CHAT_USER_BUBBLE_COLOR_KEY = 'chatUserBubbleColor';
export const CHAT_ASSISTANT_BUBBLE_COLOR_KEY = 'chatAssistantBubbleColor';
export const CHAT_FONT_SIZE_GEAR_KEY = 'chatFontSizeGear';
export const CHAT_LETTER_SPACING_GEAR_KEY = 'chatLetterSpacingGear';
export const CHAT_LINE_HEIGHT_GEAR_KEY = 'chatLineHeightGear';
export const CHAT_PARAGRAPH_SPACING_GEAR_KEY = 'chatParagraphSpacingGear';

export const NOTIFICATION_ENABLED_KEY = 'notificationEnabled';
export const NOTIFICATION_SHOW_CONTENT_KEY = 'notificationShowContent';
export const NOTIFICATION_SHOW_AVATAR_KEY = 'notificationShowAvatar';
export const NOTIFICATION_DND_ENABLED_KEY = 'notificationDndEnabled';
export const NOTIFICATION_DND_START_KEY = 'notificationDndStart';
export const NOTIFICATION_DND_END_KEY = 'notificationDndEnd';
export const NOTIFICATION_VIBRATION_ENABLED_KEY = 'notificationVibrationEnabled';

export interface NotificationSettingsRecord {
  enabled: boolean;
  showContent: boolean;
  showAvatar: boolean;
  dndEnabled: boolean;
  dndStart: string;
  dndEnd: string;
  vibrationEnabled: boolean;
}

export type { AssetListViewMode, AssetCardPresentationMode, GalleryDensityState };
export type ImageImportSourceMode = 'copy' | 'move';
export type MediaPickerSource = 'album' | 'files';
export type VideoImportNamingMode = 'generated' | 'preserveOriginal';
export type VideoPreviewMode = 'list' | 'grid';
export type MemoryMaintenanceMode = 'auto' | 'follow_chat' | 'deepseek_flash' | 'custom';
export type AiStreamingPacingMode = 'continuous' | 'typewriter';
export type AiSidebarStyleMode = 'classic' | 'push_scale';
export type AiSidebarSpatialPreset = 'level_1' | 'level_2' | 'level_3' | 'level_4' | 'level_5';
export type ProfilePageStyleMode = 'minimalist' | 'classic';
export type HomePageStyleMode = 'gallery' | 'minimalist';
export type OrganizePageStyleMode = 'immersive' | 'minimalist';
export type OrganizeGroupLayoutMode = 'poster' | 'wide';
export type BottomTabBarConcreteStyleMode =
  | 'ink_ribbon'
  | 'drawer_bookmarks'
  | 'spotlight_track'
  | 'vernier_rail'
  | 'parabolic_droplet'
  | 'liquid_lens';
export type BottomTabBarDampingLevel = 'low' | 'medium' | 'high' | 'off';
export type TypographyGear = 'gear_1' | 'gear_2' | 'gear_3' | 'gear_4' | 'gear_5';

export const VALID_BOTTOM_TAB_BAR_STYLE_MODES: readonly BottomTabBarConcreteStyleMode[] = [
  'ink_ribbon',
  'drawer_bookmarks',
  'spotlight_track',
  'vernier_rail',
  'parabolic_droplet',
  'liquid_lens',
] as const;

export const VALID_BOTTOM_TAB_BAR_DAMPING_LEVELS: readonly BottomTabBarDampingLevel[] = [
  'low',
  'medium',
  'high',
  'off',
] as const;

export function isBottomTabBarConcreteStyleMode(
  value: string | null | undefined,
): value is BottomTabBarConcreteStyleMode {
  return Boolean(
    value && VALID_BOTTOM_TAB_BAR_STYLE_MODES.includes(value as BottomTabBarConcreteStyleMode),
  );
}

export function isBottomTabBarDampingLevel(
  value: string | null | undefined,
): value is BottomTabBarDampingLevel {
  return Boolean(
    value && VALID_BOTTOM_TAB_BAR_DAMPING_LEVELS.includes(value as BottomTabBarDampingLevel),
  );
}

const VALID_TYPOGRAPHY_GEARS: TypographyGear[] = [
  'gear_1',
  'gear_2',
  'gear_3',
  'gear_4',
  'gear_5',
];

function isTypographyGear(value: string | null | undefined): value is TypographyGear {
  return Boolean(value && VALID_TYPOGRAPHY_GEARS.includes(value as TypographyGear));
}

const VALID_SIDEBAR_SPATIAL_PRESETS: AiSidebarSpatialPreset[] = [
  'level_1',
  'level_2',
  'level_3',
  'level_4',
  'level_5',
];

function isAiSidebarSpatialPreset(value: string | null | undefined): value is AiSidebarSpatialPreset {
  return Boolean(value && VALID_SIDEBAR_SPATIAL_PRESETS.includes(value as AiSidebarSpatialPreset));
}

export interface MemoryMaintenanceSettingsRecord {
  memoryMaintenanceMode: MemoryMaintenanceMode;
  memoryMaintenanceProviderId: string | null;
  memoryMaintenanceModelId: string | null;
  memoryMaintenanceLastTestAt: string | null;
  memoryMaintenanceLastTestStatus: string | null;
  memoryMaintenanceLastTestMessage: string | null;
  memoryMaintenanceTestedBaseUrlHash: string | null;
  memoryMaintenanceTestedModelId: string | null;
  memoryMaintenanceTestedProviderId: string | null;
}

export interface DiagnosticsSettingsRecord {
  enabled: boolean;
  retentionDays: number;
  maxEvents: number;
}

export interface AiPromptCacheSettingsRecord {
  enabled: boolean;
  disabledProviderIds: string[];
  providerTtlMs?: Record<string, number>;
}

const SUPPORTED_PROMPT_CACHE_PROVIDER_PROTOCOLS = ['openai_compatible', 'anthropic', 'gemini'] as const;

const VALID_SORT_ORDERS: ImageSortOrder[] = [
  'createdAtDesc',
  'createdAtAsc',
  'updatedAtDesc',
  'updatedAtAsc',
  'lastViewedAtDesc',
  'lastViewedAtAsc',
  'sourceOrderAsc',
  'sourceOrderDesc',
  'chromaAsc',
  'filenameAsc',
  'filenameDesc',
  'fileSizeDesc',
  'fileSizeAsc',
];

function isImageSortOrder(value: string | null): value is ImageSortOrder {
  return Boolean(value && VALID_SORT_ORDERS.includes(value as ImageSortOrder));
}

const VALID_IP_SORT_ORDERS: IpSortOrder[] = [
  'default',
  'createdAtDesc',
  'createdAtAsc',
  'nameAsc',
  'nameDesc',
];

function isIpSortOrder(value: string | null): value is IpSortOrder {
  return Boolean(value && VALID_IP_SORT_ORDERS.includes(value as IpSortOrder));
}

function isMemoryMaintenanceMode(value: string | null): value is MemoryMaintenanceMode {
  return value === 'auto' || value === 'follow_chat' || value === 'deepseek_flash' || value === 'custom';
}

function parseStringArray(value: string | null): string[] {
  if (!value) {
    return [];
  }
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed
          .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          .map((item) => item.trim())
      : [];
  } catch {
    return [];
  }
}

function sanitizeProviderTtlMs(value: Record<string, number>): Record<string, number> | undefined {
  const entries = Object.entries(value)
    .filter((entry): entry is [string, number] =>
      SUPPORTED_PROMPT_CACHE_PROVIDER_PROTOCOLS.includes(entry[0] as typeof SUPPORTED_PROMPT_CACHE_PROVIDER_PROTOCOLS[number])
      && typeof entry[1] === 'number'
      && Number.isFinite(entry[1])
      && entry[1] > 0
    );
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

function parseNumberRecord(value: string | null): Record<string, number> | undefined {
  if (!value) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(value);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return undefined;
    }
    return sanitizeProviderTtlMs(parsed as Record<string, number>);
  } catch {
    return undefined;
  }
}

const HEX_COLOR_REGEX = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export const settingsRepository = {
  async getValue(db: SQLiteDatabase, key: string): Promise<string | null> {
    const row = await db.getFirstAsync<AppSettingRecord>(
      'SELECT key, value, updatedAt FROM app_settings WHERE key = ?',
      key
    );

    return row?.value ?? null;
  },

  async setValue(db: SQLiteDatabase, key: string, value: string | null): Promise<void> {
    const now = createTimestamp();

    await db.runAsync(
      `INSERT INTO app_settings (key, value, updatedAt)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt`,
      key,
      value,
      now
    );
  },

  async getProfileAvatarUri(db: SQLiteDatabase): Promise<string | null> {
    return this.getValue(db, PROFILE_AVATAR_KEY);
  },

  async setProfileAvatarUri(db: SQLiteDatabase, uri: string | null): Promise<void> {
    await this.setValue(db, PROFILE_AVATAR_KEY, uri);
    markAiAppearanceMutated(getRegisteredDatabaseSpace(db) ?? 'normal');
  },

  async getProfileNickname(db: SQLiteDatabase): Promise<string | null> {
    return this.getValue(db, PROFILE_NICKNAME_KEY);
  },

  async setProfileNickname(db: SQLiteDatabase, nickname: string | null): Promise<void> {
    await this.setValue(db, PROFILE_NICKNAME_KEY, nickname);
    markAiAppearanceMutated(getRegisteredDatabaseSpace(db) ?? 'normal');
  },

  async getRecentImportGroupIds(db: SQLiteDatabase): Promise<number[]> {
    const value = await this.getValue(db, RECENT_IMPORT_GROUP_IDS_KEY);
    if (!value) {
      return [];
    }

    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed.filter((item): item is number => Number.isInteger(item) && item > 0) : [];
    } catch {
      return [];
    }
  },

  async rememberImportGroupIds(db: SQLiteDatabase, groupIds: number[]): Promise<void> {
    const current = await this.getRecentImportGroupIds(db);
    const next = [...new Set([...groupIds, ...current])].filter((groupId) => Number.isInteger(groupId) && groupId > 0).slice(0, 5);
    await this.setValue(db, RECENT_IMPORT_GROUP_IDS_KEY, JSON.stringify(next));
  },

  async getLastBackupAt(db: SQLiteDatabase): Promise<string | null> {
    return this.getValue(db, LAST_BACKUP_AT_KEY);
  },

  async setLastBackupAt(db: SQLiteDatabase, value: string): Promise<void> {
    await this.setValue(db, LAST_BACKUP_AT_KEY, value);
  },

  async getBackupExportDirectoryUri(db: SQLiteDatabase): Promise<string | null> {
    return this.getValue(db, BACKUP_EXPORT_DIRECTORY_URI_KEY);
  },

  async setBackupExportDirectoryUri(db: SQLiteDatabase, uri: string | null): Promise<void> {
    await this.setValue(db, BACKUP_EXPORT_DIRECTORY_URI_KEY, uri);
  },

  async getSkippedUpdateVersionKey(db: SQLiteDatabase): Promise<string | null> {
    return this.getValue(db, SKIPPED_UPDATE_VERSION_KEY);
  },

  async setSkippedUpdateVersionKey(db: SQLiteDatabase, value: string | null): Promise<void> {
    await this.setValue(db, SKIPPED_UPDATE_VERSION_KEY, value);
  },

  async getDismissedAnnouncementId(db: SQLiteDatabase): Promise<string | null> {
    return this.getValue(db, DISMISSED_ANNOUNCEMENT_ID_KEY);
  },

  async setDismissedAnnouncementId(db: SQLiteDatabase, value: string | null): Promise<void> {
    await this.setValue(db, DISMISSED_ANNOUNCEMENT_ID_KEY, value);
  },

  async getLastAppliedUpdateNoticeId(db: SQLiteDatabase): Promise<string | null> {
    return this.getValue(db, LAST_APPLIED_UPDATE_NOTICE_ID_KEY);
  },

  async setLastAppliedUpdateNoticeId(db: SQLiteDatabase, value: string | null): Promise<void> {
    await this.setValue(db, LAST_APPLIED_UPDATE_NOTICE_ID_KEY, value);
  },

  async getDefaultAiProviderId(db: SQLiteDatabase): Promise<string | null> {
    return this.getValue(db, AI_DEFAULT_CHAT_PROVIDER_ID_KEY);
  },

  async setDefaultAiProviderId(db: SQLiteDatabase, providerId: string | null): Promise<void> {
    await this.setValue(db, AI_DEFAULT_CHAT_PROVIDER_ID_KEY, providerId);
  },

  async getMemoryMaintenanceSettings(db: SQLiteDatabase): Promise<MemoryMaintenanceSettingsRecord> {
    const memoryMaintenanceMode = await this.getValue(db, MEMORY_MAINTENANCE_MODE_KEY);
    const memoryMaintenanceProviderId = await this.getValue(db, MEMORY_MAINTENANCE_PROVIDER_ID_KEY);
    const memoryMaintenanceModelId = await this.getValue(db, MEMORY_MAINTENANCE_MODEL_ID_KEY);
    const memoryMaintenanceLastTestAt = await this.getValue(db, MEMORY_MAINTENANCE_LAST_TEST_AT_KEY);
    const memoryMaintenanceLastTestStatus = await this.getValue(db, MEMORY_MAINTENANCE_LAST_TEST_STATUS_KEY);
    const memoryMaintenanceLastTestMessage = await this.getValue(db, MEMORY_MAINTENANCE_LAST_TEST_MESSAGE_KEY);
    const memoryMaintenanceTestedProviderId = await this.getValue(db, MEMORY_MAINTENANCE_TESTED_PROVIDER_ID_KEY);
    const memoryMaintenanceTestedModelId = await this.getValue(db, MEMORY_MAINTENANCE_TESTED_MODEL_ID_KEY);
    const memoryMaintenanceTestedBaseUrlHash = await this.getValue(db, MEMORY_MAINTENANCE_TESTED_BASE_URL_HASH_KEY);
    return {
      memoryMaintenanceMode: isMemoryMaintenanceMode(memoryMaintenanceMode) ? memoryMaintenanceMode : 'auto',
      memoryMaintenanceProviderId,
      memoryMaintenanceModelId,
      memoryMaintenanceLastTestAt,
      memoryMaintenanceLastTestStatus,
      memoryMaintenanceLastTestMessage,
      memoryMaintenanceTestedBaseUrlHash,
      memoryMaintenanceTestedModelId,
      memoryMaintenanceTestedProviderId,
    };
  },

  async updateMemoryMaintenanceSettings(db: SQLiteDatabase, patch: Partial<MemoryMaintenanceSettingsRecord>): Promise<MemoryMaintenanceSettingsRecord> {
    if (patch.memoryMaintenanceMode !== undefined) {
      await this.setValue(db, MEMORY_MAINTENANCE_MODE_KEY, isMemoryMaintenanceMode(patch.memoryMaintenanceMode) ? patch.memoryMaintenanceMode : 'auto');
    }
    if (patch.memoryMaintenanceProviderId !== undefined) {
      await this.setValue(db, MEMORY_MAINTENANCE_PROVIDER_ID_KEY, patch.memoryMaintenanceProviderId);
    }
    if (patch.memoryMaintenanceModelId !== undefined) {
      await this.setValue(db, MEMORY_MAINTENANCE_MODEL_ID_KEY, patch.memoryMaintenanceModelId);
    }
    if (patch.memoryMaintenanceLastTestAt !== undefined) {
      await this.setValue(db, MEMORY_MAINTENANCE_LAST_TEST_AT_KEY, patch.memoryMaintenanceLastTestAt);
    }
    if (patch.memoryMaintenanceLastTestStatus !== undefined) {
      await this.setValue(db, MEMORY_MAINTENANCE_LAST_TEST_STATUS_KEY, patch.memoryMaintenanceLastTestStatus);
    }
    if (patch.memoryMaintenanceLastTestMessage !== undefined) {
      await this.setValue(db, MEMORY_MAINTENANCE_LAST_TEST_MESSAGE_KEY, patch.memoryMaintenanceLastTestMessage);
    }
    if (patch.memoryMaintenanceTestedProviderId !== undefined) {
      await this.setValue(db, MEMORY_MAINTENANCE_TESTED_PROVIDER_ID_KEY, patch.memoryMaintenanceTestedProviderId);
    }
    if (patch.memoryMaintenanceTestedModelId !== undefined) {
      await this.setValue(db, MEMORY_MAINTENANCE_TESTED_MODEL_ID_KEY, patch.memoryMaintenanceTestedModelId);
    }
    if (patch.memoryMaintenanceTestedBaseUrlHash !== undefined) {
      await this.setValue(db, MEMORY_MAINTENANCE_TESTED_BASE_URL_HASH_KEY, patch.memoryMaintenanceTestedBaseUrlHash);
    }
    return this.getMemoryMaintenanceSettings(db);
  },

  async getAiPromptCacheSettings(db: SQLiteDatabase): Promise<AiPromptCacheSettingsRecord> {
    const enabled = await this.getValue(db, AI_PROVIDER_PROMPT_CACHE_ENABLED_KEY);
    const disabledProviderIds = await this.getValue(db, AI_PROVIDER_PROMPT_CACHE_DISABLED_PROVIDER_IDS_KEY);
    const providerTtlMs = await this.getValue(db, AI_PROVIDER_PROMPT_CACHE_TTL_MS_KEY);
    return {
      enabled: enabled !== 'false',
      disabledProviderIds: parseStringArray(disabledProviderIds),
      providerTtlMs: parseNumberRecord(providerTtlMs),
    };
  },

  async updateAiPromptCacheSettings(db: SQLiteDatabase, patch: Partial<AiPromptCacheSettingsRecord>): Promise<AiPromptCacheSettingsRecord> {
    if (patch.enabled !== undefined) {
      await this.setValue(db, AI_PROVIDER_PROMPT_CACHE_ENABLED_KEY, patch.enabled ? 'true' : 'false');
    }
    if (patch.disabledProviderIds !== undefined) {
      const disabledProviderIds = [...new Set(patch.disabledProviderIds.map((item) => item.trim()).filter(Boolean))];
      await this.setValue(db, AI_PROVIDER_PROMPT_CACHE_DISABLED_PROVIDER_IDS_KEY, JSON.stringify(disabledProviderIds));
    }
    if (patch.providerTtlMs !== undefined) {
      await this.setValue(db, AI_PROVIDER_PROMPT_CACHE_TTL_MS_KEY, JSON.stringify(sanitizeProviderTtlMs(patch.providerTtlMs) ?? {}));
    }
    return this.getAiPromptCacheSettings(db);
  },

  async getDiagnosticsSettings(db: SQLiteDatabase): Promise<DiagnosticsSettingsRecord> {
    const enabled = await this.getValue(db, DIAGNOSTICS_ENABLED_KEY);
    const retentionDays = Number(await this.getValue(db, DIAGNOSTICS_RETENTION_DAYS_KEY));
    const maxEvents = Number(await this.getValue(db, DIAGNOSTICS_MAX_EVENTS_KEY));
    return { enabled: enabled === 'true', retentionDays: Number.isInteger(retentionDays) && retentionDays >= 1 && retentionDays <= 90 ? retentionDays : 7, maxEvents: Number.isInteger(maxEvents) && maxEvents >= 100 && maxEvents <= 100000 ? maxEvents : 20000 };
  },

  async updateDiagnosticsSettings(db: SQLiteDatabase, patch: Partial<DiagnosticsSettingsRecord>): Promise<DiagnosticsSettingsRecord> {
    if (patch.enabled !== undefined) await this.setValue(db, DIAGNOSTICS_ENABLED_KEY, patch.enabled ? 'true' : 'false');
    if (patch.retentionDays !== undefined) await this.setValue(db, DIAGNOSTICS_RETENTION_DAYS_KEY, String(Math.min(90, Math.max(1, Math.round(patch.retentionDays)))));
    if (patch.maxEvents !== undefined) await this.setValue(db, DIAGNOSTICS_MAX_EVENTS_KEY, String(Math.min(100000, Math.max(100, Math.round(patch.maxEvents)))));
    return this.getDiagnosticsSettings(db);
  },

  async getAssetListViewMode(db: SQLiteDatabase): Promise<AssetListViewMode> {
    const value = await this.getValue(db, ASSET_LIST_VIEW_MODE_KEY);
    return normalizeAssetListViewMode(value);
  },

  async setAssetListViewMode(db: SQLiteDatabase, mode: AssetListViewMode): Promise<void> {
    await this.setValue(db, ASSET_LIST_VIEW_MODE_KEY, mode);
  },

  async getGalleryDensityState(db: SQLiteDatabase): Promise<GalleryDensityState> {
    const raw = await this.getValue(db, ASSET_LIST_DENSITY_STATE_KEY);
    if (!raw) {
      return DEFAULT_GALLERY_DENSITY_STATE;
    }
    try {
      return normalizeGalleryDensityState(JSON.parse(raw) as Partial<Record<keyof GalleryDensityState, unknown>>);
    } catch {
      return DEFAULT_GALLERY_DENSITY_STATE;
    }
  },

  async setGalleryDensityState(db: SQLiteDatabase, state: GalleryDensityState): Promise<void> {
    await this.setValue(db, ASSET_LIST_DENSITY_STATE_KEY, JSON.stringify(normalizeGalleryDensityState(state)));
  },

  async getCardPresentationMode(db: SQLiteDatabase): Promise<AssetCardPresentationMode> {
    const value = await this.getValue(db, ASSET_LIST_CARD_PRESENTATION_KEY);
    return normalizeCardPresentationMode(value);
  },

  async setCardPresentationMode(db: SQLiteDatabase, mode: AssetCardPresentationMode): Promise<void> {
    await this.setValue(db, ASSET_LIST_CARD_PRESENTATION_KEY, mode);
  },

  async getAssetListSortOrder(db: SQLiteDatabase, fallback: ImageSortOrder = 'createdAtDesc'): Promise<ImageSortOrder> {
    const value = await this.getValue(db, ASSET_LIST_SORT_ORDER_KEY);
    return isImageSortOrder(value) ? value : fallback;
  },

  async setAssetListSortOrder(db: SQLiteDatabase, order: ImageSortOrder): Promise<void> {
    await this.setValue(db, ASSET_LIST_SORT_ORDER_KEY, order);
  },

  async getIpListSortOrder(db: SQLiteDatabase, fallback: IpSortOrder = 'default'): Promise<IpSortOrder> {
    const value = await this.getValue(db, IP_LIST_SORT_ORDER_KEY);
    return isIpSortOrder(value) ? value : fallback;
  },

  async setIpListSortOrder(db: SQLiteDatabase, order: IpSortOrder): Promise<void> {
    await this.setValue(db, IP_LIST_SORT_ORDER_KEY, order);
  },

  async getImageImportSourceMode(db: SQLiteDatabase): Promise<ImageImportSourceMode> {
    const value = await this.getValue(db, IMAGE_IMPORT_SOURCE_MODE_KEY);
    return value === 'move' ? 'move' : 'copy';
  },

  async setImageImportSourceMode(db: SQLiteDatabase, mode: ImageImportSourceMode): Promise<void> {
    await this.setValue(db, IMAGE_IMPORT_SOURCE_MODE_KEY, mode);
  },

  async getImageMediaPickerSource(db: SQLiteDatabase): Promise<MediaPickerSource> {
    const value = await this.getValue(db, IMAGE_MEDIA_PICKER_SOURCE_KEY);
    return value === 'files' ? 'files' : 'album';
  },

  async setImageMediaPickerSource(db: SQLiteDatabase, source: MediaPickerSource): Promise<void> {
    await this.setValue(db, IMAGE_MEDIA_PICKER_SOURCE_KEY, source);
  },

  async getVideoMediaPickerSource(db: SQLiteDatabase): Promise<MediaPickerSource> {
    const value = await this.getValue(db, VIDEO_MEDIA_PICKER_SOURCE_KEY);
    return value === 'files' ? 'files' : 'album';
  },

  async setVideoMediaPickerSource(db: SQLiteDatabase, source: MediaPickerSource): Promise<void> {
    await this.setValue(db, VIDEO_MEDIA_PICKER_SOURCE_KEY, source);
  },

  async getMoveImportWarningDismissed(db: SQLiteDatabase): Promise<boolean> {
    const value = await this.getValue(db, MOVE_IMPORT_WARNING_DISMISSED_KEY);
    return value === 'true';
  },

  async setMoveImportWarningDismissed(db: SQLiteDatabase, dismissed: boolean): Promise<void> {
    await this.setValue(db, MOVE_IMPORT_WARNING_DISMISSED_KEY, dismissed ? 'true' : 'false');
  },

  async getVideoImportNamingMode(db: SQLiteDatabase): Promise<VideoImportNamingMode> {
    const value = await this.getValue(db, VIDEO_IMPORT_NAMING_MODE_KEY);
    return value === 'generated' ? 'generated' : 'preserveOriginal';
  },

  async setVideoImportNamingMode(db: SQLiteDatabase, mode: VideoImportNamingMode): Promise<void> {
    await this.setValue(db, VIDEO_IMPORT_NAMING_MODE_KEY, mode);
  },

  async getVideoPreviewMode(db: SQLiteDatabase): Promise<VideoPreviewMode> {
    const value = await this.getValue(db, VIDEO_PREVIEW_MODE_KEY);
    return value === 'list' ? 'list' : 'grid';
  },

  async setVideoPreviewMode(db: SQLiteDatabase, mode: VideoPreviewMode): Promise<void> {
    await this.setValue(db, VIDEO_PREVIEW_MODE_KEY, mode);
  },

  async getAiChatGuideSeen(db: SQLiteDatabase): Promise<boolean> {
    const value = await this.getValue(db, AI_CHAT_GUIDE_SEEN_KEY);
    return value === AI_CHAT_GUIDE_SEEN_EPOCH;
  },

  async setAiChatGuideSeen(db: SQLiteDatabase, seen: boolean): Promise<void> {
    await this.setValue(db, AI_CHAT_GUIDE_SEEN_KEY, seen ? AI_CHAT_GUIDE_SEEN_EPOCH : 'false');
  },

  async getSystemAssistantEnabled(db: SQLiteDatabase): Promise<boolean> {
    const value = await this.getValue(db, SYSTEM_ASSISTANT_ENABLED_KEY);
    return value !== 'false';
  },

  async setSystemAssistantEnabled(db: SQLiteDatabase, enabled: boolean): Promise<void> {
    await this.setValue(db, SYSTEM_ASSISTANT_ENABLED_KEY, enabled ? 'true' : 'false');
  },

  async getFileTransferEnabled(db: SQLiteDatabase): Promise<boolean> {
    const value = await this.getValue(db, FILE_TRANSFER_ENABLED_KEY);
    return value === 'true';
  },

  async setFileTransferEnabled(db: SQLiteDatabase, enabled: boolean): Promise<void> {
    await this.setValue(db, FILE_TRANSFER_ENABLED_KEY, enabled ? 'true' : 'false');
  },

  async getAiWebSearchDefaultEnabled(db: SQLiteDatabase): Promise<boolean> {
    const value = await this.getValue(db, AI_WEB_SEARCH_DEFAULT_ENABLED_KEY);
    return value !== 'false';
  },

  async setAiWebSearchDefaultEnabled(db: SQLiteDatabase, enabled: boolean): Promise<void> {
    await this.setValue(db, AI_WEB_SEARCH_DEFAULT_ENABLED_KEY, enabled ? 'true' : 'false');
  },

  async getAiHistoryLongMessageFoldingEnabled(db: SQLiteDatabase): Promise<boolean> {
    const value = await this.getValue(db, AI_HISTORY_LONG_MESSAGE_FOLDING_ENABLED_KEY);
    return value !== 'false';
  },

  async setAiHistoryLongMessageFoldingEnabled(db: SQLiteDatabase, enabled: boolean): Promise<void> {
    await this.setValue(db, AI_HISTORY_LONG_MESSAGE_FOLDING_ENABLED_KEY, enabled ? 'true' : 'false');
  },

  async getAiStreamingPacingMode(db: SQLiteDatabase): Promise<AiStreamingPacingMode> {
    const value = await this.getValue(db, AI_STREAMING_PACING_MODE_KEY);
    return value === 'typewriter' ? 'typewriter' : 'continuous';
  },

  async setAiStreamingPacingMode(db: SQLiteDatabase, mode: AiStreamingPacingMode): Promise<void> {
    await this.setValue(db, AI_STREAMING_PACING_MODE_KEY, mode);
  },

  async getAiSidebarStyleMode(db: SQLiteDatabase): Promise<AiSidebarStyleMode> {
    const value = await this.getValue(db, AI_SIDEBAR_STYLE_MODE_KEY);
    return value === 'classic' ? 'classic' : 'push_scale';
  },

  async setAiSidebarStyleMode(db: SQLiteDatabase, mode: AiSidebarStyleMode): Promise<void> {
    await this.setValue(db, AI_SIDEBAR_STYLE_MODE_KEY, mode === 'classic' ? 'classic' : 'push_scale');
  },

  async getAiSidebarSpatialPreset(db: SQLiteDatabase): Promise<AiSidebarSpatialPreset> {
    const value = await this.getValue(db, AI_SIDEBAR_SPATIAL_PRESET_KEY);
    return isAiSidebarSpatialPreset(value) ? value : 'level_2';
  },

  async setAiSidebarSpatialPreset(db: SQLiteDatabase, preset: AiSidebarSpatialPreset): Promise<void> {
    await this.setValue(
      db,
      AI_SIDEBAR_SPATIAL_PRESET_KEY,
      isAiSidebarSpatialPreset(preset) ? preset : 'level_2'
    );
  },

  async getProfilePageStyleMode(db: SQLiteDatabase): Promise<ProfilePageStyleMode> {
    const value = await this.getValue(db, PROFILE_PAGE_STYLE_MODE_KEY);
    return value === 'classic' ? 'classic' : 'minimalist';
  },

  async setProfilePageStyleMode(db: SQLiteDatabase, mode: ProfilePageStyleMode): Promise<void> {
    await this.setValue(db, PROFILE_PAGE_STYLE_MODE_KEY, mode === 'classic' ? 'classic' : 'minimalist');
  },

  async getHomePageStyleMode(db: SQLiteDatabase): Promise<HomePageStyleMode> {
    const value = await this.getValue(db, HOME_PAGE_STYLE_MODE_KEY);
    return value === 'minimalist' ? 'minimalist' : 'gallery';
  },

  async setHomePageStyleMode(db: SQLiteDatabase, mode: HomePageStyleMode): Promise<void> {
    await this.setValue(db, HOME_PAGE_STYLE_MODE_KEY, mode === 'minimalist' ? 'minimalist' : 'gallery');
  },

  async getOrganizePageStyleMode(db: SQLiteDatabase): Promise<OrganizePageStyleMode> {
    const value = await this.getValue(db, ORGANIZE_PAGE_STYLE_MODE_KEY);
    return value === 'minimalist' ? 'minimalist' : 'immersive';
  },

  async setOrganizePageStyleMode(db: SQLiteDatabase, mode: OrganizePageStyleMode): Promise<void> {
    await this.setValue(db, ORGANIZE_PAGE_STYLE_MODE_KEY, mode === 'minimalist' ? 'minimalist' : 'immersive');
  },

  async getOrganizeGroupLayoutMode(db: SQLiteDatabase): Promise<OrganizeGroupLayoutMode> {
    const value = await this.getValue(db, ORGANIZE_GROUP_LAYOUT_KEY);
    return value === 'wide' ? 'wide' : 'poster';
  },

  async setOrganizeGroupLayoutMode(db: SQLiteDatabase, mode: OrganizeGroupLayoutMode): Promise<void> {
    await this.setValue(db, ORGANIZE_GROUP_LAYOUT_KEY, mode === 'wide' ? 'wide' : 'poster');
  },

  async getBottomTabBarStyleMode(db: SQLiteDatabase): Promise<BottomTabBarConcreteStyleMode> {
    const value = await this.getValue(db, BOTTOM_TAB_BAR_STYLE_MODE_KEY);
    return isBottomTabBarConcreteStyleMode(value) ? value : 'ink_ribbon';
  },

  async setBottomTabBarStyleMode(
    db: SQLiteDatabase,
    mode: BottomTabBarConcreteStyleMode,
  ): Promise<void> {
    await this.setValue(
      db,
      BOTTOM_TAB_BAR_STYLE_MODE_KEY,
      isBottomTabBarConcreteStyleMode(mode) ? mode : 'ink_ribbon',
    );
  },

  async getBottomTabBarAutoRandomEnabled(db: SQLiteDatabase): Promise<boolean> {
    const value = await this.getValue(db, BOTTOM_TAB_BAR_AUTO_RANDOM_ENABLED_KEY);
    if (value === null || value === undefined || value === '') {
      return true;
    }
    return value === '1' || value === 'true';
  },

  async setBottomTabBarAutoRandomEnabled(db: SQLiteDatabase, enabled: boolean): Promise<void> {
    await this.setValue(db, BOTTOM_TAB_BAR_AUTO_RANDOM_ENABLED_KEY, enabled ? '1' : '0');
  },

  async getBottomTabBarLastRandomStyle(
    db: SQLiteDatabase,
  ): Promise<BottomTabBarConcreteStyleMode | null> {
    const value = await this.getValue(db, BOTTOM_TAB_BAR_LAST_RANDOM_STYLE_KEY);
    return isBottomTabBarConcreteStyleMode(value) ? value : null;
  },

  async setBottomTabBarLastRandomStyle(
    db: SQLiteDatabase,
    style: BottomTabBarConcreteStyleMode,
  ): Promise<void> {
    await this.setValue(
      db,
      BOTTOM_TAB_BAR_LAST_RANDOM_STYLE_KEY,
      isBottomTabBarConcreteStyleMode(style) ? style : 'ink_ribbon',
    );
  },

  async getBottomTabBarLastRandomAt(db: SQLiteDatabase): Promise<number> {
    const value = await this.getValue(db, BOTTOM_TAB_BAR_LAST_RANDOM_AT_KEY);
    if (!value) return 0;
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  },

  async setBottomTabBarLastRandomAt(db: SQLiteDatabase, timestampMs: number): Promise<void> {
    const safeTs = Number.isFinite(timestampMs) && timestampMs > 0 ? Math.floor(timestampMs) : 0;
    await this.setValue(db, BOTTOM_TAB_BAR_LAST_RANDOM_AT_KEY, String(safeTs));
  },

  async getBottomTabBarDampingLevel(db: SQLiteDatabase): Promise<BottomTabBarDampingLevel> {
    const value = await this.getValue(db, BOTTOM_TAB_BAR_DAMPING_LEVEL_KEY);
    return isBottomTabBarDampingLevel(value) ? value : 'high';
  },

  async setBottomTabBarDampingLevel(
    db: SQLiteDatabase,
    level: BottomTabBarDampingLevel,
  ): Promise<void> {
    await this.setValue(
      db,
      BOTTOM_TAB_BAR_DAMPING_LEVEL_KEY,
      isBottomTabBarDampingLevel(level) ? level : 'high',
    );
  },

  async getBottomTabBarLongPressHintSeen(db: SQLiteDatabase): Promise<boolean> {
    const value = await this.getValue(db, BOTTOM_TAB_BAR_LONG_PRESS_HINT_SEEN_KEY);
    return value === '1' || value === 'true';
  },

  async setBottomTabBarLongPressHintSeen(db: SQLiteDatabase, seen: boolean): Promise<void> {
    await this.setValue(db, BOTTOM_TAB_BAR_LONG_PRESS_HINT_SEEN_KEY, seen ? '1' : '0');
  },

  async getBottomTabBarSwitcherTipSeen(db: SQLiteDatabase): Promise<boolean> {
    const value = await this.getValue(db, BOTTOM_TAB_BAR_SWITCHER_TIP_SEEN_KEY);
    return value === '1' || value === 'true';
  },

  async setBottomTabBarSwitcherTipSeen(db: SQLiteDatabase, seen: boolean): Promise<void> {
    await this.setValue(db, BOTTOM_TAB_BAR_SWITCHER_TIP_SEEN_KEY, seen ? '1' : '0');
  },

  async getProfileAvatarRadius(db: SQLiteDatabase): Promise<number> {
    const value = await this.getValue(db, PROFILE_AVATAR_RADIUS_KEY);
    if (!value) return 34;
    const num = Number.parseFloat(value);
    return Number.isFinite(num) ? Math.min(34, Math.max(0, num)) : 34;
  },

  async setProfileAvatarRadius(db: SQLiteDatabase, radius: number): Promise<void> {
    await this.setValue(db, PROFILE_AVATAR_RADIUS_KEY, String(Math.min(34, Math.max(0, radius))));
  },

  async getProfileAvatarFrameEnabled(db: SQLiteDatabase): Promise<boolean> {
    const value = await this.getValue(db, PROFILE_AVATAR_FRAME_ENABLED_KEY);
    return value === '1' || value === 'true';
  },

  async setProfileAvatarFrameEnabled(db: SQLiteDatabase, enabled: boolean): Promise<void> {
    await this.setValue(db, PROFILE_AVATAR_FRAME_ENABLED_KEY, enabled ? '1' : '0');
  },

  async getChatAvatarRadius(db: SQLiteDatabase): Promise<number> {
    const value = await this.getValue(db, CHAT_AVATAR_RADIUS_KEY);
    if (!value) return 6;
    const num = Number.parseFloat(value);
    return Number.isFinite(num) ? Math.min(20, Math.max(0, num)) : 6;
  },

  async setChatAvatarRadius(db: SQLiteDatabase, radius: number): Promise<void> {
    await this.setValue(db, CHAT_AVATAR_RADIUS_KEY, String(Math.min(20, Math.max(0, radius))));
  },

  async getChatBubbleRadius(db: SQLiteDatabase): Promise<number> {
    const value = await this.getValue(db, CHAT_BUBBLE_RADIUS_KEY);
    if (!value) return 16;
    const num = Number.parseFloat(value);
    return Number.isFinite(num) ? Math.min(28, Math.max(0, num)) : 16;
  },

  async setChatBubbleRadius(db: SQLiteDatabase, radius: number): Promise<void> {
    await this.setValue(db, CHAT_BUBBLE_RADIUS_KEY, String(Math.min(28, Math.max(0, radius))));
  },

  async getChatUserBubbleColor(db: SQLiteDatabase): Promise<string> {
    const value = await this.getValue(db, CHAT_USER_BUBBLE_COLOR_KEY);
    return value && HEX_COLOR_REGEX.test(value) ? value : '#95EC69';
  },

  async setChatUserBubbleColor(db: SQLiteDatabase, color: string): Promise<void> {
    await this.setValue(db, CHAT_USER_BUBBLE_COLOR_KEY, color);
  },

  async getChatAssistantBubbleColor(db: SQLiteDatabase): Promise<string> {
    const value = await this.getValue(db, CHAT_ASSISTANT_BUBBLE_COLOR_KEY);
    return value && HEX_COLOR_REGEX.test(value) ? value : '#FFFFFF';
  },

  async setChatAssistantBubbleColor(db: SQLiteDatabase, color: string): Promise<void> {
    await this.setValue(db, CHAT_ASSISTANT_BUBBLE_COLOR_KEY, color);
  },

  async getChatFontSizeGear(db: SQLiteDatabase): Promise<TypographyGear> {
    const value = await this.getValue(db, CHAT_FONT_SIZE_GEAR_KEY);
    return isTypographyGear(value) ? value : 'gear_2';
  },

  async setChatFontSizeGear(db: SQLiteDatabase, gear: TypographyGear): Promise<void> {
    await this.setValue(db, CHAT_FONT_SIZE_GEAR_KEY, isTypographyGear(gear) ? gear : 'gear_2');
  },

  async getChatLetterSpacingGear(db: SQLiteDatabase): Promise<TypographyGear> {
    const value = await this.getValue(db, CHAT_LETTER_SPACING_GEAR_KEY);
    return isTypographyGear(value) ? value : 'gear_2';
  },

  async setChatLetterSpacingGear(db: SQLiteDatabase, gear: TypographyGear): Promise<void> {
    await this.setValue(db, CHAT_LETTER_SPACING_GEAR_KEY, isTypographyGear(gear) ? gear : 'gear_2');
  },

  async getChatLineHeightGear(db: SQLiteDatabase): Promise<TypographyGear> {
    const value = await this.getValue(db, CHAT_LINE_HEIGHT_GEAR_KEY);
    return isTypographyGear(value) ? value : 'gear_2';
  },

  async setChatLineHeightGear(db: SQLiteDatabase, gear: TypographyGear): Promise<void> {
    await this.setValue(db, CHAT_LINE_HEIGHT_GEAR_KEY, isTypographyGear(gear) ? gear : 'gear_2');
  },

  async getChatParagraphSpacingGear(db: SQLiteDatabase): Promise<TypographyGear> {
    const value = await this.getValue(db, CHAT_PARAGRAPH_SPACING_GEAR_KEY);
    return isTypographyGear(value) ? value : 'gear_2';
  },

  async setChatParagraphSpacingGear(db: SQLiteDatabase, gear: TypographyGear): Promise<void> {
    await this.setValue(db, CHAT_PARAGRAPH_SPACING_GEAR_KEY, isTypographyGear(gear) ? gear : 'gear_2');
  },

  async getNotificationSettings(db: SQLiteDatabase): Promise<NotificationSettingsRecord> {
    const [
      enabledVal,
      showContentVal,
      showAvatarVal,
      dndEnabledVal,
      dndStartVal,
      dndEndVal,
      vibrationEnabledVal,
    ] = await Promise.all([
      this.getValue(db, NOTIFICATION_ENABLED_KEY),
      this.getValue(db, NOTIFICATION_SHOW_CONTENT_KEY),
      this.getValue(db, NOTIFICATION_SHOW_AVATAR_KEY),
      this.getValue(db, NOTIFICATION_DND_ENABLED_KEY),
      this.getValue(db, NOTIFICATION_DND_START_KEY),
      this.getValue(db, NOTIFICATION_DND_END_KEY),
      this.getValue(db, NOTIFICATION_VIBRATION_ENABLED_KEY),
    ]);

    return {
      enabled: enabledVal === null ? true : enabledVal === '1',
      showContent: showContentVal === null ? true : showContentVal === '1',
      showAvatar: showAvatarVal === null ? true : showAvatarVal === '1',
      dndEnabled: dndEnabledVal === '1',
      dndStart: dndStartVal || '23:00',
      dndEnd: dndEndVal || '08:00',
      vibrationEnabled: vibrationEnabledVal === null ? true : vibrationEnabledVal === '1',
    };
  },

  async saveNotificationSettings(
    db: SQLiteDatabase,
    settings: Partial<NotificationSettingsRecord>
  ): Promise<void> {
    const tasks: Promise<void>[] = [];
    if (settings.enabled !== undefined) {
      tasks.push(this.setValue(db, NOTIFICATION_ENABLED_KEY, settings.enabled ? '1' : '0'));
    }
    if (settings.showContent !== undefined) {
      tasks.push(this.setValue(db, NOTIFICATION_SHOW_CONTENT_KEY, settings.showContent ? '1' : '0'));
    }
    if (settings.showAvatar !== undefined) {
      tasks.push(this.setValue(db, NOTIFICATION_SHOW_AVATAR_KEY, settings.showAvatar ? '1' : '0'));
    }
    if (settings.dndEnabled !== undefined) {
      tasks.push(this.setValue(db, NOTIFICATION_DND_ENABLED_KEY, settings.dndEnabled ? '1' : '0'));
    }
    if (settings.dndStart !== undefined) {
      tasks.push(this.setValue(db, NOTIFICATION_DND_START_KEY, settings.dndStart));
    }
    if (settings.dndEnd !== undefined) {
      tasks.push(this.setValue(db, NOTIFICATION_DND_END_KEY, settings.dndEnd));
    }
    if (settings.vibrationEnabled !== undefined) {
      tasks.push(this.setValue(db, NOTIFICATION_VIBRATION_ENABLED_KEY, settings.vibrationEnabled ? '1' : '0'));
    }
    await Promise.all(tasks);
  },

  async getCollectionMoodboardConfig(
    db: SQLiteDatabase,
    targetType: 'group' | 'tag',
    targetId: number
  ): Promise<CollectionMoodboardConfig | null> {
    if (!Number.isInteger(targetId) || targetId <= 0) {
      return null;
    }
    const raw = await this.getValue(db, buildCollectionMoodboardConfigKey(targetType, targetId));
    if (!raw) {
      return null;
    }
    try {
      return normalizeMoodboardConfig(JSON.parse(raw));
    } catch {
      return null;
    }
  },

  async setCollectionMoodboardConfig(
    db: SQLiteDatabase,
    targetType: 'group' | 'tag',
    targetId: number,
    config: CollectionMoodboardConfig | null
  ): Promise<void> {
    if (!Number.isInteger(targetId) || targetId <= 0) {
      return;
    }
    const key = buildCollectionMoodboardConfigKey(targetType, targetId);
    const normalized = config ? normalizeMoodboardConfig(config) : null;
    if (!normalized) {
      await db.runAsync('DELETE FROM app_settings WHERE key = ?', key);
      return;
    }
    await this.setValue(db, key, JSON.stringify(normalized));
  },

  async listAllCollectionMoodboardConfigs(db: SQLiteDatabase): Promise<CollectionMoodboardBackupEntry[]> {
    const rows = await db.getAllAsync<AppSettingRecord>(
      'SELECT key, value, updatedAt FROM app_settings WHERE key LIKE ? ORDER BY key ASC',
      `${COLLECTION_MOODBOARD_CONFIG_KEY_PREFIX}%`
    );
    const entries: CollectionMoodboardBackupEntry[] = [];
    for (const row of rows) {
      if (!row.key.startsWith(COLLECTION_MOODBOARD_CONFIG_KEY_PREFIX)) {
        continue;
      }
      const suffix = row.key.slice(COLLECTION_MOODBOARD_CONFIG_KEY_PREFIX.length);
      const separatorIdx = suffix.indexOf(':');
      if (separatorIdx <= 0) {
        continue;
      }
      const targetType = suffix.slice(0, separatorIdx);
      const targetId = Number(suffix.slice(separatorIdx + 1));
      if (!row.value || (targetType !== 'group' && targetType !== 'tag') || !Number.isInteger(targetId) || targetId <= 0) {
        continue;
      }
      try {
        const config = normalizeMoodboardConfig(JSON.parse(row.value));
        if (config) {
          entries.push({ targetType, targetId, config });
        }
      } catch {
        // Ignore malformed legacy entries during export
      }
    }
    return entries;
  },

  async deleteCollectionMoodboardConfigs(
    db: SQLiteDatabase,
    targetType: 'group' | 'tag',
    targetIds: number[]
  ): Promise<void> {
    const validIds = [...new Set(targetIds.filter((id) => Number.isInteger(id) && id > 0))];
    if (validIds.length === 0) {
      return;
    }
    const batchSize = 400;
    for (let offset = 0; offset < validIds.length; offset += batchSize) {
      const batch = validIds.slice(offset, offset + batchSize);
      const keys = batch.map((id) => buildCollectionMoodboardConfigKey(targetType, id));
      await db.runAsync(
        `DELETE FROM app_settings WHERE key IN (${keys.map(() => '?').join(', ')})`,
        ...keys
      );
    }
  },
};

export default settingsRepository;
