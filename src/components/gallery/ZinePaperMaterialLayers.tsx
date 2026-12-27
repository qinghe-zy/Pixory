import { LinearGradient } from 'expo-linear-gradient';
import { memo, useId, useMemo } from 'react';
import { Image, StyleSheet, View, type ImageSourcePropType } from 'react-native';
import Svg, { Defs, Line, Path, Pattern, Polygon, Rect } from 'react-native-svg';

import type { ZinePaperTextureKind } from '../../utils/zineCompositionSystem';
import {
  ARCHIVAL_CORNERS_SPEC,
  GALLERY_FLOAT_SHADOW_SPEC,
  PASSE_PARTOUT_SPEC,
  PLATE_MARK_SPEC,
  resolveBookGutterSpec,
  resolveMatteDarkroomSpec,
  UNRYU_WASHI_FIBER_SEGMENTS,
  UNRYU_WASHI_TILE_PX,
} from '../../utils/zinePhysicalCraft';

/**
 * Static, privacy-free 256x256 transparent-background RGBA seamless paper texture tiles
 * (total ~43.4 KB, strictly < 150 KB; transparent voids prevent dark-tone washout).
 */
export const PAPER_TEXTURE_ASSETS: Readonly<
  Record<Exclude<ZinePaperTextureKind, 'none' | 'grain-subtle'>, ImageSourcePropType>
> = {
  'cotton-fiber': require('../../../assets/textures/paper/cotton-fiber.png'),
  'unryu-washi': require('../../../assets/textures/paper/unryu-washi.png'),
  'fine-tooth': require('../../../assets/textures/paper/fine-tooth.png'),
  'baryta-silver': require('../../../assets/textures/paper/baryta-silver.png'),
};

const TILE_PX = 256;

/**
 * Deterministic multi-tile grid renderer for transparent RGBA 256x256 textures.
 * Sets `opacity` directly on each `<Image>` (NEVER on an outer `<View overflow="hidden">`)
 * so Android Fabric never allocates offscreen `saveLayer` buffers or drops sibling bitmaps.
 */
export const TiledRgbaPaperOverlay = memo(function TiledRgbaPaperOverlay({
  texture,
  width,
  height,
  opacity,
}: {
  texture: ZinePaperTextureKind;
  width: number;
  height: number;
  opacity: number;
}) {
  if (
    texture === 'none' ||
    texture === 'grain-subtle' ||
    texture === 'unryu-washi' ||
    width <= 0 ||
    height <= 0 ||
    opacity <= 0
  ) {
    return null;
  }
  const source = PAPER_TEXTURE_ASSETS[texture];
  const cols = Math.min(3, Math.max(1, Math.ceil(width / TILE_PX)));
  const rows = Math.min(5, Math.max(1, Math.ceil(height / TILE_PX)));

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.clipHidden]}>
      {Array.from({ length: rows }, (_, r) =>
        Array.from({ length: cols }, (_, c) => (
          <Image
            fadeDuration={0}
            key={`${r}-${c}`}
            resizeMode="cover"
            source={source}
            style={{
              height: TILE_PX,
              left: c * TILE_PX,
              opacity,
              position: 'absolute',
              top: r * TILE_PX,
              width: TILE_PX,
            }}
          />
        )),
      )}
    </View>
  );
});

/**
 * Airy handmade Unryu Washi sparse kozo fiber SVG layer (180×180 period, single-source paths
 * shared 1:1 with Canvas 2D export). Eliminates the dense gray-blob PNG washout completely.
 */
export const UnryuWashiSparseSvgLayer = memo(function UnryuWashiSparseSvgLayer({
  isDarkPaper,
  opacity,
}: {
  isDarkPaper: boolean;
  opacity: number;
}) {
  const rawId = useId();
  const patId = `washi_${rawId.replace(/[^a-zA-Z0-9]/g, '')}`;
  const darkInk = isDarkPaper ? '#E5E1D8' : '#2E2A25';
  const silkInk = isDarkPaper ? '#F7F4EC' : '#FFFFFF';
  const tile = UNRYU_WASHI_TILE_PX;

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg height="100%" width="100%">
        <Defs>
          <Pattern height={tile} id={patId} patternUnits="userSpaceOnUse" width={tile}>
            {UNRYU_WASHI_FIBER_SEGMENTS.map((seg, idx) => (
              <Path
                d={`M${seg.x0} ${seg.y0} Q${seg.cx} ${seg.cy} ${seg.x1} ${seg.y1}`}
                fill="none"
                key={idx}
                stroke={seg.isSilkHighlight ? silkInk : darkInk}
                strokeLinecap="round"
                strokeOpacity={seg.isSilkHighlight ? (isDarkPaper ? opacity * 0.72 : opacity * 1.65) : opacity}
                strokeWidth={seg.width}
              />
            ))}
          </Pattern>
        </Defs>
        <Rect fill={`url(#${patId})`} height="100%" width="100%" />
      </Svg>
    </View>
  );
});

