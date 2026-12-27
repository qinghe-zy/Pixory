import { Ionicons } from '@expo/vector-icons';
import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, Platform, Pressable, StyleSheet, Text, TextInput, View, type ListRenderItemInfo } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { AiProviderModelRecord } from '../../ai/types';
import { colors, metrics, radius, rhythm, spacing, typography } from '../../design/tokens';
import { InWindowModal as Modal } from '../InWindowModal';

export interface FilterAndRankModelsInput {
  models: AiProviderModelRecord[];
  query: string;
  selectedModelId: string | null | undefined;
}

export function filterAndRankModelsForSheet({
  models,
  query,
  selectedModelId,
}: FilterAndRankModelsInput): AiProviderModelRecord[] {
  const normalizedQuery = query.trim().toLowerCase();
  const filtered = normalizedQuery
    ? models.filter(
        (item) =>
          item.displayName.toLowerCase().includes(normalizedQuery) ||
          item.modelId.toLowerCase().includes(normalizedQuery),
      )
    : models;

  return [...filtered].sort((a, b) => {
    const aSelected = a.modelId === selectedModelId ? 1 : 0;
    const bSelected = b.modelId === selectedModelId ? 1 : 0;
    if (aSelected !== bSelected) return bSelected - aSelected;

    const aVerified = a.labels.includes('Verified') ? 1 : 0;
    const bVerified = b.labels.includes('Verified') ? 1 : 0;
    if (aVerified !== bVerified) return bVerified - aVerified;

    return 0;
  });
}

interface AiModelSelectorSheetProps {
  visible: boolean;
  title: string;
  subtitle?: string;
  models: AiProviderModelRecord[];
  selectedModelId: string | null | undefined;
  selectionMode?: boolean;
  selectedModelKeys?: string[];
  buildModelKey?: (model: AiProviderModelRecord) => string;
  isProtectedModel?: (model: AiProviderModelRecord) => boolean;
  onClose: () => void;
  onSelectModel: (model: AiProviderModelRecord) => void;
  onLongPressModel?: (model: AiProviderModelRecord) => void;
  onToggleModelSelection?: (model: AiProviderModelRecord) => void;
  onDeleteSingleModel?: (model: AiProviderModelRecord) => void;
  onBatchDeleteSelected?: () => void;
  onBatchDeleteSameProvider?: () => void;
  onClearSelection?: () => void;
}

