import { useEffect, useRef, useState, type ReactNode } from 'react';

export interface LazyMountedOverlayProps {
  /** Whether the overlay/modal is currently open. */
  visible: boolean;
  /**
   * Delay (ms) before unmounting children after `visible` flips from `true` to `false`,
   * preserving slide-down/fade-out exit animations while keeping Frame-0 cost at zero.
   */
  unmountDelayMs?: number;
  /** Optional callback invoked once the overlay finishes its exit hold window and unmounts. */
  onCloseComplete?: () => void;
  children: ReactNode;
}

const DEFAULT_UNMOUNT_DELAY_MS = 260;

/**
 * Lazy-mount + exit-preserving wrapper for heavy modals, sheets, and dialogs:
 * - Returns `null` while initially closed (0 hooks / SharedValues / gestures on Frame 0).
 * - Renders immediately on the same frame `visible` becomes `true`.
 * - Keeps children mounted briefly after close so exit animations finish cleanly.
 */
export function LazyMountedOverlay({
  visible,
  unmountDelayMs = DEFAULT_UNMOUNT_DELAY_MS,
  onCloseComplete,
  children,
}: LazyMountedOverlayProps) {
  const [keepMounted, setKeepMounted] = useState(visible);
  const onCloseCompleteRef = useRef(onCloseComplete);
  onCloseCompleteRef.current = onCloseComplete;

  useEffect(() => {
    if (visible) {
      setKeepMounted(true);
      return undefined;
    }
    if (!keepMounted) {
      return undefined;
    }
    if (unmountDelayMs <= 0) {
      setKeepMounted(false);
      onCloseCompleteRef.current?.();
      return undefined;
    }
    const timer = setTimeout(() => {
      setKeepMounted(false);
      onCloseCompleteRef.current?.();
    }, unmountDelayMs);
    return () => clearTimeout(timer);
  }, [keepMounted, unmountDelayMs, visible]);

  if (!visible && !keepMounted) {
    return null;
  }

  return <>{children}</>;
}
