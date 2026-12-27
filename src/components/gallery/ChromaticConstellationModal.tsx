import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Circle, Line, Text as SvgText } from 'react-native-svg';

import {
  imageRepository,
  runWithDatabaseSpace,
  type PixorySpace,
} from '../../database';
import { colors, radius, spacing, typography } from '../../design/tokens';
import { useStableBottomInset, useStableTopInset } from '../../hooks/useStableTopInset';
import {
  computeFocalPinchTransform,
  smoothstepWorklet,
  type ConstellationCluster,
  type HueEqualizerTick,
  type SheetSnapPoints,
  type SheetSnapState,
} from '../../utils/constellationCluster';
import {
  computeConstellationCardSize,
  computeConstellationLayout,
  CONSTELLATION_CARD_BASE_SIZE,
  CONSTELLATION_DISK_RATIO,
  CONSTELLATION_FAN_END_SCALE,
  CONSTELLATION_FAN_START_SCALE,
  CONSTELLATION_MAX_POINTS,
  CONSTELLATION_MAX_SCALE,
  CONSTELLATION_MAX_VISIBLE_CARDS,
  CONSTELLATION_SVG_FADE_END_SCALE,
  CONSTELLATION_SVG_FADE_START_SCALE,
  CONSTELLATION_ZOOM_CARD_THRESHOLD,
  findNearestConstellationNode,
  selectVisibleConstellationCards,
  type ConstellationNode,
  type ConstellationSourcePoint,
  type ConstellationZone,
} from '../../utils/constellationLayout';
import { InWindowModal } from '../InWindowModal';
import { PersonalStealthCurtain } from '../PersonalStealthCurtain';
import { useOnRouteResume, useRouteFocus } from '../RootOverlayPortal';
import { getAssetMutationVersion } from '../../services/assetMutationEvents';
import { SecureImage } from '../SecureImage';
import {
  ConstellationListSheet,
  type ConstellationListSheetHandle,
} from './ConstellationListSheet';

const ZOOMED_CARD_SCREEN_SIZE = CONSTELLATION_CARD_BASE_SIZE;
const ZOOMED_DECODE_SIZE = { width: 192, height: 192 } as const;
const SLOT_INDICES = Array.from({ length: CONSTELLATION_MAX_VISIBLE_CARDS }, (_, idx) => idx);
const MAX_VISIBLE_CLUSTER_BADGES = 18;

const PolarGridSvg = memo(function PolarGridSvg({
  size,
  hueTicks,
}: {
  size: number;
  hueTicks: ReadonlyArray<HueEqualizerTick>;
}) {
  const half = size / 2;
  const maxR = half * CONSTELLATION_DISK_RATIO;
  const rings = [maxR * 0.22, maxR * 0.58, maxR];
  const spokes = Array.from({ length: 12 }, (_, idx) => idx * 30);

  return (
    <Svg height={size} width={size}>
      {rings.map((r, idx) => (
        <Circle
          cx={half}
          cy={half}
          fill="none"
          key={`ring-${idx}`}
          r={r}
          stroke="rgba(255, 255, 255, 0.08)"
          strokeDasharray={idx === 0 ? '2 3' : undefined}
          strokeWidth={0.6}
        />
      ))}

      {spokes.map((deg) => {
        const rad = ((deg - 90) * Math.PI) / 180;
        const x1 = half + Math.cos(rad) * (maxR * 0.14);
        const y1 = half + Math.sin(rad) * (maxR * 0.14);
        const x2 = half + Math.cos(rad) * maxR;
        const y2 = half + Math.sin(rad) * maxR;
        return (
          <Line
            key={`spoke-${deg}`}
            stroke="rgba(255, 255, 255, 0.05)"
            strokeWidth={0.5}
            x1={x1}
            x2={x2}
            y1={y1}
            y2={y2}
          />
        );
      })}

      {hueTicks.map(({ rawDeg, mappedDeg, label }) => {
        const rad = ((mappedDeg - 90) * Math.PI) / 180;
        // Keep degree labels safely inside the disk rim so 240°/60° never clip on narrow phones
        const labelR = maxR - 20;
        const tx = half + Math.cos(rad) * labelR;
        const ty = half + Math.sin(rad) * labelR + 3;
        return (
          <SvgText
            fill="rgba(255, 255, 255, 0.30)"
            fontFamily={typography.family.numeric}
            fontSize="8.5"
            key={`deg-${rawDeg}`}
            textAnchor="middle"
            x={tx}
            y={ty}
          >
            {label}
          </SvgText>
        );
      })}
    </Svg>
  );
});

const StarfieldDotsSvg = memo(function StarfieldDotsSvg({
  size,
  nodes,
  activeZone,
}: {
  size: number;
  nodes: ReadonlyArray<ConstellationNode>;
  activeZone: ConstellationZone;
}) {
  return (
    <Svg height={size} width={size}>
      {nodes.map((node) => {
        const dimmed = activeZone !== 'all' && node.zone !== activeZone;
        return (
          <Circle
            cx={node.x}
            cy={node.y}
            fill={node.hex}
            fillOpacity={dimmed ? 0.16 : 0.94}
            key={node.id}
            r={node.dotRadius}
            stroke={node.isFavorite ? 'rgba(255, 255, 255, 0.72)' : 'none'}
            strokeWidth={node.isFavorite ? 0.65 : 0}
          />
        );
      })}
    </Svg>
  );
});

/**
 * Ultra-lightweight SVG layer rendering ONLY the 4..12 items currently visible in S1 drawer
 * so base 1200-node StarfieldDotsSvg NEVER re-renders during list scrolling.
 */
const RadarVisibleDotsOverlay = memo(function RadarVisibleDotsOverlay({
  size,
  visibleNodes,
  focusId,
}: {
  size: number;
  visibleNodes: ReadonlyArray<ConstellationNode>;
  focusId: number | null;
}) {
  if (visibleNodes.length === 0) return null;
  return (
    <Svg height={size} pointerEvents="none" style={StyleSheet.absoluteFill} width={size}>
      {visibleNodes.map((node) => {
        const isFocus = node.id === focusId;
        return (
          <Circle
            cx={node.x}
            cy={node.y}
            fill={node.hex}
            fillOpacity={1}
            key={`radar-vis-${node.id}`}
            r={node.dotRadius + (isFocus ? 2.2 : 1.4)}
            stroke={isFocus ? '#FFFFFF' : 'rgba(255, 255, 255, 0.75)'}
            strokeWidth={isFocus ? 1.1 : 0.6}
          />
        );
      })}
    </Svg>
  );
});

const ConstellationZoomSlot = memo(function ConstellationZoomSlot({
  node,
  selected,
  stageCenterX,
  stageCenterY,
  halfCanvas,
  scaleSV,
  translateXSV,
  translateYSV,
  backdropScaleSV,
  backdropTranslateYSV,
  space,
  onSelect,
}: {
  node: ConstellationNode | null;
  selected: boolean;
  stageCenterX: number;
  stageCenterY: number;
  halfCanvas: number;
  scaleSV: SharedValue<number>;
  translateXSV: SharedValue<number>;
  translateYSV: SharedValue<number>;
  backdropScaleSV: SharedValue<number>;
  backdropTranslateYSV: SharedValue<number>;
  space: PixorySpace;
  onSelect: (id: number) => void;
}) {
  const nodeXSV = useSharedValue(node ? node.x : 0);
  const nodeYSV = useSharedValue(node ? node.y : 0);
  const fanDxSV = useSharedValue(node ? node.fanDx : 0);
  const fanDySV = useSharedValue(node ? node.fanDy : 0);
  const hasNodeSV = useSharedValue(node ? 1 : 0);

  useLayoutEffect(() => {
    if (node) {
      nodeXSV.value = node.x;
      nodeYSV.value = node.y;
      fanDxSV.value = node.fanDx;
      fanDySV.value = node.fanDy;
      hasNodeSV.value = 1;
    } else {
      hasNodeSV.value = 0;
    }
  }, [fanDxSV, fanDySV, hasNodeSV, node, nodeXSV, nodeYSV]);

  const slotAnimStyle = useAnimatedStyle(() => {
    if (hasNodeSV.value <= 0) {
      return {
        opacity: 0,
        transform: [{ translateX: -9999 }, { translateY: -9999 }, { scale: 0.25 }],
      };
    }
    const curScale = scaleSV.value;
    const bs = backdropScaleSV.value;
    const bty = backdropTranslateYSV.value;
    const opacity = interpolate(
      curScale,
      [CONSTELLATION_ZOOM_CARD_THRESHOLD - 0.12, CONSTELLATION_ZOOM_CARD_THRESHOLD + 0.18],
      [0, 1],
      Extrapolation.CLAMP,
    );
    const fanT = smoothstepWorklet(
      CONSTELLATION_FAN_START_SCALE,
      CONSTELLATION_FAN_END_SCALE,
      curScale,
    );
    const cardPx = computeConstellationCardSize(curScale) * Math.max(0.76, bs);
    const sx =
      stageCenterX +
      ((nodeXSV.value - halfCanvas) * curScale + translateXSV.value + fanDxSV.value * fanT) * bs;
    const sy =
      stageCenterY +
      ((nodeYSV.value - halfCanvas) * curScale + translateYSV.value + fanDySV.value * fanT) * bs +
      bty;
    return {
      opacity,
      transform: [
        { translateX: sx - ZOOMED_CARD_SCREEN_SIZE / 2 },
        { translateY: sy - ZOOMED_CARD_SCREEN_SIZE / 2 },
        { scale: cardPx / ZOOMED_CARD_SCREEN_SIZE },
      ],
    };
  }, [
    backdropScaleSV,
    backdropTranslateYSV,
    fanDxSV,
    fanDySV,
    halfCanvas,
    hasNodeSV,
    nodeXSV,
    nodeYSV,
    scaleSV,
    stageCenterX,
    stageCenterY,
    translateXSV,
    translateYSV,
  ]);

  return (
    <Animated.View
      collapsable={false}
      pointerEvents={node ? 'auto' : 'none'}
      style={[
        styles.zoomedCardShell,
        {
          width: ZOOMED_CARD_SCREEN_SIZE,
          height: ZOOMED_CARD_SCREEN_SIZE,
          zIndex: selected ? 20 : 1,
        },
        slotAnimStyle,
      ]}
    >
      {node ? (
        <Pressable
          collapsable={false}
          onPress={() => onSelect(node.id)}
          style={styles.zoomedCardInner}
        >
          <SecureImage
            contentFit="cover"
            decodeTargetSize={ZOOMED_DECODE_SIZE}
            recyclingKey={`constellation-${space}-${node.id}`}
            space={space}
            style={StyleSheet.absoluteFill}
            transition={0}
            uri={node.previewUri}
          />
          {/* Subtle 0.5dp low-noise inner border (zero glaring white borders at rest) */}
          <View
            pointerEvents="none"
            style={[
              styles.zoomedCardHairline,
              selected
                ? styles.zoomedCardHairlineSelected
                : styles.zoomedCardHairlineNormal,
            ]}
          />
        </Pressable>
      ) : null}
    </Animated.View>
  );
});

