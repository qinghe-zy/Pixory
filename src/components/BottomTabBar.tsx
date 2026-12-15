import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DraggableBadge } from './common/DraggableBadge';
import { colors, typography } from '../design/tokens';
import { hexToRgba } from '../services/imagePaletteService';

export type RootTabKey = 'home' | 'organize' | 'im' | 'ai' | 'me';
export type BottomTabBarSurfaceTone = 'default' | 'transparent';

interface BottomTabBarProps {
  activeTab: RootTabKey;
  onSelectTab: (tab: RootTabKey) => void;
  imUnreadCount?: number;
  onClearAllImUnread?: () => void;
  surfaceTone?: BottomTabBarSurfaceTone;
  /** Bottom mist hex tint for 0% -> 92% vertical fade scrim preventing scrolled text/avatars from clashing with icons. */
  fadeMaskColor?: string;
}

const TAB_ITEMS: Array<{
  key: RootTabKey;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
  { key: 'home', label: '首页', icon: 'home-outline' },
  { key: 'organize', label: '整理', icon: 'albums-outline' },
  { key: 'im', label: '伴聊', icon: 'chatbubbles-outline' },
  { key: 'ai', label: '长聊', icon: 'chatbubble-ellipses-outline' },
  { key: 'me', label: '我的', icon: 'person-outline' },
];

export function BottomTabBar({
  activeTab,
  onSelectTab,
  imUnreadCount,
  onClearAllImUnread,
  surfaceTone = 'default',
  fadeMaskColor,
}: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  const isTransparent = surfaceTone === 'transparent';
  const hasFadeMask = isTransparent && Boolean(fadeMaskColor);

  return (
    <View
      pointerEvents="box-none"
      style={hasFadeMask ? styles.fadeMaskHost : undefined}
    >
      {hasFadeMask && fadeMaskColor ? (
        <LinearGradient
          colors={[
            hexToRgba(fadeMaskColor, 0),
            hexToRgba(fadeMaskColor, 0.72),
            hexToRgba(fadeMaskColor, 0.92),
          ]}
          locations={[0, 0.42, 1]}
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      <View
        pointerEvents="box-none"
        style={[
          styles.wrap,
          isTransparent && styles.wrapTransparent,
          { paddingBottom: Math.max(insets.bottom, 4) },
        ]}
      >
        {isTransparent && !hasFadeMask ? (
          <LinearGradient
            colors={['rgba(255, 255, 255, 0)', 'rgba(255, 255, 255, 0.16)']}
            locations={[0, 1]}
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
          />
        ) : null}
        {TAB_ITEMS.map((item) => {
          const isActive = item.key === activeTab;
          const hasImUnread = item.key === 'im' && typeof imUnreadCount === 'number' && imUnreadCount > 0;
          const inactiveColor = isTransparent ? 'rgba(26, 28, 28, 0.62)' : colors.text.secondary;

          return (
            <Pressable
              accessibilityLabel={item.label}
              accessibilityRole="button"
              accessibilityState={{ selected: isActive }}
              key={item.key}
              onPress={() => onSelectTab(item.key)}
              style={({ pressed }) => [
                styles.item,
                pressed && styles.pressed
              ]}
            >
              <View style={styles.iconBox}>
                <Ionicons
                  color={isActive ? '#000000' : inactiveColor}
                  name={isActive ? item.icon.replace('-outline', '') as keyof typeof Ionicons.glyphMap : item.icon}
                  size={22}
                />
                {hasImUnread && (
                  <DraggableBadge
                    accessibilityLabel={`${imUnreadCount} 条伴聊未读消息，按住拖拽可一键清空全部未读`}
                    count={imUnreadCount}
                    isBottomTab
                    onDismiss={onClearAllImUnread}
                  />
                )}
              </View>
              <Text style={[
                styles.label,
                isTransparent && !isActive ? { color: inactiveColor } : null,
                isActive ? styles.activeLabel : null,
                isActive ? { color: '#000000' } : null
              ]}>
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fadeMaskHost: {
    backgroundColor: 'transparent',
    // Positive 28dp top feather band inside layout bounds avoids Android Animated.View opacity clipping
    paddingTop: 28,
  },
  wrap: {
    backgroundColor: '#ffffff',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(0,0,0,0.08)',
    flexDirection: 'row',
    paddingTop: 6,
  },
  wrapTransparent: {
    backgroundColor: 'transparent',
    borderTopWidth: 0,
  },
  item: {
    alignItems: 'center',
    flex: 1,
    gap: 2,
    justifyContent: 'center',
    paddingBottom: 4,
  },
  iconBox: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBadge: {
    position: 'absolute',
    top: -4,
    right: -10,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#FA5151',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  tabBadgeText: {
    fontSize: 9,
    fontWeight: '700',
    color: '#FFFFFF',
    lineHeight: 11,
  },
  label: {
    ...typography.textStyles.navTab,
    fontSize: 10,
    color: colors.text.secondary,
  },
  activeLabel: {
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.8,
  },
});
