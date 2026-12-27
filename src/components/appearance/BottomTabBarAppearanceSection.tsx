import * as Haptics from 'expo-haptics';
import { memo, useCallback, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import type {
  BottomTabBarConcreteStyleMode,
  BottomTabBarDampingLevel,
  PixorySpace,
} from '../../database';
import { colors, radius, spacing, typography } from '../../design/tokens';
import { useBottomTabBarStylePreference } from '../../services/aiChatPreferences';
import type { RootTabKey } from '../BottomTabBar';
import {
  BOTTOM_TAB_BAR_DAMPING_CATALOG,
  BOTTOM_TAB_BAR_STYLE_CATALOG,
} from '../tabBar/tabBarShared';
import {
  BottomTabBarLivePreviewStrip,
  BottomTabBarMiniSkeletonPreview,
} from './BottomTabBarSkeletonPreviews';

export interface BottomTabBarAppearanceSectionProps {
  space: PixorySpace;
}

const STYLE_ROWS: ReadonlyArray<
  readonly [
    (typeof BOTTOM_TAB_BAR_STYLE_CATALOG)[number],
    (typeof BOTTOM_TAB_BAR_STYLE_CATALOG)[number],
  ]
> = [
  [BOTTOM_TAB_BAR_STYLE_CATALOG[0], BOTTOM_TAB_BAR_STYLE_CATALOG[1]],
  [BOTTOM_TAB_BAR_STYLE_CATALOG[2], BOTTOM_TAB_BAR_STYLE_CATALOG[3]],
  [BOTTOM_TAB_BAR_STYLE_CATALOG[4], BOTTOM_TAB_BAR_STYLE_CATALOG[5]],
];

/**
 * Native-grade Bottom Tab Bar appearance section:
 * - 1 restrained live preview strip at top
 * - 3x2 symmetrical selector tiles matching AppearanceSettingsScreen native chrome
 * - 1 understated native Switch row at bottom for cold-start / cross-day auto rotation
 */
export const BottomTabBarAppearanceSection = memo(function BottomTabBarAppearanceSection({
  space,
}: BottomTabBarAppearanceSectionProps) {
  const {
    styleMode,
    resolvedStyle,
    autoRandomEnabled,
    dampingLevel,
    setStyleMode,
    setAutoRandomEnabled,
    setDampingLevel,
    rerollRandomStyle,
  } = useBottomTabBarStylePreference(space);

  const [previewTab, setPreviewTab] = useState<RootTabKey>('home');

  const handleSelectStyle = useCallback(
    (key: BottomTabBarConcreteStyleMode) => {
      void Haptics.selectionAsync().catch(() => {});
      setStyleMode(key);
    },
    [setStyleMode],
  );

  const handleToggleAutoRandom = useCallback(
    (next: boolean) => {
      void Haptics.selectionAsync().catch(() => {});
      setAutoRandomEnabled(next);
    },
    [setAutoRandomEnabled],
  );

  const handleSelectDamping = useCallback(
    (level: BottomTabBarDampingLevel) => {
      void Haptics.selectionAsync().catch(() => {});
      setDampingLevel(level);
    },
    [setDampingLevel],
  );

  const handleReroll = useCallback(() => {
    void Haptics.selectionAsync().catch(() => {});
    rerollRandomStyle();
  }, [rerollRandomStyle]);

  const highlightedKey = autoRandomEnabled ? resolvedStyle : styleMode;

  return (
    <View style={styles.sectionRoot}>
      <Text style={styles.sectionHeader}>底部导航栏样式</Text>

      <BottomTabBarLivePreviewStrip
        activeTab={previewTab}
        autoRandomEnabled={autoRandomEnabled}
        dampingLevel={dampingLevel}
        onRerollRandom={handleReroll}
        onSelectTab={setPreviewTab}
        resolvedStyle={resolvedStyle}
        space={space}
      />

      <View style={styles.gridWrap}>
        {STYLE_ROWS.map((pair, rowIdx) => (
          <View key={`bar_row_${rowIdx}`} style={styles.selectorRow}>
            {pair.map((item) => {
              const selected = item.key === highlightedKey;
              return (
                <Pressable
                  accessibilityLabel={`底部导航栏${item.title}`}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  key={item.key}
                  onPress={() => handleSelectStyle(item.key)}
                  style={[
                    styles.selectorTile,
                    selected ? styles.selectorTileActive : styles.selectorTileInactive,
                  ]}
                >
                  <BottomTabBarMiniSkeletonPreview animated={selected} styleKey={item.key} />
                  <View style={styles.tileFooter}>
                    <View style={styles.tileHeaderRow}>
                      <Text numberOfLines={1} style={styles.tileTitle}>
                        {item.title}
                      </Text>
                      <View
                        style={[
                          styles.radioCircle,
                          selected && styles.radioCircleActive,
                        ]}
                      >
                        {selected ? <View style={styles.radioDot} /> : null}
                      </View>
                    </View>
                    <Text numberOfLines={1} style={styles.tileSubtitle}>
                      {item.subtitle}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>

      {/* Understated native Switch row for cold-start / cross-day space-switch rotation */}
      <View style={styles.switchCard}>
        <View style={styles.switchTextCol}>
          <Text style={styles.switchTitle}>自动轮换风格</Text>
          <Text style={styles.switchSubtitle}>冷启动与跨日切空间时自动换一款</Text>
        </View>
        <Switch
          accessibilityLabel="自动轮换底部导航栏风格"
          onValueChange={handleToggleAutoRandom}
          thumbColor="#FFFFFF"
          trackColor={{ false: '#D4D4D8', true: colors.text.primary }}
          value={autoRandomEnabled}
        />
      </View>

      {/* Clean hairline segmented selector for horizontal free-glide sensitivity (容易 / 适中 / 克制 / 关闭) */}
      <View style={styles.dampingRow}>
        <Text style={styles.switchTitle}>自由滑动</Text>
        <View accessibilityRole="radiogroup" style={styles.dampingSegmentBar}>
          {BOTTOM_TAB_BAR_DAMPING_CATALOG.map((item) => {
            const active = item.key === dampingLevel;
            return (
              <Pressable
                accessibilityLabel={`自由滑动${item.label}`}
                accessibilityRole="radio"
                accessibilityState={{ checked: active }}
                hitSlop={6}
                key={item.key}
                onPress={() => handleSelectDamping(item.key)}
                style={styles.dampingOption}
              >
                <Text
                  allowFontScaling={false}
                  style={[
                    styles.dampingOptionText,
                    active ? styles.dampingOptionTextActive : styles.dampingOptionTextInactive,
                  ]}
                >
                  {item.label}
                </Text>
                {active ? <View style={styles.dampingActiveUnderline} /> : null}
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  sectionRoot: {
    gap: 10,
  },
  sectionHeader: {
    color: '#17191C',
    fontFamily: typography.family.sansMedium,
    fontSize: 16,
    fontWeight: '600',
    includeFontPadding: false,
    letterSpacing: -0.25,
    lineHeight: 22,
    paddingHorizontal: spacing[4],
  },
  gridWrap: {
    gap: 10,
  },
  selectorRow: {
    flexDirection: 'row',
    gap: 10,
    marginHorizontal: spacing[4],
  },
  selectorTile: {
    backgroundColor: '#FCFBF8',
    borderRadius: radius.md,
    flex: 1,
    gap: spacing[2],
    padding: spacing[2],
  },
  selectorTileActive: {
    borderColor: colors.text.primary,
    borderWidth: 2,
  },
  selectorTileInactive: {
    borderColor: colors.border.subtle,
    borderWidth: 1,
  },
  tileFooter: {
    gap: 3,
    paddingHorizontal: 2,
  },
  tileHeaderRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4,
    justifyContent: 'space-between',
  },
  tileTitle: {
    ...typography.textStyles.caption,
    color: colors.text.primary,
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
  },
  tileSubtitle: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
  },
  radioCircle: {
    alignItems: 'center',
    borderColor: colors.border.strong,
    borderRadius: radius.pill,
    borderWidth: 1.5,
    height: spacing[4],
    justifyContent: 'center',
    width: spacing[4],
  },
  radioCircleActive: {
    borderColor: colors.text.primary,
  },
  radioDot: {
    backgroundColor: colors.text.primary,
    borderRadius: radius.pill,
    height: spacing[2],
    width: spacing[2],
  },
  switchCard: {
    alignItems: 'center',
    backgroundColor: '#FCFBF8',
    borderColor: colors.list.borderSubtle,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginHorizontal: spacing[4],
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[3],
    gap: spacing[3],
  },
  switchTextCol: {
    flex: 1,
    gap: 2,
  },
  switchTitle: {
    ...typography.textStyles.caption,
    color: colors.text.primary,
    fontSize: 13.5,
    fontWeight: '600',
  },
  switchSubtitle: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
  },
  dampingRow: {
    alignItems: 'center',
    backgroundColor: '#FCFBF8',
    borderColor: colors.list.borderSubtle,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginHorizontal: spacing[4],
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[3],
    gap: spacing[3],
  },
  dampingSegmentBar: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 18,
  },
  dampingOption: {
    alignItems: 'center',
    paddingVertical: 4,
    position: 'relative',
  },
  dampingOptionText: {
    ...typography.textStyles.caption,
    fontSize: 13,
  },
  dampingOptionTextActive: {
    color: colors.text.primary,
    fontWeight: '600',
  },
  dampingOptionTextInactive: {
    color: colors.text.secondary,
    fontWeight: '400',
    opacity: 0.65,
  },
  dampingActiveUnderline: {
    backgroundColor: colors.text.primary,
    bottom: 0,
    height: 1.5,
    position: 'absolute',
    width: 14,
  },
});
