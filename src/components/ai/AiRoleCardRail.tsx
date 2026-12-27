import React, { useMemo, useCallback, memo } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  interpolate,
  Extrapolation,
  type SharedValue,
} from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { registerPersonalSessionCleanup } from '../../services/personalSessionCleanup';
import { LinearGradient } from 'expo-linear-gradient';
import type { PixorySpace } from '../../database';
import type { AiRoleCardRecord } from '../../ai/types';
import { SecureImage } from '../SecureImage';
import { LiquidGlassBezel } from '../LiquidGlassBezel';
import { hexToRgba } from '../../services/imagePaletteService';
import { colors, radius, rhythm, spacing, typography } from '../../design/tokens';

export interface RoleShortcutItem {
  avatarUri: string;
  name: string;
  roleCardId: string;
}

export type RoleShortcut = RoleShortcutItem;

const roleCardCache: Partial<Record<PixorySpace, AiRoleCardRecord[]>> = {};

export function getCachedRoleCards(space: PixorySpace): AiRoleCardRecord[] {
  return roleCardCache[space] ?? [];
}

export function setCachedRoleCards(space: PixorySpace, cards: AiRoleCardRecord[]): void {
  roleCardCache[space] = cards;
}

export function clearCachedRoleCards(space?: PixorySpace): void {
  if (!space) {
    delete roleCardCache.normal;
    delete roleCardCache.personal;
    return;
  }
  delete roleCardCache[space];
}

registerPersonalSessionCleanup('aiRoleCardRailCache', () => clearCachedRoleCards('personal'));

export function buildRoleLibraryShortcuts(roleCards: AiRoleCardRecord[]): RoleShortcutItem[] {
  return roleCards
    .filter((roleCard): roleCard is AiRoleCardRecord & { avatarUri: string } => Boolean(roleCard.avatarUri))
    .map((roleCard) => ({
      avatarUri: roleCard.avatarUri,
      name: roleCard.name,
      roleCardId: roleCard.id,
    }));
}

export interface AiRoleCardRailProps {
  space: PixorySpace;
  roleCards?: AiRoleCardRecord[];
  shortcuts?: RoleShortcutItem[];
  onSelectRole: (roleCardId: string) => void;
  onOpenRoleLibrary?: () => void;
  onCreateRole?: () => void;
  style?: StyleProp<ViewStyle>;
  contentContainerStyle?: StyleProp<ViewStyle>;
  emptyHintText?: string;
  showLibraryButton?: boolean;
  pullProgress?: SharedValue<number>;
  /** Exact calibrated backdrop hex at the role rail's vertical band for seamless right-edge fade. */
  fadeEndColor?: string;
  /** Slightly tighter 44dp avatar density for above-the-fold home lists. */
  compact?: boolean;
}

interface RoleShortcutCardProps {
  index: number;
  totalCount: number;
  pullProgress?: SharedValue<number>;
  role: RoleShortcutItem;
  space: PixorySpace;
  compact?: boolean;
  onSelectRole: (roleCardId: string) => void;
}

const RoleShortcutCard = memo(function RoleShortcutCard({
  index,
  totalCount,
  pullProgress,
  role,
  space,
  compact = false,
  onSelectRole,
}: RoleShortcutCardProps) {
  // 水滴表面张力正弦权值预先计算，避免每一帧在 UI 线程重复进行三角函数求值
  const normalizedPos = totalCount > 1 ? index / (totalCount - 1) : 0.5;
  const sineFactor = Math.sin(normalizedPos * Math.PI);

  const waveAnimatedStyle = useAnimatedStyle(() => {
    if (!pullProgress) return {};
    const p = pullProgress.value;
    // 水滴表面张力波浪落差：下拉中段 (p 从 0 到 0.65) 中间卡片因重力微沉产生正弦弧线，临界吸附 (p 接近 1.0) 抚平归零
    const intensity = interpolate(p, [0, 0.48, 1], [0, 4.5, 0], Extrapolation.CLAMP);
    const waveDip = sineFactor * intensity;
    return {
      transform: [{ translateY: waveDip }],
    };
  }, [pullProgress, sineFactor]);

  const handlePress = useCallback(() => {
    onSelectRole(role.roleCardId);
  }, [onSelectRole, role.roleCardId]);

  const avatarSize = compact ? 44 : 48;
  const itemWidth = compact ? 52 : 54;

  return (
    <Animated.View style={waveAnimatedStyle}>
      <Pressable
        accessibilityLabel={`角色 ${role.name}`}
        accessibilityRole="button"
        android_ripple={null}
        onPress={handlePress}
        style={({ pressed }) => [
          styles.roleShortcut,
          { width: itemWidth },
          pressed && styles.pressed,
        ]}
      >
        <View style={[styles.roleAvatarContainer, { width: avatarSize, height: avatarSize }]}>
          <SecureImage
            contentFit="cover"
            space={space}
            style={[styles.roleAvatarImage, { width: avatarSize, height: avatarSize }]}
            uri={role.avatarUri}
          />
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, { borderRadius: radius.sm, overflow: 'hidden' }]}
          >
            <LiquidGlassBezel contentIntensity="none" radius={radius.sm} />
          </View>
        </View>
        <Text numberOfLines={1} style={[styles.roleName, { maxWidth: itemWidth }]}>
          {role.name}
        </Text>
      </Pressable>
    </Animated.View>
  );
});

