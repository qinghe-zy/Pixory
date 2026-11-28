import { Ionicons } from '@expo/vector-icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { AppDialog } from '../components/AppDialog';
import { EmptyState } from '../components/EmptyState';
import { OptionSelectRow } from '../components/OptionSelectRow';
import { PrimaryButton } from '../components/PrimaryButton';
import { SecureImage } from '../components/SecureImage';
import { QuickCreateGroupDialog, UnifiedTagPicker } from '../components/taxonomy';
import { useToast } from '../components/AppToast';
import { groupRepository, ipRepository, runWithDatabaseSpace, type GroupRecord, type IpRecord } from '../database';
import { colors, layout, radius, rhythm, shadows, spacing, typography } from '../design/tokens';
import { finishNativeShareActivity, type NativeShareItem } from '../native/pixoryMediaModule';
import { importSingleImage, type PickedImageAsset } from '../services/imageImportService';
import { importVideosToIp, type PickedVideoAsset } from '../services/videoImportService';
import { emitTaxonomyChanged } from '../taxonomy';
import { mergeDelimitedDraftTagNames } from '../utils/tagDrafts';

const shareSheetPatternImage = require('../../assets/black.png');

interface ShareCollectScreenProps {
  items: NativeShareItem[];
  onClose: () => void;
  onSaved: () => void;
}

type ShareMediaKind = 'image' | 'video' | 'file';

interface ShareCollectItem extends NativeShareItem {
  kind: ShareMediaKind;
}

function inferKind(item: NativeShareItem): ShareMediaKind {
  const mimeType = item.mimeType?.toLowerCase() ?? '';
  const name = item.name?.toLowerCase() ?? item.uri.toLowerCase();
  if (mimeType.startsWith('image/') || /\.(jpg|jpeg|png|webp|gif|bmp|heic|heif)(\?|$)/.test(name)) {
    return 'image';
  }
  if (mimeType.startsWith('video/') || /\.(mp4|mkv|mov|webm|m4v|avi)(\?|$)/.test(name)) {
    return 'video';
  }
  return 'file';
}

function buildImagePickedAsset(item: ShareCollectItem): PickedImageAsset {
  const pickedAsset = {
    uri: item.uri,
    fileName: item.name ?? 'shared-image.jpg',
    fileSize: item.size ?? 0,
    width: 0,
    height: 0,
    mimeType: item.mimeType ?? 'image/jpeg',
    type: 'image',
  } as PickedImageAsset;
  return pickedAsset;
}

function buildVideoPickedAsset(item: ShareCollectItem): PickedVideoAsset {
  return {
    uri: item.uri,
    fileName: item.name ?? 'shared-video.mp4',
    mimeType: item.mimeType ?? 'video/mp4',
    fileSize: item.size ?? null,
  };
}

