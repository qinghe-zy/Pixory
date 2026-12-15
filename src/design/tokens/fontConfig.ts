/**
 * Centralized, configurable typography registry for Pixory.
 *
 * Design principles:
 * 1. Global UI copy, headings, pills, buttons, and small labels use a bundled modern
 *    CJK sans-serif (`NotoSansSC_400Regular` + `NotoSansSC_500Medium`) so Android
 *    user-installed custom system fonts never bleed into the app.
 * 2. All numeric readouts, counts, dates, dimensions, ratios, codes, and HEX values
 *    use `JetBrainsMono` with tabular-nums.
 * 3. `editorialAccent` (`ZCOOLXiaoWei_400Regular`) is STRICTLY reserved for Zine
 *    monograph covers, colophons, and large ceremonial display accents — NEVER UI
 *    controls, buttons, filter pills, or small body copy.
 * 4. To switch the app's entire font family later, update `ACTIVE_FONT_PRESET_ID` or
 *    add a new entry to `FONT_PRESETS` here without editing individual screens.
 */

export type AppFontPresetId = 'modern-editorial' | 'system-fallback';

export interface AppFontRoleMap {
  /** Regular body copy, captions, labels, and form text (400 weight). */
  readonly sans: string;
  /** Titles, headings, buttons, and emphasized pills (500 weight; avoids Android synthetic bold fallback). */
  readonly sansMedium: string;
  /** Tabular monospace for numbers, dates, pixel dimensions, ratios, and HEX codes. */
  readonly numeric: string;
  /** Bold tabular monospace for count badges and emphasized readouts. */
  readonly numericBold: string;
  /**
   * Ceremonial CJK display serif accent ONLY for Zine monograph cover / colophon titles.
   * NEVER use in navigation bars, buttons, filter capsules, or body copy.
   */
  readonly editorialAccent: string;
  /** Latin editorial serif for subtle volume/plate labels. */
  readonly latinSerif: string;
  /** Italic Latin editorial serif accent. */
  readonly latinSerifItalic: string;
  /** Single-point vertical optical nudge (dp) for Android CJK control labels inside fixed-height pills. */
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
    label: '现代黑体 · 策展等宽',
    description: '内置思源黑体（Regular/Medium）+ JetBrainsMono 数字，小薇体仅作画册扉页点缀。',
    roles: {
      sans: 'NotoSansSC_400Regular',
      sansMedium: 'NotoSansSC_500Medium',
      numeric: 'JetBrainsMono_400Regular',
      numericBold: 'JetBrainsMono_700Bold',
      editorialAccent: 'ZCOOLXiaoWei_400Regular',
      latinSerif: 'PlayfairDisplay_400Regular',
      latinSerifItalic: 'PlayfairDisplay_400Regular_Italic',
      labelOffsetY: -0.5,
    },
  },
  'system-fallback': {
    id: 'system-fallback',
    label: '系统回退预设',
    description: '紧急调试回退预设，非生产默认。',
    roles: {
      sans: 'sans-serif',
      sansMedium: 'sans-serif-medium',
      numeric: 'JetBrainsMono_400Regular',
      numericBold: 'JetBrainsMono_700Bold',
      editorialAccent: 'ZCOOLXiaoWei_400Regular',
      latinSerif: 'PlayfairDisplay_400Regular',
      latinSerifItalic: 'PlayfairDisplay_400Regular_Italic',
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
