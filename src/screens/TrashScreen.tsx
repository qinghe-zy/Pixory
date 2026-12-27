import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type NativeSyntheticEvent, type NativeScrollEvent } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppDialog } from '../components/AppDialog';
import { useToast } from '../components/AppToast';
import { DeletedIpTrashSection } from '../components/DeletedIpTrashSection';
import {
  GalleryCompactHeader,
  GalleryNormalHeader,
  GalleryStatusBarShield,
  galleryHeaderStyles,
  useCompactHeaderAnimation,
} from '../components/GalleryHeaders';
import {
  GallerySelectionModeActions,
  GallerySelectTriggerButton,
} from '../components/GallerySelectionActions';
import { GallerySkeleton } from '../components/GallerySkeleton';
import { IpRail } from '../components/IpRail';
import { PageStateBlock } from '../components/PageStateBlock';
import { PersonalStealthCurtain } from '../components/PersonalStealthCurtain';
import { PrimaryButton } from '../components/PrimaryButton';
import { ScreenScaffold } from '../components/ScreenScaffold';
import { SecureImage } from '../components/SecureImage';
import { ThumbnailTile } from '../components/ThumbnailTile';
import { VirtualizedAssetCollection } from '../components/VirtualizedAssetCollection';
import { imageRepository, ipRepository, runWithDatabaseSpace, type DeletedIpTrashItem, type ImageListItem, type IpRecord, type PixorySpace } from '../database';
import { colors, componentTokens, layout, radius, spacing, typography } from '../design/tokens';
import { useGalleryTileLongPress } from '../hooks/useGalleryTileLongPress';
import { useImageMultiSelect } from '../hooks/useImageMultiSelect';
import { useMediaCursorCollection } from '../hooks/useMediaCursorCollection';
import { useScreenLoad } from '../hooks/useScreenLoad';
import { permanentlyDeleteIp, restoreDeletedIpFromTrash } from '../services/ipDeletionService';
import { clearTrash, clearTrashItems, TRASH_RETENTION_DAYS } from '../services/trashService';
import { DEFAULT_GALLERY_DENSITY_STATE, type GalleryDensityState } from '../utils/galleryDensityPolicy';
import { formatDateTime, formatDuration, formatFileSize } from '../utils/formatters';

interface TrashScreenProps {
  space: PixorySpace;
  refreshToken?: number;
  onBack: () => void;
  onChanged: () => void;
  storageMode?: boolean;
  titleSlot?: React.ReactNode;
  onOpenImage?: (imageId: number, activeIpId?: number | null) => void;
}

const TRASH_VIEW_MODE = 'grid' as const;
const TRASH_DENSITY_STATE: GalleryDensityState = {
  ...DEFAULT_GALLERY_DENSITY_STATE,
  grid: 4,
};
const TRASH_CARD_PRESENTATION = 'pure' as const;

