import { Ionicons } from '@expo/vector-icons';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { DEFAULT_GROUP_TYPE } from '../../constants/groups';
import { FilterOptionChip, FilterOptionRow } from '../AssetFilterDrawer';
import type {
  GroupWithIpNameRecord,
  IpRecord,
  TagMatchMode,
  TagUsageItem,
} from '../../database';
import { colors, radius, rhythm, spacing, typography } from '../../design/tokens';
import {
  composeGroupCategoryCatalog,
  computeSmartCompletions,
  type CompletionCandidate,
} from '../../taxonomy';

export interface CrossIpFilterSectionsProps {
  visible?: boolean;
  ips?: readonly IpRecord[];
  selectedIpIds?: readonly number[];
  onToggleIp?: (ipId: number) => void;
  showIpSection?: boolean;

  categories?: readonly { type: string; groupCount: number }[];
  selectedGroupTypes?: readonly string[];
  onToggleGroupType?: (groupType: string) => void;
  showCategorySection?: boolean;

  groups?: readonly GroupWithIpNameRecord[];
  selectedGroupIds?: readonly number[];
  onToggleGroup?: (groupId: number) => void;
  showGroupSection?: boolean;
  showIpNameOnGroups?: boolean;

  tags?: readonly TagUsageItem[];
  selectedTagIds?: readonly number[];
  onToggleTag?: (tagId: number) => void;
  tagMatchMode?: TagMatchMode;
  onChangeTagMatchMode?: (mode: TagMatchMode) => void;
  showTagSection?: boolean;
  tagSectionTitle?: string;

  loading?: boolean;
  errorMessage?: string | null;
  onRetry?: () => void;
}

/**
 * Unified IP -> Group (with IP name label) -> Group Category -> Tag (with AND/OR mode toggle)
 * filter sections shared across TagResult, Favorites, AllImages, GroupImages, and GlobalAssetWorkspace.
 */
