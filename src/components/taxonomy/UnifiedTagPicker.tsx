import { Ionicons } from '@expo/vector-icons';
import { useMemo } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { TAG_NAME_MAX_LENGTH } from '../../constants/limits';
import type { PixorySpace, TagUsageItem } from '../../database';
import { colors, radius, rhythm, spacing, typography } from '../../design/tokens';
import { useGlobalTagCatalog } from '../../hooks/taxonomy/useGlobalTagCatalog';
import {
  buildTagCompletionCandidates,
  type GlobalTagSuggestionItem,
} from '../../taxonomy';
import { mergeDelimitedDraftTagNames, mergeDraftTagNames } from '../../utils/tagDrafts';
import { TagChip } from '../TagChip';
import { SmartCompletionInput } from './SmartCompletionInput';

const TAG_DELIMITERS = /[,\uFF0C]/;
const CREATE_TAG_LABEL = (normalized: string) => `创建新标签 #${normalized}`;

export interface UnifiedTagPickerProps {
  space?: PixorySpace;
  ipId?: number | null;
  selectedTagNames: string[];
  onSelectedTagNamesChange: (tagNames: string[]) => void;
  inputValue: string;
  onInputChange: (value: string) => void;
  mode?: 'add' | 'select-existing';
  customTags?: readonly TagUsageItem[];
  placeholder?: string;
  removable?: boolean;
  editable?: boolean;
  refreshToken?: number;
  showQuickChips?: boolean;
  maxQuickChipHeight?: number;
}