export const AiModelSelectorSheet = memo(function AiModelSelectorSheet({
  visible,
  title,
  subtitle,
  models,
  selectedModelId,
  selectionMode = false,
  selectedModelKeys = [],
  buildModelKey,
  isProtectedModel,
  onClose,
  onSelectModel,
  onLongPressModel,
  onToggleModelSelection,
  onDeleteSingleModel,
  onBatchDeleteSelected,
  onBatchDeleteSameProvider,
  onClearSelection,
}: AiModelSelectorSheetProps) {
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!visible) {
      setQuery('');
    }
  }, [visible]);

  const rankedModels = useMemo(
    () => filterAndRankModelsForSheet({ models, query, selectedModelId }),
    [models, query, selectedModelId],
  );

  const selectedKeySet = useMemo(() => new Set(selectedModelKeys), [selectedModelKeys]);

  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<AiProviderModelRecord>) => {
      const isSelected = item.modelId === selectedModelId;
      const modelKey = buildModelKey ? buildModelKey(item) : `${item.providerId}:${item.modelId}`;
      const isCheckedForDelete = selectedKeySet.has(modelKey);
      const isProtected = isProtectedModel ? isProtectedModel(item) : true;
      const isVerified = item.labels.includes('Verified');
      const showSubId = item.displayName !== item.modelId;

      return (
        <Pressable
          accessibilityRole="button"
          onLongPress={() => {
            if (!isProtected && onLongPressModel) {
              onLongPressModel(item);
            }
          }}
          onPress={() => {
            if (selectionMode && onToggleModelSelection) {
              if (!isProtected) {
                onToggleModelSelection(item);
              }
              return;
            }
            onSelectModel(item);
          }}
          style={({ pressed }) => [
            styles.modelRow,
            isSelected && !selectionMode && styles.modelRowSelected,
            isCheckedForDelete && styles.modelRowDeleteChecked,
            pressed && styles.rowPressed,
          ]}
        >
          <View style={styles.modelMain}>
            <View style={styles.modelTitleLine}>
              <Text
                numberOfLines={1}
                style={[styles.modelName, isSelected && !selectionMode && styles.modelNameSelected]}
              >
                {item.displayName}
              </Text>
              {isVerified ? (
                <View style={styles.verifiedTag}>
                  <Text style={styles.verifiedTagText}>已验证</Text>
                </View>
              ) : null}
              {item.supportsThinking ? (
                <View style={styles.capTag}>
                  <Text style={styles.capTagText}>推理</Text>
                </View>
              ) : null}
              {item.supportsVision ? (
                <View style={styles.capTag}>
                  <Text style={styles.capTagText}>视觉</Text>
                </View>
              ) : null}
            </View>
            {showSubId ? (
              <Text numberOfLines={1} style={styles.modelSubId}>
                {item.modelId}
              </Text>
            ) : null}
          </View>

          <View style={styles.rowRightActions}>
            {!selectionMode && !isProtected && onDeleteSingleModel ? (
              <Pressable
                accessibilityLabel={`删除模型 ${item.displayName}`}
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => onDeleteSingleModel(item)}
                style={({ pressed }) => [styles.singleDeleteBtn, pressed && styles.rowPressed]}
              >
                <Ionicons color={colors.list.inkMuted} name="trash-outline" size={15} />
              </Pressable>
            ) : null}

            {selectionMode ? (
              isProtected ? (
                <Text style={styles.protectedHint}>内置</Text>
              ) : (
                <Ionicons
                  color={isCheckedForDelete ? colors.list.terracotta : colors.list.inkMuted}
                  name={isCheckedForDelete ? 'checkmark-circle' : 'ellipse-outline'}
                  size={20}
                />
              )
            ) : isSelected ? (
              <View style={styles.selectedCheck}>
                <Ionicons color="#FFFFFF" name="checkmark" size={12} />
              </View>
            ) : null}
          </View>
        </Pressable>
      );
    },
    [
      buildModelKey,
      isProtectedModel,
      onDeleteSingleModel,
      onLongPressModel,
      onSelectModel,
      onToggleModelSelection,
      selectedKeySet,
      selectedModelId,
      selectionMode,
    ],
  );

  const keyExtractor = useCallback((item: AiProviderModelRecord) => item.id, []);

  return (
    <Modal animationType="slide" onRequestClose={onClose} transparent visible={visible}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'padding'}
        style={styles.overlay}
      >
        <Pressable accessibilityLabel="关闭模型选择面板" onPress={onClose} style={StyleSheet.absoluteFill} />
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, spacing[4]) }]}>
          <View style={styles.handle} />

          <View style={styles.header}>
            <View style={styles.headerTitleCol}>
              <View style={styles.titleLine}>
                <Text style={styles.title}>{title}</Text>
                <View style={styles.countPill}>
                  <Text style={styles.countPillText}>{`${rankedModels.length}/${models.length}`}</Text>
                </View>
              </View>
              {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
            </View>
            <Pressable
              accessibilityLabel="关闭"
              accessibilityRole="button"
              hitSlop={8}
              onPress={onClose}
              style={({ pressed }) => [styles.closeBtn, pressed && styles.rowPressed]}
            >
              <Ionicons color={colors.list.inkSecondary} name="close" size={20} />
            </Pressable>
          </View>

          {models.length > 5 ? (
            <View style={styles.searchWrap}>
              <Ionicons color={colors.list.inkMuted} name="search-outline" size={16} />
              <TextInput
                autoCapitalize="none"
                autoCorrect={false}
                onChangeText={setQuery}
                placeholder="搜索模型名称或 ID（支持百级列表秒筛）"
                placeholderTextColor={colors.list.inkMuted}
                selectionColor={colors.list.inkPrimary}
                style={styles.searchInput}
                value={query}
              />
              {query ? (
                <Pressable
                  accessibilityLabel="清空搜索"
                  hitSlop={8}
                  onPress={() => setQuery('')}
                  style={({ pressed }) => pressed && styles.rowPressed}
                >
                  <Ionicons color={colors.list.inkMuted} name="close-circle" size={16} />
                </Pressable>
              ) : null}
            </View>
          ) : null}

          {selectionMode ? (
            <View style={styles.batchBar}>
              <Text style={styles.batchCountText}>{`已选 ${selectedModelKeys.length} 项`}</Text>
              <View style={styles.batchActions}>
                {onBatchDeleteSelected ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={onBatchDeleteSelected}
                    style={({ pressed }) => [styles.batchDangerBtn, pressed && styles.rowPressed]}
                  >
                    <Text style={styles.batchDangerText}>批量删除</Text>
                  </Pressable>
                ) : null}
                {onBatchDeleteSameProvider ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={onBatchDeleteSameProvider}
                    style={({ pressed }) => [styles.batchDangerBtn, pressed && styles.rowPressed]}
                  >
                    <Text style={styles.batchDangerText}>删除同一来源</Text>
                  </Pressable>
                ) : null}
                {onClearSelection ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={onClearSelection}
                    style={({ pressed }) => [styles.batchCancelBtn, pressed && styles.rowPressed]}
                  >
                    <Text style={styles.batchCancelText}>完成</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          ) : null}

          <FlatList
            contentContainerStyle={styles.listContent}
            data={rankedModels}
            initialNumToRender={16}
            keyExtractor={keyExtractor}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={
              <View style={styles.emptyBox}>
                <Ionicons color={colors.list.inkMuted} name="cube-outline" size={26} />
                <Text style={styles.emptyTitle}>
                  {query.trim() ? '未找到匹配模型' : '暂无可用模型'}
                </Text>
                <Text style={styles.emptySub}>
                  {query.trim()
                    ? '可尝试换个关键词，或在高级设置中手动添加模型 ID。'
                    : '请先填入 API Key 并点击「刷新模型列表」或手动添加。'}
                </Text>
              </View>
            }
            maxToRenderPerBatch={24}
            renderItem={renderItem}
            showsVerticalScrollIndicator={false}
            style={styles.list}
            windowSize={7}
          />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
});

