import { createElement, memo, useEffect, useId, useMemo } from 'react';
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
import { getSkiaModule, isSkiaRuntimeAvailable } from '../../utils/postcardSkiaRuntime';
import type { ZinePaperTextureKind } from '../../utils/zineCompositionSystem';
import type { ZinePaperFinish, ZinePostcardStyleSpec } from '../../utils/zineLayoutEngine';
import {
  PAPER_SURFACE_SPEC,
  resolveDecklePulpColor,
  UNRYU_WASHI_FIBER_SEGMENTS,
  UNRYU_WASHI_TILE_PX,
} from '../../utils/zinePhysicalCraft';
import { PAPER_TEXTURE_ASSETS } from './ZinePaperMaterialLayers';

export interface PostcardCraftSurfaceProps {
  borderGeometry: PostcardBorderGeometry;
  styleSpec: ZinePostcardStyleSpec;
  paperTexture?: ZinePaperTextureKind;
  paperFinish?: ZinePaperFinish;
  /** Optional subtle contour drop shadow (disabled only for miniature blueprint tiles). */
  showShadow?: boolean;
}

const TILE_PX = 256;

/**
 * Skia GPU 3-layer physical Deckle Edge (手撕棉纸) surface:
 * 1) Soft contact drop shadow (0, 4dp, blur 14dp, rgba(0,0,0,0.42)) via Group layer
 * 2) Outset torn cotton pulp halo with GPU BlurMask feathering
 * 3) Main torn cotton paper sheet + clipped ImageShader 5-texture paper surface + top-left inner catchlight
 */
/**
 * Dedicated leaf component so `skiaMod.useImage` is ALWAYS called unconditionally at top level
 * (strict Rules-of-Hooks compliance with zero conditional hook calls).
 */
const SkiaClippedPaperTexture = memo(function SkiaClippedPaperTexture({
  useSkiaImage,
  textureAsset,
  skiaMod,
  clipPath,
  width,
  height,
  isDark,
  paperTexture,
}: {
  useSkiaImage: (source: unknown) => unknown;
  textureAsset: unknown;
  skiaMod: NonNullable<ReturnType<typeof getSkiaModule>>;
  clipPath: unknown;
  width: number;
  height: number;
  isDark: boolean;
  paperTexture: ZinePaperTextureKind;
}) {
  const skTextureImg = useSkiaImage(textureAsset);
  if (!skTextureImg || !skiaMod.Group || !skiaMod.Rect || !skiaMod.ImageShader) {
    return null;
  }
  const surfSpec =
    paperTexture === 'baryta-silver'
      ? PAPER_SURFACE_SPEC['baryta-silver']
      : PAPER_SURFACE_SPEC['cotton-fiber'];
  return createElement(
    skiaMod.Group,
    { clip: clipPath },
    createElement(
      skiaMod.Rect,
      {
        blendMode: isDark ? 'softLight' : 'multiply',
        height,
        opacity: isDark ? surfSpec.darkOpacity : surfSpec.lightOpacity,
        width,
        x: 0,
        y: 0,
      },
      createElement(skiaMod.ImageShader, {
        fit: 'none',
        height: TILE_PX,
        image: skTextureImg,
        tx: 'repeat',
        ty: 'repeat',
        width: TILE_PX,
        x: 0,
        y: 0,
      }),
    ),
  );
});

