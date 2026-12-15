import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { StatusBar as ExpoStatusBar } from 'expo-status-bar';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Ellipse,
  Line,
  Pattern,
  RadialGradient,
  Rect,
  Stop,
} from 'react-native-svg';

import type { ImageListItem, PixorySpace } from '../../database';
import { colors, spacing, typography } from '../../design/tokens';
import {
  SPOTLIGHT_ANGLE_ORDER,
  SPOTLIGHT_ANGLE_SPECS,
  SPOTLIGHT_LAMP_ORDER,
  SPOTLIGHT_LAMP_PRESETS,
  buildCubicSpotlightStops,
  getNextSpotlightAngle,
  resolveCorridorArtworkBox,
  type SpotlightAngleId,
  type SpotlightLampPresetId,
} from '../../utils/spotlightCorridorMath';
import {
  formatTactileAspectLabel,
  sanitizeTactileCaptionTitle,
} from '../../utils/tactileArtifactMath';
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
  onOpenTactile?: (image: ImageListItem) => void;
}

const SLIDE_SPRING = {
  damping: 24,
  stiffness: 230,
  mass: 0.92,
} as const;

const AUTO_STROLL_MS = 6000;

/**
 * Minimalist Leica-grade optical vector glyph for each of the 4 gallery lighting angles.
 */
const LampAngleGlyph = memo(function LampAngleGlyph({
  angleId,
  active,
}: {
  angleId: SpotlightAngleId;
  active: boolean;
}) {
  const stroke = active ? '#121316' : 'rgba(244, 240, 232, 0.72)';
  return (
    <Svg height={16} viewBox="0 0 18 16" width={18}>
      {angleId === 'left-45' ? (
        <>
          <Circle cx={4} cy={3} fill={stroke} r={1.6} />
          <Line stroke={stroke} strokeLinecap="round" strokeWidth={1.3} x1={5.5} x2={14} y1={4.5} y2={13} />
          <Line stroke={stroke} strokeLinecap="round" strokeOpacity={0.45} strokeWidth={1} x1={7} x2={15} y1={3} y2={9.5} />
          <Line stroke={stroke} strokeLinecap="round" strokeOpacity={0.45} strokeWidth={1} x1={4} x2={10} y1={6} y2={14} />
        </>
      ) : null}
      {angleId === 'overhead' ? (
        <>
          <Line stroke={stroke} strokeLinecap="round" strokeWidth={1.6} x1={6} x2={12} y1={2.5} y2={2.5} />
          <Line stroke={stroke} strokeLinecap="round" strokeWidth={1.3} x1={9} x2={9} y1={4.5} y2={13.5} />
          <Line stroke={stroke} strokeLinecap="round" strokeOpacity={0.45} strokeWidth={1} x1={6.5} x2={4} y1={5} y2={13} />
          <Line stroke={stroke} strokeLinecap="round" strokeOpacity={0.45} strokeWidth={1} x1={11.5} x2={14} y1={5} y2={13} />
        </>
      ) : null}
      {angleId === 'right-45' ? (
        <>
          <Circle cx={14} cy={3} fill={stroke} r={1.6} />
          <Line stroke={stroke} strokeLinecap="round" strokeWidth={1.3} x1={12.5} x2={4} y1={4.5} y2={13} />
          <Line stroke={stroke} strokeLinecap="round" strokeOpacity={0.45} strokeWidth={1} x1={11} x2={3} y1={3} y2={9.5} />
          <Line stroke={stroke} strokeLinecap="round" strokeOpacity={0.45} strokeWidth={1} x1={14} x2={8} y1={6} y2={14} />
        </>
      ) : null}
      {angleId === 'grazing-wide' ? (
        <>
          <Circle cx={9} cy={8} fill="none" r={5.4} stroke={stroke} strokeOpacity={0.45} strokeWidth={1} />
          <Circle cx={9} cy={8} fill={stroke} r={2.4} />
        </>
      ) : null}
    </Svg>
  );
});

