import type { SharedValue } from 'react-native-reanimated';

import type { PixorySpace } from '../database';
import { registerPersonalSessionCleanup } from '../services/personalSessionCleanup';

/** Near-critical damping with tight rest thresholds: crisp ~200ms flight, zero bounce, zero sluggish tail. */
export const IP_HERO_SPRING_CONFIG = {
  damping: 29,
  stiffness: 300,
  mass: 0.62,
  overshootClamping: true,
  restDisplacementThreshold: 0.02,
  restSpeedThreshold: 0.14,
} as const;

/** Staggered delay before IP Detail hero title & top controls glide into place during the final flight tail. */
export const IP_HERO_CONTENT_STAGGER_MS = 110;
export const IP_HERO_FAILSAFE_TIMEOUT_MS = 520;

/** Unified focal point across Home Gallery plates and IP Detail Hero to prevent face-crop jump. */
export const IP_HERO_FOCAL_POSITION = { top: '30%', left: '50%' } as const;

export interface IpHeroRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface IpHeroPreviewData {
  readonly id: number;
  readonly name: string;
  readonly description: string | null;
  readonly isFavorite: boolean;
  readonly imageCount: number;
  readonly videoCount: number;
  readonly groupCount: number;
  readonly coverThumbnailFileUri: string | null;
  readonly coverBlurEnabled?: boolean;
  readonly coverBlurRadius?: number | null;
  readonly accentColor?: string | null;
}

export interface IpHeroTransitionPayload {
  readonly flightId: number;
  readonly direction: 'open' | 'close';
  readonly phase: 'flying' | 'dissolving';
  readonly ipId: number;
  readonly space: PixorySpace;
  readonly coverUri: string;
  /** Natural cover aspect ratio (width / height) for 0.00px exact dual-endpoint cover interpolation. */
  readonly coverAspectRatio?: number | null;
  /** Strictly preserves Home card blur radius in personal space (zero unblurred flash). */
  readonly coverBlurRadius?: number;
  readonly sourceRect: IpHeroRect;
  readonly sourceRadius: number;
  readonly accentColor?: string;
  /** Optional vertical offset (<= 0) when closing from a slightly scrolled IP Detail Hero. */
  readonly heroOffsetY?: number;
  /** Actual measured IP Detail Hero rect when available (eliminates minHeight drift). */
  readonly targetRect?: IpHeroRect | null;
  readonly previewIp?: IpHeroPreviewData | null;
}

export interface HeroCoverInnerTransform {
  readonly baseImgW: number;
  readonly baseImgH: number;
  readonly innerScaleX: number;
  readonly innerScaleY: number;
  readonly innerTranslateY: number;
}

/**
 * Pure worklet computing the exact un-clipped cover layout (`baseImgW x baseImgH`, centered in `dest`)
 * and inner GPU transform (`innerScaleX`, `innerScaleY`, `innerTranslateY`) so the artwork rendered inside
 * a GPU-scaled `flyingFrame` (`destW x destH` scaled to `curBoxW x curBoxH`) matches `contentFit="cover"`
 * with `contentPosition={{ top: '30%', left: '50%' }}` to 0.00px at t=0, t=1, and every intermediate frame.
 */
