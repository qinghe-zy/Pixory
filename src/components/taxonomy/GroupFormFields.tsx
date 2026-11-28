import { Ionicons } from '@expo/vector-icons';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { isUncategorizedGroupType } from '../../constants/groups';
import { DESCRIPTION_MAX_LENGTH, GROUP_NAME_MAX_LENGTH } from '../../constants/limits';
import type { IpRecord, PixorySpace } from '../../database';
import { colors, metrics, radius, rhythm, shadows, spacing, typography } from '../../design/tokens';
import { useGroupNameSuggestions } from '../../hooks/taxonomy/useGroupNameSuggestions';
import { buildGroupNameCandidates } from '../../taxonomy';
import { GroupCategoryPicker } from './GroupCategoryPicker';
import { SmartCompletionInput } from './SmartCompletionInput';

export interface GroupFormFieldsProps {
  space: PixorySpace;
  ipId: number | null;
  ipName?: string;
  availableIps?: readonly IpRecord[];
  isLoadingIps?: boolean;
  ipsErrorMessage?: string | null;
  onRetryLoadIps?: () => void;
  onSelectIp?: (ipId: number) => void;
  excludeGroupId?: number | null;
  name: string;
  onChangeName: (value: string) => void;
  categoryType: string;
  onChangeCategoryType: (value: string) => void;
  description: string;
  onChangeDescription: (value: string) => void;
  editable?: boolean;
}

