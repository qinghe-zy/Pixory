import * as Haptics from 'expo-haptics';
import { useCallback, useMemo, useRef } from 'react';
import { Gesture } from 'react-native-gesture-handler';

import {
  LONG_PRESS_MAX_DISTANCE_PX,
  LONG_PRESS_MIN_DURATION_MS,
} from '../utils/scrollGestureGuard';
import { canTriggerGalleryLongPress, globalScrollState } from '../utils/scrollState';

const POST_LONG_PRESS_TAP_SUPPRESS_MS = 320;

export interface UseGalleryTileLongPressOptions {
  itemId: number;
  onLongPress?: (itemId: number) => void;
  onPress?: (itemId: number) => void;
}

/**
 * Shared Option B zero-misfire gesture hook for gallery tiles and detail rows:
 * - Requires stationary 400ms hold within 8dp native touch slop + 180ms momentum cooldown.
 * - Suppresses bounce tap immediately after long press or while list is actively scrolling.
 */
export function useGalleryTileLongPress({
  itemId,
  onLongPress,
  onPress,
}: UseGalleryTileLongPressOptions) {
  const longPressTriggeredAtRef = useRef(0);

  const longPressGesture = useMemo(
    () =>
      Gesture.LongPress()
        .runOnJS(true)
        .enabled(Boolean(onLongPress))
        .minDuration(LONG_PRESS_MIN_DURATION_MS)
        .maxDistance(LONG_PRESS_MAX_DISTANCE_PX)
        .onStart(() => {
          if (!onLongPress) {
            return;
          }
          if (!canTriggerGalleryLongPress(0)) {
            return;
          }
          longPressTriggeredAtRef.current = Date.now();
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
          onLongPress(itemId);
        }),
    [itemId, onLongPress],
  );

  const handlePress = useCallback(() => {
    if (!onPress) {
      return;
    }
    if (globalScrollState.isScrolling) {
      return;
    }
    if (Date.now() - longPressTriggeredAtRef.current < POST_LONG_PRESS_TAP_SUPPRESS_MS) {
      return;
    }
    onPress(itemId);
  }, [itemId, onPress]);

  return {
    longPressGesture,
    handlePress: onPress ? handlePress : undefined,
  };
}
