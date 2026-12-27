import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { StatusBar as ExpoStatusBar } from 'expo-status-bar';
import { createElement, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, {
  Circle,
  Defs,
  Line,
  Pattern,
  Rect,
} from 'react-native-svg';

import type { ImageListItem, PixorySpace } from '../../database';
import { colors, spacing, typography } from '../../design/tokens';
import { getSkiaModule, isSkiaRuntimeAvailable } from '../../utils/postcardSkiaRuntime';
import {
  CORRIDOR_BACKING_BEVEL_DP,
  CORRIDOR_BACKING_PLATE_HEX,
  CORRIDOR_CORE_FLAT_TOP_POSITIONS,
  CORRIDOR_CORE_FLAT_TOP_WEIGHTS,
  CORRIDOR_FRAMING_DARK_WALL_HEX,
  CORRIDOR_PLACARD_OFFSET_DP,
  CORRIDOR_SHADOW_BLEED_DP,
  CORRIDOR_SOFT_TINT_POSITIONS,
  CORRIDOR_SOFT_TINT_WEIGHTS,
  CORRIDOR_WALL_BASE_HEX,
  CORRIDOR_WALL_GRAIN_OPACITY,
  CORRIDOR_WASH_FLAT_TOP_POSITIONS,
  CORRIDOR_WASH_FLAT_TOP_WEIGHTS,
  SPOTLIGHT_ANGLE_ORDER,
  SPOTLIGHT_ANGLE_SPECS,
  SPOTLIGHT_LAMP_ORDER,
  SPOTLIGHT_LAMP_PRESETS,
  computeCorridorWallWashGeometry,
  computeFramingProjectorRect,
  formatCorridorAspectLabel,
  getNextSpotlightAngle,
  resolveCorridorArtworkBox,
  sanitizeCorridorCaptionTitle,
  type CorridorArtworkBox,
  type FramingProjectorRect,
  type RimEdgeDecaySpec,
  type SpotlightAngleId,
  type SpotlightLampPresetId,
} from '../../utils/spotlightCorridorMath';
import { InWindowModal } from '../InWindowModal';
import { PersonalStealthCurtain } from '../PersonalStealthCurtain';
import { useRouteFocus } from '../RootOverlayPortal';
import { SecureImage } from '../SecureImage';

export interface DarkroomGalleryWalkModalProps {
  visible: boolean;
  images: readonly ImageListItem[];
  initialImageId?: number | null;
  ipName?: string;
  space: PixorySpace;
  onClose: () => void;
  onOpenViewer?: (image: ImageListItem) => void;
}

const SLIDE_SPRING = {
  damping: 28,
  stiffness: 250,
  mass: 0.9,
} as const;

const FRAMING_MORPH_SPRING = {
  damping: 26,
  stiffness: 210,
  mass: 0.88,
} as const;

const AUTO_STROLL_MS = 6000;

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length < 6) {
    return `rgba(234, 228, 216, ${alpha.toFixed(3)})`;
  }
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

/**
 * Minimalist monochrome optical glyph for each lighting angle.
 */
const LampAngleGlyph = memo(function LampAngleGlyph({
  angleId,
  active,
}: {
  angleId: SpotlightAngleId;
  active: boolean;
}) {
  const stroke = active ? '#121316' : 'rgba(240, 237, 232, 0.72)';
  return (
    <Svg height={15} viewBox="0 0 18 16" width={17}>
      {angleId === 'left-45' ? (
        <>
          <Circle cx={4} cy={3} fill={stroke} r={1.5} />
          <Line stroke={stroke} strokeLinecap="round" strokeWidth={1.25} x1={5.5} x2={13.5} y1={4.5} y2={12.5} />
          <Line stroke={stroke} strokeLinecap="round" strokeOpacity={0.42} strokeWidth={1} x1={7} x2={14.5} y1={3} y2={9} />
        </>
      ) : null}
      {angleId === 'overhead' ? (
        <>
          <Line stroke={stroke} strokeLinecap="round" strokeWidth={1.5} x1={6} x2={12} y1={2.5} y2={2.5} />
          <Line stroke={stroke} strokeLinecap="round" strokeWidth={1.25} x1={9} x2={9} y1={4.5} y2={13.5} />
          <Line stroke={stroke} strokeLinecap="round" strokeOpacity={0.42} strokeWidth={1} x1={6.5} x2={4.5} y1={5} y2={12.5} />
          <Line stroke={stroke} strokeLinecap="round" strokeOpacity={0.42} strokeWidth={1} x1={11.5} x2={13.5} y1={5} y2={12.5} />
        </>
      ) : null}
      {angleId === 'right-45' ? (
        <>
          <Circle cx={14} cy={3} fill={stroke} r={1.5} />
          <Line stroke={stroke} strokeLinecap="round" strokeWidth={1.25} x1={12.5} x2={4.5} y1={4.5} y2={12.5} />
          <Line stroke={stroke} strokeLinecap="round" strokeOpacity={0.42} strokeWidth={1} x1={11} x2={3.5} y1={3} y2={9} />
        </>
      ) : null}
      {angleId === 'grazing-wide' ? (
        <>
          <Rect fill="none" height={10} rx={1} stroke={stroke} strokeWidth={1.2} width={12} x={3} y={3} />
          <Rect fill={stroke} fillOpacity={0.28} height={6} rx={0.5} width={8} x={5} y={5} />
        </>
      ) : null}
    </Svg>
  );
});

/**
 * Non-periodic 32x32 prime-scattered 1.5%–2% fine plaster micro-grain overlay.
 * ALWAYS layered strictly ABOVE the wall wash / framing projector to eliminate 8-bit OLED banding
 * without introducing visible repeating grid artifacts on high-DPI displays.
 */
const WALL_GRAIN_DOTS: ReadonlyArray<readonly [number, number, string, number]> = [
  [2, 3, '#FFFFFF', 1.1], [7, 1, '#000000', 1.4], [13, 4, '#FFFFFF', 0.9], [19, 2, '#000000', 1.25],
  [26, 5, '#FFFFFF', 1.05], [30, 2, '#000000', 1.3], [5, 9, '#000000', 1.2], [11, 8, '#FFFFFF', 1.15],
  [17, 10, '#000000', 1.35], [23, 9, '#FFFFFF', 0.95], [29, 11, '#000000', 1.2], [1, 15, '#FFFFFF', 1.0],
  [8, 14, '#000000', 1.3], [15, 16, '#FFFFFF', 1.1], [21, 14, '#000000', 1.25], [27, 17, '#FFFFFF', 0.9],
  [4, 21, '#000000', 1.35], [10, 22, '#FFFFFF', 1.05], [16, 20, '#000000', 1.2], [24, 23, '#FFFFFF', 1.15],
  [31, 21, '#000000', 1.3], [6, 28, '#FFFFFF', 0.95], [14, 27, '#000000', 1.25], [22, 30, '#FFFFFF', 1.05],
  [28, 28, '#000000', 1.35],
];

