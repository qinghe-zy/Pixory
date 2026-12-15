import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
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
  FadeIn,
  FadeOut,
  SensorType,
  cancelAnimation,
  runOnJS,
  useAnimatedReaction,
  useAnimatedSensor,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDecay,
  withDelay,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, Line, Pattern, Rect } from 'react-native-svg';

import type { ImageListItem, PixorySpace } from '../../database';
import { colors, spacing, typography } from '../../design/tokens';
import {
  SHAKE_COOLDOWN_MS,
  SHAKE_DELTA_THRESHOLD_MS2,
  SHAKE_WINDOW_MS,
  TABLETOP_MAX_CARDS,
  generateGatheredStackLayout,
  generateScatteredLayout,
  selectTabletopBatch,
  type TabletopCardLayout,
} from '../../utils/tabletopScatterPhysics';
import { InWindowModal } from '../InWindowModal';
import { PersonalStealthCurtain } from '../PersonalStealthCurtain';
import { useRouteFocus } from '../RootOverlayPortal';
import { SecureImage } from '../SecureImage';

export interface TabletopScatterModalProps {
  visible: boolean;
  images: readonly ImageListItem[];
  ipName?: string;
  space: PixorySpace;
  onClose: () => void;
  onOpenViewer?: (image: ImageListItem) => void;
  onOpenTactile?: (image: ImageListItem) => void;
}

const DECK_SPRING = {
  damping: 17,
  stiffness: 165,
  mass: 0.85,
} as const;

const LIFT_SPRING = {
  damping: 18,
  stiffness: 260,
  mass: 0.7,
} as const;

/**
 * Unmountable hardware accelerometer bridge (WP5 Guardrail #5):
 * - Mounted ONLY when modal is visible, route-focused, foregrounded, and not reduced-motion.
 * - Requires dual-peak `|‖a‖ - 9.81| > 11.5` within 350ms (>=45ms apart) + 950ms cooldown.
 */
const ShakeSensorBridge = memo(function ShakeSensorBridge({
  onShakeDetected,
}: {
  onShakeDetected: () => void;
}) {
  const accel = useAnimatedSensor(SensorType.ACCELEROMETER, { interval: 20 });
  const firstPeakAtSV = useSharedValue(-1);
  const lastTriggerAtSV = useSharedValue(-10_000);

  useAnimatedReaction(
    () => {
      const v = accel.sensor.value;
      if (!v) return 0;
      const ax = Number.isFinite(v.x) ? v.x : 0;
      const ay = Number.isFinite(v.y) ? v.y : 0;
      const az = Number.isFinite(v.z) ? v.z : 0;
      return Math.sqrt(ax * ax + ay * ay + az * az);
    },
    (mag) => {
      if (mag <= 0) return;
      const now = Date.now();
      if (now - lastTriggerAtSV.value < SHAKE_COOLDOWN_MS) {
        return;
      }
      const delta = Math.abs(mag - 9.81);
      if (delta <= SHAKE_DELTA_THRESHOLD_MS2) {
        return;
      }
      const first = firstPeakAtSV.value;
      if (first < 0 || now - first > SHAKE_WINDOW_MS) {
        firstPeakAtSV.value = now;
        return;
      }
      if (now - first < 45) {
        return;
      }
      firstPeakAtSV.value = -1;
      lastTriggerAtSV.value = now;
      runOnJS(onShakeDetected)();
    },
    [onShakeDetected],
  );

  return null;
});

const TabletopLinenTexture = memo(function TabletopLinenTexture() {
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg height="100%" width="100%">
        <Defs>
          <Pattern height="14" id="linenWeave" patternUnits="userSpaceOnUse" width="14">
            <Line stroke="#FFFFFF" strokeOpacity="0.025" strokeWidth="0.6" x1="0" x2="14" y1="3" y2="3" />
            <Line stroke="#FFFFFF" strokeOpacity="0.018" strokeWidth="0.6" x1="0" x2="14" y1="10" y2="10" />
            <Line stroke="#FFFFFF" strokeOpacity="0.02" strokeWidth="0.6" x1="4" x2="4" y1="0" y2="14" />
            <Line stroke="#000000" strokeOpacity="0.06" strokeWidth="0.7" x1="11" x2="11" y1="0" y2="14" />
          </Pattern>
        </Defs>
        <Rect fill="url(#linenWeave)" height="100%" width="100%" />
      </Svg>
    </View>
  );
});

