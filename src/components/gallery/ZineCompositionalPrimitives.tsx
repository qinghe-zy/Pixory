import { memo, useId, type ReactNode } from 'react';
import { LinearGradient } from 'expo-linear-gradient';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, Line, Pattern, Rect } from 'react-native-svg';

import { typography } from '../../design/tokens';
import { buildBacklitSlideGlowSpec } from '../../services/imagePaletteService';
import type {
  ZineFrameMountStyle,
  ZinePageCompositionSpec,
  ZinePaletteWidgetKind,
  ZinePaperTextureKind,
  ZinePrintMarkKind,
} from '../../utils/zineCompositionSystem';
import type { ZineImageAsset } from '../../utils/zineLayoutEngine';
import {
  resolveEditorialArtworkTitle,
  ZINE_ARTWORK_PRINT_RADIUS,
  type ZinePixelPlacedBlock,
} from '../../utils/zineSpreadPixelLayout';
import {
  PAPER_SURFACE_SPEC,
  PASSE_PARTOUT_SPEC,
  PLATE_MARK_SPEC,
  type ZineMountLayoutMode,
} from '../../utils/zinePhysicalCraft';
import {
  ArchivalCornersOverlay,
  CopperplateImpressionOverlay,
  GalleryFloatShadowUnderlay,
  PassePartoutBevelOverlay,
  TiledRgbaPaperOverlay,
  UnryuWashiSparseSvgLayer,
} from './ZinePaperMaterialLayers';

export interface ZinePrimitiveTheme {
  bg: string;
  cardBg: string;
  inkPrimary: string;
  inkSecondary: string;
  inkMuted: string;
  hairline: string;
  bevelTopLeft: string;
  bevelBottomRight: string;
  grainColor: string;
  grainOpacity: number;
}

/**
 * Restrained archival paper surface (`none`, `grain-subtle`, `cotton-fiber`, `fine-tooth`,
 * `unryu-washi`, `baryta-silver`):
 * - `'none'` renders null (0 nodes, pure crisp paper).
 * - PNG tile & SVG pattern are strictly mutually exclusive (NEVER double-stacked!).
 * - PNG tiles are whispered gently at 0.042–0.072 opacity directly on `<Image>` (zero dirty washout).
 */
