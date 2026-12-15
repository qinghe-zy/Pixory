import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import Animated, { FadeIn, FadeOut, SlideInRight, SlideOutRight, useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { PixorySpace } from '../database';
import { colors, radius, rhythm, shadows, spacing, typography } from '../design/tokens';
import { InWindowModal as Modal } from './InWindowModal';
import { PersonalStealthCurtain } from './PersonalStealthCurtain';

export interface AssetFilterDrawerProps {
  onClose: () => void;
  visible: boolean;
  children: ReactNode;
  space?: PixorySpace;
  scrollable?: boolean;
  title?: string;
  resultCount?: number;
  activeFilterCount?: number;
  onResetAll?: () => void;
}

export interface FilterMenuButtonProps {
  active?: boolean;
  label: string;
  onPress: () => void;
}

/**
 * Shared section row trigger button inside gallery filter drawers.
 */
export function FilterMenuButton({ active = false, label, onPress }: FilterMenuButtonProps) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ expanded: active }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.menuButton,
        active && styles.menuButtonActive,
        pressed && styles.pressed,
      ]}
    >
      <Text
        numberOfLines={1}
        style={[styles.menuButtonText, active && styles.menuButtonTextActive]}
      >
        {label}
      </Text>
      <Ionicons
        color={active ? colors.text.inverse : colors.text.secondary}
        name="chevron-down"
        size={14}
      />
    </Pressable>
  );
}

export interface FilterTagOption {
  id: number;
  name: string;
  count?: number;
}

export interface FilterTagSearchListProps {
  tags: readonly FilterTagOption[];
  selectedTagIds: readonly number[];
  onToggleTag: (tagId: number) => void;
  maxHeight?: number;
  visible?: boolean;
  loading?: boolean;
  errorMessage?: string | null;
  onRetry?: () => void;
}

export function FilterOptionChip({
  label,
  onPress,
  selected,
}: {
  label: string;
  onPress: () => void;
  selected: boolean;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      hitSlop={6}
      onPress={onPress}
      style={({ pressed }) => [
        styles.optionChip,
        selected ? styles.optionChipActive : null,
        pressed && styles.pressed,
      ]}
    >
      <Text
        numberOfLines={1}
        style={[styles.optionChipText, selected ? styles.optionChipTextActive : null]}
      >
        {label}
      </Text>
      {selected ? <Ionicons color={colors.primary.active} name="checkmark-circle" size={14} /> : null}
    </Pressable>
  );
}

export function FilterOptionRow({
  label,
  onPress,
  selected,
}: {
  label: string;
  onPress: () => void;
  selected: boolean;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.optionRow,
        selected ? styles.optionRowActive : null,
        pressed && styles.pressed,
      ]}
    >
      <Text
        numberOfLines={2}
        style={[styles.optionRowText, selected ? styles.optionChipTextActive : null]}
      >
        {label}
      </Text>
      <Ionicons
        color={selected ? colors.primary.active : colors.text.secondary}
        name={selected ? 'checkmark-circle' : 'ellipse-outline'}
        size={18}
      />
    </Pressable>
  );
}

/**
 * Bounded searchable tag chip selector for filter drawers (prevents raw unbounded tag lists).
 */