const CorridorWallGrainOverlay = memo(function CorridorWallGrainOverlay({
  width,
  height,
}: {
  width: number;
  height: number;
}) {
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg height={height} width={width}>
        <Defs>
          <Pattern height="32" id="corridorWallMicroGrain" patternUnits="userSpaceOnUse" width="32">
            {WALL_GRAIN_DOTS.map(([x, y, fill, weight], idx) => (
              <Rect
                fill={fill}
                height="1"
                key={`g-${idx}`}
                opacity={Number((CORRIDOR_WALL_GRAIN_OPACITY * weight).toFixed(4))}
                width="1"
                x={x}
                y={y}
              />
            ))}
          </Pattern>
        </Defs>
        <Rect fill="url(#corridorWallMicroGrain)" height={height} width={width} x={0} y={0} />
      </Svg>
    </View>
  );
});

/**
 * Isolated Skia leaf for genuine Screen/SoftLight wall wash & museum framing-projector field.
 * Strictly renders NO floating overhead cones and NO corner-darkening vignettes.
 */
const SkiaCorridorWallStage = memo(function SkiaCorridorWallStage({
  width,
  height,
  lampPreset,
  angleId,
  activeBox,
  framingRect,
  reducedMotion,
}: {
  width: number;
  height: number;
  lampPreset: SpotlightLampPresetId;
  angleId: SpotlightAngleId;
  activeBox: CorridorArtworkBox;
  framingRect: FramingProjectorRect;
  reducedMotion: boolean;
}) {
  const skiaMod = getSkiaModule();
  const lamp = SPOTLIGHT_LAMP_PRESETS[lampPreset];
  const isFraming = angleId === 'grazing-wide';
  const washGeom = useMemo(
    () => computeCorridorWallWashGeometry(width, height, activeBox, angleId),
    [activeBox, angleId, height, width],
  );
  const washColors = useMemo(
    () =>
      CORRIDOR_WASH_FLAT_TOP_WEIGHTS.map((w) =>
        w <= 0 ? 'rgba(0,0,0,0)' : hexToRgba(lamp.washHex, lamp.screenAlpha * w),
      ),
    [lamp.screenAlpha, lamp.washHex],
  );
  const coreColors = useMemo(
    () =>
      CORRIDOR_CORE_FLAT_TOP_WEIGHTS.map((w) =>
        w <= 0 ? 'rgba(0,0,0,0)' : hexToRgba(lamp.washHex, lamp.coreScreenAlpha * w),
      ),
    [lamp.coreScreenAlpha, lamp.washHex],
  );
  const softTintColors = useMemo(
    () =>
      CORRIDOR_SOFT_TINT_WEIGHTS.map((w) =>
        w <= 0 ? 'rgba(0,0,0,0)' : hexToRgba(lamp.softTintHex, lamp.softLightAlpha * w),
      ),
    [lamp.softLightAlpha, lamp.softTintHex],
  );

  // Smooth elastic morph of the wall-fixed framing projector rectangle as artworks change ratio
  const fxSV = useSharedValue(framingRect.x);
  const fySV = useSharedValue(framingRect.y);
  const fwSV = useSharedValue(framingRect.width);
  const fhSV = useSharedValue(framingRect.height);

  useEffect(() => {
    if (reducedMotion) {
      fxSV.value = framingRect.x;
      fySV.value = framingRect.y;
      fwSV.value = framingRect.width;
      fhSV.value = framingRect.height;
      return;
    }
    fxSV.value = withSpring(framingRect.x, FRAMING_MORPH_SPRING);
    fySV.value = withSpring(framingRect.y, FRAMING_MORPH_SPRING);
    fwSV.value = withSpring(framingRect.width, FRAMING_MORPH_SPRING);
    fhSV.value = withSpring(framingRect.height, FRAMING_MORPH_SPRING);
  }, [fhSV, framingRect.height, framingRect.width, framingRect.x, framingRect.y, fwSV, fxSV, fySV, reducedMotion]);

  if (!skiaMod?.Canvas || !skiaMod.Group || !skiaMod.Rect || !skiaMod.RoundedRect) {
    return null;
  }

  const washTiltRad = (washGeom.washTiltDeg * Math.PI) / 180;
  const coreTiltRad = (washGeom.coreTiltDeg * Math.PI) / 180;
  const baseBg = isFraming ? CORRIDOR_FRAMING_DARK_WALL_HEX : CORRIDOR_WALL_BASE_HEX;

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {createElement(
        skiaMod.Canvas,
        { style: { width, height } },
        // Layer 1: #060607 (or #050507 in framing mode) deep unlit matte charcoal wall
        createElement(skiaMod.Rect, { x: 0, y: 0, width, height, color: baseBg }),

        // Layer 2: Wide-flat-top Sculpted Elliptical Screen/SoftLight Wall Wash OR Fixed Framing Projector pool
        isFraming
          ? createElement(
              skiaMod.Group,
              null,
              // Subtle atmospheric scatter around the framed light pool
              skiaMod.RadialGradient
                ? createElement(
                    skiaMod.Rect,
                    { x: 0, y: 0, width, height, blendMode: 'screen' },
                    createElement(skiaMod.RadialGradient, {
                      c: { x: width * 0.5, y: washGeom.artCenterY },
                      r: Math.max(activeBox.width, activeBox.height) * 0.85,
                      colors: [
                        hexToRgba(lamp.washHex, 0.055),
                        hexToRgba(lamp.washHex, 0.018),
                        'rgba(0,0,0,0)',
                      ],
                      positions: [0, 0.56, 1],
                    }),
                  )
                : null,
              // Museum framing projector: crisp soft-feathered rectangular pool (+17dp around artwork)
              createElement(
                skiaMod.RoundedRect,
                {
                  x: fxSV,
                  y: fySV,
                  width: fwSV,
                  height: fhSV,
                  r: framingRect.cornerRadius,
                  color: lamp.framingWallHex,
                },
                skiaMod.BlurMask
                  ? createElement(skiaMod.BlurMask, { blur: framingRect.featherDp, style: 'normal' })
                  : null,
              ),
              // Inner subtle color-temperature warmth inside the framing pool
              createElement(
                skiaMod.RoundedRect,
                {
                  x: fxSV,
                  y: fySV,
                  width: fwSV,
                  height: fhSV,
                  r: framingRect.cornerRadius,
                  color: hexToRgba(lamp.washHex, 0.08),
                  blendMode: 'softLight',
                },
                skiaMod.BlurMask
                  ? createElement(skiaMod.BlurMask, { blur: framingRect.featherDp * 0.65, style: 'normal' })
                  : null,
              ),
            )
          : skiaMod.RadialGradient
            ? createElement(
                skiaMod.Group,
                null,
                // Primary sculpted elliptical track-spotlight Screen wall wash with wide flat-top
                // plateau (0%–38% holding 86%–100%) so 0–50dp shadow margins stay richly illuminated
                createElement(
                  skiaMod.Group,
                  {
                    origin: { x: washGeom.washCx, y: washGeom.washCy },
                    transform: [
                      { rotate: washTiltRad },
                      { scaleX: washGeom.washScaleX },
                      { scaleY: washGeom.washScaleY },
                    ],
                  },
                  createElement(
                    skiaMod.Rect,
                    {
                      x: -width,
                      y: -height,
                      width: width * 3,
                      height: height * 3,
                      blendMode: 'screen',
                    },
                    createElement(skiaMod.RadialGradient, {
                      c: { x: washGeom.washCx, y: washGeom.washCy },
                      r: washGeom.washRadius,
                      colors: washColors,
                      positions: CORRIDOR_WASH_FLAT_TOP_POSITIONS as number[],
                    }),
                  ),
                ),
                // Extended wall-core lift directly behind artwork & 60–90dp shadow-receiving zone
                createElement(
                  skiaMod.Group,
                  {
                    origin: { x: washGeom.coreCx, y: washGeom.coreCy },
                    transform: [
                      { rotate: coreTiltRad },
                      { scaleX: washGeom.coreScaleX },
                      { scaleY: washGeom.coreScaleY },
                    ],
                  },
                  createElement(
                    skiaMod.Rect,
                    {
                      x: -width,
                      y: -height,
                      width: width * 3,
                      height: height * 3,
                      blendMode: 'screen',
                    },
                    createElement(skiaMod.RadialGradient, {
                      c: { x: washGeom.coreCx, y: washGeom.coreCy },
                      r: washGeom.coreRadius,
                      colors: coreColors,
                      positions: CORRIDOR_CORE_FLAT_TOP_POSITIONS as number[],
                    }),
                  ),
                ),
                // Directional SoftLight tonal richness anchoring lamp color temperature onto lit wall
                createElement(
                  skiaMod.Group,
                  {
                    origin: { x: washGeom.coreCx, y: washGeom.coreCy },
                    transform: [
                      { rotate: coreTiltRad },
                      { scaleX: washGeom.coreScaleX },
                      { scaleY: washGeom.coreScaleY },
                    ],
                  },
                  createElement(
                    skiaMod.Rect,
                    {
                      x: -width,
                      y: -height,
                      width: width * 3,
                      height: height * 3,
                      blendMode: 'softLight',
                    },
                    createElement(skiaMod.RadialGradient, {
                      c: { x: washGeom.coreCx, y: washGeom.coreCy },
                      r: washGeom.coreRadius,
                      colors: softTintColors,
                      positions: CORRIDOR_SOFT_TINT_POSITIONS as number[],
                    }),
                  ),
                ),
              )
            : null,
      )}
    </View>
  );
});