const TabletopCard = memo(function TabletopCard({
  item,
  layout,
  index,
  tableWidth,
  tableHeight,
  topInset,
  bottomInset,
  zIndex,
  isFocused,
  space,
  layoutGeneration,
  onBringToFront,
  onToggleFocus,
}: {
  item: ImageListItem;
  layout: TabletopCardLayout;
  index: number;
  tableWidth: number;
  tableHeight: number;
  topInset: number;
  bottomInset: number;
  zIndex: number;
  isFocused: boolean;
  space: PixorySpace;
  layoutGeneration: number;
  onBringToFront: (imageId: number) => void;
  onToggleFocus: (imageId: number) => void;
}) {
  const reducedMotion = useReducedMotion();
  const xSV = useSharedValue(layout.x);
  const ySV = useSharedValue(layout.y);
  const rotSV = useSharedValue(layout.rotationDeg);
  const scaleSV = useSharedValue(1);
  const liftSV = useSharedValue(0);
  const startXSV = useSharedValue(layout.x);
  const startYSV = useSharedValue(layout.y);
  const startRotSV = useSharedValue(layout.rotationDeg);
  const grabOffsetXSV = useSharedValue(0);
  const grabOffsetYSV = useSharedValue(0);
  const preFocusXSV = useSharedValue(layout.x);
  const preFocusYSV = useSharedValue(layout.y);
  const preFocusRotSV = useSharedValue(layout.rotationDeg);
  const wasFocusedRef = useRef(false);

  useEffect(() => {
    const staggerMs = reducedMotion ? 0 : Math.min(180, index * 12);
    preFocusXSV.value = layout.x;
    preFocusYSV.value = layout.y;
    preFocusRotSV.value = layout.rotationDeg;
    if (reducedMotion) {
      xSV.value = layout.x;
      ySV.value = layout.y;
      rotSV.value = layout.rotationDeg;
      scaleSV.value = 1;
      return;
    }
    xSV.value = withDelay(staggerMs, withSpring(layout.x, DECK_SPRING));
    ySV.value = withDelay(staggerMs, withSpring(layout.y, DECK_SPRING));
    rotSV.value = withDelay(staggerMs, withSpring(layout.rotationDeg, DECK_SPRING));
    scaleSV.value = withSpring(1, LIFT_SPRING);
  }, [
    index,
    layout.rotationDeg,
    layout.x,
    layout.y,
    layoutGeneration,
    preFocusRotSV,
    preFocusXSV,
    preFocusYSV,
    reducedMotion,
    rotSV,
    scaleSV,
    xSV,
    ySV,
  ]);

  useEffect(() => {
    if (isFocused) {
      wasFocusedRef.current = true;
      preFocusXSV.value = xSV.value;
      preFocusYSV.value = ySV.value;
      preFocusRotSV.value = rotSV.value;
      const centerX = Math.round((tableWidth - layout.width) * 0.5);
      const centerY = Math.round(topInset + (tableHeight - topInset - bottomInset - layout.height) * 0.44);
      xSV.value = withSpring(centerX, LIFT_SPRING);
      ySV.value = withSpring(centerY, LIFT_SPRING);
      rotSV.value = withSpring(0, LIFT_SPRING);
      scaleSV.value = withSpring(1.36, LIFT_SPRING);
    } else if (wasFocusedRef.current) {
      wasFocusedRef.current = false;
      xSV.value = withSpring(preFocusXSV.value, LIFT_SPRING);
      ySV.value = withSpring(preFocusYSV.value, LIFT_SPRING);
      rotSV.value = withSpring(preFocusRotSV.value, LIFT_SPRING);
      scaleSV.value = withSpring(1, LIFT_SPRING);
    }
  }, [
    bottomInset,
    isFocused,
    layout.height,
    layout.width,
    preFocusRotSV,
    preFocusXSV,
    preFocusYSV,
    rotSV,
    scaleSV,
    tableHeight,
    tableWidth,
    topInset,
    xSV,
    ySV,
  ]);

  const minX = 8;
  const maxX = Math.max(minX, tableWidth - layout.width - 8);
  const minY = Math.max(12, topInset + 16);
  const maxY = Math.max(minY, tableHeight - layout.height - Math.max(76, bottomInset + 64));

  const triggerFlingHaptic = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
  }, []);

  const cardGesture = useMemo(() => {
    // WP5 Guardrail #5: strictly `.maxPointers(1)` so two-finger Pinch on the tabletop is never hijacked
    const pan = Gesture.Pan()
      .enabled(!isFocused)
      .maxPointers(1)
      .minDistance(4)
      .onStart((e) => {
        cancelAnimation(xSV);
        cancelAnimation(ySV);
        cancelAnimation(rotSV);
        startXSV.value = xSV.value;
        startYSV.value = ySV.value;
        startRotSV.value = rotSV.value;
        grabOffsetXSV.value = Math.max(-1, Math.min(1, (e.x - layout.width * 0.5) / Math.max(20, layout.width * 0.5)));
        grabOffsetYSV.value = Math.max(-1, Math.min(1, (e.y - layout.height * 0.5) / Math.max(20, layout.height * 0.5)));
        scaleSV.value = withSpring(1.075, LIFT_SPRING);
        liftSV.value = withSpring(1, LIFT_SPRING);
        runOnJS(onBringToFront)(item.id);
      })
      .onUpdate((e) => {
        xSV.value = startXSV.value + e.translationX;
        ySV.value = startYSV.value + e.translationY;
        // Real lever-arm inertial sway while dragging photo print across linen
        const torqueTilt = (grabOffsetXSV.value * e.velocityY - grabOffsetYSV.value * e.velocityX) * 0.0055;
        const dragTilt = e.velocityX * 0.0042;
        const twist = Math.max(-22, Math.min(22, torqueTilt + dragTilt));
        rotSV.value = startRotSV.value + twist;
      })
      .onEnd((e) => {
        scaleSV.value = withSpring(1, LIFT_SPRING);
        liftSV.value = withSpring(0, { damping: 18, stiffness: 200, mass: 0.8 });

        const speed = Math.sqrt(e.velocityX * e.velocityX + e.velocityY * e.velocityY);
        if (speed > 850) {
          runOnJS(triggerFlingHaptic)();
        }

        // Real sliding friction inertia + soft rubber-band recoil at tabletop boundaries
        xSV.value = withDecay({
          velocity: e.velocityX * 0.96,
          deceleration: 0.9965,
          clamp: [minX, maxX],
          rubberBandEffect: true,
          rubberBandFactor: 0.55,
        });
        ySV.value = withDecay({
          velocity: e.velocityY * 0.96,
          deceleration: 0.9965,
          clamp: [minY, maxY],
          rubberBandEffect: true,
          rubberBandFactor: 0.55,
        });

        // Off-center lever-arm torque spin inertia that smoothly decays to rest
        const angularVel = Math.max(
          -240,
          Math.min(
            240,
            (grabOffsetXSV.value * e.velocityY - grabOffsetYSV.value * e.velocityX) * 0.085 +
              e.velocityX * 0.032,
          ),
        );
        rotSV.value = withDecay({
          velocity: angularVel,
          deceleration: 0.992,
        });
      });

    const tap = Gesture.Tap().onEnd(() => {
      runOnJS(onToggleFocus)(item.id);
    });

    return Gesture.Race(pan, tap);
  }, [
    grabOffsetXSV,
    grabOffsetYSV,
    isFocused,
    item.id,
    layout.height,
    layout.width,
    liftSV,
    maxX,
    maxY,
    minX,
    minY,
    onBringToFront,
    onToggleFocus,
    rotSV,
    scaleSV,
    startRotSV,
    startXSV,
    startYSV,
    triggerFlingHaptic,
    xSV,
    ySV,
  ]);

  // WP5 Guardrail #5: `elevation: 0` on all cards — pure monotonic `zIndex` + dynamic airborne paper shadow!
  const cardAnimStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: xSV.value },
      { translateY: ySV.value },
      { rotate: `${rotSV.value}deg` },
      { scale: scaleSV.value },
    ],
  }));

  const paperShadowAnimStyle = useAnimatedStyle(() => ({
    opacity: 0.42 + liftSV.value * 0.16,
    transform: [
      { translateX: liftSV.value * 7 },
      { translateY: liftSV.value * 11 },
      { scale: 1 + liftSV.value * 0.025 },
    ],
  }));

  const uri = item.thumbnailFileUri || item.coverThumbnailFileUri || item.originalFileUri || '';
  const padSide = layout.variant === 'fine-border' ? 6 : 8;
  const padTop = layout.variant === 'fine-border' ? 6 : 8;
  const padBottom = layout.variant === 'polaroid' ? 24 : layout.variant === 'warm-proof' ? 16 : 6;
  const paperBg =
    layout.variant === 'warm-proof'
      ? '#EFE8DB'
      : layout.variant === 'polaroid'
        ? '#F7F6F2'
        : '#F4F4F0';

  return (
    <GestureDetector gesture={cardGesture}>
      <Animated.View
        style={[
          styles.cardOuter,
          {
            elevation: 0,
            height: layout.height,
            width: layout.width,
            zIndex,
          },
          cardAnimStyle,
        ]}
      >
        {/* Simulated soft multi-depth paper drop shadow separating physically when lifted (no Android elevation zIndex fighting) */}
        <Animated.View
          pointerEvents="none"
          style={[
            styles.simulatedPaperShadow,
            { height: layout.height, width: layout.width },
            paperShadowAnimStyle,
          ]}
        />
        <View
          style={[
            styles.paperSurface,
            {
              backgroundColor: paperBg,
              paddingBottom: padBottom,
              paddingLeft: padSide,
              paddingRight: padSide,
              paddingTop: padTop,
            },
          ]}
        >
          <View style={styles.artWindow}>
            <SecureImage
              allowDownscaling
              contentFit="cover"
              space={space}
              style={StyleSheet.absoluteFill}
              transition={0}
              uri={uri}
            />
          </View>
          {layout.variant === 'polaroid' ? (
            <Text numberOfLines={1} style={styles.polaroidStamp}>
              {`NO.${String(index + 1).padStart(2, '0')}`}
            </Text>
          ) : null}
        </View>
      </Animated.View>
    </GestureDetector>
  );
});

