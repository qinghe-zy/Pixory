import { Ionicons, MaterialIcons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PanResponder, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppActionSheet } from '../components/AppActionSheet';
import { ArchivalMetaText } from '../components/ArchivalMetaText';
import { AppDialog } from '../components/AppDialog';
import { AssetPeekModal } from '../components/AssetPeekModal';
import {
  GlassPanelSurface,
  GlassPillOverlay,
  GlassToggleSwitch,
  glassPillStyles,
  glassSurfaceColors,
  glassTypographyShadow,
} from '../components/GlassPillSurface';
import {
  GalleryFramesIcon,
  MonographFolioIcon,
} from '../components/icons/GalleryArchitecturalIcons';
import { GroupRenameDialog } from '../components/GroupRenameDialog';
import {
  ImmersiveBottomGlassEdge,
  ImmersiveGlassIconButton,
  ImmersiveIpStickyHeader,
  ImmersivePageBackdrop,
} from '../components/ImmersiveIpGalleryChrome';
import { IpDetailDrawer, resolveSmokedProgressFillColor } from '../components/IpDetailDrawer';
import { ChromaticConstellationModal } from '../components/gallery/ChromaticConstellationModal';
import { ChromaticHarpModal } from '../components/gallery/ChromaticHarpModal';
import { ContactSheetLoupeModal } from '../components/gallery/ContactSheetLoupeModal';
import { DarkroomGalleryWalkModal } from '../components/gallery/DarkroomGalleryWalkModal';
import { DiptychReaderModal } from '../components/gallery/DiptychReaderModal';
import { ExhibitionHubSheet } from '../components/gallery/ExhibitionHubSheet';
import { PhotomosaicZoomModal } from '../components/gallery/PhotomosaicZoomModal';
import { TabletopScatterModal } from '../components/gallery/TabletopScatterModal';
import { ZineMonographReaderModal } from '../components/gallery/ZineMonographReaderModal';
import { AmbientExhibitionModal } from '../components/viewer/AmbientExhibitionModal';
import { IpChaptersRail } from '../components/gallery/IpChaptersRail';
import { UnprintedPlatePlaceholder } from '../components/gallery/UnprintedPlatePlaceholder';
import { IpColorSpectrumBar } from '../components/gallery/IpColorSpectrumBar';
import { IpDetailMonographSkeleton } from '../components/gallery/IpDetailMonographSkeleton';
import { MediaCountMeta } from '../components/MediaCountMeta';
import { PageStateBlock } from '../components/PageStateBlock';
import { PersonalStealthCurtain } from '../components/PersonalStealthCurtain';
import { SecureImage } from '../components/SecureImage';
import { ThumbnailTile } from '../components/ThumbnailTile';
import { commonButtonCopy, commonEmptyStateCopy } from '../constants/copy';
import { getGroupTypeLabel, normalizeGroupCategoryValue } from '../constants/groups';
import { PERSONAL_COVER_BLUR_OPTIONS, resolvePersonalCoverBlurRadius } from '../constants/privacy';
import { groupRepository, imageRepository, importBatchRepository, ipRepository, runWithDatabaseSpace, type GroupListItem, type ImageListItem, type ImportBatchSummary, type IpCoverContext, type IpDetailRecord, type PixorySpace } from '../database';
import { colors, layout, radius, rhythm, spacing, typography } from '../design/tokens';
import { useCompactHeaderAnimation } from '../hooks/useCompactHeaderAnimation';
import { useMediaCursorCollection } from '../hooks/useMediaCursorCollection';
import { useIpImmersiveBackdrop } from '../hooks/useIpImmersiveBackdrop';
import { useScreenLoad } from '../hooks/useScreenLoad';
import { useStableTopInset } from '../hooks/useStableTopInset';
import { useToast } from '../components/AppToast';
import { LazyMountedOverlay } from '../components/LazyMountedOverlay';
import type { ImageViewerContext } from '../navigation/imageViewerContext';
import {
  IP_HERO_CONTENT_STAGGER_MS,
  IP_HERO_FOCAL_POSITION,
  cancelIpHeroTransition,
  getActiveIpHeroTransition,
  getIpHeroPreview,
  notifyIpHeroTargetReady,
  registerIpHeroDetailRect,
  registerIpHeroDetailScrollReader,
  updateIpHeroCoverAspect,
  updateIpHeroCoverUri,
} from '../navigation/ipHeroCoordinator';
import type { OpenImageViewerFn } from '../navigation/openViewerFromGallery';
import { perfMarkViewerOpenStart } from '../utils/perfMetrics';
import {
  emitAssetPatched,
  getAssetMutationVersion,
  subscribeAssetMutations,
} from '../services/assetMutationEvents';
import {
  loadZineExportPreferences,
  saveZineExportPreferences,
} from '../services/mediaExperiencePreferences';
import { emitTaxonomyChanged } from '../taxonomy';
import type { ExhibitionHubModeId } from '../utils/exhibitionHubRegistry';
import { formatDateTime, getIpInitials } from '../utils/formatters';
import type { ImageColorHueBucket } from '../utils/colorSpectrum';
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
  onOpenFavorites?: () => void;
  onOpenAllImagesByColor?: (hueBucket: ImageColorHueBucket) => void;
  onOpenDiptych?: () => void;
  onEnterGalleryMultiSelect?: (imageId: number) => void;
  onOpenImportBatches: () => void;
  onOpenNeedsOrganizing: () => void;
  onOpenCoverPicker: () => void;
  onOpenImage: OpenImageViewerFn;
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
  borderRadius: 4,
  maxHeightRatio: 1,
  showSecondaryBadges: true,
  showNoteIndicator: true,
  allowPanoramaSpan: false,
  allowAnnotationFooter: false,
};

function resolveEditorialTileRatio(image: ImageListItem): number {
  if (image.width > 0 && image.height > 0) {
    return Math.max(0.68, Math.min(1.5, image.width / image.height));
  }
  return 4 / 5;
}