/**
 * Corridor Wall Background with honest 2D fallback (no fake volumetric SVG cones)
 * and top-layered 1.5%–2% micro-grain anti-banding dither strictly ABOVE the light wash.
 */
const CorridorWallBackdrop = memo(function CorridorWallBackdrop({
  width,
  height,
  lampPreset,
  angleId,
  activeBox,
  reducedMotion,
  skiaAvailable,
}: {
  width: number;
  height: number;
  lampPreset: SpotlightLampPresetId;
  angleId: SpotlightAngleId;
  activeBox: CorridorArtworkBox;
  reducedMotion: boolean;
  skiaAvailable: boolean;
}) {
  const lamp = SPOTLIGHT_LAMP_PRESETS[lampPreset];
  const isFraming = angleId === 'grazing-wide';
  const framingRect = useMemo(
    () => computeFramingProjectorRect(width, height, activeBox, 17, 13),
    [activeBox, height, width],
  );

  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        { backgroundColor: isFraming ? CORRIDOR_FRAMING_DARK_WALL_HEX : CORRIDOR_WALL_BASE_HEX },
      ]}
    >
      {skiaAvailable ? (
        <SkiaCorridorWallStage
          activeBox={activeBox}
          angleId={angleId}
          framingRect={framingRect}
          height={height}
          lampPreset={lampPreset}
          reducedMotion={reducedMotion}
          width={width}
        />
      ) : isFraming ? (
        // Honest 2D non-Skia framing mat: clean stepped rectangular illuminated wall panel
        <View
          style={[
            styles.fallbackFramingMat,
            {
              backgroundColor: lamp.framingWallHex,
              borderRadius: framingRect.cornerRadius,
              height: framingRect.height,
              left: framingRect.x,
              top: framingRect.y,
              width: framingRect.width,
            },
          ]}
        />
      ) : null}

      {/* Layer 3: 1.5%–2% high-frequency noise grain strictly ABOVE wall wash / framing pool */}
      <CorridorWallGrainOverlay height={height} width={width} />
    </View>
  );
});

/**
 * Isolated Skia leaf rendering true dual-layer directional cast shadows (tight contact + wide penumbra)
 * inside an `80dp` bleed canvas so `24dp` offset + `20dp` sigma blur never clips on bright walls.
 * Smoothly glides shadow vectors on the UI thread when switching lamp angles.
 */
