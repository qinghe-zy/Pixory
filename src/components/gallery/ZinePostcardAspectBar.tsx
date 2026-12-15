import * as Haptics from 'expo-haptics';
import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Line, Rect } from 'react-native-svg';

import { typography } from '../../design/tokens';
import type { PostcardAspectPreset } from '../../utils/postcardBorderRegistry';

const ASPECT_ITEMS: ReadonlyArray<{
  id: PostcardAspectPreset;
  label: string;
  boxW: number;
  boxH: number;
  hasLockClockZone?: boolean;
}> = [
  { id: '3:4', label: '3:4', boxW: 16, boxH: 21 },
  { id: '3:2', label: '3:2', boxW: 23, boxH: 15 },
  { id: '1:1', label: '1:1', boxW: 18, boxH: 18 },
  { id: '9:16', label: '9:16', boxW: 13, boxH: 23, hasLockClockZone: true },
];

export const MiniAspectWireframeIcon = memo(function MiniAspectWireframeIcon({
  aspect,
  color = '#F4F4F2',
}: {
  aspect: PostcardAspectPreset;
  color?: string;
}) {
  const spec = ASPECT_ITEMS.find((i) => i.id === aspect) ?? ASPECT_ITEMS[0];
  const scale = 0.72;
  const w = Math.round(spec.boxW * scale);
  const h = Math.round(spec.boxH * scale);
  return (
    <Svg height={h + 2} viewBox={`0 0 ${w + 2} ${h + 2}`} width={w + 2}>
      <Rect
        fill="none"
        height={h}
        rx={1.5}
        stroke={color}
        strokeWidth={1.15}
        width={w}
        x={1}
        y={1}
      />
      {spec.hasLockClockZone ? (
        <Line
          stroke={color}
          strokeDasharray="1.8 1.5"
          strokeOpacity={0.7}
          strokeWidth={0.8}
          x1={2.5}
          x2={w - 0.5}
          y1={1 + h * 0.24}
          y2={1 + h * 0.24}
        />
      ) : null}
    </Svg>
  );
});

export interface ZinePostcardAspectBarProps {
  visible: boolean;
  activeAspect: PostcardAspectPreset;
  disabled?: boolean;
  onSelectAspect: (aspect: PostcardAspectPreset) => void;
}

/**
 * Compact single-row aspect ratio wireframe strip (~62dp) floating directly above the 4-icon dock.
 * Covers only the 2 dot rows — never obscures the main postcard preview!
 */
export const ZinePostcardAspectBar = memo(function ZinePostcardAspectBar({
  visible,
  activeAspect,
  disabled,
  onSelectAspect,
}: ZinePostcardAspectBarProps) {
  if (!visible) return null;

  return (
    <View style={styles.barShell}>
      {ASPECT_ITEMS.map((item) => {
        const selected = item.id === activeAspect;
        const stroke = selected ? '#F4F4F2' : 'rgba(244, 244, 242, 0.48)';
        return (
          <Pressable
            accessibilityLabel={`画幅比例 ${item.label}`}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            disabled={disabled}
            key={item.id}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              onSelectAspect(item.id);
            }}
            style={({ pressed }) => [
              styles.itemBtn,
              selected && styles.itemBtnActive,
              pressed && styles.pressed,
            ]}
          >
            <View style={styles.wireframeHost}>
              <Svg
                height={item.boxH + 2}
                viewBox={`0 0 ${item.boxW + 2} ${item.boxH + 2}`}
                width={item.boxW + 2}
              >
                <Rect
                  fill={selected ? 'rgba(244, 244, 242, 0.12)' : 'none'}
                  height={item.boxH}
                  rx={2}
                  stroke={stroke}
                  strokeWidth={selected ? 1.4 : 1.1}
                  width={item.boxW}
                  x={1}
                  y={1}
                />
                {item.hasLockClockZone ? (
                  <Line
                    stroke={stroke}
                    strokeDasharray="2 1.8"
                    strokeOpacity={0.75}
                    strokeWidth={0.9}
                    x1={3}
                    x2={item.boxW - 1}
                    y1={1 + item.boxH * 0.24}
                    y2={1 + item.boxH * 0.24}
                  />
                ) : null}
              </Svg>
            </View>
            <Text style={[styles.itemLabel, selected && styles.itemLabelActive]}>{item.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
});

const styles = StyleSheet.create({
  barShell: {
    alignItems: 'center',
    backgroundColor: '#17171B',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 6,
    height: 58,
    justifyContent: 'space-between',
    paddingHorizontal: 8,
    width: 288,
  },
  itemBtn: {
    alignItems: 'center',
    borderColor: 'transparent',
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    gap: 4,
    height: 46,
    justifyContent: 'center',
  },
  itemBtnActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.09)',
    borderColor: 'rgba(255, 255, 255, 0.28)',
  },
  wireframeHost: {
    alignItems: 'center',
    height: 25,
    justifyContent: 'center',
  },
  itemLabel: {
    color: 'rgba(244, 244, 242, 0.56)',
    fontFamily: typography.family.numeric,
    fontSize: 9.5,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    letterSpacing: 0.3,
  },
  itemLabelActive: {
    color: '#F4F4F2',
  },
  pressed: {
    opacity: 0.74,
  },
});
