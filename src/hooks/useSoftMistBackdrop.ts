import { useEffect, useMemo, useState } from 'react';

import {
  isDatabaseSpaceActive,
  runWithDatabaseSpace,
  settingsRepository,
  type PixorySpace,
} from '../database';
import {
  buildSoftMistBackdropTheme,
  getCachedUriPalette,
  getUriPaletteDetailed,
  type PaletteSwatch,
  type SoftMistBackdropTheme,
} from '../services/imagePaletteService';
import {
  getProfileAvatarRevision,
  subscribeProfileAvatarChanged,
} from '../services/profileAvatarEvents';
import { registerPersonalSessionCleanup } from '../services/personalSessionCleanup';

const avatarUriSessionCache: Partial<Record<PixorySpace, { revision: number; uri: string | null }>> = {};

export function clearPersonalSoftMistAvatarCache(): void {
  delete avatarUriSessionCache.personal;
}

export function getCachedSoftMistAvatarUri(space: PixorySpace): string | null | undefined {
  return avatarUriSessionCache[space]?.uri;
}

registerPersonalSessionCleanup('softMistBackdropAvatarCache', clearPersonalSoftMistAvatarCache);

export interface ResolvedSoftMistBackdrop {
  coverUri: string | null;
  theme: SoftMistBackdropTheme;
}

/**
 * Resolves a low-saturation soft-mist gradient theme from a local image URI
 * (or falls back smoothly to the unified mist-blue palette when null).
 * Normal-space palettes reuse bounded LRU cache; Personal space is strictly never cached globally.
 */
export function useSoftMistBackdrop({
  space,
  coverUri,
  enabled = true,
}: {
  space: PixorySpace;
  coverUri: string | null | undefined;
  enabled?: boolean;
}): ResolvedSoftMistBackdrop {
  const normalizedUri = enabled ? coverUri?.trim() || null : null;

  const initialSwatches = useMemo<PaletteSwatch[] | null>(() => {
    if (!normalizedUri || space !== 'normal') {
      return null;
    }
    return getCachedUriPalette(space, normalizedUri, 5);
  }, [normalizedUri, space]);

  const [extracted, setExtracted] = useState<{
    space: PixorySpace;
    uri: string;
    swatches: PaletteSwatch[];
  } | null>(null);

  useEffect(() => {
    if (!normalizedUri) {
      setExtracted(null);
      return undefined;
    }
    if (space === 'normal' && initialSwatches?.length) {
      return undefined;
    }

    let cancelled = false;
    void getUriPaletteDetailed({
      uri: normalizedUri,
      space,
      maxColors: 5,
    })
      .then((outcome) => {
        if (!cancelled && outcome.status === 'ok' && outcome.swatches.length > 0) {
          setExtracted({ space, uri: normalizedUri, swatches: outcome.swatches });
        } else if (!cancelled) {
          setExtracted(null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setExtracted(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [initialSwatches, normalizedUri, space]);

  const activeSwatches =
    extracted && extracted.space === space && extracted.uri === normalizedUri
      ? extracted.swatches
      : initialSwatches;
  const dominantHex = activeSwatches?.[0]?.hex ?? null;

  const theme = useMemo(
    () => buildSoftMistBackdropTheme(dominantHex, activeSwatches),
    [activeSwatches, dominantHex],
  );

  return {
    coverUri: normalizedUri,
    theme,
  };
}

/**
 * Unified color source for Companion Chat, Long Chat, Me, Settings, and BottomTabBar:
 * always resolves the active space's user profile avatar -> unified mist-blue fallback,
 * preventing page color flashes on tab switch or incoming messages and hot-refreshing
 * immediately whenever the user updates their avatar.
 */
export function useUserSoftMistBackdrop(
  space: PixorySpace,
  options?: {
    overrideUri?: string | null;
    refreshToken?: number;
    enabled?: boolean;
  },
): ResolvedSoftMistBackdrop {
  const enabled = options?.enabled ?? true;
  const overrideUri = options?.overrideUri;
  const refreshToken = options?.refreshToken ?? 0;

  const [avatarRevision, setAvatarRevision] = useState(() => getProfileAvatarRevision(space));
  const [loadedAvatar, setLoadedAvatar] = useState<{
    space: PixorySpace;
    uri: string | null;
  }>(() => {
    const cached = avatarUriSessionCache[space];
    if (cached && cached.revision === getProfileAvatarRevision(space)) {
      return { space, uri: cached.uri };
    }
    return { space, uri: null };
  });

  useEffect(() => {
    setAvatarRevision(getProfileAvatarRevision(space));
    return subscribeProfileAvatarChanged(space, () => {
      delete avatarUriSessionCache[space];
      setAvatarRevision(getProfileAvatarRevision(space));
    });
  }, [space]);

  useEffect(() => {
    if (!enabled || overrideUri !== undefined) {
      return undefined;
    }
    const cached = avatarUriSessionCache[space];
    if (cached && cached.revision === avatarRevision) {
      setLoadedAvatar((prev) =>
        prev.space === space && prev.uri === cached.uri ? prev : { space, uri: cached.uri },
      );
      return undefined;
    }
    let cancelled = false;
    void runWithDatabaseSpace(space, (db) => settingsRepository.getProfileAvatarUri(db))
      .then((uri) => {
        if (cancelled || (space === 'personal' && !isDatabaseSpaceActive('personal'))) {
          return;
        }
        const normalized = uri ?? null;
        avatarUriSessionCache[space] = { revision: avatarRevision, uri: normalized };
        setLoadedAvatar({ space, uri: normalized });
      })
      .catch(() => {
        if (!cancelled) {
          setLoadedAvatar({ space, uri: null });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [avatarRevision, enabled, overrideUri, refreshToken, space]);

  const resolvedUri =
    overrideUri !== undefined
      ? overrideUri
      : loadedAvatar.space === space
        ? loadedAvatar.uri
        : null;

  return useSoftMistBackdrop({
    space,
    coverUri: resolvedUri,
    enabled,
  });
}
