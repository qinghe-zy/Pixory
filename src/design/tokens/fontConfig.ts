/**
 * Centralized, configurable typography registry for Pixory (v2 Three-Domain Architecture).
 *
 * Design principles:
 * 1. Global CJK UI copy, Companion Chat (IM), Long Chat (AI), tool headings, pills, and
 *    buttons follow the device's native system font (`undefined`) with real OS weights
 *    ('400' / '500' / '600' / '700') — eliminating 20.6 MB of startup CJK font loading
 *    while honoring the user's preferred reading typeface.
 * 2. Pure-ASCII/numeric readouts, counts, dimensions, ratios, HEX codes, keys, and code
 *    blocks use `JetBrainsMono` with tabular-nums (NEVER apply to strings containing CJK).
 * 3. `brandDisplay` (`PlayfairDisplay_400Regular_Italic`) and `latinSerif`
 *    (`PlayfairDisplay_400Regular`) load on frame 1 (362 KB total) for the "Pixory"
 *    wordmark, editorial watermarks, and pure-Latin gallery titles.
 * 4. `galleryDisplay` / `editorialAccent` (`ZCOOLXiaoWei_400Regular`) is lazy-loaded and
 *    STRICTLY reserved for >= 18dp CJK gallery display titles and Zine covers/colophons —
 *    NEVER UI controls, buttons, filter pills, or small body copy.
 */

export type AppFontPresetId = 'modern-editorial' | 'system-fallback';

export interface AppFontRoleMap {
  /** Regular CJK body copy, captions, labels, and form text (`undefined` = system font). */
  readonly sans: string | undefined;
  /** Emphasized CJK titles, headings, buttons, and pills (`undefined` = system font with weight '500'/'600'). */
  readonly sansMedium: string | undefined;
  /** Tabular monospace for pure numbers, dimensions, ratios, code, and HEX values (never CJK). */
  readonly numeric: string;
  /** Bold tabular monospace for count badges and emphasized numeric readouts. */
  readonly numericBold: string;
  /**
   * Ceremonial CJK display serif accent ONLY for >= 18dp Zine cover/colophon & gallery titles.
   * NEVER use in navigation bars, buttons, filter capsules, or body copy.
   */
  readonly editorialAccent: string;
  /** Latin editorial serif for subtle volume/plate labels and pure-Latin gallery titles. */
  readonly latinSerif: string;
  /** Italic Latin editorial serif accent. */
  readonly latinSerifItalic: string;
  /** Pure-Latin brand wordmark ("Pixory"). */
  readonly brandDisplay: string;
  /** Large gallery/exhibition CJK display serif (>= 18dp ONLY; never controls/pills/Kana). */
  readonly galleryDisplay: string;
  /** Reading & companion chat body font (`undefined` = system font). */
  readonly chatBody: string | undefined;
  /** Intimate brush handwriting for diary/colophon signatures. */
  readonly handwriting: string;
  /** Single-point vertical optical nudge (dp) for Android CJK control labels (0 on system font). */
  readonly labelOffsetY: number;
}

export interface AppFontPresetSpec {
  readonly id: AppFontPresetId;
  readonly label: string;
  readonly description: string;
  readonly roles: AppFontRoleMap;
}

export const FONT_PRESETS: Readonly<Record<AppFontPresetId, AppFontPresetSpec>> = {
  'modern-editorial': {
    id: 'modern-editorial',
    label: '三域分治 · 系统阅读 + 策展精粹',
    description: '常规界面与伴聊/长聊顺应系统字体，品牌字标 PlayfairDisplay、画廊大标题站酷小薇、纯数字代码 JetBrainsMono。',
    roles: {
      sans: undefined,
      sansMedium: undefined,
      numeric: 'JetBrainsMono_400Regular',
      numericBold: 'JetBrainsMono_700Bold',
      editorialAccent: 'ZCOOLXiaoWei_400Regular',
      latinSerif: 'PlayfairDisplay_400Regular',
      latinSerifItalic: 'PlayfairDisplay_400Regular_Italic',
      brandDisplay: 'PlayfairDisplay_400Regular_Italic',
      galleryDisplay: 'ZCOOLXiaoWei_400Regular',
      chatBody: undefined,
      handwriting: 'MaShanZheng_400Regular',
      labelOffsetY: 0,
    },
  },
  'system-fallback': {
    id: 'system-fallback',
    label: '系统回退预设',
    description: '紧急调试回退预设，非生产默认。',
    roles: {
      sans: undefined,
      sansMedium: undefined,
      numeric: 'JetBrainsMono_400Regular',
      numericBold: 'JetBrainsMono_700Bold',
      editorialAccent: 'ZCOOLXiaoWei_400Regular',
      latinSerif: 'PlayfairDisplay_400Regular',
      latinSerifItalic: 'PlayfairDisplay_400Regular_Italic',
      brandDisplay: 'PlayfairDisplay_400Regular_Italic',
      galleryDisplay: 'ZCOOLXiaoWei_400Regular',
      chatBody: undefined,
      handwriting: 'MaShanZheng_400Regular',
      labelOffsetY: 0,
    },
  },
} as const;

export const DEFAULT_FONT_PRESET_ID: AppFontPresetId = 'modern-editorial';

let activePresetId: AppFontPresetId = DEFAULT_FONT_PRESET_ID;
const listeners = new Set<(presetId: AppFontPresetId) => void>();

export function resolveFontRoles(presetId: AppFontPresetId = activePresetId): AppFontRoleMap {
  return FONT_PRESETS[presetId]?.roles ?? FONT_PRESETS[DEFAULT_FONT_PRESET_ID].roles;
}

export function getActiveFontPresetId(): AppFontPresetId {
  return activePresetId;
}

export function getActiveFontRoles(): AppFontRoleMap {
  return resolveFontRoles(activePresetId);
}

export function configureAppFontPreset(presetId: AppFontPresetId): AppFontRoleMap {
  if (!FONT_PRESETS[presetId] || presetId === activePresetId) {
    return resolveFontRoles(activePresetId);
  }
  activePresetId = presetId;
  listeners.forEach((listener) => {
    try {
      listener(presetId);
    } catch {
      // Ignore subscriber errors
    }
  });
  return resolveFontRoles(activePresetId);
}

export function subscribeFontPresetChange(listener: (presetId: AppFontPresetId) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function listFontPresets(): ReadonlyArray<AppFontPresetSpec> {
  return Object.values(FONT_PRESETS);
}

let galleryDisplayReady = false;
const galleryFontListeners = new Set<() => void>();

export function isGalleryDisplayFontReady(): boolean {
  return galleryDisplayReady;
}

export function markGalleryDisplayFontLoaded(): void {
  if (galleryDisplayReady) {
    return;
  }
  galleryDisplayReady = true;
  galleryFontListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  });
}

export function subscribeGalleryDisplayFontReady(listener: () => void): () => void {
  galleryFontListeners.add(listener);
  return () => {
    galleryFontListeners.delete(listener);
  };
}