export function UnifiedTagPicker({
  space = 'normal',
  ipId = null,
  selectedTagNames,
  onSelectedTagNamesChange,
  inputValue,
  onInputChange,
  mode = 'add',
  customTags,
  placeholder,
  removable = true,
  editable = true,
  refreshToken = 0,
  showQuickChips = true,
  maxQuickChipHeight = 124,
}: UnifiedTagPickerProps) {
  const shouldLoadGlobal = customTags === undefined;
  const { catalog, isLoading, errorMessage, reload } = useGlobalTagCatalog(space, {
    ipId,
    enabled: shouldLoadGlobal,
    refreshToken,
  });

  const normalizedCustomTags = useMemo<GlobalTagSuggestionItem[]>(() => {
    if (!customTags) {
      return [];
    }
    return customTags.map((item) => ({
      ...item,
      ipImageCount: 0,
      isRecent: false,
    }));
  }, [customTags]);

  const sourceTags = customTags !== undefined ? normalizedCustomTags : catalog.allTags;
  const selectedKeySet = useMemo(
    () => new Set(selectedTagNames.map((name) => name.trim().toLowerCase())),
    [selectedTagNames]
  );

  const completionCandidates = useMemo(
    () =>
      buildTagCompletionCandidates(sourceTags, {
        excludeNames: selectedTagNames,
        showIpBadge: ipId != null && customTags === undefined,
      }),
    [customTags, ipId, selectedTagNames, sourceTags]
  );

  const quickChipSections = useMemo(() => {
    if (!showQuickChips || sourceTags.length === 0) {
      return [];
    }
    if (customTags !== undefined) {
      return [{ key: 'custom', title: '可选标签', items: normalizedCustomTags }];
    }

    const sections: Array<{ key: string; title: string; items: GlobalTagSuggestionItem[] }> = [];
    const shownIds = new Set<number>();

    if (ipId != null && catalog.ipFrequentTags.length > 0) {
      const ipItems = catalog.ipFrequentTags.slice(0, 10);
      ipItems.forEach((item) => shownIds.add(item.id));
      sections.push({ key: 'ip', title: '本 IP 常用', items: ipItems });
    }

    const remainingPopular = catalog.allTags
      .filter((item) => !shownIds.has(item.id))
      .slice(0, ipId != null ? 14 : 20);

    if (remainingPopular.length > 0) {
      sections.push({
        key: 'global',
        title: sections.length > 0 ? '全局标签库' : '常用全局标签',
        items: remainingPopular,
      });
    }

    return sections;
  }, [catalog.allTags, catalog.ipFrequentTags, customTags, ipId, normalizedCustomTags, showQuickChips, sourceTags.length]);

  function toggleTag(tagName: string) {
    if (!editable) {
      return;
    }
    const key = tagName.trim().toLowerCase();
    if (selectedKeySet.has(key)) {
      if (!removable) {
        return;
      }
      onSelectedTagNamesChange(selectedTagNames.filter((item) => item.trim().toLowerCase() !== key));
      return;
    }
    onSelectedTagNamesChange(mergeDraftTagNames(selectedTagNames, tagName));
  }

  function handleCommitTagValue(rawValue: string) {
    if (!editable) {
      return;
    }
    const nextTags = mergeDelimitedDraftTagNames(selectedTagNames, rawValue);
    onSelectedTagNamesChange(nextTags);
    onInputChange('');
  }

  const resolvedPlaceholder =
    placeholder ??
    (mode === 'select-existing'
      ? '搜索要移出的标签（支持拼音/模糊匹配）'
      : '搜索已有标签或输入新标签（支持拼音补全）');

  return (
    <View style={styles.root}>
      <SmartCompletionInput
        allowCreate={mode === 'add'}
        candidates={completionCandidates}
        createActionLabel={CREATE_TAG_LABEL}
        editable={editable}
        emptyStateText={mode === 'select-existing' ? '没有匹配的已选素材标签' : undefined}
        labelPrefix="#"
        maxLength={TAG_NAME_MAX_LENGTH}
        onChangeText={onInputChange}
        onDelimiterInput={mode === 'add' ? handleCommitTagValue : undefined}
        onSelectCandidate={(item) => {
          toggleTag(item.candidate.label);
          onInputChange('');
        }}
        onSubmitNew={mode === 'add' ? handleCommitTagValue : undefined}
        placeholder={resolvedPlaceholder}
        showQuickAcceptPill
        showSimilarWarning={mode === 'add'}
        submitDelimiterPattern={mode === 'add' ? TAG_DELIMITERS : undefined}
        value={inputValue}
      />

      {selectedTagNames.length > 0 ? (
        <View style={styles.selectedWrap}>
          {selectedTagNames.map((tagName) => (
            <TagChip
              key={tagName}
              label={tagName}
              onRemove={() =>
                onSelectedTagNamesChange(
                  selectedTagNames.filter((item) => item.trim().toLowerCase() !== tagName.trim().toLowerCase())
                )
              }
              removable={removable && editable}
            />
          ))}
        </View>
      ) : null}

      {quickChipSections.length > 0 && !inputValue.trim() ? (
        <View style={styles.quickPanel}>
          <View style={styles.quickHeader}>
            <Text style={styles.quickHeaderTitle}>
              {quickChipSections.length === 1 ? quickChipSections[0].title : '快捷点选'}
            </Text>
            <Text style={styles.quickHeaderCount}>
              {customTags ? `可选 ${sourceTags.length} 个标签` : `共 ${sourceTags.length} 个全局标签`}
            </Text>
          </View>
          <ScrollView
            contentContainerStyle={styles.quickSectionsWrap}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
            showsVerticalScrollIndicator={false}
            style={{ maxHeight: maxQuickChipHeight }}
          >
            {quickChipSections.map((section) => (
              <View key={section.key} style={styles.quickSection}>
                {quickChipSections.length > 1 ? (
                  <Text style={styles.quickSectionLabel}>{section.title}</Text>
                ) : null}
                <View style={styles.chipWrap}>
                  {section.items.map((tag) => {
                    const selected = selectedKeySet.has(tag.name.toLowerCase());
                    return (
                      <Pressable
                        key={tag.id}
                        accessibilityLabel={`${selected ? '取消选择' : '选择'}标签 #${tag.name}`}
                        accessibilityRole="button"
                        accessibilityState={{ selected, disabled: !editable }}
                        disabled={!editable}
                        hitSlop={7}
                        onPress={() => toggleTag(tag.name)}
                        style={({ pressed }) => [
                          styles.optionChip,
                          selected && styles.optionChipSelected,
                          pressed && editable && styles.pressed,
                        ]}
                      >
                        <Text
                          numberOfLines={1}
                          style={[styles.optionChipText, selected && styles.optionChipTextSelected]}
                        >
                          #{tag.name}
                        </Text>
                        {tag.imageCount > 0 ? (
                          <Text style={[styles.optionChipCount, selected && styles.optionChipTextSelected]}>
                            {tag.imageCount}
                          </Text>
                        ) : null}
                        {selected ? <Ionicons color={colors.primary.active} name="checkmark" size={12} /> : null}
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ))}
          </ScrollView>
        </View>
      ) : !inputValue.trim() && shouldLoadGlobal && isLoading && sourceTags.length === 0 ? (
        <View style={styles.feedbackRow}>
          <ActivityIndicator color={colors.text.secondary} size="small" />
          <Text style={styles.helperText}>正在加载全局标签…</Text>
        </View>
      ) : !inputValue.trim() && shouldLoadGlobal && errorMessage && sourceTags.length === 0 ? (
        <View style={styles.feedbackRow}>
          <Text style={styles.errorText}>{errorMessage}</Text>
          <Pressable accessibilityLabel="重试加载标签" accessibilityRole="button" hitSlop={8} onPress={reload}>
            <Text style={styles.retryText}>重试</Text>
          </Pressable>
        </View>
      ) : !inputValue.trim() && sourceTags.length === 0 ? (
        <Text style={styles.helperText}>
          {mode === 'select-existing' ? '所选素材当前没有可移出的标签。' : '暂无已有标签，可直接输入新标签。'}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: rhythm.cardContentGap,
  },
  selectedWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: rhythm.compactGridGap,
  },
  quickPanel: {
    backgroundColor: colors.background.surface,
    borderColor: colors.border.subtle,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    gap: rhythm.cardContentGap,
    padding: spacing[3],
  },
  quickHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: spacing[2],
  },
  quickHeaderTitle: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    fontWeight: '700',
  },
  quickHeaderCount: {
    ...typography.textStyles.micro,
    color: colors.text.tertiary,
  },
  quickSectionsWrap: {
    gap: spacing[2],
  },
  quickSection: {
    gap: spacing[1.5],
  },
  quickSectionLabel: {
    ...typography.textStyles.micro,
    color: colors.text.tertiary,
    fontWeight: '600',
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[1.5],
  },
  optionChip: {
    alignItems: 'center',
    backgroundColor: colors.background.soft,
    borderColor: colors.border.subtle,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[1],
    minHeight: 32,
    paddingHorizontal: spacing[3],
  },
  optionChipSelected: {
    backgroundColor: colors.background.tag,
    borderColor: colors.primary.default,
  },
  optionChipText: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    fontWeight: '600',
    maxWidth: 120,
  },
  optionChipTextSelected: {
    color: colors.primary.active,
  },
  optionChipCount: {
    ...typography.textStyles.micro,
    color: colors.text.tertiary,
    fontVariant: ['tabular-nums'],
  },
  feedbackRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
  },
  helperText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  errorText: {
    ...typography.textStyles.caption,
    color: colors.semantic.danger,
  },
  retryText: {
    ...typography.textStyles.caption,
    color: colors.primary.active,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.76,
  },
});