/**
 * Physical Tabletop Photo-Print Scatter ("桌面散落相纸堆").
 * - Capped at 18 thumbUri prints per batch for low Android memory footprint.
 * - Single-finger Pan (`.maxPointers(1)`) + `withDecay` friction slide + two-finger Pinch gather/scatter.
 * - Unmountable `<ShakeSensorBridge />` with dual-peak anti-false-trigger shake detection.
 * - Strictly `elevation: 0` + monotonic `zIndex` + simulated paper shadow for rock-solid Android stacking.
 */
export const TabletopScatterModal = memo(function TabletopScatterModal({
  visible,
  images,
  ipName,
  space,
  onClose,
  onOpenViewer,
  onOpenTactile,
}: TabletopScatterModalProps) {
  const insets = useSafeAreaInsets();
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const isRouteFocused = useRouteFocus();

  const [tableDims, setTableDims] = useState({ width: Math.round(winWidth), height: Math.round(winHeight) });
  const tableWidth = Math.max(240, tableDims.width || winWidth);
  const tableHeight = Math.max(360, tableDims.height || winHeight);

  const [batchSeed, setBatchSeed] = useState(() => (Date.now() ^ 0x2f6e2b1) >>> 0);
  const [layoutSeed, setLayoutSeed] = useState(() => (Date.now() ^ 0x7a93c1d) >>> 0);
  const [gathered, setGathered] = useState(false);
  const [layoutGeneration, setLayoutGeneration] = useState(0);
  const [focusedImageId, setFocusedImageId] = useState<number | null>(null);
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');

  const topZRef = useRef(100);
  const topImageIdRef = useRef<number | null>(null);
  const [zMap, setZMap] = useState<Record<number, number>>({});

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      setAppActive(state === 'active');
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!visible) {
      setFocusedImageId(null);
      return;
    }
    const fresh = (Date.now() ^ 0x51a3f21) >>> 0;
    setBatchSeed(fresh);
    setLayoutSeed(fresh ^ 0x1337);
    setGathered(false);
    setFocusedImageId(null);
    setZMap({});
    topZRef.current = 100;
    topImageIdRef.current = null;
    setLayoutGeneration((g) => g + 1);
  }, [visible]);

  const batch = useMemo(
    () => selectTabletopBatch(images, batchSeed, TABLETOP_MAX_CARDS),
    [batchSeed, images],
  );

  const scatteredLayouts = useMemo(
    () =>
      generateScatteredLayout(
        batch,
        tableWidth,
        tableHeight,
        insets.top,
        insets.bottom,
        layoutSeed,
      ),
    [batch, insets.bottom, insets.top, layoutSeed, tableHeight, tableWidth],
  );

  const activeLayouts = useMemo(
    () =>
      gathered
        ? generateGatheredStackLayout(
            scatteredLayouts,
            tableWidth,
            tableHeight,
            insets.top,
            insets.bottom,
            layoutSeed,
          )
        : scatteredLayouts,
    [gathered, insets.bottom, insets.top, layoutSeed, scatteredLayouts, tableHeight, tableWidth],
  );

  const handleBringToFront = useCallback((imageId: number) => {
    void Haptics.selectionAsync().catch(() => undefined);
    topZRef.current += 1;
    topImageIdRef.current = imageId;
    const nextZ = topZRef.current;
    setFocusedImageId((prev) => (prev === imageId ? prev : null));
    setZMap((prev) => ({ ...prev, [imageId]: nextZ }));
  }, []);

  // Two-step tactile tap: first tap lifts a buried print to the top; tapping the top print focuses it
  const handleToggleFocus = useCallback((imageId: number) => {
    void Haptics.selectionAsync().catch(() => undefined);
    setFocusedImageId((prev) => {
      if (prev === imageId) {
        return null;
      }
      const isAlreadyTop = topImageIdRef.current === imageId;
      topZRef.current += 1;
      topImageIdRef.current = imageId;
      const nextZ = topZRef.current;
      setZMap((m) => ({ ...m, [imageId]: nextZ }));
      return isAlreadyTop ? imageId : null;
    });
  }, []);

  const triggerGather = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    setFocusedImageId(null);
    setGathered(true);
    setLayoutGeneration((g) => g + 1);
  }, []);

  const triggerRescatter = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
    setFocusedImageId(null);
    setGathered(false);
    setLayoutSeed((Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0);
    setLayoutGeneration((g) => g + 1);
  }, []);

  const triggerShuffleBatch = useCallback(() => {
    void Haptics.selectionAsync().catch(() => undefined);
    const next = (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0;
    setFocusedImageId(null);
    setGathered(false);
    setBatchSeed(next);
    setLayoutSeed(next ^ 0x9e37);
    setZMap({});
    topZRef.current = 100;
    topImageIdRef.current = null;
    setLayoutGeneration((g) => g + 1);
  }, []);

  const pinchHandledSV = useSharedValue(false);
  const tablePinchGesture = useMemo(
    () =>
      Gesture.Pinch()
        .onStart(() => {
          pinchHandledSV.value = false;
        })
        .onUpdate((e) => {
          if (pinchHandledSV.value) return;
          if (e.scale < 0.78) {
            pinchHandledSV.value = true;
            runOnJS(triggerGather)();
          } else if (e.scale > 1.24) {
            pinchHandledSV.value = true;
            runOnJS(triggerRescatter)();
          }
        }),
    [pinchHandledSV, triggerGather, triggerRescatter],
  );

  const focusedImage = useMemo(
    () => (focusedImageId != null ? batch.find((it) => it.id === focusedImageId) ?? null : null),
    [batch, focusedImageId],
  );

  const shakeActive = visible && isRouteFocused && appActive && !reducedMotion && batch.length > 0;
  const hasMoreBatches = images.filter((it) => it.mediaType !== 'video').length > TABLETOP_MAX_CARDS;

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
          if (w > 0 && h > 0 && (w !== tableDims.width || h !== tableDims.height)) {
            setTableDims({ width: w, height: h });
          }
        }}
        style={styles.root}
      >
        <ExpoStatusBar animated hidden={false} style="light" translucent />

        {/* Unmountable accelerometer shake bridge (dual-peak 350ms window) */}
        {shakeActive ? <ShakeSensorBridge onShakeDetected={triggerRescatter} /> : null}

        <TabletopLinenTexture />

        {/* Quiet top whisper label */}
        <View pointerEvents="none" style={[styles.topHintWrap, { top: insets.top + 10 }]}>
          <Text style={styles.topHintText}>
            {ipName ? `${ipName} · 拖甩摆弄 · 双指捏拢 · 摇一摇铺开` : '拖甩摆弄 · 双指捏拢 · 摇一摇铺开'}
          </Text>
        </View>

        <GestureDetector gesture={tablePinchGesture}>
          <View style={styles.tableSurface}>
            {focusedImage ? (
              <Pressable
                accessibilityLabel="取消卡片聚焦"
                onPress={() => setFocusedImageId(null)}
                style={styles.focusDimScrim}
              />
            ) : null}

            {batch.map((item, idx) => {
              const cardLayout = activeLayouts[idx];
              if (!cardLayout) return null;
              const zIndex = zMap[item.id] ?? cardLayout.initialZIndex;
              return (
                <TabletopCard
                  bottomInset={insets.bottom}
                  index={idx}
                  isFocused={focusedImageId === item.id}
                  item={item}
                  key={`table-card-${item.id}`}
                  layout={cardLayout}
                  layoutGeneration={layoutGeneration}
                  onBringToFront={handleBringToFront}
                  onToggleFocus={handleToggleFocus}
                  space={space}
                  tableHeight={tableHeight}
                  tableWidth={tableWidth}
                  topInset={insets.top}
                  zIndex={focusedImageId === item.id ? 9999 : zIndex}
                />
              );
            })}
          </View>
        </GestureDetector>

        {/* Focused card quick actions (floating directly above bottom dock) */}
        {focusedImage ? (
          <Animated.View
            entering={reducedMotion ? undefined : FadeIn.duration(150)}
            exiting={reducedMotion ? undefined : FadeOut.duration(120)}
            style={[styles.focusActionWrap, { bottom: Math.max(insets.bottom + 70, 82) }]}
          >
            {onOpenViewer ? (
              <Pressable
                accessibilityLabel="查看原图"
                accessibilityRole="button"
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  onOpenViewer(focusedImage);
                }}
                style={({ pressed }) => [styles.focusActionBtn, pressed && styles.pressed]}
              >
                <Ionicons color="#141518" name="expand-outline" size={14} />
                <Text style={styles.focusActionText}>看原图</Text>
              </Pressable>
            ) : null}
            {onOpenTactile ? (
              <Pressable
                accessibilityLabel="实体把玩"
                accessibilityRole="button"
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  onOpenTactile(focusedImage);
                }}
                style={({ pressed }) => [styles.focusActionBtnDark, pressed && styles.pressed]}
              >
                <Ionicons color={colors.gallery.darkroomInk} name="cube-outline" size={14} />
                <Text style={styles.focusActionTextDark}>实体把玩</Text>
              </Pressable>
            ) : null}
          </Animated.View>
        ) : null}

        {/* Minimal 3-button dock leaving 95% tabletop pure */}
        <View
          pointerEvents="box-none"
          style={[styles.bottomWrap, { paddingBottom: Math.max(insets.bottom + 14, 22) }]}
        >
          <View style={styles.dockPill}>
            <Pressable
              accessibilityLabel={hasMoreBatches ? '换一批相纸' : '重新撒开'}
              accessibilityRole="button"
              onPress={hasMoreBatches ? triggerShuffleBatch : triggerRescatter}
              style={({ pressed }) => [styles.dockBtn, pressed && styles.pressed]}
            >
              <Ionicons color={colors.gallery.darkroomInk} name="shuffle-outline" size={16} />
              <Text style={styles.dockBtnText}>{hasMoreBatches ? '换一批' : '重撒'}</Text>
            </Pressable>

            <View style={styles.dockDivider} />

            <Pressable
              accessibilityLabel={gathered ? '摊开桌面相纸' : '收拢成摞'}
              accessibilityRole="button"
              onPress={gathered ? triggerRescatter : triggerGather}
              style={({ pressed }) => [styles.dockBtn, pressed && styles.pressed]}
            >
              <Ionicons
                color={colors.gallery.darkroomInk}
                name={gathered ? 'apps-outline' : 'layers-outline'}
                size={15}
              />
              <Text style={styles.dockBtnText}>{gathered ? '摊开' : '收拢'}</Text>
            </Pressable>

            <View style={styles.dockDivider} />

            <Pressable
              accessibilityLabel="退出桌面相纸堆"
              accessibilityRole="button"
              hitSlop={8}
              onPress={onClose}
              style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
            >
              <Ionicons color={colors.gallery.darkroomInk} name="close" size={17} />
            </Pressable>
          </View>
        </View>

        <PersonalStealthCurtain space={space} />
      </View>
    </InWindowModal>
  );
});

