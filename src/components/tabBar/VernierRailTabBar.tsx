import { LinearGradient } from 'expo-linear-gradient';
import { memo, useCallback, useEffect, useMemo, useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  runOnUI,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';

import { typography } from '../../design/tokens';
import { DraggableBadge } from '../common/DraggableBadge';
import { TabBarGlyph } from './TabBarGlyph';
import { TabBarSeamBackdrop } from './TabBarSeamBackdrop';
import {
  applyVernierTarget,
  clampFlingSlotVelocity,
  dampingLevelToCode,
  resolveFlingTier,
  resolveGlideTargetSlot,
  stepRigidBounceRail,
  stepShellRecoil,
  stepVernierRail,
  TAB_COUNT,
  VERNIER_RIGID_BOUNCE_CONFIG,
} from './tabBarPhysics';
import {
  SHARED_BAR_HEIGHT,
  SHARED_TRACK_PADDING_X,
  TAB_ITEMS,
  type TabBarVariantProps,
} from './tabBarShared';
import { usePhysicsFrameLoop } from './usePhysicsFrameLoop';
import { useTabBarController } from './useTabBarController';

// Crisp micro-rounded rectangular caliper rail (zero ticks, zero dividers, zero stop dots)
const VERNIER_RAIL_RADIUS = 12;
const CARRIAGE_INSET_Y = 4.5;
const CARRIAGE_HEIGHT = SHARED_BAR_HEIGHT - CARRIAGE_INSET_Y * 2;
const CARRIAGE_RADIUS = 9;

interface VernierSlotProps {
  index: number;
  item: (typeof TAB_ITEMS)[number];
  isActive: boolean;
  isDark: boolean;
  carriageSlotSV: SharedValue<number>;
  imUnreadCount?: number;
  onClearAllImUnread?: () => void;
  badgeCaptureLockSV: SharedValue<boolean>;
  onBadgeDragSuppress: () => void;
  onPressTab: (tab: (typeof TAB_ITEMS)[number]['key']) => void;
}

const VernierSlot = memo(function VernierSlot({
  index,
  item,
  isActive,
  isDark,
  carriageSlotSV,
  imUnreadCount,
  onClearAllImUnread,
  badgeCaptureLockSV,
  onBadgeDragSuppress,
  onPressTab,
}: VernierSlotProps) {
  const hasImUnread = item.key === 'im' && typeof imUnreadCount === 'number' && imUnreadCount > 0;

  const emphasisSV = useDerivedValue(() => {
    const dist = Math.abs(index - carriageSlotSV.value);
    return Math.max(0, Math.min(1, 1 - dist / 0.62));
  });

  const iconFocusStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + emphasisSV.value * 0.05 }],
  }));

  const labelStyle = useAnimatedStyle(() => ({
    opacity: 0.46 + 0.54 * emphasisSV.value,
  }));

  const handlePress = useCallback(() => {
    onPressTab(item.key);
  }, [item.key, onPressTab]);

  return (
    <Pressable
      accessibilityLabel={item.label}
      accessibilityRole="button"
      accessibilityState={{ selected: isActive }}
      onPress={handlePress}
      style={styles.slotItem}
    >
      <Animated.View style={[styles.iconHost, iconFocusStyle]}>
        <TabBarGlyph
          activeColor={isDark ? '#F4F5F7' : '#111114'}
          emphasisSV={emphasisSV}
          inactiveColor={isDark ? 'rgba(244, 245, 247, 0.44)' : 'rgba(17, 17, 20, 0.46)'}
          showDuotoneFill={false}
          size={20}
          tab={item.key}
        />
        {hasImUnread ? (
          <DraggableBadge
            accessibilityLabel={`${imUnreadCount} 条伴聊未读消息，按住拖拽可一键清空全部未读`}
            count={imUnreadCount}
            externalActiveSV={badgeCaptureLockSV}
            isBottomTab
            onDismiss={onClearAllImUnread}
            onDragEndSuppress={onBadgeDragSuppress}
          />
        ) : null}
      </Animated.View>
      <Animated.Text
        allowFontScaling={false}
        numberOfLines={1}
        style={[
          styles.slotLabel,
          { color: isDark ? '#F4F5F7' : '#111114' },
          labelStyle,
        ]}
      >
        {item.label}
      </Animated.Text>
    </Pressable>
  );
});

