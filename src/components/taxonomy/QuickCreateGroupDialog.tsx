import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { DEFAULT_GROUP_TYPE, isUncategorizedGroupType } from '../../constants/groups';
import { GROUP_NAME_MAX_LENGTH } from '../../constants/limits';
import {
  ipRepository,
  isDatabaseSpaceActive,
  runWithDatabaseSpace,
  type GroupRecord,
  type IpRecord,
  type PixorySpace,
} from '../../database';
import { colors, radius, rhythm, spacing, typography } from '../../design/tokens';
import { useGroupNameSuggestions } from '../../hooks/taxonomy/useGroupNameSuggestions';
import {
  buildGroupNameCandidates,
  createGroupValidated,
  hasSameIpGroupNameConflict,
} from '../../taxonomy';
import { AppDialog } from '../AppDialog';
import { useToast } from '../AppToast';
import { GroupCategoryPicker } from './GroupCategoryPicker';
import { SmartCompletionInput } from './SmartCompletionInput';

export interface QuickCreateGroupDialogProps {
  visible: boolean;
  space?: PixorySpace;
  ipId?: number | null;
  onClose: () => void;
  onCreated: (group: GroupRecord) => void;
}

export function QuickCreateGroupDialog({
  visible,
  space = 'normal',
  ipId = null,
  onClose,
  onCreated,
}: QuickCreateGroupDialogProps) {
  const { showToast } = useToast();
  const [targetIpId, setTargetIpId] = useState<number | null>(ipId);
  const [availableIps, setAvailableIps] = useState<IpRecord[]>([]);
  const [isLoadingIps, setIsLoadingIps] = useState(false);
  const [ipsErrorMessage, setIpsErrorMessage] = useState<string | null>(null);
  const [ipReloadNonce, setIpReloadNonce] = useState(0);
  const [name, setName] = useState('');
  const [categoryType, setCategoryType] = useState<string>(DEFAULT_GROUP_TYPE);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const sessionRef = useRef({ mounted: true, space, visible });
  sessionRef.current = { mounted: true, space, visible };
  useEffect(
    () => () => {
      sessionRef.current.mounted = false;
    },
    [],
  );

  useEffect(() => {
    setTargetIpId(ipId ?? null);
    setName('');
    setCategoryType(DEFAULT_GROUP_TYPE);
    setErrorMessage(null);
    setIsSubmitting(false);
    if (!visible) {
      setAvailableIps([]);
      setIsLoadingIps(false);
      setIpsErrorMessage(null);
    }
  }, [ipId, space, visible]);

  useEffect(() => {
    if (!visible || ipId != null) {
      setAvailableIps([]);
      setIsLoadingIps(false);
      setIpsErrorMessage(null);
      return undefined;
    }
    if (
      space === 'personal' &&
      typeof isDatabaseSpaceActive === 'function' &&
      !isDatabaseSpaceActive('personal')
    ) {
      setAvailableIps([]);
      setIsLoadingIps(false);
      return undefined;
    }
    let mounted = true;
    setIsLoadingIps(true);
    setIpsErrorMessage(null);
    void runWithDatabaseSpace(space, (db) => ipRepository.findAll(db))
      .then((ips) => {
        if (mounted) {
          setAvailableIps(ips);
          setTargetIpId((current) =>
            current != null && ips.some((item) => item.id === current)
              ? current
              : (ips[0]?.id ?? null),
          );
        }
      })
      .catch(() => {
        if (mounted) {
          setAvailableIps([]);
          setIpsErrorMessage('读取 IP 列表失败');
        }
      })
      .finally(() => {
        if (mounted) {
          setIsLoadingIps(false);
        }
      });
    return () => {
      mounted = false;
    };
  }, [ipId, ipReloadNonce, space, visible]);

  const { catalog: groupNameCatalog } = useGroupNameSuggestions(space, {
    ipId: targetIpId,
    enabled: visible && targetIpId != null,
  });

  const groupNameCandidates = useMemo(
    () => buildGroupNameCandidates(groupNameCatalog),
    [groupNameCatalog],
  );

  const hasExactSameIpConflict = useMemo(
    () => hasSameIpGroupNameConflict(groupNameCatalog.currentIpGroups, name),
    [groupNameCatalog.currentIpGroups, name],
  );

  async function handleCreate() {
    if (isSubmitting) {
      return;
    }
    if (targetIpId == null) {
      setErrorMessage('请先选择所属 IP。');
      return;
    }
    if (!name.trim()) {
      setErrorMessage('请输入分组名称。');
      return;
    }

    const requestSpace = space;
    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const created = await createGroupValidated(requestSpace, {
        ipId: targetIpId,
        name,
        type: categoryType,
      });
      if (!sessionRef.current.mounted || sessionRef.current.space !== requestSpace) {
        return;
      }
      showToast({ message: `已创建分组「${created.name}」`, tone: 'success' });
      onCreated(created);
      onClose();
    } catch (error) {
      if (sessionRef.current.mounted && sessionRef.current.space === requestSpace) {
        setErrorMessage(error instanceof Error ? error.message : '新建分组失败');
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
      onClose={() => {
        if (!isSubmitting) onClose();
      }}
      onPrimary={() => void handleCreate()}
      primaryDisabled={isSubmitting || !name.trim() || targetIpId == null || hasExactSameIpConflict}
      primaryLabel={isSubmitting ? '创建中' : '创建分组'}
      space={space}
      title="新建分组"
      visible={visible}
    >
      <View style={styles.body}>
        {ipId == null ? (
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>
              所属 IP{availableIps.length > 0 ? `（共 ${availableIps.length} 个）` : ''}
            </Text>
            {isLoadingIps && availableIps.length === 0 ? (
              <View style={styles.statusRow}>
                <ActivityIndicator color={colors.text.secondary} size="small" />
                <Text style={styles.statusText}>正在读取 IP 列表…</Text>
              </View>
            ) : ipsErrorMessage ? (
              <View style={styles.statusRow}>
                <Text style={styles.errorText}>{ipsErrorMessage}</Text>
                <Pressable
                  accessibilityLabel="重试读取 IP 列表"
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={() => setIpReloadNonce((n) => n + 1)}
                >
                  <Text style={styles.retryText}>重试</Text>
                </Pressable>
              </View>
            ) : availableIps.length === 0 ? (
              <Text style={styles.emptyIpHint}>当前空间还没有 IP，请先创建 IP 后再新建分组。</Text>
            ) : (
              <ScrollView
                contentContainerStyle={styles.ipChipList}
                horizontal
                keyboardShouldPersistTaps="handled"
                showsHorizontalScrollIndicator={false}
              >
                {availableIps.map((ip) => {
                  const selected = targetIpId === ip.id;
                  return (
                    <Pressable
                      key={ip.id}
                      accessibilityLabel={`选择所属 IP ${ip.name}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      hitSlop={6}
                      onPress={() => setTargetIpId(ip.id)}
                      style={({ pressed }) => [
                        styles.ipChip,
                        selected && styles.ipChipSelected,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text
                        numberOfLines={1}
                        style={[styles.ipChipText, selected && styles.ipChipTextSelected]}
                      >
                        {ip.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            )}
          </View>
        ) : null}

        <View style={styles.section}>
          <Text style={styles.sectionLabel}>分组名称</Text>
          <SmartCompletionInput
            allowCreate={false}
            autoFocus
            candidates={groupNameCandidates}
            conflictMessage={(item) => `本 IP 已存在分组「${item.candidate.label}」`}
            editable={!isSubmitting}
            maxLength={GROUP_NAME_MAX_LENGTH}
            maxListHeight={132}
            onChangeText={(value) => {
              setName(value);
              if (errorMessage) setErrorMessage(null);
            }}
            onSelectCandidate={(item) => {
              if (item.candidate.isConflict) return;
              setName(item.candidate.label);
              if (
                isUncategorizedGroupType(categoryType) &&
                item.candidate.data.existingType &&
                !isUncategorizedGroupType(item.candidate.data.existingType)
              ) {
                setCategoryType(item.candidate.data.existingType);
              }
            }}
            placeholder="输入分组名称（支持跨 IP 常用名补全）"
            value={name}
          />
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionLabel}>分组分类（可选）</Text>
          <GroupCategoryPicker
            compact
            editable={!isSubmitting}
            enabled={visible}
            onChange={setCategoryType}
            space={space}
            value={categoryType}
          />
        </View>

        {errorMessage ? (
          <Text accessibilityLiveRegion="polite" accessibilityRole="alert" style={styles.errorText}>
            {errorMessage}
          </Text>
        ) : null}
      </View>
    </AppDialog>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: rhythm.listCardGap,
  },
  section: {
    gap: rhythm.fieldContentGap,
  },
  sectionLabel: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  ipChipList: {
    flexDirection: 'row',
    gap: spacing[1.5],
    paddingVertical: spacing[1],
  },
  ipChip: {
    alignItems: 'center',
    backgroundColor: colors.background.soft,
    borderColor: colors.border.subtle,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
    maxWidth: 160,
    minHeight: 34,
    paddingHorizontal: spacing[3],
  },
  ipChipSelected: {
    backgroundColor: colors.primary.default,
    borderColor: colors.primary.default,
  },
  ipChipText: {
    ...typography.textStyles.caption,
    color: colors.text.title,
    fontWeight: '600',
  },
  ipChipTextSelected: {
    color: colors.text.inverse,
  },
  statusRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    paddingVertical: spacing[1],
  },
  statusText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  emptyIpHint: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  retryText: {
    ...typography.textStyles.caption,
    color: colors.primary.active,
    fontWeight: '600',
  },
  errorText: {
    ...typography.textStyles.caption,
    color: colors.semantic.danger,
  },
  pressed: {
    opacity: 0.76,
  },
});
