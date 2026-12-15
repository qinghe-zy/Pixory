import { memo, useMemo, useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS, useSharedValue } from 'react-native-reanimated';

import { colors, radius, spacing, typography } from '../../design/tokens';
import type { ConstellationZone, ConstellationZoneSummary } from '../../utils/constellationLayout';

export interface ConstellationZoneBarProps {
  zoneSummaries: ReadonlyArray<ConstellationZoneSummary>;
  activeZone: ConstellationZone;
  onSelectZone: (zone: ConstellationZone) => void;
  /** Optional upward swipe on any zone pill from S0 dock -> opens S1 directly to that zone. */
  onSwipeUpOpenZone?: (zone: ConstellationZone) => void;
  compact?: boolean;
}

/**
 * Shared darkroom chromatic zone pill bar reused by both the collapsed bottom dock (S0)
 * and the expandable drawer header (S1 / S2). Supports pull-up to open S1 directly.
 */
export const ConstellationZoneBar = memo(function ConstellationZoneBar({
  zoneSummaries,
  activeZone,
  onSelectZone,
  onSwipeUpOpenZone,
  compact = false,
}: ConstellationZoneBarProps) {
  const touchedZoneRef = useRef<ConstellationZone>(activeZone);
  touchedZoneRef.current = activeZone;
  const swipeTriggeredSV = useSharedValue(false);

  const handleTriggerSwipeUp = useMemo(
    () => () => {
      onSwipeUpOpenZone?.(touchedZoneRef.current);
    },
    [onSwipeUpOpenZone],
  );

  const swipeUpGesture = useMemo(() => {
    if (!onSwipeUpOpenZone) {
      return Gesture.Pan().enabled(false);
    }
    return Gesture.Pan()
      .activeOffsetY([-22, 9999])
      .failOffsetX([-20, 20])
      .onBegin(() => {
        'worklet';
        swipeTriggeredSV.value = false;
      })
      .onUpdate((ev) => {
        'worklet';
        if (!swipeTriggeredSV.value && (ev.translationY <= -24 || ev.velocityY <= -500)) {
          swipeTriggeredSV.value = true;
          runOnJS(handleTriggerSwipeUp)();
        }
      })
      .onFinalize(() => {
        'worklet';
        swipeTriggeredSV.value = false;
      });
  }, [handleTriggerSwipeUp, onSwipeUpOpenZone, swipeTriggeredSV]);

  const row = (
    <View style={[styles.zoneBar, compact && styles.zoneBarCompact]}>
      {zoneSummaries.map((item) => {
        const selected = activeZone === item.zone;
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected }}
            key={item.zone}
            onPress={() => onSelectZone(item.zone)}
            onPressIn={() => {
              touchedZoneRef.current = item.zone;
            }}
            style={({ pressed }) => [
              styles.zoneChip,
              selected && styles.zoneChipActive,
              pressed && styles.pressed,
            ]}
          >
            <Text style={[styles.zoneChipLabel, selected && styles.zoneChipLabelActive]}>
              {item.label}
            </Text>
            <Text style={[styles.zoneChipCount, selected && styles.zoneChipCountActive]}>
              {item.count}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );

  if (!onSwipeUpOpenZone) {
    return row;
  }

  return <GestureDetector gesture={swipeUpGesture}>{row}</GestureDetector>;
});

const styles = StyleSheet.create({
  zoneBar: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: spacing[3],
  },
  zoneBarCompact: {
    paddingHorizontal: spacing[3],
  },
  zoneChip: {
    alignItems: 'center',
    backgroundColor: colors.gallery.sheetDarkWell,
    borderColor: colors.gallery.sheetDarkHairline,
    borderRadius: radius.xs,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    flexDirection: 'row',
    gap: 4,
    height: 30,
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  zoneChipActive: {
    backgroundColor: colors.gallery.darkroomInk,
    borderColor: colors.gallery.darkroomInk,
  },
  zoneChipLabel: {
    ...typography.createControlLabelStyle(11),
    color: 'rgba(244, 244, 242, 0.78)',
  },
  zoneChipLabelActive: {
    color: colors.gallery.sheetDarkBg,
  },
  zoneChipCount: {
    color: 'rgba(244, 244, 242, 0.45)',
    fontFamily: typography.family.numeric,
    fontSize: 10,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  zoneChipCountActive: {
    color: 'rgba(18, 18, 20, 0.65)',
  },
  pressed: {
    opacity: 0.72,
  },
});
