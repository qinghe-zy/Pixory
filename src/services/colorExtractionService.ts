import { imageRepository, isDatabaseSpaceActive, runWithDatabaseSpace, runWithLowPriorityDatabaseSpace, type ImageListItem, type PaletteSlotInput, type PixorySpace } from '../database';
import {
  computeImageDominantColor,
  computeImageVisualFeatures,
  hasDominantColorSupport,
  hasNativeDominantColorSupport,
  hasNativeVisualFeaturesSupport,
  type VisualFeaturesExtractionResult,
} from '../native/pixoryMediaModule';
import { buildPaletteSlots } from '../utils/oklabColor';
import { invalidateVisualFeatureIndex } from './visualFeatureIndexService';
import { globalScrollState } from '../utils/scrollState';
import { getDataEpoch } from './dataEpochService';

interface BackfillSubscriber {
  priority: boolean;
  delayMs: number;
  batchSize: number;
  maxBatches: number;
}

const activeBackfillSpaces = new Set<PixorySpace>();
const suspendedSpaces = new Set<PixorySpace>();
const exhaustedAtEpoch = new Map<PixorySpace, number>();
const spaceResetEpochs = new Map<PixorySpace, number>();
const spaceGenerations = new Map<PixorySpace, number>();
const subscribersBySpace = new Map<PixorySpace, Map<symbol, BackfillSubscriber>>();
const reconciledTimers = new Map<PixorySpace, { timer: ReturnType<typeof setTimeout>; priority: boolean }>();
const priorityReleaseTimers = new Map<
  PixorySpace,
  { timer: ReturnType<typeof setTimeout>; release: () => void }
>();
const pausedSpaces = new Set<PixorySpace>();
const pendingPriorityRerun = new Set<PixorySpace>();
const transientRetryBySpace = new Map<PixorySpace, Map<number, { failures: number; retryAfter: number }>>();
const coverageSubscribersBySpace = new Map<PixorySpace, Set<() => void>>();

const SCROLL_IDLE_COOLDOWN_MS = 280;
const SCROLL_POLL_INTERVAL_MS = 160;
const MAX_SCROLL_WAIT_ITERATIONS = 40;
const COMMIT_BATCH_TARGET = 18;
const TRANSIENT_BASE_BACKOFF_MS = 15_000;
const CONTINUATION_COOLDOWN_NATIVE_NORMAL_MS = 1500;
const CONTINUATION_COOLDOWN_NATIVE_PRIORITY_MS = 400;
const CONTINUATION_COOLDOWN_JS_NORMAL_MS = 3500;
const CONTINUATION_COOLDOWN_JS_PRIORITY_MS = 1200;
const SCROLL_RESUME_COOLDOWN_MS = 1500;
const MAX_TRANSIENT_CONTINUATION_MS = 60_000;

export interface VisualFeatureDbPayload {
  dominantHex: string;
  dominantHue: number;
  dominantL: number;
  dominantS: number;
  dominantOkHue: number;
  paletteVec: string;
  paletteJson: string;
  visualPHash: string | null;
  visualPHashFlip: string | null;
  visualCldL: string | null;
  visualCldAb: string | null;
  visualMiniEhd: string | null;
  visualFeaturesVersion: number;
  paletteSlots: PaletteSlotInput[];
}

export function toVisualFeatureDbFields(features: VisualFeaturesExtractionResult): VisualFeatureDbPayload {
  return {
    dominantHex: features.dominantHex,
    dominantHue: features.dominantHue,
    dominantL: features.dominantL,
    dominantS: features.dominantS,
    dominantOkHue: features.dominantOkHue,
    paletteVec: features.paletteVec,
    paletteJson: features.paletteJson,
    visualPHash: features.pHash ?? null,
    visualPHashFlip: features.pHashFlip ?? null,
    visualCldL: features.cldL ?? null,
    visualCldAb: features.cldAb ?? null,
    visualMiniEhd: features.miniEhd ?? null,
    visualFeaturesVersion: 2,
    paletteSlots: buildPaletteSlots(features.palette),
  };
}