export function computeHeroCoverInnerTransform(
  srcW: number,
  srcH: number,
  destW: number,
  destH: number,
  imgAspect: number,
  t: number,
): HeroCoverInnerTransform {
  'worklet';
  const safeDestW = destW > 1 ? destW : 1;
  const safeDestH = destH > 1 ? destH : 1;
  const safeSrcW = srcW > 1 ? srcW : 1;
  const safeSrcH = srcH > 1 ? srcH : 1;
  const clampedT = t < 0 ? 0 : t > 1 ? 1 : t;
  const safeAspect =
    imgAspect > 0.05 && imgAspect < 20 ? imgAspect : safeDestW / safeDestH;

  const baseImgW = Math.max(safeDestW, safeDestH * safeAspect);
  const baseImgH = baseImgW / safeAspect;

  const curBoxW = safeSrcW + (safeDestW - safeSrcW) * clampedT;
  const curBoxH = safeSrcH + (safeDestH - safeSrcH) * clampedT;
  const scaleX = curBoxW / safeDestW;
  const scaleY = curBoxH / safeDestH;

  const curImgW = Math.max(curBoxW, curBoxH * safeAspect);
  const curImgH = curImgW / safeAspect;
  // top: 30% focal anchor shifts image center down by (0.5 - 0.3) * (curImgH - curBoxH)
  const curCy = curImgH > curBoxH ? 0.2 * (curImgH - curBoxH) : 0;

  return {
    baseImgW,
    baseImgH,
    innerScaleX: curImgW / (baseImgW * scaleX),
    innerScaleY: curImgH / (baseImgH * scaleY),
    innerTranslateY: curCy / scaleY,
  };
}

type MeasureIpCardFn = () => Promise<IpHeroRect | null>;
type IpHeroListener = (payload: IpHeroTransitionPayload | null) => void;
type IpHeroReadyListener = (space: PixorySpace, ipId: number) => void;
type IpDetailScrollReader = () => number;

interface StoredIpHeroOrigin {
  readonly coverUri: string;
  readonly coverAspectRatio?: number | null;
  readonly coverBlurRadius?: number;
  readonly sourceRect: IpHeroRect;
  readonly sourceRadius: number;
  readonly accentColor?: string;
  readonly previewIp?: IpHeroPreviewData | null;
}

const cardMeasurers = new Map<string, MeasureIpCardFn>();
const lastOriginByKey = new Map<string, StoredIpHeroOrigin>();
const detailScrollReaders = new Map<string, IpDetailScrollReader>();
const detailRectByKey = new Map<string, IpHeroRect>();
const readyTimestampByKey = new Map<string, number>();
const hiddenIpIdSvBySpace = new Map<PixorySpace, SharedValue<number>>();
const listeners = new Set<IpHeroListener>();
const readyListeners = new Set<IpHeroReadyListener>();
let activeFlight: IpHeroTransitionPayload | null = null;
let nextFlightSeq = 1;

function syncHiddenSharedValues(flight: IpHeroTransitionPayload | null): void {
  for (const [space, sv] of hiddenIpIdSvBySpace.entries()) {
    sv.value = flight && flight.space === space && flight.phase === 'flying' ? flight.ipId : -1;
  }
}

/**
 * Registers HomeGallerySpreadView's UI-thread SharedValue so hiding/revealing the source Home card
 * happens synchronously on the exact same VSync frame with zero React FlatList re-render flash.
 */
export function registerIpHeroHiddenSharedValue(
  space: PixorySpace,
  sv: SharedValue<number>,
): () => void {
  hiddenIpIdSvBySpace.set(space, sv);
  sv.value =
    activeFlight && activeFlight.space === space && activeFlight.phase === 'flying'
      ? activeFlight.ipId
      : -1;
  return () => {
    if (hiddenIpIdSvBySpace.get(space) === sv) {
      hiddenIpIdSvBySpace.delete(space);
    }
  };
}

function makeCardKey(space: PixorySpace, ipId: number): string {
  return `${space}:${ipId}`;
}

export function isValidIpHeroRect(rect: IpHeroRect | null | undefined): rect is IpHeroRect {
  if (!rect) return false;
  return (
    Number.isFinite(rect.x) &&
    Number.isFinite(rect.y) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height) &&
    rect.width >= 24 &&
    rect.height >= 24
  );
}

export function resolveIpHeroTargetRect(
  screenWidth: number,
  statusBarHeight: number,
): IpHeroRect {
  const safeW = Math.max(240, Number.isFinite(screenWidth) ? screenWidth : 390);
  const safeTop = Math.max(0, Number.isFinite(statusBarHeight) ? statusBarHeight : 0);
  return {
    x: 0,
    y: 0,
    width: safeW,
    height: safeTop + 244,
  };
}