export function TrashScreen({ space, refreshToken, onBack, onChanged, storageMode = false, titleSlot, onOpenImage }: TrashScreenProps) {
  const { showToast } = useToast();
  const insets = useSafeAreaInsets();
  const [activeIpId, setActiveIpId] = useState<number | null>(null);
  const excludeDeletedIpAssets = activeIpId == null;

  const [isClearDialogVisible, setIsClearDialogVisible] = useState(false);
  const [isClearSelectedDialogVisible, setIsClearSelectedDialogVisible] = useState(false);
  const [pendingRestoreIp, setPendingRestoreIp] = useState<DeletedIpTrashItem | null>(null);
  const [pendingDeleteIp, setPendingDeleteIp] = useState<DeletedIpTrashItem | null>(null);
  const [busyIpId, setBusyIpId] = useState<number | null>(null);
  const listRef = useRef<any>(null);
  const { data, isLoading, errorMessage, reload } = useScreenLoad<{
    ips: IpRecord[];
    deletedIps: DeletedIpTrashItem[];
    summary: { count: number; totalBytes: number };
  }>(
    async () => {
      const [ips, deletedIps, summary] = await runWithDatabaseSpace(space, (db) => Promise.all([
        ipRepository.findAllIncludingDeleted(db),
        ipRepository.findDeletedLibraryItems(db),
        imageRepository.getFilteredStorageSummary(db, {
          deletedOnly: true,
          excludeDeletedIpAssets,
          ipId: activeIpId ?? undefined,
          mediaType: 'all',
        }),
      ]));
      return { ips, deletedIps, summary };
    },
    ['TrashScreen', activeIpId, excludeDeletedIpAssets, refreshToken, space],
    {
      formatError: (error) => {
        const message = error instanceof Error ? error.message : '未知错误';
        return `读取回收站失败：${message}`;
      },
      initialData: { ips: [], deletedIps: [], summary: { count: 0, totalBytes: 0 } },
    }
  );
  const storageSortMode = storageMode ? 'fileSizeDesc' : 'deletedAtDesc';
  const media = useMediaCursorCollection({
    formatError: (loadError) => `读取回收站失败：${loadError instanceof Error ? loadError.message : '未知错误'}`,
    request: {
      deletedOnly: true,
      excludeDeletedIpAssets,
      ipId: activeIpId ?? undefined,
      mediaType: 'all',
      orderBy: storageSortMode,
    },
    requestKey: JSON.stringify([space, activeIpId, excludeDeletedIpAssets, refreshToken, storageSortMode]),
    space,
  });
  const images = media.items;
  const visibleImages = images;
  const ips = data?.ips ?? [];
  const deletedIps = data?.deletedIps ?? [];
  const trashBytes = data?.summary.totalBytes ?? 0;
  const trashCount = data?.summary.count ?? 0;
  const combinedLoading = isLoading || media.isLoading;
  const combinedError = errorMessage ?? media.errorMessage;
  const reloadAll = () => {
    reload();
    media.reload();
  };
  const multiSelect = useImageMultiSelect(
    useMemo(() => visibleImages.map((image) => image.id), [visibleImages]),
    { preserveSelection: media.isLoading },
  );
  const selectedImages = useMemo(
    () => visibleImages.filter((image) => multiSelect.selectedImageIds.includes(image.id)),
    [visibleImages, multiSelect.selectedImageIds]
  );

  function handleRestore(imageId: number) {
    void (async () => {
      try {
        const restoredCount = await runWithDatabaseSpace(space, (db) => imageRepository.restoreMany(db, [imageId]));
        if (restoredCount === 0) {
          throw new Error('没有可恢复的素材。');
        }

        onChanged();
        reloadAll();
        showToast('已恢复');
      } catch (error) {
        const message = error instanceof Error ? error.message : '未知错误';
        showToast(`恢复失败：${message}`);
      }
    })();
  }

  function handleRestoreSelected() {
    const ids = [...multiSelect.selectedImageIds];
    void (async () => {
      try {
        const restoredCount = await runWithDatabaseSpace(space, (db) => imageRepository.restoreMany(db, ids));
        if (restoredCount === 0) {
          throw new Error('没有可恢复的素材。');
        }
        multiSelect.clearSelection();
        onChanged();
        reloadAll();
        showToast(`已恢复 ${restoredCount} 个素材`);
      } catch (error) {
        showToast(error instanceof Error ? `恢复失败：${error.message}` : '恢复失败');
      }
    })();
  }

  function confirmClearTrash() {
    setIsClearDialogVisible(false);
    void (async () => {
      try {
        const result = await clearTrash(space);
        multiSelect.clearSelection();
        onChanged();
        reloadAll();

        if (result.databaseDeletedCount !== result.requestedCount) {
          showToast(`数据库已删除 ${result.databaseDeletedCount}/${result.requestedCount} 张，本地文件已保留待核验`);
          return;
        }

        if (result.fileFailures.length > 0) {
          showToast(`数据库已清空 ${result.databaseDeletedCount} 张，${result.fileFailures.length} 个文件需手动核验`);
          return;
        }

        const ipDeletedCount = result.ipDeletedCount ?? 0;
        if (result.databaseDeletedCount === 0 && ipDeletedCount > 0) {
          showToast(`已永久清理 ${ipDeletedCount} 个已删除 IP`);
          return;
        }
        if (ipDeletedCount > 0) {
          showToast(`已永久删除 ${result.databaseDeletedCount} 张素材和 ${ipDeletedCount} 个 IP，清理 ${result.fileDeletedCount} 个文件`);
          return;
        }
        showToast(`已永久删除 ${result.databaseDeletedCount} 张，清理 ${result.fileDeletedCount} 个文件`);
      } catch (error) {
        const message = error instanceof Error ? error.message : '未知错误';
        showToast(`清空回收站失败：${message}`);
      }
    })();
  }

  function confirmClearSelected() {
    const ids = [...multiSelect.selectedImageIds];
    setIsClearSelectedDialogVisible(false);
    void (async () => {
      try {
        const result = await clearTrashItems(ids, space);
        multiSelect.clearSelection();
        onChanged();
        reloadAll();
        if (result.fileFailures.length > 0) {
          showToast(`已删除 ${result.databaseDeletedCount} 条记录，${result.fileFailures.length} 个文件需核验`);
          return;
        }
        showToast(`已永久删除 ${result.databaseDeletedCount} 个素材`);
      } catch (error) {
        const message = error instanceof Error ? error.message : '未知错误';
        showToast(`彻底清理失败：${message}`);
      }
    })();
  }

  function confirmRestoreIp() {
    if (!pendingRestoreIp || busyIpId !== null) {
      return;
    }
    const targetIp = pendingRestoreIp;
    setPendingRestoreIp(null);
    setBusyIpId(targetIp.id);
    void (async () => {
      try {
        const result = await restoreDeletedIpFromTrash(targetIp.id, space);
        if (result.ipRestoredCount === 0) {
          throw new Error('未找到可恢复的 IP 记录。');
        }
        if (activeIpId === targetIp.id) {
          setActiveIpId(null);
        }
        multiSelect.clearSelection();
        onChanged();
        reloadAll();
        showToast(
          result.imageRestoredCount > 0
            ? `已恢复「${targetIp.name}」及 ${result.imageRestoredCount} 项素材`
            : `已恢复空 IP「${targetIp.name}」`
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : '未知错误';
        showToast(`恢复 IP 失败：${message}`);
      } finally {
        setBusyIpId(null);
      }
    })();
  }

  function confirmPermanentDeleteIp() {
    if (!pendingDeleteIp || busyIpId !== null) {
      return;
    }
    const targetIp = pendingDeleteIp;
    setPendingDeleteIp(null);
    setBusyIpId(targetIp.id);
    void (async () => {
      try {
        const result = await permanentlyDeleteIp(targetIp.id, space);
        if (result.ipDeletedCount === 0) {
          throw new Error('未找到该 IP 记录。');
        }
        if (activeIpId === targetIp.id) {
          setActiveIpId(null);
        }
        multiSelect.clearSelection();
        onChanged();
        reloadAll();
        if (result.fileFailures.length > 0) {
          showToast(`已永久删除「${targetIp.name}」，${result.fileFailures.length} 个文件需核验`);
          return;
        }
        showToast(`已永久删除「${targetIp.name}」及 ${result.imageDeletedCount} 项素材`);
      } catch (error) {
        const message = error instanceof Error ? error.message : '未知错误';
        showToast(`永久删除失败：${message}`);
      } finally {
        setBusyIpId(null);
      }
    })();
  }

  const clearSelectionRef = useRef(multiSelect.clearSelection);
  clearSelectionRef.current = multiSelect.clearSelection;

  const handleSelectIpRail = useCallback((ipId: number | null) => {
    clearSelectionRef.current();
    setActiveIpId(ipId);
  }, []);

  const handleToggleDeletedIpFilter = useCallback((ipId: number) => {
    clearSelectionRef.current();
    setActiveIpId((current) => (current === ipId ? null : ipId));
  }, []);

  const scrollY = useSharedValue(0);
  const scrollOffsetRef = useRef(0);
  const { compactHeaderStyle, compactAnimatedProps, heroStyle, heroAnimatedProps } = useCompactHeaderAnimation(scrollY, {
    threshold: [75, 105],
    translateYRange: [-5, 0],
  });

  const handleScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const y = event.nativeEvent.contentOffset.y;
    scrollY.value = y;
    scrollOffsetRef.current = y;
  }, [scrollY]);

  const hasAnyTrash = trashCount > 0 || deletedIps.length > 0;
  const headerCount = activeIpId == null && trashCount === 0 && deletedIps.length > 0
    ? deletedIps.length
    : trashCount;
  const headerCountUnit = activeIpId == null && deletedIps.length > 0
    ? (trashCount === 0 ? '个 IP' : `张素材 · ${deletedIps.length} IP`)
    : (storageMode && trashBytes > 0 ? `张素材 · ${formatFileSize(trashBytes)}` : '张素材');

  const clearAction = hasAnyTrash ? (
    <Pressable
      accessibilityLabel="清空回收站"
      accessibilityRole="button"
      hitSlop={8}
      onPress={() => setIsClearDialogVisible(true)}
      style={galleryHeaderStyles.dangerPillButton}
    >
      <Text style={galleryHeaderStyles.dangerPillText}>清空</Text>
    </Pressable>
  ) : undefined;

  const topRightActions = multiSelect.isSelectionMode ? (
    <GallerySelectionModeActions
      allSelected={multiSelect.allSelected}
      compact={false}
      onComplete={multiSelect.clearSelection}
      onToggleSelectAll={multiSelect.toggleSelectAll}
      selectAllDisabled={visibleImages.length === 0}
    />
  ) : (visibleImages.length > 0 || clearAction) ? (
    <>
      {visibleImages.length > 0 ? (
        <GallerySelectTriggerButton
          onPress={() => multiSelect.enterSelection()}
        />
      ) : null}
      {clearAction}
    </>
  ) : undefined;

  const compactRightActions = multiSelect.isSelectionMode ? (
    <GallerySelectionModeActions
      allSelected={multiSelect.allSelected}
      compact={true}
      onComplete={multiSelect.clearSelection}
      onToggleSelectAll={multiSelect.toggleSelectAll}
      selectAllDisabled={visibleImages.length === 0}
    />
  ) : (visibleImages.length > 0 || clearAction) ? (
    <>
      {visibleImages.length > 0 ? (
        <GallerySelectTriggerButton
          compact={true}
          onPress={() => multiSelect.enterSelection()}
        />
      ) : null}
      {clearAction}
    </>
  ) : undefined;

  const headerComponent = (
    <View>
      <GalleryNormalHeader
        title={titleSlot ? '' : '回收站'}
        onBack={onBack}
        animatedStyle={heroStyle}
        animatedProps={heroAnimatedProps}
        topLeftActions={titleSlot}
        count={headerCount}
        countUnit={headerCountUnit}
        topRightActions={topRightActions}
        middleContent={
          <IpRail
            ips={ips}
            selectedIpId={activeIpId}
            onSelectIp={handleSelectIpRail}
            style={{ flex: 1, marginHorizontal: -layout.pagePaddingHorizontal }}
            railId="globalTrash"
          />
        }
      />
      <DeletedIpTrashSection
        busyIpId={busyIpId}
        ips={deletedIps}
        onPermanentDeleteIp={setPendingDeleteIp}
        onRestoreIp={setPendingRestoreIp}
        onSelectIp={handleToggleDeletedIpFilter}
        retentionDays={TRASH_RETENTION_DAYS}
        selectedIpId={activeIpId}
        space={space}
      />
    </View>
  );
  const footer = multiSelect.isSelectionMode ? (
    <View style={[styles.footerPanel, { paddingBottom: Math.max(insets.bottom, 12) }]}>
      <View style={styles.footerHeaderRow}>
        <Text style={styles.footerTitle}>已选择 {selectedImages.length} 项</Text>
        <GallerySelectionModeActions
          allSelected={multiSelect.allSelected}
          compact={true}
          onComplete={multiSelect.clearSelection}
          onToggleSelectAll={multiSelect.toggleSelectAll}
          selectAllDisabled={visibleImages.length === 0}
        />
      </View>
      <View style={styles.footerActionRow}>
        <View style={styles.footerActionGrow}>
          <PrimaryButton disabled={selectedImages.length === 0} label="恢复所选" onPress={handleRestoreSelected} tone="dark" />
        </View>
        <View style={styles.footerActionGrow}>
          <PrimaryButton disabled={selectedImages.length === 0} label="彻底删除" onPress={() => setIsClearSelectedDialogVisible(true)} variant="outline" />
        </View>
      </View>
    </View>
  ) : undefined;

  const handleOpenTrashAsset = useCallback(
    (imageId: number) => {
      if (multiSelect.isSelectionMode) {
        multiSelect.toggleSelection(imageId);
      } else if (onOpenImage) {
        onOpenImage(imageId, activeIpId);
      }
    },
    [activeIpId, multiSelect, onOpenImage],
  );

  const trashResetKey = `${activeIpId ?? 'all'}-${excludeDeletedIpAssets ? 'standalone' : 'scoped'}-${storageSortMode}`;

  useEffect(() => {
    scrollOffsetRef.current = 0;
    scrollY.value = 0;
  }, [scrollY, trashResetKey]);

  const handleTrashLongPress = useCallback(
    (imageId: number) => {
      if (multiSelect.isSelectionMode) {
        multiSelect.toggleSelection(imageId);
      } else {
        multiSelect.enterSelection(imageId);
      }
    },
    [multiSelect],
  );

  const showFallbackStateHeader = Boolean(combinedError);

  return (
    <View style={{ flex: 1 }}>
      <ScreenScaffold
        contentContainerStyle={{ paddingHorizontal: 0, paddingTop: 0, paddingBottom: 0, gap: 0, flex: 1 }}
        backgroundColor="#FFFFFF"
        decorativeTitle={titleSlot ? undefined : 'Trash'}
        footer={footer}
        footerNaked={true}
        onBack={onBack}
        showHeader={false}
        fullScreen={true}
      >
        {!showFallbackStateHeader ? <GalleryStatusBarShield /> : null}
        {showFallbackStateHeader ? (
          <GalleryCompactHeader
            title={titleSlot ? '' : '回收站'}
            centerSlot={titleSlot}
            count={headerCount}
            space={space}
            onBack={onBack}
            rightActions={compactRightActions}
            staticMode={true}
          />
        ) : (
          <GalleryCompactHeader
            title={titleSlot ? '' : '回收站'}
            centerSlot={titleSlot}
            count={headerCount}
            space={space}
            onBack={onBack}
            animatedStyle={compactHeaderStyle}
            animatedProps={compactAnimatedProps}
            rightActions={compactRightActions}
          />
        )}
        <PageStateBlock
          emptyActionLabel={undefined}
          emptyDescription=""
          emptyIconName="trash-outline"
          emptyTitle=""
          errorMessage={combinedError}
          isEmpty={false}
          loading={false}
          onRetry={reloadAll}
        >
        <VirtualizedAssetCollection
          cardPresentation={TRASH_CARD_PRESENTATION}
          contentContainerStyle={{ paddingBottom: (multiSelect.isSelectionMode ? 112 : spacing[4]) + insets.bottom }}
          densityState={TRASH_DENSITY_STATE}
          enablePinchDensity={false}
          headerComponent={headerComponent}
          emptyComponent={
            (combinedLoading || (images.length === 0 && !deletedIps.some((ip) => activeIpId == null || ip.id === activeIpId))) ? (
              <PageStateBlock
                emptyActionLabel={undefined}
                emptyDescription="当前没有处于软删除状态的 IP、图片或视频。"
                emptyIconName="trash-outline"
                emptyTitle="回收站是空的"
                errorMessage={null}
                isEmpty={!combinedLoading && images.length === 0 && !deletedIps.some((ip) => activeIpId == null || ip.id === activeIpId)}
                loading={combinedLoading}
                loadingComponent={
                  <GallerySkeleton
                    columns={4}
                    viewMode={TRASH_VIEW_MODE}
                  />
                }
                loadingDescription="本地回收站索引读取完成后，这里会展示已软删除图片和视频。"
                loadingTitle="正在读取回收站"
                onRetry={reloadAll}
              >
                <View />
              </PageStateBlock>
            ) : undefined
          }
          isSelectionMode={multiSelect.isSelectionMode}
          space={space}
          datasetResetKey={trashResetKey}
          onChangeSelectedIds={multiSelect.setSelectedImageIds}
          onScroll={handleScroll}
          scrollOffsetRef={scrollOffsetRef}
          scrollY={scrollY}
          scrubberBottomInset={(multiSelect.isSelectionMode ? 116 : 24) + insets.bottom}
          scrubberSortOrder={storageSortMode}
          selectableMediaTypes={['image', 'video']}
          selectedIds={multiSelect.selectedImageIds}
          images={visibleImages}
          isLoadingMore={media.isLoadingMore}
          listRef={listRef}
          onEndReached={media.loadMore}
          renderAsset={(image, index, fillCell, renderCtx) => (
            <ThumbnailTile
              aspectRatio={fillCell ? 'auto' : renderCtx?.aspectRatio ?? componentTokens.thumbnail.squareAspectRatio}
              cardPresentation={renderCtx?.cardPresentation ?? TRASH_CARD_PRESENTATION}
              containerStyle={fillCell ? { flex: 1, minHeight: 0 } : undefined}
              densityTokens={renderCtx?.densityTokens}
              image={image}
              imageHeight={renderCtx?.imageHeight}
              index={index}
              isTallOverflow={renderCtx?.isTallOverflow}
              onLongPress={handleTrashLongPress}
              onPress={handleOpenTrashAsset}
              selected={multiSelect.selectedImageIds.includes(image.id)}
              isSelectionMode={multiSelect.isSelectionMode}
              space={space}
            />
          )}
          viewMode={TRASH_VIEW_MODE}
        />
      </PageStateBlock>
    </ScreenScaffold>
    <PersonalStealthCurtain space={space} />

    <AppDialog
      danger
      message="清空后会永久删除回收站中的已删除 IP、原图、缩略图和数据库记录，这个操作不可撤销。"
      onClose={() => setIsClearDialogVisible(false)}
      onPrimary={confirmClearTrash}
      presentation={space === 'personal' ? 'portal' : 'modal'}
      primaryLabel="永久删除"
      space={space}
      title="确认清空回收站"
      visible={isClearDialogVisible}
    />
    <AppDialog
      danger
      message={`将永久删除所选 ${selectedImages.length} 个素材的数据库记录和 Pixory 私有文件。此操作不可撤销。`}
      onClose={() => setIsClearSelectedDialogVisible(false)}
      onPrimary={confirmClearSelected}
      presentation={space === 'personal' ? 'portal' : 'modal'}
      primaryLabel="彻底清理"
      space={space}
      title="彻底清理所选"
      visible={isClearSelectedDialogVisible}
    />
    <AppDialog
      message={
        pendingRestoreIp
          ? pendingRestoreIp.imageCount + pendingRestoreIp.videoCount > 0
            ? `将恢复「${pendingRestoreIp.name}」及随其一起移入回收站的 ${pendingRestoreIp.imageCount + pendingRestoreIp.videoCount} 项素材与原有分组结构。`
            : `将把空 IP「${pendingRestoreIp.name}」恢复到首页资产库。`
          : ''
      }
      onClose={() => setPendingRestoreIp(null)}
      onPrimary={confirmRestoreIp}
      presentation={space === 'personal' ? 'portal' : 'modal'}
      primaryLabel="恢复整套 IP"
      space={space}
      title="恢复完整 IP"
      visible={Boolean(pendingRestoreIp)}
    />
    <AppDialog
      danger
      message={
        pendingDeleteIp
          ? `将永久删除「${pendingDeleteIp.name}」及其关联素材记录、分组、导入批次，并清理 Pixory 私有存储中的原图与缩略图。此操作不可恢复。`
          : ''
      }
      onClose={() => setPendingDeleteIp(null)}
      onPrimary={confirmPermanentDeleteIp}
      presentation={space === 'personal' ? 'portal' : 'modal'}
      primaryLabel="永久删除"
      space={space}
      title="永久删除 IP"
      visible={Boolean(pendingDeleteIp)}
    />
    </View>
  );
}