const SkiaDualCastShadow = memo(function SkiaDualCastShadow({
  width,
  height,
  angleId,
  slotIndex,
  scrollProgressSV,
  reducedMotion,
}: {
  width: number;
  height: number;
  angleId: SpotlightAngleId;
  slotIndex: number;
  scrollProgressSV: SharedValue<number>;
  reducedMotion: boolean;
}) {
  const skiaMod = getSkiaModule();
  const baseShadows = SPOTLIGHT_ANGLE_SPECS[angleId].shadows;
  const bleed = CORRIDOR_SHADOW_BLEED_DP;
  const canvasW = width + bleed * 2;
  const canvasH = height + bleed * 2;

  const contactDxSV = useSharedValue(baseShadows.contact.dx);
  const contactDySV = useSharedValue(baseShadows.contact.dy);
  const penumbraDxSV = useSharedValue(baseShadows.penumbra.dx);
  const penumbraDySV = useSharedValue(baseShadows.penumbra.dy);

  useEffect(() => {
    if (reducedMotion) {
      contactDxSV.value = baseShadows.contact.dx;
      contactDySV.value = baseShadows.contact.dy;
      penumbraDxSV.value = baseShadows.penumbra.dx;
      penumbraDySV.value = baseShadows.penumbra.dy;
      return;
    }
    const cfg = { duration: 240, easing: Easing.out(Easing.cubic) };
    contactDxSV.value = withTiming(baseShadows.contact.dx, cfg);
    contactDySV.value = withTiming(baseShadows.contact.dy, cfg);
    penumbraDxSV.value = withTiming(baseShadows.penumbra.dx, cfg);
    penumbraDySV.value = withTiming(baseShadows.penumbra.dy, cfg);
  }, [
    baseShadows.contact.dx,
    baseShadows.contact.dy,
    baseShadows.penumbra.dx,
    baseShadows.penumbra.dy,
    contactDxSV,
    contactDySV,
    penumbraDxSV,
    penumbraDySV,
    reducedMotion,
  ]);

  const contactX = useDerivedValue(() => {
    const offset = Math.max(-1.5, Math.min(1.5, slotIndex - scrollProgressSV.value));
    const dx = Math.max(-12, Math.min(12, contactDxSV.value - offset * 3));
    return bleed + dx;
  }, [bleed, slotIndex]);

  const contactY = useDerivedValue(() => bleed + contactDySV.value, [bleed]);

  const penumbraX = useDerivedValue(() => {
    const offset = Math.max(-1.5, Math.min(1.5, slotIndex - scrollProgressSV.value));
    const dx = Math.max(-36, Math.min(36, penumbraDxSV.value - offset * 10));
    return bleed + dx;
  }, [bleed, slotIndex]);

  const penumbraY = useDerivedValue(() => bleed + penumbraDySV.value, [bleed]);

  if (!skiaMod?.Canvas || !skiaMod.RoundedRect) {
    return null;
  }

  return (
    <View
      pointerEvents="none"
      style={{
        height: canvasH,
        left: -bleed,
        position: 'absolute',
        top: -bleed,
        width: canvasW,
      }}
    >
      {createElement(
        skiaMod.Canvas,
        { style: { width: canvasW, height: canvasH } },
        // Outer wide soft directional penumbra shadow
        createElement(
          skiaMod.RoundedRect,
          {
            x: penumbraX,
            y: penumbraY,
            width,
            height,
            r: 2,
            color: `rgba(0, 0, 0, ${baseShadows.penumbra.opacity.toFixed(2)})`,
          },
          skiaMod.BlurMask
            ? createElement(skiaMod.BlurMask, { blur: baseShadows.penumbra.blur, style: 'normal' })
            : null,
        ),
        // Inner tight dark contact shadow grounding the frame onto the wall
        createElement(
          skiaMod.RoundedRect,
          {
            x: contactX,
            y: contactY,
            width,
            height,
            r: 2,
            color: `rgba(0, 0, 0, ${baseShadows.contact.opacity.toFixed(2)})`,
          },
          skiaMod.BlurMask
            ? createElement(skiaMod.BlurMask, { blur: baseShadows.contact.blur, style: 'normal' })
            : null,
        ),
      )}
    </View>
  );
});

/**
 * 1px directional fading specular rim light riding on the 2dp micro-bevel backing plate.
 * Peaks nearest the light source and attenuates smoothly to 0 along the far edge.
 */
const DirectionalBevelRimLight = memo(function DirectionalBevelRimLight({
  rimHex,
  rimDecay,
}: {
  rimHex: string;
  rimDecay: RimEdgeDecaySpec;
}) {
  const isCenteredTop = rimDecay.topStartRatio === 0.5;
  const topColors: readonly [string, string, ...string[]] = isCenteredTop
    ? [
        hexToRgba(rimHex, 0),
        hexToRgba(rimHex, rimDecay.topPeak * 0.42),
        hexToRgba(rimHex, rimDecay.topPeak),
        hexToRgba(rimHex, rimDecay.topPeak * 0.42),
        hexToRgba(rimHex, 0),
      ]
    : rimDecay.topStartRatio === 0
      ? [hexToRgba(rimHex, rimDecay.topPeak), hexToRgba(rimHex, rimDecay.topPeak * 0.28), hexToRgba(rimHex, 0)]
      : [hexToRgba(rimHex, 0), hexToRgba(rimHex, rimDecay.topPeak * 0.28), hexToRgba(rimHex, rimDecay.topPeak)];
  const topLocations: readonly [number, number, ...number[]] = isCenteredTop
    ? [0, 0.25, 0.5, 0.75, 1]
    : rimDecay.topStartRatio === 0
      ? [0, Math.max(0.25, rimDecay.topEndRatio * 0.5), Math.max(0.45, rimDecay.topEndRatio)]
      : [Math.min(0.55, rimDecay.topEndRatio), Math.min(0.75, 0.5 + rimDecay.topEndRatio * 0.5), 1];

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {/* Top 1px fading rim strictly on lit portion — decays smoothly to 0 on shadow side */}
      {rimDecay.topPeak > 0 ? (
        <LinearGradient
          colors={topColors}
          end={{ x: 1, y: 0.5 }}
          locations={topLocations}
          start={{ x: 0, y: 0.5 }}
          style={styles.rimEdgeTop}
        />
      ) : null}

      {/* Left 1px fading rim (brightest at upper-left corner, decays smoothly down to 0) */}
      {rimDecay.leftPeak > 0 ? (
        <LinearGradient
          colors={[
            hexToRgba(rimHex, rimDecay.leftPeak),
            hexToRgba(rimHex, rimDecay.leftPeak * 0.26),
            hexToRgba(rimHex, 0),
          ]}
          end={{ x: 0.5, y: 1 }}
          locations={[0, Math.max(0.2, rimDecay.leftEndRatio * 0.5), Math.max(0.35, rimDecay.leftEndRatio)]}
          start={{ x: 0.5, y: 0 }}
          style={styles.rimEdgeLeft}
        />
      ) : null}

      {/* Right 1px fading rim (brightest at upper-right corner, decays smoothly down to 0) */}
      {rimDecay.rightPeak > 0 ? (
        <LinearGradient
          colors={[
            hexToRgba(rimHex, rimDecay.rightPeak),
            hexToRgba(rimHex, rimDecay.rightPeak * 0.26),
            hexToRgba(rimHex, 0),
          ]}
          end={{ x: 0.5, y: 1 }}
          locations={[0, Math.max(0.2, rimDecay.rightEndRatio * 0.5), Math.max(0.35, rimDecay.rightEndRatio)]}
          start={{ x: 0.5, y: 0 }}
          style={styles.rimEdgeRight}
        />
      ) : null}
    </View>
  );
});

