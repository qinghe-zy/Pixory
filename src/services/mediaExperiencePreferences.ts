import * as FileSystem from 'expo-file-system/legacy';

export type VideoOrientationPreference = 'portrait' | 'landscape' | 'system';
export type VideoPlaybackOrder = 'sequence' | 'shuffle' | 'single';
export type ImageReaderMode = 'horizontal-ltr' | 'horizontal-rtl' | 'vertical-continuous';
export type ImageFitMode = 'contain' | 'width' | 'original';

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
  tapEdgeToPage?: boolean;
  tapEdgeToPageV2?: boolean;
  immersiveHintSeenCount?: number;
}

const PREFERENCE_DIR = `${FileSystem.documentDirectory ?? ''}pixory/preferences/`;
const VIDEO_PLAYER_PREFERENCES_URI = `${PREFERENCE_DIR}videoPlayerPreferences.json`;
const IMAGE_VIEWER_PREFERENCES_URI = `${PREFERENCE_DIR}imageViewerPreferences.json`;

export const DEFAULT_VIDEO_PLAYER_PREFERENCES: VideoPlayerPreferences = {
  speed: 1,
  holdSpeed: 3,
  orientationPreference: 'portrait',
  playbackOrder: 'sequence',
  lockedByDefault: false,
};

export const DEFAULT_IMAGE_VIEWER_PREFERENCES: ImageViewerPreferences = {
  readerMode: 'horizontal-ltr',
  fitMode: 'contain',
  showFilmstrip: false,
  tapEdgeToPage: true,
  tapEdgeToPageV2: true,
  immersiveHintSeenCount: 0,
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
