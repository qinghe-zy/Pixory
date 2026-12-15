import * as FileSystem from 'expo-file-system/legacy';

import type { PixorySpace } from '../database';
import {
  normalizeExhibitionHubModeId,
  type ExhibitionHubModeId,
} from '../utils/exhibitionHubRegistry';
import {
  normalizeZineAutoPlayInterval,
  ZINE_AUTOPLAY_DEFAULT_S,
  type ZineAutoPlayIntervalSec,
} from '../utils/zineAutoPlay';
import type { ZinePaperFinish, ZinePaperSelection } from '../utils/zineLayoutEngine';
import {
  DEFAULT_ZINE_CHROMATIC_POOL,
  normalizeZineChromaticPool,
  normalizeZinePaperSelection,
} from '../utils/zinePaperChromatic';

export type VideoOrientationPreference = 'portrait' | 'landscape' | 'system';
export type VideoPlaybackOrder = 'sequence' | 'shuffle' | 'single';
export type ImageReaderMode = 'horizontal-ltr' | 'horizontal-rtl' | 'vertical-continuous';
export type ImageFitMode = 'contain' | 'width' | 'original';
export type ExhibitionFinish = 'pure-white' | 'warm-paper' | 'darkroom-backlit' | 'obsidian-mat';
export type ExhibitionIntervalSec = 1 | 3 | 8 | 12 | 20 | 30;
export type ExhibitionOrderMode = 'curated' | 'chromatic' | 'shuffle';
export type ExhibitionScopeMode = 'favorites-first' | 'all';
export type ExhibitionCaptionMode = 'off' | 'code' | 'clock';
export type ExhibitionSceneMode =
  | 'classic'
  | 'komorebi-sun'
  | 'komorebi-leaves'
  | 'komorebi-rain'
  | 'minimal-clock';

export interface ExhibitionPreferences {
  finish: ExhibitionFinish;
  intervalSec: ExhibitionIntervalSec;
  orderMode: ExhibitionOrderMode;
  scopeMode: ExhibitionScopeMode;
  captionMode: ExhibitionCaptionMode;
  gentleBreath: boolean;
  sceneMode?: ExhibitionSceneMode;
  timeAwareOrder?: boolean;
}

export interface VideoPlayerPreferences {
  speed: number;
  holdSpeed: number;
  orientationPreference: VideoOrientationPreference;
  playbackOrder: VideoPlaybackOrder;
  lockedByDefault: boolean;
}

export interface ImageViewerPreferences {
  readerMode: ImageReaderMode;
  fitMode: ImageFitMode;
  showFilmstrip: boolean;
  backlitSlideGlow?: boolean;
  tapEdgeToPage?: boolean;
  tapEdgeToPageV2?: boolean;
  immersiveHintSeenCount?: number;
  exhibition?: ExhibitionPreferences;
}

const PREFERENCE_DIR = `${FileSystem.documentDirectory ?? ''}pixory/preferences/`;
const VIDEO_PLAYER_PREFERENCES_URI = `${PREFERENCE_DIR}videoPlayerPreferences.json`;
const IMAGE_VIEWER_PREFERENCES_URI = `${PREFERENCE_DIR}imageViewerPreferences.json`;
const ZINE_EXPORT_PREFERENCES_URI = `${PREFERENCE_DIR}zineExportPreferences.json`;

export interface ZineExportPreferences {
  showPlateCode: boolean;
  autoPlaySeconds: ZineAutoPlayIntervalSec;
  paperSelection: ZinePaperSelection;
  chromaticPaperPool: ZinePaperFinish[];
  lastExhibitionMode: ExhibitionHubModeId | null;
}

export const DEFAULT_ZINE_EXPORT_PREFERENCES: ZineExportPreferences = {
  showPlateCode: true,
  autoPlaySeconds: ZINE_AUTOPLAY_DEFAULT_S,
  paperSelection: 'chromatic',
  chromaticPaperPool: [...DEFAULT_ZINE_CHROMATIC_POOL],
  lastExhibitionMode: null,
};

