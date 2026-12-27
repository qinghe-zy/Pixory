import { useEffect, useState } from 'react';

import { ipRepository, isDatabaseSpaceActive, runWithDatabaseSpace, type PixorySpace } from '../database';
import { registerPersonalSessionCleanup } from '../services/personalSessionCleanup';

const NORMAL_DOMINANT_CACHE_LIMIT = 12;
const normalDockDominantCache = new Map<number, string | null>();
// Ephemeral active-session Personal hex cache; strictly purged on lock/reset via clearAllPersonalSessionCaches().
let personalSessionDockDominantCache: { refreshToken: number; hex: string | null } | null = null;

export function clearPersonalDockDominantCache(): void {
  personalSessionDockDominantCache = null;
}

export function getCachedPersonalDockDominantHex(): string | null | undefined {
  return personalSessionDockDominantCache?.hex;
}

registerPersonalSessionCleanup('dockDominantHexPersonalCache', clearPersonalDockDominantCache);

function getNormalCachedHex(refreshToken: number): string | null | undefined {
  if (!normalDockDominantCache.has(refreshToken)) {
    return undefined;
  }
  const hit = normalDockDominantCache.get(refreshToken) ?? null;
  normalDockDominantCache.delete(refreshToken);
  normalDockDominantCache.set(refreshToken, hit);
  return hit;
}

function setNormalCachedHex(refreshToken: number, hex: string | null): void {
  if (normalDockDominantCache.has(refreshToken)) {
    normalDockDominantCache.delete(refreshToken);
  } else if (normalDockDominantCache.size >= NORMAL_DOMINANT_CACHE_LIMIT) {
    const oldest = normalDockDominantCache.keys().next().value;
    if (oldest !== undefined) {
      normalDockDominantCache.delete(oldest);
    }
  }
  normalDockDominantCache.set(refreshToken, hex);
}

/**
 * Lightweight metadata-only hook for BottomTabBar ink-ribbon color borrowing on Home & Organize tabs.
 * - Reads only the persisted `coverDominantHex` of the pinned/first IP cover in the active space.
 * - Never decodes cover bitmaps or constructs full backdrop gradient themes.
 * - Strictly space-scoped: switching `space` synchronously returns `null` (zero cross-space color bleed),
 *   and `personal` space never reads or writes any global cache.
 */
export function useDockDominantHex({
  space,
  enabled,
  refreshToken = 0,
}: {
  space: PixorySpace;
  enabled: boolean;
  refreshToken?: number;
}): string | null {
  const [resolved, setResolved] = useState<{ space: PixorySpace; hex: string | null }>(() => {
    if (enabled && space === 'normal') {
      const cached = getNormalCachedHex(refreshToken);
      if (cached !== undefined) {
        return { space: 'normal', hex: cached };
      }
    }
    if (enabled && space === 'personal' && personalSessionDockDominantCache?.refreshToken === refreshToken) {
      return { space: 'personal', hex: personalSessionDockDominantCache.hex };
    }
    return { space, hex: null };
  });

  useEffect(() => {
    // Synchronously clear stale color when disabled or switching spaces (zero cross-space leakage).
    if (!enabled) {
      setResolved((prev) => (prev.space === space && prev.hex === null ? prev : { space, hex: null }));
      return undefined;
    }

    if (space === 'personal') {
      if (personalSessionDockDominantCache?.refreshToken === refreshToken) {
        const hit = personalSessionDockDominantCache.hex;
        setResolved((prev) => (prev.space === 'personal' && prev.hex === hit ? prev : { space: 'personal', hex: hit }));
        return undefined;
      }
      setResolved((prev) => (prev.space === 'personal' ? prev : { space: 'personal', hex: null }));
    } else {
      const cached = getNormalCachedHex(refreshToken);
      if (cached !== undefined) {
        setResolved((prev) => (prev.space === 'normal' && prev.hex === cached ? prev : { space: 'normal', hex: cached }));
        return undefined;
      }
      setResolved((prev) => (prev.space === 'normal' ? prev : { space: 'normal', hex: null }));
    }

    let cancelled = false;
    void runWithDatabaseSpace(space, async (db) => {
      const page = await ipRepository.findLibraryItemsPage(db, {
        includeTotalCount: false,
        limit: 4,
        offset: 0,
      });
      const candidate =
        page.items.find((item) => Boolean(item.coverThumbnailFileUri)) ?? page.items[0] ?? null;
      if (!candidate) {
        return null;
      }
      const coverCtx = await ipRepository.findCoverContextById(db, candidate.id);
      return coverCtx?.coverDominantHex ?? null;
    })
      .then((hex) => {
        if (cancelled || (space === 'personal' && !isDatabaseSpaceActive('personal'))) {
          return;
        }
        const normalized = hex ?? null;
        if (space === 'normal') {
          setNormalCachedHex(refreshToken, normalized);
        } else {
          personalSessionDockDominantCache = { refreshToken, hex: normalized };
        }
        setResolved({ space, hex: normalized });
      })
      .catch(() => {
        if (!cancelled) {
          setResolved({ space, hex: null });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [enabled, refreshToken, space]);

  if (!enabled || resolved.space !== space) {
    return null;
  }
  return resolved.hex;
}