export function registerIpHeroCard(
  space: PixorySpace,
  ipId: number,
  measureFn: MeasureIpCardFn,
): () => void {
  const key = makeCardKey(space, ipId);
  cardMeasurers.set(key, measureFn);
  return () => {
    if (cardMeasurers.get(key) === measureFn) {
      cardMeasurers.delete(key);
    }
  };
}

export async function measureIpHeroCardRect(
  space: PixorySpace,
  ipId: number,
): Promise<IpHeroRect | null> {
  const fn = cardMeasurers.get(makeCardKey(space, ipId));
  if (!fn) return null;
  try {
    const rect = await fn();
    return isValidIpHeroRect(rect) ? rect : null;
  } catch {
    return null;
  }
}

export function shouldSkipOffscreenReverseHero(
  sourceRect: IpHeroRect | null | undefined,
  viewportHeight: number,
  topInset = 0,
): boolean {
  if (!isValidIpHeroRect(sourceRect)) return true;
  if (!Number.isFinite(viewportHeight) || viewportHeight <= 0) return false;
  return sourceRect.y + sourceRect.height <= topInset + 12 || sourceRect.y >= viewportHeight - 12;
}

export function registerIpHeroDetailRect(
  space: PixorySpace,
  ipId: number,
  rect: IpHeroRect,
): void {
  if (!isValidIpHeroRect(rect)) return;
  detailRectByKey.set(makeCardKey(space, ipId), rect);
}

export function getIpHeroDetailRect(
  space: PixorySpace,
  ipId: number,
): IpHeroRect | null {
  return detailRectByKey.get(makeCardKey(space, ipId)) ?? null;
}

export function getIpHeroPreview(
  space: PixorySpace,
  ipId: number,
): IpHeroPreviewData | null {
  return lastOriginByKey.get(makeCardKey(space, ipId))?.previewIp ?? null;
}

/**
 * Updates cached natural aspect ratio (width / height) of an IP's cover image once decoded
 * so open/close GPU cover interpolation matches both Home cards and IP Detail Hero to 0.00px.
 */
export function updateIpHeroCoverAspect(
  space: PixorySpace,
  ipId: number,
  aspectRatio: number,
): void {
  if (!Number.isFinite(aspectRatio) || aspectRatio <= 0.05 || aspectRatio >= 20) return;
  const key = makeCardKey(space, ipId);
  const existing = lastOriginByKey.get(key);
  if (existing && existing.coverAspectRatio !== aspectRatio) {
    lastOriginByKey.set(key, { ...existing, coverAspectRatio: aspectRatio });
  }
}

/**
 * Keeps the cached Home origin's cover URI aligned when the user changes or removes
 * the IP cover inside IP Detail before navigating back to Home.
 */
export function updateIpHeroCoverUri(
  space: PixorySpace,
  ipId: number,
  coverUri: string | null,
): void {
  const key = makeCardKey(space, ipId);
  const existing = lastOriginByKey.get(key);
  if (!existing) return;
  if (!coverUri) {
    lastOriginByKey.delete(key);
    return;
  }
  if (existing.coverUri !== coverUri) {
    lastOriginByKey.set(key, { ...existing, coverUri, coverAspectRatio: null });
  }
}