/**
 * Zero-overhead OTA stub: pure RN/OTA renders NO per-slot `<Svg>` or `<Image>` overlay over artworks.
 */
export const ZineInkIntoPaperOverlay = memo(function ZineInkIntoPaperOverlay(_props: {
  texture: ZinePaperTextureKind;
  isDarkPaper: boolean;
  width: number;
  height: number;
  borderRadius?: number;
}) {
  return null;
});

/**
 * 3-layer soft SVG drop-shadow underlay for `gallery-float` (single-source `GALLERY_FLOAT_SHADOW_SPEC`).
 * Placed strictly BEHIND the artwork (never wraps `SecureImage` in elevation/clipping) so Android Fabric
 * renders tactile floating elevation with zero bitmap blanking.
 */
export const GalleryFloatShadowUnderlay = memo(function GalleryFloatShadowUnderlay({
  width,
  height,
  borderRadius = 2,
  isDarkPaper,
}: {
  width: number;
  height: number;
  borderRadius?: number;
  isDarkPaper: boolean;
}) {
  if (width <= 0 || height <= 0) return null;
  const padX = 10;
  const padTop = 4;
  const padBottom = 16;
  const svgW = width + padX * 2;
  const svgH = height + padTop + padBottom;
  const layers = isDarkPaper ? GALLERY_FLOAT_SHADOW_SPEC.dark : GALLERY_FLOAT_SHADOW_SPEC.light;
  const rimCol = isDarkPaper
    ? GALLERY_FLOAT_SHADOW_SPEC.topRimDark
    : GALLERY_FLOAT_SHADOW_SPEC.topRimLight;

  return (
    <View
      pointerEvents="none"
      style={{
        height: svgH,
        left: -padX,
        position: 'absolute',
        top: -padTop,
        width: svgW,
      }}
    >
      <Svg height={svgH} width={svgW}>
        {layers.map((sh, idx) => (
          <Rect
            fill="#000000"
            fillOpacity={sh.opacity}
            height={height + sh.spread * 2}
            key={idx}
            rx={borderRadius + sh.spread * 0.6}
            width={width + sh.spread * 2}
            x={padX - sh.spread}
            y={padTop + sh.dy - sh.spread * 0.3}
          />
        ))}
        {/* Crisp 0.5px lit upper paper-print lip */}
        <Line
          stroke={rimCol}
          strokeWidth={0.75}
          x1={padX + 1}
          x2={padX + width - 1}
          y1={padTop + 0.5}
          y2={padTop + 0.5}
        />
      </Svg>
    </View>
  );
});

/**
 * Refined soft double-step SVG copperplate intaglio deboss impression (`plate-mark`).
 * Replaces harsh Win95 4-color `borderWidth: 1` boxes with a delicate recessed cotton groove.
 */
export const CopperplateImpressionOverlay = memo(function CopperplateImpressionOverlay({
  width,
  height,
  isDarkPaper,
}: {
  width: number;
  height: number;
  isDarkPaper: boolean;
}) {
  if (width <= 8 || height <= 8) return null;
  const palette = isDarkPaper ? PLATE_MARK_SPEC.dark : PLATE_MARK_SPEC.light;
  const x0 = 1;
  const y0 = 1;
  const x1 = width - 1;
  const y1 = height - 1;

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg height={height} width={width}>
        {/* Soft recessed halo around the impression perimeter */}
        <Rect
          fill="none"
          height={Math.max(1, height - 3)}
          rx={1.5}
          stroke={palette.softHalo}
          strokeWidth={2.4}
          width={Math.max(1, width - 3)}
          x={1.5}
          y={1.5}
        />
        {/* Upper-left shaded press valley */}
        <Path
          d={`M${x0} ${y1} L${x0} ${y0} L${x1} ${y0}`}
          fill="none"
          stroke={palette.outerShadow}
          strokeLinecap="round"
          strokeWidth={0.95}
        />
        {/* Lower-right sunlit cotton ridge */}
        <Path
          d={`M${x1} ${y0} L${x1} ${y1} L${x0} ${y1}`}
          fill="none"
          stroke={palette.innerHighlight}
          strokeLinecap="round"
          strokeWidth={0.95}
        />
      </Svg>
    </View>
  );
});