function notifyCoverageSubscribers(space: PixorySpace): void {
  const subs = coverageSubscribersBySpace.get(space);
  if (!subs || subs.size === 0) {
    return;
  }
  for (const listener of [...subs]) {
    try {
      listener();
    } catch {
      // Ignore subscriber failures cleanly.
    }
  }
}

export function subscribeVisualFeatureCoverage(space: PixorySpace, listener: () => void): () => void {
  let subs = coverageSubscribersBySpace.get(space);
  if (!subs) {
    subs = new Set();
    coverageSubscribersBySpace.set(space, subs);
  }
  subs.add(listener);
  return () => {
    const current = coverageSubscribersBySpace.get(space);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) {
      coverageSubscribersBySpace.delete(space);
    }
  };
}

export async function getVisualFeatureCoverage(
  space: PixorySpace = 'normal',
): Promise<{ totalCount: number; readyCount: number }> {
  if (space === 'personal' && typeof isDatabaseSpaceActive === 'function' && !isDatabaseSpaceActive('personal')) {
    return { totalCount: 0, readyCount: 0 };
  }
  if (typeof imageRepository.getVisualFeatureCoverage !== 'function') {
    return { totalCount: 0, readyCount: 0 };
  }
  return runWithDatabaseSpace(space, (db) => imageRepository.getVisualFeatureCoverage(db));
}

export interface IdleColorBackfillOptions {
  /** Use when the user actively opens the color spectrum filter drawer or triggers "找同频". */
  priority?: boolean;
  delayMs?: number;
  batchSize?: number;
  maxBatches?: number;
}

function getCombinedColorInputEpoch(space: PixorySpace): number {
  return (spaceResetEpochs.get(space) ?? 0) + getDataEpoch('mediaColorInput', space);
}

function clearReconciledTimer(space: PixorySpace): void {
  const existing = reconciledTimers.get(space);
  if (existing) {
    clearTimeout(existing.timer);
    reconciledTimers.delete(space);
  }
}

function clearPriorityReleaseTimer(space: PixorySpace): void {
  const existing = priorityReleaseTimers.get(space);
  if (existing) {
    clearTimeout(existing.timer);
    priorityReleaseTimers.delete(space);
    existing.release();
  }
}

export function suspendColorExtraction(space: PixorySpace): void {
  suspendedSpaces.add(space);
  pendingPriorityRerun.delete(space);
  transientRetryBySpace.delete(space);
  clearReconciledTimer(space);
  clearPriorityReleaseTimer(space);
  spaceGenerations.set(space, (spaceGenerations.get(space) ?? 0) + 1);
  invalidateVisualFeatureIndex(space);
}

export function resumeColorExtraction(space: PixorySpace): void {
  suspendedSpaces.delete(space);
  pausedSpaces.delete(space);
  spaceGenerations.set(space, (spaceGenerations.get(space) ?? 0) + 1);
  reconcileSpaceSchedule(space);
}

/**
 * Pauses idle extraction loops when app moves to background without clearing normal-space RAM index.
 */
export function pauseColorExtractionForBackground(space?: PixorySpace): void {
  const targets = space ? [space] : (['normal', 'personal'] as const);
  for (const target of targets) {
    pausedSpaces.add(target);
    clearReconciledTimer(target);
    clearPriorityReleaseTimer(target);
    spaceGenerations.set(target, (spaceGenerations.get(target) ?? 0) + 1);
  }
}

export function resumeColorExtractionFromBackground(space?: PixorySpace): void {
  const targets = space ? [space] : (['normal', 'personal'] as const);
  for (const target of targets) {
    if (!pausedSpaces.has(target)) continue;
    pausedSpaces.delete(target);
    if (!suspendedSpaces.has(target)) {
      reconcileSpaceSchedule(target);
    }
  }
}

/**
 * Call whenever new images/videos are imported, restored, migrated, or previews are rebuilt
 * so idle backfill will pick them up.
 */
export function resetColorBackfillExhausted(space?: PixorySpace): void {
  if (space) {
    spaceResetEpochs.set(space, (spaceResetEpochs.get(space) ?? 0) + 1);
    exhaustedAtEpoch.delete(space);
    transientRetryBySpace.delete(space);
    notifyCoverageSubscribers(space);
    return;
  }
  for (const target of ['normal', 'personal'] as const) {
    spaceResetEpochs.set(target, (spaceResetEpochs.get(target) ?? 0) + 1);
    exhaustedAtEpoch.delete(target);
    transientRetryBySpace.delete(target);
    notifyCoverageSubscribers(target);
  }
}

