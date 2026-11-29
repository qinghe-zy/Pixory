import { useEffect, useMemo, useState } from 'react';

import type { IpCoverContext, PixorySpace } from '../database';
import {
  buildImmersiveBackdropTheme,
  getCachedImagePalette,
  getImagePaletteDetailed,
  type ImmersiveBackdropTheme,
  type PaletteSwatch,
} from '../services/imagePaletteService';
import { parsePaletteJsonSwatches } from '../utils/oklabColor';

export interface ResolvedIpImmersiveBackdrop {
  coverUri: string | null;
  coverBlurRadius: number | undefined;
  theme: ImmersiveBackdropTheme;
}

export function useIpImmersiveBackdrop(
  coverContext: IpCoverContext | null | undefined,
  space: PixorySpace,
): ResolvedIpImmersiveBackdrop {
  const coverImageId = coverContext?.coverImageAssetId ?? null;
  const coverUri = coverContext?.coverThumbnailFileUri ?? null;
  const persistedHex = coverContext?.coverDominantHex ?? null;
  const persistedPaletteJson = coverContext?.coverPaletteJson ?? null;

  const initialSwatches = useMemo<PaletteSwatch[] | null>(() => {
    if (persistedPaletteJson) {
      const parsed = parsePaletteJsonSwatches(persistedPaletteJson);
      if (parsed.length > 0) {
        return parsed.map((swatch) => ({
          hex: swatch.hex,
          hue: swatch.hsvHue,
          weight: swatch.weight,
          l: swatch.l,
          s: swatch.s,
          hueBucket: swatch.hueBucket,
        }));
      }
    }
    if (coverImageId != null) {
      return getCachedImagePalette(space, coverImageId, 5);
    }
    return null;
  }, [coverImageId, persistedPaletteJson, space]);

  const [extractedSwatches, setExtractedSwatches] = useState<PaletteSwatch[] | null>(null);

  useEffect(() => {
    setExtractedSwatches(null);
    if (persistedHex || initialSwatches?.length || coverImageId == null || !coverUri) {
      return undefined;
    }
    let cancelled = false;
    void getImagePaletteDetailed({
      imageId: coverImageId,
      uri: coverUri,
      space,
      maxColors: 5,
      persistedPaletteJson,
    })
      .then((outcome) => {
        if (!cancelled && outcome.status === 'ok' && outcome.swatches.length > 0) {
          setExtractedSwatches(outcome.swatches);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [coverImageId, coverUri, initialSwatches, persistedHex, persistedPaletteJson, space]);

  const activeSwatches = extractedSwatches ?? initialSwatches;
  const effectiveDominantHex = persistedHex ?? activeSwatches?.[0]?.hex ?? null;

  const theme = useMemo(
    () => buildImmersiveBackdropTheme(effectiveDominantHex, activeSwatches),
    [activeSwatches, effectiveDominantHex],
  );

  // Personal-space immersive backgrounds must remain sharp/unblurred once unlocked.
  return {
    coverUri,
    coverBlurRadius: undefined,
    theme,
  };
}
