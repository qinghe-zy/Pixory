import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { StatusBar as ExpoStatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppActionSheet } from '../components/AppActionSheet';
import { AppDialog } from '../components/AppDialog';
import { useToast } from '../components/AppToast';
import {
  ArchivalHeaderMetadataSection,
  ChromaticSignatureBand,
  SwissSpecGrid,
  type SwissGridCellItem,
} from '../components/gallery/SwissArchivalMetadataGrid';
import { AssetStackFlipbookModal } from '../components/gallery/AssetStackFlipbookModal';
import { PersonalStealthCurtain } from '../components/PersonalStealthCurtain';
import { SecureImage } from '../components/SecureImage';
import { EntityBadgeStrip } from '../components/taxonomy';
import {
  assetStackRepository,
  imageRepository,
  runWithDatabaseSpace,
  tagRepository,
  type AssetStackWithMembers,
  type GroupRecord,
  type ImageDetailRecord,
  type ImageListItem,
  type PixorySpace,
  type TagRecord,
} from '../database';
import { colors, metrics, spacing, typography } from '../design/tokens';
import type { ImageViewerContext } from '../navigation/imageViewerContext';
import {
  readAssetHeaderMetadata,
  type ParsedAssetHeaderMetadata,
} from '../services/assetMetadataParser';
import { emitAssetDeleted, emitAssetPatched, emitAssetRestored } from '../services/assetMutationEvents';
import { getFileInfo } from '../services/fileStorageService';
import { setLastViewedAssetId } from '../services/globalViewState';
import { saveImageToSystemAlbum } from '../services/mediaLibraryService';
import { devLog } from '../utils/dev';
import { formatDateTime, formatFileSize, formatImageDimensions } from '../utils/formatters';
import { formatImageAssetCode } from '../utils/imageAssetCode';
import { formatFrameTimecode } from '../utils/videoJogWheelMath';

interface ImageDetailScreenProps {
  imageId: number;
  space?: PixorySpace;
  context?: ImageViewerContext;
  refreshToken: number;
  onBack: () => void;
  onRefreshed: () => void;
  onEdit: (imageId: number) => void;
  onMoveGroup: (imageId: number) => void;
  onNavigateImage: (imageId: number, context?: ImageViewerContext) => void;
  onOpenViewer: (imageId: number, context?: ImageViewerContext) => void;
  onOpenIp?: (ipId: number) => void;
  onOpenGroup?: (ipId: number, groupId: number) => void;
  onOpenTag?: (tagId: number) => void;
  onOpenSourceVideo?: (videoId: number, timestampMs: number) => void;
  onDeleted: () => void;
}

function formatAspectDescriptor(width: number, height: number): { ratio: string; orientation: string } {
  if (!width || !height || width <= 0 || height <= 0) {
    return { ratio: '--', orientation: '未知画幅' };
  }
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const d = gcd(Math.round(width), Math.round(height));
  const rw = Math.round(width / d);
  const rh = Math.round(height / d);
  const ratioValue = width / height;
  const approxRatio =
    rw <= 32 && rh <= 32 ? `${rw}:${rh}` : `${ratioValue.toFixed(2)}:1`;
  let orientation = '方画幅';
  if (ratioValue >= 2.2) orientation = '超宽幅';
  else if (ratioValue > 1.08) orientation = '横构图';
  else if (ratioValue <= 1 / 2.2) orientation = '超长竖幅';
  else if (ratioValue < 0.92) orientation = '竖构图';
  return { ratio: approxRatio, orientation };
}

function formatMegapixels(width: number, height: number): string | null {
  if (!width || !height || width <= 0 || height <= 0) return null;
  const mp = (width * height) / 1_000_000;
  return mp >= 0.1 ? `${mp.toFixed(1)} MP` : null;
}