export const ZinePaperTextureLayer = memo(function ZinePaperTextureLayer({
  color,
  opacity,
  texture = 'none',
  width,
  height,
}: {
  color: string;
  opacity: number;
  texture?: ZinePaperTextureKind;
  width?: number;
  height?: number;
}) {
  const rawId = useId();
  const patternId = `zineTex_${rawId.replace(/[^a-zA-Z0-9]/g, '')}`;
  if (texture === 'none') {
    return null;
  }
  const isLightInk = color.toUpperCase() === '#FFFFFF';
  const hasExplicitDims = typeof width === 'number' && width > 0 && typeof height === 'number' && height > 0;

  // Airy sparse 180×180 handmade kozo fiber vector layer (replaces blotchy gray PNG washout)
  if (texture === 'unryu-washi') {
    const spec = PAPER_SURFACE_SPEC['unryu-washi'];
    return (
      <UnryuWashiSparseSvgLayer
        isDarkPaper={isLightInk}
        opacity={isLightInk ? spec.darkOpacity : spec.lightOpacity}
      />
    );
  }

  if (hasExplicitDims && (texture === 'cotton-fiber' || texture === 'baryta-silver')) {
    const spec = PAPER_SURFACE_SPEC[texture];
    const pngOpacity = isLightInk ? spec.darkOpacity : spec.lightOpacity;
    return (
      <TiledRgbaPaperOverlay
        height={height}
        opacity={pngOpacity}
        texture={texture}
        width={width}
      />
    );
  }

  const effOpacity = Math.max(0.022, Math.min(0.052, opacity * 1.15));

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg height="100%" width="100%">
        <Defs>
          {texture === 'baryta-silver' ? (
            <Pattern height="28" id={patternId} patternUnits="userSpaceOnUse" width="28">
              {/* Restrained darkroom baryta silver-halide satin micro-grain */}
              <Rect fill={color} fillOpacity={effOpacity * 0.72} height="1" width="1" x="3" y="4" />
              <Rect fill={color} fillOpacity={effOpacity * 0.44} height="1" width="1" x="11" y="2" />
              <Rect fill={color} fillOpacity={effOpacity * 0.8} height="1" width="1" x="19" y="7" />
              <Rect fill={color} fillOpacity={effOpacity * 0.52} height="1" width="1" x="6" y="13" />
              <Rect fill={color} fillOpacity={effOpacity * 0.68} height="1" width="1" x="15" y="16" />
              <Rect fill={color} fillOpacity={effOpacity * 0.46} height="1" width="1" x="24" y="14" />
              <Rect fill={color} fillOpacity={effOpacity * 0.76} height="1" width="1" x="9" y="23" />
              <Rect fill={color} fillOpacity={effOpacity * 0.56} height="1" width="1" x="21" y="25" />
            </Pattern>
          ) : texture === 'cotton-fiber' ? (
            <Pattern height="48" id={patternId} patternUnits="userSpaceOnUse" width="48">
              {/* Organic archival cotton paper fiber threads & subtle pulp tooth (Fabric-safe SVG tile) */}
              <Line stroke={color} strokeOpacity={effOpacity * 0.62} strokeWidth={0.55} x1="2" x2="13" y1="7" y2="8.5" />
              <Line stroke={color} strokeOpacity={effOpacity * 0.52} strokeWidth={0.5} x1="21" x2="34" y1="16" y2="14.5" />
              <Line stroke={color} strokeOpacity={effOpacity * 0.58} strokeWidth={0.55} x1="7" x2="17" y1="31" y2="33" />
              <Line stroke={color} strokeOpacity={effOpacity * 0.48} strokeWidth={0.5} x1="32" x2="43" y1="6" y2="9" />
              <Line stroke={color} strokeOpacity={effOpacity * 0.5} strokeWidth={0.5} x1="26" x2="39" y1="38" y2="36.5" />
              <Line stroke={color} strokeOpacity={effOpacity * 0.4} strokeWidth={0.45} x1="12" x2="14" y1="15" y2="24" />
              <Line stroke={color} strokeOpacity={effOpacity * 0.4} strokeWidth={0.45} x1="40" x2="38.5" y1="21" y2="31" />
              <Rect fill={color} fillOpacity={effOpacity * 0.72} height="1" width="1" x="15" y="11" />
              <Rect fill={color} fillOpacity={effOpacity * 0.62} height="1" width="1" x="30" y="25" />
              <Rect fill={color} fillOpacity={effOpacity * 0.55} height="1" width="1" x="5" y="21" />
              <Rect fill={color} fillOpacity={effOpacity * 0.65} height="1" width="1" x="43" y="42" />
              <Rect fill={color} fillOpacity={effOpacity * 0.58} height="1" width="1" x="19" y="44" />
              <Rect fill={color} fillOpacity={effOpacity * 0.5} height="1" width="1" x="37" y="15" />
            </Pattern>
          ) : texture === 'fine-tooth' ? (
            <Pattern height="24" id={patternId} patternUnits="userSpaceOnUse" width="24">
              {/* Cold-press archival grain tooth with staggered tonal micro-stipple */}
              <Rect fill={color} fillOpacity={effOpacity * 0.85} height="1" width="1" x="2" y="2" />
              <Rect fill={color} fillOpacity={effOpacity * 0.52} height="1" width="1" x="8" y="4" />
              <Rect fill={color} fillOpacity={effOpacity * 0.75} height="1" width="1" x="15" y="2" />
              <Rect fill={color} fillOpacity={effOpacity * 0.6} height="1" width="1" x="21" y="6" />
              <Rect fill={color} fillOpacity={effOpacity * 0.65} height="1" width="1" x="4" y="11" />
              <Rect fill={color} fillOpacity={effOpacity * 0.88} height="1" width="1" x="11" y="10" />
              <Rect fill={color} fillOpacity={effOpacity * 0.5} height="1" width="1" x="18" y="13" />
              <Rect fill={color} fillOpacity={effOpacity * 0.72} height="1" width="1" x="7" y="18" />
              <Rect fill={color} fillOpacity={effOpacity * 0.62} height="1" width="1" x="14" y="20" />
              <Rect fill={color} fillOpacity={effOpacity * 0.78} height="1" width="1" x="22" y="19" />
              <Line stroke={color} strokeOpacity={effOpacity * 0.35} strokeWidth={0.45} x1="3" x2="8" y1="15" y2="15.5" />
              <Line stroke={color} strokeOpacity={effOpacity * 0.35} strokeWidth={0.45} x1="15" x2="21" y1="8" y2="7.5" />
            </Pattern>
          ) : (
            <Pattern height="20" id={patternId} patternUnits="userSpaceOnUse" width="20">
              <Rect fill={color} fillOpacity={effOpacity * 0.9} height="1" width="1" x="1" y="2" />
              <Rect fill={color} fillOpacity={effOpacity * 0.68} height="1" width="1" x="8" y="5" />
              <Rect fill={color} fillOpacity={effOpacity * 0.92} height="1" width="1" x="15" y="1" />
              <Rect fill={color} fillOpacity={effOpacity * 0.58} height="1" width="1" x="5" y="12" />
              <Rect fill={color} fillOpacity={effOpacity * 0.84} height="1" width="1" x="13" y="11" />
              <Rect fill={color} fillOpacity={effOpacity * 0.65} height="1" width="1" x="18" y="16" />
              <Rect fill={color} fillOpacity={effOpacity * 0.76} height="1" width="1" x="3" y="18" />
              <Rect fill={color} fillOpacity={effOpacity * 0.55} height="1" width="1" x="10" y="17" />
            </Pattern>
          )}
        </Defs>
        <Rect fill={`url(#${patternId})`} height="100%" width="100%" />
      </Svg>
    </View>
  );
});

