import { useEffect, useMemo, useState } from 'react';

import {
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
  }>({ space, uri: null });

  useEffect(() => {
    setAvatarRevision(getProfileAvatarRevision(space));
    return subscribeProfileAvatarChanged(space, () => {
      setAvatarRevision(getProfileAvatarRevision(space));
    });
  }, [space]);

  useEffect(() => {
    if (!enabled || overrideUri !== undefined) {
      return undefined;
    }
    let cancelled = false;
    void runWithDatabaseSpace(space, (db) => settingsRepository.getProfileAvatarUri(db))
      .then((uri) => {
        if (!cancelled) {
          setLoadedAvatar({ space, uri: uri ?? null });
        }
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
