import { createElement, memo, useId } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, {
  Defs,
  G,
  Line,
  Path,
  Pattern,
  Rect,
  Text as SvgText,
} from 'react-native-svg';

import { typography } from '../../design/tokens';
import type { PostcardBorderGeometry } from '../../utils/postcardBorderRegistry';
import { getSkiaModule } from '../../utils/postcardSkiaRuntime';
import type { ZinePostcardStyleSpec } from '../../utils/zineLayoutEngine';

export interface PostcardCraftSurfaceProps {
  borderGeometry: PostcardBorderGeometry;
  styleSpec: ZinePostcardStyleSpec;
  /** Optional subtle contour drop shadow (disabled only for miniature blueprint tiles). */
  showShadow?: boolean;
}

/**
 * High-precision paper-craft surface for Zine Postcard preview & native `view-shot` export.
 *
 * Android Fabric Guardrails implemented:
 * - Guardrail #2: Expanded SVG viewport (`shadowPad`) + 3-layer contoured `<Path>` soft shadow
 *   (immune to Android `FeDropShadow` clipping/blur defects under Fabric & view-shot).
 * - Guardrail #3: Paper cotton grain rendered via same-path `<Pattern>` fill (`fillRule={fillRule}`)
 *   so grain NEVER bleeds outside postage scallops, ticket notches, or 35mm sprocket holes.
 * - Guardrail #1: `skia-shader` (`deckle-edge`) lazily loads Skia via native-first probe only on APK builds.
 */