/**
 * Curated 5-mount physical gallery framing wrapper (`none`, `gallery-float`, `passe-partout`,
 * `plate-mark`, `archival-corners`) with layout-aware `mountMode` (`full` | `compact` | `group-plate`):
 * - Zero ugly black boxes, zero Win95 hard borders, zero nested `overflow: 'hidden'` around `SecureImage`.
 * - Preserves identical 2-View tree depth around `children` so mount changes NEVER unmount `SecureImage`.
 */
export const ZineMountedFrame = memo(function ZineMountedFrame({
  width,
  height,
  mount = 'none',
  mountMode = 'full',
  isDarkPaper = false,
  theme,
  backlitGlowHex,
  onPress,
  onPressIn,
  children,
}: {
  width: number;
  height: number;
  mount?: ZineFrameMountStyle;
  mountMode?: ZineMountLayoutMode;
  paperTexture?: ZinePaperTextureKind;
  isDarkPaper?: boolean;
  theme: ZinePrimitiveTheme;
  /** Optional artwork dominant hex to cast a restrained 1px cold-light rim glow on dark archival papers. */
  backlitGlowHex?: string | null;
  onPress?: () => void;
  onPressIn?: () => void;
  children: ReactNode;
}) {
  const isCompact = mountMode === 'compact';
  const effectiveMount: ZineFrameMountStyle =
    mountMode === 'unsupported' || mountMode === 'group-plate' ? 'none' : mount;

  const backlitSpec = backlitGlowHex ? buildBacklitSlideGlowSpec(backlitGlowHex) : null;
  const backlitOuterOverride =
    backlitSpec && effectiveMount === 'none'
      ? {
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: backlitSpec.hairlineRgba,
        }
      : null;

  const { outerStyle, innerStyle, innerW, innerH } = (() => {
    const aspectRatio = width / Math.max(1, height);

    if (effectiveMount === 'passe-partout') {
      const padRatio = isCompact
        ? PASSE_PARTOUT_SPEC.compactPadRatio
        : PASSE_PARTOUT_SPEC.fullPadRatio;
      const minPad = isCompact ? PASSE_PARTOUT_SPEC.compactPadMinDp : PASSE_PARTOUT_SPEC.fullPadMinDp;
      const maxPad = isCompact ? PASSE_PARTOUT_SPEC.compactPadMaxDp : PASSE_PARTOUT_SPEC.fullPadMaxDp;
      const pad = Math.max(minPad, Math.min(maxPad, Math.round(Math.min(width, height) * padRatio)));
      const availW = Math.max(36, width - pad * 2);
      const availH = Math.max(36, height - pad * 2);
      let computedW = availW;
      let computedH = Math.round(computedW / aspectRatio);
      if (computedH > availH) {
        computedH = availH;
        computedW = Math.round(computedH * aspectRatio);
      }
      const safeW = Math.max(36, computedW);
      const safeH = Math.max(36, computedH);
      const matPalette = isDarkPaper ? PASSE_PARTOUT_SPEC.dark : PASSE_PARTOUT_SPEC.light;
      return {
        innerW: safeW,
        innerH: safeH,
        outerStyle: [
          styles.passePartoutOuter,
          {
            width,
            height,
            backgroundColor: matPalette.matBg,
            borderColor: matPalette.outerBorder,
            borderRadius: ZINE_ARTWORK_PRINT_RADIUS,
          },
        ],
        innerStyle: [
          styles.passePartoutWindowInner,
          {
            width: safeW,
            height: safeH,
            borderRadius: 0,
          },
        ],
      };
    }

    if (effectiveMount === 'plate-mark') {
      // Inset copperplate intaglio deboss impression (stays strictly inside slot bounds -> zero neighbor overlap)
      const pad = Math.max(
        PLATE_MARK_SPEC.padMinDp,
        Math.min(PLATE_MARK_SPEC.padMaxDp, Math.round(Math.min(width, height) * PLATE_MARK_SPEC.padRatio)),
      );
      const availW = Math.max(36, width - pad * 2);
      const availH = Math.max(36, height - pad * 2);
      let computedW = availW;
      let computedH = Math.round(computedW / aspectRatio);
      if (computedH > availH) {
        computedH = availH;
        computedW = Math.round(computedH * aspectRatio);
      }
      const safeW = Math.max(36, computedW);
      const safeH = Math.max(36, computedH);
      return {
        innerW: safeW,
        innerH: safeH,
        outerStyle: [
          styles.plateMarkHost,
          {
            width,
            height,
          },
        ],
        innerStyle: [
          styles.galleryFloatClip,
          {
            width: safeW,
            height: safeH,
            borderRadius: ZINE_ARTWORK_PRINT_RADIUS,
          },
        ],
      };
    }

    if (effectiveMount === 'archival-corners') {
      return {
        innerW: width,
        innerH: height,
        outerStyle: [
          styles.rawBevelOuter,
          {
            width,
            height,
            borderRadius: ZINE_ARTWORK_PRINT_RADIUS,
          },
        ],
        innerStyle: [
          styles.galleryFloatClip,
          {
            width,
            height,
            borderRadius: ZINE_ARTWORK_PRINT_RADIUS,
          },
        ],
      };
    }

    if (effectiveMount === 'gallery-float') {
      return {
        innerW: width,
        innerH: height,
        outerStyle: [
          styles.rawBevelOuter,
          {
            width,
            height,
            borderRadius: ZINE_ARTWORK_PRINT_RADIUS,
          },
        ],
        innerStyle: [
          styles.galleryFloatClip,
          {
            width,
            height,
            borderRadius: ZINE_ARTWORK_PRINT_RADIUS,
          },
        ],
      };
    }

    // Pure frameless presentation (`none` and gracefully migrated legacy IDs: 0 borders, 0 shadows, identical 2-View depth)
    return {
      innerW: width,
      innerH: height,
      outerStyle: [
        styles.rawBevelOuter,
        {
          width,
          height,
          borderRadius: 0,
        },
      ],
      innerStyle: [
        styles.galleryFloatClip,
        {
          width,
          height,
          borderRadius: 0,
        },
      ],
    };
  })();

  const inner = (
    <View style={[outerStyle, backlitOuterOverride]}>
      {effectiveMount === 'gallery-float' || effectiveMount === 'passe-partout' ? (
        <GalleryFloatShadowUnderlay
          borderRadius={ZINE_ARTWORK_PRINT_RADIUS}
          height={height}
          isDarkPaper={isDarkPaper}
          width={width}
        />
      ) : null}
      {effectiveMount === 'plate-mark' ? (
        <CopperplateImpressionOverlay height={height} isDarkPaper={isDarkPaper} width={width} />
      ) : null}
      <View style={innerStyle}>
        {children}
        {effectiveMount === 'passe-partout' ? (
          <PassePartoutBevelOverlay
            innerHeight={innerH}
            innerWidth={innerW}
            isDarkPaper={isDarkPaper}
          />
        ) : null}
        {effectiveMount === 'archival-corners' ? (
          <ArchivalCornersOverlay
            compact={isCompact}
            height={innerH}
            isDarkPaper={isDarkPaper}
            width={innerW}
          />
        ) : null}
      </View>
    </View>
  );

  if (!onPress) {
    return inner;
  }

  return (
    <Pressable
      onPress={onPress}
      onPressIn={onPressIn}
      style={({ pressed }) => [{ width, height }, pressed && styles.pressed]}
    >
      {inner}
    </Pressable>
  );
});

