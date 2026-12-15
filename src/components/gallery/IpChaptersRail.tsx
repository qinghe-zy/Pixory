import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { memo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { GroupListItem, PixorySpace } from '../../database';
import { getGroupTypeLabel } from '../../constants/groups';
import { radius, spacing, typography } from '../../design/tokens';
import { SecureImage } from '../SecureImage';

export interface IpChaptersRailProps {
  groups: readonly GroupListItem[];
  totalGroupCount: number;
  space: PixorySpace;
  coverBlurRadius?: number;
  onOpenGroup: (groupId: number) => void;
  onLongPressGroup?: (group: GroupListItem) => void;
  onCreateGroup: () => void;
  onOpenAllGroups: () => void;
}

/**
 * Horizontal editorial chapters rail liberating IP groups from the overflow drawer
 * onto the primary IP monograph canvas with restrained 16:10 framing and monospace indices.
 */
export const IpChaptersRail = memo(function IpChaptersRail({
  groups,
  totalGroupCount,
  space,
  coverBlurRadius,
  onOpenGroup,
  onLongPressGroup,
  onCreateGroup,
  onOpenAllGroups,
}: IpChaptersRailProps) {
  return (
    <View style={styles.root}>
      <View style={styles.headerRow}>
        <View style={styles.headerTitleGroup}>
          <Text style={styles.sectionTitle}>分组展区</Text>
          <Text style={styles.sectionMono}>
            {String(totalGroupCount).padStart(2, '0')} CHAPTERS
          </Text>
        </View>
        {totalGroupCount > 0 ? (
          <Pressable
            accessibilityLabel="查看全部分组"
            accessibilityRole="button"
            hitSlop={8}
            onPress={onOpenAllGroups}
            style={({ pressed }) => [styles.allButton, pressed && styles.pressed]}
          >
            <Text style={styles.allButtonText}>全部</Text>
            <Ionicons color="rgba(255, 255, 255, 0.72)" name="chevron-forward" size={13} />
          </Pressable>
        ) : null}
      </View>

      <ScrollView
        contentContainerStyle={styles.railContent}
        horizontal
        showsHorizontalScrollIndicator={false}
      >
        {groups.map((group, index) => {
          const itemCount = group.imageCount + group.videoCount;
          return (
            <Pressable
              key={group.id}
              accessibilityLabel={`打开分组 ${group.name}，共 ${itemCount} 项`}
              accessibilityRole="button"
              onLongPress={() => onLongPressGroup?.(group)}
              onPress={() => onOpenGroup(group.id)}
              style={({ pressed }) => [styles.chapterCard, pressed && styles.pressed]}
            >
              <View style={styles.coverFrame}>
                {group.coverThumbnailFileUri ? (
                  <SecureImage
                    blurRadius={coverBlurRadius}
                    contentFit="cover"
                    recyclingKey={`ip-chapter-${space}-${group.id}`}
                    space={space}
                    style={StyleSheet.absoluteFill}
                    uri={group.coverThumbnailFileUri}
                  />
                ) : (
                  <View style={styles.coverFallback}>
                    <Ionicons color="rgba(255, 255, 255, 0.36)" name="albums-outline" size={22} />
                  </View>
                )}
                <LinearGradient
                  colors={['rgba(10, 10, 12, 0.32)', 'rgba(10, 10, 12, 0)', 'rgba(10, 10, 12, 0.62)']}
                  locations={[0, 0.45, 1]}
                  pointerEvents="none"
                  style={StyleSheet.absoluteFill}
                />
                <View pointerEvents="none" style={styles.indexBadge}>
                  <Text style={styles.indexText}>{String(index + 1).padStart(2, '0')}</Text>
                </View>
                <View pointerEvents="none" style={styles.countBadge}>
                  <Text style={styles.countText}>{itemCount}</Text>
                </View>
              </View>

              <View style={styles.metaFooter}>
                <Text numberOfLines={1} style={styles.chapterTitle}>
                  {group.name}
                </Text>
                <Text numberOfLines={1} style={styles.chapterSub}>
                  {getGroupTypeLabel(group.type)}
                </Text>
              </View>
            </Pressable>
          );
        })}

        <Pressable
          accessibilityLabel="新建分组"
          accessibilityRole="button"
          onPress={onCreateGroup}
          style={({ pressed }) => [styles.createCard, pressed && styles.pressed]}
        >
          <View style={styles.createFrame}>
            <Ionicons color="rgba(255, 255, 255, 0.68)" name="add" size={20} />
            <Text style={styles.createText}>新建分组</Text>
          </View>
        </Pressable>
      </ScrollView>
    </View>
  );
});

const styles = StyleSheet.create({
  root: {
    gap: spacing[3],
  },
  headerRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: spacing[4],
  },
  headerTitleGroup: {
    alignItems: 'baseline',
    flexDirection: 'row',
    gap: spacing[2],
  },
  sectionTitle: {
    ...typography.textStyles.bodyStrong,
    color: '#FFFFFF',
    fontSize: 15,
    letterSpacing: 0.2,
  },
  sectionMono: {
    ...typography.textStyles.galleryMono,
    color: 'rgba(255, 255, 255, 0.48)',
    fontSize: 10,
    letterSpacing: 0.8,
  },
  allButton: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 2,
    paddingVertical: 4,
  },
  allButtonText: {
    ...typography.createControlLabelStyle(12),
    color: 'rgba(255, 255, 255, 0.78)',
  },
  railContent: {
    gap: spacing[3],
    paddingHorizontal: spacing[4],
  },
  chapterCard: {
    gap: 7,
    width: 176,
  },
  coverFrame: {
    aspectRatio: 16 / 10,
    backgroundColor: 'rgba(12, 13, 16, 0.42)',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    width: '100%',
  },
  coverFallback: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  indexBadge: {
    left: 8,
    position: 'absolute',
    top: 7,
  },
  indexText: {
    ...typography.textStyles.galleryMono,
    color: 'rgba(255, 255, 255, 0.82)',
    fontSize: 10,
  },
  countBadge: {
    bottom: 7,
    position: 'absolute',
    right: 8,
  },
  countText: {
    ...typography.textStyles.galleryMono,
    color: 'rgba(255, 255, 255, 0.88)',
    fontSize: 10,
  },
  metaFooter: {
    gap: 1,
    paddingHorizontal: 2,
  },
  chapterTitle: {
    color: '#FFFFFF',
    fontFamily: typography.family.sansMedium,
    fontSize: 13,
    lineHeight: 17,
  },
  chapterSub: {
    color: 'rgba(255, 255, 255, 0.56)',
    fontFamily: typography.family.sans,
    fontSize: 11,
    lineHeight: 14,
  },
  createCard: {
    width: 116,
  },
  createFrame: {
    alignItems: 'center',
    aspectRatio: 16 / 10,
    borderColor: 'rgba(255, 255, 255, 0.24)',
    borderRadius: radius.sm,
    borderStyle: 'dashed',
    borderWidth: 1,
    gap: 4,
    justifyContent: 'center',
    width: '100%',
  },
  createText: {
    color: 'rgba(255, 255, 255, 0.72)',
    fontFamily: typography.family.sansMedium,
    fontSize: 11,
  },
  pressed: {
    opacity: 0.76,
  },
});
