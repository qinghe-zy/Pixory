import { Ionicons } from '@expo/vector-icons';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useEffect, useMemo, useRef, useState } from 'react';

import { FormScreenScaffold } from '../components/FormScreenScaffold';
import { LightFormSection } from '../components/LightFormSection';
import { OptionSelectRow } from '../components/OptionSelectRow';
import { ReadonlyInfoRow } from '../components/ReadonlyInfoRow';
import { QuickCreateGroupDialog } from '../components/taxonomy';
import { getGroupTypeLabel } from '../constants/groups';
import { groupRepository, imageRepository, runWithDatabaseSpace, type GroupRecord, type ImageDetailRecord, type PixorySpace } from '../database';
import { colors, radius, rhythm, spacing, typography } from '../design/tokens';
import { useScreenLoad } from '../hooks/useScreenLoad';
import { useSubmitState } from '../hooks/useSubmitState';
import { emitTaxonomyChanged } from '../taxonomy';

interface MoveImageGroupScreenProps {
  imageId: number;
  space?: PixorySpace;
  refreshToken: number;
  onBack: () => void;
  onSaved: () => void;
}

export function MoveImageGroupScreen({ imageId, space = 'normal', refreshToken, onBack, onSaved }: MoveImageGroupScreenProps) {
  const { data, isLoading, errorMessage: loadErrorMessage, reload, mutateData } = useScreenLoad<{
    image: (ImageDetailRecord & { loadedGroupIds?: number[] }) | null;
    groups: GroupRecord[];
  }>(
    async () => {
      const detail = await runWithDatabaseSpace(space, (db) => imageRepository.findDetailById(db, imageId, { includeDeleted: true }));
      if (!detail) {
        throw new Error('没有找到这张图片。');
      }

      const [groups, groupIds] = await runWithDatabaseSpace(space, (db) => Promise.all([
        groupRepository.findByIpId(db, detail.ipId),
        imageRepository.findGroupIdsByImageId(db, imageId),
      ]));
      return { image: { ...detail, loadedGroupIds: groupIds }, groups };
    },
    ['MoveImageGroupScreen', imageId, refreshToken, space],
    {
      formatError: (error) => {
        const message = error instanceof Error ? error.message : '未知错误';
        return `读取分组移动信息失败：${message}`;
      },
      initialData: { image: null, groups: [] },
    }
  );
  const { isSubmitting, submitError, runSubmit } = useSubmitState();
  const [selectedGroupIds, setSelectedGroupIds] = useState<number[]>([]);
  const [isCreateGroupVisible, setIsCreateGroupVisible] = useState(false);
  const hydratedKeyRef = useRef<string | null>(null);
  const image = data?.image ?? null;
  const groups = data?.groups ?? [];

  useEffect(() => {
    hydratedKeyRef.current = null;
  }, [imageId, space]);

  useEffect(() => {
    if (!image) {
      return;
    }
    const nextHydrationKey = `${space}:${image.id}`;
    if (hydratedKeyRef.current === nextHydrationKey) {
      return;
    }
    hydratedKeyRef.current = nextHydrationKey;
    setSelectedGroupIds(image.loadedGroupIds ?? (image.groupId != null ? [image.groupId] : []));
  }, [image, space]);

  const canSubmit = useMemo(
    () => Boolean(image) && !isSubmitting,
    [image, isSubmitting]
  );

  function handleSave() {
    if (!image) {
      return;
    }

    void runSubmit(
      async () => {
        const updated = await runWithDatabaseSpace(space, (db) => imageRepository.setImageGroups(db, image.id, selectedGroupIds));
        if (!updated) {
          throw new Error('调整分组时没有找到这张图片。');
        }

        emitTaxonomyChanged(space, 'groups');
        onSaved();
      },
      {
        formatError: (error) => {
          const message = error instanceof Error ? error.message : '未知错误';
          return `调整分组失败：${message}`;
        },
      }
    );
  }

  return (
    <>
      <FormScreenScaffold
        backgroundColor={colors.background.page}
        errorMessage={submitError ?? loadErrorMessage}
        onBack={onBack}
        primaryAction={{ disabled: !canSubmit, label: '保存分组', loading: isSubmitting, onPress: handleSave }}
        secondaryAction={{ disabled: isSubmitting, label: '取消返回', onPress: onBack }}
        title="调整分组"
      >
        <View style={styles.formWrap}>
          {isLoading && !image ? (
            <View style={styles.stateBox}>
              <ActivityIndicator color={colors.primary.default} size="small" />
              <Text style={styles.stateHint}>正在读取分组信息…</Text>
            </View>
          ) : null}
          {loadErrorMessage && !image ? (
            <Pressable accessibilityLabel="重新加载" accessibilityRole="button" hitSlop={8} onPress={reload} style={({ pressed }) => [styles.stateBox, pressed && styles.pressed]}>
              <Text style={styles.retryLink}>重新加载</Text>
            </Pressable>
          ) : null}
          <LightFormSection title="当前图片">
            <ReadonlyInfoRow label="所属 IP" value={image?.ipName ?? '当前IP'} valueNumberOfLines={1} />
            <ReadonlyInfoRow label="图片文件名" value={image?.originalFilename ?? '当前图片'} valueNumberOfLines={2} />
          </LightFormSection>

          <LightFormSection hint="可同时属于多个分组，只更新数据库记录，不移动本地文件。" title="目标分组">
            <ReadonlyInfoRow
              label="当前选择"
              value={
                selectedGroupIds.length === 0
                  ? '无分组'
                  : selectedGroupIds
                      .map((groupId) => groups.find((group) => group.id === groupId)?.name)
                      .filter(Boolean)
                      .join('、')
              }
            />
            <View style={styles.optionList}>
              <OptionSelectRow
                label="无分组"
                meta="保留在当前 IP"
                onPress={() => setSelectedGroupIds([])}
                selected={selectedGroupIds.length === 0}
              />
              {groups.map((group) => (
                <OptionSelectRow
                  key={group.id}
                  label={group.name}
                  meta={getGroupTypeLabel(group.type)}
                  onPress={() =>
                    setSelectedGroupIds((current) =>
                      current.includes(group.id)
                        ? current.filter((groupId) => groupId !== group.id)
                        : [...current, group.id]
                    )
                  }
                  selected={selectedGroupIds.includes(group.id)}
                />
              ))}
              {image ? (
                <Pressable
                  accessibilityLabel="新建分组并自动勾选"
                  accessibilityRole="button"
                  disabled={isSubmitting}
                  onPress={() => setIsCreateGroupVisible(true)}
                  style={({ pressed }) => [styles.createGroupRow, pressed && styles.pressed]}
                >
                  <Ionicons color={colors.primary.default} name="add-circle-outline" size={18} />
                  <Text style={styles.createGroupText}>新建分组并自动勾选</Text>
                </Pressable>
              ) : null}
            </View>
          </LightFormSection>
        </View>
      </FormScreenScaffold>
      <QuickCreateGroupDialog
        ipId={image?.ipId ?? null}
        onClose={() => setIsCreateGroupVisible(false)}
        onCreated={(created) => {
          mutateData((prev) =>
            prev ? { ...prev, groups: [created, ...prev.groups] } : { image: null, groups: [created] }
          );
          setSelectedGroupIds((current) => (current.includes(created.id) ? current : [...current, created.id]));
        }}
        space={space}
        visible={isCreateGroupVisible}
      />
    </>
  );
}

const styles = StyleSheet.create({
  formWrap: {
    gap: rhythm.listCardGap,
  },
  stateBox: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    paddingVertical: spacing[2],
  },
  stateHint: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  retryLink: {
    ...typography.textStyles.caption,
    color: colors.primary.default,
    fontWeight: '600',
  },
  optionList: {
    gap: rhythm.microGap,
    paddingVertical: spacing[2],
  },
  createGroupRow: {
    alignItems: 'center',
    backgroundColor: colors.background.soft,
    borderColor: colors.border.default,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[2],
    minHeight: 44,
    paddingHorizontal: spacing[3],
  },
  createGroupText: {
    ...typography.textStyles.caption,
    color: colors.primary.default,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.76,
  },
});