/**
 * Multi-form archival palette swatch widget (`proportional-bar`, `pantone-strip`, `dot-matrix`).
 */
export const ZinePaletteWidget = memo(function ZinePaletteWidget({
  hexes,
  kind,
  theme,
}: {
  hexes: ReadonlyArray<string>;
  kind: ZinePaletteWidgetKind;
  theme: ZinePrimitiveTheme;
}) {
  if (kind === 'none' || hexes.length === 0) return null;
  const shown = hexes.slice(0, 5);

  if (kind === 'proportional-bar') {
    const weights = [38, 26, 17, 11, 8];
    return (
      <View style={[styles.propBarWrap, { borderColor: theme.hairline }]}>
        {shown.map((hex, i) => (
          <View
            key={`${hex}-${i}`}
            style={{ flex: weights[i] ?? 10, height: 6, backgroundColor: hex }}
          />
        ))}
      </View>
    );
  }

  if (kind === 'pantone-strip') {
    return (
      <View style={styles.pantoneRow}>
        {shown.slice(0, 4).map((hex, i) => (
          <View
            key={`${hex}-${i}`}
            style={[styles.pantoneChip, { borderColor: theme.hairline }]}
          >
            <View style={[styles.pantoneSwatch, { backgroundColor: hex }]} />
            <Text allowFontScaling={false} maxFontSizeMultiplier={1} numberOfLines={1} style={[styles.pantoneCode, { color: theme.inkMuted }]}>
              {hex.replace('#', '').slice(0, 6)}
            </Text>
          </View>
        ))}
      </View>
    );
  }

  // `dot-matrix`
  return (
    <View style={styles.dotMatrixRow}>
      {shown.map((hex, i) => (
        <View
          key={`${hex}-${i}`}
          style={[styles.dotMatrixCircle, { backgroundColor: hex, borderColor: theme.hairline }]}
        />
      ))}
    </View>
  );
});

