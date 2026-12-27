import { LinearGradient } from 'expo-linear-gradient';
import { memo, useCallback, useId, useMemo, useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Extrapolation,
  interpolate,
  runOnJS,
  runOnUI,
  useAnimatedStyle,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, LinearGradient as SvgLinearGradient, Path, Stop } from 'react-native-svg';

import { typography } from '../../design/tokens';
import { DraggableBadge } from '../common/DraggableBadge';
import { TabBarGlyph } from './TabBarGlyph';
import { TabBarSeamBackdrop } from './TabBarSeamBackdrop';
import {
  applyBookmarkSelectionImpulse,
  createInitialBookmarkState,
  resolveGlideTargetSlot,
  stepBookmarkRigidBody,
  TAB_COUNT,
  type BookmarkRigidBodyState,
} from './tabBarPhysics';
import {
  DRAWER_BOOKMARK_LIGHT_CARD_COLORS,
  DRAWER_BOOKMARK_LIGHT_SIGNET_COLORS,
  TAB_ITEMS,
  type TabBarVariantProps,
} from './tabBarShared';
import { usePhysicsFrameLoop } from './usePhysicsFrameLoop';
import { useTabBarController } from './useTabBarController';

// Exquisite miniature archival stationery card caddy (ZERO phone return-bar horizontal pill!)
// Always renders crisp light satin-ivory lacquer & bright Japanese-stationery paper regardless of dark mode.
// Geometry (measured downward from trayHost top = 0):
// - trayHost content height = 82dp (+24dp over 58dp base)
// - top headroom = 6dp (clears 1.09x pull overshoot & +/-1.5deg corner swing with zero slicing)
// - box inner hollow cavity & rounded side cheeks rise 42dp high (y = 40..82dp)
// - sculpted low front apron height = 16dp (y = 66..82dp) w/ centered arched slipcase thumb scoop (38x6dp)
// - card height = 72dp, pull = 20dp (seated exposes 40dp w/ centered icon; pulled exposes 60dp w/ icon + label)
export const DRAWER_TRAY_TOTAL_HEIGHT = 82;
export const DRAWER_BOX_FRONT_HEIGHT = 16;
export const DRAWER_BOX_CAVITY_HEIGHT = 42;
export const DRAWER_BOX_SIDE_WALL_WIDTH = 5;
export const DRAWER_CLIP_TOP_HEADROOM = 6;
export const DRAWER_CARD_HEIGHT = 72;
export const DRAWER_CARD_PULL_DISTANCE = 20;
export const DRAWER_LABEL_FADE_START_LIFT = 0.42;
export const DRAWER_LABEL_FADE_END_LIFT = 0.86;

const TRAY_TOTAL_HEIGHT = DRAWER_TRAY_TOTAL_HEIGHT;
const BOX_FRONT_HEIGHT = DRAWER_BOX_FRONT_HEIGHT;
const BOX_CAVITY_HEIGHT = DRAWER_BOX_CAVITY_HEIGHT;
const BOX_SIDE_WALL = DRAWER_BOX_SIDE_WALL_WIDTH;
const CARD_HEIGHT = DRAWER_CARD_HEIGHT;
const CARD_PULL_DISTANCE = DRAWER_CARD_PULL_DISTANCE;
const CARD_REST_TRANSLATE_Y = CARD_PULL_DISTANCE;
const CARD_PIVOT_OFFSET_Y = CARD_HEIGHT * 0.5 + 16;
const SIDE_MARGIN_DP = 10;
const CARD_INSET_X = SIDE_MARGIN_DP + BOX_SIDE_WALL + 3; // 18dp inner cavity clearance
const CARD_GAP = 4;
const SCOOP_HALF_W = 19;
const SCOOP_DEPTH = 6;
const APRON_TOP_SHADOW_BLEED = 4;
const BOX_BOTTOM_RADIUS = 11;

function buildBoxFrontPath(w: number, h: number): string {
  const cx = w * 0.5;
  const r = Math.min(BOX_BOTTOM_RADIUS, h * 0.65);
  return [
    'M 0 0',
    `L ${cx - SCOOP_HALF_W} 0`,
    `C ${cx - SCOOP_HALF_W * 0.58} 0 ${cx - SCOOP_HALF_W * 0.52} ${SCOOP_DEPTH} ${cx} ${SCOOP_DEPTH}`,
    `C ${cx + SCOOP_HALF_W * 0.52} ${SCOOP_DEPTH} ${cx + SCOOP_HALF_W * 0.58} 0 ${cx + SCOOP_HALF_W} 0`,
    `L ${w} 0`,
    `L ${w} ${h - r}`,
    `Q ${w} ${h} ${w - r} ${h}`,
    `L ${r} ${h}`,
    `Q 0 ${h} 0 ${h - r} Z`,
  ].join(' ');
}