export const PostcardCraftSurface = memo(function PostcardCraftSurface({
  borderGeometry,
  styleSpec,
  showShadow = true,
}: PostcardCraftSurfaceProps) {
  const rawId = useId();
  const grainPatternId = `craftGrain_${rawId.replace(/[^a-zA-Z0-9]/g, '')}`;
  const { width: W, height: H, outerClipPathD, fillRule, decorLayers, outlineStrokePathD } =
    borderGeometry;

  const shortEdge = Math.min(W, H);
  const shadowPad = showShadow ? Math.max(8, Math.round(shortEdge * 0.032)) : 2;
  const svgW = W + shadowPad * 2;
  const svgH = H + shadowPad * 2;
  const grainInk = styleSpec.isDark ? '#FFFFFF' : '#181512';
  const grainAlpha = styleSpec.isDark ? 0.042 : 0.048;

  // Skia GPU physical cotton-fiber deckle-edge branch (active automatically on APK with Skia binary)
  if (borderGeometry.renderMode === 'skia-shader' && borderGeometry.deckleConfig) {
    const skiaMod = getSkiaModule();
    if (skiaMod && skiaMod.Canvas && skiaMod.Rect && skiaMod.Group) {
      const { seed, baseFreq, ampPx, fiberHaloPx } = borderGeometry.deckleConfig;
      const haloColor = styleSpec.isDark ? 'rgba(255, 255, 255, 0.22)' : 'rgba(255, 252, 246, 0.72)';
      const paperRectX = shadowPad + ampPx;
      const paperRectY = shadowPad + ampPx;
      const paperRectW = Math.max(20, W - ampPx * 2);
      const paperRectH = Math.max(20, H - ampPx * 2);

      const turbulenceNode = skiaMod.Turbulence
        ? createElement(skiaMod.Turbulence, {
            freqX: baseFreq,
            freqY: baseFreq,
            octaves: 3,
            seed,
          })
        : null;

      const displacementHalo =
        skiaMod.DisplacementMap && turbulenceNode
          ? createElement(
              skiaMod.DisplacementMap,
              { channelX: 'r', channelY: 'g', scale: ampPx * 2.2 },
              turbulenceNode,
            )
          : null;

      const displacementBody =
        skiaMod.DisplacementMap && turbulenceNode
          ? createElement(
              skiaMod.DisplacementMap,
              { channelX: 'r', channelY: 'g', scale: ampPx * 1.7 },
              turbulenceNode,
            )
          : null;

      const shadowLayerPaint =
        showShadow && skiaMod.Shadow && skiaMod.Paint
          ? createElement(
              skiaMod.Paint,
              null,
              createElement(skiaMod.Shadow, {
                blur: Math.max(4, Math.round(shortEdge * 0.02)),
                color: 'rgba(0, 0, 0, 0.24)',
                dx: 0,
                dy: Math.max(2, Math.round(shortEdge * 0.012)),
              }),
            )
          : undefined;

      return (
        <View
          pointerEvents="none"
          style={[
            styles.expandedHost,
            {
              height: svgH,
              left: -shadowPad,
              top: -shadowPad,
              width: svgW,
            },
          ]}
        >
          {createElement(
            skiaMod.Canvas,
            { style: { width: svgW, height: svgH } },
            // Offscreen Group `layer` composites halo + rag sheet first, then casts one clean contour shadow
            createElement(
              skiaMod.Group,
              shadowLayerPaint ? { layer: shadowLayerPaint } : null,
              // Outer semi-translucent torn cotton pulp halo
              createElement(
                skiaMod.Rect,
                {
                  color: haloColor,
                  height: paperRectH + fiberHaloPx * 2,
                  width: paperRectW + fiberHaloPx * 2,
                  x: paperRectX - fiberHaloPx,
                  y: paperRectY - fiberHaloPx,
                },
                displacementHalo,
              ),
              // Main archival cotton rag paper sheet
              createElement(
                skiaMod.Rect,
                {
                  color: styleSpec.paperBg,
                  height: paperRectH,
                  width: paperRectW,
                  x: paperRectX,
                  y: paperRectY,
                },
                displacementBody,
              ),
            ),
          )}
        </View>
      );
    }
  }

  const shadowOffsets: ReadonlyArray<{ dy: number; opacity: number }> = showShadow
    ? [
        { dy: Math.max(1.2, shortEdge * 0.004), opacity: styleSpec.isDark ? 0.22 : 0.14 },
        { dy: Math.max(3, shortEdge * 0.011), opacity: styleSpec.isDark ? 0.14 : 0.09 },
        { dy: Math.max(5.5, shortEdge * 0.02), opacity: styleSpec.isDark ? 0.07 : 0.045 },
      ]
    : [];

  return (
    <View
      pointerEvents="none"
      style={[
        styles.expandedHost,
        {
          height: svgH,
          left: -shadowPad,
          top: -shadowPad,
          width: svgW,
        },
      ]}
    >
      <Svg height={svgH} viewBox={`${-shadowPad} ${-shadowPad} ${svgW} ${svgH}`} width={svgW}>
        <Defs>
          <Pattern height="24" id={grainPatternId} patternUnits="userSpaceOnUse" width="24">
            <Line
              stroke={grainInk}
              strokeOpacity={grainAlpha * 0.6}
              strokeWidth={0.5}
              x1="2"
              x2="9"
              y1="5"
              y2="5.8"
            />
            <Line
              stroke={grainInk}
              strokeOpacity={grainAlpha * 0.5}
              strokeWidth={0.5}
              x1="13"
              x2="21"
              y1="15"
              y2="14.2"
            />
            <Rect fill={grainInk} fillOpacity={grainAlpha} height="1" width="1" x="4" y="12" />
            <Rect fill={grainInk} fillOpacity={grainAlpha * 0.75} height="1" width="1" x="11" y="3" />
            <Rect fill={grainInk} fillOpacity={grainAlpha * 0.85} height="1" width="1" x="18" y="8" />
            <Rect fill={grainInk} fillOpacity={grainAlpha * 0.7} height="1" width="1" x="7" y="20" />
            <Rect fill={grainInk} fillOpacity={grainAlpha * 0.9} height="1" width="1" x="20" y="21" />
          </Pattern>
        </Defs>

        {/* Guardrail #2: 3-layer contoured drop shadow inside expanded viewport (zero clipping!) */}
        {shadowOffsets.map((sh, idx) => (
          <G key={`sh-${idx}`} translateY={sh.dy}>
            <Path
              d={outerClipPathD}
              fill="#000000"
              fillOpacity={sh.opacity}
              fillRule={fillRule}
            />
          </G>
        ))}

        {/* Solid archival paper silhouette (evenodd punches real transparent 35mm sprocket holes) */}
        <Path d={outerClipPathD} fill={styleSpec.paperBg} fillRule={fillRule} />

        {/* Guardrail #3: Same-path cotton paper grain fill -> zero bleed outside cutouts/notches! */}
        <Path d={outerClipPathD} fill={`url(#${grainPatternId})`} fillRule={fillRule} />

        {/* Crisp perimeter outline */}
        {outlineStrokePathD ? (
          <Path
            d={outlineStrokePathD}
            fill="none"
            stroke={styleSpec.borderColor}
            strokeWidth={Math.max(0.75, shortEdge * 0.0028)}
          />
        ) : null}

        {/* Flat vector decor layers (tear dash, exact-clipped 45° airmail stripes, inner rule, film codes) */}
        {decorLayers.map((layer, idx) => {
          if (layer.kind === 'path' && layer.d) {
            return (
              <Path
                d={layer.d}
                fill={layer.fill ?? 'none'}
                fillOpacity={layer.opacity ?? 1}
                key={`dec-${idx}`}
                stroke={layer.stroke ?? 'none'}
                strokeWidth={layer.strokeWidth ?? 0}
              />
            );
          }
          if (layer.kind === 'line') {
            return (
              <Line
                key={`dec-${idx}`}
                stroke={layer.stroke ?? styleSpec.borderColor}
                strokeDasharray={layer.strokeDasharray?.join(' ')}
                strokeOpacity={layer.opacity ?? 1}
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
                key={`dec-${idx}`}
                rx={layer.rx ?? 0}
                stroke={layer.stroke ?? styleSpec.borderColor}
                strokeOpacity={layer.opacity ?? 1}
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
                fill={layer.fill ?? styleSpec.inkMuted}
                fillOpacity={layer.opacity ?? 0.72}
                fontFamily={typography.family.numeric}
                fontSize={layer.fontSize ?? 6}
                key={`dec-${idx}`}
                letterSpacing={0.6}
                textAnchor={anchor}
                x={layer.x ?? 0}
                y={(layer.y ?? 0) + (layer.fontSize ?? 6) * 0.85}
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

const styles = StyleSheet.create({
  expandedHost: {
    position: 'absolute',
  },
});
