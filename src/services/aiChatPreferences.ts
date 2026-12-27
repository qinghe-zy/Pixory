import { useCallback, useEffect, useState } from 'react';
import {
  runWithDatabaseSpace,
  settingsRepository,
  VALID_BOTTOM_TAB_BAR_STYLE_MODES,
  type AiSidebarSpatialPreset,
  type AiSidebarStyleMode,
  type AiStreamingPacingMode,
  type BottomTabBarConcreteStyleMode,
  type BottomTabBarDampingLevel,
  type HomePageStyleMode,
  type OrganizeGroupLayoutMode,
  type OrganizePageStyleMode,
  type PixorySpace,
  type ProfilePageStyleMode,
  type TypographyGear,
} from '../database';

export interface AiSidebarSpatialPresetConfig {
  key: AiSidebarSpatialPreset;
  shortLabel: string;
  title: string;
  badge?: string;
  description: string;
  scale: number;
  perspective: number;
  tiltDeg: number;
  liftY: number;
  previewScale: number;
  previewPerspective: number;
  previewTiltDeg: number;
  previewLiftY: number;
}

export const AI_SIDEBAR_SPATIAL_PRESET_CONFIGS: Record<
  AiSidebarSpatialPreset,
  AiSidebarSpatialPresetConfig
> = {
  level_1: {
    key: 'level_1',
    shortLabel: '1档 · 平面',
    title: '0° 纯平悬浮',
    description: '完全无 3D 透视倾角，纯 2D 平面等比缩放卡片',
    scale: 0.92,
    perspective: 0,
    tiltDeg: 0,
    liftY: -2,
    previewScale: 0.91,
    previewPerspective: 0,
    previewTiltDeg: 0,
    previewLiftY: -1,
  },
  level_2: {
    key: 'level_2',
    shortLabel: '2档 · 微倾',
    title: '2.6° 微透视',
    description: '黄金微倾角与 90% 悬浮比例，兼顾空间感与阅读舒适度',
    scale: 0.9,
    perspective: 1300,
    tiltDeg: 2.6,
    liftY: -4,
    previewScale: 0.87,
    previewPerspective: 520,
    previewTiltDeg: 6,
    previewLiftY: -2.5,
  },
  level_3: {
    key: 'level_3',
    shortLabel: '3档 · 台前',
    title: '6.5° 台前调度',
    description: '明显书页侧倾折角，主卡片向景深处后退',
    scale: 0.86,
    perspective: 1000,
    tiltDeg: 6.5,
    liftY: -6,
    previewScale: 0.82,
    previewPerspective: 380,
    previewTiltDeg: 13,
    previewLiftY: -4,
  },
  level_4: {
    key: 'level_4',
    shortLabel: '4档 · 深景',
    title: '11° 深度画廊',
    description: '强烈的近大远小梯形透视，三维纵深感显著拉开',
    scale: 0.82,
    perspective: 780,
    tiltDeg: 11,
    liftY: -8,
    previewScale: 0.77,
    previewPerspective: 280,
    previewTiltDeg: 20,
    previewLiftY: -5.5,
  },
  level_5: {
    key: 'level_5',
    shortLabel: '5档 · 全景',
    title: '16° 超广角舞台',
    description: '戏剧化大倾角 3D 侧翼折页，空间景深张力拉满',
    scale: 0.78,
    perspective: 620,
    tiltDeg: 16,
    liftY: -10,
    previewScale: 0.72,
    previewPerspective: 210,
    previewTiltDeg: 28,
    previewLiftY: -7,
  },
};

export const AI_SIDEBAR_SPATIAL_PRESET_LIST: AiSidebarSpatialPresetConfig[] = [
  AI_SIDEBAR_SPATIAL_PRESET_CONFIGS.level_1,
  AI_SIDEBAR_SPATIAL_PRESET_CONFIGS.level_2,
  AI_SIDEBAR_SPATIAL_PRESET_CONFIGS.level_3,
  AI_SIDEBAR_SPATIAL_PRESET_CONFIGS.level_4,
  AI_SIDEBAR_SPATIAL_PRESET_CONFIGS.level_5,
];

let cachedFoldingEnabled: boolean | null = null;
const foldingListeners = new Set<(enabled: boolean) => void>();

let cachedStreamingPacingMode: AiStreamingPacingMode | null = null;
const pacingListeners = new Set<(mode: AiStreamingPacingMode) => void>();

let cachedSidebarStyleMode: AiSidebarStyleMode | null = null;
const sidebarStyleListeners = new Set<(mode: AiSidebarStyleMode) => void>();

let cachedSidebarSpatialPreset: AiSidebarSpatialPreset | null = null;
const sidebarSpatialPresetListeners = new Set<(preset: AiSidebarSpatialPreset) => void>();

const cachedWebSearchDefaultBySpace: Partial<Record<PixorySpace, boolean>> = {};
const webSearchDefaultListenersBySpace: Record<PixorySpace, Set<(enabled: boolean) => void>> = {
  normal: new Set(),
  personal: new Set(),
};

export function getCachedAiWebSearchDefaultEnabled(space: PixorySpace = 'normal'): boolean {
  return cachedWebSearchDefaultBySpace[space] ?? true;
}

export function setAiWebSearchDefaultEnabledPreference(space: PixorySpace, enabled: boolean): void {
  cachedWebSearchDefaultBySpace[space] = enabled;
  webSearchDefaultListenersBySpace[space].forEach((fn) => fn(enabled));
  void runWithDatabaseSpace(space, (db) =>
    settingsRepository.setAiWebSearchDefaultEnabled(db, enabled),
  ).catch(() => undefined);
}

export function useAiWebSearchDefaultPreference(space: PixorySpace = 'normal') {
  const [enabled, setEnabledState] = useState<boolean>(
    () => cachedWebSearchDefaultBySpace[space] ?? true,
  );

  useEffect(() => {
    let isMounted = true;
    const listener = (val: boolean) => {
      if (isMounted) setEnabledState(val);
    };
    webSearchDefaultListenersBySpace[space].add(listener);

    if (cachedWebSearchDefaultBySpace[space] !== undefined) {
      setEnabledState(Boolean(cachedWebSearchDefaultBySpace[space]));
      return () => {
        isMounted = false;
        webSearchDefaultListenersBySpace[space].delete(listener);
      };
    }

    void runWithDatabaseSpace(space, async (db) => {
      const val = await settingsRepository.getAiWebSearchDefaultEnabled(db);
      cachedWebSearchDefaultBySpace[space] = val;
      if (isMounted) {
        setEnabledState(val);
      }
    }).catch(() => undefined);

    return () => {
      isMounted = false;
      webSearchDefaultListenersBySpace[space].delete(listener);
    };
  }, [space]);

  const setDefaultEnabled = useCallback(
    (next: boolean) => {
      setAiWebSearchDefaultEnabledPreference(space, next);
    },
    [space],
  );

  return [enabled, setDefaultEnabled] as const;
}