export interface ChromaticConstellationModalProps {
  visible: boolean;
  space: PixorySpace;
  /** Optional IP scope to render a single-IP Color Observatory. */
  ipId?: number;
  title?: string;
  onClose: () => void;
  /** Opens ImageViewerScreen WITHOUT closing this modal so RouteFocusContext preserves zoom/pan/drawer. */
  onOpenImage: (point: ConstellationSourcePoint) => void;
  onToast: (message: string) => void;
}

/**
 * Full-screen #050505 Darkroom OKLab Chromatic Constellation Observatory (WP3).
 */
export const ChromaticConstellationModal = memo(function ChromaticConstellationModal({
  visible,
  space,
  ipId,
  title,
  onClose,
  onOpenImage,
  onToast,
}: ChromaticConstellationModalProps) {
  const reducedMotion = useReducedMotion();
  const isRouteFocused = useRouteFocus();
  const topInset = useStableTopInset();
  const bottomInset = useStableBottomInset();
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  // Measure actual RootOverlayHost root container so Android edge-to-edge height matches 1:1 (zero bottom black void or double bar)
  const [containerDims, setContainerDims] = useState({ width: winWidth, height: winHeight });
  const handleRootLayout = useCallback((ev: LayoutChangeEvent) => {
    const { width, height } = ev.nativeEvent.layout;
    if (width > 100 && height > 200) {
      setContainerDims((prev) =>
        Math.abs(prev.width - width) < 1 && Math.abs(prev.height - height) < 1
          ? prev
          : { width, height },
      );
    }
  }, []);
  const screenWidth = containerDims.width > 0 ? containerDims.width : winWidth;
  const screenHeight = containerDims.height > 0 ? containerDims.height : winHeight;

  const collapsedSheetHeight = Math.max(10, bottomInset + 6) + 52;
  const stageWidth = screenWidth;
  const stageHeight = Math.max(320, screenHeight - collapsedSheetHeight);
  const stageCenterX = stageWidth / 2;
  const stageCenterY = stageHeight / 2;
  // Expanded disk: uses full width up to healthy aspect headroom for crisp mobile constellation view
  const canvasSize = Math.min(screenWidth, Math.max(300, stageHeight - topInset - 16));
  const halfCanvas = canvasSize / 2;

  const snaps: SheetSnapPoints = useMemo(
    () => ({
      yS0: Math.max(240, screenHeight - collapsedSheetHeight),
      yS1: Math.round(screenHeight * 0.5),
      yS2: topInset + 10,
    }),
    [collapsedSheetHeight, screenHeight, topInset],
  );

  // Strictly component-lifecycle data (zero module-level cache)
  const [sourcePoints, setSourcePoints] = useState<ConstellationSourcePoint[]>([]);
  const [unindexedCount, setUnindexedCount] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [activeZone, setActiveZone] = useState<ConstellationZone>('all');
  const [sheetSnapState, setSheetSnapState] = useState<SheetSnapState>('S0');
  const [activeCluster, setActiveCluster] = useState<ConstellationCluster | null>(null);
  const [radarVisibleIds, setRadarVisibleIds] = useState<number[]>([]);
  const [radarFocusId, setRadarFocusId] = useState<number | null>(null);
  const [viewportSnapshot, setViewportSnapshot] = useState<{
    scale: number;
    tx: number;
    ty: number;
  }>({ scale: 1, tx: 0, ty: 0 });

  const pointsRef = useRef<ConstellationSourcePoint[]>([]);
  pointsRef.current = sourcePoints;
  const lastCardPressAtRef = useRef(0);
  const hasShownHintRef = useRef(false);
  const sheetSnapStateRef = useRef<SheetSnapState>('S0');
  sheetSnapStateRef.current = sheetSnapState;
  const sheetRef = useRef<ConstellationListSheetHandle | null>(null);
  const slotAssignmentsRef = useRef<Array<ConstellationNode | null>>(
    Array.from({ length: CONSTELLATION_MAX_VISIBLE_CARDS }, () => null),
  );

  const scaleSV = useSharedValue(1);
  const translateXSV = useSharedValue(0);
  const translateYSV = useSharedValue(0);
  const savedScaleSV = useSharedValue(1);
  const savedTxSV = useSharedValue(0);
  const savedTySV = useSharedValue(0);
  const pinchStartScaleSV = useSharedValue(1);
  const pinchStartEventScaleSV = useSharedValue(1);
  const pinchStartTxSV = useSharedValue(0);
  const pinchStartTySV = useSharedValue(0);
  const pinchStartFocalXSV = useSharedValue(stageCenterX);
  const pinchStartFocalYSV = useSharedValue(stageCenterY);
  const panArmedSV = useSharedValue(false);
  const panStartedSV = useSharedValue(false);
  const pinchStartedSV = useSharedValue(false);
  const pinchActiveSV = useSharedValue(false);
  const hasMountedCardsInPinchSV = useSharedValue(false);
  const lastSyncScaleSV = useSharedValue(1);
  const lastSyncTxSV = useSharedValue(0);
  const lastSyncTySV = useSharedValue(0);
  const maxAllowedScaleSV = useSharedValue(CONSTELLATION_MAX_SCALE);
  const selectedXSV = useSharedValue(0);
  const selectedYSV = useSharedValue(0);
  const selectedFanDxSV = useSharedValue(0);
  const selectedFanDySV = useSharedValue(0);
  const hasSelectionSV = useSharedValue(0);

  // Sheet continuous position SharedValue & inner camera S0->S1->S2 interpolation
  // (outer clipping stage stays 100% full screenWidth so S1 NEVER creates left/right black bars)
  const sheetTranslateYSV = useSharedValue(snaps.yS0);
  const stageScaleS1 = useMemo(() => {
    const availH = Math.max(180, snaps.yS1 - (topInset + 54));
    return Math.max(0.54, Math.min(0.76, availH / Math.max(240, canvasSize * 1.02)));
  }, [canvasSize, snaps.yS1, topInset]);
  const stageShiftYS1 = useMemo(() => {
    const visualCenterY = (topInset + 48 + snaps.yS1) / 2;
    return visualCenterY - stageCenterY;
  }, [snaps.yS1, stageCenterY, topInset]);

  const hintOpacitySV = useSharedValue(0);

  // Radar UI-thread SharedValues
  const radarActiveSV = useSharedValue(0);
  const radarFocusXSV = useSharedValue(halfCanvas);
  const radarFocusYSV = useSharedValue(halfCanvas);
  const radarFocusFanDxSV = useSharedValue(0);
  const radarFocusFanDySV = useSharedValue(0);
  const radarDimOpacitySV = useSharedValue(1);
  const radarPulseSV = useSharedValue(0);

  const prevYS0Ref = useRef(snaps.yS0);
  useEffect(() => {
    // Only re-align resting S0 baseline when layout height (`snaps.yS0`) changes while settled in S0;
    // NEVER cancel an in-flight S1 -> S0 closing spring when `sheetSnapState` switches to `'S0'`!
    if (prevYS0Ref.current !== snaps.yS0) {
      prevYS0Ref.current = snaps.yS0;
      if (sheetSnapState === 'S0') {
        cancelAnimation(sheetTranslateYSV);
        sheetTranslateYSV.value = snaps.yS0;
      }
    }
  }, [sheetSnapState, sheetTranslateYSV, snaps.yS0]);

  const layout = useMemo(
    () => computeConstellationLayout(sourcePoints, canvasSize),
    [canvasSize, sourcePoints],
  );

  const nodeById = useMemo(
    () => new Map(layout.nodes.map((n) => [n.id, n])),
    [layout.nodes],
  );

  useLayoutEffect(() => {
    maxAllowedScaleSV.value = layout.regime === 'macro-gallery' ? 8.0 : CONSTELLATION_MAX_SCALE;
  }, [layout.regime, maxAllowedScaleSV]);

  const selectedNode = useMemo(
    () => (selectedId !== null ? nodeById.get(selectedId) ?? null : null),
    [nodeById, selectedId],
  );

  useLayoutEffect(() => {
    if (selectedNode) {
      selectedXSV.value = selectedNode.x;
      selectedYSV.value = selectedNode.y;
      selectedFanDxSV.value = selectedNode.fanDx;
      selectedFanDySV.value = selectedNode.fanDy;
      hasSelectionSV.value = 1;
    } else {
      hasSelectionSV.value = 0;
    }
  }, [hasSelectionSV, selectedFanDxSV, selectedFanDySV, selectedNode, selectedXSV, selectedYSV]);

  // Sync Radar overlay SharedValues with current S1 list focus without touching 1200-node SVG
  const radarFocusNode = useMemo(
    () => (radarFocusId !== null ? nodeById.get(radarFocusId) ?? null : null),
    [nodeById, radarFocusId],
  );

  useEffect(() => {
    const isS1Radar = visible && sheetSnapState === 'S1' && radarVisibleIds.length > 0;
    radarDimOpacitySV.value = withTiming(isS1Radar ? 0.3 : 1, { duration: 180 });
    if (visible && sheetSnapState === 'S1' && radarFocusNode) {
      radarFocusXSV.value = radarFocusNode.x;
      radarFocusYSV.value = radarFocusNode.y;
      radarFocusFanDxSV.value = radarFocusNode.fanDx;
      radarFocusFanDySV.value = radarFocusNode.fanDy;
      radarActiveSV.value = 1;
    } else {
      radarActiveSV.value = 0;
    }
  }, [
    radarActiveSV,
    radarDimOpacitySV,
    radarFocusFanDxSV,
    radarFocusFanDySV,
    radarFocusNode,
    radarFocusXSV,
    radarFocusYSV,
    radarVisibleIds.length,
    sheetSnapState,
    visible,
  ]);

  // Pause infinite pulse animation whenever route is unfocused (e.g. buried beneath ImageViewerScreen)
  useEffect(() => {
    if (visible && isRouteFocused && sheetSnapState === 'S1' && radarFocusNode && !reducedMotion) {
      radarPulseSV.value = 0;
      radarPulseSV.value = withRepeat(
        withSequence(
          withTiming(1, { duration: 950 }),
          withTiming(0, { duration: 950 }),
        ),
        -1,
        false,
      );
      return () => cancelAnimation(radarPulseSV);
    }
    cancelAnimation(radarPulseSV);
    radarPulseSV.value = 0;
    return undefined;
  }, [isRouteFocused, radarFocusNode, radarPulseSV, reducedMotion, sheetSnapState, visible]);

  // 3-second fading whisper on initial open (zero persistence)
  useEffect(() => {
    if (visible && !hasShownHintRef.current && layout.regime !== 'empty') {
      hasShownHintRef.current = true;
      hintOpacitySV.value = 1;
      hintOpacitySV.value = withDelay(3000, withTiming(0, { duration: 420 }));
    } else if (!visible) {
      cancelAnimation(hintOpacitySV);
      hintOpacitySV.value = 0;
    }
  }, [hintOpacitySV, layout.regime, visible]);

  const resetCamera = useCallback(
    (animated = true) => {
      cancelAnimation(scaleSV);
      cancelAnimation(translateXSV);
      cancelAnimation(translateYSV);
      if (animated) {
        scaleSV.value = withTiming(1, { duration: 240 });
        translateXSV.value = withTiming(0, { duration: 240 });
        translateYSV.value = withTiming(0, { duration: 240 });
      } else {
        scaleSV.value = 1;
        translateXSV.value = 0;
        translateYSV.value = 0;
      }
      savedScaleSV.value = 1;
      savedTxSV.value = 0;
      savedTySV.value = 0;
      lastSyncScaleSV.value = 1;
      lastSyncTxSV.value = 0;
      lastSyncTySV.value = 0;
      slotAssignmentsRef.current.fill(null);
      setViewportSnapshot({ scale: 1, tx: 0, ty: 0 });
    },
    [
      lastSyncScaleSV,
      lastSyncTxSV,
      lastSyncTySV,
      savedScaleSV,
      savedTxSV,
      savedTySV,
      scaleSV,
      translateXSV,
      translateYSV,
    ],
  );

  // Load observatory points strictly inside component lifecycle via runWithDatabaseSpace
  useEffect(() => {
    if (!visible) {
      setSourcePoints([]);
      setUnindexedCount(0);
      setSelectedId(null);
      setActiveZone('all');
      setActiveCluster(null);
      setSheetSnapState('S0');
      setRadarVisibleIds([]);
      setRadarFocusId(null);
      resetCamera(false);
      return;
    }

    let cancelled = false;
    setIsLoading(true);
    void runWithDatabaseSpace(space, (db) =>
      imageRepository.listChromaticConstellationPoints(db, CONSTELLATION_MAX_POINTS, ipId != null ? { ipId } : undefined),
    )
      .then((res) => {
        if (cancelled) return;
        setSourcePoints(res.items);
        setUnindexedCount(res.unindexedCount);
      })
      .catch((error) => {
        if (!cancelled) {
          onToast(error instanceof Error ? `星图加载失败：${error.message}` : '星图加载失败');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [ipId, onToast, resetCamera, space, visible]);

  // Reconcile surviving nodes when returning from ImageViewerScreen via RouteFocusContext (keeps drawer & scroll!)
  const reconcileOnResume = useCallback(async () => {
    const current = pointsRef.current;
    if (current.length === 0) return;
    try {
      const ids = current.map((item) => item.id);
      const liveItems = await runWithDatabaseSpace(space, (db) =>
        imageRepository.findByIds(db, ids, { mediaType: 'image' }),
      );
      const liveSet = new Set(liveItems.map((item) => item.id));
      const favById = new Map(liveItems.map((item) => [item.id, Boolean(item.isFavorite)]));
      let favChanged = false;
      const filtered = current
        .filter((item) => liveSet.has(item.id))
        .map((item) => {
          const nextFav = favById.get(item.id) ?? item.isFavorite;
          if (nextFav !== item.isFavorite) {
            favChanged = true;
          }
          return nextFav === item.isFavorite ? item : { ...item, isFavorite: nextFav };
        });
      if (filtered.length !== current.length || favChanged) {
        setSourcePoints(filtered);
        setSelectedId((prev) => (prev !== null && liveSet.has(prev) ? prev : null));
      }
    } catch {
      // Silent non-critical resume reconciliation
    }
  }, [space]);

  useOnRouteResume(
    visible,
    () => {
      void reconcileOnResume();
    },
    () => getAssetMutationVersion(space),
  );

  const syncViewportSnapshot = useCallback((scale: number, tx: number, ty: number) => {
    setViewportSnapshot({ scale, tx, ty });
  }, []);

  const handleOpenClusterInSheet = useCallback((cluster: ConstellationCluster) => {
    lastCardPressAtRef.current = Date.now();
    void Haptics.selectionAsync().catch(() => undefined);
    setSelectedId(cluster.memberIds[0] ?? null);
    setActiveCluster(cluster);
    sheetRef.current?.snapTo('S1');
  }, []);

  const handleSelectCard = useCallback((id: number) => {
    lastCardPressAtRef.current = Date.now();
    void Haptics.selectionAsync().catch(() => undefined);
    setSelectedId(id);
    if (sheetSnapStateRef.current === 'S1') {
      sheetRef.current?.scrollToNodeId(id);
    }
  }, []);

  // Half-sheet (S1) tile tap: locate & highlight the star on the observatory above + show compact floating open card
  // (upward -26dp camera bias keeps the focused artwork clear of the floating capsule).
  const handleSelectNodeFromHalfSheet = useCallback(
    (node: ConstellationNode) => {
      setSelectedId(node.id);
      setRadarFocusId(node.id);
      const maxScale = layout.regime === 'macro-gallery' ? 8.0 : CONSTELLATION_MAX_SCALE;
      const targetScale = Math.max(
        layout.regime === 'macro-gallery' ? 2.2 : 2.8,
        Math.min(maxScale, scaleSV.value),
      );
      const fanT = smoothstepWorklet(
        CONSTELLATION_FAN_START_SCALE,
        CONSTELLATION_FAN_END_SCALE,
        targetScale,
      );
      const bs = Math.max(0.5, stageScaleS1);
      const upwardBiasCanvas = -26 / bs;
      const maxPan = canvasSize * Math.max(0.6, targetScale * 0.55);
      const nextTx = Math.max(
        -maxPan,
        Math.min(maxPan, -(node.x - halfCanvas) * targetScale - node.fanDx * fanT),
      );
      const nextTy = Math.max(
        -maxPan,
        Math.min(
          maxPan,
          -(node.y - halfCanvas) * targetScale - node.fanDy * fanT + upwardBiasCanvas,
        ),
      );
      cancelAnimation(scaleSV);
      cancelAnimation(translateXSV);
      cancelAnimation(translateYSV);
      scaleSV.value = withSpring(targetScale, { damping: 22, stiffness: 210 });
      translateXSV.value = withSpring(nextTx, { damping: 22, stiffness: 210 });
      translateYSV.value = withSpring(nextTy, { damping: 22, stiffness: 210 });
      savedScaleSV.value = targetScale;
      savedTxSV.value = nextTx;
      savedTySV.value = nextTy;
      lastSyncScaleSV.value = targetScale;
      lastSyncTxSV.value = nextTx;
      lastSyncTySV.value = nextTy;
      syncViewportSnapshot(targetScale, nextTx, nextTy);
    },
    [
      canvasSize,
      halfCanvas,
      lastSyncScaleSV,
      lastSyncTxSV,
      lastSyncTySV,
      layout.regime,
      savedScaleSV,
      savedTxSV,
      savedTySV,
      scaleSV,
      stageScaleS1,
      syncViewportSnapshot,
      translateXSV,
      translateYSV,
    ],
  );

  const handleStageTap = useCallback(
    (
      tapX: number,
      tapY: number,
      currentScale: number,
      currentTx: number,
      currentTy: number,
      currentBs: number,
      currentBty: number,
    ) => {
      if (Date.now() - lastCardPressAtRef.current < 320) return;
      const safeBs = Math.max(0.3, currentBs);
      const localTapX = (tapX - stageCenterX) / safeBs;
      const localTapY = (tapY - stageCenterY - currentBty) / safeBs;
      const canvasX = (localTapX - currentTx) / currentScale + halfCanvas;
      const canvasY = (localTapY - currentTy) / currentScale + halfCanvas;

      // In low-zoom S0/S1 mode, tapping a crowded star cluster opens it directly in the S1 drawer
      if (layout.regime === 'starfield' && currentScale < 4.2 && layout.clusters.length > 0) {
        const hitR = Math.max(14, 24 / currentScale);
        let bestCluster: ConstellationCluster | null = null;
        let bestDistSq = hitR * hitR;
        for (const cl of layout.clusters) {
          if (activeZone !== 'all') {
            const firstNode = nodeById.get(cl.memberIds[0]);
            if (firstNode && firstNode.zone !== activeZone) continue;
          }
          const dx = cl.cx - canvasX;
          const dy = cl.cy - canvasY;
          const dSq = dx * dx + dy * dy;
          if (dSq <= bestDistSq) {
            bestDistSq = dSq;
            bestCluster = cl;
          }
        }
        if (bestCluster) {
          handleOpenClusterInSheet(bestCluster);
          return;
        }
      }

      const zoomedCardScreenRadius = computeConstellationCardSize(currentScale) * 0.55;
      const hitRadius =
        layout.regime === 'macro-gallery'
          ? Math.max(32, 34 / Math.max(1, currentScale))
          : currentScale >= CONSTELLATION_ZOOM_CARD_THRESHOLD
            ? Math.max(18, zoomedCardScreenRadius / currentScale)
            : Math.max(16, 26 / currentScale);
      const searchPool =
        activeZone === 'all'
          ? layout.nodes
          : layout.nodes.filter((n) => n.zone === activeZone);
      const hit = findNearestConstellationNode(searchPool, canvasX, canvasY, hitRadius, currentScale);
      if (hit) {
        void Haptics.selectionAsync().catch(() => undefined);
        setSelectedId(hit.id);
        if (sheetSnapStateRef.current === 'S1') {
          sheetRef.current?.scrollToNodeId(hit.id);
        }
      } else {
        setSelectedId((prev) => (prev === null ? null : null));
      }
    },
    [
      activeZone,
      handleOpenClusterInSheet,
      halfCanvas,
      layout.clusters,
      layout.nodes,
      layout.regime,
      nodeById,
      stageCenterX,
      stageCenterY,
    ],
  );

  const handleDoubleTap = useCallback(
    (tapX: number, tapY: number, currentBs: number, currentBty: number) => {
      void Haptics.selectionAsync().catch(() => undefined);
      if (scaleSV.value > 2.2) {
        resetCamera(true);
        return;
      }
      const safeBs = Math.max(0.3, currentBs);
      const adjFocalX = stageCenterX + (tapX - stageCenterX) / safeBs;
      const adjFocalY = stageCenterY + (tapY - stageCenterY - currentBty) / safeBs;
      const nextScale = layout.regime === 'starfield' ? 6.0 : 3.0;
      const focal = computeFocalPinchTransform({
        prevScale: scaleSV.value,
        prevTx: translateXSV.value,
        prevTy: translateYSV.value,
        nextScale,
        focalX: adjFocalX,
        focalY: adjFocalY,
        stageCenterX,
        stageCenterY,
      });
      const maxPan = canvasSize * Math.max(0.6, nextScale * 0.55);
      const nextTx = Math.max(-maxPan, Math.min(maxPan, focal.tx));
      const nextTy = Math.max(-maxPan, Math.min(maxPan, focal.ty));

      cancelAnimation(scaleSV);
      cancelAnimation(translateXSV);
      cancelAnimation(translateYSV);
      scaleSV.value = withTiming(nextScale, { duration: 240 });
      translateXSV.value = withTiming(nextTx, { duration: 240 });
      translateYSV.value = withTiming(nextTy, { duration: 240 });
      savedScaleSV.value = nextScale;
      savedTxSV.value = nextTx;
      savedTySV.value = nextTy;
      lastSyncScaleSV.value = nextScale;
      lastSyncTxSV.value = nextTx;
      lastSyncTySV.value = nextTy;
      syncViewportSnapshot(nextScale, nextTx, nextTy);
    },
    [
      canvasSize,
      lastSyncScaleSV,
      lastSyncTxSV,
      lastSyncTySV,
      layout.regime,
      resetCamera,
      savedScaleSV,
      savedTxSV,
      savedTySV,
      scaleSV,
      stageCenterX,
      stageCenterY,
      syncViewportSnapshot,
      translateXSV,
      translateYSV,
    ],
  );

  const handleJumpZone = useCallback(
    (zone: ConstellationZone) => {
      void Haptics.selectionAsync().catch(() => undefined);
      setActiveCluster(null);
      setActiveZone(zone);
      if (zone !== 'all') {
        setSelectedId((prev) => {
          if (prev === null) return null;
          const node = nodeById.get(prev);
          return node && node.zone === zone ? prev : null;
        });
      }
      const summary = layout.zoneSummaries.find((s) => s.zone === zone);
      if (!summary || zone === 'all') {
        resetCamera(true);
        return;
      }
      const nextScale = Math.min(CONSTELLATION_MAX_SCALE, summary.targetScale);
      const diskRadius = halfCanvas * CONSTELLATION_DISK_RATIO;
      const targetCanvasX = summary.focusNx * diskRadius;
      const targetCanvasY = summary.focusNy * diskRadius;
      const maxPan = canvasSize * Math.max(0.6, nextScale * 0.55);
      const nextTx = Math.max(-maxPan, Math.min(maxPan, -targetCanvasX * nextScale));
      const nextTy = Math.max(-maxPan, Math.min(maxPan, -targetCanvasY * nextScale));

      cancelAnimation(scaleSV);
      cancelAnimation(translateXSV);
      cancelAnimation(translateYSV);
      scaleSV.value = withTiming(nextScale, { duration: 260 });
      translateXSV.value = withTiming(nextTx, { duration: 260 });
      translateYSV.value = withTiming(nextTy, { duration: 260 });
      savedScaleSV.value = nextScale;
      savedTxSV.value = nextTx;
      savedTySV.value = nextTy;
      lastSyncScaleSV.value = nextScale;
      lastSyncTxSV.value = nextTx;
      lastSyncTySV.value = nextTy;
      syncViewportSnapshot(nextScale, nextTx, nextTy);
    },
    [
      canvasSize,
      halfCanvas,
      lastSyncScaleSV,
      lastSyncTxSV,
      lastSyncTySV,
      layout.zoneSummaries,
      nodeById,
      resetCamera,
      savedScaleSV,
      savedTxSV,
      savedTySV,
      scaleSV,
      syncViewportSnapshot,
      translateXSV,
      translateYSV,
    ],
  );

  // Continuous camera transform synced in UI thread directly to drawer `sheetTranslateYSV`
  // (applied to internal projection so outer clipping shell remains full screenWidth with zero black sidebars)
  const backdropScaleSV = useDerivedValue(() => {
    const targetS2Scale = Math.min(stageScaleS1 - 0.04, 0.66);
    return interpolate(
      sheetTranslateYSV.value,
      [snaps.yS2, snaps.yS1, snaps.yS0],
      [targetS2Scale, stageScaleS1, 1],
      Extrapolation.CLAMP,
    );
  }, [snaps.yS0, snaps.yS1, snaps.yS2, stageScaleS1]);

  const backdropTranslateYSV = useDerivedValue(() =>
    interpolate(
      sheetTranslateYSV.value,
      [snaps.yS2, snaps.yS1, snaps.yS0],
      [stageShiftYS1 - 14, stageShiftYS1, 0],
      Extrapolation.CLAMP,
    ),
  );

  // List scroll settle -> only gently center if already manually zoomed (>1.15x) & focus is off-screen
  const handleRadarScrollSettled = useCallback(
    (focusId: number | null) => {
      if (!focusId || sheetSnapStateRef.current !== 'S1') return;
      const curScale = scaleSV.value;
      if (curScale <= 1.15) return;
      const node = nodeById.get(focusId);
      if (!node) return;

      const fanT = smoothstepWorklet(
        CONSTELLATION_FAN_START_SCALE,
        CONSTELLATION_FAN_END_SCALE,
        curScale,
      );
      const bs = Math.max(0.35, backdropScaleSV.value);
      const bty = backdropTranslateYSV.value;
      const curTx = translateXSV.value;
      const curTy = translateYSV.value;
      const sx =
        stageCenterX +
        ((node.x - halfCanvas) * curScale + curTx + node.fanDx * fanT) * bs;
      const sy =
        stageCenterY +
        ((node.y - halfCanvas) * curScale + curTy + node.fanDy * fanT) * bs +
        bty;

      const margin = 44;
      const visibleBottom = Math.min(stageHeight, snaps.yS1) - margin;
      const visibleTop = topInset + 48;
      const outside =
        sx < margin || sx > stageWidth - margin || sy < visibleTop || sy > visibleBottom;
      if (!outside) return;

      const maxPan = canvasSize * Math.max(0.6, curScale * 0.55);
      const nextTx = Math.max(
        -maxPan,
        Math.min(maxPan, -(node.x - halfCanvas) * curScale - node.fanDx * fanT),
      );
      const nextTy = Math.max(
        -maxPan,
        Math.min(maxPan, -(node.y - halfCanvas) * curScale - node.fanDy * fanT),
      );
      translateXSV.value = withSpring(nextTx, { damping: 22, stiffness: 180 });
      translateYSV.value = withSpring(nextTy, { damping: 22, stiffness: 180 });
      savedTxSV.value = nextTx;
      savedTySV.value = nextTy;
      syncViewportSnapshot(curScale, nextTx, nextTy);
    },
    [
      backdropScaleSV,
      backdropTranslateYSV,
      canvasSize,
      halfCanvas,
      nodeById,
      savedTxSV,
      savedTySV,
      scaleSV,
      snaps.yS1,
      stageCenterX,
      stageCenterY,
      stageHeight,
      stageWidth,
      syncViewportSnapshot,
      topInset,
      translateXSV,
      translateYSV,
    ],
  );

  const handleRadarViewablesChange = useCallback(
    (visibleIds: number[], focusId: number | null) => {
      setRadarVisibleIds(visibleIds);
      setRadarFocusId(focusId);
    },
    [],
  );

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .maxPointers(1)
        .minDistance(6)
        .onTouchesDown((e) => {
          'worklet';
          // Only arm single-finger pan on a fresh 1-pointer touch-down; a leftover finger after
          // releasing a 2-finger pinch MUST NEVER trigger a rogue pan jump!
          if (e.numberOfTouches === 1 && !pinchActiveSV.value) {
            panArmedSV.value = true;
          } else {
            panArmedSV.value = false;
            panStartedSV.value = false;
          }
        })
        .onBegin(() => {
          'worklet';
          panStartedSV.value = false;
          if (pinchActiveSV.value || !panArmedSV.value) return;
          savedTxSV.value = translateXSV.value;
          savedTySV.value = translateYSV.value;
        })
        .onStart(() => {
          'worklet';
          if (pinchActiveSV.value || !panArmedSV.value) return;
          panStartedSV.value = true;
          cancelAnimation(translateXSV);
          cancelAnimation(translateYSV);
          savedTxSV.value = translateXSV.value;
          savedTySV.value = translateYSV.value;
        })
        .onUpdate((event) => {
          'worklet';
          if (!panStartedSV.value || !panArmedSV.value || pinchActiveSV.value) return;
          const bs = Math.max(0.35, backdropScaleSV.value);
          const maxPan = canvasSize * Math.max(0.6, scaleSV.value * 0.55);
          translateXSV.value = Math.max(
            -maxPan,
            Math.min(maxPan, savedTxSV.value + event.translationX / bs),
          );
          translateYSV.value = Math.max(
            -maxPan,
            Math.min(maxPan, savedTySV.value + event.translationY / bs),
          );
          if (scaleSV.value >= CONSTELLATION_ZOOM_CARD_THRESHOLD - 0.12) {
            const panDelta = Math.hypot(
              translateXSV.value - lastSyncTxSV.value,
              translateYSV.value - lastSyncTySV.value,
            );
            if (panDelta >= 96) {
              lastSyncScaleSV.value = scaleSV.value;
              lastSyncTxSV.value = translateXSV.value;
              lastSyncTySV.value = translateYSV.value;
              runOnJS(syncViewportSnapshot)(scaleSV.value, translateXSV.value, translateYSV.value);
            }
          }
        })
        .onFinalize(() => {
          'worklet';
          panArmedSV.value = false;
          if (!panStartedSV.value) {
            return;
          }
          panStartedSV.value = false;
          if (pinchActiveSV.value) return;
          savedTxSV.value = translateXSV.value;
          savedTySV.value = translateYSV.value;
          lastSyncScaleSV.value = scaleSV.value;
          lastSyncTxSV.value = translateXSV.value;
          lastSyncTySV.value = translateYSV.value;
          runOnJS(syncViewportSnapshot)(scaleSV.value, translateXSV.value, translateYSV.value);
        }),
    [
      backdropScaleSV,
      canvasSize,
      lastSyncScaleSV,
      lastSyncTxSV,
      lastSyncTySV,
      panArmedSV,
      panStartedSV,
      pinchActiveSV,
      savedTxSV,
      savedTySV,
      scaleSV,
      syncViewportSnapshot,
      translateXSV,
      translateYSV,
    ],
  );

  const pinchGesture = useMemo(
    () =>
      Gesture.Pinch()
        .onTouchesDown((e) => {
          'worklet';
          if (e.numberOfTouches >= 2) {
            panArmedSV.value = false;
            panStartedSV.value = false;
          }
        })
        .onBegin((event) => {
          'worklet';
          // NEVER set pinchActiveSV = true in onBegin! Android RNGH fires Pinch.onBegin on single-finger touch-down,
          // which would lock out single-finger panning while zoomed in.
          pinchStartedSV.value = false;
          hasMountedCardsInPinchSV.value = scaleSV.value >= CONSTELLATION_ZOOM_CARD_THRESHOLD - 0.1;
          pinchStartScaleSV.value = scaleSV.value;
          pinchStartEventScaleSV.value = Math.max(0.1, event.scale || 1);
          pinchStartTxSV.value = translateXSV.value;
          pinchStartTySV.value = translateYSV.value;
          pinchStartFocalXSV.value = event.focalX;
          pinchStartFocalYSV.value = event.focalY;
        })
        .onStart((event) => {
          'worklet';
          if (event.numberOfPointers < 2) return;
          pinchStartedSV.value = true;
          pinchActiveSV.value = true;
          panArmedSV.value = false;
          panStartedSV.value = false;
          cancelAnimation(scaleSV);
          cancelAnimation(translateXSV);
          cancelAnimation(translateYSV);
          pinchStartScaleSV.value = scaleSV.value;
          pinchStartEventScaleSV.value = Math.max(0.1, event.scale || 1);
          pinchStartTxSV.value = translateXSV.value;
          pinchStartTySV.value = translateYSV.value;
          pinchStartFocalXSV.value = event.focalX;
          pinchStartFocalYSV.value = event.focalY;
        })
        .onUpdate((event) => {
          'worklet';
          // CRITICAL: Ignore 1-pointer tail frames right as one finger lifts before the other!
          // On Android RNGH, focalX/Y teleports from the 2-finger midpoint to the remaining finger,
          // causing the zoomed observatory to jump elsewhere right on release.
          if (!pinchStartedSV.value || event.numberOfPointers < 2) return;
          const bs = Math.max(0.35, backdropScaleSV.value);
          const bty = backdropTranslateYSV.value;
          const relativeScale = event.scale / Math.max(0.1, pinchStartEventScaleSV.value);
          const next = Math.max(
            0.95,
            Math.min(maxAllowedScaleSV.value, pinchStartScaleSV.value * relativeScale),
          );
          const adjStartFocalX = stageCenterX + (pinchStartFocalXSV.value - stageCenterX) / bs;
          const adjStartFocalY = stageCenterY + (pinchStartFocalYSV.value - stageCenterY - bty) / bs;
          const focal = computeFocalPinchTransform({
            prevScale: pinchStartScaleSV.value,
            prevTx: pinchStartTxSV.value,
            prevTy: pinchStartTySV.value,
            nextScale: next,
            focalX: adjStartFocalX,
            focalY: adjStartFocalY,
            stageCenterX,
            stageCenterY,
          });
          const maxPan = canvasSize * Math.max(0.6, next * 0.55);
          const nextTx = Math.max(
            -maxPan,
            Math.min(maxPan, focal.tx + (event.focalX - pinchStartFocalXSV.value) / bs),
          );
          const nextTy = Math.max(
            -maxPan,
            Math.min(maxPan, focal.ty + (event.focalY - pinchStartFocalYSV.value) / bs),
          );

          scaleSV.value = next;
          translateXSV.value = nextTx;
          translateYSV.value = nextTy;

          // Guardrail #3: never thrash/evict mounted slots mid-pinch; ONLY allow one initial light mount
          // when crossing into card-visible zoom threshold so zooming up without lifting fingers reveals cards immediately.
          const threshold = CONSTELLATION_ZOOM_CARD_THRESHOLD - 0.08;
          if (!hasMountedCardsInPinchSV.value && next >= threshold) {
            hasMountedCardsInPinchSV.value = true;
            lastSyncScaleSV.value = next;
            lastSyncTxSV.value = nextTx;
            lastSyncTySV.value = nextTy;
            runOnJS(syncViewportSnapshot)(next, nextTx, nextTy);
          }
        })
        .onEnd(() => {
          'worklet';
          // Disarm pan and sync latest valid 2-finger pinch transform BEFORE releasing pinchActiveSV
          panArmedSV.value = false;
          panStartedSV.value = false;
          savedTxSV.value = translateXSV.value;
          savedTySV.value = translateYSV.value;
          savedScaleSV.value = Math.max(1, Math.min(maxAllowedScaleSV.value, scaleSV.value));
        })
        .onFinalize(() => {
          'worklet';
          panArmedSV.value = false;
          panStartedSV.value = false;
          savedTxSV.value = translateXSV.value;
          savedTySV.value = translateYSV.value;
          pinchActiveSV.value = false;
          if (!pinchStartedSV.value) {
            return;
          }
          pinchStartedSV.value = false;
          const curScale = scaleSV.value;
          const clamped = Math.max(1, Math.min(maxAllowedScaleSV.value, curScale));
          savedScaleSV.value = clamped;
          if (clamped <= 1.02) {
            scaleSV.value = withTiming(1, { duration: 180 });
            translateXSV.value = withTiming(0, { duration: 180 });
            translateYSV.value = withTiming(0, { duration: 180 });
            savedScaleSV.value = 1;
            savedTxSV.value = 0;
            savedTySV.value = 0;
            lastSyncScaleSV.value = 1;
            lastSyncTxSV.value = 0;
            lastSyncTySV.value = 0;
            runOnJS(syncViewportSnapshot)(1, 0, 0);
          } else {
            if (Math.abs(clamped - curScale) > 0.001) {
              scaleSV.value = withTiming(clamped, { duration: 140 });
            }
            const curTx = translateXSV.value;
            const curTy = translateYSV.value;
            savedTxSV.value = curTx;
            savedTySV.value = curTy;
            lastSyncScaleSV.value = clamped;
            lastSyncTxSV.value = curTx;
            lastSyncTySV.value = curTy;
            runOnJS(syncViewportSnapshot)(clamped, curTx, curTy);
          }
        }),
    [
      backdropScaleSV,
      backdropTranslateYSV,
      canvasSize,
      hasMountedCardsInPinchSV,
      lastSyncScaleSV,
      lastSyncTxSV,
      lastSyncTySV,
      maxAllowedScaleSV,
      panArmedSV,
      panStartedSV,
      pinchActiveSV,
      pinchStartEventScaleSV,
      pinchStartFocalXSV,
      pinchStartFocalYSV,
      pinchStartScaleSV,
      pinchStartTxSV,
      pinchStartTySV,
      pinchStartedSV,
      savedScaleSV,
      savedTxSV,
      savedTySV,
      scaleSV,
      stageCenterX,
      stageCenterY,
      syncViewportSnapshot,
      translateXSV,
      translateYSV,
    ],
  );

  const doubleTapGesture = useMemo(
    () =>
      Gesture.Tap()
        .numberOfTaps(2)
        .maxDelay(260)
        .onEnd((event) => {
          'worklet';
          runOnJS(handleDoubleTap)(
            event.x,
            event.y,
            backdropScaleSV.value,
            backdropTranslateYSV.value,
          );
        }),
    [backdropScaleSV, backdropTranslateYSV, handleDoubleTap],
  );

  const singleTapGesture = useMemo(
    () =>
      Gesture.Tap()
        .numberOfTaps(1)
        .maxDistance(8)
        .requireExternalGestureToFail(doubleTapGesture)
        .onEnd((event) => {
          'worklet';
          runOnJS(handleStageTap)(
            event.x,
            event.y,
            scaleSV.value,
            translateXSV.value,
            translateYSV.value,
            backdropScaleSV.value,
            backdropTranslateYSV.value,
          );
        }),
    [
      backdropScaleSV,
      backdropTranslateYSV,
      doubleTapGesture,
      handleStageTap,
      scaleSV,
      translateXSV,
      translateYSV,
    ],
  );

  const composedGesture = useMemo(
    () =>
      Gesture.Race(
        Gesture.Simultaneous(panGesture, pinchGesture),
        Gesture.Exclusive(doubleTapGesture, singleTapGesture),
      ),
    [doubleTapGesture, panGesture, pinchGesture, singleTapGesture],
  );

  // Outer stage shell stays full screenWidth at S0 and S1 (zero side blackbars); only fades in S1 -> S2
  const stageHostShellStyle = useAnimatedStyle(() => {
    const contentOpacity = interpolate(
      sheetTranslateYSV.value,
      [snaps.yS2, snaps.yS1],
      [0, 1],
      Extrapolation.CLAMP,
    );
    return {
      opacity: contentOpacity,
    };
  }, [sheetTranslateYSV, snaps.yS1, snaps.yS2]);

  const topOverlayFadeStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      sheetTranslateYSV.value,
      [snaps.yS2, snaps.yS1],
      [0, 1],
      Extrapolation.CLAMP,
    ),
  }));

  const stageDimScrimStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      sheetTranslateYSV.value,
      [snaps.yS2, snaps.yS1, snaps.yS0],
      [0.48, 0, 0],
      Extrapolation.CLAMP,
    ),
  }));

  const canvasTransformStyle = useAnimatedStyle(() => {
    const bs = backdropScaleSV.value;
    const bty = backdropTranslateYSV.value;
    return {
      transform: [
        { translateX: translateXSV.value * bs },
        { translateY: translateYSV.value * bs + bty },
        { scale: scaleSV.value * bs },
      ],
    };
  }, [backdropScaleSV, backdropTranslateYSV, scaleSV, translateXSV, translateYSV]);

  const floatingCapsuleAnimStyle = useAnimatedStyle(() => {
    const topY = Math.max(topInset + 56, sheetTranslateYSV.value - 58);
    const opacity = interpolate(
      sheetTranslateYSV.value,
      [snaps.yS2, snaps.yS1 - 24],
      [0, 1],
      Extrapolation.CLAMP,
    );
    return {
      opacity,
      transform: [{ translateY: topY }],
    };
  }, [sheetTranslateYSV, snaps.yS1, snaps.yS2, topInset]);

  // Anti-Android-SVG-Blur: dim reticle gently while fading star dots completely to 0 before 4x fan-out
  // so zoomed cards NEVER leave orphan dots behind or desync during petal expansion.
  const gridFadeStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      scaleSV.value,
      [CONSTELLATION_SVG_FADE_START_SCALE, CONSTELLATION_SVG_FADE_END_SCALE + 0.65],
      [1, 0.14],
      Extrapolation.CLAMP,
    ),
  }));

  const svgFadeStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      scaleSV.value,
      [CONSTELLATION_SVG_FADE_START_SCALE, CONSTELLATION_SVG_FADE_END_SCALE],
      [1, 0],
      Extrapolation.CLAMP,
    ),
  }));

  const radarBaseDimStyle = useAnimatedStyle(() => ({
    opacity: radarDimOpacitySV.value,
  }));

  const hintPillStyle = useAnimatedStyle(() => ({
    opacity: hintOpacitySV.value,
  }));

  // Screen-space constant 0.75px Radar Vector Overlay positioned OUTSIDE scaled container
  const radarLineStyle = useAnimatedStyle(() => {
    if (radarActiveSV.value <= 0) {
      return { opacity: 0 };
    }
    const bs = backdropScaleSV.value;
    const bty = backdropTranslateYSV.value;
    const fanT = smoothstepWorklet(
      CONSTELLATION_FAN_START_SCALE,
      CONSTELLATION_FAN_END_SCALE,
      scaleSV.value,
    );

    const ox = stageCenterX + translateXSV.value * bs;
    const oy = stageCenterY + translateYSV.value * bs + bty;
    const tx =
      stageCenterX +
      ((radarFocusXSV.value - halfCanvas) * scaleSV.value +
        translateXSV.value +
        radarFocusFanDxSV.value * fanT) *
        bs;
    const ty =
      stageCenterY +
      ((radarFocusYSV.value - halfCanvas) * scaleSV.value +
        translateYSV.value +
        radarFocusFanDySV.value * fanT) *
        bs +
      bty;

    const mx = (ox + tx) * 0.5;
    const my = (oy + ty) * 0.5;
    const dx = tx - ox;
    const dy = ty - oy;
    const len = Math.sqrt(dx * dx + dy * dy);
    const angle = Math.atan2(dy, dx);
    return {
      opacity: len > 4 ? 0.55 : 0,
      width: Math.max(1, len),
      transform: [
        { translateX: mx - Math.max(1, len) * 0.5 },
        { translateY: my - 0.375 },
        { rotate: `${angle}rad` },
      ],
    };
  }, [
    backdropScaleSV,
    backdropTranslateYSV,
    halfCanvas,
    radarActiveSV,
    radarFocusFanDxSV,
    radarFocusFanDySV,
    radarFocusXSV,
    radarFocusYSV,
    scaleSV,
    stageCenterX,
    stageCenterY,
    translateXSV,
    translateYSV,
  ]);

  const radarRingStyle = useAnimatedStyle(() => {
    if (radarActiveSV.value <= 0) {
      return {
        opacity: 0,
        transform: [{ translateX: -9999 }, { translateY: -9999 }],
      };
    }
    const bs = backdropScaleSV.value;
    const bty = backdropTranslateYSV.value;
    const fanT = smoothstepWorklet(
      CONSTELLATION_FAN_START_SCALE,
      CONSTELLATION_FAN_END_SCALE,
      scaleSV.value,
    );
    const tx =
      stageCenterX +
      ((radarFocusXSV.value - halfCanvas) * scaleSV.value +
        translateXSV.value +
        radarFocusFanDxSV.value * fanT) *
        bs;
    const ty =
      stageCenterY +
      ((radarFocusYSV.value - halfCanvas) * scaleSV.value +
        translateYSV.value +
        radarFocusFanDySV.value * fanT) *
        bs +
      bty;
    const pulseScale = 0.85 + radarPulseSV.value * 0.55;
    const pulseOpacity = 0.9 - radarPulseSV.value * 0.55;
    return {
      opacity: pulseOpacity,
      transform: [{ translateX: tx - 12 }, { translateY: ty - 12 }, { scale: pulseScale }],
    };
  }, [
    backdropScaleSV,
    backdropTranslateYSV,
    halfCanvas,
    radarActiveSV,
    radarFocusFanDxSV,
    radarFocusFanDySV,
    radarFocusXSV,
    radarFocusYSV,
    radarPulseSV,
    scaleSV,
    stageCenterX,
    stageCenterY,
    translateXSV,
    translateYSV,
  ]);

  const crosshairStyle = useAnimatedStyle(() => {
    if (hasSelectionSV.value <= 0) {
      return {
        opacity: 0,
        transform: [{ translateX: -9999 }, { translateY: -9999 }],
      };
    }
    const bs = backdropScaleSV.value;
    const bty = backdropTranslateYSV.value;
    const fanT = smoothstepWorklet(
      CONSTELLATION_FAN_START_SCALE,
      CONSTELLATION_FAN_END_SCALE,
      scaleSV.value,
    );
    const sx =
      stageCenterX +
      ((selectedXSV.value - halfCanvas) * scaleSV.value +
        translateXSV.value +
        selectedFanDxSV.value * fanT) *
        bs;
    const sy =
      stageCenterY +
      ((selectedYSV.value - halfCanvas) * scaleSV.value +
        translateYSV.value +
        selectedFanDySV.value * fanT) *
        bs +
      bty;
    return {
      opacity: 1,
      transform: [{ translateX: sx - 13 }, { translateY: sy - 13 }],
    };
  }, [
    backdropScaleSV,
    backdropTranslateYSV,
    halfCanvas,
    hasSelectionSV,
    scaleSV,
    selectedFanDxSV,
    selectedFanDySV,
    selectedXSV,
    selectedYSV,
    stageCenterX,
    stageCenterY,
    translateXSV,
    translateYSV,
  ]);

  const isStageSuspended = sheetSnapState === 'S2';

  // Live rectangular-stage culled zoomed cards mapped into 18 stable fixed slots (paused when S2 covers screen)
  const slotNodes = useMemo(() => {
    const slots = slotAssignmentsRef.current;
    if (
      isStageSuspended ||
      layout.regime !== 'starfield' ||
      viewportSnapshot.scale < CONSTELLATION_ZOOM_CARD_THRESHOLD - 0.1
    ) {
      return Array.from({ length: CONSTELLATION_MAX_VISIBLE_CARDS }, () => null as ConstellationNode | null);
    }

    const zoneNodes =
      activeZone === 'all'
        ? layout.nodes
        : layout.nodes.filter((n) => n.zone === activeZone);
    const effectiveCullW =
      sheetSnapState === 'S1'
        ? Math.round(stageWidth / Math.max(0.5, stageScaleS1))
        : stageWidth;
    const nextNodes = selectVisibleConstellationCards(
      zoneNodes,
      {
        translateX: viewportSnapshot.tx,
        translateY: viewportSnapshot.ty,
        scale: viewportSnapshot.scale,
        viewportWidth: effectiveCullW,
        viewportHeight: stageHeight,
        canvasSize,
      },
      CONSTELLATION_MAX_VISIBLE_CARDS,
    );

    const nextById = new Map(nextNodes.map((n) => [n.id, n]));
    const updatedSlots: Array<ConstellationNode | null> = Array.from(
      { length: CONSTELLATION_MAX_VISIBLE_CARDS },
      () => null,
    );
    const placedIds = new Set<number>();

    for (let i = 0; i < slots.length; i += 1) {
      const existing = slots[i];
      if (existing && nextById.has(existing.id)) {
        updatedSlots[i] = nextById.get(existing.id) ?? existing;
        placedIds.add(existing.id);
      }
    }

    let cursor = 0;
    for (const node of nextNodes) {
      if (placedIds.has(node.id)) continue;
      while (cursor < updatedSlots.length && updatedSlots[cursor] !== null) {
        cursor += 1;
      }
      if (cursor >= updatedSlots.length) break;
      updatedSlots[cursor] = node;
      placedIds.add(node.id);
    }

    return updatedSlots;
  }, [
    activeZone,
    canvasSize,
    isStageSuspended,
    layout.nodes,
    layout.regime,
    sheetSnapState,
    stageHeight,
    stageScaleS1,
    stageWidth,
    viewportSnapshot,
  ]);

  useLayoutEffect(() => {
    slotAssignmentsRef.current = slotNodes;
  }, [slotNodes]);

  const radarVisibleNodes = useMemo(() => {
    if (radarVisibleIds.length === 0) return [];
    const list: ConstellationNode[] = [];
    for (const id of radarVisibleIds) {
      const found = nodeById.get(id);
      if (found) list.push(found);
    }
    return list;
  }, [nodeById, radarVisibleIds]);

  const topClusterBadges = useMemo(() => {
    if (layout.regime !== 'starfield' || viewportSnapshot.scale >= 2.2) return [];
    return layout.clusters
      .filter((cl) => {
        if (activeZone === 'all') return true;
        const first = nodeById.get(cl.memberIds[0]);
        return first?.zone === activeZone;
      })
      .sort((a, b) => b.count - a.count)
      .slice(0, MAX_VISIBLE_CLUSTER_BADGES);
  }, [activeZone, layout.clusters, layout.regime, nodeById, viewportSnapshot.scale]);

  const showSelectionDockBar = Boolean(selectedNode && sheetSnapState !== 'S2');

  return (
    <InWindowModal animationType="fade" onRequestClose={onClose} visible={visible}>
      <View collapsable={false} onLayout={handleRootLayout} style={styles.root}>
        {/* Scaled & Rounded Backdrop Card (Root edges remain square at S0/S1; transition 0->18dp in S1->S2) */}
        <Animated.View
          collapsable={false}
          pointerEvents={isStageSuspended ? 'none' : 'box-none'}
          style={[styles.stageBackdropShell, stageHostShellStyle]}
        >
          {/* Full Rectangular Observatory Stage */}
          <View style={[styles.stageArea, { width: stageWidth, height: stageHeight }]}>
            {isLoading ? (
              <View style={styles.centerFeedback}>
                <ActivityIndicator color="rgba(242,242,239,0.65)" size="small" />
                <Text style={styles.feedbackText}>正在绘制 OKLab 色彩星盘…</Text>
              </View>
            ) : layout.regime === 'empty' ? (
              <View style={styles.centerFeedback}>
                <Ionicons color="rgba(242,242,239,0.38)" name="planet-outline" size={30} />
                <Text style={styles.emptyTitle}>暂无已提取主色的作品</Text>
                <Text style={styles.emptyDesc}>
                  导入图片并完成后台主色索引后，全部作品将按 OKLab 色相与色度落位成星盘。
                </Text>
              </View>
            ) : (
              <GestureDetector gesture={composedGesture}>
                <View collapsable={false} style={[styles.stageClipRect, { width: stageWidth, height: stageHeight }]}>
                  <Animated.View
                    collapsable={false}
                    style={[
                      styles.canvasInner,
                      {
                        width: canvasSize,
                        height: canvasSize,
                        left: stageCenterX - halfCanvas,
                        top: stageCenterY - halfCanvas,
                      },
                      canvasTransformStyle,
                    ]}
                  >
                    {/* Layer 1: Polar coordinate reticle */}
                    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, gridFadeStyle]}>
                      <PolarGridSvg hueTicks={layout.hueTicks} size={canvasSize} />
                    </Animated.View>

                    {/* Layer 2 (Dense starfield): Static 1200-node SVG dimmed smoothly on UI thread when S1 radar active */}
                    {layout.regime === 'starfield' && !isStageSuspended ? (
                      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, svgFadeStyle]}>
                        <Animated.View style={[StyleSheet.absoluteFill, radarBaseDimStyle]}>
                          <StarfieldDotsSvg
                            activeZone={activeZone}
                            nodes={layout.nodes}
                            size={canvasSize}
                          />
                        </Animated.View>
                        {sheetSnapState === 'S1' && radarVisibleNodes.length > 0 ? (
                          <RadarVisibleDotsOverlay
                            focusId={radarFocusId}
                            size={canvasSize}
                            visibleNodes={radarVisibleNodes}
                          />
                        ) : null}
                      </Animated.View>
                    ) : null}

                    {/* Cluster ×N count badges at low zoom */}
                    {topClusterBadges.length > 0 ? (
                      <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
                        {topClusterBadges.map((cl) => (
                          <Pressable
                            key={cl.clusterId}
                            onPress={() => handleOpenClusterInSheet(cl)}
                            style={[
                              styles.clusterBadge,
                              {
                                left: cl.cx - 12,
                                top: cl.cy - 9,
                                borderColor: cl.dominantHex,
                              },
                            ]}
                          >
                            <Text style={styles.clusterBadgeText}>×{cl.count}</Text>
                          </Pressable>
                        ))}
                      </View>
                    ) : null}

                    {/* Layer 3A (Sparse <= 28): Low-noise Macro-Gallery framed cards */}
                    {layout.regime === 'macro-gallery' ? (
                      <View collapsable={false} pointerEvents="box-none" style={StyleSheet.absoluteFill}>
                        {layout.nodes.map((node) => {
                          const isSelected = node.id === selectedId;
                          const dimmed = activeZone !== 'all' && node.zone !== activeZone;
                          const halfCard = node.cardSize / 2;
                          return (
                            <View
                              key={node.id}
                              style={[
                                styles.macroCardShell,
                                {
                                  width: node.cardSize,
                                  height: node.cardSize,
                                  left: node.x - halfCard,
                                  top: node.y - halfCard,
                                  opacity: dimmed ? 0.2 : 1,
                                },
                              ]}
                            >
                              <Pressable
                                onPress={() => handleSelectCard(node.id)}
                                style={styles.macroCardInner}
                              >
                                <SecureImage
                                  contentFit="cover"
                                  decodeTargetSize={ZOOMED_DECODE_SIZE}
                                  space={space}
                                  style={StyleSheet.absoluteFill}
                                  transition={0}
                                  uri={node.previewUri}
                                />
                                <View
                                  pointerEvents="none"
                                  style={[
                                    styles.zoomedCardHairline,
                                    isSelected
                                      ? styles.zoomedCardHairlineSelected
                                      : styles.zoomedCardHairlineNormal,
                                  ]}
                                />
                              </Pressable>
                            </View>
                          );
                        })}
                      </View>
                    ) : null}
                  </Animated.View>

                  {/* Layer 3B (Dense zoomed >= 1.42x): Fixed 18-slot UI-thread pool up to 24x */}
                  {layout.regime === 'starfield' && !isStageSuspended ? (
                    <View collapsable={false} pointerEvents="box-none" style={StyleSheet.absoluteFill}>
                      {SLOT_INDICES.map((slotIdx) => {
                        const slotNode = slotNodes[slotIdx] ?? null;
                        return (
                          <ConstellationZoomSlot
                            backdropScaleSV={backdropScaleSV}
                            backdropTranslateYSV={backdropTranslateYSV}
                            halfCanvas={halfCanvas}
                            key={`slot-${slotIdx}`}
                            node={slotNode}
                            onSelect={handleSelectCard}
                            scaleSV={scaleSV}
                            selected={Boolean(slotNode && slotNode.id === selectedId)}
                            space={space}
                            stageCenterX={stageCenterX}
                            stageCenterY={stageCenterY}
                            translateXSV={translateXSV}
                            translateYSV={translateYSV}
                          />
                        );
                      })}
                    </View>
                  ) : null}

                  {/* Layer 4: Screen-space crosshair halo */}
                  <Animated.View
                    collapsable={false}
                    pointerEvents="none"
                    style={[styles.crosshairBox, crosshairStyle]}
                  >
                    <View style={styles.selectionRing} />
                    <View style={styles.crosshairH} />
                    <View style={styles.crosshairV} />
                  </Animated.View>
                </View>
              </GestureDetector>
            )}
          </View>

          {/* 3-second ephemerally fading whisper cue (never permanently occupies vertical space) */}
          <Animated.View
            pointerEvents="none"
            style={[styles.whisperBadgeWrap, { bottom: collapsedSheetHeight + 12 }, hintPillStyle]}
          >
            <Text style={styles.whisperBadgeText}>双指推近浮现作品 · 上滑底栏展开列表</Text>
          </Animated.View>

          {/* Dimming Scrim during S1 -> S2 transition */}
          <Animated.View pointerEvents="none" style={[styles.stageDimScrim, stageDimScrimStyle]} />
        </Animated.View>

        {/* Transparent Floating Top Overlay anchored at screen space OUTSIDE scaled shell */}
        <Animated.View
          pointerEvents={isStageSuspended ? 'none' : 'box-none'}
          style={[styles.topOverlayHost, topOverlayFadeStyle]}
        >
          <LinearGradient
            colors={['rgba(5, 5, 5, 0.72)', 'rgba(5, 5, 5, 0)']}
            pointerEvents="none"
            style={[styles.topGradientScrim, { height: topInset + 56 }]}
          />
          <View pointerEvents="box-none" style={[styles.topOverlayBar, { top: topInset + 8 }]}>
            <Pressable
              accessibilityLabel="关闭色彩星盘"
              hitSlop={10}
              onPress={onClose}
              style={({ pressed }) => [styles.topCapsuleBtn, pressed && styles.pressed]}
            >
              <Ionicons color="#F4F4F2" name="chevron-back" size={18} />
            </Pressable>

            <View style={styles.topTitleCol}>
              <Text style={styles.topTitle}>{title ? `${title} · 色彩星盘` : '色彩星盘'}</Text>
              <Text style={styles.topSubtitleMono}>
                {layout.nodes.length} 作品 · OKLAB
                {unindexedCount > 0 ? ` · ${unindexedCount} 待索引` : ''}
              </Text>
            </View>

            <Pressable
              accessibilityLabel="重置色彩星盘视角"
              hitSlop={10}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                setActiveCluster(null);
                setActiveZone('all');
                resetCamera(true);
              }}
              style={({ pressed }) => [styles.topCapsuleBtn, pressed && styles.pressed]}
            >
              <Ionicons color="#F4F4F2" name="locate-outline" size={17} />
            </Pressable>
          </View>
        </Animated.View>

        {/* Screen-space Constant 0.75px Radar Vector Ray Overlay (OUTSIDE scaled host so stroke stays crisp at 24x) */}
        <Animated.View
          pointerEvents="none"
          style={[
            styles.radarRayOrigin,
            { backgroundColor: radarFocusNode?.hex ?? '#F4F4F2' },
            radarLineStyle,
          ]}
        />
        <Animated.View
          pointerEvents="none"
          style={[
            styles.radarPulseRing,
            { borderColor: radarFocusNode?.hex ?? '#F4F4F2' },
            radarRingStyle,
          ]}
        />

        {/* Compact 50dp single-line floating open-original capsule anchored dynamically above sheet (S0 & S1) */}
        {showSelectionDockBar && selectedNode ? (
          <Animated.View
            style={[
              styles.floatingStarArchiveCard,
              floatingCapsuleAnimStyle,
            ]}
          >
            <View style={[styles.starThumbWrap, { borderColor: selectedNode.hex }]}>
              <SecureImage
                contentFit="cover"
                space={space}
                style={StyleSheet.absoluteFill}
                transition={0}
                uri={selectedNode.previewUri}
              />
            </View>
            <View style={styles.starArchiveCopy}>
              <Text numberOfLines={1} style={styles.starArchiveMeta}>
                {selectedNode.ipName} · {selectedNode.hex}
                {selectedNode.hueDeg >= 0 ? ` · ${Math.round(selectedNode.hueDeg)}°` : ''}
              </Text>
            </View>
            <Pressable
              onPress={() => {
                // Navigate WITHOUT calling onClose() so scoped RouteFocusContext preserves observatory behind viewer
                onOpenImage(selectedNode.source);
              }}
              style={({ pressed }) => [styles.openViewerBtn, pressed && styles.pressed]}
            >
              <Text style={styles.openViewerBtnText}>查看原图</Text>
            </Pressable>
            <Pressable
              accessibilityLabel="收起选中浮条"
              hitSlop={8}
              onPress={() => setSelectedId(null)}
              style={({ pressed }) => [styles.closeCapsuleBtn, pressed && styles.pressed]}
            >
              <Ionicons color="rgba(244,244,242,0.58)" name="close" size={14} />
            </Pressable>
          </Animated.View>
        ) : null}

        {/* Unified Single Expandable Waterfall Sheet (S0 minimal collapsed bar <-> S1 50% <-> S2 Fullscreen) */}
        <ConstellationListSheet
          ref={sheetRef}
          activeCluster={activeCluster}
          activeZone={activeZone}
          bottomInset={bottomInset}
          nodes={layout.nodes}
          onExitCluster={() => setActiveCluster(null)}
          onOpenImage={onOpenImage}
          onRadarScrollSettled={handleRadarScrollSettled}
          onRadarViewablesChange={handleRadarViewablesChange}
          onSelectNodeInHalfSheet={handleSelectNodeFromHalfSheet}
          onSelectZone={(zone) => {
            setActiveCluster(null);
            handleJumpZone(zone);
          }}
          onSnapStateChange={setSheetSnapState}
          screenHeight={screenHeight}
          screenWidth={screenWidth}
          sheetTranslateYSV={sheetTranslateYSV}
          snapState={sheetSnapState}
          snaps={snaps}
          space={space}
          visible={visible}
          zoneSummaries={layout.zoneSummaries}
        />

        <PersonalStealthCurtain space={space} />
      </View>
    </InWindowModal>
  );
});

