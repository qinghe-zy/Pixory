import { memo, useMemo } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import {
  Dimensions,
  PixelRatio,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';

import type { ImageListItem, PixorySpace } from '../database';
import { colors, radius, shadows, spacing, typography } from '../design/tokens';
import { useGalleryTileLongPress } from '../hooks/useGalleryTileLongPress';
import { useIsLastViewedAsset } from '../services/globalViewState';
import { softenHexForPlaceholder } from '../services/imagePaletteService';
import { formatDuration } from '../utils/formatters';
import type {
  AssetCardPresentationMode,
  GalleryDensityTokens,
} from '../utils/galleryDensityPolicy';
import { BookmarkRibbon } from './BookmarkRibbon';
import { SecureImage } from './SecureImage';

export interface ThumbnailTileProps {
  image: Pick<
    ImageListItem,
    'id' | 'thumbnailFileUri' | 'originalFilename' | 'isFavorite' | 'mediaType' | 'durationMs'
  > &
    Partial<
      Pick<
        ImageListItem,
        'mimeType' | 'note' | 'width' | 'height' | 'tagNames' | 'ipName' | 'groupName' | 'dominantHex' | 'stackId' | 'stackCount'
      >
    > & {
      coverThumbnailFileUri?: string | null;
    };
  space?: PixorySpace;
  onPress?: (imageId: number) => void;
  onLongPress?: (imageId: number) => void;
  aspectRatio?: number | 'auto';
  imageHeight?: number;
  selected?: boolean;
  isLastViewed?: boolean;
  isSelectionMode?: boolean;
  heroHidden?: boolean;
  onLayout?: (event: LayoutChangeEvent) => void;
  index?: number;
  containerStyle?: StyleProp<ViewStyle>;
  hideFavoriteBadge?: boolean;
  densityTokens?: GalleryDensityTokens;
  cardPresentation?: AssetCardPresentationMode;
  isTallOverflow?: boolean;
  isUltraWide?: boolean;
  /** Optional placeholder backdrop tone ('dark' prevents stark white edges on darkroom sheets). */
  placeholderTone?: 'light' | 'dark';
}

function isLikelyTransparentAsset(
  mimeType: string | null | undefined,
  filename: string | null | undefined,
): boolean {
  if (mimeType === 'image/png' || mimeType === 'image/webp') {
    return true;
  }
  return Boolean(filename && /\.(png|webp)$/i.test(filename));
}

const TileLastViewedBookmark = memo(function TileLastViewedBookmark({
  assetId,
  space,
  suppressed,
}: {
  assetId: number;
  space: PixorySpace;
  suppressed: boolean;
}) {
  const isLastViewed = useIsLastViewedAsset(space, assetId);
  return <BookmarkRibbon visible={isLastViewed && !suppressed} />;
});

/**
 * Editorial gallery media tile:
 * - Zero staggered mount animation (prevents FlashList recycling shimmer).
 * - Strict Gesture.LongPress(400ms, maxDistance 8dp) + momentum-brake cooldown gating (Option B Peek).
 * - Handles extreme aspect ratios cleanly (top-anchored tall strips, transparent PNG tint, adaptive badges).
 */
export const ThumbnailTile = memo(function ThumbnailTile({
  image,
  space = 'normal',
  onPress,
  onLongPress,
  aspectRatio = 1,
  imageHeight,
  selected = false,
  isLastViewed,
  isSelectionMode = false,
  heroHidden = false,
  onLayout,
  containerStyle,
  hideFavoriteBadge = false,
  densityTokens,
  cardPresentation = 'pure',
  isTallOverflow = false,
  placeholderTone = 'light',
}: ThumbnailTileProps) {
  const isVideo = image.mediaType === 'video';
  const previewUri =
    image.coverThumbnailFileUri?.trim() || image.thumbnailFileUri?.trim() || null;

  const accessibilityLabel = useMemo(() => {
    const parts = [isVideo ? `打开视频：${image.originalFilename}` : `打开图片：${image.originalFilename}`];
    if (selected) {
      parts.push('已选中');
    } else if (isLastViewed) {
      parts.push('上次查看');
    }
    if (image.isFavorite && !hideFavoriteBadge) {
      parts.push('已收藏');
    }
    if (image.note?.trim()) {
      parts.push('含备注');
    }
    return parts.join('，');
  }, [hideFavoriteBadge, image.isFavorite, image.note, image.originalFilename, isLastViewed, isVideo, selected]);

  const tileRadius = densityTokens ? densityTokens.borderRadius : 0;
  const resolvedBorderWidth = densityTokens?.borderWidth;
  const resolvedHasShadow = densityTokens?.hasShadow;
  const suppressLegacyFrameChrome = tileRadius === 0 || Boolean(densityTokens && densityTokens.gap <= 2);
  const showTileShadow =
    resolvedHasShadow !== undefined ? resolvedHasShadow : !suppressLegacyFrameChrome;
  const showOuterBorder =
    resolvedBorderWidth !== undefined ? resolvedBorderWidth > 0 : !suppressLegacyFrameChrome;
  const showInnerHairline =
    resolvedBorderWidth !== undefined ? resolvedBorderWidth > 0 : true;
  const useFillContainer = aspectRatio === 'auto' && typeof imageHeight !== 'number';
  const useLegacyThreeColumnWidth = !densityTokens && !useFillContainer && typeof imageHeight !== 'number';
  const showSecondaryBadges = densityTokens ? densityTokens.showSecondaryBadges : true;
  const showNoteIndicator = densityTokens ? densityTokens.showNoteIndicator : true;
  const showAnnotationFooter =
    cardPresentation === 'annotated' && Boolean(densityTokens?.allowAnnotationFooter);
  const hasNote = Boolean(image.note?.trim());
  const isPngBackdrop = isLikelyTransparentAsset(image.mimeType, image.originalFilename);
  const stackCount =
    typeof image.stackCount === 'number' && image.stackCount >= 2 ? image.stackCount : 0;

  const { longPressGesture, handlePress } = useGalleryTileLongPress({
    itemId: image.id,
    onLongPress,
    onPress,
  });

  const placeholderBackground = useMemo(
    () =>
      placeholderTone === 'dark'
        ? '#1B1C20'
        : isPngBackdrop
          ? '#F4F4F5'
          : softenHexForPlaceholder(image.dominantHex, '#F1F2F4', 0.24),
    [image.dominantHex, isPngBackdrop, placeholderTone],
  );

  const mediaFrameStyle = useMemo(
    () => [
      styles.mediaFrame,
      tileRadius > 0
        ? showAnnotationFooter
          ? { borderTopLeftRadius: tileRadius, borderTopRightRadius: tileRadius }
          : { borderRadius: tileRadius }
        : null,
      typeof imageHeight === 'number' && Number.isFinite(imageHeight) && imageHeight > 0
        ? { height: imageHeight }
        : typeof aspectRatio === 'number' && Number.isFinite(aspectRatio) && aspectRatio > 0
          ? { aspectRatio }
          : styles.autoFill,
      { backgroundColor: placeholderBackground },
    ],
    [aspectRatio, imageHeight, placeholderBackground, showAnnotationFooter, tileRadius],
  );

  const annotationLine = useMemo(() => {
    if (!showAnnotationFooter) {
      return null;
    }
    const noteText = image.note?.trim();
    if (noteText) {
      return noteText;
    }
    if (Array.isArray(image.tagNames) && image.tagNames.length > 0) {
      return image.tagNames
        .map((t) => `#${t.trim()}`)
        .filter((t) => t.length > 1)
        .slice(0, 2)
        .join(' ');
    }
    return image.groupName?.trim() || image.ipName?.trim() || null;
  }, [image.groupName, image.ipName, image.note, image.tagNames, showAnnotationFooter]);

  const dimensionLabel = useMemo(() => {
    if (!showAnnotationFooter || !image.width || !image.height) {
      return null;
    }
    return `${image.width}×${image.height}`;
  }, [image.height, image.width, showAnnotationFooter]);

  const tileDecodeTargetSize = useMemo(() => {
    const windowWidth = Dimensions.get('window').width || 390;
    const scale = Math.min(Math.max(PixelRatio.get(), 1), 2);
    const maxEdge = space === 'personal' ? 360 : 480;
    const imageNaturalAspect =
      image.width && image.height && image.width > 0 && image.height > 0
        ? image.width / image.height
        : 1;
    const numericAspect =
      typeof aspectRatio === 'number' && Number.isFinite(aspectRatio) && aspectRatio > 0
        ? aspectRatio
        : imageNaturalAspect;

    // Keep gallery decode size invariant across column-count & view-mode switches so expo-image
    // reuses decoded bitmaps in-memory instead of re-decoding and flashing on layout transitions.
    if (densityTokens) {
      const decodeColumns =
        densityTokens.columns >= 2 || typeof densityTokens.targetHeight === 'number' ? 2 : 1;
      const stableAspect =
        image.width && image.height && image.width > 0 && image.height > 0
          ? imageNaturalAspect
          : numericAspect;
      const width = Math.max(120, Math.min(maxEdge, Math.round((windowWidth / decodeColumns) * scale)));
      const height = Math.max(120, Math.min(maxEdge, Math.round(width / stableAspect)));
      return { width, height };
    }

    const explicitHeight =
      typeof imageHeight === 'number' && Number.isFinite(imageHeight) && imageHeight > 0
        ? imageHeight
        : undefined;

    if (explicitHeight && explicitHeight > 0) {
      const height = Math.max(120, Math.min(maxEdge, Math.round(explicitHeight * scale)));
      const width = Math.max(120, Math.min(maxEdge, Math.round(height * numericAspect)));
      return { width, height };
    }

    const width = Math.max(120, Math.min(maxEdge, Math.round((windowWidth / 3) * scale)));
    const height = Math.max(120, Math.min(maxEdge, Math.round(width / numericAspect)));
    return { width, height };
  }, [aspectRatio, densityTokens, image.height, image.width, imageHeight, space]);

  const content = (
    <View
      style={[
        styles.tile,
        showTileShadow && styles.tileShadow,
        showOuterBorder && styles.tileOuterBorder,
        showOuterBorder && resolvedBorderWidth !== undefined && { borderWidth: resolvedBorderWidth },
        { borderRadius: tileRadius },
        useFillContainer && styles.autoFill,
      ]}
    >
      <View style={mediaFrameStyle}>
        {previewUri ? (
          <SecureImage
            contentFit="cover"
            contentPosition={isTallOverflow ? 'top' : 'center'}
            decodeFormat="rgb"
            decodeTargetSize={tileDecodeTargetSize}
            recyclingKey={String(image.id)}
            space={space}
            style={styles.image}
            transition={0}
            uri={previewUri}
          />
        ) : (
          <View style={styles.placeholder}>
            <Ionicons
              color={colors.text.tertiary}
              name={isVideo ? 'videocam-outline' : 'image-outline'}
              size={22}
            />
          </View>
        )}

        {isTallOverflow ? (
          <>
            <LinearGradient
              colors={['transparent', 'rgba(15, 17, 21, 0.36)']}
              pointerEvents="none"
              style={styles.tallOverflowGradient}
            />
            {showSecondaryBadges ? (
              <View style={styles.tallBadge}>
                <Text style={styles.tallBadgeText}>长图</Text>
              </View>
            ) : null}
          </>
        ) : null}

        {isVideo && showSecondaryBadges ? (
          <View style={styles.videoBadge}>
            <Ionicons color="#FFFFFF" name="play" size={10} />
            <Text style={styles.videoDuration}>{formatDuration(image.durationMs)}</Text>
          </View>
        ) : null}

        {image.isFavorite && !hideFavoriteBadge && showSecondaryBadges ? (
          <View style={styles.favoriteBadge}>
            <Ionicons color={colors.semantic.favorite} name="star" size={11} />
          </View>
        ) : null}

        {stackCount >= 2 ? (
          <>
            {/* Subtle architectural top paper-stack edges indicating stacked versions */}
            <View pointerEvents="none" style={styles.stackEdgeTopOuter} />
            <View pointerEvents="none" style={styles.stackEdgeTopInner} />
            <View
              pointerEvents="none"
              style={[
                styles.stackCountBadge,
                (isSelectionMode || selected) && styles.stackCountBadgeShifted,
              ]}
            >
              <Ionicons color={colors.gallery.darkroomInk} name="layers-outline" size={10} />
              <Text style={styles.stackCountText}>
                {String(stackCount).padStart(2, '0')}
              </Text>
            </View>
          </>
        ) : null}

        {hasNote && showNoteIndicator && !showAnnotationFooter ? (
          <View
            pointerEvents="none"
            style={[
              styles.noteDot,
              isTallOverflow && showSecondaryBadges
                ? isVideo
                  ? styles.noteDotAboveBadges
                  : styles.noteDotOffsetLeft
                : null,
            ]}
          />
        ) : null}

        {isSelectionMode || selected ? (
          <View
            pointerEvents="none"
            style={[
              styles.selectionBadge,
              selected ? styles.selectionBadgeActive : styles.selectionBadgeIdle,
            ]}
          >
            {selected ? <Ionicons color="#FFFFFF" name="checkmark" size={13} /> : null}
          </View>
        ) : null}

        {selected ? <View pointerEvents="none" style={styles.selectedScrim} /> : null}
        {typeof isLastViewed === 'boolean' ? (
          <BookmarkRibbon visible={isLastViewed && !selected && !isSelectionMode} />
        ) : (
          <TileLastViewedBookmark
            assetId={image.id}
            space={space}
            suppressed={selected || isSelectionMode}
          />
        )}
        {showInnerHairline ? (
          <View
            pointerEvents="none"
            style={[
              styles.innerHairlineFrame,
              { borderRadius: tileRadius },
              resolvedBorderWidth !== undefined && resolvedBorderWidth > 0
                ? { borderWidth: resolvedBorderWidth }
                : null,
            ]}
          />
        ) : null}
      </View>

      {showAnnotationFooter && (annotationLine || dimensionLabel) ? (
        <View style={styles.annotationFooter}>
          {annotationLine ? (
            <Text numberOfLines={1} style={styles.annotationText}>
              {annotationLine}
            </Text>
          ) : (
            <View />
          )}
          {dimensionLabel ? (
            <Text numberOfLines={1} style={styles.dimensionText}>
              {dimensionLabel}
            </Text>
          ) : null}
        </View>
      ) : null}
      {selected ? <View pointerEvents="none" style={[styles.selectedRing, { borderRadius: tileRadius }]} /> : null}
    </View>
  );

  const pressableNode = (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="imagebutton"
      accessibilityState={{ selected }}
      onLayout={onLayout}
      onPress={handlePress}
      style={({ pressed }) => [
        styles.pressable,
        useLegacyThreeColumnWidth && styles.legacyGridPressable,
        useFillContainer && styles.fillPressable,
        containerStyle,
        heroHidden && styles.heroHidden,
        pressed && styles.pressed,
      ]}
    >
      {content}
    </Pressable>
  );

  if (!onLongPress) {
    return pressableNode;
  }

  return <GestureDetector gesture={longPressGesture}>{pressableNode}</GestureDetector>;
});

const styles = StyleSheet.create({
  pressable: {
    width: '100%',
  },
  legacyGridPressable: {
    width: '31.5%',
  },
  fillPressable: {
    flex: 1,
    height: '100%',
    width: '100%',
  },
  pressed: {
    opacity: 0.92,
  },
  heroHidden: {
    opacity: 0,
  },
  tile: {
    backgroundColor: colors.background.surface,
    overflow: 'hidden',
    position: 'relative',
    width: '100%',
  },
  tileShadow: {
    ...shadows.xs,
  },
  tileOuterBorder: {
    borderColor: 'rgba(15, 17, 21, 0.06)',
    borderWidth: StyleSheet.hairlineWidth,
  },
  innerHairlineFrame: {
    ...StyleSheet.absoluteFillObject,
    borderColor: 'rgba(15, 17, 21, 0.07)',
    borderWidth: StyleSheet.hairlineWidth,
  },
  selectedRing: {
    ...StyleSheet.absoluteFillObject,
    borderColor: colors.primary.active,
    borderWidth: 2,
  },
  mediaFrame: {
    overflow: 'hidden',
    position: 'relative',
    width: '100%',
  },
  autoFill: {
    flex: 1,
    height: '100%',
    width: '100%',
  },
  image: {
    height: '100%',
    width: '100%',
  },
  placeholder: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    minHeight: 0,
  },
  tallOverflowGradient: {
    bottom: 0,
    height: 36,
    left: 0,
    position: 'absolute',
    right: 0,
  },
  tallBadge: {
    backgroundColor: 'rgba(15, 17, 21, 0.68)',
    borderRadius: 4,
    bottom: 6,
    paddingHorizontal: 5,
    paddingVertical: 2,
    position: 'absolute',
    right: 6,
  },
  tallBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '600',
  },
  videoBadge: {
    alignItems: 'center',
    backgroundColor: 'rgba(15, 17, 21, 0.72)',
    borderRadius: radius.pill,
    bottom: 6,
    flexDirection: 'row',
    gap: 3,
    left: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    position: 'absolute',
  },
  videoDuration: {
    color: '#FFFFFF',
    fontSize: 10,
    fontVariant: ['tabular-nums'],
    fontWeight: '600',
  },
  favoriteBadge: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.88)',
    borderRadius: radius.pill,
    height: 20,
    justifyContent: 'center',
    position: 'absolute',
    right: 6,
    top: 6,
    width: 20,
  },
  stackEdgeTopOuter: {
    backgroundColor: 'rgba(255, 255, 255, 0.42)',
    height: 1.5,
    left: 10,
    position: 'absolute',
    right: 10,
    top: 0,
  },
  stackEdgeTopInner: {
    backgroundColor: 'rgba(17, 17, 17, 0.28)',
    height: 1,
    left: 6,
    position: 'absolute',
    right: 6,
    top: 2,
  },
  stackCountBadge: {
    alignItems: 'center',
    backgroundColor: 'rgba(10, 10, 12, 0.72)',
    borderColor: 'rgba(255, 255, 255, 0.2)',
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 3,
    left: 6,
    paddingHorizontal: 5,
    paddingVertical: 2,
    position: 'absolute',
    top: 6,
  },
  stackCountBadgeShifted: {
    left: 32,
  },
  stackCountText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.mono,
    fontSize: 9.5,
    fontVariant: ['tabular-nums'],
    letterSpacing: 0.4,
  },
  noteDot: {
    backgroundColor: colors.semantic.favorite,
    borderColor: '#FFFFFF',
    borderRadius: radius.pill,
    borderWidth: 1,
    bottom: 7,
    height: 7,
    position: 'absolute',
    right: 7,
    width: 7,
  },
  noteDotOffsetLeft: {
    left: 7,
    right: undefined,
  },
  noteDotAboveBadges: {
    bottom: 28,
    right: 7,
  },
  selectionBadge: {
    alignItems: 'center',
    borderRadius: radius.pill,
    borderWidth: 1.5,
    height: 22,
    justifyContent: 'center',
    left: 6,
    position: 'absolute',
    top: 6,
    width: 22,
  },
  selectionBadgeIdle: {
    backgroundColor: 'rgba(15, 17, 21, 0.24)',
    borderColor: 'rgba(255, 255, 255, 0.9)',
  },
  selectionBadgeActive: {
    backgroundColor: colors.primary.active,
    borderColor: '#FFFFFF',
  },
  selectedScrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.14)',
  },
  annotationFooter: {
    alignItems: 'center',
    backgroundColor: colors.background.surface,
    flexDirection: 'row',
    gap: spacing[1.5],
    justifyContent: 'space-between',
    minHeight: 30,
    paddingHorizontal: spacing[2],
    paddingVertical: 5,
  },
  annotationText: {
    ...typography.textStyles.micro,
    color: colors.text.primary,
    flex: 1,
    fontWeight: '500',
  },
  dimensionText: {
    color: colors.text.secondary,
    fontFamily: typography.family.mono,
    fontSize: 10,
  },
});