export function CrossIpFilterSections({
  visible = true,
  ips = [],
  selectedIpIds = [],
  onToggleIp,
  showIpSection = true,
  categories = [],
  selectedGroupTypes = [],
  onToggleGroupType,
  showCategorySection = false,
  groups = [],
  selectedGroupIds = [],
  onToggleGroup,
  showGroupSection = true,
  showIpNameOnGroups = true,
  tags = [],
  selectedTagIds = [],
  onToggleTag,
  tagMatchMode = 'all',
  onChangeTagMatchMode,
  showTagSection = true,
  tagSectionTitle = '标签 · 多选',
  loading = false,
  errorMessage = null,
  onRetry,
}: CrossIpFilterSectionsProps) {
  const [ipQuery, setIpQuery] = useState('');
  const [groupQuery, setGroupQuery] = useState('');
  const [tagQuery, setTagQuery] = useState('');

  useEffect(() => {
    if (!visible) {
      setIpQuery('');
      setGroupQuery('');
      setTagQuery('');
    }
  }, [visible]);

  const ipCandidates = useMemo<CompletionCandidate<IpRecord>[]>(
    () => ips.map((ip) => ({ id: `ip:${ip.id}`, label: ip.name, data: ip })),
    [ips],
  );
  const groupCandidates = useMemo<CompletionCandidate<GroupWithIpNameRecord>[]>(
    () =>
      groups.map((g) => ({
        id: `group:${g.id}`,
        label: showIpNameOnGroups && g.ipName ? `${g.name} · ${g.ipName}` : g.name,
        data: g,
      })),
    [groups, showIpNameOnGroups],
  );
  const tagCandidates = useMemo<CompletionCandidate<TagUsageItem>[]>(
    () =>
      tags.map((t) => ({
        id: `tag:${t.id}`,
        label: t.name,
        count: t.imageCount,
        data: t,
      })),
    [tags],
  );

  const filteredIps = useMemo(() => {
    const trimmed = ipQuery.trim();
    if (!trimmed) return ips;
    return computeSmartCompletions(ipCandidates, trimmed, { maxResults: 40 }).items.map(
      (m) => m.candidate.data,
    );
  }, [ipCandidates, ipQuery, ips]);

  const filteredGroups = useMemo(() => {
    const trimmed = groupQuery.trim();
    if (!trimmed) return groups;
    return computeSmartCompletions(groupCandidates, trimmed, { maxResults: 50 }).items.map(
      (m) => m.candidate.data,
    );
  }, [groupCandidates, groupQuery, groups]);

  const filteredTags = useMemo(() => {
    const trimmed = tagQuery.trim();
    if (!trimmed) return tags;
    return computeSmartCompletions(tagCandidates, trimmed, { maxResults: 60 }).items.map(
      (m) => m.candidate.data,
    );
  }, [tagCandidates, tagQuery, tags]);

  const categoryCatalog = useMemo(
    () => composeGroupCategoryCatalog(categories),
    [categories],
  );
  const availableCategories = useMemo(
    () => [
      ...categoryCatalog.builtInCategories.filter((c) => c.groupCount > 0),
      ...categoryCatalog.customCategories,
      ...(categoryCatalog.uncategorizedCount > 0
        ? [
            {
              value: DEFAULT_GROUP_TYPE,
              label: '未分类',
              isBuiltIn: true,
              groupCount: categoryCatalog.uncategorizedCount,
            },
          ]
        : []),
    ],
    [categoryCatalog],
  );

  const selectedTagSet = useMemo(() => new Set(selectedTagIds), [selectedTagIds]);
  const selectedIpSet = useMemo(() => new Set(selectedIpIds), [selectedIpIds]);
  const selectedGroupSet = useMemo(() => new Set(selectedGroupIds), [selectedGroupIds]);
  const selectedGroupTypeSet = useMemo(() => new Set(selectedGroupTypes), [selectedGroupTypes]);

  const isEmptyAll = ips.length === 0 && groups.length === 0 && tags.length === 0;

  const ipRowsContent = (
    <>
      {filteredIps.map((ip) => (
        <FilterOptionRow
          key={ip.id}
          label={ip.name}
          onPress={() => onToggleIp?.(ip.id)}
          selected={selectedIpSet.has(ip.id)}
        />
      ))}
      {filteredIps.length === 0 ? (
        <Text style={styles.emptyMatchText}>没有匹配的 IP</Text>
      ) : null}
    </>
  );

  const groupRowsContent = (
    <>
      {filteredGroups.map((group) => {
        const label =
          showIpNameOnGroups && group.ipName ? `${group.name} · ${group.ipName}` : group.name;
        return (
          <FilterOptionRow
            key={group.id}
            label={label}
            onPress={() => onToggleGroup?.(group.id)}
            selected={selectedGroupSet.has(group.id)}
          />
        );
      })}
      {filteredGroups.length === 0 ? (
        <Text style={styles.emptyMatchText}>没有匹配的分组</Text>
      ) : null}
    </>
  );

  const tagChipsContent = (
    <View style={styles.tagChipsGrid}>
      {filteredTags.map((tag) => {
        const isSelected = selectedTagSet.has(tag.id);
        return (
          <Pressable
            key={tag.id}
            accessibilityLabel={`标签 ${tag.name}`}
            accessibilityRole="button"
            accessibilityState={{ selected: isSelected }}
            hitSlop={7}
            onPress={() => onToggleTag?.(tag.id)}
            style={({ pressed }) => [
              styles.tagChip,
              isSelected && styles.tagChipSelected,
              pressed && styles.pressed,
            ]}
          >
            <Text
              numberOfLines={1}
              style={[styles.tagChipText, isSelected && styles.tagChipTextSelected]}
            >
              #{tag.name}
            </Text>
            {tag.imageCount > 0 ? (
              <Text style={[styles.tagCountText, isSelected && styles.tagChipTextSelected]}>
                {tag.imageCount}
              </Text>
            ) : null}
          </Pressable>
        );
      })}
      {filteredTags.length === 0 ? (
        <Text style={styles.emptyMatchText}>
          {tagQuery.trim() ? '没有匹配的标签' : '暂无可用标签'}
        </Text>
      ) : null}
    </View>
  );

  return (
    <>
      {loading && isEmptyAll ? (
        <View style={styles.feedbackRow}>
          <ActivityIndicator color={colors.text.secondary} size="small" />
          <Text style={styles.feedbackText}>正在加载筛选项…</Text>
        </View>
      ) : errorMessage && isEmptyAll ? (
        <View style={styles.feedbackRow}>
          <Text style={styles.feedbackText}>{errorMessage}</Text>
          {onRetry ? (
            <Pressable
              accessibilityLabel="重试加载筛选项"
              accessibilityRole="button"
              hitSlop={8}
              onPress={onRetry}
            >
              <Text style={styles.retryText}>重试</Text>
            </Pressable>
          ) : null}
        </View>
      ) : isEmptyAll ? (
        <Text style={styles.emptyMatchText}>当前范围内暂无分组或标签筛选项</Text>
      ) : null}

      {showIpSection && onToggleIp && ips.length > 0 ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>IP · 多选</Text>
          {ips.length > 6 ? (
            <InlineFilterSearch
              onChangeText={setIpQuery}
              placeholder="搜索 IP（支持拼音）..."
              value={ipQuery}
            />
          ) : null}
          {filteredIps.length > 5 ? (
            <ScrollView keyboardShouldPersistTaps="handled" nestedScrollEnabled style={styles.listScroll}>
              {ipRowsContent}
            </ScrollView>
          ) : (
            <View>{ipRowsContent}</View>
          )}
        </View>
      ) : null}

      {showCategorySection && onToggleGroupType && availableCategories.length > 0 ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>分组分类 · 多选</Text>
          <View style={styles.chipGrid}>
            {availableCategories.map((cat) => (
              <FilterOptionChip
                key={cat.value}
                label={`${cat.label} (${cat.groupCount})`}
                onPress={() => onToggleGroupType(cat.value)}
                selected={selectedGroupTypeSet.has(cat.value)}
              />
            ))}
          </View>
        </View>
      ) : null}

      {showGroupSection && onToggleGroup && (groups.length > 0 || (showIpSection && selectedIpIds.length > 0)) ? (
        <View style={styles.section}>
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionTitle}>分组 · 多选</Text>
            {showIpSection && selectedIpIds.length > 0 ? (
              <Text style={styles.cascadeHint}>已按所选 IP 联动</Text>
            ) : null}
          </View>
          {groups.length === 0 ? (
            <Text style={styles.emptyMatchText}>所选 IP 下暂无分组</Text>
          ) : (
            <>
              {groups.length > 6 ? (
                <InlineFilterSearch
                  onChangeText={setGroupQuery}
                  placeholder="搜索分组（支持拼音）..."
                  value={groupQuery}
                />
              ) : null}
              {filteredGroups.length > 5 ? (
                <ScrollView keyboardShouldPersistTaps="handled" nestedScrollEnabled style={styles.listScroll}>
                  {groupRowsContent}
                </ScrollView>
              ) : (
                <View>{groupRowsContent}</View>
              )}
            </>
          )}
        </View>
      ) : null}

      {showTagSection &&
      onToggleTag &&
      (tags.length > 0 || (!isEmptyAll && (loading || Boolean(errorMessage)))) ? (
        <View style={styles.section}>
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionTitle}>{tagSectionTitle}</Text>
            {onChangeTagMatchMode ? (
              <View style={styles.matchModeToggle}>
                <Pressable
                  accessibilityLabel="同时包含所有已选标签"
                  accessibilityRole="button"
                  accessibilityState={{ selected: tagMatchMode === 'all' }}
                  hitSlop={8}
                  onPress={() => onChangeTagMatchMode('all')}
                  style={[
                    styles.matchModePill,
                    tagMatchMode === 'all' && styles.matchModePillActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.matchModeText,
                      tagMatchMode === 'all' && styles.matchModeTextActive,
                    ]}
                  >
                    同时包含
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityLabel="任一包含已选标签"
                  accessibilityRole="button"
                  accessibilityState={{ selected: tagMatchMode === 'any' }}
                  hitSlop={8}
                  onPress={() => onChangeTagMatchMode('any')}
                  style={[
                    styles.matchModePill,
                    tagMatchMode === 'any' && styles.matchModePillActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.matchModeText,
                      tagMatchMode === 'any' && styles.matchModeTextActive,
                    ]}
                  >
                    任一包含
                  </Text>
                </Pressable>
              </View>
            ) : null}
          </View>

          {loading && tags.length === 0 ? (
            <View style={styles.feedbackRow}>
              <ActivityIndicator color={colors.text.secondary} size="small" />
              <Text style={styles.feedbackText}>正在加载标签…</Text>
            </View>
          ) : errorMessage && tags.length === 0 ? (
            <View style={styles.feedbackRow}>
              <Text style={styles.feedbackText}>{errorMessage}</Text>
              {onRetry ? (
                <Pressable accessibilityLabel="重试加载标签" accessibilityRole="button" hitSlop={8} onPress={onRetry}>
                  <Text style={styles.retryText}>重试</Text>
                </Pressable>
              ) : null}
            </View>
          ) : (
            <View style={styles.tagWrap}>
              {tags.length > 6 ? (
                <InlineFilterSearch
                  onChangeText={setTagQuery}
                  placeholder="搜索标签（支持拼音/模糊）..."
                  value={tagQuery}
                />
              ) : null}
              {filteredTags.length > 8 ? (
                <ScrollView
                  keyboardShouldPersistTaps="handled"
                  nestedScrollEnabled
                  showsVerticalScrollIndicator={false}
                  style={styles.tagScroll}
                >
                  {tagChipsContent}
                </ScrollView>
              ) : (
                tagChipsContent
              )}
            </View>
          )}
        </View>
      ) : null}
    </>
  );
}

