import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Line, Path, Rect, Text as SvgText } from 'react-native-svg';

import { typography } from '../../design/tokens';
import {
  getCraftPluginById,
  type PostcardAspectPreset,
  type PostcardCraftBorderId,
} from '../../utils/postcardBorderRegistry';
import type { ZinePaperTheme } from './ZinePageRenderer';

export function resolveCraftBorderAspect(width: number, height: number): PostcardAspectPreset {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return '3:4';
  }
  const ratio = width / height;
  if (ratio > 1.25) return '3:2';
  if (Math.abs(ratio - 1) <= 0.14) return '1:1';
  if (ratio < 0.65) return '9:16';
  return '3:4';
}

/**
 * Derives a uniform content scale so inner artwork clears thick borders (e.g. 35mm sprocket rails).
 */
export function resolveCraftBorderContentScale(
  borderId: PostcardCraftBorderId | null | undefined,
  width: number,
  height: number,
): number {
  if (!borderId || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return 1;
  }
  const plugin = getCraftPluginById(borderId);
  if (!plugin) return 1;
  if (borderId === 'film-strip-35mm') {
    return 0.80;
  }
  const geom = plugin.resolveBorderGeometry({
    width,
    height,
    aspect: resolveCraftBorderAspect(width, height),
    isDarkPaper: false,
    borderInkColor: '#888888',
    mutedInkColor: '#888888',
    seed: 1,
    paletteHexes: [],
    frameCodeLabel: '01A',
  });
  const insets = geom.contentSafeInsets;
  const maxFracX = Math.max(insets.left ?? 0, insets.right ?? 0) / width;
  const maxFracY = Math.max(insets.top ?? 0, insets.bottom ?? 0) / height;
  const worst = Math.max(maxFracX, maxFracY);
  if (Number.isFinite(worst) && worst > 0 && worst < 0.35) {
    return Number(Math.max(0.76, Math.min(0.92, 1 - worst * 2.05)).toFixed(3));
  }
  return 0.90;
}

export interface ZinePageCraftBorderOverlayProps {
  borderId: PostcardCraftBorderId | null | undefined;
  width: number;
  height: number;
  theme: ZinePaperTheme;
  seed: number;
  paletteHexes: readonly string[];
  frameCodeLabel: string;
}

/**
 * Pure parametric SVG overlay for paper-craft borders sunk into Zine inner pages
 * (`postage-stamp`, `film-strip-35mm`, `airmail-editorial`, `ticket-stub`, etc.).
 * Mirrors `buildCraftBorderSvgOverlayHtml` 1:1 with zero Skia/elevation overhead so mini
 * preview lists stay 60fps and immune to Android Fabric ClipPath quirks.
 */
export const ZinePageCraftBorderOverlay = memo(function ZinePageCraftBorderOverlay({
  borderId,
  width,
  height,
  theme,
  seed,
  paletteHexes,
  frameCodeLabel,
}: ZinePageCraftBorderOverlayProps) {
  const safeValid =
    Boolean(borderId) &&
    Number.isFinite(width) &&
    Number.isFinite(height) &&
    width >= 40 &&
    height >= 40;
  const strokeScale = safeValid ? Math.max(0.6, (width / 370) * 1.2) : 1;

  const geom = useMemo(() => {
    if (!safeValid || !borderId) return null;
    const plugin = getCraftPluginById(borderId);
    if (!plugin) return null;
    return plugin.resolveBorderGeometry({
      width,
      height,
      aspect: resolveCraftBorderAspect(width, height),
      isDarkPaper: theme.isDark,
      borderInkColor: theme.hairline,
      mutedInkColor: theme.inkMuted,
      seed,
      paletteHexes,
      frameCodeLabel,
    });
  }, [borderId, frameCodeLabel, height, paletteHexes, safeValid, seed, theme.hairline, theme.inkMuted, theme.isDark, width]);

  if (!geom) return null;
  const matFill = theme.isDark ? '#0B0C0F' : '#EAE5DB';
  const showOutline = Boolean(geom.outlineStrokePathD) && geom.borderId !== 'film-strip-35mm';

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg height={height} viewBox={`0 0 ${width} ${height}`} width={width}>
        {geom.outerClipPathD ? (
          geom.borderId === 'film-strip-35mm' ? (
            <Path
              d={geom.outerClipPathD}
              fill="none"
              stroke={theme.hairline}
              strokeWidth={strokeScale}
            />
          ) : (
            <Path
              d={`M0 0 H${width} V${height} H0 Z ${geom.outerClipPathD}`}
              fill={matFill}
              fillRule="evenodd"
            />
          )
        ) : null}

        {showOutline && geom.outlineStrokePathD ? (
          <Path
            d={geom.outlineStrokePathD}
            fill="none"
            stroke={theme.hairline}
            strokeWidth={strokeScale}
          />
        ) : null}

        {geom.decorLayers.map((layer, idx) => {
          const opacity = layer.opacity ?? 1;
          if (layer.kind === 'path' && layer.d) {
            return (
              <Path
                d={layer.d}
                fill={layer.fill ?? 'none'}
                key={`b-p-${idx}`}
                opacity={opacity}
                stroke={layer.stroke}
                strokeWidth={layer.strokeWidth ?? 1}
              />
            );
          }
          if (layer.kind === 'line') {
            return (
              <Line
                key={`b-l-${idx}`}
                opacity={opacity}
                stroke={layer.stroke ?? theme.hairline}
                strokeDasharray={layer.strokeDasharray?.join(' ')}
                strokeWidth={layer.strokeWidth ?? 1}
                x1={layer.x1 ?? 0}
                x2={layer.x2 ?? 0}
                y1={layer.y1 ?? 0}
                y2={layer.y2 ?? 0}
              />
            );
          }
          if (layer.kind === 'rect') {
            return (
              <Rect
                fill={layer.fill ?? 'none'}
                height={layer.h ?? 0}
                key={`b-r-${idx}`}
                opacity={opacity}
                rx={layer.rx ?? 0}
                stroke={layer.stroke}
                strokeWidth={layer.strokeWidth ?? 1}
                width={layer.w ?? 0}
                x={layer.x ?? 0}
                y={layer.y ?? 0}
              />
            );
          }
          if (layer.kind === 'text' && layer.text) {
            const anchor =
              layer.align === 'center' ? 'middle' : layer.align === 'right' ? 'end' : 'start';
            return (
              <SvgText
                fill={layer.fill ?? theme.inkMuted}
                fontFamily={typography.family.mono}
                fontSize={layer.fontSize ?? 10}
                key={`b-t-${idx}`}
                opacity={opacity}
                textAnchor={anchor}
                x={layer.x ?? 0}
                y={(layer.y ?? 0) + (layer.fontSize ?? 10)}
              >
                {layer.text}
              </SvgText>
            );
          }
          return null;
        })}
      </Svg>
    </View>
  );
});
