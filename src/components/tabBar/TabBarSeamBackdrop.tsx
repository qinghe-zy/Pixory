import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { spacing } from '../../design/tokens';
import { hexToRgba } from '../../services/imagePaletteService';
import {
  resolveFloatingBottomBarMetrics,
  type BottomTabBarSurfaceTone,
} from '../BottomTabBar';

export interface TabBarSeamBackdropProps {
  surfaceTone?: BottomTabBarSurfaceTone;
  fadeMaskColor?: string;
  isPreview?: boolean;
  extraHeight?: number;
  /** `docked-edge` snaps full-width straight to bottom: 0 with zero side margins or floating gap. */
  layoutMode?: 'floating' | 'docked-edge';
  children: ReactNode;
}

/**
 * Shared bottom tab bar footer container supporting both floating docks (with bottom-half fade scrim)
 * and full-width bottom-docked edge bars (`02` index tabs, `05` fluid horizon).
 */
export function TabBarSeamBackdrop({
  surfaceTone = 'default',
  fadeMaskColor,
  isPreview = false,
  extraHeight = 0,
  layoutMode = 'floating',
  children,
}: TabBarSeamBackdropProps) {
  const insets = useSafeAreaInsets();
  const isDocked = layoutMode === 'docked-edge';
  const isTransparent = surfaceTone === 'transparent';
  const hasFadeMask = !isDocked && !isPreview && isTransparent && Boolean(fadeMaskColor);
  const metrics = resolveFloatingBottomBarMetrics(isPreview ? 0 : insets.bottom);
  const bottomSeamMaskHeight =
    metrics.dockBottomPadding + Math.round((metrics.barHeight + extraHeight) * 0.5);

  if (isDocked) {
    return (
      <View pointerEvents="box-none" style={styles.rootHost}>
        {children}
      </View>
    );
  }

  return (
    <View pointerEvents="box-none" style={styles.rootHost}>
      {hasFadeMask && fadeMaskColor ? (
        <LinearGradient
          colors={[
            hexToRgba(fadeMaskColor, 0),
            hexToRgba(fadeMaskColor, 0.92),
            hexToRgba(fadeMaskColor, 1),
          ]}
          locations={[0, 0.52, 1]}
          pointerEvents="none"
          style={[styles.bottomSeamMask, { height: bottomSeamMaskHeight }]}
        />
      ) : null}

      <View
        pointerEvents="box-none"
        style={[
          styles.wrap,
          isTransparent && styles.wrapTransparent,
          {
            paddingBottom: isPreview ? 4 : metrics.dockBottomPadding,
            paddingHorizontal: isPreview ? 0 : metrics.horizontalMargin,
          },
        ]}
      >
        {!isPreview && isTransparent && !hasFadeMask ? (
          <LinearGradient
            colors={['rgba(12, 16, 24, 0)', 'rgba(12, 16, 24, 0.14)']}
            locations={[0, 1]}
            pointerEvents="none"
            style={[styles.bottomSeamMask, { height: bottomSeamMaskHeight }]}
          />
        ) : null}
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  rootHost: {
    backgroundColor: 'transparent',
    position: 'relative',
  },
  bottomSeamMask: {
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
  },
  wrap: {
    backgroundColor: 'transparent',
    paddingTop: spacing[1],
  },
  wrapTransparent: {
    backgroundColor: 'transparent',
    borderTopWidth: 0,
  },
});
