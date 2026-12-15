/**
 * Pure state-transition and scheduling rules for Zine auto-advance timer (WP2).
 * Zero React Native imports so Node unit tests can import directly.
 */

export const ZINE_AUTOPLAY_INTERVALS = [1, 3, 5, 8] as const;

export type ZineAutoPlayIntervalSec = (typeof ZINE_AUTOPLAY_INTERVALS)[number];

export const ZINE_AUTOPLAY_DEFAULT_S: ZineAutoPlayIntervalSec = 3;

export const ZINE_IMAGE_READY_FALLBACK_MS = 600;

export const ZINE_CHROME_AUTOHIDE_MS = 2500;

export interface ZineAutoPlayPauseState {
  visible: boolean;
  isLoading: boolean;
  isPageFlipped: boolean;
  isFocusedImageOpen: boolean;
  isExportModalOpen: boolean;
  isAppActive: boolean;
  isRouteFocused: boolean;
  isGestureActive: boolean;
  isPopoverOpen: boolean;
  isPageTurnAnimating: boolean;
}

export type ZineAutoPlayStep =
  | { action: 'advance'; nextIndex: number }
  | { action: 'stop' };

/**
 * Normalizes any persisted/external interval value into one of `[1, 3, 5, 8]`.
 */
export function normalizeZineAutoPlayInterval(raw: unknown): ZineAutoPlayIntervalSec {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    for (const candidate of ZINE_AUTOPLAY_INTERVALS) {
      if (raw === candidate) {
        return candidate;
      }
    }
  }
  return ZINE_AUTOPLAY_DEFAULT_S;
}

/**
 * Resolves the next auto-advance action when the countdown finishes on `currentIndex`.
 * Stops cleanly at the final page (`colophon-end`) instead of looping back to cover.
 */
export function resolveNextAutoPlayStep(
  currentIndex: number,
  pageCount: number,
): ZineAutoPlayStep {
  if (pageCount <= 1 || currentIndex < 0 || currentIndex >= pageCount - 1) {
    return { action: 'stop' };
  }
  return {
    action: 'advance',
    nextIndex: currentIndex + 1,
  };
}

/**
 * Returns true whenever any modal, gesture, flip/focus mode, backgrounding,
 * route suspension, or active page-turn spring requires pausing auto-advance.
 */
export function shouldPauseAutoPlay(state: ZineAutoPlayPauseState): boolean {
  return (
    !state.visible ||
    state.isLoading ||
    state.isPageFlipped ||
    state.isFocusedImageOpen ||
    state.isExportModalOpen ||
    !state.isAppActive ||
    !state.isRouteFocused ||
    state.isGestureActive ||
    state.isPopoverOpen ||
    state.isPageTurnAnimating
  );
}