/**
 * Deep matte museum darkroom backplate (`#0F1013` on light crafts, `#E6E1D7` on dark crafts)
 * with subtle darkroom micro-grain so the studio mat feels like black archival board, not a gray UI box.
 */
export const ZineMatteDarkroomBackplate = memo(function ZineMatteDarkroomBackplate({
  isDarkPaper,
  borderRadius = 4,
}: {
  isDarkPaper: boolean;
  borderRadius?: number;
}) {
  const rawId = useId();
  const patId = `matteGr_${rawId.replace(/[^a-zA-Z0-9]/g, '')}`;
  const spec = useMemo(() => resolveMatteDarkroomSpec(isDarkPaper), [isDarkPaper]);

  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        styles.clipHidden,
        { backgroundColor: spec.bgColor, borderRadius },
      ]}
    >
      <Svg height="100%" width="100%">
        <Defs>
          <Pattern height="22" id={patId} patternUnits="userSpaceOnUse" width="22">
            <Rect fill={spec.grainColor} fillOpacity={spec.grainOpacity} height="1" width="1" x="2" y="4" />
            <Rect fill={spec.grainColor} fillOpacity={spec.grainOpacity * 0.72} height="1" width="1" x="11" y="2" />
            <Rect fill={spec.grainColor} fillOpacity={spec.grainOpacity * 0.85} height="1" width="1" x="18" y="9" />
            <Rect fill={spec.grainColor} fillOpacity={spec.grainOpacity * 0.65} height="1" width="1" x="6" y="14" />
            <Rect fill={spec.grainColor} fillOpacity={spec.grainOpacity * 0.9} height="1" width="1" x="14" y="19" />
          </Pattern>
        </Defs>
        <Rect fill={`url(#${patId})`} height="100%" width="100%" />
      </Svg>
      <View
        style={[
          StyleSheet.absoluteFill,
          {
            borderColor: spec.innerVignetteColor,
            borderRadius,
            borderWidth: StyleSheet.hairlineWidth,
          },
        ]}
      />
    </View>
  );
});

/**
 * Restrained hardcover book spine gutter overlay for dual-page spreads (`horizontal` or `vertical`):
 * - Center trough shadow strictly capped <= rgba(0,0,0,0.18) on light papers (<= 0.28 on dark papers)
 * - Ultra-subtle arched paper catchlights flanking the crease
 * - Outer 2x1dp stepped page-stack thickness lines along the left/right (or top/bottom) flanks
 */