/**
 * Restrained editorial print & bookbinding vector marks (`crop-marks`, `registration-cross`, `spine-crease`).
 */
export const ZinePrintMarksLayer = memo(function ZinePrintMarksLayer({
  marks,
  theme,
  stageWidth,
  stageHeight,
  topInset,
  bottomInset,
}: {
  marks: ReadonlyArray<ZinePrintMarkKind>;
  theme: ZinePrimitiveTheme;
  stageWidth: number;
  stageHeight: number;
  topInset: number;
  bottomInset: number;
}) {
  if (marks.length === 0) return null;
  const hasCrop = marks.includes('crop-marks');
  const hasCross = marks.includes('registration-cross');
  const hasSpine = marks.includes('spine-crease');
  const mTop = topInset + 48;
  const mBottom = bottomInset + 58;
  const mSide = 14;
  const len = 10;

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {hasSpine ? (
        // Subtle left-edge bookbinding shadow (NEVER draws a mid-screen vertical crease slicing solo artworks!)
        <LinearGradient
          colors={[theme.grainColor, 'rgba(0,0,0,0)']}
          end={{ x: 1, y: 0.5 }}
          locations={[0, 1]}
          start={{ x: 0, y: 0.5 }}
          style={[
            styles.spineEdgeShadow,
            {
              opacity: 0.04,
            },
          ]}
        />
      ) : null}

      {hasCrop ? (
        <>
          <View style={[styles.cropCorner, { top: mTop, left: mSide, width: len, height: len, borderTopWidth: StyleSheet.hairlineWidth, borderLeftWidth: StyleSheet.hairlineWidth, borderColor: theme.hairline }]} />
          <View style={[styles.cropCorner, { top: mTop, right: mSide, width: len, height: len, borderTopWidth: StyleSheet.hairlineWidth, borderRightWidth: StyleSheet.hairlineWidth, borderColor: theme.hairline }]} />
          <View style={[styles.cropCorner, { bottom: mBottom, left: mSide, width: len, height: len, borderBottomWidth: StyleSheet.hairlineWidth, borderLeftWidth: StyleSheet.hairlineWidth, borderColor: theme.hairline }]} />
          <View style={[styles.cropCorner, { bottom: mBottom, right: mSide, width: len, height: len, borderBottomWidth: StyleSheet.hairlineWidth, borderRightWidth: StyleSheet.hairlineWidth, borderColor: theme.hairline }]} />
        </>
      ) : null}

      {hasCross ? (
        <View style={[styles.regCrossWrap, { top: Math.round(stageHeight * 0.5) - 6, left: 6 }]}>
          <View style={[styles.regCrossH, { backgroundColor: theme.hairline }]} />
          <View style={[styles.regCrossV, { backgroundColor: theme.hairline }]} />
        </View>
      ) : null}
    </View>
  );
});

/**
 * Renders collision-free editorial typography blocks inside exact pixel-solved negative-space pockets.
 * Printed directly onto the paper texture (zero opaque white floating sticker boxes),
 * filtering out meaningless numeric/camera filenames.
 */
