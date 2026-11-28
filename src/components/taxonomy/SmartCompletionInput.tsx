import { Ionicons } from '@expo/vector-icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { colors, radius, rhythm, spacing, typography } from '../../design/tokens';
import {
  computeSmartCompletions,
  splitHighlightSegments,
  type CompletionBadgeTone,
  type CompletionCandidate,
  type CompletionResultItem,
} from '../../taxonomy';

export interface SmartCompletionInputProps<T> {
  value: string;
  onChangeText: (value: string) => void;
  candidates: readonly CompletionCandidate<T>[];
  onSelectCandidate: (item: CompletionResultItem<T>) => void;
  onSubmitNew?: (normalizedValue: string) => void;
  allowCreate?: boolean;
  allowSubmitOnConflict?: boolean;
  createActionLabel?: (normalizedValue: string) => string;
  placeholder?: string;
  maxLength?: number;
  editable?: boolean;
  autoFocus?: boolean;
  labelPrefix?: string;
  showListWhenEmpty?: boolean;
  showQuickAcceptPill?: boolean;
  showSimilarWarning?: boolean;
  maxListHeight?: number;
  maxResults?: number;
  submitDelimiterPattern?: RegExp;
  onDelimiterInput?: (rawValue: string) => void;
  conflictMessage?: (item: CompletionResultItem<T>) => string;
  emptyStateText?: string;
  testID?: string;
}

const DEFAULT_CREATE_LABEL = (normalized: string) => `创建「${normalized}」`;

function resolveBadgeStyles(tone?: CompletionBadgeTone) {
  switch (tone) {
    case 'accent':
      return {
        container: styles.badgeAccent,
        text: styles.badgeTextAccent,
      };
    case 'warning':
      return {
        container: styles.badgeWarning,
        text: styles.badgeTextWarning,
      };
    case 'danger':
      return {
        container: styles.badgeDanger,
        text: styles.badgeTextDanger,
      };
    default:
      return {
        container: styles.badgeNeutral,
        text: styles.badgeTextNeutral,
      };
  }
}

