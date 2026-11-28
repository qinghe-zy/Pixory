import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppDialog } from '../components/AppDialog';
import { useToast } from '../components/AppToast';
import { GroupFormFields } from '../components/taxonomy';
import { DEFAULT_GROUP_TYPE, normalizeGroupCategoryValue } from '../constants/groups';
import {
  groupRepository,
  ipRepository,
  runWithDatabaseSpace,
  type GroupRecord,
  type IpRecord,
  type PixorySpace,
} from '../database';
import { colors, radius, shadows, spacing, typography } from '../design/tokens';
import { useScreenLoad } from '../hooks/useScreenLoad';
import { useSubmitState } from '../hooks/useSubmitState';
import { emitTaxonomyChanged, updateGroupValidated } from '../taxonomy';

interface EditGroupScreenProps {
  ipId: number;
  groupId: number;
  space?: PixorySpace;
  onBack: () => void;
  onDeleted: () => void;
  onSaved: () => void;
}

export function EditGroupScreen({
  ipId,
  groupId,
  space = 'normal',
  onBack,
  onDeleted,
  onSaved,
}: EditGroupScreenProps) {
  const insets = useSafeAreaInsets();
  const { showToast } = useToast();
  const [name, setName] = useState('');
  const [categoryType, setCategoryType] = useState<string>(DEFAULT_GROUP_TYPE);
  const [description, setDescription] = useState('');
  const [isDeleteDialogVisible, setIsDeleteDialogVisible] = useState(false);

  const { isSubmitting, submitError, clearSubmitError, runSubmit } = useSubmitState();
  const { data, isLoading, errorMessage, reload } = useScreenLoad<{ ip: IpRecord | null; group: GroupRecord | null }>(
    async () => {
      const [ip, group] = await runWithDatabaseSpace(space, (db) =>
        Promise.all([ipRepository.findById(db, ipId), groupRepository.findById(db, groupId)])
      );

      if (!group) {
        throw new Error('没有找到这个分组。');
      }

      return { group, ip };
    },
    ['EditGroupScreen', groupId, ipId, space],
    {
      formatError: (error) => {
        const message = error instanceof Error ? error.message : '未知错误';
        return `读取分组失败：${message}`;
      },
      initialData: { group: null, ip: null },
    }
  );

  const group = data?.group ?? null;
  const ip = data?.ip ?? null;
  const trimmedName = useMemo(() => name.trim(), [name]);
  const hydratedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    hydratedKeyRef.current = null;
  }, [groupId, ipId, space]);

  useEffect(() => {
    if (!group) {
      return;
    }
    const nextHydrationKey = `${space}:${group.id}`;
    if (hydratedKeyRef.current === nextHydrationKey) {
      return;
    }
    hydratedKeyRef.current = nextHydrationKey;

    setName(group.name);
    setDescription(group.description ?? '');
    setCategoryType(normalizeGroupCategoryValue(group.type));
  }, [group, space]);

  function handleSave() {
    Keyboard.dismiss();

    void runSubmit(
      async () => {
        await updateGroupValidated(space, groupId, ipId, {
          description,
          name: trimmedName,
          type: categoryType,
        });

        showToast({ message: '已保存分组修改', tone: 'success' });
        onSaved();
      },
      {
        formatError: (error) => {
          const message = error instanceof Error ? error.message : '未知错误';
          return `保存失败：${message}`;
        },
        validate: () => {
          if (!trimmedName) {
            return '请输入分组名称。';
          }
          return null;
        },
      }
    );
  }

  function handleDelete() {
    if (!group || isSubmitting) {
      return;
    }
    setIsDeleteDialogVisible(true);
  }

  function confirmDelete() {
    if (!group) {
      return;
    }

    setIsDeleteDialogVisible(false);
    void runSubmit(
      async () => {
        const deletedCount = await runWithDatabaseSpace(space, (db) =>
          groupRepository.deleteById(db, group.id)
        );
        if (deletedCount === 0) {
          throw new Error('没有找到这个分组。');
        }

        emitTaxonomyChanged(space, 'groups');
        showToast({ message: '已删除分组', tone: 'success' });
        onDeleted();
      },
      {
        formatError: (error) => {
          const message = error instanceof Error ? error.message : '未知错误';
          return `删除失败：${message}`;
        },
      }
    );
  }

  return (
    <>
      <View style={styles.root}>
        <BlurView
          intensity={Platform.OS === 'ios' ? 80 : 100}
          tint="light"
          style={[styles.header, { paddingTop: insets.top }]}
        >
          <View style={styles.headerInner}>
            <Pressable
              accessibilityLabel="取消并关闭"
              accessibilityRole="button"
              onPress={onBack}
              style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}
            >
              <Ionicons color={colors.text.title} name="close" size={20} />
            </Pressable>
            <View style={styles.headerTitleContainer}>
              <Text numberOfLines={1} style={styles.headerTitle}>
                编辑分组
              </Text>
            </View>
            <View pointerEvents="none" style={styles.headerRightSpacer} />
          </View>
        </BlurView>

        <KeyboardAwareScrollView
          bottomOffset={28}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingTop: insets.top + 56, paddingBottom: insets.bottom + spacing[6] },
          ]}
          extraKeyboardSpace={16}
          keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          style={styles.scrollView}
        >
          <View style={styles.body}>
            {isLoading && !group ? (
              <View style={styles.stateBox}>
                <ActivityIndicator color={colors.primary.default} size="small" />
                <Text style={styles.hintText}>正在读取分组信息…</Text>
              </View>
            ) : null}
            {errorMessage && !group ? (
              <View style={styles.stateBox}>
                <Text accessibilityRole="alert" style={styles.errorText}>{errorMessage}</Text>
                <Pressable accessibilityLabel="重新加载" accessibilityRole="button" hitSlop={8} onPress={reload} style={({ pressed }) => [pressed && styles.pressed]}>
                  <Text style={styles.reloadLink}>重新加载</Text>
                </Pressable>
              </View>
            ) : null}

            {group ? (
              <>
                <GroupFormFields
                  categoryType={categoryType}
                  description={description}
                  editable={!isSubmitting}
                  excludeGroupId={group.id}
                  ipId={ipId}
                  ipName={ip?.name ?? `IP #${ipId}`}
                  name={name}
                  onChangeCategoryType={(nextType) => {
                    setCategoryType(nextType);
                    if (submitError) clearSubmitError();
                  }}
                  onChangeDescription={(nextDesc) => {
                    setDescription(nextDesc);
                    if (submitError) clearSubmitError();
                  }}
                  onChangeName={(nextName) => {
                    setName(nextName);
                    if (submitError) clearSubmitError();
                  }}
                  space={space}
                />

                <View style={styles.submitContainer}>
                  {submitError ? <Text accessibilityRole="alert" style={styles.errorText}>{submitError}</Text> : null}
                  <Pressable
                    accessibilityLabel="保存分组"
                    accessibilityRole="button"
                    accessibilityState={{ busy: isSubmitting, disabled: isSubmitting }}
                    disabled={isSubmitting}
                    onPress={handleSave}
                    style={({ pressed }) => [
                      styles.submitButton,
                      pressed && !isSubmitting && styles.pressed,
                      isSubmitting && styles.submitting,
                    ]}
                  >
                    {isSubmitting ? (
                      <ActivityIndicator color={colors.text.inverse} />
                    ) : (
                      <Text style={styles.submitButtonText}>保存分组</Text>
                    )}
                  </Pressable>

                  <Pressable
                    accessibilityLabel="删除分组"
                    accessibilityRole="button"
                    accessibilityState={{ disabled: isSubmitting }}
                    disabled={isSubmitting}
                    onPress={handleDelete}
                    style={({ pressed }) => [styles.deleteButton, pressed && !isSubmitting && styles.pressed]}
                  >
                    <Text style={styles.deleteButtonText}>删除分组</Text>
                  </Pressable>
                </View>
              </>
            ) : null}
          </View>
        </KeyboardAwareScrollView>
      </View>

      <AppDialog
        danger
        message={group ? `删除「${group.name}」后，分组内图片会保留并移动到未分组。` : ''}
        onClose={() => setIsDeleteDialogVisible(false)}
        onPrimary={confirmDelete}
        primaryLabel="确认删除"
        space={space}
        title="删除分组"
        visible={isDeleteDialogVisible}
      />
    </>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background.page,
  },
  header: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 50,
    backgroundColor: colors.overlay.softSurface,
    ...shadows.xs,
  },
  headerInner: {
    height: 56,
    paddingHorizontal: spacing[4],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerButton: {
    minWidth: 44,
    minHeight: 44,
    marginLeft: -spacing[1],
    justifyContent: 'center',
    alignItems: 'flex-start',
  },
  headerTitleContainer: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: spacing[1],
  },
  headerTitle: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.title,
  },
  headerRightSpacer: {
    minWidth: 44,
    minHeight: 44,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {},
  stateBox: {
    alignItems: 'center',
    gap: spacing[2],
    paddingVertical: spacing[3],
  },
  hintText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  reloadLink: {
    ...typography.textStyles.caption,
    color: colors.primary.default,
    textDecorationLine: 'underline',
  },
  body: {
    paddingHorizontal: spacing[4],
    paddingTop: spacing[3],
    gap: spacing[5],
  },
  submitContainer: {
    paddingTop: spacing[2],
    gap: spacing[3],
  },
  errorText: {
    ...typography.textStyles.caption,
    color: colors.semantic.danger,
    textAlign: 'center',
  },
  submitButton: {
    width: '100%',
    height: 48,
    backgroundColor: colors.primary.active,
    borderRadius: radius.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.sm,
  },
  submitButtonText: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.inverse,
  },
  deleteButton: {
    width: '100%',
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteButtonText: {
    ...typography.textStyles.caption,
    color: colors.semantic.danger,
    fontWeight: '600',
  },
  submitting: {
    opacity: 0.9,
  },
  pressed: {
    opacity: 0.78,
  },
});
