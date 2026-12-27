import * as FileSystem from 'expo-file-system/legacy';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import type { VideoPlayer, VideoThumbnail } from 'expo-video';

import {
  imageRepository,
  runWithDatabaseSpace,
  type ImageAssetRecord,
  type ImageListItem,
  type PixorySpace,
} from '../database';
import { computeFileSha256 } from '../native/pixoryMediaModule';
import { computeStoryboardSampleTimestamps, formatFrameTimecode } from '../utils/videoJogWheelMath';
import { emitAssetRestored } from './assetMutationEvents';
import { resetColorBackfillExhausted } from './colorExtractionService';
import {
  copyOriginalToAppStorage,
  deleteLocalFile,
  generateInternalFilename,
  getFileInfo,
} from './fileStorageService';
import { generateThumbnail } from './thumbnailService';

export interface CaptureVideoStillResult {
  asset: ImageAssetRecord;
  timestampMs: number;
}

export interface StoryboardFrameSample {
  timestampSec: number;
  timecodeLabel: string;
  uri: string;
  width: number;
  height: number;
}

function buildStillDisplayName(originalFilename: string, timestampMs: number, suffix?: string): string {
  const stem = originalFilename.replace(/\.[^.]+$/, '') || 'video';
  const tc = formatFrameTimecode(timestampMs).replace(/[:.]/g, '-');
  return suffix ? `${stem}_${suffix}_${tc}.png` : `${stem}_still_${tc}.png`;
}

/**
 * Captures the current native full-resolution frame from an active `VideoPlayer`,
 * stores it as a lossless PNG in the same IP + space, and links `sourceVideoAssetId` +
 * `sourceVideoTimestampMs` (SQLite V86) so ImageDetail can jump straight back to that second.
 */
export async function captureVideoStillToIp({
  player,
  videoAsset,
  timestampMs,
  space,
}: {
  player: VideoPlayer;
  videoAsset: Pick<ImageListItem, 'id' | 'ipId' | 'groupId' | 'originalFilename' | 'width' | 'height'>;
  timestampMs: number;
  space: PixorySpace;
}): Promise<CaptureVideoStillResult> {
  const safeTimestampMs = Math.max(0, Math.round(timestampMs));
  const timeSec = safeTimestampMs / 1000;

  let thumb: VideoThumbnail | null = null;
  let renderedTempUri: string | null = null;
  let copiedOriginalUri: string | null = null;
  let generatedThumbUri: string | null = null;
  let ctx: ReturnType<typeof ImageManipulator.manipulate> | null = null;
  let rendered: Awaited<ReturnType<ReturnType<typeof ImageManipulator.manipulate>['renderAsync']>> | null = null;

  try {
    const thumbs = await player.generateThumbnailsAsync([timeSec]);
    thumb = thumbs[0] ?? null;
    if (!thumb) {
      throw new Error('未能读取当前视频帧，请稍后重试。');
    }

    ctx = ImageManipulator.manipulate(thumb);
    rendered = await ctx.renderAsync();
    const saved = await rendered.saveAsync({
      format: SaveFormat.PNG,
      compress: 1,
    });
    renderedTempUri = saved.uri;

    const width = saved.width || thumb.width || videoAsset.width || 1080;
    const height = saved.height || thumb.height || videoAsset.height || 1920;

    const displayName = buildStillDisplayName(videoAsset.originalFilename, safeTimestampMs);
    const internalFilename = generateInternalFilename(displayName);
    const copiedUri = await copyOriginalToAppStorage(saved.uri, videoAsset.ipId, internalFilename, space);
    copiedOriginalUri = copiedUri;

    const info = await getFileInfo(copiedUri);
    const contentHash = await computeFileSha256(copiedUri).catch(() => null);
    const thumbnailUri = await generateThumbnail(copiedUri, videoAsset.ipId, internalFilename, space).catch(
      () => null,
    );
    generatedThumbUri = thumbnailUri;

    const record = await runWithDatabaseSpace(space, (db) =>
      imageRepository.create(db, {
        ipId: videoAsset.ipId,
        groupId: videoAsset.groupId ?? undefined,
        mediaType: 'image',
        originalFileUri: copiedUri,
        thumbnailFileUri: thumbnailUri ?? copiedUri,
        originalFilename: displayName,
        internalFilename,
        width,
        height,
        mimeType: 'image/png',
        fileSize: info.size || 0,
        previewStatus: thumbnailUri ? 'ready' : 'failed',
        contentHash,
        sourceVideoAssetId: videoAsset.id,
        sourceVideoTimestampMs: safeTimestampMs,
      }),
    );

    resetColorBackfillExhausted(space);
    emitAssetRestored(space, record.id);
    return { asset: record, timestampMs: safeTimestampMs };
  } catch (error) {
    if (generatedThumbUri) {
      await deleteLocalFile(generatedThumbUri).catch(() => undefined);
    }
    if (copiedOriginalUri) {
      await deleteLocalFile(copiedOriginalUri).catch(() => undefined);
    }
    throw error;
  } finally {
    if (rendered && typeof rendered.release === 'function') {
      try {
        rendered.release();
      } catch {
        // Ignore release races
      }
    }
    if (ctx && typeof ctx.release === 'function') {
      try {
        ctx.release();
      } catch {
        // Ignore release races
      }
    }
    if (renderedTempUri) {
      await FileSystem.deleteAsync(renderedTempUri, { idempotent: true }).catch(() => undefined);
    }
    if (thumb && typeof thumb.release === 'function') {
      try {
        thumb.release();
      } catch {
        // Safe cleanup
      }
    }
  }
}