/**
 * 角色卡横向滚动轨道 (可复用于长聊首页、伴聊下拉抽屉等)
 * - 紧凑横滑，支持 48x48 液态玻璃头像边框、微质感阴影与单行角色名
 * - 支持水滴表面张力波浪涟漪形变联动 (pullProgress)
 * - 右侧常驻“角色库”快捷按钮
 */
export const AiRoleCardRail = memo(function AiRoleCardRail({
  space,
  roleCards,
  shortcuts,
  onSelectRole,
  onOpenRoleLibrary,
  onCreateRole,
  style,
  contentContainerStyle,
  emptyHintText = '有头像的角色会显示在这里',
  showLibraryButton = true,
  pullProgress,
  fadeEndColor,
  compact = false,
}: AiRoleCardRailProps) {
  const roleShortcuts = useMemo(() => {
    if (shortcuts) return shortcuts;
    if (roleCards) return buildRoleLibraryShortcuts(roleCards);
    return [];
  }, [roleCards, shortcuts]);

  const rightFadeColors = useMemo<[string, string] | null>(() => {
    if (!fadeEndColor || roleShortcuts.length === 0) return null;
    return [hexToRgba(fadeEndColor, 0), fadeEndColor];
  }, [fadeEndColor, roleShortcuts.length]);

  return (
    <View style={[styles.roleRailWrap, style]}>
      <View style={styles.roleRailScrollHost}>
        <ScrollView
          horizontal
          nestedScrollEnabled
          showsHorizontalScrollIndicator={false}
          style={styles.roleRailScroll}
          contentContainerStyle={[
            styles.roleRailContent,
            rightFadeColors && styles.roleRailContentWithFade,
            contentContainerStyle,
          ]}
        >
          {roleShortcuts.length ? (
            roleShortcuts.map((role, idx) => (
              <RoleShortcutCard
                compact={compact}
                index={idx}
                key={role.roleCardId}
                onSelectRole={onSelectRole}
                pullProgress={pullProgress}
                role={role}
                space={space}
                totalCount={roleShortcuts.length}
              />
            ))
          ) : (
            <View style={styles.emptyRailRow}>
              {/* 左侧：黑白质感头像框同形添加按钮 */}
              <Pressable
                accessibilityLabel="添加伴侣角色"
                accessibilityRole="button"
                android_ripple={null}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                onPress={onCreateRole || onOpenRoleLibrary}
                style={({ pressed }) => [styles.addShortcutItem, pressed && styles.pressed]}
              >
                <View style={styles.addAvatarBox}>
                  <Ionicons color={colors.list.inkPrimary} name="add" size={20} />
                  <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                    <LiquidGlassBezel contentIntensity="none" radius={radius.sm} />
                  </View>
                </View>
                <Text style={styles.addShortcutLabel}>添加</Text>
              </Pressable>

              {/* 右侧：独立暖纸专业指引卡片 */}
              <Pressable
                accessibilityLabel="快捷伴聊栏说明"
                accessibilityRole="button"
                android_ripple={null}
                onPress={onOpenRoleLibrary}
                style={({ pressed }) => [styles.guideCard, pressed && styles.pressed]}
              >
                <View style={styles.guideTextWrap}>
                  <Text style={styles.guideTitle}>快捷角色栏</Text>
                  <Text style={styles.guideSubtitle}>轻触左侧添加伴侣角色，一键起笔即聊</Text>
                </View>
                <Ionicons color={colors.list.inkMuted} name="chevron-forward" size={14} style={{ marginLeft: 6 }} />
              </Pressable>
            </View>
          )}
        </ScrollView>
        {rightFadeColors ? (
          <LinearGradient
            colors={rightFadeColors}
            end={{ x: 1, y: 0.5 }}
            pointerEvents="none"
            start={{ x: 0, y: 0.5 }}
            style={styles.rightEdgeFade}
          />
        ) : null}
      </View>
      {showLibraryButton && onOpenRoleLibrary && roleShortcuts.length > 0 ? (
        <Pressable
          accessibilityLabel="打开角色库"
          accessibilityRole="button"
          android_ripple={null}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          onPress={onOpenRoleLibrary}
          style={({ pressed }) => [styles.roleLibraryButton, pressed && styles.pressed]}
        >
          <Ionicons color={colors.list.inkSecondary} name="ellipsis-vertical" size={18} />
        </Pressable>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  roleRailWrap: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[1],
  },
  roleRailScrollHost: {
    flex: 1,
    position: 'relative',
  },
  roleRailScroll: {
    flex: 1,
  },
  roleRailContent: {
    gap: rhythm.inlineGap,
    paddingLeft: spacing[4],
    paddingRight: spacing[2],
  },
  roleRailContentWithFade: {
    paddingRight: spacing[6],
  },
  rightEdgeFade: {
    bottom: 0,
    position: 'absolute',
    right: 0,
    top: 0,
    width: 28,
  },
  roleShortcut: {
    alignItems: 'center',
    gap: rhythm.microGap,
    width: 54,
  },
  roleAvatarContainer: {
    borderRadius: radius.sm,
    backgroundColor: colors.list.paperStamp,
    height: 48,
    width: 48,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.list.borderSubtle,
    ...Platform.select({
      ios: {
        shadowColor: '#000000',
        shadowOpacity: 0.05,
        shadowOffset: { width: 0, height: 2 },
        shadowRadius: 6,
      },
      android: {
        elevation: 0,
      },
    }),
  },
  roleAvatarImage: {
    borderRadius: radius.sm,
    height: 48,
    width: 48,
  },
  roleName: {
    ...typography.textStyles.micro,
    color: colors.list.inkSecondary,
    includeFontPadding: false,
    maxWidth: 54,
    textAlign: 'center',
  },
  emptyRailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingVertical: 2,
  },
  addShortcutItem: {
    alignItems: 'center',
    gap: rhythm.microGap,
    width: 50,
  },
  addAvatarBox: {
    borderRadius: radius.sm,
    backgroundColor: colors.list.paperCard,
    height: 48,
    width: 48,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderWidth: 0.5, // Explicit 0.5dp architectural hairline matching soft-mist surfaces
    borderColor: colors.list.borderMedium,
  },
  addShortcutLabel: {
    ...typography.textStyles.micro,
    fontSize: 10,
    color: colors.list.inkSecondary,
    includeFontPadding: false,
    textAlign: 'center',
    fontWeight: '500',
  },
  guideCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.list.paperCard,
    borderRadius: 12,
    paddingHorizontal: spacing[3],
    paddingVertical: 8,
    borderWidth: 0.5,
    borderColor: colors.list.borderSubtle,
  },
  guideTextWrap: {
    justifyContent: 'center',
  },
  guideTitle: {
    fontFamily: typography.family.sansMedium,
    fontSize: 12,
    fontWeight: '600',
    includeFontPadding: false,
    lineHeight: 16,
    color: colors.list.inkPrimary,
    marginBottom: 2,
  },
  guideSubtitle: {
    fontFamily: typography.family.sans,
    fontSize: 11,
    includeFontPadding: false,
    lineHeight: 15,
    color: colors.list.inkSecondary,
  },
  roleLibraryButton: {
    alignItems: 'center',
    justifyContent: 'center',
    height: 48,
    width: 32,
  },
  pressed: {
    opacity: 0.78,
  },
});
