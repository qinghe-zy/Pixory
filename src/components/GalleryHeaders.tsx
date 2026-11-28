import { memo, type ReactNode } from 'react';
import { Platform, Pressable, StatusBar, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { BlurView } from 'expo-blur';
import { Svg, Path } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { PixorySpace } from '../database';
import { colors, layout } from '../design/tokens';
export { useCompactHeaderAnimation } from '../hooks/useCompactHeaderAnimation';

export const FilterIcon = memo(function FilterIcon({ color = "#4B5563" }: { color?: string }) {
  return (
    <Svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" color={color}>
      <Path d="M10.5 6h9.75M10.5 6a1.5 1.5 0 1 1-3 0m3 0a1.5 1.5 0 1 0-3 0M3.75 6H7.5m3 12h9.75m-9.75 0a1.5 1.5 0 0 1-3 0m3 0a1.5 1.5 0 0 0-3 0m-3.75 0H7.5m9-6h3.75m-3.75 0a1.5 1.5 0 0 1-3 0m3 0a1.5 1.5 0 0 0-3 0m-9.75 0h9.75" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
});

/**
 * Opaque-tinted status bar shield preventing scrolled gallery content from overlapping
 * Android time/battery icons beneath translucent edge-to-edge headers.
 */
export const GalleryStatusBarShield = memo(function GalleryStatusBarShield() {
  const { top: insetsTop } = useSafeAreaInsets();
  const statusBarHeight = Platform.OS === 'android'
    ? Math.max(StatusBar.currentHeight ?? 0, insetsTop)
    : insetsTop;
  if (statusBarHeight <= 0) {
    return null;
  }
  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        height: statusBarHeight,
        backgroundColor: 'rgba(250, 250, 250, 0.96)',
        zIndex: 9,
      }}
    />
  );
});

interface CompactHeaderProps {
  title: string;
  count?: number;
  space?: PixorySpace;
  onBack?: () => void;
  rightActions?: ReactNode;
  animatedStyle?: any;
  animatedProps?: any;
  staticMode?: boolean; // If true, don't use absolute positioning (for 1-line layouts without hero)
  leftActions?: ReactNode;
  centerSlot?: ReactNode;
}

export const GalleryCompactHeader = memo(function GalleryCompactHeader({ title, count, onBack, leftActions, centerSlot, rightActions, animatedStyle, animatedProps, staticMode }: CompactHeaderProps) {
  const { top: insetsTop } = useSafeAreaInsets();
  const statusBarHeight = Platform.OS === 'android'
    ? Math.max(StatusBar.currentHeight ?? 0, insetsTop)
    : insetsTop;
  const surfaceBg = staticMode
    ? '#FAFAFA'
    : Platform.OS === 'ios'
      ? 'rgba(250, 250, 250, 0.86)'
      : '#FAFAFA';

  const content = (
    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, backgroundColor: surfaceBg, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Platform.OS === 'ios' ? 'rgba(0,0,0,0.06)' : 'rgba(15,17,21,0.08)' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, overflow: 'hidden', flex: 1, minWidth: 0, marginRight: 8 }}>
        {onBack && (
          <Pressable accessibilityLabel="返回" accessibilityRole="button" hitSlop={8} onPress={onBack} style={({ pressed }) => [{ height: 32, width: 28, alignItems: 'center', justifyContent: 'center', marginLeft: -6, flexShrink: 0 }, pressed && { opacity: 0.6 }]}>
            <Ionicons name="chevron-back" size={22} color="#111827" />
          </Pressable>
        )}
        {leftActions}
        {centerSlot ? centerSlot : (
          !!title && (
            <Text style={{ fontSize: 14, fontWeight: '600', color: '#111827', letterSpacing: -0.2, flexShrink: 1 }} numberOfLines={1}>
              {title}
            </Text>
          )
        )}
        {count !== undefined && (
          <View style={{ backgroundColor: '#F3F4F6', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 999, flexShrink: 0 }}>
            <Text style={{ fontSize: 10, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', fontWeight: '500', color: '#4B5563', lineHeight: 12 }}>
              {count}
            </Text>
          </View>
        )}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 }}>
        {rightActions}
      </View>
    </View>
  );

  if (staticMode) {
    return (
      <View style={{ paddingTop: statusBarHeight, height: statusBarHeight + 48, backgroundColor: '#FAFAFA', zIndex: 10 }}>
        {content}
      </View>
    );
  }

  return (
    <Animated.View style={[
      { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 10, paddingTop: statusBarHeight, height: statusBarHeight + 48, overflow: 'hidden', elevation: Platform.OS === 'android' ? 2 : 0 },
      animatedStyle
    ]} animatedProps={animatedProps} pointerEvents={animatedProps ? undefined : "box-none"}>
      {Platform.OS === 'ios' ? (
        <BlurView intensity={75} style={StyleSheet.absoluteFill} tint="light" />
      ) : null}
      <View style={{ position: 'absolute', top: 0, left: 0, right: 0, height: statusBarHeight, backgroundColor: surfaceBg }} />
      {content}
    </Animated.View>
  );
});