/** @internal Exposed for unit tests & diagnostics. */
export function isColorBackfillExhausted(space: PixorySpace): boolean {
  const recorded = exhaustedAtEpoch.get(space);
  if (recorded === undefined) {
    return false;
  }
  return recorded === getCombinedColorInputEpoch(space);
}

function isSpaceExtractionAllowed(space: PixorySpace, expectedGeneration: number): boolean {
  if (suspendedSpaces.has(space) || pausedSpaces.has(space)) {
    return false;
  }
  if ((spaceGenerations.get(space) ?? 0) !== expectedGeneration) {
    return false;
  }
  if (space === 'personal' && typeof isDatabaseSpaceActive === 'function' && !isDatabaseSpaceActive('personal')) {
    return false;
  }
  return true;
}

function yieldIdleSlice(delayMs = 16): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, delayMs);
  });
}

function isActivelyScrollingNow(): boolean {
  return (
    globalScrollState.isScrolling ||
    (globalScrollState.lastScrollEndedAt > 0 &&
      Date.now() - globalScrollState.lastScrollEndedAt < SCROLL_IDLE_COOLDOWN_MS)
  );
}

async function waitForScrollIdle(space: PixorySpace, expectedGeneration: number): Promise<boolean> {
  for (let i = 0; i < MAX_SCROLL_WAIT_ITERATIONS; i += 1) {
    if (!isSpaceExtractionAllowed(space, expectedGeneration)) {
      return false;
    }
    if (!isActivelyScrollingNow()) {
      return true;
    }
    await yieldIdleSlice(SCROLL_POLL_INTERVAL_MS);
  }
  // If the user is still scrolling after waiting, exit cleanly rather than decoding mid-scroll.
  return !isActivelyScrollingNow() && isSpaceExtractionAllowed(space, expectedGeneration);
}

function pickBestSubscriber(space: PixorySpace): BackfillSubscriber | null {
  const map = subscribersBySpace.get(space);
  if (!map || map.size === 0) {
    return null;
  }
  let best: BackfillSubscriber | null = null;
  for (const sub of map.values()) {
    if (
      !best ||
      (sub.priority && !best.priority) ||
      (sub.priority === best.priority && sub.delayMs < best.delayMs)
    ) {
      best = sub;
    }
  }
  return best;
}

function reconcileSpaceSchedule(space: PixorySpace, overrideDelayMs?: number): void {
  if (
    !hasDominantColorSupport() ||
    suspendedSpaces.has(space) ||
    pausedSpaces.has(space) ||
    isColorBackfillExhausted(space)
  ) {
    clearReconciledTimer(space);
    return;
  }

  const best = pickBestSubscriber(space);
  if (!best) {
    clearReconciledTimer(space);
    return;
  }

  const existing = reconciledTimers.get(space);
  if (existing) {
    if (overrideDelayMs === undefined && (!best.priority || existing.priority)) {
      return;
    }
    clearTimeout(existing.timer);
    reconciledTimers.delete(space);
  }

  const effectiveDelayMs = Math.max(0, overrideDelayMs ?? best.delayMs);
  const timer = setTimeout(() => {
    const current = reconciledTimers.get(space);
    if (current?.timer === timer) {
      reconciledTimers.delete(space);
    }
    const latestBest = pickBestSubscriber(space);
    if (
      !latestBest ||
      suspendedSpaces.has(space) ||
      pausedSpaces.has(space) ||
      isColorBackfillExhausted(space)
    ) {
      return;
    }
    if (activeBackfillSpaces.has(space)) {
      if (latestBest.priority) {
        pendingPriorityRerun.add(space);
      }
      return;
    }
    void backfillMissingImageColors(space, latestBest.batchSize, latestBest.maxBatches);
  }, effectiveDelayMs);

  reconciledTimers.set(space, { timer, priority: best.priority });
}