/**
 * Synchronous snapshot getter for long message folding preference.
 * Defaults to true.
 */
export function getCachedAiHistoryLongMessageFoldingEnabled(): boolean {
  return cachedFoldingEnabled ?? true;
}

/**
 * Synchronous snapshot getter for streaming pacing mode.
 * Defaults to 'continuous' (Option B).
 */
export function getCachedAiStreamingPacingMode(): AiStreamingPacingMode {
  return cachedStreamingPacingMode ?? 'continuous';
}

/**
 * Synchronous snapshot getter for AI sidebar style mode.
 * Defaults to 'push_scale'.
 */
export function getCachedAiSidebarStyleMode(): AiSidebarStyleMode {
  return cachedSidebarStyleMode ?? 'push_scale';
}

/**
 * Synchronous snapshot getter for AI sidebar 3D spatial preset.
 * Defaults to 'level_2' (recommended current default).
 */
export function getCachedAiSidebarSpatialPreset(): AiSidebarSpatialPreset {
  return cachedSidebarSpatialPreset ?? 'level_2';
}

/**
 * Reactive hook for AI chat performance preferences (folding toggle).
 */
export function useAiHistoryLongMessageFoldingPreference(space: PixorySpace = 'normal') {
  const [foldingEnabled, setFoldingEnabledState] = useState<boolean>(() => cachedFoldingEnabled ?? true);

  useEffect(() => {
    let isMounted = true;
    const listener = (val: boolean) => {
      if (isMounted) setFoldingEnabledState(val);
    };
    foldingListeners.add(listener);

    if (cachedFoldingEnabled !== null) {
      return () => {
        isMounted = false;
        foldingListeners.delete(listener);
      };
    }

    void runWithDatabaseSpace(space, async (db) => {
      const enabled = await settingsRepository.getAiHistoryLongMessageFoldingEnabled(db);
      cachedFoldingEnabled = enabled;
      if (isMounted) {
        setFoldingEnabledState(enabled);
      }
    }).catch(() => undefined);

    return () => {
      isMounted = false;
      foldingListeners.delete(listener);
    };
  }, [space]);

  const setFoldingEnabled = useCallback(
    (enabled: boolean) => {
      cachedFoldingEnabled = enabled;
      setFoldingEnabledState(enabled);
      foldingListeners.forEach((fn) => fn(enabled));
      void runWithDatabaseSpace(space, (db) =>
        settingsRepository.setAiHistoryLongMessageFoldingEnabled(db, enabled)
      ).catch(() => undefined);
    },
    [space]
  );

  return [foldingEnabled, setFoldingEnabled] as const;
}

/**
 * Reactive hook for streaming pacing mode preference ('continuous' vs 'typewriter').
 * Defaults to 'continuous'.
 */
export function useAiStreamingPacingPreference(space: PixorySpace = 'normal') {
  const [pacingMode, setPacingModeState] = useState<AiStreamingPacingMode>(
    () => cachedStreamingPacingMode ?? 'continuous'
  );

  useEffect(() => {
    let isMounted = true;
    const listener = (val: AiStreamingPacingMode) => {
      if (isMounted) setPacingModeState(val);
    };
    pacingListeners.add(listener);

    if (cachedStreamingPacingMode !== null) {
      return () => {
        isMounted = false;
        pacingListeners.delete(listener);
      };
    }

    void runWithDatabaseSpace(space, async (db) => {
      const mode = await settingsRepository.getAiStreamingPacingMode(db);
      cachedStreamingPacingMode = mode;
      if (isMounted) {
        setPacingModeState(mode);
      }
    }).catch(() => undefined);

    return () => {
      isMounted = false;
      pacingListeners.delete(listener);
    };
  }, [space]);

  const setPacingMode = useCallback(
    (mode: AiStreamingPacingMode) => {
      cachedStreamingPacingMode = mode;
      setPacingModeState(mode);
      pacingListeners.forEach((fn) => fn(mode));
      void runWithDatabaseSpace(space, (db) =>
        settingsRepository.setAiStreamingPacingMode(db, mode)
      ).catch(() => undefined);
    },
    [space]
  );

  return [pacingMode, setPacingMode] as const;
}

/**
 * Reactive hook for AI sidebar style mode preference ('push_scale' vs 'classic').
 * Defaults to 'push_scale'.
 */
export function useAiSidebarStylePreference(space: PixorySpace = 'normal') {
  const [sidebarStyleMode, setSidebarStyleModeState] = useState<AiSidebarStyleMode>(
    () => cachedSidebarStyleMode ?? 'push_scale'
  );

  useEffect(() => {
    let isMounted = true;
    const listener = (val: AiSidebarStyleMode) => {
      if (isMounted) setSidebarStyleModeState(val);
    };
    sidebarStyleListeners.add(listener);

    if (cachedSidebarStyleMode !== null) {
      return () => {
        isMounted = false;
        sidebarStyleListeners.delete(listener);
      };
    }

    void runWithDatabaseSpace(space, async (db) => {
      const mode = await settingsRepository.getAiSidebarStyleMode(db);
      cachedSidebarStyleMode = mode;
      if (isMounted) {
        setSidebarStyleModeState(mode);
      }
    }).catch(() => undefined);

    return () => {
      isMounted = false;
      sidebarStyleListeners.delete(listener);
    };
  }, [space]);

  const setSidebarStyleMode = useCallback(
    (mode: AiSidebarStyleMode) => {
      const nextMode: AiSidebarStyleMode = mode === 'classic' ? 'classic' : 'push_scale';
      cachedSidebarStyleMode = nextMode;
      setSidebarStyleModeState(nextMode);
      sidebarStyleListeners.forEach((fn) => fn(nextMode));
      void runWithDatabaseSpace(space, (db) =>
        settingsRepository.setAiSidebarStyleMode(db, nextMode)
      ).catch(() => undefined);
    },
    [space]
  );

  return [sidebarStyleMode, setSidebarStyleMode] as const;
}

