import { useEffect, useMemo, useState } from 'react';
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

import { useToast } from '../components/AppToast';
import { GroupFormFields } from '../components/taxonomy';
import { DEFAULT_GROUP_TYPE } from '../constants/groups';
import { ipRepository, runWithDatabaseSpace, type IpRecord, type PixorySpace } from '../database';
import { colors, radius, shadows, spacing, typography } from '../design/tokens';
import { useScreenLoad } from '../hooks/useScreenLoad';
import { useSubmitState } from '../hooks/useSubmitState';
import { createGroupValidated } from '../taxonomy';

interface CreateGroupScreenProps {
  ipId?: number | null;
  space?: PixorySpace;
  ipName?: string;
  onBack: () => void;
  onCreated: () => void;
}

export function CreateGroupScreen({
  ipId = null,
  space = 'normal',
  ipName,
  onBack,
  onCreated,
}: CreateGroupScreenProps) {
  const insets = useSafeAreaInsets();
  const { showToast } = useToast();
  const [selectedIpId, setSelectedIpId] = useState<number | null>(ipId);
  const [name, setName] = useState('');
  const [categoryType, setCategoryType] = useState<string>(DEFAULT_GROUP_TYPE);
  const [description, setDescription] = useState('');

  useEffect(() => {
    setSelectedIpId(ipId);
  }, [ipId, space]);

  const { data: ipContext, isLoading, errorMessage: ipsErrorMessage, reload } = useScreenLoad<{ resolvedIpName?: string; availableIps: IpRecord[] }>(
    async () => {
      if (ipId != null) {
        if (ipName) {
          return { resolvedIpName: ipName, availableIps: [] };
        }
        const record = await runWithDatabaseSpace(space, (db) => ipRepository.findById(db, ipId));
        return { resolvedIpName: record?.name ?? `IP #${ipId}`, availableIps: [] };
      }
      const allIps = await runWithDatabaseSpace(space, (db) => ipRepository.findAll(db));
      return { resolvedIpName: allIps[0]?.name, availableIps: allIps };
    },
    ['CreateGroupScreen:ip', ipId, ipName, space],
    { initialData: { resolvedIpName: ipName, availableIps: [] } }
  );

  const availableIps = ipContext?.availableIps ?? [];

  useEffect(() => {
    if (ipId != null || availableIps.length === 0) {
      return;
    }
    if (selectedIpId == null || !availableIps.some((ip) => ip.id === selectedIpId)) {
      setSelectedIpId(availableIps[0].id);
    }
  }, [availableIps, ipId, selectedIpId]);

  const { isSubmitting, submitError, clearSubmitError, runSubmit } = useSubmitState();
  const trimmedName = useMemo(() => name.trim(), [name]);

  function handleCreate() {
    Keyboard.dismiss();

    void runSubmit(
      async () => {
        if (selectedIpId == null) {
          throw new Error('请先选择所属 IP。');
        }
        await createGroupValidated(space, {
          ipId: selectedIpId,
          name: trimmedName,
          type: categoryType,
          description,
        });
        showToast({ message: '已创建分组', tone: 'success' });
        onCreated();
      },
      {
        formatError: (error) => {
          const message = error instanceof Error ? error.message : '未知错误';
          return `创建失败：${message}`;
        },
        validate: () => {
          if (selectedIpId == null) {
            return '请选择所属 IP。';
          }
          if (!trimmedName) {
            return '请输入分组名称。';
          }
          return null;
        },
      }
    );
  }

  return (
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
              创建分组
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
          <GroupFormFields
            availableIps={ipId == null ? availableIps : []}
            categoryType={categoryType}
            description={description}
            editable={!isSubmitting}
            ipId={selectedIpId}
            ipName={ipContext?.resolvedIpName}
            ipsErrorMessage={ipId == null ? ipsErrorMessage : null}
            isLoadingIps={ipId == null && isLoading}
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
            onRetryLoadIps={ipId == null ? reload : undefined}
            onSelectIp={
              ipId == null
                ? (nextIpId) => {
                    setSelectedIpId(nextIpId);
                    if (submitError) clearSubmitError();
                  }
                : undefined
            }
            space={space}
          />

          <View style={styles.submitContainer}>
            {submitError ? <Text accessibilityRole="alert" style={styles.errorText}>{submitError}</Text> : null}
            <Pressable
              accessibilityLabel="创建分组"
              accessibilityRole="button"
              accessibilityState={{ busy: isSubmitting, disabled: isSubmitting }}
              disabled={isSubmitting}
              onPress={handleCreate}
              style={({ pressed }) => [
                styles.submitButton,
                pressed && !isSubmitting && styles.pressed,
                isSubmitting && styles.submitting,
              ]}
            >
              {isSubmitting ? (
                <ActivityIndicator color={colors.text.inverse} />
              ) : (
                <Text style={styles.submitButtonText}>创建分组</Text>
              )}
            </Pressable>
          </View>
        </View>
      </KeyboardAwareScrollView>
    </View>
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
  body: {
    paddingHorizontal: spacing[4],
    paddingTop: spacing[3],
    gap: spacing[5],
  },
  submitContainer: {
    paddingTop: spacing[2],
    gap: spacing[2],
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
  submitting: {
    opacity: 0.9,
  },
  pressed: {
    opacity: 0.78,
  },
});
