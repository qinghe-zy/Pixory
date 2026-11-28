import { Ionicons } from '@expo/vector-icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';

import { AppDialog } from '../AppDialog';
import { TAG_NAME_MAX_LENGTH } from '../../constants/limits';
import type { PixorySpace } from '../../database';
import { colors, radius, rhythm, spacing, typography } from '../../design/tokens';
import { useGlobalTagCatalog } from '../../hooks/taxonomy/useGlobalTagCatalog';
import {
  buildTagCompletionCandidates,
  mergeTagsAndNotify,
  mergeTagsIntoNameAndNotify,
  normalizeTaxonomyText,
} from '../../taxonomy';
import { SmartCompletionInput } from './SmartCompletionInput';

export interface MergeableTagSummary {
  id: number;
  name: string;
  imageCount?: number;
}

export interface TagMergeDialogProps {
  visible: boolean;
  space: PixorySpace;
  sourceTags: MergeableTagSummary[];
  initialTargetName?: string;
  onClose: () => void;
  onMerged: (result: { targetTagId: number; targetTagName: string; mergedSourceCount: number }) => void;
  onError?: (message: string) => void;
}

export function TagMergeDialog({
  visible,
  space,
  sourceTags,
  initialTargetName = '',
  onClose,
  onMerged,
  onError,
}: TagMergeDialogProps) {
  const [targetName, setTargetName] = useState(initialTargetName);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [inlineError, setInlineError] = useState<string | null>(null);

  const sessionRef = useRef({ mounted: true, space, visible });
  sessionRef.current = { mounted: true, space, visible };
  useEffect(
    () => () => {
      sessionRef.current.mounted = false;
    },
    [],
  );

  const {
    catalog: tagCatalog,
    isLoading: isLoadingCatalog,
    errorMessage: catalogError,
    reload: reloadCatalog,
  } = useGlobalTagCatalog(space, { enabled: visible });
  const globalTags = tagCatalog.allTags;

  useEffect(() => {
    if (visible) {
      setTargetName(initialTargetName);
      setInlineError(null);
      setIsSubmitting(false);
    } else {
      setTargetName('');
      setInlineError(null);
      setIsSubmitting(false);
    }
  }, [initialTargetName, space, visible]);

  const sourceIdSet = useMemo(() => new Set(sourceTags.map((t) => t.id)), [sourceTags]);
  const sourceNameLowerSet = useMemo(
    () => new Set(sourceTags.map((t) => t.name.trim().toLowerCase())),
    [sourceTags],
  );

  const candidates = useMemo(() => {
    const excludeNames = sourceTags.map((t) => t.name);
    return buildTagCompletionCandidates(globalTags, {
      excludeNames,
    });
  }, [globalTags, sourceTags]);

  const trimmedTarget = normalizeTaxonomyText(targetName);
  const matchedExistingTarget = useMemo(() => {
    if (!trimmedTarget) return null;
    const lowered = trimmedTarget.toLowerCase();
    return globalTags.find((t) => !sourceIdSet.has(t.id) && t.name.trim().toLowerCase() === lowered) ?? null;
  }, [globalTags, sourceIdSet, trimmedTarget]);

  const isTargetOneOfSources = Boolean(
    trimmedTarget && sourceNameLowerSet.has(trimmedTarget.toLowerCase()),
  );
  const targetSourceTag = useMemo(() => {
    if (!trimmedTarget) return null;
    const lowered = trimmedTarget.toLowerCase();
    return sourceTags.find((t) => t.name.trim().toLowerCase() === lowered) ?? null;
  }, [sourceTags, trimmedTarget]);

  const canMergeIntoSource = Boolean(targetSourceTag && sourceTags.length >= 2);
  const canSubmit = Boolean(
    trimmedTarget &&
      sourceTags.length > 0 &&
      !isSubmitting &&
      (!isTargetOneOfSources || canMergeIntoSource),
  );

  async function handleConfirmMerge() {
    if (!canSubmit) {
      return;
    }
    const requestSpace = space;
    setIsSubmitting(true);
    setInlineError(null);

    try {
      if (targetSourceTag && sourceTags.length >= 2) {
        const effectiveSourceIds = sourceTags
          .filter((t) => t.id !== targetSourceTag.id)
          .map((t) => t.id);
        const result = await mergeTagsAndNotify(requestSpace, effectiveSourceIds, targetSourceTag.id);
        if (!sessionRef.current.mounted || sessionRef.current.space !== requestSpace) {
          return;
        }
        onMerged({
          targetTagId: targetSourceTag.id,
          targetTagName: targetSourceTag.name,
          mergedSourceCount: result.mergedTagCount,
        });
        onClose();
        return;
      }

      if (matchedExistingTarget) {
        const effectiveSourceIds = sourceTags.map((t) => t.id);
        const result = await mergeTagsAndNotify(
          requestSpace,
          effectiveSourceIds,
          matchedExistingTarget.id,
        );
        if (!sessionRef.current.mounted || sessionRef.current.space !== requestSpace) {
          return;
        }
        onMerged({
          targetTagId: matchedExistingTarget.id,
          targetTagName: matchedExistingTarget.name,
          mergedSourceCount: result.mergedTagCount,
        });
        onClose();
        return;
      }

      const atomic = await mergeTagsIntoNameAndNotify(
        requestSpace,
        sourceTags.map((t) => t.id),
        trimmedTarget,
      );
      if (!sessionRef.current.mounted || sessionRef.current.space !== requestSpace) {
        return;
      }
      onMerged({
        targetTagId: atomic.targetTagId,
        targetTagName: atomic.targetTagName,
        mergedSourceCount: atomic.mergedTagCount,
      });
      onClose();
    } catch (error) {
      const msg = error instanceof Error ? error.message : '合并标签失败';
      if (sessionRef.current.mounted && sessionRef.current.space === requestSpace) {
        setInlineError(msg);
        onError?.(msg);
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
      onClose={onClose}
      onPrimary={() => void handleConfirmMerge()}
      primaryDisabled={!canSubmit}
      primaryLabel={isSubmitting ? '合并中…' : '确认合并'}
      scrollable
      space={space}
      title="合并标签"
      visible={visible}
    >
      <View style={styles.content}>
        <View style={styles.section}>
          <Text style={styles.label}>将被合并的来源标签（{sourceTags.length} 个）</Text>
          <View style={styles.sourceChips}>
            {sourceTags.map((tag) => (
              <View key={tag.id} style={styles.sourceChip}>
                <Text numberOfLines={1} style={styles.sourceChipText}>
                  #{tag.name}
                  {typeof tag.imageCount === 'number' ? ` · ${tag.imageCount}` : ''}
                </Text>
              </View>
            ))}
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.label}>合并到目标标签</Text>
          {isLoadingCatalog && globalTags.length === 0 ? (
            <View style={styles.feedbackRow}>
              <ActivityIndicator color={colors.text.secondary} size="small" />
              <Text style={styles.feedbackText}>正在读取标签候选…</Text>
            </View>
          ) : catalogError ? (
            <View style={styles.feedbackRow}>
              <Text style={styles.errorText}>{catalogError}</Text>
              <Pressable accessibilityLabel="重试读取标签" accessibilityRole="button" hitSlop={8} onPress={reloadCatalog}>
                <Text style={styles.retryText}>重试</Text>
              </Pressable>
            </View>
          ) : null}
          <SmartCompletionInput
            allowCreate
            candidates={candidates}
            createActionLabel={(normalized) =>
              targetSourceTag && normalized.toLowerCase() === targetSourceTag.name.toLowerCase()
                ? `保留目标「#${normalized}」`
                : `选用新目标「#${normalized}」`
            }
            editable={!isSubmitting}
            labelPrefix="#"
            maxLength={TAG_NAME_MAX_LENGTH}
            onChangeText={(text) => {
              setTargetName(text);
              if (inlineError) setInlineError(null);
            }}
            onSelectCandidate={(item) => {
              setTargetName(item.candidate.label);
              if (inlineError) setInlineError(null);
              Keyboard.dismiss();
            }}
            onSubmitNew={(normalized) => {
              setTargetName(normalized);
              Keyboard.dismiss();
            }}
            placeholder="搜索已有标签，或输入新目标标签名"
            value={targetName}
          />
          {sourceTags.length >= 2 ? (
            <Text style={styles.helperHint}>
              提示：也可直接输入上述来源标签之一作为保留目标，其余标签会归并到它名下。
            </Text>
          ) : null}
        </View>

        {isTargetOneOfSources && !canMergeIntoSource ? (
          <View accessibilityRole="alert" style={styles.warnBox}>
            <Ionicons color={colors.semantic.warning} name="alert-circle-outline" size={15} />
            <Text style={styles.warnText}>目标标签不能与当前待合并的唯一来源标签相同。</Text>
          </View>
        ) : null}

        {trimmedTarget && (!isTargetOneOfSources || canMergeIntoSource) ? (
          <View style={styles.previewBox}>
            <Ionicons color={colors.primary.active} name="information-circle-outline" size={16} />
            <Text style={styles.previewText}>
              {matchedExistingTarget
                ? `所有关联素材将归并至已有标签「#${matchedExistingTarget.name}」，来源标签将被自动清理，素材本身完全保留。`
                : targetSourceTag
                  ? `将保留「#${targetSourceTag.name}」，其余 ${sourceTags.length - 1} 个来源标签的素材全部归并至该标签下。`
                  : `将创建新标签「#${trimmedTarget}」，并将全部来源标签的素材归并过去。`}
            </Text>
          </View>
        ) : null}

        {inlineError ? (
          <Text accessibilityLiveRegion="polite" accessibilityRole="alert" style={styles.errorText}>
            {inlineError}
          </Text>
        ) : null}
      </View>
    </AppDialog>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: rhythm.listCardGap,
  },
  section: {
    gap: rhythm.cardContentGap,
  },
  label: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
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
  retryText: {
    ...typography.textStyles.caption,
    color: colors.primary.active,
    fontWeight: '600',
  },
  sourceChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[1.5],
  },
  sourceChip: {
    backgroundColor: colors.background.soft,
    borderColor: colors.border.subtle,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1],
  },
  sourceChipText: {
    ...typography.textStyles.micro,
    color: colors.text.title,
    fontWeight: '600',
  },
  helperHint: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
  },
  warnBox: {
    alignItems: 'center',
    backgroundColor: colors.semantic.warningBackground,
    borderRadius: radius.md,
    flexDirection: 'row',
    gap: spacing[2],
    padding: spacing[3],
  },
  warnText: {
    ...typography.textStyles.micro,
    color: colors.text.primary,
    flex: 1,
    lineHeight: 18,
  },
  previewBox: {
    alignItems: 'flex-start',
    backgroundColor: colors.primary.weak,
    borderRadius: radius.md,
    flexDirection: 'row',
    gap: spacing[2],
    padding: spacing[3],
  },
  previewText: {
    ...typography.textStyles.micro,
    color: colors.primary.active,
    flex: 1,
    lineHeight: 18,
  },
  errorText: {
    ...typography.textStyles.caption,
    color: colors.semantic.danger,
  },
});
