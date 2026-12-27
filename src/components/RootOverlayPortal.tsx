import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { BackHandler, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { setViewerShellOrigin } from '../navigation/galleryHeroCoordinator';

type OverlayOptions = {
  interceptBackPress?: boolean;
  onRequestClose?: () => void;
  suspended?: boolean;
  scope?: string;
};

type OverlayEntry = {
  id: string;
  order: number;
  sequence: number;
  node: ReactNode;
  scope: string;
  interceptBackPress?: boolean;
  onRequestClose?: () => void;
  suspended?: boolean;
};

type RootOverlayActionsContextValue = {
  setOverlay: (id: string, order: number, node: ReactNode | null, options?: OverlayOptions) => void;
};

const RootOverlayEntriesContext = createContext<OverlayEntry[] | null>(null);
const RootOverlayActionsContext = createContext<RootOverlayActionsContextValue | null>(null);
const RouteFocusContext = createContext<boolean>(true);
const OverlayScopeContext = createContext<string>('global');

/**
 * Provides route-level focus state (and optional scoped overlay host key) so overlays
 * owned by backgrounded routes stay physically layered beneath pushed routes without
 * unmounting or flashing the underlying screen during dismiss transitions.
 */
export function RouteFocusProvider({
  children,
  focused,
  overlayScope,
}: {
  children: ReactNode;
  focused: boolean;
  overlayScope?: string;
}) {
  const content = (
    <RouteFocusContext.Provider value={focused}>{children}</RouteFocusContext.Provider>
  );
  if (overlayScope) {
    return (
      <OverlayScopeContext.Provider value={overlayScope}>{content}</OverlayScopeContext.Provider>
    );
  }
  return content;
}

/**
 * Returns whether the enclosing route is currently the topmost active route.
 * Defaults to true for global overlays mounted outside a route stack.
 */
export function useRouteFocus(): boolean {
  return useContext(RouteFocusContext);
}

/**
 * Invokes `onResume` when the enclosing route transitions from backgrounded (`false`)
 * back to focused (`true`) while `enabled` is true.
 * When `getVersion` is provided, snapshots the version when losing focus and skips
 * `onResume` if the version did not change while backgrounded.
 */
export function useOnRouteResume(
  enabled: boolean,
  onResume: () => void,
  getVersion?: () => number,
): void {
  const isFocused = useRouteFocus();
  const prevFocusedRef = useRef(isFocused);
  const leftVersionRef = useRef<number | null>(null);
  const onResumeRef = useRef(onResume);
  onResumeRef.current = onResume;
  const getVersionRef = useRef(getVersion);
  getVersionRef.current = getVersion;

  useEffect(() => {
    const wasFocused = prevFocusedRef.current;
    prevFocusedRef.current = isFocused;
    if (wasFocused && !isFocused) {
      leftVersionRef.current = getVersionRef.current ? getVersionRef.current() : null;
      return;
    }
    if (enabled && !wasFocused && isFocused) {
      if (getVersionRef.current && leftVersionRef.current !== null) {
        const currentVersion = getVersionRef.current();
        if (currentVersion === leftVersionRef.current) {
          return;
        }
      }
      onResumeRef.current();
    }
  }, [enabled, isFocused]);
}

/**
 * Provides an in-window overlay registry above root tabs/footers and below
 * PersonalStealthCurtain, avoiding Android Modal Dialog focus loss.
 * Maintains monotonic open ordering and LIFO hardware-back handling.
 */
export function RootOverlayProvider({ children }: { children: ReactNode }) {
  const [entries, setEntries] = useState<OverlayEntry[]>([]);
  const nextSequenceRef = useRef(1);
  const entriesRef = useRef<OverlayEntry[]>([]);
  entriesRef.current = entries;

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      const current = entriesRef.current;
      if (current.length === 0) {
        return false;
      }
      let topEntry: OverlayEntry | undefined;
      for (let i = current.length - 1; i >= 0; i -= 1) {
        if (!current[i]?.suspended) {
          topEntry = current[i];
          break;
        }
      }
      if (!topEntry?.interceptBackPress) {
        return false;
      }
      topEntry.onRequestClose?.();
      return true;
    });
    return () => subscription.remove();
  }, []);

  const setOverlay = useCallback(
    (id: string, order: number, node: ReactNode | null, options?: OverlayOptions) => {
      setEntries((current) => {
        const existing = current.find((entry) => entry.id === id);
        const filtered = current.filter((entry) => entry.id !== id);
        if (node == null) {
          return filtered.length === current.length ? current : filtered;
        }
        const nextInterceptBackPress = options?.interceptBackPress;
        const nextOnRequestClose = options?.onRequestClose;
        const nextSuspended = Boolean(options?.suspended);
        const nextScope = options?.scope ?? 'global';
        if (
          existing &&
          existing.order === order &&
          existing.node === node &&
          existing.scope === nextScope &&
          existing.interceptBackPress === nextInterceptBackPress &&
          existing.onRequestClose === nextOnRequestClose &&
          Boolean(existing.suspended) === nextSuspended
        ) {
          return current;
        }
        const sequence = existing ? existing.sequence : nextSequenceRef.current++;
        return [
          ...filtered,
          {
            id,
            order,
            sequence,
            node,
            scope: nextScope,
            interceptBackPress: nextInterceptBackPress,
            onRequestClose: nextOnRequestClose,
            suspended: nextSuspended,
          },
        ].sort((a, b) => a.order - b.order || a.sequence - b.sequence);
      });
    },
    [],
  );

  const actionsValue = useMemo(() => ({ setOverlay }), [setOverlay]);

  return (
    <RootOverlayActionsContext.Provider value={actionsValue}>
      <RootOverlayEntriesContext.Provider value={entries}>{children}</RootOverlayEntriesContext.Provider>
    </RootOverlayActionsContext.Provider>
  );
}