// Personal space ephemeral preferences live strictly in memory and never touch disk.
let personalZineExportPreferences: ZineExportPreferences = {
  ...DEFAULT_ZINE_EXPORT_PREFERENCES,
  chromaticPaperPool: [...DEFAULT_ZINE_CHROMATIC_POOL],
};

export const DEFAULT_VIDEO_PLAYER_PREFERENCES: VideoPlayerPreferences = {
  speed: 1,
  holdSpeed: 3,
  orientationPreference: 'portrait',
  playbackOrder: 'sequence',
  lockedByDefault: false,
};

export const DEFAULT_EXHIBITION_PREFERENCES: ExhibitionPreferences = {
  finish: 'warm-paper',
  intervalSec: 12,
  orderMode: 'curated',
  scopeMode: 'all',
  captionMode: 'off',
  gentleBreath: false,
  sceneMode: 'komorebi-sun',
  timeAwareOrder: true,
};

export const DEFAULT_IMAGE_VIEWER_PREFERENCES: ImageViewerPreferences = {
  readerMode: 'horizontal-ltr',
  fitMode: 'contain',
  showFilmstrip: false,
  backlitSlideGlow: true,
  tapEdgeToPage: true,
  tapEdgeToPageV2: true,
  immersiveHintSeenCount: 0,
  exhibition: DEFAULT_EXHIBITION_PREFERENCES,
};

async function ensurePreferenceDir() {
  if (!FileSystem.documentDirectory) {
    return;
  }
  await FileSystem.makeDirectoryAsync(PREFERENCE_DIR, { intermediates: true }).catch(() => undefined);
}

const writeQueueByUri = new Map<string, Promise<void>>();

function enqueuePreferenceWrite(uri: string, task: () => Promise<void>): Promise<void> {
  const prev = writeQueueByUri.get(uri) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(task);
  const tracked = next.finally(() => {
    if (writeQueueByUri.get(uri) === tracked) {
      writeQueueByUri.delete(uri);
    }
  });
  writeQueueByUri.set(uri, tracked);
  return tracked;
}

async function readPreferenceFile<T>(uri: string, defaults: T): Promise<T> {
  try {
    const info = await FileSystem.getInfoAsync(uri);
    if (!info.exists) {
      return defaults;
    }
    const content = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.UTF8 });
    const parsed: unknown = JSON.parse(content);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return defaults;
    }
    return { ...defaults, ...(parsed as Partial<T>) } as T;
  } catch {
    return defaults;
  }
}

async function writePreferenceFile(uri: string, value: unknown) {
  if (!FileSystem.documentDirectory) {
    return;
  }
  await ensurePreferenceDir();
  await FileSystem.writeAsStringAsync(uri, JSON.stringify(value), { encoding: FileSystem.EncodingType.UTF8 });
}

export async function loadVideoPlayerPreferences(): Promise<VideoPlayerPreferences> {
  return readPreferenceFile(VIDEO_PLAYER_PREFERENCES_URI, DEFAULT_VIDEO_PLAYER_PREFERENCES);
}

export async function saveVideoPlayerPreferences(input: Partial<VideoPlayerPreferences>): Promise<void> {
  return enqueuePreferenceWrite(VIDEO_PLAYER_PREFERENCES_URI, async () => {
    const current = await loadVideoPlayerPreferences();
    await writePreferenceFile(VIDEO_PLAYER_PREFERENCES_URI, { ...current, ...input });
  });
}