const BLUR_OPTION_LABELS: Record<number, string> = {
  3: '轻雾',
  6: '柔焦',
  9: '朦胧',
  12: '隐匿',
};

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
  onOpenFavorites,
  onOpenAllImagesByColor,
  onOpenDiptych,
  onEnterGalleryMultiSelect,
  onOpenImportBatches,
  onOpenNeedsOrganizing,
  onOpenCoverPicker,
  onOpenImage,
  onOpenImageDetail,
  onChanged,
}: IpDetailScreenProps) {
  const { showToast } = useToast();
  const insets = useSafeAreaInsets();
  const statusBarHeight = useStableTopInset();
  const scrollY = useSharedValue(0);
  const reducedMotion = useReducedMotion();
  const enteredViaHeroRef = useRef(
    (() => {
      const flight = getActiveIpHeroTransition();
      return Boolean(flight && flight.direction === 'open' && flight.ipId === ipId && flight.space === space);
    })(),
  );
  // Unified continuous entrance wave (0ms -> ~255ms, zero pause, zero post-landing pop-in):
  // - Screen backdrop dissolves in continuously during cover expansion (0..150ms)
  // - Lower bodyStack rises continuously right alongside the expanding cover (55..225ms)
  // - Top controls glide down (105..225ms) & hero title/actions float up (115..255ms) right as overlay cross-dissolves
  const heroScreenOpacitySV = useSharedValue(enteredViaHeroRef.current ? 0.01 : 1);
  const bodyStackRevealSV = useSharedValue(enteredViaHeroRef.current ? 0 : 1);
  const heroTopRevealSV = useSharedValue(enteredViaHeroRef.current ? 0 : 1);
  const heroBottomRevealSV = useSharedValue(enteredViaHeroRef.current ? 0 : 1);

  useEffect(() => {
    cancelAnimation(heroScreenOpacitySV);
    cancelAnimation(bodyStackRevealSV);
    cancelAnimation(heroTopRevealSV);
    cancelAnimation(heroBottomRevealSV);
    if (!enteredViaHeroRef.current || reducedMotion) {
      heroScreenOpacitySV.value = 1;
      bodyStackRevealSV.value = 1;
      heroTopRevealSV.value = 1;
      heroBottomRevealSV.value = 1;
      return;
    }
    heroScreenOpacitySV.value = 0.01;
    heroScreenOpacitySV.value = withTiming(1, {
      duration: 145,
      easing: Easing.out(Easing.cubic),
    });
    bodyStackRevealSV.value = 0;
    bodyStackRevealSV.value = withDelay(
      45,
      withTiming(1, { duration: 170, easing: Easing.out(Easing.cubic) }),
    );
    heroTopRevealSV.value = 0;
    heroTopRevealSV.value = withDelay(
      IP_HERO_CONTENT_STAGGER_MS + 30,
      withTiming(1, { duration: 110, easing: Easing.out(Easing.cubic) }),
    );
    heroBottomRevealSV.value = 0;
    heroBottomRevealSV.value = withDelay(
      IP_HERO_CONTENT_STAGGER_MS + 35,
      withTiming(1, { duration: 125, easing: Easing.out(Easing.cubic) }),
    );
    return () => {
      cancelAnimation(heroScreenOpacitySV);
      cancelAnimation(bodyStackRevealSV);
      cancelAnimation(heroTopRevealSV);
      cancelAnimation(heroBottomRevealSV);
    };
  }, [bodyStackRevealSV, heroBottomRevealSV, heroScreenOpacitySV, heroTopRevealSV, reducedMotion]);

  const heroScreenRevealStyle = useAnimatedStyle(() => ({
    opacity: heroScreenOpacitySV.value,
  }));

  const bodyStackStaggerStyle = useAnimatedStyle(() => ({
    opacity: bodyStackRevealSV.value,
    transform: [{ translateY: (1 - bodyStackRevealSV.value) * 20 }],
  }));

  const heroBottomStaggerStyle = useAnimatedStyle(() => ({
    opacity: heroBottomRevealSV.value,
    transform: [{ translateY: (1 - heroBottomRevealSV.value) * 14 }],
  }));

  const heroTopStaggerStyle = useAnimatedStyle(() => ({
    opacity: heroTopRevealSV.value,
    transform: [
      { translateY: (1 - heroTopRevealSV.value) * -8 },
      { scale: 0.96 + heroTopRevealSV.value * 0.04 },
    ],
  }));
  const { compactHeaderStyle, compactAnimatedProps } = useCompactHeaderAnimation(scrollY, {
    threshold: [130, 195],
    translateYRange: [-12, 0],
  });
  const handleScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      'worklet';
      scrollY.value = event.contentOffset.y;
    },
  });
  const [actionGroup, setActionGroup] = useState<GroupListItem | null>(null);
  const [peekImage, setPeekImage] = useState<ImageListItem | null>(null);
  const [deleteGroup, setDeleteGroup] = useState<GroupListItem | null>(null);
  const [renameGroup, setRenameGroup] = useState<GroupListItem | null>(null);
  const [isDrawerVisible, setIsDrawerVisible] = useState(false);
  const [isHubSheetVisible, setIsHubSheetVisible] = useState(false);
  const [activeHubMode, setActiveHubMode] = useState<ExhibitionHubModeId | null>(null);
  const [lastExhibitionMode, setLastExhibitionMode] = useState<ExhibitionHubModeId | null>(null);
  const [hubStaticImages, setHubStaticImages] = useState<ImageListItem[]>([]);
  const [isLoadingHubStaticImages, setIsLoadingHubStaticImages] = useState(false);
  const [isZineVisible, setIsZineVisible] = useState(false);
  const returnToHubOnCloseRef = useRef(false);

  const handleCloseHubStage = useCallback(() => {
    setActiveHubMode(null);
    if (returnToHubOnCloseRef.current) {
      setIsHubSheetVisible(true);
    }
  }, []);

  const isContactSheetVisible = activeHubMode === 'contact-sheet';
  const isConstellationVisible = activeHubMode === 'chromatic-constellation';
  const isDiptychVisible = activeHubMode === 'diptych-reader';
  const isExhibitionVisible = activeHubMode === 'ambient-frame';
  const isSpotlightCorridorVisible = activeHubMode === 'spotlight-corridor';
  const isTabletopScatterVisible = activeHubMode === 'tabletop-scatter';
  const needsFullStaticPool =
    isExhibitionVisible ||
    isSpotlightCorridorVisible ||
    isTabletopScatterVisible;

  const contactSheetMedia = useMediaCursorCollection({
    enabled: isContactSheetVisible,
    pageSize: 60,
    request: {
      ipId,
      mediaType: 'all',
      orderBy: 'createdAtDesc',
    },
    requestKey: JSON.stringify(['IpDetailScreen:contactSheet', space, ipId, refreshToken]),
    space,
  });

  // Load last-used Exhibition Hub mode (normal persisted, personal in-memory only)
  useEffect(() => {
    let cancelled = false;
    void loadZineExportPreferences(space)
      .then((prefs) => {
        if (!cancelled) {
          setLastExhibitionMode(prefs.lastExhibitionMode ?? null);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [space]);

  // Clear stale static image pool when switching IP or privacy space
  useEffect(() => {
    setHubStaticImages([]);
  }, [ipId, space]);

  // Bound static image pool for Exhibition Hub modes to protect memory on massive (10k+) IPs
  useEffect(() => {
    if (!needsFullStaticPool) {
      return;
    }
    let cancelled = false;
    setIsLoadingHubStaticImages(true);
    void runWithDatabaseSpace(space, (db) =>
      imageRepository.findByIpId(db, ipId, {
        mediaType: 'image',
        orderBy: 'createdAtDesc',
        limit: 500,
      }),
    )
      .then((rows) => {
        if (!cancelled) {
          setHubStaticImages(rows.filter((item) => item.mediaType !== 'video'));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setHubStaticImages([]);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingHubStaticImages(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [ipId, needsFullStaticPool, refreshToken, space]);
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
    ipCover: IpCoverContext | null;
    groups: GroupListItem[];
    recentImages: ImageListItem[];
    recentImportBatches: ImportBatchSummary[];
    needsOrganizingCount: number;
    organizationProgress: Awaited<ReturnType<typeof imageRepository.getOrganizationProgress>>;
    paletteHexes: string[];
  }>(
    async () => {
      const [ip, groups, recentImages, recentImportBatches, organizationProgress, exhibitionMeta] = await runWithDatabaseSpace(space, (db) => Promise.all([
        ipRepository.findDetailById(db, ipId),
        groupRepository.findOverviewPreviewByIpId(db, ipId, 8),
        imageRepository.findRecentByIpId(db, ipId, RECENT_GRID_MAX_ITEMS, { mediaType: 'all' }),
        importBatchRepository.findByIpId(db, ipId, 3),
        imageRepository.getOrganizationProgress(db, ipId),
        ipRepository.findExhibitionMetaByIpIds(db, [ipId]),
      ]));

      if (!ip) {
        throw new Error('没有找到这个 IP。');
      }

      const ipCover: IpCoverContext = {
        ip,
        coverImageAssetId: ip.coverResolvedImageAssetId ?? null,
        coverThumbnailFileUri: ip.coverThumbnailFileUri,
        coverDominantHex: ip.coverDominantHex ?? null,
        coverPaletteJson: ip.coverPaletteJson ?? null,
      };

      return {
        groups,
        ip,
        ipCover,
        needsOrganizingCount: organizationProgress.ungroupedCount,
        organizationProgress,
        paletteHexes: exhibitionMeta[ipId]?.paletteHexes ?? [],
        recentImages,
        recentImportBatches,
      };
    },
    ['IpDetailScreen', ipId, refreshToken, space],
    {
      deferUntilInteractions: true,
      keepPreviousData: true,
      scopeKey: `${space}:${ipId}`,
      cacheVersion: getAssetMutationVersion(space),
      formatError: (error) => {
        const message = error instanceof Error ? error.message : '未知错误';
        return message === '没有找到这个 IP。' ? message : `读取详情失败：${message}`;
      },
    }
  );

  const deletedRecentSnapshotsRef = useRef<Map<number, { item: ImageListItem; index: number }>>(new Map());
  useEffect(() => {
    deletedRecentSnapshotsRef.current.clear();
  }, [ipId, refreshToken, space]);

  useEffect(() => {
    return subscribeAssetMutations(space, (event) => {
      setData((current) => {
        if (!current) return current;
        if (event.type === 'deleted') {
          const idx = current.recentImages.findIndex((item) => item.id === event.imageId);
          if (idx === -1) return current;
          const snapshots = deletedRecentSnapshotsRef.current;
          if (snapshots.size >= 24) {
            const oldestKey = snapshots.keys().next().value;
            if (oldestKey !== undefined) snapshots.delete(oldestKey);
          }
          snapshots.set(event.imageId, { item: current.recentImages[idx], index: idx });
          const nextRecent = current.recentImages.filter((item) => item.id !== event.imageId);
          return { ...current, recentImages: nextRecent };
        }
        if (event.type === 'restored') {
          const snapshot = deletedRecentSnapshotsRef.current.get(event.imageId);
          if (!snapshot) return current;
          deletedRecentSnapshotsRef.current.delete(event.imageId);
          if (current.recentImages.some((item) => item.id === event.imageId)) return current;
          const nextRecent = [...current.recentImages];
          nextRecent.splice(Math.min(snapshot.index, nextRecent.length), 0, snapshot.item);
          return { ...current, recentImages: nextRecent.slice(0, RECENT_GRID_MAX_ITEMS) };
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

  // Frame-0 Hero preview seed: eliminates cold-open skeleton flash so real Hero cover,
  // title, icons, and dominant-color backdrop animate continuously from Frame 0.
  const heroPreview = useMemo(() => getIpHeroPreview(space, ipId), [ipId, space]);
  const fallbackPreviewIp = useMemo<IpDetailRecord | undefined>(() => {
    if (!heroPreview) return undefined;
    return {
      id: heroPreview.id,
      name: heroPreview.name,
      description: heroPreview.description,
      isFavorite: heroPreview.isFavorite,
      isPinned: false,
      sortOrder: 0,
      coverImageAssetId: null,
      coverBlurEnabled: heroPreview.coverBlurEnabled ?? true,
      coverBlurRadius: heroPreview.coverBlurRadius ?? null,
      deletedAt: null,
      createdAt: '',
      updatedAt: '',
      imageCount: heroPreview.imageCount,
      videoCount: heroPreview.videoCount,
      groupCount: heroPreview.groupCount,
      tagCount: 0,
      totalBytes: 0,
      recentUpdatedAt: '',
      coverThumbnailFileUri: heroPreview.coverThumbnailFileUri,
      coverSource: 'default',
    };
  }, [heroPreview]);
  const fallbackPreviewCover = useMemo<IpCoverContext | null>(() => {
    if (!fallbackPreviewIp) return null;
    return {
      ip: fallbackPreviewIp,
      coverImageAssetId: null,
      coverThumbnailFileUri: fallbackPreviewIp.coverThumbnailFileUri,
      coverDominantHex: heroPreview?.accentColor ?? null,
      coverPaletteJson: null,
    };
  }, [fallbackPreviewIp, heroPreview?.accentColor]);

  const ip = data?.ip ?? fallbackPreviewIp;
  const ipCover = data?.ipCover ?? fallbackPreviewCover;
  const { coverUri: backdropCoverUri, theme: backdropTheme } = useIpImmersiveBackdrop(ipCover, space);
  const totalMaterialCount = ip ? (ip.imageCount ?? 0) + (ip.videoCount ?? 0) : 0;
  const groups = data?.groups ?? [];
  const recentImages = data?.recentImages ?? [];
  const recentImportBatches = data?.recentImportBatches ?? [];
  const needsOrganizingCount = data?.needsOrganizingCount ?? 0;
  const organizationProgress = data?.organizationProgress;
  const ipPaletteHexes = data?.paletteHexes ?? [];
  const managementSummary = needsOrganizingCount > 0 || Boolean(organizationProgress) || recentImportBatches.length > 0;
  const activeCoverBlurRadius = resolvePersonalCoverBlurRadius(ip?.coverBlurRadius);
  const recentImagesRef = useRef(recentImages);
  recentImagesRef.current = recentImages;

  // Greedy shortest-column 2-column masonry for items after the lead hero,
  // eliminating mid-grid empty voids when portrait & landscape assets mix.
  const editorialMasonryColumns = useMemo(() => {
    const left: Array<{ image: ImageListItem; aspectRatio: number }> = [];
    const right: Array<{ image: ImageListItem; aspectRatio: number }> = [];
    let leftHeight = 0;
    let rightHeight = 0;
    const gapWeight = 0.06;

    for (let i = 1; i < recentImages.length; i += 1) {
      const image = recentImages[i];
      const aspectRatio = resolveEditorialTileRatio(image);
      const normHeight = 1 / aspectRatio + gapWeight;
      if (leftHeight <= rightHeight) {
        left.push({ image, aspectRatio });
        leftHeight += normHeight;
      } else {
        right.push({ image, aspectRatio });
        rightHeight += normHeight;
      }
    }
    return { left, right };
  }, [recentImages]);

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

    perfMarkViewerOpenStart(imageId, false);
    onOpenImage(
      imageId,
      { type: 'ip-all', ipId, filter: { type: 'all' }, orderBy: 'createdAtDesc', space },
      null,
      undefined,
      image ?? null,
    );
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
        showToast(nextFav ? '已收藏' : '已取消收藏');
      } catch (error) {
        showToast(error instanceof Error ? `收藏状态更新失败：${error.message}` : '收藏状态更新失败');
      }
    })();
  }, [onChanged, setData, showToast, space]);

  function handleCoverBlurChange(enabled: boolean) {
    void Haptics.selectionAsync().catch(() => undefined);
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
    void Haptics.selectionAsync().catch(() => undefined);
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

  useEffect(() => {
    const unregisterScroll = registerIpHeroDetailScrollReader(space, ipId, () => scrollY.value);
    return () => {
      unregisterScroll();
      const active = getActiveIpHeroTransition();
      // Only cancel an interrupted OPEN flight — never abort a freshly triggered reverse CLOSE flight
      if (active && active.direction === 'open' && active.ipId === ipId && active.space === space) {
        cancelIpHeroTransition(active.flightId);
      }
    };
  }, [ipId, scrollY, space]);

  const isVideoOnlyCover = Boolean(ip && ip.videoCount > 0 && ip.imageCount === 0);

  // Sync latest cover URI back to Hero coordinator & release overlay immediately if cover was removed
  useEffect(() => {
    if (!ip) return;
    updateIpHeroCoverUri(space, ipId, ip.coverThumbnailFileUri ?? null);
    if (!ip.coverThumbnailFileUri) {
      notifyIpHeroTargetReady(space, ipId);
    }
  }, [ip, ipId, space]);

  return (
    <Animated.View style={[styles.screenRoot, heroScreenRevealStyle]} {...panResponder.panHandlers}>
      <ImmersivePageBackdrop
        coverUri={backdropCoverUri ?? ip?.coverThumbnailFileUri ?? null}
        space={space}
        theme={backdropTheme}
      />

      {ip ? (
        <ImmersiveIpStickyHeader
          animatedProps={compactAnimatedProps}
          animatedStyle={compactHeaderStyle}
          count={totalMaterialCount}
          onBack={onBack}
          rightActions={
            <ImmersiveGlassIconButton
              accessibilityLabel="更多 IP 选项"
              compact
              onPress={() => setIsDrawerVisible(true)}
            >
              <MaterialIcons color={glassSurfaceColors.idleIcon} name="more-vert" size={18} />
            </ImmersiveGlassIconButton>
          }
          showBackButton
          theme={backdropTheme}
          title={ip.name}
        />
      ) : null}

      <Animated.ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, spacing[6]) + spacing[6] },
        ]}
        onScroll={handleScroll}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        style={styles.scrollView}
      >
        {!ip ? (
          <View
            pointerEvents="box-none"
            style={[
              styles.fallbackTopBar,
              isLoading && !errorMessage && styles.fallbackTopBarFloating,
              styles.pageInset,
              { paddingTop: statusBarHeight + spacing[2] },
            ]}
          >
            <ImmersiveGlassIconButton accessibilityLabel="返回" compact onPress={onBack}>
              <Ionicons color={glassSurfaceColors.idleIcon} name="chevron-back" size={18} />
            </ImmersiveGlassIconButton>
          </View>
        ) : null}
        <PageStateBlock
          emptyDescription=""
          emptyTitle=""
          errorMessage={errorMessage}
          errorTitle="IP详情不可用"
          isEmpty={false}
          loading={isLoading && !ip}
          loadingComponent={<IpDetailMonographSkeleton heroMinHeight={statusBarHeight + 244} />}
          loadingDescription="本地 IP 详情读取完成后，这里会展示图片、分组和标签概览。"
          loadingTitle="正在读取 IP 详情"
          onRetry={reload}
        >
          {ip ? (
            <>
              {/* Full-bleed edge-to-edge immersive IP hero cover */}
              <View
                onLayout={(e) => {
                  const { width, height } = e.nativeEvent.layout;
                  if (width >= 240 && height >= 120) {
                    registerIpHeroDetailRect(space, ipId, { x: 0, y: 0, width, height });
                  }
                }}
                style={[styles.heroStage, { minHeight: statusBarHeight + 244 }]}
              >
                <Pressable
                  accessibilityLabel={isVideoOnlyCover ? `播放 ${ip.name} 封面视频` : `更换 ${ip.name} 封面`}
                  accessibilityRole="button"
                  onPress={isVideoOnlyCover ? handleCoverPlayPress : onOpenCoverPicker}
                  style={StyleSheet.absoluteFill}
                >
                  {ip.coverThumbnailFileUri ? (
                    <SecureImage
                      contentFit="cover"
                      contentPosition={IP_HERO_FOCAL_POSITION}
                      onDisplay={() => notifyIpHeroTargetReady(space, ipId)}
                      onLoad={(event) => {
                        const w = event?.source?.width;
                        const h = event?.source?.height;
                        if (w && h && w > 0 && h > 0) {
                          updateIpHeroCoverAspect(space, ipId, w / h);
                        }
                        notifyIpHeroTargetReady(space, ipId);
                      }}
                      priority="high"
                      space={space}
                      style={StyleSheet.absoluteFill}
                      transition={0}
                      uri={ip.coverThumbnailFileUri}
                    />
                  ) : (
                    <UnprintedPlatePlaceholder tone="glass" variantSeed={ip.id} />
                  )}

                  {isVideoOnlyCover ? (
                    <View pointerEvents="none" style={styles.coverPlayOverlay}>
                      <View style={[styles.playGlassCircle, glassPillStyles.idlePill]}>
                        <GlassPillOverlay />
                        <Ionicons color={glassSurfaceColors.idleIcon} name="play" size={28} />
                      </View>
                    </View>
                  ) : null}
                </Pressable>

                {/* Top status-bar scrim for crisp white clock/icons */}
                <LinearGradient
                  colors={['rgba(12, 16, 24, 0.44)', 'rgba(12, 16, 24, 0.14)', 'rgba(12, 16, 24, 0)']}
                  locations={[0, 0.52, 1]}
                  pointerEvents="none"
                  style={[styles.heroTopScrim, { height: statusBarHeight + 68 }]}
                />

                {/* Seamless dissolve into dominant-color atmospheric backdrop */}
                <LinearGradient
                  colors={backdropTheme.heroFadeColors}
                  locations={[0, 0.52, 1]}
                  pointerEvents="none"
                  style={StyleSheet.absoluteFill}
                />

                {/* Top navigation controls (gentle reveal synced with Hero settle) */}
                <Animated.View
                  pointerEvents="box-none"
                  style={[styles.heroTopRow, { paddingTop: statusBarHeight + spacing[2] }, heroTopStaggerStyle]}
                >
                  <ImmersiveGlassIconButton accessibilityLabel="返回" onPress={onBack}>
                    <Ionicons color={glassSurfaceColors.idleIcon} name="chevron-back" size={19} />
                  </ImmersiveGlassIconButton>

                  <View style={styles.heroTopActions}>
                    {ip.isFavorite ? (
                      <View style={[styles.favoriteGlassBadge, glassPillStyles.idlePill]}>
                        <GlassPillOverlay />
                        <Ionicons color="#FCD34D" name="star" size={14} />
                      </View>
                    ) : null}
                    <ImmersiveGlassIconButton
                      accessibilityLabel="更多 IP 选项"
                      onPress={() => setIsDrawerVisible(true)}
                    >
                      <MaterialIcons color={glassSurfaceColors.idleIcon} name="more-vert" size={19} />
                    </ImmersiveGlassIconButton>
                  </View>
                </Animated.View>

                {/* Bottom hero title + metadata + cover action pill (95ms staggered micro-rise after Hero) */}
                <Animated.View pointerEvents="box-none" style={[styles.heroBottomBar, heroBottomStaggerStyle]}>
                  <View pointerEvents="none" style={styles.heroTitleColumn}>
                    <View style={styles.heroTitleRow}>
                      <Text
                        adjustsFontSizeToFit
                        minimumFontScale={0.82}
                        numberOfLines={1}
                        style={[
                          styles.heroTitle,
                          typography.resolveGalleryTitleFontStyle(ip.name, 24, { allowLatinSerif: true }),
                          glassTypographyShadow,
                        ]}
                      >
                        {ip.name}
                      </Text>
                      <View style={[styles.heroCountBadge, glassPillStyles.idlePill]}>
                        <GlassPillOverlay />
                        <ArchivalMetaText
                          monoStyle={styles.heroCountBadgeMono}
                          style={styles.heroCountBadgeText}
                          text={`${totalMaterialCount} 项`}
                        />
                      </View>
                    </View>
                    {ip.description ? (
                      <Text numberOfLines={2} style={[styles.heroDescription, glassTypographyShadow]}>
                        {ip.description}
                      </Text>
                    ) : null}
                    <View style={styles.heroMetaChips}>
                      <ArchivalMetaText
                        style={[styles.heroMetaText, glassTypographyShadow]}
                        text={
                          data?.ip
                            ? `${ip.groupCount} 个分组 · ${ip.tagCount} 个标签`
                            : `${ip.groupCount} 个分组`
                        }
                      />
                    </View>
                  </View>

                  <View style={styles.heroActionRow}>
                    <Pressable
                      accessibilityLabel={isVideoOnlyCover ? '播放封面视频' : '更换 IP 封面'}
                      accessibilityRole="button"
                      hitSlop={8}
                      onPress={isVideoOnlyCover ? handleCoverPlayPress : onOpenCoverPicker}
                      style={({ pressed }) => [
                        styles.coverActionPill,
                        glassPillStyles.idlePill,
                        pressed && styles.pressed,
                      ]}
                    >
                      <GlassPillOverlay />
                      <Ionicons
                        color={glassSurfaceColors.idleIcon}
                        name={isVideoOnlyCover ? 'play' : 'image-outline'}
                        size={13}
                      />
                      <Text style={[styles.coverActionPillText, glassTypographyShadow]}>
                        {isVideoOnlyCover ? '播放' : '换封面'}
                      </Text>
                    </Pressable>
                  </View>
                </Animated.View>
              </View>

              <Animated.View style={[styles.bodyStack, bodyStackStaggerStyle]}>
                {/* Personal space unified smoked-glass privacy blur controller */}
                {space === 'personal' ? (
                  <View style={styles.pageInset}>
                    <GlassPanelSurface panelRadius={radius.md} style={styles.privacyBlurPanel}>
                      <View style={styles.privacyBlurHeader}>
                        <View style={styles.privacyBlurHeaderLeft}>
                          <View style={styles.glassIconWell}>
                            <Ionicons color={glassSurfaceColors.idleIcon} name="shield-checkmark-outline" size={17} />
                          </View>
                          <View style={styles.privacyBlurCopy}>
                            <Text style={[styles.privacyBlurTitle, glassTypographyShadow]}>封面隐私模糊</Text>
                            <Text numberOfLines={1} style={styles.privacyBlurHint}>
                              仅模糊外层列表封面，详情页与原图保持清晰
                            </Text>
                          </View>
                        </View>
                        <GlassToggleSwitch
                          accessibilityLabel="开关隐私空间封面模糊"
                          onValueChange={handleCoverBlurChange}
                          value={ip.coverBlurEnabled ?? true}
                        />
                      </View>

                      {(ip.coverBlurEnabled ?? true) ? (
                        <View style={styles.blurSegmentedTrack}>
                          {PERSONAL_COVER_BLUR_OPTIONS.map((radiusValue) => {
                            const selected = activeCoverBlurRadius === radiusValue;
                            const semanticLabel = BLUR_OPTION_LABELS[radiusValue] ?? '档位';
                            return (
                              <Pressable
                                key={radiusValue}
                                accessibilityLabel={`封面模糊强度 ${semanticLabel} ${radiusValue}`}
                                accessibilityRole="radio"
                                accessibilityState={{ checked: selected }}
                                onPress={() => handleCoverBlurRadiusChange(radiusValue)}
                                style={({ pressed }) => [
                                  styles.blurSegmentBtn,
                                  selected && styles.blurSegmentBtnActive,
                                  pressed && styles.pressed,
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.blurSegmentLabel,
                                    selected ? styles.blurSegmentTextActive : styles.blurSegmentTextIdle,
                                  ]}
                                >
                                  {semanticLabel}
                                </Text>
                                <Text
                                  style={[
                                    styles.blurSegmentNum,
                                    selected ? styles.blurSegmentNumActive : styles.blurSegmentNumIdle,
                                  ]}
                                >
                                  {radiusValue}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>
                      ) : null}
                    </GlassPanelSurface>
                  </View>
                ) : null}

                {/* Compact single-row optical action bar: Import · Gallery · Exhibition · Folio */}
                <View style={[styles.monographActionRow, styles.pageInset]}>
                  <Pressable
                    accessibilityLabel="导入素材"
                    accessibilityRole="button"
                    onPress={onImportImages}
                    style={({ pressed }) => [styles.monographActionBtn, glassPillStyles.idlePill, pressed && styles.pressed]}
                  >
                    <GlassPillOverlay />
                    <Ionicons color={glassSurfaceColors.idleIcon} name="add-outline" size={16} />
                    <Text style={[styles.monographActionText, glassTypographyShadow]}>导入</Text>
                  </Pressable>
                  <Pressable
                    accessibilityLabel="进入完整画廊"
                    accessibilityRole="button"
                    onPress={onOpenAllImages}
                    style={({ pressed }) => [styles.monographActionBtn, glassPillStyles.idlePill, pressed && styles.pressed]}
                  >
                    <GlassPillOverlay />
                    <GalleryFramesIcon color={glassSurfaceColors.idleIcon} size={15} />
                    <Text style={[styles.monographActionText, glassTypographyShadow]}>画廊</Text>
                  </Pressable>
                  <Pressable
                    accessibilityLabel="策展展厅"
                    accessibilityRole="button"
                    onPress={() => {
                      void Haptics.selectionAsync().catch(() => undefined);
                      if ((ip.imageCount ?? 0) <= 0) {
                        showToast('当前 IP 暂无可展映的静态图片');
                        return;
                      }
                      setIsHubSheetVisible(true);
                    }}
                    style={({ pressed }) => [styles.monographActionBtn, glassPillStyles.idlePill, pressed && styles.pressed]}
                  >
                    <GlassPillOverlay />
                    <Ionicons color={glassSurfaceColors.idleIcon} name="easel-outline" size={14.5} />
                    <Text style={[styles.monographActionText, glassTypographyShadow]}>展厅</Text>
                  </Pressable>
                  <Pressable
                    accessibilityLabel="打开实体画册阅读器"
                    accessibilityRole="button"
                    onPress={() => {
                      void Haptics.selectionAsync().catch(() => undefined);
                      if ((ip.imageCount ?? 0) <= 0) {
                        showToast('当前 IP 暂无可装帧的静态图片');
                        return;
                      }
                      setIsZineVisible(true);
                    }}
                    style={({ pressed }) => [
                      styles.monographActionBtn,
                      glassPillStyles.idlePill,
                      (ip.imageCount ?? 0) <= 0 && styles.monographActionDisabled,
                      pressed && styles.pressed,
                    ]}
                  >
                    <GlassPillOverlay />
                    <MonographFolioIcon color={glassSurfaceColors.idleIcon} size={15} />
                    <Text style={[styles.monographActionText, glassTypographyShadow]}>画册</Text>
                  </Pressable>
                </View>

                {/* Interactive IP Color DNA Spectrum Bar */}
                {ipPaletteHexes.length > 0 ? (
                  <View style={styles.pageInset}>
                    <IpColorSpectrumBar
                      hexes={ipPaletteHexes}
                      onOpenConstellation={() => {
                        returnToHubOnCloseRef.current = false;
                        setActiveHubMode('chromatic-constellation');
                      }}
                      onSelectColor={onOpenAllImagesByColor ? (bucket) => onOpenAllImagesByColor(bucket) : undefined}
                      tone="darkroom"
                    />
                  </View>
                ) : null}

                {/* Liberated Exhibition Chapters Rail (groups moved onto main monograph canvas) */}
                <IpChaptersRail
                  groups={groups}
                  needsOrganizingCount={needsOrganizingCount}
                  onCreateGroup={onCreateGroup}
                  onLongPressGroup={(group) => setActionGroup(group)}
                  onOpenAllGroups={onOpenGroups}
                  onOpenAllImages={onOpenAllImages}
                  onOpenFavorites={onOpenFavorites}
                  onOpenGroup={onOpenGroup}
                  onOpenNeedsOrganizing={onOpenNeedsOrganizing}
                  onOpenRecentImports={onOpenImportBatches}
                  recentImportCount={recentImportBatches.length}
                  space={space}
                  totalGroupCount={ip.groupCount}
                  totalMaterialCount={totalMaterialCount}
                />

                {/* Editorial Highlights stream respecting natural aspect ratios */}
                <View style={styles.recentSection}>
                  <View style={[styles.recentSectionHeader, styles.pageInset]}>
                    <View style={styles.recentSectionHeaderLeft}>
                      <Text style={[styles.recentSectionTitle, glassTypographyShadow]}>近期作品</Text>
                      <Text style={[styles.recentSectionSubtitle, glassTypographyShadow]}>
                        {String(totalMaterialCount).padStart(2, '0')} WORKS
                      </Text>
                    </View>
                    {recentImages.length > 0 ? (
                      <Pressable
                        accessibilityLabel="查看全部素材"
                        accessibilityRole="button"
                        hitSlop={8}
                        onPress={onOpenAllImages}
                        style={({ pressed }) => [
                          styles.recentSectionTextLink,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text style={[styles.recentSectionLinkText, glassTypographyShadow]}>全部</Text>
                        <Ionicons color="rgba(255, 255, 255, 0.72)" name="chevron-forward" size={13} />
                      </Pressable>
                    ) : null}
                  </View>

                  <PageStateBlock
                    emptyActionLabel={commonButtonCopy.importImages}
                    emptyDescription="导入第一批素材后，这里会展示最近导入的图片和视频。"
                    emptyIconName="image-outline"
                    emptyTitle={commonEmptyStateCopy.noImagesTitle}
                    emptyTone="glass"
                    isEmpty={recentImages.length === 0}
                    loading={false}
                    onEmptyAction={onImportImages}
                  >
                    <View style={styles.editorialHighlightsWrap}>
                      {/* Lead featured work in natural clamped aspect ratio */}
                      {recentImages[0] ? (
                        <View style={styles.pageInset}>
                          <View style={styles.editorialLeadFrame}>
                            <ThumbnailTile
                              aspectRatio={
                                recentImages[0].width > 0 && recentImages[0].height > 0
                                  ? Math.max(0.85, Math.min(1.85, recentImages[0].width / recentImages[0].height))
                                  : 16 / 10
                              }
                              cardPresentation="pure"
                              densityTokens={RECENT_GRID_DENSITY_TOKENS}
                              image={recentImages[0]}
                              onLongPress={handleRecentTileLongPress}
                              onPress={handleOpenRecentImage}
                              space={space}
                            />
                          </View>
                        </View>
                      ) : null}

                      {/* Balanced 2-column masonry respecting original aspect ratios with zero mid-grid holes */}
                      {recentImages.length > 1 ? (
                        <View style={[styles.editorialMasonryRow, styles.pageInset]}>
                          <View style={styles.editorialMasonryColumn}>
                            {editorialMasonryColumns.left.map(({ image, aspectRatio }) => (
                              <View key={`ed-l-${image.id}`} style={styles.editorialMasonryTile}>
                                <ThumbnailTile
                                  aspectRatio={aspectRatio}
                                  cardPresentation="pure"
                                  densityTokens={RECENT_GRID_DENSITY_TOKENS}
                                  image={image}
                                  onLongPress={handleRecentTileLongPress}
                                  onPress={handleOpenRecentImage}
                                  space={space}
                                />
                              </View>
                            ))}
                          </View>
                          <View style={styles.editorialMasonryColumn}>
                            {editorialMasonryColumns.right.map(({ image, aspectRatio }) => (
                              <View key={`ed-r-${image.id}`} style={styles.editorialMasonryTile}>
                                <ThumbnailTile
                                  aspectRatio={aspectRatio}
                                  cardPresentation="pure"
                                  densityTokens={RECENT_GRID_DENSITY_TOKENS}
                                  image={image}
                                  onLongPress={handleRecentTileLongPress}
                                  onPress={handleOpenRecentImage}
                                  space={space}
                                />
                              </View>
                            ))}
                          </View>
                        </View>
                      ) : null}

                      {recentImages.length > 0 ? (
                        <View style={[styles.recentViewAllDivider, styles.pageInset]}>
                          <Pressable
                            accessibilityLabel={`进入完整画廊，共 ${totalMaterialCount} 项`}
                            accessibilityRole="button"
                            onPress={onOpenAllImages}
                            style={({ pressed }) => [
                              styles.galleryIndexPlaque,
                              pressed && styles.galleryIndexPlaquePressed,
                            ]}
                          >
                            <View style={styles.galleryIndexLeft}>
                              <View style={styles.galleryIndexIconWell}>
                                <GalleryFramesIcon color={glassSurfaceColors.idleIcon} size={16} />
                              </View>
                              <View style={styles.galleryIndexCopy}>
                                <Text style={styles.galleryIndexEyebrow}>
                                  {`ARCHIVE · 01—${String(totalMaterialCount).padStart(2, '0')}`}
                                </Text>
                                <Text style={[styles.galleryIndexTitle, glassTypographyShadow]}>
                                  进入完整画廊
                                </Text>
                              </View>
                            </View>
                            <View style={styles.galleryIndexArrow}>
                              <MaterialIcons color={glassSurfaceColors.idleIcon} name="arrow-forward" size={16} />
                            </View>
                          </Pressable>
                        </View>
                      ) : null}
                    </View>
                  </PageStateBlock>
                </View>
              </Animated.View>
            </>
          ) : null}
        </PageStateBlock>
      </Animated.ScrollView>

      <ImmersiveBottomGlassEdge theme={backdropTheme} />

      <ExhibitionHubSheet
        ipName={ip?.name}
        lastUsedMode={lastExhibitionMode}
        onClose={() => {
          returnToHubOnCloseRef.current = false;
          setIsHubSheetVisible(false);
        }}
        onSelectMode={(mode) => {
          setLastExhibitionMode(mode);
          void saveZineExportPreferences(space, { lastExhibitionMode: mode }).catch(() => undefined);
          if (mode === 'diptych-reader' && onOpenDiptych) {
            returnToHubOnCloseRef.current = false;
            setIsHubSheetVisible(false);
            onOpenDiptych();
            return;
          }
          returnToHubOnCloseRef.current = true;
          setIsHubSheetVisible(false);
          setActiveHubMode(mode);
        }}
        paletteHexes={ipPaletteHexes}
        staticImageCount={ip?.imageCount ?? 0}
        visible={isHubSheetVisible}
      />

      <LazyMountedOverlay visible={isConstellationVisible}>
        <ChromaticConstellationModal
          ipId={ipId}
          onClose={handleCloseHubStage}
          onOpenImage={(point) =>
            onOpenImage(
              point.id,
              {
                type: 'ip-all',
                ipId: point.ipId,
                filter: { type: 'all' },
                orderBy: 'createdAtDesc',
                space,
              },
              null,
            )
          }
          onToast={showToast}
          space={space}
          title={ip ? `${ip.name} · 色彩星图` : '色彩星图'}
          visible={isConstellationVisible}
        />
      </LazyMountedOverlay>

      <LazyMountedOverlay visible={activeHubMode === 'chromatic-harp'}>
        <ChromaticHarpModal
          ipId={ipId}
          onClose={handleCloseHubStage}
          onOpenImage={(item) =>
            onOpenImage(
              item.id,
              {
                type: 'ip-all',
                ipId: item.ipId,
                filter: { type: 'all' },
                orderBy: 'createdAtDesc',
                space,
              },
              null,
            )
          }
          onToast={showToast}
          space={space}
          title={ip ? `${ip.name} · 色带琴弦` : '色带琴弦'}
          visible={activeHubMode === 'chromatic-harp'}
        />
      </LazyMountedOverlay>

      <LazyMountedOverlay visible={activeHubMode === 'photomosaic-zoom'}>
        <PhotomosaicZoomModal
          initialTargetAssetId={ip?.coverResolvedImageAssetId ?? null}
          ipId={ipId}
          onClose={handleCloseHubStage}
          onOpenImage={(item) =>
            onOpenImage(
              item.id,
              {
                type: 'ip-all',
                ipId: item.ipId,
                filter: { type: 'all' },
                orderBy: 'createdAtDesc',
                space,
              },
              null,
            )
          }
          onToast={showToast}
          space={space}
          title={ip ? `${ip.name} · 千图马赛克` : '千图马赛克'}
          visible={activeHubMode === 'photomosaic-zoom'}
        />
      </LazyMountedOverlay>

      <LazyMountedOverlay visible={isSpotlightCorridorVisible}>
        <DarkroomGalleryWalkModal
          images={hubStaticImages}
          ipName={ip?.name}
          onClose={handleCloseHubStage}
          onOpenViewer={(img) =>
            onOpenImage(img.id, {
              type: 'ip-all',
              ipId,
              filter: { type: 'all' },
              orderBy: 'createdAtDesc',
              space,
            }, null, undefined, img)
          }
          space={space}
          visible={isSpotlightCorridorVisible}
        />
      </LazyMountedOverlay>

      <LazyMountedOverlay visible={isTabletopScatterVisible}>
        <TabletopScatterModal
          images={hubStaticImages}
          ipId={ipId}
          ipName={ip?.name}
          onClose={handleCloseHubStage}
          onMutated={() => {
            reload();
            onChanged();
          }}
          onOpenViewer={(img) =>
            onOpenImage(img.id, {
              type: 'ip-all',
              ipId,
              filter: { type: 'all' },
              orderBy: 'createdAtDesc',
              space,
            }, null, undefined, img)
          }
          onToast={showToast}
          space={space}
          visible={isTabletopScatterVisible}
        />
      </LazyMountedOverlay>

      <LazyMountedOverlay visible={isDiptychVisible}>
        <DiptychReaderModal
          ipId={ipId}
          onClose={handleCloseHubStage}
          onMutated={() => {
            reload();
            onChanged();
          }}
          onOpenImage={(img) =>
            onOpenImage(img.id, {
              type: 'ip-all',
              ipId,
              filter: { type: 'all' },
              orderBy: 'createdAtDesc',
              space,
            }, null, undefined, img)
          }
          onToast={showToast}
          space={space}
          visible={isDiptychVisible}
        />
      </LazyMountedOverlay>

      <LazyMountedOverlay visible={isContactSheetVisible}>
        <ContactSheetLoupeModal
          enableBatchManagement
          hasMore={contactSheetMedia.hasMore}
          images={contactSheetMedia.items}
          ipId={ipId}
          isLoadingMore={contactSheetMedia.isLoadingMore}
          onChanged={() => {
            reload();
            onChanged();
          }}
          onClose={handleCloseHubStage}
          onDeleted={() => {
            reload();
            onChanged();
          }}
          onLoadMore={contactSheetMedia.loadMore}
          onSelectImage={(targetId) => {
            const targetAsset = contactSheetMedia.items.find((it) => it.id === targetId) ?? null;
            onOpenImage(targetId, {
              type: 'ip-all',
              ipId,
              filter: { type: 'all' },
              orderBy: 'createdAtDesc',
              space,
            }, null, undefined, targetAsset);
          }}
          onToast={showToast}
          space={space}
          title={ip ? `${ip.name} · 35MM 接触表` : '35MM 接触表'}
          visible={isContactSheetVisible}
        />
      </LazyMountedOverlay>

      <LazyMountedOverlay visible={isExhibitionVisible}>
        <AmbientExhibitionModal
          images={hubStaticImages}
          isLoading={isLoadingHubStaticImages}
          onClose={handleCloseHubStage}
          space={space}
          title={ip?.name}
          visible={isExhibitionVisible}
        />
      </LazyMountedOverlay>

      <LazyMountedOverlay visible={isZineVisible}>
        <ZineMonographReaderModal
          coverImageId={ip?.coverImageAssetId ?? null}
          ipId={ipId}
          ipName={ip?.name ?? 'IP 画册'}
          onClose={() => setIsZineVisible(false)}
          onMutated={() => {
            reload();
            onChanged();
          }}
          onOpenImage={(img) =>
            onOpenImage(img.id, {
              type: 'ip-all',
              ipId,
              filter: { type: 'all' },
              orderBy: 'createdAtDesc',
              space,
            }, null)
          }
          onToast={showToast}
          space={space}
          visible={isZineVisible}
        />
      </LazyMountedOverlay>

      <IpDetailDrawer
        headerInitials={ip ? getIpInitials(ip.name) : undefined}
        headerThumbUri={ip?.coverThumbnailFileUri ?? null}
        onClose={() => setIsDrawerVisible(false)}
        space={space}
        subtitle={ip ? `${totalMaterialCount} 项素材 · ${ip.groupCount} 个分组` : undefined}
        theme={backdropTheme}
        title={ip?.name ?? 'IP 概览'}
        tone="glass"
        visible={isDrawerVisible}
      >
        {ip ? (
          <>
            {/* Compact 3-column smoked-glass metrics strip */}
            <View style={styles.statsStrip}>
              <StatBlock label="素材" value={String(totalMaterialCount)} />
              <View style={styles.statDivider} />
              <StatBlock label="分组" value={String(ip.groupCount)} />
              <View style={styles.statDivider} />
              <StatBlock label="标签" value={String(ip.tagCount)} />
            </View>

            {/* Primary edit & needs-organizing shortcuts */}
            <View style={styles.drawerSection}>
              <Text style={styles.drawerSectionLabel}>快捷管理</Text>
              <View style={styles.drawerSoftGroup}>
                <Pressable
                  onPress={() => runAfterDrawerClose(onEdit)}
                  style={({ pressed }) => [styles.drawerActionRow, pressed && styles.pressed]}
                >
                  <View style={styles.drawerActionIcon}>
                    <Ionicons color="#ECECE8" name="create-outline" size={17} />
                  </View>
                  <Text style={styles.drawerActionLabel}>编辑 IP 基础信息</Text>
                  <Ionicons color="rgba(244, 244, 242, 0.4)" name="chevron-forward" size={15} />
                </Pressable>

                {needsOrganizingCount > 0 ? (
                  <>
                    <View style={styles.drawerRowDivider} />
                    <Pressable
                      onPress={() => runAfterDrawerClose(onOpenNeedsOrganizing)}
                      style={({ pressed }) => [styles.drawerActionRow, pressed && styles.pressed]}
                    >
                      <View style={styles.drawerActionIcon}>
                        <Ionicons color="#ECECE8" name="albums-outline" size={17} />
                      </View>
                      <Text style={styles.drawerActionLabel}>待整理素材</Text>
                      <View style={styles.drawerCountPill}>
                        <Text style={styles.drawerCountPillText}>{needsOrganizingCount} 项</Text>
                      </View>
                      <Ionicons color="rgba(244, 244, 242, 0.4)" name="chevron-forward" size={15} />
                    </Pressable>
                  </>
                ) : null}
              </View>
            </View>

            {/* Clean organization progress & recent import batches */}
            {managementSummary ? (
              <View style={styles.drawerSection}>
                <View style={styles.drawerSectionHeaderRow}>
                  <Text style={styles.drawerSectionLabel}>整理进度</Text>
                  {recentImportBatches.length > 0 ? (
                    <Pressable
                      hitSlop={8}
                      onPress={() => runAfterDrawerClose(onOpenImportBatches)}
                      style={({ pressed }) => [pressed && styles.pressed]}
                    >
                      <Text style={styles.drawerSectionAction}>全部批次</Text>
                    </Pressable>
                  ) : null}
                </View>

                {organizationProgress ? (
                  <Pressable
                    onPress={() => runAfterDrawerClose(onOpenNeedsOrganizing)}
                    style={({ pressed }) => [styles.progressPanel, pressed && styles.pressed]}
                  >
                    <View style={styles.progressHeader}>
                      <Text style={styles.progressTitle}>
                        整理度 {organizationProgress.organizationPercent}%
                      </Text>
                      <Text style={styles.progressMeta}>
                        {organizationProgress.organizedCount}/{organizationProgress.totalCount}
                      </Text>
                    </View>
                    <View style={styles.progressTrack}>
                      <View
                        style={[
                          styles.progressFill,
                          {
                            backgroundColor: resolveSmokedProgressFillColor(backdropTheme.accentColor),
                            width: `${organizationProgress.organizationPercent}%`,
                          },
                        ]}
                      />
                    </View>
                    <View style={styles.progressFacts}>
                      <View style={styles.progressFactChip}>
                        <Text numberOfLines={1} style={styles.progressFact}>
                          无标签 {organizationProgress.untaggedCount}
                        </Text>
                      </View>
                      <View style={styles.progressFactChip}>
                        <Text numberOfLines={1} style={styles.progressFact}>
                          未分组 {organizationProgress.ungroupedCount}
                        </Text>
                      </View>
                      <View style={styles.progressFactChip}>
                        <Text numberOfLines={1} style={styles.progressFact}>
                          近期未整 {organizationProgress.recentImportUnorganizedCount}
                        </Text>
                      </View>
                    </View>
                  </Pressable>
                ) : null}

                {recentImportBatches.length > 0 ? (
                  <View style={styles.drawerSoftGroup}>
                    {recentImportBatches.slice(0, 2).map((batch, index) => {
                      const percent = batch.activeCount > 0 ? Math.round((batch.organizedCount / batch.activeCount) * 100) : 100;
                      return (
                        <View key={batch.id}>
                          {index > 0 ? <View style={styles.drawerRowDivider} /> : null}
                          <Pressable
                            onPress={() => runAfterDrawerClose(onOpenImportBatches)}
                            style={({ pressed }) => [styles.batchRow, pressed && styles.pressed]}
                          >
                            <View style={styles.batchCopy}>
                              <Text numberOfLines={1} style={styles.batchTitle}>{batch.name}</Text>
                              <Text numberOfLines={1} style={styles.batchMeta}>
                                {formatDateTime(batch.createdAt)} · {batch.activeCount} 项 · {percent}%
                              </Text>
                            </View>
                            <Ionicons color="rgba(244, 244, 242, 0.4)" name="chevron-forward" size={15} />
                          </Pressable>
                        </View>
                      );
                    })}
                  </View>
                ) : null}
              </View>
            ) : null}

            {/* Enlarged wide-cover group entries */}
            <View style={styles.drawerSection}>
              <View style={styles.drawerSectionHeaderRow}>
                <Text style={styles.drawerSectionLabel}>分组入口</Text>
                <Pressable
                  hitSlop={8}
                  onPress={() => runAfterDrawerClose(onOpenGroups)}
                  style={({ pressed }) => [pressed && styles.pressed]}
                >
                  <Text style={styles.drawerSectionAction}>{commonButtonCopy.viewAll}</Text>
                </Pressable>
              </View>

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
                            contentFit="cover"
                            space={space}
                            style={styles.groupEntryCoverImage}
                            uri={group.coverThumbnailFileUri}
                          />
                        ) : (
                          <Ionicons color="rgba(244, 244, 242, 0.45)" name="images-outline" size={20} />
                        )}
                      </View>
                      <View style={styles.groupEntryCopy}>
                        <Text numberOfLines={1} style={styles.groupEntryTitle}>{group.name}</Text>
                        <View style={styles.groupEntryMetaRow}>
                          <Text style={styles.groupEntryMeta}>{getGroupTypeLabel(group.type)}</Text>
                          <MediaCountMeta
                            color="rgba(244, 244, 242, 0.6)"
                            groupGap={spacing[2]}
                            iconSize={12}
                            imageCount={group.imageCount}
                            itemGap={spacing[1]}
                            textStyle={styles.groupEntryMeta}
                            videoCount={group.videoCount}
                          />
                        </View>
                      </View>
                      <Ionicons color="rgba(244, 244, 242, 0.4)" name="chevron-forward" size={15} />
                    </Pressable>
                  ))}
                </View>
              ) : (
                <Pressable
                  onPress={() => runAfterDrawerClose(onCreateGroup)}
                  style={({ pressed }) => [styles.emptyGroupEntry, pressed && styles.pressed]}
                >
                  <Ionicons color="#ECECE8" name="folder-open-outline" size={18} />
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
      tone="glass"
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
      onEnterMultiSelect={(item) =>
        onEnterGalleryMultiSelect ? onEnterGalleryMultiSelect(item.id) : onOpenAllImages()
      }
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
    </Animated.View>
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
  screenRoot: {
    flex: 1,
    position: 'relative',
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
  },
  pressed: {
    opacity: 0.78,
  },
  pageInset: {
    paddingHorizontal: layout.pagePaddingHorizontal,
  },
  fallbackTopBar: {
    alignItems: 'center',
    flexDirection: 'row',
    paddingBottom: spacing[2],
  },
  fallbackTopBarFloating: {
    left: 0,
    paddingBottom: 0,
    position: 'absolute',
    right: 0,
    top: 0,
    zIndex: 10,
  },
  heroStage: {
    justifyContent: 'space-between',
    overflow: 'hidden',
    position: 'relative',
    width: '100%',
  },
  coverFallback: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    backgroundColor: 'rgba(18, 22, 30, 0.28)',
    justifyContent: 'center',
  },
  coverInitials: {
    ...typography.textStyles.brandLogo,
    color: glassSurfaceColors.idleText,
    opacity: 0.85,
  },
  coverPlayOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 3,
  },
  playGlassCircle: {
    alignItems: 'center',
    height: 58,
    justifyContent: 'center',
    paddingLeft: 3, // Optical centering for play triangle glyph
    width: 58,
  },
  heroTopScrim: {
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  heroTopRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: layout.pagePaddingHorizontal,
    zIndex: 5,
  },
  heroTopActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
  },
  favoriteGlassBadge: {
    alignItems: 'center',
    height: 32,
    justifyContent: 'center',
    width: 32,
  },
  heroBottomBar: {
    alignItems: 'flex-end',
    flexDirection: 'row',
    gap: spacing[3],
    justifyContent: 'space-between',
    paddingBottom: spacing[4],
    paddingHorizontal: layout.pagePaddingHorizontal,
    paddingTop: spacing[6],
    zIndex: 5,
  },
  heroTitleColumn: {
    flex: 1,
    gap: 4,
    minWidth: 0,
  },
  heroTitleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    minWidth: 0,
  },
  heroTitle: {
    color: glassSurfaceColors.idleText,
    flexShrink: 1,
    fontFamily: typography.family.sansMedium,
    fontSize: 25,
    fontWeight: '600',
    letterSpacing: -0.4,
    lineHeight: 31,
  },
  heroCountBadge: {
    flexShrink: 0,
    paddingHorizontal: spacing[2],
    paddingVertical: 2,
  },
  heroCountBadgeText: {
    color: glassSurfaceColors.idleText,
    fontSize: 11,
  },
  heroCountBadgeMono: {
    color: glassSurfaceColors.idleText,
    fontFamily: typography.family.numericBold,
    fontSize: 11,
  },
  heroDescription: {
    color: 'rgba(255, 255, 255, 0.86)',
    fontFamily: typography.family.sans,
    fontSize: 12.5,
    lineHeight: 18,
  },
  heroMetaChips: {
    alignItems: 'center',
    flexDirection: 'row',
    marginTop: 2,
  },
  heroMetaText: {
    color: 'rgba(255, 255, 255, 0.78)',
    fontFamily: typography.family.sans,
    fontSize: 11.5,
  },
  heroActionRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexShrink: 0,
    gap: spacing[1.5],
  },
  coverActionPill: {
    alignItems: 'center',
    flexDirection: 'row',
    flexShrink: 0,
    gap: 5,
    height: 30,
    paddingHorizontal: spacing[3],
  },
  coverActionPillText: {
    ...typography.createControlLabelStyle(11.5),
    color: glassSurfaceColors.idleText,
  },
  bodyStack: {
    gap: spacing[4],
    paddingTop: spacing[2],
  },
  privacyBlurPanel: {
    gap: spacing[3],
    padding: spacing[3],
  },
  privacyBlurHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[3],
    justifyContent: 'space-between',
  },
  privacyBlurHeaderLeft: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: spacing[2],
    minWidth: 0,
  },
  glassIconWell: {
    alignItems: 'center',
    backgroundColor: glassSurfaceColors.iconWellFill,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  privacyBlurCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  privacyBlurTitle: {
    color: glassSurfaceColors.idleText,
    fontFamily: typography.family.sansMedium,
    fontSize: 14,
    fontWeight: '500',
  },
  privacyBlurHint: {
    color: glassSurfaceColors.idleSubtext,
    fontFamily: typography.family.sans,
    fontSize: 11,
  },
  blurSegmentedTrack: {
    backgroundColor: 'rgba(12, 16, 24, 0.28)',
    borderColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 4,
    padding: 3, // Optical inset inside segmented glass track
  },
  blurSegmentBtn: {
    alignItems: 'center',
    borderRadius: radius.pill,
    flex: 1,
    flexDirection: 'row',
    gap: 4,
    height: 32,
    justifyContent: 'center',
    paddingHorizontal: spacing[1.5],
  },
  blurSegmentBtnActive: {
    backgroundColor: glassSurfaceColors.activeFill,
  },
  blurSegmentLabel: {
    ...typography.createControlLabelStyle(11.5),
  },
  blurSegmentTextActive: {
    color: glassSurfaceColors.activeText,
  },
  blurSegmentTextIdle: {
    color: 'rgba(255, 255, 255, 0.88)',
  },
  blurSegmentNum: {
    fontFamily: typography.family.numericBold,
    fontSize: 10,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  blurSegmentNumActive: {
    color: 'rgba(17, 24, 39, 0.56)',
  },
  blurSegmentNumIdle: {
    color: 'rgba(255, 255, 255, 0.52)',
  },
  monographActionRow: {
    flexDirection: 'row',
    gap: spacing[2],
  },
  monographActionBtn: {
    alignItems: 'center',
    borderRadius: radius.pill,
    flex: 1,
    flexDirection: 'row',
    gap: 5,
    height: 36,
    justifyContent: 'center',
    overflow: 'hidden',
    paddingHorizontal: spacing[2],
  },
  monographActionText: {
    ...typography.createControlLabelStyle(12.5),
    color: glassSurfaceColors.idleText,
  },
  monographActionDisabled: {
    opacity: 0.56,
  },
  editorialHighlightsWrap: {
    gap: spacing[2],
  },
  editorialLeadFrame: {
    borderRadius: 4,
    overflow: 'hidden',
  },
  editorialMasonryRow: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: spacing[2],
  },
  editorialMasonryColumn: {
    flex: 1,
    gap: spacing[2],
  },
  editorialMasonryTile: {
    borderRadius: 4,
    overflow: 'hidden',
    width: '100%',
  },
  recentSection: {
    gap: rhythm.listCardGap,
  },
  recentSectionHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: spacing[1],
  },
  recentSectionHeaderLeft: {
    alignItems: 'baseline',
    flexDirection: 'row',
    gap: 10,
  },
  recentSectionTitle: {
    color: glassSurfaceColors.idleText,
    fontFamily: typography.family.sansMedium,
    fontSize: 17,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  recentSectionSubtitle: {
    color: 'rgba(255, 255, 255, 0.68)',
    fontFamily: typography.family.numeric,
    fontSize: 9.5,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
  },
  recentSectionTextLink: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 2,
    paddingHorizontal: spacing[1],
    paddingVertical: spacing[1],
  },
  recentSectionLinkText: {
    color: 'rgba(255, 255, 255, 0.78)',
    fontFamily: typography.family.sansMedium,
    fontSize: 12.5,
    fontWeight: '500',
  },
  recentViewAllDivider: {
    paddingTop: spacing[1],
  },
  galleryIndexPlaque: {
    alignItems: 'center',
    backgroundColor: 'rgba(16, 19, 26, 0.62)',
    borderColor: 'rgba(255, 255, 255, 0.22)',
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 54,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  galleryIndexPlaquePressed: {
    backgroundColor: 'rgba(16, 19, 26, 0.78)',
  },
  galleryIndexLeft: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[3],
  },
  galleryIndexIconWell: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.10)',
    borderColor: 'rgba(255, 255, 255, 0.18)',
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    height: 34,
    justifyContent: 'center',
    width: 34,
  },
  galleryIndexCopy: {
    gap: 2,
  },
  galleryIndexEyebrow: {
    color: 'rgba(255, 255, 255, 0.56)',
    fontFamily: typography.family.mono,
    fontSize: 9.5,
    fontVariant: ['tabular-nums'],
    letterSpacing: 0.9,
  },
  galleryIndexTitle: {
    color: glassSurfaceColors.idleText,
    fontFamily: typography.family.sansMedium,
    fontSize: 14,
    fontWeight: '500',
    letterSpacing: 0.1,
  },
  galleryIndexArrow: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.10)',
    borderColor: 'rgba(255, 255, 255, 0.18)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    height: 30,
    justifyContent: 'center',
    width: 30,
  },
  // ── Smoked-Glass Drawer Inner Styles ──
  statsStrip: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderColor: 'rgba(255, 255, 255, 0.11)',
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    paddingVertical: spacing[3],
  },
  statItem: {
    alignItems: 'center',
    flex: 1,
    gap: 2,
  },
  statDivider: {
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    height: 24,
    width: StyleSheet.hairlineWidth,
  },
  statValue: {
    color: '#F4F4F2',
    fontFamily: typography.family.numericBold,
    fontSize: 17,
    fontVariant: ['tabular-nums'],
    textAlign: 'center',
  },
  statLabel: {
    ...typography.textStyles.micro,
    color: 'rgba(244, 244, 242, 0.58)',
    textAlign: 'center',
  },
  drawerSection: {
    gap: spacing[2],
  },
  drawerSectionHeaderRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  drawerSectionLabel: {
    ...typography.textStyles.micro,
    color: 'rgba(244, 244, 242, 0.56)',
    fontFamily: typography.family.sansMedium,
    letterSpacing: 0.4,
  },
  drawerSectionAction: {
    ...typography.textStyles.micro,
    color: '#ECECE8',
    fontFamily: typography.family.sansMedium,
  },
  drawerSoftGroup: {
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderColor: 'rgba(255, 255, 255, 0.11)',
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  drawerActionRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    minHeight: 46,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  drawerRowDivider: {
    backgroundColor: 'rgba(255, 255, 255, 0.09)',
    height: StyleSheet.hairlineWidth,
    marginLeft: spacing[3],
  },
  drawerActionIcon: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
  drawerActionLabel: {
    ...typography.textStyles.caption,
    color: '#F4F4F2',
    flex: 1,
    fontFamily: typography.family.sansMedium,
    fontSize: 13.5,
  },
  drawerCountPill: {
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: radius.pill,
    paddingHorizontal: spacing[2],
    paddingVertical: 2,
  },
  drawerCountPillText: {
    color: '#F4F4F2',
    fontFamily: typography.family.numericBold,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  progressPanel: {
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderColor: 'rgba(255, 255, 255, 0.11)',
    borderRadius: radius.md,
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
    ...typography.textStyles.caption,
    color: '#F4F4F2',
    flex: 1,
    fontFamily: typography.family.sansMedium,
    fontSize: 13.5,
  },
  progressMeta: {
    color: 'rgba(244, 244, 242, 0.62)',
    fontFamily: typography.family.numeric,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  progressTrack: {
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: radius.pill,
    height: 6,
    overflow: 'hidden',
  },
  progressFill: {
    backgroundColor: '#E8E8E4',
    borderRadius: radius.pill,
    height: '100%',
  },
  progressFacts: {
    flexDirection: 'row',
    gap: spacing[1.5],
  },
  progressFactChip: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.09)',
    borderColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    justifyContent: 'center',
    minHeight: 24,
    paddingHorizontal: spacing[1.5],
    paddingVertical: 3,
  },
  progressFact: {
    color: 'rgba(244, 244, 242, 0.78)',
    fontFamily: typography.family.mono,
    fontSize: 10.5,
    fontVariant: ['tabular-nums'],
    textAlign: 'center',
  },
  batchRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  batchCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  batchTitle: {
    ...typography.textStyles.caption,
    color: '#F4F4F2',
    fontFamily: typography.family.sansMedium,
  },
  batchMeta: {
    color: 'rgba(244, 244, 242, 0.56)',
    fontFamily: typography.family.numeric,
    fontSize: 10.5,
    fontVariant: ['tabular-nums'],
  },
  groupEntryList: {
    gap: spacing[2],
  },
  groupEntry: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderColor: 'rgba(255, 255, 255, 0.11)',
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[3],
    padding: spacing[2],
    paddingRight: spacing[3],
  },
  groupEntryCover: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: radius.sm,
    height: 54,
    justifyContent: 'center',
    overflow: 'hidden',
    width: 84,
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
    ...typography.textStyles.caption,
    color: '#F4F4F2',
    fontFamily: typography.family.sansMedium,
    fontSize: 13.5,
  },
  groupEntryMetaRow: {
    alignItems: 'center',
    columnGap: spacing[2],
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: 2,
  },
  groupEntryMeta: {
    ...typography.textStyles.micro,
    color: 'rgba(244, 244, 242, 0.6)',
    lineHeight: 14,
  },
  emptyGroupEntry: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderColor: 'rgba(255, 255, 255, 0.11)',
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[2],
    minHeight: 48,
    paddingHorizontal: spacing[3],
  },
  emptyGroupText: {
    ...typography.textStyles.caption,
    color: '#F4F4F2',
    fontFamily: typography.family.sansMedium,
  },
});