function buildBoxFrontTopBevelPath(w: number, yOffset: number = 0.6): string {
  const cx = w * 0.5;
  return [
    `M 0.5 ${yOffset}`,
    `L ${cx - SCOOP_HALF_W} ${yOffset}`,
    `C ${cx - SCOOP_HALF_W * 0.58} ${yOffset} ${cx - SCOOP_HALF_W * 0.52} ${SCOOP_DEPTH + yOffset} ${cx} ${SCOOP_DEPTH + yOffset}`,
    `C ${cx + SCOOP_HALF_W * 0.52} ${SCOOP_DEPTH + yOffset} ${cx + SCOOP_HALF_W * 0.58} ${yOffset} ${cx + SCOOP_HALF_W} ${yOffset}`,
    `L ${w - 0.5} ${yOffset}`,
  ].join(' ');
}

function buildBoxFrontOuterStrokePath(w: number, h: number): string {
  const r = Math.min(BOX_BOTTOM_RADIUS, h * 0.65);
  return [
    'M 0.4 0',
    `L 0.4 ${h - r}`,
    `Q 0.4 ${h - 0.4} ${r} ${h - 0.4}`,
    `L ${w - r} ${h - 0.4}`,
    `Q ${w - 0.4} ${h - 0.4} ${w - 0.4} ${h - r}`,
    `L ${w - 0.4} 0`,
  ].join(' ');
}

interface BookmarkCardSlotProps {
  index: number;
  item: (typeof TAB_ITEMS)[number];
  liftSV: SharedValue<number>;
  thetaSV: SharedValue<number>;
}

const BookmarkCardSlot = memo(function BookmarkCardSlot({
  index,
  item,
  liftSV,
  thetaSV,
}: BookmarkCardSlotProps) {
  // Always render crisp light Japanese-stationery paper hues regardless of Personal dark mode
  const baseColor = DRAWER_BOOKMARK_LIGHT_CARD_COLORS[index];
  const signetColor = DRAWER_BOOKMARK_LIGHT_SIGNET_COLORS[index];
  const activeInk = '#111114';
  const inactiveInk = 'rgba(17, 17, 20, 0.58)';

  const cardAnimatedStyle = useAnimatedStyle(() => {
    const lift = liftSV.value;
    const ty = CARD_REST_TRANSLATE_Y - lift * CARD_PULL_DISTANCE;
    const deg = thetaSV.value;
    return {
      zIndex: lift > 0.5 ? 8 : 3,
      transform: [
        { translateY: ty },
        { translateY: CARD_PIVOT_OFFSET_Y },
        { rotateZ: `${deg}deg` },
        { translateY: -CARD_PIVOT_OFFSET_Y },
      ],
    };
  });

  // Unselected seated cards display centered icon only; title fades in gracefully as card pulls up
  const labelAnimatedStyle = useAnimatedStyle(() => {
    const opacity = interpolate(
      liftSV.value,
      [DRAWER_LABEL_FADE_START_LIFT, DRAWER_LABEL_FADE_END_LIFT],
      [0, 1],
      Extrapolation.CLAMP,
    );
    const ty = interpolate(
      liftSV.value,
      [DRAWER_LABEL_FADE_START_LIFT, DRAWER_LABEL_FADE_END_LIFT],
      [3, 0],
      Extrapolation.CLAMP,
    );
    return {
      opacity,
      transform: [{ translateY: ty }],
    };
  });

  // Optically center icon in 40dp visible seated tab (10dp top/bottom); gently scale up 1.04x on pull
  const iconShiftStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: interpolate(liftSV.value, [0, 1], [-1, 0], Extrapolation.CLAMP),
      },
      {
        scale: interpolate(liftSV.value, [0, 1], [1, 1.04], Extrapolation.CLAMP),
      },
    ],
  }));

  const topSignetStyle = useAnimatedStyle(() => ({
    opacity: interpolate(liftSV.value, [0.18, 0.72], [0.42, 1], Extrapolation.CLAMP),
  }));

  const sideShadowStyle = useAnimatedStyle(() => ({
    opacity: interpolate(liftSV.value, [0.22, 0.85], [0, 1], Extrapolation.CLAMP),
  }));

  return (
    <Animated.View pointerEvents="none" style={[styles.cardSlotWrap, cardAnimatedStyle]}>
      {/* Feathered horizontal paper cast shadows onto adjacent cards when pulled out */}
      <Animated.View pointerEvents="none" style={[styles.cardSideShadowLeft, sideShadowStyle]}>
        <LinearGradient
          colors={['rgba(34, 26, 18, 0)', 'rgba(34, 26, 18, 0.14)']}
          end={{ x: 1, y: 0.5 }}
          start={{ x: 0, y: 0.5 }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
      <Animated.View pointerEvents="none" style={[styles.cardSideShadowRight, sideShadowStyle]}>
        <LinearGradient
          colors={['rgba(34, 26, 18, 0.14)', 'rgba(34, 26, 18, 0)']}
          end={{ x: 1, y: 0.5 }}
          start={{ x: 0, y: 0.5 }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>

      <View
        style={[
          styles.bookmarkCard,
          {
            backgroundColor: baseColor,
            borderColor: 'rgba(17, 17, 20, 0.09)',
          },
        ]}
      >
        {/* Subtle vertical top-lit stationery sheen + lower slot depth shade */}
        <LinearGradient
          colors={['rgba(255, 255, 255, 0.42)', 'rgba(255, 255, 255, 0)', 'rgba(17, 17, 20, 0.055)']}
          locations={[0, 0.55, 1]}
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
        />

        {/* Crisp 1dp top paper cut-edge catchlight */}
        <View
          pointerEvents="none"
          style={[
            styles.cardTopCutEdge,
            { backgroundColor: 'rgba(255, 255, 255, 0.86)' },
          ]}
        />

        {/* Color-matched top index signet band (always softly hinted, full crisp when pulled) */}
        <Animated.View
          pointerEvents="none"
          style={[styles.activeTopSignet, { backgroundColor: signetColor }, topSignetStyle]}
        />

        <View pointerEvents="none" style={styles.cardBody}>
          <Animated.View style={iconShiftStyle}>
            <TabBarGlyph
              activeColor={activeInk}
              emphasisSV={liftSV}
              inactiveColor={inactiveInk}
              showDuotoneFill
              size={20}
              tab={item.key}
            />
          </Animated.View>
          <Animated.Text
            allowFontScaling={false}
            numberOfLines={1}
            style={[
              styles.cardLabel,
              { color: activeInk },
              labelAnimatedStyle,
            ]}
          >
            {item.label}
          </Animated.Text>
        </View>
      </View>
    </Animated.View>
  );
});