function TrashDetailCard({
  image,
  isSelected,
  onLongPress,
  onPress,
  onRestore,
  space,
}: {
  image: ImageListItem;
  isSelected: boolean;
  onLongPress: (imageId: number) => void;
  onPress: (imageId: number) => void;
  onRestore: (imageId: number) => void;
  space: PixorySpace;
}) {
  const { longPressGesture, handlePress } = useGalleryTileLongPress({
    itemId: image.id,
    onLongPress,
    onPress,
  });

  return (
    <GestureDetector gesture={longPressGesture}>
      <Pressable
        onPress={handlePress}
        style={({ pressed }) => [styles.itemCard, isSelected ? styles.selectedItem : null, pressed && styles.pressed]}
      >
        <View style={styles.previewWrap}>
          {image.thumbnailFileUri ? (
            <SecureImage contentFit="cover" space={space} style={styles.previewImage} uri={image.thumbnailFileUri} />
          ) : (
            <View style={styles.previewFallback}>
              <Ionicons color={colors.text.secondary} name={image.mediaType === 'video' ? 'videocam-outline' : 'image-outline'} size={22} />
            </View>
          )}
          {image.mediaType === 'video' ? (
            <View style={styles.mediaBadge}>
              <Ionicons color={colors.text.inverse} name="play" size={10} />
              <Text style={styles.mediaBadgeText}>{formatDuration(image.durationMs)}</Text>
            </View>
          ) : null}
          <View style={styles.remainingBadge}>
            <Text style={styles.remainingText}>{getTrashStatusLabel(image.deletedAt)}</Text>
          </View>
        </View>
        <View style={styles.itemBody}>
          <Text numberOfLines={2} style={styles.itemTitle}>
            {image.originalFilename}
          </Text>
          <Text style={styles.itemMeta}>
            {formatFileSize(image.fileSize)} · {image.deletedAt ? formatDateTime(image.deletedAt) : '未知时间'}
          </Text>
          <Pressable onPress={() => onRestore(image.id)} style={({ pressed }) => [styles.restoreChip, pressed && styles.pressed]}>
            <Text style={styles.restoreText}>恢复</Text>
          </Pressable>
        </View>
      </Pressable>
    </GestureDetector>
  );
}