/**
 * Volumetric feathered gallery spotlight + ambient wall pool + top plaster micro-grain dither.
 * Uses rotated radial volumetric ellipses (zero harsh straight triangle knife edges!) with
 * 9-stop cubic falloff + top grain dither to eliminate 8-bit color banding (WP3 Guardrail #3).
 */
const CorridorSpotlightWall = memo(function CorridorSpotlightWall({
  width,
  height,
  lampPreset,
  angleId,
}: {
  width: number;
  height: number;
  lampPreset: SpotlightLampPresetId;
  angleId: SpotlightAngleId;
}) {
  const lamp = SPOTLIGHT_LAMP_PRESETS[lampPreset];
  const angle = SPOTLIGHT_ANGLE_SPECS[angleId];
  const boostedPeak = Math.min(0.68, lamp.peakAlpha * angle.intensityBoost);

  const shaftStops = useMemo(() => buildCubicSpotlightStops(boostedPeak, 9), [boostedPeak]);
  const haloStops = useMemo(() => buildCubicSpotlightStops(boostedPeak * 0.54, 9), [boostedPeak]);

  const beamCx = width * angle.beamCenterXRatio;
  const beamCy = height * angle.beamCenterYRatio;
  const beamRx = width * angle.beamRxRatio;
  const beamRy = height * angle.beamRyRatio;

  const haloCx = width * (0.5 + (angle.sourceXRatio - 0.5) * 0.35);
  const haloCy = height * angle.haloYRatio;

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg height={height} width={width}>
        <Defs>
          <RadialGradient cx="50%" cy="32%" id="corridorCone" rx="50%" ry="68%">
            {shaftStops.map((s) => (
              <Stop
                key={`s-${s.offset}`}
                offset={s.offset}
                stopColor={lamp.coreHex}
                stopOpacity={s.opacity}
              />
            ))}
          </RadialGradient>
          <RadialGradient cx="50%" cy="50%" id="corridorWallHalo" rx="50%" ry="50%">
            {haloStops.map((s) => (
              <Stop
                key={`h-${s.offset}`}
                offset={s.offset}
                stopColor={lamp.haloHex}
                stopOpacity={s.opacity}
              />
            ))}
          </RadialGradient>
          {/* Fine charcoal plaster dither pattern placed ABOVE the volumetric beam */}
          <Pattern height="18" id="corridorDitherGrain" patternUnits="userSpaceOnUse" width="18">
            <Rect fill="#FFFFFF" height="1" opacity="0.036" width="1" x="2" y="3" />
            <Rect fill="#FFFFFF" height="1" opacity="0.026" width="1" x="11" y="6" />
            <Rect fill="#000000" height="1" opacity="0.062" width="1" x="7" y="12" />
            <Rect fill="#FFFFFF" height="1" opacity="0.03" width="1" x="15" y="15" />
            <Rect fill="#000000" height="1" opacity="0.052" width="1" x="4" y="16" />
            <Rect fill="#FFFFFF" height="1" opacity="0.024" width="1" x="14" y="2" />
          </Pattern>
        </Defs>

        {/* Soft ambient gallery wall illumination pool */}
        <Ellipse
          cx={haloCx}
          cy={haloCy}
          fill="url(#corridorWallHalo)"
          rx={width * 0.62}
          ry={height * 0.44}
        />

        {/* Soft-feathered volumetric spotlight shaft rotated to the active lamp angle */}
        <Ellipse
          cx={beamCx}
          cy={beamCy}
          fill="url(#corridorCone)"
          rx={beamRx}
          ry={beamRy}
          transform={`rotate(${angle.beamRotateDeg} ${beamCx} ${beamCy})`}
        />

        {/* Anti-banding plaster dither grain layered strictly ABOVE the spotlight beam */}
        <Rect fill="url(#corridorDitherGrain)" height={height} width={width} x={0} y={0} />
      </Svg>
    </View>
  );
});