interface NormalHeaderProps {
  title: string;
  count?: number;
  countUnit?: string;
  onBack?: () => void;
  animatedStyle?: any;
  animatedProps?: any;
  topLeftActions?: ReactNode;
  topRightActions?: ReactNode;
  middleContent?: ReactNode; // e.g. filter chips
  bottomContent?: ReactNode; // e.g. sort, density, select
}

export const GalleryNormalHeader = memo(function GalleryNormalHeader({ title, count, countUnit = '张素材', onBack, animatedStyle, animatedProps, topLeftActions, topRightActions, middleContent, bottomContent }: NormalHeaderProps) {
  const { top: insetsTop } = useSafeAreaInsets();
  const statusBarHeight = Platform.OS === 'android'
    ? Math.max(StatusBar.currentHeight ?? 0, insetsTop)
    : insetsTop;
  
  return (
    <Animated.View animatedProps={animatedProps} style={[{ paddingTop: statusBarHeight + 12, paddingBottom: 10, paddingHorizontal: layout.pagePaddingHorizontal, backgroundColor: '#FAFAFA' }, animatedStyle]}>
      {/* Row 1: Title and Actions */}
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 0, paddingRight: 8 }}>
          {onBack && (
            <Pressable
              accessibilityLabel="返回"
              accessibilityRole="button"
              hitSlop={8}
              onPress={onBack}
              style={({ pressed }) => [{ height: 32, width: 28, alignItems: 'center', justifyContent: 'center', marginLeft: -6, flexShrink: 0 }, pressed && { opacity: 0.6 }]}
            >
              <Ionicons name="chevron-back" size={24} color="#111827" />
            </Pressable>
          )}
          {!!title && (
            <Text style={{ fontFamily: Platform.OS === 'ios' ? 'PingFang SC' : 'sans-serif', fontSize: 24, fontWeight: 'bold', letterSpacing: -0.5, color: '#111827', flexShrink: 1 }} numberOfLines={1}>
              {title}
            </Text>
          )}
          {topLeftActions}
          {count !== undefined && (
            <Text style={{ fontFamily: Platform.OS === 'ios' ? 'PingFang SC' : 'sans-serif', fontSize: 12, fontWeight: '500', color: colors.text.secondary, flexShrink: 0 }}>
              {count} {countUnit}
            </Text>
          )}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          {topRightActions}
        </View>
      </View>

      {/* Row 2: Middle Content (Filters) */}
      {middleContent && (
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 12 }}>
          {middleContent}
        </View>
      )}

      {/* Row 3: Bottom Content (Sort & Density) */}
      {bottomContent && (
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 10, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(0,0,0,0.06)' }}>
          {bottomContent}
        </View>
      )}
    </Animated.View>
  );
});

export const galleryHeaderStyles = StyleSheet.create({
  filterButton: {
    height: 28,
    width: 28,
    borderRadius: 999,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  advancedFilterButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 28,
    paddingHorizontal: 10,
    backgroundColor: '#F3F4F6',
    borderRadius: 999,
  },
  advancedFilterText: {
    fontSize: 12,
    fontWeight: '500',
    color: '#4B5563',
  },
  secondaryPillButton: {
    height: 28,
    paddingHorizontal: 10,
    borderRadius: 999,
    backgroundColor: '#F3F4F6',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  secondaryPillText: {
    fontSize: 11,
    fontWeight: '500',
    color: '#111827',
  },
  dangerPillButton: {
    height: 28,
    paddingHorizontal: 10,
    borderRadius: 999,
    backgroundColor: '#FEE2E2',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  dangerPillText: {
    fontSize: 11,
    fontWeight: '500',
    color: '#B91C1C',
  },
});

