import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import { createElement, memo, useEffect, useId, useMemo } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useDerivedValue,
  useFrameCallback,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, {
  ClipPath,
  Defs,
  Ellipse,
  G,
  LinearGradient as SvgLinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from 'react-native-svg';

import { typography } from '../../design/tokens';
import { STATIC_45_LIGHT_TILT } from '../../utils/deviceMotionRuntime';
import {
  getSkiaModule,
  isSkiaRuntimeEffectAvailable,
  type SkiaRuntimeEffectHandle,
} from '../../utils/postcardSkiaRuntime';
import {
  AMBIENT_WINDOW_RAKING_SPEC,
  BLIND_DEBOSS_MIN_FONT_SIZE,
  resolveAmbientLightBounds,
  resolveEffectiveAmbientLight,
  resolveFinishCraftVisualSpec,
  type ZineAmbientLightId,
  type ZineFinishCraftId,
} from '../../utils/zinePhysicalCraft';
import { ZinePaperTextureLayer } from './ZineCompositionalPrimitives';

// Ultra-restrained 0.5x SkSL shader for gallery komorebi (strictly <= 7.2% alpha perturbation, never washes colors)
const ZINE_KOMOREBI_SKSL = `
uniform float2 u_resolution;
uniform float u_time;
uniform float u_maxAlpha;

float hash21(float2 p) {
  p = fract(p * float2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(float2 p) {
  float2 i = floor(p);
  float2 f = fract(p);
  float2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + float2(1.0, 0.0));
  float c = hash21(i + float2(0.0, 1.0));
  float d = hash21(i + float2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

half4 main(float2 fragCoord) {
  float2 uv = fragCoord / max(u_resolution, float2(1.0, 1.0));
  float drift = sin(u_time * 0.14) * 0.025;
  float diag = uv.x * 0.58 + uv.y * 0.82 + drift;

  float windowBand = smoothstep(0.28, 0.78, sin(diag * 7.2) * 0.5 + 0.5);
  float canopy = vnoise(uv * float2(3.4, 4.1) + float2(drift * 1.4, -drift));
  float lightSpot = smoothstep(0.45, 0.82, windowBand * 0.62 + canopy * 0.38);
  float shadeBand = smoothstep(0.50, 0.16, windowBand * 0.65 + canopy * 0.35);

  float env = smoothstep(1.35, 0.15, length(uv - float2(0.40, 0.34)));
  float warmA = lightSpot * u_maxAlpha * 0.78 * env;
  float shadeA = shadeBand * u_maxAlpha * 0.58;
  float alpha = clamp(warmA + shadeA, 0.0, u_maxAlpha);

  float3 warmCol = float3(1.0, 0.95, 0.84);
  float3 coolShade = float3(0.08, 0.09, 0.08);
  float3 rgb = mix(coolShade, warmCol, clamp(warmA / max(alpha, 0.001), 0.0, 1.0));
  return half4(rgb * alpha, alpha);
}
`;

let cachedKomorebiEffect: SkiaRuntimeEffectHandle | null | undefined;

function getZineKomorebiEffect(): SkiaRuntimeEffectHandle | null {
  if (cachedKomorebiEffect !== undefined) {
    return cachedKomorebiEffect;
  }
  if (!isSkiaRuntimeEffectAvailable()) {
    cachedKomorebiEffect = null;
    return null;
  }
  const mod = getSkiaModule();
  if (!mod?.Skia?.RuntimeEffect?.Make) {
    cachedKomorebiEffect = null;
    return null;
  }
  try {
    cachedKomorebiEffect = mod.Skia.RuntimeEffect.Make(ZINE_KOMOREBI_SKSL) ?? null;
  } catch {
    cachedKomorebiEffect = null;
  }
  return cachedKomorebiEffect;
}

/**
 * In-Place Typographic Foil & Blind-Deboss renderer for native display ordinals & titles:
 * - ZERO floating sticker boxes, ZERO page-perimeter black rectangles.
 * - `foil-champagne` / `foil-pewter`: applies restrained metallic ink + subtle UI-thread tilt
 *   specular highlight (`tiltXSV/tiltYSV`) confined strictly to the glyphs themselves.
 * - `blind-deboss`: on `>= 20dp` display glyphs, renders primary recessed shadow glyph + an
 *   `accessible={false}` / `importantForAccessibility="no"` highlight relief duplicate shifted
 *   `(+0.75, +0.75)` (RN Text only supports a single textShadow); `< 20dp` degrades cleanly to
 *   subtle low-contrast ink so small characters never blur.
 */
export const ZineInPlaceFoilText = memo(function ZineInPlaceFoilText({
  text,
  finishCraft,
  isDarkPaper,
  fontSize,
  baseColor,
  style,
  numberOfLines = 1,
  tiltXSV,
  tiltYSV,
}: {
  text: string;
  finishCraft: ZineFinishCraftId;
  isDarkPaper: boolean;
  fontSize: number;
  baseColor: string;
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
  tiltXSV?: SharedValue<number>;
  tiltYSV?: SharedValue<number>;
}) {
  const spec = useMemo(
    () => resolveFinishCraftVisualSpec(finishCraft, isDarkPaper),
    [finishCraft, isDarkPaper],
  );

  const isTrueDeboss =
    spec.id === 'blind-deboss' && fontSize >= BLIND_DEBOSS_MIN_FONT_SIZE;

  const debossReliefStyle = useAnimatedStyle(() => {
    const tx = tiltXSV ? tiltXSV.value : STATIC_45_LIGHT_TILT.x;
    const ty = tiltYSV ? tiltYSV.value : STATIC_45_LIGHT_TILT.y;
    return {
      transform: [
        { translateX: Math.max(0.35, Math.min(1.15, 0.75 + tx * 0.4)) },
        { translateY: Math.max(0.35, Math.min(1.15, 0.75 + ty * 0.4)) },
      ],
    };
  });

  const foilGlintStyle = useAnimatedStyle(() => {
    const tx = tiltXSV ? tiltXSV.value : STATIC_45_LIGHT_TILT.x;
    const ty = tiltYSV ? tiltYSV.value : STATIC_45_LIGHT_TILT.y;
    const wave = Math.sin((tx * 1.4 + ty * 0.9) * Math.PI);
    return {
      opacity: Math.max(0.14, Math.min(0.46, 0.24 + wave * 0.16)),
    };
  });

  const isAbsolutePositioned = useMemo(
    () => StyleSheet.flatten(style)?.position === 'absolute',
    [style],
  );

  if (spec.id === 'none') {
    return (
      <Text
        allowFontScaling={false}
        maxFontSizeMultiplier={1}
        numberOfLines={numberOfLines}
        pointerEvents="none"
        style={[style, { color: baseColor }]}
      >
        {text}
      </Text>
    );
  }

  if (spec.id === 'blind-deboss') {
    if (!isTrueDeboss) {
      return (
        <Text
          allowFontScaling={false}
          maxFontSizeMultiplier={1}
          numberOfLines={numberOfLines}
          pointerEvents="none"
          style={[style, { color: spec.debossSmallInk }]}
        >
          {text}
        </Text>
      );
    }
    if (isAbsolutePositioned) {
      return (
        <>
          <Animated.Text
            accessible={false}
            allowFontScaling={false}
            importantForAccessibility="no"
            maxFontSizeMultiplier={1}
            numberOfLines={numberOfLines}
            pointerEvents="none"
            style={[style, { color: spec.debossHighlight }, debossReliefStyle]}
          >
            {text}
          </Animated.Text>
          <Text
            allowFontScaling={false}
            maxFontSizeMultiplier={1}
            numberOfLines={numberOfLines}
            pointerEvents="none"
            style={[style, { color: spec.debossShadow }]}
          >
            {text}
          </Text>
        </>
      );
    }
    return (
      <View pointerEvents="none" style={styles.inlineFoilHost}>
        <Animated.Text
          accessible={false}
          allowFontScaling={false}
          importantForAccessibility="no"
          maxFontSizeMultiplier={1}
          numberOfLines={numberOfLines}
          pointerEvents="none"
          style={[style, StyleSheet.absoluteFill, { color: spec.debossHighlight }, debossReliefStyle]}
        >
          {text}
        </Animated.Text>
        <Text
          allowFontScaling={false}
          maxFontSizeMultiplier={1}
          numberOfLines={numberOfLines}
          pointerEvents="none"
          style={[style, { color: spec.debossShadow }]}
        >
          {text}
        </Text>
      </View>
    );
  }

  // `foil-champagne` / `foil-pewter`: native metallic ink + subtle glyph-bound specular glint on large ordinals
  if (fontSize < BLIND_DEBOSS_MIN_FONT_SIZE) {
    return (
      <Text
        allowFontScaling={false}
        maxFontSizeMultiplier={1}
        numberOfLines={numberOfLines}
        pointerEvents="none"
        style={[style, { color: spec.baseInk }]}
      >
        {text}
      </Text>
    );
  }
  if (isAbsolutePositioned) {
    return (
      <>
        <Text
          allowFontScaling={false}
          maxFontSizeMultiplier={1}
          numberOfLines={numberOfLines}
          pointerEvents="none"
          style={[style, { color: spec.baseInk }]}
        >
          {text}
        </Text>
        <Animated.Text
          accessible={false}
          allowFontScaling={false}
          importantForAccessibility="no"
          maxFontSizeMultiplier={1}
          numberOfLines={numberOfLines}
          pointerEvents="none"
          style={[style, { color: spec.sheenHighlight }, foilGlintStyle]}
        >
          {text}
        </Animated.Text>
      </>
    );
  }
  return (
    <View pointerEvents="none" style={styles.inlineFoilHost}>
      <Text
        allowFontScaling={false}
        maxFontSizeMultiplier={1}
        numberOfLines={numberOfLines}
        pointerEvents="none"
        style={[style, { color: spec.baseInk }]}
      >
        {text}
      </Text>
      <Animated.Text
        accessible={false}
        allowFontScaling={false}
        importantForAccessibility="no"
        maxFontSizeMultiplier={1}
        numberOfLines={numberOfLines}
        pointerEvents="none"
        style={[style, StyleSheet.absoluteFill, { color: spec.sheenHighlight }, foilGlintStyle]}
      >
        {text}
      </Animated.Text>
    </View>
  );
});

/**
 * Deprecated floating sticker overlay stub: returns `null` so no page-border rectangle or
 * corner grey-sheen badge ever mars a monograph spread or postcard.
 * All finish crafts now integrate natively via `ZineInPlaceFoilText` and `resolveFinishCraftVisualSpec`.
 */
export const ZineFinishCraftOverlay = memo(function ZineFinishCraftOverlay(_props: {
  finishCraft: ZineFinishCraftId;
  isDarkPaper: boolean;
  width: number;
  height: number;
  inset?: number;
  topInset?: number;
  bottomInset?: number;
  volumeCode?: string;
  showPerimeterRule?: boolean;
  sealPlacement?: 'top-right' | 'bottom-right';
  sealTopOffset?: number;
  tiltXSV?: SharedValue<number>;
  tiltYSV?: SharedValue<number>;
}) {
  return null;
});

const KOMOREBI_THROTTLE_MS = 48; // ~20fps glacial botanical drift for near-zero battery draw

const SkiaZineKomorebiLayer = memo(function SkiaZineKomorebiLayer({
  width,
  height,
  active,
  maxAlpha,
  clipPathD,
  clipFillRule,
}: {
  width: number;
  height: number;
  active: boolean;
  maxAlpha: number;
  clipPathD?: string;
  clipFillRule?: 'nonzero' | 'evenodd';
}) {
  const reducedMotion = useReducedMotion();
  const effect = useMemo(() => getZineKomorebiEffect(), []);
  const skiaMod = getSkiaModule();

  const halfW = Math.max(64, Math.round(width * 0.5));
  const halfH = Math.max(64, Math.round(height * 0.5));

  const clipSkPath = useMemo(() => {
    const makePath = skiaMod?.Skia?.Path?.MakeFromSVGString;
    if (!clipPathD || !makePath) {
      return null;
    }
    const parsed = makePath(clipPathD) as {
      dispose?: () => void;
      setFillType?: (fillType: number) => void;
    } | null;
    if (parsed && clipFillRule === 'evenodd' && typeof parsed.setFillType === 'function') {
      parsed.setFillType(1);
    }
    return parsed;
  }, [clipFillRule, clipPathD, skiaMod]);

  // Guardrail #7: Explicitly dispose native JSI SkPath clip handle on change or unmount
  useEffect(() => {
    return () => {
      clipSkPath?.dispose?.();
    };
  }, [clipSkPath]);

  const timeSV = useSharedValue(1.4);
  const accumMsSV = useSharedValue(0);

  const shouldAnimate = active && !reducedMotion && Boolean(effect);
  const frameCallback = useFrameCallback((info) => {
    const dt = info.timeSincePreviousFrame ?? 16;
    accumMsSV.value += dt;
    if (accumMsSV.value >= KOMOREBI_THROTTLE_MS) {
      timeSV.value += accumMsSV.value * 0.001;
      accumMsSV.value = 0;
    }
  }, false);

  useEffect(() => {
    frameCallback.setActive(shouldAnimate);
    return () => {
      frameCallback.setActive(false);
    };
  }, [frameCallback, shouldAnimate]);

  const uniforms = useDerivedValue(() => ({
    u_resolution: [halfW, halfH],
    u_time: timeSV.value,
    u_maxAlpha: maxAlpha,
  }));

  if (!effect || !skiaMod?.Canvas || !skiaMod.Fill || !skiaMod.Shader) {
    return null;
  }

  const shaderFill = createElement(
    skiaMod.Fill,
    null,
    createElement(skiaMod.Shader, { source: effect, uniforms }),
  );
  const scaleX = width / Math.max(1, halfW);
  const scaleY = height / Math.max(1, halfH);

  return (
    <View pointerEvents="none" style={styles.halfScaleHost}>
      {createElement(
        skiaMod.Canvas,
        {
          style: {
            height: halfH,
            transform: [{ scaleX }, { scaleY }],
            width: halfW,
          },
        },
        clipSkPath && skiaMod.Group
          ? createElement(
              skiaMod.Group,
              {
                clip: clipSkPath,
                transform: [{ scaleX: 1 / scaleX }, { scaleY: 1 / scaleY }],
              },
              shaderFill,
            )
          : shaderFill,
      )}
    </View>
  );
});

/**
 * Restrained Gallery Ambient Light overlay (strictly <= 8% luminance perturbation so art color stays true):
 * - `none`: 0 overhead
 * - `gallery-spot`: museum track top-center elliptical glow + subtle lower grounding (Skia & OTA)
 * - `komorebi`: Skia 0.5x soft canopy SkSL shader on Skia builds; crisp 35° diagonal warm window-raking
 *   gradient (`AMBIENT_WINDOW_RAKING_SPEC`) on OTA builds (zero cheap SVG gray blobs!)
 */
export const ZineAmbientLightOverlay = memo(function ZineAmbientLightOverlay({
  ambientLight,
  isDarkPaper,
  width,
  height,
  active = true,
  clipPathD,
  clipFillRule = 'nonzero',
}: {
  ambientLight: ZineAmbientLightId;
  isDarkPaper: boolean;
  width: number;
  height: number;
  active?: boolean;
  clipPathD?: string;
  clipFillRule?: 'nonzero' | 'evenodd';
}) {
  const rawId = useId();
  const safeId = rawId.replace(/[^a-zA-Z0-9]/g, '');
  const spotGradId = `galSpot_${safeId}`;
  const falloffGradId = `galFall_${safeId}`;
  const rakingGradId = `galRake_${safeId}`;
  const clipId = `galClip_${safeId}`;
  const skiaEffectOk = useMemo(() => isSkiaRuntimeEffectAvailable(), []);
  const effective = resolveEffectiveAmbientLight(ambientLight, skiaEffectOk);
  const bounds = useMemo(() => resolveAmbientLightBounds(isDarkPaper), [isDarkPaper]);

  if (effective === 'none' || width <= 0 || height <= 0) {
    return null;
  }

  if (effective === 'komorebi' && skiaEffectOk) {
    return (
      <SkiaZineKomorebiLayer
        active={active}
        clipFillRule={clipFillRule}
        clipPathD={clipPathD}
        height={height}
        maxAlpha={bounds.komorebiMaxAlpha}
        width={width}
      />
    );
  }

  if (effective === 'komorebi') {
    // OTA track: refined 35° diagonal warm architectural window-raking beam (single-source spec, <= 6.8% alpha)
    const rake = isDarkPaper ? AMBIENT_WINDOW_RAKING_SPEC.dark : AMBIENT_WINDOW_RAKING_SPEC.light;
    const beamRect = (
      <Rect fill={`url(#${rakingGradId})`} height={height} width={width} x={0} y={0} />
    );
    return (
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Svg height={height} width={width}>
          <Defs>
            <SvgLinearGradient id={rakingGradId} x1="0" x2="0.88" y1="0" y2="1">
              <Stop offset="0" stopColor={rake.shadeColor} stopOpacity={rake.shadeEdgeAlpha * 0.4} />
              <Stop offset="0.22" stopColor={rake.warmColor} stopOpacity={rake.beamPeakAlpha} />
              <Stop offset="0.44" stopColor={rake.warmColor} stopOpacity={rake.beamPeakAlpha * 0.25} />
              <Stop offset="0.60" stopColor={rake.warmColor} stopOpacity={rake.beamPeakAlpha * 0.72} />
              <Stop offset="0.80" stopColor={rake.shadeColor} stopOpacity={rake.shadeEdgeAlpha * 0.55} />
              <Stop offset="1" stopColor={rake.shadeColor} stopOpacity={rake.shadeEdgeAlpha} />
            </SvgLinearGradient>
            {clipPathD ? (
              <ClipPath id={clipId}>
                <Path clipRule={clipFillRule} d={clipPathD} fillRule={clipFillRule} />
              </ClipPath>
            ) : null}
          </Defs>
          {clipPathD ? <G clipPath={`url(#${clipId})`}>{beamRect}</G> : beamRect}
        </Svg>
      </View>
    );
  }

  // `gallery-spot`: single-SVG elliptical glow + lower grounding falloff, silhouette-clipped cleanly on craft borders
  const lightContent = (
    <>
      <Ellipse
        cx={width * 0.5}
        cy={height * 0.2}
        fill={`url(#${spotGradId})`}
        rx={width * 0.68}
        ry={height * 0.48}
      />
      <Rect
        fill={`url(#${falloffGradId})`}
        height={height * 0.44}
        width={width}
        x={0}
        y={height * 0.56}
      />
    </>
  );

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg height={height} width={width}>
        <Defs>
          <RadialGradient cx="50%" cy="18%" id={spotGradId} rx="62%" ry="46%">
            <Stop
              offset="0"
              stopColor={isDarkPaper ? '#FFF7E8' : '#FFFFFF'}
              stopOpacity={bounds.spotHighlightAlpha}
            />
            <Stop offset="0.65" stopColor="#FFFFFF" stopOpacity={0} />
            <Stop offset="1" stopColor="#000000" stopOpacity={0} />
          </RadialGradient>
          <SvgLinearGradient id={falloffGradId} x1="0" x2="0" y1="0" y2="1">
            <Stop offset="0" stopColor="#000000" stopOpacity={0} />
            <Stop offset="1" stopColor="#000000" stopOpacity={bounds.spotFalloffAlpha} />
          </SvgLinearGradient>
          {clipPathD ? (
            <ClipPath id={clipId}>
              <Path clipRule={clipFillRule} d={clipPathD} fillRule={clipFillRule} />
            </ClipPath>
          ) : null}
        </Defs>
        {clipPathD ? <G clipPath={`url(#${clipId})`}>{lightContent}</G> : lightContent}
      </Svg>
    </View>
  );
});

