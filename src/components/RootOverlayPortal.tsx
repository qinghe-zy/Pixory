import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';

type OverlayOptions = {
  interceptBackPress?: boolean;
  onRequestClose?: () => void;
};

type OverlayEntry = {
  id: string;
  order: number;
  sequence: number;
  node: ReactNode;
  interceptBackPress?: boolean;
  onRequestClose?: () => void;
};

type RootOverlayContextValue = {
  entries: OverlayEntry[];
  setOverlay: (id: string, order: number, node: ReactNode | null, options?: OverlayOptions) => void;
};

const RootOverlayContext = createContext<RootOverlayContextValue | null>(null);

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
      const topEntry = current[current.length - 1];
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
        const sequence = existing ? existing.sequence : nextSequenceRef.current++;
        return [
          ...filtered,
          {
            id,
            order,
            sequence,
            node,
            interceptBackPress: options?.interceptBackPress,
            onRequestClose: options?.onRequestClose,
          },
        ].sort((a, b) => a.order - b.order || a.sequence - b.sequence);
      });
    },
    [],
  );

  const value = useMemo(() => ({ entries, setOverlay }), [entries, setOverlay]);

  return <RootOverlayContext.Provider value={value}>{children}</RootOverlayContext.Provider>;
}

/**
 * Renders all active root-level in-window overlays in order.
 */
export function RootOverlayHost() {
  const ctx = useContext(RootOverlayContext);
  if (!ctx || ctx.entries.length === 0) {
    return null;
  }

  return (
    <View pointerEvents="box-none" style={styles.host}>
      {ctx.entries.map((entry) => (
        <View key={entry.id} pointerEvents="box-none" style={StyleSheet.absoluteFill}>
          {entry.node}
        </View>
      ))}
    </View>
  );
}

/**
 * Mounts children into the root in-window overlay host while visible,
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
  const ctx = useContext(RootOverlayContext);
  const id = useId();
  const onRequestCloseRef = useRef(onRequestClose);
  onRequestCloseRef.current = onRequestClose;

  const stableOnRequestClose = useCallback(() => {
    onRequestCloseRef.current?.();
  }, []);

  useEffect(() => {
    if (!ctx) {
      return;
    }
    if (visible) {
      ctx.setOverlay(id, order, children, {
        interceptBackPress,
        onRequestClose: onRequestClose ? stableOnRequestClose : undefined,
      });
    } else {
      ctx.setOverlay(id, order, null);
    }
  }, [children, ctx, id, interceptBackPress, onRequestClose, order, stableOnRequestClose, visible]);

  useEffect(() => {
    if (ctx || !visible || !interceptBackPress) {
      return;
    }
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onRequestCloseRef.current?.();
      return true;
    });
    return () => subscription.remove();
  }, [ctx, interceptBackPress, visible]);

  useEffect(() => {
    return () => {
      ctx?.setOverlay(id, order, null);
    };
  }, [ctx, id, order]);

  if (!visible) {
    return null;
  }

  if (!ctx) {
    return <View style={styles.fallbackHost}>{children}</View>;
  }

  return null;
}

const styles = StyleSheet.create({
  host: {
    ...StyleSheet.absoluteFillObject,
    // Keep portals above root tab bar and route stacks, below PersonalStealthCurtain (zIndex 999).
    zIndex: 500,
  },
  fallbackHost: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 500,
  },
});