export function ImageDetailScreen({
  imageId,
  space = 'normal',
  context,
  refreshToken,
  onBack,
  onRefreshed,
  onEdit,
  onMoveGroup,
  onNavigateImage,
  onOpenViewer,
  onOpenIp,
  onOpenGroup,
  onOpenTag,
  onOpenSourceVideo,
  onDeleted,
}: ImageDetailScreenProps) {
  const insets = useSafeAreaInsets();
  const { showToast, showUndoSnackbar } = useToast();
  const routeSpace = context?.space ?? space;
  const statusBarTop =
    Platform.OS === 'android' ? Math.max(StatusBar.currentHeight ?? 0, insets.top) : insets.top;

  const [image, setImage] = useState<ImageDetailRecord | null>(null);
  const [tags, setTags] = useState<TagRecord[]>([]);
  const [groups, setGroups] = useState<GroupRecord[]>([]);
  const [contextImages, setContextImages] = useState<ImageListItem[]>([]);
  const [stackInfo, setStackInfo] = useState<AssetStackWithMembers | null>(null);
  const [isFlipbookVisible, setIsFlipbookVisible] = useState(false);
  const [localRefreshNonce, setLocalRefreshNonce] = useState(0);
  const [headerMetadata, setHeaderMetadata] = useState<ParsedAssetHeaderMetadata | null>(null);
  const [isMoreSheetVisible, setIsMoreSheetVisible] = useState(false);
  const [isDeleteDialogVisible, setIsDeleteDialogVisible] = useState(false);
  const [isNoteExpanded, setIsNoteExpanded] = useState(false);
  const [fileAvailability, setFileAvailability] = useState<{
    originalExists: boolean;
    thumbnailExists: boolean;
  } | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSavingToAlbum, setIsSavingToAlbum] = useState(false);
  const [isUpdatingFavorite, setIsUpdatingFavorite] = useState(false);
  const isUpdatingFavoriteRef = useRef(false);
  const [sourceVideoActive, setSourceVideoActive] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const onRefreshedRef = useRef(onRefreshed);
  onRefreshedRef.current = onRefreshed;
  const activeImageIdRef = useRef(imageId);
  activeImageIdRef.current = imageId;
  const metadataSeqRef = useRef(0);

  useEffect(() => {
    let isMounted = true;
    setHeaderMetadata(null);
    setStackInfo(null);
    setSourceVideoActive(false);
    setIsNoteExpanded(false);

    async function load() {
      setIsLoading(true);
      setErrorMessage(null);

      try {
        const [detail, tagItems] = await runWithDatabaseSpace(routeSpace, (db) =>
          Promise.all([
            imageRepository.findDetailById(db, imageId, { mediaType: 'all' }),
            tagRepository.findByImageId(db, imageId),
          ]),
        );

        if (!isMounted || activeImageIdRef.current !== imageId) {
          return;
        }

        if (!detail) {
          throw new Error('没有找到这张图片。');
        }

        const [groupItems, contextItems, loadedStack, activeSourceVideo, originalInfo, thumbnailInfo] =
          await Promise.all([
            runWithDatabaseSpace(routeSpace, (db) =>
              imageRepository.findGroupsByImageId(db, imageId),
            ),
            context ? loadDetailContextImages(context) : Promise.resolve([]),
            detail.stackId
              ? runWithDatabaseSpace(routeSpace, (db) =>
                  assetStackRepository.findStackWithMembers(db, detail.stackId!),
                )
              : Promise.resolve(null),
            detail.sourceVideoAssetId
              ? runWithDatabaseSpace(routeSpace, (db) =>
                  imageRepository.findDetailById(db, detail.sourceVideoAssetId!, {
                    mediaType: 'video',
                  }),
                ).catch(() => null)
              : Promise.resolve(null),
            getFileInfo(detail.originalFileUri),
            detail.thumbnailFileUri
              ? getFileInfo(detail.thumbnailFileUri)
              : Promise.resolve(null),
          ]);

        if (!isMounted || activeImageIdRef.current !== imageId) {
          return;
        }

        setImage(detail);
        setSourceVideoActive(Boolean(activeSourceVideo && !activeSourceVideo.deletedAt));
        setTags(tagItems);
        setGroups(groupItems);
        setContextImages(contextItems);
        setStackInfo(loadedStack && loadedStack.members.length >= 2 ? loadedStack : null);
        setFileAvailability({
          originalExists: originalInfo.exists && !originalInfo.isDirectory,
          thumbnailExists: detail.thumbnailFileUri
            ? Boolean(thumbnailInfo?.exists && !thumbnailInfo.isDirectory)
            : true,
        });
        setLastViewedAssetId(routeSpace, imageId);
        void runWithDatabaseSpace(routeSpace, (db) =>
          imageRepository.touchLastViewedAt(db, imageId),
        );

        // Lossless 64KB header parse with strict request-sequence + imageId race guard
        if (detail.mediaType !== 'video' && originalInfo.exists && !originalInfo.isDirectory) {
          const reqSeq = ++metadataSeqRef.current;
          const targetId = detail.id;
          void readAssetHeaderMetadata(detail.originalFileUri, routeSpace).then((parsed) => {
            if (
              !isMounted ||
              metadataSeqRef.current !== reqSeq ||
              activeImageIdRef.current !== targetId
            ) {
              return;
            }
            setHeaderMetadata(parsed);
          });
        }

        devLog('Pixory image detail readback:', {
          imageId: detail.id,
          groupName: detail.groupName,
          tagNames: tagItems.map((tag) => tag.name),
          note: detail.note,
          isFavorite: detail.isFavorite,
        });
      } catch (error) {
        if (isMounted && activeImageIdRef.current === imageId) {
          const message = error instanceof Error ? error.message : '未知错误';
          setErrorMessage(`读取图片详情失败：${message}`);
        }
      } finally {
        if (isMounted && activeImageIdRef.current === imageId) {
          setIsLoading(false);
        }
      }
    }

    void load();

    return () => {
      isMounted = false;
    };
  }, [context, imageId, localRefreshNonce, refreshToken, routeSpace]);

  const contextIndex = contextImages.findIndex((item) => item.id === imageId);
  const previousImage = contextIndex > 0 ? contextImages[contextIndex - 1] : null;
  const nextImage =
    contextIndex >= 0 && contextIndex < contextImages.length - 1
      ? contextImages[contextIndex + 1]
      : null;

  const handleToggleFavorite = useCallback(async () => {
    if (!image || isUpdatingFavoriteRef.current) {
      return;
    }

    isUpdatingFavoriteRef.current = true;
    setIsUpdatingFavorite(true);

    try {
      const updated = await runWithDatabaseSpace(routeSpace, (db) =>
        imageRepository.updateFavorite(db, image.id, !image.isFavorite),
      );

      if (updated) {
        setImage({
          ...image,
          isFavorite: updated.isFavorite,
          updatedAt: updated.updatedAt,
        });
        emitAssetPatched(routeSpace, image.id, { isFavorite: updated.isFavorite });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : '未知错误';
      showToast(`收藏状态更新失败：${message}`);
    } finally {
      isUpdatingFavoriteRef.current = false;
      setIsUpdatingFavorite(false);
    }
  }, [image, routeSpace, showToast]);

  const handleDelete = useCallback(() => {
    if (!image) return;
    setIsDeleteDialogVisible(true);
  }, [image]);

  const confirmDelete = useCallback(async () => {
    if (!image) return;
    setIsDeleteDialogVisible(false);
    try {
      const deletedCount = await runWithDatabaseSpace(routeSpace, (db) =>
        imageRepository.softDeleteMany(db, [image.id]),
      );
      if (deletedCount === 0) {
        throw new Error('没有可删除的图片。');
      }

      emitAssetDeleted(routeSpace, image.id);
      showUndoSnackbar({
        message: '已移入回收站',
        onUndo: () => {
          void (async () => {
            await runWithDatabaseSpace(routeSpace, (db) =>
              imageRepository.restoreMany(db, [image.id]),
            );
            emitAssetRestored(routeSpace, image.id);
            showToast('已恢复');
          })();
        },
      });
      onDeleted();
    } catch (error) {
      const message = error instanceof Error ? error.message : '未知错误';
      showToast(`删除失败：${message}`);
    }
  }, [image, onDeleted, routeSpace, showToast, showUndoSnackbar]);

  const handleSaveToAlbum = useCallback(async () => {
    if (!image || isSavingToAlbum) return;
    setIsSavingToAlbum(true);
    try {
      await saveImageToSystemAlbum(image.originalFileUri);
      showToast('已保存到相册');
    } catch (error) {
      const message = error instanceof Error ? error.message : '未知错误';
      showToast(`保存相册失败：${message}`);
    } finally {
      setIsSavingToAlbum(false);
    }
  }, [image, isSavingToAlbum, showToast]);

  const handleCopyText = useCallback(
    async (text: string, toastLabel: string) => {
      await Clipboard.setStringAsync(text);
      showToast(toastLabel);
    },
    [showToast],
  );

  const handleCopyHex = useCallback(
    (hex: string, pigmentName?: string | null) => {
      void handleCopyText(hex, pigmentName ? `已复制 ${hex} · ${pigmentName}` : `已复制 ${hex}`);
    },
    [handleCopyText],
  );

  const handleCopyFileInfo = useCallback(async () => {
    if (!image) return;
    await handleCopyText(
      [
        `素材编号：${formatImageAssetCode(image)}`,
        `文件名：${image.originalFilename}`,
        `尺寸：${formatImageDimensions(image.width, image.height)}`,
        `大小：${formatFileSize(image.fileSize)}`,
        `MIME：${image.mimeType}`,
        `所属 IP：${image.ipName}`,
        `分组：${groups.length > 0 ? groups.map((group) => group.name).join('、') : image.groupName ?? '未分组'}`,
        `原图路径：${image.originalFileUri}`,
        `缩略图路径：${image.thumbnailFileUri ?? '无'}`,
      ].join('\n'),
      '文件信息已复制',
    );
  }, [groups, handleCopyText, image]);

  const clampedPreviewAspect = useMemo(() => {
    if (!image || !image.width || !image.height) return 1.25;
    const raw = image.width / image.height;
    return Math.max(0.75, Math.min(1.75, raw));
  }, [image]);

  const archiveCode = useMemo(() => (image ? formatImageAssetCode(image) : ''), [image]);
  const displayTitle = useMemo(() => {
    if (!image) return '档案详情';
    return (image.originalFilename || image.internalFilename).replace(/\.[^.]+$/, '');
  }, [image]);

  const stackVersionIndex = useMemo(() => {
    if (!stackInfo || !image) return -1;
    return stackInfo.members.findIndex((m) => m.id === image.id);
  }, [image, stackInfo]);

  const specCells = useMemo<SwissGridCellItem[]>(() => {
    if (!image) return [];
    const aspect = formatAspectDescriptor(image.width, image.height);
    const mp = formatMegapixels(image.width, image.height);
    const shortFormat = image.mimeType?.split('/').pop()?.toUpperCase() || 'RAW';

    return [
      {
        key: 'dimensions',
        label: 'DIMENSIONS',
        value: formatImageDimensions(image.width, image.height),
        subValue: mp,
      },
      {
        key: 'aspect',
        label: 'ASPECT RATIO',
        value: aspect.ratio,
        subValue: aspect.orientation,
      },
      {
        key: 'size',
        label: 'FILE SIZE',
        value: formatFileSize(image.fileSize),
        subValue: fileAvailability?.originalExists === false ? '原图缺失' : '原图无损存档',
      },
      {
        key: 'format',
        label: 'FORMAT',
        value: shortFormat,
        subValue: image.mimeType,
      },
      {
        key: 'created',
        label: 'IMPORTED',
        value: formatDateTime(image.createdAt),
      },
      {
        key: 'viewed',
        label: 'LAST VIEWED',
        value: image.lastViewedAt ? formatDateTime(image.lastViewedAt) : '--',
      },
      {
        key: 'archive-code',
        label: 'ARCHIVE ID',
        value: archiveCode,
        onPress: () => void handleCopyText(archiveCode, `编号 ${archiveCode} 已复制`),
      },
      {
        key: 'stack',
        label: 'VERSION STACK',
        value:
          stackInfo && stackVersionIndex >= 0
            ? `VER ${String(stackVersionIndex + 1).padStart(2, '0')} / ${String(stackInfo.members.length).padStart(2, '0')}`
            : 'SINGLE',
        subValue:
          stackInfo && stackInfo.members.length >= 2
            ? stackInfo.stack.title || '点击全屏浏览同栈版本'
            : '独立单张',
        actionGlyph: Boolean(stackInfo && stackInfo.members.length >= 2),
        onPress:
          stackInfo && stackInfo.members.length >= 2
            ? () => setIsFlipbookVisible(true)
            : undefined,
      },
    ];
  }, [
    archiveCode,
    fileAvailability?.originalExists,
    handleCopyText,
    image,
    onOpenViewer,
    routeSpace,
    stackInfo,
    stackVersionIndex,
  ]);

  return (
    <View style={styles.root}>
      <ExpoStatusBar style="dark" translucent />

      {/* Dedicated slim paper-white top bar above artwork — guarantees 100% pure unpolluted artwork corners */}
      <View style={[styles.topNavBar, { paddingTop: statusBarTop }]}>
        <View style={styles.topNavInner}>
          <Pressable
            accessibilityLabel="返回"
            accessibilityRole="button"
            hitSlop={10}
            onPress={onBack}
            style={({ pressed }) => [styles.navIconBtn, pressed && styles.pressed]}
          >
            <Ionicons color={colors.gallery.inkPrimary} name="chevron-back" size={20} />
          </Pressable>

          <Text numberOfLines={1} style={styles.topNavTitle}>
            {displayTitle}
          </Text>

          <View style={styles.topNavActions}>
            {image ? (
              <>
                <Pressable
                  accessibilityLabel={image.isFavorite ? '取消收藏' : '收藏'}
                  accessibilityRole="button"
                  accessibilityState={{ selected: image.isFavorite }}
                  disabled={isUpdatingFavorite}
                  hitSlop={8}
                  onPress={() => void handleToggleFavorite()}
                  style={({ pressed }) => [styles.navIconBtn, pressed && styles.pressed]}
                >
                  <Ionicons
                    color={image.isFavorite ? colors.semantic.favorite : colors.gallery.inkPrimary}
                    name={image.isFavorite ? 'star' : 'star-outline'}
                    size={18}
                  />
                </Pressable>
                <Pressable
                  accessibilityLabel="更多操作"
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={() => setIsMoreSheetVisible(true)}
                  style={({ pressed }) => [styles.navIconBtn, pressed && styles.pressed]}
                >
                  <Ionicons color={colors.gallery.inkPrimary} name="ellipsis-horizontal" size={18} />
                </Pressable>
              </>
            ) : (
              <View style={styles.navIconPlaceholder} />
            )}
          </View>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom + spacing[6], spacing[8]) },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {errorMessage ? (
          <View style={styles.stateBox}>
            <Text style={styles.errorText}>{errorMessage}</Text>
          </View>
        ) : null}

        {isLoading && !image ? (
          <View style={styles.stateBox}>
            <ActivityIndicator color={colors.gallery.inkPrimary} size="small" />
            <Text style={styles.hint}>正在读取档案…</Text>
          </View>
        ) : null}

        {image ? (
          <>
            {/* 1. Edge-to-edge frameless artwork stage — zero corner badges or overlays */}
            <Pressable
              accessibilityLabel="全屏查看原图"
              accessibilityRole="imagebutton"
              onPress={() => onOpenViewer(image.id, context)}
              style={({ pressed }) => [styles.artworkStage, pressed && styles.artworkPressed]}
            >
              <SecureImage
                contentFit="contain"
                space={routeSpace}
                style={[styles.artworkImage, { aspectRatio: clampedPreviewAspect }]}
                uri={image.originalFileUri}
              />
            </Pressable>

            {/* 2. Conditional 5px chromatic signature band (hidden when paletteJson is absent) */}
            <ChromaticSignatureBand
              onCopyHex={handleCopyHex}
              paletteJson={image.paletteJson}
            />

            {/* 3. Swiss First Ledger Row (archive code + full-screen inspect below artwork) */}
            <View style={styles.firstLedgerRow}>
              <Text selectable style={styles.ledgerCode}>
                NO. {archiveCode}
              </Text>
              <Pressable
                accessibilityLabel="全屏检视原图"
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => onOpenViewer(image.id, context)}
                style={({ pressed }) => [styles.inspectLink, pressed && styles.pressed]}
              >
                <Text style={styles.inspectLinkText}>全屏检视</Text>
                <Ionicons
                  color={colors.gallery.inkPrimary}
                  name="arrow-up-outline"
                  size={13}
                  style={styles.arrowDiag}
                />
              </Pressable>
            </View>

            {/* 4. Title & physical file integrity status */}
            <View style={styles.titleBlock}>
              <Text selectable style={styles.artworkTitle}>
                {image.originalFilename}
              </Text>
              {fileAvailability ? (
                <View style={styles.integrityRow}>
                  <View
                    style={[
                      styles.integrityDot,
                      fileAvailability.originalExists
                        ? styles.integrityDotOk
                        : styles.integrityDotMissing,
                    ]}
                  />
                  <Text
                    style={[
                      styles.integrityText,
                      !fileAvailability.originalExists && styles.integrityTextMissing,
                    ]}
                  >
                    {fileAvailability.originalExists
                      ? '原图本地完好 · 无损存储'
                      : '原图文件缺失，请检查本地存储或恢复备份'}
                  </Text>
                </View>
              ) : null}
              {image.sourceVideoAssetId && sourceVideoActive && onOpenSourceVideo ? (
                <Pressable
                  accessibilityLabel="跳回源视频对应时间点"
                  accessibilityRole="button"
                  onPress={() =>
                    onOpenSourceVideo(
                      image.sourceVideoAssetId!,
                      image.sourceVideoTimestampMs ?? 0,
                    )
                  }
                  style={({ pressed }) => [styles.sourceVideoPill, pressed && styles.pressed]}
                >
                  <Ionicons color={colors.gallery.inkPrimary} name="film-outline" size={13} />
                  <Text style={styles.sourceVideoPillText}>
                    {`源自视频 · ${formatFrameTimecode(image.sourceVideoTimestampMs ?? 0)} 跳回原片`}
                  </Text>
                  <Ionicons color={colors.gallery.inkSecondary} name="arrow-forward" size={12} />
                </Pressable>
              ) : null}
            </View>

            {/* 5. Swiss 2-Column Technical Spec Grid */}
            <SwissSpecGrid cells={specCells} />

            {/* 6. Lossless 64KB Optical EXIF & AI PNG Generation Recipe */}
            <ArchivalHeaderMetadataSection
              key={image.id}
              metadata={headerMetadata}
              onCopyText={(text, label) => void handleCopyText(text, label)}
            />

            {/* 7. Taxonomy Ledger (IP / Groups / Tags) & Curator Note */}
            <View style={styles.ledgerSection}>
              <Text style={styles.ledgerSectionTitle}>CATALOGUE & NOTES</Text>
              <View style={styles.ledgerCard}>
                <View style={styles.ledgerRow}>
                  <Text style={styles.ledgerLabel}>归属</Text>
                  <View style={styles.entityValueWrap}>
                    <EntityBadgeStrip
                      emptyGroupText="未分组"
                      groups={groups.map((g) => ({
                        id: g.id,
                        ipId: g.ipId,
                        name: g.name,
                        type: g.type,
                      }))}
                      ip={{ id: image.ipId, name: image.ipName }}
                      onPressGroup={
                        onOpenGroup
                          ? (groupId, targetIpId) => onOpenGroup(targetIpId ?? image.ipId, groupId)
                          : undefined
                      }
                      onPressIp={onOpenIp}
                      theme="light"
                    />
                  </View>
                </View>

                {tags.length > 0 ? (
                  <View style={styles.ledgerRow}>
                    <Text style={styles.ledgerLabel}>标签</Text>
                    <View style={styles.entityValueWrap}>
                      <EntityBadgeStrip
                        onPressTag={
                          onOpenTag
                            ? (tag) => {
                                if (tag.id != null) {
                                  onOpenTag(tag.id);
                                }
                              }
                            : undefined
                        }
                        tags={tags.map((t) => ({ id: t.id, name: t.name }))}
                        theme="light"
                      />
                    </View>
                  </View>
                ) : null}

                {image.note ? (
                  <Pressable
                    onPress={() => setIsNoteExpanded((v) => !v)}
                    style={[styles.ledgerRow, styles.ledgerRowLast]}
                  >
                    <Text style={styles.ledgerLabel}>备注</Text>
                    <Text
                      numberOfLines={isNoteExpanded ? undefined : 3}
                      style={styles.noteText}
                    >
                      {image.note}
                    </Text>
                  </Pressable>
                ) : (
                  <Pressable
                    onPress={() => onEdit(image.id)}
                    style={[styles.ledgerRow, styles.ledgerRowLast]}
                  >
                    <Text style={styles.ledgerLabel}>备注</Text>
                    <Text style={styles.addNotePrompt}>添加档案备注 ↗</Text>
                  </Pressable>
                )}
              </View>
            </View>

            {/* 8. Architectural 4-Column Hairline Action Rail */}
            <View style={styles.actionRail}>
              <RailActionButton
                active={image.isFavorite}
                icon={image.isFavorite ? 'star' : 'star-outline'}
                label={image.isFavorite ? '已收藏' : '收藏'}
                onPress={() => void handleToggleFavorite()}
              />
              <View style={styles.railDivider} />
              <RailActionButton
                icon="create-outline"
                label="编辑信息"
                onPress={() => onEdit(image.id)}
              />
              <View style={styles.railDivider} />
              <RailActionButton
                icon="folder-outline"
                label="调整分组"
                onPress={() => onMoveGroup(image.id)}
              />
              <View style={styles.railDivider} />
              <RailActionButton
                disabled={isSavingToAlbum}
                icon="download-outline"
                label={isSavingToAlbum ? '保存中' : '存相册'}
                onPress={() => void handleSaveToAlbum()}
              />
            </View>

            {/* 9. Context Prev / Next Pagination Rail */}
            {contextImages.length > 1 ? (
              <View style={styles.paginationRail}>
                <Pressable
                  disabled={!previousImage}
                  onPress={() =>
                    previousImage ? onNavigateImage(previousImage.id, context) : undefined
                  }
                  style={({ pressed }) => [
                    styles.pageBtn,
                    !previousImage && styles.disabled,
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons color={colors.gallery.inkPrimary} name="arrow-back" size={14} />
                  <Text style={styles.pageBtnText}>上一张</Text>
                </Pressable>

                <Text style={styles.pageCounter}>
                  {String(contextIndex + 1).padStart(2, '0')} /{' '}
                  {String(contextImages.length).padStart(2, '0')}
                </Text>

                <Pressable
                  disabled={!nextImage}
                  onPress={() => (nextImage ? onNavigateImage(nextImage.id, context) : undefined)}
                  style={({ pressed }) => [
                    styles.pageBtn,
                    !nextImage && styles.disabled,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.pageBtnText}>下一张</Text>
                  <Ionicons color={colors.gallery.inkPrimary} name="arrow-forward" size={14} />
                </Pressable>
              </View>
            ) : null}
          </>
        ) : null}
      </ScrollView>

      <AppActionSheet
        items={[
          {
            key: 'edit',
            label: '编辑信息',
            icon: 'create-outline',
            onPress: () => image && onEdit(image.id),
          },
          {
            key: 'move-group',
            label: '调整分组',
            icon: 'folder-outline',
            onPress: () => image && onMoveGroup(image.id),
          },
          {
            key: 'save',
            label: isSavingToAlbum ? '保存中' : '保存到相册',
            icon: 'download-outline',
            disabled: isSavingToAlbum,
            onPress: () => void handleSaveToAlbum(),
          },
          {
            key: 'copy-info',
            label: '复制文件信息',
            icon: 'copy-outline',
            meta: image
              ? `${formatImageDimensions(image.width, image.height)} · ${formatFileSize(image.fileSize)}`
              : undefined,
            onPress: () => void handleCopyFileInfo(),
          },
          {
            key: 'delete',
            label: '删除到回收站',
            icon: 'trash-outline',
            danger: true,
            onPress: handleDelete,
          },
        ]}
        onClose={() => setIsMoreSheetVisible(false)}
        space={routeSpace}
        title="档案操作"
        visible={isMoreSheetVisible}
      />

      <AppDialog
        danger
        message="删除后会进入回收站状态，原图和缩略图文件仍会保留在本地。"
        onClose={() => setIsDeleteDialogVisible(false)}
        onPrimary={() => void confirmDelete()}
        primaryLabel="确认删除"
        space={routeSpace}
        title="确认删除到回收站"
        visible={isDeleteDialogVisible}
      />

      <AssetStackFlipbookModal
        initialAssetId={image?.id ?? null}
        onChanged={() => {
          setLocalRefreshNonce((n) => n + 1);
          onRefreshedRef.current();
        }}
        onClose={() => setIsFlipbookVisible(false)}
        onOpenViewer={(targetId, memberIds) =>
          onOpenViewer(targetId, {
            type: 'image-scope',
            space: routeSpace,
            imageIds: memberIds,
          })
        }
        onToast={showToast}
        space={routeSpace}
        stackId={stackInfo?.stack.id ?? null}
        visible={isFlipbookVisible && Boolean(stackInfo)}
      />

      <PersonalStealthCurtain space={routeSpace} />
    </View>
  );
}