function InlineFilterSearch({
  value,
  onChangeText,
  placeholder,
}: {
  value: string;
  onChangeText: (text: string) => void;
  placeholder: string;
}) {
  return (
    <View style={styles.searchBox}>
      <Ionicons color={colors.text.secondary} name="search" size={14} />
      <TextInput
        maxLength={64}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.text.secondary}
        style={styles.searchInput}
        value={value}
      />
      {value ? (
        <Pressable accessibilityLabel="清空搜索" accessibilityRole="button" hitSlop={10} onPress={() => onChangeText('')}>
          <Ionicons color={colors.text.secondary} name="close-circle" size={14} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: rhythm.cardContentGap,
  },
  sectionHeaderRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[2],
    justifyContent: 'space-between',
  },
  sectionTitle: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    flexShrink: 1,
    fontWeight: '700',
  },
  cascadeHint: {
    ...typography.textStyles.micro,
    color: colors.primary.active,
    fontWeight: '500',
  },
  matchModeToggle: {
    backgroundColor: colors.background.soft,
    borderRadius: radius.pill,
    flexDirection: 'row',
    padding: 2,
  },
  matchModePill: {
    borderRadius: radius.pill,
    paddingHorizontal: spacing[2],
    paddingVertical: spacing[1],
  },
  matchModePillActive: {
    backgroundColor: colors.background.surface,
  },
  matchModeText: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  matchModeTextActive: {
    color: colors.text.title,
  },
  chipGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: rhythm.compactGridGap,
  },
  listScroll: {
    maxHeight: 220,
  },
  searchBox: {
    alignItems: 'center',
    backgroundColor: colors.background.soft,
    borderRadius: radius.sm,
    flexDirection: 'row',
    gap: spacing[2],
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  searchInput: {
    ...typography.textStyles.caption,
    color: colors.text.primary,
    flex: 1,
    padding: 0,
  },
  tagWrap: {
    gap: spacing[2],
  },
  tagScroll: {
    maxHeight: 210,
  },
  tagChipsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[1.5],
  },
  tagChip: {
    alignItems: 'center',
    backgroundColor: colors.background.soft,
    borderRadius: radius.pill,
    flexDirection: 'row',
    gap: spacing[1],
    minHeight: 32,
    paddingHorizontal: spacing[3],
  },
  tagChipSelected: {
    backgroundColor: colors.primary.default,
  },
  tagChipText: {
    ...typography.textStyles.micro,
    color: colors.text.primary,
    fontWeight: '500',
  },
  tagChipTextSelected: {
    color: colors.text.inverse,
  },
  tagCountText: {
    ...typography.textStyles.micro,
    color: colors.text.tertiary,
  },
  emptyMatchText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    paddingVertical: spacing[1],
  },
  feedbackRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    paddingVertical: spacing[1],
  },
  feedbackText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  retryText: {
    ...typography.textStyles.caption,
    color: colors.primary.active,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.72,
  },
});