/**
 * 04 · 精密游标 (Clean Cool-White Caliper Rail)
 * Micro-rounded floating rail (`r=12dp`) with zero tick clutter, clean bright cool-white trough,
 * elevated 3D `#FFFFFF` beveled carriage block, and a single crisp top-center `#111114` micro-dot.
 */
export function VernierRailTabBar({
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
  const initialIndex = Math.max(
    0,
    TAB_ITEMS.findIndex((item) => item.key === activeTab),
  );
  const xSV = useSharedValue(initialIndex);
  const vxSV = useSharedValue(0);
  const xTargetSV = useSharedValue(initialIndex);
  const lastTickSlotSV = useSharedValue(initialIndex);
  const activeSpanSV = useSharedValue(1);
  const carriageSlotSV = useSharedValue(initialIndex);
  const draggingSV = useSharedValue(false);
  const bounceActiveSV = useSharedValue(false);
  const bounceCountSV = useSharedValue(0);
  const bounceElapsedSV = useSharedValue(0);
  const shellRecoilXSV = useSharedValue(0);
  const shellRecoilVxSV = useSharedValue(0);
  const reducedMotionRef = useRef(false);
  const tickHapticRef = useRef<() => void>(() => {});
  const wallHapticRef = useRef<(speed: number) => void>(() => {});
  const commitIndexRef = useRef<(idx: number, ecc?: number, skip?: boolean) => void>(() => {});
  const dampingCodeRefSV = useSharedValue(dampingLevelToCode(dampingLevel));

  useEffect(() => {
    dampingCodeRefSV.value = dampingLevelToCode(dampingLevel);
  }, [dampingCodeRefSV, dampingLevel]);
  const callTickHaptic = useCallback(() => {
    tickHapticRef.current();
  }, []);
  const callWallHaptic = useCallback((speed: number) => {
    wallHapticRef.current(speed);
  }, []);
  const callCommitIndex = useCallback((idx: number) => {
    commitIndexRef.current(idx, 0, true);
  }, []);

  const stepWorklet = useCallback(
    (dt: number) => {
      'worklet';
      if (bounceActiveSV.value) {
        const rb = {
          active: true,
          x: xSV.value,
          vx: vxSV.value,
          lastSlot: lastTickSlotSV.value,
          bounces: bounceCountSV.value,
          elapsed: bounceElapsedSV.value,
          shellRecoilX: shellRecoilXSV.value,
          shellRecoilVx: shellRecoilVxSV.value,
          wallFlash: 0,
        };
        const res = stepRigidBounceRail(rb, dt, dampingCodeRefSV.value, VERNIER_RIGID_BOUNCE_CONFIG);
        xSV.value = rb.x;
        vxSV.value = rb.vx;
        lastTickSlotSV.value = rb.lastSlot;
        bounceCountSV.value = rb.bounces;
        bounceElapsedSV.value = rb.elapsed;
        shellRecoilXSV.value = rb.shellRecoilX;
        shellRecoilVxSV.value = rb.shellRecoilVx;
        carriageSlotSV.value = rb.x;

        if (res.wallImpactSide !== 0) {
          runOnJS(callWallHaptic)(res.wallImpactSpeed);
        } else if (res.crossedSlot >= 0) {
          runOnJS(callTickHaptic)();
        }

        if (!res.coasting) {
          bounceActiveSV.value = false;
          const settled = res.settledSlot >= 0 ? res.settledSlot : Math.max(0, Math.min(TAB_COUNT - 1, Math.round(rb.x)));
          xTargetSV.value = settled;
          activeSpanSV.value = 1;
          runOnJS(callCommitIndex)(settled);
        }
        return true;
      }

      const st = {
        x: xSV.value,
        vx: vxSV.value,
        xTarget: xTargetSV.value,
        lastTickSlot: lastTickSlotSV.value,
        activeSpan: activeSpanSV.value,
      };
      const res = stepVernierRail(st, dt, draggingSV.value);
      xSV.value = st.x;
      vxSV.value = st.vx;
      xTargetSV.value = st.xTarget;
      lastTickSlotSV.value = st.lastTickSlot;
      activeSpanSV.value = st.activeSpan;
      carriageSlotSV.value = st.x;

      let recoilMoving = false;
      if (shellRecoilXSV.value !== 0 || shellRecoilVxSV.value !== 0) {
        const rs = { shellRecoilX: shellRecoilXSV.value, shellRecoilVx: shellRecoilVxSV.value };
        recoilMoving = stepShellRecoil(rs, dt);
        shellRecoilXSV.value = rs.shellRecoilX;
        shellRecoilVxSV.value = rs.shellRecoilVx;
      }

      if (res.crossedSlot >= 0) {
        runOnJS(callTickHaptic)();
      }
      return res.active || recoilMoving;
    },
    [
      activeSpanSV,
      bounceActiveSV,
      bounceCountSV,
      bounceElapsedSV,
      callCommitIndex,
      callTickHaptic,
      callWallHaptic,
      carriageSlotSV,
      dampingCodeRefSV,
      draggingSV,
      lastTickSlotSV,
      shellRecoilVxSV,
      shellRecoilXSV,
      vxSV,
      xSV,
      xTargetSV,
    ],
  );

  const physicsLoop = usePhysicsFrameLoop(stepWorklet);

  const handleOptimisticSelect = useCallback(
    (nextIndex: number) => {
      bounceActiveSV.value = false;
      if (reducedMotionRef.current) {
        physicsLoop.stopFromJS();
        xSV.value = nextIndex;
        vxSV.value = 0;
        xTargetSV.value = nextIndex;
        lastTickSlotSV.value = nextIndex;
        activeSpanSV.value = 1;
        carriageSlotSV.value = nextIndex;
        shellRecoilXSV.value = 0;
        shellRecoilVxSV.value = 0;
        return;
      }
      runOnUI(
        (
          target: number,
          xs: SharedValue<number>,
          vxs: SharedValue<number>,
          xts: SharedValue<number>,
          lts: SharedValue<number>,
          spans: SharedValue<number>,
        ) => {
          'worklet';
          const st = {
            x: xs.value,
            vx: vxs.value,
            xTarget: xts.value,
            lastTickSlot: lts.value,
            activeSpan: spans.value,
          };
          applyVernierTarget(st, target);
          xs.value = st.x;
          vxs.value = st.vx;
          xts.value = st.xTarget;
          lts.value = st.lastTickSlot;
          spans.value = st.activeSpan;
        },
      )(nextIndex, xSV, vxSV, xTargetSV, lastTickSlotSV, activeSpanSV);
      physicsLoop.wakeFromJS();
    },
    [
      activeSpanSV,
      bounceActiveSV,
      carriageSlotSV,
      lastTickSlotSV,
      physicsLoop,
      shellRecoilVxSV,
      shellRecoilXSV,
      vxSV,
      xSV,
      xTargetSV,
    ],
  );

  const controller = useTabBarController({
    activeTab,
    onSelectTab,
    visualMode,
    dominantHex,
    space,
    barHeight: SHARED_BAR_HEIGHT,
    trackPaddingX: SHARED_TRACK_PADDING_X,
    dampingLevel,
    isPreview,
    onLongPressBar,
    onLongPressScrubDelta,
    onLongPressScrubEnd,
    onUserInteract,
    onOptimisticSelectIndex: handleOptimisticSelect,
  });

  reducedMotionRef.current = controller.reducedMotion;
  tickHapticRef.current = controller.triggerThrottledTickHaptic;
  wallHapticRef.current = controller.triggerWallImpactHaptic;
  commitIndexRef.current = controller.commitIndex;

  const {
    activeIndexSV,
    commitIndex,
    createArbitratedPanGesture,
    dampingCodeSV,
    reducedMotionSV,
    slotWidthSV,
  } = controller;
  const { wakeFromUI } = physicsLoop;

  const panGesture = useMemo(
    () =>
      createArbitratedPanGesture({
        onScrubStart: (x, idx) => {
          'worklet';
          bounceActiveSV.value = false;
          if (reducedMotionSV.value) {
            xSV.value = idx;
            vxSV.value = 0;
            xTargetSV.value = idx;
            lastTickSlotSV.value = idx;
            activeSpanSV.value = 1;
            carriageSlotSV.value = idx;
            return;
          }
          draggingSV.value = true;
          const slotW = slotWidthSV.value;
          if (slotW > 0) {
            xTargetSV.value = Math.max(
              0,
              Math.min(TAB_COUNT - 1, (x - SHARED_TRACK_PADDING_X) / slotW - 0.5),
            );
            wakeFromUI();
          }
        },
        onScrubUpdate: (x, idx) => {
          'worklet';
          if (reducedMotionSV.value) {
            if (idx !== lastTickSlotSV.value) {
              xSV.value = idx;
              vxSV.value = 0;
              xTargetSV.value = idx;
              lastTickSlotSV.value = idx;
              activeSpanSV.value = 1;
              carriageSlotSV.value = idx;
            }
            return;
          }
          const slotW = slotWidthSV.value;
          if (slotW > 0) {
            xTargetSV.value = Math.max(
              0,
              Math.min(TAB_COUNT - 1, (x - SHARED_TRACK_PADDING_X) / slotW - 0.5),
            );
            wakeFromUI();
          }
        },
        onScrubEnd: (_x, idx, velocityX) => {
          'worklet';
          draggingSV.value = false;
          if (reducedMotionSV.value) {
            xSV.value = idx;
            vxSV.value = 0;
            xTargetSV.value = idx;
            lastTickSlotSV.value = idx;
            activeSpanSV.value = 1;
            carriageSlotSV.value = idx;
            runOnJS(commitIndex)(idx, 0, true);
            return;
          }
          const slotW = slotWidthSV.value;
          const dCode = dampingCodeSV.value;
          dampingCodeRefSV.value = dCode;
          const tier = resolveFlingTier(velocityX, dCode);
          if (tier === 'extreme' && slotW > 0) {
            vxSV.value = clampFlingSlotVelocity(velocityX, slotW);
            bounceCountSV.value = 0;
            bounceElapsedSV.value = 0;
            bounceActiveSV.value = true;
            wakeFromUI();
            return;
          }
          const targetIdx =
            tier === 'glide' ? resolveGlideTargetSlot(idx, velocityX, dCode, 1.15) : idx;
          activeSpanSV.value = Math.max(1, Math.min(4, Math.abs(targetIdx - xSV.value)));
          if (slotW > 0) {
            vxSV.value = Math.max(-18, Math.min(18, velocityX / slotW));
          }
          xTargetSV.value = targetIdx;
          wakeFromUI();
          runOnJS(commitIndex)(targetIdx, 0, true);
        },
        onScrubCancel: () => {
          'worklet';
          draggingSV.value = false;
          bounceActiveSV.value = false;
          if (reducedMotionSV.value) {
            const target = activeIndexSV.value;
            xSV.value = target;
            vxSV.value = 0;
            xTargetSV.value = target;
            lastTickSlotSV.value = target;
            activeSpanSV.value = 1;
            carriageSlotSV.value = target;
            return;
          }
          activeSpanSV.value = Math.max(1, Math.min(4, Math.abs(activeIndexSV.value - xSV.value)));
          xTargetSV.value = activeIndexSV.value;
          wakeFromUI();
        },
      }),
    [
      activeIndexSV,
      activeSpanSV,
      bounceActiveSV,
      bounceCountSV,
      bounceElapsedSV,
      carriageSlotSV,
      commitIndex,
      createArbitratedPanGesture,
      dampingCodeRefSV,
      dampingCodeSV,
      draggingSV,
      lastTickSlotSV,
      reducedMotionSV,
      slotWidthSV,
      vxSV,
      wakeFromUI,
      xSV,
      xTargetSV,
    ],
  );

  const shellRecoilStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: shellRecoilXSV.value }],
  }));

  const carriageAnimatedStyle = useAnimatedStyle(() => {
    const slotW = controller.slotWidthSV.value;
    if (slotW <= 0) {
      return { opacity: 0, width: 0 };
    }
    const carriageW = Math.max(46, slotW - 4);
    const centerX = SHARED_TRACK_PADDING_X + (carriageSlotSV.value + 0.5) * slotW;
    // Allow brief crisp overshoot visually within rail inner border without flat-clamping
    const minLeft = 2.5;
    const maxLeft = Math.max(minLeft, controller.trackWidthSV.value - carriageW - 2.5);
    const left = Math.max(minLeft, Math.min(maxLeft, centerX - carriageW * 0.5));
    return {
      opacity: 1,
      transform: [{ translateX: left }],
      width: carriageW,
    };
  });

  const isDark = controller.isDarkDock;

  return (
    <TabBarSeamBackdrop
      fadeMaskColor={fadeMaskColor}
      isPreview={isPreview}
      surfaceTone={surfaceTone}
    >
      <GestureDetector gesture={panGesture}>
        <Animated.View
          collapsable={false}
          onLayout={controller.handleTrackLayout}
          style={[
            styles.railShell,
            {
              backgroundColor: isDark ? 'rgba(22, 23, 28, 0.88)' : 'rgba(238, 240, 244, 0.88)',
              borderColor: isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(17, 17, 20, 0.09)',
            },
            shellRecoilStyle,
          ]}
        >
          {/* Subtle clean recessed top inner shadow + crisp lower trough catchlight */}
          <LinearGradient
            colors={
              isDark
                ? ['rgba(0, 0, 0, 0.40)', 'rgba(0, 0, 0, 0.05)', 'rgba(255, 255, 255, 0.05)']
                : ['rgba(17, 17, 20, 0.075)', 'rgba(17, 17, 20, 0.0)', 'rgba(255, 255, 255, 0.68)']
            }
            locations={[0, 0.4, 1]}
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
          />
          <View
            pointerEvents="none"
            style={[
              styles.railBottomCatchlight,
              {
                backgroundColor: isDark
                  ? 'rgba(255, 255, 255, 0.09)'
                  : 'rgba(255, 255, 255, 0.85)',
              },
            ]}
          />

          {/* Solid elevated 3D floating carriage block with dual-layer Android-safe under-shadow */}
          <Animated.View pointerEvents="none" style={[styles.carriageWrap, carriageAnimatedStyle]}>
            <View
              style={[
                styles.carriageAndroidShadowWide,
                {
                  backgroundColor: isDark ? 'rgba(0, 0, 0, 0.28)' : 'rgba(17, 17, 20, 0.06)',
                },
              ]}
            />
            <View
              style={[
                styles.carriageAndroidShadow,
                {
                  backgroundColor: isDark ? 'rgba(0, 0, 0, 0.44)' : 'rgba(17, 17, 20, 0.12)',
                },
              ]}
            />
            <View
              style={[
                styles.carriageBlock,
                {
                  backgroundColor: isDark ? '#2D3038' : '#FFFFFF',
                  borderColor: isDark ? 'rgba(255, 255, 255, 0.20)' : 'rgba(17, 17, 20, 0.10)',
                },
              ]}
            >
              {/* Machined ceramic / anodized slight crown gradient for tangible 3D block volume */}
              <LinearGradient
                colors={
                  isDark
                    ? ['#383C46', '#2D3038', '#252830']
                    : ['#FFFFFF', '#FAFBFD', '#F1F3F7']
                }
                locations={[0, 0.52, 1]}
                pointerEvents="none"
                style={StyleSheet.absoluteFill}
              />
              {/* Crisp top bevel specular highlight */}
              <View
                style={[
                  styles.carriageTopBevel,
                  {
                    backgroundColor: isDark
                      ? 'rgba(255, 255, 255, 0.26)'
                      : 'rgba(255, 255, 255, 1)',
                  },
                ]}
              />
              {/* Single minimalist top-center ink micro-index mark (pure #111114 / #F4F5F7) */}
              <View
                style={[
                  styles.carriageIndexMark,
                  { backgroundColor: isDark ? '#F4F5F7' : '#111114' },
                ]}
              />
            </View>
          </Animated.View>

          {TAB_ITEMS.map((item, idx) => (
            <VernierSlot
              badgeCaptureLockSV={controller.badgeCaptureLockSV}
              carriageSlotSV={carriageSlotSV}
              imUnreadCount={imUnreadCount}
              index={idx}
              isActive={item.key === controller.optimisticTab}
              isDark={isDark}
              item={item}
              key={item.key}
              onBadgeDragSuppress={controller.markDragEndSuppress}
              onClearAllImUnread={onClearAllImUnread}
              onPressTab={controller.handlePressTab}
            />
          ))}
        </Animated.View>
      </GestureDetector>
    </TabBarSeamBackdrop>
  );
}

