import { Ionicons } from '@expo/vector-icons';
import { memo, useEffect, useId, useMemo } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import Svg, { Defs, Pattern, Rect } from 'react-native-svg';

import { radius } from '../../design/tokens';
import type { ZinePaperFinish } from '../../utils/zineLayoutEngine';
import { ZINE_ALL_PAPER_FINISHES } from '../../utils/zinePaperChromatic';
import { InWindowModal } from '../InWindowModal';
import { ZINE_PAPER_THEMES, type ZinePaperTheme } from './ZinePageRenderer';

export interface ZinePaperPoolPopoverProps {
  visible: boolean;
  /** Empty array when cleared -> no dots selected; user can toggle any subset from 0..10. */
  selectedPool: ReadonlyArray<ZinePaperFinish>;
  /** True only when chromatic mode is currently active so selectedPool reflects live checked dots. */
  isChromaticActive: boolean;
  bottomInset: number;
  /** Screen X center of the bottom chromatic orb for vertical anchoring. */
  anchorCenterX?: number | null;
  theme: ZinePaperTheme;
  onTogglePaper: (finish: ZinePaperFinish) => void;
  onClose: () => void;
}

const POPOVER_PADDING = 10;
const CELL_SIZE = 32;
const CELL_GAP = 8;
const POPOVER_WIDTH = POPOVER_PADDING * 2 + CELL_SIZE * 2 + CELL_GAP;

const POPOVER_SPRING = {
  damping: 19,
  stiffness: 270,
} as const;

/**
 * Minimalist 2-column × 5-row text-free swatch popover anchored directly above the chromatic orb:
 * - Zero labels, zero headers, zero helper captions — pure tactile paper swatches.
 * - Tapping any blank area outside closes the popover immediately without leaking taps through.
 */
export const ZinePaperPoolPopover = memo(function ZinePaperPoolPopover({
  visible,
  selectedPool,
  isChromaticActive,
  bottomInset,
  anchorCenterX,
  theme,
  onTogglePaper,
  onClose,
}: ZinePaperPoolPopoverProps) {
  const { width: screenWidth } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const grainPatternId = `zine-pool-grain-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const enterProgress = useSharedValue(0);

  useEffect(() => {
    if (!visible) {
      cancelAnimation(enterProgress);
      enterProgress.value = 0;
      return;
    }

    if (reducedMotion) {
      enterProgress.value = 1;
      return;
    }

    enterProgress.value = 0;
    enterProgress.value = withSpring(1, POPOVER_SPRING);

    return () => {
      cancelAnimation(enterProgress);
    };
  }, [enterProgress, reducedMotion, visible]);

  const cardAnimStyle = useAnimatedStyle(() => {
    const t = enterProgress.value;
    return {
      opacity: t,
      transform: [
        { translateY: (1 - t) * 8 },
        { scale: 0.92 + 0.08 * t },
      ],
    };
  }, [enterProgress]);

  const selectedSet = useMemo(
    () => (isChromaticActive ? new Set<ZinePaperFinish>(selectedPool) : new Set<ZinePaperFinish>()),
    [isChromaticActive, selectedPool],
  );

  const rows = useMemo(() => {
    const pairs: Array<[ZinePaperFinish, ZinePaperFinish]> = [];
    for (let i = 0; i < ZINE_ALL_PAPER_FINISHES.length; i += 2) {
      const left = ZINE_ALL_PAPER_FINISHES[i];
      const right = ZINE_ALL_PAPER_FINISHES[i + 1];
      if (left && right) {
        pairs.push([left, right]);
      }
    }
    return pairs;
  }, []);

  const computedLeft =
    typeof anchorCenterX === 'number' && Number.isFinite(anchorCenterX)
      ? Math.max(14, Math.min(screenWidth - POPOVER_WIDTH - 14, Math.round(anchorCenterX - POPOVER_WIDTH / 2)))
      : 18;

  return (
    <InWindowModal
      animationType="none"
      onRequestClose={onClose}
      overlayOrder={48}
      transparent
      visible={visible}
    >
      <View style={styles.backdropHost}>
        <Pressable
          accessibilityLabel="收起彩色纸色卡"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />

        <Animated.View
          collapsable={false}
          style={[
            styles.popoverCard,
            {
              backgroundColor: theme.isDark ? '#1D2026' : '#FDFCFA',
              borderColor: theme.isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(23, 22, 20, 0.14)',
              bottom: bottomInset + 58,
              left: computedLeft,
            },
            cardAnimStyle,
          ]}
        >
          {/* Subtle paper grain matching active Zine folio */}
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.grainClip]}>
            <Svg height="100%" width="100%">
              <Defs>
                <Pattern height="8" id={grainPatternId} patternUnits="userSpaceOnUse" width="8">
                  <Rect fill={theme.grainColor} height="1" opacity={theme.grainOpacity * 1.4} width="1" x="1" y="2" />
                  <Rect fill={theme.grainColor} height="1" opacity={theme.grainOpacity} width="1" x="5" y="6" />
                </Pattern>
              </Defs>
              <Rect fill={`url(#${grainPatternId})`} height="100%" width="100%" />
            </Svg>
          </View>

          <View style={styles.gridCol}>
            {rows.map(([leftId, rightId]) => (
              <View key={`${leftId}-${rightId}`} style={styles.gridRow}>
                {[leftId, rightId].map((finishId) => {
                  const spec = ZINE_PAPER_THEMES[finishId];
                  const selected = selectedSet.has(finishId);
                  return (
                    <Pressable
                      accessibilityLabel={spec.label}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: selected }}
                      hitSlop={4}
                      key={finishId}
                      onPress={() => onTogglePaper(finishId)}
                      style={({ pressed }) => [
                        styles.cellBtn,
                        selected && { borderColor: theme.inkPrimary },
                        pressed && styles.pressed,
                      ]}
                    >
                      <View
                        style={[
                          styles.swatchBead,
                          {
                            backgroundColor: spec.swatchBg,
                            borderColor: spec.isDark
                              ? 'rgba(255, 255, 255, 0.22)'
                              : 'rgba(23, 22, 20, 0.16)',
                          },
                        ]}
                      >
                        {selected ? (
                          <Ionicons
                            color={spec.isDark ? '#F4F4F2' : '#171614'}
                            name="checkmark"
                            size={12}
                          />
                        ) : null}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            ))}
          </View>
        </Animated.View>
      </View>
    </InWindowModal>
  );
});

const styles = StyleSheet.create({
  backdropHost: {
    flex: 1,
    position: 'relative',
  },
  popoverCard: {
    borderRadius: radius.sm + 4,
    borderWidth: StyleSheet.hairlineWidth,
    elevation: 12,
    padding: POPOVER_PADDING,
    position: 'absolute',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.18,
    shadowRadius: 16,
    width: POPOVER_WIDTH,
  },
  grainClip: {
    borderRadius: radius.sm + 4,
    overflow: 'hidden',
  },
  gridCol: {
    gap: CELL_GAP,
  },
  gridRow: {
    flexDirection: 'row',
    gap: CELL_GAP,
  },
  cellBtn: {
    alignItems: 'center',
    borderColor: 'transparent',
    borderRadius: 99,
    borderWidth: 1.5,
    height: CELL_SIZE,
    justifyContent: 'center',
    width: CELL_SIZE,
  },
  swatchBead: {
    alignItems: 'center',
    borderRadius: 99,
    borderWidth: StyleSheet.hairlineWidth,
    height: 22,
    justifyContent: 'center',
    width: 22,
  },
  pressed: {
    opacity: 0.68,
  },
});