const styles = StyleSheet.create({
  root: {
    backgroundColor: '#121316',
    flex: 1,
    overflow: 'hidden',
  },
  topHintWrap: {
    alignItems: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    zIndex: 4,
  },
  topHintText: {
    ...typography.createControlLabelStyle(11),
    color: 'rgba(244, 240, 232, 0.36)',
    letterSpacing: 0.4,
  },
  tableSurface: {
    flex: 1,
  },
  focusDimScrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(6, 7, 10, 0.52)',
    zIndex: 9990,
  },
  cardOuter: {
    left: 0,
    position: 'absolute',
    top: 0,
  },
  simulatedPaperShadow: {
    backgroundColor: 'rgba(0, 0, 0, 0.42)',
    borderRadius: 3,
    left: 3,
    position: 'absolute',
    top: 6,
  },
  paperSurface: {
    borderColor: 'rgba(0, 0, 0, 0.14)',
    borderRadius: 2.5,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
  },
  artWindow: {
    backgroundColor: '#1C1D21',
    flex: 1,
    overflow: 'hidden',
  },
  polaroidStamp: {
    bottom: 6,
    color: 'rgba(42, 38, 32, 0.42)',
    fontFamily: typography.family.mono,
    fontSize: 8.5,
    letterSpacing: 0.9,
    position: 'absolute',
    right: 9,
  },
  focusActionWrap: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    zIndex: 10005,
  },
  focusActionBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(246, 244, 240, 0.94)',
    borderRadius: 18,
    flexDirection: 'row',
    gap: 6,
    height: 36,
    paddingHorizontal: 15,
  },
  focusActionText: {
    ...typography.createControlLabelStyle(12.5),
    color: '#141518',
    fontFamily: typography.family.sansMedium,
  },
  focusActionBtnDark: {
    alignItems: 'center',
    backgroundColor: 'rgba(24, 25, 30, 0.92)',
    borderColor: 'rgba(255, 255, 255, 0.18)',
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 6,
    height: 36,
    paddingHorizontal: 15,
  },
  focusActionTextDark: {
    ...typography.createControlLabelStyle(12.5),
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.sansMedium,
  },
  bottomWrap: {
    alignItems: 'center',
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
    zIndex: 10010,
  },
  dockPill: {
    alignItems: 'center',
    backgroundColor: 'rgba(20, 21, 25, 0.90)',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  dockBtn: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 5,
    height: 32,
    paddingHorizontal: 10,
  },
  dockBtnText: {
    ...typography.createControlLabelStyle(12),
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.sansMedium,
  },
  dockDivider: {
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    height: 15,
    width: StyleSheet.hairlineWidth,
  },
  closeBtn: {
    alignItems: 'center',
    height: 32,
    justifyContent: 'center',
    width: 32,
  },
  pressed: {
    opacity: 0.65,
  },
});