export function triggerIpHeroTransition(
  input: Omit<IpHeroTransitionPayload, 'flightId' | 'phase'>,
): number | null {
  if (!input.coverUri || !isValidIpHeroRect(input.sourceRect)) {
    return null;
  }
  const key = makeCardKey(input.space, input.ipId);
  const prevAspect = lastOriginByKey.get(key)?.coverAspectRatio ?? null;
  const resolvedAspect =
    input.coverAspectRatio && Number.isFinite(input.coverAspectRatio) && input.coverAspectRatio > 0.05
      ? input.coverAspectRatio
      : prevAspect;
  if (input.direction === 'open') {
    lastOriginByKey.set(key, {
      coverUri: input.coverUri,
      coverAspectRatio: resolvedAspect,
      coverBlurRadius: input.coverBlurRadius,
      sourceRect: input.sourceRect,
      sourceRadius: input.sourceRadius,
      accentColor: input.accentColor,
      previewIp: input.previewIp ?? lastOriginByKey.get(key)?.previewIp ?? null,
    });
    readyTimestampByKey.delete(key);
  }
  const flightId = nextFlightSeq;
  nextFlightSeq += 1;
  activeFlight = {
    ...input,
    coverAspectRatio: resolvedAspect,
    flightId,
    phase: 'flying',
    targetRect: input.targetRect ?? detailRectByKey.get(key) ?? null,
  };
  syncHiddenSharedValues(activeFlight);
  for (const listener of listeners) {
    listener(activeFlight);
  }
  return flightId;
}

/**
 * Transitions the active flight to `dissolving` right as the flying cover lands so the
 * underlying real Home card reveals cleanly on the UI thread (zero blink, zero React latency).
 */
export function markIpHeroFlightDissolving(flightId: number): void {
  if (!activeFlight || activeFlight.flightId !== flightId || activeFlight.phase === 'dissolving') {
    return;
  }
  activeFlight = { ...activeFlight, phase: 'dissolving' };
  syncHiddenSharedValues(activeFlight);
  for (const listener of listeners) {
    listener(activeFlight);
  }
}

/**
 * Updates the active reverse flight's destination Home card rect when live re-measurement
 * detects layout shift (e.g. inbox banner visibility or list reflow while inside IP Detail).
 */
export function updateActiveIpHeroSourceRect(flightId: number, freshRect: IpHeroRect): void {
  if (!activeFlight || activeFlight.flightId !== flightId || !isValidIpHeroRect(freshRect)) {
    return;
  }
  const prev = activeFlight.sourceRect;
  if (
    Math.abs(prev.x - freshRect.x) < 1 &&
    Math.abs(prev.y - freshRect.y) < 1 &&
    Math.abs(prev.width - freshRect.width) < 1 &&
    Math.abs(prev.height - freshRect.height) < 1
  ) {
    return;
  }
  const key = makeCardKey(activeFlight.space, activeFlight.ipId);
  const cached = lastOriginByKey.get(key);
  if (cached) {
    lastOriginByKey.set(key, { ...cached, sourceRect: freshRect });
  }
  activeFlight = { ...activeFlight, sourceRect: freshRect };
  for (const listener of listeners) {
    listener(activeFlight);
  }
}

/**
 * Registers a zero-overhead reader for IP Detail's current scrollY so reverse Hero close
 * starts from the exact visible cover offset (or skips cleanly when scrolled past the Hero).
 */
export function registerIpHeroDetailScrollReader(
  space: PixorySpace,
  ipId: number,
  readScrollY: IpDetailScrollReader,
): () => void {
  const key = makeCardKey(space, ipId);
  detailScrollReaders.set(key, readScrollY);
  return () => {
    if (detailScrollReaders.get(key) === readScrollY) {
      detailScrollReaders.delete(key);
    }
  };
}

/**
 * Synchronously triggers a reverse Hero flight from IP Detail back to its Home Gallery card
 * when returning to the Home root tab (covers both top-left back button and Android hardware back).
 * Preempts any settling/dissolving open flight cleanly so rapid open->back never loses animation.
 */
