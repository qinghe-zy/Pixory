import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';

import { colors, spacing, typography } from '../../design/tokens';
import type { JournalAchievementCategoryView, JournalAchievementRecord } from '../../services/journalAchievementService';
import type { AboutEditorialPalette } from './AboutArchivalPaper';
import { isAchievementNavigable } from './aboutJournalHelpers';
import { JournalAchievementRow } from './JournalAchievementRow';

interface JournalAchievementChapterProps {
  category: JournalAchievementCategoryView;
  expanded: boolean;
  openAchievementId: string | null;
  justStampedId?: string | null;
  onToggle: () => void;
  onOpenAchievement: (achievement: JournalAchievementRecord) => void;
  onNavigate: (achievement: JournalAchievementRecord) => void;
  formatDate: (timestamp: number) => string;
  palette?: AboutEditorialPalette;
}

export function JournalAchievementChapter({
  category,
  expanded,
  openAchievementId,
  justStampedId = null,
  onToggle,
  onOpenAchievement,
  onNavigate,
  formatDate,
  palette,
}: JournalAchievementChapterProps) {
  const handleToggle = () => {
    void Haptics.selectionAsync().catch(() => {});
    onToggle();
  };

  const inkTitle = palette?.inkTitle ?? colors.text.title;
  const inkTertiary = palette?.inkTertiary ?? colors.text.tertiary;
  const cinnabar = palette?.cinnabar ?? colors.list.terracotta;

  return (
    <View style={styles.chapter}>
      <Pressable
        accessibilityRole="button"
        onPress={handleToggle}
        style={({ pressed }) => [styles.header, pressed && styles.pressed]}
      >
        <View style={styles.heading}>
          {category.hasUnread ? (
            <View style={[styles.unreadDot, { backgroundColor: cinnabar }]} />
          ) : null}
          <Text style={[styles.title, { color: inkTitle }]}>{category.title}</Text>
          <Text style={[styles.count, { color: inkTertiary }]}>{category.achievements.length}</Text>
        </View>
        <Feather color={inkTertiary} name={expanded ? 'chevron-up' : 'chevron-down'} size={16} />
      </Pressable>
      {expanded ? (
        <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(120)} style={styles.rows}>
          {category.achievements.map((achievement) => (
            <JournalAchievementRow
              achievement={achievement}
              formatDate={formatDate}
              isOpen={openAchievementId === achievement.achievementId}
              justStamped={justStampedId === achievement.achievementId}
              key={achievement.achievementId}
              onNavigate={
                isAchievementNavigable(achievement)
                  ? () => onNavigate(achievement)
                  : undefined
              }
              onPress={() => onOpenAchievement(achievement)}
              palette={palette}
            />
          ))}
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  chapter: {
    marginBottom: spacing[4],
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 38,
    paddingVertical: spacing[2],
  },
  heading: {
    alignItems: 'center',
    flexDirection: 'row',
  },
  unreadDot: {
    borderRadius: 2.5,
    height: 5,
    marginRight: spacing[2],
    width: 5,
  },
  title: {
    ...typography.textStyles.sectionTitle,
    fontFamily: typography.family.serif,
  },
  count: {
    ...typography.textStyles.micro,
    fontVariant: ['tabular-nums'],
    marginLeft: spacing[2],
  },
  rows: {
    paddingLeft: spacing[1],
  },
  pressed: {
    opacity: 0.7,
  },
});
