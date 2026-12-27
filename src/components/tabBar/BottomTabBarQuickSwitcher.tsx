import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import type {
  BottomTabBarConcreteStyleMode,
  BottomTabBarDampingLevel,
  PixorySpace,
} from '../../database';
import { typography } from '../../design/tokens';
import { pickNextRandomBottomTabBarStyle } from '../../services/aiChatPreferences';
import {
  BottomTabBar,
  type BottomTabBarVisualMode,
  type RootTabKey,
} from '../BottomTabBar';
import { RootOverlayPortal } from '../RootOverlayPortal';
import {
  BOTTOM_TAB_BAR_STYLE_CATALOG,
  getBottomTabBarDampingLabel,
  getNextBottomTabBarDampingLevel,
  LONG_PRESS_SWITCHER_SCRUB_STEP_DP,
  TAB_ITEMS,
} from './tabBarShared';

type SwitcherChoiceKey = BottomTabBarConcreteStyleMode | 'random';

interface SwitcherIndexItem {
  key: SwitcherChoiceKey;
  label: string;
}

const SWITCHER_INDEX_ITEMS: readonly SwitcherIndexItem[] = [
  ...BOTTOM_TAB_BAR_STYLE_CATALOG.map((item) => ({
    key: item.key as SwitcherChoiceKey,
    label: item.title.replace('（默认）', ''),
  })),
  { key: 'random', label: '随机' },
] as const;

const SINK_OUT_DURATION_MS = 115;
const RISE_SPRING = { damping: 26, stiffness: 320, mass: 0.85 };
const CURSOR_SPRING = { damping: 28, stiffness: 340, mass: 0.7 };
const RANDOM_SHUFFLE_BEAT_MS = 65;

export interface BottomTabBarQuickSwitcherResult {
  resolvedStyle: BottomTabBarConcreteStyleMode;
  autoRandomEnabled: boolean;
  dampingLevel: BottomTabBarDampingLevel;
  changed: boolean;
}

export interface BottomTabBarQuickSwitcherHandle {
  beginScrub: (initialChoice: BottomTabBarConcreteStyleMode | 'random') => void;
  scrubByDelta: (translationX: number) => void;
  endScrub: () => void;
}

export interface BottomTabBarQuickSwitcherProps {
  visible: boolean;
  space: PixorySpace;
  activeTab: RootTabKey;
  initialStyle: BottomTabBarConcreteStyleMode;
  initialAutoRandom: boolean;
  initialDamping: BottomTabBarDampingLevel;
  dominantHex: string | null;
  fadeMaskColor?: string;
  visualMode: BottomTabBarVisualMode;
  onCancel: () => void;
  onConfirm: (result: BottomTabBarQuickSwitcherResult) => void;
}

/**
 * Editorial, card-free & pill-free bottom tab bar quick switcher summoned via long-press:
 * - Bottom soft gradient mist scrim (keeps gallery/chat clearly visible as live backdrop)
 * - Pure typographic action row (取消 | 自由滑动·克制 | 应用) & horizontal style index rail with 1.5dp ink cursor
 * - Real BottomTabBar rendered in-place at exact screen bottom with sink/rise cartridge swap & zero unread badge
 * - Supports hold-and-slide live scrubbing as well as calm post-release tapping, flicking, and multi-bounce testing
 */
export const BottomTabBarQuickSwitcher = forwardRef<
  BottomTabBarQuickSwitcherHandle,
  BottomTabBarQuickSwitcherProps
