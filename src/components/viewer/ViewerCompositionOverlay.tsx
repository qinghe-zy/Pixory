import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, G, Line, Path, Rect } from 'react-native-svg';

import {
  buildGoldenSpiralGeometry,
  computeCinema235Mask,
  type CompositionGridMode,
  type SpiralOrientation,
} from '../../utils/opticalInspector';

export interface ViewerCompositionOverlayProps {
  width: number;
  height: number;
  mode: CompositionGridMode;
  spiralOrientation: SpiralOrientation;
}

const SHADOW_STROKE = 'rgba(0, 0, 0, 0.36)';
const MAIN_STROKE = 'rgba(255, 255, 255, 0.72)';
const SUB_STROKE = 'rgba(255, 255, 255, 0.38)';

/**
 * Pure-geometry optical composition grid overlay mounted pixel-locked inside `ZoomableImageCanvas`.
 *
 * CRITICAL INVARIANT:
 * Contains ZERO `<Text>` or glyph nodes so horizontal mirror flip (`scaleX: -scale`) never produces
 * backwards lettering. Dual-stroke lines guarantee visibility over pure white highlights and deep shadows.
 */
export const ViewerCompositionOverlay = memo(function ViewerCompositionOverlay({
  width,
  height,
  mode,
  spiralOrientation,
}: ViewerCompositionOverlayProps) {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);

  const spiralData = useMemo(() => {
    if (mode !== 'golden-spiral') return null;
    return buildGoldenSpiralGeometry(safeW, safeH, spiralOrientation);
  }, [mode, safeH, safeW, spiralOrientation]);

  const cinemaData = useMemo(() => {
    if (mode !== 'cinema-235') return null;
    return computeCinema235Mask(safeW, safeH);
  }, [mode, safeH, safeW]);

  if (mode === 'off') {
    return null;
  }

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.container]}>
      <Svg height={safeH} width={safeW}>
        {mode === 'thirds' ? (
          <>
            {[1 / 3, 2 / 3].map((ratio, idx) => {
              const x = safeW * ratio;
              const y = safeH * ratio;
              return (
                <G key={`third-${idx}`}>
                  <Line stroke={SHADOW_STROKE} strokeWidth={1.6} x1={x} x2={x} y1={0} y2={safeH} />
                  <Line stroke={MAIN_STROKE} strokeWidth={0.75} x1={x} x2={x} y1={0} y2={safeH} />
                  <Line stroke={SHADOW_STROKE} strokeWidth={1.6} x1={0} x2={safeW} y1={y} y2={y} />
                  <Line stroke={MAIN_STROKE} strokeWidth={0.75} x1={0} x2={safeW} y1={y} y2={y} />
                </G>
              );
            })}
            {[1 / 3, 2 / 3].flatMap((rx) =>
              [1 / 3, 2 / 3].map((ry) => {
                const cx = safeW * rx;
                const cy = safeH * ry;
                return (
                  <Circle
                    cx={cx}
                    cy={cy}
                    fill="none"
                    key={`pt-${rx}-${ry}`}
                    r={3.5}
                    stroke={MAIN_STROKE}
                    strokeWidth={0.9}
                  />
                );
              }),
            )}
          </>
        ) : null}

        {mode === 'golden-spiral' && spiralData ? (
          <>
            {spiralData.guideLines.map((line, idx) => (
              <Line
                key={`g-sub-${idx}`}
                stroke={SUB_STROKE}
                strokeWidth={0.65}
                x1={line.x1}
                x2={line.x2}
                y1={line.y1}
                y2={line.y2}
              />
            ))}
            <Path
              d={spiralData.spiralPath}
              fill="none"
              stroke={SHADOW_STROKE}
              strokeWidth={2}
            />
            <Path
              d={spiralData.spiralPath}
              fill="none"
              stroke={MAIN_STROKE}
              strokeWidth={1}
            />
            <Circle
              cx={spiralData.focalPoint.x}
              cy={spiralData.focalPoint.y}
              fill="none"
              r={4}
              stroke={MAIN_STROKE}
              strokeWidth={0.9}
            />
          </>
        ) : null}

        {mode === 'diagonals' ? (
          <>
            <Line stroke={SHADOW_STROKE} strokeWidth={1.6} x1={0} x2={safeW} y1={0} y2={safeH} />
            <Line stroke={MAIN_STROKE} strokeWidth={0.75} x1={0} x2={safeW} y1={0} y2={safeH} />
            <Line stroke={SHADOW_STROKE} strokeWidth={1.6} x1={safeW} x2={0} y1={0} y2={safeH} />
            <Line stroke={MAIN_STROKE} strokeWidth={0.75} x1={safeW} x2={0} y1={0} y2={safeH} />
            {/* Center optical reticle crosshair */}
            <Line
              stroke={SHADOW_STROKE}
              strokeWidth={1.6}
              x1={safeW / 2 - 12}
              x2={safeW / 2 + 12}
              y1={safeH / 2}
              y2={safeH / 2}
            />
            <Line
              stroke={MAIN_STROKE}
              strokeWidth={0.85}
              x1={safeW / 2 - 12}
              x2={safeW / 2 + 12}
              y1={safeH / 2}
              y2={safeH / 2}
            />
            <Line
              stroke={SHADOW_STROKE}
              strokeWidth={1.6}
              x1={safeW / 2}
              x2={safeW / 2}
              y1={safeH / 2 - 12}
              y2={safeH / 2 + 12}
            />
            <Line
              stroke={MAIN_STROKE}
              strokeWidth={0.85}
              x1={safeW / 2}
              x2={safeW / 2}
              y1={safeH / 2 - 12}
              y2={safeH / 2 + 12}
            />
          </>
        ) : null}

        {mode === 'cinema-235' && cinemaData ? (
          <>
            {cinemaData.barHeight > 0 ? (
              <>
                <Rect
                  fill="rgba(0, 0, 0, 0.72)"
                  height={cinemaData.barHeight}
                  width={safeW}
                  x={0}
                  y={0}
                />
                <Rect
                  fill="rgba(0, 0, 0, 0.72)"
                  height={cinemaData.barHeight}
                  width={safeW}
                  x={0}
                  y={safeH - cinemaData.barHeight}
                />
              </>
            ) : null}
            {cinemaData.pillarWidth > 0 ? (
              <>
                <Rect
                  fill="rgba(0, 0, 0, 0.72)"
                  height={safeH}
                  width={cinemaData.pillarWidth}
                  x={0}
                  y={0}
                />
                <Rect
                  fill="rgba(0, 0, 0, 0.72)"
                  height={safeH}
                  width={cinemaData.pillarWidth}
                  x={safeW - cinemaData.pillarWidth}
                  y={0}
                />
              </>
            ) : null}
            <Rect
              fill="none"
              height={Math.max(1, cinemaData.frameHeight)}
              stroke={MAIN_STROKE}
              strokeWidth={0.75}
              width={Math.max(1, cinemaData.frameWidth)}
              x={cinemaData.frameX}
              y={cinemaData.frameY}
            />
          </>
        ) : null}
      </Svg>
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    overflow: 'hidden',
  },
});