function getTrashStatusLabel(deletedAt: string | null) {
  if (!deletedAt) {
    return '文件保留';
  }

  const deletedTime = new Date(deletedAt).getTime();
  if (Number.isNaN(deletedTime)) {
    return '文件保留';
  }

  const elapsedDays = Math.floor((Date.now() - deletedTime) / (24 * 60 * 60 * 1000));
  const remainingDays = Math.max(0, TRASH_RETENTION_DAYS - elapsedDays);
  return `距永久删除 ${remainingDays} 天`;
}

const styles = StyleSheet.create({
  storageBadge: {
    alignItems: 'center',
    backgroundColor: colors.background.soft,
    borderColor: colors.border.subtle,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexShrink: 1,
    height: 32,
    justifyContent: 'center',
    paddingHorizontal: spacing[3],
  },
  storageBadgeText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  itemCard: {
    alignItems: 'center',
    backgroundColor: colors.background.surface,
    borderColor: colors.border.subtle,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[2],
    padding: spacing[2],
  },
  selectedItem: {
    borderColor: colors.primary.default,
    backgroundColor: colors.primary.weak,
  },
  previewWrap: {
    backgroundColor: colors.background.empty,
    borderRadius: radius.md,
    aspectRatio: 1,
    overflow: 'hidden',
    width: 72,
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
  remainingBadge: {
    backgroundColor: colors.overlay.softSurface,
    borderRadius: radius.sm,
    bottom: spacing[1],
    left: spacing[1],
    paddingHorizontal: spacing[2],
    paddingVertical: 2,
    position: 'absolute',
    right: spacing[1],
  },
  mediaBadge: {
    alignItems: 'center',
    backgroundColor: 'rgba(30, 38, 29, 0.72)',
    borderRadius: radius.pill,
    flexDirection: 'row',
    gap: 3,
    paddingHorizontal: spacing[2],
    paddingVertical: 2,
    position: 'absolute',
    right: spacing[1],
    top: spacing[1],
  },
  mediaBadgeText: {
    ...typography.textStyles.micro,
    color: colors.text.inverse,
    fontWeight: '700',
  },
  remainingText: {
    ...typography.textStyles.micro,
    color: colors.primary.active,
    fontWeight: '600',
    textAlign: 'center',
  },
  itemBody: {
    flex: 1,
    gap: spacing[1],
    minWidth: 0,
  },
  itemTitle: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.body,
  },
  itemMeta: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
  },
  pressed: {
    opacity: 0.82,
  },
  restoreChip: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderRadius: radius.pill,
    marginTop: spacing[1],
    minHeight: 28,
    justifyContent: 'center',
    paddingHorizontal: spacing[1],
  },
  restoreText: {
    ...typography.textStyles.micro,
    color: colors.primary.active,
    fontWeight: '600',
  },
  footerPanel: {
    backgroundColor: 'rgba(250, 250, 250, 0.96)',
    borderTopColor: colors.border.subtle,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: spacing[2],
    paddingHorizontal: layout.pagePaddingHorizontal,
    paddingTop: spacing[3],
  },
  footerHeaderRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  footerActionRow: {
    flexDirection: 'row',
    gap: spacing[2],
  },
  footerActionGrow: {
    flex: 1,
  },
  footerTitle: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.title,
  },
});