/**
 * Lazily backfills missing dominant color metadata (`dominantHex`, `dominantHue`) from
 * lightweight thumbnail previews in small background batches without starving foreground UI.
 * Uses native Kotlin when available and falls back seamlessly to pure-JS extraction on OTA builds
 * with scroll-aware yielding and single-transaction batch SQLite writes.
 */
export async function backfillMissingImageColors(
  space: PixorySpace = 'normal',
  batchSize?: number,
  maxBatches?: number,
  pacing?: { itemYieldMs?: number; batchYieldMs?: number },
): Promise<number> {
  const generation = spaceGenerations.get(space) ?? 0;
  if (
    !hasDominantColorSupport() ||
    isColorBackfillExhausted(space) ||
    activeBackfillSpaces.has(space) ||
    !isSpaceExtractionAllowed(space, generation)
  ) {
    return 0;
  }

  const supportsV82 =
    typeof computeImageVisualFeatures === 'function' &&
    typeof imageRepository.updateVisualFeaturesBatch === 'function';
  const nativeFastPath = supportsV82
    ? typeof hasNativeVisualFeaturesSupport === 'function'
      ? hasNativeVisualFeaturesSupport()
      : hasNativeDominantColorSupport()
    : hasNativeDominantColorSupport();
  const resolvedBatchSize = batchSize ?? (nativeFastPath ? COMMIT_BATCH_TARGET : 15);
  const resolvedMaxBatches = maxBatches ?? (nativeFastPath ? 8 : 3);
  const itemYieldMs = pacing?.itemYieldMs ?? (nativeFastPath ? 18 : 110);
  const batchYieldMs = pacing?.batchYieldMs ?? (nativeFastPath ? 80 : 250);

  activeBackfillSpaces.add(space);

  let updatedCount = 0;
  let wroteAnyBatch = false;
  let abortedByScroll = false;
  try {
    let transientSkippedTotal = 0;
    let deferredMap = transientRetryBySpace.get(space);

    for (let batchIdx = 0; batchIdx < resolvedMaxBatches; batchIdx += 1) {
      if (!(await waitForScrollIdle(space, generation))) {
        abortedByScroll = isSpaceExtractionAllowed(space, generation);
        break;
      }
      const batchInputEpoch = getCombinedColorInputEpoch(space);
      const now = Date.now();
      let activeDeferredCount = 0;
      if (deferredMap) {
        for (const [assetId, entry] of deferredMap.entries()) {
          if (entry.retryAfter > now) {
            activeDeferredCount += 1;
          } else {
            deferredMap.delete(assetId);
          }
        }
      }
      const fetchLimit = resolvedBatchSize + Math.min(40, activeDeferredCount);
      const runBgDb = typeof runWithLowPriorityDatabaseSpace === 'function' ? runWithLowPriorityDatabaseSpace : runWithDatabaseSpace;
      const candidates = await runBgDb(space, (db) =>
        imageRepository.findAssetsMissingDominantColor(db, fetchLimit),
      );
      if (!isSpaceExtractionAllowed(space, generation)) {
        break;
      }
      if (candidates.length === 0) {
        if (getCombinedColorInputEpoch(space) === batchInputEpoch && activeDeferredCount === 0) {
          exhaustedAtEpoch.set(space, batchInputEpoch);
        }
        break;
      }

      if (!supportsV82) {
        const pendingLegacyUpdates: Array<{ id: number; dominantHex: string | null; dominantHue: number | null }> = [];
        let batchSuccessCount = 0;

        for (let idx = 0; idx < candidates.length; idx += 1) {
          const asset = candidates[idx];
          if (!(await waitForScrollIdle(space, generation))) {
            abortedByScroll = isSpaceExtractionAllowed(space, generation);
            break;
          }
          const targetUri = asset.coverThumbnailFileUri || asset.thumbnailFileUri || asset.originalFileUri;
          const extracted = targetUri ? await computeImageDominantColor(targetUri) : null;
          if (!isSpaceExtractionAllowed(space, generation)) {
            break;
          }
          if (!extracted) {
            pendingLegacyUpdates.push({
              id: asset.id,
              dominantHex: null,
              dominantHue: -2,
            });
          } else {
            pendingLegacyUpdates.push({
              id: asset.id,
              dominantHex: extracted.hex,
              dominantHue: extracted.hue,
            });
            batchSuccessCount += 1;
          }
          if (idx < candidates.length - 1) {
            await yieldIdleSlice(itemYieldMs);
          }
        }

        let wroteBatch = false;
        if (pendingLegacyUpdates.length > 0 && isSpaceExtractionAllowed(space, generation)) {
          await runBgDb(space, (db) =>
            imageRepository.updateDominantColorsBatch(db, pendingLegacyUpdates),
          );
          updatedCount += batchSuccessCount;
          wroteBatch = true;
          wroteAnyBatch = true;
        }

        if (
          wroteBatch &&
          candidates.length < fetchLimit &&
          pendingLegacyUpdates.length === candidates.length &&
          isSpaceExtractionAllowed(space, generation) &&
          getCombinedColorInputEpoch(space) === batchInputEpoch
        ) {
          exhaustedAtEpoch.set(space, batchInputEpoch);
          break;
        }
        if (batchIdx < resolvedMaxBatches - 1) {
          await yieldIdleSlice(batchYieldMs);
        }
        continue;
      }

      const pendingV82Updates: Array<{ id: number } & (VisualFeatureDbPayload | {
        dominantHex: null;
        dominantHue: -2;
        visualFeaturesVersion: -2;
      })> = [];
      let batchSuccessCount = 0;
      let processedEligibleCount = 0;

      for (let idx = 0; idx < candidates.length; idx += 1) {
        const asset = candidates[idx];
        const deferred = deferredMap?.get(asset.id);
        if (deferred && deferred.retryAfter > Date.now()) {
          transientSkippedTotal += 1;
          continue;
        }
        if (!(await waitForScrollIdle(space, generation))) {
          abortedByScroll = isSpaceExtractionAllowed(space, generation);
          break;
        }
        processedEligibleCount += 1;
        const targetUri = asset.coverThumbnailFileUri || asset.thumbnailFileUri || asset.originalFileUri;
        if (!targetUri) {
          // Preview missing or not yet ready: avoid poisoning -2 permanently so rebuild can recover.
          transientSkippedTotal += 1;
          continue;
        }
        const outcome = await computeImageVisualFeatures(targetUri, {
          includeStructural: asset.mediaType !== 'video',
        });
        if (!isSpaceExtractionAllowed(space, generation)) {
          break;
        }
        if (outcome.status === 'ok') {
          deferredMap?.delete(asset.id);
          pendingV82Updates.push({
            id: asset.id,
            ...toVisualFeatureDbFields(outcome.features),
          });
          batchSuccessCount += 1;
        } else if (outcome.status === 'corrupt') {
          deferredMap?.delete(asset.id);
          pendingV82Updates.push({
            id: asset.id,
            dominantHex: null,
            dominantHue: -2,
            visualFeaturesVersion: -2,
          });
        } else {
          if (!deferredMap) {
            deferredMap = new Map();
            transientRetryBySpace.set(space, deferredMap);
          }
          const prevFailures = deferred?.failures ?? 0;
          const backoffMs = TRANSIENT_BASE_BACKOFF_MS * Math.pow(3, Math.min(prevFailures, 3));
          deferredMap.set(asset.id, {
            failures: prevFailures + 1,
            retryAfter: Date.now() + backoffMs,
          });
          transientSkippedTotal += 1;
        }

        if (pendingV82Updates.length >= resolvedBatchSize) {
          break;
        }
        if (idx < candidates.length - 1) {
          await yieldIdleSlice(itemYieldMs);
        }
      }

      let wroteBatch = false;
      if (pendingV82Updates.length > 0 && isSpaceExtractionAllowed(space, generation)) {
        await runWithDatabaseSpace(space, (db) =>
          imageRepository.updateVisualFeaturesBatch(db, pendingV82Updates),
        );
        updatedCount += batchSuccessCount;
        wroteBatch = true;
        wroteAnyBatch = true;
        notifyCoverageSubscribers(space);
      }

      if (
        wroteBatch &&
        candidates.length < fetchLimit &&
        transientSkippedTotal === 0 &&
        pendingV82Updates.length === candidates.length &&
        isSpaceExtractionAllowed(space, generation) &&
        getCombinedColorInputEpoch(space) === batchInputEpoch
      ) {
        exhaustedAtEpoch.set(space, batchInputEpoch);
        break;
      }
      if (processedEligibleCount === 0 && pendingV82Updates.length === 0) {
        break;
      }
      if (batchIdx < resolvedMaxBatches - 1) {
        await yieldIdleSlice(batchYieldMs);
      }
    }
  } catch (error) {
    console.warn('Pixory background color backfill failed cleanly.', error);
  } finally {
    activeBackfillSpaces.delete(space);
    if (pendingPriorityRerun.has(space)) {
      pendingPriorityRerun.delete(space);
      if (
        !suspendedSpaces.has(space) &&
        !pausedSpaces.has(space) &&
        !isColorBackfillExhausted(space)
      ) {
        const nativeNow =
          hasNativeVisualFeaturesSupport() || hasNativeDominantColorSupport();
        void backfillMissingImageColors(space, nativeNow ? 18 : 6, nativeNow ? 12 : 6);
      }
    } else if (
      !suspendedSpaces.has(space) &&
      !pausedSpaces.has(space) &&
      !isColorBackfillExhausted(space)
    ) {
      const activeSubscriber = pickBestSubscriber(space);
      if (activeSubscriber) {
        if (wroteAnyBatch) {
          const continuationDelayMs = nativeFastPath
            ? activeSubscriber.priority
              ? CONTINUATION_COOLDOWN_NATIVE_PRIORITY_MS
              : CONTINUATION_COOLDOWN_NATIVE_NORMAL_MS
            : activeSubscriber.priority
              ? CONTINUATION_COOLDOWN_JS_PRIORITY_MS
              : CONTINUATION_COOLDOWN_JS_NORMAL_MS;
          reconcileSpaceSchedule(space, continuationDelayMs);
        } else if (abortedByScroll) {
          reconcileSpaceSchedule(space, SCROLL_RESUME_COOLDOWN_MS);
        } else {
          const deferredMapNow = transientRetryBySpace.get(space);
          if (deferredMapNow && deferredMapNow.size > 0) {
            let earliestRetryAt = Number.POSITIVE_INFINITY;
            for (const entry of deferredMapNow.values()) {
              if (entry.retryAfter < earliestRetryAt) {
                earliestRetryAt = entry.retryAfter;
              }
            }
            if (Number.isFinite(earliestRetryAt)) {
              const waitMs = Math.min(
                MAX_TRANSIENT_CONTINUATION_MS,
                Math.max(SCROLL_RESUME_COOLDOWN_MS, earliestRetryAt - Date.now() + 200),
              );
              reconcileSpaceSchedule(space, waitMs);
            }
          }
        }
      }
    }
  }

  return updatedCount;
}