/**
 * Reactive hook for AI sidebar 3D spatial angle preset ('level_1' ~ 'level_5').
 * Defaults to 'level_2' (recommended current default).
 */
export function useAiSidebarSpatialPresetPreference(space: PixorySpace = 'normal') {
  const [spatialPreset, setSpatialPresetState] = useState<AiSidebarSpatialPreset>(
    () => cachedSidebarSpatialPreset ?? 'level_2'
  );

  useEffect(() => {
    let isMounted = true;
    const listener = (val: AiSidebarSpatialPreset) => {
      if (isMounted) setSpatialPresetState(val);
    };
    sidebarSpatialPresetListeners.add(listener);

    if (cachedSidebarSpatialPreset !== null) {
      return () => {
        isMounted = false;
        sidebarSpatialPresetListeners.delete(listener);
      };
    }

    void runWithDatabaseSpace(space, async (db) => {
      const preset = await settingsRepository.getAiSidebarSpatialPreset(db);
      cachedSidebarSpatialPreset = preset;
      if (isMounted) {
        setSpatialPresetState(preset);
      }
    }).catch(() => undefined);

    return () => {
      isMounted = false;
      sidebarSpatialPresetListeners.delete(listener);
    };
  }, [space]);

  const setSpatialPreset = useCallback(
    (preset: AiSidebarSpatialPreset) => {
      const nextPreset: AiSidebarSpatialPreset =
        preset in AI_SIDEBAR_SPATIAL_PRESET_CONFIGS ? preset : 'level_2';
      cachedSidebarSpatialPreset = nextPreset;
      setSpatialPresetState(nextPreset);
      sidebarSpatialPresetListeners.forEach((fn) => fn(nextPreset));
      void runWithDatabaseSpace(space, (db) =>
        settingsRepository.setAiSidebarSpatialPreset(db, nextPreset)
      ).catch(() => undefined);
    },
    [space]
  );

  return [spatialPreset, setSpatialPreset] as const;
}

// ─────────────────────────────────────────────────────────────
// 聊天排版参数配置与偏好（字号、字距、行距、段间距 5 档）
// 默认严格处于第 2 档（gear_2）
// ─────────────────────────────────────────────────────────────

export const AI_CHAT_FONT_SIZE_CONFIGS: Record<TypographyGear, number> = {
  gear_1: 13.5,
  gear_2: 15,
  gear_3: 16,
  gear_4: 17.5,
  gear_5: 19,
};

export const AI_CHAT_LETTER_SPACING_CONFIGS: Record<TypographyGear, number> = {
  gear_1: -0.2,
  gear_2: 0,
  gear_3: 0.2,
  gear_4: 0.45,
  gear_5: 0.7,
};

export const AI_CHAT_LINE_HEIGHT_CONFIGS: Record<TypographyGear, number> = {
  gear_1: 20,
  gear_2: 24,
  gear_3: 26,
  gear_4: 28,
  gear_5: 31,
};

export const AI_CHAT_PARAGRAPH_SPACING_CONFIGS: Record<TypographyGear, number> = {
  gear_1: 8,
  gear_2: 10,
  gear_3: 13,
  gear_4: 16,
  gear_5: 20,
};

export interface ChatTypographyResolvedValues {
  fontSizeGear: TypographyGear;
  letterSpacingGear: TypographyGear;
  lineHeightGear: TypographyGear;
  paragraphSpacingGear: TypographyGear;
  fontSize: number;
  letterSpacing: number;
  lineHeight: number;
  paragraphSpacing: number;
}

let cachedChatTypography: ChatTypographyResolvedValues = {
  fontSizeGear: 'gear_2',
  letterSpacingGear: 'gear_2',
  lineHeightGear: 'gear_2',
  paragraphSpacingGear: 'gear_2',
  fontSize: 15,
  letterSpacing: 0,
  lineHeight: 24,
  paragraphSpacing: 10,
};
const chatTypographyListeners = new Set<(values: ChatTypographyResolvedValues) => void>();

export function getCachedChatTypographyPreferences(): ChatTypographyResolvedValues {
  return cachedChatTypography;
}