export const ZineEditorialBlocksLayer = memo(function ZineEditorialBlocksLayer({
  blocks,
  paletteWidget = 'dot-matrix',
  primaryImage,
  ipName,
  volumeIndex = 0,
  plateLabel,
  pageNumber,
  aspectCode,
  dateCode,
  accentHexes,
  theme,
}: {
  blocks: ReadonlyArray<ZinePixelPlacedBlock>;
  paletteWidget?: ZinePaletteWidgetKind;
  primaryImage?: ZineImageAsset;
  ipName?: string;
  volumeIndex?: number;
  plateLabel: string;
  pageNumber: number;
  aspectCode: string;
  dateCode: string;
  accentHexes: ReadonlyArray<string>;
  theme: ZinePrimitiveTheme;
}) {
  if (blocks.length === 0) {
    return null;
  }

  // Filter meaningless system filenames (e.g. `1000490478`, `IMG_1234`, UUIDs) — fall back gracefully to collection name
  const curatedTitle = resolveEditorialArtworkTitle(primaryImage?.originalFilename);
  const displayTitle = curatedTitle ?? ipName?.trim() ?? null;
  const hasSideIndex = blocks.some((b) => b.kind === 'editorial-side-index');
  const primaryHex = primaryImage?.dominantHex?.toUpperCase() || accentHexes[0] || '#888888';
  const shortDate = dateCode.length >= 10 ? dateCode.slice(2) : dateCode;

  const renderBlock = (block: ZinePixelPlacedBlock, idx: number) => {
    const { x: left, y: top, w: width, h: height } = block.rect;

    if (block.kind === 'folio-header') {
      return (
        <View
          key={`blk-${idx}-${block.kind}`}
          pointerEvents="none"
          style={[
            styles.blockAbs,
            styles.folioHeaderWrap,
            { left, top, width, height, borderBottomColor: theme.hairline },
          ]}
        >
          <Text allowFontScaling={false} maxFontSizeMultiplier={1} numberOfLines={1} style={[styles.folioHeaderMono, { color: theme.inkMuted }]}>
            {(ipName?.trim() || 'PIXORY ARCHIVE').toUpperCase()}  ·  VOL.{String(volumeIndex + 1).padStart(2, '0')}
          </Text>
          <Text allowFontScaling={false} maxFontSizeMultiplier={1} style={[styles.folioHeaderOrdinal, { color: theme.inkSecondary }]}>
            {String(pageNumber).padStart(2, '0')}
          </Text>
        </View>
      );
    }

    if (block.kind === 'editorial-side-index') {
      const isRightMargin = block.zone === 'right-margin';
      return (
        <View
          key={`blk-${idx}-${block.kind}`}
          pointerEvents="none"
          style={[
            styles.blockAbs,
            styles.sideIndexCol,
            isRightMargin
              ? {
                  left,
                  top,
                  width,
                  height,
                  borderLeftColor: theme.hairline,
                  borderLeftWidth: StyleSheet.hairlineWidth,
                  paddingLeft: 10,
                  alignItems: 'flex-start',
                }
              : {
                  left,
                  top,
                  width,
                  height,
                  borderRightColor: theme.hairline,
                  borderRightWidth: StyleSheet.hairlineWidth,
                  paddingRight: 10,
                  alignItems: 'flex-end',
                },
          ]}
        >
          <Text allowFontScaling={false} maxFontSizeMultiplier={1} numberOfLines={1} style={[styles.sideIndexPlate, { color: theme.inkMuted }]}>
            {plateLabel}
          </Text>
          <View style={styles.sideIndexMid}>
            <Text allowFontScaling={false} maxFontSizeMultiplier={1} numberOfLines={1} style={[styles.sideIndexMono, { color: theme.inkSecondary }]}>
              {aspectCode} / {String(pageNumber).padStart(2, '0')}
            </Text>
            <Text allowFontScaling={false} maxFontSizeMultiplier={1} numberOfLines={1} style={[styles.sideIndexMono, { color: theme.inkMuted }]}>
              {shortDate}
            </Text>
          </View>
          <ZinePaletteWidget
            hexes={accentHexes}
            kind="dot-matrix"
            theme={theme}
          />
        </View>
      );
    }

    if (block.kind === 'watermark-folio') {
      return (
        <View
          key={`blk-${idx}-${block.kind}`}
          pointerEvents="none"
          style={[
            styles.blockAbs,
            {
              left,
              top,
              width,
              height,
              alignItems: block.align === 'right' ? 'flex-end' : 'flex-start',
              justifyContent: 'center',
            },
          ]}
        >
          <Text
            allowFontScaling={false}
            maxFontSizeMultiplier={1}
            style={[
              styles.watermarkFolioText,
              { color: theme.inkPrimary, opacity: 0.085 },
            ]}
          >
            {String(pageNumber).padStart(2, '0')}
          </Text>
        </View>
      );
    }

    if (block.kind === 'vertical-margin') {
      return (
        <View
          key={`blk-${idx}-${block.kind}`}
          pointerEvents="none"
          style={[
            styles.blockAbs,
            styles.verticalMarginWrap,
            { left, top, width, height },
          ]}
        >
          <View style={styles.verticalRotatedBox}>
            <Text allowFontScaling={false} maxFontSizeMultiplier={1} numberOfLines={1} style={[styles.verticalMarginText, { color: theme.inkMuted }]}>
              {plateLabel}  ·  {aspectCode}  ·  {primaryHex}
            </Text>
          </View>
        </View>
      );
    }

    if (block.kind === 'swiss-spec-grid') {
      return (
        <View
          key={`blk-${idx}-${block.kind}`}
          pointerEvents="none"
          style={[
            styles.blockAbs,
            { left, top, width, height, justifyContent: 'center' },
          ]}
        >
          <View style={[styles.specTable, { borderColor: theme.hairline }]}>
            <View style={[styles.specRow, { borderBottomColor: theme.hairline }]}>
              <Text allowFontScaling={false} maxFontSizeMultiplier={1} style={[styles.specKey, { color: theme.inkMuted }]}>INDEX</Text>
              <Text allowFontScaling={false} maxFontSizeMultiplier={1} numberOfLines={1} style={[styles.specVal, { color: theme.inkPrimary }]}>{plateLabel}</Text>
              <Text allowFontScaling={false} maxFontSizeMultiplier={1} style={[styles.specKey, { color: theme.inkMuted }]}>RATIO</Text>
              <Text allowFontScaling={false} maxFontSizeMultiplier={1} numberOfLines={1} style={[styles.specVal, { color: theme.inkSecondary }]}>{aspectCode}</Text>
            </View>
            <View style={styles.specRow}>
              <Text allowFontScaling={false} maxFontSizeMultiplier={1} style={[styles.specKey, { color: theme.inkMuted }]}>TONE</Text>
              <Text allowFontScaling={false} maxFontSizeMultiplier={1} numberOfLines={1} style={[styles.specVal, { color: theme.inkSecondary }]}>{primaryHex}</Text>
              <Text allowFontScaling={false} maxFontSizeMultiplier={1} style={[styles.specKey, { color: theme.inkMuted }]}>DATE</Text>
              <Text allowFontScaling={false} maxFontSizeMultiplier={1} numberOfLines={1} style={[styles.specVal, { color: theme.inkMuted }]}>{dateCode}</Text>
            </View>
          </View>
          {paletteWidget !== 'none' ? (
            <View style={styles.blockPaletteRow}>
              <ZinePaletteWidget hexes={accentHexes} kind={paletteWidget} theme={theme} />
            </View>
          ) : null}
        </View>
      );
    }

    if (block.kind === 'cinema-title-band') {
      return (
        <View
          key={`blk-${idx}-${block.kind}`}
          pointerEvents="none"
          style={[
            styles.blockAbs,
            { left, top, width, height, justifyContent: 'center', alignItems: 'center' },
          ]}
        >
          <View style={[styles.cinemaRule, { backgroundColor: theme.hairline }]} />
          {curatedTitle ? (
            <>
              <Text
                allowFontScaling={false}
                maxFontSizeMultiplier={1}
                numberOfLines={1}
                style={[
                  styles.cinemaTitleText,
                  typography.resolveGalleryTitleFontStyle(curatedTitle, 11.5, { allowLatinSerif: true }),
                  { color: theme.inkPrimary, letterSpacing: 2.2 },
                ]}
              >
                {curatedTitle.toUpperCase()}
              </Text>
              <Text allowFontScaling={false} maxFontSizeMultiplier={1} numberOfLines={1} style={[styles.cinemaSubText, { color: theme.inkMuted }]}>
                {plateLabel}  ·  {aspectCode}  ·  {dateCode}
              </Text>
            </>
          ) : (
            <Text
              allowFontScaling={false}
              maxFontSizeMultiplier={1}
              numberOfLines={1}
              style={[
                styles.cinemaTitleText,
                { color: theme.inkSecondary, fontFamily: typography.family.numeric },
              ]}
            >
              {plateLabel}  ·  {aspectCode}  ·  {dateCode}
            </Text>
          )}
          <View style={[styles.cinemaRule, { backgroundColor: theme.hairline }]} />
        </View>
      );
    }

    // Default `wall-label`: transparent museum plinth printed directly onto paper (zero opaque white box).
    // When paired with `editorial-side-index`, omits duplicate PLATE/swatches for clean museum balance.
    return (
      <View
        key={`blk-${idx}-${block.kind}`}
        pointerEvents="none"
        style={[
          styles.blockAbs,
          {
            left,
            top,
            width,
            height,
            justifyContent: 'center',
          },
        ]}
      >
        <View
          style={[
            styles.wallPlinthRow,
            !hasSideIndex && { borderTopColor: theme.hairline, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10 },
          ]}
        >
          <View style={styles.wallPlinthLeft}>
            {displayTitle ? (
              <Text
                allowFontScaling={false}
                maxFontSizeMultiplier={1}
                numberOfLines={1}
                style={[
                  styles.wallLabelTitle,
                  typography.resolveGalleryTitleFontStyle(displayTitle, 11.5, { allowLatinSerif: true }),
                  { color: theme.inkPrimary },
                ]}
              >
                {displayTitle}
              </Text>
            ) : null}
            <Text
              allowFontScaling={false}
              maxFontSizeMultiplier={1}
              numberOfLines={1}
              style={[
                displayTitle ? styles.wallLabelMeta : styles.wallLabelMetaPrimary,
                { color: displayTitle ? theme.inkMuted : theme.inkSecondary },
              ]}
            >
              {hasSideIndex
                ? `${aspectCode}  ·  ${dateCode}`
                : `${plateLabel}  ·  ${aspectCode}  ·  ${dateCode}`}
            </Text>
          </View>
          {!hasSideIndex && paletteWidget !== 'none' ? (
            <View style={styles.wallPlinthRight}>
              <ZinePaletteWidget hexes={accentHexes} kind={paletteWidget} theme={theme} />
            </View>
          ) : null}
        </View>
      </View>
    );
  };

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {blocks.map(renderBlock)}
    </View>
  );
});