>(function BottomTabBarQuickSwitcher(
  {
    visible,
    space,
    activeTab,
    initialStyle,
    initialAutoRandom,
    initialDamping,
    dominantHex,
    fadeMaskColor,
    visualMode,
    onCancel,
    onConfirm,
  },
  ref,
) {
  const reducedMotion = useReducedMotion();
  const isDark = visualMode === 'dark';

  const [selectedChoice, setSelectedChoice] = useState<SwitcherChoiceKey>(
    initialAutoRandom ? 'random' : initialStyle,
  );
  // Immediate synchronous draft style (drives `应用` state & confirm even during 115ms sink-out / random shuffle)
  const [draftStyle, setDraftStyle] = useState<BottomTabBarConcreteStyleMode>(initialStyle);
  // Visual stage style (lags SINK_OUT_DURATION_MS so old bar finishes sinking before new bar rises)
  const [stageStyle, setStageStyle] = useState<BottomTabBarConcreteStyleMode>(initialStyle);
  const [draftDamping, setDraftDamping] = useState<BottomTabBarDampingLevel>(initialDamping);
  const [previewTab, setPreviewTab] = useState<RootTabKey>(activeTab);

  // Refs for timers, layout measurement, and continuous hold-scrub indexing
  const railScrollRef = useRef<ScrollView | null>(null);
  const itemLayoutsRef = useRef<Record<string, { x: number; width: number }>>({});
  const railViewportWidthRef = useRef(0);
  const swapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const demoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shuffleTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const scrubStartIndexRef = useRef(0);
  const lastScrubStepRef = useRef(0);
  const userTouchedPreviewRef = useRef(false);
  const wasVisibleRef = useRef(false);
  const draftStyleRef = useRef<BottomTabBarConcreteStyleMode>(initialStyle);
  draftStyleRef.current = draftStyle;
  const stageStyleRef = useRef<BottomTabBarConcreteStyleMode>(initialStyle);
  stageStyleRef.current = stageStyle;
  const selectedChoiceRef = useRef<SwitcherChoiceKey>(initialAutoRandom ? 'random' : initialStyle);
  selectedChoiceRef.current = selectedChoice;
  const previewTabRef = useRef<RootTabKey>(activeTab);
  previewTabRef.current = previewTab;

  // Entrance, ink cursor, and cartridge sink/rise animation shared values
  const panelOpacitySV = useSharedValue(0);
  const panelTranslateYSV = useSharedValue(14);
  const stageTranslateYSV = useSharedValue(0);
  const stageScaleSV = useSharedValue(1);
  const stageOpacitySV = useSharedValue(1);
  const cursorCenterXSV = useSharedValue(0);
  const cursorOpacitySV = useSharedValue(0);

  const clearPendingTimers = useCallback(() => {
    if (swapTimerRef.current !== null) {
      clearTimeout(swapTimerRef.current);
      swapTimerRef.current = null;
    }
    if (demoTimerRef.current !== null) {
      clearTimeout(demoTimerRef.current);
      demoTimerRef.current = null;
    }
    if (shuffleTimersRef.current.length > 0) {
      for (const timer of shuffleTimersRef.current) {
        clearTimeout(timer);
      }
      shuffleTimersRef.current = [];
    }
  }, []);

  useEffect(() => clearPendingTimers, [clearPendingTimers]);

  const moveCursorToChoice = useCallback(
    (choice: SwitcherChoiceKey, immediate: boolean = false) => {
      const layout = itemLayoutsRef.current[choice];
      if (!layout) return;
      const centerX = layout.x + layout.width * 0.5;
      if (immediate || reducedMotion || cursorOpacitySV.value < 0.05) {
        cursorCenterXSV.value = centerX;
        cursorOpacitySV.value = 1;
      } else {
        cursorCenterXSV.value = withSpring(centerX, CURSOR_SPRING);
        cursorOpacitySV.value = 1;
      }
      if (railScrollRef.current && railViewportWidthRef.current > 0) {
        const targetScrollX = Math.max(0, centerX - railViewportWidthRef.current * 0.5);
        railScrollRef.current.scrollTo({ x: targetScrollX, animated: !immediate });
      }
    },
    [cursorCenterXSV, cursorOpacitySV, reducedMotion],
  );

  // Sync draft state and run restrained entrance strictly on false -> true open edge
  // (never clobber user's in-progress draftStyle/draftDamping if external props update while open)
  useEffect(() => {
    if (!visible) {
      wasVisibleRef.current = false;
      clearPendingTimers();
      panelOpacitySV.value = 0;
      panelTranslateYSV.value = 14;
      cursorOpacitySV.value = 0;
      return;
    }

    if (wasVisibleRef.current) {
      return;
    }
    wasVisibleRef.current = true;

    const startChoice: SwitcherChoiceKey = initialAutoRandom ? 'random' : initialStyle;
    const startIdx = Math.max(
      0,
      SWITCHER_INDEX_ITEMS.findIndex((item) => item.key === startChoice),
    );
    scrubStartIndexRef.current = startIdx;
    lastScrubStepRef.current = 0;
    userTouchedPreviewRef.current = false;

    setSelectedChoice(startChoice);
    selectedChoiceRef.current = startChoice;
    setDraftStyle(initialStyle);
    draftStyleRef.current = initialStyle;
    setStageStyle(initialStyle);
    stageStyleRef.current = initialStyle;
    setDraftDamping(initialDamping);
    setPreviewTab(activeTab);
    previewTabRef.current = activeTab;

    cancelAnimation(panelOpacitySV);
    cancelAnimation(panelTranslateYSV);
    cancelAnimation(stageTranslateYSV);
    cancelAnimation(stageScaleSV);
    cancelAnimation(stageOpacitySV);

    stageTranslateYSV.value = 0;
    stageScaleSV.value = 1;
    stageOpacitySV.value = 1;

    if (reducedMotion) {
      panelOpacitySV.value = 1;
      panelTranslateYSV.value = 0;
    } else {
      panelOpacitySV.value = 0;
      panelTranslateYSV.value = 14;
      panelOpacitySV.value = withTiming(1, { duration: 180, easing: Easing.out(Easing.cubic) });
      panelTranslateYSV.value = withSpring(0, RISE_SPRING);
    }

    // Align ink cursor once layouts are ready
    const rafId = requestAnimationFrame(() => {
      moveCursorToChoice(startChoice, true);
    });
    return () => cancelAnimationFrame(rafId);
  }, [
    activeTab,
    clearPendingTimers,
    initialAutoRandom,
    initialDamping,
    initialStyle,
    moveCursorToChoice,
    panelOpacitySV,
    panelTranslateYSV,
    reducedMotion,
    stageOpacitySV,
    stageScaleSV,
    stageTranslateYSV,
    visible,
  ]);

  // Trigger a single restrained one-hop demonstration after a new style rises into the dock
  const scheduleSingleHopDemo = useCallback(() => {
    if (reducedMotion || userTouchedPreviewRef.current) return;
    if (demoTimerRef.current !== null) {
      clearTimeout(demoTimerRef.current);
    }
    demoTimerRef.current = setTimeout(() => {
      demoTimerRef.current = null;
      if (userTouchedPreviewRef.current) return;
      const curIdx = Math.max(
        0,
        TAB_ITEMS.findIndex((item) => item.key === previewTabRef.current),
      );
      const nextIdx = curIdx < TAB_ITEMS.length - 1 ? curIdx + 1 : curIdx - 1;
      const nextTab = TAB_ITEMS[nextIdx]?.key;
      if (nextTab) {
        setPreviewTab(nextTab);
      }
    }, 240);
  }, [reducedMotion]);

  // Sink-out old bar (22dp, 0.97 scale, fade) -> swap style -> damped spring rise-in (+20dp -> 0)
  const transitionStageToStyle = useCallback(
    (nextStyle: BottomTabBarConcreteStyleMode, playDemo: boolean = true) => {
      if (swapTimerRef.current !== null) {
        clearTimeout(swapTimerRef.current);
        swapTimerRef.current = null;
      }
      if (demoTimerRef.current !== null) {
        clearTimeout(demoTimerRef.current);
        demoTimerRef.current = null;
      }

      if (nextStyle === stageStyleRef.current) {
        if (playDemo) {
          scheduleSingleHopDemo();
        }
        return;
      }

      userTouchedPreviewRef.current = false;

      if (reducedMotion) {
        setStageStyle(nextStyle);
        stageStyleRef.current = nextStyle;
        stageTranslateYSV.value = 0;
        stageScaleSV.value = 1;
        stageOpacitySV.value = 1;
        return;
      }

      cancelAnimation(stageTranslateYSV);
      cancelAnimation(stageScaleSV);
      cancelAnimation(stageOpacitySV);

      stageTranslateYSV.value = withTiming(22, {
        duration: SINK_OUT_DURATION_MS,
        easing: Easing.in(Easing.cubic),
      });
      stageScaleSV.value = withTiming(0.97, {
        duration: SINK_OUT_DURATION_MS,
        easing: Easing.in(Easing.cubic),
      });
      stageOpacitySV.value = withTiming(0, {
        duration: SINK_OUT_DURATION_MS,
        easing: Easing.in(Easing.quad),
      });

      swapTimerRef.current = setTimeout(() => {
        swapTimerRef.current = null;
        setStageStyle(nextStyle);
        stageStyleRef.current = nextStyle;

        stageTranslateYSV.value = 20;
        stageScaleSV.value = 0.985;
        stageOpacitySV.value = 0;

        stageTranslateYSV.value = withSpring(0, RISE_SPRING);
        stageScaleSV.value = withSpring(1, RISE_SPRING);
        stageOpacitySV.value = withTiming(1, {
          duration: 165,
          easing: Easing.out(Easing.cubic),
        });

        if (playDemo) {
          scheduleSingleHopDemo();
        }
      }, SINK_OUT_DURATION_MS);
    },
    [reducedMotion, scheduleSingleHopDemo, stageOpacitySV, stageScaleSV, stageTranslateYSV],
  );

  const selectChoice = useCallback(
    (choice: SwitcherChoiceKey, options?: { fromScrub?: boolean }) => {
      clearPendingTimers();
      setSelectedChoice(choice);
      selectedChoiceRef.current = choice;
      moveCursorToChoice(choice, false);

      if (choice === 'random') {
        const finalPick = pickNextRandomBottomTabBarStyle(draftStyleRef.current);
        setDraftStyle(finalPick);
        draftStyleRef.current = finalPick;
        if (options?.fromScrub || reducedMotion) {
          void Haptics.selectionAsync().catch(() => {});
          transitionStageToStyle(finalPick, !options?.fromScrub);
          return;
        }
        // Restrained 2-beat tactile draw before raising the newly picked style
        void Haptics.selectionAsync().catch(() => {});
        const t1 = setTimeout(() => {
          void Haptics.selectionAsync().catch(() => {});
        }, RANDOM_SHUFFLE_BEAT_MS);
        const t2 = setTimeout(() => {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
          transitionStageToStyle(finalPick, true);
        }, RANDOM_SHUFFLE_BEAT_MS * 2);
        shuffleTimersRef.current = [t1, t2];
        return;
      }

      setDraftStyle(choice);
      draftStyleRef.current = choice;
      void Haptics.selectionAsync().catch(() => {});
      transitionStageToStyle(choice, !options?.fromScrub);
    },
    [clearPendingTimers, moveCursorToChoice, reducedMotion, transitionStageToStyle],
  );

  // Stream continuous horizontal drag from the initial long-press gesture (A+B fusion)
  useImperativeHandle(
    ref,
    () => ({
      beginScrub: (initialChoice: SwitcherChoiceKey) => {
        const startIdx = Math.max(
          0,
          SWITCHER_INDEX_ITEMS.findIndex((item) => item.key === initialChoice),
        );
        scrubStartIndexRef.current = startIdx;
        lastScrubStepRef.current = 0;
      },
      scrubByDelta: (translationX: number) => {
        const step = Math.trunc(translationX / LONG_PRESS_SWITCHER_SCRUB_STEP_DP);
        if (step === lastScrubStepRef.current) return;
        lastScrubStepRef.current = step;
        const targetIdx = Math.max(
          0,
          Math.min(SWITCHER_INDEX_ITEMS.length - 1, scrubStartIndexRef.current + step),
        );
        const item = SWITCHER_INDEX_ITEMS[targetIdx];
        if (item) {
          selectChoice(item.key, { fromScrub: true });
        }
      },
      endScrub: () => {
        // Trigger a calm single-hop demo once finger lifts if the user scrubbed to a new style
        if (lastScrubStepRef.current !== 0) {
          scheduleSingleHopDemo();
        }
      },
    }),
    [scheduleSingleHopDemo, selectChoice],
  );

  const handleCycleDamping = useCallback(() => {
    void Haptics.selectionAsync().catch(() => {});
    setDraftDamping((prev) => getNextBottomTabBarDampingLevel(prev));
  }, []);

  const handlePreviewUserInteract = useCallback(() => {
    userTouchedPreviewRef.current = true;
    if (demoTimerRef.current !== null) {
      clearTimeout(demoTimerRef.current);
      demoTimerRef.current = null;
    }
  }, []);

  const draftAutoRandom = selectedChoice === 'random';
  const hasChanges =
    draftStyle !== initialStyle ||
    draftAutoRandom !== initialAutoRandom ||
    draftDamping !== initialDamping;

  const handleConfirm = useCallback(() => {
    clearPendingTimers();
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    onConfirm({
      resolvedStyle: draftStyleRef.current,
      autoRandomEnabled: selectedChoiceRef.current === 'random',
      dampingLevel: draftDamping,
      changed: hasChanges,
    });
  }, [clearPendingTimers, draftDamping, hasChanges, onConfirm]);

  const handleCancelPress = useCallback(() => {
    clearPendingTimers();
    void Haptics.selectionAsync().catch(() => {});
    onCancel();
  }, [clearPendingTimers, onCancel]);

  const itemLayoutHandlers = useMemo(() => {
    const map: Record<string, (event: LayoutChangeEvent) => void> = {};
    for (const item of SWITCHER_INDEX_ITEMS) {
      map[item.key] = (event: LayoutChangeEvent) => {
        const { x, width } = event.nativeEvent.layout;
        itemLayoutsRef.current[item.key] = { x, width };
        if (item.key === selectedChoiceRef.current) {
          moveCursorToChoice(item.key, true);
        }
      };
    }
    return map;
  }, [moveCursorToChoice]);

  const handleRailViewportLayout = useCallback(
    (event: LayoutChangeEvent) => {
      railViewportWidthRef.current = event.nativeEvent.layout.width;
      moveCursorToChoice(selectedChoiceRef.current, true);
    },
    [moveCursorToChoice],
  );

  const panelAnimatedStyle = useAnimatedStyle(() => ({
    opacity: panelOpacitySV.value,
    transform: [{ translateY: panelTranslateYSV.value }],
  }));

  const stageAnimatedStyle = useAnimatedStyle(() => ({
    opacity: stageOpacitySV.value,
    transform: [{ translateY: stageTranslateYSV.value }, { scale: stageScaleSV.value }],
  }));

  const cursorAnimatedStyle = useAnimatedStyle(() => ({
    opacity: cursorOpacitySV.value,
    transform: [{ translateX: cursorCenterXSV.value - 7 }],
  }));

  const scrimColors = useMemo<[string, string, string]>(
    () =>
      isDark
        ? ['rgba(12, 13, 17, 0)', 'rgba(12, 13, 17, 0.72)', 'rgba(12, 13, 17, 0.94)']
        : ['rgba(250, 249, 246, 0)', 'rgba(250, 249, 246, 0.78)', 'rgba(250, 249, 246, 0.95)'],
    [isDark],
  );

  const activeInk = isDark ? '#F4F1EA' : '#18181B';
  const mutedInk = isDark ? 'rgba(244, 241, 234, 0.42)' : 'rgba(24, 24, 27, 0.40)';
  const subtleInk = isDark ? 'rgba(244, 241, 234, 0.68)' : 'rgba(24, 24, 27, 0.62)';
  const hairlineColor = isDark ? 'rgba(244, 241, 234, 0.14)' : 'rgba(24, 24, 27, 0.10)';

  return (
    <RootOverlayPortal
      interceptBackPress
      onRequestClose={handleCancelPress}
      order={20}
      visible={visible}
    >
      <View pointerEvents="box-none" style={styles.root}>
        {/* Transparent upper dismiss surface keeps gallery & chat visible without heavy dark dimming */}
        <Pressable
          accessibilityLabel="取消切换底栏样式"
          accessibilityRole="button"
          onPress={handleCancelPress}
          style={styles.dismissArea}
        />

        {/* Bottom 30% editorial soft mist scrim anchoring typographic rail & live dock stage */}
        <Animated.View pointerEvents="box-none" style={[styles.bottomDockHost, panelAnimatedStyle]}>
          <LinearGradient
            colors={scrimColors}
            locations={[0, 0.48, 1]}
            pointerEvents="none"
            style={styles.mistScrim}
          />

          {/* Pure typographic action row: 取消  ···  自由滑动·克制  ···  应用/完成 (zero pills/cards) */}
          <View style={styles.actionRow}>
            <Pressable
              accessibilityLabel="取消"
              accessibilityRole="button"
              hitSlop={12}
              onPress={handleCancelPress}
              style={({ pressed }) => [styles.actionHit, pressed && styles.actionPressed]}
            >
              <Text allowFontScaling={false} style={[styles.actionText, { color: mutedInk }]}>
                取消
              </Text>
            </Pressable>

            <Pressable
              accessibilityLabel={`切换自由滑动，当前${getBottomTabBarDampingLabel(draftDamping)}`}
              accessibilityRole="button"
              hitSlop={12}
              onPress={handleCycleDamping}
              style={({ pressed }) => [styles.actionHit, pressed && styles.actionPressed]}
            >
              <Text allowFontScaling={false} style={[styles.dampingText, { color: subtleInk }]}>
                {`自由滑动 · ${getBottomTabBarDampingLabel(draftDamping)}`}
              </Text>
            </Pressable>

            <Pressable
              accessibilityLabel={hasChanges ? '应用底栏样式' : '完成'}
              accessibilityRole="button"
              hitSlop={12}
              onPress={handleConfirm}
              style={({ pressed }) => [styles.actionHit, pressed && styles.actionPressed]}
            >
              <Text
                allowFontScaling={false}
                style={[
                  styles.actionText,
                  hasChanges ? styles.actionTextStrong : null,
                  { color: hasChanges ? activeInk : subtleInk },
                ]}
              >
                {hasChanges ? '应用' : '完成'}
              </Text>
            </Pressable>
          </View>

          {/* Editorial typographic horizontal style index rail + 1.5dp ink cursor + 0.5dp hairline baseline */}
          <View onLayout={handleRailViewportLayout} style={styles.railHost}>
            <ScrollView
              contentContainerStyle={styles.railContent}
              horizontal
              ref={railScrollRef}
              showsHorizontalScrollIndicator={false}
            >
              {SWITCHER_INDEX_ITEMS.map((item) => {
                const isSelected = item.key === selectedChoice;
                const isRandom = item.key === 'random';
                return [
                  isRandom ? (
                    <View
                      key="__divider"
                      pointerEvents="none"
                      style={[styles.railDivider, { backgroundColor: hairlineColor }]}
                    />
                  ) : null,
                  <Pressable
                    accessibilityLabel={isRandom ? '随机切换底栏样式' : `预览${item.label}`}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: isSelected }}
                    hitSlop={8}
                    key={item.key}
                    onLayout={itemLayoutHandlers[item.key]}
                    onPress={() => selectChoice(item.key)}
                    style={({ pressed }) => [styles.railItem, pressed && styles.actionPressed]}
                  >
                    <Text
                      allowFontScaling={false}
                      numberOfLines={1}
                      style={[
                        styles.railLabel,
                        isSelected && styles.railLabelActive,
                        { color: isSelected ? activeInk : mutedInk },
                      ]}
                    >
                      {item.label}
                    </Text>
                  </Pressable>,
                ];
              })}

              {/* 1.5dp x 14dp sliding ink cursor directly above the hairline baseline */}
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.inkCursor,
                  { backgroundColor: activeInk },
                  cursorAnimatedStyle,
                ]}
              />
            </ScrollView>

            <View
              pointerEvents="none"
              style={[styles.railHairline, { backgroundColor: hairlineColor }]}
            />
          </View>

          {/* In-place live BottomTabBar stage: bottom-anchored overflow slot with 40dp top airspace & zero unread badge */}
          <View pointerEvents="box-none" style={styles.stageClipSlot}>
            <Animated.View pointerEvents="box-none" style={stageAnimatedStyle}>
              <BottomTabBar
                activeTab={previewTab}
                barStyle={stageStyle}
                dampingLevel={draftDamping}
                dominantHex={dominantHex}
                fadeMaskColor={fadeMaskColor}
                onSelectTab={setPreviewTab}
                onUserInteract={handlePreviewUserInteract}
                space={space}
                surfaceTone="transparent"
                visualMode={visualMode}
              />
            </Animated.View>
          </View>
        </Animated.View>
      </View>
    </RootOverlayPortal>
  );
});

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'flex-end',
  },
  dismissArea: {
    flex: 1,
  },
  bottomDockHost: {
    position: 'relative',
    width: '100%',
  },
  mistScrim: {
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
    top: -48,
  },
  actionRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: 10,
    paddingHorizontal: 18,
  },
  actionHit: {
    paddingVertical: 4,
  },
  actionPressed: {
    opacity: 0.55,
  },
  actionText: {
    ...typography.textStyles.caption,
    fontSize: 13.5,
    fontWeight: '400',
    letterSpacing: 0.2,
  },
  actionTextStrong: {
    fontWeight: '600',
  },
  dampingText: {
    ...typography.textStyles.micro,
    fontSize: 12,
    fontWeight: '500',
    letterSpacing: 0.4,
  },
  railHost: {
    position: 'relative',
    width: '100%',
    zIndex: 2,
  },
  railContent: {
    alignItems: 'center',
    flexGrow: 1,
    justifyContent: 'center',
    paddingBottom: 10,
    paddingHorizontal: 16,
    position: 'relative',
  },
  railDivider: {
    height: 11,
    marginHorizontal: 8,
    width: StyleSheet.hairlineWidth,
  },
  railItem: {
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  railLabel: {
    ...typography.textStyles.caption,
    fontSize: 13,
    fontWeight: '400',
    letterSpacing: 0.15,
  },
  railLabelActive: {
    fontWeight: '600',
  },
  inkCursor: {
    bottom: 0,
    height: 1.5,
    left: 0,
    position: 'absolute',
    width: 14,
  },
  railHairline: {
    bottom: 0,
    height: StyleSheet.hairlineWidth,
    left: 14,
    position: 'absolute',
    right: 14,
  },
  stageClipSlot: {
    overflow: 'hidden',
    // 40dp transparent headroom preserves ParabolicDroplet apex & DrawerBookmarks lifted cards without clipping;
    // zIndex: 1 stays cleanly underneath railHost (zIndex: 2) so index rail taps are never intercepted.
    paddingTop: 40,
    marginTop: -22,
    zIndex: 1,
  },
});
