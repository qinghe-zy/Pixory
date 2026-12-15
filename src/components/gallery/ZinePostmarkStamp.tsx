import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line } from 'react-native-svg';

import { typography } from '../../design/tokens';

export interface ZinePostmarkStampProps {
  ipName: string;
  dateCode: string;
  inkColor: string;
  size?: number;
}

/**
 * Pure-vector museum archival postmark stamp for Zine postcard back face.
 * Renders crisp double hairline rings + horizontal date cancel rules + IP monogram,
 * rotated gently (-12deg) to evoke hand-stamped exhibition mail.
 */
export const ZinePostmarkStamp = memo(function ZinePostmarkStamp({
  ipName,
  dateCode,
  inkColor,
  size = 56,
}: ZinePostmarkStampProps) {
  const half = size / 2;
  const k = size / 56;
  const ruleInset = Math.max(4, Math.round(7 * k));
  const ruleBand = Math.max(4, Math.round(7 * k));
  const monogram =
    ipName
      .trim()
      .replace(/^[#\s]+/, '')
      .slice(0, 4)
      .toUpperCase() || 'PIX';
  const shortDate = dateCode.replace(/^20/, '');

  return (
    <View
      pointerEvents="none"
      style={[
        styles.root,
        {
          height: size,
          opacity: 0.62,
          transform: [{ rotate: '-11deg' }],
          width: size,
        },
      ]}
    >
      <Svg height={size} viewBox={`0 0 ${size} ${size}`} width={size}>
        <Circle
          cx={half}
          cy={half}
          fill="none"
          r={Math.max(4, half - 1.5 * k)}
          stroke={inkColor}
          strokeWidth={Math.max(0.8, 1.1 * k)}
        />
        <Circle
          cx={half}
          cy={half}
          fill="none"
          r={Math.max(3, half - 4.5 * k)}
          stroke={inkColor}
          strokeDasharray={`${(2.5 * k).toFixed(1)} ${(2 * k).toFixed(1)}`}
          strokeWidth={Math.max(0.5, 0.65 * k)}
        />
        <Line
          stroke={inkColor}
          strokeWidth={Math.max(0.5, 0.75 * k)}
          x1={ruleInset}
          x2={size - ruleInset}
          y1={half - ruleBand}
          y2={half - ruleBand}
        />
        <Line
          stroke={inkColor}
          strokeWidth={Math.max(0.5, 0.75 * k)}
          x1={ruleInset}
          x2={size - ruleInset}
          y1={half + ruleBand}
          y2={half + ruleBand}
        />
      </Svg>

      <View style={[styles.textOverlay, { paddingVertical: Math.max(3, Math.round(7 * k)) }]}>
        <Text
          numberOfLines={1}
          style={[
            styles.arcTop,
            { color: inkColor, fontSize: Math.max(4.5, 6.5 * k), letterSpacing: 1.2 * k },
          ]}
        >
          PIXORY
        </Text>
        <Text
          numberOfLines={1}
          style={[
            styles.dateCenter,
            { color: inkColor, fontSize: Math.max(5, 7.5 * k), letterSpacing: 0.4 * k },
          ]}
        >
          {shortDate}
        </Text>
        <Text
          numberOfLines={1}
          style={[
            styles.arcBottom,
            { color: inkColor, fontSize: Math.max(4.5, 6.5 * k), letterSpacing: 0.9 * k },
          ]}
        >
          {monogram}
        </Text>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  root: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  textOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 7,
  },
  arcTop: {
    fontFamily: typography.family.numeric,
    fontSize: 6.5,
    includeFontPadding: false,
    letterSpacing: 1.2,
  },
  dateCenter: {
    fontFamily: typography.family.numeric,
    fontSize: 7.5,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    letterSpacing: 0.4,
  },
  arcBottom: {
    fontFamily: typography.family.numeric,
    fontSize: 6.5,
    includeFontPadding: false,
    letterSpacing: 0.9,
  },
});