const styles = StyleSheet.create({
  railShell: {
    alignItems: 'center',
    borderRadius: VERNIER_RAIL_RADIUS,
    borderWidth: 0.8,
    flexDirection: 'row',
    height: SHARED_BAR_HEIGHT,
    overflow: 'hidden',
    paddingHorizontal: SHARED_TRACK_PADDING_X,
    position: 'relative',
  },
  railBottomCatchlight: {
    bottom: 0,
    height: 1,
    left: 10,
    position: 'absolute',
    right: 10,
    zIndex: 1,
  },
  carriageWrap: {
    height: CARRIAGE_HEIGHT,
    left: 0,
    position: 'absolute',
    top: CARRIAGE_INSET_Y,
    zIndex: 2,
  },
  carriageAndroidShadowWide: {
    borderRadius: CARRIAGE_RADIUS + 2,
    bottom: -3,
    left: 0.5,
    position: 'absolute',
    right: 0.5,
    top: 3.5,
  },
  carriageAndroidShadow: {
    borderRadius: CARRIAGE_RADIUS,
    bottom: -1.6,
    left: 2.5,
    position: 'absolute',
    right: 2.5,
    top: 2.2,
  },
  carriageBlock: {
    borderRadius: CARRIAGE_RADIUS,
    borderWidth: 0.8,
    flex: 1,
    overflow: 'hidden',
    position: 'relative',
    shadowColor: '#0B0E14',
    shadowOffset: { width: 0, height: 2.5 },
    shadowOpacity: 0.16,
    shadowRadius: 5,
  },
  carriageTopBevel: {
    height: 1.5,
    left: 5,
    position: 'absolute',
    right: 5,
    top: 0,
  },
  carriageIndexMark: {
    alignSelf: 'center',
    borderRadius: 1.25,
    height: 4.5,
    position: 'absolute',
    top: 2.5,
    width: 2.5,
  },
  slotItem: {
    alignItems: 'center',
    flex: 1,
    gap: 2,
    height: '100%',
    justifyContent: 'center',
    paddingTop: 4,
    position: 'relative',
    zIndex: 4,
  },
  iconHost: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  slotLabel: {
    ...typography.createControlLabelStyle(10),
    letterSpacing: 0.1,
  },
});
