import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';

import { colors } from '../../design/tokens';

export type UnprintedPlateTone = 'paper' | 'glass' | 'subtle';

export interface UnprintedPlatePlaceholderProps {
  /** Deterministic seed (IP id or name) to vary architectural frame motifs across empty cards. */
  variantSeed?: string | number;
  /** Legacy prop preserved for API compatibility — never rendered as text. */
  label?: string;
  /** Compact mode for 2-column 4:5 folio cards or grid tiles. */
  compact?: boolean;
  /** Micro mode for small 36-56dp thumbnails (drawer, trash, import picker). */
  micro?: boolean;
  /** Visual surface tone: warm cotton paper (default), translucent glass (detail hero), or subtle slate. */
  tone?: UnprintedPlateTone;
  /** Legacy prop preserved for API compatibility. */
  showPlateCode?: boolean;
}

const CROP_MARK_SIZE = 6;
const CROP_MARK_STROKE = 0.8;
const CROP_MARK_COLOR = 'rgba(24, 24, 27, 0.22)';
const CROP_MARK_INSET = 10;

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

/**
 * Editorial empty-frame proof-plate placeholder (无文字精致空画框占位):
 * - Zero text/initials/monograms.
 * - Warm cotton paper (or darkroom glass) + 4 crisp 6dp printer's crop marks +
 *   5 zine-inspired architectural empty-frame SVG motifs deterministically assigned per IP.
 */