const SkiaDeckleCraftCanvas = memo(function SkiaDeckleCraftCanvas({
  borderGeometry,
  styleSpec,
  paperTexture,
  paperFinish,
  showShadow,
  shadowPad,
  svgW,
  svgH,
}: {
  borderGeometry: PostcardBorderGeometry;
  styleSpec: ZinePostcardStyleSpec;
  paperTexture: ZinePaperTextureKind;
  paperFinish?: ZinePaperFinish;
  showShadow: boolean;
  shadowPad: number;
  svgW: number;
  svgH: number;
}) {
  const rawWashiId = useId();
  const safeWashiId = rawWashiId.replace(/[^a-zA-Z0-9]/g, '');
  const skiaMod = getSkiaModule();
  // `unryu-washi` uses the airy 180×180 single-source vector kozo filaments (never the blotchy PNG)
  const textureAsset =
    paperTexture === 'cotton-fiber' || paperTexture === 'baryta-silver'
      ? PAPER_TEXTURE_ASSETS[paperTexture]
      : null;
  const useSkiaImage = skiaMod?.useImage;

  const { mainSkPath, pulpSkPath, highlightSkPath } = useMemo(() => {
    const makePath = skiaMod?.Skia?.Path?.MakeFromSVGString;
    if (!makePath || !borderGeometry.deckleConfig) {
      return { mainSkPath: null, pulpSkPath: null, highlightSkPath: null };
    }
    return {
      mainSkPath: makePath(borderGeometry.outerClipPathD) as { dispose?: () => void } | null,
      pulpSkPath: makePath(borderGeometry.deckleConfig.pulpOuterPathD) as { dispose?: () => void } | null,
      highlightSkPath: makePath(borderGeometry.deckleConfig.topLeftHighlightPathD) as { dispose?: () => void } | null,
    };
  }, [borderGeometry.deckleConfig, borderGeometry.outerClipPathD, skiaMod]);

  // Guardrail #7: Explicitly dispose native JSI SkPath handles on geometry change or unmount
  useEffect(() => {
    return () => {
      mainSkPath?.dispose?.();
      pulpSkPath?.dispose?.();
      highlightSkPath?.dispose?.();
    };
  }, [highlightSkPath, mainSkPath, pulpSkPath]);

  if (
    !skiaMod?.Canvas ||
    !skiaMod.Path ||
    !skiaMod.Group ||
    !mainSkPath ||
    !pulpSkPath ||
    !borderGeometry.deckleConfig
  ) {
    return null;
  }

  const shortEdge = Math.min(borderGeometry.width, borderGeometry.height);
  const scale = shortEdge / 280;
  const pulpSpec = resolveDecklePulpColor(paperFinish, styleSpec.isDark);
  const shadowLayerPaint =
    showShadow && skiaMod.Shadow && skiaMod.Paint
      ? createElement(
          skiaMod.Paint,
          null,
          createElement(skiaMod.Shadow, {
            blur: Math.max(8, Math.round(13.5 * scale)),
            color: styleSpec.isDark ? 'rgba(0, 0, 0, 0.36)' : 'rgba(0, 0, 0, 0.42)',
            dx: 0,
            dy: Math.max(3, Math.round(4 * scale)),
          }),
        )
      : undefined;

  const featherBlurNode = skiaMod.BlurMask
    ? createElement(skiaMod.BlurMask, {
        blur: borderGeometry.deckleConfig.featherPx,
        style: 'normal',
      })
    : null;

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
        createElement(
          skiaMod.Group,
          { transform: [{ translateX: shadowPad }, { translateY: shadowPad }] },
          // Layer 1 + 2 + 3 composited cleanly with a single contoured GPU contact shadow
          createElement(
            skiaMod.Group,
            shadowLayerPaint ? { layer: shadowLayerPaint } : null,
            // Layer 2: Soft feathered torn cotton pulp core
            createElement(
              skiaMod.Path,
              {
                color: pulpSpec.primaryPulp,
                path: pulpSkPath,
              },
              featherBlurNode,
            ),
            // Layer 3a: Main archival cotton rag sheet
            createElement(skiaMod.Path, {
              color: styleSpec.paperBg,
              path: mainSkPath,
            }),
            // Layer 3b: Same-path clipped transparent RGBA paper texture (ZERO bleed outside deckle!)
            textureAsset && useSkiaImage && skiaMod.Rect && skiaMod.ImageShader
              ? createElement(SkiaClippedPaperTexture, {
                  clipPath: mainSkPath,
                  height: borderGeometry.height,
                  isDark: styleSpec.isDark,
                  paperTexture,
                  skiaMod,
                  textureAsset,
                  useSkiaImage,
                  width: borderGeometry.width,
                })
              : null,
            // Layer 3c: Gentle top-left lit cotton inner highlight edge
            highlightSkPath
              ? createElement(skiaMod.Path, {
                  color: pulpSpec.highlightRim,
                  path: highlightSkPath,
                  strokeCap: 'round',
                  strokeJoin: 'round',
                  strokeWidth: Math.max(0.8, 0.9 * scale),
                  style: 'stroke',
                })
              : null,
          ),
        ),
      )}
      {paperTexture === 'unryu-washi' ? (
        <Svg
          height={svgH}
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
          viewBox={`${-shadowPad} ${-shadowPad} ${svgW} ${svgH}`}
          width={svgW}
        >
          <Defs>
            <Pattern
              height={UNRYU_WASHI_TILE_PX}
              id={`skWashiPat_${safeWashiId}`}
              patternUnits="userSpaceOnUse"
              width={UNRYU_WASHI_TILE_PX}
            >
              {UNRYU_WASHI_FIBER_SEGMENTS.map((seg, idx) => {
                const baseOp = styleSpec.isDark
                  ? PAPER_SURFACE_SPEC['unryu-washi'].darkOpacity
                  : PAPER_SURFACE_SPEC['unryu-washi'].lightOpacity;
                const darkInk = styleSpec.isDark ? '#E5E1D8' : '#2E2A25';
                const silkInk = styleSpec.isDark ? '#F7F4EC' : '#FFFFFF';
                return (
                  <Path
                    d={`M${seg.x0} ${seg.y0} Q${seg.cx} ${seg.cy} ${seg.x1} ${seg.y1}`}
                    fill="none"
                    key={idx}
                    stroke={seg.isSilkHighlight ? silkInk : darkInk}
                    strokeLinecap="round"
                    strokeOpacity={
                      seg.isSilkHighlight ? (styleSpec.isDark ? baseOp * 0.72 : baseOp * 1.65) : baseOp
                    }
                    strokeWidth={seg.width}
                  />
                );
              })}
            </Pattern>
          </Defs>
          {/* Guardrail #3: Same-path Pattern fill (zero SVG ClipPath for Android Fabric stability) */}
          <Path
            d={borderGeometry.outerClipPathD}
            fill={`url(#skWashiPat_${safeWashiId})`}
            fillRule={borderGeometry.fillRule}
          />
        </Svg>
      ) : null}
    </View>
  );
});

