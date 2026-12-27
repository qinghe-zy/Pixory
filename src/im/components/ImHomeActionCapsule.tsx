import React, { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  interpolateColor,
  useAnimatedStyle,
  type SharedValue,
} from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';

import {
  ARCHITECTURAL_HAIRLINE_WIDTH,
} from '../../components/EditorialListChrome';
import {
  GlassPillOverlay,
  glassSurfaceColors,
  glassTypographyShadow,
} from '../../components/GlassPillSurface';
import { RoleDeckIcon } from '../../components/icons/GalleryArchitecturalIcons';
import { radius, spacing, typography } from '../../design/tokens';

export interface ImHomeActionCapsuleProps {
  headerTone: SharedValue<number>;
  onCreateRole?: () => void;
  onImportRole?: () => void;
  onOpenRoleLibrary?: () => void;
}

const HOME_SMOKED_GLASS_FILL = 'rgba(20, 24, 34, 0.68)';
const SECOND_FLOOR_GLASS_FILL = 'rgba(255, 255, 255, 0.16)';
const SECOND_FLOOR_GLASS_BORDER = 'rgba(255, 255, 255, 0.24)';

/**
 * Organize-style smoked translucent glass segmented capsule for Companion Chat header
 * (+ 添加 / 导入 / 角色库). Uses rgba(20, 24, 34, 0.68) on light-key soft mist for crisp >6.5:1
 * white label legibility and transitions smoothly into twilight glass when docking on 2nd floor.
 */
export const ImHomeActionCapsule = memo(function ImHomeActionCapsule({
  headerTone,
  onCreateRole,
  onImportRole,
  onOpenRoleLibrary,
}: ImHomeActionCapsuleProps) {
  const capsuleAnimatedStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(
      headerTone.value,
      [0, 1],
      [HOME_SMOKED_GLASS_FILL, SECOND_FLOOR_GLASS_FILL],
    ),
    borderColor: interpolateColor(
      headerTone.value,
      [0, 1],
      [glassSurfaceColors.border, SECOND_FLOOR_GLASS_BORDER],
    ),
  }));

  return (
    <Animated.View style={[styles.capsule, capsuleAnimatedStyle]}>
      <GlassPillOverlay pillRadius={radius.pill} />

      <Pressable
        accessibilityLabel="添加角色"
        accessibilityRole="button"
        hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
        onPress={onCreateRole}
        style={({ pressed }) => [styles.btn, pressed && styles.btnPressed]}
      >
        <View style={styles.iconBox}>
          <Ionicons color={glassSurfaceColors.idleIcon} name="add" size={14} />
        </View>
        <Text style={styles.btnText}>添加</Text>
      </Pressable>

      <View style={styles.divider} />

      <Pressable
        accessibilityLabel="导入角色"
        accessibilityRole="button"
        hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
        onPress={onImportRole}
        style={({ pressed }) => [styles.btn, pressed && styles.btnPressed]}
      >
        <View style={styles.iconBox}>
          <Ionicons color={glassSurfaceColors.idleIcon} name="download-outline" size={13} />
        </View>
        <Text style={styles.btnText}>导入</Text>
      </Pressable>

      <View style={styles.divider} />

      <Pressable
        accessibilityLabel="打开角色库"
        accessibilityRole="button"
        hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
        onPress={onOpenRoleLibrary}
        style={({ pressed }) => [styles.btn, pressed && styles.btnPressed]}
      >
        <View style={styles.iconBox}>
          <RoleDeckIcon color={glassSurfaceColors.idleIcon} size={13} />
        </View>
        <Text style={styles.btnText}>角色库</Text>
      </Pressable>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  capsule: {
    alignItems: 'center',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth * 1.5,
    flexDirection: 'row',
    height: 30,
    overflow: 'hidden',
    paddingHorizontal: spacing[1],
  },
  btn: {
    alignItems: 'center',
    borderRadius: radius.pill,
    flexDirection: 'row',
    height: '100%',
    justifyContent: 'center',
    paddingHorizontal: spacing[2],
  },
  btnPressed: {
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
  },
  iconBox: {
    alignItems: 'center',
    height: 14,
    justifyContent: 'center',
    marginRight: 3, // Sub-4dp optical icon-to-label spacing inside compact 30dp capsule
    width: 14,
  },
  btnText: {
    ...glassTypographyShadow,
    color: glassSurfaceColors.idleText,
    fontFamily: typography.family.sansMedium,
    fontSize: 11,
    fontWeight: '600',
    includeFontPadding: false,
  },
  divider: {
    backgroundColor: glassSurfaceColors.divider,
    height: 11,
    width: ARCHITECTURAL_HAIRLINE_WIDTH,
  },
});