export const ZineBookGutterOverlay = memo(function ZineBookGutterOverlay({
  width,
  height,
  inset = 0,
  orientation = 'horizontal',
  isDarkPaper,
}: {
  width: number;
  height: number;
  inset?: number;
  orientation?: 'horizontal' | 'vertical';
  isDarkPaper: boolean;
}) {
  const spec = useMemo(() => resolveBookGutterSpec(isDarkPaper), [isDarkPaper]);
  if (width <= 0 || height <= 0) return null;

  const isHorizontal = orientation === 'horizontal';
  const span = Math.max(12, Math.round((isHorizontal ? width : height) * spec.gutterSpanRatio));
  const halfSpan = Math.round(span * 0.5);
  const center = Math.round((isHorizontal ? width : height) * 0.5);
  const catchlightSpan = Math.max(8, Math.round(span * 0.85));
  const hostStyle =
    inset > 0
      ? { height, left: inset, position: 'absolute' as const, top: inset, width }
      : StyleSheet.absoluteFill;

  if (isHorizontal) {
    return (
      <View pointerEvents="none" style={hostStyle}>
        <LinearGradient
          colors={['rgba(255,255,255,0)', spec.catchlightColor, 'rgba(255,255,255,0)']}
          end={{ x: 1, y: 0.5 }}
          locations={[0, 0.55, 1]}
          start={{ x: 0, y: 0.5 }}
          style={{
            bottom: 0,
            left: Math.max(0, center - halfSpan - catchlightSpan),
            position: 'absolute',
            top: 0,
            width: catchlightSpan,
          }}
        />
        <LinearGradient
          colors={['rgba(255,255,255,0)', spec.catchlightColor, 'rgba(255,255,255,0)']}
          end={{ x: 1, y: 0.5 }}
          locations={[0, 0.45, 1]}
          start={{ x: 0, y: 0.5 }}
          style={{
            bottom: 0,
            left: center + halfSpan,
            position: 'absolute',
            top: 0,
            width: catchlightSpan,
          }}
        />
        <LinearGradient
          colors={[
            'rgba(0,0,0,0)',
            spec.midShadowColor,
            spec.centerShadowColor,
            spec.midShadowColor,
            'rgba(0,0,0,0)',
          ]}
          end={{ x: 1, y: 0.5 }}
          locations={[0, 0.32, 0.5, 0.68, 1]}
          start={{ x: 0, y: 0.5 }}
          style={{
            bottom: 0,
            left: center - halfSpan,
            position: 'absolute',
            top: 0,
            width: span,
          }}
        />
        <View
          style={{
            backgroundColor: spec.creaseHairlineColor,
            bottom: 0,
            left: center,
            position: 'absolute',
            top: 0,
            width: StyleSheet.hairlineWidth,
          }}
        />
        <View style={[styles.stackEdgeV, { backgroundColor: spec.outerStackEdgePrimary, left: 1 }]} />
        <View style={[styles.stackEdgeV, { backgroundColor: spec.outerStackEdgeSecondary, left: 3 }]} />
        <View style={[styles.stackEdgeV, { backgroundColor: spec.outerStackEdgePrimary, right: 1 }]} />
        <View style={[styles.stackEdgeV, { backgroundColor: spec.outerStackEdgeSecondary, right: 3 }]} />
      </View>
    );
  }

  return (
    <View pointerEvents="none" style={hostStyle}>
      <LinearGradient
        colors={['rgba(255,255,255,0)', spec.catchlightColor, 'rgba(255,255,255,0)']}
        end={{ x: 0.5, y: 1 }}
        locations={[0, 0.55, 1]}
        start={{ x: 0.5, y: 0 }}
        style={{
          height: catchlightSpan,
          left: 0,
          position: 'absolute',
          right: 0,
          top: Math.max(0, center - halfSpan - catchlightSpan),
        }}
      />
      <LinearGradient
        colors={['rgba(255,255,255,0)', spec.catchlightColor, 'rgba(255,255,255,0)']}
        end={{ x: 0.5, y: 1 }}
        locations={[0, 0.45, 1]}
        start={{ x: 0.5, y: 0 }}
        style={{
          height: catchlightSpan,
          left: 0,
          position: 'absolute',
          right: 0,
          top: center + halfSpan,
        }}
      />
      <LinearGradient
        colors={[
          'rgba(0,0,0,0)',
          spec.midShadowColor,
          spec.centerShadowColor,
          spec.midShadowColor,
          'rgba(0,0,0,0)',
        ]}
        end={{ x: 0.5, y: 1 }}
        locations={[0, 0.32, 0.5, 0.68, 1]}
        start={{ x: 0.5, y: 0 }}
        style={{
          height: span,
          left: 0,
          position: 'absolute',
          right: 0,
          top: center - halfSpan,
        }}
      />
      <View
        style={{
          backgroundColor: spec.creaseHairlineColor,
          height: StyleSheet.hairlineWidth,
          left: 0,
          position: 'absolute',
          right: 0,
          top: center,
        }}
      />
      <View style={[styles.stackEdgeH, { backgroundColor: spec.outerStackEdgePrimary, top: 1 }]} />
      <View style={[styles.stackEdgeH, { backgroundColor: spec.outerStackEdgeSecondary, top: 3 }]} />
      <View style={[styles.stackEdgeH, { backgroundColor: spec.outerStackEdgePrimary, bottom: 1 }]} />
      <View style={[styles.stackEdgeH, { backgroundColor: spec.outerStackEdgeSecondary, bottom: 3 }]} />
    </View>
  );
});

/**
 * Reusable 45° beveled museum mat cut-window SVG overlay + 2dp inner cast shadow onto the artwork.
 * Reads single-source `PASSE_PARTOUT_SPEC` shared 1:1 with Canvas 2D export.
 */
export const PassePartoutBevelOverlay = memo(function PassePartoutBevelOverlay({
  innerWidth,
  innerHeight,
  isDarkPaper,
}: {
  innerWidth: number;
  innerHeight: number;
  isDarkPaper: boolean;
}) {
  const b = PASSE_PARTOUT_SPEC.bevelThicknessDp;
  const outerW = innerWidth + b * 2;
  const outerH = innerHeight + b * 2;
  const palette = isDarkPaper ? PASSE_PARTOUT_SPEC.dark : PASSE_PARTOUT_SPEC.light;

  return (
    <View
      pointerEvents="none"
      style={{
        height: outerH,
        left: -b,
        position: 'absolute',
        top: -b,
        width: outerW,
      }}
    >
      <Svg height={outerH} width={outerW}>
        <Polygon points={`0,0 ${outerW},0 ${outerW - b},${b} ${b},${b}`} fill={palette.topLeftBevel} />
        <Polygon points={`0,0 ${b},${b} ${b},${outerH - b} 0,${outerH}`} fill={palette.topLeftBevel} />
        <Polygon points={`${b},${outerH - b} ${outerW - b},${outerH - b} ${outerW},${outerH} 0,${outerH}`} fill={palette.bottomRightBevel} />
        <Polygon points={`${outerW - b},${b} ${outerW},0 ${outerW},${outerH} ${outerW - b},${outerH - b}`} fill={palette.bottomRightBevel} />
        {/* Tight inner cast shadow falling from top-left mat lip onto artwork */}
        <Line stroke={palette.innerCastShadow} strokeWidth={1.6} x1={b} x2={outerW - b} y1={b + 0.8} y2={b + 0.8} />
        <Line stroke={palette.innerCastShadow} strokeWidth={1.5} x1={b + 0.75} x2={b + 0.75} y1={b} y2={outerH - b} />
      </Svg>
    </View>
  );
});