export function SmartCompletionInput<T>({
  value,
  onChangeText,
  candidates,
  onSelectCandidate,
  onSubmitNew,
  allowCreate = true,
  allowSubmitOnConflict = false,
  createActionLabel = DEFAULT_CREATE_LABEL,
  placeholder = '输入关键词，支持拼音与模糊补全',
  maxLength,
  editable = true,
  autoFocus = false,
  labelPrefix = '',
  showListWhenEmpty = false,
  showQuickAcceptPill = true,
  showSimilarWarning = true,
  maxListHeight = 188,
  maxResults = 16,
  submitDelimiterPattern,
  onDelimiterInput,
  conflictMessage,
  emptyStateText,
  testID,
}: SmartCompletionInputProps<T>) {
  const [isFocused, setIsFocused] = useState(false);
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (blurTimerRef.current) {
        clearTimeout(blurTimerRef.current);
      }
    },
    [],
  );

  const cancelBlurClose = () => {
    if (blurTimerRef.current) {
      clearTimeout(blurTimerRef.current);
      blurTimerRef.current = null;
    }
  };

  const completion = useMemo(
    () => computeSmartCompletions(candidates, value, { maxResults }),
    [candidates, maxResults, value]
  );

  const hasQuery = completion.normalizedQuery.length > 0;
  const canCreateRow = Boolean(
    allowCreate && onSubmitNew && hasQuery && !completion.exactMatch,
  );
  const shouldShowDropdown =
    editable &&
    (hasQuery || (showListWhenEmpty && isFocused && candidates.length > 0)) &&
    (completion.items.length > 0 || canCreateRow || Boolean(emptyStateText && hasQuery));

  const conflictExact =
    completion.exactMatch && completion.exactMatch.candidate.isConflict
      ? completion.exactMatch
      : null;

  const topQuickAccept =
    showQuickAcceptPill && hasQuery && !completion.exactMatch
      ? completion.topAutocomplete
      : null;

  const similarHintItems =
    showSimilarWarning && hasQuery && !completion.exactMatch
      ? completion.similarWarnings.filter(
          (item) => item.matchKind === 'typo' || item.candidate.isConflict,
        )
      : [];

  function handleChangeText(nextValue: string) {
    if (submitDelimiterPattern && onDelimiterInput && submitDelimiterPattern.test(nextValue)) {
      onDelimiterInput(nextValue);
      return;
    }
    onChangeText(nextValue);
  }

  function handleSubmitEditing() {
    if (!hasQuery) {
      return;
    }
    if (completion.exactMatch) {
      if (!completion.exactMatch.candidate.isConflict) {
        onSelectCandidate(completion.exactMatch);
        return;
      }
      if (allowSubmitOnConflict && onSubmitNew) {
        onSubmitNew(completion.normalizedQuery);
      }
      return;
    }
    if (allowCreate && onSubmitNew) {
      onSubmitNew(completion.normalizedQuery);
    } else if (completion.items.length > 0 && !completion.items[0].candidate.isConflict) {
      onSelectCandidate(completion.items[0]);
    }
  }

  return (
    <View style={styles.root}>
      <View
        style={[
          styles.inputRow,
          isFocused && styles.inputRowFocused,
          conflictExact && styles.inputRowConflict,
        ]}
      >
        <TextInput
          autoCapitalize="none"
          autoCorrect={false}
          autoFocus={autoFocus}
          editable={editable}
          maxLength={maxLength}
          onBlur={() => {
            cancelBlurClose();
            blurTimerRef.current = setTimeout(() => {
              setIsFocused(false);
            }, 160);
          }}
          onChangeText={handleChangeText}
          onFocus={() => {
            cancelBlurClose();
            setIsFocused(true);
          }}
          onSubmitEditing={handleSubmitEditing}
          placeholder={placeholder}
          placeholderTextColor={colors.text.placeholder}
          returnKeyType="done"
          selectionColor={colors.primary.default}
          style={styles.input}
          testID={testID}
          value={value}
        />

        {value.length > 0 && editable ? (
          <Pressable
            accessibilityLabel="清空输入"
            accessibilityRole="button"
            hitSlop={10}
            onPress={() => onChangeText('')}
            style={({ pressed }) => [styles.clearBtn, pressed && styles.pressed]}
          >
            <Ionicons color={colors.text.tertiary} name="close-circle" size={16} />
          </Pressable>
        ) : null}

        {allowCreate && onSubmitNew && hasQuery && (!conflictExact || allowSubmitOnConflict) ? (
          <Pressable
            accessibilityLabel={
              completion.exactMatch
                ? `选用 ${completion.exactMatch.candidate.label}`
                : `添加 ${completion.normalizedQuery}`
            }
            accessibilityRole="button"
            hitSlop={8}
            onPress={handleSubmitEditing}
            style={({ pressed }) => [styles.submitBtn, pressed && styles.pressed]}
          >
            <Ionicons
              color={colors.text.inverse}
              name={completion.exactMatch ? 'checkmark' : 'add'}
              size={16}
            />
          </Pressable>
        ) : null}
      </View>

      {topQuickAccept ? (
        <View style={styles.quickAcceptRow}>
          <Text style={styles.quickAcceptCaption}>智能补全：</Text>
          <Pressable
            accessibilityLabel={`一键补全 ${topQuickAccept.candidate.label}`}
            accessibilityRole="button"
            hitSlop={8}
            onPressIn={cancelBlurClose}
            onPress={() => onSelectCandidate(topQuickAccept)}
            style={({ pressed }) => [styles.quickAcceptPill, pressed && styles.pressed]}
          >
            <Text numberOfLines={1} style={styles.quickAcceptText}>
              ⇥ {labelPrefix}
              {topQuickAccept.candidate.label}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {conflictExact ? (
        <View accessibilityLiveRegion="polite" accessibilityRole="alert" style={styles.warningBanner}>
          <Ionicons color={colors.semantic.danger} name="alert-circle-outline" size={14} />
          <Text style={styles.warningBannerText}>
            {conflictMessage
              ? conflictMessage(conflictExact)
              : `已存在相同名称「${conflictExact.candidate.label}」`}
          </Text>
        </View>
      ) : similarHintItems.length > 0 ? (
        <View style={styles.similarStrip}>
          <Ionicons color={colors.semantic.warning} name="bulb-outline" size={13} />
          <Text numberOfLines={1} style={styles.similarLabel}>
            相似已有：
          </Text>
          <ScrollView
            contentContainerStyle={styles.similarChips}
            horizontal
            keyboardShouldPersistTaps="handled"
            showsHorizontalScrollIndicator={false}
          >
            {similarHintItems.map((item) => (
              <Pressable
                key={item.candidate.id}
                accessibilityLabel={`选用相似项 ${labelPrefix}${item.candidate.label}`}
                accessibilityRole="button"
                hitSlop={10}
                onPressIn={cancelBlurClose}
                onPress={() => onSelectCandidate(item)}
                style={({ pressed }) => [styles.similarChip, pressed && styles.pressed]}
              >
                <Text numberOfLines={1} style={styles.similarChipText}>
                  {labelPrefix}
                  {item.candidate.label}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ) : null}

      {shouldShowDropdown ? (
        <View style={styles.dropdownPanel}>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
            showsVerticalScrollIndicator={false}
            style={{ maxHeight: maxListHeight }}
          >
            {completion.items.map((item, idx) => {
              const segments = splitHighlightSegments(
                item.candidate.label,
                item.highlightRanges,
              );
              const badgeStyles = resolveBadgeStyles(item.candidate.badgeTone);
              const isLastRow = idx === completion.items.length - 1 && !canCreateRow;

              return (
                <Pressable
                  key={item.candidate.id}
                  accessibilityLabel={`${labelPrefix}${item.candidate.label}${item.candidate.badge ? `，${item.candidate.badge}` : ''}${item.candidate.meta ? `，${item.candidate.meta}` : ''}`}
                  accessibilityRole="button"
                  onPressIn={cancelBlurClose}
                  onPress={() => onSelectCandidate(item)}
                  style={({ pressed }) => [
                    styles.optionRow,
                    !isLastRow && styles.optionRowDivider,
                    item.isExact && styles.optionRowExact,
                    pressed && styles.optionRowPressed,
                  ]}
                >
                  <View style={styles.optionLeft}>
                    <Text numberOfLines={1} style={styles.optionLabel}>
                      {labelPrefix ? (
                        <Text style={styles.optionPrefix}>{labelPrefix}</Text>
                      ) : null}
                      {segments.map((seg, segIdx) => (
                        <Text
                          key={`${item.candidate.id}-${segIdx}`}
                          style={seg.highlighted ? styles.optionHighlight : undefined}
                        >
                          {seg.text}
                        </Text>
                      ))}
                    </Text>
                    {item.candidate.badge ? (
                      <View style={[styles.badge, badgeStyles.container]}>
                        <Text numberOfLines={1} style={[styles.badgeText, badgeStyles.text]}>
                          {item.candidate.badge}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  <View style={styles.optionRight}>
                    {item.candidate.meta ? (
                      <Text numberOfLines={1} style={styles.optionMeta}>
                        {item.candidate.meta}
                      </Text>
                    ) : null}
                    <Ionicons
                      color={
                        item.candidate.isConflict
                          ? colors.semantic.warning
                          : colors.text.tertiary
                      }
                      name={
                        item.candidate.isConflict
                          ? 'alert-circle-outline'
                          : 'return-down-back-outline'
                      }
                      size={14}
                    />
                  </View>
                </Pressable>
              );
            })}

            {canCreateRow && onSubmitNew ? (
              <Pressable
                accessibilityLabel={createActionLabel(completion.normalizedQuery)}
                accessibilityRole="button"
                onPressIn={cancelBlurClose}
                onPress={() => onSubmitNew(completion.normalizedQuery)}
                style={({ pressed }) => [styles.createRow, pressed && styles.optionRowPressed]}
              >
                <Ionicons color={colors.primary.default} name="add-circle-outline" size={16} />
                <Text numberOfLines={1} style={styles.createRowText}>
                  {createActionLabel(completion.normalizedQuery)}
                </Text>
              </Pressable>
            ) : completion.items.length === 0 && emptyStateText ? (
              <Text style={styles.emptyText}>{emptyStateText}</Text>
            ) : null}
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: rhythm.microGap,
  },
  inputRow: {
    alignItems: 'center',
    backgroundColor: colors.background.input,
    borderColor: colors.border.default,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[1.5],
    minHeight: 44,
    paddingHorizontal: spacing[3],
  },
  inputRowFocused: {
    borderColor: colors.primary.default,
    borderWidth: 1,
  },
  inputRowConflict: {
    borderColor: colors.semantic.danger,
    borderWidth: 1,
  },
  input: {
    ...typography.textStyles.body,
    color: colors.text.title,
    flex: 1,
    includeFontPadding: false,
    minHeight: 42,
    minWidth: 0,
    paddingVertical: 0,
    textAlignVertical: 'center',
  },
  quickAcceptRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[1.5],
    paddingHorizontal: spacing[1],
  },
  quickAcceptCaption: {
    ...typography.textStyles.micro,
    color: colors.text.tertiary,
  },
  quickAcceptPill: {
    backgroundColor: colors.background.soft,
    borderColor: colors.border.default,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexShrink: 1,
    maxWidth: '78%',
    minHeight: 28,
    justifyContent: 'center',
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1],
  },
  quickAcceptText: {
    ...typography.textStyles.micro,
    color: colors.text.primary,
    fontWeight: '600',
  },
  clearBtn: {
    alignItems: 'center',
    height: 24,
    justifyContent: 'center',
    width: 24,
  },
  submitBtn: {
    alignItems: 'center',
    backgroundColor: colors.primary.default,
    borderRadius: radius.pill,
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
  warningBanner: {
    alignItems: 'center',
    backgroundColor: colors.semantic.dangerBackground,
    borderRadius: radius.sm,
    flexDirection: 'row',
    gap: spacing[1.5],
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  warningBannerText: {
    ...typography.textStyles.caption,
    color: colors.semantic.danger,
    flex: 1,
  },
  similarStrip: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[1.5],
    paddingHorizontal: spacing[1],
  },
  similarLabel: {
    ...typography.textStyles.micro,
    color: colors.semantic.warning,
    fontWeight: '600',
  },
  similarChips: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[1.5],
  },
  similarChip: {
    backgroundColor: colors.semantic.warningBackground,
    borderRadius: radius.pill,
    minHeight: 24,
    justifyContent: 'center',
    paddingHorizontal: spacing[2],
    paddingVertical: 2,
  },
  similarChipText: {
    ...typography.textStyles.micro,
    color: colors.text.primary,
    fontWeight: '600',
    maxWidth: 140,
  },
  dropdownPanel: {
    backgroundColor: colors.background.surface,
    borderColor: colors.border.default,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  optionRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    justifyContent: 'space-between',
    minHeight: 44,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  optionRowDivider: {
    borderBottomColor: colors.border.divider,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  optionRowExact: {
    backgroundColor: colors.background.soft,
  },
  optionRowPressed: {
    backgroundColor: colors.background.tag,
  },
  optionLeft: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: spacing[1.5],
    minWidth: 0,
  },
  optionPrefix: {
    color: colors.text.tertiary,
    fontWeight: '500',
  },
  optionLabel: {
    ...typography.textStyles.body,
    color: colors.text.title,
    flexShrink: 1,
  },
  optionHighlight: {
    color: colors.primary.active,
    fontWeight: '700',
  },
  optionRight: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[1.5],
  },
  optionMeta: {
    ...typography.textStyles.micro,
    color: colors.text.tertiary,
  },
  badge: {
    borderRadius: radius.pill,
    paddingHorizontal: spacing[1.5],
    paddingVertical: 2,
  },
  badgeNeutral: {
    backgroundColor: colors.background.soft,
  },
  badgeTextNeutral: {
    color: colors.text.secondary,
  },
  badgeAccent: {
    backgroundColor: colors.primary.weak,
  },
  badgeTextAccent: {
    color: colors.primary.active,
  },
  badgeWarning: {
    backgroundColor: colors.semantic.warningBackground,
  },
  badgeTextWarning: {
    color: colors.semantic.warning,
  },
  badgeDanger: {
    backgroundColor: colors.semantic.dangerBackground,
  },
  badgeTextDanger: {
    color: colors.semantic.danger,
  },
  badgeText: {
    ...typography.textStyles.micro,
    fontWeight: '600',
  },
  createRow: {
    alignItems: 'center',
    borderTopColor: colors.border.divider,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[2],
    minHeight: 44,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  createRowText: {
    ...typography.textStyles.bodyStrong,
    color: colors.primary.active,
    flex: 1,
  },
  emptyText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[3],
  },
  pressed: {
    opacity: 0.72,
  },
});
