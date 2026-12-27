import * as FileSystem from 'expo-file-system/legacy';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { createVideoPlayer, type VideoPlayer } from 'expo-video';

import { imageRepository, runWithDatabaseSpace, type PixorySpace } from '../database';
import {
  computeStoryboardSampleTimestamps,
  parseVideoBarcodeJson,
  serializeVideoBarcodeHexes,
  VIDEO_BARCODE_SLICE_COUNT,
} from '../utils/videoJogWheelMath';
import { extractDominantColorFromPngBytes } from './jsDominantColorFallback';
import { registerPersonalSessionCleanup } from './personalSessionCleanup';

const MAX_MEMORY_ENTRIES = 80;
const FALLBACK_BARCODE_HEX = '#1E2024';

const normalMemoryCache = new Map<number, string[]>();
const personalMemoryCache = new Map<number, string[]>();
const inflightRequests = new Map<string, Promise<string[] | null>>();
let activeExtractionQueue: Promise<void> = Promise.resolve();
let personalCacheEpoch = 0;

function getSpaceCache(space: PixorySpace): Map<number, string[]> {
  return space === 'personal' ? personalMemoryCache : normalMemoryCache;
}

function setSpaceCacheEntry(space: PixorySpace, assetId: number, hexes: string[]): void {
  const cache = getSpaceCache(space);
  if (cache.has(assetId)) {
    cache.delete(assetId);
  }
  cache.set(assetId, hexes);
  while (cache.size > MAX_MEMORY_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
}

export function clearPersonalVideoBarcodeCache(): void {
  personalCacheEpoch += 1;
  personalMemoryCache.clear();
  for (const key of inflightRequests.keys()) {
    if (key.startsWith('personal:')) {
      inflightRequests.delete(key);
    }
  }
}

registerPersonalSessionCleanup('videoColorBarcodeCache', clearPersonalVideoBarcodeCache);

function decodeBase64ToUint8Array(base64: string): Uint8Array {
  const cleaned = base64.replace(/\s+/g, '');
  const binary =
    typeof globalThis.atob === 'function'
      ? globalThis.atob(cleaned)
      : Buffer.from(cleaned, 'base64').toString('binary');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function enqueueSingleConcurrency<T>(task: () => Promise<T>): Promise<T> {
  const next = activeExtractionQueue.catch(() => undefined).then(task);
  activeExtractionQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

export interface LoadVideoColorBarcodeOptions {
  assetId: number;
  videoUri: string;
  durationMs: number | null;
  persistedBarcodeJson?: string | null;
  space: PixorySpace;
  sliceCount?: number;
}

/**
 * Loads or lazily computes a 48-slice movie color barcode in a single background queue.
 * - Normal space persists to `image_assets.videoBarcodeJson` (SQLite V86).
 * - Personal space keeps barcodes strictly in RAM and clears them on lock/switch.
 */
export async function loadOrExtractVideoColorBarcode({
  assetId,
  videoUri,
  durationMs,
  persistedBarcodeJson,
  space,
  sliceCount = VIDEO_BARCODE_SLICE_COUNT,
}: LoadVideoColorBarcodeOptions): Promise<string[] | null> {
  if (!videoUri || !Number.isFinite(assetId) || assetId <= 0) {
    return null;
  }

  const cached = getSpaceCache(space).get(assetId);
  if (cached && cached.length >= 4) {
    return cached;
  }

  const parsedPersisted = parseVideoBarcodeJson(persistedBarcodeJson);
  if (parsedPersisted) {
    setSpaceCacheEntry(space, assetId, parsedPersisted);
    return parsedPersisted;
  }

  const durationSec = durationMs && durationMs > 0 ? durationMs / 1000 : 0;
  if (durationSec < 0.8) {
    return null;
  }

  const key = `${space}:${assetId}`;
  const existingPromise = inflightRequests.get(key);
  if (existingPromise) {
    return existingPromise;
  }

  const capturedPersonalEpoch = space === 'personal' ? personalCacheEpoch : -1;
  const promise = enqueueSingleConcurrency(async () => {
    let player: VideoPlayer | null = null;
    try {
      if (space === 'personal' && capturedPersonalEpoch !== personalCacheEpoch) {
        return null;
      }
      player = createVideoPlayer({ uri: videoUri });
      player.muted = true;
      const timestamps = computeStoryboardSampleTimestamps(durationSec, sliceCount);
      if (timestamps.length < 4) {
        return null;
      }

      // Extract in small sequential batches to avoid saturating a single Android
      // MediaMetadataRetriever with 48 concurrent JNI calls or losing the entire
      // barcode if one EOF frame fails.
      const BATCH_SIZE = 4;
      const hexes: string[] = [];
      let successfulSamples = 0;

      for (let start = 0; start < timestamps.length; start += BATCH_SIZE) {
        if (space === 'personal' && capturedPersonalEpoch !== personalCacheEpoch) {
          return null;
        }
        const batchTimestamps = timestamps.slice(start, start + BATCH_SIZE);
        let thumbs: Awaited<ReturnType<VideoPlayer['generateThumbnailsAsync']>> = [];
        try {
          thumbs = await player.generateThumbnailsAsync(batchTimestamps, {
            maxWidth: 32,
            maxHeight: 32,
          });
        } catch {
          for (let k = 0; k < batchTimestamps.length; k += 1) {
            hexes.push(FALLBACK_BARCODE_HEX);
          }
          continue;
        }

        for (const thumb of thumbs) {
          if (space === 'personal' && capturedPersonalEpoch !== personalCacheEpoch) {
            if (thumb && typeof thumb.release === 'function') {
              try {
                thumb.release();
              } catch {
                // Safe release
              }
            }
            continue;
          }
          let tempUri: string | null = null;
          let ctx: ReturnType<typeof ImageManipulator.manipulate> | null = null;
          let rendered: Awaited<ReturnType<ReturnType<typeof ImageManipulator.manipulate>['renderAsync']>> | null = null;
          try {
            ctx = ImageManipulator.manipulate(thumb);
            rendered = await ctx.renderAsync();
            const saved = await rendered.saveAsync({
              format: SaveFormat.PNG,
              base64: true,
              compress: 1,
            });
            tempUri = saved.uri;
            if (saved.base64) {
              const bytes = decodeBase64ToUint8Array(saved.base64);
              const dominant = extractDominantColorFromPngBytes(bytes);
              if (dominant?.hex) {
                hexes.push(dominant.hex.toUpperCase());
                successfulSamples += 1;
              } else {
                hexes.push(FALLBACK_BARCODE_HEX);
              }
            } else {
              hexes.push(FALLBACK_BARCODE_HEX);
            }
          } catch {
            hexes.push(FALLBACK_BARCODE_HEX);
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
            if (tempUri) {
              await FileSystem.deleteAsync(tempUri, { idempotent: true }).catch(() => undefined);
            }
            if (thumb && typeof thumb.release === 'function') {
              try {
                thumb.release();
              } catch {
                // Ignore release races on native SharedRef
              }
            }
          }
        }
      }

      if (space === 'personal' && capturedPersonalEpoch !== personalCacheEpoch) {
        return null;
      }
      if (hexes.length < 4 || successfulSamples < 4) {
        return null;
      }

      setSpaceCacheEntry(space, assetId, hexes);

      // Personal space never writes extracted visual metadata unless explicitly desired,
      // keeping transient temp artifacts strictly zero-residue.
      if (space === 'normal') {
        const serialized = serializeVideoBarcodeHexes(hexes);
        await runWithDatabaseSpace('normal', (db) =>
          imageRepository.updateVideoBarcodeJson(db, assetId, serialized),
        ).catch(() => undefined);
      }

      return hexes;
    } catch {
      return null;
    } finally {
      if (player) {
        try {
          player.release();
        } catch {
          // Safe cleanup
        }
      }
      if (inflightRequests.get(key) === promise) {
        inflightRequests.delete(key);
      }
    }
  });

  inflightRequests.set(key, promise);
  return promise;
}