export const UnprintedPlatePlaceholder = memo(function UnprintedPlatePlaceholder({
  variantSeed,
  label,
  compact = false,
  micro = false,
  tone = 'paper',
}: UnprintedPlatePlaceholderProps) {
  const variant = hashSeed(variantSeed ?? label) % 5;

  const isGlass = tone === 'glass';
  const canvasBg = isGlass
    ? 'rgba(18, 22, 30, 0.30)'
    : tone === 'subtle'
      ? '#EFECE6'
      : colors.list.paperPlate;
  const cropColor = isGlass ? 'rgba(255, 255, 255, 0.28)' : CROP_MARK_COLOR;
  const strokePrimary = isGlass ? 'rgba(255, 255, 255, 0.48)' : 'rgba(24, 24, 27, 0.28)';
  const strokeSoft = isGlass ? 'rgba(255, 255, 255, 0.22)' : 'rgba(24, 24, 27, 0.14)';
  const fillSoft = isGlass ? 'rgba(255, 255, 255, 0.08)' : 'rgba(24, 24, 27, 0.035)';
  const fillMat = isGlass ? 'rgba(255, 255, 255, 0.045)' : 'rgba(255, 255, 255, 0.46)';

  if (micro) {
    return (
      <View pointerEvents="none" style={[styles.plateCanvas, { backgroundColor: canvasBg }]}>
        <Svg height={24} viewBox="0 0 28 28" width={24}>
          <Rect fill={fillMat} height={20} rx={2} stroke={strokePrimary} strokeWidth={1.1} width={20} x={4} y={4} />
          <Rect fill={fillSoft} height={11} rx={1} stroke={strokeSoft} strokeWidth={0.9} width={12} x={8} y={7.5} />
          <Line stroke={strokeSoft} strokeLinecap="round" strokeWidth={0.9} x1={9.5} x2={18.5} y1={21} y2={21} />
        </Svg>
      </View>
    );
  }

  const svgWidth = compact ? 76 : 108;
  const svgHeight = compact ? 64 : 78;

  return (
    <View pointerEvents="none" style={[styles.plateCanvas, { backgroundColor: canvasBg }]}>
      {/* Four corner printer's crop marks (6dp x 6dp, 0.8dp stroke for crisp 3x Android visibility) */}
      <View style={[styles.cropMark, styles.cropTopLeft, { borderColor: cropColor }]} />
      <View style={[styles.cropMark, styles.cropTopRight, { borderColor: cropColor }]} />
      <View style={[styles.cropMark, styles.cropBottomLeft, { borderColor: cropColor }]} />
      <View style={[styles.cropMark, styles.cropBottomRight, { borderColor: cropColor }]} />

      <Svg height={svgHeight} viewBox="0 0 108 78" width={svgWidth}>
        {/* Variant 0: Passe-partout museum mat frame with empty inner horizon */}
        {variant === 0 ? (
          <>
            <Rect fill={fillMat} height={58} rx={2} stroke={strokePrimary} strokeWidth={1.05} width={76} x={16} y={10} />
            <Rect fill={fillSoft} height={36} rx={1} stroke={strokeSoft} strokeWidth={0.9} width={52} x={28} y={19} />
            <Path d="M32 49 L44 37 L53 45 L62 34 L76 49" fill="none" stroke={strokeSoft} strokeLinecap="round" strokeLinejoin="round" strokeWidth={0.95} />
            <Circle cx={67} cy={27} fill="none" r={2.4} stroke={strokeSoft} strokeWidth={0.9} />
            <Line stroke={strokeSoft} strokeLinecap="round" strokeWidth={0.95} x1={42} x2={66} y1={61} y2={61} />
          </>
        ) : null}

        {/* Variant 1: Sunlit gallery window with diagonal komorebi rays + margin rule */}
        {variant === 1 ? (
          <>
            <Rect fill={fillMat} height={60} rx={2} stroke={strokePrimary} strokeWidth={1.05} width={66} x={21} y={9} />
            <Rect fill={fillSoft} height={34} rx={1} stroke={strokeSoft} strokeWidth={0.9} width={36} x={28} y={16} />
            <Line stroke={strokeSoft} strokeWidth={1.6} x1={32} x2={47} y1={18} y2={48} />
            <Line stroke={strokeSoft} strokeWidth={1.1} x1={42} x2={55} y1={18} y2={44} />
            <Line stroke={strokeSoft} strokeWidth={0.85} x1={71} x2={71} y1={16} y2={58} />
            <Line stroke={strokePrimary} strokeLinecap="round" strokeWidth={1.1} x1={75} x2={82} y1={22} y2={22} />
            <Line stroke={strokeSoft} strokeLinecap="round" strokeWidth={0.9} x1={75} x2={80} y1={27} y2={27} />
            <Line stroke={strokeSoft} strokeLinecap="round" strokeWidth={0.9} x1={28} x2={54} y1={58} y2={58} />
          </>
        ) : null}

        {/* Variant 2: Asymmetric editorial diptych spread (left tall plate + right inset plate) */}
        {variant === 2 ? (
          <>
            <Rect fill={fillMat} height={54} rx={2} stroke={strokePrimary} strokeWidth={1.05} width={40} x={14} y={12} />
            <Rect fill={fillSoft} height={36} rx={1} stroke={strokeSoft} strokeWidth={0.85} width={28} x={20} y={18} />
            <Line stroke={strokeSoft} strokeDasharray="2 2.5" strokeWidth={0.85} x1={58} x2={58} y1={10} y2={68} />
            <Rect fill={fillMat} height={42} rx={2} stroke={strokePrimary} strokeWidth={1.05} width={32} x={62} y={18} />
            <Rect fill={fillSoft} height={24} rx={1} stroke={strokeSoft} strokeWidth={0.85} width={22} x={67} y={24} />
            <Line stroke={strokeSoft} strokeLinecap="round" strokeWidth={0.9} x1={67} x2={83} y1={53} y2={53} />
          </>
        ) : null}

        {/* Variant 3: Darkroom contact proof-frame with viewfinder reticle */}
        {variant === 3 ? (
          <>
            <Rect fill={fillMat} height={54} rx={2} stroke={strokePrimary} strokeWidth={1.05} width={80} x={14} y={12} />
            <Line stroke={strokeSoft} strokeWidth={0.8} x1={20} x2={88} y1={19} y2={19} />
            <Line stroke={strokeSoft} strokeWidth={0.8} x1={20} x2={88} y1={59} y2={59} />
            <Rect fill={fillSoft} height={32} rx={1} stroke={strokeSoft} strokeWidth={0.9} width={48} x={30} y={23} />
            <Circle cx={54} cy={39} fill="none" r={6.5} stroke={strokePrimary} strokeWidth={0.9} />
            <Line stroke={strokeSoft} strokeWidth={0.85} x1={54} x2={54} y1={29} y2={34} />
            <Line stroke={strokeSoft} strokeWidth={0.85} x1={54} x2={54} y1={44} y2={49} />
            <Line stroke={strokeSoft} strokeWidth={0.85} x1={44} x2={49} y1={39} y2={39} />
            <Line stroke={strokeSoft} strokeWidth={0.85} x1={59} x2={64} y1={39} y2={39} />
          </>
        ) : null}

        {/* Variant 4: Gallery plinth frame resting above an architectural shelf */}
        {variant === 4 ? (
          <>
            <Rect fill={fillMat} height={44} rx={2} stroke={strokePrimary} strokeWidth={1.05} width={72} x={18} y={12} />
            <Rect fill={fillSoft} height={28} rx={1} stroke={strokeSoft} strokeWidth={0.9} width={56} x={26} y={20} />
            <Line stroke={strokePrimary} strokeLinecap="round" strokeWidth={1.1} x1={12} x2={96} y1={63} y2={63} />
            <Line stroke={strokeSoft} strokeLinecap="round" strokeWidth={0.9} x1={38} x2={70} y1={68} y2={68} />
            <Path d="M31 24 L31 28 M31 24 L35 24" fill="none" stroke={strokePrimary} strokeWidth={0.9} />
            <Path d="M77 44 L77 40 M77 44 L73 44" fill="none" stroke={strokePrimary} strokeWidth={0.9} />
          </>
        ) : null}
      </Svg>
    </View>
  );
});

const styles = StyleSheet.create({
  plateCanvas: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    position: 'relative',
  },
  cropMark: {
    height: CROP_MARK_SIZE,
    position: 'absolute',
    width: CROP_MARK_SIZE,
  },
  cropTopLeft: {
    borderLeftWidth: CROP_MARK_STROKE,
    borderTopWidth: CROP_MARK_STROKE,
    left: CROP_MARK_INSET,
    top: CROP_MARK_INSET,
  },
  cropTopRight: {
    borderRightWidth: CROP_MARK_STROKE,
    borderTopWidth: CROP_MARK_STROKE,
    right: CROP_MARK_INSET,
    top: CROP_MARK_INSET,
  },
  cropBottomLeft: {
    borderBottomWidth: CROP_MARK_STROKE,
    borderLeftWidth: CROP_MARK_STROKE,
    bottom: CROP_MARK_INSET,
    left: CROP_MARK_INSET,
  },
  cropBottomRight: {
    borderBottomWidth: CROP_MARK_STROKE,
    borderRightWidth: CROP_MARK_STROKE,
    bottom: CROP_MARK_INSET,
    right: CROP_MARK_INSET,
  },
});
