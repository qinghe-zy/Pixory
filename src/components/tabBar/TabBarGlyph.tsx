import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import type { RootTabKey } from '../BottomTabBar';
import {
  INK_DOCK_DUOTONE_FILL_OPACITY,
  INK_DOCK_ICON_GEOMETRIES,
  INK_DOCK_STROKE_WIDTH,
  INK_DOCK_VIEWBOX_SIZE,
} from '../icons/inkDockPaths';

export interface TabBarGlyphProps {
  tab: RootTabKey;
  size?: number;
  inactiveColor: string;
  activeColor: string;
  /** UI-thread continuous emphasis in [0..1]; cross-fades two static SVG layers (Android Fabric safe). */
  emphasisSV?: SharedValue<number>;
  /** Static emphasis fallback when no SharedValue is provided. */
  emphasis?: number;
  /** Optional subtle duotone wash fill inside active state. */
  showDuotoneFill?: boolean;
  strokeWidth?: number;
}

const StaticGlyphSvg = memo(function StaticGlyphSvg({
  tab,
  size,
  color,
  strokeWidth,
  fillOpacity,
}: {
  tab: RootTabKey;
  size: number;
  color: string;
  strokeWidth: number;
  fillOpacity: number;
}) {
  const geo = INK_DOCK_ICON_GEOMETRIES[tab];
  return (
    <Svg
      fill="none"
      height={size}
      viewBox={`0 0 ${INK_DOCK_VIEWBOX_SIZE} ${INK_DOCK_VIEWBOX_SIZE}`}
      width={size}
    >
      {fillOpacity > 0
        ? geo.fillPaths.map((d, idx) => (
            <Path d={d} fill={color} fillOpacity={fillOpacity} key={`fill_${idx}`} />
          ))
        : null}
      <Path
        d={geo.primaryD}
        stroke={color}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={strokeWidth}
      />
      {geo.secondaryD ? (
        <Path
          d={geo.secondaryD}
          stroke={color}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={strokeWidth}
        />
      ) : null}
      {geo.tertiaryD ? (
        <Path
          d={geo.tertiaryD}
          stroke={color}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={strokeWidth}
        />
      ) : null}
      {geo.starD ? <Path d={geo.starD} fill={color} /> : null}
    </Svg>
  );
});

/**
 * Cohesive Pixory 5-tab architectural glyph shared by all bottom tab bar styles.
 * Never animates SVG stroke/fill color strings inside `useAnimatedProps` (Android Fabric guardrail);
 * instead cross-fades two static vector layers on the UI thread via opacity.
 */
export const TabBarGlyph = memo(function TabBarGlyph({
  tab,
  size = 21,
  inactiveColor,
  activeColor,
  emphasisSV,
  emphasis = 0,
  showDuotoneFill = true,
  strokeWidth = INK_DOCK_STROKE_WIDTH,
}: TabBarGlyphProps) {
  const inactiveStyle = useAnimatedStyle(() => {
    const e = emphasisSV ? emphasisSV.value : emphasis;
    return { opacity: Math.max(0, Math.min(1, 1 - e)) };
  });

  const activeStyle = useAnimatedStyle(() => {
    const e = emphasisSV ? emphasisSV.value : emphasis;
    return { opacity: Math.max(0, Math.min(1, e)) };
  });

  return (
    <View pointerEvents="none" style={[styles.host, { width: size, height: size }]}>
      <Animated.View style={[StyleSheet.absoluteFill, inactiveStyle]}>
        <StaticGlyphSvg
          color={inactiveColor}
          fillOpacity={0}
          size={size}
          strokeWidth={strokeWidth}
          tab={tab}
        />
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, activeStyle]}>
        <StaticGlyphSvg
          color={activeColor}
          fillOpacity={showDuotoneFill ? INK_DOCK_DUOTONE_FILL_OPACITY : 0}
          size={size}
          strokeWidth={strokeWidth + 0.15}
          tab={tab}
        />
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  host: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
});
