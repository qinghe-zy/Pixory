import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  FadeIn,
  FadeInDown,
  FadeInRight,
  FadeOut,
  FadeOutDown,
  FadeOutRight,
  runOnJS,
  useReducedMotion,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  imageRepository,
  ipRepository,
  isDatabaseSpaceActive,
  runWithDatabaseSpace,
  tagRepository,
  type GroupRecord,
  type ImageListItem,
  type PixorySpace,
  type TagRecord,
} from '../../database';
import { EntityBadgeStrip } from '../taxonomy';
import { colors, metrics, radius, rhythm, spacing, typography } from '../../design/tokens';
import { subscribeTaxonomyChanged } from '../../taxonomy';
import { ensureAssetDominantColorDetailed } from '../../services/colorExtractionService';
import { subscribeAssetMutations } from '../../services/assetMutationEvents';
import {
  getImagePaletteDetailed,
  resolveHueBucketFromHex,
  softenHexForPlaceholder,
  type PaletteSwatch,
} from '../../services/imagePaletteService';
import { CHROMATIC_HUE_BANDS, type ImageColorHueBucket } from '../../utils/colorSpectrum';
import type {
  PaletteToneVariant,
  SimilarMatchReason,
  VisualSimilarityMode,
} from '../../utils/visualSimilarity';
import { formatFileSize } from '../../utils/formatters';
import { formatImageAssetCode } from '../../utils/imageAssetCode';
import { formatFrameTimecode } from '../../utils/videoJogWheelMath';
import { SecureImage } from '../SecureImage';

interface SimilarDisplayItem {
  item: ImageListItem;
  reason: SimilarMatchReason;
  flipped: boolean;
}

const SIMILARITY_MODES: ReadonlyArray<{ id: VisualSimilarityMode; label: string }> = [
  { id: 'balanced', label: '综合' },
  { id: 'composition', label: '同构图' },
  { id: 'lighting', label: '纯光影' },
  { id: 'palette', label: '同色调' },
];

function getSimilarReasonBadge(reason: SimilarMatchReason, flipped: boolean): string | null {
  if (flipped && (reason === 'structure' || reason === 'balanced')) {
    return '镜像';
  }
  switch (reason) {
    case 'structure':
      return '构图';
    case 'lighting':
      return '光影';
    case 'palette':
      return '同色';
    case 'complementary':
      return '撞色';
    case 'semantic':
      return '同韵';
    default:
      return null;
  }
}

export interface ViewerCurationSheetProps {
  visible: boolean;
  isRouteFocused?: boolean;
  image: ImageListItem | null | undefined;
  space: PixorySpace;
  effectiveLandscape?: boolean;
  isSavingToAlbum?: boolean;
  onClose: () => void;
  onToast: (message: string) => void;
  onCompareImages?: (imageA: ImageListItem, imageB: ImageListItem) => void;
  onOpenSimilarSession: (targetImageId: number, similarIds: number[], label?: string) => void;
  onExploreSimilarInGallery?: (
    seedImage: ImageListItem,
    scope?: 'ip' | 'global',
    options?: {
      similarityMode?: VisualSimilarityMode;
      paletteToneVariant?: PaletteToneVariant;
    },
  ) => void;
  onExploreColorInGallery?: (hueBucket: ImageColorHueBucket, ipId?: number) => void;
  onExploreRecipeInGallery?: (swatches: PaletteSwatch[], ipId?: number) => void;
  onSendToAi?: (image: ImageListItem) => void;
  onSaveToAlbum: (image: ImageListItem) => void;
  onOpenDetail: (imageId: number) => void;
  onOpenSourceVideo?: (videoId: number, timestampMs: number) => void;
  onOpenIp?: (ipId: number) => void;
  onOpenGroup?: (ipId: number, groupId: number) => void;
  onOpenTag?: (tagId: number) => void;
}

const PILL_TOUCH_HIT_SLOP = { top: 8, bottom: 8, left: 2, right: 2 } as const;

interface SimilarTileCardProps {
  entry: SimilarDisplayItem;
  space: PixorySpace;
  onPress: (itemId: number) => void;
  onLongPress?: (item: ImageListItem) => void;
}

const SimilarTileCard = memo(function SimilarTileCard({
  entry,
  space,
  onPress,
  onLongPress,
}: SimilarTileCardProps) {
  const { item, reason, flipped } = entry;
  const uri = item.thumbnailFileUri?.trim() || item.originalFileUri?.trim() || null;
  const bg = softenHexForPlaceholder(item.dominantHex, '#20242C', 0.3);
  const reasonBadge = getSimilarReasonBadge(reason, flipped);
  const handlePress = useCallback(() => {
    onPress(item.id);
  }, [item.id, onPress]);
  const handleLongPress = useCallback(() => {
    if (!onLongPress) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    onLongPress(item);
  }, [item, onLongPress]);

  return (
    <Pressable
      accessibilityLabel={`浏览同频作品 ${item.originalFilename}，长按进入双图灯箱对比`}
      accessibilityRole="button"
      onLongPress={onLongPress ? handleLongPress : undefined}
      onPress={handlePress}
      style={({ pressed }) => [styles.similarTile, { backgroundColor: bg }, pressed && styles.pressed]}
    >
      {uri ? (
        <SecureImage
          contentFit="cover"
          recyclingKey={`curation-sim-${space}-${item.id}`}
          space={space}
          style={styles.similarImage}
          uri={uri}
        />
      ) : null}
      {reasonBadge ? (
        <View pointerEvents="none" style={styles.similarReasonPill}>
          <Text style={styles.similarReasonText}>{reasonBadge}</Text>
        </View>
      ) : null}
    </Pressable>
  );
});

const SKELETON_COUNT = [0, 1, 2, 3, 4] as const;

function getHueBandLabel(bucket: ImageColorHueBucket): string {
  return CHROMATIC_HUE_BANDS.find((band) => band.id === bucket)?.label ?? '同色系';
}

/**
 * Swipe-up deep curation card (adapts to side-drawer in landscape):
 * - Full-screen backdrop closes reliably with zero uncovered middle gap.
 * - Auto-extracted 5-color pigment palette (tap -> copy HEX; long-press or button -> filter color).
 * - Inline horizontal "同频视觉" strip excluding the current seed image, strictly isolated by `space`.
 * - Distinct loading skeletons, empty states, and retryable error states.
 */
