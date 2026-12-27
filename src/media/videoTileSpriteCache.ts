import { createVideoPlayer, type VideoPlayer, type VideoThumbnail } from 'expo-video';

import type { PixorySpace } from '../database';
import { computeStoryboardSampleTimestamps } from '../utils/videoJogWheelMath';
import { registerPersonalSessionCleanup } from '../services/personalSessionCleanup';

const MAX_SPRITE_CACHE_ENTRIES = 16;
export const TILE_SCRUB_FRAME_COUNT = 12;

interface SpriteCacheEntry {
  space: PixorySpace;
  frames: VideoThumbnail[];
  pinCount: number;
  evicted: boolean;
  released: boolean;
}

export interface VideoTileSpriteLease {
  frames: VideoThumbnail[];
  release: () => void;
}

const spriteCache = new Map<string, SpriteCacheEntry>();
const inflightMap = new Map<string, Promise<SpriteCacheEntry | null>>();
const spriteEpochs: Record<PixorySpace, number> = {
  normal: 0,
  personal: 0,
};

function makeCacheKey(space: PixorySpace, assetId: number): string {
  return `${space}:${assetId}`;
}

function releaseEntryFrames(entry: SpriteCacheEntry): void {
  if (entry.released) return;
  entry.released = true;
  for (const frame of entry.frames) {
    if (frame && typeof frame.release === 'function') {
      try {
        frame.release();
      } catch {
        // Ignore native SharedRef double-release races
      }
    }
  }
}

function createLease(entry: SpriteCacheEntry): VideoTileSpriteLease {
  entry.pinCount += 1;
  let released = false;
  return {
    frames: entry.frames,
    release: () => {
      if (released) return;
      released = true;
      entry.pinCount = Math.max(0, entry.pinCount - 1);
      if (entry.evicted && entry.pinCount <= 0) {
        releaseEntryFrames(entry);
      }
    },
  };
}

export function clearVideoTileSpriteCache(targetSpace?: PixorySpace): void {
  if (!targetSpace || targetSpace === 'normal') {
    spriteEpochs.normal += 1;
  }
  if (!targetSpace || targetSpace === 'personal') {
    spriteEpochs.personal += 1;
  }
  for (const [key, entry] of spriteCache.entries()) {
    if (!targetSpace || entry.space === targetSpace) {
      entry.evicted = true;
      if (entry.pinCount <= 0) {
        releaseEntryFrames(entry);
      }
      spriteCache.delete(key);
    }
  }
  for (const key of inflightMap.keys()) {
    if (!targetSpace || key.startsWith(`${targetSpace}:`)) {
      inflightMap.delete(key);
    }
  }
}

registerPersonalSessionCleanup('videoTileSpriteCache', () => {
  clearVideoTileSpriteCache('personal');
});

/**
 * Synchronously acquires a pinned lease to cached 12-frame `320px` sprites if warm.
 * The caller MUST invoke `lease.release()` when scrubbing finishes or unmounts.
 */
export function acquireCachedVideoTileSprites(
  space: PixorySpace,
  assetId: number,
): VideoTileSpriteLease | null {
  const key = makeCacheKey(space, assetId);
  const entry = spriteCache.get(key);
  if (!entry || entry.evicted || entry.released || entry.frames.length === 0) {
    return null;
  }
  // Refresh LRU recency
  spriteCache.delete(key);
  spriteCache.set(key, entry);
  return createLease(entry);
}

/**
 * Lazily extracts 12 uniform `320px` native VideoThumbnail sprites via a single short-lived
 * VideoPlayer that releases immediately after decoding, returning an atomically pinned lease.
 */
export async function acquireVideoTileSprites(
  space: PixorySpace,
  assetId: number,
  videoUri: string,
  durationMs: number | null | undefined,
): Promise<VideoTileSpriteLease | null> {
  const cachedLease = acquireCachedVideoTileSprites(space, assetId);
  if (cachedLease) {
    return cachedLease;
  }

  const durationSec = durationMs && durationMs > 0 ? durationMs / 1000 : 0;
  if (!videoUri || durationSec < 0.6) {
    return null;
  }

  const key = makeCacheKey(space, assetId);
  let entryPromise = inflightMap.get(key);
  if (!entryPromise) {
    const capturedEpoch = spriteEpochs[space];
    let nextPromise: Promise<SpriteCacheEntry | null> | null = null;
    nextPromise = (async (): Promise<SpriteCacheEntry | null> => {
      let player: VideoPlayer | null = null;
      try {
        player = createVideoPlayer({ uri: videoUri });
        player.muted = true;
        const timestamps = computeStoryboardSampleTimestamps(durationSec, TILE_SCRUB_FRAME_COUNT);
        const thumbs = await player.generateThumbnailsAsync(timestamps, {
          maxWidth: 320,
          maxHeight: 320,
        });
        if (!thumbs || thumbs.length === 0) {
          return null;
        }

        const entry: SpriteCacheEntry = {
          space,
          frames: thumbs,
          pinCount: 0,
          evicted: false,
          released: false,
        };

        // Abort cache insertion if space cache was wiped/backgrounded while decoding.
        if (capturedEpoch !== spriteEpochs[space]) {
          entry.evicted = true;
          releaseEntryFrames(entry);
          return null;
        }

        // Release any pre-existing entry under the same key before replacing.
        const existing = spriteCache.get(key);
        if (existing) {
          existing.evicted = true;
          if (existing.pinCount <= 0) {
            releaseEntryFrames(existing);
          }
          spriteCache.delete(key);
        }

        // Evict oldest unpinned LRU entries when cache exceeds cap.
        while (spriteCache.size >= MAX_SPRITE_CACHE_ENTRIES) {
          let evictedKey: string | null = null;
          for (const [candidateKey, candidateEntry] of spriteCache.entries()) {
            if (candidateEntry.pinCount <= 0) {
              evictedKey = candidateKey;
              break;
            }
          }
          if (!evictedKey) break;
          const oldest = spriteCache.get(evictedKey);
          if (oldest) {
            oldest.evicted = true;
            releaseEntryFrames(oldest);
          }
          spriteCache.delete(evictedKey);
        }

        spriteCache.set(key, entry);
        return entry;
      } catch {
        return null;
      } finally {
        if (player) {
          try {
            player.release();
          } catch {
            // Ignore safe cleanup
          }
        }
        if (inflightMap.get(key) === nextPromise) {
          inflightMap.delete(key);
        }
      }
    })();

    inflightMap.set(key, nextPromise);
    entryPromise = nextPromise;
  }

  const entry = await entryPromise;
  if (!entry || entry.evicted || entry.released || entry.frames.length === 0) {
    return null;
  }
  return createLease(entry);
}
