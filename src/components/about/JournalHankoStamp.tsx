import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, G, Line, Path, Rect } from 'react-native-svg';

import type { JournalAchievementCategory } from '../../services/journalAchievementDefinitions';
import { resolveDeterministicStampAngle } from './aboutJournalHelpers';

interface JournalHankoStampProps {
  achievementId: string;
  category: JournalAchievementCategory;
  stamped: boolean;
  justStamped?: boolean;
  size?: number;
  inkColor: string;
  paperColor: string;
  unreadStrokeColor: string;
  muted?: boolean;
}

/**
 * Refined geometric archival emblem seal for the keepsake ticket 5-chapter matrix:
 * - Pure `react-native-svg` minimal botanical/architectural line motifs (no crude CJK text boxes).
 * - Crisp 1.15px geometric strokes inside a delicate circular archival ring.
 * - Zero bitmap imports and zero multi-Canvas Skia overhead.
 */
export const JournalHankoStamp = memo(function JournalHankoStamp({
  achievementId,
  category,
  stamped,
  size = 21,
  inkColor,
  unreadStrokeColor,
  muted = false,
}: JournalHankoStampProps) {
  const angle = useMemo(() => resolveDeterministicStampAngle(achievementId), [achievementId]);
  const strokeColor = stamped ? inkColor : unreadStrokeColor;
  const motifOpacity = stamped ? (muted ? 0.72 : 0.92) : 0.34;

  const renderCategoryEmblem = () => {
    switch (category) {
      case 'journey':
        // Rising horizon sun & single trail line
        return (
          <G stroke={strokeColor} strokeLinecap="round" strokeWidth={1.15}>
            <Line x1={5.5} x2={15.5} y1={13.2} y2={13.2} />
            <Path d="M 7.3 13.2 A 3.2 3.2 0 0 1 13.7 13.2" fill="none" />
            <Line x1={10.5} x2={10.5} y1={6.6} y2={8.1} />
          </G>
        );
      case 'connection':
        // Interlocking concentric resonance rings
        return (
          <G fill="none" stroke={strokeColor} strokeWidth={1.1}>
            <Circle cx={8.8} cy={10.5} r={3.2} />
            <Circle cx={12.2} cy={10.5} r={3.2} />
          </G>
        );
      case 'time':
        // Minimalist sundial / hourglass geometry
        return (
          <G fill="none" stroke={strokeColor} strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.1}>
            <Path d="M 7.2 6.8 L 13.8 6.8 L 10.5 10.5 L 13.8 14.2 L 7.2 14.2 L 10.5 10.5 Z" />
          </G>
        );
      case 'world':
        // Layered architectural folio planes
        return (
          <G fill="none" stroke={strokeColor} strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.1}>
            <Rect height={7.2} rx={1} width={7.2} x={6.2} y={7.6} />
            <Path d="M 8.6 7.6 L 8.6 6.1 L 14.8 6.1 L 14.8 12.3 L 13.4 12.3" />
          </G>
        );
      case 'organize':
      default:
        // Four-point optical aperture / light frame
        return (
          <G fill="none" stroke={strokeColor} strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.1}>
            <Path d="M 10.5 6.2 L 14.8 10.5 L 10.5 14.8 L 6.2 10.5 Z" />
            <Circle cx={10.5} cy={10.5} fill={strokeColor} r={1.1} />
          </G>
        );
    }
  };

  return (
    <View
      style={[
        styles.host,
        {
          height: size,
          opacity: motifOpacity,
          transform: stamped ? [{ rotateZ: `${angle}deg` }] : undefined,
          width: size,
        },
      ]}
    >
      <Svg height={size} viewBox="0 0 21 21" width={size}>
        <Circle
          cx={10.5}
          cy={10.5}
          fill="none"
          r={9.1}
          stroke={strokeColor}
          strokeDasharray={stamped ? undefined : '2.2 2.2'}
          strokeWidth={stamped ? 1.05 : 0.85}
        />
        {renderCategoryEmblem()}
      </Svg>
    </View>
  );
});

const styles = StyleSheet.create({
  host: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