/**
 * 02 · 索引书签 (Japanese-Stationery Miniature Archival Card Caddy)
 * Refined satin-ivory desk card box with 5dp rounded side cheeks, hollow inner cavity back wall,
 * and sculpted 16dp front apron with arched slipcase thumb scoop (zero phone return-bar pill).
 * Always renders light & crisp regardless of Personal dark mode.
 */
export function DrawerBookmarksTabBar({
  activeTab,
  onSelectTab,
  imUnreadCount,
  onClearAllImUnread,
  surfaceTone = 'default',
  visualMode = 'light',
  fadeMaskColor,
  dominantHex = null,
  space = 'normal',
  dampingLevel = 'high',
  isPreview = false,
  onLongPressBar,
  onLongPressScrubDelta,
  onLongPressScrubEnd,
  onUserInteract,
}: TabBarVariantProps) {
  const insets = useSafeAreaInsets();
  // Unique gradient ID prevents collision when preview strip & hidden root footer are both mounted on Android
  const rawGradId = useId();
  const boxIvoryGradId = useMemo(
    () => `bookmarkBoxIvory_${rawGradId.replace(/[^a-zA-Z0-9]/g, '')}`,
    [rawGradId],
  );
  const initialIndex = Math.max(
    0,
    TAB_ITEMS.findIndex((item) => item.key === activeTab),
  );

  const initialStateRef = useRef<BookmarkRigidBodyState | null>(null);
  if (initialStateRef.current === null) {
    initialStateRef.current = createInitialBookmarkState(initialIndex);
  }
  const initialBookmarkState = initialStateRef.current;
  const physicsSV = useSharedValue<BookmarkRigidBodyState>(initialBookmarkState);

  const lift0 = useSharedValue(initialIndex === 0 ? 1 : 0);
  const lift1 = useSharedValue(initialIndex === 1 ? 1 : 0);
  const lift2 = useSharedValue(initialIndex === 2 ? 1 : 0);
  const lift3 = useSharedValue(initialIndex === 3 ? 1 : 0);
  const lift4 = useSharedValue(initialIndex === 4 ? 1 : 0);
  const lifts = useMemo(() => [lift0, lift1, lift2, lift3, lift4], [lift0, lift1, lift2, lift3, lift4]);

  const theta0 = useSharedValue(initialBookmarkState.theta[0]);
  const theta1 = useSharedValue(initialBookmarkState.theta[1]);
  const theta2 = useSharedValue(initialBookmarkState.theta[2]);
  const theta3 = useSharedValue(initialBookmarkState.theta[3]);
  const theta4 = useSharedValue(initialBookmarkState.theta[4]);
  const thetas = useMemo(
    () => [theta0, theta1, theta2, theta3, theta4],
    [theta0, theta1, theta2, theta3, theta4],
  );

  const lastScrubSlotSV = useSharedValue(initialIndex);
  const reducedMotionRef = useRef(false);
  const triggerHitBottomHapticRef = useRef<() => void>(() => {});
  const callHitBottomHaptic = useCallback(() => {
    triggerHitBottomHapticRef.current();
  }, []);

  const stepWorklet = useCallback(
    (dt: number) => {
      'worklet';
      const st = physicsSV.value;
      const res = stepBookmarkRigidBody(st, dt);

      lift0.value = st.y[0];
      lift1.value = st.y[1];
      lift2.value = st.y[2];
      lift3.value = st.y[3];
      lift4.value = st.y[4];

      theta0.value = st.theta[0];
      theta1.value = st.theta[1];
      theta2.value = st.theta[2];
      theta3.value = st.theta[3];
      theta4.value = st.theta[4];

      if (res.hitBottom) {
        runOnJS(callHitBottomHaptic)();
      }
      return res.active;
    },
    [callHitBottomHaptic, lift0, lift1, lift2, lift3, lift4, physicsSV, theta0, theta1, theta2, theta3, theta4],
  );

  const physicsLoop = usePhysicsFrameLoop(stepWorklet);

  const ignitePhysicsToIndex = useCallback(
    (nextIndex: number, prevIndex: number, eccentricity: number = 0) => {
      if (reducedMotionRef.current) {
        physicsLoop.stopFromJS();
        runOnUI(
          (
            targetIdx: number,
            sv: SharedValue<BookmarkRigidBodyState>,
            l0: SharedValue<number>,
            l1: SharedValue<number>,
            l2: SharedValue<number>,
            l3: SharedValue<number>,
            l4: SharedValue<number>,
            t0: SharedValue<number>,
            t1: SharedValue<number>,
            t2: SharedValue<number>,
            t3: SharedValue<number>,
            t4: SharedValue<number>,
          ) => {
            'worklet';
            const snap = createInitialBookmarkState(targetIdx);
            sv.value = snap;
            l0.value = snap.y[0];
            l1.value = snap.y[1];
            l2.value = snap.y[2];
            l3.value = snap.y[3];
            l4.value = snap.y[4];
            t0.value = snap.theta[0];
            t1.value = snap.theta[1];
            t2.value = snap.theta[2];
            t3.value = snap.theta[3];
            t4.value = snap.theta[4];
          },
        )(
          nextIndex,
          physicsSV,
          lift0,
          lift1,
          lift2,
          lift3,
          lift4,
          theta0,
          theta1,
          theta2,
          theta3,
          theta4,
        );
        return;
      }
      runOnUI(
        (
          fromIdx: number,
          toIdx: number,
          ecc: number,
          sv: SharedValue<BookmarkRigidBodyState>,
        ) => {
          'worklet';
          applyBookmarkSelectionImpulse(sv.value, fromIdx, toIdx, ecc);
        },
      )(prevIndex, nextIndex, eccentricity, physicsSV);
      physicsLoop.wakeFromJS();
    },
    [lift0, lift1, lift2, lift3, lift4, physicsLoop, physicsSV, theta0, theta1, theta2, theta3, theta4],
  );

  const controller = useTabBarController({
    activeTab,
    onSelectTab,
    visualMode,
    dominantHex,
    space,
    barHeight: TRAY_TOTAL_HEIGHT,
    trackPaddingX: CARD_INSET_X,
    bottomInsetDp: isPreview ? 0 : Math.max(6, insets.bottom),
    dampingLevel,
    isPreview,
    onLongPressBar,
    onLongPressScrubDelta,
    onLongPressScrubEnd,
    onUserInteract,
    onOptimisticSelectIndex: ignitePhysicsToIndex,
  });

  reducedMotionRef.current = controller.reducedMotion;
  triggerHitBottomHapticRef.current = controller.triggerLightImpactHaptic;

  const handlePressCard = useCallback(
    (index: number, eccentricity: number) => {
      const target = TAB_ITEMS[index];
      if (!target) return;
      controller.handlePressTab(target.key, eccentricity);
    },
    [controller],
  );

  const {
    activeIndexSV,
    commitIndex,
    createArbitratedPanGesture,
    dampingCodeSV,
    reducedMotionSV,
    triggerSelectionHaptic,
  } = controller;
  const { wakeFromUI } = physicsLoop;

  const panGesture = useMemo(
    () =>
      createArbitratedPanGesture({
        onScrubStart: (_x, idx) => {
          'worklet';
          lastScrubSlotSV.value = idx;
          if (reducedMotionSV.value) {
            const snap = createInitialBookmarkState(idx);
            physicsSV.value = snap;
            lift0.value = snap.y[0];
            lift1.value = snap.y[1];
            lift2.value = snap.y[2];
            lift3.value = snap.y[3];
            lift4.value = snap.y[4];
            theta0.value = snap.theta[0];
            theta1.value = snap.theta[1];
            theta2.value = snap.theta[2];
            theta3.value = snap.theta[3];
            theta4.value = snap.theta[4];
            runOnJS(triggerSelectionHaptic)();
            return;
          }
          applyBookmarkSelectionImpulse(physicsSV.value, activeIndexSV.value, idx, 0);
          wakeFromUI();
          runOnJS(triggerSelectionHaptic)();
        },
        onScrubUpdate: (_x, idx, velocityX) => {
          'worklet';
          if (reducedMotionSV.value) {
            if (idx !== lastScrubSlotSV.value) {
              lastScrubSlotSV.value = idx;
              const snap = createInitialBookmarkState(idx);
              physicsSV.value = snap;
              lift0.value = snap.y[0];
              lift1.value = snap.y[1];
              lift2.value = snap.y[2];
              lift3.value = snap.y[3];
              lift4.value = snap.y[4];
              theta0.value = snap.theta[0];
              theta1.value = snap.theta[1];
              theta2.value = snap.theta[2];
              theta3.value = snap.theta[3];
              theta4.value = snap.theta[4];
              runOnJS(triggerSelectionHaptic)();
            }
            return;
          }
          const st = physicsSV.value;
          const velNudge = Math.max(-24, Math.min(24, velocityX * 0.028));
          if (idx !== lastScrubSlotSV.value) {
            const prev = lastScrubSlotSV.value;
            lastScrubSlotSV.value = idx;
            const ecc = Math.max(-1, Math.min(1, velocityX / 900));
            applyBookmarkSelectionImpulse(st, prev, idx, ecc);
            const ahead = idx + (idx > prev ? 1 : -1);
            if (ahead >= 0 && ahead < TAB_COUNT) {
              st.vy[ahead] += 2.3;
              st.omega[ahead] += velNudge * 0.72;
            }
            wakeFromUI();
            runOnJS(triggerSelectionHaptic)();
          } else if (Math.abs(velocityX) > 36) {
            st.omega[idx] += velNudge * 0.1;
            wakeFromUI();
          }
        },
        onScrubEnd: (_x, idx, velocityX) => {
          'worklet';
          if (reducedMotionSV.value) {
            runOnJS(commitIndex)(idx, 0, true);
            return;
          }
          // Bookmarks support Tier 1 single-direction domino glide (strictly NO multi-bounce wall rebound)
          const targetIdx = resolveGlideTargetSlot(idx, velocityX, dampingCodeSV.value, 0.85);
          if (targetIdx !== idx) {
            const ecc = Math.max(-1, Math.min(1, velocityX / 900));
            applyBookmarkSelectionImpulse(physicsSV.value, idx, targetIdx, ecc);
            wakeFromUI();
          }
          runOnJS(commitIndex)(targetIdx, 0, true);
        },
        onScrubCancel: () => {
          'worklet';
          if (reducedMotionSV.value) {
            const snap = createInitialBookmarkState(activeIndexSV.value);
            physicsSV.value = snap;
            lift0.value = snap.y[0];
            lift1.value = snap.y[1];
            lift2.value = snap.y[2];
            lift3.value = snap.y[3];
            lift4.value = snap.y[4];
            theta0.value = snap.theta[0];
            theta1.value = snap.theta[1];
            theta2.value = snap.theta[2];
            theta3.value = snap.theta[3];
            theta4.value = snap.theta[4];
            return;
          }
          applyBookmarkSelectionImpulse(physicsSV.value, lastScrubSlotSV.value, activeIndexSV.value, 0);
          wakeFromUI();
        },
      }),
    [
      activeIndexSV,
      commitIndex,
      createArbitratedPanGesture,
      dampingCodeSV,
      lastScrubSlotSV,
      lift0,
      lift1,
      lift2,
      lift3,
      lift4,
      physicsSV,
      reducedMotionSV,
      theta0,
      theta1,
      theta2,
      theta3,
      theta4,
      triggerSelectionHaptic,
      wakeFromUI,
    ],
  );

  const imBadgeHostStyle = useAnimatedStyle(() => {
    const ty = CARD_REST_TRANSLATE_Y - lift2.value * CARD_PULL_DISTANCE;
    const deg = theta2.value;
    return {
      transform: [
        { translateY: ty },
        { translateY: CARD_PIVOT_OFFSET_Y },
        { rotateZ: `${deg}deg` },
        { translateY: -CARD_PIVOT_OFFSET_Y },
      ],
    };
  });

  const innerTrackWidth = Math.max(0, controller.trackWidth - CARD_INSET_X * 2);
  const boxWidth = Math.max(0, controller.trackWidth - SIDE_MARGIN_DP * 2);
  const cardWidth =
    innerTrackWidth > 0
      ? Math.max(36, (innerTrackWidth - CARD_GAP * (TAB_COUNT - 1)) / TAB_COUNT)
      : 60;
  const hasImUnread = typeof imUnreadCount === 'number' && imUnreadCount > 0;
  const imSlotLeft = CARD_INSET_X + 2 * (cardWidth + CARD_GAP);
  // Floating clearance beneath closed rounded caddy box (zero full-width slab chin)
  const spineSafeHeight = isPreview ? 4 : Math.max(6, insets.bottom);

  return (
    <TabBarSeamBackdrop
      extraHeight={24}
      fadeMaskColor={fadeMaskColor}
      isPreview={isPreview}
      layoutMode="docked-edge"
      surfaceTone={surfaceTone}
    >
      <View pointerEvents="box-none" style={styles.dockedRoot}>
        <GestureDetector gesture={panGesture}>
          <View
            collapsable={false}
            onLayout={controller.handleTrackLayout}
            style={styles.trayHost}
          >
            {/* Grounded soft desk contact shadow directly beneath the rounded archival box */}
            <LinearGradient
              colors={['rgba(28, 22, 16, 0.16)', 'rgba(28, 22, 16, 0.04)', 'rgba(28, 22, 16, 0)']}
              locations={[0, 0.45, 1]}
              pointerEvents="none"
              style={styles.boxDeskShadow}
            />

            {/* L1: Recessed hollow linen-ivory inner back wall of the miniature card caddy */}
            <View pointerEvents="none" style={styles.boxBackWall}>
              <LinearGradient
                colors={['#E4DFD4', '#D4CCB9', '#BCB3A1']}
                locations={[0, 0.55, 1]}
                style={StyleSheet.absoluteFill}
              />
              <View style={styles.boxBackInnerRim} />
            </View>

            {/* L2: 5 crisp Japanese-stationery index cards rising smoothly out of the hollow box */}
            <View pointerEvents="none" style={styles.cardsClipRegion}>
              {TAB_ITEMS.map((item, idx) => (
                <BookmarkCardSlot
                  index={idx}
                  item={item}
                  key={item.key}
                  liftSV={lifts[idx]}
                  thetaSV={thetas[idx]}
                />
              ))}
            </View>

            {/* L3a: Turned left & right rounded side cheek walls hugging the 5 cards inside */}
            <View pointerEvents="none" style={[styles.boxSideCheek, styles.boxSideCheekLeft]}>
              <LinearGradient
                colors={['#F9F7F2', '#EFEAE0', '#E1DACB']}
                locations={[0, 0.55, 1]}
                style={StyleSheet.absoluteFill}
              />
              <View style={styles.boxSideCheekHighlight} />
            </View>
            <View pointerEvents="none" style={[styles.boxSideCheek, styles.boxSideCheekRight]}>
              <LinearGradient
                colors={['#F9F7F2', '#EFEAE0', '#E1DACB']}
                locations={[0, 0.55, 1]}
                style={StyleSheet.absoluteFill}
              />
              <View style={styles.boxSideCheekHighlight} />
            </View>

            {/* L3b/L3c: Sculpted 16dp satin-ivory front apron w/ curved bite shadow, arched slipcase scoop & brass pins */}
            {boxWidth > 0 ? (
              <View pointerEvents="none" style={styles.boxFrontApronHost}>
                <Svg
                  height={BOX_FRONT_HEIGHT + APRON_TOP_SHADOW_BLEED}
                  viewBox={`0 ${-APRON_TOP_SHADOW_BLEED} ${boxWidth} ${BOX_FRONT_HEIGHT + APRON_TOP_SHADOW_BLEED}`}
                  width={boxWidth}
                >
                  <Defs>
                    <SvgLinearGradient id={boxIvoryGradId} x1="0" x2="0" y1="0" y2="1">
                      <Stop offset="0%" stopColor="#FCFBF8" stopOpacity={1} />
                      <Stop offset="52%" stopColor="#F2EEE6" stopOpacity={1} />
                      <Stop offset="100%" stopColor="#E4DEC9" stopOpacity={1} />
                    </SvgLinearGradient>
                  </Defs>
                  {/* Soft contour-following bite shadow tracing shoulders & arched scoop seamlessly */}
                  <Path
                    d={buildBoxFrontTopBevelPath(boxWidth, -1.3)}
                    fill="none"
                    stroke="rgba(38, 30, 20, 0.18)"
                    strokeWidth={2.8}
                  />
                  <Path
                    d={buildBoxFrontPath(boxWidth, BOX_FRONT_HEIGHT)}
                    fill={`url(#${boxIvoryGradId})`}
                  />
                  {/* Crisp sunlit upper bevel catchlight tracing shoulder & arched scoop */}
                  <Path
                    d={buildBoxFrontTopBevelPath(boxWidth, 0.65)}
                    fill="none"
                    stroke="rgba(255, 255, 255, 0.96)"
                    strokeWidth={1.1}
                  />
                  {/* Subtle inner bevel highlight along bottom curve of the box */}
                  <Path
                    d={`M 14 ${BOX_FRONT_HEIGHT - 2.3} L ${boxWidth - 14} ${BOX_FRONT_HEIGHT - 2.3}`}
                    fill="none"
                    stroke="rgba(60, 50, 36, 0.08)"
                    strokeWidth={0.75}
                  />
                  {/* Pair of understated satin-brass corner rivets (flanking sides, never resembling a center pill) */}
                  <Circle cx={15} cy={BOX_FRONT_HEIGHT * 0.54} fill="#C6B18D" r={1.65} />
                  <Circle cx={14.5} cy={BOX_FRONT_HEIGHT * 0.54 - 0.45} fill="rgba(255, 255, 255, 0.72)" r={0.55} />
                  <Circle cx={boxWidth - 15} cy={BOX_FRONT_HEIGHT * 0.54} fill="#C6B18D" r={1.65} />
                  <Circle cx={boxWidth - 15.5} cy={BOX_FRONT_HEIGHT * 0.54 - 0.45} fill="rgba(255, 255, 255, 0.72)" r={0.55} />
                  {/* Continuous rounded outer box perimeter border */}
                  <Path
                    d={buildBoxFrontOuterStrokePath(boxWidth, BOX_FRONT_HEIGHT)}
                    fill="none"
                    stroke="rgba(60, 50, 36, 0.15)"
                    strokeWidth={0.85}
                  />
                </Svg>
              </View>
            ) : null}

            {/* Fixed full-height (82dp) untransformed touch layer covering every tab top-to-bottom */}
            <View pointerEvents="box-none" style={styles.transparentTouchRow}>
              {TAB_ITEMS.map((item, idx) => {
                const isActive = item.key === controller.optimisticTab;
                return (
                  <Pressable
                    accessibilityLabel={item.label}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isActive }}
                    key={item.key}
                    onPress={(event) => {
                      const locX = event.nativeEvent?.locationX;
                      const ecc =
                        typeof locX === 'number' && cardWidth > 4
                          ? Math.max(-1, Math.min(1, (locX / cardWidth - 0.5) * 2))
                          : 0;
                      handlePressCard(idx, ecc);
                    }}
                    style={styles.transparentHitCell}
                  />
                );
              })}
            </View>

            {/* Elevated IM DraggableBadge synced with card[2], unobstructed above touch layer */}
            {hasImUnread && controller.trackWidth > 0 ? (
              <Animated.View
                pointerEvents="box-none"
                style={[
                  styles.imBadgeAnchor,
                  { left: imSlotLeft, width: cardWidth },
                  imBadgeHostStyle,
                ]}
              >
                <DraggableBadge
                  accessibilityLabel={`${imUnreadCount} 条伴聊未读消息，按住拖拽可一键清空全部未读`}
                  count={imUnreadCount}
                  externalActiveSV={controller.badgeCaptureLockSV}
                  isBottomTab
                  onDismiss={onClearAllImUnread}
                  onDragEndSuppress={controller.markDragEndSuppress}
                  style={styles.imBadgeOffset}
                />
              </Animated.View>
            ) : null}
          </View>
        </GestureDetector>

        {/* Clean transparent safe-area breath space below the closed rounded archival box */}
        {spineSafeHeight > 0 ? (
          <View
            pointerEvents="none"
            style={[styles.bottomSpineSafe, { height: spineSafeHeight }]}
          />
        ) : null}
      </View>
    </TabBarSeamBackdrop>
  );
}