export function FilterTagSearchList({
  tags,
  selectedTagIds,
  onToggleTag,
  maxHeight = 200,
  visible = true,
  loading = false,
  errorMessage = null,
  onRetry,
}: FilterTagSearchListProps) {
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!visible) {
      setQuery('');
    }
  }, [visible]);

  const selectedTagSet = useMemo(() => new Set(selectedTagIds), [selectedTagIds]);

  const filteredTags = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) {
      return tags;
    }
    return tags.filter((tag) => tag.name.toLowerCase().includes(trimmed));
  }, [query, tags]);

  if (loading && tags.length === 0) {
    return (
      <View style={styles.tagFeedbackRow}>
        <ActivityIndicator color={colors.text.secondary} size="small" />
        <Text style={styles.noTagMatch}>正在加载标签…</Text>
      </View>
    );
  }

  if (errorMessage && tags.length === 0) {
    return (
      <View style={styles.tagFeedbackRow}>
        <Text style={styles.noTagMatch}>{errorMessage}</Text>
        {onRetry ? (
          <Pressable accessibilityLabel="重试加载标签" accessibilityRole="button" hitSlop={8} onPress={onRetry}>
            <Text style={styles.tagRetryText}>重试</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }

  return (
    <View style={styles.tagPickerWrap}>
      {tags.length > 6 ? (
        <View style={styles.tagSearchBox}>
          <Ionicons color={colors.text.secondary} name="search" size={14} />
          <TextInput
            multiline={false}
            numberOfLines={1}
            onChangeText={setQuery}
            placeholder="搜索标签..."
            placeholderTextColor={colors.text.secondary}
            style={styles.tagSearchInput}
            textAlignVertical="center"
            value={query}
          />
          {query ? (
            <Pressable accessibilityLabel="清空标签搜索" accessibilityRole="button" hitSlop={8} onPress={() => setQuery('')}>
              <Ionicons color={colors.text.secondary} name="close-circle" size={14} />
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <ScrollView
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
        showsVerticalScrollIndicator={false}
        style={{ maxHeight }}
      >
        <View style={styles.tagChipsGrid}>
          {filteredTags.map((tag) => {
            const isSelected = selectedTagSet.has(tag.id);
            return (
              <Pressable
                key={tag.id}
                accessibilityLabel={`标签 ${tag.name}`}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected }}
                hitSlop={4}
                onPress={() => onToggleTag(tag.id)}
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
                {typeof tag.count === 'number' && tag.count > 0 ? (
                  <Text style={[styles.tagCountText, isSelected && styles.tagChipTextSelected]}>
                    {tag.count}
                  </Text>
                ) : null}
              </Pressable>
            );
          })}
          {filteredTags.length === 0 ? (
            <Text style={styles.noTagMatch}>{query.trim() ? '没有匹配的标签' : '暂无可用标签'}</Text>
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}

/**
 * Right-edge slide-in asset filter drawer shared across AllImages, Group, Tag, Favorites, Batch.
 */
export function AssetFilterDrawer({
  onClose,
  visible,
  children,
  space = 'normal',
  scrollable = true,
  title = '筛选库',
  resultCount,
  activeFilterCount = 0,
  onResetAll,
}: AssetFilterDrawerProps) {
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();

  return (
    <Modal animationType="none" onRequestClose={onClose} statusBarTranslucent transparent visible={visible}>
      <View style={styles.overlay}>
        <Animated.View
          entering={reducedMotion ? undefined : FadeIn.duration(200)}
          exiting={reducedMotion ? undefined : FadeOut.duration(200)}
          style={StyleSheet.absoluteFill}
        >
          {Platform.OS === 'ios' ? (
            <BlurView intensity={22} pointerEvents="none" style={StyleSheet.absoluteFill} tint="dark" />
          ) : null}
          <Pressable accessibilityLabel="关闭筛选抽屉" onPress={onClose} style={styles.backdrop} />
        </Animated.View>

        <KeyboardAvoidingView
          behavior="padding"
          style={styles.drawerKeyboardAvoid}
        >
          <Animated.View
            entering={reducedMotion ? undefined : SlideInRight.duration(260)}
            exiting={reducedMotion ? undefined : SlideOutRight.duration(220)}
            style={styles.drawer}
          >
            <View style={[styles.header, { paddingTop: insets.top + spacing[6] }]}>
              <View style={styles.headerTitleBlock}>
                <Text style={styles.title}>{title}</Text>
                {typeof resultCount === 'number' ? (
                  <Text style={styles.headerCount}>{resultCount} 项</Text>
                ) : null}
              </View>
              <View style={styles.headerActions}>
                {activeFilterCount > 0 && onResetAll ? (
                  <Pressable
                    accessibilityLabel="重置筛选"
                    accessibilityRole="button"
                    hitSlop={8}
                    onPress={onResetAll}
                    style={({ pressed }) => [styles.resetBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.resetBtnText}>重置</Text>
                  </Pressable>
                ) : null}
                <Pressable
                  accessibilityLabel="关闭"
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={onClose}
                  style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
                >
                  <Ionicons color={colors.text.body} name="close" size={22} />
                </Pressable>
              </View>
            </View>

            {scrollable ? (
              <ScrollView
                contentContainerStyle={styles.content}
                keyboardDismissMode="on-drag"
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
              >
                {children}
              </ScrollView>
            ) : (
              <View style={[styles.content, styles.flexContent]}>{children}</View>
            )}

            <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, spacing[6]) }]}>
              <Pressable
                accessibilityLabel={typeof resultCount === 'number' ? `查看 ${resultCount} 项素材` : '收起筛选'}
                accessibilityRole="button"
                onPress={onClose}
                style={({ pressed }) => [styles.footerBtn, pressed && styles.pressed]}
              >
                <Text style={styles.footerBtnText}>
                  {typeof resultCount === 'number' ? `查看 ${resultCount} 项素材` : '收起筛选'}
                </Text>
                <View style={styles.footerIconWrap}>
                  <Ionicons color={colors.text.inverse} name="chevron-forward" size={18} />
                </View>
              </Pressable>
            </View>
          </Animated.View>
        </KeyboardAvoidingView>
        <PersonalStealthCurtain space={space} />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: Platform.OS === 'ios' ? 'rgba(12, 16, 22, 0.28)' : 'rgba(10, 12, 16, 0.44)',
  },
  drawerKeyboardAvoid: {
    height: '100%',
    maxWidth: 340,
    width: '84%',
  },
  drawer: {
    ...shadows.floating,
    backgroundColor: colors.background.surface,
    flex: 1,
    width: '100%',
  },
  header: {
    alignItems: 'center',
    borderBottomColor: colors.border.subtle,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: spacing[3],
    paddingHorizontal: spacing[4],
  },
  headerTitleBlock: {
    alignItems: 'baseline',
    flexDirection: 'row',
    gap: spacing[2],
  },
  headerActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
  },
  title: {
    ...typography.textStyles.sectionTitle,
    color: colors.text.heading,
  },
  headerCount: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    fontVariant: ['tabular-nums'],
  },
  resetBtn: {
    backgroundColor: colors.background.soft,
    borderRadius: radius.pill,
    paddingHorizontal: spacing[3],
    paddingVertical: 5,
  },
  resetBtnText: {
    ...typography.textStyles.micro,
    color: colors.text.primary,
    fontWeight: '600',
  },
  closeBtn: {
    alignItems: 'center',
    borderRadius: radius.pill,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  content: {
    gap: spacing[3],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[4],
  },
  flexContent: {
    flex: 1,
  },
  footer: {
    backgroundColor: colors.background.surface,
    borderTopColor: colors.border.subtle,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing[4],
    paddingTop: spacing[3],
  },
  footerBtn: {
    ...shadows.xs,
    alignItems: 'center',
    backgroundColor: colors.primary.default,
    borderRadius: radius.pill,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 44,
    paddingLeft: spacing[4],
    paddingRight: spacing[2],
  },
  footerBtnText: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.inverse,
  },
  footerIconWrap: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: radius.pill,
    height: 32,
    justifyContent: 'center',
    width: 32,
  },
  pressed: {
    opacity: 0.72,
  },
  menuButton: {
    alignItems: 'center',
    backgroundColor: colors.background.soft,
    borderRadius: radius.sm,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 38,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  menuButtonActive: {
    backgroundColor: colors.primary.default,
  },
  menuButtonText: {
    ...typography.textStyles.caption,
    color: colors.text.primary,
    flex: 1,
    fontWeight: '500',
  },
  menuButtonTextActive: {
    color: colors.text.inverse,
    fontWeight: '600',
  },
  tagPickerWrap: {
    gap: spacing[2],
  },
  tagSearchBox: {
    alignItems: 'center',
    backgroundColor: colors.background.soft,
    borderRadius: radius.sm,
    flexDirection: 'row',
    gap: spacing[2],
    height: 36,
    paddingHorizontal: spacing[3],
  },
  tagSearchInput: {
    ...typography.createSingleLineInputStyle(12),
    color: colors.text.primary,
    flex: 1,
    height: '100%',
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
    gap: 4,
    paddingHorizontal: spacing[3],
    paddingVertical: 6,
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
    color: colors.text.secondary,
    fontVariant: ['tabular-nums'],
  },
  noTagMatch: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    paddingVertical: spacing[2],
  },
  tagFeedbackRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    paddingVertical: spacing[1],
  },
  tagRetryText: {
    ...typography.textStyles.caption,
    color: colors.primary.active,
    fontWeight: '600',
  },
  optionChip: {
    alignItems: 'center',
    backgroundColor: colors.background.input,
    borderColor: colors.border.subtle,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: rhythm.microGap,
    minHeight: 34,
    paddingHorizontal: spacing[3],
  },
  optionChipActive: {
    backgroundColor: colors.primary.weak,
    borderColor: colors.primary.light,
  },
  optionChipText: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    fontWeight: '700',
  },
  optionChipTextActive: {
    color: colors.primary.active,
  },
  optionRow: {
    alignItems: 'center',
    backgroundColor: colors.background.input,
    borderColor: colors.border.subtle,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: rhythm.cardContentGap,
    justifyContent: 'space-between',
    marginBottom: rhythm.cardContentGap,
    minHeight: 44,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  optionRowActive: {
    backgroundColor: colors.primary.weak,
    borderColor: colors.primary.light,
  },
  optionRowText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    flex: 1,
    fontWeight: '700',
  },
});