export function ShareCollectScreen({ items, onClose, onSaved }: ShareCollectScreenProps) {
  const { showToast } = useToast();
  const shareItems = useMemo<ShareCollectItem[]>(() => items.map((item) => ({ ...item, kind: inferKind(item) })), [items]);
  const [ips, setIps] = useState<IpRecord[]>([]);
  const [isLoadingIps, setIsLoadingIps] = useState(true);
  const [ipSearch, setIpSearch] = useState('');
  const [selectedIpId, setSelectedIpId] = useState<number | null>(null);
  const [groups, setGroups] = useState<GroupRecord[]>([]);
  const [groupsError, setGroupsError] = useState<string | null>(null);
  const [groupReloadNonce, setGroupReloadNonce] = useState(0);
  const [selectedGroupIds, setSelectedGroupIds] = useState<number[]>([]);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [isOrganizeExpanded, setIsOrganizeExpanded] = useState(false);
  const [isCreateGroupVisible, setIsCreateGroupVisible] = useState(false);
  const [newIpDialogVisible, setNewIpDialogVisible] = useState(false);
  const [newIpName, setNewIpName] = useState('');
  const [newIpError, setNewIpError] = useState<string | null>(null);
  const [previewModalItem, setPreviewModalItem] = useState<ShareCollectItem | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const isSavingRef = useRef(false);
  const [statusText, setStatusText] = useState('准备保存分享素材');
  const unsupportedCount = shareItems.filter((item) => item.kind === 'file').length;
  const filteredIps = useMemo(() => {
    const query = ipSearch.trim().toLowerCase();
    return query ? ips.filter((ip) => ip.name.toLowerCase().includes(query)) : ips;
  }, [ipSearch, ips]);

  useEffect(() => {
    if (selectedIpId == null) {
      setGroups([]);
      setGroupsError(null);
      setSelectedGroupIds([]);
      return undefined;
    }
    let mounted = true;
    setGroups([]);
    setGroupsError(null);
    setSelectedGroupIds([]);
    void runWithDatabaseSpace('normal', (db) => groupRepository.findByIpId(db, selectedIpId))
      .then((nextGroups) => {
        if (mounted) {
          setGroups(nextGroups);
        }
      })
      .catch((error) => {
        if (mounted) {
          setGroups([]);
          setGroupsError(error instanceof Error ? error.message : '读取分组失败');
        }
      });
    return () => {
      mounted = false;
    };
  }, [groupReloadNonce, selectedIpId]);

  useEffect(() => {
    let mounted = true;
    setIsLoadingIps(true);
    void runWithDatabaseSpace('normal', async (db) => ipRepository.findAll(db))
      .then((nextIps) => {
        if (!mounted) {
          return;
        }
        setIps(nextIps);
        setSelectedIpId((current) => current ?? nextIps[0]?.id ?? null);
      })
      .catch((error) => {
        if (mounted) {
          showToast(error instanceof Error ? `读取 IP 失败：${error.message}` : '读取 IP 失败');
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
  }, [showToast]);

  async function finishShareEntry() {
    try {
      await finishNativeShareActivity();
    } catch {
      onClose();
    }
  }

  async function saveToIp(targetIpId: number | null) {
    if (isSavingRef.current) {
      return;
    }
    if (targetIpId == null) {
      showToast('请先创建一个普通模式 IP');
      return;
    }

    const importableItems = shareItems.filter((item) => item.kind !== 'file');
    if (importableItems.length === 0) {
      showToast('Pixory 暂不支持保存这些文件');
      return;
    }

    isSavingRef.current = true;
    setIsSaving(true);
    let successCount = 0;
    let failedCount = unsupportedCount;
    const preparedTags = mergeDelimitedDraftTagNames(selectedTags, tagInput);
    const targetGroupIds = targetIpId === selectedIpId ? selectedGroupIds : [];

    for (const [index, item] of importableItems.entries()) {
      setStatusText(`正在保存 ${index + 1}/${importableItems.length}：${item.name ?? '分享素材'}`);
      try {
        if (item.kind === 'image') {
          await importSingleImage({
            space: 'normal',
            ipId: targetIpId,
            groupIds: targetGroupIds,
            tagNames: preparedTags,
            pickedAsset: buildImagePickedAsset({
              ...item,
              sourceUri: item.uri,
            } as ShareCollectItem & { sourceUri: string }),
          });
        } else {
          await importVideosToIp({
            space: 'normal',
            ipId: targetIpId,
            groupIds: targetGroupIds,
            tagNames: preparedTags,
            pickedAssets: [buildVideoPickedAsset(item)],
            title: '分享视频保存',
          });
        }
        successCount += 1;
      } catch (error) {
        failedCount += 1;
        console.warn('Pixory share collect item failed.', {
          uri: item.uri,
          message: error instanceof Error ? error.message : 'unknown share import error',
        });
      }
    }

    if (successCount > 0) {
      if (targetGroupIds.length > 0 && preparedTags.length > 0) {
        emitTaxonomyChanged('normal', 'all');
      } else if (targetGroupIds.length > 0) {
        emitTaxonomyChanged('normal', 'groups');
      } else if (preparedTags.length > 0) {
        emitTaxonomyChanged('normal', 'tags');
      }
    }

    setStatusText(`已保存 ${successCount} 个，失败 ${failedCount} 个`);
    isSavingRef.current = false;
    setIsSaving(false);
    if (successCount > 0) {
      showToast(failedCount > 0 ? `已保存 ${successCount} 个，${failedCount} 个失败` : `已保存 ${successCount} 个`);
      onSaved();
      await finishShareEntry();
      return;
    }
    showToast('保存失败，请回到 Pixory 后重试');
  }

  async function handleSave() {
    await saveToIp(selectedIpId);
  }

  async function createIpAndSave() {
    if (isSavingRef.current) {
      return;
    }
    const name = newIpName.trim();
    if (!name) {
      setNewIpError('请输入新 IP 名称');
      return;
    }

    try {
      isSavingRef.current = true;
      setIsSaving(true);
      setNewIpError(null);
      const ip = await runWithDatabaseSpace('normal', (db) => ipRepository.create(db, { name }));
      setIps((current) => [ip, ...current]);
      setSelectedIpId(ip.id);
      setNewIpName('');
      setNewIpDialogVisible(false);
      isSavingRef.current = false;
      setIsSaving(false);
      await saveToIp(ip.id);
    } catch (error) {
      isSavingRef.current = false;
      setIsSaving(false);
      setNewIpError(error instanceof Error ? `创建 IP 失败：${error.message}` : '创建 IP 失败');
    }
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.overlay}
    >
      <Pressable disabled={isSaving} onPress={finishShareEntry} style={styles.backdrop} />
      <View style={styles.sheet}>
        <Image resizeMode="stretch" source={shareSheetPatternImage} style={styles.sheetPatternImage} />
        <View style={styles.handle} />
        <View style={styles.header}>
          <View>
            <Text style={styles.title}>保存到 Pixory</Text>
            <Text style={styles.meta}>
              {shareItems.length} 个素材{unsupportedCount > 0 ? `，${unsupportedCount} 个暂不支持` : ''}
            </Text>
          </View>
          <Pressable disabled={isSaving} hitSlop={8} onPress={finishShareEntry} style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}>
            <Ionicons color={colors.text.secondary} name="close" size={20} />
          </Pressable>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.previewRow}>
          {shareItems.slice(0, 6).map((item, index) => (
            <Pressable key={`${item.uri}-${index}`} onPress={() => setPreviewModalItem(item)} style={({ pressed }) => [styles.previewTile, pressed && styles.pressed]}>
              {item.kind === 'image' ? (
                <SecureImage contentFit="cover" space="normal" style={styles.previewImage} uri={item.uri} />
              ) : (
                <View style={styles.filePreview}>
                  <Ionicons color={item.kind === 'video' ? colors.primary.default : colors.text.secondary} name={item.kind === 'video' ? 'play-circle-outline' : 'document-outline'} size={22} />
                </View>
              )}
            </Pressable>
          ))}
        </ScrollView>

        {isLoadingIps && ips.length === 0 ? (
          <View style={styles.loadingState}>
            <ActivityIndicator color={colors.primary.default} size="small" />
            <Text style={styles.status}>正在读取可用 IP…</Text>
          </View>
        ) : ips.length === 0 ? (
          <EmptyState
            actionLabel="新建 IP 并保存"
            description="分享保存需要一个普通模式 IP 作为归属，点击下方即可立即创建并保存。"
            iconName="albums-outline"
            onAction={() => {
              setNewIpError(null);
              setNewIpDialogVisible(true);
            }}
            title="还没有可保存的 IP"
          />
        ) : (
          <>
            <ScrollView
              contentContainerStyle={styles.sheetScrollBody}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.section}>
                <View style={styles.sectionHeaderRow}>
                  <Text style={styles.sectionTitle}>目标 IP（共 {ips.length} 个）</Text>
                  <Pressable
                    accessibilityLabel="新建 IP"
                    accessibilityRole="button"
                    disabled={isSaving}
                    hitSlop={6}
                    onPress={() => {
                      setNewIpError(null);
                      setNewIpDialogVisible(true);
                    }}
                    style={({ pressed }) => [styles.createIpButton, pressed && styles.pressed]}
                  >
                    <Ionicons color={colors.primary.active} name="add-circle-outline" size={15} />
                    <Text style={styles.createIpText}>新建 IP</Text>
                  </Pressable>
                </View>
                {ips.length > 5 ? (
                  <TextInput
                    autoCapitalize="none"
                    autoCorrect={false}
                    editable={!isSaving}
                    onChangeText={setIpSearch}
                    placeholder="搜索目标 IP..."
                    placeholderTextColor={colors.text.placeholder}
                    selectionColor={colors.primary.default}
                    style={styles.searchInput}
                    value={ipSearch}
                  />
                ) : null}
                <ScrollView
                  contentContainerStyle={styles.optionList}
                  keyboardShouldPersistTaps="handled"
                  nestedScrollEnabled
                  style={styles.optionListScroll}
                >
                  {filteredIps.map((ip) => (
                    <OptionSelectRow key={ip.id} label={ip.name} meta="普通模式" onPress={() => setSelectedIpId(ip.id)} selected={selectedIpId === ip.id} />
                  ))}
                  {filteredIps.length === 0 ? (
                    <Text style={styles.status}>没有匹配的 IP</Text>
                  ) : null}
                </ScrollView>
              </View>

              <View style={styles.section}>
                <Pressable
                  disabled={isSaving}
                  onPress={() => setIsOrganizeExpanded((prev) => !prev)}
                  style={({ pressed }) => [styles.organizeToggle, pressed && styles.pressed]}
                >
                  <View style={styles.organizeToggleLeft}>
                    <Ionicons color={colors.text.primary} name="options-outline" size={15} />
                    <Text style={styles.organizeToggleText}>
                      快捷分类（分组 / 标签，可选）
                      {selectedGroupIds.length > 0 || selectedTags.length > 0
                        ? ` · 已选 ${selectedGroupIds.length} 组 / ${selectedTags.length} 标签`
                        : ''}
                    </Text>
                  </View>
                  <Ionicons
                    color={colors.text.secondary}
                    name={isOrganizeExpanded ? 'chevron-up' : 'chevron-down'}
                    size={16}
                  />
                </Pressable>

                {isOrganizeExpanded ? (
                  <View style={styles.organizeBody}>
                    <View style={styles.subSection}>
                      <Text style={styles.sectionTitle}>目标分组</Text>
                      {groupsError ? (
                        <Pressable
                          accessibilityLabel="重新加载分组"
                          accessibilityRole="button"
                          hitSlop={6}
                          onPress={() => setGroupReloadNonce((n) => n + 1)}
                          style={({ pressed }) => [styles.inlineRetryRow, pressed && styles.pressed]}
                        >
                          <Text accessibilityRole="alert" style={styles.inlineErrorText}>读取分组失败：{groupsError}</Text>
                          <Text style={styles.inlineRetryText}>重试</Text>
                        </Pressable>
                      ) : null}
                      <ScrollView
                        contentContainerStyle={styles.groupChipRow}
                        horizontal
                        keyboardShouldPersistTaps="handled"
                        showsHorizontalScrollIndicator={false}
                      >
                        {groups.map((group) => {
                          const selected = selectedGroupIds.includes(group.id);
                          return (
                            <Pressable
                              key={group.id}
                              accessibilityLabel={`分组 ${group.name}`}
                              accessibilityRole="button"
                              accessibilityState={{ selected }}
                              hitSlop={6}
                              onPress={() =>
                                setSelectedGroupIds((current) =>
                                  current.includes(group.id)
                                    ? current.filter((id) => id !== group.id)
                                    : [...current, group.id]
                                )
                              }
                              style={[styles.groupChip, selected && styles.groupChipSelected]}
                            >
                              <Text numberOfLines={1} style={[styles.groupChipText, selected && styles.groupChipTextSelected]}>
                                {group.name}
                              </Text>
                            </Pressable>
                          );
                        })}
                        {selectedIpId != null ? (
                          <Pressable
                            accessibilityLabel="新建分组"
                            accessibilityRole="button"
                            hitSlop={6}
                            onPress={() => setIsCreateGroupVisible(true)}
                            style={styles.groupChip}
                          >
                            <Text style={styles.groupChipText}>+ 新建分组</Text>
                          </Pressable>
                        ) : null}
                      </ScrollView>
                    </View>

                    <View style={styles.subSection}>
                      <Text style={styles.sectionTitle}>标签（全局智能补全）</Text>
                      <UnifiedTagPicker
                        editable={!isSaving}
                        inputValue={tagInput}
                        ipId={selectedIpId}
                        maxQuickChipHeight={88}
                        onInputChange={setTagInput}
                        onSelectedTagNamesChange={setSelectedTags}
                        selectedTagNames={selectedTags}
                        space="normal"
                      />
                    </View>
                  </View>
                ) : null}
              </View>
            </ScrollView>
            <Text style={styles.status}>{statusText}</Text>
            <PrimaryButton label={isSaving ? '保存中' : '保存'} loading={isSaving} onPress={handleSave} />
          </>
        )}
      </View>
      {previewModalItem ? (
        <Pressable onPress={() => setPreviewModalItem(null)} style={styles.previewModalBackdrop}>
          <View style={styles.previewModalCard}>
            <Image resizeMode="stretch" source={shareSheetPatternImage} style={styles.previewModalPatternImage} />
            {previewModalItem.kind === 'image' ? (
              <SecureImage contentFit="contain" space="normal" style={styles.previewModalImage} uri={previewModalItem.uri} />
            ) : (
              <View style={styles.previewModalFile}>
                <Ionicons color={colors.primary.default} name={previewModalItem.kind === 'video' ? 'play-circle-outline' : 'document-outline'} size={42} />
                <Text numberOfLines={2} style={styles.previewModalName}>{previewModalItem.name ?? '分享素材'}</Text>
              </View>
            )}
          </View>
        </Pressable>
      ) : null}
      <AppDialog
        dismissible={!isSaving}
        message="新建后会直接把这次分享素材保存到该 IP。"
        onClose={() => {
          if (isSaving) return;
          setNewIpError(null);
          setNewIpDialogVisible(false);
        }}
        onPrimary={createIpAndSave}
        primaryDisabled={isSaving || !newIpName.trim()}
        primaryLabel={isSaving ? '保存中…' : '创建并保存'}
        space="normal"
        title="新建 IP"
        visible={newIpDialogVisible}
      >
        <TextInput
          autoFocus
          editable={!isSaving}
          onChangeText={(value) => {
            setNewIpName(value);
            if (newIpError) {
              setNewIpError(null);
            }
          }}
          placeholder="例如：角色设定参考"
          placeholderTextColor={colors.text.placeholder}
          selectionColor={colors.primary.default}
          style={styles.input}
          value={newIpName}
        />
        {newIpError ? <Text accessibilityRole="alert" style={styles.inlineErrorText}>{newIpError}</Text> : null}
      </AppDialog>
      <QuickCreateGroupDialog
        ipId={selectedIpId}
        onClose={() => setIsCreateGroupVisible(false)}
        onCreated={(created) => {
          setGroups((current) => [created, ...current]);
          setSelectedGroupIds((current) => (current.includes(created.id) ? current : [...current, created.id]));
        }}
        space="normal"
        visible={isCreateGroupVisible}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(30, 34, 28, 0.18)',
    justifyContent: 'flex-end',
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
  },
  sheet: {
    backgroundColor: colors.background.page,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    gap: rhythm.entryCardGap,
    maxHeight: '86%',
    overflow: 'hidden',
    paddingBottom: spacing[6],
    paddingHorizontal: layout.pagePaddingHorizontal,
    paddingTop: spacing[2],
    ...shadows.floating,
  },
  sheetPatternImage: {
    ...StyleSheet.absoluteFillObject,
    opacity: 0.24,
  },
  handle: {
    alignSelf: 'center',
    backgroundColor: colors.border.default,
    borderRadius: radius.pill,
    height: 4,
    width: 42,
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  title: {
    ...typography.textStyles.navTitle,
    color: colors.text.title,
  },
  meta: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  iconButton: {
    alignItems: 'center',
    borderRadius: radius.pill,
    height: 34,
    justifyContent: 'center',
    width: 34,
  },
  previewRow: {
    paddingRight: spacing[2],
    flexDirection: 'row',
    gap: rhythm.compactGridGap,
  },
  previewTile: {
    backgroundColor: colors.background.empty,
    borderColor: colors.border.subtle,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    height: 54,
    overflow: 'hidden',
    width: 54,
  },
  previewImage: {
    height: '100%',
    width: '100%',
  },
  filePreview: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  sheetScrollBody: {
    gap: rhythm.listCardGap,
  },
  section: {
    gap: rhythm.fieldContentGap,
  },
  sectionHeaderRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: spacing[2],
  },
  loadingState: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    justifyContent: 'center',
    paddingVertical: spacing[6],
  },
  inlineRetryRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
  },
  inlineErrorText: {
    ...typography.textStyles.caption,
    color: colors.semantic.danger,
  },
  inlineRetryText: {
    ...typography.textStyles.caption,
    color: colors.primary.default,
    fontWeight: '600',
  },
  sectionTitle: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    fontWeight: '700',
  },
  searchInput: {
    ...typography.textStyles.caption,
    backgroundColor: colors.background.surface,
    borderColor: colors.border.default,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    color: colors.text.title,
    minHeight: 38,
    paddingHorizontal: spacing[3],
  },
  optionListScroll: {
    maxHeight: 168,
  },
  optionList: {
    gap: rhythm.microGap,
  },
  organizeToggle: {
    alignItems: 'center',
    backgroundColor: colors.background.surface,
    borderColor: colors.border.default,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 42,
    paddingHorizontal: spacing[3],
  },
  organizeToggleLeft: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: spacing[1.5],
  },
  organizeToggleText: {
    ...typography.textStyles.caption,
    color: colors.text.primary,
    flex: 1,
    fontWeight: '600',
  },
  organizeBody: {
    gap: rhythm.listCardGap,
    paddingTop: spacing[1],
  },
  subSection: {
    gap: rhythm.fieldContentGap,
  },
  groupChipRow: {
    flexDirection: 'row',
    gap: spacing[1.5],
  },
  groupChip: {
    alignItems: 'center',
    backgroundColor: colors.background.surface,
    borderColor: colors.border.default,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    minHeight: 32,
    justifyContent: 'center',
    paddingHorizontal: spacing[3],
  },
  groupChipSelected: {
    backgroundColor: colors.primary.default,
    borderColor: colors.primary.default,
  },
  groupChipText: {
    ...typography.textStyles.micro,
    color: colors.text.primary,
    fontWeight: '600',
    maxWidth: 120,
  },
  groupChipTextSelected: {
    color: colors.text.inverse,
  },
  createIpButton: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: colors.primary.weak,
    borderRadius: radius.pill,
    flexDirection: 'row',
    gap: spacing[1],
    minHeight: 34,
    paddingHorizontal: spacing[3],
  },
  createIpText: {
    ...typography.textStyles.caption,
    color: colors.primary.active,
    fontWeight: '700',
  },
  input: {
    ...typography.textStyles.body,
    backgroundColor: colors.background.surface,
    borderColor: colors.border.default,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    color: colors.text.title,
    minHeight: 46,
    paddingHorizontal: spacing[3],
  },
  status: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  previewModalBackdrop: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    backgroundColor: 'rgba(28, 31, 26, 0.74)',
    justifyContent: 'center',
    padding: spacing[5],
  },
  previewModalCard: {
    backgroundColor: colors.background.page,
    borderRadius: radius.lg,
    maxHeight: '80%',
    overflow: 'hidden',
    width: '100%',
  },
  previewModalPatternImage: {
    ...StyleSheet.absoluteFillObject,
    opacity: 0.24,
  },
  previewModalImage: {
    aspectRatio: 1,
    width: '100%',
  },
  previewModalFile: {
    alignItems: 'center',
    gap: spacing[3],
    minHeight: 220,
    justifyContent: 'center',
    padding: spacing[5],
  },
  previewModalName: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.title,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.72,
  },
});