export function triggerReverseIpHeroTransition(
  space: PixorySpace,
  ipId: number,
  overrideCoverUri?: string | null,
): number | null {
  const key = makeCardKey(space, ipId);
  const origin = lastOriginByKey.get(key);
  if (!origin) {
    if (activeFlight?.direction === 'open') {
      cancelIpHeroTransition(activeFlight.flightId);
    }
    return null;
  }
  const scrollReader = detailScrollReaders.get(key);
  const currentScrollY = scrollReader ? Math.max(0, Number(scrollReader()) || 0) : 0;
  // If user scrolled far past the Hero cover, skip flying cover so nothing teleports out of thin air
  if (currentScrollY > 140) {
    if (activeFlight?.direction === 'open') {
      cancelIpHeroTransition(activeFlight.flightId);
    }
    return null;
  }
  const flightId = triggerIpHeroTransition({
    direction: 'close',
    ipId,
    space,
    coverUri: overrideCoverUri || origin.coverUri,
    coverAspectRatio: origin.coverAspectRatio,
    coverBlurRadius: origin.coverBlurRadius,
    sourceRect: origin.sourceRect,
    sourceRadius: origin.sourceRadius,
    accentColor: origin.accentColor,
    heroOffsetY: -currentScrollY,
    targetRect: detailRectByKey.get(key) ?? null,
  });
  if (flightId != null) {
    void measureIpHeroCardRect(space, ipId).then((freshRect) => {
      if (freshRect) {
        updateActiveIpHeroSourceRect(flightId, freshRect);
      }
    });
  }
  return flightId;
}

/**
 * Immediately aborts any in-flight IP Hero transition (invoked on Android Predictive Back,
 * hardware back press, or failsafe expiry to guarantee zero ghost overlays).
 */
export function cancelIpHeroTransition(expectedFlightId?: number): void {
  if (expectedFlightId != null && activeFlight?.flightId !== expectedFlightId) {
    return;
  }
  if (!activeFlight) return;
  activeFlight = null;
  syncHiddenSharedValues(null);
  for (const listener of listeners) {
    listener(null);
  }
}

export function subscribeIpHeroTransition(listener: IpHeroListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function notifyIpHeroTargetReady(space: PixorySpace, ipId: number): void {
  readyTimestampByKey.set(makeCardKey(space, ipId), Date.now());
  for (const listener of readyListeners) {
    listener(space, ipId);
  }
}

export function isIpHeroTargetReady(space: PixorySpace, ipId: number): boolean {
  const ts = readyTimestampByKey.get(makeCardKey(space, ipId));
  return ts != null && Date.now() - ts < 1500;
}

export function subscribeIpHeroTargetReady(listener: IpHeroReadyListener): () => void {
  readyListeners.add(listener);
  return () => {
    readyListeners.delete(listener);
  };
}

export function getActiveIpHeroTransition(): IpHeroTransitionPayload | null {
  return activeFlight;
}

export function clearIpHeroTargetsBySpace(space: PixorySpace): void {
  const prefix = `${space}:`;
  for (const key of [...cardMeasurers.keys()]) {
    if (key.startsWith(prefix)) {
      cardMeasurers.delete(key);
    }
  }
  for (const key of [...lastOriginByKey.keys()]) {
    if (key.startsWith(prefix)) {
      lastOriginByKey.delete(key);
    }
  }
  for (const key of [...detailScrollReaders.keys()]) {
    if (key.startsWith(prefix)) {
      detailScrollReaders.delete(key);
    }
  }
  for (const key of [...detailRectByKey.keys()]) {
    if (key.startsWith(prefix)) {
      detailRectByKey.delete(key);
    }
  }
  for (const key of [...readyTimestampByKey.keys()]) {
    if (key.startsWith(prefix)) {
      readyTimestampByKey.delete(key);
    }
  }
  if (activeFlight?.space === space) {
    cancelIpHeroTransition();
  }
  const hiddenSv = hiddenIpIdSvBySpace.get(space);
  if (hiddenSv) {
    hiddenSv.value = -1;
  }
}

registerPersonalSessionCleanup('ipHeroTargets', () => clearIpHeroTargetsBySpace('personal'));

/** @internal Exposed for unit tests. */
export function __resetIpHeroCoordinatorForTests(): void {
  cardMeasurers.clear();
  lastOriginByKey.clear();
  detailScrollReaders.clear();
  detailRectByKey.clear();
  readyTimestampByKey.clear();
  hiddenIpIdSvBySpace.clear();
  listeners.clear();
  readyListeners.clear();
  activeFlight = null;
  nextFlightSeq = 1;
}