/**
 * Reusable delicate translucent vellum archival corner mounts (`archival-corners`) at all 4 corners.
 * Reads single-source `ARCHIVAL_CORNERS_SPEC` and adapts corner size for compact multi-image tiles.
 */
export const ArchivalCornersOverlay = memo(function ArchivalCornersOverlay({
  width,
  height,
  isDarkPaper,
  compact = false,
}: {
  width: number;
  height: number;
  isDarkPaper: boolean;
  compact?: boolean;
}) {
  const ratio = compact ? ARCHIVAL_CORNERS_SPEC.compactSizeRatio : ARCHIVAL_CORNERS_SPEC.fullSizeRatio;
  const minDp = compact ? ARCHIVAL_CORNERS_SPEC.compactMinDp : ARCHIVAL_CORNERS_SPEC.fullMinDp;
  const maxDp = compact ? ARCHIVAL_CORNERS_SPEC.compactMaxDp : ARCHIVAL_CORNERS_SPEC.fullMaxDp;
  const c = Math.max(minDp, Math.min(maxDp, Math.round(Math.min(width, height) * ratio)));
  const palette = isDarkPaper ? ARCHIVAL_CORNERS_SPEC.dark : ARCHIVAL_CORNERS_SPEC.light;
  const inset = 1.6;

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg height={height} width={width}>
        {/* Top-left pocket */}
        <Path d={`M0 0 L${c + 1.4} 0 L0 ${c + 1.4} Z`} fill={palette.shadow} />
        <Path d={`M0 0 L${c} 0 L0 ${c} Z`} fill={palette.fill} stroke={palette.stroke} strokeWidth={0.65} />
        <Line stroke={palette.crease} strokeWidth={0.55} x1={c - inset} x2={inset} y1={inset} y2={c - inset} />
        {/* Top-right pocket */}
        <Path d={`M${width} 0 L${width - c - 1.4} 0 L${width} ${c + 1.4} Z`} fill={palette.shadow} />
        <Path d={`M${width} 0 L${width - c} 0 L${width} ${c} Z`} fill={palette.fill} stroke={palette.stroke} strokeWidth={0.65} />
        <Line stroke={palette.crease} strokeWidth={0.55} x1={width - c + inset} x2={width - inset} y1={inset} y2={c - inset} />
        {/* Bottom-left pocket */}
        <Path d={`M0 ${height} L${c + 1.4} ${height} L0 ${height - c - 1.4} Z`} fill={palette.shadow} />
        <Path d={`M0 ${height} L${c} ${height} L0 ${height - c} Z`} fill={palette.fill} stroke={palette.stroke} strokeWidth={0.65} />
        <Line stroke={palette.crease} strokeWidth={0.55} x1={c - inset} x2={inset} y1={height - inset} y2={height - c + inset} />
        {/* Bottom-right pocket */}
        <Path d={`M${width} ${height} L${width - c - 1.4} ${height} L${width} ${height - c - 1.4} Z`} fill={palette.shadow} />
        <Path d={`M${width} ${height} L${width - c} ${height} L${width} ${height - c} Z`} fill={palette.fill} stroke={palette.stroke} strokeWidth={0.65} />
        <Line stroke={palette.crease} strokeWidth={0.55} x1={width - c + inset} x2={width - inset} y1={height - inset} y2={height - c + inset} />
      </Svg>
    </View>
  );
});

const styles = StyleSheet.create({
  clipHidden: {
    overflow: 'hidden',
  },
  stackEdgeV: {
    bottom: 0,
    position: 'absolute',
    top: 0,
    width: 1,
  },
  stackEdgeH: {
    height: 1,
    left: 0,
    position: 'absolute',
    right: 0,
  },
});
