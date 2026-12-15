import { useRef } from 'react';
import { Platform, StatusBar, useWindowDimensions } from 'react-native';
import { initialWindowMetrics, useSafeAreaInsets } from 'react-native-safe-area-context';

let latchedPortraitTopInset =
  Math.max(
    Platform.OS === 'android' ? StatusBar.currentHeight ?? 0 : 0,
    initialWindowMetrics?.insets.top ?? 0,
  );

let latchedPortraitBottomInset = initialWindowMetrics?.insets.bottom ?? 0;

/**
 * Returns a stable top safe-area inset that ignores transient `insets.top === 0` drops
 * when a stacked full-screen overlay (such as ImageViewerScreen's hidden StatusBar) hides
 * the system status bar while portrait gallery routes remain mounted underneath.
 */
export function useStableTopInset(): number {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const isPortrait = height >= width || width <= 0;
  const androidStatusBarHeight = Platform.OS === 'android' ? StatusBar.currentHeight ?? 0 : 0;
  const liveTop = Math.max(androidStatusBarHeight, insets.top);
  const latchedRef = useRef<number>(Math.max(latchedPortraitTopInset, liveTop));

  if (isPortrait) {
    if (insets.top > 0) {
      latchedRef.current = liveTop;
      latchedPortraitTopInset = liveTop;
      return liveTop;
    }
    if (latchedRef.current > 0 || latchedPortraitTopInset > 0) {
      return Math.max(latchedRef.current, latchedPortraitTopInset, liveTop);
    }
  }

  return liveTop;
}

/**
 * Returns a stable bottom safe-area inset that ignores transient `insets.bottom === 0` drops
 * when system bars animate or hide under stacked overlays while portrait galleries stay mounted.
 */
export function useStableBottomInset(): number {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const isPortrait = height >= width || width <= 0;
  const latchedRef = useRef<number>(Math.max(latchedPortraitBottomInset, insets.bottom));

  if (isPortrait) {
    if (insets.bottom > 0) {
      latchedRef.current = insets.bottom;
      latchedPortraitBottomInset = insets.bottom;
      return insets.bottom;
    }
    if (latchedRef.current > 0 || latchedPortraitBottomInset > 0) {
      return Math.max(latchedRef.current, latchedPortraitBottomInset);
    }
  }

  return insets.bottom;
}