/**
 * Extracts 9 or 12 uniform `640px` storyboard frames to managed temporary files for rendering
 * a Movie Storyboard Contact Sheet. Caller MUST invoke `cleanupStoryboardSamples()` in `finally`.
 */
export async function extractStoryboardFrames({
  player,
  durationSec,
  count = 9,
}: {
  player: VideoPlayer;
  durationSec: number;
  count?: 9 | 12;
}): Promise<StoryboardFrameSample[]> {
  const timestamps = computeStoryboardSampleTimestamps(durationSec, count);
  if (timestamps.length === 0) {
    return [];
  }

  const thumbs = await player.generateThumbnailsAsync(timestamps, {
    maxWidth: 640,
    maxHeight: 640,
  });

  const samples: StoryboardFrameSample[] = [];
  for (let i = 0; i < thumbs.length; i += 1) {
    const thumb = thumbs[i];
    const ts = timestamps[i] ?? 0;
    let ctx: ReturnType<typeof ImageManipulator.manipulate> | null = null;
    let rendered: Awaited<ReturnType<ReturnType<typeof ImageManipulator.manipulate>['renderAsync']>> | null = null;
    try {
      ctx = ImageManipulator.manipulate(thumb);
      rendered = await ctx.renderAsync();
      const saved = await rendered.saveAsync({
        format: SaveFormat.JPEG,
        compress: 0.9,
      });
      samples.push({
        timestampSec: ts,
        timecodeLabel: formatFrameTimecode(ts * 1000),
        uri: saved.uri,
        width: saved.width || thumb.width || 640,
        height: saved.height || thumb.height || 360,
      });
    } catch {
      // Skip unreadable frame cleanly
    } finally {
      if (rendered && typeof rendered.release === 'function') {
        try {
          rendered.release();
        } catch {
          // Ignore release races
        }
      }
      if (ctx && typeof ctx.release === 'function') {
        try {
          ctx.release();
        } catch {
          // Ignore release races
        }
      }
      if (thumb && typeof thumb.release === 'function') {
        try {
          thumb.release();
        } catch {
          // Ignore release races
        }
      }
    }
  }

  return samples;
}

export async function cleanupStoryboardSamples(samples: readonly StoryboardFrameSample[]): Promise<void> {
  await Promise.all(
    samples.map((s) => FileSystem.deleteAsync(s.uri, { idempotent: true }).catch(() => undefined)),
  );
}

/**
 * Persists a rendered storyboard contact sheet PNG into the video's owning IP.
 */
export async function saveRenderedStoryboardToIp({
  sourceUri,
  videoAsset,
  space,
  count,
  width,
  height,
}: {
  sourceUri: string;
  videoAsset: Pick<ImageListItem, 'id' | 'ipId' | 'groupId' | 'originalFilename'>;
  space: PixorySpace;
  count: 9 | 12;
  width: number;
  height: number;
}): Promise<ImageAssetRecord> {
  const displayName = buildStillDisplayName(videoAsset.originalFilename, 0, `storyboard${count}`);
  const internalFilename = generateInternalFilename(displayName);
  let copiedUri: string | null = null;
  let thumbnailUri: string | null = null;
  try {
    copiedUri = await copyOriginalToAppStorage(sourceUri, videoAsset.ipId, internalFilename, space);
    const info = await getFileInfo(copiedUri);
    const contentHash = await computeFileSha256(copiedUri).catch(() => null);
    thumbnailUri = await generateThumbnail(copiedUri, videoAsset.ipId, internalFilename, space).catch(
      () => null,
    );
    const finalOriginalUri = copiedUri;
    const finalThumbUri = thumbnailUri ?? copiedUri;
    const record = await runWithDatabaseSpace(space, (db) =>
      imageRepository.create(db, {
        ipId: videoAsset.ipId,
        groupId: videoAsset.groupId ?? undefined,
        mediaType: 'image',
        originalFileUri: finalOriginalUri,
        thumbnailFileUri: finalThumbUri,
        originalFilename: displayName,
        internalFilename,
        width,
        height,
        mimeType: 'image/png',
        fileSize: info.size || 0,
        previewStatus: thumbnailUri ? 'ready' : 'failed',
        contentHash,
        sourceVideoAssetId: videoAsset.id,
        sourceVideoTimestampMs: 0,
      }),
    );
    resetColorBackfillExhausted(space);
    emitAssetRestored(space, record.id);
    return record;
  } catch (error) {
    if (thumbnailUri && thumbnailUri !== copiedUri) {
      await deleteLocalFile(thumbnailUri).catch(() => undefined);
    }
    if (copiedUri) {
      await deleteLocalFile(copiedUri).catch(() => undefined);
    }
    throw error;
  }
}
