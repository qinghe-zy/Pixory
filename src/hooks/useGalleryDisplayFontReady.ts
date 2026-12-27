import { useEffect, useState } from 'react';

import {
  isGalleryDisplayFontReady,
  subscribeGalleryDisplayFontReady,
} from '../design/tokens/fontConfig';

/**
 * Tracks deferred ZCOOLXiaoWei loading so gallery display titles transition smoothly
 * from frame-1 system font with locked lineHeight (zero layout jumps or invisible text).
 */
export function useGalleryDisplayFontReady(): boolean {
  const [ready, setReady] = useState<boolean>(() => isGalleryDisplayFontReady());

  useEffect(() => {
    if (isGalleryDisplayFontReady()) {
      setReady(true);
      return undefined;
    }
    return subscribeGalleryDisplayFontReady(() => {
      setReady(true);
    });
  }, []);

  return ready;
}