/**
 * Debounced, scroll-aware idle scheduler for gallery screens.
 * Uses a per-space subscriber registry so opening/closing drawers or switching screens
 * never clobbers another active screen's schedule, and priority requests escalate smoothly.
 */
export function scheduleIdleColorBackfill(
  space: PixorySpace = 'normal',
  options?: IdleColorBackfillOptions,
): () => void {
  if (!hasDominantColorSupport() || isColorBackfillExhausted(space)) {
    return () => undefined;
  }

  const priority = Boolean(options?.priority);
  const nativeFastPath =
    hasNativeVisualFeaturesSupport() || hasNativeDominantColorSupport();
  const delayMs =
    options?.delayMs ??
    (priority ? (nativeFastPath ? 250 : 350) : nativeFastPath ? 1200 : 2500);
  const batchSize = options?.batchSize ?? (nativeFastPath ? 18 : 6);
  const maxBatches = options?.maxBatches ?? (priority ? (nativeFastPath ? 12 : 6) : nativeFastPath ? 8 : 3);

  if (priority && activeBackfillSpaces.has(space)) {
    pendingPriorityRerun.add(space);
  }

  const token = Symbol('color-backfill-subscriber');
  let map = subscribersBySpace.get(space);
  if (!map) {
    map = new Map();
    subscribersBySpace.set(space, map);
  }
  map.set(token, { priority, delayMs, batchSize, maxBatches });
  reconcileSpaceSchedule(space);

  return () => {
    const currentMap = subscribersBySpace.get(space);
    if (!currentMap || !currentMap.has(token)) {
      return;
    }
    const removed = currentMap.get(token);
    currentMap.delete(token);
    if (currentMap.size === 0) {
      subscribersBySpace.delete(space);
      clearReconciledTimer(space);
      return;
    }
    // If a priority subscriber unregistered while normal subscribers remain, re-arm with remaining subscribers.
    if (removed?.priority) {
      clearReconciledTimer(space);
      reconcileSpaceSchedule(space);
    }
  };
}