/**
 * Dramatic theatrical vignette rendered OVER the artwork stage ONLY in pin-spot mode (`grazing-wide`),
 * plunging the darkroom room perimeter into deep shadow while spotlighting the canvas center.
 */
const CorridorPinSpotVignette = memo(function CorridorPinSpotVignette({
  width,
  height,
  visible,
}: {
  width: number;
  height: number;
  visible: boolean;
}) {
  if (!visible) return null;
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.vignetteLayer]}>
      <Svg height={height} width={width}>
        <Defs>
          <RadialGradient cx="50%" cy="46%" id="pinSpotVignette" rx="46%" ry="34%">
            <Stop offset="0" stopColor="#030406" stopOpacity="0" />
            <Stop offset="0.58" stopColor="#030406" stopOpacity="0.10" />
            <Stop offset="0.84" stopColor="#030406" stopOpacity="0.56" />
            <Stop offset="1" stopColor="#030406" stopOpacity="0.82" />
          </RadialGradient>
        </Defs>
        <Rect fill="url(#pinSpotVignette)" height={height} width={width} x={0} y={0} />
      </Svg>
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
  space: PixorySpace;
}) {
  const angleSpec = SPOTLIGHT_ANGLE_SPECS[angleId];
  const lampSpec = SPOTLIGHT_LAMP_PRESETS[lampPreset];
  const falloffK = angleId === 'grazing-wide' ? 3.8 : 3.0;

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

  const slotContainerStyle = useAnimatedStyle(() => {
    const offset = slotIndex - scrollProgressSV.value;
    const beam = Math.exp(-falloffK * offset * offset);
    const scale = 0.94 + 0.06 * beam;
    return {
      transform: [
        { translateX: offset * pageWidth },
        { scale },
      ],
    };
  });

  const shadowStyle = useAnimatedStyle(() => {
    const offset = slotIndex - scrollProgressSV.value;
    const shiftX = Math.max(-40, Math.min(40, angleSpec.shadowBiasX - offset * 20));
    return {
      transform: [{ translateX: shiftX }, { translateY: angleSpec.shadowBiasY }],
    };
  });

  const darkVeilStyle = useAnimatedStyle(() => {
    const offset = slotIndex - scrollProgressSV.value;
    const beam = Math.exp(-falloffK * offset * offset);
    return {
      opacity: Math.max(0, Math.min(0.90, (1 - beam) * 0.88)),
    };
  });

  const placardStyle = useAnimatedStyle(() => {
    const absOff = Math.abs(slotIndex - scrollProgressSV.value);
    const opacity = absOff < 0.28 ? Math.max(0, Math.min(1, 1 - absOff / 0.28)) : 0;
    return { opacity };
  });

  const uri = item.originalFileUri || item.coverThumbnailFileUri || item.thumbnailFileUri || '';
  const cleanTitle = sanitizeTactileCaptionTitle(item.originalFilename);
  const aspectLabel = formatTactileAspectLabel(item.width, item.height);
  const indexCode = `${String(slotIndex + 1).padStart(2, '0')} / ${String(totalCount).padStart(2, '0')}`;

  // Strong, unmistakably directional chiaroscuro lighting gradient across the artwork surface
  const sheenStart =
    angleId === 'left-45'
      ? { x: 0, y: 0 }
      : angleId === 'right-45'
        ? { x: 1, y: 0 }
        : { x: 0.5, y: 0 };
  const sheenEnd =
    angleId === 'left-45'
      ? { x: 1, y: 0.88 }
      : angleId === 'right-45'
        ? { x: 0, y: 0.88 }
        : { x: 0.5, y: 1 };

  const rimRgba = (alpha: number) => {
    const hex = lampSpec.rimHex.replace('#', '');
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(2)})`;
  };

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.corridorSlot,
        { width: pageWidth, height: stageHeight },
        slotContainerStyle,
      ]}
    >
      <View style={[styles.artworkAnchor, { top: box.topOffset, width: box.width }]}>
        {/* Deep multi-layer cast shadow dramatically shifting with lamp angle */}
        <Animated.View
          style={[
            styles.wallShadow,
            { width: box.width, height: box.height },
            shadowStyle,
          ]}
        />

        {/* Framed artwork with angle-responsive lit frame bevel */}
        <View
          style={[
            styles.artworkFrame,
            {
              borderBottomColor: rimRgba(angleSpec.litEdges.bottom),
              borderLeftColor: rimRgba(angleSpec.litEdges.left),
              borderRightColor: rimRgba(angleSpec.litEdges.right),
              borderTopColor: rimRgba(angleSpec.litEdges.top),
              height: box.height,
              width: box.width,
            },
          ]}
        >
          <SecureImage
            allowDownscaling
            contentFit="contain"
            space={space}
            style={StyleSheet.absoluteFill}
            transition={0}
            uri={uri}
          />
          {/* Dramatic directional chiaroscuro wash (lit side warm glow -> unlit side deep shadow) */}
          {angleId !== 'grazing-wide' ? (
            <LinearGradient
              colors={[
                rimRgba(angleSpec.litSideWashOpacity),
                'rgba(0, 0, 0, 0)',
                `rgba(3, 4, 6, ${angleSpec.unlitSideShadeOpacity.toFixed(2)})`,
              ]}
              end={sheenEnd}
              locations={[0, 0.42, 1]}
              pointerEvents="none"
              start={sheenStart}
              style={StyleSheet.absoluteFill}
            />
          ) : null}
          {/* Smooth shadow veil as artwork leaves the center spotlight */}
          <Animated.View style={[styles.artworkVeil, darkVeilStyle]} />
        </View>

        {/* Quiet wall placard emerging only when centered under the spotlight */}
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
 * Midnight Museum Spotlight Corridor ("深夜聚光灯暗廊").
 * - 3-slot virtual horizontal window with strict integer `pageWidth` stride (zero jump).
 * - Soft-feathered volumetric spotlight with 4 dramatic angles (Left 45° / Overhead / Right 45° / Pin-Spot),
 *   real chiaroscuro artwork lighting & cast shadow shift, and top plaster grain anti-banding dither.
 * - Minimalist Leica-grade monochrome darkroom controls.
 */
export const DarkroomGalleryWalkModal = memo(function DarkroomGalleryWalkModal({
  visible,
  images,
  initialImageId,
  ipName,
  space,
  onClose,
  onOpenViewer,
  onOpenTactile,
}: DarkroomGalleryWalkModalProps) {
  const insets = useSafeAreaInsets();
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const isRouteFocused = useRouteFocus();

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

  // Only reset scroll position on fresh open; preserve active artwork across async pool mutations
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

  // Optional gentle gallery auto-stroll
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

  // 3-slot virtual horizontal window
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

        {/* Soft-feathered volumetric multi-angle spotlight + anti-banding grain */}
        <CorridorSpotlightWall
          angleId={angleId}
          height={stageHeight}
          lampPreset={lampPreset}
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
                  scrollProgressSV={scrollProgressSV}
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

        {/* Theatrical pin-spot radial room vignette when `grazing-wide` pin-spot is active */}
        <CorridorPinSpotVignette
          height={stageHeight}
          visible={angleId === 'grazing-wide'}
          width={pageWidth}
        />

        {/* Subtle tap-to-cycle zone over the upper wall beam (keeps away from back button) */}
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

        {/* Quiet minimalist top bar */}
        {chromeVisible ? (
          <Animated.View
            entering={reducedMotion ? undefined : FadeIn.duration(180)}
            exiting={reducedMotion ? undefined : FadeOut.duration(220)}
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

        {/* Refined Leica-style monochrome two-tier darkroom lighting dock */}
        {chromeVisible && activeImage ? (
          <Animated.View
            entering={reducedMotion ? undefined : FadeIn.duration(180)}
            exiting={reducedMotion ? undefined : FadeOut.duration(220)}
            pointerEvents="box-none"
            style={[styles.bottomWrap, { paddingBottom: Math.max(insets.bottom + 14, 22) }]}
          >
            <View style={styles.dockCard}>
              {/* Tier 1: Clean 4-position optical lighting angle selector */}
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

              {/* Tier 2: 3 lamp color temperature dots + quiet icon actions */}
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

                  {onOpenTactile ? (
                    <Pressable
                      accessibilityLabel="实体把玩当前画作"
                      accessibilityRole="button"
                      hitSlop={8}
                      onPress={() => {
                        void Haptics.selectionAsync().catch(() => undefined);
                        setAutoStroll(false);
                        onOpenTactile(activeImage);
                      }}
                      style={({ pressed }) => [styles.dockIconBtn, pressed && styles.pressed]}
                    >
                      <Ionicons color={colors.gallery.darkroomInk} name="cube-outline" size={16} />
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
    backgroundColor: '#040507',
    flex: 1,
    overflow: 'hidden',
  },
  stageWrap: {
    flex: 1,
  },
  vignetteLayer: {
    zIndex: 5,
  },
  corridorSlot: {
    alignItems: 'center',
    left: 0,
    position: 'absolute',
    top: 0,
  },
  artworkAnchor: {
    alignItems: 'center',
    position: 'absolute',
  },
  wallShadow: {
    backgroundColor: 'rgba(0, 0, 0, 0.84)',
    borderRadius: 2,
    position: 'absolute',
    left: 0,
    top: 0,
  },
  artworkFrame: {
    backgroundColor: '#0C0D10',
    borderRadius: 2,
    borderWidth: 1,
    overflow: 'hidden',
  },
  artworkVeil: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#030406',
  },
  placardWrap: {
    alignItems: 'center',
    marginTop: 18,
    maxWidth: '92%',
  },
  placardRule: {
    backgroundColor: 'rgba(246, 232, 204, 0.24)',
    height: StyleSheet.hairlineWidth,
    marginBottom: 8,
    width: 24,
  },
  placardMono: {
    color: 'rgba(244, 240, 232, 0.64)',
    fontFamily: typography.family.mono,
    fontSize: 11,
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
    backgroundColor: 'rgba(18, 19, 22, 0.62)',
    borderColor: 'rgba(255, 255, 255, 0.11)',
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
    color: 'rgba(244, 240, 232, 0.86)',
    fontFamily: typography.family.sansMedium,
  },
  topSubAngle: {
    color: 'rgba(244, 240, 232, 0.44)',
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
    backgroundColor: 'rgba(17, 18, 21, 0.90)',
    borderColor: 'rgba(255, 255, 255, 0.10)',
    borderRadius: 16,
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
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderRadius: 10,
    flex: 1,
    flexDirection: 'row',
    gap: 4,
    height: 32,
    justifyContent: 'center',
  },
  angleCellActive: {
    backgroundColor: 'rgba(244, 242, 236, 0.94)',
  },
  angleCellText: {
    ...typography.createControlLabelStyle(11),
    color: 'rgba(244, 240, 232, 0.66)',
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
    borderColor: 'rgba(244, 242, 236, 0.88)',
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
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderRadius: 15,
    height: 30,
    justifyContent: 'center',
    width: 30,
  },
  dockIconBtnActive: {
    backgroundColor: 'rgba(244, 242, 236, 0.94)',
  },
  emptyWrap: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  emptyText: {
    ...typography.createControlLabelStyle(14),
    color: 'rgba(244, 240, 232, 0.56)',
  },
  pressed: {
    opacity: 0.65,
  },
});
