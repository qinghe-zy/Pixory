import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { getGroupTypeLabel, isUncategorizedGroupType } from '../../constants/groups';
import { colors, radius, spacing, typography } from '../../design/tokens';

export interface EntityBadgeIp {
  id: number;
  name: string;
}

export interface EntityBadgeGroup {
  id: number;
  ipId?: number;
  name: string;
  type?: string | null;
}

export interface EntityBadgeTag {
  id?: number;
  name: string;
}

export interface EntityBadgeStripProps {
  theme?: 'light' | 'dark';
  ip?: EntityBadgeIp | null;
  groups?: EntityBadgeGroup[];
  tags?: EntityBadgeTag[];
  emptyGroupText?: string;
  onPressIp?: (ipId: number) => void;
  onPressGroup?: (groupId: number, ipId?: number) => void;
  onPressTag?: (tag: EntityBadgeTag) => void;
}

/**
 * Clickable entity badge strip for IP, multi-groups (with optional category), and tags.
 * Supports both light detail cards and dark obsidian viewer curation sheets.
 */
export function EntityBadgeStrip({
  theme = 'light',
  ip,
  groups = [],
  tags = [],
  emptyGroupText,
  onPressIp,
  onPressGroup,
  onPressTag,
}: EntityBadgeStripProps) {
  const isDark = theme === 'dark';

  return (
    <View style={styles.wrap}>
      {ip ? (
        <Pressable
          accessibilityLabel={`打开所属 IP：${ip.name}`}
          accessibilityRole={onPressIp ? 'button' : 'text'}
          disabled={!onPressIp}
          hitSlop={8}
          onPress={() => onPressIp?.(ip.id)}
          style={({ pressed }) => [
            styles.chip,
            isDark ? styles.ipChipDark : styles.ipChipLight,
            pressed && onPressIp ? styles.pressed : null,
          ]}
        >
          <Ionicons
            color={isDark ? 'rgba(255, 255, 255, 0.88)' : colors.primary.active}
            name="albums-outline"
            size={12}
          />
          <Text
            numberOfLines={1}
            style={[styles.chipText, isDark ? styles.ipTextDark : styles.ipTextLight]}
          >
            {ip.name}
          </Text>
          {onPressIp ? (
            <Ionicons
              color={isDark ? 'rgba(255, 255, 255, 0.56)' : colors.primary.active}
              name="chevron-forward"
              size={11}
            />
          ) : null}
        </Pressable>
      ) : null}

      {groups.length > 0 ? (
        groups.map((group) => {
          const showCategory = !isUncategorizedGroupType(group.type);
          const label = showCategory
            ? `${group.name} · ${getGroupTypeLabel(group.type)}`
            : group.name;
          return (
            <Pressable
              key={`group-${group.id}`}
              accessibilityLabel={`打开分组：${group.name}`}
              accessibilityRole={onPressGroup ? 'button' : 'text'}
              disabled={!onPressGroup}
              hitSlop={8}
              onPress={() => onPressGroup?.(group.id, group.ipId ?? ip?.id)}
              style={({ pressed }) => [
                styles.chip,
                isDark ? styles.groupChipDark : styles.groupChipLight,
                pressed && onPressGroup ? styles.pressed : null,
              ]}
            >
              <Ionicons
                color={isDark ? 'rgba(255, 255, 255, 0.78)' : colors.text.secondary}
                name="folder-outline"
                size={12}
              />
              <Text
                numberOfLines={1}
                style={[styles.chipText, isDark ? styles.groupTextDark : styles.groupTextLight]}
              >
                {label}
              </Text>
              {onPressGroup ? (
                <Ionicons
                  color={isDark ? 'rgba(255, 255, 255, 0.48)' : colors.text.tertiary}
                  name="chevron-forward"
                  size={11}
                />
              ) : null}
            </Pressable>
          );
        })
      ) : emptyGroupText ? (
        <View style={[styles.chip, isDark ? styles.mutedChipDark : styles.mutedChipLight]}>
          <Text style={[styles.chipText, isDark ? styles.mutedTextDark : styles.mutedTextLight]}>
            {emptyGroupText}
          </Text>
        </View>
      ) : null}

      {tags.map((tag, index) => {
        const tagInteractive = Boolean(onPressTag);
        return (
          <Pressable
            key={tag.id != null ? `tag-${tag.id}` : `tag-name-${tag.name}-${index}`}
            accessibilityLabel={`查看标签：#${tag.name}`}
            accessibilityRole={tagInteractive ? 'button' : 'text'}
            disabled={!tagInteractive}
            hitSlop={8}
            onPress={() => onPressTag?.(tag)}
            style={({ pressed }) => [
              styles.chip,
              isDark ? styles.tagChipDark : styles.tagChipLight,
              pressed && tagInteractive ? styles.pressed : null,
            ]}
          >
            <Text
              numberOfLines={1}
              style={[styles.chipText, isDark ? styles.tagTextDark : styles.tagTextLight]}
            >
              #{tag.name}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[1.5],
  },
  chip: {
    alignItems: 'center',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 4,
    maxWidth: 220,
    minHeight: 28,
    paddingHorizontal: spacing[2],
    paddingVertical: 4,
  },
  chipText: {
    ...typography.textStyles.micro,
    flexShrink: 1,
    fontWeight: '600',
  },
  ipChipLight: {
    backgroundColor: colors.primary.weak,
    borderColor: colors.primary.light,
  },
  ipTextLight: {
    color: colors.primary.active,
  },
  ipChipDark: {
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderColor: 'rgba(255, 255, 255, 0.24)',
  },
  ipTextDark: {
    color: colors.text.inverse,
  },
  groupChipLight: {
    backgroundColor: colors.background.soft,
    borderColor: colors.border.subtle,
  },
  groupTextLight: {
    color: colors.text.title,
  },
  groupChipDark: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderColor: 'rgba(255, 255, 255, 0.16)',
  },
  groupTextDark: {
    color: 'rgba(255, 255, 255, 0.9)',
  },
  tagChipLight: {
    backgroundColor: colors.background.tag,
    borderColor: colors.border.subtle,
  },
  tagTextLight: {
    color: colors.primary.active,
  },
  tagChipDark: {
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  tagTextDark: {
    color: 'rgba(255, 255, 255, 0.84)',
  },
  mutedChipLight: {
    backgroundColor: colors.background.input,
    borderColor: colors.border.divider,
  },
  mutedTextLight: {
    color: colors.text.tertiary,
    fontWeight: '500',
  },
  mutedChipDark: {
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  mutedTextDark: {
    color: 'rgba(255, 255, 255, 0.68)',
    fontWeight: '500',
  },
  pressed: {
    opacity: 0.72,
  },
});
