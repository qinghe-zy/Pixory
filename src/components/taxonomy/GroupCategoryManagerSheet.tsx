import { Ionicons } from '@expo/vector-icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { AppDialog } from '../AppDialog';
import {
  DEFAULT_GROUP_TYPE,
  isUncategorizedGroupType,
} from '../../constants/groups';
import { GROUP_CATEGORY_MAX_LENGTH } from '../../constants/limits';
import type { PixorySpace } from '../../database';
import { colors, metrics, radius, rhythm, spacing, typography } from '../../design/tokens';
import { useGroupCategoryCatalog } from '../../hooks/taxonomy/useGroupCategoryCatalog';
import {
  buildGroupCategoryCandidates,
  normalizeTaxonomyText,
  renameOrMergeGroupCategoryAndNotify,
} from '../../taxonomy';
import { SmartCompletionInput } from './SmartCompletionInput';

export interface GroupCategoryManagerSheetProps {
  visible: boolean;
  space: PixorySpace;
  onClose: () => void;
  onChanged?: (message: string) => void;
}

const RENAME_CATEGORY_LABEL = (normalized: string) => `重命名为「${normalized}」`;

export function GroupCategoryManagerSheet({
  visible,
  space,
  onClose,
  onChanged,
}: GroupCategoryManagerSheetProps) {
  const { catalog, isLoading, errorMessage, reload } = useGroupCategoryCatalog(space, {
    enabled: visible,
  });
  const [editingCategory, setEditingCategory] = useState<string | null>(null);
  const [pendingUncategorize, setPendingUncategorize] = useState<string | null>(null);
  const [targetInput, setTargetInput] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [inlineNotice, setInlineNotice] = useState<string | null>(null);

  const sessionRef = useRef({ mounted: true, space });
  sessionRef.current = { mounted: true, space };
  useEffect(
    () => () => {
      sessionRef.current.mounted = false;
    },
    [],
  );

  useEffect(() => {
    setEditingCategory(null);
    setPendingUncategorize(null);
    setTargetInput('');
    setInlineError(null);
    setInlineNotice(null);
    setIsSubmitting(false);
  }, [space, visible]);

  const targetCandidates = useMemo(() => {
    if (!editingCategory) return [];
    const all = buildGroupCategoryCandidates(catalog);
    return all.filter((item) => item.data.value !== editingCategory);
  }, [catalog, editingCategory]);

  function startEdit(categoryValue: string) {
    setEditingCategory(categoryValue);
    setPendingUncategorize(null);
    setTargetInput(categoryValue);
    setInlineError(null);
    setInlineNotice(null);
  }

  async function applyCategoryRenameOrMerge(fromType: string, rawTarget: string) {
    const trimmed = normalizeTaxonomyText(rawTarget);
    if (!trimmed) {
      setInlineError('请输入新的分类名称，或选择归并目标');
      return;
    }
    if (trimmed === fromType) {
      setEditingCategory(null);
      setPendingUncategorize(null);
      setTargetInput('');
      return;
    }

    const requestSpace = space;
    setIsSubmitting(true);
    setInlineError(null);
    try {
      const isTargetUncategorized =
        isUncategorizedGroupType(trimmed) || trimmed === '未分类' || trimmed === '暂不分类';
      const matchedBuiltIn = isTargetUncategorized
        ? null
        : catalog.builtInCategories.find(
            (item) =>
              item.value.toLowerCase() === trimmed.toLowerCase() ||
              item.label.toLowerCase() === trimmed.toLowerCase(),
          );
      const resolvedTarget = isTargetUncategorized
        ? DEFAULT_GROUP_TYPE
        : matchedBuiltIn
          ? matchedBuiltIn.value
          : trimmed;
      const updatedCount = await renameOrMergeGroupCategoryAndNotify(
        requestSpace,
        fromType,
        resolvedTarget,
      );
      if (!sessionRef.current.mounted || sessionRef.current.space !== requestSpace) {
        return;
      }
      const displayTarget =
        resolvedTarget === DEFAULT_GROUP_TYPE
          ? '未分类'
          : matchedBuiltIn?.label ?? resolvedTarget;
      const message = `已将「${fromType}」下 ${updatedCount} 个分组更新为「${displayTarget}」`;
      setEditingCategory(null);
      setPendingUncategorize(null);
      setTargetInput('');
      setInlineNotice(message);
      onChanged?.(message);
    } catch (error) {
      if (sessionRef.current.mounted && sessionRef.current.space === requestSpace) {
        setInlineError(error instanceof Error ? error.message : '更新分类失败');
      }
    } finally {
      if (sessionRef.current.mounted) {
        setIsSubmitting(false);
      }
    }
  }

  return (
    <AppDialog
      dismissible={!isSubmitting}
      onClose={
        editingCategory
          ? () => {
              if (!isSubmitting) {
                setEditingCategory(null);
                setPendingUncategorize(null);
                setTargetInput('');
                setInlineError(null);
              }
            }
          : onClose
      }
      onPrimary={
        editingCategory
          ? () => void applyCategoryRenameOrMerge(editingCategory, targetInput)
          : onClose
      }
      primaryDisabled={
        isSubmitting ||
        (editingCategory != null &&
          (!targetInput.trim() || targetInput.trim() === editingCategory))
      }
      primaryLabel={editingCategory ? (isSubmitting ? '处理中…' : '应用更改') : '完成'}
      scrollable
      secondaryLabel={editingCategory ? '取消编辑' : null}
      space={space}
      title="分组分类管理"
      visible={visible}
    >
      <View style={styles.container}>
        <Text style={styles.intro}>
          自定义分类会自动沉淀并供新建/编辑分组复用。可在此重命名或将近义分类一键合并到已有分类。
        </Text>

        {inlineNotice ? (
          <View accessibilityLiveRegion="polite" style={styles.noticeBanner}>
            <Ionicons color={colors.semantic.success} name="checkmark-circle-outline" size={15} />
            <Text style={styles.noticeText}>{inlineNotice}</Text>
          </View>
        ) : null}

        {isLoading && catalog.customCategories.length === 0 ? (
          <View style={styles.loadingRow}>
            <ActivityIndicator color={colors.text.secondary} size="small" />
            <Text style={styles.loadingText}>正在读取分类列表…</Text>
          </View>
        ) : errorMessage && catalog.customCategories.length === 0 ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{errorMessage}</Text>
            <Pressable
              accessibilityLabel="重试读取分类列表"
              accessibilityRole="button"
              hitSlop={8}
              onPress={reload}
              style={styles.retryBtn}
            >
              <Text style={styles.retryText}>重试</Text>
            </Pressable>
          </View>
        ) : catalog.customCategories.length === 0 ? (
          <View style={styles.emptyBox}>
            <Ionicons color={colors.text.tertiary} name="folder-open-outline" size={24} />
            <Text style={styles.emptyTitle}>还没有自定义分组分类</Text>
            <Text style={styles.emptyDesc}>
              在新建或编辑分组时输入自定义分类名称后，会自动沉淀到这里便于统一整理。
            </Text>
          </View>
        ) : (
          <View style={styles.list}>
            <Text style={styles.sectionTitle}>自定义分类（{catalog.customCategories.length}）</Text>
            {catalog.customCategories.map((item) => {
              const isEditing = editingCategory === item.value;
              const isConfirmingUncategorize = pendingUncategorize === item.value;
              return (
                <View key={item.value} style={styles.categoryCard}>
                  <View style={styles.categoryHeader}>
                    <View style={styles.categoryCopy}>
                      <Text numberOfLines={1} style={styles.categoryName}>
                        {item.label}
                      </Text>
                      <Text style={styles.categoryCount}>{item.groupCount} 个分组</Text>
                    </View>
                    {isEditing ? (
                      <Pressable
                        accessibilityLabel="取消编辑分类"
                        accessibilityRole="button"
                        disabled={isSubmitting}
                        hitSlop={8}
                        onPress={() => {
                          setEditingCategory(null);
                          setPendingUncategorize(null);
                          setTargetInput('');
                          setInlineError(null);
                        }}
                        style={({ pressed }) => [styles.actionPill, pressed && styles.pressed]}
                      >
                        <Text style={styles.actionPillText}>取消</Text>
                      </Pressable>
                    ) : (
                      <Pressable
                        accessibilityLabel={`重命名或合并分类 ${item.label}`}
                        accessibilityRole="button"
                        disabled={isSubmitting}
                        hitSlop={8}
                        onPress={() => startEdit(item.value)}
                        style={({ pressed }) => [styles.actionPill, pressed && styles.pressed]}
                      >
                        <Ionicons color={colors.primary.active} name="git-merge-outline" size={14} />
                        <Text style={styles.actionPillPrimaryText}>重命名 / 合并</Text>
                      </Pressable>
                    )}
                  </View>

                  {isEditing ? (
                    <View style={styles.editorBox}>
                      <SmartCompletionInput
                        allowCreate
                        autoFocus
                        candidates={targetCandidates}
                        createActionLabel={RENAME_CATEGORY_LABEL}
                        editable={!isSubmitting}
                        maxLength={GROUP_CATEGORY_MAX_LENGTH}
                        onChangeText={(text) => {
                          setTargetInput(text);
                          setPendingUncategorize(null);
                          if (inlineError) setInlineError(null);
                        }}
                        onSelectCandidate={(match) => {
                          setTargetInput(match.candidate.label);
                          setPendingUncategorize(null);
                          if (inlineError) setInlineError(null);
                        }}
                        onSubmitNew={(normalized) => {
                          setTargetInput(normalized);
                        }}
                        placeholder="输入新名称，或选择已有分类合并"
                        value={targetInput}
                      />
                      {isConfirmingUncategorize ? (
                        <View accessibilityRole="alert" style={styles.confirmUncategorizeBar}>
                          <Text style={styles.confirmUncategorizeText}>
                            将「{item.label}」下全部 {item.groupCount} 个分组归为未分类？
                          </Text>
                          <View style={styles.confirmBtns}>
                            <Pressable
                              accessibilityLabel="取消归为未分类"
                              accessibilityRole="button"
                              disabled={isSubmitting}
                              hitSlop={6}
                              onPress={() => setPendingUncategorize(null)}
                              style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
                            >
                              <Text style={styles.secondaryBtnText}>取消</Text>
                            </Pressable>
                            <Pressable
                              accessibilityLabel="确认归为未分类"
                              accessibilityRole="button"
                              disabled={isSubmitting}
                              hitSlop={6}
                              onPress={() => void applyCategoryRenameOrMerge(item.value, DEFAULT_GROUP_TYPE)}
                              style={({ pressed }) => [styles.dangerBtn, pressed && styles.pressed]}
                            >
                              <Text style={styles.primaryBtnText}>确认归并</Text>
                            </Pressable>
                          </View>
                        </View>
                      ) : (
                        <View style={styles.editorActions}>
                          <Pressable
                            accessibilityLabel={`将 ${item.label} 归为未分类`}
                            accessibilityRole="button"
                            disabled={isSubmitting}
                            hitSlop={6}
                            onPress={() => setPendingUncategorize(item.value)}
                            style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
                          >
                            <Text style={styles.secondaryBtnText}>归为未分类</Text>
                          </Pressable>
                          <Pressable
                            accessibilityLabel="确认重命名或合并分类"
                            accessibilityRole="button"
                            disabled={isSubmitting || !targetInput.trim() || targetInput.trim() === item.value}
                            hitSlop={6}
                            onPress={() => void applyCategoryRenameOrMerge(item.value, targetInput)}
                            style={({ pressed }) => [
                              styles.primaryBtn,
                              (isSubmitting || !targetInput.trim() || targetInput.trim() === item.value) && styles.disabled,
                              pressed && styles.pressed,
                            ]}
                          >
                            <Text style={styles.primaryBtnText}>
                              {isSubmitting ? '处理中…' : '应用更改'}
                            </Text>
                          </Pressable>
                        </View>
                      )}
                      {inlineError ? (
                        <Text accessibilityLiveRegion="polite" accessibilityRole="alert" style={styles.errorText}>
                          {inlineError}
                        </Text>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              );
            })}
          </View>
        )}

        <View style={styles.builtInSection}>
          <Text style={styles.sectionTitle}>内置分类（系统保留）</Text>
          <View style={styles.builtInChips}>
            {catalog.builtInCategories.map((item) => (
              <View key={item.value} style={styles.builtInChip}>
                <Text style={styles.builtInChipText}>
                  {item.label} · {item.groupCount}
                </Text>
              </View>
            ))}
            <View style={styles.builtInChip}>
              <Text style={styles.builtInChipText}>未分类 · {catalog.uncategorizedCount}</Text>
            </View>
          </View>
        </View>
      </View>
    </AppDialog>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: rhythm.listCardGap,
  },
  intro: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    lineHeight: 18,
  },
  noticeBanner: {
    alignItems: 'center',
    backgroundColor: colors.semantic.successBackground,
    borderRadius: radius.sm,
    flexDirection: 'row',
    gap: spacing[1.5],
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  noticeText: {
    ...typography.textStyles.caption,
    color: colors.semantic.success,
    flex: 1,
    fontWeight: '600',
  },
  loadingRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    paddingVertical: spacing[3],
  },
  loadingText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  errorBox: {
    alignItems: 'center',
    backgroundColor: colors.semantic.dangerBackground,
    borderRadius: radius.md,
    flexDirection: 'row',
    gap: spacing[2],
    justifyContent: 'space-between',
    padding: spacing[3],
  },
  retryBtn: {
    paddingHorizontal: spacing[2],
    paddingVertical: spacing[1],
  },
  retryText: {
    ...typography.textStyles.caption,
    color: colors.primary.active,
    fontWeight: '700',
  },
  emptyBox: {
    alignItems: 'center',
    backgroundColor: colors.background.soft,
    borderRadius: radius.md,
    gap: spacing[1.5],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[5],
  },
  emptyTitle: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.title,
  },
  emptyDesc: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    textAlign: 'center',
  },
  list: {
    gap: rhythm.cardContentGap,
  },
  sectionTitle: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    fontWeight: '700',
  },
  categoryCard: {
    backgroundColor: colors.background.input,
    borderColor: colors.border.subtle,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    gap: rhythm.cardContentGap,
    padding: spacing[3],
  },
  categoryHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    justifyContent: 'space-between',
  },
  categoryCopy: {
    flex: 1,
    gap: rhythm.microGap,
    minWidth: 0,
  },
  categoryName: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.title,
  },
  categoryCount: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
  },
  actionPill: {
    alignItems: 'center',
    backgroundColor: colors.background.surface,
    borderColor: colors.border.subtle,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[1],
    minHeight: 32,
    paddingHorizontal: spacing[3],
  },
  actionPillText: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  actionPillPrimaryText: {
    ...typography.textStyles.micro,
    color: colors.primary.active,
    fontWeight: '600',
  },
  editorBox: {
    borderTopColor: colors.border.divider,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: rhythm.cardContentGap,
    paddingTop: spacing[2],
  },
  editorActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[2],
    justifyContent: 'flex-end',
  },
  confirmUncategorizeBar: {
    backgroundColor: colors.semantic.warningBackground,
    borderRadius: radius.sm,
    gap: spacing[2],
    padding: spacing[3],
  },
  confirmUncategorizeText: {
    ...typography.textStyles.caption,
    color: colors.text.title,
    fontWeight: '600',
  },
  confirmBtns: {
    flexDirection: 'row',
    gap: spacing[2],
    justifyContent: 'flex-end',
  },
  secondaryBtn: {
    alignItems: 'center',
    backgroundColor: colors.background.surface,
    borderColor: colors.border.default,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
    minHeight: metrics.minTouchSize - 8,
    paddingHorizontal: spacing[3],
  },
  secondaryBtnText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  primaryBtn: {
    alignItems: 'center',
    backgroundColor: colors.primary.default,
    borderRadius: radius.pill,
    justifyContent: 'center',
    minHeight: metrics.minTouchSize - 8,
    paddingHorizontal: spacing[4],
  },
  dangerBtn: {
    alignItems: 'center',
    backgroundColor: colors.semantic.danger,
    borderRadius: radius.pill,
    justifyContent: 'center',
    minHeight: metrics.minTouchSize - 8,
    paddingHorizontal: spacing[4],
  },
  primaryBtnText: {
    ...typography.textStyles.caption,
    color: colors.text.inverse,
    fontWeight: '600',
  },
  errorText: {
    ...typography.textStyles.caption,
    color: colors.semantic.danger,
    flex: 1,
  },
  builtInSection: {
    gap: rhythm.cardContentGap,
    paddingTop: spacing[1],
  },
  builtInChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[1.5],
  },
  builtInChip: {
    backgroundColor: colors.background.soft,
    borderRadius: radius.pill,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1],
  },
  builtInChipText: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    fontWeight: '500',
  },
  pressed: {
    opacity: 0.78,
  },
  disabled: {
    opacity: 0.45,
  },
});
