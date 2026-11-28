import { Ionicons } from '@expo/vector-icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { FormInputRow } from '../components/FormInputRow';
import { FormScreenScaffold } from '../components/FormScreenScaffold';
import { FormTextareaRow } from '../components/FormTextareaRow';
import { LightFormSection } from '../components/LightFormSection';
import { OptionSelectRow } from '../components/OptionSelectRow';
import { ReadonlyInfoRow } from '../components/ReadonlyInfoRow';
import { SecureImage } from '../components/SecureImage';
import { SwitchSettingRow } from '../components/SwitchSettingRow';
import { QuickCreateGroupDialog, UnifiedTagPicker } from '../components/taxonomy';
import { getGroupTypeLabel } from '../constants/groups';
import { NOTE_MAX_LENGTH } from '../constants/limits';
import { groupRepository, imageRepository, runWithDatabaseSpace, tagRepository, type GroupRecord, type ImageDetailRecord, type PixorySpace, type TagRecord } from '../database';
import { colors, radius, rhythm, spacing, typography } from '../design/tokens';
import { useScreenLoad } from '../hooks/useScreenLoad';
import { useSubmitState } from '../hooks/useSubmitState';
import { emitAssetPatched } from '../services/assetMutationEvents';
import { emitTaxonomyChanged } from '../taxonomy';
import { mergeDelimitedDraftTagNames, normalizeDraftTagNames } from '../utils/tagDrafts';

interface EditImageScreenProps {
  imageId: number;
  space?: PixorySpace;
  refreshToken: number;
  onBack: () => void;
  onSaved: () => void;
}