function RailActionButton({
  icon,
  label,
  active = false,
  disabled = false,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  active?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.railBtn,
        disabled && styles.disabled,
        pressed && styles.pressed,
      ]}
    >
      <Ionicons
        color={active ? colors.semantic.favorite : colors.gallery.inkPrimary}
        name={icon}
        size={17}
      />
      <Text style={styles.railBtnLabel}>{label}</Text>
    </Pressable>
  );
}

async function loadDetailContextImages(context: ImageViewerContext): Promise<ImageListItem[]> {
  return runWithDatabaseSpace(context.space, async (db) => {
    if (context.type === 'ip-recent') {
      return imageRepository.findRecentByIpId(db, context.ipId, context.limit);
    }
    if (context.type === 'import-batch') {
      return imageRepository.findByImportBatchId(db, context.importBatchId);
    }
    if (context.type === 'image-scope') {
      return imageRepository.findByIds(db, context.imageIds);
    }
    if (context.type === 'ip-all') {
      const filter = context.filter;
      if (filter.type === 'favorite') {
        return imageRepository.findByIpId(db, context.ipId, { favoritesOnly: true });
      }
      if (filter.type === 'ungrouped') {
        return imageRepository.findByIpId(db, context.ipId, { ungroupedOnly: true });
      }
      if (filter.type === 'untagged') {
        return imageRepository.findByIpId(db, context.ipId, { untaggedOnly: true });
      }
      if (filter.type === 'recent-viewed') {
        return imageRepository.findByIpId(db, context.ipId, {
          recentlyViewedOnly: true,
          orderBy: 'lastViewedAtDesc',
        });
      }
      if (filter.type === 'mime') {
        return imageRepository.findByIpId(db, context.ipId, { mimeType: filter.mimeType });
      }
      if (filter.type === 'aspect') {
        return imageRepository.findByIpId(db, context.ipId, { aspectRatio: filter.aspectRatio });
      }
      if (filter.type === 'size') {
        return imageRepository.findByIpId(db, context.ipId, {
          minFileSize: filter.minFileSize,
          maxFileSize: filter.maxFileSize,
        });
      }
      if (filter.type === 'group') {
        return imageRepository.findByGroupId(db, filter.groupId);
      }
      if (filter.type === 'tag') {
        return imageRepository.findByIpId(db, context.ipId, { tagId: filter.tagId });
      }
      return imageRepository.findByIpId(db, context.ipId);
    }
    if (context.type === 'media-query') {
      const page = await imageRepository.findFilteredCursorPage(db, {
        ...context.request,
        direction: 'after',
        limit: 200,
        mediaType: 'all',
        orderBy: context.orderBy ?? context.request.orderBy,
      });
      return page.items;
    }
    if (context.type === 'group') return imageRepository.findByGroupId(db, context.groupId);
    if (context.type === 'tag') return imageRepository.findByTagId(db, context.tagId);
    if (context.type === 'favorites') return imageRepository.findFavorites(db);
    return imageRepository.findRecentViewed(db);
  });
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: colors.gallery.paperCanvas,
    flex: 1,
  },
  topNavBar: {
    backgroundColor: colors.gallery.paperCanvas,
    borderBottomColor: colors.gallery.hairline,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  topNavInner: {
    alignItems: 'center',
    flexDirection: 'row',
    height: 44,
    justifyContent: 'space-between',
    paddingHorizontal: spacing[2],
  },
  navIconBtn: {
    alignItems: 'center',
    height: metrics.minTouchSize,
    justifyContent: 'center',
    width: metrics.minTouchSize,
  },
  navIconPlaceholder: {
    width: metrics.minTouchSize,
  },
  topNavTitle: {
    color: colors.gallery.inkPrimary,
    flex: 1,
    fontFamily: typography.family.base,
    fontSize: 14,
    fontWeight: '600',
    letterSpacing: 0.2,
    marginHorizontal: spacing[2],
    textAlign: 'center',
  },
  topNavActions: {
    alignItems: 'center',
    flexDirection: 'row',
  },
  scrollContent: {
    flexGrow: 1,
  },
  stateBox: {
    alignItems: 'center',
    gap: spacing[2],
    paddingHorizontal: spacing[5],
    paddingVertical: spacing[8],
  },
  errorText: {
    ...typography.textStyles.caption,
    color: colors.semantic.danger,
  },
  hint: {
    color: colors.gallery.inkSecondary,
    fontFamily: typography.family.mono,
    fontSize: 12,
  },
  artworkStage: {
    backgroundColor: colors.gallery.paperSubtle,
    width: '100%',
  },
  artworkPressed: {
    opacity: 0.94,
  },
  artworkImage: {
    width: '100%',
  },
  firstLedgerRow: {
    alignItems: 'center',
    backgroundColor: colors.gallery.paperSurface,
    borderBottomColor: colors.gallery.hairlineStrong,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 40,
    paddingHorizontal: spacing[4],
  },
  ledgerCode: {
    color: colors.gallery.inkSecondary,
    fontFamily: typography.family.mono,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    letterSpacing: 0.8,
  },
  inspectLink: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 3,
    minHeight: 32,
    paddingLeft: spacing[2],
  },
  inspectLinkText: {
    color: colors.gallery.inkPrimary,
    fontFamily: typography.family.mono,
    fontSize: 11,
    letterSpacing: 0.4,
  },
  arrowDiag: {
    transform: [{ rotate: '45deg' }],
  },
  titleBlock: {
    backgroundColor: colors.gallery.paperCanvas,
    gap: spacing[1.5],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[4],
  },
  artworkTitle: {
    color: colors.gallery.inkPrimary,
    fontFamily: typography.family.display,
    fontSize: 18,
    fontWeight: '600',
    letterSpacing: -0.2,
    lineHeight: 24,
  },
  integrityRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[1.5],
  },
  sourceVideoPill: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(23, 22, 20, 0.05)',
    borderColor: 'rgba(23, 22, 20, 0.14)',
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 6,
    marginTop: spacing[1.5],
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  sourceVideoPillText: {
    color: colors.gallery.inkPrimary,
    fontFamily: typography.family.mono,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  integrityDot: {
    borderRadius: 3,
    height: 6,
    width: 6,
  },
  integrityDotOk: {
    backgroundColor: colors.semantic.taskSuccess,
  },
  integrityDotMissing: {
    backgroundColor: colors.semantic.danger,
  },
  integrityText: {
    color: colors.gallery.inkMuted,
    fontFamily: typography.family.mono,
    fontSize: 10.5,
  },
  integrityTextMissing: {
    color: colors.semantic.danger,
  },
  ledgerSection: {
    marginTop: spacing[5],
  },
  ledgerSectionTitle: {
    color: colors.gallery.inkSecondary,
    fontFamily: typography.family.mono,
    fontSize: 10,
    letterSpacing: 1.2,
    paddingBottom: spacing[2],
    paddingHorizontal: spacing[4],
  },
  ledgerCard: {
    backgroundColor: colors.gallery.paperSurface,
    borderBottomColor: colors.gallery.hairlineStrong,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.gallery.hairlineStrong,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  ledgerRow: {
    alignItems: 'flex-start',
    borderBottomColor: colors.gallery.hairline,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[3],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[3],
  },
  ledgerRowLast: {
    borderBottomWidth: 0,
  },
  ledgerLabel: {
    color: colors.gallery.inkMuted,
    fontFamily: typography.family.mono,
    fontSize: 11,
    paddingTop: 2,
    width: 48,
  },
  entityValueWrap: {
    flex: 1,
    minWidth: 0,
  },
  noteText: {
    color: colors.gallery.inkPrimary,
    flex: 1,
    fontFamily: typography.family.base,
    fontSize: 13.5,
    lineHeight: 21,
  },
  addNotePrompt: {
    color: colors.gallery.inkMuted,
    flex: 1,
    fontFamily: typography.family.mono,
    fontSize: 11.5,
  },
  actionRail: {
    backgroundColor: colors.gallery.paperSurface,
    borderBottomColor: colors.gallery.hairlineStrong,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.gallery.hairlineStrong,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    marginTop: spacing[5],
  },
  railBtn: {
    alignItems: 'center',
    flex: 1,
    gap: 5,
    justifyContent: 'center',
    minHeight: 58,
    paddingVertical: spacing[2],
  },
  railBtnLabel: {
    color: colors.gallery.inkPrimary,
    fontFamily: typography.family.mono,
    fontSize: 10.5,
  },
  railDivider: {
    backgroundColor: colors.gallery.hairline,
    width: StyleSheet.hairlineWidth,
  },
  paginationRail: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: spacing[5],
    paddingHorizontal: spacing[4],
  },
  pageBtn: {
    alignItems: 'center',
    borderColor: colors.gallery.hairlineStrong,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[1.5],
    minHeight: 36,
    paddingHorizontal: spacing[3],
  },
  pageBtnText: {
    color: colors.gallery.inkPrimary,
    fontFamily: typography.family.mono,
    fontSize: 11.5,
  },
  pageCounter: {
    color: colors.gallery.inkSecondary,
    fontFamily: typography.family.mono,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
    letterSpacing: 0.6,
  },
  disabled: {
    opacity: 0.36,
  },
  pressed: {
    opacity: 0.65,
  },
});
