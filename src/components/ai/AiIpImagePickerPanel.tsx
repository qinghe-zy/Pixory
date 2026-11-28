import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import {
  groupRepository,
  imageRepository,
  isDatabaseSpaceActive,
  runWithDatabaseSpace,
  tagRepository,
  type ImageListItem,
  type PixorySpace,
  type TagUsageItem,
} from '../../database';
import { colors, radius, spacing, typography } from '../../design/tokens';
import { subscribeTaxonomyChanged } from '../../taxonomy';
import { SecureImage } from '../SecureImage';
import { aiLightColors } from './aiLightTheme';

export interface IpImageItem {
  id: number;
  uri: string;
  name: string;
  size?: number | null;
  mimeType?: string | null;
}

interface AiIpImagePickerPanelProps {
  ipId?: number | null;
  space?: PixorySpace;
  visible: boolean;
  selectedUris: string[];
  onToggleImage: (image: IpImageItem) => void;
  onClose: () => void;
}

type PickerScopeMode = 'ip' | 'global';

interface PickerGroupChip {
  id: number;
  name: string;
  ipName?: string;
}

const MAX_GROUP_CHIPS = 24;
const MAX_TAG_CHIPS = 16;
const MAX_PICKER_IMAGES = 100;

export const AiIpImagePickerPanel = memo(function AiIpImagePickerPanel({
  ipId,
  space = 'normal',
  visible,
  selectedUris,
  onToggleImage,
  onClose,
}: AiIpImagePickerPanelProps) {
  const contextKey = `${space}:${ipId ?? 'global'}`;
  const defaultScope: PickerScopeMode = ipId != null ? 'ip' : 'global';

  const [syncedContextKey, setSyncedContextKey] = useState(contextKey);
  const [scopeMode, setScopeMode] = useState<PickerScopeMode>(defaultScope);
  const [selectedGroupId, setSelectedGroupId] = useState<number | null>(null);
  const [selectedTagId, setSelectedTagId] = useState<number | null>(null);
  const [groups, setGroups] = useState<PickerGroupChip[]>([]);
  const [tags, setTags] = useState<TagUsageItem[]>([]);
  const [images, setImages] = useState<ImageListItem[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);

  // Synchronously derive clean effective state whenever space/ipId changes before effects fire
  const isContextSynced = syncedContextKey === contextKey;
  const effectiveScope: PickerScopeMode = isContextSynced
    ? ipId != null
      ? scopeMode
      : 'global'
    : defaultScope;
  const effectiveGroupId = isContextSynced ? selectedGroupId : null;
  const effectiveTagId = isContextSynced ? selectedTagId : null;
  const effectiveGroups = isContextSynced ? groups : [];
  const effectiveTags = isContextSynced ? tags : [];
  const effectiveImages = isContextSynced ? images : [];
  const effectiveTotalCount = isContextSynced ? totalCount : 0;

  // Reset scope, filters, and cached slices cleanly whenever visibility, space, or bound IP changes
  useEffect(() => {
    setSyncedContextKey(contextKey);
    setScopeMode(ipId != null ? 'ip' : 'global');
    setSelectedGroupId(null);
    setSelectedTagId(null);
    setGroups([]);
    setTags([]);
    setImages([]);
    setTotalCount(0);
    setLoadError(null);
    if (!visible) {
      setLoading(false);
    }
  }, [contextKey, ipId, visible]);

  useEffect(() => {
    if (!visible) {
      return undefined;
    }
    return subscribeTaxonomyChanged(space, () => {
      setRefreshNonce((n) => n + 1);
    });
  }, [space, visible]);

  // Load quick group & tag filter chips for current scope + space
  useEffect(() => {
    if (!visible || !isContextSynced) {
      return;
    }
    if (
      space === 'personal' &&
      typeof isDatabaseSpaceActive === 'function' &&
      !isDatabaseSpaceActive('personal')
    ) {
      setGroups([]);
      setTags([]);
      return;
    }

    let isCancelled = false;
    void runWithDatabaseSpace(space, async (db) => {
      if (effectiveScope === 'ip' && ipId != null) {
        const [ipGroups, ipTags] = await Promise.all([
          groupRepository.findByIpId(db, ipId),
          tagRepository.findUsageOverviewByIpId(db, ipId),
        ]);
        return {
          groups: ipGroups.slice(0, MAX_GROUP_CHIPS).map((g) => ({
            id: g.id,
            name: g.name,
          })),
          tags: ipTags
            .filter((t) => t.imageCount > 0)
            .sort((a, b) => b.imageCount - a.imageCount)
            .slice(0, MAX_TAG_CHIPS),
        };
      }

      const [allGroups, allTags] = await Promise.all([
        groupRepository.findAllWithIpName(db),
        tagRepository.findUsageOverview(db),
      ]);
      return {
        groups: allGroups.slice(0, MAX_GROUP_CHIPS).map((g) => ({
          id: g.id,
          name: g.name,
          ipName: g.ipName,
        })),
        tags: allTags
          .filter((t) => t.imageCount > 0)
          .sort((a, b) => b.imageCount - a.imageCount)
          .slice(0, MAX_TAG_CHIPS),
      };
    })
      .then((result) => {
        if (!isCancelled) {
          setGroups(result.groups);
          setTags(result.tags);
        }
      })
      .catch(() => {
        if (!isCancelled) {
          setGroups([]);
          setTags([]);
        }
      });

    return () => {
      isCancelled = true;
    };
  }, [effectiveScope, ipId, isContextSynced, refreshNonce, space, visible]);

  // Load filtered image candidates for current scope, group, and tag
  useEffect(() => {
    if (!visible || !isContextSynced) {
      return;
    }
    if (
      space === 'personal' &&
      typeof isDatabaseSpaceActive === 'function' &&
      !isDatabaseSpaceActive('personal')
    ) {
      setImages([]);
      setTotalCount(0);
      setLoadError(null);
      setLoading(false);
      return;
    }

    let isCancelled = false;
    setLoading(true);
    setLoadError(null);

    void runWithDatabaseSpace(space, async (db) => {
      const page = await imageRepository.findFilteredPage(db, {
        ipId: effectiveScope === 'ip' && ipId != null ? ipId : undefined,
        groupIds: effectiveGroupId != null ? [effectiveGroupId] : undefined,
        tagIds: effectiveTagId != null ? [effectiveTagId] : undefined,
        mediaType: 'image',
        limit: MAX_PICKER_IMAGES,
        offset: 0,
      });

      return {
        items: page.items,
        totalCount: page.totalCount ?? page.items.length,
      };
    })
      .then((loaded) => {
        if (!isCancelled) {
          setImages(loaded.items);
          setTotalCount(loaded.totalCount);
          setLoadError(null);
          setLoading(false);
        }
      })
      .catch((error) => {
        if (!isCancelled) {
          setImages([]);
          setTotalCount(0);
          setLoadError(error instanceof Error ? error.message : '读取素材失败');
          setLoading(false);
        }
      });

    return () => {
      isCancelled = true;
    };
  }, [effectiveGroupId, effectiveScope, effectiveTagId, ipId, isContextSynced, refreshNonce, space, visible]);

  const selectedUriSet = useMemo(() => new Set(selectedUris), [selectedUris]);

  const renderPreviewItem = useCallback(
    ({ item }: { item: ImageListItem }) => {
      const displayUri =
        item.thumbnailFileUri || item.coverThumbnailFileUri || item.originalFileUri;
      const mainUri = item.originalFileUri || item.thumbnailFileUri || '';
      const thumbUri = item.thumbnailFileUri || '';
      const isSelected = Boolean(
        selectedUriSet.has(mainUri) || (thumbUri && selectedUriSet.has(thumbUri)),
      );

      return (
        <Pressable
          accessibilityLabel={`${item.originalFilename || '素材图片'}${isSelected ? '，已选中' : ''}`}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: isSelected }}
          onPress={() => {
            onToggleImage({
              id: item.id,
              uri: mainUri,
              name: item.originalFilename || `image-${item.id}.jpg`,
              size: item.fileSize ?? null,
              mimeType: item.mimeType ?? 'image/jpeg',
            });
          }}
          style={({ pressed }) => [
            styles.previewCard,
            isSelected && styles.previewCardSelected,
            pressed && styles.pressed,
          ]}
        >
          {displayUri ? (
            <SecureImage
              contentFit="cover"
              recyclingKey={`ai-picker-${space}-${item.id}`}
              space={space}
              style={styles.previewImage}
              uri={displayUri}
            />
          ) : null}
          {isSelected ? <View style={styles.selectedOverlay} /> : null}
          <View
            style={[
              styles.checkBadge,
              isSelected ? styles.checkBadgeSelected : styles.checkBadgeUnselected,
            ]}
          >
            {isSelected ? (
              <Ionicons color={colors.text.inverse} name="checkmark" size={11} />
            ) : null}
          </View>
        </Pressable>
      );
    },
    [onToggleImage, selectedUriSet, space],
  );

  if (!visible) {
    return null;
  }

  const handleSelectScope = (nextScope: PickerScopeMode) => {
    if (nextScope === effectiveScope) {
      return;
    }
    setScopeMode(nextScope);
    setSelectedGroupId(null);
    setSelectedTagId(null);
    setGroups([]);
    setTags([]);
    setImages([]);
    setTotalCount(0);
  };

  const hasFilterChips = effectiveGroups.length > 0 || effectiveTags.length > 0;
  const hasActiveFilter = effectiveGroupId != null || effectiveTagId != null;
  const totalSelectedCount = selectedUris.length;
  const countLabel =
    totalSelectedCount > 0
      ? `(已选 ${totalSelectedCount} 张)`
      : effectiveTotalCount > effectiveImages.length
        ? `(前 ${effectiveImages.length}/${effectiveTotalCount} 张)`
        : `(共 ${effectiveTotalCount} 张)`;

  return (
    <View style={styles.container}>
      {/* Header bar */}
      <View style={styles.header}>
        <View style={styles.headerTitleWrap}>
          <Ionicons color={aiLightColors.primary} name="albums-outline" size={17} />
          <Text numberOfLines={1} style={styles.headerTitle}>
            {effectiveScope === 'global' ? '全库图片素材' : 'IP 图片素材'}
          </Text>
          <Text numberOfLines={1} style={styles.headerCount}>
            {countLabel}
          </Text>
          {loading && effectiveImages.length > 0 ? (
            <ActivityIndicator color={aiLightColors.primary} size="small" />
          ) : null}
        </View>
        <View style={styles.headerActions}>
          {ipId != null ? (
            <View style={styles.scopeToggleGroup}>
              <Pressable
                accessibilityLabel="仅看当前 IP 图片"
                accessibilityRole="button"
                accessibilityState={{ selected: effectiveScope === 'ip' }}
                hitSlop={10}
                onPress={() => handleSelectScope('ip')}
                style={[
                  styles.scopeTogglePill,
                  effectiveScope === 'ip' && styles.scopeTogglePillActive,
                ]}
              >
                <Text
                  style={[
                    styles.scopeToggleText,
                    effectiveScope === 'ip' && styles.scopeToggleTextActive,
                  ]}
                >
                  本 IP
                </Text>
              </Pressable>
              <Pressable
                accessibilityLabel="跨 IP 查看全库图片"
                accessibilityRole="button"
                accessibilityState={{ selected: effectiveScope === 'global' }}
                hitSlop={10}
                onPress={() => handleSelectScope('global')}
                style={[
                  styles.scopeTogglePill,
                  effectiveScope === 'global' && styles.scopeTogglePillActive,
                ]}
              >
                <Text
                  style={[
                    styles.scopeToggleText,
                    effectiveScope === 'global' && styles.scopeToggleTextActive,
                  ]}
                >
                  全库
                </Text>
              </Pressable>
            </View>
          ) : null}
          <Pressable
            accessibilityLabel="收起图片素材选择"
            accessibilityRole="button"
            hitSlop={10}
            onPress={onClose}
            style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
          >
            <Ionicons color={aiLightColors.muted} name="close" size={18} />
          </Pressable>
        </View>
      </View>

      {/* Compact group & tag quick filter strip */}
      {hasFilterChips ? (
        <ScrollView
          contentContainerStyle={styles.filterChipsRow}
          horizontal
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          showsHorizontalScrollIndicator={false}
          style={styles.filterChipsScroll}
        >
          <Pressable
            accessibilityLabel="显示全部图片"
            accessibilityRole="button"
            accessibilityState={{ selected: !hasActiveFilter }}
            hitSlop={6}
            onPress={() => {
              setSelectedGroupId(null);
              setSelectedTagId(null);
            }}
            style={[
              styles.filterChip,
              !hasActiveFilter && styles.filterChipActive,
            ]}
          >
            <Text
              style={[
                styles.filterChipText,
                !hasActiveFilter && styles.filterChipTextActive,
              ]}
            >
              全部
            </Text>
          </Pressable>
          {effectiveGroups.map((group) => {
            const active = effectiveGroupId === group.id;
            const label =
              effectiveScope === 'global' && group.ipName
                ? `${group.ipName} · ${group.name}`
                : group.name;
            return (
              <Pressable
                key={`group-${group.id}`}
                accessibilityLabel={`按分组 ${label} 筛选`}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                hitSlop={6}
                onPress={() =>
                  setSelectedGroupId((current) => (current === group.id ? null : group.id))
                }
                style={[styles.filterChip, active && styles.filterChipActive]}
              >
                <Ionicons
                  color={active ? colors.text.inverse : aiLightColors.muted}
                  name="folder-outline"
                  size={11}
                />
                <Text
                  numberOfLines={1}
                  style={[styles.filterChipText, active && styles.filterChipTextActive]}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
          {effectiveTags.map((tag) => {
            const active = effectiveTagId === tag.id;
            return (
              <Pressable
                key={`tag-${tag.id}`}
                accessibilityLabel={`按标签 ${tag.name} 筛选`}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                hitSlop={6}
                onPress={() =>
                  setSelectedTagId((current) => (current === tag.id ? null : tag.id))
                }
                style={[styles.filterChip, active && styles.filterChipActive]}
              >
                <Text
                  numberOfLines={1}
                  style={[styles.filterChipText, active && styles.filterChipTextActive]}
                >
                  #{tag.name}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      {/* Body: Virtualized 3-column grid with explicit loading/error/empty states */}
      {loading && effectiveImages.length === 0 ? (
        <View style={styles.statusBox}>
          <ActivityIndicator color={aiLightColors.primary} size="small" />
          <Text style={styles.statusText}>正在加载图片素材…</Text>
        </View>
      ) : loadError && effectiveImages.length === 0 ? (
        <View style={styles.statusBox}>
          <Text accessibilityRole="alert" style={styles.statusText}>读取失败：{loadError}</Text>
          <Pressable
            accessibilityLabel="重新加载图片素材"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => setRefreshNonce((n) => n + 1)}
            style={({ pressed }) => [styles.inlineRetryChip, pressed && styles.pressed]}
          >
            <Text style={styles.inlineRetryText}>重试</Text>
          </Pressable>
        </View>
      ) : effectiveImages.length === 0 ? (
        <View style={styles.statusBox}>
          <Text style={styles.statusText}>
            {hasActiveFilter
              ? '当前分组或标签下暂无图片素材'
              : effectiveScope === 'global'
                ? '当前空间全库暂无图片素材'
                : '当前 IP 暂无图片素材'}
          </Text>
          {hasActiveFilter ? (
            <Pressable
              accessibilityLabel="清除筛选"
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => {
                setSelectedGroupId(null);
                setSelectedTagId(null);
              }}
              style={({ pressed }) => [styles.inlineRetryChip, pressed && styles.pressed]}
            >
              <Text style={styles.inlineRetryText}>清除筛选</Text>
            </Pressable>
          ) : null}
        </View>
      ) : (
        <FlatList
          columnWrapperStyle={styles.previewRow}
          contentContainerStyle={styles.previewGridContent}
          data={effectiveImages}
          initialNumToRender={12}
          keyExtractor={(item) => String(item.id)}
          keyboardShouldPersistTaps="handled"
          maxToRenderPerBatch={12}
          nestedScrollEnabled
          numColumns={3}
          renderItem={renderPreviewItem}
          showsVerticalScrollIndicator
          style={styles.previewScroll}
          windowSize={5}
        />
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    backgroundColor: colors.background.surface,
    borderColor: aiLightColors.hairline,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    marginTop: spacing[2],
    overflow: 'hidden',
    paddingBottom: spacing[2],
    paddingHorizontal: spacing[2],
    paddingTop: spacing[2],
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: spacing[1.5],
    paddingHorizontal: spacing[1],
  },
  headerTitleWrap: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: spacing[1.5],
    minWidth: 0,
  },
  headerActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[1.5],
  },
  headerTitle: {
    ...typography.textStyles.bodyStrong,
    color: aiLightColors.ink,
    flexShrink: 1,
  },
  headerCount: {
    ...typography.textStyles.caption,
    color: aiLightColors.muted,
    flexShrink: 0,
  },
  scopeToggleGroup: {
    alignItems: 'center',
    backgroundColor: colors.background.input,
    borderColor: colors.border.subtle,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    padding: 2,
  },
  scopeTogglePill: {
    borderRadius: radius.pill,
    paddingHorizontal: spacing[2],
    paddingVertical: 2,
  },
  scopeTogglePillActive: {
    backgroundColor: aiLightColors.primary,
  },
  scopeToggleText: {
    ...typography.textStyles.micro,
    color: aiLightColors.muted,
    fontWeight: '600',
  },
  scopeToggleTextActive: {
    color: colors.text.inverse,
  },
  filterChipsScroll: {
    marginBottom: spacing[2],
  },
  filterChipsRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[1.5],
    paddingHorizontal: spacing[1],
  },
  filterChip: {
    alignItems: 'center',
    backgroundColor: colors.background.input,
    borderColor: colors.border.subtle,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[1],
    maxWidth: 150,
    paddingHorizontal: spacing[2],
    paddingVertical: spacing[1],
  },
  filterChipActive: {
    backgroundColor: aiLightColors.primary,
    borderColor: aiLightColors.primary,
  },
  filterChipText: {
    ...typography.textStyles.micro,
    color: aiLightColors.ink,
  },
  filterChipTextActive: {
    color: colors.text.inverse,
    fontWeight: '600',
  },
  closeButton: {
    alignItems: 'center',
    height: 24,
    justifyContent: 'center',
    width: 24,
  },
  /* --- Matching ImportImagesScreen 2-row scrollable grid style --- */
  previewScroll: {
    maxHeight: 176,
  },
  previewGridContent: {
    gap: spacing[1],
  },
  previewRow: {
    gap: spacing[1],
  },
  previewCard: {
    aspectRatio: 1.5,
    backgroundColor: colors.background.empty,
    borderColor: colors.border.default,
    borderRadius: radius.xs,
    borderWidth: StyleSheet.hairlineWidth,
    flexBasis: '32%',
    maxWidth: '32.6%',
    overflow: 'hidden',
    position: 'relative',
  },
  previewCardSelected: {
    borderColor: aiLightColors.primary,
    borderWidth: 2,
  },
  previewImage: {
    height: '100%',
    width: '100%',
  },
  selectedOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: colors.overlay.image,
  },
  checkBadge: {
    alignItems: 'center',
    borderRadius: radius.pill,
    height: 18,
    justifyContent: 'center',
    position: 'absolute',
    right: spacing[1],
    top: spacing[1],
    width: 18,
  },
  checkBadgeSelected: {
    backgroundColor: aiLightColors.primary,
  },
  checkBadgeUnselected: {
    backgroundColor: colors.overlay.iconMuted,
    borderColor: colors.background.surface,
    borderWidth: 1.2,
  },
  statusBox: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[2],
    justifyContent: 'center',
    paddingVertical: spacing[5],
  },
  statusText: {
    ...typography.textStyles.caption,
    color: aiLightColors.muted,
  },
  inlineRetryChip: {
    backgroundColor: colors.background.input,
    borderColor: colors.border.default,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    minHeight: 28,
    justifyContent: 'center',
    paddingHorizontal: spacing[3],
  },
  inlineRetryText: {
    ...typography.textStyles.micro,
    color: aiLightColors.primary,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.8,
  },
});