export const ViewerCurationSheet = memo(function ViewerCurationSheet({
  visible,
  isRouteFocused = true,
  image,
  space,
  effectiveLandscape = false,
  isSavingToAlbum = false,
  onClose,
  onToast,
  onCompareImages,
  onOpenSimilarSession,
  onExploreSimilarInGallery,
  onExploreColorInGallery,
  onExploreRecipeInGallery,
  onSendToAi,
  onSaveToAlbum,
  onOpenDetail,
  onOpenSourceVideo,
  onOpenIp,
  onOpenGroup,
  onOpenTag,
}: ViewerCurationSheetProps) {
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const [palette, setPalette] = useState<PaletteSwatch[]>([]);
  const [paletteLoading, setPaletteLoading] = useState(false);
  const [paletteError, setPaletteError] = useState(false);
  const [resolvedPaletteKey, setResolvedPaletteKey] = useState<string | null>(null);
  const [recipeMode, setRecipeMode] = useState(false);
  const [selectedRecipeHexes, setSelectedRecipeHexes] = useState<string[]>([]);
  const [similarItems, setSimilarItems] = useState<SimilarDisplayItem[]>([]);
  const [similarLoading, setSimilarLoading] = useState(false);
  const [similarError, setSimilarError] = useState(false);
  const [resolvedSimilarKey, setResolvedSimilarKey] = useState<string | null>(null);
  const [similarScope, setSimilarScope] = useState<'ip' | 'global'>('ip');
  const [similarityMode, setSimilarityMode] = useState<VisualSimilarityMode>('balanced');
  const [paletteToneVariant, setPaletteToneVariant] = useState<PaletteToneVariant>('similar');
  const [paletteRetryNonce, setPaletteRetryNonce] = useState(0);
  const [similarRetryNonce, setSimilarRetryNonce] = useState(0);
  const [entityMeta, setEntityMeta] = useState<{
    ipName: string | null;
    groups: GroupRecord[];
    tags: TagRecord[];
    sourceVideoActive: boolean;
  }>({ ipName: null, groups: [], tags: [], sourceVideoActive: false });

  const imageRef = useRef(image);
  imageRef.current = image;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const enrichedImageRef = useRef<ImageListItem | null>(null);
  const sharedEnrichPromiseRef = useRef<{
    key: string;
    promise: Promise<{ asset: ImageListItem; failed: boolean }>;
  } | null>(null);
  const entityReqSeqRef = useRef(0);
  const paletteReqSeqRef = useRef(0);
  const similarReqSeqRef = useRef(0);

  const imageId = image?.id ?? null;
  const imageIpId = image?.ipId ?? null;
  const imageVisualFeaturesVersion = image?.visualFeaturesVersion ?? null;
  const imageDominantHue = image?.dominantHue ?? null;
  const persistedPaletteJson = image?.paletteJson ?? null;
  const thumbOrOriginalUri =
    image?.thumbnailFileUri?.trim() || image?.originalFileUri?.trim() || null;

  const isPersonalLocked =
    space === 'personal' &&
    typeof isDatabaseSpaceActive === 'function' &&
    !isDatabaseSpaceActive('personal');

  const paletteTargetKey =
    visible && imageId && !isPersonalLocked
      ? `${space}:${imageId}:${paletteRetryNonce}:${persistedPaletteJson ?? ''}:${thumbOrOriginalUri ?? ''}`
      : null;

  const similarTargetKey =
    visible && image && imageId && !isPersonalLocked
      ? `${space}:${imageId}:${imageIpId ?? ''}:${imageVisualFeaturesVersion ?? ''}:${imageDominantHue ?? ''}:${thumbOrOriginalUri ?? ''}:${similarScope}:${similarityMode}:${paletteToneVariant}:${similarRetryNonce}`
      : null;

  const getOrRunEnrichment = useCallback(
    (targetAsset: ImageListItem, cacheKey: string) => {
      const existing = sharedEnrichPromiseRef.current;
      if (existing && existing.key === cacheKey) {
        return existing.promise;
      }
      const nextPromise = ensureAssetDominantColorDetailed(space, targetAsset);
      sharedEnrichPromiseRef.current = { key: cacheKey, promise: nextPromise };
      return nextPromise;
    },
    [space],
  );

  // Reset scope and modes strictly on space switch to preserve Personal space isolation
  useEffect(() => {
    setSimilarScope('ip');
    setSimilarityMode('balanced');
    setPaletteToneVariant('similar');
    setRecipeMode(false);
    setSelectedRecipeHexes([]);
  }, [space]);

  // Reset stale data immediately whenever asset changes, space changes, or sheet closes
  useEffect(() => {
    setPalette([]);
    setPaletteLoading(false);
    setPaletteError(false);
    setResolvedPaletteKey(null);
    setRecipeMode(false);
    setSelectedRecipeHexes([]);
    setSimilarItems([]);
    setSimilarLoading(false);
    setSimilarError(false);
    setResolvedSimilarKey(null);
    setEntityMeta({ ipName: null, groups: [], tags: [], sourceVideoActive: false });
    enrichedImageRef.current = null;
    sharedEnrichPromiseRef.current = null;
  }, [imageId, space, visible]);

  // Keep similar strip consistent if child routes delete items before user navigates back
  useEffect(() => {
    if (!visible) {
      return undefined;
    }
    return subscribeAssetMutations(space, (event) => {
      if (event.type === 'deleted') {
        setSimilarItems((prev) => prev.filter((entry) => entry.item.id !== event.imageId));
      }
    });
  }, [space, visible]);

  // Load full IP / multi-group / tag entities + source video liveness for clickable navigation badges
  const sourceVideoAssetId = image?.sourceVideoAssetId ?? null;
  useEffect(() => {
    if (!visible || !imageId || imageIpId == null || isPersonalLocked) {
      setEntityMeta({ ipName: null, groups: [], tags: [], sourceVideoActive: false });
      return undefined;
    }
    let active = true;
    const loadEntityMeta = () => {
      const reqId = (entityReqSeqRef.current += 1);
      void runWithDatabaseSpace(space, async (db) => {
        const [ipRecord, imageGroups, imageTags, activeSourceVideo] = await Promise.all([
          ipRepository.findById(db, imageIpId),
          imageRepository.findGroupsByImageId(db, imageId),
          tagRepository.findByImageId(db, imageId),
          sourceVideoAssetId != null
            ? imageRepository
                .findDetailById(db, sourceVideoAssetId, { mediaType: 'video' })
                .catch(() => null)
            : Promise.resolve(null),
        ]);
        return {
          ipName: ipRecord?.name ?? null,
          groups: imageGroups,
          tags: imageTags,
          sourceVideoActive: Boolean(activeSourceVideo && !activeSourceVideo.deletedAt),
        };
      })
        .then((next) => {
          if (active && reqId === entityReqSeqRef.current) {
            setEntityMeta(next);
          }
        })
        .catch(() => {});
    };
    loadEntityMeta();
    const unsubscribe = subscribeTaxonomyChanged(space, () => {
      loadEntityMeta();
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [imageId, imageIpId, isPersonalLocked, sourceVideoAssetId, space, visible]);

  // Extract 5-color pigment palette (shares uncached native extraction with similar query to avoid double decode)
  useEffect(() => {
    if (!visible || !imageId || isPersonalLocked || !paletteTargetKey) {
      setPaletteLoading(false);
      return undefined;
    }
    let active = true;
    const reqId = (paletteReqSeqRef.current += 1);
    setPaletteLoading(true);
    setPaletteError(false);

    void (async () => {
      try {
        let effectivePaletteJson = persistedPaletteJson;
        if (!effectivePaletteJson && imageRef.current) {
          const enrichKey = `${space}:${imageId}:${imageVisualFeaturesVersion ?? ''}:${imageDominantHue ?? ''}:${thumbOrOriginalUri ?? ''}:${paletteRetryNonce}:${similarRetryNonce}`;
          const enrichOutcome = await getOrRunEnrichment(imageRef.current, enrichKey);
          if (!active || reqId !== paletteReqSeqRef.current) {
            return;
          }
          enrichedImageRef.current = enrichOutcome.asset;
          effectivePaletteJson = enrichOutcome.asset.paletteJson ?? null;
        }
        const outcome = await getImagePaletteDetailed({
          imageId,
          uri: thumbOrOriginalUri,
          space,
          maxColors: 5,
          persistedPaletteJson: effectivePaletteJson,
        });
        if (!active || reqId !== paletteReqSeqRef.current) {
          return;
        }
        if (outcome.status === 'error') {
          setPalette([]);
          setPaletteError(true);
        } else {
          setPalette(outcome.swatches);
          setPaletteError(false);
        }
        setResolvedPaletteKey(paletteTargetKey);
      } catch {
        if (active && reqId === paletteReqSeqRef.current) {
          setPalette([]);
          setPaletteError(true);
          setResolvedPaletteKey(paletteTargetKey);
        }
      } finally {
        if (active && reqId === paletteReqSeqRef.current) {
          setPaletteLoading(false);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [
    getOrRunEnrichment,
    imageDominantHue,
    imageId,
    imageVisualFeaturesVersion,
    isPersonalLocked,
    paletteRetryNonce,
    paletteTargetKey,
    persistedPaletteJson,
    similarRetryNonce,
    space,
    thumbOrOriginalUri,
    visible,
  ]);

  // Query space-isolated similar artworks (excluding self)
  useEffect(() => {
    const currentImage = imageRef.current;
    if (!visible || !imageId || !currentImage || isPersonalLocked || !similarTargetKey) {
      setSimilarLoading(false);
      return undefined;
    }
    let active = true;
    const reqId = (similarReqSeqRef.current += 1);
    setSimilarLoading(true);
    setSimilarError(false);

    void (async () => {
      try {
        const enrichKey = `${space}:${imageId}:${imageVisualFeaturesVersion ?? ''}:${imageDominantHue ?? ''}:${thumbOrOriginalUri ?? ''}:${paletteRetryNonce}:${similarRetryNonce}`;
        const { asset: enriched } = await getOrRunEnrichment(currentImage, enrichKey);
        if (!active || reqId !== similarReqSeqRef.current) return;
        enrichedImageRef.current = enriched;
        const matches = await runWithDatabaseSpace(space, (db) =>
          imageRepository.findVisuallySimilarMatches(
            db,
            enriched,
            {
              ...(similarScope === 'ip' ? { ipId: enriched.ipId } : {}),
              mediaType: 'image',
              similarityMode,
              paletteToneVariant,
            },
            24,
          ),
        );
        if (!active || reqId !== similarReqSeqRef.current) return;
        const neighborMatches = matches.filter((m) => m.id !== imageId);
        if (neighborMatches.length === 0) {
          setSimilarItems([]);
          setResolvedSimilarKey(similarTargetKey);
          return;
        }
        const neighborIds = neighborMatches.map((m) => m.id);
        const rows = await runWithDatabaseSpace(space, (db) =>
          imageRepository.findByIds(db, neighborIds, { mediaType: 'image' }),
        );
        if (!active || reqId !== similarReqSeqRef.current) return;
        const rowById = new Map(rows.map((r) => [r.id, r]));
        const ordered: SimilarDisplayItem[] = [];
        for (const match of neighborMatches) {
          const item = rowById.get(match.id);
          if (item) {
            ordered.push({ item, reason: match.reason, flipped: match.flipped });
          }
        }
        setSimilarItems(ordered);
        setResolvedSimilarKey(similarTargetKey);
      } catch {
        if (active && reqId === similarReqSeqRef.current) {
          setSimilarItems([]);
          setSimilarError(true);
          setResolvedSimilarKey(similarTargetKey);
        }
      } finally {
        if (active && reqId === similarReqSeqRef.current) {
          setSimilarLoading(false);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [
    getOrRunEnrichment,
    imageDominantHue,
    imageId,
    imageIpId,
    imageVisualFeaturesVersion,
    isPersonalLocked,
    paletteRetryNonce,
    paletteToneVariant,
    similarRetryNonce,
    similarScope,
    similarityMode,
    similarTargetKey,
    space,
    thumbOrOriginalUri,
    visible,
  ]);

  const handleCopyHex = useCallback(
    (swatch: PaletteSwatch) => {
      void Haptics.selectionAsync().catch(() => {});
      void Clipboard.setStringAsync(swatch.hex)
        .then(() => {
          onToast(`已复制色值 ${swatch.hex}`);
        })
        .catch(() => {
          onToast('复制色值失败');
        });
    },
    [onToast],
  );

  const handleFilterBySwatch = useCallback(
    (swatch: PaletteSwatch) => {
      if (!onExploreColorInGallery) {
        return;
      }
      const targetIpId = similarScope === 'global' ? undefined : imageRef.current?.ipId;
      if (similarScope === 'ip' && targetIpId == null) {
        onToast('当前素材不支持按色系筛选');
        return;
      }
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      const bucket = swatch.hueBucket ?? resolveHueBucketFromHex(swatch.hex);
      const bandLabel = getHueBandLabel(bucket);
      onToast(
        similarScope === 'global'
          ? `已按「${bandLabel}」筛选全库同色作品`
          : `已按「${bandLabel}」筛选同色作品`,
      );
      onExploreColorInGallery(bucket, targetIpId);
    },
    [onExploreColorInGallery, onToast, similarScope],
  );

  const handleToggleRecipeMode = useCallback(() => {
    if (recipeMode) {
      setSelectedRecipeHexes([]);
    }
    setRecipeMode(!recipeMode);
  }, [recipeMode]);

  const handleToggleRecipeSwatch = useCallback(
    (hex: string) => {
      void Haptics.selectionAsync().catch(() => {});
      const isSelected = selectedRecipeHexes.includes(hex);
      if (isSelected) {
        setSelectedRecipeHexes((prev) => prev.filter((item) => item !== hex));
        return;
      }
      if (selectedRecipeHexes.length >= 2) {
        onToast('配方最多可选 2 色，已替换最早色块');
      }
      setSelectedRecipeHexes((prev) => {
        if (prev.includes(hex)) {
          return prev;
        }
        if (prev.length >= 2) {
          return [prev[1], hex];
        }
        return [...prev, hex];
      });
    },
    [onToast, selectedRecipeHexes],
  );

  const selectedRecipeSwatches = useMemo(
    () => palette.filter((swatch) => selectedRecipeHexes.includes(swatch.hex)),
    [palette, selectedRecipeHexes],
  );

  const handleExploreRecipe = useCallback(() => {
    if (!onExploreRecipeInGallery || selectedRecipeSwatches.length === 0) {
      return;
    }
    const targetIpId = similarScope === 'global' ? undefined : imageRef.current?.ipId;
    if (similarScope === 'ip' && targetIpId == null) {
      onToast('当前素材不支持按配方找图');
      return;
    }
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    onExploreRecipeInGallery(selectedRecipeSwatches, targetIpId);
  }, [onExploreRecipeInGallery, onToast, selectedRecipeSwatches, similarScope]);

  const notifyCloseJS = useCallback(() => {
    onCloseRef.current();
  }, []);

  const handleSwipeDownDismiss = useMemo(
    () =>
      Gesture.Pan()
        .enabled(visible && isRouteFocused && !effectiveLandscape)
        .activeOffsetY([14, 999])
        .failOffsetX([-20, 20])
        .onEnd((e) => {
          'worklet';
          if (e.translationY > 44 || e.velocityY > 480) {
            runOnJS(notifyCloseJS)();
          }
        }),
    [effectiveLandscape, isRouteFocused, notifyCloseJS, visible],
  );

  const similarIdsList = useMemo(() => similarItems.map((entry) => entry.item.id), [similarItems]);

  const activeModeLabel = useMemo(
    () =>
      similarityMode === 'palette' && paletteToneVariant === 'complementary'
        ? '撞色呼应'
        : SIMILARITY_MODES.find((m) => m.id === similarityMode)?.label ?? '同频视觉',
    [paletteToneVariant, similarityMode],
  );

  const handlePressSimilarItem = useCallback(
    (targetItemId: number) => {
      onOpenSimilarSession(
        targetItemId,
        similarIdsList,
        similarScope === 'global' ? `全库${activeModeLabel}` : activeModeLabel,
      );
    },
    [activeModeLabel, onOpenSimilarSession, similarIdsList, similarScope],
  );

  const handleLongPressSimilarItem = useCallback(
    (target: ImageListItem) => {
      const current = enrichedImageRef.current ?? imageRef.current;
      if (!current || !onCompareImages || target.mediaType === 'video' || current.mediaType === 'video') {
        return;
      }
      onClose();
      onCompareImages(current, target);
    },
    [onClose, onCompareImages],
  );

  const renderSimilarItem = useCallback(
    ({ item: entry }: { item: SimilarDisplayItem }) => (
      <SimilarTileCard
        entry={entry}
        onLongPress={onCompareImages ? handleLongPressSimilarItem : undefined}
        onPress={handlePressSimilarItem}
        space={space}
      />
    ),
    [handleLongPressSimilarItem, handlePressSimilarItem, onCompareImages, space],
  );

  const similarKeyExtractor = useCallback((entry: SimilarDisplayItem) => `similar-${entry.item.id}`, []);

  const fallbackTagList = useMemo(
    () =>
      Array.isArray(image?.tagNames)
        ? image.tagNames.map((t) => t.trim()).filter(Boolean).slice(0, 6)
        : [],
    [image?.tagNames],
  );

  const badgeGroups = useMemo(() => {
    if (entityMeta.groups.length > 0) {
      return entityMeta.groups.map((g) => ({
        id: g.id,
        ipId: g.ipId,
        name: g.name,
        type: g.type,
      }));
    }
    if (image?.groupId != null && image.groupName) {
      return [{ id: image.groupId, ipId: image.ipId, name: image.groupName }];
    }
    return [];
  }, [entityMeta.groups, image?.groupId, image?.groupName, image?.ipId]);

  const badgeIp = useMemo(
    () => (entityMeta.ipName && imageIpId != null ? { id: imageIpId, name: entityMeta.ipName } : null),
    [entityMeta.ipName, imageIpId],
  );

  const badgeTags = useMemo(
    () =>
      entityMeta.tags.length > 0
        ? entityMeta.tags.map((t) => ({ id: t.id, name: t.name }))
        : fallbackTagList.map((name) => ({ name })),
    [entityMeta.tags, fallbackTagList],
  );

  const handlePressBadgeGroup = useMemo(
    () =>
      onOpenGroup
        ? (groupId: number, targetIpId?: number) => {
            const resolvedIpId = targetIpId ?? imageRef.current?.ipId;
            if (resolvedIpId != null) {
              onOpenGroup(resolvedIpId, groupId);
            }
          }
        : undefined,
    [onOpenGroup],
  );

  const handlePressBadgeIp = useMemo(
    () =>
      onOpenIp
        ? (targetIpId: number) => {
            onOpenIp(targetIpId);
          }
        : undefined,
    [onOpenIp],
  );

  const handlePressBadgeTag = useMemo(
    () =>
      onOpenTag && entityMeta.tags.length > 0
        ? (tag: { id?: number; name: string }) => {
            if (tag.id != null) {
              onOpenTag(tag.id);
            }
          }
        : undefined,
    [entityMeta.tags.length, onOpenTag],
  );

  if (!visible) {
    return null;
  }

  const isPaletteLoadingView =
    Boolean(paletteTargetKey) &&
    (paletteLoading || (resolvedPaletteKey !== paletteTargetKey && !paletteError));
  const isSimilarLoadingView =
    Boolean(similarTargetKey) &&
    (similarLoading || (resolvedSimilarKey !== similarTargetKey && !similarError));
  const recipeScopeLabel = similarScope === 'global' ? '全库' : '本 IP';
  const recipeActionLabel = `按所选 ${selectedRecipeSwatches.length} 色${recipeScopeLabel}找图`;

  const sizeLabel =
    image?.fileSize && image.fileSize > 0 ? formatFileSize(image.fileSize) : null;
  const assetCode = image ? formatImageAssetCode(image) : '';
  const primarySwatch = palette[0] ?? null;

  const sheetEntering = reducedMotion
    ? undefined
    : effectiveLandscape
      ? FadeInRight.duration(180)
      : FadeInDown.duration(180);
  const sheetExiting = reducedMotion
    ? undefined
    : effectiveLandscape
      ? FadeOutRight.duration(140)
      : FadeOutDown.duration(140);

  return (
    <View
      accessibilityElementsHidden={!isRouteFocused}
      importantForAccessibility={isRouteFocused ? 'auto' : 'no-hide-descendants'}
      pointerEvents={isRouteFocused ? 'auto' : 'none'}
      style={[styles.overlayRoot, effectiveLandscape && styles.overlayRootLandscape]}
    >
      <Animated.View
        entering={reducedMotion ? undefined : FadeIn.duration(140)}
        exiting={reducedMotion ? undefined : FadeOut.duration(120)}
        style={styles.backdropWrap}
      >
        <Pressable
          accessibilityLabel="收起策展信息卡"
          accessibilityRole="button"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>

      <Animated.View
        entering={sheetEntering}
        exiting={sheetExiting}
        style={[
          styles.sheet,
          effectiveLandscape ? styles.sheetLandscape : styles.sheetPortrait,
          {
            paddingBottom: Math.max(insets.bottom + spacing[3], spacing[5]),
            paddingLeft: effectiveLandscape ? spacing[4] : Math.max(spacing[4], insets.left + spacing[3]),
            paddingRight: Math.max(spacing[4], insets.right + spacing[3]),
            paddingTop: effectiveLandscape ? Math.max(spacing[3], insets.top + spacing[2]) : 0,
          },
        ]}
      >
        {effectiveLandscape ? (
          <View style={styles.landscapeHeaderRow}>
            <Text style={styles.landscapeHeaderTitle}>作品信息与色板</Text>
            <Pressable
              accessibilityLabel="收起策展信息卡"
              accessibilityRole="button"
              hitSlop={10}
              onPress={onClose}
              style={({ pressed }) => [styles.landscapeCloseBtn, pressed && styles.pressed]}
            >
              <Ionicons color="rgba(255,255,255,0.82)" name="close" size={18} />
            </Pressable>
          </View>
        ) : (
          <GestureDetector gesture={handleSwipeDownDismiss}>
            <View collapsable={false}>
              <Pressable
                accessibilityLabel="收起策展信息卡"
                accessibilityRole="button"
                hitSlop={{ top: 8, bottom: 8, left: 32, right: 32 }}
                onPress={onClose}
                style={styles.handleHitArea}
              >
                <View style={styles.handleBar} />
              </Pressable>
            </View>
          </GestureDetector>
        )}

        {!image ? (
          <View style={styles.emptyLoadWrap}>
            <ActivityIndicator color="rgba(255,255,255,0.72)" size="small" />
            <Text style={styles.mutedText}>正在加载作品信息…</Text>
          </View>
        ) : (
          <ScrollView
            bounces={false}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            {/* 1. 5-Color Pigment Palette */}
            <View style={styles.section}>
              <View style={styles.sectionHeader}>
                <View style={styles.sectionHeaderLeft}>
                  <Text style={styles.sectionTitle}>主色调色板</Text>
                  {palette.length >= 2 && onExploreRecipeInGallery ? (
                    <Pressable
                      accessibilityLabel="切换多色配方模式"
                      accessibilityRole="button"
                      accessibilityState={{ selected: recipeMode }}
                      hitSlop={10}
                      onPress={handleToggleRecipeMode}
                      style={[
                        styles.recipeTogglePill,
                        recipeMode && styles.recipeTogglePillActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.recipeToggleText,
                          recipeMode && styles.recipeToggleTextActive,
                        ]}
                      >
                        {recipeMode ? '退出配方' : '配方'}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
                {!recipeMode && primarySwatch && onExploreColorInGallery ? (
                  <Pressable
                    accessibilityLabel="按主色筛选同色作品"
                    accessibilityRole="button"
                    hitSlop={12}
                    onPress={() => handleFilterBySwatch(primarySwatch)}
                    style={({ pressed }) => [styles.linkBtn, pressed && styles.pressed]}
                  >
                    <Ionicons color="rgba(255,255,255,0.82)" name="color-palette-outline" size={13} />
                    <Text style={styles.linkBtnText}>
                      {similarScope === 'global' ? '全库同色' : '同色作品'}
                    </Text>
                  </Pressable>
                ) : !recipeMode ? (
                  <Text style={styles.sectionHint}>点按复制 · 长按找同色</Text>
                ) : null}
              </View>

              {isPaletteLoadingView ? (
                <View style={styles.paletteRow}>
                  {SKELETON_COUNT.map((idx) => (
                    <View key={idx} style={[styles.swatchCard, styles.swatchSkeleton]} />
                  ))}
                </View>
              ) : paletteError ? (
                <Pressable
                  accessibilityLabel="重试提取色板"
                  accessibilityRole="button"
                  onPress={() => setPaletteRetryNonce((n) => n + 1)}
                  style={({ pressed }) => [styles.inlineRetryRow, pressed && styles.pressed]}
                >
                  <Ionicons color="rgba(255,255,255,0.76)" name="refresh-outline" size={14} />
                  <Text style={styles.mutedText}>色板提取失败，点击重试</Text>
                </Pressable>
              ) : palette.length > 0 ? (
                <>
                  <View style={styles.paletteRow}>
                    {palette.map((swatch) => {
                      const isRecipeSelected = recipeMode && selectedRecipeHexes.includes(swatch.hex);
                      const weightPct = Math.max(1, Math.round((swatch.weight ?? 0) * 100));
                      return (
                        <Pressable
                          key={swatch.hex}
                          accessibilityLabel={
                            recipeMode
                              ? `选择配方色值 ${swatch.hex}`
                              : `复制色值 ${swatch.hex}，长按筛选同色系作品`
                          }
                          accessibilityRole="button"
                          accessibilityState={recipeMode ? { selected: isRecipeSelected } : undefined}
                          onLongPress={recipeMode ? undefined : () => handleFilterBySwatch(swatch)}
                          onPress={() =>
                            recipeMode ? handleToggleRecipeSwatch(swatch.hex) : handleCopyHex(swatch)
                          }
                          style={({ pressed }) => [
                            styles.swatchCard,
                            isRecipeSelected && styles.swatchCardSelected,
                            pressed && styles.pressed,
                          ]}
                        >
                          <View style={[styles.swatchChip, { backgroundColor: swatch.hex }]}>
                            {isRecipeSelected ? (
                              <View style={styles.swatchSelectedBadge}>
                                <Ionicons color={colors.text.inverse} name="checkmark" size={10} />
                              </View>
                            ) : null}
                          </View>
                          <Text
                            adjustsFontSizeToFit
                            minimumFontScale={0.82}
                            numberOfLines={1}
                            style={styles.swatchHex}
                          >
                            {swatch.hex}
                          </Text>
                          <Text style={styles.swatchWeight}>{`${weightPct}%`}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  {recipeMode ? (
                    selectedRecipeSwatches.length > 0 ? (
                      <Pressable
                        accessibilityLabel={recipeActionLabel}
                        accessibilityRole="button"
                        hitSlop={6}
                        onPress={handleExploreRecipe}
                        style={({ pressed }) => [styles.recipeSearchBtn, pressed && styles.pressed]}
                      >
                        <View style={styles.recipeDotsRow}>
                          {selectedRecipeSwatches.map((swatch) => (
                            <View
                              key={swatch.hex}
                              style={[styles.recipeMiniDot, { backgroundColor: swatch.hex }]}
                            />
                          ))}
                        </View>
                        <Text style={styles.recipeSearchBtnText}>{recipeActionLabel}</Text>
                        <Ionicons color={colors.text.inverse} name="chevron-forward" size={14} />
                      </Pressable>
                    ) : (
                      <Text style={styles.paletteCaption}>点选 1–2 个色块组成多色配方，在画廊精确匹配</Text>
                    )
                  ) : (
                    <Text style={styles.paletteCaption}>点按色块复制 HEX · 长按任意色块筛选同色</Text>
                  )}
                </>
              ) : isPersonalLocked ? (
                <Text style={styles.mutedText}>私人空间已锁定，解锁后查看色板</Text>
              ) : (
                <Text style={styles.mutedText}>暂未提取到有效色板</Text>
              )}
            </View>

            {/* 2. Similar Visual Strip (Space-Isolated, Excludes Self) */}
            <View style={styles.section}>
              <View style={styles.sectionHeader}>
                <View style={styles.sectionHeaderLeft}>
                  <Text style={styles.sectionTitle}>找同频 · 相似氛围</Text>
                  <View style={styles.scopeToggleGroup}>
                    <Pressable
                      accessibilityLabel="仅本 IP 找同频"
                      accessibilityRole="button"
                      accessibilityState={{ selected: similarScope === 'ip' }}
                      hitSlop={PILL_TOUCH_HIT_SLOP}
                      onPress={() => setSimilarScope('ip')}
                      style={[
                        styles.scopeTogglePill,
                        similarScope === 'ip' && styles.scopeTogglePillActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.scopeToggleText,
                          similarScope === 'ip' && styles.scopeToggleTextActive,
                        ]}
                      >
                        仅本 IP
                      </Text>
                    </Pressable>
                    <Pressable
                      accessibilityLabel="全库跨 IP 找同频"
                      accessibilityRole="button"
                      accessibilityState={{ selected: similarScope === 'global' }}
                      hitSlop={PILL_TOUCH_HIT_SLOP}
                      onPress={() => setSimilarScope('global')}
                      style={[
                        styles.scopeTogglePill,
                        similarScope === 'global' && styles.scopeTogglePillActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.scopeToggleText,
                          similarScope === 'global' && styles.scopeToggleTextActive,
                        ]}
                      >
                        全库跨 IP
                      </Text>
                    </Pressable>
                  </View>
                </View>
                {onExploreSimilarInGallery && !isSimilarLoadingView && similarItems.length > 0 ? (
                  <Pressable
                    accessibilityLabel="在画廊查看全部同频作品"
                    accessibilityRole="button"
                    hitSlop={14}
                    onPress={() => {
                      const seed = enrichedImageRef.current ?? image;
                      onExploreSimilarInGallery(seed, similarScope, {
                        similarityMode,
                        paletteToneVariant,
                      });
                    }}
                    style={({ pressed }) => [styles.linkBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.linkBtnText}>在画廊查看全部</Text>
                    <Ionicons color="rgba(255,255,255,0.78)" name="chevron-forward" size={13} />
                  </Pressable>
                ) : null}
              </View>

              <ScrollView
                contentContainerStyle={styles.modeRow}
                horizontal
                showsHorizontalScrollIndicator={false}
              >
                {SIMILARITY_MODES.map((option) => {
                  const selected = similarityMode === option.id;
                  return (
                    <Pressable
                      key={option.id}
                      accessibilityLabel={`切换同频模式为${option.label}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      hitSlop={PILL_TOUCH_HIT_SLOP}
                      onPress={() => setSimilarityMode(option.id)}
                      style={[styles.modePill, selected && styles.modePillActive]}
                    >
                      <Text style={[styles.modePillText, selected && styles.modePillTextActive]}>
                        {option.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              {similarityMode === 'palette' ? (
                <View style={styles.toneSubRow}>
                  <Text style={styles.toneSubLabel}>色彩关系</Text>
                  <View style={styles.scopeToggleGroup}>
                    <Pressable
                      accessibilityLabel="同色调找相似色彩"
                      accessibilityRole="button"
                      accessibilityState={{ selected: paletteToneVariant === 'similar' }}
                      hitSlop={PILL_TOUCH_HIT_SLOP}
                      onPress={() => setPaletteToneVariant('similar')}
                      style={[
                        styles.scopeTogglePill,
                        paletteToneVariant === 'similar' && styles.scopeTogglePillActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.scopeToggleText,
                          paletteToneVariant === 'similar' && styles.scopeToggleTextActive,
                        ]}
                      >
                        同色
                      </Text>
                    </Pressable>
                    <Pressable
                      accessibilityLabel="同色调找对比撞色"
                      accessibilityRole="button"
                      accessibilityState={{ selected: paletteToneVariant === 'complementary' }}
                      hitSlop={PILL_TOUCH_HIT_SLOP}
                      onPress={() => setPaletteToneVariant('complementary')}
                      style={[
                        styles.scopeTogglePill,
                        paletteToneVariant === 'complementary' && styles.scopeTogglePillActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.scopeToggleText,
                          paletteToneVariant === 'complementary' && styles.scopeToggleTextActive,
                        ]}
                      >
                        撞色
                      </Text>
                    </Pressable>
                  </View>
                </View>
              ) : null}

              {isSimilarLoadingView ? (
                <View style={styles.similarSkeletonRow}>
                  {SKELETON_COUNT.map((idx) => (
                    <View key={idx} style={[styles.similarTile, styles.similarTileSkeleton]} />
                  ))}
                </View>
              ) : similarError ? (
                <Pressable
                  accessibilityLabel="重试匹配同频作品"
                  accessibilityRole="button"
                  onPress={() => setSimilarRetryNonce((n) => n + 1)}
                  style={({ pressed }) => [styles.inlineRetryRow, pressed && styles.pressed]}
                >
                  <Ionicons color="rgba(255,255,255,0.76)" name="refresh-outline" size={14} />
                  <Text style={styles.mutedText}>同频检索失败，点击重试</Text>
                </Pressable>
              ) : similarItems.length > 0 ? (
                <FlatList
                  contentContainerStyle={styles.similarList}
                  data={similarItems}
                  horizontal
                  keyExtractor={similarKeyExtractor}
                  renderItem={renderSimilarItem}
                  showsHorizontalScrollIndicator={false}
                />
              ) : isPersonalLocked ? (
                <Text style={styles.mutedText}>私人空间已锁定，解锁后查看同频作品</Text>
              ) : (
                <View style={styles.similarEmptyWrap}>
                  <Text style={styles.mutedText}>
                    {similarScope === 'global'
                      ? '当前空间全库暂无高度同频的其他作品'
                      : '当前 IP 下暂无高度同频的其他作品'}
                  </Text>
                  {similarScope === 'ip' || similarityMode !== 'balanced' ? (
                    <View style={styles.emptyRecoveryRow}>
                      {similarScope === 'ip' ? (
                        <Pressable
                          accessibilityLabel="尝试全库跨 IP 查找同频作品"
                          accessibilityRole="button"
                          hitSlop={PILL_TOUCH_HIT_SLOP}
                          onPress={() => setSimilarScope('global')}
                          style={({ pressed }) => [styles.emptyRecoveryBtn, pressed && styles.pressed]}
                        >
                          <Text style={styles.emptyRecoveryBtnText}>试试全库跨 IP</Text>
                        </Pressable>
                      ) : null}
                      {similarityMode !== 'balanced' ? (
                        <Pressable
                          accessibilityLabel="切回综合同频模式"
                          accessibilityRole="button"
                          hitSlop={PILL_TOUCH_HIT_SLOP}
                          onPress={() => setSimilarityMode('balanced')}
                          style={({ pressed }) => [styles.emptyRecoveryBtn, pressed && styles.pressed]}
                        >
                          <Text style={styles.emptyRecoveryBtnText}>切回综合模式</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              )}
            </View>

            {/* 3. Curated Archive Metadata */}
            <View style={styles.metaCard}>
              <View style={styles.metaTopRow}>
                <Text numberOfLines={1} style={styles.filename}>
                  {image.originalFilename}
                </Text>
                {assetCode ? (
                  <Text numberOfLines={1} style={styles.assetCode}>
                    {assetCode}
                  </Text>
                ) : null}
              </View>
              <View style={styles.metaChipsRow}>
                {image.width > 0 && image.height > 0 ? (
                  <Text style={styles.metaSpec}>{`${image.width}×${image.height}`}</Text>
                ) : null}
                {sizeLabel ? <Text style={styles.metaSpec}>{sizeLabel}</Text> : null}
              </View>
              <EntityBadgeStrip
                groups={badgeGroups}
                ip={badgeIp}
                onPressGroup={handlePressBadgeGroup}
                onPressIp={handlePressBadgeIp}
                onPressTag={handlePressBadgeTag}
                tags={badgeTags}
                theme="dark"
              />
              {image.note?.trim() ? (
                <Text numberOfLines={3} style={styles.noteText}>
                  {image.note.trim()}
                </Text>
              ) : null}
            </View>

            {image.sourceVideoAssetId && entityMeta.sourceVideoActive && onOpenSourceVideo ? (
              <Pressable
                accessibilityLabel="跳回源视频对应时间点"
                accessibilityRole="button"
                onPress={() => {
                  onClose();
                  onOpenSourceVideo(
                    image.sourceVideoAssetId!,
                    image.sourceVideoTimestampMs ?? 0,
                  );
                }}
                style={({ pressed }) => [styles.sourceVideoJumpPill, pressed && styles.pressed]}
              >
                <Ionicons color="#F5B841" name="film-outline" size={14} />
                <Text numberOfLines={1} style={styles.sourceVideoJumpText}>
                  {`源自视频 · ${formatFrameTimecode(image.sourceVideoTimestampMs ?? 0)} 跳回原片`}
                </Text>
                <Ionicons color="rgba(255,255,255,0.58)" name="arrow-forward" size={13} />
              </Pressable>
            ) : null}

            {/* 4. Compact Action Row */}
            <View style={styles.quickActions}>
              {onSendToAi ? (
                <Pressable
                  accessibilityLabel="发送给 AI"
                  accessibilityRole="button"
                  onPress={() => {
                    onSendToAi(image);
                  }}
                  style={({ pressed }) => [styles.quickBtn, pressed && styles.pressed]}
                >
                  <Ionicons color={colors.text.inverse} name="chatbubble-ellipses-outline" size={16} />
                  <Text style={styles.quickBtnText}>发给 AI</Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityLabel="保存到系统相册"
                accessibilityRole="button"
                accessibilityState={{ busy: isSavingToAlbum, disabled: isSavingToAlbum }}
                disabled={isSavingToAlbum}
                onPress={() => onSaveToAlbum(image)}
                style={({ pressed }) => [
                  styles.quickBtn,
                  isSavingToAlbum && styles.quickBtnDisabled,
                  pressed && styles.pressed,
                ]}
              >
                {isSavingToAlbum ? (
                  <ActivityIndicator color={colors.text.inverse} size="small" />
                ) : (
                  <Ionicons color={colors.text.inverse} name="download-outline" size={16} />
                )}
                <Text style={styles.quickBtnText}>{isSavingToAlbum ? '保存中…' : '存相册'}</Text>
              </Pressable>
              <Pressable
                accessibilityLabel="查看完整素材详情"
                accessibilityRole="button"
                onPress={() => {
                  onOpenDetail(image.id);
                }}
                style={({ pressed }) => [styles.quickBtn, pressed && styles.pressed]}
              >
                <Ionicons color={colors.text.inverse} name="information-circle-outline" size={16} />
                <Text style={styles.quickBtnText}>完整详情</Text>
              </Pressable>
            </View>
          </ScrollView>
        )}
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  overlayRoot: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'flex-end',
    zIndex: 15,
  },
  overlayRootLandscape: {
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  backdropWrap: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.34)',
  },
  sheet: {
    backgroundColor: 'rgba(16, 18, 23, 0.96)',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: StyleSheet.hairlineWidth,
  },
  sheetPortrait: {
    borderBottomWidth: 0,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    maxHeight: '60%',
    width: '100%',
  },
  sheetLandscape: {
    borderBottomLeftRadius: radius.xl,
    borderRightWidth: 0,
    borderTopLeftRadius: radius.xl,
    maxHeight: '94%',
    maxWidth: '56%',
    width: 380,
  },
  handleHitArea: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 36,
  },
  landscapeHeaderRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: spacing[3],
  },
  landscapeHeaderTitle: {
    ...typography.textStyles.body,
    color: colors.text.inverse,
    fontFamily: typography.family.base,
    fontWeight: '600',
  },
  landscapeCloseBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: radius.pill,
    height: 32,
    justifyContent: 'center',
    width: 32,
  },
  handleBar: {
    backgroundColor: 'rgba(255, 255, 255, 0.3)',
    borderRadius: radius.pill,
    height: 4,
    width: 38,
  },
  emptyLoadWrap: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    justifyContent: 'center',
    paddingVertical: spacing[6],
  },
  scrollContent: {
    gap: rhythm.entryCardGap,
    paddingBottom: spacing[2],
  },
  section: {
    gap: spacing[2],
  },
  sectionHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[2],
    justifyContent: 'space-between',
  },
  sectionHeaderLeft: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[2],
  },
  scopeToggleGroup: {
    alignItems: 'center',
    // Darkroom translucent pill surface tokens over dark blurred sheet
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[1],
    padding: 2,
  },
  scopeTogglePill: {
    borderRadius: radius.pill,
    justifyContent: 'center',
    minHeight: 28, // Expanded vertically to >= 44dp via PILL_TOUCH_HIT_SLOP
    paddingHorizontal: spacing[2],
    paddingVertical: 3,
  },
  scopeTogglePillActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
  },
  scopeToggleText: {
    ...typography.textStyles.micro,
    color: 'rgba(255, 255, 255, 0.66)',
  },
  scopeToggleTextActive: {
    color: colors.text.inverse,
    fontWeight: '700',
  },
  sectionTitle: {
    ...typography.textStyles.caption,
    color: colors.text.inverse,
    fontFamily: typography.family.base,
    fontWeight: '600',
  },
  sectionHint: {
    ...typography.textStyles.micro,
    color: 'rgba(255, 255, 255, 0.66)',
  },
  paletteCaption: {
    ...typography.textStyles.micro,
    color: 'rgba(255, 255, 255, 0.62)',
  },
  paletteRow: {
    flexDirection: 'row',
    gap: spacing[2],
  },
  swatchCard: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    gap: spacing[1],
    minHeight: 68,
    paddingHorizontal: spacing[1],
    paddingVertical: spacing[1.5],
  },
  swatchCardSelected: {
    backgroundColor: colors.overlay.selectedGold,
    borderColor: colors.text.gold,
    borderWidth: 1,
  },
  swatchSkeleton: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    height: 68,
  },
  swatchChip: {
    alignItems: 'flex-end',
    borderColor: 'rgba(255, 255, 255, 0.2)',
    borderRadius: radius.xs,
    borderWidth: StyleSheet.hairlineWidth,
    height: 30,
    padding: 3,
    width: '100%',
  },
  swatchSelectedBadge: {
    alignItems: 'center',
    backgroundColor: colors.primary.default,
    borderColor: colors.text.inverse,
    borderRadius: radius.pill,
    borderWidth: 1.5,
    height: 16,
    justifyContent: 'center',
    width: 16,
  },
  swatchHex: {
    ...typography.textStyles.micro,
    color: 'rgba(255, 255, 255, 0.86)',
    fontFamily: typography.family.mono,
  },
  swatchWeight: {
    ...typography.textStyles.micro,
    color: 'rgba(255, 255, 255, 0.56)',
    fontSize: 10, // Compact percentage sub-label inside 5-up swatch row
  },
  recipeTogglePill: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing[2],
    paddingVertical: 3,
  },
  recipeTogglePillActive: {
    backgroundColor: colors.text.gold,
    borderColor: colors.text.gold,
  },
  recipeToggleText: {
    ...typography.textStyles.micro,
    color: 'rgba(255, 255, 255, 0.78)',
    fontWeight: '600',
  },
  recipeToggleTextActive: {
    color: colors.primary.default,
  },
  recipeSearchBtn: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderColor: 'rgba(255, 255, 255, 0.22)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[1.5],
    minHeight: 36, // Expanded vertically to >= 44dp via hitSlop
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1],
  },
  recipeDotsRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[1],
  },
  recipeMiniDot: {
    borderColor: 'rgba(255, 255, 255, 0.36)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    height: 11,
    width: 11,
  },
  recipeSearchBtnText: {
    ...typography.textStyles.micro,
    color: colors.text.inverse,
    fontWeight: '600',
  },
  modeRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[1.5],
    paddingRight: spacing[2],
    paddingVertical: 2,
  },
  toneSubRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
  },
  toneSubLabel: {
    ...typography.textStyles.micro,
    color: 'rgba(255, 255, 255, 0.62)',
  },
  similarEmptyWrap: {
    gap: spacing[2],
  },
  emptyRecoveryRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[2],
  },
  emptyRecoveryBtn: {
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderColor: 'rgba(255, 255, 255, 0.2)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
    minHeight: 28, // Expanded vertically to >= 44dp via PILL_TOUCH_HIT_SLOP
    paddingHorizontal: spacing[2] + 2, // Balanced 10dp pill inset between 8dp and 12dp tokens
    paddingVertical: spacing[1],
  },
  modePill: {
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
    minHeight: 28,
    paddingHorizontal: spacing[2] + 2,
    paddingVertical: 3,
  },
  modePillActive: {
    backgroundColor: colors.text.inverse,
    borderColor: colors.text.inverse,
  },
  modePillText: {
    ...typography.textStyles.micro,
    color: 'rgba(255, 255, 255, 0.72)',
    fontWeight: '500',
  },
  modePillTextActive: {
    color: colors.primary.default,
    fontWeight: '700',
  },
  similarReasonPill: {
    backgroundColor: 'rgba(18, 20, 26, 0.72)',
    borderRadius: radius.xs,
    bottom: 4,
    left: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
    position: 'absolute',
  },
  similarReasonText: {
    ...typography.textStyles.micro,
    color: colors.text.inverse,
    fontSize: 10, // Compact corner tag inside 62x76 similar thumbnail
    fontWeight: '600',
  },
  linkBtn: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[1],
  },
  linkBtnText: {
    ...typography.textStyles.micro,
    color: 'rgba(255, 255, 255, 0.82)',
    fontWeight: '600',
  },
  similarList: {
    gap: spacing[2],
    paddingRight: spacing[2],
  },
  similarSkeletonRow: {
    flexDirection: 'row',
    gap: spacing[2],
  },
  similarTile: {
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    height: 76,
    overflow: 'hidden',
    width: 62,
  },
  similarTileSkeleton: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  similarImage: {
    height: '100%',
    width: '100%',
  },
  inlineRetryRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[1.5],
    minHeight: metrics.minTouchSize,
  },
  metaCard: {
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    gap: spacing[1.5],
    padding: spacing[3],
  },
  metaTopRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    justifyContent: 'space-between',
  },
  filename: {
    ...typography.textStyles.caption,
    color: colors.text.inverse,
    flex: 1,
    fontFamily: typography.family.mono,
    fontVariant: ['tabular-nums'],
    fontWeight: '600',
  },
  assetCode: {
    ...typography.textStyles.micro,
    color: 'rgba(255, 255, 255, 0.68)',
    fontFamily: typography.family.mono,
  },
  metaChipsRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[1.5],
  },
  metaSpec: {
    ...typography.textStyles.micro,
    color: 'rgba(255, 255, 255, 0.72)',
    fontFamily: typography.family.mono,
  },
  metaBadge: {
    ...typography.textStyles.micro,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: radius.xs,
    color: colors.text.inverse,
    overflow: 'hidden',
    paddingHorizontal: spacing[1.5],
    paddingVertical: 2,
  },
  metaTag: {
    ...typography.textStyles.micro,
    color: 'rgba(255, 255, 255, 0.78)',
  },
  noteText: {
    ...typography.textStyles.caption,
    color: 'rgba(255, 255, 255, 0.86)',
    lineHeight: 19,
    marginTop: 2,
  },
  quickActions: {
    flexDirection: 'row',
    gap: spacing[2],
  },
  sourceVideoJumpPill: {
    alignItems: 'center',
    backgroundColor: 'rgba(245, 184, 65, 0.12)',
    borderColor: 'rgba(245, 184, 65, 0.34)',
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[2],
    marginBottom: spacing[2],
    minHeight: 38,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1.5],
  },
  sourceVideoJumpText: {
    ...typography.textStyles.caption,
    color: colors.text.inverse,
    flex: 1,
    fontFamily: typography.family.mono,
    fontVariant: ['tabular-nums'],
  },
  quickBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    flexDirection: 'row',
    gap: spacing[1.5],
    justifyContent: 'center',
    minHeight: metrics.minTouchSize,
    paddingHorizontal: spacing[2],
  },
  quickBtnDisabled: {
    opacity: 0.62,
  },
  quickBtnText: {
    ...typography.textStyles.caption,
    color: colors.text.inverse,
    fontWeight: '600',
  },
  mutedText: {
    ...typography.textStyles.caption,
    color: 'rgba(255, 255, 255, 0.68)',
  },
  emptyRecoveryBtnText: {
    ...typography.textStyles.micro,
    color: colors.text.inverse,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.75,
  },
});