const styles = StyleSheet.create({
  root: {
    backgroundColor: colors.gallery.darkroomObsidian,
    flex: 1,
    position: 'relative',
  },
  stageBackdropShell: {
    backgroundColor: colors.gallery.darkroomObsidian,
    flex: 1,
    position: 'relative',
  },
  stageArea: {
    overflow: 'hidden',
    position: 'relative',
  },
  stageClipRect: {
    overflow: 'hidden',
    position: 'relative',
  },
  canvasInner: {
    position: 'absolute',
  },
  topOverlayHost: {
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
    zIndex: 40,
  },
  topGradientScrim: {
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
    zIndex: 28,
  },
  topOverlayBar: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    left: 0,
    paddingHorizontal: spacing[3],
    position: 'absolute',
    right: 0,
    zIndex: 30,
  },
  topCapsuleBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(18, 18, 20, 0.55)',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: 99,
    borderWidth: StyleSheet.hairlineWidth,
    height: 34,
    justifyContent: 'center',
    width: 34,
  },
  topTitleCol: {
    alignItems: 'center',
  },
  topTitle: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.sansMedium,
    fontSize: 14.5,
  },
  topSubtitleMono: {
    color: 'rgba(244, 244, 242, 0.48)',
    fontFamily: typography.family.numeric,
    fontSize: 9.5,
    fontVariant: ['tabular-nums'],
    letterSpacing: 0.7,
    marginTop: 1,
  },
  centerFeedback: {
    alignItems: 'center',
    flex: 1,
    gap: spacing[2],
    justifyContent: 'center',
    paddingHorizontal: 36,
  },
  feedbackText: {
    color: 'rgba(244, 244, 242, 0.65)',
    fontFamily: typography.family.sans,
    fontSize: 12.5,
  },
  emptyTitle: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.sansMedium,
    fontSize: 15,
    marginTop: 4,
  },
  emptyDesc: {
    color: 'rgba(244, 244, 242, 0.48)',
    fontFamily: typography.family.sans,
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
  },
  whisperBadgeWrap: {
    alignSelf: 'center',
    backgroundColor: 'rgba(18, 18, 20, 0.68)',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing[3],
    paddingVertical: 5,
    position: 'absolute',
    zIndex: 25,
  },
  whisperBadgeText: {
    color: 'rgba(244, 244, 242, 0.72)',
    fontFamily: typography.family.sans,
    fontSize: 11,
  },
  stageDimScrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#000000',
    zIndex: 35,
  },
  radarRayOrigin: {
    height: 0.75,
    left: 0,
    position: 'absolute',
    top: 0,
    zIndex: 42,
  },
  radarPulseRing: {
    borderRadius: 99,
    borderWidth: 1.25,
    height: 24,
    left: 0,
    position: 'absolute',
    top: 0,
    width: 24,
    zIndex: 43,
  },
  clusterBadge: {
    alignItems: 'center',
    backgroundColor: 'rgba(18, 18, 20, 0.78)',
    borderRadius: radius.xs,
    borderWidth: StyleSheet.hairlineWidth,
    height: 18,
    justifyContent: 'center',
    minWidth: 24,
    paddingHorizontal: 4,
    position: 'absolute',
  },
  clusterBadgeText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.numeric,
    fontSize: 9,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
  macroCardShell: {
    borderRadius: 4,
    elevation: 3,
    position: 'absolute',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
  },
  macroCardInner: {
    borderRadius: 4,
    flex: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  zoomedCardShell: {
    borderRadius: 6,
    elevation: 3,
    left: 0,
    position: 'absolute',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    top: 0,
  },
  zoomedCardInner: {
    borderRadius: 6,
    flex: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  zoomedCardHairline: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 6,
  },
  zoomedCardHairlineNormal: {
    borderColor: 'rgba(255, 255, 255, 0.18)',
    borderWidth: 0.5,
  },
  zoomedCardHairlineSelected: {
    borderColor: '#FFFFFF',
    borderWidth: 1.5,
  },
  crosshairBox: {
    alignItems: 'center',
    height: 26,
    justifyContent: 'center',
    left: 0,
    position: 'absolute',
    top: 0,
    width: 26,
    zIndex: 25,
  },
  selectionRing: {
    borderColor: '#FFFFFF',
    borderRadius: 99,
    borderWidth: 1.5,
    height: 22,
    shadowColor: '#FFFFFF',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.85,
    shadowRadius: 6,
    width: 22,
  },
  crosshairH: {
    backgroundColor: 'rgba(255, 255, 255, 0.72)',
    height: StyleSheet.hairlineWidth,
    position: 'absolute',
    width: 28,
  },
  crosshairV: {
    backgroundColor: 'rgba(255, 255, 255, 0.72)',
    height: 28,
    position: 'absolute',
    width: StyleSheet.hairlineWidth,
  },
  floatingStarArchiveCard: {
    alignItems: 'center',
    backgroundColor: 'rgba(20, 20, 23, 0.94)',
    borderColor: colors.gallery.sheetDarkHairline,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[2],
    height: 50,
    left: spacing[3],
    paddingHorizontal: 10, // compact single-line capsule inset between spacing[2] and spacing[3]
    position: 'absolute',
    right: spacing[3],
    top: 0,
    zIndex: 52,
  },
  starThumbWrap: {
    borderRadius: 4,
    borderWidth: 1,
    height: 34,
    overflow: 'hidden',
    width: 34,
  },
  starArchiveCopy: {
    flex: 1,
    minWidth: 0,
  },
  starArchiveMeta: {
    ...typography.createControlLabelStyle(11.5),
    color: 'rgba(244, 244, 242, 0.84)',
    fontFamily: typography.family.numeric,
    fontVariant: ['tabular-nums'],
  },
  openViewerBtn: {
    alignItems: 'center',
    backgroundColor: colors.gallery.darkroomInk,
    borderRadius: radius.xs,
    height: 28,
    justifyContent: 'center',
    paddingHorizontal: 10, // compact pill horizontal breathing room
  },
  openViewerBtnText: {
    ...typography.createControlLabelStyle(11),
    color: colors.gallery.sheetDarkBg,
  },
  closeCapsuleBtn: {
    alignItems: 'center',
    height: 24,
    justifyContent: 'center',
    width: 24,
  },
  pressed: {
    opacity: 0.72,
  },
});
