import { Ionicons } from '@expo/vector-icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import {
  DEFAULT_GROUP_TYPE,
  getGroupTypeLabel,
  isUncategorizedGroupType,
  normalizeGroupCategoryValue,
} from '../../constants/groups';
import { GROUP_CATEGORY_MAX_LENGTH } from '../../constants/limits';
import type { PixorySpace } from '../../database';
import { colors, radius, rhythm, spacing, typography } from '../../design/tokens';
import { useGroupCategoryCatalog } from '../../hooks/taxonomy/useGroupCategoryCatalog';
import { buildGroupCategoryCandidates, normalizeTaxonomyText } from '../../taxonomy';
import { SmartCompletionInput } from './SmartCompletionInput';

export interface GroupCategoryPickerProps {
  space?: PixorySpace;
  value: string;
  onChange: (nextType: string) => void;
  editable?: boolean;
  compact?: boolean;
  enabled?: boolean;
  refreshToken?: number;
}

const CREATE_CATEGORY_LABEL = (normalized: string) => `新建自定义分类「${normalized}」`;

export function GroupCategoryPicker({
  space = 'normal',
  value,
  onChange,
  editable = true,
  compact = false,
  enabled = true,
  refreshToken = 0,
}: GroupCategoryPickerProps) {
  const { catalog, isLoading, errorMessage, reload } = useGroupCategoryCatalog(space, {
    enabled,
    refreshToken,
  });
  const [customQuery, setCustomQuery] = useState('');
  const normalizedValue = normalizeGroupCategoryValue(value);
  const committedValueRef = useRef<string>(normalizedValue);

  // Clear uncommitted search text on space change or dialog reopen
  useEffect(() => {
    setCustomQuery('');
    committedValueRef.current = normalizeGroupCategoryValue(value);
  }, [enabled, space]);

  // Keep committedValueRef in sync when parent changes category externally while search box is idle
  useEffect(() => {
    if (!customQuery.trim()) {
      committedValueRef.current = normalizedValue;
    }
  }, [customQuery, normalizedValue]);

  const isUncategorized = isUncategorizedGroupType(normalizedValue);
  const candidates = useMemo(() => buildGroupCategoryCandidates(catalog), [catalog]);

  const isSelectedCustomNotInCatalog = useMemo(() => {
    if (isUncategorized) {
      return false;
    }
    return !catalog.allCategories.some(
      (cat) => cat.value.toLowerCase() === normalizedValue.toLowerCase()
    );
  }, [catalog.allCategories, isUncategorized, normalizedValue]);

  const trimmedQuery = normalizeTaxonomyText(customQuery);
  const hasUncommittedQuery = useMemo(() => {
    if (!trimmedQuery) return false;
    const lowered = trimmedQuery.toLowerCase();
    const isExactCandidate = candidates.some(
      (c) =>
        c.label.toLowerCase() === lowered ||
        Boolean(c.aliases?.some((a) => a.toLowerCase() === lowered)),
    );
    return !isExactCandidate && normalizedValue.toLowerCase() !== normalizeGroupCategoryValue(trimmedQuery).toLowerCase();
  }, [candidates, normalizedValue, trimmedQuery]);

  function selectCategory(nextValue: string) {
    if (!editable) {
      return;
    }
    const normalized = normalizeGroupCategoryValue(nextValue);
    committedValueRef.current = normalized;
    onChange(normalized);
    setCustomQuery('');
  }

  function handleCustomQueryChange(nextText: string) {
    const wasEmpty = !customQuery.trim();
    if (wasEmpty && nextText.trim()) {
      committedValueRef.current = normalizedValue;
    }
    setCustomQuery(nextText);
    if (!editable) {
      return;
    }
    const trimmed = normalizeTaxonomyText(nextText);
    if (!trimmed) {
      onChange(committedValueRef.current);
      return;
    }
    // Lightweight exact/prefix scan instead of running full Pinyin + Levenshtein twice per keypress.
    const lowered = trimmed.toLowerCase();
    const exact = candidates.find(
      (c) =>
        c.label.toLowerCase() === lowered ||
        Boolean(c.aliases?.some((a) => a.toLowerCase() === lowered)),
    );
    if (exact) {
      onChange(normalizeGroupCategoryValue(exact.data.value));
      return;
    }
    const hasPrefixOrSub = candidates.some(
      (c) =>
        c.label.toLowerCase().includes(lowered) ||
        Boolean(c.aliases?.some((a) => a.toLowerCase().includes(lowered))),
    );
    if (!hasPrefixOrSub && !/^[a-zA-Z]+$/.test(trimmed)) {
      onChange(normalizeGroupCategoryValue(trimmed));
    } else {
      onChange(committedValueRef.current);
    }
  }

  return (
    <View style={styles.root}>
      <View style={styles.currentRow}>
        <Text style={styles.currentLabel}>当前分类</Text>
        <View style={[styles.currentPill, !isUncategorized && styles.currentPillActive]}>
          <Text numberOfLines={1} style={[styles.currentPillText, !isUncategorized && styles.currentPillTextActive]}>
            {getGroupTypeLabel(normalizedValue)}
          </Text>
          {!isUncategorized && editable ? (
            <Pressable
              accessibilityLabel="重置为未分类"
              accessibilityRole="button"
              hitSlop={10}
              onPress={() => selectCategory(DEFAULT_GROUP_TYPE)}
            >
              <Ionicons color={colors.text.inverse} name="close-circle" size={14} />
            </Pressable>
          ) : null}
        </View>
      </View>

      <SmartCompletionInput
        allowCreate
        candidates={candidates}
        createActionLabel={CREATE_CATEGORY_LABEL}
        editable={editable}
        maxLength={GROUP_CATEGORY_MAX_LENGTH}
        maxListHeight={compact ? 132 : 176}
        onChangeText={handleCustomQueryChange}
        onSelectCandidate={(item) => selectCategory(item.candidate.data.value)}
        onSubmitNew={(normalized) => selectCategory(normalized)}
        placeholder="搜索已有分类，或输入新自定义分类（支持拼音）"
        showQuickAcceptPill
        showSimilarWarning
        value={customQuery}
      />

      {hasUncommittedQuery && editable ? (
        <Pressable
          accessibilityLabel={`将新分类「${trimmedQuery}」设为当前分类`}
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => selectCategory(trimmedQuery)}
          style={({ pressed }) => [styles.pendingCommitBar, pressed && styles.pressed]}
        >
          <Ionicons color={colors.primary.active} name="add-circle-outline" size={14} />
          <Text numberOfLines={1} style={styles.pendingCommitText}>
            点此应用新自定义分类「{trimmedQuery}」
          </Text>
        </Pressable>
      ) : null}

      {isLoading && catalog.allCategories.length === 0 ? (
        <View style={styles.feedbackRow}>
          <ActivityIndicator color={colors.text.secondary} size="small" />
          <Text style={styles.feedbackText}>正在读取分类列表…</Text>
        </View>
      ) : errorMessage ? (
        <View style={styles.feedbackRow}>
          <Text style={styles.errorText}>{errorMessage}</Text>
          <Pressable accessibilityLabel="重试读取分类" accessibilityRole="button" hitSlop={8} onPress={reload}>
            <Text style={styles.retryText}>重试</Text>
          </Pressable>
        </View>
      ) : null}

      {!customQuery.trim() ? (
        <View style={styles.chipSections}>
          {catalog.customCategories.length > 0 || isSelectedCustomNotInCatalog ? (
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>
                已有自定义分类（点击直接复用，避免重名）
              </Text>
              <View style={styles.chipWrap}>
                {isSelectedCustomNotInCatalog ? (
                  <Pressable
                    accessibilityLabel={`已选新分类 ${normalizedValue}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: true, disabled: !editable }}
                    disabled={!editable}
                    hitSlop={6}
                    onPress={() => selectCategory(normalizedValue)}
                    style={({ pressed }) => [
                      styles.chip,
                      styles.chipSelected,
                      pressed && editable && styles.pressed,
                    ]}
                  >
                    <Text numberOfLines={1} style={[styles.chipText, styles.chipTextSelected]}>
                      {normalizedValue}
                    </Text>
                    <Text style={styles.newTagText}>新</Text>
                  </Pressable>
                ) : null}
                {catalog.customCategories.map((cat) => {
                  const selected = normalizedValue.toLowerCase() === cat.value.toLowerCase();
                  return (
                    <Pressable
                      key={cat.value}
                      accessibilityLabel={`选择自定义分类 ${cat.label}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected, disabled: !editable }}
                      disabled={!editable}
                      hitSlop={6}
                      onPress={() => selectCategory(cat.value)}
                      style={({ pressed }) => [
                        styles.chip,
                        selected && styles.chipSelected,
                        pressed && editable && styles.pressed,
                      ]}
                    >
                      <Text numberOfLines={1} style={[styles.chipText, selected && styles.chipTextSelected]}>
                        {cat.label}
                      </Text>
                      {cat.groupCount > 0 ? (
                        <Text style={[styles.chipCount, selected && styles.chipTextSelected]}>
                          {cat.groupCount}
                        </Text>
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}

          <View style={styles.section}>
            <Text style={styles.sectionLabel}>常用分类（可选）</Text>
            <View style={styles.chipWrap}>
              <Pressable
                accessibilityLabel="暂不分类"
                accessibilityRole="button"
                accessibilityState={{ selected: isUncategorized, disabled: !editable }}
                disabled={!editable}
                hitSlop={6}
                onPress={() => selectCategory(DEFAULT_GROUP_TYPE)}
                style={({ pressed }) => [
                  styles.chip,
                  isUncategorized && styles.chipSelected,
                  pressed && editable && styles.pressed,
                ]}
              >
                <Text numberOfLines={1} style={[styles.chipText, isUncategorized && styles.chipTextSelected]}>
                  暂不分类
                </Text>
              </Pressable>
              {catalog.builtInCategories.map((cat) => {
                const selected = normalizedValue === cat.value;
                return (
                  <Pressable
                    key={cat.value}
                    accessibilityLabel={`选择内置分类 ${cat.label}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected, disabled: !editable }}
                    disabled={!editable}
                    hitSlop={6}
                    onPress={() => selectCategory(cat.value)}
                    style={({ pressed }) => [
                      styles.chip,
                      selected && styles.chipSelected,
                      pressed && editable && styles.pressed,
                    ]}
                  >
                    <Text numberOfLines={1} style={[styles.chipText, selected && styles.chipTextSelected]}>
                      {cat.label}
                    </Text>
                    {cat.groupCount > 0 ? (
                      <Text style={[styles.chipCount, selected && styles.chipTextSelected]}>
                        {cat.groupCount}
                      </Text>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: rhythm.cardContentGap,
  },
  currentRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: spacing[2],
  },
  currentLabel: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  currentPill: {
    alignItems: 'center',
    backgroundColor: colors.background.soft,
    borderRadius: radius.pill,
    flexDirection: 'row',
    gap: spacing[1],
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1],
  },
  currentPillActive: {
    backgroundColor: colors.primary.default,
  },
  currentPillText: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    fontWeight: '600',
    maxWidth: 160,
  },
  currentPillTextActive: {
    color: colors.text.inverse,
  },
  pendingCommitBar: {
    alignItems: 'center',
    backgroundColor: colors.primary.weak,
    borderRadius: radius.sm,
    flexDirection: 'row',
    gap: spacing[1.5],
    minHeight: 34,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1],
  },
  pendingCommitText: {
    ...typography.textStyles.micro,
    color: colors.primary.active,
    flex: 1,
    fontWeight: '600',
  },
  feedbackRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
  },
  feedbackText: {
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
  chipSections: {
    gap: rhythm.listCardGap,
  },
  section: {
    gap: spacing[1.5],
  },
  sectionLabel: {
    ...typography.textStyles.micro,
    color: colors.text.tertiary,
    fontWeight: '600',
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[1.5],
  },
  chip: {
    alignItems: 'center',
    backgroundColor: colors.background.surface,
    borderColor: colors.border.default,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[1],
    minHeight: 32,
    paddingHorizontal: spacing[3],
  },
  chipSelected: {
    backgroundColor: colors.primary.default,
    borderColor: colors.primary.default,
  },
  chipText: {
    ...typography.textStyles.micro,
    color: colors.text.primary,
    fontWeight: '600',
    maxWidth: 140,
  },
  chipTextSelected: {
    color: colors.text.inverse,
  },
  chipCount: {
    ...typography.textStyles.micro,
    color: colors.text.tertiary,
    fontVariant: ['tabular-nums'],
  },
  newTagText: {
    ...typography.textStyles.micro,
    color: colors.text.gold,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.74,
  },
});