export function useChatTypographyPreferences(space: PixorySpace = 'normal') {
  const [typographyState, setTypographyState] = useState<ChatTypographyResolvedValues>(cachedChatTypography);

  useEffect(() => {
    let isMounted = true;
    const listener = (vals: ChatTypographyResolvedValues) => {
      if (isMounted) setTypographyState(vals);
    };
    chatTypographyListeners.add(listener);

    void runWithDatabaseSpace(space, async (db) => {
      const [fontSizeGear, letterSpacingGear, lineHeightGear, paragraphSpacingGear] = await Promise.all([
        settingsRepository.getChatFontSizeGear(db),
        settingsRepository.getChatLetterSpacingGear(db),
        settingsRepository.getChatLineHeightGear(db),
        settingsRepository.getChatParagraphSpacingGear(db),
      ]);
      const nextVals: ChatTypographyResolvedValues = {
        fontSizeGear,
        letterSpacingGear,
        lineHeightGear,
        paragraphSpacingGear,
        fontSize: AI_CHAT_FONT_SIZE_CONFIGS[fontSizeGear] ?? 15,
        letterSpacing: AI_CHAT_LETTER_SPACING_CONFIGS[letterSpacingGear] ?? 0,
        lineHeight: AI_CHAT_LINE_HEIGHT_CONFIGS[lineHeightGear] ?? 24,
        paragraphSpacing: AI_CHAT_PARAGRAPH_SPACING_CONFIGS[paragraphSpacingGear] ?? 10,
      };
      cachedChatTypography = nextVals;
      if (isMounted) setTypographyState(nextVals);
    }).catch(() => undefined);

    return () => {
      isMounted = false;
      chatTypographyListeners.delete(listener);
    };
  }, [space]);

  const updateTypographyGear = useCallback(
    (param: 'fontSizeGear' | 'letterSpacingGear' | 'lineHeightGear' | 'paragraphSpacingGear', gear: TypographyGear) => {
      const nextVals: ChatTypographyResolvedValues = {
        ...cachedChatTypography,
        [param]: gear,
      };
      nextVals.fontSize = AI_CHAT_FONT_SIZE_CONFIGS[nextVals.fontSizeGear] ?? 15;
      nextVals.letterSpacing = AI_CHAT_LETTER_SPACING_CONFIGS[nextVals.letterSpacingGear] ?? 0;
      nextVals.lineHeight = AI_CHAT_LINE_HEIGHT_CONFIGS[nextVals.lineHeightGear] ?? 24;
      nextVals.paragraphSpacing = AI_CHAT_PARAGRAPH_SPACING_CONFIGS[nextVals.paragraphSpacingGear] ?? 10;
      cachedChatTypography = nextVals;
      setTypographyState(nextVals);
      chatTypographyListeners.forEach((fn) => fn(nextVals));

      void runWithDatabaseSpace(space, async (db) => {
        if (param === 'fontSizeGear') await settingsRepository.setChatFontSizeGear(db, gear);
        else if (param === 'letterSpacingGear') await settingsRepository.setChatLetterSpacingGear(db, gear);
        else if (param === 'lineHeightGear') await settingsRepository.setChatLineHeightGear(db, gear);
        else if (param === 'paragraphSpacingGear') await settingsRepository.setChatParagraphSpacingGear(db, gear);
      }).catch(() => undefined);
    },
    [space]
  );

  const applyMasterTypographyGear = useCallback(
    (gear: TypographyGear) => {
      const nextVals: ChatTypographyResolvedValues = {
        fontSizeGear: gear,
        letterSpacingGear: gear,
        lineHeightGear: gear,
        paragraphSpacingGear: gear,
        fontSize: AI_CHAT_FONT_SIZE_CONFIGS[gear] ?? 15,
        letterSpacing: AI_CHAT_LETTER_SPACING_CONFIGS[gear] ?? 0,
        lineHeight: AI_CHAT_LINE_HEIGHT_CONFIGS[gear] ?? 24,
        paragraphSpacing: AI_CHAT_PARAGRAPH_SPACING_CONFIGS[gear] ?? 10,
      };
      cachedChatTypography = nextVals;
      setTypographyState(nextVals);
      chatTypographyListeners.forEach((fn) => fn(nextVals));

      void runWithDatabaseSpace(space, async (db) => {
        await Promise.all([
          settingsRepository.setChatFontSizeGear(db, gear),
          settingsRepository.setChatLetterSpacingGear(db, gear),
          settingsRepository.setChatLineHeightGear(db, gear),
          settingsRepository.setChatParagraphSpacingGear(db, gear),
        ]);
      }).catch(() => undefined);
    },
    [space]
  );

  return {
    ...typographyState,
    updateTypographyGear,
    applyMasterTypographyGear,
  };
}

// ─────────────────────────────────────────────────────────────
// 聊天视觉配置偏好（气泡圆角、头像圆角、用户气泡颜色）
// ─────────────────────────────────────────────────────────────

export interface ChatAppearanceValues {
  avatarRadius: number;
  bubbleRadius: number;
  userBubbleColor: string;
  assistantBubbleColor: string;
}

let cachedChatAppearance: ChatAppearanceValues = {
  avatarRadius: 6,
  bubbleRadius: 16,
  userBubbleColor: '#95EC69',
  assistantBubbleColor: '#FFFFFF',
};
const chatAppearanceListeners = new Set<(values: ChatAppearanceValues) => void>();

export function getCachedChatAppearancePreferences(): ChatAppearanceValues {
  return cachedChatAppearance;
}

export function useChatAppearancePreferences(space: PixorySpace = 'normal') {
  const [appearanceState, setAppearanceState] = useState<ChatAppearanceValues>(cachedChatAppearance);

  useEffect(() => {
    let isMounted = true;
    const listener = (vals: ChatAppearanceValues) => {
      if (isMounted) setAppearanceState(vals);
    };
    chatAppearanceListeners.add(listener);

    void runWithDatabaseSpace(space, async (db) => {
      const [avatarRadius, bubbleRadius, userBubbleColor, assistantBubbleColor] = await Promise.all([
        settingsRepository.getChatAvatarRadius(db),
        settingsRepository.getChatBubbleRadius(db),
        settingsRepository.getChatUserBubbleColor(db),
        settingsRepository.getChatAssistantBubbleColor(db),
      ]);
      const nextVals: ChatAppearanceValues = {
        avatarRadius,
        bubbleRadius,
        userBubbleColor,
        assistantBubbleColor,
      };
      cachedChatAppearance = nextVals;
      if (isMounted) setAppearanceState(nextVals);
    }).catch(() => undefined);

    return () => {
      isMounted = false;
      chatAppearanceListeners.delete(listener);
    };
  }, [space]);

  const setChatAvatarRadius = useCallback(
    (radius: number) => {
      const nextVals = { ...cachedChatAppearance, avatarRadius: radius };
      cachedChatAppearance = nextVals;
      setAppearanceState(nextVals);
      chatAppearanceListeners.forEach((fn) => fn(nextVals));
      void runWithDatabaseSpace(space, (db) => settingsRepository.setChatAvatarRadius(db, radius)).catch(() => undefined);
    },
    [space]
  );

  const setChatBubbleRadius = useCallback(
    (radius: number) => {
      const nextVals = { ...cachedChatAppearance, bubbleRadius: radius };
      cachedChatAppearance = nextVals;
      setAppearanceState(nextVals);
      chatAppearanceListeners.forEach((fn) => fn(nextVals));
      void runWithDatabaseSpace(space, (db) => settingsRepository.setChatBubbleRadius(db, radius)).catch(() => undefined);
    },
    [space]
  );

  const setChatUserBubbleColor = useCallback(
    (color: string) => {
      const nextVals = { ...cachedChatAppearance, userBubbleColor: color };
      cachedChatAppearance = nextVals;
      setAppearanceState(nextVals);
      chatAppearanceListeners.forEach((fn) => fn(nextVals));
      void runWithDatabaseSpace(space, (db) => settingsRepository.setChatUserBubbleColor(db, color)).catch(() => undefined);
    },
    [space]
  );

  const setChatAssistantBubbleColor = useCallback(
    (color: string) => {
      const nextVals = { ...cachedChatAppearance, assistantBubbleColor: color };
      cachedChatAppearance = nextVals;
      setAppearanceState(nextVals);
      chatAppearanceListeners.forEach((fn) => fn(nextVals));
      void runWithDatabaseSpace(space, (db) => settingsRepository.setChatAssistantBubbleColor(db, color)).catch(() => undefined);
    },
    [space]
  );

  return {
    ...appearanceState,
    setChatAvatarRadius,
    setChatBubbleRadius,
    setChatUserBubbleColor,
    setChatAssistantBubbleColor,
  };
}

