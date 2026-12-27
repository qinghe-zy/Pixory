import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { colors, spacing, typography } from '../../design/tokens';
import type { JournalAchievementRecord } from '../../services/journalAchievementService';
import type { AboutEditorialPalette } from './AboutArchivalPaper';

interface JournalAchievementRowProps {
  achievement: JournalAchievementRecord;
  isOpen: boolean;
  justStamped?: boolean;
  onPress: () => void;
  onNavigate?: () => void;
  formatDate: (timestamp: number) => string;
  palette?: AboutEditorialPalette;
}

export function JournalAchievementRow({
  achievement,
  isOpen,
  justStamped = false,
  onPress,
  onNavigate,
  formatDate,
  palette,
}: JournalAchievementRowProps) {
  const reducedMotion = useReducedMotion();
  const isRead = achievement.readAt !== null;
  const inkPrimary = palette?.inkPrimary ?? colors.text.primary;
  const inkSecondary = palette?.inkSecondary ?? colors.text.secondary;
  const inkTertiary = palette?.inkTertiary ?? colors.text.tertiary;
  const hairline = palette?.hairline ?? colors.border.subtle;
  const hairlineStrong = palette?.hairlineStrong ?? colors.border.default;
  const cinnabar = palette?.cinnabar ?? colors.list.terracotta;

  // Quiet ink-settle ripple when an unread dot is acknowledged for the first time
  const rippleScaleSV = useSharedValue(1);
  const rippleOpacitySV = useSharedValue(0);
  const playedRippleRef = useRef(false);

  useEffect(() => {
    if (justStamped && !playedRippleRef.current && !reducedMotion) {
      playedRippleRef.current = true;
      rippleScaleSV.value = 1;
      rippleOpacitySV.value = 0.65;
      rippleScaleSV.value = withTiming(2.8, { duration: 360, easing: Easing.out(Easing.cubic) });
      rippleOpacitySV.value = withSequence(
        withTiming(0.42, { duration: 110 }),
        withTiming(0, { duration: 250 }),
      );
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
  }, [justStamped, reducedMotion, rippleOpacitySV, rippleScaleSV]);

  const rippleStyle = useAnimatedStyle(() => ({
    opacity: rippleOpacitySV.value,
    transform: [{ scale: rippleScaleSV.value }],
  }));

  return (
    <View style={[styles.wrap, { borderBottomColor: hairline }]}>
      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          onPress={onPress}
          style={({ pressed }) => [styles.titleCell, pressed && styles.pressed]}
        >
          {/* Minimal, unmistakable status rail: cinnabar ink dot = unread, quiet hairline dot = read */}
          <View style={styles.dotRail}>
            <Animated.View
              pointerEvents="none"
              style={[styles.inkRipple, { borderColor: cinnabar }, rippleStyle]}
            />
            <View
              style={[
                isRead ? styles.readDot : styles.unreadDot,
                { backgroundColor: isRead ? hairlineStrong : cinnabar },
              ]}
            />
          </View>
          <Text
            numberOfLines={1}
            style={[
              styles.title,
              { color: inkPrimary },
              !isRead && styles.titleUnread,
            ]}
          >
            {achievement.title}
          </Text>
        </Pressable>
        <Text style={[styles.achievementRowDate, { color: inkTertiary }]}>
          {formatDate(achievement.occurredAt)}
        </Text>
        <View style={styles.achievementRowAction}>
          {onNavigate ? (
            <Pressable
              accessibilityLabel={`打开${achievement.title}`}
              hitSlop={10}
              onPress={onNavigate}
              style={({ pressed }) => [styles.achievementRowActionButton, pressed && styles.pressed]}
            >
              <Feather color={inkTertiary} name="arrow-right" size={15} />
            </Pressable>
          ) : null}
        </View>
      </View>
      {isOpen ? (
        <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(120)} style={styles.detail}>
          <Text style={[styles.description, { color: inkSecondary }]}>{achievement.description}</Text>
          <Text style={[styles.requirement, { color: inkTertiary }]}>{achievement.requirement}</Text>
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderBottomColor: colors.border.subtle,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: spacing[3],
  },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    minHeight: 28,
  },
  titleCell: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    minWidth: 0,
    paddingRight: spacing[2],
  },
  dotRail: {
    alignItems: 'center',
    height: 14,
    justifyContent: 'center',
    marginRight: spacing[2],
    width: 12,
  },
  unreadDot: {
    borderRadius: 2.75,
    height: 5.5,
    width: 5.5,
  },
  readDot: {
    borderRadius: 1.75,
    height: 3.5,
    width: 3.5,
  },
  inkRipple: {
    borderRadius: 4,
    borderWidth: 1,
    height: 8,
    position: 'absolute',
    width: 8,
  },
  title: {
    ...typography.textStyles.body,
    color: colors.text.primary,
    flexShrink: 1,
  },
  titleUnread: {
    fontWeight: '500',
  },
  achievementRowDate: {
    ...typography.textStyles.micro,
    color: colors.text.tertiary,
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
    width: 86,
  },
  achievementRowAction: {
    alignItems: 'flex-end',
    width: 28,
  },
  achievementRowActionButton: {
    alignItems: 'center',
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
  detail: {
    paddingLeft: 12 + spacing[2],
    paddingRight: 28 + spacing[2],
    paddingTop: spacing[2],
  },
  description: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    lineHeight: 19,
  },
  requirement: {
    ...typography.textStyles.micro,
    color: colors.text.tertiary,
    lineHeight: 16,
    marginTop: spacing[1],
  },
  pressed: {
    opacity: 0.65,
  },
});
