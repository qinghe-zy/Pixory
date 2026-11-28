import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { spacing } from '../design/tokens';

export interface BookmarkRibbonProps {
  visible: boolean;
  /** Default anchors flush to top-left (conflict-free with top-right favorite badge and bottom-left video badge). */
  align?: 'left' | 'right';
  offsetHorizontal?: number;
}

const RIBBON_WIDTH = 14;
const RIBBON_HEIGHT = 24;
// Museum silk-gold accent not represented in the light-paper palette
const RIBBON_GOLD_STROKE = '#B8945A';
const RIBBON_SILK_FILL = 'rgba(20, 22, 26, 0.84)';

/**
 * Curated museum swallowtail silk bookmark ribbon marking the last-viewed artwork
 * without framing or obscuring the image edges.
 */
export const BookmarkRibbon = memo(function BookmarkRibbon({
  visible,
  align = 'left',
  offsetHorizontal = spacing[2],
}: BookmarkRibbonProps) {
  if (!visible) {
    return null;
  }

  return (
    <View
      pointerEvents="none"
      style={[
        styles.container,
        align === 'right' ? { right: offsetHorizontal } : { left: offsetHorizontal },
      ]}
    >
      <Svg height={RIBBON_HEIGHT} viewBox="0 0 14 24" width={RIBBON_WIDTH}>
        {/* Main swallowtail silk ribbon */}
        <Path
          d="M0.5 0 H13.5 V22.4 L7 17.6 L0.5 22.4 Z"
          fill={RIBBON_SILK_FILL}
          stroke={RIBBON_GOLD_STROKE}
          strokeLinejoin="round"
          strokeWidth={0.85}
        />
        {/* Subtle gold bookmark notch accent */}
        <Path d="M4.2 5.2 H9.8" stroke={RIBBON_GOLD_STROKE} strokeLinecap="round" strokeWidth={1.1} />
      </Svg>
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    height: RIBBON_HEIGHT,
    position: 'absolute',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.28,
    shadowRadius: 2,
    top: 0,
    width: RIBBON_WIDTH,
    zIndex: 4,
  },
});