// ─────────────────────────────────────────────────────────────
// 「我的」页面风格偏好（默认极简模式 minimalist）
// ─────────────────────────────────────────────────────────────

let cachedProfilePageStyle: ProfilePageStyleMode = 'minimalist';
const profilePageStyleListeners = new Set<(mode: ProfilePageStyleMode) => void>();

export function getCachedProfilePageStyleMode(): ProfilePageStyleMode {
  return cachedProfilePageStyle;
}

export function useProfilePageStylePreference(space: PixorySpace = 'normal') {
  const [styleMode, setStyleModeState] = useState<ProfilePageStyleMode>(cachedProfilePageStyle);

  useEffect(() => {
    let isMounted = true;
    const listener = (val: ProfilePageStyleMode) => {
      if (isMounted) setStyleModeState(val);
    };
    profilePageStyleListeners.add(listener);

    void runWithDatabaseSpace(space, async (db) => {
      const mode = await settingsRepository.getProfilePageStyleMode(db);
      cachedProfilePageStyle = mode;
      if (isMounted) setStyleModeState(mode);
    }).catch(() => undefined);

    return () => {
      isMounted = false;
      profilePageStyleListeners.delete(listener);
    };
  }, [space]);

  const setProfilePageStyleMode = useCallback(
    (mode: ProfilePageStyleMode) => {
      cachedProfilePageStyle = mode;
      setStyleModeState(mode);
      profilePageStyleListeners.forEach((fn) => fn(mode));
      void runWithDatabaseSpace(space, (db) => settingsRepository.setProfilePageStyleMode(db, mode)).catch(() => undefined);
    },
    [space]
  );

  return [styleMode, setProfilePageStyleMode] as const;
}

// ─────────────────────────────────────────────────────────────
// 整理页视觉风格偏好（沉浸玻璃模式 / 简约列表模式）与分组大封面布局
// ─────────────────────────────────────────────────────────────

const cachedOrganizePageStyleBySpace: Record<PixorySpace, OrganizePageStyleMode> = {
  normal: 'immersive',
  personal: 'immersive',
};
const organizePageStyleListeners = new Set<(space: PixorySpace, mode: OrganizePageStyleMode) => void>();

export function getCachedOrganizePageStyleMode(space: PixorySpace = 'normal'): OrganizePageStyleMode {
  return cachedOrganizePageStyleBySpace[space] ?? 'immersive';
}

export function useOrganizePageStylePreference(space: PixorySpace = 'normal') {
  const [styleMode, setStyleModeState] = useState<OrganizePageStyleMode>(
    () => cachedOrganizePageStyleBySpace[space] ?? 'immersive',
  );

  useEffect(() => {
    let isMounted = true;
    setStyleModeState(cachedOrganizePageStyleBySpace[space] ?? 'immersive');
    const listener = (targetSpace: PixorySpace, val: OrganizePageStyleMode) => {
      if (isMounted && targetSpace === space) {
        setStyleModeState(val);
      }
    };
    organizePageStyleListeners.add(listener);

    void runWithDatabaseSpace(space, async (db) => {
      const mode = await settingsRepository.getOrganizePageStyleMode(db);
      cachedOrganizePageStyleBySpace[space] = mode;
      if (isMounted) setStyleModeState(mode);
    }).catch(() => undefined);

    return () => {
      isMounted = false;
      organizePageStyleListeners.delete(listener);
    };
  }, [space]);

  const setOrganizePageStyleMode = useCallback(
    (mode: OrganizePageStyleMode) => {
      cachedOrganizePageStyleBySpace[space] = mode;
      setStyleModeState(mode);
      organizePageStyleListeners.forEach((fn) => fn(space, mode));
      void runWithDatabaseSpace(space, (db) => settingsRepository.setOrganizePageStyleMode(db, mode)).catch(() => undefined);
    },
    [space],
  );

  return [styleMode, setOrganizePageStyleMode] as const;
}

const cachedOrganizeGroupLayoutBySpace: Record<PixorySpace, OrganizeGroupLayoutMode> = {
  normal: 'poster',
  personal: 'poster',
};
const organizeGroupLayoutListeners = new Set<(space: PixorySpace, mode: OrganizeGroupLayoutMode) => void>();

export function useOrganizeGroupLayoutPreference(space: PixorySpace = 'normal') {
  const [layoutMode, setLayoutModeState] = useState<OrganizeGroupLayoutMode>(
    () => cachedOrganizeGroupLayoutBySpace[space] ?? 'poster',
  );

  useEffect(() => {
    let isMounted = true;
    setLayoutModeState(cachedOrganizeGroupLayoutBySpace[space] ?? 'poster');
    const listener = (targetSpace: PixorySpace, val: OrganizeGroupLayoutMode) => {
      if (isMounted && targetSpace === space) {
        setLayoutModeState(val);
      }
    };
    organizeGroupLayoutListeners.add(listener);

    void runWithDatabaseSpace(space, async (db) => {
      const mode = await settingsRepository.getOrganizeGroupLayoutMode(db);
      cachedOrganizeGroupLayoutBySpace[space] = mode;
      if (isMounted) setLayoutModeState(mode);
    }).catch(() => undefined);

    return () => {
      isMounted = false;
      organizeGroupLayoutListeners.delete(listener);
    };
  }, [space]);

  const setOrganizeGroupLayoutMode = useCallback(
    (mode: OrganizeGroupLayoutMode) => {
      cachedOrganizeGroupLayoutBySpace[space] = mode;
      setLayoutModeState(mode);
      organizeGroupLayoutListeners.forEach((fn) => fn(space, mode));
      void runWithDatabaseSpace(space, (db) => settingsRepository.setOrganizeGroupLayoutMode(db, mode)).catch(() => undefined);
    },
    [space],
  );

  return [layoutMode, setOrganizeGroupLayoutMode] as const;
}

// ─────────────────────────────────────────────────────────────
// 首页视觉风格偏好（画廊模式 / 既有简约模式）
// ─────────────────────────────────────────────────────────────

const cachedHomePageStyleBySpace: Record<PixorySpace, HomePageStyleMode> = {
  normal: 'gallery',
  personal: 'gallery',
};
const homePageStyleListeners = new Set<(space: PixorySpace, mode: HomePageStyleMode) => void>();

export function getCachedHomePageStyleMode(space: PixorySpace = 'normal'): HomePageStyleMode {
  return cachedHomePageStyleBySpace[space] ?? 'gallery';
}