export async function loadImageViewerPreferences(): Promise<ImageViewerPreferences> {
  const raw = await readPreferenceFile(IMAGE_VIEWER_PREFERENCES_URI, DEFAULT_IMAGE_VIEWER_PREFERENCES);
  // Migrate devices that persisted legacy `tapEdgeToPage: false` back to default-on edge paging.
  const resolvedTapEdgeToPage = typeof raw.tapEdgeToPageV2 === 'boolean' ? raw.tapEdgeToPageV2 : true;
  return {
    ...raw,
    backlitSlideGlow: typeof raw.backlitSlideGlow === 'boolean' ? raw.backlitSlideGlow : true,
    exhibition: {
      ...DEFAULT_EXHIBITION_PREFERENCES,
      ...(raw.exhibition ?? {}),
    },
    tapEdgeToPage: resolvedTapEdgeToPage,
    tapEdgeToPageV2: resolvedTapEdgeToPage,
  };
}

export async function saveImageViewerPreferences(input: Partial<ImageViewerPreferences>): Promise<void> {
  return enqueuePreferenceWrite(IMAGE_VIEWER_PREFERENCES_URI, async () => {
    const current = await loadImageViewerPreferences();
    const nextPatch: Partial<ImageViewerPreferences> =
      typeof input.tapEdgeToPage === 'boolean'
        ? { ...input, tapEdgeToPageV2: input.tapEdgeToPage }
        : input;
    await writePreferenceFile(IMAGE_VIEWER_PREFERENCES_URI, { ...current, ...nextPatch });
  });
}

export async function loadZineExportPreferences(space: PixorySpace): Promise<ZineExportPreferences> {
  if (space === 'personal') {
    return {
      ...personalZineExportPreferences,
      chromaticPaperPool: [...personalZineExportPreferences.chromaticPaperPool],
    };
  }
  const raw = await readPreferenceFile(ZINE_EXPORT_PREFERENCES_URI, DEFAULT_ZINE_EXPORT_PREFERENCES);
  const paperSelection = normalizeZinePaperSelection(raw.paperSelection);
  const chromaticPaperPool = normalizeZineChromaticPool(raw.chromaticPaperPool);
  return {
    showPlateCode: typeof raw.showPlateCode === 'boolean' ? raw.showPlateCode : true,
    autoPlaySeconds: normalizeZineAutoPlayInterval(raw.autoPlaySeconds),
    paperSelection,
    chromaticPaperPool,
    lastExhibitionMode: normalizeExhibitionHubModeId(raw.lastExhibitionMode),
  };
}

export async function saveZineExportPreferences(
  space: PixorySpace,
  input: Partial<ZineExportPreferences>,
): Promise<void> {
  if (space === 'personal') {
    personalZineExportPreferences = {
      ...personalZineExportPreferences,
      ...(typeof input.showPlateCode === 'boolean' ? { showPlateCode: input.showPlateCode } : {}),
      ...(input.autoPlaySeconds !== undefined
        ? { autoPlaySeconds: normalizeZineAutoPlayInterval(input.autoPlaySeconds) }
        : {}),
      ...(input.paperSelection !== undefined
        ? { paperSelection: normalizeZinePaperSelection(input.paperSelection) }
        : {}),
      ...(input.chromaticPaperPool !== undefined
        ? { chromaticPaperPool: normalizeZineChromaticPool(input.chromaticPaperPool) }
        : {}),
      ...(input.lastExhibitionMode !== undefined
        ? { lastExhibitionMode: normalizeExhibitionHubModeId(input.lastExhibitionMode) }
        : {}),
    };
    return;
  }
  return enqueuePreferenceWrite(ZINE_EXPORT_PREFERENCES_URI, async () => {
    const current = await loadZineExportPreferences('normal');
    await writePreferenceFile(ZINE_EXPORT_PREFERENCES_URI, { ...current, ...input });
  });
}

export function clearPersonalZineExportPreferences(): void {
  personalZineExportPreferences = {
    ...DEFAULT_ZINE_EXPORT_PREFERENCES,
    chromaticPaperPool: [...DEFAULT_ZINE_CHROMATIC_POOL],
  };
}