const styles = StyleSheet.create({
  pressed: {
    opacity: 0.86,
  },
  passePartoutOuter: {
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
  },
  passePartoutWindowInner: {
    overflow: 'visible',
    position: 'relative',
  },
  plateMarkHost: {
    alignItems: 'center',
    backgroundColor: 'transparent',
    justifyContent: 'center',
    position: 'relative',
  },
  rawBevelOuter: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  galleryFloatClip: {
    position: 'relative',
  },
  propBarWrap: {
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    overflow: 'hidden',
    width: 96,
  },
  pantoneRow: {
    flexDirection: 'row',
    gap: 5,
  },
  pantoneChip: {
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 3,
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  pantoneSwatch: {
    height: 7,
    width: 7,
  },
  pantoneCode: {
    fontFamily: typography.family.numeric,
    fontSize: 7.5,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
  dotMatrixRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 5,
  },
  dotMatrixCircle: {
    borderRadius: 99,
    borderWidth: StyleSheet.hairlineWidth,
    height: 6,
    width: 6,
  },
  spineEdgeShadow: {
    bottom: 0,
    left: 0,
    position: 'absolute',
    top: 0,
    width: 14,
  },
  folioHeaderWrap: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: 6,
  },
  folioHeaderMono: {
    flex: 1,
    fontFamily: typography.family.numeric,
    fontSize: 8.5,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    letterSpacing: 1.1,
    marginRight: 8,
  },
  folioHeaderOrdinal: {
    fontFamily: typography.family.serif,
    fontSize: 16,
    includeFontPadding: false,
    letterSpacing: -0.3,
  },
  sideIndexCol: {
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  sideIndexPlate: {
    fontFamily: typography.family.numeric,
    fontSize: 8.5,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    letterSpacing: 0.9,
  },
  sideIndexMid: {
    gap: 3,
  },
  sideIndexMono: {
    fontFamily: typography.family.numeric,
    fontSize: 8.5,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    letterSpacing: 0.5,
  },
  wallPlinthRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
    justifyContent: 'space-between',
    width: '100%',
  },
  wallPlinthLeft: {
    flex: 1,
    gap: 3,
  },
  wallPlinthRight: {
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  cropCorner: {
    position: 'absolute',
  },
  regCrossWrap: {
    alignItems: 'center',
    height: 12,
    justifyContent: 'center',
    position: 'absolute',
    width: 12,
  },
  regCrossH: {
    height: StyleSheet.hairlineWidth,
    position: 'absolute',
    width: 10,
  },
  regCrossV: {
    height: 10,
    position: 'absolute',
    width: StyleSheet.hairlineWidth,
  },
  blockAbs: {
    position: 'absolute',
  },
  watermarkFolioText: {
    fontFamily: typography.family.serif,
    fontSize: 54,
    includeFontPadding: false,
    letterSpacing: -1,
  },
  verticalMarginWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  verticalRotatedBox: {
    transform: [{ rotate: '90deg' }],
    width: 190,
  },
  verticalMarginText: {
    fontFamily: typography.family.numeric,
    fontSize: 8.5,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    letterSpacing: 1.1,
    textAlign: 'center',
  },
  specTable: {
    borderWidth: StyleSheet.hairlineWidth,
    width: '100%',
  },
  specRow: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  specKey: {
    fontFamily: typography.family.numeric,
    fontSize: 8,
    includeFontPadding: false,
    letterSpacing: 0.8,
  },
  specVal: {
    flex: 1,
    fontFamily: typography.family.numeric,
    fontSize: 9,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
  blockPaletteRow: {
    marginTop: 6,
  },
  cinemaRule: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 5,
    width: '72%',
  },
  cinemaTitleText: {
    fontFamily: typography.family.sansMedium,
    fontSize: 11.5,
    includeFontPadding: false,
    letterSpacing: 2.2,
  },
  cinemaSubText: {
    fontFamily: typography.family.numeric,
    fontSize: 8.5,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    letterSpacing: 1.2,
    marginTop: 2,
  },
  wallLabelPrinted: {
    backgroundColor: 'transparent',
    maxWidth: '94%',
    paddingVertical: 2,
  },
  wallLabelTitle: {
    fontFamily: typography.family.sansMedium,
    fontSize: 11.5,
    includeFontPadding: false,
  },
  wallLabelMetaPrimary: {
    fontFamily: typography.family.numeric,
    fontSize: 9.5,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    letterSpacing: 0.9,
  },
  wallLabelMeta: {
    fontFamily: typography.family.numeric,
    fontSize: 8.5,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    letterSpacing: 0.6,
    marginTop: 2,
  },
  wallLabelPalette: {
    marginTop: 5,
  },
});