export function useHomePageStylePreference(space: PixorySpace = 'normal') {
  const [styleMode, setStyleModeState] = useState<HomePageStyleMode>(
    () => cachedHomePageStyleBySpace[space] ?? 'gallery',
  );

  useEffect(() => {
    let isMounted = true;
    setStyleModeState(cachedHomePageStyleBySpace[space] ?? 'gallery');
    const listener = (targetSpace: PixorySpace, val: HomePageStyleMode) => {
      if (isMounted && targetSpace === space) {
        setStyleModeState(val);
      }
    };
    homePageStyleListeners.add(listener);

    void runWithDatabaseSpace(space, async (db) => {
      const mode = await settingsRepository.getHomePageStyleMode(db);
      cachedHomePageStyleBySpace[space] = mode;
      if (isMounted) setStyleModeState(mode);
    }).catch(() => undefined);

    return () => {
      isMounted = false;
      homePageStyleListeners.delete(listener);
    };
  }, [space]);

  const setHomePageStyleMode = useCallback(
    (mode: HomePageStyleMode) => {
      cachedHomePageStyleBySpace[space] = mode;
      setStyleModeState(mode);
      homePageStyleListeners.forEach((fn) => fn(space, mode));
      void runWithDatabaseSpace(space, (db) => settingsRepository.setHomePageStyleMode(db, mode)).catch(() => undefined);
    },
    [space],
  );

  return [styleMode, setHomePageStyleMode] as const;
}

// ─────────────────────────────────────────────────────────────
// 个人信息偏好（头像圆角大小、是否佩戴头像框）
// ─────────────────────────────────────────────────────────────

export interface ProfileInfoValues {
  avatarRadius: number;
  avatarFrameEnabled: boolean;
  avatarUri: string | null;
}

let cachedProfileInfo: ProfileInfoValues = {
  avatarRadius: 34,
  avatarFrameEnabled: false,
  avatarUri: null,
};
const profileInfoListeners = new Set<(values: ProfileInfoValues) => void>();

export function getCachedProfileInfoPreferences(): ProfileInfoValues {
  return cachedProfileInfo;
}

export function useProfileInfoPreferences(space: PixorySpace = 'normal') {
  const [infoState, setInfoState] = useState<ProfileInfoValues>(cachedProfileInfo);

  useEffect(() => {
    let isMounted = true;
    const listener = (vals: ProfileInfoValues) => {
      if (isMounted) setInfoState(vals);
    };
    profileInfoListeners.add(listener);

    void runWithDatabaseSpace(space, async (db) => {
      const [avatarRadius, avatarFrameEnabled, avatarUri] = await Promise.all([
        settingsRepository.getProfileAvatarRadius(db),
        settingsRepository.getProfileAvatarFrameEnabled(db),
        settingsRepository.getProfileAvatarUri(db),
      ]);
      const nextVals: ProfileInfoValues = { avatarRadius, avatarFrameEnabled, avatarUri };
      cachedProfileInfo = nextVals;
      if (isMounted) setInfoState(nextVals);
    }).catch(() => undefined);

    return () => {
      isMounted = false;
      profileInfoListeners.delete(listener);
    };
  }, [space]);

  const setProfileAvatarRadius = useCallback(
    (radius: number) => {
      const nextVals = { ...cachedProfileInfo, avatarRadius: radius };
      cachedProfileInfo = nextVals;
      setInfoState(nextVals);
      profileInfoListeners.forEach((fn) => fn(nextVals));
      void runWithDatabaseSpace(space, (db) => settingsRepository.setProfileAvatarRadius(db, radius)).catch(() => undefined);
    },
    [space]
  );

  const setProfileAvatarFrameEnabled = useCallback(
    (enabled: boolean) => {
      const nextVals = { ...cachedProfileInfo, avatarFrameEnabled: enabled };
      cachedProfileInfo = nextVals;
      setInfoState(nextVals);
      profileInfoListeners.forEach((fn) => fn(nextVals));
      void runWithDatabaseSpace(space, (db) => settingsRepository.setProfileAvatarFrameEnabled(db, enabled)).catch(() => undefined);
    },
    [space]
  );

  return {
    ...infoState,
    setProfileAvatarRadius,
    setProfileAvatarFrameEnabled,
  };
}

// ─────────────────────────────────────────────────────────────
// 底部导航栏样式与冷启动 / 跨日切空间自动轮换偏好（双空间独立隔离）
// ─────────────────────────────────────────────────────────────

export const BOTTOM_TAB_BAR_RANDOM_COOLDOWN_MS = 12 * 60 * 60 * 1000;

export interface BottomTabBarStylePreferenceState {
  styleMode: BottomTabBarConcreteStyleMode;
  resolvedStyle: BottomTabBarConcreteStyleMode;
  autoRandomEnabled: boolean;
  lastRandomAt: number;
  dampingLevel: BottomTabBarDampingLevel;
}

