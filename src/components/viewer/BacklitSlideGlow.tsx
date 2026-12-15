import { memo, useId, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';

import { buildBacklitSlideGlowSpec } from '../../services/imagePaletteService';

export const BACKLIT_GLOW_SPREAD = 22;

export interface BacklitSlideGlowProps {
  width: number;
  height: number;
  dominantHex?: string | null;
  /** When true (e.g. grayscale/high-contrast value check), switches to neutral cool-white lightbox glow. */
  monochrome?: boolean;
  /** Halo falloff distance in dp outside the artwork frame. Defaults to 22dp. */
  spread?: number;
}

/**
 * 1px Darkroom Lightbox Backlit Slide Glow:
 * - Simulates a physical transparency slide resting on a cold-light table in a #050505 darkroom.
 * - Uses pure-GPU SVG edge linear gradients + seamless quarter-radial corner gradients so Android
 *   never suffers from muddy native shadowColor/elevation artifacts or corner over-bright seams.
 * - Strictly 8%–12% perimeter glow opacity + 1px optical hairline edge bleed; zero full-screen fog.
 */
export const BacklitSlideGlow = memo(function BacklitSlideGlow({
  width,
  height,
  dominantHex = null,
  monochrome = false,
  spread = BACKLIT_GLOW_SPREAD,
}: BacklitSlideGlowProps) {
  const rawUid = useId();
  const uid = useMemo(() => rawUid.replace(/[^a-zA-Z0-9_-]/g, ''), [rawUid]);

  const spec = useMemo(
    () => buildBacklitSlideGlowSpec(dominantHex, null, { monochrome }),
    [dominantHex, monochrome],
  );

  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  const s = Math.max(8, Math.round(spread));
  const totalW = safeW + s * 2;
  const totalH = safeH + s * 2;
  const offsetLeft = (width - totalW) / 2;
  const offsetTop = (height - totalH) / 2;

  const topId = `bsg-t-${uid}`;
  const bottomId = `bsg-b-${uid}`;
  const leftId = `bsg-l-${uid}`;
  const rightId = `bsg-r-${uid}`;
  const tlId = `bsg-tl-${uid}`;
  const trId = `bsg-tr-${uid}`;
  const blId = `bsg-bl-${uid}`;
  const brId = `bsg-br-${uid}`;

  const [r, g, b] = spec.rgb;
  const rgbStr = `rgb(${r},${g},${b})`;
  const peakOp = spec.innerHaloAlpha;
  const midOp = Number((peakOp * 0.34).toFixed(4));

  return (
    <View
      pointerEvents="none"
      style={[
        styles.container,
        {
          height: totalH,
          left: offsetLeft,
          top: offsetTop,
          width: totalW,
        },
      ]}
    >
      <Svg height={totalH} width={totalW}>
        <Defs>
          <LinearGradient id={topId} x1="0" x2="0" y1="1" y2="0">
            <Stop offset="0" stopColor={rgbStr} stopOpacity={peakOp} />
            <Stop offset="0.42" stopColor={rgbStr} stopOpacity={midOp} />
            <Stop offset="1" stopColor={rgbStr} stopOpacity={0} />
          </LinearGradient>
          <LinearGradient id={bottomId} x1="0" x2="0" y1="0" y2="1">
            <Stop offset="0" stopColor={rgbStr} stopOpacity={peakOp} />
            <Stop offset="0.42" stopColor={rgbStr} stopOpacity={midOp} />
            <Stop offset="1" stopColor={rgbStr} stopOpacity={0} />
          </LinearGradient>
          <LinearGradient id={leftId} x1="1" x2="0" y1="0" y2="0">
            <Stop offset="0" stopColor={rgbStr} stopOpacity={peakOp} />
            <Stop offset="0.42" stopColor={rgbStr} stopOpacity={midOp} />
            <Stop offset="1" stopColor={rgbStr} stopOpacity={0} />
          </LinearGradient>
          <LinearGradient id={rightId} x1="0" x2="1" y1="0" y2="0">
            <Stop offset="0" stopColor={rgbStr} stopOpacity={peakOp} />
            <Stop offset="0.42" stopColor={rgbStr} stopOpacity={midOp} />
            <Stop offset="1" stopColor={rgbStr} stopOpacity={0} />
          </LinearGradient>

          <RadialGradient cx="1" cy="1" id={tlId} r="1">
            <Stop offset="0" stopColor={rgbStr} stopOpacity={peakOp} />
            <Stop offset="0.42" stopColor={rgbStr} stopOpacity={midOp} />
            <Stop offset="1" stopColor={rgbStr} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient cx="0" cy="1" id={trId} r="1">
            <Stop offset="0" stopColor={rgbStr} stopOpacity={peakOp} />
            <Stop offset="0.42" stopColor={rgbStr} stopOpacity={midOp} />
            <Stop offset="1" stopColor={rgbStr} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient cx="1" cy="0" id={blId} r="1">
            <Stop offset="0" stopColor={rgbStr} stopOpacity={peakOp} />
            <Stop offset="0.42" stopColor={rgbStr} stopOpacity={midOp} />
            <Stop offset="1" stopColor={rgbStr} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient cx="0" cy="0" id={brId} r="1">
            <Stop offset="0" stopColor={rgbStr} stopOpacity={peakOp} />
            <Stop offset="0.42" stopColor={rgbStr} stopOpacity={midOp} />
            <Stop offset="1" stopColor={rgbStr} stopOpacity={0} />
          </RadialGradient>
        </Defs>

        {/* 4 seamless perimeter feather bands */}
        <Rect fill={`url(#${topId})`} height={s} width={safeW} x={s} y={0} />
        <Rect fill={`url(#${bottomId})`} height={s} width={safeW} x={s} y={s + safeH} />
        <Rect fill={`url(#${leftId})`} height={safeH} width={s} x={0} y={s} />
        <Rect fill={`url(#${rightId})`} height={safeH} width={s} x={s + safeW} y={s} />

        {/* 4 quarter-radial corners (zero overlap with side bands) */}
        <Rect fill={`url(#${tlId})`} height={s} width={s} x={0} y={0} />
        <Rect fill={`url(#${trId})`} height={s} width={s} x={s + safeW} y={0} />
        <Rect fill={`url(#${blId})`} height={s} width={s} x={0} y={s + safeH} />
        <Rect fill={`url(#${brId})`} height={s} width={s} x={s + safeW} y={s + safeH} />

        {/* 1px optical cold-lightbox perimeter hairline */}
        <Rect
          fill="none"
          height={safeH + 1}
          stroke={spec.hairlineRgba}
          strokeWidth={1}
          width={safeW + 1}
          x={s - 0.5}
          y={s - 0.5}
        />
      </Svg>
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
  },
});