/**
 * Renders active in-window overlays belonging to `scope` (default `'global'`).
 * Scoped route hosts (`scope !== 'global'`) sit physically inside their owning route layer
 * beneath pushed routes, so suspended overlays keep `opacity: 1` (zero flash-through on dismiss)
 * while disabling touch, accessibility, and BackHandler.
 */
export function RootOverlayHost({
  scope = 'global',
  style,
  measureOrigin = false,
}: {
  scope?: string;
  style?: StyleProp<ViewStyle>;
  measureOrigin?: boolean;
} = {}) {
  const entries = useContext(RootOverlayEntriesContext);
  const originProbeRef = useRef<View | null>(null);
  const handleOriginProbeLayout = useCallback(() => {
    originProbeRef.current?.measureInWindow((wx, wy) => {
      if (Number.isFinite(wx) && Number.isFinite(wy)) {
        setViewerShellOrigin(wx, wy);
      }
    });
  }, []);

  const scopedEntries = useMemo(
    () => (entries ? entries.filter((entry) => entry.scope === scope) : []),
    [entries, scope],
  );
  const isScopedRouteHost = scope !== 'global';

  if (scopedEntries.length === 0) {
    if (!measureOrigin) {
      return null;
    }
    return (
      <View
        collapsable={false}
        onLayout={handleOriginProbeLayout}
        pointerEvents="none"
        ref={originProbeRef}
        style={styles.originProbe}
      />
    );
  }

  return (
    <View
      collapsable={false}
      onLayout={measureOrigin ? handleOriginProbeLayout : undefined}
      pointerEvents="box-none"
      ref={measureOrigin ? originProbeRef : undefined}
      style={[isScopedRouteHost ? styles.scopedHost : styles.host, style]}
    >
      {scopedEntries.map((entry) => {
        const shouldHideVisually = Boolean(entry.suspended) && !isScopedRouteHost;
        return (
          <View
            collapsable={false}
            importantForAccessibility={entry.suspended ? 'no-hide-descendants' : 'auto'}
            key={entry.id}
            pointerEvents={entry.suspended ? 'none' : 'box-none'}
            style={[StyleSheet.absoluteFill, shouldHideVisually && styles.suspendedEntry]}
          >
            {entry.node}
          </View>
        );
      })}
    </View>
  );
}

/**
 * Mounts children into the enclosing route's (or global) in-window overlay host while visible,
 * falling back to inline rendering if no RootOverlayProvider is present.
 */
export function RootOverlayPortal({
  children,
  interceptBackPress = false,
  onRequestClose,
  order = 0,
  visible,
}: {
  children: ReactNode;
  interceptBackPress?: boolean;
  onRequestClose?: () => void;
  order?: number;
  visible: boolean;
}) {
  const actionsCtx = useContext(RootOverlayActionsContext);
  const isRouteFocused = useRouteFocus();
  const overlayScope = useContext(OverlayScopeContext);
  const suspended = visible && !isRouteFocused;
  const id = useId();
  const onRequestCloseRef = useRef(onRequestClose);
  onRequestCloseRef.current = onRequestClose;

  const stableOnRequestClose = useCallback(() => {
    onRequestCloseRef.current?.();
  }, []);

  // Sync overlay props without returning a teardown cleanup here so parent re-renders
  // never destroy and remount live modal subtrees (preserving scroll and selection state).
  useLayoutEffect(() => {
    if (!actionsCtx) {
      return;
    }
    if (visible) {
      actionsCtx.setOverlay(id, order, children, {
        interceptBackPress,
        onRequestClose: onRequestClose ? stableOnRequestClose : undefined,
        scope: overlayScope,
        suspended,
      });
    } else {
      actionsCtx.setOverlay(id, order, null);
    }
  }, [actionsCtx, children, id, interceptBackPress, onRequestClose, order, overlayScope, stableOnRequestClose, suspended, visible]);

  // Dedicated unmount / id-change cleanup commits synchronously before paint.
  useLayoutEffect(() => {
    return () => {
      actionsCtx?.setOverlay(id, 0, null);
    };
  }, [actionsCtx, id]);

  useEffect(() => {
    if (actionsCtx || !visible || !interceptBackPress || suspended) {
      return;
    }
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onRequestCloseRef.current?.();
      return true;
    });
    return () => subscription.remove();
  }, [actionsCtx, interceptBackPress, suspended, visible]);

  if (!visible) {
    return null;
  }

  if (!actionsCtx) {
    return (
      <View
        importantForAccessibility={suspended ? 'no-hide-descendants' : 'auto'}
        pointerEvents={suspended ? 'none' : 'box-none'}
        style={[styles.fallbackHost, suspended && styles.suspendedEntry]}
      >
        {children}
      </View>
    );
  }

  return null;
}

const styles = StyleSheet.create({
  host: {
    ...StyleSheet.absoluteFillObject,
    // Keep global portals above root tab bar and route stacks, below PersonalStealthCurtain (zIndex 999).
    zIndex: 500,
  },
  scopedHost: {
    ...StyleSheet.absoluteFillObject,
    // Sit above screen-internal sticky headers (e.g. SettingsTopBar zIndex: 20) while remaining scoped inside the route wrapper
    zIndex: 500,
  },
  originProbe: {
    ...StyleSheet.absoluteFillObject,
    opacity: 0,
    zIndex: -1,
  },
  fallbackHost: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 500,
  },
  suspendedEntry: {
    // Keep subtree mounted without display:'none' so Android Fabric preserves FlatList scroll offsets.
    opacity: 0,
    zIndex: -1,
  },
});
