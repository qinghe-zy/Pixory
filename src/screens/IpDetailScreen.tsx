import { Ionicons, MaterialIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';

import { AppActionSheet } from '../components/AppActionSheet';
import { AppDialog } from '../components/AppDialog';
import { AssetPeekModal } from '../components/AssetPeekModal';
import { GalleryStatusBarShield } from '../components/GalleryHeaders';
import { GroupRenameDialog } from '../components/GroupRenameDialog';
import { IpDetailDrawer } from '../components/IpDetailDrawer';
import { MediaCountMeta } from '../components/MediaCountMeta';
import { PageStateBlock } from '../components/PageStateBlock';
import { PersonalStealthCurtain } from '../components/PersonalStealthCurtain';
import { ScreenScaffold } from '../components/ScreenScaffold';
import { SectionHeader } from '../components/SectionHeader';
import { SecureImage } from '../components/SecureImage';
import { SwitchSettingRow } from '../components/SwitchSettingRow';
import { ThumbnailTile } from '../components/ThumbnailTile';
import { commonButtonCopy, commonEmptyStateCopy } from '../constants/copy';
import { getGroupTypeLabel, normalizeGroupCategoryValue } from '../constants/groups';
import { PERSONAL_COVER_BLUR_OPTIONS, resolvePersonalCoverBlurRadius } from '../constants/privacy';
import { groupRepository, imageRepository, importBatchRepository, ipRepository, runWithDatabaseSpace, type GroupListItem, type ImageListItem, type ImportBatchSummary, type IpDetailRecord, type PixorySpace } from '../database';
import { colors, layout, radius, rhythm, spacing, typography } from '../design/tokens';
import { useScreenLoad } from '../hooks/useScreenLoad';
import { useToast } from '../components/AppToast';
import type { ImageViewerContext } from '../navigation/imageViewerContext';
import { emitAssetPatched, subscribeAssetMutations } from '../services/assetMutationEvents';
import { emitTaxonomyChanged } from '../taxonomy';
import { useLastViewedAssetId } from '../services/globalViewState';
import { formatDateTime, getIpInitials } from '../utils/formatters';
import type { GalleryDensityTokens } from '../utils/galleryDensityPolicy';

interface IpDetailScreenProps {
  ipId: number;
  space?: PixorySpace;
  refreshToken: number;
  onBack: () => void;
  onEdit: () => void;
  onEditGroup: (groupId: number) => void;
  onImportImages: () => void;
  onCreateGroup: () => void;
  onOpenGroups: () => void;
  onOpenGroup: (groupId: number) => void;
  onOpenGroupCoverPicker: (groupId: number) => void;
  onOpenAllImages: () => void;
  onOpenBatchManagement: (imageId?: number) => void;
  onOpenImportBatches: () => void;
  onOpenNeedsOrganizing: () => void;
  onOpenCoverPicker: () => void;
  onOpenImage: (imageId: number, context: ImageViewerContext) => void;
  onOpenImageDetail: (imageId: number) => void;
  onChanged: () => void;
}

const RECENT_GRID_COLUMNS = 3;
const RECENT_GRID_MAX_ITEMS = 9;
const RECENT_GRID_DENSITY_TOKENS: GalleryDensityTokens = {
  columns: RECENT_GRID_COLUMNS,
  gap: 0,
  rowGap: 0,
  horizontalPadding: 0,
  borderRadius: 0,
  maxHeightRatio: 1,
  showSecondaryBadges: true,
  showNoteIndicator: true,
  allowPanoramaSpan: false,
  allowAnnotationFooter: false,
};

const QUICK_ACTIONS: ReadonlyArray<{
  key: 'import' | 'create-group' | 'all-images' | 'batch';
  label: string;
  subtitle: string;
  icon: ComponentProps<typeof MaterialIcons>['name'];
}> = [
  { key: 'import', label: '导入素材', subtitle: '本地相册 / 云盘', icon: 'cloud-upload' },
  { key: 'create-group', label: '新建分组', subtitle: '', icon: 'create-new-folder' },
  { key: 'all-images', label: '全部素材', subtitle: '', icon: 'collections-bookmark' },
  { key: 'batch', label: '批量管理', subtitle: '移动 / 导出 / 标签', icon: 'folder-special' },
];

export function IpDetailScreen({
  ipId,
  space = 'normal',
  refreshToken,
  onBack,
  onEdit,
  onEditGroup,
  onImportImages,
  onCreateGroup,
  onOpenGroups,
  onOpenGroup,
  onOpenGroupCoverPicker,
  onOpenAllImages,
  onOpenBatchManagement,
  onOpenImportBatches,
  onOpenNeedsOrganizing,
  onOpenCoverPicker,
  onOpenImage,
  onOpenImageDetail,
  onChanged,
}: IpDetailScreenProps) {
  const { showToast } = useToast();
  const lastViewedImageId = useLastViewedAssetId(space);
  const [actionGroup, setActionGroup] = useState<GroupListItem | null>(null);
  const [peekImage, setPeekImage] = useState<ImageListItem | null>(null);
  const [deleteGroup, setDeleteGroup] = useState<GroupListItem | null>(null);
  const [renameGroup, setRenameGroup] = useState<GroupListItem | null>(null);
  const [isDrawerVisible, setIsDrawerVisible] = useState(false);
  const drawerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (drawerTimerRef.current) {
        clearTimeout(drawerTimerRef.current);
        drawerTimerRef.current = null;
      }
    };
  }, []);

  function runAfterDrawerClose(action: () => void) {
    setIsDrawerVisible(false);
    if (drawerTimerRef.current) {
      clearTimeout(drawerTimerRef.current);
    }
    drawerTimerRef.current = setTimeout(() => {
      drawerTimerRef.current = null;
      action();
    }, 300);
  }
  const { data, isLoading, errorMessage, reload, setData } = useScreenLoad<{
    ip: IpDetailRecord;
    groups: GroupListItem[];
    recentImages: ImageListItem[];
    recentImportBatches: ImportBatchSummary[];
    needsOrganizingCount: number;
    organizationProgress: Awaited<ReturnType<typeof imageRepository.getOrganizationProgress>>;
  }>(
    async () => {
      const [ip, groups, recentImages, recentImportBatches, needsOrganizingCount, organizationProgress] = await runWithDatabaseSpace(space, (db) => Promise.all([
        ipRepository.findDetailById(db, ipId),
        groupRepository.findOverviewPreviewByIpId(db, ipId, 4),
        imageRepository.findRecentByIpId(db, ipId, RECENT_GRID_MAX_ITEMS, { mediaType: 'all' }),
        importBatchRepository.findByIpId(db, ipId, 3),
        imageRepository.countNeedsOrganizing(db, ipId),
        imageRepository.getOrganizationProgress(db, ipId),
      ]));

      if (!ip) {
        throw new Error('没有找到这个 IP。');
      }

      return { groups, ip, needsOrganizingCount, organizationProgress, recentImages, recentImportBatches };
    },
    ['IpDetailScreen', ipId, refreshToken, space],
    {
      formatError: (error) => {
        const message = error instanceof Error ? error.message : '未知错误';
        return message === '没有找到这个 IP。' ? message : `读取详情失败：${message}`;
      },
    }
  );

  useEffect(() => {
    return subscribeAssetMutations(space, (event) => {
      setData((current) => {
        if (!current) return current;
        if (event.type === 'deleted') {
          const nextRecent = current.recentImages.filter((item) => item.id !== event.imageId);
          return nextRecent.length === current.recentImages.length
            ? current
            : { ...current, recentImages: nextRecent };
        }
        let changed = false;
        const nextRecent = current.recentImages.map((item) => {
          if (item.id !== event.imageId) return item;
          changed = true;
          return { ...item, ...event.patch };
        });
        return changed ? { ...current, recentImages: nextRecent } : current;
      });
    });
  }, [setData, space]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gestureState) => {
          return gestureState.dx < -30 && Math.abs(gestureState.dx) > Math.abs(gestureState.dy);
        },
        onPanResponderRelease: (_, gestureState) => {
          if (gestureState.dx < -50) {
            setIsDrawerVisible(true);
          }
        },
      }),
    []
  );

  const ip = data?.ip;
  const totalMaterialCount = ip ? (ip.imageCount ?? 0) + (ip.videoCount ?? 0) : 0;
  const groups = data?.groups ?? [];
  const recentImages = data?.recentImages ?? [];
  const recentImportBatches = data?.recentImportBatches ?? [];
  const needsOrganizingCount = data?.needsOrganizingCount ?? 0;
  const organizationProgress = data?.organizationProgress;
  const managementSummary = needsOrganizingCount > 0 || Boolean(organizationProgress) || recentImportBatches.length > 0;
  const activeCoverBlurRadius = resolvePersonalCoverBlurRadius(ip?.coverBlurRadius);
  const personalCoverBlurRadius = space === 'personal' && (ip?.coverBlurEnabled ?? true) ? activeCoverBlurRadius : undefined;
  const groupCoverBlurRadius = personalCoverBlurRadius;
  const recentImagesRef = useRef(recentImages);
  recentImagesRef.current = recentImages;

  const recentGridRows = useMemo(() => {
    const capped = recentImages.slice(0, RECENT_GRID_MAX_ITEMS);
    const rows: Array<Array<ImageListItem | null>> = [];
    for (let i = 0; i < capped.length; i += RECENT_GRID_COLUMNS) {
      const row: Array<ImageListItem | null> = capped.slice(i, i + RECENT_GRID_COLUMNS);
      while (row.length < RECENT_GRID_COLUMNS) {
        row.push(null);
      }
      rows.push(row);
    }
    return rows;
  }, [recentImages]);

  function handleQuickAction(key: (typeof QUICK_ACTIONS)[number]['key']) {
    if (key === 'import') {
      onImportImages();
      return;
    }

    if (key === 'create-group') {
      onCreateGroup();
      return;
    }

    if (key === 'all-images') {
      onOpenAllImages();
      return;
    }

    onOpenBatchManagement();
  }

  function confirmDeleteGroup() {
    if (!deleteGroup) {
      return;
    }

    const group = deleteGroup;
    setDeleteGroup(null);
    void (async () => {
      try {
        const deletedCount = await runWithDatabaseSpace(space, (db) => groupRepository.deleteById(db, group.id));
        if (deletedCount === 0) {
          throw new Error('没有找到这个分组。');
        }
        emitTaxonomyChanged(space, 'groups');
        showToast('已删除分组');
        reload();
        onChanged();
      } catch (error) {
        showToast(error instanceof Error ? `删除分组失败：${error.message}` : '删除分组失败');
      }
    })();
  }

  const handleOpenRecentImage = useCallback((imageId: number) => {
    const image = recentImagesRef.current.find((item) => item.id === imageId);
    if (image?.mediaType === 'video') {
      onOpenImageDetail(imageId);
      return;
    }

    onOpenImage(imageId, { type: 'ip-all', ipId, filter: { type: 'all' }, orderBy: 'createdAtDesc', space });
  }, [ipId, onOpenImage, onOpenImageDetail, space]);

  async function handleCoverPlayPress() {
    if (!ip) return;
    try {
      let targetVideoId: number | null = null;
      if (ip.coverImageAssetId != null) {
        const coverRow = await runWithDatabaseSpace(space, (db) =>
          db.getFirstAsync<{ id: number }>(
            `SELECT id FROM image_assets WHERE id = ? AND mediaType = 'video' AND deletedAt IS NULL LIMIT 1`,
            ip.coverImageAssetId,
          ),
        );
        targetVideoId = coverRow?.id ?? null;
      }
      if (!targetVideoId) {
        const row = await runWithDatabaseSpace(space, (db) =>
          db.getFirstAsync<{ id: number }>(
            `SELECT id FROM image_assets WHERE ipId = ? AND mediaType = 'video' AND deletedAt IS NULL ORDER BY updatedAt DESC, id DESC LIMIT 1`,
            ip.id,
          ),
        );
        targetVideoId = row?.id ?? null;
      }
      if (targetVideoId) {
        onOpenImageDetail(targetVideoId);
      } else {
        showToast('当前无可播放视频');
      }
    } catch (error) {
      showToast(error instanceof Error ? `打开视频失败：${error.message}` : '打开视频失败');
    }
  }

  const handleRecentTileLongPress = useCallback((imageId: number) => {
    const asset = recentImagesRef.current.find((item) => item.id === imageId);
    if (asset) {
      setPeekImage(asset);
    }
  }, []);

  const handleTogglePeekFavorite = useCallback((image: ImageListItem) => {
    void (async () => {
      try {
        const nextFav = !image.isFavorite;
        await runWithDatabaseSpace(space, (db) =>
          imageRepository.update(db, image.id, { isFavorite: nextFav, mediaType: image.mediaType }),
        );
        setData((current) =>
          current
            ? {
                ...current,
                recentImages: current.recentImages.map((item) =>
                  item.id === image.id ? { ...item, isFavorite: nextFav } : item,
                ),
              }
            : undefined,
        );
        setPeekImage((prev) => (prev && prev.id === image.id ? { ...prev, isFavorite: nextFav } : prev));
        emitAssetPatched(space, image.id, { isFavorite: nextFav });
        onChanged();
        showToast(nextFav ? '已收藏' : '已取消收藏');
      } catch (error) {
        showToast(error instanceof Error ? `收藏状态更新失败：${error.message}` : '收藏状态更新失败');
      }
    })();
  }, [onChanged, setData, showToast, space]);

  function handleCoverBlurChange(enabled: boolean) {
    void (async () => {
      try {
        await runWithDatabaseSpace(space, (db) => ipRepository.setCoverBlurEnabled(db, ipId, enabled));
        setData((current) => current ? { ...current, ip: { ...current.ip, coverBlurEnabled: enabled } } : undefined);
        onChanged();
      } catch (error) {
        showToast(error instanceof Error ? `更新封面模糊失败：${error.message}` : '更新封面模糊失败');
      }
    })();
  }

  function handleCoverBlurRadiusChange(radiusValue: number) {
    void (async () => {
      try {
        await runWithDatabaseSpace(space, (db) => ipRepository.setCoverBlurRadius(db, ipId, radiusValue));
        setData((current) => current ? { ...current, ip: { ...current.ip, coverBlurRadius: radiusValue } } : undefined);
        onChanged();
      } catch (error) {
        showToast(error instanceof Error ? `更新模糊强度失败：${error.message}` : '更新模糊强度失败');
      }
    })();
  }

  return (
    <View style={{ flex: 1 }} {...panResponder.panHandlers}>
    <ScreenScaffold backgroundColor="#f9f9f9" contentContainerStyle={styles.scaffoldContent} scrollable showHeader={false}>
      {!ip ? (
        <View style={[styles.fallbackTopBar, styles.pageInset]}>
          <Pressable
            accessibilityLabel="返回"
            accessibilityRole="button"
            hitSlop={8}
            onPress={onBack}
            style={({ pressed }) => [styles.fallbackBackButton, pressed && styles.pressed]}
          >
            <Ionicons color={colors.text.heading} name="chevron-back" size={22} />
          </Pressable>
        </View>
      ) : null}
      <PageStateBlock
        emptyDescription=""
        emptyTitle=""
        errorMessage={errorMessage}
        errorTitle="IP详情不可用"
        isEmpty={false}
        loading={isLoading}
        loadingDescription="本地 IP 详情读取完成后，这里会展示图片、分组和标签概览。"
        loadingTitle="正在读取 IP 详情"
        onRetry={reload}
      >
        {ip ? (
          <>
            <View style={[styles.heroCardWrap, styles.pageInset]}>
            <View style={styles.heroCard}>
              <Pressable
                accessibilityLabel={ip.videoCount > 0 && ip.imageCount === 0 ? `播放 ${ip.name} 封面视频` : `更换 ${ip.name} 封面`}
                accessibilityRole="button"
                style={styles.heroImageContainer}
                onPress={ip.videoCount > 0 && ip.imageCount === 0 ? handleCoverPlayPress : onOpenCoverPicker}
              >
                {ip.coverThumbnailFileUri ? (
                  <SecureImage
                    blurRadius={personalCoverBlurRadius}
                    contentFit="cover"
                    space={space}
                    style={styles.coverImage}
                    uri={ip.coverThumbnailFileUri}
                  />
                ) : (
                  <View style={styles.coverFallback}>
                    <Text style={styles.coverInitials}>{getIpInitials(ip.name)}</Text>
                  </View>
                )}
                
                {ip.videoCount > 0 && ip.imageCount === 0 ? (
                  <View pointerEvents="none" style={styles.coverPlayOverlay}>
                    <Ionicons color="rgba(255, 255, 255, 0.5)" name="play" size={56} />
                  </View>
                ) : null}

                <LinearGradient
                  colors={['rgba(0,0,0,0.34)', 'transparent']}
                  pointerEvents="none"
                  style={styles.heroTopScrim}
                />

                <LinearGradient
                  colors={['transparent', 'rgba(0,0,0,0.25)', 'rgba(0,0,0,0.8)']}
                  locations={[0, 0.5, 1]}
                  style={styles.heroGradient}
                />

                <View style={styles.heroTopLeftBar}>
                  <Pressable
                    accessibilityLabel="返回"
                    accessibilityRole="button"
                    hitSlop={8}
                    onPress={onBack}
                    style={({ pressed }) => [styles.heroMoreButton, pressed && styles.pressed]}
                  >
                    <Ionicons color="#ffffff" name="chevron-back" size={18} />
                  </Pressable>
                </View>

                <View style={styles.heroTopBadges}>
                  {ip.isFavorite ? (
                    <View style={styles.heroFavoriteBadge}>
                      <Ionicons color="#fff" name="star" size={14} />
                    </View>
                  ) : <View />}
                  <Pressable
                    accessibilityLabel="更多 IP 选项"
                    accessibilityRole="button"
                    hitSlop={8}
                    onPress={() => setIsDrawerVisible(true)}
                    style={({ pressed }) => [styles.heroMoreButton, pressed && styles.pressed]}
                  >
                    <MaterialIcons color="#ffffff" name="more-vert" size={18} />
                  </Pressable>
                </View>

                <View style={styles.heroBottomContent}>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', flex: 1, columnGap: 8, overflow: 'hidden' }}>
                    <Text adjustsFontSizeToFit minimumFontScale={0.82} numberOfLines={1} style={[styles.heroTitle, { flexShrink: 0, maxWidth: '100%' }]}>
                      {ip.name}
                    </Text>
                    {ip.description ? (
                      <Text numberOfLines={2} style={[styles.heroDescription, { flexShrink: 1, minWidth: '45%', flexGrow: 1, paddingBottom: 2 }]}>
                        {ip.description}
                      </Text>
                    ) : null}
                  </View>
                </View>
              </Pressable>
            </View>
            </View>
            {space === 'personal' ? (
              <View style={[styles.pageInset, styles.personalBlurWrap]}>
              <SwitchSettingRow
                hint="只模糊隐私空间中的 IP 封面预览，不修改原图。"
                label="封面模糊"
                onValueChange={handleCoverBlurChange}
                value={ip.coverBlurEnabled ?? true}
              />
              {(ip.coverBlurEnabled ?? true) ? (
                <View style={styles.blurOptions}>
                  <Text style={styles.blurOptionsLabel}>模糊强度</Text>
                  <View style={styles.blurOptionRow}>
                    {PERSONAL_COVER_BLUR_OPTIONS.map((radiusValue) => {
                      const selected = activeCoverBlurRadius === radiusValue;
                      return (
                        <Pressable
                          key={radiusValue}
                          onPress={() => handleCoverBlurRadiusChange(radiusValue)}
                          style={({ pressed }) => [
                            styles.blurOption,
                            selected && styles.blurOptionSelected,
                            pressed && styles.pressed,
                          ]}
                        >
                          <Text style={[styles.blurOptionText, selected && styles.blurOptionTextSelected]}>{radiusValue}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}
              </View>
            ) : null}
            <View style={[styles.quickGrid, styles.pageInset]}>
              {QUICK_ACTIONS.map((action) => {
                let subtitle: string = action.subtitle;
                if (action.key === 'create-group') subtitle = `${ip.groupCount} 个现有分组`;
                if (action.key === 'all-images') subtitle = `${totalMaterialCount} 个项目归档`;
                
                return (
                  <Pressable
                    key={action.key}
                    accessibilityLabel={`${action.label}，${subtitle}`}
                    accessibilityRole="button"
                    onPress={() => handleQuickAction(action.key)}
                    style={({ pressed }) => [styles.quickCard, pressed && styles.pressed]}
                  >
                    <View style={styles.quickIcon}>
                      <MaterialIcons color="#1a1c1c" name={action.icon} size={18} />
                    </View>
                    <View style={styles.quickTextContainer}>
                      <Text numberOfLines={1} style={styles.quickLabel}>{action.label}</Text>
                      <Text numberOfLines={1} style={styles.quickSubtitle}>{subtitle}</Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>

            <View style={styles.recentSection}>
              <View style={[styles.recentSectionHeader, styles.pageInset]}>
                <View style={styles.recentSectionHeaderLeft}>
                  <Text style={styles.recentSectionTitle}>最近素材</Text>
                  <Text style={styles.recentSectionSubtitle}>RECENTLY SYNCED</Text>
                </View>
                {recentImages.length > 0 ? (
                  <Pressable
                    accessibilityLabel="查看全部素材"
                    accessibilityRole="button"
                    hitSlop={8}
                    onPress={onOpenAllImages}
                    style={({ pressed }) => [styles.recentSectionAction, pressed && styles.pressed]}
                  >
                    <Text style={styles.recentSectionActionText}>全部素材</Text>
                    <MaterialIcons color="#767676" name="chevron-right" size={14} />
                  </Pressable>
                ) : null}
              </View>

              <PageStateBlock
                emptyActionLabel={commonButtonCopy.importImages}
                emptyDescription="导入第一批素材后，这里会显示最近导入的图片和视频。"
                emptyIconName="image-outline"
                emptyTitle={commonEmptyStateCopy.noImagesTitle}
                isEmpty={recentImages.length === 0}
                loading={false}
                onEmptyAction={onImportImages}
              >
                <View style={{ gap: rhythm.cardContentGap }}>
                  <View style={styles.recentGrid}>
                    {recentGridRows.map((row, rowIdx) => (
                      <View key={`recent-row-${rowIdx}`} style={styles.recentGridRow}>
                        {row.map((image, colIdx) => (
                          <View
                            key={image ? image.id : `recent-empty-${rowIdx}-${colIdx}`}
                            style={styles.recentGridCell}
                          >
                            {image ? (
                              <ThumbnailTile
                                aspectRatio={1}
                                cardPresentation="pure"
                                densityTokens={RECENT_GRID_DENSITY_TOKENS}
                                image={image}
                                isLastViewed={lastViewedImageId === image.id}
                                onLongPress={handleRecentTileLongPress}
                                onPress={handleOpenRecentImage}
                                space={space}
                              />
                            ) : null}
                          </View>
                        ))}
                      </View>
                    ))}
                  </View>
                  {recentImages.length > 0 ? (
                    <View style={[styles.recentViewAllDivider, styles.pageInset]}>
                      <Pressable
                        accessibilityLabel={`查看全部 ${totalMaterialCount} 项素材`}
                        accessibilityRole="button"
                        onPress={onOpenAllImages}
                        style={({ pressed }) => [styles.viewAllPrompt, pressed && styles.pressed]}
                      >
                        <Text style={styles.viewAllPromptText}>查看全部 {totalMaterialCount} 项素材</Text>
                        <MaterialIcons color="#1a1c1c" name="arrow-forward" size={15} />
                      </Pressable>
                    </View>
                  ) : null}
                </View>
              </PageStateBlock>
            </View>
          </>
        ) : null}
      </PageStateBlock>
    </ScreenScaffold>
    <GalleryStatusBarShield />
    <IpDetailDrawer onClose={() => setIsDrawerVisible(false)} space={space} visible={isDrawerVisible}>
      {ip ? (
        <>
          <SectionHeader title="基础操作" />
          <Pressable onPress={() => runAfterDrawerClose(onEdit)} style={({ pressed }) => [styles.drawerActionBtn, pressed && styles.pressed]}>
            <View style={styles.drawerActionIcon}>
              <Ionicons color={colors.primary.active} name="create-outline" size={20} />
            </View>
            <Text style={styles.drawerActionLabel}>编辑 IP 基础信息</Text>
            <Ionicons color={colors.text.secondary} name="chevron-forward" size={16} />
          </Pressable>

          <View style={[styles.managementSummary, { marginTop: 0 }]}>
            <View style={styles.statsStrip}>
              <StatBlock label="素材数量" value={String(totalMaterialCount)} />
              <StatBlock label="分组数量" value={String(ip.groupCount)} />
              <StatBlock label="标签数量" value={String(ip.tagCount)} />
            </View>
            {managementSummary ? (
              <>
              <SectionHeader actionLabel={recentImportBatches.length > 0 ? '全部批次' : undefined} onActionPress={recentImportBatches.length > 0 ? () => runAfterDrawerClose(onOpenImportBatches) : undefined} title="管理摘要" />
              {needsOrganizingCount > 0 ? (
                <Pressable onPress={() => runAfterDrawerClose(onOpenNeedsOrganizing)} style={({ pressed }) => [styles.needsPanel, pressed && styles.pressed]}>
                  <View style={styles.needsCopy}>
                    <Text style={styles.needsTitle}>待整理 {needsOrganizingCount} 项</Text>
                  </View>
                  <Ionicons color={colors.text.secondary} name="chevron-forward" size={16} />
                </Pressable>
              ) : null}

              {organizationProgress ? (
                <Pressable onPress={() => runAfterDrawerClose(onOpenNeedsOrganizing)} style={({ pressed }) => [styles.progressPanel, pressed && styles.pressed]}>
                  <View style={styles.progressHeader}>
                    <Text style={styles.progressTitle}>当前 IP 整理度 {organizationProgress.organizationPercent}%</Text>
                    <Text style={styles.progressMeta}>{organizationProgress.organizedCount}/{organizationProgress.totalCount}</Text>
                  </View>
                  <View style={styles.progressTrack}>
                    <View style={[styles.progressFill, { width: `${organizationProgress.organizationPercent}%` }]} />
                  </View>
                  <View style={styles.progressFacts}>
                    <Text style={styles.progressFact}>无标签 {organizationProgress.untaggedCount} 项</Text>
                    <Text style={styles.progressFact}>未分组 {organizationProgress.ungroupedCount} 项</Text>
                    <Text style={styles.progressFact}>最近导入未整理 {organizationProgress.recentImportUnorganizedCount} 项</Text>
                  </View>
                </Pressable>
              ) : null}

              {recentImportBatches.length > 0 ? (
                <View style={styles.batchList}>
                  {recentImportBatches.slice(0, 2).map((batch) => {
                    const percent = batch.activeCount > 0 ? Math.round((batch.organizedCount / batch.activeCount) * 100) : 100;
                    return (
                      <Pressable key={batch.id} onPress={() => runAfterDrawerClose(onOpenImportBatches)} style={({ pressed }) => [styles.batchRow, pressed && styles.pressed]}>
                        <View style={styles.batchCopy}>
                          <Text numberOfLines={1} style={styles.batchTitle}>{batch.name}</Text>
                          <Text numberOfLines={1} style={styles.batchMeta}>
                            {formatDateTime(batch.createdAt)} · {batch.activeCount} 项 · 整理度 {percent}%
                          </Text>
                        </View>
                        <Ionicons color={colors.text.secondary} name="chevron-forward" size={16} />
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}
              </>
            ) : null}
          </View>

          <View style={styles.groupSection}>
            <SectionHeader actionLabel={commonButtonCopy.viewAll} onActionPress={() => runAfterDrawerClose(onOpenGroups)} title="分组入口" />
            {groups.length > 0 ? (
              <View style={styles.groupEntryList}>
                {groups.map((group) => (
                  <Pressable
                    key={group.id}
                    onLongPress={() => runAfterDrawerClose(() => setActionGroup(group))}
                    onPress={() => runAfterDrawerClose(() => onOpenGroup(group.id))}
                    style={({ pressed }) => [styles.groupEntry, pressed && styles.pressed]}
                  >
                    <View style={styles.groupEntryCover}>
                      {group.coverThumbnailFileUri ? (
                        <SecureImage
                          blurRadius={groupCoverBlurRadius}
                          contentFit="cover"
                          space={space}
                          style={styles.groupEntryCoverImage}
                          uri={group.coverThumbnailFileUri}
                        />
                      ) : (
                        <Ionicons color={colors.primary.default} name="images-outline" size={18} />
                      )}
                    </View>
                    <View style={styles.groupEntryCopy}>
                      <Text numberOfLines={1} style={styles.groupEntryTitle}>{group.name}</Text>
                      <View style={styles.groupEntryMetaRow}>
                        <Text style={styles.groupEntryMeta}>{getGroupTypeLabel(group.type)}</Text>
                        <MediaCountMeta
                          color={colors.text.secondary}
                          groupGap={spacing[2]}
                          iconSize={12}
                          imageCount={group.imageCount}
                          itemGap={spacing[1]}
                          textStyle={styles.groupEntryMeta}
                          videoCount={group.videoCount}
                        />
                      </View>
                    </View>
                    <Ionicons color={colors.text.secondary} name="chevron-forward" size={16} />
                  </Pressable>
                ))}
              </View>
            ) : (
              <Pressable onPress={() => runAfterDrawerClose(onCreateGroup)} style={({ pressed }) => [styles.emptyGroupEntry, pressed && styles.pressed]}>
                <Ionicons color={colors.primary.default} name="folder-open-outline" size={18} />
                <Text style={styles.emptyGroupText}>还没有分组，点击新建</Text>
              </Pressable>
            )}
          </View>
        </>
      ) : null}
    </IpDetailDrawer>
    <AppActionSheet
      items={actionGroup ? [
        { key: 'view', label: '查看素材', icon: 'images-outline', onPress: () => onOpenGroup(actionGroup.id) },
        { key: 'cover', label: actionGroup.coverSource === 'custom' ? '更换封面' : '选择封面', icon: 'image-outline', onPress: () => onOpenGroupCoverPicker(actionGroup.id) },
        { key: 'rename', label: '重命名', icon: 'text-outline', onPress: () => setRenameGroup(actionGroup) },
        { key: 'edit', label: '编辑分组', icon: 'create-outline', onPress: () => onEditGroup(actionGroup.id) },
        {
          key: 'pin',
          label: actionGroup.isPinned ? '取消置顶' : '置顶分组',
          icon: 'pin-outline',
          onPress: () => {
            void (async () => {
              const nextPinned = !actionGroup.isPinned;
              try {
                await runWithDatabaseSpace(space, (db) => groupRepository.updatePinned(db, actionGroup.id, nextPinned));
                emitTaxonomyChanged(space, 'groups');
                showToast(nextPinned ? '已置顶' : '已取消置顶');
                setData((current) => {
                  if (!current) return current;
                  const newGroups = current.groups.map(g => g.id === actionGroup.id ? { ...g, isPinned: nextPinned } : g);
                  newGroups.sort((a, b) => {
                    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
                    const typeA = normalizeGroupCategoryValue(a.type);
                    const typeB = normalizeGroupCategoryValue(b.type);
                    if (typeA !== typeB) return typeA.localeCompare(typeB);
                    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
                    return (b.imageCount + b.videoCount) - (a.imageCount + a.videoCount);
                  });
                  return { ...current, groups: newGroups };
                });
              } catch (error) {
                const message = error instanceof Error ? error.message : '未知错误';
                showToast(`置顶操作失败：${message}`);
              }
            })();
          },
        },
        { key: 'delete', label: '删除分组', icon: 'trash-outline', danger: true, onPress: () => setDeleteGroup(actionGroup) },
      ] : []}
      message="删除分组不会删除图片，图片会保留在当前 IP 中。"
      onClose={() => setActionGroup(null)}
      space={space}
      title={actionGroup?.name ?? '分组操作'}
      visible={Boolean(actionGroup)}
    />
    <GroupRenameDialog
      group={renameGroup}
      onClose={() => setRenameGroup(null)}
      onRenamed={(newName) => {
        setData((current) => {
          if (!current || !renameGroup) return current;
          const newGroups = current.groups.map(g => g.id === renameGroup.id ? { ...g, name: newName } : g);
          return { ...current, groups: newGroups };
        });
        onChanged();
      }}
      space={space}
      visible={Boolean(renameGroup)}
    />
    <AssetPeekModal
      image={peekImage}
      onClose={() => setPeekImage(null)}
      onEnterMultiSelect={(item) => onOpenBatchManagement(item.id)}
      onOpenDetail={(item) => onOpenImageDetail(item.id)}
      onOpenViewer={(item) => handleOpenRecentImage(item.id)}
      onToggleFavorite={handleTogglePeekFavorite}
      showIpChip={false}
      space={space}
      visible={Boolean(peekImage)}
    />
    <AppDialog
      danger
      message={deleteGroup ? `删除「${deleteGroup.name}」后，分组内图片会保留并移动到未分组。` : ''}
      onClose={() => setDeleteGroup(null)}
      onPrimary={confirmDeleteGroup}
      primaryLabel="确认删除"
      space={space}
      title="删除分组"
      visible={Boolean(deleteGroup)}
    />
    <PersonalStealthCurtain space={space} />
    </View>
  );
}

function StatBlock({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.statItem}>
      <Text numberOfLines={1} style={styles.statValue}>
        {value}
      </Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pressed: {
    opacity: 0.8,
  },
  scaffoldContent: {
    paddingHorizontal: 0,
  },
  pageInset: {
    paddingHorizontal: layout.pagePaddingHorizontal,
  },
  heroCardWrap: {
    width: '100%',
  },
  personalBlurWrap: {
    gap: rhythm.listCardGap,
  },
  heroCard: {
    width: '100%',
    borderRadius: 16,
    backgroundColor: '#ffffff',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 16,
    elevation: 2,
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.05)',
    overflow: 'hidden',
  },
  heroImageContainer: {
    width: '100%',
    aspectRatio: 16 / 9,
    backgroundColor: '#f3f3f4',
    position: 'relative',
    overflow: 'hidden',
  },
  coverImage: {
    width: '100%',
    height: '100%',
  },
  coverFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#f3f3f4',
  },
  coverInitials: {
    ...typography.textStyles.heroTitle,
    color: '#1a1c1c',
  },
  coverPlayOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
  },
  heroTopScrim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 48,
  },
  heroGradient: {
    ...StyleSheet.absoluteFillObject,
  },
  heroTopLeftBar: {
    position: 'absolute',
    top: 12,
    left: 12,
  },
  fallbackTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingBottom: spacing[1],
  },
  fallbackBackButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.background.surface,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border.subtle,
  },
  recentFullBleed: {
    marginHorizontal: -layout.pagePaddingHorizontal,
  },
  heroTopBadges: {
    position: 'absolute',
    top: 12,
    right: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  heroFavoriteBadge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(0,0,0,0.4)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroMoreButton: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(0,0,0,0.4)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
  },
  heroBottomContent: {
    position: 'absolute',
    bottom: 12,
    left: 14,
    right: 14,
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
  },
  heroTitle: {
    fontFamily: typography.family.base,
    fontSize: 22,
    fontWeight: '600',
    letterSpacing: -0.22,
    color: '#ffffff',
    textShadowColor: 'rgba(0,0,0,0.3)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },
  heroDescription: {
    fontSize: 12,
    color: 'rgba(255, 255, 255, 0.7)',
    fontFamily: typography.family.base,
    textShadowColor: 'rgba(0,0,0,0.3)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },
  blurOptions: {
    backgroundColor: colors.background.surface,
    borderColor: colors.border.subtle,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    gap: spacing[3],
    padding: spacing[3],
  },
  blurOptionsLabel: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    fontWeight: '700',
  },
  blurOptionRow: {
    flexDirection: 'row',
    gap: spacing[2],
  },
  blurOption: {
    alignItems: 'center',
    backgroundColor: colors.background.input,
    borderColor: colors.border.subtle,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    height: 34,
    justifyContent: 'center',
    width: 54,
  },
  blurOptionSelected: {
    backgroundColor: colors.primary.active,
    borderColor: colors.primary.active,
  },
  blurOptionText: {
    ...typography.textStyles.caption,
    color: colors.text.body,
    fontWeight: '700',
  },
  blurOptionTextSelected: {
    color: colors.text.inverse,
  },
  statsStrip: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: spacing[4],
  },
  needsPanel: {
    alignItems: 'center',
    backgroundColor: colors.background.surface,
    borderColor: colors.border.subtle,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[3],
    justifyContent: 'space-between',
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  needsCopy: {
    flex: 1,
    gap: spacing[1],
    minWidth: 0,
  },
  needsTitle: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.title,
  },
  progressPanel: {
    backgroundColor: colors.background.surface,
    borderColor: colors.border.subtle,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    gap: spacing[2],
    padding: spacing[3],
  },
  progressHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  progressTitle: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.title,
    flex: 1,
  },
  progressMeta: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  progressTrack: {
    backgroundColor: colors.background.input,
    borderRadius: radius.pill,
    height: 7,
    overflow: 'hidden',
  },
  progressFill: {
    backgroundColor: colors.primary.default,
    borderRadius: radius.pill,
    height: '100%',
  },
  progressFacts: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[2],
  },
  progressFact: {
    ...typography.textStyles.micro,
    backgroundColor: colors.background.tag,
    borderRadius: radius.pill,
    color: colors.text.secondary,
    paddingHorizontal: spacing[2],
    paddingVertical: spacing[1],
  },
  managementSummary: {
    backgroundColor: colors.background.surface,
    borderColor: colors.border.subtle,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    gap: rhythm.listCardGap,
    marginTop: rhythm.entryCardGap,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[4],
  },
  batchList: {
    gap: rhythm.listCardGap,
  },
  batchRow: {
    alignItems: 'center',
    backgroundColor: colors.background.surface,
    borderColor: colors.border.subtle,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[2],
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  batchCopy: {
    flex: 1,
    gap: spacing[1],
    minWidth: 0,
  },
  batchTitle: {
    ...typography.textStyles.caption,
    color: colors.text.title,
    fontWeight: '700',
  },
  batchMeta: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
  },
  statItem: {
    alignItems: 'center',
    gap: spacing[1],
    width: '33.33%',
  },
  statValue: {
    ...typography.textStyles.statNumber,
    textAlign: 'center',
  },
  statLabel: {
    ...typography.textStyles.statLabel,
    textAlign: 'center',
  },
  quickGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 10,
  },
  quickCard: {
    backgroundColor: '#ffffff',
    borderColor: 'rgba(0,0,0,0.05)',
    borderWidth: 1,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    width: '48.5%',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.02,
    shadowRadius: 4,
    elevation: 1,
  },
  quickIcon: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#f3f3f4',
    borderRadius: 8,
    width: 36,
    height: 36,
  },
  quickTextContainer: {
    flex: 1,
    justifyContent: 'center',
  },
  quickLabel: {
    fontFamily: typography.family.base,
    fontSize: 13.5,
    fontWeight: '500',
    color: '#1a1c1c',
    letterSpacing: -0.07,
  },
  quickSubtitle: {
    fontFamily: typography.family.base,
    fontSize: 10.5,
    color: '#767676',
    marginTop: 2,
  },
  groupSection: {
    gap: rhythm.listCardGap,
  },
  groupEntryList: {
    gap: rhythm.listCardGap,
  },
  groupEntry: {
    alignItems: 'center',
    backgroundColor: colors.background.input,
    borderColor: colors.border.subtle,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[2],
    justifyContent: 'space-between',
    minHeight: 54,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  groupEntryCover: {
    alignItems: 'center',
    backgroundColor: colors.background.empty,
    borderRadius: radius.sm,
    height: 42,
    justifyContent: 'center',
    overflow: 'hidden',
    width: 58,
  },
  groupEntryCoverImage: {
    height: '100%',
    width: '100%',
  },
  groupEntryCopy: {
    flex: 1,
    gap: spacing[1],
    minWidth: 0,
  },
  groupEntryTitle: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.title,
  },
  groupEntryMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: spacing[2],
    rowGap: 2,
  },
  groupEntryMeta: {
    ...typography.textStyles.micro,
    lineHeight: 14,
    color: colors.text.secondary,
  },
  emptyGroupEntry: {
    alignItems: 'center',
    backgroundColor: colors.background.input,
    borderColor: colors.border.default,
    borderRadius: radius.md,
    borderStyle: 'dashed',
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[2],
    minHeight: 52,
    paddingHorizontal: spacing[3],
  },
  emptyGroupText: {
    ...typography.textStyles.caption,
    color: colors.primary.active,
  },
  recentSection: {
    gap: rhythm.listCardGap,
  },
  recentSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 4,
    paddingBottom: 2,
  },
  recentSectionHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 10,
  },
  recentSectionTitle: {
    fontFamily: typography.family.base,
    fontSize: 18,
    fontWeight: '600',
    color: '#1a1c1c',
    letterSpacing: -0.18,
  },
  recentSectionSubtitle: {
    fontFamily: typography.family.base,
    fontSize: 10,
    fontWeight: '500',
    color: 'rgba(118, 118, 118, 0.8)',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  recentSectionAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  recentSectionActionText: {
    fontFamily: typography.family.base,
    fontSize: 12,
    color: '#767676',
  },
  recentGrid: {
    flexDirection: 'column',
    width: '100%',
  },
  recentGridRow: {
    flexDirection: 'row',
    width: '100%',
  },
  recentGridCell: {
    aspectRatio: 1,
    flex: 1,
    minWidth: 0,
  },
  recentViewAllDivider: {
    alignItems: 'center',
  },
  viewAllPrompt: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    width: '100%',
    paddingVertical: 12,
    backgroundColor: '#ffffff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.05)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.02,
    shadowRadius: 4,
    elevation: 1,
  },
  viewAllPromptText: {
    fontFamily: typography.family.base,
    fontSize: 13,
    fontWeight: '500',
    color: '#1a1c1c',
    letterSpacing: -0.065,
  },
  drawerActionBtn: {
    alignItems: 'center',
    backgroundColor: colors.background.input,
    borderColor: colors.border.subtle,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[3],
    minHeight: 56,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  drawerActionIcon: {
    alignItems: 'center',
    backgroundColor: colors.primary.weak,
    borderRadius: radius.sm,
    height: 34,
    justifyContent: 'center',
    width: 34,
  },
  drawerActionLabel: {
    ...typography.textStyles.bodyStrong,
    flex: 1,
  },
});
