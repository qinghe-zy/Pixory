import type { SharedValue } from 'react-native-reanimated';

import type { HeroSourceRect } from '../components/SharedAssetHeroOverlay';
import type { PixorySpace } from '../database';
import { registerPersonalSessionCleanup } from '../services/personalSessionCleanup';

export interface GalleryHeroRegistration {
  scopeKey: string;
  space: PixorySpace;
  measureAssetRect: (imageId: number) => Promise<HeroSourceRect | null>;
  scrollToAssetAndMeasure: (imageId: number) => Promise<HeroSourceRect | null>;
  setHeroHiddenAssetId: (imageId: number | null) => void;
  heroHiddenAssetIdSV?: SharedValue<number>;
}

const registrationsByScope = new Map<string, GalleryHeroRegistration>();
let cachedViewerShellOrigin: { x: number; y: number } = { x: 0, y: 0 };

/**
 * Caches the root window origin measured on cold start so SharedAssetHeroOverlay
 * aligns 0px on the very first gallery-to-viewer open without waiting for async onLayout.
 */
export function setViewerShellOrigin(x: number, y: number): void {
  const safeX = Number.isFinite(x) ? x : 0;
  const safeY = Number.isFinite(y) ? y : 0;
  cachedViewerShellOrigin = { x: safeX, y: safeY };
}

export function getViewerShellOrigin(): { x: number; y: number } {
  return cachedViewerShellOrigin;
}

/**
 * Registers a mounted gallery instance under its own unique `scopeKey`.
 * Using a per-instance Map prevents nested push/pop screens (e.g., AllImages -> GroupImages -> pop)
 * from overwriting or wiping out the underlying gallery's Hero coordinator.
 */
export function registerGalleryHeroTarget(registration: GalleryHeroRegistration): () => void {
  registrationsByScope.set(registration.scopeKey, registration);
  return () => {
    const current = registrationsByScope.get(registration.scopeKey);
    if (current === registration) {
      registrationsByScope.delete(registration.scopeKey);
    }
  };
}

export function hasGalleryHeroTarget(scopeKey: string | null | undefined): boolean {
  if (!scopeKey) return false;
  return registrationsByScope.has(scopeKey);
}

/**
 * Background pre-alignment triggered after viewer settles on a page (debounced).
 * First checks mounted cells; if off-screen, scrolls the underlying gallery only when
 * the item already exists in its loaded index map (fast-fail returns null immediately otherwise).
 */
export async function prepareGalleryHeroReturnTarget(
  scopeKey: string | null | undefined,
  imageId: number,
  space?: PixorySpace,
): Promise<HeroSourceRect | null> {
  if (!scopeKey) return null;
  const target = registrationsByScope.get(scopeKey);
  if (!target || (space && target.space !== space)) return null;

  try {
    const direct = await target.measureAssetRect(imageId);
    if (direct) {
      return direct;
    }
    return await target.scrollToAssetAndMeasure(imageId);
  } catch {
    return null;
  }
}

/**
 * Fast zero-scroll rect refresh invoked on drag start so the SharedValue holds
 * the latest screen coordinates before release.
 */
export async function refreshGalleryHeroReturnTargetFast(
  scopeKey: string | null | undefined,
  imageId: number,
  space?: PixorySpace,
): Promise<HeroSourceRect | null> {
  if (!scopeKey) return null;
  const target = registrationsByScope.get(scopeKey);
  if (!target || (space && target.space !== space)) return null;

  try {
    return await target.measureAssetRect(imageId);
  } catch {
    return null;
  }
}

export function setGalleryHeroHiddenAsset(
  scopeKey: string | null | undefined,
  imageId: number | null,
  space?: PixorySpace,
): void {
  if (!scopeKey) return;
  const target = registrationsByScope.get(scopeKey);
  if (!target || (space && target.space !== space)) return;
  target.setHeroHiddenAssetId(imageId);
}

export function clearGalleryHeroHiddenAsset(
  scopeKey: string | null | undefined,
  space?: PixorySpace,
): void {
  setGalleryHeroHiddenAsset(scopeKey, null, space);
}

export function getGalleryHeroHiddenSharedValue(
  scopeKey: string | null | undefined,
  space?: PixorySpace,
): SharedValue<number> | null {
  if (!scopeKey) return null;
  const target = registrationsByScope.get(scopeKey);
  if (!target || (space && target.space !== space)) return null;
  return target.heroHiddenAssetIdSV ?? null;
}

export function clearGalleryHeroTargetsBySpace(space: PixorySpace): void {
  for (const [key, reg] of [...registrationsByScope.entries()]) {
    if (reg.space === space) {
      try {
        reg.setHeroHiddenAssetId(null);
      } catch {
        // Ignore stale callback during teardown
      }
      registrationsByScope.delete(key);
    }
  }
}

registerPersonalSessionCleanup('galleryHeroTargets', () => clearGalleryHeroTargetsBySpace('personal'));

/** @internal Exposed for unit tests. */
export function __resetGalleryHeroCoordinatorForTests(): void {
  registrationsByScope.clear();
  cachedViewerShellOrigin = { x: 0, y: 0 };
}
