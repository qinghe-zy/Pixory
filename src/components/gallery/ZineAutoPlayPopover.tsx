import { memo, useEffect, useId, useRef } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import Svg, { Defs, Pattern, Rect } from 'react-native-svg';

import { radius, spacing, typography } from '../../design/tokens';
import {
  ZINE_AUTOPLAY_INTERVALS,
  type ZineAutoPlayIntervalSec,
} from '../../utils/zineAutoPlay';
import { InWindowModal } from '../InWindowModal';
import type { ZinePaperTheme } from './ZinePageRenderer';

export interface ZineAutoPlayPopoverProps {
  visible: boolean;
  activeSeconds: ZineAutoPlayIntervalSec;
  bottomInset: number;
  /** Screen X center of the timer button for direct vertical anchoring. */
  anchorCenterX?: number | null;
  theme: ZinePaperTheme;
  onSelectInterval: (seconds: ZineAutoPlayIntervalSec) => void;
  onClose: () => void;
}

const POPOVER_WIDTH = 212;

const POPOVER_SPRING = {
  damping: 18,
  stiffness: 260,
} as const;

/**
 * Paper-matched interval selector anchored above the Zine bottom timer icon.
 * Follows the active Zine paper finish rather than darkroom chrome so the folio feels tactile.
 */
export const ZineAutoPlayPopover = memo(function ZineAutoPlayPopover({
  visible,
  activeSeconds,
  bottomInset,
  anchorCenterX,
  theme,
  onSelectInterval,
  onClose,
}: ZineAutoPlayPopoverProps) {
  const { width: screenWidth } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const grainPatternId = `zine-autoplay-grain-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const enterProgress = useSharedValue(0);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!visible) {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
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

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, []);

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

  const handleSelect = (seconds: ZineAutoPlayIntervalSec) => {
    onSelectInterval(seconds);
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
    }
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      onClose();
    }, 120);
  };

  const computedLeft =
    typeof anchorCenterX === 'number' && Number.isFinite(anchorCenterX)
      ? Math.max(16, Math.min(screenWidth - POPOVER_WIDTH - 16, Math.round(anchorCenterX - POPOVER_WIDTH / 2)))
      : Math.round((screenWidth - POPOVER_WIDTH) / 2);

  return (
    <InWindowModal
      animationType="none"
      onRequestClose={onClose}
      overlayOrder={48}
      transparent
      visible={visible}
    >
      <View style={styles.backdropHost}>
        <Pressable accessibilityLabel="收起自动翻页间隔选择" onPress={onClose} style={StyleSheet.absoluteFill} />

        <Animated.View
          collapsable={false}
          style={[
            styles.popoverCard,
            {
              backgroundColor: theme.bg,
              borderColor: theme.hairline,
              bottom: bottomInset + 60,
              left: computedLeft,
            },
            cardAnimStyle,
          ]}
        >
          {/* Subtle paper grain matched to active Zine finish */}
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

          <Text style={[styles.headerMono, { color: theme.inkMuted }]}>AUTO TURN · INTERVAL</Text>

          <View style={[styles.segmentedTrack, { borderColor: theme.hairline }]}>
            {ZINE_AUTOPLAY_INTERVALS.map((seconds, idx) => {
              const selected = seconds === activeSeconds;
              return (
                <Pressable
                  accessibilityLabel={`每 ${seconds} 秒自动翻页`}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  key={seconds}
                  onPress={() => handleSelect(seconds)}
                  style={({ pressed }) => [
                    styles.slotBtn,
                    idx > 0 && { borderLeftColor: theme.hairline, borderLeftWidth: StyleSheet.hairlineWidth },
                    selected && { backgroundColor: theme.inkPrimary },
                    pressed && !selected && styles.slotPressed,
                  ]}
                >
                  <Text
                    style={[
                      styles.slotMonoText,
                      { color: selected ? theme.bg : theme.inkPrimary },
                    ]}
                  >
                    {seconds}s
                  </Text>
                </Pressable>
              );
            })}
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
    borderRadius: radius.sm + 2,
    borderWidth: StyleSheet.hairlineWidth,
    elevation: 8,
    gap: spacing[2],
    paddingHorizontal: spacing[3],
    paddingVertical: 10,
    position: 'absolute',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.16,
    shadowRadius: 14,
    width: POPOVER_WIDTH,
  },
  grainClip: {
    borderRadius: radius.sm + 2,
    overflow: 'hidden',
  },
  headerMono: {
    fontFamily: typography.family.numeric,
    fontSize: 9.5,
    fontVariant: ['tabular-nums'],
    letterSpacing: 1.0,
  },
  segmentedTrack: {
    borderRadius: radius.xs,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    overflow: 'hidden',
  },
  slotBtn: {
    alignItems: 'center',
    flex: 1,
    height: 32,
    justifyContent: 'center',
  },
  slotPressed: {
    opacity: 0.65,
  },
  slotMonoText: {
    fontFamily: typography.family.numericBold,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
});