export function EditImageScreen({ imageId, space = 'normal', refreshToken, onBack, onSaved }: EditImageScreenProps) {
  const { data, isLoading, errorMessage: loadErrorMessage, reload, mutateData } = useScreenLoad<{
    image: (ImageDetailRecord & { loadedGroupIds?: number[] }) | null;
    groups: GroupRecord[];
    tags: TagRecord[];
  }>(
    async () => {
      const detail = await runWithDatabaseSpace(space, (db) => imageRepository.findDetailById(db, imageId, { includeDeleted: true, mediaType: 'all' }));
      if (!detail) {
        throw new Error('没有找到这个素材。');
      }

      const [groups, tags, groupIds] = await runWithDatabaseSpace(space, (db) => Promise.all([
        groupRepository.findByIpId(db, detail.ipId),
        tagRepository.findByImageId(db, imageId),
        imageRepository.findGroupIdsByImageId(db, imageId),
      ]));

      return { image: { ...detail, loadedGroupIds: groupIds }, groups, tags };
    },
    ['EditImageScreen', imageId, refreshToken, space],
    {
      formatError: (error) => {
        const message = error instanceof Error ? error.message : '未知错误';
        return `读取素材编辑信息失败：${message}`;
      },
      initialData: { image: null, groups: [], tags: [] },
    }
  );
  const { isSubmitting, submitError, clearSubmitError, runSubmit } = useSubmitState();
  const [originalFilename, setOriginalFilename] = useState('');
  const [selectedGroupIds, setSelectedGroupIds] = useState<number[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [isFavorite, setIsFavorite] = useState(false);
  const [isCreateGroupVisible, setIsCreateGroupVisible] = useState(false);
  const hydratedKeyRef = useRef<string | null>(null);
  const image = data?.image ?? null;
  const mediaLabel = image?.mediaType === 'video' ? '视频' : '图片';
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

    setOriginalFilename(image.originalFilename);
    setSelectedGroupIds(image.loadedGroupIds ?? (image.groupId != null ? [image.groupId] : []));
    setTags(normalizeDraftTagNames((data?.tags ?? []).map((tag) => tag.name)));
    setTagInput('');
    setNote(image.note ?? '');
    setIsFavorite(image.isFavorite);
  }, [data?.tags, image, space]);

  const canSave = useMemo(
    () => Boolean(image) && !isSubmitting,
    [image, isSubmitting]
  );

  function handleSave() {
    if (!image) {
      return;
    }

    void runSubmit(
      async () => {
        const preparedTags = mergeDelimitedDraftTagNames(tags, tagInput);
        if (preparedTags.length !== tags.length) {
          setTags(preparedTags);
          setTagInput('');
        }

        const updatedImage = await runWithDatabaseSpace(space, (db) => imageRepository.updateMetadata(db, image.id, {
          originalFilename,
          groupIds: selectedGroupIds,
          note,
          isFavorite,
        }));

        if (!updatedImage) {
          throw new Error('保存时没有找到这张图片。');
        }

        await runWithDatabaseSpace(space, (db) => tagRepository.setImageTags(db, image.id, preparedTags));
        emitTaxonomyChanged(space, 'all');
        emitAssetPatched(space, image.id, {
          isFavorite: updatedImage.isFavorite,
          note: updatedImage.note,
        });
        onSaved();
      },
      {
        formatError: (error) => {
          const message = error instanceof Error ? error.message : '未知错误';
          return `保存图片编辑失败：${message}`;
        },
        validate: () => {
          if (!originalFilename.trim()) {
            return '文件名不能为空。';
          }

          return null;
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
      primaryAction={{ disabled: !canSave, label: '保存修改', loading: isSubmitting, onPress: handleSave }}
      secondaryAction={{ disabled: isSubmitting, label: '取消返回', onPress: onBack }}
      title="编辑图片"
    >
      <View style={styles.formWrap}>
        {isLoading && !image ? (
          <View style={styles.stateBox}>
            <ActivityIndicator color={colors.primary.default} size="small" />
            <Text style={styles.stateHint}>正在读取素材信息…</Text>
          </View>
        ) : null}
        {loadErrorMessage && !image ? (
          <Pressable accessibilityLabel="重新加载" accessibilityRole="button" hitSlop={8} onPress={reload} style={({ pressed }) => [styles.stateBox, pressed && styles.pressed]}>
            <Text style={styles.retryLink}>重新加载</Text>
          </Pressable>
        ) : null}
        <View style={styles.previewPanel}>
          <View style={styles.previewFrame}>
            {image?.thumbnailFileUri ?? image?.originalFileUri ? (
              <SecureImage
                contentFit="cover"
                space={space}
                style={styles.previewImage}
                uri={image.thumbnailFileUri ?? image.originalFileUri}
              />
            ) : (
              <View style={styles.previewFallback}>
                <Ionicons color={colors.text.secondary} name="image-outline" size={28} />
              </View>
            )}
          </View>
          <View style={styles.previewMeta}>
            <Text numberOfLines={2} style={styles.previewTitle}>
              {image?.originalFilename ?? `当前${mediaLabel}`}
            </Text>
            <Text numberOfLines={2} style={styles.previewCaption}>仅更新 Pixory 展示文件名和元数据，不改动{mediaLabel}原始文件。</Text>
          </View>
        </View>

        <LightFormSection title="元数据">
          <ReadonlyInfoRow
            hint="图片编辑不会跨 IP 移动。"
            label="所属 IP"
            value={image?.ipName ?? '当前IP'}
          />

          <FormInputRow
            autoCapitalize="none"
            autoCorrect={false}
            editable={!isSubmitting}
            errorMessage={submitError}
            label="Pixory 展示文件名"
            maxLength={80}
            onChangeText={(value) => {
              setOriginalFilename(value);
              if (submitError) {
                clearSubmitError();
              }
            }}
            placeholder={`输入${mediaLabel}展示文件名`}
            value={originalFilename}
          />

          <View style={styles.optionList}>
            <Text style={styles.inlineLabel}>所在分组</Text>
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
                hitSlop={6}
                onPress={() => setIsCreateGroupVisible(true)}
                style={({ pressed }) => [styles.createGroupRow, pressed && styles.pressed]}
              >
                <Ionicons color={colors.primary.default} name="add-circle-outline" size={18} />
                <Text style={styles.createGroupText}>新建分组并自动勾选</Text>
              </Pressable>
            ) : null}
          </View>

          <View style={styles.tagRow}>
            <View style={styles.inlineCopy}>
              <Text style={styles.inlineLabel}>标签</Text>
              <Text numberOfLines={2} style={styles.inlineHint}>支持全局标签智能补全与拼音匹配，避免重复造词。</Text>
            </View>
            <UnifiedTagPicker
              editable={!isSubmitting}
              inputValue={tagInput}
              ipId={image?.ipId ?? null}
              onInputChange={(value) => {
                setTagInput(value);
                if (submitError) {
                  clearSubmitError();
                }
              }}
              onSelectedTagNamesChange={(nextTags) => {
                setTags(nextTags);
                if (submitError) {
                  clearSubmitError();
                }
              }}
              refreshToken={refreshToken}
              selectedTagNames={tags}
              space={space}
            />
          </View>

          <FormTextareaRow
            editable={!isSubmitting}
            label="备注"
            maxLength={NOTE_MAX_LENGTH}
            minHeight={84}
            onChangeText={(value) => {
              setNote(value);
              if (submitError) {
                clearSubmitError();
              }
            }}
            placeholder="例如：导入说明、用途备注、筛选结论。"
            value={note}
          />

          <SwitchSettingRow
            disabled={isSubmitting}
            hint="不改动原图和缩略图。"
            label="收藏状态"
            onValueChange={setIsFavorite}
            value={isFavorite}
          />
        </LightFormSection>
      </View>
    </FormScreenScaffold>
    <QuickCreateGroupDialog
      ipId={image?.ipId ?? null}
      onClose={() => setIsCreateGroupVisible(false)}
      onCreated={(created) => {
        mutateData((prev) =>
          prev
            ? { ...prev, groups: [created, ...prev.groups] }
            : { image: null, groups: [created], tags: [] }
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
  previewPanel: {
    gap: rhythm.listCardGap,
    padding: spacing[3],
    backgroundColor: colors.background.input,
    borderColor: colors.border.subtle,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  previewFrame: {
    backgroundColor: colors.background.empty,
    borderRadius: radius.lg,
    height: 132,
    overflow: 'hidden',
    width: '100%',
  },
  previewImage: {
    height: '100%',
    width: '100%',
  },
  previewFallback: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  previewMeta: {
    gap: rhythm.microGap,
    paddingHorizontal: spacing[1],
    minWidth: 0,
  },
  previewTitle: {
    ...typography.textStyles.bodyStrong,
  },
  previewCaption: {
    ...typography.textStyles.caption,
  },
  optionList: {
    gap: rhythm.microGap,
    paddingVertical: spacing[3],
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
  inlineCopy: {
    gap: rhythm.microGap,
  },
  inlineLabel: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.primary,
  },
  inlineHint: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  tagRow: {
    gap: rhythm.cardContentGap,
    paddingVertical: spacing[3],
  },
  pressed: {
    opacity: 0.82,
  },
});