const styles = StyleSheet.create({
  overlay: {
    backgroundColor: 'rgba(18, 18, 20, 0.42)',
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.list.paperCanvas,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    gap: spacing[3],
    maxHeight: '78%',
    minHeight: 320,
    paddingHorizontal: spacing[4],
    paddingTop: spacing[3],
  },
  handle: {
    alignSelf: 'center',
    backgroundColor: colors.list.borderMedium,
    borderRadius: radius.pill,
    height: 4,
    width: 38,
  },
  header: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: spacing[2],
    justifyContent: 'space-between',
  },
  headerTitleCol: {
    flex: 1,
    gap: 3,
  },
  titleLine: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
  },
  title: {
    ...typography.textStyles.sectionTitle,
    color: colors.list.inkPrimary,
  },
  countPill: {
    backgroundColor: colors.list.paperStamp,
    borderRadius: radius.pill,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  countPillText: {
    color: colors.list.inkSecondary,
    fontFamily: typography.family.mono,
    fontSize: 11,
    includeFontPadding: false,
  },
  subtitle: {
    ...typography.textStyles.caption,
    color: colors.list.inkSecondary,
  },
  closeBtn: {
    alignItems: 'center',
    borderRadius: radius.pill,
    height: metrics.minTouchSize,
    justifyContent: 'center',
    marginRight: -8,
    marginTop: -6,
    width: metrics.minTouchSize,
  },
  searchWrap: {
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderColor: colors.list.borderSubtle,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[2],
    minHeight: 40,
    paddingHorizontal: spacing[3],
  },
  searchInput: {
    ...typography.createSingleLineInputStyle(13),
    color: colors.list.inkPrimary,
    flex: 1,
    paddingVertical: 0,
  },
  batchBar: {
    alignItems: 'center',
    backgroundColor: colors.list.paperPlate,
    borderColor: colors.list.borderSubtle,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  batchCountText: {
    ...typography.textStyles.caption,
    color: colors.list.inkPrimary,
    fontWeight: '600',
  },
  batchActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
  },
  batchDangerBtn: {
    backgroundColor: colors.list.terracottaSoft,
    borderRadius: radius.sm,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  batchDangerText: {
    color: colors.list.terracotta,
    fontSize: 11,
    fontWeight: '600',
  },
  batchCancelBtn: {
    backgroundColor: '#FFFFFF',
    borderColor: colors.list.borderSubtle,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  batchCancelText: {
    color: colors.list.inkSecondary,
    fontSize: 11,
    fontWeight: '500',
  },
  list: {
    flexGrow: 0,
  },
  listContent: {
    gap: rhythm.microGap,
    paddingBottom: spacing[3],
  },
  modelRow: {
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderColor: colors.list.hairline,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[2],
    justifyContent: 'space-between',
    minHeight: 48,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  modelRowSelected: {
    backgroundColor: '#FCFBF7',
    borderColor: colors.list.inkPrimary,
    borderWidth: 1,
  },
  modelRowDeleteChecked: {
    backgroundColor: '#FFF7F5',
    borderColor: colors.list.terracotta,
  },
  rowPressed: {
    opacity: 0.75,
  },
  modelMain: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  modelTitleLine: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'nowrap',
    gap: 6,
  },
  modelName: {
    color: colors.list.inkBody,
    flexShrink: 1,
    fontFamily: typography.family.mono,
    fontSize: 13,
    includeFontPadding: false,
  },
  modelNameSelected: {
    color: colors.list.inkPrimary,
    fontFamily: typography.family.monoBold,
  },
  modelSubId: {
    color: colors.list.inkMuted,
    fontFamily: typography.family.mono,
    fontSize: 11,
    includeFontPadding: false,
  },
  verifiedTag: {
    backgroundColor: 'rgba(54, 131, 103, 0.12)',
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  verifiedTagText: {
    color: colors.semantic.taskSuccess,
    fontSize: 10,
    fontWeight: '600',
  },
  capTag: {
    backgroundColor: colors.list.paperStamp,
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  capTagText: {
    color: colors.list.inkSecondary,
    fontSize: 10,
    fontWeight: '500',
  },
  rowRightActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
  },
  singleDeleteBtn: {
    alignItems: 'center',
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
  protectedHint: {
    color: colors.list.inkMuted,
    fontSize: 11,
  },
  selectedCheck: {
    alignItems: 'center',
    backgroundColor: colors.list.inkPrimary,
    borderRadius: 9,
    height: 18,
    justifyContent: 'center',
    width: 18,
  },
  emptyBox: {
    alignItems: 'center',
    gap: spacing[2],
    paddingHorizontal: spacing[5],
    paddingVertical: spacing[8],
  },
  emptyTitle: {
    ...typography.textStyles.bodyStrong,
    color: colors.list.inkPrimary,
  },
  emptySub: {
    ...typography.textStyles.caption,
    color: colors.list.inkSecondary,
    textAlign: 'center',
  },
});