const styles = StyleSheet.create({
  dockedRoot: {
    width: '100%',
  },
  trayHost: {
    height: TRAY_TOTAL_HEIGHT,
    position: 'relative',
    width: '100%',
  },
  boxDeskShadow: {
    borderRadius: BOX_BOTTOM_RADIUS,
    bottom: -6,
    height: 8,
    left: SIDE_MARGIN_DP + 10,
    position: 'absolute',
    right: SIDE_MARGIN_DP + 10,
    zIndex: 1,
  },
  boxBackWall: {
    borderBottomLeftRadius: BOX_BOTTOM_RADIUS,
    borderBottomRightRadius: BOX_BOTTOM_RADIUS,
    borderColor: 'rgba(60, 50, 36, 0.16)',
    borderTopLeftRadius: 8,
    borderTopRightRadius: 8,
    borderWidth: 0.8,
    bottom: 0,
    height: BOX_CAVITY_HEIGHT,
    left: SIDE_MARGIN_DP,
    overflow: 'hidden',
    position: 'absolute',
    right: SIDE_MARGIN_DP,
    zIndex: 2,
  },
  boxBackInnerRim: {
    backgroundColor: 'rgba(255, 255, 255, 0.56)',
    height: 1,
    left: 2,
    position: 'absolute',
    right: 2,
    top: 0,
  },
  cardsClipRegion: {
    bottom: 0,
    borderBottomLeftRadius: BOX_BOTTOM_RADIUS,
    borderBottomRightRadius: BOX_BOTTOM_RADIUS,
    flexDirection: 'row',
    gap: CARD_GAP,
    left: CARD_INSET_X,
    overflow: 'hidden',
    position: 'absolute',
    right: CARD_INSET_X,
    top: 0,
    zIndex: 4,
  },
  cardSlotWrap: {
    flex: 1,
    height: CARD_HEIGHT,
    marginTop: DRAWER_CLIP_TOP_HEADROOM,
    position: 'relative',
  },
  cardSideShadowLeft: {
    bottom: 0,
    left: -5,
    position: 'absolute',
    top: 8,
    width: 5,
  },
  cardSideShadowRight: {
    bottom: 0,
    position: 'absolute',
    right: -5,
    top: 8,
    width: 5,
  },
  bookmarkCard: {
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    borderBottomWidth: 0,
    borderTopLeftRadius: 9,
    borderTopRightRadius: 9,
    borderWidth: 0.8,
    flex: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  cardTopCutEdge: {
    height: 1,
    left: 2,
    position: 'absolute',
    right: 2,
    top: 0,
  },
  activeTopSignet: {
    borderBottomLeftRadius: 1.5,
    borderBottomRightRadius: 1.5,
    height: 3.5,
    left: 9,
    position: 'absolute',
    right: 9,
    top: 0,
    zIndex: 3,
  },
  cardBody: {
    alignItems: 'center',
    flex: 1,
    gap: 2,
    justifyContent: 'flex-start',
    paddingTop: 10,
  },
  cardLabel: {
    ...typography.createControlLabelStyle(10),
    letterSpacing: 0.1,
  },
  boxSideCheek: {
    borderColor: 'rgba(60, 50, 36, 0.14)',
    borderBottomWidth: 0,
    borderWidth: 0.7,
    bottom: BOX_FRONT_HEIGHT - 2,
    height: BOX_CAVITY_HEIGHT - BOX_FRONT_HEIGHT + 2,
    overflow: 'hidden',
    position: 'absolute',
    width: BOX_SIDE_WALL,
    zIndex: 11,
  },
  boxSideCheekLeft: {
    borderTopLeftRadius: 7,
    borderTopRightRadius: 2,
    left: SIDE_MARGIN_DP,
  },
  boxSideCheekRight: {
    borderTopLeftRadius: 2,
    borderTopRightRadius: 7,
    right: SIDE_MARGIN_DP,
  },
  boxSideCheekHighlight: {
    backgroundColor: 'rgba(255, 255, 255, 0.85)',
    height: 1,
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  boxFrontApronHost: {
    bottom: 0,
    height: BOX_FRONT_HEIGHT + APRON_TOP_SHADOW_BLEED,
    left: SIDE_MARGIN_DP,
    position: 'absolute',
    right: SIDE_MARGIN_DP,
    zIndex: 12,
  },
  transparentTouchRow: {
    bottom: 0,
    flexDirection: 'row',
    gap: CARD_GAP,
    left: CARD_INSET_X,
    position: 'absolute',
    right: CARD_INSET_X,
    top: 0,
    zIndex: 20,
  },
  transparentHitCell: {
    flex: 1,
    height: '100%',
  },
  imBadgeAnchor: {
    height: CARD_HEIGHT,
    position: 'absolute',
    top: DRAWER_CLIP_TOP_HEADROOM,
    zIndex: 30,
  },
  imBadgeOffset: {
    right: -6,
    top: -10,
  },
  bottomSpineSafe: {
    width: '100%',
  },
});
