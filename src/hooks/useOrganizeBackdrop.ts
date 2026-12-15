import { useEffect, useState } from 'react';

import {
  ipRepository,
  runWithDatabaseSpace,
  type IpCoverContext,
  type PixorySpace,
} from '../database';
import {
  useIpImmersiveBackdrop,
  type ResolvedIpImmersiveBackdrop,
} from './useIpImmersiveBackdrop';

const NORMAL_BACKDROP_CACHE_LIMIT = 24;
const normalCoverContextCache = new Map<string, IpCoverContext | null>();

function getNormalCachedCover(key: string): IpCoverContext | null | undefined {
  if (!normalCoverContextCache.has(key)) {
    return undefined;
  }
  const hit = normalCoverContextCache.get(key) ?? null;
  normalCoverContextCache.delete(key);
  normalCoverContextCache.set(key, hit);
  return hit;
}

function setNormalCachedCover(key: string, value: IpCoverContext | null): void {
  if (normalCoverContextCache.has(key)) {
    normalCoverContextCache.delete(key);
  } else if (normalCoverContextCache.size >= NORMAL_BACKDROP_CACHE_LIMIT) {
    const oldest = normalCoverContextCache.keys().next().value;
    if (oldest !== undefined) {
      normalCoverContextCache.delete(oldest);
    }
  }
  normalCoverContextCache.set(key, value);
}

/**
 * Resolves a soft immersive backdrop theme for Organize / Global Asset screens:
 * - When `selectedIpId` is provided, uses that IP's cover & dominant palette.
 * - Otherwise reuses `fallbackIpId` if available, or picks the first IP with a cover
 *   in the active space, falling back smoothly to the calm mist-blue default palette.
 * - Normal-space results are cached per (ipId, refreshToken) to avoid repeated SQLite hits
 *   across tab switches; personal-space contexts are never cached globally to preserve isolation.
 */
export function useOrganizeBackdrop({
  space,
  selectedIpId = null,
  fallbackIpId = null,
  enabled = true,
  refreshToken = 0,
}: {
  space: PixorySpace;
  selectedIpId?: number | null;
  fallbackIpId?: number | null;
  enabled?: boolean;
  refreshToken?: number;
}): ResolvedIpImmersiveBackdrop {
  const cacheKey = `${selectedIpId ?? 'all'}:${fallbackIpId ?? 'none'}:${refreshToken}`;
  const [coverContext, setCoverContext] = useState<IpCoverContext | null>(() => {
    if (space === 'normal' && enabled) {
      return getNormalCachedCover(cacheKey) ?? null;
    }
    return null;
  });

  useEffect(() => {
    if (space === 'personal') {
      setCoverContext(null);
      return;
    }
    if (enabled) {
      const cached = getNormalCachedCover(cacheKey);
      if (cached !== undefined) {
        setCoverContext(cached);
      }
    }
  }, [cacheKey, enabled, space]);

  useEffect(() => {
    if (!enabled) {
      return undefined;
    }

    if (space === 'normal') {
      const cached = getNormalCachedCover(cacheKey);
      if (cached !== undefined) {
        setCoverContext(cached);
        return undefined;
      }
    }

    let cancelled = false;
    void runWithDatabaseSpace(space, async (db) => {
      if (selectedIpId != null) {
        return ipRepository.findCoverContextById(db, selectedIpId);
      }

      if (fallbackIpId != null) {
        const direct = await ipRepository.findCoverContextById(db, fallbackIpId);
        if (direct?.coverThumbnailFileUri) {
          return direct;
        }
      }

      const page = await ipRepository.findLibraryItemsPage(db, {
        includeTotalCount: false,
        limit: 8,
        offset: 0,
      });
      const candidate =
        page.items.find((item) => Boolean(item.coverThumbnailFileUri)) ?? page.items[0] ?? null;
      if (!candidate) {
        return null;
      }
      return ipRepository.findCoverContextById(db, candidate.id);
    })
      .then((resolved) => {
        if (cancelled) return;
        const normalized = resolved ?? null;
        if (space === 'normal') {
          setNormalCachedCover(cacheKey, normalized);
        }
        setCoverContext(normalized);
      })
      .catch(() => {
        if (!cancelled) {
          setCoverContext(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [cacheKey, enabled, fallbackIpId, refreshToken, selectedIpId, space]);

  return useIpImmersiveBackdrop(coverContext, space);
}