function getLocalCalendarDayKey(timestampMs: number): string {
  const d = new Date(timestampMs);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/**
 * Pure cooldown predicate for automatic style rotation on space switch:
 * rotates strictly when crossing a local calendar day OR >= 12 hours have elapsed since `lastRandomAt`.
 */
export function shouldRotateRandomStyleOnSpaceSwitch(
  lastRandomAt: number,
  nowMs: number = Date.now(),
): boolean {
  if (!Number.isFinite(lastRandomAt) || lastRandomAt <= 0) {
    return true;
  }
  // Clock rollback protection (user set device date backwards): stay conservative and never thrash
  if (!Number.isFinite(nowMs) || nowMs < lastRandomAt) {
    return false;
  }
  if (nowMs - lastRandomAt >= BOTTOM_TAB_BAR_RANDOM_COOLDOWN_MS) {
    return true;
  }
  return getLocalCalendarDayKey(lastRandomAt) !== getLocalCalendarDayKey(nowMs);
}

/**
 * Picks a concrete bottom tab bar style strictly avoiding immediate consecutive repeats.
 */
export function pickNextRandomBottomTabBarStyle(
  exclude?: BottomTabBarConcreteStyleMode | null,
  rng: () => number = Math.random,
): BottomTabBarConcreteStyleMode {
  const pool = exclude
    ? VALID_BOTTOM_TAB_BAR_STYLE_MODES.filter((item) => item !== exclude)
    : [...VALID_BOTTOM_TAB_BAR_STYLE_MODES];
  const safePool = pool.length > 0 ? pool : VALID_BOTTOM_TAB_BAR_STYLE_MODES;
  const raw = rng();
  const clamped = Number.isFinite(raw) ? Math.max(0, Math.min(0.999999, raw)) : 0;
  const idx = Math.floor(clamped * safePool.length);
  return safePool[idx] ?? 'ink_ribbon';
}

const cachedBottomTabBarStateBySpace: Record<PixorySpace, BottomTabBarStylePreferenceState> = {
  normal: {
    styleMode: 'ink_ribbon',
    resolvedStyle: 'ink_ribbon',
    autoRandomEnabled: true,
    lastRandomAt: 0,
    dampingLevel: 'high',
  },
  personal: {
    styleMode: 'ink_ribbon',
    resolvedStyle: 'ink_ribbon',
    autoRandomEnabled: true,
    lastRandomAt: 0,
    dampingLevel: 'high',
  },
};

let cachedLongPressHintSeen: boolean | null = null;
let cachedSwitcherTipSeen: boolean | null = null;

// Process-level cold-start tracker: warm background->foreground resume NEVER clears this set.
const coldStartResolvedSpaces = new Set<PixorySpace>();
const inFlightHydrationBySpace: Partial<
  Record<PixorySpace, Promise<BottomTabBarStylePreferenceState>>
> = {};
const bottomTabBarStyleListeners = new Set<
  (space: PixorySpace, state: BottomTabBarStylePreferenceState) => void
>();

function emitBottomTabBarState(space: PixorySpace, next: BottomTabBarStylePreferenceState): void {
  cachedBottomTabBarStateBySpace[space] = next;
  bottomTabBarStyleListeners.forEach((fn) => fn(space, next));
}

/**
 * Hydrates & resolves a space's bottom tab bar style (deduped in-flight).
 * Call before `setIsReady(true)` on cold start so frame 1 mounts with the final barStyle and height
 * (zero ink_ribbon -> drawer_bookmarks +16dp layout jump).
 */
export async function preloadBottomTabBarStylePreference(
  space: PixorySpace = 'normal',
): Promise<BottomTabBarStylePreferenceState> {
  const existing = inFlightHydrationBySpace[space];
  if (existing) {
    return existing;
  }

  const task = runWithDatabaseSpace(space, async (db) => {
    const [storedStyle, autoRandomEnabled, lastRandomStyle, lastRandomAt, dampingLevel] =
      await Promise.all([
        settingsRepository.getBottomTabBarStyleMode(db),
        settingsRepository.getBottomTabBarAutoRandomEnabled(db),
        settingsRepository.getBottomTabBarLastRandomStyle(db),
        settingsRepository.getBottomTabBarLastRandomAt(db),
        settingsRepository.getBottomTabBarDampingLevel(db),
      ]);

    const now = Date.now();
    const isColdStartForSpace = !coldStartResolvedSpaces.has(space);
    coldStartResolvedSpaces.add(space);

    let resolvedStyle: BottomTabBarConcreteStyleMode = storedStyle;
    let nextLastRandomAt = lastRandomAt;

    if (autoRandomEnabled) {
      const currentCached = cachedBottomTabBarStateBySpace[space];
      const shouldRotate =
        isColdStartForSpace || shouldRotateRandomStyleOnSpaceSwitch(lastRandomAt, now);

      if (shouldRotate) {
        const picked = pickNextRandomBottomTabBarStyle(lastRandomStyle ?? storedStyle);
        resolvedStyle = picked;
        nextLastRandomAt = now;
        await Promise.all([
          settingsRepository.setBottomTabBarLastRandomStyle(db, picked),
          settingsRepository.setBottomTabBarLastRandomAt(db, now),
        ]);
      } else {
        resolvedStyle = lastRandomStyle ?? currentCached.resolvedStyle ?? storedStyle;
      }
    }

    const nextState: BottomTabBarStylePreferenceState = {
      styleMode: storedStyle,
      resolvedStyle,
      autoRandomEnabled,
      lastRandomAt: nextLastRandomAt,
      dampingLevel,
    };
    emitBottomTabBarState(space, nextState);
    return nextState;
  })
    .catch(() => cachedBottomTabBarStateBySpace[space])
    .finally(() => {
      delete inFlightHydrationBySpace[space];
    });

  inFlightHydrationBySpace[space] = task;
  return task;
}

export function getCachedBottomTabBarStyleState(
  space: PixorySpace = 'normal',
): BottomTabBarStylePreferenceState {
  return cachedBottomTabBarStateBySpace[space];
}

export function __resetBottomTabBarRandomSessionForTest(): void {
  coldStartResolvedSpaces.clear();
  delete inFlightHydrationBySpace.normal;
  delete inFlightHydrationBySpace.personal;
  cachedLongPressHintSeen = null;
  cachedSwitcherTipSeen = null;
  cachedBottomTabBarStateBySpace.normal = {
    styleMode: 'ink_ribbon',
    resolvedStyle: 'ink_ribbon',
    autoRandomEnabled: true,
    lastRandomAt: 0,
    dampingLevel: 'high',
  };
  cachedBottomTabBarStateBySpace.personal = {
    styleMode: 'ink_ribbon',
    resolvedStyle: 'ink_ribbon',
    autoRandomEnabled: true,
    lastRandomAt: 0,
    dampingLevel: 'high',
  };
}

export async function getBottomTabBarLongPressHintSeen(): Promise<boolean> {
  if (cachedLongPressHintSeen !== null) {
    return cachedLongPressHintSeen;
  }
  try {
    const seen = await runWithDatabaseSpace('normal', (db) =>
      settingsRepository.getBottomTabBarLongPressHintSeen(db),
    );
    cachedLongPressHintSeen = seen;
    return seen;
  } catch {
    return true;
  }
}

export function markBottomTabBarLongPressHintSeen(): void {
  cachedLongPressHintSeen = true;
  void runWithDatabaseSpace('normal', (db) =>
    settingsRepository.setBottomTabBarLongPressHintSeen(db, true),
  ).catch(() => undefined);
}

export async function getBottomTabBarSwitcherTipSeen(): Promise<boolean> {
  if (cachedSwitcherTipSeen !== null) {
    return cachedSwitcherTipSeen;
  }
  try {
    const seen = await runWithDatabaseSpace('normal', (db) =>
      settingsRepository.getBottomTabBarSwitcherTipSeen(db),
    );
    cachedSwitcherTipSeen = seen;
    return seen;
  } catch {
    return true;
  }
}

export function markBottomTabBarSwitcherTipSeen(): void {
  cachedSwitcherTipSeen = true;
  void runWithDatabaseSpace('normal', (db) =>
    settingsRepository.setBottomTabBarSwitcherTipSeen(db, true),
  ).catch(() => undefined);
}

export function useBottomTabBarStylePreference(space: PixorySpace = 'normal') {
  const [state, setState] = useState<BottomTabBarStylePreferenceState>(
    () => cachedBottomTabBarStateBySpace[space],
  );

  useEffect(() => {
    let isMounted = true;
    setState(cachedBottomTabBarStateBySpace[space]);

    const listener = (targetSpace: PixorySpace, next: BottomTabBarStylePreferenceState) => {
      if (isMounted && targetSpace === space) {
        setState(next);
      }
    };
    bottomTabBarStyleListeners.add(listener);

    void preloadBottomTabBarStylePreference(space);

    return () => {
      isMounted = false;
      bottomTabBarStyleListeners.delete(listener);
    };
  }, [space]);

  const setStyleMode = useCallback(
    (mode: BottomTabBarConcreteStyleMode) => {
      const prev = cachedBottomTabBarStateBySpace[space];
      const now = Date.now();
      const next: BottomTabBarStylePreferenceState = {
        styleMode: mode,
        resolvedStyle: mode,
        autoRandomEnabled: prev.autoRandomEnabled,
        lastRandomAt: prev.autoRandomEnabled ? now : prev.lastRandomAt,
        dampingLevel: prev.dampingLevel,
      };
      emitBottomTabBarState(space, next);
      void runWithDatabaseSpace(space, async (db) => {
        await settingsRepository.setBottomTabBarStyleMode(db, mode);
        if (prev.autoRandomEnabled) {
          await Promise.all([
            settingsRepository.setBottomTabBarLastRandomStyle(db, mode),
            settingsRepository.setBottomTabBarLastRandomAt(db, now),
          ]);
        }
      }).catch(() => undefined);
    },
    [space],
  );

  const setAutoRandomEnabled = useCallback(
    (enabled: boolean) => {
      const prev = cachedBottomTabBarStateBySpace[space];
      const now = Date.now();
      const nextResolved = enabled ? prev.resolvedStyle : prev.styleMode;
      const nextLastRandomAt = enabled ? (prev.lastRandomAt > 0 ? prev.lastRandomAt : now) : prev.lastRandomAt;
      const next: BottomTabBarStylePreferenceState = {
        styleMode: prev.styleMode,
        resolvedStyle: nextResolved,
        autoRandomEnabled: enabled,
        lastRandomAt: nextLastRandomAt,
        dampingLevel: prev.dampingLevel,
      };
      emitBottomTabBarState(space, next);
      void runWithDatabaseSpace(space, async (db) => {
        await settingsRepository.setBottomTabBarAutoRandomEnabled(db, enabled);
        if (enabled && prev.lastRandomAt <= 0) {
          await Promise.all([
            settingsRepository.setBottomTabBarLastRandomStyle(db, nextResolved),
            settingsRepository.setBottomTabBarLastRandomAt(db, now),
          ]);
        }
      }).catch(() => undefined);
    },
    [space],
  );

  const rerollRandomStyle = useCallback(() => {
    const prev = cachedBottomTabBarStateBySpace[space];
    const picked = pickNextRandomBottomTabBarStyle(prev.resolvedStyle);
    const now = Date.now();
    const next: BottomTabBarStylePreferenceState = {
      styleMode: prev.styleMode,
      resolvedStyle: picked,
      autoRandomEnabled: prev.autoRandomEnabled,
      lastRandomAt: now,
      dampingLevel: prev.dampingLevel,
    };
    emitBottomTabBarState(space, next);
    void runWithDatabaseSpace(space, async (db) => {
      await Promise.all([
        settingsRepository.setBottomTabBarLastRandomStyle(db, picked),
        settingsRepository.setBottomTabBarLastRandomAt(db, now),
      ]);
    }).catch(() => undefined);
  }, [space]);

  const setDampingLevel = useCallback(
    (level: BottomTabBarDampingLevel) => {
      const prev = cachedBottomTabBarStateBySpace[space];
      if (prev.dampingLevel === level) return;
      const next: BottomTabBarStylePreferenceState = {
        ...prev,
        dampingLevel: level,
      };
      emitBottomTabBarState(space, next);
      void runWithDatabaseSpace(space, (db) =>
        settingsRepository.setBottomTabBarDampingLevel(db, level),
      ).catch(() => undefined);
    },
    [space],
  );

  const applySwitcherSelection = useCallback(
    (payload: {
      resolvedStyle: BottomTabBarConcreteStyleMode;
      autoRandomEnabled: boolean;
      dampingLevel: BottomTabBarDampingLevel;
    }) => {
      const prev = cachedBottomTabBarStateBySpace[space];
      const now = Date.now();
      const nextStyleMode = payload.autoRandomEnabled ? prev.styleMode : payload.resolvedStyle;
      const next: BottomTabBarStylePreferenceState = {
        styleMode: nextStyleMode,
        resolvedStyle: payload.resolvedStyle,
        autoRandomEnabled: payload.autoRandomEnabled,
        lastRandomAt: payload.autoRandomEnabled ? now : prev.lastRandomAt,
        dampingLevel: payload.dampingLevel,
      };
      emitBottomTabBarState(space, next);
      void runWithDatabaseSpace(space, async (db) => {
        const ops: Array<Promise<void>> = [
          settingsRepository.setBottomTabBarAutoRandomEnabled(db, payload.autoRandomEnabled),
          settingsRepository.setBottomTabBarDampingLevel(db, payload.dampingLevel),
        ];
        if (payload.autoRandomEnabled) {
          ops.push(
            settingsRepository.setBottomTabBarLastRandomStyle(db, payload.resolvedStyle),
            settingsRepository.setBottomTabBarLastRandomAt(db, now),
          );
        } else {
          ops.push(settingsRepository.setBottomTabBarStyleMode(db, payload.resolvedStyle));
        }
        await Promise.all(ops);
      }).catch(() => undefined);
    },
    [space],
  );

  return {
    ...state,
    setStyleMode,
    setAutoRandomEnabled,
    rerollRandomStyle,
    setDampingLevel,
    applySwitcherSelection,
  };
}
