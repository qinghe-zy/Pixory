import { useRef } from 'react';
import { PanResponder, useWindowDimensions } from 'react-native';

import { globalScrollState } from '../utils/scrollState';

export interface UseEdgeFilterDrawerGestureOptions {
  enabled?: boolean;
  onOpenDrawer: () => void;
  edgeWidth?: number;
}

/**
 * Right-edge swipe-left responder that opens the filter drawer without fighting
 * horizontal chip scrollers or selection-mode horizontal swipe range selection.
 */
export function useEdgeFilterDrawerGesture({
  enabled = true,
  onOpenDrawer,
  edgeWidth = 24,
}: UseEdgeFilterDrawerGestureOptions) {
  const { width: windowWidth } = useWindowDimensions();
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const widthRef = useRef(windowWidth);
  widthRef.current = windowWidth;

  const onOpenRef = useRef(onOpenDrawer);
  onOpenRef.current = onOpenDrawer;

  const edgeWidthRef = useRef(edgeWidth);
  edgeWidthRef.current = edgeWidth;

  return useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (evt, gs) => {
        if (!enabledRef.current || globalScrollState.isScrolling) {
          return false;
        }
        const startX = evt.nativeEvent.pageX - gs.dx;
        if (startX < widthRef.current - edgeWidthRef.current) {
          return false;
        }
        return gs.dx < -8 && Math.abs(gs.dx) > Math.abs(gs.dy) * 1.25;
      },
      onPanResponderRelease: (_evt, gs) => {
        if (!enabledRef.current) {
          return;
        }
        if (gs.dx < -14 || (gs.dx < -8 && gs.vx < -0.18)) {
          onOpenRef.current();
        }
      },
    }),
  ).current;
}
