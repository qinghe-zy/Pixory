import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { GROUP_NAME_MAX_LENGTH } from '../constants/limits';
import { groupRepository, runWithDatabaseSpace, type PixorySpace } from '../database';
import { colors, rhythm, typography } from '../design/tokens';
import { useGroupNameSuggestions } from '../hooks/taxonomy/useGroupNameSuggestions';
import {
  buildGroupNameCandidates,
  emitTaxonomyChanged,
  hasSameIpGroupNameConflict,
  normalizeTaxonomyText,
  updateGroupValidated,
} from '../taxonomy';
import { useToast } from './AppToast';
import { AppDialog } from './AppDialog';
import { SmartCompletionInput } from './taxonomy';

interface RenameableGroup {
  id: number;
  ipId?: number;
  name: string;
}

interface GroupRenameDialogProps {
  group: RenameableGroup | null;
  space?: PixorySpace;
  visible: boolean;
  onClose: () => void;
  onRenamed: (newName: string) => void;
}

export function GroupRenameDialog({
  group,
  space = 'normal',
  visible,
  onClose,
  onRenamed,
}: GroupRenameDialogProps) {
  const { showToast } = useToast();
  const [name, setName] = useState('');
  const [resolvedIpId, setResolvedIpId] = useState<number | null>(group?.ipId ?? null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const sessionRef = useRef(0);
  const normalizedName = useMemo(() => normalizeTaxonomyText(name), [name]);

  useEffect(() => {
    sessionRef.current += 1;
    if (!visible || !group) {
      setName('');
      setResolvedIpId(null);
      setErrorMessage(null);
      setIsSaving(false);
      return undefined;
    }
    setName(group.name);
    setErrorMessage(null);
    if (group.ipId != null) {
      setResolvedIpId(group.ipId);
      return undefined;
    }
    setResolvedIpId(null);
    let mounted = true;
    void runWithDatabaseSpace(space, (db) => groupRepository.findById(db, group.id))
      .then((record) => {
        if (mounted) {
          setResolvedIpId(record?.ipId ?? null);
        }
      })
      .catch(() => undefined);
    return () => {
      mounted = false;
    };
  }, [group, space, visible]);

  const { catalog: groupNameCatalog } = useGroupNameSuggestions(space, {
    ipId: resolvedIpId,
    excludeGroupId: group?.id ?? null,
    enabled: visible && resolvedIpId != null,
  });

  const groupNameCandidates = useMemo(
    () => buildGroupNameCandidates(groupNameCatalog),
    [groupNameCatalog]
  );

  const hasExactSameIpConflict = useMemo(
    () => hasSameIpGroupNameConflict(groupNameCatalog.currentIpGroups, normalizedName),
    [groupNameCatalog.currentIpGroups, normalizedName]
  );

  function handleClose() {
    if (isSaving) {
      return;
    }
    onClose();
  }

  function handleRename() {
    if (!group || isSaving) {
      return;
    }
    if (!normalizedName) {
      setErrorMessage('请输入分组名称。');
      return;
    }
    if (normalizedName === group.name) {
      onClose();
      return;
    }

    const requestSession = sessionRef.current;
    const targetGroupId = group.id;
    const targetSpace = space;
    const targetName = normalizedName;
    setIsSaving(true);
    setErrorMessage(null);
    void (async () => {
      try {
        let effectiveIpId = resolvedIpId;
        if (effectiveIpId == null) {
          const record = await runWithDatabaseSpace(targetSpace, (db) =>
            groupRepository.findById(db, targetGroupId)
          );
          if (sessionRef.current !== requestSession) {
            return;
          }
          effectiveIpId = record?.ipId ?? null;
        }
        if (effectiveIpId != null) {
          await updateGroupValidated(targetSpace, targetGroupId, effectiveIpId, { name: targetName });
        } else {
          const updated = await runWithDatabaseSpace(targetSpace, (db) =>
            groupRepository.update(db, targetGroupId, { name: targetName })
          );
          if (!updated) {
            throw new Error('没有找到这个分组。');
          }
          emitTaxonomyChanged(targetSpace, 'groups');
        }
        if (sessionRef.current !== requestSession) {
          return;
        }
        showToast('已重命名分组');
        onClose();
        onRenamed(targetName);
      } catch (error) {
        if (sessionRef.current !== requestSession) {
          return;
        }
        const message = error instanceof Error ? error.message : '未知错误';
        setErrorMessage(`重命名失败：${message}`);
      } finally {
        if (sessionRef.current === requestSession) {
          setIsSaving(false);
        }
      }
    })();
  }

  return (
    <AppDialog
      dismissible={!isSaving}
      onClose={handleClose}
      onPrimary={handleRename}
      primaryDisabled={!normalizedName || isSaving || hasExactSameIpConflict}
      primaryLabel={isSaving ? '保存中' : '保存'}
      space={space}
      title="重命名分组"
      visible={visible}
    >
      <View style={styles.body}>
        <Text style={styles.label}>分组名称</Text>
        <SmartCompletionInput
          allowCreate={false}
          autoFocus
          candidates={groupNameCandidates}
          conflictMessage={(item) => `当前 IP 下已存在分组「${item.candidate.label}」`}
          editable={!isSaving}
          maxLength={GROUP_NAME_MAX_LENGTH}
          maxListHeight={148}
          onChangeText={(value) => {
            setName(value);
            if (errorMessage) {
              setErrorMessage(null);
            }
          }}
          onSelectCandidate={(item) => {
            if (item.candidate.isConflict) return;
            setName(item.candidate.label);
            if (errorMessage) setErrorMessage(null);
          }}
          placeholder="输入新的分组名称（支持跨 IP 常用名补全）"
          value={name}
        />
        {errorMessage ? <Text accessibilityRole="alert" style={styles.errorText}>{errorMessage}</Text> : null}
      </View>
    </AppDialog>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: rhythm.fieldContentGap,
  },
  label: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  errorText: {
    ...typography.textStyles.caption,
    color: colors.semantic.danger,
  },
});