/**
 * High-precision dual-track paper-craft surface for Zine Postcard preview & native `view-shot` export.
 *
 * Android Fabric Guardrails implemented:
 * - Guardrail #1: Skia deckle-edge lazily loads Skia via native-first probe; OTA builds smoothly
 *   render the exact same 3-frequency deterministic torn path with 2-layer soft shadow + 2-layer pulp core.
 * - Guardrail #2: Expanded SVG viewport (`shadowPad`) + contoured `<Path>` soft shadow
 *   (immune to Android `FeDropShadow` clipping/blur defects under Fabric & view-shot).
 * - Guardrail #3: Paper texture rendered via same-path `<Pattern>` fill (`fillRule={fillRule}`)
 *   so grain NEVER bleeds outside postage scallops, ticket notches, 35mm sprocket holes, or deckle edges.
 */
export const PostcardCraftSurface = memo(function PostcardCraftSurface({
  borderGeometry,
  styleSpec,
  paperTexture = 'cotton-fiber',
  paperFinish,
  showShadow = true,
}: PostcardCraftSurfaceProps) {
  const rawId = useId();
  const grainPatternId = `craftGrain_${rawId.replace(/[^a-zA-Z0-9]/g, '')}`;
  const { width: W, height: H, outerClipPathD, fillRule, decorLayers, outlineStrokePathD, deckleConfig } =
    borderGeometry;

  const isDeckle = borderGeometry.borderId === 'deckle-edge' && Boolean(deckleConfig);
  const shortEdge = Math.min(W, H);
  const scale = shortEdge / 280;
  const shadowPad = showShadow
    ? Math.max(isDeckle ? 14 : 8, Math.round(shortEdge * (isDeckle ? 0.056 : 0.032)))
    : 2;
  const svgW = W + shadowPad * 2;
  const svgH = H + shadowPad * 2;
  const grainInk = styleSpec.isDark ? '#FFFFFF' : '#181512';
  const grainAlpha = styleSpec.isDark ? 0.032 : 0.036;
  const pulpSpec = useMemo(
    () => resolveDecklePulpColor(paperFinish, styleSpec.isDark),
    [paperFinish, styleSpec.isDark],
  );

  // Skia GPU physical cotton-fiber deckle-edge branch (active automatically on APK with Skia binary)
  const canUseSkiaDeckle = useMemo(() => {
    if (!isDeckle || !isSkiaRuntimeAvailable()) return false;
    const mod = getSkiaModule();
    return Boolean(mod?.Canvas && mod.Path && mod.Group && mod.Skia?.Path?.MakeFromSVGString);
  }, [isDeckle]);

  if (isDeckle && canUseSkiaDeckle) {
    return (
      <SkiaDeckleCraftCanvas
        borderGeometry={borderGeometry}
        paperFinish={paperFinish}
        paperTexture={paperTexture}
        shadowPad={shadowPad}
        showShadow={showShadow}
        styleSpec={styleSpec}
        svgH={svgH}
        svgW={svgW}
      />
    );
  }

  // Streamlined 2-layer smooth contact shadow for deckle OTA (60fps guardrail #4); 3-layer for sharp die-cuts
  const shadowOffsets: ReadonlyArray<{ dy: number; opacity: number; pathD: string }> = showShadow
    ? isDeckle && deckleConfig
      ? [
          { dy: Math.max(2.2, 2.6 * scale), opacity: styleSpec.isDark ? 0.22 : 0.24, pathD: deckleConfig.pulpOuterPathD },
          { dy: Math.max(4.5, 5.2 * scale), opacity: styleSpec.isDark ? 0.11 : 0.14, pathD: deckleConfig.pulpShiftPathD },
        ]
      : [
          { dy: Math.max(1.2, shortEdge * 0.004), opacity: styleSpec.isDark ? 0.22 : 0.14, pathD: outerClipPathD },
          { dy: Math.max(3, shortEdge * 0.011), opacity: styleSpec.isDark ? 0.14 : 0.09, pathD: outerClipPathD },
          { dy: Math.max(5.5, shortEdge * 0.02), opacity: styleSpec.isDark ? 0.07 : 0.045, pathD: outerClipPathD },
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
          {paperTexture === 'unryu-washi' ? (
            <Pattern
              height={UNRYU_WASHI_TILE_PX}
              id={grainPatternId}
              patternUnits="userSpaceOnUse"
              width={UNRYU_WASHI_TILE_PX}
            >
              {UNRYU_WASHI_FIBER_SEGMENTS.map((seg, idx) => {
                const baseOp = styleSpec.isDark
                  ? PAPER_SURFACE_SPEC['unryu-washi'].darkOpacity
                  : PAPER_SURFACE_SPEC['unryu-washi'].lightOpacity;
                const darkInk = styleSpec.isDark ? '#E5E1D8' : '#2E2A25';
                const silkInk = styleSpec.isDark ? '#F7F4EC' : '#FFFFFF';
                return (
                  <Path
                    d={`M${seg.x0} ${seg.y0} Q${seg.cx} ${seg.cy} ${seg.x1} ${seg.y1}`}
                    fill="none"
                    key={idx}
                    stroke={seg.isSilkHighlight ? silkInk : darkInk}
                    strokeLinecap="round"
                    strokeOpacity={
                      seg.isSilkHighlight ? (styleSpec.isDark ? baseOp * 0.72 : baseOp * 1.65) : baseOp
                    }
                    strokeWidth={seg.width}
                  />
                );
              })}
            </Pattern>
          ) : paperTexture === 'baryta-silver' ? (
            <Pattern height="22" id={grainPatternId} patternUnits="userSpaceOnUse" width="22">
              <Rect fill={grainInk} fillOpacity={grainAlpha * 0.85} height="1" width="1" x="2" y="3" />
              <Rect fill={grainInk} fillOpacity={grainAlpha * 0.52} height="1" width="1" x="9" y="2" />
              <Rect fill={grainInk} fillOpacity={grainAlpha * 0.9} height="1" width="1" x="16" y="7" />
              <Rect fill={grainInk} fillOpacity={grainAlpha * 0.65} height="1" width="1" x="5" y="13" />
              <Rect fill={grainInk} fillOpacity={grainAlpha * 0.8} height="1" width="1" x="13" y="17" />
              <Rect fill={grainInk} fillOpacity={grainAlpha * 0.58} height="1" width="1" x="19" y="20" />
            </Pattern>
          ) : paperTexture === 'fine-tooth' ? (
            <Pattern height="18" id={grainPatternId} patternUnits="userSpaceOnUse" width="18">
              <Rect fill={grainInk} fillOpacity={grainAlpha * 0.95} height="1" width="1" x="2" y="2" />
              <Rect fill={grainInk} fillOpacity={grainAlpha * 0.62} height="1" width="1" x="8" y="4" />
              <Rect fill={grainInk} fillOpacity={grainAlpha * 0.85} height="1" width="1" x="14" y="2" />
              <Rect fill={grainInk} fillOpacity={grainAlpha * 0.72} height="1" width="1" x="5" y="10" />
              <Rect fill={grainInk} fillOpacity={grainAlpha * 0.92} height="1" width="1" x="12" y="12" />
              <Rect fill={grainInk} fillOpacity={grainAlpha * 0.68} height="1" width="1" x="16" y="16" />
              <Rect fill={grainInk} fillOpacity={grainAlpha * 0.78} height="1" width="1" x="3" y="16" />
            </Pattern>
          ) : paperTexture === 'grain-subtle' ? (
            <Pattern height="20" id={grainPatternId} patternUnits="userSpaceOnUse" width="20">
              <Rect fill={grainInk} fillOpacity={grainAlpha * 0.75} height="1" width="1" x="3" y="4" />
              <Rect fill={grainInk} fillOpacity={grainAlpha * 0.55} height="1" width="1" x="12" y="7" />
              <Rect fill={grainInk} fillOpacity={grainAlpha * 0.72} height="1" width="1" x="7" y="15" />
              <Rect fill={grainInk} fillOpacity={grainAlpha * 0.6} height="1" width="1" x="17" y="17" />
            </Pattern>
          ) : (
            <Pattern height="24" id={grainPatternId} patternUnits="userSpaceOnUse" width="24">
              <Line stroke={grainInk} strokeOpacity={grainAlpha * 0.6} strokeWidth={0.5} x1="2" x2="9" y1="5" y2="5.8" />
              <Line stroke={grainInk} strokeOpacity={grainAlpha * 0.5} strokeWidth={0.5} x1="13" x2="21" y1="15" y2="14.2" />
              <Rect fill={grainInk} fillOpacity={grainAlpha} height="1" width="1" x="4" y="12" />
              <Rect fill={grainInk} fillOpacity={grainAlpha * 0.75} height="1" width="1" x="11" y="3" />
              <Rect fill={grainInk} fillOpacity={grainAlpha * 0.85} height="1" width="1" x="18" y="8" />
              <Rect fill={grainInk} fillOpacity={grainAlpha * 0.7} height="1" width="1" x="7" y="20" />
              <Rect fill={grainInk} fillOpacity={grainAlpha * 0.9} height="1" width="1" x="20" y="21" />
            </Pattern>
          )}
        </Defs>

        {/* Guardrail #2: Contoured drop shadow inside expanded viewport (zero clipping!) */}
        {shadowOffsets.map((sh, idx) => (
          <G key={`sh-${idx}`} translateY={sh.dy}>
            <Path
              d={sh.pathD}
              fill="#000000"
              fillOpacity={sh.opacity}
              fillRule={fillRule}
            />
          </G>
        ))}

        {/* Deckle OTA Layer 2: Dual offset translucent cotton pulp core paths simulating fluffy torn fibers */}
        {isDeckle && deckleConfig ? (
          <>
            <Path
              d={deckleConfig.pulpShiftPathD}
              fill={pulpSpec.secondaryPulp}
              fillOpacity={0.62}
            />
            <Path
              d={deckleConfig.pulpOuterPathD}
              fill={pulpSpec.primaryPulp}
              fillOpacity={0.92}
              stroke={pulpSpec.secondaryPulp}
              strokeLinejoin="round"
              strokeWidth={Math.max(0.8, 1.0 * scale)}
            />
          </>
        ) : null}

        {/* Solid archival paper silhouette (evenodd punches real transparent 35mm sprocket holes) */}
        <Path d={outerClipPathD} fill={styleSpec.paperBg} fillRule={fillRule} />

        {/* Guardrail #3: Same-path paper texture fill (skipped when 'none' -> zero bleed, pure paper!) */}
        {paperTexture !== 'none' ? (
          <Path d={outerClipPathD} fill={`url(#${grainPatternId})`} fillRule={fillRule} />
        ) : null}

        {/* Deckle OTA Layer 3c: Gentle top-left lit cotton inner highlight */}
        {isDeckle && deckleConfig ? (
          <Path
            d={deckleConfig.topLeftHighlightPathD}
            fill="none"
            stroke={pulpSpec.highlightRim}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={Math.max(0.75, 0.85 * scale)}
          />
        ) : null}

        {/* Crisp perimeter outline (omitted on deckle-edge so torn fiber edge stays organic, never knife-cut) */}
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