const CorridorSlot = memo(function CorridorSlot({
  item,
  slotIndex,
  totalCount,
  pageWidth,
  stageHeight,
  topInset,
  bottomInset,
  scrollProgressSV,
  lampPreset,
  angleId,
  skiaAvailable,
  reducedMotion,
  space,
}: {
  item: ImageListItem;
  slotIndex: number;
  totalCount: number;
  pageWidth: number;
  stageHeight: number;
  topInset: number;
  bottomInset: number;
  scrollProgressSV: SharedValue<number>;
  lampPreset: SpotlightLampPresetId;
  angleId: SpotlightAngleId;
  skiaAvailable: boolean;
  reducedMotion: boolean;
  space: PixorySpace;
}) {
  const angleSpec = SPOTLIGHT_ANGLE_SPECS[angleId];
  const lampSpec = SPOTLIGHT_LAMP_PRESETS[lampPreset];
  const falloffK = angleId === 'grazing-wide' ? 3.2 : 2.6;

  const box = useMemo(
    () =>
      resolveCorridorArtworkBox(
        pageWidth,
        stageHeight,
        item.width,
        item.height,
        topInset,
        bottomInset,
      ),
    [bottomInset, item.height, item.width, pageWidth, stageHeight, topInset],
  );

  const outerFrameW = box.width + CORRIDOR_BACKING_BEVEL_DP * 2;
  const outerFrameH = box.height + CORRIDOR_BACKING_BEVEL_DP * 2;

  const slotContainerStyle = useAnimatedStyle(() => {
    const offset = slotIndex - scrollProgressSV.value;
    const focus = Math.exp(-falloffK * offset * offset);
    const scale = 0.965 + 0.035 * focus;
    return {
      transform: [{ translateX: offset * pageWidth }, { scale }],
    };
  });

  // Honest 2D fallback dual-layer shadow shifts when Skia is unavailable
  const fallbackContactStyle = useAnimatedStyle(() => {
    const offset = Math.max(-1.5, Math.min(1.5, slotIndex - scrollProgressSV.value));
    const dx = Math.max(-12, Math.min(12, angleSpec.shadows.contact.dx - offset * 3));
    return {
      transform: [{ translateX: dx }, { translateY: angleSpec.shadows.contact.dy }],
    };
  });

  const fallbackPenumbraStyle = useAnimatedStyle(() => {
    const offset = Math.max(-1.5, Math.min(1.5, slotIndex - scrollProgressSV.value));
    const dx = Math.max(-36, Math.min(36, angleSpec.shadows.penumbra.dx - offset * 10));
    return {
      transform: [{ translateX: dx }, { translateY: angleSpec.shadows.penumbra.dy }],
    };
  });

  // Restrained 0% (centered) -> 14.5% (off-center) global ambient dim — artwork stays pure when centered
  const ambientDimStyle = useAnimatedStyle(() => {
    const offset = slotIndex - scrollProgressSV.value;
    const focus = Math.exp(-falloffK * offset * offset);
    return {
      opacity: Math.max(0, Math.min(0.15, (1 - focus) * 0.145)),
    };
  });

  const placardStyle = useAnimatedStyle(() => {
    const absOff = Math.abs(slotIndex - scrollProgressSV.value);
    const opacity = absOff < 0.28 ? Math.max(0, Math.min(1, 1 - absOff / 0.28)) : 0;
    return { opacity };
  });

  const uri = item.originalFileUri || item.coverThumbnailFileUri || item.thumbnailFileUri || '';
  const cleanTitle = sanitizeCorridorCaptionTitle(item.originalFilename);
  const aspectLabel = formatCorridorAspectLabel(item.width, item.height);
  const indexCode = `${String(slotIndex + 1).padStart(2, '0')} / ${String(totalCount).padStart(2, '0')}`;

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.corridorSlot,
        { width: pageWidth, height: stageHeight },
        slotContainerStyle,
      ]}
    >
      <View
        style={[
          styles.artworkAnchor,
          {
            top: box.topOffset - CORRIDOR_BACKING_BEVEL_DP,
            width: outerFrameW,
          },
        ]}
      >
        {/* Dual-layer directional cast shadow (never clipped by frame bounds) */}
        {skiaAvailable ? (
          <SkiaDualCastShadow
            angleId={angleId}
            height={outerFrameH}
            reducedMotion={reducedMotion}
            scrollProgressSV={scrollProgressSV}
            slotIndex={slotIndex}
            width={outerFrameW}
          />
        ) : (
          <>
            <Animated.View
              style={[
                styles.fallbackPenumbraShadow,
                {
                  height: outerFrameH,
                  opacity: angleSpec.shadows.penumbra.opacity * 0.65,
                  width: outerFrameW,
                },
                fallbackPenumbraStyle,
              ]}
            />
            <Animated.View
              style={[
                styles.fallbackContactShadow,
                {
                  height: outerFrameH,
                  opacity: angleSpec.shadows.contact.opacity * 0.78,
                  width: outerFrameW,
                },
                fallbackContactStyle,
              ]}
            />
          </>
        )}

        {/* 2dp dark matte frameless backing plate (#141416) — zero uniform border; only lit edge catches 1px light */}
        <View
          style={[
            styles.backingBevelPlate,
            {
              height: outerFrameH,
              width: outerFrameW,
            },
          ]}
        >
          <View
            style={[
              styles.artworkAperture,
              {
                height: box.height,
                width: box.width,
              },
            ]}
          >
            <SecureImage
              allowDownscaling
              contentFit={box.needsSafeCrop ? 'cover' : 'contain'}
              space={space}
              style={StyleSheet.absoluteFill}
              transition={0}
              uri={uri}
            />
            {/* Clean directional artwork surface lighting response (6%–8% lit lift + 14%–18% opposite charcoal decay) */}
            {angleSpec.surfaceLight.highlightAlpha > 0 ? (
              <LinearGradient
                colors={[
                  hexToRgba(lampSpec.washHex, angleSpec.surfaceLight.highlightAlpha),
                  hexToRgba(lampSpec.washHex, angleSpec.surfaceLight.highlightAlpha * 0.3),
                  'rgba(255, 255, 255, 0)',
                ]}
                end={angleSpec.surfaceLight.litEnd}
                locations={[0, 0.45, 1]}
                pointerEvents="none"
                start={angleSpec.surfaceLight.litStart}
                style={StyleSheet.absoluteFill}
              />
            ) : null}
            {angleSpec.surfaceLight.shadeAlpha > 0 ? (
              <LinearGradient
                colors={[
                  `rgba(8, 10, 14, ${angleSpec.surfaceLight.shadeAlpha.toFixed(3)})`,
                  `rgba(8, 10, 14, ${(angleSpec.surfaceLight.shadeAlpha * 0.38).toFixed(3)})`,
                  'rgba(8, 10, 14, 0)',
                ]}
                end={angleSpec.surfaceLight.shadeEnd}
                locations={[0, 0.48, 1]}
                pointerEvents="none"
                start={angleSpec.surfaceLight.shadeStart}
                style={StyleSheet.absoluteFill}
              />
            ) : null}
            {/* Restrained 0%..14.5% global ambient dim only when sliding away from center */}
            <Animated.View style={[styles.ambientDimVeil, ambientDimStyle]} />
          </View>

          <DirectionalBevelRimLight rimDecay={angleSpec.rimDecay} rimHex={lampSpec.rimHex} />
        </View>

        {/* Quiet wall placard emerging when centered */}
        <Animated.View style={[styles.placardWrap, placardStyle]}>
          <View style={styles.placardRule} />
          <Text numberOfLines={1} style={styles.placardMono}>
            {cleanTitle ? `${indexCode}  ·  ${cleanTitle}` : `${indexCode}  ·  ${aspectLabel}`}
          </Text>
        </Animated.View>
      </View>
    </Animated.View>
  );
});