export function GroupFormFields({
  space,
  ipId,
  ipName,
  availableIps = [],
  isLoadingIps = false,
  ipsErrorMessage = null,
  onRetryLoadIps,
  onSelectIp,
  excludeGroupId = null,
  name,
  onChangeName,
  categoryType,
  onChangeCategoryType,
  description,
  onChangeDescription,
  editable = true,
}: GroupFormFieldsProps) {
  const [isIpDropdownOpen, setIsIpDropdownOpen] = useState(false);

  const { catalog: groupNameCatalog } = useGroupNameSuggestions(space, {
    ipId,
    excludeGroupId,
    enabled: true,
  });

  const groupNameCandidates = useMemo(
    () => buildGroupNameCandidates(groupNameCatalog),
    [groupNameCatalog]
  );

  const canChangeIp = Boolean(onSelectIp && availableIps.length > 0);
  const resolvedIpLabel = useMemo(() => {
    if (ipId != null) {
      const matched = availableIps.find((item) => item.id === ipId);
      if (matched) return matched.name;
      if (ipName) return ipName;
      return `IP #${ipId}`;
    }
    return ipName ?? '请选择所属 IP';
  }, [availableIps, ipId, ipName]);

  return (
    <View style={styles.formContainer}>
      {/* 所属 IP */}
      <View style={styles.fieldGroup}>
        <View style={styles.labelRow}>
          <Text style={styles.fieldLabel}>所属 IP</Text>
          {canChangeIp ? <Text style={styles.labelHint}>点击切换</Text> : null}
        </View>
        {canChangeIp ? (
          <View style={styles.ipSelectWrap}>
            <Pressable
              accessibilityLabel={`所属 IP：${resolvedIpLabel}，点击切换`}
              accessibilityRole="button"
              accessibilityState={{ expanded: isIpDropdownOpen, disabled: !editable }}
              disabled={!editable}
              onPress={() => setIsIpDropdownOpen((prev) => !prev)}
              style={({ pressed }) => [styles.fieldCard, styles.ipSelectRow, pressed && styles.pressed]}
            >
              <Text numberOfLines={1} style={[styles.readonlyText, ipId == null && styles.placeholderText]}>
                {resolvedIpLabel}
              </Text>
              <Ionicons
                color={colors.text.secondary}
                name={isIpDropdownOpen ? 'chevron-up' : 'chevron-down'}
                size={16}
              />
            </Pressable>
            {isIpDropdownOpen ? (
              <View style={styles.ipDropdown}>
                <ScrollView keyboardShouldPersistTaps="handled" nestedScrollEnabled style={styles.ipDropdownScroll}>
                  {availableIps.map((item) => {
                    const selected = item.id === ipId;
                    return (
                      <Pressable
                        key={item.id}
                        accessibilityLabel={`选择所属 IP：${item.name}`}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        onPress={() => {
                          onSelectIp?.(item.id);
                          setIsIpDropdownOpen(false);
                        }}
                        style={({ pressed }) => [
                          styles.ipOptionRow,
                          selected && styles.ipOptionRowSelected,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text numberOfLines={1} style={[styles.ipOptionText, selected && styles.ipOptionTextSelected]}>
                          {item.name}
                        </Text>
                        {selected ? <Ionicons color={colors.primary.default} name="checkmark" size={16} /> : null}
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </View>
            ) : null}
          </View>
        ) : onSelectIp && isLoadingIps ? (
          <View style={[styles.fieldCard, styles.feedbackCardRow]}>
            <ActivityIndicator color={colors.text.secondary} size="small" />
            <Text style={styles.feedbackCardText}>正在读取 IP 列表…</Text>
          </View>
        ) : onSelectIp && ipsErrorMessage ? (
          <View style={[styles.fieldCard, styles.feedbackCardRow]}>
            <Text style={styles.errorCardText}>{ipsErrorMessage}</Text>
            {onRetryLoadIps ? (
              <Pressable accessibilityLabel="重试读取 IP 列表" accessibilityRole="button" hitSlop={8} onPress={onRetryLoadIps}>
                <Text style={styles.retryCardText}>重试</Text>
              </Pressable>
            ) : null}
          </View>
        ) : onSelectIp ? (
          <View style={[styles.fieldCard, styles.feedbackCardRow]}>
            <Ionicons color={colors.text.tertiary} name="albums-outline" size={16} />
            <Text style={styles.feedbackCardText}>当前空间还没有 IP，请先创建 IP 后再新建分组</Text>
          </View>
        ) : (
          <View style={[styles.fieldCard, styles.readonlyRow]}>
            <Text numberOfLines={1} style={styles.readonlyText}>
              {resolvedIpLabel}
            </Text>
          </View>
        )}
      </View>

      {/* 分组名称（带 IDE 级智能补全 & 同 IP 防重） */}
      <View style={styles.fieldGroup}>
        <View style={styles.labelRow}>
          <Text style={styles.fieldLabel}>分组名称</Text>
          <Text style={styles.labelHint}>智能防重 · 支持跨 IP 常用名补全</Text>
        </View>
        <SmartCompletionInput
          allowCreate={false}
          candidates={groupNameCandidates}
          conflictMessage={(item) => `当前 IP 下已存在同名分组「${item.candidate.label}」，请换一个名称`}
          editable={editable}
          maxLength={GROUP_NAME_MAX_LENGTH}
          onChangeText={onChangeName}
          onSelectCandidate={(item) => {
            if (item.candidate.isConflict) {
              return;
            }
            onChangeName(item.candidate.label);
            if (
              isUncategorizedGroupType(categoryType) &&
              item.candidate.data.existingType &&
              !isUncategorizedGroupType(item.candidate.data.existingType)
            ) {
              onChangeCategoryType(item.candidate.data.existingType);
            }
          }}
          placeholder="例如：2026 夏季、夜景场景、海报KV"
          showQuickAcceptPill
          showSimilarWarning
          value={name}
        />
      </View>

      {/* 分组分类（可选，内置 + 历史自定义分类自动记忆复用） */}
      <View style={styles.fieldGroup}>
        <View style={styles.labelRow}>
          <Text style={styles.fieldLabel}>分组分类</Text>
          <Text style={styles.labelHint}>可选 · 自动记忆历史自定义分类</Text>
        </View>
        <View style={[styles.fieldCard, styles.pickerCard]}>
          <GroupCategoryPicker
            editable={editable}
            onChange={onChangeCategoryType}
            space={space}
            value={categoryType}
          />
        </View>
      </View>

      {/* 分组描述 */}
      <View style={styles.fieldGroup}>
        <View style={styles.labelRow}>
          <Text style={styles.fieldLabel}>分组描述</Text>
          <Text style={styles.labelHint}>可选</Text>
        </View>
        <View style={[styles.fieldCard, styles.textareaCard]}>
          <TextInput
            editable={editable}
            maxLength={DESCRIPTION_MAX_LENGTH}
            multiline
            onChangeText={onChangeDescription}
            placeholder="例如：活动主视觉、角色立绘、社媒图。"
            placeholderTextColor={colors.text.placeholder}
            selectionColor={colors.primary.default}
            style={styles.textarea}
            textAlignVertical="top"
            value={description}
          />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  formContainer: {
    gap: rhythm.entryCardGap,
  },
  fieldGroup: {
    gap: rhythm.fieldContentGap,
  },
  labelRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: spacing[2],
  },
  fieldLabel: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  labelHint: {
    ...typography.textStyles.micro,
    color: colors.text.tertiary,
    flexShrink: 1,
  },
  fieldCard: {
    backgroundColor: colors.background.surface,
    borderColor: colors.border.subtle,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    ...shadows.sm,
  },
  feedbackCardRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    justifyContent: 'space-between',
    minHeight: metrics.minTouchSize,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  feedbackCardText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    flex: 1,
  },
  errorCardText: {
    ...typography.textStyles.caption,
    color: colors.semantic.danger,
    flex: 1,
  },
  retryCardText: {
    ...typography.textStyles.caption,
    color: colors.primary.active,
    fontWeight: '600',
  },
  readonlyRow: {
    alignItems: 'center',
    flexDirection: 'row',
    minHeight: 44,
    paddingHorizontal: spacing[3],
  },
  readonlyText: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.title,
    flex: 1,
    includeFontPadding: false,
  },
  placeholderText: {
    color: colors.text.placeholder,
    fontWeight: '400',
  },
  ipSelectWrap: {
    gap: spacing[1.5],
  },
  ipSelectRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 44,
    paddingHorizontal: spacing[3],
  },
  ipDropdown: {
    backgroundColor: colors.background.surface,
    borderColor: colors.border.default,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  ipDropdownScroll: {
    maxHeight: 176,
  },
  ipOptionRow: {
    alignItems: 'center',
    borderBottomColor: colors.border.divider,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 42,
    paddingHorizontal: spacing[3],
  },
  ipOptionRowSelected: {
    backgroundColor: colors.background.soft,
  },
  ipOptionText: {
    ...typography.textStyles.body,
    color: colors.text.primary,
    flex: 1,
  },
  ipOptionTextSelected: {
    fontWeight: '700',
  },
  pickerCard: {
    padding: spacing[3],
  },
  textareaCard: {
    padding: spacing[3],
  },
  textarea: {
    ...typography.textStyles.body,
    color: colors.text.title,
    minHeight: 72,
    padding: 0,
  },
  pressed: {
    opacity: 0.76,
  },
});