/**
 * Ensures a seed image has V82 perceptual/color features before running "找同频",
 * returning whether an attempted extraction failed so callers can surface recovery feedback.
 */
export async function ensureAssetDominantColorDetailed(
  space: PixorySpace,
  asset: ImageListItem,
): Promise<{ asset: ImageListItem; failed: boolean }> {
  if (asset.dominantHue === -2 || asset.visualFeaturesVersion === -2) {
    return { asset, failed: false };
  }
  const hasLegacyColor = asset.dominantHue != null && asset.dominantHue >= -1;
  const supportsV82 =
    typeof computeImageVisualFeatures === 'function' &&
    typeof imageRepository.updateVisualFeaturesBatch === 'function';
  if (hasLegacyColor && (!supportsV82 || (asset.visualFeaturesVersion ?? 0) >= 2)) {
    return { asset, failed: false };
  }

  if (!isColorBackfillExhausted(space)) {
    clearPriorityReleaseTimer(space);
    const releasePriority = scheduleIdleColorBackfill(space, { priority: true });
    const timer = setTimeout(() => {
      const current = priorityReleaseTimers.get(space);
      if (current?.timer === timer) {
        priorityReleaseTimers.delete(space);
      }
      releasePriority();
    }, 3500);
    priorityReleaseTimers.set(space, { timer, release: releasePriority });
  }

  const targetUri = asset.coverThumbnailFileUri || asset.thumbnailFileUri || asset.originalFileUri;
  if (!targetUri) {
    return { asset, failed: false };
  }
  try {
    if (supportsV82) {
      const outcome = await computeImageVisualFeatures(targetUri, {
        includeStructural: asset.mediaType !== 'video',
      });
      if (outcome.status !== 'ok') {
        return { asset, failed: true };
      }
      const payload = toVisualFeatureDbFields(outcome.features);
      await runWithDatabaseSpace(space, (db) =>
        imageRepository.updateVisualFeaturesBatch(db, [{ id: asset.id, ...payload }]),
      );
      notifyCoverageSubscribers(space);
      return {
        failed: false,
        asset: {
          ...asset,
          dominantHex: payload.dominantHex,
          dominantHue: payload.dominantHue,
          dominantL: payload.dominantL,
          dominantS: payload.dominantS,
          dominantOkHue: payload.dominantOkHue,
          paletteVec: payload.paletteVec,
          paletteJson: payload.paletteJson,
          visualPHash: payload.visualPHash,
          visualPHashFlip: payload.visualPHashFlip,
          visualCldL: payload.visualCldL,
          visualCldAb: payload.visualCldAb,
          visualMiniEhd: payload.visualMiniEhd,
          visualFeaturesVersion: payload.visualFeaturesVersion,
        },
      };
    }

    const extracted = await computeImageDominantColor(targetUri);
    if (!extracted) {
      return { asset, failed: true };
    }
    await runWithDatabaseSpace(space, (db) =>
      imageRepository.updateDominantColor(db, asset.id, {
        dominantHex: extracted.hex,
        dominantHue: extracted.hue,
      }),
    );
    return {
      failed: false,
      asset: {
        ...asset,
        dominantHex: extracted.hex,
        dominantHue: extracted.hue,
      },
    };
  } catch {
    return { asset, failed: true };
  }
}

export async function ensureAssetDominantColor(
  space: PixorySpace,
  asset: ImageListItem,
): Promise<ImageListItem> {
  const result = await ensureAssetDominantColorDetailed(space, asset);
  return result.asset;
}