/**
 * Midnight Museum Gallery Walk ("深夜暗廊").
 * - #060607 deep charcoal wall + wide-flat-top Screen/SoftLight wall wash + top 1.8% micro-grain anti-banding.
 * - Real light-object interaction: 80dp bleed dual-layer directional cast shadows + 2dp #141416 borderless
 *   matte backing plate carrying 1px single-side fading rim light (0.75 -> 0).
 * - True museum framing-projector mode (`grazing-wide`): wall-fixed soft rectangular light pool
 *   framing +17dp outside the artwork against #050507 with zero corner-darkening vignette over the canvas.
 * - Honest 2D degradation without Skia (zero fake volumetric cones) and silent monochrome HUD.
 */
export const DarkroomGalleryWalkModal = memo(function DarkroomGalleryWalkModal({
  visible,
  images,
  initialImageId,
  ipName,
  space,
  onClose,
  onOpenViewer,
}: DarkroomGalleryWalkModalProps) {
  const insets = useSafeAreaInsets();
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const isRouteFocused = useRouteFocus();
  const skiaAvailable = useMemo(() => isSkiaRuntimeAvailable(), []);

  const [stageDims, setStageDims] = useState({ width: Math.round(winWidth), height: Math.round(winHeight) });
  const pageWidth = Math.max(240, Math.round(stageDims.width || winWidth));
  const stageHeight = Math.max(320, Math.round(stageDims.height || winHeight));

  const staticImages = useMemo(
    () => images.filter((item) => item.mediaType !== 'video'),
    [images],
  );

  const [activeIndex, setActiveIndex] = useState(0);
  const [lampPreset, setLampPreset] = useState<SpotlightLampPresetId>('warm-3200k');
  const [angleId, setAngleId] = useState<SpotlightAngleId>('overhead');
  const [chromeVisible, setChromeVisible] = useState(true);
  const [autoStroll, setAutoStroll] = useState(false);
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');

  const scrollProgressSV = useSharedValue(0);
  const dragStartProgressSV = useSharedValue(0);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wasVisibleRef = useRef(false);
  const activeImageIdRef = useRef<number | null>(null);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      setAppActive(state === 'active');
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!visible) {
      wasVisibleRef.current = false;
      setAutoStroll(false);
      return;
    }
    const isFreshOpen = !wasVisibleRef.current;
    wasVisibleRef.current = true;

    if (staticImages.length === 0) {
      setActiveIndex(0);
      scrollProgressSV.value = 0;
      return;
    }

    if (isFreshOpen) {
      let nextIdx = 0;
      if (initialImageId != null) {
        const hit = staticImages.findIndex((img) => img.id === initialImageId);
        if (hit >= 0) nextIdx = hit;
      }
      setActiveIndex(nextIdx);
      scrollProgressSV.value = nextIdx;
      setChromeVisible(true);
      return;
    }

    const curId = activeImageIdRef.current;
    if (curId != null) {
      const preserved = staticImages.findIndex((img) => img.id === curId);
      if (preserved >= 0) {
        setActiveIndex(preserved);
        scrollProgressSV.value = preserved;
        return;
      }
    }
    setActiveIndex((prev) => {
      const clamped = Math.max(0, Math.min(staticImages.length - 1, prev));
      scrollProgressSV.value = clamped;
      return clamped;
    });
  }, [initialImageId, scrollProgressSV, staticImages, visible]);

  const scheduleChromeHide = useCallback(() => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
    }
    hideTimerRef.current = setTimeout(() => {
      setChromeVisible(false);
    }, 6000);
  }, []);

  useEffect(() => {
    if (visible && chromeVisible) {
      scheduleChromeHide();
    }
    return () => {
      if (hideTimerRef.current) {
        clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };
  }, [chromeVisible, scheduleChromeHide, visible]);

  const commitPage = useCallback(
    (nextIndex: number) => {
      const clamped = Math.max(0, Math.min(staticImages.length - 1, nextIndex));
      setActiveIndex(clamped);
    },
    [staticImages.length],
  );

  const cycleSpotlightAngle = useCallback(() => {
    scheduleChromeHide();
    void Haptics.selectionAsync().catch(() => undefined);
    setAngleId((prev) => getNextSpotlightAngle(prev));
  }, [scheduleChromeHide]);

  const selectSpotlightAngle = useCallback(
    (next: SpotlightAngleId) => {
      scheduleChromeHide();
      void Haptics.selectionAsync().catch(() => undefined);
      setAngleId(next);
    },
    [scheduleChromeHide],
  );

  const toggleChrome = useCallback(() => {
    setChromeVisible((prev) => !prev);
  }, []);

  useEffect(() => {
    if (!visible || !autoStroll || !isRouteFocused || !appActive || staticImages.length <= 1) {
      return;
    }
    const timer = setInterval(() => {
      setActiveIndex((prev) => {
        const next = prev + 1;
        if (next >= staticImages.length) {
          setAutoStroll(false);
          return prev;
        }
        if (reducedMotion) {
          scrollProgressSV.value = next;
        } else {
          scrollProgressSV.value = withTiming(next, {
            duration: 920,
            easing: Easing.bezier(0.22, 1, 0.36, 1),
          });
        }
        return next;
      });
    }, AUTO_STROLL_MS);
    return () => clearInterval(timer);
  }, [appActive, autoStroll, isRouteFocused, reducedMotion, scrollProgressSV, staticImages.length, visible]);

  const pauseAutoStroll = useCallback(() => {
    setAutoStroll(false);
  }, []);

  const gesture = useMemo(() => {
    const maxIdx = Math.max(0, staticImages.length - 1);
    const pan = Gesture.Pan()
      .enabled(staticImages.length > 1)
      .activeOffsetX([-12, 12])
      .onStart(() => {
        cancelAnimation(scrollProgressSV);
        dragStartProgressSV.value = scrollProgressSV.value;
        runOnJS(pauseAutoStroll)();
      })
      .onUpdate((e) => {
        const raw = dragStartProgressSV.value - e.translationX / pageWidth;
        if (raw < 0) {
          scrollProgressSV.value = raw * 0.25;
        } else if (raw > maxIdx) {
          scrollProgressSV.value = maxIdx + (raw - maxIdx) * 0.25;
        } else {
          scrollProgressSV.value = raw;
        }
      })
      .onEnd((e) => {
        const current = scrollProgressSV.value;
        const projected = current - (e.velocityX / pageWidth) * 0.22;
        const target = Math.max(0, Math.min(maxIdx, Math.round(projected)));
        runOnJS(commitPage)(target);
        if (reducedMotion) {
          scrollProgressSV.value = target;
        } else {
          scrollProgressSV.value = withSpring(target, SLIDE_SPRING);
        }
      });

    const tap = Gesture.Tap().onEnd(() => {
      runOnJS(toggleChrome)();
    });

    return Gesture.Race(pan, tap);
  }, [
    commitPage,
    dragStartProgressSV,
    pageWidth,
    pauseAutoStroll,
    reducedMotion,
    scrollProgressSV,
    staticImages.length,
    toggleChrome,
  ]);

  const slotIndices = useMemo(() => {
    if (staticImages.length === 0) return [];
    const list: number[] = [];
    for (let d = -1; d <= 1; d += 1) {
      const idx = activeIndex + d;
      if (idx >= 0 && idx < staticImages.length) {
        list.push(idx);
      }
    }
    return list;
  }, [activeIndex, staticImages.length]);

  const activeImage = staticImages[activeIndex] ?? null;
  activeImageIdRef.current = activeImage?.id ?? null;

  const activeBox = useMemo(
    () =>
      resolveCorridorArtworkBox(
        pageWidth,
        stageHeight,
        activeImage?.width,
        activeImage?.height,
        insets.top,
        insets.bottom,
      ),
    [activeImage?.height, activeImage?.width, insets.bottom, insets.top, pageWidth, stageHeight],
  );

  return (
    <InWindowModal
      animationType="fade"
      onRequestClose={onClose}
      overlayOrder={45}
      statusBarTranslucent
      transparent
      visible={visible}
    >
      <View
        onLayout={(e) => {
          const w = Math.round(e.nativeEvent.layout.width);
          const h = Math.round(e.nativeEvent.layout.height);
          if (w > 0 && h > 0 && (w !== stageDims.width || h !== stageDims.height)) {
            setStageDims({ width: w, height: h });
          }
        }}
        style={styles.root}
      >
        <ExpoStatusBar animated hidden={!chromeVisible} style="light" translucent />

        {/* Wall backdrop: #060607 charcoal -> wide-flat-top Screen/SoftLight Wall Wash (or Framing Projector) -> 1.8% grain */}
        <CorridorWallBackdrop
          activeBox={activeBox}
          angleId={angleId}
          height={stageHeight}
          lampPreset={lampPreset}
          reducedMotion={Boolean(reducedMotion)}
          skiaAvailable={skiaAvailable}
          width={pageWidth}
        />

        {/* Interactive 3-slot virtual horizontal gallery walk */}
        <GestureDetector gesture={gesture}>
          <View style={styles.stageWrap}>
            {staticImages.length === 0 ? (
              <View style={styles.emptyWrap}>
                <Text style={styles.emptyText}>暂无可漫步欣赏的静态画作</Text>
              </View>
            ) : (
              slotIndices.map((idx) => (
                <CorridorSlot
                  angleId={angleId}
                  bottomInset={insets.bottom}
                  item={staticImages[idx]}
                  key={`corridor-item-${staticImages[idx].id}`}
                  lampPreset={lampPreset}
                  pageWidth={pageWidth}
                  reducedMotion={Boolean(reducedMotion)}
                  scrollProgressSV={scrollProgressSV}
                  skiaAvailable={skiaAvailable}
                  slotIndex={idx}
                  space={space}
                  stageHeight={stageHeight}
                  topInset={insets.top}
                  totalCount={staticImages.length}
                />
              ))
            )}
          </View>
        </GestureDetector>

        {/* Subtle upper wall tap zone to cycle lamp angle */}
        <Pressable
          accessibilityLabel={`轻点上方灯光切换角度：当前${SPOTLIGHT_ANGLE_SPECS[angleId].label}`}
          accessibilityRole="button"
          onPress={cycleSpotlightAngle}
          style={[
            styles.upperBeamTapZone,
            {
              left: 68,
              right: 68,
              top: insets.top + 8,
            },
          ]}
        />

        {/* Silent monochrome top bar */}
        {chromeVisible ? (
          <Animated.View
            entering={reducedMotion ? undefined : FadeIn.duration(180)}
            exiting={reducedMotion ? undefined : FadeOut.duration(200)}
            pointerEvents="box-none"
            style={[styles.topBar, { paddingTop: insets.top + 8 }]}
          >
            <Pressable
              accessibilityLabel="退出深夜暗廊"
              accessibilityRole="button"
              hitSlop={10}
              onPress={onClose}
              style={({ pressed }) => [styles.circleBtn, pressed && styles.pressed]}
            >
              <Ionicons color={colors.gallery.darkroomInk} name="chevron-back" size={19} />
            </Pressable>

            <View pointerEvents="none" style={styles.topCenterCopy}>
              <Text numberOfLines={1} style={styles.topTitle}>
                {ipName ?? '深夜暗廊'}
              </Text>
              <Text numberOfLines={1} style={styles.topSubAngle}>
                {SPOTLIGHT_ANGLE_SPECS[angleId].label}
              </Text>
            </View>

            <View style={styles.topSpacer} />
          </Animated.View>
        ) : null}

        {/* Silent monochrome bottom lighting dock */}
        {chromeVisible && activeImage ? (
          <Animated.View
            entering={reducedMotion ? undefined : FadeIn.duration(180)}
            exiting={reducedMotion ? undefined : FadeOut.duration(200)}
            pointerEvents="box-none"
            style={[styles.bottomWrap, { paddingBottom: Math.max(insets.bottom + 14, 22) }]}
          >
            <View style={styles.dockCard}>
              <View style={styles.angleRail}>
                {SPOTLIGHT_ANGLE_ORDER.map((aid) => {
                  const aSpec = SPOTLIGHT_ANGLE_SPECS[aid];
                  const selected = angleId === aid;
                  return (
                    <Pressable
                      accessibilityLabel={`切换灯光角度：${aSpec.label}`}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: selected }}
                      key={aid}
                      onPress={() => selectSpotlightAngle(aid)}
                      style={({ pressed }) => [
                        styles.angleCell,
                        selected && styles.angleCellActive,
                        pressed && styles.pressed,
                      ]}
                    >
                      <LampAngleGlyph active={selected} angleId={aid} />
                      <Text
                        style={[
                          styles.angleCellText,
                          selected && styles.angleCellTextActive,
                        ]}
                      >
                        {aSpec.shortLabel}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View style={styles.dockHairlineH} />

              <View style={styles.dockBottomRow}>
                <View style={styles.lampRow}>
                  {SPOTLIGHT_LAMP_ORDER.map((id) => {
                    const spec = SPOTLIGHT_LAMP_PRESETS[id];
                    const selected = lampPreset === id;
                    return (
                      <Pressable
                        accessibilityLabel={`切换灯温：${spec.label}`}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: selected }}
                        hitSlop={6}
                        key={id}
                        onPress={() => {
                          scheduleChromeHide();
                          void Haptics.selectionAsync().catch(() => undefined);
                          setLampPreset(id);
                        }}
                        style={[styles.lampRing, selected && styles.lampRingSelected]}
                      >
                        <View style={[styles.lampDot, { backgroundColor: spec.dotColor }]} />
                      </Pressable>
                    );
                  })}
                </View>

                <View style={styles.actionsGroup}>
                  {staticImages.length > 1 ? (
                    <Pressable
                      accessibilityLabel={autoStroll ? '暂停自动漫步' : '开启自动漫步'}
                      accessibilityRole="button"
                      hitSlop={8}
                      onPress={() => {
                        scheduleChromeHide();
                        void Haptics.selectionAsync().catch(() => undefined);
                        setAutoStroll((prev) => !prev);
                      }}
                      style={({ pressed }) => [
                        styles.dockIconBtn,
                        autoStroll && styles.dockIconBtnActive,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Ionicons
                        color={autoStroll ? '#121316' : colors.gallery.darkroomInk}
                        name={autoStroll ? 'pause' : 'play-outline'}
                        size={15}
                      />
                    </Pressable>
                  ) : null}

                  {onOpenViewer ? (
                    <Pressable
                      accessibilityLabel="查看原图"
                      accessibilityRole="button"
                      hitSlop={8}
                      onPress={() => {
                        void Haptics.selectionAsync().catch(() => undefined);
                        setAutoStroll(false);
                        onOpenViewer(activeImage);
                      }}
                      style={({ pressed }) => [styles.dockIconBtn, pressed && styles.pressed]}
                    >
                      <Ionicons color={colors.gallery.darkroomInk} name="expand-outline" size={16} />
                    </Pressable>
                  ) : null}
                </View>
              </View>
            </View>
          </Animated.View>
        ) : null}

        <PersonalStealthCurtain space={space} />
      </View>
    </InWindowModal>
  );
});

const styles = StyleSheet.create({
  root: {
    backgroundColor: CORRIDOR_WALL_BASE_HEX,
    flex: 1,
    overflow: 'hidden',
  },
  stageWrap: {
    flex: 1,
    overflow: 'visible',
  },
  fallbackFramingMat: {
    position: 'absolute',
  },
  corridorSlot: {
    alignItems: 'center',
    left: 0,
    overflow: 'visible',
    position: 'absolute',
    top: 0,
  },
  artworkAnchor: {
    alignItems: 'center',
    overflow: 'visible',
    position: 'absolute',
  },
  fallbackPenumbraShadow: {
    backgroundColor: '#000000',
    borderRadius: 3,
    left: 0,
    position: 'absolute',
    top: 0,
  },
  fallbackContactShadow: {
    backgroundColor: '#000000',
    borderRadius: 2,
    left: 0,
    position: 'absolute',
    top: 0,
  },
  backingBevelPlate: {
    alignItems: 'center',
    backgroundColor: CORRIDOR_BACKING_PLATE_HEX,
    borderRadius: 2,
    borderWidth: 0,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  artworkAperture: {
    backgroundColor: '#0E0F12',
    overflow: 'hidden',
  },
  ambientDimVeil: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#060709',
  },
  rimEdgeTop: {
    height: 1,
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  rimEdgeLeft: {
    bottom: 0,
    left: 0,
    position: 'absolute',
    top: 0,
    width: 1,
  },
  rimEdgeRight: {
    bottom: 0,
    position: 'absolute',
    right: 0,
    top: 0,
    width: 1,
  },
  placardWrap: {
    alignItems: 'center',
    marginTop: CORRIDOR_PLACARD_OFFSET_DP,
    maxWidth: '92%',
  },
  placardRule: {
    backgroundColor: 'rgba(234, 228, 216, 0.20)',
    height: StyleSheet.hairlineWidth,
    marginBottom: 8,
    width: 24,
  },
  placardMono: {
    color: 'rgba(236, 233, 227, 0.62)',
    fontFamily: typography.family.mono,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    letterSpacing: 1.2,
  },
  upperBeamTapZone: {
    height: 76,
    position: 'absolute',
    zIndex: 9,
  },
  topBar: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    left: 0,
    paddingHorizontal: spacing[4],
    position: 'absolute',
    right: 0,
    top: 0,
    zIndex: 10,
  },
  circleBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(18, 19, 22, 0.68)',
    borderColor: 'rgba(255, 255, 255, 0.10)',
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  topCenterCopy: {
    alignItems: 'center',
    flex: 1,
    gap: 2,
    marginHorizontal: 12,
  },
  topTitle: {
    ...typography.createControlLabelStyle(13.5),
    color: 'rgba(240, 237, 232, 0.86)',
    fontFamily: typography.family.sansMedium,
  },
  topSubAngle: {
    color: 'rgba(240, 237, 232, 0.44)',
    fontFamily: typography.family.mono,
    fontSize: 10,
    letterSpacing: 0.8,
  },
  topSpacer: {
    width: 36,
  },
  bottomWrap: {
    alignItems: 'center',
    bottom: 0,
    left: 0,
    paddingHorizontal: spacing[4],
    position: 'absolute',
    right: 0,
    zIndex: 10,
  },
  dockCard: {
    backgroundColor: 'rgba(16, 17, 20, 0.90)',
    borderColor: 'rgba(255, 255, 255, 0.09)',
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: 320,
    paddingHorizontal: 10,
    paddingVertical: 8,
    width: '100%',
  },
  angleRail: {
    flexDirection: 'row',
    gap: 6,
  },
  angleCell: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.035)',
    borderRadius: 9,
    flex: 1,
    flexDirection: 'row',
    gap: 4,
    height: 32,
    justifyContent: 'center',
  },
  angleCellActive: {
    backgroundColor: 'rgba(242, 240, 236, 0.94)',
  },
  angleCellText: {
    ...typography.createControlLabelStyle(11),
    color: 'rgba(240, 237, 232, 0.66)',
  },
  angleCellTextActive: {
    color: '#121316',
    fontFamily: typography.family.sansMedium,
  },
  dockHairlineH: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    height: StyleSheet.hairlineWidth,
    marginVertical: 7,
  },
  dockBottomRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
  },
  lampRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  lampRing: {
    alignItems: 'center',
    borderColor: 'transparent',
    borderRadius: 11,
    borderWidth: 1.2,
    height: 22,
    justifyContent: 'center',
    width: 22,
  },
  lampRingSelected: {
    borderColor: 'rgba(242, 240, 236, 0.86)',
  },
  lampDot: {
    borderRadius: 6,
    height: 12,
    width: 12,
  },
  actionsGroup: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  dockIconBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.055)',
    borderRadius: 15,
    height: 30,
    justifyContent: 'center',
    width: 30,
  },
  dockIconBtnActive: {
    backgroundColor: 'rgba(242, 240, 236, 0.94)',
  },
  emptyWrap: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  emptyText: {
    ...typography.createControlLabelStyle(14),
    color: 'rgba(240, 237, 232, 0.56)',
  },
  pressed: {
    opacity: 0.65,
  },
});
