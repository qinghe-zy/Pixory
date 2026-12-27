import { memo } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';

import { colors } from '../../design/tokens';
import { aiLightColors } from '../ai/aiLightTheme';

export type CompanionPlaceholderTone = 'paper' | 'brand' | 'dark' | 'soft' | 'emerald' | 'slate';

export interface CompanionAvatarPlaceholderProps {
  /** 'companion' for AI role/companion avatars; 'user' for user message bubbles. */
  kind?: 'companion' | 'user';
  /** Deterministic seed (roleCardId / threadId / name) for subtle motif variety. */
  seed?: string | number;
  /** Visual tone harmonized with the host surface. */
  tone?: CompanionPlaceholderTone;
  /** Render full editorial portrait-frame composition for tall role cards / hero posters. */
  poster?: boolean;
  /** Explicit icon glyph scale (auto-chosen when omitted). */
  iconSize?: number;
  style?: StyleProp<ViewStyle>;
}

function hashSeed(input: string | number | undefined): number {
  if (typeof input === 'number' && Number.isFinite(input)) {
    return Math.abs(Math.trunc(input));
  }
  const str = String(input ?? '0');
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const TONE_PALETTE: Record<
  CompanionPlaceholderTone,
  { bg: string; stroke: string; strokeSoft: string; fillSoft: string }
> = {
  paper: {
    bg: colors.list.paperStamp,
    stroke: 'rgba(24, 24, 27, 0.50)',
    strokeSoft: 'rgba(24, 24, 27, 0.20)',
    fillSoft: 'rgba(24, 24, 27, 0.05)',
  },
  brand: {
    bg: aiLightColors.primarySoft,
    stroke: aiLightColors.primaryText,
    strokeSoft: 'rgba(47, 111, 202, 0.28)',
    fillSoft: 'rgba(91, 156, 246, 0.12)',
  },
  dark: {
    bg: '#1D1D2C',
    stroke: 'rgba(199, 210, 254, 0.72)',
    strokeSoft: 'rgba(147, 197, 253, 0.26)',
    fillSoft: 'rgba(147, 197, 253, 0.08)',
  },
  soft: {
    bg: '#E8ECEF',
    stroke: '#475569',
    strokeSoft: 'rgba(71, 85, 105, 0.28)',
    fillSoft: 'rgba(71, 85, 105, 0.08)',
  },
  emerald: {
    bg: '#E6F2EE',
    stroke: '#1F6B56',
    strokeSoft: 'rgba(31, 107, 86, 0.28)',
    fillSoft: 'rgba(31, 107, 86, 0.08)',
  },
  slate: {
    bg: '#E6EDF5',
    stroke: '#3B597A',
    strokeSoft: 'rgba(59, 89, 122, 0.28)',
    fillSoft: 'rgba(59, 89, 122, 0.08)',
  },
};

/**
 * Zero-text visual placeholder for companion/role avatars, role posters, and user chat avatars.
 * Uses fine-line architectural portrait frames & minimalist bust silhouettes — never text initials.
 */
export const CompanionAvatarPlaceholder = memo(function CompanionAvatarPlaceholder({
  kind = 'companion',
  seed,
  tone = 'paper',
  poster = false,
  iconSize,
  style,
}: CompanionAvatarPlaceholderProps) {
  const palette = TONE_PALETTE[tone];
  const variant = hashSeed(seed) % 4;

  if (poster) {
    return (
      <View pointerEvents="none" style={[styles.fill, { backgroundColor: palette.bg }, style]}>
        <Svg height={116} viewBox="0 0 96 116" width={96}>
          {/* Editorial portrait frame */}
          <Rect
            fill={palette.fillSoft}
            height={88}
            rx={4}
            stroke={palette.strokeSoft}
            strokeWidth={1}
            width={68}
            x={14}
            y={14}
          />
          {/* Subtle inner cameo / mat arch */}
          {variant % 2 === 0 ? (
            <Path
              d="M24 88 L24 44 A24 24 0 0 1 72 44 L72 88 Z"
              fill="none"
              stroke={palette.strokeSoft}
              strokeWidth={0.95}
            />
          ) : (
            <Rect
              fill="none"
              height={68}
              rx={2}
              stroke={palette.strokeSoft}
              strokeWidth={0.9}
              width={52}
              x={22}
              y={24}
            />
          )}
          {/* Minimalist companion bust contour */}
          <Circle cx={48} cy={47} fill="none" r={10.5} stroke={palette.stroke} strokeWidth={1.35} />
          <Path
            d="M31 79 C32.5 67, 40 62.5, 48 62.5 C56 62.5, 63.5 67, 65 79"
            fill="none"
            stroke={palette.stroke}
            strokeLinecap="round"
            strokeWidth={1.35}
          />
          <Line stroke={palette.strokeSoft} strokeLinecap="round" strokeWidth={0.95} x1={34} x2={62} y1={93} y2={93} />
        </Svg>
      </View>
    );
  }

  const glyphSize = iconSize ?? 22;

  if (kind === 'user') {
    return (
      <View pointerEvents="none" style={[styles.fill, { backgroundColor: palette.bg }, style]}>
        <Svg height={glyphSize} viewBox="0 0 24 24" width={glyphSize}>
          <Circle cx={12} cy={8.6} fill="none" r={3.6} stroke={palette.stroke} strokeWidth={1.55} />
          <Path
            d="M5.5 19.2 C6.5 15.6, 9 14.1, 12 14.1 C15 14.1, 17.5 15.6, 18.5 19.2"
            fill="none"
            stroke={palette.stroke}
            strokeLinecap="round"
            strokeWidth={1.55}
          />
        </Svg>
      </View>
    );
  }

  return (
    <View pointerEvents="none" style={[styles.fill, { backgroundColor: palette.bg }, style]}>
      <Svg height={glyphSize} viewBox="0 0 28 28" width={glyphSize}>
        {/* Subtle studio frame accent varied by seed */}
        {variant === 0 ? (
          <Circle cx={14} cy={14} fill="none" r={10.5} stroke={palette.strokeSoft} strokeDasharray="2 2" strokeWidth={0.9} />
        ) : variant === 1 ? (
          <Rect fill="none" height={20} rx={4} stroke={palette.strokeSoft} strokeWidth={0.9} width={20} x={4} y={4} />
        ) : variant === 2 ? (
          <Path d="M7 22 L7 12 A7 7 0 0 1 21 12 L21 22" fill="none" stroke={palette.strokeSoft} strokeWidth={0.95} />
        ) : (
          <>
            <Path d="M5 9 L5 6 L8 6" fill="none" stroke={palette.strokeSoft} strokeLinecap="round" strokeWidth={0.95} />
            <Path d="M23 19 L23 22 L20 22" fill="none" stroke={palette.strokeSoft} strokeLinecap="round" strokeWidth={0.95} />
          </>
        )}
        <Circle cx={14} cy={11} fill="none" r={3.6} stroke={palette.stroke} strokeWidth={1.4} />
        <Path
          d="M8.2 21.2 C9.2 17.8, 11.4 16.5, 14 16.5 C16.6 16.5, 18.8 17.8, 19.8 21.2"
          fill="none"
          stroke={palette.stroke}
          strokeLinecap="round"
          strokeWidth={1.4}
        />
      </Svg>
    </View>
  );
});

const styles = StyleSheet.create({
  fill: {
    alignItems: 'center',
    flex: 1,
    height: '100%',
    justifyContent: 'center',
    overflow: 'hidden',
    width: '100%',
  },
});