/**
 * Translucent Vellum Interleaf (硫酸纸覆页) for Zine Monograph cover:
 * - Zero gesture race with `ZineMonographReaderModal`'s horizontal pager:
 *   controlled cleanly via `revealed` prop (tapping the sheet/corner OR first left-swipe peels it open;
 *   subsequent left-swipe turns to Page 2).
 * - Multi-stop warm translucent frosted gradient gives genuine papery translucency on Android too.
 */
export const ZineVellumInterleaf = memo(function ZineVellumInterleaf({
  visible,
  revealed,
  ipName,
  volumeLabel,
  dateRangeLabel,
  isDarkPaper,
  stageWidth,
  stageHeight,
  topInset,
  bottomInset,
  onPeelOpen,
  onDrapeClose,
}: {
  visible: boolean;
  revealed: boolean;
  ipName: string;
  volumeLabel: string;
  dateRangeLabel: string;
  isDarkPaper: boolean;
  stageWidth: number;
  stageHeight: number;
  topInset: number;
  bottomInset: number;
  onPeelOpen: () => void;
  onDrapeClose: () => void;
}) {
  const reducedMotion = useReducedMotion();
  const peelProgressSV = useSharedValue(revealed ? 1 : 0);

  useEffect(() => {
    peelProgressSV.value = withTiming(revealed ? 1 : 0, {
      duration: reducedMotion ? 180 : 460,
      easing: Easing.bezier(0.22, 1, 0.36, 1),
    });
  }, [peelProgressSV, reducedMotion, revealed]);

  const vellumAnimStyle = useAnimatedStyle(() => {
    const p = peelProgressSV.value;
    if (reducedMotion) {
      return {
        opacity: 1 - p,
        transform: [],
      };
    }
    return {
      opacity: 1 - p * 0.96,
      transform: [
        { translateX: -p * stageWidth * 0.92 },
        { scale: 1 - p * 0.025 },
      ],
    };
  }, [reducedMotion, stageWidth]);

  const titleStyle = useMemo(
    () => typography.resolveGalleryTitleFontStyle(ipName, 26, { allowLatinSerif: true }),
    [ipName],
  );

  if (!visible) return null;

  const inkPrimary = isDarkPaper ? '#F2F2EF' : '#181715';
  const inkMuted = isDarkPaper ? 'rgba(242, 242, 239, 0.56)' : '#6C6861';
  const hairline = isDarkPaper ? 'rgba(255, 255, 255, 0.16)' : 'rgba(24, 23, 21, 0.14)';
  const cornerBg = isDarkPaper ? 'rgba(242, 242, 239, 0.16)' : 'rgba(255, 253, 248, 0.94)';

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      <Animated.View
        pointerEvents={revealed ? 'none' : 'auto'}
        style={[styles.vellumSheet, vellumAnimStyle]}
      >
        {/* Multi-stop translucent frosted vellum body (rich papery depth on Android + iOS) */}
        <LinearGradient
          colors={
            isDarkPaper
              ? ['rgba(26, 28, 34, 0.84)', 'rgba(18, 20, 25, 0.74)', 'rgba(22, 24, 30, 0.86)']
              : ['rgba(253, 250, 245, 0.86)', 'rgba(247, 243, 235, 0.76)', 'rgba(251, 248, 242, 0.88)']
          }
          end={{ x: 0.9, y: 1 }}
          pointerEvents="none"
          start={{ x: 0.1, y: 0 }}
          style={StyleSheet.absoluteFill}
        />
        {Platform.OS === 'ios' ? (
          <BlurView
            intensity={20}
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
            tint={isDarkPaper ? 'dark' : 'light'}
          />
        ) : null}
        <ZinePaperTextureLayer
          color={isDarkPaper ? '#FFFFFF' : '#181614'}
          height={stageHeight}
          opacity={isDarkPaper ? 0.032 : 0.038}
          texture="unryu-washi"
          width={stageWidth}
        />

        <Pressable
          accessibilityLabel="掀开封面硫酸纸"
          accessibilityRole="button"
          onPress={() => {
            void Haptics.selectionAsync().catch(() => undefined);
            onPeelOpen();
          }}
          style={[
            styles.vellumInnerPress,
            {
              paddingBottom: bottomInset + 84,
              paddingTop: topInset + 76,
            },
          ]}
        >
          <View style={styles.vellumTopMeta}>
            <Text allowFontScaling={false} maxFontSizeMultiplier={1} style={[styles.vellumMono, { color: inkMuted }]}>
              VELLUM INTERLEAF · {volumeLabel}
            </Text>
            <Text allowFontScaling={false} maxFontSizeMultiplier={1} style={[styles.vellumMono, { color: inkMuted }]}>
              {dateRangeLabel}
            </Text>
          </View>

          <View style={styles.vellumCenterBlock}>
            <View style={[styles.vellumHairline, { backgroundColor: hairline }]} />
            <Text
              allowFontScaling={false}
              maxFontSizeMultiplier={1}
              numberOfLines={2}
              style={[titleStyle, styles.vellumTitleAlign, { color: inkPrimary }]}
            >
              {ipName}
            </Text>
            <View style={[styles.vellumHairline, { backgroundColor: hairline }]} />
          </View>

          <View style={styles.vellumBottomCue}>
            <Text style={[styles.vellumCueText, { color: inkMuted }]}>
              轻点或左滑掀开硫酸纸
            </Text>
          </View>

          {/* Subtle translucent peeled corner triangle with soft cast shadow at bottom-right */}
          <View pointerEvents="none" style={styles.vellumCornerFold}>
            <Svg height={40} width={40}>
              <Path
                d="M40 0 L40 40 L0 40 Z"
                fill={isDarkPaper ? 'rgba(0,0,0,0.32)' : 'rgba(20,18,15,0.09)'}
              />
              <Path
                d="M40 0 L12 28 L0 40 L40 40 Z"
                fill={cornerBg}
                stroke={hairline}
                strokeWidth={0.75}
              />
            </Svg>
          </View>
        </Pressable>
      </Animated.View>

      {revealed ? (
        <Pressable
          accessibilityLabel="重新合上硫酸纸覆页"
          accessibilityRole="button"
          hitSlop={10}
          onPress={() => {
            void Haptics.selectionAsync().catch(() => undefined);
            onDrapeClose();
          }}
          style={({ pressed }) => [
            styles.vellumRedrapeChip,
            {
              backgroundColor: isDarkPaper ? 'rgba(24, 26, 30, 0.72)' : 'rgba(248, 245, 238, 0.86)',
              borderColor: hairline,
              bottom: bottomInset + 64,
            },
            pressed && styles.pressed,
          ]}
        >
          <Text style={[styles.vellumRedrapeText, { color: inkMuted }]}>覆页</Text>
        </Pressable>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  inlineFoilHost: {
    position: 'relative',
  },
  halfScaleHost: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  vellumSheet: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 18,
  },
  vellumInnerPress: {
    flex: 1,
    justifyContent: 'space-between',
    paddingHorizontal: 28,
  },
  vellumTopMeta: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  vellumMono: {
    fontFamily: typography.family.numeric,
    fontSize: 9,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    letterSpacing: 1.1,
  },
  vellumCenterBlock: {
    alignItems: 'center',
    gap: 14,
  },
  vellumHairline: {
    height: StyleSheet.hairlineWidth,
    width: 48,
  },
  vellumTitleAlign: {
    textAlign: 'center',
  },
  vellumBottomCue: {
    alignItems: 'center',
  },
  vellumCueText: {
    ...typography.createControlLabelStyle(11),
    fontWeight: '400',
    letterSpacing: 0.6,
  },
  vellumCornerFold: {
    bottom: 0,
    position: 'absolute',
    right: 0,
  },
  vellumRedrapeChip: {
    borderRadius: 99,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 4,
    position: 'absolute',
    right: 18,
    zIndex: 14,
  },
  vellumRedrapeText: {
    ...typography.createControlLabelStyle(10.5),
    fontWeight: '400',
  },
  pressed: {
    opacity: 0.72,
  },
});
