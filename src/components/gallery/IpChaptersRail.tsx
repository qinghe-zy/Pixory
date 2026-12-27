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
  totalMaterialCount?: number;
  needsOrganizingCount?: number;
  recentImportCount?: number;
  space: PixorySpace;
  coverBlurRadius?: number;
  onOpenGroup: (groupId: number) => void;
  onLongPressGroup?: (group: GroupListItem) => void;
  onCreateGroup: () => void;
  onOpenAllGroups: () => void;
  onOpenAllImages?: () => void;
  onOpenFavorites?: () => void;
  onOpenRecentImports?: () => void;
  onOpenNeedsOrganizing?: () => void;
}

/**
 * Horizontal editorial chapters rail liberating IP groups from the overflow drawer
 * onto the primary IP monograph canvas with restrained 16:10 framing and monospace indices.
 * When an IP has materials but zero manual groups, renders visually distinct dashed virtual
 * slices (dashed 1dp border with borderRadius > 0, outline icon, secondary muted regular type,
 * zero long-press edit actions, zero English badge clutter).
 */
export const IpChaptersRail = memo(function IpChaptersRail({
  groups,
  totalGroupCount,
  totalMaterialCount = 0,
  needsOrganizingCount = 0,
  recentImportCount = 0,
  space,
  coverBlurRadius,
  onOpenGroup,
  onLongPressGroup,
  onCreateGroup,
  onOpenAllGroups,
  onOpenAllImages,
  onOpenFavorites,
  onOpenRecentImports,
  onOpenNeedsOrganizing,
}: IpChaptersRailProps) {
  const showVirtualSlices = groups.length === 0 && totalGroupCount === 0 && totalMaterialCount > 0;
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

        {showVirtualSlices ? (
          <>
            {onOpenNeedsOrganizing && needsOrganizingCount > 0 ? (
              <Pressable
                accessibilityLabel={`智能切片：待整理，共 ${needsOrganizingCount} 项`}
                accessibilityRole="button"
                onPress={onOpenNeedsOrganizing}
                style={({ pressed }) => [styles.virtualCard, pressed && styles.pressed]}
              >
                <View style={styles.virtualFrame}>
                  <Ionicons color="rgba(255, 255, 255, 0.50)" name="albums-outline" size={15} />
                  <View style={styles.virtualCopyCol}>
                    <Text numberOfLines={1} style={styles.virtualTitle}>待整理</Text>
                    <Text numberOfLines={1} style={styles.virtualMeta}>{needsOrganizingCount} 项未归组</Text>
                  </View>
                </View>
              </Pressable>
            ) : null}
            {onOpenFavorites ? (
              <Pressable
                accessibilityLabel="智能切片：查看本 IP 收藏精选"
                accessibilityRole="button"
                onPress={onOpenFavorites}
                style={({ pressed }) => [styles.virtualCard, pressed && styles.pressed]}
              >
                <View style={styles.virtualFrame}>
                  <Ionicons color="rgba(255, 255, 255, 0.50)" name="star-outline" size={15} />
                  <View style={styles.virtualCopyCol}>
                    <Text numberOfLines={1} style={styles.virtualTitle}>收藏精选</Text>
                    <Text numberOfLines={1} style={styles.virtualMeta}>星标作品</Text>
                  </View>
                </View>
              </Pressable>
            ) : null}
            {onOpenRecentImports && recentImportCount > 0 ? (
              <Pressable
                accessibilityLabel={`智能切片：最近导入，共 ${recentImportCount} 批`}
                accessibilityRole="button"
                onPress={onOpenRecentImports}
                style={({ pressed }) => [styles.virtualCard, pressed && styles.pressed]}
              >
                <View style={styles.virtualFrame}>
                  <Ionicons color="rgba(255, 255, 255, 0.50)" name="time-outline" size={15} />
                  <View style={styles.virtualCopyCol}>
                    <Text numberOfLines={1} style={styles.virtualTitle}>最近导入</Text>
                    <Text numberOfLines={1} style={styles.virtualMeta}>{recentImportCount} 次批次</Text>
                  </View>
                </View>
              </Pressable>
            ) : onOpenAllImages ? (
              <Pressable
                accessibilityLabel={`智能切片：浏览全部 ${totalMaterialCount} 项作品`}
                accessibilityRole="button"
                onPress={onOpenAllImages}
                style={({ pressed }) => [styles.virtualCard, pressed && styles.pressed]}
              >
                <View style={styles.virtualFrame}>
                  <Ionicons color="rgba(255, 255, 255, 0.50)" name="images-outline" size={15} />
                  <View style={styles.virtualCopyCol}>
                    <Text numberOfLines={1} style={styles.virtualTitle}>全部作品</Text>
                    <Text numberOfLines={1} style={styles.virtualMeta}>{totalMaterialCount} 项素材</Text>
                  </View>
                </View>
              </Pressable>
            ) : null}
          </>
        ) : null}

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
  virtualCard: {
    width: 138,
  },
  virtualFrame: {
    aspectRatio: 16 / 10,
    backgroundColor: 'rgba(16, 17, 22, 0.28)',
    borderColor: 'rgba(255, 255, 255, 0.22)',
    // Explicit borderRadius > 0 + borderWidth: 1 ensures Android renders crisp dashed outline
    borderRadius: radius.sm,
    borderStyle: 'dashed',
    borderWidth: 1,
    justifyContent: 'space-between',
    padding: 10,
    width: '100%',
  },
  virtualCopyCol: {
    gap: 2,
  },
  virtualTitle: {
    color: 'rgba(255, 255, 255, 0.72)',
    fontFamily: typography.family.sans,
    fontSize: 12,
  },
  virtualMeta: {
    color: 'rgba(255, 255, 255, 0.44)',
    fontFamily: typography.family.mono,
    fontSize: 9.5,
    fontVariant: ['tabular-nums'],
  },
  pressed: {
    opacity: 0.76,
  },
});
